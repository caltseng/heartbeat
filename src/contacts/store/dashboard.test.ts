import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test, { type TestContext } from 'node:test';
import vm from 'node:vm';
import { hash, scriptHash } from '../core/lib.ts';
import type { PeriodRequest } from '../core/period.ts';
import { runBrowserChecks, tempFolder } from '../dev/fixtures.ts';
import { fixtureZip } from '../dev/meta-zip-fixture.ts';
import { chartTag, dashboardChartKey, LEGACY_CHART, LEGACY_DRAFT, LEGACY_REACH, LEGACY_SKIP, legacyReachId,
  type ChartChoices, type DecisionAcknowledgements, type DecisionOperation, type DecisionTransfer } from '../model/decision-keys.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { HOUSEHOLDS_TAB } from '../model/sheet-tables.ts';
import type { connectionData } from '../preview/connection-network.ts';
import { DECISION_TRANSFER_SCRIPT } from '../preview/decision-transfer-panel.ts';
import { STORE_REACH_OUT_SCRIPT } from '../preview/reach-out-panel.ts';
import { FRESHNESS_SCRIPT } from '../preview/source-freshness.ts';
import { CHART_PREFERENCES_SCRIPT } from '../preview/chart-preferences.ts';
import { renderStoreDashboard } from '../preview/store-dashboard.ts';
import { reachOutQueue, type ReachOutData, type ReachOutMember } from '../preview/reach-out.ts';
import { collect } from '../review/collect.ts';
import { saveSheetAuthority } from '../sheet/v2-cache.ts';
import { columnsFor, type Table } from '../sheet/v2-workbook.ts';
import type { DirectorySnapshot } from '../sheet/v2-directory.ts';
import type { SheetAuthority } from '../sheet/v2-sync.ts';
import { importNativeMeta } from '../sources/native-meta.ts';
import { convert } from '../sources/whatsapp.ts';
import { materializeDashboard, readDashboardProjection } from './dashboard-summary.ts';
import { importDecisionTransfer, readDecisionTransfer, saveDecisionTransfer } from './decision-transfer.ts';
import { publishStoreDashboard } from './dashboard-publication.ts';
import { addScope, checkInteractionStore, createInteractionStore, inspectStoreRetention, readInteractionStore,
  writeInteractionStore } from './interaction-store.ts';
import { migrateLegacy } from './legacy-migration.ts';
import { purgeStoreScope } from './scope-purge.ts';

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

