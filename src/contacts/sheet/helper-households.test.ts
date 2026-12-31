import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTriageSync, READ_FIELDS, type SyncConfig } from './triage-sync.ts';
import { HOUSEHOLDS_RANGE, householdEdit, planHousehold, type HouseholdEdit } from './helper-households.ts';
import { HOUSEHOLD_NAME_COLUMN, HOUSEHOLD_REVIEW_COLUMN, readableContactRows } from '../model/sheet-readable.ts';
import { HOUSEHOLDS_TAB, MERGED_INTO_COLUMN } from '../model/sheet-tables.ts';
import { parseGwscli, gwscliOutput } from '../dev/fake-gwscli.ts';
import { errorCode } from '../core/lib.ts';

// Synthetic contacts and households only; a fake gwscli holds two in-memory tabs.
const TAB = 'Synthetic contacts', ID = 'synthetic-household-sheet', NOW = '2026-12-01T12:00:00.000Z', GRID = 7;
const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows',
  'Household (review)'];
const contacts = (): unknown[][] => [[...HEADERS],
  ['contact-a', 'Ada Fixture', '[]', '[]', '[]', '[]', '[2]', 'hh-one'],
  ['contact-b', 'Ben Fixture', '[]', '[]', '[]', '[]', '[3]', 'hh-one'],
  ['contact-c', 'Cy Fixture', '[]', '[]', '[]', '[]', '[4]', '']];
const edit = (value: Record<string, unknown>) => householdEdit({ kind: 'household-edit', notes: '', ...value });
const creationForm = (openingContact: string, edit: unknown) =>
  ({ creationId: '44444444-4444-4444-8444-444444444444', openingContact, edit });

test('household edits are validated as plain bounded text and distinct Contact IDs', () => {
  for (const bad of [{ householdId: null, name: '', members: [] }, { householdId: null, name: 'x'.repeat(121), members: [] },
    { householdId: null, name: 'Line\nbreak', members: [] }, { householdId: null, name: 'Fixture', members: ['a', 'a'] },
    { householdId: null, name: 'Fixture', members: [], notes: 'n'.repeat(2001) },
    { householdId: 'hh-one', name: 'Fixture', members: [] }, { householdId: null, name: 'Fixture', members: [], extra: 1 }])
    assert.throws(() => edit(bad), (error: Error) => errorCode(error) === 'invalid_household', JSON.stringify(bad));
  const ok = edit({ householdId: null, name: '  The Fixtures ', notes: 'Kids: two\r\nDog: one', members: ['b', 'a'] });
  assert.deepEqual([ok.name, ok.notes, ok.members], ['The Fixtures', 'Kids: two\nDog: one', ['a', 'b']]);
});

test('planning writes only the review column and the household row, and refuses a stale edit', () => {
  const table = { sheetId: 3, values: [['household_id', 'label'], ['hh-one', 'Fixture One']] };
  const before = { name: 'Fixture One', notes: '', members: ['contact-a', 'contact-b'] };
  const plan = planHousehold(edit({ householdId: 'hh-one', name: 'Fixture One', notes: 'Children: two', before,
    members: ['contact-a', 'contact-c'] }), contacts(), table, { newId: 'hh-new', newSheetId: 99, contactRows: 20 });
  assert.equal(plan.kind, 'write');
  if (plan.kind !== 'write') return;
  assert.equal(plan.addSheet, null);
  assert.deepEqual(plan.cells.map(cell => [cell.tab, cell.row, cell.column, cell.written]).sort(), [
    ['households', 0, 2, 'notes'], ['households', 1, 2, 'Children: two'], ['selected', 2, 7, ''], ['selected', 3, 7, 'hh-one']].sort());
  const stale = planHousehold(edit({ householdId: 'hh-one', name: 'Renamed', before: { ...before, name: 'Old name' },
    members: [] }), contacts(), table, { newId: 'hh-new', newSheetId: 99, contactRows: 20 });
  assert.equal(stale.kind, 'conflict');
  const gone = planHousehold(edit({ householdId: 'hh-one', name: 'Fixture One', before, members: ['contact-z'] }), contacts(), table,
    { newId: 'hh-new', newSheetId: 99, contactRows: 20 });
  assert.equal(gone.kind, 'conflict');
  const created = planHousehold(edit({ householdId: null, name: 'New fixture', members: ['contact-c'] }), contacts(), null,
    { newId: 'hh-new', newSheetId: 99, contactRows: 20 });
  assert.equal(created.kind === 'write' && created.addSheet?.title, HOUSEHOLDS_TAB, 'a missing households tab is added');
});

