import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { object, text, requireValue, hash, decodeJSON, readPrivateFile, runCLI, flagPairs, errorCode,
  CollectionError } from '../core/lib.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, isFormattedChristianStatus, isLegacyChristianStatus, parseChristianStatus,
  parseFriendshipTags } from '../model/sheet-tables.ts';
import { TRIAGE_SYNC_PORT, TRIAGE_SYNC_TOKEN_HEADER, TRIAGE_SYNC_FRAGMENT, TRIAGE_SYNC_MAX_CHANGES, TRIAGE_SYNC_MAX_BODY_BYTES,
  TRIAGE_SYNC_COMMAND, TRIAGE_SYNC_PAGES, EDIT_STORE_PATH, EDIT_STORE_IMPORT_PATH, EDIT_STORE_MAX_IMPORT_BYTES,
  EDIT_STORE_MAX_VALUE_BYTES } from '../model/triage-sync-protocol.ts';
import { planFriendshipTags, friendshipTagReadback } from './friendship-tags.ts';
import { openEditStore, EDIT_STORE_FILE, type EditStore } from './edit-store.ts';

// Whether the helper may write. `report-only` plans every change against a fresh read and reports it pending; `single-writer`
// also writes the planned cells and reads them back. An edit between the fresh read and the approved write can be
// overwritten, so every write first records the prior cell values in a private receipt.
export type WriteMode = 'report-only' | 'single-writer';
export const WRITE_MODE: WriteMode = 'single-writer';
export const RECEIPT_FILE = 'triage-sync-receipts.jsonl';

const MAX_CONFIG_BYTES = 64 * 1024, MAX_SHEET_BYTES = 10 * 1024 * 1024, MAX_PAGE_BYTES = 64 * 1024 * 1024;
const READ_ATTEMPTS = 3, TIMEOUT_MS = 60000;
const WRITE_TIMEOUT_MS = 5 * TIMEOUT_MS, COMMAND_LINE_LIMIT = 30000;
// gwscli takes one hierarchical dot path per repeated --fields flag; it rejects Google's parenthesized field-mask syntax.
const GRID_FIELDS = ['sheets.properties.sheetId', 'sheets.properties.title', 'sheets.properties.gridProperties.columnCount',
  'sheets.properties.gridProperties.rowCount'];
export const READ_FIELDS = [...GRID_FIELDS, 'sheets.data.startRow',
  'sheets.data.startColumn', 'sheets.data.rowData.values.effectiveValue', 'sheets.data.rowData.values.formattedValue'];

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
type FinalWriteCheck = () => Promise<void>;
interface Dependencies {
  execute?: Execute; now?: () => string; sleep?: (ms: number) => Promise<void>; token?: string; port?: number; mode?: WriteMode;
  receipt?: Receipt; write?: (args: string[], beforeApproval?: FinalWriteCheck) => Promise<void>; edits?: EditStore;
  approveStatusColumn?: (tab: string) => Promise<boolean>;
}
type CardState = 'saved' | 'pending' | 'conflict' | 'retry' | 'not-sent' | 'next-batch';
interface CardResult { contactId: string; state: CardState; message: string; requiresReview?: true;
  observedAt?: number; notWritten?: true; businessBlocked?: true; retryOnReconnect?: true;
  current?: { tags?: string[]; christianStatus?: boolean; christianStatusNative?: boolean } }
interface Change { contactId: string; before: string[]; after: string[]; inheritedAfter?: string[];
  christianStatus?: { before: boolean; after: boolean; onlyIfBlank?: true; expectedTags?: string[] };
  notBusiness?: true; verifyOnly?: true }

function hasDefaultBasis(change: Change, tags: string[], beforeWrite = false): boolean {
  const expected = change.christianStatus?.expectedTags;
  return !expected || sameTags(tags, beforeWrite || sameTags(change.before, change.after) ? expected : change.after);
}

