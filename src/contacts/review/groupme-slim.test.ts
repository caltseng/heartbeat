import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { hash } from '../core/lib.ts';
import { tempFolder } from '../dev/fixtures.ts';
import { fixtureZip } from '../dev/meta-zip-fixture.ts';
import { META_ZIP_LIMITS, scanMetaArchive } from '../sources/native-meta-zip.ts';
import { checkGroupMeExport, slimGroupMeExport } from './groupme-slim.ts';
import { slimGroupMeFile } from '../sources/groupme-export.ts';

const SECRET = 'SYNTHETIC-GROUPME-SLIM-BODY';
const message = (id: string, sender: string, extra: Record<string, unknown> = {}) => ({ id, created_at: 1772452800,
  sender_type: 'user', sender_id: sender, user_id: sender, system: false, text: SECRET, name: `Sender ${sender}`,
  attachments: [{ type: 'image', url: SECRET }], ...extra });
const files: [string, unknown][] = [
  ['profile/profile.json', { id: '11', email: SECRET, phone_number: SECRET }],
  ['profile/directories.json', [SECRET]],
  ['1/conversation.json', { id: '1', name: 'Group Fixture', description: SECRET, image_url: 'http://i.groupme.com/cafe',
    avatar_url: 'https://i.groupme.com/group-avatar.png',
    members: [{ user_id: '11', nickname: 'Owner Nick' },
    { user_id: '12', name: 'Group Account', nickname: 'Group Nick', image_url: 'https://images.example/group.png' }] }],
  ['1/message.json', [message('1', '12', { group_id: '1', image_url: 'http://i.groupme.com/a1b2',
    avatar_url: `https://i.groupme.com/a1b2?token=${SECRET}` })]],
  ['1/likes/mine.json', [SECRET]],
  ['2/conversation.json', { id: '2', members: [{ user_id: '11', muted: true }] }],
  ['2/message.json', [message('2', '11', { group_id: '2' })]],
  ['11_12/conversation.json', { other_user: { id: '12', name: 'DM Account', image_url: 'https://images.example/dm.png' } }],
  ['11_12/message.json', [message('3', '11', { recipient_id: '12', conversation_id: '11+12' })]]
];
const counts = { files: 7, importCheck: 'ok', groups: 1, directs: 1, messages: 2, countedMessages: 2, mutedExcluded: 1,
  droppedAvatarUrls: 1, normalizedNames: 0, ownerKnown: true, fieldCoverage: { status: 'passed', dropped: [] as string[], fields: {
    personName: { raw: 3, slim: 3, total: 4, lost: 0 }, groupName: { raw: 1, slim: 1, total: 2, lost: 0 },
    chatDate: { raw: 3, slim: 3, total: 3, lost: 0 }, chatParticipants: { raw: 3, slim: 3, total: 3, lost: 0 },
    personPhoto: { raw: 2, slim: 2, total: 4, lost: 0 } } } };

function slimOutput(t: TestContext) {
  const parent = tempFolder(t, 'heartbeat-groupme-slim-'), output = path.join(parent, 'metadata');
  fs.mkdirSync(output);
  const saved = () => fs.readdirSync(output, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => path.relative(output, path.join(entry.parentPath ?? entry.path, entry.name)).replace(/\\/g, '/')).sort();
  return { parent, output, saved };
}