function fakeSheet(options: { beforeRead?: () => void; beforeWrite?: () => Promise<void>; initialContacts?: unknown[][] } = {}) {
  const initialContacts = options.initialContacts ?? contacts();
  const tabs = new Map<string, { sheetId: number; values: unknown[][] }>([[TAB, { sheetId: GRID, values: initialContacts }],
    [HOUSEHOLDS_TAB, { sheetId: 3, values: [['household_id', 'label'], ['hh-one', 'Fixture One']] }]]);
  const writes: string[][] = [];
  const grid = (values: unknown[][]) => [{ rowData: values.map(row => ({ values: row.map(cell =>
    cell === null || cell === '' ? {} : { effectiveValue: typeof cell === 'boolean' ? { boolValue: cell } :
      typeof cell === 'number' ? { numberValue: cell } : { stringValue: cell } }) })) }];
  const execute = (args: string[]) => {
    options.beforeRead?.();
    parseGwscli(args);
    assert.equal(args[1], 'get_spreadsheet');
    const range = args.find(arg => arg.startsWith('--ranges='));
    if (!range) {
      assert.deepEqual(args.slice(3), ['--fields=sheets.properties.sheetId', '--fields=sheets.properties.title']);
      return gwscliOutput('sheets', 'get_spreadsheet', { content: { sheets: [...tabs].map(([title, tab]) =>
        ({ properties: { title, sheetId: tab.sheetId } })) } });
    }
    assert.deepEqual(args.slice(-READ_FIELDS.length), READ_FIELDS.map(field => `--fields=${field}`));
    const title = range === `--ranges=${HOUSEHOLDS_RANGE}` ? HOUSEHOLDS_TAB : TAB;
    const tab = tabs.get(title);
    assert.ok(tab, 'a missing range fails the whole read, so the helper never asks for one');
    return gwscliOutput('sheets', 'get_spreadsheet', { content: { sheets: [{
      properties: { title, sheetId: tab.sheetId, gridProperties: { columnCount: 26, rowCount: 1001 } },
      data: grid(tab.values) }] } });
  };
  const write = async (args: string[]) => {
    parseGwscli(args);
    await options.beforeWrite?.();
    writes.push(args);
    for (const arg of args.slice(3)) {
      const request = JSON.parse(arg.slice('--requests='.length));
      if (request.addSheet) { tabs.set(request.addSheet.properties.title, { sheetId: request.addSheet.properties.sheetId, values: [] }); continue; }
      const { start: { sheetId, rowIndex, columnIndex }, rows } = request.updateCells;
      const tab = [...tabs.values()].find(candidate => candidate.sheetId === sheetId);
      const { stringValue, boolValue, numberValue } = rows[0].values[0].userEnteredValue;
      while (tab.values.length <= rowIndex) tab.values.push([]);
      while (tab.values[rowIndex].length <= columnIndex) tab.values[rowIndex].push('');
      tab.values[rowIndex][columnIndex] = stringValue ?? boolValue ?? numberValue;
    }
  };
  const baseline = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts', spreadsheetId: ID,
    selectedTab: TAB, retrievedAt: NOW, asOf: null as string | null, tabs: [{ title: TAB, values: initialContacts }] }));
  const width = Math.max(10, initialContacts[0].length);
  const config: SyncConfig = { sheetBytes: baseline, spreadsheetId: ID, selectedTab: TAB, triageFile: 'triage.html', receiptFile: null,
    range: { qualified: `'${TAB}'!A1:${String.fromCharCode(64 + width)}20`, columns: width, rows: 20 }, allowedOrigins: [], cli: {} };
  const receipts: Record<string, unknown>[] = [];
  const helper = createTriageSync(config, { execute, write, now: () => NOW, token: 'k'.repeat(43), port: 0,
    receipt: entry => { receipts.push(entry); } });
  return { helper, tabs, writes, receipts };
}

