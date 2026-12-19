import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import Database from 'better-sqlite3';
import { hash } from '../core/lib.ts';
import { tempFolder } from '../dev/fixtures.ts';
import {
  addScope, backupInteractionStore, checkInteractionStore, createInteractionStore, importerRetention,
  inspectStoreRetention, readInteractionStore, registerArtifact, STORE_FILE, STORE_SIDECARS,
  writeInteractionStore, type StoreTransaction
} from './interaction-store.ts';
import { legacyIdentityId } from './legacy-collection.ts';
import { runMaintenanceCommand } from './maintenance-cli.ts';
import { verifyPrivateReadiness } from './private-readiness.ts';
import { purgeStoreScope } from './scope-purge.ts';

const retention = { retentionBasis: 'Synthetic fixture', expiresAt: '2099-01-01T00:00:00.000Z' };
const cutoff = '2025-02-28T12:30:00.000Z';

function copiedRows(tx: StoreTransaction, id: string, scope: string) {
  const put = (sql: string, ...args: string[]) => tx.prepare(sql).run(...args);
  put(`INSERT INTO directory_snapshots(id,scope_id,workbook_id,contract_version,source_digest,observed_at,applied_generation)
    VALUES(?,?,?,2,'digest','known',1)`, id, scope, id);
  put('INSERT INTO households(id,scope_id,snapshot_id,label) VALUES(?,?,?,?)', id, scope, id, id);
  put('INSERT INTO people(id,scope_id,snapshot_id,household_id) VALUES(?,?,?,?)', id, scope, id, id);
  put(`INSERT INTO contact_methods(id,scope_id,snapshot_id,person_id,kind,raw_value,is_primary)
    VALUES(?,?,?,?,'email','fixture@example.invalid',1)`, id, scope, id, id);
  put('INSERT INTO tag_catalogue(id,scope_id,snapshot_id,label,normalized_key) VALUES(?,?,?,?,?)', id, scope, id, id, id);
  put('INSERT INTO person_tags VALUES(?,0,?,?,?,?)', id, scope, id, id, id);
  put(`INSERT INTO legacy_inputs VALUES(?,?,'collection','{}',1,'digest')`, id, scope);
  put(`INSERT INTO legacy_records VALUES(?,'fixture',?,'{}')`, id, scope);
  put(`INSERT INTO legacy_reconciliation VALUES(?,'fixture',?,'{}')`, id, scope);
  put(`INSERT INTO mapping_revisions(id,scope_id,revision,input_digest,view_json) VALUES(?,?,1,?,'{}')`, id, scope, id);
  put(`INSERT INTO identity_review_history(mapping_id,revision,scope_id,entry_json) VALUES(?,1,?,'{}')`, id, scope);
  put('INSERT INTO person_aliases VALUES(?,?,?,?)', `${id}-alias`, scope, id, id);
  put(`INSERT INTO outreach_decisions(operation_id,scope_id,target_kind,target_id,action,timezone_basis)
    VALUES(?,?,'person',?,'snooze','fixture')`, id, scope, id);
  put('INSERT INTO decision_members VALUES(?,?,?)', id, id, scope);
  put(`INSERT INTO legacy_target_crosswalk(legacy_namespace,legacy_key,scope_id,disposition)
    VALUES(?,'fixture',?,'unmatched')`, id, scope);
  put(`INSERT INTO curated_edit_proposals(id,scope_id,person_id,field,proposed_json,status)
    VALUES(?,?,?,'tag','{}','pending')`, id, scope, id);
  put(`INSERT INTO tag_draft_skips(legacy_namespace,legacy_key,scope_id,workbook_id,tab_id,legacy_person_id)
    VALUES(?,'fixture',?,'fixture','fixture',?)`, id, scope, id);
  put(`INSERT INTO graph_preferences(id,scope_id,namespace,preference_json,disposition)
    VALUES(?,?,'fixture','{}','reviewed')`, id, scope);
}