const cliEnv = () => ({ ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' });

function executeGwscli(executable: string, args: string[], limits: { timeoutMs: number; maxBytes: number }): Buffer {
  const result = spawnSync(executable, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    timeout: limits.timeoutMs, maxBuffer: limits.maxBytes, env: cliEnv() });
  requireValue(!result.error && result.status === 0 && result.signal === null && result.stderr.length === 0,
    'Official gwscli call failed or reported a prompt or warning.', 'gwscli_failed');
  return result.stdout;
}

async function terminalQuestion(prompt: string, signal: AbortSignal): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  try { return await terminal.question(prompt, { signal }); }
  catch (error) {
    if (['ABORT_ERR', 'ERR_USE_AFTER_CLOSE'].includes(errorCode(error))) return '';
    throw error;
  } finally { terminal.close(); }
}

export async function writeGwscli(executable: string, args: string[], beforeApproval?: FinalWriteCheck, ask = terminalQuestion): Promise<void> {
  process.stderr.write('If gwscli prompts, approve or decline the pending Sheet batch here.\n');
  const child = spawn(executable, args, { shell: false, timeout: WRITE_TIMEOUT_MS, env: cliEnv(),
    stdio: beforeApproval ? ['pipe', 'inherit', 'pipe'] : 'inherit' });
  const ended = new AbortController();
  let invalidated = false, approved = false;
  const { stdin, stderr } = child;
  if (beforeApproval && stdin && stderr) {
    let tail = '', prompting = false;
    stdin.on('error', () => {
      process.stderr.write('The Sheet approval could not be sent to gwscli.\n');
      child.kill();
    });
    stderr.setEncoding('utf8').on('data', (chunk: string) => {
      process.stderr.write(chunk);
      tail = (tail + chunk).slice(-4096);
      // Forward only a user's one-time choice, after the documented gwscli prompt and a fresh Sheet read.
      const options = /\(Options:([^\r\n]+)\):?[ \t\r\n]*$/.exec(tail)?.[1];
      if (prompting || stdin.writableEnded || !options || !/Allow once|ALLOW_ONCE/.test(options) ||
        !/Don't allow|DENY_ONCE/.test(options)) return;
      tail = '';
      prompting = true;
      void (async () => {
        try {
          const choice = await ask('\nType ALLOW_ONCE to approve this batch, or Enter to decline: ', ended.signal);
          if (ended.signal.aborted) return;
          if (choice.trim() !== 'ALLOW_ONCE') { stdin.end('DENY_ONCE\n'); return; }
          try { await beforeApproval(); }
          catch {
            invalidated = true;
            if (!ended.signal.aborted) stdin.end('DENY_ONCE\n');
            return;
          }
          if (!ended.signal.aborted) { approved = true; stdin.write('ALLOW_ONCE\n'); }
        } catch {
          if (!ended.signal.aborted) {
            process.stderr.write('Could not read Sheet approval. The pending request will not be approved.\n');
            stdin.end();
          }
        } finally { prompting = false; }
      })();
    });
  }
  const status = await new Promise<number | null>((resolve, reject) => {
    child.once('error', error => reject(child.pid === undefined
      ? new CollectionError('gwscli_not_launched', 'Official gwscli could not start.') : error));
    child.once('close', resolve);
  }).finally(() => ended.abort());
  if (status !== 0 && invalidated && !approved)
    throw new CollectionError('gwscli_approval_stale', 'The Sheet changed while approval was pending.');
  requireValue(status === 0, 'gwscli did not confirm the write.', 'gwscli_not_sent');
}

async function approveStatusColumn(tab: string): Promise<boolean> {
  const answer = await terminalQuestion(`Add the christian_status column to ${JSON.stringify(tab)} and save this batch? [y/N] `,
    AbortSignal.timeout(WRITE_TIMEOUT_MS));
  return /^y(?:es)?$/i.test(answer.trim());
}

function exactWebOrigin(origin: unknown): boolean {
  if (typeof origin !== 'string' || origin.length > 512) return false;
  try {
    const url = new URL(origin);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === origin;
  } catch { return false; }
}

function loadConfig(file: string): SyncConfig {
  const value = decodeJSON(readPrivateFile(file, MAX_CONFIG_BYTES, 'Choose a bounded, non-redirected private config.'),
    'Triage sync config');
  object(value, ['schemaVersion', 'dataClass', 'kind', 'sheetFile', 'triageFile', 'range', 'cli', 'allowedOrigins'], 'Triage sync config');
  requireValue(value.schemaVersion === 1 && value.dataClass === 'private' && value.kind === 'triage-sync-config',
    'Invalid triage sync config.');
  const allowedOrigins = value.allowedOrigins === undefined ? [] : value.allowedOrigins;
  requireValue(Array.isArray(allowedOrigins) && allowedOrigins.length <= 16 && allowedOrigins.every(exactWebOrigin),
    'allowedOrigins must list exact HTTP(S) origins, without paths or wildcards.');
  const sheetBytes = readPrivateFile(text(value.sheetFile, 'saved Sheet snapshot'), MAX_SHEET_BYTES,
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
  return { sheetBytes, spreadsheetId: sheet.spreadsheetId, selectedTab: sheet.selectedTab, triageFile, allowedOrigins,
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
      (status.onlyIfBlank === undefined ? status.expectedTags === undefined :
        status.onlyIfBlank === true && !status.before && status.after && Array.isArray(status.expectedTags)),
    'Christian status changes must be distinct booleans; defaults need the Sheet tag baseline.', 'invalid_changes');
    return { contactId: c.contactId, before: parseFriendshipTags(c.before), after: parseFriendshipTags(c.after),
      ...(Array.isArray(c.inheritedAfter) ? { inheritedAfter: c.inheritedAfter as string[] } : {}),
      ...(c.notBusiness === true ? { notBusiness: true as const } : {}),
      ...(c.verifyOnly === true ? { verifyOnly: true } : {}),
      ...(status ? { christianStatus: { before: status.before as boolean, after: status.after as boolean,
        ...(status.onlyIfBlank === true ? { onlyIfBlank: true as const, expectedTags: parseFriendshipTags(status.expectedTags) } : {}) } } : {}) };
  });
}

