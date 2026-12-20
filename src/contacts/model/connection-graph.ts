import { hashJSON, requireValue } from '../core/lib.ts';
import { googlePhotoAddressKey, indexGooglePhotoAddress, matchGooglePhotosByAddress } from '../sources/google-photos.ts';
import { memberEvidenceDigest } from '../links/messages-member-links.ts';
import { directParticipantSlot } from '../links/messages-participant-identities.ts';
import { observedActivityDay } from '../links/messages-observations.ts';
import type { ConnectionModel, ConnectionOptions, GraphChat, GraphNode, MessagesDirectIdentities, MessagesGroupMembers, Photo, Platform,
  Ring, Kind, TextObservations, GroupThreadMetadata, ChartMember } from './connection-types.ts';
import { memberRef, isGroupMeUserId, observedAddress, exactAddressOwners, reviewContactAllowed, automatedAddress, groupInitials, groupChatLabel,
  smsGroupPresentation, participantKey, initials, gmailPeople } from './connection-identity.ts';
import type { SavedContact } from '../core/identity.ts';
import { phoneResolver, capturedPhoneKey, normalized, emailKey, mailboxKey, contactLookup, comparableName, displayNaming } from '../core/identity.ts';
import { localDate } from '../core/period.ts';
import { gmailAddressNames } from '../sources/gmail-metadata.ts';
import { chartTag } from './decision-keys.ts';

