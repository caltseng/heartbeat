import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CollectionError, errorCode, hash, hashJSON, publish, publishText, readPrivateJSON, requireValue, runCLI } from '../core/lib.ts';
import { repairMetaName } from '../core/meta-name.ts';
import { activateProtectedNativeMeta, type ArchiveAccess } from '../core/v2-policy.ts';
import { groupMeEntry, groupMeFolders, SLIM_NAME_COUNT } from '../sources/groupme-export.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE, GROUPME_PROFILE, INSTAGRAM_PROFILE, NATIVE_PROFILES, exactName, matchesMetaMember, metaIdentityName, NativeShape, readMetaMessage, readMetaShard, secureStorageMember,
  secureStorageName, shardLocation,
  type Member, type MessageMetadata, type Shard } from '../sources/native-meta-profiles.ts';
import { MAX_NATIVE_META_INPUT_BYTES, MAX_NATIVE_META_INPUT_EVENTS,
  type NativeDirectEvent, type NativeGroupParticipation } from '../links/native-meta-inputs.ts';
import { PROTECTED_META_ZIP_LIMITS, metaCheck, scanMetaArchive } from '../sources/native-meta-zip.ts';
import { isNativePhotoFile, MAX_NATIVE_PHOTOS, nativePhotoCache } from '../sources/native-photo-assets.ts';
import { saveGroupMeAvatars, threadPhotoPath } from './native-photos.ts';
import type { ProtectionProbes } from './protection.ts';
import { ALLOWED_FIELDS, loadVerifiedRunRequest, nativeProjectionName, PHOTO_FIELD, PROTECTED_PROFILES, runArchives, type ObservedAccess, type RunInput,
  type VerifiedRunRequest } from './run-request.ts';

export const PROJECTION_KIND = 'heartbeat-native-meta-dashboard-input';
export const RECEIPT_KIND = 'heartbeat-protected-native-meta-run-receipt';
const FAILURE_KIND = 'heartbeat-protected-native-meta-run-failure';
const RUN_DIRECTORY = 'run';
const RECEIPT_FILE = 'run-receipt.json';
const FAILURE_FILE = 'run-failure.json';
export const MAX_PROJECTED_CHATS = 20_000;
const MAX_PARTICIPANTS = 256;
const MAX_KEYS = 64;
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export interface Canary {
  profile: RunInput['profile'];
  layoutRecognized: boolean;
  selectedShards: number;
  parsedShards: number;
  threads: number;
  messages: number;
  failures: Record<string, number>;
  shardKeys: string[];
  messageKeys: string[];
  nonconformingKeys: number;
  // GroupMe only: groups the owner muted, excluded before projection and only counted.
  mutedGroupsExcluded?: number;
  // GroupMe only: distinct non-owner IDs without any display name in the export.
  missingNames?: number;
  droppedAvatarUrls?: number;
  normalizedNames: number;
  passed: boolean;
}

type ThreadData = { nativeId: string | null; marker: string; roster: Member[]; latest: string | null; parts: Set<number>;
  conflict: boolean; undated: number; directEvents: NativeDirectEvent[]; authors: Map<number, string>; groupName?: string;
  groupImage?: string; photoConflict?: boolean; threadTitle?: string; activityDays?: Map<string, string>;
  directActivityDays?: Map<string, string> };
export type ProjectedChat = { chatType: 'group' | 'one_to_one' | 'unknown'; reportedChatId: string;
  participants: { name: string | null; id: string | null }[]; reportedLatestSentAt: string | null;
  directEvents?: NativeDirectEvent[]; groupParticipation?: NativeGroupParticipation;
  groupName?: string; groupPhoto?: string; instagramUsernameKey?: string; threadTitle?: string; activityDays?: string[];
  directActivityDays?: string[] };

function runError(code: string): CollectionError {
  return new CollectionError(code, `Protected native Meta run stopped [${code}].`, 'failed', false, 'protected-run');
}

function selfMatcher(input: RunInput) {
  const messenger = input.profile === 'messenger-secure-storage-v1';
  const facebook = input.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE;
  const normalized = (name: string) => facebook ? secureStorageName(repairMetaName(name)) :
    messenger ? secureStorageName(name) : name;
  const names = input.self.names.map(normalized);
  return (member: Member) => {
    const name = metaIdentityName(member);
    return member.nativeId !== null && input.self.nativeIds.includes(member.nativeId) ||
      name !== null && names.includes(normalized(name));
  };
}

function directDirection(row: Pick<MessageMetadata, 'sender' | 'recipients'>, roster: Member[],
  self: (member: Member) => boolean, ownerIds: readonly string[], matchName: boolean): NativeDirectEvent[1] | null {
  const senders = roster.filter(member => matchesMetaMember(row.sender, member));
  if (senders.length !== 1) return null;
  const [sender] = senders, outgoing = self(sender);
  if (row.sender.nativeId !== null && ownerIds.length && ownerIds.includes(row.sender.nativeId) !== outgoing) return null;
  const reportedName = metaIdentityName(row.sender), rosterName = metaIdentityName(sender);
  if (matchName && reportedName !== null && rosterName !== null && reportedName !== rosterName) return null;
  if (row.recipients.length) {
    const recipient = roster.find(member => member !== sender), [id] = row.recipients;
    if (row.recipients.length !== 1 ||
        (recipient?.nativeId != null ? id !== recipient.nativeId : outgoing || !ownerIds.includes(id))) return null;
  }
  return outgoing ? 'outgoing' : 'incoming';
}