test('GroupMe slimming keeps importable metadata only and refuses reused or nested outputs', async t => {
  const input = tempFolder(t, 'heartbeat-groupme-extract-'), { output, saved } = slimOutput(t);
  for (const [name, value] of files) {
    fs.mkdirSync(path.dirname(path.join(input, name)), { recursive: true });
    fs.writeFileSync(path.join(input, name), JSON.stringify(value));
  }
  const check = await checkGroupMeExport([input]);
  assert.equal(check.exitCode, 0);
  assert.deepEqual(check.report.skippedEntries, { likes: 1, profile: 1 });
  const originals = files.map(([name]) => [name, fs.readFileSync(path.join(input, name))] as const);
  const { report, exitCode } = slimGroupMeExport([input], output);
  assert.equal(exitCode, 0);
  const { archive, ...rest } = report;
  assert.deepEqual(rest, { schemaVersion: 1, profile: 'groupme-export-v1', parts: [], ...counts });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(output, 'groupme-slim-report.json'), 'utf8')), report);
  assert.deepEqual(saved(), ['1/conversation.json', '1/message.json', '11_12/conversation.json', '11_12/message.json',
    '2/conversation.json', '2/message.json', 'groupme-metadata.zip', 'groupme-slim-report.json', 'profile/profile.json']);
  for (const [name, original] of originals) assert.deepEqual(fs.readFileSync(path.join(input, name)), original);
  const savedGroup = JSON.parse(fs.readFileSync(path.join(output, '1/conversation.json'), 'utf8'));
  assert.equal(savedGroup.name, 'Group Fixture');
  assert.equal(savedGroup.image_url, 'https://i.groupme.com/cafe');
  assert.equal(savedGroup.avatar_url, 'https://i.groupme.com/group-avatar.png');
  assert.deepEqual(savedGroup.members[1], { user_id: '12', name: 'Group Account', nickname: 'Group Nick',
    image_url: 'https://images.example/group.png' });
  const savedDM = JSON.parse(fs.readFileSync(path.join(output, '11_12/conversation.json'), 'utf8'));
  assert.deepEqual(savedDM.other_user, { id: '12', name: 'DM Account', image_url: 'https://images.example/dm.png' });
  const savedMessage = JSON.parse(fs.readFileSync(path.join(output, '1/message.json'), 'utf8'))[0];
  assert.equal(savedMessage.name, 'Sender 12');
  assert.equal(savedMessage.image_url, 'https://i.groupme.com/a1b2');
  assert.equal(savedMessage.avatar_url, null);
  assert.equal('text' in savedMessage, false);
  assert.equal('attachments' in savedMessage, false);
  // The pinned archive for the protected run holds exactly the slimmed files and nothing else.
  const zip = fs.readFileSync(path.join(output, 'groupme-metadata.zip'));
  assert.deepEqual(archive, { file: 'groupme-metadata.zip', sha256: hash(zip), bytes: zip.length });
  const names: string[] = [];
  await scanMetaArchive({ dataClass: 'synthetic' }, { profile: null, file: path.join(output, 'groupme-metadata.zip'), digest: hash(zip) },
    META_ZIP_LIMITS, () => true, name => { names.push(name); });
  assert.deepEqual(names.sort(), saved().filter(name => !name.startsWith('groupme-')));
  assert.doesNotMatch(saved().map(name => fs.readFileSync(path.join(output, name), 'utf8')).join(''), new RegExp(SECRET));
  assert.throws(() => slimGroupMeExport([input], output), { code: 'unsafe_output' });
  const nested = path.join(input, 'slim');
  fs.mkdirSync(nested);
  assert.throws(() => slimGroupMeExport([input], nested), { code: 'unsafe_output' });
});

