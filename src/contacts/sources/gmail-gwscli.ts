import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CollectionError, array, object, text, instant, requireValue, hash, isDigest, decodeJSON, readPrivateFile, errorCode,
  manualOutputLocation, persistText, openLock, releaseLock, runCLI, flagPairs, readPrivateJSON } from '../core/lib.ts';
import { emailKey } from '../core/identity.ts';
import type { Notice } from '../core/gwscli-notice.ts';
import { readGwscli } from '../core/gwscli-read.ts';
import { withHistoricalRows, type GmailRow, type GmailSource, type GmailNativeExclusion, type GmailNativeProvenance } from './gmail-metadata.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { readGmailSnapshots } from './gmail-snapshots.ts';

// Gmail metadata saved by the official gwscli: `gmail search_threads --view THREAD_VIEW_METADATA_ONLY` (participants and
// dates, never subjects or snippets) for people mail only (threads the owner sent in, and threads from or to saved Sheet
// contacts), then `gmail get_thread --messageFormat METADATA_ONLY` for each person's newest thread only. gwscli 1.0.6 returns no payload.headers and rejects --fields on Gmail commands; display names
// come from its `addressDisplayNames`, never from rebuilt headers.
export const GWSCLI_GMAIL_KIND = 'gmail-gwscli-metadata';
export const GWSCLI_GMAIL_CONNECTOR = 'gwscli-gmail-metadata-only-v1';
export const GWSCLI_NAME_PROVENANCE = 'gwscli parsed RFC 5322 header names';
export const GWSCLI_GMAIL_MANIFEST = 'gmail-gwscli-metadata.json';
export const MAX_GWSCLI_GMAIL_RUNS = 1000;
// Every people search drops these, so promotions, newsletters, receipts and notifications are never discovered or read.
export const PEOPLE_EXCLUSIONS = '-category:promotions -category:social -category:updates -category:forums -in:spam -in:trash';
// Contact addresses are batched into OR groups whose whole query stays within this length.
export const GMAIL_QUERY_MAX = 1000;
const RUN_LOCK = 'gmail-gwscli.lock';
const ROUTE = 'gwscli gmail search_threads --view THREAD_VIEW_METADATA_ONLY; gmail get_thread --messageFormat METADATA_ONLY';
const PAGE_SIZE = 50, MAX_BYTES = 10 * 1024 * 1024, MAX_CALLS = 5000, MAX_MINUTES = 240, CALL_TIMEOUT_MS = 120000;
const MAX_CONSECUTIVE_FAILURES = 3;
const SEARCH_BACKOFF_MS = [1000, 2000];
// Searches that fail through every retry in a row; gwscli itself is likely broken (path, auth), so stop early
// rather than spending the approved budget, which reruns never replenish, on every remaining search.
const MAX_FAILED_SEARCHES = 2;
const MAX_CONTACT_ADDRESSES = 20000;
// Date-only months from earlier runs, the sent search and one contact batch per address at most.
const MAX_PARTITIONS = 1001 + MAX_CONTACT_ADDRESSES;
const MESSAGE_FIELDS = ['id', 'threadId', 'historyId', 'internalDate', 'date', 'labelIds', 'sizeEstimate', 'viewUrl', 'sender',
  'toRecipients', 'ccRecipients', 'bccRecipients', 'addressDisplayNames', 'originalMessageId'];
const SELECTED_FIELDS = ['id', 'threadId', 'historyId', 'internalDate', 'date', 'labelIds', 'sender', 'toRecipients',
  'ccRecipients', 'bccRecipients', 'addressDisplayNames'];
// Never saved: gwscli fills these only for content formats and views.
const CONTENT_FIELDS = ['subject', 'snippet', 'plaintextBody', 'htmlBody', 'raw', 'attachments', 'attachmentIds'];
const DAY = /^\d{4}-\d\d-\d\d$/;

// Earlier runs searched date-only month partitions (no `kind`); those are kept for their saved discoveries but never searched
// again. People partitions span the whole window: `sent` once, then batches of saved contact addresses.
type PeopleKind = 'sent' | 'contacts';
interface Partition { kind?: PeopleKind; addresses?: string[]; start: string; end: string; query: string; pages: number;
  nextPageToken: string | null; done: boolean; capped: boolean; threadIds?: string[]; omittedCount?: number; searchFailed?: boolean;
  allSeen?: true }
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
  dataClass?: string; executable?: string; seedFrom?: string; sheet?: string; savedGmail?: string[] }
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
const monthQuery = (start: string, end: string) => `after:${gmailDay(start)} before:${gmailDay(end)}`;
function monthCount(start: string, end: string) {
  let count = 0;
  for (let from = start; from < end; count++) {
    const date = new Date(iso(from));
    from = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  }
  return count;
}
const isPeople = (partition: Partition) => partition.kind !== undefined;
// The exact people queries. `{a b}` is Gmail's OR group; the window and exclusions apply to every query.
const sentQuery = (start: string, end: string) => `{in:sent from:me} ${monthQuery(start, end)} ${PEOPLE_EXCLUSIONS}`;
const contactsQuery = (addresses: readonly string[], start: string, end: string) =>
  `{${addresses.map(address => `from:${address} to:${address}`).join(' ')}} ${monthQuery(start, end)} ${PEOPLE_EXCLUSIONS}`;