function fixture(t: TestContext, sameNames = false) {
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
    people: ['a', 'b'].map((id, i) => ({ id, name: sameNames ? 'Synthetic Peer' : `Synthetic ${id.toUpperCase()}`, householdId: 'home', isSelf: false,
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
  const refreshMembership = (isSelf = false) => {
    const changed = { ...snapshot, revision: 2, sourceDigest: hash('next snapshot'),
      people: snapshot.people.map(person => person.id === 'b' ? { ...person, householdId: null, isSelf } : person) };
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
  const undo: DecisionOperation = { ...clear, previous: clear.id, id: opId(2), action: 'undo', value: base.value, zone: null };
  const correction = f.save('correction.json', JSON.stringify(f.transfer({}, [clear, undo])));
  const repaired = importDecisionTransfer({ ...f.location, input: correction });
  const invalid = f.save('conflict.json', JSON.stringify(f.transfer({}, [{ ...clear, value: null, on: '2026-03-22' }])));
  assert.throws(() => importDecisionTransfer({ ...f.location, input: invalid }), { code: 'decision_conflict' });
  assert.equal(readInteractionStore(f.location, tx => tx.metadata.generation), repaired.generation);
  f.refreshMembership(true);
  const next = f.projection().decisions;
  assert.deepEqual(next.heads.find(op => op.action === 'undo'), undo);
  assert.equal(next.priorTargets, 1);
  const returnToQueue = { ...clear, id: opId(3), previous: undo.id };
  const savedSkip: DecisionOperation = { id: opId(4), previous: null, target: ['skip', 'a'],
    action: 'skip', value: '1', on: null, zone: null };
  const transfer = (file: string, operation: DecisionOperation) => ({ ...f.location,
    input: f.save(file, JSON.stringify(f.transfer({}, [operation, savedSkip]))) });
  assert.throws(() => importDecisionTransfer(transfer('wrong-target.json', { ...returnToQueue,
    target: ['household', 'home', ['a'], ['a']] })), { code: 'decision_conflict' });
  importDecisionTransfer(transfer('return-prior-target.json', returnToQueue));
  const returned = f.projection().decisions;
  assert.equal(returned.priorTargets, 0);
  assert.deepEqual(returned.heads, [returnToQueue, savedSkip]);
  const restore = { ...undo, id: opId(5), previous: returnToQueue.id };
  importDecisionTransfer(transfer('undo-prior-target.json', restore));
  const restored = f.projection().decisions;
  assert.equal(restored.priorTargets, 1);
  assert.deepEqual(restored.heads, [restore, savedSkip]);
  checkInteractionStore(f.location);
});

test('decision transfer persists a completed tag review and its reopening through dashboard rebuilds', t => {
  const f = fixture(t);
  const done: DecisionOperation = { id: opId(1), previous: null, target: ['tag-review', 'a'],
    action: 'tag-review', value: 'done', on: null, zone: null };
  const reopened: DecisionOperation = { ...done, id: opId(2), previous: done.id, value: 'reopened' };
  const importReview = (name: string, review: DecisionOperation) => importDecisionTransfer({ ...f.location,
    input: f.save(name, JSON.stringify(f.transfer({}, [review]))) });
  const receipt = importReview('done.json', done);
  assert.deepEqual(readDecisionTransfer(f.location, receipt.digest).operations, [done]);
  assert.deepEqual(f.projection().decisions.heads, [done]);
  importReview('reopened.json', reopened);
  assert.deepEqual(f.projection().decisions.heads, [reopened]);
});

test('store-backed All tags does not treat matching values as confirmed changes', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const f = fixture(t);
  const draft: DecisionOperation = { id: opId(1), previous: null, target: ['draft', 'a'],
    action: 'draft', value: JSON.stringify({ base: [], tags: ['Fixture tag'] }), on: null, zone: null };
  importDecisionTransfer({ ...f.location, input: f.save('matching-draft.json', JSON.stringify(f.transfer({}, [draft]))) });
  const published = publishStoreDashboard(f.location, window, retention);
  const triage = pathToFileURL(path.join(path.dirname(published.entry), 'triage.html')).href + '#friendship-tags';
  runChecks(path.join(f.location.root, 'matching-draft-browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:390px;height:844px;border:0';
frame.onload=()=>{
 const doc=frame.contentDocument,$=id=>doc.getElementById(id);
 $('tag-queue-drafts').click();
 const message=$('tag-state').textContent;
 finishBrowserCheck({matchingDraft:$('tag-contact').textContent==='Synthetic A'&&
   message==='Matching Sheet value, but change not confirmed.',
   canDiscard:
   !$('tag-revert').disabled&&$('tag-keep').hidden});
};
frame.src=${JSON.stringify(triage)};document.body.append(frame);`);
});

test('historical tab decisions need a reviewed exact snapshot and keep their original keys', t => {
  const f = fixture(t), oldTab = 'Original title', bytes = legacyBytes(oldTab), [a] = f.original.contacts;
  const reach = `${LEGACY_REACH}${legacyReachId(f.original.namespace, oldTab, 'person', a.sourceKey)}`;
  const skip = LEGACY_SKIP + JSON.stringify([workbookId, oldTab, a.id]);
  const request = { ...f.location, input: f.save('old-decisions.json', JSON.stringify(f.transfer({ [reach]: snooze, [skip]: '1' }))),
    legacy: { file: f.save('historical.json', bytes), digest: hash(bytes) } };
  assert.throws(() => importDecisionTransfer(request), { code: 'decision_directory_mismatch' });
  importDecisionTransfer({ ...request, legacy: { ...request.legacy, reviewedHistoricalTab: oldTab } });
  const draft = LEGACY_DRAFT + JSON.stringify([workbookId, tab, a.id]);
  const currentSkip = LEGACY_SKIP + JSON.stringify([workbookId, tab, a.id]);
  const earlierSkip = f.projection().decisions.legacyHeads.find(op => op.action === 'skip');
  const draftValue = '{"tags":["Current title draft"],"base":[]}';
  importDecisionTransfer({ ...f.location, legacy: f.legacy,
    input: f.save('current-decisions.json', JSON.stringify(f.transfer({ [draft]: draftValue, [currentSkip]: '1' }))) });
  const ack = f.projection().decisions;
  assert.deepEqual(ack.legacyHeads.map(op => op.target).sort(), [['draft', a.id], ['person', a.id], ['skip', a.id]]);
  assert.deepEqual(ack.entries, { [reach]: [snooze], [skip]: ['1'], [draft]: [draftValue], [currentSkip]: ['1'] });
  assert.deepEqual(ack.legacyHeads.find(op => op.action === 'skip'), earlierSkip);
  const currentReach = LEGACY_REACH + legacyReachId(f.original.namespace, tab, 'person', a.sourceKey);
  importDecisionTransfer({ ...f.location, legacy: f.legacy,
    input: f.save('colliding-target.json', JSON.stringify(f.transfer({ [currentReach]: snooze.replace('04-01', '05-01') }))) });
  const unresolved = f.projection().decisions;
  assert.equal(unresolved.legacyHeads.some(op => op.target[0] === 'person'), false);
  assert.equal(unresolved.orphans, 2);
  const anotherValue = snooze.replace('04-01', '06-01');
  importDecisionTransfer({ ...f.location, legacy: f.legacy,
    input: f.save('ambiguous-tab-value.json', JSON.stringify(f.transfer({ [currentReach]: anotherValue }))) });
  const stillUnresolved = f.projection().decisions;
  assert.equal(stillUnresolved.legacyHeads.some(op => op.target[0] === 'person'), false);
  assert.equal(stillUnresolved.orphans, 2);
  assert.deepEqual(stillUnresolved.entries[reach], [snooze]);
  assert.deepEqual(stillUnresolved.entries[currentReach], [snooze.replace('04-01', '05-01'), anotherValue]);
});

function syntheticDirect(t: ReturnType<typeof fixture>, olderMonth = false, year = 2026) {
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
      for (let i = 1; i <= count + (index ? 2 : 1); i++) {
        const alternate = index === 1 && i === count + 1;
        const key = `${id}/${i}`, date = alternate ? `${year}-03-29T18:01:07.000Z` :
          olderMonth && index === 0 && i === 1 ? `${year}-02-28T12:00:00.000Z` :
          `${year}-03-${String(index ? Math.min(29, i + 19) : i).padStart(2, '0')}T${i > count ? '23' : '12'}:00:00.000Z`;
        const kind = i > count && !alternate ? 'group' : 'direct';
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
  syntheticDirect(f, true);
  const period = { ...window, start: '2026-02-28T00:00:00.000Z' };
  const first = readDashboardProjection(f.location, materializeDashboard(f.location, period));
  assert.equal(first.history, null);
  assert.throws(() => materializeDashboard(f.location, { ...window, start: '2025-01-01T00:00:00.000Z' }),
    { code: 'dashboard_budget_exhausted' });
  assert.deepEqual(first.direct.map(row => [row.importId, row.personId, row.days, row.lastDay, row.latestDay]),
    [['snapshot-0', 'a', 24, '2026-03-24', '2026-03-29']]);
  assert.equal(first.direct[0].latestAt, '2026-03-29T18:01:07.000Z');
  assert.deepEqual(first.monthlyDirect, [
    ['a', 'messenger', '2026-02-28'], ['a', 'messenger', '2026-03-29', '2026-03-29T18:01:07.000Z']
  ]);
  assert.equal(f.projection('a').history.days.length, 20);
  const published = publishStoreDashboard(f.location, period, retention, 'a');
  const html = fs.readFileSync(published.entry, 'utf8'), folder = path.dirname(published.entry);
  assert.ok(html.includes(scriptHash(DECISION_TRANSFER_SCRIPT)));
  assert.match(html, /connect-src 'self'/);
  assert.match(html, /data-workspace-page="home"[^]*id="home-greeting"/);
  const queue: ReachOutData = pageData(html, 'reach-out-data');
  const [household] = queue.candidates;
  assert.deepEqual(reachOutQueue(queue, {}, '2026-04-08'), []);
  assert.equal(reachOutQueue({ ...queue, candidates: [{ ...household, members: household.members.map(member => member.id === 'a'
    ? { ...member, direct: [{ ...member.direct[0], day: '2026-03-24' }] } : member) }] }, {}, '2026-04-08')[0].review.a,
  'Usual-contact review');
  assert.match(fs.readFileSync(path.join(folder, 'people.html'), 'utf8'), /Shared household methods/);
  const activity = fs.readFileSync(path.join(folder, 'activity.html'), 'utf8');
  assert.match(activity, /data-activity-day="2026-02-28"><h2><time datetime="2026-02-28">[^]*?<strong title="Synthetic A">Synthetic A<\/strong>/);
  assert.match(activity, /at least 24 one-to-one day/);
  assert.match(activity, /<td>Mar 29, 2026<\/td>/);
  assert.doesNotMatch(activity, /snapshot-1|part\/|occurred_at|2026-03-25/);
  assert.equal(readInteractionStore(f.location, tx => tx.prepare(`SELECT relative_path FROM private_artifacts
    WHERE kind='dashboard' AND disposition='retained' AND scope_id=?`).all(published.generation)).length, 8);
  const denied = { ...retention, dataClass: 'private', get root(): string { throw new Error('opened private path'); }, input: 'private.json' };
  assert.throws(() => importDecisionTransfer(denied), { code: 'private_v2_workflow_disabled' });
  assert.throws(() => publishStoreDashboard(denied, window, retention), { code: 'private_v2_workflow_disabled' });
});

test('Reach out uses cadence outside the selected dashboard period', t => {
  const f = fixture(t);
  syntheticDirect(f);
  const end = '2026-03-31T00:00:00.000Z';
  const period = { ...window, start: time, end, asOf: end };
  const published = publishStoreDashboard(f.location, period, retention);
  const projection = readDashboardProjection(f.location, published.generation);
  assert.deepEqual(projection.direct, []);
  const queue: ReachOutData = pageData(fs.readFileSync(published.entry, 'utf8'), 'reach-out-data');
  const [row] = reachOutQueue(queue, {}, '2026-04-20');
  assert.equal(row.reason, 'Usually every day');
  assert.equal(row.evidence, 'Last contacted Mar 29 on Messenger');
  const historical = publishStoreDashboard(f.location, {
    ...window, start: '2026-02-01T00:00:00.000Z', end: window.start, asOf: end
  }, retention);
  assert.deepEqual(readDashboardProjection(f.location, historical.generation).direct, []);
  const historicalQueue: ReachOutData = pageData(fs.readFileSync(historical.entry, 'utf8'), 'reach-out-data');
  assert.deepEqual(reachOutQueue(historicalQueue, {}, '2026-04-20'), reachOutQueue(queue, {}, '2026-04-20'));
});

test('Reach out keeps older retained contact dates without treating them as cadence', t => {
  const f = fixture(t);
  syntheticDirect(f, false, 2022);
  const published = publishStoreDashboard(f.location, window, retention);
  const queue: ReachOutData = pageData(fs.readFileSync(published.entry, 'utf8'), 'reach-out-data');
  const [row] = reachOutQueue(queue, {}, '2026-04-20');
  assert.equal(row.category, 'reconnect');
  assert.equal(row.longLost, true);
  assert.equal(row.evidence, 'Last contacted Mar 2022 on Messenger');
});

test('a Facebook Accounts Center archive reaches the published Messenger filter and badge', async t => {
  const f = fixture(t);
  writeInteractionStore(f.location, tx => {
    addScope(tx, 'facebook-messenger-scope', 'account');
    tx.prepare(`INSERT INTO source_accounts VALUES('fb','facebook-messenger-scope','messenger','fixture')`).run();
  });
  const archive = fixtureZip([{ name: 'your_facebook_activity/messages/archived_threads/peer/message_1.json',
    data: JSON.stringify({
      participants: [{ id: 'owner' }, { id: 'peer' }], thread_type: 'Regular', thread_id: 'thread-peer',
      messages: [{ message_id: 'message-peer', timestamp_ms: Date.UTC(2026, 2, 29, 12), sender_id: 'peer', recipient_ids: ['owner'] }]
    }) }]);
  const imported = await importNativeMeta({ ...f.location, archive: f.save('facebook.zip', archive), archiveDigest: hash(archive),
    accountId: 'fb', profile: 'facebook-accounts-center-v1', observedAt: time,
    threads: [{ thread: 'archived_threads/peer', reviewDigest: hash('facebook-peer-review'),
      historicalRecipients: { from: window.start, until: time },
      members: [{ slot: 'owner', nativeId: 'owner', selfAccountId: 'fb' }, { slot: 'peer', nativeId: 'peer', personId: 'a' }] }] });
  const projection = f.projection('a');
  assert.deepEqual(projection.direct.map(row => [row.personId, row.platform, row.importId, row.days]),
    [['a', 'messenger', imported.id, 1]]);
  assert.ok(projection.sources.some(row => row.id === imported.id && row.profile === 'facebook-accounts-center-v1'));
  const published = publishStoreDashboard(f.location, window, retention, 'a');
  const html = fs.readFileSync(path.join(path.dirname(published.entry), 'connections.html'), 'utf8');
  const model: ReturnType<typeof connectionData> = pageData(html, 'connections-data');
  assert.deepEqual(model.nodes.find(row => row.editKey === dashboardChartKey('a'))?.platforms, ['messenger']);
  assert.match(html, /data-platform-filter value="messenger" aria-label="Messenger" checked><span class="ui-chip ui-chip-plain">[^<]*<svg[^>]*><use href="#badge-messenger"/);
  assert.doesNotMatch(html, /data-platform-filter value="instagram"/);
  assert.match(fs.readFileSync(path.join(path.dirname(published.entry), 'sources.html'), 'utf8'),
    /Facebook Accounts Center candidate export/);
});

test('exported WhatsApp and native Instagram stay distinct through the published Connections chart', async t => {
  const f = fixture(t, true), marker = 'SYNTHETIC-BODY-NOT-CHART-EVIDENCE';
  syntheticDirect(f);
  writeInteractionStore(f.location, tx => {
    tx.prepare(`UPDATE imports SET observed_at='2026-03-29T23:00:00.000Z' WHERE id='snapshot-1'`).run();
    addScope(tx, 'instagram-account-scope', 'account');
    tx.prepare(`INSERT INTO source_accounts VALUES('ig','instagram-account-scope','instagram','fixture')`).run();
  });
  const instagramThreads = ['a', 'b', 'unreviewed'];
  const archive = fixtureZip(instagramThreads.map(id => ({
    name: `your_instagram_activity/messages/inbox/${id}/message_1.json`,
    data: JSON.stringify({
      participants: [{ id: `peer-${id}`, name: 'Synthetic Peer' }, { id: 'self', name: 'Owner' }],
      thread_type: 'Regular', thread_id: `thread-${id}`,
      messages: [{ message_id: `message-${id}`, timestamp_ms: Date.UTC(2026, 2, 29, 12), sender_id: `peer-${id}`,
        recipient_ids: ['self'], content: marker }]
    })
  })));
  await importNativeMeta({ ...f.location, archive: f.save('instagram.zip', archive), archiveDigest: hash(archive),
    accountId: 'ig', profile: 'instagram-accounts-center-v1', observedAt: time,
    threads: instagramThreads.slice(0, 2).map(id => ({
      thread: `inbox/${id}`, reviewDigest: hash(id), historicalRecipients: { from: window.start, until: time },
      members: [{ slot: 'owner', nativeId: 'self', selfAccountId: 'ig' }, { slot: 'peer', nativeId: `peer-${id}`, personId: id }]
    })) });
  const waSource = (kind: 'direct' | 'group', index: number, body = marker, suffix = '') => {
    const wallTime = `2${index}/03/2026, 12:00:00`;
    const bytes = Buffer.from(`[${wallTime}] Synthetic Peer: ${body}\n`);
    const manifest = { schemaVersion: 1, dataClass: 'synthetic', profile: 'whatsapp-ios-txt-metadata-v1',
      producer: { platform: 'ios', appVersion: 'synthetic', osVersion: 'synthetic',
        locale: 'day-first-24h-seconds', exportOption: 'without-media', deviceRole: 'primary-phone' },
      account: `wa-${index}`, archive: { ref: 'archive', sha256: hash(bytes) }, ledgerRevision: 'review',
      period: window, retrievedAt: time,
      identities: [{ id: 'self', isSelf: true }, { id: 'peer-a', isSelf: false }],
      thread: { id: 'shared-id', kind, members: ['self', 'peer-a'], membershipEvidenceRef: 'review' },
      timeEvidence: { zone: 'America/Los_Angeles', evidenceRef: 'zone-review', clockVerified: true },
      rows: [{ startLine: 1, endLine: 1, kind: 'message', senderId: 'peer-a', senderLabel: 'Synthetic Peer', wallTime }] };
    if (!index) assert.throws(() => convert(bytes, { ...manifest, profile: 'unsupported' }), { code: 'unsupported_profile' });
    const { handoff } = convert(bytes, manifest);
    return { source: handoff.source, account: handoff.account, connector: handoff.connector,
      mode: 'metadata-import' as const, input: f.save(`wa-${index}${suffix}.json`, JSON.stringify(handoff)) };
  };
  const migrate = (output: string, sources: ReturnType<typeof waSource>[]) => {
    const collected = collect({ schemaVersion: 1, dataClass: 'synthetic', period: window, output, sources }, f.location.root);
    assert.equal(collected.exitCode, 2);
    for (const report of collected.manifest.sources) {
      assert.equal(report.status, 'partial');
      assert.equal(report.paginationComplete, true);
      assert.equal(report.error, undefined);
    }
    const bytes = fs.readFileSync(collected.file), digest = hash(bytes);
    const relativePath = f.save(`heartbeat-original-${digest}.json`, bytes);
    migrateLegacy({ ...f.location, sources: [{ kind: 'collection', relativePath, digest }] });
  };
  migrate('collection', [waSource('direct', 0), waSource('group', 1)]);
  const projection = f.projection('a');
  assert.deepEqual(projection.direct.map(row => [row.personId, row.platform]).sort(), [
    ['a', 'instagram'], ['a', 'messenger'], ['b', 'instagram']
  ]);
  assert.deepEqual(projection.whatsapp?.map(row => [row.kind, row.latest]), [
    ['group', '2026-03-21T19:00:00.000Z'], ['text', '2026-03-20T19:00:00.000Z']
  ]);
  const published = publishStoreDashboard(f.location, window, retention, 'a');
  const folder = path.dirname(published.entry), connections = path.join(folder, 'connections.html');
  const html = fs.readFileSync(connections, 'utf8');
  const model: ReturnType<typeof connectionData> = pageData(html, 'connections-data');
  const people = model.nodes.filter(row => row.kind === 'direct');
  assert.equal(new Set(people.map(row => row.label)).size, 1);
  assert.equal(new Set(people.map(row => row.editKey)).size, 2);
  assert.deepEqual(people.find(row => row.editKey === dashboardChartKey('a'))?.platforms.sort(), ['instagram', 'messenger']);
  assert.equal(people.find(row => row.editKey === dashboardChartKey('a'))?.ring, 'week', 'Mar 29 is one day before the Mar 30 build day');
  assert.deepEqual(model.groups.map(group => group.platforms), [['whatsapp']]);
  assert.equal(model.chats.filter(chat => chat.platform === 'whatsapp').every(chat =>
    chat.kind !== 'one-to-one' && chat.members.length === 0), true);
  for (const [platform, label] of [['instagram', 'Instagram'], ['whatsapp', 'WhatsApp'], ['messenger', 'Messenger']]) {
    assert.match(html, new RegExp(`data-platform-filter value="${platform}" aria-label="${label}" checked><span class="ui-chip ui-chip-plain"><svg[^>]*><use href="#badge-${platform}"`));
  }
  const sources = fs.readFileSync(path.join(folder, 'sources.html'), 'utf8');
  const activity = fs.readFileSync(path.join(folder, 'activity.html'), 'utf8');
  const sheetCard = sources.match(/<article[^>]* id="source-google-sheets"[^]*?<\/article>/)[0];
  assert.match(sheetCard, new RegExp(`Last refresh <time datetime="${time}">`));
  assert.match(sheetCard, /<summary class="ui-disclosure">How to refresh<\/summary>[^]*?<ol class="import-steps">/);
  assert.match(sheetCard, /<summary class="ui-disclosure">Technical details<\/summary>[^]*?<strong>Unknown<\/strong> coverage/);
  assert.match(sources, /Instagram native exports/);
  assert.match(sources, /WhatsApp saved exports/);
  assert.match(activity, /<summary class="ui-disclosure">WhatsApp activity<\/summary><p>People unknown · Partial history<\/p>/);
  assert.doesNotMatch(html + activity + sources, new RegExp(marker));
  const runChecks = runBrowserChecks(t);
  runChecks?.(path.join(folder, 'export-filter-browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:900px';
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow;
await win.heartbeatConnectionsReady;
const chart=JSON.parse(doc.getElementById('connections-data').textContent);
const mixed=chart.nodes.find(n=>n.platforms.length===2),other=chart.nodes.find(n=>n.kind==='direct'&&n.id!==mixed.id);
const wa=chart.nodes.find(n=>n.kind==='text'),group=chart.groups[0];
const node=n=>doc.querySelector('[data-network-node="'+n.id+'"]');
const toggle=(p,on)=>{const c=doc.querySelector('[data-platform-filter][value="'+p+'"]');c.checked=on;c.dispatchEvent(new win.Event('change'));};
const checks={all:!!(node(mixed)&&node(other)&&node(wa)&&node(group))};
toggle('messenger',false);toggle('whatsapp',false);
node(mixed).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
checks.instagram=!!node(other)&&!node(wa)&&!node(group)&&doc.getElementById('connection-platforms').textContent==='Instagram'&&
  /^Last contacted Mar 29(?:, 2026)? on Instagram$/.test(doc.getElementById('connection-summary').textContent);
checks.plainDetails=doc.querySelector('#connection-about summary').textContent==='Contact details'&&
  doc.getElementById('connection-data-note').hidden&&
  !/\\b(?:snapshot|export|import|rebuild)\\b/i.test(doc.getElementById('connection-summary').textContent);
toggle('instagram',false);toggle('whatsapp',true);
checks.whatsapp=!!node(wa)&&!!node(group)&&!node(mixed)&&!node(other);
toggle('messenger',true);
checks.combined=!!node(wa)&&!!node(mixed)&&!node(other);
checks.lineChoiceUnchanged=doc.querySelector('[data-line-filter][value="direct"]').checked;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(connections).href)};document.body.append(frame);`);
  migrate('independent-overlap', [waSource('direct', 0, 'Different synthetic export bytes', '-overlap')]);
  assert.deepEqual(f.projection().whatsapp?.map(row => [row.kind, row.latest]), [['group', '2026-03-21T19:00:00.000Z']]);
});

test('browser dates a known WhatsApp contact from build day without a source snapshot', t => {
  const runChecks = runBrowserChecks(t); if (!runChecks) return;
  const f = fixture(t), file = path.join(f.location.root, 'build-age.html');
  const pages = renderStoreDashboard('synthetic', { ...f.projection(), whatsapp: [{
    id: 'synthetic-wa', kind: 'text', latest: '2026-03-25T19:00:00.000Z', retrievedAt: null
  }] });
  fs.writeFileSync(file, pages['connections.html']);
  runChecks(path.join(f.location.root, 'build-age-browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:900px;border:0';
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow;
await win.heartbeatConnectionsReady;
for(const filter of doc.querySelectorAll('[data-platform-filter]:checked'))if(filter.value!=='whatsapp')filter.click();
const findMark=()=>doc.querySelector('[data-network-node="thread-synthetic-wa"]');
const older=doc.getElementById('older-filter');if(older.checked)older.click();
const mark=findMark();
mark.dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
finishBrowserCheck({tooltip:mark.querySelector('title').textContent.includes('Contacted Mar 25'),
  summary:/^Last contacted Mar 25(?:, 2026)? on WhatsApp$/.test(doc.getElementById('connection-summary').textContent),
  buildAge:!!doc.querySelector('[data-network-band-label="week"]')&&!doc.querySelector('[data-network-band-label="unknown"]')});
};
frame.src=${JSON.stringify(pathToFileURL(file).href)};document.body.append(frame);`);
});

test('reviewed GroupMe participation reaches the dashboard but not direct cadence', async t => {
  const f = fixture(t), marker = 'SYNTHETIC-GROUPME-BODY-NOT-CHART-EVIDENCE';
  f.refreshMembership(true);
  writeInteractionStore(f.location, tx => {
    addScope(tx, 'groupme-account-scope', 'account');
    tx.prepare(`INSERT INTO source_accounts VALUES('gm','groupme-account-scope','groupme','fixture')`).run();
  });
  const at = Date.UTC(2026, 2, 29, 12) / 1000;
  const archive = fixtureZip([
    { name: '20_10/message.json', data: JSON.stringify([
      { id: '1', created_at: at - 3 * 86400, sender_type: 'user', sender_id: '20', recipient_id: '10', text: marker, name: marker }]) },
    { name: '30/conversation.json', data: JSON.stringify({ id: '30', name: marker,
      members: [{ user_id: '10' }, { user_id: '20', nickname: marker }, { user_id: '40' }] }) },
    { name: '30/message.json', data: JSON.stringify([
      { id: '2', created_at: at, sender_type: 'user', sender_id: '40', text: marker },
      { id: '3', created_at: at - 86400, sender_type: 'user', sender_id: '10', text: marker },
      { id: '4', created_at: at, sender_type: 'user', sender_id: '20', text: marker }]) },
    { name: '31/conversation.json', data: JSON.stringify({ id: '31',
      members: [{ user_id: '10' }, { user_id: '20' }, { user_id: '40' }] }) },
    { name: '31/message.json', data: JSON.stringify([{ id: '5', created_at: at, sender_type: 'user', sender_id: '20', text: marker }]) }
  ]);
  const members = [{ slot: 'owner', nativeId: '10', selfAccountId: 'gm', personId: 'b' },
    { slot: 'peer', nativeId: '20', personId: 'a' }];
  await importNativeMeta({ ...f.location, archive: f.save('groupme.zip', archive), archiveDigest: hash(archive),
    accountId: 'gm', profile: 'groupme-export-v1', retrievedAt: new Date(at * 1000).toISOString(),
    threads: [{ thread: '20_10', reviewDigest: hash('groupme'), historicalRecipients: { from: window.start, until: time },
      members }, ...['30', '31'].map(thread => ({ thread, reviewDigest: hash(thread), members }))] });
  const otherArchive = fixtureZip([
    { name: '32/conversation.json', data: JSON.stringify({ id: '32',
      members: [{ user_id: '10' }, { user_id: '20' }, { user_id: '40' }] }) },
    { name: '32/message.json', data: JSON.stringify([
      { id: '6', created_at: at, sender_type: 'user', sender_id: '10' },
      { id: '7', created_at: at, sender_type: 'user', sender_id: '20' }]) }
  ]);
  await importNativeMeta({ ...f.location, archive: f.save('groupme-unreviewed-owner.zip', otherArchive), archiveDigest: hash(otherArchive),
    accountId: 'gm', profile: 'groupme-export-v1', observedAt: time,
    threads: [{ thread: '32', reviewDigest: hash('32'), members: [members[1]] }] });
  const projection = f.projection();
  assert.deepEqual(projection.direct.map(row => [row.personId, row.platform, row.days, row.latestDay]),
    [['a', 'groupme', 1, '2026-03-26']]);
  assert.deepEqual(projection.groupDates?.map(row => [row.personId, row.platform, row.size, row.day, row.snapshot]),
    [['a', 'groupme', 3, '2026-03-28', '2026-03-29']]);
  const published = publishStoreDashboard(f.location, window, retention);
  const html = fs.readFileSync(path.join(path.dirname(published.entry), 'connections.html'), 'utf8');
  const sources = fs.readFileSync(path.join(path.dirname(published.entry), 'sources.html'), 'utf8');
  const people = fs.readFileSync(path.join(path.dirname(published.entry), 'people.html'), 'utf8');
  assert.match(html, /data-platform-filter value="groupme" aria-label="GroupMe" checked><span class="ui-chip ui-chip-plain"><svg[^>]*><use href="#badge-groupme"/);
  assert.match(sources, /GroupMe native exports/);
  assert.match(people, /Contacted Mar 28(?:, 2026)? in a GroupMe group/);
  assert.doesNotMatch(people, /not one-to-one|Last one-to-one/);
  assert.doesNotMatch(html + sources + people, new RegExp(marker));
});

test('a realistic SQLite cohort keeps the reviewed 120-person chart order and bounded file payload', t => {
  const f = fixture(t), projection = f.projection();
  const people = Array.from({ length: 156 }, (_, i) => ({
    ...projection.people[0], id: `fixture-${String(i).padStart(3, '0')}`,
    name: `Synthetic Person ${i}`, householdId: null
  }));
  const direct = people.map((person, i) => {
    const day = `2026-03-${String(1 + Math.floor(i / 6)).padStart(2, '0')}`;
    return { personId: person.id, platform: 'messenger' as const, accountId: 'fixture-account', importId: 'fixture-import',
      lastDay: day, latestDay: day, days: 1, medianGap: null, observedAt: time, latestObservedAt: time, coverage: 'partial' as const };
  });
  const pages = renderStoreDashboard('synthetic', { ...projection, people, direct });
  const html = pages['connections.html'];
  const graph: ReturnType<typeof connectionData> = pageData(html, 'connections-data');
  const expected = [...direct].sort((a, b) => b.latestDay.localeCompare(a.latestDay) || a.personId.localeCompare(b.personId))
    .slice(0, 120).map(row => dashboardChartKey(row.personId));
  assert.deepEqual(graph.nodes.map(row => row.editKey), expected);
  const reach = pages['reach-out.html'];
  assert.equal(pageData(reach, 'reach-out-data').candidates.length, people.length);
  assert.match(reach, /<ul id="reach-out-list" class="reach-out-list"><\/ul>/);
  assert.doesNotMatch(html, /<ul id="reach-out-list"/);
  assert.equal((pages['activity.html'].match(/<th scope="row">/g) ?? []).length, people.length);
  const bytes = Buffer.byteLength(html);
  assert.ok(bytes < 512 * 1024, `Initial Connections HTML is ${bytes} bytes`);
  assert.ok(Buffer.byteLength(reach) < 512 * 1024, `Initial Reach out HTML is ${Buffer.byteLength(reach)} bytes`);
  t.diagnostic(`Connections HTML: ${bytes} bytes, 120 chart peers from ${people.length} reviewed direct records`);
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const file = path.join(f.location.root, 'cohort.html');
  fs.writeFileSync(file, html);
  runChecks(path.join(f.location.root, 'cohort-browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:320px;height:700px;border:0';
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow;
await win.heartbeatConnectionsReady;
const marks=()=>[...doc.querySelectorAll('[data-network-node].gn-peer')].map(e=>e.dataset.networkNode).sort();
const chart=JSON.parse(doc.getElementById('connections-data').textContent).nodes;
const expected=chart.map(n=>n.id).sort();
const before=JSON.stringify(marks()),edges=()=>doc.querySelectorAll('line[data-network-focus-target="you"]').length;
const initial=before===JSON.stringify(expected)&&edges()===0;
const chartStyled=win.getComputedStyle(doc.querySelector('.gn-controls')).display==='flex';
const peers=[...doc.querySelectorAll('[data-network-node].gn-peer')];
const icons=new Map([...doc.querySelectorAll('[data-network-badges]')].map(el=>[el.dataset.networkBadges,el]));
const badges=peers.length===120&&peers.every(peer=>{
const images=icons.get(peer.dataset.networkNode)?.querySelectorAll('[data-network-badge] img');
return images?.length===1&&images[0].src.startsWith('data:image/png;base64,')&&
peer.querySelector('title').textContent.includes(' — Messenger, Contacted ');});
let selectedSheetKey;
const showTags=win.heartbeatShowConnectionTags;
win.heartbeatShowConnectionTags=(...args)=>{selectedSheetKey=args[1];return showTags(...args);};
peers[0].dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const focused=edges()===1;
const restoredSheetKey=selectedSheetKey===chart.find(node=>node.id===peers[0].dataset.networkNode).editKey;
const input=doc.querySelector('[data-line-filter][value="direct"]');
input.click();
const toggled=edges()===0&&JSON.stringify(marks())===before;
const saved=JSON.parse(win.heartbeatDecisions.get(['chart']).value);
doc.getElementById('connection-clear').click();
const found=win.heartbeatOpenWorkspacePerson(chart[0].editKey,null)&&doc.getElementById('connection-name').textContent===chart[0].label;
finishBrowserCheck({initial,chartStyled,badges,focused,restoredSheetKey,toggled,found,saved:saved.lines.direct===false,fits:doc.documentElement.scrollWidth<=doc.documentElement.clientWidth});
};
frame.src=${JSON.stringify(pathToFileURL(file).href)};document.body.append(frame);`);
});

test('maintenance recovers a failed publication but cannot certify a missing published page', t => {
  const f = fixture(t), link = fs.linkSync;
  const prior = publishStoreDashboard(f.location, { ...window, end: '2026-03-15T00:00:00.000Z' }, retention);
  const priorBytes = fs.readFileSync(prior.entry);
  const fail = t.mock.method(fs, 'linkSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (path.basename(String(to)) === 'activity.html') throw Object.assign(new Error('Synthetic disk full'), { code: 'ENOSPC' });
    link(from, to);
  });
  assert.throws(() => publishStoreDashboard(f.location, window, retention), { code: 'ENOSPC' });
  fail.mock.restore();
  const generation = readInteractionStore(f.location, tx => tx.prepare<[], string>(`SELECT id FROM summary_generations
    WHERE publication_state='staged'`).pluck().get());
  assert.ok(generation);
  const abandoned = purgeStoreScope(f.location, { kind: 'dashboard', id: generation });
  assert.equal(abandoned.status, 'complete');
  assert.equal(abandoned.removedCopies, 0);
  assert.deepEqual(fs.readFileSync(prior.entry), priorBytes);
  assert.equal(readDashboardProjection(f.location, prior.generation).window.end, '2026-03-15T00:00:00.000Z');
  const published = publishStoreDashboard(f.location, window, retention);
  fs.unlinkSync(published.entry);
  const missing = purgeStoreScope(f.location, { kind: 'dashboard', id: published.generation });
  assert.equal(missing.status, 'incomplete');
  assert.deepEqual(missing.problems, ['missing-copy']);
});

test('maintenance can clear an unwritten recovery export but refuses to certify temporary remnants', t => {
  const f = fixture(t);
  const original = importDecisionTransfer({ ...f.location,
    input: f.save('empty-transfer.json', JSON.stringify(f.transfer({}))) });
  const fail = t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('Synthetic disk full'), { code: 'ENOSPC' }); });
  assert.throws(() => saveDecisionTransfer(f.location, original.digest, 'failed', retention), { code: 'ENOSPC' });
  fail.mock.restore();
  const remnant = f.save(`heartbeat-decision-recovery-failed.${opId(1)}.tmp`, 'Partial synthetic export');
  const target = { kind: 'decision-journal' as const, id: workbookId };
  const pending = purgeStoreScope(f.location, target);
  assert.equal(pending.status, 'incomplete');
  assert.deepEqual(pending.problems, ['unregistered-remnant']);
  fs.unlinkSync(path.join(f.location.root, remnant));
  assert.equal(purgeStoreScope(f.location, target).status, 'complete');
  assert.equal(f.projection().decisions.operations.length, 0);
});