function fixture(t: TestContext) {
  const location = { dataClass: 'synthetic', root: tempFolder(t, 'heartbeat-purge-'), ...retention };
  createInteractionStore(location);
  for (const file of ['original.json', 'dashboard.html', 'export.json', 'recovery.json', 'kept.json', 'unregistered.json']) {
    fs.writeFileSync(path.join(location.root, file), file);
  }
  writeInteractionStore(location, tx => {
    const put = (sql: string, ...args: string[]) => tx.prepare(sql).run(...args);
    for (const account of ['main', 'other']) {
      addScope(tx, `account-${account}`, 'account');
      put(`INSERT INTO source_accounts(id,scope_id,platform,account_ref) VALUES(?,?,'fixture',?)`, account, `account-${account}`, account);
    }
    for (const id of ['drop', 'keep', 'other']) {
      const account = id === 'other' ? 'other' : 'main';
      const scope = `scope-${id}`;
      addScope(tx, scope, 'import', [`account-${account}`]);
      put(`INSERT INTO imports(id,scope_id,account_id,adapter,profile,adapter_version,archive_digest,status,counts_json,
        errors_json,coverage_json,retention_basis,expires_at,imported_generation)
        VALUES(?,?,?,'fixture','fixture','1',?,'complete','{}','[]','{}',?,?,1)`,
      id, scope, account, id, retention.retentionBasis, retention.expiresAt);
      put(`INSERT INTO threads VALUES(?,?,?,'fixture',?,'unknown')`, id, scope, account, id);
      put(`INSERT INTO source_identities(id,scope_id,account_id,namespace,native_key) VALUES(?,?,?,'fixture',?)`,
        id, scope, account, id);
      const shared = id === 'keep' ? 'drop' : id;
      put(`INSERT INTO thread_memberships(id,scope_id,account_id,import_id,thread_id,identity_id,evidence_ref)
        VALUES(?,?,?,?,?,?,'fixture')`, id, scope, account, id, id, id);
      put(`INSERT INTO observations(id,scope_id,account_id,import_id,thread_id,shard_key,record_key,revision_key,
        record_type,sender_id,provenance_ref,classification,direction,time_precision)
        VALUES(?,?,?,?,?,'fixture',?,'1','event',?,'fixture','unknown','unknown','unknown')`,
      id, scope, account, id, shared, id, shared);
      put(`INSERT INTO observation_recipients VALUES(?,?,0,?,?,'participant')`, id, account, scope, id);
      put(`INSERT INTO events(id,account_id,thread_id,sender_id,event_type,stable_event_key,classification,direction,time_precision)
        VALUES(?,?,?,?,'event',?,'unknown','unknown','unknown')`, id, account, id, id, id);
      put('INSERT INTO event_evidence VALUES(?,?,?,?)', id, id, account, scope);
    }
    put(`INSERT INTO event_evidence VALUES('keep','drop','main','scope-drop')`);
    addScope(tx, 'derived', 'generation', ['scope-drop']);
    addScope(tx, 'curated', 'directory');
    copiedRows(tx, 'drop', 'derived');
    copiedRows(tx, 'independent', 'curated');
    put(`INSERT INTO legacy_records VALUES('drop','shared-record','scope-keep','{}')`);
    put(`INSERT INTO legacy_reconciliation VALUES('drop','shared-record','scope-keep','{}')`);
    put(`INSERT INTO identity_bindings(id,scope_id,identity_id,person_id,mapping_id,review_ref)
      VALUES('drop','derived','drop','drop','drop','fixture'),('keep','curated','keep','independent','independent','fixture')`);
    addScope(tx, 'summary', 'generation');
    addScope(tx, 'retained-summary', 'generation');
    put(`INSERT INTO summary_generations VALUES('drop','summary',1,'1','1','known','{}','{}','published'),
      ('keep','retained-summary',1,'1','1','known','{}','{}','published')`);
    put(`INSERT INTO summary_support VALUES('drop','scope-drop'),('drop','scope-keep'),('keep','scope-keep')`);
    for (const [file, scope, kind] of [
      ['original.json', 'scope-drop', 'original'], ['dashboard.html', 'summary', 'dashboard'],
      ['recovery.json', 'derived', 'decision-recovery'], ['export.json', 'derived', 'compatibility-export'],
      ['kept.json', 'scope-keep', 'original']
    ] as const) {
      registerArtifact(tx, { ...retention, id: file, relativePath: file, scopeId: scope,
        digest: hash(file), generation: 1, disposition: 'retained', kind });
    }
  });
  return location;
}

