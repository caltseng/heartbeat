import type { ContactSnapshot, PreviewContact } from './contact-data.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, HOUSEHOLDS_TAB, parseChristianStatus, parseFriendshipTags, sheetRows, type SheetWorkbook } from './sheet-tables.ts';
import { array, object, text, instant, requireValue, hash, canonical, parseJSON, decodeJSON, CollectionError, isDigest } from '../core/lib.ts';

const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
  'Postal addresses', 'Source CSV rows', 'Household (review)'];
const ARRAY_FIELDS = ['Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows'];

// Unlike managed tables, preview fields retain every column and null cell for the identity fingerprint.
function records(tabs: SheetWorkbook['tabs'], title: string, required: string[]) {
  const { headers, rows } = sheetRows(tabs, title, required);
  requireValue(headers.length <= 500 && rows.length <= 5000 && new Set(headers).size === headers.length &&
    headers.every(header => typeof header === 'string' && header.trim().length > 0), `Invalid or duplicate ${title} columns.`);
  return rows.map(row => {
    requireValue(row.length <= headers.length, 'Sheet row has cells without headers.');
    return Object.fromEntries(headers.map((header: string, index) => [header, index < row.length ? row[index] : '']));
  });
}

// This saved-file preview adapter is separate from the synthetic-only canonical Sheet importer.
export function projectPreviewSheet(bytes: Buffer, dataClass: ContactSnapshot['dataClass'],
  importedAt = new Date().toISOString()): ContactSnapshot {
  requireValue(bytes.length <= 10 * 1024 * 1024, 'Sheet snapshot exceeds the 10 MB limit.');
  const value = decodeJSON(bytes, 'Sheet snapshot');
  requireValue(value?.schemaVersion === 1 && value.dataClass === dataClass &&
    value.kind === 'google-sheets-contacts', 'Invalid selected Sheet snapshot.');
  const spreadsheetId = text(value.spreadsheetId, 'Sheet namespace');
  const selectedTab = text(value.selectedTab, 'selected Sheet tab');
  const retrievedAt = value.retrievedAt === null ? null : instant(value.retrievedAt, 'Sheet retrieval time');
  const asOf = value.asOf === null ? null : instant(value.asOf, 'Sheet as-of');
  const tabs = array(value.tabs, 'Sheet tabs') as SheetWorkbook['tabs'];
  requireValue(tabs.length <= 100 && tabs.every(tab => tab && typeof tab === 'object' && typeof tab.title === 'string' &&
    Array.isArray(tab.values) && tab.values.every(row => Array.isArray(row))) &&
    new Set(tabs.map(tab => tab.title)).size === tabs.length, 'Invalid or duplicate Sheet tabs.');
  const households: NonNullable<ContactSnapshot['sheet']>['households'] = Object.create(null);
  const householdFields: Record<string, Record<string, unknown>> = Object.create(null);
  if (tabs.some(tab => tab.title === HOUSEHOLDS_TAB)) {
    for (const fields of records(tabs, HOUSEHOLDS_TAB, ['household_id', 'label'])) {
      const id = text(fields.household_id, 'household ID');
      requireValue(!Object.hasOwn(households, id), 'Duplicate explicit household ID.');
      households[id] = { label: text(fields.label, 'household label'), people: [] };
      householdFields[id] = fields;
    }
  }
  const namespace = `sheet:${hash(spreadsheetId)}`, seen = new Set<string>();
  const headers = tabs.find(tab => tab.title === selectedTab)?.values[0];
  const friendshipTagsColumn = headers?.includes(FRIENDSHIP_TAGS_COLUMN) === true;
  const christianStatusColumn = headers?.includes(CHRISTIAN_STATUS_COLUMN) === true;
  const contacts: PreviewContact[] = records(tabs, selectedTab, HEADERS).map(fields => {
    for (const field of ARRAY_FIELDS) {
      const parsed = typeof fields[field] === 'string' ? parseJSON(fields[field], () =>
        new CollectionError('invalid_input', 'Sheet detail, method, address and source fields must be JSON arrays.')) : fields[field];
      requireValue(Array.isArray(parsed) && parsed.length <= 500, 'Expected bounded Sheet JSON arrays.');
      fields[field] = parsed;
    }
    const statusCell = fields[CHRISTIAN_STATUS_COLUMN];
    const christianStatus = parseChristianStatus(statusCell), christianStatusNative = typeof statusCell === 'boolean';
    delete fields[CHRISTIAN_STATUS_COLUMN];
    const friendshipTags = friendshipTagsColumn ? parseFriendshipTags(fields[FRIENDSHIP_TAGS_COLUMN]) : [];
    if (friendshipTagsColumn) fields[FRIENDSHIP_TAGS_COLUMN] = friendshipTags;
    const id = text(fields['Contact ID'], 'Sheet Contact ID');
    requireValue(id === id.trim() && !seen.has(id), 'Sheet Contact IDs must be distinct and nonblank; no people were combined.');
    seen.add(id);
    const displayName = fields.Name === '' || fields.Name === null ? null : text(fields.Name, 'Sheet contact name');
    requireValue(displayName === null || displayName.length <= 200, 'Sheet names must be at most 200 characters.');
    const addresses = (['Email addresses', 'Phone numbers'] as const).flatMap(field =>
      (fields[field] as Record<string, unknown>[]).map(method => {
        requireValue(method !== null && typeof method === 'object' && !Array.isArray(method) &&
          typeof method['label'] === 'string', 'Sheet methods need label and value fields.');
        return { type: field === 'Email addresses' ? 'email' as const : 'phone' as const,
          value: text(method['value'], 'Sheet method value') };
      }));
    const review = fields['Household (review)'];
    requireValue(typeof review === 'string' || review === null, 'Sheet household review must be a reference or blank.');
    const householdId = typeof review === 'string' && review !== '' && Object.hasOwn(households, review) ? review : null;
    const sourceKey = JSON.stringify(['google-sheets', namespace, 'identity', id]);
    const personId = `person-${hash(sourceKey)}`;
    if (householdId !== null) households[householdId].people.push(personId);
    return { id, idKind: 'provider', sourceKey, personId, displayName, addresses,
      sheet: { fields, householdReview: typeof review === 'string' ? review : null, householdId, friendshipTags, christianStatus,
        christianStatusNative,
        householdStatus: review === '' || review === null ? 'blank' as const :
          householdId === null ? 'unrecognized' as const : 'explicit' as const } };
  });
  // Owner categorization tags are not identity evidence, so tagging never invalidates reviewed links.
  const identityFields = (fields: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(fields).filter(([key]) => key !== FRIENDSHIP_TAGS_COLUMN));
  const identityFingerprint = hash(JSON.stringify(canonical({ policy: 'sheet-identity-v1', spreadsheetId, selectedTab,
    contacts: contacts.map(contact => ({ id: contact.id, fields: identityFields(contact.sheet.fields) }))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    householdFields, households: Object.fromEntries(Object.entries(households).map(([id, household]) =>
      [id, { ...household, people: [...household.people].sort() }])) })));
  return { schemaVersion: 1, dataClass, source: 'google-sheets', connector: 'google-sheets-contacts-snapshot-v1',
    inputDigest: hash(bytes), namespace, importedAt: instant(importedAt, 'importedAt'), exportedAt: asOf,
    contacts, ignoredRows: 0, sheet: { spreadsheetId, selectedTab, retrievedAt, asOf, households, identityFingerprint,
      friendshipTagsColumn, christianStatusColumn } };
}

