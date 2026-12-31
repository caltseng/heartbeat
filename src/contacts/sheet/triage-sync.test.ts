import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { findBrowser } from '../../../scripts/fixtures.ts';
import { errorCode, CollectionError, REPO_ROOT, scriptHash } from '../core/lib.ts';
import { createTriageSync, READ_FIELDS, writeGwscli, type SyncConfig, type WriteMode } from './triage-sync.ts';
import { UNDO_MOVED_MESSAGE, undoMoved, type SavedCell } from './helper-saves.ts';
import { openEditStore, type EditStore } from './edit-store.ts';
import { createHelperSession, mintPairingCode, type HelperSession } from './helper-auth.ts';
import { TRIAGE_SYNC_TOKEN_HEADER, TRIAGE_SYNC_COLUMN_APPROVAL_HEADER, TRIAGE_SYNC_PAGES, EDIT_STORE_PATH, EDIT_STORE_IMPORT_PATH,
  EDIT_STORE_IMPORT_VERSION, EDIT_STORE_MAX_VALUE_BYTES, TRIAGE_SYNC_KEY, TRIAGE_SYNC_ORIGIN } from '../model/triage-sync-protocol.ts';
import { parseGwscli, gwscliHelp, gwscliOutput } from '../dev/fake-gwscli.ts';
import { runBrowserChecks, tempFolder } from '../dev/fixtures.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { LEGACY_FAITH_COLUMN, readableContactRows } from '../model/sheet-readable.ts';
import { MERGE_ADDED_MAILBOXES_COLUMN, MERGED_INTO_COLUMN } from '../model/sheet-tables.ts';
import { chartTag, LEGACY_CHART } from '../model/decision-keys.ts';
import { renderTriagePage, renderWorkspace } from '../preview/contact-dashboard.ts';
import type { GmailSource } from '../sources/gmail-metadata.ts';
import { EDIT_STORE_SCRIPT } from '../preview/edit-store-client.ts';
import { HELPER_UI_SCRIPT, HELPER_UI_STYLE, withHelperUI } from '../preview/helper-ui.ts';

// Synthetic contacts only. A fake gwscli serves one in-memory tab, so no test reads or writes a real Sheet.
const TAB = "Friends' tab", ID = 'synthetic-sync-sheet', NOW = '2026-12-01T12:00:00.000Z';
const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
  'Source CSV rows', 'Household (review)', 'friendship_tags', 'christian_status'];
const TAGS = 8, STATUS = 9;
const rows = (): unknown[][] => [[...HEADERS],
  ['contact-a', 'Ada Fixture', '[]', '[]', '[]', '[]', '[2]', '', '', ''],
  ['contact-b', 'Ben Fixture', '[]', '[]', '[]', '[]', '[3]', '', '["Choir"]', true]];
const PANEL = 'http://browser-preview-local.localhost', SHEET_GRID_ID = 14;
const workbook = (values: unknown[][]) => Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
  spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values }] }));

function fakeSheet(options: { mode?: WriteMode; failReads?: number; failWrite?: boolean; failReadback?: boolean; beforeWrite?: (values: unknown[][]) => void;
  afterWrite?: (values: unknown[][]) => void; signedOut?: boolean; noReceipt?: boolean; missingCommand?: string; scalarRequests?: boolean;
  approval?: () => Promise<'allow' | 'deny' | 'closed'>; formulaErrorColumn?: number; failLaunch?: boolean; triageFile?: string;
  edits?: EditStore; session?: HelperSession; missingStatusColumn?: boolean; columns?: number; gridWidth?: number; receiptFile?: string;
  formula?: { row: number; column: number; value: string }; port?: number; initialValues?: unknown[][] } = {}) {
  const values = options.initialValues ?? rows(), writes: { range: string; values: unknown[][] }[][] = [], calls: string[][] = [];
  const columns = options.columns ?? 12;
  let gridWidth = options.gridWidth ?? (options.missingStatusColumn ? STATUS : 12);
  if (options.missingStatusColumn) for (const row of values) row.length = STATUS;
  if (options.formulaErrorColumn === HEADERS.length) {
    values[0] = [...HEADERS, 'Unrelated formula'];
    values[1].push('#N/A');
  }
  let failReads = options.failReads ?? 0, unreachable = false;
  let failLaunch = options.failLaunch ?? false;
  let gridId = SHEET_GRID_ID;
  const baseline = workbook(options.initialValues ?? rows());
  const execute = (args: string[]) => {
    calls.push(args);
    if (args[1] === options.missingCommand) throw new CollectionError('gwscli_failed', 'unknown command');
    const call = parseGwscli(args);
    if (call.help) return Buffer.from(options.scalarRequests ?
      gwscliHelp(call.service, call.command).replace('--requests stringArray', '--requests string') : gwscliHelp(call.service, call.command));
    if (args[1] === 'get_spreadsheet') {
      const meta = !args.includes('--includeGridData');
      const entered = args.includes('--fields=sheets.data.rowData.values.userEnteredValue');
      const rangeWidth = meta ? 1 : args[3].charCodeAt(args[3].length - 3) - 64;
      assert.deepEqual(args, ['sheets', 'get_spreadsheet', `--spreadsheetId=${ID}`,
        `--ranges='Friends'' tab'!A1${meta ? '' : ':' + String.fromCharCode(64 + rangeWidth) + '20'}`,
        ...(meta ? [] : ['--includeGridData']),
        ...(meta ? READ_FIELDS.filter(field => field.startsWith('sheets.properties.')) : READ_FIELDS).map(field => `--fields=${field}`),
        ...(entered ? ['--fields=sheets.data.rowData.values.userEnteredValue'] : [])]);
      if (options.signedOut || unreachable || rangeWidth > gridWidth || !meta && (failReads-- > 0 || (options.failReadback && writes.length)))
        throw new CollectionError('gwscli_failed', 'synthetic transient failure');
      const rowData = values.map((row, rowIndex) => ({ values: row.slice(0, rangeWidth).map((cell, column) =>
        rowIndex === 1 && column === options.formulaErrorColumn
          ? { effectiveValue: { errorValue: { type: 'N_A' } }, formattedValue: '#N/A' }
          : cell === null ? {} : (() => {
            const effectiveValue = typeof cell === 'string' ? { stringValue: cell } :
              typeof cell === 'boolean' ? { boolValue: cell } : { numberValue: cell };
            const formula = options.formula;
            return { effectiveValue, ...(entered ? { userEnteredValue: formula?.row === rowIndex && formula.column === column ?
              { formulaValue: formula.value } : effectiveValue } : {}) };
          })()) }));
      return gwscliOutput('sheets', 'get_spreadsheet', { content: { sheets: [{ properties: { title: 'Other tab', sheetId: 0 } },
        { properties: { title: TAB, sheetId: gridId, gridProperties: { columnCount: gridWidth, rowCount: 20 } },
          ...(meta ? {} : { data: [{ rowData }] }) }] } });
    }
    throw new Error('unexpected read command');
  };
  const write = async (args: string[]) => {
    calls.push(args);
    parseGwscli(args);
    assert.deepEqual(args.slice(0, 3), ['sheets', 'update_spreadsheet', `--spreadsheetId=${ID}`]);
    if (failLaunch) throw new CollectionError('gwscli_not_launched', 'synthetic launch failure');
    let append = 0;
    const updates = args.slice(3).flatMap(arg => {
      assert.ok(arg.startsWith('--requests='));
      const operation = JSON.parse(arg.slice('--requests='.length));
      if (operation.appendDimension) {
        assert.equal(append, 0);
        assert.deepEqual(operation.appendDimension, { sheetId: SHEET_GRID_ID, dimension: 'COLUMNS', length: 1 });
        append = operation.appendDimension.length;
        return [];
      }
      if (operation.setDataValidation) return [];
      const { updateCells: { start: { sheetId, columnIndex: column, rowIndex: row }, rows: data, fields } } =
        operation;
      assert.equal(sheetId, SHEET_GRID_ID);
      assert.equal(fields, 'userEnteredValue');
      assert.ok(column < gridWidth + append);
      const entered = data[0].values[0].userEnteredValue;
      const value: unknown = entered?.stringValue ?? entered?.boolValue ?? entered?.numberValue ?? null;
      return [{ column, row, value }];
    });
    writes.push(updates.map(({ column, row, value }) => ({
      range: `'Friends'' tab'!${String.fromCharCode(65 + column)}${row + 1}`, values: [[value]] })));
    options.beforeWrite?.(values);
    const choice = await options.approval?.();
    if (options.failWrite || choice === 'closed' || choice === 'deny') throw new CollectionError('gwscli_failed', 'synthetic write failure');
    gridWidth += append;
    for (const { column, row, value } of updates) {
      while (values[row].length <= column) values[row].push(null);
      values[row][column] = value;
      while (values[row].at(-1) === null) values[row].pop();
    }
    options.afterWrite?.(values);
  };
  const config: SyncConfig = { sheetBytes: baseline, spreadsheetId: ID, selectedTab: TAB, triageFile: options.triageFile ?? 'triage.html',
    receiptFile: options.receiptFile ?? null,
    range: { qualified: `'Friends'' tab'!A1:${String.fromCharCode(64 + columns)}20`, columns, rows: 20 }, allowedOrigins: [PANEL],
    cli: {} };
  const sleeps: number[] = [], receipts: Record<string, unknown>[] = [];
  const start = () => createTriageSync(config, { execute, write, now: () => NOW, sleep: async ms => { sleeps.push(ms); }, token: 'k'.repeat(43),
    mode: options.mode ?? 'single-writer', port: options.port ?? 0, session: options.session, ...(options.edits ? { edits: options.edits } : {}),
    ...(options.noReceipt ? {} : { receipt: (entry: Record<string, unknown>) => {
      receipts.push(entry); } }) });
  return { helper: start(), start, values, writes, calls, sleeps, receipts, replaceGrid: () => { gridId++; },
    widenGrid: () => { gridWidth++; }, setUnreachable: (value: boolean) => { unreachable = value; },
    setFailLaunch: (value: boolean) => { failLaunch = value; } };
}
const body = (changes: unknown[], extra: Record<string, unknown> = {}) => ({ schemaVersion: 3, dataClass: 'private',
  kind: 'friendship-tag-changes', spreadsheetId: ID, selectedTab: TAB, idColumn: 'Contact ID', sheetInputDigest: 'a'.repeat(64),
  lastEditedAt: null as string | null, changes, ...extra });
const ada = { contactId: 'contact-a', before: [] as string[], after: ['Work'], christianStatus: { before: false, after: true } };

test('guarded backfill checks its tag basis at preflight and after approval', async () => {
  const tags = ['Fixture tag'];
  const backfill = { contactId: 'contact-a', before: tags, after: tags,
    christianStatus: { before: false, after: true, onlyIfBlank: true, expectedTags: tags } };
  const stale = fakeSheet();
  const [skipped] = await stale.helper.sync(body([backfill]));
  assert.equal(skipped.state, 'conflict');
  assert.equal(stale.writes.length, 0);

  const pending: ReturnType<typeof fakeSheet> = fakeSheet({ approval: async () => {
    pending.values[1][TAGS] = '["Other tag"]';
    return 'allow';
  } });
  pending.values[1][TAGS] = JSON.stringify(tags);
  const [changed] = await pending.helper.sync(body([backfill]));
  assert.equal(changed.state, 'conflict');
  assert.equal(changed.requiresReview, true);
  assert.equal(pending.receipts[0].kind, 'triage-sync-write');
  const [recovered] = await pending.helper.sync(body([{ ...backfill, verifyOnly: true }]));
  assert.equal(recovered.state, 'conflict');
  assert.equal(recovered.requiresReview, true);
  assert.equal(pending.writes.length, 1);
});

test('declining a guarded tag addition leaves both drafts retryable', async () => {
  let deny = true;
  const sheet = fakeSheet({ approval: async () => deny ? 'deny' : 'allow' });
  const draft = { ...ada, christianStatus: { ...ada.christianStatus, onlyIfBlank: true, expectedTags: ada.before } };
  const [declined] = await sheet.helper.sync(body([draft]));
  const [verified] = await sheet.helper.sync(body([{ ...draft, verifyOnly: true }]));
  for (const result of [declined, verified])
    assert.deepEqual([result.state, result.notWritten, result.requiresReview], ['not-sent', true, undefined]);
  assert.equal(sheet.writes.length, 1);
  deny = false;
  const [retried] = await sheet.helper.sync(body([draft]));
  assert.equal(retried.state, 'saved', retried.message);
  assert.equal(retried.christianDefaultWritten, true);
});

test('a guarded save never claims an existing Sheet Christian mark as its own', async () => {
  const sheet = fakeSheet();
  sheet.values[1][STATUS] = true;
  const draft = { ...ada, christianStatus: { ...ada.christianStatus, onlyIfBlank: true, expectedTags: ada.before } };
  const [saved] = await sheet.helper.sync(body([draft]));
  const [verified] = await sheet.helper.sync(body([{ ...draft, verifyOnly: true }]));
  for (const result of [saved, verified])
    assert.deepEqual([result.state, result.christianDefaultWritten], ['saved', undefined]);
  assert.deepEqual(sheet.writes, [[{ range: "'Friends'' tab'!I2", values: [['["Work"]']] }]]);

  const interrupted = fakeSheet({ afterWrite: () => { throw new CollectionError('gwscli_failed', 'synthetic lost response'); } });
  const [unconfirmed] = await interrupted.helper.sync(body([draft]));
  assert.deepEqual([unconfirmed.state, unconfirmed.christianDefaultWritten], ['saved', undefined]);
  assert.equal(interrupted.values[1][STATUS], true, 'readback alone cannot establish who wrote the mark');
});

