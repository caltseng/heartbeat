import { hashJSON, readPrivateJSON, requireValue } from '../core/lib.ts';
import { repairMetaName } from '../core/meta-name.ts';
import { isStableInstagramThreadId, retainSocialHandles, type SocialHandleEvidence } from '../core/social-handle.ts';
import { groupMePortraitUrl } from '../sources/groupme-export.ts';
import { isNativePhotoFile, readNativePhotoCache, type NativePhoto } from '../sources/native-photo-assets.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE } from '../sources/native-meta-profiles.ts';
import { PROTECTED_PROFILES } from '../protected/run-request.ts';
import { compareMuseInstants, deduplicateMuseChats, museContactAt, type MuseRecency } from './messages-observations.ts';
import { legacyChatReviewKey, memberRef, metaChatMember, participantKey, reviewAccountKey } from '../model/connection-identity.ts';
import { participantApprovals } from '../model/participant-approvals.ts';
import type { PeopleLinks, PhotoLinks, SelfLinks } from '../model/connection-types.ts';

export const NATIVE_META_INPUT_KIND = 'heartbeat-native-meta-dashboard-input';
export const MAX_NATIVE_META_INPUTS = Object.keys(PROTECTED_PROFILES).length;
const MAX_RECORDS = 20_000;
export const MAX_NATIVE_META_INPUT_BYTES = 64 * 1024 * 1024;
export const MAX_NATIVE_META_INPUT_EVENTS = 2_000_000;
const LIMITATIONS = new Set(['native_coverage_unverified', 'history_unverified', 'conflicting_thread_metadata', 'missing_shards',
  'timestamp_unknown', 'self_unidentified', 'other_json_unread', 'group_members_omitted']);

type Platform = typeof PROTECTED_PROFILES[keyof typeof PROTECTED_PROFILES];
export type NativePeerId = { position: number; id: string };
// Graph-ready chat sources: Muse snapshots plus protected native exports, including GroupMe, which has no Muse route.
export type GraphRecency = Omit<MuseRecency, 'source' | 'records'> & { source: Exclude<MuseRecency['source'], 'whatsapp'> | Platform;
  records: (MuseRecency['records'][number] & { directEvents?: NativeDirectEvent[]; groupPhoto?: NativePhoto;
    groupParticipation?: NativeGroupParticipation; groupParticipationSnapshot?: string;
    unmatchedGroupParticipation?: NativeGroupRosterParticipation;
    activityDays?: string[]; facebook?: FacebookThreadEvidence;
    nativeLocalGroupKey?: string; instagramUsernameKey?: string; instagramNativeThreadIds?: string[]; nativePeerId?: NativePeerId })[];
  inputDigest?: string; nativeProfile?: NativeMetaInput['profile']; avatarPhotos?: ReadonlyMap<string, NativePhoto>;
  legacyTrackingKeys?: ReadonlyMap<string, string> };
export const NATIVE_EXPORT_LABELS: Record<Platform, string> = { messenger: 'Messenger native export',
  instagram: 'Instagram native export', groupme: 'GroupMe native export' };
export type NativeDirectEvent = [timestampMs: number, direction: 'incoming' | 'outgoing'];
export type NativeGroupParticipation = { size: number; members: [position: number, at: string][] };
export type NativeGroupRosterParticipation = { participants: NativeChat['participants']; evidence: NativeGroupParticipation; snapshot: string };
type NativeChat = { chatType: 'group' | 'one_to_one' | 'unknown'; reportedChatId: string;
  participants: (SocialHandleEvidence & { name: string | null; id: string | null })[]; reportedLatestSentAt: string | null;
  directEvents?: NativeDirectEvent[]; groupParticipation?: NativeGroupParticipation;
  groupName?: string; groupPhoto?: string; instagramUsernameKey?: string; threadTitle?: string; activityDays?: string[];
  directActivityDays?: string[] };
