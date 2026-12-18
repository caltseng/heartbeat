import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { hash } from '../core/lib.ts';
import type { DecisionTransfer } from '../model/decision-keys.ts';
import { HOUSEHOLDS_TAB } from '../model/sheet-tables.ts';
import { PEOPLE_TAB } from '../sheet/sheet-directory.ts';
import { readSheetAuthority, readSheetSelection, saveSheetAuthority } from '../sheet/v2-cache.ts';
import { migrationReviewDigest, previewMigrationV2, type LegacySelection } from '../sheet/v2-migration.ts';
import { cutoverV2, planCutoverV2, planSeedV2, refreshV2, rollbackV2, seedV2, type SeedRequest,
  type SheetAuthority } from '../sheet/v2-sync.ts';
import { columnsFor, grid, type RichTab, type Table } from '../sheet/v2-workbook.ts';
import { META_ZIP_LIMITS, scanMetaZip } from '../sources/native-meta-zip.ts';
import { runDashboardCommand } from '../store/dashboard-cli.ts';
import { MAX_DASHBOARD_BYTES, readDashboardProjection } from '../store/dashboard-summary.ts';
import { publishInteractionImport, type ImportReceipt } from '../store/import-store.ts';
import { addScope, backupInteractionStore, checkInteractionStore, createInteractionStore, inspectStoreRetention, readInteractionStore,
  STORE_FILE, writeInteractionStore, type StoreLocation } from '../store/interaction-store.ts';
import { NATIVE_DIRECT_EVIDENCE_SQL } from '../store/native-meta-lineages.ts';
import { purgeStoreScope } from '../store/scope-purge.ts';
import { fixtureZip } from './meta-zip-fixture.ts';
import { RichSheetFixture } from './rich-sheet-fixture.ts';

const dataClass = 'synthetic';
const people = 2000, distinctEvents = 50_000, partialOverlap = 10_000;
const account = 'rehearsal-messenger', accountScope = 'rehearsal-account', directoryScope = 'rehearsal-directory';
const household = 'fixture-house', email = 'person-0000@example.invalid';
const start = '2026-03-01T00:00:00.000Z', end = '2026-04-01T00:00:00.000Z';
const retention = { retentionBasis: 'Synthetic rehearsal', expiresAt: '2099-01-01T00:00:00.000Z' };
const personId = (i: number) => `person-${i.toString().padStart(4, '0')}`;
const personIds = Array.from({ length: people }, (_, i) => personId(i));

