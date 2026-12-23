import { createGuard, parseJSON, CollectionError } from '../core/lib.ts';

const requireValue = createGuard('invalid_sheet');
export const HOUSEHOLDS_TAB = 'Heartbeat households';
// Optional owner-entered friendship/context tags; absent columns mean no tags were recorded, never inferred ones.
export const FRIENDSHIP_TAGS_COLUMN = 'friendship_tags';
export const CHRISTIAN_STATUS_COLUMN = 'christian_status';
export const MERGED_INTO_COLUMN = 'merged_into';
export const MERGE_INHERITED_PHONES_COLUMN = 'merge_inherited_phones';
export const MERGE_SHARED_PHONES_COLUMN = 'merge_shared_phones';
export const MERGE_ADDED_MAILBOXES_COLUMN = 'merge_added_mailboxes';
export const isBlankCell = (value: unknown) => value === undefined || value === null || value === '';
export const isMergedRow = (row: unknown[], column: number) => column >= 0 && !isBlankCell(row[column]);
// Sheets fills unchecked checkbox cells with FALSE, so a row holding only that in the status column carries no data.
export const isBlankRow = (row: readonly unknown[], statusColumn: number) =>
  row.every((value, i) => isBlankCell(value) || i === statusColumn && (value === false || value === 'FALSE'));

// Keep every original ID resolvable; aliases are not separate people.
export function resolveSheetAliases(rows: readonly (readonly [string, unknown])[]): Map<string, string> {
  const links = new Map(rows);
  const targets = new Map<string, string>();
  for (const [id, target] of rows) if (!isBlankCell(target)) {
    let current = id;
    const visited = new Set<string>();
    while (!isBlankCell(links.get(current)) && !targets.has(current)) {
      requireValue(!visited.has(current), 'Merged Sheet rows must not form a cycle.');
      visited.add(current);
      const next = links.get(current);
      if (typeof next !== 'string' || !links.has(next))
        throw new CollectionError('invalid_sheet', 'A merged Sheet row needs an existing Contact ID.');
      current = next;
    }
    for (const key of visited) targets.set(key, targets.get(current) ?? current);
  }
  return targets;
}

export const isLegacyChristianStatus = (value: unknown): value is 'christian' | 'not_christian' | 'not_sure' | null =>
  value === 'christian' || value === 'not_christian' || value === 'not_sure' || value === null;
export const isFormattedChristianStatus = (value: unknown): value is 'TRUE' | 'FALSE' =>
  value === 'TRUE' || value === 'FALSE';

export function parseChristianStatus(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (isFormattedChristianStatus(value)) return value === 'TRUE';
  if (value === '' || value === undefined || isLegacyChristianStatus(value)) return value === 'christian';
  throw new CollectionError('invalid_sheet', 'Sheet christian_status must be a boolean, TRUE, FALSE, blank or a legacy status.');
}
export const MAX_FRIENDSHIP_TAGS = 50, MAX_FRIENDSHIP_TAG_LENGTH = 80;
export const friendshipTagKey = (tag: string) => tag.normalize('NFKC').toLowerCase();
export const isFriendshipTag = (tag: unknown): tag is string => typeof tag === 'string' && tag.length > 0 &&
  tag.length <= MAX_FRIENDSHIP_TAG_LENGTH && tag === tag.trim() && !/[\u0000-\u001F\u007F]/.test(tag);
export const FRIENDSHIP_TAG_RULE =
  `Each friendship tag must be trimmed text of 1-${MAX_FRIENDSHIP_TAG_LENGTH} characters without control characters.`;

export function writeSheetTags(tags: string[], readable: boolean): string {
  return readable ? tags.map(tag => tag.replace(/[\\,]/g, '\\$&')).join(', ') : JSON.stringify(tags);
}

export function parseFriendshipTags(value: unknown, readable = false): string[] {
  if (value === '' || value === null || value === undefined) return [];
  const tags = typeof value !== 'string' ? value : readable
    ? (value.match(/(?:\\[,\\]|[^,\\]|\\)+/g) ?? []).map(tag => tag.trim().replace(/\\([,\\])/g, '$1')).filter(Boolean)
    : parseJSON(value, () => new CollectionError('invalid_sheet', 'Sheet friendship_tags must be a JSON array of tag text.'));
  requireValue(Array.isArray(tags) && tags.length <= MAX_FRIENDSHIP_TAGS,
    `Sheet friendship_tags must be a JSON array of at most ${MAX_FRIENDSHIP_TAGS} tags.`);
  const seen = new Set<string>();
  return (tags as unknown[]).map((tag): string => {
    requireValue(isFriendshipTag(tag), FRIENDSHIP_TAG_RULE);
    const key = friendshipTagKey(tag as string);
    requireValue(!seen.has(key), 'A person cannot have the same friendship tag twice.');
    seen.add(key);
    return tag as string;
  });
}

export interface SheetWorkbook {
  schemaVersion: number;
  dataClass: string;
  spreadsheetId: string;
  tabs: { title: string; values: unknown[][]; [key: string]: unknown }[];
  [key: string]: unknown;
}

export function sheetRows(tabs: SheetWorkbook['tabs'], title: string, required: string[]) {
  const tab = tabs.find(tab => tab.title === title);
  requireValue(tab !== undefined && tab.values.length > 0, `Missing ${title} table.`);
  const headers = tab.values[0];
  for (const name of required) {
    requireValue(headers.filter(header => header === name).length === 1, `Missing or duplicate managed Sheet column: ${name}.`);
  }
  const cell = (row: unknown[], name: string) => row[headers.indexOf(name)] ?? '';
  return { cell, headers, rows: tab.values.slice(1).filter(row => !isBlankRow(row, headers.indexOf(CHRISTIAN_STATUS_COLUMN))) };
}