test('import purge covers the complete DDL and preserves independent evidence and curated rows', t => {
  const location = fixture(t);
  backupInteractionStore(location, { ...retention, id: 'synthetic' });
  assert.deepEqual(purgeStoreScope(location, { kind: 'import', id: 'drop' }),
    { status: 'complete', removedCopies: 5, problems: [], coverage: 'registered-local-copies-only' });
  assert.deepEqual(fs.readdirSync(location.root).sort(), [STORE_FILE, 'kept.json', 'unregistered.json'].sort());
  readInteractionStore(location, tx => {
    const ids = (sql: string) => tx.prepare<[], string>(sql).pluck().all();
    assert.deepEqual(ids('SELECT id FROM imports ORDER BY id'), ['keep', 'other']);
    assert.deepEqual(ids('SELECT id FROM events ORDER BY id'), ['keep', 'other']);
    assert.deepEqual(ids('SELECT observation_id FROM event_evidence ORDER BY observation_id'), ['keep', 'other']);
    assert.deepEqual(ids('SELECT id FROM summary_generations'), ['keep']);
    assert.deepEqual(ids('SELECT digest FROM legacy_inputs'), ['independent']);
    assert.deepEqual(ids('SELECT record_key FROM legacy_records'), ['fixture']);
    assert.deepEqual(ids('SELECT record_key FROM legacy_reconciliation'), ['fixture']);
    assert.deepEqual(ids('SELECT id FROM people'), ['independent']);
    assert.deepEqual(ids('SELECT id FROM identity_bindings'), ['keep']);
    assert.deepEqual(ids("SELECT scope_id FROM threads WHERE id='drop'"), ['scope-keep']);
    assert.deepEqual(ids("SELECT scope_id FROM source_identities WHERE id='drop'"), ['scope-keep']);
    assert.equal(ids("SELECT id FROM privacy_scopes WHERE id IN ('scope-drop','derived','summary')").length, 0);
    const tables = ids(`SELECT name FROM sqlite_schema WHERE type='table' AND name NOT IN
      ('store_metadata','privacy_scopes','privacy_scope_support','events')`);
    for (const table of tables) assert.deepEqual(ids(`SELECT scope_id FROM ${table}
      WHERE scope_id IN ('scope-drop','derived','summary')`), [], table);
  });
  checkInteractionStore(location);
  assert.equal(purgeStoreScope(location, { kind: 'import', id: 'keep' }).status, 'complete');
  readInteractionStore(location, tx => {
    assert.deepEqual(tx.prepare('SELECT id FROM threads ORDER BY id').pluck().all(), ['other']);
    assert.deepEqual(tx.prepare('SELECT id FROM source_identities ORDER BY id').pluck().all(), ['other']);
    assert.deepEqual(tx.prepare('SELECT id FROM people').pluck().all(), ['independent']);
  });
  assert.equal(purgeStoreScope(location, { kind: 'account', id: 'main' }).status, 'complete');
  readInteractionStore(location, tx => {
    assert.deepEqual(tx.prepare('SELECT id FROM source_accounts').pluck().all(), ['other']);
    assert.deepEqual(tx.prepare('SELECT id FROM imports').pluck().all(), ['other']);
    assert.deepEqual(tx.prepare('SELECT id FROM people').pluck().all(), ['independent']);
    assert.deepEqual(tx.prepare('SELECT id FROM events').pluck().all(), ['other']);
  });
});

