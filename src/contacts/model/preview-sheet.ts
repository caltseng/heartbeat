import { hasBusinessLabel, type ContactSnapshot, type PreviewContact } from './contact-data.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, HOUSEHOLDS_TAB, MERGED_INTO_COLUMN,
  parseChristianStatus, parseFriendshipTags, resolveSheetAliases, sheetRows, type SheetWorkbook } from './sheet-tables.ts';
import { array, object, text, instant, requireValue, hash, hashJSON, canonical, parseJSON, decodeJSON, CollectionError, isDigest } from '../core/lib.ts';
import { exactAddressOwners, messagesOwner, observedAddress } from './connection-identity.ts';
import { mailboxKey, phoneResolver } from '../core/identity.ts';
import { memberEvidenceDigest, type MessagesMemberBinding, type MessagesMemberLinks } from '../links/messages-member-links.ts';
import type { ConnectionOptions, TextObservations } from './connection-types.ts';

const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
  'Postal addresses', 'Source CSV rows', 'Household (review)'];
export const DETAIL_ARRAY_FIELDS = ['Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows'];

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
  const all: (PreviewContact & { sheet: NonNullable<PreviewContact['sheet']> })[] = records(tabs, selectedTab, HEADERS).map(fields => {
    for (const field of DETAIL_ARRAY_FIELDS) {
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
    const company = [fields['Organization Name'], fields['Organization 1 - Name']].find(
      (value): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= 200);
    const business = fields.Business === true || fields.business === true || hasBusinessLabel(fields.Labels) ||
      hasBusinessLabel(fields['Group Membership']) ? 'label' : !displayName && company ? 'company' : null;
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
    return { id, idKind: 'provider', sourceKey, personId, displayName: displayName ?? company ?? null, addresses,
      ...(business ? { business } : {}),
      sheet: { fields, householdReview: typeof review === 'string' ? review : null, householdId, friendshipTags, christianStatus,
        christianStatusNative, christianStatusBlank: statusCell === '' || statusCell === undefined || statusCell === null,
        householdStatus: review === '' || review === null ? 'blank' as const :
          householdId === null ? 'unrecognized' as const : 'explicit' as const } };
  });
  const byId = new Map(all.map(contact => [contact.id, contact]));
  const targets = resolveSheetAliases(all.map(({ id, sheet }) => [id, sheet.fields[MERGED_INTO_COLUMN]]));
  const contacts = all.filter(contact => !targets.has(contact.id));
  const aliases = all.flatMap(({ id, sourceKey, personId, displayName }) => targets.has(id) ?
    [{ id, sourceKey, personId, displayName, targetId: targets.get(id) }] : []);
  for (const { id, personId, sheet: { householdId } } of all) if (householdId !== null) {
    const survivor = byId.get(targets.get(id));
    if (survivor) {
      const sheet = survivor.sheet;
      sheet.householdIds ??= sheet.householdId === null ? [] : [sheet.householdId];
      if (!sheet.householdIds.includes(householdId)) sheet.householdIds.push(householdId);
    }
    const people = households[householdId].people, member = survivor?.personId ?? personId;
    if (!people.includes(member)) people.push(member);
  }
  // Owner categorization tags are not identity evidence, so tagging never invalidates reviewed links.
  const identityFields = (fields: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(fields).filter(([key]) => key !== FRIENDSHIP_TAGS_COLUMN && key !== MERGED_INTO_COLUMN));
  const identityFingerprint = hash(JSON.stringify(canonical({ policy: 'sheet-identity-v1', spreadsheetId, selectedTab,
    contacts: contacts.map(contact => ({ id: contact.id, fields: identityFields(contact.sheet.fields) }))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    ...(aliases.length ? { aliases: [...aliases].sort((a, b) => a.id.localeCompare(b.id)) } : {}),
    householdFields, households: Object.fromEntries(Object.entries(households).map(([id, household]) =>
      [id, { ...household, people: [...household.people].sort() }])) })));
  return { schemaVersion: 1, dataClass, source: 'google-sheets', connector: 'google-sheets-contacts-snapshot-v1',
    inputDigest: hash(bytes), namespace, importedAt: instant(importedAt, 'importedAt'), exportedAt: asOf,
    contacts, ignoredRows: 0, sheet: { spreadsheetId, selectedTab, retrievedAt, asOf, households, identityFingerprint,
      friendshipTagsColumn, christianStatusColumn, ...(aliases.length ? { aliases } : {}) } };
}