function pageData(html: string, id: string) {
  const match = html.match(new RegExp(`<script id="${id}" type="application/json">(.*?)</script>`, 's'));
  assert.ok(match);
  return JSON.parse(match[1]);
}

type Bridge = { save: (target: DecisionOperation['target'], action: string, value: string | null, on?: string, zone?: string | null) => boolean;
  get: (target: DecisionOperation['target']) => DecisionOperation; all: () => DecisionOperation[] };

function browser(ack: DecisionAcknowledgements | null, storage: Map<string, string>, blocked = false, transferControls = true) {
  const status = { textContent: '' };
  const runtime: { heartbeatDecisions?: Bridge; heartbeatReachExclusions?: Bridge; addEventListener(): void } = { addEventListener() {} };
  const preview = ack ? undefined : { dataClass: 'synthetic', tab };
  let opNumber = 0, downloaded: DecisionTransfer, exportDecisions: () => void;
  const nodes = { 'decision-transfer-data': { textContent: JSON.stringify({ workbookId, acknowledgements: ack, preview }),
    closest: () => ({ classList: { toggle() {}, add() {} } }) },
  'decision-transfer-status': transferControls ? status : undefined,
  'decision-transfer-download-status': transferControls ? { textContent: '' } : undefined,
  'decision-transfer-export': transferControls ? { addEventListener(_type: string, callback: () => void) { exportDecisions = callback; } } : undefined };
  vm.runInNewContext(DECISION_TRANSFER_SCRIPT, { window: runtime, location: { hash: '' }, TextEncoder, setTimeout() {},
    crypto: { randomUUID: () => opId(++opNumber) }, URL: { createObjectURL() { return 'blob:synthetic'; } },
    Blob: class { constructor([body]: string[]) { downloaded = JSON.parse(body); } },
    document: { getElementById: (id: keyof typeof nodes) => nodes[id], addEventListener() {}, createElement: () => ({ click() {} }) },
    localStorage: { get length() { return storage.size; }, key: (i: number) => [...storage.keys()][i],
      getItem: (k: string) => storage.get(k) ?? null, setItem(k: string, v: string) { if (blocked) throw new Error('quota'); storage.set(k, v); } } });
  const bridge = runtime.heartbeatDecisions ?? runtime.heartbeatReachExclusions;
  assert.ok(bridge);
  return { status, bridge, download() { exportDecisions(); assert.ok(downloaded); return downloaded; } };
}