function facebookActivity(shard: Shard, rows: readonly MessageMetadata[], input: RunInput,
  dates: { days: Map<string, string>; directDays: Map<string, string> }) {
  const repaired = ({ name, nativeId }: Member): Member => ({ name, nativeId });
  const roster = shard.roster.map(repaired), self = selfMatcher(input);
  let latest: string | null = null;
  for (const { kind, occurredAt: at, sender, recipients } of rows) {
    if (kind !== 'message' || at === null) continue;
    recordDayBounds(dates.days, at);
    if (shard.marker === 'direct' &&
        directDirection({ sender: repaired(sender), recipients }, roster, self, input.self.nativeIds, true))
      recordDayBounds(dates.directDays, at);
    if (latest === null || at > latest) latest = at;
  }
  return latest;
}

// Keep both ends of a UTC day so dashboard-local activity dates can cross midnight.
function recordDayBounds(days: Map<string, string>, at: string) {
  const day = at.slice(0, 10), first = `${day}:first`;
  const earliest = days.get(first);
  if (earliest === undefined || at < earliest) days.set(first, at);
  if (at > (days.get(day) ?? '')) days.set(day, at);
}

function mergeFacebookShard(data: ThreadData, shard: Shard, title: string | null, latest: string | null) {
  if (data.nativeId !== null && shard.nativeId !== null && data.nativeId !== shard.nativeId) data.conflict = true;
  data.nativeId ??= shard.nativeId;
  if (shard.marker === 'group' || data.marker === 'unknown') data.marker = shard.marker;
  const sameMember = (a: Member, b: Member) => a.nativeId === b.nativeId &&
    (a.nativeId !== null || a.name === b.name);
  const previous = [...data.roster];
  const used = new Set<number>();
  for (const member of shard.roster) {
    let index = previous.findIndex((other, i) => !used.has(i) && sameMember(member, other));
    if (index < 0 && member.name !== null && shard.roster.filter(other => other.name === member.name).length === 1) {
      const positions = previous.flatMap((other, i) => other.name === member.name ? [i] : []);
      if (positions.length === 1 && !used.has(positions[0]) &&
        (member.nativeId === null || previous[positions[0]].nativeId === null)) index = positions[0];
    }
    if (index < 0) data.roster.push(member);
    else {
      used.add(index);
      if (member.nativeId !== null && (previous[index].nativeId === null || previous[index].name === null))
        data.roster[index] = { ...member, name: member.name ?? previous[index].name };
    }
  }
  if (title && (!data.threadTitle || latest !== null && (data.latest === null || latest > data.latest))) data.threadTitle = title;
}

function projectActivity(shard: Shard, rows: MessageMetadata[], input: RunInput) {
  const self = selfMatcher(input);
  const ownerIds = input.self.nativeIds;
  const messenger = input.profile === 'messenger-secure-storage-v1';
  const roster = messenger ? shard.roster.map(secureStorageMember) : shard.roster;
  const group = shard.marker === 'group' && roster.length >= 3 && roster.length <= MAX_PARTICIPANTS + 1 &&
    roster.filter(self).length === 1 && roster.every((member, index) =>
      (member.nativeId !== null || metaIdentityName(member) !== null) &&
      !roster.some((other, i) => i !== index && matchesMetaMember(member, other)));
  let latest: string | null = null;
  const directEvents: NativeDirectEvent[] = [];
  const authors = new Map<number, string>();
  for (const row of rows) {
    if (row.kind !== 'message' || row.occurredAt === null) continue;
    if (group) {
      const reportedSender = messenger ? secureStorageMember(row.sender) : row.sender;
      const positions = roster.flatMap((member, index) => matchesMetaMember(reportedSender, member) ? [index] : []);
      if (positions.length === 1) {
        const [position] = positions, member = roster[position];
        const reportedName = metaIdentityName(reportedSender), rosterName = metaIdentityName(member);
        if ((reportedSender.nativeId === null || !ownerIds.length || ownerIds.includes(reportedSender.nativeId) === self(member)) &&
            (input.profile === GROUPME_PROFILE || reportedName === null || rosterName === null || reportedName === rosterName) &&
            row.occurredAt > (authors.get(position) ?? '')) authors.set(position, row.occurredAt);
      }
    }
    if (shard.marker === 'direct') {
      const reportedSender = messenger ? secureStorageMember(row.sender) : row.sender;
      const direction = directDirection({ ...row, sender: reportedSender }, roster, self, ownerIds, input.profile !== GROUPME_PROFILE);
      if (!direction) continue;
      directEvents.push([Date.parse(row.occurredAt), direction]);
    }
    if (latest === null || row.occurredAt > latest) latest = row.occurredAt;
  }
  return { latest, directEvents, authors };
}

