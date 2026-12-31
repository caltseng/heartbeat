import { array, object, text, instant, parseEmailSentTime, requireValue, readPrivateJSON } from '../core/lib.ts';
import { emailKey, comparableName, displayNaming } from '../core/identity.ts';
import { GWSCLI_GMAIL_KIND, GWSCLI_NAME_PROVENANCE, readGwscliGmailMetadata } from './gmail-gwscli.ts';

interface GmailNativeHeader { name: string; value: string }
interface GmailNativeExclusion { messageId: string; threadId: string | null; reason: string }
interface GmailNativeProvenance {
  schemaVersion: 2;
  account: string | null;
  accountEvidence: 'owner-confirmed' | 'provider-reported' | 'unknown';
  selectedFields: string[];
  retrieval: { retrievedAt: string; asOf: string | null; route: string; query: string | null; pages: number;
    cursorComplete: boolean | null; cursors: string[] };
  exclusions: GmailNativeExclusion[];
  duplicateProviderIdsCollapsed: number;
  gaps: string[];
  // The saving connector and, for gwscli, where display names came from.
  connector?: string;
  nameProvenance?: string;
}
interface GmailRow { timestamp: string | null; direction: 'sent' | 'received' | 'unknown'; from: string | null; to: string[]; cc: string[];
  bcc?: string[];
  headerNames?: { address: string; name: string }[];
  // Set when headerNames are provider-parsed header names without saved headers (gwscli addressDisplayNames).
  headerNameSource?: string;
  providerMessageId?: string; providerThreadId?: string; providerHistoryId?: string | null;
  internalDate?: string | null; labelIds?: string[];
  nativeHeaders?: GmailNativeHeader[]; directionEvidence?: string[] }
interface GmailSource {
  account: string | null;
  accountEvidence?: 'owner-confirmed' | 'provider-reported' | 'unknown';
  retrievedAt?: string | null;
  asOf?: string | null;
  coverage: { start: string | null; end: string | null; completeness: string; basis: string };
  observations: GmailRow[];
  nativeProvenance?: GmailNativeProvenance;
  originalBytes?: Buffer;
  inputDigest?: string;
  gwscliSeedDigest?: string;
}
interface GmailNames {
  names: Map<string, Map<string, string>>;
  // Version 2 files: the owner's Google Contacts and Other contacts names, kept apart from the legacy header capture.
  contacts?: Map<string, Map<string, string>>;
  otherContacts?: Map<string, Map<string, string>>;
  gaps?: string[];
  originalBytes: Buffer;
  inputDigest: string;
}

export const GMAIL_TAKEOUT_CONNECTOR = 'gmail-takeout-mbox-v1';
export const GMAIL_TAKEOUT_MAX_BYTES = 64 * 1024 * 1024;
export const GMAIL_TAKEOUT_MAX_MESSAGES = 250000;
export const GMAIL_TAKEOUT_MAX_HEADER = 64 * 1024;

// A copy with known direction, sender and date owns the attribution of a message whose other copy has unknown direction,
// whichever copy is newer.
function knownGmailAttribution(older: GmailRow, newer: GmailRow) {
  const attributed = (row: GmailRow) => row.direction !== 'unknown' && row.from !== null && row.timestamp !== null;
  const known = newer.direction === 'unknown' && attributed(older) ? older :
    older.direction === 'unknown' && attributed(newer) ? newer : null;
  if (!known) return {};
  const { direction, from, to, cc, timestamp, internalDate, directionEvidence } = known;
  return { direction, from, to, cc, timestamp, internalDate, directionEvidence,
    providerThreadId: older.providerThreadId ?? newer.providerThreadId };
}

function mergeTakeoutGmailCopies(older: GmailRow, newer: GmailRow): GmailRow {
  requireValue(!older.providerThreadId || !newer.providerThreadId || older.providerThreadId === newer.providerThreadId,
    'Matching Gmail message IDs disagree on their thread; check the saved Takeout and Gmail copies.', 'snapshot_conflict');
  const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
  const names = new Map((older.headerNames ?? [])
    .map(name => [`${name.address}\0${name.name}`, name]));
  for (const name of newer.headerNames ?? []) {
    const key = `${name.address}\0${name.name}`;
    names.delete(key);
    names.set(key, name);
  }
  const headers = new Map([...(older.nativeHeaders ?? []), ...(newer.nativeHeaders ?? [])]
    .map(header => [`${header.name.toLowerCase()}\0${header.value}`, header]));
  const labels = union(older.labelIds, newer.labelIds);
  return { ...older, ...newer, timestamp: newer.timestamp ?? older.timestamp,
    direction: labels.some(label => /^sent$/i.test(label)) ? 'sent' :
      newer.direction === 'unknown' ? older.direction : newer.direction,
    from: newer.from ?? older.from, to: union(older.to, newer.to), cc: union(older.cc, newer.cc),
    ...(older.bcc || newer.bcc ? { bcc: union(older.bcc, newer.bcc) } : {}),
    ...(older.labelIds || newer.labelIds ? { labelIds: labels } : {}),
    ...(older.directionEvidence || newer.directionEvidence ?
      { directionEvidence: union(older.directionEvidence, newer.directionEvidence) } : {}),
    ...(older.nativeHeaders || newer.nativeHeaders ? { nativeHeaders: [...headers.values()] } : {}),
    ...(names.size ? { headerNames: [...names.values()] } : {}),
    ...(older.internalDate !== undefined ? { internalDate: newer.internalDate ?? older.internalDate } : {}),
    ...(older.providerHistoryId !== undefined ? { providerHistoryId: newer.providerHistoryId ?? older.providerHistoryId } : {}) };
}