test('a replaced or unverifiable backup is not deleted at its registered path', t => {
  const location = fixture(t);
  const replacement = { ...retention, dataClass: 'synthetic', root: tempFolder(t, 'heartbeat-replacement-') };
  createInteractionStore(replacement);
  backupInteractionStore(location, { ...retention, id: 'changed' });
  backupInteractionStore(location, { ...retention, id: 'unverified' });
  const target = path.join(location.root, 'heartbeat-backup-changed.sqlite3');
  fs.copyFileSync(path.join(replacement.root, STORE_FILE), target);
  const expected = fs.readFileSync(target);
  writeInteractionStore(location, tx => {
    tx.prepare(`UPDATE private_artifacts SET digest=NULL WHERE id='heartbeat-backup-unverified.sqlite3'`).run();
  });
  assert.deepEqual(purgeStoreScope(location, { kind: 'import', id: 'drop' }).problems.sort(),
    ['copy-changed', 'copy-unverifiable']);
  assert.deepEqual(fs.readFileSync(target), expected);
  assert.ok(fs.existsSync(path.join(location.root, 'heartbeat-backup-unverified.sqlite3')));
});

test('legacy native identity rows follow their import evidence, not their old account scope', t => {
  const location = fixture(t);
  const key = 'synthetic-legacy-key';
  const identity = legacyIdentityId(key);
  writeInteractionStore(location, tx => {
    tx.prepare(`UPDATE imports SET adapter='heartbeat',profile='legacy-collection' WHERE id IN ('drop','keep')`).run();
    tx.prepare(`INSERT INTO source_identities(id,scope_id,account_id,namespace,native_key)
      VALUES(?,'account-main','main','legacy-collection','shared'),
        ('independent-legacy','account-main','main','legacy-collection','independent')`).run(identity);
    for (const id of ['drop', 'keep']) {
      tx.prepare(`INSERT INTO observations(id,scope_id,account_id,import_id,shard_key,record_key,revision_key,
        record_type,provenance_ref,classification,direction,time_precision)
        VALUES(?,?,'main',?,'legacy-collection',?,'1','identity','fixture','unknown','unknown','unknown')`)
        .run(`identity-${id}`, `scope-${id}`, id, key);
    }
  });
  const ids = () => readInteractionStore(location, tx => tx.prepare(`SELECT id FROM source_identities
    WHERE namespace='legacy-collection' ORDER BY id`).pluck().all());
  assert.equal(purgeStoreScope(location, { kind: 'import', id: 'drop' }).status, 'complete');
  assert.deepEqual(ids(), ['independent-legacy', identity]);
  assert.equal(purgeStoreScope(location, { kind: 'import', id: 'keep' }).status, 'complete');
  assert.deepEqual(ids(), ['independent-legacy']);
});

test('an unlink failure does not alter a verified standalone backup', t => {
  const location = fixture(t);
  backupInteractionStore(location, { ...retention, id: 'retry' });
  const backup = path.join(location.root, 'heartbeat-backup-retry.sqlite3');
  const before = fs.readFileSync(backup);
  const { unlinkSync } = fs;
  const target = { kind: 'import', id: 'drop' } as const;
  const mock = t.mock.method(fs, 'unlinkSync', (file: fs.PathLike) => {
    if (file === backup) throw Object.assign(new Error('synthetic unlink failure'), { code: 'EACCES' });
    unlinkSync(file);
  });
  try {
    assert.deepEqual(purgeStoreScope(location, target).problems, ['copy-not-removable']);
  } finally { mock.mock.restore(); }
  assert.deepEqual(fs.readFileSync(backup), before);
  assert.equal(purgeStoreScope(location, target).status, 'complete');
  assert.equal(fs.existsSync(backup), false);
});

