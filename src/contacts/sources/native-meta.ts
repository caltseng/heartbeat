import { comparableName, displayNaming } from '../core/identity.ts';
import { hashJSON, instant, isDigest, isText } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { publishInteractionImport, type ImportReceipt } from '../store/import-store.ts';
import { addScope, readInteractionStore, validateRetention,
  type Retention, type StoreLocation, type StoreTransaction } from '../store/interaction-store.ts';
import { groupMeEntry, groupMeFolders } from './groupme-export.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE, GROUPME_PROFILE, metaIdentityName, NATIVE_PROFILES, nativeId, readMetaMessage, readMetaShard,
  shardLocation, type Classification, type Direction, type Member, type MessageMetadata, type NativeProfile, type Shard,
  type ShardLocation } from './native-meta-profiles.ts';
import { META_ZIP_LIMITS, metaCheck, scanMetaZip } from './native-meta-zip.ts';

interface ReviewedMember {
  slot: string;
  name?: string;
  nativeId?: string;
  selfAccountId?: string;
  personId?: string;
}

interface ThreadReview {
  thread: string;
  reviewDigest: string;
  members: readonly ReviewedMember[];
  historicalRecipients?: { from: string; until: string };
}

interface NativeMetaArchive extends StoreLocation {
  profile: NativeProfile;
  accountId: string;
  archive: string;
  archiveDigest: string;
}

export interface NativeMetaImportRequest extends NativeMetaArchive, Retention {
  producerVersion?: string;
  retrievedAt?: string;
  exportedAt?: string;
  observedAt?: string;
  expectedThreads?: number;
  threads?: readonly ThreadReview[];
}

type Ref = { id: string; nativeId: string | null; slot: string | null };
type ResolvedMember = { member: ReviewedMember; ref: Ref; self: boolean };
type RecordLocation = { thread: string; shard: string; row: string; folder?: ShardLocation['folder'] };
type Observation = {
  nativeKey: string | null;
  sourceRevision?: string;
  kind: string;
  classification: Classification;
  direction: Direction;
  occurredAt: string | null;
  sender: Ref | null;
  recipients: Ref[];
  reportedRecipients: Ref[];
} & RecordLocation;
type Thread = { nativeId: string | null; sourceThread: string; folder?: ShardLocation['folder'];
  signature: string; marker: Classification; conflict: boolean };
type Membership = { thread: string; ref: Ref; evidence: string; reviewed?: ResolvedMember;
  range?: ThreadReview['historicalRecipients'] };

const key = (kind: string, ...parts: unknown[]) => `meta-${kind}-${hashJSON(parts)}`;
const limits = (value: string) => value === undefined ? undefined : instant(value, 'Native Meta receipt time');

function reviews(request: NativeMetaImportRequest): Map<string, ThreadReview> {
  const input = request.threads ?? [];
  metaCheck(Array.isArray(input) && input.length <= META_ZIP_LIMITS.entries, 'native_meta_review');
  const result = new Map<string, ThreadReview>();
  for (const review of input as readonly ThreadReview[]) {
    metaCheck(review && isText(review.thread) && review.thread.length <= 512 && !result.has(review.thread) &&
      isDigest(review.reviewDigest) && Array.isArray(review.members) && review.members.length <= 256, 'native_meta_review');
    let historicalRecipients: ThreadReview['historicalRecipients'];
    if (review.historicalRecipients !== undefined) {
      metaCheck(review.historicalRecipients && isText(review.historicalRecipients.from) &&
        isText(review.historicalRecipients.until), 'native_meta_review');
      const { from, until } = review.historicalRecipients;
      historicalRecipients = { from: instant(from, 'Recipient review start'), until: instant(until, 'Recipient review end') };
      metaCheck(historicalRecipients.from < historicalRecipients.until, 'native_meta_review');
    }
    const slots = new Set<string>();
    for (const member of review.members as readonly ReviewedMember[]) {
      metaCheck(member && /^[A-Za-z0-9_-]{1,80}$/.test(member.slot) && !slots.has(member.slot) &&
        (member.nativeId !== undefined || member.name !== undefined) &&
        (member.selfAccountId === undefined || isText(member.selfAccountId)) &&
        (member.personId === undefined || isText(member.personId)), 'native_meta_review');
      metaCheck(member.name === undefined || isText(member.name) && member.name.length <= 256 &&
        !/[\u0000-\u001f\u007f]/.test(member.name), 'native_meta_invalid_identity');
      metaCheck(member.nativeId === undefined || typeof member.nativeId === 'string' && nativeId(member.nativeId) !== null,
        'native_meta_review');
      slots.add(member.slot);
    }
    result.set(review.thread, { ...review, historicalRecipients });
  }
  return result;
}

