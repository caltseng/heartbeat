import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { object, text, requireValue, hash, decodeJSON, readPrivateFile, runCLI, flagPairs, errorCode,
  CollectionError } from '../core/lib.ts';
import { projectPreviewSheet, sheetAliasRevision } from '../model/preview-sheet.ts';
import { LEGACY_FAITH_COLUMN, readableSheet, sheetFaith } from '../model/sheet-readable.ts';
import { LEGACY_CHART } from '../model/decision-keys.ts';
import { withCreatedContacts, withFaithData, withHelperUI, type FaithData } from '../preview/helper-ui.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, HOUSEHOLDS_TAB, MERGED_INTO_COLUMN, MERGE_ADDED_MAILBOXES_COLUMN,
  MERGE_INHERITED_PHONES_COLUMN, MERGE_SHARED_PHONES_COLUMN, isFormattedChristianStatus,
  isLegacyChristianStatus, isMergedRow, parseChristianStatus, parseFriendshipTags } from '../model/sheet-tables.ts';
import { TRIAGE_SYNC_PORT, TRIAGE_SYNC_TOKEN_HEADER, TRIAGE_SYNC_COLUMN_APPROVAL_HEADER, TRIAGE_SYNC_FRAGMENT, TRIAGE_SYNC_MAX_CHANGES, TRIAGE_SYNC_MAX_BODY_BYTES,
  TRIAGE_SYNC_COMMAND, TRIAGE_SYNC_PAGES, EDIT_STORE_PATH, EDIT_STORE_IMPORT_PATH, EDIT_STORE_IMPORT_VERSION, EDIT_STORE_MAX_IMPORT_BYTES,
  EDIT_STORE_MAX_VALUE_BYTES } from '../model/triage-sync-protocol.ts';
import { prepareFriendshipTagPlanner, type planFriendshipTags, friendshipTagReadback, sameTags, columnName } from './friendship-tags.ts';
import { openEditStore, EDIT_STORE_FILE, type EditStore } from './edit-store.ts';
import { createHelperSession, isNavigation, PAIR_PATH, validSecrets, type HelperSession,
  type HelperSecrets } from './helper-auth.ts';
import { createSaveLog, MAX_SAVES, openMergeLog, sameCell, UNDO_MOVED_MESSAGE, UNDO_PENDING_MESSAGE,
  undoMoved, undoPlan, type SaveEntry, type SavedCell, type SavedTab } from './helper-saves.ts';
import { createdRowUnchanged, planCreateContact } from './helper-create-contact.ts';
import { mergeAliasState, mergeCellsMatch, mergeState, planSheetMerge, sheetMergeBusiness, withMergeCells, type EnteredCell, type MergeGrid } from './helper-merges.ts';
import { HOUSEHOLDS_RANGE, householdEdit, householdUndoPreservesMembership, planHousehold, plainHousehold, readHouseholds, sameHousehold,
  type HouseholdTable } from './helper-households.ts';
import { ambiguousContactMethodHeaders, contactMethodAdd, contactMethodReadbackMessage, contactMethodRowHolds, currentMethods,
  planContactMethodAdd, type ContactMethods } from './helper-contact-methods.ts';
import type { Notice } from '../core/gwscli-notice.ts';
import { readGwscli, type GwscliReadLimits } from '../core/gwscli-read.ts';

// Whether the helper may write. `report-only` plans every change against a fresh read and reports it pending; `single-writer`
// also writes the planned cells and reads them back. An edit between the fresh read and the approved write can be
// overwritten, so every write first records the prior cell values in a private receipt.
export type WriteMode = 'report-only' | 'single-writer';
export const WRITE_MODE: WriteMode = 'single-writer';
export const RECEIPT_FILE = 'triage-sync-receipts.jsonl';
export const BUSINESS_CONFLICT_MESSAGE = 'The Sheet marks this contact as a business. Open an updated Tag page to restore them.';

const MAX_CONFIG_BYTES = 64 * 1024, MAX_SHEET_BYTES = 10 * 1024 * 1024, MAX_PAGE_BYTES = 64 * 1024 * 1024;
const READ_ATTEMPTS = 3, TIMEOUT_MS = 60000;
const WRITE_TIMEOUT_MS = 5 * TIMEOUT_MS, COMMAND_LINE_LIMIT = 30000;
// gwscli takes one hierarchical dot path per repeated --fields flag; it rejects Google's parenthesized field-mask syntax.
const GRID_FIELDS = ['sheets.properties.sheetId', 'sheets.properties.title', 'sheets.properties.gridProperties.columnCount',
  'sheets.properties.gridProperties.rowCount'];
export const READ_FIELDS = [...GRID_FIELDS, 'sheets.data.startRow',
  'sheets.data.startColumn', 'sheets.data.rowData.values.effectiveValue', 'sheets.data.rowData.values.formattedValue'];
const ENTERED_FIELD = 'sheets.data.rowData.values.userEnteredValue';

interface SyncConfig {
  sheetBytes: Buffer; spreadsheetId: string; selectedTab: string; triageFile: string; receiptFile: string | null;
  // Owner edits from the helper's pages; null keeps the pages read-only.
  editStoreFile?: string | null;
  range: { qualified: string; columns: number; rows: number };
  allowedOrigins?: string[];
  cli: { executable?: string };
}
type Execute = (args: string[], limits: { timeoutMs: number; maxBytes: number }) => Buffer;
type Receipt = (entry: Record<string, unknown>) => void;
interface Dependencies {
  execute?: Execute; now?: () => string; sleep?: (ms: number) => Promise<void>; token?: string; port?: number; mode?: WriteMode;
  receipt?: Receipt; write?: (args: string[]) => Promise<void>; edits?: EditStore;
  // Browser pairing. With a session, pages need its cookie and the API accepts the cookie same-origin instead of the key.
  session?: HelperSession;
}
type CardState = 'saved' | 'pending' | 'conflict' | 'retry' | 'not-sent' | 'next-batch';
interface CardResult { contactId: string; state: CardState; message: string; requiresReview?: true;
  observedAt?: number; notWritten?: true; businessBlocked?: true; retryOnReconnect?: true; columnApproval?: string;
  christianDefaultWritten?: true;
  current?: { tags?: string[]; christianStatus?: boolean; christianStatusNative?: boolean; christianStatusBlank?: true } }
interface Change { contactId: string; before: string[]; after: string[]; inheritedAfter?: string[];
  christianStatus?: { before: boolean; after: boolean; onlyIfBlank?: true; restoreBlank?: true; expectedTags?: string[] };
  notBusiness?: true; verifyOnly?: true }

function hasDefaultBasis(change: Change, tags: string[], beforeWrite = false): boolean {
  const expected = change.christianStatus?.expectedTags;
  return !expected || sameTags(tags, beforeWrite || sameTags(change.before, change.after) ? expected : change.after);
}

const cliEnv = () => ({ ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' });

export function executeGwscli(executable: string, args: string[], limits: GwscliReadLimits, notice?: Notice): Buffer {
  return readGwscli(executable, args, limits, { message: 'Official gwscli call failed.', code: 'gwscli_failed' }, notice);
}

const GWSCLI_WRITE_APPROVAL = 'gwscli asked for approval. Choose Always allow for Sheet updates in gwscli, then retry.';

// Writes never prompt: gwscli gets no input, so a write it would ask about fails instead of waiting in a terminal. The owner
// chooses Always allow once in gwscli; every outcome is then read back and reported in the page.
async function writeGwscli(executable: string, args: string[]): Promise<void> {
  const child = spawn(executable, args, { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    timeout: WRITE_TIMEOUT_MS, env: cliEnv() });
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => { if (stderr.length < 4096) stderr += chunk.toString(); });
  const status = await new Promise<number | null>((resolve, reject) => {
    child.once('error', error => reject(child.pid === undefined
      ? new CollectionError('gwscli_not_launched', 'Official gwscli could not start.') : error));
    child.once('close', resolve);
  });
  requireValue(status === 0, /approv|allow|consent|confirm/i.test(stderr) ?
    GWSCLI_WRITE_APPROVAL :
    'gwscli did not confirm the write.', 'gwscli_not_sent');
}

function exactWebOrigin(origin: unknown): boolean {
  if (typeof origin !== 'string' || origin.length > 512) return false;
  try {
    const url = new URL(origin);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === origin;
  } catch { return false; }
}

function loadConfig(file: string): SyncConfig & { sheetFile: string } {
  const value = decodeJSON(readPrivateFile(file, MAX_CONFIG_BYTES, 'Choose a bounded, non-redirected private config.'),
    'Triage sync config');
  object(value, ['schemaVersion', 'dataClass', 'kind', 'sheetFile', 'triageFile', 'range', 'cli', 'allowedOrigins'], 'Triage sync config');
  requireValue(value.schemaVersion === 1 && value.dataClass === 'private' && value.kind === 'triage-sync-config',
    'Invalid triage sync config.');
  const allowedOrigins = value.allowedOrigins === undefined ? [] : value.allowedOrigins;
  requireValue(Array.isArray(allowedOrigins) && allowedOrigins.length <= 16 && allowedOrigins.every(exactWebOrigin),
    'allowedOrigins must list exact HTTP(S) origins, without paths or wildcards.');
  const sheetFile = path.resolve(text(value.sheetFile, 'saved Sheet snapshot'));
  const sheetBytes = readPrivateFile(sheetFile, MAX_SHEET_BYTES,
    'Choose the bounded, non-redirected Sheet snapshot triage was built from.');
  const sheet = projectPreviewSheet(sheetBytes, 'private').sheet;
  requireValue(/^[a-zA-Z0-9_-]+$/.test(sheet.spreadsheetId), 'Expected an exact spreadsheet ID, not a URL.');
  const triageFile = path.resolve(text(value.triageFile, 'triage page'));
  requireValue(path.basename(triageFile) === 'triage.html' && fs.existsSync(triageFile), 'Choose the built triage.html.');
  const match = /^A1:([A-Z]{1,2})([1-9]\d*)$/.exec(String(value.range));
  requireValue(match !== null, 'Choose an explicit bounded A1 range starting at A1, for example A1:AZ5002.');
  const columns = [...match[1]].reduce((count, char) => count * 26 + char.charCodeAt(0) - 64, 0), rows = Number(match[2]);
  const headers = (decodeJSON(sheetBytes, 'Sheet snapshot').tabs as { title: string; values: unknown[][] }[])
    .find(tab => tab.title === sheet.selectedTab).values[0];
  // Room for the tag and status columns the first plan may add, so readback always sees them.
  requireValue(columns <= 500 && rows >= 2 && rows <= 5002 && columns >= headers.length + 2,
    'The range must cover every header plus two free columns, within 500 columns and 5002 rows.');
  const cli = value.cli === undefined ? {} : value.cli;
  // Accept obsolete profiles from #222; installed help now determines command compatibility.
  object(cli, ['schemaDigest', 'spreadsheetFlag', 'valuesPath', 'write', 'executable'], 'gwscli config');
  requireValue(cli.executable === undefined || typeof cli.executable === 'string' && path.isAbsolute(cli.executable) &&
    path.basename(cli.executable).toLowerCase() === 'gwscli.exe', 'Use the absolute path to the installed gwscli.exe.');
  return { sheetFile, sheetBytes, spreadsheetId: sheet.spreadsheetId, selectedTab: sheet.selectedTab, triageFile, allowedOrigins,
    // Beside the private config, which readPrivateFile already keeps outside every Git worktree.
    receiptFile: path.join(path.dirname(path.resolve(file)), RECEIPT_FILE),
    editStoreFile: path.join(path.dirname(path.resolve(file)), EDIT_STORE_FILE),
    range: { qualified: `'${sheet.selectedTab.replace(/'/g, "''")}'!${value.range}`, columns, rows },
    cli: { executable: cli.executable } };
}

function appendReceipt(file: string): Receipt {
  return entry => {
    requireValue(!fs.existsSync(file) || !fs.lstatSync(file).isSymbolicLink(), 'The receipt file must not be a link.', 'unsafe_output');
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600 });
  };
}

