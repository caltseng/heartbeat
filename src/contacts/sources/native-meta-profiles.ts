import { CollectionError, hashJSON } from '../core/lib.ts';
import { repairMetaName } from '../core/meta-name.ts';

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
  // A display repair must not turn a different reported name into an identity match.
  identityName?: string;
}

export interface Shard {
  nativeId: string | null;
  marker: Classification;
  roster: Member[];
  messages: unknown[];
}

export const metaIdentityName = (member: Member): string | null => member.identityName ?? member.name;

export function matchesMetaMember(sender: Member, member: Member): boolean {
  if (sender.nativeId !== null && member.nativeId !== null) return sender.nativeId === member.nativeId;
  const name = metaIdentityName(sender);
  return name !== null && name === metaIdentityName(member);
}

export function metaChatKind(shard: Shard, self: (member: Member) => boolean,
  title: unknown, joinable: unknown): Classification {
  const namedIds = new Set(shard.roster.filter(member => member.nativeId !== null).map(metaIdentityName));
  const distinct = new Set(shard.roster.flatMap(member => {
    const name = metaIdentityName(member);
    return member.nativeId !== null ? [`id:${member.nativeId}`] :
      name !== null && !namedIds.has(name) ? [`name:${name}`] : [];
  }));
  if (shard.marker === 'group' || distinct.size >= 3) return 'group';
  if (shard.roster.length !== 2 || distinct.size !== 2) return 'unknown';
  const [first, second] = shard.roster;
  if (self(first) === self(second) || matchesMetaMember(first, second) || (joinable != null && joinable !== false))
    return 'unknown';
  const peer = self(first) ? second : first;
  return title == null || title === '' || typeof title === 'string' && identityNameKey(title) === metaIdentityName(peer)
    ? 'direct' : 'unknown';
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
const MAX_NAME = 256;

export function metaCheck(condition: unknown, code: string): asserts condition {
  if (!condition) throw new CollectionError(code, `Native Meta import failed [${code}].`, 'failed', false, 'native-meta');
}

export class NativeShape {
  private readonly counts = new Map<string, { field: string; rule: string; count: number }>();
  normalizedNames = 0;
  blocking = false;

  constructor(readonly checking = false) {}

  issue(field: string, rule: string): void {
    const key = `${field}:${rule}`, previous = this.counts.get(key);
    if (previous) previous.count++;
    else this.counts.set(key, { field, rule, count: 1 });
  }

  check(ok: unknown, field: string, rule: string): void {
    if (ok) return;
    if (!this.checking) metaCheck(false, rule);
    this.blocking = true;
    this.issue(field, rule);
  }

  report(source: string) {
    return { source, normalizedNames: this.normalizedNames, blocking: this.blocking,
      issues: [...this.counts.values()].sort((a, b) => a.field.localeCompare(b.field) || a.rule.localeCompare(b.rule)) };
  }
}

export const strictNativeShape = new NativeShape();

export function nativeId(value: unknown, shape = strictNativeShape, field = 'id'): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value)) return value;
  shape.check(false, field, 'native_meta_invalid_id');
  return null;
}

export function exactName(value: unknown, shape?: NativeShape, field = 'name'): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    shape?.issue(field, 'name_type');
    if (shape) shape.normalizedNames++;
    return null;
  }
  return boundedName(value, value, shape, field);
}

function boundedName(original: string, value: string, shape: NativeShape | undefined, field: string): string | null {
  const withoutControls = value.replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '');
  const collapsed = withoutControls.replace(/[\p{White_Space}\uFEFF]+/gu, ' ').trim();
  if (shape) {
    if (withoutControls !== value) shape.issue(field, 'name_control');
    if (collapsed !== withoutControls) shape.issue(field, 'name_whitespace');
    if (!collapsed) shape.issue(field, 'name_empty');
    if (collapsed.length > MAX_NAME) shape.issue(field, 'name_length');
    if (original !== value) shape.issue(field, 'name_encoding');
    if (!collapsed || collapsed !== original || collapsed.length > MAX_NAME) shape.normalizedNames++;
  }
  return collapsed.length > MAX_NAME
    ? `${collapsed.slice(0, MAX_NAME - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}\u2026` : collapsed || null;
}

export function secureStorageName(value: string): string {
  return value.normalize('NFC').trim();
}

export function secureStorageMember(member: Member): Member {
  const name = metaIdentityName(member);
  return name === null ? member : { ...member, identityName: secureStorageName(name) };
}

function identityNameKey(value: string): string {
  // Keep formerly rejected names bounded and disjoint from approved (control-free) names.
  return value.length > MAX_NAME || /[\u0000-\u001f\u007f]/.test(value) ? `\0${hashJSON(value)}` : value;
}

function readMetaMember(value: unknown, id: string | null, shape: NativeShape | undefined, field: string): Member {
  if (typeof value !== 'string') return { name: exactName(value, shape, field), nativeId: id };
  const repaired = repairMetaName(value);
  const name = boundedName(value, repaired, shape, field);
  return { name, nativeId: id, ...(value !== name && (name !== null || repaired !== value) && { identityName: identityNameKey(value) }) };
}

export function nativeRecord(value: unknown, shape: NativeShape, field: string, code: string): Record<string, unknown> | null {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  shape.check(false, field, code);
  return null;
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
    : /^(?:your_instagram_activity\/)?messages\/(inbox\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)\/message_([1-9]\d*)\.json$/.exec(name);
  if (!match) return undefined;
  const part = Number(match[2]);
  metaCheck(Number.isSafeInteger(part), 'native_meta_unsupported_shape');
  return { thread: match[1], part };
}

