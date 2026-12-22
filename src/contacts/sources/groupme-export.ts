import { exactName, metaCheck, nativeId, nativeRecord, strictNativeShape, type NativeShape,
  type Member, type MessageMetadata, type Shard, type ShardLocation } from './native-meta-profiles.ts';

// Candidate `groupme-export-v1`: GroupMe web Export Data ZIP. Groups are `<group_id>/conversation.json` +
// `message.json`; DMs are `<user_id>_<user_id>/message.json`, whose other files stay unread like likes/,
// gallery/, poll.json, calendar.json and device/. `profile/profile.json` supplies only the owner's user ID.
// Only allow-listed IDs, times, sender roles, mute state, display names and avatar URLs are copied; message
// text, attachments, likes, reactions and contact details are never read into metadata.
const ID = /^[1-9]\d{0,19}$/;
const ENTRY = /^([1-9]\d{0,19})(?:_([1-9]\d{0,19}))?\/(conversation|message)\.json$/;
const PROFILE = 'profile/profile.json';
export const SLIM_NAME_COUNT = 'heartbeat_normalized_names';
const SHAPE = 'groupme_unsupported_shape';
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
  avatars?: { id: string; urls: string[] }[]; groupImages?: string[] }
interface NameCandidate { name: string; at: string | null; thread: string }
export interface GroupMeShard { name: string; location: ShardLocation;
  shard: Omit<Shard, 'messages'> & { messages: MessageMetadata[] }; groupName?: string; groupImage?: string }

function groupMeId(value: unknown, shape: NativeShape, field: string): string | null {
  const id = nativeId(value, shape, field);
  if (id !== null && ID.test(id)) return id;
  if (id !== null || value == null) shape.check(false, field, 'groupme_invalid_id');
  return null;
}

