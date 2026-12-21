import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { capturedPhoneKey } from '../core/identity.ts';
import { flagPairs, hash, manualOutputLocation, publish, readPrivateFile, readPrivateJSON, requireValue, runCLI } from '../core/lib.ts';
import { isTimeZone, localDate } from '../core/period.ts';

const SCHEMA = 'whatsapp-chat-days-v1';
const MAX_CHATS = 25, MAX_PARTICIPANTS = 100, MAX_DAYS = 10000, MAX_BATCHES = 200;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d\d-\d\d$/;
function valid(condition: unknown): asserts condition {
  requireValue(condition, 'Invalid or unsupported WhatsApp metadata.', 'invalid_whatsapp_metadata');
}
const shape = <const K extends string>(value: unknown, keys: readonly K[]): value is Record<K, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const cleanName = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 200 && value === value.trim() && value !== '' && !/[\p{Cc}\u2028\u2029]/u.test(value);
const uuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const day = (value: unknown): value is string => typeof value === 'string' && DAY.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const instant = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const array = (value: unknown, limit: number): value is unknown[] => Array.isArray(value) && value.length <= limit;
const maxDay = (days: Iterable<string>) => {
  let newest: string | null = null;
  for (const date of days) if (!newest || date > newest) newest = date;
  return newest;
};

interface Participant {
  name: string | null;
  phone: string | null;
  self: boolean;
  days: string[];
}
interface ChatDays {
  id: string;
  name: string;
  kind: 'direct' | 'group';
  participants: Participant[];
  days: string[];
}
interface WhatsAppBatch {
  schema: typeof SCHEMA;
  dataClass: 'private';
  method: 'web' | 'iphone-txt';
  account: string;
  retrievedAt: string;
  timeZone: string;
  chats: ChatDays[];
}
interface ChatObservations {
  kind: ChatDays['kind'];
  observations: { chat: ChatDays; batch: WhatsAppBatch }[];
}

function dates(value: unknown, asOf: string, limit = MAX_DAYS): string[] {
  valid(array(value, limit) && value.every((date): date is string => day(date) && date <= asOf));
  valid(new Set(value).size === value.length);
  return value;
}

function participant(value: unknown, asOf: string, method: WhatsAppBatch['method']): Participant {
  valid(shape(value, ['name', 'phone', 'self', 'days']));
  const { name, phone, self } = value;
  valid(name === null || cleanName(name));
  valid(phone === null || typeof phone === 'string' && capturedPhoneKey(phone) === phone);
  valid(typeof self === 'boolean' && (name !== null || phone !== null || self));
  return {
    name: typeof name === 'string' ? name : null,
    phone: typeof phone === 'string' ? phone : null,
    self, days: dates(value.days, asOf, method === 'web' ? 0 : MAX_DAYS)
  };
}

function whatsappBatch(value: unknown, now = Date.now()): WhatsAppBatch {
  valid(shape(value, ['schema', 'dataClass', 'method', 'account', 'retrievedAt', 'timeZone', 'chats']));
  const { schema, dataClass, method, account, retrievedAt, timeZone } = value;
  valid(schema === SCHEMA && dataClass === 'private' && (method === 'web' || method === 'iphone-txt') &&
    uuid(account) && instant(retrievedAt) && Date.parse(retrievedAt) <= now && typeof timeZone === 'string' && isTimeZone(timeZone));
  const asOf = localDate(retrievedAt, timeZone);
  valid(array(value.chats, method === 'web' ? MAX_CHATS : 1) && value.chats.length > 0);
  const ids = new Set<string>();
  const chats = value.chats.map((row): ChatDays => {
    valid(shape(row, ['id', 'name', 'kind', 'participants', 'days']));
    const { id, name, kind } = row;
    valid(uuid(id) && !ids.has(id) && cleanName(name) && (kind === 'direct' || kind === 'group'));
    ids.add(id);
    const days = dates(row.days, asOf, method === 'web' ? 1 : MAX_DAYS);
    const chatDays = new Set(days);
    valid(array(row.participants, MAX_PARTICIPANTS));
    const participants = row.participants.map(item => participant(item, asOf, method));
    const peers = participants.filter(item => !item.self);
    const phones = participants.map(item => item.phone).filter(Boolean);
    valid(participants.length - peers.length <= 1 && (kind !== 'direct' || peers.length <= 1) &&
      new Set(phones).size === phones.length && participants.every(item => item.days.every(date => chatDays.has(date))));
    return { id, name, kind, participants, days };
  });
  return { schema, dataClass, method, account, retrievedAt, timeZone, chats };
}

// Dates stay attached to the roster actually observed with them. Later membership is not evidence of earlier contact.
function mergeWhatsApp(batches: readonly WhatsAppBatch[]) {
  const chats = new Map<string, ChatObservations>();
  for (const batch of [...batches].sort((a, b) => a.retrievedAt.localeCompare(b.retrievedAt))) {
    for (const chat of batch.chats) {
      const key = `${batch.account}:${chat.id}`;
      const entry: ChatObservations = chats.get(key) ?? { kind: chat.kind, observations: [] };
      valid(entry.kind === chat.kind);
      entry.observations.push({ chat, batch });
      chats.set(key, entry);
    }
  }
  return chats;
}