function cutOver(location: StoreLocation) {
  const workbook = { spreadsheetId: 'rehearsal-workbook', schemaDigest: hash('rich-rehearsal') };
  const headers = ['person_id', 'household_id', 'display_name', 'emails', 'phones', 'is_self', 'Opaque'];
  const prior: RichTab = { id: 'legacy', title: PEOPLE_TAB, layout: { frozenRows: 1, hiddenColumns: [7] },
    rows: grid([headers, ...personIds.map((id, i) => [
      id, i < 2 ? household : null, id, JSON.stringify(i === 0 ? [email] : []), '[]', false
    ])]) };
  prior.rows[1][6] = { value: 42, formula: '=6*7', format: { bold: true }, validation: { kind: 'number' } };
  const householdHeaders = ['household_id', 'label'];
  const adapter = new RichSheetFixture([prior, { id: 'legacy-households', title: HOUSEHOLDS_TAB, layout: { frozenRows: 1 },
    rows: grid([householdHeaders, [household, 'Fixture household']]) }], workbook, end);
  const selection: LegacySelection = { workbook, contract: 'managed-legacy',
    contacts: { sheetId: prior.id, title: prior.title, headers, maxRows: people + 2, maxColumns: 12 },
    households: { sheetId: 'legacy-households', headers: householdHeaders, maxRows: 10, maxColumns: 12 } };
  const pin = (table: Table, maxRows: number) => ({ sheetId: table, headers: columnsFor(table), maxRows, maxColumns: 12 });
  const layout = { pins: { people: pin('people', people + 2), households: pin('households', 10),
    methods: pin('methods', 10), tags: pin('tags', 10) },
  views: { activity: pin('activity', people + 2), connections: pin('connections', people + 2) } };
  const preview = previewMigrationV2(dataClass, adapter, selection);
  assert.deepEqual(preview.people.map(row => row.id), personIds);
  assert.equal(preview.methods.length, 1);
  assert.equal(adapter.writes.length, 0);
  const request: SeedRequest = { selection, layout, review: { sourceDigest: migrationReviewDigest(preview),
    confirmedIndividuals: [], methodOwners: [], householdChoices: [],
    primaryChoices: [{ personId: personId(0), kind: 'email', methodId: preview.methods[0].id }] } };
  const seed = seedV2(dataClass, adapter, request, { expectedDigest: planSeedV2(dataClass, adapter, request).digest });
  const expected: SheetAuthority = { contract: 'legacy', binding: seed.legacy };
  cutoverV2(dataClass, adapter, { seed, selected: expected, approval: { expectedDigest: planCutoverV2(dataClass, adapter, seed).digest } },
    (selected, snapshot) => saveSheetAuthority(location, { expected, selected, snapshot }));
  const active = readSheetSelection(location);
  assert.ok(active?.selected.contract === 'v2');
  const { selected } = active;
  const { archive, ...preservedLayout } = adapter.tab(prior.id).layout;
  assert.equal(archive?.protected, true);
  assert.deepEqual(preservedLayout, prior.layout);
  assert.deepEqual(adapter.tab(prior.id).rows, prior.rows);
  const tab = adapter.tab('people'), before = tab.rows[2][0];
  adapter.edit(() => { tab.rows[2][0] = tab.rows[1][0]; });
  let published = false;
  const recent = refreshV2(dataClass, adapter, selected, () => { published = true; });
  assert.deepEqual(recent, { status: 'rejected', stale: true, code: 'invalid_sheet_v2' });
  assert.equal(published, false, 'Conflicting snapshot reached publication');
  assert.deepEqual(readSheetSelection(location), active);
  adapter.edit(() => { tab.rows[2][0] = before; });
  return { adapter, selected, workbookId: workbook.spreadsheetId, prior };
}

function seedLegacyAndAccounts(location: StoreLocation) {
  writeInteractionStore(location, tx => {
    addScope(tx, directoryScope, 'directory');
    addScope(tx, accountScope, 'account');
    tx.prepare('INSERT INTO source_accounts VALUES(?,?,?,?)').run(account, accountScope, 'messenger', account);
    tx.prepare('INSERT INTO households(id,scope_id,label) VALUES(?,?,?)').run(household, directoryScope, 'Fixture household');
    const putPerson = tx.prepare('INSERT INTO people(id,scope_id,name,household_id,is_self) VALUES(?,?,?,?,0)');
    const putIdentity = tx.prepare(`INSERT INTO source_identities(id,scope_id,account_id,namespace,native_key)
      VALUES(?,?,?,'fixture',?)`);
    const bind = tx.prepare(`INSERT INTO identity_bindings(id,scope_id,identity_id,person_id,review_ref)
      VALUES(?,?,?,?,'fixture-reviewed')`);
    for (const [i, id] of personIds.entries()) {
      putPerson.run(id, directoryScope, id, i < 2 ? household : null);
      putIdentity.run(`sender-${id}`, accountScope, account, id);
      bind.run(`binding-${id}`, directoryScope, `sender-${id}`, id);
    }
    tx.prepare(`INSERT INTO contact_methods(id,scope_id,person_id,kind,raw_value,normalized_key,is_primary)
      VALUES('legacy-email',?,?,'email',?,?,0)`).run(directoryScope, personId(0), email, email);
  });
}

