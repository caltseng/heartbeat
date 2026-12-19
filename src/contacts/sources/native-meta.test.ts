import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { hash } from '../core/lib.ts';
import { tempFolder } from '../dev/fixtures.ts';
import { fixtureZip } from '../dev/meta-zip-fixture.ts';
import { addScope, createInteractionStore, readInteractionStore, writeInteractionStore } from '../store/interaction-store.ts';
import { persistNativeMetaLineages } from '../store/native-meta-lineages.ts';
import { importNativeMeta, previewNativeMetaIdentityProposals, type NativeMetaImportRequest } from './native-meta.ts';
import { META_ZIP_LIMITS } from './native-meta-zip.ts';

const retention = { retentionBasis: 'Synthetic fixture', expiresAt: '2099-01-01T00:00:00.000Z' };
const window = { preset: 'custom', timeZone: 'America/Los_Angeles', start: '2026-03-01T00:00:00.000Z',
  end: '2026-04-01T00:00:00.000Z', asOf: '2026-04-01T00:00:00.000Z' } as const;
const reviewed = { thread: 'Fixture', reviewDigest: 'a'.repeat(64), members: [
  { slot: 'mine', name: 'Owner', selfAccountId: 'm', personId: 'owner' },
  { slot: 'peer', name: 'Friend', personId: 'friend' }
], historicalRecipients: { from: window.start, until: window.end } };
const time = (day: number) => Date.UTC(2026, 2, day, 12);
const sent = (day: number, senderName: string | null = 'Friend', messageId?: string) =>
  ({ senderName, timestamp: time(day), type: 'text', messageId });
