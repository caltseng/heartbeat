import { canonical, CollectionError, parseJSON, requireValue } from '../core/lib.ts';
import { sheetDetailNames } from './sheet-name-details.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, isBlankCell, isBlankRow, parseChristianStatus,
  parseFriendshipTags, writeSheetTags } from './sheet-tables.ts';

export const ALIASES_COLUMN = 'Also known as';
export const HOUSEHOLD_NAME_COLUMN = 'Household';
export const HOUSEHOLD_REVIEW_COLUMN = 'Household (review)';
export const LEGACY_FAITH_COLUMN = 'Legacy Christian status';
export const DETAIL_ARRAY_FIELDS = ['Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows'] as const;
export const CONTACT_HEADERS = ['Contact ID', 'Name', ...DETAIL_ARRAY_FIELDS, HOUSEHOLD_REVIEW_COLUMN];
export const READABLE_COLUMNS = ['Name', ALIASES_COLUMN, 'Phone numbers', 'Email addresses',
  'Postal addresses', FRIENDSHIP_TAGS_COLUMN, CHRISTIAN_STATUS_COLUMN, HOUSEHOLD_NAME_COLUMN];

type DetailField = typeof DETAIL_ARRAY_FIELDS[number];
const LEGACY_COLUMN_PREFIX = 'Legacy column: ';
const detailHeaders: Record<DetailField, [visible: string, retained?: string]> = {
  'Name details': [ALIASES_COLUMN, 'Retained name details'],
  'Phone numbers': ['Phone numbers', 'Phone number details'],
  'Email addresses': ['Email addresses', 'Email address details'],
  'Postal addresses': ['Postal addresses', 'Postal address details'],
  'Source CSV rows': ['Source CSV rows']
};
export const detailColumns = (field: DetailField, readable: boolean) => readable ? detailHeaders[field] : [field];
export const READABLE_HEADERS = [...new Set([...CONTACT_HEADERS.filter(name => name !== 'Name details'), HOUSEHOLD_NAME_COLUMN,
  ...Object.values(detailHeaders).flatMap(([visible, saved]) => saved ? [visible, saved] : [visible])])];
export const readableSheet = (header: readonly unknown[]) =>
  !header.includes('Name details') && READABLE_HEADERS.every(name => header.includes(name));
const readableOnly = new Set([...READABLE_HEADERS.filter(name => !CONTACT_HEADERS.includes(name)), LEGACY_FAITH_COLUMN]);
const retainHeader = (name: string) => readableOnly.has(name) || name.startsWith(LEGACY_COLUMN_PREFIX)
  ? LEGACY_COLUMN_PREFIX + name : name;

export function sheetFaith(cell: unknown, retained: unknown) {
  requireValue(isBlankCell(retained) || retained === 'not_sure', 'Invalid retained Christian status.', 'invalid_sheet');
  return isBlankCell(cell) && retained === 'not_sure' ? retained : cell;
}

function canonicalFaith(cell: unknown) {
  if (isBlankCell(cell)) return '';
  return cell === 'not_sure' ? cell : parseChristianStatus(cell);
}

const same = (left: unknown, right: unknown) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
const plain = (value: string) => value.trim().replace(/\s*[\r\n]+\s*/g, ', ');
const aliasEscape = (value: string) => value.replace(/[\\;]/g, '\\$&');
const aliasTokens = (value: string) => value.match(/(?:\\[;\\]|[^;\\]|\\)+/g) ?? [];
const aliasUnescape = (value: string) => value.replace(/\\([;\\])/g, '$1');
const METHOD_LABEL = /^(.*) \(([^()]*[^\d\s()][^()]*)\)$/;
const postalText = (value: unknown) => {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const entry = value as Record<string, unknown>;
  return ['formattedValue', 'formatted', 'formattedAddress', 'value'].map(key => entry[key])
    .find((item): item is string => typeof item === 'string') ??
    ['streetAddress', 'extendedAddress', 'city', 'region', 'postalCode', 'country']
      .map(key => entry[key]).filter(item => typeof item === 'string' && item.trim()).join(', ');
};
export type SheetMethod = { label: string; value: string };
export const isSheetMethod = (value: unknown): value is SheetMethod =>
  value !== null && typeof value === 'object' && !Array.isArray(value) &&
  'label' in value && typeof value.label === 'string' && 'value' in value && typeof value.value === 'string';

function displayed(field: DetailField, item: unknown): string {
  if (field === 'Name details') {
    const names = [...new Set(sheetDetailNames({ [field]: [item] }).map(plain).filter(Boolean))];
    return aliasEscape(names.join(' / ') || 'Unlabeled name detail');
  }
  if (field === 'Postal addresses') return plain(postalText(item)) || 'Unlabeled address';
  requireValue(isSheetMethod(item), 'Sheet methods need label and value fields.');
  const label = plain(item.label);
  return plain(item.value) + (label && !/^\*?\s*other$/i.test(label) ? ` (${label})` : '');
}

function fromText(field: DetailField, value: string): unknown {
  if (field === 'Name details') return aliasUnescape(value);
  if (field === 'Postal addresses') return value;
  const match = METHOD_LABEL.exec(value);
  return match ? { value: match[1], label: match[2] } : { value, label: '' };
}