const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((tag, index) => tag === b[index]);

// Current explicit tags and status cell for each stable Contact ID in a fresh read.
function currentRows(values: unknown[][]) {
  const headers = values[0], id = headers.indexOf('Contact ID');
  const tags = headers.indexOf(FRIENDSHIP_TAGS_COLUMN), status = headers.indexOf(CHRISTIAN_STATUS_COLUMN);
  const rows = new Map<string, { tags: string[]; tagsNative: boolean; status: unknown; statusColumn: boolean }>();
  for (const cells of values.slice(1)) {
    if (typeof cells[id] !== 'string' || cells[id] === '') continue;
    rows.set(cells[id] as string, { tags: tags < 0 ? [] : parseFriendshipTags(cells[tags]),
      tagsNative: tags >= 0, status: status < 0 ? '' : cells[status] ?? '', statusColumn: status >= 0 });
  }
  return rows;
}
const currentOf = (row: { tags: string[]; status: unknown }) => ({ tags: row.tags,
  christianStatus: isStatusCell(row.status) || isFormattedChristianStatus(row.status) ? parseChristianStatus(row.status) : false,
  christianStatusNative: typeof row.status === 'boolean' });
const isStatusCell = (value: unknown) => value === '' || typeof value === 'boolean' || isLegacyChristianStatus(value);

function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}

const plannedWidth = (plan: ReturnType<typeof planFriendshipTags>) =>
  Math.max(plan.columnIndex ?? -1, plan.christianStatus?.columnIndex ?? -1) + 1;