test('a registered backup with a matching sidecar stays untouched and explicitly incomplete', t => {
  const location = fixture(t);
  backupInteractionStore(location, { ...retention, id: 'sidecar' });
  const backup = path.join(location.root, 'heartbeat-backup-sidecar.sqlite3');
  const backupBytes = fs.readFileSync(backup);
  const relativePath = 'heartbeat-backup-sidecar.sqlite3-wal';
  const sidecar = path.join(location.root, relativePath);
  fs.writeFileSync(sidecar, 'synthetic sidecar');
  writeInteractionStore(location, tx => registerArtifact(tx, { ...retention, id: relativePath, relativePath,
    scopeId: 'backup-sidecar', generation: tx.metadata.generation, kind: 'sidecar',
    disposition: 'retained', digest: hash('synthetic sidecar') }));
  const target = { kind: 'import', id: 'drop' } as const;
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = purgeStoreScope(location, target);
    assert.equal(result.status, 'incomplete');
    assert.deepEqual(new Set(result.problems), new Set(['sqlite-sidecar-unresolved']));
    assert.deepEqual(fs.readFileSync(backup), backupBytes);
    assert.equal(fs.readFileSync(sidecar, 'utf8'), 'synthetic sidecar');
    assert.equal(inspectStoreRetention(location).cleanupRequired, 1);
  }
});

test('a missing sidecar registered to a different scope blocks backup removal', t => {
  const location = fixture(t);
  backupInteractionStore(location, { ...retention, id: 'outside-scope' });
  const relativePath = 'heartbeat-backup-outside-scope.sqlite3-wal';
  writeInteractionStore(location, tx => registerArtifact(tx, { ...retention, id: relativePath, relativePath,
    scopeId: 'account-main', accountId: 'main', generation: tx.metadata.generation, kind: 'sidecar',
    disposition: 'retained', digest: hash('missing synthetic sidecar') }));
  const result = purgeStoreScope(location, { kind: 'import', id: 'drop' });
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(result.problems, ['sqlite-sidecar-unresolved']);
  assert.ok(fs.existsSync(path.join(location.root, 'heartbeat-backup-outside-scope.sqlite3')));
  readInteractionStore(location, tx => {
    assert.deepEqual(tx.prepare('SELECT scope_id,disposition FROM private_artifacts WHERE id=?').get(relativePath),
      { scope_id: 'account-main', disposition: 'retained' });
  });
});

test('missing and changed copies remain visible and retry never falls back to another path', t => {
  const location = fixture(t);
  fs.unlinkSync(path.join(location.root, 'original.json'));
  fs.writeFileSync(path.join(location.root, 'dashboard.html'), 'replacement');
  fs.unlinkSync(path.join(location.root, 'export.json'));
  fs.linkSync(path.join(location.root, 'unregistered.json'), path.join(location.root, 'export.json'));
  const result = purgeStoreScope(location, { kind: 'import', id: 'drop' });
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(result.problems.sort(), ['copy-changed', 'copy-not-removable', 'missing-copy']);
  assert.equal(fs.readFileSync(path.join(location.root, 'dashboard.html'), 'utf8'), 'replacement');
  assert.equal(fs.readFileSync(path.join(location.root, 'unregistered.json'), 'utf8'), 'unregistered.json');
  assert.equal(inspectStoreRetention(location).cleanupRequired, 1);
  assert.throws(() => writeInteractionStore(location, () => undefined), { code: 'store_purge_pending' });
  assert.throws(() => purgeStoreScope(location, { kind: 'account', id: 'main' }), { code: 'store_purge_pending' });
  assert.equal(fs.readFileSync(path.join(location.root, 'kept.json'), 'utf8'), 'kept.json');
  assert.deepEqual(purgeStoreScope(location, { kind: 'import', id: 'drop' }).problems.sort(), result.problems);
  fs.unlinkSync(path.join(location.root, 'export.json'));
  for (const file of ['original.json', 'dashboard.html', 'export.json']) fs.writeFileSync(path.join(location.root, file), file);
  assert.equal(purgeStoreScope(location, { kind: 'import', id: 'drop' }).status, 'complete');
  assert.equal(inspectStoreRetention(location).cleanupRequired, 0);
  assert.equal(purgeStoreScope(location, { kind: 'account', id: 'main' }).status, 'complete');
});