const secure = (messages: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({
  participants: ['Owner', 'Friend'], threadName: 'DO-NOT-KEEP-TITLE', threadType: 'Regular', messages, ...extra
});

function fixture(t: TestContext) {
  const location = { root: tempFolder(t, 'heartbeat-native-meta-'), dataClass: 'synthetic', ...retention };
  createInteractionStore(location);
  writeInteractionStore(location, tx => {
    for (const [id, platform] of [['m', 'messenger'], ['m2', 'messenger'], ['i', 'instagram'], ['g', 'groupme']] as const) {
      addScope(tx, `scope-${id}`, 'account');
      tx.prepare('INSERT INTO source_accounts VALUES(?,?,?,?)').run(id, `scope-${id}`, platform, id);
    }
    addScope(tx, 'directory', 'directory');
    tx.prepare('INSERT INTO people(id,scope_id,is_self) VALUES(?,?,1),(?,?,0)').run('owner', 'directory', 'friend', 'directory');
  });
  let seq = 0;
  const save = (entries: Parameters<typeof fixtureZip>[0], extra: Partial<NativeMetaImportRequest> = {}) => {
    const archive = `fixture-${++seq}.zip`;
    const bytes = fixtureZip(entries);
    fs.writeFileSync(path.join(location.root, archive), bytes);
    return { ...location, archive, archiveDigest: hash(bytes), profile: 'messenger-secure-storage-v1',
      accountId: 'm', observedAt: '2026-04-02T00:00:00.000Z', ...extra } satisfies NativeMetaImportRequest;
  };
  const sql = (query: string) => readInteractionStore(location, tx => tx.prepare(query).all());
  return { location, save, sql };
}

test('native profiles keep namespaces separate and preserve metadata without copying content', async t => {
  const { location, save, sql } = fixture(t);
  const sentinel = 'DO-NOT-KEEP-BODY-OR-SECRET';
  const messenger = save([
    { name: 'Fixture_1.json', data: secure([
      { ...sent(2, 'Owner', 'same-id'), text: sentinel, notes: sentinel, credentials: { token: sentinel }, media: [{ uri: sentinel }] },
      sent(2, 'Owner', 'same-id'), sent(2), sent(2), sent(3, 'Unreviewed'), sent(4, null),
      { senderName: 'Friend', timestamp: null, type: 'text' }, sent(1, 'Friend', 'history-before-review')
    ]), deflate: true },
    { name: 'Fixture_3.json', data: secure([sent(8)], { title: sentinel }) },
    { name: 'Group_1.json', data: secure([sent(9)], { threadType: 'RegularGroup' }) },
    { name: 'media/unopened.jpg', data: sentinel, crc: 0 },
    { name: 'unselected.json', data: sentinel }
  ], { threads: [{ ...reviewed, historicalRecipients: { ...reviewed.historicalRecipients, from: '2026-03-02T00:00:00.000Z' } }],
    expectedThreads: 4 });
  const imported = await importNativeMeta(messenger);
  assert.equal(imported.profileStatus, 'candidate');
  assert.equal(imported.coverage, 'unknown');
  const instagram = save([{ name: 'your_instagram_activity/messages/inbox/fixture/message_1.json', data: JSON.stringify({
    participants: [{ id: 'ig-peer', name: 'Friend' }, { id: 'ig-self', name: 'Owner' }],
    thread_type: 'Regular', thread_id: 'thread-ig',
    messages: [{ message_id: 'same-id', timestamp_ms: time(2), sender_id: 'ig-peer',
      content: sentinel, subject: sentinel, snippet: sentinel }]
  }) }], { accountId: 'i', profile: 'instagram-accounts-center-v1',
    threads: [{ ...reviewed, thread: 'inbox/fixture', members: [{ slot: 'mine', nativeId: 'ig-self', selfAccountId: 'i' },
      { slot: 'peer', nativeId: 'ig-peer', personId: 'friend' }] }] });
  await importNativeMeta(instagram);
  assert.deepEqual(sql(`SELECT account_id,native_event_key,classification,direction FROM observations
    WHERE native_event_key='same-id' ORDER BY account_id`), [
    { account_id: 'i', native_event_key: 'same-id', classification: 'unknown', direction: 'unknown' },
    ...Array.from({ length: 2 }, () => ({ account_id: 'm', native_event_key: 'same-id', classification: 'direct', direction: 'outgoing' }))
  ]);
  assert.equal(sql(`SELECT id FROM events WHERE account_id='m'`).length, 9);
  assert.equal(sql(`SELECT id FROM observations WHERE direction='unknown' AND sender_id IS NULL AND record_type='message'`).length, 3);
  assert.equal(sql(`SELECT id FROM observations WHERE classification='group' AND direction='unknown'`).length, 1);
  assert.equal(sql(`SELECT id FROM observations WHERE time_precision='unknown' AND occurred_at IS NULL AND record_type='message'`).length, 1);
  const [receipt] = sql(`SELECT coverage_json FROM imports WHERE account_id='m'`) as { coverage_json: string }[];
  const coverage = JSON.parse(receipt.coverage_json);
  assert.equal(coverage.start, null);
  assert.equal(coverage.end, null);
  for (const code of ['missing_shards', 'other_json_unread', 'thread_count_discrepancy']) assert.ok(coverage.limitations.includes(code));
  assert.equal(sql(`SELECT id FROM source_identities WHERE import_id IS NOT NULL AND thread_id IS NOT NULL`).length, 2);
  const summary = persistNativeMetaLineages(location, window);
  assert.deepEqual(summary.lineages.map(item => [item.platform, item.count, item.certainty]), [['messenger', 2, 'at_least']]);
  const saved = ['imports', 'threads', 'source_identities', 'observations', 'observation_recipients', 'events',
    'summary_generations'].flatMap(table => sql(`SELECT * FROM ${table}`));
  assert.doesNotMatch(JSON.stringify(saved), /DO-NOT-KEEP/);
});

test('lineage choice is idempotent and deterministic without combining overlapping snapshots', async t => {
  const { location, save, sql } = fixture(t);
  const first = save([{ name: 'Fixture_1.json', data: secure([sent(2, 'Owner', 'native'), sent(3), sent(3)]) }], {
    threads: [reviewed], observedAt: '2026-04-01T00:00:00.000Z'
  });
  const a = await importNativeMeta(first);
  assert.deepEqual(await importNativeMeta({ ...first, observedAt: '2026-06-01T00:00:00.000Z' }), { ...a, replay: true });
  const b = await importNativeMeta(save([{ name: 'Fixture_1.json', data: secure([sent(3), sent(3), sent(2, 'Owner', 'native')]) }],
    { threads: [reviewed] }));
  const c = await importNativeMeta(save([{ name: 'Fixture_1.json', data: secure([sent(3), sent(2, 'Owner', 'native'), sent(3)]) }],
    { threads: [reviewed] }));
  const revised = await importNativeMeta(save([{ name: 'Fixture_1.json', data: secure([
    sent(6, 'Owner', 'native'), sent(7, 'Owner', 'native'), sent(4)
  ]) }], { threads: [reviewed], observedAt: '2026-05-01T00:00:00.000Z' }));
  await importNativeMeta(save([{ name: 'Fixture_1.json', data: secure([sent(5)]) }], {
    accountId: 'm2', threads: [{ ...reviewed, members: [
      { slot: 'mine', name: 'Owner', selfAccountId: 'm2' }, reviewed.members[1]
    ] }]
  }));
  const summary = persistNativeMetaLineages(location, window);
  assert.deepEqual(persistNativeMetaLineages(location, window), summary);
  const [winner, separate] = summary.lineages;
  assert.equal(winner.accountId, 'm');
  assert.equal(winner.importId, [b.id, c.id].sort()[0]);
  assert.equal(winner.count, 2);
  assert.deepEqual(winner.ranks.map(rank => rank.days), [2, 2, 2, 1]);
  assert.ok(summary.exclusions[0].imports.some(row => row.importId === revised.id && row.reason === 'unresolved_overlap'));
  assert.equal(separate.accountId, 'm2');
  assert.equal(separate.count, 1);
  assert.equal(sql(`SELECT id FROM events WHERE event_type='unresolved-revision' AND direction='unknown'`).length, 1);
  assert.equal(sql(`SELECT id FROM observations WHERE native_event_key='native'`).length, 5);
  assert.equal(sql(`SELECT id FROM summary_generations`).length, 1);
});

const facebookProfile = { profile: 'facebook-accounts-center-v1' } as const;
const facebookEntry = (thread: string, messages: unknown[], extra: Record<string, unknown> = {}, part = 1) => ({
  name: `your_facebook_activity/messages/${thread}/message_${part}.json`,
  data: JSON.stringify({
    participants: [{ id: 'self', name: 'Owner' }, { id: 'peer', name: 'Friend' }],
    thread_type: 'Regular', thread_id: thread.replace('/', '-'), messages, ...extra
  })
});
const facebookMessage = (day: number) =>
  ({ message_id: `message-${day}`, timestamp_ms: time(day), sender_id: 'peer', recipient_ids: ['self'] });
const facebookReview = (thread: string) => ({
  ...reviewed, thread, members: [{ ...reviewed.members[0], nativeId: 'self' }, { ...reviewed.members[1], nativeId: 'peer' }]
});

test('Facebook candidate preserves folders and only counts reviewed inbox and archived evidence in one Messenger lineage', async t => {
  const { location, save, sql } = fixture(t);
  const sentinel = 'DO-NOT-KEEP-FACEBOOK';
  const secureImport = await importNativeMeta(save([{ name: 'Fixture_1.json', data: secure([2, 9].map(day =>
    ({ ...sent(day, 'Friend', `message-${day}`), senderId: 'peer', recipientIds: ['self'] }))) }],
    { threads: [facebookReview('Fixture')], observedAt: '2026-04-01T00:00:00.000Z' }));
  const inbox = 'inbox/fixture', archived = 'archived_threads/fixture';
  const contextual = ['message_requests/fixture', 'filtered_threads/fixture', 'e2ee_cutover/fixture'];
  const request = save([
    facebookEntry(inbox, [
      { ...facebookMessage(2), content: sentinel, reactions: [{ reaction: sentinel }], photos: [{ uri: sentinel }],
        share: { link: sentinel }, credentials: { token: sentinel } },
      { ...facebookMessage(3), timestamp_ms: null },
      { ...facebookMessage(4), sender_id: undefined, sender_name: 'Friend' }
    ], { thread_id: 'shared-thread', title: sentinel, thread_path: sentinel }),
    facebookEntry(archived, [facebookMessage(5)]),
    facebookEntry('inbox/group', [facebookMessage(6)], { thread_type: 'RegularGroup' }),
    ...contextual.map((thread, index) => facebookEntry(thread, [facebookMessage(index + 10)], { thread_id: 'shared-thread' }))
  ], { ...facebookProfile, threads: [inbox, archived, 'inbox/group', ...contextual].map(facebookReview) });
  const facebook = await importNativeMeta(request);
  assert.equal(facebook.profileStatus, 'candidate');
  assert.equal(facebook.coverage, 'unknown');
  assert.deepEqual(await importNativeMeta(request), { ...facebook, replay: true });
  assert.deepEqual(sql(`SELECT profile,account_id,adapter FROM imports ORDER BY profile`), [
    { profile: facebookProfile.profile, account_id: 'm', adapter: 'messenger' },
    { profile: 'messenger-secure-storage-v1', account_id: 'm', adapter: 'messenger' }
  ]);
  assert.deepEqual(sql(`SELECT json_extract(provenance_ref,'$[3]') AS folder,classification,direction,time_precision
    FROM observations WHERE import_id='${facebook.id}' ORDER BY native_event_key`), [
    { folder: 'message_requests', classification: 'unknown', direction: 'unknown', time_precision: 'instant' },
    { folder: 'filtered_threads', classification: 'unknown', direction: 'unknown', time_precision: 'instant' },
    { folder: 'e2ee_cutover', classification: 'unknown', direction: 'unknown', time_precision: 'instant' },
    { folder: 'inbox', classification: 'direct', direction: 'incoming', time_precision: 'instant' },
    { folder: 'inbox', classification: 'unknown', direction: 'unknown', time_precision: 'unknown' },
    { folder: 'inbox', classification: 'unknown', direction: 'unknown', time_precision: 'instant' },
    { folder: 'archived_threads', classification: 'direct', direction: 'incoming', time_precision: 'instant' },
    { folder: 'inbox', classification: 'group', direction: 'unknown', time_precision: 'instant' }
  ]);
  const summary = persistNativeMetaLineages(location, window);
  assert.deepEqual(summary.lineages.map(row => [row.platform, row.importId, row.count, row.certainty]),
    [['messenger', facebook.id, 2, 'at_least']]);
  assert.deepEqual(summary.exclusions[0]?.imports, [{ importId: secureImport.id, reason: 'unresolved_overlap' }]);
  assert.equal(sql(`SELECT id FROM source_identities WHERE native_key='peer'`).length, 2);
  const saved = ['imports', 'threads', 'observations', 'events', 'source_identities', 'thread_memberships',
    'identity_bindings', 'summary_generations'].flatMap(table => sql(`SELECT * FROM ${table}`));
  assert.doesNotMatch(JSON.stringify(saved), new RegExp(sentinel));
});

test('Facebook name-only roster slots are import-local and collisions cannot create bindings', async t => {
  const { location, save, sql } = fixture(t);
  writeInteractionStore(location, tx => tx.prepare(`UPDATE people SET name='Friend' WHERE id='friend'`).run());
  const thread = 'inbox/collision';
  const participants = [{ name: 'Owner' }, { name: 'Friend' }];
  const message = { timestamp_ms: time(2), sender_name: 'Friend' };
  const saveNames = (roster: typeof participants, index: number) =>
    save([facebookEntry(thread, [message], { participants: roster, ignored: index })], facebookProfile);
  const colliding = saveNames([...participants, { name: 'FRIEND' }], 0);
  assert.deepEqual((await previewNativeMetaIdentityProposals(colliding)).proposals, []);
  const collision = await importNativeMeta({ ...colliding, threads: [{ ...reviewed, thread }] });
  assert.equal(sql(`SELECT id FROM source_identities WHERE import_id='${collision.id}' AND reviewed_slot='peer'`).length, 0);
  for (const index of [1, 2]) {
    const request = saveNames(participants, index);
    assert.equal((await previewNativeMetaIdentityProposals(request)).proposals[0]?.personId, 'friend');
    await importNativeMeta({ ...request, threads: [{ ...reviewed, thread }] });
  }
  await importNativeMeta({ ...saveNames(participants, 3), threads: [facebookReview(thread)] });
  assert.equal(sql(`SELECT id FROM source_identities WHERE reviewed_slot='peer' AND import_id IS NOT NULL`).length, 2);
  assert.equal(sql(`SELECT id FROM source_identities WHERE native_key='peer'`).length, 0);
  assert.deepEqual(persistNativeMetaLineages(location, window).lineages, []);
});

test('identical Facebook cutover copies preserve reviewed inbox evidence but conflicting copies do not', async t => {
  const { location, save, sql } = fixture(t);
  const inbox = 'inbox/fixture', meta = { thread_id: 'shared-thread' };
  const intact = facebookMessage(2), conflicting = facebookMessage(3);
  await importNativeMeta(save([
    facebookEntry('e2ee_cutover/fixture', [intact, { ...conflicting, timestamp_ms: time(4) }], meta),
    facebookEntry(inbox, [intact, conflicting], meta)
  ], { ...facebookProfile, threads: [facebookReview(inbox)] }));
  assert.deepEqual(sql(`SELECT event_type,classification,direction,occurred_at FROM events ORDER BY event_type`), [
    { event_type: 'message', classification: 'direct', direction: 'incoming', occurred_at: new Date(time(2)).toISOString() },
    { event_type: 'unresolved-revision', classification: 'unknown', direction: 'unknown', occurred_at: null }
  ]);
  assert.equal(sql(`SELECT id FROM observations WHERE direction='unknown' AND record_type='message'`).length, 2);
  assert.equal(sql(`SELECT event_id FROM event_evidence`).length, 4);
  assert.equal(persistNativeMetaLineages(location, window).lineages[0]?.count, 1);
});

test('Facebook archive layout, root shape and shard errors fail atomically with redacted codes', async t => {
  const { save, sql } = fixture(t);
  const valid = facebookEntry('inbox/fixture', [facebookMessage(2)]);
  const second = facebookEntry('inbox/fixture', [facebookMessage(3)], {}, 2);
  const sentinel = 'DO-NOT-ECHO-FACEBOOK';
  await assert.rejects(importNativeMeta(save([{ ...valid, name: 'messages/inbox/fixture/message_1.json' }], facebookProfile)),
    { code: 'native_meta_unsupported_layout' });
  for (const [entry, code] of [
    [{ ...second, name: second.name.replace('/inbox/', `/${sentinel}/`) }, 'native_meta_unsupported_layout'],
    [{ ...second, data: JSON.stringify({ content: sentinel }) }, 'native_meta_unsupported_shape'],
    [{ ...second, data: sentinel }, 'native_meta_invalid_json'],
    [{ ...valid, name: valid.name.replace('/fixture/', '/Fixture/') }, 'native_meta_duplicate_entry']
  ] as const) {
    await assert.rejects(importNativeMeta(save([valid, entry], facebookProfile)), (error: Error & { code?: string }) => {
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /DO-NOT-ECHO-FACEBOOK|fixture/i);
      return true;
    });
    assert.deepEqual(sql('SELECT id FROM imports'), []);
    assert.deepEqual(sql('SELECT id FROM observations'), []);
  }
});

