import assert from 'node:assert/strict';
import test from 'node:test';
import { tempFolder } from '../dev/fixtures.ts';
import { addScope, createInteractionStore, readInteractionStore, writeInteractionStore } from '../store/interaction-store.ts';
import { readSheetAuthority, readSheetCatalogue, readSheetSelection, saveSheetAuthority } from './v2-cache.ts';
import { directoryViews, readDirectoryV2, resolveDirectoryTags, type ActivityRow } from './v2-directory.ts';
import { migrationReviewDigest, previewMigrationV2, type LegacySelection, type MigrationReview } from './v2-migration.ts';
import { cutoverV2, inspectLegacyArchive, planCutoverV2, planSeedV2, planViewV2, publishViewV2, refreshV2,
  rollbackV2, seedV2, type SeedRequest, type SheetAuthority } from './v2-sync.ts';
import { columnsFor, grid, literal, marker, populated, sheetDigest, type BoundedRange, type RichTab, type SheetValue,
  type SheetV2Adapter, type SheetWrite, type Table } from './v2-workbook.ts';

const DATA = 'synthetic', SCHEMA = 'a'.repeat(64), TIME = '2026-12-18T18:00:00.000Z';
const legacyHouse = 'legacy-house', houseId = 'family-a';
const personA = 'Legacy:0001', personB = 'Legacy:0002', personC = 'Legacy:0003';
const selectionWorkbook = { spreadsheetId: 'fixture-workbook', schemaDigest: SCHEMA };

class Fixture implements SheetV2Adapter {
  dataClass: unknown = DATA;
  capabilities = { richRanges: true, ownedWrites: true, maintenanceWindow: true };
  revision = 1;
  schema = SCHEMA;
  readonly reads: string[][] = [];
  readonly writes: SheetWrite[][] = [];
  tabs: RichTab[];
  afterWrite?: (writes: readonly SheetWrite[]) => void;
  shiftResponse = false;
  constructor(tabs: RichTab[]) { this.tabs = structuredClone(tabs); }
  schemaDigest() { return this.schema; }
  manifest() {
    return { dataClass: this.dataClass, spreadsheetId: selectionWorkbook.spreadsheetId, observedAt: TIME, revision: this.revision,
      tabs: this.tabs.map(({ id, title, marker: mark }) => ({ id, title, marker: mark })) };
  }
  tab(id: string) {
    const tab = this.tabs.find(tab => tab.id === id);
    assert.ok(tab, `Missing synthetic tab ${id}.`);
    return tab;
  }
  readRanges(ranges: readonly BoundedRange[]) {
    this.reads.push(ranges.map(range => range.sheetId));
    return ranges.map(range => {
      const tab = this.tab(range.sheetId);
      return structuredClone({ ...tab, range: this.shiftResponse ? { ...range, maxRows: range.maxRows - 1 } : range,
        hasOutsideData: tab.rows.some((row, i) => i >= range.maxRows ? row.some(populated) :
          row.slice(range.maxColumns).some(populated)),
        rows: tab.rows.slice(0, range.maxRows).map(row => row.slice(0, range.maxColumns)) });
    });
  }
  edit(edit: () => void) { edit(); this.revision++; }
  write(writes: readonly SheetWrite[]) {
    this.writes.push([...structuredClone(writes)]);
    this.edit(() => {
      for (const write of writes) {
        if (write.kind === 'add') this.tabs.push(structuredClone(write.tab));
        if (write.kind === 'archive') this.tab(write.sheetId).layout.archive =
          { label: 'Legacy archive (not authoritative)', protected: true };
        if (write.kind === 'generated') {
          const tab = this.tab(write.sheetId);
          for (const [i, values] of write.values.entries()) {
            assert.equal(values.length, write.width);
            const cells = tab.rows[i + 1] ?? [];
            values.forEach((value, j) => { cells[j] = { ...cells[j], value }; });
            tab.rows[i + 1] = cells;
          }
        }
      }
    });
    this.afterWrite?.(writes);
  }
}

const pin = (sheetId: string, headers: string[]) => ({ sheetId, headers, maxRows: 20, maxColumns: 30 });
const pinV2 = (table: Table) => pin(`v2-${table}`, columnsFor(table));
const legacyCatalogue = { schemaVersion: 1, dataClass: DATA, kind: 'friendship-tag-catalogue',
  tags: ['Council, East', 'Service; mutual aid', 'Community', 'Not assigned'],
  relationships: [{ child: 'Council, East', parent: 'Community' }, { child: 'Council, East', parent: 'Not assigned' }] };
const richLayout: RichTab['layout'] = { frozenRows: 2, hiddenRows: [3], hiddenColumns: [3, 10],
  protections: [{ firstColumn: 9, lastColumn: 10, fromRow: 2 }], formatting: { theme: 'fixture-blue' } };