test('preview exclusion and Restore transfer by exact person ID without interfering with Snooze', t => {
  const f = fixture(t), storage = new Map<string, string>(), supportingPage = browser(null, storage, false, false);
  const target: DecisionOperation['target'] = ['reach-exclusion', 'a'];
  const flags = (bridge: Bridge) => new Set(bridge.all().filter(op => op.target[0] === 'reach-exclusion' && op.value === '1')
    .map(op => op.target[1]));
  const date = '2026-03-30', pause: DecisionOperation = {
    id: opId(100), previous: null, target: ['person', 'a'], action: 'snooze', value: snooze, on: '2026-03-01', zone: 'UTC'
  };
  assert.equal(supportingPage.bridge.save(target, 'exclude', '1', date, 'UTC'), true);
  const preview = browser(null, storage);
  assert.deepEqual([...flags(preview.bridge)], ['a']);
  assert.equal(preview.status.textContent, '1 awaiting review.');
  const draft = browser(f.projection().decisions, storage);
  assert.equal(draft.status.textContent, '1 awaiting review. 1 from the workbook preview.');
  assert.equal(flags(draft.bridge).size, 0, 'a preview draft is not yet applied to SQLite');
  assert.equal(draft.download().operations.length, 0, 'preview drafts require their own reviewed export');
  const first = preview.download();
  assert.equal(first.operations[0].legacyTab, tab);
  first.operations.push(pause);
  const path = f.save('exclusion.json', JSON.stringify(first));
  assert.throws(() => importDecisionTransfer({ ...f.location, input: path }), { code: 'decision_directory_mismatch' });
  const wrongTab = f.save('wrong-exclusion.json', JSON.stringify({ ...first,
    operations: [{ ...first.operations[0], legacyTab: 'Other tab' }, pause] }));
  assert.throws(() => importDecisionTransfer({ ...f.location, input: wrongTab, legacy: f.legacy }), { code: 'decision_directory_mismatch' });
  importDecisionTransfer({ ...f.location, input: path, legacy: f.legacy });
  const publish = () => fs.readFileSync(publishStoreDashboard(f.location, window, retention).entry, 'utf8');
  const html = publish();
  const clean = browser(pageData(html, 'decision-transfer-data').acknowledgements, storage);
  assert.equal(clean.status.textContent, '');
  assert.equal(clean.bridge.get(pause.target).value, snooze);
  const queue: ReachOutData = pageData(html, 'reach-out-data');
  for (const { members } of queue.candidates) for (const member of members)
    member.direct = [{ day: '2026-01-15', platform: 'Messenger', snapshot: null }];
  assert.equal(reachOutQueue(queue, {}, date)[0].household.methods.length, 1);
  const [row] = reachOutQueue(queue, {}, date, {}, { excluded: flags(clean.bridge) });
  assert.equal(row.label, 'Synthetic B');
  assert.deepEqual(row.members.map(person => person.id), ['b']);
  assert.deepEqual(row.household.methods, []);
  assert.equal(supportingPage.bridge.save(target, 'restore', null, date, 'UTC'), true);
  const second = preview.download();
  assert.equal(second.operations.at(-1).legacyTab, tab);
  assert.equal(second.operations.at(-1).previous, first.operations[0].id);
  importDecisionTransfer({ ...f.location, legacy: f.legacy, input: f.save('restore.json', JSON.stringify(second)) });
  const rebuilt = browser(pageData(publish(), 'decision-transfer-data').acknowledgements, storage);
  assert.equal(rebuilt.status.textContent, '');
  assert.equal(flags(rebuilt.bridge).size, 0);
  assert.equal(rebuilt.bridge.get(pause.target).value, snooze);
  assert.deepEqual(reachOutQueue(queue, {}, date, {}, { paused: new Set(['a']), excluded: flags(rebuilt.bridge) })[0].members.map(member => member.id),
    ['b']);
});

