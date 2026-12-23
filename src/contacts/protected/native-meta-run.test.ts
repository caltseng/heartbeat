import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { SavedContact } from '../core/identity.ts';
import { hash, hashJSON, PNG_SIGNATURE } from '../core/lib.ts';
import { activateProtectedNativeMeta, type ArchiveAccess } from '../core/v2-policy.ts';
import { tempFolder, tsx } from '../dev/fixtures.ts';
import { fixtureZip } from '../dev/meta-zip-fixture.ts';
import type { MuseRecency } from '../links/messages-observations.ts';
import { mergeNativeMeta, readNativeMetaInput, type NativeMetaInput } from '../links/native-meta-inputs.ts';
import { connectionModel } from '../model/connection-graph.ts';
import { legacyChatReviewKey, memberRef, reviewAccountKey } from '../model/connection-identity.ts';
import type { ChartMember, PeopleLinks } from '../model/connection-types.ts';
import { fieldCoverage } from '../model/field-coverage.ts';
import { participantApprovalKey } from '../model/participant-approvals.ts';
import { stablePeopleReview } from '../model/people-review.ts';
import { dashboardSources } from '../model/source-coverage.ts';
import { activityRows } from '../preview/activity-summary.ts';
import { connectionData } from '../preview/connection-network.ts';
import { savedGroupDates } from '../preview/contact-dates.ts';
import { exactLinkBatch, linkPeopleFile, unpackLinkPeopleData, type PackedLinkPeopleData } from '../preview/link-people-data.ts';
import type { ReachOutData } from '../preview/reach-out.ts';
import { trackingMemberKeys } from '../preview/tracking-choice.ts';
import { checkGroupMeExport, slimGroupMeExport } from '../review/groupme-slim.ts';
import { readMetaShard } from '../sources/native-meta-profiles.ts';
import { META_ZIP_LIMITS, scanMetaArchive, scanMetaZip } from '../sources/native-meta-zip.ts';
import { diskEncryptionNote, MAX_PROJECTED_CHATS, protectionNote, purgeProtectedRun, rehearseNativeMetaCheck,
  rehearseProtectedNativeMeta } from './native-meta-run.ts';
import { encryptionFromEvidence, liveProtectionProbes, POWERSHELL_SYNC, verifyProtectedLocations,
  type AclEvidence, type EncryptionState, type ProtectionProbes } from './protection.ts';
import { ALLOWED_FIELDS, parseRunRequest, PHOTO_FIELD, RUN_REQUEST_KIND } from './run-request.ts';

const windows = { skip: process.platform !== 'win32' ? 'protected runs are Windows-only' : false };
const USER = 'S-1-5-21-1000-2000-3000-1001';
const NOW = new Date('2026-12-20T00:00:00.000Z');
const SENTINELS = ['DO-NOT-KEEP-TITLE', 'DO-NOT-KEEP-BODY', 'DO-NOT-KEEP-REACTION', 'DO-NOT-KEEP-MEDIA', 'DO-NOT-KEEP-LINK',
  'DONOTKEEPFOLDER', 'DO-NOT-KEEP-SECRET'];

function probes(overrides: Partial<ProtectionProbes> = {}): ProtectionProbes {
  return {
    platform: 'win32', currentUserSid: () => USER, volumeEncryption: () => 'on', driveType: () => 'fixed',
    acl: () => ({ ownerSid: USER, allow: [{ sid: USER, inheritOnly: false }, { sid: 'S-1-5-18', inheritOnly: false }] }),
    syncRoots: () => ({ roots: [], unavailable: [] }), realpath: target => target,
    kind: target => {
      const info = fs.lstatSync(target, { throwIfNoEntry: false });
      return !info ? null : info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other';
    },
    gitMarker: () => false, ...overrides
  };
}

test('location checks reject invalid, network and Git paths but only report sync folders', () => {
  const file = 'C:\\Protected\\request.json';
  const fake = (overrides: Partial<ProtectionProbes>) => probes({ kind: () => 'file', ...overrides });
  const observe = (overrides: Partial<ProtectionProbes>, target = file) =>
    verifyProtectedLocations([{ path: target, kind: 'file' }], fake(overrides));
  const code = (overrides: Partial<ProtectionProbes>, target = file) => {
    try { observe(overrides, target); return 'passed'; }
    catch (error) { return (error as { code?: string }).code; }
  };
  const blocking = (overrides: Partial<ProtectionProbes>) => {
    assert.equal(code({ ...overrides, platform: 'linux' }), 'protection_platform_unsupported');
    assert.equal(code(overrides, 'Protected\\request.json'), 'protection_location_unverifiable');
    assert.equal(code(overrides, '\\\\server\\share\\request.json'), 'protection_location_unverifiable');
    assert.equal(code({ ...overrides, realpath: () => null }), 'protection_location_unverifiable');
    assert.equal(code({ ...overrides, realpath: () => 'C:\\Elsewhere\\request.json' }), 'protection_location_unverifiable');
    assert.equal(code({ ...overrides, kind: () => 'directory' }), 'protection_location_unverifiable');
    assert.equal(code({ ...overrides, driveType: () => 'network' }), 'protection_network_location');
    assert.equal(code({ ...overrides, gitMarker: directory => directory === 'C:\\' }), 'protection_git_worktree');
    assert.equal(code({ ...overrides, gitMarker: directory => directory === 'C:\\Protected' }), 'protection_git_worktree');
  };
  assert.deepEqual(observe({}), { diskEncryption: { 'C:': 'on' }, access: ['restricted'],
    syncFolderDetected: [false], unavailable: [] });
  blocking({});

  const partialSyncEvidence = { syncRoots: () => ({ roots: ['c:\\protected'], unavailable: ['sync-root-manager'] }) };
  assert.deepEqual(observe(partialSyncEvidence), { diskEncryption: { 'C:': 'on' }, access: ['restricted'],
    syncFolderDetected: [true], unavailable: ['sync-root-manager'] });
  blocking(partialSyncEvidence);
  assert.deepEqual(observe(partialSyncEvidence, 'C:\\Protected-neighbor\\request.json').syncFolderDetected, [false]);
  assert.deepEqual(observe({}, 'C:\\Users\\Owner\\OneDrive - Org\\request.json').syncFolderDetected, [true]);
  // The registry PermissionDenied case passes and is only recorded.
  assert.deepEqual(observe({ syncRoots: () => ({ roots: [], unavailable: ['sync-root-manager', 'not-a-probe'] }) }),
    { diskEncryption: { 'C:': 'on' }, access: ['restricted'], syncFolderDetected: [false], unavailable: ['sync-root-manager'] });

  // Every optional probe failing at once still passes; each failure is named.
  const unavailable: Partial<ProtectionProbes> = { currentUserSid: () => null, syncRoots: () => null, driveType: () => null,
    acl: () => null, volumeEncryption: () => 'unknown' };
  assert.deepEqual(observe(unavailable), { diskEncryption: { 'C:': 'unknown' }, access: ['unknown'], syncFolderDetected: [false],
    unavailable: ['current-user', 'sync-roots', 'drive-type'] });
  blocking(unavailable);

  // Windows access is recorded, never a gate.
  const access = (acl: AclEvidence | null, user: string | null = USER) =>
    observe({ acl: () => acl, currentUserSid: () => user }).access[0];
  assert.equal(access(null), 'unknown');
  assert.equal(access({ ownerSid: USER, allow: [] }, null), 'unknown');
  assert.equal(access({ ownerSid: 'S-1-5-21-9-9-9-1001', allow: [] }), 'other-owner');
  for (const rule of [{ sid: 'S-1-5-32-545', inheritOnly: false }, { sid: 'S-1-1-0', inheritOnly: true },
    { sid: 'S-1-3-0', inheritOnly: false }]) assert.equal(access({ ownerSid: USER, allow: [rule] }), 'broad');
  assert.equal(access({ ownerSid: 'S-1-5-32-544', allow: [{ sid: 'S-1-3-0', inheritOnly: true },
    { sid: 'S-1-5-32-544', inheritOnly: false }] }), 'restricted');
  assert.equal(access({ ownerSid: USER, allow: [{ sid: null as unknown as string, inheritOnly: false }] }), 'unknown');

  // Disk encryption is recorded, never a gate (owner decision 2026-12-19).
  const states: EncryptionState[] = ['on', 'off', 'suspended', 'decrypting', 'encrypting', 'unknown'];
  for (const state of states) assert.deepEqual(observe({ volumeEncryption: () => state }).diskEncryption, { 'C:': state });
  assert.deepEqual(observe({ volumeEncryption: () => 'bogus' as EncryptionState }).diskEncryption, { 'C:': 'unknown' });
  for (const state of ['off', 'suspended', 'unknown'] as const) blocking({ volumeEncryption: () => state });
});

test('live probes query independently, so a denied sync-root registry read hides neither the user nor other roots', () => {
  const shell = (sync: unknown) => (script: string) =>
    script.includes('SyncRootManager') ? sync : script.includes('WindowsIdentity') ? { user: USER } :
      script.includes('DriveInfo') ? { type: 'Network' } : null;
  const failed = liveProtectionProbes(shell(null));
  assert.equal(failed.syncRoots(), null);
  assert.equal(failed.currentUserSid(), USER);
  assert.equal(failed.driveType('C:\\'), 'network');
  const partial = liveProtectionProbes(shell({ roots: 'C:\\Users\\Owner\\OneDrive', unavailable: 'sync-root-manager' }));
  assert.deepEqual(partial.syncRoots(), { roots: ['C:\\Users\\Owner\\OneDrive'], unavailable: ['sync-root-manager'] });
  assert.equal(partial.currentUserSid(), USER);
  assert.equal(liveProtectionProbes(shell({ roots: [7], unavailable: [] })).syncRoots(), null);
});

test('the sync-root script reports a denied registry read as unavailable and still lists readable roots', windows, () => {
  const fixture = `
function Test-Path {
  param([string]$LiteralPath)
  switch ($LiteralPath) {
    'HKCU:\\Software\\Microsoft\\OneDrive\\Accounts' { return $false }
    'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SyncRootManager' { return $true }
    default { throw "Unexpected fixture path: $LiteralPath" }
  }
}
function Get-ChildItem {
  param([string]$LiteralPath)
  if ($LiteralPath -eq 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SyncRootManager') {
    $script:deniedRegistryRead = $true
    throw [System.Security.SecurityException]::new('Requested registry access is not allowed.')
  }
  throw "Unexpected fixture path: $LiteralPath"
}
$env:OneDrive = 'C:\\Fixture\\OneDrive'
$env:OneDriveConsumer = $null
$env:OneDriveCommercial = $null
$env:APPDATA = $null
$env:LOCALAPPDATA = $null
`;
  const systemRoot = process.env.SystemRoot;
  assert.ok(systemRoot && path.win32.isAbsolute(systemRoot), 'Windows SystemRoot is unavailable');
  const executable = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // Exercise the script without the live probe's 15s budget, which includes shell startup.
  const script = `${fixture}\n${POWERSHELL_SYNC}\nif (-not $deniedRegistryRead) { throw 'Fixture denial was not exercised' }`;
  const result = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', timeout: 60_000, windowsHide: true });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { roots: ['C:\\Fixture\\OneDrive'], unavailable: ['sync-root-manager'] });
});

test('live Git detection recognizes worktrees and bare repositories', windows, t => {
  const root = tempFolder(t, 'heartbeat-protected-git-');
  const { gitMarker } = liveProtectionProbes(() => null);
  assert.equal(gitMarker(root), false);
  fs.mkdirSync(path.join(root, 'worktree', '.git'), { recursive: true });
  assert.equal(gitMarker(path.join(root, 'worktree')), true);
  const bare = path.join(root, 'bare.git');
  fs.mkdirSync(path.join(bare, 'objects'), { recursive: true });
  fs.mkdirSync(path.join(bare, 'refs'));
  assert.equal(gitMarker(bare), false);
  fs.writeFileSync(path.join(bare, 'HEAD'), 'ref: refs/heads/main\n');
  assert.equal(gitMarker(bare), true);
});

test('encryption evidence maps only fully protected volumes to on', () => {
  assert.equal(encryptionFromEvidence({ shell: 1 }), 'on');
  assert.equal(encryptionFromEvidence({ shell: 5 }), 'suspended');
  assert.equal(encryptionFromEvidence({ shell: 2 }), 'off');
  assert.equal(encryptionFromEvidence({ shell: 3 }), 'encrypting');
  assert.equal(encryptionFromEvidence({ shell: 4 }), 'decrypting');
  assert.equal(encryptionFromEvidence({ shell: 9 }), 'unknown');
  assert.equal(encryptionFromEvidence({ shell: null as unknown, bitlocker: { protection: 'On', volume: 'FullyEncrypted' } }), 'on');
  assert.equal(encryptionFromEvidence({ bitlocker: { protection: 'Off', volume: 'FullyEncrypted' } }), 'suspended');
  assert.equal(encryptionFromEvidence({ shell: 1, bitlocker: { protection: 'Off', volume: 'FullyEncrypted' } }), 'unknown');
  assert.equal(encryptionFromEvidence({ shell: '1' }), 'unknown');
  assert.equal(encryptionFromEvidence(null), 'unknown');
});

function requestValue(overrides: Record<string, unknown> = {}, input: Record<string, unknown> = {}) {
  return { schemaVersion: 1, kind: RUN_REQUEST_KIND, dataClass: 'synthetic', authorityExpiresAt: '2026-12-27T00:00:00.000Z',
    outputRoot: 'C:\\Protected\\out', retention: { basis: 'Owner-approved synthetic rehearsal', expiresAt: '2027-06-01T00:00:00.000Z' },
    allowedFields: ['thread_identity', 'participants', 'sender', 'timestamp', 'message_kind', 'provenance'],
    inputs: [{ profile: 'messenger-secure-storage-v1', accountId: 'owner.messenger', archive: 'C:\\Protected\\messenger.zip',
      archiveSha256: 'a'.repeat(64), retrievedAt: '2026-12-01T00:00:00.000Z', self: { nativeIds: [] as string[], names: ['Owner'] }, ...input }],
    ...overrides };
}