// Shared by the offline browser and synthetic tests; never upgrades a calendar day to a timestamp.
function correspondenceHistory(chats: GraphChat[], timeZone: string | null = null) {
  const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone ?? 'UTC',
    year: 'numeric', month: '2-digit', day: '2-digit' });
  const rows = chats.map(chat => {
    const dayOnly = chat.latest !== null && /^\d{4}-\d\d-\d\d$/.test(chat.latest);
    const valid = chat.latest !== null && !Number.isNaN(Date.parse(chat.latest));
    const parts = valid ? Object.fromEntries(dayFormat.formatToParts(new Date(chat.latest)).map(p => [p.type, p.value])) : null;
    const day = !valid ? null : dayOnly ? chat.latest : `${parts.year}-${parts.month}-${parts.day}`;
    const age = day === null || chat.asOf === null || (!dayOnly && timeZone === null) ? null :
      (Date.parse(`${chat.asOf}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86400000;
    const date = !valid ? 'Date unknown' : dayOnly ?
      new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'medium' }).format(new Date(chat.latest)) + ' (inferred day only)' :
      new Intl.DateTimeFormat('en-US', { timeZone: timeZone ?? 'UTC', year: 'numeric', month: 'short', day: 'numeric',
        hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' }).format(new Date(chat.latest));
    const relative = age === null ? 'Age unknown' : age === 0 ? 'same day as snapshot' :
      `${Math.abs(age)} ${Math.abs(age) === 1 ? 'day' : 'days'} ${age > 0 ? 'before' : 'after'} snapshot`;
    const note = chat.kind === 'group' ? 'Group activity, not necessarily correspondence with this person.' +
      (chat.memberDatesUnknown ? ' Membership was observed only at the snapshot, so whether they were in it on any message date is unknown.' : '') :
      chat.kind === 'shared-email' ? 'Email with several recipients, not one-to-one correspondence with this person.' :
      chat.kind === 'unknown' ? 'Chat type unknown; not necessarily correspondence with this person.' :
        chat.kind === 'text' ? 'Observed conversation; participants unlinked, not attributed to a person.' : 'One-to-one correspondence.';
    return { chat, day, dayOnly, date, relative: relative + (chat.asOf ? ` (${chat.asOf})` : ''),
      note: note + (dayOnly ? ' Within-day ordering unknown.' : '') };
  });
  return rows.sort((a, b) => {
    if (a.day === null || b.day === null) return a.day === b.day ? 0 : a.day === null ? 1 : -1;
    // Keep exact instants together so an intervening day-only row cannot break their order.
    return b.day.localeCompare(a.day) || Number(a.dayOnly) - Number(b.dayOnly) ||
      (a.dayOnly ? 0 : Date.parse(b.chat.latest) - Date.parse(a.chat.latest));
  });
}

const PLATFORMS: Record<Platform, string> = { messenger: 'Messenger', instagram: 'Instagram', messages: 'Google Messages', gmail: 'Gmail', whatsapp: 'WhatsApp',
  groupme: 'GroupMe' };
// Rings are calendar-day age of the latest shared-chat activity, relative to that chat's own source snapshot day.
const RINGS: { id: Ring; label: string; base: number; maxAge: number }[] = [
  { id: 'today', label: 'Today', base: 140, maxAge: 0 },
  { id: 'week', label: 'This week', base: 230, maxAge: 6 },
  { id: 'fortnight', label: 'Last two weeks', base: 320, maxAge: 13 },
  { id: 'month', label: 'Last 30 days', base: 410, maxAge: 29 },
  { id: 'older', label: 'Over a month ago', base: 500, maxAge: Infinity },
  { id: 'unknown', label: 'Date unknown', base: 580, maxAge: NaN }
];
type Profile = 'reported' | 'confirmed' | 'address' | 'contact' | 'phone' | 'memberPhone' | 'reviewed' | 'reviewedDirect' | 'joined' | 'sameName' | 'textName' | 'sameAs' | null;

function createConnectionContext(options: ConnectionOptions) {
  const { observations, muse = [], photos = null, timeZone: zone = null, photoLinks = null, selfLinks = null,
    gmail = null, peopleLinks = null, contacts = null, googlePhotos = null, gmailNames = null, memberLinks = null,
    participantIdentities = null, collectLinkEvidence = false } = options;
  // Calendar days need the owner's zone; without one, recency stays unknown rather than defaulting to UTC.
  const timeZone = observations?.period?.timeZone ?? zone;
  const dayOf = (value: string | null | undefined): string | null => {
    if (typeof value !== 'string') return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    if (!timeZone || Number.isNaN(Date.parse(value))) return null;
    return localDate(value, timeZone);
  };
  const nodes = new Map<string, GraphNode & { kinds: Set<GraphChat['kind']>; profile: Profile; reported: Set<string>; mail: Set<string>;
    named: boolean }>();
  const usedLinks = new Set<string>(), usedSelf = new Set<string>();
  const chats: GraphChat[] = [];
  const photoByKey = new Map((photos?.photos ?? []).map(photo => [photo.key, photo]));
  const linked = new Map<string, Photo>();
  // Only reported account IDs that resolve and match a participant in every source identify the owner;
  // name-based hiding can miss differently named slots.
  const selfIdentified = muse.length > 0, selfHidden = 0;
  // Entries are collected first so owner-confirmed people can join them before nodes are numbered.
  const entries: { key: string; label: string; platform: Platform; chat: GraphChat; profile: Profile; photo: Photo | null;
    member: ChartMember | null; name: string | null; contactName?: string; gmailName?: string }[] = [];
  const add = (key: string, label: string, platform: Platform, chat: GraphChat, profile: Profile, photo: Photo | null,
    member: ChartMember | null = null, name: string | null = null, contactName?: string, gmailName?: string) =>
    entries.push({ key, label, platform, chat, profile, photo, member, name, ...(contactName ? { contactName } : {}),
      ...(gmailName ? { gmailName } : {}) });
  const parent = new Map<string, string>();
  const businessKeys = new Map<string, string>();
  const businessAnchors = new Set<string>();
  const find = (key: string) => { while (parent.has(key)) key = parent.get(key); return key; };
  const personOf = new Map<string, string>(), linkedPeople = new Set<string>();
  const sheetAnchors = new Map<string, string>();
  const contactAnchors = new Map<string, SavedContact>();
  const contactPhotos = new Map<string, string>();
  const photoSources = new Map<string, NonNullable<GraphNode['photoSource']>>();
  const contactForNode = new Map<string, SavedContact>();
  const ownerContacts = new Set<SavedContact>();
  const contactCards: string[][] = [], headerNames = new Map<string, string>();
  const sameNameJoined = new Set<string>(), sameAsJoined = new Set<string>(), googleAttached = new Set<string>();
  const aliases = new Map((selfLinks?.sameAs ?? []).map(row => [row.name, row]));
  const hiddenNames = new Set(selfLinks?.hiddenNames ?? []);
  const gmailHidden: number | null = null;
  const contactFor = contactLookup(contacts ?? []);
  const linkEvidence: ConnectionModel['linkEvidence'] = collectLinkEvidence ? new Map() : undefined;
  return { observations, muse, photos, photoLinks, selfLinks, gmail, peopleLinks, contacts, googlePhotos, gmailNames,
    timeZone, dayOf, nodes, usedLinks, usedSelf, chats, photoByKey, linked, selfIdentified, selfHidden, entries, add,
    parent, find, personOf, linkedPeople, sheetAnchors, contactAnchors, contactPhotos, photoSources, contactForNode, ownerContacts,
    businessKeys, businessAnchors, contactCards, headerNames, sameNameJoined, sameAsJoined, aliases, hiddenNames,
    googleAttached, gmailHidden, sameAsUnjoined: 0, contactFor, phoneContact: phoneResolver(contacts ?? [], contactFor),
    textContactKeys: new Map<SavedContact, string>(), memberLinks, usedMemberLinks: new Set<number>(), participantIdentities,
    directIdentities: { identities: participantIdentities?.entries.length ?? 0, linkedByReview: 0 } as MessagesDirectIdentities,
    textProjection: { dated: 0, boundByPhone: 0, boundByName: 0, unmatched: 0, missingParticipants: 0 },
    textThreadChats: new Map<string, string>(), gmailDirect: { owner: new Set<string>(), chats: new Map<string, string>() },
    linkEvidence, addressNames: new Map<string, string>(),
    activityDatesByChat: new Map<string, Set<string>>(), exactContactKeysByChat: new Map<string, string>(),
    latestSnapshotDays: new Map<string, string>(), nativeUtcDaysByChat: new Map<string, Set<string>>(),
    namedGroupChats: new Set<string>(),
    groupMembers: { groups: 0, linkedByPhone: 0, linkedByReview: 0, unlinked: 0, uncounted: 0, ambiguous: 0,
      reviewedBindings: memberLinks?.bindings.length ?? 0 } as MessagesGroupMembers };
}
type ConnectionContext = ReturnType<typeof createConnectionContext>;

function collectMuseEntries(context: ConnectionContext) {
  const { muse, dayOf, chats, selfLinks, photoLinks, photoByKey, contactFor, add, usedLinks, usedSelf } = context;
  let { selfIdentified, selfHidden } = context;
  for (const source of muse) {
    const platform: Platform = source.source;
    const self = new Set((source.selfIds ?? []).map(id => participantKey(platform, id)).filter(Boolean));
    const sourceDay = dayOf(source.retrievedAt);
    let capture = source.inputDigest;
    let selfMatched = false;
    source.records.forEach((row, index) => {
      const kind = row.chatType === 'group' ? 'group' : row.chatType === 'unknown' ? 'unknown' : 'one-to-one';
      const chat: GraphChat = { id: `c${chats.length + 1}`, platform, kind, latest: row.reportedLatestSentAt, asOf: sourceDay, members: [],
        ...(kind === 'group' && row.groupPhoto && { groupPhoto: row.groupPhoto.file }),
        ...(kind === 'group' && row.participants.length === 0 ? { membersKnown: false as const } : {}),
        label: kind === 'group' ? groupChatLabel(row.groupName, []) :
          `${PLATFORMS[platform]} ${kind === 'unknown' ? 'chat' : 'one-to-one chat'} ${index + 1}` };
      chats.push(chat);
      if (chat.groupPhoto && row.groupPhoto) context.linked.set(chat.groupPhoto, row.groupPhoto);
      if (row.directEvents?.length) {
        const days = new Set<string>();
        for (const [at] of row.directEvents) {
          const instant = new Date(at).toISOString();
          const day = context.timeZone ? dayOf(instant) : instant.slice(0, 10);
          if (day) days.add(day);
        }
        (context.timeZone ? context.activityDatesByChat : context.nativeUtcDaysByChat).set(chat.id, days);
      }
      const latestSnapshotDay = row.latestSnapshotAt && dayOf(row.latestSnapshotAt);
      if (latestSnapshotDay) context.latestSnapshotDays.set(chat.id, latestSnapshotDay);
      const memberNames: (string | null)[] = [];
      row.participants.forEach((participant, position) => {
        const reported = participantKey(platform, participant.id);
        if (reported && self.has(reported)) { selfMatched = true; return; }
        const at = `${platform}|${row.reportedChatId}|${position}`;
        if (selfLinks?.ownerName && comparableName(participant.name) === selfLinks.ownerName) {
          requireValue(reported !== null || !photoLinks?.has(at), 'The owner name rule conflicts with a confirmed photo link.');
          selfHidden++;
          return;
        }
        if (reported === null && selfLinks?.has(at)) {
          requireValue(selfLinks.get(at) === participant.name && !photoLinks?.has(at),
            'A confirmed self link no longer matches its chat participant, or conflicts with a photo link.');
          usedSelf.add(at); selfHidden++;
          return;
        }
        if (kind === 'group') memberNames.push(participant.name);
        const link = reported === null ? photoLinks?.get(at) : undefined;
        if (link) {
          requireValue(link.name === participant.name, 'A confirmed photo link no longer matches its chat participant.');
          usedLinks.add(at);
        }
        const key = reported ?? link?.key ?? null;
        const photo = platform === 'messenger' && key ? photoByKey.get(key) ?? null : null;
        const phone = participant.name === null ? null : normalized('phone', participant.name);
        const email = participant.name === null ? null : emailKey(participant.name);
        const contact = platform === 'groupme' ? null : phone ? contactFor('phone', phone) : email ? contactFor('email', email) : null;
        const member: ChartMember | null = platform === 'groupme' ?
          (isGroupMeUserId(participant.id) ? { source: platform, userId: participant.id } : null) :
          { source: platform, reportedChatId: row.reportedChatId ?? null,
            ...(row.reportedChatId == null ? { snapshotChatIndex: index } : {}),
            participantIndex: position, participantName: participant.name };
        const entryKey = key ? `${platform}|${key}` : `${platform}|${chat.id}|${position}`;
        if (!key) {
          capture ??= hashJSON([platform, source.retrievedAt, source.records]);
          context.businessKeys.set(entryKey, JSON.stringify([platform, capture, index, position, participant.name]));
        }
        add(entryKey,
          contact?.displayName ?? participant.name ?? 'Participant (ID only)', platform, chat,
          reported ? 'reported' : link ? 'confirmed' : contact?.displayName ? 'contact' : null, photo,
          member, participant.name, contact?.displayName ?? undefined);
      });
      if (kind === 'group') {
        chat.label = groupChatLabel(row.groupName, memberNames);
        chat.initials = groupInitials(row.groupName, memberNames);
        if (row.groupName?.trim()) context.namedGroupChats.add(chat.id);
      }
    });
    if (!selfMatched && !source.selfOmitted) selfIdentified = false;
  }
  requireValue(photoLinks === null || usedLinks.size === photoLinks.size, 'A confirmed photo link has no matching chat participant.');
  requireValue(selfLinks === null || usedSelf.size === selfLinks.size, 'A confirmed self link has no matching chat participant.');
  Object.assign(context, { selfIdentified, selfHidden });
}

type TextThread = NonNullable<TextObservations['threads']>[number];

function capturedDirectParticipant(thread: TextThread | undefined) {
  if (!thread?.incremental || thread.kind !== 'direct' || thread.participantsConflicted) return null;
  const others = thread.participants?.filter(row => row.isSelf !== true);
  return others?.length === 1 && others[0].isSelf !== null ? others[0] : null;
}
// A one-to-one SMS conversation names a person only through its one captured non-owner participant.
function directTextContact(thread: TextThread | undefined, phoneContact: ReturnType<typeof phoneResolver>) {
  if (thread?.kind !== 'direct' || !thread.participants || thread.participants.some(row => row.isSelf === null)) return null;
  const participants = thread.participants.filter(row => row.isSelf === undefined || row.isSelf === false);
  if (participants.length !== 1) return null;
  const contact = phoneContact(participants[0].phones);
  return contact ? { contact, phone: participants[0].phones[0] } : null;
}

// A direct conversation links through an owner-reviewed `details-name:<index>` binding only when it is genuinely direct (one
// non-owner participant slot across captured numbers and correlated Details names), the binding's pinned sidecar evidence is
// unchanged, the contact is the same named non-owner Sheet contact, and no exact number names someone else. Exact numbers stay
// first: a matching number keeps its automatic link. Any other binding for the conversation fails closed.
function reviewedDirectContact(context: ConnectionContext, thread: TextThread | undefined,
  exact: ReturnType<typeof directTextContact>, phoneContact: ReturnType<typeof phoneResolver>) {
  const { memberLinks, usedMemberLinks, contacts, selfLinks, participantIdentities } = context;
  const stale = 'messages_member_link_stale', ambiguous = 'messages_member_link_ambiguous';
  const bindings = (memberLinks?.bindings ?? []).map((binding, index) => ({ binding, index })).filter(({ binding }) =>
    thread?.scope !== undefined && binding.scope === thread.scope && binding.threadUiId === thread.sourceThreadUiId);
  if (!bindings.length) return null;
  bindings.forEach(({ index }) => usedMemberLinks.add(index));
  const { binding } = bindings[0];
  requireValue(bindings.length === 1 && binding.member.startsWith('details-name:'),
    'Only one reviewed Details-name binding can link a direct Messages conversation.', ambiguous);
  const participantIndex = Number(binding.member.slice('details-name:'.length));
  const entry = participantIdentities?.entries.find(row => row.scope === thread?.scope && row.threadUiId === thread?.sourceThreadUiId &&
    row.participantIndex === participantIndex);
  requireValue(entry !== undefined && entry.evidenceDigest === binding.evidenceDigest,
    'A reviewed Messages direct binding no longer matches its correlated Details-name evidence.', stale);
  requireValue(!entry.isSelf, 'A reviewed Messages direct binding names the owner.', 'messages_member_link_self');
  const slot = directParticipantSlot(thread, participantIdentities);
  requireValue(slot !== null && slot.participantIndex === participantIndex,
    'A reviewed Messages direct binding names a conversation that is not one direct participant.', ambiguous);
  const contact = contacts?.find(row => row.sheet && row.sourceKey === binding.contactSourceKey);
  requireValue(contact !== undefined && contact.displayName === binding.contactName,
    'A reviewed Messages direct binding no longer matches its selected Sheet contact.', stale);
  requireValue(selfLinks?.ownerName === undefined || comparableName(contact.displayName) !== selfLinks.ownerName,
    'A reviewed Messages direct binding names the owner.', 'messages_member_link_self');
  // Each captured number is checked on its own: an aggregate null can hide numbers that name different contacts.
  requireValue(slot.phones.every(phone => [null, contact].includes(phoneContact.each(phone))),
    'A reviewed Messages direct binding conflicts with exact saved-contact number evidence.', ambiguous);
  return exact ? null : { contact, phone: slot.phones[0] ?? null };
}

// Observed current members of one Messages group that resolve to saved contacts. A captured participant links automatically
// only when its numbers resolve exactly to one named saved contact that no other participant of the group also resolves to;
// otherwise it stays unlinked. An owner-reviewed binding links one snapshot-scoped slot (see messages-member-links.ts) to a
// selected Sheet contact and fails when stale (slot, pinned evidence or contact changed) or ambiguous (conflicting exact
// numbers, or one contact on two slots of one kind). Displayed names are never matched to contacts here.
function groupMembers(context: ConnectionContext, thread: TextThread | undefined, group: GroupThreadMetadata,
  phoneContact: ReturnType<typeof phoneResolver>) {
  const { contacts, memberLinks, usedMemberLinks, selfLinks } = context;
  const stale = 'messages_member_link_stale', ambiguous = 'messages_member_link_ambiguous';
  const owner = (contact: SavedContact) => selfLinks?.ownerName !== undefined && comparableName(contact.displayName) === selfLinks.ownerName;
  const participants = thread?.kind === 'group' ? thread.participants ?? null : null;
  const exact = new Map<string, SavedContact>();
  let owners = 0;
  for (const participant of participants ?? []) {
    if (participant.isSelf === true || participant.isSelf === null) continue;
    const contact = phoneContact(participant.phones);
    if (contact && owner(contact)) owners++;
    else if (contact) exact.set(participant.key, contact);
  }
  const reviewed = new Map<string, SavedContact>();
  memberLinks?.bindings.forEach((binding, index) => {
    if (thread?.scope === undefined || binding.scope !== thread.scope || binding.threadUiId !== thread.sourceThreadUiId) return;
    usedMemberLinks.add(index);
    requireValue(!binding.member.startsWith('details-name:'),
      'A reviewed Details-name binding names a group conversation; only a direct conversation with one participant can link.', ambiguous);
    const contact = contacts?.find(row => row.sheet && row.sourceKey === binding.contactSourceKey);
    requireValue(contact !== undefined && contact.displayName === binding.contactName && !owner(contact),
      'A reviewed Messages member binding no longer matches its selected Sheet contact.', stale);
    if (binding.memberName !== undefined) {
      requireValue(group.memberNames?.[Number(binding.member.slice('member-name:'.length))] === binding.memberName,
        'A reviewed Messages member binding no longer matches its displayed group member name.', stale);
    } else {
      const participant = participants?.find(row => row.key === binding.member);
      requireValue(participant !== undefined && memberEvidenceDigest(participant.phones) === binding.evidenceDigest,
        'A reviewed Messages member binding no longer matches its captured group participant.', stale);
      requireValue(participant.phones.every(phone => [null, contact].includes(phoneContact.each(phone))),
        'A reviewed Messages member binding conflicts with exact saved-contact number evidence.', ambiguous);
    }
    reviewed.set(binding.member, contact);
  });
  const exactUses = new Map<SavedContact, number>();
  for (const contact of exact.values()) exactUses.set(contact, (exactUses.get(contact) ?? 0) + 1);
  const linked = new Map<SavedContact, { contact: SavedContact; via: 'phone' | 'reviewed'; phone: string | null }>();
  let unresolved = 0;
  for (const participant of participants ?? []) {
    if (participant.isSelf === true || participant.isSelf === null) continue;
    const review = reviewed.get(participant.key), found = exact.get(participant.key);
    if (review) {
      requireValue(![...exact].some(([key, contact]) => key !== participant.key && contact === review) && !linked.has(review),
        'A reviewed Messages member binding would link one contact to two group participants.', ambiguous);
      linked.set(review, { contact: review, via: 'reviewed', phone: participant.phones[0] ?? null });
    } else if (found && exactUses.get(found) === 1) {
      linked.set(found, { contact: found, via: 'phone', phone: participant.phones[0] ?? null });
    } else if (found) unresolved++;
  }
  const named = [...reviewed].filter(([key]) => key.startsWith('member-name:')).map(([, contact]) => contact);
  requireValue(new Set(named).size === named.length,
    'A reviewed Messages member binding would link one contact to two displayed group members.', ambiguous);
  for (const contact of named) if (!linked.has(contact)) linked.set(contact, { contact, via: 'reviewed', phone: null });
  const slots = participants && participants.every(row => row.isSelf !== null) ?
    participants.filter(row => row.isSelf === undefined || row.isSelf === false).length - owners : null;
  return { linked: [...linked.values()], reviewedSlots: new Set(reviewed.keys()), slots,
    unlinked: slots === null ? null : Math.max(0, slots - linked.size), ambiguous: unresolved };
}

function collectTextEntries(context: ConnectionContext) {
  const { observations, chats, dayOf, contacts, contactFor, add, textContactKeys, phoneContact,
    groupMembers: stats, textProjection, selfLinks } = context;
  const declared = new Map((observations?.threads ?? []).map(thread => [thread.threadUiId, thread]));
  const capturedTextPhone = phoneResolver(contacts ?? [], contactFor, true);
  const latest = new Map<string, string>(), directNames = new Map<string, number>();
  const ownerName = selfLinks?.ownerName, ownerEmails = new Set((selfLinks?.ownerAddresses ?? []).map(emailKey));
  const ownerPhones = new Set([...declared.values()].flatMap(thread => (thread.participants ?? [])
    .filter(row => row.isSelf === true).flatMap(row => row.phones))
    .map(phone => capturedPhoneKey(phone) ?? phone.replace(/\D/g, '')));
  const isOwner = (contact: SavedContact) => comparableName(contact.displayName) === ownerName ||
    contact.addresses.some(row => row.type === 'email' ? ownerEmails.has(emailKey(row.value)) :
      row.type === 'phone' && ownerPhones.has(capturedPhoneKey(row.value) ?? row.value.replace(/\D/g, '')));
  const directName = (thread: TextThread | undefined) => {
    if (!thread?.incremental || thread.kind !== 'direct' || thread.participantsConflicted ||
      thread.participants?.length && !capturedDirectParticipant(thread)) return null;
    const participantName = capturedDirectParticipant(thread)?.displayName;
    if (thread.conversationName === null || participantName === null ||
      thread.conversationName && participantName && comparableName(thread.conversationName) !== comparableName(participantName)) return null;
    const label = thread.conversationName ?? participantName;
    return label && !/^[\d\s()+.-]+$/.test(label) && !emailKey(label) ? label : null;
  };
  for (const thread of declared.values()) {
    const name = comparableName(directName(thread));
    if (name) directNames.set(name, (directNames.get(name) ?? 0) + 1);
  }
  for (const message of observations?.messages ?? []) {
    const day = observedActivityDay(message);
    if (day && day > (latest.get(message.threadUiId) ?? '')) latest.set(message.threadUiId, day);
  }
  [...new Set([...(observations?.messages.map(m => m.threadUiId) ?? []),
    ...(observations?.groupThreads?.map(row => row.threadUiId) ?? []),
    ...[...declared.values()].filter(row => row.incremental).map(row => row.threadUiId)])].forEach((thread, index) => {
    const evidence = declared.get(thread);
    const group = observations.groupThreads?.find(row => row.threadUiId === thread);
    const resolvePhone = evidence?.incremental ? capturedTextPhone : phoneContact;
    const members = group ? groupMembers(context, evidence, group, resolvePhone) : null;
    const shown = group ? (evidence?.incremental && group.groupName?.trim() ?
      { label: group.groupName.trim(), initials: groupInitials(group.groupName, []) } :
      smsGroupPresentation(group, contacts ?? [], contactFor,
        { linked: members.linked.map(member => member.contact.displayName.trim()), slots: members.slots, ownerName })) : null;
    const participant = capturedDirectParticipant(evidence);
    const capturedContact = participant ? capturedTextPhone(participant.phones) : null;
    const exact = group ? null : capturedContact && participant && !isOwner(capturedContact)
      ? { contact: capturedContact, phone: capturedPhoneKey(participant.phones[0]) ?? participant.phones[0] }
      : evidence?.incremental ? null : directTextContact(evidence, phoneContact);
    const reviewed = group ? null : reviewedDirectContact(context, evidence, exact, resolvePhone);
    const name = directName(evidence), keyName = comparableName(name);
    const namedContacts = !exact && !reviewed && selfLinks?.sameNamePeople && keyName && keyName !== ownerName &&
      !selfLinks.separateNames?.includes(keyName) && !context.hiddenNames.has(keyName) && directNames.get(keyName) === 1
      ? contacts?.filter(contact => contact.sheet && comparableName(contact.displayName) === keyName) ?? [] : [];
    const named = namedContacts.length === 1 && !isOwner(namedContacts[0]) &&
      !participant?.phones.some(phone => {
        const key = capturedPhoneKey(phone);
        const saved = namedContacts[0].addresses.filter(address => address.type === 'phone');
        return !key || saved.length > 0 && !saved.some(address => normalized('phone', address.value) === key) ||
          contacts?.some(contact => contact !== namedContacts[0] && contact.addresses.some(address =>
            address.type === 'phone' && (capturedPhoneKey(address.value) === key ||
              !normalized('phone', phone) && !address.value.trim().startsWith('+') &&
              address.value.replace(/\D/g, '') === key.slice(2))));
      }) ? namedContacts[0] : null;
    const linked = exact ?? reviewed ?? (named ? { contact: named, phone: null } : null);
    const unlinked = !linked && !(capturedContact && isOwner(capturedContact)) && keyName !== ownerName &&
      !participant?.phones.some(phone => ownerPhones.has(capturedPhoneKey(phone) ?? phone.replace(/\D/g, ''))) &&
      (name || participant?.phones.length);
    const end = evidence?.observedThrough ?? observations.period?.end;
    const latestDay = latest.get(thread) ?? null;
    const chat: GraphChat = { id: `c${chats.length + 1}`, platform: 'messages', kind: group ? 'group' : linked || unlinked ? 'one-to-one' : 'text',
      members: [], label: shown?.label ?? (group ? 'Unresolved group conversation' :
        linked?.contact.displayName ?? name ?? `Text conversation ${index + 1}`),
      ...(group && !members.linked.length ? { membersKnown: false as const } : {}),
      ...(group ? { memberDatesUnknown: true as const } : {}),
      ...(members?.linked.length ? { unlinkedMembers: members.unlinked } : {}), ...(shown ? { initials: shown.initials } : {}),
      ...(group && !shown ? { unresolved: true as const } : {}), latest: latestDay,
      ...(unlinked ? { unattributed: true as const } : {}),
      asOf: end ? dayOf(evidence?.incremental ? end : new Date(Date.parse(end) - 1).toISOString()) : null };
    chats.push(chat);
    if (latestDay) textProjection.dated++;
    if (!group && (evidence?.kind === 'direct' || chat.kind === 'text')) {
      if (exact) textProjection.boundByPhone++;
      else if (named) textProjection.boundByName++;
      else if (!reviewed) textProjection.unmatched++;
    }
    if (group ? !evidence?.participants?.length && !group.memberNames?.length : !evidence?.participants?.length)
      textProjection.missingParticipants++;
    if (group?.groupName?.trim()) context.namedGroupChats.add(chat.id);
    context.textThreadChats.set(thread, chat.id);
    const people = linked ? [{ contact: linked.contact, via: exact ? 'direct' as const : reviewed ? 'reviewedDirect' as const : 'textName' as const, phone: linked.phone }] :
      members?.linked ?? [];
    if (reviewed) context.directIdentities.linkedByReview++;
    for (const person of people) {
      // One saved contact is one Messages person, whether linked by a one-to-one text or as an observed group member.
      const name = person.contact.displayName.trim();
      const key = textContactKeys.get(person.contact) ?? `messages|contact|${textContactKeys.size + 1}`;
      textContactKeys.set(person.contact, key);
      context.businessKeys.set(key, JSON.stringify(['messages', person.contact.sourceKey]));
      if (person.contact.business) context.businessAnchors.add(key);
      add(key, name, 'messages', chat, person.via === 'direct' ? 'phone' : person.via === 'reviewedDirect' ? 'reviewedDirect' :
        person.via === 'textName' ? 'textName' :
        person.via === 'phone' ? 'memberPhone' : 'reviewed',
        null, null, person.phone, name);
      if (person.contact.sheet) context.sheetAnchors.set(key, person.contact.sourceKey);
    }
    if (unlinked) add(`messages|${chat.id}|direct`, chat.label, 'messages', chat, null, null);
    if (group && evidence?.incremental) {
      const linkedNames = new Set(people.map(person => comparableName(person.contact.displayName)));
      const observedNames = (group.memberNames ?? []).filter((label, slot) => {
        const key = comparableName(label);
        return !members.reviewedSlots.has(`member-name:${slot}`) && key !== ownerName &&
          !linkedNames.has(key) && !/^[\d\s()+.-]+$/.test(label) && !emailKey(label);
      });
      if (observedNames.length) chat.observedMemberNames = observedNames;
    }
    if (members) {
      stats.groups++;
      stats.linkedByPhone += members.linked.filter(member => member.via === 'phone').length;
      stats.linkedByReview += members.linked.filter(member => member.via === 'reviewed').length;
      stats.ambiguous += members.ambiguous;
      if (members.unlinked === null) stats.uncounted++; else stats.unlinked += members.unlinked;
    }
  });
  requireValue(!context.memberLinks || context.usedMemberLinks.size === context.memberLinks.bindings.length,
    'A reviewed Messages member binding has no retained group conversation or direct participant in the supplied snapshots.', 'messages_member_link_stale');
}

function collectGmailEntries(context: ConnectionContext) {
  const { gmail, contacts, contactFor, selfLinks, gmailNames, dayOf, headerNames, chats, add, contactCards } = context;
  let { gmailHidden } = context;
  if (gmail) {
    // A saved contact names an address only when every contact listing that mailbox has the same name; addresses saved under
    // the owner's own name are the owner's.
    const named = new Map<string, Map<string, string>>();
    const providerContacts = contacts?.some(contact => contact.idKind === 'provider');
    const contactAddressKey = providerContacts ? emailKey : mailboxKey;
    for (const contact of contacts ?? []) {
      const label = contact.displayName?.trim(), name = comparableName(label);
      if (!name) continue;
      for (const address of contact.addresses) {
        const key = address.type === 'email' ? contactAddressKey(address.value) : null;
        // A saved name that is the address or its bare local part (as exports fill it in) does not name it.
        if (key && !label.includes('@') && label !== address.value.trim().split('@')[0])
          named.set(key, (named.get(key) ?? new Map()).set(name, label));
      }
    }
    const contactOf = (address: string) => {
      if (providerContacts) {
        const exact = contactFor('email', address);
        const label = exact?.displayName?.trim();
        return comparableName(label) && !label.includes('@') && label !== address.split('@')[0] ?
          [comparableName(exact.displayName), exact.displayName] : null;
      }
      const names = named.get(mailboxKey(address) ?? '');
      return names?.size === 1 ? [...names][0] : null;
    };
    const ownContact = [...new Set(gmail.observations.flatMap(row => [row.from, ...row.to, ...row.cc])
      .filter((address): address is string => address !== null))]
      .filter(address => selfLinks?.ownerName !== undefined && contactOf(address)?.[0] === selfLinks.ownerName);
    const people = gmailPeople(gmail, [...selfLinks?.ownerAddresses ?? [], ...ownContact]);
    // Addresses no saved contact names take their Google name: Contacts, the latest header display name, then Other contacts.
    const googleNames = gmailAddressNames(gmail, gmailNames);
    context.addressNames = new Map([...googleNames].map(([address, found]) => [address, found.name]));
    for (const address of people.correspondents) {
      // Conflicting Contacts names are still Contacts evidence, not permission to choose a Gmail name.
      if (named.has(contactAddressKey(address))) continue;
      const found = googleNames.get(emailKey(address));
      if (found) headerNames.set(address, found.name);
    }
    const asOf = gmail.coverage.end === null ? null : dayOf(new Date(Date.parse(gmail.coverage.end) - 1).toISOString());
    gmailHidden = people.hiddenAddresses;
    context.gmailDirect.owner = people.owner;
    people.threads.forEach((thread, index) => {
      const kind = thread.direct ? 'one-to-one' : 'shared-email';
      const chat: GraphChat = { id: `c${chats.length + 1}`, platform: 'gmail', kind, latest: thread.latest, asOf, members: [],
        label: kind === 'shared-email' ? groupChatLabel(null, thread.people.map(address => contactOf(address)?.[1] ?? headerNames.get(address) ?? address)) :
          `Email ${index + 1}` };
      chats.push(chat);
      context.activityDatesByChat.set(chat.id, thread.dates);
      if (thread.direct) context.gmailDirect.chats.set(thread.people[0], chat.id);
      for (const address of thread.people) {
        const contact = contactOf(address)?.[1], google = contact ? undefined : headerNames.get(address);
        add(`gmail|${address}`, contact ?? google ?? address, 'gmail', chat, contact ? 'contact' : 'address', null,
          { source: 'gmail', address }, address, contact, google);
      }
    });
    // Named addresses listed on one saved contact are that one person, so one email to several of them is not namesakes.
    const shown = [...new Set(people.threads.flatMap(thread => thread.people))].filter(address => contactOf(address));
    const indexShown = (keyOf: typeof emailKey) => {
      const index = new Map<string, number[]>();
      shown.forEach((address, order) => {
        const key = keyOf(address);
        if (key !== null) {
          const orders = index.get(key) ?? [];
          orders.push(order);
          index.set(key, orders);
        }
      });
      return index;
    };
    const shownByEmail = providerContacts ? indexShown(emailKey) : null;
    const shownByMailbox = indexShown(mailboxKey);
    for (const contact of contacts ?? []) {
      const provider = contact.idKind === 'provider';
      const contactKey = provider ? emailKey : mailboxKey;
      const shownIndex = provider ? shownByEmail : shownByMailbox;
      const keys = new Set(contact.addresses.filter(a => a.type === 'email').map(a => contactKey(a.value)).filter(Boolean));
      const card = [...keys].flatMap(key => shownIndex.get(key) ?? []).sort((a, b) => a - b)
        .map(order => `gmail|${shown[order]}`);
      // A text conversation linked to this exact saved contact is the same person as its listed addresses.
      if (card.length && context.textContactKeys.has(contact)) card.push(context.textContactKeys.get(contact));
      if (card.length > 1) contactCards.push(card);
    }
  }
  context.gmailHidden = gmailHidden;
}

type ConflictingPerson = (person: NonNullable<ConnectionOptions['peopleLinks']>['people'][number]) => void;

function joinConfirmedPeople(context: ConnectionContext, onConflictingPerson?: ConflictingPerson) {
  const { entries, peopleLinks, contacts, parent, find, personOf, contactCards } = context;
  // Join confirmed identities without using display photos as identity evidence. Preserve legacy Facebook pairing conflicts.
  const byRef = new Map(entries.flatMap(e => e.member ? [[memberRef(e.member), e] as const] : []));
  const addressOwners = peopleLinks?.reviewEvidenceDigest !== undefined || onConflictingPerson ?
    exactAddressOwners(contacts ?? []) : null;
  const ownerMail = new Set([...(context.selfLinks?.ownerAddresses ?? []), ...context.gmailDirect.owner].map(emailKey));
  const ownerPhones = new Set((context.observations?.threads ?? []).flatMap(thread => (thread.participants ?? [])
    .filter(participant => participant.isSelf === true).flatMap(participant => participant.phones.map(phone =>
      normalized('phone', phone) ?? phone.replace(/\D/g, '')))).filter(Boolean));
  for (const person of peopleLinks?.people ?? []) {
    const anchor = person.members.find(member => member.source === 'google-contacts');
    const reviewed = peopleLinks?.reviewEvidenceDigest !== undefined && person.carriedLegacy !== true;
    const roots = [...new Set(person.members.flatMap(member => {
      if (member.source === 'google-contacts') {
        const contact = contacts?.find(contact => contact.sourceKey === member.sourceKey);
        requireValue(contact && contact.displayName === person.displayName,
          'A confirmed contact link no longer matches the selected contact snapshot.');
        const textKey = context.textContactKeys.get(contact);
        return entries.filter(entry => {
          if (entry.key === textKey || context.sheetAnchors.get(entry.key) === member.sourceKey) return true;
          return exactContactForEntry(context, entry)?.sourceKey === member.sourceKey;
        }).map(entry => find(entry.key));
      }
      const entry = byRef.get(memberRef(member));
      if (member.source === 'groupme') {
        requireValue(entry, 'A confirmed GroupMe user ID no longer matches a GroupMe participant, or is your own ID.');
        return [find(entry.key)];
      }
      requireValue(entry && (member.source === 'gmail' || entry.name === member.participantName),
        'A confirmed person no longer matches its entries, or includes one of your own entries.');
      return [find(entry.key)];
    }))];
    requireValue(roots.length > 0, 'Confirmed people need a visible source entry.');
    // GroupMe members bind by user ID alone, so two of them must never merge participants of one chat even without an anchor.
    if (person.members.some(member => member.source === 'google-contacts' || member.source === 'groupme')) {
      const rootsInChat = new Map<string, Set<string>>();
      const profiles = new Map<Platform, Set<string>>();
      const photos = new Set<string>();
      let conflictingAddress = false;
      if (reviewed && anchor) {
        const target = contacts?.find(contact => contact.sourceKey === anchor.sourceKey);
        requireValue(target && reviewContactAllowed(target, context.selfLinks?.ownerName, context.hiddenNames, ownerMail, ownerPhones),
          'A dashboard link needs a visible, non-owner Sheet contact.');
      }
      for (const entry of entries) {
        const root = find(entry.key);
        if (!roots.includes(root)) continue;
        if (entry.photo) photos.add(entry.photo.file);
        if (anchor && entry.member) {
          if ((reviewed || onConflictingPerson) && entry.platform !== 'groupme') {
            const owners = addressOwners.get(observedAddress(entry.name));
            if (owners && !owners.has(anchor.sourceKey) && (reviewed || owners.size === 1)) conflictingAddress = true;
          }
          if (reviewed && entry.profile === 'reported') {
            const keys = profiles.get(entry.platform) ?? new Set<string>();
            keys.add(entry.key);
            profiles.set(entry.platform, keys);
          }
        }
        if (entry.platform !== 'messenger' && entry.platform !== 'instagram' && entry.platform !== 'groupme') continue;
        const participants = rootsInChat.get(entry.chat.id) ?? new Set<string>();
        participants.add(root);
        rootsInChat.set(entry.chat.id, participants);
      }
      const distinctSlots = [...rootsInChat.values()].every(participants => participants.size <= 1);
      const distinctProfiles = [...profiles.values()].every(keys => keys.size <= 1);
      if (anchor && onConflictingPerson && (conflictingAddress || !distinctSlots || !distinctProfiles || photos.size > 1)) {
        onConflictingPerson(person);
        continue;
      }
      requireValue(!conflictingAddress, 'Exact email or phone points to a different contact.');
      requireValue(distinctSlots,
        'A confirmed contact anchor would join different participants in one chat.');
      requireValue(distinctProfiles,
        'A dashboard link would join different saved profile IDs on one platform.');
      requireValue(photos.size <= 1, 'A confirmed person joins entries with different photos.');
    }
    requireValue(roots.every(root => !personOf.has(root)), 'Two confirmed people share an entry.');
    const sheetKeys = new Set(person.members.flatMap(member => member.source === 'google-contacts' &&
      contacts?.some(contact => contact.sheet && contact.sourceKey === member.sourceKey) ? [member.sourceKey] : []));
    requireValue(sheetKeys.size <= 1, 'Confirmed links would collapse distinct Sheet Contact IDs.');
    roots.slice(1).forEach(root => parent.set(root, roots[0]));
    personOf.set(roots[0], person.displayName);
    if (sheetKeys.size) context.sheetAnchors.set(roots[0], [...sheetKeys][0]);
    const contact = anchor && contacts?.find(contact => contact.sourceKey === anchor.sourceKey);
    if (contact) {
      context.contactAnchors.set(roots[0], contact);
      if (contact.business) context.businessAnchors.add(roots[0]);
    }
  }
  for (const card of contactCards) {
    const roots = [...new Set(card.map(find))], named = roots.filter(root => personOf.has(root)).map(root => personOf.get(root));
    if (roots.length < 2 || named.length > 1) continue;
    roots.slice(1).forEach(root => { parent.set(root, roots[0]); personOf.delete(root); });
    if (named.length) personOf.set(roots[0], named[0]);
  }
}

function joinNameRules(context: ConnectionContext) {
  const { entries, selfLinks, parent, find, personOf, linkedPeople, aliases, sameNameJoined, sameAsJoined } = context;
  let { sameAsUnjoined } = context;
  // Only people links are owner-confirmed people; rule joins below must not mark their nodes as confirmed.
  personOf.forEach((_, key) => linkedPeople.add(key));
  // The owner's standing rule: chat entries with exactly the same normalized name are one person unless the owner listed the
  // name as separate. Names the owner said are another person's ("same as") join that person's name group, in chats or Gmail.
  // Namesakes in one chat, different reported IDs on one platform, two confirmed people or two different photos are evidence
  // of different people, so that name stays separate; an explicit same-as that cannot join is counted, not forced.
  const aliasTargets = new Set(aliases.size ? [...aliases.values()].map(row => row.as) : []);
  if (selfLinks?.sameNamePeople || aliases.size) {
    const sheetRoots = new Set(sheetKeysByRoot(context).keys());
    // Guards check everything a merged root already holds, so chained joins through one entry cannot combine conflicts.
    const facts = new Map<string, { photos: Set<string>; reported: Set<string>; chats: Set<string> }>();
    for (const entry of entries) {
      const root = find(entry.key);
      const fact = facts.get(root) ?? { photos: new Set(), reported: new Set(), chats: new Set() };
      if (entry.photo) fact.photos.add(entry.photo.file);
      if (entry.profile === 'reported') fact.reported.add(entry.key);
      fact.chats.add(entry.chat.id);
      facts.set(root, fact);
    }
    // A Gmail entry's own name is the contact name its address is saved under, if any; chat entries use their chat name.
    const nameOf = (entry: typeof entries[number]) => entry.platform === 'gmail' ?
      comparableName(entry.contactName ?? entry.gmailName) : comparableName(entry.name);
    const groups = new Map<string, typeof entries>();
    for (const entry of entries) {
      // Sheet identities may be joined by reviewed source keys, never by a display-name rule.
      if (sheetRoots.has(find(entry.key))) continue;
      const raw = entry.platform === 'messages' || entry.platform === 'groupme' ? null : comparableName(entry.name);
      if (raw === null) continue;
      const own = nameOf(entry), alias = aliases.has(raw) ? raw : own !== null && aliases.has(own) ? own : null;
      // A same-as row may name a Gmail address itself; that address groups under the address, not its contact name.
      const asTarget = aliasTargets.has(raw) ? raw : own !== null && aliasTargets.has(own) ? own : null;
      const explicit = alias !== null || asTarget !== null;
      const byRule = selfLinks.sameNamePeople && own !== null && !selfLinks.separateNames.includes(own);
      if (!explicit && !byRule) continue;
      const name = alias !== null ? aliases.get(alias).as : asTarget ?? own ?? raw;
      groups.set(name, [...groups.get(name) ?? [], entry]);
    }
    for (const [name, group] of groups) {
      const explicit = group.some(entry => aliases.has(comparableName(entry.name)) || aliases.has(nameOf(entry)));
      if (!explicit && !selfLinks.sameNamePeople) continue;
      const roots = [...new Set(group.map(entry => find(entry.key)))];
      const target = (group.find(entry => nameOf(entry) === name) ?? group.find(entry => comparableName(entry.name) === name))?.label ??
        [...aliases.values()].find(row => row.as === name)?.label ?? group[0].label;
      if (roots.length < 2) {
        // An explicit same-as still gives a lone entry the name the owner said it belongs to.
        if (explicit && !personOf.has(roots[0])) { personOf.set(roots[0], target); sameAsJoined.add(roots[0]); }
        continue;
      }
      const held = roots.map(root => facts.get(root));
      const photos = new Set(held.flatMap(fact => [...fact.photos]));
      const reported = held.flatMap(fact => [...fact.reported]);
      const platforms = reported.map(key => key.slice(0, key.indexOf('|')));
      const chatsSeen = new Set<string>();
      let clash = false;
      held.forEach(fact => fact.chats.forEach(chat => { if (chatsSeen.has(chat)) clash = true; chatsSeen.add(chat); }));
      const named = new Set(roots.map(root => personOf.get(root)).filter(Boolean));
      if (photos.size > 1 || new Set(platforms).size !== platforms.length || clash || named.size > 1) {
        if (explicit) sameAsUnjoined++;
        continue;
      }
      roots.slice(1).forEach(root => { parent.set(root, roots[0]); personOf.delete(root); facts.delete(root); });
      if (roots.some(root => linkedPeople.has(root))) linkedPeople.add(roots[0]);
      facts.set(roots[0], { photos, reported: new Set(reported), chats: chatsSeen });
      personOf.set(roots[0], [...named][0] ?? (explicit ? target : group[0].label));
      (explicit ? sameAsJoined : sameNameJoined).add(roots[0]);
    }
  }
  context.sameAsUnjoined = sameAsUnjoined;
}

function exactContactForEntry(context: ConnectionContext, entry: ConnectionContext['entries'][number]) {
  if (!entry.name || entry.platform === 'groupme') return null;
  const phone = normalized('phone', entry.name), email = emailKey(entry.name);
  return phone ? context.contactFor('phone', phone) : email ? context.contactFor('email', email) : null;
}

function sheetKeysByRoot(context: ConnectionContext) {
  const roots = new Map<string, string>();
  const bind = (key: string, sourceKey: string) => {
    const root = context.find(key);
    requireValue(!roots.has(root) || roots.get(root) === sourceKey,
      'Confirmed links would collapse distinct Sheet Contact IDs.');
    roots.set(root, sourceKey);
  };
  for (const [key, sourceKey] of context.sheetAnchors) bind(key, sourceKey);
  for (const entry of context.entries) {
    const contact = exactContactForEntry(context, entry);
    if (contact?.sheet) bind(entry.key, contact.sourceKey);
  }
  return roots;
}

function buildConnectionNodes(context: ConnectionContext) {
  const { entries, find, personOf, nodes, linkedPeople, sameAsJoined, sameNameJoined, contactFor, linkEvidence } = context;
  const sheetKeys = sheetKeysByRoot(context);
  const refs = new Map<string, Set<string>>();
  const musePeers = new Map<string, (string | undefined)[]>();
  for (const entry of entries) {
    const key = find(entry.key), person = personOf.get(key);
    let node = nodes.get(key);
    if (!node) {
      const label = person ?? entry.label;
      node = { id: `n${nodes.size + 1}`, label, initials: initials(label), ring: 'unknown', ringLabel: '', kind: 'unknown',
        businessTag: chartTag('', JSON.stringify(['graph-business-v1', context.businessKeys.get(key) ?? key])),
        lastActivity: null, lastNote: '', platforms: [], platformLabels: [], chats: [], photo: null, identityNote: '',
        kinds: new Set(), reported: new Set(), mail: new Set(), named: false, ...(linkedPeople.has(key) ? { confirmed: true } : {}), profile: sameAsJoined.has(key) ? 'sameAs' : sameNameJoined.has(key) ? 'sameName' : person ? 'joined' : entry.profile };
      nodes.set(key, node);
    }
    if (linkEvidence && entry.member) {
      const facts = linkEvidence.get(node.id) ?? { members: [], profiles: [], legacyPhotoDigest: undefined };
      const seen = refs.get(node.id) ?? new Set<string>(), ref = memberRef(entry.member);
      if (!seen.has(ref)) { facts.members.push(entry.member); seen.add(ref); }
      if (entry.profile === 'reported' && !facts.profiles.includes(entry.key)) facts.profiles.push(entry.key);
      if (entry.photo) facts.legacyPhotoDigest = entry.photo.digest;
      refs.set(node.id, seen);
      linkEvidence.set(node.id, facts);
    }
    if (sheetKeys.has(key)) {
      node.sheetContactKey = sheetKeys.get(key);
      node.editKey = sheetKeys.get(key);
    }
    if (entry.photo) {
      requireValue(!node.legacyPhotoPairing || node.legacyPhotoPairing === entry.photo.file, 'A confirmed person joins entries with different photos.');
      node.legacyPhotoPairing = entry.photo.file;
    }
    if (!node.platforms.includes(entry.platform)) node.platforms.push(entry.platform);
    if (entry.profile === 'reported') node.reported.add(entry.key);
    if (entry.platform === 'gmail') node.mail.add(entry.name);
    if (entry.platform !== 'gmail' || entry.contactName) node.named = true;
    const naming = displayNaming(person ?? entry.contactName ?? entry.gmailName ?? entry.name);
    const priority = { unknown: 0, 'raw-address': 1, named: 2 };
    if (node.naming === undefined || priority[naming] > priority[node.naming]) {
      node.naming = naming;
      node.label = person ?? entry.label;
      node.initials = initials(node.label);
    }
    if (entry.name && (entry.platform === 'messenger' || entry.platform === 'instagram')) {
      const email = emailKey(entry.name), phone = normalized('phone', entry.name), value = email ?? phone;
      const type = email ? 'email' as const : 'phone' as const;
      if (value && displayNaming(contactFor(type, value)?.displayName) !== 'named') {
        node.unmatchedAddresses ??= [];
        if (!node.unmatchedAddresses.some(address => address.source === entry.platform && address.type === type && address.value === value))
          node.unmatchedAddresses.push({ source: entry.platform, type, value });
      }
    }
    if (entry.chat.kind === 'one-to-one' && (entry.platform === 'messenger' || entry.platform === 'instagram')) {
      const keys = musePeers.get(entry.chat.id) ?? [];
      keys.push(exactContactForEntry(context, entry)?.sourceKey);
      musePeers.set(entry.chat.id, keys);
    }
    if (node.chats.includes(entry.chat.id)) continue;
    node.chats.push(entry.chat.id); node.kinds.add(entry.chat.kind); entry.chat.members.push(node.id);
  }
  for (const [chat, keys] of musePeers) if (keys.length === 1 && keys[0]) context.exactContactKeysByChat.set(chat, keys[0]);
}

function attachConnectionPhotos(context: ConnectionContext) {
  const { googlePhotos, nodes, contacts, googleAttached, linked, find, contactPhotos, photoSources } = context;
  const contactsByRoot = new Map<string, Set<SavedContact>>();
  const bind = (root: string, contact: SavedContact | null | undefined) => {
    if (!contact) return;
    const matches = contactsByRoot.get(root) ?? new Set<SavedContact>();
    matches.add(contact);
    contactsByRoot.set(root, matches);
  };
  const contactByKey = new Map((contacts ?? []).map(contact => [contact.sourceKey, contact]));
  const anchoredContacts = new Set([...context.contactAnchors.values(), ...context.textContactKeys.keys()]);
  for (const [root, contact] of context.contactAnchors) bind(find(root), contact);
  for (const [contact, key] of context.textContactKeys) bind(find(key), contact);
  for (const [root, key] of sheetKeysByRoot(context)) bind(root, contactByKey.get(key));
  for (const entry of context.entries) bind(find(entry.key), exactContactForEntry(context, entry));
  const rootsByContact = new Map<SavedContact, Set<string>>();
  for (const [root, matches] of contactsByRoot) for (const contact of matches) {
    const roots = rootsByContact.get(contact) ?? new Set<string>();
    roots.add(root);
    rootsByContact.set(contact, roots);
  }
  const personFor = (root: string) => {
    const matches = contactsByRoot.get(root);
    const contact = matches?.size === 1 ? [...matches][0] : null;
    return contact && rootsByContact.get(contact)?.size === 1 ? contact : nodes.get(root);
  };
  type Person = NonNullable<ReturnType<typeof personFor>>;
  const owners = new Map<string, Set<Person>>();
  const blockedAliases = new Map<string, Set<Person>>();
  const ownerMails = new Set([...(context.selfLinks?.ownerAddresses ?? []), ...context.gmailDirect.owner].map(emailKey).filter(Boolean));
  const owner = context.ownerContacts, ownerPhones = new Set<string>();
  const ownerPhoneKey = (value: string) => {
    const national = value.replace(/[\s().-]/g, '');
    return normalized('phone', value) ?? (/^\d{7,15}$/.test(national) ? national : null);
  };
  for (const thread of context.observations?.threads ?? []) for (const participant of thread.participants ?? []) {
    if (participant.isSelf !== true) continue;
    const contact = context.phoneContact(participant.phones);
    if (contact) owner.add(contact);
    for (const value of participant.phones) {
      const key = ownerPhoneKey(value);
      if (key) ownerPhones.add(key);
    }
  }
  const ownerRoots = new Set<string>();
  const boundContacts = new Set<SavedContact>();
  for (const [root, node] of nodes) {
    const person = personFor(root);
    if ('addresses' in person) boundContacts.add(person);
    for (const value of node.mail)
      indexGooglePhotoAddress(owners, googlePhotoAddressKey({ type: 'email', value }), person);
  }
  for (const entry of context.entries) {
    if (entry.platform === 'groupme' || !entry.name) continue;
    const root = find(entry.key), person = personFor(root);
    const phone = normalized('phone', entry.name);
    const email = emailKey(entry.name);
    if (phone) indexGooglePhotoAddress(owners, `phone:${phone}`, person);
    if (email) indexGooglePhotoAddress(owners, `email:${email}`, person);
    if (ownerMails.has(email) || ownerPhones.has(ownerPhoneKey(entry.name))) ownerRoots.add(root);
  }
  for (const contact of contacts ?? []) {
    // An unobserved email can block ambiguous matches, but cannot attach a photo to a chart identity.
    for (const address of contact.addresses) {
      const key = googlePhotoAddressKey(address);
      if (address.type === 'email' && boundContacts.has(contact) && !anchoredContacts.has(contact) &&
          !owners.get(key)?.has(contact)) indexGooglePhotoAddress(blockedAliases, key, contact);
      indexGooglePhotoAddress(owners, key, contact);
    }
  }
  type Source = NonNullable<GraphNode['photoSource']>;
  const priority: Record<Source, number> = { contacts: 0, groupme: 1, facebook: 2 };
  const preferred = new Map<Person, { source: Source; photo: Photo }>();
  const offer = (person: Person, source: Source, photo: Photo) => {
    const current = preferred.get(person);
    if (!current || priority[source] < priority[current.source] ||
        source === current.source && photo.file < current.photo.file) preferred.set(person, { source, photo });
  };
  if (googlePhotos) for (const [person, photo] of matchGooglePhotosByAddress(owners, googlePhotos,
    (key, person) => !blockedAliases.get(key)?.has(person))) offer(person, 'contacts', photo);
  const avatars = context.muse.find(row => row.source === 'groupme' && row.avatarPhotos)?.avatarPhotos;
  for (const entry of context.entries) {
    const person = personFor(find(entry.key));
    if (entry.photo) offer(person, 'facebook', entry.photo);
    if (entry.member?.source === 'groupme') {
      const photo = avatars?.get(entry.member.userId);
      if (photo) offer(person, 'groupme', photo);
    }
  }
  for (const contact of contacts ?? []) if (context.selfLinks?.ownerName &&
    comparableName(contact.displayName) === context.selfLinks.ownerName ||
    contact.addresses.some(address => address.type === 'email' && ownerMails.has(emailKey(address.value)))) owner.add(contact);
  const household = owner.size === 1 ? [...owner][0].sheet?.householdId : null;
  const use = ({ source, photo }: { source: Source; photo: Photo }) => {
    requireValue(!linked.has(photo.file) || linked.get(photo.file).digest === photo.digest,
      'Photo rounds contain different images with the same saved filename.');
    linked.set(photo.file, photo);
    return { source, file: photo.file };
  };
  for (const [root, node] of nodes) {
    const person = personFor(root);
    if ('addresses' in person) {
      context.contactForNode.set(node.id, person);
      if (household && person.sheet?.householdId === household) node.ownerHousehold = true;
      if (owner.has(person)) ownerRoots.add(root);
    }
    if (ownerRoots.has(root)) {
      node.isOwner = true;
      continue;
    }
    if ('addresses' in person && person.business) continue;
    const selected = preferred.get(person);
    if (!selected) continue;
    const { source, file } = use(selected);
    node.photo = file;
    node.photoSource = source;
    if (source === 'contacts') googleAttached.add(node.id);
  }
  for (const contact of contacts ?? []) {
    const selected = preferred.get(contact);
    if (!selected || !contact.sourceKey || contact.business || context.ownerContacts.has(contact)) continue;
    const { source, file } = use(selected);
    contactPhotos.set(contact.sourceKey, file);
    photoSources.set(contact.sourceKey, source);
  }
}

function finishConnectionModel(context: ConnectionContext): ConnectionModel {
  const { chats, nodes, contacts, selfLinks, headerNames, dayOf, googleAttached, hiddenNames, linked,
    selfIdentified, selfHidden, timeZone, gmailHidden, gmailNames, aliases, sameAsUnjoined } = context;
  // Each chat ages against its own source snapshot day, never the render clock or another source's later snapshot.
  const sourceDays = [...new Set(chats.map(c => c.asOf).filter((d): d is string => d !== null))].sort();
  const asOf = sourceDays.length === 0 ? null : sourceDays.length === 1 ? sourceDays[0] : `${sourceDays[0]} to ${sourceDays.at(-1)}`;
  const direct = (chat: GraphChat) => chat.kind === 'one-to-one' || chat.kind === 'text';
  const contactBusiness = new Set<string>(), exactBusinessRoots = new Set([...context.businessAnchors].map(context.find));
  const businessContactKeys = new Set<string>();
  for (const contact of contacts ?? []) {
    if (!contact.business) continue;
    const name = comparableName(contact.displayName);
    if (name) contactBusiness.add(name);
    if (contact.sourceKey) businessContactKeys.add(contact.sourceKey);
  }
  for (const entry of context.entries) if (exactContactForEntry(context, entry)?.business) exactBusinessRoots.add(context.find(entry.key));
  const businessNames = new Set(selfLinks?.businessNames ?? []), personNames = new Set(selfLinks?.personNames ?? []);
  const businessOf = (root: string, node: GraphNode, mail: Set<string>, named: boolean): GraphNode['business'] | 'person' | null => {
    const names = [comparableName(node.label), ...[...mail].map(comparableName)];
    if (exactBusinessRoots.has(root) || node.sheetContactKey && businessContactKeys.has(node.sheetContactKey)) return 'contacts';
    if (names.some(name => personNames.has(name))) return 'person';
    if (names.some(name => businessNames.has(name))) return 'rule';
    if (names[0] && contactBusiness.has(names[0])) return 'name-guess';
    return !named && mail.size > 0 && [...mail].every(automatedAddress) ? 'automated' : null;
  };
  const appliedNames = new Set<string>();
  const chatsById = new Map(chats.map(chat => [chat.id, chat]));
  const result = [...nodes].map(([root, { kinds, profile, reported, mail, named, ...node }]) => {
    const business = businessOf(root, node, mail, named);
    const address = mail.size === 1 ? [...mail][0] : null;
    const headerName = profile === 'address' && address !== null ? headerNames.get(address) : undefined;
    if (headerName !== undefined) appliedNames.add(address);
    // Platforms where this person has a reported profile ID, so the page can refuse combining two different profiles.
    const reportedOn = [...reported].map(key => key.slice(0, key.indexOf('|')) as Platform).sort();
    const kind: Kind = kinds.has('one-to-one') ? 'direct' : kinds.has('text') ? 'text' :
      kinds.has('group') || kinds.has('shared-email') ? 'group' : 'unknown';
    let last: { day: string; age: number; chat: GraphChat } | null = null;
    // Observed group membership is current only, so a Messages group's activity is never dated to any of its members.
    const dated = node.chats.map(id => chatsById.get(id)).filter(chat => !chat.memberDatesUnknown);
    for (const chat of dated) {
      const day = dayOf(chat.latest);
      if (day === null || chat.asOf === null) continue;
      const age = Math.max(0, (Date.parse(`${chat.asOf}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86400000);
      if (last === null || day > last.day || (day === last.day && direct(chat) && !direct(last.chat))) last = { day, age, chat };
    }
    const ring = last === null ? RINGS.at(-1) : RINGS.find(r => last.age <= r.maxAge);
    const age = last?.age;
    const nameMissing = headerName === undefined && node.naming !== 'named' && emailKey(node.label) !== null;
    return { ...node, ...(nameMissing ? { nameMissing: true as const } : {}),
      ...(headerName === undefined ? {} : { label: headerName, initials: initials(headerName),
      naming: displayNaming(headerName), editLabel: address,
      unmatchedAddresses: [...node.unmatchedAddresses ?? [], { source: 'gmail' as const, type: 'email' as const, value: address }] }),
      ring: ring.id, ringLabel: ring.label, kind, lastActivity: last?.day ?? null,
      lastNote: last === null ? (!timeZone && dated.some(chat => chat.latest !== null) ?
        'No time zone supplied, so the activity day is unknown.' : dated.length < node.chats.length ?
          'Observed as a current Messages group member only; group activity is not dated to them, so their activity day is unknown.' :
          'No activity date returned for any shared chat.') :
        `${last.day} · ${age === 0 ? 'same day as' : age === 1 ? '1 day before' : `${age} days before`} its ${last.chat.asOf} snapshot · ${
          last.chat.kind === 'group' ? 'latest group-chat activity, not necessarily with them' :
            last.chat.kind === 'shared-email' ? 'latest email with several recipients, not one-to-one with them' :
            last.chat.kind === 'unknown' ? 'latest activity in a chat of unknown type, not necessarily with them' :
              last.chat.kind === 'text' ? 'latest observed message (inferred day)' :
                last.chat.platform === 'gmail' ? 'latest email with only them' :
                last.chat.platform === 'messages' ? 'latest observed one-to-one text (inferred day)' : 'latest one-to-one activity'}`,
      platformLabels: node.platforms.map(p => PLATFORMS[p]),
      identityNote: (profile === 'sameAs' ? 'Combined because you said these names are the same person.' :
        profile === 'sameName' ? 'Joined by your rule that the same name is the same person; names you listed as separate, and namesakes in one chat, stay apart.' :
        profile === 'joined' ? 'You confirmed these entries are one person; they are joined only where you confirmed it.' :
        kind === 'text' ? 'Participants were not captured; not linked to any contact.' :
        profile === 'address' ? 'An email address you wrote to; joined with other sources only where you confirmed it.' :
        profile === 'phone' ? 'One-to-one texts whose captured participant number matches exactly one saved contact.' :
        profile === 'textName' ? 'One-to-one texts linked by your same-name rule to a unique Sheet contact.' :
        profile === 'memberPhone' ? 'Observed Messages group member whose captured number matches exactly one saved contact; never linked by name. Group membership is not a direct interaction.' :
        profile === 'reviewed' ? 'You reviewed this observed Messages group member as this saved contact. Group membership is not a direct interaction.' :
        profile === 'reviewedDirect' ? 'You reviewed the one participant of this direct Messages conversation, shown by name without a number, as this saved contact; Details names never link automatically.' :
        profile === 'contact' ? 'An email address you wrote to, named by the one contact it is saved under; addresses on that one contact show together, and other entries join only by your same-name rule.' :
        profile === 'confirmed' ? 'You confirmed this person matches a saved friend photo; joined only where you confirmed it.' :
        profile === 'reported' && node.platforms.includes('groupme') ? 'Matched across GroupMe chats by saved user ID, not name.' :
        profile ? `Muse-reported profile ID; unverified.${node.photoSource === 'facebook' ? ' Photo attached by exact profile ID match.' : ''}` :
          selfLinks?.sameNamePeople ? 'No profile ID; not joined with any other entry.' :
          'No profile ID; this entry is local to one chat and never merged by name.') +
        (headerName === undefined ? '' : ` Name came from Google (Gmail headers or your Google contacts) for ${address}; it joins other entries only by your same-name rule.`) +
        (googleAttached.has(node.id) ? ' Google photo attached by unique exact connection email/phone evidence, not by name or image.' : ''),
      ...(reportedOn.length ? { reportedOn } : {}), ...(hiddenNames.has(comparableName(node.label)) ? { hidden: true } : {}),
      ...(business === 'person' ? { personRule: true as const } : business ? { business } : {}) };
  });
  const groups: GraphNode[] = chats.filter(chat => chat.kind === 'group' && !chat.unresolved &&
    (chat.members.length || chat.membersKnown === false || chat.groupPhoto)).map(chat => {
    const day = dayOf(chat.latest);
    const age = day === null || chat.asOf === null ? null :
      Math.max(0, (Date.parse(`${chat.asOf}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86400000);
    const ring = age === null ? RINGS.at(-1) : RINGS.find(r => age <= r.maxAge);
    return { id: `group-${chat.id}`, groupChat: chat.id, label: chat.label, initials: chat.initials ?? initials(chat.label), kind: 'group',
      ring: ring.id, ringLabel: ring.label, lastActivity: age === null ? null : day,
      lastNote: age === null ? 'Group activity date unknown; no dated interaction with any member is inferred.' :
        `${day} · latest group activity against its ${chat.asOf} snapshot, not a direct interaction with any member.`,
      platforms: [chat.platform], platformLabels: [PLATFORMS[chat.platform]], chats: [chat.id], photo: chat.groupPhoto ?? null,
      identityNote: chat.membersKnown === false ? 'Observed group; member names are display-only and participants remain unlinked. No direct interaction is inferred.' :
        chat.unlinkedMembers !== undefined ? `Observed current members linked to saved contacts only by exact captured number or your review; ${
          chat.unlinkedMembers === null ? 'other members were not counted and' : `${chat.unlinkedMembers} observed member(s)`} remain unlinked. Membership is as of the snapshot, not historical: no direct interaction, message date or recency is inferred for any member.` :
        'Listed group membership is not evidence of a direct interaction. Members retain their own identity and hide/combine choices.' };
  });
  const photoCoverage: NonNullable<ConnectionModel['photoCoverage']> = { contacts: 0, groupme: 0, facebook: 0, missing: [],
    groups: { instagram: 0, messenger: 0 } };
  const classifiedBusinesses = new Set<SavedContact>();
  for (const node of result) {
    const contact = context.contactForNode.get(node.id);
    if (contact && node.business) classifiedBusinesses.add(contact);
    if (node.isOwner || node.business || node.kind === 'text' || (contact && contact.sourceKey)) continue;
    if (node.photoSource) photoCoverage[node.photoSource]++;
    else photoCoverage.missing.push({ name: node.label, id: node.id });
  }
  for (const contact of contacts ?? []) {
    if (!contact.sourceKey || contact.business || context.ownerContacts.has(contact) || classifiedBusinesses.has(contact)) continue;
    const source = context.photoSources.get(contact.sourceKey);
    if (source) photoCoverage[source]++;
    else photoCoverage.missing.push({ name: contact.displayName ?? 'Unnamed contact', id: contact.sourceKey });
  }
  for (const group of groups) {
    const source = group.platforms[0];
    if (group.photo && (source === 'instagram' || source === 'messenger')) photoCoverage.groups[source]++;
  }
  return { nodes: result, groups, chats, linkedPhotos: [...linked.values()], selfIdentified, selfHidden, asOf, timeZone, gmailHidden,
    contactPhotos: context.contactPhotos, photoCoverage, addressNames: context.addressNames,
    textThreadChats: context.textThreadChats, gmailDirect: context.gmailDirect, latestSnapshotDays: context.latestSnapshotDays,
    ...(context.linkEvidence ? { linkEvidence: context.linkEvidence } : {}),
    activityDatesByChat: context.activityDatesByChat, nativeUtcDaysByChat: context.nativeUtcDaysByChat,
    exactContactKeysByChat: context.exactContactKeysByChat, namedGroupChats: context.namedGroupChats,
    ...(context.groupMembers.groups || context.memberLinks ? { messagesGroupMembers: context.groupMembers } : {}),
    ...(context.participantIdentities ? { messagesDirectIdentities: context.directIdentities } : {}),
    ...(context.textThreadChats.size ? { messagesProjection: context.textProjection } : {}),
    ...(gmailNames ? { gmailNames: { applied: appliedNames.size,
      conflicting: [...gmailNames.names.values()].filter(names => names.size > 1).length,
      empty: [...gmailNames.names.values()].filter(names => names.size === 0).length } } : {}),
    ...(aliases.size ? { sameAsUnjoined } : {}) };
}

function connectionModel(options: ConnectionOptions, onConflictingPerson?: ConflictingPerson): ConnectionModel {
  const context = createConnectionContext(options);
  collectMuseEntries(context);
  collectTextEntries(context);
  collectGmailEntries(context);
  joinConfirmedPeople(context, onConflictingPerson);
  joinNameRules(context);
  buildConnectionNodes(context);
  attachConnectionPhotos(context);
  return finishConnectionModel(context);
}

function contactSnapshotGraph({ snapshot, observations, muse, photos, timeZone, photoLinks, selfLinks, gmail, peopleLinks,
  googlePhotos, gmailNames, memberLinks, participantIdentities, collectLinkEvidence }: Omit<ConnectionOptions, 'contacts'> & {
    snapshot: { contacts: ConnectionOptions['contacts'] };
  }, onConflictingPerson?: ConflictingPerson) {
  return connectionModel({ observations, muse, photos, timeZone, photoLinks, selfLinks, gmail, peopleLinks,
    contacts: snapshot.contacts, googlePhotos, gmailNames, memberLinks, participantIdentities, collectLinkEvidence }, onConflictingPerson);
}

export { connectionModel, contactSnapshotGraph, correspondenceHistory, PLATFORMS, RINGS };
