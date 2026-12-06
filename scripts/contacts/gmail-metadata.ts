import { emailKey, comparableName } from './connection-identity.ts';
import { readMetadata } from './messages-observations.ts';
import { array, object, text, instant, requireValue } from './lib.ts';

interface GmailRow { timestamp: string; direction: 'sent' | 'received'; from: string; to: string[]; cc: string[];
  headerNames?: { address: string; name: string }[] }
interface GmailSource {
  account: string;
  retrievedAt?: string | null;
  asOf?: string | null;
  coverage: { start: string; end: string; completeness: string; basis: string };
  observations: GmailRow[];
  originalBytes?: Buffer;
  inputDigest?: string;
}
interface GmailNames {
  names: Map<string, Map<string, string>>;
  originalBytes: Buffer;
  inputDigest: string;
}

function readGmailNames(file: string, dataClass: string): GmailNames {
  const { value, originalBytes, inputDigest } = readMetadata(file, dataClass);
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

// Saved Gmail header metadata (addresses, direction, time) only; subjects, bodies, snippets and attachments are rejected.
function readGmailMetadata(file: string, dataClass: string): GmailSource {
  const { value, originalBytes, inputDigest } = readMetadata(file, dataClass);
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
  return { account, retrievedAt, asOf, coverage, observations, originalBytes, inputDigest };
}

export { readGmailMetadata, readGmailNames };
export type { GmailSource, GmailRow, GmailNames };
