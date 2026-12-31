import fs from 'node:fs';
import path from 'node:path';
import { CollectionError, decodeJSON, hash, object, readPrivateFile, requireValue } from '../core/lib.ts';
import { GWSCLI_GMAIL_CONNECTOR, GWSCLI_GMAIL_MANIFEST, MAX_GWSCLI_GMAIL_RUNS } from './gmail-gwscli.ts';
import { emailKey } from '../core/identity.ts';
import { GMAIL_TAKEOUT_CONNECTOR, gmailAddressNames, humanName, knownGmailAttribution, mergeTakeoutGmailRows, readGmailMetadata,
  type GmailRow, type GmailSource } from './gmail-metadata.ts';

// What one saved Gmail copy, or their merge, holds. Threads are unknown (null) when no row has a provider thread ID.
interface GmailCoverageSummary { threads: number | null; messages: number; namedAddresses: number; latestActivity: string | null;
  participantAddresses?: number; datedMessages?: number }
const GMAIL_REMOVALS = ['threads', 'names', 'latest-date'] as const;
type GmailRemoval = typeof GMAIL_REMOVALS[number];
const MAX_SNAPSHOTS = 50;
// Counts and the latest date only, published beside the dashboard so the next refresh can't fall below them.
const GMAIL_COVERAGE_FILE = 'gmail-coverage.json';
const GMAIL_COVERAGE_KIND = 'heartbeat-gmail-coverage';