test('undo of a saved suggestion clears the native status and restores only that contact’s tags', async () => {
  const inverse = { contactId: 'contact-a', before: ['Work'], after: [] as string[],
    christianStatus: { before: true, after: false, restoreBlank: true, expectedTags: ['Work'] } };
  const sheet = fakeSheet();
  assert.equal((await sheet.helper.sync(body([ada])))[0].state, 'saved');
  const [saved] = await sheet.helper.sync(body([inverse]));
  assert.equal(saved.state, 'saved', saved.message);
  assert.deepEqual(sheet.writes.at(-1), [{ range: "'Friends'' tab'!I2", values: [['[]']] },
    { range: "'Friends'' tab'!J2", values: [[null]] }]);
  assert.equal(sheet.values[1][STATUS], undefined);
  assert.deepEqual(sheet.values[2], rows()[2]);
  assert.equal((await sheet.helper.sync(body([{ ...inverse, verifyOnly: true }])))[0].state, 'saved');
  assert.equal(sheet.writes.length, 2, 'verifying a restored blank never writes');

  for (const [status, formula, tags] of [[false, undefined, '["Work"]'], ['christian', undefined, '["Work"]'],
    [true, { row: 1, column: STATUS, value: '=TRUE()' }, '["Work"]'], [true, undefined, '["Other"]']] as const) {
    const changed = fakeSheet({ formula });
    changed.values[1][TAGS] = tags;
    changed.values[1][STATUS] = status;
    const [conflict] = await changed.helper.sync(body([inverse]));
    assert.equal(conflict.state, 'conflict');
    if (formula) assert.deepEqual(conflict.current,
      { tags: ['Work'], christianStatus: true, christianStatusNative: false });
    assert.equal(changed.writes.length, 0, 'intervening changes leave both fields alone');
  }
});

test('a readable tag and faith save preserves the prior unknown status for Undo', async () => {
  const legacy = rows();
  legacy[1][STATUS] = 'not_sure';
  const values = readableContactRows(legacy, new Map()), tags = values[0].indexOf('friendship_tags'),
    status = values[0].indexOf('christian_status'), unknown = values[0].indexOf(LEGACY_FAITH_COLUMN);
  const width = values[0].length + 2;
  const { helper, writes } = fakeSheet({ initialValues: values, columns: width, gridWidth: width });
  const [guarded] = await helper.sync(body([{ ...ada,
    christianStatus: { ...ada.christianStatus, onlyIfBlank: true, expectedTags: ada.before } }]));
  assert.equal(guarded.state, 'conflict');
  assert.equal(writes.length, 0);
  const [saved] = await helper.sync(body([{ ...ada, after: ['Book, Club'] }]));
  assert.equal(saved.state, 'saved', saved.message);
  assert.deepEqual([values[1][tags], values[1][status], values[1][unknown]], ['Book\\, Club', true, 'not_sure']);
  const [restored] = await helper.sync(body([{ contactId: 'contact-a', before: ['Book, Club'], after: [],
    christianStatus: { before: true, after: false, restoreBlank: true, expectedTags: ['Book, Club'] } }]));
  assert.equal(restored.state, 'conflict'); // A guarded inverse is only for a previously blank status.
  assert.equal(writes.length, 1);
});

test('adding a status column to a readable tab installs its checkbox rule in the same write', async t => {
  const legacy = rows().map(row => row.slice(0, STATUS));
  const values = readableContactRows(legacy, new Map()), index = values[0].length;
  const { helper, calls } = fakeSheet({ initialValues: values, columns: index + 2, gridWidth: index + 2 });
  const port = await helper.listen();
  t.after(() => helper.close());
  const post = async (approval?: string) => JSON.parse((await request(port, { method: 'POST', path: '/v1/changes',
    body: JSON.stringify(body([ada])), headers: { 'content-type': 'application/json',
      ...(approval ? { [TRIAGE_SYNC_COLUMN_APPROVAL_HEADER]: approval } : {}) } })).body).results[0];
  const offer = await post();
  assert.ok(offer.columnApproval);
  const result = await post(offer.columnApproval);
  assert.equal(result.state, 'saved', result.message);
  const batches = calls.filter(args => args[1] === 'update_spreadsheet' && args[2]?.startsWith('--spreadsheetId='));
  assert.equal(batches.length, 1);
  assert.ok(batches[0].includes(`--requests=${JSON.stringify({ setDataValidation: {
    range: { sheetId: SHEET_GRID_ID, startRowIndex: 1, endRowIndex: 20, startColumnIndex: index, endColumnIndex: index + 1 },
    rule: { condition: { type: 'BOOLEAN' }, strict: true, showCustomUi: true }
  } })}`));
  assert.deepEqual(values.map(row => row[index]), ['christian_status', true, undefined]);
});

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

test('the first approved Christian mark adds the missing column and writes the mark in the same batch', async t => {
  const sheet = fakeSheet({ missingStatusColumn: true });
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const post = (approval?: string) => request(port, { method: 'POST', path: '/v1/changes', body: JSON.stringify(body([ada])),
    headers: { 'content-type': 'application/json', ...(approval ? { [TRIAGE_SYNC_COLUMN_APPROVAL_HEADER]: approval } : {}) } });
  const [offer] = JSON.parse((await post()).body).results;
  assert.equal(offer.state, 'not-sent');
  assert.match(offer.columnApproval, /^[\w-]{43}$/);
  assert.deepEqual([sheet.writes, sheet.receipts], [[], []]);
  const [result] = JSON.parse((await post(offer.columnApproval)).body).results;
  assert.equal(result.state, 'saved', result.message);
  assert.deepEqual(sheet.values.map(row => row[STATUS]), ['christian_status', true, undefined]);
  assert.equal(sheet.receipts[0].addedStatusColumn, "'Friends'' tab'!J1");
  assert.equal(sheet.calls.flat().filter(arg => arg.includes('"appendDimension"')).length, 1);
  const [second] = await sheet.helper.sync(body([{ ...ada, contactId: 'contact-b', before: ['Choir'], after: ['Choir'] }]));
  assert.equal(second.state, 'saved', second.message);
  assert.equal(second.columnApproval, undefined);
});

test('changed drafts or Sheet columns invalidate approval; a full range never offers it', async t => {
  const sheet = fakeSheet({ missingStatusColumn: true });
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const post = async (changes: unknown[], approval?: string) => {
    const response = await request(port, { method: 'POST', path: '/v1/changes', body: JSON.stringify(body(changes)),
      headers: { 'content-type': 'application/json', ...(approval ? { [TRIAGE_SYNC_COLUMN_APPROVAL_HEADER]: approval } : {}) } });
    assert.equal(response.status, 200);
    return JSON.parse(response.body).results[0];
  };
  const offer = await post([ada]);
  const changedDraft = await post([{ ...ada, after: ['Garden'] }], offer.columnApproval);
  assert.ok(changedDraft.columnApproval);
  assert.notEqual(changedDraft.columnApproval, offer.columnApproval);
  sheet.widenGrid();
  sheet.values[0][STATUS] = 'New header';
  sheet.values[1][STATUS] = 'Do not overwrite';
  const changedGrid = await post([ada], offer.columnApproval);
  assert.ok(changedGrid.columnApproval);
  assert.notEqual(changedGrid.columnApproval, offer.columnApproval);
  assert.deepEqual([sheet.values[0][STATUS], sheet.values[1][STATUS], sheet.values[1][TAGS]],
    ['New header', 'Do not overwrite', '']);
  sheet.values[0][STATUS] = 'christian_status';
  sheet.values[1][STATUS] = '';
  const addedOutside = await post([ada], offer.columnApproval);
  assert.equal(addedOutside.columnApproval, undefined);
  const full = fakeSheet({ columns: STATUS, missingStatusColumn: true });
  const [noRoom] = await full.helper.sync(body([ada]));
  assert.equal(noRoom.columnApproval, undefined);
  for (const result of [changedDraft, changedGrid, addedOutside, noRoom]) {
    assert.deepEqual([result.state, result.notWritten, result.retryOnReconnect], ['not-sent', true, undefined], result.message);
    assert.deepEqual([sheet.writes, sheet.receipts, full.writes, full.receipts], [[], [], [], []]);
  }
});