// Validates one browser change set before anything is read: this Sheet and tab only, bounded, distinct Contact IDs.
function changeSet(value: unknown, config: SyncConfig): Change[] {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), 'Expected a triage change set.', 'invalid_changes');
  const v = value as Record<string, unknown>;
  requireValue(v.kind === 'friendship-tag-changes' && [1, 3].includes(v.schemaVersion as number) && v.dataClass === 'private' &&
    v.idColumn === 'Contact ID', 'Expected a private triage change set.', 'invalid_changes');
  requireValue(v.spreadsheetId === config.spreadsheetId && v.selectedTab === config.selectedTab,
    'These changes are for a different Sheet or tab.', 'wrong_target');
  requireValue(Array.isArray(v.changes) && v.changes.length >= 1 && v.changes.length <= TRIAGE_SYNC_MAX_CHANGES,
    `Expected 1-${TRIAGE_SYNC_MAX_CHANGES} changes.`, 'invalid_changes');
  const seen = new Set<string>();
  return v.changes.map((change: unknown) => {
    requireValue(change !== null && typeof change === 'object', 'Invalid change.', 'invalid_changes');
    const c = change as Record<string, unknown>;
    requireValue(Object.keys(c).every(key => ['contactId', 'before', 'after', 'inheritedAfter', 'christianStatus', 'notBusiness', 'verifyOnly'].includes(key)) &&
      typeof c.contactId === 'string' && c.contactId.length > 0 && !seen.has(c.contactId) &&
      Array.isArray(c.before) && Array.isArray(c.after) &&
      (c.notBusiness === undefined || c.notBusiness === true) && (c.verifyOnly === undefined || c.verifyOnly === true),
    'Invalid change.', 'invalid_changes');
    seen.add(c.contactId);
    const status = c.christianStatus as Record<string, unknown> | undefined;
    requireValue(status === undefined || status !== null && typeof status === 'object' &&
      typeof status.before === 'boolean' && typeof status.after === 'boolean' && status.before !== status.after &&
      (status.onlyIfBlank !== undefined ?
        status.onlyIfBlank === true && status.restoreBlank === undefined && !status.before && status.after && Array.isArray(status.expectedTags) :
        status.restoreBlank !== undefined ?
          status.restoreBlank === true && status.before && !status.after && Array.isArray(status.expectedTags) :
          status.expectedTags === undefined),
    'Christian status changes must be distinct booleans; marking or restoring a blank status needs the Sheet tag baseline.', 'invalid_changes');
    return { contactId: c.contactId, before: parseFriendshipTags(c.before), after: parseFriendshipTags(c.after),
      ...(Array.isArray(c.inheritedAfter) ? { inheritedAfter: c.inheritedAfter as string[] } : {}),
      ...(c.notBusiness === true ? { notBusiness: true as const } : {}),
      ...(c.verifyOnly === true ? { verifyOnly: true } : {}),
      ...(status ? { christianStatus: { before: status.before as boolean, after: status.after as boolean,
        ...(status.onlyIfBlank === true ? { onlyIfBlank: true as const, expectedTags: parseFriendshipTags(status.expectedTags) } :
          status.restoreBlank === true ? { restoreBlank: true as const, expectedTags: parseFriendshipTags(status.expectedTags) } : {}) } } : {}) };
  });
}

interface CurrentRow<T = string[]> { tags: T; tagsNative: boolean; status: unknown; statusColumn: boolean; enteredStatus: EnteredCell }

// Current explicit tags and status cell for each stable Contact ID in a fresh read.
function currentRows(values: unknown[][], entered: EnteredCell[][] | undefined, ids: ReadonlySet<string>): Map<string, CurrentRow<string[] | undefined>>;
function currentRows(values: unknown[][], entered?: EnteredCell[][]): Map<string, CurrentRow>;
function currentRows(values: unknown[][], entered?: EnteredCell[][], ids?: ReadonlySet<string>) {
  const headers = values[0], id = headers.indexOf('Contact ID');
  const tags = headers.indexOf(FRIENDSHIP_TAGS_COLUMN), status = headers.indexOf(CHRISTIAN_STATUS_COLUMN);
  const readable = readableSheet(headers), legacyFaith = readable ? headers.indexOf(LEGACY_FAITH_COLUMN) : -1;
  const marker = headers.indexOf(MERGED_INTO_COLUMN);
  const rows = new Map<string, CurrentRow<string[] | undefined>>();
  for (const [index, cells] of values.slice(1).entries()) {
    const contactId = cells[id];
    if (typeof contactId !== 'string' || contactId === '' || ids && !ids.has(contactId) || isMergedRow(cells, marker)) continue;
    let parsedTags: string[] | undefined = [];
    if (tags >= 0) {
      try { parsedTags = parseFriendshipTags(cells[tags], readable); }
      catch (error) {
        if (!ids || errorCode(error) !== 'invalid_sheet') throw error;
        parsedTags = undefined;
      }
    }
    rows.set(contactId, { tags: parsedTags,
      tagsNative: tags >= 0, status: status < 0 ? '' : sheetFaith(cells[status], cells[legacyFaith]) ?? '', statusColumn: status >= 0,
      enteredStatus: entered?.[index + 1]?.[status] ?? null });
  }
  return rows;
}
const currentStatusOf = (row: Omit<CurrentRow, 'tags'>) => ({
  christianStatus: isStatusCell(row.status) || isFormattedChristianStatus(row.status) ? parseChristianStatus(row.status) : false,
  christianStatusNative: typeof row.status === 'boolean' && (row.enteredStatus === null || row.enteredStatus === row.status),
  ...(row.statusColumn && row.status === '' && (row.enteredStatus === null || row.enteredStatus === '') ?
    { christianStatusBlank: true as const } : {}) });
const currentOf = (row: CurrentRow) => ({ tags: row.tags, ...(row.statusColumn ? currentStatusOf(row) : {}) });
const isStatusCell = (value: unknown) => value === '' || typeof value === 'boolean' || isLegacyChristianStatus(value);
type StatusChange = NonNullable<Change['christianStatus']>;
const matchesStatus = (row: CurrentRow, faith: StatusChange) => row.statusColumn && (faith.restoreBlank ?
  row.status === '' && row.enteredStatus === null : row.status === faith.after && (!faith.onlyIfBlank || row.enteredStatus === true));
const guardedBaseline = (row: CurrentRow, faith: StatusChange) => faith.restoreBlank ?
  row.status === true && row.enteredStatus === true :
  row.status === '' && (row.enteredStatus === null || row.enteredStatus === '');

const plannedWidth = (plan: ReturnType<typeof planFriendshipTags>) =>
  Math.max(plan.columnIndex ?? -1, plan.christianStatus?.columnIndex ?? -1) + 1;

// Only header cells of the two triage columns and their planned cells may ever be written.
function writeArgs(plan: ReturnType<typeof planFriendshipTags>, config: SyncConfig, sheetId: number, gridWidth: number) {
  const prefix = `'${config.selectedTab.replace(/'/g, "''")}'!`;
  const args = ['sheets', 'update_spreadsheet', `--spreadsheetId=${config.spreadsheetId}`];
  const width = plannedWidth(plan);
  if (width > gridWidth)
    args.push(`--requests=${JSON.stringify({ appendDimension: { sheetId, dimension: 'COLUMNS', length: width - gridWidth } })}`);
  const add = (range: string, value: unknown, columnIndex: number, header: boolean, checkbox = false) => {
    const match = range.startsWith(prefix) ? /^([A-Z]+)([1-9]\d*)$/.exec(range.slice(prefix.length)) : null;
    requireValue(match !== null && match[1] === columnName(columnIndex) && (match[2] === '1') === header &&
      Number(match[2]) <= config.range.rows && columnIndex < config.range.columns &&
      (typeof value === 'string' || typeof value === 'boolean'),
      'A planned write left the triage columns.', 'unsafe_write');
    const start = { sheetId, rowIndex: Number(match[2]) - 1, columnIndex };
    // As in readable migration, keep checkbox ranges bounded: validation can fill blanks with FALSE.
    if (checkbox && typeof value === 'boolean')
      args.push(`--requests=${JSON.stringify({ setDataValidation: {
        range: { sheetId, startRowIndex: start.rowIndex, endRowIndex: start.rowIndex + 1,
          startColumnIndex: columnIndex, endColumnIndex: columnIndex + 1 },
        rule: { condition: { type: 'BOOLEAN' }, strict: true, showCustomUi: true }
      } })}`);
    const userEnteredValue = typeof value === 'boolean' ? { boolValue: value } : { stringValue: value };
    args.push(`--requests=${JSON.stringify({ updateCells: { start, fields: 'userEnteredValue',
      rows: [{ values: [value === '' ? {} : { userEnteredValue }] }] } })}`);
  };
  if (plan.updates.length) {
    if (plan.header.expected === '') add(plan.header.range, plan.header.value, plan.columnIndex, true);
    for (const update of plan.updates) add(update.range, update.value, plan.columnIndex, false);
  }
  const status = plan.christianStatus;
  if (status) {
    if (status.header.expected === '') add(status.header.range, status.header.value, status.columnIndex, true);
    const checkbox = readableSheet(plan.headerRow.expected);
    for (const update of status.updates) add(update.range, update.value, status.columnIndex, false, checkbox);
  }
  return args;
}

type GridRow = { values?: { effectiveValue?: unknown; formattedValue?: unknown; userEnteredValue?: unknown }[] };

function enteredCells(rows: GridRow[]): EnteredCell[][] {
  return rows.map(row => (row.values ?? []).map(cell => {
    const value = cell?.userEnteredValue;
    if (value === undefined) return null;
    requireValue(value !== null && typeof value === 'object' && Object.keys(value).length === 1,
      'The Sheet returned an invalid entered value.', 'sheet_response_invalid');
    if ('stringValue' in value && typeof value.stringValue === 'string') return value.stringValue;
    if ('boolValue' in value && typeof value.boolValue === 'boolean') return value.boolValue;
    if ('numberValue' in value && typeof value.numberValue === 'number') return value.numberValue;
    if ('formulaValue' in value && typeof value.formulaValue === 'string') return { formulaValue: value.formulaValue };
    throw new CollectionError('sheet_response_invalid', 'The Sheet returned an unsupported entered value.');
  }));
}
function gridCells(rows: GridRow[], columns: number, guarded: Set<string>): unknown[][] {
  const header = rows[0]?.values;
  return rows.map((row, rowIndex) => {
    const cells = row?.values ?? [];
    requireValue(Array.isArray(cells) && cells.length <= columns, 'The Sheet row exceeded its range.', 'sheet_response_invalid');
    return cells.map((cell, column) => {
      const value = cell?.effectiveValue as Record<string, unknown> | undefined;
      if (value === undefined) return null;
      requireValue(value !== null && typeof value === 'object' && Object.keys(value).length === 1,
        'The Sheet cell changed shape.', 'sheet_response_invalid');
      if ('stringValue' in value && typeof value.stringValue === 'string') return value.stringValue;
      if ('boolValue' in value && typeof value.boolValue === 'boolean') return value.boolValue;
      if ('numberValue' in value && typeof value.numberValue === 'number') return value.numberValue;
      const headerName = (header?.[column]?.effectiveValue as { stringValue?: string } | undefined)?.stringValue;
      if ('errorValue' in value && rowIndex !== 0 && !guarded.has(headerName) &&
        typeof cell.formattedValue === 'string' && cell.formattedValue.length > 0) return cell.formattedValue;
      throw new CollectionError('sheet_response_invalid', 'The Sheet contains an unsupported effective cell value.');
    });
  });
}

