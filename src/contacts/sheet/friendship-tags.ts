import fs from 'node:fs';
import path from 'node:path';
import { array, object, text, requireValue, hash, canonical, decodeJSON, isDigest, readPrivateFile, manualOutputLocation,
  publish, runCLI, flagPairs, errorCode } from '../core/lib.ts';
import { projectPreviewSheet } from '../preview/preview-sheet.ts';
import { FRIENDSHIP_TAGS_COLUMN, PEOPLE_TAB, friendshipTagKey, parseFriendshipTags, projectSheet } from './sheet-directory.ts';
import type { SheetWorkbook } from './sheet-directory.ts';

const CHANGES_KIND = 'friendship-tag-changes', PLAN_KIND = 'friendship-tag-plan', READBACK_KIND = 'friendship-tag-readback';
const MAX_BYTES = 10 * 1024 * 1024, MAX_CHANGES = 5000;
type DataClass = 'private' | 'synthetic';

interface TagRow { id: string; name: string | null; row: number; cell: unknown; tags: string[]; otherFieldsDigest: string }
interface TagTable {
  dataClass: DataClass; spreadsheetId: string; tab: string; idColumn: string; inputDigest: string;
  idIndex: number; tagColumn: number | null; headerCount: number; headerRow: string[]; retrievedAt: string | null; rows: Map<string, TagRow>; extraCells: boolean;
  value: { tabs: { title: string; values: unknown[][] }[] } & Record<string, unknown>;
}
interface TagUpdate {
  contactId: string; name: string | null; row: number; idRange: string; range: string; expected: string; value: string;
  before: string[]; after: string[]; inheritedAfter?: string[]; otherFieldsDigest: string;
}
interface TagPlan {
  schemaVersion: 1; dataClass: DataClass; kind: typeof PLAN_KIND; spreadsheetId: string; selectedTab: string; idColumn: string;
  column: typeof FRIENDSHIP_TAGS_COLUMN; columnIndex: number; changesInputDigest: string; draftedSheetInputDigest: string;
  sheetInputDigest: string; sheetRetrievedAt: string | null; headerRow: { range: string; compare: 'entire-row-ignoring-trailing-blanks'; expected: string[] }; header: { range: string; expected: '' | typeof FRIENDSHIP_TAGS_COLUMN; value: typeof FRIENDSHIP_TAGS_COLUMN };
  updates: TagUpdate[];
}

const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((tag, index) => tag === b[index]);
const cellText = (cell: unknown) => cell === undefined || cell === null ? '' : typeof cell === 'string' ? cell : JSON.stringify(cell);
function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}
const a1 = (tab: string, column: number, row: number) => `'${tab.replace(/'/g, "''")}'!${columnName(column)}${row}`;
const trimTrailingBlanks = (cells: string[]) => {
  let end = cells.length;
  while (end > 0 && cells[end - 1] === '') end--;
  return cells.slice(0, end);
};

// Locates tag cells by stable person ID in either a selected preview Sheet snapshot (Contact ID) or the synthetic managed
// people table (person_id), after the existing projection has validated every other field.
function tagTable(bytes: Buffer): TagTable {
  requireValue(bytes.length <= MAX_BYTES, 'Sheet snapshot exceeds the 10 MB limit.');
  const value = decodeJSON(bytes, 'Sheet snapshot');
  requireValue(value && typeof value === 'object' && ['private', 'synthetic'].includes(value.dataClass), 'Invalid Sheet snapshot.');
  let tab: string, idColumn: string, nameColumn: string;
  if (value.kind === 'google-sheets-contacts') {
    tab = projectPreviewSheet(bytes, value.dataClass).sheet.selectedTab;
    idColumn = 'Contact ID'; nameColumn = 'Name';
  } else {
    projectSheet(value as SheetWorkbook, hash(bytes));
    tab = PEOPLE_TAB; idColumn = 'person_id'; nameColumn = 'display_name';
  }
  const values = (value.tabs as TagTable['value']['tabs']).find(row => row.title === tab).values;
  const headers = values[0];
  const idIndex = headers.indexOf(idColumn), nameIndex = headers.indexOf(nameColumn), tagIndex = headers.indexOf(FRIENDSHIP_TAGS_COLUMN);
  const rows = new Map<string, TagRow>();
  let extraCells = false;
  values.forEach((cells, index) => {
    if (cells.length > headers.length && cells.slice(headers.length).some(cell => cell !== '' && cell !== null)) extraCells = true;
    if (index === 0 || !cells.some(cell => cell !== '' && cell !== null)) return;
    const id = cells[idIndex] as string, name = cells[nameIndex];
    const other = Object.fromEntries(headers.flatMap((header, column) => column === tagIndex ? [] : [[String(header), cells[column] ?? '']]));
    rows.set(id, { id, name: typeof name === 'string' && name !== '' ? name : null, row: index + 1,
      cell: tagIndex < 0 ? undefined : cells[tagIndex], tags: tagIndex < 0 ? [] : parseFriendshipTags(cells[tagIndex]),
      otherFieldsDigest: hash(JSON.stringify(canonical(other))) });
  });
  return { dataClass: value.dataClass, spreadsheetId: value.spreadsheetId, tab, idColumn, inputDigest: hash(bytes), idIndex,
    tagColumn: tagIndex < 0 ? null : tagIndex, headerCount: headers.length, headerRow: headers.map(cellText),
    retrievedAt: typeof value.retrievedAt === 'string' ? new Date(value.retrievedAt).toISOString() : null, rows, extraCells, value };
}

