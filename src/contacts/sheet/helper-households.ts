import { errorCode, requireValue } from '../core/lib.ts';
import { HOUSEHOLDS_TAB, MERGED_INTO_COLUMN, resolveSheetAliases } from '../model/sheet-tables.ts';
import { HOUSEHOLD_NAME_COLUMN, HOUSEHOLD_REVIEW_COLUMN, readSheetHousehold, readableSheet, writeSheetHousehold } from '../model/sheet-readable.ts';
import type { SavedCell } from './helper-saves.ts';

// Household editing from the shared side panel. Names and notes live in the households tab; membership lives in the
// selected tab's Household (review) column, which holds a household ID. Every edit is planned against a fresh read, checked
// against what the panel showed, written as exact cells and read back.
const HOUSEHOLD_COLUMNS = ['household_id', 'label', 'notes'] as const;
export const HOUSEHOLDS_RANGE = `'${HOUSEHOLDS_TAB}'!A1:Z1001`;
const MAX_NAME = 120, MAX_NOTES = 2000, MAX_MEMBERS = 50, HOUSEHOLD_ROWS = 1001, HOUSEHOLD_COLUMNS_MAX = 26;

interface Household { id: string; name: string; notes: string; members: string[] }
interface HouseholdMove { contactId: string; householdId: string; householdName: string }
export interface HouseholdEdit {
  householdId: string | null; name: string; notes: string; members: string[];
  // What the panel showed; a different fresh read is a conflict, never overwritten.
  before: { name: string; notes: string; members: string[] } | null;
  reviewedMoves?: HouseholdMove[];
}
export interface HouseholdTable { sheetId: number | null; values: unknown[][] }

const controls = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/;
const plainText = (value: unknown, max: number, multiline: boolean, label: string) => {
  requireValue(typeof value === 'string' && value.length <= max && !controls.test(value) && (multiline || !/[\r\n\t]/.test(value)),
    `${label} must be plain text of at most ${max} characters.`, 'invalid_household');
  return (value as string).replace(/\r\n?/g, '\n').trim();
};
const contactIds = (value: unknown) => {
  requireValue(Array.isArray(value) && value.length <= MAX_MEMBERS && value.every(id => typeof id === 'string' && id.length > 0 &&
    id.length <= 200 && id === id.trim()) && new Set(value).size === value.length,
  `A household lists up to ${MAX_MEMBERS} distinct Contact IDs.`, 'invalid_household');
  return [...value as string[]].sort();
};

export function householdEdit(value: unknown): HouseholdEdit {
  requireValue(!!value && typeof value === 'object' && !Array.isArray(value), 'Expected a household edit.', 'invalid_household');
  const v = value as Record<string, unknown>;
  requireValue(Object.keys(v).every(key => ['kind', 'householdId', 'name', 'notes', 'members', 'before', 'reviewedMoves'].includes(key)) &&
    v.kind === 'household-edit', 'Expected a household edit.', 'invalid_household');
  requireValue(v.householdId === null || typeof v.householdId === 'string' && v.householdId.length > 0 &&
    v.householdId.length <= 200 && !controls.test(v.householdId), 'Invalid household ID.', 'invalid_household');
  const name = plainText(v.name, MAX_NAME, false, 'Household name');
  requireValue(name.length > 0, 'Give the household a name.', 'invalid_household');
  let before: HouseholdEdit['before'] = null;
  if (v.householdId !== null) {
    const b = v.before as Record<string, unknown> | null;
    requireValue(!!b && typeof b === 'object' && Object.keys(b).every(key => ['name', 'notes', 'members'].includes(key)),
      'An existing household edit must say what it changes from.', 'invalid_household');
    before = { name: plainText(b.name, MAX_NAME, false, 'Household name'), notes: plainText(b.notes, MAX_NOTES, true, 'Notes'),
      members: contactIds(b.members) };
  } else requireValue(v.before === undefined || v.before === null, 'A new household has nothing to change from.', 'invalid_household');
  const members = contactIds(v.members);
  let reviewedMoves: HouseholdMove[] | undefined;
  if (v.reviewedMoves !== undefined) {
    const moves = v.reviewedMoves;
    requireValue(Array.isArray(moves) && moves.length <= MAX_MEMBERS && moves.every(move =>
      move && typeof move === 'object' && Object.keys(move).length === 3 && members.includes(move.contactId) &&
      typeof move.householdId === 'string' && move.householdId.length > 0 && move.householdId.length <= 200 &&
      typeof move.householdName === 'string' && move.householdName.length <= 50_000) &&
      new Set(moves.map(move => move.contactId)).size === moves.length,
    'Review the current households before moving their members.', 'invalid_household');
    reviewedMoves = moves;
  }
  return { householdId: v.householdId as string | null, name, notes: plainText(v.notes ?? '', MAX_NOTES, true, 'Notes'),
    members, before, ...(reviewedMoves ? { reviewedMoves } : {}) };
}

