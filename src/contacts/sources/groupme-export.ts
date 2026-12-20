import { exactName, metaCheck, nativeId, type Member, type MessageMetadata, type Shard, type ShardLocation } from './native-meta-profiles.ts';

// Candidate `groupme-export-v1`: GroupMe web Export Data ZIP. Groups are `<group_id>/conversation.json` +
// `message.json`; DMs are `<user_id>_<user_id>/message.json`, whose other files stay unread like likes/,
// gallery/, poll.json, calendar.json and device/. `profile/profile.json` supplies only the owner's user ID.
// Only allow-listed IDs, times, sender roles, mute state, display names and avatar URLs are copied; message
// text, attachments, likes, reactions and contact details are never read into metadata.
const ID = /^[1-9]\d{0,19}$/;
const ENTRY = /^([1-9]\d{0,19})(?:_([1-9]\d{0,19}))?\/(conversation|message)\.json$/;
const PROFILE = 'profile/profile.json';
const MAX_MEMBERS = 5000;
const MAX_SECONDS = 253402300799;
const MAX_AVATAR_URL = 4096;
const AVATAR_FIELDS = ['image_url', 'avatar_url'] as const;
const AVATAR_CDN = 'i.groupme.com';
const PRIVATE_AVATAR_QUERY_KEY = /(?:token|auth|password|cookie|credential|secret|key|signature|(?:^|[-_])sig(?:$|[-_])|^x-(?:amz|goog)-|^policy$|^expires?$|^expiry$)/i;
const SLIM_MESSAGE = ['id', 'created_at', 'group_id', 'conversation_id', 'sender_id', 'user_id', 'recipient_id',
  'sender_type', 'system', 'deleted_at', 'name'] as const;

interface Folder { kind: 'group' | 'direct'; threadId: string; pair: string[] }
interface GroupMember { nativeId: string; name: string | null; nickname: string | null }
interface Roster { members: GroupMember[]; muted: Set<string>; mutedUntil: number | null; groupName: string | null }
interface OtherUser { nativeId: string; name: string | null }
interface SavedFolder { roster?: Roster; otherUser?: OtherUser; messages?: MessageMetadata[];
  avatars?: { id: string; urls: string[] }[]; groupImage?: string }
interface NameCandidate { name: string; at: string | null; thread: string }
export interface GroupMeShard { name: string; location: ShardLocation;
  shard: Omit<Shard, 'messages'> & { messages: MessageMetadata[] }; groupName?: string; groupImage?: string }

function groupMeId(value: unknown): string {
  const id = nativeId(value);
  metaCheck(id !== null && ID.test(id), 'groupme_invalid_id');
  return id;
}

function record(value: unknown): Record<string, unknown> {
  metaCheck(value !== null && typeof value === 'object' && !Array.isArray(value), 'groupme_unsupported_shape');
  return value as Record<string, unknown>;
}

function displayName(value: unknown): string | null {
  const name = exactName(value)?.trim() ?? '';
  return name || null;
}

function avatarUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > MAX_AVATAR_URL || value.trim() !== value ||
      /[\u0000-\u0020\u007f\\#]/.test(value) || !/^https?:\/\/[^/?@]+(?:[/?]|$)/i.test(value)) return null;
  let url: URL;
  try { url = new URL(value); } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return null;
  }
  if (url.username || url.password || url.port ||
      [...url.searchParams.keys()].some(key => PRIVATE_AVATAR_QUERY_KEY.test(key))) return null;
  if (url.protocol === 'http:' && url.hostname === AVATAR_CDN) {
    url.protocol = 'https:';
    if (url.href.length > MAX_AVATAR_URL) return null;
  }
  return url.protocol === 'https:' ? url : null;
}

