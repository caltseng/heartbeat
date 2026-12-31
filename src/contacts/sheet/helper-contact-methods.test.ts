import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTriageSync, READ_FIELDS, type SyncConfig } from './triage-sync.ts';
import { contactMethodAdd, planContactMethodAdd, readMethods, type ContactMethods } from './helper-contact-methods.ts';
import { CHRISTIAN_STATUS_COLUMN, MERGED_INTO_COLUMN } from '../model/sheet-tables.ts';
import { planCreateContact } from './helper-create-contact.ts';
import { parseGwscli, gwscliHelp, gwscliOutput } from '../dev/fake-gwscli.ts';
import { errorCode } from '../core/lib.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { fakeSheet as movingSheet, HEADERS as SYNC_HEADERS, ID as SYNC_ID, SHEET_GRID_ID, TAB as SYNC_TAB } from './triage-sync-fixture.ts';

// Synthetic contacts only; a fake gwscli holds one in-memory tab.
const TAB = 'Synthetic contacts', ID = 'synthetic-contact-info-sheet', NOW = '2026-12-01T12:00:00.000Z', GRID = 7;
const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows',
  'Household (review)'];
const contacts = (): unknown[][] => [[...HEADERS],
  ['contact-a', 'Ada Fixture', '[]', '[{"label":"home","value":"ada@example.invalid"}]', '[]', '[]', '[2]', ''],
  ['contact-b', 'Ben Fixture', '[]', '[]', '[]', '[]', '[3]', ''],
  ['contact-c', 'Cy Fixture', '[]', 'not a list', '[]', '[]', '[4]', '']];
const nothing = (): ContactMethods => ({ emails: [], phones: [] });
const add = (value: Record<string, unknown>) => contactMethodAdd({ kind: 'contact-method-add', before: nothing(), ...value });
const addRequest = { kind: 'contact-method-add', spreadsheetId: ID, selectedTab: TAB, selectedGridId: GRID,
  contactId: 'contact-b', email: 'ben@example.invalid', before: nothing() };

test('contact info to add is validated as one plain email or phone number with what the panel showed', () => {
  for (const bad of [{ contactId: 'contact-b' }, { contactId: 'contact-b', email: 'not an email' }, { contactId: 'contact-b', phone: 'call me' },
    { contactId: 'contact-b', phone: '12' }, { contactId: 'contact-b', email: 'a@b.c\n' }, { contactId: '', email: 'ben@example.invalid' },
    { contactId: 'contact-b', email: 'ben@example.invalid', extra: 1 }, { contactId: 'contact-b', email: 'ben@example.invalid', before: null as unknown }])
    assert.throws(() => add(bad), (error: Error) => errorCode(error) === 'invalid_contact', JSON.stringify(bad));
  assert.deepEqual(add({ contactId: 'contact-b', email: ' ben@example.invalid ', phone: '+1 (555) 010-0002' }),
    { contactId: 'contact-b', email: 'ben@example.invalid', phone: '+1 (555) 010-0002', before: nothing() });
});

test('planning appends to the Sheet lists, skips values already saved and refuses a stale or unreadable person', () => {
  const plan = planContactMethodAdd(add({ contactId: 'contact-a', email: 'ADA@example.invalid', phone: '+15550100001',
    before: { emails: ['ada@example.invalid'], phones: [] as string[] } }), contacts(), 20);
  assert.equal(plan.kind, 'write');
  if (plan.kind !== 'write') return;
  assert.deepEqual(plan.cells.map(cell => [cell.row, cell.column, cell.written, cell.key?.value]),
    [[1, 4, '[{"label":"","value":"+15550100001"}]', 'contact-a']], 'the email already saved is not added twice');
  assert.deepEqual(plan.desired, { emails: ['ada@example.invalid'], phones: ['+15550100001'] });
  assert.equal(planContactMethodAdd(add({ contactId: 'contact-a', email: 'new@example.invalid' }), contacts(), 20).kind, 'conflict',
    'the panel showed no email, so the Sheet changed since');
  assert.equal(planContactMethodAdd(add({ contactId: 'contact-c', email: 'cy@example.invalid' }), contacts(), 20).kind, 'conflict');
  assert.equal(planContactMethodAdd(add({ contactId: 'contact-z', email: 'z@example.invalid' }), contacts(), 20).kind, 'conflict');
  assert.equal(readMethods(HEADERS, contacts()[3], 'email'), null);
  assert.deepEqual(readMethods(HEADERS, [], 'email'), []);
});