test('purge refuses active SQLite sidecars and unknown schema without deleting registered copies', t => {
  const location = fixture(t);
  const live = new Database(path.join(location.root, STORE_FILE));
  try {
    live.exec('BEGIN; SELECT * FROM store_metadata;');
    assert.ok(STORE_SIDECARS.some(name => fs.existsSync(path.join(location.root, name))));
    assert.throws(() => purgeStoreScope(location, { kind: 'import', id: 'drop' }), {
      code: /^(?:store_sqlite_busy|store_cleanup_busy)$/
    });
    live.exec('ROLLBACK; CREATE TABLE unclassified(payload TEXT)');
  } finally { live.close(); }
  assert.throws(() => purgeStoreScope(location, { kind: 'import', id: 'drop' }), { code: 'store_purge_schema_coverage' });
  assert.equal(fs.readFileSync(path.join(location.root, 'original.json'), 'utf8'), 'original.json');
});

test('a remaining store sidecar keeps the original purge retryable', t => {
  const location = fixture(t);
  const target = { kind: 'import', id: 'drop' } as const;
  const wal = path.join(location.root, `${STORE_FILE}-wal`);
  const { lstatSync, readdirSync } = fs;
  let scanned = false;
  const scan = t.mock.method(fs, 'readdirSync', (file: fs.PathLike) => {
    if (file === location.root) scanned = true;
    return readdirSync(file);
  });
  const stat = t.mock.method(fs, 'lstatSync', (file: fs.PathLike, options?: { throwIfNoEntry?: boolean }) =>
    lstatSync(scanned && file === wal ? path.join(location.root, 'unregistered.json') : file, options));
  try {
    assert.deepEqual(purgeStoreScope(location, target).problems, ['store-sidecar-unresolved']);
  } finally {
    stat.mock.restore();
    scan.mock.restore();
  }
  assert.equal(inspectStoreRetention(location).cleanupRequired, 1);
  assert.equal(purgeStoreScope(location, target).status, 'complete');
  assert.equal(inspectStoreRetention(location).cleanupRequired, 0);
});

test('an unregistered initialization sidecar blocks completion without being deleted', t => {
  const location = fixture(t);
  const sidecar = path.join(location.root, 'heartbeat-init-interrupted.sqlite3-wal');
  fs.writeFileSync(sidecar, 'synthetic remnant');
  const result = purgeStoreScope(location, { kind: 'import', id: 'drop' });
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(result.problems, ['unregistered-remnant']);
  assert.equal(fs.readFileSync(sidecar, 'utf8'), 'synthetic remnant');
});

test('expiry is inclusive, blocks store use and allows explicit cleanup without renewing retained copies', t => {
  const location = fixture(t);
  assert.deepEqual(importerRetention('synthetic', { kind: 'event', at: '2024-02-29T12:30:00.000Z' }),
    { retentionBasis: 'CONTACTS-010 event 2024-02-29T12:30:00.000Z', expiresAt: cutoff });
  writeInteractionStore(location, tx => {
    tx.prepare(`UPDATE imports SET expires_at=? WHERE id='drop'`).run(cutoff);
    tx.prepare(`UPDATE private_artifacts SET expires_at=? WHERE id='original.json'`).run(cutoff);
    assert.throws(() => registerArtifact(tx, { ...retention, id: 'late-copy', relativePath: 'late.json',
      scopeId: 'scope-drop', generation: 1, kind: 'compatibility-export', disposition: 'retained' }),
    { code: 'invalid_store_retention' });
  });
  assert.equal(inspectStoreRetention(location, '2025-02-28T12:29:59.999Z').usable, true);
  assert.deepEqual(inspectStoreRetention(location, cutoff),
    { expiredImports: 1, expiredArtifacts: 1, storeGenerationExpired: false, cleanupRequired: 0, usable: false });
  assert.throws(() => readInteractionStore(location, () => assert.fail('expired read')), { code: 'store_retention_required' });
  assert.equal(purgeStoreScope(location, { kind: 'import', id: 'drop' }).status, 'complete');
  assert.equal(inspectStoreRetention(location).usable, true);
});

