import { hashJSON, readPrivateJSON, requireValue } from '../core/lib.ts';
import { repairMetaName } from '../core/meta-name.ts';
import { isNativePhotoFile, readNativePhotoCache, type NativePhoto } from '../sources/native-photo-assets.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE } from '../sources/native-meta-profiles.ts';
import { PROTECTED_PROFILES } from '../protected/run-request.ts';
import type { MuseRecency } from './messages-observations.ts';

export const NATIVE_META_INPUT_KIND = 'heartbeat-native-meta-dashboard-input';
export const MAX_NATIVE_META_INPUTS = Object.keys(PROTECTED_PROFILES).length;
const MAX_RECORDS = 20_000;
export const MAX_NATIVE_META_INPUT_BYTES = 64 * 1024 * 1024;
const LIMITATIONS = new Set(['native_coverage_unverified', 'history_unverified', 'conflicting_thread_metadata', 'missing_shards',
  'timestamp_unknown', 'self_unidentified', 'other_json_unread', 'group_members_omitted']);

type Platform = MuseRecency['source'] | 'groupme';
export type NativePeerId = { position: number; id: string };
// Graph-ready chat sources: Muse snapshots plus protected native exports, including GroupMe, which has no Muse route.
export type GraphRecency = Omit<MuseRecency, 'source' | 'records'> & { source: Platform;
  records: (MuseRecency['records'][number] & { directEvents?: NativeDirectEvent[]; groupPhoto?: NativePhoto;
    groupParticipation?: NativeGroupParticipation; groupParticipationSnapshot?: string;
    unmatchedGroupParticipation?: NativeGroupRosterParticipation;
    activityDays?: string[]; sharedGroupAt?: string;
    nativeLocalGroupKey?: string; instagramUsernameKey?: string; nativePeerId?: NativePeerId })[];
  nativeProfile?: NativeMetaInput['profile']; avatarPhotos?: ReadonlyMap<string, NativePhoto> };
export const NATIVE_EXPORT_LABELS: Record<Platform, string> = { messenger: 'Messenger native export',
  instagram: 'Instagram native export', groupme: 'GroupMe native export' };
export type NativeDirectEvent = [timestampMs: number, direction: 'incoming' | 'outgoing'];
export type NativeGroupParticipation = { size: number; members: [position: number, at: string][] };
export type NativeGroupRosterParticipation = { participants: NativeChat['participants']; evidence: NativeGroupParticipation; snapshot: string };
type NativeChat = { chatType: 'group' | 'one_to_one' | 'unknown'; reportedChatId: string;
  participants: { name: string | null; id: string | null }[]; reportedLatestSentAt: string | null;
  directEvents?: NativeDirectEvent[]; groupParticipation?: NativeGroupParticipation;
  groupName?: string; groupPhoto?: string; instagramUsernameKey?: string; threadTitle?: string; activityDays?: string[] };
export interface NativeMetaInput {
  source: Platform;
  profile: keyof typeof PROTECTED_PROFILES;
  profileStatus: 'canary-passed';
  runId: string;
  accountId: string;
  archiveSha256: string;
  retrievedAt: string;
  builtAt: string;
  expiresAt: string;
  retentionBasis: string;
  limitations: string[];
  gaps: string[];
  records: NativeChat[];
  inputDigest: string;
  photos?: ReadonlyMap<string, NativePhoto>;
  avatarPhotos?: ReadonlyMap<string, string>;
}

const fail = (code: string) => requireValue(false, 'Choose a protected native Meta dashboard input.', code);
const check = (condition: unknown, code = 'native_meta_input_invalid') => { if (!condition) fail(code); };
const canonical = (value: unknown) => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value));
  const row = value as Record<string, unknown>;
  check(Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key)));
  return row;
}

