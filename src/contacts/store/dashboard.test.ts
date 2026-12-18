import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import vm from 'node:vm';
import { hash, scriptHash } from '../core/lib.ts';
import type { PeriodRequest } from '../core/period.ts';
import { tempFolder } from '../dev/fixtures.ts';
import { chartTag, dashboardChartKey, LEGACY_CHART, LEGACY_DRAFT, LEGACY_REACH, LEGACY_SKIP, legacyReachId,
  type DecisionAcknowledgements, type DecisionOperation, type DecisionTransfer } from '../model/decision-keys.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { HOUSEHOLDS_TAB } from '../model/sheet-tables.ts';
import { DECISION_TRANSFER_SCRIPT } from '../preview/decision-transfer-panel.ts';
import { reachOutQueue, type ReachOutData } from '../preview/reach-out.ts';
import { saveSheetAuthority } from '../sheet/v2-cache.ts';
import { columnsFor, type Table } from '../sheet/v2-workbook.ts';
import type { DirectorySnapshot } from '../sheet/v2-directory.ts';
import type { SheetAuthority } from '../sheet/v2-sync.ts';
import { materializeDashboard, readDashboardProjection } from './dashboard-summary.ts';
import { importDecisionTransfer, readDecisionTransfer, saveDecisionTransfer } from './decision-transfer.ts';
import { publishStoreDashboard } from './dashboard-publication.ts';
import { addScope, checkInteractionStore, createInteractionStore, readInteractionStore, writeInteractionStore } from './interaction-store.ts';

const workbookId = 'synthetic-workbook', tab = 'Before cutover', time = '2026-03-30T00:00:00.000Z';
const retention = { retentionBasis: 'Synthetic fixture', expiresAt: '2099-01-01T00:00:00.000Z' };
const window: PeriodRequest = { preset: 'custom', timeZone: 'UTC', start: '2026-03-01T00:00:00.000Z',
  end: time, asOf: time };
const pin = (table: Table) => ({ sheetId: table, maxRows: 10, maxColumns: 20, headers: columnsFor(table) });
const legacyBytes = (title: string) => Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', kind: 'google-sheets-contacts',
  spreadsheetId: workbookId, selectedTab: title, asOf: time, retrievedAt: time,
  tabs: [{ title, values: [
    ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows', 'Household (review)'],
    ['a', 'Synthetic A', [], [], [], [], [], 'home'], ['b', 'Synthetic B', [], [], [], [], [], 'home']
  ] }, { title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['home', 'Fixture home']] }] }));
const snooze = JSON.stringify({ kind: 'snoozed', on: '2026-03-01', until: '2026-04-01' });
const opId = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

function fixture(t: TestContext) {
  const location = { dataClass: 'synthetic', root: tempFolder(t, 'heartbeat-dashboard-'), ...retention };
  createInteractionStore(location);
  const save = (file: string, value: string | Buffer) => { fs.writeFileSync(path.join(location.root, file), value, { flag: 'wx' }); return file; };
  const bytes = legacyBytes(tab), legacy = { file: save('legacy.json', bytes), digest: hash(bytes) };
  const original = projectPreviewSheet(bytes, 'synthetic', time);
  const pins = { people: pin('people'), households: pin('households'), methods: pin('methods'), tags: pin('tags') };
  const workbook = { spreadsheetId: workbookId, schemaDigest: hash('schema') };
  const expected: Extract<SheetAuthority, { contract: 'legacy' }> = { contract: 'legacy', binding: {
    selection: { workbook, contract: 'preview-legacy', contacts: { ...pin('people'), title: tab } },
    namespace: original.namespace, headerDigest: hash('legacy headers'), sourceDigest: hash('legacy rich-range evidence') } };
  const snapshot: DirectorySnapshot = { workbook, pins, sourceDigest: hash('v2 snapshot'), revision: 1, observedAt: time,
    people: ['a', 'b'].map((id, i) => ({ id, name: `Synthetic ${id.toUpperCase()}`, householdId: 'home', isSelf: false,
      intervalMonths: i ? null : 2, explicitTags: ['Fixture tag'], location: { sheetId: 'people', row: i + 2 } })),
    households: [{ id: 'home', label: 'Fixture home', intervalMonths: 3, location: { sheetId: 'households', row: 2 } }],
    methods: [
      { id: 'person-email', ownerType: 'person', ownerId: 'a', kind: 'email', raw: 'a@example.invalid',
        normalizedKey: 'a@example.invalid', label: null, primary: true, location: { sheetId: 'people', row: 2, column: 3 } },
      { id: 'shared-email', ownerType: 'household', ownerId: 'home', kind: 'email', raw: 'shared@example.invalid',
        normalizedKey: 'shared@example.invalid', label: null, primary: false, location: { sheetId: 'methods', row: 2, column: 4 } }
    ], tags: [] };
  const selected: Extract<SheetAuthority, { contract: 'v2' }> = { ...expected, contract: 'v2', revision: snapshot.revision,
    sourceDigest: snapshot.sourceDigest, layout: { pins, views: { connections: pin('connections'), activity: pin('activity') } } };
  saveSheetAuthority(location, { expected, selected, snapshot });
  const refreshMembership = () => {
    const changed = { ...snapshot, revision: 2, sourceDigest: hash('next snapshot'),
      people: snapshot.people.map(person => person.id === 'b' ? { ...person, householdId: null } : person) };
    saveSheetAuthority(location, { expected: selected,
      selected: { ...selected, sourceDigest: changed.sourceDigest, revision: changed.revision }, snapshot: changed });
  };
  const transfer = (entries: DecisionTransfer['entries'], operations: DecisionOperation[] = []): DecisionTransfer =>
    ({ schemaVersion: 2, dataClass: 'synthetic', workbookId, entries, operations });
  const projection = (person?: string) => readDashboardProjection(location, materializeDashboard(location, window, person));
  return { location, legacy, original, save, transfer, projection, refreshMembership };
}

