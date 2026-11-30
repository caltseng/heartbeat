import test, { type TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { collect } from './collect.ts';
import { handoff, period } from './demo.ts';
import { tempFolder, mappingFixture } from './fixtures.ts';
import { hash, hashJSON } from './lib.ts';
import { PEOPLE_TAB, HOUSEHOLDS_TAB, projectSheet, seedSheet } from './sheet-directory.ts';
import type { SheetWorkbook } from './sheet-directory.ts';
import { seed } from './sheet.ts';
import { curate, rhythmDueOn } from './curated.ts';
import { prayer } from './prayer.ts';
import { audienceReview } from './audience.ts';
import { reconnection } from './reconnection.ts';
import { readCollection } from './collection-store.ts';

function fixture(t: TestContext) {
  const folder = tempFolder(t, 'heartbeat-sheet-synthetic-');
  const source = handoff('google-contacts', null);
  source.pages[0].identities = ['a', 'b'].map(id => ({
    id, idKind: 'local', displayName: 'Synthetic same name', isSelf: false,
    addresses: [{ type: 'email', value: `${id}@old.example.invalid` }, { type: 'phone', value: `+1555000000${id === 'a' ? 1 : 2}` }]
  }));
  fs.writeFileSync(path.join(folder, 'input.json'), JSON.stringify(source));
  const collection = collect({ schemaVersion: 1, dataClass: 'synthetic', period, output: 'store',
    sources: [{ source: source.source, account: source.account, connector: source.connector,
      mode: 'metadata-import', input: 'input.json' }] }, folder).file;
  const mapping = mappingFixture(folder, collection, 'mapping', 'Explicit synthetic migration');
  mapping.apply([]);
  const ids = mapping.inspect().identities.map(identity => identity.personId);
  mapping.apply([
    { type: 'household', id: 'couple', label: 'Synthetic couple', people: ids },
    { type: 'household', id: 'retained-empty', label: 'Retained references', people: [] }
  ]);
  const original: SheetWorkbook = { schemaVersion: 1, dataClass: 'synthetic', spreadsheetId: 'synthetic-sheet',
    customMetadata: { untouched: true }, tabs: [{ title: 'Original household rows', format: { frozen: true },
      values: [['Household display', 'MONTHS', 'Overdue', 'Custom'], ['Unresolved display row', 3, '=TODAY()-B2', 'Keep'],
        [], ['Comment without identity', '', '', { formula: '=1+2' }]] }] };
  const snapshot = () => {
    const current = mapping.inspect();
    return seedSheet(original, current.view, current.identities);
  };
  function apply(workbook: SheetWorkbook, inputDigest?: string) {
    const file = path.join(folder, 'sheet-workbook.json');
    const bytes = JSON.stringify(workbook);
    fs.writeFileSync(file, bytes);
    return mapping.apply([{ type: 'sheet', file, inputDigest: inputDigest ?? hash(bytes) }]);
  }
  const curation = { schemaVersion: 1, dataClass: 'synthetic', collection, mapping: 'mapping', output: 'curated' };
  const inspectCurated = () => curate(curation, folder, true);
  function notes(operations: Record<string, unknown>[]) {
    const current = inspectCurated();
    return curate({ ...curation, reason: 'Synthetic original records', operations,
      expectedRevision: current.revision, mappingDigest: current.mappingDigest }, folder);
  }
  return { folder, collection, mapping, ids, original, snapshot, apply, notes, inspectCurated };
}
const table = (workbook: SheetWorkbook, title: string) => workbook.tabs.find(tab => tab.title === title).values;

test('one-time seed retains opaque tabs, rows, formulas and every distinct person; grouping is explicit', t => {
  const f = fixture(t);
  const original = structuredClone(f.original);
  const workbook = f.snapshot();
  assert.deepEqual(f.original, original);
  assert.deepEqual(workbook.tabs[0], original.tabs[0]);
  assert.deepEqual(workbook.customMetadata, original.customMetadata);
  const projected = projectSheet(workbook, 'a'.repeat(64));
  assert.equal(Object.keys(projected.people).length, 2);
  assert.deepEqual(projected.households.couple.people.sort(), [...f.ids].sort());
  for (const id of f.ids) {
    assert.equal(projected.directory.profiles[id].addresses.length, 2);
    assert.equal(projected.directory.profiles[id].displayName, 'Synthetic same name');
  }
  assert.deepEqual(projected.directory.monthRhythms, {});
  assert.throws(() => seedSheet(workbook, f.mapping.inspect().view), /already exist/);
  f.apply(workbook);
  assert.equal(f.mapping.inspect().view.directory.source, 'google-sheets');
  assert.throws(() => seedSheet(f.original, f.mapping.inspect().view), /one-time/);
});

test('Sheet adoption/refresh rejects missing individuals, referenced households, duplicate IDs and stale bytes atomically', t => {
  const f = fixture(t);
  const workbook = f.snapshot();
  const mappingFile = path.join(f.folder, 'mapping', 'identity-review.json');
  const before = fs.readFileSync(mappingFile);
  const missingPerson = structuredClone(workbook);
  table(missingPerson, PEOPLE_TAB).pop();
  const missingHousehold = structuredClone(workbook);
  table(missingHousehold, HOUSEHOLDS_TAB).pop();
  const duplicate = structuredClone(workbook);
  table(duplicate, PEOPLE_TAB).push([...table(duplicate, PEOPLE_TAB)[1]]);
  for (const invalid of [missingPerson, missingHousehold, duplicate]) {
    assert.throws(() => f.apply(invalid), /missing|Duplicate/);
    assert.deepEqual(fs.readFileSync(mappingFile), before);
  }
  assert.throws(() => f.apply(workbook, '0'.repeat(64)), { code: 'sheet_conflict' });
  assert.deepEqual(fs.readFileSync(mappingFile), before);
  f.apply(workbook);
  const other = structuredClone(workbook);
  other.spreadsheetId = 'different-sheet';
  assert.throws(() => f.apply(other), /different Sheet/);
  for (const operation of [
    { type: 'household', id: 'couple', label: 'Unreviewed replacement', people: [f.ids[0]] },
    { type: 'undo', revision: f.mapping.inspect().revision },
    { type: 'merge', people: f.ids, into: f.ids[0], evidence: [] }
  ]) assert.throws(() => f.mapping.apply([operation]), /Sheet/);
});

test('canonical Sheet addresses win over Google changes, while notes, connections, follow-ups, prayer and audience survive', t => {
  const f = fixture(t);
  const originalText = '  Synthetic original note.\r\nDo not rewrite.  ';
  f.notes([
    { type: 'note', id: 'note-a', originalText, encounteredOn: '2026-10-24', households: ['couple'], people: [f.ids[0]] },
    { type: 'connection', id: 'connection-a', occurredOn: '2026-10-24', households: ['couple'],
      people: [f.ids[0]], groupId: null, noteIds: ['note-a'], context: 'Explicit meaningful synthetic encounter' },
    { type: 'rhythm', household: 'couple', intervalDays: 21, reason: 'Existing curated rhythm' }
  ]);
  const prayerRequest = { schemaVersion: 1, dataClass: 'synthetic', collection: f.collection,
    mapping: 'mapping', curated: 'curated', output: 'prayer' };
  const prayerBefore = prayer(prayerRequest, f.folder, true);
  prayer({ ...prayerRequest, expectedRevision: 0, curatedDigest: prayerBefore.curatedDigest, reason: 'Explicit synthetic request',
    operations: [{ type: 'request', id: 'prayer-a', text: 'Synthetic request', noteIds: ['note-a'], recordedOn: null }] }, f.folder);
  const reconnect = { schemaVersion: 1, dataClass: 'synthetic', collection: f.collection,
    mapping: 'mapping', curated: 'curated', prayer: 'prayer', output: 'reconnection', period };
  const initialReview = reconnection(reconnect, f.folder);
  reconnection({ ...reconnect, expectedRevision: 0, evidenceDigest: initialReview.evidenceDigest, reason: 'Explicit synthetic follow-up',
    operations: [{ type: 'followup', id: 'followup-a', householdId: 'couple',
      text: 'Follow up on the synthetic note', noteIds: ['note-a'], dueOn: '2026-11-24' }] }, f.folder, '--request');
  const audience = { schemaVersion: 1, dataClass: 'synthetic', collection: f.collection, mapping: 'mapping',
    curated: 'curated', output: 'audience' };
  const inspected = audienceReview(audience, f.folder);
  const selection = { purpose: 'Synthetic update', households: [{ householdId: 'couple', included: true,
    reason: 'Explicit selection', wording: { text: 'Synthetic wording', reason: 'Explicit preference' } }],
  recipients: [] };
  audienceReview({ ...audience, expectedRevision: 0, inputsDigest: inspected.inputsDigest,
    reason: 'Explicit audience', audience: selection }, f.folder, 'request');
  const files = ['curated', 'prayer', 'reconnection', 'audience']
    .map(name => path.join(f.folder, name, `${name}.json`));
  const bytes = files.map(file => fs.readFileSync(file));
  const workbook = f.snapshot();
  table(workbook, PEOPLE_TAB)[1][2] = 'Synthetic corrected name';
  table(workbook, PEOPLE_TAB)[1][3] = JSON.stringify(['new@example.invalid', 'second@example.invalid']);
  f.apply(workbook);
  files.forEach((file, index) => assert.deepEqual(fs.readFileSync(file), bytes[index]));
  assert.equal(f.inspectCurated().records.notes['note-a'].originalText, originalText);
  assert.equal(f.inspectCurated().lastConfirmedConnections['couple'], '2026-10-24');
  assert.equal(f.inspectCurated().records.rhythms['couple'].intervalDays, 21);
  assert.equal(prayer(prayerRequest, f.folder, true).requests['prayer-a'].text, 'Synthetic request');
  assert.equal(reconnection(reconnect, f.folder).records.followups['followup-a'].text, 'Follow up on the synthetic note');
  let candidates = audienceReview(audience, f.folder).candidates;
  assert.equal(candidates.length, 2);
  assert.deepEqual(candidates.find(row => row.personId === table(workbook, PEOPLE_TAB)[1][0]).addresses
    .map(row => row.address), ['new@example.invalid', 'second@example.invalid']);
  const changed = readCollection(f.collection).value;
  for (const row of Object.values(changed.reconciliation.records)) {
    row.record.displayName = 'Synthetic competing source name';
    row.record.addresses = [{ type: 'email', value: 'competing@example.invalid' }];
  }
  fs.writeFileSync(f.collection, JSON.stringify(changed));
  const stale = f.mapping.inspect();
  f.mapping.apply([{ type: 'refresh', identityKeys: stale.changedIdentityKeys }]);
  assert.equal(f.mapping.inspect().identities[0].displayName, 'Synthetic corrected name');
  candidates = audienceReview(audience, f.folder).candidates;
  assert.ok(candidates.every(row => row.addresses.every(address => address.address !== 'competing@example.invalid')));
  files.forEach((file, index) => assert.deepEqual(fs.readFileSync(file), bytes[index]));
});

test('month cadence is explicit, clamps calendar month ends, and leaves original day rhythms stored', t => {
  const f = fixture(t);
  f.notes([
    { type: 'rhythm', household: 'couple', intervalDays: 21, reason: 'Preserved legacy choice' },
    { type: 'connection', id: 'connected', occurredOn: '2026-10-24', households: ['couple'],
      people: [], groupId: null, noteIds: [], context: 'Confirmed synthetic encounter' }
  ]);
  const stored = fs.readFileSync(path.join(f.folder, 'curated', 'curated.json'));
  const workbook = f.snapshot();
  table(workbook, HOUSEHOLDS_TAB)[0].push('interval_months');
  table(workbook, HOUSEHOLDS_TAB)[1].push(1);
  f.apply(workbook);
  const rhythm = f.inspectCurated().records.rhythms['couple'];
  assert.deepEqual({ days: rhythm.intervalDays, months: rhythm.intervalMonths }, { days: null, months: 1 });
  assert.equal(rhythmDueOn('2024-01-31', rhythm), '2024-02-29');
  assert.equal(rhythmDueOn('2025-01-31', rhythm), '2025-02-28');
  assert.equal(rhythmDueOn('2026-12-31', rhythm), '2027-01-31');
  assert.throws(() => rhythmDueOn('9999-12-31', rhythm), /calendar range/);
  assert.throws(() => f.notes([{ type: 'rhythm', household: 'couple', intervalDays: 30, reason: 'Wrong unit' }]), /Sheet-managed/);
  const request = { schemaVersion: 1, dataClass: 'synthetic', collection: f.collection, mapping: 'mapping',
    curated: 'curated', output: 'reconnection', period };
  const due = reconnection(request, f.folder).recommendations.find(row => row.householdId === 'couple');
  assert.equal(due.reasons.find(reason => reason.code === 'curated_rhythm_due').dueOn, '2026-11-24');
  const before = reconnection({ ...request, period: { ...period, asOf: '2026-11-23T20:00:00Z' } }, f.folder);
  assert.ok(!before.recommendations.some(row => row.householdId === 'couple'));
  assert.deepEqual(fs.readFileSync(path.join(f.folder, 'curated', 'curated.json')), stored);
});

test('CSV seeding preserves unnamed rows, full original bytes and separate addresses, with no name-based deduplication', t => {
  const f = fixture(t);
  const csv = Buffer.from('Name,E-mail 1 - Value,Phone 1 - Value,Custom\r\n' +
    '"Synthetic duplicate","one@example.invalid ::: two@example.invalid","+15550000003",keep\r\n' +
    '"Synthetic duplicate",three@example.invalid,+15550000004,keep-too\r\n' +
    ',,,unrecognized-only-person\r\n');
  fs.writeFileSync(path.join(f.folder, 'seed.csv'), csv);
  const workbookFile = path.join(f.folder, 'original.json');
  fs.writeFileSync(workbookFile, JSON.stringify(f.original));
  const current = f.mapping.inspect();
  const request = { schemaVersion: 1, dataClass: 'synthetic', workbook: workbookFile,
    workbookDigest: hash(fs.readFileSync(workbookFile)), collection: f.collection, mapping: 'mapping',
    mappingDigest: hashJSON({ revision: current.revision, view: current.view }), csv: 'seed.csv', output: 'sheet-seed.json' };
  const file = seed(request, f.folder).file;
  const workbook = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(workbook.tabs[0], f.original.tabs[0]);
  assert.deepEqual(Buffer.from(workbook.heartbeatSeedCSV.bytes, 'base64'), csv);
  const projected = projectSheet(workbook, hash(fs.readFileSync(file)));
  assert.equal(Object.keys(projected.people).length, 5);
  const additions = Object.entries(projected.directory.profiles).filter(([id]) => !f.ids.includes(id));
  assert.equal(additions.length, 3);
  assert.equal(additions.filter(([, person]) => person.displayName === 'Synthetic duplicate').length, 2);
  assert.equal(additions.find(([, person]) => person.displayName === null)[1].addresses.length, 0);
  assert.equal(projected.households.couple.people.length, 2);
  assert.equal(Object.values(projected.households).flatMap(household => household.people).length, 2);
  assert.throws(() => seed(request, f.folder), { code: 'EEXIST' });
  f.apply(workbook);
  assert.equal(Object.keys(f.mapping.inspect().view.people).length, 5);
});

test('new source identities remain unresolved until explicitly assigned to an existing Sheet person', t => {
  const f = fixture(t);
  f.apply(f.snapshot());
  const collection = readCollection(f.collection).value;
  const key = JSON.stringify(['google-contacts', 'fixture-account', 'identity', 'new-source-row']);
  collection.reconciliation.records[key] = { revision: '$initial', editedBy: [], deletedBy: [],
    record: { type: 'identity', idKind: 'local', displayName: 'Synthetic same name', isSelf: false,
      addresses: [{ type: 'email', value: 'extra@example.invalid' }] } };
  fs.writeFileSync(f.collection, JSON.stringify(collection));
  f.mapping.apply([]);
  const current = f.mapping.inspect();
  assert.equal(Object.keys(current.view.people).length, 2);
  assert.ok(current.sourceIdentities.some(row => row.key === key && row.personId === null));
  f.mapping.apply([{ type: 'assign', identityKey: key, personId: f.ids[0] }]);
  assert.equal(f.mapping.inspect().view.assignments[key], f.ids[0]);
  assert.ok(f.mapping.inspect().identities.every(person =>
    !person.addresses.some(address => address.value === 'extra@example.invalid')));
  assert.throws(() => f.mapping.apply([{ type: 'assign', identityKey: key, personId: f.ids[1] }]), /Reassigning/);
});

test('Sheet CLI and import deny private runs and invalid membership/formulas without touching source files', t => {
  const f = fixture(t);
  const workbook = f.snapshot();
  const privateWorkbook = { ...workbook, dataClass: 'private' };
  assert.throws(() => f.apply(privateWorkbook), { code: 'private_collection_disabled' });
  assert.throws(() => seed({ dataClass: 'private', workbook: 'DO-NOT-READ' }, f.folder), { code: 'private_collection_disabled' });
  const invalid = structuredClone(workbook);
  table(invalid, PEOPLE_TAB)[1][1] = 'unknown';
  assert.throws(() => f.apply(invalid), /membership/);
  const formula = structuredClone(workbook);
  table(formula, HOUSEHOLDS_TAB)[0].push('interval_months');
  table(formula, HOUSEHOLDS_TAB)[1].push('=1+1');
  assert.throws(() => f.apply(formula), /calendar months/);
  const input = path.join(f.folder, 'sheet-workbook.json');
  fs.writeFileSync(input, JSON.stringify(workbook));
  const cli = path.join(__dirname, 'sheet.ts');
  const valid = spawnSync(process.execPath, ['--import', 'tsx', cli, '--inspect', input], { encoding: 'utf8' });
  assert.equal(valid.status, 0, valid.stderr);
  fs.writeFileSync(input, JSON.stringify(privateWorkbook));
  const denied = spawnSync(process.execPath, ['--import', 'tsx', cli, '--inspect', input], { encoding: 'utf8' });
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /private_collection_disabled/);
  assert.doesNotMatch(denied.stdout + denied.stderr, /Synthetic same name|example\.invalid/);
});
