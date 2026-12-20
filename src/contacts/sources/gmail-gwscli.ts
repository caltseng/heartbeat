import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { CollectionError, array, object, text, instant, requireValue, hash, isDigest, decodeJSON, readPrivateFile, errorCode,
  manualOutputLocation, persistText, openLock, releaseLock, runCLI, flagPairs, readPrivateJSON } from '../core/lib.ts';
import { emailKey } from '../core/identity.ts';
import type { GmailRow, GmailSource, GmailNativeExclusion, GmailNativeProvenance } from './gmail-metadata.ts';

// Gmail metadata saved by the official gwscli: `gmail search_threads --view THREAD_VIEW_IDS_ONLY` over approved month
// partitions, then `gmail get_thread --messageFormat METADATA_ONLY` per thread. gwscli 1.0.6 returns no payload.headers
// and rejects --fields on Gmail commands; display names come from its `addressDisplayNames`, never from rebuilt headers.
export const GWSCLI_GMAIL_KIND = 'gmail-gwscli-metadata';
export const GWSCLI_GMAIL_CONNECTOR = 'gwscli-gmail-metadata-only-v1';
export const GWSCLI_NAME_PROVENANCE = 'gwscli parsed RFC 5322 header names';
export const GWSCLI_GMAIL_MANIFEST = 'gmail-gwscli-metadata.json';
export const MAX_GWSCLI_GMAIL_RUNS = 1000;
const RUN_LOCK = 'gmail-gwscli.lock';
const ROUTE = 'gwscli gmail search_threads --view THREAD_VIEW_IDS_ONLY; gmail get_thread --messageFormat METADATA_ONLY';
const PAGE_SIZE = 50, MAX_BYTES = 10 * 1024 * 1024, MAX_CALLS = 5000, MAX_MINUTES = 240, CALL_TIMEOUT_MS = 120000;
const MAX_CONSECUTIVE_FAILURES = 3;
const SEARCH_BACKOFF_MS = [1000, 2000];
// Months whose searches fail through every retry in a row; gwscli itself is likely broken (path, auth), so stop early
// rather than spending the approved budget, which reruns never replenish, on every remaining month.
const MAX_FAILED_SEARCH_MONTHS = 2;
const MESSAGE_FIELDS = ['id', 'threadId', 'historyId', 'internalDate', 'date', 'labelIds', 'sizeEstimate', 'viewUrl', 'sender',
  'toRecipients', 'ccRecipients', 'bccRecipients', 'addressDisplayNames', 'originalMessageId'];
const SELECTED_FIELDS = ['id', 'threadId', 'historyId', 'internalDate', 'date', 'labelIds', 'sender', 'toRecipients',
  'ccRecipients', 'bccRecipients', 'addressDisplayNames'];
// Never saved: gwscli fills these only for content formats and views.
const CONTENT_FIELDS = ['subject', 'snippet', 'plaintextBody', 'htmlBody', 'raw', 'attachments', 'attachmentIds'];
const DAY = /^\d{4}-\d\d-\d\d$/;

interface Partition { start: string; end: string; query: string; pages: number; nextPageToken: string | null; done: boolean;
  capped: boolean; threadIds?: string[]; omittedCount?: number; searchFailed?: boolean }
interface SavedResponse { file: string; command: 'search_threads' | 'get_thread'; partition: number | null; threadId: string | null;
  sha256: string; bytes: number; at: string }
interface SavedThread { id: string; response: number | null; failed?: boolean; failedAttempts?: number; expandedPreviously?: true }
interface Manifest {
  schemaVersion: 2; dataClass: string; kind: typeof GWSCLI_GMAIL_KIND; source: 'email'; connector: typeof GWSCLI_GMAIL_CONNECTOR;
  account: string; accountEvidence: 'owner-confirmed';
  window: { start: string; end: string };
  budget: { maxCalls: number; maxMinutes: number };
  status: 'partial' | 'finished';
  startedAt: string; updatedAt: string; calls: number; activeMs: number;
  partitions: Partition[];
  threads: SavedThread[];
  omitted: { reason: string; count: number }[];
  responses: SavedResponse[];
  gaps: string[];
  seedDigest?: string;
  seedFolder?: string;
}
type Execute = (args: string[], limits: { timeoutMs: number; maxBytes: number }) => Buffer;
interface RetrieveOptions { account: string; start: string; end: string; maxCalls: number; maxMinutes: number; output: string;
  dataClass?: string; executable?: string; seedFrom?: string }
interface RetrieveDependencies { execute?: Execute; now?: () => number; sleep?: (ms: number) => void }