export function readMetaShard(profile: MetaProfile, value: unknown, self?: (member: Member) => boolean,
  shape?: NativeShape): Shard {
  const rules = shape ?? strictNativeShape, code = 'native_meta_unsupported_shape';
  const row = nativeRecord(value, rules, 'thread', code);
  if (row === null) return { roster: [], messages: [], marker: 'unknown', nativeId: null };
  const messenger = profile === 'messenger-secure-storage-v1';
  const participants = Array.isArray(row.participants) ? row.participants as unknown[] : null;
  rules.check(participants !== null && participants.length <= MAX_MEMBERS, 'participants', code);
  rules.check(Array.isArray(row.messages), 'messages', code);
  if (messenger) {
    rules.check(typeof row.threadName === 'string' || row.threadId != null, 'threadName', code);
    rules.check(!Object.hasOwn(row, 'thread_path'), 'thread_path', code);
  } else {
    rules.check(!Object.hasOwn(row, 'threadName'), 'threadName', code);
    rules.check(!Object.hasOwn(row, 'threadId'), 'threadId', code);
  }
  const roster = (participants ?? []).flatMap((value): Member[] => {
    if (messenger) {
      rules.check(value != null, 'participants.name', code);
      return [readMetaMember(value, null, shape, 'participants.name')];
    }
    const member = nativeRecord(value, rules, 'participants', code);
    if (member === null) return [];
    rules.check(member.name != null || member.id != null, 'participants', code);
    return [readMetaMember(member.name, nativeId(member.id, rules, 'participants.id'), shape, 'participants.name')];
  });
  rules.check(roster.length === 0 || roster.some(member => member.name !== null || member.nativeId !== null),
    'participants.identity', code);
  const threadType = messenger ? row.threadType : row.thread_type;
  const marker = threadType === 'RegularGroup' || row.is_group === true ? 'group' :
    threadType === 'Regular' ? 'direct' : 'unknown';
  const idField = messenger ? 'threadId' : 'thread_id';
  const shard: Shard = { roster, marker, nativeId: nativeId(row[idField], rules, idField),
    messages: Array.isArray(row.messages) ? row.messages : [] };
  if (self) {
    const facebook = profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE;
    const classificationShard = messenger ? { ...shard, roster: shard.roster.map(secureStorageMember) } :
      facebook ? { ...shard, roster: shard.roster.map(({ name, nativeId }) => ({ name, nativeId })) } : shard;
    const title = facebook && typeof row.title === 'string' ? exactName(repairMetaName(row.title)) : row.title;
    shard.marker = metaChatKind(classificationShard, self, messenger ? null : title, row.joinable_mode ?? row.joinableMode);
  }
  return shard;
}

export function readMetaMessage(profile: MetaProfile, value: unknown, asOf: string | null, shape?: NativeShape): MessageMetadata {
  const rules = shape ?? strictNativeShape, code = 'native_meta_unsupported_shape';
  const row = nativeRecord(value, rules, 'messages', code);
  if (row === null) return { nativeId: null, sender: { name: null, nativeId: null }, recipients: [], occurredAt: null,
    kind: 'unsupported' };
  const messenger = profile === 'messenger-secure-storage-v1';
  const fields = messenger
    ? ['timestamp', 'senderName', 'senderId', 'messageId']
    : ['timestamp_ms', 'sender_name', 'sender_id', 'message_id'];
  rules.check(fields.some(key => Object.hasOwn(row, key)), 'messages', code);
  for (const field of messenger ? ['timestamp_ms', 'sender_name'] : ['timestamp', 'senderName'])
    rules.check(!Object.hasOwn(row, field), field, code);
  const millis = row[fields[0]];
  let occurredAt: string | null = null;
  if (millis != null) {
    if (typeof millis === 'number' && Number.isSafeInteger(millis) && millis >= 0 && millis <= 253402300799999) {
      occurredAt = new Date(millis).toISOString();
      rules.check(asOf === null || occurredAt <= asOf, fields[0], 'native_meta_timestamp');
    } else rules.check(false, fields[0], 'native_meta_timestamp');
  }
  const unsentField = messenger ? 'isUnsent' : 'is_unsent', unsent = row[unsentField];
  rules.check(unsent == null || typeof unsent === 'boolean', unsentField, code);
  const recipientsField = messenger ? 'recipientIds' : 'recipient_ids', recipientIds = row[recipientsField];
  rules.check(recipientIds == null || Array.isArray(recipientIds) && recipientIds.length <= MAX_RECIPIENTS, recipientsField, code);
  const recipients = (Array.isArray(recipientIds) ? recipientIds as unknown[] : []).flatMap(value => {
    rules.check(value != null, recipientsField, 'native_meta_invalid_id');
    const id = nativeId(value, rules, recipientsField);
    return id === null ? [] : [id];
  });
  rules.check(new Set(recipients).size === recipients.length, recipientsField, code);
  const supported = messenger ? row.type === 'text' || row.type === 'media' : row.type === undefined || row.type === 'Generic';
  return { nativeId: nativeId(row[fields[3]], rules, fields[3]),
    sender: readMetaMember(row[fields[1]], nativeId(row[fields[2]], rules, fields[2]), shape, fields[1]),
    recipients, occurredAt, kind: unsent ? 'unsent' : supported ? 'message' : 'unsupported' };
}