function resolveMember(member: Member, candidates: readonly ReviewedMember[], nameOnlySlots = false): ReviewedMember | undefined {
  const name = metaIdentityName(member);
  const matches = candidates.filter(review => member.nativeId === null
    ? name !== null && review.name === name && (!nameOnlySlots || review.nativeId === undefined)
    : review.nativeId === member.nativeId &&
      (name === null || review.name === undefined || review.name === name));
  return matches.length === 1 ? matches[0] : undefined;
}

function accountScope(tx: StoreTransaction, request: NativeMetaArchive): string {
  const account = tx.prepare<[string], { platform: string; scope_id: string }>(
    'SELECT platform,scope_id FROM source_accounts WHERE id=?').get(request.accountId);
  metaCheck(account?.platform === NATIVE_PROFILES[request.profile].platform, 'native_meta_account_binding');
  return account.scope_id;
}

function validateArchive(request: NativeMetaArchive) {
  requireSyntheticV2(request?.dataClass);
  metaCheck(Object.hasOwn(NATIVE_PROFILES, request.profile) && isDigest(request.archiveDigest) &&
    isText(request.accountId) && isText(request.archive) && /\.zip$/i.test(request.archive), 'native_meta_request');
}

type ShardVisitor = (name: string, location: ShardLocation, shard: Shard, read: (value: unknown) => MessageMetadata) => void;

// Meta shards carry roster and messages in one file; GroupMe folders are assembled after their files are projected.
async function scanShards(request: NativeMetaArchive, asOf: string | null,
  visit: ShardVisitor): Promise<{ skippedJson: number; mutedThreads?: number; muteUnknown?: boolean }> {
  const { profile } = request;
  if (profile === 'groupme-export-v1') {
    const folders = groupMeFolders(asOf, META_ZIP_LIMITS.records);
    const scan = await scanMetaZip(request, name => groupMeEntry(name) !== undefined, folders.add);
    for (const { name, location, shard } of folders.shards()) visit(name, location, shard, value => value as MessageMetadata);
    return { ...scan, mutedThreads: folders.excluded(), muteUnknown: !folders.selfKnown() };
  }
  return scanMetaZip(request, name => shardLocation(profile, name) !== undefined, (name, value) => {
    const location = shardLocation(profile, name);
    metaCheck(location, 'native_meta_unsupported_shape');
    visit(name, location, readMetaShard(profile, value), raw => readMetaMessage(profile, raw, asOf));
  });
}

export async function previewNativeMetaIdentityProposals(request: NativeMetaArchive) {
  validateArchive(request);
  const people = readInteractionStore(request, tx => {
    accountScope(tx, request);
    const names = new Map<string, string | null>();
    for (const { id, name } of tx.prepare<[], { id: string; name: string | null }>(
      'SELECT id, name FROM people WHERE is_self=0 AND name IS NOT NULL').iterate()) {
      const nameKey = comparableName(name);
      if (nameKey && displayNaming(name) === 'named') names.set(nameKey, names.has(nameKey) ? null : id);
    }
    return names;
  });
  const proposals: { shardKey: string; memberIndex: number; personId: string }[] = [];
  let selected = 0;
  await scanShards(request, null, (name, _location, { roster }) => {
    selected++;
    const keys = roster.map(member => comparableName(metaIdentityName(member)));
    const shardKey = key('shard', name);
    for (const [memberIndex, nameKey] of keys.entries()) {
      const personId = nameKey && keys.indexOf(nameKey) === keys.lastIndexOf(nameKey) && people.get(nameKey);
      if (!personId) continue;
      metaCheck(proposals.length < 1000, 'native_meta_proposal_limit');
      proposals.push({ shardKey, memberIndex, personId });
    }
  });
  metaCheck(selected > 0, 'native_meta_unsupported_layout');
  proposals.sort((a, b) => a.shardKey === b.shardKey ? a.memberIndex - b.memberIndex : a.shardKey < b.shardKey ? -1 : 1);
  return { archiveDigest: request.archiveDigest, accountId: request.accountId, profile: request.profile, proposals };
}

