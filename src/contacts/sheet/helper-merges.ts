import { canonical, hashJSON, requireValue } from '../core/lib.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { DETAIL_ARRAY_FIELDS } from '../model/preview-sheet.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, MERGED_INTO_COLUMN, friendshipTagKey, isBlankCell,
  isFormattedChristianStatus, parseChristianStatus, parseFriendshipTags, resolveSheetAliases } from '../model/sheet-tables.ts';
import type { SavedCell } from './helper-saves.ts';

type Pair = [string, string];
type Cell = string | number | boolean | null;
export type EnteredCell = Cell | { formulaValue: string };
export type MergeGrid = { sheetId: number; values: unknown[][]; entered: EnteredCell[][] };

const rowIndices = (values: unknown[][]) => {
  const id = values[0].indexOf('Contact ID');
  return new Map(values.slice(1).flatMap((cells, i) =>
    typeof cells[id] === 'string' && cells[id] !== '' ? [[String(cells[id]), i + 1] as const] : []));
};
const explicitStatus = (value: unknown): boolean | null =>
  typeof value === 'boolean' || isFormattedChristianStatus(value) || value === 'christian' || value === 'not_christian'
    ? parseChristianStatus(value) : null;
const same = (a: unknown, b: unknown) => hashJSON(canonical(a)) === hashJSON(canonical(b));
const normalizedRow = (row: unknown[] | undefined, marker: number) => {
  const cells = row?.map((value, column) => column === marker ? null : value ?? null) ?? [];
  while (cells.length && cells.at(-1) === null) cells.pop();
  return cells;
};

// Bind the reviewed rows, column layout and dependent aliases, not an unrelated edit elsewhere in the Sheet.
export function mergeState({ sheetId, values, entered }: MergeGrid, ids: Pair) {
  const rows = rowIndices(values), marker = values[0].indexOf(MERGED_INTO_COLUMN);
  const rawLinks = [...rows].map(([id, row]) => [id, values[row][marker]] as const);
  const targets = resolveSheetAliases(rawLinks);
  const related = rawLinks.filter(([id]) => ids.includes(id) || ids.includes(targets.get(id))).sort(([a], [b]) => a.localeCompare(b));
  const participants = [...new Set([...ids, ...related.map(([id]) => id)])];
  return hashJSON([sheetId, normalizedRow(values[0], -1), normalizedRow(entered[0], -1),
    participants.map(id => {
      const row = rows.get(id);
      return [id, row, values[row]?.[marker] ?? null, entered[row]?.[marker] ?? null,
        normalizedRow(values[row], marker), normalizedRow(entered[row], marker)];
    })]);
}

export function withMergeCells<T>(values: T[][], cells: SavedCell[], value: (cell: SavedCell) => T): T[][] {
  const next = values.map(row => [...row]);
  for (const cell of cells) {
    while (next[cell.row].length < cell.column) next[cell.row].push(null);
    next[cell.row][cell.column] = value(cell);
  }
  return next;
}