// Each synthetic export refers to the same explicitly known events. This does not model candidate archive equivalence.
function importFixture(location: StoreLocation, index: number, count: number, injectFailure = false) {
  const id = `fixture-${index}`;
  const receipt: ImportReceipt = { ...retention, id, accountId: account, scopeId: `${id}-scope`,
    adapter: 'messenger', profile: 'rehearsal-explicit-equivalence', adapterVersion: '1', archiveDigest: hash(id),
    observedAt: end, counts: { observations: count }, status: 'complete', errors: [],
    coverage: { status: 'unknown', start: null, end: null, limitations: ['synthetic'] } };
  return publishInteractionImport(location, receipt, tx => {
    if (index === 0) {
      const event = tx.prepare(`INSERT INTO events(id,account_id,person_id,sender_id,event_type,stable_event_key,
        classification,direction,time_precision,occurred_at) VALUES(?,?,?,?,'message',?,'direct','incoming','instant',?)`);
      for (let i = 0; i < distinctEvents; i++) {
        const key = `e-${i.toString().padStart(5, '0')}`, person = personId(i % people);
        const day = new Date(Date.UTC(2026, 2, 1 + Math.floor(i / people), 12)).toISOString();
        event.run(key, account, person, `sender-${person}`, key, day);
      }
    }
    tx.prepare(`INSERT INTO observations(id,scope_id,account_id,import_id,shard_key,record_key,revision_key,
      record_type,native_event_key,sender_id,provenance_ref,classification,direction,time_precision,occurred_at)
      SELECT ? || ':' || id, ?, account_id, ?, 'synthetic-shard', id,'1',event_type,stable_event_key,sender_id,
      'synthetic-observation',classification,direction,time_precision,occurred_at FROM events ORDER BY id LIMIT ?`)
      .run(id, receipt.scopeId, id, count);
    tx.prepare(`INSERT INTO event_evidence(event_id,observation_id,account_id,scope_id)
      SELECT native_event_key,id,account_id,scope_id FROM observations WHERE scope_id=?`).run(receipt.scopeId);
    if (injectFailure) throw new Error('injected interrupted import');
  });
}

function inspectPlans(location: StoreLocation) {
  return readInteractionStore(location, tx => {
    const now = new Date().toISOString();
    const query = `SELECT id,occurred_at FROM events WHERE person_id=? AND occurred_at>=? AND occurred_at<?
      ORDER BY occurred_at LIMIT 20`;
    const args = [personId(0), start, end] as const;
    const personQuery = tx.prepare<[string, string, string], { detail: string }>(`EXPLAIN QUERY PLAN ${query}`)
      .all(...args).map(row => row.detail);
    assert.ok(personQuery.some(detail => detail.includes('SEARCH') && detail.includes('events_person_time')));
    assert.equal(tx.prepare(query).all(...args).length, 20);
    const summaryQuery = tx.prepare<[string, string, string, string], { detail: string }>(
      `EXPLAIN QUERY PLAN ${NATIVE_DIRECT_EVIDENCE_SQL}`).all(now, now, start, end).map(row => row.detail);
    assert.ok(summaryQuery.some(detail => /SEARCH.*USING.*INDEX/.test(detail)), 'Summary evidence lost its indexed joins');
    const sqlite = tx.prepare<[], { version: string }>('SELECT sqlite_version() AS version').get()?.version;
    return { personQuery, summaryQuery, sqlite };
  });
}

function counts(location: StoreLocation) {
  return readInteractionStore(location, tx => ({
    events: tx.prepare<[], { n: number }>('SELECT count(*) AS n FROM events').get()?.n,
    observations: tx.prepare<[], { n: number }>('SELECT count(*) AS n FROM observations').get()?.n
  }));
}

function legacyDirectory(location: StoreLocation) {
  return readInteractionStore(location, tx => ({
    people: tx.prepare('SELECT * FROM people WHERE scope_id=? ORDER BY id').all(directoryScope),
    households: tx.prepare('SELECT * FROM households WHERE scope_id=? ORDER BY id').all(directoryScope),
    methods: tx.prepare('SELECT * FROM contact_methods WHERE scope_id=? ORDER BY id').all(directoryScope)
  }));
}

