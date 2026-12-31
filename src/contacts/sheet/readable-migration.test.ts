import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { tempFolder } from '../dev/fixtures.ts';
import { hash } from '../core/lib.ts';
import { loadWithReviewEdits } from '../preview/review-edits.ts';
import { prepareContactPreview } from '../preview/contact-csv.ts';
import { prepareLinkPeople } from '../preview/link-people-data.ts';
import { COVERAGE_LEDGER } from '../preview/coverage-ledger.ts';
import { groupTagData } from '../preview/group-tag-panel.ts';
import { compareReadablePreviews, savedRefreshBuild } from '../preview/readable-paired-build.ts';
import { convertRefreshRecipe } from '../preview/private-refresh-config.ts';
import { RECEIPT_KIND } from '../protected/native-meta-run.ts';
import { ALLOWED_FIELDS, parseRunRequest, RUN_REQUEST_KIND } from '../protected/run-request.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { ALIASES_COLUMN, contactRowParity, HOUSEHOLD_NAME_COLUMN, LEGACY_FAITH_COLUMN, readableContactRows,
  readableSheet } from '../model/sheet-readable.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, HOUSEHOLDS_TAB, MERGED_INTO_COLUMN } from '../model/sheet-tables.ts';
import { planContactMethodAdd } from './helper-contact-methods.ts';
import { createdRowUnchanged, planCreateContact } from './helper-create-contact.ts';
import { mergeCellsMatch, planSheetMerge, withMergeCells } from './helper-merges.ts';
import { undoPlan } from './helper-saves.ts';
import { migrateReadableSheet } from './readable-migration.ts';
import { executeMigrationCli } from './readable-migration-grid.ts';
import { executeGwscli } from './triage-sync.ts';

test('a failed gwscli call reports only its failure class', t => {
  const node = (script: string) => () => executeMigrationCli(process.execPath, ['-e', script]);
  const missing = path.join(path.dirname(process.execPath), 'missing-gwscli.exe');
  assert.throws(() => executeMigrationCli(missing, ['sheets', 'get_spreadsheet']), { code: 'gwscli_not_launched' });
  assert.throws(() => executeMigrationCli(missing, ['sheets', 'update_spreadsheet']), { code: 'gwscli_not_launched' });
  assert.throws(node('process.stderr.write("Please sign in again: token expired"); process.exit(1)'), { code: 'gwscli_not_signed_in' });
  assert.throws(node('process.stderr.write("403 PERMISSION_DENIED"); process.exit(1)'), { code: 'sheet_access_denied' });
  // A clean exit with an auth notice is a refreshed token on a read, but an unconfirmed write.
  const refreshed = path.join(tempFolder(t, 'heartbeat-gwscli-'), 'refreshed.js');
  fs.writeFileSync(refreshed, 'process.stderr.write("Refreshing auth token secret-detail"); process.stdout.write("{}")');
  const notices: string[] = [];
  assert.equal(executeMigrationCli(process.execPath, [refreshed, 'get_spreadsheet'], kind => notices.push(kind)).toString(), '{}');
  assert.deepEqual(notices, ['auth']);
  assert.throws(() => executeMigrationCli(process.execPath, [refreshed, 'update_spreadsheet'], kind => notices.push(kind)),
    { code: 'write_unconfirmed' });
  assert.deepEqual(notices, ['auth']);
  const limits = { timeoutMs: 60000, maxBytes: 1024 * 1024 };
  assert.equal(executeGwscli(process.execPath, [refreshed], limits, kind => notices.push(kind)).toString(), '{}');
  assert.deepEqual(notices, ['auth', 'auth']);
  assert.throws(() => executeGwscli(process.execPath, ['-e', 'process.exit(1)'], limits), { code: 'gwscli_failed' });
  assert.throws(node('process.exit(3)'), (error: Error & { code?: string }) =>
    error.code === 'sheet_read_failed' && /exit 3/.test(error.message) && !/process/.test(error.message));
  assert.throws(node('process.stdout.write(Buffer.alloc(11 * 1024 * 1024))'), { code: 'sheet_range_full' });
  assert.equal(executeMigrationCli(process.execPath, ['-e', 'process.stdout.write("{}")']).toString(), '{}');
});

const now = '2026-11-26T12:00:00.000Z', active = 'Contacts', trial = 'Readable trial', backup = 'Contacts - 2026-11-26';
const people = (): unknown[][] => [
  ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows',
    'Household (review)', FRIENDSHIP_TAGS_COLUMN, CHRISTIAN_STATUS_COLUMN, MERGED_INTO_COLUMN, 'Future field'],
  ['c-1', 'Avery Fixture', '[{"First Name":"Av;ey","Last Name":"Fixture","previous":true}]',
    '[{"label":"* Other","value":"a@example.invalid"},{"label":"Other","value":"a@example.invalid","more":3}]',
    '[{"label":"Mobile","value":"+1 202 555 0100"}]', '[{"formatted":"12 Test Road\\nUnit 3","extra":1}]',
    '["csv-row:2"]', 'h-1', '["Book, Club","A\\\\B"]', 'TRUE', '', 'kept'],
  ['c-2', 'Alternate Fixture', '[]', '[]', '[]', '[]', '["csv-row:3"]', 'h-1', '[]', 'not_sure', 'c-1'],
  [],
  ['c-3', 'Robin Synthetic', '[]', '[]', '[]', '[]', '["csv-row:4"]', '', '[]', false],
  ['c-4', 'Morgan Example', '[]', '[]', '[]', '[]', '["csv-row:5"]']
];
const households = () => [['household_id', 'label'], ['h-1', 'Fixture household'], ['h-2', 'Other household']];
const names = new Map(households().slice(1).map(([id, label]) => [id, label]));
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
const snapshot = (values: unknown[][]) => ({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
  spreadsheetId: 'synthetic-sheet', selectedTab: active, retrievedAt: now, asOf: now,
  tabs: [{ title: active, values }, { title: HOUSEHOLDS_TAB, values: households() }] });