const searchable = (address: string) => /^[^\s{}()"':\\]+@[^\s{}()"':\\]+$/.test(address);
const newPartition = (kind: PeopleKind, start: string, end: string, query: string, addresses?: string[]): Partition =>
  ({ kind, ...(addresses ? { addresses } : {}), start, end, query, pages: 0, nextPageToken: null, done: false, capped: false,
    threadIds: [], omittedCount: 0 });

// Adds the sent search and batches for contact addresses no earlier contact search covers, so adding contacts later
// never repeats finished searches.
function addPeoplePartitions(manifest: Manifest, addresses: readonly string[]) {
  const { start, end } = manifest.window;
  if (!manifest.partitions.some(partition => partition.kind === 'sent'))
    manifest.partitions.push(newPartition('sent', start, end, sentQuery(start, end)));
  const covered = new Set(manifest.partitions.flatMap(partition => partition.addresses ?? []));
  let batch: string[] = [];
  const flush = () => {
    if (batch.length) manifest.partitions.push(newPartition('contacts', start, end, contactsQuery(batch, start, end), batch));
    batch = [];
  };
  for (const address of addresses) {
    if (covered.has(address)) continue;
    if (contactsQuery([...batch, address], start, end).length > GMAIL_QUERY_MAX) flush();
    batch.push(address);
  }
  flush();
}

// Email addresses on saved Sheet contacts, businesses excluded. Addresses Gmail search cannot express are counted, not searched.
function sheetAddresses(file: string, dataClass: string, account: string) {
  const snapshot = projectPreviewSheet(readPrivateFile(file, 10 * 1024 * 1024, 'Choose the bounded saved Sheet workbook.', dataClass),
    dataClass as 'private' | 'synthetic');
  const addresses = new Set<string>();
  let unsearchable = 0;
  for (const contact of snapshot.contacts) {
    if (contact.business) continue;
    for (const method of contact.addresses) {
      if (method.type !== 'email') continue;
      const key = emailKey(method.value);
      if (key === null || key === account) continue;
      if (searchable(key) && contactsQuery([key], '2000-01-01', '2000-02-01').length <= GMAIL_QUERY_MAX) addresses.add(key);
      else unsearchable++;
    }
  }
  requireValue(addresses.size <= MAX_CONTACT_ADDRESSES, `Choose a Sheet with at most ${MAX_CONTACT_ADDRESSES} contact addresses.`);
  return { addresses: [...addresses].sort(), unsearchable };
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

export function executeGwscli(executable: string, notice?: Notice): Execute {
  return (args, limits) => readGwscli(executable, args, limits, {
    message: `Official gwscli ${args[1]} failed; inspect authentication locally. Rerun the same command to resume.`,
    code: 'gwscli_failed',
  }, notice);
}

// Participants of the up-to-five messages a THREAD_VIEW_METADATA_ONLY search shows for a thread; IDs-only pages show none.
function messageAddresses(messages: unknown): string[] {
  const keys = (value: unknown) => (Array.isArray(value) ? value : [value])
    .map(item => typeof item === 'string' && item.length <= 320 ? emailKey(item) : null).filter((key): key is string => key !== null);
  return [...new Set((Array.isArray(messages) ? messages : []).flatMap(message => message !== null && typeof message === 'object' ?
    [...keys(message.sender), ...keys(message.toRecipients), ...keys(message.ccRecipients), ...keys(message.bccRecipients)] : []))];
}
// Dates of the non-draft messages a search summary shows, in epoch milliseconds. Drafts are never imported, so they never
// make a saved copy look stale.
function messageTimes(messages: unknown): number[] {
  return (Array.isArray(messages) ? messages : []).map(message => message !== null && typeof message === 'object' &&
    typeof message.date === 'string' && !(Array.isArray(message.labelIds) && message.labelIds.includes('DRAFT')) ?
    Date.parse(message.date) : NaN).filter(time => Number.isFinite(time));
}

function searchPage(page: Record<string, unknown>) {
  object(page, ['threads', 'nextPageToken', 'resultCountEstimate', 'omittedContent'], 'gwscli search page');
  const threads = (page.threads === undefined ? [] : array(page.threads, 'gwscli threads')).map(thread => {
    object(thread, ['id', 'messageCount', 'viewUrl', 'messages'], 'gwscli thread summary');
    const id = text(thread.id, 'Gmail thread ID');
    requireValue(id.length <= 200, 'Gmail thread ID exceeds its bound.', 'gwscli_shape');
    const shown = Array.isArray(thread.messages) ? thread.messages.length : 0;
    const total = Number(thread.messageCount);
    // A summary showing fewer messages than the thread holds (or the full five without a count) may hide participants.
    const truncated = Number.isSafeInteger(total) ? total > shown : shown >= 5;
    return { id, participants: messageAddresses(thread.messages), truncated, times: messageTimes(thread.messages) };
  });
  const ids = threads.map(thread => thread.id);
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
  return { ids, threads, omitted, token };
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

function hydrateLedger(run: Manifest, prior: Manifest | undefined, folder: string): Manifest {
  const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
  const invalid = 'The earlier Gmail run has an invalid discovery or expansion ledger.';
  const { start, end } = run.window;
  requireValue(Array.isArray(run.partitions) && run.partitions.length <= MAX_PARTITIONS &&
    (!prior || run.partitions.length >= prior.partitions.length) &&
    Array.isArray(run.threads) && Array.isArray(run.omitted) && Array.isArray(run.responses), invalid);
  for (const [index, partition] of run.partitions.entries()) {
    object(partition, ['kind', 'addresses', 'start', 'end', 'query', 'pages', 'nextPageToken', 'done', 'capped', 'threadIds',
      'omittedCount', 'searchFailed', 'allSeen'], 'Gmail seed partition');
    const before = prior?.partitions[index];
    const addresses = partition.addresses;
    const query = partition.kind === undefined ? typeof partition.start === 'string' && DAY.test(partition.start) &&
        typeof partition.end === 'string' && DAY.test(partition.end) && start <= partition.start && partition.start < partition.end &&
        partition.end <= end && partition.query === monthQuery(partition.start, partition.end) && addresses === undefined :
      partition.start === start && partition.end === end && (partition.kind === 'sent' ?
        addresses === undefined && partition.query === sentQuery(start, end) :
        partition.kind === 'contacts' && Array.isArray(addresses) && addresses.length > 0 &&
          addresses.every(address => typeof address === 'string' && searchable(address)) &&
          partition.query === contactsQuery(addresses, start, end) && partition.query.length <= GMAIL_QUERY_MAX);
    requireValue(query && count(partition.pages) && typeof partition.done === 'boolean' && typeof partition.capped === 'boolean' &&
      (partition.nextPageToken === null || typeof partition.nextPageToken === 'string' && partition.nextPageToken.length > 0) &&
      (!partition.done || partition.nextPageToken === null) &&
      (partition.omittedCount === undefined || count(partition.omittedCount)) &&
      (partition.searchFailed === undefined || typeof partition.searchFailed === 'boolean') &&
      (partition.allSeen === undefined || partition.allSeen === true && partition.kind === 'contacts' && partition.done) &&
      (!before || before.kind === partition.kind && before.query === partition.query), invalid);
  }
  restorePartitionMembership(run, folder);
  run.partitions = run.partitions.map((partition: Partition, index: number) => ({ ...partition,
    threadIds: [...new Set([...(prior?.partitions[index]?.threadIds ?? []), ...array(partition.threadIds, 'Gmail partition threads')])] }));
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

interface SavedPage { partition: number; threads: { id: string; participants: string[]; truncated: boolean; times: number[] }[] }

function loadRunChain(folder: string, digest: string, scope: Parameters<typeof loadLedger>[1], remaining: number):
  { prior: Manifest | undefined; pages: SavedPage[]; full: Map<string, string[]> } {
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
  let prior: Manifest | undefined;
  const pages: SavedPage[] = [];
  const full = new Map<string, string[]>();
  while (chain.length) {
    const { folder, manifest } = chain.pop();
    prior = hydrateLedger(manifest, prior, folder);
    pages.push(...verifySearchResponses(manifest.responses, folder, scope.dataClass));
    readParticipants(manifest, folder, full);
  }
  return { prior, pages, full };
}

// Verifies each saved thread read and records everyone on it.
function readParticipants(manifest: Manifest, folder: string, full: Map<string, string[]>) {
  for (const thread of manifest.threads) {
    if (thread.response === null) continue;
    const value = readThreadResponse(thread.id, manifest.responses[thread.response], folder, manifest.dataClass);
    full.set(thread.id, messageAddresses(value.messages));
  }
}

// Keep only each folder's discoveries and expansion changes on disk; the digest-linked chain owns the rest.
function ledgerForSave(manifest: Manifest, prior: Manifest | undefined, priorIds: Map<string, number>): Manifest {
  if (!prior) return manifest;
  return { ...manifest, partitions: manifest.partitions.map((partition, index) => ({ ...partition,
    threadIds: partition.threadIds.slice(prior.partitions[index]?.threadIds.length ?? 0) })),
  threads: manifest.threads.filter(thread => !thread.expandedPreviously &&
    (thread.response !== null || !priorIds.has(thread.id) || failedAttempts(thread) !== priorIds.get(thread.id))) };
}

// One read per person: search pages come newest first, so the first thread on which an address appears is that address's
// newest thread in the window. Only those threads are planned for reading. Contact searches resolve their own addresses;
// the sent search resolves everyone else. The plan is rebuilt from saved search pages and saved reads, so reruns never
// drift from it. A search shows at most five messages per thread, so a longer thread may hide the address it matched for:
// such a thread is read (a probe) unless its visible people already justify the read, and the read reveals everyone in it.
interface Plan { account: string; sheet: Set<string>; resolved: Set<string>; planned: string[]; plannedSet: Set<string>;
  full: Map<string, string[]> }
function newPlan(manifest: Manifest, full: Map<string, string[]>): Plan {
  return { account: manifest.account, resolved: new Set(), planned: [], plannedSet: new Set(), full,
    sheet: new Set(manifest.partitions.flatMap(partition => partition.kind === 'contacts' ? partition.addresses : [])) };
}
const relevant = (plan: Plan, partition: Partition, address: string) => address !== plan.account &&
  (partition.kind === 'contacts' ? partition.addresses.includes(address) : !plan.sheet.has(address));
function planPage(plan: Plan, partition: Partition, threads: SavedPage['threads']): string[] {
  if (!isPeople(partition)) return [];
  const fresh: string[] = [];
  for (const thread of threads) {
    const full = plan.full.get(thread.id);
    const people = (full ?? thread.participants).filter(address => relevant(plan, partition, address) && !plan.resolved.has(address));
    const probe = full === undefined && thread.truncated &&
      (partition.kind === 'sent' || partition.addresses.some(address => !plan.resolved.has(address)));
    if (!people.length && !probe) continue;
    for (const address of people) plan.resolved.add(address);
    if (plan.plannedSet.has(thread.id)) continue;
    plan.plannedSet.add(thread.id);
    plan.planned.push(thread.id);
    fresh.push(thread.id);
  }
  return fresh;
}
// A read thread's full participants resolve the people a search summary could not show.
function learn(plan: Plan, partition: Partition, id: string, participants: string[]) {
  plan.full.set(id, participants);
  for (const address of participants) if (relevant(plan, partition, address)) plan.resolved.add(address);
}
const allSeen = (plan: Plan, partition: Partition) =>
  partition.kind === 'contacts' && partition.addresses.every(address => plan.resolved.has(address));

const peopleSearches = (manifest: Manifest) => manifest.partitions.filter(isPeople);
const isRead = (thread: SavedThread, saved: ReadonlySet<string>) => isExpanded(thread) || saved.has(thread.id);

// Threads found per query type, and how many of them the one-read-per-person plan reads.
function queryReport(manifest: Manifest, plan: Plan, saved: ReadonlySet<string>) {
  const threads = new Map(manifest.threads.map(thread => [thread.id, thread]));
  return (['contacts', 'sent', 'date-only'] as const).map(type => {
    const parts = manifest.partitions.filter(partition => (partition.kind ?? 'date-only') === type);
    const found = new Set(parts.flatMap(partition => partition.threadIds ?? []));
    const planned = [...found].filter(id => plan.plannedSet.has(id));
    return { type, searches: parts.length, finished: parts.filter(partition => partition.done).length,
      pages: parts.reduce((sum, partition) => sum + partition.pages, 0), found: found.size, planned: planned.length,
      read: planned.filter(id => isRead(threads.get(id), saved)).length,
      searchFailed: parts.filter(partition => partition.searchFailed).length };
  }).filter(row => row.searches > 0);
}

// Further calls are at least one per planned unread thread plus one per unfinished people search, so the run estimate is a
// lower bound. The old plan read every thread found; the full people plan read every people thread found.
function progressReport(manifest: Manifest, plan: Plan, saved: ReadonlySet<string>, callsPerRun: number) {
  const threads = new Map(manifest.threads.map(thread => [thread.id, thread]));
  const peopleThreads = new Set(peopleSearches(manifest).flatMap(partition => partition.threadIds ?? [])).size;
  const planned = plan.planned.length;
  const read = plan.planned.filter(id => isExpanded(threads.get(id))).length;
  const alreadySaved = plan.planned.filter(id => !isExpanded(threads.get(id)) && saved.has(id)).length;
  const remaining = planned - read - alreadySaved;
  const searching = peopleSearches(manifest).filter(partition => !partition.done).length;
  const callsLeft = remaining + searching;
  const contactsCovered = [...plan.sheet].filter(address => plan.resolved.has(address)).length;
  const contactSearchesDone = peopleSearches(manifest).every(partition => partition.kind !== 'contacts' || partition.done);
  return { found: manifest.threads.length, peopleThreads, planned, read, alreadySaved, remaining, searching,
    searches: peopleSearches(manifest).length, contacts: plan.sheet.size, contactsCovered,
    contactsNotFound: contactSearchesDone ? plan.sheet.size - contactsCovered : null,
    otherPeople: [...plan.resolved].filter(address => !plan.sheet.has(address)).length,
    readsSavedVsPeoplePlan: peopleThreads - planned, readsSavedVsOldPlan: manifest.threads.length - planned,
    callsPerRun, minimumRuns: Math.ceil(callsLeft / callsPerRun), beyondFolderLimit: manifest.calls + callsLeft > MAX_CALLS };
}

function recordGaps(manifest: Manifest, plan: Plan, saved: ReadonlySet<string>) {
  const gaps: string[] = [];
  // A folder's budget is a total across reruns; only a new approval can add headroom or start another folder.
  const spent = manifest.calls >= manifest.budget.maxCalls || manifest.activeMs >= manifest.budget.maxMinutes * 60000;
  const folderLimit = manifest.calls >= MAX_CALLS || manifest.activeMs >= MAX_MINUTES * 60000;
  const seedHint = 'start a newly approved run in an empty folder with --seed-from.';
  const resume = !spent ? 'rerun the same command to resume.' : folderLimit ? `the folder budget limit is reached; ${seedHint}` :
    `the approved budget is spent; resume with a newly approved larger budget or ${seedHint}`;
  const searches = peopleSearches(manifest);
  const open = searches.filter(partition => !partition.done).length;
  if (open) gaps.push(`${open} of ${searches.length} people searches are unfinished; ${resume}`);
  const searchFailed = searches.filter(partition => partition.searchFailed).length;
  if (searchFailed) gaps.push(`${searchFailed} people searches encountered gwscli failures; ${resume}`);
  const capped = searches.filter(partition => partition.capped).length;
  if (capped) gaps.push(`${capped} people searches ended on a full page without a cursor and may be capped.`);
  const planned = manifest.threads.filter(thread => plan.plannedSet.has(thread.id) && !isRead(thread, saved));
  const pending = planned.filter(thread => !thread.failed).length;
  if (pending) gaps.push(`${pending} of ${plan.planned.length} newest people threads are not yet read; ${resume}`);
  const failed = planned.filter(thread => thread.failed).length;
  if (failed) gaps.push(`${failed} threads could not be read (gwscli failed, for example a thread deleted after search); ${resume}`);
  const omitted = manifest.omitted.reduce((sum, item) => sum + item.count, 0);
  if (omitted) gaps.push(`gwscli omitted at least ${omitted} matching threads for security or policy reasons; they cannot be retried.`);
  manifest.gaps = gaps;
  manifest.status = open || pending || failed || capped || omitted ? 'partial' : 'finished';
}

// Threads another saved Gmail copy already holds, with everyone on their saved messages and their latest saved date. They
// are not read again while search shows nothing newer, and their saved participants stand in for a read when planning.
function savedThreads(inputs: readonly string[], dataClass: string) {
  const { gmail } = readGmailSnapshots(inputs, dataClass);
  const threads = new Map<string, { people: Set<string>; latest: number }>();
  for (const row of gmail.observations) {
    if (typeof row.providerThreadId !== 'string') continue;
    const copy = threads.get(row.providerThreadId) ?? { people: new Set<string>(), latest: -Infinity };
    for (const address of [row.from, ...row.to, ...row.cc, ...(row.bcc ?? [])]) if (address !== null) copy.people.add(address);
    if (row.timestamp !== null) copy.latest = Math.max(copy.latest, Date.parse(row.timestamp));
    threads.set(row.providerThreadId, copy);
  }
  return new Map([...threads].map(([id, copy]): [string, { people: string[]; latest: number }] =>
    [id, { people: [...copy.people], latest: copy.latest }]));
}

// Saves original gwscli responses unchanged within the approved call and time budget; rerunning resumes the same run.
function retrieveGmailMetadata(options: RetrieveOptions, dependencies: RetrieveDependencies = {}) {
  const dataClass = options.dataClass ?? 'private';
  const account = emailKey(options.account);
  requireValue(account !== null, 'Give the approved Gmail account as a plain email address.');
  const start = validDay(options.start, 'Window start'), end = validDay(options.end, 'Window end (exclusive)');
  requireValue(start < end, 'The window start must be before its exclusive end.');
  requireValue(monthCount(start, end) <= 1000, 'Choose a Gmail window of at most 1000 months.');
  requireValue(Number.isSafeInteger(options.maxCalls) && options.maxCalls >= 1 && options.maxCalls <= MAX_CALLS &&
    Number.isFinite(options.maxMinutes) && options.maxMinutes > 0 && options.maxMinutes <= MAX_MINUTES,
  `Approve a call budget of 1-${MAX_CALLS} and a time budget of at most ${MAX_MINUTES} minutes.`);
  const folder = manualOutputLocation(path.resolve(options.output), dataClass);
  const file = path.join(folder, GWSCLI_GMAIL_MANIFEST), responses = path.join(folder, 'responses');
  const execute = dependencies.execute ?? executeGwscli(options.executable ?? 'gwscli');
  const sleep = dependencies.sleep ?? ((ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); });
  const clock = dependencies.now ?? Date.now, began = clock();
  const timer = dependencies.now ?? (() => performance.now()), activeStart = dependencies.now ? began : timer();
  const contacts = options.sheet === undefined ? { addresses: [], unsearchable: 0 } : sheetAddresses(options.sheet, dataClass, account);
  const savedCopies = options.savedGmail?.length ? savedThreads(options.savedGmail, dataClass) :
    new Map<string, { people: string[]; latest: number }>();
  const saved = new Set(savedCopies.keys());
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
        partitions: [], threads: [], omitted: [], responses: [], gaps: [] };
      if (seed && seedFolder !== undefined) {
        manifest.seedDigest = seed.inputDigest;
        manifest.seedFolder = path.basename(seedFolder);
      }
    }
    const { prior, pages, full } = manifest.seedDigest === undefined ?
      { prior: undefined, pages: [] as SavedPage[], full: new Map<string, string[]>() } :
      loadRunChain(path.join(path.dirname(folder), manifest.seedFolder), manifest.seedDigest, scope, MAX_GWSCLI_GMAIL_RUNS - 1);
    if (prior && !resuming) {
      manifest.partitions = prior.partitions.map((partition): Partition => ({ ...partition, threadIds: [] }));
      manifest.omitted = prior.omitted.map(omission => ({ ...omission }));
    }
    hydrateLedger(manifest, prior, folder);
    if (resuming) {
      pages.push(...verifySearchResponses(manifest.responses, folder, dataClass));
      readParticipants(manifest, folder, full);
    }
    addPeoplePartitions(manifest, contacts.addresses);
    const fromSaved = new Set<string>();
    for (const [id, copy] of savedCopies) if (!full.has(id)) { full.set(id, copy.people); fromSaved.add(id); }
    const plan = newPlan(manifest, full);
    // A saved copy stands in for a read only while search shows no newer in-window message in its thread; otherwise the
    // thread is read again, so a reply in an old thread still refreshes that person's latest date.
    const windowEnd = Date.parse(iso(end));
    const refresh = (threads: SavedPage['threads']) => {
      for (const thread of threads) {
        const copy = savedCopies.get(thread.id);
        if (!copy || !saved.has(thread.id) || !thread.times.some(time => time < windowEnd && time > copy.latest)) continue;
        saved.delete(thread.id);
        if (fromSaved.has(thread.id)) plan.full.delete(thread.id);
      }
    };
    const origin = new Map<string, number>();
    for (const page of pages) {
      refresh(page.threads);
      for (const id of planPage(plan, manifest.partitions[page.partition], page.threads)) origin.set(id, page.partition);
    }
    const priorIds = new Map<string, number>(prior?.threads.map(thread => [thread.id, failedAttempts(thread)]));
    manifest.budget = { maxCalls: options.maxCalls, maxMinutes: options.maxMinutes };
    const callsPerRun = manifest.budget.maxCalls - manifest.calls > 0 ? manifest.budget.maxCalls - manifest.calls : manifest.budget.maxCalls;
    fs.mkdirSync(responses, { recursive: true });
    const priorMs = manifest.activeMs;
    const elapsed = () => priorMs + timer() - activeStart;
    const save = (activeMs = elapsed()) => {
      manifest.activeMs = activeMs;
      manifest.updatedAt = new Date(clock()).toISOString();
      recordGaps(manifest, plan, saved);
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
      let failures = 0, failedSearches = 0;
      const plannedThreads = (ids: readonly string[]) => ids.map(id => {
        const thread = known.get(id);
        requireValue(thread !== undefined, 'The Gmail read plan refers to an unknown thread.');
        return thread;
      });
      const expand = (threads: Manifest['threads'], onRead?: (id: string, participants: string[]) => void) => {
        for (const thread of threads) {
          if (run.stopped !== null) break;
          if (isRead(thread, saved) || attemptedThreads.has(thread.id)) continue;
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
          onRead?.(thread.id, messageAddresses(result.value.messages));
        }
      };
      // Planned threads from saved searches are read first. A repeatedly unreadable thread cannot consume every small
      // continuation; retry it after other planned reads and pending searches.
      const backlog = plannedThreads(plan.planned).filter(thread => !isRead(thread, saved));
      const deferred = prior ? backlog.filter(thread => failedAttempts(thread) > 1) : [];
      const deferredIds = new Set(deferred.map(thread => thread.id));
      const expandPending = (threads: SavedThread[], onRead?: (id: string, participants: string[]) => void) =>
        expand(threads.filter(thread => !deferredIds.has(thread.id)), onRead);
      expandPending(backlog, (id, participants) => learn(plan, manifest.partitions[origin.get(id)], id, participants));
      // Contacts before sent mail, so known people are covered first; earlier date-only partitions are never searched again.
      const order = [...manifest.partitions.keys()].filter(index => manifest.partitions[index].kind === 'contacts')
        .concat([...manifest.partitions.keys()].filter(index => manifest.partitions[index].kind === 'sent'));
      for (const index of order) {
        if (run.stopped !== null) break;
        const partition = manifest.partitions[index];
        let attempts = 0;
        while (!partition.done && run.stopped === null) {
          let result: ReturnType<typeof call>;
          try {
            result = call(['gmail', 'search_threads', '--query', partition.query, '--pageSize', String(PAGE_SIZE),
              '--view', 'THREAD_VIEW_METADATA_ONLY', ...(partition.nextPageToken ? ['--pageToken', partition.nextPageToken] : [])]);
          } catch (error) {
            if (errorCode(error) !== 'gwscli_failed') throw error;
            partition.searchFailed = true;
            save();
            const delay = SEARCH_BACKOFF_MS[attempts++];
            if (delay === undefined && ++failedSearches >= MAX_FAILED_SEARCHES)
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
          failedSearches = 0;
          save();
          // Threads are planned and read one at a time, so a probe's full participants are known before later threads.
          const onRead = (id: string, participants: string[]) => learn(plan, partition, id, participants);
          for (const thread of page.threads) {
            if (run.stopped !== null) break;
            refresh([thread]);
            expandPending(plannedThreads(planPage(plan, partition, [thread])), onRead);
          }
          // Older pages cannot hold a newer thread for anyone, so a contact search stops once each of its people is seen.
          if (!partition.done && run.stopped === null && allSeen(plan, partition)) {
            partition.done = true;
            partition.nextPageToken = null;
            partition.allSeen = true;
            save();
          }
        }
      }
      expand(deferred.sort((a, b) => failedAttempts(a) - failedAttempts(b)));
    } finally { save(); }
    const progress = progressReport(manifest, plan, saved, callsPerRun);
    return { file, status: manifest.status, calls: manifest.calls, threads: manifest.threads.length, stopped: run.stopped,
      gaps: manifest.gaps, queries: queryReport(manifest, plan, saved), progress, unsearchableAddresses: contacts.unsearchable,
      exitCode: manifest.status === 'finished' ? 0 : 2 };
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

// Verifies saved search pages and returns them in saved order for the read plan.
function verifySearchResponses(saved: readonly unknown[], folder: string, dataClass: string): SavedPage[] {
  const pages: SavedPage[] = [];
  for (const entry of saved) {
    if ((entry as SavedResponse)?.command !== 'search_threads') continue;
    const { value } = readSavedResponse(entry, folder, dataClass);
    const partition = (entry as SavedResponse).partition;
    if (partition !== null) pages.push({ partition, threads: searchPage(value).threads });
  }
  return pages;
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
  requireValue(parts.length <= MAX_PARTITIONS && parts.every(part => part !== null && typeof part === 'object' &&
    typeof part.done === 'boolean' && typeof part.capped === 'boolean' && Number.isSafeInteger(part.pages)),
  'Invalid Gmail search partitions.');
  const saved = array(value.responses, 'gwscli responses');
  requireValue(saved.length <= MAX_CALLS * 4, 'gwscli responses exceed the bounded run.');
  const folder = path.dirname(path.resolve(file));
  verifySearchResponses(saved, folder, dataClass);
  const threads = array(value.threads, 'Gmail threads');
  const observations = new Map<string, GmailRow>(), historical = new Map<string, GmailRow>(), exclusions: GmailNativeExclusion[] = [];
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
      const row: GmailRow = { timestamp, direction, from, to, cc,
        ...(message.bccRecipients !== undefined ? { bcc } : {}), providerMessageId: id, providerThreadId: threadId,
        providerHistoryId: historyId, internalDate, labelIds, directionEvidence: evidence === null ? [] : [evidence],
        ...(names.size ? { headerNames: [...names.values()] } : {}), headerNameSource: GWSCLI_NAME_PROVENANCE };
      const previous = observations.get(id);
      if (!previous) { observations.set(id, row); continue; }
      duplicates++;
      if (!historical.has(id)) historical.set(id, previous);
      const hasAttribution = (copy: GmailRow) => copy.direction !== 'unknown' && copy.from !== null && copy.timestamp !== null;
      const preferred = !hasAttribution(previous) && hasAttribution(row) ? row : previous;
      const merged = { ...preferred };
      if (previous.bcc || row.bcc) merged.bcc = [...new Set([...(previous.bcc ?? []), ...(row.bcc ?? [])])];
      const retained = new Set([merged.from, ...merged.to, ...merged.cc, ...(merged.bcc ?? [])]);
      const mergedNames = new Map([...(previous.headerNames ?? []), ...(row.headerNames ?? [])]
        .filter(name => retained.has(name.address)).map(name => [`${name.address}\0${name.name}`, name]));
      if (mergedNames.size) merged.headerNames = [...mergedNames.values()];
      observations.set(id, merged);
    }
  }
  requireValue(observations.size <= 50000, 'gwscli Gmail metadata exceeds its bounded run.');
  const gaps = [...savedGaps as string[]];
  const people = parts.filter(part => part.kind !== undefined);
  if (isDigest(value.seedDigest)) gaps.push('This Gmail copy depends on earlier run folders; include them when merging Gmail copies.');
  // People runs read only each person's newest thread by design; their saved gaps already count unread planned threads.
  else if (unread && !people.length) gaps.push(`${unread} found threads were not read; their messages are unknown.`);
  if (undated) gaps.push(`${undated} messages lack a date; sent time remains unknown and internalDate is not used as a substitute.`);
  if (futureDated) gaps.push(`${futureDated} messages are dated after retrieval; their sent time is treated as unknown.`);
  if (droppedAddresses) gaps.push(`${droppedAddresses} unreadable addresses were dropped.`);
  if (droppedNames) gaps.push(`${droppedNames} display names were dropped as malformed or not matching a message address.`);
  const searchPages = parts.reduce((sum, part) => sum + part.pages, 0);
  // Contact queries name addresses, so provenance describes the people searches instead of copying them.
  const query = people.length ? `people mail only (${people.length} sent and contact searches) ${monthQuery(start, end)} ` +
    PEOPLE_EXCLUSIONS : monthQuery(start, end);
  const searched = people.length ? people : parts;
  const nativeProvenance: GmailNativeProvenance = { schemaVersion: 2, account, accountEvidence: 'owner-confirmed',
    selectedFields: SELECTED_FIELDS, retrieval: { retrievedAt, asOf: null, route: ROUTE,
      query, pages: searchPages,
      cursorComplete: searched.every(part => part.done && !part.capped && !part.omittedCount), cursors: [] },
    exclusions, duplicateProviderIdsCollapsed: duplicates, gaps, connector: GWSCLI_GMAIL_CONNECTOR,
    nameProvenance: GWSCLI_NAME_PROVENANCE };
  return { account, accountEvidence: 'owner-confirmed', retrievedAt, asOf: null,
    coverage: { start: iso(start), end: iso(end), completeness: 'partial',
      basis: 'Official gwscli metadata-only thread reads for the approved Gmail search window' },
    observations: withHistoricalRows(observations, historical), nativeProvenance, originalBytes, inputDigest,
    ...(isDigest(value.seedDigest) ? { gwscliSeedDigest: value.seedDigest } : {}) };
}

const USAGE = 'Usage: contacts:gmail-gwscli --account <approved@gmail.com> --start <YYYY-MM-DD> --end <YYYY-MM-DD exclusive> ' +
  '--max-calls <n> --max-minutes <n> --output <empty or resumed private folder> [--sheet <saved Sheet workbook>] ' +
  '[--saved-gmail <saved Gmail copy>]... [--seed-from <earlier private folder>] [--gwscli <absolute gwscli.exe>]';
export function main() {
  return runCLI(() => {
    const { flags, lists } = flagPairs(process.argv.slice(2), ['--account', '--start', '--end', '--max-calls', '--max-minutes',
      '--output', '--sheet', '--saved-gmail', '--seed-from', '--gwscli'],
    { invalid: USAGE, code: 'invalid_arguments', repeatable: ['--saved-gmail'] });
    for (const flag of ['--account', '--start', '--end', '--max-calls', '--max-minutes', '--output'])
      requireValue(flags.has(flag), USAGE, 'invalid_arguments');
    const executable = flags.get('--gwscli');
    requireValue(executable === undefined || path.isAbsolute(executable), 'Give the absolute path to gwscli.', 'invalid_arguments');
    const result = retrieveGmailMetadata({ account: flags.get('--account'), start: flags.get('--start'), end: flags.get('--end'),
      maxCalls: Number(flags.get('--max-calls')), maxMinutes: Number(flags.get('--max-minutes')), output: flags.get('--output'),
      sheet: flags.get('--sheet'), savedGmail: lists.get('--saved-gmail'), seedFrom: flags.get('--seed-from'), executable });
    process.stdout.write(`${result.status}: ${result.threads} threads found, ${result.calls} calls` +
      `${result.stopped ? ` (${result.stopped})` : ''}. Saved ${result.file}\n${result.gaps.map(gap => `- ${gap}\n`).join('')}`);
    for (const row of result.queries) process.stdout.write(`${row.type} searches: ${row.finished}/${row.searches} finished, ` +
      `${row.pages} pages, ${row.found} threads found, ${row.planned} newest people threads, ${row.read} read or already saved` +
      `${row.searchFailed ? ` (${row.searchFailed} failed)` : ''}\n`);
    const progress = result.progress;
    process.stdout.write(`contacts covered: ${progress.contactsCovered} of ${progress.contacts} Sheet addresses` +
      `${progress.contactsNotFound === null ? '' : `, ${progress.contactsNotFound} not found in the window`}` +
      `${result.unsearchableAddresses ? `, ${result.unsearchableAddresses} unsearchable` : ''}; ` +
      `${progress.otherPeople} other people from sent mail\n` +
      `full people plan: ${progress.peopleThreads} reads (one per people thread found) -> ${progress.planned} newest threads, ` +
      `${progress.read} read, ${progress.alreadySaved} already saved, ${progress.remaining} left; ` +
      `reads saved: ${progress.readsSavedVsPeoplePlan} vs the people plan, ${progress.readsSavedVsOldPlan} vs reading every thread found\n` +
      `further runs at ${progress.callsPerRun} calls each: at least ${progress.minimumRuns}` +
      `${progress.searching ? ` (${progress.searching} of ${progress.searches} people searches unfinished)` : ''}` +
      `${progress.beyondFolderLimit ? ` (beyond this folder's ${MAX_CALLS}-call limit)` : ''}\n`);
    return result.exitCode;
  }, error => {
    process.stderr.write(`Gmail retrieval failed [${error.code || 'unexpected_error'}]: ${error.message}\n`);
    return 1;
  });
}
if (require.main === module) main();

export { retrieveGmailMetadata, readGwscliGmailMetadata };