export function sheetContactsBy(snapshot: Pick<ContactSnapshot, 'contacts' | 'sheet'>, key: 'id' | 'sourceKey') {
  const byId = new Map(snapshot.contacts.map(contact => [contact.id, contact]));
  return new Map([...snapshot.contacts.map(contact => [contact[key], contact] as const),
    ...(snapshot.sheet?.aliases ?? []).map(alias => [alias[key], byId.get(alias.targetId)] as const)]);
}

export function sheetMemberBindings(snapshot: Pick<ContactSnapshot, 'contacts' | 'sheet'>,
  links: MessagesMemberLinks, observations: Pick<TextObservations, 'threads' | 'groupThreads'> | null,
  selfLinks?: ConnectionOptions['selfLinks']) {
  const aliases = snapshot.sheet?.aliases;
  if (!aliases?.length) return { bindings: links.bindings, held: [] };
  const contacts = sheetContactsBy(snapshot, 'sourceKey');
  const names = new Map(aliases.map(alias => [alias.sourceKey, alias.displayName]));
  const threadKey = (scope: string, id: string) => JSON.stringify([scope, id]);
  const groups = new Map(observations?.threads?.filter(thread => thread.kind === 'group')
    .map(thread => [threadKey(thread.scope, thread.sourceThreadUiId), thread]));
  const rosters = new Map(observations?.groupThreads?.map(group => [group.threadUiId, group.memberNames]));
  const slots = new Map<string, string[]>();
  const phone = phoneResolver(snapshot.contacts);
  const owner = messagesOwner(snapshot.contacts, selfLinks, observations?.threads, phone);
  const mergedTargets = new Set(aliases.map(alias => alias.targetId));
  const exactSlots = new Map<string, Map<string, string[]>>();
  for (const { threadUiId, participants } of groups.values()) {
    const byContact = new Map<string, string[]>();
    for (const slot of participants ?? []) {
      if (slot.isSelf === null || owner.slot(slot)) continue;
      const target = phone(slot.phones);
      if (!target || !mergedTargets.has(target.id)) continue;
      const keys = byContact.get(target.id) ?? [];
      keys.push(slot.key);
      byContact.set(target.id, keys);
    }
    exactSlots.set(threadUiId, byContact);
  }
  const projected = links.bindings.map(binding => {
    const originalName = names.has(binding.contactSourceKey) ? names.get(binding.contactSourceKey) :
      contacts.get(binding.contactSourceKey)?.displayName;
    const target = originalName === binding.contactName ? contacts.get(binding.contactSourceKey) : null;
    const current = target?.displayName && target.sourceKey !== binding.contactSourceKey ?
      { ...binding, contactName: target.displayName, contactId: target.id, contactSourceKey: target.sourceKey } : binding;
    const thread = groups.get(threadKey(binding.scope, binding.threadUiId));
    const displayed = binding.memberName !== undefined;
    const participant = !displayed && thread?.participants?.find(slot => slot.key === binding.member);
    const validSlot = displayed ?
      rosters.get(thread?.threadUiId)?.[Number(binding.member.slice('member-name:'.length))] === binding.memberName :
      participant && participant.isSelf !== null && !owner.slot(participant) &&
        memberEvidenceDigest(participant.phones) === binding.evidenceDigest;
    const key = thread && validSlot && target?.displayName && !owner.contact(target) &&
      JSON.stringify([thread.threadUiId, displayed, target.sourceKey]);
    const exactConflict = key && participant && participant.phones.every(number => [null, target].includes(phone.each(number))) &&
      exactSlots.get(thread.threadUiId)?.get(target.id)?.some(slot => slot !== binding.member);
    if (key) {
      const originalKeys = slots.get(key) ?? [];
      originalKeys.push(binding.contactSourceKey);
      slots.set(key, originalKeys);
    }
    return { binding, current, key, exactConflict };
  });
  const bindings: MessagesMemberBinding[] = [], held: MessagesMemberBinding[] = [];
  // Keep the original bindings for Undo, but never apply two distinct slots collapsed by a merge.
  const collisions = new Set([...slots].flatMap(([key, ids]) => ids.length > 1 && new Set(ids).size === ids.length ? [key] : []));
  for (const { binding, current, key, exactConflict } of projected) {
    if (exactConflict || key && collisions.has(key)) held.push(binding);
    else bindings.push(current);
  }
  return { bindings, held };
}

export function sheetAliasRevision(sheet: ContactSnapshot['sheet']): string {
  return hashJSON((sheet?.aliases ?? []).map(({ id, targetId }) => JSON.stringify([id, targetId])).sort());
}