// Raw JSON is parsed transiently; only allowlisted metadata and aggregate structural canary results leave this pass.
async function extract(access: ArchiveAccess, input: RunInput, cache: ReturnType<typeof nativePhotoCache> | null) {
  if (input.profile === GROUPME_PROFILE) return extractGroupMe(access, input);
  const profile = input.profile;
  const facebook = profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE;
  const self = selfMatcher(input);
  const threads = new Map<string, ThreadData>();
  const shardKeys = new Set<string>(), messageKeys = new Set<string>();
  const failures: Record<string, number> = {};
  const groupPhotos = new Map<string, string>();
  const shape = new NativeShape();
  let selected = 0, parsed = 0, messages = 0, nonconforming = 0;
  const noteKeys = (row: unknown, into: Set<string>) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return;
    for (const name of Object.keys(row)) {
      if (!KEY.test(name)) nonconforming++;
      else if (into.size < MAX_KEYS) into.add(name);
    }
  };
  const images = cache && !facebook ? {
    paths: () => {
      if (selected === 0 || selected !== parsed || Object.keys(failures).length) return [];
      const counts = new Map<string, number>();
      for (const { nativeId } of threads.values()) if (nativeId !== null) counts.set(nativeId, (counts.get(nativeId) ?? 0) + 1);
      return [...threads.values()].flatMap(row => row.groupImage && !row.conflict && !row.photoConflict &&
        (row.nativeId === null || counts.get(row.nativeId) === 1) ? [row.groupImage] : []).sort();
    },
    accept: (name: string, bytes: Buffer) => {
      const file = cache.save(bytes);
      if (file) groupPhotos.set(name, file);
    }
  } : undefined;
  const { skippedJson } = await scanRunArchives(access, input, { images }, name => {
      try { return shardLocation(profile, name) !== undefined; }
      catch (error) {
        if (!(error instanceof CollectionError)) throw error;
        failures[error.code] = (failures[error.code] ?? 0) + 1;
        return false;
      }
    }, (name, value) => {
      selected++;
      noteKeys(value, shardKeys);
      try {
        const location = shardLocation(profile, name);
        const shard = readMetaShard(profile, value, self, shape);
        const rows = shard.messages.map(raw => {
          noteKeys(raw, messageKeys);
          return readMetaMessage(profile, raw, input.retrievedAt, shape);
        });
        messages += rows.length;
        metaCheck(messages <= PROTECTED_META_ZIP_LIMITS.records, 'native_meta_record_limit');
        const key = location.thread;
        const data = threads.get(key);
        const dates = facebook ? { days: data?.activityDays ?? new Map<string, string>(),
          directDays: data?.directActivityDays ?? new Map<string, string>() } : undefined;
        const { latest, directEvents, authors }: Pick<ThreadData, 'latest' | 'directEvents' | 'authors'> = dates ?
          { latest: facebookActivity(shard, rows, input, dates), directEvents: [], authors: new Map<number, string>() } :
          projectActivity(shard, rows, input);
        const undated = rows.filter(row => row.occurredAt === null).length;
        const groupImage = images && shard.marker === 'group' ? threadPhotoPath(profile, name, value) : null;
        const rawTitle = facebook ? (value as { title?: unknown }).title : undefined;
        const title = typeof rawTitle === 'string' ? exactName(repairMetaName(rawTitle)) : null;
        metaCheck(!data?.parts.has(location.part), 'native_meta_duplicate_shard');
        if (!data) {
          threads.set(key, { nativeId: shard.nativeId, marker: shard.marker, roster: shard.roster, latest,
            parts: new Set([location.part]), conflict: false, undated, directEvents, authors, ...(groupImage && { groupImage }),
            ...(dates && { activityDays: dates.days, directActivityDays: dates.directDays }), ...(title && { threadTitle: title }) });
        } else {
          data.parts.add(location.part);
          if (facebook) mergeFacebookShard(data, shard, title, latest);
          else if (data.nativeId !== shard.nativeId || data.marker !== shard.marker ||
              JSON.stringify(data.roster) !== JSON.stringify(shard.roster)) {
            data.conflict = true;
          }
          if (groupImage) {
            if (data.groupImage && data.groupImage !== groupImage) data.photoConflict = true;
            else data.groupImage = groupImage;
          }
          if (latest !== null && (data.latest === null || latest > data.latest)) data.latest = latest;
          for (const event of directEvents) data.directEvents.push(event);
          for (const [position, at] of authors) if (at > (data.authors.get(position) ?? '')) data.authors.set(position, at);
          data.undated += undated;
        }
        parsed++;
      } catch (error) {
        if (!(error instanceof CollectionError) || error.code === 'native_meta_record_limit') throw error;
        failures[error.code] = (failures[error.code] ?? 0) + 1;
      }
    });
  const failureCount = Object.values(failures).reduce((sum, count) => sum + count, 0);
  const canary: Canary = { profile, layoutRecognized: selected > 0, selectedShards: selected, parsedShards: parsed,
    threads: threads.size, messages, failures: Object.fromEntries(Object.entries(failures).sort()),
    shardKeys: [...shardKeys].sort(), messageKeys: [...messageKeys].sort(), nonconformingKeys: nonconforming,
    normalizedNames: shape.normalizedNames,
    passed: selected > 0 && failureCount === 0 && parsed === selected };
  return { canary, threads, skippedJson, groupPhotos, avatars: null, avatarUrls: new Map<string, string[]>() };
}