test('a Sheet value that changed since the draft is reported as a conflict and never written', async () => {
  const sheet = fakeSheet();
  sheet.values[1][TAGS] = '["Gym"]';
  const changes = body([{ contactId: 'contact-a', before: [], after: ['Work'] }], { schemaVersion: 1 });
  const [result] = await sheet.helper.sync(changes);
  assert.equal(result.state, 'conflict');
  assert.deepEqual(result.current, { tags: ['Gym'], christianStatus: false, christianStatusNative: false, christianStatusBlank: true });
  sheet.values[1][STATUS] = false;
  assert.deepEqual((await sheet.helper.sync(changes))[0].current, { tags: ['Gym'], christianStatus: false, christianStatusNative: true });
  sheet.values[0][STATUS] = 'Other';
  assert.deepEqual((await sheet.helper.sync(changes))[0].current, { tags: ['Gym'] });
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

test('mixed-batch receipts use the confirming read for each contact', async () => {
  const sheet = fakeSheet({ beforeWrite: values => { values[2][STATUS] = false; } });
  const [verified, written] = await sheet.helper.sync(body([
    { contactId: 'contact-b', before: [], after: [], christianStatus: { before: false, after: true }, verifyOnly: true },
    ada
  ]));
  assert.equal(sheet.values[2][STATUS], false);
  assert.deepEqual([verified.state, verified.observedAt, written.state, written.observedAt],
    ['saved', Date.parse(NOW), 'saved', Date.parse(NOW) + 1]);
});

test('a field skipped during preflight still needs to match at post-write read-back', async () => {
  const sheet = fakeSheet({ beforeWrite: values => { values[2][STATUS] = false; } });
  const [result] = await sheet.helper.sync(body([
    { contactId: 'contact-b', before: ['Choir'], after: ['Work'], christianStatus: { before: false, after: true } }
  ]));
  assert.deepEqual(sheet.writes, [[{ range: "'Friends'' tab'!I3", values: [['["Work"]']] }]]);
  assert.equal(result.state, 'conflict');
  assert.deepEqual(result.current, { tags: ['Work'], christianStatus: false, christianStatusNative: true });
});

test('verification-only waits behind an earlier write and respects the latest read without writing', async () => {
  const sheet = fakeSheet();
  const reading = { ...ada, verifyOnly: true };
  const [written, verified] = await Promise.all([sheet.helper.sync(body([ada])), sheet.helper.sync(body([reading]))]);
  assert.deepEqual([written[0].state, verified[0].state, sheet.writes.length], ['saved', 'saved', 1]);
  sheet.values[1][TAGS] = '["Other"]';
  const [conflict] = await sheet.helper.sync(body([reading]));
  assert.deepEqual([conflict.state, conflict.current], ['conflict',
    { tags: ['Other'], christianStatus: true, christianStatusNative: true }]);
  sheet.values[0][TAGS] = 'Other tags';
  const [missingTags] = await sheet.helper.sync(body([reading]));
  assert.deepEqual([missingTags.state, missingTags.current], ['conflict',
    { christianStatus: true, christianStatusNative: true }]);
  sheet.values[0][TAGS] = HEADERS[TAGS];
  sheet.values[1][STATUS] = '';
  const [partlyKnown] = await sheet.helper.sync(body([reading]));
  assert.deepEqual([partlyKnown.state, partlyKnown.current],
    ['conflict', { tags: ['Other'], christianStatus: false, christianStatusNative: false, christianStatusBlank: true }]);
  sheet.values[1][TAGS] = '["Work"]';
  sheet.values[1][STATUS] = 'christian';
  const [inconclusive] = await sheet.helper.sync(body([reading]));
  assert.deepEqual([inconclusive.state, inconclusive.current, sheet.writes.length], ['conflict', { tags: ['Work'] }, 1]);
  sheet.values[1][STATUS] = '';
  const [blank] = await sheet.helper.sync(body([{ ...reading, before: [], after: [] }]));
  assert.deepEqual([blank.state, blank.current, sheet.writes.length],
    ['conflict', { christianStatus: false, christianStatusNative: false, christianStatusBlank: true }, 1]);
  sheet.values[0][STATUS] = 'Other';
  const [missing] = await sheet.helper.sync(body([{ ...reading, before: [], after: [] }]));
  assert.deepEqual([missing.state, missing.current, sheet.writes.length], ['conflict', {}, 1]);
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

test('rows or columns moved during approval report a possible wrong-target write as Conflict', async () => {
  for (const move of ['row', 'column'] as const) {
    const sheet: ReturnType<typeof fakeSheet> = fakeSheet({ approval: async () => {
      if (move === 'row') [sheet.values[1], sheet.values[2]] = [sheet.values[2], sheet.values[1]];
      else for (let index = 0; index < sheet.values.length; index++) {
        const cells = [...sheet.values[index]], email = HEADERS.indexOf('Email addresses');
        [cells[TAGS], cells[email]] = [cells[email], cells[TAGS]];
        sheet.values[index] = cells;
      }
      return 'allow';
    } });
    const [result] = await sheet.helper.sync(body([ada]));
    assert.equal(result.state, 'conflict');
    assert.equal(result.requiresReview, true);
    assert.match(result.message, /another cell may have been overwritten/i);
    assert.equal(sheet.values[1][TAGS], '["Work"]');
    assert.deepEqual(sheet.receipts[1].results, [{ contactId: 'contact-a', state: 'conflict', current: result.current ?? null }]);
    assert.equal(sheet.writes.length, 1);
  }
});

test('an unreadable readback is an unverified write, not an invitation to retry', async () => {
  const sheet = fakeSheet({ failReadback: true });
  const [result] = await sheet.helper.sync(body([ada]));
  assert.equal(result.state, 'conflict');
  assert.equal(result.requiresReview, true);
  assert.match(result.message, /could not be verified.*may have applied/i);
  assert.equal(sheet.values[1][TAGS], '["Work"]');
  assert.equal(sheet.writes.length, 1);
});

test('without a private receipt nothing is written', async () => {
  const sheet = fakeSheet({ noReceipt: true });
  assert.equal((await sheet.helper.sync(body([ada])))[0].state, 'retry');
  assert.deepEqual(sheet.writes, []);
  assert.throws(() => sheet.helper.check(), (error: unknown) => errorCode(error) === 'invalid_input');
});

test('a failed write leaves an unconfirmed draft for manual retry', async () => {
  const sheet = fakeSheet({ failWrite: true });
  const [result] = await sheet.helper.sync(body([ada]));
  assert.equal(result.state, 'not-sent');
  assert.equal(sheet.writes.length, 1);
  assert.equal(sheet.values[1][TAGS], '');
});

test('one owner approval covers multiple contacts and a declined or closed prompt sends no cells', async () => {
  const ben = { contactId: 'contact-b', before: ['Choir'], after: ['Choir', 'Work'] };
  for (const choice of ['allow', 'deny', 'closed'] as const) {
    let prompts = 0;
    const sheet = fakeSheet({ approval: async () => { prompts++; return choice; } });
    const result = await sheet.helper.sync(body([ada, ben]));
    assert.equal(prompts, 1);
    assert.equal(sheet.writes[0].length, 3);
    assert.deepEqual(result.map(r => r.state), Array(2).fill(choice === 'allow' ? 'saved' : 'not-sent'));
    assert.deepEqual(sheet.calls.map(args => args[1]), ['get_spreadsheet', 'update_spreadsheet', 'get_spreadsheet']);
    if (choice !== 'allow') {
      assert.deepEqual(sheet.values, rows());
      assert.ok(result.every(r => r.notWritten && !r.requiresReview));
    }
  }
});

test('a mixed batch projects each fresh preflight once, even when native write limits split it', async t => {
  const decodesAtWrite: number[][] = [];
  const sheet = fakeSheet({ beforeWrite: () => {
    const inputs = parseMock.mock.calls.map(call => call.arguments[0]);
    decodesAtWrite.push([
      inputs.filter(json => typeof json === 'string' &&
        json.startsWith('{"schemaVersion":1,"dataClass":"private","kind":"google-sheets-contacts"')).length,
      inputs.filter(json => json === '["Choir"]').length,
    ]);
  } });
  const parseMock = t.mock.method(JSON, 'parse');
  const tags = Array.from({ length: 50 }, (_, i) => `${i}:${'x'.repeat(70)}`);
  const changes = Array.from({ length: 12 }, (_, i) => {
    const contactId = `fixture-${i}`;
    sheet.values.push([contactId, 'Fixture', '[]', '[]', '[]', '[]', `[${i + 4}]`, '', '', '']);
    return { contactId, before: [] as string[], after: tags };
  });
  const batch = [...changes, { ...ada, before: ['Stale baseline'] }, { contactId: 'contact-b', before: [], after: ['Choir'] }];
  const cards = await sheet.helper.sync(body(batch));
  const results = cards.slice(0, changes.length), [conflict, alreadySaved] = cards.slice(changes.length);
  assert.deepEqual([conflict.state, conflict.current?.tags, alreadySaved.state], ['conflict', [], 'saved']);
  const queued = changes.filter((_, i) => results[i].state === 'next-batch');
  assert.ok(queued.length > 0 && queued.length < changes.length);
  assert.equal(sheet.writes[0].length, changes.length - queued.length);
  assert.ok(results.filter(r => r.state === 'next-batch').every(r => r.notWritten && !r.requiresReview));
  // Before readback: two workbook decodes, and one unchanged tag-cell decode each for projection, current rows and planning.
  assert.deepEqual(decodesAtWrite, [[2, 3]]);
  const stale = queued[0];
  sheet.values.find(row => row[0] === stale.contactId)[TAGS] = '["Human edit"]';
  parseMock.mock.resetCalls();
  const retried = await sheet.helper.sync(body(queued));
  assert.deepEqual([retried[0].state, retried[0].current?.tags], ['conflict', ['Human edit']]);
  assert.ok(retried.slice(1).every(r => r.state === 'saved'));
  assert.deepEqual(decodesAtWrite, [[2, 3], [2, 3]]);
  assert.equal(sheet.writes.flat().length, changes.length - 1);
});

test('a command that never launched is distinguished from an ambiguous write', async () => {
  const sheet = fakeSheet({ failLaunch: true });
  const [result] = await sheet.helper.sync(body([ada]));
  assert.deepEqual([result.state, result.notWritten, result.retryOnReconnect, sheet.writes.length], ['not-sent', true, true, 0]);
  assert.equal((await sheet.helper.sync(body([ada])))[0].state, 'pending');
  assert.equal(sheet.calls.filter(args => args[1] === 'update_spreadsheet').length, 1, 'this helper will not relaunch a failed writer');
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
  assert.ok(sheet.calls.every(args => args[1] === 'get_spreadsheet'));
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
  assert.equal(blocked.businessBlocked, true);
  assert.match(blocked.message, /marks this contact as a business/i);
  assert.deepEqual(sheet.writes, []);
  const [restored] = await sheet.helper.sync(body([{ ...ada, notBusiness: true }]));
  assert.equal(restored.state, 'saved');
  assert.deepEqual(sheet.writes.flat().map(write => write.range), ["'Friends'' tab'!I2", "'Friends'' tab'!J2"]);
  assert.equal(sheet.values[1][10], true);
});

test('startup checks installed command shapes and refuses a signed-out gwscli', () => {
  fakeSheet().helper.check();
  fakeSheet({ mode: 'report-only' }).helper.check();
  assert.throws(() => fakeSheet({ signedOut: true }).helper.check(), (error: unknown) => errorCode(error) === 'gwscli_not_ready');
  assert.throws(() => fakeSheet({ missingCommand: 'update_spreadsheet' }).helper.check(), /must support sheets update_spreadsheet/);
  assert.throws(() => fakeSheet({ scalarRequests: true }).helper.check(), /missing --requests stringArray/);
});

test('the fake gwscli enforces the recorded CLI grammar', () => {
  for (const [args, message] of [
    [['sheets', 'get_spreadsheet', `--spreadsheetId=${ID}`, '--includeGridData',
      '--fields=sheets(properties(sheetId,title),data(rowData(values(effectiveValue))))'], /Invalid field/],
    [['sheets', 'get_spreadsheet', `--spreadsheetId=${ID}`, '--fields=sheets.properties.sheetId,sheets.properties.title'], /Invalid field/],
    [['sheets', 'batch_update_values', `--spreadsheetId=${ID}`], /unknown command/],
    [['sheets', 'get_spreadsheet', `--spreadsheetId=${ID}`, '--range=A1:B2'], /unknown flag/],
    [['sheets', 'get_spreadsheet', '--ranges=A1:B2'], /required flag "spreadsheetId"/],
    [['sheets', 'update_spreadsheet', `--spreadsheetId=${ID}`, '--requests=[{"updateCells":{}}]'], /one JSON Request object/]] as const) {
    assert.throws(() => parseGwscli([...args]), message);
  }
  assert.deepEqual(parseGwscli(['sheets', 'get_spreadsheet', `--spreadsheetId=${ID}`, '--ranges', 'A1:I2']).flags.get('ranges'), ['A1:I2']);
});

test('every gwscli invocation the helper makes passes the recorded grammar, and startup reaches a listening helper', async t => {
  const sheet = fakeSheet();
  sheet.helper.check();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const status = await request(port, {});
  assert.equal(status.status, 200);
  assert.equal((await sheet.helper.sync(body([ada])))[0].state, 'saved');
  // Metadata probes, startup read, preflight read, write and readback.
  assert.deepEqual(sheet.calls.map(args => [args[1], args.includes('--help')]), [
    ['get_spreadsheet', true], ['update_spreadsheet', true], ['get_spreadsheet', false],
    ['get_spreadsheet', false], ['update_spreadsheet', false], ['get_spreadsheet', false]]);
  for (const args of sheet.calls) parseGwscli(args);
  assert.deepEqual(sheet.calls[2].filter(arg => arg.startsWith('--fields=')), READ_FIELDS.map(field => `--fields=${field}`));
});

test('the selected tab grid ID is checked both before writing and at readback', async () => {
  const replaced = fakeSheet();
  replaced.helper.check();
  replaced.replaceGrid();
  assert.equal((await replaced.helper.sync(body([ada])))[0].state, 'conflict');
  assert.deepEqual(replaced.writes, []);
  const moved = fakeSheet({ approval: async () => { moved.replaceGrid(); return 'allow'; } });
  const result = await moved.helper.sync(body([ada]));
  assert.equal(result[0].state, 'conflict');
  assert.equal(moved.receipts[0].sheetId, SHEET_GRID_ID);
});

test('an unrelated formula error is preserved without treating an erroneous identity or triage cell as writable', async () => {
  const unrelated = fakeSheet({ formulaErrorColumn: HEADERS.length });
  unrelated.helper.check();
  assert.equal((await unrelated.helper.sync(body([ada])))[0].state, 'saved');
  assert.equal(unrelated.values[1][HEADERS.length], '#N/A');
  for (const column of [0, TAGS, STATUS]) {
    const guarded = fakeSheet({ formulaErrorColumn: column });
    assert.equal((await guarded.helper.sync(body([ada])))[0].state, 'retry');
    assert.deepEqual(guarded.writes, []);
  }
});

function request(port: number, options: { method?: string; path?: string; headers?: Record<string, string>; body?: string }) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: options.method ?? 'GET', path: options.path ?? '/v1/status',
      headers: { host: `127.0.0.1:${port}`, origin: 'null', [TRIAGE_SYNC_TOKEN_HEADER]: 'k'.repeat(43), ...options.headers } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

test('the helper listens on loopback only and requires an allowed origin, its host and its per-run key', async t => {
  const sheet = fakeSheet();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  assert.equal((sheet.helper.server.address() as { address: string }).address, '127.0.0.1');
  const status = await request(port, {});
  assert.equal(status.status, 200);
  assert.deepEqual(JSON.parse(status.body), { kind: 'heartbeat-triage-sync', spreadsheetId: ID, selectedTab: TAB, writes: true, syncedAt: null });
  assert.equal(status.headers['access-control-allow-origin'], 'null');
  for (const origin of ['https://example.invalid', `${PANEL}.invalid`, `${PANEL}/`, PANEL.replace('http:', 'https:')]) {
    const rejected = await request(port, { headers: { origin } });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers['access-control-allow-origin'], undefined);
  }
  assert.equal((await request(port, { headers: { host: `localhost:${port}` } })).status, 403);
  assert.equal((await request(port, { headers: { [TRIAGE_SYNC_TOKEN_HEADER]: 'x'.repeat(43) } })).status, 401);
  assert.equal((await request(port, { headers: { [TRIAGE_SYNC_TOKEN_HEADER]: '\xff'.repeat(43) } })).status, 401,
    'a non-ASCII key of the same length is refused without stopping the helper');
  const preflight = await request(port, { method: 'OPTIONS', path: '/v1/changes', headers: { origin: PANEL } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], PANEL);
  assert.equal(preflight.headers['access-control-allow-private-network'], 'true');
  assert.equal((await request(port, { method: 'POST', path: '/v1/changes', body: '{}' })).status, 415);
  const posted = await request(port, { method: 'POST', path: '/v1/changes', headers: { 'content-type': 'application/json', origin: PANEL },
    body: JSON.stringify(body([ada])) });
  assert.equal(posted.status, 200);
  assert.equal(posted.headers['access-control-allow-origin'], PANEL);
  assert.deepEqual(JSON.parse(posted.body).results.map((r: { state: string }) => r.state), ['saved']);
  assert.equal(Date.parse(JSON.parse((await request(port, {})).body).syncedAt),
    JSON.parse(posted.body).results[0].observedAt, 'only a verified Sheet readback advances the sync status');
  const wrong = await request(port, { method: 'POST', path: '/v1/changes', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body([ada], { selectedTab: 'Other' })) });
  assert.deepEqual([wrong.status, JSON.parse(wrong.body)], [400, { error: 'wrong_target' }]);
});

// Exactly the headers given, so a test can omit Origin or the key the way a browser would.
function rawRequest(port: number, method: string, urlPath: string, headers: Record<string, string>) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
    });
    req.on('error', reject);
    req.end();
  });
}

// A synthetic publish folder outside every Git worktree, as the private preview output is.
function publishFolder(t: { after: (cleanup: () => void) => void }) {
  const folder = fs.realpathSync.native(tempFolder(t, 'heartbeat-triage-publish-synthetic-'));
  for (const page of TRIAGE_SYNC_PAGES) fs.writeFileSync(path.join(folder, page), `<!doctype html><title>${page}</title>`);
  fs.mkdirSync(path.join(folder, 'photos'));
  fs.writeFileSync(path.join(folder, 'photos', 'profile-photo-synthetic.png'), 'synthetic-png');
  fs.writeFileSync(path.join(folder, 'photos', 'notes.svg'), 'synthetic-svg');
  fs.writeFileSync(path.join(folder, 'people.json'), '{"synthetic":true}');
  fs.writeFileSync(path.join(path.dirname(folder), 'outside-synthetic.html'), 'outside');
  t.after(() => fs.rmSync(path.join(path.dirname(folder), 'outside-synthetic.html'), { force: true }));
  return folder;
}