const cellText = (value: unknown) => typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
function membershipReader(header: unknown[], households: ReadonlyMap<string, Household>) {
  const review = header.indexOf(HOUSEHOLD_REVIEW_COLUMN), visible = header.indexOf(HOUSEHOLD_NAME_COLUMN);
  const readable = readableSheet(header);
  const names = new Map([...households].map(([id, household]) => [id, household.name]));
  return (cells: unknown[]) => cellText(readable ? readSheetHousehold(cells[visible], cells[review], names) : cells[review]).trim();
}
function householdAliases(contacts: unknown[][]) {
  const header = contacts[0] ?? [], id = header.indexOf('Contact ID'), marker = header.indexOf(MERGED_INTO_COLUMN);
  return resolveSheetAliases(marker < 0 ? [] : contacts.slice(1).flatMap(row =>
    typeof row[id] === 'string' && row[id] !== '' ? [[String(row[id]), row[marker]]] : []));
}

function householdDefinitions(values: unknown[][]) {
  const result = new Map<string, Household & { row: number }>();
  const header = values[0] ?? [];
  const id = header.indexOf('household_id'), label = header.indexOf('label'), notes = header.indexOf('notes');
  if (id >= 0) values.slice(1).forEach((cells, index) => {
    const key = cellText(cells[id]).trim();
    if (key && !result.has(key)) result.set(key, { id: key, row: index + 1, name: label < 0 ? '' : cellText(cells[label]).trim(),
      notes: notes < 0 ? '' : cellText(cells[notes]).trim(), members: [] });
  });
  return result;
}

// Every household in the tab with its members from the contacts tab. Rows without an ID are ignored.
export function readHouseholds(table: HouseholdTable, contacts: unknown[][]): Map<string, Household & { row: number }> {
  const result = householdDefinitions(table.values);
  const contactHeader = contacts[0] ?? [], contact = contactHeader.indexOf('Contact ID');
  const review = contactHeader.indexOf(HOUSEHOLD_REVIEW_COLUMN);
  const aliases = householdAliases(contacts);
  const membership = membershipReader(contactHeader, result);
  if (contact >= 0 && review >= 0) for (const cells of contacts.slice(1)) {
    const household = result.get(membership(cells)), contactId = cellText(cells[contact]);
    const member = aliases.get(contactId) ?? contactId;
    if (household && member && !household.members.includes(member)) household.members.push(member);
  }
  for (const household of result.values()) household.members.sort();
  return result;
}

export function householdUndoPreservesMembership(table: HouseholdTable, contacts: unknown[][], cells: SavedCell[]) {
  const changes = cells.filter(cell => cell.tab === 'households' && (cell.header === 'label' || cell.header === 'household_id'));
  if (!changes.length) return true;
  const restored = table.values.map(row => [...row]);
  for (const cell of changes) restored[cell.row][cell.column] = cell.prior;
  const before = householdDefinitions(table.values), after = householdDefinitions(restored);
  const header = contacts[0] ?? [], id = header.indexOf('Contact ID');
  const touched = new Set(cells.filter(cell => cell.tab === 'selected').map(cell => cell.row));
  const membershipBefore = membershipReader(header, before), membershipAfter = membershipReader(header, after);
  const members = contacts.flatMap((row, i) => i && typeof row[id] === 'string' && row[id] && !touched.has(i)
    ? [{ row, reference: membershipBefore(row) }] : []);
  try {
    return members.every(({ row, reference }) => {
      const restoredReference = membershipAfter(row);
      return (before.has(reference) ? reference : null) === (after.has(restoredReference) ? restoredReference : null);
    });
  } catch (error) {
    if (errorCode(error) === 'invalid_sheet') return false;
    throw error;
  }
}

const sameHousehold = (a: { name: string; notes: string; members: string[] }, b: { name: string; notes: string; members: string[] }) =>
  a.name === b.name && a.notes === b.notes && a.members.length === b.members.length && a.members.every((id, i) => id === b.members[i]);