function avatarFields(row: Record<string, unknown>, cdnUrls?: string[]) {
  const fields: Partial<Record<typeof AVATAR_FIELDS[number], string | null>> = {};
  let dropped = 0;
  for (const key of AVATAR_FIELDS) {
    const value = row[key];
    if (value == null || value === '') continue;
    const url = avatarUrl(value);
    if (url === null) {
      fields[key] = null;
      dropped++;
    } else {
      fields[key] = typeof value === 'string' && /^https:/i.test(value) ? value : url.href;
      if (url.hostname === AVATAR_CDN) cdnUrls?.push(url.href);
    }
  }
  return { fields, dropped };
}

function slimAvatars(row: Record<string, unknown>, onDrop: (count: number) => void) {
  const { fields, dropped } = avatarFields(row);
  if (dropped === 0) return fields;
  onDrop(dropped);
  // Carry counts into the pinned ZIP without retaining the rejected values.
  return { ...fields, dropped_avatar_urls: dropped };
}

// DM folder and conversation ID order is undocumented, so a pair is an unordered set.
const pairKey = (pair: readonly string[]) => [...pair].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1).join('+');

export function groupMeEntry(name: string): { folder: string; file: 'conversation' | 'message' | 'profile' } | undefined {
  if (name === PROFILE) return { folder: 'profile', file: 'profile' };
  const match = ENTRY.exec(name);
  if (!match) return undefined;
  return { folder: match[2] === undefined ? match[1] : `${match[1]}_${match[2]}`, file: match[3] as 'conversation' | 'message' };
}

function folderOf(name: string): Folder {
  const [first, second] = name.split('_');
  if (second === undefined) return { kind: 'group', threadId: first, pair: [] };
  metaCheck(first !== second, 'groupme_unsupported_shape');
  return { kind: 'direct', threadId: pairKey([first, second]), pair: [first, second] };
}

function seconds(value: unknown): number {
  metaCheck(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_SECONDS, 'groupme_timestamp');
  return value;
}

function readRoster(value: unknown, folder: Folder): Roster {
  const row = record(value);
  for (const key of ['id', 'group_id']) {
    metaCheck(row[key] == null || groupMeId(row[key]) === folder.threadId, 'groupme_thread_mismatch');
  }
  metaCheck(Array.isArray(row.members) && row.members.length <= MAX_MEMBERS, 'groupme_unsupported_shape');
  const muted = new Set<string>();
  const members = (row.members as unknown[]).map(value => {
    const member = record(value), id = groupMeId(member.user_id);
    metaCheck(member.muted == null || typeof member.muted === 'boolean', 'groupme_unsupported_shape');
    if (member.muted === true) muted.add(id);
    return { nativeId: id, name: displayName(member.name), nickname: displayName(member.nickname) };
  });
  metaCheck(new Set(members.map(member => member.nativeId)).size === members.length, 'groupme_unsupported_shape');
  // Indefinite mutes use a far-future sentinel beyond any calendar date; it is only compared, never shown as a time.
  metaCheck(row.muted_until == null || Number.isSafeInteger(row.muted_until) && (row.muted_until as number) >= 0,
    'groupme_unsupported_shape');
  const title = typeof row.name === 'string' && row.name.length <= 256 &&
    !/[\u0000-\u001f\u007f]/.test(row.name) ? row.name.trim() : '';
  return { members, muted, groupName: title || null,
    mutedUntil: row.muted_until == null ? null : row.muted_until as number };
}

function readOtherUser(value: unknown, folder: Folder): OtherUser | undefined {
  const row = record(value);
  if (row.other_user == null) return undefined;
  const other = record(row.other_user), nativeId = groupMeId(other.id);
  metaCheck(folder.pair.includes(nativeId), 'groupme_dm_endpoint');
  return { nativeId, name: displayName(other.name) };
}

function optionalId(value: unknown): string | null {
  return value == null ? null : groupMeId(value);
}