const iso = (day: string) => `${day}T00:00:00.000Z`;
const gmailDay = (day: string) => day.replace(/-/g, '/');
const isExpanded = (thread: SavedThread) => thread.response !== null || thread.expandedPreviously === true;
const failedAttempts = (thread: SavedThread) => thread.failedAttempts ?? (thread.failed ? 1 : 0);
const isFolderName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && !/[. ]$|[/\\:\x00-\x1f]/.test(value);
const validSeed = (value: { seedFolder?: unknown; seedDigest?: unknown }) =>
  value.seedDigest === undefined ? value.seedFolder === undefined : isDigest(value.seedDigest) && isFolderName(value.seedFolder);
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
      done: false, capped: false, threadIds: [], omittedCount: 0 });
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

function searchPage(page: Record<string, unknown>) {
  object(page, ['threads', 'nextPageToken', 'resultCountEstimate', 'omittedContent'], 'gwscli search page');
  const ids = (page.threads === undefined ? [] : array(page.threads, 'gwscli threads')).map(thread => {
    object(thread, ['id', 'messageCount', 'viewUrl', 'messages'], 'gwscli thread summary');
    const id = text(thread.id, 'Gmail thread ID');
    requireValue(id.length <= 200, 'Gmail thread ID exceeds its bound.', 'gwscli_shape');
    return id;
  });
  const omitted: Manifest['omitted'] = [];
  if (page.omittedContent !== undefined) {
    object(page.omittedContent, ['omittedReasonCounts'], 'gwscli omitted content');
    for (const item of array(page.omittedContent.omittedReasonCounts ?? [], 'gwscli omitted counts')) {
      object(item, ['reason', 'omittedCount'], 'gwscli omitted count');
      const count = Number(item.omittedCount ?? 0);
      requireValue(Number.isSafeInteger(count) && count >= 0, 'Invalid Gmail omission count.', 'gwscli_shape');
      omitted.push({ reason: text(item.reason, 'omission reason'), count });
    }
  }
  const token = page.nextPageToken === undefined || page.nextPageToken === '' ? null : text(page.nextPageToken, 'page token');
  return { ids, omitted, token };
}

function addPartitionPage(partition: Partition, page: ReturnType<typeof searchPage>) {
  partition.threadIds = [...new Set([...(partition.threadIds ?? []), ...page.ids])];
  partition.omittedCount = (partition.omittedCount ?? 0) + page.omitted.reduce((sum, item) => sum + item.count, 0);
}

function loadLedger(file: string, scope: { dataClass: string; account: string; start: string; end: string }):
  { manifest: Manifest; inputDigest: string } {
  const { value, inputDigest } = readPrivateJSON(file, scope.dataClass, 'Gmail run ledger', MAX_BYTES,
    'Choose a bounded Gmail run ledger in its original folder.');
  requireValue(value?.schemaVersion === 2 && value.kind === GWSCLI_GMAIL_KIND && value.source === 'email' &&
    value.connector === GWSCLI_GMAIL_CONNECTOR && value.accountEvidence === 'owner-confirmed' &&
    value.dataClass === scope.dataClass && value.account === scope.account &&
    value.window?.start === scope.start && value.window?.end === scope.end && validSeed(value),
  'The Gmail run ledger must match the approved account, window and data class.', 'resume_mismatch');
  return { manifest: value as Manifest, inputDigest };
}

function restorePartitionMembership(manifest: Manifest, folder: string) {
  // Older v2 ledgers have partition indexes on saved searches, but no per-partition membership.
  const legacy = new Set(manifest.partitions.flatMap((partition, index) => partition.threadIds === undefined ? [index] : []));
  for (const entry of manifest.responses) {
    if (entry.command === 'search_threads' && entry.partition !== null && legacy.has(entry.partition)) {
      const page = searchPage(readSavedResponse(entry, folder, manifest.dataClass).value);
      addPartitionPage(manifest.partitions[entry.partition], page);
    }
  }
  for (const index of legacy) manifest.partitions[index].threadIds ??= [];
}