test('expiry distinguishes store-generation replacement from scoped cleanup', t => {
  const location = fixture(t);
  writeInteractionStore(location, tx => {
    tx.prepare('UPDATE private_artifacts SET expires_at=? WHERE id=?').run(cutoff, STORE_FILE);
  });
  assert.equal(purgeStoreScope(location, { kind: 'account', id: 'main' }).status, 'complete');
  assert.deepEqual(inspectStoreRetention(location),
    { expiredImports: 0, expiredArtifacts: 1, storeGenerationExpired: true, cleanupRequired: 0, usable: false });
  assert.throws(() => readInteractionStore(location, () => assert.fail('expired read')), { code: 'store_retention_required' });
  assert.ok(fs.existsSync(path.join(location.root, STORE_FILE)));
});

test('readiness discloses missing evidence, and private maintenance denies before reading its root', () => {
  const location = { dataClass: 'private', get root(): string { throw new Error('opened a denied root'); } };
  assert.throws(() => purgeStoreScope(location, { kind: 'account', id: 'fixture' }), { code: 'private_v2_workflow_disabled' });
  assert.throws(() => inspectStoreRetention(location), { code: 'private_v2_workflow_disabled' });
  const matrix = verifyPrivateReadiness({ expectedMachine: hostname(), route: 'archive-json' });
  const controls = new Map(matrix.controls.map(row => [row.control, row.status]));
  assert.equal(matrix.privateOperation, 'disabled');
  assert.equal(controls.get('machine'), 'verified read-only');
  for (const control of ['machine-location-approval', 'backup-exclusion', 'source-authority', 'account-authority',
    'fields-authority', 'window-authority', 'route-authority', 'run-authority', 'transient-raw-export-content',
    'retention-clock', 'deletion-readiness']) assert.equal(controls.get(control), 'not verifiable', control);
  assert.equal(verifyPrivateReadiness({ route: 'selective-metadata-api' }).controls
    .find(row => row.control === 'transient-raw-export-content')?.status, 'not applicable under identified policy');
});

test('native adoption diagnoses the reported input separately from the protected import gate', () => {
  const ig = 'instagram-accounts-center-v1', wa = 'whatsapp-ios-txt-metadata-v1';
  for (const [source, state, profile, expected] of [
    ['whatsapp', 'not-provided', null, 'input-not-provided'], ['whatsapp', 'provided', null, 'profile-unidentified'],
    ['whatsapp', 'provided', ig, 'unsupported-profile'], ['instagram', 'provided', wa, 'unsupported-profile'],
    ['instagram', 'provided', ig, 'candidate-unverified'], ['whatsapp', 'provided', wa, 'candidate-unverified']
  ]) {
    const { exitCode, output } = runMaintenanceCommand(['adoption-readiness', '--source', source, '--input-state', state,
      ...(profile ? ['--profile', profile] : [])]);
    assert.equal(exitCode, 2);
    assert.ok('inputAssessment' in output);
    assert.equal(output.inputAssessment, expected);
    assert.equal(output.source, source);
    assert.equal(output.privateOperation, 'disabled');
    const statuses = new Map(output.controls.map(control => [control.control, control.status]));
    for (const control of ['windows-access', 'backup-exclusion', 'sync-share-exclusion',
      'native-input-binding', 'transient-raw-export-content', 'run-authority', 'protected-import-activation']) {
      assert.ok(['not verifiable', 'unsupported'].includes(statuses.get(control)), control);
    }
    assert.equal(statuses.get('disk-encryption'), 'not applicable under identified policy');
  }
});

test('native adoption accepts no authority, file input or conflicting scope from the caller', () => {
  const args = ['adoption-readiness', '--source', 'whatsapp', '--input-state', 'not-provided'];
  for (const extra of [
    ['--profile', 'whatsapp-ios-txt-metadata-v1'], ['--source', 'instagram'], ['--input-state', 'provided'],
    ['--account', 'another-account'], ['--route', 'selective-metadata-api'], ['--confirm'],
    ['--approval', 'expired'], ['--windows-access', 'verified'], ['--input', 'unopened.txt']
  ]) assert.throws(() => runMaintenanceCommand([...args, ...extra]));
  assert.throws(() => runMaintenanceCommand(['adoption-readiness', '--source', 'whatsapp']));
  assert.throws(() => runMaintenanceCommand(['adoption-readiness', '--source', 'messenger', '--input-state', 'provided']));
});