test('a failed browser write cannot pause a household member; only matching regenerated acknowledgements clear pending', t => {
  const storage = new Map<string, string>(), base = fixture(t).projection().decisions;
  const target: DecisionOperation['target'] = ['household', 'home', ['a', 'b'], ['a']];
  const blocked = browser(base, storage, true);
  assert.equal(blocked.bridge.save(target, 'snooze', snooze, '2026-03-01', 'UTC'), false);
  assert.equal(blocked.bridge.all().length, 0);
  const first = browser(base, storage);
  assert.equal(first.bridge.save(target, 'snooze', snooze, '2026-03-01', 'UTC'), true);
  assert.equal(first.status.textContent, '1 awaiting review.');
  const [op] = first.bridge.all();
  const regenerated = browser({ ...base, generation: 2, operations: [op], heads: [op] }, storage);
  assert.equal(regenerated.status.textContent, '');
  assert.equal(storage.size, 1);
  const unequal = { ...op, on: '2026-03-02' };
  assert.match(browser({ ...base, operations: [unequal], heads: [unequal] }, storage).status.textContent, /Some choices conflict/);
  const data: ReachOutData = { namespace: workbookId, timeZone: 'UTC', storeBacked: true,
    candidates: [{ id: 'home', label: 'Household', members: ['a', 'b'].map((id): ReachOutMember => ({
      id, name: id, samples: [], filters: [], methods: [],
      direct: [{ day: '2026-01-15', platform: 'Messenger', snapshot: null }], tags: ['Fixture tag'] })) }] };
  const [row] = reachOutQueue(data, {}, '2026-03-02', {}, { paused: new Set(target[3]) });
  assert.deepEqual(row.review, { b: 'Reconnect idea' });
  assert.deepEqual(row.members.map(member => member.id), ['b']);
});