function hydrateLedger(run: Manifest, prior: Manifest | undefined, expected: Partition[], folder: string): Manifest {
  const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
  const invalid = 'The earlier Gmail run has an invalid discovery or expansion ledger.';
  requireValue(Array.isArray(run.partitions) && run.partitions.length === expected.length &&
    Array.isArray(run.threads) && Array.isArray(run.omitted) && Array.isArray(run.responses), invalid);
  for (const [index, partition] of run.partitions.entries()) {
    object(partition, ['start', 'end', 'query', 'pages', 'nextPageToken', 'done', 'capped', 'threadIds', 'omittedCount',
      'searchFailed'], 'Gmail seed partition');
    const month = expected[index];
    requireValue(partition.start === month.start && partition.end === month.end && partition.query === month.query &&
      count(partition.pages) && typeof partition.done === 'boolean' && typeof partition.capped === 'boolean' &&
      (partition.nextPageToken === null || typeof partition.nextPageToken === 'string' && partition.nextPageToken.length > 0) &&
      (!partition.done || partition.nextPageToken === null) &&
      (partition.omittedCount === undefined || count(partition.omittedCount)) &&
      (partition.searchFailed === undefined || typeof partition.searchFailed === 'boolean'), invalid);
  }
  restorePartitionMembership(run, folder);
  run.partitions = run.partitions.map((partition: Partition, index: number) => ({ ...partition,
    threadIds: [...new Set([...(prior?.partitions[index].threadIds ?? []), ...array(partition.threadIds, 'Gmail partition threads')])] }));
  const discovered = new Set(run.partitions.flatMap(partition => partition.threadIds ?? []));
  const threads = new Map(prior?.threads.map((thread): [string, SavedThread] => [thread.id, { id: thread.id, response: null,
    ...(isExpanded(thread) ? { expandedPreviously: true } :
      thread.failed ? { failed: true, failedAttempts: failedAttempts(thread) } : {}) }]));
  const known = new Set<string>();
  for (const thread of run.threads) {
    object(thread, ['id', 'response', 'failed', 'failedAttempts'], 'Gmail seed thread');
    const previous = threads.get(thread.id);
    requireValue(typeof thread.id === 'string' && thread.id.length > 0 && thread.id.length <= 200 &&
      discovered.has(thread.id) && !known.has(thread.id) && (!previous || !isExpanded(previous)) &&
      (thread.failed === undefined || typeof thread.failed === 'boolean') &&
      (thread.failedAttempts === undefined || thread.failed === true && count(thread.failedAttempts) && thread.failedAttempts > 0),
    invalid);
    known.add(thread.id);
    if (thread.response !== null) {
      requireValue(count(thread.response), invalid);
      const response = run.responses[thread.response];
      requireValue(response?.command === 'get_thread' && response.threadId === thread.id && isDigest(response.sha256), invalid);
    }
    threads.set(thread.id, thread);
  }
  requireValue(threads.size === discovered.size, invalid);
  for (const omission of run.omitted) {
    object(omission, ['reason', 'count'], 'Gmail seed omission');
    requireValue(typeof omission.reason === 'string' && count(omission.count), invalid);
  }
  run.threads = [...threads.values()];
  return run;
}

function loadRunChain(folder: string, digest: string, scope: Parameters<typeof loadLedger>[1], remaining: number):
  Manifest | undefined {
  const chain: { folder: string; manifest: Manifest }[] = [];
  const visited = new Set<string>();
  while (true) {
    requireValue(chain.length < remaining && !visited.has(folder),
      `Keep an acyclic chain of at most ${MAX_GWSCLI_GMAIL_RUNS} Gmail run folders.`, 'resume_mismatch');
    visited.add(folder);
    requireValue(!fs.existsSync(path.join(folder, RUN_LOCK)), 'Stop the earlier Gmail run before seeding from it.', 'run_locked');
    const file = path.join(folder, GWSCLI_GMAIL_MANIFEST);
    requireValue(fs.existsSync(file), 'An earlier Gmail run ledger is missing; keep every run folder.', 'snapshot_conflict');
    const { manifest, inputDigest } = loadLedger(file, scope);
    requireValue(inputDigest === digest, 'An earlier Gmail run ledger changed after seeding.', 'snapshot_conflict');
    chain.push({ folder, manifest });
    if (manifest.seedDigest === undefined) break;
    digest = manifest.seedDigest;
    folder = path.join(path.dirname(folder), manifest.seedFolder);
  }
  const expected = partitions(scope.start, scope.end);
  let prior: Manifest | undefined;
  while (chain.length) {
    const { folder, manifest } = chain.pop();
    prior = hydrateLedger(manifest, prior, expected, folder);
    verifySearchResponses(manifest.responses, folder, scope.dataClass);
    for (const thread of manifest.threads) {
      if (thread.response !== null) readThreadResponse(thread.id, manifest.responses[thread.response], folder, scope.dataClass);
    }
  }
  return prior;
}

// Keep only each folder's discoveries and expansion changes on disk; the digest-linked chain owns the rest.
function ledgerForSave(manifest: Manifest, prior: Manifest | undefined, priorIds: Map<string, number>): Manifest {
  if (!prior) return manifest;
  return { ...manifest, partitions: manifest.partitions.map((partition, index) => ({ ...partition,
    threadIds: partition.threadIds.slice(prior.partitions[index].threadIds.length) })),
  threads: manifest.threads.filter(thread => !thread.expandedPreviously &&
    (thread.response !== null || !priorIds.has(thread.id) || failedAttempts(thread) !== priorIds.get(thread.id))) };
}