test('unproven direct markers, historical reviews and self bindings cannot produce direct evidence', async t => {
  const { location, save, sql } = fixture(t);
  for (const [index, extra] of [{ threadType: undefined }, {}, {}, {}].entries()) {
    const missingRange = index === 1;
    const members = index === 2 ? [{ ...reviewed.members[0], selfAccountId: 'm2' }, reviewed.members[1]]
      : index === 3 ? [reviewed.members[0], { ...reviewed.members[1], name: 'Owner' }] : reviewed.members;
    await importNativeMeta(save([{ name: 'Fixture_1.json', data: secure([sent(2)], { ...extra, ignored: index }) }], {
      threads: [{ ...reviewed, members: members.map(({ personId: _person, ...member }) => member),
        historicalRecipients: missingRange ? undefined : reviewed.historicalRecipients }]
    }));
  }
  assert.equal(sql(`SELECT id FROM events WHERE classification='unknown' AND direction='unknown'`).length, 4);
  await importNativeMeta(save([
    { name: 'Fixture_1.json', data: secure([sent(2)], { threadId: 'native-one' }) },
    { name: 'Fixture_2.json', data: secure([sent(3)], { threadId: 'native-two' }) }
  ], { threads: [reviewed] }));
  assert.equal(sql(`SELECT id FROM events WHERE classification='unknown' AND direction='unknown'`).length, 6);
  assert.deepEqual(persistNativeMetaLineages(location, window).lineages, []);
});