test('run requests are strict and decline broader scope, other profiles and relabels', () => {
  const parse = (value: unknown, dataClass: 'synthetic' | 'private' = 'synthetic') => {
    try { parseRunRequest(Buffer.from(JSON.stringify(value)), dataClass, NOW); return 'accepted'; }
    catch (error) { return (error as { code?: string }).code; }
  };
  assert.equal(parse(requestValue()), 'accepted');
  assert.equal(parse({ ...requestValue(), extra: true }), 'protected_request_invalid');
  assert.equal(parse(requestValue({ dataClass: 'private' })), 'private_v2_workflow_disabled');
  assert.equal(parse(requestValue(), 'private'), 'private_v2_workflow_disabled');
  assert.equal(parse(requestValue({}, { profile: 'whatsapp-ios-txt-metadata-v1' })), 'private_v2_workflow_disabled');
  const second = { archive: 'C:\\Protected\\part2.zip', archiveSha256: 'b'.repeat(64) };
  const facebook = { profile: 'facebook-accounts-center-v1', additionalArchives: [second] };
  assert.equal(parse(requestValue({}, facebook)), 'accepted');
  for (const additionalArchives of [[], [second, second], [{ ...second, archiveSha256: 'a'.repeat(64) }],
    [{ ...second, archive: 'C:\\Protected\\out\\part2.zip' }]]) {
    assert.equal(parse(requestValue({}, { ...facebook, additionalArchives })), 'protected_request_invalid');
  }
  assert.equal(parse(requestValue({}, { additionalArchives: [second] })), 'protected_request_invalid');
  assert.equal(parse(requestValue({ allowedFields: [...requestValue().allowedFields, 'body'] })), 'protected_request_fields_declined');
  assert.equal(parse(requestValue({ allowedFields: requestValue().allowedFields.slice(1) })), 'protected_request_fields_declined');
  assert.equal(parse(requestValue({ authorityExpiresAt: '2026-12-19T00:00:00.000Z' })), 'protected_authority_expired');
  assert.equal(parse(requestValue({ authorityExpiresAt: '2027-02-01T00:00:00.000Z' })), 'protected_authority_too_long');
  assert.equal(parse(requestValue({ authorityExpiresAt: '2026-12-27T00:00:00Z' })), 'protected_request_invalid');
  assert.equal(parse(requestValue({ retention: { basis: 'x', expiresAt: '2026-12-01T00:00:00.000Z' } })),
    'protected_retention_expired');
  assert.equal(parse(requestValue({ retention: { basis: 'x', expiresAt: '2027-12-02T00:00:00.000Z' } })),
    'protected_retention_too_long');
  assert.equal(parse(requestValue({}, { archiveSha256: 'A'.repeat(64) })), 'protected_request_invalid');
  assert.equal(parse(requestValue({}, { archive: 'C:\\Protected\\out\\messenger.zip' })), 'protected_request_invalid');
  assert.equal(parse(requestValue({ outputRoot: 'C:\\Protected\\out\\' })), 'protected_request_invalid');
  assert.equal(parse(requestValue({ inputs: [requestValue().inputs[0], requestValue().inputs[0]] })), 'protected_request_invalid');
  // GroupMe names its owner only by exact user ID; owner names never apply.
  const groupMe = { profile: 'groupme-export-v1', archive: 'C:\\Protected\\groupme-metadata.zip', archiveSha256: 'b'.repeat(64) };
  assert.equal(parse(requestValue({}, { ...groupMe, self: { nativeIds: ['11'], names: [] as string[] } })), 'accepted');
  for (const self of [{ nativeIds: ['11'], names: ['Owner'] }, { nativeIds: [] as string[], names: [] as string[] },
    { nativeIds: ['ig-self'], names: [] as string[] }, { nativeIds: ['011'], names: [] as string[] }]) {
    assert.equal(parse(requestValue({}, { ...groupMe, self })), 'protected_request_invalid');
  }
  const three = [requestValue().inputs[0], { ...requestValue().inputs[0], profile: 'instagram-accounts-center-v1',
    archive: 'C:\\Protected\\instagram.zip', self: { nativeIds: ['ig-self'], names: [] as string[] } },
  { ...requestValue().inputs[0], ...groupMe, self: { nativeIds: ['11'], names: [] as string[] } }];
  assert.equal(parse(requestValue({ inputs: three })), 'accepted');
  assert.equal(parse(requestValue({ inputs: [...three, three[0]] })), 'protected_request_invalid');
});

const millis = (day: number) => Date.UTC(2026, 10, day, 12);
const messengerZip = () => fixtureZip([
  { name: 'Fixture_1.json', deflate: true, data: JSON.stringify({ participants: ['Owner', 'Friend'],
    threadName: 'DO-NOT-KEEP-TITLE', messages: [
      { senderName: 'Friend', timestamp: millis(2), type: 'text', text: 'DO-NOT-KEEP-BODY',
        reactions: [{ reaction: 'DO-NOT-KEEP-REACTION' }], share: { link: 'DO-NOT-KEEP-LINK' } },
      { senderName: 'Owner', timestamp: millis(5), type: 'media', media: [{ uri: 'DO-NOT-KEEP-MEDIA' }] }] }) },
  { name: 'Group_1.json', data: JSON.stringify({ participants: ['Owner', 'Friend', 'Pal'], threadName: 'DO-NOT-KEEP-TITLE',
    messages: [{ senderName: 'Pal', timestamp: millis(7), type: 'text', text: 'DO-NOT-KEEP-BODY' }] }) },
  { name: 'media/DO-NOT-KEEP-MEDIA.jpg', data: 'DO-NOT-KEEP-MEDIA', crc: 0 },
  { name: 'secrets/DO-NOT-KEEP-SECRET.json', data: JSON.stringify({ token: 'DO-NOT-KEEP-SECRET' }) }
]);
const instagramZip = () => fixtureZip([{ name: 'your_instagram_activity/messages/inbox/DONOTKEEPFOLDER_1/message_1.json',
  data: JSON.stringify({ participants: [{ id: 'ig-peer', name: 'Instagram Fixture' }, { id: 'ig-self', name: 'Owner' }],
    thread_id: 'thread-ig', title: 'Instagram Fixture', messages: [
      { message_id: 'm1', timestamp_ms: millis(3), sender_id: 'ig-peer', content: 'DO-NOT-KEEP-BODY',
        reactions: [{ reaction: 'DO-NOT-KEEP-REACTION' }], photos: [{ uri: 'DO-NOT-KEEP-MEDIA' }],
        share: { link: 'DO-NOT-KEEP-LINK' } },
      { timestamp_ms: millis(1), sender_id: 'ig-self' },
      { timestamp_ms: millis(6), sender_id: 'ig-self', sender_name: 'Unlisted Sender' },
      { timestamp_ms: millis(7), sender_id: 'ig-peer', recipient_ids: ['unlisted-id'] },
      { timestamp_ms: millis(8), sender_name: 'Unlisted Sender' }] }) }]);

test('native Meta rosters prove direct chats only when the owner is the sole self and there is no group signal', () => {
  for (const profile of ['instagram-accounts-center-v1', 'messenger-secure-storage-v1'] as const) {
    const messenger = profile === 'messenger-secure-storage-v1';
    const classify = (names: string[], title: string, extra = {}) => readMetaShard(profile, {
      participants: messenger ? names : names.map(name => ({ name })), [messenger ? 'threadName' : 'title']: title,
      messages: [], ...extra
    }, member => member.name === 'Owner').marker;
    assert.equal(classify(['Owner', 'Friend'], 'Friend'), 'direct');
    assert.equal(classify(['Owner', 'Friend', 'Pal'], 'Friend'), 'group');
    assert.equal(classify(['Other', 'Friend'], 'Friend'), 'unknown');
    assert.equal(classify(['Owner', 'Friend'], 'Weekend Plans'), messenger ? 'direct' : 'unknown');
    assert.equal(classify(['Owner', 'Friend'], 'Friend', { joinable_mode: { mode: 1 } }), 'unknown');
    assert.equal(classify(['Owner', 'Friend'], 'Friend', { is_group: true }), 'group');
    assert.equal(classify(['Owner', 'Owner'], 'Owner'), 'unknown');
  }
  assert.equal(readMetaShard('instagram-accounts-center-v1', {
    participants: [{ name: 'Owner' }, { id: 'peer-id', name: 'Friend' }, { name: 'Friend' }],
    title: 'Friend', messages: []
  }, member => member.name === 'Owner').marker, 'unknown');
});

function rehearsal(t: TestContext, archives: { profile: string; bytes: Buffer; parts?: Buffer[]; self: Record<string, string[]> }[],
  photoTransport?: typeof fetch) {
  // Windows TEMP may use a DOS short path; protected inputs require canonical paths.
  const root = fs.realpathSync.native(tempFolder(t, 'heartbeat-protected-run-'));
  const outputRoot = path.join(root, 'out');
  fs.mkdirSync(outputRoot);
  const inputs = archives.map(({ profile, bytes, parts, self }, index) => {
    const pin = (bytes: Buffer, suffix = '') => {
      const archive = path.join(root, `export-${index}${suffix}.zip`);
      fs.writeFileSync(archive, bytes);
      return { archive, archiveSha256: hash(bytes) };
    };
    return { profile, accountId: `owner-${index}`, ...pin(bytes), retrievedAt: '2026-12-01T00:00:00.000Z',
      ...(parts && { additionalArchives: parts.map((bytes, index) => pin(bytes, `-part${index + 2}`)) }),
      self: { nativeIds: [] as string[], names: [] as string[], ...self } };
  });
  const requestFile = path.join(root, 'run-request.json');
  fs.writeFileSync(requestFile, JSON.stringify(requestValue({ outputRoot, inputs,
    ...(photoTransport && { allowedFields: [...ALLOWED_FIELDS, PHOTO_FIELD] }) })));
  const everything = () => fs.readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(name => fs.statSync(path.join(root, name)).isFile() && !/\.zip$/.test(name))
    .map(name => fs.readFileSync(path.join(root, name), 'utf8')).join('\n');
  return { root, outputRoot, requestFile, inputs, everything, run: (overrides?: Partial<ProtectionProbes>) =>
    rehearseProtectedNativeMeta(requestFile, probes(overrides), () => NOW, photoTransport) };
}

test('daily captures that reuse a local chat ID keep separate review accounts; native local slots keep their name key', () => {
  const slot = (participantIndex: number, scope: Partial<ChartMember> = {}) => ({ source: 'messenger', reportedChatId: 'local-1',
    participantName: 'Sam Fixture', participantIndex, ...scope }) as ChartMember;
  const capture = (captureDigest: string) => slot(0, { captureDigest, snapshotChatIndex: 0 });
  assert.notEqual(reviewAccountKey(capture('a'.repeat(64))), reviewAccountKey(capture('b'.repeat(64))));
  assert.equal(reviewAccountKey(capture('a'.repeat(64))), reviewAccountKey(capture('a'.repeat(64))));
  assert.equal(reviewAccountKey(slot(0)), reviewAccountKey(slot(3)), 'a native local slot follows its unique name');
});