function monthReport(manifest: Manifest) {
  const expanded = new Set(manifest.threads.filter(isExpanded).map(thread => thread.id));
  return manifest.partitions.slice().reverse().map(partition => {
    const ids = partition.threadIds ?? [];
    const read = ids.filter(id => expanded.has(id)).length;
    const status = partition.done && !partition.capped && !partition.omittedCount && read === ids.length ? 'complete' :
      partition.pages > 0 ? 'partial' : 'missing';
    return { start: partition.start, end: partition.end, status, found: ids.length, read, pages: partition.pages,
      searchFailed: partition.searchFailed === true };
  });
}

// Further calls are at least one per unread thread plus one search per unfinished month (unsearched months may hold more),
// so the run estimate is a lower bound. The budget spans reruns, so a run's size is the headroom this approval added.
function progressReport(manifest: Manifest, callsPerRun: number) {
  const discovered = manifest.threads.length;
  const expanded = manifest.threads.filter(isExpanded).length;
  const searching = manifest.partitions.filter(partition => !partition.done).length;
  const callsLeft = discovered - expanded + searching;
  return { discovered, expanded, remaining: discovered - expanded, searching, months: manifest.partitions.length, callsPerRun,
    minimumRuns: Math.ceil(callsLeft / callsPerRun), beyondFolderLimit: manifest.calls + callsLeft > MAX_CALLS };
}

function recordGaps(manifest: Manifest) {
  const gaps: string[] = [];
  // A folder's budget is a total across reruns; only a new approval can add headroom or start another folder.
  const spent = manifest.calls >= manifest.budget.maxCalls || manifest.activeMs >= manifest.budget.maxMinutes * 60000;
  const folderLimit = manifest.calls >= MAX_CALLS || manifest.activeMs >= MAX_MINUTES * 60000;
  const seedHint = 'start a newly approved run in an empty folder with --seed-from.';
  const resume = !spent ? 'rerun the same command to resume.' : folderLimit ? `the folder budget limit is reached; ${seedHint}` :
    `the approved budget is spent; resume with a newly approved larger budget or ${seedHint}`;
  const open = manifest.partitions.filter(partition => !partition.done).length;
  if (open) gaps.push(`${open} of ${manifest.partitions.length} search partitions are unfinished; ${resume}`);
  const searchFailed = manifest.partitions.filter(partition => partition.searchFailed).length;
  if (searchFailed) gaps.push(`${searchFailed} search partitions encountered gwscli failures; ${resume}`);
  const capped = manifest.partitions.filter(partition => partition.capped).length;
  if (capped) gaps.push(`${capped} search partitions ended on a full page without a cursor and may be capped.`);
  const pending = manifest.threads.filter(thread => !isExpanded(thread) && !thread.failed).length;
  if (pending) gaps.push(`${pending} of ${manifest.threads.length} threads are not yet read; ${resume}`);
  const failed = manifest.threads.filter(thread => !isExpanded(thread) && thread.failed).length;
  if (failed) gaps.push(`${failed} threads could not be read (gwscli failed, for example a thread deleted after search); ${resume}`);
  const omitted = manifest.omitted.reduce((sum, item) => sum + item.count, 0);
  if (omitted) gaps.push(`gwscli omitted at least ${omitted} matching threads for security or policy reasons; they cannot be retried.`);
  manifest.gaps = gaps;
  manifest.status = open || pending || failed || capped || omitted ? 'partial' : 'finished';
}

