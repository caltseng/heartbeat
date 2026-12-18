import { CollectionError, hash, parseJSON, text } from '../core/lib.ts';
import { normalized } from '../core/identity.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { parseFriendshipTagCatalogue } from '../model/friendship-tag-data.ts';
import { FRIENDSHIP_TAGS_COLUMN, HOUSEHOLDS_TAB, parseFriendshipTags } from '../model/sheet-tables.ts';
import { PEOPLE_TAB } from './sheet-directory.ts';
import { catalogue, directoryViews, exactId, isDirectoryId, isDirectoryText, months, type CanonicalPins, type DirectorySnapshot,
  type MethodKind, type PendingId, type Person } from './v2-directory.ts';
import { CANONICAL_TABLES, TABLES, columnsFor, grid, marker, openWorkbook, readBounded, requireReadBackBudget, sheetDigest,
  sheetGuard, tableRows, WINDOWS, type RichTab, type SheetV2Adapter, type SheetValue, type Table, type TablePin,
  type WorkbookPin } from './v2-workbook.ts';

const PREVIEW_HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
  'Postal addresses', 'Source CSV rows', 'Household (review)'];
const MANAGED_HEADERS = ['person_id', 'household_id', 'display_name', 'emails', 'phones', 'is_self'];
const HOUSEHOLD_HEADERS = ['household_id', 'label'];

export interface LegacySelection {
  workbook: WorkbookPin;
  contract: 'preview-legacy' | 'managed-legacy';
  contacts: TablePin & { title: string };
  households?: TablePin;
}
export interface LegacyBinding {
  selection: LegacySelection;
  namespace: string;
  sourceDigest: string;
  headerDigest: string;
}
interface LegacyMethod {
  id: string;
  personId: string;
  kind: MethodKind;
  raw: string;
  label: string | null;
  normalizedKey: string | null;
}
interface LegacyPerson extends Omit<Person, 'isSelf'> {
  isSelf: boolean | null;
  needsIndividualReview: boolean;
  unresolvedHousehold: boolean;
}
export interface LegacyPreview {
  binding: LegacyBinding;
  people: LegacyPerson[];
  households: DirectorySnapshot['households'];
  methods: LegacyMethod[];
  tags: DirectorySnapshot['tags'];
  proposedIds: PendingId[];
  unresolved: { code: 'individual' | 'household' | 'owner' | 'primary' | 'invalid_method' | 'invalid_household_id' | 'self';
    personId?: string; householdId?: string; methodId?: string; kind?: MethodKind; field?: 'value' | 'label' }[];
  opaqueColumns: string[];
}
export interface MigrationReview {
  sourceDigest: string;
  confirmedIndividuals: readonly string[];
  householdChoices: readonly { personId: string; householdId: string | null }[];
  methodOwners: readonly { methodId: string; ownerType: 'person' | 'household'; ownerId: string }[];
  primaryChoices: readonly { personId: string; kind: MethodKind; methodId: string | null }[];
  previewSelfId?: string | null;
}
export interface SeedLayout {
  pins: CanonicalPins;
  views: Record<'connections' | 'activity', TablePin>;
}

function legacyList(value: unknown): unknown[] {
  if (value === null || value === '') return [];
  const list = typeof value === 'string' ? parseJSON(value, () =>
    new CollectionError('invalid_sheet_v2', 'Legacy method cells need bounded JSON arrays.')) : value;
  sheetGuard(Array.isArray(list) && list.length <= 500, 'Legacy method cells need bounded JSON arrays.');
  return list;
}

function legacyId(value: unknown): string {
  const id = text(value, 'Legacy Sheet ID', sheetGuard);
  sheetGuard(id === id.trim(), 'Expected an exact legacy Sheet ID.');
  return id;
}

function isMethodLabel(value: string | null): boolean {
  return value === null || value === '' || isDirectoryText(value);
}

