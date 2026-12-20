import assert from 'node:assert/strict';
import test from 'node:test';
import { groupMeEntry, groupMeFolders, slimGroupMeFile as groupMeSlim } from './groupme-export.ts';

const SECRET = 'SYNTHETIC-GROUPME-BODY-MUST-NOT-SURVIVE';
const at = (day: number) => Date.UTC(2026, 2, day, 12) / 1000;
const asOf = '2026-04-01T00:00:00.000Z';
const content = { text: SECRET, avatar_url: SECRET, source_guid: SECRET, platform: 'gm',
  attachments: [{ type: 'image', url: SECRET }], favorited_by: ['11'], reactions: [{ type: 'emoji', user_ids: ['11'] }] };
const user = (id: string, day: number, sender: string, extra: Record<string, unknown> = {}) =>
  ({ ...content, id, created_at: at(day), sender_type: 'user', sender_id: sender, user_id: sender, system: false,
    name: `Sender ${sender}`, ...extra });

function project(entries: [string, unknown][], maxRecords = 1000) {
  const folders = groupMeFolders(asOf, maxRecords);
  for (const [name, value] of entries) folders.add(name, value);
  return folders.shards();
}

test('groups and DMs project IDs, times, roles and sender names without message content', () => {
  const shards = project([
    ['1001/message.json', [
      user('1', 2, '12', { group_id: '1001' }),
      { ...content, id: '2', created_at: at(3), sender_type: 'system', sender_id: 'system', system: true,
        name: SECRET, event: { type: 'membership.announce.added', data: { added_users: [{ id: 13, nickname: SECRET }] } } },
      { ...content, id: '3', created_at: at(4), sender_type: 'bot', sender_id: '555' },
      user('4', 5, '12', { event: { type: 'message.deleted', data: {} } })
    ]],
    ['1001/conversation.json', { id: '1001', group_id: 1001, name: 'Group Fixture', description: SECRET, image_url: SECRET,
      share_url: SECRET, members: [{ user_id: '11', id: '9001', nickname: 'Owner Nick', name: 'Owner Account',
        image_url: SECRET, roles: ['admin'] },
        { user_id: 12 }, { user_id: '13' }] }],
    ['12_11/conversation.json', { other_user: { id: '12', name: 'Direct Twelve' } }],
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
  assert.deepEqual(group.roster, [{ name: 'Owner Account', nativeId: '11' }, { name: 'Direct Twelve', nativeId: '12' },
    { name: null, nativeId: '13' }]);
  assert.deepEqual(direct.roster, [{ name: 'Direct Twelve', nativeId: '12' }, { name: 'Owner Account', nativeId: '11' }]);
  assert.deepEqual(group.messages.map(row => [row.nativeId, row.kind, row.sender.nativeId, row.recipients, row.occurredAt]), [
    ['1', 'message', '12', [], '2026-03-02T12:00:00.000Z'],
    ['2', 'unsupported', null, [], '2026-03-03T12:00:00.000Z'],
    ['3', 'unsupported', null, [], '2026-03-04T12:00:00.000Z'],
    ['4', 'unsupported', null, [], '2026-03-05T12:00:00.000Z']
  ]);
  assert.deepEqual(direct.messages.map(row => [row.sender.nativeId, row.recipients, row.kind]),
    [['12', ['11'], 'message'], ['11', ['12'], 'message'], ['12', [], 'message']]);
  assert.equal(group.messages[0].sender.name, 'Sender 12');
  assert.equal(group.messages[1].sender.name, null);
  assert.doesNotMatch(JSON.stringify(shards), new RegExp(`${SECRET}|9001|admin|gm`));
});

test('account names, recent nicknames and sender names resolve by user ID across chats', () => {
  const shards = project([
    ['1001/conversation.json', { id: '1001', members: [{ user_id: '11' },
      { user_id: '12', name: 'Older Account Twelve', nickname: 'Old Nick' },
      { user_id: '13', nickname: 'Old Thirteen' }, { user_id: '15' }] }],
    ['1001/message.json', [user('1', 2, '13', { group_id: '1001' })]],
    ['1002/conversation.json', { id: '1002', members: [{ user_id: '11' },
      { user_id: '12', nickname: 'New Nick' }, { user_id: '13', nickname: 'Recent Thirteen' }, { user_id: '15' }] }],
    ['1002/message.json', [user('2', 10, '12', { group_id: '1002' }),
      user('3', 11, '13', { group_id: '1002' })]],
    ['11_12/conversation.json', { other_user: { id: '12', name: 'Direct Account Twelve' } }],
    ['11_12/message.json', [user('4', 20, '12', { recipient_id: '11', conversation_id: '11+12' })]],
    ['11_14/message.json', [user('5', 21, '14', { recipient_id: '11', conversation_id: '11+14',
      name: 'Message Fourteen' }), user('6', 22, '14', { recipient_id: '11', conversation_id: '11+14',
      name: 'Latest Message Fourteen' })]]
  ]);
  const names = new Map<string, Set<string>>();
  for (const { shard } of shards) for (const member of shard.roster) {
    if (member.name === null) continue;
    const values = names.get(member.nativeId!) ?? new Set<string>();
    values.add(member.name);
    names.set(member.nativeId!, values);
  }
  assert.deepEqual([...names.get('12')!], ['Direct Account Twelve']);
  assert.deepEqual([...names.get('13')!], ['Recent Thirteen']);
  assert.deepEqual([...names.get('14')!], ['Latest Message Fourteen']);
  assert.equal(names.has('15'), false);
});

test('only top-level conversation and message JSON are selected; DM pairs are unordered numeric sets', () => {
  for (const name of ['1001/conversation.json', '1001/message.json', '11_12/conversation.json',
    '11_12/message.json', 'profile/profile.json']) {
    assert.ok(groupMeEntry(name), name);
  }
  for (const name of ['1001/likes/mine.json', '1001/gallery/manifest.json', '1001/poll.json',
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

test('slim copies keep allow-listed metadata and project identically', () => {
  const conversation: Record<string, unknown> = { id: '1', group_id: '1', name: 'Group Fixture', description: SECRET,
    share_url: SECRET, muted_until: null,
    members: [{ user_id: '11', id: '9001', nickname: 'Owner Nick', name: 'Owner Fixture',
      image_url: 'https://images.example/owner.png', avatar_url: 'https://images.example/owner-avatar.png',
      roles: ['admin'], muted: true }] };
  const direct = { other_user: { id: '12', name: 'DM Fixture', image_url: 'https://images.example/dm.png?size=large',
    avatar_url: 'https://images.example/dm-avatar.png', email: SECRET }, conversation_name: SECRET };
  const messages = [user('1', 2, '11', { group_id: '1', deleted_at: at(3), deletion_actor: SECRET }),
    { ...content, id: '2', created_at: at(3), sender_type: 'system', system: true, sender_id: 'system',
      name: SECRET, event: { type: 'membership.announce.added', data: { added_users: [{ id: 12, nickname: SECRET }] } } },
    user('3', 4, '11', { event: { type: SECRET } })];
  const dmMessages = [user('4', 5, '12', { recipient_id: '11', conversation_id: '11+12' })];
  const slim = [['profile/profile.json', groupMeSlim('profile/profile.json', { id: '11', email: SECRET })],
    ['1/conversation.json', groupMeSlim('1/conversation.json', conversation)],
    ['11_12/conversation.json', groupMeSlim('11_12/conversation.json', direct)],
    ['1/message.json', groupMeSlim('1/message.json', messages)],
    ['11_12/message.json', groupMeSlim('11_12/message.json', dmMessages)]] as [string, unknown][];
  assert.doesNotMatch(JSON.stringify(slim), new RegExp(`${SECRET}|9001|admin|email|conversation_name|attachments|text`));
  assert.deepEqual(slim[1][1], { id: '1', group_id: '1', muted_until: null, name: 'Group Fixture', members: [
    { user_id: '11', name: 'Owner Fixture', nickname: 'Owner Nick', image_url: 'https://images.example/owner.png',
      avatar_url: 'https://images.example/owner-avatar.png', muted: true }] });
  assert.deepEqual(slim[2][1], { other_user: { id: '12', name: 'DM Fixture',
    image_url: 'https://images.example/dm.png?size=large',
    avatar_url: 'https://images.example/dm-avatar.png' } });
  assert.deepEqual((slim[3][1] as Record<string, unknown>[]).map(row => row.event), [undefined,
    { type: 'membership.announce.added' }, { type: null }]);
  assert.equal((slim[3][1] as Record<string, unknown>[])[0].name, 'Sender 11');
  const raw = groupMeFolders(asOf, 1000), copy = groupMeFolders(asOf, 1000);
  raw.add('1/conversation.json', conversation);
  raw.add('11_12/conversation.json', direct);
  raw.add('1/message.json', messages);
  raw.add('11_12/message.json', dmMessages);
  for (const [name, value] of slim.slice(1)) copy.add(name, value);
  assert.deepEqual(copy.shards(), raw.shards());
  assert.throws(() => groupMeSlim('1/likes/mine.json', []), { code: 'groupme_unsupported_shape' });
});

test('unusable optional names are omitted without losing IDs or activity', () => {
  assert.deepEqual(groupMeSlim('1/conversation.json', { id: '1',
    members: [{ user_id: '11', name: { text: SECRET }, nickname: ' Peer\t Name ' }] }),
  { id: '1', members: [{ user_id: '11', nickname: 'Peer Name' }] });
  assert.deepEqual(groupMeSlim('11_12/conversation.json', {
    other_user: { id: '12', name: { text: SECRET } }
  }), { other_user: { id: '12' } });
  const [group] = project([['1/message.json', [user('1', 2, '11', { name: { text: SECRET } })]]]);
  assert.deepEqual(group.shard.messages[0].sender, { name: null, nativeId: '11' });
  assert.equal(group.shard.messages[0].kind, 'message');
});

test('GroupMe avatar shapes normalize in both fields without changing import metadata', () => {
  const cases = [
    'https://i.groupme.com/40x60.jpeg.a1b2', 'https://i.groupme.com/40x60.png.a1b2',
    'http://i.groupme.com/40x60.jpeg.a1b2', 'http://i.groupme.com/a1b2',
    'http://i.groupme.com/40x60.png.a1b2', 'https://i.groupme.com/40x60.gif.a1b2',
    'http://i.groupme.com/00000000-0000-4000-8000-000000000001', 'https://i.groupme.com/a1b2',
    null, '', { url: SECRET }, 'http://i.groupme.com.example.test/a1b2',
    `http://user:${SECRET}@i.groupme.com/a1b2`, `https://i.groupme.com/a1b2?access_token=${SECRET}`,
    `https://i.groupme.com/a1b2?X-Amz-Signature=${SECRET}`, `data:image/png;base64,${SECRET}`,
    `https:/i.groupme.com/${SECRET}`, `http://i.groupme.com/${'\u00e9'.repeat(800)}`
  ];
  const raw = groupMeFolders(asOf, 1000), copy = groupMeFolders(asOf, 1000, true);
  let dropped = 0;
  for (const [index, avatar] of cases.entries()) {
    const id = String(index + 100), peer = String(index + 200);
    const fields = { image_url: avatar, avatar_url: avatar };
    const entries: [string, unknown][] = [
      [`${id}/conversation.json`, { members: [{ user_id: peer, name: 'Group Nick', ...fields }] }],
      [`11_${peer}/conversation.json`, { other_user: { id: peer, name: 'DM Account', ...fields } }],
      [`11_${peer}/message.json`, [user(id, 2, peer, { recipient_id: '11', ...fields })]]
    ];
    const expected = index < 8 ? (avatar as string).replace(/^http:/, 'https:') : index < 10 ? undefined : null;
    for (const [name, value] of entries) {
      const slim = groupMeSlim(name, value, count => { dropped += count; });
      const saved = slim as { members?: Record<string, unknown>[]; other_user?: Record<string, unknown> };
      const row = saved.members?.[0] ?? saved.other_user ?? (slim as Record<string, unknown>[])[0];
      assert.equal(row.image_url, expected, name);
      assert.equal(row.avatar_url, expected, name);
      assert.doesNotMatch(JSON.stringify(slim), new RegExp(SECRET));
      raw.add(name, value);
      copy.add(name, slim);
    }
    if (typeof expected === 'string') assert.deepEqual(copy.avatars().get(peer), [expected]);
  }
  assert.equal(dropped, 48);
  assert.equal(raw.droppedAvatars(), dropped);
  assert.equal(copy.droppedAvatars(), dropped);
  assert.deepEqual(copy.shards(), raw.shards());
  assert.deepEqual(copy.shards().find(row => row.name === '11_216')?.shard.roster,
    [{ nativeId: '11', name: null }, { nativeId: '216', name: 'DM Account' }]);
});

test('group names normalize without changing their members', () => {
  const name = '1/conversation.json';
  const raw = { name: 'Group\nFixture', members: [{ user_id: '11', name: 'Member Fixture' }] };
  const slim = groupMeSlim(name, raw);
  assert.deepEqual(slim, { name: 'Group Fixture', members: [{ user_id: '11', name: 'Member Fixture' }] });
  const [group] = project([[name, raw]]);
  assert.equal(group.groupName, 'Group Fixture');
  assert.deepEqual(group.shard.roster, [{ nativeId: '11', name: 'Member Fixture' }]);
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
