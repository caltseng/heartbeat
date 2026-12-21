import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { emailKey } from '../core/identity.ts';
import { CollectionError, flagPairs, manualOutputLocation, parseEmailSentTime, publishText, requireValue, runCLI } from '../core/lib.ts';
import { GMAIL_TAKEOUT_CONNECTOR, GMAIL_TAKEOUT_MAX_BYTES, GMAIL_TAKEOUT_MAX_HEADER, GMAIL_TAKEOUT_MAX_MESSAGES,
  parseGmailMailboxes, type GmailNativeHeader } from './gmail-metadata.ts';
import { readZipEntry, streamZipEntry, zipEntries } from './zip-reader.ts';

const FILE = 'gmail-takeout-metadata.json';
const FIELDS = new Set(['from', 'to', 'cc', 'date', 'message-id', 'x-gm-msgid', 'x-gm-thrid', 'x-gmail-labels']);
const ENVELOPE_PREFIX = Buffer.from('From ');
const SEPARATOR = /^From \S+ (?: +)?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +\d{1,2} \d{2}:\d{2}:\d{2}(?: [+-]\d{4}| [A-Z]{2,5})? \d{4}$/;
const ENCODED_WORD = /=\?([^?\s]+)\?([bq])\?([^?\s]+)\?=/gi;

function decodeName(value: string) {
  let invalid = false;
  const decoded = value.trim().replace(/(\?=)[ \t]+(?==\?)/g, '$1')
    .replace(ENCODED_WORD, (_, charset: string, encoding: string, encoded: string) => {
      const base64 = encoding.toLowerCase() === 'b';
      if (base64 ? !/^[a-z0-9+/]+={0,2}$/i.test(encoded) || encoded.length % 4 === 1 : /=(?![a-f0-9]{2})/i.test(encoded)) {
        invalid = true;
        return '';
      }
      const bytes = base64 ? Buffer.from(encoded, 'base64') :
        Buffer.from(encoded.replace(/_/g, ' ').replace(/=([a-f0-9]{2})/gi, (_, hex: string) =>
          String.fromCharCode(parseInt(hex, 16))), 'latin1');
      try { return new TextDecoder(charset, { fatal: true }).decode(bytes); }
      catch (error) {
        if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
        invalid = true;
        return '';
      }
    }).trim();
  return invalid || !decoded || decoded.length > 200 || /[\u0000-\u001f\u007f\ufffd]|=\?/.test(decoded) ? null : decoded;
}

// Gmail's decimal IMAP IDs and its hex API IDs are the same unsigned 64-bit values.
function gmailId(value: string | undefined) {
  if (!value || !/^\d{1,20}$/.test(value)) return null;
  const id = BigInt(value);
  return id > 0n && id <= 0xffffffffffffffffn ? id.toString(16) : null;
}

function takeoutLabels(values: string[], malformed: () => void) {
  const labels = new Set<string>();
  const field = /[ \t]*(?:"((?:[^"\\]|\\.)*)"|([^",]*))[ \t]*(?:,|$)/y;
  for (const value of values) {
    let offset = 0;
    while (offset < value.length) {
      field.lastIndex = offset;
      const match = field.exec(value);
      if (!match) { malformed(); break; }
      offset = field.lastIndex;
      const label = match[1]?.replace(/\\(.)/g, '$1') ?? match[2].trim();
      if (label.length > 200 || /[\u0000-\u001f\u007f\ufffd]/.test(label)) malformed();
      else if (label) labels.add(label);
    }
  }
  return [...labels];
}