// A directory stands for every saved copy in it: its top-level JSON files and each run folder's gwscli manifest.
function gmailSnapshotFiles(inputs: readonly string[]): string[] {
  const files: string[] = [];
  for (const input of inputs) {
    const resolved = path.resolve(input);
    const entry = fs.lstatSync(resolved, { throwIfNoEntry: false });
    if (!entry?.isDirectory()) { files.push(resolved); continue; }
    requireValue(!entry.isSymbolicLink() && fs.realpathSync(resolved) === resolved,
      'A Gmail snapshot directory must not be redirected.', 'gmail_snapshot_invalid');
    const found: string[] = [];
    for (const item of fs.readdirSync(resolved, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const file = path.join(resolved, item.name);
      if (item.isFile() && /\.json$/i.test(item.name)) found.push(file);
      else if (item.isDirectory() && fs.existsSync(path.join(file, GWSCLI_GMAIL_MANIFEST))) found.push(path.join(file, GWSCLI_GMAIL_MANIFEST));
    }
    requireValue(found.length > 0, 'A Gmail snapshot directory holds no saved Gmail copies.', 'gmail_snapshot_invalid');
    files.push(...found);
  }
  const unique = [...new Set(files)];
  const runs = unique.filter(file => path.basename(file) === GWSCLI_GMAIL_MANIFEST).length;
  requireValue(unique.length - runs <= MAX_SNAPSHOTS && runs <= MAX_GWSCLI_GMAIL_RUNS,
    `Choose at most ${MAX_SNAPSHOTS} Gmail copies and ${MAX_GWSCLI_GMAIL_RUNS} gwscli run folders.`, 'gmail_snapshot_invalid');
  return unique;
}

function gmailMessageKey(row: GmailRow) {
  return row.providerMessageId !== undefined ? `id:${row.providerMessageId}` :
    `row:${JSON.stringify([row.timestamp, row.direction, row.from, row.to, row.cc, row.bcc ?? []])}`;
}

// The same message in two saved Gmail copies. Facts known in both (thread, time, direction, sender) must agree; a
// sparser copy never erases what the other knows. Only usable newer names replace older names for the same address.
function mergeNativeGmailRows(older: GmailRow, newer: GmailRow): GmailRow {
  const conflicts: string[] = [];
  if (older.providerThreadId !== undefined && newer.providerThreadId !== undefined &&
    older.providerThreadId !== newer.providerThreadId) conflicts.push('thread');
  if (older.timestamp !== null && newer.timestamp !== null && Date.parse(older.timestamp) !== Date.parse(newer.timestamp) ||
    older.internalDate != null && newer.internalDate != null && older.internalDate !== newer.internalDate) conflicts.push('date');
  if (older.direction !== 'unknown' && newer.direction !== 'unknown' && older.direction !== newer.direction) conflicts.push('direction');
  if (older.from !== null && newer.from !== null && older.from.toLowerCase() !== newer.from.toLowerCase()) conflicts.push('sender');
  requireValue(!conflicts.length, `Saved Gmail copies disagree on the ${conflicts.join(', ')} of the same message; ` +
    'check which copy is wrong before merging them.', 'snapshot_conflict');
  const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
  const headers = new Map([...(older.nativeHeaders ?? []), ...(newer.nativeHeaders ?? [])]
    .map(header => [`${header.name.toLowerCase()}\0${header.value}`, header]));
  const newerNamedAddresses = new Set<string | null>();
  for (const { address, name } of newer.headerNames ?? []) {
    const key = emailKey(address);
    if (key !== null && humanName(name, key) !== null) newerNamedAddresses.add(key);
  }
  const headerNames = [...(older.headerNames ?? []).filter(({ address }) => !newerNamedAddresses.has(emailKey(address))),
    ...(newer.headerNames ?? [])];
  return { ...older, ...newer, timestamp: newer.timestamp ?? older.timestamp,
    direction: newer.direction === 'unknown' ? older.direction : newer.direction,
    from: newer.from ?? older.from, to: union(older.to, newer.to), cc: union(older.cc, newer.cc),
    ...(older.bcc || newer.bcc ? { bcc: union(older.bcc, newer.bcc) } : {}),
    ...(older.providerThreadId ?? newer.providerThreadId ? { providerThreadId: older.providerThreadId ?? newer.providerThreadId } : {}),
    ...(older.internalDate !== undefined || newer.internalDate !== undefined ? { internalDate: newer.internalDate ?? older.internalDate } : {}),
    ...(older.providerHistoryId !== undefined || newer.providerHistoryId !== undefined ?
      { providerHistoryId: newer.providerHistoryId ?? older.providerHistoryId } : {}),
    ...(older.labelIds || newer.labelIds ? { labelIds: union(older.labelIds, newer.labelIds) } : {}),
    ...(older.directionEvidence || newer.directionEvidence ?
      { directionEvidence: union(older.directionEvidence, newer.directionEvidence) } : {}),
    ...(older.nativeHeaders || newer.nativeHeaders ? { nativeHeaders: [...headers.values()] } : {}),
    ...(headerNames.length ? { headerNames } : {}) };
}

function gmailCoverageSummary(source: GmailSource): GmailCoverageSummary {
  const threads = new Set<string>(), participants = new Set<string>();
  let datedMessages = 0, legacyThreads = 0, latest: string | null = null;
  for (const row of source.observations) {
    if (row.providerThreadId !== undefined) threads.add(row.providerThreadId);
    else if (row.providerMessageId === undefined) legacyThreads++;
    for (const value of [row.from, ...row.to, ...row.cc, ...row.bcc ?? []]) {
      const address = value === null ? null : emailKey(value);
      if (address !== null) participants.add(address);
    }
    if (row.timestamp !== null) datedMessages++;
    const at = row.timestamp ?? (row.internalDate ? new Date(Number(row.internalDate)).toISOString() : null);
    if (at !== null && (latest === null || at > latest)) latest = at;
  }
  return { threads: threads.size ? threads.size + legacyThreads : null, messages: source.observations.length,
    namedAddresses: gmailAddressNames(source, null).size,
    latestActivity: latest, participantAddresses: participants.size, datedMessages };
}

// Complete copies stay complete together only when their windows overlap or touch; a gap between them was never read.
function windowsTouch(sources: readonly GmailSource[]) {
  const windows = sources.map(source => [Date.parse(source.coverage.start ?? ''), Date.parse(source.coverage.end ?? '')]);
  if (windows.some(([start, end]) => Number.isNaN(start) || Number.isNaN(end))) return false;
  let reach = -Infinity;
  for (const [start, end] of windows.sort(([a], [b]) => a - b)) {
    if (reach !== -Infinity && start > reach + 1) return false;
    reach = Math.max(reach, end);
  }
  return true;
}

function requireGwscliPredecessors(sources: ReadonlyMap<string, GmailSource>) {
  for (const source of sources.values()) {
    if (source.gwscliSeedDigest === undefined) continue;
    const seed = sources.get(source.gwscliSeedDigest);
    requireValue(seed?.nativeProvenance?.connector === GWSCLI_GMAIL_CONNECTOR && seed.account === source.account &&
      seed.coverage.start === source.coverage.start && seed.coverage.end === source.coverage.end,
    'An earlier Gmail run is missing or changed; include every run folder in the Gmail merge.', 'snapshot_conflict');
  }
}

// Merges saved copies by stable message identity. Newer copies (by retrieval time) add and update messages and names; a
// message missing from a partial newer copy is kept; repeated copies and messages are removed, keeping what each copy
// knows about a message and stopping when copies disagree on its thread, date, direction or sender.
function mergeGmailSources(inputs: readonly GmailSource[]): GmailSource & { snapshots: GmailSource[]; duplicatesRemoved: number } {
  const unique = new Map<string, GmailSource>();
  for (const source of inputs) if (!unique.has(source.inputDigest)) unique.set(source.inputDigest, source);
  requireGwscliPredecessors(unique);
  const snapshots = [...unique.values()].sort((a, b) => (a.retrievedAt ?? '') < (b.retrievedAt ?? '') ? -1 :
    (a.retrievedAt ?? '') > (b.retrievedAt ?? '') ? 1 : a.inputDigest < b.inputDigest ? -1 : 1);
  const accounts = new Set(snapshots.map(source => source.account).filter(account => account !== null));
  requireValue(accounts.size <= 1, 'Saved Gmail copies are from different accounts; merge only one mailbox.', 'gmail_account_mismatch');
  const rows = new Map<string, GmailRow>();
  const takeout = new Map<string, GmailRow>();
  let duplicatesRemoved = 0;
  for (const source of snapshots) {
    const fromTakeout = source.nativeProvenance?.connector === GMAIL_TAKEOUT_CONNECTOR;
    const copies = fromTakeout ? takeout : rows;
    for (const row of source.observations) {
      const key = gmailMessageKey(row), older = copies.get(key);
      if (!older) { copies.set(key, row); continue; }
      duplicatesRemoved++;
      copies.set(key, fromTakeout ? mergeTakeoutGmailRows(older, row) :
        { ...mergeNativeGmailRows(older, row), ...knownGmailAttribution(older, row) });
    }
  }
  // Takeout fills gaps without replacing established Gmail evidence when both copies have it.
  for (const [key, row] of takeout) {
    const saved = rows.get(key);
    if (saved) duplicatesRemoved++;
    rows.set(key, saved ? mergeTakeoutGmailRows(row, saved) : row);
  }
  const newest = snapshots.at(-1);
  const account = [...accounts][0] ?? null;
  const known = (values: (string | null)[]) => values.every(value => value !== null) ? values as string[] : null;
  const starts = known(snapshots.map(source => source.coverage.start)), ends = known(snapshots.map(source => source.coverage.end));
  const asOfs = snapshots.map(source => source.asOf ?? null).filter((value): value is string => value !== null).sort();
  const completeness = new Set(snapshots.map(source => source.coverage.completeness));
  const [shared] = completeness;
  const natives = snapshots.filter(source => source.nativeProvenance);
  const observations = [...rows.values()];
  const selected = new Set(observations.map(row => row.providerMessageId).filter(Boolean));
  const nativeProvenance = natives.length ? { ...natives.at(-1).nativeProvenance,
    exclusions: [...new Map(natives.flatMap(source => source.nativeProvenance.exclusions)
      .filter(exclusion => !selected.has(exclusion.messageId)).map(exclusion => [exclusion.messageId, exclusion])).values()],
    duplicateProviderIdsCollapsed: natives.reduce((sum, source) => sum + source.nativeProvenance.duplicateProviderIdsCollapsed, 0),
    gaps: [...new Set(natives.flatMap(source => source.nativeProvenance.gaps))] } : undefined;
  return {
    account, accountEvidence: account !== null ? 'owner-confirmed' : newest.accountEvidence,
    retrievedAt: newest.retrievedAt ?? null, asOf: asOfs.at(-1) ?? null,
    coverage: { start: starts ? starts.sort()[0] : null, end: ends ? ends.sort().at(-1) : null,
      completeness: completeness.size === 1 && (shared !== 'complete' || windowsTouch(snapshots)) ? shared : 'partial',
      basis: [...new Set(snapshots.map(source => source.coverage.basis))].join('; ') },
    observations, ...(nativeProvenance ? { nativeProvenance } : {}),
    inputDigest: hash(JSON.stringify(['gmail-snapshots-v1', ...snapshots.map(source => source.inputDigest)])),
    snapshots, duplicatesRemoved };
}

// The Gmail summary a previous build saved: its contact-import.json, or the gmail-coverage.json the refresh publishes.
function readPreviousGmailCoverage(file: string): GmailCoverageSummary {
  const manifest = decodeJSON(readPrivateFile(file, 64 * 1024 * 1024, 'Choose the previous build\'s bounded contact-import.json.'),
    'Previous build manifest') as { kind?: unknown; merged?: unknown; gmail?: { coverageComparison?: { merged?: unknown } } } | null;
  const merged = manifest?.kind === GMAIL_COVERAGE_KIND ? manifest.merged : manifest?.gmail?.coverageComparison?.merged;
  requireValue(merged !== undefined, 'The previous build has no Gmail coverage summary; pass its Gmail file as another --gmail instead.',
    'gmail_previous_invalid');
  object(merged, ['threads', 'messages', 'namedAddresses', 'latestActivity', 'participantAddresses', 'datedMessages'],
    'Previous Gmail coverage');
  const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
  requireValue((merged.threads === null || count(merged.threads)) && count(merged.messages) && count(merged.namedAddresses) &&
    (merged.participantAddresses === undefined || count(merged.participantAddresses)) &&
    (merged.datedMessages === undefined || count(merged.datedMessages)) &&
    (merged.latestActivity === null || typeof merged.latestActivity === 'string' && !Number.isNaN(Date.parse(merged.latestActivity))),
  'Invalid previous Gmail coverage summary.', 'gmail_previous_invalid');
  return merged as unknown as GmailCoverageSummary;
}

function parseGmailRemoval(value: string): GmailRemoval {
  requireValue((GMAIL_REMOVALS as readonly string[]).includes(value), `Remove Gmail data only as one of ${GMAIL_REMOVALS.join(', ')}.`);
  return value as GmailRemoval;
}

const NO_GMAIL: GmailCoverageSummary = { threads: 0, messages: 0, namedAddresses: 0, latestActivity: null,
  participantAddresses: 0, datedMessages: 0 };

// Fewer threads or names, or an earlier latest date, than any reference stops the build unless the owner removed that data.
function requireNoGmailLoss(current: GmailCoverageSummary | null, references: readonly GmailCoverageSummary[],
  removals: readonly GmailRemoval[]) {
  const result = current ?? NO_GMAIL;
  const lost = new Set<GmailRemoval>();
  for (const reference of references) {
    if (reference.threads !== null && (result.threads ?? 0) < reference.threads) lost.add('threads');
    if (result.namedAddresses < reference.namedAddresses) lost.add('names');
    if (reference.latestActivity !== null && (result.latestActivity === null || result.latestActivity < reference.latestActivity))
      lost.add('latest-date');
  }
  const unexplained = [...lost].filter(measure => !removals.includes(measure));
  if (!unexplained.length) return;
  const most = (pick: (summary: GmailCoverageSummary) => number | null) => Math.max(0, ...references.map(pick).filter(Number.isFinite));
  throw new CollectionError('gmail_coverage_dropped', `Gmail coverage dropped (${unexplained.join(', ')}): merged ${result.threads ?? 'unknown'} ` +
    `threads and ${result.namedAddresses} named addresses versus up to ${most(summary => summary.threads)} and ` +
    `${most(summary => summary.namedAddresses)}. Keep the earlier saved Gmail copies, or remove data only with --gmail-remove.`);
}

// Compares every saved copy and the previous build with the merge.
function gmailCoverageComparison(merged: GmailSource & { snapshots?: GmailSource[] }, files: readonly string[],
  previous: GmailCoverageSummary | null, removals: readonly GmailRemoval[]) {
  const sources = merged.snapshots ?? [merged];
  const snapshots = sources.map((source, index) => ({ file: files[index], inputDigest: source.inputDigest,
    retrievedAt: source.retrievedAt ?? null, ...gmailCoverageSummary(source) }));
  const result = gmailCoverageSummary(merged);
  requireNoGmailLoss(result, [...snapshots, ...(previous ? [previous] : [])], removals);
  const withoutTakeout = sources.filter(source => source.nativeProvenance?.connector !== GMAIL_TAKEOUT_CONNECTOR);
  const baseline = withoutTakeout.length === sources.length ? previous : withoutTakeout.length
    ? gmailCoverageSummary(withoutTakeout.length === 1 ? withoutTakeout[0] : mergeGmailSources(withoutTakeout)) : previous ?? NO_GMAIL;
  const gain = (now: number | undefined, before: number | undefined) =>
    now === undefined || before === undefined ? null : Math.max(0, now - before);
  const gained = baseline ? { namedAddresses: gain(result.namedAddresses, baseline.namedAddresses),
    participantAddresses: gain(result.participantAddresses, baseline.participantAddresses),
    datedMessages: gain(result.datedMessages, baseline.datedMessages) } : null;
  return { snapshots, merged: result, previous, removed: [...new Set(removals)],
    gained, duplicatesRemoved: 'duplicatesRemoved' in merged ? merged.duplicatesRemoved as number : 0, status: 'passed' };
}

// A build without Gmail must not silently drop Gmail a previous build showed.
function requireGmailKept(previous: GmailCoverageSummary | null, removals: readonly GmailRemoval[]) {
  if (previous) requireNoGmailLoss(NO_GMAIL, [previous], removals);
}

const gmailCoverageFile = (merged: GmailCoverageSummary) => ({ schemaVersion: 1, kind: GMAIL_COVERAGE_KIND, merged });

function readGmailSnapshots(inputs: readonly string[], dataClass: string) {
  const files = gmailSnapshotFiles(inputs), byDigest = new Map<string, { source: GmailSource; file: string }>();
  for (const file of files) {
    const source = readGmailMetadata(file, dataClass);
    if (!byDigest.has(source.inputDigest)) byDigest.set(source.inputDigest, { source, file });
  }
  const read = [...byDigest.values()];
  if (read.length === 1) {
    requireGwscliPredecessors(new Map([[read[0].source.inputDigest, read[0].source]]));
    return { gmail: read[0].source, files: [read[0].file] };
  }
  const merged = mergeGmailSources(read.map(item => item.source));
  return { gmail: merged, files: merged.snapshots.map(source => byDigest.get(source.inputDigest).file) };
}

export { gmailSnapshotFiles, gmailMessageKey, gmailCoverageSummary, mergeGmailSources, readPreviousGmailCoverage, parseGmailRemoval,
  gmailCoverageComparison, requireGmailKept, requireNoGmailLoss, gmailCoverageFile, readGmailSnapshots, GMAIL_COVERAGE_FILE };
export type { GmailRemoval };