export interface FacebookThreadEvidence {
  chat: NativeChat;
  positions: number[];
  retrievedAt: string;
  prior?: { latest: string | null; retrievedAt: string; participantCount: number };
}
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
  avatarUrls?: ReadonlyMap<string, readonly string[]>;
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
    'limitations', 'gaps', 'records', ...['avatarPhotos', 'avatarUrls'].filter(key =>
      value && typeof value === 'object' && Object.hasOwn(value, key))]);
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
    if (typeof value === 'object' && value !== null && Object.hasOwn(value, 'directActivityDays')) keys.push('directActivityDays');
    const chat = exact(value, keys);
    check(['group', 'one_to_one', 'unknown'].includes(chat.chatType as string) &&
      typeof chat.reportedChatId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(chat.reportedChatId) &&
      !ids.has(chat.reportedChatId) && (chat.reportedLatestSentAt === null || canonical(chat.reportedLatestSentAt)));
    ids.add(chat.reportedChatId as string);
    check(Array.isArray(chat.participants) && chat.participants.length <= 256);
    const participants = (chat.participants as unknown[]).map(value => {
      const keys = ['name', 'id'];
      if (row.source !== 'instagram' && value && typeof value === 'object')
        for (const key of ['username', 'handle']) if (Object.hasOwn(value, key)) keys.push(key);
      const member = exact(value, keys);
      check((member.name === null || text(member.name, 256)) &&
        (member.id === null || typeof member.id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(member.id)) &&
        (member.name !== null || member.id !== null));
      const name = member.name as string | null;
      const { username, handle } = member;
      check((username === undefined || text(username, 128)) && (handle === undefined || text(handle, 128)));
      return { name: row.source === 'groupme' ? name : repairMetaName(name), id: member.id as string | null,
        ...(typeof username === 'string' && { username }), ...(typeof handle === 'string' && { handle }) };
    });
    // A one-to-one chat has exactly one non-owner participant.
    check(chat.chatType !== 'one_to_one' || participants.length === 1);
    if (keys.includes('threadTitle')) check(facebook && text(chat.threadTitle, 256));
    const threadTitle = typeof chat.threadTitle === 'string' ? repairMetaName(chat.threadTitle) : undefined;
    let activityDays: string[] | undefined;
    let directActivityDays: string[] | undefined;
    const readDays = (days: unknown): string[] => {
      requireValue(Array.isArray(days), 'Choose a protected native Meta dashboard input.', 'native_meta_input_invalid');
      eventCount += days.length;
      check(eventCount <= MAX_NATIVE_META_INPUT_EVENTS, 'native_meta_input_limit');
      let prior = '', count = 0;
      return days.map((at: unknown) => {
        requireValue(typeof at === 'string' && canonical(at) && at <= (row.retrievedAt as string) && at > prior,
          'Choose a protected native Meta dashboard input.', 'native_meta_input_invalid');
        count = at.slice(0, 10) === prior.slice(0, 10) ? count + 1 : 1;
        check(count <= 2);
        prior = at;
        return at;
      });
    };
    check(keys.includes('directActivityDays') === (facebook && chat.chatType === 'one_to_one'));
    if (facebook) {
      check(!keys.some(key => ['directEvents', 'groupParticipation', 'groupPhoto', 'groupName'].includes(key)));
      activityDays = readDays(chat.activityDays);
      check((activityDays.at(-1) ?? null) === chat.reportedLatestSentAt);
      if (chat.chatType === 'one_to_one') {
        directActivityDays = readDays(chat.directActivityDays);
        const byDay = new Map(activityDays.map(at => [at.slice(0, 10), at]));
        check(directActivityDays.every(at => at <= (byDay.get(at.slice(0, 10)) ?? '')));
      }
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
      check(eventCount <= MAX_NATIVE_META_INPUT_EVENTS, 'native_meta_input_limit');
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
      check(eventCount <= MAX_NATIVE_META_INPUT_EVENTS, 'native_meta_input_limit');
    }
    return { chatType: chat.chatType as NativeChat['chatType'], reportedChatId: chat.reportedChatId as string, participants,
      reportedLatestSentAt: chat.reportedLatestSentAt as string | null, ...(directEvents && { directEvents }),
      ...(groupParticipation && { groupParticipation }),
      ...(typeof instagramUsernameKey === 'string' && { instagramUsernameKey }),
      ...(threadTitle && { threadTitle }), ...(activityDays && { activityDays }),
      ...(directActivityDays && { directActivityDays }),
      ...(groupName && { groupName }), ...(groupPhoto && { groupPhoto }) };
  });
  const participants = new Set(records.flatMap(chat => chat.participants.map(member => member.id)));
  const avatarPhotos = new Map<string, string>();
  if (Object.hasOwn(row, 'avatarPhotos')) {
    check(row.source === 'groupme' && Array.isArray(row.avatarPhotos) && row.avatarPhotos.length <= MAX_RECORDS);
    for (const pair of row.avatarPhotos as unknown[]) {
      requireValue(Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' &&
        participants.has(pair[0]) && !avatarPhotos.has(pair[0]) && isNativePhotoFile(pair[1]),
      'Choose a protected native Meta dashboard input with valid avatar references.', 'native_meta_input_invalid');
      avatarPhotos.set(pair[0], pair[1]);
      photoFiles.add(pair[1]);
    }
  }
  const avatarUrls = new Map<string, string[]>();
  if (Object.hasOwn(row, 'avatarUrls')) {
    check(row.source === 'groupme' && Array.isArray(row.avatarUrls) && row.avatarUrls.length <= participants.size);
    for (const pair of row.avatarUrls as unknown[]) {
      requireValue(Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' &&
        participants.has(pair[0]) && !avatarUrls.has(pair[0]) && Array.isArray(pair[1]) && pair[1].length > 0,
      'Choose a protected native Meta dashboard input with valid avatar references.', 'native_meta_input_invalid');
      const urls = (pair[1] as unknown[]).map(groupMePortraitUrl);
      requireValue(urls.every((url): url is string => url !== null) && new Set(urls).size === urls.length,
        'Choose a protected native Meta dashboard input with valid avatar references.', 'native_meta_input_invalid');
      avatarUrls.set(pair[0], urls);
    }
  }
  const photos = photoFiles.size ? readNativePhotoCache(file, photoFiles, dataClass) : undefined;
  return { source: row.source as Platform, profile: row.profile as NativeMetaInput['profile'], profileStatus: 'canary-passed',
    runId: row.runId as string, accountId: row.accountId as string, archiveSha256: row.archiveSha256 as string,
    retrievedAt: row.retrievedAt as string,
    builtAt: row.builtAt as string, expiresAt: row.expiresAt as string, retentionBasis: row.retentionBasis as string,
    limitations: [...row.limitations as string[]], gaps: [...row.gaps as string[]], records, inputDigest,
    ...(photos && { photos }), ...(avatarPhotos.size && { avatarPhotos }),
    ...(Object.hasOwn(row, 'avatarUrls') && { avatarUrls }) };
}