function requireSameTarget(value: Record<string, unknown>, table: TagTable, label: string) {
  requireValue(value.dataClass === table.dataClass && value.spreadsheetId === table.spreadsheetId &&
    value.selectedTab === table.tab && value.idColumn === table.idColumn,
  `${label} target a different Sheet, tab, ID column or data class.`, 'friendship_tags_stale');
}

// Turns dashboard-exported drafts into exact tag-only cell updates. Rows are located by stable ID in the supplied snapshot,
// which may be a fresher read than the one drafted against, but every draft's "before" must still equal the Sheet value.
function planFriendshipTags(changesBytes: Buffer, sheetBytes: Buffer): TagPlan {
  const table = tagTable(sheetBytes);
  requireValue(changesBytes.length <= MAX_BYTES, 'Tag changes exceed the 10 MB limit.');
  const value = decodeJSON(changesBytes, 'Friendship tag changes');
  object(value, ['schemaVersion', 'dataClass', 'kind', 'spreadsheetId', 'selectedTab', 'idColumn', 'sheetInputDigest', 'lastEditedAt',
    'changes'], 'Friendship tag changes');
  requireValue(value.schemaVersion === 1 && value.kind === CHANGES_KIND && isDigest(value.sheetInputDigest),
    'Invalid friendship tag changes.');
  requireSameTarget(value, table, 'Tag changes');
  const changes = array(value.changes, 'Friendship tag changes');
  requireValue(changes.length > 0 && changes.length <= MAX_CHANGES, `Expected 1-${MAX_CHANGES} tag changes.`);
  const seen = new Set<string>();
  const rows = changes.map(change => {
    object(change, ['contactId', 'before', 'after', 'inheritedAfter'], 'Friendship tag change');
    const id = text(change.contactId, 'tag change Contact ID');
    requireValue(!seen.has(id), 'Each contact may appear only once in tag changes.', 'friendship_tags_duplicate');
    seen.add(id);
    const row = table.rows.get(id);
    requireValue(row !== undefined, 'Tag changes name an ID that is not in this Sheet.', 'friendship_tags_unknown');
    requireValue(Array.isArray(change.before) && Array.isArray(change.after), 'Tag change before/after must be tag arrays.');
    const before = parseFriendshipTags(change.before), after = parseFriendshipTags(change.after);
    requireValue(!sameTags(before, after), 'A tag change must change the tags.');
    requireValue(sameTags(before, row.tags), 'Sheet tags changed since this draft; review that contact again.', 'friendship_tags_conflict');
    return { row, after, inherited: inheritedTags(change.inheritedAfter, after) };
  }).sort((a, b) => a.row.row - b.row.row);
  const column = table.tagColumn ?? table.headerCount;
  requireValue(column < 500, 'The Sheet already has the maximum 500 columns; free a column before adding friendship_tags.',
    'friendship_tags_conflict');
  requireValue(table.tagColumn !== null || !table.extraCells,
    'The next column after the headers already holds values; add the friendship_tags header in the Sheet first.', 'friendship_tags_conflict');
  return { schemaVersion: 1, dataClass: table.dataClass, kind: PLAN_KIND, spreadsheetId: table.spreadsheetId,
    selectedTab: table.tab, idColumn: table.idColumn, column: FRIENDSHIP_TAGS_COLUMN, columnIndex: column,
    changesInputDigest: hash(changesBytes), draftedSheetInputDigest: value.sheetInputDigest, sheetInputDigest: table.inputDigest,
    sheetRetrievedAt: table.retrievedAt,
    // Writers read the entire first row and compare it, ignoring trailing blanks, with the planned headers before writing,
    // so a moved, added or duplicated tag column (anywhere in the row) can never receive tags.
    headerRow: { range: `'${table.tab.replace(/'/g, "''")}'!1:1`, compare: 'entire-row-ignoring-trailing-blanks',
      expected: trimTrailingBlanks(table.headerRow) },
    // The destination header cell; blank means the column is added.
    header: { range: a1(table.tab, column, 1), expected: table.tagColumn === null ? '' : FRIENDSHIP_TAGS_COLUMN, value: FRIENDSHIP_TAGS_COLUMN },
    updates: rows.map(({ row, after, inherited }) => ({ contactId: row.id, name: row.name, row: row.row,
      idRange: a1(table.tab, table.idIndex, row.row), range: a1(table.tab, column, row.row),
      expected: cellText(row.cell), value: JSON.stringify(after), before: row.tags, after,
      ...(inherited.length ? { inheritedAfter: inherited } : {}), otherFieldsDigest: row.otherFieldsDigest })) };
}