test('the helper serves only the allowlisted published pages, read-only, on its own origin', async t => {
  const folder = publishFolder(t);
  const sheet = fakeSheet({ triageFile: path.join(folder, 'triage.html') });
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  for (const page of TRIAGE_SYNC_PAGES) {
    const served = await rawRequest(port, 'GET', `/${page}?from=link`, { 'sec-fetch-site': 'none' });
    assert.equal(served.status, 200, page);
    assert.equal(served.body, `<!doctype html><title>${page}</title>`);
    assert.equal(served.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(served.headers['x-content-type-options'], 'nosniff');
    assert.equal(served.headers['content-security-policy'], "frame-ancestors 'self'");
    assert.equal(served.headers['access-control-allow-origin'], undefined, 'pages are never readable cross-origin');
  }
  const photo = await rawRequest(port, 'GET', '/photos/profile-photo-synthetic.png', { 'sec-fetch-site': 'same-origin' });
  assert.deepEqual([photo.status, photo.headers['content-type'], photo.body], [200, 'image/png', 'synthetic-png']);
  const head = await rawRequest(port, 'HEAD', '/triage.html', { 'sec-fetch-site': 'same-origin' });
  assert.deepEqual([head.status, head.body], [200, '']);
  for (const denied of ['/people.json', '/triage-sync.json', '/../outside-synthetic.html', '/%2e%2e/outside-synthetic.html',
    '/..%2Foutside-synthetic.html', '/.%2Ftriage.html', '/TRIAGE.HTML', '/triage.html/', '//triage.html', '/sub/triage.html',
    '/photos/', '/photos/notes.svg', '/photos/missing.png', '/photos/../triage.html', '/photos/sub/x.png', '/photos/.png',
    '/photos/%2e%2e.png', '/photos/profile-photo-synthetic.PNG']) {
    const response = await rawRequest(port, 'GET', denied, {});
    assert.equal(response.status, 404, denied);
    assert.ok(!response.body.includes('synthetic') && !response.body.includes('outside'), denied);
  }
  assert.equal((await rawRequest(port, 'POST', '/triage.html', {})).status, 403, 'pages are read-only');
  const home = await rawRequest(port, 'GET', '/', {});
  assert.deepEqual([home.status, home.headers.location], [302, '/dashboard.html'], 'the stable link opens the home page');
  assert.equal((await rawRequest(port, 'GET', '/triage.html', { host: `localhost:${port}` })).status, 403);
  for (const site of ['cross-site', 'same-site'])
    assert.equal((await rawRequest(port, 'GET', '/triage.html', { 'sec-fetch-site': site })).status, 403, site);
  fs.rmSync(path.join(folder, 'sources.html'));
  assert.equal((await rawRequest(port, 'GET', '/sources.html', {})).status, 404, 'unpublished pages are absent');
});

test('the helper adds Recent saves and household editing to the pages it serves, allowed by exact hash', async t => {
  const folder = publishFolder(t);
  const snapshot = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', kind: 'google-sheets-contacts',
    spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null as string | null, tabs: [{ title: TAB, values: rows() }] }));
  const page = renderTriagePage({ snapshot: projectPreviewSheet(snapshot, 'synthetic', NOW), observations: null });
  fs.writeFileSync(path.join(folder, 'triage.html'), page);
  assert.ok(!page.includes('app-household') && !page.includes('class="app-saves-open'), 'published files carry no helper-only controls');
  const sheet = fakeSheet({ triageFile: path.join(folder, 'triage.html') });
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const served = (await rawRequest(port, 'GET', '/triage.html', { 'sec-fetch-site': 'none' })).body;
  const policy = (html: string, kind: string) => new RegExp(`; ${kind} ([^;"]+)`).exec(html)?.[1].split(' ') ?? [];
  assert.deepEqual(policy(served, 'script-src').sort(), [...policy(page, 'script-src'), scriptHash(HELPER_UI_SCRIPT)].sort());
  assert.deepEqual(policy(served, 'style-src').sort(), [...policy(page, 'style-src'), scriptHash(HELPER_UI_STYLE)].sort());
  assert.ok(served.includes(`<style>${HELPER_UI_STYLE}</style></head>`) && served.includes(`<script>${HELPER_UI_SCRIPT}</script></body>`));
  assert.equal(served.replace(`<style>${HELPER_UI_STYLE}</style>`, '').replace(`<script>${HELPER_UI_SCRIPT}</script>`, '')
    .replace(` ${scriptHash(HELPER_UI_SCRIPT)}`, '').replace(` ${scriptHash(HELPER_UI_STYLE)}`, ''), page, 'nothing else changes');
  assert.doesNotMatch(HELPER_UI_SCRIPT, /eval\(|XMLHttpRequest|https:|sessionStorage/);
});

test('pages served by the helper call its API same-origin, still with the per-run key; cross-origin rules are unchanged', async t => {
  const sheet = fakeSheet();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const self = `http://127.0.0.1:${port}`, key = { [TRIAGE_SYNC_TOKEN_HEADER]: 'k'.repeat(43) };
  const viaFetch = await rawRequest(port, 'GET', '/v1/status', { 'sec-fetch-site': 'same-origin', ...key });
  assert.equal(viaFetch.status, 200);
  assert.equal(JSON.parse(viaFetch.body).kind, 'heartbeat-triage-sync');
  assert.equal(viaFetch.headers['access-control-allow-origin'], undefined);
  assert.equal((await rawRequest(port, 'GET', '/v1/status', { origin: self, ...key })).status, 200);
  assert.equal((await rawRequest(port, 'GET', '/v1/status', { 'sec-fetch-site': 'same-origin' })).status, 401, 'no key');
  assert.equal((await rawRequest(port, 'GET', '/v1/status', { origin: self })).status, 401, 'no key');
  assert.equal((await rawRequest(port, 'GET', '/v1/status', key)).status, 403, 'a request without any origin evidence stays refused');
  for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { origin: 'https://example.invalid' }, { origin: `http://localhost:${port}` },
    { origin: self, host: `localhost:${port}` }, { 'sec-fetch-site': 'same-origin', host: `localhost:${port}` }])
    assert.equal((await rawRequest(port, 'GET', '/v1/status', { ...headers, ...key })).status, 403, JSON.stringify(headers));
  assert.equal((await rawRequest(port, 'GET', '/v1/status', { origin: PANEL, ...key })).headers['access-control-allow-origin'], PANEL);
});

test('owner edits are stored by the helper for its own pages only, survive a restart and refuse stale or foreign writes', async t => {
  const file = path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl');
  const sheet = fakeSheet({ edits: openEditStore(file) });
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const self = { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' };
  const call = async (method: string, urlPath: string, value?: unknown, headers: Record<string, string> = self) => {
    const response = await request(port, { method, path: urlPath, headers, body: value === undefined ? undefined : JSON.stringify(value) });
    return { status: response.status, body: JSON.parse(response.body) };
  };
  const key = 'heartbeat.friendshipTagDraft.v1';
  assert.deepEqual(await call('GET', EDIT_STORE_PATH), { status: 200, body: { kind: 'heartbeat-edits',
    importVersion: EDIT_STORE_IMPORT_VERSION, revision: 0, entries: {}, imported: [] } });
  assert.deepEqual(await call('POST', EDIT_STORE_PATH, { key, value: '{"a":1}', expected: null }), { status: 200, body: { ok: true, revision: 1 } });
  const stale = await call('POST', EDIT_STORE_PATH, { key, value: '{"a":2}', expected: null });
  assert.deepEqual(stale, { status: 409, body: { ok: false, revision: 1, current: '{"a":1}' } }, 'an edit made elsewhere is never overwritten');
  assert.deepEqual((await call('GET', `${EDIT_STORE_PATH}?since=0`)).body, { kind: 'heartbeat-edits',
    importVersion: EDIT_STORE_IMPORT_VERSION, revision: 1, changes: { [key]: '{"a":1}' } });
  assert.equal((await call('POST', EDIT_STORE_PATH, { key: 'heartbeat.triageSync.v1', value: 'x', expected: null })).status, 400,
    'the helper key stays in each browser');
  assert.equal((await call('POST', EDIT_STORE_PATH, { key: 'other', value: 'x', expected: null })).status, 400);
  const olderImport = await call('POST', EDIT_STORE_IMPORT_PATH, { source: 'old-browser', entries: { 'heartbeat.reachOut.v1': '[]', other: 'x' } });
  assert.equal(olderImport.status, 409, 'older pages must not mistake an incomplete import for success');
  assert.equal((await call('GET', EDIT_STORE_PATH)).body.revision, 1, 'older pages import the entire batch or nothing');
  const imported = await call('POST', EDIT_STORE_IMPORT_PATH, { source: 'file:', entries: { [key]: 'older', 'heartbeat.reachOut.v1': '[]' } });
  assert.deepEqual([imported.status, imported.body.added, imported.body.kept], [200, 1, 1]);
  assert.equal((await call('POST', EDIT_STORE_IMPORT_PATH, { source: 'file:', entries: { 'heartbeat.linkPeople.v1': '{}' } })).body.already, true);
  // Other origins, even ones allowed to sync to the Sheet, and requests without the key never reach the store.
  for (const headers of [{ origin: PANEL }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }])
    assert.equal((await call('GET', EDIT_STORE_PATH, undefined, headers)).status, 403, JSON.stringify(headers));
  assert.equal((await rawRequest(port, 'GET', EDIT_STORE_PATH, { 'sec-fetch-site': 'same-origin' })).status, 401);
  const sameOriginGet = await rawRequest(port, 'GET', EDIT_STORE_PATH, { 'sec-fetch-site': 'same-origin', [TRIAGE_SYNC_TOKEN_HEADER]: 'k'.repeat(43) });
  assert.equal(sameOriginGet.status, 200, 'same-origin GET has no Origin');
  await sheet.helper.close();
  const restarted = openEditStore(file).snapshot();
  assert.deepEqual(restarted.entries, { [key]: '{"a":1}', 'heartbeat.reachOut.v1': '[]' });
  assert.deepEqual(restarted.imported, ['file:']);
  const without = fakeSheet();
  const other = await without.helper.listen();
  t.after(() => without.helper.close());
  assert.equal((await request(other, { path: EDIT_STORE_PATH, headers: { origin: `http://127.0.0.1:${other}` } })).status, 404,
    'a helper without an edit store keeps its pages read-only');
});

test('triage opened from the helper link connects same-origin and imports drafts saved on another page origin', async t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = publishFolder(t);
  const snapshot = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', kind: 'google-sheets-contacts',
    spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null as string | null, tabs: [{ title: TAB, values: rows() }] }));
  fs.writeFileSync(path.join(folder, 'triage.html'),
    renderTriagePage({ snapshot: projectPreviewSheet(snapshot, 'synthetic', NOW), observations: null, linkPeopleCount: 1 }));
  // The browser harness blocks this process, so the helper (report-only, with an offline fake gwscli) runs in a child.
  const script = `const { createTriageSync } = require(${JSON.stringify(path.join(__dirname, 'triage-sync.ts'))});
const helper = createTriageSync({ sheetBytes: Buffer.from(${JSON.stringify(snapshot.toString())}), spreadsheetId: ${JSON.stringify(ID)},
  selectedTab: ${JSON.stringify(TAB)}, triageFile: ${JSON.stringify(path.join(folder, 'triage.html'))}, receiptFile: null,
  range: { qualified: 'A1:L20', columns: 12, rows: 20 }, allowedOrigins: [], cli: {} },
  { mode: 'report-only', token: ${JSON.stringify('k'.repeat(43))}, port: 0, execute: () => { throw new Error('offline fake gwscli'); } });
helper.listen().then(port => process.stdout.write('port ' + port + '\\n'));`;
  const server = spawn(process.execPath, ['--import', 'tsx', '-e', script], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { server.kill(); });
  const port = await new Promise<number>((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk: Buffer) => { out += chunk; const match = /port (\d+)\n/.exec(out); if (match) resolve(Number(match[1])); });
    server.once('exit', code => reject(new Error(`synthetic helper exited ${code}`)));
  });

  const draft = { schemaVersion: 1, dataClass: 'synthetic', kind: 'friendship-tag-changes', spreadsheetId: ID, selectedTab: TAB,
    idColumn: 'Contact ID', sheetInputDigest: 'a'.repeat(64), lastEditedAt: null as string | null, changes: [{ contactId: 'contact-a', before: [] as string[], after: ['Work'] }] };
  // The harness is a synthetic page in the publish folder, so it shares the helper's origin and may frame triage.
  runChecks(path.join(folder, 'sources.html'), `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0;const checks={};
const settle=(win,done,tries=0)=>{const state=win.document.getElementById('tag-sync-banner').dataset.state;
if(['token','read-only','ready','absent','other'].includes(state)||tries>200)done(state);else setTimeout(()=>settle(win,done,tries+1),25);};
frame.onload=()=>{const win=frame.contentWindow,doc=frame.contentDocument,$=id=>doc.getElementById(id);
if(phase===0){win.localStorage.clear();settle(win,state=>{checks.withoutKey=state==='token';
phase=1;frame.src='triage.html?opened=1#heartbeat-sync=${'k'.repeat(43)}';});return;}
if(phase===1){settle(win,state=>{checks.sameOrigin=win.location.origin===location.origin&&state==='read-only';
checks.keyRemovedFromAddress=!win.location.hash.includes('heartbeat-sync');
win.heartbeatLoadFriendshipTagChanges(${JSON.stringify(JSON.stringify(draft))});
checks.imported=$('tag-status').textContent.startsWith('Restored 1 change')&&
(changes=>changes.length===1&&changes[0].contactId==='contact-a'&&changes[0].after.join()==='Work')(win.heartbeatFriendshipTagChanges().changes);
const links=[...doc.querySelectorAll('a[href]')].filter(a=>!a.getAttribute('href').startsWith('#'));
checks.linksStayOnOrigin=links.every(a=>new URL(a.href).origin===location.origin||a.href.startsWith('https://'));
const local=[...new Set(links.filter(a=>new URL(a.href).origin===location.origin).map(a=>a.href.split('#')[0]))];
checks.linkPeopleLinked=local.some(href=>href.endsWith('/link-people.html'));
Promise.all(local.map(href=>fetch(href).then(response=>response.ok))).then(ok=>{checks.linksServed=ok.every(Boolean);
finishBrowserCheck(checks);});});}};
frame.src='triage.html';document.body.append(frame);
`, `http://127.0.0.1:${port}/sources.html`);
});