test('readable contacts preserve every row and decode ordinary hand edits without reassigning retained data', () => {
  const legacy = people(), values = readableContactRows(legacy, names), [header, row] = values;
  assert.equal(contactRowParity(legacy, values, names), 4);
  const project = () => projectPreviewSheet(encode(snapshot(values)), 'private', now);
  assert.equal(project().sheet.identityFingerprint, projectPreviewSheet(encode(snapshot(legacy)), 'private', now).sheet.identityFingerprint);
  assert.equal(header[0], 'Name');
  assert.equal(row[header.indexOf(HOUSEHOLD_NAME_COLUMN)], 'Fixture household');
  assert.equal(row[header.indexOf(CHRISTIAN_STATUS_COLUMN)], true);
  assert.equal(values[2][header.indexOf(LEGACY_FAITH_COLUMN)], 'not_sure');
  values[2][header.indexOf('Name')] = 'Edited merged alias';
  assert.throws(() => contactRowParity(legacy, values, names), /parity/);
  const append = (column: string, suffix: string) => {
    const index = header.indexOf(column);
    row[index] = String(row[index]) + suffix;
  };
  append(ALIASES_COLUMN, '; Ace Fixture');
  append('Phone numbers', '\n+1 202 555 0101');
  row[header.indexOf('Email addresses')] = 'a@example.invalid [2]';
  append('Postal addresses', '\n7 Example Rd');
  append(FRIENDSHIP_TAGS_COLUMN, ', Hiking');
  row[header.indexOf(HOUSEHOLD_NAME_COLUMN)] = 'Other household';
  const [person, unchecked, blank] = project().contacts;
  assert.deepEqual(person.sheet.fields['Name details'], [{ 'First Name': 'Av;ey', 'Last Name': 'Fixture', previous: true }, 'Ace Fixture']);
  assert.deepEqual(person.sheet.fields['Email addresses'], [{ label: 'Other', value: 'a@example.invalid', more: 3 }]);
  assert.deepEqual(person.sheet.fields['Postal addresses'], [{ formatted: '12 Test Road\nUnit 3', extra: 1 }, '7 Example Rd']);
  assert.deepEqual(person.addresses.filter(item => item.type === 'phone').map(item => item.value), ['+1 202 555 0100', '+1 202 555 0101']);
  assert.deepEqual(person.sheet.friendshipTags, ['Book, Club', 'A\\B', 'Hiking']);
  assert.equal(person.sheet.householdId, 'h-2');
  assert.deepEqual([unchecked, blank].map(contact => [contact.sheet.christianStatusNative, contact.sheet.christianStatusBlank]),
    [[true, false], [false, true]]);
});

test('legacy custom columns using readable headers or the escape prefix survive migration', () => {
  const legacy = people(), columns = [ALIASES_COLUMN, HOUSEHOLD_NAME_COLUMN, 'Retained name details',
    'Phone number details', LEGACY_FAITH_COLUMN, `Legacy column: ${ALIASES_COLUMN}`, 'Legacy column: custom'];
  legacy[0].push(...columns);
  legacy[1].push(...columns.map((_, i) => `custom value ${i}`));
  assert.equal(readableSheet(legacy[0]), false);
  const converted = readableContactRows(legacy, names);
  assert.equal(readableSheet(converted[0]), true);
  assert.equal(contactRowParity(legacy, converted, names), 4);
  const project = (rows: unknown[][]) => projectPreviewSheet(encode(snapshot(rows)), 'private', now).contacts[0].sheet;
  assert.deepEqual(project(converted).fields, project(legacy).fields);
  assert.equal(project(converted).christianStatusNative, true);
});

test('readable method add keeps structured details and Undo rejects a changed companion cell', () => {
  const rows = readableContactRows(people(), names);
  const plan = planContactMethodAdd({ contactId: 'c-1', email: 'new@example.invalid', phone: null,
    before: { emails: ['a@example.invalid', 'a@example.invalid'], phones: ['+1 202 555 0100'] } }, rows, 100);
  assert.equal(plan.kind, 'write');
  if (plan.kind !== 'write') return;
  for (const cell of plan.cells) rows[cell.row][cell.column] = cell.written;
  const entry = { id: 'save', at: now, kind: 'contact' as const, state: 'saved' as const, summary: '', cells: plan.cells, sheetIds: { selected: 7 } };
  assert.equal(undoPlan(entry, () => rows).ok, true);
  rows[1][rows[0].indexOf('Email address details')] = '[]';
  assert.equal(undoPlan(entry, () => rows).ok, false);
});

