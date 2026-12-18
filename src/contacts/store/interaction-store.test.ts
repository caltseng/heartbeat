import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import Database from 'better-sqlite3';
import { tempFolder } from '../dev/fixtures.ts';
import { handoff, period } from '../dev/demo.ts';
import { collect } from '../review/collect.ts';
import { review as reviewIdentities } from '../review/identity-review.ts';
import { expandCollection } from '../core/collection-store.ts';
import { hash } from '../core/lib.ts';
import type { IdentityReviewState, MappingView } from '../core/types.ts';
import { addScope, artifactPath, backupInteractionStore, checkInteractionStore, createInteractionStore,
  readInteractionStore, STORE_FILE, writeInteractionStore } from './interaction-store.ts';
import { publishInteractionImport, type ImportReceipt } from './import-store.ts';
import { exportLegacy, migrateLegacy, saveLegacyExport } from './legacy-migration.ts';
import { STORE_DDL, SCOPE_EXCLUSIONS, SCOPE_TABLES } from './schema.ts';

const retention = { retentionBasis: 'Synthetic fixture', expiresAt: '2099-01-01T00:00:00.000Z' };
const location = (t: TestContext) => ({ dataClass: 'synthetic', root: tempFolder(t, 'heartbeat-sqlite-'), ...retention });
const getGeneration = (at: ReturnType<typeof location>) => readInteractionStore(at, tx => tx.metadata.generation);
const original = (digest: string) => `heartbeat-original-${digest}.json`;
function pin(root: string, bytes: Buffer | string) {
  const digest = hash(bytes);
  const relativePath = original(digest);
  fs.writeFileSync(path.join(root, relativePath), bytes, { flag: 'wx' });
  return { relativePath, digest };
}

test('all private v2 entry points deny before resolving the root; existing data is not reclassified', t => {
  const at = location(t);
  const denied = { ...retention, dataClass: 'private', get root(): string { throw new Error('root was accessed'); }, sources: [] } as const;
  const unreachable = (): never => { throw new Error('opened a denied store'); };
  for (const action of [
    () => createInteractionStore(denied), () => readInteractionStore(denied, unreachable),
    () => writeInteractionStore(denied, unreachable), () => checkInteractionStore(denied),
    () => artifactPath(denied, 'collection.json'), () => backupInteractionStore(denied, { ...retention, id: 'deny' }),
    () => migrateLegacy(denied), () => exportLegacy(denied, 'a'.repeat(64)),
    () => saveLegacyExport(denied, { ...retention, inputDigest: 'a'.repeat(64), id: 'deny' }),
    () => publishInteractionImport(denied, importReceipt(), unreachable)
  ]) assert.throws(action, { code: 'private_v2_workflow_disabled' });
  assert.throws(() => readInteractionStore({ ...at, dataClass: undefined }, unreachable), { code: 'invalid_data_class' });
  assert.deepEqual(fs.readdirSync(at.root), []);
  const db = new Database(path.join(at.root, STORE_FILE));
  db.exec(STORE_DDL);
  db.exec(`INSERT INTO store_metadata VALUES(1,1,'private',0,1)`);
  db.close();
  assert.throws(() => readInteractionStore(at, () => assert.fail('opened a mismatched class')), { code: 'private_v2_workflow_disabled' });
  assert.throws(() => writeInteractionStore(at, () => assert.fail('opened a mismatched class')), { code: 'private_v2_workflow_disabled' });
});

