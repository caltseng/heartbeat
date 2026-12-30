import { hasBusinessLabel, type ContactSnapshot, type PreviewContact } from './contact-data.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, HOUSEHOLDS_TAB, MERGED_INTO_COLUMN, MERGE_ADDED_MAILBOXES_COLUMN,
  MERGE_INHERITED_PHONES_COLUMN, MERGE_SHARED_PHONES_COLUMN,
  isBlankCell, parseChristianStatus, parseFriendshipTags, resolveSheetAliases, sheetRows, type SheetWorkbook } from './sheet-tables.ts';
import { CONTACT_HEADERS, projectSheetFields, READABLE_HEADERS, readableSheet } from './sheet-readable.ts';
import { array, object, text, instant, requireValue, hash, hashJSON, canonical, parseJSON, decodeJSON, CollectionError, isDigest } from '../core/lib.ts';
import { exactAddressOwners, messagesOwner, observedAddress, reconcileMessagesRoster, sheetAliasOwner } from './connection-identity.ts';
import { capturedPhoneKey, emailKey, mailboxKey, phoneResolver, type SavedContact } from '../core/identity.ts';
import { memberEvidenceDigest, type MessagesMemberBinding, type MessagesMemberLinks } from '../links/messages-member-links.ts';
import { directParticipantSlot } from '../links/messages-participant-identities.ts';
import type { ConnectionOptions, TextObservations } from './connection-types.ts';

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

