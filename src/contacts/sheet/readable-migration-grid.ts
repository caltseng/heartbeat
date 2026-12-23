import { spawnSync } from 'node:child_process';
import { canonical, decodeJSON, hashJSON, requireValue } from '../core/lib.ts';
import { READABLE_COLUMNS } from '../model/sheet-readable.ts';
import { CHRISTIAN_STATUS_COLUMN, isBlankCell } from '../model/sheet-tables.ts';

export const MAX_SHEET_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 5002, MAX_COLUMNS = 500, MAX_COMMAND = 24000;
export const gridDigest = (values: unknown[][]) => hashJSON(canonical(values));
export function columnName(index: number) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}

interface Tab { id: number; title: string; width: number; height: number }
export interface Grid extends Tab { values: unknown[][] }
export type Execute = (args: string[]) => Buffer;
// Only a class is reported, never gwscli output, so the operator can act without exposing Sheet contents.
export function stderrClass(stderr: string): 'auth' | 'access' | 'other' {
  if (/sign.?in|log.?in|auth|credential|token|unauthenti|\b401\b/i.test(stderr)) return 'auth';
  return /permission|forbidden|\b403\b|not found|\b404\b/i.test(stderr) ? 'access' : 'other';
}
export type Notice = (kind: ReturnType<typeof stderrClass>) => void;
export const reportNotice: Notice = kind =>
  void process.stderr.write(`gwscli printed a notice (${kind}) on a successful read; its output is not shown.\n`);

function readFailure(result: ReturnType<typeof spawnSync>): [string, string] {
  const error = (result.error as NodeJS.ErrnoException | undefined)?.code, kind = stderrClass(String(result.stderr ?? ''));
  if (error === 'ENOENT' || error === 'EACCES') return ['gwscli did not start; check the request gwscli path.', 'gwscli_not_launched'];
  if (error === 'ENOBUFS') return ['The Sheet read exceeded the migration size limit.', 'sheet_range_full'];
  if (error === 'ETIMEDOUT' || !error && result.signal) return ['The Sheet read timed out.', 'sheet_read_timeout'];
  if (kind === 'auth') return ['gwscli is not signed in for this Sheet. Sign in locally, then retry the read.', 'gwscli_not_signed_in'];
  if (kind === 'access') return ['gwscli cannot open this spreadsheet. Check its ID and account access.', 'sheet_access_denied'];
  return [`Sheet read failed (gwscli exit ${result.status ?? 'unknown'}). Inspect gwscli locally.`, 'sheet_read_failed'];
}