test('Facebook Messages parts preserve only thread metadata and add group contact without duplicating secure storage or Muse', windows, async t => {
  const entry = (thread: string, part: number, title: string, names: (string | { name: string; id: string })[],
    days: (number | [number, string, number?])[]) => ({
    name: `your_facebook_activity/messages/inbox/${thread}/message_${part}.json`,
    data: JSON.stringify({ title, participants: names.map(name => typeof name === 'string' ? { name } : name), messages: days.map(event => {
      const [day, sender, hour = 12] = typeof event === 'number' ? [event, 'Other Sender'] as const : event;
      return { timestamp_ms: Date.UTC(2026, 10, day, hour), sender_name: sender, content: 'DO-NOT-KEEP-BODY',
        photos: [{ uri: 'DO-NOT-KEEP-MEDIA.jpg' }] };
    }) })
  });
  const mojibake = (name: string) => Buffer.from(name, 'utf8').toString('latin1');
  const roster = ['Owner', mojibake('Ren\u00e9 Fixture'), 'Val Fixture'];
  const title = 'Caf\u00e9 Group';
  const fixture = rehearsal(t, [
    { profile: 'facebook-accounts-center-v1', self: { names: ['Owner'] },
      bytes: fixtureZip([entry('club', 1, mojibake(title), roster, [[16, 'Other Sender', 0], 16, 16]),
        entry('dm', 1, 'Friend', ['Owner', 'Friend'], [[1, 'Friend']]),
        { name: 'DO-NOT-KEEP-MEDIA.jpg', data: 'DO-NOT-KEEP-BYTES', crc: 0 }]),
      parts: [fixtureZip([entry('club', 2, mojibake(title), [...roster, 'Sam Fixture'], [-4, 20]),
        entry('dm', 2, 'Friend', ['Owner', { name: 'Friend', id: '1001' }], [[2, 'Owner'], 25])])] },
    { profile: 'messenger-secure-storage-v1', bytes: messengerZip(), self: { names: ['Owner'] } }
  ]);
  const check = await rehearseNativeMetaCheck(fixture.requestFile, probes(), NOW);
  assert.ok(check.sources.every(source => !source.blocking));
  assert.deepEqual(fs.readdirSync(fixture.outputRoot), []);
  await fixture.run();
  const run = path.join(fixture.outputRoot, 'run');
  const file = path.join(run, 'native-meta-facebook-accounts-center.json');
  const facebook = readNativeMetaInput(file, 'synthetic', NOW);
  const secure = readNativeMetaInput(path.join(run, 'native-meta-messenger.json'), 'synthetic', NOW);
  const at = (day: number) => new Date(millis(day)).toISOString();
  const group = facebook.records.find(chat => chat.chatType === 'group')!;
  assert.deepEqual(group.activityDays, [at(-4), '2026-11-16T00:00:00.000Z', at(16), at(20)]);
  assert.equal(group.reportedLatestSentAt, at(20));
  assert.equal(group.threadTitle, title);
  assert.deepEqual(group.participants.map(member => member.name), ['Ren\u00e9 Fixture', 'Val Fixture', 'Sam Fixture']);
  const dm = facebook.records.find(chat => chat.chatType === 'one_to_one')!;
  assert.deepEqual(dm.activityDays, [at(1), at(2), at(25)]);
  assert.deepEqual(dm.directActivityDays, [at(1), at(2)]);
  assert.deepEqual(dm.participants, [{ name: 'Friend', id: '1001' }]);
  assert.equal(dm.directEvents, undefined);
  const directOnly = mergeNativeMeta([], [{ ...facebook, records: [dm] }]).graph;
  assert.equal(directOnly[0].records[0].reportedLatestSentAt, at(2));
  assert.deepEqual(directOnly[0].records[0].activityDays, [at(1), at(2)]);
  assert.doesNotMatch(fixture.everything(), /DO-NOT-KEEP/);
  const museGroup: MuseRecency['records'][number] = { chatType: 'group', reportedChatId: 'muse-club', groupName: title,
    participants: [...group.participants].reverse(), reportedLatestSentAt: at(17), nativeEvidenceVerified: false };
  const muse: MuseRecency = { source: 'messenger', coverage: 'partial', retrievedAt: '2026-12-01T00:00:00.000Z',
    records: [museGroup], gaps: [] };
  const { graph, overlap } = mergeNativeMeta([muse], [facebook, secure]);
  assert.equal(graph.flatMap(source => source.records).length, 3);
  assert.equal(overlap.get(facebook.profile)?.sameNames, 2);
  assert.equal(overlap.get(secure.profile)?.shown, 2);
  assert.deepEqual(graph[0].records[0].participants, museGroup.participants);
  assert.equal(graph[0].records[0].reportedChatId, 'muse-club');
  assert.equal(graph[0].records[0].lastActivityAt, at(20));
  assert.equal(graph[0].records[0].reportedLatestSentAt, at(17));
  const mergedDM = graph[1].records.find(chat => chat.chatType === 'one_to_one')!;
  assert.equal(mergedDM.reportedLatestSentAt, at(5));
  assert.equal(mergedDM.reportedChatId, secure.records.find(chat => chat.chatType === 'one_to_one')?.reportedChatId);
  assert.equal(mergedDM.directEvents?.length, 2);

  const contacts = group.participants.map(({ name }, index): SavedContact => ({ displayName: name, sourceKey: `sheet-${index}`, addresses: [],
    sheet: { householdId: null } }));
  const model = connectionModel({ observations: null, muse: graph, contacts, timeZone: 'UTC' });
  const dates = savedGroupDates(model, NOW.toISOString());
  assert.deepEqual(contacts.map(({ sourceKey }) => dates.get(sourceKey)?.[0]?.at), [at(20), at(20), at(20)]);
  const club = model.chats.find(chat => chat.label === title)!;
  assert.deepEqual([...model.activityDatesByChat!.get(club.id)!], [-4, 16, 20].map(day => at(day).slice(0, 10)));
  const pacific = connectionModel({ observations: null, muse: graph, contacts, timeZone: 'America/Los_Angeles' });
  assert.ok(pacific.activityDatesByChat!.get(club.id)?.has('2026-11-15'), 'preserve the local date before a UTC midnight boundary');
  const before = connectionModel({ observations: null, muse: mergeNativeMeta([muse], [secure]).graph, contacts,
    timeZone: 'UTC', collectLinkEvidence: true });
  const after = connectionModel({ observations: null, muse: graph, contacts, timeZone: 'UTC', collectLinkEvidence: true });
  const nameOnly = museGroup.participants.findIndex(member => member.id === null);
  assert.ok(nameOnly >= 0);
  const rosterMember = { source: 'messenger' as const, reportedChatId: 'muse-club',
    participantIndex: nameOnly, participantName: museGroup.participants[nameOnly].name };
  const oldKeys = trackingMemberKeys([rosterMember], before.linkCaptureKeys, undefined, before.linkRosterRefs);
  assert.equal(oldKeys.length, 1);
  assert.ok(trackingMemberKeys([rosterMember], after.linkCaptureKeys, undefined, after.linkRosterRefs,
    after.legacyTrackingKeys).includes(oldKeys[0]), 'keep the prior tracking decision on an unchanged roster slot');
  const anonymousMuse: MuseRecency = { ...muse, records: [{ ...museGroup, reportedChatId: null }] };
  const trackingModel = (sources: MuseRecency[], includeFacebook: boolean) => connectionModel({ observations: null,
    muse: mergeNativeMeta(sources, includeFacebook ? [facebook, secure] : [secure]).graph, contacts,
    timeZone: 'UTC', collectLinkEvidence: true });
  const anonymousBefore = trackingModel([anonymousMuse], false);
  const anonymousAfter = trackingModel([anonymousMuse], true);
  const anonymousMember = (model: typeof anonymousBefore) => [...model.linkEvidence.values()].flatMap(facts => facts.members)
    .find(member => 'captureDigest' in member && member.participantName === rosterMember.participantName);
  const beforeMember = anonymousMember(anonymousBefore), afterMember = anonymousMember(anonymousAfter);
  assert.ok(beforeMember && afterMember);
  assert.deepEqual(trackingMemberKeys([afterMember]), trackingMemberKeys([beforeMember]),
    'keep the capture-scoped decision when native overlap retains the original slot');
  const ambiguousTracking = mergeNativeMeta([anonymousMuse, anonymousMuse], [facebook, secure]).graph
    .find(source => source.nativeProfile === facebook.profile)?.legacyTrackingKeys;
  assert.equal(ambiguousTracking?.has(`snapshot|messenger|0|${nameOnly}`), false,
    'do not alias anonymous slots shared across captures');
  const unknownMuse: MuseRecency = { ...muse, records: [{ ...museGroup, chatType: 'unknown' }] };
  const unknownBefore = trackingModel([unknownMuse], false), unknownAfter = trackingModel([unknownMuse], true);
  const [unknownKey] = trackingMemberKeys([rosterMember], unknownBefore.linkCaptureKeys, undefined, unknownBefore.linkRosterRefs);
  assert.ok(unknownKey);
  assert.ok(trackingMemberKeys([rosterMember], unknownAfter.linkCaptureKeys, undefined, unknownAfter.linkRosterRefs,
    unknownAfter.legacyTrackingKeys).includes(unknownKey), 'keep the prior tracking decision for an unclassified roster');
  assert.ok(activityRows({ graph: model, contacts: new Map(), zone: 'UTC', observations: null, buildAt: '2030-01-01T00:00:00.000Z' }).some(row => row.group && !row.direct && row.at === at(20)));
  const coverage = fieldCoverage({ snapshot: { source: 'google-contacts', contacts: [] }, observations: null,
    graphMuse: graph, museCount: 1, gmail: null, gmailNames: null, selfLinks: null }, model);
  const facebookCoverage = coverage.sources.find(row => row.card === 'native-meta-facebook-accounts-center');
  assert.equal(facebookCoverage?.fields.groupName.chart.present, 1);
  assert.equal(facebookCoverage?.fields.chatDate.chart.present, 2);
  assert.equal(facebookCoverage?.fields.chatParticipants.chart.present, 2);
  assert.equal(facebookCoverage?.fields.personName.chart.present, 4);
  const incompatible = { ...museGroup, groupName: 'Different group' };
  assert.equal(mergeNativeMeta([{ ...muse, records: [incompatible] }], [facebook]).graph.flatMap(source => source.records).length, 3);
  const secondGroup = { ...group, reportedChatId: 'local-other-club', threadTitle: 'Different group' };
  const repeatedRoster = mergeNativeMeta([muse], [{ ...facebook, records: [group, secondGroup] }]).graph;
  assert.equal(repeatedRoster[0].records[0].lastActivityAt, at(20));
  assert.deepEqual(repeatedRoster[1].records.map(chat => chat.groupName), ['Different group']);

  const ambiguous = { ...secondGroup, threadTitle: title };
  for (const records of [[group, ambiguous], [ambiguous, group]]) {
    const contested = mergeNativeMeta([muse], [{ ...facebook, records }]);
    assert.equal(contested.overlap.get(facebook.profile)?.shown, 2);
    assert.equal(contested.graph[0].records[0].reportedLatestSentAt, at(17));
  }

  const approvalKey = (chat: string | null) => participantApprovalKey('messenger', chat ?? '', group.participants[0].name ?? '', 0,
    group.participants[0].id ?? undefined);
  const photoLinks = new Map([[approvalKey(group.reportedChatId), { name: group.participants[0].name, key: 'id:221' }]]);
  const reviewed = mergeNativeMeta([muse], [{ ...facebook, records: [group] }], { photoLinks }).graph;
  assert.equal(reviewed[1].records[0].reportedChatId, group.reportedChatId);
  connectionModel({ muse: reviewed, observations: null, photoLinks, timeZone: 'UTC' });
  const unnamedSlot = group.participants.findIndex(member => member.id === null && member.name && member.name !== 'Owner');
  assert.ok(unnamedSlot >= 0);
  const v4Rejection = legacyChatReviewKey({ source: 'messenger', reportedChatId: group.reportedChatId,
    participantIndex: unnamedSlot, participantName: group.participants[unnamedSlot].name });
  const rejectedContact = contacts.find((_, index) => index !== unnamedSlot)!.sourceKey;
  const peopleLinks = { people: [], rejections: [{ person: 'f'.repeat(64), contact: rejectedContact, accounts: [v4Rejection] }] } as
    unknown as PeopleLinks;
  const pinned = mergeNativeMeta([muse], [{ ...facebook, records: [group] }], { peopleLinks }).graph;
  assert.equal(pinned[1].records[0].reportedChatId, group.reportedChatId, 'a saved v4 slot-key rejection still pins its native slot');
  const pinnedModel = connectionModel({ muse: pinned, observations: null, contacts, timeZone: 'UTC', collectLinkEvidence: true });
  const pinnedReview = stablePeopleReview(peopleLinks, pinnedModel, new Map(contacts.map(row => [row.sourceKey, row])));
  assert.deepEqual([pinnedReview.rejections.length, pinnedReview.attention], [1, []], 'and the rejection stays active');
  const slotReview = (model: typeof pinnedModel, reviewedMuse?: MuseRecency[]) => stablePeopleReview(peopleLinks, model,
    new Map(contacts.map(row => [row.sourceKey, row])), undefined, reviewedMuse).attention.map(row => row.reason);
  const idGroup = { ...group, participants: group.participants.map((member, index) =>
    index === unnamedSlot ? { ...member, id: 'https://www.facebook.com/id.backed' } : member) };
  const idModel = connectionModel({ muse: mergeNativeMeta([], [{ ...facebook, records: [idGroup] }]).graph, observations: null,
    contacts, timeZone: 'UTC', collectLinkEvidence: true });
  assert.deepEqual(slotReview(idModel), ['missing-person'], 'a slot hash never resolves to an ID-backed native account');
  const duplicated = { ...museGroup, reportedChatId: group.reportedChatId,
    participants: [...group.participants, { name: group.participants[unnamedSlot].name, id: null }] };
  assert.deepEqual(slotReview(pinnedModel, [{ ...muse, records: [duplicated] }]), ['missing-person'],
    'a slot the reviewed roster left ambiguous stays unresolved');
  // A pre-chat-name decision on an ID-less daily-capture slot in a real (non-local) chat names its capture key.
  const dailyMuse: MuseRecency = { ...muse, records: [{ ...museGroup, museReviewSlots: museGroup.participants.map((p, participantIndex) =>
    p.id === null ? { captureDigest: 'c'.repeat(64), snapshotChatIndex: 0, participantIndex } : null) }] };
  const dailyModel = connectionModel({ muse: mergeNativeMeta([dailyMuse], []).graph, observations: null, contacts, timeZone: 'UTC',
    collectLinkEvidence: true });
  const dailyMember = [...dailyModel.linkEvidence.values()].flatMap(facts => facts.members)
    .find((member): member is Extract<ChartMember, { reportedChatId: unknown }> => 'captureDigest' in member && !!member.captureDigest &&
      member.reportedChatId === 'muse-club' && member.participantName === rosterMember.participantName);
  assert.ok(dailyMember);
  const captureKey = hashJSON([memberRef(dailyMember), dailyMember.participantName]);
  const captureLinks = { people: [], rejections: [{ person: 'f'.repeat(64), contact: rejectedContact, accounts: [captureKey] }] } as
    unknown as PeopleLinks;
  const captureReview = stablePeopleReview(captureLinks, dailyModel, new Map(contacts.map(row => [row.sourceKey, row])));
  assert.deepEqual([captureReview.rejections.length, captureReview.attention], [1, []],
    'a saved capture-key rejection still resolves on the same daily export');
  assert.notEqual(captureReview.rejections[0].accounts?.[0], captureKey, 'and now names the current account');
  // A newer daily export changes the capture; the retained export passed as reviewed evidence still recovers the old key.
  const dailyAt = (retrievedAt: string): MuseRecency => ({ ...muse, retrievedAt, records: [{ ...museGroup, lastActivityAt: at(17) }] });
  const olderDaily = dailyAt('2026-12-01T00:00:00.000Z'), newerDaily = dailyAt('2026-12-02T00:00:00.000Z');
  const olderMember = [...connectionModel({ muse: mergeNativeMeta([olderDaily], []).graph, observations: null, contacts, timeZone: 'UTC',
    collectLinkEvidence: true }).linkEvidence.values()].flatMap(facts => facts.members)
    .find((member): member is Extract<ChartMember, { reportedChatId: unknown }> =>
      'captureDigest' in member && !!member.captureDigest && member.participantName === rosterMember.participantName);
  assert.ok(olderMember);
  const olderKey = hashJSON([memberRef(olderMember), olderMember.participantName]);
  const newerModel = connectionModel({ muse: mergeNativeMeta([newerDaily], []).graph, observations: null, contacts, timeZone: 'UTC',
    collectLinkEvidence: true });
  const replaced = (reviewed?: MuseRecency[]) => stablePeopleReview({ ...captureLinks, rejections: [{ ...captureLinks.rejections[0],
    accounts: [olderKey] }] } as PeopleLinks, newerModel, new Map(contacts.map(row => [row.sourceKey, row])), undefined, reviewed);
  assert.deepEqual(replaced().attention.map(row => row.reason), ['missing-person'], 'a replaced capture alone cannot vouch for the old key');
  const recovered = replaced([olderDaily]);
  assert.deepEqual([recovered.rejections.length, recovered.attention], [1, []],
    'the retained older export recovers its capture-key rejection');

  const exact = { ...group, reportedChatId: '1000', threadTitle: 'Former Title',
    participants: [{ ...group.participants[0], id: '2002' }, ...group.participants.slice(1)] };
  const collision = { ...exact, participants: group.participants };
  const collisionLinks = new Map([[approvalKey('1000'), { name: group.participants[0].name, key: 'id:221' }]]);
  const differentPeer = { ...museGroup, reportedChatId: '1000',
    participants: [{ name: 'Different Person', id: '2003' }, ...group.participants.slice(1)] };
  const distinct = mergeNativeMeta([{ ...muse, records: [differentPeer] }], [{ ...facebook, records: [collision] }],
    { photoLinks: collisionLinks }).graph;
  assert.notEqual(distinct[0].records[0].reportedChatId, '1000');
  assert.equal(distinct[1].records[0].reportedChatId, '1000');
  connectionModel({ muse: distinct, observations: null, photoLinks: collisionLinks, timeZone: 'UTC' });
  for (const records of [[group, exact], [exact, group]]) {
    const contested = mergeNativeMeta([{ ...muse, records: [{ ...museGroup, reportedChatId: '1000' }] }],
      [{ ...facebook, records }]);
    assert.equal(contested.overlap.get(facebook.profile)?.exactChatId, 1);
    assert.equal(contested.graph[0].records[0].facebook?.chat.reportedChatId, '1000');
    assert.equal(contested.graph[1].records[0].reportedChatId, group.reportedChatId);
  }
  const earlier = { ...museGroup, reportedChatId: '1000',
    participants: [{ name: null, id: '2002' }, ...group.participants.slice(1), { name: 'Only In Muse', id: null }] };
  const ranked = mergeNativeMeta([{ ...muse, records: [earlier] }], [{ ...facebook, records: [group, exact] }]);
  assert.equal(ranked.overlap.get(facebook.profile)?.exactChatId, 1);
  assert.equal(ranked.graph[0].records[0].participants[0].name, group.participants[0].name);
  assert.equal(ranked.graph[1].records[0].reportedChatId, group.reportedChatId);
  const extra: SavedContact = { displayName: 'Only In Muse', sourceKey: 'sheet-extra', addresses: [], sheet: { householdId: null } };
  const rankedModel = connectionModel({ observations: null, muse: ranked.graph, contacts: [...contacts, extra], timeZone: 'UTC' });
  assert.equal(savedGroupDates(rankedModel, NOW.toISOString()).get(extra.sourceKey)?.[0]?.day, at(17).slice(0, 10),
    'a Muse-only member keeps the Muse group date');
  assert.equal(rankedModel.nodes.find(node => node.sheetContactKey === extra.sourceKey)?.lastActivity, at(17).slice(0, 10));
  const rankedCoverage = fieldCoverage({ snapshot: { source: 'google-contacts', contacts: [] }, observations: null,
    graphMuse: ranked.graph, museCount: 1, gmail: null, gmailNames: null, selfLinks: null }, rankedModel);
  assert.equal(rankedCoverage.sources.find(row => row.card === 'native-meta-facebook-accounts-center')?.fields.groupName.lost, 1);
  assert.equal(ranked.graph[0].records[0].facebook?.chat.threadTitle, 'Former Title');

  const oldMuse: MuseRecency = { ...muse, retrievedAt: at(-3),
    records: [{ ...museGroup, reportedLatestSentAt: at(-5) }] };
  const oldGroup = { ...group, reportedLatestSentAt: at(-4), activityDays: [at(-4)] };
  const aged = mergeNativeMeta([oldMuse], [{ ...facebook, records: [oldGroup] }]).graph;
  const agedModel = connectionModel({ observations: null, muse: aged, contacts, timeZone: 'UTC' });
  assert.ok(agedModel.nodes.length > 0 && agedModel.nodes.every(node => node.ring === 'older'));
  assert.equal(agedModel.groups[0].ring, 'older');

  const museDm: MuseRecency['records'][number] = { chatType: 'one_to_one', reportedChatId: '9000',
    participants: [{ name: 'Friend', id: null }], reportedLatestSentAt: at(1), nativeEvidenceVerified: false };
  const secureDm: typeof dm = { ...dm, reportedChatId: 'local-secure-dm', participants: museDm.participants,
    reportedLatestSentAt: at(19), activityDays: undefined };
  const updated = mergeNativeMeta([{ ...muse, records: [museDm] }],
    [{ ...secure, records: [secureDm] }, { ...facebook, records: [dm] }]);
  assert.deepEqual(updated.graph.flatMap(source => source.records.map(chat => chat.lastActivityAt)), [at(19)]);
  assert.equal(updated.graph[0].records[0].reportedLatestSentAt, at(1));
  assert.equal(updated.graph[0].records[0].directEvents, undefined);
  const exactMuse = { ...museDm, reportedChatId: '9000' };
  const exactSecure = { ...secureDm, reportedChatId: '9000', participants: [{ name: 'Friend', id: '8001' }] };
  const conflicting = mergeNativeMeta([{ ...muse, records: [exactMuse] }], [
    { ...secure, records: [exactSecure] }, { ...facebook, records: [{ ...dm, reportedChatId: '9000' }] },
  ]);
  assert.equal(conflicting.graph[0].records[0].nativePeerId?.id, '8001');
  assert.equal(conflicting.overlap.get(facebook.profile)?.shown, 1);
  assert.deepEqual(purgeProtectedRun(run, 'synthetic'), { purged: 2 });
  fs.appendFileSync(fixture.inputs[0].additionalArchives![0].archive, 'changed');
  await assert.rejects(fixture.run(), { code: 'native_meta_archive_digest' });
  assert.deepEqual(fs.readdirSync(fixture.outputRoot), ['run-failure.json']);
});