test('synthetic legacy collection, Sheet mapping, aliases and decisions survive with their original pins', t => {
  const at = location(t);
  createInteractionStore(at);
  const mail = handoff('email', 'email');
  mail.pages[0].threadCoverage = [{ threadId: 'thread-1', ...mail.coverage }];
  fs.writeFileSync(path.join(at.root, 'mail.json'), JSON.stringify(mail));
  const collected = collect({ dataClass: 'synthetic', schemaVersion: 1, output: 'legacy', period,
    sources: [{ source: 'email', account: mail.account, connector: mail.connector, mode: 'metadata-import', input: 'mail.json' }] }, at.root);
  assert.equal(collected.exitCode, 0);
  const collectionBytes = fs.readFileSync(collected.file);
  const collectionPin = pin(at.root, collectionBytes);
  const collectionDigest = collectionPin.digest;
  const collection = JSON.parse(collectionBytes.toString('utf8'));
  const legacyReview = reviewIdentities({ schemaVersion: 1, dataClass: 'synthetic', collection: collected.file,
    output: 'review', expectedRevision: 0, collectionDigest, reason: 'Synthetic review', operations: [] }, at.root);
  const reviewBytes = fs.readFileSync(legacyReview.file);
  const actualReviewPin = pin(at.root, reviewBytes);
  const personKey = JSON.stringify(['email', mail.account, 'identity', mail.pages[0].identities[1].id]);
  const view: MappingView = {
    people: { 'person-a': { mergedInto: null }, 'person-old': { mergedInto: 'person-a' } },
    households: { 'household-a': { label: 'Synthetic household', people: ['person-a'] } },
    assignments: { [personKey]: 'person-a' },
    directory: { source: 'google-sheets', spreadsheetId: 'fixture-sheet', inputDigest: 'd'.repeat(64),
      profiles: { 'person-a': { displayName: 'Synthetic contact', isSelf: false,
        addresses: [{ type: 'email', value: 'Person@EXAMPLE.INVALID' }, { type: 'phone', value: '+1 (202) 555-0101' }],
        friendshipTags: ['A, B', 'C; D'] } }, monthRhythms: { 'household-a': 2 } }
  };
  const review: IdentityReviewState = {
    schemaVersion: 1, dataClass: 'synthetic', revision: 1, collectionDigest, identityDigests: { [personKey]: 'e'.repeat(64) },
    inactiveIdentityKeys: [], view,
    history: [{ revision: 1, collectionDigest, before: { people: {}, households: {}, assignments: {} },
      after: view, reason: 'Reviewed fixture', operations: [{ type: 'assign', identityKey: personKey, personId: 'person-a' }] }]
  };
  const write = (value: unknown) => pin(at.root, `\uFEFF${JSON.stringify(value, null, 2)}\r\n`);
  const mapping = { schemaVersion: 1, dataClass: 'synthetic', collectionDigest, revision: 1, view };
  const draftScope = JSON.stringify(['fixture-sheet', 'Legacy Friends', 'person-a']);
  const decisions = { schemaVersion: 1, dataClass: 'synthetic', entries: {
    'heartbeat.reachOut.v1:synthetic:orphan': '{"kind":"snoozed","on":"2026-01-31","until":"2026-02-28"}',
    [`heartbeat.friendshipTagDraft.v1:${draftScope}`]: '{"base":[],"tags":["A, B"]}',
    [`heartbeat.friendshipTagSkip.v1:${draftScope}`]: '1',
    'heartbeat.chartEdits.v1': '{"hide":["test-hash"],"show":[],"combine":[]}'
  } };
  const reviewPin = write(review);
  const mappingPin = write(mapping);
  const decisionPin = write(decisions);
  const expandedCollection = expandCollection(collection);
  const expandedPin = write(expandedCollection);
  const reviewDigest = reviewPin.digest;
  assert.throws(() => migrateLegacy({ ...at, sources: [{ kind: 'identity-review', ...reviewPin }] }),
    { code: 'legacy_binding_input_missing' });
  assert.throws(() => migrateLegacy({ ...at, sources: [
    { kind: 'collection', relativePath: 'legacy/collection.json', digest: collectionDigest }
  ] }), { code: 'legacy_original_not_pinned' });
  const badHistory = write({ ...collection, history: [{ sources: [], unsupported: { body: 'Synthetic sentinel' } }] });
  assert.throws(() => migrateLegacy({ ...at, sources: [{ kind: 'collection', ...badHistory }] }), { code: 'invalid_input' });
  const unsupported = { body: 'Synthetic sentinel' };
  for (const payload of [
    { identityKeys: [personKey, 'another-key'], reference: unsupported },
    { identityKeys: [personKey, unsupported], reference: 'Synthetic provider reference' }
  ]) {
    const badReview = write({ ...review, history: [{ ...review.history[0],
      operations: [{ type: 'merge', into: 'person-a', people: ['person-a', 'person-old'],
        evidence: [{ kind: 'provider', ...payload }] }] }] });
    assert.throws(() => migrateLegacy({ ...at, sources: [
      { kind: 'collection', ...collectionPin }, { kind: 'identity-review', ...badReview }
    ] }), { code: 'invalid_legacy_store' });
  }
  for (const original of [false, true]) {
    const malformed = structuredClone(collection);
    const revision = malformed.records[personKey].revisions[0];
    if (original) revision.provenance[0].sourceRecord.displayName = unsupported;
    else revision.record.displayName = unsupported;
    const malformedPin = write(malformed);
    assert.throws(() => migrateLegacy({ ...at, sources: [{ kind: 'collection', ...malformedPin }] }),
      { code: 'invalid_legacy_store' });
  }
  assert.equal(getGeneration(at), 0);
  const request = { ...at, projectMappingDigest: reviewDigest, sources: [
    { kind: 'collection', ...collectionPin },
    { kind: 'collection', ...expandedPin },
    { kind: 'identity-review', ...reviewPin },
    { kind: 'identity-review', ...actualReviewPin },
    { kind: 'mapping-view', ...mappingPin },
    { kind: 'decisions', ...decisionPin }
  ] } as const;
  assert.deepEqual(migrateLegacy(request), request.sources.map(source => source.digest));
  const generation = getGeneration(at);
  migrateLegacy(request);
  assert.equal(getGeneration(at), generation);
  for (const [digest, expected] of [[collectionDigest, collection], [expandedPin.digest, expandedCollection],
    [reviewDigest, review], [actualReviewPin.digest, JSON.parse(reviewBytes.toString('utf8'))],
    [mappingPin.digest, mapping], [decisionPin.digest, decisions]] as const) {
    assert.deepEqual(exportLegacy(at, digest), expected);
  }
  assert.deepEqual(fs.readFileSync(collected.file), collectionBytes);
  fs.writeFileSync(collected.file, '{}');
  assert.deepEqual(fs.readFileSync(path.join(at.root, collectionPin.relativePath)), collectionBytes);
  readInteractionStore(at, tx => {
    assert.deepEqual(tx.prepare('SELECT alias_id,person_id FROM person_aliases').get(), { alias_id: 'person-old', person_id: 'person-a' });
    assert.deepEqual(tx.prepare('SELECT id,household_id FROM people').get(), { id: 'person-a', household_id: 'household-a' });
    assert.deepEqual(tx.prepare(`SELECT normalized_key,is_primary FROM contact_methods ORDER BY kind`).all(),
      [{ normalized_key: 'Person@example.invalid', is_primary: 0 }, { normalized_key: '+12025550101', is_primary: 0 }]);
    assert.deepEqual(tx.prepare(`SELECT person_id,review_ref FROM identity_bindings`).get(), { person_id: 'person-a', review_ref: reviewDigest });
    assert.deepEqual(tx.prepare('SELECT target_kind,effective_at,effective_on,timezone_basis FROM outreach_decisions').get(),
      { target_kind: 'orphan', effective_at: null, effective_on: '2026-01-31', timezone_basis: 'legacy/unknown' });
    assert.deepEqual(tx.prepare(`SELECT namespace,disposition FROM graph_preferences`).get(),
      { namespace: 'legacy-global/unknown', disposition: 'unresolved' });
    assert.deepEqual(tx.prepare('SELECT support_id FROM privacy_scope_support WHERE scope_id=?').all(`legacy-${reviewDigest}`),
      [{ support_id: `legacy-${collectionDigest}` }]);
    assert.equal(tx.prepare('SELECT support_id FROM privacy_scope_support WHERE scope_id=?')
      .get(`legacy-directory-${reviewDigest}`), undefined);
  });
  saveLegacyExport(at, { ...retention, id: 'portable', inputDigest: collectionDigest });
  const compatible = fs.readFileSync(path.join(at.root, 'heartbeat-export-portable.json'));
  assert.deepEqual(JSON.parse(compatible.toString('utf8')), collection);
  assert.notEqual(hash(compatible), collectionDigest);
  assert.equal((exportLegacy(at, reviewDigest) as IdentityReviewState).collectionDigest, collectionDigest);
  checkInteractionStore(at);
});