test('a new contact gets the Christian choice only when the Sheet already has that column', () => {
  const body = { kind: 'contact-create', spreadsheetId: ID, selectedTab: TAB, name: 'Dee Fixture', email: 'dee@example.invalid',
    tag: 'Friends', requestId: '00000000-0000-4000-8000-000000000123', christianStatus: true };
  assert.throws(() => planCreateContact(body, contacts(), contacts() as never, 20),
    (error: Error) => errorCode(error) === 'invalid_contact' && /Christian column/.test(error.message),
    'adding the private column needs its own approval in Tag');
  assert.throws(() => planCreateContact({ ...body, christianStatus: 'yes' }, contacts(), contacts() as never, 20),
    (error: Error) => errorCode(error) === 'invalid_contact');
  const withColumn = contacts().map((row, i) => [...row, i === 0 ? CHRISTIAN_STATUS_COLUMN : '']);
  const plan = planCreateContact(body, withColumn, withColumn as never, 20);
  assert.equal(plan.kind, 'write');
  if (plan.kind !== 'write') return;
  assert.deepEqual(plan.contact, { id: 'heartbeat-00000000-0000-4000-8000-000000000123', name: 'Dee Fixture', tags: ['Friends'],
    christianStatus: true });
  assert.deepEqual(plan.cells.filter(cell => cell.header === CHRISTIAN_STATUS_COLUMN).map(cell => [cell.row, cell.written]),
    [[4, true]]);
  const without = planCreateContact({ ...body, christianStatus: undefined }, withColumn, withColumn as never, 20);
  assert.ok(without.kind === 'write' && !without.cells.some(cell => cell.header === CHRISTIAN_STATUS_COLUMN) &&
    !('christianStatus' in without.contact), 'no choice leaves Christian status blank, never inferred');
});

function fakeSheet(afterWrite?: (values: unknown[][]) => void, beforeRead?: () => void) {
  const tab = { sheetId: GRID, values: contacts() };
  tab.values[3][3] = '[]';
  const grid = (values: unknown[][]) => [{ rowData: values.map(row => ({ values: row.map(cell =>
    cell === null || cell === '' ? {} : { effectiveValue: { stringValue: cell }, userEnteredValue: { stringValue: cell } }) })) }];
  const execute = (args: string[]) => {
    const call = parseGwscli(args);
    if (call.help) return Buffer.from(gwscliHelp(call.service, call.command));
    const fields = args.filter(arg => arg.startsWith('--fields='));
    assert.deepEqual(fields.slice(0, READ_FIELDS.length), READ_FIELDS.map(field => `--fields=${field}`));
    beforeRead?.();
    return gwscliOutput('sheets', 'get_spreadsheet', { content: { sheets: [{
      properties: { title: TAB, sheetId: tab.sheetId, gridProperties: { columnCount: 26, rowCount: 1001 } }, data: grid(tab.values) }] } });
  };
  let writes = 0;
  const write = async (args: string[]) => {
    writes++;
    parseGwscli(args);
    for (const arg of args.slice(3)) {
      const { start: { rowIndex, columnIndex }, rows } = JSON.parse(arg.slice('--requests='.length)).updateCells;
      tab.values[rowIndex] ??= [];
      const row = tab.values[rowIndex];
      while (row.length < columnIndex) row.push(null);
      row[columnIndex] = rows[0].values[0].userEnteredValue?.stringValue ?? null;
    }
    afterWrite?.(tab.values);
  };
  const baseline = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts', spreadsheetId: ID,
    selectedTab: TAB, retrievedAt: NOW, asOf: null as string | null, tabs: [{ title: TAB, values: contacts() }] }));
  const config: SyncConfig = { sheetBytes: baseline, spreadsheetId: ID, selectedTab: TAB, triageFile: 'triage.html', receiptFile: null,
    range: { qualified: `'${TAB}'!A1:J20`, columns: 10, rows: 20 }, allowedOrigins: [], cli: {} };
  const receipts: Record<string, unknown>[] = [];
  const helper = createTriageSync(config, { execute, write, now: () => NOW, token: 'k'.repeat(43), port: 0,
    receipt: entry => { receipts.push(entry); } });
  return { helper, tab, receipts, get writes() { return writes; } };
}