// Inherited tags implied by catalogue relationships are informational: carried for review, never part of the written value, so a
// read-back Sheet holds explicit selections only and inferred tags never return as fresh explicit ones.
function inheritedTags(value: unknown, after: string[]): string[] {
  if (value === undefined) return [];
  requireValue(Array.isArray(value) && value.length > 0, 'inheritedAfter must be a nonempty tag array when present.');
  const inherited = parseFriendshipTags(value), keys = new Set(after.map(friendshipTagKey));
  requireValue(inherited.every(tag => !keys.has(friendshipTagKey(tag))),
    'inheritedAfter must not repeat an explicit tag; explicit tags are written, inherited ones are not.');
  return inherited;
}

function validatePlan(value: unknown, table: TagTable): TagPlan {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'spreadsheetId', 'selectedTab', 'idColumn', 'column', 'columnIndex',
    'changesInputDigest', 'draftedSheetInputDigest', 'sheetInputDigest', 'sheetRetrievedAt', 'headerRow', 'header', 'updates'],
    'Friendship tag plan');
  requireValue(value.schemaVersion === 1 && value.kind === PLAN_KIND && value.column === FRIENDSHIP_TAGS_COLUMN &&
    Number.isSafeInteger(value.columnIndex) && Number(value.columnIndex) >= 0 && Number(value.columnIndex) < 500 &&
    [value.changesInputDigest, value.draftedSheetInputDigest, value.sheetInputDigest].every(isDigest),
  'Invalid friendship tag plan.');
  requireSameTarget(value, table, 'Tag plan');
  const column = value.columnIndex as number, tab = table.tab;
  object(value.headerRow, ['range', 'compare', 'expected'], 'Tag plan header row');
  requireValue(value.headerRow.range === `'${tab.replace(/'/g, "''")}'!1:1` &&
    value.headerRow.compare === 'entire-row-ignoring-trailing-blanks' && Array.isArray(value.headerRow.expected) &&
    value.headerRow.expected.length <= 500 && value.headerRow.expected.every(cell => typeof cell === 'string') &&
    value.headerRow.expected.filter(cell => cell === FRIENDSHIP_TAGS_COLUMN).length <= 1 &&
    (value.sheetRetrievedAt === null || typeof value.sheetRetrievedAt === 'string' && Number.isFinite(Date.parse(value.sheetRetrievedAt))),
  'Invalid tag plan header row or retrieval time.');
  object(value.header, ['range', 'expected', 'value'], 'Tag plan header');
  requireValue(value.header.range === a1(tab, column, 1) && ['', FRIENDSHIP_TAGS_COLUMN].includes(value.header.expected as string) &&
    value.header.value === FRIENDSHIP_TAGS_COLUMN, 'Invalid tag plan header.');
  const updates = array(value.updates, 'Tag plan updates');
  requireValue(updates.length > 0 && updates.length <= MAX_CHANGES &&
    new Set(updates.map(update => update?.contactId)).size === updates.length, 'Tag plan updates must name distinct IDs.',
  'friendship_tags_duplicate');
  for (const update of updates) {
    object(update, ['contactId', 'name', 'row', 'idRange', 'range', 'expected', 'value', 'before', 'after', 'inheritedAfter',
      'otherFieldsDigest'], 'Tag plan update');
    text(update.contactId, 'tag plan ID');
    requireValue(Number.isSafeInteger(update.row) && update.row > 1 && update.range === a1(tab, column, update.row) &&
      typeof update.idRange === 'string' && update.idRange.startsWith(`${a1(tab, 0, 1).split('!')[0]}!`) &&
      typeof update.expected === 'string' && Array.isArray(update.before) && Array.isArray(update.after) &&
      update.value === JSON.stringify(parseFriendshipTags(update.after)) && isDigest(update.otherFieldsDigest),
    'Invalid tag plan update; regenerate the plan instead of editing it.');
    parseFriendshipTags(update.before);
    inheritedTags(update.inheritedAfter, parseFriendshipTags(update.after));
  }
  return value as unknown as TagPlan;
}