// Saves original gwscli responses unchanged within the approved call and time budget; rerunning resumes the same run.
function retrieveGmailMetadata(options: RetrieveOptions, dependencies: RetrieveDependencies = {}) {
  const dataClass = options.dataClass ?? 'private';
  const account = emailKey(options.account);
  requireValue(account !== null, 'Give the approved Gmail account as a plain email address.');
  const start = validDay(options.start, 'Window start'), end = validDay(options.end, 'Window end (exclusive)');
  requireValue(start < end, 'The window start must be before its exclusive end.');
  const expected = partitions(start, end);
  requireValue(expected.length <= 1000, 'Choose a Gmail window of at most 1000 month partitions.');
  requireValue(Number.isSafeInteger(options.maxCalls) && options.maxCalls >= 1 && options.maxCalls <= MAX_CALLS &&
    Number.isFinite(options.maxMinutes) && options.maxMinutes > 0 && options.maxMinutes <= MAX_MINUTES,
  `Approve a call budget of 1-${MAX_CALLS} and a time budget of at most ${MAX_MINUTES} minutes.`);
  const folder = manualOutputLocation(path.resolve(options.output), dataClass);
  const file = path.join(folder, GWSCLI_GMAIL_MANIFEST), responses = path.join(folder, 'responses');
  const execute = dependencies.execute ?? executeGwscli(options.executable ?? 'gwscli');
  const sleep = dependencies.sleep ?? ((ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); });
  const clock = dependencies.now ?? Date.now, began = clock();
  const timer = dependencies.now ?? (() => performance.now()), activeStart = dependencies.now ? began : timer();
  const lock = path.join(folder, RUN_LOCK);
  const fd = openLock(lock, () => new CollectionError('run_locked', 'Another Gmail retrieval is using this folder.'), {});
  try {
    const scope = { dataClass, account, start, end };
    const seedFolder = options.seedFrom === undefined ? undefined : path.resolve(options.seedFrom);
    requireValue(seedFolder === undefined || seedFolder !== folder && path.dirname(seedFolder) === path.dirname(folder) &&
      isFolderName(path.basename(seedFolder)), 'Seed from an earlier sibling of the output folder.', 'resume_mismatch');
    if (seedFolder !== undefined)
      requireValue(!fs.existsSync(path.join(seedFolder, RUN_LOCK)), 'Stop the earlier Gmail run before seeding from it.', 'run_locked');
    const seed = seedFolder === undefined ? undefined : loadLedger(path.join(seedFolder, GWSCLI_GMAIL_MANIFEST), scope);
    let manifest: Manifest;
    const resuming = fs.existsSync(file);
    if (resuming) {
      manifest = loadLedger(file, scope).manifest;
      requireValue(!seed || seed.inputDigest === manifest.seedDigest,
        'This output already has a run. Resume without --seed-from or choose an empty folder.', 'resume_mismatch');
    } else {
      requireValue(fs.readdirSync(folder).every(name => name === RUN_LOCK), 'Choose an empty private folder.', 'existing_output');
      const at = new Date(began).toISOString();
      manifest = { schemaVersion: 2, dataClass, kind: GWSCLI_GMAIL_KIND, source: 'email', connector: GWSCLI_GMAIL_CONNECTOR,
        account, accountEvidence: 'owner-confirmed', window: { start, end }, budget: { maxCalls: options.maxCalls,
          maxMinutes: options.maxMinutes }, status: 'partial', startedAt: at, updatedAt: at, calls: 0, activeMs: 0,
        partitions: expected, threads: [], omitted: [], responses: [], gaps: [] };
      if (seed && seedFolder !== undefined) {
        manifest.seedDigest = seed.inputDigest;
        manifest.seedFolder = path.basename(seedFolder);
      }
    }
    const prior = manifest.seedDigest === undefined ? undefined : loadRunChain(path.join(path.dirname(folder), manifest.seedFolder),
      manifest.seedDigest, scope, MAX_GWSCLI_GMAIL_RUNS - 1);
    if (prior && !resuming) {
      manifest.partitions = prior.partitions.map((partition): Partition => ({ ...partition, threadIds: [] }));
      manifest.omitted = prior.omitted.map(omission => ({ ...omission }));
    }
    hydrateLedger(manifest, prior, expected, folder);
    const priorIds = new Map<string, number>(prior?.threads.map(thread => [thread.id, failedAttempts(thread)]));
    manifest.budget = { maxCalls: options.maxCalls, maxMinutes: options.maxMinutes };
    const callsPerRun = manifest.budget.maxCalls - manifest.calls > 0 ? manifest.budget.maxCalls - manifest.calls : manifest.budget.maxCalls;
    fs.mkdirSync(responses, { recursive: true });
    const priorMs = manifest.activeMs;
    const elapsed = () => priorMs + timer() - activeStart;
    const save = (activeMs = elapsed()) => {
      manifest.activeMs = activeMs;
      manifest.updatedAt = new Date(clock()).toISOString();
      recordGaps(manifest);
      const contents = JSON.stringify(ledgerForSave(manifest, prior, priorIds)) + '\n';
      requireValue(Buffer.byteLength(contents) <= MAX_BYTES,
        'The Gmail run ledger reached its size limit; continue from the last saved ledger in an empty folder.', 'gmail_ledger_limit');
      persistText(file, contents);
    };
    const run = { stopped: null as string | null };
    const remainingBudget = () => {
      const remainingMs = manifest.budget.maxMinutes * 60000 - elapsed();
      if (manifest.calls >= manifest.budget.maxCalls) { run.stopped = 'call budget reached'; return 0; }
      if (remainingMs < 1) { run.stopped = 'time budget reached'; return 0; }
      return Math.floor(remainingMs);
    };
    const call = (args: string[]) => {
      const remainingMs = remainingBudget();
      if (!remainingMs) return null;
      const timeoutMs = Math.min(CALL_TIMEOUT_MS, remainingMs);
      manifest.calls++;
      // A killed process still consumes the call and reserves its full timeout. Normal closeout records actual elapsed time.
      save(manifest.budget.maxMinutes * 60000 - remainingMs + timeoutMs);
      const callTimeoutMs = Math.min(timeoutMs, Math.floor(manifest.budget.maxMinutes * 60000 - elapsed()));
      if (callTimeoutMs < 1) {
        manifest.calls--;
        run.stopped = 'time budget reached';
        return null;
      }
      const bytes = execute(args, { timeoutMs: callTimeoutMs, maxBytes: MAX_BYTES });
      requireValue(Buffer.isBuffer(bytes) && bytes.length <= MAX_BYTES, 'gwscli response exceeds its bound.', 'gwscli_shape');
      const value = unwrap(decodeJSON(bytes, 'gwscli response'), 'gwscli response');
      // Checked before anything is written: a content-bearing response is never saved.
      requireValue(!contentFieldsIn(value), 'gwscli returned subject, snippet or body fields; nothing was saved.', 'gmail_content_returned');
      return { bytes, value };
    };
    const saveResponse = (bytes: Buffer, kind: SavedResponse['command'], partition: number | null, threadId: string | null) => {
      const name = `${String(manifest.responses.length + 1).padStart(5, '0')}-${kind}-${randomUUID().slice(0, 8)}.json`;
      fs.writeFileSync(path.join(responses, name), bytes, { flag: 'wx', mode: 0o600 });
      manifest.responses.push({ file: `responses/${name}`, command: kind, partition, threadId, sha256: hash(bytes),
        bytes: bytes.length, at: new Date(clock()).toISOString() });
      return manifest.responses.length - 1;
    };
    try {
      const known = new Map(manifest.threads.map(thread => [thread.id, thread]));
      const attemptedThreads = new Set<string>();
      let failures = 0, failedMonths = 0;
      // Search order (newest first), whether or not a thread failed on an earlier run.
      const partitionThreads = (partition: Partition) => (partition.threadIds ?? []).map(id => {
        const thread = known.get(id);
        requireValue(thread !== undefined, 'Gmail partition refers to an unknown thread.');
        return thread;
      });
      const expand = (threads: Manifest['threads']) => {
        for (const thread of threads) {
          if (run.stopped !== null) break;
          if (isExpanded(thread) || attemptedThreads.has(thread.id)) continue;
          attemptedThreads.add(thread.id);
          const retry = thread.failed === true;
          let result: ReturnType<typeof call>;
          try {
            result = call(['gmail', 'get_thread', '--threadId', thread.id, '--messageFormat', 'METADATA_ONLY']);
          } catch (error) {
            if (errorCode(error) !== 'gwscli_failed') throw error;
            thread.failedAttempts = failedAttempts(thread) + 1;
            thread.failed = true;
            save();
            if (!retry && ++failures >= MAX_CONSECUTIVE_FAILURES) throw error;
            continue;
          }
          if (!result) break;
          failures = 0;
          requireValue(result.value.id === thread.id, 'gwscli returned a different thread than requested.', 'gwscli_shape');
          thread.response = saveResponse(result.bytes, 'get_thread', null, thread.id);
          delete thread.failed;
          delete thread.failedAttempts;
          save();
        }
      };
      // A repeatedly unreadable thread cannot consume every small continuation; retry it after known and undiscovered work.
      const backlog = manifest.partitions.slice().reverse().flatMap(partitionThreads).filter(thread => !isExpanded(thread));
      const deferred = prior ? backlog.filter(thread => failedAttempts(thread) > 1) : [];
      const deferredIds = new Set(deferred.map(thread => thread.id));
      const expandPending = (threads: SavedThread[]) => expand(threads.filter(thread => !deferredIds.has(thread.id)));
      expandPending(backlog);
      // Keep physical partition indexes stable for existing response records.
      for (let index = manifest.partitions.length - 1; index >= 0 && run.stopped === null; index--) {
        const partition = manifest.partitions[index];
        let attempts = 0;
        while (!partition.done && run.stopped === null) {
          let result: ReturnType<typeof call>;
          try {
            result = call(['gmail', 'search_threads', '--query', partition.query, '--pageSize', String(PAGE_SIZE),
              '--view', 'THREAD_VIEW_IDS_ONLY', ...(partition.nextPageToken ? ['--pageToken', partition.nextPageToken] : [])]);
          } catch (error) {
            if (errorCode(error) !== 'gwscli_failed') throw error;
            partition.searchFailed = true;
            save();
            const delay = SEARCH_BACKOFF_MS[attempts++];
            if (delay === undefined && ++failedMonths >= MAX_FAILED_SEARCH_MONTHS)
              run.stopped = 'gwscli searches keep failing; inspect gwscli and its authentication locally';
            if (delay === undefined || remainingBudget() <= delay) break;
            sleep(delay);
            continue;
          }
          if (!result) break;
          const page = searchPage(result.value);
          saveResponse(result.bytes, 'search_threads', index, null);
          addPartitionPage(partition, page);
          for (const id of page.ids) {
            if (!known.has(id)) {
              const thread: Manifest['threads'][number] = { id, response: null };
              known.set(id, thread);
              manifest.threads.push(thread);
            }
          }
          for (const item of page.omitted) {
            const found = manifest.omitted.find(entry => entry.reason === item.reason);
            if (found) found.count += item.count; else manifest.omitted.push(item);
          }
          partition.pages++;
          partition.nextPageToken = page.token;
          if (page.token === null) { partition.done = true; partition.capped = page.ids.length >= PAGE_SIZE; }
          delete partition.searchFailed;
          attempts = 0;
          failedMonths = 0;
          save();
          // Each page's threads are read before the next search, so a budget smaller than discovery still saves metadata.
          expandPending(page.ids.map(id => known.get(id) as Manifest['threads'][number]));
        }
        expandPending(partitionThreads(partition));
      }
      expand(deferred.sort((a, b) => failedAttempts(a) - failedAttempts(b)));
    } finally { save(); }
    return { file, status: manifest.status, calls: manifest.calls, threads: manifest.threads.length, stopped: run.stopped, gaps: manifest.gaps,
      months: monthReport(manifest), progress: progressReport(manifest, callsPerRun), exitCode: manifest.status === 'finished' ? 0 : 2 };
  } finally { releaseLock(lock, fd); }
}