interface Counts { malformed: number; drafts: number; undated: number; withoutGmailId: number; withoutMessageId: number }
function project(headers: Map<string, string[]>, account: string, retrievedAt: string, counts: Counts) {
  const single = (field: string) => {
    const values = [...new Set(headers.get(field) ?? [])];
    if (values.length > 1) counts.malformed++;
    return values.length === 1 ? values[0] : undefined;
  };
  const malformed = () => { counts.malformed++; };
  const selected: GmailNativeHeader[] = [];
  let from: string | null = null;
  for (const [key, name] of [['from', 'From'], ['to', 'To'], ['cc', 'Cc']]) {
    const entries = (headers.get(key) ?? []).flatMap(value => parseGmailMailboxes(value, malformed));
    const addresses = new Set(entries.map(entry => entry.address));
    if (key === 'from' && addresses.size === 1) from = entries[0].address;
    const values = new Set(entries.map(({ address, name }) => {
      if (name === null) return address;
      const label = decodeName(name);
      if (label === null) { malformed(); return address; }
      return `"${label.replace(/["\\]/g, '\\$&')}" <${address}>`;
    }));
    const value = [...values].join(', ');
    requireValue(value.length <= GMAIL_TAKEOUT_MAX_HEADER, 'A projected Takeout header exceeds the supported size.', 'gmail_takeout_header');
    if (value) selected.push({ name, value });
  }
  const rawDate = single('date');
  const date = rawDate?.replace(/\s+\([^()]*\)$/, '').replace(/\s+/g, ' ')
    .replace(/ -0000$/, ' +0000')
    .replace(/ (\d\d:\d\d) (?=[+-]\d{4}|GMT|UT)/, ' $1:00 ');
  const sentAt = parseEmailSentTime(date, retrievedAt);
  if (sentAt) selected.push({ name: 'Date', value: new Date(sentAt).toUTCString() });
  const labelIds = takeoutLabels(headers.get('x-gmail-labels') ?? [], malformed);
  if (labelIds.some(label => /^drafts?$/i.test(label))) { counts.drafts++; return null; }
  requireValue(labelIds.length <= 100, 'A Takeout message exceeds the supported label count.', 'gmail_takeout_header');
  const rawProviderId = single('x-gm-msgid'), rawThreadId = single('x-gm-thrid'), rfc = single('message-id');
  const providerId = gmailId(rawProviderId), threadId = gmailId(rawThreadId);
  const rfcId = rfc && rfc.length <= 192 && /^<[^<>\s@]+@[^<>\s@]+>$/.test(rfc) ? `rfc822:${rfc}` : null;
  if (rawProviderId && !providerId || rawThreadId && !threadId || rfc && !rfcId || rawDate && !sentAt) malformed();
  if (!sentAt) counts.undated++;
  if (!providerId) counts.withoutGmailId++;
  if (!providerId && !rfcId) counts.withoutMessageId++;
  const sentLabel = labelIds.some(label => /^sent$/i.test(label));
  const direction = sentLabel || from === account ? 'sent' : from === null ? 'unknown' : 'received';
  return { message: { id: providerId ?? rfcId, threadId, labelIds, payload: { headers: selected } }, direction,
    directionEvidence: sentLabel ? 'Takeout Sent label' : from === account ? 'sender is the owner-confirmed account' :
      from === null ? null : 'sender is not the owner-confirmed account and no Takeout Sent label is present' };
}

type Message = NonNullable<ReturnType<typeof project>>;

