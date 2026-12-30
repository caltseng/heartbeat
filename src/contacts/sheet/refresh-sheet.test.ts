import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';
import { tempFolder, cli } from '../dev/fixtures.ts';
import { hash } from '../core/lib.ts';
import { projectPreviewSheet, projectSheetAliases } from '../model/preview-sheet.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, HOUSEHOLDS_TAB, MERGED_INTO_COLUMN, parseChristianStatus } from '../model/sheet-tables.ts';
import { refreshSheet } from './refresh-sheet.ts';
import { importContactCSV } from '../preview/contact-csv.ts';
import { loadContactImport } from '../model/contact-import.ts';
import { confirmPeopleLinks } from '../links/link-confirmation.ts';
import type { ConnectionModel } from '../model/connection-types.ts';
import type { SheetReviewReceipt } from '../model/preview-sheet.ts';
import { fakeSheetGrid, gwscliSchema, parseGwscli } from '../dev/fake-gwscli.ts';


const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
const refreshCLI = path.join(__dirname, '..', 'preview', 'refresh-dashboard.ts');
const oldTime = '2026-11-25T10:00:00.000Z', newTime = '2026-12-01T10:00:00.000Z';
const fields = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
  'Source CSV rows', 'Household (review)', 'Future field'];
const schema = gwscliSchema('sheets', 'get_spreadsheet');
function workbook() {
  return { schemaVersion: 1, dataClass: 'private' as const, kind: 'google-sheets-contacts',
    spreadsheetId: 'synthetic-sheet', selectedTab: 'Selected fixture', retrievedAt: oldTime, asOf: oldTime,
    tabs: [{ title: 'Selected fixture', values: [fields,
      ['contact-a', 'Same Fixture', '[]', '[{"label":"Home","value":"a@example.invalid"}]',
        '[{"label":"Cell","value":"+15550000123"}]', '[]', '[2]', 'household-a', 'preserved'],
      ['contact-b', 'Same Fixture', '[]', '[]', '[]', '[]', '[3]', '', 'unknown']] },
    { title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['household-a', 'Explicit household']] },
    { title: 'Unknown saved tab', values: [['Original'], ['Not freshly retrieved']] }], unknownEnvelope: { retain: true } };
}
const project = (value = workbook()) => projectPreviewSheet(encode(value), 'private', oldTime);