const enteredCells = (values: unknown[][]) => values.map(row => row.map(cell =>
  cell === '' ? null : typeof cell === 'string' || typeof cell === 'boolean' || typeof cell === 'number' ? cell : null));

test('creating a readable contact writes plain fields and refuses Undo after a hand edit', () => {
  const values = readableContactRows(people(), names), entered = enteredCells(values);
  const plan = planCreateContact({ kind: 'contact-create', requestId: '12345678-9abc-4def-8123-456789abcdef',
    name: 'New Fixture', email: 'new@example.invalid', phone: '+1 202 555 0180', tag: 'Book, Club',
    christianStatus: true }, values, entered, 100);
  assert.ok(plan.kind === 'write');
  const written = [...values, [] as unknown[]];
  for (const cell of plan.cells) written[cell.row][cell.column] = cell.written;
  const contact = projectPreviewSheet(encode(snapshot(written)), 'private', now).contacts.find(row => row.id === plan.contact.id);
  assert.deepEqual(contact?.addresses.map(method => method.value).sort(), ['+1 202 555 0180', 'new@example.invalid']);
  assert.deepEqual(contact?.sheet.friendshipTags, ['Book, Club']);
  assert.equal(contact?.sheet.christianStatusNative, true);
  assert.equal(written.at(-1)?.[written[0].indexOf('Email addresses')], 'new@example.invalid');
  assert.equal(createdRowUnchanged(plan, enteredCells(written), written), true);
  written.at(-1)![written[0].indexOf(ALIASES_COLUMN)] = 'Added nickname';
  assert.equal(createdRowUnchanged(plan, enteredCells(written), written), false);
});

test('legacy and readable merge plans agree on the fuller row and break ties by Sheet order', () => {
  const project = (rows: unknown[][]) => projectPreviewSheet(encode(snapshot(rows)), 'private', now);
  for (const { details, survivor, duplicate } of [
    { details: ['Later Alias', { 'First Name': 'Other', 'Last Name': 'Alias' }], survivor: 'later', duplicate: 'first' },
    { details: ['Later Alias'], survivor: 'first', duplicate: 'later' },
  ]) {
    const legacy = [
      ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows',
        'Household (review)', MERGED_INTO_COLUMN],
      ['first', 'First Fixture', '[]', '[{"label":"","value":"first@example.invalid"}]', '[]', '[]', '[]', '', ''],
      ['later', 'Later Fixture', JSON.stringify(details), '[]', '[]', '[]', '[]', '', ''],
      ['existing', 'Existing Alias', '[]', '[]', '[]', '[]', '[]', '', 'first'],
    ];
    const readable = readableContactRows(legacy, names);
    const apply = (rows: unknown[][]) => {
      const values = enteredCells(rows);
      const { cells, ...review } = planSheetMerge({ sheetId: 7, values, entered: values }, project(values), ['later', 'first'],
        { limit: 30, isBusiness: () => false });
      const written = withMergeCells<unknown>(values, cells, cell => cell.written);
      const merged = project(written);
      assert.deepEqual(merged.contacts.map(contact => contact.id), [survivor]);
      assert.deepEqual(merged.sheet.aliases?.map(alias => [alias.id, alias.targetId]).sort(),
        [[duplicate, survivor], ['existing', survivor]].sort());
      assert.deepEqual(merged.contacts[0].sheet.fields['Name details'], details);
      assert.deepEqual(merged.contacts[0].sheet.fields['Email addresses'], [{ label: '', value: 'first@example.invalid' }]);
      return { review, written };
    };
    const before = apply(legacy), after = apply(readable);
    assert.equal(before.review.survivor, survivor);
    assert.deepEqual(after.review, before.review);
    const sheetValues = (rows: unknown[][]) => rows.map(row => row.map(cell => cell ?? ''));
    assert.equal(contactRowParity(sheetValues(before.written), sheetValues(after.written), names), 3);
  }
});

test('readable merge keeps inherited method details and pins unchanged companions for Undo', () => {
  const legacy = people();
  legacy[4][3] = '[{"label":"","value":"robin@example.invalid"}]';
  const values = enteredCells(readableContactRows(legacy, names));
  const grid = { sheetId: 7, values, entered: values }, project = (rows: unknown[][]) =>
    projectPreviewSheet(encode(snapshot(rows)), 'private', now);
  const plan = planSheetMerge(grid, project(values), ['c-1', 'c-3'], { limit: 30, isBusiness: () => false, choice: true });
  const written = withMergeCells<unknown>(values, plan.cells, cell => cell.written);
  const saved = { ...grid, values: written, entered: enteredCells(written) };
  assert.equal(mergeCellsMatch(saved, plan.cells, cell => cell.written), true);
  assert.deepEqual(project(written).contacts[0].sheet.fields['Email addresses'], [
    { label: '* Other', value: 'a@example.invalid' }, { label: 'Other', value: 'a@example.invalid', more: 3 },
    { label: '', value: 'robin@example.invalid' }
  ]);
  const restored = withMergeCells(written, plan.cells.filter(cell => cell.row > 0), cell => cell.prior);
  assert.equal(project(restored).sheet.identityFingerprint, project(values).sheet.identityFingerprint);
  const companion = written[0].indexOf('Email address details');
  saved.values[1][companion] = saved.entered[1][companion] = '[]';
  assert.equal(mergeCellsMatch(saved, plan.cells, cell => cell.written), false);
});