// Local application exists only to exercise the reviewed plan against synthetic snapshots; real Sheet writes stay in the
// owner's separately approved private workflow.
function applyFriendshipTagPlan(planValue: unknown, sheetBytes: Buffer) {
  const table = tagTable(sheetBytes);
  requireValue(table.dataClass === 'synthetic',
    'Only synthetic snapshots can be changed locally; apply real tags through the owner\'s approved Sheet workflow.',
    'private_collection_disabled');
  const plan = validatePlan(planValue, table);
  // Saved coordinates are only meaningful for the exact snapshot they were planned against.
  requireValue(plan.sheetInputDigest === table.inputDigest,
    'This is not the Sheet snapshot the plan was made from; regenerate the plan from a fresh read.', 'friendship_tags_stale');
  const result = structuredClone(table.value);
  const values = result.tabs.find(tab => tab.title === table.tab).values;
  const write = (row: number, cell: string) => {
    const cells = values[row - 1];
    while (cells.length < plan.columnIndex) cells.push('');
    cells[plan.columnIndex] = cell;
  };
  if (plan.header.expected === '') {
    requireValue(table.tagColumn === null && plan.columnIndex === table.headerCount && !table.extraCells,
      'The Sheet header changed since this plan.', 'friendship_tags_conflict');
    write(1, FRIENDSHIP_TAGS_COLUMN);
  } else requireValue(table.tagColumn === plan.columnIndex, 'The Sheet tag column moved since this plan.', 'friendship_tags_conflict');
  for (const update of plan.updates) {
    const row = table.rows.get(update.contactId);
    requireValue(row !== undefined && row.row === update.row && update.idRange === a1(table.tab, table.idIndex, update.row) &&
      cellText(row.cell) === update.expected,
      'A tag cell changed since this plan; nothing was applied.', 'friendship_tags_conflict');
    write(update.row, update.value);
  }
  tagTable(Buffer.from(JSON.stringify(result)));
  return result;
}

// Compares a fresh read of the Sheet with the plan, so only values actually observed in the Sheet count as applied. Matching
// values count only in a read retrieved after the planned snapshot; otherwise the read may predate the change (unverified).
function friendshipTagReadback(planValue: unknown, planDigest: string, sheetBytes: Buffer) {
  const table = tagTable(sheetBytes);
  const plan = validatePlan(planValue, table);
  const fresh = plan.sheetRetrievedAt !== null && table.retrievedAt !== null &&
    Date.parse(table.retrievedAt) > Date.parse(plan.sheetRetrievedAt);
  // A read without the tag column cannot show any tag value, including an emptied one; if the plan adds that column, its
  // absence means nothing was applied yet.
  const readable = table.tagColumn !== null, unreadable = plan.header.expected === '' ? 'pending' : 'unverified';
  const updates = plan.updates.map(update => {
    const row = table.rows.get(update.contactId);
    const state = !row ? 'missing' : !readable ? unreadable : sameTags(row.tags, update.after) ? fresh ? 'applied' : 'unverified' :
      sameTags(row.tags, update.before) ? 'pending' : 'conflict';
    return { contactId: update.contactId, state, unrelatedFieldsChanged: row !== undefined && row.otherFieldsDigest !== update.otherFieldsDigest };
  });
  const count = (state: string) => updates.filter(update => update.state === state).length;
  const unrelated = updates.filter(update => update.unrelatedFieldsChanged).length;
  return { schemaVersion: 1, dataClass: table.dataClass, kind: READBACK_KIND, planDigest, sheetInputDigest: table.inputDigest,
    sheetRetrievedAt: table.retrievedAt, planSheetRetrievedAt: plan.sheetRetrievedAt,
    status: count('applied') === updates.length && unrelated === 0 ? 'applied' as const : 'incomplete' as const,
    counts: { applied: count('applied'), unverified: count('unverified'), pending: count('pending'), conflict: count('conflict'),
      missing: count('missing'), unrelatedFieldsChanged: unrelated }, updates };
}