const email = (value: string, label = 'personal') => ({ value, label });
function fixture(contract: LegacySelection['contract'] = 'preview-legacy') {
  const managed = contract === 'managed-legacy';
  const contactHeaders = managed ? ['person_id', 'household_id', 'display_name', 'emails', 'phones', 'is_self',
    'friendship_tags', 'Opaque'] : ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
    'Postal addresses', 'Source CSV rows', 'Household (review)', 'friendship_tags', 'Opaque'];
  const rows: SheetValue[][] = managed ? [
    ['person-a', houseId, 'Alex', '["Alex@EXAMPLE.INVALID","other@example.invalid"]', '["+1 (202) 555-0101"]', true,
      '["Council, East"]', 7],
    ['person-b', houseId, 'Blair', '["Alex@EXAMPLE.INVALID"]', '[]', false, null, null],
    ['person-c', null, 'Charlie', '[]', '[]', false, null, null]
  ] : [
    [personA, 'Alex', 'Opaque - not parsed', JSON.stringify([email('Alex@EXAMPLE.INVALID'), email('other@example.invalid')]),
      JSON.stringify([email('+1 (202) 555-0101', 'mobile')]), 'Opaque postal', 'Opaque source rows', houseId,
      '["Council, East","Service; mutual aid"]', 7],
    [personB, 'Blair', null, JSON.stringify([email('Alex@EXAMPLE.INVALID')]), '[]', null, null, houseId, null, null],
    [personC, 'Charlie & Drew', null, JSON.stringify([email('household@example.invalid', 'shared')]), '[]',
      null, null, 'unrecognized, never membership', null, null]
  ];
  const contact: RichTab = { id: 'legacy-people', title: managed ? 'Heartbeat people' : 'Legacy Friends',
    layout: richLayout, rows: grid([contactHeaders, ...rows]) };
  contact.rows[1][contactHeaders.indexOf('Opaque')] = { value: 7, formula: '=3+4',
    format: { color: 'green', number: '0.00' }, validation: { kind: 'number' }, note: 'Retain the original formula' };
  const houseHeaders = ['household_id', 'label', 'interval_months'];
  const households: RichTab = { id: legacyHouse, title: 'Heartbeat households', layout: { frozenRows: 1 },
    rows: grid([houseHeaders, [houseId, 'Family A', 3]]) };
  const untouched: RichTab = { id: 'untouched', title: 'Unrelated', layout: { ...richLayout, hidden: true },
    rows: [[{ value: 42, formula: '=6*7', format: { italic: true }, validation: { kind: 'number' } }]] };
  const adapter = new Fixture([contact, households, untouched]);
  const selection = { workbook: selectionWorkbook, contract,
    contacts: { ...pin(contact.id, contactHeaders), title: contact.title }, households: pin(legacyHouse, houseHeaders) };
  const layout = { pins: { people: pinV2('people'), households: pinV2('households'), methods: pinV2('methods'), tags: pinV2('tags') },
    views: { connections: pinV2('connections'), activity: pinV2('activity') } };
  return { adapter, selection, layout };
}
type Work = ReturnType<typeof fixture>;
function review(work: Work): SeedRequest {
  const preview = previewMigrationV2(DATA, work.adapter, work.selection, legacyCatalogue);
  const combined = preview.people.find(person => person.needsIndividualReview);
  const methodOwners: MigrationReview['methodOwners'] = preview.methods.filter(method => method.personId === combined?.id)
    .map(method => ({ methodId: method.id, ownerType: 'household' as const, ownerId: houseId }));
  const primaryChoices: MigrationReview['primaryChoices'] = preview.people.flatMap(person =>
    (['email', 'phone'] as const).flatMap(kind => {
      const methods = preview.methods.filter(method => method.personId === person.id && method.kind === kind &&
        !methodOwners.some(owner => owner.methodId === method.id));
      if (!methods.length) return [];
      return [{ personId: person.id, kind, methodId: kind === 'email' && person === preview.people[0] ?
        methods.find(method => method.raw === 'other@example.invalid')?.id ?? null : null }];
    }));
  return { selection: work.selection, layout: work.layout, legacyCatalogue, review: { sourceDigest: migrationReviewDigest(preview),
    confirmedIndividuals: combined ? [combined.id] : [],
    householdChoices: combined?.unresolvedHousehold ? [{ personId: combined.id, householdId: null }] : [],
    methodOwners, primaryChoices, ...(work.selection.contract === 'preview-legacy' ? { previewSelfId: null } : {}) } };
}

