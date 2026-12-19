import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { hash, errorCode, CollectionError } from '../core/lib.ts';
import { createTriageSync, type SyncConfig, type WriteMode } from './triage-sync.ts';
import { TRIAGE_SYNC_TOKEN_HEADER } from '../model/triage-sync-protocol.ts';

// Synthetic contacts only. A fake gwscli serves one in-memory tab, so no test reads or writes a real Sheet.
const TAB = "Friends' tab", ID = 'synthetic-sync-sheet', NOW = '2026-12-01T12:00:00.000Z';
const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
  'Source CSV rows', 'Household (review)', 'friendship_tags', 'christian_status'];
const TAGS = 8, STATUS = 9;
const rows = (): unknown[][] => [HEADERS,
  ['contact-a', 'Ada Fixture', '[]', '[]', '[]', '[]', '[2]', '', '', ''],
  ['contact-b', 'Ben Fixture', '[]', '[]', '[]', '[]', '[3]', '', '["Choir"]', true]];
const READ_SCHEMA = 'read-schema', WRITE_SCHEMA = 'write-schema';

function fakeSheet(options: { mode?: WriteMode; failReads?: number; failWrite?: boolean; beforeWrite?: (values: unknown[][]) => void;
  afterWrite?: (values: unknown[][]) => void; signedOut?: boolean; noReceipt?: boolean } = {}) {
  const values = rows(), writes: { range: string; values: unknown[][] }[][] = [], calls: string[][] = [];
  let failReads = options.failReads ?? 0;
  const baseline = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values: rows() }] }));
  const cell = (range: string) => {
    const match = /^'Friends'' tab'!([A-Z]+)([1-9]\d*)$/.exec(range);
    assert.ok(match, `write range ${range}`);
    return { column: match[1].charCodeAt(0) - 65, row: Number(match[2]) - 1 };
  };
  const execute = (args: string[]) => {
    calls.push(args);
    if (args.join(' ') === 'sheets get_values --schema') return Buffer.from(READ_SCHEMA);
    if (args.join(' ') === 'sheets batch_update_values --schema') return Buffer.from(WRITE_SCHEMA);
    if (args[1] === 'get_values') {
      assert.deepEqual(args, ['sheets', 'get_values', `--spreadsheet_id=${ID}`, "--range='Friends'' tab'!A1:L20"]);
      if (options.signedOut || failReads-- > 0) throw new CollectionError('gwscli_failed', 'synthetic transient failure');
      return Buffer.from(JSON.stringify({ values }));
    }
    assert.equal(args[1], 'batch_update_values');
    assert.equal(args[2], `--spreadsheet_id=${ID}`);
    const body = JSON.parse(args[3].slice('--body='.length));
    assert.equal(body.valueInputOption, 'RAW');
    writes.push(body.data);
    options.beforeWrite?.(values);
    if (options.failWrite) throw new CollectionError('gwscli_failed', 'synthetic write failure');
    for (const entry of body.data) {
      const { column, row } = cell(entry.range);
      while (values[row].length <= column) values[row].push('');
      values[row][column] = entry.values[0][0];
    }
    options.afterWrite?.(values);
    return Buffer.from('{}');
  };
  const config: SyncConfig = { sheetBytes: baseline, spreadsheetId: ID, selectedTab: TAB, triageFile: 'triage.html', receiptFile: null,
    range: { qualified: "'Friends'' tab'!A1:L20", columns: 12, rows: 20 },
    cli: { schemaDigest: hash(READ_SCHEMA), spreadsheetFlag: 'spreadsheet_id', valuesPath: ['values'],
      write: { args: ['sheets', 'batch_update_values'], schemaDigest: hash(WRITE_SCHEMA), spreadsheetFlag: 'spreadsheet_id', bodyFlag: 'body' } } };
  const sleeps: number[] = [], receipts: Record<string, unknown>[] = [];
  const helper = createTriageSync(config, { execute, now: () => NOW, sleep: async ms => { sleeps.push(ms); }, token: 'k'.repeat(43),
    mode: options.mode ?? 'single-writer', port: 0, ...(options.noReceipt ? {} : { receipt: (entry: Record<string, unknown>) => {
      receipts.push(entry); } }) });
  return { helper, values, writes, calls, sleeps, config, receipts };
}
const body = (changes: unknown[], extra: Record<string, unknown> = {}) => ({ schemaVersion: 3, dataClass: 'private',
  kind: 'friendship-tag-changes', spreadsheetId: ID, selectedTab: TAB, idColumn: 'Contact ID', sheetInputDigest: 'a'.repeat(64),
  lastEditedAt: null as string | null, changes, ...extra });