test('reviewed native IDs bridge name-only Messenger rosters and explicit message endpoints', async t => {
  const { location, save, sql } = fixture(t);
  await importNativeMeta(save([{ name: 'Fixture_1.json', data: secure([
    { ...sent(2, 'Owner'), senderId: 'native-owner', recipientIds: ['native-peer'] },
    { ...sent(3, null), senderId: 'native-peer', recipientIds: ['native-owner'] },
    { ...sent(4, 'Friend'), senderId: 'native-owner', recipientIds: ['native-peer'] }
  ]) }], { threads: [{ ...reviewed, members: [
    { ...reviewed.members[0], nativeId: 'native-owner' },
    { ...reviewed.members[1], nativeId: 'native-peer' }
  ] }] }));
  assert.deepEqual(sql(`SELECT direction FROM observations ORDER BY record_key`),
    [{ direction: 'outgoing' }, { direction: 'incoming' }, { direction: 'unknown' }]);
  assert.equal(persistNativeMetaLineages(location, window).lineages[0]?.count, 2);
});

test('candidate GroupMe exports reuse reviewed native gating; groups and unreviewed DMs never become direct', async t => {
  const { location, save, sql } = fixture(t);
  const sentinel = 'DO-NOT-KEEP-GROUPME-BODY';
  const seconds = (day: number) => time(day) / 1000;
  const say = (id: string, day: number, sender: string, extra: Record<string, unknown> = {}) => ({ id, created_at: seconds(day),
    sender_type: 'user', sender_id: sender, user_id: sender, text: sentinel, name: sentinel, avatar_url: sentinel,
    attachments: [{ type: 'image', url: sentinel }], favorited_by: ['100'], ...extra });
  const request = save([
    { name: '2001/conversation.json', data: JSON.stringify({ id: '2001', name: sentinel, share_url: sentinel,
      members: [{ user_id: '100', nickname: sentinel }, { user_id: '200', nickname: sentinel }, { user_id: '300' }] }) },
    { name: '2001/message.json', data: JSON.stringify([say('1', 2, '200', { group_id: '2001' }),
      { id: '2', created_at: seconds(3), sender_type: 'system', system: true, sender_id: 'system', text: sentinel,
        event: { type: 'membership.announce.added', data: { added_users: [{ id: 400, nickname: sentinel }] } } }]) },
    { name: '2001/likes/mine.json', data: JSON.stringify([sentinel]) },
    { name: '2001/gallery/manifest.json', data: JSON.stringify([{ ip_address: sentinel }]) },
    { name: '200_100/conversation.json', data: JSON.stringify({ unverified: sentinel }) },
    { name: '200_100/message.json', data: JSON.stringify([say('3', 4, '200', { recipient_id: '100' }),
      say('4', 5, '100', { recipient_id: '200', conversation_id: '100+200' }), say('5', 6, '200')]) },
    { name: '100_300/message.json', data: JSON.stringify([say('6', 7, '300', { recipient_id: '100' })]) },
    { name: 'profile/profile.json', data: JSON.stringify({ id: '100', email: sentinel, phone_number: sentinel }) },
    { name: '2002/conversation.json', data: JSON.stringify({ id: '2002', muted_until: 999999999999,
      members: [{ user_id: '100', muted: true }, { user_id: '200' }] }) },
    { name: '2002/message.json', data: JSON.stringify([say('7', 8, '200', { group_id: '2002' })]) }
  ], { accountId: 'g', profile: 'groupme-export-v1', threads: [{ thread: '200_100', reviewDigest: 'c'.repeat(64),
    historicalRecipients: reviewed.historicalRecipients, members: [
      { slot: 'mine', nativeId: '100', selfAccountId: 'g' }, { slot: 'peer', nativeId: '200', personId: 'friend' }] }] });
  for (const denied of [{ ...request, accountId: 'm' }, { ...request, profile: 'instagram-accounts-center-v1' as const, accountId: 'i' }]) {
    await assert.rejects(importNativeMeta(denied), { code: denied.accountId === 'm' ? 'native_meta_account_binding' : 'native_meta_unsupported_layout' });
  }
  await assert.rejects(importNativeMeta({ ...request, dataClass: 'private', get root(): string { return assert.fail('private input read'); } }),
    { code: 'private_v2_workflow_disabled' });
  await importNativeMeta(request);
  assert.deepEqual(sql(`SELECT native_event_key AS id,record_type,classification,direction FROM observations
    WHERE account_id='g' ORDER BY native_event_key`), [
    { id: '1', record_type: 'message', classification: 'group', direction: 'unknown' },
    { id: '2', record_type: 'unsupported', classification: 'group', direction: 'unknown' },
    { id: '3', record_type: 'message', classification: 'direct', direction: 'incoming' },
    { id: '4', record_type: 'message', classification: 'direct', direction: 'outgoing' },
    { id: '5', record_type: 'message', classification: 'unknown', direction: 'unknown' },
    { id: '6', record_type: 'message', classification: 'unknown', direction: 'unknown' }
  ]);
  assert.deepEqual(sql(`SELECT classification AS kind,COUNT(*) AS n FROM threads WHERE account_id='g'
    GROUP BY classification ORDER BY classification`), [{ kind: 'direct', n: 1 }, { kind: 'group', n: 1 }, { kind: 'unknown', n: 1 }]);
  assert.deepEqual(sql(`SELECT DISTINCT namespace FROM source_identities WHERE account_id='g'`), [{ namespace: 'groupme-native-v1' }]);
  assert.equal(sql(`SELECT DISTINCT o.sender_id FROM observations o WHERE o.native_event_key IN ('1','3')`).length, 1);
  const [receipt] = sql(`SELECT coverage_json FROM imports WHERE account_id='g'`) as { coverage_json: string }[];
  for (const code of ['other_json_unread', 'non_cadence_records', 'direction_unverified', 'muted_threads_excluded']) {
    assert.ok(JSON.parse(receipt.coverage_json).limitations.includes(code), code);
  }
  assert.deepEqual(persistNativeMetaLineages(location, window).lineages.map(row => [row.platform, row.personId, row.count]),
    [['groupme', 'friend', 2]]);
  const saved = ['imports', 'threads', 'source_identities', 'thread_memberships', 'observations', 'observation_recipients',
    'events', 'summary_generations'].flatMap(table => sql(`SELECT * FROM ${table}`));
  assert.doesNotMatch(JSON.stringify(saved), /DO-NOT-KEEP/);
});