export function executeMigrationCli(executable: string, args: string[], notice: Notice = reportNotice): Buffer {
  const result = spawnSync(executable, args, { shell: false, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, maxBuffer: MAX_SHEET_BYTES,
    env: { ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' } });
  const write = args[1] === 'update_spreadsheet';
  const exited = !result.error && result.status === 0 && result.signal === null;
  // A read that exits cleanly may still print a token-refresh notice; its JSON is validated by the caller.
  if (exited && (!write || result.stderr.length === 0)) {
    if (result.stderr.length > 0) notice(stderrClass(result.stderr.toString()));
    return result.stdout;
  }
  // A write that may have reached the Sheet stays unconfirmed whatever the cause.
  const sent = write && (result.error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT';
  const [message, code] = sent ? ['Unconfirmed Sheet write. Inspect locally; do not retry the mutation.', 'write_unconfirmed'] :
    readFailure(result);
  requireValue(false, message, code);
}

const TAB_FIELDS = ['sheetId', 'title', 'gridProperties.rowCount', 'gridProperties.columnCount'].map(key => `sheets.properties.${key}`);
const GRID_FIELDS = [...TAB_FIELDS, 'sheets.data.startRow', 'sheets.data.startColumn',
  'sheets.data.rowData.values.userEnteredValue', 'sheets.data.rowData.values.effectiveValue',
  'sheets.data.rowData.values.formattedValue'];
const range = (tab: Tab) => `'${tab.title.replace(/'/g, "''")}'!A1:${columnName(tab.width - 1)}${tab.height}`;
export function migrationGrid(execute: Execute, spreadsheetId: string) {
  function get(fields: string[], extra: string[] = []) {
    const value: unknown = decodeJSON(execute(['sheets', 'get_spreadsheet', `--spreadsheetId=${spreadsheetId}`,
      ...extra, ...fields.map(field => `--fields=${field}`)]), 'Sheet response');
    const sheets = (value as { content?: { sheets?: unknown } })?.content?.sheets;
    requireValue(Array.isArray(sheets) && sheets.length > 0 && sheets.length <= 100,
      'Expected bounded Sheet tab metadata.', 'sheet_response_invalid');
    return sheets;
  }
  function tabs(sheets: ReturnType<typeof get>): Tab[] {
    const result = sheets.map(sheet => {
      const { sheetId, title, gridProperties } = sheet?.properties ?? {};
      requireValue(Number.isSafeInteger(sheetId) && sheetId >= 0 && typeof title === 'string',
        'Invalid Sheet tab metadata.', 'sheet_response_invalid');
      return { id: Number(sheetId), title, width: Number(gridProperties?.columnCount), height: Number(gridProperties?.rowCount) };
    });
    requireValue(new Set(result.map(tab => tab.id)).size === result.length &&
      new Set(result.map(tab => tab.title)).size === result.length, 'Duplicate Sheet tab metadata.', 'sheet_response_invalid');
    return result;
  }
  function read(wanted: Tab[]): Grid[] {
    requireValue(wanted.length > 0 && wanted.length <= 3 && wanted.every(({ width, height }) =>
      Number.isInteger(width) && width >= 1 && width <= MAX_COLUMNS &&
      Number.isInteger(height) && height >= 1 && height <= MAX_ROWS),
    'Sheet grid exceeds the migration limit; choose a bounded grid without truncating data.', 'sheet_range_full');
    const sheets = get(GRID_FIELDS, ['--includeGridData', ...wanted.map(tab => `--ranges=${range(tab)}`)]);
    const found = tabs(sheets);
    requireValue(found.length === wanted.length, 'Unexpected tabs in migration read.', 'sheet_response_invalid');
    return wanted.map(tab => {
      const i = found.findIndex(entry => entry.id === tab.id && entry.title === tab.title &&
        entry.width === tab.width && entry.height === tab.height);
      requireValue(i >= 0 && Array.isArray(sheets[i].data) && sheets[i].data.length === 1,
        'A Sheet tab moved or changed size during the read.', 'sheet_response_invalid');
      const { startRow = 0, startColumn = 0, rowData } = sheets[i].data[0];
      requireValue(startRow === 0 && startColumn === 0 && Array.isArray(rowData) && rowData.length <= tab.height,
        'Invalid Sheet grid range.', 'sheet_response_invalid');
      const values: unknown[][] = rowData.map((row: { values?: unknown[] }) => {
        requireValue(row && typeof row === 'object' && (row.values === undefined ||
          Array.isArray(row.values) && row.values.length <= tab.width), 'Invalid Sheet row.', 'sheet_response_invalid');
        const cells = (row.values ?? []).map(cell => {
          requireValue(cell && typeof cell === 'object', 'Invalid Sheet cell.', 'sheet_response_invalid');
          const { userEnteredValue: entered, effectiveValue: effective, formattedValue } =
            cell as { userEnteredValue?: Record<string, unknown>; effectiveValue?: Record<string, unknown>; formattedValue?: string };
          if (entered === undefined && effective === undefined) return '';
          requireValue(entered && effective && Object.keys(entered).length === 1 && Object.keys(effective).length === 1 &&
            gridDigest([[entered]]) === gridDigest([[effective]]),
          'A Sheet cell is a formula, error, or derived value. The migration will not flatten it.', 'sheet_migration_formula');
          const value = Object.values(entered)[0];
          requireValue(typeof entered.stringValue === 'string' || typeof entered.boolValue === 'boolean' ||
            typeof entered.numberValue === 'number' && Number.isFinite(entered.numberValue),
          'A Sheet cell has an unsupported value.', 'sheet_response_invalid');
          const plain = typeof value === 'boolean' ? value ? 'TRUE' : 'FALSE' : String(value);
          requireValue(formattedValue === undefined || formattedValue === plain,
            'A Sheet cell depends on custom formatting. The migration will not flatten it.', 'sheet_migration_format');
          return value;
        });
        while (cells.at(-1) === '') cells.pop();
        return cells;
      });
      while (values.at(-1)?.length === 0) values.pop();
      requireValue(values.length > 0, 'Expected a populated Sheet tab.', 'sheet_response_invalid');
      return { ...tab, values };
    });
  }
  const list = () => tabs(get(TAB_FIELDS));
  const prefix = ['sheets', 'update_spreadsheet', `--spreadsheetId=${spreadsheetId}`];
  const args = (requests: object[]) => [...prefix, ...requests.map(request => `--requests=${JSON.stringify(request)}`)];
  const fits = (command: string[]) => command.reduce((sum, arg) => sum + arg.length + (arg.match(/["\\]/g)?.length ?? 0) + 3, 0) <= MAX_COMMAND;
  const write = (requests: object[]) => {
    const command = args(requests);
    requireValue(fits(command), 'A migration batch exceeds the gwscli command limit.', 'sheet_migration_size');
    execute(command);
  };
  function create(id: number, title: string, values: unknown[][], minimumHeight: number) {
    const cols = values[0].length, rowCount = Math.max(100, minimumHeight, values.length + 2);
    const firstHidden = values[0].findIndex(name => typeof name !== 'string' || !READABLE_COLUMNS.includes(name));
    requireValue(cols <= MAX_COLUMNS - 2 && firstHidden > 0 && rowCount <= MAX_ROWS, 'Trial grid exceeds the migration limit.');
    const sheetRange = { sheetId: id, startRowIndex: 1, endRowIndex: rowCount };
    const dimension = (startIndex: number, endIndex: number) => ({ sheetId: id, dimension: 'COLUMNS', startIndex, endIndex });
    const faith = values[0].indexOf(CHRISTIAN_STATUS_COLUMN);
    const format = (startColumnIndex: number, endColumnIndex: number, userEnteredFormat: object, fields: string) => ({
      repeatCell: { range: { ...sheetRange, startColumnIndex, endColumnIndex }, cell: { userEnteredFormat }, fields }
    });
    const prepare: object[] = [
      { addSheet: { properties: { sheetId: id, title,
        gridProperties: { rowCount, columnCount: cols + 2, frozenRowCount: 1, frozenColumnCount: 1 } } } },
      { addDimensionGroup: { range: dimension(firstHidden, cols) } },
      { updateDimensionGroup: { dimensionGroup: { range: dimension(firstHidden, cols), depth: 1, collapsed: true }, fields: 'collapsed' } },
      ...values[0].slice(0, firstHidden).map((name, i) => ({ updateDimensionProperties: {
        range: dimension(i, i + 1), properties: { pixelSize: name === 'Postal addresses' ? 320 : name === CHRISTIAN_STATUS_COLUMN ? 130 : 215 },
        fields: 'pixelSize'
      } })),
      format(0, firstHidden, { wrapStrategy: 'WRAP' }, 'userEnteredFormat.wrapStrategy'),
      ...[[0, faith < 0 ? firstHidden : faith], [faith + 1, faith < 0 ? 0 : firstHidden]]
        .filter(([start, end]) => end > start).map(([start, end]) =>
          format(start, end, { numberFormat: { type: 'TEXT' } }, 'userEnteredFormat.numberFormat')),
      // Checkboxes cover only planned rows: Sheets fills each checkbox cell with FALSE, which would turn spare rows into data.
      ...(faith < 0 || values.length < 2 ? [] : [{ setDataValidation: { range: { ...sheetRange, endRowIndex: values.length,
        startColumnIndex: faith, endColumnIndex: faith + 1 },
        rule: { condition: { type: 'BOOLEAN' }, strict: true, showCustomUi: true } } }])
    ];
    const batches: object[][] = [];
    let start = 0, pending: { values: object[] }[] = [];
    const update = (rowIndex: number, rows: { values: object[] }[]) => [{ updateCells: {
      start: { sheetId: id, rowIndex, columnIndex: 0 }, fields: 'userEnteredValue', rows
    } }];
    values.forEach((row, rowIndex) => {
      const cells = row.map(value => {
        if (isBlankCell(value)) return {};
        requireValue(typeof value === 'string' && value.length <= 50000 || typeof value === 'boolean' ||
          typeof value === 'number' && Number.isFinite(value), 'Unsupported trial cell value.');
        const userEnteredValue = typeof value === 'boolean' ? { boolValue: value } : typeof value === 'number' ?
          { numberValue: value } : { stringValue: value };
        return { userEnteredValue };
      });
      while (cells.length && !('userEnteredValue' in cells.at(-1)!)) cells.pop();
      const entry = { values: cells };
      requireValue(fits(args(update(rowIndex, [entry]))), 'A trial row is too long for gwscli; nothing was created.', 'sheet_migration_size');
      if (!fits(args(update(start, [...pending, entry])))) {
        batches.push(update(start, pending));
        start = rowIndex;
        pending = [];
      }
      pending.push(entry);
    });
    if (pending.length) batches.push(update(start, pending));
    requireValue(batches.length < 60, 'Trial exceeds the 60 write call budget; nothing was created.', 'sheet_migration_size');
    write(prepare);
    for (const updates of batches) write(updates);
  }
  return { list, read, create, rename: (changes: { id: number; title: string }[]) => write(changes.map(({ id, title }) =>
    ({ updateSheetProperties: { properties: { sheetId: id, title }, fields: 'title' } }))
  ) };
}