export function legacyCapture(dataClass: unknown, adapter: SheetV2Adapter, selection: LegacySelection) {
  requireSyntheticV2(dataClass);
  const manifest = openWorkbook(dataClass, adapter, selection.workbook);
  sheetGuard(selection.contract === 'preview-legacy' || selection.contract === 'managed-legacy', 'Select a known legacy contract.');
  const managed = selection.contract === 'managed-legacy', main = selection.contacts, households = selection.households;
  sheetGuard((!managed || main.title === PEOPLE_TAB && households) && main.title !== HOUSEHOLDS_TAB &&
    manifest.tabs.some(tab => tab.id === main.sheetId && tab.title === main.title &&
      !tab.marker?.startsWith('heartbeat/sheet/v2/')) && (households ?
    manifest.tabs.some(tab => tab.id === households.sheetId && tab.title === HOUSEHOLDS_TAB &&
      !tab.marker?.startsWith('heartbeat/sheet/v2/')) : !manifest.tabs.some(tab => tab.title === HOUSEHOLDS_TAB)),
  'Legacy tab identities or the declared household tab changed.', 'sheet_v2_conflict');
  const captures = readBounded(adapter, manifest, households ? [main, households] : [main]);
  const current = openWorkbook(dataClass, adapter, selection.workbook);
  sheetGuard(current.revision === manifest.revision, 'Workbook changed during the legacy read.', 'sheet_v2_conflict');
  // Archive state is publication metadata, not a change to the original rows or layout.
  const source = captures.map(({ layout: { archive: _archive, ...layout }, ...tab }) => ({ ...tab, layout }));
  const binding: LegacyBinding = { selection: structuredClone(selection),
    namespace: managed ? selection.workbook.spreadsheetId : `sheet:${hash(selection.workbook.spreadsheetId)}`,
    headerDigest: sheetDigest([main.headers, households?.headers ?? null]), sourceDigest: sheetDigest([selection, source]) };
  return { manifest, captures, binding };
}