// The helper's API as a key-holding local client calls it.
function api(port: number, method: string, urlPath: string, value?: unknown, origin = 'null') {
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

test('a readable household rename and Undo preserve alias labels and IDs without crossing a later merge', async t => {
  const legacy = contacts();
  legacy[0].push(MERGED_INTO_COLUMN);
  legacy[2].push('contact-a');
  const values = readableContactRows(legacy, new Map([['hh-one', 'Fixture One']]));
  const [label, ref, marker] = [HOUSEHOLD_NAME_COLUMN, HOUSEHOLD_REVIEW_COLUMN, MERGED_INTO_COLUMN]
    .map(header => values[0].indexOf(header));
  const sheet = fakeSheet({ initialContacts: values });
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const before = { name: 'Fixture One', notes: '', members: ['contact-a'] };
  const saved = await api(port, 'POST', '/v1/households', { ...before, kind: 'household-edit',
    householdId: 'hh-one', name: 'Renamed Fixture', before });
  assert.equal(saved.body.state, 'saved', saved.body.message);
  const check = (name: string) => {
    assert.deepEqual(values.slice(1, 3).map(row => [row[label], row[ref]]),
      [[name, JSON.stringify([name, 'hh-one'])], [name, JSON.stringify([name, 'hh-one'])]]);
    assert.equal(sheet.tabs.get(HOUSEHOLDS_TAB).values[1][1], name);
  };
  check('Renamed Fixture');
  const [save] = (await api(port, 'GET', '/v1/saves')).body.saves;
  values[2][marker] = 'contact-c';
  const undo = () => api(port, 'POST', '/v1/saves/undo', { id: save.id });
  assert.equal((await undo()).body.state, 'conflict');
  assert.equal(sheet.writes.length, 1);
  values[2][marker] = 'contact-a';
  values[3][label] = 'Renamed Fixture';
  assert.match((await undo()).body.message, /other household memberships/);
  assert.equal(sheet.writes.length, 1);
  values[3][label] = '';
  const definitions = sheet.tabs.get(HOUSEHOLDS_TAB)!.values;
  definitions.push(['hh-other', 'Fixture One', '']);
  values[3][label] = 'Fixture One';
  assert.match((await undo()).body.message, /other household memberships/);
  assert.equal(sheet.writes.length, 1);
  values[3][label] = '';
  assert.equal((await undo()).body.state, 'saved');
  check('Fixture One');
  assert.equal(values[2][marker], 'contact-a');
});

test('Undo does not remove a readable household that a merged row joined by name after the save', async t => {
  const legacy = contacts();
  legacy[0].push(MERGED_INTO_COLUMN);
  legacy[2].push('contact-a');
  const rows = readableContactRows(legacy, new Map([['hh-one', 'Fixture One']]));
  const nameColumn = rows[0].indexOf(HOUSEHOLD_NAME_COLUMN);
  const sheet = fakeSheet({ initialContacts: rows }), port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const saved = await api(port, 'POST', '/v1/households', creationForm('contact-c', { kind: 'household-edit',
    householdId: null, name: 'Added household', members: ['contact-c'] }));
  assert.equal(saved.body.state, 'saved');
  const [save] = (await api(port, 'GET', '/v1/saves')).body.saves;
  rows[2][nameColumn] = 'Added household';
  const undo = () => api(port, 'POST', '/v1/saves/undo', { id: save.id });
  assert.match((await undo()).body.message, /other household memberships/);
  assert.equal(sheet.writes.length, 1);
  rows[2][nameColumn] = 'Fixture One';
  assert.equal((await undo()).body.state, 'saved');
});

test('the side panel edits a household through the helper with read-back and Undo, with no script', async t => {
  const sheet = fakeSheet();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const call = (method: string, urlPath: string, value?: unknown) => api(port, method, urlPath, value);
  const listed = await call('GET', '/v1/households?contact=contact-a');
  assert.deepEqual(listed.body.households, [{ id: 'hh-one', name: 'Fixture One', notes: '', members: ['contact-a', 'contact-b'] }]);

  const saved = await call('POST', '/v1/households', { kind: 'household-edit', householdId: 'hh-one', name: 'The Fixtures',
    notes: 'Children: two', members: ['contact-a', 'contact-c'], before: { name: 'Fixture One', notes: '', members: ['contact-a', 'contact-b'] } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { state: 'saved', message: 'Saved to Sheet and read back.',
    household: { id: 'hh-one', name: 'The Fixtures', notes: 'Children: two', members: ['contact-a', 'contact-c'] } });
  assert.deepEqual(sheet.tabs.get(HOUSEHOLDS_TAB).values, [['household_id', 'label', 'notes'], ['hh-one', 'The Fixtures', 'Children: two']]);
  assert.deepEqual(sheet.tabs.get(TAB).values.map(row => row[7]), ['Household (review)', 'hh-one', '', 'hh-one']);
  assert.equal(sheet.receipts[0].kind, 'helper-cell-write', 'prior values are recorded before writing');

  const stale = await call('POST', '/v1/households', { kind: 'household-edit', householdId: 'hh-one', name: 'Other',
    notes: '', members: [], before: { name: 'Fixture One', notes: '', members: ['contact-a', 'contact-b'] } });
  assert.equal(stale.body.state, 'conflict', 'an edit made against an older view is never written');
  assert.equal(stale.body.household.name, 'The Fixtures');

  const [save] = (await call('GET', '/v1/saves')).body.saves;
  assert.deepEqual([save.kind, save.summary, save.undoable], ['household', 'Household The Fixtures', true]);
  assert.equal((await call('POST', '/v1/saves/undo', { id: save.id })).body.state, 'saved');
  assert.deepEqual(sheet.tabs.get(HOUSEHOLDS_TAB).values[1], ['hh-one', 'Fixture One', '']);
  assert.deepEqual(sheet.tabs.get(TAB).values.map(row => row[7]), ['Household (review)', 'hh-one', 'hh-one', '']);

  // A change to members only writes just the Household (review) column, and can still be undone.
  const members = await call('POST', '/v1/households', { kind: 'household-edit', householdId: 'hh-one', name: 'Fixture One',
    notes: '', members: ['contact-a'], before: { name: 'Fixture One', notes: '', members: ['contact-a', 'contact-b'] } });
  assert.equal(members.body.state, 'saved');
  assert.deepEqual(sheet.tabs.get(TAB).values.map(row => row[7]), ['Household (review)', 'hh-one', '', '']);
  const membersSave = (await call('GET', '/v1/saves')).body.saves.find((entry: { summary: string }) => entry.summary === 'Household Fixture One');
  assert.deepEqual((await call('POST', '/v1/saves/undo', { id: membersSave.id })).body, { state: 'saved', message: 'Undone and read back.' });
  assert.deepEqual(sheet.tabs.get(TAB).values.map(row => row[7]), ['Household (review)', 'hh-one', 'hh-one', '']);

  const created = await call('POST', '/v1/households', creationForm('contact-c', { kind: 'household-edit', householdId: null,
    name: 'New Fixtures', notes: '', members: ['contact-c'] }));
  assert.equal(created.body.state, 'saved');
  assert.match(created.body.household.id, /^hh-[\w-]+$/);
  assert.deepEqual((await call('GET', '/v1/households?contact=contact-c')).body.households.map((h: { name: string }) => h.name), ['New Fixtures']);
  assert.equal((await call('POST', '/v1/households', { kind: 'household-edit', householdId: null, name: '', notes: '', members: [] })).status, 400);
});

test('checking an interrupted household creation waits for the write, rejects a late request and makes retry safe',
  { timeout: 10_000 }, async t => {
  let markStarted: () => void, finishWrite: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  const release = new Promise<void>(resolve => { finishWrite = resolve; });
  let reads = 0;
  const sheet = fakeSheet({ beforeRead: () => { reads++; }, beforeWrite: async () => { markStarted(); await release; } });
  const port = await sheet.helper.listen();
  t.after(async () => { finishWrite(); await sheet.helper.close(); });
  const call = (method: string, urlPath: string, value?: unknown) => api(port, method, urlPath, value, `http://127.0.0.1:${port}`);
  const check = '/v1/households/check', commit = '/v1/households/commit';
  const target = { spreadsheetId: ID, selectedTab: TAB };
  const creationId = '22222222-2222-4222-8222-222222222222';
  const editRequest: Omit<HouseholdEdit, 'before'> & { kind: 'household-edit' } =
    { kind: 'household-edit', householdId: null, name: 'New Fixtures', notes: '', members: ['contact-c'] };
  const form = { creationId, openingContact: 'contact-c' };
  assert.equal((await api(port, 'GET', check)).status, 403);
  const first = (await call('GET', check)).body.generation;
  assert.equal(typeof first, 'string');
  const accepted = call('POST', commit, { generation: first, ...form, edit: editRequest });
  try {
    await started;
    const late = (await call('GET', check)).body.generation;
    const checkReceived = new Promise<void>(resolve => {
      sheet.helper.server.on('request', req => {
        if (req.method === 'POST' && req.url === check) req.once('end', () => setImmediate(resolve));
      });
    });
    const beforeCheck = reads, checking = call('POST', check, target);
    await checkReceived;
    assert.equal(reads, beforeCheck, 'status must not read the Sheet until the accepted write finishes');
    finishWrite();
    assert.equal((await accepted).body.state, 'saved');
    assert.deepEqual(await checking, { status: 200, body: { checked: true } });
    const delayed = await call('POST', commit, { generation: late, ...form, edit: editRequest });
    assert.equal(delayed.body.state, 'conflict');
    assert.equal(delayed.body.notWritten, true);
    assert.match(delayed.body.message, /not sent/);
    // The browser never saw the first result and retries the same draft with a fresh generation.
    const replay = async (edit: typeof editRequest, id = creationId) => {
      const { generation } = (await call('GET', check)).body;
      return (await call('POST', commit, { generation, ...form, creationId: id, edit })).body;
    };
    const recovered = await replay(editRequest);
    assert.equal(recovered.state, 'saved');
    assert.equal(recovered.household.id, `hh-${creationId}`);
    const revised = await replay({ ...editRequest, name: 'New name' });
    assert.equal(revised.state, 'conflict');
    assert.equal(revised.household.id, recovered.household.id, 'show the saved row rather than adding another');
    const reopened = await replay({ ...editRequest, name: 'Reopened draft' }, '33333333-3333-4333-8333-333333333333');
    assert.equal(reopened.state, 'conflict');
    assert.equal(reopened.notWritten, true);
    assert.match(reopened.message, /already has a household/);
    assert.deepEqual(reopened.household, recovered.household, 'a different form cannot replace the contact’s membership');
    assert.equal(sheet.tabs.get(TAB).values[3][7], recovered.household.id);
    assert.equal(sheet.writes.length, 1);
    const { generation } = (await call('GET', check)).body;
    const applied = await call('POST', commit, { generation, ...form, edit: { ...editRequest,
      householdId: reopened.household.id, before: { name: reopened.household.name, notes: reopened.household.notes,
        members: reopened.household.members }, name: 'Reopened draft' } });
    assert.equal(applied.body.state, 'saved');
    assert.equal(applied.body.household.id, recovered.household.id, 'applying the reviewed draft edits the existing row');
    assert.equal(sheet.tabs.get(HOUSEHOLDS_TAB).values.length, 3);
    assert.equal(sheet.writes.length, 2);
  } finally { finishWrite(); }
});

for (const layout of ['legacy', 'readable']) {
  test(`${layout}: a fallback creation with unconfirmed readback is safe to retry on either route`, async t => {
    const values = layout === 'legacy' ? contacts() : readableContactRows(contacts(), new Map([['hh-one', 'Fixture One']]));
    let failReadback = false, startedWrite = false;
    const sheet = fakeSheet({ initialContacts: values, beforeWrite: async () => { startedWrite = true; }, beforeRead: () => {
      if (failReadback && startedWrite) throw new Error('Synthetic readback unavailable');
    } });
    const port = await sheet.helper.listen();
    t.after(() => sheet.helper.close());
    const create = (body: unknown) => api(port, 'POST', '/v1/households', body);
    const call = (method: string, path: string, body?: unknown) => api(port, method, path, body, `http://127.0.0.1:${port}`);
    const edit = { kind: 'household-edit', householdId: null as null, name: 'New Fixtures', notes: 'Original notes', members: ['contact-c'] };
    const form = creationForm('contact-c', edit);
    const expected = { id: `hh-${form.creationId}`, name: edit.name, notes: edit.notes, members: edit.members };

    failReadback = true;
    assert.equal((await create(form)).status, 500, 'an applied write without a readback is not acknowledged');
    assert.equal(sheet.writes.length, 1);
    failReadback = false;
    const definitions = sheet.tabs.get(HOUSEHOLDS_TAB)!.values;
    [definitions[1], definitions[2]] = [definitions[2], definitions[1]];
    [values[1], values[3]] = [values[3], values[1]];

    const retry = await create(form);
    assert.deepEqual(retry.body, { state: 'saved', message: 'Already saved in the Sheet.', household: expected });
    const { generation } = (await call('GET', '/v1/households/check')).body;
    assert.deepEqual((await call('POST', '/v1/households/commit', { ...form, generation })).body, retry.body);
    const changed = await create({ ...form, edit: { ...edit, name: 'Fixture One', notes: 'Changed notes' } });
    assert.equal(changed.body.state, 'conflict');
    assert.equal(changed.body.notWritten, true);
    assert.deepEqual(changed.body.household, expected);
    const reopened = await create({ ...form, creationId: '55555555-5555-4555-8555-555555555555' });
    assert.equal(reopened.body.state, 'conflict');
    assert.equal(reopened.body.notWritten, true);
    assert.deepEqual(reopened.body.household, expected);
    assert.equal((await create(edit)).status, 400, 'unkeyed creation must not write');
    assert.equal((await create({ ...form, openingContact: '' })).status, 400);
    assert.equal((await create({ ...form, creationId: 'invalid' })).status, 400);
    assert.equal(sheet.writes.length, 1);
    assert.equal(definitions.length, 3, 'only one new definition exists');
    assert.deepEqual((await call('GET', '/v1/households?contact=contact-c')).body.households, [expected]);
  });
}

test('stale household drafts and unreviewed moves do not write, even on repeated Save', async t => {
  const sheet = fakeSheet();
  const values = sheet.tabs.get(TAB).values, households = sheet.tabs.get(HOUSEHOLDS_TAB).values;
  households[0].push('notes');
  households[1].push('A note changed in the Sheet');
  households.push(['hh-two', 'Fixture Two', ''], ['hh-three', 'Fixture Three', '']);
  values[2][7] = '';
  values[3][7] = 'hh-two';
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const save = async (editRequest: Record<string, unknown>, openingContact = 'contact-a') => {
    const origin = `http://127.0.0.1:${port}`;
    const { generation } = (await api(port, 'GET', '/v1/households/check', undefined, origin)).body;
    return (await api(port, 'POST', '/v1/households/commit', { generation, openingContact,
      creationId: '44444444-4444-4444-8444-444444444444', edit: { kind: 'household-edit', ...editRequest } }, origin)).body;
  };
  const draft = { householdId: 'hh-one', name: 'Fixture One', notes: 'Draft note', members: ['contact-a', 'contact-b', 'contact-c'],
    before: { name: 'Fixture One', notes: '', members: ['contact-a', 'contact-b'] } };
  const changed = await save(draft);
  assert.equal(changed.notWritten, true);
  assert.deepEqual(changed.household, { id: 'hh-one', name: 'Fixture One', notes: 'A note changed in the Sheet', members: ['contact-a'] });
  assert.deepEqual(changed.moves, [{ contactId: 'contact-c', householdId: 'hh-two', householdName: 'Fixture Two' }]);
  assert.deepEqual(await save(draft), changed);
  const { id, ...before } = changed.household;
  const reapplied = { ...draft, householdId: id, before };
  const move = await save(reapplied);
  assert.equal(move.notWritten, true);
  assert.deepEqual(move.moves, [{ contactId: 'contact-c', householdId: 'hh-two', householdName: 'Fixture Two' }]);
  const create = await save({ householdId: null, name: 'New Fixture', notes: '', members: ['contact-b', 'contact-c'] }, 'contact-b');
  assert.equal(create.notWritten, true);
  assert.equal(create.household, null, 'a non-opening member must not redirect a create to their household');
  assert.deepEqual(create.moves, move.moves);
  values[3][7] = 'hh-three';
  const movedAgain = await save({ ...reapplied, reviewedMoves: move.moves });
  assert.equal(movedAgain.notWritten, true);
  assert.deepEqual(movedAgain.moves, [{ contactId: 'contact-c', householdId: 'hh-three', householdName: 'Fixture Three' }]);
  values[3][7] = '';
  households[1][2] = 'Another Sheet note';
  const unassigned = await save({ ...reapplied, reviewedMoves: movedAgain.moves });
  assert.equal(unassigned.notWritten, true);
  assert.equal(unassigned.household.notes, 'Another Sheet note');
  assert.deepEqual(unassigned.unassigned, ['contact-c']);
  assert.deepEqual(unassigned.moves, []);
  values[3][7] = 'hh-three';
  assert.equal(sheet.writes.length, 0);
  [values[1], values[3]] = [values[3], values[1]];
  [households[1], households[3]] = [households[3], households[1]];
  const { id: _id, ...latestBefore } = unassigned.household;
  const saved = await save({ ...reapplied, before: latestBefore, reviewedMoves: movedAgain.moves });
  assert.equal(saved.state, 'saved');
  assert.match(saved.message, /read back/);
  const readback = (await api(port, 'GET', '/v1/households?contact=contact-c')).body.households;
  assert.deepEqual(readback, [{ id: 'hh-one', name: draft.name, notes: draft.notes, members: draft.members }]);
  assert.deepEqual(households[1], ['hh-three', 'Fixture Three', '']);
  assert.equal(sheet.writes.length, 1);
});

test('readable: an intervening Sheet edit holds the draft until it is reapplied over the current household', async t => {
  const values = readableContactRows(contacts(), new Map([['hh-one', 'Fixture One']]));
  const label = values[0].indexOf(HOUSEHOLD_NAME_COLUMN);
  const sheet = fakeSheet({ initialContacts: values }), definitions = sheet.tabs.get(HOUSEHOLDS_TAB)!.values;
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const save = async (editRequest: Record<string, unknown>) => {
    const origin = `http://127.0.0.1:${port}`;
    const { generation } = (await api(port, 'GET', '/v1/households/check', undefined, origin)).body;
    return (await api(port, 'POST', '/v1/households/commit', { generation, openingContact: 'contact-a',
      creationId: '44444444-4444-4444-8444-444444444444', edit: { kind: 'household-edit', ...editRequest } }, origin)).body;
  };
  const draft = { householdId: 'hh-one', name: 'Fixture One', notes: 'Draft note', members: ['contact-a', 'contact-b'],
    before: { name: 'Fixture One', notes: '', members: ['contact-a', 'contact-b'] } };
  const intervened = contacts();
  intervened[2][7] = '';
  values.splice(0, values.length, ...readableContactRows(intervened, new Map([['hh-one', 'Fixture Renamed']])));
  definitions[1][1] = 'Fixture Renamed';

  const held = await save(draft);
  assert.equal(held.notWritten, true);
  assert.deepEqual(held.household, { id: 'hh-one', name: 'Fixture Renamed', notes: '', members: ['contact-a'] });
  assert.deepEqual(await save(draft), held, 'repeating an ordinary Save does not overwrite the Sheet');
  assert.equal(sheet.writes.length, 0);

  [values[1], values[3]] = [values[3], values[1]];
  const { id: _id, ...current } = held.household;
  const applied = await save({ ...draft, before: current });
  assert.equal(applied.state, 'saved', applied.message);
  assert.equal(sheet.writes.length, 1);
  assert.deepEqual((await api(port, 'GET', '/v1/households?contact=contact-b')).body.households,
    [{ id: 'hh-one', name: draft.name, notes: draft.notes, members: draft.members }]);
  const id = values[0].indexOf('Contact ID');
  assert.deepEqual(values.filter(row => row[id] === 'contact-a' || row[id] === 'contact-b').map(row => row[label]),
    [draft.name, draft.name]);
});

test('a household write to a moved contact row is not confirmed or offered for Undo', async t => {
  const values = contacts();
  const sheet = fakeSheet({ initialContacts: values, beforeWrite: async () => {
    values[2][7] = '';
    values[3][7] = 'hh-two';
    [values[2], values[3]] = [values[3], values[2]];
  } });
  sheet.tabs.get(HOUSEHOLDS_TAB).values.push(['hh-two', 'Fixture Two']);
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const result = (await api(port, 'POST', '/v1/households', { kind: 'household-edit',
    householdId: 'hh-one', name: 'Fixture One', notes: '', members: ['contact-a'],
    before: { name: 'Fixture One', notes: '', members: ['contact-a', 'contact-b'] } })).body;
  assert.equal(sheet.writes.length, 1);
  assert.equal(values[2][0], 'contact-c');
  assert.equal(values[2][7] ?? '', '', 'the batch cleared the old coordinate even though the target now looks correct');
  assert.equal(result.state, 'conflict');
  assert.match(result.message, /rows or columns moved/);
  assert.equal(result.notWritten, undefined);
  assert.equal(Object.hasOwn(result, 'household'), false, 'an uncertain write must not offer Apply draft');
  assert.deepEqual((await api(port, 'GET', '/v1/saves')).body.saves, []);
});

test('a household save adds the households tab when the Sheet has none', async t => {
  const sheet = fakeSheet();
  sheet.tabs.delete(HOUSEHOLDS_TAB);
  for (const row of sheet.tabs.get(TAB).values.slice(1)) row[7] = '';
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const result = (await api(port, 'POST', '/v1/households', creationForm('contact-b', { kind: 'household-edit',
    householdId: null, name: 'Fixture Home', notes: 'Children: one', members: ['contact-b'] }))).body;
  assert.equal(result.state, 'saved');
  assert.ok(sheet.writes[0][3].startsWith('--requests={"addSheet"'), 'the new tab is added in the same batch as its cells');
  assert.deepEqual(sheet.tabs.get(HOUSEHOLDS_TAB).values, [['household_id', 'label', 'notes'], [result.household.id, 'Fixture Home', 'Children: one']]);
});