function seed(work: Work) {
  const request = review(work);
  const plan = planSeedV2(DATA, work.adapter, request);
  return seedV2(DATA, work.adapter, request, { expectedDigest: plan.digest });
}
function adopt(work: Work) {
  const receipt = seed(work);
  const selected: SheetAuthority = { contract: 'legacy', binding: receipt.legacy };
  const approval = planCutoverV2(DATA, work.adapter, receipt);
  let result: Extract<SheetAuthority, { contract: 'v2' }> | undefined;
  cutoverV2(DATA, work.adapter, { seed: receipt, selected, approval: { expectedDigest: approval.digest } },
    state => { result = state; });
  assert.ok(result);
  return { receipt, selected: result };
}

test('both legacy contracts preserve IDs, every method, explicit membership and opaque workbook state', () => {
  for (const contract of ['preview-legacy', 'managed-legacy'] as const) {
    const work = fixture(contract), { adapter, selection, layout } = work;
    const original = structuredClone(adapter.tabs);
    const preview = previewMigrationV2(DATA, adapter, selection, legacyCatalogue);
    if (contract === 'preview-legacy') {
      assert.deepEqual(preview.people.map(person => person.id), [personA, personB, personC]);
      assert.deepEqual(preview.unresolved.filter(item => item.personId === personC).map(item => item.code),
        ['individual', 'household', 'self', 'primary', 'owner']);
      assert.match(JSON.stringify(preview.opaqueColumns), /Postal addresses/);
      assert.doesNotMatch(JSON.stringify(preview), /Opaque postal|Opaque source rows|not parsed/);
      const request = review(work);
      assert.throws(() => planSeedV2(DATA, adapter, { ...request, review: { ...request.review, confirmedIndividuals: [] } }),
        { code: 'sheet_v2_review_required' });
      assert.throws(() => planSeedV2(DATA, adapter, { ...request, review: { ...request.review, methodOwners: [] } }),
        { code: 'sheet_v2_review_required' });
    }
    assert.equal(adapter.writes.length, 0);
    adopt(work);
    assert.deepEqual(adapter.tabs.slice(0, 3).map(({ layout: { archive: _, ...oldLayout }, ...tab }) =>
      ({ ...tab, layout: oldLayout })), original);
    assert.ok(adapter.tab('legacy-people').layout.archive?.protected);
    const read = readDirectoryV2(DATA, adapter, selection.workbook, layout.pins);
    assert.equal(read.status, 'ready');
    if (read.status !== 'ready') assert.fail();
    const { snapshot } = read;
    assert.deepEqual(snapshot.people.map(person => [person.id, person.householdId]),
      preview.people.map(person => [person.id, person.householdId]));
    assert.deepEqual(snapshot.methods.map(method => method.raw).sort(), preview.methods.map(method => method.raw).sort());
    assert.equal(snapshot.methods.filter(method => method.normalizedKey === 'Alex@example.invalid').length, 2);
    assert.equal(snapshot.methods.find(method => method.primary)?.raw, 'other@example.invalid');
    assert.equal(snapshot.people[0].isSelf, contract === 'managed-legacy');
    const effective = resolveDirectoryTags(snapshot)(snapshot.people[0].explicitTags);
    assert.deepEqual(effective.inherited.map(row => row.tag), ['Community', 'Not assigned']);
    const views = directoryViews(DATA, snapshot);
    assert.match(String(views.connections[0][2]), /Alex: email[\s\S]*\nBlair: email/);
    assert.match(String(views.connections[0][3]), /Alex: 3 months\nBlair: 3 months/);
    if (contract === 'preview-legacy') assert.match(String(views.connections[0][2]), /Shared: email \(shared\)/);
    assert.deepEqual(views.activity[0].slice(1, 4), ['Unknown', 'Unknown', 'Unknown']);
  }
});

test('cutover binds reviewed digests, rejects tab collisions and keeps legacy selected on failed read-back', () => {
  const work = fixture();
  const { adapter } = work;
  const request = review(work);
  const originalPlan = planSeedV2(DATA, adapter, request);
  adapter.edit(() => { adapter.tab('untouched').marker = marker('people'); });
  assert.throws(() => planSeedV2(DATA, adapter, request), { code: 'sheet_v2_collision' });
  adapter.edit(() => { delete adapter.tab('untouched').marker; adapter.tab('untouched').title = 'pEoPlE'; });
  assert.throws(() => planSeedV2(DATA, adapter, request), { code: 'sheet_v2_collision' });
  adapter.edit(() => { adapter.tab('untouched').title = 'Unrelated'; });
  assert.throws(() => seedV2(DATA, adapter, request, { expectedDigest: originalPlan.digest }), { code: 'sheet_v2_conflict' });
  const receipt = seed(work);
  assert.throws(() => planCutoverV2(DATA, adapter, { ...receipt, tabsDigest: sheetDigest(adapter.tabs) }),
    { code: 'sheet_v2_conflict' });
  const initial: SheetAuthority = { contract: 'legacy', binding: receipt.legacy };
  const apply = (digest: string) => cutoverV2(DATA, adapter, { seed: receipt, selected: initial,
    approval: { expectedDigest: digest } }, () => assert.fail('Unexpected authority change.'));
  const cutoverPlan = planCutoverV2(DATA, adapter, receipt);
  adapter.edit(() => { adapter.tab('legacy-people').rows[1][2] = literal('Changed opaque value'); });
  assert.throws(() => apply(cutoverPlan.digest), { code: 'sheet_legacy_diverged' });
  adapter.edit(() => { adapter.tab('legacy-people').rows[1][2] = literal('Opaque - not parsed'); });
  assert.throws(() => apply(cutoverPlan.digest), { code: 'sheet_v2_conflict' });
  const currentPlan = planCutoverV2(DATA, adapter, receipt);
  adapter.afterWrite = () => { delete adapter.tab(legacyHouse).layout.archive; };
  assert.throws(() => apply(currentPlan.digest), { code: 'sheet_v2_conflict' });
  assert.equal(adapter.tab('legacy-people').rows[1][0]?.value, personA);
  assert.equal(initial.contract, 'legacy');
});