function readSavedResponse(entry: unknown, folder: string, dataClass: string) {
  object(entry, ['file', 'command', 'partition', 'threadId', 'sha256', 'bytes', 'at'], 'saved gwscli response');
  requireValue(typeof entry.file === 'string' && /^responses\/[\w.-]+\.json$/.test(entry.file) && isDigest(entry.sha256),
    'Saved gwscli responses must name files in the run folder with their digests.');
  const file = path.join(folder, ...entry.file.split('/'));
  requireValue(fs.existsSync(file), 'A saved Gmail response is missing; keep every run folder.', 'snapshot_conflict');
  const bytes = readPrivateFile(file, MAX_BYTES,
    'Saved gwscli responses must be bounded files in the run folder.', dataClass);
  requireValue(hash(bytes) === entry.sha256 && bytes.length === entry.bytes,
    'A saved gwscli response changed since retrieval.', 'snapshot_conflict');
  return { entry, value: unwrap(decodeJSON(bytes, 'saved gwscli response'), 'saved gwscli response') };
}

function readThreadResponse(id: unknown, entry: unknown, folder: string, dataClass: string) {
  const saved = readSavedResponse(entry, folder, dataClass);
  requireValue(saved.entry.command === 'get_thread' && saved.entry.threadId === id && saved.value.id === id,
    'Saved Gmail thread response does not match its thread.');
  object(saved.value, ['id', 'messageCount', 'viewUrl', 'messages'], 'gwscli Gmail thread');
  requireValue(!contentFieldsIn(saved.value), 'A saved Gmail response contains unsupported content.', 'gmail_content_returned');
  return saved.value;
}

