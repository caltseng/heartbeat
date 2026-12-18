import { canonical, createGuard, hash, instant, isDigest } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';

export const sheetGuard: (condition: unknown, message: string, code?: string) => asserts condition =
  createGuard('invalid_sheet_v2');
export const sheetDigest = (value: unknown) => hash(JSON.stringify(canonical(value)) ?? 'undefined');

export const TABLES = {
  people: { title: 'People', required: ['Person ID', 'Name', 'Household ID', 'Primary email', 'Primary phone', 'Is self'],
    optional: ['Tags', 'Contact interval (months)'] },
  households: { title: 'Households', required: ['Household ID', 'Household name'], optional: ['Contact interval (months)'] },
  methods: { title: 'Additional contact methods', required: ['Method ID', 'Owner type', 'Owner ID', 'Kind', 'Value'],
    optional: ['Label'] },
  tags: { title: 'Tag catalogue', required: ['Tag'], optional: ['Parent'] },
  connections: { title: 'Connections', required: ['Connection', 'People', 'Contact methods', 'Desired contact intervals',
    'Source generation (generated)'], optional: [] },
  activity: { title: 'Activity', required: ['Person ID', 'Last observed direct activity', 'Observed direct-contact days',
    'Observation window', 'Source snapshot / as-of', 'Coverage', 'Outreach / snooze', 'Source generation (generated)'],
    optional: [] }
} as const;
export type Table = keyof typeof TABLES;
export const CANONICAL_TABLES = ['people', 'households', 'methods', 'tags'] as const;
export type CanonicalTable = typeof CANONICAL_TABLES[number];
export type ViewTable = 'connections' | 'activity';
export const marker = (table: Table) => `heartbeat/sheet/v2/${table}`;
export const columnsFor = (table: Table): string[] => [...TABLES[table].required, ...TABLES[table].optional];

export type SheetValue = string | number | boolean | null;
export interface SheetCell {
  value: SheetValue | unknown[];
  formula?: string;
  format?: Record<string, unknown>;
  validation?: Record<string, unknown>;
  note?: string;
}
export type Grid = (SheetCell | null)[][];
export interface TabIdentity {
  id: string;
  title: string;
  marker?: string;
}
export interface TabLayout {
  frozenRows: number;
  filter?: { fromColumn: number; toColumn: number };
  hiddenRows?: number[];
  hiddenColumns?: number[];
  protections?: { firstColumn: number; lastColumn: number; fromRow?: number; toRow?: number }[];
  archive?: { label: 'Legacy archive (not authoritative)'; protected: true };
  hidden?: boolean;
  formatting?: Record<string, unknown>;
}
export interface RichTab extends TabIdentity {
  layout: TabLayout;
  rows: Grid;
}
export interface BoundedRange {
  sheetId: string;
  // One-based, inclusive A1 rectangle, with final row and column reserved as sentinels.
  maxRows: number;
  maxColumns: number;
}
interface Capture extends RichTab {
  range: BoundedRange;
  hasOutsideData: boolean;
}
export interface Manifest {
  dataClass: unknown;
  spreadsheetId: string;
  revision: number;
  observedAt: string;
  tabs: TabIdentity[];
}
export type SheetWrite =
  | { kind: 'add'; tab: RichTab }
  | { kind: 'archive'; sheetId: string }
  | { kind: 'generated'; sheetId: string; width: number; values: SheetValue[][] };
export interface SheetV2Adapter {
  dataClass: unknown;
  capabilities: { richRanges: boolean; ownedWrites: boolean; maintenanceWindow: boolean };
  schemaDigest(): string;
  manifest(): Manifest;
  readRanges(ranges: readonly BoundedRange[]): Capture[];
  write?(writes: readonly SheetWrite[]): void;
}
export interface WorkbookPin {
  spreadsheetId: string;
  schemaDigest: string;
}
export interface TablePin extends BoundedRange {
  headers: string[];
}

const nameKey = (name: string) => name.normalize('NFKC').toLowerCase();
const MAX_WORKBOOK_TABS = 100;
export const WINDOWS = { maxRows: 5002, maxColumns: 500, maxCells: 250_000, maxBytes: 10 * 1024 * 1024 } as const;
export const literal = (value: SheetValue): SheetCell => ({ value });
export const grid = (values: SheetValue[][]): Grid => values.map(row => row.map(literal));

