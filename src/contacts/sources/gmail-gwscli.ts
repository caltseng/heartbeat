import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { CollectionError, array, object, text, instant, requireValue, hash, isDigest, decodeJSON, readPrivateFile, errorCode,
  manualOutputLocation, persist, openLock, releaseLock, runCLI, flagPairs, readJSONValue } from '../core/lib.ts';
import { emailKey } from '../core/identity.ts';
import type { GmailRow, GmailSource, GmailNativeExclusion, GmailNativeProvenance } from './gmail-metadata.ts';

// Gmail metadata saved by the official gwscli: `gmail search_threads --view THREAD_VIEW_IDS_ONLY` over approved month
// partitions, then `gmail get_thread --messageFormat METADATA_ONLY` per thread. gwscli 1.0.6 returns no payload.headers
// and rejects --fields on Gmail commands; display names come from its `addressDisplayNames`, never from rebuilt headers.
export const GWSCLI_GMAIL_KIND = 'gmail-gwscli-metadata';
export const GWSCLI_GMAIL_CONNECTOR = 'gwscli-gmail-metadata-only-v1';
export const GWSCLI_NAME_PROVENANCE = 'gwscli parsed RFC 5322 header names';
export const GWSCLI_GMAIL_MANIFEST = 'gmail-gwscli-metadata.json';
const ROUTE = 'gwscli gmail search_threads --view THREAD_VIEW_IDS_ONLY; gmail get_thread --messageFormat METADATA_ONLY';
const PAGE_SIZE = 50, MAX_BYTES = 10 * 1024 * 1024, MAX_CALLS = 5000, MAX_MINUTES = 240, CALL_TIMEOUT_MS = 120000;
const MAX_CONSECUTIVE_FAILURES = 3;
const MESSAGE_FIELDS = ['id', 'threadId', 'historyId', 'internalDate', 'date', 'labelIds', 'sizeEstimate', 'viewUrl', 'sender',
  'toRecipients', 'ccRecipients', 'bccRecipients', 'addressDisplayNames', 'originalMessageId'];
const SELECTED_FIELDS = ['id', 'threadId', 'historyId', 'internalDate', 'date', 'labelIds', 'sender', 'toRecipients',
  'ccRecipients', 'bccRecipients', 'addressDisplayNames'];
// Never saved: gwscli fills these only for content formats and views.
const CONTENT_FIELDS = ['subject', 'snippet', 'plaintextBody', 'htmlBody', 'raw', 'attachments', 'attachmentIds'];
const DAY = /^\d{4}-\d\d-\d\d$/;

interface Partition { start: string; end: string; query: string; pages: number; nextPageToken: string | null; done: boolean;
  capped: boolean }
interface SavedResponse { file: string; command: 'search_threads' | 'get_thread'; partition: number | null; threadId: string | null;
  sha256: string; bytes: number; at: string }
interface Manifest {
  schemaVersion: 2; dataClass: string; kind: typeof GWSCLI_GMAIL_KIND; source: 'email'; connector: typeof GWSCLI_GMAIL_CONNECTOR;
  account: string; accountEvidence: 'owner-confirmed';
  window: { start: string; end: string };
  budget: { maxCalls: number; maxMinutes: number };
  status: 'partial' | 'finished';
  startedAt: string; updatedAt: string; calls: number; activeMs: number;
  partitions: Partition[];
  threads: { id: string; response: number | null; failed?: boolean }[];
  omitted: { reason: string; count: number }[];
  responses: SavedResponse[];
  gaps: string[];
}
type Execute = (args: string[], limits: { timeoutMs: number; maxBytes: number }) => Buffer;
interface RetrieveOptions { account: string; start: string; end: string; maxCalls: number; maxMinutes: number; output: string;
  dataClass?: string; executable?: string }
interface RetrieveDependencies { execute?: Execute; now?: () => number }

