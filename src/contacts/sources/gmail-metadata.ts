import { array, object, text, instant, parseEmailSentTime, requireValue, readPrivateJSON } from '../core/lib.ts';
import { emailKey, comparableName } from '../core/identity.ts';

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
}
interface GmailRow { timestamp: string | null; direction: 'sent' | 'received' | 'unknown'; from: string | null; to: string[]; cc: string[];
  headerNames?: { address: string; name: string }[];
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
}
interface GmailNames {
  names: Map<string, Map<string, string>>;
  originalBytes: Buffer;
  inputDigest: string;
}

function readGmailNames(file: string, dataClass: string): GmailNames {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, dataClass);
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

const NATIVE_HEADERS = ['From', 'To', 'Cc', 'Bcc', 'Date', 'List-Id', 'Precedence', 'Auto-Submitted'];
const NATIVE_FIELDS = ['id', 'threadId', 'labelIds', 'historyId', 'internalDate', 'payload.headers'];

function readNativeGmailMetadata(value: Record<string, unknown>, originalBytes: Buffer, inputDigest: string,
  dataClass: string): GmailSource {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'source', 'connector', 'account', 'accountEvidence', 'selectedFields',
    'retrieval', 'coverage', 'messages', 'excludedCandidates'], 'native Gmail metadata');
  requireValue(value.schemaVersion === 2 && value.dataClass === dataClass && value.kind === 'gmail-native-metadata-evidence' &&
    value.source === 'email' && value.connector === 'gmail-metadata-native-v2',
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
  requireValue(messages.length <= 5000, 'Native Gmail metadata exceeds its bounded run.');
  const observations = new Map<string, GmailRow>();
  let duplicateProviderIdsCollapsed = 0;
  const hasValue = (field: unknown) =>
    field !== undefined && field !== null && (!Array.isArray(field) || field.length > 0);
  const parseMailboxes = (headerValue: string): string[] => {
    requireValue(!/[\r\n\x00]/.test(headerValue), 'Gmail header values must not contain control characters.');
    const addresses: string[] = [];
    let part = '', quoted = false, escaped = false, angle = false;
    const emit = () => {
      const item = part.trim();
      part = '';
      if (!item) return;
      const match = /^(?:(?:"(?:[^"\\]|\\.)*"|[^"<>:;]+)\s*)?<([^<>]+)>$/.exec(item);
      const address = emailKey(match ? match[1].trim() : item);
      if (address !== null) addresses.push(address);
    };
    for (const char of headerValue) {
      if (escaped) { part += char; escaped = false; continue; }
      if (quoted && char === '\\') { part += char; escaped = true; continue; }
      if (char === '"') quoted = !quoted;
      if (!quoted) {
        if (char === '<') { requireValue(!angle, 'Malformed Gmail mailbox header.'); angle = true; }
        if (char === '>') { requireValue(angle, 'Malformed Gmail mailbox header.'); angle = false; }
        if (!angle && char === ',') { emit(); continue; }
      }
      part += char;
    }
    requireValue(!quoted && !escaped && !angle, 'Malformed Gmail mailbox header.');
    emit();
    return [...new Set(addresses)];
  };
  for (const candidate of messages) {
    object(candidate, ['message', 'direction', 'directionEvidence'], 'native Gmail message candidate');
    object(candidate.message, ['id', 'threadId', 'labelIds', 'historyId', 'internalDate', 'payload'], 'native Gmail message');
    const id = text(candidate.message.id, 'Gmail provider message ID');
    const threadId = text(candidate.message.threadId, 'Gmail provider thread ID');
    requireValue(id.length <= 200 && threadId.length <= 200, 'Gmail provider IDs exceed their bounds.');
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
      requireValue(NATIVE_HEADERS.some(allowed => allowed.toLowerCase() === name.toLowerCase()) &&
        value.length <= 2000 && !/[\r\n\x00]/.test(value), 'Unsupported or invalid Gmail header.');
      return { name, value };
    });
    const headerValues = (name: string) => nativeHeaders.filter(header => header.name.toLowerCase() === name.toLowerCase())
      .map(header => header.value);
    const senders = [...new Set(headerValues('from').flatMap(parseMailboxes))];
    const from = senders.length === 1 ? senders[0] : null;
    const to = [...new Set(headerValues('to').flatMap(parseMailboxes))];
    const cc = [...new Set(headerValues('cc').flatMap(parseMailboxes))];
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
    const row: GmailRow = { timestamp, direction, from, to, cc, providerMessageId: id, providerThreadId: threadId,
      ...(selected.has('historyId') ? { providerHistoryId: historyId } : {}),
      ...(selected.has('internalDate') ? { internalDate } : {}),
      ...(selected.has('labelIds') ? { labelIds } : {}),
      ...(selected.has('payload.headers') ? { nativeHeaders } : {}),
      directionEvidence: directionEvidence === null ? [] : [directionEvidence] };
    const previous = observations.get(id);
    if (!previous) { observations.set(id, row); continue; }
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
      previous.to = [...new Set((previous.nativeHeaders ?? []).filter(header => header.name.toLowerCase() === 'to')
        .flatMap(header => parseMailboxes(header.value)))];
      previous.cc = [...new Set((previous.nativeHeaders ?? []).filter(header => header.name.toLowerCase() === 'cc')
        .flatMap(header => parseMailboxes(header.value)))];
    }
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
      cursors: cursors as string[] }, exclusions, duplicateProviderIdsCollapsed, gaps: gaps.map(gap => text(gap, 'Gmail coverage gap')) };
  return { account: sourceAccount, accountEvidence, retrievedAt, asOf,
    coverage: { start, end, completeness, basis }, observations: [...observations.values()], nativeProvenance, originalBytes, inputDigest };
}

// Saved Gmail header metadata (addresses, direction, time) only; subjects, bodies, snippets and attachments are rejected.
function readGmailMetadata(file: string, dataClass: string): GmailSource {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, dataClass);
  if (value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (value as Record<string, unknown>).schemaVersion === 2) {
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

export { readGmailMetadata, readGmailNames };
export type { GmailSource, GmailRow, GmailNames, GmailNativeProvenance, GmailNativeHeader, GmailNativeExclusion };