const isGroup = (chatType: string) => chatType === 'group';
const sameKind = (a: string, b: string) => isGroup(a) === isGroup(b) && a !== 'unknown' && b !== 'unknown';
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

export interface NativeOverlap { exactChatId: number; participantIds: number; sameNames: number; shown: number }
type GraphRecord = GraphRecency['records'][number];
type Peer = { source: GraphRecency; record: GraphRecord; others: NativeChat['participants']; ids: string | null; names: string | null };
type PreserveSlot = (chat: Pick<GraphRecord, 'reportedChatId' | 'participants' | 'museReviewSlots'>, position: number) => boolean;
interface MergeReview { photoLinks?: PhotoLinks | null; selfLinks?: SelfLinks | null; peopleLinks?: PeopleLinks | null }

const participantIds = (members: NativeChat['participants']) =>
  members.length && members.every(member => member.id !== null) ? sorted(members.map(member => member.id)) : null;
const unique = <T>(rows: T[]) => rows.length === 1 ? rows[0] : undefined;

function facebookSlotPins({ photoLinks, selfLinks, peopleLinks }: MergeReview) {
  const mailboxes = new Set(peopleLinks?.mailboxReviewRefs), accounts = new Set<string>();
  const slots = new Map<string, Set<string | null>>();
  for (const person of peopleLinks?.people ?? []) {
    for (const member of person.members) if (member.source === 'messenger') {
      const ref = memberRef(member), names = slots.get(ref) ?? new Set<string | null>();
      names.add(member.participantName);
      slots.set(ref, names);
    }
    for (const key of person.identity?.accounts ?? []) accounts.add(key);
  }
  for (const rejection of peopleLinks?.rejections ?? []) {
    for (const key of rejection.accounts ?? []) accounts.add(key);
  }
  const photos = participantApprovals(photoLinks ?? null, 'messenger'), selves = participantApprovals(selfLinks ?? null, 'messenger');
  const approved = (chat: Parameters<PreserveSlot>[0], index: number) =>
    photos(chat.reportedChatId, chat.participants).has(index) || selves(chat.reportedChatId, chat.participants).has(index);
  return (chat: Parameters<PreserveSlot>[0], index: number, matching = false): boolean => {
    const { id, name } = chat.participants[index];
    const member = metaChatMember('messenger', chat, index);
    const slot = memberRef(member);
    return mailboxes.has(slot) || (matching ? !!slots.get(slot)?.has(name) || id === null && approved(chat, index) :
      slots.has(slot) || approved(chat, index)) ||
      id === null && (accounts.has(reviewAccountKey(member, participantKey('messenger', id))) || accounts.has(legacyChatReviewKey(member)));
  };
}

