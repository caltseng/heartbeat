import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { importContactCSV, loadContactImport } from './contact-csv.ts';
import type { ContactImportOptions } from './contact-csv.ts';
import { projectPreviewSheet } from './preview-sheet.ts';
import { manualOutputLocation } from './manual-retrieval.ts';
import { array, object, text, instant, requireValue, hash, publish, runCLI, errorCode } from './lib.ts';

interface RefreshRequest {
  schemaVersion: 1;
  dataClass: 'private';
  kind: 'sheet-dashboard-refresh';
  sheetFile: string;
  migrateLegacyReviews?: boolean;
  cli: { schemaDigest: string; spreadsheetFlag: 'spreadsheet_id' | 'spreadsheetId'; valuesPath: string[] };
  tables: { title: string; range: string; fields: string[] }[];
  budget: { maxCalls: number; timeoutMs: number; maxBytes: number };
  saved: Omit<ContactImportOptions, 'input' | 'googlePeopleFile' | 'sheetFile' | 'reviewedSheetFile' | 'output' | 'contactsExportedAt'>;
}
interface ExecuteLimits { timeoutMs: number; maxBytes: number }
type Execute = (args: string[], limits: ExecuteLimits) => Buffer;
const MAX_BYTES = 10 * 1024 * 1024;
const SAVED_FIELDS = ['observationsFile', 'museFiles', 'photosFile', 'timeZone', 'photoLinksFile', 'selfLinksFile',
  'gmailFile', 'peopleLinksFile', 'googlePhotosFile', 'gmailNamesFile', 'sheetAliasesFile'];

function readPrivate(file: string, maximum = MAX_BYTES): Buffer {
  const resolved = path.resolve(file);
  manualOutputLocation(path.dirname(resolved), 'private');
  requireValue(fs.realpathSync(resolved) === resolved && fs.statSync(resolved).isFile() &&
    fs.statSync(resolved).size <= maximum, 'Choose bounded non-redirected private input files.');
  const bytes = fs.readFileSync(resolved);
  requireValue(bytes.length <= maximum, 'Private input exceeds its byte budget.');
  return bytes;
}

function executeGwscli(args: string[], limits: ExecuteLimits): Buffer {
  const result = spawnSync('gwscli', args, { shell: false, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'], timeout: limits.timeoutMs, maxBuffer: limits.maxBytes,
    env: { ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' } });
  requireValue(!result.error && result.status === 0 && result.signal === null,
    'Official gwscli read failed; inspect authentication/schema locally. No setup or retry was attempted.', 'sheet_read_failed');
  // Stderr can contain prompts or warnings even on a nominally successful read.
  requireValue(result.stderr.length === 0, 'gwscli reported a prompt or warning; inspect locally.', 'sheet_read_warning');
  return result.stdout;
}

function parse(bytes: Buffer) {
  const decoded = bytes.toString('utf8');
  requireValue(Buffer.from(decoded).equals(bytes), 'Expected UTF-8 JSON.');
  return JSON.parse(decoded.replace(/^\uFEFF/, ''));
}

function validateRequest(value: RefreshRequest) {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'sheetFile', 'migrateLegacyReviews', 'cli', 'tables', 'budget', 'saved'],
    'Sheet refresh request');
  requireValue(value.schemaVersion === 1 && value.dataClass === 'private' && value.kind === 'sheet-dashboard-refresh' &&
    (value.migrateLegacyReviews === undefined || typeof value.migrateLegacyReviews === 'boolean'), 'Invalid Sheet refresh request.');
  text(value.sheetFile, 'selected saved Sheet');
  object(value.cli, ['schemaDigest', 'spreadsheetFlag', 'valuesPath'], 'inspected official CLI profile');
  requireValue(typeof value.cli.schemaDigest === 'string' && /^[a-f0-9]{64}$/.test(value.cli.schemaDigest) &&
    ['spreadsheet_id', 'spreadsheetId'].includes(value.cli.spreadsheetFlag) &&
    Array.isArray(value.cli.valuesPath) && value.cli.valuesPath.length >= 1 && value.cli.valuesPath.length <= 4 &&
    value.cli.valuesPath.every(key => typeof key === 'string' && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) &&
      !['constructor', 'prototype', '__proto__'].includes(key)), 'Invalid inspected CLI schema/parameter profile.');
  object(value.budget, ['maxCalls', 'timeoutMs', 'maxBytes'], 'refresh budget');
  requireValue(Number.isInteger(value.budget.maxCalls) && value.budget.maxCalls >= 2 && value.budget.maxCalls <= 3 &&
    Number.isInteger(value.budget.timeoutMs) && value.budget.timeoutMs >= 1 && value.budget.timeoutMs <= 120000 &&
    Number.isInteger(value.budget.maxBytes) && value.budget.maxBytes > 0 && value.budget.maxBytes <= MAX_BYTES,
  'Expected a finite refresh call/time/byte budget.');
  object(value.saved, SAVED_FIELDS, 'selected saved inputs');
  for (const [key, input] of Object.entries(value.saved)) {
    const multiple = ['museFiles', 'photosFile', 'photoLinksFile'].includes(key);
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
      table.fields.length === columns && table.fields.every(field => typeof field === 'string' && field.trim().length > 0) &&
      new Set(table.fields).size === columns, 'Select every field in the bounded rectangle explicitly.');
    return { ...table, columns, rows, qualifiedRange: `'${title.replace(/'/g, "''")}'!${table.range}` };
  });
}

