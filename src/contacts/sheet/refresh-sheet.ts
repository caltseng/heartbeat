import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadContactImport } from '../model/contact-import.ts';
import type { ContactImportOptions } from '../model/contact-import.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { CHRISTIAN_STATUS_COLUMN, HOUSEHOLDS_TAB, type SheetWorkbook } from '../model/sheet-tables.ts';
import { reportNotice, stderrClass } from './readable-migration-grid.ts';
import { array, object, text, instant, requireValue, hash, publish, runCLI, errorCode, readPrivateFile, decodeJSON, isDigest, manualOutputLocation } from '../core/lib.ts';

interface RefreshRequest {
  schemaVersion: 1;
  dataClass: 'private';
  kind: 'sheet-dashboard-refresh';
  sheetFile: string;
  migrateLegacyReviews?: boolean;
  cli: { schemaDigest: string; spreadsheetFlag: 'spreadsheetId' };
  tables: { title: string; range: string; fields: string[] }[];
  budget: { maxCalls: number; timeoutMs: number; maxBytes: number };
  saved: Omit<ContactImportOptions, 'input' | 'googlePeopleFile' | 'sheetFile' | 'reviewedSheetFile' | 'output' | 'contactsExportedAt'>;
}
interface ExecuteLimits { timeoutMs: number; maxBytes: number }
type Execute = (args: string[], limits: ExecuteLimits) => Buffer;
type PublishDashboard = (options: ContactImportOptions) => void;
const MAX_BYTES = 10 * 1024 * 1024;
const GRID_FIELDS = ['sheets.properties.title', 'sheets.data.startRow', 'sheets.data.startColumn',
  'sheets.data.rowData.values.effectiveValue.boolValue', 'sheets.data.rowData.values.effectiveValue.stringValue',
  'sheets.data.rowData.values.effectiveValue.numberValue', 'sheets.data.rowData.values.effectiveValue.errorValue.type',
  'sheets.data.rowData.values.formattedValue'];
const GRID_ERROR_TYPES = new Set(['ERROR_TYPE_UNSPECIFIED', 'ERROR', 'NULL_VALUE', 'DIVIDE_BY_ZERO', 'VALUE',
  'REF', 'NAME', 'NUM', 'N_A', 'LOADING']);
export const sheetReadFile = (index: number) =>
  `get-spreadsheet-${index === 0 ? 'schema' : index}.original.json`;
const SAVED_FIELDS = ['observationsFile', 'museFiles', 'photosFile', 'timeZone', 'photoLinksFile', 'selfLinksFile',
  'gmailFile', 'peopleLinksFile', 'googlePhotosFile', 'gmailNamesFile', 'sheetAliasesFile', 'messagesMemberLinksFile',
  'messagesIdentitiesFile', 'friendshipTagCatalogueFile', 'friendshipTagProposalsFile', 'reviewEditsFile'];