async function scanRunArchives(access: ArchiveAccess, input: RunInput,
  options: Pick<Parameters<typeof scanMetaArchive>[1], 'images' | 'invalidJson'>,
  select: Parameters<typeof scanMetaArchive>[3], accept: Parameters<typeof scanMetaArchive>[4]) {
  let skippedJson = 0;
  const budget = { expanded: PROTECTED_META_ZIP_LIMITS.expanded };
  for (const { archive, archiveSha256 } of runArchives(input)) {
    const scan = await scanMetaArchive(access, { profile: input.profile, file: archive, digest: archiveSha256, ...options, budget },
      PROTECTED_META_ZIP_LIMITS, select, accept);
    skippedJson += scan.skippedJson;
  }
  return { skippedJson };
}

// GroupMe metadata saved by `contacts:retrieve-save --groupme`: each selected file is projected as it is read, owner-muted
// groups are excluded and counted, and the export's own owner ID must be one the request names.
async function extractGroupMe(access: ArchiveAccess, input: RunInput) {
  const shape = new NativeShape();
  const folders = groupMeFolders(input.retrievedAt, PROTECTED_META_ZIP_LIMITS.records, true, shape);
  const shardKeys = new Set<string>(), messageKeys = new Set<string>();
  const failures: Record<string, number> = {};
  let selected = 0, parsed = 0, messages = 0, nonconforming = 0;
  const fail = (code: string) => { failures[code] = (failures[code] ?? 0) + 1; };
  const noteKeys = (row: unknown, into: Set<string>) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return;
    for (const name of Object.keys(row)) {
      if (!KEY.test(name)) nonconforming++;
      else if (into.size < MAX_KEYS) into.add(name);
    }
  };
  const scan = await scanMetaArchive(access, { profile: input.profile, file: input.archive, digest: input.archiveSha256 },
    PROTECTED_META_ZIP_LIMITS, name => groupMeEntry(name) !== undefined, (name, value) => {
      selected++;
      if (Array.isArray(value)) value.forEach(row => noteKeys(row, messageKeys));
      else noteKeys(value, shardKeys);
      try {
        folders.add(name, value);
        if (groupMeEntry(name)?.file === 'profile') shape.normalizedNames += carriedNameCount(value, shape);
        parsed++;
      } catch (error) {
        if (!(error instanceof CollectionError) || error.code === 'native_meta_record_limit') throw error;
        fail(error.code);
      }
    });
  const owner = folders.owner();
  if (owner === null) fail('groupme_owner_unknown');
  else if (!input.self.nativeIds.includes(owner)) fail('groupme_owner_mismatch');
  const projectedShards = folders.shards();
  const missingNames = new Set<string>();
  for (const { shard } of projectedShards) {
    for (const member of shard.roster) {
      if (member.nativeId !== null && !input.self.nativeIds.includes(member.nativeId) && member.name === null)
        missingNames.add(member.nativeId);
    }
  }
  const threads = new Map<string, ThreadData>();
  for (const { location, shard, groupName, groupImage } of projectedShards) {
    messages += shard.messages.length;
    // Deleted stubs and system, event or bot rows never set activity.
    const activity = projectActivity(shard, shard.messages, input);
    // DM pair IDs use `+`, which projected chat IDs exclude.
    threads.set(location.thread, { nativeId: shard.nativeId === null ? null : shard.nativeId.replace('+', '_'),
      marker: shard.marker, roster: shard.roster, ...activity, parts: new Set([location.part]), conflict: false, undated: 0,
      groupName, groupImage });
  }
  const failureCount = Object.values(failures).reduce((sum, count) => sum + count, 0);
  const canary: Canary = { profile: input.profile, layoutRecognized: selected > 0, selectedShards: selected, parsedShards: parsed,
    threads: threads.size, messages, failures: Object.fromEntries(Object.entries(failures).sort()),
    shardKeys: [...shardKeys].sort(), messageKeys: [...messageKeys].sort(), nonconformingKeys: nonconforming,
    mutedGroupsExcluded: folders.excluded(), missingNames: missingNames.size, droppedAvatarUrls: folders.droppedAvatars(),
    normalizedNames: shape.normalizedNames,
    passed: selected > 0 && failureCount === 0 && parsed === selected };
  return { canary, threads, skippedJson: scan.skippedJson, groupPhotos: new Map<string, string>(),
    avatars: folders.avatars(), avatarUrls: folders.avatars(true) };
}

function carriedNameCount(value: unknown, shape: NativeShape): number {
  const count = value && typeof value === 'object' ? (value as Record<string, unknown>)[SLIM_NAME_COUNT] : undefined;
  if (count === undefined) return 0;
  if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 &&
      count <= PROTECTED_META_ZIP_LIMITS.records * 3) return count;
  shape.check(false, `profile.${SLIM_NAME_COUNT}`, 'groupme_unsupported_shape');
  return 0;
}