function facebookPositions(peer: Peer, chat: NativeChat, known: NativeChat['participants']): number[] {
  const positions = chat.participants.map(member => member.id === null ? -1 :
    known.findIndex(other => other.id === member.id));
  const used = new Set(positions.filter(index => index >= 0));
  for (const [index, member] of chat.participants.entries()) {
    if (positions[index] >= 0) continue;
    const name = fullName(member.name);
    if (name === null || chat.participants.filter(other => fullName(other.name) === name).length !== 1) continue;
    const match = unique(peer.others.flatMap((other, i) => fullName(other.name) === name ? [i] : []));
    if (match === undefined || used.has(match) || member.id && known[match].id) continue;
    positions[index] = match;
    used.add(match);
  }
  return positions.map(index => index < 0 ? -1 : peer.record.participants.indexOf(peer.others[index]));
}

function facebookMatches(peers: Peer[], chats: NativeChat[], preserveSlot?: PreserveSlot) {
  const knownRoster = (peer: Peer) => {
    const native = peer.record.nativePeerId;
    return native ? peer.others.map(member =>
      member === peer.record.participants[native.position] ? { ...member, id: member.id ?? native.id } : member) : peer.others;
  };
  const indexPeers = (keyOf: (peer: Peer) => string | null) => {
    const index = new Map<string, Peer[]>();
    for (const peer of peers) {
      const key = keyOf(peer);
      if (key === null) continue;
      const rows = index.get(key) ?? [];
      rows.push(peer);
      index.set(key, rows);
    }
    return index;
  };
  const byId = indexPeers(peer => peer.record.reportedChatId);
  const byMembers = indexPeers(peer => participantIds(knownRoster(peer)));
  const byRoster = indexPeers(peer => rosterNames(peer.others));
  type Match = { peer: Peer; basis: 'exactChatId' | 'participantIds' | 'sameNames'; positions: number[] };
  const matched = new Map<NativeChat, Match>(), claimed = new Set<Peer>();
  const compatible = (peer: Peer, chat: NativeChat) => sameKind(peer.record.chatType, chat.chatType) &&
    compatibleRoster(chat.participants, knownRoster(peer)) &&
    (localId(chat.reportedChatId) || localId(peer.record.reportedChatId) || chat.reportedChatId === peer.record.reportedChatId);

  function reserve(basis: Match['basis'], candidates: (chat: NativeChat) => Peer[]) {
    const proposals = new Map<Peer, { chat: NativeChat; positions: number[] }[]>();
    for (const chat of chats) {
      if (matched.has(chat)) continue;
      const peer = unique(candidates(chat).filter(peer => compatible(peer, chat)));
      if (!peer || claimed.has(peer)) continue;
      const positions = facebookPositions(peer, chat, knownRoster(peer));
      if (!isGroup(chat.chatType) && positions.includes(-1)) continue;
      if (positions.some((position, index) => preserveSlot?.(chat, index) && (position !== index ||
        peer.record.reportedChatId !== chat.reportedChatId ||
        peer.record.participants[position]?.id !== chat.participants[index].id ||
        peer.record.participants[position]?.name !== chat.participants[index].name))) continue;
      if (positions.some((position, index) => position >= 0 && peer.record.participants[position].name === null &&
        chat.participants[index].name !== null && preserveSlot?.(peer.record, position))) continue;
      const rows = proposals.get(peer) ?? [];
      rows.push({ chat, positions });
      proposals.set(peer, rows);
    }
    for (const [peer, rows] of proposals) if (rows.length === 1) {
      const [{ chat, positions }] = rows;
      matched.set(chat, { peer, positions, basis });
      claimed.add(peer);
    }
  }
  // Claim the strongest evidence across the whole export before considering weaker matches.
  reserve('exactChatId', chat => localId(chat.reportedChatId) ? [] : byId.get(chat.reportedChatId) ?? []);
  reserve('participantIds', chat => isGroup(chat.chatType) ? [] : byMembers.get(participantIds(chat.participants)) ?? []);
  reserve('sameNames', chat => {
    const roster = byRoster.get(rosterNames(chat.participants)) ?? [];
    if (!isGroup(chat.chatType)) return roster;
    const title = fullName(chat.threadTitle ?? null);
    return title === null ? [] : roster.filter(peer => fullName(peer.record.groupName ?? null) === title);
  });
  return matched;
}