test('GroupMe ZIP check and slimming select the same metadata across three full export parts', async t => {
  const folder = tempFolder(t, 'heartbeat-groupme-parts-'), { parent, output, saved } = slimOutput(t);
  const part = (name: string, entries: [string, unknown][]) => {
    const bytes = fixtureZip(entries.map(([entry, value]) =>
      ({ name: entry, data: typeof value === 'string' ? value : JSON.stringify(value), deflate: true })));
    fs.writeFileSync(path.join(folder, name), bytes);
    return { file: path.join(folder, name), sha256: hash(bytes), bytes: bytes.length };
  };
  const selected = [[files[0], ...files.slice(2, 4)], files.slice(5, 7), files.slice(7)];
  const extras: [string, unknown][][] = [
    [files[1], files[4], ...[
      'profile/avatar.640x480.a1b2.jpeg', 'profile/phone_number_changes.json',
      'profile/user_directory_verifications.json', 'device/device.json', 'device/installation.json',
      'device/push_registration.json', '1/likes/for_me.json', '1/likes/everyone.json',
      '1/poll.json', '1/calendar.json', '1/gallery/manifest.json',
      '1/gallery/1_640x480.jpeg.original', '1/gallery/2_640x480.jpg.original'
    ].map((name): [string, unknown] => [name, SECRET]),
    ['1/gallery/1_640x480.jpeg.original', SECRET.repeat(2)], ['1/gallery/2_640x480.jpg.original', SECRET.repeat(3)]],
    ['2/gallery/3_640x480.png.original', '2/gallery/4_640x480.gif.original', '2/gallery/5_640x480.a1b2.gif',
      '2/gallery/6_640x480.original.mp4', 'other.bin'].map((name): [string, unknown] => [name, SECRET]),
    [['11_12/gallery/manifest.json', SECRET]]
  ];
  const parts = selected.map((entries, i) => part(`0000${i + 1}.zip`, [...entries, ...extras[i]]));
  const inputs = parts.map(({ file }) => file);
  const check = await checkGroupMeExport(inputs);
  assert.equal(check.exitCode, 0);
  assert.deepEqual(check.report.skippedEntries,
    { galleryMedia: 8, galleryManifest: 2, likes: 3, poll: 1, calendar: 1, profile: 4, device: 3, other: 1 });
  assert.deepEqual(check.report.issues.map(({ rule }) => rule), ['groupme_avatar_url']);
  assert.doesNotMatch(JSON.stringify(check.report), new RegExp(SECRET));
  fs.mkdirSync(path.join(parent, '.groupme-extract-interrupted', '1'), { recursive: true });
  fs.writeFileSync(path.join(parent, '.groupme-extract-interrupted', '1', 'message.json'), SECRET);
  const { report, exitCode } = slimGroupMeExport(inputs, output);
  assert.equal(exitCode, 0);
  const { archive, ...rest } = report;
  assert.deepEqual(rest, { schemaVersion: 1, profile: 'groupme-export-v1',
    parts: parts.map(({ sha256, bytes }) => ({ sha256, bytes })), ...counts });
  assert.equal(archive?.sha256, hash(fs.readFileSync(path.join(output, 'groupme-metadata.zip'))));
  assert.equal(saved().length, 9);
  for (const part of parts) assert.equal(hash(fs.readFileSync(part.file)), part.sha256);
  assert.doesNotMatch(saved().map(name => fs.readFileSync(path.join(output, name), 'utf8')).join(''), new RegExp(SECRET));
  assert.deepEqual(fs.readdirSync(parent).sort(), ['.groupme-extract-interrupted', 'metadata']);
  assert.equal(fs.readFileSync(path.join(parent, '.groupme-extract-interrupted', '1', 'message.json'), 'utf8'), SECRET);
  const clean = slimOutput(t);
  const cleanInputs = selected.map((entries, i) => part(`clean${i + 1}.zip`, entries).file);
  const cleanReport = slimGroupMeExport(cleanInputs, clean.output);
  assert.equal(cleanReport.exitCode, 0);
  assert.deepEqual(cleanReport.report.archive, archive);
  assert.deepEqual(clean.saved(), saved());
  for (const name of saved().filter(name => name !== 'groupme-slim-report.json')) {
    assert.deepEqual(fs.readFileSync(path.join(clean.output, name)), fs.readFileSync(path.join(output, name)));
  }
  const again = path.join(parent, 'again');
  fs.mkdirSync(again);
  const overlap = part('00004.zip', [files[2]]);
  assert.throws(() => slimGroupMeExport([...inputs, overlap.file], again), { code: 'groupme_part_overlap' });
  const acrossParts = await checkGroupMeExport([...inputs, overlap.file]);
  assert.equal(acrossParts.exitCode, 2);
  assert.ok(acrossParts.report.issues.some(({ field, rule }) => field === 'conversation' && rule === 'groupme_part_overlap'));
  const duplicate = part('duplicate.zip', [...selected[0], files[2]]);
  const inOnePart = await checkGroupMeExport([duplicate.file, ...inputs.slice(1)]);
  assert.equal(inOnePart.exitCode, 2);
  assert.ok(inOnePart.report.issues.some(({ rule }) => rule === 'native_meta_duplicate_entry'));
  assert.deepEqual(fs.readdirSync(parent).sort(), ['.groupme-extract-interrupted', 'again', 'metadata']);
  assert.deepEqual(fs.readdirSync(again), []);
});

test('GroupMe check ignores invalid ZIP headers on skipped entries, not on selected entries', async t => {
  const input = path.join(tempFolder(t, 'heartbeat-groupme-entry-check-'), 'export.zip');
  const profile = { name: files[0][0], data: JSON.stringify(files[0][1]) };
  const invalidEntry = { flags: 0x801, mode: 0o120777, size: 99, data: SECRET };
  fs.writeFileSync(input, fixtureZip([profile, { ...invalidEntry, name: '1/gallery/odd?.gif' }]));
  const skipped = await checkGroupMeExport([input]);
  assert.equal(skipped.exitCode, 0);
  assert.deepEqual(skipped.report.skippedEntries, { galleryMedia: 1 });
  fs.writeFileSync(input, fixtureZip([profile, { ...invalidEntry, name: '1/message.json' }]));
  const selected = await checkGroupMeExport([input]);
  assert.equal(selected.exitCode, 2);
  assert.ok(selected.report.issues.some(({ rule }) => rule === 'native_meta_unsafe_entry'));
});