function readWhatsAppBatches(files: readonly string[]) {
  valid(files.length <= MAX_BATCHES);
  const seen = new Set<string>();
  const batches = files.flatMap((file, index) => {
    const input = readPrivateJSON(file, 'private', 'WhatsApp metadata', 2 * 1024 * 1024);
    const batch = whatsappBatch(input.value);
    // Before retaining bytes, reject extra JSON tokens hidden behind duplicate keys or alternate encodings.
    const compact = input.originalBytes.toString('utf8').replace(/"(?:[^"\\]|\\.)*"|[ \t\r\n]+/gs,
      token => token.startsWith('"') ? token : '');
    valid(compact === JSON.stringify(input.value));
    if (seen.has(input.inputDigest)) return [];
    seen.add(input.inputDigest);
    return [{ originalBytes: input.originalBytes, inputDigest: input.inputDigest, batch,
      file: `whatsapp-${index + 1}.original.json` }];
  });
  return { batches, chats: mergeWhatsApp(batches.map(row => row.batch)) };
}
type WhatsAppInput = ReturnType<typeof readWhatsAppBatches>;

// The owner reviews actual message starts so a multiline body cannot supply false sender or date metadata.
function projectIPhoneChat(bytes: Buffer, manifest: unknown, retrievedAt: string): WhatsAppBatch {
  valid(shape(manifest, ['schema', 'account', 'timeZone', 'dateOrder', 'sha256', 'chat', 'messageStarts']) &&
    manifest.schema === 'whatsapp-iphone-days-ledger-v1' && manifest.sha256 === hash(bytes) &&
    (manifest.dateOrder === 'DMY' || manifest.dateOrder === 'MDY'));
  valid(shape(manifest.chat, ['id', 'name', 'kind', 'participants']) &&
    array(manifest.chat.participants, MAX_PARTICIPANTS) && array(manifest.messageStarts, 100000));
  const { id, name, kind } = manifest.chat;
  const byLabel = new Map<string, Participant>();
  for (const row of manifest.chat.participants) {
    valid(shape(row, ['sender', 'name', 'phone', 'self']) && cleanName(row.sender) && !row.sender.includes(': ') &&
      !byLabel.has(row.sender));
    byLabel.set(row.sender, participant({ name: row.name, phone: row.phone, self: row.self, days: [] }, '', 'iphone-txt'));
  }
  valid([...byLabel.values()].filter(item => item.self).length === 1 &&
    (kind !== 'direct' || byLabel.size === 2));
  const starts = manifest.messageStarts;
  valid(starts.every((line, index) => typeof line === 'number' && Number.isSafeInteger(line) && line > 0 &&
    (!index || line > Number(starts[index - 1]))));
  const allDays = new Set<string>();
  const bySender = new Map<Participant, Set<string>>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let cursor = 0, line = 1, index = 0;
  while (cursor < bytes.length && index < starts.length) {
    const end = bytes.indexOf(10, cursor);
    if (line === starts[index]) {
      // Locate the delimiter in bytes; do not decode the message after it.
      const stop = Math.min(end < 0 ? bytes.length : end, cursor + 1024);
      const prefix = bytes.subarray(cursor, stop);
      const close = prefix.indexOf('] ');
      const separator = close < 0 ? -1 : prefix.indexOf(': ', close + 2);
      valid(separator > close + 2);
      let header: string;
      try { header = decoder.decode(prefix.subarray(0, separator)); }
      catch { valid(false); }
      const match = /^\u200e?\[(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4}), (\d{1,2}):[0-5]\d:[0-5]\d(?:[ \u00a0\u202f](AM|PM))?\] (.+)$/u.exec(header);
      valid(match);
      const [, first, second, year, hour, meridiem, sender] = match;
      const [d, m] = manifest.dateOrder === 'DMY' ? [first, second] : [second, first];
      const date = `${year.length === 2 ? `20${year}` : year}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
      const person = byLabel.get(sender);
      valid(day(date) && person && (meridiem ? Number(hour) >= 1 && Number(hour) <= 12 : Number(hour) <= 23));
      const days = bySender.get(person) ?? new Set<string>();
      days.add(date);
      bySender.set(person, days);
      allDays.add(date);
      index++;
    }
    if (end < 0) break;
    cursor = end + 1;
    line++;
  }
  valid(index === starts.length);
  const participants = [...byLabel.values()].filter(person => kind === 'direct' || bySender.has(person))
    .map(person => ({ ...person, days: [...bySender.get(person) ?? []].sort() }));
  return whatsappBatch({ schema: SCHEMA, dataClass: 'private', method: 'iphone-txt', account: manifest.account,
    timeZone: manifest.timeZone, retrievedAt, chats: [{ id, name, kind, participants, days: [...allDays].sort() }] });
}

export function main() {
  return runCLI(async () => {
    const usage = 'Usage: contacts:whatsapp-days --txt <Without Media TXT> --ledger <reviewed private JSON> --output <private directory>';
    const { flags } = flagPairs(process.argv.slice(2), ['--txt', '--ledger', '--output'], { pairs: usage, invalid: usage });
    requireValue(flags.size === 3, usage);
    const output = manualOutputLocation(flags.get('--output'), 'private');
    process.stdout.write('Estimate: 0 provider calls, 2 local reads; usually a few seconds for one reviewed export.\n');
    const { value } = readPrivateJSON(flags.get('--ledger'), 'private', 'WhatsApp TXT review', 2 * 1024 * 1024);
    const bytes = readPrivateFile(flags.get('--txt'), 16 * 1024 * 1024, 'Choose a bounded local WhatsApp TXT outside Git.');
    try {
      const batch = projectIPhoneChat(bytes, value, new Date().toISOString());
      publish(path.join(output, `whatsapp-days-${randomUUID()}.private.json`), batch);
    } finally { bytes.fill(0); }
    process.stdout.write('Saved one private batch of WhatsApp contact dates. Coverage is partial.\n');
    return 2;
  }, () => {
    process.stderr.write('WhatsApp dates not saved. Check the private input format, review ledger and output folder.\n');
  });
}
if (require.main === module) main();

export { maxDay, mergeWhatsApp, projectIPhoneChat, readWhatsAppBatches, whatsappBatch };
export type { Participant, WhatsAppBatch, WhatsAppInput };
