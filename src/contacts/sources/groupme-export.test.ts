import assert from 'node:assert/strict';
import test from 'node:test';
import { groupMeEntry, groupMeFolders, slimGroupMeFile as groupMeSlim } from './groupme-export.ts';
import type { Member } from './native-meta-profiles.ts';

const SECRET = 'SYNTHETIC-GROUPME-BODY-MUST-NOT-SURVIVE';
const at = (day: number) => Date.UTC(2026, 2, day, 12) / 1000;
const asOf = '2026-04-01T00:00:00.000Z';
const members = (...ids: string[]) => ids.map((nativeId): Member => ({ name: null, nativeId }));
const content = { text: SECRET, name: SECRET, avatar_url: SECRET, source_guid: SECRET, platform: 'gm',
  attachments: [{ type: 'image', url: SECRET }], favorited_by: ['11'], reactions: [{ type: 'emoji', user_ids: ['11'] }] };
const user = (id: string, day: number, sender: string, extra: Record<string, unknown> = {}) =>
  ({ ...content, id, created_at: at(day), sender_type: 'user', sender_id: sender, user_id: sender, system: false, ...extra });

function project(entries: [string, unknown][], maxRecords = 1000) {
  const folders = groupMeFolders(asOf, maxRecords);
  for (const [name, value] of entries) folders.add(name, value);
  return folders.shards();
}

test('groups and DMs project only IDs, times and roles; bodies and display names never survive', () => {
  const shards = project([
    ['1001/message.json', [
      user('1', 2, '12', { group_id: '1001' }),
      { ...content, id: '2', created_at: at(3), sender_type: 'system', sender_id: 'system', system: true,
        event: { type: 'membership.announce.added', data: { added_users: [{ id: 13, nickname: SECRET }] } } },
      { ...content, id: '3', created_at: at(4), sender_type: 'bot', sender_id: '555' },
      user('4', 5, '12', { event: { type: 'message.deleted', data: {} } })
    ]],
    ['1001/conversation.json', { id: '1001', group_id: 1001, name: SECRET, description: SECRET, image_url: SECRET,
      share_url: SECRET, members: [{ user_id: '11', id: '9001', nickname: SECRET, name: SECRET, image_url: SECRET, roles: ['admin'] },
        { user_id: 12, nickname: SECRET }, { user_id: '13' }] }],
    ['12_11/message.json', [
      user('5', 6, '12', { recipient_id: '11', conversation_id: '11+12' }),
      user('6', 7, '11', { recipient_id: 12, conversation_id: '12+11' }),
      user('7', 8, '12')
    ]]
  ]);
  assert.deepEqual(shards.map(row => [row.name, row.shard.nativeId, row.shard.marker, row.location]), [
    ['1001', '1001', 'group', { thread: '1001', part: 1 }],
    ['12_11', '11+12', 'direct', { thread: '12_11', part: 1 }]
  ]);
  const [group, direct] = shards.map(row => row.shard);
  assert.deepEqual(group.roster, members('11', '12', '13'));
  assert.deepEqual(group.messages.map(row => [row.nativeId, row.kind, row.sender.nativeId, row.recipients, row.occurredAt]), [
    ['1', 'message', '12', [], '2026-03-02T12:00:00.000Z'],
    ['2', 'unsupported', null, [], '2026-03-03T12:00:00.000Z'],
    ['3', 'unsupported', null, [], '2026-03-04T12:00:00.000Z'],
    ['4', 'unsupported', null, [], '2026-03-05T12:00:00.000Z']
  ]);
  assert.deepEqual(direct.roster, members('12', '11'));
  assert.deepEqual(direct.messages.map(row => [row.sender.nativeId, row.recipients, row.kind]),
    [['12', ['11'], 'message'], ['11', ['12'], 'message'], ['12', [], 'message']]);
  assert.ok(shards.every(row => row.shard.roster.every(member => member.name === null) &&
    row.shard.messages.every(message => message.sender.name === null)));
  assert.doesNotMatch(JSON.stringify(shards), new RegExp(`${SECRET}|9001|admin|gm`));
});

test('only top-level conversation and message JSON are selected; DM pairs are unordered numeric sets', () => {
  for (const name of ['1001/conversation.json', '1001/message.json', '11_12/message.json', 'profile/profile.json']) {
    assert.ok(groupMeEntry(name), name);
  }
  for (const name of ['11_12/conversation.json', '1001/likes/mine.json', '1001/gallery/manifest.json', '1001/poll.json',
    'profile/directories.json', 'device/device.json', 'export/1001/message.json', '01001/message.json', '1001/Message.json',
    '1001/message_1.json']) {
    assert.equal(groupMeEntry(name), undefined, name);
  }
  const [shard] = project([['93645911_118825642/message.json', []]]);
  assert.equal(shard.shard.nativeId, '93645911+118825642');
  assert.deepEqual(project([['118825642_93645911/message.json', []]])[0].shard.nativeId, shard.shard.nativeId);
});