const ada = { contactId: 'contact-a', before: [] as string[], after: ['Work'], christianStatus: { before: false, after: true } };

test('single-writer saves only planned triage cells and confirms them by a newer read', async () => {
  const sheet = fakeSheet();
  const [result] = await sheet.helper.sync(body([ada]));
  assert.equal(result.state, 'saved', result.message);
  assert.deepEqual(sheet.writes, [[{ range: "'Friends'' tab'!I2", values: [['["Work"]']] },
    { range: "'Friends'' tab'!J2", values: [[true]] }]]);
  assert.equal(sheet.values[1][TAGS], '["Work"]');
  assert.equal(sheet.values[1][STATUS], true);
  assert.deepEqual(sheet.values[2], rows()[2], 'other rows are untouched');
  assert.deepEqual(sheet.receipts.map(entry => entry.kind), ['triage-sync-write', 'triage-sync-readback']);
  assert.deepEqual(sheet.receipts[0].cells, [
    { contactId: 'contact-a', range: "'Friends'' tab'!I2", prior: '', written: '["Work"]' },
    { contactId: 'contact-a', range: "'Friends'' tab'!J2", prior: '', written: true }]);
});

test('a Sheet value that changed since the draft is reported as a conflict and never written', async () => {
  const sheet = fakeSheet();
  sheet.values[1][TAGS] = '["Gym"]';
  const [result] = await sheet.helper.sync(body([{ contactId: 'contact-a', before: [], after: ['Work'] }], { schemaVersion: 1 }));
  assert.equal(result.state, 'conflict');
  assert.deepEqual(result.current, { tags: ['Gym'], christianStatus: false, christianStatusNative: false });
  assert.deepEqual(sheet.writes, []);
});

test('rows are found by Contact ID in the fresh read, so moved rows still get the right cells', async () => {
  const sheet = fakeSheet();
  sheet.values.splice(1, 0, ['contact-new', 'New Fixture', '[]', '[]', '[]', '[]', '[9]', '', '', '']);
  const [result] = await sheet.helper.sync(body([ada]));
  assert.equal(result.state, 'saved');
  assert.deepEqual(sheet.writes[0].map(entry => entry.range), ["'Friends'' tab'!I3", "'Friends'' tab'!J3"]);
  assert.equal(sheet.values[1][TAGS], '');
});

test('changes the Sheet already shows are saved without a write; unknown contacts conflict', async () => {
  const sheet = fakeSheet();
  const results = await sheet.helper.sync(body([
    { contactId: 'contact-b', before: [], after: ['Choir'], christianStatus: { before: false, after: true } },
    { contactId: 'contact-gone', before: [], after: ['Work'] }]));
  assert.deepEqual(results.map(r => r.state), ['saved', 'conflict']);
  assert.deepEqual(sheet.writes, []);
});

test('an edit that races the write is marked Conflict, never rewritten, and the prior value stays in the receipt', async () => {
  const sheet = fakeSheet({ afterWrite: values => { values[1][TAGS] = '["Someone else"]'; } });
  const [result] = await sheet.helper.sync(body([{ contactId: 'contact-a', before: [], after: ['Work'] }], { schemaVersion: 1 }));
  assert.equal(result.state, 'conflict');
  assert.deepEqual(result.current?.tags, ['Someone else']);
  assert.equal(sheet.writes.length, 1);
  assert.equal(sheet.values[1][TAGS], '["Someone else"]');
  assert.deepEqual(sheet.receipts[0].cells, [{ contactId: 'contact-a', range: "'Friends'' tab'!I2", prior: '', written: '["Work"]' }]);
  assert.deepEqual(sheet.receipts[1].results, [{ contactId: 'contact-a', state: 'conflict', current: result.current }]);
});

test('without a private receipt nothing is written', async () => {
  const sheet = fakeSheet({ noReceipt: true });
  assert.equal((await sheet.helper.sync(body([ada])))[0].state, 'retry');
  assert.deepEqual(sheet.writes, []);
  assert.throws(() => sheet.helper.check(), (error: unknown) => errorCode(error) === 'invalid_input');
});

test('a failed write is retried later only after a fresh read; nothing is rewritten blindly', async () => {
  const sheet = fakeSheet({ failWrite: true });
  const [result] = await sheet.helper.sync(body([ada]));
  assert.equal(result.state, 'retry');
  assert.equal(sheet.writes.length, 1);
  assert.equal(sheet.values[1][TAGS], '');
});

test('transient read failures back off and retry; a persistent failure leaves the change for later', async () => {
  const flaky = fakeSheet({ failReads: 2 });
  assert.equal((await flaky.helper.sync(body([ada])))[0].state, 'saved');
  assert.deepEqual(flaky.sleeps, [1000, 2000]);
  const down = fakeSheet({ signedOut: true });
  assert.equal((await down.helper.sync(body([ada])))[0].state, 'retry');
  assert.deepEqual(down.writes, []);
});