function executeGwscli(args: string[], limits: ExecuteLimits): Buffer {
  const result = spawnSync('gwscli', args, { shell: false, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'], timeout: limits.timeoutMs, maxBuffer: limits.maxBytes,
    env: { ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' } });
  requireValue(!result.error && result.status === 0 && result.signal === null,
    'Official gwscli read failed; inspect authentication/schema locally. No setup or retry was attempted.', 'sheet_read_failed');
  // A clean exit may still print a token-refresh notice; only its class is shown, and the caller validates the JSON.
  if (result.stderr.length > 0) reportNotice(stderrClass(result.stderr.toString()));
  return result.stdout;
}

function validateRequest(value: RefreshRequest) {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'sheetFile', 'migrateLegacyReviews', 'cli', 'tables', 'budget', 'saved'],
    'Sheet refresh request');
  requireValue(value.schemaVersion === 1 && value.dataClass === 'private' && value.kind === 'sheet-dashboard-refresh' &&
    (value.migrateLegacyReviews === undefined || typeof value.migrateLegacyReviews === 'boolean'), 'Invalid Sheet refresh request.');
  text(value.sheetFile, 'selected saved Sheet');
  object(value.cli, ['schemaDigest', 'spreadsheetFlag'], 'inspected official CLI profile');
  requireValue(isDigest(value.cli.schemaDigest) && value.cli.spreadsheetFlag === 'spreadsheetId',
    'Pin the inspected get_spreadsheet schema and spreadsheetId flag.');
  object(value.budget, ['maxCalls', 'timeoutMs', 'maxBytes'], 'refresh budget');
  requireValue(Number.isInteger(value.budget.maxCalls) && value.budget.maxCalls >= 2 && value.budget.maxCalls <= 3 &&
    Number.isInteger(value.budget.timeoutMs) && value.budget.timeoutMs >= 1 && value.budget.timeoutMs <= 120000 &&
    Number.isInteger(value.budget.maxBytes) && value.budget.maxBytes > 0 && value.budget.maxBytes <= MAX_BYTES,
  'Expected a finite refresh call/time/byte budget.');
  object(value.saved, SAVED_FIELDS, 'selected saved inputs');
  for (const [key, input] of Object.entries(value.saved)) {
    const multiple = ['observationsFile', 'museFiles', 'photosFile', 'photoLinksFile', 'messagesIdentitiesFile', 'gmailFile'].includes(key);
    requireValue(typeof input === 'string' && input.trim().length > 0 ||
      multiple && Array.isArray(input) && input.length <= 10 && input.every(file => typeof file === 'string' && file.trim().length > 0),
    'Saved input selections must be explicit paths or bounded path lists.');
  }
  const tables = array(value.tables, 'selected Sheet tables');
  requireValue(tables.length >= 1 && tables.length <= 2 && new Set(tables.map(table => table?.title)).size === tables.length &&
    tables.length + 1 <= value.budget.maxCalls, 'Choose bounded distinct Sheet reads within the call budget.');
  return tables.map(table => {
    object(table, ['title', 'range', 'fields'], 'selected Sheet table');
    const title = text(table.title, 'selected tab');
    requireValue(title.length <= 100 && !/[\u0000-\u001f]/.test(title), 'Invalid selected tab.');
    const match = /^A1:([A-Z]{1,2})([1-9]\d*)$/.exec(table.range);
    requireValue(match !== null, 'Choose an explicit bounded A1 range starting at A1.');
    const columns = [...match[1]].reduce((count, char) => count * 26 + char.charCodeAt(0) - 64, 0), rows = Number(match[2]);
    requireValue(columns <= 500 && rows >= 2 && rows <= 5002 && Array.isArray(table.fields) &&
      table.fields.length === columns && table.fields.every((field: unknown) => typeof field === 'string' && field.trim().length > 0) &&
      new Set(table.fields).size === columns, 'Select every field in the bounded rectangle explicitly.');
    return { ...table, columns, rows, qualifiedRange: `'${title.replace(/'/g, "''")}'!${table.range}` };
  });
}

function gridValues(response: unknown, table: ReturnType<typeof validateRequest>[number]): unknown[][] {
  const check: (condition: unknown, message: string) => asserts condition = (condition, message) =>
    requireValue(condition, message, 'sheet_response_invalid');
  const { fields, columns, rows, title } = table;
  object(response, ['content'], 'CLI output', check);
  const { content } = response;
  object(content, ['sheets'], 'Spreadsheet', check);
  const { sheets } = content;
  check(Array.isArray(sheets) && sheets.length === 1, 'Expected exactly one selected Sheet tab.');
  const sheet: unknown = sheets[0];
  object(sheet, ['properties', 'data'], 'Sheet tab', check);
  const { properties, data } = sheet;
  object(properties, ['title'], 'Sheet tab properties', check);
  check(properties.title === title && Array.isArray(data) && data.length === 1, 'Returned Sheet tab or grid changed.');
  const grid: unknown = data[0];
  object(grid, ['startRow', 'startColumn', 'rowData'], 'Sheet grid', check);
  const { startRow = 0, startColumn = 0, rowData } = grid;
  check(startRow === 0 && startColumn === 0 && Array.isArray(rowData) && rowData.length <= rows,
    'Returned Sheet grid is outside the approved range.');
  const values = rowData.map((row: unknown, index) => {
    object(row, ['values'], 'Sheet row', check);
    const { values: cells = [] } = row;
    check(Array.isArray(cells) && cells.length <= columns, 'Returned Sheet row is outside the approved range.');
    const values = cells.map((cell: unknown, column) => {
      object(cell, ['effectiveValue', 'formattedValue'], 'Sheet cell', check);
      const { effectiveValue, formattedValue } = cell;
      check(formattedValue === undefined || typeof formattedValue === 'string', 'Invalid formatted Sheet cell.');
      if (effectiveValue === undefined) {
        check(!formattedValue, 'A populated Sheet cell is missing its effective value.');
        return '';
      }
      object(effectiveValue, ['boolValue', 'stringValue', 'numberValue', 'errorValue'], 'Effective Sheet cell', check);
      check(Object.keys(effectiveValue).length === 1, 'Expected one effective Sheet cell value.');
      const status = index > 0 && fields[column] === CHRISTIAN_STATUS_COLUMN;
      if (typeof effectiveValue.boolValue === 'boolean')
        return status ? effectiveValue.boolValue : formattedValue ?? (effectiveValue.boolValue ? 'TRUE' : 'FALSE');
      if (typeof effectiveValue.stringValue === 'string')
        return status ? effectiveValue.stringValue : formattedValue ?? effectiveValue.stringValue;
      if (typeof effectiveValue.numberValue === 'number' && Number.isFinite(effectiveValue.numberValue))
        return status ? effectiveValue.numberValue : formattedValue ?? effectiveValue.numberValue;
      object(effectiveValue.errorValue, ['type'], 'Effective Sheet error', check);
      check(index > 0 && !status && typeof effectiveValue.errorValue.type === 'string' &&
        GRID_ERROR_TYPES.has(effectiveValue.errorValue.type) &&
        typeof formattedValue === 'string' && formattedValue.length > 0, 'Unsupported effective Sheet cell value.');
      return formattedValue;
    });
    while (values.at(-1) === '') values.pop();
    return values;
  });
  // Grid data can contain trailing empty rows/cells. Match the old value read's trimming without dropping false.
  while (values.at(-1)?.length === 0) values.pop();
  check(values.length > 0 && values.length < rows && JSON.stringify(values[0]) === JSON.stringify(fields),
    'Returned fields/range changed or reached its row limit; no dashboard was published.');
  return values;
}

export function readSheetRefreshRequest(requestFile: string) {
  const requestBytes = readPrivateFile(requestFile, 1024 * 1024, 'Choose bounded non-redirected private input files.'),
    request = decodeJSON(requestBytes, 'Refresh request') as RefreshRequest;
  const tables = validateRequest(request);
  return { requestBytes, request, tables };
}

export function refreshSheet(requestFile: string, output: string, publishDashboard: PublishDashboard | undefined,
  dependencies: { execute?: Execute; now?: () => string; expected?: { requestDigest: string; baselineDigest: string } } = {}) {
  const { requestBytes, request, tables } = readSheetRefreshRequest(requestFile);
  requireValue(!dependencies.expected || hash(requestBytes) === dependencies.expected.requestDigest,
    'The approved Sheet request changed.', 'refresh_input_changed');
  const originalBytes = readPrivateFile(request.sheetFile, MAX_BYTES, 'Choose bounded non-redirected private input files.');
  requireValue(!dependencies.expected || hash(originalBytes) === dependencies.expected.baselineDigest,
    'The approved Sheet baseline changed.', 'refresh_input_changed');
  const original = projectPreviewSheet(originalBytes, 'private');
  const workbook = decodeJSON(originalBytes, 'Sheet snapshot');
  type Tab = SheetWorkbook['tabs'][number];
  requireValue(/^[a-zA-Z0-9_-]+$/.test(original.sheet.spreadsheetId), 'Expected an exact spreadsheet ID, not a URL.');
  const requiredTabs = [original.sheet.selectedTab,
    ...(workbook.tabs.some((tab: Tab) => tab.title === HOUSEHOLDS_TAB) ? [HOUSEHOLDS_TAB] : [])];
  requireValue(new Set(requiredTabs).size === requiredTabs.length && requiredTabs.length === tables.length &&
    requiredTabs.every(title => tables.some(table => table.title === title)),
  'Read exactly the selected contact table and its existing household table; no new source acquisition.');
  const folder = manualOutputLocation(path.resolve(output), 'private');
  requireValue(fs.readdirSync(folder).length === 0, 'Choose fresh empty refresh output.', 'existing_output');
  // Exclusive reservation prevents another refresh from publishing into this output.
  const reservation = path.join(folder, 'refresh');
  fs.mkdirSync(reservation);
  const staging = path.join(reservation, '.staging');
  fs.mkdirSync(staging);
  const build = path.join(staging, 'build');
  fs.mkdirSync(build);
  const execute = dependencies.execute ?? executeGwscli, now = dependencies.now ?? (() => new Date().toISOString());
  const startedAt = now(), receipts: { file: string; digest: string; startedAt: string; completedAt: string; bytes: number }[] = [];
  let calls = 0, remainingBytes = request.budget.maxBytes, committed = false;
  const read = <T>(args: string[], file: string, validate: (bytes: Buffer) => T): T => {
    requireValue(calls < request.budget.maxCalls && remainingBytes > 0, 'Refresh budget exhausted.', 'sheet_budget_exhausted');
    calls++;
    const began = now(), bytes = execute(args, { timeoutMs: request.budget.timeoutMs, maxBytes: remainingBytes });
    requireValue(Buffer.isBuffer(bytes) && bytes.length <= remainingBytes, 'Refresh byte budget exceeded.', 'sheet_budget_exhausted');
    remainingBytes -= bytes.length;
    const completedAt = now(), result = validate(bytes);
    fs.writeFileSync(path.join(staging, file), bytes, { flag: 'wx', mode: 0o600 });
    receipts.push({ file, digest: hash(bytes), startedAt: began, completedAt, bytes: bytes.length });
    return result;
  };
  try {
    const savedOptions = { ...request.saved, output: build };
    // Validate all selected saved inputs and reviews before accessing the selected source.
    loadContactImport({ ...savedOptions, sheetFile: request.sheetFile });
    read(['sheets', 'get_spreadsheet', '--schema'], sheetReadFile(0), schema => {
      requireValue(hash(schema) === request.cli.schemaDigest, 'Installed CLI schema changed; inspect it before source access.', 'sheet_schema_changed');
      const schemaValue = decodeJSON(schema, 'CLI schema');
      requireValue(schemaValue !== null && typeof schemaValue === 'object' && !Array.isArray(schemaValue),
        'Expected an inspected JSON CLI schema.', 'sheet_schema_changed');
    });
    for (const [index, table] of tables.entries()) {
      const values = read(['sheets', 'get_spreadsheet', `--spreadsheetId=${original.sheet.spreadsheetId}`,
        `--ranges=${table.qualifiedRange}`, '--includeGridData', ...GRID_FIELDS.map(field => `--fields=${field}`)],
      sheetReadFile(index + 1), raw => gridValues(decodeJSON(raw, 'CLI output'), table));
      workbook.tabs.find((tab: Tab) => tab.title === table.title).values = values;
    }
    const verifiedAt = now();
    const retainedTabs = workbook.tabs.filter((tab: Tab) => !requiredTabs.includes(tab.title)).map((tab: Tab) => tab.title);
    const retainedTimes: Record<string, string | null> = Object.create(null), previousRefresh = workbook.refresh;
    for (const title of retainedTabs) {
      let retrievedAt = original.sheet.retrievedAt;
      if (previousRefresh && Array.isArray(previousRefresh.retainedTabs) && previousRefresh.retainedTabs.includes(title)) {
        const previousTimes = previousRefresh.retainedTabsRetrievedAt;
        requireValue(previousTimes && typeof previousTimes === 'object' && Object.hasOwn(previousTimes, title),
          'Retained tab retrieval evidence is missing.', 'sheet_response_invalid');
        const value = previousTimes[title];
        retrievedAt = value === null ? null : instant(value, 'retained tab retrieval time');
      }
      retainedTimes[title] = retrievedAt;
    }
    workbook.retrievedAt = verifiedAt;
    workbook.asOf = null;
    workbook.refresh = { startedAt, verifiedAt, baselineInputDigest: original.inputDigest,
      retainedTabs, retainedTabsRetrievedAt: retainedTimes, atomicSourceSnapshot: false };
    const freshBytes = Buffer.from(JSON.stringify(workbook, null, 2) + '\n');
    const fresh = projectPreviewSheet(freshBytes, 'private', verifiedAt);
    fs.writeFileSync(path.join(staging, 'sheet-snapshot.json'), freshBytes, { flag: 'wx', mode: 0o600 });
    fs.writeFileSync(path.join(staging, 'refresh-request.original.json'), requestBytes, { flag: 'wx', mode: 0o600 });
    fs.writeFileSync(path.join(staging, 'baseline-sheet.original.json'), originalBytes, { flag: 'wx', mode: 0o600 });
    publishDashboard?.({ ...savedOptions, sheetFile: path.join(staging, 'sheet-snapshot.json'),
      reviewedSheetFile: path.join(staging, 'baseline-sheet.original.json') });
    publish(path.join(staging, 'sheet-refresh.json'), { schemaVersion: 1, dataClass: 'private',
      kind: 'sheet-dashboard-refresh-result', status: 'partial', startedAt, verifiedAt, completedAt: now(),
      requestInputDigest: hash(requestBytes), baselineInputDigest: original.inputDigest, inputDigest: fresh.inputDigest,
      identityFingerprint: fresh.sheet.identityFingerprint, baselineIdentityFingerprint: original.sheet.identityFingerprint,
      identityUnchanged: original.sheet.identityFingerprint === fresh.sheet.identityFingerprint,
      fingerprintPolicy: 'sheet-identity-v1', tables, receipts, calls, budget: request.budget,
      dashboardFile: publishDashboard ? 'build/preview/dashboard.html' : null,
      limitations: ['Only selected ranges were retrieved; directory coverage remains unknown.',
        'Separate range reads are not an atomic source snapshot; source as-of is unknown.',
        'Saved supplemental inputs retain their original bytes and retrieval times; they were not reacquired.',
        'Unknown tabs/envelope fields are retained from the baseline, not freshly verified.'] });
    const bundle = path.join(reservation, 'bundle');
    requireValue(!fs.existsSync(bundle), 'Refresh destination already exists.', 'existing_output');
    fs.renameSync(staging, bundle);
    committed = true;
    return { file: path.join(bundle, publishDashboard ? 'build/preview/dashboard.html' : 'sheet-snapshot.json'), exitCode: 2 };
  } catch (error) {
    publish(path.join(reservation, 'sheet-refresh-failure.json'), { schemaVersion: 1, dataClass: 'private',
      kind: 'sheet-dashboard-refresh-result', status: 'failed', startedAt, completedAt: now(), calls,
      code: safeCode(error), dashboardPublished: false });
    throw error;
  } finally {
    if (!committed) fs.rmSync(staging, { recursive: true, force: true });
  }
}

function safeCode(error: unknown) {
  const code = errorCode(error);
  return ['invalid_input', 'invalid_sheet', 'unsafe_output', 'existing_output', 'stale_sheet_review', 'sheet_alias_conflict', 'sheet_read_failed',
    'sheet_budget_exhausted', 'sheet_schema_changed', 'sheet_response_invalid'].includes(code) ?
    code : 'sheet_refresh_failed';
}

export function runRefreshSheetCLI(publishDashboard: PublishDashboard) {
  return runCLI(async () => {
    const args = process.argv.slice(2);
    requireValue(args.length === 4 && args[0] === '--request' && args[2] === '--output',
      'Usage: contacts:refresh --request <approved-private-refresh.json> --output <fresh-existing-external-directory>');
    const result = refreshSheet(args[1], args[3], publishDashboard);
    process.stdout.write('Private Sheet dashboard refreshed; selected-range verification saved locally. Coverage remains partial.\n');
    return result.exitCode;
  }, error => {
    process.stderr.write(`Sheet refresh failed (${safeCode(error)}); no refreshed dashboard published. Inspect local inputs/auth/schema; no details printed.\n`);
    return 1;
  });
}