test('owner-muted groups are excluded and counted; deleted stubs keep their sender but are not activity', () => {
  const folders = groupMeFolders(asOf, 1000);
  const group = (id: string, extra: Record<string, unknown>,
    members: Record<string, unknown>[] = [{ user_id: '11' }, { user_id: '12' }]) =>
    folders.add(`${id}/conversation.json`, { id, members, ...extra });
  folders.add('profile/profile.json', { id: '11', email: SECRET, phone_number: SECRET, date_of_birth: SECRET });
  group('1', {}, [{ user_id: '11', muted: true }, { user_id: '12' }]);
  group('2', { muted_until: 999999999999 });
  group('3', { muted_until: Date.parse(asOf) / 1000 - 60 }, [{ user_id: '11' }, { user_id: '12', muted: true }]);
  group('4', { muted_until: Date.parse(asOf) / 1000 + 60 });
  folders.add('3/message.json', [user('1', 2, '12', { deleted_at: at(3), deletion_actor: 'sender' }), user('2', 2, '12')]);
  const shards = folders.shards();
  assert.deepEqual(shards.map(row => row.name), ['3']);
  assert.equal(folders.excluded(), 3);
  assert.deepEqual(shards[0].shard.messages.map(row => [row.kind, row.sender.nativeId]), [['unsent', '12'], ['message', '12']]);
  const unknownOwner = groupMeFolders(asOf, 1000);
  unknownOwner.add('1/conversation.json', { id: '1', members: [{ user_id: '11', muted: true }] });
  unknownOwner.add('2/conversation.json', { id: '2', muted_until: 999999999999, members: [{ user_id: '11' }] });
  assert.deepEqual(unknownOwner.shards().map(row => row.name), ['1']);
  assert.equal(unknownOwner.excluded(), 1);
  assert.equal(unknownOwner.selfKnown(), false);
});

test('slim copies keep only IDs, times, roles, mute state and event types, and project identically', () => {
  const conversation: Record<string, unknown> = { id: '1', group_id: '1', name: SECRET, description: SECRET,
    share_url: SECRET, muted_until: null,
    members: [{ user_id: '11', id: '9001', nickname: SECRET, name: SECRET, image_url: SECRET, roles: ['admin'], muted: true }] };
  const messages = [user('1', 2, '11', { group_id: '1', deleted_at: at(3), deletion_actor: SECRET }),
    { ...content, id: '2', created_at: at(3), sender_type: 'system', system: true, sender_id: 'system',
      event: { type: 'membership.announce.added', data: { added_users: [{ id: 12, nickname: SECRET }] } } },
    user('3', 4, '11', { event: { type: SECRET } })];
  const slim = [['profile/profile.json', groupMeSlim('profile/profile.json', { id: '11', email: SECRET })],
    ['1/conversation.json', groupMeSlim('1/conversation.json', conversation)],
    ['1/message.json', groupMeSlim('1/message.json', messages)]] as [string, unknown][];
  assert.doesNotMatch(JSON.stringify(slim), new RegExp(`${SECRET}|9001|admin|nickname|avatar`));
  assert.deepEqual(slim[1][1], { id: '1', group_id: '1', muted_until: null, members: [{ user_id: '11', muted: true }] });
  assert.deepEqual((slim[2][1] as Record<string, unknown>[]).map(row => row.event), [undefined,
    { type: 'membership.announce.added' }, { type: null }]);
  const raw = groupMeFolders(asOf, 1000), copy = groupMeFolders(asOf, 1000);
  raw.add('1/message.json', messages);
  for (const [name, value] of slim.slice(2)) copy.add(name, value);
  assert.deepEqual(copy.shards(), raw.shards());
  assert.throws(() => groupMeSlim('1/likes/mine.json', []), { code: 'groupme_unsupported_shape' });
});

test('ambiguous IDs, times, endpoints and shapes fail closed without echoing content', () => {
  const dm = (row: Record<string, unknown>): [string, unknown][] =>
    [['11_12/message.json', [user('1', 2, '11', { recipient_id: '12', ...row })]]];
  const cases: [string, [string, unknown][], number?][] = [
    ['groupme_timestamp', [['1/message.json', [user('1', 2, '11', { created_at: String(at(2)) })]]]],
    ['groupme_timestamp', [['1/message.json', [user('1', 2, '11', { created_at: at(2) + 0.5 })]]]],
    ['groupme_timestamp', [['1/message.json', [user('1', 40, '11')]]]],
    ['groupme_thread_mismatch', [['1/message.json', [user('1', 2, '11', { group_id: '2' })]]]],
    ['groupme_thread_mismatch', [['1/conversation.json', { id: '2', members: [] }]]],
    ['groupme_sender_conflict', [['1/message.json', [user('1', 2, '11', { user_id: '12' })]]]],
    ['groupme_dm_endpoint', dm({ sender_id: '13', user_id: '13' })],
    ['groupme_dm_endpoint', dm({ recipient_id: '11' })],
    ['groupme_dm_endpoint', dm({ recipient_id: '13' })],
    ['groupme_thread_mismatch', dm({ conversation_id: '11+13' })],
    ['groupme_unsupported_shape', [['11_11/message.json', []]]],
    ['groupme_unsupported_shape', [['1/message.json', { messages: [] }]]],
    ['groupme_unsupported_shape', [['1/conversation.json', { members: [{ user_id: '11' }, { user_id: 11 }] }]]],
    ['groupme_unsupported_shape', [['1/message.json', [user('1', 2, '11', { event: [SECRET] })]]]],
    ['groupme_invalid_id', [['1/message.json', [user(SECRET, 2, '11')]]]],
    ['native_meta_invalid_id', [['1/message.json', [user('1', 2, '11', { sender_id: 2 ** 53, user_id: null })]]]],
    ['native_meta_record_limit', [['1/message.json', [user('1', 2, '11'), user('2', 3, '11')]]], 1]
  ];
  for (const [code, entries, limit] of cases) {
    assert.throws(() => project(entries, limit), (error: Error & { code?: string }) => {
      assert.equal(error.code, code, JSON.stringify(entries).slice(0, 120));
      assert.doesNotMatch(error.message, new RegExp(SECRET));
      return true;
    });
  }
});
