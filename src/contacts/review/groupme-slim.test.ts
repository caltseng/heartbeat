import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { hash } from '../core/lib.ts';
import { tempFolder } from '../dev/fixtures.ts';
import { fixtureZip } from '../dev/meta-zip-fixture.ts';
import { META_ZIP_LIMITS, scanMetaArchive } from '../sources/native-meta-zip.ts';
import { checkGroupMeExport, slimGroupMeExport } from './groupme-slim.ts';

const SECRET = 'SYNTHETIC-GROUPME-SLIM-BODY';
const message = (id: string, sender: string, extra: Record<string, unknown> = {}) => ({ id, created_at: 1772452800,
  sender_type: 'user', sender_id: sender, user_id: sender, system: false, text: SECRET, name: `Sender ${sender}`,
  attachments: [{ type: 'image', url: SECRET }], ...extra });
const files: [string, unknown][] = [
  ['profile/profile.json', { id: '11', email: SECRET, phone_number: SECRET }],
  ['profile/directories.json', [SECRET]],
  ['1/conversation.json', { id: '1', name: 'Group Fixture', description: SECRET, image_url: 'http://i.groupme.com/cafe',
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
  droppedAvatarUrls: 1, normalizedNames: 0, ownerKnown: true };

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

test('downloaded ZIP parts are slimmed in one step with digests, no leftover extraction and no overlap', t => {
  const folder = tempFolder(t, 'heartbeat-groupme-parts-'), { parent, output, saved } = slimOutput(t);
  const part = (name: string, entries: [string, unknown][]) => {
    const bytes = fixtureZip(entries.map(([entry, value]) =>
      ({ name: entry, data: typeof value === 'string' ? value : JSON.stringify(value), deflate: true })));
    fs.writeFileSync(path.join(folder, name), bytes);
    return { file: path.join(folder, name), sha256: hash(bytes), bytes: bytes.length };
  };
  const one = part('00001.zip', [...files.slice(0, 5), ['1/gallery/photo.jpeg', SECRET]]);
  const two = part('00002.zip', files.slice(5));
  const three = part('00003.zip', [['2/gallery/manifest.json', [SECRET]], ['2/gallery/clip.mp4', SECRET]]);
  fs.mkdirSync(path.join(parent, '.groupme-extract-interrupted', '1'), { recursive: true });
  fs.writeFileSync(path.join(parent, '.groupme-extract-interrupted', '1', 'message.json'), SECRET);
  const { report, exitCode } = slimGroupMeExport([one.file, two.file, three.file], output);
  assert.equal(exitCode, 0);
  const { archive, ...rest } = report;
  assert.deepEqual(rest, { schemaVersion: 1, profile: 'groupme-export-v1',
    parts: [one, two, three].map(({ sha256, bytes }) => ({ sha256, bytes })), ...counts });
  assert.equal(archive?.sha256, hash(fs.readFileSync(path.join(output, 'groupme-metadata.zip'))));
  assert.equal(saved().length, 9);
  for (const part of [one, two, three]) assert.equal(hash(fs.readFileSync(part.file)), part.sha256);
  assert.doesNotMatch(saved().map(name => fs.readFileSync(path.join(output, name), 'utf8')).join(''), new RegExp(SECRET));
  assert.deepEqual(fs.readdirSync(parent), ['metadata']);
  const again = path.join(parent, 'again');
  fs.mkdirSync(again);
  const overlap = part('00004.zip', [files[3]]);
  assert.throws(() => slimGroupMeExport([one.file, overlap.file], again), { code: 'groupme_part_overlap' });
  assert.deepEqual(fs.readdirSync(parent).sort(), ['again', 'metadata']);
  assert.deepEqual(fs.readdirSync(again), []);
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