function facebookGraphDays(chat: NativeChat) {
  return chat.chatType === 'one_to_one' ? chat.directActivityDays ?? [] : chat.activityDays ?? [];
}

function mergeFacebookThread(peer: Peer, chat: NativeChat, positions: number[], retrievedAt: string) {
  const match = peer.record;
  const prior = { latest: museContactAt(match), retrievedAt: match.latestSnapshotAt ?? peer.source.retrievedAt,
    participantCount: match.participants.length };
  match.participants = [...match.participants];
  positions = positions.map((position, index) => {
    const member = chat.participants[index];
    if (position < 0) return match.participants.push({ ...member }) - 1;
    const old = match.participants[position];
    // Existing names, IDs and positions are identity evidence for reviewed slots.
    if (old.name === null && member.name !== null) match.participants[position] = { ...old, name: member.name };
    return position;
  });
  match.participants = retainSocialHandles(match.participants, chat.participants);
  match.facebook = { chat, positions, prior, retrievedAt };
  if (isGroup(chat.chatType)) match.groupName ??= chat.threadTitle;
  const days = facebookGraphDays(chat);
  if (days.length) match.activityDays = [...new Set([...(match.activityDays ?? []), ...days])].sort();
  updateLatest(peer, days.at(-1) ?? null, retrievedAt, []);
}

// Map native members to Muse slots by ID, then by a name unique on both sides whose slot is unclaimed and has no conflicting ID.
function nativeRosterPositions(native: readonly { id: string | null; name: string | null }[],
  saved: readonly { id: string | null; name: string | null }[]): number[] {
  const positions = native.map(({ id }) => id === null ? -1 : saved.findIndex(other => other.id === id));
  const claimed = new Set(positions);
  return native.map(({ id, name }, index) => {
    const key = fullName(name);
    if (positions[index] >= 0 || key === null || native.filter(other => fullName(other.name) === key).length !== 1) return positions[index];
    const matches = saved.flatMap((other, position) => fullName(other.name) === key ? [position] : []);
    const slot = matches.length === 1 && !claimed.has(matches[0]) ? matches[0] : -1;
    return slot >= 0 && (id === null || saved[slot].id === null) ? slot : -1;
  });
}