export function planSheetMerge(grid: MergeGrid, snapshot: ContactSnapshot, ids: Pair, limit: number, choice?: boolean) {
  const { values, entered } = grid, [headers] = values, rows = rowIndices(values);
  const active = new Map(snapshot.contacts.map(contact => [contact.id, contact]));
  const contacts = ids.map(id => active.get(id));
  requireValue(ids[0] !== ids[1] && contacts.every(Boolean),
    'One of these rows was merged, moved or removed. Nothing was written.', 'invalid_merge');
  requireValue(Boolean(contacts[0].business) === Boolean(contacts[1].business),
    'A business and a person cannot be merged.', 'invalid_merge');
  const exact = (row: number, column: number): Cell => {
    const value = entered[row]?.[column] ?? null;
    requireValue((value === null || typeof value !== 'object') && value === (values[row]?.[column] ?? null),
      'The merge would overwrite a formula or a cell without a plain value. Nothing was written.', 'invalid_merge');
    return value;
  };
  const measure = (id: string) => {
    const fields = active.get(id).sheet.fields, row = values[rows.get(id)];
    return headers.reduce<number>((count, header, column) => {
      if (header === 'Contact ID' || header === MERGED_INTO_COLUMN) return count;
      if (header === CHRISTIAN_STATUS_COLUMN) return count + Number(explicitStatus(row[column]) !== null);
      const value = fields[header as string];
      return count + (Array.isArray(value) ? value.length : isBlankCell(value) ? 0 : 1);
    }, 0);
  };
  const [survivor, duplicate] = [...ids].sort((a, b) => measure(b) - measure(a) || rows.get(a) - rows.get(b));
  const keep = rows.get(survivor), alias = rows.get(duplicate);
  const keyColumn = headers.indexOf('Contact ID');
  requireValue(exact(0, keyColumn) === 'Contact ID' && exact(keep, keyColumn) === survivor && exact(alias, keyColumn) === duplicate,
    'Both rows need plain Contact IDs.', 'invalid_merge');
  const cells: SavedCell[] = [];
  const set = (row: number, column: number, written: Cell, header: string) => {
    const prior = exact(row, column);
    if (prior === written) return;
    if (row && column < headers.length) requireValue(exact(0, column) === header, 'A Sheet header changed.', 'invalid_merge');
    cells.push({ tab: 'selected', row, column, prior, written, header,
      key: row ? { column: keyColumn, header: 'Contact ID', value: row === keep ? survivor : duplicate } : null });
  };
  let marker = headers.indexOf(MERGED_INTO_COLUMN);
  if (marker < 0) {
    marker = headers.length;
    requireValue(marker < limit && values.every(row => isBlankCell(row[marker])),
      'The Sheet has no room for a merged-row column.', 'invalid_merge');
    set(0, marker, MERGED_INTO_COLUMN, MERGED_INTO_COLUMN);
  }
  requireValue(isBlankCell(exact(keep, marker)), 'The surviving row already has a merge marker.', 'invalid_merge');
  set(alias, marker, survivor, MERGED_INTO_COLUMN);
  const keepFields = active.get(survivor).sheet.fields, aliasFields = active.get(duplicate).sheet.fields;
  for (const field of DETAIL_ARRAY_FIELDS) {
    const a = keepFields[field] as unknown[], b = aliasFields[field] as unknown[];
    const seen = new Set(a.map(value => JSON.stringify(canonical(value))));
    const union = [...a];
    for (const value of b) {
      const key = JSON.stringify(canonical(value));
      if (!seen.has(key)) { seen.add(key); union.push(value); }
    }
    requireValue(union.length <= 500, 'The combined row has too many details to save without losing data.', 'invalid_merge');
    if (union.length > a.length) set(keep, headers.indexOf(field), JSON.stringify(union), field);
  }
  const name = headers.indexOf('Name');
  if (isBlankCell(values[keep][name]) && !isBlankCell(values[alias][name]))
    set(keep, name, exact(alias, name), 'Name');
  const tags = headers.indexOf(FRIENDSHIP_TAGS_COLUMN);
  if (tags >= 0) {
    const prior = parseFriendshipTags(values[keep][tags]), seen = new Set(prior.map(friendshipTagKey));
    const union = [...prior, ...parseFriendshipTags(values[alias][tags]).filter(tag => !seen.has(friendshipTagKey(tag)))];
    parseFriendshipTags(union);
    if (union.length > prior.length) set(keep, tags, JSON.stringify(union), FRIENDSHIP_TAGS_COLUMN);
  }
  const status = headers.indexOf(CHRISTIAN_STATUS_COLUMN);
  const keepStatus = explicitStatus(values[keep][status]), aliasStatus = explicitStatus(values[alias][status]);
  const christianConflict = keepStatus !== null && aliasStatus !== null && keepStatus !== aliasStatus;
  const desired = christianConflict ? choice : keepStatus ?? aliasStatus;
  if (status >= 0 && desired !== null && desired !== undefined && desired !== keepStatus)
    set(keep, status, desired, CHRISTIAN_STATUS_COLUMN);
  const nameOf = (id: string) => active.get(id).displayName ?? 'Unnamed contact';
  return { cells, survivor, summary: `Merged ${nameOf(duplicate)} into ${nameOf(survivor)}`, christianConflict,
    names: [nameOf(survivor), nameOf(duplicate)], rows: [keep + 1, alias + 1],
    ...(christianConflict ? { statuses: [keepStatus, aliasStatus] } : {}) };
}