export function openWorkbook(dataClass: unknown, adapter: SheetV2Adapter, pin: WorkbookPin): Manifest {
  requireSyntheticV2(dataClass);
  requireSyntheticV2(adapter?.dataClass);
  sheetGuard(adapter.capabilities?.richRanges, 'Values-only clients cannot certify workbook preservation.',
    'sheet_v2_unsupported');
  sheetGuard(isDigest(pin?.schemaDigest) && adapter.schemaDigest() === pin.schemaDigest,
    'The pinned workbook adapter schema changed.', 'sheet_schema_changed');
  const manifest = adapter.manifest();
  requireSyntheticV2(manifest?.dataClass);
  sheetGuard(typeof pin.spreadsheetId === 'string' && pin.spreadsheetId.trim() !== '' &&
    manifest.spreadsheetId === pin.spreadsheetId, 'Workbook identity changed.', 'sheet_v2_conflict');
  sheetGuard(Number.isSafeInteger(manifest.revision) && manifest.revision >= 0, 'Invalid workbook revision.');
  instant(manifest.observedAt, 'Workbook observation time');
  sheetGuard(Array.isArray(manifest.tabs) && manifest.tabs.length <= MAX_WORKBOOK_TABS && manifest.tabs.every(tab =>
    typeof tab?.id === 'string' && tab.id.trim() !== '' && typeof tab.title === 'string' && tab.title.trim() !== '' &&
    (tab.marker === undefined || typeof tab.marker === 'string')), 'Invalid workbook tab identities.');
  sheetGuard(new Set(manifest.tabs.map(tab => tab.id)).size === manifest.tabs.length &&
    new Set(manifest.tabs.map(tab => nameKey(tab.title))).size === manifest.tabs.length &&
    new Set(manifest.tabs.flatMap(tab => tab.marker?.startsWith('heartbeat/sheet/v2/') ? [tab.marker] : [])).size ===
    manifest.tabs.filter(tab => tab.marker?.startsWith('heartbeat/sheet/v2/')).length,
  'Duplicate tab identity, title or managed marker.', 'sheet_v2_collision');
  return manifest;
}

export function requireTab(manifest: Manifest, table: Table, id: string): void {
  const byId = manifest.tabs.find(tab => tab.id === id);
  const byTitle = manifest.tabs.find(tab => nameKey(tab.title) === nameKey(TABLES[table].title));
  const byMarker = manifest.tabs.find(tab => tab.marker === marker(table));
  sheetGuard(byId && byId === byTitle && byId === byMarker && byId.title === TABLES[table].title,
    'Managed tab ID, title or marker did not match the selected contract.', 'sheet_v2_collision');
}

export function requireFreeTabs(manifest: Manifest, tabs: readonly RichTab[]): void {
  sheetGuard(manifest.tabs.length + tabs.length <= MAX_WORKBOOK_TABS,
    'Seed would exceed the workbook tab limit.', 'sheet_budget_exhausted');
  sheetGuard(new Set(tabs.map(tab => tab.id)).size === tabs.length && !tabs.some(tab =>
    manifest.tabs.some(existing => tab.id === existing.id || nameKey(tab.title) === nameKey(existing.title) ||
      tab.marker === existing.marker)), 'Cannot seed over an existing tab ID, title or marker.', 'sheet_v2_collision');
}

function isValue(value: unknown): value is SheetValue {
  return value === null || typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value));
}

export function populated(cell: SheetCell | null | undefined): boolean {
  return !!cell && (cell.formula !== undefined || cell.value !== '' && cell.value !== null || cell.note !== undefined);
}

function requireCaptureBudget(captures: readonly Capture[]): void {
  sheetGuard(Buffer.byteLength(JSON.stringify(captures)) <= WINDOWS.maxBytes,
    'Sheet capture exceeds the response byte budget.', 'sheet_budget_exhausted');
}

export function requireReadBackBudget(tabs: readonly RichTab[], ranges: readonly BoundedRange[]): void {
  sheetGuard(ranges.reduce((size, range) => size + range.maxRows * range.maxColumns, 0) <= WINDOWS.maxCells,
    'Proposed write would exceed the bounded read-back cell budget.', 'sheet_budget_exhausted');
  requireCaptureBudget(tabs.map((tab, index) => {
    const { sheetId, maxRows, maxColumns } = ranges[index];
    return { ...tab, range: { sheetId, maxRows, maxColumns }, hasOutsideData: false };
  }));
}