test('helper-managed Reach out uses the shared save status and restores choices from the helper', async t => {
  if (!findBrowser()) { t.skip('Chromium browser unavailable'); return; }
  const folder = publishFolder(t), editsFile = path.join(folder, 'synthetic-edits.jsonl');
  const edits = openEditStore(editsFile);
  const { helper, values, writes } = fakeSheet({ triageFile: path.join(folder, 'triage.html'), edits,
    session: createHelperSession(SECRETS, () => Date.parse(NOW)) });
  values[1][3] = '[{"label":"Home","value":"ada@example.invalid"}]';
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values }] })), 'private', NOW);
  const owner = 'owner@example.invalid';
  const gmail: GmailSource = { account: owner, accountEvidence: 'owner-confirmed',
    coverage: { start: '2026-10-01T00:00:00Z', end: NOW, completeness: 'partial', basis: 'synthetic' },
    observations: [{ timestamp: '2026-10-01T12:00:00Z', direction: 'sent', from: owner, to: ['ada@example.invalid'], cc: [] }] };
  const { dashboard, reachOut } = renderWorkspace({ snapshot, gmail, observations: null, suggestions: [], timeZone: 'UTC' });
  fs.writeFileSync(path.join(folder, 'dashboard.html'), dashboard);
  fs.writeFileSync(path.join(folder, 'reach-out.html'), reachOut);
  const port = await helper.listen();
  try {
    const origin = `http://127.0.0.1:${port}`;
    await withBrowser(async browser => {
      const home = await openPage(browser, `${origin}/pair?code=${mintPairingCode(SECRETS, Date.parse(NOW))}`, 900, 800);
      let sessionId = home.sessionId;
      const run = async (expression: string) => {
        const reply = await browser.send('Runtime.evaluate', { expression, returnByValue: true }, sessionId);
        assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
        return reply.result.value;
      };
      const readState = `(() => {
        const panel = document.querySelector('.reach-out-panel');
        return {
          save: document.getElementById('workspace-save-label').textContent,
          exportControl: !!panel.querySelector('#reach-out-save, #reach-out-save-status'),
          browserSaveCopy: /Saved in this browser|Save reach-outs/.test(
            panel.textContent + document.querySelector('.about-data')?.textContent),
          adaSuggested: !!panel.querySelector('[data-reach-out-done][aria-label="Mark reached out to Ada Fixture"]')
        };
      })()`;
      const saved = { save: 'All changes saved', exportControl: false, browserSaveCopy: false };
      assert.deepEqual(await run(readState), { ...saved, adaSuggested: true });
      await run(`document.querySelector('[data-reach-out-done][aria-label="Mark reached out to Ada Fixture"]').click()`);
      assert.match(String(await run("document.getElementById('reach-out-status').textContent")), /Marked reached out/);
      assert.deepEqual(await run(readState), { ...saved, adaSuggested: false });
      const reach = Object.entries(edits.snapshot().entries).find(([key]) => key.startsWith('heartbeat.reachOut.v1:'));
      assert.ok(reach, 'the helper stored the choice without a download');
      assert.equal(JSON.parse(reach[1]).kind, 'reached-out');
      // Stop Home's poller, then clear the choice before the new page starts its edit client.
      await browser.send('Target.closeTarget', { targetId: home.targetId });
      const reachKey = JSON.stringify(reach[0]);
      ({ sessionId } = await openPage(browser, `${origin}/reach-out.html`, 900, 800, { init: `
        if (location.pathname === '/reach-out.html') {
          const hadChoice = localStorage.getItem(${reachKey}) !== null;
          localStorage.removeItem(${reachKey});
          window.reachOutChoiceWasUncached = hadChoice && localStorage.getItem(${reachKey}) === null;
        }
      ` }));
      assert.equal(await run('window.reachOutChoiceWasUncached'), true);
      assert.deepEqual(await run(readState), { ...saved, adaSuggested: false });
      assert.match(String(await run("document.getElementById('reach-out-decisions').textContent")), /Ada Fixture: You marked reached out/);
      const undo = `document.querySelector('[aria-label="Undo decision for Ada Fixture"]').click()`;
      const write = edits.write;
      edits.write = (key, value, expected) => {
        if (key === reach[0] && value === null) throw new CollectionError('edit_store_failed', 'Synthetic edit store write failure');
        return write(key, value, expected);
      };
      try {
        await run(undo);
        assert.equal(await run('window.heartbeatEditStore.mode()'), 'connected');
        assert.deepEqual(await run(readState), { ...saved, save: 'Saving needs attention', adaSuggested: false });
        assert.equal(edits.snapshot().entries[reach[0]], reach[1], 'the refused Undo kept the saved decision');
      } finally {
        edits.write = write;
      }
      await run(undo);
      assert.deepEqual(await run(readState), { ...saved, adaSuggested: true });
      assert.equal(edits.snapshot().entries[reach[0]], undefined);
      await run(`document.querySelector('[aria-label="Exclude from reach-out: Ada Fixture"]').click()`);
      assert.match(String(await run("document.getElementById('reach-out-status').textContent")), /^Excluded from reach-out suggestions\./);
      assert.deepEqual(await run(readState), { ...saved, adaSuggested: false });
      assert.ok(Object.keys(edits.snapshot().entries).some(key => key.startsWith('heartbeat.decisionOps.v2:')));
      assert.deepEqual(writes, [], 'reach-out choices do not write to the Sheet');
    });
  } finally { await helper.close(); }
});

test('a Sheet merge applies in place without locking pages, and the Review links badge follows saved choices', async t => {
  if (!findBrowser()) { t.skip('Chromium browser unavailable'); return; }
  const folder = publishFolder(t), edits = openEditStore(path.join(folder, 'synthetic-edits.jsonl'));
  const { helper, values } = fakeSheet({ triageFile: path.join(folder, 'triage.html'), edits, receiptFile: path.join(folder, 'receipts.jsonl'), columns: 14, gridWidth: 14,
    session: createHelperSession(SECRETS, () => Date.parse(NOW)), port: Number(new URL(TRIAGE_SYNC_ORIGIN).port) });
  values[1][2] = '[{"givenName":"Ada"}]';
  values[1][4] = '[{"label":"Home","value":"+12025550110"}]';
  values[2][4] = '[{"label":"Mobile","value":"+12025550110"}]';
  values[2][TAGS] = values[2][STATUS] = '';
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values }] })), 'private', NOW);
  const review = { drafts: 'heartbeat.linkPeople.v1:synthetic', tracking: 'heartbeat.tracking.synthetic:', upgrades: {}, fixed: 0,
    rows: [['synthetic-person', '', null, []]] as [string, string, null, string[]][] };
  const pages = renderWorkspace({ snapshot, observations: null, suggestions: [], timeZone: 'UTC', linkPeopleCount: 1, linkPeopleItems: review });
  for (const page of ['dashboard', 'connections', 'people'] as const) fs.writeFileSync(path.join(folder, `${page}.html`), pages[page]);
  fs.writeFileSync(path.join(folder, 'triage.html'), renderTriagePage({ snapshot, observations: null, timeZone: 'UTC' }));
  helper.check();
  // Helper pages enable Sheet actions only at the helper's real address.
  const port = await helper.listen().catch((error: unknown) => errorCode(error) === 'EADDRINUSE' ? null : Promise.reject(error));
  if (port === null) { t.skip('the Sheet helper port is in use'); return; }
  try {
    const origin = `http://127.0.0.1:${port}`;
    await withBrowser(async browser => {
      const home = await openPage(browser, `${origin}/pair?code=${mintPairingCode(SECRETS, Date.parse(NOW))}`, 900, 800);
      await browser.send('Target.closeTarget', { targetId: home.targetId });
      let { sessionId } = await openPage(browser, `${origin}/people.html`, 900, 800);
      const run = async (expression: string) => {
        const reply = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
        assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
        return reply.result.value;
      };
      const waitFor = async (expression: string, label: string) => {
        for (let i = 0; i < 100; i++) { if (await run(expression)) return; await new Promise(done => setTimeout(done, 50)); }
        assert.fail(`Timed out waiting for ${label}: ${JSON.stringify(await run(`({ badge: document.querySelector('[data-nav-count="link-people"]')?.textContent,
          pending: window.heartbeatSheetMergePending ?? null, merged: [...(window.heartbeatSheetMerged?.ids ?? [])],
          dialog: document.querySelector('#app-sheet-merge [role=status]')?.textContent,
          pairs: JSON.parse(document.getElementById('workspace-data').textContent).duplicatePairs?.length ?? 0 })`))}`);
      };
      const badge = `(() => { const node = document.querySelector('[data-nav-count="link-people"]'); return node.hidden ? 0 : Number(node.textContent); })()`;
      const state = `(() => ({
        locked: document.body.hasAttribute('data-sheet-merge-stale') || !!document.querySelector('main [inert], main[inert]'),
        notice: [...document.querySelectorAll('.app-merge-notice')].some(node => !node.hidden),
        refreshCopy: /Sheet has changed|Refresh your Heartbeat/.test(document.body.innerText),
        shown: [...document.querySelectorAll('.contact-select')].filter(node => !node.closest('[hidden]')).map(node => node.dataset.person)
      }))()`;
      await waitFor(`${badge} === 2`, 'the link and duplicate-row count');
      await run(`document.querySelector('.contact-select[data-person="contact-a"]').click()`);
      await waitFor(`!!document.querySelector('.app-selection .app-merge-row button.ui-primary')`, 'the duplicate rows action');
      await run(`document.querySelector('.app-selection .app-merge-row button.ui-primary').click()`);
      await waitFor(`!document.querySelector('#app-sheet-merge .app-merge-review').hidden`, 'the merge review');
      await run(`(() => { const dialog = document.getElementById('app-sheet-merge');
        dialog.querySelector('[name=samePerson]').checked = true; dialog.querySelector('[type=submit]').click(); })()`);
      await waitFor(`/Undo this in Recent saves|You can undo/.test(document.querySelector('#app-sheet-merge [role=status]').textContent)`, 'the saved merge');
      assert.equal(values[2][HEADERS.length], 'contact-a');
      await run(`document.querySelector('#app-sheet-merge [data-close]').click()`);
      await waitFor(`${badge} === 1`, 'the badge after merging');
      assert.deepEqual(await run(state), { locked: false, notice: false, refreshCopy: false, shown: ['contact-a'] });
      assert.equal(await run(`document.activeElement.closest('[inert]') === null && !document.getElementById('app-sheet-merge').open`), true);

      await run(`localStorage.setItem(${JSON.stringify(review.drafts)}, JSON.stringify([{ person: 'synthetic-person', contact: 'synthetic-contact', kind: 'confirmed' }]));
        window.dispatchEvent(new Event('focus'))`);
      await waitFor(`${badge} === 0`, 'the badge after the last link is resolved');
      ({ sessionId } = await openPage(browser, `${origin}/dashboard.html`, 900, 800));
      await waitFor(`!!window.heartbeatSheetMerged?.ids.has('contact-b')`, 'the saved merge on another page');
      assert.equal(await run(badge), 0);
      assert.equal(await run(`!!document.querySelector('[data-review-tile]:not([hidden])')`), false);
      assert.equal(await run(`(() => { const shown = [...document.querySelectorAll('#home-tiles > a')].filter(tile => !tile.hidden).length;
        return document.getElementById('home-attention-empty').hidden === shown > 0; })()`), true, 'Home shows the clear state unless a source needs attention');
      assert.deepEqual(await run(`(() => { const s = ${state}; return [s.locked, s.notice, s.refreshCopy]; })()`), [false, false, false]);
    });
  } finally { await helper.close(); }
});

test('paired Sources shows pauses, resumes saving and offers to add a missing Christian column', async t => {
  if (!findBrowser()) { t.skip('Chromium browser unavailable'); return; }
  const folder = publishFolder(t), triageFile = path.join(folder, 'triage.html');
  const edits = openEditStore(path.join(folder, 'synthetic-edits.jsonl'));
  const { helper, values, writes } = fakeSheet({ triageFile, edits, missingStatusColumn: true,
    session: createHelperSession(SECRETS, () => Date.parse(NOW)) });
  const port = await helper.listen();
  try {
    const origin = `http://127.0.0.1:${port}`;
    const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
      spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values }] })), 'private', NOW);
    fs.writeFileSync(triageFile, renderTriagePage({ snapshot, observations: null }));
    fs.writeFileSync(path.join(folder, 'sources.html'), renderWorkspace({ snapshot, observations: null, suggestions: [] }).sources);
    await withBrowser(async browser => {
      await openPage(browser, `${origin}/pair?code=${mintPairingCode(SECRETS, Date.parse(NOW))}`, 900, 800);
      const page = await openPage(browser, `${origin}/sources.html`, 900, 800);
      const run = async (expression: string) => {
        const reply = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, page.sessionId);
        assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
        return reply.result?.value;
      };
      const pauseKey = JSON.stringify(TRIAGE_SYNC_KEY + '.paused.' + JSON.stringify([ID, TAB]));
      const save = (id: string, base: string[], tags: string[], retry = false) => run(`(async()=>{
        const key=${JSON.stringify('heartbeat.friendshipTagDraft.v1:' + JSON.stringify([ID, TAB, id]))};
        const label=document.getElementById('workspace-save-label');
        const retry=document.getElementById('workspace-save-retry');
        localStorage.setItem(key,JSON.stringify({base:${JSON.stringify(base)},tags:${JSON.stringify(tags)},editedAt:new Date().toISOString()}));
        const pending=label.textContent;
        const end=Date.now()+9000;
        if(${retry}){
          while(retry.hidden&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,25));
          const warning=document.getElementById('workspace-save-warning');
          if(retry.hidden||label.textContent!=='1 change not saved'||warning.hidden||
            !warning.textContent.includes('Changes may already be in the Sheet')||localStorage.getItem(key)===null)
            throw new Error('Sources did not expose the paused draft: '+label.textContent);
          retry.click();
        }
        while(Date.now()<end){
          if(localStorage.getItem(key)===null&&label.textContent==='All changes saved')
            return {pending,savedOn:location.pathname};
          await new Promise(resolve=>setTimeout(resolve,25));
        }
        throw new Error('Sheet did not confirm the change: '+label.textContent);
      })()`);
      assert.equal(await run("document.getElementById('workspace-save-label').textContent"), 'All changes saved');
      await run(`localStorage.setItem(${pauseKey},'unverified')`);
      const confirmed = { pending: '1 change not saved', savedOn: '/sources.html' };
      assert.deepEqual(await save('contact-a', [], ['Work'], true), confirmed);
      await run(`localStorage.setItem(${pauseKey},'reconnect')`);
      assert.deepEqual(await save('contact-b', ['Choir'], ['Garden']), confirmed);
      assert.deepEqual(writes.map(batch => batch.map(cell => cell.values[0][0])), [['["Work"]'], ['["Garden"]']]);
      const faithKey = JSON.stringify('heartbeat.friendshipStatusDraft.v1:' + JSON.stringify([ID, TAB, 'contact-a']));
      assert.equal(await run(`(async()=>{
        localStorage.setItem(${faithKey},JSON.stringify({faith:{before:false,after:true},editedAt:new Date().toISOString()}));
        const control=document.getElementById('workspace-save-approve'),end=Date.now()+9000;
        while(control.hidden&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,25));
        if(control.hidden)throw Error('Missing column approval on Sources');
        return document.getElementById('workspace-save-label').textContent;
      })()`), '1 change not saved');
      assert.equal(values[0][STATUS], undefined, 'merely showing the approval does not write a column');
      assert.equal(await run(`(async()=>{
        document.getElementById('workspace-save-approve').click();
        const end=Date.now()+9000;
        while(localStorage.getItem(${faithKey})!==null&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,25));
        return document.getElementById('workspace-save-label').textContent;
      })()`), 'All changes saved');
      assert.deepEqual([values[0][STATUS], values[1][STATUS]], ['christian_status', true]);
    });
  } finally { await helper.close(); }
});