test('report-only mode checks each change against a fresh read but never writes', async () => {
  const sheet = fakeSheet({ mode: 'report-only' });
  const [result] = await sheet.helper.sync(body([ada]));
  assert.equal(result.state, 'pending');
  assert.deepEqual(sheet.writes, []);
  assert.ok(sheet.calls.every(args => args[1] === 'get_values'));
  assert.deepEqual(sheet.receipts, []);
});

test('change sets for another Sheet, unknown fields or Business choices are refused', async () => {
  const sheet = fakeSheet();
  for (const [value, code] of [
    [body([ada], { spreadsheetId: 'other' }), 'wrong_target'],
    [body([{ ...ada, business: true }]), 'invalid_changes'],
    [body([ada, ada]), 'invalid_changes'],
    [body([]), 'invalid_changes']] as const) {
    await assert.rejects(sheet.helper.sync(value), (error: unknown) => errorCode(error) === code);
  }
  assert.deepEqual(sheet.writes, []);
});

test('fresh business labels block instant writes unless the browser explicitly restored the contact', async () => {
  const sheet = fakeSheet();
  sheet.values[0] = [...sheet.values[0], 'Business'];
  sheet.values[1].push(true);
  const [blocked] = await sheet.helper.sync(body([ada]));
  assert.equal(blocked.state, 'conflict');
  assert.match(blocked.message, /classifies this contact as a business/i);
  assert.deepEqual(sheet.writes, []);
  const [restored] = await sheet.helper.sync(body([{ ...ada, notBusiness: true }]));
  assert.equal(restored.state, 'saved');
  assert.deepEqual(sheet.writes.flat().map(write => write.range), ["'Friends'' tab'!I2", "'Friends'' tab'!J2"]);
  assert.equal(sheet.values[1][10], true);
});

test('startup checks inspected gwscli schemas and refuses a signed-out gwscli', () => {
  fakeSheet().helper.check();
  fakeSheet({ mode: 'report-only' }).helper.check();
  assert.throws(() => fakeSheet({ signedOut: true }).helper.check(), (error: unknown) => errorCode(error) === 'gwscli_not_ready');
  const changed = fakeSheet();
  changed.config.cli.schemaDigest = hash('other');
  assert.throws(() => changed.helper.check(), (error: unknown) => errorCode(error) === 'gwscli_schema_changed');
});

function request(port: number, options: { method?: string; path?: string; headers?: Record<string, string>; body?: string }) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: options.method ?? 'GET', path: options.path ?? '/v1/status',
      headers: { host: `127.0.0.1:${port}`, origin: 'null', [TRIAGE_SYNC_TOKEN_HEADER]: 'k'.repeat(43), ...options.headers } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text }));
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

test('the helper listens on loopback only and requires the file:// origin, its host and its per-run key', async t => {
  const sheet = fakeSheet();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  assert.equal((sheet.helper.server.address() as { address: string }).address, '127.0.0.1');
  const status = await request(port, {});
  assert.equal(status.status, 200);
  assert.deepEqual(JSON.parse(status.body), { kind: 'heartbeat-triage-sync', spreadsheetId: ID, selectedTab: TAB, writes: true });
  assert.equal(status.headers['access-control-allow-origin'], 'null');
  assert.equal((await request(port, { headers: { origin: 'https://example.invalid' } })).status, 403);
  assert.equal((await request(port, { headers: { host: `localhost:${port}` } })).status, 403);
  assert.equal((await request(port, { headers: { [TRIAGE_SYNC_TOKEN_HEADER]: 'x'.repeat(43) } })).status, 401);
  assert.equal((await request(port, { headers: { [TRIAGE_SYNC_TOKEN_HEADER]: '\xff'.repeat(43) } })).status, 401,
    'a non-ASCII key of the same length is refused without stopping the helper');
  const preflight = await request(port, { method: 'OPTIONS', path: '/v1/changes' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-private-network'], 'true');
  assert.equal((await request(port, { method: 'POST', path: '/v1/changes', body: '{}' })).status, 415);
  const posted = await request(port, { method: 'POST', path: '/v1/changes', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body([ada])) });
  assert.equal(posted.status, 200);
  assert.deepEqual(JSON.parse(posted.body).results.map((r: { state: string }) => r.state), ['saved']);
  const wrong = await request(port, { method: 'POST', path: '/v1/changes', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body([ada], { selectedTab: 'Other' })) });
  assert.deepEqual([wrong.status, JSON.parse(wrong.body)], [400, { error: 'wrong_target' }]);
});