function updateLatest({ record, source }: Peer, at: string | null, retrievedAt: string, positions?: number[]) {
  const prior = museContactAt(record);
  // A reconciled group dates members per roster, so the native date joins with the members it actually matched.
  if (at && record.museGroupRosters) {
    const members = positions?.filter(position => position >= 0) ?? record.museGroupRosters[0].positions;
    if (members.length) record.museGroupRosters = [...record.museGroupRosters, { at, retrievedAt, positions: members }];
  }
  if (at && (!prior || compareMuseInstants(at, prior) > 0)) {
    if (source.nativeProfile) record.reportedLatestSentAt = at;
    else record.lastActivityAt = at;
    record.latestSnapshotAt = retrievedAt;
  }
}

function overlapId(used: Set<string | null>, base: string): string {
  let suffix = 0, id = base;
  while (used.has(id)) id = `${base}-${++suffix}`;
  used.add(id);
  return id;
}

function retainFacebookSlots(peers: Peer[], chats: NativeChat[], pinned: ReturnType<typeof facebookSlotPins>,
  usedIds: Set<string | null>, peerIds: Set<string | null>) {
  const byId = new Map<string, Peer[]>();
  for (const peer of peers) if (peer.record.reportedChatId !== null) {
    const rows = byId.get(peer.record.reportedChatId) ?? [];
    rows.push(peer);
    byId.set(peer.record.reportedChatId, rows);
  }
  for (const chat of chats) {
    const id = chat.reportedChatId, collisions = byId.get(id);
    if (!collisions || !chat.participants.some((_, index) => pinned(chat, index, true))) continue;
    requireValue(!collisions.some(({ record }) => record.participants.some((_, index) => pinned(record, index, true))),
      'Reviewed Messenger chat slots collide. Reconcile the reviews before importing both sources.', 'native_meta_review_collision');
    for (const { source, record } of collisions) {
      source.inputDigest ??= hashJSON([source.source, source.retrievedAt, source.records]);
      record.reportedChatId = overlapId(usedIds, `local-overlap-${hashJSON([source.source, source.nativeProfile ?? 'muse', id]).slice(0, 32)}`);
    }
    peerIds.delete(id);
  }
}

function legacyMessengerTracking(before: readonly GraphRecency[], after: readonly GraphRecency[]) {
  const index = (sources: readonly GraphRecency[]) => {
    const records = new Map<string, { source: GraphRecency; record: GraphRecord; position: number } | null>();
    for (const source of sources) source.records.forEach((record, position) => {
      const key = record.reportedChatId == null ? `snapshot|${position}` : `reported|${record.reportedChatId}`;
      records.set(key, records.has(key) ? null : { source, record, position });
    });
    return records;
  };
  const capture = hashJSON(before);
  const keys = new Map<string, string>(), current = index(after);
  for (const [key, prior] of index(before)) {
    const next = current.get(key);
    if (!prior || !next || next.record.chatType !== prior.record.chatType ||
        next.source.nativeProfile !== prior.source.nativeProfile || next.source.retrievedAt !== prior.source.retrievedAt) continue;
    const id = prior.record.reportedChatId ?? null;
    if (id !== null && prior.record.chatType === 'one_to_one') continue;
    prior.record.participants.forEach((member, position) => {
      const other = next.record.participants[position];
      if (prior.record.museReviewSlots?.[position] || member.id !== null || !member.name ||
          !other || other.id !== member.id || other.name !== member.name) return;
      const ref = memberRef({ source: 'messenger', reportedChatId: id,
        ...(id === null && { snapshotChatIndex: prior.position }), participantIndex: position, participantName: member.name });
      keys.set(ref, hashJSON([capture, ref]));
    });
  }
  return keys;
}