// Older builds deduplicated a file's repeated message IDs without the attribution guard. Verified coverage replay
// reads that projection; it is keyed by the observations array so it never reaches activity or saved output.
const historicalRows = new WeakMap<readonly GmailRow[], GmailRow[]>();
function historicalGmailRows(source: GmailSource): GmailRow[] {
  return historicalRows.get(source.observations) ?? source.observations;
}
function withHistoricalRows(observations: Map<string, GmailRow>, historical: Map<string, GmailRow>) {
  const rows = [...observations.values()];
  if (historical.size) historicalRows.set(rows, [...observations.keys()].map(id => historical.get(id) ?? observations.get(id)!));
  return rows;
}

// Activity merges keep known attribution; historical coverage replay uses the unguarded copy merge.
function mergeTakeoutGmailRows(older: GmailRow, newer: GmailRow): GmailRow {
  return { ...mergeTakeoutGmailCopies(older, newer), ...knownGmailAttribution(older, newer) };
}

function parseGmailMailboxes(value: string, malformed?: () => void): { address: string; name: string | null }[] {
  requireValue(!/[\r\n\x00]/.test(value), 'Gmail header values must not contain control characters.');
  const addresses: { address: string; name: string | null }[] = [];
  let part = '', quoted = false, escaped = false, angle = false, comment = 0;
  const bad = () => {
    if (malformed) malformed(); else requireValue(false, 'Malformed Gmail mailbox header.');
  };
  const emit = () => {
    const item = part.trim();
    part = '';
    if (!item) return;
    const match = /^(?:("(?:[^"\\]|\\.)*")|([^"<>:;]+))?\s*<([^<>]+)>$/.exec(item);
    const address = emailKey(match ? match[3].trim() : item);
    const phrase = match?.[1] ? match[1].slice(1, -1).replace(/\\(.)/g, '$1') : match?.[2] ?? null;
    if (address !== null) addresses.push({ address, name: phrase }); else malformed?.();
  };
  for (const char of value) {
    if (escaped) { if (!comment) part += char; escaped = false; continue; }
    if ((quoted || comment) && char === '\\') { if (!comment) part += char; escaped = true; continue; }
    if (malformed && !quoted && !angle && (char === '(' || comment)) {
      if (char === '(') { if (!comment) part += ' '; comment++; }
      if (char === ')') comment--;
      continue;
    }
    if (char === '"') quoted = !quoted;
    if (!quoted) {
      if (char === '<') { if (angle) bad(); angle = true; }
      if (char === '>') { if (!angle) bad(); angle = false; }
      if (!angle) {
        if (char === ',' || malformed && char === ';') { emit(); continue; }
        if (malformed && char === ':') { part = ''; continue; }
      }
    }
    part += char;
  }
  if (quoted || escaped || angle || comment) bad(); else emit();
  return addresses;
}

const NAME_SOURCES = ['contacts', 'other-contacts'] as const;
const NAME_CONNECTORS = ['gwscli-people-search-contacts-v1', 'google-people-connector-v1'];

function readGmailNames(file: string, dataClass: string): GmailNames {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, dataClass);
  if (value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (value as Record<string, unknown>).schemaVersion === 2) return readContactNames(value as Record<string, unknown>,
    originalBytes, inputDigest, dataClass);
  object(value, ['schemaVersion', 'dataClass', 'kind', 'connector', 'window', 'retrievedAt', 'completeness', 'gaps', 'entries'],
    'Gmail display names');
  requireValue(value.schemaVersion === 1 && value.kind === 'gmail-display-names' &&
    value.connector === 'gemini-app-gmail-extension', 'Invalid saved Gmail display names.');
  const rows = array(value.entries, 'Gmail name entries');
  requireValue(rows.length <= 1000, 'Gmail display names exceed the bounded run.');
  const names = new Map<string, Map<string, string>>();
  for (const row of rows) {
    object(row, ['address', 'displayNames', 'emailsChecked'], 'Gmail name entry');
    const address = emailKey(text(row.address, 'Gmail name address'));
    requireValue(address !== null, 'Gmail name entries need plain email addresses.');
    requireValue(typeof row.emailsChecked === 'number' && Number.isSafeInteger(row.emailsChecked) && row.emailsChecked >= 0,
      'Gmail emailsChecked must be a nonnegative integer.');
    const labels = array(row.displayNames, 'Gmail displayNames');
    requireValue(labels.length <= 1000, 'Gmail displayNames exceed the bounded run.');
    const found = names.get(address) ?? new Map<string, string>();
    for (const label of labels) {
      requireValue(typeof label === 'string' && label.length <= 200, 'Gmail display names must be text of at most 200 characters.');
      const name = comparableName(label);
      if (name !== null && !found.has(name)) found.set(name, label.trim());
    }
    names.set(address, found);
  }
  return { names, originalBytes, inputDigest };
}

