import fs from 'node:fs';
import path from 'node:path';
import { array, object, text, requireValue, hash, decodeJSON, isDigest, readPrivateFile, manualOutputLocation,
  publish, runCLI, flagPairs, errorCode } from '../core/lib.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { isGroupTagDrafts } from '../model/group-tag-drafts.ts';
import { LEGACY_FAITH_COLUMN, readableSheet, sheetFaith } from '../model/sheet-readable.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, friendshipTagKey, isFormattedChristianStatus,
  isBlankRow, isLegacyChristianStatus, isMergedRow, MERGED_INTO_COLUMN, parseChristianStatus, parseFriendshipTags,
  writeSheetTags, type SheetWorkbook } from '../model/sheet-tables.ts';
import { PEOPLE_TAB, projectSheet } from './sheet-directory.ts';

const CHANGES_KIND = 'friendship-tag-changes', PLAN_KIND = 'friendship-tag-plan', READBACK_KIND = 'friendship-tag-readback';
const MAX_BYTES = 10 * 1024 * 1024, MAX_CHANGES = 5000;
type DataClass = 'private' | 'synthetic';

type StatusCell = boolean | 'christian' | 'not_christian' | 'not_sure' | '';
interface TagRow { id: string; name: string | null; row: number; cell: unknown; tags: string[];
  statusCell: StatusCell | 'TRUE' | 'FALSE'; legacyUnknown: boolean; business: boolean }
interface TagTable {
  dataClass: DataClass; spreadsheetId: string; tab: string; idColumn: string; inputDigest: string; readable: boolean;
  idIndex: number; tagColumn: number | null; statusColumn: number | null; headerCount: number; headerRow: string[]; retrievedAt: string | null; rows: Map<string, TagRow>; extraCells: boolean;
}
interface CellUpdate<T, Expected = string, Value = string> {
  contactId: string; name: string | null; row: number; idRange: string; range: string; expected: Expected; value: Value;
  before: T; after: T;
}
interface TagUpdate extends CellUpdate<string[]> { inheritedAfter?: string[] }
type ColumnPlan<C extends string> = { column: C; columnIndex: number; header: { range: string; expected: '' | C; value: C } };
interface TagPlan {
  schemaVersion: 1 | 3; dataClass: DataClass; kind: typeof PLAN_KIND; spreadsheetId: string; selectedTab: string; idColumn: string;
  changesInputDigest: string; draftedSheetInputDigest: string;
  sheetInputDigest: string; sheetRetrievedAt: string | null; headerRow: { range: string; compare: 'entire-row-ignoring-trailing-blanks'; expected: string[] };
  updates: TagUpdate[];
  christianStatus?: ColumnPlan<typeof CHRISTIAN_STATUS_COLUMN> & {
    updates: (CellUpdate<boolean, StatusCell, boolean | ''> & { restoreBlank?: true })[];
  };
}