test('legacy blank ID exports a digest-bound proposal without seeding or dropping the row', () => {
  const work = fixture();
  const { adapter, selection } = work;
  adapter.edit(() => { adapter.tab('legacy-people').rows[1][0] = literal(null); });
  const preview = previewMigrationV2(DATA, adapter, selection, legacyCatalogue);
  assert.equal(preview.people.length, 3);
  const [proposal] = preview.proposedIds;
  assert.deepEqual(proposal, { code: 'pending_id', sheetId: 'legacy-people', row: 2, column: 1,
    proposedId: preview.people[0].id });
  assert.throws(() => planSeedV2(DATA, adapter, review(work)), { code: 'pending_id' });
  assert.equal(adapter.writes.length, 0);
});

test('seed preflight rejects a workbook that would exceed the post-seed tab limit', () => {
  const work = fixture();
  for (let i = 0; i < 92; i++) {
    work.adapter.tabs.push({ id: `unrelated-${i}`, title: `Unrelated ${i}`, rows: [], layout: { frozenRows: 0 } });
  }
  assert.throws(() => planSeedV2(DATA, work.adapter, review(work)), { code: 'sheet_budget_exhausted' });
  assert.equal(work.adapter.writes.length, 0);
});

test('migration keeps noncanonical legacy method text visible for review without seeding', () => {
  const work = fixture('managed-legacy');
  const { adapter, selection } = work;
  const raw = '+1\t2025550101';
  adapter.edit(() => { adapter.tab('legacy-people').rows[1][4] = literal(JSON.stringify([raw])); });
  const preview = previewMigrationV2(DATA, adapter, selection, legacyCatalogue);
  const method = preview.methods.find(row => row.raw === raw);
  assert.ok(method);
  assert.ok(preview.unresolved.some(row => row.code === 'invalid_method' && row.methodId === method.id && row.field === 'value'));
  assert.throws(() => planSeedV2(DATA, adapter, review(work)), { code: 'sheet_v2_review_required' });
  assert.equal(adapter.writes.length, 0);
});

test('preview retains original method labels even when v2 seeding must reject them', () => {
  const work = fixture(), { adapter, selection } = work;
  const label = 'Home\tBackup';
  adapter.edit(() => {
    adapter.tab('legacy-people').rows[1][3] = literal(JSON.stringify([
      email('Alex@EXAMPLE.INVALID', label), email('other@example.invalid', '')
    ]));
  });
  const preview = previewMigrationV2(DATA, adapter, selection, legacyCatalogue);
  const methods = preview.methods.filter(row => row.personId === personA && row.kind === 'email');
  assert.deepEqual(methods.map(row => [row.label, row.normalizedKey]),
    [[label, 'Alex@example.invalid'], ['', 'other@example.invalid']]);
  assert.deepEqual(preview.unresolved.filter(row => row.code === 'invalid_method'),
    [{ code: 'invalid_method', personId: personA, methodId: methods[0].id, field: 'label' }]);
  assert.throws(() => planSeedV2(DATA, adapter, review(work)), { code: 'sheet_v2_review_required' });
  assert.equal(adapter.writes.length, 0);
});

test('legacy names remain visible before canonical seed validation', () => {
  const work = fixture('managed-legacy'), { adapter, selection } = work;
  const name = 'Alex\tExample', household = 'Family\tA';
  adapter.edit(() => {
    adapter.tab('legacy-people').rows[1][2] = literal(name);
    adapter.tab(legacyHouse).rows[1][1] = literal(household);
  });
  const preview = previewMigrationV2(DATA, adapter, selection, legacyCatalogue);
  assert.equal(preview.people[0].name, name);
  assert.equal(preview.households[0].label, household);
  assert.throws(() => planSeedV2(DATA, adapter, review(work)), /Expected plain Sheet text/);
  assert.equal(adapter.writes.length, 0);
});