test('standalone mappings retain tombstoned, colliding and missing identities as inactive assignments', t => {
  const at = location(t);
  createInteractionStore(at);
  const input = handoff('google-contacts', null);
  const { identities } = input.pages[0];
  const tombstone = identities[1];
  const conflict = { ...tombstone, id: 'conflict' };
  const missing = { ...tombstone, id: 'missing-after-replay' };
  identities.push(conflict, missing);
  function collectPin(output: string, exitCode: number) {
    fs.writeFileSync(path.join(at.root, 'contacts.json'), JSON.stringify(input));
    const result = collect({ dataClass: 'synthetic', schemaVersion: 1, output, period,
      sources: [{ source: input.source, account: input.account, connector: input.connector,
        mode: 'metadata-import', input: 'contacts.json' }] }, at.root);
    assert.equal(result.exitCode, exitCode);
    return { kind: 'collection', ...pin(at.root, fs.readFileSync(result.file)) } as const;
  }
  const earlier = collectPin('earlier', 0);
  identities.pop();
  identities.push({ ...tombstone, deleted: true, revision: { id: 'deleted', supersedes: '$initial' } },
    { ...conflict, displayName: 'Synthetic branch A', revision: { id: 'branch-a', supersedes: '$initial' } },
    { ...conflict, displayName: 'Synthetic branch B', revision: { id: 'branch-b', supersedes: '$initial' } });
  const current = collectPin('current', 2);
  const view: MappingView = {
    people: { 'person-a': { mergedInto: null } }, households: {},
    assignments: Object.fromEntries([tombstone, conflict, missing].map(({ id }) =>
      [JSON.stringify([input.source, input.account, 'identity', id]), 'person-a']))
  };
  const mapping = { schemaVersion: 1, dataClass: 'synthetic', collectionDigest: current.digest, revision: 1, view };
  const pinned = { kind: 'mapping-view', ...pin(at.root, JSON.stringify(mapping)) } as const;
  migrateLegacy({ ...at, sources: [earlier, current, pinned] });
  assert.deepEqual(exportLegacy(at, pinned.digest), mapping);
  readInteractionStore(at, tx => {
    assert.deepEqual(tx.prepare('SELECT id FROM people').all(), [{ id: 'person-a' }]);
    assert.deepEqual(tx.prepare('SELECT id FROM identity_bindings').all(), []);
  });
});