test('GroupMe check counts independent errors in the same row and in later ZIP parts without writing', async t => {
  const folder = tempFolder(t, 'heartbeat-groupme-check-');
  const part = (index: number, entries: { name: string; data: string }[]) => {
    const file = path.join(folder, `0000${index}.zip`);
    fs.writeFileSync(file, fixtureZip(entries));
    return file;
  };
  const first = part(1, [{ name: '1/conversation.json', data: JSON.stringify({
    id: '9', name: 'Group\r\nName', members: [{ user_id: '0', muted: 'yes', name: 'First\tLast', nickname: 'First\tNickname' }]
  }) }, { name: '1/message.json', data: '{' }]);
  const second = part(2, [{ name: '2/message.json', data: JSON.stringify([
    message('bad', '12', { created_at: -1, system: 'yes', event: 'no', sender_type: 1, sender_id: '0', deleted_at: 'no',
      name: SECRET + '\x7f' }),
    message('1', '12', { group_id: '3', name: 'x'.repeat(257) })
  ]) }]);
  const { report, exitCode } = await checkGroupMeExport([first, second]);
  assert.equal(exitCode, 2);
  assert.equal(report.normalizedNames, 5);
  assert.deepEqual(Object.fromEntries(report.issues.map(({ field, rule, count }) => [`${field}:${rule}`, count])), {
    'conversation.id:groupme_thread_mismatch': 1,
    'conversation.name:name_whitespace': 1,
    'members.muted:groupme_unsupported_shape': 1,
    'members.name:name_whitespace': 1,
    'members.nickname:name_whitespace': 1,
    'members.user_id:groupme_invalid_id': 1,
    'message:invalid_input': 1,
    'messages.created_at:groupme_timestamp': 1,
    'messages.deleted_at:groupme_unsupported_shape': 1,
    'messages.event:groupme_unsupported_shape': 1,
    'messages.group_id:groupme_thread_mismatch': 1,
    'messages.id:groupme_invalid_id': 1,
    'messages.name:name_control': 1,
    'messages.name:name_length': 1,
    'messages.sender_id:groupme_invalid_id': 1,
    'messages.sender_type:groupme_unsupported_shape': 1,
    'messages.system:groupme_unsupported_shape': 1
  });
  assert.doesNotMatch(JSON.stringify(report), new RegExp(SECRET));
  assert.deepEqual(fs.readdirSync(folder).sort(), ['00001.zip', '00002.zip']);
});

test('a slim copy that drops GroupMe group or member names fails the critical-field check without an archive', t => {
  const input = tempFolder(t, 'heartbeat-groupme-lossy-');
  for (const [name, value] of files) {
    fs.mkdirSync(path.dirname(path.join(input, name)), { recursive: true });
    fs.writeFileSync(path.join(input, name), JSON.stringify(value));
  }
  // The first GroupMe fix kept only user IDs: every member name and the group name were lost.
  const idsOnly = (...args: Parameters<typeof slimGroupMeFile>) => {
    const [name] = args, slim = slimGroupMeFile(...args) as Record<string, unknown>;
    if (!name.endsWith('conversation.json') || !Array.isArray(slim.members)) return slim;
    const rest = { ...slim };
    delete rest.name;
    return { ...rest, members: (slim.members as Record<string, unknown>[]).map(({ user_id }) => ({ user_id })) };
  };
  const { output, saved } = slimOutput(t);
  const { report, exitCode } = slimGroupMeExport([input], output, idsOnly as typeof slimGroupMeFile);
  assert.equal(exitCode, 2);
  assert.equal(report.importCheck, 'critical_field_dropped');
  assert.equal(report.archive, null);
  assert.deepEqual(report.fieldCoverage.dropped, ['personName', 'groupName']);
  assert.deepEqual(report.fieldCoverage.fields.personName, { raw: 3, slim: 1, total: 4, lost: 2 });
  assert.equal(saved().includes('groupme-metadata.zip'), false);
});