function mergeAddressKeys(cell: unknown, keyOf: (value: string) => string | null, method: 'phone' | 'mailbox'): string[] | undefined {
  if (isBlankCell(cell)) return undefined;
  const message = `Invalid merged Sheet ${method} evidence.`;
  const keys: unknown = typeof cell === 'string' ? parseJSON(cell, () => new CollectionError('invalid_input', message)) : cell;
  requireValue(Array.isArray(keys) && keys.length <= 500 && keys.every(key => typeof key === 'string' && keyOf(key) === key),
    message);
  return keys;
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
  const selectedGridId = tabs.find(tab => tab.title === selectedTab)?.sheetId;
  requireValue(selectedGridId === undefined ||
    typeof selectedGridId === 'number' && Number.isSafeInteger(selectedGridId) && selectedGridId >= 0, 'Invalid selected Sheet grid ID.');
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
  const readable = readableSheet(headers ?? []);
  const names = new Map(Object.entries(households).map(([id, household]) => [id, household.label]));
  const friendshipTagsColumn = headers?.includes(FRIENDSHIP_TAGS_COLUMN) === true;
  const christianStatusColumn = headers?.includes(CHRISTIAN_STATUS_COLUMN) === true;
  const required = readable ? READABLE_HEADERS : CONTACT_HEADERS;
  const all: (PreviewContact & { sheet: NonNullable<PreviewContact['sheet']> })[] = records(tabs, selectedTab, required).map(raw => {
    const fields = projectSheetFields(raw, names, readable);
    const statusCell = fields[CHRISTIAN_STATUS_COLUMN];
    const christianStatus = parseChristianStatus(statusCell), christianStatusNative = typeof statusCell === 'boolean';
    delete fields[CHRISTIAN_STATUS_COLUMN];
    const friendshipTags = friendshipTagsColumn ? parseFriendshipTags(fields[FRIENDSHIP_TAGS_COLUMN], readable) : [];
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
  const inheritedFrom = new Set(all.filter(row => targets.has(row.id) &&
    row.addresses.some(({ type, value }) => type === 'phone' && capturedPhoneKey(value)))
    .map(row => row.sheet.fields[MERGED_INTO_COLUMN]));
  for (const { id, sheet } of all) {
    const keys = mergeAddressKeys(sheet.fields[MERGE_INHERITED_PHONES_COLUMN], capturedPhoneKey, 'phone');
    if (keys !== undefined || inheritedFrom.has(id)) sheet.inheritedPhoneKeys = keys ?? null;
  }
  const mailboxMerges = new Map<string, { parentId: string; keys: string[] }>();
  for (const row of all) {
    if (!targets.has(row.id)) continue;
    const parent = byId.get(String(row.sheet.fields[MERGED_INTO_COLUMN]));
    const mailboxes = new Set(row.addresses.filter(address => address.type === 'email')
      .map(address => mailboxKey(address.value)).filter(key => key !== null));
    const added = mergeAddressKeys(row.sheet.fields[MERGE_ADDED_MAILBOXES_COLUMN], mailboxKey, 'mailbox');
    if (added) mailboxMerges.set(row.id, { parentId: parent.id, keys: [...new Set(added)].sort() });
    // Older merges did not distinguish copied from shared mailboxes. That ambiguity can only hold a link.
    const keys = [...new Set(added?.filter(key => mailboxes.has(key)) ?? mailboxes)];
    if (!keys.length) continue;
    const inherited = parent.sheet.inheritedMailboxes ??= { copied: [], possible: [] };
    (added ? inherited.copied : inherited.possible).push(...keys);
  }
  const contacts = all.filter(contact => !targets.has(contact.id));
  const aliases = all.flatMap(({ id, sourceKey, personId, displayName, addresses, sheet }) => {
    const targetId = targets.get(id);
    if (targetId === undefined) return [];
    const sharedPhoneKeys = mergeAddressKeys(sheet.fields[MERGE_SHARED_PHONES_COLUMN], capturedPhoneKey, 'phone');
    return [{ id, sourceKey, personId, displayName, addresses, targetId,
      ...(sheet.inheritedPhoneKeys === undefined ? {} : { inheritedPhoneKeys: sheet.inheritedPhoneKeys }),
      ...(sharedPhoneKeys === undefined ? {} : { sharedPhoneKeys }),
      ...(sheet.inheritedMailboxes === undefined ? {} : { inheritedMailboxes: sheet.inheritedMailboxes }) }];
  });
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
    Object.fromEntries(Object.entries(fields).filter(([key, value]) => key !== FRIENDSHIP_TAGS_COLUMN && key !== MERGED_INTO_COLUMN &&
      key !== MERGE_ADDED_MAILBOXES_COLUMN &&
      ((key !== MERGE_INHERITED_PHONES_COLUMN && key !== MERGE_SHARED_PHONES_COLUMN) || !isBlankCell(value))));
  // Inferred mailbox history must not change pins issued before the helper recorded it.
  const identityFingerprint = hash(JSON.stringify(canonical({
    policy: mailboxMerges.size ? 'sheet-identity-v2' : 'sheet-identity-v1', spreadsheetId, selectedTab,
    contacts: contacts.map(contact => ({ id: contact.id, fields: identityFields(contact.sheet.fields) }))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    ...(aliases.length ? { aliases: aliases.map(({ inheritedMailboxes, ...alias }) => alias).sort((a, b) => a.id.localeCompare(b.id)) } : {}),
    ...(mailboxMerges.size ? { mailboxMerges: Object.fromEntries(mailboxMerges) } : {}),
    householdFields, households: Object.fromEntries(Object.entries(households).map(([id, household]) =>
      [id, { ...household, people: [...household.people].sort() }])) })));
  return { schemaVersion: 1, dataClass, source: 'google-sheets', connector: 'google-sheets-contacts-snapshot-v1',
    inputDigest: hash(bytes), namespace, importedAt: instant(importedAt, 'importedAt'), exportedAt: asOf,
    contacts, ignoredRows: 0, sheet: { spreadsheetId, selectedTab, retrievedAt, asOf, households, identityFingerprint,
      ...(typeof selectedGridId === 'number' ? { selectedGridId } : {}),
      friendshipTagsColumn, christianStatusColumn,
      ...(aliases.length ? { aliases } : {}) } };
}

export function sheetContactsBy(snapshot: Pick<ContactSnapshot, 'contacts' | 'sheet'>, key: 'id' | 'sourceKey') {
  const byId = new Map(snapshot.contacts.map(contact => [contact.id, contact]));
  return new Map([...snapshot.contacts.map(contact => [contact[key], contact] as const),
    ...(snapshot.sheet?.aliases ?? []).map(alias => [alias[key], byId.get(alias.targetId)] as const)]);
}

export function sheetModelContacts({ contacts, sheet }: Pick<ContactSnapshot, 'contacts' | 'sheet'>) {
  if (!sheet?.aliases?.length) return contacts;
  const inherited = new Map<string, PreviewContact['addresses']>();
  for (const alias of sheet.aliases) {
    const addresses = inherited.get(alias.targetId) ?? [];
    addresses.push(...alias.addresses);
    inherited.set(alias.targetId, addresses);
  }
  return contacts.map(contact => {
    const addresses = inherited.get(contact.id);
    if (!addresses?.length) return contact;
    const unique = new Map([...contact.addresses, ...addresses].map(address => [JSON.stringify([address.type, address.value]), address]));
    return { ...contact, addresses: [...unique.values()] };
  });
}

export interface SheetModelAlias {
  sourceKey: string;
  name: string | null;
  addresses: PreviewContact['addresses'];
  contact: PreviewContact;
}

export function sheetModelAliases({ sheet }: Pick<ContactSnapshot, 'sheet'>, contacts: readonly PreviewContact[]):
  ReadonlyMap<string, SheetModelAlias> | undefined {
  if (!sheet?.aliases?.length) return undefined;
  const byId = new Map(contacts.map(contact => [contact.id, contact]));
  return new Map(sheet.aliases.map(({ sourceKey, addresses, displayName: name, targetId, inheritedPhoneKeys, inheritedMailboxes }) =>
    [sourceKey, { sourceKey, name, contact: byId.get(targetId),
      addresses: addresses.filter(({ type, value }) => type === 'phone' ? !inheritedPhoneKeys?.includes(capturedPhoneKey(value)) :
        type !== 'email' || !inheritedMailboxes?.copied.includes(mailboxKey(value))) }]));
}

export function sheetMemberBindings(snapshot: Pick<ContactSnapshot, 'contacts' | 'sheet'>,
  links: MessagesMemberLinks, observations: Pick<TextObservations, 'threads' | 'groupThreads' | 'messages'> | null,
  { selfLinks, participantIdentities }: Pick<ConnectionOptions, 'selfLinks' | 'participantIdentities'>) {
  const aliases = snapshot.sheet?.aliases;
  const separateRosterSlots = new Map<string, Map<string, Set<string>>>();
  const originalKeysByBinding = new Map<MessagesMemberBinding, string>();
  if (!aliases?.length) return { bindings: links.bindings, held: [], separateRosterSlots, originalKeysByBinding };
  const modelContacts = sheetModelContacts(snapshot);
  const contacts = sheetContactsBy({ ...snapshot, contacts: modelContacts }, 'sourceKey');
  const names = new Map(aliases.map(alias => [alias.sourceKey, alias.displayName]));
  const threadKey = (scope: string, id: string) => JSON.stringify([scope, id]);
  const threads = new Map(observations?.threads?.map(thread => [threadKey(thread.scope, thread.sourceThreadUiId), thread]));
  const rosters = new Map(observations?.groupThreads?.map(group => [group.threadUiId, group.memberNames]));
  const retained = new Set(observations?.messages.map(message => message.threadUiId));
  const phone = phoneResolver(modelContacts);
  const phoneOwners = exactAddressOwners([...snapshot.contacts, ...aliases], undefined, capturedPhoneKey);
  const inherited = new Map([...snapshot.contacts.map(row => [row.sourceKey, row.sheet?.inheritedPhoneKeys] as const),
    ...aliases.map(row => [row.sourceKey, row.inheritedPhoneKeys] as const)]);
  const originalOwners = (value: string) => {
    const phoneKey = capturedPhoneKey(value);
    return [...phoneOwners.get(`phone:${phoneKey}`) ?? []].filter(key => !inherited.get(key)?.includes(phoneKey));
  };
  const formerlyShared = new Map<string, Set<string>>();
  for (const alias of aliases) for (const key of alias.sharedPhoneKeys ?? []) {
    if (!phoneOwners.get(`phone:${key}`)?.has(alias.sourceKey)) continue;
    const targets = formerlyShared.get(key) ?? new Set<string>();
    targets.add(alias.targetId);
    formerlyShared.set(key, targets);
  }
  const owner = messagesOwner(modelContacts, selfLinks, observations?.threads, phone,
    sheetAliasOwner(modelContacts, sheetModelAliases(snapshot, modelContacts)?.values(), selfLinks?.ownerName));
  const originalContact = (row: Pick<PreviewContact, 'sourceKey' | 'displayName' | 'addresses'>,
    mailboxes?: NonNullable<PreviewContact['sheet']>['inheritedMailboxes']): SavedContact => ({
    sourceKey: row.sourceKey, displayName: row.displayName, sheet: { householdId: null },
    addresses: row.addresses.filter(({ type, value }) => type === 'phone' ? !inherited.get(row.sourceKey)?.includes(capturedPhoneKey(value)) :
      type !== 'email' || !mailboxes?.copied.includes(mailboxKey(value)) && !mailboxes?.possible.includes(mailboxKey(value)))
  });
  const originals = new Map([
    ...snapshot.contacts.map(row => [row.sourceKey, originalContact(row, row.sheet?.inheritedMailboxes)] as const),
    ...aliases.map(row => [row.sourceKey, originalContact(row, row.inheritedMailboxes)] as const)
  ]);
  const originalContacts = [...originals.values()], originalPhone = phoneResolver(originalContacts);
  const originalOwner = messagesOwner(originalContacts, selfLinks, observations?.threads, originalPhone);
  const mergedTargets = new Set(aliases.map(alias => alias.targetId));
  const held = new Set<MessagesMemberBinding>();
  const bindingCounts = new Map<string, number>();
  for (const binding of links.bindings) {
    const key = threadKey(binding.scope, binding.threadUiId);
    bindingCounts.set(key, (bindingCounts.get(key) ?? 0) + 1);
  }
  type SlotReview = { binding: MessagesMemberBinding; target: PreviewContact; displayed: boolean };
  const reviews = new Map<string, SlotReview[]>();
  const projected = links.bindings.map(binding => {
    const originalName = names.has(binding.contactSourceKey) ? names.get(binding.contactSourceKey) :
      contacts.get(binding.contactSourceKey)?.displayName;
    const target = originalName === binding.contactName ? contacts.get(binding.contactSourceKey) : null;
    const current = target?.displayName && target.sourceKey !== binding.contactSourceKey ?
      { ...binding, contactName: target.displayName, contactId: target.id, contactSourceKey: target.sourceKey } : binding;
    if (current !== binding) originalKeysByBinding.set(current, binding.contactSourceKey);
    const key = threadKey(binding.scope, binding.threadUiId), thread = threads.get(key);
    const original = originals.get(binding.contactSourceKey);
    const becameOwner = target?.displayName && mergedTargets.has(target.id) && owner.contact(target) &&
      original && !originalOwner.contact(original);
    const matchedOriginalPhone = (value: string) => [null, original].includes(originalPhone.each(value));
    if (thread?.kind === 'direct' && bindingCounts.get(key) === 1 && binding.member.startsWith('details-name:') && !rosters.has(thread.threadUiId) &&
      (retained.has(thread.threadUiId) || thread.incremental) && target?.displayName) {
      const slot = directParticipantSlot(thread, participantIdentities ?? null);
      if (slot?.identity && !slot.identity.isSelf && slot.identity.evidenceDigest === binding.evidenceDigest &&
        slot.participantIndex === Number(binding.member.slice('details-name:'.length))) {
        if (becameOwner && slot.phones.every(matchedOriginalPhone)) held.add(binding);
        const conflicts = slot.phones.flatMap(value => {
          const contact = phone.each(value);
          return contact && contact !== target ? [{ value, contact }] : [];
        });
        // Suspend only conflicts made exact by combining formerly shared numbers, not unrelated or unproven conflicts.
        if (!owner.contact(target) && conflicts.length && conflicts.every(({ value, contact }) => formerlyShared.get(capturedPhoneKey(value))?.has(contact.id) ||
          originalOwners(value).filter(key => contacts.get(key) === contact && inherited.get(key) !== null).length > 1)) held.add(binding);
      }
    }
    const displayed = binding.memberName !== undefined;
    const participant = displayed ? undefined : thread?.participants?.find(slot => slot.key === binding.member);
    const matchesSlot = displayed ?
      binding.member.startsWith('member-name:') &&
        rosters.get(thread?.threadUiId)?.[Number(binding.member.slice('member-name:'.length))] === binding.memberName :
      participant && participant.isSelf !== null &&
        memberEvidenceDigest(participant.phones) === binding.evidenceDigest;
    if (thread?.kind === 'group' && rosters.has(thread.threadUiId) && matchesSlot && target?.displayName) {
      if (becameOwner && (!participant || !originalOwner.slot(participant) && participant.phones.every(matchedOriginalPhone) &&
        !thread.participants?.some(other => other.key !== participant.key && other.isSelf !== null &&
          !originalOwner.slot(other) && originalPhone(other.phones) === original)) &&
        !links.bindings.some(other => other !== binding && other.scope === binding.scope && other.threadUiId === binding.threadUiId &&
          other.contactSourceKey === binding.contactSourceKey && (other.memberName !== undefined) === displayed)) held.add(binding);
      if (owner.contact(target) || participant && owner.slot(participant)) return { binding, current };
      const conflicts = participant?.phones.map(phone.each)
        .filter((contact): contact is PreviewContact => contact !== null && contact !== target) ?? [];
      if (conflicts.length && conflicts.every(contact => mergedTargets.has(contact.id))) held.add(binding);
      if (!conflicts.length) {
        const entries = reviews.get(key) ?? [];
        entries.push({ binding, target, displayed });
        reviews.set(key, entries);
      }
    }
    return { binding, current };
  });
  for (const [key, entries] of reviews) {
    const thread = threads.get(key), captured = thread.participants ?? [];
    const exact = new Map<string, PreviewContact>(), exactUses = new Map<PreviewContact, number>();
    for (const slot of captured) {
      if ((!thread.incremental && slot.isSelf === null) || owner.slot(slot)) continue;
      const contact = phone(slot.phones);
      if (!contact) continue;
      exact.set(slot.key, contact);
      exactUses.set(contact, (exactUses.get(contact) ?? 0) + 1);
    }
    const sameKind = new Map<string, SlotReview[]>();
    for (const entry of entries) {
      const pair = JSON.stringify([entry.target.id, entry.displayed]);
      const siblings = sameKind.get(pair) ?? [];
      siblings.push(entry);
      sameKind.set(pair, siblings);
    }
    // Keep the original bindings for Undo, but never apply two distinct slots collapsed by a merge.
    const invalid = new Set<PreviewContact>();
    for (const siblings of sameKind.values()) {
      if (siblings.length < 2) continue;
      if (new Set(siblings.map(({ binding }) => binding.contactSourceKey)).size !== siblings.length) invalid.add(siblings[0].target);
      else for (const { binding } of siblings) held.add(binding);
    }
    const linkedSlots = new Map([...exact].filter(([, contact]) => exactUses.get(contact) === 1));
    const displayedReviews = new Map<string, PreviewContact>();
    const capturedReviews = new Map<string, string>();
    for (const { binding, target, displayed } of entries) {
      if (!displayed && !invalid.has(target) && mergedTargets.has(target.id) &&
        [...exact].some(([slot, contact]) => slot !== binding.member && contact === target)) held.add(binding);
      if (held.has(binding)) continue;
      (displayed ? displayedReviews : linkedSlots).set(binding.member, target);
      if (!displayed) capturedReviews.set(binding.member, binding.contactSourceKey);
    }
    // The survivor's unioned phone is not proof of prior ownership.
    const originalKeys = new Map(captured.filter(slot => linkedSlots.has(slot.key)).map(slot => {
      const original = slot.phones.map(phone => {
        const owners = originalOwners(phone);
        return owners.length === 1 ? owners[0] : null;
      });
      return [slot.key, capturedReviews.get(slot.key) ?? (original.every(key => key === original[0]) ? original[0] : null)] as const;
    }));
    const separate = new Map<string, Set<string>>();
    for (const { binding, target, displayed } of entries) {
      if (!displayed || invalid.has(target) || !mergedTargets.has(target.id)) continue;
      for (const [slot, original] of originalKeys) {
        if (linkedSlots.get(slot) !== target || original === binding.contactSourceKey) continue;
        const slots = separate.get(binding.member) ?? new Set<string>();
        slots.add(slot);
        separate.set(binding.member, slots);
      }
    }
    if (separate.size) separateRosterSlots.set(thread.threadUiId, separate);
    const { roster } = reconcileMessagesRoster(rosters.get(thread.threadUiId) ?? [], captured, linkedSlots, displayedReviews,
      { owner, separate, incremental: thread.incremental });
    // A phone-only slot may be absent from the roster; `separate` still records its original ownership.
    const collisions = new Set(roster.filter(({ slots }) => slots.every(slot => slot.startsWith('member-name:')) &&
      slots.some(slot => separate.has(slot))).map(row => row.contact));
    for (const { binding, target } of entries) {
      if (mergedTargets.has(target.id) && collisions.has(target) && !invalid.has(target)) held.add(binding);
    }
  }
  return { bindings: projected.filter(({ binding }) => !held.has(binding)).map(({ current }) => current),
    held: links.bindings.filter(binding => held.has(binding)), separateRosterSlots, originalKeysByBinding };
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

function legacyAddressEvidence(before: ContactSnapshot, current: ReturnType<typeof sheetContactsBy>) {
  const aliases = before.sheet.aliases ?? [];
  const bySource = new Map(aliases.map(alias => [alias.sourceKey, alias.addresses]));
  const priorKeys = new Map(before.contacts.map(contact => [contact.id, contact.sourceKey]));
  const released = new Map<string, typeof aliases>();
  for (const alias of aliases) {
    const root = priorKeys.get(alias.targetId), destination = current.get(alias.sourceKey);
    if (!destination || current.get(root) === destination) continue;
    const rows = released.get(root) ?? [];
    rows.push(alias);
    released.set(root, rows);
  }
  const contacts = before.contacts.flatMap(contact => {
    const split = released.get(contact.sourceKey);
    if (!split) return [contact];
    const moved = new Set(split.flatMap(alias => alias.addresses.map(({ value }) => observedAddress(value))));
    const retained = new Set(current.get(contact.sourceKey)?.addresses.map(({ value }) => observedAddress(value)));
    // The surviving row contains the union. Only credit a released row's spelling to the survivor if it still has it.
    const addresses = contact.addresses.filter(({ value }) => {
      const key = observedAddress(value);
      return !key || !moved.has(key) || retained.has(key);
    });
    bySource.set(contact.sourceKey, addresses);
    return [{ ...contact, addresses }, ...split.map(alias =>
      ({ ...contact, addresses: alias.addresses, sourceKey: current.get(alias.sourceKey).sourceKey }))];
  });
  return { bySource, owners: exactAddressOwners(contacts, mailboxKey), literalOwners: exactAddressOwners(contacts) };
}

export function compareSheetReviews(before: ContactSnapshot, after: ContactSnapshot) {
  requireValue(before.sheet && after.sheet && sameSheet(before, after),
    'The reviewed Sheet must be from the same spreadsheet and tab.', 'stale_sheet_review');
  const prior = sheetContactsBy(before, 'sourceKey'), current = sheetContactsBy(after, 'sourceKey');
  const names = (snapshot: ContactSnapshot) => new Map([...snapshot.contacts, ...(snapshot.sheet?.aliases ?? [])]
    .map(({ sourceKey, displayName }) => [sourceKey, displayName]));
  const priorNames = names(before), currentNames = names(after);
  const aliasKeys = new Set([...(before.sheet.aliases ?? []), ...(after.sheet.aliases ?? [])].map(alias => alias.sourceKey));
  const splitTargets = new Set((before.sheet.aliases ?? []).filter(alias =>
    current.get(alias.sourceKey)?.sourceKey === alias.sourceKey).map(alias => alias.targetId));
  const priorModel = sheetModelContacts(before), currentModel = sheetModelContacts(after);
  const oldOwners = exactAddressOwners(priorModel, mailboxKey), newOwners = exactAddressOwners(currentModel, mailboxKey);
  const oldLiteralOwners = exactAddressOwners(priorModel), newLiteralOwners = exactAddressOwners(currentModel);
  const currentAliasRows = new Map((after.sheet.aliases ?? []).map(alias => [alias.sourceKey, alias.addresses]));
  let legacy: ReturnType<typeof legacyAddressEvidence> | undefined;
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
  const retainsMemberAddress = (sourceKey: string, value: string | null, matchName = true) => {
    const address = observedAddress(value, mailboxKey);
    const previous = prior.get(sourceKey), next = current.get(sourceKey), priorKey = previous?.sourceKey;
    const before = oldOwners.get(address), after = newOwners.get(address);
    if (before?.size === 1 && before.has(priorKey)) return supportsAddress(sourceKey, address);
    if (before?.has(priorKey)) {
      const literal = observedAddress(value), prior = oldLiteralOwners.get(literal);
      if (prior?.size === 1 && prior.has(priorKey) && !supportsAddress(sourceKey, address)) {
        const owners = newLiteralOwners.get(literal);
        if (owners?.size !== 1 || !owners.has(next?.sourceKey)) return false;
      }
      if (after && after.has(next?.sourceKey) && before.size === after.size && [...before].every(key => after.has(key))) return true;
    }
    if (after && (after.size !== 1 || !after.has(next?.sourceKey))) return false;
    // A contact added since the reviewed Sheet had no reviewed evidence to lose; the owner chose it on the current Sheet.
    if (!previous) return Boolean(next);
    // Undo can un-union unrelated addresses without invalidating a stable account's own evidence.
    if (!matchName && next && splitTargets.has(previous?.id)) return true;
    return supportsContact(sourceKey, false, matchName);
  };
  function supportsContact(sourceKey: string, alias = false, matchName = true) {
    const previous = prior.get(sourceKey), next = current.get(sourceKey);
    if (!previous || !next) return false;
    const evidence = alias && before.sheet.aliases?.length ? (legacy ??= legacyAddressEvidence(before, current)) : null;
    const nextRow = alias ? currentAliasRows.get(sourceKey) ?? next.addresses : null;
    let supported = !matchName || priorNames.get(sourceKey) === currentNames.get(sourceKey);
    for (const { type, value } of evidence?.bySource.get(sourceKey) ?? previous.addresses) {
      const key = observedAddress(value, mailboxKey);
      if (!key?.startsWith(`${type}:`)) continue;
      let owners = newOwners.get(key);
      let spelling = key, normalizeEmail = mailboxKey;
      if ((evidence?.owners ?? oldOwners).get(key)?.size !== 1) {
        // An already shared mailbox may still have supported a legacy review at its literal spelling.
        const literal = observedAddress(value);
        if (type !== 'email' || (evidence?.literalOwners ?? oldLiteralOwners).get(literal)?.size !== 1) continue;
        if (!supportsAddress(sourceKey, key)) {
          owners = newLiteralOwners.get(literal);
          spelling = literal;
          normalizeEmail = emailKey;
        }
      }
      requireValue(!alias || !owners?.has(next.sourceKey) || owners.size === 1,
        `A reviewed Sheet alias conflicts with a newly duplicated ${type === 'email' ? 'email address' : 'phone number'}.`,
        'sheet_alias_conflict');
      if (owners?.size !== 1 || !owners.has(next.sourceKey) ||
        nextRow && !nextRow.some(address => address.type === type &&
          observedAddress(address.value, normalizeEmail) === spelling)) supported = false;
    }
    return supported;
  }
  const retainsRejection = (key: string) => aliasKeys.has(key)
    ? currentNames.has(key) && priorNames.get(key) === currentNames.get(key)
    : !prior.has(key) && current.has(key) || supportsContact(key);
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