// One updateCells request per exact cell; each must sit inside its tab's checked range.
function cellArgs(spreadsheetId: string, cells: { sheetId: number; row: number; column: number; value: unknown; rows: number;
  columns: number }[], addSheet: { sheetId: number; title: string } | null,
  exact?: { sheetId: number; width: number; height?: number }): string[] {
  const args = ['sheets', 'update_spreadsheet', `--spreadsheetId=${spreadsheetId}`];
  if (addSheet) args.push(`--requests=${JSON.stringify({ addSheet: { properties: addSheet } })}`);
  if (exact) {
    const width = Math.max(exact.width, ...cells.map(cell => cell.column + 1));
    if (width > exact.width) args.push(`--requests=${JSON.stringify({ appendDimension: {
      sheetId: exact.sheetId, dimension: 'COLUMNS', length: width - exact.width } })}`);
    const height = Math.max(...cells.map(cell => cell.row + 1));
    if (exact.height !== undefined && height > exact.height) args.push(`--requests=${JSON.stringify({ appendDimension: {
      sheetId: exact.sheetId, dimension: 'ROWS', length: height - exact.height } })}`);
  }
  for (const cell of cells) {
    const value = cell.value ?? (exact ? null : '');
    requireValue(Number.isSafeInteger(cell.row) && cell.row >= 0 && cell.row < cell.rows && Number.isSafeInteger(cell.column) &&
      cell.column >= 0 && cell.column < cell.columns && (value === null || ['string', 'boolean', 'number'].includes(typeof value)),
    'A planned write left its checked range.', 'unsafe_write');
    const userEnteredValue = value === null ? undefined : typeof value === 'boolean' ? { boolValue: value } : typeof value === 'number' ?
      { numberValue: value } : { stringValue: value };
    args.push(`--requests=${JSON.stringify({ updateCells: { start: { sheetId: cell.sheetId, rowIndex: cell.row,
      columnIndex: cell.column }, fields: 'userEnteredValue', rows: [{ values: [{ userEnteredValue }] }] } })}`);
  }
  return args;
}

const PAIRING_STYLE = 'body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1rem;color:#1f2328}' +
  'code{background:#f6f8fa;padding:.1rem .3rem;border-radius:4px}';
// Shown instead of a page when this browser has not opened a connection link yet. It names no secret.
function pairingPage(res: http.ServerResponse, status: number, message: string) {
  const body = Buffer.from(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" ` +
    `content="width=device-width,initial-scale=1"><title>Connect Heartbeat</title><style>${PAIRING_STYLE}</style></head><body>` +
    `<h1>Connect Heartbeat</h1><p>${message}</p><p>Open the connection link once in this browser. To get a new link, run ` +
    `<code>npm run contacts:sheet-helper -- pair</code> in the Heartbeat folder.</p></body></html>`);
  const styleHash = crypto.createHash('sha256').update(PAIRING_STYLE).digest('base64');
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'no-referrer',
    'content-security-policy': `default-src 'none'; style-src 'sha256-${styleHash}'; frame-ancestors 'self'` });
  res.end(body);
}

