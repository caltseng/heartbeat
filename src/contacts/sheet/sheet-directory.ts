import type { Address, MappingView, SourceRecord } from '../core/types.ts';
import { createGuard, createValidators, parseJSON, CollectionError, isDigest } from '../core/lib.ts';

const requireValue = createGuard('invalid_sheet');
const { identifier, text, object } = createValidators(requireValue);
export const PEOPLE_TAB = 'Heartbeat people';
export const HOUSEHOLDS_TAB = 'Heartbeat households';
const PEOPLE_HEADERS = ['person_id', 'household_id', 'display_name', 'emails', 'phones', 'is_self'];
const HOUSEHOLD_HEADERS = ['household_id', 'label'];
// Optional owner-entered friendship/context tags; absent columns mean no tags were recorded, never inferred ones.
export const FRIENDSHIP_TAGS_COLUMN = 'friendship_tags';
export const MAX_FRIENDSHIP_TAGS = 50, MAX_FRIENDSHIP_TAG_LENGTH = 80;
export const friendshipTagKey = (tag: string) => tag.normalize('NFKC').toLowerCase();
export const isFriendshipTag = (tag: unknown): tag is string => typeof tag === 'string' && tag.length > 0 &&
  tag.length <= MAX_FRIENDSHIP_TAG_LENGTH && tag === tag.trim() && !/[\u0000-\u001F\u007F]/.test(tag);
export const FRIENDSHIP_TAG_RULE =
  `Each friendship tag must be trimmed text of 1-${MAX_FRIENDSHIP_TAG_LENGTH} characters without control characters.`;

