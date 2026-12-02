import type { ContactSnapshot, PreviewContact } from './contact-csv.ts';
import { array, object, text, instant, requireValue, hash, canonical } from './lib.ts';

const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
  'Postal addresses', 'Source CSV rows', 'Household (review)'];
const ARRAY_FIELDS = ['Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows'];

// This saved-file preview adapter is separate from the synthetic-only canonical Sheet importer.
export function projectPreviewSheet(bytes: Buffer, dataClass: ContactSnapshot['dataClass'],
  importedAt = new Date().toISOString()): ContactSnapshot {
  requireValue(bytes.length <= 10 * 1024 * 1024, 'Sheet snapshot exceeds the 10 MB limit.');
  const decoded = bytes.toString('utf8');
  requireValue(Buffer.from(decoded, 'utf8').equals(bytes), 'Sheet snapshot must be UTF-8.');
  const value = JSON.parse(decoded.replace(/^\uFEFF/, ''));
  requireValue(value?.schemaVersion === 1 && value.dataClass === dataClass &&
    value.kind === 'google-sheets-contacts', 'Invalid selected Sheet snapshot.');
  const spreadsheetId = text(value.spreadsheetId, 'Sheet namespace');
  const selectedTab = text(value.selectedTab, 'selected Sheet tab');
  const retrievedAt = value.retrievedAt === null ? null : instant(value.retrievedAt, 'Sheet retrieval time');
  const asOf = value.asOf === null ? null : instant(value.asOf, 'Sheet as-of');
  const tabs = array(value.tabs, 'Sheet tabs');
  requireValue(tabs.length <= 100 && tabs.every(tab => tab && typeof tab === 'object' &&
    !Array.isArray(tab) && typeof tab.title === 'string') &&
    new Set(tabs.map(tab => tab.title)).size === tabs.length, 'Invalid or duplicate Sheet tabs.');
  const tab = tabs.find(tab => tab.title === selectedTab);
  requireValue(tab !== undefined, 'Selected Sheet tab is missing; no other source was used.');
  const rows = array(tab.values, 'selected Sheet rows');
  requireValue(rows.length > 0 && rows.length <= 5001 &&
    rows.every(row => Array.isArray(row) && row.length <= 500), 'Expected bounded Sheet rows.');
  const headers = rows[0] as unknown[];
  requireValue(headers.every(header => typeof header === 'string' && header.trim().length > 0) &&
    new Set(headers).size === headers.length && HEADERS.every(header => headers.includes(header)),
  'Missing or duplicate enriched Sheet columns.');
  const households: NonNullable<ContactSnapshot['sheet']>['households'] = Object.create(null);
  const householdFields: Record<string, Record<string, unknown>> = Object.create(null);
  const householdTab = tabs.find(tab => tab.title === 'Heartbeat households');
  if (householdTab) {
    const table = array(householdTab.values, 'Sheet households');
    requireValue(table.length > 0 && table.length <= 5001 && table.every(row => Array.isArray(row)),
      'Invalid Sheet household table.');
    const columns = table[0] as unknown[];
    requireValue(columns.every(column => typeof column === 'string' && column.trim().length > 0) &&
      new Set(columns).size === columns.length &&
      ['household_id', 'label'].every(name => columns.includes(name)),
      'Missing or duplicate household columns.');
    for (const row of table.slice(1).filter(row => row.some(cell => cell !== '' && cell !== null))) {
      requireValue(row.length <= columns.length, 'Household row has cells without headers.');
      const id = text(row[columns.indexOf('household_id')], 'household ID');
      requireValue(!Object.hasOwn(households, id), 'Duplicate explicit household ID.');
      households[id] = { label: text(row[columns.indexOf('label')], 'household label'), people: [] };
      householdFields[id] = Object.fromEntries(columns.map((column: string, index) =>
        [column, index < row.length ? row[index] : '']));
    }
  }
  const namespace = `sheet:${hash(spreadsheetId)}`, seen = new Set<string>();
  const contacts: PreviewContact[] = rows.slice(1)
    .filter(row => row.some(cell => cell !== '' && cell !== null)).map(row => {
      requireValue(row.length <= headers.length, 'Sheet row has cells without headers.');
      const fields: Record<string, unknown> = Object.fromEntries(headers.map((header: string, index) =>
        [header, index < row.length ? row[index] : '']));
      for (const field of ARRAY_FIELDS) {
        let parsed = fields[field];
        if (typeof parsed === 'string') {
          try { parsed = JSON.parse(parsed); }
          catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
            requireValue(false, 'Sheet detail, method, address and source fields must be JSON arrays.');
          }
        }
        requireValue(Array.isArray(parsed) && parsed.length <= 500, 'Expected bounded Sheet JSON arrays.');
        fields[field] = parsed;
      }
      const id = text(fields['Contact ID'], 'Sheet Contact ID');
      requireValue(id === id.trim() && !seen.has(id), 'Sheet Contact IDs must be distinct and nonblank; no people were combined.');
      seen.add(id);
      const displayName = fields.Name === '' || fields.Name === null ? null : text(fields.Name, 'Sheet contact name');
      requireValue(displayName === null || displayName.length <= 200, 'Sheet names must be at most 200 characters.');
      const addresses = (['Email addresses', 'Phone numbers'] as const).flatMap(field =>
        (fields[field] as unknown[]).map(method => {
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
        sheet: { fields, householdReview: typeof review === 'string' ? review : null, householdId,
          householdStatus: review === '' || review === null ? 'blank' as const :
            householdId === null ? 'unrecognized' as const : 'explicit' as const } };
    });
  const identityFingerprint = hash(JSON.stringify(canonical({ policy: 'sheet-identity-v1', spreadsheetId, selectedTab,
    contacts: contacts.map(contact => ({ id: contact.id, fields: contact.sheet.fields }))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    householdFields, households: Object.fromEntries(Object.entries(households).map(([id, household]) =>
      [id, { ...household, people: [...household.people].sort() }])) })));
  return { schemaVersion: 1, dataClass, source: 'google-sheets', connector: 'google-sheets-contacts-snapshot-v1',
    inputDigest: hash(bytes), namespace, importedAt: instant(importedAt, 'importedAt'), exportedAt: asOf,
    contacts, ignoredRows: 0, sheet: { spreadsheetId, selectedTab, retrievedAt, asOf, households, identityFingerprint } };
}

export function validateSheetReviewBinding(reviewedInputDigest: string, fingerprint: string | undefined,
  snapshot: ContactSnapshot, reviewedSnapshot?: ContactSnapshot): void {
  requireValue(snapshot.sheet !== undefined, 'Identity fingerprints require a selected Sheet.');
  if (fingerprint !== undefined) {
    requireValue(/^[a-f0-9]{64}$/.test(fingerprint) && fingerprint === snapshot.sheet.identityFingerprint,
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
  const decoded = bytes.toString('utf8');
  requireValue(Buffer.from(decoded, 'utf8').equals(bytes), 'Sheet aliases must be UTF-8.');
  const value = JSON.parse(decoded.replace(/^\uFEFF/, ''));
  object(value, ['schemaVersion', 'dataClass', 'kind', 'sheetInputDigest', 'sheetIdentityFingerprint',
    'legacyContactsInputDigest', 'bindings'], 'Sheet aliases');
  requireValue([1, 2].includes(value.schemaVersion) && value.dataClass === snapshot.dataClass &&
    value.kind === 'sheet-contact-aliases' &&
    typeof value.sheetInputDigest === 'string' && /^[a-f0-9]{64}$/.test(value.sheetInputDigest) &&
    (value.schemaVersion === 1 ? value.sheetIdentityFingerprint === undefined :
      typeof value.sheetIdentityFingerprint === 'string') &&
    typeof value.legacyContactsInputDigest === 'string' && /^[a-f0-9]{64}$/.test(value.legacyContactsInputDigest),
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
    let ref: unknown;
    try { ref = JSON.parse(key); }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      requireValue(false, 'Invalid legacy contact key.');
    }
    requireValue(Array.isArray(ref) && ref.length === 4 && ref[0] === 'google-contacts' &&
      ref[1] === `csv-export:${value.legacyContactsInputDigest}` && ref[2] === 'identity' &&
      typeof ref[3] === 'string' && /^csv-row:[1-9]\d*$/.test(ref[3]) && JSON.stringify(ref) === key,
    'Legacy aliases must use exact keys from the pinned CSV export, not names or other snapshots.');
    requireValue(contact !== undefined && !bindings.has(key), 'Missing Contact ID or ambiguous legacy alias.');
    bindings.set(key, contact);
  }
  return { bindings, legacyContactsInputDigest: value.legacyContactsInputDigest as string,
    reviewedInputDigest: value.sheetInputDigest as string,
    migrated: value.schemaVersion === 1 && reviewedSnapshot !== undefined ?
      { ...value, schemaVersion: 2, sheetIdentityFingerprint: snapshot.sheet.identityFingerprint } : null,
    inputDigest: hash(bytes), originalBytes: bytes };
}