export function refreshSheet(requestFile: string, output: string,
  dependencies: { execute?: Execute; now?: () => string } = {}) {
  const requestBytes = readPrivate(requestFile, 1024 * 1024), request = parse(requestBytes) as RefreshRequest;
  const tables = validateRequest(request);
  const originalBytes = readPrivate(request.sheetFile), original = projectPreviewSheet(originalBytes, 'private');
  const workbook = parse(originalBytes);
  requireValue(/^[a-zA-Z0-9_-]+$/.test(original.sheet.spreadsheetId), 'Expected an exact spreadsheet ID, not a URL.');
  const requiredTabs = [original.sheet.selectedTab,
    ...(workbook.tabs.some(tab => tab.title === 'Heartbeat households') ? ['Heartbeat households'] : [])];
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
  const read = (args: string[], file: string) => {
    requireValue(calls < request.budget.maxCalls && remainingBytes > 0, 'Refresh budget exhausted.', 'sheet_budget_exhausted');
    calls++;
    const began = now(), bytes = execute(args, { timeoutMs: request.budget.timeoutMs, maxBytes: remainingBytes });
    requireValue(Buffer.isBuffer(bytes) && bytes.length <= remainingBytes, 'Refresh byte budget exceeded.', 'sheet_budget_exhausted');
    remainingBytes -= bytes.length;
    fs.writeFileSync(path.join(staging, file), bytes, { flag: 'wx', mode: 0o600 });
    receipts.push({ file, digest: hash(bytes), startedAt: began, completedAt: now(), bytes: bytes.length });
    return bytes;
  };
  try {
    const savedOptions = { ...request.saved, output: build };
    // Validate all selected saved inputs and reviews before accessing the selected source.
    loadContactImport({ ...savedOptions, sheetFile: request.sheetFile,
      reviewedSheetFile: request.migrateLegacyReviews ? request.sheetFile : undefined });
    const schema = read(['sheets', 'get_values', '--schema'], 'get-values-schema.original.json');
    requireValue(hash(schema) === request.cli.schemaDigest, 'Installed CLI schema changed; inspect it before source access.', 'sheet_schema_changed');
    const schemaValue = parse(schema);
    requireValue(schemaValue !== null && typeof schemaValue === 'object' && !Array.isArray(schemaValue),
      'Expected an inspected JSON CLI schema.', 'sheet_schema_changed');
    for (const [index, table] of tables.entries()) {
      const raw = read(['sheets', 'get_values', `--${request.cli.spreadsheetFlag}=${original.sheet.spreadsheetId}`,
        `--range=${table.qualifiedRange}`], `get-values-${index + 1}.original.json`);
      let values = parse(raw);
      for (const key of request.cli.valuesPath) {
        requireValue(values !== null && typeof values === 'object' && Object.hasOwn(values, key),
          'CLI output does not match the inspected values path.', 'sheet_response_invalid');
        values = values[key];
      }
      requireValue(Array.isArray(values) && values.length > 0 && values.length < table.rows &&
        values.every(row => Array.isArray(row) && row.length <= table.columns &&
          row.every(cell => cell === null || ['string', 'number', 'boolean'].includes(typeof cell))) &&
        JSON.stringify(values[0]) === JSON.stringify(table.fields),
      'Returned fields/range changed or reached its row limit; no dashboard was published.', 'sheet_response_invalid');
      workbook.tabs.find(tab => tab.title === table.title).values = values;
    }
    const verifiedAt = now();
    const retainedTabs = workbook.tabs.filter(tab => !requiredTabs.includes(tab.title)).map(tab => tab.title);
    const retainedTimes: Record<string, string | null> = Object.create(null), previousRefresh = workbook.refresh;
    for (const title of retainedTabs) {
      let retrievedAt = original.sheet.retrievedAt;
      if (previousRefresh && Array.isArray(previousRefresh.retainedTabs) && previousRefresh.retainedTabs.includes(title)) {
        requireValue(Object.hasOwn(previousRefresh, 'retainedTabsRetrievedAt'),
          'Retained tab retrieval evidence is missing.', 'sheet_response_invalid');
        const previousTimes = previousRefresh.retainedTabsRetrievedAt;
        // Accept an older common timestamp, but record per-tab evidence for future selection changes.
        const value = previousTimes === null || typeof previousTimes === 'string' ? previousTimes :
          previousTimes && Object.hasOwn(previousTimes, title) ? previousTimes[title] : undefined;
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
    importContactCSV({ ...savedOptions, sheetFile: path.join(staging, 'sheet-snapshot.json'),
      reviewedSheetFile: request.migrateLegacyReviews ? path.join(staging, 'baseline-sheet.original.json') : undefined });
    publish(path.join(staging, 'sheet-refresh.json'), { schemaVersion: 1, dataClass: 'private',
      kind: 'sheet-dashboard-refresh-result', status: 'partial', startedAt, verifiedAt, completedAt: now(),
      requestInputDigest: hash(requestBytes), baselineInputDigest: original.inputDigest, inputDigest: fresh.inputDigest,
      identityFingerprint: fresh.sheet.identityFingerprint, baselineIdentityFingerprint: original.sheet.identityFingerprint,
      identityUnchanged: original.sheet.identityFingerprint === fresh.sheet.identityFingerprint,
      fingerprintPolicy: 'sheet-identity-v1', tables, receipts, calls, budget: request.budget,
      dashboardFile: 'build/preview/dashboard.html',
      limitations: ['Only selected ranges were retrieved; directory coverage remains unknown.',
        'Separate range reads are not an atomic source snapshot; source as-of is unknown.',
        'Saved supplemental inputs retain their original bytes and retrieval times; they were not reacquired.',
        'Unknown tabs/envelope fields are retained from the baseline, not freshly verified.'] });
    const bundle = path.join(reservation, 'bundle');
    requireValue(!fs.existsSync(bundle), 'Refresh destination already exists.', 'existing_output');
    fs.renameSync(staging, bundle);
    committed = true;
    return { file: path.join(bundle, 'build', 'preview', 'dashboard.html'), exitCode: 2 };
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
  return ['invalid_input', 'unsafe_output', 'existing_output', 'stale_sheet_review', 'sheet_read_failed',
    'sheet_read_warning', 'sheet_budget_exhausted', 'sheet_schema_changed', 'sheet_response_invalid'].includes(code) ?
    code : 'sheet_refresh_failed';
}

export function main() {
  return runCLI(() => {
    const args = process.argv.slice(2);
    requireValue(args.length === 4 && args[0] === '--request' && args[2] === '--output',
      'Usage: contacts:refresh --request <approved-private-refresh.json> --output <fresh-existing-external-directory>');
    const result = refreshSheet(args[1], args[3]);
    process.stdout.write('Private Sheet dashboard refreshed; selected-range verification saved locally. Coverage remains partial.\n');
    return result.exitCode;
  }, error => {
    process.stderr.write(`Sheet refresh failed (${safeCode(error)}); no refreshed dashboard published. Inspect local inputs/auth/schema; no details printed.\n`);
    return 1;
  });
}
if (require.main === module) main();