async function scanMbox(chunks: AsyncIterable<Buffer>, accept: (message: Message) => void,
  account: string, retrievedAt: string, counts: Counts) {
  const digest = createHash('sha256');
  const missingIds: { message: Message; ordinal: number }[] = [];
  let ordinal = 0, inHeaders = false, headerBytes = 0, current: string | null = null;
  let parts: Buffer[] = [], length = 0, captured = 0;
  const headers = new Map<string, string[]>();
  const handleLine = (bytes: Buffer) => {
    if (!inHeaders && ordinal > 0 && !bytes.subarray(0, ENVELOPE_PREFIX.length).equals(ENVELOPE_PREFIX)) return;
    const line = bytes.toString('utf8').replace(/\r$/, '');
    const fits = length === bytes.length;
    if (fits && SEPARATOR.test(line)) {
      requireValue(!inHeaders, 'A Takeout message has no terminating header separator.', 'gmail_takeout_mbox');
      inHeaders = true;
      ordinal++;
      headerBytes = 0;
      current = null;
    } else if (ordinal === 0) {
      requireValue(fits && !line.trim(), 'Expected a Gmail Takeout mbox envelope at the beginning.', 'gmail_takeout_mbox');
    } else if (inHeaders) {
      if (fits && line === '') {
        inHeaders = false;
        const message = project(headers, account, retrievedAt, counts);
        headers.clear();
        if (message) {
          accept(message);
          if (message.message.id === null) missingIds.push({ message, ordinal });
        }
        return;
      }
      if (/^[ \t]/.test(line)) {
        if (current !== null) headers.get(current)!.push(`${headers.get(current)!.pop()} ${line.trim()}`);
      } else {
        const field = /^([!-9;-~]+):[ \t]*(.*)$/.exec(line);
        if (!field) counts.malformed++;
        const name = field?.[1].toLowerCase();
        current = name && FIELDS.has(name) ? name : null;
        if (current !== null) {
          const values = headers.get(current) ?? [];
          values.push(field![2].trim());
          headers.set(current, values);
        }
      }
      if (current !== null) {
        headerBytes += length;
        requireValue(fits && headerBytes <= GMAIL_TAKEOUT_MAX_HEADER && !line.includes('\0'),
          'A selected Takeout header exceeds its bounds or contains NUL.', 'gmail_takeout_header');
      }
    }
  };

  for await (const chunk of chunks) {
    digest.update(chunk);
    for (let offset = 0; offset < chunk.length;) {
      const lf = chunk.indexOf(10, offset);
      const boundary = lf === -1 ? chunk.length : lf;
      if (lf !== -1 && length === 0 && !inHeaders && ordinal > 0 &&
        !chunk.subarray(offset, Math.min(boundary, offset + ENVELOPE_PREFIX.length)).equals(ENVELOPE_PREFIX)) {
        offset = lf + 1;
        continue;
      }
      // Outside a header block, cap even an unterminated body line to a possible envelope.
      const cap = inHeaders ? GMAIL_TAKEOUT_MAX_HEADER : 256;
      const keep = Math.min(boundary - offset, cap - captured);
      if (keep > 0) { parts.push(chunk.subarray(offset, offset + keep)); captured += keep; }
      length += boundary - offset;
      if (lf !== -1) {
        handleLine(parts.length === 1 ? parts[0] : Buffer.concat(parts, captured));
        parts = [];
        length = captured = 0;
      }
      offset = boundary + 1;
    }
  }
  if (length) handleLine(parts.length === 1 ? parts[0] : Buffer.concat(parts, captured));
  requireValue(ordinal > 0 && !inHeaders, 'The input has no complete Takeout mbox messages.', 'gmail_takeout_mbox');
  const memberDigest = digest.digest('hex');
  for (const { message, ordinal } of missingIds) message.message.id = `takeout:${memberDigest}:${ordinal}`;
}