// Native chats that are the same chat as a Muse-reported one are not shown twice. Exact chat or participant IDs merge the
// pair under one latest time. Facebook days can also enrich a uniquely matching roster without changing existing slots.
// Other export records carrying attributed activity stay independently reviewable when the evidence is name-only.
export function mergeNativeMeta(muse: readonly MuseRecency[], native: readonly NativeMetaInput[], review?: MergeReview) {
  requireValue(native.length <= MAX_NATIVE_META_INPUTS && new Set(native.map(source => source.profile)).size === native.length,
    'Choose at most one native export per profile.', 'native_meta_input_duplicate');
  const merged: GraphRecency[] = deduplicateMuseChats(muse.filter((source): source is Exclude<MuseRecency, { source: 'whatsapp' }> => source.source !== 'whatsapp')).map(source =>
    ({ ...source, records: source.records.map(record => ({ ...record })) }));
  const overlap = new Map<NativeMetaInput['profile'], NativeOverlap>();
  const sources: GraphRecency[] = [];
  const facebookInputs = native.filter(source => source.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE);
  for (const input of [...native.filter(source => source.profile !== FACEBOOK_ACCOUNTS_CENTER_PROFILE), ...facebookInputs]) {
    const facebook = input.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE;
    const counts: NativeOverlap = { exactChatId: 0, participantIds: 0, sameNames: 0, shown: 0 };
    const peers: Peer[] = [...merged, ...sources].filter(source => source.source === input.source).flatMap(source => {
      const self = new Set(source.selfIds ?? []);
      return source.records.map(record => {
        const current = record.museGroupRosters?.[0].positions;
        const others = current ? current.map(position => record.participants[position]) :
          record.participants.filter(participant => participant.id === null || !self.has(participant.id));
        return { source, record, others, ids: participantIds(others),
          names: others.every(member => member.name !== null) && others.length ? sorted(others.map(m => m.name)) : null };
      });
    });
    const peerIds = new Set(peers.map(peer => peer.record.reportedChatId));
    const usedIds = new Set([...peerIds, ...input.records.map(chat => chat.reportedChatId)]);
    let separateIndex = 0;
    const graphChatId = (id: string) => {
      if (!peerIds.has(id)) return id;
      if (facebook) return overlapId(usedIds, `local-overlap-${hashJSON([input.profile, input.accountId, id]).slice(0, 32)}`);
      let key: string;
      do { key = `local-overlap-${++separateIndex}`; } while (usedIds.has(key));
      usedIds.add(key);
      return key;
    };
    const pins = review && facebookSlotPins(review);
    const matches = facebook ? facebookMatches(peers, input.records, pins) : null;
    // Chart-only drafts on ID-less peer slots use the pre-merge capture key.
    for (const { peer: { source } } of matches?.values() ?? []) {
      source.inputDigest ??= hashJSON([source.source, source.retrievedAt, source.records]);
    }
    if (matches && pins) retainFacebookSlots(peers, input.records.filter(chat => !matches.has(chat)), pins, usedIds, peerIds);
    const records = input.records.map(chat => {
      if (matches) {
        const match = matches.get(chat);
        if (match) {
          mergeFacebookThread(match.peer, chat, match.positions, input.retrievedAt);
          counts[match.basis]++;
          return null;
        }
        counts.shown++;
        return chat;
      }
      const ids = participantIds(chat.participants);
      const names = chat.participants.length && chat.participants.every(member => member.name !== null) ?
        sorted(chat.participants.map(member => member.name)) : null;
      const sameChat = unique(peers
        .filter(peer => !chat.reportedChatId.startsWith('local-') &&
        peer.record.reportedChatId === chat.reportedChatId && sameKind(peer.record.chatType, chat.chatType)));
      const conflictingPeer = chat.chatType === 'one_to_one' && ids !== null && sameChat?.ids != null && ids !== sameChat.ids;
      const byId = conflictingPeer ? undefined : sameChat;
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
        if (input.source === 'instagram' && chat.chatType === 'one_to_one' && match.others.length === 1) {
          if (chat.instagramUsernameKey) match.record.instagramUsernameKey = chat.instagramUsernameKey;
          if (isStableInstagramThreadId(chat.reportedChatId))
            (match.record.instagramNativeThreadIds ??= []).push(chat.reportedChatId);
        }
        const nativeId = chat.chatType === 'one_to_one' ? chat.participants[0]?.id : null;
        if (byId && nativeId && match.others.length === 1 && match.others[0].id === null) {
          // Retain conflict evidence without changing the original Muse participant slot or review identity.
          match.record.nativePeerId = { position: match.record.participants.indexOf(match.others[0]), id: nativeId };
        }
        match.record.participants = retainSocialHandles(match.record.participants, chat.participants);
        if (byId && chat.groupPhoto) byId.record.groupPhoto = input.photos?.get(chat.groupPhoto);
        updateLatest(match, chat.reportedLatestSentAt, input.retrievedAt, byId ? nativeRosterPositions(chat.participants, byId.record.participants) : undefined);
        if (byId) counts.exactChatId++; else counts.participantIds++;
        return null;
      }
      const mergingMessenger = input.source === 'messenger' && facebookInputs.length > 0;
      const sameNames = !conflictingPeer && !chat.instagramUsernameKey && !chat.directEvents?.length &&
        !chat.groupPhoto && !chat.groupParticipation ? unique(peers.filter(peer => names !== null && peer.names === names &&
          sameKind(peer.record.chatType, chat.chatType) && (ids === null || peer.ids === ids) &&
          (!mergingMessenger || (localId(chat.reportedChatId) || localId(peer.record.reportedChatId)) &&
            (!isGroup(chat.chatType) || !!chat.groupName && fullName(chat.groupName) === fullName(peer.record.groupName ?? null))))) : undefined;
      if (sameNames) {
        if (mergingMessenger) updateLatest(sameNames, chat.reportedLatestSentAt, input.retrievedAt);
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
        participants: chat.participants.map(member => ({ ...member })),
        reportedLatestSentAt: facebook && chat.chatType === 'one_to_one' ? facebookGraphDays(chat).at(-1) ?? null : chat.reportedLatestSentAt,
        // Protected export folder IDs survive imports; overlap aliases below the projection boundary do not.
        ...(isGroup(chat.chatType) && /^local-[a-f0-9]{32}$/.test(chat.reportedChatId) && !peerIds.has(chat.reportedChatId) &&
          { nativeLocalGroupKey: hashJSON([input.source, input.profile, input.accountId, chat.reportedChatId]) }),
        ...(chat.instagramUsernameKey && { instagramUsernameKey: chat.instagramUsernameKey }),
        ...(chat.directEvents && { directEvents: chat.directEvents }),
        ...(chat.groupParticipation && { groupParticipation: chat.groupParticipation }),
        ...(chat.groupName && { groupName: chat.groupName }),
        ...(chat.threadTitle && isGroup(chat.chatType) && { groupName: chat.threadTitle }),
        ...(facebook && { activityDays: facebookGraphDays(chat),
          facebook: { chat, positions: chat.participants.map((_, index) => index), retrievedAt: input.retrievedAt } }),
        ...(chat.groupPhoto && { groupPhoto: input.photos?.get(chat.groupPhoto) }),
        nativeEvidenceVerified: false as const })),
      ...(input.avatarPhotos && { avatarPhotos: new Map([...input.avatarPhotos].flatMap(([id, file]) => {
        const photo = input.photos?.get(file);
        return photo ? [[id, photo] as const] : [];
      })) }),
      gaps: [...input.gaps] });
  }
  const graph = [...merged, ...sources];
  if (facebookInputs.length) {
    const before = mergeNativeMeta(muse.filter(source => source.source === 'messenger'),
      native.filter(input => input.source === 'messenger' && input.profile !== FACEBOOK_ACCOUNTS_CENTER_PROFILE), review).graph;
    const after = graph.filter(source => source.source === 'messenger');
    const facebook = after.find(source => source.nativeProfile === FACEBOOK_ACCOUNTS_CENTER_PROFILE);
    if (facebook) facebook.legacyTrackingKeys = legacyMessengerTracking(before, after);
  }
  return { graph, overlap };
}