test('identity proposals require unique names and never create bindings', async t => {
  const { location, save, sql } = fixture(t);
  writeInteractionStore(location, tx => {
    tx.prepare(`UPDATE people SET name='Friend' WHERE id='friend'`).run();
    tx.prepare(`INSERT INTO people(id,scope_id,name,is_self) VALUES
      ('amb-1','directory','Unknown',0),('amb-2','directory','unknown',0)`).run();
  });
  const request = save([{ name: 'Fixture_1.json', data: secure([sent(2)], {
    participants: ['Owner', 'FRIEND', 'Unknown']
  }) }]);
  const preview = await previewNativeMetaIdentityProposals(request);
  assert.equal(preview.archiveDigest, request.archiveDigest);
  assert.deepEqual(preview.proposals.map(({ memberIndex, personId }) => ({ memberIndex, personId })),
    [{ memberIndex: 1, personId: 'friend' }]);
  assert.equal(sql('SELECT id FROM imports').length, 0);
  await importNativeMeta(request);
  assert.equal(sql('SELECT id FROM identity_bindings').length, 0);
  assert.deepEqual(sql(`SELECT record_key,sender_id FROM observations
    WHERE record_type='unresolved-roster-member' ORDER BY record_key`), [
    { record_key: 'roster:0', sender_id: null }, { record_key: 'roster:1', sender_id: null },
    { record_key: 'roster:2', sender_id: null }
  ]);
  assert.equal(sql('SELECT id FROM events').length, 1);
});