type Properties = { title: string; sheetId: number; gridProperties: { rowCount: number; columnCount: number } };
type GridRequest = {
  addSheet?: { properties: Properties };
  updateCells?: { start: { sheetId: number; rowIndex: number }; rows: { values: { userEnteredValue?: object }[] }[] };
  updateSheetProperties?: { properties: Pick<Properties, 'title' | 'sheetId'> };
  setDataValidation?: { range: { sheetId: number; startRowIndex: number; endRowIndex: number; startColumnIndex: number };
    rule: { condition: { type: string } } };
  updateDimensionGroup?: { dimensionGroup: { collapsed: boolean } };
};
type UncertainWrite = 'add' | 'rename' | 'rename-before';
function harness(t: TestContext) {
  const dir = tempFolder(t, 'heartbeat-readable-'), folder = path.join(dir, 'trial'), snapshotFile = path.join(dir, 'shared.json');
  fs.mkdirSync(folder);
  fs.writeFileSync(snapshotFile, encode(snapshot(people())));
  const helperConfig = path.join(dir, 'helper.json'), refreshConfig = path.join(dir, 'refresh.json');
  const reviewEdits = path.join(dir, 'edits.json'), target = path.join(dir, 'published');
  const triageFile = path.join(dir, 'triage.html');
  fs.mkdirSync(target);
  fs.writeFileSync(reviewEdits, encode({ kind: 'heartbeat-edits', entries: {} }));
  fs.writeFileSync(triageFile, '');
  fs.writeFileSync(helperConfig, encode({ schemaVersion: 1, dataClass: 'private', kind: 'triage-sync-config',
    sheetFile: snapshotFile, triageFile, range: 'A1:AD100' }));
  fs.writeFileSync(refreshConfig, encode({ schemaVersion: 1, kind: 'heartbeat-private-refresh', runDirectory: 'run',
    publishTargets: ['published'], sources: {}, recipe: { args: ['--sheet', snapshotFile, '--review-edits', 'edits.json'] } }));
  const file = path.join(dir, 'request.json'), request = { schemaVersion: 1, kind: 'heartbeat-readable-sheet',
    spreadsheetId: 'synthetic-sheet', activeTab: active, trialTab: trial, backupTab: backup, helperConfig, refreshConfig,
    snapshotFile, gwscli: path.join(dir, 'gwscli.exe'), baseline: 'a'.repeat(40), candidate: 'b'.repeat(40) };
  fs.writeFileSync(file, encode(request));
  const tabs = new Map([['legacy', { properties: { title: active, sheetId: 7, gridProperties: { rowCount: 100, columnCount: 30 } }, values: people() }],
    ['household', { properties: { title: HOUSEHOLDS_TAB, sheetId: 8, gridProperties: { rowCount: 100, columnCount: 26 } }, values: households() }]]);
  const writes: GridRequest[][] = [];
  let formula = false, landed: UncertainWrite | null = null, readFailsAfterWrite = false, extraCheckboxRows = 0;
  const execute = (args: string[]) => {
    if (args[1] === 'get_spreadsheet') {
      if (readFailsAfterWrite && writes.length) throw Object.assign(new Error('Signed out'), { code: 'gwscli_not_signed_in' });
      const ranges = args.filter(arg => arg.startsWith('--ranges='));
      return encode({ content: { sheets: [...tabs.values()].flatMap(({ properties, values }) => !ranges.length ?
        [{ properties }] : ranges.some(range => range.startsWith(`--ranges='${properties.title}'!`)) ? [{ properties, data: [{
          rowData: values.map((row, i) => ({ values: [...row].map((v, j) => {
            if (v === '' || v == null) return {};
            const effectiveValue = typeof v === 'boolean' ? { boolValue: v } : { stringValue: v };
            const userEnteredValue = formula && properties.sheetId === 7 && i === 1 && j === 1 ? { formulaValue: '="fixture"' } : effectiveValue;
            return { effectiveValue, userEnteredValue };
          }) }))
        }] }] : []) } });
    }
    assert.equal(args[1], 'update_spreadsheet');
    const requests: GridRequest[] = args.filter(arg => arg.startsWith('--requests=')).map(arg => JSON.parse(arg.slice('--requests='.length)));
    writes.push(requests);
    if (landed === 'rename-before' && requests.some(r => r.updateSheetProperties)) {
      landed = null;
      throw Object.assign(new Error('Unconfirmed Sheet write'), { code: 'write_unconfirmed' });
    }
    for (const entry of requests) {
      if (entry.addSheet) tabs.set('readable', { properties: entry.addSheet.properties, values: [] });
      if (entry.updateCells) {
        const { start, rows } = entry.updateCells;
        const tab = tabs.get('readable')!;
        assert.equal(start.sheetId, tab.properties.sheetId);
        // Like Sheets, updateCells writes only the cells it is given and keeps everything else in the row.
        for (const [i, row] of rows.entries()) {
          const target = tab.values[start.rowIndex + i] ??= [];
          row.values.forEach((cell, j) => { target[j] = cell.userEnteredValue ? Object.values(cell.userEnteredValue)[0] : ''; });
        }
      }
      if (entry.updateSheetProperties) {
        const { sheetId, title } = entry.updateSheetProperties.properties;
        assert.equal([...tabs.values()].some(tab => tab.properties.title === title), false);
        [...tabs.values()].find(tab => tab.properties.sheetId === sheetId)!.properties.title = title;
      }
    }
    // Like Sheets, a checkbox rule fills its empty cells with FALSE.
    for (const { setDataValidation: rule } of requests) if (rule?.rule.condition.type === 'BOOLEAN') {
      const tab = [...tabs.values()].find(entry => entry.properties.sheetId === rule.range.sheetId)!;
      const column = rule.range.startColumnIndex, end = rule.range.endRowIndex + extraCheckboxRows;
      for (let i = rule.range.startRowIndex; i < end; i++) {
        const row = tab.values[i] ??= [];
        while (row.length < column) row.push('');
        if (row[column] === undefined || row[column] === '') row[column] = false;
      }
    }
    if (requests.some(r => landed === 'add' && r.addSheet || landed === 'rename' && r.updateSheetProperties)) {
      landed = null;
      throw Object.assign(new Error('Unconfirmed Sheet write'), { code: 'write_unconfirmed' });
    }
    return encode({});
  };
  const run = (action: 'trial' | 'cutover' | 'rollback', confirmPaused = true) =>
    migrateReadableSheet(action, file, folder, { execute, confirmPaused, now: () => now, trialId: () => 55,
      verifyCandidate: head => assert.equal(head, 'b'.repeat(40), 'Expected the tested revision') });
  const approve = (revisions: Partial<Pick<typeof request, 'baseline' | 'candidate'>> = {}) => {
    const { requestDigest, legacySnapshot, readableSnapshot, buildAt } = JSON.parse(fs.readFileSync(path.join(folder, 'trial.json'), 'utf8'));
    fs.writeFileSync(path.join(folder, 'paired.json'), encode({ kind: 'heartbeat-readable-paired', status: 'passed',
      baseline: request.baseline, candidate: request.candidate, ...revisions, requestDigest, legacySnapshot, readableSnapshot, buildAt,
      inputDigest: savedRefreshBuild(refreshConfig).inputDigest, counts: { contacts: 3 } }));
  };
  return { run, tabs, writes, approve, folder, snapshotFile, refreshConfig, target, reviewEdits, formula: () => { formula = true; },
    uncertain: (mutation: UncertainWrite) => { landed = mutation; }, readFailsAfterWrite: () => { readFailsAfterWrite = true; },
    extendCheckboxes: (rows: number) => { extraCheckboxRows = rows; } };
}