function verifySearchResponses(saved: readonly unknown[], folder: string, dataClass: string) {
  for (const entry of saved) if ((entry as SavedResponse)?.command === 'search_threads') readSavedResponse(entry, folder, dataClass);
}

// Decodes a saved gwscli run as first-class native v2 Gmail metadata. Original response bytes are verified by digest.
function readGwscliGmailMetadata(value: Record<string, unknown>, file: string, originalBytes: Buffer, inputDigest: string,
  dataClass: string): GmailSource {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'source', 'connector', 'account', 'accountEvidence', 'window', 'budget',
    'status', 'startedAt', 'updatedAt', 'calls', 'activeMs', 'partitions', 'threads', 'omitted', 'responses', 'gaps', 'seedDigest', 'seedFolder'],
  'gwscli Gmail metadata');
  requireValue(value.schemaVersion === 2 && value.dataClass === dataClass && value.kind === GWSCLI_GMAIL_KIND &&
    value.source === 'email' && value.connector === GWSCLI_GMAIL_CONNECTOR && value.accountEvidence === 'owner-confirmed' &&
    (value.status === 'partial' || value.status === 'finished') &&
    validSeed(value), 'Invalid saved gwscli Gmail metadata.');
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
  verifySearchResponses(saved, folder, dataClass);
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
    object(thread, ['id', 'response', 'failed', 'failedAttempts'], 'Gmail thread');
    if (thread.response === null) { unread++; continue; }
    requireValue(Number.isSafeInteger(thread.response) && (thread.response as number) >= 0 && (thread.response as number) < saved.length,
      'Gmail thread response is not saved.');
    const response = readThreadResponse(thread.id, saved[thread.response as number], folder, dataClass);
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
  if (isDigest(value.seedDigest)) gaps.push('This Gmail copy depends on earlier run folders; include them when merging Gmail copies.');
  else if (unread) gaps.push(`${unread} found threads were not read; their messages are unknown.`);
  if (undated) gaps.push(`${undated} messages lack a date; sent time remains unknown and internalDate is not used as a substitute.`);
  if (futureDated) gaps.push(`${futureDated} messages are dated after retrieval; their sent time is treated as unknown.`);
  if (droppedAddresses) gaps.push(`${droppedAddresses} unreadable addresses were dropped.`);
  if (droppedNames) gaps.push(`${droppedNames} display names were dropped as malformed or not matching a message address.`);
  const searchPages = parts.reduce((sum, part) => sum + part.pages, 0);
  const nativeProvenance: GmailNativeProvenance = { schemaVersion: 2, account, accountEvidence: 'owner-confirmed',
    selectedFields: SELECTED_FIELDS, retrieval: { retrievedAt, asOf: null, route: ROUTE,
      query: `after:${gmailDay(start)} before:${gmailDay(end)}`, pages: searchPages,
      cursorComplete: parts.every(part => part.done && !part.capped && !part.omittedCount), cursors: [] },
    exclusions, duplicateProviderIdsCollapsed: duplicates, gaps, connector: GWSCLI_GMAIL_CONNECTOR,
    nameProvenance: GWSCLI_NAME_PROVENANCE };
  return { account, accountEvidence: 'owner-confirmed', retrievedAt, asOf: null,
    coverage: { start: iso(start), end: iso(end), completeness: 'partial',
      basis: 'Official gwscli metadata-only thread reads for the approved Gmail search window' },
    observations: [...observations.values()], nativeProvenance, originalBytes, inputDigest,
    ...(isDigest(value.seedDigest) ? { gwscliSeedDigest: value.seedDigest } : {}) };
}