// Names the owner's Google Contacts and Other contacts give an address, saved by the official gwscli or a Google connector.
function readContactNames(value: Record<string, unknown>, originalBytes: Buffer, inputDigest: string, dataClass: string): GmailNames {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'connector', 'retrievedAt', 'gaps', 'entries'], 'Google contact names');
  requireValue(value.dataClass === dataClass && value.kind === 'gmail-address-names' &&
    NAME_CONNECTORS.includes(value.connector as string), 'Invalid saved Google contact names.');
  instant(value.retrievedAt, 'Google contact names retrieval time');
  const gaps = array(value.gaps, 'Google contact name gaps');
  requireValue(gaps.length <= 100 && gaps.every(gap => typeof gap === 'string' && gap.length <= 500),
    'Google contact name gaps exceed their bounds.');
  const rows = array(value.entries, 'Google contact name entries');
  requireValue(rows.length <= 20000, 'Google contact names exceed the bounded run.');
  const names = new Map<string, Map<string, string>>();
  const bySource = { contacts: new Map<string, Map<string, string>>(), 'other-contacts': new Map<string, Map<string, string>>() };
  for (const row of rows) {
    object(row, ['address', 'source', 'name'], 'Google contact name entry');
    const address = emailKey(text(row.address, 'Google contact name address'));
    requireValue(address !== null, 'Google contact name entries need plain email addresses.');
    requireValue(NAME_SOURCES.includes(row.source as typeof NAME_SOURCES[number]), 'Google contact name source must be contacts or other-contacts.');
    requireValue(row.name === null || typeof row.name === 'string' && row.name.length <= 200,
      'Google contact names must be text of at most 200 characters or null.');
    const all = names.get(address) ?? new Map<string, string>();
    names.set(address, all);
    const label = typeof row.name === 'string' ? row.name.trim() : '', name = comparableName(label);
    if (name === null) continue;
    const source = bySource[row.source as typeof NAME_SOURCES[number]];
    source.set(address, (source.get(address) ?? new Map()).set(name, label));
    if (!all.has(name)) all.set(name, label);
  }
  return { names, contacts: bySource.contacts, otherContacts: bySource['other-contacts'], gaps: gaps as string[],
    originalBytes, inputDigest };
}

// A display name is a person's name only when it is not an address, a phone number or the address's own local part.
function humanName(raw: string | null | undefined, address: string): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFKC').replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  if (!name || name.length > 200 || /[\u0000-\u001f\u007f@]/.test(name) || /=\?[^?]+\?[bq]\?/i.test(name)) return null;
  if (displayNaming(name) !== 'named' || /^[+\d\s().-]+$/.test(name)) return null;
  const squash = (value: string) => value.toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu, '');
  const local = address.split('@')[0] ?? '';
  // A single token that spells the local part (adafixture, a.fixture, a_fixture+tag) is the address, not a name; spaced names stay.
  if (!squash(name) || !/\s/.test(name) && (squash(name) === squash(local) || squash(name) === squash(local.split('+')[0]))) return null;
  return name;
}

type AddressNameSource = 'contacts' | 'headers' | 'saved-headers' | 'other-contacts';
// One name per address: the owner's Google Contacts name, else the latest human header name, else the saved legacy header
// capture, else Other contacts. A source with several different names for an address gives none.
function gmailAddressNames(gmail: GmailSource | null | undefined, saved: GmailNames | null | undefined) {
  const result = new Map<string, { name: string; source: AddressNameSource }>();
  const unique = (labels: Map<string, string> | undefined, address: string) => {
    const human = new Map<string, string>();
    for (const label of labels?.values() ?? []) {
      const name = humanName(label, address);
      if (name !== null) human.set(comparableName(name) ?? name, name);
    }
    return human.size === 1 ? [...human.values()][0] : null;
  };
  const latest = new Map<string, { name: string; at: string }>();
  // Only native v2 rows: their names come from saved From/To/Cc headers or gwscli's parsed header names. Legacy DTO
  // header names stay review evidence.
  for (const row of gmail?.observations ?? []) {
    if (!row.nativeHeaders && row.headerNameSource !== GWSCLI_NAME_PROVENANCE) continue;
    const at = row.timestamp ?? (row.internalDate ? new Date(Number(row.internalDate)).toISOString() : '');
    for (const { address, name } of row.headerNames ?? []) {
      const key = emailKey(address), label = key === null ? null : humanName(name, key);
      if (key === null || label === null) continue;
      const previous = latest.get(key);
      if (!previous || at >= previous.at) latest.set(key, { name: label, at });
    }
  }
  const addresses = new Set([...latest.keys(), ...saved?.names.keys() ?? [], ...saved?.contacts?.keys() ?? [],
    ...saved?.otherContacts?.keys() ?? []]);
  for (const address of addresses) {
    const contact = unique(saved?.contacts?.get(address), address);
    const header = latest.get(address)?.name ?? null;
    const legacy = saved?.contacts ? null : unique(saved?.names.get(address), address);
    const other = unique(saved?.otherContacts?.get(address), address);
    const found: [string | null, AddressNameSource][] = [[contact, 'contacts'], [header, 'headers'], [legacy, 'saved-headers'],
      [other, 'other-contacts']];
    const [name, source] = found.find(([name]) => name !== null) ?? [null, 'headers'];
    if (name !== null) result.set(address, { name, source });
  }
  return result;
}