test('decision import preserves legacy bytes, exact reviewed mappings, prior targets and idempotent correction chains', t => {
  const f = fixture(t);
  const [a] = f.original.contacts;
  const reach = `${LEGACY_REACH}${legacyReachId(f.original.namespace, tab, 'household', 'home')}`;
  const draft = LEGACY_DRAFT + JSON.stringify([workbookId, tab, a.id]);
  const skip = LEGACY_SKIP + JSON.stringify([workbookId, tab, 'b']);
  const orphan = LEGACY_REACH + hash('unknown');
  const exactTag = chartTag(a.displayName, a.sourceKey);
  const entries = { [reach]: snooze, [draft]: '{"base":[],"tags":["Fixture draft"]}', [skip]: '1', [orphan]: snooze,
    [LEGACY_CHART]: JSON.stringify({ hide: [exactTag, 'opaque'], show: [], combine: [['opaque', exactTag]] }) };
  const initial = f.transfer(entries);
  const input = f.save('decision.json', JSON.stringify(initial));
  const request = { ...f.location, input, legacy: f.legacy, reviewedGraph: [exactTag] };
  const wrong = legacyBytes('Renamed tab');
  assert.throws(() => importDecisionTransfer({ ...request, legacy: { file: f.save('wrong.json', wrong), digest: hash(wrong) } }),
    { code: 'decision_directory_mismatch' });
  const receipt = importDecisionTransfer(request);
  assert.deepEqual(importDecisionTransfer(request), receipt);
  const different = Buffer.from(legacyBytes(tab).toString().replace('Synthetic A', 'Different reviewed bytes'));
  assert.throws(() => importDecisionTransfer({ ...request, legacy: { file: f.save('different.json', different), digest: hash(different) } }),
    { code: 'decision_directory_mismatch' });
  assert.deepEqual(readDecisionTransfer(f.location, receipt.digest), initial);
  const canonical = saveDecisionTransfer(f.location, receipt.digest, 'roundtrip', retention);
  const replay = importDecisionTransfer({ ...request, input: canonical });
  const reexport = saveDecisionTransfer(f.location, replay.digest, 'roundtrip-replay', retention);
  assert.deepEqual(fs.readFileSync(path.join(f.location.root, reexport)), fs.readFileSync(path.join(f.location.root, canonical)));
  const reordered = JSON.stringify({ until: '2026-04-01', kind: 'snoozed', on: '2026-03-01' });
  importDecisionTransfer({ ...request, input: f.save('same-state.json', JSON.stringify(f.transfer({ [reach]: reordered }))),
    reviewedGraph: [] });
  const first = f.projection().decisions;
  assert.equal(first.orphans, 3); // unmatched reach key, opaque hide tag and opaque combine
  assert.deepEqual(first.entries[reach].sort(), [snooze, reordered].sort());
  const chart = first.legacyHeads.find(op => op.action === 'chart');
  assert.ok(chart?.value);
  assert.deepEqual(JSON.parse(chart.value).hide, [chartTag('', dashboardChartKey('a'))]);
  assert.deepEqual(first.legacyHeads.find(op => op.action === 'draft')?.target, ['draft', 'a']);
  assert.deepEqual(first.legacyHeads.find(op => op.action === 'skip')?.target, ['skip', 'b']);
  const base = first.legacyHeads.find(op => op.target[0] === 'household');
  assert.ok(base);
  const clear: DecisionOperation = { ...base, id: opId(1), previous: base.id, action: 'return', value: null, on: '2026-03-21', zone: 'UTC' };
  const undo: DecisionOperation = { ...clear, previous: clear.id, id: opId(2), action: 'undo', value: base.value };
  const correction = f.save('correction.json', JSON.stringify(f.transfer({}, [clear, undo])));
  const repaired = importDecisionTransfer({ ...f.location, input: correction });
  const invalid = f.save('conflict.json', JSON.stringify(f.transfer({}, [{ ...clear, value: null, on: '2026-03-22' }])));
  assert.throws(() => importDecisionTransfer({ ...f.location, input: invalid }), { code: 'decision_conflict' });
  assert.equal(readInteractionStore(f.location, tx => tx.metadata.generation), repaired.generation);
  f.refreshMembership();
  const next = f.projection().decisions;
  assert.deepEqual(next.heads.find(op => op.action === 'undo'), undo);
  assert.equal(next.priorTargets, 1);
  checkInteractionStore(f.location);
});