function api(port: number, method: string, urlPath: string, value: unknown, origin: string) {
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: { origin, 'x-heartbeat-sync-token': 'k'.repeat(43),
      ...(value === undefined ? {} : { 'content-type': 'application/json' }) } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(value === undefined ? undefined : JSON.stringify(value));
  });
}

test('tagging a new person read-backs one Sheet row, retries safely and preserves later changes on Undo', async t => {
  let loseRead = false, interrupted = false;
  const sheet = fakeSheet(() => { loseRead = !interrupted; }, () => {
    if (loseRead) { loseRead = false; interrupted = true; throw new Error('synthetic interrupted read-back'); }
  });
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const origin = `http://127.0.0.1:${port}`;
  const body = { kind: 'contact-create', spreadsheetId: ID, selectedTab: TAB,
    requestId: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'New Fixture',
    email: 'new@example.invalid', tag: 'Neighbor' };
  const create = (edit = body, from = origin) => api(port, 'POST', '/v1/contacts/create', edit, from);
  const undo = (id: string) => api(port, 'POST', '/v1/saves/undo', { id }, origin);
  assert.equal((await create(body, 'null')).status, 403);
  assert.notEqual((await create()).body.state, 'saved', 'interrupted read-back does not confirm success');
  const { body: saved } = await create();
  assert.equal(saved.state, 'saved');
  assert.equal(typeof saved.saveId, 'string', 'retry recovers the pending Undo entry');
  assert.equal((await create()).body.saveId, saved.saveId, 'repeated requests keep one Undo entry');
  assert.equal(sheet.tab.values.length, contacts().length + 1);
  assert.equal(sheet.receipts.filter(entry => entry.kind === 'helper-cell-write').length, 1);
  const row = sheet.tab.values.at(-1)!;
  assert.deepEqual(row.slice(8), ['["Neighbor"]', 'Added from a Heartbeat person panel']);
  const projected = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private',
    kind: 'google-sheets-contacts', spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null,
    tabs: [{ title: TAB, values: [sheet.tab.values[0], row] }] })), 'private');
  assert.deepEqual(projected.contacts.map(person => [person.sourceKey, person.sheet?.friendshipTags]),
    [[saved.contact.key, ['Neighbor']]]);
  const duplicate = await create({ ...body, requestId: 'bbbbbbbb-1111-4111-8111-111111111111', email: 'NEW@example.invalid' });
  assert.equal(duplicate.body.state, 'conflict');
  row[7] = 'Later household note';
  assert.equal((await undo(saved.saveId)).body.state, 'conflict');
  assert.equal(row[7], 'Later household note');
  row[7] = null;
  const { body: undone } = await undo(saved.saveId);
  assert.equal(undone.state, 'saved');
  assert.equal(undone.removedContactId, saved.contact.id);
  assert.ok(row.every(cell => cell === null));
  assert.equal((await create()).body.state, 'conflict', 'a replay cannot recreate a contact that was undone');
});