test('approved protected photos save only thread images and eligible GroupMe photos; failure leaves no reference', windows, async t => {
  const image = Buffer.concat([PNG_SIGNATURE, Buffer.alloc(16)]);
  const avatar = Buffer.concat([image, Buffer.from([1])]);
  const groupImage = Buffer.concat([image, Buffer.from([3])]);
  const folder = 'messages/inbox/group-fixture', imagePath = `${folder}/photos/portrait.png`;
  const other = 'https://i.groupme.com/synthetic-peer', missing = 'https://i.groupme.com/synthetic-unavailable';
  const group = 'https://i.groupme.com/cafe';
  const requested: string[] = [];
  const transport: typeof fetch = async (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    requested.push(String(url));
    const bytes = url === other ? avatar : url === group ? groupImage : null;
    return bytes ? new Response(bytes, { headers: { 'content-type': 'image/png' } }) : new Response(null, { status: 404 });
  };
  const fixture = rehearsal(t, [
    { profile: 'instagram-accounts-center-v1', self: { names: ['Owner'] }, bytes: fixtureZip([
      { name: `${folder}/message_1.json`, data: JSON.stringify({
        participants: ['Owner', 'Friend', 'Pal'].map(name => ({ name })), image: { uri: imagePath }, messages: [
          { sender_name: 'Friend', timestamp_ms: millis(1), photos: [{ uri: `${folder}/photos/not-the-thread-image.png` }] }
        ]
      }) },
      { name: imagePath, data: image },
      { name: `${folder}/photos/not-the-thread-image.png`, data: Buffer.concat([image, Buffer.from([2])]) }
    ]) },
    { profile: 'groupme-export-v1', self: { nativeIds: ['11'] }, bytes: fixtureZip([
      { name: 'profile/profile.json', data: '{"id":"11"}' },
      { name: '11_12/conversation.json', data: JSON.stringify({ other_user: { id: '12', name: 'Friend', image_url: other } }) },
      { name: '11_12/message.json', data: '[]' },
      { name: '1001/conversation.json', data: JSON.stringify({ id: '1001', name: 'Group with Photo',
        image_url: 'http://i.groupme.com/cafe', members: [
        { user_id: '11', image_url: 'https://i.groupme.com/excluded-owner' }, { user_id: '12' },
        { user_id: '13', name: 'Pal', avatar_url: missing }, { user_id: '14', image_url: 'https://other.example/image' }
      ] }) },
      { name: '1001/message.json', data: '[]' },
      { name: '1002/conversation.json', data: JSON.stringify({ id: '1002',
        image_url: 'http://i.groupme.com/excluded-muted-group', members: [
        { user_id: '11', muted: true }, { user_id: '15', image_url: 'https://i.groupme.com/excluded-muted' }
      ] }) },
      { name: '1002/message.json', data: '[]' },
      { name: '1003/conversation.json', data: JSON.stringify({ id: '1003', name: 'Group without Photo', members: [
        { user_id: '11' }, { user_id: '12' }
      ] }) },
      { name: '1004/conversation.json', data: JSON.stringify({ id: '1004', name: '   ', members: [
        { user_id: '11' }, { user_id: '13' }
      ] }) }
    ]) }
  ], transport);
  const result = await fixture.run();
  assert.deepEqual(requested, [other, missing, group]);
  assert.deepEqual(result.photoCoverage, [
    { source: 'instagram', eligibleGroups: 1, saved: 1, missing: 0 },
    { source: 'groupme', eligiblePeople: 3, withAvatarReference: 2, downloadsAttempted: 3, saved: 1, missing: 2,
      urlOutcomes: { saved: 2, unavailable: 1, too_large: 0, timeout: 0, wrong_type: 0, network_error: 0, cache_full: 0 },
      retried: 0, downscaled: 0, legacyUrls: 1, eligibleGroups: 3, savedGroups: 1, missingGroups: 2 }
  ]);
  const receipt = JSON.parse(fs.readFileSync(path.join(fixture.outputRoot, 'run', 'run-receipt.json'), 'utf8'));
  assert.deepEqual(receipt.outputs.find((output: { source: string }) => output.source === 'groupme').photoAttempts, [
    { kind: 'group', id: '1001', outcome: 'saved', attempts: 1, legacy: true },
    { kind: 'person', id: '12', outcome: 'saved', attempts: 1 },
    { kind: 'person', id: '13', outcome: 'unavailable', attempts: 1, httpStatus: 404 }
  ]);
  const run = path.join(fixture.outputRoot, 'run');
  const instagram = readNativeMetaInput(path.join(run, 'native-meta-instagram.json'), 'synthetic', NOW);
  assert.deepEqual(instagram.photos?.get(instagram.records[0].groupPhoto)?.bytes, image);
  const groupme = readNativeMetaInput(path.join(run, 'native-meta-groupme.json'), 'synthetic', NOW);
  assert.deepEqual([...groupme.avatarPhotos.keys()], ['12']);
  assert.deepEqual(groupme.photos?.get(groupme.avatarPhotos.get('12'))?.bytes, avatar);
  const graph = mergeNativeMeta([], [instagram, groupme]).graph;
  assert.equal(graph[0].records[0].groupPhoto.digest, hash(image));
  assert.equal(graph[1].avatarPhotos?.get('13'), undefined);
  const groups = connectionModel({ observations: null, muse: graph }).groups.filter(node => node.platforms.includes('groupme'));
  assert.deepEqual(groups.map(node => [node.label, node.photo]), [
    ['Group with Photo', [...groupme.photos.values()].find(photo => photo.digest === hash(groupImage))?.file],
    ['Group without Photo', null], ['Pal', null]
  ]);
  const expectedAvatars = [['12', [other]], ['13', [missing]]] as const;
  assert.deepEqual(groupme.avatarUrls, new Map<string, readonly string[]>(expectedAvatars));
  const outputs = fixture.everything().replace(`"avatarUrls":${JSON.stringify(expectedAvatars)}`, '');
  assert.ok(!outputs.includes('i.groupme.com') && !outputs.includes(imagePath));
  assert.deepEqual(purgeProtectedRun(run, 'synthetic'), { purged: 5 });
});

test('a protected rehearsal projects allowlisted metadata only, records the canary and purges exactly', windows, async t => {
  const fixture = rehearsal(t, [
    { profile: 'messenger-secure-storage-v1', bytes: messengerZip(), self: { names: ['Owner'] } },
    { profile: 'instagram-accounts-center-v1', bytes: instagramZip(), self: { nativeIds: ['ig-self'] } }]);
  const result = await fixture.run();
  assert.equal(result.outputs, 2);
  assert.ok(result.canaries.every(canary => canary.passed));
  const run = path.join(fixture.outputRoot, 'run');
  assert.deepEqual(fs.readdirSync(fixture.outputRoot), ['run']);
  assert.deepEqual(fs.readdirSync(run).sort(), ['native-meta-instagram.json', 'native-meta-messenger.json', 'run-receipt.json']);
  const all = fixture.everything();
  for (const sentinel of SENTINELS) assert.ok(!all.includes(sentinel), sentinel);
  const receipt = JSON.parse(fs.readFileSync(path.join(run, 'run-receipt.json'), 'utf8'));
  assert.equal(receipt.status, 'committed');
  assert.deepEqual(receipt.inputs.map((input: { canary: { selectedShards: number; passed: boolean } }) =>
    [input.canary.selectedShards, input.canary.passed]), [[2, true], [1, true]]);
  for (const output of receipt.outputs) assert.equal(output.sha256, hash(fs.readFileSync(path.join(run, output.file))));

  const messenger = readNativeMetaInput(path.join(run, 'native-meta-messenger.json'), 'synthetic', NOW);
  assert.deepEqual(messenger.records.map(row => [row.chatType, row.participants.map(p => p.name), row.reportedLatestSentAt]).sort(),
    [['group', ['Friend', 'Pal'], new Date(millis(7)).toISOString()],
      ['one_to_one', ['Friend'], new Date(millis(5)).toISOString()]]);
  assert.ok(messenger.records.every(row => row.reportedChatId.startsWith('local-')));
  assert.deepEqual(messenger.records.find(row => row.chatType === 'one_to_one').directEvents,
    [[millis(2), 'incoming'], [millis(5), 'outgoing']]);
  assert.ok(messenger.limitations.includes('other_json_unread'));
  const instagram = readNativeMetaInput(path.join(run, 'native-meta-instagram.json'), 'synthetic', NOW);
  assert.deepEqual(instagram.records, [{ chatType: 'one_to_one', reportedChatId: 'thread-ig',
    instagramUsernameKey: hashJSON(['instagram-dm-username', 'donotkeepfolder']),
    participants: [{ name: 'Instagram Fixture', id: 'ig-peer' }], reportedLatestSentAt: new Date(millis(3)).toISOString(),
    directEvents: [[millis(3), 'incoming'], [millis(1), 'outgoing']] }]);
  assert.ok(!instagram.limitations.includes('self_unidentified'));

  // Instagram and Messenger stay distinct sources with partial coverage and their own retrieval dates.
  const tiles = dashboardSources({ snapshot: { source: 'contacts-csv', contacts: [] as unknown[], importedAt: NOW.toISOString(), exportedAt: null as string | null } as never,
    observations: null, muse: [], nativeMeta: [messenger, instagram], photoRounds: [] })
    .filter(source => source.source.startsWith('native-meta-'));
  assert.deepEqual(tiles.map(tile => [tile.source, tile.family, tile.retrievedAt, tile.coverage.completeness]), [
    ['native-meta-messenger', 'messenger', '2026-12-01T00:00:00.000Z', 'partial'],
    ['native-meta-instagram', 'instagram', '2026-12-01T00:00:00.000Z', 'partial']]);

  assert.throws(() => readNativeMetaInput(path.join(run, 'native-meta-instagram.json'), 'synthetic',
    new Date('2027-06-02T00:00:00.000Z')), { code: 'native_meta_input_expired' });
  const candidate = path.join(fixture.root, 'candidate.json');
  fs.writeFileSync(candidate, JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(run, 'native-meta-instagram.json'), 'utf8')),
    profileStatus: 'candidate' }));
  assert.throws(() => readNativeMetaInput(candidate, 'synthetic', NOW), { code: 'native_meta_input_candidate' });

  fs.writeFileSync(path.join(run, 'unlisted.json'), '{}');
  assert.throws(() => purgeProtectedRun(run, 'synthetic'), { code: 'protected_purge_scope' });
  fs.unlinkSync(path.join(run, 'unlisted.json'));
  assert.deepEqual(purgeProtectedRun(run, 'synthetic'), { purged: 2 });
  assert.deepEqual(fs.readdirSync(fixture.outputRoot), []);
});