export function validateSheetReviewBinding(reviewedInputDigest: string, fingerprint: string | undefined,
  snapshot: ContactSnapshot, reviewedSnapshot?: ContactSnapshot): boolean {
  requireValue(snapshot.sheet !== undefined, 'Identity fingerprints require a selected Sheet.');
  requireValue(fingerprint === undefined || isDigest(fingerprint), 'Invalid Sheet identity fingerprint.');
  if (fingerprint === undefined ? reviewedInputDigest === snapshot.inputDigest :
    fingerprint === snapshot.sheet.identityFingerprint) return false;
  requireValue(reviewedSnapshot?.sheet && sameSheet(snapshot, reviewedSnapshot) && (fingerprint === undefined ?
    reviewedSnapshot.inputDigest === reviewedInputDigest : reviewedSnapshot.sheet.identityFingerprint === fingerprint),
  fingerprint === undefined ? 'Legacy review needs its exact reviewed Sheet.' :
    'Sheet identity evidence changed; supply the matching reviewed Sheet to compare it safely.', 'stale_sheet_review');
  return reviewedSnapshot.sheet.identityFingerprint !== snapshot.sheet.identityFingerprint;
}

function sameSheet(before: ContactSnapshot, after: ContactSnapshot) {
  return before.namespace === after.namespace && before.sheet?.selectedTab === after.sheet?.selectedTab &&
    before.dataClass === after.dataClass;
}

export interface SheetReviewReceipt {
  previousInputDigest: string;
  inputDigest: string;
  added: number;
  removed: number;
  edited: number;
  carried: number;
  needsAttention: { kind: 'Legacy alias' | 'People link' | 'Messages binding'; label: string }[];
}