export async function importNativeMeta(request: NativeMetaImportRequest): Promise<{
  id: string; generation: number; replay: boolean; profileStatus: 'candidate'; coverage: 'unknown';
}> {
  validateArchive(request);
  validateRetention(request);
  const profile = NATIVE_PROFILES[request.profile];
  const { accountId, archiveDigest } = request;
  const producer = nativeId(request.producerVersion);
  const retrievedAt = limits(request.retrievedAt), exportedAt = limits(request.exportedAt), observedAt = limits(request.observedAt);
  metaCheck(!retrievedAt || !exportedAt || exportedAt <= retrievedAt, 'native_meta_timestamp');
  metaCheck(request.expectedThreads === undefined || Number.isSafeInteger(request.expectedThreads) && request.expectedThreads >= 0,
    'native_meta_request');
  const reviewByThread = reviews(request);
  readInteractionStore(request, tx => accountScope(tx, request));
  const id = key('import', profile.platform, accountId, request.profile, archiveDigest);
  const scopeId = `${id}-scope`;
  const facebook = request.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE;
  const idDomain = facebook ? FACEBOOK_ACCOUNTS_CENTER_PROFILE : profile.platform;
  const stableRef = (nativeId: string): Ref => ({ id: key('identity', idDomain, accountId, nativeId), nativeId, slot: null });
  const threads = new Map<string, Thread>();
  const threadByPath = new Map<string, Thread>();
  const partsByThread = new Map<string, Set<number>>();
  const folders = new Set<NonNullable<ShardLocation['folder']>>();
  const memberships: Membership[] = [];
  const unresolvedRoster: RecordLocation[] = [];
  const observations: Observation[] = [];
  const shards: NonNullable<ImportReceipt['shards']>[number][] = [];
  const limitations = new Set(['candidate_unverified', 'history_unverified', 'cross_import_equivalence_unverified']);
  let invalidatedReviews = 0, projectedRecipients = 0;
  const scan = await scanShards(request, exportedAt ?? retrievedAt ?? observedAt ?? null, (name, location, shard, read) => {
    const { folder } = location;
    if (folder) folders.add(folder);
    const provenance = key('shard', name);
    const thread = key('thread', id, shard.nativeId === null ? ['local', location.thread] :
      ['native', shard.nativeId, ...(folder ? [folder] : [])]);
    const signature = hashJSON([shard.marker, shard.roster.map(member => JSON.stringify(member)).sort()]);
    const data = threads.get(thread) ?? {
      nativeId: shard.nativeId, sourceThread: location.thread, folder, marker: shard.marker, signature, conflict: false
    };
    const previous = threadByPath.get(location.thread);
    if (previous && previous !== data) previous.conflict = data.conflict = true;
    if (signature !== data.signature || location.thread !== data.sourceThread) data.conflict = true;
    threads.set(thread, data);
    threadByPath.set(location.thread, data);
    const parts = partsByThread.get(location.thread) ?? new Set<number>();
    metaCheck(!parts.has(location.part), 'native_meta_duplicate_shard');
    parts.add(location.part);
    partsByThread.set(location.thread, parts);
    const review = reviewByThread.get(location.thread);
    const candidates = review?.members ?? [];
    const makeMember = (member: ReviewedMember): ResolvedMember => ({
      member, self: member.selfAccountId === accountId,
      ref: member.nativeId === undefined ? { id: key('slot', id, thread, member.slot), nativeId: null, slot: member.slot } :
        stableRef(member.nativeId)
    });
    const roster: ResolvedMember[] = [];
    const nameCounts = new Map<string, number>();
    if (facebook) for (const member of shard.roster) {
      const name = comparableName(metaIdentityName(member));
      if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
    }
    for (const [ordinal, member] of shard.roster.entries()) {
      const name = facebook && member.nativeId === null ? comparableName(metaIdentityName(member)) : null;
      const ambiguousName = facebook && member.nativeId === null && (!name || nameCounts.get(name) !== 1);
      const matched = ambiguousName ? undefined : resolveMember(member, candidates, facebook);
      if (matched) roster.push(makeMember(matched));
      else if (member.nativeId !== null) memberships.push({ thread, ref: stableRef(member.nativeId), evidence: provenance });
      // An unresolved name is evidence at this position, not a reviewed identity slot.
      else unresolvedRoster.push({ thread, shard: provenance, row: `roster:${ordinal}`, folder });
    }
    const self = roster.filter(member => member.self);
    // Accounts Center and GroupMe exports carry native endpoint IDs, so direct evidence requires them.
    const accountsCenter = request.profile !== 'messenger-secure-storage-v1';
    const eligibleFolder = folder === undefined || folder === 'inbox' || folder === 'archived_threads';
    const historical = eligibleFolder && shard.marker === 'direct' && roster.length === 2 && shard.roster.length === 2 &&
      candidates.length === 2 && new Set(roster.map(member => member.ref.id)).size === 2 &&
      self.length === 1 && candidates.filter(member => member.selfAccountId !== undefined).length === 1 &&
      (!accountsCenter || shard.nativeId !== null && roster.every(member => member.ref.nativeId !== null)) &&
      review?.historicalRecipients !== undefined;
    if (review && (roster.length !== shard.roster.length ||
      candidates.some(member => member.selfAccountId !== undefined && member.selfAccountId !== accountId))) invalidatedReviews++;
    if (review) for (const reviewed of roster) memberships.push({ thread, ref: reviewed.ref, reviewed,
      evidence: review.reviewDigest, range: historical ? review.historicalRecipients : undefined });
    metaCheck(observations.length + unresolvedRoster.length + shard.messages.length <= META_ZIP_LIMITS.records &&
      memberships.length <= META_ZIP_LIMITS.records, 'native_meta_record_limit');
    const mappedMembers = roster.map(item => item.member);
    for (const [index, raw] of shard.messages.entries()) {
      const message = read(raw);
      const matched = resolveMember(message.sender, mappedMembers, facebook);
      const reviewedSender = matched ? makeMember(matched) : undefined;
      const sender = reviewedSender?.ref ?? (message.sender.nativeId === null ? null : stableRef(message.sender.nativeId));
      const reportedRecipients = message.recipients.sort().map(stableRef);
      const peer = reviewedSender && roster.find(member => member.ref.id !== reviewedSender.ref.id);
      const range = review?.historicalRecipients;
      const consistentRecipients = reportedRecipients.length === 0 ||
        reportedRecipients.length === 1 && reportedRecipients[0].id === peer?.ref.id;
      const explicitEndpoints = !accountsCenter ||
        (message.sender.nativeId !== null && message.sender.nativeId === reviewedSender?.ref.nativeId &&
          reportedRecipients.length === 1);
      const direct = historical && range && message.occurredAt &&
        message.occurredAt >= range.from && message.occurredAt < range.until && consistentRecipients && explicitEndpoints;
      const direction = direct && reviewedSender ? reviewedSender.self ? 'outgoing' : 'incoming' : 'unknown';
      projectedRecipients += Math.max(reportedRecipients.length, direct && peer ? 1 : 0);
      metaCheck(projectedRecipients <= META_ZIP_LIMITS.records * 2, 'native_meta_record_limit');
      observations.push({ shard: provenance, row: String(index), thread, folder, nativeKey: message.nativeId, kind: message.kind,
        ...(facebook && message.nativeId !== null && { sourceRevision: hashJSON([
          shard.nativeId === null ? ['local', location.thread] : ['native', shard.nativeId],
          shard.marker, message.kind, message.occurredAt, message.sender.nativeId,
          message.sender.nativeId === null ? metaIdentityName(message.sender) : null, message.recipients
        ]) }),
        classification: shard.marker === 'group' ? 'group' : direct ? 'direct' : 'unknown',
        direction, occurredAt: message.occurredAt, sender, reportedRecipients,
        recipients: direct && peer ? [peer.ref] : reportedRecipients });
    }
    shards.push({ key: provenance, outcome: 'accepted' });
  });
  metaCheck(shards.length > 0, 'native_meta_unsupported_layout');
  metaCheck([...reviewByThread.keys()].every(thread => partsByThread.has(thread)), 'native_meta_review');
  for (const parts of partsByThread.values()) if (!parts.has(1) || Math.max(...parts) !== parts.size) limitations.add('missing_shards');
  if (scan.skippedJson) limitations.add('other_json_unread');
  if (scan.mutedThreads) limitations.add('muted_threads_excluded');
  if (scan.muteUnknown) limitations.add('mute_state_unknown');
  if (invalidatedReviews) limitations.add('unmatched_roster_review');
  if (unresolvedRoster.length) limitations.add('roster_identity_unverified');
  if (request.expectedThreads !== undefined && request.expectedThreads !== threads.size) limitations.add('thread_count_discrepancy');
  const directThreads = new Set<string>();
  for (const row of observations) if (row.classification === 'direct') {
    if (threads.get(row.thread)?.conflict) {
      row.classification = 'unknown';
      row.direction = 'unknown';
      row.recipients = row.reportedRecipients;
    } else directThreads.add(row.thread);
  }
  if ([...threads.values()].some(thread => thread.conflict)) limitations.add('conflicting_thread_metadata');
  const unknown = observations.filter(row => row.direction === 'unknown').length;
  const undated = observations.filter(row => row.occurredAt === null).length;
  if (unknown) limitations.add('direction_unverified');
  if (undated) limitations.add('timestamp_unknown');
  if (observations.some(row => row.kind !== 'message')) limitations.add('non_cadence_records');
  const versions = new Map<string, string>();
  const conflicts = new Set<string>();
  const representatives = new Map<string, Observation>();
  const revision = (row: Observation) => hashJSON([row.thread, row.kind, row.classification, row.direction,
    row.occurredAt, row.sender?.id ?? null, row.recipients.map(ref => ref.id)]);
  for (const row of observations) if (row.nativeKey !== null) {
    const fingerprint = row.sourceRevision ?? revision(row);
    const first = versions.get(row.nativeKey);
    if (first === undefined) versions.set(row.nativeKey, fingerprint);
    else if (first !== fingerprint) conflicts.add(row.nativeKey);
    if (facebook) {
      // A matching contextual copy is evidence of the save, not a competing recipient review.
      const previous = representatives.get(row.nativeKey);
      if (previous?.classification === 'direct' && row.classification === 'direct' && previous.direction !== row.direction)
        conflicts.add(row.nativeKey);
      if (!previous || previous.classification !== 'direct' && row.classification === 'direct')
        representatives.set(row.nativeKey, row);
    }
  }
  if (conflicts.size) limitations.add('native_message_conflict');
  const coverage = { status: 'unknown', start: null, end: null, limitations: [...limitations].sort(),
    profileStatus: profile.status, producerVersion: producer, verified: false,
    ...(facebook && { folders: [...folders].sort() }) };
  const receipt: ImportReceipt = { id, scopeId, accountId, archiveDigest, adapter: profile.platform,
    profile: request.profile, adapterVersion: profile.version, status: 'complete', coverage, errors: [],
    counts: { threads: threads.size, observations: observations.length, shards: shards.length, undated,
      unknownDirection: unknown, conflictingNativeIds: conflicts.size, unreadJson: scan.skippedJson,
      unresolvedRosterMembers: unresolvedRoster.length,
      ...(scan.mutedThreads ? { mutedThreads: scan.mutedThreads } : {}),
      ...(request.expectedThreads === undefined ? {} : { expectedThreads: request.expectedThreads }) },
    shards: shards.sort((a, b) => a.key < b.key ? -1 : 1), retrievedAt, exportedAt, observedAt,
    retentionBasis: request.retentionBasis, expiresAt: request.expiresAt };
  const result = publishInteractionImport(request, receipt, tx => {
    const sourceScope = accountScope(tx, request);
    const putThread = tx.prepare(`INSERT INTO threads VALUES(?,?,?,?,?,?)`);
    const putIdentity = tx.prepare(`INSERT INTO source_identities(id,scope_id,account_id,namespace,native_key,is_self,
      import_id,thread_id,reviewed_slot) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
    const putMember = tx.prepare(`INSERT INTO thread_memberships VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
    const person = tx.prepare<[string], { scope_id: string; is_self: number | null }>(
      'SELECT scope_id,is_self FROM people WHERE id=?');
    const putBinding = tx.prepare(`INSERT INTO identity_bindings(id,scope_id,identity_id,person_id,review_ref)
      VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
    const ensureIdentity = (ref: Ref, thread: string, self: boolean | null = null) => {
      const native = ref.nativeId !== null;
      putIdentity.run(ref.id, native ? sourceScope : scopeId, accountId,
        native ? (facebook ? FACEBOOK_ACCOUNTS_CENTER_PROFILE : request.profile === GROUPME_PROFILE ? 'groupme-native-v1' :
          'meta-native-v1') : id,
        ref.nativeId ?? ref.id, native || self === null ? null : Number(self), native ? null : id,
        native ? null : thread, ref.slot);
    };
    for (const [thread, data] of threads) {
      const direct = directThreads.has(thread);
      putThread.run(thread, scopeId, accountId, `${id}:${data.nativeId === null ? 'local' : 'native'}${data.folder ? `:${data.folder}` : ''}`,
        data.nativeId ?? thread, data.conflict ? 'unknown' : data.marker === 'group' ? 'group' : direct ? 'direct' : 'unknown');
    }
    for (const membership of memberships) {
      const { thread, ref, evidence, reviewed } = membership;
      const assertedSelf = reviewed?.member.selfAccountId;
      const self = assertedSelf !== undefined && assertedSelf !== accountId ? null : reviewed?.self ?? null;
      ensureIdentity(ref, thread, self);
      const range = threads.get(thread)?.conflict ? undefined : membership.range;
      putMember.run(key('membership', thread, ref.id, evidence, range ?? null), scopeId, accountId, id, thread,
        ref.id, range?.from ?? null, range?.until ?? null, evidence);
      const member = reviewed?.member;
      if (member?.personId !== undefined && self !== null && !threads.get(thread)?.conflict) {
        const target = person.get(member.personId);
        metaCheck(target && (target.is_self === 1) === self, 'native_meta_person_binding');
        const binding = key('binding', id, ref.id, member.personId, evidence);
        const bindingScope = `${binding}-scope`;
        addScope(tx, bindingScope, 'generation', [scopeId, target.scope_id]);
        putBinding.run(binding, bindingScope, ref.id, member.personId, evidence);
      }
    }
    const putObservation = tx.prepare(`INSERT INTO observations(id,scope_id,account_id,import_id,thread_id,shard_key,
      record_key,revision_key,record_type,native_event_key,sender_id,provenance_ref,classification,direction,time_precision,
      occurred_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const putRecipient = tx.prepare(`INSERT INTO observation_recipients VALUES(?,?,?,?,?,?)`);
    const putEvent = tx.prepare(`INSERT INTO events(id,account_id,thread_id,sender_id,event_type,stable_event_key,
      classification,direction,time_precision,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
    const support = tx.prepare('INSERT INTO event_evidence VALUES(?,?,?,?)');
    const provenanceRef = (row: RecordLocation) =>
      JSON.stringify([archiveDigest, row.shard, row.row, ...(row.folder ? [row.folder] : [])]);
    for (const row of unresolvedRoster) {
      const observation = key('observation', id, row.shard, row.row);
      putObservation.run(observation, scopeId, accountId, id, row.thread, row.shard, row.row, observation,
        'unresolved-roster-member', null, null, provenanceRef(row),
        'unknown', 'unknown', 'unknown', null);
    }
    for (const row of observations) {
      const observation = key('observation', id, row.shard, row.row);
      if (row.sender) ensureIdentity(row.sender, row.thread);
      const precision = row.occurredAt === null ? 'unknown' : 'instant';
      putObservation.run(observation, scopeId, accountId, id, row.thread, row.shard, row.row, revision(row), row.kind,
        row.nativeKey, row.sender?.id ?? null, provenanceRef(row),
        row.classification, row.direction, precision, row.occurredAt);
      for (const [ordinal, ref] of row.recipients.entries()) {
        ensureIdentity(ref, row.thread);
        putRecipient.run(observation, accountId, ordinal, scopeId, ref.id, 'recipient');
      }
      const stable = row.nativeKey === null ? null : key('native-event', id, row.nativeKey);
      const event = stable ?? key('event', observation);
      const conflict = row.nativeKey !== null && conflicts.has(row.nativeKey);
      const representative = row.nativeKey === null ? row : representatives.get(row.nativeKey) ?? row;
      putEvent.run(event, accountId, conflict ? null : representative.thread, conflict ? null : representative.sender?.id ?? null,
        conflict ? 'unresolved-revision' : representative.kind, stable, conflict ? 'unknown' : representative.classification,
        conflict ? 'unknown' : representative.direction,
        conflict || representative.occurredAt === null ? 'unknown' : 'instant', conflict ? null : representative.occurredAt);
      support.run(event, observation, accountId, scopeId);
    }
  });
  return { id: result.id, generation: result.generation, replay: result.replay, profileStatus: profile.status, coverage: 'unknown' };
}