// Reads one projection written by a committed protected run. Expired retention, candidate profiles and any field outside
// the allowlisted metadata are refused rather than displayed.
export function readNativeMetaInput(file: string, dataClass = 'private', now = new Date()): NativeMetaInput {
  const { value, inputDigest } = readPrivateJSON(file, dataClass, 'Native Meta dashboard input', MAX_NATIVE_META_INPUT_BYTES,
    'Choose a bounded protected native Meta dashboard input.');
  const row = exact(value, ['schemaVersion', 'dataClass', 'kind', 'source', 'profile', 'profileVersion', 'profileStatus', 'runId',
    'requestDigest', 'accountId', 'archiveSha256', 'retrievedAt', 'builtAt', 'expiresAt', 'retentionBasis', 'coverage',
    'limitations', 'gaps', 'records', ...(value && typeof value === 'object' && Object.hasOwn(value, 'avatarPhotos') ? ['avatarPhotos'] : [])]);
  check(row.schemaVersion === 1 && row.dataClass === dataClass && row.kind === NATIVE_META_INPUT_KIND && row.coverage === 'partial');
  check(typeof row.profile === 'string' && Object.hasOwn(PROTECTED_PROFILES, row.profile) &&
    row.source === PROTECTED_PROFILES[row.profile as keyof typeof PROTECTED_PROFILES] && row.profileVersion === '1');
  const facebook = row.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE;
  check(row.profileStatus === 'canary-passed', 'native_meta_input_candidate');
  check(typeof row.runId === 'string' && /^[0-9a-f-]{36}$/.test(row.runId) && typeof row.requestDigest === 'string' &&
    /^[0-9a-f]{64}$/.test(row.requestDigest) && typeof row.archiveSha256 === 'string' && /^[0-9a-f]{64}$/.test(row.archiveSha256) &&
    typeof row.accountId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(row.accountId) && text(row.retentionBasis, 500));
  check(canonical(row.retrievedAt) && canonical(row.builtAt) && canonical(row.expiresAt) &&
    (row.retrievedAt as string) <= (row.builtAt as string) && (row.builtAt as string) < (row.expiresAt as string));
  check((row.expiresAt as string) > now.toISOString(), 'native_meta_input_expired');
  check(Array.isArray(row.limitations) && row.limitations.every(item => typeof item === 'string' && LIMITATIONS.has(item)));
  check(Array.isArray(row.gaps) && row.gaps.length > 0 && row.gaps.length <= 8 && row.gaps.every(gap => text(gap, 300)));
  check(Array.isArray(row.records) && row.records.length <= MAX_RECORDS, 'native_meta_input_limit');
  const ids = new Set<string>();
  const photoFiles = new Set<string>();
  let eventCount = 0;
  const records = (row.records as unknown[]).map(value => {
    const keys = ['chatType', 'reportedChatId', 'participants', 'reportedLatestSentAt'];
    if (typeof value === 'object' && value !== null && Object.hasOwn(value, 'directEvents')) keys.push('directEvents');
    if (typeof value === 'object' && value !== null && Object.hasOwn(value, 'groupParticipation')) keys.push('groupParticipation');
    if (typeof value === 'object' && value !== null && Object.hasOwn(value, 'groupPhoto')) keys.push('groupPhoto');
    if (typeof value === 'object' && value !== null && Object.hasOwn(value, 'groupName')) keys.push('groupName');
    if (typeof value === 'object' && value !== null && Object.hasOwn(value, 'instagramUsernameKey')) keys.push('instagramUsernameKey');
    if (typeof value === 'object' && value !== null && Object.hasOwn(value, 'threadTitle')) keys.push('threadTitle');
    if (facebook) keys.push('activityDays');
    const chat = exact(value, keys);
    check(['group', 'one_to_one', 'unknown'].includes(chat.chatType as string) &&
      typeof chat.reportedChatId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(chat.reportedChatId) &&
      !ids.has(chat.reportedChatId) && (chat.reportedLatestSentAt === null || canonical(chat.reportedLatestSentAt)));
    ids.add(chat.reportedChatId as string);
    check(Array.isArray(chat.participants) && chat.participants.length <= 256);
    const participants = (chat.participants as unknown[]).map(value => {
      const member = exact(value, ['name', 'id']);
      check((member.name === null || text(member.name, 256)) &&
        (member.id === null || typeof member.id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(member.id)) &&
        (member.name !== null || member.id !== null));
      const name = member.name as string | null;
      return { name: row.source === 'groupme' ? name : repairMetaName(name), id: member.id as string | null };
    });
    // A one-to-one chat has exactly one non-owner participant.
    check(chat.chatType !== 'one_to_one' || participants.length === 1);
    if (keys.includes('threadTitle')) check(facebook && text(chat.threadTitle, 256));
    const threadTitle = typeof chat.threadTitle === 'string' ? repairMetaName(chat.threadTitle) : undefined;
    let activityDays: string[] | undefined;
    if (facebook) {
      check(!keys.some(key => ['directEvents', 'groupParticipation', 'groupPhoto', 'groupName'].includes(key)));
      requireValue(Array.isArray(chat.activityDays), 'Choose a protected native Meta dashboard input.', 'native_meta_input_invalid');
      eventCount += chat.activityDays.length;
      check(eventCount <= 2_000_000, 'native_meta_input_limit');
      let priorDay = '';
      activityDays = chat.activityDays.map((at: unknown) => {
        requireValue(typeof at === 'string' && canonical(at) && at <= (row.retrievedAt as string) && at.slice(0, 10) > priorDay,
          'Choose a protected native Meta dashboard input.', 'native_meta_input_invalid');
        priorDay = at.slice(0, 10);
        return at;
      });
      check((activityDays.at(-1) ?? null) === chat.reportedLatestSentAt);
    }
    const instagramUsernameKey = chat.instagramUsernameKey;
    if (keys.includes('instagramUsernameKey')) check(row.source === 'instagram' && chat.chatType === 'one_to_one' &&
      typeof instagramUsernameKey === 'string' && /^[0-9a-f]{64}$/.test(instagramUsernameKey));
    const groupPhoto = isNativePhotoFile(chat.groupPhoto) ? chat.groupPhoto : undefined;
    if (keys.includes('groupPhoto')) {
      check(groupPhoto && chat.chatType === 'group');
      if (groupPhoto) photoFiles.add(groupPhoto);
    }
    const groupName = typeof chat.groupName === 'string' ? chat.groupName.trim() : undefined;
    if (keys.includes('groupName')) check(row.source === 'groupme' && chat.chatType === 'group' && text(groupName, 256));
    let directEvents: NativeDirectEvent[] | undefined;
    if (keys.includes('directEvents')) {
      const events = chat.directEvents;
      check(chat.chatType === 'one_to_one' && Array.isArray(events));
      const rows = events as unknown[];
      eventCount += rows.length;
      check(eventCount <= 2_000_000, 'native_meta_input_limit');
      const latest = Date.parse(chat.reportedLatestSentAt as string);
      check(!Number.isFinite(latest) || latest <= Date.parse(row.retrievedAt as string));
      let max = -1;
      directEvents = rows.map((event): NativeDirectEvent => {
        const [at, direction] = Array.isArray(event) && event.length === 2 ? event : [];
        check(Number.isSafeInteger(at) && at >= 0 && at <= latest && (direction === 'incoming' || direction === 'outgoing'));
        max = Math.max(max, at);
        return [at, direction];
      });
      check(max < 0 ? chat.reportedLatestSentAt === null : max === latest);
    }
    let groupParticipation: NativeGroupParticipation | undefined;
    if (keys.includes('groupParticipation')) {
      const { size, members } = exact(chat.groupParticipation, ['size', 'members']);
      const latest = chat.reportedLatestSentAt;
      check(chat.chatType === 'group' && participants.length >= 2 && size === participants.length + 1);
      requireValue(typeof latest === 'string' && latest <= (row.retrievedAt as string) &&
        Array.isArray(members) && members.length > 0 && members.length <= participants.length,
      'Choose a protected native Meta dashboard input.', 'native_meta_input_invalid');
      const seen = new Set<number>();
      groupParticipation = { size: participants.length + 1, members: members.map(value => {
        const [position, at] = Array.isArray(value) && value.length === 2 ? value : [];
        check(Number.isInteger(position) && position >= 0 && position < participants.length && !seen.has(position) &&
          canonical(at) && at <= latest);
        seen.add(position);
        return [position, at];
      }) };
      eventCount += groupParticipation.members.length;
      check(eventCount <= 2_000_000, 'native_meta_input_limit');
    }
    return { chatType: chat.chatType as NativeChat['chatType'], reportedChatId: chat.reportedChatId as string, participants,
      reportedLatestSentAt: chat.reportedLatestSentAt as string | null, ...(directEvents && { directEvents }),
      ...(groupParticipation && { groupParticipation }),
      ...(typeof instagramUsernameKey === 'string' && { instagramUsernameKey }),
      ...(threadTitle && { threadTitle }), ...(activityDays && { activityDays }),
      ...(groupName && { groupName }), ...(groupPhoto && { groupPhoto }) };
  });
  const avatarPhotos = new Map<string, string>();
  if (Object.hasOwn(row, 'avatarPhotos')) {
    check(row.source === 'groupme' && Array.isArray(row.avatarPhotos) && row.avatarPhotos.length <= MAX_RECORDS);
    const participants = new Set(records.flatMap(chat => chat.participants.map(member => member.id)));
    for (const pair of row.avatarPhotos as unknown[]) {
      requireValue(Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' &&
        participants.has(pair[0]) && !avatarPhotos.has(pair[0]) && isNativePhotoFile(pair[1]),
      'Choose a protected native Meta dashboard input with valid avatar references.', 'native_meta_input_invalid');
      avatarPhotos.set(pair[0], pair[1]);
      photoFiles.add(pair[1]);
    }
  }
  const photos = photoFiles.size ? readNativePhotoCache(file, photoFiles, dataClass) : undefined;
  return { source: row.source as Platform, profile: row.profile as NativeMetaInput['profile'], profileStatus: 'canary-passed',
    runId: row.runId as string, accountId: row.accountId as string, archiveSha256: row.archiveSha256 as string,
    retrievedAt: row.retrievedAt as string,
    builtAt: row.builtAt as string, expiresAt: row.expiresAt as string, retentionBasis: row.retentionBasis as string,
    limitations: [...row.limitations as string[]], gaps: [...row.gaps as string[]], records, inputDigest,
    ...(photos && { photos }), ...(avatarPhotos.size && { avatarPhotos }) };
}