function readGroupMeMessage(value: unknown, folder: Folder, asOf: string | null): MessageMetadata {
  const row = record(value);
  const id = groupMeId(row.id);
  const occurredAt = new Date(seconds(row.created_at) * 1000).toISOString();
  metaCheck(asOf === null || occurredAt <= asOf, 'groupme_timestamp');
  metaCheck((row.system == null || typeof row.system === 'boolean') &&
    (row.sender_type == null || typeof row.sender_type === 'string') &&
    (row.event == null || typeof row.event === 'object' && !Array.isArray(row.event)), 'groupme_unsupported_shape');
  if (folder.kind === 'group') metaCheck(row.group_id == null || groupMeId(row.group_id) === folder.threadId,
    'groupme_thread_mismatch');
  else metaCheck(row.conversation_id == null || typeof row.conversation_id === 'string' &&
    pairKey(row.conversation_id.split('+').map(groupMeId)) === folder.threadId, 'groupme_thread_mismatch');
  // Only `user` rows without events are messages; system, service, bot, event and deleted rows are not activity.
  if (row.sender_type !== 'user' || row.system === true || row.event != null) {
    return { nativeId: id, sender: { name: null, nativeId: null }, recipients: [], occurredAt, kind: 'unsupported' };
  }
  const senderId = optionalId(row.sender_id), userId = optionalId(row.user_id);
  metaCheck(senderId === null || userId === null || senderId === userId, 'groupme_sender_conflict');
  const sender = senderId ?? userId;
  // Group rows never carry pairwise recipients; a DM recipient must be the pair's other endpoint.
  const recipients = folder.kind === 'direct' && row.recipient_id != null ? [groupMeId(row.recipient_id)] : [];
  if (folder.kind === 'direct') metaCheck((sender === null || folder.pair.includes(sender)) &&
    recipients.every(recipient => recipient !== sender && folder.pair.includes(recipient)), 'groupme_dm_endpoint');
  // A deleted stub keeps its original sender and time but, like Meta's unsent rows, is not cadence evidence.
  metaCheck(row.deleted_at == null || typeof row.deleted_at === 'number', 'groupme_unsupported_shape');
  return { nativeId: id, sender: { name: sender === null ? null : displayName(row.name), nativeId: sender }, recipients, occurredAt,
    kind: row.deleted_at == null ? 'message' : 'unsent' };
}

function pick(row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
}

// Metadata-only copy of one selected export file in GroupMe's own layout; the retrieval workflow keeps originals by default.
// Event payloads keep only their type; every other key is dropped.
export function slimGroupMeFile(name: string, value: unknown, onDrop: (count: number) => void = () => {}): unknown {
  const entry = groupMeEntry(name);
  metaCheck(entry, 'groupme_unsupported_shape');
  if (entry.file === 'profile') return { id: groupMeId(record(value).id) };
  if (entry.file === 'conversation') {
    const row = record(value);
    if (folderOf(entry.folder).kind === 'direct') {
      const otherUser = readOtherUser(row, folderOf(entry.folder));
      if (otherUser === undefined) return {};
      return { other_user: { id: otherUser.nativeId,
        ...(otherUser.name === null ? {} : { name: otherUser.name }), ...slimAvatars(record(row.other_user), onDrop) } };
    }
    const roster = readRoster(row, folderOf(entry.folder));
    return { ...pick(row, ['id', 'group_id', 'muted_until']), ...(roster.groupName && { name: roster.groupName }),
      ...slimAvatars({ image_url: row.image_url }, onDrop),
      members: (row.members as unknown[]).map((value, index) => {
        const member = record(value), parsed = roster.members[index], slim: Record<string, unknown> = {
          user_id: parsed.nativeId
        };
        if (member.muted != null) slim.muted = member.muted;
        if (parsed.name !== null) slim.name = parsed.name;
        if (parsed.nickname !== null) slim.nickname = parsed.nickname;
        return { ...slim, ...slimAvatars(member, onDrop) };
      }) };
  }
  metaCheck(Array.isArray(value), 'groupme_unsupported_shape');
  const folder = folderOf(entry.folder);
  return value.map(item => {
    const row = record(item), parsed = readGroupMeMessage(row, folder, null), slim = pick(row, SLIM_MESSAGE);
    if (parsed.sender.name === null) delete slim.name;
    else slim.name = parsed.sender.name;
    if (row.event != null) {
      const type = record(row.event).type;
      slim.event = { type: typeof type === 'string' && /^[a-z0-9_.]{1,80}$/.test(type) ? type : null };
    }
    return { ...slim, ...slimAvatars(row, onDrop) };
  });
}