function detailArray(value: unknown): unknown[] {
  if (isBlankCell(value)) return [];
  const parsed: unknown = typeof value === 'string' ? parseJSON(value, () =>
    new CollectionError('invalid_sheet', 'Sheet detail, method, address and source fields must be JSON arrays.')) : value;
  requireValue(Array.isArray(parsed) && parsed.length <= 500, 'Expected bounded Sheet detail arrays.', 'invalid_sheet');
  return parsed;
}

export function readSheetDetail(field: DetailField, cell: unknown, retained: unknown, readable: boolean): unknown[] {
  if (!readable || !detailHeaders[field][1]) return detailArray(cell);
  if (isBlankCell(cell)) return [];
  requireValue(typeof cell === 'string', `The ${detailHeaders[field][0]} cell must be text.`, 'invalid_sheet');
  const tokens = (field === 'Name details' ? aliasTokens(cell) : cell.split(/\r\n?|\n/)).map(token => token.trim()).filter(Boolean);
  requireValue(tokens.length <= 500, 'Expected at most 500 entries in a Sheet cell.', 'invalid_sheet');
  const saved = new Map<string, unknown>();
  for (const pair of detailArray(retained)) {
    requireValue(Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && !saved.has(pair[0]),
      'Invalid retained Sheet detail entry.', 'invalid_sheet');
    saved.set(pair[0], pair[1]);
  }
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  requireValue([...counts].every(([token, count]) => count === 1 || !saved.has(token)),
    'Repeated Sheet details with retained data must have distinct text.', 'invalid_sheet');
  return tokens.map(token => saved.has(token) ? saved.get(token) : fromText(field, token));
}

export function writeSheetDetail(field: DetailField, items: unknown[], readable: boolean): [string | null, string | null] {
  if (!readable || !detailHeaders[field][1]) return [JSON.stringify(items), null];
  if (!items.length) return [null, null];
  const display = items.map(item => displayed(field, item).trim());
  const existing = new Set(display), used = new Set<string>();
  const tokens = display.map(text => {
    let token = text;
    if (used.has(token)) {
      let n = 2;
      do { token = `${text} [${n++}]`; } while (existing.has(token) || used.has(token));
    }
    used.add(token);
    return token;
  });
  const value = tokens.join(field === 'Name details' ? '; ' : '\n');
  const retained = tokens.flatMap((token, i) => same(fromText(field, token), items[i]) ? [] : [[token, items[i]]]);
  return [value, retained.length ? JSON.stringify(retained) : null];
}

export function readSheetHousehold(visible: unknown, retained: unknown, names: ReadonlyMap<string, string>): unknown {
  if (!isBlankCell(retained)) {
    const pair = typeof retained === 'string' ? parseJSON(retained, () =>
      new CollectionError('invalid_sheet', 'Invalid retained household reference.')) : retained;
    requireValue(Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' &&
      (typeof pair[1] === 'string' || pair[1] === null), 'Invalid retained household reference.', 'invalid_sheet');
    if (pair[0] === (visible ?? '')) return pair[1];
  }
  if (isBlankCell(visible)) return '';
  requireValue(typeof visible === 'string', 'The Household cell must be a name or blank.', 'invalid_sheet');
  const name = visible.trim(), matches = [...names].filter(([, label]) => label.trim() === name);
  requireValue(matches.length <= 1, 'A Household name matches more than one household. Use distinct names.', 'invalid_sheet');
  return matches[0]?.[0] ?? name;
}

export function writeSheetHousehold(id: string | null, name: string | null): [string, string | null] {
  if (id === '') return ['', null];
  const visible = name ?? id ?? '';
  return [visible, JSON.stringify([visible, id])];
}

export function projectSheetFields(fields: Record<string, unknown>, names: ReadonlyMap<string, string>, readable: boolean) {
  const result = { ...fields };
  for (const field of DETAIL_ARRAY_FIELDS) {
    const [visible, retained] = detailColumns(field, readable);
    if (!readable || !retained)
      requireValue(!isBlankCell(fields[visible]), 'Sheet detail, method, address and source fields must be JSON arrays.', 'invalid_sheet');
    result[field] = readSheetDetail(field, fields[visible], retained ? fields[retained] : null, readable);
    if (visible !== field) delete result[visible];
    if (retained && retained !== field) delete result[retained];
  }
  if (readable) {
    result[HOUSEHOLD_REVIEW_COLUMN] = readSheetHousehold(fields[HOUSEHOLD_NAME_COLUMN], fields[HOUSEHOLD_REVIEW_COLUMN], names);
    delete result[HOUSEHOLD_NAME_COLUMN];
    delete result[LEGACY_FAITH_COLUMN];
    if (Object.hasOwn(result, CHRISTIAN_STATUS_COLUMN))
      result[CHRISTIAN_STATUS_COLUMN] = sheetFaith(fields[CHRISTIAN_STATUS_COLUMN], fields[LEGACY_FAITH_COLUMN]);
    const retained = Object.entries(fields).filter(([name]) => name.startsWith(LEGACY_COLUMN_PREFIX));
    for (const [name] of retained) delete result[name];
    for (const [name, value] of retained) {
      const original = name.slice(LEGACY_COLUMN_PREFIX.length);
      requireValue(retainHeader(original) === name && !Object.hasOwn(result, original),
        'Invalid retained legacy column.', 'invalid_sheet');
      result[original] = value;
    }
  }
  return result;
}

