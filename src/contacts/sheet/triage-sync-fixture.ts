import assert from 'node:assert/strict';
import { CollectionError } from '../core/lib.ts';
import { parseGwscli, gwscliHelp, gwscliOutput } from '../dev/fake-gwscli.ts';
import type { EditStore } from './edit-store.ts';
import type { HelperSession } from './helper-auth.ts';
import { createTriageSync, READ_FIELDS, type SyncConfig, type WriteMode } from './triage-sync.ts';

// Synthetic contacts only. A fake gwscli serves one in-memory tab, so no test reads or writes a real Sheet.
export const TAB = "Friends' tab", ID = 'synthetic-sync-sheet', NOW = '2026-12-01T12:00:00.000Z';
export const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
  'Source CSV rows', 'Household (review)', 'friendship_tags', 'christian_status'];
export const TAGS = 8, STATUS = 9;
export const rows = (): unknown[][] => [[...HEADERS],
  ['contact-a', 'Ada Fixture', '[]', '[]', '[]', '[]', '[2]', '', '', ''],
  ['contact-b', 'Ben Fixture', '[]', '[]', '[]', '[]', '[3]', '', '["Choir"]', true]];
export const PANEL = 'http://browser-preview-local.localhost', SHEET_GRID_ID = 14;
export const workbook = (values: unknown[][]) => Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
  spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values }] }));

export function fakeSheet(options: { mode?: WriteMode; failReads?: number; failWrite?: boolean; failReadback?: boolean; beforeWrite?: (values: unknown[][]) => void;
  afterWrite?: (values: unknown[][]) => void; signedOut?: boolean; noReceipt?: boolean; missingCommand?: string; scalarRequests?: boolean;
  approval?: () => Promise<'allow' | 'deny' | 'closed'>; formulaErrorColumn?: number; failLaunch?: boolean; triageFile?: string;
  edits?: EditStore; editStoreFile?: string; session?: HelperSession; missingStatusColumn?: boolean; columns?: number; gridWidth?: number; receiptFile?: string;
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
    const checkboxRanges: { startRowIndex: number; endRowIndex: number; startColumnIndex: number }[] = [];
    const updates = args.slice(3).flatMap(arg => {
      assert.ok(arg.startsWith('--requests='));
      const operation = JSON.parse(arg.slice('--requests='.length));
      if (operation.appendDimension) {
        assert.equal(append, 0);
        assert.deepEqual(operation.appendDimension, { sheetId: SHEET_GRID_ID, dimension: 'COLUMNS', length: 1 });
        append = operation.appendDimension.length;
        return [];
      }
      if (operation.setDataValidation) {
        const { range, rule } = operation.setDataValidation;
        assert.equal(range.sheetId, SHEET_GRID_ID);
        assert.equal(rule.condition.type, 'BOOLEAN');
        checkboxRanges.push(range);
        return [];
      }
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
      const target = values[row] ??= [];
      while (target.length <= column) target.push(null);
      target[column] = value;
      while (target.at(-1) === null) target.pop();
    }
    // Like the readable migration simulator, checkbox validation fills empty cells with FALSE.
    for (const { startRowIndex, endRowIndex, startColumnIndex } of checkboxRanges) {
      for (let row = startRowIndex; row < endRowIndex; row++) {
        const target = values[row] ??= [];
        while (target.length < startColumnIndex) target.push(null);
        if (target[startColumnIndex] == null || target[startColumnIndex] === '') target[startColumnIndex] = false;
      }
    }
    options.afterWrite?.(values);
  };
  const config: SyncConfig = { sheetBytes: baseline, spreadsheetId: ID, selectedTab: TAB, triageFile: options.triageFile ?? 'triage.html',
    receiptFile: options.receiptFile ?? null, editStoreFile: options.editStoreFile,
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

export const SECRETS = { token: 'k'.repeat(43), cookieSecret: 'c'.repeat(43) };