test('the side panel adds contact info through the helper with read-back and Undo, only from its own pages', async t => {
  const sheet = fakeSheet();
  sheet.helper.check();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const call = (method: string, urlPath: string, value?: unknown, origin = `http://127.0.0.1:${port}`) =>
    api(port, method, urlPath, value, origin);
  const body = { ...addRequest, phone: '+1 555 010 0002' };
  assert.equal((await call('POST', '/v1/contact-methods', body, 'null')).status, 403, 'other origins cannot add contact info');

  const saved = await call('POST', '/v1/contact-methods', body);
  assert.equal(saved.status, 200);
  assert.deepEqual({ ...saved.body, saveId: typeof saved.body.saveId }, { state: 'saved', message: 'Saved to your Sheet and read back.',
    contact: { emails: ['ben@example.invalid'], phones: ['+1 555 010 0002'] }, saveId: 'string' });
  assert.deepEqual(sheet.tab.values[2].slice(3, 5),
    ['[{"label":"","value":"ben@example.invalid"}]', '[{"label":"","value":"+1 555 010 0002"}]']);
  assert.equal(sheet.receipts[0].kind, 'helper-cell-write', 'prior values are recorded before writing');

  // Retry without using the first response, as a panel that lost the reply would.
  const stale = await call('POST', '/v1/contact-methods', { ...body, email: 'BEN@example.invalid', phone: '+1 (555) 010-0002' });
  const contact = { emails: ['ben@example.invalid'], phones: ['+1 555 010 0002'] };
  assert.deepEqual(stale.body, { state: 'conflict', notWritten: true, contact,
    message: 'This contact info is already in your Sheet.' });
  const different = await call('POST', '/v1/contact-methods', { ...body, phone: '+1 555 010 0010' });
  assert.deepEqual(different.body, { state: 'conflict', notWritten: true, contact,
    message: 'Your Sheet does not contain all the contact info you entered. Review what is shown before trying again.' });
  assert.equal(sheet.receipts.filter(entry => entry.kind === 'helper-cell-write').length, 1);
  const invalid = await call('POST', '/v1/contact-methods', { ...body, email: 'nope', phone: undefined });
  assert.deepEqual([invalid.status, invalid.body.error], [400, 'invalid_contact']);
  assert.match(invalid.body.message, /email/);

  const [save] = (await call('GET', '/v1/saves')).body.saves;
  assert.deepEqual([save.id, save.kind, save.summary, save.undoable], [saved.body.saveId, 'contact', 'Contact info for Ben Fixture', true]);
  assert.deepEqual((await call('POST', '/v1/saves/undo', { id: save.id })).body, { state: 'saved', message: 'Undone and read back.' });
  assert.deepEqual(sheet.tab.values[2].slice(3, 5), ['[]', '[]']);
});

test('a declined write with matching read-back does not create a contact save or Undo', async t => {
  const sheet = fakeSheet(() => { throw new Error('synthetic unconfirmed update'); });
  sheet.helper.check();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const call = (method: string, urlPath: string, value?: unknown) => api(port, method, urlPath, value, `http://127.0.0.1:${port}`);
  const response = await call('POST', '/v1/contact-methods', addRequest);

  assert.deepEqual(response.body, { state: 'conflict', message: 'This contact info is already in your Sheet.',
    contact: { emails: ['ben@example.invalid'], phones: [] } });
  assert.deepEqual((await call('GET', '/v1/saves')).body.saves, []);
});