test('preview retains exact legacy household IDs and memberships that require v2 review', () => {
  const work = fixture(), { adapter, selection } = work;
  const exactHouseId = `${houseId} `;
  adapter.edit(() => {
    adapter.tab(legacyHouse).rows[1][0] = literal(exactHouseId);
    adapter.tab('legacy-people').rows[1][7] = literal(exactHouseId);
    adapter.tab('legacy-people').rows[2][7] = literal(exactHouseId);
  });
  const preview = previewMigrationV2(DATA, adapter, selection, legacyCatalogue);
  assert.equal(preview.households[0].id, exactHouseId);
  assert.equal(preview.people[0].householdId, exactHouseId);
  assert.equal(preview.people[0].unresolvedHousehold, false);
  assert.ok(preview.unresolved.some(row => row.code === 'invalid_household_id' && row.householdId === exactHouseId));
  const request = review(work);
  request.review.methodOwners = request.review.methodOwners.map(owner => ({ ...owner, ownerId: exactHouseId }));
  assert.throws(() => planSeedV2(DATA, adapter, request), { code: 'sheet_v2_review_required' });
  assert.equal(adapter.writes.length, 0);
});

test('compatibility forms of couple markers require individual and method-owner review', () => {
  const work = fixture(), { adapter, selection } = work;
  const name = 'Charlie \uff06 Drew';
  adapter.edit(() => {
    adapter.tab('legacy-people').rows[3][1] = literal(name);
    adapter.tab('legacy-people').rows[3][7] = literal(null);
  });
  const preview = previewMigrationV2(DATA, adapter, selection, legacyCatalogue);
  assert.equal(preview.people[2].name, name);
  assert.equal(preview.people[2].unresolvedHousehold, false);
  const issues = preview.unresolved.filter(row => row.personId === personC).map(row => row.code);
  assert.ok(issues.includes('individual') && issues.includes('owner'));
  const request = review(work);
  assert.throws(() => planSeedV2(DATA, adapter, { ...request, review: { ...request.review, methodOwners: [] } }),
    { code: 'sheet_v2_review_required' });
  assert.doesNotThrow(() => planSeedV2(DATA, adapter, request));
  assert.equal(adapter.writes.length, 0);
});

test('refresh reads only pinned canonical ranges and reports pending IDs, bounds, stale revisions and schema changes', () => {
  const work = fixture();
  const { adapter } = work, { selected } = adopt(work);
  const personTab = adapter.tab('v2-people');
  const initial = structuredClone(personTab.rows);
  const failWrite = () => assert.fail('Rejected refresh must not replace the cache.');
  adapter.reads.length = 0;
  adapter.edit(() => { personTab.rows.splice(1, 2, personTab.rows[2], personTab.rows[1]); });
  assert.equal(refreshV2(DATA, adapter, selected, () => {}).status, 'current');
  assert.deepEqual(adapter.reads, [['v2-people', 'v2-households', 'v2-methods', 'v2-tags']]);
  adapter.edit(() => { personTab.rows[4] = grid([[null, 'New person']])[0]; });
  const pending = refreshV2(DATA, adapter, selected, failWrite);
  assert.equal(pending.status, 'pending_id');
  if (pending.status !== 'pending_id') assert.fail();
  assert.equal(pending.export.proposals[0].row, 5);
  assert.match(pending.export.proposals[0].proposedId, /^person-[a-f0-9]{64}$/);
  adapter.edit(() => {
    personTab.rows = structuredClone(initial);
    personTab.rows[19] = [literal('boundary')];
    for (let i = 4; i < 19; i++) personTab.rows[i] = [];
  });
  assert.deepEqual(refreshV2(DATA, adapter, selected, failWrite),
    { status: 'rejected', stale: true, code: 'sheet_range_filled' });
  adapter.edit(() => { personTab.rows = structuredClone(initial); });
  adapter.shiftResponse = true;
  assert.equal(refreshV2(DATA, adapter, selected, failWrite).status, 'rejected');
  adapter.shiftResponse = false;
  adapter.edit(() => { personTab.rows[0].unshift(literal('inserted')); });
  assert.equal(refreshV2(DATA, adapter, selected, failWrite).status, 'rejected');
  personTab.rows = initial;
  adapter.revision = selected.revision - 1;
  assert.equal(refreshV2(DATA, adapter, selected, failWrite).status, 'rejected');
  adapter.schema = 'b'.repeat(64);
  const count = adapter.reads.length;
  assert.deepEqual(refreshV2(DATA, adapter, selected, failWrite),
    { status: 'rejected', stale: true, code: 'sheet_schema_changed' });
  assert.equal(adapter.reads.length, count);
});