async function checkNativeArchives(request: VerifiedRunRequest, access: ArchiveAccess) {
  const sources: ReturnType<NativeShape['report']>[] = [];
  for (const input of request.inputs) {
    const { profile } = input, shape = new NativeShape(true);
    const folders = profile === GROUPME_PROFILE
      ? groupMeFolders(input.retrievedAt, PROTECTED_META_ZIP_LIMITS.records, false, shape) : null;
    const threads = new Map<string, Set<number>>();
    let selected = 0, records = 0;
    try {
      await scanRunArchives(access, input, { invalidJson: code => shape.check(false, 'json', code) }, name => {
        try {
          const known = profile === GROUPME_PROFILE ? groupMeEntry(name) : shardLocation(profile, name);
          if (known) selected++;
          return known !== undefined;
        }
        catch (error) {
          if (!(error instanceof CollectionError)) throw error;
          shape.check(false, 'archive', error.code);
          return false;
        }
      }, (name, value) => {
        if (profile === GROUPME_PROFILE && folders) {
          folders.add(name, value);
          if (groupMeEntry(name)?.file === 'profile') shape.normalizedNames += carriedNameCount(value, shape);
        } else if (profile !== GROUPME_PROFILE) {
          const location = shardLocation(profile, name)!;
          const parts = threads.get(location.thread) ?? new Set<number>();
          shape.check(!parts.has(location.part), 'archive', 'native_meta_duplicate_shard');
          parts.add(location.part);
          threads.set(location.thread, parts);
          const shard = readMetaShard(profile, value, undefined, shape);
          records += shard.messages.length;
          metaCheck(records <= PROTECTED_META_ZIP_LIMITS.records, 'native_meta_record_limit');
          for (const message of shard.messages) readMetaMessage(profile, message, input.retrievedAt, shape);
        }
      });
      shape.check(selected > 0, 'archive', profile === GROUPME_PROFILE ? 'groupme_unsupported_layout' : 'native_meta_unsupported_layout');
      shape.check((folders?.projectedCount() ?? threads.size) <= MAX_PROJECTED_CHATS, 'threads', 'native_meta_record_limit');
      if (folders) {
        const owner = folders.owner();
        shape.check(owner !== null, 'profile.id', 'groupme_owner_unknown');
        if (owner !== null) shape.check(input.self.nativeIds.includes(owner), 'profile.id', 'groupme_owner_mismatch');
      }
    } catch (error) {
      if (!(error instanceof CollectionError)) throw error;
      shape.check(false, 'archive', error.code);
    }
    sources.push(shape.report(PROTECTED_PROFILES[profile]));
  }
  return { check: true, sources };
}