test('contact info Add warns when a column changes between planning and writing', async t => {
  const email = SYNC_HEADERS.indexOf('Email addresses');
  for (const layout of ['insertion', 'duplicate header insertion', 'reorder']) await t.test(layout, async t => {
    const wrongHeader = layout === 'reorder' ? 'Phone numbers' : layout === 'insertion' ? 'New notes' : 'Email addresses';
    const sheet = movingSheet({ beforeWrite(values) {
      for (const [index, row] of values.entries()) {
        if (layout !== 'reorder') row.splice(email, 0, index === 0 ? wrongHeader : 'notes');
        else [row[email], row[email + 1]] = [row[email + 1], row[email]];
      }
    } });
    sheet.helper.check();
    const port = await sheet.helper.listen();
    t.after(() => sheet.helper.close());
    const origin = `http://127.0.0.1:${port}`;
    const response = await api(port, 'POST', '/v1/contact-methods', {
      ...addRequest, spreadsheetId: SYNC_ID, selectedTab: SYNC_TAB, selectedGridId: SHEET_GRID_ID
    }, origin);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { state: 'conflict', contact: null,
      message: 'Sheet rows or columns moved during the save. Another cell may have changed. Check your Sheet before trying again.' });
    const written = '[{"label":"","value":"ben@example.invalid"}]';
    assert.deepEqual([sheet.values[0][email], sheet.values[2][email], sheet.values[2][email + 1]], [wrongHeader, written, '[]']);
    assert.equal(sheet.writes.length, 1);
    assert.deepEqual(sheet.receipts.map(({ at, ...entry }) => entry), [
      { kind: 'helper-cell-write', spreadsheetId: SYNC_ID, sheetIds: { selected: SHEET_GRID_ID }, addSheet: null,
        cells: [{ tab: 'selected', row: 2, column: email, header: 'Email addresses', prior: '[]', written,
          key: { column: 0, header: 'Contact ID', value: 'contact-b' }, value: written }] },
      { kind: 'helper-cell-readback', applied: false, moved: true }
    ]);
    assert.deepEqual((await api(port, 'GET', '/v1/saves', undefined, origin)).body.saves, []);
  });
});

test('a write that requires approval returns current values and the approval instructions', async t => {
  const approval = 'gwscli asked for approval. Choose Always allow for Sheet updates in gwscli, then retry.';
  const sheet = fakeSheet(values => { values[2][3] = '[]'; throw new Error(approval); });
  sheet.helper.check();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const call = (method: string, urlPath: string, value?: unknown) => api(port, method, urlPath, value, `http://127.0.0.1:${port}`);
  const response = await call('POST', '/v1/contact-methods', addRequest);
  assert.deepEqual(response.body, { state: 'conflict', message: approval, contact: nothing() });
  assert.deepEqual((await call('GET', '/v1/saves')).body.saves, []);
});

test('contact info Add refuses a stale Sheet or tab and duplicate contact IDs without writing', async t => {
  let reads = 0;
  const sheet = fakeSheet(undefined, () => { reads++; });
  sheet.helper.check();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const call = (body: unknown) => api(port, 'POST', '/v1/contact-methods', body, `http://127.0.0.1:${port}`);
  const before = reads;
  for (const stale of [{ selectedTab: 'Other contacts' }, { spreadsheetId: 'other-synthetic-sheet' },
    { selectedTab: undefined }, { spreadsheetId: undefined }, { selectedGridId: undefined }, { selectedGridId: GRID + 1 }]) {
    const response = await call({ ...addRequest, ...stale });
    assert.deepEqual([response.status, response.body.error], [400, 'wrong_target']);
  }
  assert.equal(reads, before);
  sheet.tab.values.splice(1, 0, [...sheet.tab.values[2]]);
  const beforeRows = structuredClone(sheet.tab.values);
  const duplicate = await call(addRequest);
  assert.deepEqual([duplicate.body.state, duplicate.body.notWritten, duplicate.body.contact], ['conflict', true, null]);
  assert.match(duplicate.body.message, /More than one row/);
  assert.equal(sheet.writes, 0);
  assert.deepEqual(sheet.receipts, []);
  assert.deepEqual(sheet.tab.values, beforeRows);
});

test('contact info Add refuses ambiguous headers before sending a write', async t => {
  const sheet = fakeSheet();
  sheet.helper.check();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const header = sheet.tab.values[0];
  for (const name of ['Email addresses', 'Contact ID']) {
    header.push(name);
    const response = await api(port, 'POST', '/v1/contact-methods', addRequest, `http://127.0.0.1:${port}`);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { state: 'conflict', notWritten: true, contact: null,
      message: 'The Sheet has duplicate contact info or Contact ID columns. Nothing was written.' });
    header.pop();
  }
  assert.equal(sheet.writes, 0);
  assert.deepEqual(sheet.receipts, []);
});