// Only header cells of the two triage columns and their planned cells may ever be written.
function writeArgs(plan: ReturnType<typeof planFriendshipTags>, config: SyncConfig, sheetId: number, gridWidth: number) {
  const prefix = `'${config.selectedTab.replace(/'/g, "''")}'!`;
  const args = ['sheets', 'update_spreadsheet', `--spreadsheetId=${config.spreadsheetId}`];
  const width = plannedWidth(plan);
  if (width > gridWidth)
    args.push(`--requests=${JSON.stringify({ appendDimension: { sheetId, dimension: 'COLUMNS', length: width - gridWidth } })}`);
  const add = (range: string, value: unknown, columnIndex: number, header: boolean) => {
    const match = range.startsWith(prefix) ? /^([A-Z]+)([1-9]\d*)$/.exec(range.slice(prefix.length)) : null;
    requireValue(match !== null && match[1] === columnName(columnIndex) && (match[2] === '1') === header &&
      Number(match[2]) <= config.range.rows && columnIndex < config.range.columns &&
      (typeof value === 'string' || typeof value === 'boolean'),
      'A planned write left the triage columns.', 'unsafe_write');
    const start = { sheetId, rowIndex: Number(match[2]) - 1, columnIndex };
    const userEnteredValue = typeof value === 'boolean' ? { boolValue: value } : { stringValue: value };
    args.push(`--requests=${JSON.stringify({ updateCells: { start, fields: 'userEnteredValue',
      rows: [{ values: [{ userEnteredValue }] }] } })}`);
  };
  if (plan.updates.length) {
    if (plan.header.expected === '') add(plan.header.range, plan.header.value, plan.columnIndex, true);
    for (const update of plan.updates) add(update.range, update.value, plan.columnIndex, false);
  }
  const status = plan.christianStatus;
  if (status) {
    if (status.header.expected === '') add(status.header.range, status.header.value, status.columnIndex, true);
    for (const update of status.updates) add(update.range, update.value, status.columnIndex, false);
  }
  return args;
}