export function validateSheetReviewBinding(reviewedInputDigest: string, fingerprint: string | undefined,
  snapshot: ContactSnapshot, reviewedSnapshot?: ContactSnapshot): void {
  requireValue(snapshot.sheet !== undefined, 'Identity fingerprints require a selected Sheet.');
  if (fingerprint !== undefined) {
    requireValue(isDigest(fingerprint) && fingerprint === snapshot.sheet.identityFingerprint,
      'Sheet identity evidence changed; explicit review is required.', 'stale_sheet_review');
  } else if (reviewedSnapshot !== undefined || reviewedInputDigest !== snapshot.inputDigest) {
    requireValue(reviewedSnapshot?.inputDigest === reviewedInputDigest &&
      reviewedSnapshot.sheet?.identityFingerprint === snapshot.sheet.identityFingerprint,
    'Legacy review needs its exact reviewed Sheet and unchanged identity evidence.', 'stale_sheet_review');
  }
}

export function projectSheetAliases(bytes: Buffer, snapshot: ContactSnapshot, reviewedSnapshot?: ContactSnapshot) {
  requireValue(snapshot.sheet !== undefined, 'Sheet aliases require a selected Sheet snapshot.');
  requireValue(bytes.length <= 10 * 1024 * 1024, 'Sheet aliases exceed the 10 MB limit.');
  const value = decodeJSON(bytes, 'Sheet aliases');
  object(value, ['schemaVersion', 'dataClass', 'kind', 'sheetInputDigest', 'sheetIdentityFingerprint',
    'legacyContactsInputDigest', 'bindings'], 'Sheet aliases');
  requireValue([1, 2].includes(value.schemaVersion) && value.dataClass === snapshot.dataClass &&
    value.kind === 'sheet-contact-aliases' && isDigest(value.sheetInputDigest) && isDigest(value.legacyContactsInputDigest) &&
    (value.schemaVersion === 1 ? value.sheetIdentityFingerprint === undefined : typeof value.sheetIdentityFingerprint === 'string'),
  'Sheet aliases must bind the exact selected Sheet and reviewed legacy contact bytes.');
  validateSheetReviewBinding(value.sheetInputDigest, value.sheetIdentityFingerprint, snapshot, reviewedSnapshot);
  const rows = array(value.bindings, 'Sheet alias bindings');
  requireValue(rows.length <= 5000, 'Sheet aliases exceed the 5,000-binding limit.');
  const contacts = new Map(snapshot.contacts.map(contact => [contact.id, contact]));
  const bindings = new Map<string, PreviewContact>();
  for (const row of rows) {
    object(row, ['contactId', 'legacySourceKey'], 'Sheet alias');
    const contact = contacts.get(text(row.contactId, 'Sheet alias Contact ID'));
    const key = text(row.legacySourceKey, 'legacy contact source key');
    const ref = parseJSON(key, () => new CollectionError('invalid_input', 'Invalid legacy contact key.'));
    requireValue(Array.isArray(ref) && ref.length === 4 && ref[0] === 'google-contacts' &&
      ref[1] === `csv-export:${value.legacyContactsInputDigest}` && ref[2] === 'identity' &&
      typeof ref[3] === 'string' && /^csv-row:[1-9]\d*$/.test(ref[3]) && JSON.stringify(ref) === key,
    'Legacy aliases must use exact keys from the pinned CSV export, not names or other snapshots.');
    requireValue(contact !== undefined && !bindings.has(key), 'Missing Contact ID or ambiguous legacy alias.');
    bindings.set(key, contact);
  }
  return { bindings, legacyContactsInputDigest: value.legacyContactsInputDigest, reviewedInputDigest: value.sheetInputDigest,
    migrated: value.schemaVersion === 1 && reviewedSnapshot !== undefined ?
      { ...value, schemaVersion: 2, sheetIdentityFingerprint: snapshot.sheet.identityFingerprint } : null,
    inputDigest: hash(bytes), originalBytes: bytes };
}