test('Instagram direct chat folders distinguish usernames with or without native IDs', windows, async t => {
  const entries = ['Fixture.One_10001', 'fixture.one_10002', 'fixture_two_10003', 'folder-without-handle'].map(folder => ({
    name: `your_instagram_activity/messages/inbox/${folder}/message_1.json`,
    data: JSON.stringify({ participants: [{ name: 'Fixture Peer', ...(folder === 'fixture_two_10003' && { id: '20003' }) }, { name: 'Owner' }],
      title: 'Fixture Peer', messages: [{ timestamp_ms: millis(3), sender_name: 'Fixture Peer' }] })
  }));
  const fixture = rehearsal(t, [{ profile: 'instagram-accounts-center-v1', bytes: fixtureZip(entries), self: { names: ['Owner'] } }]);
  await fixture.run();
  const native = readNativeMetaInput(path.join(fixture.outputRoot, 'run', 'native-meta-instagram.json'), 'synthetic', NOW);
  const keys = native.records.map(row => row.instagramUsernameKey).filter(Boolean);
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 2);
  const hashes = ['fixture.one', 'fixture_two'].map(name => hashJSON(['instagram-dm-username', name]));
  assert.deepEqual(hashes.map(key => keys.filter(value => value === key).length), [2, 1]);
  assert.equal(native.records.find(row => row.participants[0].id === '20003')?.instagramUsernameKey, hashes[1]);
  for (const { name } of entries) assert.ok(!fixture.everything().includes(name.split('/')[3]), name);
  const graph = mergeNativeMeta([], [{ ...native, records: native.records.filter(row => row.instagramUsernameKey) }]).graph;
  const model = connectionModel({ observations: null, muse: graph, timeZone: 'UTC' });
  assert.equal(model.nodes.length, 2);
  assert.deepEqual(model.nodes.map(node => node.chats.length).sort(), [1, 2]);
  assert.equal(model.nameMatches?.guards?.get('fixture peer')?.[0]?.reason, 'namesake');
});

test('secure storage matches approved names after normalization but never guesses an absent owner', windows, async t => {
  const peer = `Friend${'\u0344'.repeat(128)}`;
  const bytes = fixtureZip([
    { name: 'Direct_1.json', data: JSON.stringify({
      participants: ['  Own\u00e9r ', peer], threadName: 'Synthetic title',
      messages: [{ senderName: 'Owne\u0301r', timestamp: millis(1), type: 'text' },
        { senderName: ` ${peer} `, timestamp: millis(2), type: 'text' },
        { senderName: 'OWN\u00c9R', timestamp: millis(3), type: 'text' }]
    }) },
    { name: 'Unknown_1.json', data: JSON.stringify({
      participants: ['Own\u00e9ra', 'Pal'], threadName: 'Pal',
      messages: [{ senderName: 'Pal', timestamp: millis(4), type: 'text' },
        { senderName: 'Own\u00e9r', timestamp: millis(5), type: 'text' }]
    }) }
  ]);
  const fixture = rehearsal(t, [{ profile: 'messenger-secure-storage-v1', bytes, self: { names: ['Owne\u0301r'] } }]);
  await fixture.run();
  const messenger = readNativeMetaInput(path.join(fixture.outputRoot, 'run', 'native-meta-messenger.json'), 'synthetic', NOW);
  assert.deepEqual(messenger.records.map(row => [row.chatType, row.participants.map(member => member.name), row.directEvents]).sort(),
    [['one_to_one', [peer], [[millis(1), 'outgoing'], [millis(2), 'incoming']]],
      ['unknown', ['Own\u00e9ra', 'Pal'], undefined]]);
  assert.ok(messenger.limitations.includes('self_unidentified'));
});

test('secure storage records a shared date only for the owner and unambiguous group authors', windows, async t => {
  const record = (threadId: string, messages: [string, number][]) => ({
    participants: ['Owner', 'Friend  Peer', 'Silent Member'], threadId, threadName: 'DO-NOT-KEEP-TITLE',
    threadType: 'RegularGroup', messages: messages.map(([senderName, day]) =>
      ({ senderName, timestamp: millis(day), type: 'text', text: 'DO-NOT-KEEP-BODY' }))
  });
  const bytes = fixtureZip([
    { name: 'Group_1.json', data: JSON.stringify(record('paired', [['Owner', 6], ['Not On Roster', 10]])) },
    { name: 'Group_2.json', data: JSON.stringify(record('paired', [['Friend  Peer', 8], ['Friend Peer', 9]])) },
    { name: 'NoOwner_1.json', data: JSON.stringify(record('no-owner-message', [['Friend  Peer', 8]])) },
    { name: 'OldOwner_1.json', data: JSON.stringify(record('earlier-shared-date', [['Owner', 2], ['Friend  Peer', 8]])) }
  ]);
  const fixture = rehearsal(t, [{ profile: 'messenger-secure-storage-v1', bytes, self: { names: ['Owner'] } }]);
  await fixture.run();
  const file = path.join(fixture.outputRoot, 'run', 'native-meta-messenger.json');
  const native = readNativeMetaInput(file, 'synthetic', NOW);
  const projected = new Map(native.records.map(row => [row.reportedChatId, row]));
  assert.deepEqual(projected.get('paired').groupParticipation, { size: 3, members: [[0, new Date(millis(6)).toISOString()]] });
  assert.deepEqual(projected.get('earlier-shared-date').groupParticipation, { size: 3, members: [[0, new Date(millis(2)).toISOString()]] });
  assert.equal(projected.get('no-owner-message').groupParticipation, undefined);
  assert.equal(projected.get('paired').directEvents, undefined);
  assert.doesNotMatch(fixture.everything(), /DO-NOT-KEEP-TITLE|DO-NOT-KEEP-BODY|Not On Roster/);
});