export function previewMigrationV2(dataClass: unknown, adapter: SheetV2Adapter, selection: LegacySelection,
  legacyCatalogue: unknown = null): LegacyPreview {
  requireSyntheticV2(dataClass);
  const { captures: [contactTab, householdTab], binding } = legacyCapture(dataClass, adapter, selection);
  const managed = selection.contract === 'managed-legacy';
  const contacts = tableRows(contactTab, selection.contacts, managed ? MANAGED_HEADERS : PREVIEW_HEADERS, true);
  const households = selection.households ? tableRows(householdTab, selection.households, HOUSEHOLD_HEADERS, true).map(row => ({
    id: text(row.get('household_id'), 'Legacy household ID', sheetGuard),
    label: text(row.get('label'), 'Legacy household label', sheetGuard),
    intervalMonths: months(row.get('interval_months')), location: { sheetId: householdTab.id, row: row.row }
  })) : [];
  const householdIds = new Set(households.map(row => row.id)), personIds = new Set<string>();
  sheetGuard(householdIds.size === households.length, 'Duplicate legacy household ID.');
  const methods: LegacyMethod[] = [], unresolved: LegacyPreview['unresolved'] = [];
  for (const { id } of households) {
    if (!isDirectoryId(id)) unresolved.push({ code: 'invalid_household_id', householdId: id });
  }
  const proposedIds: PendingId[] = [];
  const people: LegacyPerson[] = contacts.map(row => {
    const field = managed ? 'person_id' : 'Contact ID';
    const currentId = row.get(field);
    const id = currentId === null ? `person-${sheetDigest(['legacy-pending', binding.sourceDigest, contactTab.id, row.row])}` :
      legacyId(currentId);
    if (currentId === null) proposedIds.push({ code: 'pending_id', proposedId: id, sheetId: contactTab.id, row: row.row,
      column: row.column(field) });
    sheetGuard(!personIds.has(id), 'Duplicate legacy person ID.');
    personIds.add(id);
    const rawName = row.get(managed ? 'display_name' : 'Name');
    const name = rawName === null ? null : text(rawName, 'Legacy name', sheetGuard);
    const membership = row.get(managed ? 'household_id' : 'Household (review)');
    sheetGuard(membership === null || typeof membership === 'string', 'Legacy household reference must be text.');
    const householdId = typeof membership === 'string' && householdIds.has(membership) ? membership : null;
    sheetGuard(!managed || membership === null || householdId !== null, 'Unknown explicit managed household.');
    const self = managed ? row.get('is_self') : null;
    sheetGuard(!managed || typeof self === 'boolean', 'The managed legacy contract requires explicit self flags.');
    const needsIndividualReview = name !== null && /[&/+]|(?:^|\s)and(?:\s|$)/i.test(name.normalize('NFKC'));
    const unresolvedHousehold = !managed && membership !== null && householdId === null;
    if (needsIndividualReview) unresolved.push({ code: 'individual', personId: id });
    if (unresolvedHousehold) unresolved.push({ code: 'household', personId: id });
    if (self === null) unresolved.push({ code: 'self', personId: id });
    for (const [kind, field] of [['email', managed ? 'emails' : 'Email addresses'],
      ['phone', managed ? 'phones' : 'Phone numbers']] as const) {
      const entries = legacyList(row.legacyArray(field));
      if (entries.length) unresolved.push({ code: 'primary', personId: id, kind });
      for (const [index, entry] of entries.entries()) {
        let value: unknown = entry, methodLabel: string | null = null;
        if (!managed) {
          sheetGuard(entry !== null && typeof entry === 'object' && 'label' in entry && typeof entry.label === 'string' &&
            'value' in entry, 'Legacy preview methods require label and value fields.');
          value = entry.value;
          methodLabel = entry.label;
        }
        sheetGuard(typeof value === 'string' && value.trim() !== '', 'Expected a nonblank legacy contact method.');
        const methodId = `method-${sheetDigest([binding.namespace, contactTab.id, id, kind, index])}`;
        const normalizedKey = isDirectoryText(value) ? normalized(kind, value) : null;
        if (normalizedKey === null) unresolved.push({ code: 'invalid_method', personId: id, methodId, field: 'value' });
        if (!isMethodLabel(methodLabel)) unresolved.push({ code: 'invalid_method', personId: id, methodId, field: 'label' });
        if (needsIndividualReview || unresolvedHousehold) unresolved.push({ code: 'owner', personId: id, methodId });
        methods.push({ id: methodId, personId: id, kind, raw: value, label: methodLabel, normalizedKey });
      }
    }
    return { id, name, householdId, needsIndividualReview, unresolvedHousehold, isSelf: typeof self === 'boolean' ? self : null,
      explicitTags: parseFriendshipTags(row.legacyArray(FRIENDSHIP_TAGS_COLUMN)), intervalMonths: null,
      location: { sheetId: contactTab.id, row: row.row } };
  });
  const vocabulary = legacyCatalogue === null ? null : parseFriendshipTagCatalogue(legacyCatalogue, 'synthetic');
  const parents = new Map<string, string[]>();
  for (const edge of vocabulary?.relationships ?? []) {
    const list = parents.get(edge.child) ?? [];
    list.push(edge.parent);
    parents.set(edge.child, list);
  }
  const tags = catalogue((vocabulary?.tags ?? []).flatMap(tag => (parents.get(tag) ?? [null]).map(parent =>
    ({ label: tag, parent, location: { sheetId: 'legacy-catalogue', row: 0 } }))));
  const understood = managed ? [...MANAGED_HEADERS, FRIENDSHIP_TAGS_COLUMN] :
    ['Contact ID', 'Name', 'Household (review)', 'Email addresses', 'Phone numbers', FRIENDSHIP_TAGS_COLUMN];
  return { binding, people, households, methods, tags, unresolved, proposedIds,
    opaqueColumns: selection.contacts.headers.filter(header => !understood.includes(header)) };
}

function uniqueBy<T>(rows: readonly T[], key: (row: T) => string) {
  const map = new Map(rows.map(row => [key(row), row]));
  sheetGuard(map.size === rows.length, 'Duplicate migration review choice.');
  return map;
}

export function migrationReviewDigest(preview: LegacyPreview): string {
  return sheetDigest([preview.binding, preview.tags]);
}

