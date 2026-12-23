import fs from 'node:fs';
import path from 'node:path';
import { CollectionError, hash } from '../core/lib.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE } from '../sources/native-meta-profiles.ts';
import { OPTIONAL_PROBES, verifyProtectedLocations, type AccessState, type DiskEncryption, type OptionalProbe,
  type ProtectionProbes } from './protection.ts';

export const RUN_REQUEST_KIND = 'heartbeat-protected-native-meta-run-request';
export const PROTECTED_PROFILES = Object.freeze({
  'instagram-accounts-center-v1': 'instagram',
  'messenger-secure-storage-v1': 'messenger',
  [FACEBOOK_ACCOUNTS_CENTER_PROFILE]: 'messenger',
  'groupme-export-v1': 'groupme'
} as const);
const GROUPME_USER = /^[1-9]\d{0,19}$/;
export type ProtectedProfile = keyof typeof PROTECTED_PROFILES;
export const ALLOWED_FIELDS = Object.freeze(['thread_identity', 'participants', 'sender', 'timestamp', 'message_kind', 'provenance']);
export const PHOTO_FIELD = 'profile_photos';
const DAY = 24 * 60 * 60 * 1000;
const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_SELF = 32;
const MAX_ARCHIVE_PARTS = 64;

type ArchivePin = { archive: string; archiveSha256: string };
export interface RunInput extends ArchivePin {
  profile: ProtectedProfile;
  accountId: string;
  additionalArchives?: readonly ArchivePin[];
  retrievedAt: string;
  self: { nativeIds: readonly string[]; names: readonly string[] };
}
export const runArchives = (input: RunInput): readonly ArchivePin[] => [input, ...(input.additionalArchives ?? [])];

export function nativeProjectionName(profile: ProtectedProfile) {
  return profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE ? 'native-meta-facebook-accounts-center.json' :
    `native-meta-${PROTECTED_PROFILES[profile]}.json`;
}
export interface RunRequest {
  dataClass: 'private' | 'synthetic';
  authorityExpiresAt: string;
  outputRoot: string;
  retention: { basis: string; expiresAt: string };
  inputs: readonly RunInput[];
  profilePhotos: boolean;
  requestDigest: string;
}
export interface ObservedAccess {
  request: AccessState;
  archives: AccessState[];
  output: AccessState;
  syncFolderDetected: { request: boolean; archives: boolean[]; output: boolean };
}
export type VerifiedRunRequest = RunRequest & {
  diskEncryption: DiskEncryption; access: ObservedAccess; unavailableProbes: OptionalProbe[];
};
function decline(code: string): never {
  throw new CollectionError(code, `Protected native Meta run request declined [${code}].`, 'failed', false, 'protected-run');
}
function check(condition: unknown, code = 'protected_request_invalid'): asserts condition {
  if (!condition) decline(code);
}
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value));
  const row = value as Record<string, unknown>;
  check(Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key)));
  return row;
}
// Canonical UTC instants only, so lexical comparison is chronological.
function moment(value: unknown): string {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value);
  return value as string;
}
function canonicalPath(value: unknown, zip: boolean): string {
  check(typeof value === 'string' && value.length <= 1024 && /^[A-Za-z]:\\/.test(value) && !value.includes('/') &&
    path.win32.normalize(value) === value && !/[\\]$/.test(value) && !/[\u0000-\u001f]/.test(value) &&
    (!zip || /\.zip$/i.test(value)));
  return value;
}
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim() === value && value.length > 0 &&
  value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);