const isGroup = (chatType: string) => chatType === 'group';
const sameKind = (a: string, b: string) => isGroup(a) === isGroup(b) && a !== 'unknown' && b !== 'unknown';
const later = (a: string | null, b: string | null) => a === null ? b : b === null ? a : Date.parse(a) >= Date.parse(b) ? a : b;
const sorted = (values: string[]) => JSON.stringify([...values].sort());
const fullName = (name: string | null) => repairMetaName(name)?.normalize('NFC').trim() || null;
const rosterNames = (members: NativeChat['participants']) => {
  const names = members.map(({ name }) => fullName(name));
  return names.length && names.every(name => name !== null) && new Set(names).size === names.length ? sorted(names) : null;
};
const compatibleRoster = (a: NativeChat['participants'], b: NativeChat['participants']) => a.every(member =>
  !member.id || !fullName(member.name) || !b.some(other =>
    other.id && other.id !== member.id && fullName(other.name) === fullName(member.name)));
const localId = (id: string | null | undefined) => !id || id.startsWith('local-');

function appendNewMembers(record: GraphRecency['records'][number], chat: NativeChat,
  others: NativeChat['participants']) {
  const used = new Set<number>();
  const extras = [];
  for (const member of chat.participants) {
    const index = others.findIndex((other, index) => !used.has(index) && (member.id && other.id ?
      member.id === other.id : fullName(member.name) !== null && fullName(member.name) === fullName(other.name)));
    if (index < 0) extras.push({ ...member });
    else used.add(index);
  }
  // Don't replace existing names, IDs, or positions: owner-reviewed links reference these slots.
  if (extras.length) record.participants = [...record.participants, ...extras];
}