const readInput = (file: string, label: string) =>
  readPrivateFile(path.resolve(file), MAX_BYTES, `Choose a bounded, non-redirected ${label}.`);
function writeOutput(output: string, dataClass: string, value: unknown) {
  const target = path.resolve(output);
  manualOutputLocation(path.dirname(target), dataClass);
  requireValue(!fs.existsSync(target), 'Choose a new output file.', 'existing_output');
  publish(target, value);
}

const USAGE = 'Usage: contacts:friendship-tags (--changes <friendship-tag-changes.json> | --apply <plan.json> | --readback <plan.json>) ' +
  '--sheet <Sheet snapshot.json> --output <new file.json>';
export function main() {
  return runCLI(() => {
    const args = process.argv.slice(2);
    requireValue(args.length === 6, USAGE, 'invalid_arguments');
    const { flags } = flagPairs(args, ['--changes', '--apply', '--readback', '--sheet', '--output'],
      { invalid: USAGE, code: 'invalid_arguments' });
    const mode = ['--changes', '--apply', '--readback'].filter(flag => flags.has(flag));
    requireValue(mode.length === 1 && flags.has('--sheet') && flags.has('--output'), USAGE, 'invalid_arguments');
    const sheet = readInput(flags.get('--sheet'), 'Sheet snapshot');
    const input = readInput(flags.get(mode[0]), mode[0] === '--changes' ? 'tag changes file' : 'tag plan');
    if (mode[0] === '--changes') {
      const plan = planFriendshipTags(input, sheet);
      writeOutput(flags.get('--output'), plan.dataClass, plan);
      process.stdout.write(`Planned ${plan.updates.length} tag-only cell update(s)${plan.header.expected === '' ? ' plus the friendship_tags header' : ''}. ` +
        'Nothing was written to the Sheet. Apply them only to the planned snapshot in your approved Sheet workflow, first comparing the entire header row, ' +
        'the header cell, each idRange ID and each range expected value; otherwise re-plan from a fresh read. Then read back.\n');
      return 0;
    }
    const planValue = decodeJSON(input, 'Friendship tag plan');
    if (mode[0] === '--apply') {
      const result = applyFriendshipTagPlan(planValue, sheet);
      writeOutput(flags.get('--output'), 'synthetic', result);
      process.stdout.write('Synthetic snapshot updated with tag cells only. No live Sheet was changed.\n');
      return 0;
    }
    const report = friendshipTagReadback(planValue, hash(input), sheet);
    writeOutput(flags.get('--output'), report.dataClass, report);
    process.stdout.write(`Read back ${report.counts.applied} of ${report.updates.length} tag update(s) as applied in the Sheet` +
      (report.status === 'applied' ? '.\n' : `; ${report.counts.unverified} unverified (read not newer than the plan), ${report.counts.pending} pending, ${report.counts.conflict} conflicting, ` +
        `${report.counts.missing} missing, ${report.counts.unrelatedFieldsChanged} with other fields changed.\n`));
    return report.status === 'applied' ? 0 : 2;
  }, error => {
    process.stderr.write(`Friendship tags not processed (${errorCode(error) ?? 'friendship_tags_failed'}): ${
      error instanceof Error ? error.message : 'unknown error'} No live Sheet was changed; no names printed.\n`);
    return 1;
  });
}
if (require.main === module) main();

export { planFriendshipTags, applyFriendshipTagPlan, friendshipTagReadback, CHANGES_KIND, PLAN_KIND, READBACK_KIND };