export function createTriageSync(config: SyncConfig, dependencies: Dependencies = {}) {
  const executable = config.cli.executable ?? 'gwscli', mode = dependencies.mode ?? WRITE_MODE;
  let canWrite = mode === 'single-writer';
  let columnApprovalKey = crypto.randomBytes(32);
  const execute: Execute = dependencies.execute ?? ((args, limits) => executeGwscli(executable, args, limits));
  const write = dependencies.write ?? ((args: string[]) => writeGwscli(executable, args));
  const origins = new Set(['null', ...(config.allowedOrigins ?? [])]);
  const receipt = dependencies.receipt ?? (config.receiptFile ? appendReceipt(config.receiptFile) : null);
  let edits = dependencies.edits ?? null;
  let listenerGeneration = 0;
  const mergeLog = openMergeLog(config.receiptFile, config.spreadsheetId, config.selectedTab);
  const sleep = dependencies.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const clock = dependencies.now ?? (() => new Date().toISOString());
  const baseline = decodeJSON(config.sheetBytes, 'Sheet snapshot');
  let last = 0, syncedAt: string | null = null, aliasRevision: string | undefined, mergedIds: string[] = [];
  const mergeReviewKey = crypto.randomBytes(32);
  function rememberAliases(sheet: ReturnType<typeof projectPreviewSheet>['sheet']) {
    aliasRevision = sheetAliasRevision(sheet);
    mergedIds = sheet?.aliases?.map(alias => alias.id) ?? [];
  }
  // Readback only confirms status cells from a strictly newer read, so read times never repeat.
  const now = () => { last = Math.max(Date.parse(clock()), last + 1); return new Date(last).toISOString(); };

  function readOnce(expectedGridId?: number, exact = false) {
    function get(range: string, includeGrid: boolean) {
      const raw = execute(['sheets', 'get_spreadsheet', `--spreadsheetId=${config.spreadsheetId}`, `--ranges=${range}`,
        ...(includeGrid ? ['--includeGridData'] : []),
        ...(includeGrid ? [...READ_FIELDS, ...(exact ? [ENTERED_FIELD] : [])] : GRID_FIELDS).map(field => `--fields=${field}`)],
      { timeoutMs: TIMEOUT_MS, maxBytes: MAX_SHEET_BYTES });
      const sheets = decodeJSON(raw, 'gwscli output')?.content?.sheets;
      requireValue(Array.isArray(sheets), 'gwscli did not return Sheet tab data.', 'sheet_response_invalid');
      const matches = sheets.filter((sheet: { properties?: { title?: string } } | null) => sheet?.properties?.title === config.selectedTab);
      const sheetId = matches[0]?.properties?.sheetId;
      const { columnCount: width, rowCount: height } = matches[0]?.properties?.gridProperties ?? {};
      requireValue(matches.length === 1 && Number.isSafeInteger(sheetId) && sheetId >= 0 &&
        Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0,
      'The selected tab does not have valid grid dimensions and ID.', 'sheet_response_invalid');
      requireValue(expectedGridId === undefined || sheetId === expectedGridId,
        'The selected Sheet tab was replaced.', 'sheet_grid_changed');
      return { sheetId: Number(sheetId), width: Number(width), height: Number(height), grids: matches[0]?.data };
    }
    let live: ReturnType<typeof get>;
    try { live = get(config.range.qualified, true); }
    catch (error) {
      if (errorCode(error) !== 'gwscli_failed') throw error;
      const tab = `'${config.selectedTab.replace(/'/g, "''")}'!`;
      const { width, height, sheetId } = get(`${tab}A1`, false);
      if (width >= config.range.columns && height >= config.range.rows) throw error;
      live = get(`${tab}A1:${columnName(Math.min(width, config.range.columns) - 1)}${Math.min(height, config.range.rows)}`, true);
      requireValue(live.sheetId === sheetId && live.width === width && live.height === height,
        'The selected Sheet grid changed during the read.', 'sheet_grid_changed');
    }
    const { sheetId, width, height, grids } = live, grid = grids?.[0], rows = grid?.rowData;
    requireValue(Array.isArray(grids) && grids.length === 1 && (grid.startRow ?? 0) === 0 && (grid.startColumn ?? 0) === 0 &&
      Array.isArray(rows) && rows.length > 0, 'The Sheet grid changed shape.', 'sheet_response_invalid');
    requireValue(rows.length < config.range.rows, 'The Sheet reached the configured row limit.', 'sheet_range_full');
    const guarded = new Set(['Contact ID', FRIENDSHIP_TAGS_COLUMN, CHRISTIAN_STATUS_COLUMN, MERGED_INTO_COLUMN,
      MERGE_INHERITED_PHONES_COLUMN, MERGE_SHARED_PHONES_COLUMN, MERGE_ADDED_MAILBOXES_COLUMN]);
    const values = gridCells(rows, config.range.columns, guarded);
    for (const row of values) while (row.at(-1) === null) row.pop();
    const retrievedAt = now();
    return { bytes: workbookBytes(values, retrievedAt, sheetId), sheetId, width, height, values, retrievedAt,
      ...(exact ? { entered: enteredCells(rows) } : {}) };
  }
  function workbookBytes(values: unknown[][], retrievedAt: string, sheetId: number) {
    const workbook = structuredClone(baseline);
    Object.assign(workbook.tabs.find((tab: { title: string }) => tab.title === config.selectedTab), { values, sheetId });
    workbook.retrievedAt = retrievedAt;
    workbook.asOf = null;
    return Buffer.from(JSON.stringify(workbook));
  }
  // Reads are safe to retry; transient Google errors back off before the change set is reported for a later retry.
  async function read(expectedGridId?: number, exact = false): Promise<ReturnType<typeof readOnce>> {
    for (let attempt = 1; ; attempt++) {
      try { return readOnce(expectedGridId, exact); }
      catch (error) {
        if (attempt >= READ_ATTEMPTS || errorCode(error) !== 'gwscli_failed') throw error;
        await sleep(500 * 2 ** attempt);
      }
    }
  }

  function probe(args: string[], flags: string[]): string {
    const command = args[1];
    let output: Buffer;
    try { output = execute(args, { timeoutMs: TIMEOUT_MS, maxBytes: 1024 * 1024 }); }
    catch { throw new CollectionError('gwscli_command_missing', `Installed gwscli must support sheets ${command} --help.`); }
    const help = output.toString();
    for (const flag of flags) {
      const [name, type] = flag.split(' ');
      requireValue(new RegExp(`^[ \\t]+--${name}${type ? `\\s+${type}` : ''}\\s`, 'm').test(help),
        `Installed gwscli sheets ${command} is missing --${flag}.`, 'gwscli_command_missing');
    }
    return help;
  }

  let checkedGridId: number | undefined;
  function check() {
    probe(['sheets', 'get_spreadsheet', '--help'], ['spreadsheetId', 'ranges stringArray', 'includeGridData', 'fields stringArray']);
    if (mode === 'single-writer') {
      requireValue(receipt !== null, 'Writing needs a private receipt file for prior values.', 'invalid_input');
      const help = probe(['sheets', 'update_spreadsheet', '--help'], ['spreadsheetId', 'requests stringArray']);
      requireValue(help.includes('`updateCells`'), 'Installed gwscli sheets update_spreadsheet must support updateCells.',
        'gwscli_not_ready');
      requireValue(help.includes('`appendDimension`'), 'Installed gwscli sheets update_spreadsheet must support appendDimension.',
        'gwscli_command_missing');
    }
    try {
      const { bytes, sheetId, retrievedAt } = readOnce();
      rememberAliases(projectPreviewSheet(bytes, 'private', retrievedAt).sheet);
      checkedGridId = sheetId;
    }
    catch (error) {
      throw new CollectionError('gwscli_not_ready', `gwscli is not signed in or cannot read this Sheet (${errorCode(error) ?? 'failed'}).`);
    }
  }

  async function sync(body: unknown, approval?: string): Promise<CardResult[]> {
    const changes = changeSet(body, config);
    // Effective values alone cannot distinguish a formula from the cell the suggestion wrote.
    const exactStatus = changes.some(change => change.christianStatus?.expectedTags !== undefined);
    let first: Awaited<ReturnType<typeof read>>, planner: ReturnType<typeof prepareFriendshipTagPlanner>;
    try {
      first = await read(checkedGridId, exactStatus);
      planner = prepareFriendshipTagPlanner(first.bytes);
    }
    catch (error) {
      if (errorCode(error) === 'sheet_grid_changed') return changes.map(c => ({ contactId: c.contactId,
        state: 'conflict', message: 'The selected Sheet tab was replaced. Refresh the triage page before writing to it.' }));
      if (errorCode(error) === 'sheet_range_full') return changes.map(c => ({ contactId: c.contactId,
        state: 'not-sent', notWritten: true, message: 'Widen the configured Sheet row range, then restart the helper. Nothing was written.' }));
      return changes.map(c => ({ contactId: c.contactId, state: 'retry', notWritten: true,
        message: 'The Sheet could not be read; retrying.' }));
    }
    const { sheetId, width, height, values, retrievedAt } = first, observedAt = Date.parse(retrievedAt);
    const rows = currentRows(values, first.entered), results = new Map<string, CardResult>(), plannable: Change[] = [];
    const draft = (list: Change[]) => Buffer.from(JSON.stringify({ schemaVersion: list.some(c => c.christianStatus) ? 3 : 1,
      dataClass: 'private', kind: 'friendship-tag-changes', spreadsheetId: config.spreadsheetId, selectedTab: config.selectedTab,
      idColumn: 'Contact ID', sheetInputDigest: planner.sheetInputDigest, lastEditedAt: null, changes: list }));
    for (const change of changes) {
      const row = rows.get(change.contactId);
      if (!row) {
        results.set(change.contactId, { contactId: change.contactId, state: 'conflict', message: 'This contact is no longer in the Sheet.' });
        continue;
      }
      if (planner.isBusiness(change.contactId) && !change.notBusiness) {
        results.set(change.contactId, { contactId: change.contactId, state: 'conflict', businessBlocked: true,
          message: BUSINESS_CONFLICT_MESSAGE });
        continue;
      }
      const guarded = change.christianStatus?.expectedTags ? change.christianStatus : null;
      if (guarded && !matchesStatus(row, guarded) && !guardedBaseline(row, guarded)) {
        results.set(change.contactId, { contactId: change.contactId, state: 'conflict',
          ...(change.verifyOnly ? { requiresReview: true as const } : {}), current: currentOf(row),
          message: 'The Sheet Christian status no longer matches this draft.' });
        continue;
      }
      if (change.verifyOnly) {
        const tags = !sameTags(change.before, change.after), faith = change.christianStatus;
        const status = currentStatusOf(row);
        const tagsKnown = tags && row.tagsNative;
        const faithKnown = faith && (status.christianStatusNative || faith.restoreBlank && status.christianStatusBlank === true);
        const current = { ...(tagsKnown ? { tags: row.tags } : {}),
          ...(faithKnown || faith && status.christianStatusBlank ? status : {}) };
        if (guarded && guardedBaseline(row, guarded) && (!tags || sameTags(row.tags, change.before)) &&
          hasDefaultBasis(change, row.tags, true)) {
          results.set(change.contactId, { contactId: change.contactId, state: 'not-sent', notWritten: true,
            message: 'The Sheet still shows the original values. Retry saving this draft.' });
        } else if (!hasDefaultBasis(change, row.tags)) {
          results.set(change.contactId, { contactId: change.contactId, state: 'conflict', requiresReview: true, current: currentOf(row),
            message: 'The Sheet tags no longer match this Christian status draft. Check the Sheet and helper receipt.' });
        } else if (tagsKnown && !sameTags(row.tags, change.after) || faith && faithKnown && !matchesStatus(row, faith)) {
          results.set(change.contactId, { contactId: change.contactId, state: 'conflict', current,
            message: 'Review the current Sheet value before retrying.' });
        } else if (tags && !tagsKnown || faith && !faithKnown) {
          results.set(change.contactId, { contactId: change.contactId, state: 'conflict', current,
            message: 'This write could not be confirmed. Review the Sheet values before retrying.' });
        } else {
          results.set(change.contactId, { contactId: change.contactId, state: 'saved', observedAt, message: 'Saved to Sheet and read back.' });
        }
        continue;
      }
      // Parts the Sheet already shows (for example after an earlier partial write) are dropped, never rewritten.
      const c: Change = { ...change };
      if (row.tagsNative && sameTags(row.tags, c.after)) { c.before = c.after; delete c.inheritedAfter; }
      if (sameTags(change.before, change.after) && !hasDefaultBasis(change, row.tags)) {
        results.set(change.contactId, { contactId: change.contactId, state: 'conflict', requiresReview: true,
          current: currentOf(row), message: 'The Sheet tags no longer match this Christian status draft.' });
        continue;
      }
      if (c.christianStatus && matchesStatus(row, c.christianStatus)) delete c.christianStatus;
      if (sameTags(c.before, c.after) && !c.christianStatus) {
        results.set(c.contactId, { contactId: c.contactId, state: 'saved', observedAt, message: 'Saved to Sheet.' });
        continue;
      }
      try { planner.plan(draft([c])); plannable.push(c); }
      catch (error) {
        results.set(c.contactId, { contactId: c.contactId, state: 'conflict', current: currentOf(row), message:
          errorCode(error) === 'friendship_tags_conflict' ? 'The Sheet changed since this draft.' : 'This change cannot be planned.' });
      }
    }
    const done = () => changes.map(c => results.get(c.contactId));
    if (!plannable.length) return done();
    if (!canWrite) {
      for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'pending',
        message: mode === 'report-only' ? 'Checked against the Sheet; automatic Sheet writes are turned off.' :
          'The Sheet command could not start. Restart the Sheet helper to resume saving.' });
      return done();
    }
    const notWritten = (message: string, columnApproval?: string) => {
      for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'not-sent', notWritten: true,
        message, ...(columnApproval ? { columnApproval } : {}) });
      return done();
    };
    let plan = planner.plan(draft(plannable));
    if (plannedWidth(plan) > config.range.columns)
      return notWritten('Widen the configured Sheet range to make room for the new column, then restart the helper. Nothing was written.');
    let args = writeArgs(plan, config, sheetId, width);
    // Include Windows argv quoting overhead; leave room below the OS command line limit.
    const fits = (argv: string[]) => [executable, ...argv].reduce((length, arg) =>
      length + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1').length + 3, 0) < COMMAND_LINE_LIMIT;
    while (!fits(args) && plannable.length > 1) {
      for (const c of plannable.splice(Math.ceil(plannable.length / 2))) {
        results.set(c.contactId, { contactId: c.contactId, state: 'next-batch', notWritten: true, message: 'Queued for the next Sheet batch.' });
      }
      plan = planner.plan(draft(plannable));
      args = writeArgs(plan, config, sheetId, width);
    }
    if (!fits(args))
      return notWritten('This draft exceeds the Sheet helper command limit; shorten its tags before retrying.');
    if (plan.christianStatus?.header.expected === '') {
      // Approval applies to this batch and observed grid only. A fresh read, a changed plan or a restart may require a new approval.
      const expected = crypto.createHmac('sha256', columnApprovalKey)
        .update(JSON.stringify([sheetId, width, height, values, args])).digest('base64url');
      if (approval !== expected) return notWritten(approval ?
        'The Sheet or drafts changed before approval. Review and approve the new batch. Nothing was written.' :
        'Your Sheet needs a Christian status column. Choose Add Christian column to save this batch.', expected);
      columnApprovalKey = crypto.randomBytes(32);
    } else if (approval !== undefined) {
      return notWritten('The Sheet or drafts changed before approval. Nothing was written. Review the drafts and retry.');
    }
    const planDigest = hash(JSON.stringify(plan));
    const cells = [...plan.updates, ...(plan.christianStatus?.updates ?? [])].map(update =>
      ({ contactId: update.contactId, range: update.range, prior: update.expected, written: update.value }));
    // Prior values are recorded before the write, so a manual edit lost in the race window can be restored by hand.
    try {
      if (receipt === null) throw new Error('Writing needs a private receipt file for prior values.');
      receipt({ kind: 'triage-sync-write', at: new Date(last).toISOString(), spreadsheetId: config.spreadsheetId,
        selectedTab: config.selectedTab, sheetId, planDigest, cells,
        ...(plan.christianStatus?.header.expected === '' ? { addedStatusColumn: plan.christianStatus.header.range } : {}) });
    } catch {
      for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'retry', notWritten: true,
        message: 'The private receipt could not be saved, so nothing was written.' });
      return done();
    }
    let confirmed = false, declined = 'The Sheet did not accept this save. Your draft is kept; choose Retry Sheet sync.';
    try { await write(args); confirmed = true; }
    catch (error) {
      if (errorCode(error) === 'gwscli_not_launched') {
        // A failed launcher will not recover simply because this HTTP process is still reachable.
        canWrite = false;
        for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'not-sent', notWritten: true, retryOnReconnect: true,
          message: 'The Sheet command could not start, so nothing was written for this draft.' });
        return done();
      }
      if (error instanceof Error && /Always allow/.test(error.message)) declined = error.message;
      process.stderr.write('The Sheet batch was not confirmed. Readback will check for any applied cells.\n');
    }
    const finish = () => {
      try {
        receipt?.({ kind: 'triage-sync-readback', at: new Date(last).toISOString(), planDigest,
          results: plannable.map(c => ({ contactId: c.contactId, state: results.get(c.contactId)?.state,
            current: results.get(c.contactId)?.current ?? null })) });
      } catch { /* The write receipt already holds every prior value. */ }
      return done();
    };
    let report: ReturnType<typeof friendshipTagReadback>, readRows: ReturnType<typeof currentRows>, verifiedAt: number;
    const idColumn = plan.headerRow.expected.indexOf(plan.idColumn);
    const moved = new Set<string>();
    const movedMessage = 'Sheet rows or columns changed while saving; another cell may have been overwritten. Check the helper receipt.';
    try {
      const { bytes: after, values, retrievedAt, entered } = await read(sheetId, exactStatus);
      readRows = currentRows(values, entered);
      verifiedAt = Date.parse(retrievedAt);
      // Value readback follows identity, so separately verify the coordinates sent to gwscli.
      for (const column of [plan, plan.christianStatus]) {
        if (!column) continue;
        const header = values[0]?.[column.columnIndex];
        const matchesHeader = header === column.column ||
          (!confirmed && column.header.expected === '' && (header === '' || header == null));
        for (const { contactId, row } of column.updates) {
          if (!matchesHeader || values[0]?.[idColumn] !== plan.idColumn || values[row - 1]?.[idColumn] !== contactId)
            moved.add(contactId);
        }
      }
      projectPreviewSheet(after, 'private', retrievedAt);
      report = friendshipTagReadback(plan, planDigest, after);
    } catch (error) {
      const changed = errorCode(error) === 'sheet_grid_changed';
      for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'conflict', requiresReview: true,
        message: moved.has(c.contactId) ? movedMessage : changed ? 'The Sheet tab was replaced while saving; check the helper receipt.' :
          'The write could not be verified; it may have applied. Check the Sheet and helper receipt before retrying.' });
      return finish();
    }
    const states = new Map<string, string[]>();
    const writtenStatusIds = new Set(confirmed ? plan.christianStatus?.updates.map(update => update.contactId) : []);
    const requested = new Map(changes.map(c => [c.contactId, c]));
    for (const entry of [...report.updates, ...(report.christianStatus ?? [])])
      states.set(entry.contactId, [...states.get(entry.contactId) ?? [], entry.state]);
    for (const c of plannable) {
      const list = states.get(c.contactId) ?? [], row = readRows.get(c.contactId);
      const original = requested.get(c.contactId);
      const applied = list.length > 0 && list.every((state): boolean => state === 'applied');
      // A successful receipt covers even the fields skipped on write because preflight already matched.
      const matches = row && original && (sameTags(original.before, original.after) ||
        row.tagsNative && sameTags(row.tags, original.after)) &&
        (!original.christianStatus || matchesStatus(row, original.christianStatus));
      const unchanged = row && original?.christianStatus?.expectedTags && guardedBaseline(row, original.christianStatus) &&
        hasDefaultBasis(original, row.tags, true) &&
        list.every((state): boolean => state === 'pending');
      const requiresReview = moved.has(c.contactId) || !row || !list.length ||
        !unchanged && !hasDefaultBasis(original, row.tags) ||
        !applied && list.includes('applied');
      results.set(c.contactId, requiresReview || list.includes('conflict') || applied && !matches ?
        { contactId: c.contactId, state: 'conflict', ...(requiresReview ? { requiresReview: true as const } : {}),
          message: moved.has(c.contactId) ? movedMessage :
          'The Sheet changed while saving; the prior value is in the helper receipt.',
          ...(row ? { current: currentOf(row) } : {}) } :
        applied ?
          { contactId: c.contactId, state: 'saved', observedAt: verifiedAt, message: 'Saved to Sheet and read back.',
            ...(c.christianStatus?.onlyIfBlank && writtenStatusIds.has(c.contactId) ? { christianDefaultWritten: true as const } : {}) } :
          { contactId: c.contactId, state: 'not-sent', notWritten: true, message: confirmed ?
            'The Sheet does not show this change. Keep the draft and retry.' :
            declined });
    }
    if (plannable.length && plannable.every(change => results.get(change.contactId)?.state === 'saved'))
      syncedAt = new Date(verifiedAt).toISOString();
    const savedIds = new Set(plannable.filter(c => results.get(c.contactId)?.state === 'saved').map(c => c.contactId));
    if (savedIds.size) {
      const cells: SavedCell[] = [], names = new Map<string, string>();
      for (const column of [plan, plan.christianStatus]) if (column) for (const update of column.updates) {
        if (!savedIds.has(update.contactId)) continue;
        names.set(update.contactId, update.name?.trim() || 'A contact');
        cells.push({ tab: 'selected', row: update.row - 1, column: column.columnIndex, header: column.column,
          prior: update.expected, written: update.value, key: { column: idColumn, header: 'Contact ID', value: update.contactId } });
      }
      const list = [...names.values()];
      saves.add({ at: new Date(verifiedAt).toISOString(), kind: 'tags', sheetIds: { selected: sheetId }, cells,
        summary: `Tags for ${list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', ')}` });
    }
    return finish();
  }

  let faith: FaithData | null | undefined;
  // Paired pages only; built from the private Sheet snapshot this helper already holds.
  function faithData() {
    if (faith !== undefined) return faith;
    try {
      const { sheet, contacts } = projectPreviewSheet(config.sheetBytes, 'private');
      faith = { spreadsheetId: config.spreadsheetId, selectedTab: config.selectedTab, column: sheet.christianStatusColumn === true,
        contacts: sheet.christianStatusColumn ? Object.fromEntries(contacts.map(contact => [contact.id, [
          contact.sheet.christianStatus === true, contact.sheet.christianStatusNative === true,
          contact.sheet.christianStatusBlank === true] as [boolean, boolean, boolean]])) : {} };
    } catch { faith = null; }
    return faith;
  }

  const saves = createSaveLog();
  const pendingCreates = new Map<string, Omit<SaveEntry, 'id' | 'state'>>();
  // Contacts created during this helper run, added to the pages it serves until a rebuild includes them from the Sheet.
  const createdRows = new Map<string, Record<string, unknown>>();
  const shortText = (value: unknown) => typeof value === 'string' && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value) ?
    value : undefined;
  function rememberCreated(contact: { id: string }, body: unknown) {
    const v = body as Record<string, unknown>;
    createdRows.delete(contact.id);
    createdRows.set(contact.id, { ...contact, candidateKey: shortText(v.candidateKey), connection: shortText(v.connection) });
    for (const id of [...createdRows.keys()].slice(0, Math.max(0, createdRows.size - MAX_SAVES))) createdRows.delete(id);
  }
  const range = (tab: SavedTab) => tab === 'selected' ? { rows: config.range.rows, columns: config.range.columns } :
    { rows: 1001, columns: 26 };

  // The households tab's grid ID, or null when it does not exist yet. Asking for a missing range would fail the whole read.
  function householdsSheetId(): number | null {
    const raw = execute(['sheets', 'get_spreadsheet', `--spreadsheetId=${config.spreadsheetId}`,
      '--fields=sheets.properties.sheetId', '--fields=sheets.properties.title'], { timeoutMs: TIMEOUT_MS, maxBytes: 1024 * 1024 });
    const sheets = decodeJSON(raw, 'gwscli output')?.content?.sheets;
    requireValue(Array.isArray(sheets), 'gwscli did not return Sheet tabs.', 'sheet_response_invalid');
    const matches = sheets.filter((sheet: { properties?: { title?: string } } | null) => sheet?.properties?.title === HOUSEHOLDS_TAB);
    requireValue(matches.length <= 1, 'The Sheet has two households tabs.', 'sheet_response_invalid');
    const id = matches[0]?.properties?.sheetId;
    requireValue(!matches.length || Number.isSafeInteger(id) && id >= 0, 'The households tab has no grid ID.', 'sheet_response_invalid');
    return matches.length ? id : null;
  }
  function readHouseholdTable(): HouseholdTable | null {
    const sheetId = householdsSheetId();
    if (sheetId === null) return null;
    const raw = execute(['sheets', 'get_spreadsheet', `--spreadsheetId=${config.spreadsheetId}`,
      `--ranges=${HOUSEHOLDS_RANGE}`, '--includeGridData', ...READ_FIELDS.map(field => `--fields=${field}`)],
    { timeoutMs: TIMEOUT_MS, maxBytes: MAX_SHEET_BYTES });
    const sheets = decodeJSON(raw, 'gwscli output')?.content?.sheets;
    const match = Array.isArray(sheets) ? sheets.filter((sheet: { properties?: { title?: string } } | null) =>
      sheet?.properties?.title === HOUSEHOLDS_TAB) : [];
    requireValue(match.length === 1 && match[0].properties.sheetId === sheetId, 'The households tab changed.', 'sheet_response_invalid');
    const grid = match[0].data?.[0], rows = grid?.rowData ?? [];
    requireValue(match[0].data?.length === 1 && (grid.startRow ?? 0) === 0 && (grid.startColumn ?? 0) === 0 && Array.isArray(rows) &&
      rows.length < range('households').rows, 'The households tab changed shape or is full.', 'sheet_response_invalid');
    return { sheetId, values: gridCells(rows, range('households').columns, new Set(['household_id'])) };
  }
  const shown = plainHousehold;

  async function households(contactId: string | null) {
    const { values } = await read(checkedGridId);
    const table = readHouseholdTable(), all = readHouseholds(table ?? { sheetId: null, values: [] }, values);
    const list = [...all.values()].map(shown);
    return { households: contactId === null ? list : list.filter(household => household.members.includes(contactId)) };
  }

  async function writeAndRead(cells: SavedCell[], sheetIds: Partial<Record<SavedTab, number>>,
    addSheet: { sheetId: number; title: string } | null, values: (cell: SavedCell) => unknown,
    exact?: { width: number; height?: number; merge?: NonNullable<SaveEntry['merge']>; state?: 'before' | 'after';
      beforeSend?: () => void },
    readEntered = false, movedAt?: (read: (tab: SavedTab) => unknown[][]) => boolean) {
    const argumentsFor = (value: typeof values) => cellArgs(config.spreadsheetId, cells.map(cell =>
      ({ sheetId: sheetIds[cell.tab], row: cell.row, column: cell.column, value: value(cell), ...range(cell.tab) })),
    addSheet, exact && { width: exact.width, height: exact.height, sheetId: sheetIds.selected });
    const args = argumentsFor(values);
    requireValue(cells.every(cell => Number.isSafeInteger(sheetIds[cell.tab])), 'A planned write has no tab.', 'unsafe_write');
    const commandFits = (args: string[]) => args.map(arg => arg.replace(/["\\]/g, '\\$&')).join(' ').length < COMMAND_LINE_LIMIT;
    requireValue(!exact || commandFits(args) && (!exact.beforeSend || exact.state === 'before' ||
      commandFits(argumentsFor(cell => cell.prior))),
    'The contact changes are too large to safely save and undo.', exact?.merge ? 'invalid_merge' : 'invalid_contact');
    requireValue(receipt !== null, 'Writing needs a private receipt file for prior values.', 'invalid_input');
    receipt({ kind: 'helper-cell-write', at: now(), spreadsheetId: config.spreadsheetId, sheetIds, addSheet,
      cells: cells.map(cell => ({ ...cell, value: values(cell) })) });
    exact?.beforeSend?.();
    let declined: string | null = null;
    try { await write(args); }
    catch (error) {
      if (errorCode(error) === 'gwscli_not_launched') { canWrite = false; throw error; }
      declined = error instanceof Error ? error.message : 'gwscli did not confirm the write.';
    }
    const live = await read(sheetIds.selected ?? checkedGridId, exact !== undefined || readEntered);
    const selected = live.values;
    const table = addSheet || sheetIds.households !== undefined ? readHouseholdTable() : null;
    const tabValues = (tab: SavedTab) => tab === 'selected' ? selected : table?.values ?? [];
    const moved = movedAt?.(tabValues) ?? false;
    const applied = !moved && (exact?.merge ? matchesMerge(live, cells, exact.merge, exact.state ?? 'after', values) : exact ?
      cells.every(cell => (live.entered?.[cell.row]?.[cell.column] ?? null) === (values(cell) ?? null)) :
      cells.every(cell => sameCell(tabValues(cell.tab)[cell.row]?.[cell.column], values(cell))));
    try { receipt({ kind: 'helper-cell-readback', at: now(), applied, ...(moved ? { moved } : {}) }); }
    catch { /* The write receipt holds the prior values. */ }
    if (exact?.merge) {
      try { rememberAliases(projectPreviewSheet(live.bytes, 'private', live.retrievedAt).sheet); }
      catch (error) {
        if (!moved) throw error;
        console.error('Could not refresh Sheet links after an Undo write to moved cells.');
      }
    }
    return { applied, moved, declined, selected, table, retrievedAt: live.retrievedAt, entered: live.entered };
  }

  function exactGrid({ sheetId, values, entered }: ReturnType<typeof readOnce>): MergeGrid {
    requireValue(entered !== undefined, 'The Sheet read did not include entered cells.', 'sheet_response_invalid');
    return { sheetId, values, entered };
  }

  function matchesMerge(live: ReturnType<typeof readOnce>, cells: SavedCell[], merge: NonNullable<SaveEntry['merge']>,
    state: 'before' | 'after', values: (cell: SavedCell) => unknown) {
    const grid = exactGrid(live);
    return merge.guard === 'written-cells'
      ? mergeAliasState(grid, merge.ids) === merge[state] && mergeCellsMatch(grid, cells, values)
      : mergeState(grid, merge.ids) === merge[state];
  }

  async function merge(body: unknown, commit: boolean) {
    const request = body as { spreadsheetId?: unknown; selectedTab?: unknown; ids?: unknown; reviewed?: unknown;
      christianStatus?: unknown; samePerson?: unknown } | null;
    requireValue(request?.spreadsheetId === config.spreadsheetId && request.selectedTab === config.selectedTab,
      'The helper is connected to a different Sheet.', 'wrong_target');
    const { ids, reviewed, christianStatus } = request;
    requireValue(Array.isArray(ids) && ids.length === 2 && ids.every(id => typeof id === 'string' && id.length > 0 &&
      id.length <= 200 && id === id.trim()) && (!commit || request.samePerson === true &&
        typeof reviewed === 'string' && /^[\da-f]{64}$/.test(reviewed)) &&
      (christianStatus === undefined || typeof christianStatus === 'boolean'), 'Invalid merge request.', 'invalid_merge');
    const pair: [string, string] = [ids[0], ids[1]];
    const live = await read(checkedGridId, true);
    const grid = exactGrid(live);
    const snapshot = projectPreviewSheet(live.bytes, 'private', live.retrievedAt);
    rememberAliases(snapshot.sheet);
    const page = readPrivateFile(config.triageFile, MAX_PAGE_BYTES, 'Published Tag page unavailable.');
    const isBusiness = sheetMergeBusiness(page, edits?.snapshot().entries[LEGACY_CHART]);
    const choice = commit && typeof christianStatus === 'boolean' ? christianStatus : undefined;
    const plan = planSheetMerge(grid, snapshot, pair, { limit: config.range.columns, isBusiness, choice });
    const baseline = crypto.createHmac('sha256', mergeReviewKey).update(mergeState(grid, pair))
      .update(String(plan.business)).digest('hex');
    if (commit && baseline !== reviewed)
      return { state: 'conflict', message: 'The Sheet or business choices changed since review. Nothing was written.' };
    if (!commit) return { state: 'ready', reviewed: baseline, names: plan.names, rows: plan.rows, statuses: plan.statuses, writable: canWrite };
    if (plan.christianConflict && christianStatus === undefined)
      return { state: 'conflict', message: 'Choose which Christian status to keep. Nothing was written.' };
    if (!canWrite) return { state: 'pending', message: 'The Sheet helper cannot save changes right now.' };
    const predict = (cells: SavedCell[]): MergeGrid => ({ sheetId: live.sheetId,
      values: withMergeCells(grid.values, cells, cell => cell.written),
      entered: withMergeCells(grid.entered, cells, cell => cell.written as EnteredCell) });
    const expected = predict(plan.cells);
    const projected = projectPreviewSheet(workbookBytes(expected.values, live.retrievedAt, live.sheetId), 'private', live.retrievedAt);
    const survivor = projected.contacts.find(contact => contact.id === plan.survivor);
    requireValue(survivor && (plan.business ? survivor.business : !isBusiness(survivor)),
      'The merge would change the surviving contact’s business classification. Nothing was written.', 'invalid_merge');
    const sheetIds = { selected: live.sheetId }, after = mergeAliasState(expected, pair);
    const before = mergeAliasState(predict(plan.cells.filter(cell => cell.row === 0)), pair);
    const mergeEntry = { ids: pair, before, after, guard: 'written-cells' as const };
    let recorded = false, outcome: Awaited<ReturnType<typeof writeAndRead>>;
    try {
      outcome = await writeAndRead(plan.cells, sheetIds, null, cell => cell.written, {
        width: live.width, merge: mergeEntry, state: 'after', beforeSend() {
          mergeLog.add({ at: now(), summary: plan.summary, sheetIds, cells: plan.cells, merge: mergeEntry });
          recorded = true;
        }
      });
    } catch (error) {
      if (!recorded || errorCode(error) === 'gwscli_not_launched') throw error;
      return { state: 'pending', message: 'The merge could not be checked. Open Recent saves to check for Undo before trying again.' };
    }
    const { applied, declined } = outcome;
    if (!applied) return { state: 'conflict', message: declined ?? 'Could not confirm the merge. Check your Sheet before trying again.',
      aliasRevision, mergedIds };
    syncedAt = now();
    return { state: 'saved', message: 'Rows merged and checked in your Sheet.', aliasRevision, mergedIds };
  }

  async function recentSaves() {
    const unconfirmed = mergeLog.entries.filter(entry => entry.state === 'undo-failed' || entry.state === 'undo-pending');
    const saved = mergeLog.entries.filter(entry => entry.state === 'saved');
    if (!saved.length) return { saves: saves.list(unconfirmed) };
    let confirmed: typeof saved;
    try {
      const live = await read(checkedGridId, true);
      rememberAliases(projectPreviewSheet(live.bytes, 'private', live.retrievedAt).sheet);
      confirmed = saved.filter(({ merge, cells }) => matchesMerge(live, cells, merge, 'after', cell => cell.written));
    } catch (error) {
      if (!unconfirmed.length) throw error;
      return { saves: saves.list(unconfirmed), message: 'Could not check other merges in your Sheet.' };
    }
    return { saves: saves.list([...unconfirmed, ...confirmed]) };
  }

  function householdForm({ creationId, openingContact }: { creationId?: unknown; openingContact?: unknown }) {
    requireValue(typeof creationId === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(creationId),
      'The household form could not be identified. Reopen it before saving.', 'invalid_household');
    requireValue(typeof openingContact === 'string' && openingContact.length > 0 && openingContact.length <= 200 &&
      openingContact.trim() === openingContact, 'Reopen the household from this person before saving.', 'invalid_household');
    return { id: creationId, openingContact };
  }

  async function editHousehold(body: unknown, form?: ReturnType<typeof householdForm>) {
    const edit = householdEdit(body);
    const newId = edit.householdId ?? (form && `hh-${form.id}`);
    requireValue(newId, 'The household form could not be identified. Reopen it before saving.', 'invalid_household');
    const { values, sheetId } = await read(checkedGridId);
    const table = readHouseholdTable();
    const plan = planHousehold(edit, values, table, { newId,
      newSheetId: crypto.randomInt(1_000_000, 2_000_000_000), contactRows: config.range.rows, openingContact: form?.openingContact });
    if (plan.kind === 'conflict')
      return { state: 'conflict', notWritten: true, message: plan.message, household: plan.current && shown(plan.current),
        ...(plan.moves ? { moves: plan.moves } : {}), ...(plan.unassigned?.length ? { unassigned: plan.unassigned } : {}) };
    if (plan.kind === 'unchanged') return { state: 'saved', message: 'Already saved in the Sheet.', household: plan.household };
    if (!canWrite) return { state: 'pending', message: 'The Sheet helper cannot save changes right now.', household: null };
    const sheetIds = { selected: sheetId, households: plan.addSheet?.sheetId ?? table?.sheetId };
    const { applied, moved, declined, selected, table: after } = await writeAndRead(plan.cells, sheetIds, plan.addSheet,
      cell => cell.written, undefined, false, read => undoMoved(plan.cells, cell => cell.written, read));
    if (moved) return { state: 'conflict', message: 'Sheet rows or columns moved during the save. Check the Sheet before retrying.' };
    const saved = readHouseholds(after ?? { sheetId: null, values: [] }, selected).get(plan.householdId);
    if (!applied || !saved || !sameHousehold(saved, plan.desired))
      return { state: 'conflict', message: declined ?? 'The Sheet does not show this change. Check the Sheet before retrying.',
        household: saved ? shown(saved) : null };
    saves.add({ at: now(), kind: 'household', summary: `Household ${plan.desired.name}`, cells: plan.cells,
      sheetIds: { selected: sheetId, households: sheetIds.households }, householdAliasTargets: plan.aliasTargets });
    return { state: 'saved', message: 'Saved to Sheet and read back.', household: shown(saved) };
  }

  function requireContactTarget(body: unknown) {
    const target = body as { spreadsheetId?: unknown; selectedTab?: unknown } | null;
    requireValue(target?.spreadsheetId === config.spreadsheetId && target.selectedTab === config.selectedTab,
      'The helper is connected to a different Sheet.', 'wrong_target');
  }

  // Adds an email or phone number to one person; only a confirmed write with matching read-back gets an Undo.
  async function addContactMethod(body: unknown) {
    requireContactTarget(body);
    const target = body as { selectedGridId?: unknown };
    const gridId = target.selectedGridId;
    requireValue(typeof gridId === 'number' && Number.isSafeInteger(gridId) && gridId >= 0 && gridId === checkedGridId,
      'The helper is connected to a different Sheet tab.', 'wrong_target');
    const add = contactMethodAdd(body);
    const { values, sheetId } = await read(gridId).catch(error => {
      if (errorCode(error) === 'sheet_grid_changed')
        throw new CollectionError('wrong_target', 'The helper is connected to a different Sheet tab.');
      throw error;
    });
    const plan = planContactMethodAdd(add, values, config.range.rows);
    if (plan.kind === 'conflict') return { state: 'conflict', notWritten: true, message: plan.message, contact: plan.current };
    if (plan.kind === 'unchanged') return { state: 'saved', message: contactMethodReadbackMessage(add, plan.current), contact: plan.current };
    if (!canWrite) return { state: 'pending', message: 'The Sheet helper cannot save changes right now.', contact: null as ContactMethods | null };
    const { applied, moved, declined, selected } = await writeAndRead(plan.cells, { selected: sheetId }, null,
      cell => cell.written, undefined, false, read => {
        const grid = read('selected');
        return ambiguousContactMethodHeaders(grid[0] ?? []) || !contactMethodRowHolds(grid, add.contactId, plan.row) ||
          undoMoved(plan.cells, cell => cell.written, read);
      });
    if (moved) return { state: 'conflict', message: 'Sheet rows or columns moved during the save. Another cell may have changed. Check your Sheet before trying again.',
      contact: null };
    const after = currentMethods(selected, add.contactId, plan.row);
    if (!after) return { state: 'conflict', message: declined ??
      'The contact changed during the save. Refresh and reopen the current contact before trying again.', contact: after };
    if (declined === GWSCLI_WRITE_APPROVAL) return { state: 'conflict', message: declined, contact: after };
    if (declined !== null || !applied || after.emails.join('\n') !== plan.desired.emails.join('\n') ||
      after.phones.join('\n') !== plan.desired.phones.join('\n'))
      return { state: 'conflict', message: contactMethodReadbackMessage(add, after),
        contact: after };
    const save = saves.add({ at: now(), kind: 'contact', summary: `Contact info for ${plan.name}`, cells: plan.cells,
      sheetIds: { selected: sheetId } });
    return { state: 'saved', message: 'Saved to your Sheet and read back.', contact: after, saveId: save.id };
  }

  async function createContact(body: unknown) {
    requireContactTarget(body);
    const live = await read(checkedGridId, true);
    const plan = planCreateContact(body, live.values, exactGrid(live).entered, config.range.rows);
    if (plan.kind === 'conflict') return { state: 'conflict', message: plan.message };
    const contact = { ...plan.contact, key: JSON.stringify(['google-sheets', `sheet:${hash(config.spreadsheetId)}`, 'identity', plan.contact.id]) };
    const id = plan.contact.id;
    const previous = saves.getCreated(id);
    if (previous?.state === 'undone')
      return { state: 'conflict', message: 'This save was undone. Choose a tag again to start a new save.' };
    if (plan.kind === 'unchanged') {
      const pending = pendingCreates.get(id);
      const save = previous ?? (pending?.sheetIds.selected === live.sheetId &&
        createdRowUnchanged(pending, exactGrid(live).entered, live.values) ? saves.add(pending) : undefined);
      pendingCreates.delete(id);
      rememberCreated(contact, body);
      return { state: 'saved', message: 'Already saved in the Sheet.', contact, saveId: save?.id };
    }
    if (!canWrite) return { state: 'pending', message: 'The Sheet helper cannot save changes right now.' };
    requireValue(plan.cells.every(cell => cell.column < config.range.columns),
      'The Sheet range has no room for the contact columns.', 'invalid_contact');
    const sheetIds = { selected: live.sheetId };
    const entry = { at: now(), kind: 'created-contact' as const, summary: `Added ${plan.contact.name}`, cells: plan.cells, sheetIds };
    const outcome = await writeAndRead(plan.cells, sheetIds, null, cell => cell.written, {
      width: live.width, height: live.height, beforeSend: () => {
        requireValue(pendingCreates.has(id) || pendingCreates.size < MAX_SAVES,
          'Too many contact saves are awaiting read-back. Retry an earlier save first.', 'invalid_contact');
        pendingCreates.set(id, entry);
      }
    });
    if (!outcome.applied) return { state: 'pending', message: outcome.declined ??
      'The new contact could not be checked. Retry this save.' };
    pendingCreates.delete(id);
    const save = saves.add(entry);
    syncedAt = now();
    rememberCreated(contact, body);
    return { state: 'saved', message: 'Added to your Sheet.', contact, saveId: save.id };
  }

  async function undo(body: unknown) {
    const id = (body as { id?: unknown } | null)?.id;
    const entry = saves.get(id) ?? mergeLog.entries.find(save => save.id === id);
    if (!entry) return { state: 'conflict', message: 'This save is no longer listed.' };
    if (entry.state !== 'saved') return { state: 'conflict', message: entry.message ?? 'This save cannot be undone.' };
    if (!canWrite) return { state: 'pending', message: 'The Sheet helper cannot save changes right now.' };
    const created = entry.kind === 'created-contact';
    const selected = await read(checkedGridId, created || entry.merge !== undefined);
    const table = entry.sheetIds.households !== undefined || entry.cells.some(cell => cell.tab === 'households') ? readHouseholdTable() : null;
    if (selected.sheetId !== entry.sheetIds.selected || entry.sheetIds.households !== undefined && table?.sheetId !== entry.sheetIds.households)
      return { state: 'conflict', message: 'The Sheet tab was replaced since this save. Nothing was undone.' };
    if (entry.merge && !matchesMerge(selected, entry.cells, entry.merge, 'after', cell => cell.written))
      return { state: 'conflict', message: 'The Sheet rows or their linked duplicates changed. Nothing was undone.' };
    if (created && !createdRowUnchanged(entry, exactGrid(selected).entered, selected.values))
      return { state: 'conflict', message: 'The new contact row has changed. Nothing was undone.' };
    const marker = selected.values[0].indexOf(MERGED_INTO_COLUMN);
    if (!entry.merge && (marker >= 0 || entry.householdAliasTargets?.size)) {
      const tags = selected.values[0].indexOf(FRIENDSHIP_TAGS_COLUMN);
      // Unreadable tags do not affect alias topology or the exact cells guarded by undoPlan.
      const aliasBytes = entry.kind === 'tags' && tags >= 0
        ? workbookBytes(selected.values.map((row, index) => index === 0 ? row :
          row.map((cell, column) => column === tags ? '' : cell)), selected.retrievedAt, selected.sheetId)
        : selected.bytes;
      const aliases = projectPreviewSheet(aliasBytes, 'private', selected.retrievedAt).sheet.aliases ?? [];
      const currentTargets = new Map(aliases.map(({ id, targetId }) => [id, targetId]));
      const touched = new Set(entry.cells.flatMap(cell => cell.tab === 'selected' && cell.key ? [cell.key.value] : []));
      if ([...touched].some(id => currentTargets.get(id) !== entry.householdAliasTargets?.get(id)) ||
        mergeLog.entries.some(save => save.at > entry.at && save.merge.ids.some(id => touched.has(id)) &&
          aliases.some(alias => save.merge.ids.includes(alias.id))))
        return { state: 'conflict', message: 'A row in this save has since been merged. Undo the merge first.' };
    }
    const plan = undoPlan(entry, tab => tab === 'selected' ? selected.values : table?.values ?? []);
    if (!plan.ok) return { state: 'conflict', message: (plan as { message: string }).message };
    if (entry.kind === 'household' && table && !householdUndoPreservesMembership(table, selected.values, plan.cells))
      return { state: 'conflict', message: 'Undo would change other household memberships. Nothing was undone.' };
    let recorded = false, outcome: Awaited<ReturnType<typeof writeAndRead>>;
    try {
      outcome = await writeAndRead(plan.cells, entry.sheetIds, null, cell => cell.prior,
        entry.merge ? { width: selected.width, merge: entry.merge, state: 'before', beforeSend() {
          try { mergeLog.setUndoState(entry.id, 'undo-pending'); }
          catch { throw new CollectionError('invalid_merge', 'Could not update the private Sheet merge log. Nothing was undone.'); }
          recorded = true;
        } } : created ? { width: selected.width } : undefined, entry.kind === 'tags',
        read => undoMoved(plan.cells, cell => cell.prior, read));
    } catch (error) {
      if (!recorded) throw error;
      if (errorCode(error) === 'gwscli_not_launched') {
        try { mergeLog.setUndoState(entry.id, 'saved'); }
        catch {
          return { state: 'conflict', message: 'Nothing was undone, but the private Sheet merge log could not be reset.' };
        }
        throw error;
      }
      return { state: 'pending', message: UNDO_PENDING_MESSAGE };
    }
    const { applied: written, moved, declined, selected: restored, retrievedAt, entered } = outcome;
    // A write that may have landed on another contact is never reported as undone or retried; its receipt holds every prior value.
    const applied = written && !moved;
    const message = moved ? UNDO_MOVED_MESSAGE : applied ? 'Undone and read back.' : entry.merge ? UNDO_PENDING_MESSAGE :
      declined ?? 'The Sheet does not show the undo. Check the Sheet.';
    if (entry.merge && (moved || applied)) {
      try { mergeLog.setUndoState(entry.id, moved ? 'undo-failed' : 'undone'); }
      catch { console.error('Could not finalize the private Sheet merge Undo log. Undo remains blocked.'); }
    } else if (!entry.merge) {
      entry.state = applied ? 'undone' : 'undo-failed';
      entry.message = message;
    }
    const removedContactId = applied && created ? entry.cells.find(cell => cell.key)?.key?.value : undefined;
    if (typeof removedContactId === 'string') createdRows.delete(removedContactId);
    let restoredTags: { savedAt: string; contacts: { contactId: string;
      current: (Omit<ReturnType<typeof currentOf>, 'tags'> & { tags?: string[] }) | null }[] } | undefined;
    if (applied && entry.kind === 'tags') {
      const ids = new Set(entry.cells.flatMap(cell => cell.key ? [cell.key.value] : []));
      const rows = currentRows(restored, entered, ids);
      restoredTags = { savedAt: retrievedAt, contacts: [...ids].map(contactId => {
        const row = rows.get(contactId);
        return { contactId, current: row ? { ...(row.tags ? { tags: row.tags } : {}),
          ...(row.statusColumn ? currentStatusOf(row) : {}) } : null };
      }) };
    }
    return { state: applied ? 'saved' : 'conflict', message, ...(entry.merge ? { aliasRevision, mergedIds } : {}),
      ...(restoredTags ? { restoredTags } : {}),
      ...(applied && created ? { removedContactId } : {}) };
  }

  const session = dependencies.session;
  const token = session?.token ?? dependencies.token ?? crypto.randomBytes(32).toString('base64url');
  let householdGeneration = crypto.randomUUID();
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>) => { const next = queue.then(task, task); queue = next.catch(() => {}); return next; };
  const tokenBytes = Buffer.from(token);
  // Node decodes header values as latin1; compare those exact bytes so no header can make timingSafeEqual throw.
  const validToken = (value: unknown) => {
    if (typeof value !== 'string') return false;
    const bytes = Buffer.from(value, 'latin1');
    return bytes.length === tokenBytes.length && crypto.timingSafeEqual(bytes, tokenBytes);
  };

  // Published pages are read-only and served only by exact allowlisted name, to the helper's own host, and never into another
  // site's frame. Top-level navigation is always allowed (it cannot read the response); other cross-site requests are refused.
  // With browser pairing, pages need the session cookie; `/` opens the home page and `/pair` spends a one-time link.
  function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, port: number, url: string) {
    const pathname = url.split('?')[0];
    const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN',
      'referrer-policy': 'no-referrer' };
    const plain = (status: number) => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', ...headers });
      res.end(status === 404 ? 'Not found' : status === 401 ? 'Not connected' : 'Forbidden');
    };
    const site = req.headers['sec-fetch-site'];
    if (req.headers.host !== `127.0.0.1:${port}` ||
      !isNavigation(req) && site !== undefined && site !== 'none' && site !== 'same-origin') {
      plain(403); return;
    }
    if (pathname === '/') {
      res.writeHead(302, { location: '/dashboard.html', ...headers });
      res.end();
      return;
    }
    if (session && pathname === PAIR_PATH) {
      const code = new URLSearchParams(url.slice(pathname.length)).get('code');
      if (req.method === 'GET' && session.redeem(code)) {
        res.writeHead(303, { location: '/dashboard.html', 'set-cookie': session.cookie(), ...headers });
        res.end();
      } else pairingPage(res, 403, 'This connection link was already used or has expired.');
      return;
    }
    // Pages by exact name; linked photos only as `photos/<plain name>.png|.jpg|.webp`, the names the publish step writes.
    const photo = /^\/photos\/([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(png|jpg|webp))$/.exec(pathname);
    const name = photo ? `photos/${photo[1]}` : pathname.slice(1);
    if (!photo && !TRIAGE_SYNC_PAGES.includes(name)) { plain(404); return; }
    if (session && !session.paired(req)) {
      if (photo) plain(401); else pairingPage(res, 401, 'This browser isn\u2019t connected to Heartbeat yet.');
      return;
    }
    let bytes: Buffer;
    try {
      bytes = readPrivateFile(path.join(path.dirname(path.resolve(config.triageFile)), name), MAX_PAGE_BYTES,
        'Published page unavailable.');
    } catch { plain(404); return; }
    if (!photo) {
      const html = bytes.toString('utf8'), faithPage = name === 'triage.html' ? html : withFaithData(html, faithData());
      // Christian status in new rows goes only where the page already carries private status.
      const rows = [...createdRows.values()].map(row => faithPage !== html || name === 'triage.html' ? row :
        Object.fromEntries(Object.entries(row).filter(([field]) => field !== 'christianStatus')));
      bytes = Buffer.from(withHelperUI(withCreatedContacts(faithPage, rows)));
    }
    const type = photo ? ({ png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as Record<string, string>)[photo[2]] :
      'text/html; charset=utf-8';
    res.writeHead(200, { 'content-type': type, 'content-length': bytes.length, ...headers,
      'content-security-policy': "frame-ancestors 'self'", 'cross-origin-resource-policy': 'same-origin' });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  }

  function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const port = (server.address() as { port: number }).port;
    const pathname = (req.url ?? '').split('?')[0];
    if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/v1/')) {
      serveStatic(req, res, port, req.url ?? '');
      return;
    }
    const origin = req.headers.origin;
    const host = req.headers.host === `127.0.0.1:${port}`;
    const allowed = host && typeof origin === 'string' && origins.has(origin);
    // Pages served above call the API same-origin: browsers send their own Origin on POST and none on GET.
    const sameOrigin = host && (origin === `http://127.0.0.1:${port}` ||
      origin === undefined && req.headers['sec-fetch-site'] === 'same-origin');
    const cors = allowed ? { 'access-control-allow-origin': origin } : {};
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', vary: 'Origin',
        ...cors, 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(value));
    };
    if (!allowed && !sameOrigin) { send(403, { error: 'forbidden' }); return; }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers': `content-type, ${TRIAGE_SYNC_TOKEN_HEADER}, ${TRIAGE_SYNC_COLUMN_APPROVAL_HEADER}`,
        'access-control-allow-private-network': 'true',
        'access-control-max-age': '600', vary: 'Origin' });
      res.end();
      return;
    }
    // A paired browser's own pages need no key; every other caller (including other allowed origins) still sends it.
    if (!validToken(req.headers[TRIAGE_SYNC_TOKEN_HEADER]) && !(sameOrigin && session?.paired(req))) {
      send(401, { error: 'token' });
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && req.url === '/v1/status') {
      send(200, { kind: 'heartbeat-triage-sync', spreadsheetId: config.spreadsheetId, selectedTab: config.selectedTab,
        writes: canWrite, syncedAt, ...(sameOrigin && aliasRevision ? { aliasRevision, mergedIds } : {}) });
      return;
    }
    // Owner edits are made only on the helper's own pages, never by another origin.
    if (url.pathname === EDIT_STORE_PATH || url.pathname === EDIT_STORE_IMPORT_PATH) {
      if (!sameOrigin) { send(403, { error: 'forbidden' }); return; }
      const store = edits;
      if (!store) { send(404, { error: 'not_found' }); return; }
      if (req.method === 'GET' && url.pathname === EDIT_STORE_PATH) {
        const since = url.searchParams.get('since');
        send(200, { kind: 'heartbeat-edits', importVersion: EDIT_STORE_IMPORT_VERSION,
          ...(since === null ? store.snapshot() : store.since(Number(since))) });
        return;
      }
      if (req.method !== 'POST') { send(404, { error: 'not_found' }); return; }
      const importing = url.pathname === EDIT_STORE_IMPORT_PATH;
      const generation = listenerGeneration;
      readBody(importing ? EDIT_STORE_MAX_IMPORT_BYTES : 2 * EDIT_STORE_MAX_VALUE_BYTES + 4096, body => {
        // A closing listener can release its port and restart before old request bodies finish.
        if (!server.listening || generation !== listenerGeneration) { send(503, { error: 'edit_failed' }); return; }
        try {
          const value = body as Record<string, unknown>;
          requireValue(value !== null && typeof value === 'object', 'Invalid edit.', 'invalid_changes');
          if (importing) {
            const result = store.import(value.source, value.entries, value.requireComplete === undefined ? true : value.requireComplete);
            // Older pages cannot handle partial results. A failed response keeps their browser storage intact.
            send(value.requireComplete === undefined && result.skipped ? 409 : 200, result);
            return;
          }
          const result = store.write(value.key, value.value, value.expected);
          send(result.ok ? 200 : 409, result);
        } catch (error) {
          const code = errorCode(error);
          send(code === 'invalid_changes' ? 400 : code === 'too_large' ? 413 : 500,
            { error: ['invalid_changes', 'too_large'].includes(code) ? code : 'edit_failed' });
        }
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/saves') {
      serial(recentSaves).then(value => send(200, value), () => send(500, { error: 'sync_failed',
        message: 'The Sheet could not be checked for Recent saves. Try again when it is reachable.' }));
      return;
    }
    if (url.pathname.startsWith('/v1/sheet-merges/') && !sameOrigin) { send(403, { error: 'forbidden' }); return; }
    if (req.url === '/v1/households/check' || req.url === '/v1/households/commit' || req.url === '/v1/contact-methods' ||
      req.url === '/v1/contacts/create') {
      if (!sameOrigin) { send(403, { error: 'forbidden' }); return; }
    }
    if (req.method === 'GET' && req.url === '/v1/households/check') {
      send(200, { generation: householdGeneration, spreadsheetId: config.spreadsheetId, selectedTab: config.selectedTab });
      return;
    }
    const householdQuery = req.method === 'GET' ? /^\/v1\/households(?:\?contact=([^&]{1,400}))?$/.exec(req.url ?? '') : null;
    if (householdQuery) {
      let contact: string | null = null;
      try { contact = householdQuery[1] === undefined ? null : decodeURIComponent(householdQuery[1]); }
      catch { send(400, { error: 'invalid_household' }); return; }
      serial(() => households(contact)).then(value => send(200, value), () => send(500, { error: 'sync_failed' }));
      return;
    }
    const approval = req.headers[TRIAGE_SYNC_COLUMN_APPROVAL_HEADER];
    const routes: Record<string, (body: unknown) => Promise<unknown>> = {
      '/v1/changes': async body => {
        requireValue(!Array.isArray(approval), 'Invalid column approval.', 'invalid_changes');
        requireValue(approval === undefined || /^[\w-]{43}$/.test(approval), 'Invalid column approval.', 'invalid_changes');
        return { results: await sync(body, approval) };
      },
      '/v1/households': body => {
        const request = body as { creationId?: unknown; openingContact?: unknown; edit?: unknown } | null;
        return request && Object.hasOwn(request, 'edit') ?
          editHousehold(request.edit, householdForm(request)) : editHousehold(body);
      },
      '/v1/contact-methods': addContactMethod,
      '/v1/contacts/create': createContact,
      '/v1/households/check': async body => {
        const target = body as { spreadsheetId?: unknown; selectedTab?: unknown } | null;
        requireValue(target?.spreadsheetId === config.spreadsheetId && target.selectedTab === config.selectedTab,
          'The helper is connected to a different Sheet.', 'wrong_target');
        // Invalidate requests that have not joined the queue; earlier writes have already finished.
        householdGeneration = crypto.randomUUID();
        await households(null);
        return { checked: true };
      },
      '/v1/households/commit': async body => {
        const request = body as { generation?: unknown; creationId?: unknown; openingContact?: unknown; edit?: unknown } | null;
        if (request?.generation !== householdGeneration) return { state: 'conflict', notWritten: true,
          message: 'The helper restarted or another household action came first. This edit was not sent.' };
        const form = householdForm(request);
        householdGeneration = crypto.randomUUID();
        return editHousehold(request.edit, form);
      },
      '/v1/saves/undo': undo,
      '/v1/sheet-merges/review': body => merge(body, false),
      '/v1/sheet-merges/commit': body => merge(body, true)
    };
    const route = req.method === 'POST' && Object.hasOwn(routes, req.url ?? '') ? routes[req.url] : null;
    if (!route) { send(404, { error: 'not_found' }); return; }
    readBody(TRIAGE_SYNC_MAX_BODY_BYTES, body => {
      serial(() => route(body)).then(value => send(200, value), error => {
        const code = errorCode(error);
        const explained = ['invalid_household', 'invalid_contact', 'invalid_merge'].includes(code);
        const client = explained || ['invalid_changes', 'wrong_target', 'invalid_input'].includes(code);
        send(client ? 400 : 500, { error: client ? code : 'sync_failed', ...(explained && error instanceof Error ?
          { message: error.message } : {}) });
      });
    });

    function readBody(limit: number, then: (body: unknown) => void) {
      if (!String(req.headers['content-type']).startsWith('application/json')) { send(415, { error: 'content_type' }); return; }
      const chunks: Buffer[] = [];
      let size = 0, refused = false;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit && !refused) { refused = true; send(413, { error: 'too_large' }); req.destroy(); }
        else if (!refused) chunks.push(chunk);
      });
      req.on('end', () => {
        if (refused) return;
        let body: unknown;
        try { body = decodeJSON(Buffer.concat(chunks), 'Request body'); }
        catch { send(400, { error: req.url === '/v1/changes' || url.pathname.startsWith(EDIT_STORE_PATH) ? 'invalid_changes' : 'invalid_input' }); return; }
        then(body);
      });
    }
  }
  // No request, however malformed, may stop the helper.
  const server = http.createServer((req, res) => {
    try { handle(req, res); }
    catch {
      if (res.headersSent) res.destroy();
      else { res.writeHead(500, { 'content-type': 'application/json', vary: 'Origin' }); res.end('{"error":"sync_failed"}'); }
    }
  });

  return {
    token, mode, server, check, sync: (body: unknown) => serial(() => sync(body)),
    listen: () => new Promise<number>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        listenerGeneration++;
        try {
          // The fixed loopback listener owns the journal; compact only after winning the bind.
          if (!dependencies.edits && config.editStoreFile) edits = openEditStore(config.editStoreFile);
        } catch (error) {
          server.close(() => reject(error));
          return;
        }
        resolve((server.address() as { port: number }).port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      try { server.listen(dependencies.port ?? TRIAGE_SYNC_PORT, '127.0.0.1'); }
      catch (error) {
        server.off('error', onError);
        server.off('listening', onListening);
        reject(error);
      }
    }),
    close: () => new Promise<void>(resolve => server.close(() => resolve()))
  };
}