test('canonical tags reject NFKC duplicates, invalid size, CRLF and hierarchy cycles', () => {
  const work = fixture();
  const { adapter, layout, selection } = work;
  adopt(work);
  const people = adapter.tab('v2-people').rows, tags = adapter.tab('v2-tags').rows;
  const read = () => readDirectoryV2(DATA, adapter, selection.workbook, layout.pins);
  for (const value of ['ABC\nＡＢＣ', 'bad\r\nanother', 'a'.repeat(81),
    Array.from({ length: 51 }, (_, i) => `Tag ${i}`).join('\n')]) {
    people[1][6] = literal(value);
    assert.throws(read);
  }
  people[1][6] = literal(Array.from({ length: 50 }, (_, i) => `Tag ${i}`.padEnd(80, 'x')).join('\n'));
  assert.equal(read().status, 'ready');
  const community = tags.find(row => row[0]?.value === 'Community');
  assert.ok(community);
  community[1] = literal('Council, East');
  assert.throws(read, /hierarchy cycle/);
});

test('generated publication checks ownership and exact preflight/read-back while preserving adjacent annotations', () => {
  const work = fixture();
  const { adapter } = work;
  const { receipt, selected } = adopt(work);
  const tab = adapter.tab('v2-activity');
  adapter.edit(() => {
    tab.rows[0].push(literal('Human annotation'));
    tab.rows[1].push({ value: 42, formula: '=6*7', note: 'Untouched' });
  });
  let generation = 1;
  const request = { selected, view: 'activity' as const, expectedViewDigest: receipt.viewDigests.activity,
    readSelection: () => ({ selected, generation }),
    activity: [{ personId: personA, lastObservedDirect: '2026-11-02', directDays: 2, window: 'November',
      sources: [{ snapshot: 'fixture-source', asOf: null, coverage: 'partial' as const },
        { snapshot: 'older-source', asOf: null, coverage: 'stale' as const }], outreach: 'Snoozed' }] };
  assert.throws(() => planViewV2(DATA, adapter, request), { code: 'sheet_v2_conflict' });
  request.expectedViewDigest = sheetDigest(tab);
  const proposal = planViewV2(DATA, adapter, request);
  const annotation = structuredClone(tab.rows[1][8]);
  adapter.capabilities.maintenanceWindow = false;
  assert.throws(() => publishViewV2(DATA, adapter, request, { expectedDigest: proposal.digest }), { code: 'sheet_v2_unsupported' });
  adapter.capabilities.maintenanceWindow = true;
  const digest = publishViewV2(DATA, adapter, request, { expectedDigest: proposal.digest });
  assert.equal(digest, sheetDigest(tab));
  assert.deepEqual(tab.rows[1][8], annotation);
  assert.match(String(tab.rows[1][5]?.value), /older-source: stale/);
  request.expectedViewDigest = digest;
  const oldGeneration = planViewV2(DATA, adapter, request);
  generation++;
  assert.throws(() => publishViewV2(DATA, adapter, request, { expectedDigest: oldGeneration.digest }), { code: 'sheet_v2_conflict' });
  const second = planViewV2(DATA, adapter, request);
  adapter.edit(() => { tab.rows.splice(1, 0, []); });
  assert.throws(() => publishViewV2(DATA, adapter, request, { expectedDigest: second.digest }), { code: 'sheet_v2_conflict' });
  request.expectedViewDigest = sheetDigest(tab);
  const third = planViewV2(DATA, adapter, request);
  adapter.afterWrite = () => { tab.rows[1][2] = literal(99); };
  assert.throws(() => publishViewV2(DATA, adapter, request, { expectedDigest: third.digest }), { code: 'sheet_v2_conflict' });
});

test('generated view proposals must fit the rich read-back byte budget', () => {
  const work = fixture('managed-legacy'), { adapter, selection, layout } = work;
  for (const pin of [selection.contacts, layout.pins.people, layout.views.activity, layout.views.connections]) pin.maxRows = 340;
  const ids = Array.from({ length: 320 }, (_, i) => `fixture-person-${i}`);
  adapter.edit(() => {
    adapter.tab('legacy-people').rows.push(...grid(ids.map<SheetValue[]>(id => [id, null, null, '[]', '[]', false])));
  });
  const { selected, receipt } = adopt(work);
  const writes = adapter.writes.length;
  const window = 'x'.repeat(33_000);
  const request = { selected, readSelection: () => ({ selected, generation: 1 }),
    view: 'activity' as const, expectedViewDigest: receipt.viewDigests.activity,
    activity: ids.map((personId): ActivityRow => ({ personId, lastObservedDirect: null, directDays: null, window,
      sources: [{ snapshot: 'fixture', asOf: null, coverage: 'partial' as const }], outreach: null })) };
  assert.throws(() => planViewV2(DATA, adapter, request), { code: 'sheet_budget_exhausted' });
  assert.equal(adapter.writes.length, writes);
});