export function createTriageSync(config: SyncConfig, dependencies: Dependencies = {}) {
  const executable = config.cli.executable ?? 'gwscli', mode = dependencies.mode ?? WRITE_MODE;
  let canWrite = mode === 'single-writer' && (dependencies.write !== undefined || process.stdin.isTTY === true);
  const execute: Execute = dependencies.execute ?? ((args, limits) => executeGwscli(executable, args, limits));
  const write: NonNullable<Dependencies['write']> = dependencies.write ?? ((args, guard) => writeGwscli(executable, args, guard));
  const origins = new Set(['null', ...(config.allowedOrigins ?? [])]);
  const receipt = dependencies.receipt ?? (config.receiptFile ? appendReceipt(config.receiptFile) : null);
  const edits = dependencies.edits ?? (config.editStoreFile ? openEditStore(config.editStoreFile) : null);
  const sleep = dependencies.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const clock = dependencies.now ?? (() => new Date().toISOString());
  const baseline = decodeJSON(config.sheetBytes, 'Sheet snapshot');
  let last = 0, syncedAt: string | null = null;
  // Readback only confirms status cells from a strictly newer read, so read times never repeat.
  const now = () => { last = Math.max(Date.parse(clock()), last + 1); return new Date(last).toISOString(); };

  function readOnce(expectedGridId?: number) {
    function get(range: string, includeGrid: boolean) {
      const raw = execute(['sheets', 'get_spreadsheet', `--spreadsheetId=${config.spreadsheetId}`, `--ranges=${range}`,
        ...(includeGrid ? ['--includeGridData'] : []), ...(includeGrid ? READ_FIELDS : GRID_FIELDS).map(field => `--fields=${field}`)],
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
    const guarded = new Set(['Contact ID', FRIENDSHIP_TAGS_COLUMN, CHRISTIAN_STATUS_COLUMN]);
    const header = rows[0]?.values;
    const values = rows.map((row: { values?: { effectiveValue?: unknown; formattedValue?: unknown }[] }, rowIndex: number) => {
      const cells = row?.values ?? [];
      requireValue(Array.isArray(cells) && cells.length <= config.range.columns, 'The Sheet row exceeded its range.', 'sheet_response_invalid');
      return cells.map((cell, column) => {
        const value = cell?.effectiveValue;
        if (value === undefined) return null;
        requireValue(value !== null && typeof value === 'object' && Object.keys(value).length === 1,
          'The Sheet cell changed shape.', 'sheet_response_invalid');
        if ('stringValue' in value && typeof value.stringValue === 'string') return value.stringValue;
        if ('boolValue' in value && typeof value.boolValue === 'boolean') return value.boolValue;
        if ('numberValue' in value && typeof value.numberValue === 'number') return value.numberValue;
        if ('errorValue' in value && rowIndex !== 0 && !guarded.has(header?.[column]?.effectiveValue?.stringValue) &&
          typeof cell.formattedValue === 'string' && cell.formattedValue.length > 0) return cell.formattedValue;
        throw new CollectionError('sheet_response_invalid', 'The Sheet contains an unsupported effective cell value.');
      });
    });
    const workbook = structuredClone(baseline);
    workbook.tabs.find((tab: { title: string }) => tab.title === config.selectedTab).values = values;
    const retrievedAt = now();
    workbook.retrievedAt = retrievedAt;
    workbook.asOf = null;
    const bytes = Buffer.from(JSON.stringify(workbook));
    return { bytes, sheetId, width, height, values, retrievedAt };
  }
  // Reads are safe to retry; transient Google errors back off before the change set is reported for a later retry.
  async function read(expectedGridId?: number): Promise<ReturnType<typeof readOnce>> {
    for (let attempt = 1; ; attempt++) {
      try { return readOnce(expectedGridId); }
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
      projectPreviewSheet(bytes, 'private', retrievedAt);
      checkedGridId = sheetId;
    }
    catch (error) {
      throw new CollectionError('gwscli_not_ready', `gwscli is not signed in or cannot read this Sheet (${errorCode(error) ?? 'failed'}).`);
    }
  }

  async function sync(body: unknown): Promise<CardResult[]> {
    const changes = changeSet(body, config);
    let first: Awaited<ReturnType<typeof read>>, businesses: Set<string>;
    try {
      first = await read(checkedGridId);
      businesses = new Set(projectPreviewSheet(first.bytes, 'private', first.retrievedAt).contacts
        .filter(contact => contact.business).map(contact => contact.id));
    }
    catch (error) {
      if (errorCode(error) === 'sheet_grid_changed') return changes.map(c => ({ contactId: c.contactId,
        state: 'conflict', message: 'The selected Sheet tab was replaced. Refresh the triage page before writing to it.' }));
      if (errorCode(error) === 'sheet_range_full') return changes.map(c => ({ contactId: c.contactId,
        state: 'not-sent', notWritten: true, message: 'Widen the configured Sheet row range, then restart the helper. Nothing was written.' }));
      return changes.map(c => ({ contactId: c.contactId, state: 'retry', notWritten: true,
        message: 'The Sheet could not be read; retrying.' }));
    }
    const { bytes: preflight, sheetId, width, height, values, retrievedAt } = first, observedAt = Date.parse(retrievedAt);
    const rows = currentRows(values), results = new Map<string, CardResult>(), plannable: Change[] = [];
    const draft = (list: Change[]) => Buffer.from(JSON.stringify({ schemaVersion: list.some(c => c.christianStatus) ? 3 : 1,
      dataClass: 'private', kind: 'friendship-tag-changes', spreadsheetId: config.spreadsheetId, selectedTab: config.selectedTab,
      idColumn: 'Contact ID', sheetInputDigest: hash(preflight), lastEditedAt: null, changes: list }));
    for (const change of changes) {
      const row = rows.get(change.contactId);
      if (!row) {
        results.set(change.contactId, { contactId: change.contactId, state: 'conflict', message: 'This contact is no longer in the Sheet.' });
        continue;
      }
      if (businesses.has(change.contactId) && !change.notBusiness) {
        results.set(change.contactId, { contactId: change.contactId, state: 'conflict', businessBlocked: true,
          message: 'The Sheet now classifies this contact as a business. Rebuild triage before restoring it.' });
        continue;
      }
      if (change.verifyOnly) {
        const tags = !sameTags(change.before, change.after), faith = change.christianStatus;
        const current = currentOf(row);
        const tagsKnown = tags && row.tagsNative, faithKnown = faith && current.christianStatusNative;
        if (faith?.onlyIfBlank && row.status === '' && (!tags || sameTags(row.tags, change.before)) &&
          hasDefaultBasis(change, row.tags, true)) {
          results.set(change.contactId, { contactId: change.contactId, state: 'not-sent', notWritten: true,
            message: 'The Sheet still shows the original values. Retry saving this draft.' });
        } else if (!hasDefaultBasis(change, row.tags)) {
          results.set(change.contactId, { contactId: change.contactId, state: 'conflict', requiresReview: true, current,
            message: 'The Sheet tags no longer match the Christian default draft. Check the Sheet and helper receipt.' });
        } else if (tagsKnown && !sameTags(row.tags, change.after) || faithKnown && row.status !== faith.after) {
          results.set(change.contactId, { contactId: change.contactId, state: 'conflict',
            current: { ...(tagsKnown ? { tags: row.tags } : {}),
              ...(faithKnown ? { christianStatus: current.christianStatus, christianStatusNative: true } : {}) },
            message: 'Review the current Sheet value before retrying.' });
        } else if (tags && !tagsKnown || faith && !faithKnown) {
          const blankStatus = faith && row.statusColumn && row.status === '';
          results.set(change.contactId, { contactId: change.contactId, state: 'conflict',
            current: { ...(tagsKnown ? { tags: row.tags } : {}),
              ...(faithKnown || blankStatus ? { christianStatus: current.christianStatus,
                christianStatusNative: current.christianStatusNative } : {}) },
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
          current: currentOf(row), message: 'The Sheet tags no longer match the Christian default draft.' });
        continue;
      }
      if (c.christianStatus && row.status === c.christianStatus.after) delete c.christianStatus;
      if (sameTags(c.before, c.after) && !c.christianStatus) {
        results.set(c.contactId, { contactId: c.contactId, state: 'saved', observedAt, message: 'Saved to Sheet.' });
        continue;
      }
      try { planFriendshipTags(draft([c]), preflight); plannable.push(c); }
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
          'Start the Sheet helper in an interactive terminal to approve writes. Nothing was written.' });
      return done();
    }
    const notWritten = (message: string) => {
      for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'not-sent', notWritten: true, message });
      return done();
    };
    let plan = planFriendshipTags(draft(plannable), preflight);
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
      plan = planFriendshipTags(draft(plannable), preflight);
      args = writeArgs(plan, config, sheetId, width);
    }
    if (!fits(args))
      return notWritten('This draft exceeds the Sheet helper command limit; shorten its tags before retrying.');
    const beforeApproval = plan.christianStatus?.header.expected === '' ? async () => {
      const current = await read(sheetId);
      requireValue(current.width === width && current.height === height && JSON.stringify(current.values) === JSON.stringify(values),
        'The Sheet changed during column approval.', 'gwscli_approval_stale');
    } : undefined;
    const staleApproval = 'The Sheet could not be confirmed after column approval. Nothing was written; check the Sheet before retrying.';
    if (beforeApproval) {
      if (!await (dependencies.approveStatusColumn ?? approveStatusColumn)(config.selectedTab))
        return notWritten('Adding the Christian status column needs approval in the Sheet helper terminal. Nothing was written.');
      try { await beforeApproval(); }
      catch { return notWritten(staleApproval); }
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
    let confirmed = false;
    try { await write(args, beforeApproval); confirmed = true; }
    catch (error) {
      if (errorCode(error) === 'gwscli_approval_stale') return notWritten(staleApproval);
      if (errorCode(error) === 'gwscli_not_launched') {
        // A failed launcher will not recover simply because this HTTP process is still reachable.
        canWrite = false;
        for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'not-sent', notWritten: true, retryOnReconnect: true,
          message: 'The Sheet command could not start, so nothing was written for this draft.' });
        return done();
      }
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
    let report: ReturnType<typeof friendshipTagReadback>, afterValues: unknown[][], verifiedAt: number;
    const moved = new Set<string>();
    const movedMessage = 'Sheet rows or columns changed while saving; another cell may have been overwritten. Check the helper receipt.';
    try {
      const { bytes: after, values, retrievedAt } = await read(sheetId);
      afterValues = values;
      verifiedAt = Date.parse(retrievedAt);
      const idColumn = plan.headerRow.expected.indexOf(plan.idColumn);
      // Value readback follows identity, so separately verify the coordinates sent to gwscli.
      for (const column of [plan, plan.christianStatus]) {
        if (!column) continue;
        const header = afterValues[0]?.[column.columnIndex];
        const matchesHeader = header === column.column ||
          (!confirmed && column.header.expected === '' && (header === '' || header == null));
        for (const { contactId, row } of column.updates) {
          if (!matchesHeader || afterValues[0]?.[idColumn] !== plan.idColumn || afterValues[row - 1]?.[idColumn] !== contactId)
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
    const readRows = currentRows(afterValues), states = new Map<string, string[]>();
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
        (!original.christianStatus || row.status === original.christianStatus.after);
      const unchanged = row && original && row.status === '' && hasDefaultBasis(original, row.tags, true) &&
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
          { contactId: c.contactId, state: 'saved', observedAt: verifiedAt, message: 'Saved to Sheet and read back.' } :
          { contactId: c.contactId, state: 'not-sent', notWritten: true, message: confirmed ?
            'The Sheet does not show this change. Your draft remains local until you retry.' :
            'The write was declined or did not complete. Retry in an interactive helper terminal.' });
    }
    if (plannable.length && plannable.every(change => results.get(change.contactId)?.state === 'saved'))
      syncedAt = new Date(verifiedAt).toISOString();
    return finish();
  }

  const token = dependencies.token ?? crypto.randomBytes(32).toString('base64url');
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>) => { const next = queue.then(task, task); queue = next.catch(() => {}); return next; };
  const tokenBytes = Buffer.from(token);
  // Node decodes header values as latin1; compare those exact bytes so no header can make timingSafeEqual throw.
  const validToken = (value: unknown) => {
    if (typeof value !== 'string') return false;
    const bytes = Buffer.from(value, 'latin1');
    return bytes.length === tokenBytes.length && crypto.timingSafeEqual(bytes, tokenBytes);
  };

  // Published pages are read-only and keyless (the key travels in the URL fragment, which never reaches the server), so they
  // are served only by exact allowlisted name, to the helper's own host, and never into another site's page or frame.
  function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, port: number, pathname: string) {
    const plain = (status: number) => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(status === 404 ? 'Not found' : 'Forbidden');
    };
    const site = req.headers['sec-fetch-site'];
    if (req.headers.host !== `127.0.0.1:${port}` || site !== undefined && site !== 'none' && site !== 'same-origin') {
      plain(403); return;
    }
    // Pages by exact name; linked photos only as `photos/<plain name>.png|.jpg|.webp`, the names the publish step writes.
    const photo = /^\/photos\/([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(png|jpg|webp))$/.exec(pathname);
    const name = photo ? `photos/${photo[1]}` : pathname.slice(1);
    if (!photo && !TRIAGE_SYNC_PAGES.includes(name)) { plain(404); return; }
    let bytes: Buffer;
    try {
      bytes = readPrivateFile(path.join(path.dirname(path.resolve(config.triageFile)), name), MAX_PAGE_BYTES,
        'Published page unavailable.');
    } catch { plain(404); return; }
    const type = photo ? ({ png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as Record<string, string>)[photo[2]] :
      'text/html; charset=utf-8';
    res.writeHead(200, { 'content-type': type, 'content-length': bytes.length, 'cache-control': 'no-store',
      'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'content-security-policy': "frame-ancestors 'self'",
      'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  }

  function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const port = (server.address() as { port: number }).port;
    const pathname = (req.url ?? '').split('?')[0];
    if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/v1/')) {
      serveStatic(req, res, port, pathname);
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
        'access-control-allow-headers': `content-type, ${TRIAGE_SYNC_TOKEN_HEADER}`, 'access-control-allow-private-network': 'true',
        'access-control-max-age': '600', vary: 'Origin' });
      res.end();
      return;
    }
    if (!validToken(req.headers[TRIAGE_SYNC_TOKEN_HEADER])) { send(401, { error: 'token' }); return; }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && req.url === '/v1/status') {
      send(200, { kind: 'heartbeat-triage-sync', spreadsheetId: config.spreadsheetId, selectedTab: config.selectedTab,
        writes: canWrite, syncedAt });
      return;
    }
    // Owner edits are made only on the helper's own pages, never by another origin.
    if (url.pathname === EDIT_STORE_PATH || url.pathname === EDIT_STORE_IMPORT_PATH) {
      if (!sameOrigin) { send(403, { error: 'forbidden' }); return; }
      if (!edits) { send(404, { error: 'not_found' }); return; }
      if (req.method === 'GET' && url.pathname === EDIT_STORE_PATH) {
        const since = url.searchParams.get('since');
        send(200, { kind: 'heartbeat-edits', ...(since === null ? edits.snapshot() : edits.since(Number(since))) });
        return;
      }
      if (req.method !== 'POST') { send(404, { error: 'not_found' }); return; }
      const importing = url.pathname === EDIT_STORE_IMPORT_PATH;
      readBody(importing ? EDIT_STORE_MAX_IMPORT_BYTES : 2 * EDIT_STORE_MAX_VALUE_BYTES + 4096, body => {
        try {
          const value = body as Record<string, unknown>;
          requireValue(value !== null && typeof value === 'object', 'Invalid edit.', 'invalid_changes');
          if (importing) { send(200, edits.import(value.source, value.entries)); return; }
          const result = edits.write(value.key, value.value, value.expected);
          send(result.ok ? 200 : 409, result);
        } catch (error) {
          const code = errorCode(error);
          send(code === 'invalid_changes' ? 400 : code === 'too_large' ? 413 : 500,
            { error: ['invalid_changes', 'too_large'].includes(code) ? code : 'edit_failed' });
        }
      });
      return;
    }
    if (req.method !== 'POST' || req.url !== '/v1/changes') { send(404, { error: 'not_found' }); return; }
    readBody(TRIAGE_SYNC_MAX_BODY_BYTES, body => {
      serial(() => sync(body)).then(results => send(200, { results }), error => {
        const code = errorCode(error);
        send(['invalid_changes', 'wrong_target', 'invalid_input'].includes(code) ? 400 : 500,
          { error: ['invalid_changes', 'wrong_target', 'invalid_input'].includes(code) ? code : 'sync_failed' });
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
        catch { send(400, { error: 'invalid_changes' }); return; }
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
      server.once('error', reject);
      server.listen(dependencies.port ?? TRIAGE_SYNC_PORT, '127.0.0.1', () =>
        resolve((server.address() as { port: number }).port));
    }),
    close: () => new Promise<void>(resolve => server.close(() => resolve()))
  };
}