async function importGmailTakeout(input: string, output: string, mailbox: string, dataClass: 'private' | 'synthetic' = 'private') {
  const account = emailKey(mailbox), file = path.resolve(input), extension = path.extname(file).toLowerCase();
  requireValue(account !== null, 'Give the approved Gmail account as a plain address.', 'invalid_arguments');
  requireValue(extension === '.mbox' || extension === '.zip', 'Choose a Takeout .mbox or .zip file.', 'invalid_arguments');
  const folder = manualOutputLocation(output, dataClass), snapshot = path.join(folder, FILE);
  requireValue(!fs.lstatSync(snapshot, { throwIfNoEntry: false }), 'Choose a new output folder; the Takeout metadata file already exists.',
    'gmail_takeout_output_exists');
  if (dataClass === 'private') manualOutputLocation(path.dirname(file), dataClass);
  requireValue(fs.realpathSync(file) === file && fs.statSync(file).isFile(), 'Choose a non-redirected Takeout file.');
  const messages: Message[] = [];
  const retrievedAt = new Date().toISOString();
  const counts: Counts = { malformed: 0, drafts: 0, undated: 0, withoutGmailId: 0, withoutMessageId: 0 };
  let members = 0, projectedBytes = 0;
  const accept = (message: Message) => {
    projectedBytes += Buffer.byteLength(JSON.stringify(message)) + (message.message.id === null ? 90 : 1);
    requireValue(messages.length < GMAIL_TAKEOUT_MAX_MESSAGES && projectedBytes < GMAIL_TAKEOUT_MAX_BYTES,
      'Takeout metadata exceeds one snapshot; export smaller label selections or ZIP parts.', 'gmail_takeout_size');
    messages.push(message);
  };
  const scan = (chunks: AsyncIterable<Buffer>) => scanMbox(chunks, accept, account, retrievedAt, counts);
  if (extension === '.mbox') {
    await scan(fs.createReadStream(file));
    members++;
  } else {
    const fd = fs.openSync(file, 'r');
    try {
      const entries = [...zipEntries(fd, fs.fstatSync(fd).size, 10000, 12, name => /\.mbox$/i.test(name))];
      requireValue(entries.length > 0, 'This Takeout ZIP contains no mbox files.', 'gmail_takeout_mbox');
      for (const entry of entries) {
        if (entry.expanded === 0) { await readZipEntry(fd, entry); continue; }
        await scan(streamZipEntry(fd, entry));
        members++;
      }
    } finally { fs.closeSync(fd); }
  }
  requireValue(messages.length > 0, 'No non-draft Takeout messages were found; no metadata file was written.', 'gmail_takeout_mbox');
  const gaps = ['Only messages in the local Takeout export were scanned; Gmail history completeness is unknown.',
    ...(counts.malformed ? [`${counts.malformed} malformed header lines or values were ignored.`] : []),
    ...(counts.undated ? [`${counts.undated} messages have no usable Date header.`] : []),
    ...(counts.drafts ? [`${counts.drafts} drafts were excluded.`] : []),
    ...(counts.withoutGmailId ? [`${counts.withoutGmailId} messages lack X-GM-MSGID and cannot be matched to Gmail API message IDs.`] : []),
    ...(counts.withoutMessageId ? [`${counts.withoutMessageId} messages lack any message ID; only replay of the same mbox can identify them.`] : [])];
  const bytes = JSON.stringify({ schemaVersion: 2, dataClass, kind: 'gmail-native-metadata-evidence', source: 'email',
    connector: GMAIL_TAKEOUT_CONNECTOR, account, accountEvidence: 'owner-confirmed',
    selectedFields: ['id', 'threadId', 'labelIds', 'payload.headers'],
    retrieval: { retrievedAt, asOf: null, route: 'Local Google Takeout Gmail mbox', query: null, pages: members,
      cursorComplete: null, cursors: [] },
    coverage: { start: null, end: null, completeness: 'partial', basis: 'Local Takeout file only', gaps },
    messages, excludedCandidates: [] }) + '\n';
  requireValue(Buffer.byteLength(bytes) <= GMAIL_TAKEOUT_MAX_BYTES, 'Takeout metadata exceeds one snapshot.', 'gmail_takeout_size');
  publishText(snapshot, bytes);
  return { snapshot, messages: messages.length, gaps };
}

function main() {
  return runCLI(async () => {
    const usage = 'Usage: contacts:gmail-takeout --input <private .mbox or .zip> --account <approved mailbox> --output <fresh private folder>';
    const { flags } = flagPairs(process.argv.slice(2), ['--input', '--account', '--output'], { invalid: usage, code: 'invalid_arguments' });
    const input = flags.get('--input'), account = flags.get('--account'), output = flags.get('--output');
    requireValue(input && account && output, usage, 'invalid_arguments');
    const result = await importGmailTakeout(input, output, account);
    process.stdout.write(`Saved header metadata for ${result.messages} messages in ${FILE}.\n${result.gaps.join('\n')}\n`);
    return 2;
  }, error => {
    process.stderr.write(`Takeout import failed [${error.code ?? 'unexpected_error'}]: ` +
      `${error instanceof CollectionError && !error.code.startsWith('native_meta_') ? error.message :
        'Check that the local archive is intact and the input and fresh output folder are accessible.'}\n`);
    return 1;
  });
}
if (require.main === module) void main();

export { importGmailTakeout };