// Projects each selected file as it is read so message bodies are not retained while sibling files are pending.
// Groups the owner has muted (member flag or a future muted_until) are excluded and only counted.
export function groupMeFolders(asOf: string | null, maxRecords: number, includeAvatars = false) {
  const folders = new Map<string, SavedFolder>();
  let records = 0, self: string | null = null, excluded = 0, droppedAvatars = 0;
  const readAvatars = (row: Record<string, unknown>, collect = false) => {
    const urls: string[] = [];
    droppedAvatars += avatarFields(row, collect ? urls : undefined).dropped;
    const carried = row.dropped_avatar_urls;
    if ((carried === 1 || carried === 2) && carried <= AVATAR_FIELDS.filter(key => row[key] === null).length) {
      droppedAvatars += carried;
    }
    return urls;
  };
  const muted = ({ roster }: SavedFolder) => roster !== undefined &&
    (self !== null && roster.muted.has(self) || roster.mutedUntil !== null && roster.mutedUntil * 1000 > (asOf === null ? Date.now() : Date.parse(asOf)));
  return {
    add(name: string, value: unknown): void {
      const entry = groupMeEntry(name);
      metaCheck(entry, 'groupme_unsupported_shape');
      if (entry.file === 'profile') {
        self = groupMeId(record(value).id);
        return;
      }
      const folder = folderOf(entry.folder), saved = folders.get(entry.folder) ?? {};
      if (entry.file === 'conversation') {
        if (folder.kind === 'group') {
          saved.roster = readRoster(value, folder);
          records += saved.roster.members.length;
          const members = saved.roster.members, group = record(value);
          [saved.groupImage] = readAvatars({ image_url: group.image_url,
            dropped_avatar_urls: group.dropped_avatar_urls }, includeAvatars);
          const avatars = (group.members as unknown[]).map((row, index) =>
            ({ id: members[index].nativeId, urls: readAvatars(record(row), includeAvatars) }));
          if (includeAvatars) saved.avatars = avatars;
        } else {
          saved.otherUser = readOtherUser(value, folder);
          if (saved.otherUser) {
            const urls = readAvatars(record(record(value).other_user), includeAvatars);
            if (includeAvatars) saved.avatars = [{ id: saved.otherUser.nativeId, urls }];
          }
        }
      } else {
        metaCheck(Array.isArray(value), 'groupme_unsupported_shape');
        saved.messages = value.map(row => {
          const message = readGroupMeMessage(row, folder, asOf);
          readAvatars(record(row));
          return message;
        });
        records += saved.messages.length;
      }
      metaCheck(records <= maxRecords, 'native_meta_record_limit');
      folders.set(entry.folder, saved);
    },
    shards(): GroupMeShard[] {
      const accountNames = new Map<string, NameCandidate>(), nicknames = new Map<string, NameCandidate>(),
        senderNames = new Map<string, NameCandidate>();
      const latestInThread = new Map<string, string>();
      const compareCandidates = (a: NameCandidate, b: NameCandidate) =>
        (b.at ?? '').localeCompare(a.at ?? '') || a.thread.localeCompare(b.thread) || a.name.localeCompare(b.name);
      const addName = (into: Map<string, NameCandidate>, id: string, name: string | null, at: string | null, thread: string) => {
        if (name === null) return;
        const candidate = { name, at, thread }, previous = into.get(id);
        if (previous === undefined || compareCandidates(candidate, previous) < 0) into.set(id, candidate);
      };
      for (const [thread, saved] of folders) {
        const messages = saved.messages ?? [];
        const latestUsers = new Map<string, string>();
        for (const message of messages) {
          if (message.kind === 'message' && message.occurredAt !== null &&
              (latestInThread.get(thread) === undefined || message.occurredAt > latestInThread.get(thread)!)) {
            latestInThread.set(thread, message.occurredAt);
          }
          const id = message.sender.nativeId;
          if (id !== null && message.kind === 'message' && message.occurredAt !== null) {
            if (latestUsers.get(id) === undefined || message.occurredAt > latestUsers.get(id)!) {
              latestUsers.set(id, message.occurredAt);
            }
            addName(senderNames, id, message.sender.name, message.occurredAt, thread);
          }
        }
        for (const member of saved.roster?.members ?? []) {
          addName(accountNames, member.nativeId, member.name, latestInThread.get(thread) ?? null, thread);
          addName(nicknames, member.nativeId, member.nickname,
            latestUsers.get(member.nativeId) ?? latestInThread.get(thread) ?? null, thread);
        }
        if (saved.otherUser) {
          addName(accountNames, saved.otherUser.nativeId, saved.otherUser.name, latestInThread.get(thread) ?? null, thread);
        }
      }
      const latestName = (candidate: NameCandidate | undefined): string | null => candidate?.name ?? null;
      const ids = new Set<string>();
      for (const [thread, saved] of folders) {
        const folder = folderOf(thread);
        folder.pair.forEach(id => ids.add(id));
        saved.roster?.members.forEach(member => ids.add(member.nativeId));
        saved.messages?.forEach(message => { if (message.sender.nativeId !== null) ids.add(message.sender.nativeId); });
      }
      const names = new Map([...ids].map(id => [id, latestName(accountNames.get(id)) ??
        latestName(nicknames.get(id)) ?? latestName(senderNames.get(id))]));
      // muted_until is already the owner's setting; the per-member flag needs the owner's user ID.
      excluded = 0;
      return [...folders].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).flatMap(([name, saved]) => {
        if (muted(saved)) {
          excluded++;
          return [];
        }
        const folder = folderOf(name);
        const roster = folder.kind === 'direct' ? folder.pair.map((id): Member => ({ name: names.get(id) ?? null, nativeId: id })) :
          saved.roster?.members.map(member => ({ name: names.get(member.nativeId) ?? null, nativeId: member.nativeId })) ?? [];
        return [{ name, location: { thread: name, part: 1 },
          ...(saved.roster?.groupName && { groupName: saved.roster.groupName }),
          ...(saved.groupImage && { groupImage: saved.groupImage }), shard: { nativeId: folder.threadId,
          marker: folder.kind, roster, messages: saved.messages ?? [] } }];
      });
    },
    avatars(): Map<string, string[]> {
      const avatars = new Map<string, Set<string>>();
      // Prefer the direct-peer reference to group-specific avatars, then use stable folder order.
      for (const [, saved] of [...folders].sort(([a], [b]) =>
        Number(b.includes('_')) - Number(a.includes('_')) || a.localeCompare(b))) {
        if (muted(saved)) continue;
        for (const { id, urls } of saved.avatars ?? []) {
          if (id === self || urls.length === 0) continue;
          const known = avatars.get(id) ?? new Set<string>();
          urls.forEach(url => known.add(url));
          avatars.set(id, known);
        }
      }
      return new Map([...avatars].map(([id, urls]) => [id, [...urls]]));
    },
    excluded: () => excluded,
    droppedAvatars: () => droppedAvatars,
    owner: (): string | null => self,
    selfKnown: () => self !== null
  };
}
