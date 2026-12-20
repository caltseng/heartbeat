import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { findBrowser } from '../../../scripts/fixtures.ts';
import { errorCode, CollectionError, REPO_ROOT, scriptHash } from '../core/lib.ts';
import { createTriageSync, READ_FIELDS, type SyncConfig, type WriteMode } from './triage-sync.ts';
import { PRIVATE_DECISION_PREFIXES, SHEET_DRAFT_PREFIXES, TRIAGE_SYNC_KEY, TRIAGE_SYNC_ORIGIN, TRIAGE_SYNC_TOKEN_HEADER,
  TRIAGE_SYNC_PAGES } from '../model/triage-sync-protocol.ts';
import { parseGwscli, gwscliHelp, gwscliOutput } from '../dev/fake-gwscli.ts';
import { runBrowserChecks, tempFolder } from '../dev/fixtures.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { renderTriagePage, renderWorkspace } from '../preview/contact-dashboard.ts';
import { WORKSPACE_SAVING_SCRIPT } from '../preview/workspace-saving.ts';

// Synthetic contacts only. A fake gwscli serves one in-memory tab, so no test reads or writes a real Sheet.
const TAB = "Friends' tab", ID = 'synthetic-sync-sheet', NOW = '2026-12-01T12:00:00.000Z';
const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
  'Source CSV rows', 'Household (review)', 'friendship_tags', 'christian_status'];
const TAGS = 8, STATUS = 9;
const rows = (): unknown[][] => [[...HEADERS],
  ['contact-a', 'Ada Fixture', '[]', '[]', '[]', '[]', '[2]', '', '', ''],
  ['contact-b', 'Ben Fixture', '[]', '[]', '[]', '[]', '[3]', '', '["Choir"]', true]];
const PANEL = 'http://browser-preview-local.localhost', SHEET_GRID_ID = 14;

function previewAtHelper(html: string, origin: string): string {
  const script = WORKSPACE_SAVING_SCRIPT.replace(JSON.stringify(TRIAGE_SYNC_ORIGIN), JSON.stringify(origin));
  return html.replace(scriptHash(WORKSPACE_SAVING_SCRIPT), scriptHash(script))
    .replace(WORKSPACE_SAVING_SCRIPT, () => script).replace(`href="${TRIAGE_SYNC_ORIGIN}/triage.html"`, `href="${origin}/triage.html"`);
}