function project(input: RunInput, { threads, skippedJson, groupPhotos }: Awaited<ReturnType<typeof extract>>) {
  const self = selfMatcher(input);
  const idCount = new Map<string, number>();
  for (const data of threads.values()) if (data.nativeId !== null) idCount.set(data.nativeId, (idCount.get(data.nativeId) ?? 0) + 1);
  const limitations = new Set(['native_coverage_unverified', 'history_unverified']);
  let selfUnidentified = 0;
  const records: ProjectedChat[] = [...threads.entries()].map(([thread, data]) => {
    const duplicate = data.nativeId !== null && idCount.get(data.nativeId) !== 1;
    const conflict = data.conflict || duplicate;
    if (conflict) limitations.add('conflicting_thread_metadata');
    if (!data.parts.has(1) || Math.max(...data.parts) !== data.parts.size) limitations.add('missing_shards');
    if (data.undated) limitations.add('timestamp_unknown');
    const selves = data.roster.filter(self);
    if (selves.length === 0) selfUnidentified++;
    const others = data.roster.filter(member => !self(member));
    // Larger groups (GroupMe allows thousands) keep their group identity without a member list.
    if (others.length > MAX_PARTICIPANTS) limitations.add('group_members_omitted');
    const chatType = conflict ? 'unknown' : data.marker === 'group' ? 'group' :
      data.marker === 'direct' && data.roster.length === 2 && selves.length === 1 && others.length === 1 ? 'one_to_one' : 'unknown';
    // Source folder and file names can contain titles, so local chats get an opaque, stable reference.
    const reportedChatId = data.nativeId !== null && !duplicate ? data.nativeId :
      `local-${hashJSON([input.profile, input.accountId, thread]).slice(0, 32)}`;
    const listed: Member[] = others.length > MAX_PARTICIPANTS ? [] :
      others.filter(member => member.name !== null || member.nativeId !== null);
    // An Instagram DM folder names the sole peer as <username>_<thread suffix>. Never retain the path or suffix.
    const username = input.profile === INSTAGRAM_PROFILE && chatType === 'one_to_one' ?
      /^inbox\/([a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?)_[0-9]+$/i.exec(thread)?.[1].toLowerCase() : null;
    const groupPhoto = chatType === 'group' && data.groupImage && !data.photoConflict ? groupPhotos?.get(data.groupImage) : undefined;
    const ownerAt = selves.length === 1 ? data.authors.get(data.roster.indexOf(selves[0])) : undefined;
    const members = chatType === 'group' && ownerAt && listed.length === data.roster.length - 1 ?
      listed.flatMap((member, position): NativeGroupParticipation['members'] => {
        const at = data.authors.get(data.roster.indexOf(member));
        return at ? [[position, at < ownerAt ? at : ownerAt]] : [];
      }) : [];
    return { chatType, reportedChatId, participants: listed.map(member => ({ name: member.name, id: member.nativeId })),
      reportedLatestSentAt: data.latest, ...(chatType === 'one_to_one' && !data.activityDays && { directEvents: data.directEvents }),
      ...(data.threadTitle && { threadTitle: data.threadTitle }),
      ...(data.activityDays && { activityDays: [...new Set(data.activityDays.values())].sort() }),
      ...(chatType === 'one_to_one' && data.directActivityDays &&
        { directActivityDays: [...new Set(data.directActivityDays.values())].sort() }),
      ...(members.length && { groupParticipation: { size: data.roster.length, members } }),
      ...(username && !username.includes('..') && { instagramUsernameKey: hashJSON(['instagram-dm-username', username]) }),
      ...(chatType === 'group' && data.groupName && { groupName: data.groupName }),
      ...(groupPhoto && { groupPhoto }) };
  });
  if (selfUnidentified) limitations.add('self_unidentified');
  if (skippedJson) limitations.add('other_json_unread');
  metaCheck(records.length <= MAX_PROJECTED_CHATS, 'native_meta_record_limit');
  const events = records.reduce((sum, chat) => sum + (chat.activityDays?.length ?? 0) +
    (chat.directActivityDays?.length ?? 0) + (chat.directEvents?.length ?? 0) +
    (chat.groupParticipation?.members.length ?? 0), 0);
  metaCheck(events <= MAX_NATIVE_META_INPUT_EVENTS, 'native_meta_input_limit');
  records.sort((a, b) => a.reportedChatId < b.reportedChatId ? -1 : a.reportedChatId > b.reportedChatId ? 1 : 0);
  return { records, limitations: [...limitations].sort(), selfUnidentified };
}

const STAGING = /^\.staging-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Retries absorb brief scanner/indexer locks; a staging directory that still exists is reported, never ignored.
function cleanup(directory: string): boolean {
  try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch (error) {
    if (!errorCode(error)) throw error;
  }
  return !fs.existsSync(directory);
}

async function execute(request: VerifiedRunRequest, access: ArchiveAccess, now: () => Date, transport?: typeof fetch) {
  const root = request.outputRoot;
  const runId = randomUUID(), startedAt = now().toISOString();
  let entries: string[];
  try { entries = fs.readdirSync(root); }
  catch (error) {
    if (!errorCode(error)) throw error;
    throw runError('protected_output_unreadable');
  }
  if (entries.length !== 0) throw runError('protected_output_not_empty');
  const staging = path.join(root, `.staging-${runId}`);
  const canaries: Canary[] = [];
  let committed = false;
  try {
    fs.mkdirSync(staging);
    const cache = request.profilePhotos ? nativePhotoCache(staging) : null;
    const extracted: ({ input: RunInput } & Awaited<ReturnType<typeof extract>>)[] = [];
    for (const input of request.inputs) {
      const result = await extract(access, input, cache);
      canaries.push(result.canary);
      // A profile mismatch or unreadable shard stops the whole run before any record is written.
      if (!result.canary.passed) throw runError('native_meta_canary_failed');
      extracted.push({ input, ...result });
    }
    const projected = [];
    for (const result of extracted) {
      const { input, avatars, avatarUrls: references } = result;
      const platform = PROTECTED_PROFILES[input.profile];
      const { records, limitations, selfUnidentified } = project(input, result);
      const participants = new Set<string>();
      if (avatars) for (const chat of records) for (const { id } of chat.participants) if (id !== null) participants.add(id);
      const avatarUrls = [...references].filter(([id]) => participants.has(id));
      const groups = records.filter(row => row.chatType === 'group');
      const avatarsResult = cache && avatars ? await saveGroupMeAvatars(
        participants,
        avatars, cache, transport, {
          maxUntil: access.dataClass === 'private' ? Date.parse(request.authorityExpiresAt) : Infinity,
          groups: new Map(groups.flatMap(({ reportedChatId }) => {
            const image = result.threads.get(reportedChatId)?.groupImage;
            return image ? [[reportedChatId, image] as const] : [];
          }))
        }) : null;
      for (const group of groups) {
        const photo = avatarsResult?.savedGroups.get(group.reportedChatId);
        if (photo) group.groupPhoto = photo;
      }
      const groupsWithPhoto = groups.filter(row => row.groupPhoto).length;
      const photoCoverage = !cache || input.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE ? null :
        avatarsResult ? { ...avatarsResult.coverage, eligibleGroups: groups.length,
        savedGroups: groupsWithPhoto, missingGroups: groups.length - groupsWithPhoto } :
        { eligibleGroups: groups.length, saved: groupsWithPhoto, missing: groups.length - groupsWithPhoto };
      projected.push({ ...result, platform, records, limitations, selfUnidentified, avatarUrls, avatarsResult, photoCoverage });
    }
    const builtAt = now().toISOString();
    const outputs = projected.map(({ input, platform, records, limitations, selfUnidentified, canary, avatarUrls, avatarsResult, photoCoverage }) => {
      const file = nativeProjectionName(input.profile);
      const projection = { schemaVersion: 1, dataClass: request.dataClass, kind: PROJECTION_KIND, source: platform,
        profile: input.profile, profileVersion: NATIVE_PROFILES[input.profile].version,
        profileStatus: canary.passed ? 'canary-passed' : 'candidate', runId, requestDigest: request.requestDigest,
        accountId: input.accountId, archiveSha256: input.archiveSha256, retrievedAt: input.retrievedAt, builtAt,
        expiresAt: request.retention.expiresAt, retentionBasis: request.retention.basis, coverage: 'partial',
        limitations, gaps: [
          'Native export coverage is unverified; only conversations present in this saved archive are included.',
          platform === 'groupme' || input.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE ?
            'Message text, reactions, message media, links and descriptions are not retained in this file.' :
            'Message text, reactions, message media, links and conversation titles are not retained in this file.',
          ...canary.mutedGroupsExcluded ? [`${canary.mutedGroupsExcluded} muted GroupMe group(s) were excluded.`] : [],
          ...canary.missingNames ? ['Some GroupMe participants have no saved display name; re-run contacts:retrieve-save with a fresh GroupMe export.'] : []
        ], records, ...(platform === 'groupme' && { avatarUrls }),
        ...(avatarsResult && { avatarPhotos: [...avatarsResult.saved].sort(([a], [b]) => a.localeCompare(b)) }) };
      const serialized = JSON.stringify(projection) + '\n';
      metaCheck(Buffer.byteLength(serialized) <= MAX_NATIVE_META_INPUT_BYTES, 'native_meta_input_limit');
      publishText(path.join(staging, file), serialized);
      return { file, kind: 'dashboard-input', source: platform, profile: input.profile, records: records.length,
        chatTypes: Object.fromEntries(['group', 'one_to_one', 'unknown'].map(type =>
          [type, records.filter(row => row.chatType === type).length])), selfUnidentified,
        sha256: hash(serialized), ...(photoCoverage && { photoCoverage }),
        ...(avatarsResult && { photoAttempts: avatarsResult.attempts }) };
    });
    if (fs.readdirSync(root).length !== 1) throw runError('protected_output_not_empty');
    publish(path.join(staging, RECEIPT_FILE), { schemaVersion: 1, dataClass: request.dataClass, kind: RECEIPT_KIND,
      status: 'committed', runId, requestDigest: request.requestDigest, startedAt, committedAt: builtAt,
      authorityExpiresAt: request.authorityExpiresAt, retention: request.retention,
      allowedFields: [...ALLOWED_FIELDS, ...(cache ? [PHOTO_FIELD] : [])],
      diskEncryption: { required: false, volumes: request.diskEncryption },
      access: { required: false, ...request.access }, unavailableProbes: request.unavailableProbes,
      inputs: extracted.map(({ input, canary }) => ({ profile: input.profile, accountId: input.accountId,
        archiveSha256: input.archiveSha256, retrievedAt: input.retrievedAt,
        ...(input.additionalArchives && { additionalArchiveSha256: input.additionalArchives.map(part => part.archiveSha256) }),
        canary })), outputs,
      ...(cache && { photoFiles: [...cache.files].sort() }) });
    fs.renameSync(staging, path.join(root, RUN_DIRECTORY));
    committed = true;
    return { runId, outputs: outputs.length, canaries, diskEncryption: request.diskEncryption, access: request.access,
      photoCoverage: outputs.flatMap(output => output.photoCoverage ? [{ source: output.source, ...output.photoCoverage }] : []),
      unavailableProbes: request.unavailableProbes };
  } catch (error) {
    let code = errorCode(error) ?? 'protected_run_failed';
    if (!committed) {
      // Leftover staging may hold projections; it is named in the failure receipt so purge can remove it.
      const residue = cleanup(staging) ? null : path.basename(staging);
      if (residue) code = 'protected_staging_residue';
      try {
        publish(path.join(root, FAILURE_FILE), { schemaVersion: 1, dataClass: request.dataClass, kind: FAILURE_KIND,
          status: 'failed', code, runId, requestDigest: request.requestDigest, startedAt, canaries, stagingResidue: residue });
      } catch (receiptError) {
        if (!errorCode(receiptError)) throw receiptError;
      }
      if (residue) throw runError(code);
    }
    // Only a stable code leaves the run; raw causes can echo archive content or paths.
    throw error instanceof CollectionError ? runError(error.code) : runError(code);
  }
}

export async function runProtectedNativeMeta(requestFile: string, expectedDigest?: string) {
  const { request, grant } = activateProtectedNativeMeta(requestFile);
  requireValue(expectedDigest === undefined || request.requestDigest === expectedDigest,
    'The approved protected request changed.', 'refresh_input_changed');
  return execute(request, { dataClass: 'private', grant }, () => new Date(), fetch);
}

export async function checkProtectedNativeMeta(requestFile: string) {
  const { request, grant } = activateProtectedNativeMeta(requestFile);
  return checkNativeArchives(request, { dataClass: 'private', grant });
}

export function rehearseNativeMetaCheck(requestFile: string, probes: ProtectionProbes, now: Date) {
  return checkNativeArchives(loadVerifiedRunRequest(requestFile, probes, 'synthetic', now), { dataClass: 'synthetic' });
}

// Test-only rehearsal: identical pipeline with injected probes; it accepts only synthetic requests and archives.
export async function rehearseProtectedNativeMeta(requestFile: string, probes: ProtectionProbes, now = () => new Date(),
  transport?: typeof fetch) {
  const request = loadVerifiedRunRequest(requestFile, probes, 'synthetic', now());
  return execute(request, { dataClass: 'synthetic' }, now, transport);
}

// Exact-scope purge of one committed run: only the files its receipt lists, then the receipt and the run directory.
// A failed run's staging residue is purged only when its failure receipt names that exact directory.
export function purgeProtectedRun(runDirectory: string, dataClass: 'private' | 'synthetic' = 'private') {
  const directory = path.resolve(runDirectory);
  if (STAGING.test(path.basename(directory))) {
    const { value } = readPrivateJSON(path.join(path.dirname(directory), FAILURE_FILE), dataClass, 'Protected run failure',
      1024 * 1024);
    const failure = value as { kind?: unknown; dataClass?: unknown; stagingResidue?: unknown };
    requireValue(failure?.kind === FAILURE_KIND && failure.dataClass === dataClass &&
      failure.stagingResidue === path.basename(directory), 'Choose a protected native Meta run directory.', 'protected_purge_invalid');
    const removed = fs.readdirSync(directory).length;
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    return { purged: removed };
  }
  const { value } = readPrivateJSON(path.join(directory, RECEIPT_FILE), dataClass, 'Protected run receipt', 1024 * 1024);
  const receipt = value as { kind?: unknown; dataClass?: unknown; outputs?: { file?: unknown }[]; photoFiles?: unknown };
  requireValue(receipt?.kind === RECEIPT_KIND && receipt.dataClass === dataClass && Array.isArray(receipt.outputs),
    'Choose a protected native Meta run directory.', 'protected_purge_invalid');
  const files = receipt.outputs.map(output => output?.file);
  requireValue(files.every(file => typeof file === 'string' && /^native-meta-(?:instagram|messenger|groupme|facebook-accounts-center)\.json$/.test(file)),
    'Choose a protected native Meta run directory.', 'protected_purge_invalid');
  const photoFiles = receipt.photoFiles ?? [];
  requireValue(Array.isArray(photoFiles) && photoFiles.length <= MAX_NATIVE_PHOTOS && photoFiles.every(isNativePhotoFile),
    'Choose a protected native Meta run receipt with valid photo references.', 'protected_purge_invalid');
  files.push(...photoFiles);
  const present = fs.readdirSync(directory).filter(name => name !== RECEIPT_FILE);
  requireValue(present.every(name => files.includes(name)), 'The run directory holds unlisted files; nothing was purged.',
    'protected_purge_scope');
  for (const file of files as string[]) fs.rmSync(path.join(directory, file), { force: true });
  fs.unlinkSync(path.join(directory, RECEIPT_FILE));
  fs.rmdirSync(directory);
  return { purged: files.length };
}

// Short, non-blocking: drive letters and states only.
export function diskEncryptionNote(volumes: Readonly<Record<string, string>>): string {
  const observed = Object.entries(volumes).map(([volume, state]) => `${volume} ${state}`).join(', ') || 'none observed';
  return `Disk encryption (recommended, not required): ${observed}.`;
}

// Report roles and probe names, never private paths.
export function protectionNote(access: ObservedAccess, unavailable: readonly string[]): string {
  const archives = [...new Set(access.archives)].join('/');
  const lines = [`Windows access (informational): request ${access.request}, archives ${archives}, output ${access.output}.`];
  const sync = access.syncFolderDetected;
  const syncedRoles = [sync.request ? 'request' : '', sync.archives.some(Boolean) ? 'archives' : '',
    sync.output ? 'output' : ''].filter(Boolean);
  if (syncedRoles.length > 0) lines.push(`Cloud-sync folder detected (informational): ${syncedRoles.join(', ')}.`);
  if (unavailable.length > 0) lines.push(`Unavailable checks (informational, not blocking): ${unavailable.join(', ')}.`);
  return lines.join('\n');
}

export function main() {
  return runCLI(async () => {
    const args = process.argv.slice(2);
    if (args.length === 3 && args[0] === 'purge' && args[1] === '--run') {
      const result = purgeProtectedRun(args[2]);
      process.stdout.write(`Purged protected native Meta run (${result.purged} projection and photo file(s)).\n`);
      return 0;
    }
    requireValue(args[0] === '--request' && (args.length === 2 || args.length === 3 && args[2] === '--check'),
      'Usage: contacts:native-meta-run -- --request <absolute private run-request.json> [--check] | purge --run <run or recorded staging directory>',
      'protected_usage');
    if (args[2] === '--check') {
      const report = await checkProtectedNativeMeta(args[1]);
      process.stdout.write(`${JSON.stringify(report)}\n`);
      return report.sources.some(source => source.blocking) ? 2 : 0;
    }
    const result = await runProtectedNativeMeta(args[1]);
    process.stdout.write(`Protected native Meta run committed: ${result.outputs} dashboard input file(s); canary passed.\n`);
    process.stdout.write(`${diskEncryptionNote(result.diskEncryption)}\n`);
    process.stdout.write(`${protectionNote(result.access, result.unavailableProbes)}\n`);
    for (const photo of result.photoCoverage) {
      process.stdout.write(`${photo.source}: ${photo.saved} photos saved; ${photo.missing} missing.\n`);
      if ('urlOutcomes' in photo && photo.urlOutcomes) process.stdout.write(`${photo.source} photo downloads: ${
        Object.entries(photo.urlOutcomes).map(([outcome, count]) => `${outcome.replace('_', ' ')} ${count}`).join(', ')
      }; retried ${photo.retried}; downscaled ${photo.downscaled}; legacy links ${photo.legacyUrls}.\n`);
    }
    return 0;
  }, error => {
    process.stderr.write(`Protected native Meta run stopped [${errorCode(error) ?? 'protected_run_failed'}]. No content or paths printed.\n`);
    return 1;
  });
}
if (require.main === module) main();