export interface NativeOverlap { exactChatId: number; participantIds: number; sameNames: number; shown: number }

// Native chats that are the same chat as a Muse-reported one are not shown twice. Exact chat or participant IDs merge the
// pair under one latest time. Facebook days can also enrich a uniquely matching roster without changing existing slots.
// Other export records carrying attributed activity stay independently reviewable when the evidence is name-only.
export function mergeNativeMeta(muse: readonly MuseRecency[], native: readonly NativeMetaInput[]) {
  requireValue(native.length <= MAX_NATIVE_META_INPUTS && new Set(native.map(source => source.profile)).size === native.length,
    'Choose at most one native export per profile.', 'native_meta_input_duplicate');
  const merged: GraphRecency[] = muse.map(source => ({ ...source, records: source.records.map(record => ({ ...record })) }));
  const overlap = new Map<NativeMetaInput['profile'], NativeOverlap>();
  const sources: GraphRecency[] = [];
  const facebookInputs = native.filter(source => source.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE);
  for (const input of [...native.filter(source => source.profile !== FACEBOOK_ACCOUNTS_CENTER_PROFILE), ...facebookInputs]) {
    const facebook = input.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE;
    const counts: NativeOverlap = { exactChatId: 0, participantIds: 0, sameNames: 0, shown: 0 };
    const peers = [...merged, ...sources].filter(source => source.source === input.source).flatMap(source => {
      const self = new Set(source.selfIds ?? []);
      return source.records.map(record => {
        const others = record.participants.filter(participant => participant.id === null || !self.has(participant.id));
        return { record, others, ids: others.every(member => member.id !== null) && others.length ? sorted(others.map(m => m.id)) : null,
          names: others.every(member => member.name !== null) && others.length ? sorted(others.map(m => m.name)) : null };
      });
    });
    const peerIds = new Set(peers.map(peer => peer.record.reportedChatId));
    const usedIds = new Set([...peerIds, ...input.records.map(chat => chat.reportedChatId)]);
    let separateIndex = 0;
    const graphChatId = (id: string) => {
      if (!peerIds.has(id)) return id;
      // A separately displayed native chat must not take over reviewed Muse participant slots.
      let key: string;
      do { key = `local-overlap-${++separateIndex}`; } while (usedIds.has(key));
      usedIds.add(key);
      return key;
    };
    const unique = <T>(rows: T[]) => rows.length === 1 ? rows[0] : undefined;
    const indexPeers = (keyOf: (peer: typeof peers[number]) => string | null) => {
      const index = new Map<string, typeof peers>();
      if (facebook) for (const peer of peers) {
        const key = keyOf(peer);
        if (key === null) continue;
        const rows = index.get(key) ?? [];
        rows.push(peer);
        index.set(key, rows);
      }
      return index;
    };
    const facebookChatIds = indexPeers(peer => peer.record.reportedChatId);
    const facebookMemberIds = indexPeers(peer => peer.ids);
    const facebookRosters = indexPeers(peer => rosterNames(peer.others));
    const rosterCounts = new Map<string, number>(), titledRosterCounts = new Map<string, number>();
    if (facebook) for (const chat of input.records) {
      const names = rosterNames(chat.participants);
      if (names) {
        const key = `${chat.chatType}|${names}`;
        rosterCounts.set(key, (rosterCounts.get(key) ?? 0) + 1);
        const title = fullName(chat.threadTitle ?? null);
        if (isGroup(chat.chatType) && title) {
          const titled = JSON.stringify([key, title]);
          titledRosterCounts.set(titled, (titledRosterCounts.get(titled) ?? 0) + 1);
        }
      }
    }
    const records = input.records.map(chat => {
      const ids = chat.participants.length && chat.participants.every(member => member.id !== null) ?
        sorted(chat.participants.map(member => member.id)) : null;
      const names = chat.participants.length && chat.participants.every(member => member.name !== null) ?
        sorted(chat.participants.map(member => member.name)) : null;
      const sameChat = unique((facebook ? facebookChatIds.get(chat.reportedChatId) ?? [] : peers)
        .filter(peer => !chat.reportedChatId.startsWith('local-') &&
        peer.record.reportedChatId === chat.reportedChatId && sameKind(peer.record.chatType, chat.chatType)));
      const conflictingPeer = chat.chatType === 'one_to_one' && ids !== null && sameChat?.ids != null && ids !== sameChat.ids;
      const byId = conflictingPeer ? undefined : sameChat;
      if (facebook) {
        const compatible = (peer: typeof peers[number]) => sameKind(peer.record.chatType, chat.chatType) &&
          compatibleRoster(chat.participants, peer.others) &&
          (localId(chat.reportedChatId) || localId(peer.record.reportedChatId) || chat.reportedChatId === peer.record.reportedChatId);
        const byMember = !isGroup(chat.chatType) && ids !== null ? unique((facebookMemberIds.get(ids) ?? []).filter(compatible)) : undefined;
        const roster = rosterNames(chat.participants);
        const title = fullName(chat.threadTitle ?? null);
        const key = `${chat.chatType}|${roster}`;
        const candidates = roster ? (facebookRosters.get(roster) ?? []).filter(compatible) : [];
        const titled = isGroup(chat.chatType) && title ?
          candidates.filter(peer => fullName(peer.record.groupName ?? null) === title) : [];
        const byName = titled.length ? titledRosterCounts.get(JSON.stringify([key, title])) === 1 ? unique(titled) : undefined :
          rosterCounts.get(key) === 1 ? unique(candidates.filter(peer =>
            !isGroup(chat.chatType) || !title || !fullName(peer.record.groupName ?? null))) : undefined;
        const match = byId && compatible(byId) ? byId : byMember ?? byName;
        if (match) {
          if (isGroup(chat.chatType)) appendNewMembers(match.record, chat, match.others);
          if (isGroup(chat.chatType)) match.record.groupName ??= chat.threadTitle;
          if (chat.activityDays) match.record.activityDays =
            [...new Set([...(match.record.activityDays ?? []), ...chat.activityDays])].sort();
          if (isGroup(chat.chatType) && chat.reportedLatestSentAt)
            match.record.sharedGroupAt = later(match.record.sharedGroupAt ?? null, chat.reportedLatestSentAt);
          const latest = later(match.record.reportedLatestSentAt, chat.reportedLatestSentAt);
          if (latest !== match.record.reportedLatestSentAt) {
            match.record.reportedLatestSentAt = latest;
            match.record.latestSnapshotAt = input.retrievedAt;
          }
          if (match === byId) counts.exactChatId++;
          else if (match === byMember) counts.participantIds++;
          else counts.sameNames++;
          return null;
        }
        counts.shown++;
        return chat;
      }
      if (chat.groupParticipation && byId) {
        const positions = chat.participants.map(({ id }) => id === null ? -1 :
          byId.record.participants.findIndex(other => other.id === id));
        if (ids !== null && byId.ids === ids && new Set(positions).size === positions.length && !positions.includes(-1)) {
          byId.record.groupParticipation = { size: chat.groupParticipation.size,
            members: chat.groupParticipation.members.map(([position, at]) => [positions[position], at]) };
          byId.record.groupParticipationSnapshot = input.retrievedAt;
        } else {
          // Retain the evidence against its own roster; the thread ID does not identify Muse participant slots.
          byId.record.unmatchedGroupParticipation = { participants: chat.participants,
            evidence: chat.groupParticipation, snapshot: input.retrievedAt };
        }
      }
      const byMembers = byId || chat.groupPhoto || chat.groupParticipation ? undefined : unique(peers.filter(peer => ids !== null && peer.ids === ids &&
        sameKind(peer.record.chatType, chat.chatType)));
      const match = byId ?? byMembers;
      if (match) {
        if (chat.directEvents) match.record.directEvents = [...(match.record.directEvents ?? []), ...chat.directEvents];
        if (byId && chat.groupName) byId.record.groupName ??= chat.groupName;
        if (chat.instagramUsernameKey && match.others.length === 1) match.record.instagramUsernameKey = chat.instagramUsernameKey;
        const nativeId = chat.chatType === 'one_to_one' ? chat.participants[0]?.id : null;
        if (byId && nativeId && match.others.length === 1 && match.others[0].id === null) {
          // Retain conflict evidence without changing the original Muse participant slot or review identity.
          match.record.nativePeerId = { position: match.record.participants.indexOf(match.others[0]), id: nativeId };
        }
        if (byId && chat.groupPhoto) byId.record.groupPhoto = input.photos?.get(chat.groupPhoto);
        const latest = later(match.record.reportedLatestSentAt, chat.reportedLatestSentAt);
        if (latest !== match.record.reportedLatestSentAt) {
          match.record.reportedLatestSentAt = latest;
          match.record.latestSnapshotAt = input.retrievedAt;
        }
        if (byId) counts.exactChatId++; else counts.participantIds++;
        return null;
      }
      if (!conflictingPeer && !chat.instagramUsernameKey && !chat.directEvents?.length && !chat.groupPhoto && !chat.groupParticipation &&
        unique(peers.filter(peer => names !== null && peer.names === names && sameKind(peer.record.chatType, chat.chatType) &&
          (ids === null || peer.ids === ids)))) {
        counts.sameNames++;
        return null;
      }
      counts.shown++;
      return chat;
    }).filter(chat => chat !== null);
    overlap.set(input.profile, counts);
    sources.push({ source: input.source, nativeProfile: input.profile, retrievedAt: input.retrievedAt, coverage: 'partial',
      ...(input.limitations.includes('self_unidentified') ? {} : { selfOmitted: true as const }),
      records: records.map(chat => ({ chatType: chat.chatType, reportedChatId: graphChatId(chat.reportedChatId),
        participants: chat.participants.map(member => ({ ...member })), reportedLatestSentAt: chat.reportedLatestSentAt,
        // Protected export folder IDs survive imports; overlap aliases below the projection boundary do not.
        ...(isGroup(chat.chatType) && /^local-[a-f0-9]{32}$/.test(chat.reportedChatId) && !peerIds.has(chat.reportedChatId) &&
          { nativeLocalGroupKey: hashJSON([input.source, input.profile, input.accountId, chat.reportedChatId]) }),
        ...(chat.instagramUsernameKey && { instagramUsernameKey: chat.instagramUsernameKey }),
        ...(chat.directEvents && { directEvents: chat.directEvents }),
        ...(chat.groupParticipation && { groupParticipation: chat.groupParticipation }),
        ...(chat.groupName && { groupName: chat.groupName }),
        ...(chat.threadTitle && isGroup(chat.chatType) && { groupName: chat.threadTitle }),
        ...(chat.activityDays && { activityDays: chat.activityDays }),
        ...(facebook && isGroup(chat.chatType) && chat.reportedLatestSentAt && { sharedGroupAt: chat.reportedLatestSentAt }),
        ...(chat.groupPhoto && { groupPhoto: input.photos?.get(chat.groupPhoto) }),
        nativeEvidenceVerified: false as const })),
      ...(input.avatarPhotos && { avatarPhotos: new Map([...input.avatarPhotos].flatMap(([id, file]) => {
        const photo = input.photos?.get(file);
        return photo ? [[id, photo] as const] : [];
      })) }),
      gaps: [...input.gaps] });
  }
  return { graph: [...merged, ...sources], overlap };
}
