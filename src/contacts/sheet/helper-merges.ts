import { canonical, decodeJSON, hashJSON, requireValue } from '../core/lib.ts';
import { capturedPhoneKey, mailboxKey } from '../core/identity.ts';
import type { ContactSnapshot, PreviewContact } from '../model/contact-data.ts';
import { chartTag } from '../model/decision-keys.ts';
import { sheetBusinessEvidence } from '../model/connection-identity.ts';
import { DETAIL_ARRAY_FIELDS, detailColumns, LEGACY_FAITH_COLUMN, readableSheet, sheetFaith, writeSheetDetail } from '../model/sheet-readable.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, MERGED_INTO_COLUMN, MERGE_ADDED_MAILBOXES_COLUMN,
  MERGE_INHERITED_PHONES_COLUMN, MERGE_SHARED_PHONES_COLUMN,
  friendshipTagKey, isBlankCell, isFormattedChristianStatus, parseChristianStatus, parseFriendshipTags, resolveSheetAliases,
  writeSheetTags } from '../model/sheet-tables.ts';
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
const normalizedRow = (row: unknown[] | undefined, marker: number) => {
  const cells = row?.map((value, column) => column === marker ? null : value ?? null) ?? [];
  while (cells.length && cells.at(-1) === null) cells.pop();
  return cells;
};

export function mergeAliasState({ sheetId, values, entered }: MergeGrid, ids: Pair) {
  const rows = rowIndices(values), key = values[0].indexOf('Contact ID'), marker = values[0].indexOf(MERGED_INTO_COLUMN);
  const rawLinks = [...rows].map(([id, row]) => [id, values[row][marker]] as const);
  const targets = resolveSheetAliases(rawLinks);
  const participants = [...new Set([...ids, ...rawLinks.map(([id]) => id).filter(id => ids.includes(targets.get(id)))])].sort();
  return hashJSON([sheetId, key, marker, entered[0]?.[key] ?? null, entered[0]?.[marker] ?? null,
    participants.map(id => {
      const row = rows.get(id);
      return [id, row, entered[row]?.[key] ?? null, values[row]?.[marker] ?? null, entered[row]?.[marker] ?? null];
    })]);
}

// Review pins the full evidence; old journals also used this digest for Undo.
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

export function mergeCellsMatch({ values, entered }: MergeGrid, cells: SavedCell[], expected: (cell: SavedCell) => unknown) {
  return cells.every(cell => {
    const value = expected(cell);
    return (values[0]?.[cell.column] ?? null) === cell.header && (entered[0]?.[cell.column] ?? null) === cell.header &&
      (entered[cell.row]?.[cell.column] ?? null) === value && (values[cell.row]?.[cell.column] ?? null) === value;
  });
}

export function withMergeCells<T>(values: T[][], cells: SavedCell[], value: (cell: SavedCell) => T): T[][] {
  const next = values.map(row => [...row]);
  for (const cell of cells) {
    while (next[cell.row].length < cell.column) next[cell.row].push(null);
    next[cell.row][cell.column] = value(cell);
  }
  return next;
}

export function sheetMergeBusiness(page: Buffer, saved: string | undefined) {
  const match = page.toString('utf8').match(/<script id="sheet-business-data" type="application\/json">([^<]*)<\/script>/);
  const rows = match ? decodeJSON(Buffer.from(match[1]), 'Sheet business data') : null;
  type BusinessRow = { tag: string; aliases: string[]; basis: string | null; evidence?: string };
  const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
  requireValue(Array.isArray(rows) && rows.every((row: BusinessRow) =>
    row && typeof row.tag === 'string' && strings(row.aliases) &&
    (row.basis === null || ['contacts', 'rule', 'automated'].includes(row.basis))),
  'Refresh your Heartbeat dashboard before merging rows.', 'invalid_merge');
  const choices = saved === undefined ? {} : decodeJSON(Buffer.from(saved), 'Saved business choices');
  requireValue(choices && typeof choices === 'object' && !Array.isArray(choices) &&
    (saved === undefined || [choices.hide, choices.show, choices.combine].every(Array.isArray)) &&
    (choices.business === undefined || strings(choices.business)) &&
    (choices.person === undefined || strings(choices.person)), 'Could not verify saved business choices.', 'invalid_merge');
  const marked = new Set<string>(choices.business), dismissed = new Set<string>(choices.person);
  const byTag = new Map<string, BusinessRow>(), counts = new Map<string, number>();
  for (const row of rows as BusinessRow[]) {
    byTag.set(row.tag, row);
    for (const alias of row.aliases) counts.set(alias, (counts.get(alias) ?? 0) + 1);
  }
  return (contact: PreviewContact) => {
    const tag = chartTag('', contact.sourceKey), row = byTag.get(tag);
    requireValue(row, 'Refresh your Heartbeat dashboard before merging rows.', 'invalid_merge');
    const aliases = row.aliases.filter(alias => !byTag.has(alias) && counts.get(alias) === 1);
    if (dismissed.has(tag)) return false;
    if (marked.has(tag)) return true;
    if (aliases.some(alias => dismissed.has(alias))) return false;
    if (aliases.some(alias => marked.has(alias))) return true;
    requireValue(contact.business || (row.basis === 'contacts' ? false :
      row.basis === null || row.evidence === sheetBusinessEvidence(contact)),
      'The Sheet business status changed. Refresh your Heartbeat dashboard before merging rows.', 'invalid_merge');
    return Boolean(contact.business || row.basis);
  };
}