test('checkboxes cover only planned rows, and rows holding only an unchecked box read as blank', t => {
  const h = harness(t);
  h.extendCheckboxes(5);
  assert.deepEqual(h.run('trial'), { rows: 4, tabsCreated: 1 });
  const rule = h.writes[0].find(request => request.setDataValidation)!.setDataValidation!;
  assert.equal(rule.range.endRowIndex, h.tabs.get('legacy')!.values.length);
  assert.equal(h.tabs.get('readable')!.values.length, h.tabs.get('legacy')!.values.length + 5);
});

test('a read failure after this run wrote is an unconfirmed write, not a clean stop', t => {
  const h = harness(t);
  h.readFailsAfterWrite();
  assert.throws(() => h.run('trial'), { code: 'write_unconfirmed' });
  assert.ok(h.writes.length > 0);
});

test('the trial leaves legacy and shared bytes untouched; cutover and rollback swap titles by ID without losing later edits', t => {
  const h = harness(t), pinned = hash(fs.readFileSync(h.snapshotFile));
  const legacyRows = structuredClone(h.tabs.get('legacy')!.values);
  assert.deepEqual(h.run('trial'), { rows: 4, tabsCreated: 1 });
  assert.deepEqual(h.tabs.get('legacy')!.values, legacyRows);
  assert.equal(hash(fs.readFileSync(h.snapshotFile)), pinned);
  assert.ok(h.writes[0].some(request => request.setDataValidation?.rule.condition.type === 'BOOLEAN'));
  assert.ok(h.writes[0].some(request => request.updateDimensionGroup?.dimensionGroup.collapsed === true));
  assert.throws(() => h.run('cutover', false), /Pause/);
  h.approve();
  h.tabs.get('legacy')!.values[1][1] = 'Later source edit';
  assert.throws(() => h.run('cutover'), /regenerate/);
  assert.equal(h.tabs.get('legacy')!.properties.title, active);
  h.tabs.get('legacy')!.values[1][1] = legacyRows[1][1];
  const house = h.tabs.get('household')!;
  house.properties.sheetId = 12;
  assert.throws(() => h.run('cutover'), /household tab changed/);
  house.properties.sheetId = 8;
  const config = fs.readFileSync(h.refreshConfig), other = path.join(h.folder, 'other.json');
  fs.copyFileSync(h.snapshotFile, other);
  fs.writeFileSync(h.refreshConfig, config.toString().replace(JSON.stringify(h.snapshotFile), JSON.stringify(other)));
  assert.throws(() => h.run('cutover'), /same local migration snapshot/);
  fs.writeFileSync(h.refreshConfig, config);
  h.uncertain('rename');
  assert.throws(() => h.run('cutover'), /Unconfirmed/);
  assert.equal(h.tabs.get('legacy')!.properties.title, backup);
  assert.equal(hash(fs.readFileSync(h.snapshotFile)), pinned);
  assert.equal(hash(fs.readFileSync(path.join(h.folder, 'pre-cutover.json'))), pinned);
  assert.deepEqual(h.run('cutover'), { rows: 4, tabsRenamed: 0 });
  assert.notEqual(hash(fs.readFileSync(h.snapshotFile)), pinned);
  assert.equal(h.tabs.get('readable')!.properties.title, active);
  assert.equal(JSON.parse(fs.readFileSync(h.snapshotFile, 'utf8')).tabs[0].sheetId, h.tabs.get('readable')!.properties.sheetId);
  h.tabs.get('readable')!.values[1][0] = 'Later readable edit';
  assert.deepEqual(h.run('rollback'), { rows: 4, tabsRenamed: 2 });
  assert.equal(h.tabs.get('readable')!.values[1][0], 'Later readable edit');
  assert.equal(h.tabs.get('readable')!.properties.title, trial);
  assert.deepEqual(h.tabs.get('legacy')!.values, legacyRows);
  assert.equal(JSON.parse(fs.readFileSync(h.snapshotFile, 'utf8')).tabs[0].sheetId, h.tabs.get('legacy')!.properties.sheetId);
});