function fakeSheet(options: { mode?: WriteMode; failReads?: number; failWrite?: boolean; failReadback?: boolean; beforeWrite?: (values: unknown[][]) => void;
  afterWrite?: (values: unknown[][]) => void; signedOut?: boolean; noReceipt?: boolean; missingCommand?: string; scalarRequests?: boolean;
  approval?: () => Promise<'allow' | 'deny' | 'closed'>; formulaErrorColumn?: number; failLaunch?: boolean; triageFile?: string;
  decisionFile?: string; missingStatusColumn?: boolean; approveStatusColumn?: (tab: string) => Promise<boolean>;
  approveMigration?: (origin: string) => Promise<boolean> } = {}) {
  const values = rows(), writes: { range: string; values: unknown[][] }[][] = [], calls: string[][] = [];
  let gridWidth = options.missingStatusColumn ? STATUS : 12;
  if (options.missingStatusColumn) for (const row of values) row.splice(STATUS);
  if (options.formulaErrorColumn === HEADERS.length) {
    values[0] = [...HEADERS, 'Unrelated formula'];
    values[1].push('#N/A');
  }
  let failReads = options.failReads ?? 0;
  let gridId = SHEET_GRID_ID;
  const baseline = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null as string | null, tabs: [{ title: TAB, values }] }));
  const execute = (args: string[]) => {
    calls.push(args);
    if (args[1] === options.missingCommand) throw new CollectionError('gwscli_failed', 'unknown command');
    const call = parseGwscli(args);
    if (call.help) return Buffer.from(options.scalarRequests ?
      gwscliHelp(call.service, call.command).replace('--requests stringArray', '--requests string') : gwscliHelp(call.service, call.command));
    if (args[1] === 'get_spreadsheet') {
      const includeGrid = args.includes('--includeGridData');
      const properties = { title: TAB, sheetId: gridId, gridProperties: { columnCount: gridWidth, rowCount: 20 } };
      if (options.signedOut || includeGrid && (failReads-- > 0 || options.failReadback && writes.length))
        throw new CollectionError('gwscli_failed', 'synthetic transient failure');
      if (!includeGrid) {
        assert.equal(args[3], "--ranges='Friends'' tab'!A1");
        return gwscliOutput('sheets', 'get_spreadsheet', { content: { sheets: [{ properties }] } });
      }
      const clipped = `--ranges='Friends'' tab'!A1:${String.fromCharCode(64 + gridWidth)}20`;
      if (gridWidth < 12 && args[3] === "--ranges='Friends'' tab'!A1:L20")
        throw new CollectionError('gwscli_failed', 'synthetic range exceeds grid');
      assert.deepEqual(args, ['sheets', 'get_spreadsheet', `--spreadsheetId=${ID}`, clipped, '--includeGridData',
        ...READ_FIELDS.map(field => `--fields=${field}`)]);
      const rowData = values.map((row, rowIndex) => ({ values: row.map((cell, column) =>
        rowIndex === 1 && column === options.formulaErrorColumn
          ? { effectiveValue: { errorValue: { type: 'N_A' } }, formattedValue: '#N/A' }
          : cell === null ? {} : {
        effectiveValue: typeof cell === 'string' ? { stringValue: cell } :
          typeof cell === 'boolean' ? { boolValue: cell } : { numberValue: cell }
      }) }));
      return gwscliOutput('sheets', 'get_spreadsheet', { content: { sheets: [{ properties: { title: 'Other tab', sheetId: 0 } },
        { properties, data: [{ rowData }] }] } });
    }
    throw new Error('unexpected read command');
  };
  const write = async (args: string[]) => {
    calls.push(args);
    parseGwscli(args);
    assert.deepEqual(args.slice(0, 3), ['sheets', 'update_spreadsheet', `--spreadsheetId=${ID}`]);
    if (options.failLaunch) throw new CollectionError('gwscli_not_launched', 'synthetic launch failure');
    let grow = 0;
    const updates = args.slice(3).flatMap((arg, index) => {
      assert.ok(arg.startsWith('--requests='));
      const request = JSON.parse(arg.slice('--requests='.length));
      if (request.appendDimension) {
        assert.equal(index, 0, 'append before writing cells beyond the grid');
        const { sheetId, dimension, length } = request.appendDimension;
        assert.equal(sheetId, SHEET_GRID_ID);
        assert.equal(dimension, 'COLUMNS');
        assert.equal(length, 1);
        grow = length;
        return [];
      }
      const { updateCells: { start: { sheetId, columnIndex: column, rowIndex: row }, rows: data, fields } } =
        request;
      assert.equal(sheetId, SHEET_GRID_ID);
      assert.equal(fields, 'userEnteredValue');
      assert.ok(column < gridWidth + grow);
      const { stringValue, boolValue } = data[0].values[0].userEnteredValue;
      const value: unknown = stringValue ?? boolValue;
      return [{ column, row, value }];
    });
    writes.push(updates.map(({ column, row, value }) => ({
      range: `'Friends'' tab'!${String.fromCharCode(65 + column)}${row + 1}`, values: [[value]] })));
    options.beforeWrite?.(values);
    const choice = await options.approval?.();
    if (options.failWrite || choice === 'closed' || choice === 'deny') throw new CollectionError('gwscli_failed', 'synthetic write failure');
    gridWidth += grow;
    for (const { column, row, value } of updates) {
      while (values[row].length <= column) values[row].push('');
      values[row][column] = value;
    }
    options.afterWrite?.(values);
  };
  const config: SyncConfig = { sheetBytes: baseline, spreadsheetId: ID, selectedTab: TAB, triageFile: options.triageFile ?? 'triage.html', receiptFile: null,
    range: { qualified: "'Friends'' tab'!A1:L20", columns: 12, rows: 20 }, allowedOrigins: [PANEL],
    cli: {}, decisionFile: options.decisionFile };
  const sleeps: number[] = [], receipts: Record<string, unknown>[] = [];
  const helper = createTriageSync(config, { execute, write, now: () => NOW, sleep: async ms => { sleeps.push(ms); }, token: 'k'.repeat(43),
    mode: options.mode ?? 'single-writer', port: 0, approveStatusColumn: options.approveStatusColumn, approveMigration: options.approveMigration,
    ...(options.noReceipt ? {} : { receipt: (entry: Record<string, unknown>) => {
      receipts.push(entry); } }) });
  return { helper, values, writes, calls, sleeps, receipts, replaceGrid: () => { gridId++; } };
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