const USAGE = 'Usage: contacts:gmail-gwscli --account <approved@gmail.com> --start <YYYY-MM-DD> --end <YYYY-MM-DD exclusive> ' +
  '--max-calls <n> --max-minutes <n> --output <empty or resumed private folder> [--seed-from <earlier private folder>] ' +
  '[--gwscli <absolute gwscli.exe>]';
export function main() {
  return runCLI(() => {
    const { flags } = flagPairs(process.argv.slice(2), ['--account', '--start', '--end', '--max-calls', '--max-minutes', '--output',
      '--seed-from', '--gwscli'], { invalid: USAGE, code: 'invalid_arguments' });
    for (const flag of ['--account', '--start', '--end', '--max-calls', '--max-minutes', '--output'])
      requireValue(flags.has(flag), USAGE, 'invalid_arguments');
    const executable = flags.get('--gwscli');
    requireValue(executable === undefined || path.isAbsolute(executable), 'Give the absolute path to gwscli.', 'invalid_arguments');
    const result = retrieveGmailMetadata({ account: flags.get('--account'), start: flags.get('--start'), end: flags.get('--end'),
      maxCalls: Number(flags.get('--max-calls')), maxMinutes: Number(flags.get('--max-minutes')), output: flags.get('--output'),
      seedFrom: flags.get('--seed-from'), executable });
    process.stdout.write(`${result.status}: ${result.threads} threads, ${result.calls} calls` +
      `${result.stopped ? ` (${result.stopped})` : ''}. Saved ${result.file}\n${result.gaps.map(gap => `- ${gap}\n`).join('')}`);
    const progress = result.progress;
    process.stdout.write(`threads: ${progress.discovered} found, ${progress.expanded} read, ${progress.remaining} left; ` +
      `${progress.searching} of ${progress.months} months still searching\n` +
      `further runs at ${progress.callsPerRun} calls each: at least ${progress.minimumRuns}` +
      `${progress.beyondFolderLimit ? ` (beyond this folder's ${MAX_CALLS}-call limit)` : ''}\n`);
    for (const status of ['complete', 'partial', 'missing']) {
      const months = result.months.filter(month => month.status === status);
      process.stdout.write(`${status} months: ${months.length}\n`);
      for (const month of months) process.stdout.write(`- ${month.start.slice(0, 7)}: ${month.read}/${month.found} threads read, ` +
        `${month.pages} search pages${month.searchFailed ? ' (search failed)' : ''}\n`);
    }
    return result.exitCode;
  }, error => {
    process.stderr.write(`Gmail retrieval failed [${error.code || 'unexpected_error'}]: ${error.message}\n`);
    return 1;
  });
}
if (require.main === module) main();

export { retrieveGmailMetadata, readGwscliGmailMetadata };