test('cutover refuses unapproved revisions and changed refresh inputs before renaming', t => {
  const h = harness(t);
  h.run('trial');
  const edits = fs.readFileSync(h.reviewEdits), writes = h.writes.length;
  for (const revisions of [{ baseline: 'c'.repeat(40) }, { candidate: 'd'.repeat(40) }]) {
    h.approve(revisions);
    assert.throws(() => h.run('cutover'), /approved revisions/);
  }
  h.approve();
  fs.writeFileSync(h.reviewEdits, encode({ kind: 'heartbeat-edits', entries: { 'fixture:choice': 'later-choice' } }));
  assert.throws(() => h.run('cutover'), /saved refresh inputs/);
  fs.writeFileSync(h.reviewEdits, edits);
  fs.writeFileSync(path.join(h.target, COVERAGE_LEDGER), '{}');
  assert.throws(() => h.run('cutover'), /saved refresh inputs/);
  assert.equal(h.writes.length, writes);
  assert.equal(h.tabs.get('legacy')!.properties.title, active);
});

test('the pair builds from the same synced Muse exports as the refresh and refuses a newly synced one', t => {
  const h = harness(t), sync = path.join(path.dirname(h.folder), 'chat-recency');
  fs.mkdirSync(sync);
  const museExport = (day: string) => encode({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    source: 'messenger', retrievedAt: `2026-11-${day}T12:00:00.000Z`, requestedPeriod: 'This month', request: 'Dates only',
    coverage: 'partial', gaps: ['Named chats only.'], selfIds: [], records: [{ chatType: 'direct', reportedChatId: 'a.a.9:9',
      groupName: null, participants: [{ id: '1100', name: 'Fictional Person' }], lastActivityAt: `2026-11-${day}T10:00:00.000Z`,
      reportedLatestSentAt: null, nativeEvidenceVerified: false }] });
  fs.writeFileSync(path.join(sync, 'messenger-2026-11-20.json'), museExport('20'));
  fs.writeFileSync(path.join(sync, 'messenger-latest.json'), museExport('20'));
  fs.writeFileSync(path.join(sync, 'notes.md'), 'not an export');
  const config = JSON.parse(fs.readFileSync(h.refreshConfig, 'utf8'));
  fs.writeFileSync(h.refreshConfig, encode({ ...config, sources: { museDirectory: 'chat-recency' } }));
  assert.deepEqual(savedRefreshBuild(h.refreshConfig).saved.museFiles, [path.join(sync, 'messenger-2026-11-20.json')]);
  h.run('trial');
  h.approve();
  const writes = h.writes.length;
  fs.writeFileSync(path.join(sync, 'messenger-2026-11-21.json'), museExport('21'));
  assert.throws(() => h.run('cutover'), /saved refresh inputs/);
  assert.equal(h.writes.length, writes);
  assert.equal(h.tabs.get('legacy')!.properties.title, active);
});