function syntheticDirect(t: ReturnType<typeof fixture>) {
  writeInteractionStore(t.location, tx => {
    addScope(tx, 'account-scope', 'account');
    tx.prepare(`INSERT INTO source_accounts VALUES('account','account-scope','messenger','synthetic')`).run();
    tx.prepare(`INSERT INTO source_identities(id,scope_id,account_id,namespace,native_key)
      VALUES('peer','account-scope','account','fixture','peer')`).run();
    tx.prepare(`INSERT INTO identity_bindings(id,scope_id,identity_id,person_id,review_ref)
      VALUES('review','account-scope','peer','a','synthetic')`).run();
    for (const [index, count] of [24, 10].entries()) {
      const id = `snapshot-${index}`;
      addScope(tx, id, 'import', ['account-scope']);
      tx.prepare(`INSERT INTO imports VALUES(?,?,'account','fixture','fixture','1',?,NULL,NULL,?,
        'partial','{}','[]','{}',?,?,?)`).run(id, id, hash(id), time, retention.retentionBasis, retention.expiresAt, tx.metadata.generation + 1);
      for (let i = 1; i <= count + 1; i++) {
        const key = `${id}/${i}`, date = `2026-03-${String(index ? i + 15 : i).padStart(2, '0')}T12:00:00.000Z`;
        const kind = i > count ? 'group' : 'direct';
        tx.prepare(`INSERT INTO observations(id,scope_id,account_id,import_id,shard_key,record_key,revision_key,record_type,
          sender_id,provenance_ref,classification,direction,time_precision,occurred_at)
          VALUES(?,?,'account',?,'part',?,'1','message','peer','fixture',?,'incoming','instant',?)`).run(key, id, id, key, kind, date);
        tx.prepare(`INSERT INTO events(id,account_id,sender_id,event_type,classification,direction,time_precision,occurred_at)
          VALUES(?,'account','peer','message',?,'incoming','instant',?)`).run(key, kind, date);
        tx.prepare(`INSERT INTO event_evidence VALUES(?,?,'account',?)`).run(key, key, id);
      }
    }
  });
}