export function parseFriendshipTags(value: unknown): string[] {
  if (value === '' || value === null || value === undefined) return [];
  const tags = typeof value !== 'string' ? value : parseJSON(value, () =>
    new CollectionError('invalid_sheet', 'Sheet friendship_tags must be a JSON array of tag text.'));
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
export interface SheetProfile {
  displayName: string | null;
  addresses: Address[];
  isSelf: boolean;
  // Present only when the Sheet has the optional friendship_tags column.
  friendshipTags?: string[];
}
export interface SheetDirectory {
  source: 'google-sheets';
  spreadsheetId: string;
  inputDigest: string;
  profiles: Record<string, SheetProfile>;
  monthRhythms: Record<string, number | null>;
}

export function validateDirectory(view: MappingView): void {
  const directory = view.directory;
  if (directory === undefined) return;
  object(directory, ['source', 'spreadsheetId', 'inputDigest', 'profiles', 'monthRhythms'], 'Sheet directory');
  requireValue(directory.source === 'google-sheets' && isDigest(directory.inputDigest),
    'Invalid canonical Sheet binding.');
  text(directory.spreadsheetId, 'spreadsheetId');
  for (const dictionary of [directory.profiles, directory.monthRhythms]) {
    requireValue(dictionary && typeof dictionary === 'object' && !Array.isArray(dictionary), 'Invalid Sheet directory dictionary.');
  }
  for (const [id, profile] of Object.entries(directory.profiles)) {
    requireValue(Object.hasOwn(view.people, id) && view.people[id].mergedInto === null, 'Invalid Sheet person reference.');
    object(profile, ['displayName', 'addresses', 'isSelf', 'friendshipTags'], 'Sheet profile');
    if (profile.displayName !== null) text(profile.displayName, 'person name');
    if (profile.friendshipTags !== undefined) {
      requireValue(Array.isArray(profile.friendshipTags), 'Invalid Sheet friendship tags.');
      parseFriendshipTags(profile.friendshipTags);
    }
    requireValue(typeof profile.isSelf === 'boolean' && Array.isArray(profile.addresses), 'Invalid Sheet profile.');
    for (const address of profile.addresses) {
      object(address, ['type', 'value'], 'Sheet address');
      requireValue(['email', 'phone'].includes(address.type), 'Invalid Sheet address kind.');
      text(address.value, 'individual address');
    }
  }
  requireValue(Object.entries(view.people).every(([id, person]) => person.mergedInto !== null ||
    Object.hasOwn(directory.profiles, id)), 'Every active canonical person must remain in the Sheet.');
  for (const [id, months] of Object.entries(directory.monthRhythms)) {
    requireValue(Object.hasOwn(view.households, id) && (months === null ||
      Number.isSafeInteger(months) && months > 0 && months <= 1200), 'Invalid Sheet month cadence.');
  }
}

export function validateWorkbook(workbook: SheetWorkbook) {
  requireValue(workbook?.schemaVersion === 1 && workbook.dataClass === 'synthetic',
    'Private Sheet processing is disabled; only synthetic snapshots are supported.', 'private_collection_disabled');
  text(workbook.spreadsheetId, 'spreadsheetId');
  requireValue(Array.isArray(workbook.tabs) && workbook.tabs.length <= 100, 'Expected bounded Sheet tabs.');
  const titles = new Set<string>();
  for (const tab of workbook.tabs) {
    text(tab?.title, 'tab title');
    requireValue(!titles.has(tab.title) && Array.isArray(tab.values) && tab.values.length <= 10001 &&
      tab.values.every(row => Array.isArray(row) && row.length <= 500), 'Invalid or duplicate Sheet tab.');
    titles.add(tab.title);
  }
}
export function rows(workbook: SheetWorkbook, title: string, required: string[]) {
  const tab = workbook.tabs.find(tab => tab.title === title);
  requireValue(tab !== undefined && tab.values.length > 0, `Missing ${title} table.`);
  const headers = tab.values[0];
  for (const name of required) {
    requireValue(headers.filter(header => header === name).length === 1, `Missing or duplicate managed Sheet column: ${name}.`);
  }
  const cell = (row: unknown[], name: string) => row[headers.indexOf(name)] ?? '';
  return { cell, headers, rows: tab.values.slice(1).filter(row => row.some(value => value !== '' && value !== null)) };
}
function addressList(value: unknown, type: 'email' | 'phone'): Address[] {
  const values = typeof value !== 'string' ? value : value === '' ? [] : parseJSON(value, () =>
    new CollectionError('invalid_sheet', 'Sheet emails and phones must be JSON arrays, not delimited or inferred addresses.'));
  requireValue(Array.isArray(values) && values.length <= 100, 'Expected bounded Sheet address arrays.');
  return (values as unknown[]).map(value => ({ type, value: text(value, 'individual address') }));
}

export function projectSheet(workbook: SheetWorkbook, inputDigest: string) {
  validateWorkbook(workbook);
  requireValue(isDigest(inputDigest), 'An exact Sheet byte digest is required.');
  const people = rows(workbook, PEOPLE_TAB, PEOPLE_HEADERS);
  const households = rows(workbook, HOUSEHOLDS_TAB, ['household_id', 'label']);
  const tagColumns = people.headers.filter(header => header === FRIENDSHIP_TAGS_COLUMN).length;
  requireValue(tagColumns <= 1, `Duplicate managed Sheet column: ${FRIENDSHIP_TAGS_COLUMN}.`);
  const directory: SheetDirectory = {
    source: 'google-sheets', spreadsheetId: workbook.spreadsheetId, inputDigest, profiles: {}, monthRhythms: {}
  };
  const view: Pick<MappingView, 'people' | 'households'> = { people: {}, households: {} };
  for (const row of households.rows) {
    const id = identifier(households.cell(row, 'household_id'));
    requireValue(!Object.hasOwn(view.households, id), 'Duplicate household ID; no rows were combined.');
    view.households[id] = { label: text(households.cell(row, 'label'), 'household label'), people: [] };
    if (households.headers.includes('interval_months')) {
      const raw = households.cell(row, 'interval_months');
      const months = raw === '' ? null : typeof raw === 'string' && /^[1-9]\d*$/.test(raw) ? Number(raw) : raw;
      requireValue(months === null || Number.isSafeInteger(months) && Number(months) > 0 && Number(months) <= 1200,
        'Sheet cadence must be positive calendar months (at most 1200) or blank, never a formula or day conversion.');
      directory.monthRhythms[id] = months as number | null;
    }
  }
  for (const row of people.rows) {
    const id = identifier(people.cell(row, 'person_id'));
    requireValue(!Object.hasOwn(view.people, id), 'Duplicate person ID; individuals cannot be collapsed.');
    const name = people.cell(row, 'display_name');
    const self = people.cell(row, 'is_self');
    requireValue(typeof self === 'boolean', 'Each Sheet person needs explicit boolean is_self.');
    view.people[id] = { mergedInto: null };
    directory.profiles[id] = { displayName: name === '' ? null : text(name, 'person name'), isSelf: self === true,
      addresses: [...addressList(people.cell(row, 'emails'), 'email'), ...addressList(people.cell(row, 'phones'), 'phone')],
      ...(tagColumns ? { friendshipTags: parseFriendshipTags(people.cell(row, FRIENDSHIP_TAGS_COLUMN)) } : {}) };
    const household = people.cell(row, 'household_id');
    if (household !== '') {
      const householdId = text(household, 'household membership');
      requireValue(Object.hasOwn(view.households, householdId),
        'Every explicit household membership must reference a declared household.');
      view.households[householdId].people.push(id);
    }
  }
  return { ...view, directory };
}

export function applySheet(view: MappingView, workbook: SheetWorkbook, inputDigest: string): void {
  const projected = projectSheet(workbook, inputDigest);
  requireValue(view.directory === undefined || view.directory.spreadsheetId === projected.directory.spreadsheetId,
    'A different Sheet cannot silently replace the canonical directory.');
  for (const [id, person] of Object.entries(view.people)) {
    requireValue(person.mergedInto !== null || Object.hasOwn(projected.people, id),
      'Sheet is missing an existing person; preserve every person ID before adoption or refresh.');
  }
  for (const id of Object.keys(view.households)) {
    requireValue(Object.hasOwn(projected.households, id), 'Sheet is missing an existing household; preserve referenced household IDs.');
  }
  for (const id of Object.keys(projected.people)) {
    requireValue(!Object.hasOwn(view.people, id) || view.people[id].mergedInto === null,
      'Sheet cannot reactivate a merged person alias.');
    view.people[id] = projected.people[id];
  }
  view.households = projected.households;
  view.directory = projected.directory;
}

export function sheetIdentities(view: MappingView) {
  if (!view.directory) return [];
  return Object.entries(view.directory.profiles).map(([id, profile]) => ({
    key: JSON.stringify(['google-sheets', view.directory.spreadsheetId, 'person', id]),
    type: 'identity', idKind: 'local', ...profile, personId: id, suggestedPersonId: id
  }));
}

export function seedSheet(workbook: SheetWorkbook, view: MappingView,
  identities: (SourceRecord & { personId: string })[] = []): SheetWorkbook {
  validateWorkbook(workbook);
  requireValue(view.directory === undefined, 'Contacts seeding is one-time only; refresh the authoritative Sheet instead.');
  requireValue(!workbook.tabs.some(tab => [PEOPLE_TAB, HOUSEHOLDS_TAB].includes(tab.title)),
    'Managed tables already exist; refuse to replace any Sheet data.');
  const result = structuredClone(workbook);
  const people = Object.entries(view.people).filter(([, person]) => person.mergedInto === null).map(([id]) => {
    const sources = identities.filter(identity => identity.personId === id);
    const names = [...new Set(sources.map(identity => identity.displayName).filter(Boolean))];
    const addresses = sources.flatMap(identity => identity.addresses || []);
    requireValue(sources.every(source => source.isSelf === sources[0].isSelf), 'Mixed self and peer seed identities.');
    const memberships = Object.entries(view.households).filter(([, household]) => household.people.includes(id));
    requireValue(memberships.length <= 1, 'Resolve conflicting household memberships before seeding.');
    // Conflicting source names remain in the original inputs; never guess one.
    return [id, memberships[0]?.[0] ?? '', names.length === 1 ? names[0] : '',
      JSON.stringify(addresses.filter(address => address.type === 'email').map(address => address.value)),
      JSON.stringify(addresses.filter(address => address.type === 'phone').map(address => address.value)),
      sources[0]?.isSelf === true];
  });
  result.tabs.push({ title: PEOPLE_TAB, values: [PEOPLE_HEADERS, ...people] },
    { title: HOUSEHOLDS_TAB, values: [HOUSEHOLD_HEADERS, ...Object.entries(view.households).map(([id, household]) =>
      [id, household.label])] });
  validateWorkbook(result);
  return result;
}