test('the pair reads saved native metadata only from committed protected runs, and the shared Sheet cannot double as a reviewed input', {
  skip: process.platform !== 'win32' && 'protected paths are Windows-only'
}, t => {
  const h = harness(t), dir = path.dirname(h.folder), outputRoot = path.join(dir, 'protected');
  fs.mkdirSync(outputRoot);
  // Collection authority has lapsed; the committed outputs remain usable until retention expires.
  const day = 86_400_000, expiresAt = new Date(Date.now() + day).toISOString(), profile = 'groupme-export-v1';
  const retrievedAt = new Date(Date.now() - 2 * day).toISOString();
  const requestFile = path.join(dir, 'native-request.json');
  // One request, two receipted outputs; the saved recipe selected only the GroupMe projection.
  fs.writeFileSync(requestFile, encode({ schemaVersion: 1, kind: RUN_REQUEST_KIND, dataClass: 'private',
    authorityExpiresAt: new Date(Date.now() - day).toISOString(), outputRoot, retention: { basis: 'Synthetic fixture', expiresAt },
    allowedFields: ALLOWED_FIELDS, inputs: [{ profile, accountId: 'fixture', archive: path.join(dir, 'groupme.zip'),
      archiveSha256: 'a'.repeat(64), retrievedAt, self: { nativeIds: ['11'], names: [] } },
    { profile: 'instagram-accounts-center-v1', accountId: 'fixture.ig', archive: path.join(dir, 'instagram.zip'),
      archiveSha256: 'b'.repeat(64), retrievedAt, self: { nativeIds: [], names: ['Owner'] } }] }));
  const config = JSON.parse(fs.readFileSync(h.refreshConfig, 'utf8'));
  fs.writeFileSync(h.refreshConfig, encode({ ...config, sources: { nativeMetaRequest: 'native-request.json' } }));
  assert.throws(() => savedRefreshBuild(h.refreshConfig), { code: 'paired_needs_saved_refresh' });
  fs.writeFileSync(h.refreshConfig, encode({ ...config, sources: { nativeMetaRuns: ['native-request.json'] } }));
  assert.throws(() => savedRefreshBuild(h.refreshConfig));
  const parsed = parseRunRequest(fs.readFileSync(requestFile), 'private', new Date(), { committedOutputs: true });
  const run = path.join(outputRoot, 'run');
  const projectionFile = path.join(run, 'native-meta-groupme.json');
  const projection = encode({ schemaVersion: 1, dataClass: 'private', kind: 'heartbeat-native-meta-dashboard-input',
    source: 'groupme', profile, profileVersion: '1', profileStatus: 'canary-passed', runId: randomUUID(),
    requestDigest: parsed.requestDigest, archiveSha256: 'a'.repeat(64), accountId: 'fixture', retrievedAt, builtAt: retrievedAt,
    expiresAt, retentionBasis: 'Synthetic fixture', coverage: 'partial', limitations: [], gaps: ['Synthetic fixture'],
    records: [{ chatType: 'group', reportedChatId: '1', groupName: 'Fixture Group',
      participants: [{ id: '12', name: 'Fixture Peer' }], reportedLatestSentAt: '2026-11-02T12:00:00.000Z' }] });
  fs.mkdirSync(run);
  fs.writeFileSync(projectionFile, projection);
  const held = encode({ held: true }), heldFile = path.join(run, 'native-meta-instagram.json');
  fs.writeFileSync(heldFile, held);
  fs.writeFileSync(path.join(run, 'run-receipt.json'), encode({ schemaVersion: 1, kind: RECEIPT_KIND, dataClass: 'private',
    status: 'committed', requestDigest: parsed.requestDigest, outputs: [{ file: 'native-meta-groupme.json', sha256: hash(projection) },
      { file: path.basename(heldFile), sha256: hash(held) }] }));

  const legacy = path.join(dir, 'legacy-recipe.json'), template = path.join(dir, 'template.json'), saved = path.join(dir, 'saved-native.json');
  fs.writeFileSync(saved, projection);
  fs.writeFileSync(template, encode({ schemaVersion: 1, kind: 'heartbeat-private-refresh', runDirectory: 'run', publishTargets: ['published'],
    sources: { nativeMetaRuns: ['native-request.json'] }, recipe: { args: [] } }));
  fs.writeFileSync(legacy, encode([...config.recipe.args, '--native-meta', saved]));
  convertRefreshRecipe(legacy, template, path.join(dir, 'converted.json'));
  const converted = JSON.parse(fs.readFileSync(path.join(dir, 'converted.json'), 'utf8'));
  assert.deepEqual(converted.sources.nativeMetaRuns, [requestFile]);
  assert.deepEqual(converted.sources.nativeMetaOutputs, [projectionFile]);
  fs.writeFileSync(h.refreshConfig, encode({ ...config, sources: { nativeMetaRuns: ['native-request.json'], nativeMetaOutputs: [saved] } }));
  assert.throws(() => savedRefreshBuild(h.refreshConfig), { code: 'refresh_native_receipt_mismatch' });
  fs.writeFileSync(h.refreshConfig, encode({ ...config, sources: converted.sources }));
  assert.deepEqual(savedRefreshBuild(h.refreshConfig).saved.nativeMetaFiles, [projectionFile]);
  fs.writeFileSync(saved, encode({ other: true }));
  assert.throws(() => convertRefreshRecipe(legacy, template, path.join(dir, 'mismatch.json')), { code: 'refresh_native_receipt_mismatch' });
  assert.equal(fs.existsSync(path.join(dir, 'mismatch.json')), false);

  h.run('trial');
  h.approve();
  const writes = h.writes.length;
  fs.appendFileSync(projectionFile, ' ');
  assert.throws(() => h.run('cutover'), { code: 'refresh_native_receipt_mismatch' });
  assert.equal(h.writes.length, writes);
  assert.equal(h.tabs.get('legacy')!.properties.title, active);

  config.recipe.args.push('--reviewed-sheet', h.snapshotFile);
  fs.writeFileSync(h.refreshConfig, encode(config));
  assert.throws(() => savedRefreshBuild(h.refreshConfig), { code: 'paired_shared_sheet_input' });
});

