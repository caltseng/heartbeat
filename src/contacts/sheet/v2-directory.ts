import { instant } from '../core/lib.ts';
import { normalized } from '../core/identity.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { createFriendshipTagResolver } from '../model/friendship-tag-data.ts';
import { friendshipTagKey, isFriendshipTag, parseFriendshipTags } from '../model/sheet-tables.ts';
import { CANONICAL_TABLES, TABLES, openWorkbook, readBounded, requireTab, sheetDigest, sheetGuard, tableRows,
  type CanonicalTable, type Manifest, type RichTab, type SheetV2Adapter, type SheetValue, type TablePin,
  type WorkbookPin } from './v2-workbook.ts';

export type CanonicalPins = Record<CanonicalTable, TablePin>;
export interface Location { sheetId: string; row: number }
export interface Person {
  id: string;
  name: string | null;
  householdId: string | null;
  isSelf: boolean;
  intervalMonths: number | null;
  explicitTags: string[];
  location: Location;
}
export interface Household {
  id: string;
  label: string;
  intervalMonths: number | null;
  location: Location;
}
export type MethodKind = 'email' | 'phone';
export interface Method {
  id: string;
  ownerType: 'person' | 'household';
  ownerId: string;
  kind: MethodKind;
  raw: string;
  normalizedKey: string;
  label: string | null;
  primary: boolean;
  location: Location & { column: number };
}
export interface Tag {
  label: string;
  location: Location;
  parents: string[];
}
export interface DirectorySnapshot {
  workbook: WorkbookPin;
  pins: CanonicalPins;
  sourceDigest: string;
  revision: number;
  observedAt: string;
  people: Person[];
  households: Household[];
  methods: Method[];
  tags: Tag[];
}
export interface PendingId extends Location {
  code: 'pending_id';
  column: number;
  proposedId: string;
}
interface ProposedIds {
  kind: 'sheet-v2-pending-ids';
  workbook: WorkbookPin;
  sourceDigest: string;
  proposals: PendingId[];
}
type DirectoryRead = { status: 'ready'; snapshot: DirectorySnapshot } |
  { status: 'pending_id'; export: ProposedIds };

export function isDirectoryId(value: unknown): value is string {
  return isDirectoryText(value) && value === value.trim();
}

export function exactId(value: unknown): string {
  sheetGuard(isDirectoryId(value), 'Expected an exact nonblank Sheet ID.');
  return value;
}

export function isDirectoryText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= 500 && !/[\u0000-\u001f\u007f]/.test(value);
}

export function label(value: unknown): string | null {
  if (value === null || value === '') return null;
  sheetGuard(isDirectoryText(value), 'Expected plain Sheet text.');
  return value;
}

export function months(value: unknown): number | null {
  if (value === null || value === '') return null;
  const parsed = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  sheetGuard(typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 1200,
    'Contact intervals must be positive calendar months (at most 1200) or blank.');
  return parsed;
}

export function catalogue(rows: readonly { label: unknown; parent: unknown; location: Location }[]): Tag[] {
  const tags = new Map<string, Tag>(), edges: { child: string; parent: string }[] = [];
  const parentless = new Set<string>();
  for (const row of rows) {
    sheetGuard(isFriendshipTag(row.label), 'Invalid catalogue tag label.');
    const key = friendshipTagKey(row.label), tag = tags.get(key);
    sheetGuard(!tag || tag.label === row.label, 'Conflicting spellings for the same catalogue label.');
    if (!tag) tags.set(key, { label: row.label, location: row.location, parents: [] });
    if (row.parent === null || row.parent === '') {
      sheetGuard(!parentless.has(key), 'Repeated parentless catalogue row.');
      parentless.add(key);
    } else {
      sheetGuard(isFriendshipTag(row.parent), 'Invalid catalogue parent label.');
      edges.push({ child: key, parent: friendshipTagKey(row.parent) });
    }
  }
  const children = new Map<string, string[]>(), counts = new Map<string, number>();
  for (const { child, parent } of edges) {
    const tag = tags.get(child), parentTag = tags.get(parent);
    sheetGuard(tag && parentTag && !parentless.has(child) && !tag.parents.includes(parentTag.label),
      'Catalogue parent references must exist and each edge must appear once.');
    tag.parents.push(parentTag.label);
    const siblings = children.get(parent) ?? [];
    siblings.push(child);
    children.set(parent, siblings);
    counts.set(child, tag.parents.length);
  }
  const roots = [...tags.keys()].filter(key => !counts.has(key));
  for (let cursor = 0; cursor < roots.length; cursor++) {
    for (const child of children.get(roots[cursor]) ?? []) {
      const count = (counts.get(child) ?? 0) - 1;
      counts.set(child, count);
      if (count === 0) roots.push(child);
    }
  }
  sheetGuard(roots.length === tags.size, 'Tag catalogue has a hierarchy cycle.');
  return [...tags.values()];
}

export function resolveDirectoryTags(snapshot: DirectorySnapshot) {
  return createFriendshipTagResolver(snapshot.tags.flatMap(tag => tag.parents.map(parent => ({ child: tag.label, parent }))),
    friendshipTagKey);
}