test('saved Meta exports repair display names without rewriting attribution or the archive', windows, async t => {
  const emoji = 'Fixture \u{1f49a}', cjk = '\u6d4b\u8bd5 Fixture', accent = 'Caf\u00e9 Fixture';
  const escaped = (name: string) => Buffer.from(name).toString('latin1');
  const raw = (value: unknown) => JSON.stringify(value).replace(/[\u0080-\u00ff]/g,
    ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const messenger = fixtureZip([{ name: 'Fixture_1.json', data: raw({
    threadName: 'Fixture', participants: ['Owner', escaped(emoji)],
    messages: [{ senderName: escaped(emoji), timestamp: millis(1), type: 'text' },
      { senderName: emoji, timestamp: millis(2), type: 'text' }]
  }) }]);
  const instagram = fixtureZip([{ name: 'messages/inbox/group-fixture/message_1.json', data: raw({
    title: 'Fixture', participants: ['Owner', escaped(cjk), escaped(accent), 'Correct \u00c5se \u{1f600}'].map(name => ({ name })),
    messages: [{ sender_name: escaped(cjk), timestamp_ms: millis(1) }]
  }) }]);
  const fixture = rehearsal(t, [
    { profile: 'messenger-secure-storage-v1', bytes: messenger, self: { names: ['Owner'] } },
    { profile: 'instagram-accounts-center-v1', bytes: instagram, self: { names: ['Owner'] } }
  ]);
  await fixture.run();
  const file = path.join(fixture.outputRoot, 'run', 'native-meta-messenger.json');
  const [record] = readNativeMetaInput(file, 'synthetic', NOW).records;
  const participants: typeof record.participants = [{ name: emoji, id: null }];
  assert.deepEqual(record.participants, participants);
  assert.deepEqual(record.directEvents, [[millis(1), 'incoming']]);
  const [group] = readNativeMetaInput(path.join(fixture.outputRoot, 'run', 'native-meta-instagram.json'), 'synthetic', NOW).records;
  assert.deepEqual(group.participants.map(member => member.name), [cjk, accent, 'Correct \u00c5se \u{1f600}']);
  assert.deepEqual(fs.readFileSync(path.join(fixture.root, 'export-0.zip')), messenger);

  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  saved.records[0].participants[0].name = escaped(emoji);
  const savedFile = path.join(fixture.root, 'saved-projection.json');
  fs.writeFileSync(savedFile, raw(saved));
  assert.deepEqual(readNativeMetaInput(savedFile, 'synthetic', NOW).records[0], record);
  assert.equal(fs.readFileSync(savedFile, 'utf8'), raw(saved));
});

test('secure storage repairs display names without merging distinct attribution names', windows, async t => {
  const bytes = fixtureZip([{ name: 'Direct_1.json', data: JSON.stringify({
    participants: ['Lee Ann', 'Friend  Peer'], threadName: 'Fixture',
    messages: [{ senderName: 'Lee Ann', timestamp: millis(1), type: 'text' },
      { senderName: 'Lee  Ann', timestamp: millis(2), type: 'text' },
      { senderName: 'Friend  Peer', timestamp: millis(3), type: 'text' },
      { senderName: 'Friend Peer', timestamp: millis(4), type: 'text' },
      { senderName: '\tLee Ann', timestamp: millis(5), type: 'text' }]
  }) }]);
  const fixture = rehearsal(t, [{ profile: 'messenger-secure-storage-v1', bytes, self: { names: ['Lee Ann'] } }]);
  await fixture.run();
  const [record] = readNativeMetaInput(path.join(fixture.outputRoot, 'run', 'native-meta-messenger.json'), 'synthetic', NOW).records;
  assert.equal(record.chatType, 'one_to_one');
  assert.deepEqual(record.participants, [{ name: 'Friend Peer', id: null }]);
  assert.deepEqual(record.directEvents, [[millis(1), 'outgoing'], [millis(3), 'incoming']]);
});

test('Instagram preserves direct activity with an exact peer title after display repair', windows, async t => {
  const peer = 'Friend\tPeer';
  const bytes = fixtureZip([{ name: 'messages/inbox/exact/message_1.json', data: JSON.stringify({
    participants: [{ id: 'owner', name: 'Owner' }, { id: 'peer', name: peer }],
    title: peer, messages: [{ sender_id: 'peer', sender_name: peer, timestamp_ms: millis(1), recipient_ids: ['owner'] }]
  }) }]);
  const fixture = rehearsal(t, [{ profile: 'instagram-accounts-center-v1', bytes, self: { nativeIds: ['owner'] } }]);
  await fixture.run();
  const [record] = readNativeMetaInput(path.join(fixture.outputRoot, 'run', 'native-meta-instagram.json'), 'synthetic', NOW).records;
  assert.equal(record.chatType, 'one_to_one');
  assert.deepEqual(record.participants, [{ name: 'Friend Peer', id: 'peer' }]);
  assert.deepEqual(record.directEvents, [[millis(1), 'incoming']]);
});

test('name-only rosters cannot override explicit owner sender IDs', windows, async t => {
  const bytes = fixtureZip([{ name: 'your_instagram_activity/messages/inbox/fixture/message_1.json', data: JSON.stringify({
    participants: [{ name: 'Owner' }, { name: 'Friend' }], title: 'Friend', messages: [
      { timestamp_ms: millis(1), sender_name: 'Owner', sender_id: 'owner-id' },
      { timestamp_ms: millis(2), sender_name: 'Friend', sender_id: 'peer-id', recipient_ids: ['owner-id'] },
      { timestamp_ms: millis(3), sender_name: 'Owner', sender_id: 'peer-id' },
      { timestamp_ms: millis(4), sender_name: 'Friend', sender_id: 'owner-id' },
      { timestamp_ms: millis(5), sender_name: 'Friend', sender_id: 'peer-id', recipient_ids: ['other-id'] }
    ]
  }) }]);
  const fixture = rehearsal(t, [{ profile: 'instagram-accounts-center-v1', bytes,
    self: { nativeIds: ['owner-id'], names: ['Owner'] } }]);
  await fixture.run();
  const [record] = readNativeMetaInput(path.join(fixture.outputRoot, 'run', 'native-meta-instagram.json'), 'synthetic', NOW).records;
  assert.deepEqual(record.directEvents, [[millis(1), 'outgoing'], [millis(2), 'incoming']]);
});

const seconds = (day: number) => millis(day) / 1000;
const groupMeRow = (id: string, day: number, sender: string, extra: Record<string, unknown> = {}, withNames = true) => ({
  id, created_at: seconds(day), sender_type: 'user', sender_id: sender, user_id: sender, system: false,
  text: 'DO-NOT-KEEP-BODY', ...(withNames ? { name: `Sender ${sender}` } : {}),
  attachments: [{ type: 'image', url: 'DO-NOT-KEEP-MEDIA' }], ...extra });
const groupMeZip = (withNames = true) => fixtureZip([
  { name: 'profile/profile.json', data: JSON.stringify({ id: '11', name: 'DO-NOT-KEEP-TITLE', email: 'DO-NOT-KEEP-SECRET' }) },
  { name: '1/conversation.json', deflate: true, data: JSON.stringify({ id: '1', description: 'DO-NOT-KEEP-TITLE',
    ...(withNames && { name: 'Group Fixture', image_url: 'http://i.groupme.com/group-fixture.png' }),
    members: [{ user_id: '11', ...(withNames ? { name: 'Owner Fixture', image_url: 'https://i.groupme.com/shared.png' } : {}) },
      { user_id: '12', ...(withNames ? { name: 'Account Twelve', nickname: 'Group Nick',
        image_url: 'http://i.groupme.com/40x60.jpeg.a1b2', avatar_url: 'https://i.groupme.com/a1b2?sig=DO-NOT-KEEP-SECRET' } : {}) },
      { user_id: '13', ...(withNames ? { nickname: 'Latest Group Nick', image_url: '',
        avatar_url: 'https://i.groupme.com/shared.png' } : {}) },
      ...(withNames ? [{ user_id: '15', name: 'Default Avatar', image_url: 'https://i.groupme.com/default_avatar.png' },
        { user_id: '16', name: 'Group Avatar', image_url: 'https://i.groupme.com/group-fixture.png' }] : [])] }) },
  { name: '1/message.json', data: JSON.stringify([groupMeRow('1', 3, '12', { group_id: '1' }, withNames),
    groupMeRow('2', 9, '0', { group_id: '1', sender_type: 'system', system: true, sender_id: 'system', user_id: 'system' }, withNames)]) },
  { name: '2/conversation.json', data: JSON.stringify({ id: '2', members: [{ user_id: '11', muted: true }, { user_id: '14' }] }) },
  { name: '2/message.json', data: JSON.stringify([groupMeRow('3', 6, '14', { group_id: '2' }, withNames)]) },
  ...(withNames ? [{ name: '11_12/conversation.json', data: JSON.stringify({ other_user: { id: '12',
    name: 'DM Account Twelve', image_url: 'https://images.example/dm-twelve.png' } }) }] : []),
  { name: '11_12/message.json', data: JSON.stringify([groupMeRow('4', 4, '12', { recipient_id: '11', conversation_id: '11+12' }, withNames),
    groupMeRow('5', 8, '11', { recipient_id: '12', conversation_id: '11+12', deleted_at: seconds(8) }, withNames)]) },
  { name: '1/likes/DONOTKEEPFOLDER.json', data: JSON.stringify(['DO-NOT-KEEP-REACTION']) }
]);

test('a protected GroupMe rehearsal binds the owner by user ID, excludes muted groups and counts only real messages', windows, async t => {
  const folder = tempFolder(t, 'heartbeat-groupme-run-'), input = path.join(folder, 'raw.zip'), output = path.join(folder, 'slim');
  fs.writeFileSync(input, groupMeZip());
  fs.mkdirSync(output);
  const { report, exitCode } = slimGroupMeExport([input], output);
  assert.equal(exitCode, 0);
  assert.equal(report.droppedAvatarUrls, 1);
  const fixture = rehearsal(t, [{ profile: 'groupme-export-v1',
    bytes: fs.readFileSync(path.join(output, 'groupme-metadata.zip')), self: { nativeIds: ['11'] } }]);
  const result = await fixture.run();
  assert.ok(result.canaries.every(canary => canary.passed));
  const run = path.join(fixture.outputRoot, 'run');
  assert.deepEqual(fs.readdirSync(run).sort(), ['native-meta-groupme.json', 'run-receipt.json']);
  const all = fixture.everything();
  for (const sentinel of SENTINELS) assert.ok(!all.includes(sentinel), sentinel);
  const receipt = JSON.parse(fs.readFileSync(path.join(run, 'run-receipt.json'), 'utf8'));
  assert.equal(receipt.inputs[0].canary.selectedShards, 7);
  assert.equal(receipt.inputs[0].canary.mutedGroupsExcluded, 1);
  assert.equal(receipt.inputs[0].canary.missingNames, 0);
  assert.equal(receipt.inputs[0].canary.droppedAvatarUrls, report.droppedAvatarUrls);

  const groupMe = readNativeMetaInput(path.join(run, 'native-meta-groupme.json'), 'synthetic', NOW);
  assert.deepEqual(groupMe.avatarUrls, new Map([['12', ['https://i.groupme.com/40x60.jpeg.a1b2']]]));
  // System rows and deleted stubs never set the latest time; account names beat nicknames and sender names.
  assert.deepEqual([...groupMe.records].sort((a, b) => a.reportedChatId < b.reportedChatId ? -1 : 1), [
    { chatType: 'group', reportedChatId: '1', participants: [{ name: 'DM Account Twelve', id: '12' },
      { name: 'Latest Group Nick', id: '13' }, { name: 'Default Avatar', id: '15' },
      { name: 'Group Avatar', id: '16' }],
      reportedLatestSentAt: new Date(millis(3)).toISOString(), groupName: 'Group Fixture' },
    { chatType: 'one_to_one', reportedChatId: '11_12', participants: [{ name: 'DM Account Twelve', id: '12' }],
      reportedLatestSentAt: new Date(millis(4)).toISOString(), directEvents: [[millis(4), 'incoming']] }]);
  assert.ok(!groupMe.limitations.includes('self_unidentified'));
  assert.doesNotMatch(JSON.stringify(groupMe), /DO-NOT-KEEP-(?:BODY|MEDIA)/);
  const tiles = dashboardSources({ snapshot: { source: 'contacts-csv', contacts: [] as unknown[], importedAt: NOW.toISOString(), exportedAt: null as string | null } as never,
    observations: null, muse: [], nativeMeta: [groupMe], photoRounds: [] }).filter(source => source.source.startsWith('native-meta-'));
  assert.deepEqual(tiles.map(tile => [tile.source, tile.family, tile.label]),
    [['native-meta-groupme', 'groupme', 'GroupMe native export']]);
  assert.deepEqual(purgeProtectedRun(run, 'synthetic'), { purged: 1 });

  // The export's own owner ID must be one the request names.
  const other = rehearsal(t, [{ profile: 'groupme-export-v1', bytes: groupMeZip(), self: { nativeIds: ['99'] } }]);
  await assert.rejects(other.run(), { code: 'native_meta_canary_failed' });
  const failure = JSON.parse(fs.readFileSync(path.join(other.outputRoot, 'run-failure.json'), 'utf8'));
  assert.deepEqual(failure.canaries[0].failures, { groupme_owner_mismatch: 1 });
});

test('legacy ID-only GroupMe slim output imports with explicit missing-name guidance', windows, async t => {
  const fixture = rehearsal(t, [{ profile: 'groupme-export-v1', bytes: groupMeZip(false), self: { nativeIds: ['11'] } }]);
  await fixture.run();
  const run = path.join(fixture.outputRoot, 'run');
  const receipt = JSON.parse(fs.readFileSync(path.join(run, 'run-receipt.json'), 'utf8'));
  assert.equal(receipt.inputs[0].canary.missingNames, 2);
  const groupMe = readNativeMetaInput(path.join(run, 'native-meta-groupme.json'), 'synthetic', NOW);
  assert.deepEqual(groupMe.avatarUrls, new Map());
  assert.ok(groupMe.records.some(row => row.participants.some(person => person.name === null)));
  assert.ok(groupMe.gaps.some(gap => /display name.*fresh GroupMe export/i.test(gap)));
  assert.doesNotMatch(JSON.stringify(groupMe), /DO-NOT-KEEP-(?:BODY|MEDIA)/);
});

test('native GroupMe check reports all name repairs and the protected import retains them and their count', windows, async t => {
  const source = tempFolder(t, 'heartbeat-groupme-names-'), input = path.join(source, 'raw.zip'),
    output = path.join(source, 'slim');
  fs.mkdirSync(output);
  const group = { name: '\r\n Group \v Fixture ', members: [
    { user_id: '11' }, { user_id: '12', name: 'Account\tTwelve', nickname: 'Peer\tNickname' },
    { user_id: '13', name: { ignored: 'DO-NOT-KEEP-SECRET' }, nickname: 'Fallback\x7f Nick' },
    { user_id: '14', name: 'x'.repeat(257) }, { user_id: '15', name: '\t\x00' }
  ] };
  const raw = fixtureZip([
    { name: 'profile/profile.json', data: JSON.stringify({ id: '11' }) },
    { name: '1/conversation.json', data: JSON.stringify(group) },
    { name: '1/message.json', data: JSON.stringify([groupMeRow('1', 3, '16', { name: 'Sender\nSixteen' })]) }
  ]);
  fs.writeFileSync(input, raw);
  const rawCheck = await checkGroupMeExport([input]);
  assert.equal(rawCheck.exitCode, 0);
  assert.equal(rawCheck.report.normalizedNames, 8);
  assert.deepEqual(Object.fromEntries(rawCheck.report.issues.map(({ field, rule, count }) => [`${field}:${rule}`, count])), {
    'conversation.name:name_whitespace': 1,
    'members.name:name_control': 1, 'members.name:name_empty': 1, 'members.name:name_length': 1,
    'members.name:name_type': 1, 'members.name:name_whitespace': 2,
    'members.nickname:name_control': 1, 'members.nickname:name_whitespace': 1,
    'messages.name:name_whitespace': 1
  });
  assert.doesNotMatch(JSON.stringify(rawCheck), /Account|Nickname|DO-NOT-KEEP/);
  assert.deepEqual(fs.readdirSync(output), []);
  const original = rehearsal(t, [{ profile: 'groupme-export-v1', bytes: raw, self: { nativeIds: ['11'] } }]);
  const originalCheck = await rehearseNativeMetaCheck(original.requestFile, probes(), NOW);
  const { skippedEntries, ...rawShape } = rawCheck.report;
  assert.deepEqual(skippedEntries, {});
  assert.deepEqual(originalCheck.sources, [rawShape]);
  assert.deepEqual(fs.readdirSync(original.outputRoot), []);

  const { report, exitCode } = slimGroupMeExport([input], output);
  assert.equal(exitCode, 0);
  assert.equal(report.normalizedNames, 8);
  const slim = JSON.parse(fs.readFileSync(path.join(output, '1', 'conversation.json'), 'utf8'));
  assert.equal(slim.members[1].nickname, 'Peer Nickname');
  assert.equal(JSON.parse(fs.readFileSync(path.join(output, '1', 'message.json'), 'utf8'))[0].name, 'Sender Sixteen');
  const fixture = rehearsal(t, [{ profile: 'groupme-export-v1',
    bytes: fs.readFileSync(path.join(output, 'groupme-metadata.zip')), self: { nativeIds: ['11'] } }]);
  const check = await rehearseNativeMetaCheck(fixture.requestFile, probes(), NOW);
  assert.deepEqual(check.sources, [{ source: 'groupme', blocking: false, normalizedNames: 8, issues: [] }]);
  assert.deepEqual(fs.readdirSync(fixture.outputRoot), []);
  await fixture.run();
  const run = path.join(fixture.outputRoot, 'run');
  const [record] = readNativeMetaInput(path.join(run, 'native-meta-groupme.json'), 'synthetic', NOW).records;
  assert.equal(record.groupName, 'Group Fixture');
  assert.deepEqual(record.participants.map(({ name }) => name), ['Account Twelve', 'Fallback Nick', 'x'.repeat(255) + '\u2026', null]);
  const receipt = JSON.parse(fs.readFileSync(path.join(run, 'run-receipt.json'), 'utf8'));
  assert.equal(receipt.inputs[0].canary.normalizedNames, report.normalizedNames);
});

test('native check scans all profiles and readable rows even after a malformed shard', windows, async t => {
  for (const member of [{}, { name: '' }, { name: false }]) {
    assert.throws(() => readMetaShard('instagram-accounts-center-v1', { participants: [member], messages: [] }),
      { code: 'native_meta_unsupported_shape' });
  }
  assert.equal(readMetaShard('instagram-accounts-center-v1', {
    participants: [{ name: false }, { id: 'peer' }], messages: []
  }).roster[0].name, null);
  const fixture = rehearsal(t, [
    { profile: 'instagram-accounts-center-v1', self: { names: ['Owner'] }, bytes: fixtureZip([
      { name: 'messages/inbox/test/message_1.json', data: '{' },
      { name: 'messages/inbox/test/message_2.json', data: JSON.stringify({
        participants: [{ name: 'Owner' }, { id: 'bad id', name: 'Friend\tPeer' }, {}],
        messages: [{ sender_name: 'Friend\tPeer', timestamp_ms: -1, is_unsent: 'no', recipient_ids: [null, 'bad id'] },
          { sender_name: true, timestamp_ms: -1 }]
      }) },
      { name: 'messages/inbox/test/message_3.json', data: JSON.stringify({ participants: [{ name: false }], messages: [] }) }
    ]) },
    { profile: 'messenger-secure-storage-v1', self: { names: ['Owner'] }, bytes: fixtureZip([
      { name: 'test_1.json', data: JSON.stringify({ threadName: 'Fixture',
        participants: ['Owner', ' \r\n ', 'Friend\x7f'], messages: [{ senderName: 'Friend\x7f', timestamp: -1 }] }) }
    ]) }
  ]);
  const { sources } = await rehearseNativeMetaCheck(fixture.requestFile, probes(), NOW);
  assert.equal(sources.every(source => source.blocking), true);
  const index = (source: typeof sources[number]) => Object.fromEntries(
    source.issues.map(({ field, rule, count }) => [`${field}:${rule}`, count]));
  assert.deepEqual(sources.map(source => [source.source, source.normalizedNames]), [['instagram', 4], ['messenger', 3]]);
  assert.deepEqual(index(sources[0]), {
    'participants:native_meta_unsupported_shape': 1,
    'json:native_meta_invalid_json': 1, 'participants.id:native_meta_invalid_id': 1, 'participants.name:name_whitespace': 1,
    'participants.identity:native_meta_unsupported_shape': 1, 'participants.name:name_type': 1,
    'is_unsent:native_meta_unsupported_shape': 1, 'recipient_ids:native_meta_invalid_id': 2,
    'sender_name:name_type': 1, 'sender_name:name_whitespace': 1, 'timestamp_ms:native_meta_timestamp': 2
  });
  assert.deepEqual(index(sources[1]), { 'participants.name:name_control': 1, 'participants.name:name_empty': 1,
    'participants.name:name_whitespace': 1, 'senderName:name_control': 1, 'timestamp:native_meta_timestamp': 1 });
  assert.deepEqual(fs.readdirSync(fixture.outputRoot), []);
});

test('native check bounds distinct projected chats rather than counting shards as separate chats', windows, async t => {
  const data = JSON.stringify({ participants: [{ name: 'Owner' }], messages: [] });
  const entries = Array.from({ length: MAX_PROJECTED_CHATS }, (_, index) => ({
    name: `messages/inbox/thread_${index}/message_1.json`, data
  }));
  entries.push({ name: 'messages/inbox/thread_0/message_2.json', data });
  const fixture = rehearsal(t, [
    { profile: 'instagram-accounts-center-v1', self: { names: ['Owner'] }, bytes: fixtureZip(entries) },
    { profile: 'groupme-export-v1', self: { nativeIds: ['1'] }, bytes: fixtureZip([
      { name: 'profile/profile.json', data: '{"id":"1"}' },
      ...Array.from({ length: MAX_PROJECTED_CHATS + 1 }, (_, index) => ({
        name: `${index + 1}/message.json`, data: '[]'
      }))
    ]) }
  ]);
  const { sources } = await rehearseNativeMetaCheck(fixture.requestFile, probes(), NOW);
  assert.deepEqual(sources.map(source => [source.blocking, source.issues]), [
    [false, []], [true, [{ field: 'threads', rule: 'native_meta_record_limit', count: 1 }]]
  ]);
  assert.deepEqual(fs.readdirSync(fixture.outputRoot), []);
});

test('profile mismatches, unverified protection and occupied outputs stop before any record is written', windows, async t => {
  const mismatch = rehearsal(t, [{ profile: 'instagram-accounts-center-v1', bytes: messengerZip(), self: { names: ['Owner'] } }]);
  await assert.rejects(mismatch.run(), { code: 'native_meta_canary_failed' });
  assert.deepEqual(fs.readdirSync(mismatch.outputRoot), ['run-failure.json']);
  const failure = JSON.parse(fs.readFileSync(path.join(mismatch.outputRoot, 'run-failure.json'), 'utf8'));
  assert.equal(failure.code, 'native_meta_canary_failed');
  assert.equal(failure.canaries[0].selectedShards, 0);
  const all = mismatch.everything();
  for (const sentinel of SENTINELS) assert.ok(!all.includes(sentinel), sentinel);

  const suspended = rehearsal(t, [{ profile: 'messenger-secure-storage-v1', bytes: messengerZip(), self: { names: ['Owner'] } }]);
  const unencrypted = { volumeEncryption: () => 'suspended' as const };
  await assert.rejects(suspended.run({ ...unencrypted, gitMarker: () => true }), { code: 'protection_git_worktree' });
  await assert.rejects(suspended.run({ ...unencrypted, driveType: () => 'network' }), { code: 'protection_network_location' });
  assert.deepEqual(fs.readdirSync(suspended.outputRoot), []);
  fs.writeFileSync(path.join(suspended.outputRoot, 'previous.json'), '{}');
  await assert.rejects(suspended.run(unencrypted), { code: 'protected_output_not_empty' });
  assert.deepEqual(fs.readdirSync(suspended.outputRoot), ['previous.json']);
  fs.unlinkSync(path.join(suspended.outputRoot, 'previous.json'));
  // The run commits with a detected sync folder and incomplete optional evidence.
  const broad = { ownerSid: USER, allow: [{ sid: 'S-1-5-32-545', inheritOnly: false }] };
  const committed = await suspended.run({ ...unencrypted, currentUserSid: () => USER,
    acl: target => target === suspended.requestFile ? null : target === suspended.outputRoot ? broad : { ownerSid: USER, allow: [] },
    syncRoots: () => ({ roots: [suspended.outputRoot], unavailable: ['sync-root-manager'] }) });
  const volume = path.parse(suspended.root).root.slice(0, 2).toUpperCase();
  assert.deepEqual(committed.diskEncryption, { [volume]: 'suspended' });
  const receipt = JSON.parse(fs.readFileSync(path.join(suspended.outputRoot, 'run', 'run-receipt.json'), 'utf8'));
  assert.deepEqual(receipt.diskEncryption, { required: false, volumes: { [volume]: 'suspended' } });
  assert.deepEqual(receipt.access, { required: false, request: 'unknown', archives: ['restricted'], output: 'broad',
    syncFolderDetected: { request: false, archives: [false], output: true } });
  assert.deepEqual(receipt.unavailableProbes, ['sync-root-manager']);
  assert.equal(diskEncryptionNote(committed.diskEncryption), `Disk encryption (recommended, not required): ${volume} suspended.`);
  assert.equal(protectionNote(committed.access, committed.unavailableProbes),
    'Windows access (informational): request unknown, archives restricted, output broad.\n' +
    'Cloud-sync folder detected (informational): output.\n' +
    'Unavailable checks (informational, not blocking): sync-root-manager.');

  const relabeled = rehearsal(t, [{ profile: 'messenger-secure-storage-v1', bytes: messengerZip(), self: { names: ['Owner'] } }]);
  fs.writeFileSync(relabeled.requestFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(relabeled.requestFile, 'utf8')),
    dataClass: 'private' }));
  await assert.rejects(relabeled.run(), { code: 'private_v2_workflow_disabled' });
  assert.deepEqual(fs.readdirSync(relabeled.outputRoot), []);
});