test('a paired build rejects a historical tuple changed between parsing and pinning', t => {
  const h = harness(t), directory = path.dirname(h.refreshConfig);
  const sheet = path.join(directory, 'historical-sheet.json');
  fs.copyFileSync(h.snapshotFile, sheet);
  const tuple = path.join(directory, 'review-tuple.json'), args = ['--sheet', sheet];
  fs.writeFileSync(tuple, encode(args));
  const config = JSON.parse(fs.readFileSync(h.refreshConfig, 'utf8'));
  config.recipe.args.push('--reviewed-link-inputs', tuple);
  fs.writeFileSync(h.refreshConfig, encode(config));
  savedRefreshBuild(h.refreshConfig);
  const read = fs.readFileSync;
  let reads = 0;
  t.mock.method(fs, 'readFileSync', (...argsRead: Parameters<typeof fs.readFileSync>) => {
    if (argsRead[0] === tuple && ++reads === 2) fs.writeFileSync(tuple, encode([...args, '--time-zone', 'UTC']));
    return Reflect.apply(read, fs, argsRead);
  });
  assert.throws(() => savedRefreshBuild(h.refreshConfig), { code: 'paired_input_changed' });
});

test('a formula blocks the trial before writes, and an uncertain create is not sent again', t => {
  const failed = harness(t);
  failed.formula();
  assert.throws(() => failed.run('trial'), /formula/);
  assert.equal(failed.writes.length, 0);
  const uncertain = harness(t);
  uncertain.uncertain('add');
  assert.throws(() => uncertain.run('trial'), /Unconfirmed/);
  assert.throws(() => uncertain.run('trial'), /fresh/);
  assert.equal(uncertain.writes.length, 1);
});

test('a cutover with an uncertain response and unchanged titles is not sent again', t => {
  const h = harness(t);
  h.run('trial');
  h.approve();
  h.uncertain('rename-before');
  assert.throws(() => h.run('cutover'), /Unconfirmed/);
  const writeCount = h.writes.length;
  assert.throws(() => h.run('cutover'), /already attempted/);
  assert.equal(h.writes.length, writeCount);
  assert.equal(h.tabs.get('legacy')!.properties.title, active);
});

test('paired preview preserves activity and a saved link, but refuses changed served content', t => {
  const h = harness(t);
  h.run('trial');
  const gmailFile = path.join(h.folder, 'gmail.json'), editFile = path.join(h.folder, 'edits.json');
  const museFile = path.join(h.folder, 'muse.json');
  const owner = 'owner@example.invalid', peer = 'review-choice@example.invalid';
  fs.writeFileSync(gmailFile, encode({ dataClass: 'private', source: 'email', account: owner, retrievedAt: now, asOf: now,
    coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial', basis: 'Synthetic fixture' },
    observations: ['20', '22', '24'].map(day => ({ timestamp: `2026-11-${day}T12:00:00.000Z`, direction: 'sent',
      from: owner, to: [peer], cc: [] })) }));
  fs.writeFileSync(museFile, encode({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    source: 'messenger', retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'],
    records: ['local-fixture-group', 'stable-fixture-group'].map(reportedChatId => ({
      chatType: 'group', reportedChatId, groupName: reportedChatId,
      participants: [{ name: 'Avery Fixture', id: null as string | null }, { name: 'Robin Synthetic', id: null as string | null }],
      reportedLatestSentAt: now, nativeEvidenceVerified: false
    })) }));
  const make = (sheet: string, label: string, reviewEditsFile?: string) => {
    const output = path.join(h.folder, label);
    fs.mkdirSync(output);
    const { imported, reviewEdits } = loadWithReviewEdits({
      sheetFile: path.join(h.folder, `${sheet}.json`), output, gmailFile, museFiles: [museFile], reviewEditsFile, timeZone: 'UTC'
    }, now);
    imported.snapshot.importedAt = now;
    return prepareContactPreview({ ...imported, reviewEdits }, undefined, now);
  };
  const seed = make('legacy', 'unreviewed');
  const review = prepareLinkPeople(seed, seed.graph);
  const person = review?.rows.find(row => row.label === peer);
  const contact = review?.contacts.find(row => row.name === 'Morgan Example');
  assert.ok(person && contact);
  fs.writeFileSync(editFile, encode({ kind: 'heartbeat-edits', entries: { 'heartbeat.linkPeople.v1:fixture':
    JSON.stringify([{ person: person.key, contact: contact.key, kind: 'confirmed' }]) } }));
  const left = make('legacy', 'legacy-build', editFile), right = make('readable', 'readable-build', editFile);
  assert.equal(right.reviewEdits?.report.applied, 1);
  const routes = ({ snapshot, graph }: typeof left) => groupTagData(snapshot, graph)!.groups;
  const fallback = routes(right).find(group => group.key === null), stable = routes(right).find(group => group.key !== null);
  assert.ok(fallback && stable, 'expect both fallback and stable groups');
  assert.notEqual(fallback.route, routes(left).find(group => group.id === fallback.id)?.route);
  const counts = compareReadablePreviews(left, right);
  assert.equal(counts.mergedRows, 1);
  assert.equal(counts.confirmedPeople, 1);
  assert.equal(counts.savedReviewChoices, 1);
  assert.ok(counts.dateEntries > 0);
  for (const [from, to] of [[fallback.route, stable.route], [stable.route, fallback.route]]) {
    const pageFiles = right.pageFiles.map(([file, html]): [string, string] => [file, html.replaceAll(`"${from}"`, `"${to}"`)]);
    assert.throws(() => compareReadablePreviews(left, { ...right, pageFiles }), /served/);
  }
});