export function readDirectoryV2(dataClass: unknown, adapter: SheetV2Adapter, workbook: WorkbookPin,
  pins: CanonicalPins): DirectoryRead {
  const manifest = openWorkbook(dataClass, adapter, workbook);
  for (const key of CANONICAL_TABLES) requireTab(manifest, key, pins[key].sheetId);
  const tabs = readBounded(adapter, manifest, CANONICAL_TABLES.map(key => pins[key]));
  const after = openWorkbook(dataClass, adapter, workbook);
  sheetGuard(after.revision === manifest.revision, 'Workbook changed during the canonical read.', 'sheet_v2_conflict');
  return parseDirectoryV2(dataClass, workbook, pins, manifest, tabs);
}

export function parseDirectoryV2(dataClass: unknown, workbook: WorkbookPin, pins: CanonicalPins,
  manifest: Pick<Manifest, 'revision' | 'observedAt'>, tabs: readonly RichTab[]): DirectoryRead {
  requireSyntheticV2(dataClass);
  sheetGuard(tabs.length === CANONICAL_TABLES.length, 'Expected exactly the canonical v2 tabs.');
  const [peopleTab, householdTab, methodTab, tagTab] = tabs;
  const peopleRows = tableRows(peopleTab, pins.people, TABLES.people.required, true);
  const householdRows = tableRows(householdTab, pins.households, TABLES.households.required, true);
  const methodRows = tableRows(methodTab, pins.methods, TABLES.methods.required, true);
  const tagRows = tableRows(tagTab, pins.tags, TABLES.tags.required, true);
  const snapshot: DirectorySnapshot = { workbook: structuredClone(workbook), pins: structuredClone(pins),
    revision: manifest.revision, observedAt: instant(manifest.observedAt, 'Workbook observation time'),
    sourceDigest: sheetDigest([peopleTab, householdTab, methodTab, tagTab]), people: [], households: [], methods: [], tags: [] };
  const peopleIds = new Set<string>(), householdIds = new Set<string>(), methodIds = new Set<string>();
  const pending: PendingId[] = [];
  const location = (key: CanonicalTable, row: number) => ({ sheetId: pins[key].sheetId, row });
  for (const row of householdRows) {
    const id = exactId(row.get('Household ID')), name = label(row.get('Household name'));
    sheetGuard(!householdIds.has(id) && name !== null, 'Duplicate household ID or missing household name.');
    householdIds.add(id);
    snapshot.households.push({ id, label: name, intervalMonths: months(row.get('Contact interval (months)')),
      location: location('households', row.row) });
  }
  snapshot.tags = catalogue(tagRows.map(row => ({ label: row.get('Tag'), parent: row.get('Parent'),
    location: location('tags', row.row) })));
  const addMethod = (method: Omit<Method, 'normalizedKey'>) => {
    const normalizedKey = normalized(method.kind, method.raw);
    sheetGuard(normalizedKey !== null && !methodIds.has(method.id), 'Invalid method value or duplicate method ID.');
    methodIds.add(method.id);
    snapshot.methods.push({ ...method, normalizedKey });
  };
  for (const row of peopleRows) {
    const rawId = row.get('Person ID'), at = location('people', row.row);
    if (rawId === null) {
      pending.push({ ...at, column: row.column('Person ID'), code: 'pending_id',
        proposedId: `person-${sheetDigest(['sheet-v2-pending', workbook.spreadsheetId, snapshot.sourceDigest, at])}` });
      continue;
    }
    const id = exactId(rawId), household = row.get('Household ID'), isSelf = row.get('Is self');
    const householdId = household === null ? null : exactId(household);
    sheetGuard(!peopleIds.has(id) && (householdId === null || householdIds.has(householdId)) && typeof isSelf === 'boolean',
      'Duplicate person ID, missing explicit self marker, or undeclared household.');
    peopleIds.add(id);
    const tags = row.get('Tags');
    sheetGuard(tags === null || typeof tags === 'string', 'Explicit tags must be LF-separated text.');
    snapshot.people.push({ id, name: label(row.get('Name')), householdId, isSelf,
      intervalMonths: months(row.get('Contact interval (months)')),
      explicitTags: parseFriendshipTags(typeof tags === 'string' ? tags.split('\n') : []), location: at });
    for (const [kind, field] of [['email', 'Primary email'], ['phone', 'Primary phone']] as const) {
      const raw = label(row.get(field));
      if (raw !== null) addMethod({ id: `primary-${sheetDigest([id, kind])}`, ownerType: 'person', ownerId: id,
        kind, raw, label: null, primary: true, location: { ...at, column: row.column(field) } });
    }
  }
  if (pending.length) {
    sheetGuard(pending.every(proposal => !peopleIds.has(proposal.proposedId)), 'A proposed person ID collides.');
    return { status: 'pending_id', export: { kind: 'sheet-v2-pending-ids', workbook: snapshot.workbook,
      sourceDigest: snapshot.sourceDigest, proposals: pending } };
  }
  for (const row of methodRows) {
    const id = exactId(row.get('Method ID')), ownerType = row.get('Owner type'), ownerId = exactId(row.get('Owner ID'));
    const kind = row.get('Kind'), raw = label(row.get('Value'));
    sheetGuard((ownerType === 'person' && peopleIds.has(ownerId) || ownerType === 'household' && householdIds.has(ownerId)) &&
      (kind === 'email' || kind === 'phone') && raw !== null, 'Additional method requires a declared owner, kind and value.');
    sheetGuard(typeof ownerType === 'string' && (ownerType === 'person' || ownerType === 'household'), 'Invalid method owner.');
    addMethod({ id, ownerType, ownerId, kind, raw, label: label(row.get('Label')), primary: false,
      location: { ...location('methods', row.row), column: row.column('Value') } });
  }
  const primaryKeys = new Set(snapshot.methods.filter(method => method.primary)
    .map(method => sheetDigest([method.ownerId, method.kind, method.normalizedKey])));
  sheetGuard(!snapshot.methods.some(method => !method.primary && method.ownerType === 'person' &&
    primaryKeys.has(sheetDigest([method.ownerId, method.kind, method.normalizedKey]))),
  'Additional methods may not duplicate an individual primary method.');
  return { status: 'ready', snapshot };
}