test('first Christian mark adds the approved column, expanding a full grid only once', async () => {
  let approvals = 0;
  const sheet = fakeSheet({ missingStatusColumn: true, approveStatusColumn: async tab => {
    assert.equal(tab, TAB);
    approvals++;
    return true;
  } });
  const [result] = await sheet.helper.sync(body([ada]));
  assert.equal(result.state, 'saved', result.message);
  assert.deepEqual(sheet.values.map(row => row[STATUS]), ['christian_status', true, undefined]);
  assert.equal(sheet.receipts[0].addedStatusColumn, "'Friends'' tab'!J1");
  assert.equal((await sheet.helper.sync(body([{ ...ada, contactId: 'contact-b', before: ['Choir'], after: ['Choir'] }])))[0].state, 'saved');
  assert.equal(approvals, 1);
  assert.equal(sheet.calls.flat().filter(arg => arg.includes('"appendDimension"')).length, 1);
});

test('declining column setup or changing the Sheet during approval leaves the entire batch unwritten', async () => {
  const denied = fakeSheet({ missingStatusColumn: true, approveStatusColumn: async () => false });
  const changed: ReturnType<typeof fakeSheet> = fakeSheet({ missingStatusColumn: true, approveStatusColumn: async () => {
    changed.values[1][TAGS] = '["New tag"]';
    return true;
  } });
  for (const sheet of [denied, changed]) {
    const [result] = await sheet.helper.sync(body([ada]));
    assert.deepEqual([result.state, result.notWritten, result.retryOnReconnect], ['not-sent', true, undefined]);
    assert.equal(sheet.values[0][STATUS], undefined);
    assert.deepEqual(sheet.writes, []);
    assert.deepEqual(sheet.receipts, []);
  }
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
  sheet.values[1][STATUS] = '';
  const [partlyKnown] = await sheet.helper.sync(body([reading]));
  assert.deepEqual([partlyKnown.state, partlyKnown.current], ['conflict', { tags: ['Other'] }]);
  sheet.values[1][TAGS] = '["Work"]';
  sheet.values[1][STATUS] = 'christian';
  const [inconclusive] = await sheet.helper.sync(body([reading]));
  assert.deepEqual([inconclusive.state, inconclusive.current, sheet.writes.length], ['conflict', { tags: ['Work'] }, 1]);
  sheet.values[1][STATUS] = '';
  const [blank] = await sheet.helper.sync(body([{ ...reading, before: [], after: [] }]));
  assert.deepEqual([blank.state, blank.current, sheet.writes.length],
    ['conflict', { christianStatus: false, christianStatusNative: false }, 1]);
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

test('native write limits defer excess rows without writing or guarding them as committed', async () => {
  const sheet = fakeSheet();
  const tags = Array.from({ length: 50 }, (_, i) => `${i}:${'x'.repeat(70)}`);
  const changes = Array.from({ length: 12 }, (_, i) => {
    const contactId = `fixture-${i}`;
    sheet.values.push([contactId, 'Fixture', '[]', '[]', '[]', '[]', `[${i + 4}]`, '', '', '']);
    return { contactId, before: [] as string[], after: tags };
  });
  const results = await sheet.helper.sync(body(changes));
  const queued = changes.filter((_, i) => results[i].state === 'next-batch');
  assert.ok(queued.length > 0 && queued.length < changes.length);
  assert.equal(sheet.writes[0].length, changes.length - queued.length);
  assert.ok(results.filter(r => r.state === 'next-batch').every(r => r.notWritten && !r.requiresReview));
  assert.ok((await sheet.helper.sync(body(queued))).every(r => r.state === 'saved'));
  assert.equal(sheet.writes.flat().length, changes.length);
});

test('a command that never launched is distinguished from an ambiguous write', async () => {
  const sheet = fakeSheet({ failLaunch: true });
  const [result] = await sheet.helper.sync(body([ada]));
  assert.deepEqual([result.state, result.notWritten, result.retryOnReconnect, sheet.writes.length], ['not-sent', true, true, 0]);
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
  assert.match(blocked.message, /classifies this contact as a business/i);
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
    [['sheets', 'get_values', '--range=A1:B2'], /required flag "spreadsheetId"/],
    [['sheets', 'update_spreadsheet', `--spreadsheetId=${ID}`, '--requests=[{"updateCells":{}}]'], /one JSON Request object/]] as const) {
    assert.throws(() => parseGwscli([...args]), message);
  }
  assert.deepEqual(parseGwscli(['sheets', 'get_values', `--spreadsheetId=${ID}`, '--range', 'A1:I2']).flags.get('range'), ['A1:I2']);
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
function rawRequest(port: number, method: string, urlPath: string, headers: Record<string, string>, body?: string) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
    });
    req.on('error', reject);
    req.end(body);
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
  for (const denied of ['/', '/people.json', '/triage-sync.json', '/../outside-synthetic.html', '/%2e%2e/outside-synthetic.html',
    '/..%2Foutside-synthetic.html', '/.%2Ftriage.html', '/TRIAGE.HTML', '/triage.html/', '//triage.html', '/sub/triage.html',
    '/photos/', '/photos/notes.svg', '/photos/missing.png', '/photos/../triage.html', '/photos/sub/x.png', '/photos/.png',
    '/photos/%2e%2e.png', '/photos/profile-photo-synthetic.PNG']) {
    const response = await rawRequest(port, 'GET', denied, {});
    assert.equal(response.status, 404, denied);
    assert.ok(!response.body.includes('synthetic') && !response.body.includes('outside'), denied);
  }
  assert.equal((await rawRequest(port, 'POST', '/triage.html', {})).status, 403, 'pages are read-only');
  assert.equal((await rawRequest(port, 'GET', '/triage.html', { host: `localhost:${port}` })).status, 403);
  for (const site of ['cross-site', 'same-site'])
    assert.equal((await rawRequest(port, 'GET', '/triage.html', { 'sec-fetch-site': site })).status, 403, site);
  assert.equal((await rawRequest(port, 'GET', '/triage.html', { 'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-user': '?1' })).status, 200);
  fs.rmSync(path.join(folder, 'sources.html'));
  assert.equal((await rawRequest(port, 'GET', '/sources.html', {})).status, 404, 'unpublished pages are absent');
});

