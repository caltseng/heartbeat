import { metaCheck, nativeId, type Member, type MessageMetadata, type Shard, type ShardLocation } from './native-meta-profiles.ts';

// Candidate `groupme-export-v1`: GroupMe web Export Data ZIP. Groups are `<group_id>/conversation.json` +
// `message.json`; DMs are `<user_id>_<user_id>/message.json`, whose other files stay unread like likes/,
// gallery/, poll.json, calendar.json and device/. `profile/profile.json` supplies only the owner's user ID.
// Only allow-listed IDs, times, sender roles and mute state are copied; text, names, nicknames, avatars,
// attachments, likes, reactions and contact details are never read into metadata.
const ID = /^[1-9]\d{0,19}$/;
const ENTRY = /^([1-9]\d{0,19})(?:_([1-9]\d{0,19}))?\/(conversation|message)\.json$/;
const PROFILE = 'profile/profile.json';
const MAX_MEMBERS = 5000;
const MAX_SECONDS = 253402300799;
const SLIM_MESSAGE = ['id', 'created_at', 'group_id', 'conversation_id', 'sender_id', 'user_id', 'recipient_id',
  'sender_type', 'system', 'deleted_at'] as const;

interface Folder { kind: 'group' | 'direct'; threadId: string; pair: string[] }
interface Roster { members: Member[]; muted: Set<string>; mutedUntil: number | null }
export interface GroupMeShard { name: string; location: ShardLocation; shard: Omit<Shard, 'messages'> & { messages: MessageMetadata[] } }

function groupMeId(value: unknown): string {
  const id = nativeId(value);
  metaCheck(id !== null && ID.test(id), 'groupme_invalid_id');
  return id;
}

function record(value: unknown): Record<string, unknown> {
  metaCheck(value !== null && typeof value === 'object' && !Array.isArray(value), 'groupme_unsupported_shape');
  return value as Record<string, unknown>;
}

// DM folder and conversation ID order is undocumented, so a pair is an unordered set.
const pairKey = (pair: readonly string[]) => [...pair].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1).join('+');

export function groupMeEntry(name: string): { folder: string; file: 'conversation' | 'message' | 'profile' } | undefined {
  if (name === PROFILE) return { folder: 'profile', file: 'profile' };
  const match = ENTRY.exec(name);
  // DM conversation.json layout is unverified; it is not read.
  if (!match || match[2] !== undefined && match[3] === 'conversation') return undefined;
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
  const ids = (row.members as unknown[]).map(value => {
    const member = record(value), id = groupMeId(member.user_id);
    metaCheck(member.muted == null || typeof member.muted === 'boolean', 'groupme_unsupported_shape');
    if (member.muted === true) muted.add(id);
    return id;
  });
  metaCheck(new Set(ids).size === ids.length, 'groupme_unsupported_shape');
  // Indefinite mutes use a far-future sentinel beyond any calendar date; it is only compared, never shown as a time.
  metaCheck(row.muted_until == null || Number.isSafeInteger(row.muted_until) && (row.muted_until as number) >= 0,
    'groupme_unsupported_shape');
  // Nicknames and account names are display metadata, never identity; members bind only by user_id.
  return { members: ids.map((id): Member => ({ name: null, nativeId: id })), muted,
    mutedUntil: row.muted_until == null ? null : row.muted_until as number };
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
  return { nativeId: id, sender: { name: null, nativeId: sender }, recipients, occurredAt,
    kind: row.deleted_at == null ? 'message' : 'unsent' };
}

function pick(row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
}

// Metadata-only copy of one selected export file in GroupMe's own layout, so raw parts can be deleted while the
// copy stays importable. Event payloads keep only their type; every other key is dropped.
export function slimGroupMeFile(name: string, value: unknown): unknown {
  const entry = groupMeEntry(name);
  metaCheck(entry, 'groupme_unsupported_shape');
  if (entry.file === 'profile') return pick(record(value), ['id']);
  if (entry.file === 'conversation') {
    const row = record(value);
    metaCheck(Array.isArray(row.members), 'groupme_unsupported_shape');
    return { ...pick(row, ['id', 'group_id', 'muted_until']),
      members: (row.members as unknown[]).map(member => pick(record(member), ['user_id', 'muted'])) };
  }
  metaCheck(Array.isArray(value), 'groupme_unsupported_shape');
  return value.map(item => {
    const row = record(item), slim = pick(row, SLIM_MESSAGE);
    if (row.event != null) {
      const type = record(row.event).type;
      slim.event = { type: typeof type === 'string' && /^[a-z0-9_.]{1,80}$/.test(type) ? type : null };
    }
    return slim;
  });
}

// Projects each selected file as it is read so message bodies are not retained while sibling files are pending.
// Groups the owner has muted (member flag or a future muted_until) are excluded and only counted.
export function groupMeFolders(asOf: string | null, maxRecords: number) {
  const folders = new Map<string, { roster?: Roster; messages?: MessageMetadata[] }>();
  let records = 0, self: string | null = null, excluded = 0;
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
        saved.roster = readRoster(value, folder);
        records += saved.roster.members.length;
      } else {
        metaCheck(Array.isArray(value), 'groupme_unsupported_shape');
        saved.messages = value.map(row => readGroupMeMessage(row, folder, asOf));
        records += saved.messages.length;
      }
      metaCheck(records <= maxRecords, 'native_meta_record_limit');
      folders.set(entry.folder, saved);
    },
    shards(): GroupMeShard[] {
      const now = asOf === null ? Date.now() : Date.parse(asOf);
      // muted_until is already the owner's setting; the per-member flag needs the owner's user ID.
      const muted = ({ roster }: { roster?: Roster }) => roster !== undefined &&
        (self !== null && roster.muted.has(self) || roster.mutedUntil !== null && roster.mutedUntil * 1000 > now);
      excluded = 0;
      return [...folders].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).flatMap(([name, saved]) => {
        if (muted(saved)) {
          excluded++;
          return [];
        }
        const folder = folderOf(name);
        const roster = folder.kind === 'direct' ? folder.pair.map((id): Member => ({ name: null, nativeId: id })) :
          saved.roster?.members ?? [];
        return [{ name, location: { thread: name, part: 1 }, shard: { nativeId: folder.threadId,
          marker: folder.kind, roster, messages: saved.messages ?? [] } }];
      });
    },
    excluded: () => excluded,
    owner: (): string | null => self,
    selfKnown: () => self !== null
  };
}