export interface ActivityRow {
  personId: string;
  lastObservedDirect: string | null;
  directDays: number | null;
  window: string;
  sources: readonly { snapshot: string; asOf: string | null;
    coverage: 'complete' | 'partial' | 'missing' | 'unknown' | 'stale' }[];
  outreach: string | null;
}

export function directoryViews(dataClass: unknown,
  snapshot: Pick<DirectorySnapshot, 'people' | 'households' | 'methods' | 'sourceDigest'>,
  activity: readonly ActivityRow[] = []): Record<'connections' | 'activity', SheetValue[][]> {
  requireSyntheticV2(dataClass);
  const members = new Map(snapshot.households.map(household => [household.id, [] as Person[]]));
  const households = new Map(snapshot.households.map(household => [household.id, household]));
  const people = new Map(snapshot.people.map(person => [person.id, person]));
  const byPerson = new Map<string, Method[]>(), byHousehold = new Map<string, Method[]>();
  for (const method of snapshot.methods) {
    const owners = method.ownerType === 'person' ? byPerson : byHousehold;
    const methods = owners.get(method.ownerId) ?? [];
    methods.push(method);
    owners.set(method.ownerId, methods);
  }
  const name = (person: Person) => person.name ?? person.id;
  const singles: Person[] = [];
  for (const person of snapshot.people) {
    if (person.householdId === null) singles.push(person);
    else members.get(person.householdId)?.push(person);
  }
  const connection = (title: string, group: Person[], household: Household | null): SheetValue[] => {
    const names = new Map<string, number>();
    for (const person of group) names.set(name(person), (names.get(name(person)) ?? 0) + 1);
    const ownerName = (person: Person) => names.get(name(person)) === 1 ? name(person) : `${name(person)} (${person.id})`;
    const listMethod = (owner: string, method: Method) =>
      `${owner}: ${method.kind}${method.label ? ` (${method.label})` : ''} ${method.raw}`;
    return [title, group.map(ownerName).join('\n'), [
      ...group.flatMap(person => (byPerson.get(person.id) ?? []).map(method => listMethod(ownerName(person), method))),
      ...(household ? (byHousehold.get(household.id) ?? []).map(method => listMethod('Shared', method)) : [])
    ].join('\n'), group.map(person => {
      const interval = person.intervalMonths ?? household?.intervalMonths;
      return `${ownerName(person)}: ${interval == null ? 'Unset' : `${interval} months`}`;
    }).join('\n'), snapshot.sourceDigest];
  };
  const evidence = new Map<string, ActivityRow>();
  for (const row of activity) {
    sheetGuard(people.has(row.personId) && !evidence.has(row.personId) && row.window.trim() !== '' &&
      row.sources.length > 0 && (row.directDays === null || Number.isSafeInteger(row.directDays) && row.directDays >= 0 &&
        (row.directDays !== 0 || row.sources.every(source => source.coverage === 'complete'))),
    'Invalid or duplicate per-person activity projection.');
    evidence.set(row.personId, row);
  }
  return {
    connections: [...[...households.values()].map(household => connection(household.label, members.get(household.id) ?? [], household)),
      ...singles.map(person => connection(name(person), [person], null))],
    activity: snapshot.people.map(person => {
      const row = evidence.get(person.id);
      return [person.id, row?.lastObservedDirect ?? 'Unknown', row?.directDays ?? 'Unknown', row?.window ?? 'Unknown',
        row?.sources.map(source => `${source.snapshot} / ${source.asOf ?? 'Unknown'}`).join('\n') ?? 'Unknown',
        row?.sources.map(source => `${source.snapshot}: ${source.coverage}`).join('\n') ?? 'Unknown',
        row?.outreach ?? 'Unknown', snapshot.sourceDigest];
    })
  };
}