export function planSheetMerge(grid: MergeGrid, snapshot: ContactSnapshot, ids: Pair, {
  limit, isBusiness, choice,
}: { limit: number; isBusiness: (contact: PreviewContact) => boolean; choice?: boolean }) {
  const { values, entered } = grid, [headers] = values, rows = rowIndices(values);
  const readable = readableSheet(headers), faithDetail = readable ? headers.indexOf(LEGACY_FAITH_COLUMN) : -1;
  const faithAt = (row: unknown[], column: number) => explicitStatus(sheetFaith(row[column], row[faithDetail]));
  const active = new Map(snapshot.contacts.map(contact => [contact.id, contact]));
  const contacts = ids.map(id => active.get(id));
  requireValue(ids[0] !== ids[1] && contacts.every(Boolean),
    'One of these rows was merged, moved or removed. Nothing was written.', 'invalid_merge');
  const businesses = contacts.map(isBusiness), business = businesses[0];
  requireValue(business === businesses[1],
    'A business and a person cannot be merged.', 'invalid_merge');
  const exact = (row: number, column: number): Cell => {
    const value = entered[row]?.[column] ?? null, live = values[row]?.[column] ?? null;
    if (value === null && live === null) return null;
    requireValue(typeof value !== 'object' && value === live,
      'The merge would overwrite a formula or a cell without a plain value. Nothing was written.', 'invalid_merge');
    return value;
  };
  const measure = (id: string) => {
    const fields = active.get(id).sheet.fields, row = values[rows.get(id)];
    return headers.reduce<number>((count, header, column) => {
      if (header === 'Contact ID' || header === MERGED_INTO_COLUMN ||
        header === MERGE_INHERITED_PHONES_COLUMN || header === MERGE_SHARED_PHONES_COLUMN ||
        header === MERGE_ADDED_MAILBOXES_COLUMN) return count;
      if (header === CHRISTIAN_STATUS_COLUMN) return count + Number(faithAt(row, column) !== null);
      if (readable && header === 'Also known as') return count;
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
  const set = (row: number, column: number, written: Cell, header: string, trackUnchanged = false) => {
    const prior = exact(row, column);
    if (prior === written && !trackUnchanged) return;
    if (row && column < headers.length) requireValue(exact(0, column) === header, 'A Sheet header changed.', 'invalid_merge');
    cells.push({ tab: 'selected', row, column, prior, written, header,
      key: row ? { column: keyColumn, header: 'Contact ID', value: row === keep ? survivor : duplicate } : null });
  };
  let nextColumn = headers.length;
  const addColumn = (header: string) => {
    const column = nextColumn++;
    requireValue(column < limit && values.every(row => isBlankCell(row[column])),
      `The Sheet has no room for the ${header} column.`, 'invalid_merge');
    set(0, column, header, header);
    return column;
  };
  let marker = headers.indexOf(MERGED_INTO_COLUMN);
  if (marker < 0) marker = addColumn(MERGED_INTO_COLUMN);
  requireValue(isBlankCell(exact(keep, marker)), 'The surviving row already has a merge marker.', 'invalid_merge');
  set(alias, marker, survivor, MERGED_INTO_COLUMN);
  const phones = (id: string) => active.get(id).addresses.flatMap(({ type, value }) => {
    const key = type === 'phone' ? capturedPhoneKey(value) : null;
    return key === null ? [] : [key];
  });
  const addedPhones = phones(duplicate), priorPhones = new Set(phones(survivor));
  const priorInherited = active.get(survivor).sheet.inheritedPhoneKeys;
  if (addedPhones.length && priorInherited !== null) {
    const inherited = [...new Set([...(priorInherited ?? []).filter(key => priorPhones.has(key)),
      ...addedPhones.filter(key => !priorPhones.has(key))])].sort();
    let column = headers.indexOf(MERGE_INHERITED_PHONES_COLUMN);
    if (column < 0) column = addColumn(MERGE_INHERITED_PHONES_COLUMN);
    set(keep, column, JSON.stringify(inherited), MERGE_INHERITED_PHONES_COLUMN);
  }
  // Record sharing between the two active rows even when an older merge obscures original ownership.
  const sharedPhones = [...new Set(addedPhones.filter(key => priorPhones.has(key)))].sort();
  let sharedColumn = headers.indexOf(MERGE_SHARED_PHONES_COLUMN);
  if (sharedPhones.length || !isBlankCell(values[alias][sharedColumn])) {
    if (sharedColumn < 0) sharedColumn = addColumn(MERGE_SHARED_PHONES_COLUMN);
    set(alias, sharedColumn, sharedPhones.length ? JSON.stringify(sharedPhones) : null, MERGE_SHARED_PHONES_COLUMN);
  }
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
    if (union.length > a.length) {
      const encoded = writeSheetDetail(field, union, readable);
      const columns = detailColumns(field, readable);
      columns.forEach((header, i) => {
        const column = headers.indexOf(header);
        requireValue(column >= 0, 'The Sheet has lost a contact detail column.', 'invalid_merge');
        set(keep, column, encoded[i], header, columns.length > 1);
      });
    }
  }
  const name = headers.indexOf('Name');
  const addName = isBlankCell(values[keep][name]) && !isBlankCell(values[alias][name]);
  if (addName)
    set(keep, name, exact(alias, name), 'Name');
  const sourceBusiness = active.get(survivor).business;
  if (business && (!sourceBusiness || sourceBusiness === 'company' && addName)) {
    const header = headers.includes('business') ? 'business' : 'Business';
    const column = headers.includes(header) ? headers.indexOf(header) : addColumn(header);
    set(keep, column, true, header);
  }
  const tags = headers.indexOf(FRIENDSHIP_TAGS_COLUMN);
  if (tags >= 0) {
    const prior = parseFriendshipTags(values[keep][tags], readable), seen = new Set(prior.map(friendshipTagKey));
    const union = [...prior, ...parseFriendshipTags(values[alias][tags], readable).filter(tag => !seen.has(friendshipTagKey(tag)))];
    parseFriendshipTags(union);
    if (union.length > prior.length) set(keep, tags, writeSheetTags(union, readable), FRIENDSHIP_TAGS_COLUMN);
  }
  const status = headers.indexOf(CHRISTIAN_STATUS_COLUMN);
  const keepStatus = faithAt(values[keep], status), aliasStatus = faithAt(values[alias], status);
  const christianConflict = keepStatus !== null && aliasStatus !== null && keepStatus !== aliasStatus;
  const desired = christianConflict ? choice : keepStatus ?? aliasStatus;
  if (status >= 0 && desired !== null && desired !== undefined && desired !== keepStatus) {
    set(keep, status, desired, CHRISTIAN_STATUS_COLUMN);
    if (faithDetail >= 0) set(keep, faithDetail, null, LEGACY_FAITH_COLUMN, true);
  }
  const mailboxes = (id: string) => active.get(id).addresses.flatMap(({ type, value }) => {
    const key = type === 'email' ? mailboxKey(value) : null;
    return key === null ? [] : [key];
  });
  const aliasMailboxes = mailboxes(duplicate);
  let mailboxColumn = headers.indexOf(MERGE_ADDED_MAILBOXES_COLUMN);
  if (mailboxColumn < 0 && aliasMailboxes.length)
    mailboxColumn = addColumn(MERGE_ADDED_MAILBOXES_COLUMN);
  if (mailboxColumn >= 0 && (aliasMailboxes.length || !isBlankCell(values[alias][mailboxColumn]))) {
    const prior = new Set(mailboxes(survivor));
    const added = [...new Set(aliasMailboxes.filter(key => !prior.has(key)))].sort();
    set(alias, mailboxColumn, JSON.stringify(added), MERGE_ADDED_MAILBOXES_COLUMN);
  }
  const nameOf = (id: string) => active.get(id).displayName ?? 'Unnamed contact';
  return { cells, survivor, business, summary: `Merged ${nameOf(duplicate)} into ${nameOf(survivor)}`, christianConflict,
    names: [nameOf(survivor), nameOf(duplicate)], rows: [keep + 1, alias + 1],
    ...(christianConflict ? { statuses: [keepStatus, aliasStatus] } : {}) };
}