test('contact info Add refuses a replacement tab with the original title even if the helper started on the replacement', async t => {
  const sheet = fakeSheet();
  sheet.tab.sheetId = GRID + 1;
  sheet.helper.check();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const call = (body: unknown) => api(port, 'POST', '/v1/contact-methods', body, `http://127.0.0.1:${port}`);
  const stale = await call(addRequest);
  assert.deepEqual([stale.status, stale.body.error], [400, 'wrong_target']);
  assert.equal(sheet.writes, 0);
  assert.deepEqual(sheet.receipts, []);
  sheet.tab.sheetId = GRID + 2;
  const replacedAfterStartup = await call({ ...addRequest, selectedGridId: GRID + 1 });
  assert.deepEqual([replacedAfterStartup.status, replacedAfterStartup.body.error], [400, 'wrong_target']);
  assert.equal(sheet.writes, 0);
  assert.deepEqual(sheet.receipts, []);
  sheet.tab.sheetId = GRID + 1;
  const current = await call({ ...addRequest, selectedGridId: GRID + 1 });
  assert.equal(current.body.state, 'saved');
  assert.equal(sheet.writes, 1);
});

test('contact info Add warns when a duplicate contact row takes the original row coordinate', async t => {
  const sheet = movingSheet({ beforeWrite(values) { values.splice(2, 0, [...values[2]]); } });
  sheet.helper.check();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const origin = `http://127.0.0.1:${port}`;
  const { status, body } = await api(port, 'POST', '/v1/contact-methods', {
    ...addRequest, spreadsheetId: SYNC_ID, selectedTab: SYNC_TAB, selectedGridId: SHEET_GRID_ID
  }, origin);
  assert.equal(status, 200);
  assert.deepEqual(body, { state: 'conflict', contact: null,
    message: 'Sheet rows or columns moved during the save. Another cell may have changed. Check your Sheet before trying again.' });
  const email = SYNC_HEADERS.indexOf('Email addresses'), written = '[{"label":"","value":"ben@example.invalid"}]';
  assert.equal(sheet.writes.length, 1);
  assert.deepEqual([sheet.values[2][email], sheet.values[3][email]], [written, '[]']);
  assert.deepEqual(sheet.receipts.map(({ at, ...entry }) => entry), [
    { kind: 'helper-cell-write', spreadsheetId: SYNC_ID, sheetIds: { selected: SHEET_GRID_ID }, addSheet: null,
      cells: [{ tab: 'selected', row: 2, column: email, header: 'Email addresses', prior: '[]', written,
        key: { column: 0, header: 'Contact ID', value: 'contact-b' }, value: written }] },
    { kind: 'helper-cell-readback', applied: false, moved: true }
  ]);
  assert.deepEqual((await api(port, 'GET', '/v1/saves', undefined, origin)).body.saves, []);
});

test('contact info saves reject merged rows before writing and cannot confirm a newly merged row', async t => {
  const marker = HEADERS.length;
  const sheet = fakeSheet(values => { values[2][marker] = 'contact-a'; });
  sheet.helper.check();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  sheet.tab.values[0].push(MERGED_INTO_COLUMN);
  sheet.tab.values[2][marker] = 'contact-a';
  const call = (method: string, urlPath: string, value?: unknown) => api(port, method, urlPath, value, `http://127.0.0.1:${port}`);
  const body = addRequest;
  const blocked = await call('POST', '/v1/contact-methods', body);
  assert.deepEqual([blocked.body.state, blocked.body.notWritten, blocked.body.contact], ['conflict', true, null]);
  assert.match(blocked.body.message, /surviving contact/);
  assert.equal(sheet.receipts.length, 0);
  assert.equal(sheet.tab.values[2][3], '[]');

  sheet.tab.values[2][marker] = '';
  const raced = await call('POST', '/v1/contact-methods', body);
  assert.deepEqual([raced.body.state, raced.body.contact], ['conflict', null]);
  assert.match(raced.body.message, /changed during the save/);
  assert.deepEqual(sheet.receipts.map(entry => entry.kind), ['helper-cell-write', 'helper-cell-readback']);
  assert.deepEqual((await call('GET', '/v1/saves')).body.saves, []);
});