const USAGE = `Usage: ${TRIAGE_SYNC_COMMAND}`;
// The background service passes a private file holding its key and cookie secret, so both survive restarts.
function loadSecrets(file: string): HelperSecrets {
  const value = decodeJSON(readPrivateFile(file, MAX_CONFIG_BYTES, 'Choose the private helper service file.'), 'Helper service file');
  requireValue(validSecrets(value), 'The helper service file has no valid key.', 'invalid_input');
  return { token: value.token, cookieSecret: value.cookieSecret };
}
export function main() {
  return runCLI(async () => {
    const args = process.argv.slice(2);
    requireValue(args.length === 2 || args.length === 4, USAGE, 'invalid_arguments');
    const { flags } = flagPairs(args, ['--config', '--secrets'], { invalid: USAGE, unknownFlag: USAGE, code: 'invalid_arguments' });
    requireValue(flags.has('--config'), USAGE, 'invalid_arguments');
    const config = loadConfig(flags.get('--config'));
    const service = flags.has('--secrets');
    const helper = createTriageSync(config, service ? { session: createHelperSession(loadSecrets(flags.get('--secrets'))) } : {});
    helper.check();
    try { await helper.listen(); }
    catch (error) {
      if (errorCode(error) !== 'EADDRINUSE') throw error;
      throw new CollectionError('port_in_use',
        `Port ${TRIAGE_SYNC_PORT} is in use; another triage sync helper may already be running.`);
    }
    if (service) process.stdout.write(`${new Date().toISOString()} Heartbeat Sheet helper is running at ` +
      `http://127.0.0.1:${TRIAGE_SYNC_PORT}/ (${helper.mode === 'single-writer' ? 'saves to the Sheet' : 'Sheet writes off'}).\n`);
    else {
      const link = `http://127.0.0.1:${TRIAGE_SYNC_PORT}/triage.html#${TRIAGE_SYNC_FRAGMENT}=${helper.token}`;
      process.stdout.write(`Heartbeat triage sync is listening on 127.0.0.1:${TRIAGE_SYNC_PORT} for one Sheet tab.\n` +
        `Open triage from this link so it can save to your Sheet (the helper serves the published pages read-only):\n${link}\n` +
        `If the page opens without the key, paste this key into its Sheet sync box: ${helper.token}\n` +
        `Drafts and review choices are kept in ${config.editStoreFile}. For earlier drafts in read-only copies, choose Move to Heartbeat.\n` +
        (helper.mode === 'single-writer' ? 'Changes are read back after each batch. ' +
          `Prior cell values are kept in ${config.receiptFile}.\n` :
          'Sheet writes are turned off: triage checks each change against the Sheet and keeps it as a local draft.\n') +
        'To run without this window, install the background helper: npm run contacts:sheet-helper -- install --config "<private triage-sync.json>"\n' +
        'Press Ctrl+C to stop.\n');
    }
    await new Promise<void>(resolve => {
      const stop = () => { void helper.close().then(resolve); };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return 0;
  }, error => {
    const code = errorCode(error) ?? 'triage_sync_failed';
    process.stderr.write(code === 'gwscli_not_ready' ?
      'Triage sync did not start: gwscli is not signed in or cannot read this Sheet. Sign in with gwscli yourself, then start ' +
      'the helper again. Heartbeat never handles your Google credentials.\n' :
      `Triage sync did not start (${code}): ${error instanceof Error ? error.message : 'unknown error'} Nothing was written.\n`);
    return 1;
  });
}
if (require.main === module) main();

export { loadConfig, writeGwscli };
export type { SyncConfig };