const iso = (day: string) => `${day}T00:00:00.000Z`;
const gmailDay = (day: string) => day.replace(/-/g, '/');
function validDay(value: string, label: string) {
  requireValue(DAY.test(value) && new Date(iso(value)).toISOString().slice(0, 10) === value, `${label} must be a YYYY-MM-DD date.`);
  return value;
}
// Month partitions keep each search small enough that pagination, not a silent provider cap, carries the window.
function partitions(start: string, end: string): Partition[] {
  const result: Partition[] = [];
  for (let from = start; from < end;) {
    const date = new Date(iso(from));
    const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
    const to = next < end ? next : end;
    result.push({ start: from, end: to, query: `after:${gmailDay(from)} before:${gmailDay(to)}`, pages: 0, nextPageToken: null,
      done: false, capped: false });
    from = to;
  }
  return result;
}

// Gmail commands print the bare response their `--schema` documents; a `{"content": <response>}` wrapper (the Sheets
// commands' shape) is accepted too. `{}` means no matching items.
function unwrap(value: unknown, label: string): Record<string, unknown> {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), `${label} must be a JSON object.`, 'gwscli_shape');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length === 1 && Object.hasOwn(record, 'content')) return unwrap(record.content, label);
  return record;
}
function contentFieldsIn(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(contentFieldsIn);
  if (value === null || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, item]) => CONTENT_FIELDS.includes(key) || contentFieldsIn(item));
}