test('private workspace choices survive helper restart and refuse cross-origin reads and conflicting writes', async t => {
  const decisionFile = path.join(publishFolder(t), 'synthetic-decisions.json');
  const initial = fakeSheet({ decisionFile }).helper, restarted = fakeSheet({ decisionFile }).helper;
  const port = await initial.listen(), nextPort = await restarted.listen();
  t.after(async () => { await initial.close(); await restarted.close(); });
  const key = { [TRIAGE_SYNC_TOKEN_HEADER]: 'k'.repeat(43) }, local = { 'sec-fetch-site': 'same-origin', ...key };
  const url = '/v1/decisions?' + new URLSearchParams({ sheet: ID, tab: TAB });
  const choices = [['heartbeat.linkPeople.v1', '[]'], ['heartbeat.reachOut.v1:private:fixture', '{"kind":"snoozed"}'],
    ['heartbeat.chartEdits.v1', '[["fixture-business"],[]]']];
  const patch = JSON.stringify(choices.map(([key, value]): { key: string; value: string; before: null } => ({ key, value, before: null })));
  const post = (port: number, body: string) => rawRequest(port, 'POST', url, { ...local, 'content-type': 'application/json' }, body);
  assert.equal((await rawRequest(port, 'GET', url, { origin: PANEL, ...key })).status, 403);
  assert.equal((await rawRequest(port, 'GET', url, { 'sec-fetch-site': 'same-origin' })).status, 401);
  assert.equal((await rawRequest(port, 'GET', url.replace(ID, 'other'), local)).status, 400);
  assert.equal((await post(port, patch)).status, 200);
  const read = await rawRequest(nextPort, 'GET', url, local);
  assert.deepEqual(JSON.parse(read.body).entries, choices);
  assert.deepEqual(JSON.parse((await post(nextPort, patch)).body).accepted, choices.map(([key]) => key));
  const conflict = await post(nextPort, JSON.stringify([{ key: choices[0][0], before: null, value: '[{"kind":"rejected"}]' }]));
  assert.deepEqual(JSON.parse(conflict.body), { entries: choices, accepted: [], conflicts: [choices[0][0]] });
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
checks.imported=$('tag-status').textContent.startsWith('Loaded 1 draft(s)')&&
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

test('a file preview disables edits and moves drafts through the helper without overwriting a destination draft', async t => {
  if (!findBrowser()) { t.skip('Chromium browser unavailable'); return; }
  const folder = publishFolder(t), file = path.join(folder, 'triage.html');
  const preview = path.join(tempFolder(t, 'heartbeat-preview-synthetic-'), 'triage.html');
  const decisionFile = path.join(folder, 'synthetic-decisions.json');
  let approved = false;
  const origins: string[] = [];
  const { helper, writes } = fakeSheet({ triageFile: file, decisionFile, mode: 'report-only',
    approveMigration: async origin => { origins.push(origin); return approved; } });
  const port = await helper.listen();
  try {
    const origin = `http://127.0.0.1:${port}`, url = `${origin}/triage.html`, scope = 'fixture-review';
    const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
      spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values: rows() }] }));
    // Change only the fixture's allowed helper port so tests never open the owner's listener.
    const html = previewAtHelper(renderTriagePage({
      snapshot: projectPreviewSheet(bytes, 'private', NOW), observations: null, linkScope: scope
    }), origin);
    fs.writeFileSync(file, html);
    fs.writeFileSync(preview, html);
    const draftKey = (id: string) => SHEET_DRAFT_PREFIXES[0] + JSON.stringify([ID, TAB, id]);
    const reviewKey = 'heartbeat.friendshipTagReview.v1:' + JSON.stringify([ID, TAB, 'contact-a']);
    const [business, links] = PRIVATE_DECISION_PREFIXES;
    const marked = JSON.stringify({ hide: [], show: [], combine: [], business: ['fixture-mark'] });
    const draft = (tags: string[], base: string[] = []) => JSON.stringify({ base, tags, editedAt: NOW });
    const sourceDraft = draft(['Work']), competing = draft(['Garden'], ['Choir']);
    const savedLink = JSON.stringify([{ person: 'fixture-person', contact: 'fixture-contact', kind: 'rejected' }]);
    await withBrowser(async browser => {
      const destination = await openPage(browser, `${url}#heartbeat-sync=${helper.token}`, 900, 800);
      const source = await openPage(browser, pathToFileURL(preview).href, 900, 800);
      const run = async (sessionId: string, expression: string, userGesture = false) => {
        const reply = await browser.send('Runtime.evaluate', { expression, userGesture, returnByValue: true, awaitPromise: true }, sessionId);
        assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
        return reply.result?.value;
      };
      const from = (expression: string, gesture = false) => run(source.sessionId, expression, gesture);
      const to = (expression: string) => run(destination.sessionId, expression);
      const set = (key: string, value: string) => `localStorage.setItem(${JSON.stringify(key)},${JSON.stringify(value)});`;
      const move = () => from(`document.getElementById('workspace-move').click()`, true);
      const waitFor = (condition: string) => `(async()=>{const end=Date.now()+6500;
        while(Date.now()<end){if(${condition})return true;await new Promise(r=>setTimeout(r,25));}return false;})()`;
      const message = (phrase: string) => `document.getElementById('workspace-transfer-status').textContent.includes(${JSON.stringify(phrase)})`;
      assert.equal(await to(waitFor('window.heartbeatSaving.decisionsReady()')), true);
      assert.equal(await to('document.getElementById("workspace-read-only").hidden'), true);
      await to(set(draftKey('contact-b'), competing));
      await from(set(draftKey('contact-a'), sourceDraft) + set(draftKey('contact-b'), draft(['School'], ['Choir'])) +
        set(reviewKey, 'done:1-2-3-4') + set(business, marked) + set(`${links}:${scope}`, savedLink) + 'window.heartbeatSaving.changed()');
      assert.deepEqual(await from(`[
        document.body.dataset.workspaceReadOnly,
        document.getElementById("workspace-open").href,
        document.getElementById("tag-batch-toggle").disabled,
        document.getElementById("workspace-move").hidden,
        document.getElementById("workspace-save-label").textContent.includes("2 changes not saved")]`),
      ['true', url, true, false, true]);
      await move();
      assert.equal(await from(waitFor(message('not approved'))), true);
      assert.equal(await to(`localStorage.getItem(${JSON.stringify(draftKey('contact-a'))})`), null);
      approved = true;
      await move();
      assert.equal(await from(waitFor(message('1 conflicts kept in the preview'))), true);
      const lookup = [draftKey('contact-a'), draftKey('contact-b'), reviewKey].map(k => `localStorage.getItem(${JSON.stringify(k)})`);
      assert.deepEqual(await to(`[${lookup.join(',')}]`), [sourceDraft, competing, 'done:1-2-3-4']);
      assert.equal(await from(lookup[0]), sourceDraft, 'the original preview keeps a recoverable copy');
      assert.deepEqual(origins, ['null', 'null'], 'opaque origins always need approval');
      assert.deepEqual(writes, [], 'moving does not write to the Sheet in report-only mode');

      // Open the rebuilt page with no copies of its earlier browser state.
      await to('localStorage.clear()');
      await browser.navigate(`${url}?rebuilt=1#heartbeat-sync=${helper.token}`, destination.sessionId);
      assert.equal(await to(waitFor('window.heartbeatSaving.decisionsReady()')), true);
      assert.deepEqual(await to(`[window.heartbeatSaving.decisionValue(${JSON.stringify(business)}),
        window.heartbeatSaving.decisionValue(${JSON.stringify(links)})]`), [JSON.stringify([['fixture-mark'], []]), savedLink]);
    });
  } finally { await helper.close(); }
});