const SECRETS = { token: 'k'.repeat(43), cookieSecret: 'c'.repeat(43) };
const NAVIGATE = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const cookieOf = (response: { headers: http.IncomingHttpHeaders }) => String(response.headers['set-cookie']?.[0] ?? '').split(';')[0];

test('a read-only hosted copy reports a partial transfer through a real paired browser window', async t => {
  if (!findBrowser()) { t.skip('Chromium browser unavailable'); return; }
  const folder = publishFolder(t), editsFile = path.join(folder, 'move-test-edits.jsonl');
  const { helper, values } = fakeSheet({ triageFile: path.join(folder, 'triage.html'), edits: openEditStore(editsFile),
    session: createHelperSession(SECRETS, () => Date.parse(NOW)) });
  const port = await helper.listen();
  t.after(() => helper.close());
  const origin = `http://127.0.0.1:${port}`;
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values }] })), 'private', NOW);
  const pages = renderWorkspace({ snapshot, observations: null, suggestions: [] });
  // Pairing needs a landing document, not a second running workspace with its own pollers.
  fs.writeFileSync(path.join(folder, 'dashboard.html'), '<!doctype html><title>Paired</title>');
  fs.writeFileSync(path.join(folder, 'sources.html'), pages.sources);
  // Rewrite only the preview fixture's destination and its matching CSP hash so it opens the isolated helper.
  const script = EDIT_STORE_SCRIPT.replace(JSON.stringify(TRIAGE_SYNC_ORIGIN), JSON.stringify(origin));
  const copy = pages.sources.replace(scriptHash(EDIT_STORE_SCRIPT), scriptHash(script)).replace(EDIT_STORE_SCRIPT, () => script);
  const preview = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(copy); });
  await new Promise<void>((resolve, reject) => { preview.once('error', reject); preview.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise<void>((resolve, reject) => preview.close(error => error ? reject(error) : resolve())));
  const previewOrigin = `http://localhost:${(preview.address() as { port: number }).port}`;
  const key = 'heartbeat.reachOut.v1:synthetic-copy', value = '{"example":"snoozed"}', skipped = 'heartbeat.linkPeople.v1:oversized-copy';
  await withBrowser(async browser => {
    await openPage(browser, `${origin}/pair?code=${mintPairingCode(SECRETS, Date.parse(NOW))}`, 900, 800);
    const source = await openPage(browser, `${previewOrigin}/sources.html`, 900, 800, {
      init: `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(value)});
        localStorage.setItem(${JSON.stringify(skipped)},'x'.repeat(${EDIT_STORE_MAX_VALUE_BYTES + 1}));`
    });
    const run = async (sessionId: string | undefined, expression: string) => {
      const reply = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
      return reply.result?.value;
    };
    assert.equal(await run(source.sessionId, 'window.heartbeatEditStore.mode()'), 'read-only');
    const { result: point } = await browser.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      const action = [...document.querySelectorAll('.edit-store-actions button')].find(button=>button.textContent==='Move to Heartbeat');
      if(!action)return null;
      action.scrollIntoView({block:'center'});
      const {x,y,width,height}=action.getBoundingClientRect();
      return {x:x+width/2,y:y+height/2};
    })()` }, source.sessionId);
    const position = point?.value;
    assert.ok(position && typeof position === 'object' && 'x' in position && 'y' in position &&
      typeof position.x === 'number' && typeof position.y === 'number', 'the read-only source offers Move to Heartbeat');
    await browser.send('Page.bringToFront', {}, source.sessionId);
    for (const type of ['mousePressed', 'mouseReleased'])
      await browser.send('Input.dispatchMouseEvent', { type, x: position.x, y: position.y, button: 'left', clickCount: 1 }, source.sessionId);
    let popupId: string | undefined;
    for (let i = 0; i < 100 && !popupId; i++) {
      const { targetInfos } = await browser.send('Target.getTargets');
      popupId = targetInfos?.find(info => info.openerId === source.targetId)?.targetId;
      if (!popupId) await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(popupId, `the Move button opened a separate top-level window: ${await run(source.sessionId,
      'document.querySelector(".edit-store-banner p")?.textContent')}`);
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: popupId, flatten: true });
    const waitFor = (expression: string) => `(async()=>{const end=Date.now()+4000;
      while(Date.now()<end){const answer=(${expression});if(answer)return answer;await new Promise(r=>setTimeout(r,25));}
      return null;})()`;
    // Wait for the real destination navigation before evaluating the import controls in its document.
    for (let i = 0; i < 100; i++) {
      const { frameTree } = await browser.send('Page.getFrameTree', {}, sessionId);
      if (frameTree?.frame.url.startsWith(origin + '/sources.html')) break;
      assert.ok(i < 99, 'the helper page did not open');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const add = "[...document.querySelectorAll('.edit-store-actions button')].find(button=>button.textContent==='Add changes')";
    assert.equal(await run(sessionId, waitFor(`Boolean(${add})`)), true,
      `the helper offers confirmation: ${await run(sessionId, 'document.querySelector(".edit-store-banner p")?.textContent')}`);
    assert.equal(await run(sessionId, `localStorage.getItem(${JSON.stringify(key)})`), null, 'nothing imports before confirmation');
    await run(sessionId, `(${add}).click()`);
    assert.equal(await run(source.sessionId, waitFor(`document.querySelector('.edit-store-banner p')?.textContent?.includes('1 change still to move')`)), true);
    assert.equal(await run(source.sessionId, `localStorage.getItem(${JSON.stringify(skipped)}).length`), EDIT_STORE_MAX_VALUE_BYTES + 1);
    assert.equal(await run(source.sessionId, `document.querySelector('.edit-store-actions button').textContent`), 'Move to Heartbeat');
    assert.equal(await run(sessionId, `document.querySelector('.edit-store-banner p')?.textContent?.includes('1 change remains in the other copy')`), true);
    assert.equal(await run(sessionId, waitFor(`localStorage.getItem(${JSON.stringify(key)})`)), value, 'the helper page loads the imported value');
  });
  assert.deepEqual(openEditStore(editsFile).snapshot().entries, { [key]: value });
});

test('one pairing link signs this browser in with an HttpOnly same-site cookie; no key in the address', async t => {
  const folder = publishFolder(t);
  let clock = Date.parse(NOW);
  const sheet = fakeSheet({ triageFile: path.join(folder, 'triage.html'), session: createHelperSession(SECRETS, () => clock),
    edits: openEditStore(path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl')) });
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const unpaired = await rawRequest(port, 'GET', '/dashboard.html', { 'sec-fetch-site': 'none', ...NAVIGATE });
  assert.equal(unpaired.status, 401);
  assert.match(unpaired.body, /Connect Heartbeat/);
  assert.ok(!unpaired.body.includes(SECRETS.token) && !unpaired.body.includes('synthetic'), 'the pairing page names no secret or page');
  assert.equal((await rawRequest(port, 'GET', '/photos/profile-photo-synthetic.png', { 'sec-fetch-site': 'same-origin' })).status, 401);

  const code = mintPairingCode(SECRETS, clock);
  const paired = await rawRequest(port, 'GET', `/pair?code=${code}`, { 'sec-fetch-site': 'cross-site', ...NAVIGATE });
  assert.deepEqual([paired.status, paired.headers.location], [303, '/dashboard.html']);
  assert.match(String(paired.headers['set-cookie']), /^heartbeat_helper=[\w-]+\.[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
  assert.equal((await rawRequest(port, 'GET', `/pair?code=${code}`, NAVIGATE)).status, 403, 'a pairing link works once');
  clock += 16 * 60 * 1000;
  assert.equal((await rawRequest(port, 'GET', `/pair?code=${mintPairingCode(SECRETS, clock - 16 * 60 * 1000)}`, NAVIGATE)).status, 403,
    'an old pairing link has expired');
  assert.equal((await rawRequest(port, 'GET', `/pair?code=${mintPairingCode({ ...SECRETS, cookieSecret: 'd'.repeat(43) }, clock)}`,
    NAVIGATE)).status, 403, 'a link minted with another secret is refused');

  const cookie = { cookie: cookieOf(paired) };
  // Top-level navigation from anywhere (an app panel, a bookmark, another tab) opens the page; it can't read it cross-site.
  for (const site of ['none', 'cross-site', 'same-site', 'same-origin']) {
    const page = await rawRequest(port, 'GET', '/triage.html', { 'sec-fetch-site': site, ...NAVIGATE, ...cookie });
    assert.equal(page.status, 200, site);
  }
  for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'iframe' }, { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' }])
    assert.equal((await rawRequest(port, 'GET', '/triage.html', { ...headers, ...cookie })).status, 403, JSON.stringify(headers));
  assert.equal((await rawRequest(port, 'GET', '/triage.html', { 'sec-fetch-site': 'none', ...NAVIGATE,
    cookie: 'heartbeat_helper=' + 'a'.repeat(24) + '.' + 'b'.repeat(43) })).status, 401, 'a forged cookie is refused');

  // The paired page calls the API same-origin with only its cookie; cross-site calls stay refused even with it.
  const self = `http://127.0.0.1:${port}`;
  assert.equal((await rawRequest(port, 'GET', '/v1/status', { 'sec-fetch-site': 'same-origin', ...cookie })).status, 200);
  assert.equal((await rawRequest(port, 'GET', '/v1/saves', { origin: self, ...cookie })).status, 200);
  // The shared edit store sends an empty key header when the browser only has its cookie.
  const edits = await rawRequest(port, 'GET', EDIT_STORE_PATH, { 'sec-fetch-site': 'same-origin', [TRIAGE_SYNC_TOKEN_HEADER]: '', ...cookie });
  assert.equal(edits.status, 200);
  assert.equal(JSON.parse(edits.body).kind, 'heartbeat-edits');
  assert.equal((await rawRequest(port, 'GET', '/v1/status', { 'sec-fetch-site': 'same-origin' })).status, 401, 'no cookie, no key');
  for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { origin: 'https://example.invalid' }, { origin: PANEL }, {}])
    assert.ok([401, 403].includes((await rawRequest(port, 'GET', '/v1/status', { ...headers, ...cookie })).status), JSON.stringify(headers));
  assert.equal((await rawRequest(port, 'GET', '/v1/status', { origin: PANEL, ...cookie })).status, 401,
    'other allowed origins still need the key');
  assert.equal((await rawRequest(port, 'GET', '/v1/status', { origin: PANEL, [TRIAGE_SYNC_TOKEN_HEADER]: SECRETS.token })).status, 200);
});

test('Sheet writes never wait on a terminal prompt and report an approval refusal in plain words', async t => {
  const dir = tempFolder(t, 'heartbeat-gwscli-fake-');
  const script = (name: string, body: string) => { const file = path.join(dir, name); fs.writeFileSync(file, body); return file; };
  // gwscli gets no input: a CLI that waited for an answer would see its input close at once instead of hanging.
  const quiet = script('quiet.js', "process.stdin.on('error',()=>{});process.stdin.resume();process.stdin.on('end',()=>process.exit(0));" +
    "setTimeout(()=>process.exit(9),5000);");
  await writeGwscli(process.execPath, [quiet]);
  const asks = script('asks.js', "process.stderr.write('Approve this tool? [ALLOW_ONCE/ALLOW_TOOL_ALWAYS/DENY]');process.exit(1);");
  await assert.rejects(writeGwscli(process.execPath, [asks]), (error: Error) =>
    errorCode(error) === 'gwscli_not_sent' && /Always allow/.test(error.message));
  const fails = script('fails.js', "process.stderr.write('quota');process.exit(2);");
  await assert.rejects(writeGwscli(process.execPath, [fails]), (error: Error) =>
    errorCode(error) === 'gwscli_not_sent' && !/Always allow/.test(error.message));
});

