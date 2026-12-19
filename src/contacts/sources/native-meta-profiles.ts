import { CollectionError, isText } from '../core/lib.ts';

export const FACEBOOK_ACCOUNTS_CENTER_PROFILE = 'facebook-accounts-center-v1';
export const INSTAGRAM_PROFILE = 'instagram-accounts-center-v1';
export const GROUPME_PROFILE = 'groupme-export-v1';

export const META_PROFILES = {
  'messenger-secure-storage-v1': { platform: 'messenger', status: 'candidate', version: '1' },
  [INSTAGRAM_PROFILE]: { platform: 'instagram', status: 'candidate', version: '1' },
  [FACEBOOK_ACCOUNTS_CENTER_PROFILE]: { platform: 'messenger', status: 'candidate', version: '1' }
} as const;
// Candidate profiles sharing the native importer; GroupMe reads its own export layout in groupme-export.ts.
export const NATIVE_PROFILES = {
  ...META_PROFILES,
  [GROUPME_PROFILE]: { platform: 'groupme', status: 'candidate', version: '1' }
} as const;
export type MetaProfile = keyof typeof META_PROFILES;
export type MetaPlatform = typeof META_PROFILES[MetaProfile]['platform'];
export type NativeProfile = keyof typeof NATIVE_PROFILES;
export type Classification = 'direct' | 'group' | 'unknown';
export type Direction = 'incoming' | 'outgoing' | 'unknown';

export interface ShardLocation {
  thread: string;
  part: number;
  folder?: 'inbox' | 'archived_threads' | 'message_requests' | 'filtered_threads' | 'e2ee_cutover';
}

export interface Member {
  name: string | null;
  nativeId: string | null;
}

export interface Shard {
  nativeId: string | null;
  marker: Classification;
  roster: Member[];
  messages: unknown[];
}

export function matchesMetaMember(sender: Member, member: Member): boolean {
  if (sender.nativeId !== null && member.nativeId !== null) return sender.nativeId === member.nativeId;
  return sender.name !== null && sender.name === member.name;
}

export function metaChatKind(shard: Shard, self: (member: Member) => boolean,
  title: unknown, joinable: unknown): Classification {
  const namedIds = new Set(shard.roster.filter(member => member.nativeId !== null).map(member => member.name));
  const distinct = new Set(shard.roster.flatMap(member => member.nativeId !== null ? [`id:${member.nativeId}`] :
    member.name !== null && !namedIds.has(member.name) ? [`name:${member.name}`] : []));
  if (shard.marker === 'group' || distinct.size >= 3) return 'group';
  if (shard.roster.length !== 2 || distinct.size !== 2) return 'unknown';
  const [first, second] = shard.roster;
  if (self(first) === self(second) || matchesMetaMember(first, second) || (joinable != null && joinable !== false))
    return 'unknown';
  const peer = self(first) ? second : first;
  return title == null || title === '' || title === peer.name ? 'direct' : 'unknown';
}

export interface MessageMetadata {
  nativeId: string | null;
  sender: Member;
  recipients: string[];
  occurredAt: string | null;
  kind: 'message' | 'unsent' | 'unsupported';
}

const MAX_MEMBERS = 256;
const MAX_RECIPIENTS = 32;

export function metaCheck(condition: unknown, code: string): asserts condition {
  if (!condition) throw new CollectionError(code, `Native Meta import failed [${code}].`, 'failed', false, 'native-meta');
}

export function nativeId(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  metaCheck(typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value), 'native_meta_invalid_id');
  return value;
}

export function exactName(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  metaCheck(isText(value) && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value), 'native_meta_invalid_identity');
  return value;
}

export function secureStorageName(value: string): string {
  return value.normalize('NFC').trim();
}

export function secureStorageMember(member: Member): Member {
  return member.name === null ? member : { ...member, name: secureStorageName(member.name) };
}

function record(value: unknown): Record<string, unknown> {
  metaCheck(value !== null && typeof value === 'object' && !Array.isArray(value), 'native_meta_unsupported_shape');
  return value as Record<string, unknown>;
}