test('malformed staged input and wrong digests preserve the last committed generation', t => {
  const at = location(t);
  createInteractionStore(at);
  const bytes = JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    entries: { 'heartbeat.reachOut.v1:synthetic:orphan': '{"kind":"snoozed","on":"2026-01-31","until":"2026-02-28"}',
      'heartbeat.friendshipTagSkip.v1:bad': '1' } });
  const source = { kind: 'decisions', ...pin(at.root, bytes) } as const;
  assert.throws(() => migrateLegacy({ ...at, sources: [{ ...source, digest: '0'.repeat(64) }] }), { code: 'legacy_digest_mismatch' });
  assert.throws(() => migrateLegacy({ ...at, sources: [source] }), { code: 'invalid_legacy_decision' });
  assert.equal(getGeneration(at), 0);
  readInteractionStore(at, tx => {
    assert.equal(tx.prepare('SELECT 1 FROM legacy_inputs').get(), undefined);
    assert.equal(tx.prepare('SELECT 1 FROM outreach_decisions').get(), undefined);
  });
  assert.equal(fs.readFileSync(path.join(at.root, source.relativePath), 'utf8'), bytes);
});

function importReceipt(change: Partial<ImportReceipt> = {}): ImportReceipt {
  return { ...retention, id: 'import-a', scopeId: 'scope-a', accountId: 'account-a',
    adapter: 'fixture', adapterVersion: '1', profile: 'fixture', archiveDigest: 'a'.repeat(64),
    status: 'complete', counts: { observations: 1 }, errors: [],
    coverage: { status: 'unknown', start: null, end: null, limitations: [] }, ...change };
}

test('imports are atomic and idempotent while distinct imports provide independent evidence', t => {
  const at = location(t);
  createInteractionStore(at);
  writeInteractionStore(at, tx => {
    addScope(tx, 'source-account', 'account');
    tx.prepare(`INSERT INTO source_accounts VALUES('account-a','source-account','messenger','synthetic')`).run();
  });
  const stage = (receipt: ImportReceipt) => publishInteractionImport(at, receipt, tx => {
    tx.prepare(`INSERT INTO observations(id,scope_id,account_id,import_id,shard_key,record_key,revision_key,record_type,
      provenance_ref,classification,direction,time_precision) VALUES(?,?,?,?,'shard','key','1','message','ref','unknown','unknown','unknown')`)
      .run(receipt.id, receipt.scopeId, receipt.accountId, receipt.id);
    tx.prepare(`INSERT INTO events(id,account_id,event_type,stable_event_key,classification,direction,time_precision)
      VALUES('event',?,'message','reviewed-native-key','unknown','unknown','unknown') ON CONFLICT(id) DO NOTHING`).run(receipt.accountId);
    tx.prepare(`INSERT INTO event_evidence VALUES('event',?,?,?)`).run(receipt.id, receipt.accountId, receipt.scopeId);
  });
  const first = stage(importReceipt());
  const replay = publishInteractionImport(at, importReceipt({ id: 'same-bytes' }), () => assert.fail('replayed staging'));
  assert.deepEqual(replay, { ...first, replay: true });
  assert.equal(getGeneration(at), first.generation);
  assert.throws(() => stage(importReceipt({ id: 'reused-scope', archiveDigest: 'd'.repeat(64) })),
    { code: 'store_sqlite_constraint' });
  assert.equal(getGeneration(at), first.generation);
  const second = stage(importReceipt({ id: 'import-b', scopeId: 'scope-b', archiveDigest: 'b'.repeat(64) }));
  assert.throws(() => publishInteractionImport(at, importReceipt({ id: 'bad', scopeId: 'bad', archiveDigest: 'c'.repeat(64) }),
    tx => { tx.prepare(`INSERT INTO event_evidence VALUES('event','missing','account-a','bad')`).run(); }),
  { code: 'store_sqlite_constraint' });
  assert.equal(getGeneration(at), second.generation);
  writeInteractionStore(at, tx => {
    tx.prepare(`DELETE FROM event_evidence WHERE scope_id='scope-a'`).run();
    tx.prepare(`DELETE FROM observations WHERE scope_id='scope-a'`).run();
  });
  assert.throws(() => writeInteractionStore(at, tx => { tx.prepare('DELETE FROM event_evidence').run(); }),
    { code: 'store_event_without_evidence' });
  readInteractionStore(at, tx => {
    assert.deepEqual(tx.prepare(`SELECT event_id, scope_id FROM event_evidence`).all(), [{ event_id: 'event', scope_id: 'scope-b' }]);
    assert.deepEqual(tx.prepare(`SELECT id FROM imports ORDER BY id`).all(), [{ id: 'import-a' }, { id: 'import-b' }]);
  });
});