function reviewedDirectory(preview: LegacyPreview, review: MigrationReview) {
  sheetGuard(preview.proposedIds.length === 0, 'Legacy rows with pending IDs must be resolved before seeding.', 'pending_id');
  sheetGuard(review?.sourceDigest === migrationReviewDigest(preview), 'Migration review is not bound to this source and catalogue.',
    'sheet_v2_conflict');
  sheetGuard(!preview.unresolved.some(row => row.code === 'invalid_household_id'),
    'A legacy household ID needs review; the exact reference is preserved and seeding is blocked.', 'sheet_v2_review_required');
  const confirmed = new Set(review.confirmedIndividuals);
  const choices = uniqueBy(review.householdChoices, row => row.personId);
  const owners = uniqueBy(review.methodOwners, row => row.methodId);
  const primaries = uniqueBy(review.primaryChoices, row => sheetDigest([row.personId, row.kind]));
  const peopleById = new Map(preview.people.map(person => [person.id, person]));
  const householdIds = new Set(preview.households.map(household => household.id));
  const legacyMethods = new Set(preview.methods.map(method => method.id));
  const isPreview = preview.binding.selection.contract === 'preview-legacy';
  sheetGuard(isPreview ? review.previewSelfId === null || typeof review.previewSelfId === 'string' &&
    peopleById.has(review.previewSelfId) : review.previewSelfId === undefined,
  'Preview migration needs a reviewed self selection (or explicit none). Managed self flags cannot be overridden.');
  sheetGuard(confirmed.size === review.confirmedIndividuals.length &&
    [...confirmed].every(id => peopleById.get(id)?.needsIndividualReview) &&
    [...choices.values()].every(choice => peopleById.get(choice.personId)?.unresolvedHousehold &&
      (choice.householdId === null || householdIds.has(choice.householdId))) &&
    [...owners.keys()].every(id => legacyMethods.has(id)), 'Migration review includes unknown or unreviewable choices.');
  const people = preview.people.map(person => {
    sheetGuard(!person.needsIndividualReview || confirmed.has(person.id),
      'A possibly combined person needs an explicit individual decision; unresolved splits cannot cut over.',
      'sheet_v2_review_required');
    const choice = choices.get(person.id);
    sheetGuard(!person.unresolvedHousehold || choice, 'Unrecognized household reference requires review.', 'sheet_v2_review_required');
    const { needsIndividualReview: _individual, unresolvedHousehold: _household, ...rest } = person;
    return { ...rest, householdId: choice ? choice.householdId : person.householdId,
      isSelf: person.isSelf ?? review.previewSelfId === person.id };
  });
  const methods = preview.methods.map(method => {
    const owner = owners.get(method.id), person = peopleById.get(method.personId);
    sheetGuard(person && (!(person.needsIndividualReview || person.unresolvedHousehold) || owner),
      'Ambiguous method ownership needs explicit review.', 'sheet_v2_review_required');
    const ownerType = owner?.ownerType ?? 'person', ownerId = owner?.ownerId ?? method.personId;
    sheetGuard(ownerType === 'person' ? peopleById.has(ownerId) : ownerType === 'household' && householdIds.has(ownerId),
      'Reviewed method owner is not a declared person or household.');
    sheetGuard(method.normalizedKey !== null && isMethodLabel(method.label),
      'A legacy method value or label needs review; the original is preserved and seeding is blocked.',
      'sheet_v2_review_required');
    return { id: method.id, kind: method.kind, raw: method.raw, label: method.label, normalizedKey: method.normalizedKey,
      ownerType, ownerId, primary: false, location: { ...person.location, column: 0 } };
  });
  const personMethods = new Map<string, typeof methods>();
  for (const method of methods) {
    if (method.ownerType !== 'person') continue;
    const key = sheetDigest([method.ownerId, method.kind]);
    const group = personMethods.get(key) ?? [];
    group.push(method);
    personMethods.set(key, group);
  }
  for (const [key, group] of personMethods) {
    const choice = primaries.get(key);
    sheetGuard(choice, 'Review each primary-method choice, including an explicit unset choice.', 'sheet_v2_review_required');
    if (choice.methodId !== null) {
      const primary = group.find(method => method.id === choice.methodId);
      sheetGuard(primary && !group.some(method => method !== primary && method.normalizedKey === primary.normalizedKey),
        'Primary selection must name one distinct owned method without duplicating an additional method.');
      primary.primary = true;
    }
    primaries.delete(key);
  }
  sheetGuard(primaries.size === 0, 'Primary selection did not match a method owner and kind.');
  return { sourceDigest: preview.binding.sourceDigest, people, households: preview.households, methods, tags: preview.tags };
}