test('pending and acknowledged line changes preserve late reviewed Hide and Business exclusions', t => {
  const f = fixture(t), storage = new Map<string, string>(), base = f.projection().decisions;
  syntheticDirect(f);
  const [a, b] = f.original.contacts, tags = [a, b].map(contact => chartTag(contact.displayName, contact.sourceKey));
  const before = base.chart, after = { ...before, lines: { ...before.lines, direct: false } };
  const target: DecisionOperation['target'] = ['chart'];
  const first = browser(base, storage);
  assert.equal(first.bridge.save(target, 'chart', JSON.stringify({ before, after })), true);
  const [op] = first.bridge.all();
  const entries = { [LEGACY_CHART]: JSON.stringify({ hide: [tags[0]], business: [tags[1]], combine: [] }) };
  importDecisionTransfer({ ...f.location, legacy: f.legacy, reviewedGraph: tags,
    input: f.save('reviewed-graph.json', JSON.stringify(f.transfer(entries))) });
  const pending = browser(f.projection().decisions, storage);
  const expected: ChartChoices = { ...after, hide: [chartTag('', dashboardChartKey('a'))],
    business: [chartTag('', dashboardChartKey('b'))] };
  assert.deepEqual(JSON.parse(pending.bridge.get(target).value), expected);
  importDecisionTransfer({ ...f.location, input: f.save('chart-edit.json', JSON.stringify(f.transfer({}, [op]))) });
  const published = publishStoreDashboard(f.location, window, retention);
  const folder = path.dirname(published.entry), html = fs.readFileSync(path.join(folder, 'connections.html'), 'utf8');
  const { acknowledgements }: { acknowledgements: DecisionAcknowledgements } = pageData(html, 'decision-transfer-data');
  assert.deepEqual(acknowledgements.chart, expected);
  for (const page of ['dashboard.html', 'sources.html', 'link-people.html'])
    assert.deepEqual(pageData(fs.readFileSync(path.join(folder, page), 'utf8'), 'decision-transfer-data').acknowledgements.chart, expected);
  const regenerated = browser(acknowledgements, storage);
  assert.equal(regenerated.status.textContent, '');
  const reachPage = fs.readFileSync(path.join(folder, 'reach-out.html'), 'utf8');
  const queue: ReachOutData = pageData(reachPage, 'reach-out-data');
  assert.equal(reachOutQueue(queue, {}, '2026-04-30').length, 1);
  assert.equal(reachOutQueue(queue, {}, '2026-04-30', JSON.parse(regenerated.bridge.get(target).value)).length, 0);
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const file = path.join(f.location.root, 'acknowledgement.html');
  const clock = `const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:['2026-04-30T12:00:00Z']));}};`;
  fs.writeFileSync(file, html.replace(FRESHNESS_SCRIPT, clock + FRESHNESS_SCRIPT)
    .replace(scriptHash(FRESHNESS_SCRIPT), scriptHash(clock + FRESHNESS_SCRIPT)));
  const reachFile = path.join(f.location.root, 'acknowledgement-reach-out.html');
  fs.writeFileSync(reachFile, reachPage.replace(FRESHNESS_SCRIPT, clock + FRESHNESS_SCRIPT)
    .replace(scriptHash(FRESHNESS_SCRIPT), scriptHash(clock + FRESHNESS_SCRIPT)));
  runChecks(path.join(f.location.root, 'acknowledgement-browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:900px;border:0';
const reachFrame=document.createElement('iframe');
const reachReady=new Promise(resolve=>{reachFrame.onload=resolve;});
reachFrame.src=${JSON.stringify(pathToFileURL(reachFile).href)};document.body.append(reachFrame);
frame.onload=async()=>{const doc=frame.contentDocument,win=frame.contentWindow;
await Promise.all([win.heartbeatConnectionsReady,reachReady]);
const reachDoc=reachFrame.contentDocument, reachWin=reachFrame.contentWindow;
const sync=()=>reachWin.dispatchEvent(new reachWin.Event('focus'));
const mark=()=>doc.querySelector('[data-network-node].gn-peer'),rows=()=>reachDoc.querySelectorAll('#reach-out-list .reach-out-item').length;
const line=doc.querySelector('[data-line-filter][value="direct"]');
const status=doc.getElementById('decision-transfer-status');
const initial=!mark()&&!line.checked&&rows()===0&&!status;
const show=doc.querySelector('#hidden-list button');show.click();
queueMicrotask(()=>{
sync();
const shown=!!mark()&&!doc.querySelector('[data-network-edge]')&&rows()===1;
const methods=[...reachDoc.querySelectorAll('.reach-out-methods a')];
const labels=methods.length===1&&methods[0].matches('[data-reach-out-method]')&&methods[0].getAttribute('aria-label')==='Email Synthetic A'&&
methods[0].getAttribute('href')==='mailto:a@example.invalid';
const pending=!status&&!!win.heartbeatDecisions.get(['chart']).id;
const saved=win.heartbeatDecisions.get(['chart']).id;
mark().dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const selectionOnly=win.heartbeatDecisions.get(['chart']).id===saved;
doc.getElementById('connection-hide').click();
queueMicrotask(()=>{sync();finishBrowserCheck({initial,shown,labels,pending,selectionOnly,hiddenAgain:!mark()&&rows()===0});});
});
};
frame.src=${JSON.stringify(pathToFileURL(file).href)};document.body.append(frame);`);
});

test('acknowledged Snooze keeps its original expiry zone and Undo cannot substitute another zone', t => {
  const f = fixture(t), target: DecisionOperation['target'] = ['person', 'a'];
  const saved: DecisionOperation = { target, id: opId(1), previous: null, action: 'snooze', value: snooze,
    on: '2026-03-01', zone: 'Pacific/Honolulu' };
  const clear: DecisionOperation = { ...saved, previous: saved.id, id: opId(2), action: 'return', value: null,
    on: '2026-03-30', zone: 'UTC' };
  const undo: DecisionOperation = { ...saved, previous: clear.id, id: opId(3), action: 'undo', on: '2026-03-30' };
  const input = (file: string, operations: DecisionOperation[]) => ({ ...f.location,
    input: f.save(file, JSON.stringify(f.transfer({}, operations))) });
  assert.throws(() => importDecisionTransfer(input('wrong-zone.json', [saved, clear, { ...undo, zone: 'UTC' }])),
    { code: 'decision_conflict' });
  importDecisionTransfer(input('right-zone.json', [saved, clear, undo]));
  const html = fs.readFileSync(publishStoreDashboard(f.location, window, retention).entry, 'utf8');
  const { acknowledgements }: { acknowledgements: DecisionAcknowledgements } = pageData(html, 'decision-transfer-data');
  const legacyKey = LEGACY_REACH + hash('synthetic-pending-reach-out');
  const legacyValue = JSON.stringify({ kind: 'reached-out', on: '2026-03-30' });
  const legacy = new Map([[legacyKey, legacyValue]]);
  assert.equal(browser(acknowledgements, legacy).status.textContent, '1 awaiting review.');
  const acceptedLegacy = { ...acknowledgements, entries: { ...acknowledgements.entries, [legacyKey]: [legacyValue] } };
  assert.equal(browser(acceptedLegacy, legacy).status.textContent, '');
  const queue: ReachOutData = pageData(html, 'reach-out-data');
  queue.candidates[0].members = queue.candidates[0].members.filter(member => member.id === 'a');
  queue.candidates[0].members[0].direct = [{ day: '2026-01-15', platform: 'Messenger', snapshot: null }];
  const { bridge } = browser(acknowledgements, new Map());
  function suggestions(now: string) {
    class Element {
      children: Element[] = [];
      dataset = {};
      textContent = '';
      classList = { contains: () => false, add() {}, remove() {}, toggle() {} };
      setAttribute() {}
      addEventListener() {}
      replaceChildren() { this.children = []; }
      append(...children: Element[]) { this.children.push(...children); }
      insertBefore(child: Element, next: Element) { this.children.splice(this.children.indexOf(next), 0, child); }
      prepend(...children: Element[]) { this.children.unshift(...children); }
    }
    const nodes = new Map<string, Element>([['reach-out-data',
      Object.assign(new Element(), { textContent: JSON.stringify(queue), closest: () => new Element() })]]);
    class Clock extends Date { constructor(value: string | number = now) { super(value); } }
    vm.runInNewContext(CHART_PREFERENCES_SCRIPT + STORE_REACH_OUT_SCRIPT, { Date: Clock, Option: Element, location: { hash: '' },
      window: { heartbeatDecisions: bridge, matchMedia: () => ({ matches: true }), addEventListener() {} },
      document: { querySelector: (): null => null, addEventListener() {}, createElement: () => new Element(),
        createElementNS: () => new Element(),
        getElementById(id: string) {
          if (['connections-empty', 'sheet-business-data', 'business-transfer-scope', 'connections-map', 'business-list'].includes(id)) return null;
          if (!nodes.has(id)) nodes.set(id, new Element());
          return nodes.get(id);
        } } });
    return nodes.get('reach-out-list').children.filter(child => 'reachOutId' in child.dataset).length;
  }
  assert.equal(suggestions('2026-04-01T04:00:00.000Z'), 0);
  assert.equal(suggestions('2026-04-01T11:00:00.000Z'), 1);
});

test('maintenance clears expired Sheet-only dashboard generations and entire decision journals independently', t => {
  const f = fixture(t);
  const independent = publishStoreDashboard(f.location, window, retention);
  const expired = publishStoreDashboard(f.location, window, retention);
  const cutoff = '2025-02-28T12:30:00.000Z';
  writeInteractionStore(f.location, tx => tx.prepare('UPDATE private_artifacts SET expires_at=? WHERE scope_id=?')
    .run(cutoff, expired.generation));
  assert.throws(() => f.projection(), { code: 'store_retention_required' });
  const pageCount = fs.readdirSync(path.dirname(expired.entry)).length;
  assert.equal(purgeStoreScope(f.location, { kind: 'dashboard', id: expired.generation }).removedCopies, pageCount);
  assert.equal(fs.existsSync(expired.entry), false);
  assert.equal(fs.existsSync(independent.entry), true);

  const storage = new Map<string, string>(), target: DecisionOperation['target'] = ['person', 'a'];
  const local = browser(f.projection().decisions, storage);
  assert.equal(local.bridge.save(target, 'snooze', snooze, '2026-03-01', 'UTC'), true);
  const [op] = local.bridge.all();
  const first = f.save('snooze.json', JSON.stringify(f.transfer({}, [op])));
  const second = f.save('return.json', JSON.stringify(f.transfer({}, [
    { ...op, id: opId(2), previous: op.id, action: 'return', value: null }
  ])));
  const original = importDecisionTransfer({ ...f.location, input: first });
  importDecisionTransfer({ ...f.location, input: second });
  assert.equal(browser(f.projection().decisions, storage).status.textContent, '');
  const dependent = publishStoreDashboard(f.location, window, retention);
  writeInteractionStore(f.location, tx => tx.prepare('UPDATE private_artifacts SET expires_at=? WHERE relative_path=?')
    .run(cutoff, first));
  assert.equal(inspectStoreRetention(f.location).usable, false);
  assert.equal(purgeStoreScope(f.location, { kind: 'decision-journal', id: workbookId }).removedCopies, pageCount + 2);
  for (const file of [first, second, dependent.relativeEntry]) assert.equal(fs.existsSync(path.join(f.location.root, file)), false);
  assert.throws(() => readDecisionTransfer(f.location, original.digest), { code: 'legacy_input_missing' });
  const rebuilt = f.projection();
  assert.equal(rebuilt.people.length, 2);
  assert.equal(rebuilt.decisions.operations.length, 0);
  const newJournal = browser(rebuilt.decisions, storage);
  assert.equal(newJournal.bridge.all().length, 0);
  assert.equal(newJournal.status.textContent, '');
  assert.equal(storage.size, 1);
  assert.equal(fs.existsSync(independent.entry), true);
  assert.equal(fs.existsSync(path.join(f.location.root, f.legacy.file)), true);
  checkInteractionStore(f.location);
});