function fixture(t: Parameters<typeof tempFolder>[0]) {
  const root = tempFolder(t, 'sheet-refresh-synthetic-');
  const save = (name: string, value: unknown) => { const file = path.join(root, name); fs.writeFileSync(file, encode(value)); return file; };
  const sheetFile = save('selected.json', workbook());
  const gmailFile = save('email.json', { dataClass: 'private', source: 'email', account: 'owner@example.invalid',
    retrievedAt: oldTime, asOf: oldTime, coverage: { start: '2026-11-01T00:00:00Z', end: oldTime,
      completeness: 'partial', basis: 'Synthetic fixture' },
    observations: [{ timestamp: oldTime, direction: 'sent', from: 'owner@example.invalid', to: ['a@example.invalid'], cc: [] }] });
  const snapshot = project();
  const peopleLinks = { schemaVersion: 1, dataClass: 'private', kind: 'owner-confirmed-people-links', confirmedAt: oldTime,
    inputs: { contactsInputDigest: snapshot.inputDigest, gmailInputDigest: hash(fs.readFileSync(gmailFile)) },
    people: [{ displayName: 'Same Fixture', members: [{ source: 'google-contacts', sourceKey: snapshot.contacts[0].sourceKey },
      { source: 'gmail', address: 'a@example.invalid' }] }] };
  const peopleLinksFile = save('review.json', peopleLinks);
  const request = { schemaVersion: 1, dataClass: 'private', kind: 'sheet-dashboard-refresh', sheetFile,
    migrateLegacyReviews: true,
    cli: { schemaDigest: hash(schema), spreadsheetFlag: 'spreadsheetId' },
    tables: [{ title: 'Selected fixture', range: 'A1:I10', fields },
      { title: HOUSEHOLDS_TAB, range: 'A1:B10', fields: ['household_id', 'label'] }],
    budget: { maxCalls: 3, timeoutMs: 1000, maxBytes: 100000 },
    saved: { gmailFile, peopleLinksFile, timeZone: 'UTC' } };
  const requestFile = () => save('refresh.json', request);
  const output = (name = 'output') => { const folder = path.join(root, name); fs.mkdirSync(folder); return folder; };
  const reads: string[][] = [];
  const execute = (args: string[]) => {
    reads.push(args);
    const call = parseGwscli(args);
    if (call.flags.has('schema')) return schema;
    const range = call.flags.get('ranges')[0], table = workbook().tabs.find(tab => range.startsWith(`'${tab.title}'!`));
    assert.ok(table);
    return fakeSheetGrid(table.title, table.values);
  };
  return { root, save, sheetFile, gmailFile, peopleLinksFile, peopleLinks, request, requestFile, output, reads, execute };
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('fingerprints ignore retrieval/as-of, byte formatting and row/column order but pin identity evidence', () => {
  const before = project(), refreshed = workbook();
  refreshed.retrievedAt = newTime; refreshed.asOf = newTime;
  refreshed.tabs[0].values = [fields, ...refreshed.tabs[0].values.slice(1).reverse()];
  const next = projectPreviewSheet(Buffer.from(JSON.stringify(refreshed, null, 2)), 'private', newTime);
  assert.notEqual(before.inputDigest, next.inputDigest);
  assert.equal(before.sheet.identityFingerprint, next.sheet.identityFingerprint);
  const reordered = workbook();
  reordered.tabs[0].values = reordered.tabs[0].values.map(row => [...row].reverse());
  assert.equal(project(reordered).sheet.identityFingerprint, before.sheet.identityFingerprint);
  for (const change of [
    (value: ReturnType<typeof workbook>) => { value.tabs[0].values[1][0] = 'changed-id'; },
    (value: ReturnType<typeof workbook>) => { value.tabs[0].values[1][1] = 'Changed Name'; },
    (value: ReturnType<typeof workbook>) => { value.tabs[0].values[1][2] = '[{"givenName":"Changed"}]'; },
    (value: ReturnType<typeof workbook>) => { value.tabs[0].values[1][3] = '[]'; },
    (value: ReturnType<typeof workbook>) => { value.tabs[0].values[1][4] = '[]'; },
    (value: ReturnType<typeof workbook>) => { value.tabs[0].values[1][7] = ''; },
    (value: ReturnType<typeof workbook>) => { value.tabs[0].values[1][8] = 'changed unknown field'; },
    (value: ReturnType<typeof workbook>) => { value.tabs[1].values[1][1] = 'Changed household'; },
    (value: ReturnType<typeof workbook>) => { value.spreadsheetId = 'different-sheet'; },
    (value: ReturnType<typeof workbook>) => { value.tabs[0].values.pop(); }
  ]) {
    const value = workbook(); change(value);
    const changed = project(value);
    assert.notEqual(changed.sheet.identityFingerprint, before.sheet.identityFingerprint);
    if (value.spreadsheetId === workbook().spreadsheetId) {
      for (const contact of changed.contacts) {
        const old = before.contacts.find(row => row.id === contact.id);
        if (old) assert.equal(contact.personId, old.personId);
      }
    }
  }
});

test('versioned aliases preserve exact legacy pins and require explicit safe migration of version 1', () => {
  const original = project(), later = workbook(); later.retrievedAt = newTime;
  const fresh = project(later), legacyDigest = 'a'.repeat(64);
  const aliases = { schemaVersion: 1, dataClass: 'private', kind: 'sheet-contact-aliases',
    sheetInputDigest: original.inputDigest, legacyContactsInputDigest: legacyDigest,
    bindings: [{ contactId: 'contact-a',
      legacySourceKey: JSON.stringify(['google-contacts', `csv-export:${legacyDigest}`, 'identity', 'csv-row:2']) }] };
  assert.throws(() => projectSheetAliases(encode(aliases), fresh), /exact reviewed Sheet/);
  assert.equal(projectSheetAliases(encode(aliases), original, fresh).bindings.size, 1,
    'a valid current exact-byte pin takes precedence over an unrelated baseline timestamp');
  const migration = projectSheetAliases(encode(aliases), fresh, original);
  assert.equal(migration.migrated.sheetInputDigest, original.inputDigest);
  const versioned = migration.migrated;
  assert.equal(projectSheetAliases(encode(versioned), fresh).bindings.size, 1);
  later.tabs[0].values[1][1] = 'Changed Name';
  assert.throws(() => projectSheetAliases(encode(versioned), project(later)), /identity evidence changed/);
  assert.equal(projectSheetAliases(encode(aliases), project(later), original).bindings.size, 0);
  assert.throws(() => projectSheetAliases(encode({ ...versioned, bindings: [...aliases.bindings, ...aliases.bindings] }), fresh),
    /ambiguous legacy alias/);
  assert.throws(() => projectSheetAliases(encode({ ...versioned,
    bindings: [{ ...aliases.bindings[0], contactId: 'missing' }] }), fresh), /Missing Contact ID/);
  assert.throws(() => projectSheetAliases(encode({ ...aliases, sheetIdentityFingerprint: fresh.sheet.identityFingerprint }), fresh));
  const withStatus = workbook();
  withStatus.tabs[1].values[0].push('Review status');
  withStatus.tabs[1].values[1].push('confirmed');
  const reviewedStatus = project(withStatus);
  const statusAliases = { ...versioned, sheetInputDigest: reviewedStatus.inputDigest,
    sheetIdentityFingerprint: reviewedStatus.sheet.identityFingerprint };
  assert.equal(projectSheetAliases(encode(statusAliases), reviewedStatus).bindings.size, 1);
  withStatus.tabs[1].values[1][2] = 'review revoked';
  assert.throws(() => projectSheetAliases(encode(statusAliases), project(withStatus)), /identity evidence changed/);
});

test('Sheet refresh rechecks a legacy alias supported by a literal spelling of a shared Gmail mailbox', () => {
  const value = workbook();
  const email = (value: string) => JSON.stringify([{ label: 'Home', value }]);
  const [, target, other] = value.tabs[0].values;
  target[3] = email('fixture.mailbox@gmail.com');
  other[3] = email('fixturemailbox+other@googlemail.com');
  const before = project(value), digest = 'a'.repeat(64);
  const legacyKey = JSON.stringify(['google-contacts', `csv-export:${digest}`, 'identity', 'csv-row:2']);
  const aliases = encode({ schemaVersion: 1, dataClass: 'private', kind: 'sheet-contact-aliases',
    sheetInputDigest: before.inputDigest, legacyContactsInputDigest: digest,
    bindings: [{ contactId: 'contact-a', legacySourceKey: legacyKey }] });
  other[8] = 'Unrelated edit';
  assert.ok(projectSheetAliases(aliases, project(value), before).bindings.has(legacyKey));
  target[3] = email('different@example.invalid');
  const refreshed = projectSheetAliases(aliases, project(value), before);
  assert.ok(refreshed.droppedKeys.has(legacyKey));
  assert.deepEqual(refreshed.attention, [{ kind: 'Legacy alias', label: 'Same Fixture' }]);
});

test('legacy aliases follow chained Sheet merges and return to their original rows on exact Undo', () => {
  const before = workbook(), rows = before.tabs[0].values;
  rows[0] = [...rows[0], MERGED_INTO_COLUMN];
  const email = (value: string) => [{ label: 'Home', value }];
  rows[1][3] = JSON.stringify(email('fixture.mailbox@gmail.com'));
  rows[2][3] = JSON.stringify(email('fixturemailbox+other@googlemail.com'));
  rows.push(['contact-c', 'Third Fixture', '[]', JSON.stringify(email('c@example.invalid')), '[]', '[]', '[4]', '', '']);
  const first = structuredClone(before), [, a, b] = first.tabs[0].values;
  a[3] = JSON.stringify([...JSON.parse(a[3]), ...JSON.parse(b[3])]);
  b[9] = 'contact-a';
  const second = structuredClone(first), [, middle, , c] = second.tabs[0].values;
  c[3] = JSON.stringify([...JSON.parse(c[3]), ...JSON.parse(middle[3])]);
  c[4] = middle[4];
  middle[9] = 'contact-c';
  const saved = project(before), digest = 'a'.repeat(64);
  const bindings = ['a', 'b', 'c'].map((id, index) => ({ contactId: `contact-${id}`,
    legacySourceKey: JSON.stringify(['google-contacts', `csv-export:${digest}`, 'identity', `csv-row:${index + 2}`]) }));
  let record = { schemaVersion: 1, dataClass: 'private', kind: 'sheet-contact-aliases',
    sheetInputDigest: saved.inputDigest, legacyContactsInputDigest: digest, bindings };
  let previous = saved;
  for (const [value, expected] of [[first, ['contact-a', 'contact-a', 'contact-c']],
    [second, ['contact-c', 'contact-c', 'contact-c']], [first, ['contact-a', 'contact-a', 'contact-c']],
    [before, ['contact-a', 'contact-b', 'contact-c']]] as const) {
    const next = project(value);
    const refreshed = projectSheetAliases(encode(record), next, previous);
    assert.deepEqual([...refreshed.bindings.values()].map(contact => contact.id), expected);
    assert.deepEqual(refreshed.migrated.bindings, bindings);
    if (previous.inputDigest === project(first).inputDigest && value === before) {
      const changed = structuredClone(before);
      changed.tabs[0].values[2][3] = JSON.stringify(email('changed@example.invalid'));
      const stale = projectSheetAliases(encode(record), project(changed), previous);
      assert.deepEqual([...stale.droppedKeys], [bindings[1].legacySourceKey]);
      changed.tabs[0].values[3][3] = rows[1][3];
      assert.throws(() => projectSheetAliases(encode(record), project(changed), previous), /newly duplicated email address/);
    }
    record = refreshed.migrated;
    previous = next;
  }
});

test('one refresh preserves saved reviews and immutable provenance, then reuses migrated review on another refresh', t => {
  const f = fixture(t), out = f.output();
  const result = refreshSheet(f.requestFile(), out, importContactCSV, { execute: f.execute, now: () => newTime });
  assert.equal(result.exitCode, 2);
  assert.equal(f.reads.length, 3);
  assert.deepEqual(f.reads[0], ['sheets', 'get_spreadsheet', '--schema']);
  assert.deepEqual(f.reads[1], ['sheets', 'get_spreadsheet', '--spreadsheetId=synthetic-sheet', "--ranges='Selected fixture'!A1:I10",
    '--includeGridData', '--fields=sheets.properties.title', '--fields=sheets.properties.sheetId', '--fields=sheets.data.startRow',
    '--fields=sheets.data.startColumn', '--fields=sheets.data.rowData.values.effectiveValue.boolValue',
    '--fields=sheets.data.rowData.values.effectiveValue.stringValue',
    '--fields=sheets.data.rowData.values.effectiveValue.numberValue',
    '--fields=sheets.data.rowData.values.effectiveValue.errorValue.type',
    '--fields=sheets.data.rowData.values.formattedValue']);
  const bundle = path.join(out, 'refresh', 'bundle'), preview = path.dirname(result.file);
  const report = read(path.join(bundle, 'sheet-refresh.json'));
  assert.equal(report.status, 'partial'); assert.equal(report.identityUnchanged, true);
  assert.notEqual(report.inputDigest, report.baselineInputDigest);
  assert.equal(report.receipts.length, 3);
  const snapshot = read(path.join(preview, 'contacts.json'));
  assert.equal(snapshot.sheet.asOf, null); assert.equal(snapshot.sheet.retrievedAt, newTime);
  assert.equal(snapshot.sheet.selectedGridId, 0);
  assert.equal(snapshot.contacts[0].personId, project().contacts[0].personId);
  assert.equal(snapshot.contacts[0].addresses.length, 2);
  assert.equal(snapshot.contacts[0].sheet.fields['Future field'], 'preserved');
  assert.deepEqual(read(path.join(bundle, 'sheet-snapshot.json')).tabs[2], workbook().tabs[2]);
  assert.equal(read(path.join(bundle, 'sheet-snapshot.json')).refresh.retainedTabsRetrievedAt['Unknown saved tab'], oldTime);
  assert.equal(read(path.join(preview, 'contact-import.json')).gmail.retrievedAt, oldTime);
  for (const [file, source] of [['baseline-sheet.original.json', f.sheetFile], ['refresh-request.original.json', f.requestFile()]]) {
    assert.deepEqual(fs.readFileSync(path.join(bundle, file)), fs.readFileSync(source));
  }
  assert.deepEqual(fs.readFileSync(path.join(preview, 'people-links.original.json')), fs.readFileSync(f.peopleLinksFile));
  assert.deepEqual(fs.readFileSync(path.join(preview, 'gmail.original.json')), fs.readFileSync(f.gmailFile));
  assert.equal(read(path.join(preview, 'people-links.json')).schemaVersion, 2);
  assert.equal(read(path.join(preview, 'people-links.json')).inputs.contactsInputDigest, project().inputDigest);
  f.request.sheetFile = path.join(bundle, 'sheet-snapshot.json');
  f.request.saved.peopleLinksFile = path.join(preview, 'people-links.json');
  f.request.migrateLegacyReviews = false;
  const again = refreshSheet(f.requestFile(), f.output('second'), importContactCSV,
    { execute: f.execute, now: () => '2026-12-02T10:00:00.000Z' });
  assert.equal(again.exitCode, 2);
  const againSnapshot = read(path.join(path.dirname(again.file), 'contacts.original.json'));
  assert.equal(againSnapshot.refresh.retainedTabsRetrievedAt['Unknown saved tab'], oldTime,
    'untouched tabs never inherit a selected-table refresh timestamp');
  const oldBytes = fs.readFileSync(result.file);
  assert.throws(() => refreshSheet(f.requestFile(), out, importContactCSV, { execute: f.execute }), /fresh empty/);
  assert.deepEqual(fs.readFileSync(result.file), oldBytes);
});

test('refresh saves native checkbox values and byte-exact grid evidence without dropping false', t => {
  const f = fixture(t), { title, values: [header, a, b] } = workbook().tabs[0];
  f.request.tables[0].fields = [...header, CHRISTIAN_STATUS_COLUMN];
  f.request.tables[0].range = 'A1:J5';
  const expected = [f.request.tables[0].fields, [...a.slice(0, 8), '0012', true], [...b, false], ['TRUE', ...b.slice(1, 8), '#N/A']];
  const response = JSON.parse(fakeSheetGrid(title, [...expected, []]).toString());
  const rows = response.content.sheets[0].data[0].rowData;
  rows[1].values[8].effectiveValue = { numberValue: 12 };
  rows[1].values[9].formattedValue = 'localized display';
  rows[2].values[9].formattedValue = 'localized display';
  rows[3].values[0].effectiveValue = { boolValue: true };
  rows[3].values[8].effectiveValue = { errorValue: { type: 'N_A' } };
  rows[3].values.push({});
  const raw = Buffer.from(` ${JSON.stringify(response)}\r\n`);
  const result = refreshSheet(f.requestFile(), f.output(), undefined, { now: () => newTime, execute: args =>
    args.some(arg => arg.startsWith("--ranges='Selected fixture'!")) ? raw : f.execute(args) });
  const bundle = path.dirname(result.file);
  const snapshot = read(result.file);
  assert.deepEqual(snapshot.tabs[0].values, expected);
  assert.deepEqual(projectPreviewSheet(fs.readFileSync(result.file), 'private').contacts.map(contact => [
    contact.sheet.christianStatus, contact.sheet.christianStatusNative, contact.sheet.christianStatusBlank
  ]), [[true, true, false], [false, true, false], [false, false, true]]);
  assert.deepEqual(fs.readFileSync(path.join(bundle, 'get-spreadsheet-1.original.json')), raw);
  assert.deepEqual(fs.readFileSync(path.join(bundle, 'get-spreadsheet-schema.original.json')), schema);
  const receipts: { file: string; digest: string }[] = read(path.join(bundle, 'sheet-refresh.json')).receipts;
  assert.deepEqual(receipts.map(({ file, digest }) => [file, digest]), [
    ['get-spreadsheet-schema.original.json', hash(schema)], ['get-spreadsheet-1.original.json', hash(raw)],
    ['get-spreadsheet-2.original.json', hash(fakeSheetGrid(HOUSEHOLDS_TAB, workbook().tabs[1].values))]
  ]);
});

test('saved Sheet workbooks accept exact formatted checkboxes without treating them as native', () => {
  const saved = workbook(), [header, a, b] = saved.tabs[0].values;
  saved.tabs[0].values = [[...header, CHRISTIAN_STATUS_COLUMN], [...a, 'TRUE'], [...b, 'FALSE']];
  assert.deepEqual(project(saved).contacts.map(contact => [
    contact.sheet.christianStatus, contact.sheet.christianStatusNative, contact.sheet.christianStatusBlank
  ]), [[true, false, false], [false, false, false]]);
  for (const [cell, expected] of [['', false], [null, false], [undefined, false], ['christian', true],
    ['not_christian', false], ['not_sure', false]] as const) assert.equal(parseChristianStatus(cell), expected);
  for (const cell of ['true', 'False', 'TRUE ', 'unexpected', 1, {}]) {
    assert.throws(() => parseChristianStatus(cell), { code: 'invalid_sheet', message: /christian_status.*TRUE, FALSE/ });
  }
});

test('refresh fails closed for schema, budgets, missing inputs and exhausted ranges without rewriting prior output', t => {
  for (const scenario of ['schema', 'budget', 'row-limit', 'fields', 'offset', 'typed-cell', 'formula-diagnostic', 'missing', 'read-error']) {
    const f = fixture(t), out = f.output();
    if (scenario === 'missing') f.request.saved.gmailFile = path.join(f.root, 'does-not-exist.json');
    if (scenario === 'budget') f.request.budget.maxBytes = 1;
    let calls = 0;
    const execute = (args: string[]) => {
      calls++;
      if (scenario === 'schema') return encode({});
      if (scenario === 'read-error') throw new Error('private account and records must never be in a failure receipt');
      const bytes = f.execute(args);
      if (args.at(-1) === '--schema') return bytes;
      const response = JSON.parse(bytes.toString());
      const grid = response.content.sheets[0].data[0];
      if (scenario === 'fields') grid.rowData[0].values[0] = { effectiveValue: { stringValue: 'Unexpected private field' } };
      if (scenario === 'row-limit') while (grid.rowData.length < 10) grid.rowData.push(grid.rowData[1]);
      if (scenario === 'offset') grid.startColumn = 1;
      if (scenario === 'typed-cell') grid.rowData[1].values[1] = { effectiveValue: { boolValue: 'TRUE' } };
      if (scenario === 'formula-diagnostic') grid.rowData[1].values[8] = {
        effectiveValue: { errorValue: { type: 'N_A', message: 'synthetic diagnostic not approved for retention' } },
        formattedValue: '#N/A',
      };
      return encode(response);
    };
    const original = fs.readFileSync(f.sheetFile), links = fs.readFileSync(f.peopleLinksFile);
    assert.throws(() => refreshSheet(f.requestFile(), out, importContactCSV, { execute, now: () => newTime }), scenario);
    assert.equal(fs.existsSync(path.join(out, 'refresh', 'bundle')), false);
    const failure = read(path.join(out, 'refresh', 'sheet-refresh-failure.json'));
    assert.equal(failure.dashboardPublished, false);
    assert.equal(fs.existsSync(path.join(out, 'refresh', '.staging')), false);
    assert.ok(!JSON.stringify(failure).includes('private account'));
    assert.ok(!JSON.stringify(failure).includes('synthetic diagnostic'));
    assert.deepEqual(fs.readFileSync(f.sheetFile), original);
    assert.deepEqual(fs.readFileSync(f.peopleLinksFile), links);
    if (scenario === 'missing') assert.equal(calls, 0);
    if (scenario === 'schema') assert.equal(calls, 1);
  }
});

test('refresh carries reviewed aliases and links across row and tag edits without linking a namesake', t => {
  const f = fixture(t), baseline = project(), [contact] = baseline.contacts;
  const csvDigest = hash('synthetic legacy csv');
  const aliases = { schemaVersion: 2, dataClass: 'private', kind: 'sheet-contact-aliases',
    sheetInputDigest: baseline.inputDigest, sheetIdentityFingerprint: baseline.sheet.identityFingerprint,
    legacyContactsInputDigest: csvDigest, bindings: [{ contactId: contact.id,
      legacySourceKey: JSON.stringify(['google-contacts', `csv-export:${csvDigest}`, 'identity', 'csv-row:2']) }] };
  const aliasesFile = f.save('aliases.json', aliases);
  const peopleLinksFile = f.save('versioned-review.json', { ...f.peopleLinks, schemaVersion: 2,
    inputs: { ...f.peopleLinks.inputs, sheetIdentityFingerprint: baseline.sheet.identityFingerprint } });
  const baseOptions = { sheetAliasesFile: aliasesFile, gmailFile: f.gmailFile, peopleLinksFile };
  for (const scenario of ['added-removed-edited', 'reordered', 'tag-column', 'email-edited', 'contact-removed', 'duplicate-email']) {
    const next = workbook(), [header, a, b] = next.tabs[0].values;
    switch (scenario) {
      case 'added-removed-edited':
        next.tabs[0].values = [header, ['contact-c', ...b.slice(1)], [...a.slice(0, 8), 'edited postal workflow note']];
        break;
      case 'reordered': next.tabs[0].values = [header, b, a]; break;
      case 'tag-column': next.tabs[0].values = [[...header, FRIENDSHIP_TAGS_COLUMN], [...a, '["Synthetic tag"]'], b]; break;
      case 'email-edited': a[3] = '[{"label":"Home","value":"new@example.invalid"}]'; break;
      case 'contact-removed': next.tabs[0].values = [header, b]; break;
      case 'duplicate-email': b[3] = a[3]; break;
    }
    const options = { ...baseOptions, sheetFile: f.save(`${scenario}.json`, next),
      reviewedSheetFile: f.sheetFile, output: f.output(scenario) };
    if (scenario === 'duplicate-email') {
      assert.throws(() => importContactCSV(options), /reviewed Sheet alias conflicts with a newly duplicated email address/);
      assert.deepEqual(fs.readdirSync(options.output), []);
      continue;
    }
    const result = importContactCSV(options), folder = path.dirname(result.file);
    const manifest = read(path.join(folder, 'contact-import.json'));
    const receipt: SheetReviewReceipt = manifest.automaticSheetReview;
    const dropped = ['email-edited', 'contact-removed'].includes(scenario);
    assert.equal(receipt.previousInputDigest, baseline.inputDigest);
    assert.equal(receipt.inputDigest, project(next).inputDigest);
    assert.deepEqual([receipt.added, receipt.removed, receipt.edited], {
      'added-removed-edited': [1, 1, 1], reordered: [0, 0, 0], 'tag-column': [0, 0, 1],
      'email-edited': [0, 0, 1], 'contact-removed': [0, 1, 0]
    }[scenario], scenario);
    assert.equal(receipt.carried, dropped ? 0 : 2, scenario);
    assert.deepEqual(receipt.needsAttention.map(item => item.kind), dropped ? ['Legacy alias', 'People link'] : [], scenario);
    assert.equal(manifest.sheetAliases.bindings, dropped ? 0 : 1);
    const sources = fs.readFileSync(path.join(folder, 'sources.html'), 'utf8');
    assert.match(sources, new RegExp(`Links needing attention: ${dropped ? 2 : 0}`));
    if (dropped) assert.match(sources, /People link: Same Fixture/);
    const html = fs.readFileSync(path.join(path.dirname(result.file), 'connections.html'), 'utf8');
    const graph: ConnectionModel = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
    const gmail = graph.nodes.find(node => node.platforms.includes('gmail'));
    assert.equal(gmail?.sheetContactKey, dropped ? undefined : contact.sourceKey, scenario);
    if (dropped) {
      importContactCSV({ ...options, reviewedSheetFile: undefined, output: f.output(`${scenario}-again`),
        sheetAliasesFile: path.join(folder, 'sheet-aliases.json'), peopleLinksFile: path.join(folder, 'people-links.json') });
    }
  }
});

test('adding a business label preserves a reviewed organization contact and its decision identity', t => {
  const f = fixture(t), old = workbook(), [header, a, b] = old.tabs[0].values;
  const before = (labels: string) => [[...header, 'Organization Name', 'Labels'],
    [a[0], '', ...a.slice(2), a[1], labels], [...b, '', '']];
  old.tabs[0].values = before('');
  const baseline = project(old);
  const reviewedSheetFile = f.save('organization-before.json', old);
  const peopleLinksFile = f.save('organization-review.json', { ...f.peopleLinks, schemaVersion: 2,
    inputs: { ...f.peopleLinks.inputs, contactsInputDigest: baseline.inputDigest,
      sheetIdentityFingerprint: baseline.sheet.identityFingerprint } });
  const next = { ...old, tabs: [{ ...old.tabs[0], values: before('Business') }, ...old.tabs.slice(1)] };
  const fresh = project(next);
  assert.deepEqual([baseline.contacts[0].business, fresh.contacts[0].business], ['company', 'label']);
  assert.equal(fresh.contacts[0].sourceKey, baseline.contacts[0].sourceKey);
  const result = importContactCSV({ sheetFile: f.save('organization-after.json', next), reviewedSheetFile,
    peopleLinksFile, gmailFile: f.gmailFile, output: f.output() });
  const receipt: SheetReviewReceipt = read(path.join(path.dirname(result.file), 'contact-import.json')).automaticSheetReview;
  assert.equal(receipt.carried, 1);
  assert.deepEqual(receipt.needsAttention, []);
});

test('bounded refresh passes the baseline to the rebuild even without the legacy migration flag', t => {
  const f = fixture(t);
  f.request.migrateLegacyReviews = false;
  const result = refreshSheet(f.requestFile(), f.output(), importContactCSV, { now: () => newTime, execute: args => {
    const bytes = f.execute(args);
    if (!args.some(arg => arg.startsWith("--ranges='Selected fixture'"))) return bytes;
    const response = JSON.parse(bytes.toString());
    response.content.sheets[0].data[0].rowData[1].values[3] = { effectiveValue: { stringValue: '[]' } };
    return encode(response);
  } });
  const receipt = read(path.join(path.dirname(result.file), 'contact-import.json')).automaticSheetReview;
  assert.equal(receipt.edited, 1);
  assert.deepEqual(receipt.needsAttention, [{ kind: 'People link', label: 'Same Fixture' }]);
});

test('a legacy People member is dropped if its previously unsaved email now points to another contact', t => {
  const f = fixture(t), old = workbook();
  old.tabs[0].values[1][3] = '[]';
  const baseline = project(old), legacyDigest = 'a'.repeat(64);
  const legacySourceKey = JSON.stringify(['google-contacts', `csv-export:${legacyDigest}`, 'identity', 'csv-row:2']);
  const sheetAliasesFile = f.save('aliases.json', { schemaVersion: 2, dataClass: 'private', kind: 'sheet-contact-aliases',
    sheetInputDigest: baseline.inputDigest, sheetIdentityFingerprint: baseline.sheet.identityFingerprint,
    legacyContactsInputDigest: legacyDigest, bindings: [{ contactId: 'contact-a', legacySourceKey }] });
  const peopleLinksFile = f.save('legacy-review.json', { ...f.peopleLinks,
    inputs: { ...f.peopleLinks.inputs, contactsInputDigest: legacyDigest },
    people: [{ displayName: 'Same Fixture', members: [{ source: 'google-contacts', sourceKey: legacySourceKey },
      { source: 'gmail', address: 'a@example.invalid' }] }] });
  const next = workbook();
  next.tabs[0].values[2][3] = next.tabs[0].values[1][3];
  next.tabs[0].values[1][3] = '[]';
  const result = importContactCSV({ sheetFile: f.save('fresh.json', next), reviewedSheetFile: f.save('old.json', old),
    sheetAliasesFile, peopleLinksFile, gmailFile: f.gmailFile, output: f.output() });
  const manifest = read(path.join(path.dirname(result.file), 'contact-import.json'));
  assert.equal(manifest.sheetAliases.bindings, 1);
  assert.deepEqual(manifest.automaticSheetReview.needsAttention, [{ kind: 'People link', label: 'Same Fixture' }]);
});

test('a removed Sheet anchor does not hide an invalid saved People review', t => {
  const f = fixture(t), baseline = project(), next = workbook();
  next.tabs[0].values.splice(1, 1);
  const peopleLinksFile = f.save('invalid-review.json', { ...f.peopleLinks, schemaVersion: 2,
    inputs: { ...f.peopleLinks.inputs, sheetIdentityFingerprint: baseline.sheet.identityFingerprint },
    people: [{ ...f.peopleLinks.people[0], members: [f.peopleLinks.people[0].members[0],
      { source: 'gmail', address: 'missing@example.invalid' }] }] });
  const output = f.output();
  assert.throws(() => loadContactImport({ sheetFile: f.save('fresh.json', next), reviewedSheetFile: f.sheetFile,
    peopleLinksFile, gmailFile: f.gmailFile, output }), /confirmed person no longer matches its entries/i);
  assert.deepEqual(fs.readdirSync(output), []);
});

test('refresh rejects unbounded requests and extra acquisition before invoking any transport', t => {
  const f = fixture(t);
  for (const mutation of [
    () => { f.request.tables[0].range = 'A:I'; },
    () => { f.request.tables[0].range = 'A1:I999999'; },
    () => { f.request.budget.maxCalls = 100; },
    () => { f.request.tables[0].title = 'Not the selected tab'; }
  ]) {
    const before = structuredClone(f.request);
    mutation();
    assert.throws(() => refreshSheet(f.requestFile(), f.output(`invalid-${f.reads.length}-${Math.random()}`),
      importContactCSV, { execute: f.execute }));
    Object.assign(f.request, before);
  }
  assert.deepEqual(f.reads, []);
});

test('new Sheet candidate confirmations use fingerprints while Gmail byte and meaningful Sheet changes remain strict', t => {
  const f = fixture(t), snapshot = project();
  const candidates = f.save('candidates.json', { schemaVersion: 1, dataClass: 'private', kind: 'identity-link-candidates',
    inputs: { ...f.peopleLinks.inputs, sheetIdentityFingerprint: snapshot.sheet.identityFingerprint },
    candidates: [{ number: 1, ...f.peopleLinks.people[0] }], unmatched: [], autoApplied: false });
  const confirmed = path.join(f.root, 'confirmed.json');
  confirmPeopleLinks(candidates, '1', confirmed);
  assert.equal(read(confirmed).schemaVersion, 2);
  const fresh = workbook(); fresh.retrievedAt = newTime;
  const freshFile = f.save('fresh.json', fresh);
  importContactCSV({ sheetFile: freshFile, gmailFile: f.gmailFile, peopleLinksFile: confirmed, output: f.output() });
  fresh.tabs[0].values[1][1] = 'Changed identity';
  f.save('fresh.json', fresh);
  assert.throws(() => importContactCSV({ sheetFile: freshFile, gmailFile: f.gmailFile, peopleLinksFile: confirmed,
    output: f.output('changed') }), /identity evidence changed/);
  f.save('fresh.json', workbook());
  fs.appendFileSync(f.gmailFile, '\n');
  assert.throws(() => importContactCSV({ sheetFile: freshFile, gmailFile: f.gmailFile, peopleLinksFile: confirmed,
    output: f.output('gmail-changed') }), /different contact or Gmail/);
});

test('actual refresh CLI sanitizes transport failures and never performs auth/setup or retries', async t => {
  const f = fixture(t);
  const native = t.mock.method(childProcess, 'spawnSync', () => ({
    error: new Error('private failure details'), status: 0, signal: null,
    stdout: Buffer.from('private data'), stderr: Buffer.from('private warning'), pid: 0, output: []
  }));
  const result = await cli(refreshCLI, [
    '--request', f.requestFile(), '--output', f.output()]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sheet_read_failed/);
  assert.doesNotMatch(result.stdout + result.stderr, /private (failure|data|warning)|example.invalid|synthetic-sheet/);
  assert.equal(native.mock.callCount(), 1);
  assert.deepEqual(native.mock.calls[0].arguments[1], ['sheets', 'get_spreadsheet', '--schema']);
});

test('actual refresh CLI uses budgeted native calls, publishes partial output and shows only the class of a read notice', async t => {
  const f = fixture(t);
  let warning = false;
  const native = t.mock.method(childProcess, 'spawnSync', (command: string, args: string[], options) => {
    assert.equal(command, 'gwscli');
    assert.equal(options.timeout, 1000);
    assert.ok(options.maxBuffer <= f.request.budget.maxBytes && options.maxBuffer > 0);
    return { status: 0, signal: null, stdout: f.execute(args),
      stderr: Buffer.from(warning ? 'private authentication prompt' : ''), pid: 0, output: [] };
  });
  const output = f.output();
  const run = (folder: string) => cli(refreshCLI, [
    '--request', f.requestFile(), '--output', folder]);
  const success = await run(output);
  assert.equal(success.status, 2, success.stderr);
  assert.ok(fs.existsSync(path.join(output, 'refresh', 'bundle', 'build', 'preview', 'dashboard.html')));
  assert.equal(native.mock.callCount(), 3);
  warning = true;
  const noticeOutput = f.output('warning'), noticed = await run(noticeOutput);
  assert.equal(noticed.status, 2, noticed.stderr);
  assert.match(noticed.stderr, /gwscli printed a notice \(auth\) on a successful read/);
  assert.doesNotMatch(noticed.stdout + noticed.stderr, /private authentication prompt/);
  assert.ok(fs.existsSync(path.join(noticeOutput, 'refresh', 'bundle', 'build', 'preview', 'dashboard.html')));
  assert.equal(native.mock.callCount(), 6);
});