export function compareSheetReviews(before: ContactSnapshot, after: ContactSnapshot) {
  requireValue(before.sheet && after.sheet && sameSheet(before, after),
    'The reviewed Sheet must be from the same spreadsheet and tab.', 'stale_sheet_review');
  const prior = sheetContactsBy(before, 'sourceKey'), current = sheetContactsBy(after, 'sourceKey');
  const names = (snapshot: ContactSnapshot) => new Map([...snapshot.contacts, ...(snapshot.sheet?.aliases ?? [])]
    .map(({ sourceKey, displayName }) => [sourceKey, displayName]));
  const priorNames = names(before), currentNames = names(after);
  const aliasKeys = new Set([...(before.sheet.aliases ?? []), ...(after.sheet.aliases ?? [])].map(alias => alias.sourceKey));
  const oldOwners = exactAddressOwners(before.contacts, mailboxKey), newOwners = exactAddressOwners(after.contacts, mailboxKey);
  const oldLiteralOwners = exactAddressOwners(before.contacts), newLiteralOwners = exactAddressOwners(after.contacts);
  const row = (entry: PreviewContact) => {
    const { [MERGED_INTO_COLUMN]: _, ...fields } = entry.sheet.fields;
    return { ...fields, [FRIENDSHIP_TAGS_COLUMN]: entry.sheet.friendshipTags };
  };
  const edited = after.contacts.filter(contact => {
    const previous = prior.get(contact.sourceKey);
    if (!previous) return false;
    return JSON.stringify(canonical(row(previous))) !== JSON.stringify(canonical(row(contact))) ||
      previous.sheet.christianStatus !== contact.sheet.christianStatus;
  }).length;
  const receipt: SheetReviewReceipt = { previousInputDigest: before.inputDigest, inputDigest: after.inputDigest,
    added: after.contacts.filter(contact => !prior.has(contact.sourceKey)).length,
    removed: before.contacts.filter(contact => !current.has(contact.sourceKey)).length, edited, carried: 0, needsAttention: [] };
  const supportsAddress = (sourceKey: string, address: string) => {
    const owners = newOwners.get(address);
    return owners?.size === 1 && owners.has(current.get(sourceKey)?.sourceKey);
  };
  const retainsMemberAddress = (sourceKey: string, value: string | null) => {
    const address = observedAddress(value, mailboxKey);
    const before = oldOwners.get(address), after = newOwners.get(address);
    if (before?.size === 1 && before.has(sourceKey)) return supportsAddress(sourceKey, address);
    if (before?.has(sourceKey)) {
      const literal = observedAddress(value), prior = oldLiteralOwners.get(literal);
      if (prior?.size === 1 && prior.has(sourceKey) && !supportsAddress(sourceKey, address)) {
        const owners = newLiteralOwners.get(literal);
        if (owners?.size !== 1 || !owners.has(current.get(sourceKey)?.sourceKey)) return false;
      }
      if (after && before.size === after.size && [...before].every(key => after.has(key))) return true;
    }
    return (!after || after.size === 1 && after.has(current.get(sourceKey)?.sourceKey)) && supportsContact(sourceKey);
  };
  function supportsContact(sourceKey: string, alias = false) {
    const previous = prior.get(sourceKey), next = current.get(sourceKey);
    if (!previous || !next) return false;
    let supported = priorNames.get(sourceKey) === currentNames.get(sourceKey);
    for (const { type, value } of previous.addresses) {
      const key = observedAddress(value, mailboxKey);
      if (!key?.startsWith(`${type}:`)) continue;
      let owners = newOwners.get(key);
      if (oldOwners.get(key)?.size !== 1) {
        // An already shared mailbox may still have supported a legacy review at its literal spelling.
        const literal = observedAddress(value);
        if (type !== 'email' || oldLiteralOwners.get(literal)?.size !== 1) continue;
        if (!supportsAddress(sourceKey, key)) owners = newLiteralOwners.get(literal);
      }
      requireValue(!alias || !owners?.has(next.sourceKey) || owners.size === 1,
        `A reviewed Sheet alias conflicts with a newly duplicated ${type === 'email' ? 'email address' : 'phone number'}.`,
        'sheet_alias_conflict');
      if (owners?.size !== 1 || !owners.has(next.sourceKey)) supported = false;
    }
    return supported;
  }
  const retainsRejection = (key: string) => aliasKeys.has(key)
    ? currentNames.has(key) && priorNames.get(key) === currentNames.get(key)
    : supportsContact(key);
  return { receipt, prior, current, priorNames, currentNames, retainsMemberAddress, supportsContact, retainsRejection };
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
  const changed = validateSheetReviewBinding(value.sheetInputDigest, value.sheetIdentityFingerprint, snapshot, reviewedSnapshot);
  const review = changed ? compareSheetReviews(reviewedSnapshot, snapshot) : null;
  const rows = array(value.bindings, 'Sheet alias bindings');
  requireValue(rows.length <= 5000, 'Sheet aliases exceed the 5,000-binding limit.');
  const contacts = sheetContactsBy(changed ? reviewedSnapshot : snapshot, 'id');
  const reviewedAliases = new Map((reviewedSnapshot?.sheet?.aliases ?? []).map(alias => [alias.id, alias]));
  const current = sheetContactsBy(snapshot, 'id');
  const bindings = new Map<string, PreviewContact>();
  const droppedKeys = new Set<string>(), kept: { contactId: string; legacySourceKey: string }[] = [];
  for (const row of rows) {
    object(row, ['contactId', 'legacySourceKey'], 'Sheet alias');
    const contactId = text(row.contactId, 'Sheet alias Contact ID');
    const contact = contacts.get(contactId);
    const key = text(row.legacySourceKey, 'legacy contact source key');
    const ref = parseJSON(key, () => new CollectionError('invalid_input', 'Invalid legacy contact key.'));
    requireValue(Array.isArray(ref) && ref.length === 4 && ref[0] === 'google-contacts' &&
      ref[1] === `csv-export:${value.legacyContactsInputDigest}` && ref[2] === 'identity' &&
      typeof ref[3] === 'string' && /^csv-row:[1-9]\d*$/.test(ref[3]) && JSON.stringify(ref) === key,
    'Legacy aliases must use exact keys from the pinned CSV export, not names or other snapshots.');
    requireValue(contact !== undefined && !bindings.has(key) && !droppedKeys.has(key), 'Missing Contact ID or ambiguous legacy alias.');
    const original = reviewedAliases.get(contactId) ?? contact;
    if (review && !review.supportsContact(original.sourceKey, true)) {
      droppedKeys.add(key);
      review.receipt.needsAttention.push({ kind: 'Legacy alias', label: original.displayName ?? 'Unnamed contact' });
      continue;
    }
    bindings.set(key, current.get(contactId));
    kept.push({ contactId, legacySourceKey: key });
  }
  return { bindings, legacyContactsInputDigest: value.legacyContactsInputDigest, reviewedInputDigest: value.sheetInputDigest,
    droppedKeys, attention: review?.receipt.needsAttention ?? [],
    migrated: changed || value.schemaVersion === 1 && reviewedSnapshot !== undefined ?
      { ...value, schemaVersion: 2, sheetInputDigest: changed ? snapshot.inputDigest : value.sheetInputDigest,
        sheetIdentityFingerprint: snapshot.sheet.identityFingerprint, bindings: kept } : null,
    inputDigest: hash(bytes), originalBytes: bytes };
}