async function shardEvidence(location: StoreLocation, root: string) {
  const prefix = '{"padding":"', suffix = '"}', results = [];
  for (const jsonBytes of [META_ZIP_LIMITS.json - 1, META_ZIP_LIMITS.json + 1]) {
    const name = 'synthetic-cap.json', archive = `rehearsal-${jsonBytes}.zip`;
    const zip = fixtureZip([{ name, deflate: true, data: prefix + 'x'.repeat(jsonBytes - prefix.length - suffix.length) + suffix }]);
    fs.writeFileSync(path.join(root, archive), zip, { flag: 'wx' });
    const rssBefore = process.memoryUsage.rss(), peakBefore = process.resourceUsage().maxRSS, started = performance.now();
    let rssAtDecoded: number | null = null, status: string;
    const scan = scanMetaZip({ ...location, archive, archiveDigest: hash(zip) }, key => key === name, (_key, value) => {
      rssAtDecoded = process.memoryUsage.rss();
      assert.equal(Buffer.byteLength(JSON.stringify(value)), jsonBytes);
    });
    if (jsonBytes < META_ZIP_LIMITS.json) {
      await scan;
      assert.notEqual(rssAtDecoded, null);
      status = 'accepted';
    } else {
      await assert.rejects(scan, { code: 'native_meta_json_limit' });
      assert.equal(rssAtDecoded, null);
      status = 'native_meta_json_limit';
    }
    results.push({ jsonBytes, status, ms: Math.round(performance.now() - started), rssBefore, rssAtDecoded,
      processPeakBeforeKiB: peakBefore, processPeakAfterKiB: process.resourceUsage().maxRSS });
  }
  return results;
}