const NATIVE_HEADERS = ['From', 'To', 'Cc', 'Bcc', 'Date', 'List-Id', 'Precedence', 'Auto-Submitted'];
const NATIVE_FIELDS = ['id', 'threadId', 'labelIds', 'historyId', 'internalDate', 'payload.headers'];

function readNativeGmailMetadata(value: Record<string, unknown>, originalBytes: Buffer, inputDigest: string,
  dataClass: string): GmailSource {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'source', 'connector', 'account', 'accountEvidence', 'selectedFields',
    'retrieval', 'coverage', 'messages', 'excludedCandidates'], 'native Gmail metadata');
  const takeout = value.connector === GMAIL_TAKEOUT_CONNECTOR;
  requireValue(value.schemaVersion === 2 && value.dataClass === dataClass && value.kind === 'gmail-native-metadata-evidence' &&
    value.source === 'email' && (value.connector === 'gmail-metadata-native-v2' || takeout),
  'Invalid versioned native Gmail metadata.');
  const accountEvidence = value.accountEvidence;
  requireValue(accountEvidence === 'owner-confirmed' || accountEvidence === 'provider-reported' || accountEvidence === 'unknown',
    'Invalid Gmail account evidence.');
  const rawAccount = value.account === null ? null : emailKey(text(value.account, 'Gmail account'));
  requireValue(value.account === null || rawAccount !== null, 'Gmail account must be a plain email address or null.');
  requireValue(accountEvidence !== 'owner-confirmed' || rawAccount !== null,
    'Owner-confirmed Gmail account evidence needs an account address.');
  object(value.retrieval, ['retrievedAt', 'asOf', 'route', 'query', 'pages', 'cursorComplete', 'cursors'], 'Gmail retrieval provenance');
  const retrievedAt = instant(value.retrieval.retrievedAt, 'Gmail retrieval time');
  const asOf = value.retrieval.asOf === null ? null : instant(value.retrieval.asOf, 'Gmail as-of');
  requireValue(asOf === null || asOf <= retrievedAt, 'Gmail as-of cannot be later than retrieval.');
  const route = text(value.retrieval.route, 'Gmail retrieval route');
  requireValue(route.length <= 500 && !/[\u0000-\u001f\u007f]/.test(route), 'Gmail retrieval route is invalid.');
  const query = value.retrieval.query === null ? null : text(value.retrieval.query, 'Gmail retrieval query');
  requireValue(query === null || query.length <= 1000 && !/[\u0000-\u001f\u007f]/.test(query), 'Gmail retrieval query is invalid.');
  requireValue(Number.isSafeInteger(value.retrieval.pages) && (value.retrieval.pages as number) >= 0,
    'Gmail retrieval pages must be a nonnegative integer.');
  requireValue(value.retrieval.cursorComplete === null || typeof value.retrieval.cursorComplete === 'boolean',
    'Gmail cursor completeness must be true, false or unknown.');
  const cursors = array(value.retrieval.cursors, 'Gmail provider cursors');
  requireValue(cursors.length <= 100 && cursors.every(cursor =>
    typeof cursor === 'string' && cursor.length <= 500 && !/[\u0000-\u001f\u007f]/.test(cursor)),
  'Gmail provider cursors exceed their bounds.');
  const selectedFields = array(value.selectedFields, 'Gmail selected fields');
  requireValue(selectedFields.length > 0 && selectedFields.length <= NATIVE_FIELDS.length &&
    selectedFields.every(field => typeof field === 'string' && NATIVE_FIELDS.includes(field)) &&
    selectedFields.includes('id') && selectedFields.includes('threadId') &&
    new Set(selectedFields).size === selectedFields.length,
  'Gmail selected fields must uniquely include provider message and thread IDs and be a subset of supported metadata fields.');
  const selected = new Set(selectedFields as string[]);
  const coverageInput = value.coverage;
  object(coverageInput, ['start', 'end', 'completeness', 'basis', 'gaps'], 'Gmail coverage');
  const start = coverageInput.start === null ? null : instant(coverageInput.start, 'coverage start');
  const end = coverageInput.end === null ? null : instant(coverageInput.end, 'coverage end');
  requireValue(start === null || end === null || start <= end, 'Gmail coverage start cannot be later than its end.');
  const completeness = text(coverageInput.completeness, 'coverage completeness');
  requireValue(completeness === 'partial' || completeness === 'unknown', 'Native Gmail coverage cannot claim completeness.');
  const basis = text(coverageInput.basis, 'coverage basis');
  requireValue(basis.length <= 500, 'Gmail coverage basis exceeds its bound.');
  const gaps = coverageInput.gaps === undefined ? [] : array(coverageInput.gaps, 'Gmail coverage gaps');
  requireValue(gaps.length <= 100 && gaps.every(gap => typeof gap === 'string' && gap.length <= 500),
    'Gmail coverage gaps exceed their bounds.');
  const messages = array(value.messages, 'native Gmail messages');
  requireValue(messages.length <= (takeout ? GMAIL_TAKEOUT_MAX_MESSAGES : 5000), 'Native Gmail metadata exceeds its bounded run.');
  const observations = new Map<string, GmailRow>();
  // Recipient headers from known-direction copies; unknown copies can't add recipients once one exists.
  const attributedHeaders = new Map<string, GmailNativeHeader[]>();
  const attributed = (row: GmailRow) => row.direction !== 'unknown';
  const historical = new Map<string, GmailRow>();
  let duplicateProviderIdsCollapsed = 0;
  const hasValue = (field: unknown) =>
    field !== undefined && field !== null && (!Array.isArray(field) || field.length > 0);
  const parseMailboxes = (headerValue: string): string[] =>
    [...new Set(parseGmailMailboxes(headerValue).map(entry => entry.address))];
  // Every display name the From/To/Cc headers give an address, kept with that address in the saved evidence.
  const mailboxNames = (headers: GmailNativeHeader[]) => {
    const found = new Map<string, { address: string; name: string }>();
    for (const header of headers) {
      if (!['from', 'to', 'cc'].includes(header.name.toLowerCase())) continue;
      for (const { address, name } of parseGmailMailboxes(header.value)) {
        const label = name?.trim();
        if (label) found.set(`${address}\0${label}`, { address, name: label });
      }
    }
    return [...found.values()];
  };
  for (const candidate of messages) {
    object(candidate, ['message', 'direction', 'directionEvidence'], 'native Gmail message candidate');
    object(candidate.message, ['id', 'threadId', 'labelIds', 'historyId', 'internalDate', 'payload'], 'native Gmail message');
    const id = text(candidate.message.id, 'Gmail provider message ID');
    const threadId = takeout && candidate.message.threadId === null ? null : text(candidate.message.threadId, 'Gmail provider thread ID');
    requireValue(id.length <= 200 && (threadId === null || threadId.length <= 200), 'Gmail provider IDs exceed their bounds.');
    requireValue(selected.has('labelIds') || !hasValue(candidate.message.labelIds),
      'Gmail label IDs were returned but not selected.');
    requireValue(selected.has('historyId') || !hasValue(candidate.message.historyId),
      'Gmail historyId was returned but not selected.');
    requireValue(selected.has('internalDate') || !hasValue(candidate.message.internalDate),
      'Gmail internalDate was returned but not selected.');
    const labelsInput = !selected.has('labelIds') || candidate.message.labelIds === undefined ? [] :
      array(candidate.message.labelIds, 'Gmail label IDs');
    requireValue(labelsInput.length <= 100 && labelsInput.every(label =>
      typeof label === 'string' && label.length <= 200 && !/[\u0000-\u001f\u007f]/.test(label)),
    'Gmail label IDs exceed their bounds.');
    const labelIds = [...new Set(labelsInput as string[])];
    requireValue(!labelIds.includes('DRAFT'), 'Draft messages must be preserved as exclusions, not selected observations.');
    const historyId = !selected.has('historyId') || candidate.message.historyId === undefined || candidate.message.historyId === null ? null :
      text(candidate.message.historyId, 'Gmail historyId');
    requireValue(historyId === null || historyId.length <= 500, 'Gmail historyId exceeds its bound.');
    const internalDate = !selected.has('internalDate') || candidate.message.internalDate === undefined ||
      candidate.message.internalDate === null ? null :
      text(candidate.message.internalDate, 'Gmail internalDate');
    if (internalDate !== null) {
      requireValue(/^\d{1,16}$/.test(internalDate), 'Gmail internalDate must be an epoch-millisecond string.');
      const epoch = Number(internalDate);
      requireValue(Number.isSafeInteger(epoch) && epoch >= 0 && epoch <= 8.64e15,
        'Gmail internalDate is outside the supported range.');
      requireValue(new Date(epoch).toISOString() <= retrievedAt, 'Gmail internalDate cannot be later than retrieval.');
    }
    const payload = candidate.message.payload;
    if (payload !== undefined && payload !== null) object(payload, ['headers'], 'native Gmail payload');
    const headersInput = payload === undefined || payload === null || payload.headers === undefined ? [] :
      array(payload.headers, 'Gmail selected headers');
    requireValue(selected.has('payload.headers') || headersInput.length === 0,
      'Gmail headers were returned but not selected.');
    requireValue(headersInput.length <= 100, 'Gmail selected headers exceed their bounded row.');
    const nativeHeaders: GmailNativeHeader[] = (selected.has('payload.headers') ? headersInput : []).map(header => {
      object(header, ['name', 'value'], 'native Gmail header');
      const name = text(header.name, 'Gmail header name');
      const value = text(header.value, 'Gmail header value');
      requireValue((takeout ? NATIVE_HEADERS.slice(0, 3).concat('Date') : NATIVE_HEADERS)
        .some(allowed => allowed.toLowerCase() === name.toLowerCase()) &&
        value.length <= (takeout ? GMAIL_TAKEOUT_MAX_HEADER : 2000) && !/[\r\n\x00]/.test(value),
      'Unsupported or invalid Gmail header.');
      return { name, value };
    });
    const headerValues = (name: string) => nativeHeaders.filter(header => header.name.toLowerCase() === name.toLowerCase())
      .map(header => header.value);
    const senders = [...new Set(headerValues('from').flatMap(parseMailboxes))];
    const from = senders.length === 1 ? senders[0] : null;
    const to = [...new Set(headerValues('to').flatMap(parseMailboxes))];
    const cc = [...new Set(headerValues('cc').flatMap(parseMailboxes))];
    const bcc = [...new Set(headerValues('bcc').flatMap(parseMailboxes))];
    const headerNames = mailboxNames(nativeHeaders);
    const dateHeaders = headerValues('date');
    requireValue(dateHeaders.length <= 1, 'Multiple Gmail Date headers are unsupported.');
    let timestamp: string | null = null;
    if (dateHeaders.length === 1) {
      const sentAt = parseEmailSentTime(dateHeaders[0], retrievedAt);
      requireValue(sentAt !== null, 'Unsupported or future Gmail Date header format.');
      timestamp = sentAt;
    }
    const direction = candidate.direction;
    requireValue(direction === 'sent' || direction === 'received' || direction === 'unknown', 'Gmail direction must be explicit or unknown.');
    const directionEvidence = candidate.directionEvidence === null ? null : text(candidate.directionEvidence, 'Gmail direction evidence');
    requireValue(directionEvidence === null || directionEvidence.length <= 500, 'Gmail direction evidence exceeds its bound.');
    requireValue(direction === 'unknown' || directionEvidence !== null,
      'Known Gmail direction needs its captured evidence.');
    requireValue(direction === 'unknown' || selected.has('labelIds') || selected.has('payload.headers'),
      'Known Gmail direction needs selected evidence fields.');
    const row: GmailRow = { timestamp, direction, from, to, cc, providerMessageId: id,
      ...(bcc.length ? { bcc } : {}),
      ...(threadId !== null ? { providerThreadId: threadId } : {}),
      ...(selected.has('historyId') ? { providerHistoryId: historyId } : {}),
      ...(selected.has('internalDate') ? { internalDate } : {}),
      ...(selected.has('labelIds') ? { labelIds } : {}),
      ...(selected.has('payload.headers') ? { nativeHeaders, ...(headerNames.length ? { headerNames } : {}) } : {}),
      directionEvidence: directionEvidence === null ? [] : [directionEvidence] };
    const previous = observations.get(id);
    if (!previous) {
      observations.set(id, row);
      if (!takeout && attributed(row)) attributedHeaders.set(id, nativeHeaders);
      continue;
    }
    if (takeout) {
      duplicateProviderIdsCollapsed++;
      historical.set(id, mergeTakeoutGmailCopies(historical.get(id) ?? previous, row));
      observations.set(id, mergeTakeoutGmailRows(previous, row));
      continue;
    }
    requireValue(previous.providerThreadId === threadId &&
      (previous.providerHistoryId === null || historyId === null || previous.providerHistoryId === historyId) &&
      (previous.internalDate === null || internalDate === null || previous.internalDate === internalDate) &&
      (previous.direction === 'unknown' || direction === 'unknown' || previous.direction === direction),
    'Repeated Gmail provider IDs contain conflicting thread, history, date or direction evidence.');
    const headerValuesByName = (headers: GmailNativeHeader[]) => {
      const byName = new Map<string, string[]>();
      for (const header of headers) {
        const key = header.name.toLowerCase();
        byName.set(key, [...(byName.get(key) ?? []), header.value]);
      }
      return byName;
    };
    const previousHeaders = headerValuesByName(previous.nativeHeaders ?? []), nextHeaders = headerValuesByName(nativeHeaders);
    for (const [name, existingValues] of previousHeaders) {
      const incomingValues = nextHeaders.get(name);
      if (incomingValues) {
        requireValue(JSON.stringify([...existingValues].sort()) === JSON.stringify([...incomingValues].sort()),
          'Repeated Gmail provider IDs contain conflicting selected header evidence.');
      }
    }
    duplicateProviderIdsCollapsed++;
    const original = { ...previous };
    if (selected.has('historyId')) previous.providerHistoryId ??= historyId;
    if (selected.has('internalDate')) previous.internalDate ??= internalDate;
    previous.timestamp ??= timestamp;
    previous.direction = previous.direction === 'unknown' ? direction : previous.direction;
    previous.directionEvidence = [...new Set([...(previous.directionEvidence ?? []), ...(row.directionEvidence ?? [])])];
    if (selected.has('labelIds')) previous.labelIds = [...new Set([...(previous.labelIds ?? []), ...labelIds])];
    if (selected.has('payload.headers')) {
      previous.nativeHeaders = [...new Map([...(previous.nativeHeaders ?? []), ...nativeHeaders]
        .map(header => [`${header.name.toLowerCase()}\0${header.value}`, header])).values()];
      const mergedSenders = [...new Set((previous.nativeHeaders ?? []).filter(header => header.name.toLowerCase() === 'from')
        .flatMap(header => parseMailboxes(header.value)))];
      requireValue(mergedSenders.length <= 1, 'Repeated Gmail provider IDs contain conflicting sender headers.');
      previous.from = mergedSenders[0] ?? null;
      if (attributed(row)) attributedHeaders.set(id, [...(attributedHeaders.get(id) ?? []), ...nativeHeaders]);
      const recipientHeaders = attributedHeaders.get(id) ?? previous.nativeHeaders ?? [];
      previous.to = [...new Set(recipientHeaders.filter(header => header.name.toLowerCase() === 'to')
        .flatMap(header => parseMailboxes(header.value)))];
      previous.cc = [...new Set(recipientHeaders.filter(header => header.name.toLowerCase() === 'cc')
        .flatMap(header => parseMailboxes(header.value)))];
      if (row.bcc) previous.bcc = row.bcc;
      const mergedNames = mailboxNames(previous.nativeHeaders ?? []);
      if (mergedNames.length) previous.headerNames = mergedNames; else delete previous.headerNames;
    }
    // The pre-guard merge chain, kept separately: the union of every copy's recipients, first-seen date and direction.
    const past = { ...(historical.get(id) ?? original) };
    if (selected.has('historyId')) past.providerHistoryId ??= historyId;
    if (selected.has('internalDate')) past.internalDate ??= internalDate;
    past.timestamp ??= timestamp;
    if (past.direction === 'unknown') past.direction = direction;
    past.directionEvidence = [...new Set([...(past.directionEvidence ?? []), ...(row.directionEvidence ?? [])])];
    if (selected.has('labelIds')) past.labelIds = [...new Set([...(past.labelIds ?? []), ...labelIds])];
    if (selected.has('payload.headers')) {
      past.nativeHeaders = previous.nativeHeaders;
      const recipients = (name: string) => [...new Set((past.nativeHeaders ?? [])
        .filter(header => header.name.toLowerCase() === name).flatMap(header => parseMailboxes(header.value)))];
      Object.assign(past, { from: previous.from, to: recipients('to'), cc: recipients('cc') });
      if (row.bcc) past.bcc = row.bcc;
      if (previous.headerNames) past.headerNames = previous.headerNames; else delete past.headerNames;
    }
    historical.set(id, past);
    Object.assign(previous, knownGmailAttribution(original, row));
  }
  if ([...observations.values()].some(row => row.timestamp === null)) {
    gaps.push('One or more messages lack a selected Date header; sent time remains unknown and internalDate is not used as a substitute.');
  }
  const exclusionsInput = array(value.excludedCandidates, 'Gmail excluded candidates');
  requireValue(exclusionsInput.length <= 5000, 'Gmail exclusions exceed their bounded run.');
  const exclusions = exclusionsInput.map(exclusion => {
    object(exclusion, ['messageId', 'threadId', 'reason'], 'Gmail excluded candidate');
    const messageId = text(exclusion.messageId, 'excluded Gmail message ID');
    const threadId = exclusion.threadId === null ? null : text(exclusion.threadId, 'excluded Gmail thread ID');
    const reason = text(exclusion.reason, 'Gmail exclusion reason');
    requireValue(messageId.length <= 200 && (threadId === null || threadId.length <= 200) && reason.length <= 500,
      'Gmail exclusion exceeds its bounds.');
    requireValue(!observations.has(messageId), 'A Gmail provider ID cannot be both selected and excluded.');
    return { messageId, threadId, reason };
  });
  const sourceAccount = accountEvidence === 'owner-confirmed' ? rawAccount : null;
  const nativeProvenance: GmailNativeProvenance = { schemaVersion: 2, account: rawAccount, accountEvidence,
    selectedFields: selectedFields as string[], retrieval: { retrievedAt, asOf, route, query,
      pages: value.retrieval.pages as number, cursorComplete: value.retrieval.cursorComplete as boolean | null,
      cursors: cursors as string[] }, exclusions, duplicateProviderIdsCollapsed, gaps: gaps.map(gap => text(gap, 'Gmail coverage gap')),
      ...(takeout ? { connector: GMAIL_TAKEOUT_CONNECTOR } : {}) };
  return { account: sourceAccount, accountEvidence, retrievedAt, asOf,
    coverage: { start, end, completeness, basis }, observations: withHistoricalRows(observations, historical), nativeProvenance, originalBytes,
    inputDigest };
}