export function shardLocation(profile: MetaProfile, name: string): ShardLocation | undefined {
  if (profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE) {
    const match = /^your_facebook_activity\/messages\/((inbox|archived_threads|message_requests|filtered_threads|e2ee_cutover)\/[A-Za-z0-9_-]+)\/message_([1-9]\d*)\.json$/.exec(name);
    if (!match) {
      metaCheck(!/^your_facebook_activity\/messages\/(?:.*\/)?message_[^/]*\.json$/i.test(name),
        'native_meta_unsupported_layout');
      return undefined;
    }
    const part = Number(match[3]);
    metaCheck(Number.isSafeInteger(part), 'native_meta_unsupported_shape');
    return { thread: match[1], part, folder: match[2] as ShardLocation['folder'] };
  }
  const match = profile === 'messenger-secure-storage-v1'
    ? /^([^/]+)_([1-9]\d*)\.json$/.exec(name)
    : /^(?:your_instagram_activity\/)?messages\/(inbox\/[A-Za-z0-9_-]+)\/message_([1-9]\d*)\.json$/.exec(name);
  if (!match) return undefined;
  const part = Number(match[2]);
  metaCheck(Number.isSafeInteger(part), 'native_meta_unsupported_shape');
  return { thread: match[1], part };
}

export function readMetaShard(profile: MetaProfile, value: unknown, self?: (member: Member) => boolean): Shard {
  const row = record(value);
  const messenger = profile === 'messenger-secure-storage-v1';
  metaCheck(Array.isArray(row.participants) && row.participants.length <= MAX_MEMBERS && Array.isArray(row.messages) &&
    (messenger ? (typeof row.threadName === 'string' || row.threadId != null) && !Object.hasOwn(row, 'thread_path')
      : !Object.hasOwn(row, 'threadName') && !Object.hasOwn(row, 'threadId')), 'native_meta_unsupported_shape');
  const roster = row.participants.map((value: unknown) => {
    if (messenger) {
      const name = exactName(value);
      metaCheck(name !== null, 'native_meta_unsupported_shape');
      return { name, nativeId: null };
    }
    const member = record(value);
    const name = exactName(member.name), id = nativeId(member.id);
    metaCheck(name !== null || id !== null, 'native_meta_unsupported_shape');
    return { name, nativeId: id };
  });
  const threadType = messenger ? row.threadType : row.thread_type;
  const marker = threadType === 'RegularGroup' || row.is_group === true ? 'group' :
    threadType === 'Regular' ? 'direct' : 'unknown';
  const shard: Shard = { roster, marker, nativeId: nativeId(messenger ? row.threadId : row.thread_id), messages: row.messages };
  if (self) {
    const classificationShard = messenger ? { ...shard, roster: shard.roster.map(secureStorageMember) } : shard;
    shard.marker = metaChatKind(classificationShard, self, messenger ? null : row.title, row.joinable_mode ?? row.joinableMode);
  }
  return shard;
}

export function readMetaMessage(profile: MetaProfile, value: unknown, asOf: string | null): MessageMetadata {
  const row = record(value);
  const messenger = profile === 'messenger-secure-storage-v1';
  const fields = messenger
    ? ['timestamp', 'senderName', 'senderId', 'messageId']
    : ['timestamp_ms', 'sender_name', 'sender_id', 'message_id'];
  metaCheck(fields.some(key => Object.hasOwn(row, key)) &&
    !(messenger ? Object.hasOwn(row, 'timestamp_ms') || Object.hasOwn(row, 'sender_name')
      : Object.hasOwn(row, 'timestamp') || Object.hasOwn(row, 'senderName')), 'native_meta_unsupported_shape');
  const millis = row[fields[0]];
  let occurredAt: string | null = null;
  if (millis != null) {
    metaCheck(typeof millis === 'number' && Number.isSafeInteger(millis) && millis >= 0 && millis <= 253402300799999,
      'native_meta_timestamp');
    occurredAt = new Date(millis).toISOString();
    metaCheck(asOf === null || occurredAt <= asOf, 'native_meta_timestamp');
  }
  const unsent = messenger ? row.isUnsent : row.is_unsent;
  metaCheck(unsent == null || typeof unsent === 'boolean', 'native_meta_unsupported_shape');
  const recipientIds = messenger ? row.recipientIds : row.recipient_ids;
  metaCheck(recipientIds == null || Array.isArray(recipientIds) && recipientIds.length <= MAX_RECIPIENTS,
    'native_meta_unsupported_shape');
  const recipients = (recipientIds as unknown[] ?? []).map(value => {
    const id = nativeId(value);
    metaCheck(id !== null, 'native_meta_invalid_id');
    return id;
  });
  metaCheck(new Set(recipients).size === recipients.length, 'native_meta_unsupported_shape');
  const supported = messenger ? row.type === 'text' || row.type === 'media' : row.type === undefined || row.type === 'Generic';
  return { nativeId: nativeId(row[fields[3]]), sender: { name: exactName(row[fields[1]]), nativeId: nativeId(row[fields[2]]) },
    recipients, occurredAt, kind: unsent ? 'unsent' : supported ? 'message' : 'unsupported' };
}