test('SQLite commits one authority and atomic cache, preserves aliases and rolls back without deleting seeded tabs', t => {
  const at = { dataClass: DATA, root: tempFolder(t, 'heartbeat-sheet-v2-'),
    retentionBasis: 'Synthetic fixture', expiresAt: '2099-01-01T00:00:00.000Z' };
  createInteractionStore(at);
  writeInteractionStore(at, tx => {
    addScope(tx, 'legacy-directory-fixture', 'directory');
    tx.prepare('INSERT INTO people(id,scope_id,name) VALUES(?,?,?)').run(personA, 'legacy-directory-fixture', 'Legacy Alex');
    tx.prepare(`INSERT INTO contact_methods(id,scope_id,person_id,kind,raw_value,is_primary)
      VALUES(?,?,?,?,?,0)`).run('legacy-method', 'legacy-directory-fixture', personA, 'email', 'legacy@example.invalid');
    tx.prepare('INSERT INTO person_aliases(alias_id,scope_id,person_id) VALUES(?,?,?)')
      .run('retired-alias', 'legacy-directory-fixture', personA);
  });
  const projection = () => readInteractionStore(at, tx => ({
    people: tx.prepare('SELECT * FROM people ORDER BY id').all(),
    households: tx.prepare('SELECT * FROM households ORDER BY id').all(),
    methods: tx.prepare('SELECT * FROM contact_methods ORDER BY id').all(),
    tags: tx.prepare('SELECT * FROM tag_catalogue ORDER BY id').all(),
    explicitTags: tx.prepare('SELECT * FROM person_tags ORDER BY person_id,position').all()
  }));
  const legacyProjection = projection();
  const work = fixture(), { adapter } = work, receipt = seed(work);
  assert.equal(readSheetAuthority(at), null);
  const legacy: SheetAuthority = { contract: 'legacy', binding: receipt.legacy };
  cutoverV2(DATA, adapter, { selected: legacy, seed: receipt,
    approval: { expectedDigest: planCutoverV2(DATA, adapter, receipt).digest } },
  (selected, snapshot) => saveSheetAuthority(at, { expected: legacy, selected, snapshot }));
  const selected = readSheetAuthority(at);
  assert.equal(selected?.contract, 'v2');
  if (selected?.contract !== 'v2') assert.fail();
  assert.deepEqual(readSheetCatalogue(at)?.find(tag => tag.label === 'Council, East')?.parents, ['Community', 'Not assigned']);
  const stats = () => readInteractionStore(at, tx => ({ generation: tx.metadata.generation,
    people: tx.prepare('SELECT id FROM people ORDER BY id').pluck().all(),
    methods: tx.prepare('SELECT COUNT(*) FROM contact_methods').pluck().get(),
    alias: tx.prepare('SELECT person_id FROM person_aliases WHERE alias_id=?').pluck().get('retired-alias') }));
  const before = stats();
  assert.deepEqual(before.people, [personA, personB, personC]);
  assert.equal(before.methods, 5);
  assert.equal(before.alias, personA);
  const people = adapter.tab('v2-people').rows;
  const [removed] = people.splice(3, 1);
  adapter.revision++;
  assert.deepEqual(refreshV2(DATA, adapter, selected, (current, snapshot) =>
    saveSheetAuthority(at, { expected: selected, selected: current, snapshot })),
  { status: 'rejected', stale: true, code: 'store_directory_conflict' });
  assert.deepEqual(stats(), before);
  adapter.edit(() => { people.push(removed); });
  inspectLegacyArchive(DATA, adapter, selected);
  const old = adapter.tab('legacy-people').rows[1][2];
  adapter.edit(() => { adapter.tab('legacy-people').rows[1][2] = literal('Changed opaque data'); });
  assert.throws(() => inspectLegacyArchive(DATA, adapter, selected), { code: 'sheet_legacy_diverged' });
  assert.throws(() => rollbackV2(DATA, adapter, selected, () => assert.fail()), { code: 'sheet_legacy_diverged' });
  adapter.edit(() => { adapter.tab('legacy-people').rows[1][2] = old; });
  adapter.edit(() => { people[1][1] = literal('Name edited only in v2'); });
  assert.equal(refreshV2(DATA, adapter, selected, (current, snapshot) =>
    saveSheetAuthority(at, { expected: selected, selected: current, snapshot })).status, 'current');
  const current = readSheetAuthority(at);
  assert.ok(current?.contract === 'v2');
  assert.match(JSON.stringify(projection()), /Name edited only in v2/);
  const activity = adapter.tab('v2-activity');
  const humanNote = { value: 42, formula: '=6*7', note: 'Adjacent human annotation' };
  adapter.edit(() => {
    activity.rows[0].push(literal('Annotation'));
    activity.rows[1].push(humanNote);
  });
  const view = { selected: current, view: 'activity' as const, expectedViewDigest: sheetDigest(activity),
    readSelection: () => readSheetSelection(at) };
  view.expectedViewDigest = publishViewV2(DATA, adapter, view, { expectedDigest: planViewV2(DATA, adapter, view).digest });
  assert.deepEqual(activity.rows[1][8], humanNote);
  const pendingWrite = planViewV2(DATA, adapter, view);
  const reselectLegacy = () => rollbackV2(DATA, adapter, current, (legacy, observedAt) =>
    saveSheetAuthority(at, { expected: current, selected: legacy, observedAt }));
  writeInteractionStore(at, tx => tx.prepare('INSERT INTO person_aliases(alias_id,scope_id,person_id) VALUES(?,?,?)')
    .run('v2-only-alias', 'legacy-directory-fixture', personB));
  const v2Projection = projection();
  const activeSelection = readSheetSelection(at);
  assert.throws(reselectLegacy, { code: 'store_sqlite_constraint' });
  assert.deepEqual(readSheetAuthority(at), current);
  assert.deepEqual(projection(), v2Projection);
  writeInteractionStore(at, tx => {
    tx.prepare('DELETE FROM person_aliases WHERE alias_id=?').run('v2-only-alias');
    addScope(tx, 'outreach-fixture', 'decision', ['legacy-directory-fixture']);
    tx.prepare(`INSERT INTO outreach_decisions(operation_id,scope_id,target_kind,target_id,action,timezone_basis)
      VALUES(?,?,'household',?,'reached_out','synthetic')`).run('household-decision', 'outreach-fixture', houseId);
    tx.prepare('INSERT INTO decision_members(operation_id,person_id,scope_id) VALUES(?,?,?)')
      .run('household-decision', personA, 'outreach-fixture');
  });
  assert.throws(reselectLegacy, { code: 'store_directory_conflict' });
  assert.deepEqual(readSheetSelection(at), activeSelection);
  assert.deepEqual(projection(), v2Projection);
  writeInteractionStore(at, tx => {
    tx.prepare('DELETE FROM decision_members WHERE operation_id=?').run('household-decision');
    tx.prepare('DELETE FROM outreach_decisions WHERE operation_id=?').run('household-decision');
    tx.prepare(`INSERT INTO legacy_target_crosswalk(legacy_namespace,legacy_key,scope_id,target_kind,target_id,disposition)
      VALUES(?,?,?,'person',?,'resolved')`).run('fixture', 'old-person', 'legacy-directory-fixture', personB);
  });
  assert.throws(reselectLegacy, { code: 'store_directory_conflict' });
  assert.deepEqual(readSheetSelection(at), activeSelection);
  assert.deepEqual(projection(), v2Projection);
  writeInteractionStore(at, tx => tx.prepare('DELETE FROM legacy_target_crosswalk WHERE legacy_namespace=? AND legacy_key=?')
    .run('fixture', 'old-person'));

  const tabIds = adapter.tabs.map(tab => tab.id);
  reselectLegacy();
  assert.equal(readSheetAuthority(at)?.contract, 'legacy');
  assert.equal(readSheetCatalogue(at), null);
  assert.deepEqual(projection(), legacyProjection);
  assert.equal(stats().alias, personA);
  assert.deepEqual(adapter.tabs.map(tab => tab.id), tabIds);
  const writeCount = adapter.writes.length;
  assert.throws(() => publishViewV2(DATA, adapter, view, { expectedDigest: pendingWrite.digest }), { code: 'sheet_v2_conflict' });
  assert.equal(adapter.writes.length, writeCount);
});

test('private and values-only adapters are rejected before accessing workbook input', () => {
  const { adapter, selection, layout } = fixture();
  adapter.schemaDigest = () => assert.fail('Input should not be accessed.');
  assert.throws(() => previewMigrationV2('private', adapter, selection), { code: 'private_v2_workflow_disabled' });
  assert.throws(() => readDirectoryV2(undefined, adapter, selection.workbook, layout.pins), { code: 'invalid_data_class' });
  adapter.dataClass = 'private';
  assert.throws(() => readDirectoryV2(DATA, adapter, selection.workbook, layout.pins), { code: 'private_v2_workflow_disabled' });
  adapter.dataClass = DATA;
  adapter.capabilities.richRanges = false;
  assert.throws(() => readDirectoryV2(DATA, adapter, selection.workbook, layout.pins), { code: 'sheet_v2_unsupported' });
  const denied = { dataClass: 'private', get root(): string { return assert.fail('Store root was accessed.'); } };
  assert.throws(() => readSheetAuthority(denied), { code: 'private_v2_workflow_disabled' });
});