export function readBounded(adapter: SheetV2Adapter, manifest: Manifest, ranges: readonly BoundedRange[]): Capture[] {
  let budget = 0;
  sheetGuard(ranges.length > 0 && ranges.length <= CANONICAL_TABLES.length &&
    new Set(ranges.map(range => range.sheetId)).size === ranges.length, 'Choose distinct bounded ranges.');
  for (const range of ranges) {
    sheetGuard(manifest.tabs.some(tab => tab.id === range.sheetId) &&
      Number.isSafeInteger(range.maxRows) && range.maxRows >= 2 && range.maxRows <= WINDOWS.maxRows &&
      Number.isSafeInteger(range.maxColumns) && range.maxColumns >= 2 && range.maxColumns <= WINDOWS.maxColumns,
    'Choose exact finite A1 bounds for a declared tab.');
    budget += range.maxRows * range.maxColumns;
  }
  sheetGuard(budget <= WINDOWS.maxCells, 'Read would exceed the workbook cell budget.', 'sheet_budget_exhausted');
  const requested = ranges.map(({ sheetId, maxRows, maxColumns }) => ({ sheetId, maxRows, maxColumns }));
  const captures = adapter.readRanges(requested);
  sheetGuard(Array.isArray(captures) && captures.length === requested.length, 'Missing bounded Sheet response.');
  for (const [index, capture] of captures.entries()) {
    const range = requested[index], tab = manifest.tabs.find(tab => tab.id === range.sheetId);
    sheetGuard(capture?.id === range.sheetId && capture.title === tab?.title && capture.marker === tab?.marker &&
      sheetDigest(capture.range) === sheetDigest(range), 'Read returned an unexpected or shifted range.', 'sheet_v2_conflict');
    sheetGuard(capture.layout && Number.isSafeInteger(capture.layout.frozenRows) && capture.layout.frozenRows >= 0 &&
      Array.isArray(capture.rows) && capture.rows.length <= range.maxRows &&
      capture.rows.every(row => Array.isArray(row) && row.length <= range.maxColumns &&
        row.every(cell => cell === null || cell && typeof cell === 'object' &&
          (isValue(cell.value) || Array.isArray(cell.value) && cell.value.length <= 500) &&
          (cell.formula === undefined || typeof cell.formula === 'string'))), 'Invalid rich Sheet response.');
    sheetGuard(typeof capture.hasOutsideData === 'boolean',
      'Client cannot certify the bounded rectangle does not omit populated cells.', 'sheet_v2_unsupported');
    sheetGuard(!(capture.hasOutsideData || capture.rows[range.maxRows - 1]?.some(populated) ||
      capture.rows.some(row => populated(row[range.maxColumns - 1]))),
    'The selected range reached a populated boundary; no truncated result is accepted.', 'sheet_range_filled');
  }
  requireCaptureBudget(captures);
  return captures;
}

export function cellValue(cell: SheetCell | null | undefined): SheetValue {
  const value = cell?.value ?? null;
  sheetGuard(cell?.formula === undefined && isValue(value), 'Managed cells must be scalar literals, not formulas or arrays.');
  return value === '' ? null : value;
}

export function tableRows(capture: RichTab, pin: TablePin, required: readonly string[], scanAll = false) {
  const index = new Map(pin.headers.map((header, offset) => [header, offset]));
  sheetGuard(pin.headers.length > 0 && pin.headers.length < pin.maxColumns && index.size === pin.headers.length &&
    pin.headers.every(header => typeof header === 'string' && header.trim() !== '') &&
    required.every(header => index.has(header)), 'Invalid pinned header contract.');
  const header = capture.rows[0];
  sheetGuard(header && pin.headers.every((name, offset) => cellValue(header[offset]) === name) &&
    !header.slice(pin.headers.length).some(populated), 'Managed header or column coordinates changed.', 'sheet_schema_changed');
  return capture.rows.slice(1).flatMap((cells, offset) => {
    if (!(scanAll ? cells.some(populated) : required.some(name => populated(cells[index.get(name) ?? -1])))) return [];
    return [{ row: offset + 2, get: (name: string) => cellValue(cells[index.get(name) ?? -1]),
      legacyArray: (name: string) => {
        const cell = cells[index.get(name) ?? -1];
        sheetGuard(cell?.formula === undefined, 'Legacy method/tag cells must not be formulas.');
        return cell?.value ?? null;
      },
      column: (name: string) => (index.get(name) ?? -1) + 1 }];
  });
}

export function requireWriteWindow(adapter: SheetV2Adapter): NonNullable<SheetV2Adapter['write']> {
  sheetGuard(adapter.capabilities.ownedWrites && adapter.capabilities.maintenanceWindow && adapter.write,
    'Exact rich writes and a controlled no-edit window are unsupported; use the proposal only.', 'sheet_v2_unsupported');
  return adapter.write.bind(adapter);
}

const writing = new WeakSet<SheetV2Adapter>();
export function withSheetWriter<T>(adapter: SheetV2Adapter, action: () => T): T {
  sheetGuard(!writing.has(adapter), 'Another local workbook writer is active.', 'sheet_v2_conflict');
  writing.add(adapter);
  try { return action(); } finally { writing.delete(adapter); }
}