test('each save is listed for the page, and Undo restores prior cells only while they still hold what it wrote', async t => {
  const sheet = fakeSheet();
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const post = (urlPath: string, value: unknown) => request(port, { method: 'POST', path: urlPath,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  assert.deepEqual(JSON.parse((await post('/v1/changes', body([ada]))).body).results.map((r: { state: string }) => r.state), ['saved']);
  const [save] = JSON.parse((await request(port, { path: '/v1/saves' })).body).saves;
  assert.deepEqual([save.kind, save.summary, save.state, save.undoable], ['tags', 'Tags for Ada Fixture', 'saved', true]);
  assert.ok(!('cells' in save), 'the list never carries cell values');
  assert.deepEqual([sheet.values[1][TAGS], sheet.values[1][STATUS]], ['["Work"]', true]);

  const undone = JSON.parse((await post('/v1/saves/undo', { id: save.id })).body);
  assert.deepEqual([undone.state, sheet.values[1][TAGS], sheet.values[1][STATUS]], ['saved', '', '']);
  assert.deepEqual(undone.restoredTags.contacts, [{ contactId: ada.contactId,
    current: { tags: [], christianStatus: false, christianStatusNative: false, christianStatusBlank: true } }]);
  assert.equal(JSON.parse((await request(port, { path: '/v1/saves' })).body).saves[0].state, 'undone');
  assert.equal(JSON.parse((await post('/v1/saves/undo', { id: save.id })).body).state, 'conflict', 'a save is undone once');

  await post('/v1/changes', body([ada]));
  const [again] = JSON.parse((await request(port, { path: '/v1/saves' })).body).saves;
  sheet.values[1][TAGS] = '["Edited in the Sheet"]';
  const writes = sheet.writes.length;
  const refused = JSON.parse((await post('/v1/saves/undo', { id: again.id })).body);
  assert.deepEqual([refused.state, sheet.writes.length, sheet.values[1][TAGS]], ['conflict', writes, '["Edited in the Sheet"]']);
  assert.equal(refused.restoredTags, undefined);
  assert.match(refused.message, /changed since this save/);
  assert.equal(JSON.parse((await post('/v1/saves/undo', { id: 'missing' })).body).state, 'conflict');
});

test('an Undo whose rows or columns move mid-write reports a possible overwrite with its receipt and is never replayed', async t => {
  const swaps = {
    sort: (values: unknown[][]) => { [values[1], values[2]] = [values[2], values[1]]; },
    column: (values: unknown[][]) => { for (const row of values) [row[TAGS - 1], row[TAGS]] = [row[TAGS], row[TAGS - 1]]; }
  };
  for (const [name, move] of Object.entries(swaps)) {
    let undoing = false;
    const sheet = fakeSheet({ beforeWrite: values => { if (undoing) { undoing = false; move(values); } } });
    const port = await sheet.helper.listen();
    t.after(() => sheet.helper.close());
    const post = (urlPath: string, value: unknown) => request(port, { method: 'POST', path: urlPath,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
    assert.equal(JSON.parse((await post('/v1/changes', body([{ contactId: ada.contactId, before: [], after: ['Work'] }]))).body)
      .results[0].state, 'saved', name);
    const [save] = JSON.parse((await request(port, { path: '/v1/saves' })).body).saves;
    undoing = true;
    const writes = sheet.writes.length;
    const result = JSON.parse((await post('/v1/saves/undo', { id: save.id })).body);
    assert.deepEqual([result.state, result.message, result.restoredTags], ['conflict',
      'Sheet rows or columns changed while undoing; another cell may have been overwritten. Check the helper receipt.', undefined], name);
    assert.ok(sheet.receipts.some(entry => entry.kind === 'helper-cell-readback' && entry.moved === true), name);
    assert.ok(Array.isArray(sheet.receipts.filter(entry => entry.kind === 'helper-cell-write').at(-1)?.cells), name);
    assert.equal(sheet.writes.length, writes + 1, `${name}: the Undo is sent once`);
    assert.equal(JSON.parse((await request(port, { path: '/v1/saves' })).body).saves[0].state, 'undo-failed', name);
    assert.equal(JSON.parse((await post('/v1/saves/undo', { id: save.id })).body).state, 'conflict', `${name}: no automatic replay`);
    assert.equal(sheet.writes.length, writes + 1, name);
  }
});

test('Undo read-back follows rows whose own key the Undo clears on purpose', () => {
  const header = ['Contact ID', 'Name'], key = { column: 0, header: 'Contact ID', value: 'new-id' };
  const cells: SavedCell[] = [{ tab: 'selected', row: 2, column: 0, header: 'Contact ID', prior: null, written: 'new-id', key },
    { tab: 'selected', row: 2, column: 1, header: 'Name', prior: null, written: 'New Fixture', key }];
  const restored = (cell: SavedCell) => cell.prior;
  assert.equal(undoMoved(cells, restored, () => [header, ['contact-a', 'Ada'], []]), false, 'the created row was cleared');
  assert.equal(undoMoved(cells, restored, () => [header, ['new-id', 'New Fixture'], []]), true,
    'a sort moved the created row, so the Undo cleared another row');
  assert.equal(undoMoved(cells, restored, () => [header, ['contact-a', 'Ada'], ['contact-b', '']]), true,
    'another contact now sits in the cleared row');
  assert.equal(undoMoved(cells, restored, () => [['Name', 'Contact ID'], ['contact-a', 'Ada'], []]), true, 'columns moved');
});

test('a tag-only Undo does not confirm formula-derived Christian status as a checkbox', async t => {
  let undoing = false;
  const sheet = fakeSheet({ formula: { row: 1, column: STATUS, value: '=TRUE()' },
    afterWrite: values => { if (undoing) values[2][TAGS] = 'invalid JSON'; } });
  sheet.values[1][STATUS] = true;
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const post = (urlPath: string, value: unknown) => request(port, { method: 'POST', path: urlPath,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  assert.equal(JSON.parse((await post('/v1/changes', body([{ contactId: ada.contactId, before: [], after: ['Work'] }]))).body)
    .results[0].state, 'saved');
  const [save] = JSON.parse((await request(port, { path: '/v1/saves' })).body).saves;
  undoing = true;
  const undone = JSON.parse((await post('/v1/saves/undo', { id: save.id })).body);
  assert.equal(undone.state, 'saved');
  assert.deepEqual(undone.restoredTags.contacts, [{ contactId: ada.contactId,
    current: { tags: [], christianStatus: true, christianStatusNative: false } }]);
});

test('status-only Undo reports the restored status even if the same contact has unreadable tags', async t => {
  const values = rows();
  values[0].push(MERGED_INTO_COLUMN);
  values[1][STATUS] = false;
  const sheet = fakeSheet({ initialValues: values });
  const port = await sheet.helper.listen();
  t.after(() => sheet.helper.close());
  const post = (urlPath: string, value: unknown) => request(port, { method: 'POST', path: urlPath,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  assert.equal(JSON.parse((await post('/v1/changes', body([{ ...ada, after: [] }]))).body).results[0].state, 'saved');
  const [save] = JSON.parse((await request(port, { path: '/v1/saves' })).body).saves;
  sheet.values[1][TAGS] = 'invalid JSON';
  const response = await post('/v1/saves/undo', { id: save.id });
  assert.equal(response.status, 200);
  const result = JSON.parse(response.body);
  assert.deepEqual([result.state, sheet.values[1][TAGS], sheet.values[1][STATUS]], ['saved', 'invalid JSON', false]);
  assert.deepEqual(result.restoredTags.contacts, [{ contactId: ada.contactId,
    current: { christianStatus: false, christianStatusNative: true } }]);
});

function fakeMergeSheet(t: Parameters<typeof tempFolder>[0], options: Parameters<typeof fakeSheet>[0] = {}) {
  const folder = tempFolder(t, 'heartbeat-merge-'), triageFile = path.join(folder, 'triage.html');
  const edits = openEditStore(path.join(folder, 'edits.jsonl'));
  const sheet = fakeSheet({ ...options, edits, triageFile, receiptFile: path.join(folder, 'receipts.jsonl') });
  const publish = () => {
    const snapshot = projectPreviewSheet(workbook(sheet.values), 'private', NOW);
    fs.writeFileSync(triageFile, renderTriagePage({ snapshot, observations: null, timeZone: 'UTC' }));
    return snapshot;
  };
  return { ...sheet, edits, publish, folder };
}

async function mergeFixture(t: Parameters<typeof tempFolder>[0], sheet: ReturnType<typeof fakeMergeSheet>,
  helper = sheet.helper, ids = ['contact-b', 'contact-a']) {
  sheet.publish();
  const port = await helper.listen();
  t.after(() => helper.close());
  const pair = { spreadsheetId: ID, selectedTab: TAB, ids };
  const post = (path: string, value: unknown, origin = `http://127.0.0.1:${port}`) => request(port, { method: 'POST', path,
    headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(value) });
  const review = async () => JSON.parse((await post('/v1/sheet-merges/review', pair)).body);
  const commit = (reviewed: string, choice: Record<string, unknown> = {}) =>
    post('/v1/sheet-merges/commit', { ...pair, reviewed, samePerson: true, ...choice });
  const recent = async () => JSON.parse((await request(port, { path: '/v1/saves' })).body);
  const saves = async () => (await recent()).saves;
  return { pair, post, review, commit, saves, recent };
}

test('Sheet merge keeps the richer row, requires an explicit status choice, and exactly undoes both rows', async t => {
  const sheet = fakeMergeSheet(t, { columns: 14, gridWidth: 14 });
  const [a, b] = sheet.values.slice(1);
  a[2] = '[{"givenName":"Ada"}]';
  a[3] = '[{"label":"Work","value":"a@example.invalid"}]';
  a[4] = '[{"label":"Home","value":"+12025550110"}]';
  a[5] = '[{"city":"Fixture One"}]';
  a[TAGS] = null;
  a[STATUS] = false;
  b[3] = '[{"label":"Home","value":"b@example.invalid"}]';
  b[4] = '[{"label":"Mobile","value":"+1 (202) 555-0110"}]';
  b[5] = '[{"city":"Fixture Two"}]';
  const original = structuredClone(sheet.values.slice(1));
  const snapshot = () => projectPreviewSheet(workbook(sheet.values), 'private', NOW);
  const fingerprint = snapshot().sheet.identityFingerprint;
  const { pair, post, review, commit, saves } = await mergeFixture(t, sheet);
  assert.equal((await post('/v1/sheet-merges/review', pair, PANEL)).status, 403);
  const plan = await review();
  assert.equal(plan.state, 'ready', JSON.stringify(plan));
  assert.deepEqual([plan.names, plan.statuses], [['Ada Fixture', 'Ben Fixture'], [false, true]]);
  assert.equal((await commit(plan.reviewed, { samePerson: false })).status, 400);
  assert.equal(JSON.parse((await commit(plan.reviewed)).body).state, 'conflict');
  assert.equal(sheet.writes.length, 0);
  const saved = JSON.parse((await commit(plan.reviewed, { christianStatus: true })).body);
  assert.deepEqual([saved.state, saved.mergedIds], ['saved', ['contact-b']]);
  const methods: { value: string }[] = JSON.parse(String(a[3])), addresses: { city: string }[] = JSON.parse(String(a[5]));
  assert.deepEqual(methods.map(method => method.value), ['a@example.invalid', 'b@example.invalid']);
  assert.deepEqual(addresses.map(address => address.city), ['Fixture One', 'Fixture Two']);
  assert.deepEqual([a[6], a[TAGS], a[STATUS], b[HEADERS.length]], ['[2,3]', '["Choir"]', true, 'contact-a']);
  assert.deepEqual(b.slice(0, HEADERS.length), original[1]);
  assert.deepEqual(snapshot().sheet.aliases[0].sharedPhoneKeys, ['+12025550110']);
  assert.equal((await sheet.helper.sync(body([{ ...ada, contactId: 'contact-b', before: ['Choir'] }])))[0].state, 'conflict');
  assert.deepEqual(sheet.receipts.slice(0, 2).map(entry => entry.kind), ['helper-cell-write', 'helper-cell-readback']);
  const [entry] = await saves();
  assert.equal(entry.kind, 'merge');
  assert.equal(JSON.parse((await post('/v1/saves/undo', { id: entry.id })).body).state, 'saved');
  assert.deepEqual(sheet.values.slice(1), original);
  assert.equal(snapshot().sheet.identityFingerprint, fingerprint);

  pair.ids.reverse();
  assert.equal(JSON.parse((await commit((await review()).reviewed, { christianStatus: true })).body).state, 'saved');
  const repeated = await saves();
  assert.equal(repeated.length, 1);
  assert.notEqual(repeated[0].id, entry.id);
  assert.equal(JSON.parse((await post('/v1/saves/undo', { id: entry.id })).body).state, 'conflict');
  assert.equal(sheet.writes.length, 3);
});

test('Sheet merge breaks ties by row and refuses moved rows, overwritten formulas and failed read-back', async t => {
  const tied = fakeMergeSheet(t);
  tied.values[2][TAGS] = ''; tied.values[2][STATUS] = '';
  const first = await mergeFixture(t, tied);
  const plan = await first.review();
  assert.deepEqual(plan.names, ['Ada Fixture', 'Ben Fixture']);
  [tied.values[1], tied.values[2]] = [tied.values[2], tied.values[1]];
  assert.equal(JSON.parse((await first.commit(plan.reviewed)).body).state, 'conflict');
  assert.equal(tied.writes.length, 0);

  const formula = fakeMergeSheet(t, { formula: { row: 2, column: 6, value: '="[3]"' } });
  const guarded = await mergeFixture(t, formula);
  const refused = await guarded.post('/v1/sheet-merges/review', guarded.pair);
  assert.equal(refused.status, 400);
  assert.match(JSON.parse(refused.body).message, /formula/);
  assert.equal(formula.writes.length, 0);

  const failed = fakeMergeSheet(t, { afterWrite: values => { values[2][6] = '[3]'; } });
  const readback = await mergeFixture(t, failed);
  const outcome = JSON.parse((await readback.commit((await readback.review()).reviewed)).body);
  assert.equal(outcome.state, 'conflict');
  assert.equal(failed.writes.length, 1);
  assert.deepEqual(await readback.saves(), []);
});

test('Sheet merge expands a narrow grid to preserve mailbox history, or refuses before writing', async t => {
  const gridWidth = HEADERS.length + 1;
  for (const canExpand of [false, true]) {
    const sheet = fakeMergeSheet(t, { gridWidth, columns: gridWidth + Number(canExpand) });
    sheet.values[1][2] = '[{"givenName":"Ada"},{"familyName":"Fixture"}]';
    sheet.values[1][3] = '[{"label":"Home","value":"ada@example.invalid"}]';
    sheet.values[2][3] = '[{"label":"Home","value":"ben@example.invalid"}]';
    const original = structuredClone(sheet.values);
    const { pair, post, commit, saves } = await mergeFixture(t, sheet);
    const response = await post('/v1/sheet-merges/review', pair);
    const plan = JSON.parse(response.body);
    if (!canExpand) {
      assert.equal(response.status, 400);
      assert.match(plan.message, /no room for the merge_added_mailboxes column/);
      assert.deepEqual(sheet.values, original);
      assert.equal(sheet.writes.length, 0);
      assert.deepEqual(sheet.receipts, []);
      assert.deepEqual(await saves(), []);
      continue;
    }
    assert.equal(plan.state, 'ready', response.body);
    assert.equal(JSON.parse((await commit(plan.reviewed)).body).state, 'saved');
    const column = sheet.values[0].indexOf(MERGE_ADDED_MAILBOXES_COLUMN);
    assert.equal(column, gridWidth);
    assert.equal(sheet.values[2][column], '["ben@example.invalid"]');
  }
});

test('Sheet merge does not require a mailbox column for a phone-only row', async t => {
  const sheet = fakeMergeSheet(t);
  sheet.values[1][2] = '[{"givenName":"Ada"}]';
  sheet.values[2][4] = '[{"label":"Mobile","value":"+12025550110"}]';
  sheet.values[2][TAGS] = sheet.values[2][STATUS] = '';
  const { review, commit } = await mergeFixture(t, sheet);
  assert.equal(JSON.parse((await commit((await review()).reviewed)).body).state, 'saved');
  assert.equal(sheet.values[2][HEADERS.length], 'contact-a');
  assert.equal(sheet.values[0].includes(MERGE_ADDED_MAILBOXES_COLUMN), false);
});

test('Sheet merge rechecks saved business choices and preserves a company-only survivor', async t => {
  const changed = fakeMergeSheet(t);
  const first = await mergeFixture(t, changed), review = await first.review();
  const tag = chartTag('', changed.publish().contacts[0].sourceKey);
  assert.equal(changed.edits.write(LEGACY_CHART, JSON.stringify({ hide: [], show: [], combine: [], business: [tag] }), null).ok, true);
  const blocked = await first.commit(review.reviewed);
  assert.equal(blocked.status, 400);
  assert.match(JSON.parse(blocked.body).message, /business and a person/);
  assert.equal(changed.writes.length, 0);

  const companies = fakeMergeSheet(t, { columns: 16, gridWidth: 16 });
  const [headers, a, b] = companies.values;
  headers.push('Organization Name', 'Business');
  a.push('Fixture Shop', '');
  b.push('', true);
  a[1] = '';
  b[1] = 'Fixture Shop';
  a[6] = '[2,4,5,6]';
  const original = structuredClone(companies.values.slice(1));
  const second = await mergeFixture(t, companies), plan = await second.review();
  assert.deepEqual(plan.rows, [2, 3]);
  assert.equal(JSON.parse((await second.commit(plan.reviewed)).body).state, 'saved');
  assert.equal(a[1], 'Fixture Shop');
  assert.deepEqual(companies.publish().contacts.map(contact => [contact.id, contact.business]), [['contact-a', 'label']]);
  const [entry] = await second.saves();
  assert.equal(JSON.parse((await second.post('/v1/saves/undo', { id: entry.id })).body).state, 'saved');
  assert.deepEqual(companies.values.slice(1).map(row => row.slice(0, headers.length)), original);
  assert.deepEqual(companies.publish().contacts.map(contact => contact.business), ['company', 'label']);
});

test('Sheet merge refuses a stale business flag rather than writing it back', async t => {
  const sheet = fakeMergeSheet(t, { columns: 14, gridWidth: 14 });
  const [headers, a, b] = sheet.values;
  headers.push('Business');
  a.push(true);
  b.push(true);
  const fixture = await mergeFixture(t, sheet);
  b[HEADERS.length] = false;
  const response = await fixture.post('/v1/sheet-merges/review', fixture.pair);
  assert.equal(response.status, 400);
  assert.match(JSON.parse(response.body).message, /business status changed.*Refresh/);
  assert.equal(sheet.writes.length, 0);
});

test('Sheet merge refuses a stale automated business classification after the live contact is corrected', async t => {
  const sheet = fakeMergeSheet(t, { columns: 13, gridWidth: 13 });
  const [, a, b] = sheet.values;
  a[1] = b[1] = '';
  a[3] = '[{"label":"Work","value":"orders@fixture.invalid"}]';
  b[3] = '[{"label":"Work","value":"noreply@fixture.invalid"}]';
  const fixture = await mergeFixture(t, sheet), plan = await fixture.review();
  assert.equal(plan.state, 'ready');
  b[1] = 'Ben Fixture';
  b[3] = '[{"label":"Home","value":"ben@fixture.invalid"}]';
  const response = await fixture.commit(plan.reviewed);
  assert.equal(response.status, 400);
  assert.match(JSON.parse(response.body).message, /business status changed.*Refresh/);
  assert.equal(sheet.writes.length, 0);
});

test('Sheet merge and Undo verify the changed cells without pinning independent formulas or columns', async t => {
  const column = HEADERS.length;
  const sheet = fakeMergeSheet(t, { columns: 14, gridWidth: 14,
    formula: { row: 2, column, value: '=LEN(G3)' },
    afterWrite: values => { values[2][column] = String(values[2][6]).length; } });
  sheet.values[0].push('Formula result');
  sheet.values[2].push(3);
  const original = structuredClone(sheet.values.slice(1));
  const fixture = await mergeFixture(t, sheet);
  assert.equal(JSON.parse((await fixture.commit((await fixture.review()).reviewed)).body).state, 'saved');
  assert.equal(sheet.values[2][column], 5);
  sheet.values[0].push('Independent note');
  sheet.values[2].push(null, 'Keep this note');
  const [entry] = await fixture.saves();
  const written = sheet.values[2][6];
  sheet.values[2][6] = '[9]';
  assert.equal(JSON.parse((await fixture.post('/v1/saves/undo', { id: entry.id })).body).state, 'conflict');
  assert.equal(sheet.writes.length, 1);
  sheet.values[2][6] = written;
  assert.equal(JSON.parse((await fixture.post('/v1/saves/undo', { id: entry.id })).body).state, 'saved');
  assert.deepEqual(sheet.values.slice(1).map(row => row.slice(0, column + 1)), original);
  assert.equal(sheet.values[2][column + 2], 'Keep this note');
});

for (const journalFailure of [false, true]) test(
  `Sheet merge Undo cannot replay after rows move mid-write and the helper restarts${journalFailure ? ' with failed finalization' : ''}`, async t => {
  let undoing = false;
  let temporaryLog: string;
  const move = (values: unknown[][]) => {
    [values[1], values[3]] = [values[3], values[1]];
    [values[2], values[4]] = [values[4], values[2]];
  };
  const sheet = fakeMergeSheet(t, { beforeWrite: values => {
    if (undoing) move(values);
  }, afterWrite: () => {
    if (undoing && journalFailure) fs.writeFileSync(temporaryLog, '', { flag: 'wx' });
  } });
  const [, a, b] = rows();
  sheet.values.push(['contact-c', 'Cora Fixture', ...a.slice(2)], ['contact-d', 'Drew Fixture', ...b.slice(2)]);
  const first = await mergeFixture(t, sheet);
  assert.equal(JSON.parse((await first.commit((await first.review()).reviewed)).body).state, 'saved');
  const [save] = await first.saves();
  const log = fs.readdirSync(sheet.folder).find(name => name.startsWith('sheet-merge-undo-'));
  assert.ok(log);
  temporaryLog = path.join(sheet.folder, `${log}.${process.pid}.tmp`);
  if (journalFailure) {
    fs.writeFileSync(temporaryLog, '', { flag: 'wx' });
    const blocked = await first.post('/v1/saves/undo', { id: save.id });
    assert.match(JSON.parse(blocked.body).message, /log.*Nothing was undone/);
    assert.equal(sheet.writes.length, 1);
    assert.equal((await first.saves())[0].undoable, true);
    fs.unlinkSync(temporaryLog);
  }
  const mergedParticipants = structuredClone(sheet.values.slice(1, 3));
  undoing = true;
  const undo = JSON.parse((await first.post('/v1/saves/undo', { id: save.id })).body);
  assert.equal(undo.state, 'conflict');
  assert.match(undo.message, /may have been overwritten.*receipt/);
  assert.ok(sheet.receipts.some(entry => entry.kind === 'helper-cell-readback' && entry.moved === true));
  const [failed] = await first.saves();
  assert.deepEqual([failed.id, failed.state, failed.undoable], [save.id, 'undo-failed', false]);

  await sheet.helper.close();
  if (journalFailure) fs.unlinkSync(temporaryLog);
  move(sheet.values);
  assert.deepEqual(sheet.values.slice(1, 3), mergedParticipants);
  const restarted = await mergeFixture(t, sheet, sheet.start());
  const [persisted] = await restarted.saves();
  assert.deepEqual([persisted.id, persisted.state, persisted.undoable],
    [save.id, journalFailure ? 'undo-pending' : 'undo-failed', false]);
  assert.match(persisted.message, /may have been overwritten.*receipt/);
  assert.equal(JSON.parse((await restarted.post('/v1/saves/undo', { id: save.id })).body).state, 'conflict');
  assert.equal(sheet.writes.length, 2);
});

test('Recent saves keeps the moved Undo receipt warning when reopened', async t => {
  if (!findBrowser()) { t.skip('Chromium browser unavailable'); return; }
  const snapshot = projectPreviewSheet(workbook(rows()), 'private', NOW);
  const page = withHelperUI(renderWorkspace({ snapshot, observations: null, suggestions: [] }).dashboard);
  let html = '', failed = false;
  const server = http.createServer((req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); return; }
    res.setHeader('content-type', 'application/json');
    switch (req.url) {
      case '/v1/status':
        res.end(JSON.stringify({ kind: 'heartbeat-triage-sync', spreadsheetId: ID, selectedTab: TAB })); break;
      case '/v1/saves':
        res.end(JSON.stringify({ saves: [{ id: 'synthetic-merge', kind: 'merge', summary: 'Merged Ada Fixture and Ben Fixture',
          at: NOW, ...(failed ? { state: 'undo-failed', undoable: false, message: UNDO_MOVED_MESSAGE } :
            { state: 'saved', undoable: true }) }] })); break;
      case '/v1/saves/undo':
        req.resume(); failed = true; res.end(JSON.stringify({ state: 'conflict', message: UNDO_MOVED_MESSAGE })); break;
      default: res.writeHead(404); res.end('{}');
    }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const script = HELPER_UI_SCRIPT.replace(JSON.stringify(TRIAGE_SYNC_ORIGIN), JSON.stringify(origin));
  html = page.replace(scriptHash(HELPER_UI_SCRIPT), scriptHash(script)).replace(HELPER_UI_SCRIPT, () => script);
  await withBrowser(async browser => {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      failed = false;
      const { sessionId, targetId } = await openPage(browser, origin + '/', width, height);
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
        awaitPromise: true, returnByValue: true, expression: `(async()=>{
          const $=selector=>document.querySelector(selector);
          const wait=async selector=>{
            const end=Date.now()+4000;
            while(Date.now()<end){const node=$(selector);if(node?.getClientRects().length)return node;
              await new Promise(resolve=>setTimeout(resolve,25));}
            throw Error('Missing '+selector);
          };
          const opener=await wait('.app-saves-open');opener.click();
          (await wait('.app-save button[title=Undo]')).click();
          await wait('.app-save-warning');
          const immediateStatus=$('.app-saves-status').textContent;
          $('#app-saves [data-close]').click();opener.click();
          const warning=await wait('.app-save-warning'),dialog=$('#app-saves');
          return [warning.textContent,immediateStatus,!!$('.app-save button[title=Undo]'),dialog.open,
            dialog.scrollWidth<=dialog.clientWidth,document.activeElement===$('#app-saves [data-close]')];
        })()`
      }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      assert.deepEqual(result.value, [UNDO_MOVED_MESSAGE, '', false, true, true, true]);
      if (process.env.HEARTBEAT_TEST_CAPTURE) {
        const { data } = await browser.send('Page.captureScreenshot', { format: 'png' }, sessionId);
        fs.writeFileSync(path.join(process.env.HEARTBEAT_TEST_CAPTURE, `undo-warning-${width}x${height}.png`), Buffer.from(data!, 'base64'));
      }
      await browser.send('Target.closeTarget', { targetId });
    }
  });
});

test('Sheet merge recovers Undo after an unavailable read-back and helper restart without replaying either write', async t => {
  const sheet = fakeMergeSheet(t, { afterWrite: () => sheet.setUnreachable(true) });
  const original = structuredClone(sheet.values.slice(1));
  const first = await mergeFixture(t, sheet);
  assert.equal(JSON.parse((await first.commit((await first.review()).reviewed)).body).state, 'pending');
  assert.equal(sheet.writes.length, 1);

  await sheet.helper.close();
  sheet.setUnreachable(false);
  const helper = sheet.start(), restarted = await mergeFixture(t, sheet, helper);
  const [save] = await restarted.saves();
  assert.deepEqual([save.kind, save.undoable, sheet.writes.length], ['merge', true, 1]);
  assert.ok(!('cells' in save) && !('merge' in save));
  const undo = await restarted.post('/v1/saves/undo', { id: save.id });
  assert.equal(JSON.parse(undo.body).state, 'pending');
  assert.deepEqual(sheet.values.slice(1), original);

  await helper.close();
  sheet.setUnreachable(false);
  const afterHelper = sheet.start();
  const after = await mergeFixture(t, sheet, afterHelper);
  const [unconfirmed] = await after.saves();
  assert.deepEqual([unconfirmed.id, unconfirmed.state, unconfirmed.undoable], [save.id, 'undo-pending', false]);
  assert.match(unconfirmed.message, /may have been overwritten.*receipt/);
  assert.equal(JSON.parse((await after.post('/v1/saves/undo', { id: save.id })).body).state, 'conflict');
  assert.equal(sheet.writes.length, 2);

  await afterHelper.close();
  const [, a, b] = rows();
  sheet.values.push(['contact-c', 'Cora Fixture', ...a.slice(2)], ['contact-d', 'Drew Fixture', ...b.slice(2)]);
  const anotherHelper = sheet.start();
  const another = await mergeFixture(t, sheet, anotherHelper, ['contact-d', 'contact-c']);
  assert.equal(JSON.parse((await another.commit((await another.review()).reviewed)).body).state, 'pending');
  const partial = await another.recent();
  assert.equal(partial.message, 'Could not check other merges in your Sheet.');
  assert.deepEqual(partial.saves, [unconfirmed]);

  sheet.setUnreachable(false);
  const mergedInto = sheet.values[0].indexOf(MERGED_INTO_COLUMN);
  const contactC = sheet.values.findIndex(row => row[0] === 'contact-c');
  sheet.values[contactC][mergedInto] = true;
  const invalid = await another.recent();
  assert.equal(invalid.message, 'Could not check other merges in your Sheet.');
  assert.deepEqual(invalid.saves, [unconfirmed]);
});

test('Sheet merge Undo remains retryable after restart when the write never launched', async t => {
  const sheet = fakeMergeSheet(t);
  const first = await mergeFixture(t, sheet);
  assert.equal(JSON.parse((await first.commit((await first.review()).reviewed)).body).state, 'saved');
  const [save] = await first.saves();
  sheet.setFailLaunch(true);
  assert.notEqual(JSON.parse((await first.post('/v1/saves/undo', { id: save.id })).body).state, 'saved');
  assert.equal(sheet.writes.length, 1);

  await sheet.helper.close();
  sheet.setFailLaunch(false);
  const restarted = await mergeFixture(t, sheet, sheet.start());
  const [retryable] = await restarted.saves();
  assert.deepEqual([retryable.id, retryable.undoable], [save.id, true]);
  assert.equal(JSON.parse((await restarted.post('/v1/saves/undo', { id: save.id })).body).state, 'saved');
  assert.equal(sheet.writes.length, 2);
});