function executeGwscli(executable: string): Execute {
  return (args, limits) => {
    const result = spawnSync(executable, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      timeout: limits.timeoutMs, maxBuffer: limits.maxBytes, env: { ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' } });
    requireValue(!result.error && result.status === 0 && result.signal === null,
      `Official gwscli ${args[1]} failed; inspect authentication locally. Rerun the same command to resume.`, 'gwscli_failed');
    requireValue(result.stderr.length === 0, 'gwscli reported a prompt or warning; inspect locally.', 'gwscli_warning');
    return result.stdout;
  };
}

function recordGaps(manifest: Manifest) {
  const gaps: string[] = [];
  // The budget is a total across reruns: once it is spent, only a newly approved larger budget resumes the run.
  const spent = manifest.calls >= manifest.budget.maxCalls || manifest.activeMs >= manifest.budget.maxMinutes * 60000;
  const resume = spent ? 'the approved budget is spent; resume only with a newly approved larger --max-calls or --max-minutes.' :
    'rerun the same command to resume.';
  const open = manifest.partitions.filter(partition => !partition.done).length;
  if (open) gaps.push(`${open} of ${manifest.partitions.length} search partitions are unfinished; ${resume}`);
  const capped = manifest.partitions.filter(partition => partition.capped).length;
  if (capped) gaps.push(`${capped} search partitions ended on a full page without a cursor and may be capped.`);
  const pending = manifest.threads.filter(thread => thread.response === null && !thread.failed).length;
  if (pending) gaps.push(`${pending} of ${manifest.threads.length} threads are not yet read; ${resume}`);
  const failed = manifest.threads.filter(thread => thread.response === null && thread.failed).length;
  if (failed) gaps.push(`${failed} threads could not be read (gwscli failed, for example a thread deleted after search); a rerun retries them.`);
  const omitted = manifest.omitted.reduce((sum, item) => sum + item.count, 0);
  if (omitted) gaps.push(`gwscli omitted at least ${omitted} matching threads for security or policy reasons; they cannot be retried.`);
  manifest.gaps = gaps;
  manifest.status = open || pending || failed ? 'partial' : 'finished';
}

// Saves original gwscli responses unchanged within the approved call and time budget; rerunning resumes the same run.
function retrieveGmailMetadata(options: RetrieveOptions, dependencies: RetrieveDependencies = {}) {
  const dataClass = options.dataClass ?? 'private';
  const account = emailKey(options.account);
  requireValue(account !== null, 'Give the approved Gmail account as a plain email address.');
  const start = validDay(options.start, 'Window start'), end = validDay(options.end, 'Window end (exclusive)');
  requireValue(start < end, 'The window start must be before its exclusive end.');
  requireValue(Number.isSafeInteger(options.maxCalls) && options.maxCalls >= 1 && options.maxCalls <= MAX_CALLS &&
    Number.isFinite(options.maxMinutes) && options.maxMinutes > 0 && options.maxMinutes <= MAX_MINUTES,
  `Approve a call budget of 1-${MAX_CALLS} and a time budget of at most ${MAX_MINUTES} minutes.`);
  const folder = manualOutputLocation(path.resolve(options.output), dataClass);
  const file = path.join(folder, GWSCLI_GMAIL_MANIFEST), responses = path.join(folder, 'responses');
  const execute = dependencies.execute ?? executeGwscli(options.executable ?? 'gwscli');
  const clock = dependencies.now ?? Date.now, began = clock();
  const lock = path.join(folder, 'gmail-gwscli.lock');
  const fd = openLock(lock, () => new CollectionError('run_locked', 'Another Gmail retrieval is using this folder.'), {});
  try {
    let manifest: Manifest;
    if (fs.existsSync(file)) {
      manifest = readJSONValue(file) as Manifest;
      requireValue(manifest?.kind === GWSCLI_GMAIL_KIND && manifest.dataClass === dataClass && manifest.account === account &&
        manifest.window?.start === start && manifest.window?.end === end,
      'This folder holds a different account or window; resume with the original values or choose an empty folder.', 'resume_mismatch');
    } else {
      requireValue(fs.readdirSync(folder).every(name => name === 'gmail-gwscli.lock'), 'Choose an empty private folder.', 'existing_output');
      const at = new Date(began).toISOString();
      manifest = { schemaVersion: 2, dataClass, kind: GWSCLI_GMAIL_KIND, source: 'email', connector: GWSCLI_GMAIL_CONNECTOR,
        account, accountEvidence: 'owner-confirmed', window: { start, end }, budget: { maxCalls: options.maxCalls,
          maxMinutes: options.maxMinutes }, status: 'partial', startedAt: at, updatedAt: at, calls: 0, activeMs: 0,
        partitions: partitions(start, end), threads: [], omitted: [], responses: [], gaps: [] };
    }
    manifest.budget = { maxCalls: options.maxCalls, maxMinutes: options.maxMinutes };
    fs.mkdirSync(responses, { recursive: true });
    const priorMs = manifest.activeMs;
    const elapsed = () => priorMs + clock() - began;
    const save = () => {
      manifest.activeMs = elapsed();
      manifest.updatedAt = new Date(clock()).toISOString();
      recordGaps(manifest);
      persist(file, manifest);
    };
    const run = { stopped: null as string | null };
    const call = (args: string[], kind: SavedResponse['command'], partition: number | null, threadId: string | null) => {
      const remainingMs = manifest.budget.maxMinutes * 60000 - elapsed();
      if (manifest.calls >= manifest.budget.maxCalls) { run.stopped = 'call budget reached'; return null; }
      if (remainingMs <= 0) { run.stopped = 'time budget reached'; return null; }
      manifest.calls++;
      const bytes = execute(args, { timeoutMs: Math.min(CALL_TIMEOUT_MS, Math.max(1, Math.floor(remainingMs))), maxBytes: MAX_BYTES });
      requireValue(Buffer.isBuffer(bytes) && bytes.length <= MAX_BYTES, 'gwscli response exceeds its bound.', 'gwscli_shape');
      const value = unwrap(decodeJSON(bytes, 'gwscli response'), 'gwscli response');
      // Checked before anything is written: a content-bearing response is never saved.
      requireValue(!contentFieldsIn(value), 'gwscli returned subject, snippet or body fields; nothing was saved.', 'gmail_content_returned');
      const name = `${String(manifest.responses.length + 1).padStart(5, '0')}-${kind}-${randomUUID().slice(0, 8)}.json`;
      fs.writeFileSync(path.join(responses, name), bytes, { flag: 'wx', mode: 0o600 });
      manifest.responses.push({ file: `responses/${name}`, command: kind, partition, threadId, sha256: hash(bytes),
        bytes: bytes.length, at: new Date(clock()).toISOString() });
      return { value, index: manifest.responses.length - 1 };
    };
    try {
      const known = new Set(manifest.threads.map(thread => thread.id));
      for (const [index, partition] of manifest.partitions.entries()) {
        while (!partition.done && run.stopped === null) {
          const result = call(['gmail', 'search_threads', '--query', partition.query, '--pageSize', String(PAGE_SIZE),
            '--view', 'THREAD_VIEW_IDS_ONLY', ...(partition.nextPageToken ? ['--pageToken', partition.nextPageToken] : [])],
          'search_threads', index, null);
          if (!result) break;
          const page = result.value;
          object(page, ['threads', 'nextPageToken', 'resultCountEstimate', 'omittedContent'], 'gwscli search page');
          const threads = page.threads === undefined ? [] : array(page.threads, 'gwscli threads');
          for (const thread of threads) {
            object(thread, ['id', 'messageCount', 'viewUrl', 'messages'], 'gwscli thread summary');
            const id = text(thread.id, 'Gmail thread ID');
            requireValue(id.length <= 200, 'Gmail thread ID exceeds its bound.', 'gwscli_shape');
            if (!known.has(id)) { known.add(id); manifest.threads.push({ id, response: null }); }
          }
          if (page.omittedContent !== undefined) {
            object(page.omittedContent, ['omittedReasonCounts'], 'gwscli omitted content');
            for (const item of array(page.omittedContent.omittedReasonCounts ?? [], 'gwscli omitted counts')) {
              object(item, ['reason', 'omittedCount'], 'gwscli omitted count');
              const reason = text(item.reason, 'omission reason'), count = Number(item.omittedCount ?? 0);
              const found = manifest.omitted.find(entry => entry.reason === reason);
              if (found) found.count += count; else manifest.omitted.push({ reason, count });
            }
          }
          partition.pages++;
          const token = page.nextPageToken === undefined || page.nextPageToken === '' ? null : text(page.nextPageToken, 'page token');
          partition.nextPageToken = token;
          if (token === null) { partition.done = true; partition.capped = threads.length >= PAGE_SIZE; }
          save();
        }
      }
      // A thread gwscli cannot read (for example one deleted after search) is recorded and skipped, so it never blocks
      // the rest of the run; consecutive failures mean gwscli itself is failing, and the run stops.
      let failures = 0;
      const order = [...manifest.threads.filter(thread => !thread.failed), ...manifest.threads.filter(thread => thread.failed)];
      for (const thread of order) {
        if (thread.response !== null || run.stopped !== null) continue;
        const retry = thread.failed === true;
        let result: ReturnType<typeof call>;
        try {
          result = call(['gmail', 'get_thread', '--threadId', thread.id, '--messageFormat', 'METADATA_ONLY'],
            'get_thread', null, thread.id);
        } catch (error) {
          if (errorCode(error) !== 'gwscli_failed' || !retry && ++failures >= MAX_CONSECUTIVE_FAILURES) throw error;
          thread.failed = true;
          save();
          continue;
        }
        if (!result) break;
        failures = 0;
        requireValue(result.value.id === thread.id, 'gwscli returned a different thread than requested.', 'gwscli_shape');
        thread.response = result.index;
        delete thread.failed;
        save();
      }
    } finally { save(); }
    return { file, status: manifest.status, calls: manifest.calls, threads: manifest.threads.length, stopped: run.stopped, gaps: manifest.gaps,
      exitCode: manifest.status === 'finished' ? 0 : 2 };
  } finally { releaseLock(lock, fd); }
}

// Decodes a saved gwscli run as first-class native v2 Gmail metadata. Original response bytes are verified by digest.
function readGwscliGmailMetadata(value: Record<string, unknown>, file: string, originalBytes: Buffer, inputDigest: string,
  dataClass: string): GmailSource {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'source', 'connector', 'account', 'accountEvidence', 'window', 'budget',
    'status', 'startedAt', 'updatedAt', 'calls', 'activeMs', 'partitions', 'threads', 'omitted', 'responses', 'gaps'],
  'gwscli Gmail metadata');
  requireValue(value.schemaVersion === 2 && value.dataClass === dataClass && value.kind === GWSCLI_GMAIL_KIND &&
    value.source === 'email' && value.connector === GWSCLI_GMAIL_CONNECTOR && value.accountEvidence === 'owner-confirmed' &&
    (value.status === 'partial' || value.status === 'finished'), 'Invalid saved gwscli Gmail metadata.');
  const account = emailKey(text(value.account, 'Gmail account'));
  requireValue(account !== null, 'The Gmail account must be a plain email address.');
  object(value.window, ['start', 'end'], 'Gmail window');
  const start = validDay(text(value.window.start, 'window start'), 'Window start');
  const end = validDay(text(value.window.end, 'window end'), 'Window end');
  requireValue(start < end, 'The Gmail window start must be before its end.');
  const retrievedAt = instant(value.updatedAt, 'Gmail retrieval time');
  const savedGaps = array(value.gaps, 'Gmail gaps');
  requireValue(savedGaps.length <= 100 && savedGaps.every(gap => typeof gap === 'string' && gap.length <= 500),
    'Gmail gaps exceed their bounds.');
  const parts = array(value.partitions, 'Gmail search partitions') as Partition[];
  requireValue(parts.length <= 1000 && parts.every(part => part !== null && typeof part === 'object' &&
    typeof part.done === 'boolean' && typeof part.capped === 'boolean' && Number.isSafeInteger(part.pages)),
  'Invalid Gmail search partitions.');
  const saved = array(value.responses, 'gwscli responses');
  requireValue(saved.length <= MAX_CALLS * 4, 'gwscli responses exceed the bounded run.');
  const folder = path.dirname(path.resolve(file));
  const read = (index: number) => {
    const entry = saved[index];
    object(entry, ['file', 'command', 'partition', 'threadId', 'sha256', 'bytes', 'at'], 'saved gwscli response');
    requireValue(typeof entry.file === 'string' && /^responses\/[\w.-]+\.json$/.test(entry.file) && isDigest(entry.sha256),
      'Saved gwscli responses must name files in the run folder with their digests.');
    const bytes = readPrivateFile(path.join(folder, ...entry.file.split('/')), MAX_BYTES,
      'Saved gwscli responses must be bounded files in the run folder.', dataClass);
    requireValue(hash(bytes) === entry.sha256 && bytes.length === entry.bytes,
      'A saved gwscli response changed since retrieval.', 'snapshot_conflict');
    return { entry, value: unwrap(decodeJSON(bytes, 'saved gwscli response'), 'saved gwscli response') };
  };
  for (let index = 0; index < saved.length; index++) if ((saved[index] as SavedResponse)?.command === 'search_threads') read(index);
  const threads = array(value.threads, 'Gmail threads');
  const observations = new Map<string, GmailRow>(), exclusions: GmailNativeExclusion[] = [];
  let duplicates = 0, undated = 0, futureDated = 0, droppedAddresses = 0, droppedNames = 0, unread = 0;
  const address = (raw: unknown) => {
    const key = typeof raw === 'string' && raw.length <= 320 ? emailKey(raw) : null;
    if (key === null) droppedAddresses++;
    return key;
  };
  const addresses = (raw: unknown, label: string) =>
    [...new Set((raw === undefined ? [] : array(raw, label)).map(address).filter((key): key is string => key !== null))];
  for (const thread of threads) {
    object(thread, ['id', 'response', 'failed'], 'Gmail thread');
    if (thread.response === null) { unread++; continue; }
    requireValue(Number.isSafeInteger(thread.response) && (thread.response as number) >= 0 && (thread.response as number) < saved.length,
      'Gmail thread response is not saved.');
    const { entry, value: response } = read(thread.response as number);
    requireValue(entry.command === 'get_thread' && entry.threadId === thread.id && response.id === thread.id,
      'Saved Gmail thread response does not match its thread.');
    object(response, ['id', 'messageCount', 'viewUrl', 'messages'], 'gwscli Gmail thread');
    const messages = response.messages === undefined ? [] : array(response.messages, 'gwscli Gmail messages');
    for (const message of messages) {
      // Subject, snippet and body fields are unsupported here, so a content-format response cannot be imported.
      object(message, MESSAGE_FIELDS, 'gwscli Gmail message');
      const id = text(message.id, 'Gmail provider message ID');
      const threadId = message.threadId === undefined ? thread.id as string : text(message.threadId, 'Gmail provider thread ID');
      requireValue(id.length <= 200 && threadId === thread.id, 'Gmail message IDs exceed their bounds or name another thread.');
      const labelIds = [...new Set((message.labelIds === undefined ? [] : array(message.labelIds, 'Gmail label IDs')).map(label =>
        text(label, 'Gmail label ID')))];
      requireValue(labelIds.length <= 100 && labelIds.every(label => label.length <= 200 && !/[\u0000-\u001f\u007f]/.test(label)),
        'Gmail label IDs exceed their bounds.');
      if (labelIds.includes('DRAFT')) { exclusions.push({ messageId: id, threadId, reason: 'draft' }); continue; }
      const historyId = message.historyId === undefined ? null : text(message.historyId, 'Gmail historyId');
      const internalDate = message.internalDate === undefined ? null : text(message.internalDate, 'Gmail internalDate');
      requireValue(internalDate === null || /^\d{1,16}$/.test(internalDate), 'Gmail internalDate must be an epoch-millisecond string.');
      let timestamp: string | null = null;
      if (message.date !== undefined) {
        timestamp = instant(message.date, 'Gmail message date');
        // A date later than retrieval (clock skew or a forged Date header) is not trusted as the sent time.
        if (timestamp > retrievedAt) { timestamp = null; futureDated++; }
      } else undated++;
      if (timestamp !== null && (timestamp < iso(start) || timestamp >= iso(end))) {
        exclusions.push({ messageId: id, threadId, reason: 'outside the approved window' });
        continue;
      }
      const from = message.sender === undefined ? null : address(message.sender);
      const to = addresses(message.toRecipients, 'Gmail To recipients'), cc = addresses(message.ccRecipients, 'Gmail Cc recipients');
      const bcc = addresses(message.bccRecipients, 'Gmail Bcc recipients');
      const present = new Set([from, ...to, ...cc, ...bcc].filter((key): key is string => key !== null));
      const rawNames: Record<string, unknown>[] = message.addressDisplayNames === undefined ? [] :
        Array.isArray(message.addressDisplayNames) ? message.addressDisplayNames : [message.addressDisplayNames];
      const names = new Map<string, { address: string; name: string }>();
      for (const item of rawNames) {
        const valid = item !== null && typeof item === 'object' && !Array.isArray(item) &&
          Object.keys(item).every(key => key === 'emailAddress' || key === 'displayName');
        const key = valid && typeof item.emailAddress === 'string' ? emailKey(item.emailAddress) : null;
        const name = valid && typeof item.displayName === 'string' ? item.displayName.trim() : '';
        // Names are optional evidence: an entry that is malformed or names an address not on the message is dropped and counted.
        if (key === null || !present.has(key) || !name || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) { droppedNames++; continue; }
        names.set(`${key}\0${name}`, { address: key, name });
      }
      const sent = labelIds.includes('SENT') || from === account;
      const direction = sent ? 'sent' : from === null ? 'unknown' : 'received';
      const evidence = labelIds.includes('SENT') ? 'SENT label' : from === account ? 'sender is the owner-confirmed account' :
        from === null ? null : 'no SENT label; sender is not the owner-confirmed account';
      const row: GmailRow = { timestamp, direction, from, to, cc, bcc, providerMessageId: id, providerThreadId: threadId,
        providerHistoryId: historyId, internalDate, labelIds, directionEvidence: evidence === null ? [] : [evidence],
        ...(names.size ? { headerNames: [...names.values()] } : {}), headerNameSource: GWSCLI_NAME_PROVENANCE };
      if (observations.has(id)) { duplicates++; continue; }
      observations.set(id, row);
    }
  }
  requireValue(observations.size <= 50000, 'gwscli Gmail metadata exceeds its bounded run.');
  const gaps = [...savedGaps as string[]];
  if (unread) gaps.push(`${unread} found threads were not read; their messages are unknown.`);
  if (undated) gaps.push(`${undated} messages lack a date; sent time remains unknown and internalDate is not used as a substitute.`);
  if (futureDated) gaps.push(`${futureDated} messages are dated after retrieval; their sent time is treated as unknown.`);
  if (droppedAddresses) gaps.push(`${droppedAddresses} unreadable addresses were dropped.`);
  if (droppedNames) gaps.push(`${droppedNames} display names were dropped as malformed or not matching a message address.`);
  const searchPages = parts.reduce((sum, part) => sum + part.pages, 0);
  const nativeProvenance: GmailNativeProvenance = { schemaVersion: 2, account, accountEvidence: 'owner-confirmed',
    selectedFields: SELECTED_FIELDS, retrieval: { retrievedAt, asOf: null, route: ROUTE,
      query: `after:${gmailDay(start)} before:${gmailDay(end)}`, pages: searchPages,
      cursorComplete: parts.every(part => part.done && !part.capped), cursors: [] },
    exclusions, duplicateProviderIdsCollapsed: duplicates, gaps, connector: GWSCLI_GMAIL_CONNECTOR,
    nameProvenance: GWSCLI_NAME_PROVENANCE };
  return { account, accountEvidence: 'owner-confirmed', retrievedAt, asOf: null,
    coverage: { start: iso(start), end: iso(end), completeness: 'partial',
      basis: 'Official gwscli metadata-only thread reads for the approved Gmail search window' },
    observations: [...observations.values()], nativeProvenance, originalBytes, inputDigest };
}