export function readableContactRows(values: unknown[][], names: ReadonlyMap<string, string>) {
  const [header, ...rows] = values;
  requireValue(header && CONTACT_HEADERS.every(name => header.includes(name)) &&
    header.every((name): name is string => typeof name === 'string') &&
    new Set(header).size === header.length, 'Expected a legacy contact tab with distinct columns.');
  const legacyHeaders = header.map(retainHeader);
  const visible = READABLE_COLUMNS.filter(name => legacyHeaders.includes(name) || name === ALIASES_COLUMN || name === HOUSEHOLD_NAME_COLUMN);
  const hidden = [...legacyHeaders.filter(name => !visible.includes(name) && name !== 'Name details'),
    ...Object.values(detailHeaders).flatMap(([, retained]) => retained ? [retained] : []),
    ...(header.includes(CHRISTIAN_STATUS_COLUMN) ? [LEGACY_FAITH_COLUMN] : [])];
  const headers = [...visible, ...hidden];
  requireValue(new Set(headers).size === headers.length && headers.length <= 498, 'Readable contact columns conflict or exceed the Sheet limit.');
  return [headers, ...rows.map((row, i) => {
    if (isBlankRow(row, header.indexOf(CHRISTIAN_STATUS_COLUMN))) return [];
    requireValue(row.length <= header.length, `Contact row ${i + 2} extends beyond its headers.`);
    const raw = Object.fromEntries(legacyHeaders.map((name, column) => [name, column < row.length ? row[column] : '']));
    const fields = projectSheetFields(raw, names, false);
    for (const field of DETAIL_ARRAY_FIELDS) {
      const [name, retained] = detailColumns(field, true);
      if (!retained) continue;
      const [text, saved] = writeSheetDetail(field, detailArray(fields[field]), true);
      raw[name] = text ?? '';
      raw[retained] = saved ?? '';
    }
    const ref = fields[HOUSEHOLD_REVIEW_COLUMN];
    if (typeof ref !== 'string' && ref !== null)
      throw new CollectionError('invalid_sheet', `Invalid household reference at row ${i + 2}.`);
    const [name, retained] = typeof ref === 'string' ? writeSheetHousehold(ref, names.get(ref) ?? null) :
      writeSheetHousehold(null, null);
    raw[HOUSEHOLD_NAME_COLUMN] = name;
    raw[HOUSEHOLD_REVIEW_COLUMN] = retained ?? '';
    if (header.includes(FRIENDSHIP_TAGS_COLUMN)) raw[FRIENDSHIP_TAGS_COLUMN] = writeSheetTags(parseFriendshipTags(fields[FRIENDSHIP_TAGS_COLUMN]), true);
    if (header.includes(CHRISTIAN_STATUS_COLUMN) && !isBlankCell(raw[CHRISTIAN_STATUS_COLUMN])) {
      const status = raw[CHRISTIAN_STATUS_COLUMN];
      if (status === 'not_sure') {
        raw[LEGACY_FAITH_COLUMN] = status;
        raw[CHRISTIAN_STATUS_COLUMN] = '';
      } else raw[CHRISTIAN_STATUS_COLUMN] = parseChristianStatus(status);
    }
    return headers.map(name => Object.hasOwn(raw, name) ? raw[name] : '');
  })];
}

export function contactRowParity(before: unknown[][], after: unknown[][], names: ReadonlyMap<string, string>) {
  const project = ([header, ...rows]: unknown[][]) => {
    const readable = readableSheet(header), status = header.indexOf(CHRISTIAN_STATUS_COLUMN);
    const projectedRows = rows.map(row => {
      if (isBlankRow(row, status)) return null;
      const raw = Object.fromEntries(header.map((name, i) => [String(name), i < row.length ? row[i] : '']));
      const fields = projectSheetFields(raw, names, readable);
      if (header.includes(FRIENDSHIP_TAGS_COLUMN))
        fields[FRIENDSHIP_TAGS_COLUMN] = parseFriendshipTags(raw[FRIENDSHIP_TAGS_COLUMN], readable);
      if (header.includes(CHRISTIAN_STATUS_COLUMN))
        fields[CHRISTIAN_STATUS_COLUMN] = canonicalFaith(fields[CHRISTIAN_STATUS_COLUMN]);
      return fields;
    });
    // Trailing blank rows are not contacts.
    while (projectedRows.length && projectedRows.at(-1) === null) projectedRows.pop();
    return projectedRows;
  };
  const left = project(before), right = project(after);
  requireValue(left.length === right.length && left.every((row, i) => same(row, right[i])),
    'Contact row parity failed. No migration can be approved.', 'sheet_migration_mismatch');
  return left.filter(row => row !== null).length;
}