test('purge removes only the staging residue a failure receipt names', t => {
  const root = tempFolder(t, 'heartbeat-protected-residue-');
  const name = '.staging-00000000-0000-4000-8000-000000000000';
  const other = '.staging-11111111-1111-4111-8111-111111111111';
  for (const dir of [name, other]) {
    fs.mkdirSync(path.join(root, dir));
    fs.writeFileSync(path.join(root, dir, 'native-meta-messenger.json'), '{}');
  }
  fs.writeFileSync(path.join(root, 'run-failure.json'), JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'heartbeat-protected-native-meta-run-failure', status: 'failed', code: 'protected_staging_residue',
    stagingResidue: name }));
  assert.throws(() => purgeProtectedRun(path.join(root, other), 'synthetic'), { code: 'protected_purge_invalid' });
  assert.deepEqual(purgeProtectedRun(path.join(root, name), 'synthetic'), { purged: 1 });
  assert.deepEqual(fs.readdirSync(root).sort(), [other, 'run-failure.json']);
});

test('private archives stay closed without a live-verified grant', windows, async t => {
  const root = tempFolder(t, 'heartbeat-protected-deny-');
  const file = path.join(root, 'export.zip'), bytes = messengerZip();
  fs.writeFileSync(file, bytes);
  const archive = { profile: 'messenger-secure-storage-v1', file, digest: hash(bytes) };
  const forged = [{ dataClass: 'private', grant: Object.freeze({ kind: 'protected-native-meta-grant' as const }) },
    { dataClass: 'private' }, { dataClass: 'private', grant: null as unknown }] as unknown as ArchiveAccess[];
  for (const access of forged) {
    await assert.rejects(scanMetaArchive(access, archive, META_ZIP_LIMITS, () => true, () => undefined),
      { code: 'private_v2_workflow_disabled' });
  }
  await assert.rejects(scanMetaZip({ root, dataClass: 'private', archive: 'export.zip', archiveDigest: hash(bytes) } as never,
    () => true, () => undefined), { code: 'private_v2_workflow_disabled' });
  // The live activation path verifies the machine first: a missing request never reaches parsing or archive access.
  const missing = path.join(root, 'missing', 'run-request.json');
  assert.throws(() => activateProtectedNativeMeta(missing, NOW), (error: { code?: string }) => /^protection_/.test(error.code ?? ''));
});

test('repeated Muse group saves reconcile name-only members and date native activity by matched roster', () => {
  const at = (day: number) => `2026-11-${String(day).padStart(2, '0')}T12:00:00.000Z`;
  const save = (day: number, participants: MuseRecency['records'][number]['participants'], id = 'ig-group'): MuseRecency => ({
    source: 'instagram', retrievedAt: at(day + 1), selfIds: ['ig-self'], gaps: [], records: [{ chatType: 'group',
      reportedChatId: id, groupName: 'Fixture Club', participants, reportedLatestSentAt: null, lastActivityAt: at(day),
      nativeEvidenceVerified: false }] });
  const ann = { name: 'Ann Fixture', id: 'ig-ann' }, bo = { name: 'Bo Fixture', id: 'ig-bo' }, self = { name: 'Owner', id: 'ig-self' };
  const contacts: SavedContact[] = ['Ann Fixture', 'Bo Fixture', 'Cy Fixture', 'Di Fixture'].map((displayName, index) =>
    ({ displayName, sourceKey: `sheet-${index}`, sheet: { householdId: null as string | null }, addresses: [] as SavedContact['addresses'] }));
  const native: NativeMetaInput = { source: 'instagram', profile: 'instagram-accounts-center-v1', profileStatus: 'canary-passed',
    runId: '0'.repeat(36), accountId: 'owner', archiveSha256: 'a'.repeat(64), retrievedAt: at(29),
    builtAt: NOW.toISOString(), expiresAt: '2027-06-01T00:00:00.000Z', retentionBasis: 'x', limitations: [], gaps: ['gap'],
    inputDigest: 'b'.repeat(64), records: [{ chatType: 'group', reportedChatId: 'ig-group', participants: [ann, bo],
      reportedLatestSentAt: at(28) }, { chatType: 'group', reportedChatId: 'ig-names',
      participants: [{ name: 'Cy Fixture', id: null }, { name: 'Di Fixture', id: 'ig-di' }], reportedLatestSentAt: at(27) }] };
  const named = [{ name: 'Cy Fixture', id: null as string | null }, { name: 'Di Fixture', id: null as string | null }];
  const graph = mergeNativeMeta([save(10, [self, ann, bo]), save(20, [bo, self]),
    save(11, named, 'ig-names'), save(21, [...named].reverse(), 'ig-names')], [native]).graph;
  const model = connectionModel({ observations: null, muse: graph, contacts, timeZone: 'UTC' });
  const club = model.chats.filter(chat => chat.label === 'Fixture Club');
  assert.equal(club.length, 2);
  const names = graph.flatMap(source => source.records).find(row => row.reportedChatId === 'ig-names');
  assert.deepEqual(names?.participants.map(member => member.name).sort(), ['Cy Fixture', 'Di Fixture']);
  const dates = savedGroupDates(model, NOW.toISOString());
  assert.deepEqual(contacts.map(({ sourceKey }) => dates.get(sourceKey)?.[0]?.at),
    [at(28), at(28), at(27), at(27)], 'native activity dates the members it listed, by ID or unique name; name-only repeats are one person each');
});