test('static publication reads a bounded direct summary, not overlapping or group events', t => {
  const f = fixture(t);
  syntheticDirect(f);
  const first = f.projection();
  assert.equal(first.history, null);
  assert.throws(() => materializeDashboard(f.location, { ...window, start: '2025-01-01T00:00:00.000Z' }),
    { code: 'dashboard_budget_exhausted' });
  assert.deepEqual(first.direct.map(row => [row.importId, row.personId, row.days, row.lastDay]),
    [['snapshot-0', 'a', 24, '2026-03-24']]);
  assert.equal(f.projection('a').history.days.length, 20);
  const published = publishStoreDashboard(f.location, window, retention, 'a');
  const html = fs.readFileSync(published.entry, 'utf8'), folder = path.dirname(published.entry);
  assert.ok(html.includes(scriptHash(DECISION_TRANSFER_SCRIPT)));
  assert.match(html, /connect-src 'none'/);
  assert.match(fs.readFileSync(path.join(folder, 'people.html'), 'utf8'), /Shared household methods/);
  const activity = fs.readFileSync(path.join(folder, 'activity.html'), 'utf8');
  assert.match(activity, /at least 24 direct day/);
  assert.doesNotMatch(activity, /snapshot-1|part\/|occurred_at|2026-03-25/);
  assert.equal(readInteractionStore(f.location, tx => tx.prepare(`SELECT relative_path FROM private_artifacts
    WHERE kind='dashboard' AND disposition='retained' AND scope_id=?`).all(published.generation)).length, 5);
  const denied = { ...retention, dataClass: 'private', get root(): string { throw new Error('opened private path'); }, input: 'private.json' };
  assert.throws(() => importDecisionTransfer(denied), { code: 'private_v2_workflow_disabled' });
  assert.throws(() => publishStoreDashboard(denied, window, retention), { code: 'private_v2_workflow_disabled' });
});

test('a failed browser write cannot pause a household member; only matching regenerated acknowledgements clear pending', () => {
  const storage = new Map<string, string>();
  const base: DecisionAcknowledgements = { generation: 1, workbookId, entries: {}, operations: [], heads: [], legacyHeads: [],
    legacyTab: tab, priorTargets: 0, orphans: 0 };
  type Bridge = { save: (target: DecisionOperation['target'], action: string, value: string, on: string, zone: string) => boolean;
    all: () => DecisionOperation[] };
  let blocked = true;
  const browser = (ack: DecisionAcknowledgements) => {
    const status = { textContent: '' }, runtime: { heartbeatDecisions?: Bridge; addEventListener(): void } = { addEventListener() {} };
    const nodes = { 'decision-transfer-data': { textContent: JSON.stringify({ workbookId, acknowledgements: ack }),
      closest: () => ({ classList: { toggle() {}, add() {} } }) },
    'decision-transfer-status': status, 'decision-transfer-export': { addEventListener() {} } };
    vm.runInNewContext(DECISION_TRANSFER_SCRIPT, { window: runtime, TextEncoder, crypto: { randomUUID: () => opId(1) },
      document: { getElementById: (id: keyof typeof nodes) => nodes[id], addEventListener() {} },
      localStorage: { get length() { return storage.size; }, key: (i: number) => [...storage.keys()][i],
        getItem: (k: string) => storage.get(k) ?? null, setItem(k: string, v: string) { if (blocked) throw new Error('quota'); storage.set(k, v); } } });
    const bridge = runtime.heartbeatDecisions;
    assert.ok(bridge);
    return { status, bridge };
  };
  const target: DecisionOperation['target'] = ['household', 'home', ['a', 'b'], ['a']];
  const first = browser(base);
  assert.equal(first.bridge.save(target, 'snooze', snooze, '2026-03-01', 'UTC'), false);
  assert.equal(first.bridge.all().length, 0);
  blocked = false;
  assert.equal(first.bridge.save(target, 'snooze', snooze, '2026-03-01', 'UTC'), true);
  assert.match(first.status.textContent, /1 local change/);
  const [op] = first.bridge.all();
  const regenerated = browser({ ...base, generation: 2, operations: [op], heads: [op] });
  assert.match(regenerated.status.textContent, /No unacknowledged/);
  assert.equal(storage.size, 1);
  const unequal = { ...op, on: '2026-03-02' };
  assert.match(browser({ ...base, operations: [unequal], heads: [unequal] }).status.textContent, /Conflicting drafts/);
  const data: ReachOutData = { namespace: workbookId, timeZone: 'UTC', storeBacked: true,
    candidates: [{ id: 'home', label: 'Household', members: ['a', 'b'].map(id => ({
      id, name: id, samples: [], filters: [], methods: [], direct: [], tags: ['Fixture tag'] })) }] };
  const [row] = reachOutQueue(data, {}, '2026-03-02', {}, { paused: new Set(target[3]) });
  assert.deepEqual(row.review, { a: 'Paused by a saved decision', b: 'Reconnect idea' });
});