const USAGE = 'Usage: contacts:gmail-gwscli --account <approved@gmail.com> --start <YYYY-MM-DD> --end <YYYY-MM-DD exclusive> ' +
  '--max-calls <n> --max-minutes <n> --output <empty or resumed private folder> [--gwscli <absolute gwscli.exe>]';
export function main() {
  return runCLI(() => {
    const { flags } = flagPairs(process.argv.slice(2), ['--account', '--start', '--end', '--max-calls', '--max-minutes', '--output',
      '--gwscli'], { invalid: USAGE, code: 'invalid_arguments' });
    for (const flag of ['--account', '--start', '--end', '--max-calls', '--max-minutes', '--output'])
      requireValue(flags.has(flag), USAGE, 'invalid_arguments');
    const executable = flags.get('--gwscli');
    requireValue(executable === undefined || path.isAbsolute(executable), 'Give the absolute path to gwscli.', 'invalid_arguments');
    const result = retrieveGmailMetadata({ account: flags.get('--account'), start: flags.get('--start'), end: flags.get('--end'),
      maxCalls: Number(flags.get('--max-calls')), maxMinutes: Number(flags.get('--max-minutes')), output: flags.get('--output'),
      executable });
    process.stdout.write(`${result.status}: ${result.threads} threads, ${result.calls} calls` +
      `${result.stopped ? ` (${result.stopped})` : ''}. Saved ${result.file}\n${result.gaps.map(gap => `- ${gap}\n`).join('')}`);
    return result.exitCode;
  }, error => {
    process.stderr.write(`Gmail retrieval failed [${error.code || 'unexpected_error'}]: ${error.message}\n`);
    return 1;
  });
}
if (require.main === module) main();

export { retrieveGmailMetadata, readGwscliGmailMetadata };