function isStatusCell(value: unknown): value is StatusCell {
  return value === '' || typeof value === 'boolean' || value !== null && isLegacyChristianStatus(value);
}
export const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((tag, index) => tag === b[index]);
const cellText = (cell: unknown) => cell === undefined || cell === null ? '' : typeof cell === 'string' ? cell : JSON.stringify(cell);
export function columnName(index: number): string {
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

function tagSheet(bytes: Buffer) {
  requireValue(bytes.length <= MAX_BYTES, 'Sheet snapshot exceeds the 10 MB limit.');
  const value = decodeJSON(bytes, 'Sheet snapshot');
  requireValue(value && typeof value === 'object' && ['private', 'synthetic'].includes(value.dataClass), 'Invalid Sheet snapshot.');
  let tab: string, idColumn: string, nameColumn: string;
  const businesses = new Set<string>();
  if (value.kind === 'google-sheets-contacts') {
    const preview = projectPreviewSheet(bytes, value.dataClass);
    tab = preview.sheet.selectedTab;
    for (const contact of preview.contacts) if (contact.business) businesses.add(contact.id);
    idColumn = 'Contact ID'; nameColumn = 'Name';
  } else {
    projectSheet(value as SheetWorkbook, hash(bytes));
    tab = PEOPLE_TAB; idColumn = 'person_id'; nameColumn = 'display_name';
  }
  const values = (value.tabs as { title: string; values: unknown[][] }[]).find(row => row.title === tab).values;
  return { dataClass: value.dataClass, spreadsheetId: value.spreadsheetId, tab, idColumn, nameColumn,
    businesses, values, inputDigest: hash(bytes),
    retrievedAt: typeof value.retrievedAt === 'string' ? new Date(value.retrievedAt).toISOString() : null };
}

// Locate writable cells by stable ID after the Sheet projection has validated the snapshot.
function tagTable(sheet: ReturnType<typeof tagSheet>): TagTable {
  const { dataClass, spreadsheetId, tab, idColumn, nameColumn, businesses, values, inputDigest, retrievedAt } = sheet;
  const headers = values[0];
  const readable = idColumn === 'Contact ID' && readableSheet(headers);
  const legacyFaith = readable ? headers.indexOf(LEGACY_FAITH_COLUMN) : -1;
  const idIndex = headers.indexOf(idColumn), nameIndex = headers.indexOf(nameColumn), tagIndex = headers.indexOf(FRIENDSHIP_TAGS_COLUMN);
  const statusIndex = idColumn === 'Contact ID' ? headers.indexOf(CHRISTIAN_STATUS_COLUMN) : -1;
  const marker = idColumn === 'Contact ID' ? headers.indexOf(MERGED_INTO_COLUMN) : -1;
  const rows = new Map<string, TagRow>();
  let extraCells = false;
  values.forEach((cells, index) => {
    if (cells.length > headers.length && cells.slice(headers.length).some(cell => cell !== '' && cell !== null)) extraCells = true;
    if (index === 0 || isMergedRow(cells, marker) || isBlankRow(cells, statusIndex)) return;
    const id = cells[idIndex] as string, name = cells[nameIndex];
    const statusCell = statusIndex < 0 ? '' : cells[statusIndex] ?? '';
    requireValue(isStatusCell(statusCell) || isFormattedChristianStatus(statusCell), 'Invalid christian_status cell.');
    rows.set(id, { id, name: typeof name === 'string' && name !== '' ? name : null, row: index + 1,
      cell: tagIndex < 0 ? undefined : cells[tagIndex], tags: tagIndex < 0 ? [] : parseFriendshipTags(cells[tagIndex], readable),
      statusCell, legacyUnknown: sheetFaith('', cells[legacyFaith]) === 'not_sure',
      business: businesses.has(id) });
  });
  return { dataClass, spreadsheetId, tab, idColumn, inputDigest, idIndex, readable,
    tagColumn: tagIndex < 0 ? null : tagIndex, statusColumn: statusIndex < 0 ? null : statusIndex,
    headerCount: headers.length, headerRow: headers.map(cellText),
    retrievedAt, rows, extraCells };
}

function requireSameTarget(value: Record<string, unknown>, table: TagTable, label: string) {
  requireValue(value.dataClass === table.dataClass && value.spreadsheetId === table.spreadsheetId &&
    value.selectedTab === table.tab && value.idColumn === table.idColumn,
  `${label} target a different Sheet, tab, ID column or data class.`, 'friendship_tags_stale');
}

function statusChange(value: unknown, version: number) {
  object(value, ['before', 'after', ...(version === 3 ? ['onlyIfBlank', 'restoreBlank', 'expectedTags'] : [])], 'Christian status change');
  const parse = (status: unknown) => {
    requireValue(version === 2 ? isLegacyChristianStatus(status) : typeof status === 'boolean',
      'Christian status change needs valid before/after values for its schema version.');
    return parseChristianStatus(status);
  };
  const before = parse(value.before), after = parse(value.after);
  requireValue(value.before !== value.after, 'Christian status change needs distinct before/after values.');
  requireValue(value.onlyIfBlank !== undefined ?
    value.onlyIfBlank === true && value.restoreBlank === undefined && !before && after && Array.isArray(value.expectedTags) :
    value.restoreBlank !== undefined ?
      value.restoreBlank === true && before && !after && Array.isArray(value.expectedTags) :
      value.expectedTags === undefined,
  'Marking or restoring a blank Christian status requires the matching status and Sheet tag baseline.');
  return { before, after, restoreBlank: value.restoreBlank === true,
    expectedTags: value.expectedTags === undefined ? null : parseFriendshipTags(value.expectedTags) };
}

// Turns private triage drafts into exact cell updates. Rows are located by stable ID in the supplied snapshot,
// which may be a fresher read than the one drafted against, but every draft's "before" must still equal the Sheet value.
function planFriendshipTags(changesBytes: Buffer, sheetBytes: Buffer): TagPlan & Partial<ColumnPlan<typeof FRIENDSHIP_TAGS_COLUMN>> {
  return planTagChanges(changesBytes, tagTable(tagSheet(sheetBytes)));
}

export function prepareFriendshipTagPlanner(sheetBytes: Buffer) {
  const sheet = tagSheet(sheetBytes);
  let prepared: { table: TagTable } | { error: unknown } | undefined;
  return {
    sheetInputDigest: sheet.inputDigest,
    isBusiness: (id: string) => sheet.businesses.has(id),
    plan(changesBytes: Buffer) {
      // Keep writable-cell validation at planning time, even when other cards need no plan.
      if (!prepared) {
        try { prepared = { table: tagTable(sheet) }; }
        catch (error) { prepared = { error }; }
      }
      if ('error' in prepared) throw prepared.error;
      return planTagChanges(changesBytes, prepared.table);
    },
  };
}

function planTagChanges(changesBytes: Buffer, table: TagTable): TagPlan & Partial<ColumnPlan<typeof FRIENDSHIP_TAGS_COLUMN>> {
  requireValue(changesBytes.length <= MAX_BYTES, 'Tag changes exceed the 10 MB limit.');
  const value = decodeJSON(changesBytes, 'Friendship tag changes');
  object(value, ['schemaVersion', 'dataClass', 'kind', 'spreadsheetId', 'selectedTab', 'idColumn', 'sheetInputDigest', 'lastEditedAt',
    'changes', 'completedContactIds', 'groupTagging'], 'Friendship tag changes');
  requireValue([1, 2, 3].includes(value.schemaVersion) && value.kind === CHANGES_KIND && isDigest(value.sheetInputDigest),
    'Invalid friendship tag changes.');
  requireSameTarget(value, table, 'Tag changes');
  const changes = array(value.changes, 'Friendship tag changes');
  if (value.groupTagging !== undefined) {
    requireValue(table.idColumn === 'Contact ID' && isGroupTagDrafts(value.groupTagging), 'Invalid local group tag drafts.');
    requireValue(changes.length, 'Chart tags and remembered groups are local; this file has no Sheet changes to apply.');
  }
  if (value.completedContactIds !== undefined) {
    const completed = array(value.completedContactIds, 'Completed reviews').map(id => text(id, 'Reviewed Contact ID'));
    requireValue(table.idColumn === 'Contact ID' && completed.length <= MAX_CHANGES &&
      new Set(completed).size === completed.length, 'Invalid completed contact reviews.');
    requireValue(changes.length || !completed.length, 'Completed reviews have no Sheet changes to apply.');
  }
  requireValue(changes.length > 0 && changes.length <= MAX_CHANGES, `Expected 1-${MAX_CHANGES} tag changes.`);
  const seen = new Set<string>();
  let hasStatus = false;
  const rows = changes.flatMap((change: unknown) => {
    object(change, ['contactId', 'before', 'after', 'inheritedAfter', 'notBusiness', ...(value.schemaVersion !== 1 ? ['christianStatus'] : [])], 'Friendship tag change');
    const id = text(change.contactId, 'tag change Contact ID');
    requireValue(!seen.has(id), 'Each contact may appear only once in tag changes.', 'friendship_tags_duplicate');
    seen.add(id);
    const row = table.rows.get(id);
    requireValue(row !== undefined, 'Tag changes name an ID that is not in this Sheet.', 'friendship_tags_unknown');
    requireValue(change.notBusiness === undefined || change.notBusiness === true, 'Invalid business override on tag change.');
    requireValue(Array.isArray(change.before) && Array.isArray(change.after), 'Tag change before/after must be tag arrays.');
    const before = parseFriendshipTags(change.before), after = parseFriendshipTags(change.after);
    const tagChanged = !sameTags(before, after);
    const status = change.christianStatus === undefined ? null : statusChange(change.christianStatus, value.schemaVersion);
    hasStatus ||= status !== null;
    requireValue(tagChanged || status, 'A triage change must change the tags or Christian status.');
    const inherited = inheritedTags(change.inheritedAfter, after);
    if (row.business && !change.notBusiness) return [];
    requireValue((!tagChanged || sameTags(before, row.tags)) && (!status?.expectedTags || sameTags(status.expectedTags, row.tags)),
      'Sheet tags changed since this draft; review that contact again.', 'friendship_tags_conflict');
    requireValue(!status || table.idColumn === 'Contact ID', 'Christian status is supported only for selected Sheet contacts.');
    const changedStatus = status && status.before !== status.after ? status : null;
    const expectedStatus = changedStatus ? row.statusCell : '';
    requireValue(isStatusCell(expectedStatus),
      'Refresh typed Sheet values before changing a formatted Christian status.', 'friendship_tags_conflict');
    requireValue(!changedStatus || (changedStatus.restoreBlank ? expectedStatus === true && !row.legacyUnknown :
      changedStatus.expectedTags ? expectedStatus === '' && !row.legacyUnknown : changedStatus.before === parseChristianStatus(expectedStatus)),
      'Sheet Christian status changed since this draft; review that contact again.',
      'friendship_tags_conflict');
    return [{ row, after, tagChanged, changedStatus, expectedStatus, inherited }];
  }).sort((a, b) => a.row.row - b.row.row);
  let nextColumn = table.headerCount;
  function columnPlan<C extends string>(column: C, index: number | null): ColumnPlan<C> {
    const columnIndex = index ?? nextColumn++;
    requireValue(columnIndex < 500, `The Sheet has a 500-column limit; free a column before adding ${column}.`, 'friendship_tags_conflict');
    requireValue(index !== null || !table.extraCells,
      `Cells after the headers already hold values; add the ${column} header in the Sheet first.`, 'friendship_tags_conflict');
    return { column, columnIndex, header: { range: a1(table.tab, columnIndex, 1), expected: index === null ? '' : column, value: column } };
  }
  const tags = rows.filter(change => change.tagChanged);
  const statuses = rows.flatMap(({ row, changedStatus, expectedStatus }) => changedStatus ?
    [{ row, expectedStatus, ...changedStatus }] : []);
  requireValue(value.schemaVersion === 1 || hasStatus, 'Private triage changes must include a Christian status change.');
  requireValue(tags.length || statuses.length, 'Nothing to plan: businesses are excluded and legacy unmarked statuses do not need a Sheet update.');
  requireValue(!statuses.length || table.retrievedAt !== null,
    'Refresh the selected Sheet snapshot with a retrieval timestamp before planning Christian status changes.');
  const tagPlan = tags.length ? columnPlan(FRIENDSHIP_TAGS_COLUMN, table.tagColumn) : null;
  const statusPlan = statuses.length ? columnPlan(CHRISTIAN_STATUS_COLUMN, table.statusColumn) : null;
  const location = (row: TagRow, column: number) => ({ contactId: row.id, name: row.name, row: row.row,
    idRange: a1(table.tab, table.idIndex, row.row), range: a1(table.tab, column, row.row) });
  return { schemaVersion: statusPlan ? 3 : 1, dataClass: table.dataClass, kind: PLAN_KIND, spreadsheetId: table.spreadsheetId,
    selectedTab: table.tab, idColumn: table.idColumn, ...tagPlan,
    changesInputDigest: hash(changesBytes), draftedSheetInputDigest: value.sheetInputDigest, sheetInputDigest: table.inputDigest,
    sheetRetrievedAt: table.retrievedAt,
    // Writers read the entire first row and compare it, ignoring trailing blanks, with the planned headers before writing,
    // so a moved, added or duplicated tag column (anywhere in the row) can never receive tags.
    headerRow: { range: `'${table.tab.replace(/'/g, "''")}'!1:1`, compare: 'entire-row-ignoring-trailing-blanks',
      expected: trimTrailingBlanks(table.headerRow) },
    updates: tags.map(({ row, after, inherited }) => ({ ...location(row, tagPlan.columnIndex),
      expected: cellText(row.cell), value: writeSheetTags(after, table.readable), before: row.tags, after,
      ...(inherited.length ? { inheritedAfter: inherited } : {}) })),
    ...(statusPlan ? { christianStatus: { ...statusPlan, updates: statuses.map(({ row, expectedStatus, before, after, restoreBlank }) => ({
      ...location(row, statusPlan.columnIndex), expected: expectedStatus, value: restoreBlank ? '' as const : after, before, after,
      ...(restoreBlank ? { restoreBlank: true as const } : {}) })) } } : {}) };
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

function friendshipTagReadback(plan: unknown, planDigest: string, sheetBytes: Buffer) {
  const table = tagTable(tagSheet(sheetBytes));
  requireValue(plan !== null && typeof plan === 'object' && 'kind' in plan && plan.kind === PLAN_KIND &&
    'schemaVersion' in plan && (plan.schemaVersion === 1 || plan.schemaVersion === 2 || plan.schemaVersion === 3) &&
    'sheetInputDigest' in plan && isDigest(plan.sheetInputDigest) &&
    'changesInputDigest' in plan && isDigest(plan.changesInputDigest) && 'draftedSheetInputDigest' in plan &&
    isDigest(plan.draftedSheetInputDigest) && 'updates' in plan, 'Invalid friendship tag plan.');
  requireSameTarget(plan, table, 'Tag plan');
  const planSheetRetrievedAt = 'sheetRetrievedAt' in plan ? plan.sheetRetrievedAt : null;
  requireValue(planSheetRetrievedAt === null ||
    typeof planSheetRetrievedAt === 'string' && Number.isFinite(Date.parse(planSheetRetrievedAt)), 'Invalid tag plan retrieval time.');
  const changes = array(plan.updates, 'Tag plan updates');
  const statusPlan = 'christianStatus' in plan ? plan.christianStatus : null;
  requireValue(plan.schemaVersion !== 1 ? table.idColumn === 'Contact ID' && statusPlan !== null &&
    typeof statusPlan === 'object' && 'column' in statusPlan && statusPlan.column === CHRISTIAN_STATUS_COLUMN &&
    'updates' in statusPlan : statusPlan === null, 'Invalid Christian status plan.');
  const statusUpdates = statusPlan && typeof statusPlan === 'object' && 'updates' in statusPlan ?
    array(statusPlan.updates, 'Christian status plan updates') : [];
  requireValue(changes.length <= MAX_CHANGES && (plan.schemaVersion === 1 ? changes.length > 0 :
    statusUpdates.length > 0 && statusUpdates.length <= MAX_CHANGES), 'Invalid number of triage plan updates.');
  const counts = { applied: 0, pending: 0, conflict: 0 };
  const updates = changes.map(update => {
    const contactId = text(update?.contactId, 'tag plan ID');
    requireValue(Array.isArray(update.before) && Array.isArray(update.after), 'Tag plan before/after must be tag arrays.');
    const before = parseFriendshipTags(update.before), after = parseFriendshipTags(update.after);
    requireValue(update.value === writeSheetTags(after, table.readable), 'Tag plan write value does not match its after tags; regenerate the plan.');
    requireValue(!sameTags(before, after), 'A tag update must change the tags.');
    const row = table.rows.get(contactId);
    const state = row && table.tagColumn !== null && sameTags(row.tags, after) ? 'applied' :
      row && sameTags(row.tags, before) ? 'pending' : 'conflict';
    counts[state]++;
    return { contactId, state };
  });
  requireValue(new Set(updates.map(update => update.contactId)).size === updates.length,
    'Tag plan updates must name distinct IDs.', 'friendship_tags_duplicate');
  const newer = typeof planSheetRetrievedAt === 'string' && table.retrievedAt !== null &&
    Date.parse(table.retrievedAt) > Date.parse(planSheetRetrievedAt);
  const legacy = plan.schemaVersion === 2;
  const statusResults = statusUpdates.map(update => {
    const contactId = text(update?.contactId, 'Christian status plan ID');
    const { before, after } = statusChange({ before: update.before, after: update.after }, legacy ? 2 : 3);
    requireValue(legacy ? update.restoreBlank === undefined && update.value === (update.after ?? '') && update.expected === (update.before ?? '') :
      update.restoreBlank === true ? before && !after && update.expected === true && update.value === '' :
        update.restoreBlank === undefined && update.value === after && isStatusCell(update.expected) && parseChristianStatus(update.expected) === before,
      'Christian status plan cell values do not match before/after; regenerate the plan.');
    const row = table.rows.get(contactId);
    const state = !newer ? 'pending' : row && table.statusColumn !== null && row.statusCell === update.value ? 'applied' :
      row && row.statusCell === update.expected ? 'pending' : 'conflict';
    counts[state]++;
    return { contactId, state, before, after };
  });
  requireValue(new Set(statusResults.map(update => update.contactId)).size === statusResults.length,
    'Christian status plan updates must name distinct IDs.', 'friendship_tags_duplicate');
  return { schemaVersion: 1, dataClass: table.dataClass, kind: READBACK_KIND, planDigest, sheetInputDigest: table.inputDigest,
    sheetRetrievedAt: table.retrievedAt, planSheetRetrievedAt,
    status: counts.applied === updates.length + statusResults.length ? 'applied' as const : 'incomplete' as const, counts, updates,
    ...(statusResults.length ? { christianStatus: statusResults } : {}) };
}

const readInput = (file: string, label: string) =>
  readPrivateFile(path.resolve(file), MAX_BYTES, `Choose a bounded, non-redirected ${label}.`);
function writeOutput(output: string, dataClass: string, value: unknown) {
  const target = path.resolve(output);
  manualOutputLocation(path.dirname(target), dataClass);
  requireValue(!fs.existsSync(target), 'Choose a new output file.', 'existing_output');
  publish(target, value);
}

const USAGE = 'Usage: contacts:friendship-tags (--changes <friendship-tag-changes.json> | --readback <plan.json>) ' +
  '--sheet <Sheet snapshot.json> --output <new file.json>';
export function main() {
  return runCLI(() => {
    const args = process.argv.slice(2);
    const allowed = ['--changes', '--readback', '--sheet', '--output'];
    requireValue(args.length === 6, USAGE, 'invalid_arguments');
    const { flags } = flagPairs(args, allowed,
      { invalid: USAGE, unknownFlag: `Unknown flag. ${USAGE}`, code: 'invalid_arguments' });
    const mode = ['--changes', '--readback'].filter(flag => flags.has(flag));
    requireValue(mode.length === 1 && flags.has('--sheet') && flags.has('--output'), USAGE, 'invalid_arguments');
    const sheet = readInput(flags.get('--sheet'), 'Sheet snapshot');
    const input = readInput(flags.get(mode[0]), mode[0] === '--changes' ? 'tag changes file' : 'tag plan');
    if (mode[0] === '--changes') {
      const plan = planFriendshipTags(input, sheet);
      writeOutput(flags.get('--output'), plan.dataClass, plan);
      const summary = plan.christianStatus
        ? `Planned ${plan.updates.length} tag and ${plan.christianStatus.updates.length} Christian status cell update(s). `
        : `Planned ${plan.updates.length} tag-only cell update(s)${plan.header.expected === '' ? ' plus the friendship_tags header' : ''}. `;
      process.stdout.write(summary +
        'Nothing was written to the Sheet. Apply them only to the planned snapshot in your approved Sheet workflow, first comparing the entire header row, ' +
        'the header cell, each idRange ID and each range expected value; otherwise re-plan from a fresh read. Then read back.\n');
      return 0;
    }
    const planValue = decodeJSON(input, 'Friendship tag plan');
    const report = friendshipTagReadback(planValue, hash(input), sheet);
    writeOutput(flags.get('--output'), report.dataClass, report);
    process.stdout.write(`Tag readback: ${report.counts.applied} applied, ${report.counts.pending} pending, ${report.counts.conflict} conflicting.\n`);
    return report.status === 'applied' ? 0 : 2;
  }, error => {
    process.stderr.write(`Friendship tags not processed (${errorCode(error) ?? 'friendship_tags_failed'}): ${
      error instanceof Error ? error.message : 'unknown error'} No live Sheet was changed; no names printed.\n`);
    return 1;
  });
}
if (require.main === module) main();

export { planFriendshipTags, friendshipTagReadback, CHANGES_KIND, PLAN_KIND, READBACK_KIND };