// Strict owner-prepared run request: unknown keys, extra fields, other profiles or broader scope are declined.
// Reading already-committed outputs needs unexpired retention, not live collection authority.
export function parseRunRequest(bytes: Buffer, dataClass: RunRequest['dataClass'], now = new Date(),
  { committedOutputs = false } = {}): RunRequest {
  check(bytes.length > 0 && bytes.length <= MAX_REQUEST_BYTES);
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) decline('protected_request_invalid');
    throw error;
  }
  const row = exact(value, ['schemaVersion', 'kind', 'dataClass', 'authorityExpiresAt', 'outputRoot', 'retention',
    'allowedFields', 'inputs']);
  check(row.schemaVersion === 1 && row.kind === RUN_REQUEST_KIND);
  check(row.dataClass === dataClass, row.dataClass === 'private' || dataClass === 'private' ?
    'private_v2_workflow_disabled' : 'invalid_data_class');
  const fields = row.allowedFields;
  check(Array.isArray(fields) && fields.every(field => typeof field === 'string') && new Set(fields).size === fields.length);
  const profilePhotos = fields.includes(PHOTO_FIELD);
  check(fields.length === ALLOWED_FIELDS.length + Number(profilePhotos) && ALLOWED_FIELDS.every(field => fields.includes(field)),
    'protected_request_fields_declined');
  const current = now.toISOString();
  const authorityExpiresAt = moment(row.authorityExpiresAt);
  check(committedOutputs || authorityExpiresAt > current, 'protected_authority_expired');
  check(Date.parse(authorityExpiresAt) - now.getTime() <= 30 * DAY, 'protected_authority_too_long');
  const outputRoot = canonicalPath(row.outputRoot, false);
  const retention = exact(row.retention, ['basis', 'expiresAt']);
  check(text(retention.basis, 500));
  const expiresAt = moment(retention.expiresAt);
  check(expiresAt > current, 'protected_retention_expired');
  check(Array.isArray(row.inputs) && row.inputs.length >= 1 && row.inputs.length <= Object.keys(PROTECTED_PROFILES).length);
  const inputs = (row.inputs as unknown[]).map(input => {
    const multipart = input !== null && typeof input === 'object' && Object.hasOwn(input, 'additionalArchives');
    const item = exact(input, ['profile', 'accountId', 'archive', 'archiveSha256', 'retrievedAt', 'self',
      ...(multipart ? ['additionalArchives'] : [])]);
    check(typeof item.profile === 'string' && Object.hasOwn(PROTECTED_PROFILES, item.profile), 'private_v2_workflow_disabled');
    const additionalArchives = multipart ? parseAdditionalArchives(item.profile, item.additionalArchives) : undefined;
    check(typeof item.accountId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(item.accountId));
    check(typeof item.archiveSha256 === 'string' && /^[0-9a-f]{64}$/.test(item.archiveSha256));
    const retrievedAt = moment(item.retrievedAt);
    check(retrievedAt <= current, 'protected_request_invalid');
    const limit = new Date(retrievedAt);
    limit.setUTCMonth(limit.getUTCMonth() + 12);
    check(expiresAt <= limit.toISOString(), 'protected_retention_too_long');
    const self = exact(item.self, ['nativeIds', 'names']);
    check(Array.isArray(self.nativeIds) && self.nativeIds.length <= MAX_SELF &&
      self.nativeIds.every(id => typeof id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(id)) &&
      new Set(self.nativeIds).size === self.nativeIds.length);
    check(Array.isArray(self.names) && self.names.length <= MAX_SELF && self.names.every(name => text(name, 256)) &&
      new Set(self.names).size === self.names.length);
    // GroupMe identifies the owner only by user ID; owner names never mark a member as the owner.
    check(item.profile !== 'groupme-export-v1' || (self.names as string[]).length === 0 &&
      (self.nativeIds as string[]).length > 0 && (self.nativeIds as string[]).every(id => GROUPME_USER.test(id)));
    return { profile: item.profile as ProtectedProfile, accountId: item.accountId, archive: canonicalPath(item.archive, true),
      archiveSha256: item.archiveSha256, retrievedAt, ...(additionalArchives && { additionalArchives }),
      self: { nativeIds: [...self.nativeIds as string[]], names: [...self.names as string[]] } };
  });
  check(new Set(inputs.map(input => input.profile)).size === inputs.length);
  const fold = (value: string) => value.toLowerCase();
  const archives = inputs.flatMap(runArchives);
  check(new Set(archives.map(input => fold(input.archive))).size === archives.length &&
    archives.every(input => !fold(input.archive).startsWith(`${fold(outputRoot)}\\`)));
  for (const input of inputs) {
    const parts = runArchives(input);
    check(new Set(parts.map(part => part.archiveSha256)).size === parts.length);
  }
  return { dataClass, authorityExpiresAt, outputRoot, retention: { basis: retention.basis as string, expiresAt },
    inputs, profilePhotos, requestDigest: hash(bytes) };
}

function parseAdditionalArchives(profile: string, value: unknown): ArchivePin[] {
  check(profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE && Array.isArray(value) &&
    value.length > 0 && value.length < MAX_ARCHIVE_PARTS);
  return value.map(value => {
    const part = exact(value, ['archive', 'archiveSha256']);
    check(typeof part.archiveSha256 === 'string' && /^[0-9a-f]{64}$/.test(part.archiveSha256));
    return { archive: canonicalPath(part.archive, true), archiveSha256: part.archiveSha256 };
  });
}

// Protections are verified from machine evidence before the request, the archives or the output root are read.
export function loadVerifiedRunRequest(requestFile: string, probes: ProtectionProbes, dataClass: RunRequest['dataClass'],
  now = new Date()): VerifiedRunRequest {
  check(typeof requestFile === 'string' && /\.json$/i.test(requestFile), 'protected_request_invalid');
  const requestObserved = verifyProtectedLocations([{ path: requestFile, kind: 'file' }], probes);
  let bytes: Buffer;
  try {
    const before = fs.lstatSync(requestFile);
    check(before.isFile() && before.nlink === 1 && before.size <= MAX_REQUEST_BYTES);
    bytes = fs.readFileSync(requestFile);
    const after = fs.lstatSync(requestFile);
    check(after.ino === before.ino && after.size === bytes.length);
  } catch (error) {
    if (error instanceof CollectionError) throw error;
    decline('protected_request_unreadable');
  }
  const request = parseRunRequest(bytes, dataClass, now);
  const dataObserved = verifyProtectedLocations([...request.inputs.flatMap(runArchives).map(input => ({ path: input.archive, kind: 'file' as const })),
    { path: request.outputRoot, kind: 'directory' }], probes);
  const diskEncryption = Object.fromEntries(Object.entries({ ...requestObserved.diskEncryption,
    ...dataObserved.diskEncryption }).sort());
  const access = { request: requestObserved.access[0], archives: dataObserved.access.slice(0, -1),
    output: dataObserved.access.at(-1) as AccessState,
    syncFolderDetected: { request: requestObserved.syncFolderDetected[0],
      archives: dataObserved.syncFolderDetected.slice(0, -1),
      output: dataObserved.syncFolderDetected[dataObserved.syncFolderDetected.length - 1] } };
  const unavailable = new Set([...requestObserved.unavailable, ...dataObserved.unavailable]);
  return { ...request, diskEncryption, access, unavailableProbes: OPTIONAL_PROBES.filter(name => unavailable.has(name)) };
}
