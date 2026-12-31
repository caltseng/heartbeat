import fs from 'node:fs';
import path from 'node:path';
import { CollectionError, decodeJSON, hash, isDigest, object, readPrivateFile, requireValue } from '../core/lib.ts';
import { GWSCLI_GMAIL_CONNECTOR, GWSCLI_GMAIL_MANIFEST, MAX_GWSCLI_GMAIL_RUNS } from './gmail-gwscli.ts';
import { emailKey } from '../core/identity.ts';
import { gmailMessageKey, hasConfirmedGmailAccount } from '../core/gmail-evidence.ts';
import { GMAIL_TAKEOUT_CONNECTOR, gmailAddressNames, historicalGmailRows, humanName, knownGmailAttribution, mergeTakeoutGmailCopies, mergeTakeoutGmailRows,
  readGmailMetadata,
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

const UNCONFIRMED_COVERAGE: GmailSource['coverage'] = { start: null, end: null, completeness: 'unknown',
  basis: 'Gmail account not confirmed by the owner' };

function withoutUnconfirmedActivity(source: GmailSource): GmailSource {
  return hasConfirmedGmailAccount(source) ? source :
    { ...source, account: null, retrievedAt: null, asOf: null, coverage: UNCONFIRMED_COVERAGE, observations: [],
      ...(source.nativeProvenance ? { nativeProvenance: { ...source.nativeProvenance, duplicateProviderIdsCollapsed: 0 } } : {}) };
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

// A date the attribution guard set aside on a duplicate, across copies or within one file, was still read, so it
// remains coverage, not activity.
function gmailCoverageSummary(source: GmailSource & { snapshots?: readonly GmailSource[] }): GmailCoverageSummary {
  const summary = summarizeCoverage(withoutUnconfirmedActivity(source));
  const latest = [summary.latestActivity, ...[source, ...(source.snapshots ?? [])].flatMap(snapshot => [snapshot,
    { ...snapshot, observations: historicalGmailRows(snapshot) }])
    .map(snapshot => summarizeCoverage(withoutUnconfirmedActivity(snapshot)).latestActivity)]
    .reduce((max, at) => at !== null && (max === null || at > max) ? at : max, null);
  return { ...summary, latestActivity: latest };
}

function summarizeCoverage(source: GmailSource): GmailCoverageSummary {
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

function mergeLegacyNativeGmailRows(older: GmailRow, row: GmailRow): GmailRow {
  const keepNames = !row.headerNames?.length && !!older.headerNames?.length;
  return { ...row, timestamp: row.timestamp ?? older.timestamp,
    ...(row.bcc || older.bcc ? { bcc: [...new Set([...(older.bcc ?? []), ...(row.bcc ?? [])])] } : {}),
    ...(row.internalDate !== undefined || older.internalDate !== undefined ? { internalDate: row.internalDate ?? older.internalDate } : {}),
    direction: row.direction === 'unknown' ? older.direction : row.direction,
    ...(keepNames ? { headerNames: older.headerNames, ...(row.headerNameSource ?? older.headerNameSource ?
      { headerNameSource: row.headerNameSource ?? older.headerNameSource } : {}),
    ...(!row.nativeHeaders && older.nativeHeaders ? { nativeHeaders: older.nativeHeaders } : {}) } : {}) };
}

function mergeSnapshotRows(sources: readonly GmailSource[], mergeNative = mergeNativeGmailRows,
  mergeTakeout = mergeTakeoutGmailCopies) {
  const rows = new Map<string, GmailRow>();
  const takeout = new Map<string, GmailRow>();
  let duplicatesRemoved = 0;
  for (const source of sources) {
    const fromTakeout = source.nativeProvenance?.connector === GMAIL_TAKEOUT_CONNECTOR;
    const copies = fromTakeout ? takeout : rows;
    for (const row of source.observations) {
      const key = gmailMessageKey(row), older = copies.get(key);
      if (!older) { copies.set(key, row); continue; }
      duplicatesRemoved++;
      copies.set(key, fromTakeout ? mergeTakeout(older, row) : mergeNative(older, row));
    }
  }
  // Takeout fills gaps without replacing established Gmail evidence when both copies have it.
  for (const [key, row] of takeout) {
    const saved = rows.get(key);
    if (saved) duplicatesRemoved++;
    rows.set(key, saved ? mergeTakeout(row, saved) : row);
  }
  return { observations: [...rows.values()], duplicatesRemoved };
}

const snapshotDigest = (sources: readonly GmailSource[]) =>
  sources.length === 1 ? sources[0].inputDigest : hash(JSON.stringify(['gmail-snapshots-v1', ...sources.map(source => source.inputDigest)]));

// Newer confirmed copies update messages by stable identity; missing messages are kept.
function mergeGmailSources(inputs: readonly GmailSource[]): GmailSource & { snapshots: GmailSource[]; duplicatesRemoved: number } {
  const unique = new Map<string, GmailSource>();
  for (const source of inputs) if (!unique.has(source.inputDigest)) unique.set(source.inputDigest, source);
  requireGwscliPredecessors(unique);
  const snapshots = [...unique.values()].sort((a, b) => (a.retrievedAt ?? '') < (b.retrievedAt ?? '') ? -1 :
    (a.retrievedAt ?? '') > (b.retrievedAt ?? '') ? 1 : a.inputDigest < b.inputDigest ? -1 : 1);
  // Filter before deduplication: even matching provider IDs do not authorize enrichment across this boundary.
  const confirmed = snapshots.filter(hasConfirmedGmailAccount);
  const inputDigest = snapshotDigest(snapshots);
  if (confirmed.length === 1) return { ...confirmed[0], inputDigest, snapshots, duplicatesRemoved: 0 };
  const accounts = new Set(confirmed.map(source => source.account));
  requireValue(accounts.size <= 1, 'Saved Gmail copies are from different accounts; merge only one mailbox.', 'gmail_account_mismatch');
  const { observations, duplicatesRemoved } = mergeSnapshotRows(confirmed,
    (older, newer) => ({ ...mergeNativeGmailRows(older, newer), ...knownGmailAttribution(older, newer) }), mergeTakeoutGmailRows);
  const newest = confirmed.at(-1);
  const account = [...accounts][0] ?? null;
  const known = (values: (string | null)[]) => values.every(value => value !== null) ? values as string[] : null;
  const starts = known(confirmed.map(source => source.coverage.start)), ends = known(confirmed.map(source => source.coverage.end));
  const asOfs = confirmed.map(source => source.asOf ?? null).filter((value): value is string => value !== null).sort();
  const completeness = new Set(confirmed.map(source => source.coverage.completeness));
  const [shared] = completeness;
  const natives = confirmed.filter(source => source.nativeProvenance);
  const selected = new Set(observations.map(row => row.providerMessageId).filter(Boolean));
  const nativeProvenance = natives.length ? { ...natives.at(-1).nativeProvenance,
    exclusions: [...new Map(natives.flatMap(source => source.nativeProvenance.exclusions)
      .filter(exclusion => !selected.has(exclusion.messageId)).map(exclusion => [exclusion.messageId, exclusion])).values()],
    duplicateProviderIdsCollapsed: natives.reduce((sum, source) => sum + source.nativeProvenance.duplicateProviderIdsCollapsed, 0),
    gaps: [...new Set(natives.flatMap(source => source.nativeProvenance.gaps))] } : undefined;
  return {
    account, accountEvidence: account !== null ? 'owner-confirmed' : snapshots.at(-1).accountEvidence,
    retrievedAt: newest?.retrievedAt ?? null, asOf: asOfs.at(-1) ?? null,
    coverage: confirmed.length === 0 ? UNCONFIRMED_COVERAGE :
      { start: starts ? starts.sort()[0] : null, end: ends ? ends.sort().at(-1) : null,
        completeness: completeness.size === 1 && (shared !== 'complete' || windowsTouch(confirmed)) ? shared : 'partial',
        basis: [...new Set(confirmed.map(source => source.coverage.basis))].join('; ') },
    observations, ...(nativeProvenance ? { nativeProvenance } : {}),
    inputDigest,
    snapshots, duplicatesRemoved };
}

// The Gmail summary a previous build saved: its contact-import.json, or the gmail-coverage.json the refresh publishes.
function readPreviousGmailCoverage(file: string, originals: readonly GmailSource[] = []): GmailCoverageSummary {
  const manifest = decodeJSON(readPrivateFile(file, 64 * 1024 * 1024, 'Choose the previous build\'s bounded contact-import.json.'),
    'Previous build manifest') as { kind?: unknown; merged?: unknown; gmail?: { inputDigest?: unknown;
      coverageComparison?: { merged?: unknown; snapshots?: { inputDigest?: unknown }[] } } } | null;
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
  const floor = merged as unknown as GmailCoverageSummary;
  const published = manifest?.kind === GMAIL_COVERAGE_KIND;
  const copies = manifest?.gmail?.coverageComparison?.snapshots;
  if (published || !Array.isArray(copies) || !copies.length) return floor;
  const byDigest = new Map(originals.map(source => [source.inputDigest, source]));
  const verified: GmailSource[] = [];
  for (const copy of copies) {
    const digest = copy?.inputDigest;
    if (!isDigest(digest)) return floor;
    const source = byDigest.get(digest);
    if (!source) return floor;
    verified.push(source);
    byDigest.delete(digest);
  }
  if (verified.every(hasConfirmedGmailAccount) || snapshotDigest(verified) !== manifest.gmail.inputDigest) return floor;
  if (!matchesHistoricalCoverage(verified, floor)) return floor;
  return gmailCoverageSummary(verified.length === 1 ? verified[0] : mergeGmailSources(verified));
}

// Replay both pre-confirmation projections; replayed rows never enter the activity projection.
function matchesHistoricalCoverage(sources: readonly GmailSource[], floor: GmailCoverageSummary): boolean {
  const matches = (source: GmailSource) => Object.entries(summarizeCoverage(source))
    .every(([key, value]) => !(key in floor) || floor[key as keyof GmailCoverageSummary] === value);
  sources = sources.map(source => ({ ...source, observations: historicalGmailRows(source) }));
  if (sources.length === 1) return matches(sources[0]);
  if (matches({ ...sources[0], observations: mergeSnapshotRows(sources, mergeLegacyNativeGmailRows).observations })) return true;
  try {
    return matches({ ...sources[0], observations: mergeSnapshotRows(sources).observations });
  } catch (error) {
    if (error instanceof CollectionError && error.code === 'snapshot_conflict') return false;
    throw error;
  }
}

function previousGmailFloors(previousFile: string | undefined, publishedFiles: readonly string[],
  originals: readonly GmailSource[] | undefined) {
  const previous = previousFile === undefined ? null : readPreviousGmailCoverage(path.resolve(previousFile), originals);
  const published = publishedFiles.map(file => readPreviousGmailCoverage(file));
  return { previous: previous ?? published.shift() ?? null, published };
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
    `${most(summary => summary.namedAddresses)}. Keep the earlier Gmail copies. To migrate a legacy floor, pass the prior ` +
    `build's contact-import.json with --gmail-previous and all its original Gmail inputs; otherwise use --gmail-remove only for intended losses.`);
}

// Compares every saved copy and the previous build with the merge.
function gmailCoverageComparison(merged: GmailSource & { snapshots?: GmailSource[] }, files: readonly string[],
  previous: GmailCoverageSummary | null, removals: readonly GmailRemoval[],
  { sources = merged.snapshots ?? [merged], published = [] }: {
    sources?: readonly GmailSource[]; published?: readonly GmailCoverageSummary[];
  } = {}) {
  const snapshots = sources.map((source, index) => ({ file: files[index], inputDigest: source.inputDigest,
    retrievedAt: source.retrievedAt ?? null, asOf: source.asOf ?? null, ...gmailCoverageSummary(source) }));
  const result = gmailCoverageSummary(merged);
  requireNoGmailLoss(result, [...snapshots, ...(previous ? [previous] : []), ...published], removals);
  const confirmed = sources.filter(hasConfirmedGmailAccount);
  const withoutTakeout = confirmed.filter(source => source.nativeProvenance?.connector !== GMAIL_TAKEOUT_CONNECTOR);
  const baseline = withoutTakeout.length === confirmed.length ? previous : withoutTakeout.length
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
function requireGmailKept(previous: GmailCoverageSummary | null, removals: readonly GmailRemoval[],
  published: readonly GmailCoverageSummary[] = []) {
  requireNoGmailLoss(NO_GMAIL, [...(previous ? [previous] : []), ...published], removals);
}

function requirePublishedGmailKept(candidate: string | undefined, floors: readonly string[],
  removals: readonly GmailRemoval[] = []) {
  if (!floors.length) return;
  requireGmailCoverageFloors(candidate === undefined ? null : readPreviousGmailCoverage(candidate), floors, removals);
}

function requireGmailCoverageFloors(current: GmailCoverageSummary | null, floors: readonly string[],
  removals: readonly GmailRemoval[] = []) {
  requireNoGmailLoss(current, floors.map(file => readPreviousGmailCoverage(file)), removals);
}

const gmailCoverageFile = (merged: GmailCoverageSummary) => ({ schemaVersion: 2, kind: GMAIL_COVERAGE_KIND, merged });

function readGmailSnapshots(inputs: readonly string[], dataClass: string) {
  const files = gmailSnapshotFiles(inputs), byDigest = new Map<string, { source: GmailSource; file: string }>();
  for (const file of files) {
    const source = readGmailMetadata(file, dataClass);
    if (!byDigest.has(source.inputDigest)) byDigest.set(source.inputDigest, { source, file });
  }
  const read = [...byDigest.values()];
  if (read.length === 1) {
    requireGwscliPredecessors(new Map([[read[0].source.inputDigest, read[0].source]]));
    return { gmail: withoutUnconfirmedActivity(read[0].source), originals: [read[0].source], files: [read[0].file] };
  }
  const merged = mergeGmailSources(read.map(item => item.source));
  return { gmail: merged, originals: merged.snapshots, files: merged.snapshots.map(source => byDigest.get(source.inputDigest).file) };
}

export { gmailSnapshotFiles, gmailCoverageSummary, mergeGmailSources, previousGmailFloors, parseGmailRemoval,
  gmailCoverageComparison, requireGmailKept, requireGmailCoverageFloors, requirePublishedGmailKept,
  gmailCoverageFile, readGmailSnapshots, GMAIL_COVERAGE_FILE };
export type { GmailRemoval };