// Saved Gmail header metadata (addresses, direction, time) only; subjects, bodies, snippets and attachments are rejected.
function readGmailMetadata(file: string, dataClass: string): GmailSource {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, dataClass, 'Saved Gmail metadata', GMAIL_TAKEOUT_MAX_BYTES);
  requireValue(originalBytes.length <= 10 * 1024 * 1024 ||
    value?.kind === 'gmail-native-metadata-evidence' && value.connector === GMAIL_TAKEOUT_CONNECTOR,
  'Saved Gmail metadata exceeds its bounded run.');
  if (value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (value as Record<string, unknown>).schemaVersion === 2) {
    if ((value as Record<string, unknown>).kind === GWSCLI_GMAIL_KIND)
      return readGwscliGmailMetadata(value as Record<string, unknown>, file, originalBytes, inputDigest, dataClass);
    return readNativeGmailMetadata(value as Record<string, unknown>, originalBytes, inputDigest, dataClass);
  }
  object(value, ['dataClass', 'source', 'account', 'connector', 'fields', 'excluded', 'providerIds', 'rawRows', 'uniqueRows',
    'coverage', 'observations', 'retrievedAt', 'asOf'], 'Gmail metadata');
  requireValue(value.dataClass === dataClass && value.source === 'email', 'Invalid saved Gmail metadata.');
  const account = emailKey(text(value.account, 'Gmail account'));
  requireValue(account !== null, 'The Gmail account must be an email address.');
  object(value.coverage, ['start', 'end', 'completeness', 'basis'], 'Gmail coverage');
  const coverage = { start: instant(value.coverage.start, 'coverage start'), end: instant(value.coverage.end, 'coverage end'),
    completeness: text(value.coverage.completeness, 'coverage completeness'), basis: text(value.coverage.basis, 'coverage basis') };
  requireValue(coverage.completeness !== 'complete', 'Gmail metadata must keep its partial or unknown completeness.');
  const rows = array(value.observations, 'Gmail observations');
  requireValue(rows.length <= 1000, 'Gmail metadata exceeds its bounded run.');
  const address = (item: unknown) => {
    const key = emailKey(text(item, 'email address'));
    requireValue(key !== null, 'Gmail metadata holds only plain email addresses.');
    return key;
  };
  const observations = rows.map(row => {
    object(row, ['timestamp', 'direction', 'from', 'to', 'cc', 'batch', 'headerNames'], 'Gmail observation');
    requireValue(row.direction === 'sent' || row.direction === 'received', 'Gmail direction must be sent or received.');
    const parsed: GmailRow = { timestamp: instant(row.timestamp, 'Gmail timestamp'), direction: row.direction, from: address(row.from),
      to: array(row.to, 'Gmail recipients').map(address), cc: array(row.cc, 'Gmail copy recipients').map(address) };
    if (row.headerNames !== undefined) {
      const headers = array(row.headerNames, 'Gmail header names');
      requireValue(headers.length <= 100, 'Header names exceed the bounded metadata row.');
      parsed.headerNames = headers.map(header => {
        object(header, ['address', 'name'], 'Gmail header name');
        const key = address(header.address), name = text(header.name, 'Gmail header display name');
        requireValue(name.length <= 200 && [parsed.from, ...parsed.to, ...parsed.cc].includes(key),
          'Header names must be bounded and refer to a row address.');
        return { address: key, name };
      });
    }
    return parsed;
  });
  const retrievedAt = value.retrievedAt == null ? null : instant(value.retrievedAt, 'Gmail retrieval time');
  const asOf = value.asOf == null ? null : instant(value.asOf, 'Gmail as-of');
  return { account, accountEvidence: 'owner-confirmed', retrievedAt, asOf, coverage, observations, originalBytes, inputDigest };
}

function hasConfirmedGmailAccount(source: GmailSource) {
  return source.account !== null && (source.accountEvidence === 'owner-confirmed' ||
    (source.accountEvidence === undefined && source.nativeProvenance === undefined));
}

export { readGmailMetadata, readGmailNames, gmailAddressNames, humanName, parseGmailMailboxes, mergeTakeoutGmailRows,
  hasConfirmedGmailAccount, knownGmailAttribution, mergeTakeoutGmailCopies, historicalGmailRows, withHistoricalRows };
export type { GmailSource, GmailRow, GmailNames, GmailNativeProvenance, GmailNativeHeader, GmailNativeExclusion };