test('a concurrent writer and disk-full failure leave a readable generation; backup preserves its own generation', t => {
  const at = location(t);
  createInteractionStore(at);
  writeInteractionStore(at, tx => { addScope(tx, 'directory', 'directory'); });
  writeInteractionStore(at, tx => {
    addScope(tx, 'uncommitted', 'directory');
    readInteractionStore(at, reader => assert.equal(reader.prepare(`SELECT 1 FROM privacy_scopes WHERE id='uncommitted'`).get(), undefined));
    assert.throws(() => writeInteractionStore(at, () => assert.fail('a second writer acquired the store')),
      { code: 'store_sqlite_busy' });
  });
  const generation = getGeneration(at);
  assert.throws(() => writeInteractionStore(at, tx => {
    const pages = tx.prepare<[], { page_count: number }>('PRAGMA page_count').get();
    tx.prepare(`PRAGMA max_page_count=${pages.page_count}`).get();
    tx.prepare(`INSERT INTO privacy_scopes VALUES(hex(zeroblob(1048576)),'directory')`).run();
  }), { code: 'store_sqlite_full' });
  assert.equal(getGeneration(at), generation);
  backupInteractionStore(at, { ...retention, id: 'previous' });
  const backupPath = path.join(at.root, 'heartbeat-backup-previous.sqlite3');
  const backup = new Database(backupPath, { readonly: true });
  try {
    assert.equal(backup.pragma('integrity_check', { simple: true }), 'ok');
    assert.deepEqual(backup.prepare('SELECT generation FROM store_metadata').get(), { generation: generation + 1 });
    assert.equal(backup.prepare(`SELECT id FROM privacy_scopes WHERE id='later'`).get(), undefined);
  } finally { backup.close(); }
  writeInteractionStore(at, tx => { addScope(tx, 'later', 'decision'); });
  readInteractionStore(at, tx => {
    assert.deepEqual(tx.prepare(`SELECT disposition,generation FROM private_artifacts WHERE relative_path='heartbeat-backup-previous.sqlite3'`).get(),
      { disposition: 'retained', generation: generation + 1 });
  });
  const restored = location(t);
  fs.copyFileSync(backupPath, path.join(restored.root, STORE_FILE));
  checkInteractionStore(restored);
  assert.equal(getGeneration(restored), generation + 1);
  writeInteractionStore(restored, tx => { addScope(tx, 'resumed', 'directory'); });
  assert.equal(getGeneration(restored), generation + 2);
  checkInteractionStore(at);
});

test('scope coverage is exhaustive and every row scope references the purge root table', t => {
  const at = location(t);
  createInteractionStore(at);
  readInteractionStore(at, tx => {
    const tables = tx.prepare<[], { name: string }>(`SELECT name FROM sqlite_schema WHERE type='table'`).all().map(row => row.name);
    assert.deepEqual(tables.sort(), [...SCOPE_TABLES, ...Object.keys(SCOPE_EXCLUSIONS)].sort());
    for (const table of SCOPE_TABLES) {
      const fk = tx.prepare<[], { from: string; table: string }>(`PRAGMA foreign_key_list(${table})`).all();
      assert.ok(fk.some(row => row.from === 'scope_id' && row.table === 'privacy_scopes'), table);
    }
  });
});