test('a non-Tag page resumes a confirmed non-start and saves later drafts without navigation', async t => {
  if (!findBrowser()) { t.skip('Chromium browser unavailable'); return; }
  const folder = publishFolder(t), triageFile = path.join(folder, 'triage.html');
  const { helper, values, writes } = fakeSheet({ triageFile, decisionFile: path.join(folder, 'synthetic-decisions.json') });
  const port = await helper.listen();
  try {
    const origin = `http://127.0.0.1:${port}`;
    const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
      spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values }] })), 'private', NOW);
    fs.writeFileSync(triageFile, previewAtHelper(renderTriagePage({ snapshot, observations: null }), origin));
    fs.writeFileSync(path.join(folder, 'sources.html'), previewAtHelper(renderWorkspace({ snapshot, observations: null, suggestions: [] }).sources, origin));
    await withBrowser(async browser => {
      const page = await openPage(browser, `${origin}/sources.html#heartbeat-sync=${helper.token}`, 900, 800);
      const run = async (expression: string) => {
        const reply = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, page.sessionId);
        assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
        return reply.result?.value;
      };
      const save = (id: string, base: string[], tags: string[]) => run(`(() => {
        const key=${JSON.stringify(SHEET_DRAFT_PREFIXES[0] + JSON.stringify([ID, TAB, id]))};
        localStorage.setItem(key, JSON.stringify({base:${JSON.stringify(base)},tags:${JSON.stringify(tags)},editedAt:new Date().toISOString()}));
        window.heartbeatSaving.changed();
        return (async()=>{
          const end=Date.now()+9000;
          while(Date.now()<end){
            if(localStorage.getItem(key)===null&&document.getElementById('workspace-save-label').textContent==='Saved to Sheet')return true;
            await new Promise(resolve=>setTimeout(resolve,25));
          }
          return false;
        })();
      })()`);
      await run(`localStorage.setItem(${JSON.stringify(TRIAGE_SYNC_KEY + '.paused.' + JSON.stringify([ID, TAB]))},'reconnect')`);
      assert.equal(await save('contact-a', [], ['Work']), true);
      assert.equal(await save('contact-b', ['Choir'], ['Garden']), true);
      assert.equal(await run('location.pathname'), '/sources.html');
      assert.deepEqual(writes.map(batch => batch.map(cell => cell.values[0][0])), [['["Work"]'], ['["Garden"]']]);
    });
  } finally { await helper.close(); }
});