test('private access, unsupported layouts, corrupt data and ZIP caps fail before any import is published', async t => {
  const { location, save, sql } = fixture(t);
  const valid = { name: 'Fixture_1.json', data: secure([sent(2)]) };
  const request = save([valid]);
  for (const dataClass of ['private', undefined]) {
    const denied = { ...request, dataClass, get root(): string { return assert.fail('denied input was accessed'); } };
    await assert.rejects(importNativeMeta(denied), { code: dataClass ? 'private_v2_workflow_disabled' : 'invalid_data_class' });
    await assert.rejects(previewNativeMetaIdentityProposals(denied),
      { code: dataClass ? 'private_v2_workflow_disabled' : 'invalid_data_class' });
    assert.throws(() => persistNativeMetaLineages(denied, window),
      { code: dataClass ? 'private_v2_workflow_disabled' : 'invalid_data_class' });
  }
  for (const authority of [undefined, { source: 'instagram', expiresAt: '2000-01-01T00:00:00.000Z' },
    { source: 'whatsapp', expiresAt: '2099-01-01T00:00:00.000Z' }]) {
    const privateIG = { ...request, dataClass: 'private', profile: 'instagram-accounts-center-v1' as const, authority,
      get archive(): string { return assert.fail('denied archive was accessed'); },
      get root(): string { return assert.fail('denied store was accessed'); } };
    await assert.rejects(importNativeMeta(privateIG), { code: 'private_v2_workflow_disabled' });
  }
  await assert.rejects(importNativeMeta({ ...request, accountId: 'i' }), { code: 'native_meta_account_binding' });
  await assert.rejects(importNativeMeta({ ...request, archiveDigest: 'b'.repeat(64) }), { code: 'native_meta_archive_digest' });
  await assert.rejects(importNativeMeta({ ...request, profile: 'instagram-accounts-center-v1', accountId: 'i' }),
    { code: 'native_meta_unsupported_layout' });
  for (const [entry, expected] of [
    [{ name: '../unselected.jpg' }, 'native_meta_invalid_archive'],
    [{ name: 'CON.jpg' }, 'native_meta_unsafe_entry'],
    [{ name: 'Media.data', mode: 0o120777 }, 'native_meta_unsafe_entry'],
    [{ name: 'fixture_1.json' }, 'native_meta_duplicate_entry'],
    [{ name: 'secret.jpg', deflate: true, flags: 0x801 }, 'native_meta_unsupported_entry'],
    [{ name: 'Fixture_2.json', data: 'DO-NOT-ECHO-CONTENT' }, 'native_meta_invalid_json'],
    [{ name: 'Fixture_2.json', data: Buffer.from([0xc3, 0x28]) }, 'native_meta_encoding'],
    [{ name: 'Fixture_2.json', data: '['.repeat(49) + ']'.repeat(49) }, 'native_meta_json_depth'],
    [{ name: 'Fixture_2.json', data: valid.data, crc: 0 }, 'native_meta_entry_integrity'],
    [{ name: 'Fixture_2.json', deflate: true, size: META_ZIP_LIMITS.json + 1 }, 'native_meta_json_limit']
  ] as const) {
    await assert.rejects(importNativeMeta(save([valid, entry])), (error: Error & { code?: string }) => {
      assert.equal(error.code, expected);
      assert.doesNotMatch(error.message, /DO-NOT-ECHO|Fixture|secret\.jpg/);
      return true;
    });
  }
  const expansion = Array.from({ length: 9 }, (_, i) =>
    ({ name: `media/${i}.jpg`, size: META_ZIP_LIMITS.entry, deflate: true }));
  await assert.rejects(importNativeMeta(save([valid, ...expansion])), { code: 'native_meta_expansion_limit' });
  const count = Array.from({ length: META_ZIP_LIMITS.entries + 1 }, () => ({ name: 'unused' }));
  await assert.rejects(importNativeMeta(save(count)), { code: 'native_meta_entry_count' });
  const oversized = save([valid]);
  fs.truncateSync(path.join(location.root, oversized.archive), META_ZIP_LIMITS.archive + 1);
  await assert.rejects(importNativeMeta(oversized), { code: 'native_meta_archive_limit' });
  assert.equal(sql('SELECT id FROM imports').length, 0);
  assert.equal(sql('SELECT id FROM observations').length, 0);
});