test('native chats merge with Muse only on exact IDs and never turn groups into one-to-one contact', () => {
  const muse: MuseRecency[] = [{ source: 'instagram' as const, retrievedAt: '2026-11-01T00:00:00.000Z', selfIds: ['ig-self'], gaps: [], records: [
    { chatType: 'one_to_one' as const, reportedChatId: 'thread-ig', participants: [{ name: 'Friend', id: 'ig-peer' },
      { name: 'Owner', id: 'ig-self' }], reportedLatestSentAt: '2026-10-01T00:00:00.000Z', nativeEvidenceVerified: false as const },
    { chatType: 'group' as const, reportedChatId: 'muse-group', participants: [{ name: 'Ann', id: null }, { name: 'Bo', id: null }],
      reportedLatestSentAt: '2026-10-02T00:00:00.000Z', nativeEvidenceVerified: false as const }] }];
  const native: NativeMetaInput = { source: 'instagram' as const, profile: 'instagram-accounts-center-v1' as const, profileStatus: 'canary-passed' as const,
    runId: '0'.repeat(36), accountId: 'owner', archiveSha256: 'a'.repeat(64), retrievedAt: '2026-12-01T00:00:00.000Z',
    builtAt: NOW.toISOString(), expiresAt: '2027-06-01T00:00:00.000Z', retentionBasis: 'x', limitations: [], gaps: ['gap'],
    inputDigest: 'b'.repeat(64), records: [
      { chatType: 'one_to_one' as const, reportedChatId: 'thread-ig', participants: [{ name: 'Friend', id: 'ig-peer' }],
        reportedLatestSentAt: '2026-11-20T00:00:00.000Z' },
      { chatType: 'group' as const, reportedChatId: 'local-1', participants: [{ name: 'Ann', id: null }, { name: 'Bo', id: null }],
        reportedLatestSentAt: '2026-11-21T00:00:00.000Z' },
      { chatType: 'one_to_one' as const, reportedChatId: 'local-2', participants: [{ name: 'Ann', id: null }],
        reportedLatestSentAt: '2026-11-22T00:00:00.000Z' }] };
  const { graph, overlap } = mergeNativeMeta(muse, [native]);
  assert.deepEqual(overlap.get('instagram-accounts-center-v1'), { exactChatId: 1, participantIds: 0, sameNames: 1, shown: 1 });
  assert.equal(graph[0].records[0].lastActivityAt, '2026-11-20T00:00:00.000Z');
  assert.equal(graph[0].records[0].reportedLatestSentAt, '2026-10-01T00:00:00.000Z');
  assert.equal(graph[0].records[0].latestSnapshotAt, native.retrievedAt);
  assert.equal(graph[0].records[1].latestSnapshotAt, undefined);
  assert.equal(graph[0].records[1].reportedLatestSentAt, '2026-10-02T00:00:00.000Z');
  assert.equal(muse[0].records[0].reportedLatestSentAt, '2026-10-01T00:00:00.000Z');
  assert.deepEqual(graph[1].records.map(row => [row.chatType, row.reportedChatId]), [['one_to_one', 'local-2']]);
  assert.equal(graph[1].selfOmitted, true);
  const [direct] = muse[0].records;
  const daily: MuseRecency = { ...muse[0], retrievedAt: '2026-11-25T03:27:00.123456Z',
    records: [{ ...direct, lastActivityAt: '2026-11-24T20:01:00.123456-05:00' }] };
  const olderSave: MuseRecency = { ...muse[0], retrievedAt: '2026-12-01T04:27:00Z' };
  const withOlderSaves = mergeNativeMeta([daily, olderSave], [native]).graph;
  const kept = withOlderSaves.flatMap(source => source.records).filter(row => row.reportedChatId === direct.reportedChatId);
  assert.deepEqual(kept, daily.records, 'neither a newer export of older chat activity nor older native activity replaces the daily date');
  const verified: NativeMetaInput = { ...native, records: [{ chatType: 'one_to_one', reportedChatId: 'native-local',
    participants: [{ name: 'Friend', id: null }], reportedLatestSentAt: new Date(millis(2)).toISOString(),
    directEvents: [[millis(2), 'incoming']] }] };
  const nameOnly = mergeNativeMeta(muse, [verified]);
  assert.equal(nameOnly.graph[0].records[0].directEvents, undefined);
  assert.deepEqual(nameOnly.graph[1].records[0].directEvents, [[millis(2), 'incoming']]);
  const peerConflict = mergeNativeMeta(muse, [{ ...verified, records: [{ ...verified.records[0],
    reportedChatId: 'thread-ig', participants: [{ name: 'Friend', id: 'different-peer' }] }] }]);
  assert.equal(peerConflict.graph[0].records[0].directEvents, undefined);
  assert.equal(peerConflict.graph[0].records[0].reportedLatestSentAt, muse[0].records[0].reportedLatestSentAt);
  assert.deepEqual(peerConflict.graph[1].records[0].directEvents, [[millis(2), 'incoming']]);
  const idLess = { ...muse[0].records[0], participants: [{ name: 'Friend Fixture', id: null },
    { name: 'Owner', id: 'ig-self' }] };
  const overlapByChat = mergeNativeMeta([{ ...muse[0], records: [idLess, { ...idLess, reportedChatId: 'other-direct',
    participants: [{ name: 'Friend Fixture', id: '20002' }, idLess.participants[1]] }] }], [{ ...native, records: [
    { ...native.records[0], participants: [{ name: 'Friend Fixture', id: '20001' }] }
  ] }]);
  const distinct = connectionModel({ observations: null, muse: overlapByChat.graph });
  assert.equal(overlapByChat.overlap.get('instagram-accounts-center-v1')?.exactChatId, 1);
  assert.equal(overlapByChat.graph[0].records[0].participants[0].id, null);
  assert.equal(distinct.nodes.length, 2);
  assert.equal(distinct.nameMatches?.guards?.get('friend fixture')?.[0]?.reason, 'namesake');
  const mismatch = mergeNativeMeta(muse, [{ ...native, records: [{ ...native.records[0], chatType: 'group' }] }]);
  assert.equal(mismatch.graph[0].records[0].reportedLatestSentAt, muse[0].records[0].reportedLatestSentAt);
  assert.equal(mismatch.graph[1].records[0].chatType, 'group');
  assert.equal(mismatch.graph[0].records[0].reportedChatId, 'thread-ig');
  assert.notEqual(mismatch.graph[1].records[0].reportedChatId, 'thread-ig');
  const roster = [{ name: 'Ann', id: 'ann' }, { name: 'Bo', id: 'bo' }];
  const pictures = [1, 2].map(index => {
    const bytes = Buffer.concat([PNG_SIGNATURE, Buffer.alloc(16, index)]), digest = hash(bytes);
    return { key: digest, file: `native-photo-${digest}.png`, digest, bytes };
  });
  const groups = mergeNativeMeta([{ ...muse[0], records: [{ ...muse[0].records[1], participants: roster }] }],
    [{ ...native, photos: new Map(pictures.map(photo => [photo.file, photo])), records: pictures.map((photo, i) => ({
      ...native.records[1], reportedChatId: i === 0 ? 'muse-group' : 'other-group', participants: roster, groupPhoto: photo.file
    })) }]);
  assert.deepEqual(groups.graph.flatMap(source => source.records.map(chat => [chat.reportedChatId, chat.groupPhoto?.file])),
    [['muse-group', pictures[0].file], ['other-group', pictures[1].file]]);
  const groupAt = '2026-11-21T00:00:00.000Z';
  const groupInput: NativeMetaInput = { ...native, records: [{ ...native.records[1], reportedChatId: 'muse-group',
    participants: roster, groupParticipation: { size: 3, members: [[0, groupAt]] } }] };
  const savedGroup = { ...muse[0].records[1], groupName: 'Fixture Book Club',
    participants: [muse[0].records[0].participants[1], roster[1], roster[0]] };
  const remapped = mergeNativeMeta([{ ...muse[0], records: [savedGroup] }], [groupInput]);
  assert.deepEqual(remapped.graph[0].records[0].groupParticipation?.members, [[2, groupAt]]);
  assert.equal(remapped.graph[0].records[0].groupName, 'Fixture Book Club');
  assert.equal(remapped.graph[1].records.length, 0);
  const idLessRoster = roster.map(({ name }): { name: string; id: null } => ({ name, id: null }));
  const savedMessenger: MuseRecency['records'][number] = {
    ...savedGroup, groupName: null, reportedLatestSentAt: '2026-11-01T00:00:00.000Z'
  };
  const nativeMessenger = { ...groupInput.records[0], participants: idLessRoster, groupName: 'Fixture Book Club',
    groupPhoto: pictures[0].file, reportedLatestSentAt: groupAt };
  const unresolved = mergeNativeMeta([{ ...muse[0], source: 'messenger', records: [savedMessenger] }],
    [{ ...groupInput, source: 'messenger', profile: 'messenger-secure-storage-v1', records: [nativeMessenger],
      photos: new Map([[pictures[0].file, pictures[0]]]) }]);
  const [mergedGroup] = unresolved.graph[0].records;
  assert.deepEqual(unresolved.overlap.get('messenger-secure-storage-v1'), { exactChatId: 1, participantIds: 0, sameNames: 0, shown: 0 });
  assert.equal(mergedGroup.groupParticipation, undefined);
  assert.deepEqual(mergedGroup.unmatchedGroupParticipation, { participants: idLessRoster,
    evidence: nativeMessenger.groupParticipation, snapshot: groupInput.retrievedAt });
  assert.equal(mergedGroup.lastActivityAt, groupAt);
  assert.equal(mergedGroup.reportedLatestSentAt, savedMessenger.reportedLatestSentAt);
  assert.deepEqual(mergedGroup.participants, savedMessenger.participants);
  const model = connectionModel({ observations: null, muse: unresolved.graph });
  assert.deepEqual(model.chats.map(chat => [chat.label, chat.groupPhoto, chat.groupActivity]),
    [['Fixture Book Club', pictures[0].file, undefined]]);
  const contacts = [
    { sourceKey: 'ann', displayName: 'Ann Fixture', addresses: [{ type: 'email', value: 'ann@example.test' }] },
    { sourceKey: 'bo', displayName: 'Bo Fixture', addresses: [{ type: 'phone', value: '+12025550123' }] },
    { sourceKey: 'first', displayName: 'First Fixture', addresses: [{ type: 'email', value: 'shared@example.test' }] },
    { sourceKey: 'second', displayName: 'Second Fixture', addresses: [{ type: 'email', value: 'shared@example.test' }] },
    { sourceKey: 'named', displayName: 'Named Fixture', addresses: [] },
    { sourceKey: 'owner', displayName: 'Owner Fixture', addresses: [{ type: 'email', value: 'owner@example.test' }] }
  ];
  const withAuthors: NativeMetaInput = { ...groupInput, source: 'messenger', profile: 'messenger-secure-storage-v1', records: [{
    ...nativeMessenger,
    participants: ['ann@example.test', '+1 (202) 555-0123', 'shared@example.test', 'Named Fixture', 'owner@example.test']
      .map((name): { name: string; id: null } => ({ name, id: null })),
    groupParticipation: { size: 6, members: [[0, groupAt], [1, groupAt], [2, groupAt], [3, groupAt], [4, groupAt]] }
  }], photos: new Map([[pictures[0].file, pictures[0]]]) };
  const selfLinks = Object.assign(new Map<string, string>(), { ownerName: 'owner', ownerAddresses: ['owner@example.test'] });
  const activityModel = (muse: MuseRecency[]) => connectionModel({ observations: null, contacts,
    selfLinks, timeZone: 'America/Los_Angeles', buildAt: withAuthors.retrievedAt,
    exactIdentitiesOnly: true, muse: mergeNativeMeta(muse, [withAuthors]).graph });
  const nativeOnly = activityModel([]);
  const deduped = activityModel([{ ...muse[0], source: 'messenger', records: [savedMessenger] }]);
  const exactDates = savedGroupDates(deduped, withAuthors.retrievedAt);
  const expected = { day: '2026-11-20', at: groupAt, snapshot: '2026-11-30', size: 6,
    source: 'Messenger', groupName: 'Fixture Book Club' };
  assert.deepEqual(exactDates, new Map([['ann', [expected]], ['bo', [expected]]]));
  assert.deepEqual(exactDates, savedGroupDates(nativeOnly, withAuthors.retrievedAt));
  assert.deepEqual(deduped.chats.map(chat => [chat.kind, chat.label, chat.groupPhoto]),
    [['group', 'Fixture Book Club', pictures[0].file]]);
  assert.deepEqual(deduped.nodes.map(node => node.label).sort(), ['Ann', 'Bo']);
  assert.equal(deduped.exactContactKeysByChat?.size, 0);
  const withDirect = activityModel([
    { ...muse[0], records: [{ ...muse[0].records[0], participants: [
      { name: 'ann@example.test', id: null }, muse[0].records[0].participants[1]
    ] }] },
    { ...muse[0], source: 'messenger', records: [savedMessenger] }
  ]);
  const chart = connectionData(withDirect);
  const ann = chart.nodes.find(node => node.label === 'Ann Fixture');
  const club = chart.chats.find(chat => chat.kind === 'group');
  assert.ok(ann && club);
  assert.deepEqual(savedGroupDates(withDirect, withAuthors.retrievedAt).get('ann'), [expected]);
  assert.equal(ann.lastActivity, expected.day);
  assert.deepEqual(new Map(chart.groupDates).get(ann.id), [[club.id, groupAt, expected.snapshot]]);
  assert.ok(!ann.chats.includes(club.id) && !club.members.includes(ann.id));
  assert.throws(() => mergeNativeMeta([], [native, native]), { code: 'native_meta_input_duplicate' });
});

test('a corrupt selected shard prevents publication of other archives in the same run', windows, async t => {
  const run = rehearsal(t, [
    { profile: 'messenger-secure-storage-v1', bytes: messengerZip(), self: { names: ['Owner'] } },
    { profile: 'instagram-accounts-center-v1', self: { nativeIds: ['ig-self'] },
      bytes: fixtureZip([{ name: 'your_instagram_activity/messages/inbox/fixture/message_1.json', data: '{}', crc: 0 }]) }
  ]);
  await assert.rejects(run.run(), { code: 'native_meta_entry_integrity' });
  assert.deepEqual(fs.readdirSync(run.outputRoot), ['run-failure.json']);
  assert.doesNotMatch(run.everything(), /DO-NOT-KEEP/);
});

test('protected run and CSV rebuild load neither the ZIP package nor the SQLite driver', windows, t => {
  const { root, outputRoot, requestFile } = rehearsal(t, [
    { profile: 'messenger-secure-storage-v1', bytes: messengerZip(), self: { names: ['Owner'] } },
    { profile: 'instagram-accounts-center-v1', bytes: instagramZip(), self: { nativeIds: ['ig-self'] } },
    { profile: 'groupme-export-v1', bytes: groupMeZip(), self: { nativeIds: ['11'] } }
  ]);
  const fixture = JSON.parse(fs.readFileSync(requestFile, 'utf8')) as ReturnType<typeof requestValue>;
  const now = Date.now(), tomorrow = new Date(now + 86_400_000).toISOString();
  fs.writeFileSync(requestFile, JSON.stringify({ ...fixture, dataClass: 'private', authorityExpiresAt: tomorrow,
    retention: { basis: 'Synthetic runtime fixture', expiresAt: tomorrow },
    inputs: fixture.inputs.map(input => ({ ...input, retrievedAt: new Date(now).toISOString() })) }));
  // Exercise the private CLI with fictional bytes and canned machine evidence. No live PowerShell probes run.
  const preload = path.join(root, 'runtime-fixture.cjs');
  const guard = String.raw`function check(id) {
    if (/(?:^|[\\/])(?:yauzl|better-sqlite3)(?:[\\/]|$)/.test(id)) {
      writeSync(2, 'Forbidden protected runtime dependency\n');
      throw new Error('Forbidden protected runtime dependency');
    }
  }`;
  fs.writeFileSync(preload, `
    const { writeSync } = require('node:fs');
    const Module = require('node:module');
    ${guard}
    const load = Module._load;
    Module._load = function(id, ...args) { check(id); return load.call(this, id, ...args); };
    Module.register('data:text/javascript,' + encodeURIComponent(
      "import { writeSync } from 'node:fs';" + ${JSON.stringify(guard)} +
      "export async function resolve(id, context, next) { check(id); const result = await next(id, context); check(result.url); return result; }"
    ));
    const child = require('node:child_process'), spawn = child.spawnSync;
    const user = ${JSON.stringify(USER)};
    const allowed = ${JSON.stringify([requestFile, outputRoot, ...fixture.inputs.map(input => input.archive)])};
    child.spawnSync = function(file, args, options) {
      if (!file.toLowerCase().endsWith('powershell.exe')) return spawn.call(this, file, args, options);
      const script = args.at(-1), target = options.env.HEARTBEAT_PROTECTED_TARGET;
      // Mirrors the managed-PC case: the machine-wide sync-root registry read is denied, everything else answers.
      const evidence = script.includes('SyncRootManager') ?
        { roots: [${JSON.stringify(root)}], unavailable: ['sync-root-manager'] } :
        script.includes('WindowsIdentity') ? { user } :
        script.includes('DriveInfo') ? { type: 'Fixed' } :
        script.includes('Get-BitLockerVolume') ? { shell: 1 } :
        script.includes('Get-Acl') && allowed.includes(target) ? { owner: user, allow: [] } : null;
      if (!evidence) throw new Error('Unexpected machine probe in runtime fixture');
      return { status: 0, stdout: JSON.stringify(evidence) };
    };
  `);
  const run = (status: number, script: string, ...args: string[]) => {
    const result = tsx(['--require', preload, script, ...args], { timeout: 30_000 });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stderr, /Forbidden protected runtime dependency/);
    assert.equal(result.status, status, result.stderr);
    return result.stdout;
  };
  const output = run(0, path.join(__dirname, 'native-meta-run.ts'), '--request', requestFile);
  assert.match(output, /3 dashboard input file\(s\); canary passed/);
  assert.match(output, /Cloud-sync folder detected \(informational\): request, archives, output\./);
  assert.ok(!output.includes(root));
  assert.match(output, /Unavailable checks \(informational, not blocking\): sync-root-manager\./);
  const sheet = path.join(root, 'sheet.json'), dashboard = path.join(root, 'dashboard');
  const asOf = new Date(now).toISOString();
  fs.writeFileSync(sheet, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: 'synthetic-review-sheet', selectedTab: 'Fixture', retrievedAt: asOf, asOf, tabs: [{
      title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
        'Postal addresses', 'Source CSV rows', 'Household (review)'],
      ['insta', 'Instagram Fixture', [], [{ label: 'Home', value: 'fixture@example.invalid' }], [], [], [], '']]
    }] }));
  fs.mkdirSync(dashboard);
  const inputs = ['messenger', 'instagram', 'groupme'].flatMap(source =>
    ['--native-meta', path.join(outputRoot, 'run', `native-meta-${source}.json`)]);
  const csvScript = path.join(__dirname, '..', 'preview', 'contact-csv.ts');
  const args = ['--sheet', sheet, '--time-zone', 'UTC', ...inputs];
  run(2, csvScript, '--output', dashboard, ...args);
  const preview = path.join(dashboard, 'preview');
  assert.ok(fs.existsSync(path.join(preview, 'dashboard.html')));
  const { nativeMetaSources } = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8')) as
    { nativeMetaSources: { source: string; records: number }[] };
  assert.deepEqual(nativeMetaSources.filter(source => source.records > 0).map(source => source.source).sort(),
    ['groupme', 'instagram', 'messenger']);
  const readData = <T>(directory: string, file: string, id: string): T => {
    const match = fs.readFileSync(path.join(directory, 'preview', file), 'utf8')
      .match(new RegExp(`<script id="${id}" type="application/json">([^]*?)</script>`));
    assert.ok(match);
    return JSON.parse(match[1]);
  };
  const review = unpackLinkPeopleData(readData<PackedLinkPeopleData>(dashboard, 'link-people.html', 'link-people-data'));
  assert.deepEqual(exactLinkBatch(review, []), []);
  const person = review.rows.find(row => row.label === 'Instagram Fixture');
  const contact = review.contacts.find(row => row.id === 'insta');
  assert.ok(person && contact);
  assert.equal(review.contacts[person.inferredTarget]?.id, 'insta');
  assert.ok(person.choices.some(choice => choice.contact === person.inferredTarget && !choice.blocked));
  const links = path.join(root, 'people-links.json'), rebuilt = path.join(root, 'rebuilt');
  fs.writeFileSync(links, JSON.stringify(linkPeopleFile(review, [{ kind: 'confirmed', person: person.key, contact: contact.key }], asOf)));
  fs.mkdirSync(rebuilt);
  run(2, csvScript, '--output', rebuilt, ...args, '--people-links', links);
  const readReach = (directory: string) => readData<ReachOutData>(directory, 'dashboard.html', 'reach-out-data')
    .candidates.flatMap(candidate => candidate.members).find(member => member.exclusionId === 'insta').direct
    .map(({ day, platform, nameMatched }) => [day, platform, nameMatched]);
  assert.deepEqual(readReach(dashboard), [['2026-11-03', 'Instagram', true], ['2026-11-01', 'Instagram', true]]);
  assert.deepEqual(readReach(rebuilt), [['2026-11-03', 'Instagram', undefined], ['2026-11-01', 'Instagram', undefined]]);
});