function record(value: unknown): Record<string, unknown> {
  return nativeRecord(value, strictNativeShape, 'record', SHAPE)!;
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

export function groupMePortraitUrl(value: unknown): string | null {
  const url = avatarUrl(value);
  return url?.hostname === AVATAR_CDN && !url.search && url.pathname !== '/' &&
    !/^\/[a-f0-9]+$/i.test(url.pathname) &&
    !/\/default(?:[-_]?(?:avatar|profile|user)(?:[-_](?:image|photo|picture))?)?(?:\.[a-z]+)?\/?$/i.test(url.pathname)
    ? url.href : null;
}

function avatarFields(row: Record<string, unknown>, cdnUrls?: string[], issues?: NativeShape, prefix = '') {
  const fields: Partial<Record<typeof AVATAR_FIELDS[number], string | null>> = {};
  let dropped = 0;
  for (const key of AVATAR_FIELDS) {
    const value = row[key];
    if (value == null || value === '') continue;
    const url = avatarUrl(value);
    if (url === null) {
      fields[key] = null;
      dropped++;
      issues?.issue(`${prefix}${key}`, 'groupme_avatar_url');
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

function folderOf(name: string, shape = strictNativeShape): Folder {
  const [first, second] = name.split('_');
  if (second === undefined) return { kind: 'group', threadId: first, pair: [] };
  shape.check(first !== second, 'folder', SHAPE);
  return { kind: 'direct', threadId: pairKey([first, second]), pair: [first, second] };
}

function readRoster(row: Record<string, unknown>, folder: Folder, rules: NativeShape, names?: NativeShape): Roster {
  for (const key of ['id', 'group_id']) {
    if (row[key] == null) continue;
    const id = groupMeId(row[key], rules, `conversation.${key}`);
    if (id !== null) rules.check(id === folder.threadId, `conversation.${key}`, 'groupme_thread_mismatch');
  }
  const membersInput = Array.isArray(row.members) ? row.members as unknown[] : null;
  rules.check(membersInput !== null && membersInput.length <= MAX_MEMBERS, 'members', SHAPE);
  const muted = new Set<string>(), seen = new Set<string>();
  const members = (membersInput ?? []).flatMap((value): GroupMember[] => {
    const member = nativeRecord(value, rules, 'members', SHAPE);
    if (member === null) return [];
    const id = groupMeId(member.user_id, rules, 'members.user_id');
    rules.check(member.muted == null || typeof member.muted === 'boolean', 'members.muted', SHAPE);
    const name = exactName(member.name, names, 'members.name'), nickname = exactName(member.nickname, names, 'members.nickname');
    if (id === null) return [];
    rules.check(!seen.has(id), 'members.user_id', SHAPE);
    seen.add(id);
    if (member.muted === true) muted.add(id);
    return [{ nativeId: id, name, nickname }];
  });
  // Indefinite mutes use a far-future sentinel beyond any calendar date; it is only compared, never shown as a time.
  const mutedUntil = typeof row.muted_until === 'number' && Number.isSafeInteger(row.muted_until) &&
    row.muted_until >= 0 ? row.muted_until : null;
  rules.check(row.muted_until == null || mutedUntil !== null, 'muted_until', SHAPE);
  return { members, muted, groupName: exactName(row.name, names, 'conversation.name'), mutedUntil };
}

function readOtherUser(row: Record<string, unknown>, folder: Folder, rules: NativeShape, names?: NativeShape): OtherUser | undefined {
  if (row.other_user == null) return undefined;
  const other = nativeRecord(row.other_user, rules, 'other_user', SHAPE);
  if (other === null) return undefined;
  const nativeId = groupMeId(other.id, rules, 'other_user.id'), name = exactName(other.name, names, 'other_user.name');
  if (nativeId === null) return undefined;
  rules.check(folder.pair.includes(nativeId), 'other_user.id', 'groupme_dm_endpoint');
  return { nativeId, name };
}

function readGroupMeMessage(row: Record<string, unknown>, folder: Folder, asOf: string | null, rules: NativeShape,
  names?: NativeShape): MessageMetadata {
  const id = groupMeId(row.id, rules, 'messages.id'), seconds = row.created_at;
  const occurredAt = typeof seconds === 'number' && Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= MAX_SECONDS
    ? new Date(seconds * 1000).toISOString() : null;
  rules.check(occurredAt !== null && (asOf === null || occurredAt <= asOf), 'messages.created_at', 'groupme_timestamp');
  rules.check(row.system == null || typeof row.system === 'boolean', 'messages.system', SHAPE);
  const senderTypeValid = row.sender_type == null || typeof row.sender_type === 'string';
  rules.check(senderTypeValid, 'messages.sender_type', SHAPE);
  const event = row.event !== null && typeof row.event === 'object' && !Array.isArray(row.event);
  rules.check(row.event == null || event, 'messages.event', SHAPE);
  if (folder.kind === 'group' && row.group_id != null) {
    const group = groupMeId(row.group_id, rules, 'messages.group_id');
    if (group !== null) rules.check(group === folder.threadId, 'messages.group_id', 'groupme_thread_mismatch');
  } else if (folder.kind === 'direct' && row.conversation_id != null) {
    const field = 'messages.conversation_id';
    if (typeof row.conversation_id === 'string') {
      const ids = row.conversation_id.split('+').map(value => groupMeId(value, rules, field));
      if (ids.every((id): id is string => id !== null))
        rules.check(pairKey(ids) === folder.threadId, field, 'groupme_thread_mismatch');
    } else rules.check(false, field, 'groupme_thread_mismatch');
  }
  // Only `user` rows without events are messages; system, service, bot, event and deleted rows are not activity.
  if (senderTypeValid && row.sender_type !== 'user' || row.system === true || event) {
    return { nativeId: id, sender: { name: null, nativeId: null }, recipients: [], occurredAt, kind: 'unsupported' };
  }
  const senderId = row.sender_id == null ? null : groupMeId(row.sender_id, rules, 'messages.sender_id');
  const userId = row.user_id == null ? null : groupMeId(row.user_id, rules, 'messages.user_id');
  rules.check(senderId === null || userId === null || senderId === userId, 'messages.sender_id', 'groupme_sender_conflict');
  const sender = senderId ?? userId;
  // Group rows never carry pairwise recipients; a DM recipient must be the pair's other endpoint.
  const recipient = folder.kind === 'direct' && row.recipient_id != null
    ? groupMeId(row.recipient_id, rules, 'messages.recipient_id') : null;
  if (folder.kind === 'direct') {
    rules.check(sender === null || folder.pair.includes(sender), senderId === null ? 'messages.user_id' : 'messages.sender_id',
      'groupme_dm_endpoint');
    rules.check(recipient === null || recipient !== sender && folder.pair.includes(recipient), 'messages.recipient_id',
      'groupme_dm_endpoint');
  }
  // A deleted stub keeps its original sender and time but, like Meta's unsent rows, is not cadence evidence.
  rules.check(row.deleted_at == null || typeof row.deleted_at === 'number', 'messages.deleted_at', SHAPE);
  const name = exactName(row.name, names, 'messages.name');
  return { nativeId: id, sender: { name: sender === null ? null : name, nativeId: sender },
    recipients: recipient === null ? [] : [recipient], occurredAt,
    kind: row.deleted_at == null ? 'message' : 'unsent' };
}

function pick(row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
}

// Metadata-only copy of one selected export file in GroupMe's own layout; the retrieval workflow keeps originals by default.
// Event payloads keep only their type; every other key is dropped.
export function slimGroupMeFile(name: string, value: unknown, onDrop: (count: number) => void = () => {},
  names?: NativeShape): unknown {
  const entry = groupMeEntry(name);
  metaCheck(entry, 'groupme_unsupported_shape');
  if (entry.file === 'profile') return { id: groupMeId(record(value).id, strictNativeShape, 'profile.id') };
  if (entry.file === 'conversation') {
    const row = record(value), folder = folderOf(entry.folder);
    if (folder.kind === 'direct') {
      const otherUser = readOtherUser(row, folder, strictNativeShape, names);
      if (otherUser === undefined) return {};
      return { other_user: { id: otherUser.nativeId,
        ...(otherUser.name === null ? {} : { name: otherUser.name }), ...slimAvatars(record(row.other_user), onDrop) } };
    }
    const roster = readRoster(row, folder, strictNativeShape, names);
    return { ...pick(row, ['id', 'group_id', 'muted_until']), ...(roster.groupName && { name: roster.groupName }),
      ...slimAvatars(row, onDrop),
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
    const row = record(item), parsed = readGroupMeMessage(row, folder, null, strictNativeShape, names), slim = pick(row, SLIM_MESSAGE);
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
export function groupMeFolders(asOf: string | null, maxRecords: number, includeAvatars = false, shape?: NativeShape) {
  const rules = shape ?? strictNativeShape;
  const folders = new Map<string, SavedFolder>();
  let records = 0, self: string | null = null, excluded = 0, droppedAvatars = 0;
  const readAvatars = (row: Record<string, unknown>, collect: boolean, prefix: string) => {
    const urls: string[] = [];
    droppedAvatars += avatarFields(row, collect ? urls : undefined, shape?.checking ? shape : undefined, prefix).dropped;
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
        const row = nativeRecord(value, rules, 'profile', SHAPE);
        if (row !== null) self = groupMeId(row.id, rules, 'profile.id');
        return;
      }
      const folder = folderOf(entry.folder, rules), saved = folders.get(entry.folder) ?? {};
      if (entry.file === 'conversation') {
        const group = nativeRecord(value, rules, 'conversation', SHAPE);
        if (group === null) return;
        if (folder.kind === 'group') {
          const roster = readRoster(group, folder, rules, shape);
          saved.roster = roster;
          records += Array.isArray(group.members) ? group.members.length : 0;
          saved.groupImages = readAvatars(group, includeAvatars, 'conversation.');
          if (Array.isArray(group.members)) {
            const avatars = (group.members as unknown[]).flatMap((value, index) => {
              if (value === null || typeof value !== 'object' || Array.isArray(value)) return [];
              const urls = readAvatars(value as Record<string, unknown>, includeAvatars, 'members.');
              return includeAvatars && !rules.checking ? [{ id: roster.members[index].nativeId, urls }] : [];
            });
            if (includeAvatars) saved.avatars = avatars;
          }
        } else {
          saved.otherUser = readOtherUser(group, folder, rules, shape);
          if (group.other_user !== null && typeof group.other_user === 'object' && !Array.isArray(group.other_user)) {
            const urls = readAvatars(group.other_user as Record<string, unknown>, includeAvatars, 'other_user.');
            if (includeAvatars && saved.otherUser) saved.avatars = [{ id: saved.otherUser.nativeId, urls }];
          }
        }
      } else {
        rules.check(Array.isArray(value), 'messages', SHAPE);
        if (!Array.isArray(value)) return;
        saved.messages = (value as unknown[]).flatMap((item): MessageMetadata[] => {
          const row = nativeRecord(item, rules, 'messages', SHAPE);
          if (row === null) return [];
          const message = readGroupMeMessage(row, folder, asOf, rules, shape);
          readAvatars(row, false, 'messages.');
          return [message];
        });
        records += value.length;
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
          ...(saved.groupImages?.[0] && { groupImage: saved.groupImages[0] }), shard: { nativeId: folder.threadId,
          marker: folder.kind, roster, messages: saved.messages ?? [] } }];
      });
    },
    avatars(forPortraitFill = false): Map<string, string[]> {
      const avatars = new Map<string, Set<string>>();
      const groupImages = new Set([...folders.values()].flatMap(saved => saved.groupImages ?? []));
      const ownerByUrl = new Map<string, string | null>();
      // Prefer the direct-peer reference to group-specific avatars, then use stable folder order.
      for (const [, saved] of [...folders].sort(([a], [b]) =>
        Number(b.includes('_')) - Number(a.includes('_')) || a.localeCompare(b))) {
        if (muted(saved)) continue;
        for (const { id, urls } of saved.avatars ?? []) {
          if (!forPortraitFill && id === self) continue;
          const known = avatars.get(id) ?? new Set<string>();
          for (const url of urls) {
            if (forPortraitFill) {
              if (groupImages.has(url) || !groupMePortraitUrl(url)) continue;
              const owner = ownerByUrl.get(url);
              ownerByUrl.set(url, owner === undefined || owner === id ? id : null);
            }
            if (id !== self) known.add(url);
          }
          if (known.size) avatars.set(id, known);
        }
      }
      // Resolve claims before owner and non-participant IDs are omitted from the projection.
      return new Map([...avatars].flatMap(([id, urls]): [string, string[]][] => {
        const eligible = [...urls].filter(url => !forPortraitFill || ownerByUrl.get(url) === id);
        return eligible.length ? [[id, eligible]] : [];
      }));
    },
    projectedCount: () => [...folders.values()].filter(saved => !muted(saved)).length,
    excluded: () => excluded,
    droppedAvatars: () => droppedAvatars,
    owner: (): string | null => self,
    selfKnown: () => self !== null
  };
}