// What the page sees of a household; never its row.
export const plainHousehold = (household: Household): Household =>
  ({ id: household.id, name: household.name, notes: household.notes, members: household.members });

type HouseholdPlan =
  | { kind: 'conflict'; message: string; current: Household | null; moves?: HouseholdMove[]; unassigned?: string[] }
  | { kind: 'unchanged'; household: Household }
  | { kind: 'write'; householdId: string; addSheet: { sheetId: number; title: string } | null; cells: SavedCell[];
    desired: Household; aliasTargets: ReadonlyMap<string, string> };

export function planHousehold(edit: HouseholdEdit, contacts: unknown[][], table: HouseholdTable | null,
  { newId, newSheetId, contactRows, openingContact }: {
    newId: string; newSheetId: number; contactRows: number; openingContact?: string;
  }): HouseholdPlan {
  const header = contacts[0] ?? [], contactColumn = header.indexOf('Contact ID'), review = header.indexOf(HOUSEHOLD_REVIEW_COLUMN);
  const readable = readableSheet(header), visible = header.indexOf(HOUSEHOLD_NAME_COLUMN);
  requireValue(contactColumn >= 0 && review >= 0 && (!readable || visible >= 0), 'The Sheet is missing a required household or Contact ID column.',
    'invalid_household');
  const households = readHouseholds(table ?? { sheetId: null, values: [] }, contacts);
  const membership = membershipReader(header, households);
  const current = edit.householdId === null ? null : households.get(edit.householdId) ?? null;
  if (edit.householdId !== null && !current) return { kind: 'conflict', message: 'This household is no longer in the Sheet.', current: null };
  if (current && edit.before && !sameHousehold(current, edit.before)) {
    return { kind: 'conflict', message: 'The Sheet changed since you opened this household.', current: plainHousehold(current) };
  }
  const aliases = householdAliases(contacts), inherited = new Map<string, Set<string>>();
  const rows = new Map<string, number>();
  contacts.forEach((cells, index) => {
    const id = cells[contactColumn];
    if (index === 0 || typeof id !== 'string' || id === '') return;
    const survivor = aliases.get(id), household = membership(cells);
    if (!survivor) rows.set(id, index);
    else if (household) {
      const memberships = inherited.get(survivor) ?? new Set<string>();
      memberships.add(household);
      inherited.set(survivor, memberships);
    }
  });
  const missing = edit.members.find(id => !rows.has(id));
  if (missing) return { kind: 'conflict', message: 'A chosen person is no longer in the Sheet.', current: current && plainHousehold(current) };
  const householdId = current?.id ?? newId;
  const desired: Household = { id: householdId, name: edit.name, notes: edit.notes, members: edit.members };
  const priorCreation = edit.householdId === null ? households.get(householdId) : undefined;
  if (priorCreation) return sameHousehold(priorCreation, desired) ? { kind: 'unchanged', household: desired } :
    { kind: 'conflict', message: 'This household was already created. Review its current details before saving again.',
      current: plainHousehold(priorCreation) };
  if (!edit.householdId && openingContact !== undefined) {
    const row = rows.get(openingContact);
    if (row === undefined) return { kind: 'conflict', message: 'This person is no longer in the Sheet.', current: null };
    const direct = membership(contacts[row]);
    const existingIds = new Set([...(direct ? [direct] : []), ...(inherited.get(openingContact) ?? [])]);
    if (existingIds.size) {
      const existing = existingIds.size === 1 ? households.get([...existingIds][0]) : undefined;
      return { kind: 'conflict', message: 'This person already has a household. Review it before applying your draft.',
        current: existing ? plainHousehold(existing) : null };
    }
  }
  requireValue(!readable || ![...households.values()].some(household => household.id !== householdId && household.name === edit.name),
    'Use a distinct household name on the readable Sheet.', 'invalid_household');
  if (current && sameHousehold(current, desired)) return { kind: 'unchanged', household: desired };
  const moves: HouseholdMove[] = [];
  for (const contactId of edit.members) {
    if (current?.members.includes(contactId)) continue;
    const sourceId = membership(contacts[rows.get(contactId)!]), source = households.get(sourceId);
    if (inherited.has(contactId) || (sourceId && !source)) {
      return { kind: 'conflict', message: 'A chosen person has a household link that cannot be moved here. Remove them from the draft or check their link in the Sheet.',
        current: current && plainHousehold(current) };
    }
    if (source) moves.push({ contactId, householdId: source.id, householdName: source.name });
  }
  const reviewedMoves = edit.reviewedMoves ?? [];
  if (moves.length !== reviewedMoves.length || moves.some(move => !reviewedMoves.some(reviewed => reviewed.contactId === move.contactId &&
    reviewed.householdId === move.householdId && reviewed.householdName === move.householdName))) {
    const unassigned = reviewedMoves.map(reviewed => reviewed.contactId)
      .filter(id => !current?.members.includes(id) && !moves.some(move => move.contactId === id));
    return { kind: 'conflict', message: reviewedMoves.length ? 'A household assignment changed. Review the current assignments.'
      : 'Review the people who would move from another household.', current: current && plainHousehold(current), moves, unassigned };
  }
  const cells: SavedCell[] = [];
  const keyed = (tab: SavedCell['tab'], row: number, column: number, prior: unknown, value: string | null, headerName: string,
    key: SavedCell['key']) => cells.push({ tab, row, column, header: headerName, prior: prior ?? '', written: value, key });
  const setMembership = (contactId: string, row: number, id: string) => {
    requireValue(row < contactRows, 'The Sheet range is too small for this household.', 'invalid_household');
    const key = { column: contactColumn, header: 'Contact ID', value: contactId };
    const [label, reference] = readable ? writeSheetHousehold(id, id ? desired.name : null) : ['', id];
    if (cellText(contacts[row][review]) === (reference ?? '') && (!readable || cellText(contacts[row][visible]) === label)) return;
    if (readable)
      keyed('selected', row, visible, contacts[row][visible], label, HOUSEHOLD_NAME_COLUMN, key);
    keyed('selected', row, review, contacts[row][review], reference ?? '', HOUSEHOLD_REVIEW_COLUMN, key);
  };
  for (const [contactId, row] of rows) {
    const cell = membership(contacts[row]), wanted = edit.members.includes(contactId);
    if (inherited.get(contactId)?.has(householdId) && !wanted) {
      return { kind: 'conflict', message: 'This membership comes from a merged row. Undo the merge before removing it.',
        current: current && plainHousehold(current) };
    }
    if (inherited.get(contactId)?.has(householdId) && cell !== householdId) continue;
    const value = wanted ? householdId : cell === householdId ? '' : null;
    if (value !== null && (value !== cell || readable && wanted && current?.name !== desired.name))
      setMembership(contactId, row, value);
  }
  if (readable && current && current.name !== desired.name) {
    for (const [row, cells] of contacts.entries()) {
      const id = cells[contactColumn];
      if (typeof id === 'string' && aliases.has(id) && membership(cells) === householdId) setMembership(id, row, householdId);
    }
  }
  let addSheet: { sheetId: number; title: string } | null = null, values = table?.values ?? [];
  if (!table) {
    addSheet = { sheetId: newSheetId, title: HOUSEHOLDS_TAB };
    values = [];
  }
  const tableHeader = [...(values[0] ?? [])];
  const column = (name: string) => {
    let index = tableHeader.indexOf(name);
    if (index < 0) {
      index = tableHeader.length;
      while (index > 0 && cellText(tableHeader[index - 1]) === '') index--;
      requireValue(index < HOUSEHOLD_COLUMNS_MAX, 'The households tab has no free column for notes.', 'invalid_household');
      tableHeader[index] = name;
      keyed('households', 0, index, values[0]?.[index], name, name, null);
    }
    return index;
  };
  const [idColumn, labelColumn, notesColumn] = HOUSEHOLD_COLUMNS.map(column);
  const key = { column: idColumn, header: 'household_id', value: householdId };
  let row = current?.row;
  if (row === undefined) {
    row = values.length;
    while (row > 1 && (values[row - 1] ?? []).every(value => cellText(value) === '')) row--;
    row = Math.max(row, 1);
    requireValue(row < HOUSEHOLD_ROWS - 1, 'The households tab is full.', 'invalid_household');
    // Keyed by itself, so Undo clears the new row only while it still holds this household.
    keyed('households', row, idColumn, values[row]?.[idColumn], householdId, 'household_id', key);
  }
  if (!current || current.name !== desired.name) keyed('households', row, labelColumn, values[row]?.[labelColumn], desired.name, 'label', key);
  if (!current || current.notes !== desired.notes) keyed('households', row, notesColumn, values[row]?.[notesColumn], desired.notes, 'notes', key);
  return { kind: 'write', householdId, addSheet, cells, desired, aliasTargets: aliases };
}

export { sameHousehold };