function seededTab(table: Table, pin: TablePin, values: SheetValue[][]): RichTab {
  const headers = columnsFor(table);
  sheetGuard(sheetDigest(pin.headers) === sheetDigest(headers) && Number.isSafeInteger(pin.maxRows) &&
    Number.isSafeInteger(pin.maxColumns) && pin.maxRows > values.length + 1 &&
    pin.maxRows <= WINDOWS.maxRows && pin.maxColumns > headers.length && pin.maxColumns <= WINDOWS.maxColumns,
  'Seed rows and headers must fit the exact pinned ranges with an empty boundary.');
  exactId(pin.sheetId);
  const generated = table === 'connections' || table === 'activity';
  const stableId = table === 'people' || table === 'households' || table === 'methods';
  const rows = grid([headers, ...values]);
  for (const row of rows.slice(1)) {
    for (const [index, header] of headers.entries()) {
      const cell = row[index];
      if (!cell) continue;
      if (header === 'Is self') cell.validation = { kind: 'checkbox' };
      if (header === 'Kind' && table === 'methods') cell.validation = { kind: 'one-of', values: ['email', 'phone'] };
      if (header === 'Owner type') cell.validation = { kind: 'one-of', values: ['person', 'household'] };
    }
  }
  return { id: pin.sheetId, title: TABLES[table].title, marker: marker(table), rows,
    layout: { frozenRows: 1, filter: { fromColumn: 1, toColumn: headers.length },
      ...(stableId ? { hiddenColumns: [1] } : {}),
      protections: [{ firstColumn: 1, lastColumn: headers.length, fromRow: 1, toRow: 1 },
        ...(generated ? [{ firstColumn: 1, lastColumn: headers.length, fromRow: 2 }] :
          stableId ? [{ firstColumn: 1, lastColumn: 1, fromRow: 2 }] : [])] } };
}

export function migrationTabs(dataClass: unknown, preview: LegacyPreview, review: MigrationReview, layout: SeedLayout): RichTab[] {
  requireSyntheticV2(dataClass);
  const directory = reviewedDirectory(preview, review);
  const primary = new Map(directory.methods.filter(method => method.primary)
    .map(method => [sheetDigest([method.ownerId, method.kind]), method.raw]));
  const values: Record<Table, SheetValue[][]> = {
    people: directory.people.map(person => [person.id, person.name, person.householdId,
      primary.get(sheetDigest([person.id, 'email'])) ?? null, primary.get(sheetDigest([person.id, 'phone'])) ?? null,
      person.isSelf, person.explicitTags.join('\n'), person.intervalMonths]),
    households: directory.households.map(household => [household.id, household.label, household.intervalMonths]),
    methods: directory.methods.filter(method => !method.primary).map(method =>
      [method.id, method.ownerType, method.ownerId, method.kind, method.raw, method.label]),
    tags: directory.tags.flatMap(tag => (tag.parents.length ? tag.parents : [null]).map(parent => [tag.label, parent])),
    ...directoryViews(dataClass, directory)
  };
  const views = ['connections', 'activity'] as const;
  const canonicalTabs = CANONICAL_TABLES.map(table => seededTab(table, layout.pins[table], values[table]));
  const viewTabs = views.map(table => seededTab(table, layout.views[table], values[table]));
  requireReadBackBudget(canonicalTabs, CANONICAL_TABLES.map(table => layout.pins[table]));
  requireReadBackBudget(viewTabs, views.map(table => layout.views[table]));
  return [...canonicalTabs, ...viewTabs];
}