const USAGE = `Usage: ${TRIAGE_SYNC_COMMAND}`;
export function main() {
  return runCLI(async () => {
    const args = process.argv.slice(2);
    requireValue(args.length === 2, USAGE, 'invalid_arguments');
    const { flags } = flagPairs(args, ['--config'], { invalid: USAGE, unknownFlag: USAGE, code: 'invalid_arguments' });
    const config = loadConfig(flags.get('--config'));
    const helper = createTriageSync(config);
    helper.check();
    try { await helper.listen(); }
    catch (error) {
      throw new CollectionError('port_in_use', errorCode(error) === 'EADDRINUSE' ?
        `Port ${TRIAGE_SYNC_PORT} is in use; another triage sync helper may already be running.` : 'The helper could not listen.');
    }
    const link = `http://127.0.0.1:${TRIAGE_SYNC_PORT}/triage.html#${TRIAGE_SYNC_FRAGMENT}=${helper.token}`;
    process.stdout.write(`Heartbeat triage sync is listening on 127.0.0.1:${TRIAGE_SYNC_PORT} for one Sheet tab.\n` +
      `Open triage from this link so it can save to your Sheet (the helper serves the published pages read-only):\n${link}\n` +
      `If the page opens without the key, paste this key into its Sheet sync box: ${helper.token}\n` +
      `Every change you make on these pages is saved in ${config.editStoreFile}, so all windows share it. ` +
      'Pages opened from any other address are read-only; open one from there and choose Move to Heartbeat to bring ' +
      'its earlier changes here.\n' +
      (helper.mode === 'single-writer' ? 'Answer gwscli approval prompts here; changes are read back after each batch. ' +
        `Prior cell values are kept in ${config.receiptFile}.\n` :
        'Sheet writes are turned off: triage checks each change against the Sheet and keeps it as a local draft.\n') +
      'Keep this window open while you triage. Press Ctrl+C to stop.\n');
    await new Promise<void>(resolve => process.once('SIGINT', () => { void helper.close().then(resolve); }));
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

export { loadConfig };
export type { SyncConfig };