async function rehearse(root: string, stress: boolean) {
  const location = { root, dataClass };
  const started = performance.now();
  const shards = await shardEvidence(location, root);
  createInteractionStore({ ...location, ...retention });
  seedLegacyAndAccounts(location);
  const legacy = stress ? null : legacyDirectory(location);
  const sheet = cutOver(location);
  const importsStarted = performance.now();
  const first = importFixture(location, 0, distinctEvents);
  assert.deepEqual(importFixture(location, 0, distinctEvents), { ...first, replay: true });
  for (let i = 1; i < (stress ? 20 : 2); i++) importFixture(location, i, stress ? distinctEvents : partialOverlap);
  const importsMs = Math.round(performance.now() - importsStarted);
  const expected = { events: distinctEvents, observations: stress ? 1_000_000 : distinctEvents + partialOverlap };
  assert.deepEqual(counts(location), expected);
  const plans = inspectPlans(location);
  const common = ['--root', root, '--data-class', dataClass, '--retention-basis', retention.retentionBasis, '--expires-at', retention.expiresAt];
  const transfer: DecisionTransfer = { schemaVersion: 2, dataClass, workbookId: sheet.workbookId, entries: {}, operations: [{
    id: '00000000-0000-4000-8000-000000000001', previous: null, target: ['person', personId(0)], action: 'snooze',
    on: '2026-03-25', zone: 'UTC', value: '{"kind":"snoozed","on":"2026-03-25","until":"2026-04-05"}'
  }] };
  fs.writeFileSync(path.join(root, 'decision.json'), JSON.stringify(transfer), { flag: 'wx' });
  const receipt = runDashboardCommand(['import-decisions', ...common, '--input', 'decision.json']);
  assert.ok('digest' in receipt);
  assert.deepEqual(runDashboardCommand(['import-decisions', ...common, '--input', 'decision.json']), receipt);
  const publish = ['publish', ...common, '--start', start, '--end', end, '--as-of', end, '--time-zone', 'UTC'];
  const renderStarted = performance.now();
  const published = runDashboardCommand(publish);
  const renderMs = Math.round(performance.now() - renderStarted);
  assert.ok('entry' in published);
  const summary = readDashboardProjection(location, published.generation);
  assert.deepEqual(summary.people.map(person => person.id), personIds);
  assert.deepEqual(summary.people.filter(person => person.householdId === household).map(person => person.id), personIds.slice(0, 2));
  assert.deepEqual(summary.methods.map(method => [method.personId, method.raw]), [[personId(0), email]]);
  assert.equal(summary.direct.length, people);
  assert.ok(summary.direct.every(row => row.days === 25 && row.coverage === 'unknown'));
  assert.equal(summary.history, null);
  assert.deepEqual(summary.decisions.heads, transfer.operations);
  assert.equal(published.decisionGeneration, summary.decisions.generation);
  const summaryBytes = Buffer.byteLength(JSON.stringify(summary)), firstRenderBytes = fs.statSync(published.entry).size;
  assert.ok(summaryBytes <= MAX_DASHBOARD_BYTES && firstRenderBytes < 12 * 1024 * 1024);
  assert.ok(!fs.readFileSync(published.entry, 'utf8').includes('synthetic-observation'));
  const dbBytes = fs.statSync(path.join(root, STORE_FILE)).size;
  const historyStarted = performance.now();
  const historyPage = runDashboardCommand([...publish, '--person', personId(0)]);
  const historyRenderMs = Math.round(performance.now() - historyStarted);
  assert.ok('entry' in historyPage);
  assert.deepEqual(readDashboardProjection(location, historyPage.generation).history, {
    personId: personId(0),
    days: Array.from({ length: 20 }, (_, i) => ({
      day: `2026-03-${String(25 - i).padStart(2, '0')}`,
      sources: [{ platform: 'messenger', importId: 'fixture-0' }]
    }))
  });
  if (legacy) {
    assert.throws(() => importFixture(location, 21, 100, true), /injected interrupted import/);
    assert.deepEqual(counts(location), expected);
    assert.deepEqual(readDashboardProjection(location, published.generation), summary);
    const recovery = runDashboardCommand(['export-decisions', ...common, '--digest', receipt.digest, '--id', 'before-rollback']);
    assert.ok('file' in recovery);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, recovery.file), 'utf8')), transfer);
    backupInteractionStore(location, { ...retention, id: 'before-rollback' });
    rollbackV2(dataClass, sheet.adapter, sheet.selected, (selected, observedAt) =>
      saveSheetAuthority(location, { expected: sheet.selected, selected, observedAt }));
    assert.equal(readSheetAuthority(location)?.contract, 'legacy');
    assert.deepEqual(legacyDirectory(location), legacy);
    const operation = transfer.operations[0];
    const applied = readInteractionStore(location, tx => tx.prepare<[string], {
      kind: string; target: string; record: string;
    }>(`SELECT d.target_kind AS kind,d.target_id AS target,r.record_json AS record
      FROM outreach_decisions d JOIN legacy_records r ON r.scope_id=d.scope_id AND r.record_key=d.operation_id
      WHERE d.operation_id=?`).get(operation.id));
    assert.ok(applied);
    assert.deepEqual([applied.kind, applied.target], operation.target);
    assert.deepEqual(JSON.parse(applied.record), operation);
    assert.ok(sheet.adapter.tabs.some(tab => tab.id === 'people'));
    assert.deepEqual(sheet.adapter.tab(sheet.prior.id).rows, sheet.prior.rows);
    assert.deepEqual(readDashboardProjection(location, published.generation).decisions.heads, transfer.operations);
    assert.equal(purgeStoreScope(location, { kind: 'import', id: 'fixture-1' }).status, 'complete');
    assert.deepEqual(counts(location), { events: distinctEvents, observations: distinctEvents });
    assert.throws(() => readDashboardProjection(location, published.generation), { code: 'dashboard_generation_missing' });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, recovery.file), 'utf8')), transfer);
    assert.equal(inspectStoreRetention(location, retention.expiresAt).usable, false);
    checkInteractionStore(location);
  }
  return { mode: stress ? 'stress' : 'baseline', os: `${os.platform()} ${os.release()} ${os.arch()}`,
    node: process.version, cpus: os.cpus().length, cpu: os.cpus()[0]?.model, ramBytes: os.totalmem(), people, ...expected, ...plans,
    importsMs, renderMs, historyRenderMs, wallMs: Math.round(performance.now() - started), peakRssKiB: process.resourceUsage().maxRSS,
    dbBytes, summaryBytes, firstRenderBytes, shards };
}

async function main(args: string[]) {
  assert.ok(args.length === 0 || args.length === 1 && args[0] === '--stress', 'Usage: npm run contacts:rehearse -- [--stress]');
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'heartbeat-rehearsal-'));
  try { console.log(JSON.stringify(await rehearse(root, args[0] === '--stress'), null, 2)); }
  finally { fs.rmSync(root, { recursive: true }); }
}

if (require.main === module) main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
