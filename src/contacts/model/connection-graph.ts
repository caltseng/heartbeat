import { hashJSON, requireValue } from '../core/lib.ts';
import { participantApprovals } from './participant-approvals.ts';
import { googlePhotoAddressKey, indexGooglePhotoAddress, matchGooglePhotosByAddress } from '../sources/google-photos.ts';
import { memberEvidenceDigest } from '../links/messages-member-links.ts';
import { directParticipantSlot } from '../links/messages-participant-identities.ts';
import { museContactAt, musePhoneRoster, museTextActivityDay, museTextServiceParticipant, newestMuseTextDate, stableMuseTextChatId,
  threadActivityDays, type MuseRecency } from '../links/messages-observations.ts';
import type { ConnectionModel, ConnectionOptions, GraphChat, GraphNode, GroupReviewMember, MessagesDirectIdentities, MessagesGroupMembers, Photo, Platform,
  Ring, Kind, TextObservations, GroupThreadMetadata, ChartMember, MuseSource, NameGuard, NameSeparation, SavedLinkRejection, SheetNameDuplicate,
  MessagesGroupLinkGap, MessagesTitleNameJoin } from './connection-types.ts';
import { memberRef, metaChatMember, memberGroupKey, memberChatActivity, reviewAccountKey, chatReviewNameKey, legacyChatReviewKey, isGroupMeUserId, observedAddress, exactAddressOwners, reviewContactAllowed, automatedAddress, groupInitials, groupChatLabel,
  smsGroupPresentation, participantKey, initials, gmailPeople, gmailParticipants, gmailMailboxKey, gmailMailboxConflicts,
  messagesRosterKey, hasOwnerPhone, messagesOwnerPhones, messagesSelfParticipants, messagesOwner, messagesGroupPeer, messagesPersonName,
  reconcileMessagesRoster, sheetAliasOwner } from './connection-identity.ts';
import type { SavedContact } from '../core/identity.ts';
import { phoneResolver, capturedPhoneKey, normalized, emailKey, mailboxKey, contactLookup, comparableName, fullNameKey, displayNaming } from '../core/identity.ts';
import { obviousNameMatch, type NameMatchReason } from '../core/name-variants.ts';
import { instagramHandle, instagramHandleMatch, instagramPairNames } from '../core/instagram-handles.ts';
import { localDate } from '../core/period.ts';
import { gmailAddressNames } from '../sources/gmail-metadata.ts';
import { hasConfirmedGmailAccount } from '../core/gmail-evidence.ts';
import { maxDay, whatsappChatDate, whatsappMemberDate } from '../sources/whatsapp-metadata.ts';
import { chartTag } from './decision-keys.ts';
import type { ContactSnapshot } from './contact-data.ts';
import { sheetContactsBy, sheetMemberBindings, sheetModelAliases, sheetModelContacts, type SheetModelAlias } from './preview-sheet.ts';
import { sheetDetailHandles, sheetDetailNames, sheetNameKeys } from './sheet-name-details.ts';
import { isStableInstagramThreadId, observedSocialHandles } from '../core/social-handle.ts';

// Shared by the offline browser and reports; never upgrades a calendar day to a timestamp.
function chatChronology(chats: GraphChat[], timeZone: string | null = null) {
  const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone ?? 'UTC',
    year: 'numeric', month: '2-digit', day: '2-digit' });
  return chats.map(chat => {
    const dayOnly = chat.latest !== null && /^\d{4}-\d\d-\d\d$/.test(chat.latest);
    const instant = chat.latest === null ? NaN : Date.parse(chat.latest);
    const parts = !dayOnly && Number.isFinite(instant)
      ? Object.fromEntries(dayFormat.formatToParts(instant).map(p => [p.type, p.value])) : null;
    const day = !Number.isFinite(instant) ? null : dayOnly ? chat.latest : `${parts.year}-${parts.month}-${parts.day}`;
    return { chat, day, dayOnly, instant };
  }).sort((a, b) => {
    if (a.day === null || b.day === null) return a.day === b.day ? 0 : a.day === null ? 1 : -1;
    // Keep exact instants together so an intervening day-only row cannot break their order.
    return b.day.localeCompare(a.day) || Number(a.dayOnly) - Number(b.dayOnly) ||
      (a.dayOnly ? 0 : b.instant - a.instant);
  });
}

function correspondenceHistory(chats: GraphChat[], timeZone: string | null = null, buildAt = new Date().toISOString()) {
  const today = localDate(buildAt, timeZone ?? 'UTC');
  const relativeFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  return chatChronology(chats, timeZone).map(({ chat, day, dayOnly }) => {
    const age = day === null || (!dayOnly && timeZone === null) ? null : (Date.parse(day) - Date.parse(today)) / 86400000;
    const date = day === null ? 'Date unknown' : dayOnly ?
      new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'medium' }).format(new Date(chat.latest)) + ' (inferred day only)' :
      new Intl.DateTimeFormat('en-US', { timeZone: timeZone ?? 'UTC', year: 'numeric', month: 'short', day: 'numeric',
        hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' }).format(new Date(chat.latest));
    const relative = age === null ? 'Age unknown' : relativeFormat.format(age, 'day');
    const note = chat.kind === 'group' ? 'Group chat.' :
      chat.kind === 'shared-email' ? 'Group email.' :
      chat.kind === 'unknown' ? 'Chat.' :
        chat.kind === 'text' ? 'Observed conversation; participants unlinked, not attributed to a person.' : 'One-to-one correspondence.';
    return { chat, day, dayOnly, date, relative,
      note: note + (dayOnly ? ' Within-day ordering unknown.' : '') };
  });
}

const PLATFORMS: Record<Platform, string> = { messenger: 'Messenger', instagram: 'Instagram', messages: 'Google Messages', gmail: 'Gmail', whatsapp: 'WhatsApp',
  groupme: 'GroupMe' };
// Rings are calendar-day age of the latest contact in any shared chat.
const RINGS: { id: Ring; label: string; base: number; maxAge: number }[] = [
  { id: 'today', label: 'Today', base: 140, maxAge: 0 },
  { id: 'week', label: 'This week', base: 230, maxAge: 6 },
  { id: 'fortnight', label: 'Last two weeks', base: 320, maxAge: 13 },
  { id: 'month', label: 'Last 30 days', base: 410, maxAge: 29 },
  { id: 'older', label: 'Over a month ago', base: 500, maxAge: Infinity },
  { id: 'unknown', label: 'Date unknown', base: 580, maxAge: NaN }
];
function ringForDay(day: string | null, today: string) {
  const age = day === null ? NaN : Math.max(0, (Date.parse(today) - Date.parse(day)) / 86400000);
  return RINGS.find(r => age <= r.maxAge) ?? RINGS.at(-1);
}
type Profile = 'reported' | 'confirmed' | 'address' | 'contact' | 'phone' | 'whatsappPhone' | 'memberPhone' | 'memberTitle' |
  'roster' | 'reviewed' | 'reviewedDirect' | 'joined' | 'sameName' | 'sameAs' | null;
interface RootNameGuard { reason: NameSeparation; roots: ReadonlySet<string>; contactKeys: ReadonlySet<string>;
  evidenceRoots: string[]; evidenceContacts: string[]; scope: NameGuard['scope'] }

type ConnectionProjectionOptions = ConnectionOptions & {
  sheetAliases?: ReturnType<typeof sheetModelAliases>;
  originalMemberKeys?: ReturnType<typeof sheetMemberBindings>['originalKeysByBinding'];
  originalPeople?: ReadonlyMap<ReviewedPerson, readonly ReviewedPerson[]>;
};

function createConnectionContext(options: ConnectionProjectionOptions, checkRetainedOwnerAccounts: boolean) {
  const { observations, muse = [], photos = null, timeZone: zone = null, photoLinks = null, selfLinks = null,
    gmail: gmailEvidence = null, peopleLinks = null, contacts = null, googlePhotos = null, gmailNames = null, memberLinks = null, separateRosterSlots, sheetAliases,
    participantIdentities = null, collectLinkEvidence = false, mailboxReviewRefs = new Set<string>() } = options;
  const gmail = gmailEvidence && hasConfirmedGmailAccount(gmailEvidence) ? gmailEvidence : null;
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
  const promotedApprovals = { photo: new Map<string, string | null>(), self: new Map<string, string | null>() };
  const chats: GraphChat[] = [];
  const photoByKey = new Map((photos?.photos ?? []).map(photo => [photo.key, photo]));
  const linked = new Map<string, Photo>();
  // Only reported account IDs that resolve and match a participant in every source identify the owner;
  // name-based hiding can miss differently named slots.
  const selfIdentified = muse.some(source => source.source !== 'text-messages'), selfHidden = 0;
  // Entries are collected first so owner-confirmed people can join them before nodes are numbered.
  const entries: { key: string; label: string; platform: Platform; chat: GraphChat; profile: Profile; photo: Photo | null;
    member: ChartMember | null; name: string | null; contactName?: string; gmailName?: string; groupAt?: string | WhatsAppGroupAt[];
    rosterSlots?: string[] }[] = [];
  const add = (key: string, label: string, platform: Platform, chat: GraphChat, profile: Profile, photo: Photo | null,
    member: ChartMember | null = null, name: string | null = null, contactName?: string, gmailName?: string, groupAt?: string | WhatsAppGroupAt[],
    rosterSlots?: string[]) =>
    entries.push({ key, label, platform, chat, profile, photo, member, name, groupAt, ...(contactName ? { contactName } : {}),
      ...(gmailName ? { gmailName } : {}), ...(rosterSlots && { rosterSlots }) });
  const parent = new Map<string, string>();
  const businessKeys = new Map<string, string>();
  const businessAnchors = new Set<string>();
  const find = (key: string) => { while (parent.has(key)) key = parent.get(key); return key; };
  const personOf = new Map<string, string>(), linkedPeople = new Set<string>();
  const sheetAnchors = new Map<string, string>();
  const contactAnchors = new Map<string, SavedContact>();
  const contactPhotos = new Map<string, string>();
  const contactPortraitKeys = new Map<string, string>();
  const photoSources = new Map<string, NonNullable<GraphNode['photoSource']>>();
  const contactForNode = new Map<string, SavedContact>();
  const ownerContacts = new Set<SavedContact>();
  const contactCards: string[][] = [], headerNames = new Map<string, string>();
  const sameNameJoined = new Set<string>(), sameAsJoined = new Set<string>(), googleAttached = new Set<string>();
  const aliases = new Map((selfLinks?.sameAs ?? []).map(row => [row.name, row]));
  const sheetAliasNames = new Map<SavedContact, Set<string>>();
  const sheetAliasAddresses = new Map<SavedContact, Map<string, SheetModelAlias | null>>();
  for (const alias of sheetAliases?.values() ?? []) {
    const { contact, name } = alias;
    const names = sheetAliasNames.get(contact) ?? new Set<string>();
    if (name) names.add(name);
    sheetAliasNames.set(contact, names);
    const byAddress = sheetAliasAddresses.get(contact) ?? new Map<string, SheetModelAlias | null>();
    for (const address of savedAddressKeys(alias)) byAddress.set(address, byAddress.has(address) ? null : alias);
    sheetAliasAddresses.set(contact, byAddress);
  }
  const mergedOwner = sheetAliasOwner(contacts ?? [], sheetAliases?.values(), selfLinks?.ownerName);
  const hiddenNames = new Set(selfLinks?.hiddenNames ?? []);
  const gmailHidden: number | null = null;
  const contactEmailKey = contacts?.some(contact => contact.sheet) ? mailboxKey : emailKey;
  const contactFor = contactLookup(contacts ?? [], contactEmailKey);
  const linkEvidence: ConnectionModel['linkEvidence'] = collectLinkEvidence ? new Map() : undefined;
  const reviewAccounts = collectLinkEvidence || peopleLinks?.stableReview || checkRetainedOwnerAccounts ? new Map<ChartMember, string>() : null;
  return { observations, muse, photos, photoLinks, selfLinks, gmail, peopleLinks, contacts, googlePhotos, gmailNames,
    timeZone, dayOf, nodes, usedLinks, usedSelf, promotedApprovals, chats, photoByKey, linked, selfIdentified, selfHidden, entries, add,
    parent, find, personOf, linkedPeople, sheetAnchors, contactAnchors, contactPhotos, contactPortraitKeys, photoSources, contactForNode, ownerContacts,
    businessKeys, businessAnchors, contactCards, headerNames, sameNameJoined, sameAsJoined, aliases, hiddenNames,
    sheetAliases, sheetAliasNames, sheetAliasAddresses, mergedOwner,
    originalMemberKeys: options.originalMemberKeys, originalPeople: options.originalPeople,
    googleAttached, gmailHidden, sameAsUnjoined: 0, contactFor, contactEmailKey, phoneContact: phoneResolver(contacts ?? []),
    textContactKeys: new Map<SavedContact, Map<string, string>>(), textNamePhones: new Map<string, readonly string[]>(),
    messagesRoster: new Map<string, { entryKey: string; chatId: string }>(),
    memberLinks, separateRosterSlots, usedMemberLinks: new Set<number>(), participantIdentities,
    directIdentities: { identities: participantIdentities?.entries.length ?? 0, linkedByReview: 0 } as MessagesDirectIdentities,
    textProjection: { dated: 0, datedByListLabel: 0, boundByPhone: 0, boundByName: 0, unmatched: 0, missingParticipants: 0 },
    textThreadChats: new Map<string, string>(),
    gmailDirect: { owner: new Set<string>(), correspondents: new Set<string>(), chats: new Map<string, string>(), mailboxConflicts: new Set<string>() },
    linkEvidence, reviewAccounts, reviewNameAccounts: new Map<string, string | null>(), reviewNativeSlots: new Map<string, string | null>(),
        reviewCaptureAccounts: new Map<string, string | null>(),
    linkRosterRefs: new Set<string>(), mailboxReviewRefs, nameMatches: { autoJoined: 0, keptApart: new Set<string>(),
      byReason: {} as Partial<Record<NameMatchReason, number>>, sheetDuplicates: [] as SheetNameDuplicate[] },
    nameJoinReasons: new Map<string, NameMatchReason>(),
    nameJoinVariants: new Map<string, NonNullable<GraphNode['autoJoinVariants']>>(),
    mergedPhotoConflicts: new Set<string>(),
    mergedHiddenRoots: new Set<string>(),
    reviewedSheetOrigins: new Map<string, string>(),
    memberSheetOrigins: new Map<string, Set<string>>(),
    nameGuards: new Map<string, RootNameGuard[]>(),
    instagramUsernameKeys: new Map<string, Set<string>>(),
    socialHandleKeys: new Map<string, Set<string>>(),
    stableSocialMembers: new Set<ChartMember>(),
    priorNativeReviewAccounts: new Map<ChartMember, string>(),
    nativeThreadRejectionAliases: new Map<ChartMember, string[]>(),
    datedSocialHandles: new Set<string>(),
    // Distinct usernames shown without a display name, and those a saved display name of the same account resolved.
    instagramHandles: { shown: new Set<string>(), named: new Set<string>(), joined: 0, suggested: 0 },
    nativePeerKeys: new Map<string, string>(),
    nameMatchedChats: new Map<string, string[]>(),
    exactNameChats: new Set<string>(),
    confirmedSheetNames: new Map<SavedContact, Set<string>>(),
    reviewedSheetRoots: new Map<string, string>(),
    unplacedRejections: [] as string[],
    addressNames: new Map<string, string>(),
    activityDatesByChat: new Map<string, Set<string>>(), exactContactKeysByChat: new Map<string, string>(),
    latestSnapshotDays: new Map<string, string>(), nativeUtcDaysByChat: new Map<string, Set<string>>(),
    namedGroupChats: new Set<string>(), groupReviewMembers: new Map<string, GroupReviewMember[]>(),
    generatedGroupLabels: new Map<string, { names: (string | null)[]; total?: number }>(),
    whatsappNameContacts: new Map<string, SavedContact>(),
    whatsappGroupSizes: new Map<string, Map<string, number | null>>(),
    nativeGroupAuthors: new Map<string, { size: number; snapshot: string | null; authors: Map<SavedContact, string> }>(),
    textGroupRosters: new Map<string, Omit<NonNullable<GraphChat['sharedGroupActivity']>, 'prior' | 'archived'>[]>(),
    // Source slot to entry key and source record to chat, so the field-coverage gate can follow each raw field to the chart.
    fieldTrace: { entries: new Map<string, string>(), self: new Set<string>(), chats: new Map<string, string>(),
      savedNamed: new Set<string>() },
    groupMembers: { groups: 0, linkedByPhone: 0, linkedByReview: 0, unlinked: 0, uncounted: 0, ambiguous: 0,
      reviewedBindings: memberLinks?.bindings.length ?? 0 } as MessagesGroupMembers };
}
type ConnectionContext = ReturnType<typeof createConnectionContext>;
type WhatsAppGroupAt = { at: string; size: number | null; round: number };

function collectWhatsAppEntries(context: ConnectionContext, whatsapp: ConnectionOptions['whatsapp'], buildAt: string) {
  if (!whatsapp) return;
  const { contacts, selfLinks, phoneContact, mergedOwner, fieldTrace: trace } = context;
  const owner = messagesOwner(contacts ?? [], selfLinks, context.observations?.threads, phoneContact, mergedOwner);
  const ownerPhones = new Set(owner.phones);
  for (const { observations } of whatsapp.chats.values()) for (const { chat } of observations)
    for (const row of chat.participants) if (row.self && row.phone) ownerPhones.add(row.phone);
  for (const phone of ownerPhones) {
    const contact = phoneContact.each(phone);
    if (contact) context.ownerContacts.add(contact);
  }
  const isOwner = (row: { self: boolean; phone: string | null; name: string | null }, contact: SavedContact | null) =>
    row.self || (row.phone !== null && ownerPhones.has(row.phone)) || contact && owner.contact(contact);
  const byPhone = new Map<string, string>(), byContact = new Map<SavedContact, string>();
  const cutoff = { day: localDate(buildAt, context.timeZone ?? 'UTC'), instant: Date.parse(buildAt) };
  const batchKeys = new Map(whatsapp.batches.map(({ batch }) => [batch, hashJSON(batch)]));
  for (const [id, { kind, observations }] of whatsapp.chats) {
    const names = [...new Set(observations.map(({ chat }) => chat.name).filter((name): name is string => name !== null))];
    const label = [...observations].reverse().find(({ chat }) => chat.name !== null)?.chat.name ?? 'Unknown WhatsApp chat';
    const asOf = maxDay(observations.map(({ batch, reportedAt }) => batch.method === 'muse' ?
      maxDay([batch.retrievedDay, reportedAt?.slice(0, 10) ?? batch.retrievedDay]) : localDate(batch.retrievedAt, batch.timeZone)));
    const days = new Set(observations.flatMap(({ chat }) => chat.days));
    const at = whatsappChatDate(observations, cutoff), group = kind === 'group';
    const sizes = observations.map(({ chat, batch }) => group && batch.method === 'web' && chat.participants.length > 0 ?
      chat.participants.filter(row => !isOwner(row, row.phone ? phoneContact.each(row.phone) : null)).length : null);
    const size = sizes.filter(count => count !== null).at(-1) ?? null;
    const chat: GraphChat = {
      id: `c${context.chats.length + 1}`, platform: 'whatsapp', kind: group ? 'group' : 'one-to-one',
      label, latest: at?.slice(0, 10) ?? null, asOf, members: [],
      ...(at && at.length > 10 && { latestMuseAt: at }),
      ...(group && observations.some(({ batch }) => batch.method === 'muse') && names.length > 1 &&
        { otherGroupNames: names.filter(name => name !== label) }),
      ...(group && { groupReviewKey: hashJSON(['whatsapp', id]), memberDatesOnly: true,
        groupActivity: { size, snapshot: asOf, members: [] } })
    };
    context.chats.push(chat);
    trace.chats.set(`whatsapp|${id}`, chat.id);
    context.activityDatesByChat.set(chat.id, days);
    if (group && names.length) context.namedGroupChats.add(chat.id);

    const ambiguousContacts = new Set<SavedContact>();
    const slots = observations.flatMap((observation, round) => {
      const { chat, batch } = observation;
      const seenContacts = new Set<SavedContact>(), roster = `whatsapp|${id}|${round}`;
      return chat.participants.flatMap((row, index) => {
        const slot = `${roster}|${index}`;
        const contact = row.phone ? phoneContact.each(row.phone) : null;
        if (isOwner(row, contact)) { trace.self.add(slot); return []; }
        if (contact && seenContacts.has(contact)) ambiguousContacts.add(contact);
        if (contact) seenContacts.add(contact);
        return [{ ...row, slot, roster, round, evidence: [batch.method === 'muse' ? batch.digest : batchKeys.get(batch), index], contact,
          date: whatsappMemberDate(observation, row, cutoff) }];
      });
    });
    const directPhones = new Set(slots.flatMap(row => row.phone ? [row.phone] : []));
    requireValue(group || directPhones.size <= 1, 'One saved WhatsApp direct chat ID has conflicting phone numbers.',
      'whatsapp_chat_identity_conflict');
    const members = new Map<string, typeof slots>();
    for (const row of slots) {
      const key = !group ? 'direct' : row.phone ? `phone:${row.phone}` : row.slot;
      const rows = members.get(key) ?? [];
      rows.push(row);
      members.set(key, rows);
    }
    if (!members.size) chat.membersKnown = false;
    for (const [localKey, rows] of members) {
      const newestFirst = [...rows].reverse();
      const phone = newestFirst.find(row => row.phone)?.phone ?? null;
      const contact = newestFirst.find(row => row.contact && !ambiguousContacts.has(row.contact))?.contact ?? null;
      const name = newestFirst.find(row => row.name)?.name ?? null;
      const label = contact?.displayName ?? name ?? phone ?? 'Unknown WhatsApp participant';
      const key = (contact && byContact.get(contact)) || (phone && !phoneContact.each(phone) && byPhone.get(phone)) || rows[0].slot;
      if (contact) {
        byContact.set(contact, key);
        context.contactAnchors.set(key, contact);
        if (contact.sheet) context.sheetAnchors.set(key, contact.sourceKey);
      } else context.textNamePhones.set(key, phone ? [phone] : []);
      if (phone && !phoneContact.each(phone)) byPhone.set(phone, key);
      for (const { slot } of rows) trace.entries.set(slot, key);
      const groupAt = group ? rows.flatMap(({ date, round }) => date ? [{ at: date, size: sizes[round], round }] : []) : undefined;
      const member: ChartMember = { source: 'whatsapp', phone, participantKey: hashJSON(['whatsapp', id,
        phone ?? (localKey === rows[0].slot ? rows[0].evidence : localKey)]) };
      context.reviewAccounts?.set(member, reviewAccountKey(member));
      context.add(key, label, 'whatsapp', chat, contact ? 'whatsappPhone' : null, null, member, name ?? phone,
        contact?.displayName ?? undefined, undefined, groupAt, group ? rows.map(row => row.roster) : undefined);
    }
  }
}

function indexContactNames(contacts: readonly SavedContact[], aliases: ReadonlyMap<SavedContact, ReadonlySet<string>>,
  keyOf: (name: string | null) => string | null) {
  const index = new Map<string, SavedContact[]>();
  for (const contact of contacts) for (const name of new Set([contact.displayName, ...aliases.get(contact) ?? []].map(keyOf))) {
    if (!name) continue;
    const rows = index.get(name) ?? [];
    rows.push(contact);
    index.set(name, rows);
  }
  return index;
}

// Instagram shows an account without a display name by its username, and the same account can carry its display name in
// another saved thread or file. A username takes the one display name saved for the same account ID, for the same
// username named by a native one-to-one folder, or from a two-name group title its two username members each fit;
// differing display names leave it unresolved.
function instagramDisplayNames(muse: readonly MuseSource[]) {
  const byAccount = new Map<string, Map<string, string>>();
  const note = (account: string, name: string | null) => {
    const key = instagramHandle(name) ? null : fullNameKey(name);
    if (!key) return;
    const names = byAccount.get(account) ?? new Map<string, string>();
    if (!names.has(key)) names.set(key, name.trim());
    byAccount.set(account, names);
  };
  const soleFolderPeer = (row: MuseSource['records'][number]) =>
    row.chatType === 'one_to_one' && row.instagramUsernameKey && row.participants.length === 1 ? row.instagramUsernameKey : null;
  for (const source of muse) if (source.source === 'instagram') for (const row of source.records) {
    for (const participant of row.participants) {
      const account = participantKey('instagram', participant.id);
      if (account) note(`id|${account}`, participant.name);
    }
    const username = soleFolderPeer(row);
    if (username) note(`username|${username}`, row.participants[0].name);
    const others = row.chatType === 'group' ? row.participants.filter(participant =>
      !(participant.id && source.selfIds?.includes(participant.id))) : [];
    const handles = others.map(participant => instagramHandle(participant.name));
    const pair = handles.every(Boolean) ? instagramPairNames(row.groupName, handles) : null;
    if (pair) for (const [index, participant] of others.entries()) {
      const name = pair.get(handles[index]), account = participantKey('instagram', participant.id);
      note(`handle|${handles[index]}`, name);
      if (account) note(`id|${account}`, name);
    }
  }
  const unique = (account: string | null) => {
    const names = account ? byAccount.get(account) : undefined;
    return names?.size === 1 ? names.values().next().value : null;
  };
  return (participant: { name: string | null; id: string | null }, row: MuseSource['records'][number]) => {
    const handle = instagramHandle(participant.name);
    if (!handle) return null;
    const account = participantKey('instagram', participant.id), folder = soleFolderPeer(row);
    const names = new Set([account && unique(`id|${account}`), unique(`handle|${handle}`),
      unique(`username|${hashJSON(['instagram-dm-username', handle])}`), folder && unique(`username|${folder}`)]
      .filter((name): name is string => !!name));
    const keys = new Set([...names].map(fullNameKey));
    return keys.size === 1 ? names.values().next().value : null;
  };
}

function collectMuseEntries(context: ConnectionContext, buildInstant: number) {
  const { muse, dayOf, chats, selfLinks, photoLinks, photoByKey, add, usedLinks, usedSelf, promotedApprovals } = context;
  const instagramName = instagramDisplayNames(muse);
  const use = <T>(matches: { key: string; value: T; promotedId?: string }[], used: Set<string>, promoted: Map<string, string | null>) => {
    for (const { key, promotedId } of matches) {
      used.add(key);
      if (promotedId !== undefined) {
        const prior = promoted.get(key);
        promoted.set(key, prior === undefined || prior === promotedId ? promotedId : null);
      }
    }
  };
  let { selfIdentified, selfHidden } = context;
  const trace = context.fieldTrace;
  const photoAliases = new Map<string, string>();
  let sourceIndex = -1;
  for (const source of muse) {
    sourceIndex++;
    if (source.source === 'text-messages') continue;
    const platform: Platform = source.source;
    const self = new Set((source.selfIds ?? []).map(id => participantKey(platform, id)).filter(id => id !== null));
    const selfIdKinds = new Set([...self].map(id => id.split(':', 1)[0]));
    const resolvePhotos = participantApprovals(photoLinks, platform);
    const resolveSelf = participantApprovals(selfLinks, platform);
    const sourceDay = dayOf(source.retrievedAt);
    let capture = source.inputDigest;
    let selfMatched = false;
    source.records.forEach((row, index) => {
      const kind = row.chatType === 'group' ? 'group' : row.chatType === 'unknown' ? 'unknown' : 'one-to-one';
      const groupReviewKey = kind === 'group' ? row.nativeLocalGroupKey ??
        (row.reportedChatId && !row.reportedChatId.startsWith('local-') ? hashJSON([platform, row.reportedChatId]) : null) : null;
      const chat: GraphChat = { id: `c${chats.length + 1}`, platform, kind, latest: museContactAt(row), asOf: sourceDay, members: [],
        ...(groupReviewKey && { groupReviewKey }),
        ...(kind === 'group' && row.groupPhoto && { groupPhoto: row.groupPhoto.file }),
        ...(kind === 'group' && row.participants.length === 0 ? { membersKnown: false as const } : {}),
        label: kind === 'group' ? groupChatLabel(row.groupName, []) :
          `${PLATFORMS[platform]} ${kind === 'unknown' ? 'chat' : 'one-to-one chat'} ${index + 1}` };
      chats.push(chat);
      trace.chats.set(`muse|${sourceIndex}|${index}`, chat.id);
      if (chat.groupPhoto && row.groupPhoto) context.linked.set(chat.groupPhoto, row.groupPhoto);
      if (row.directEvents?.length || row.activityDays?.length) {
        const days = new Set<string>();
        for (const instant of [...(row.activityDays ?? []).filter(at => Date.parse(at) <= buildInstant),
          ...(row.directEvents ?? []).filter(([at]) => at <= buildInstant).map(([at]) => new Date(at).toISOString())]) {
          const day = context.timeZone ? dayOf(instant) : instant.slice(0, 10);
          if (day) days.add(day);
        }
        (context.timeZone ? context.activityDatesByChat : context.nativeUtcDaysByChat).set(chat.id, days);
      }
      const latestSnapshotDay = row.latestSnapshotAt && dayOf(row.latestSnapshotAt);
      if (latestSnapshotDay) context.latestSnapshotDays.set(chat.id, latestSnapshotDay);
      const groupDates = new Map(row.groupParticipation?.members);
      if (row.groupParticipation) chat.groupActivity = { size: row.groupParticipation.size,
        snapshot: row.groupParticipationSnapshot ? dayOf(row.groupParticipationSnapshot) : sourceDay, members: [] };
      const memberNames: (string | null)[] = [];
      const anonymousChat = context.reviewAccounts && row.reportedChatId == null ?
        hashJSON([row.chatType, row.groupName, row.participants.map(({ id, name }: MuseSource['records'][number]['participants'][number]) =>
          [id, name])]) : null;
      const approvedPhotos = resolvePhotos(row.reportedChatId, row.participants);
      const approvedSelf = resolveSelf(row.reportedChatId, row.participants);
      const reportedPeople = approvedPhotos.size ? new Set(row.participants.map(p => participantKey(platform, p.id))) : null;
      const nameCounts = new Map<string, number>();
      if (context.reviewAccounts && row.reportedChatId) for (const { name } of row.participants)
        if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
      row.participants.forEach((participant, position) => {
        const reported = participantKey(platform, participant.id);
        const slot = `muse|${sourceIndex}|${index}|${position}`;
        const photoMatches = approvedPhotos.get(position) ?? [];
        const selfMatches = approvedSelf.get(position) ?? [];
        const link = photoMatches[0]?.value;
        const reportedSelf = reported !== null && self.has(reported);
        const namedSelf = selfLinks?.ownerName && comparableName(participant.name) === selfLinks.ownerName;
        const isSelf = reportedSelf || namedSelf || selfMatches.length > 0;
        requireValue(!link || !isSelf && !self.has(link.key) && photoMatches.every(match => match.value.key === link.key) &&
          (reported === link.key || !reportedPeople?.has(link.key) &&
            !(reported?.startsWith('id:') && link.key.startsWith('id:'))),
        'A confirmed photo link conflicts with the identity of its matched chat participant.');
        requireValue(!selfMatches.length || reported === null || reportedSelf ||
          !selfIdKinds.has(reported.split(':', 1)[0]) && !row.participants.some(p => {
            const key = participantKey(platform, p.id);
            return key !== null && self.has(key);
          }), 'A confirmed self link conflicts with the reported owner.');
        if (link && reported && reported !== link.key) {
          const reportedAccount = `${platform}|${reported}`, approvedAccount = `${platform}|${link.key}`;
          requireValue((photoAliases.get(reportedAccount) ?? approvedAccount) === approvedAccount &&
            (photoAliases.get(approvedAccount) ?? reportedAccount) === reportedAccount,
          'A confirmed photo link conflicts with another approved participant identity.');
          photoAliases.set(reportedAccount, approvedAccount);
          photoAliases.set(approvedAccount, reportedAccount);
        }
        use(photoMatches, usedLinks, promotedApprovals.photo);
        use(selfMatches, usedSelf, promotedApprovals.self);
        if (isSelf) {
          if (reportedSelf) selfMatched = true;
          else selfHidden++;
          trace.self.add(slot);
          return;
        }
        const realName = platform === 'instagram' ? instagramName(participant, row) : null;
        const shownName = realName ?? participant.name;
        if (platform === 'instagram' && instagramHandle(participant.name)) {
          context.instagramHandles.shown.add(participant.name.trim());
          if (realName) context.instagramHandles.named.add(participant.name.trim());
        }
        if (kind === 'group') memberNames.push(shownName);
        const key = reported ?? link?.key ?? null;
        const photo = platform === 'messenger' && key ? photoByKey.get(link?.key ?? key) ?? null : null;
        const member: ChartMember | null = platform === 'groupme' ?
          (isGroupMeUserId(participant.id) ? { source: platform, userId: participant.id } : null) :
          metaChatMember(platform, row, position, index);
        const nativePeer = kind === 'one-to-one' && row.nativePeerId?.position === position ?
          participantKey(platform, row.nativePeerId.id) : null;
        const username = platform === 'instagram' && kind === 'one-to-one' ? row.instagramUsernameKey : undefined;
        // A protected Instagram DM can lack a participant ID but still has a stable, opaque native thread reference.
        const standaloneThread = source.nativeProfile === 'instagram-accounts-center-v1' ? row.reportedChatId : null;
        const nativeThreads = platform === 'instagram' && kind === 'one-to-one' ?
          [...new Set([standaloneThread, ...row.instagramNativeThreadIds ?? []])]
          .filter(isStableInstagramThreadId).map(id => `native-dm:${id}`) : [];
        const stableAccount = reported ?? nativePeer ?? (username && nativeThreads.length === 1 ? nativeThreads[0] : null);
        if (member && stableAccount) context.stableSocialMembers.add(member);
        if (member && context.reviewAccounts) {
          const nameKey = chatReviewNameKey(member);
          const uniqueName = nameCounts.get(participant.name) === 1;
          const accountFor = (anchor: string | null) => nameKey && !uniqueName && !anchor ?
            hashJSON([platform, 'ambiguous-roster', source.inputDigest, row.reportedChatId, row.participants, position]) :
            reviewAccountKey(member, anchor ?? undefined, anonymousChat);
          const account = accountFor(stableAccount), unanchored = accountFor(reported ?? nativePeer ?? null);
          context.reviewAccounts.set(member, account);
          if (nameKey) {
            const previous = context.reviewNameAccounts.get(nameKey);
            context.reviewNameAccounts.set(nameKey, uniqueName &&
              (previous === undefined || previous === account) ? account : null);
          }
          if (nameKey && source.nativeProfile && 'reportedChatId' in member) {
            // Native export slots are stable; only an ID-less, uniquely named slot may carry its v4 slot hash forward.
            const legacy = legacyChatReviewKey(member), value = unanchored === nameKey ? nameKey : null;
            const previous = context.reviewNativeSlots.get(legacy);
            context.reviewNativeSlots.set(legacy, previous === undefined || previous === value ? value : null);
          }
          if (nameKey && 'reportedChatId' in member && member.captureDigest && !stableAccount) {
            // Before chat-name keys, a daily capture keyed this slot by its capture; that key still names this account.
            const capture = hashJSON([memberRef(member), member.participantName]);
            if (capture !== account) {
              const previous = context.reviewCaptureAccounts.get(capture);
              context.reviewCaptureAccounts.set(capture, previous === undefined || previous === account ? account : null);
            }
          }
          if (standaloneThread && stableAccount === `native-dm:${standaloneThread}`)
            context.priorNativeReviewAccounts.set(member, unanchored);
          if (nativeThreads.length)
            context.nativeThreadRejectionAliases.set(member, nativeThreads.filter(key => key !== stableAccount)
              .map(key => reviewAccountKey(member, key)));
        }
        const contact = platform === 'groupme' || member && context.mailboxReviewRefs.has(memberRef(member)) ? null :
          savedRosterContact(context, participant.name);
        const entryKey = key ? `${platform}|${key}` : `${platform}|${chat.id}|${position}`;
        if (nativePeer) context.nativePeerKeys.set(entryKey, `${platform}|${nativePeer}`);
        if (username) {
          const usernames = context.instagramUsernameKeys.get(entryKey) ?? new Set<string>();
          usernames.add(username);
          context.instagramUsernameKeys.set(entryKey, usernames);
        }
        if (platform === 'instagram' || platform === 'messenger' || platform === 'groupme') {
          const handles = observedSocialHandles(participant);
          // Muse's Instagram contract puts the username in `name`; native exports may put a display name there.
          const museUsername = platform === 'instagram' && !source.nativeProfile && reported &&
            /^\d+$/.test(participant.id ?? '') ? instagramHandle(participant.name) : null;
          if (museUsername) handles.add(museUsername);
          const keys = context.socialHandleKeys.get(entryKey) ?? new Set<string>();
          for (const handle of handles) keys.add(socialHandleKey(platform, handle));
          if (username) keys.add(`instagram:${username}`);
          if (keys.size) {
            context.socialHandleKeys.set(entryKey, keys);
            const dated = (at: string | null, snapshot: string | null) => {
              const day = dayOf(at);
              return day && snapshot && day <= snapshot;
            };
            const rosters = row.museGroupRosters;
            const facebook = row.facebook;
            if (!chat.memberDatesUnknown && (kind === 'group' && (rosters || facebook) ?
              rosters?.some(roster => roster.positions.includes(position) && dated(roster.at, dayOf(roster.retrievedAt))) ||
              facebook && (facebook.positions.includes(position) && dated(facebook.chat.reportedLatestSentAt, dayOf(facebook.retrievedAt)) ||
                !rosters?.length && position < facebook.prior.participantCount && dated(facebook.prior.latest, dayOf(facebook.prior.retrievedAt))) :
              dated(chat.latest, latestSnapshotDay || chat.asOf))) context.datedSocialHandles.add(entryKey);
          }
        }
        if (!key) {
          capture ??= hashJSON([platform, source.retrievedAt, source.records]);
          context.businessKeys.set(entryKey, JSON.stringify(row.museReviewSlots?.[position] ?
            [memberRef(member), participant.name] : [platform, capture, index, position, participant.name]));
        }
        trace.entries.set(slot, entryKey);
        add(entryKey,
          contact?.displayName ?? shownName ?? 'Participant (ID only)', platform, chat,
          reported ? 'reported' : link ? 'confirmed' : contact?.displayName ? 'contact' : null, photo,
          member, shownName, contact?.displayName ?? undefined, undefined, groupDates.get(position));
      });
      if (kind === 'group') {
        chat.label = groupChatLabel(row.groupName, memberNames);
        chat.initials = groupInitials(row.groupName, memberNames);
        if (row.groupName?.trim()) context.namedGroupChats.add(chat.id);
        else context.generatedGroupLabels.set(chat.id, { names: memberNames });
        const unmatched = row.unmatchedGroupParticipation;
        if (unmatched && platform !== 'groupme') {
          const authors = new Map<SavedContact, string>();
          for (const [position, at] of unmatched.evidence.members) {
            const participant = unmatched.participants[position];
            if (!participant) continue;
            const reported = participantKey(platform, participant.id);
            if (reported && self.has(reported)) continue;
            const contact = savedRosterContact(context, participant.name);
            if (contact?.sourceKey && at > (authors.get(contact) ?? '')) authors.set(contact, at);
          }
          if (authors.size) context.nativeGroupAuthors.set(chat.id, {
            size: unmatched.evidence.size, snapshot: dayOf(unmatched.snapshot), authors });
        }
      }
    });
    if (!selfMatched && !source.selfOmitted) selfIdentified = false;
  }
  if (photoAliases.size) {
    const accountsByChat = new Map<string, Set<string>>();
    for (const { chat, key } of context.entries) {
      const alias = photoAliases.get(key);
      if (alias === undefined) continue;
      const accounts = accountsByChat.get(chat.id) ?? new Set<string>();
      requireValue(!accounts.has(alias), 'A confirmed photo link would join distinct participants in a chat.');
      accounts.add(key);
      accountsByChat.set(chat.id, accounts);
    }
    // Apply the exact joins before inferred name joins; numeric IDs sort first.
    for (const [key, alias] of photoAliases)
      if (key < alias) context.parent.set(alias, key);
  }
  Object.assign(context, { selfIdentified, selfHidden });
}

function attachSharedGroupDates(context: ConnectionContext) {
  const trace = context.fieldTrace, chats = new Map(context.chats.map(chat => [chat.id, chat]));
  const resolved = (slots: string[]) => [...new Set(slots.map(slot => trace.entries.get(slot)).filter(Boolean))];
  for (const [id, rosters] of context.textGroupRosters) {
    const [current, ...archived] = rosters.map(roster => ({ ...roster, members: resolved(roster.members) }));
    chats.get(id).sharedGroupActivity = { ...current, archived };
  }
  context.muse.forEach((source, sourceIndex) => {
    source.records.forEach((record, rowIndex) => {
      if (source.source === 'text-messages' || record.chatType !== 'group' || !record.facebook && !record.museGroupRosters) return;
      const ref = `muse|${sourceIndex}|${rowIndex}`;
      const chat = chats.get(trace.chats.get(ref));
      if (!chat) return;
      const membersAt = (positions: number[]) => resolved(positions.map(position => `${ref}|${position}`));
      const muse = record.museGroupRosters?.map(({ at, retrievedAt, positions }) =>
        ({ at, snapshot: context.dayOf(retrievedAt), members: membersAt(positions) })) ?? [];
      if (record.facebook) {
        const { chat: original, positions, prior, retrievedAt } = record.facebook;
        chat.sharedGroupActivity = { at: original.reportedLatestSentAt, snapshot: context.dayOf(retrievedAt), members: membersAt(positions),
          ...(muse.length ? { archived: muse } : prior && { prior: { at: prior.latest, snapshot: context.dayOf(prior.retrievedAt),
            members: membersAt(Array.from({ length: prior.participantCount }, (_, index) => index)) } }) };
      } else {
        const [current, ...archived] = muse;
        chat.sharedGroupActivity = { ...current, archived };
      }
    });
  });
}

type TextThread = NonNullable<TextObservations['threads']>[number];

function phoneLinkGap(phones: readonly string[], resolve: ReturnType<typeof phoneResolver>): MessagesGroupLinkGap {
  return phones.some(resolve.ambiguous) || new Set(phones.map(resolve.each).filter(Boolean)).size > 1 ?
    'ambiguous-phone' : 'phone-not-in-directory';
}

function recordGroupLinkGap(stats: MessagesGroupMembers, chatId: string, slot: string, reason: MessagesGroupLinkGap) {
  (stats.unlinkedReasons ??= []).push({ chatId, slot, reason });
  if (reason === 'ambiguous-phone' || reason === 'namesake' || reason === 'duplicate-participant') stats.ambiguous++;
}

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
function reviewedDirectContact(context: ConnectionContext, thread: TextThread | undefined, phoneContact: ReturnType<typeof phoneResolver>) {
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
  requireValue(contact !== context.mergedOwner && (selfLinks?.ownerName === undefined || comparableName(contact.displayName) !== selfLinks.ownerName),
    'A reviewed Messages direct binding names the owner.', 'messages_member_link_self');
  // Each captured number is checked on its own: an aggregate null can hide numbers that name different contacts.
  requireValue(slot.phones.every(phone => [null, contact].includes(phoneContact.each(phone))),
    'A reviewed Messages direct binding conflicts with exact saved-contact number evidence.', ambiguous);
  return { contact, phone: slot.phones[0] ?? null, originalKey: context.originalMemberKeys?.get(binding) };
}

// Observed current members of one Messages group. A captured participant links by phone
// only when its numbers resolve exactly to one named saved contact that no other participant of the group also resolves to;
// otherwise it stays unlinked. An owner-reviewed binding links one snapshot-scoped slot (see messages-member-links.ts) to a
// selected Sheet contact and fails when stale (slot, pinned evidence or contact changed) or ambiguous (conflicting exact
// numbers, or one contact on two slots of one kind). Names without an exact/reviewed link go through the full-name rule.
function groupMembers(context: ConnectionContext, thread: TextThread | undefined, group: GroupThreadMetadata,
  phoneContact: ReturnType<typeof phoneResolver>, owner: ReturnType<typeof messagesOwner>) {
  const { contacts, memberLinks, usedMemberLinks } = context;
  const stale = 'messages_member_link_stale', ambiguous = 'messages_member_link_ambiguous';
  const captured = thread?.kind === 'group' ? thread.participants ?? null : null;
  const participants = captured?.filter(participant => (thread?.incremental || participant.isSelf !== null) && !owner.slot(participant));
  const hasSheet = contacts?.some(contact => contact.sheet);
  const exact = new Map<string, SavedContact>();
  for (const participant of participants ?? []) {
    const contact = phoneContact(participant.phones);
    // Unknown self-role does not defeat an exact Sheet phone match, but does not permit a name-only link.
    if (contact && (thread?.incremental && hasSheet ? contact.sheet : messagesGroupPeer(participant.isSelf, thread?.incremental)))
      exact.set(participant.key, contact);
  }
  const reviewed = new Map<string, SavedContact>();
  const originalKeys = new Map<SavedContact, Set<string>>();
  memberLinks?.bindings.forEach((binding, index) => {
    if (thread?.scope === undefined || binding.scope !== thread.scope || binding.threadUiId !== thread.sourceThreadUiId) return;
    usedMemberLinks.add(index);
    requireValue(!binding.member.startsWith('details-name:'),
      'A reviewed Details-name binding names a group conversation; only a direct conversation with one participant can link.', ambiguous);
    const contact = contacts?.find(row => row.sheet && row.sourceKey === binding.contactSourceKey);
    requireValue(contact !== undefined && contact.displayName === binding.contactName && !owner.contact(contact),
      'A reviewed Messages member binding no longer matches its selected Sheet contact.', stale);
    if (binding.memberName !== undefined) {
      requireValue(group.memberNames?.[Number(binding.member.slice('member-name:'.length))] === binding.memberName,
        'A reviewed Messages member binding no longer matches its displayed group member name.', stale);
    } else {
      const participant = participants?.find(row => row.key === binding.member && row.isSelf !== null);
      requireValue(participant !== undefined && memberEvidenceDigest(participant.phones) === binding.evidenceDigest,
        'A reviewed Messages member binding no longer matches its captured group participant.', stale);
      requireValue(participant.phones.every(phone => [null, contact].includes(phoneContact.each(phone))),
        'A reviewed Messages member binding conflicts with exact saved-contact number evidence.', ambiguous);
    }
    reviewed.set(binding.member, contact);
    const original = context.originalMemberKeys?.get(binding);
    if (original) {
      const keys = originalKeys.get(contact) ?? new Set<string>();
      keys.add(original);
      originalKeys.set(contact, keys);
    }
  });
  const exactUses = new Map<SavedContact, number>();
  for (const contact of exact.values()) exactUses.set(contact, (exactUses.get(contact) ?? 0) + 1);
  const linked = new Map<SavedContact, { contact: SavedContact; via: 'phone' | 'reviewed'; phone: string | null }>();
  const linkedSlots = new Map<string, SavedContact>();
  const gaps = new Map<string, MessagesGroupLinkGap>();
  for (const participant of participants ?? []) {
    const review = reviewed.get(participant.key), found = exact.get(participant.key);
    if (review) {
      requireValue(![...exact].some(([key, contact]) => key !== participant.key && contact === review) && !linked.has(review),
        'A reviewed Messages member binding would link one contact to two group participants.', ambiguous);
      linked.set(review, { contact: review, via: 'reviewed', phone: participant.phones[0] ?? null });
      linkedSlots.set(participant.key, review);
    } else if (found && exactUses.get(found) === 1) {
      linked.set(found, { contact: found, via: 'phone', phone: participant.phones[0] ?? null });
      linkedSlots.set(participant.key, found);
    } else if (found) gaps.set(participant.key, 'duplicate-participant');
    else if (participant.phones.length) gaps.set(participant.key, phoneLinkGap(participant.phones, phoneContact));
  }
  const named = [...reviewed].filter(([key]) => key.startsWith('member-name:')).map(([, contact]) => contact);
  requireValue(new Set(named).size === named.length,
    'A reviewed Messages member binding would link one contact to two displayed group members.', ambiguous);
  for (const contact of named) if (!linked.has(contact)) linked.set(contact, { contact, via: 'reviewed', phone: null });
  const slots = participants?.every(row => messagesGroupPeer(row.isSelf, thread?.incremental) || linkedSlots.has(row.key)) ?
    participants.length : null;
  const { roster, ownerNames } = reconcileMessagesRoster(group.memberNames ?? [], captured ?? [], linkedSlots, reviewed,
    { owner, separate: context.separateRosterSlots?.get(thread?.threadUiId), incremental: thread?.incremental });
  return { linked: [...linked.values()], linkedSlots, roster, slots, ownerNames, originalKeys, participants,
    unlinked: slots === null ? null : Math.max(0, slots - linked.size), gaps };
}

type TextPeer = { name: string | null; phones: readonly string[]; contact?: SavedContact; key?: string };
type TextThreadPeers = { chat: GraphChat; title: string | null; peers: TextPeer[];
  eligibleLatest?: { day: string; fromList: boolean }; completeRoster?: boolean; maxPeers?: number | null };
type MessagesTitleGroup = { chat: GraphChat; thread: TextThread };

function addTextContact(context: ConnectionContext, chat: GraphChat, contact: SavedContact,
  profile: 'phone' | 'memberPhone' | 'reviewed' | 'reviewedDirect', phone: string | null, origins = new Set<string>()) {
  const { phoneContact, textContactKeys } = context;
  if (phone && phoneContact.each(phone) === contact) {
    const alias = context.sheetAliasAddresses.get(contact)?.get(`phone:${capturedPhoneKey(phone)}`);
    if (alias) origins.add(alias.sourceKey);
  }
  const original = origins.size === 1 ? [...origins][0] : contact.sourceKey;
  const keys = textContactKeys.get(contact) ?? new Map<string, string>();
  const first = keys.values().next().value;
  const key = keys.get(original) ?? (first ? `${first}|${keys.size + 1}` : `messages|contact|${textContactKeys.size + 1}`);
  keys.set(original, key);
  textContactKeys.set(contact, keys);
  context.businessKeys.set(key, JSON.stringify(['messages', contact.sourceKey]));
  if (contact.business) context.businessAnchors.add(key);
  const name = contact.displayName.trim();
  context.add(key, name, 'messages', chat, profile, null, null, phone, name);
  if (contact.sheet) context.sheetAnchors.set(key, contact.sourceKey);
  if (context.sheetAliasNames.has(contact)) {
    const originalKeys = context.memberSheetOrigins.get(key) ?? new Set<string>();
    for (const sourceKey of origins.size ? origins : [original]) originalKeys.add(sourceKey);
    context.memberSheetOrigins.set(key, originalKeys);
  }
  return key;
}

function collectTextEntries(context: ConnectionContext, buildAt: string) {
  const { observations, chats, dayOf, contacts, contactFor, add, phoneContact,
    groupMembers: stats, textProjection, selfLinks } = context;
  const declared = new Map((observations?.threads ?? []).map(thread => [thread.threadUiId, thread]));
  const capturedTextPhone = phoneContact;
  const latest = threadActivityDays(observations);
  const owner = messagesOwner(contacts ?? [], selfLinks, observations?.threads, phoneContact, context.mergedOwner);
  const titleGroups: MessagesTitleGroup[] = [];
  const { name: ownerName, phones: ownerPhones, contact: isOwner } = owner;
  const browser: TextThreadPeers[] = [];
  const mergeMuse = context.muse.some(source => source.source === 'text-messages');
  const eligible = mergeMuse ? threadActivityDays(observations, localDate(buildAt, context.timeZone ?? 'UTC')) : null;
  const directName = (thread: TextThread | undefined) => {
    if (!thread?.incremental || thread.kind !== 'direct' || thread.participantsConflicted ||
      thread.participants?.length && !capturedDirectParticipant(thread)) return null;
    const participantName = capturedDirectParticipant(thread)?.displayName;
    if (thread.conversationName === null || participantName === null ||
      thread.conversationName && participantName && comparableName(thread.conversationName) !== comparableName(participantName)) return null;
    const label = thread.conversationName ?? participantName;
    return label && !/^[\d\s()+.-]+$/.test(label) && !emailKey(label) ? label : null;
  };
  [...new Set([...(observations?.messages.map(m => m.threadUiId) ?? []),
    ...(observations?.groupThreads?.map(row => row.threadUiId) ?? []),
    ...[...declared.values()].filter(row => row.incremental).map(row => row.threadUiId)])].forEach((thread, index) => {
    const evidence = declared.get(thread);
    const group = observations.groupThreads?.find(row => row.threadUiId === thread);
    const resolvePhone = evidence?.incremental ? capturedTextPhone : phoneContact;
    const members = group ? groupMembers(context, evidence, group, resolvePhone, owner) : null;
    const roster = members?.roster ?? [];
    const savedMembers = members?.linked.map(row => row.contact.displayName.trim()) ?? [];
    const listed = [...savedMembers, ...roster.filter(row => !row.contact).map(row => row.label)];
    const shown = !group ? null : evidence?.incremental
      ? (group.groupName?.trim() || listed.length ? { label: groupChatLabel(group.groupName, listed, members.slots ?? listed.length),
        initials: groupInitials(group.groupName, listed) } : null)
      : smsGroupPresentation(group, contacts ?? [], contactFor, { linked: savedMembers, slots: members.slots,
        owner, ownerNames: members.ownerNames }) ??
        (listed.length ? { label: groupChatLabel(group.groupName, listed), initials: groupInitials(group.groupName, listed) } : null);
    const participant = capturedDirectParticipant(evidence);
    const capturedContact = participant ? capturedTextPhone(participant.phones) : null;
    const exact = group || capturedContact && isOwner(capturedContact) ? null : capturedContact && participant
      ? { contact: capturedContact, phone: capturedPhoneKey(participant.phones[0]) ?? participant.phones[0] }
      : evidence?.incremental ? null : directTextContact(evidence, phoneContact);
    const reviewed = group ? null : reviewedDirectContact(context, evidence, resolvePhone);
    const name = directName(evidence), keyName = comparableName(name);
    const linked = exact ?? reviewed;
    const unlinked = !linked && !(capturedContact && isOwner(capturedContact)) && keyName !== ownerName &&
      !participant?.phones.some(phone => hasOwnerPhone(ownerPhones, phone)) &&
      (name || participant?.phones.length);
    const end = evidence?.observedThrough ?? observations.period?.end;
    const latestEntry = latest.get(thread), latestDay = latestEntry?.day ?? null;
    const chat: GraphChat = { id: `c${chats.length + 1}`, platform: 'messages', kind: group ? 'group' : linked || unlinked ? 'one-to-one' : 'text',
      ...(group && evidence?.scope && evidence.sourceThreadUiId &&
        { groupReviewKey: hashJSON(['messages', evidence.scope, evidence.sourceThreadUiId]) }),
      members: [], label: shown?.label ?? (group ? 'Unresolved group conversation' :
        linked?.contact.displayName ?? name ?? `Text conversation ${index + 1}`),
      ...(group && !members.linked.length && !roster.length ? { membersKnown: false as const } : {}),
      ...(group ? { memberDatesUnknown: true as const } : {}),
      // The count of observed but unlinked members is kept even when none link, so the chart still shows participants.
      ...(members && (members.linked.length || members.unlinked !== null || roster.length) ? {
        unlinkedMembers: members.slots === null ? null : Math.max(0, members.slots - members.linked.length -
          roster.filter(row => !row.contact).length)
      } : {}),
      ...(shown ? { initials: shown.initials } : {}),
      ...(group && !shown ? { unresolved: true as const } : {}), latest: latestDay,
      ...(latestEntry?.fromList ? { latestFromList: true as const } : {}),
      ...(unlinked ? { unattributed: true as const } : {}),
      asOf: end ? dayOf(evidence?.incremental ? end : new Date(Date.parse(end) - 1).toISOString()) : null };
    chats.push(chat);
    if (group?.groupName?.includes(',') && evidence?.incremental && !group.titleInferenceBlocked && !evidence.participantsConflicted &&
      !evidence.participants?.length && !group.memberNames?.length) titleGroups.push({ chat, thread: evidence });
    if (latestDay) textProjection.dated++;
    if (latestEntry?.fromList) textProjection.datedByListLabel++;
    if (!group && (evidence?.kind === 'direct' || chat.kind === 'text')) {
      if (exact) textProjection.boundByPhone++;
      else if (!reviewed) textProjection.unmatched++;
    }
    if (group ? !evidence?.participants?.length && !group.memberNames?.length : !evidence?.participants?.length)
      textProjection.missingParticipants++;
    if (group?.groupName?.trim()) context.namedGroupChats.add(chat.id);
    else if (group && shown?.label === groupChatLabel(null, listed, members.slots ?? listed.length))
      context.generatedGroupLabels.set(chat.id, { names: listed, total: members.slots ?? listed.length });
    context.textThreadChats.set(thread, chat.id);
    const people = linked ? [{ contact: linked.contact, via: exact ? 'direct' as const : 'reviewedDirect' as const, phone: linked.phone }] :
      members?.linked ?? [];
    const personKeys = new Map<SavedContact, string>();
    if (reviewed && !exact) context.directIdentities.linkedByReview++;
    for (const person of people) {
      const { contact, phone } = person;
      const origins = new Set(members?.originalKeys.get(contact));
      if (reviewed?.originalKey) origins.add(reviewed.originalKey);
      // Preserve original rows through name matching; final coalescing joins the compatible roots.
      const key = addTextContact(context, chat, contact, person.via === 'direct' ? 'phone' :
        person.via === 'reviewedDirect' ? 'reviewedDirect' : person.via === 'phone' ? 'memberPhone' : 'reviewed', phone, origins);
      personKeys.set(contact, key);
    }
    const directKey = `messages|${chat.id}|direct`;
    if (unlinked) {
      add(directKey, chat.label, 'messages', chat, null, null);
      if (name) context.textNamePhones.set(directKey, participant?.phones ?? []);
    }
    for (const { slots, label, phones, contact } of roster) {
      const keys = slots.map(slot => messagesRosterKey(evidence?.scope, evidence?.sourceThreadUiId ?? thread, slot));
      const key = keys[0], entryKey = contact ? personKeys.get(contact) : key;
      for (const rosterKey of keys) context.messagesRoster.set(rosterKey, { entryKey, chatId: chat.id });
      if (contact) continue;
      add(key, label, 'messages', chat, 'roster', null);
      context.textNamePhones.set(key, phones);
    }
    if (members) {
      for (const [slot, contact] of members.linkedSlots) {
        const key = messagesRosterKey(evidence?.scope, evidence?.sourceThreadUiId ?? thread, slot);
        context.messagesRoster.set(key, { entryKey: personKeys.get(contact), chatId: chat.id });
      }
      stats.groups++;
      stats.linkedByPhone += members.linked.filter(member => member.via === 'phone').length;
      stats.linkedByReview += members.linked.filter(member => member.via === 'reviewed').length;
      for (const [slot, reason] of members.gaps) recordGroupLinkGap(stats, chat.id, slot, reason);
      if (members.unlinked === null) stats.uncounted++; else stats.unlinked += members.unlinked;
    }
    if (!mergeMuse || evidence?.participantsConflicted) return;
    const eligibleLatest = eligible?.get(thread);
    if (group) {
      const peers: TextPeer[] = roster.map(({ slots, label, phones, contact }) => ({
        name: label, phones, contact, key: contact ? personKeys.get(contact) : messagesRosterKey(evidence?.scope,
          evidence?.sourceThreadUiId ?? thread, slots[0])
      }));
      const representedSlots = new Set(roster.flatMap(row => row.slots));
      for (const slot of members.participants ?? []) {
        if (representedSlots.has(slot.key)) continue;
        const contact = members.linkedSlots.get(slot.key);
        const name = messagesGroupPeer(slot.isSelf, evidence?.incremental) ? slot.displayName : null;
        peers.push({ name: name ?? contact?.displayName ?? null, phones: slot.phones, contact,
          key: contact ? personKeys.get(contact) : undefined });
      }
      for (const [contact, key] of personKeys) if (!peers.some(peer => peer.key === key))
        peers.push({ name: contact.displayName, phones: [], contact, key });
      const count = evidence?.detailsParticipantCount;
      const completeRoster = members.slots === peers.length &&
        (count === undefined || count === evidence?.participants?.length);
      const maxPeers = typeof count === 'number' ?
        count - (evidence?.participants ?? []).filter(slot => owner.slot(slot)).length : count;
      browser.push({ chat, title: group.groupName?.trim() || null, peers, eligibleLatest, completeRoster, maxPeers });
    } else if (evidence?.kind === 'direct' && (linked || unlinked)) {
      const phones = participant?.phones ?? (linked?.phone ? [linked.phone] : []);
      browser.push({ chat, title: null, eligibleLatest, peers: [{ name: name ?? linked?.contact.displayName ?? null,
        phones, contact: linked?.contact, key: linked ? personKeys.get(linked.contact) : directKey }] });
    }
  });
  requireValue(!context.memberLinks || context.usedMemberLinks.size === context.memberLinks.bindings.length,
    'A reviewed Messages member binding has no retained group conversation or direct participant in the supplied snapshots.', 'messages_member_link_stale');
  if (mergeMuse) collectMuseTextEntries(context, browser, owner, buildAt);
  return { titleGroups, owner };
}

function collectMuseTextEntries(context: ConnectionContext, browser: TextThreadPeers[], owner: ReturnType<typeof messagesOwner>,
  buildAt: string) {
  const { dayOf, phoneContact, fieldTrace: trace, chats, textProjection } = context;
  const cutoff = { day: localDate(buildAt, context.timeZone ?? 'UTC'), instant: Date.parse(buildAt) };
  const directory = indexContactNames(context.contacts ?? [], context.sheetAliasNames, fullNameKey);
  const separate = new Set((context.selfLinks?.separateNames ?? []).map(fullNameKey));
  const sharedPhone = (a: TextPeer, b: TextPeer) => a.phones.some(phone => {
    const key = capturedPhoneKey(phone);
    return key !== null && b.phones.some(other => capturedPhoneKey(other) === key);
  });
  const peerNames = (peer: TextPeer) => [fullNameKey(peer.name), fullNameKey(peer.contact?.displayName)].filter(name => {
    if (!name || separate.has(name)) return false;
    const saved = directory.get(name) ?? [];
    return saved.length <= 1 && (!peer.contact || !saved.length || saved[0] === peer.contact);
  });
  const samePeer = (reported: TextPeer, saved: TextPeer, group: boolean) => {
    if (reported.contact && saved.contact && reported.contact !== saved.contact) return false;
    if (sharedPhone(reported, saved)) {
      const phone = capturedPhoneKey(reported.phones[0]);
      return saved.phones.every(other => capturedPhoneKey(other) === phone) ||
        !!reported.contact && phoneContact(saved.phones) === reported.contact;
    }
    // Keep a name-only direct match in the identity layer; it must not join browser history to an exact number.
    if (group ? reported.phones.length && saved.phones.length : reported.phones.length || saved.phones.length) return false;
    const otherNames = peerNames(saved);
    const name = peerNames(reported).find(name => otherNames.includes(name));
    if (!name) return false;
    return [[reported, saved], [saved, reported]].every(([reported, saved]) => {
      const contact = saved.contact ?? directory.get(name)?.[0];
      if (!reported.phones.length || !contact) return true;
      const phones = contact.addresses.filter(address => address.type === 'phone').map(address => address.value);
      return !phones.length || sharedPhone(reported, { ...saved, phones });
    });
  };
  const entriesByKey = new Map(context.entries.map(entry => [`${entry.chat.id}|${entry.key}`, entry]));
  const rawRows = context.muse.flatMap((source, sourceIndex) => {
    if (source.source !== 'text-messages') return [];
    const self = new Set(source.selfIds ?? []);
    const asOf = source.retrievedDay ?? dayOf(source.retrievedAt) ?? source.retrievedAt?.slice(0, 10) ?? null;
    return source.records.map((row, index) => {
      const ref = `muse|${sourceIndex}|${index}`, group = row.chatType === 'group';
      const title = group ? (row.groupName ?? row.chatName)?.trim() || null : null;
      const peers = row.participants.flatMap((participant, position) => {
        if (!participant.name && !participant.id && !participant.phone) return [];
        const phones = participant.phone ? [participant.phone] : [];
        const contact = phoneContact(phones) ?? undefined;
        const name = messagesPersonName(participant.name) ? participant.name : null;
        const serviceId = museTextServiceParticipant(participant);
        if (participant.id !== null && self.has(participant.id) ||
          !serviceId && owner.slot({ displayName: name, phones, ...(contact && !owner.contact(contact) && { isSelf: false }) })) {
          trace.self.add(`${ref}|${position}`);
          return [];
        }
        return [{ name, phones, contact, serviceId, phoneKey: phones.length ? capturedPhoneKey(phones[0]) : null, slot: `${ref}|${position}` }];
      });
      const multipleSlots = new Set(peers.filter((peer, position) => peer.contact &&
        peers.findIndex(other => other.contact === peer.contact) !== position).map(peer => peer.contact));
      const ambiguousDirect = !group && peers.length > 1;
      for (const peer of peers) if (ambiguousDirect || multipleSlots.has(peer.contact)) delete peer.contact;
      const reported = museContactAt(row);
      const sourceDay = reported?.slice(0, 10) ?? null;
      const datedWithOffset = reported && reported.length > 10;
      requireValue(datedWithOffset || !sourceDay || !asOf || sourceDay <= asOf, 'Reported latest date is after Muse retrieval.');
      const observedThrough = datedWithOffset && (!asOf || sourceDay > asOf) ? sourceDay : asOf;
      const anonymousSlots = row.participants.length - peers.length -
        row.participants.filter((_, position) => trace.self.has(`${ref}|${position}`)).length;
      const historical = row.museGroupRosters && new Set(row.museGroupRosters[0].positions.map(position => `${ref}|${position}`));
      // Match other sources on the winning capture's roster; older members only keep their own dates.
      const current = historical ? peers.filter(peer => historical.has(peer.slot)) : peers;
      const currentPhones = current.map(peer => peer.phoneKey);
      const currentAnonymous = historical ? row.museGroupRosters[0].positions.filter(position =>
        !trace.self.has(`${ref}|${position}`) && !peers.some(peer => peer.slot === `${ref}|${position}`)).length : anonymousSlots;
      const roster = !ambiguousDirect && !currentAnonymous ? musePhoneRoster(group, currentPhones, title) : null;
      const stableId = stableMuseTextChatId(row.reportedChatId);
      const rosters = row.museGroupRosters?.map(({ at, retrievedAt, retrievedDay, positions }) => ({
        at: museTextActivityDay(at, cutoff) ? at : null, snapshot: retrievedDay ?? retrievedAt.slice(0, 10),
        members: positions.map(position => `${ref}|${position}`), sourceLocalDay: true as const
      }));
      return { ref, sourceIndex, group, title, peers, anonymousSlots: currentAnonymous, currentPeers: current.length, roster, stableId,
        date: museTextActivityDay(reported, cutoff) ? reported : null, observedThrough, rosters, historical, chatName: row.chatName };
    });
  });
  type MuseTextRow = typeof rawRows[number];
  const byRoster = new Map<string, MuseTextRow[]>();
  for (const row of rawRows) {
    if (!row.roster) continue;
    const bucket = byRoster.get(row.roster) ?? [];
    bucket.push(row);
    byRoster.set(row.roster, bucket);
  }
  const projectRow = (members: MuseTextRow[]) => {
    // The first report anchors matching; every corroborated report keeps its members and their dated slots.
    const [row] = members;
    const { group } = row;
    const currentSlots = new Set(members.flatMap(other =>
      other.peers.filter(peer => !other.historical || other.historical.has(peer.slot)).map(peer => peer.slot)));
    // Numbered members dedupe by phone. A name-only member dedupes by full name across reports only when that name is
    // unique within its own report; namesakes and unnamed slots stay separate.
    const nameKey = (peer: MuseTextRow['peers'][number]) => peer.phoneKey === null && peer.name ? fullNameKey(peer.name) || null : null;
    const peerKeys = new Map(members.flatMap(other => other.peers.map(peer => {
      const name = nameKey(peer);
      const unique = name !== null && other.peers.filter(p => nameKey(p) === name).length === 1;
      return [peer, peer.phoneKey ?? (unique ? `name:${name}` : `slot:${peer.slot}`)] as const;
    })));
    const peerKey = (peer: MuseTextRow['peers'][number]) => peerKeys.get(peer)!;
    const memberPeers = [...row.peers];
    for (const other of members) for (const peer of other.peers)
      if (!memberPeers.some(known => peerKey(known) === peerKey(peer))) memberPeers.push(peer);
    const titles = [...new Set(members.flatMap(other => other.title ? [other.title] : []))].sort();
    const title = titles[0] ?? null;
    const date = newestMuseTextDate(members.map(other => other.date));
    const latest = date?.slice(0, 10) ?? null;
    const at = date && date.length > 10 ? date : undefined;
    const observedThrough = members.flatMap(other => other.observedThrough ? [other.observedThrough] : []).sort().at(-1) ?? null;
    const chatName = members.flatMap(other => other.chatName ? [other.chatName] : []).sort()[0];
    const peers = memberPeers.map(peer => {
      const copies = members.length === 1 ? [peer] : members.flatMap(other => other.peers.filter(p => peerKey(p) === peerKey(peer)));
      const names = [...new Set(copies.flatMap(copy => copy.name ? [copy.name] : []))].sort();
      const ambiguousName = new Set(names.map(fullNameKey).filter(Boolean)).size > 1;
      return { ...peer, name: names[0] ?? null, names, ambiguousName, slots: copies.map(copy => copy.slot) };
    });
    const candidates = browser.flatMap(saved => {
      if (group !== (saved.chat.kind === 'group')) return [];
      const matchesPeer = (peer: typeof peers[number], other: TextPeer) =>
        peer.slots.some(slot => currentSlots.has(slot)) &&
        !peer.serviceId && samePeer(peer.ambiguousName ? { ...peer, name: null } : peer, other, group);
      const pairs = new Map<typeof peers[number], TextPeer>();
      for (const peer of peers) {
        const candidates = saved.peers.filter(other => matchesPeer(peer, other));
        if (candidates.length === 1 && peers.filter(other => matchesPeer(other, candidates[0])).length === 1)
          pairs.set(peer, candidates[0]);
      }
      // Capture-local IDs are not cross-source evidence. Require a unique direct peer or a corroborated group roster.
      const byPhone = [...pairs].filter(([peer, other]) => sharedPhone(peer, other)).length;
      const sameTitle = !!title && titles.every(name => name === saved.title);
      const exactRoster = row.roster && saved.completeRoster &&
        (byPhone >= 2 || byPhone === 1 && sameTitle) && byPhone === row.currentPeers && byPhone === saved.peers.length;
      const phonePairs = new Set([...pairs].filter(([peer, other]) => sharedPhone(peer, other)).map(([, other]) => other));
      const paired = new Set(pairs.values());
      const hasUnnumberedSlot = saved.peers.some(peer => !peer.phones.length);
      const reportedSlots = row.currentPeers + row.anonymousSlots;
      // Disagreeing Details counts cannot corroborate an otherwise incomplete same-title match.
      const fitsCount = saved.maxPeers === undefined ||
        saved.maxPeers !== null && Math.max(reportedSlots, saved.peers.length) <= saved.maxPeers;
      const titleCorroborated = sameTitle &&
        hasUnnumberedSlot && fitsCount && (!saved.completeRoster || reportedSlots === saved.peers.length) &&
        saved.peers.every(peer => peer.phones.length ? phonePairs.has(peer) : !(peer.name || peer.contact) || paired.has(peer)) &&
        (byPhone >= 1 || pairs.size >= 2);
      const overlap = group ? exactRoster || titleCorroborated : peers.length === 1 && pairs.size === 1;
      return overlap ? [{ saved, pairs, byPhone }] : [];
    });
    const matches = !group && candidates.some(candidate => candidate.byPhone) ? candidates.filter(candidate => candidate.byPhone) : candidates;
    return { members, group, title, titles, latest, at, observedThrough, chatName, peers, matches };
  };
  const consumed = new Set<MuseTextRow>();
  const projected = rawRows.flatMap(row => {
    if (consumed.has(row)) return [];
    const bucket = byRoster.get(row.roster ?? '') ?? [row];
    // A roster can reconcile older captures with no stable ID, but cannot override distinct daily chat IDs.
    const stableIds = new Set(bucket.flatMap(other => other.stableId === null ? [] : [other.stableId]));
    const members = stableIds.size <= 1 && new Set(bucket.map(other => other.sourceIndex)).size === bucket.length ? bucket : [row];
    members.forEach(other => consumed.add(other));
    return [projectRow(members)];
  });
  type ProjectedTextRow = ReturnType<typeof projectRow>;
  const groupClaims = new Map<GraphChat, ProjectedTextRow[]>();
  for (const row of projected) if (row.group) for (const { saved } of row.matches) {
    const claims = groupClaims.get(saved.chat) ?? [];
    claims.push(row);
    groupClaims.set(saved.chat, claims);
  }
  const reconciled = new Map<ProjectedTextRow, ProjectedTextRow | null>();
  for (const [chat, claims] of groupClaims) {
    if (claims.length < 2 || claims.some(row => row.matches.length !== 1)) continue;
    const complete = claims.filter(row => row.members[0].roster);
    if (complete.length !== 1) continue;
    const [identified] = complete;
    const phones = new Set(identified.peers.map(peer => peer.phoneKey));
    const partials = claims.filter(row => row !== identified);
    if (!partials.every(({ members: [row], peers }) =>
      row.anonymousSlots > 0 && row.currentPeers + row.anonymousSlots === phones.size &&
      new Set(peers.map(peer => peer.phoneKey)).size === peers.length &&
      peers.every(peer => peer.phoneKey !== null && phones.has(peer.phoneKey)))) continue;
    const members = [...identified.members, ...partials.flatMap(row => row.members)];
    if (new Set(members.map(row => row.sourceIndex)).size !== members.length ||
      new Set(members.flatMap(row => row.stableId === null ? [] : [row.stableId])).size > 1) continue;
    // Reconcile only reports that independently name the same browser group, without guessing any slot's identity.
    const combined = projectRow(members);
    if (combined.matches.length !== 1 || combined.matches[0].saved.chat !== chat) continue;
    reconciled.set(identified, combined);
    for (const row of partials) reconciled.set(row, null);
  }
  const rows = projected.flatMap(row => {
    const replacement = reconciled.get(row);
    return replacement === null ? [] : [replacement ?? row];
  });
  const browserClaims = new Map<GraphChat, { total: number; byPhone: number }>();
  for (const { matches } of rows) for (const { saved, byPhone } of matches) {
    const claims = browserClaims.get(saved.chat) ?? { total: 0, byPhone: 0 };
    claims.total++;
    if (byPhone) claims.byPhone++;
    browserClaims.set(saved.chat, claims);
  }
  for (const { members, group, title, titles, latest, at, observedThrough, chatName, peers, matches } of rows) {
    const [candidate] = matches;
    const claims = candidate && browserClaims.get(candidate.saved.chat);
    const unique = claims && (!group && claims.byPhone ? candidate.byPhone > 0 && claims.byPhone === 1 : claims.total === 1);
    const match = matches.length === 1 && unique ? candidate : undefined;
    const chat: GraphChat = match?.saved.chat ?? { id: `c${chats.length + 1}`, platform: 'messages',
      kind: group ? 'group' : peers.length === 1 ? 'one-to-one' : 'text', label: '', members: [], latest: null, asOf: observedThrough,
      ...(group && { memberDatesUnknown: true }), ...(group && !peers.length && { membersKnown: false }) };
    chat.includesMuseTexts = true;
    if (latest) chat.museTextDate = at ?? latest;
    const browserLatest = match?.saved.eligibleLatest;
    const browserSnapshot = match?.saved.chat.asOf;
    if (latest && (!browserLatest || latest > browserLatest.day)) {
      if (browserLatest?.fromList) chat.browserListDay = browserLatest.day;
      chat.latest = latest;
      delete chat.latestFromList;
      chat.latestFromMuse = true;
      if (at) chat.latestMuseAt = at;
    } else if (browserLatest) {
      chat.latest = browserLatest.day;
      if (browserLatest.fromList) chat.latestFromList = true;
      else delete chat.latestFromList;
    }
    if (observedThrough && (!chat.asOf || observedThrough > chat.asOf)) chat.asOf = observedThrough;
    for (const member of members) trace.chats.set(member.ref, chat.id);
    if (!match) chats.push(chat);
    if (group && (!match || chat.unresolved || !match.saved.title && title)) {
      const names = peers.map(peer => peer.contact?.displayName ?? peer.name);
      chat.label = groupChatLabel(title, names);
      chat.initials = groupInitials(title, names);
      if (title) {
        context.namedGroupChats.add(chat.id);
        context.generatedGroupLabels.delete(chat.id);
      } else context.generatedGroupLabels.set(chat.id, { names });
      if (title || peers.length) delete chat.unresolved;
    }
    const otherNames = titles.filter(name => name !== chat.label);
    if (otherNames.length) chat.otherGroupNames = otherNames;
    if (peers.length) delete chat.membersKnown;
    const paired = new Set(match?.pairs.values());
    const browserKeys = new Set(match?.saved.peers.flatMap(peer => peer.key ? [peer.key] : []));
    const represented = new Set(match?.saved.peers.flatMap(peer => peer.key && !paired.has(peer) ? [peer.key] : []));
    for (const peer of peers) {
      const kept = match?.pairs.get(peer);
      if (!group && peers.length === 1 && peer.contact && (!kept?.contact || kept.contact === peer.contact))
        context.exactContactKeysByChat.set(chat.id, peer.contact.sourceKey);
      // An existing saved binding wins. Otherwise a unique exact phone may fill an unbound browser slot.
      let key = kept?.key;
      if (!kept?.contact && peer.contact) {
        const exact = addTextContact(context, chat, peer.contact, group ? 'memberPhone' : 'phone', peer.phones[0]);
        if (key) context.parent.set(key, exact);
        if (!group) {
          if (key) {
            textProjection.boundByPhone++;
            textProjection.unmatched--;
          }
          delete chat.unattributed;
          chat.label = peer.contact.displayName;
        }
        key = exact;
      } else if (!key) {
        key = `messages|${peer.slot}`;
        context.add(key, peer.name ?? peer.phones[0] ?? (group ? 'Member name unknown' : 'Text contact unknown'), 'messages', chat,
          group ? 'roster' : null, null);
        if (!peer.serviceId && !peer.ambiguousName && (group || peers.length === 1) && (peer.name || peer.phones.length))
          context.textNamePhones.set(key, peer.phones);
        if (!group && chat.kind === 'one-to-one') chat.unattributed = true;
      }
      const browserEntry = kept?.key && entriesByKey.get(`${chat.id}|${kept.key}`);
      if (kept) browserKeys.add(key);
      if (browserEntry && !kept.contact && !peer.contact) {
        if (!kept.name && peer.name) browserEntry.label = peer.name;
        if (!peer.ambiguousName && (peer.name || peer.phones.length))
          context.textNamePhones.set(key, [...new Set([...kept.phones, ...peer.phones])]);
      }
      if (kept && !kept.key && (chat.unlinkedMembers ?? 0) > 0) chat.unlinkedMembers--;
      represented.add(key);
      if (peer.names.length > 1) {
        chat.reportedTextNames ??= [];
        for (const name of peer.names) chat.reportedTextNames.push([key, name]);
      }
      for (const slot of peer.slots) trace.entries.set(slot, key);
    }
    if (members.some(member => member.rosters)) {
      delete chat.memberDatesUnknown;
      const rosters = members.flatMap(member => member.rosters ?? [{ at: member.date, snapshot: member.observedThrough,
        members: member.peers.map(peer => peer.slot), sourceLocalDay: true as const }]);
      if (browserLatest) {
        const slots = [...browserKeys].map((key, index) => {
          const slot = `muse-browser|${chat.id}|${index}`;
          trace.entries.set(slot, key);
          return slot;
        });
        rosters.push({ at: browserLatest.day, snapshot: browserSnapshot, members: slots, sourceLocalDay: true });
      }
      context.textGroupRosters.set(chat.id, rosters);
    }
    const completeBrowserCount = match?.saved.completeRoster ? match.saved.peers.length : null;
    const maxPeers = match?.saved.maxPeers ?? completeBrowserCount;
    // Unknown Muse slots are not new people; only a corroborated complete browser roster resolves the count.
    if (group && members[0].anonymousSlots && completeBrowserCount === null) chat.unlinkedMembers = null;
    else if (group && (members[0].roster || members[0].anonymousSlots) &&
      typeof maxPeers === 'number' && (chat.unlinkedMembers ?? 0) > 0)
      chat.unlinkedMembers = Math.min(chat.unlinkedMembers, Math.max(0, maxPeers - represented.size));
    if (!chat.label) chat.label = chatName ?? peers[0]?.name ?? `Text conversation ${chats.length}`;
  }
}

// A title is only a fallback for a missing roster. Add correspondence to the resolved Sheet person
// after identity joins, so title text cannot combine other source accounts or create a namesake node.
function linkMessagesTitleGroups(context: ConnectionContext, groups: MessagesTitleGroup[], owner: ReturnType<typeof messagesOwner>) {
  const joins: MessagesTitleNameJoin[] = [];
  if (!groups.length) return;
  const { phoneContact, groupMembers: stats } = context;
  const sheet = (context.contacts ?? []).filter(contact => contact.sheet);
  if (!sheet.length) return;
  const names = indexContactNames(sheet, context.sheetAliasNames, fullNameKey);
  const byToken = new Map<string, Set<string>>();
  for (const name of names.keys()) for (const token of name.split(' ')) {
    const keys = byToken.get(token) ?? new Set<string>();
    keys.add(name);
    byToken.set(token, keys);
  }
  const ownerLabels = [...owner.names, ...owner.capturedSelfNames, ...sheet.filter(owner.contact).flatMap(contact =>
    [contact.displayName, ...context.sheetAliasNames.get(contact) ?? []])];
  const ownerNames = new Set(ownerLabels.map(fullNameKey).filter(Boolean));
  const ownerAliases = new Set(ownerLabels.map(comparableName).filter(Boolean));
  const excluded = new Set([...(context.selfLinks?.separateNames ?? []), ...(context.selfLinks?.hiddenNames ?? []),
    ...(context.selfLinks?.businessNames ?? []), ...context.nameMatches.keptApart].map(fullNameKey).filter(Boolean));
  const rejections = context.peopleLinks?.rejections ?? [];
  const rejected = new Set(rejections.filter(row => !row.accounts).map(row => row.contact));
  const rejectedTitles = new Set(rejections.filter(row => row.accounts?.length === 1)
    .map(row => JSON.stringify([row.accounts[0], row.contact])));
  const rootsByContact = new Map<SavedContact, string[]>();
  const conflictingRoots = new Set<SavedContact>();
  for (const [root, contacts] of contactsByConnectionRoot(context)) {
    if (contacts.size !== 1) {
      for (const contact of contacts) conflictingRoots.add(contact);
      continue;
    }
    const [contact] = contacts;
    rootsByContact.set(contact, [...rootsByContact.get(contact) ?? [], root]);
  }
  type Slot = { slot: string; self?: true; phone?: string; contact?: SavedContact; reason?: MessagesGroupLinkGap;
    review?: Omit<MessagesTitleNameJoin, 'chatId'> };
  for (const { chat, thread } of groups) {
    const labels = chat.label.split(',');
    if (thread.detailsParticipantCount !== undefined && thread.detailsParticipantCount !== labels.length) continue;
    const slots = labels.map((part, index): Slot | null => {
      const label = part.trim(), slot = `title:${index}`, comparable = comparableName(label);
      const phone = capturedPhoneKey(label);
      if (phone) {
        if (owner.slot({ phones: [phone] })) return { slot, self: true };
        const contact = phoneContact([phone]);
        return contact?.sheet ? { slot, phone, contact } : { slot, phone, reason: phoneLinkGap([phone], phoneContact) };
      }
      const name = fullNameKey(label), alias = fullNameKey(context.aliases.get(comparable)?.as);
      if (ownerAliases.has(comparable) || ownerNames.has(name)) return { slot, self: true };
      if (!name && !alias) return null;
      const exactNames = [...names.get(name) ?? [], ...names.get(alias) ?? []];
      const candidates = new Set(exactNames.length ? exactNames :
        [...new Set((alias ?? name).split(' ').flatMap(token => [...byToken.get(token) ?? []]))]
          .flatMap(key => obviousNameMatch(alias ?? name, key) ? names.get(key) : []));
      // The capture does not say whether a title was generated or typed. Every name must have
      // directory or owner evidence; comma punctuation alone is not evidence of a participant list.
      if (!candidates.size) return null;
      if (candidates.size !== 1) return { slot, reason: 'namesake' as const };
      const [contact] = candidates, savedName = fullNameKey(contact.displayName);
      if (owner.contact(contact)) return { slot, self: true };
      if (excluded.has(name) || excluded.has(savedName) || contact.business || rejected.has(contact.sourceKey) ||
        context.nameGuards.has(name) || context.nameGuards.has(alias) || context.nameGuards.has(savedName))
        return { slot, reason: 'name-kept-separate' };
      const account = hashJSON(['messages', 'title-name', thread.scope, thread.sourceThreadUiId ?? thread.threadUiId, slot, comparable]);
      const match = [savedName, ...context.sheetAliasNames.get(contact) ?? []]
        .map(key => obviousNameMatch(alias ?? name, key)).find(Boolean);
      return { slot, contact, review: { account, contactKey: contact.sourceKey, label,
        reason: match ?? 'same-name' } };
    });
    if (slots.some(slot => slot === null)) continue;
    const counts = new Map<SavedContact, { phones: number; names: number }>();
    for (const { contact, phone } of slots) {
      if (!contact) continue;
      const count = counts.get(contact) ?? { phones: 0, names: 0 };
      if (phone) count.phones++; else count.names++;
      counts.set(contact, count);
    }
    let linked = 0;
    let unresolved = 0;
    for (const { slot, self, contact, phone, reason, review } of slots) {
      if (self) continue;
      const roots = rootsByContact.get(contact) ?? [];
      const count = counts.get(contact);
      const duplicate = count && (phone ? count.phones > 1 : count.phones > 0 || count.names > 1);
      const rejectedTitle = review && rejectedTitles.has(JSON.stringify([review.account, review.contactKey]));
      const gap = reason ?? (duplicate ? 'duplicate-participant' : roots.length > 1 || conflictingRoots.has(contact) ? 'namesake' :
        rejectedTitle ? 'name-kept-separate' : null);
      if (gap) {
        recordGroupLinkGap(stats, chat.id, slot, gap);
        unresolved++;
        continue;
      }
      const key = roots[0] ?? `messages|title-contact|${contact.sourceKey}`;
      if (!roots.length) {
        rootsByContact.set(contact, [key]);
        context.sheetAnchors.set(key, contact.sourceKey);
        context.businessKeys.set(key, JSON.stringify(['messages', contact.sourceKey]));
        if (contact.business) context.businessAnchors.add(key);
      }
      context.add(key, contact.displayName, 'messages', chat, 'memberTitle', null, null, null, contact.displayName);
      const rosterKey = messagesRosterKey(thread.scope, thread.sourceThreadUiId ?? thread.threadUiId, slot);
      context.messagesRoster.set(rosterKey, { entryKey: key, chatId: chat.id });
      linked++;
      if (phone) stats.linkedByPhone++;
      else if (review) {
        joins.push({ ...review, chatId: chat.id });
        stats.linkedByTitleName = (stats.linkedByTitleName ?? 0) + 1;
        context.nameMatchedChats.set(key, [...context.nameMatchedChats.get(key) ?? [], chat.id]);
      }
    }
    if (linked) {
      delete chat.membersKnown;
      chat.unlinkedMembers = unresolved ? null : 0;
      if (!unresolved) stats.uncounted--;
    }
  }
  return joins;
}

function collectGmailEntries(context: ConnectionContext) {
  const { gmail, contacts, contactFor, selfLinks, gmailNames, dayOf, headerNames, chats, add, contactCards } = context;
  let { gmailHidden } = context;
  if (gmail) {
    // A saved contact names an address only when every contact listing that mailbox has the same name; addresses saved under
    // the owner's own name are the owner's.
    const named = new Map<string, Map<string, string>>();
    const providerContacts = contacts?.some(contact => contact.idKind === 'provider');
    const contactAddressKey = providerContacts ? context.contactEmailKey : mailboxKey;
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
      if (context.mailboxReviewRefs.has(memberRef({ source: 'gmail', address }))) return null;
      if (providerContacts) {
        const exact = contactFor('email', address);
        const label = exact?.displayName?.trim();
        return comparableName(label) && !label.includes('@') && label !== address.split('@')[0] ?
          [comparableName(exact.displayName), exact.displayName] : null;
      }
      const names = named.get(contactAddressKey(address) ?? '');
      return names?.size === 1 ? [...names][0] : null;
    };
    const ownMailboxes = context.contactEmailKey === mailboxKey ?
      new Set([gmail.account, ...(selfLinks?.ownerAddresses ?? [])].filter(Boolean).map(mailboxKey)) : null;
    const ownContact = [...new Set(gmail.observations.flatMap(row => [row.from, ...row.to, ...row.cc, ...(row.bcc ?? [])])
      .filter((address): address is string => address !== null))]
      .filter(address => ownMailboxes?.has(mailboxKey(address)) || context.mergedOwner && contactFor('email', address) === context.mergedOwner ||
        selfLinks?.ownerName !== undefined && contactOf(address)?.[0] === selfLinks.ownerName);
    context.gmailDirect.mailboxConflicts = gmailMailboxConflicts(contacts);
    const people = gmailPeople(gmail, [...selfLinks?.ownerAddresses ?? [], ...ownContact], gmailMailboxKey(context.gmailDirect.mailboxConflicts));
    // Addresses no saved contact names take their Google name: Contacts, the latest header display name, then Other contacts.
    const googleNames = gmailAddressNames(gmail, gmailNames);
    context.addressNames = new Map([...googleNames].map(([address, found]) => [address, found.name]));
    for (const address of people.correspondents) {
      // Conflicting Contacts names are still Contacts evidence, not permission to choose a Gmail name.
      if (named.has(contactAddressKey(address))) {
        context.fieldTrace.savedNamed.add(`gmail|${address}`);
        continue;
      }
      const found = googleNames.get(emailKey(address));
      if (found) headerNames.set(address, found.name);
    }
    const asOf = gmail.coverage.end === null ? null : dayOf(new Date(Date.parse(gmail.coverage.end) - 1).toISOString());
    gmailHidden = people.hiddenAddresses;
    context.gmailDirect.owner = people.owner;
    context.gmailDirect.correspondents = people.correspondents;
    const reviewAccounts = context.reviewAccounts, members = new Map<string, ChartMember>();
    people.threads.forEach((thread, index) => {
      const kind = thread.direct ? 'one-to-one' : 'shared-email';
      const chat: GraphChat = { id: `c${chats.length + 1}`, platform: 'gmail', kind, latest: thread.latest, asOf, members: [],
        label: kind === 'shared-email' ? groupChatLabel(null, thread.people.map(address => contactOf(address)?.[1] ?? headerNames.get(address) ?? address)) :
          `Email ${index + 1}` };
      chats.push(chat);
      if (kind === 'shared-email') context.generatedGroupLabels.set(chat.id,
        { names: thread.people.map(address => contactOf(address)?.[1] ?? headerNames.get(address) ?? address) });
      // Direct and shared threads can have the same visible correspondents.
      context.fieldTrace.chats.set(thread.key, chat.id);
      context.activityDatesByChat.set(chat.id, thread.dates);
      for (const address of thread.people) {
        if (thread.direct && (thread.people.length === 1 || !context.gmailDirect.chats.has(address)))
          context.gmailDirect.chats.set(address, chat.id);
        let member = members.get(address);
        if (!member) {
          member = { source: 'gmail', address };
          members.set(address, member);
          reviewAccounts?.set(member, reviewAccountKey(member));
        }
        context.fieldTrace.entries.set(`gmail|${address}`, `gmail|${address}`);
        const contact = contactOf(address)?.[1], google = contact ? undefined : headerNames.get(address);
        add(`gmail|${address}`, contact ?? google ?? address, 'gmail', chat, contact ? 'contact' : 'address', null,
          member, address, contact, google);
      }
    });
    // A unique Sheet address can identify a contact even when the contact has no display name.
    const shown = [...new Set(people.threads.flatMap(thread => thread.people))].filter(address =>
      !context.mailboxReviewRefs.has(memberRef({ source: 'gmail', address })) &&
      (context.contactEmailKey === mailboxKey ? contactFor('email', address)?.sheet : contactOf(address)));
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
    const shownByEmail = providerContacts && contactAddressKey !== mailboxKey ? indexShown(contactAddressKey) : null;
    const shownByMailbox = indexShown(mailboxKey);
    for (const contact of contacts ?? []) {
      const provider = contact.idKind === 'provider';
      const contactKey = provider ? contactAddressKey : mailboxKey;
      const shownIndex = provider && shownByEmail ? shownByEmail : shownByMailbox;
      const keys = new Set(contact.addresses.filter(a => a.type === 'email').map(a => contactKey(a.value)).filter(Boolean));
      const cards = new Map<string, string[]>();
      for (const order of [...keys].flatMap(key => shownIndex.get(key) ?? []).sort((a, b) => a - b)) {
        const address = shown[order];
        const alias = context.sheetAliasAddresses.get(contact)?.get(`email:${mailboxKey(address)}`);
        const original = alias?.sourceKey ?? contact.sourceKey;
        const card = cards.get(original) ?? [];
        card.push(`gmail|${address}`);
        cards.set(original, card);
      }
      for (const [original, card] of cards) {
        const text = context.textContactKeys.get(contact)?.get(original);
        if (text) card.push(text);
        if (card.length > 1) contactCards.push(card);
      }
    }
  }
  context.gmailHidden = gmailHidden;
}

type ReviewedPerson = NonNullable<ConnectionOptions['peopleLinks']>['people'][number];
type ConflictingPerson = (person: ReviewedPerson) => void;
interface ReviewConflicts {
  retainedPhoneAccounts?: ReadonlySet<string>;
  onSheetConflict?: ConflictingPerson;
  onMailboxConflict?: ConflictingPerson;
  onOwnerPhoneConflict?: ConflictingPerson;
}

function entryHasOwnerPhone(phones: ReadonlySet<string>, entry: ConnectionContext['entries'][number]) {
  return entry.platform !== 'groupme' && hasOwnerPhone(phones, entry.name);
}

function joinConfirmedPeople(context: ConnectionContext,
  { retainedPhoneAccounts, onSheetConflict, onMailboxConflict, onOwnerPhoneConflict }: ReviewConflicts = {}) {
  const { entries, peopleLinks, contacts, parent, find, personOf, contactCards } = context;
  // Join confirmed identities without using display photos as identity evidence. Preserve legacy Facebook pairing conflicts.
  const byRef = new Map(entries.flatMap(e => e.member ? [[memberRef(e.member), e] as const] : []));
  const byAccount = new Map<string, typeof entries>();
  if (peopleLinks?.stableReview) for (const entry of entries) {
    for (const account of [context.reviewAccounts.get(entry.member), context.priorNativeReviewAccounts.get(entry.member)]) {
      if (!account) continue;
      const matches = byAccount.get(account) ?? [];
      matches.push(entry);
      byAccount.set(account, matches);
    }
  }
  const workspaceReview = peopleLinks?.stableReview || peopleLinks?.reviewEvidenceDigest !== undefined;
  const addressOwners = workspaceReview || onSheetConflict ?
    exactAddressOwners(contacts ?? [], context.contactEmailKey) : null;
  const literalOwners = onMailboxConflict && context.contactEmailKey === mailboxKey && workspaceReview ?
    exactAddressOwners(contacts ?? []) : null;
  const ownerAddresses = [...(context.selfLinks?.ownerAddresses ?? []), ...context.gmailDirect.owner];
  const ownerPhones = messagesOwnerPhones(context.observations?.threads);
  const owner = { emails: new Set(ownerAddresses.map(mailboxKey)), phones: ownerPhones };
  const literalGmail = onMailboxConflict && context.gmail && (() => {
    const ownerName = context.selfLinks?.ownerName;
    const lookup = contactLookup(contacts ?? [], emailKey);
    const namedOwners = ownerName === undefined ? [] : [...context.gmailDirect.owner].filter(address =>
      comparableName(lookup('email', address)?.displayName) === ownerName);
    return gmailPeople(context.gmail, [...context.selfLinks?.ownerAddresses ?? [], ...namedOwners], address => address);
  })();
  const gmailOwner = gmailParticipants(context.gmailDirect.owner, gmailMailboxKey(context.gmailDirect.mailboxConflicts));
  const literalOwnerAddresses = [...(context.selfLinks?.ownerAddresses ?? []), ...literalGmail?.owner ?? []];
  const literalOwner = { emails: new Set(literalOwnerAddresses.map(emailKey)), phones: ownerPhones, keyOfEmail: emailKey };
  const people = peopleLinks?.people ?? [];
  const phoneOwnerRoots = new Set(people.length && ownerPhones.size ? entries.flatMap(entry => {
    const account = context.reviewAccounts?.get(entry.member);
    return (entryHasOwnerPhone(ownerPhones, entry) || account && retainedPhoneAccounts?.has(account)) ? [find(entry.key)] : [];
  }) : []);
  const contactsBySource = new Map((contacts ?? []).map(contact => [contact.sourceKey, contact]));
  const contactForKey = (key: string) =>
    (peopleLinks?.stableReview ? context.sheetAliases?.get(key)?.contact : undefined) ?? contactsBySource.get(key);
  const reviewOrigins = new Map<string, Set<string>>();
  const isNativeOwner = (entry: typeof entries[number] | undefined) =>
    entry?.platform !== 'gmail' && !!entry?.name && owner.emails.has(mailboxKey(entry.name));
  function joinPerson(person: typeof people[number], detectMailboxOnly = false) {
    const holdOwnerPhone = () => {
      if (!detectMailboxOnly) {
        requireValue(onOwnerPhoneConflict, 'A confirmed person includes one of your own phone entries.');
        onOwnerPhoneConflict(person);
      }
      return false;
    };
    const stableEntries = person.identity?.accounts.flatMap(account => byAccount.get(account) ?? []);
    if (phoneOwnerRoots.size) {
      const sourceEntries = stableEntries ?? person.members.flatMap(member => {
        if (member.source === 'google-contacts') return [];
        const entry = byRef.get(memberRef(member));
        return entry ? [entry] : [];
      });
      if (sourceEntries.some(entry => phoneOwnerRoots.has(find(entry.key)))) return holdOwnerPhone();
    }
    const anchor = person.members.find(member => member.source === 'google-contacts');
    const contact = anchor && contactForKey(anchor.sourceKey);
    const anchorKey = contact?.sourceKey;
    const mergedReview = peopleLinks?.stableReview && context.sheetAliasNames.has(contact);
    const reviewed = workspaceReview && person.carriedLegacy !== true;
    const reviewedAnchor = reviewed || peopleLinks?.stableReview;
    const hold = () => {
      requireValue(onSheetConflict, 'A saved link no longer matches its source accounts.');
      onSheetConflict(person);
      return false;
    };
    if (detectMailboxOnly && person.members.some(member => {
      if (member.source === 'google-contacts') return false;
      const entry = byRef.get(memberRef(member));
      return isNativeOwner(entry) && !literalOwner.emails.has(emailKey(entry.name));
    })) return true;
    if (detectMailboxOnly && (!anchor || !reviewedAnchor)) return false;
    if (reviewedAnchor && anchor) {
      const target = contact;
      const allowed = target && target !== context.mergedOwner &&
        reviewContactAllowed(target, context.selfLinks?.ownerName, context.hiddenNames, owner);
      if (!allowed && detectMailboxOnly && target !== context.mergedOwner && target?.displayName === person.displayName &&
        reviewContactAllowed(target, context.selfLinks?.ownerName, context.hiddenNames, literalOwner)) return true;
      if (!allowed && peopleLinks?.stableReview && onSheetConflict) return detectMailboxOnly ? false : hold();
      requireValue(allowed, 'A dashboard link needs a visible, non-owner Sheet contact.');
      if (detectMailboxOnly && person.members.some(member => member.source === 'gmail' &&
        gmailOwner.isOwner(member.address) && literalGmail?.correspondents.has(member.address))) return true;
    }
    if (person.identity && (person.identity.accounts.some(account => !byAccount.has(account)) || stableEntries.some(isNativeOwner)))
      return detectMailboxOnly ? false : hold();
    const legacyEntries = stableEntries && person.carriedLegacy ? new Set(stableEntries) : null;
    const roots = [...new Set(person.members.flatMap(member => {
      if (member.source === 'google-contacts') {
        const contact = contactForKey(member.sourceKey);
        requireValue(contact && (contact.displayName === person.displayName ||
          context.sheetAliases?.get(member.sourceKey)?.name === person.displayName && peopleLinks?.stableReview),
          'A confirmed contact link no longer matches the selected contact snapshot.');
        // Validate approvals against their original row before combining the survivor's independent links.
        if (mergedReview) return [...reviewOrigins.get(member.sourceKey) ?? []].map(find);
        const textKey = context.textContactKeys.get(contact)?.get(contact.sourceKey);
        return entries.filter(entry => {
          if (entry.key === textKey || context.sheetAnchors.get(find(entry.key)) === member.sourceKey) return true;
          return exactContactForEntry(context, entry)?.sourceKey === member.sourceKey;
        }).map(entry => find(entry.key));
      }
      const entry = byRef.get(memberRef(member));
      // Preserve the legacy join's root when its original member still belongs to a verified account.
      if (stableEntries) return legacyEntries?.has(entry) ? [find(entry.key)] : [];
      requireValue(!isNativeOwner(entry), 'A confirmed person includes one of your own entries.');
      if (member.source === 'groupme' || member.source === 'whatsapp') {
        requireValue(entry, member.source === 'groupme' ?
          'A confirmed GroupMe user ID no longer matches a GroupMe participant, or is your own ID.' :
          'A confirmed WhatsApp identity no longer matches a participant, or is your own.');
        return [find(entry.key)];
      }
      const sourceName = entry?.member && 'participantName' in entry.member ? entry.member.participantName : entry?.name;
      requireValue(entry && (member.source === 'gmail' || sourceName === member.participantName),
        'A confirmed person no longer matches its entries, or includes one of your own entries.');
      return [find(entry.key)];
    }).concat(stableEntries?.map(entry => find(entry.key)) ?? []))];
    requireValue(roots.length > 0, 'Confirmed people need a visible source entry.');
    if (roots.some(root => phoneOwnerRoots.has(root))) return holdOwnerPhone();
    // GroupMe members bind by user ID alone, so two of them must never merge participants of one chat even without an anchor.
    if (person.members.some(member => member.source === 'google-contacts' || member.source === 'groupme' || member.source === 'whatsapp')) {
      const rootsInChat = new Map<string, Set<string>>();
      const profiles = new Map<Platform, Set<string>>();
      const photos = new Set<string>();
      let conflictingAddress = false, conflictingLiteral = false;
      for (const entry of entries) {
        const root = find(entry.key);
        if (!roots.includes(root)) continue;
        if (entry.photo) photos.add(entry.photo.file);
        if (anchor && entry.member) {
          if ((reviewedAnchor || onSheetConflict && !peopleLinks?.stableReview) && entry.platform !== 'groupme') {
            const address = entry.member?.source === 'whatsapp' ? entry.member.phone : entry.name;
            const owners = addressOwners.get(observedAddress(address, context.contactEmailKey));
            if (owners && !owners.has(anchorKey) && (reviewedAnchor || owners.size === 1)) conflictingAddress = true;
            const literal = literalOwners?.get(observedAddress(address));
            if (literal && !literal.has(anchorKey)) conflictingLiteral = true;
          }
          if (reviewed && entry.profile === 'reported') {
            const keys = profiles.get(entry.platform) ?? new Set<string>();
            keys.add(entry.key);
            profiles.set(entry.platform, keys);
          }
        }
        if (entry.platform !== 'messenger' && entry.platform !== 'instagram' && entry.platform !== 'groupme' && entry.platform !== 'whatsapp') continue;
        const participants = rootsInChat.get(entry.chat.id) ?? new Set<string>();
        participants.add(root);
        rootsInChat.set(entry.chat.id, participants);
      }
      const distinctSlots = [...rootsInChat.values()].every(participants => participants.size <= 1);
      const distinctProfiles = [...profiles.values()].every(keys => keys.size <= 1);
      if (detectMailboxOnly) return conflictingAddress && !conflictingLiteral &&
        distinctSlots && distinctProfiles && photos.size <= 1;
      if (anchor && onSheetConflict && (conflictingAddress || !distinctSlots || !distinctProfiles || photos.size > 1)) {
        onSheetConflict(person);
        return false;
      }
      requireValue(!conflictingAddress, 'Exact email or phone points to a different contact.');
      requireValue(distinctSlots,
        'A confirmed contact anchor would join different participants in one chat.');
      requireValue(distinctProfiles,
        'A dashboard link would join different saved profile IDs on one platform.');
      requireValue(photos.size <= 1, 'A confirmed person joins entries with different photos.');
    }
    const sharedRoot = roots.some(root => personOf.has(root) &&
      !(peopleLinks?.stableReview && anchorKey && context.sheetAnchors.get(root) === anchorKey));
    if (sharedRoot && peopleLinks?.stableReview && onSheetConflict) return hold();
    requireValue(!sharedRoot, 'Two confirmed people share an entry.');
    const sheetKeys = new Set(person.members.flatMap(member => {
      const row = member.source === 'google-contacts' && contactForKey(member.sourceKey);
      return row && row.sheet ? [row.sourceKey] : [];
    }));
    requireValue(sheetKeys.size <= 1, 'Confirmed links would collapse distinct Sheet Contact IDs.');
    roots.slice(1).forEach(root => { parent.set(root, roots[0]); personOf.delete(root); });
    personOf.set(roots[0], mergedReview ? contact.displayName : person.displayName);
    if (sheetKeys.size) context.sheetAnchors.set(roots[0], [...sheetKeys][0]);
    if (mergedReview) {
      const prior = reviewOrigins.get(anchor.sourceKey) ?? new Set<string>();
      prior.add(roots[0]);
      reviewOrigins.set(anchor.sourceKey, prior);
      context.reviewedSheetOrigins.set(roots[0], anchor.sourceKey);
    }
    if (contact) {
      context.contactAnchors.set(roots[0], contact);
      for (const original of context.originalPeople?.get(person) ?? []) {
        const row = original.members.find(member => member.source === 'google-contacts');
        if (context.hiddenNames.has(comparableName(original.displayName))) context.mergedHiddenRoots.add(roots[0]);
        if (row && !context.reviewedSheetOrigins.has(roots[0])) context.reviewedSheetOrigins.set(roots[0], row.sourceKey);
      }
      if (contact.business) context.businessAnchors.add(roots[0]);
      if (contact.sheet && reviewed) {
        context.reviewedSheetRoots.set(roots[0], contact.sourceKey);
        const names = new Set([comparableName(contact.displayName)]);
        for (const member of person.members) {
          const entry = byRef.get(memberRef(member));
          const name = entry && comparableName(entryName(entry));
          if (name) names.add(name);
        }
        if (names.size > 1)
          context.confirmedSheetNames.set(contact, new Set([...context.confirmedSheetNames.get(contact) ?? [], ...names]));
      }
    }
    return false;
  }
  // Classify old approvals against the same evidence, before one approval can change another one's roots.
  const held = new Set(onMailboxConflict ? people.filter(person => joinPerson(person, true)) : []);
  if (held.size) {
    for (const person of held) onMailboxConflict(person);
    return held;
  }
  for (const person of people) joinPerson(person);
  for (const card of contactCards) {
    const roots = [...new Set(card.map(find))], named = roots.filter(root => personOf.has(root)).map(root => personOf.get(root));
    if (roots.length < 2 || named.length > 1) continue;
    roots.slice(1).forEach(root => { parent.set(root, roots[0]); personOf.delete(root); });
    if (named.length) personOf.set(roots[0], named[0]);
  }
}

function entryName(entry: ConnectionContext['entries'][number]) {
  return entry.contactName ?? entry.gmailName ?? entry.name;
}

function observedNameKeys(context: ConnectionContext, entry: ConnectionContext['entries'][number], originalName?: string | null) {
  const observed = entry.platform !== 'whatsapp' && context.textNamePhones.has(entry.key) ? entry.label : entry.name;
  return [originalName ?? entryName(entry), observed].map(comparableName).filter(Boolean);
}

const nameInferencePhoneKey = (value: string) => capturedPhoneKey(value) ?? value.replace(/\D/g, '');

// Even invalid digits from a self-marked slot can block a name join; they never identify the owner.
const nameJoinBlockedPhones = (threads: TextObservations['threads']) =>
  new Set(messagesSelfParticipants(threads).flatMap(row => row.phones.map(nameInferencePhoneKey)).filter(Boolean));

function savedAddressKeys(contact: Pick<SavedContact, 'addresses'> | null | undefined) {
  return new Set((contact?.addresses ?? []).flatMap(({ type, value }) => {
    const key = type === 'phone' ? nameInferencePhoneKey(value) :
      type === 'email' ? mailboxKey(value) : null;
    return key ? [`${type}:${key}`] : [];
  }));
}

function entryAddressKeys(context: ConnectionContext, entry: ConnectionContext['entries'][number]) {
  const keys: string[] = [];
  const address = entry.platform === 'groupme' ? null : observedAddress(entry.name, mailboxKey, capturedPhoneKey) ??
    (entry.platform === 'messages' && entry.name ? `phone:${nameInferencePhoneKey(entry.name)}` : null);
  if (address) keys.push(address);
  for (const phone of context.textNamePhones.get(entry.key) ?? []) {
    const key = capturedPhoneKey(phone);
    if (key) keys.push(`phone:${key}`);
  }
  return keys;
}

function originalSheetAlias(context: ConnectionContext, entry: ConnectionContext['entries'][number], contact: SavedContact | undefined) {
  if (entry.platform === 'messages') {
    const origins = context.memberSheetOrigins.get(entry.key);
    return origins?.size === 1 ? context.sheetAliases?.get([...origins][0]) : undefined;
  }
  const addresses = context.sheetAliasAddresses.get(contact);
  if (!addresses?.size) return undefined;
  const matches = new Set(entryAddressKeys(context, entry).filter(key => addresses.has(key)).map(key => addresses.get(key)));
  return matches.size === 1 ? [...matches][0] ?? undefined : undefined;
}

function sheetOriginsByRoot(context: ConnectionContext) {
  const origins = new Map<string, Set<string>>();
  const add = (key: string, sourceKey: string) => {
    const root = context.find(key);
    const keys = origins.get(root) ?? new Set<string>();
    keys.add(sourceKey);
    origins.set(root, keys);
  };
  for (const [key, sourceKey] of context.reviewedSheetOrigins) add(key, sourceKey);
  for (const [key, sources] of context.memberSheetOrigins) for (const source of sources) add(key, source);
  for (const entry of context.entries) {
    if (context.memberSheetOrigins.has(entry.key)) continue;
    const contact = exactContactForEntry(context, entry);
    if (!context.sheetAliasNames.has(contact)) continue;
    add(entry.key, originalSheetAlias(context, entry, contact)?.sourceKey ?? contact.sourceKey);
  }
  return origins;
}

// Both sides have an email (or phone) and none of them match: evidence of two different people.
// A display name that shortens the saved name, or is an obvious variant of it, names the same person.
function sameNameVariant(label: string, saved: string) {
  const shown = fullNameKey(label) ?? comparableName(label), name = fullNameKey(saved) ?? comparableName(saved);
  if (!shown || !name || shown === name || obviousNameMatch(shown, name) || obviousNameMatch(name, shown)) return true;
  const tokens = name.split(' '), own = shown.split(' ');
  if (own.every(token => tokens.includes(token))) return true;
  return own.length === 1 && tokens.length > 1 && !!obviousNameMatch(`${shown} ${tokens.at(-1)}`, name);
}

function addressConflict(left: Iterable<string>, right: Iterable<string>): NameSeparation | null {
  const a = [...left], b = new Set(right);
  for (const type of ['email', 'phone'] as const) {
    const keys = a.filter(value => value.startsWith(`${type}:`));
    if (keys.length && [...b].some(value => value.startsWith(`${type}:`)) && !keys.some(value => b.has(value)))
      return `conflicting-${type}`;
  }
  return null;
}

// Browser-side combine guards compare these digests instead of raw addresses.
function addressDigests(keys: Iterable<string>) {
  return [...new Set([...keys].map(key => `${key.slice(0, key.indexOf(':'))}:${hashJSON(['heartbeat-address-v1', key]).slice(0, 16)}`))];
}

function membersKey(entries: ConnectionContext['entries']) {
  return memberGroupKey(entries.flatMap(entry => entry.member ? [memberRef(entry.member)] : []));
}

function accountsAt(context: ConnectionContext, entries: ConnectionContext['entries']) {
  return new Set(entries.flatMap(entry => {
    const account = entry.member && context.reviewAccounts?.get(entry.member);
    return account ? [account] : [];
  }));
}

// Earlier native-thread accounts of an Instagram DM that now has a stabler account; a rejection saved under one still
// names that account, unless it now belongs to more than one.
function reviewRejectionAliases(context: ConnectionContext) {
  const aliases = new Map<string, string | null>();
  for (const [member, account] of context.reviewAccounts ?? []) {
    for (const alias of [context.priorNativeReviewAccounts.get(member), ...context.nativeThreadRejectionAliases.get(member) ?? []]) {
      if (!alias || alias === account) continue;
      const previous = aliases.get(alias);
      aliases.set(alias, previous === undefined || previous === account ? account : null);
    }
  }
  return aliases;
}

function rejectionRoots(context: ConnectionContext, entriesByRoot: Map<string, ConnectionContext['entries']>) {
  const byPerson = new Map<string, string>();
  const byAccount = new Map<string, Set<string>>();
  const phoneLessGroups = new Map<string, Map<string, Set<string>>>();
  const contactsByKey = new Map((context.contacts ?? []).filter(contact => contact.sheet).map(contact => [contact.sourceKey, contact]));
  const phoneLessGroupName = ({ member, chat, name }: ConnectionContext['entries'][number]) =>
    member?.source === 'whatsapp' && !member.phone && chat.kind === 'group' ? fullNameKey(name) : null;
  for (const [root, entries] of entriesByRoot) {
    byPerson.set(membersKey(entries), root);
    const accounts = new Set([...accountsAt(context, entries),
      ...entries.flatMap(({ member }) => [
        context.priorNativeReviewAccounts.get(member), ...context.nativeThreadRejectionAliases.get(member) ?? []
      ]).filter(Boolean)]);
    for (const account of accounts) {
      const roots = byAccount.get(account) ?? new Set<string>();
      roots.add(root);
      byAccount.set(account, roots);
    }
    for (const entry of entries) {
      const name = phoneLessGroupName(entry);
      if (!name) continue;
      const names = phoneLessGroups.get(entry.chat.id) ?? new Map<string, Set<string>>();
      const roots = names.get(name) ?? new Set<string>();
      roots.add(root);
      names.set(name, roots);
      phoneLessGroups.set(entry.chat.id, names);
    }
  }
  return ({ person, accounts, contact }: SavedLinkRejection) => {
    const matched = accounts ? accounts.flatMap(account => [...byAccount.get(account) ?? []]) :
      byPerson.has(person) ? [byPerson.get(person)] : [];
    const roots = new Set(matched);
    const target = contactsByKey.get(contact) ?? context.sheetAliases?.get(contact)?.contact;
    const targetNames = target ? [target.displayName, ...context.sheetAliasNames.get(target) ?? []].map(fullNameKey) : [];
    const matchesTarget = (name: string) => targetNames.some(targetName => obviousNameMatch(name, targetName));
    // Recaptures get new slot keys. A plausible repeat in the same room must not undo a rejection.
    for (const root of new Set(matched)) for (const entry of entriesByRoot.get(root)) {
      const name = phoneLessGroupName(entry);
      const account = entry.member && context.reviewAccounts?.get(entry.member);
      if (!name || accounts && (!account || !accounts.includes(account))) continue;
      const targetMatch = matchesTarget(name);
      for (const [label, candidates] of phoneLessGroups.get(entry.chat.id) ?? []) {
        if (obviousNameMatch(label, name) || targetMatch && matchesTarget(label))
          for (const candidate of candidates) roots.add(candidate);
      }
    }
    return [...roots];
  };
}

function joinExplicitNames(context: ConnectionContext) {
  const { entries, contacts, parent, find, personOf, linkedPeople, aliases, sameAsJoined, confirmedSheetNames } = context;
  if (!aliases.size && !confirmedSheetNames.size) return;
  const bound = contactsByConnectionRoot(context);
  const origins = sheetOriginsByRoot(context);
  const entriesByName = new Map<string, Set<typeof entries[number]>>();
  const entriesByRoot = new Map<string, typeof entries>();
  for (const entry of entries) {
    const root = find(entry.key);
    const held = entriesByRoot.get(root) ?? [];
    held.push(entry);
    entriesByRoot.set(root, held);
    if (entry.member && context.mailboxReviewRefs.has(memberRef(entry.member))) continue;
    const original = originalSheetAlias(context, entry, exactContactForEntry(context, entry));
    for (const name of observedNameKeys(context, entry, original?.name)) {
      const named = entriesByName.get(name) ?? new Set();
      named.add(entry);
      entriesByName.set(name, named);
    }
  }
  const separate = new Set((context.selfLinks?.separateNames ?? []).map(name => fullNameKey(name) ?? name));
  // Keep the rejected pair apart even if name rules collect more accounts on its current row.
  const rejectedPeople = new Map<string, SavedLinkRejection[]>();
  for (const rejection of context.peopleLinks?.rejections ?? []) {
    const people = rejectedPeople.get(rejection.contact) ?? [];
    people.push(rejection);
    rejectedPeople.set(rejection.contact, people);
  }
  const currentPeople = new Set([...entriesByRoot.values()].map(membersKey));
  const rootsFor = rejectionRoots(context, entriesByRoot);
  const emails = new Set([...context.selfLinks?.ownerAddresses ?? [], ...context.gmailDirect.owner].map(mailboxKey));
  const phones = messagesOwnerPhones(context.observations?.threads);
  const blockedPhones = nameJoinBlockedPhones(context.observations?.threads);
  const businessNames = new Set(context.selfLinks?.businessNames);
  const addressOwners = exactAddressOwners(contacts ?? [], context.contactEmailKey, capturedPhoneKey);
  const sheetOwnersByName = indexContactNames((contacts ?? []).filter(contact => contact.sheet), context.sheetAliasNames, comparableName);

  const join = (names: Set<string>, label: string, targetName: string, reviewed?: SavedContact) => {
    const roots = new Set([...names].flatMap(name => [...entriesByName.get(name) ?? []].map(entry => find(entry.key))));
    if (!roots.size) return true;
    const rootAddresses = (root: string) => entriesByRoot.get(root).flatMap(entry => entryAddressKeys(context, entry));
    // The owner named this exact address in the rule, so its address is the confirmation, not a conflict.
    const namedByAddress = (root: string) => entriesByRoot.get(root).some(entry =>
      entryAddressKeys(context, entry).length > 0 && names.has(comparableName(entry.name)));
    const ruleAddresses = [...roots].filter(namedByAddress).flatMap(rootAddresses);
    const sheet = new Set([...names].flatMap(name => sheetOwnersByName.get(name) ?? []));
    if (reviewed) sheet.add(reviewed);
    for (const root of roots) for (const contact of bound.get(root) ?? []) if (contact.sheet) sheet.add(contact);
    const [contact] = sheet;
    if (sheet.size > 1 || [...names].some(name => name === context.selfLinks?.ownerName ||
        separate.has(fullNameKey(name) ?? name) || businessNames.has(name) || contact && context.hiddenNames.has(name)) ||
        contact && (contact === context.mergedOwner || contact.business ||
          contact.addresses.some(({ type, value }) => type === 'phone' && blockedPhones.has(nameInferencePhoneKey(value))) ||
          !reviewContactAllowed(contact, context.selfLinks?.ownerName, context.hiddenNames, { emails, phones }))) return false;
    if (contact) {
      const originalKeys = new Set([...(comparableName(contact.displayName) === targetName ? [contact.sourceKey] : []),
        ...[...context.sheetAliases?.values() ?? []].filter(alias => alias.contact === contact &&
          comparableName(alias.name) === targetName).map(alias => alias.sourceKey)]);
      const sameOrigin = (root: string) => !context.sheetAliasNames.has(contact) ||
        [...origins.get(root) ?? []].some(key => originalKeys.has(key));
      // Confirmed names do not override conflicting evidence: an unbound entry whose email or phone differs
      // from the Sheet contact's saved ones, from those already observed on its person, or from an address
      // the rule names, stays separate.
      const anchor = new Set([...savedAddressKeys(contact), ...ruleAddresses]);
      for (const [key, matches] of bound) if (matches.has(contact) && sameOrigin(key))
        for (const entry of entriesByRoot.get(key) ?? []) for (const address of entryAddressKeys(context, entry)) anchor.add(address);
      for (const root of [...roots]) if (!bound.get(root)?.has(contact) && !namedByAddress(root) &&
        addressConflict(rootAddresses(root), anchor)) roots.delete(root);
      for (const [key, matches] of bound) if (matches.has(contact) && sameOrigin(key)) roots.add(key);
      const rejections = rejectedPeople.get(contact.sourceKey);
      if (rejections) {
        const legacy = new Set(context.peopleLinks.stableReview ? [] :
          rejections.filter(rejection => !rejection.accounts).map(rejection => rejection.person));
        const rejected = new Set(rejections.filter(rejection => rejection.accounts || !context.peopleLinks.stableReview)
          .flatMap(rootsFor));
        if (legacy.has(membersKey([...roots].flatMap(root => entriesByRoot.get(root))))) return false;
        let refused = false;
        for (const root of roots) {
          if (bound.get(root)?.has(contact)) continue;
          if (rejected.has(root) || legacy.has(membersKey(entriesByRoot.get(root)))) refused = roots.delete(root);
        }
        if (refused && [...roots].every(root => bound.get(root)?.has(contact))) return false;
        // An older rejection whose person no longer exists as recorded cannot be placed; keep honoring it.
        if ([...legacy].some(person => !currentPeople.has(person))) return false;
      }
    }
    // Two unbound entries with different emails or phones are not clearly the same person; keep both separate.
    const loose = [...roots].filter(root => !(contact && bound.get(root)?.has(contact)) && !namedByAddress(root));
    for (const root of loose) if (addressConflict(rootAddresses(root), ruleAddresses)) roots.delete(root);
    for (const [index, left] of loose.entries()) for (const right of loose.slice(0, index))
      if (addressConflict(rootAddresses(left), rootAddresses(right))) {
        roots.delete(left);
        roots.delete(right);
      }
    if (!roots.size) return false;
    const alreadyConfirmed = [...roots].filter(root => linkedPeople.has(root));
    if (alreadyConfirmed.length > 1) return false;
    const survivor = alreadyConfirmed[0] ?? [...roots].find(key => bound.get(key)?.has(contact)) ?? [...roots][0];
    const photos = new Set<string>(), chats = new Map<string, string>(), profiles = new Map<string, string>();
    const combined = [...roots].flatMap(root => entriesByRoot.get(root));
    for (const entry of combined) {
      const root = find(entry.key);
      if (context.businessAnchors.has(root) || entry.member && context.mailboxReviewRefs.has(memberRef(entry.member))) return false;
      if (contact && !bound.get(root)?.has(contact)) {
        const address = entry.platform === 'groupme' ? null : observedAddress(entry.name, mailboxKey, capturedPhoneKey);
        const owners = addressOwners.get(address);
        if (owners && (owners.size > 1 || !owners.has(contact.sourceKey)) ||
          mailboxKey(entry.name) !== null && emails.has(mailboxKey(entry.name)) ||
          entry.name && blockedPhones.has(nameInferencePhoneKey(entry.name)) ||
          context.textNamePhones.get(entry.key)?.some(phone => {
            const key = capturedPhoneKey(phone);
            return !key || phones.has(key) || addressOwners.has(`phone:${key}`);
          })) return false;
      }
      if (entry.photo) photos.add(entry.photo.file);
      if (photos.size > 1 || chats.has(entry.chat.id) && chats.get(entry.chat.id) !== root) return false;
      chats.set(entry.chat.id, root);
      const keys = [entry.profile === 'reported' || entry.profile === 'confirmed' ? entry.key : null,
        context.nativePeerKeys.get(entry.key)].filter(Boolean).map(key => [key.split(':')[0], key]);
      for (const username of context.instagramUsernameKeys.get(entry.key) ?? []) keys.push(['instagram|folder-username', username]);
      for (const [namespace, key] of keys) {
        if (profiles.has(namespace) && profiles.get(namespace) !== key) return false;
        profiles.set(namespace, key);
      }
    }
    const matches = new Set([...roots].flatMap(key => [...bound.get(key) ?? []]));
    if (matches.size > 1 || contact && matches.size && !matches.has(contact)) return false;
    if (contact) {
      context.sheetAnchors.set(survivor, contact.sourceKey);
      context.contactAnchors.set(survivor, contact);
      // A confirmed match is not a name suggestion. Keep any separate inferred activity already on the root.
      const inferred = [...new Set([...roots].flatMap(key => context.nameMatchedChats.get(key) ?? []))];
      if (inferred.length) context.nameMatchedChats.set(survivor, inferred);
      matches.add(contact);
      origins.set(survivor, new Set([...roots].flatMap(root => [...origins.get(root) ?? []])));
    }
    for (const root of roots) if (root !== survivor) {
      parent.set(root, survivor);
      personOf.delete(root);
      entriesByRoot.delete(root);
      bound.delete(root);
    }
    entriesByRoot.set(survivor, combined);
    currentPeople.add(membersKey(combined));
    bound.set(survivor, matches);
    personOf.set(survivor, contact?.displayName ?? personOf.get(alreadyConfirmed[0]) ?? label);
    sameAsJoined.add(survivor);
    return true;
  };
  const rules = new Map<string, { names: Set<string>; label: string }>();
  for (const [name, row] of aliases) {
    const rule = rules.get(row.as) ?? { names: new Set([row.as]), label: row.label };
    rule.names.add(name);
    rules.set(row.as, rule);
  }
  for (const [name, { names, label }] of rules) {
    if (![...names].some(key => key !== name && entriesByName.has(key))) continue;
    const target = [...entriesByName.get(name) ?? []][0];
    if (!join(names, (target && entryName(target)) || label, name)) context.sameAsUnjoined++;
  }
  for (const [contact, names] of confirmedSheetNames) join(names, contact.displayName, comparableName(contact.displayName), contact);
}

function savedRosterContact(context: ConnectionContext, name: string | null) {
  if (!name) return null;
  const phone = normalized('phone', name), email = emailKey(name);
  return phone ? context.contactFor('phone', phone) : email ? context.contactFor('email', email) : null;
}

function exactContactForEntry(context: ConnectionContext, entry: ConnectionContext['entries'][number]) {
  if (entry.platform === 'whatsapp') return context.contactAnchors.get(entry.key) ?? null;
  if (entry.platform === 'groupme' || entry.member && context.mailboxReviewRefs.has(memberRef(entry.member))) return null;
  return savedRosterContact(context, entry.name);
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

function contactsByConnectionRoot(context: ConnectionContext, find = context.find) {
  const matches = new Map<string, Set<SavedContact>>();
  const byKey = new Map((context.contacts ?? []).map(contact => [contact.sourceKey, contact]));
  const bind = (root: string, contact: SavedContact | null | undefined) => {
    if (!contact) return;
    const contacts = matches.get(root) ?? new Set<SavedContact>();
    contacts.add(contact);
    matches.set(root, contacts);
  };
  for (const [root, contact] of context.contactAnchors) bind(find(root), contact);
  for (const [contact, keys] of context.textContactKeys) for (const key of keys.values()) bind(find(key), contact);
  for (const [root, key] of context.sheetAnchors) bind(find(root), byKey.get(key));
  for (const entry of context.entries) bind(find(entry.key), exactContactForEntry(context, entry));
  return matches;
}

const socialPlatforms = ['instagram', 'messenger', 'groupme'] as const;
function socialHandleKey(platform: typeof socialPlatforms[number], handle: string) {
  return `${platform}:${hashJSON([platform === 'instagram' ? 'instagram-dm-username' : `${platform}-username`, handle])}`;
}

function joinUniqueFullNames(context: ConnectionContext) {
  const { contacts, selfLinks, entries, find, parent, personOf, nameMatches } = context;
  const contactsByName = indexContactNames(contacts ?? [], context.sheetAliasNames, fullNameKey);
  const detailNames = new Map((contacts ?? []).filter(contact => contact.sheet).map(contact =>
    [contact, new Set(sheetDetailNames(contact.sheet.fields))]));
  const byDetail = indexContactNames([...detailNames.keys()], detailNames, fullNameKey);
  const bound = contactsByConnectionRoot(context), rootsByContact = new Map<SavedContact, string[]>();
  for (const [root, candidates] of bound) for (const candidate of candidates) {
    const roots = rootsByContact.get(candidate) ?? [];
    roots.push(root);
    rootsByContact.set(candidate, roots);
  }
  const nameKeys = (values: readonly string[] = []) => new Set(values.map(fullNameKey).filter(Boolean));
  const separate = nameKeys(selfLinks?.separateNames), hidden = nameKeys(selfLinks?.hiddenNames);
  const businessNames = new Set(selfLinks?.businessNames), businessKeys = nameKeys(selfLinks?.businessNames);
  const ownerName = fullNameKey(selfLinks?.ownerName);
  const ownerMail = new Set([...selfLinks?.ownerAddresses ?? [], ...context.gmailDirect.owner].map(mailboxKey));
  const blockedPhones = nameJoinBlockedPhones(context.observations?.threads);
  const addressOwners = exactAddressOwners(contacts ?? [], mailboxKey, capturedPhoneKey);
  const ownerAddress = (address: string) => address.startsWith('email:') ? ownerMail.has(address.slice('email:'.length)) :
    address.startsWith('phone:') && blockedPhones.has(address.slice('phone:'.length));
  const gmailLabels = new Map<string, Map<string, string>>();
  const recordGmailName = (address: string, label: string) => {
    const key = mailboxKey(address), name = fullNameKey(label) ?? comparableName(label);
    if (!key || !name) return;
    const names = gmailLabels.get(key) ?? new Map<string, string>();
    names.set(name, label);
    gmailLabels.set(key, names);
  };
  for (const [address, names] of context.gmailNames?.names ?? [])
    for (const label of names.values()) recordGmailName(address, label);
  for (const row of context.gmail?.observations ?? [])
    for (const { address, name } of row.headerNames ?? []) recordGmailName(address, name);

  const instagramUsername = 'instagram|folder-username';
  const factsFor = () => ({ names: new Set<string>(), labels: new Set<string>(), platforms: new Set<Platform>(),
    identities: new Map<string, Set<string>>(),
    addresses: new Set<string>(), chats: new Set<string>(), rosterSlots: new Set<string>(), whatsappChats: new Set<string>(),
    photos: new Set<string>(), textNames: 0, blocked: false,
    headerConflict: false, capturedPhone: false, addressGuard: null as NameSeparation | null });
  const facts = new Map<string, ReturnType<typeof factsFor>>();
  const groups = new Map<string, Map<string, string>>();
  const addName = (root: string, fact: ReturnType<typeof factsFor>, value: string | null) => {
    const name = fullNameKey(value);
    if (name) {
      fact.names.add(name);
      fact.labels.add(comparableName(value));
      const group = groups.get(name) ?? new Map<string, string>();
      if (!group.has(root)) group.set(root, value);
      groups.set(name, group);
    }
  };
  for (const entry of entries) {
    const root = find(entry.key), fact = facts.get(root) ?? factsFor();
    facts.set(root, fact);
    const gmail = entry.platform === 'gmail', messages = entry.platform === 'messages';
    const textPhones = context.textNamePhones.get(entry.key);
    const original = originalSheetAlias(context, entry, exactContactForEntry(context, entry));
    const fallback = original?.name ?? entry.contactName ??
      (entry.platform === 'whatsapp' ? entry.name : textPhones ? entry.label : gmail || messages ? null : entry.name);
    const headerEvidence = gmail && !entry.gmailName ? gmailLabels.get(mailboxKey(entry.name)) : null;
    // A resolved Google name (Contacts, else the latest human header name) is the address's one name.
    const header = entry.gmailName ?? (headerEvidence?.size === 1 ? headerEvidence.values().next().value : null);
    addName(root, fact, fallback ?? header);
    const reviewedOrigin = context.sheetAliases?.get(context.reviewedSheetOrigins.get(root));
    addName(root, fact, reviewedOrigin?.name ?? personOf.get(root));
    // A saved name governs its mailbox: header names that are the same person's variants do not conflict with it.
    const headerLabels = headerEvidence ? [...headerEvidence.values()] : header ? [header] : [];
    const saved = exactContactForEntry(context, entry);
    const savedNames = saved ? sheetNameKeys(saved) : new Set<string>();
    if (fallback && headerLabels.some(label => !sameNameVariant(label, fallback) && !savedNames.has(fullNameKey(label))))
      fact.headerConflict = true;
    else if (!fallback && headerEvidence?.size > 1) fact.blocked = true;
    fact.platforms.add(entry.platform);
    const addIdentity = (namespace: string, id: string) => {
      const ids = fact.identities.get(namespace) ?? new Set<string>();
      ids.add(id);
      fact.identities.set(namespace, ids);
    };
    // A username and a numeric ID on the same platform are not comparable.
    const addAccount = (key: string) => addIdentity(key.slice(0, key.indexOf(':')), key);
    if (entry.profile === 'reported' || entry.profile === 'confirmed') addAccount(entry.key);
    if (entry.member?.source === 'whatsapp' && entry.member.phone) addIdentity('whatsapp|phone', entry.member.phone);
    const nativePeerKey = context.nativePeerKeys.get(entry.key);
    if (nativePeerKey) addAccount(nativePeerKey);
    for (const username of context.instagramUsernameKeys.get(entry.key) ?? [])
      addIdentity(instagramUsername, username);
    const address = entry.platform === 'groupme' ? null : observedAddress(entry.name, mailboxKey, capturedPhoneKey) ??
      (messages && entry.name ? `phone:${nameInferencePhoneKey(entry.name)}` : null);
    if (address) fact.addresses.add(address);
    if (textPhones) {
      if (entry.key === `messages|${entry.chat.id}|direct`) fact.textNames++;
      fact.capturedPhone ||= textPhones.length > 0;
      for (const phone of textPhones) {
        const key = capturedPhoneKey(phone);
        if (key) fact.addresses.add(`phone:${key}`);
        // A saved phone that failed exact resolution is ambiguous, not permission to link by name.
        if (!key) fact.addressGuard = 'conflicting-phone';
        else if (addressOwners.has(`phone:${key}`)) fact.addressGuard = 'conflicting-phone';
      }
    }
    fact.chats.add(entry.chat.id);
    // Two slots in one roster can be namesakes; repeated observations of a room can describe the same person.
    for (const slot of entry.rosterSlots ?? [entry.chat.id]) fact.rosterSlots.add(slot);
    if (entry.platform === 'whatsapp') fact.whatsappChats.add(entry.chat.id);
    if (entry.photo) fact.photos.add(entry.photo.file);
    if (entry.member && context.mailboxReviewRefs.has(memberRef(entry.member)) ||
      context.businessAnchors.has(root) || businessNames.has(comparableName(entry.name)) ||
      gmail && !fallback && automatedAddress(entry.name)) fact.blocked = true;
  }
  // Older rejections may have only a group digest; v4 resolves each pair before joining.
  const entriesByRoot = new Map<string, typeof entries>();
  for (const entry of entries) {
    const root = find(entry.key), held = entriesByRoot.get(root) ?? [];
    held.push(entry);
    entriesByRoot.set(root, held);
  }
  const rootsFor = rejectionRoots(context, entriesByRoot);
  const rejectedRoots = new Map<string, Set<string>>(), rejectedContacts = new Set<string>();
  for (const rejection of context.peopleLinks?.rejections ?? []) {
    const { contact, accounts } = rejection;
    const matched = rootsFor(rejection);
    if (!matched.length && !accounts && !context.peopleLinks?.stableReview) rejectedContacts.add(contact);
    const roots = rejectedRoots.get(contact) ?? new Set<string>();
    for (const root of matched) roots.add(root);
    rejectedRoots.set(contact, roots);
  }
  // `allowed` is set only for obvious name variants: those names may differ, and earlier name joins may be combined.
  const evaluate = (name: string, roots: Set<string>, directory: SavedContact[], contact: SavedContact | null,
    allowed?: ReadonlySet<string>) => {
    const keys = [...roots], held = keys.map(root => facts.get(root));
    const previouslyBound = new Set([...roots].flatMap(root => [...bound.get(root) ?? []]));
    const photos = new Set(held.flatMap(fact => [...fact.photos]));
    const chatIds = new Map<string, string>();
    const targetAddresses = savedAddressKeys(contact);
    const affected = new Set([...directory, ...previouslyBound]);
    const householdContacts = [...affected].filter(row => row.sheet?.householdId);
    const keyOf = (row: SavedContact) => row.sourceKey;
    const guards: RootNameGuard[] = [], contactKeys = new Set([...affected].map(keyOf).filter(Boolean));
    const keepApart = (reason: NameSeparation | null, evidenceRoots: string[] = [], evidenceContacts: string[] = [],
      scope: NameGuard['scope'] = 'pair') => {
      if (reason && (scope !== 'bucket' || !guards.some(guard => guard.scope === scope && guard.reason === reason)))
        guards.push({ reason, roots, contactKeys, evidenceRoots, evidenceContacts: evidenceContacts.filter(Boolean), scope });
    };
    if (separate.has(name)) keepApart('owner-separate', [], [], 'bucket');
    const reviewed = keys.filter(root => context.linkedPeople.has(root));
    if (reviewed.length > 1) keepApart('owner-separate', reviewed);
    for (const [index, row] of householdContacts.entries()) for (const other of householdContacts.slice(0, index))
      if (row.sheet.householdId !== other.sheet.householdId) keepApart('household-conflict', [], [keyOf(row), keyOf(other)]);
    if (directory.length > 1) keepApart('namesake', [], directory.slice(0, 2).map(keyOf), 'bucket');
    let unsafe = [...roots].filter(root => personOf.has(root) && !(allowed && context.sameNameJoined.has(root))).length > 1 ||
      previouslyBound.size > 1 || previouslyBound.size > 0 && !previouslyBound.has(contact) ||
      name === ownerName || hidden.has(name) || businessKeys.has(name) || !!contact?.business ||
      !!contact && (contact === context.mergedOwner || context.ownerContacts.has(contact)) || photos.size > 1 ||
      [...targetAddresses].some(ownerAddress);
    const addressGuard = (address: string): NameSeparation => address.startsWith('email:') ? 'conflicting-email' : 'conflicting-phone';
    for (const [index, fact] of held.entries()) {
      const key = keys[index];
      for (const chat of fact.rosterSlots) {
        if (chatIds.has(chat)) keepApart('namesake', [chatIds.get(chat), key], [], 'bucket');
        else chatIds.set(chat, key);
      }
      unsafe ||= fact.blocked || [...fact.names].some(other => allowed ? !allowed.has(other) : other !== name);
      keepApart(fact.addressGuard, [key], [], 'root');
      // The mailbox's own sender names disagree with its saved name, so no name match can be attributed to it.
      keepApart(fact.headerConflict ? 'conflicting-email' : null, [key], [], 'root');
      const targetConflict = addressConflict(fact.addresses, targetAddresses);
      keepApart(targetConflict, [key], [contact?.sourceKey],
        fact.capturedPhone && targetConflict === 'conflicting-phone' ? 'root' : 'pair');
      for (const address of fact.addresses) {
        const owners = addressOwners.get(address);
        if (owners && (owners.size > 1 || !owners.has(contact?.sourceKey)) || ownerAddress(address)) {
          const competing = new Set([contact?.sourceKey, ...owners ?? []]);
          keepApart(addressGuard(address), [key], [...competing]);
        }
      }
      for (let other = 0; other < index; other++) {
        const peer = held[other];
        for (const [namespace, ids] of fact.identities) {
          const peerIds = peer.identities.get(namespace);
          if (peerIds && ![...ids].some(id => peerIds.has(id)))
            keepApart('namesake', [keys[other], key], [], 'bucket');
        }
        keepApart(addressConflict(fact.addresses, peer.addresses), [key, keys[other]]);
      }
    }
    return { guards, unsafe, held, affected };
  };
  const whatsappContact = (contact: SavedContact | null, roots: Set<string>) =>
    !!contact && !contact.sheet && [...roots].some(key => facts.get(key).whatsappChats.size > 0);
  const join = (roots: Set<string>, contact: SavedContact | null, label: string) => {
    const root = [...roots].find(key => bound.has(key)) ?? [...roots][0];
    for (const key of roots) if (key !== root) {
      parent.set(key, root);
      personOf.delete(key);
      if (context.linkedPeople.has(key)) context.linkedPeople.add(root);
    }
    if (contact?.sheet) {
      context.sheetAnchors.set(root, contact.sourceKey);
      const matched = [...roots].flatMap(key => bound.get(key)?.has(contact) ? [] : [...facts.get(key).chats]);
      context.nameMatchedChats.set(root, matched);
      for (const key of roots) if (!bound.get(key)?.has(contact))
        for (const chat of facts.get(key).chats) context.exactNameChats.add(`${contact.sourceKey}|${chat}`);
    } else if (whatsappContact(contact, roots)) {
      context.whatsappNameContacts.set(root, contact);
      context.nameMatchedChats.set(root, [...roots].flatMap(key =>
        bound.get(key)?.has(contact) ? [] : [...facts.get(key).whatsappChats]));
    }
    if (contact) {
      const textNames = [...roots].reduce((count, key) => count + facts.get(key).textNames, 0);
      context.textProjection.boundByName += textNames;
      context.textProjection.unmatched -= textNames;
    }
    personOf.set(root, contact?.displayName ?? personOf.get(root) ?? label);
    context.sameNameJoined.add(root);
    if (contact?.sheet) recordReason(root, 'same-name');
  };
  // The last reason recorded for a root wins; counts are taken once all name joins are done.
  const recordReason = (root: string, reason: NameMatchReason) => context.nameJoinReasons.set(root, reason);
  // An address conflict keeps only the conflicting observations apart: the rest of the name still joins, and every
  // pair left apart cites the conflict that separated it.
  const addressConflictGuard = (guard: RootNameGuard) => guard.scope !== 'bucket' && guard.evidenceRoots.length > 0 &&
    (guard.reason === 'conflicting-email' || guard.reason === 'conflicting-phone');
  const keepConflictsApart = (name: string, roots: Set<string>, directory: SavedContact[], contact: SavedContact | null,
    guards: RootNameGuard[], label: string): { joined: boolean; guards: RootNameGuard[] } | null => {
    if (!guards.length || !guards.every(addressConflictGuard)) return null;
    const used = [...guards], added: RootNameGuard[] = [], excluded = new Set<string>();
    // A root bound to the contact by its own address stays with it; the conflicting other side is set apart.
    const boundToContact = (root: string) => !!contact && !!bound.get(root)?.has(contact);
    let core = new Set<string>(), target = contact, targets = directory;
    for (let pending = guards; ;) {
      const before = excluded.size;
      for (const guard of pending) {
        const evidence = guard.evidenceRoots.filter(root => roots.has(root));
        if (evidence.some(root => excluded.has(root))) continue;
        const loose = evidence.filter(root => !boundToContact(root));
        for (const root of loose.length ? loose : evidence) excluded.add(root);
      }
      if (excluded.size === before) return null;
      // A conflict on the contact's own mailbox leaves the contact with that mailbox, not with name matches.
      if ([...excluded].some(boundToContact)) [target, targets] = [null, []];
      core = new Set([...roots].filter(root => !excluded.has(root)));
      if (!core.size) return null;
      const next = evaluate(name, core, targets, target);
      if (next.unsafe || !next.guards.every(addressConflictGuard)) return null;
      if (!next.guards.length) break;
      used.push(...next.guards);
      added.push(...next.guards);
      pending = next.guards;
    }
    const [anchor] = core;
    let joined = core.size > 1 || (!!target?.sheet || whatsappContact(target, core)) && !bound.get(anchor)?.has(target);
    if (joined) join(core, target, label);
    for (const guard of used) {
      // A root guard already covers every pair, a conflict with the joined Sheet contact covers its own pair, and
      // evidence already naming the joined person covers it.
      if (guard.scope === 'root' || guard.evidenceRoots.some(root => core.has(root)) || target?.sheet &&
        guard.evidenceRoots.length === 1 && guard.evidenceContacts.includes(target.sourceKey)) continue;
      added.push({ ...guard, roots, scope: 'pair', evidenceRoots: [...guard.evidenceRoots, anchor] });
    }
    const rest = new Set([...excluded].filter(root => find(root) === root));
    if (rest.size > 1) {
      const local = evaluate(name, rest, [], null);
      if (!local.unsafe && !local.guards.length) {
        join(rest, null, label);
        joined = true;
      } else if (!local.unsafe) {
        added.push(...local.guards);
        const inner = keepConflictsApart(name, rest, [], null, local.guards, label);
        added.push(...inner?.guards ?? []);
        joined ||= !!inner?.joined;
      }
    }
    return { joined, guards: added };
  };
  // Decide from pre-rule roots. Safe same-platform roots and the unique cross-source target can join atomically.
  const deferrals: { name: string; contact: SavedContact; deferred: string[]; others: string[]; label: string }[] = [];
  let sheetTokens: Map<string, Set<string>> | null = null;
  const variantContact = (name: string) => {
    const tokens = sheetTokens ??= new Map();
    if (!tokens.size) for (const sheetName of contactsByName.keys()) for (const token of sheetName.split(' ')) {
      const names = tokens.get(token) ?? new Set<string>();
      names.add(sheetName);
      tokens.set(token, names);
    }
    const candidates = new Set(name.split(' ').flatMap(token => [...tokens.get(token) ?? []]));
    const matches = new Set([...candidates].flatMap(sheetName => sheetName !== name && obviousNameMatch(name, sheetName) ?
      contactsByName.get(sheetName).filter(row => row.sheet && !row.business) : []));
    return matches.size === 1 ? [...matches][0] : null;
  };
  for (const [name, group] of groups) {
    if (!group.size) continue;
    const primary = contactsByName.get(name) ?? [];
    const matchingDetails = byDetail.get(name) ?? [];
    // An alias unique to one Sheet contact uses the same guarded batch as other variants.
    if (!primary.length && matchingDetails.length === 1) continue;
    // A Sheet row's primary name outranks another row's Name details alias: that alias row is no namesake unless the
    // person is already bound to it by exact email or phone. Merge rows still lists the pair.
    const primaryRow = primary.some(row => row.sheet);
    const candidates = [...new Set([...primary, ...matchingDetails.filter(row => !primaryRow || primary.includes(row) ||
      [...group.keys()].some(root => bound.get(root)?.has(row)))])];
    // A person verified by an exact saved email or phone of one candidate does not make the name ambiguous through
    // a row that has it only as an alias and whose saved methods conflict with that person's.
    const verified = candidates.length > 1 ? [...group.keys()].flatMap(root => {
      const addresses = facts.get(root).addresses;
      return [...bound.get(root) ?? []].filter(row => candidates.includes(row) &&
        [...savedAddressKeys(row)].some(address => addresses.has(address))).map(row => ({ root, row }));
    }) : [];
    const verifiedRows = new Set(verified.map(({ row }) => row));
    const namedContacts = verifiedRows.size !== 1 ? candidates : candidates.filter(row => verifiedRows.has(row) ||
      fullNameKey(row.displayName) === name || [...group.keys()].some(root => bound.get(root)?.has(row)) ||
      !verified.every(({ root }) => addressConflict(facts.get(root).addresses, savedAddressKeys(row))));
    const rejected = namedContacts.length === 1 && rejectedContacts.has(namedContacts[0].sourceKey) ? namedContacts[0] : null;
    const anchored = new Set(rejected ? rootsByContact.get(rejected) : []);
    const reviewGuards: RootNameGuard[] = rejected ? [{ reason: 'owner-separate', scope: 'contact',
      roots: new Set([...group.keys(), ...anchored]), contactKeys: new Set([rejected.sourceKey]),
      evidenceRoots: [], evidenceContacts: [rejected.sourceKey] }] : [];
    // Reject the Sheet attribution, not otherwise safe joins among the unbound sources.
    if (rejected) {
      context.nameGuards.set(name, reviewGuards);
      nameMatches.keptApart.add(comparableName(rejected.displayName));
    }
    const directory = rejected ? [] : namedContacts;
    const contact = directory.length === 1 ? directory[0] : null;
    // A placed rejection keeps only that person away from this contact.
    const refused = contact ? rejectedRoots.get(contact.sourceKey) ?? new Set<string>() : new Set<string>();
    // Include already-bound roots for this original name, not every root of the merged contact.
    const roots = new Set((context.sheetAliasNames.has(contact) ? [...group.keys()].filter(root => find(root) === root) :
      [...group.keys(), ...(rootsByContact.get(contact) ?? [])])
      .filter(root => !anchored.has(root) && !(refused.has(root) && !bound.get(root)?.has(contact))));
    // A mailbox whose address conflicts with the one Sheet contact this name obviously varies waits for the variant join,
    // so it cannot pull namesakes that join that contact away from it.
    const variant = !namedContacts.length && roots.size > 1 ? variantContact(name) : null;
    const variantAddresses = savedAddressKeys(variant);
    const deferred = variantAddresses.size ? [...roots].filter(root => !bound.get(root)?.size &&
      addressConflict(facts.get(root).addresses, variantAddresses)) : [];
    if (deferred.length && deferred.length < roots.size) {
      for (const root of deferred) roots.delete(root);
      deferrals.push({ name, contact: variant, deferred, others: [...roots], label: group.values().next().value });
    }
    if (refused.size) for (const root of group.keys()) if (refused.has(root)) nameMatches.keptApart.add(comparableName(group.get(root)));
    // The link to the Sheet was refused, not the attribution of safe source accounts to one another.
    if (contact) for (const rejection of context.peopleLinks?.rejections ?? []) {
      if (rejection.contact !== contact.sourceKey || !rejection.accounts) continue;
      const rejectedGroup = new Set(rootsFor(rejection).filter(root =>
        find(root) === root && group.has(root) && !bound.get(root)?.size));
      if (rejectedGroup.size < 2) continue;
      const local = evaluate(name, rejectedGroup, [], null);
      if (!local.guards.length && !local.unsafe) {
        join(rejectedGroup, null, group.values().next().value);
        nameMatches.autoJoined++;
      }
    }
    if (!roots.size) continue;
    if (roots.size < 2 && !directory.some(candidate => (candidate.sheet || whatsappContact(candidate, roots)) &&
      !bound.get([...roots][0])?.has(candidate))) continue;
    const { guards, unsafe, held, affected } = evaluate(name, roots, directory, contact);
    if (!guards.length && !unsafe) {
      join(roots, contact, group.values().next().value);
      nameMatches.autoJoined++;
      continue;
    }
    for (const fact of held) for (const label of fact.labels) nameMatches.keptApart.add(label);
    for (const row of affected) nameMatches.keptApart.add(comparableName(row.displayName));
    const settled = unsafe ? null : keepConflictsApart(name, roots, directory, contact, guards, group.values().next().value);
    if (guards.length) context.nameGuards.set(name, [...reviewGuards, ...guards, ...settled?.guards ?? []]);
    if (settled?.joined) {
      nameMatches.autoJoined++;
      continue;
    }
    // A blocked cross-source join need not leave duplicate observations of another platform apart.
    // An existing cross-platform identity is not a candidate for this smaller join.
    let joined = false;
    const joinLocal = (keys: Set<string>) => {
      if (keys.size < 2) return false;
      const [existing] = new Set([...keys].flatMap(key => [...bound.get(key) ?? []]));
      if (existing && directory.some(candidate => candidate !== existing)) return false;
      const local = evaluate(name, keys, existing ? directory : [], existing ?? null);
      if (local.guards.length || local.unsafe) return false;
      join(keys, existing?.sheet ? existing : null, existing?.displayName ?? group.get([...keys][0]));
      joined = true;
      return true;
    };
    for (const platform of new Set(held.flatMap(fact => [...fact.platforms]))) {
      const samePlatform = new Set([...roots].filter(key => facts.get(key).platforms.has(platform)));
      if (samePlatform.size < 2 || [...samePlatform].some(key => facts.get(key).platforms.size !== 1)) continue;
      if (joinLocal(samePlatform) || platform !== 'instagram') continue;
      // A third namesake does not invalidate matching folder evidence, but every subset still passes the guards.
      const byUsername = new Map<string, Set<string>>();
      for (const key of samePlatform) {
        const usernames = facts.get(key).identities.get(instagramUsername);
        if (usernames?.size !== 1) continue;
        const [username] = usernames;
        const keys = byUsername.get(username) ?? new Set<string>();
        keys.add(key);
        byUsername.set(username, keys);
      }
      for (const keys of byUsername.values()) joinLocal(keys);
    }
    if (joined) nameMatches.autoJoined++;
  }
  joinObviousVariants();
  joinInstagramHandles();
  settleDeferredMailboxes();
  joinExplicitNames(context);
  // Handle aliases must not displace inferred or owner-confirmed links and their activity.
  joinSheetHandles();
  findExactSheetDuplicates();

  function joinSheetHandles() {
    const claims = new Map<string, Set<SavedContact>>();
    for (const contact of detailNames.keys()) for (const handle of sheetDetailHandles(contact.sheet.fields)) {
      const rows = claims.get(handle) ?? new Set<SavedContact>();
      rows.add(contact);
      claims.set(handle, rows);
    }
    const byHandleKey = new Map<string, Set<SavedContact>>();
    for (const [handle, rows] of claims) {
      for (const platform of socialPlatforms) byHandleKey.set(socialHandleKey(platform, handle), rows);
      const contacts = [...rows];
      for (const [index, contact] of contacts.entries()) for (const other of contacts.slice(0, index)) {
        nameMatches.sheetDuplicates.push({ contactKeys: [contact.sourceKey, other.sourceKey], reason: 'shared-handle', obvious: false });
      }
    }
    const established = contactsByConnectionRoot(context);
    const clusters = new Map<string, string[]>();
    for (const root of entriesByRoot.keys()) {
      const current = find(root), roots = clusters.get(current) ?? [];
      roots.push(root);
      clusters.set(current, roots);
    }
    const anchors = new Map<SavedContact, string[]>();
    for (const [root, contacts] of established) for (const contact of contacts) {
      const existing = anchors.get(contact) ?? [];
      existing.push(root);
      anchors.set(contact, existing);
    }
    const offers = new Map<SavedContact, Offer[]>();
    for (const [current, roots] of clusters) {
      if (established.has(current) || context.sameAsJoined.has(current) ||
        roots.some(root => context.linkedPeople.has(root))) continue;
      const members = roots.flatMap(root => entriesByRoot.get(root) ?? []);
      const keys = new Set(members.flatMap(entry => [...context.socialHandleKeys.get(entry.key) ?? []]));
      const matches = new Set([...keys].flatMap(key => [...byHandleKey.get(key) ?? []]));
      const [contact] = matches;
      if (matches.size !== 1 || !contact.sourceKey || rejectedContacts.has(contact.sourceKey) ||
        roots.some(root => rejectedRoots.get(contact.sourceKey)?.has(root)) ||
        members.some(entry => !context.stableSocialMembers.has(entry.member) || context.socialHandleKeys.get(entry.key)?.size !== 1) ||
        !members.some(entry => context.datedSocialHandles.has(entry.key)) ||
        socialPlatforms.some(platform => [...keys].filter(key => key.startsWith(`${platform}:`)).length > 1)) continue;
      const name = fullNameKey(contact.displayName);
      if (!name || hidden.has(name) || businessKeys.has(name) ||
        roots.some(root => [...facts.get(root).names].some(observed =>
          separate.has(observed) || hidden.has(observed) || businessKeys.has(observed)))) continue;
      const list = offers.get(contact) ?? [];
      list.push({ name, label: comparableName(members[0].label), reason: 'sheet-handle', roots: new Set(roots) });
      offers.set(contact, list);
    }
    for (const [contact, list] of offers) {
      const added = new Set(list.flatMap(offer => [...offer.roots]));
      const anchored = anchors.get(contact) ?? [];
      if (anchored.length > 1 || anchored.some(root =>
        established.get(root)?.size !== 1 || context.reviewedSheetRoots.has(root) || context.sameAsJoined.has(root))) continue;
      const roots = new Set([...anchored.flatMap(root => clusters.get(root) ?? []), ...added]);
      const name = list[0].name;
      const names = new Set([...roots].flatMap(root => [...facts.get(root).names]));
      const { guards, unsafe } = evaluate(name, roots, [contact], contact, names);
      if (guards.length || unsafe) continue;
      joinVariant(roots, added, contact, list, anchored[0]);
      nameMatches.autoJoined++;
    }
  }

  function instagramUsernameOnly(roots: string[]) {
    const handles = new Set(roots.flatMap(root => entriesByRoot.get(root) ?? []).map(entry => instagramHandle(entry.name)));
    const [handle] = handles;
    if (handles.size !== 1 || !handle) return null;
    // A dotted username such as `first.last` already reads as a name; nothing else may.
    const handleName = fullNameKey(handle);
    if (roots.some(root => {
      const fact = facts.get(root);
      return [...fact.names].some(name => name !== handleName) || fact.blocked ||
        [...fact.platforms].some(platform => platform !== 'instagram');
    })) return null;
    return handle;
  }

  // An Instagram account shown only by its username joins the one Sheet contact its username names: first and last
  // name, a nickname or initial with the last name, or a saved email. Several candidates, a namesake or any conflicting
  // evidence leave it for Review links; a last name alone never matches.
  function joinInstagramHandles() {
    const rows = (contacts ?? []).filter(contact => contact.sheet && contact.sourceKey && !contact.business &&
      contact !== context.mergedOwner && !context.ownerContacts.has(contact) && ![...savedAddressKeys(contact)].some(ownerAddress));
    if (!rows.length) return;
    const namesOf = new Map(rows.map(contact => [contact, new Set([...sheetNameKeys(contact),
      ...[...context.sheetAliasNames.get(contact) ?? []].map(fullNameKey).filter(Boolean)])]));
    const primaryCounts = new Map<string, number>();
    for (const contact of rows) {
      const name = fullNameKey(contact.displayName);
      if (name) primaryCounts.set(name, (primaryCounts.get(name) ?? 0) + 1);
    }
    const clusters = new Map<string, string[]>();
    for (const root of facts.keys()) {
      const current = find(root), held = clusters.get(current) ?? [];
      held.push(root);
      clusters.set(current, held);
    }
    for (const [current, roots] of clusters) {
      const handle = instagramUsernameOnly(roots);
      if (!handle) continue;
      const handleName = fullNameKey(handle);
      if (context.sheetAnchors.has(current) || context.linkedPeople.has(current) ||
        roots.some(root => bound.has(root) || context.linkedPeople.has(root))) continue;
      const matches = rows.filter(contact => instagramHandleMatch(handle, namesOf.get(contact),
        contact.addresses.filter(address => address.type === 'email').map(address => address.value)));
      if (!matches.length) continue;
      const [contact] = matches, contactName = fullNameKey(contact.displayName);
      const refused = rejectedRoots.get(contact.sourceKey);
      if (matches.length === 1 && roots.some(root => refused?.has(root))) {
        nameMatches.keptApart.add(handle);
        continue;
      }
      const suggest = () => { context.instagramHandles.suggested++; };
      if (matches.length !== 1 || !contactName || primaryCounts.get(contactName) !== 1 || rejectedContacts.has(contact.sourceKey) ||
        contactName === ownerName || hidden.has(contactName) || businessKeys.has(contactName) || separate.has(contactName) ||
        context.nameGuards.has(contactName)) {
        suggest();
        continue;
      }
      const anchored = new Set([...rootsByContact.get(contact) ?? []].map(find));
      for (const [root, key] of context.sheetAnchors) if (key === contact.sourceKey) anchored.add(find(root));
      const existing = [...facts.keys()].filter(root => anchored.has(find(root)));
      const added = new Set(roots), all = new Set([...existing, ...added]);
      const allowed = new Set([...namesOf.get(contact), ...existing.flatMap(root => [...facts.get(root).names]),
        ...handleName ? [handleName] : []]);
      const { guards, unsafe } = evaluate(contactName, all, [contact], contact, allowed);
      if (guards.length || unsafe) {
        nameMatches.keptApart.add(handle);
        suggest();
        continue;
      }
      joinVariant(all, added, contact, [{ roots: added, name: handle, label: handle, reason: 'instagram-handle' }]);
      context.instagramHandles.joined++;
      nameMatches.autoJoined++;
    }
  }

  function findExactSheetDuplicates() {
    const buckets = new Map<string, SavedContact[]>();
    const pairs = new Map(nameMatches.sheetDuplicates.map(row => [JSON.stringify([...row.contactKeys].sort()), row]));
    for (const contact of contacts ?? []) {
      if (!contact.sheet || !contact.sourceKey || contact.business || context.ownerContacts.has(contact) ||
        contact === context.mergedOwner || fullNameKey(contact.displayName) === ownerName ||
        [...savedAddressKeys(contact)].some(ownerAddress)) continue;
      const keys = [...savedAddressKeys(contact), ...[...sheetNameKeys(contact)].map(name => `name:${name}`)];
      for (const key of keys) {
        const rows = buckets.get(key) ?? [];
        rows.push(contact);
        buckets.set(key, rows);
      }
    }
    for (const [key, rows] of buckets) for (const [index, contact] of rows.entries()) {
      for (const other of rows.slice(0, index)) {
        const contactKeys: [string, string] = [contact.sourceKey, other.sourceKey];
        const pair = JSON.stringify([...contactKeys].sort());
        const [left, right] = [fullNameKey(contact.displayName), fullNameKey(other.displayName)];
        const reason = key.startsWith('phone:') ? 'same-phone' : key.startsWith('email:') ? 'same-email' :
          left === right && key === `name:${left}` ? 'same-name' : 'sheet-alias';
        const householdConflict = contact.sheet.householdId && other.sheet.householdId &&
          contact.sheet.householdId !== other.sheet.householdId;
        const prior = pairs.get(pair);
        const sharedMethod = reason === 'same-phone' || reason === 'same-email';
        if (prior && (!sharedMethod || prior.reason === 'same-phone' || prior.reason === 'same-email' || prior.reason === 'shared-handle')) continue;
        const obvious = sharedMethod && rows.length === 2 && !householdConflict && !separate.has(left) &&
          !separate.has(right) && !addressConflict(savedAddressKeys(contact), savedAddressKeys(other));
        pairs.set(pair, { contactKeys, reason, obvious });
      }
    }
    nameMatches.sheetDuplicates.splice(0, nameMatches.sheetDuplicates.length, ...pairs.values());
  }

  // A deferred mailbox stays apart, citing its conflict, from namesakes that joined the contact it conflicts with;
  // otherwise it gets the same-name join it would have had.
  function settleDeferredMailboxes() {
    for (const { name, contact, deferred, others, label } of deferrals) {
      const joinedContact = (root: string) => [...context.sheetAnchors].some(([key, value]) =>
        value === contact.sourceKey && find(key) === find(root));
      if (others.some(joinedContact)) {
        const guards = context.nameGuards.get(name) ?? [];
        for (const root of deferred) {
          guards.push({ reason: addressConflict(facts.get(root).addresses, savedAddressKeys(contact)), scope: 'root',
            roots: new Set([...others, ...deferred]), contactKeys: new Set([contact.sourceKey]),
            evidenceRoots: [root], evidenceContacts: [contact.sourceKey] });
          for (const value of facts.get(root).labels) nameMatches.keptApart.add(value);
        }
        context.nameGuards.set(name, guards);
        continue;
      }
      const roots = new Set([...others, ...deferred]);
      const { guards, unsafe, held } = evaluate(name, roots, [], null);
      if (!guards.length && !unsafe) {
        join(new Set([...roots].map(find)), null, label);
        nameMatches.autoJoined++;
        continue;
      }
      for (const fact of held) for (const value of fact.labels) nameMatches.keptApart.add(value);
      if (guards.length) context.nameGuards.set(name, [...context.nameGuards.get(name) ?? [], ...guards]);
    }
  }

  // A chat person whose name differs from exactly one Sheet contact only by a curated nickname, a first-name prefix,
  // a middle name or initial, or a previous surname is the same person unless any evidence says otherwise.
  function joinObviousVariants() {
    const heldApart = new Set(nameMatches.keptApart);
    const sheetNames = new Map<string, SavedContact[]>(), byToken = new Map<string, Set<string>>();
    for (const [name, rows] of contactsByName) {
      const sheetRows = rows.filter(row => row.sheet && !row.business);
      if (!sheetRows.length) continue;
      sheetNames.set(name, sheetRows);
      for (const token of name.split(' ')) {
        const names = byToken.get(token) ?? new Set<string>();
        names.add(name);
        byToken.set(token, names);
      }
    }
    if (!sheetNames.size) return;
    const primaryNames = new Set(sheetNames.keys());
    for (const [name, rows] of byDetail) {
      // A Sheet row's primary name outranks another row's Name details alias.
      if (primaryNames.has(name)) continue;
      sheetNames.set(name, rows.filter(row => !row.business));
      for (const token of name.split(' ')) {
        const names = byToken.get(token) ?? new Set<string>();
        names.add(name);
        byToken.set(token, names);
      }
    }
    const blockedName = (name: string) => name === ownerName || hidden.has(name) || businessKeys.has(name) || separate.has(name);
    const eligible = (contact: SavedContact, name = fullNameKey(contact.displayName)) => {
      return !!contact.sourceKey && contact !== context.mergedOwner && !context.ownerContacts.has(contact) && !contact.business &&
        sheetNames.get(name)?.length === 1 && !blockedName(name) &&
        !rejectedContacts.has(contact.sourceKey) && !context.nameGuards.has(name) &&
        ![...savedAddressKeys(contact)].some(ownerAddress);
    };
    const clusters = new Map<string, Set<string>>();
    for (const root of facts.keys()) {
      const current = find(root), held = clusters.get(current) ?? new Set<string>();
      held.add(root);
      clusters.set(current, held);
    }
    const offers = new Map<SavedContact, Map<string, Offer[]>>();
    for (const [current, roots] of clusters) {
      const held = [...roots].map(root => facts.get(root));
      const names = new Set(held.flatMap(fact => [...fact.names]));
      if (names.size !== 1) continue;
      const [name] = names;
      if (contactsByName.has(name) || blockedName(name) || context.nameGuards.has(name) || context.sheetAnchors.has(current) ||
        context.linkedPeople.has(current) || [...roots].some(root => bound.has(root) || context.linkedPeople.has(root)) ||
        held.some(fact => fact.blocked || [...fact.labels].some(label => heldApart.has(label)))) continue;
      const candidates = new Set([...new Set(name.split(' '))].flatMap(token => [...byToken.get(token) ?? []]));
      const directAlias = byDetail.has(name);
      const matchesFor = (names: Iterable<string>, only?: NameMatchReason) => [...names].flatMap(sheetName => {
        const reason: NameMatchReason | null = name === sheetName ? 'sheet-alias' : obviousNameMatch(name, sheetName);
        return reason && (!only || reason === only) ? sheetNames.get(sheetName).map(contact => ({ contact, reason, sheetName })) : [];
      });
      // A curated nickname of a primary Sheet name outranks other rows' Name details aliases; primary-name ties stay
      // ambiguous, and every other variant weighs primary names and aliases alike.
      const fromPrimary = [...candidates].filter(sheetName => primaryNames.has(sheetName));
      const nicknames = matchesFor(fromPrimary, 'nickname');
      const matches = nicknames.length ? matchesFor(fromPrimary) : directAlias ? matchesFor([name]) : matchesFor(candidates);
      // Only a unique Sheet candidate is obvious; several plausible contacts stay suggestions.
      if (new Set(matches.map(match => match.contact)).size !== 1) continue;
      // A saved alias is unique on its own; a shared primary name leaves only primary-name observations unresolved.
      const match = matches.find(({ contact, sheetName, reason }) => eligible(contact, sheetName) &&
        (reason === 'sheet-alias' ? !blockedName(fullNameKey(contact.displayName)) : eligible(contact)) &&
        ![contact.displayName, ...context.sheetAliasNames.get(contact) ?? []]
          .some(label => fullNameKey(label) === sheetName && heldApart.has(comparableName(label))));
      if (!match) continue;
      const { contact, reason } = match;
      const refused = rejectedRoots.get(contact.sourceKey);
      if ([...roots].some(root => refused?.has(root))) {
        for (const fact of held) for (const label of fact.labels) nameMatches.keptApart.add(label);
        continue;
      }
      const byName = offers.get(contact) ?? new Map<string, Offer[]>();
      const target = fullNameKey(contact.displayName);
      const list = byName.get(target) ?? [];
      list.push({ roots, name, label: held[0].labels.values().next().value, reason });
      byName.set(target, list);
      offers.set(contact, byName);
    }
    for (const [contact, byName] of offers) for (const [contactName, list] of byName) {
      const anchored = new Set([...rootsByContact.get(contact) ?? []].map(find));
      for (const [root, key] of context.sheetAnchors) if (key === contact.sourceKey) anchored.add(find(root));
      const existing = [...facts.keys()].filter(root => anchored.has(find(root)) &&
        (!context.sheetAliasNames.has(contact) || facts.get(root).names.has(contactName)));
      if (existing.some(root => (context.linkedPeople.has(root) || context.linkedPeople.has(find(root))) &&
        (context.reviewedSheetRoots.has(root) || !bound.get(root)?.has(contact)))) continue;
      const batch = (offered: Offer[]) => {
        const added = new Set(offered.flatMap(offer => [...offer.roots]));
        const roots = new Set([...existing, ...added]);
        const allowed = new Set([...sheetNameKeys(contact), contactName, ...offered.map(offer => offer.name)]);
        const result = evaluate(contactName, roots, [contact], contact, allowed);
        return { added, roots, ...result };
      };
      let accepted = list, result = batch(list);
      // An address conflict that cites an offered root keeps only that offer apart, never the offers or earlier joins
      // the conflict says nothing about; the offer left apart records the conflict that separated it.
      while (!result.unsafe && result.guards.length && accepted.length > 1) {
        const offeredConflict = (guard: RootNameGuard) => guard.scope !== 'bucket' &&
          (guard.reason === 'conflicting-email' || guard.reason === 'conflicting-phone') &&
          guard.evidenceRoots.some(root => result.added.has(root));
        if (!result.guards.every(offeredConflict)) break;
        const cited = new Set(result.guards.flatMap(guard => guard.evidenceRoots));
        const apart = accepted.filter(offer => [...offer.roots].some(root => cited.has(root)));
        if (apart.length === accepted.length) break;
        for (const offer of apart) {
          const own = result.guards.filter(guard => guard.evidenceRoots.some(root => offer.roots.has(root)));
          context.nameGuards.set(offer.name, [...context.nameGuards.get(offer.name) ?? [], ...own]);
          nameMatches.keptApart.add(offer.label);
        }
        accepted = accepted.filter(offer => !apart.includes(offer));
        result = batch(accepted);
      }
      if (result.guards.length || result.unsafe) {
        for (const offer of accepted) nameMatches.keptApart.add(offer.label);
        continue;
      }
      joinVariant(result.roots, result.added, contact, accepted);
      nameMatches.autoJoined++;
    }
    const activeNames = new Map([...sheetNames].flatMap(([name, rows]) => {
      const active = rows.filter(row => fullNameKey(row.displayName) === name);
      return active.length ? [[name, active] as const] : [];
    }));
    findSheetDuplicates(activeNames, byToken, contact =>
      eligible(contact) && !heldApart.has(comparableName(contact.displayName)));
  }
  type Offer = { roots: Set<string>; name: string; label: string; reason: NameMatchReason };
  function joinVariant(roots: Set<string>, added: Set<string>, contact: SavedContact, offers: Offer[], establishedRoot?: string) {
    const currents = [...new Set([...roots].map(find))];
    const root = establishedRoot ?? currents.find(key => bound.get(key)?.has(contact)) ?? currents.find(key => context.sheetAnchors.has(key)) ??
      currents.find(key => personOf.has(key)) ?? currents[0];
    const matched = new Set(context.nameMatchedChats.get(root) ?? []);
    for (const key of currents) if (key !== root) {
      parent.set(key, root);
      personOf.delete(key);
      if (context.linkedPeople.has(key)) context.linkedPeople.add(root);
      for (const chat of context.nameMatchedChats.get(key) ?? []) matched.add(chat);
    }
    for (const key of added) for (const chat of facts.get(key).chats) matched.add(chat);
    context.sheetAnchors.set(root, contact.sourceKey);
    context.nameMatchedChats.set(root, [...matched]);
    const textNames = [...added].reduce((count, key) => count + facts.get(key).textNames, 0);
    context.textProjection.boundByName += textNames;
    context.textProjection.unmatched -= textNames;
    personOf.set(root, contact.displayName);
    context.sameNameJoined.add(root);
    const variants = offers.map(({ roots, label, reason }) => {
      const joined = [...roots].flatMap(key => entriesByRoot.get(key) ?? []);
      return { label: joined.find(entry => comparableName(entry.label) === label)?.label ?? label,
        reason, refs: joined.flatMap(entry => entry.member ? [memberRef(entry.member)] : []) };
    });
    const existing = currents.flatMap(key => context.nameJoinVariants.get(key) ??
      (establishedRoot === key && context.nameJoinReasons.get(key) === 'same-name' ?
        [{ label: contact.displayName, reason: 'same-name' as const, refs: [...roots].filter(original => !added.has(original))
          .flatMap(original => (entriesByRoot.get(original) ?? []).flatMap(entry => entry.member &&
            context.exactNameChats.has(`${contact.sourceKey}|${entry.chat.id}`) ? [memberRef(entry.member)] : [])) }] : []));
    context.nameJoinVariants.set(root, [...variants, ...existing]);
    // The variant reason replaces any same-name reason, so the owner sees why the names differ.
    recordReason(root, offers[0].reason);
  }
  // Sheet rows that are obviously one person are flagged for the owner; the Sheet itself is never changed.
  function findSheetDuplicates(sheetNames: Map<string, SavedContact[]>, byToken: Map<string, Set<string>>,
    eligible: (contact: SavedContact) => boolean) {
    for (const [name, rows] of sheetNames) {
      if (rows.length !== 1 || !eligible(rows[0])) continue;
      const candidates = new Set([...new Set(name.split(' '))].flatMap(token => [...byToken.get(token) ?? []]));
      const matches = [...candidates].filter(other => other !== name).flatMap(other => {
        const reason = obviousNameMatch(name, other);
        return reason ? (sheetNames.get(other) ?? []).map(contact => ({ contact, reason })) : [];
      });
      if (matches.length !== 1) continue;
      const [{ contact: other, reason }] = matches, [contact] = rows;
      const otherName = fullNameKey(other.displayName);
      // Report each pair once, from its alphabetically first name, and only when the match is unique both ways.
      if (name > otherName || !eligible(other)) continue;
      const back = new Set([...new Set(otherName.split(' '))].flatMap(token => [...byToken.get(token) ?? []]));
      if ([...back].filter(candidate => candidate !== otherName && obviousNameMatch(otherName, candidate))
        .flatMap(candidate => sheetNames.get(candidate) ?? []).length !== 1) continue;
      const households = [contact.sheet?.householdId, other.sheet?.householdId];
      if (addressConflict(savedAddressKeys(contact), savedAddressKeys(other)) ||
        households[0] && households[1] && households[0] !== households[1]) continue;
      nameMatches.sheetDuplicates.push({ contactKeys: [contact.sourceKey, other.sourceKey], reason, obvious: true });
    }
  }
}

function groupReviewEvidence(context: ConnectionContext) {
  const entries = context.entries.filter(entry => entry.chat.kind === 'group');
  const evidence = new Map<ConnectionContext['entries'][number], Omit<GroupReviewMember, 'nodeId'>>();
  if (!entries.length || !context.contacts?.some(contact => contact.sheet)) return evidence;
  const exact = sheetKeysByRoot(context);
  for (const entry of entries) {
    const contactKey = exact.get(context.find(entry.key));
    // A reported or confirmed member keeps its roster identity when its tag destination changes.
    const rosterKeys: string[] = [];
    if (entry.profile === 'reported' || entry.profile === 'confirmed') rosterKeys.push(hashJSON(['member', entry.key]));
    if (contactKey) rosterKeys.push(hashJSON(['sheet', contactKey]));
    const chartKey = hashJSON(['group-chart', context.businessKeys.get(entry.key) ?? entry.key]);
    evidence.set(entry, { contactKey, rosterKeys, chartKey });
  }
  return evidence;
}

function joinSheetAliasRoots(context: ConnectionContext, projectedParents?: Map<string, string>) {
  const { sheetAliasNames, entries, find, parent, personOf, sameAsJoined, sameNameJoined, linkedPeople } = context;
  if (!sheetAliasNames.size) return;
  const groups = new Map<SavedContact, Map<string, { chats: Set<string>; photos: Set<string> }>>();
  const byRoot = contactsByConnectionRoot(context);
  const origins = sheetOriginsByRoot(context);
  if (!projectedParents) for (const root of [...context.mergedHiddenRoots]) context.mergedHiddenRoots.add(find(root));
  for (const entry of entries) {
    const root = find(entry.key), contacts = byRoot.get(root);
    if (contacts?.size !== 1) continue;
    const [contact] = contacts;
    if (!sheetAliasNames.has(contact)) continue;
    const group = groups.get(contact) ?? new Map();
    const facts = group.get(root) ?? { chats: new Set<string>(), photos: new Set<string>() };
    if (entry.platform !== 'gmail') facts.chats.add(entry.chat.id);
    if (entry.photo) facts.photos.add(entry.photo.file);
    group.set(root, facts);
    groups.set(contact, group);
  }
  const coalesce = (contact: SavedContact, roots: NonNullable<ReturnType<typeof groups.get>>) => {
    const joined: typeof roots = new Map();
    for (const [key, facts] of roots) {
      // A row merge combines independent accounts, not two distinct participant slots of one chat.
      const prior = [...joined].find(([, other]) => [...facts.chats].every(chat => !other.chats.has(chat)));
      if (!prior) {
        joined.set(key, facts);
        continue;
      }
      const [root, current] = prior;
      for (const chat of facts.chats) current.chats.add(chat);
      for (const photo of facts.photos) current.photos.add(photo);
      if (projectedParents) {
        projectedParents.set(key, root);
        continue;
      }
      parent.set(key, root);
      personOf.delete(key);
      if (contact.displayName) personOf.set(root, contact.displayName);
      if (current.photos.size > 1) context.mergedPhotoConflicts.add(root);
      if (context.mergedHiddenRoots.delete(key)) context.mergedHiddenRoots.add(root);
      for (const flags of [sameAsJoined, sameNameJoined, linkedPeople]) if (flags.delete(key)) flags.add(root);
      const matched = context.nameMatchedChats.get(key);
      if (matched?.length) context.nameMatchedChats.set(root, [...new Set([...context.nameMatchedChats.get(root) ?? [], ...matched])]);
      const reason = context.nameJoinReasons.get(key);
      if (reason && !context.nameJoinReasons.has(root)) context.nameJoinReasons.set(root, reason);
      const variant = context.nameJoinVariants.get(key);
      if (variant) context.nameJoinVariants.set(root, [...context.nameJoinVariants.get(root) ?? [], ...variant]);
    }
    return joined;
  };
  for (const [contact, roots] of groups) {
    const originals = new Map<string, typeof roots>();
    for (const [root, facts] of roots) {
      const keys = origins.get(root) ?? new Set<string>();
      if (!projectedParents && [...keys].some(key => context.hiddenNames.has(comparableName(context.sheetAliases.get(key)?.name))))
        context.mergedHiddenRoots.add(root);
      const original = keys.size === 1 ? [...keys][0] : keys.size ? root : contact.sourceKey;
      const grouped = originals.get(original) ?? new Map();
      grouped.set(root, facts);
      originals.set(original, grouped);
    }
    // Keep each original row's compatible accounts together before considering cross-row roster conflicts.
    coalesce(contact, new Map([...originals.values()].flatMap(group => [...coalesce(contact, group)])));
  }
}

function buildConnectionNodes(context: ConnectionContext, groupEvidence: ReturnType<typeof groupReviewEvidence>,
  creationMethods?: Map<string, { email?: string; phone?: string }>) {
  const { entries, find, personOf, nodes, linkedPeople, sameAsJoined, sameNameJoined, contactFor, linkEvidence } = context;
  const sheetKeys = sheetKeysByRoot(context);
  const reviewedRoots = new Map([...context.reviewedSheetRoots].map(([root, contact]) => [find(root), contact]));
  const separateNames = new Set((context.selfLinks?.separateNames ?? []).map(name => fullNameKey(name) ?? name));
  const refs = new Map<string, Set<string>>();
  const exactPeers = new Map<string, (string | undefined)[]>();
  const whatsappActivity = new Map<GraphChat, Map<string, WhatsAppGroupAt[]>>();
  for (const entry of entries) {
    const key = find(entry.key), person = personOf.get(key);
    let node = nodes.get(key);
    if (!node) {
      const label = person ?? entry.label;
      node = { id: `n${nodes.size + 1}`, label, initials: initials(label), ring: 'unknown', ringLabel: '', kind: 'unknown',
        ...(context.mergedHiddenRoots.has(key) ? { hidden: true } : {}),
        businessTag: chartTag('', JSON.stringify(['graph-business-v1', context.businessKeys.get(key) ?? key])),
        lastActivity: null, lastNote: '', platforms: [], platformLabels: [], chats: [], photo: null, identityNote: '',
        kinds: new Set(), reported: new Set(), mail: new Set(), named: false, ...(linkedPeople.has(key) ? { confirmed: true } : {}), profile: sameAsJoined.has(key) ? 'sameAs' : sameNameJoined.has(key) ? 'sameName' : person ? 'joined' : entry.profile };
      nodes.set(key, node);
    }
    const groupMember = groupEvidence.get(entry);
    if (groupMember) {
      const roster = context.groupReviewMembers.get(entry.chat.id) ?? [];
      roster.push({ nodeId: node.id, ...groupMember });
      context.groupReviewMembers.set(entry.chat.id, roster);
    }
    if (linkEvidence && entry.member) {
      let facts = linkEvidence.get(node.id);
      if (!facts) facts = { members: [], accounts: new Map<ChartMember, string>(), profiles: [] };
      const seen = refs.get(node.id) ?? new Set<string>(), ref = memberRef(entry.member);
      if ('reportedChatId' in entry.member && entry.chat.kind !== 'one-to-one') context.linkRosterRefs.add(ref);
      if (!seen.has(ref)) { facts.members.push(entry.member); seen.add(ref); }
      facts.accounts.set(entry.member, context.reviewAccounts.get(entry.member));
      if (entry.profile === 'reported' && !facts.profiles.includes(entry.key)) facts.profiles.push(entry.key);
      if (entry.profile === 'reported' && 'reportedChatId' in entry.member) {
        const accounts = facts.trackingAccounts ?? new Map<string, string | null>();
        const previous = accounts.get(ref);
        accounts.set(ref, previous === undefined || previous === entry.key ? entry.key : null);
        facts.trackingAccounts = accounts;
      }
      if (entry.photo && !context.mergedPhotoConflicts.has(key)) facts.legacyPhotoDigest = entry.photo.digest;
      refs.set(node.id, seen);
      linkEvidence.set(node.id, facts);
    }
    if (sheetKeys.has(key)) {
      node.sheetContactKey = sheetKeys.get(key);
      if (reviewedRoots.get(key) === node.sheetContactKey) node.reviewableSheetLink = 'review';
      else if (sameAsJoined.has(key)) node.reviewableSheetLink = 'rule';
      else if (sameNameJoined.has(key)) {
        node.inferredSheetLink = true;
        node.autoJoinReason = context.nameJoinReasons.get(key) ?? 'same-name';
        const variant = context.nameJoinVariants.get(key);
        if (variant) node.autoJoinVariants = variant;
      }
      node.editKey = sheetKeys.get(key);
    }
    const matched = context.nameMatchedChats.get(key);
    if (matched?.length) {
      node.nameMatchedChats = matched;
      const exact = matched.filter(chat => context.exactNameChats.has(`${node.sheetContactKey}|${chat}`));
      if (exact.length) node.exactNameMatchedChats = exact;
    }
    if (entry.photo && !context.mergedPhotoConflicts.has(key)) {
      requireValue(!node.legacyPhotoPairing || node.legacyPhotoPairing === entry.photo.file, 'A confirmed person joins entries with different photos.');
      node.legacyPhotoPairing = entry.photo.file;
    }
    if (!node.platforms.includes(entry.platform)) node.platforms.push(entry.platform);
    if (entry.profile === 'reported') node.reported.add(entry.key);
    if (entry.platform === 'gmail') node.mail.add(entry.name);
    if (entry.platform !== 'gmail' || entry.contactName) node.named = true;
    const observedName = entry.platform !== 'whatsapp' && context.textNamePhones.has(entry.key) ? entry.label : entry.name;
    const names = observedNameKeys(context, entry);
    if (names.some(name => separateNames.has(fullNameKey(name) ?? name))) node.keepSeparate = true;
    if (entry.member && context.mailboxReviewRefs.has(memberRef(entry.member))) node.keepSeparate = true;
    for (const name of names) {
      if (displayNaming(name) !== 'named') continue;
      const tag = chartTag(name);
      if (!node.observedNameTags?.includes(tag)) (node.observedNameTags ??= []).push(tag);
    }
    const naming = displayNaming(person ?? entry.contactName ?? entry.gmailName ?? observedName);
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
    if (entry.chat.kind === 'one-to-one' && (entry.platform === 'messenger' || entry.platform === 'instagram' || entry.platform === 'whatsapp')) {
      const keys = exactPeers.get(entry.chat.id) ?? [];
      keys.push(exactContactForEntry(context, entry)?.sourceKey);
      exactPeers.set(entry.chat.id, keys);
    }
    const { groupAt } = entry;
    if (typeof groupAt === 'string') entry.chat.groupActivity?.members.push([node.id, groupAt]);
    else if (groupAt?.length) {
      const members = whatsappActivity.get(entry.chat) ?? new Map<string, WhatsAppGroupAt[]>();
      const dates = members.get(node.id) ?? [];
      members.set(node.id, dates.concat(groupAt));
      whatsappActivity.set(entry.chat, members);
    }
    if (node.chats.includes(entry.chat.id)) continue;
    node.chats.push(entry.chat.id); node.kinds.add(entry.chat.kind); entry.chat.members.push(node.id);
  }
  for (const [chat, members] of whatsappActivity) if (chat.groupActivity) {
    const sizes = new Map<string, number | null>();
    for (const [id, dates] of members) {
      const at = newestMuseTextDate(dates.map(row => row.at));
      const latest = dates.reduce<WhatsAppGroupAt | undefined>((selected, row) =>
        row.at === at && (!selected || row.round > selected.round) ? row : selected, undefined);
      if (!latest) continue;
      chat.groupActivity.members.push([id, latest.at.slice(0, 10)]);
      if (latest.at.length > 10) (chat.groupMemberMuseAt ??= {})[id] = latest.at;
      sizes.set(id, latest.size);
    }
    context.whatsappGroupSizes.set(chat.id, sizes);
  }
  for (const [chat, keys] of exactPeers) if (keys.length === 1 && keys[0]) context.exactContactKeysByChat.set(chat, keys[0]);
  for (const [slot, key] of context.fieldTrace.entries) context.fieldTrace.entries.set(slot, nodes.get(find(key))?.id ?? '');
  for (const chat of context.chats) if (chat.reportedTextNames) {
    chat.reportedTextNames = chat.reportedTextNames.flatMap(([key, name]): NonNullable<GraphChat['reportedTextNames']> => {
      const id = nodes.get(find(key))?.id;
      return id && chat.members.includes(id) ? [[id, name]] : [];
    });
  }
  const entriesByNode = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = find(entry.key), held = entriesByNode.get(key) ?? [];
    held.push(entry);
    entriesByNode.set(key, held);
  }
  const savedBy = new Map((context.contacts ?? []).map(contact => [contact.sourceKey, contact]));
  const resolvedLabels = new Map<string, Map<string, string | null>>();
  for (const { key, chat, label, name } of entries) {
    const node = nodes.get(find(key));
    const contact = node.sheetContactKey ? savedBy.get(node.sheetContactKey) : undefined;
    const canonical = contact?.sheet ? contact.displayName : undefined;
    if (canonical) {
      if (node.label !== canonical && node.identityLabel === undefined) node.identityLabel = node.label;
      node.label = canonical;
      node.initials = initials(canonical);
      if (chat.kind === 'one-to-one' && chat.members.length === 1) chat.label = canonical;
    }
    if (!context.generatedGroupLabels.has(chat.id)) continue;
    const labels = resolvedLabels.get(chat.id) ?? new Map<string, string | null>();
    for (const value of [label, name].filter(Boolean))
      labels.set(value, labels.has(value) && labels.get(value) !== canonical ? null : canonical ?? null);
    resolvedLabels.set(chat.id, labels);
  }
  for (const row of context.chats) {
    const generated = context.generatedGroupLabels.get(row.id), labels = resolvedLabels.get(row.id);
    if (!generated) continue;
    if (!labels) continue;
    const canonical = generated.names.map(name => labels.get(name) ?? name);
    if (canonical.every((name, index) => name === generated.names[index])) continue;
    row.label = groupChatLabel(null, canonical, generated.total);
    row.initials = groupInitials(null, canonical);
  }
  const sheetNames = new Map<string, number>();
  for (const contact of context.contacts ?? []) if (contact.sheet) {
    const name = comparableName(contact.displayName);
    sheetNames.set(name, (sheetNames.get(name) ?? 0) + 1);
  }
  const rootsFor = rejectionRoots(context, entriesByNode);
  const rejectedBy = new Map<string, Set<string>>();
  const unplaced = new Set<string>();
  for (const rejection of context.peopleLinks?.rejections ?? []) {
    const roots = rootsFor(rejection);
    if (!roots.length && !rejection.accounts && !context.peopleLinks?.stableReview) unplaced.add(rejection.contact);
    for (const root of roots) {
      const contacts = rejectedBy.get(root) ?? new Set<string>();
      contacts.add(rejection.contact);
      rejectedBy.set(root, contacts);
    }
  }
  for (const [key, node] of nodes) {
    const held = entriesByNode.get(key) ?? [];
    if (rejectedBy.has(key)) node.rejectedSheetLinks = [...rejectedBy.get(key)];
    const observed = addressDigests(held.flatMap(entry => entryAddressKeys(context, entry)));
    if (observed.length) node.addressKeys = observed;
    const names = new Set(held.flatMap(entry => [entry.gmailName, ...observedNameKeys(context, entry)].map(fullNameKey).filter(Boolean)));
    if (names.size) node.identityNames = [...names];
    if (creationMethods && !node.isOwner && !node.sheetContactKey) {
      const emails = new Map<string, string>(), phones = new Map<string, string>();
      for (const entry of held) {
        if (entry.platform === 'groupme') continue;
        const value = entry.member?.source === 'gmail' ? entry.member.address : entry.name;
        const address = observedAddress(value, mailboxKey, capturedPhoneKey);
        if (value && address?.startsWith('email:')) emails.set(address, value);
        if (value && address?.startsWith('phone:')) phones.set(address, value);
        for (const phone of context.textNamePhones.get(entry.key) ?? []) {
          const key = capturedPhoneKey(phone);
          if (key) phones.set(`phone:${key}`, phone);
        }
      }
      const email = emails.size === 1 ? emails.values().next().value : undefined;
      const phone = phones.size === 1 ? phones.values().next().value : undefined;
      if (email || phone) creationMethods.set(node.id, { email, phone });
    }
    const saved = node.sheetContactKey ? addressDigests(savedAddressKeys(savedBy.get(node.sheetContactKey))) : [];
    if (saved.length) node.sheetAddressKeys = saved;
    // Two Sheet contacts share this name, so the browser must not join unpicked namesakes.
    if ([node.label, ...held.map(entry => entry.name)].some(name => (sheetNames.get(comparableName(name ?? '')) ?? 0) > 1)) node.sharedName = true;
  }
  context.unplacedRejections = [...unplaced];
}

function portraitContactOwners(context: ConnectionContext, find = context.find) {
  const contactsByRoot = contactsByConnectionRoot(context, find);
  const anchoredContacts = new Set([...context.contactAnchors.values(), ...context.textContactKeys.keys()]);
  const rootByContact = new Map<SavedContact, string | null>();
  for (const [root, matches] of contactsByRoot) for (const contact of matches) {
    rootByContact.set(contact, rootByContact.has(contact) ? null : root);
  }
  const ownerByRoot = new Map<string, SavedContact>();
  for (const [root, matches] of contactsByRoot) if (matches.size === 1) {
    const [contact] = matches;
    if (rootByContact.get(contact) === root) ownerByRoot.set(root, contact);
  }
  return { contactsByRoot, anchoredContacts, ownerByRoot };
}

function attachConnectionPhotos(context: ConnectionContext, exactRoots: ReadonlyMap<string, string>,
  exactContacts: ReturnType<typeof portraitContactOwners> | undefined) {
  const { googlePhotos, nodes, contacts, googleAttached, linked, find, contactPhotos, photoSources } = context;
  const { contactsByRoot, anchoredContacts, ownerByRoot } = portraitContactOwners(context);
  const personFor = (root: string) => ownerByRoot.get(root) ?? nodes.get(root);
  type Person = NonNullable<ReturnType<typeof personFor>>;
  const owners = new Map<string, Set<Person | string>>();
  const blockedAliases = new Map<string, Set<Person>>();
  const inferredRoots = new Set([...context.sameNameJoined, ...context.sameAsJoined].map(find));
  const gmailAdditions = new Set<string>(), otherAdditions = new Set<string>();
  const exactRoot = (key: string) => exactRoots.get(key) ?? key;
  if (inferredRoots.size && exactContacts) for (const entry of context.entries) {
    const root = find(entry.key), original = exactRoot(root);
    if (!inferredRoots.has(root) || exactRoot(entry.key) === original) continue;
    const contact = ownerByRoot.get(root);
    const before = exactContacts.contactsByRoot.get(original), after = contactsByRoot.get(root);
    // An unchanged chart root can still own its own portrait when Sheet candidates aren't unique.
    if (exactContacts.ownerByRoot.get(original) !== contact || before?.size !== after?.size ||
        before && [...before].some(candidate => !after?.has(candidate))) continue;
    (entry.platform === 'gmail' ? gmailAdditions : otherAdditions).add(root);
  }
  // A Gmail-only addition can keep a portrait on the surviving exact identity, but adds no photo evidence.
  const preservesPortrait = (root: string) => gmailAdditions.has(root) && !otherAdditions.has(root);
  const retainedContact = (root: string, person: Person) => 'addresses' in person &&
    exactContacts?.ownerByRoot.get(exactRoot(root)) === person;
  const blocksGoogle = (root: string, person: Person) =>
    inferredRoots.has(root) && !preservesPortrait(root) && !retainedContact(root, person);
  const ownerMails = new Set([...(context.selfLinks?.ownerAddresses ?? []), ...context.gmailDirect.owner]
    .map(context.contactEmailKey).filter(Boolean));
  const owner = context.ownerContacts, ownerPhones = messagesOwnerPhones(context.observations?.threads);
  for (const participant of messagesSelfParticipants(context.observations?.threads)) {
    const contact = context.phoneContact(participant.phones);
    if (contact) owner.add(contact);
  }
  const ownerRoots = new Set<string>();
  const boundWithoutAliasEvidence = new Set<SavedContact>();
  const googleBlocked = new Set<Person>();
  const priorPortraitOwners = new Map<Person, string>();
  for (const [root, node] of nodes) {
    const person = personFor(root);
    const anchors = inferredRoots.has(root) ? exactContacts?.anchoredContacts : anchoredContacts;
    if ('addresses' in person && !anchors?.has(person)) boundWithoutAliasEvidence.add(person);
    if (inferredRoots.has(root)) {
      if (blocksGoogle(root, person)) googleBlocked.add(person);
      priorPortraitOwners.set(person, exactRoot(root));
      continue;
    }
    for (const value of node.mail)
      indexGooglePhotoAddress(owners, googlePhotoAddressKey({ type: 'email', value }), person);
  }
  for (const entry of context.entries) {
    if (entry.platform === 'groupme' || !entry.name) continue;
    const root = find(entry.key), person = personFor(root);
    if (ownerMails.has(context.contactEmailKey(entry.name)) || entryHasOwnerPhone(ownerPhones, entry)) ownerRoots.add(root);
    const original = exactRoot(entry.key);
    // An added mailbox still counts as a separate owner for ambiguity, but cannot supply a portrait.
    const photoOwner = inferredRoots.has(root) && original !== exactRoot(root) ? original : person;
    const phone = normalized('phone', entry.name);
    const email = emailKey(entry.name);
    if (phone) indexGooglePhotoAddress(owners, `phone:${phone}`, photoOwner);
    if (email) indexGooglePhotoAddress(owners, `email:${email}`, photoOwner);
  }
  for (const contact of contacts ?? []) {
    // An unobserved email can block ambiguous matches, but cannot attach a photo to a chart identity.
    for (const address of contact.addresses) {
      const key = googlePhotoAddressKey(address);
      if (address.type === 'email' && boundWithoutAliasEvidence.has(contact) &&
          !owners.get(key)?.has(contact)) indexGooglePhotoAddress(blockedAliases, key, contact);
      indexGooglePhotoAddress(owners, key, contact);
    }
  }
  type Source = NonNullable<GraphNode['photoSource']>;
  const priority: Record<Source, number> = { contacts: 0, groupme: 1, facebook: 2 };
  type Claimant = Person | string;
  type Claim = { person: Person; source: Source; photo: Photo; confirmed: boolean; account: string; owner: Claimant };
  const claims: Claim[] = [];
  const accountKey = (source: Source, account: string) => hashJSON(['portrait-account', source, account]);
  const priorOwner = (root: string) => `exact:${root}`;
  const offer = (person: Person, source: Source, photo: Photo, account: string, owner: Claimant, confirmed = false) => {
    claims.push({ person, source, photo, account: accountKey(source, account), owner, confirmed });
  };
  if (googlePhotos) for (const [person, photo] of matchGooglePhotosByAddress(owners, googlePhotos,
    (key, person) => typeof person !== 'string' && !googleBlocked.has(person) && !blockedAliases.get(key)?.has(person))) {
    if (typeof person === 'string') continue;
    const sourceId = photo.profileSourceId ?? photo.key;
    const original = priorPortraitOwners.get(person);
    offer(person, 'contacts', photo, sourceId, original === undefined ? person : priorOwner(original));
  }
  const avatars = context.muse.find(row => row.source === 'groupme' && row.avatarPhotos)?.avatarPhotos;
  for (const entry of context.entries) {
    const root = find(entry.key);
    const person = personFor(root);
    // An inferred identity join cannot make an asset on two previously separate accounts unambiguous.
    const owner = inferredRoots.has(root) ? priorOwner(exactRoot(entry.key)) : person;
    if (entry.photo) {
      const account = `messenger|${entry.photo.key}`;
      offer(person, 'facebook', entry.photo, account, owner, entry.profile === 'confirmed' || entry.key !== account);
    }
    if (entry.member?.source === 'groupme') {
      const photo = avatars?.get(entry.member.userId);
      if (photo) offer(person, 'groupme', photo, entry.member.userId, owner);
    }
  }
  const groupAssets = new Set([...linked.values()].flatMap(photo => [photo.file, photo.digest]));
  const byAsset = new Map<string, Map<Claimant, boolean>>();
  const assetFiles = new Map<string, Set<string>>();
  const indexClaim = (photo: Photo, identity: Claimant, confirmed = false) => {
    for (const key of [photo.file, photo.digest]) {
      const matches = byAsset.get(key) ?? new Map<Claimant, boolean>();
      matches.set(identity, matches.get(identity) === true || confirmed);
      byAsset.set(key, matches);
      const files = assetFiles.get(key) ?? new Set<string>();
      files.add(photo.file);
      assetFiles.set(key, files);
    }
  };
  const matchedAccounts = new Map<string, Claimant>();
  for (const claim of claims) {
    matchedAccounts.set(claim.account, claim.owner);
    indexClaim(claim.photo, claim.owner, claim.confirmed);
  }
  const indexAccount = (source: Source, id: string, photo: Photo) => {
    const key = accountKey(source, id);
    indexClaim(photo, matchedAccounts.get(key) ?? key);
  };
  for (const photo of context.photoByKey.values()) indexAccount('facebook', `messenger|${photo.key}`, photo);
  for (const capture of context.muse) if (capture.source === 'groupme') {
    for (const [id, photo] of capture.avatarPhotos ?? []) indexAccount('groupme', id, photo);
  }
  for (const row of googlePhotos?.connections ?? []) {
    for (const photo of row.profilePhotos ?? (row.photo ? [row.photo] : []))
      if (photo.profileSourceId) indexAccount('contacts', photo.profileSourceId, photo);
  }
  // Without a unique confirmed pairing, the same asset on competing accounts has no provable owner.
  const ambiguous = new Map<string, Claimant | null>();
  const duplicateFiles = new Set<string>();
  for (const [key, owners] of byAsset) if (owners.size > 1) {
    const confirmed = [...owners].filter(([, verified]) => verified);
    ambiguous.set(key, confirmed.length === 1 ? confirmed[0][0] : null);
    for (const file of assetFiles.get(key) ?? []) duplicateFiles.add(file);
  }
  const joinedPeople = new Set([...priorPortraitOwners.keys(), ...[...context.mergedPhotoConflicts].map(personFor)]);
  const joinedDigests = new Map<Person, Set<string>>();
  for (const { person, photo } of claims) {
    if (!joinedPeople.has(person)) continue;
    const digests = joinedDigests.get(person) ?? new Set<string>();
    digests.add(photo.digest);
    joinedDigests.set(person, digests);
  }
  const preferred = new Map<Person, Claim>();
  for (const claim of claims) {
    const { person, source, photo } = claim;
    const keys = [photo.file, photo.digest];
    if ((joinedDigests.get(person)?.size ?? 0) > 1 ||
        keys.some(key => groupAssets.has(key) || ambiguous.has(key) && ambiguous.get(key) !== claim.owner)) continue;
    const current = preferred.get(person);
    if (!current || priority[source] < priority[current.source] ||
        source === current.source && photo.file < current.photo.file) preferred.set(person, claim);
  }
  for (const contact of contacts ?? []) if (contact === context.mergedOwner || context.selfLinks?.ownerName &&
    comparableName(contact.displayName) === context.selfLinks.ownerName ||
    contact.addresses.some(address => address.type === 'email' && ownerMails.has(context.contactEmailKey(address.value)))) owner.add(contact);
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
    node.portraitKey = selected.account;
    if (source === 'contacts') googleAttached.add(node.id);
  }
  for (const contact of contacts ?? []) {
    const selected = preferred.get(contact);
    if (!selected || !contact.sourceKey || contact.business || context.ownerContacts.has(contact)) continue;
    const { source, file } = use(selected);
    contactPhotos.set(contact.sourceKey, file);
    context.contactPortraitKeys.set(contact.sourceKey, selected.account);
    photoSources.set(contact.sourceKey, source);
  }
  return duplicateFiles.size;
}

function finishConnectionModel(context: ConnectionContext, duplicatePortraitFiles: number, buildAt: string): ConnectionModel {
  const { chats, nodes, contacts, selfLinks, headerNames, dayOf, googleAttached, hiddenNames, linked,
    selfIdentified, selfHidden, timeZone, gmailHidden, gmailNames, aliases, sameAsUnjoined } = context;
  const ringDay = localDate(buildAt, timeZone ?? 'UTC');
  const buildInstant = Date.parse(buildAt);
  const contactDay = (at: string | null, museAt?: string) => {
    const day = dayOf(at);
    return day && (museAt ? Date.parse(museAt) <= buildInstant :
      day <= ringDay && (at === day || Date.parse(at) <= buildInstant)) ? day : null;
  };
  const contactFallbackDays = new Map<string, string>();
  for (const chat of chats) {
    if (chat.kind !== 'one-to-one' && chat.kind !== 'shared-email' || contactDay(chat.latest, chat.latestMuseAt)) continue;
    const latestDay = dayOf(chat.latest);
    let fallback: string | null = null;
    for (const at of context.activityDatesByChat.get(chat.id) ?? []) {
      const day = contactDay(at);
      if (day && !(chat.platform === 'messages' && day === latestDay) && (!fallback || day > fallback)) fallback = day;
    }
    if (fallback) contactFallbackDays.set(chat.id, fallback);
  }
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
  // A member's own group date when the chat records one, otherwise the chat's latest date, as in `savedGroupDates`.
  const ownGroupAt = new Map<string, Map<string, string>>();
  for (const chat of chats) if (chat.groupActivity) ownGroupAt.set(chat.id, new Map(chat.groupActivity.members));
  const exactDatesByContact = new Map<string, Map<string, string>>();
  const exactGroupActivityByChat = new Map<string, NonNullable<GraphChat['groupActivity']>>();
  for (const [chat, { size, snapshot, authors }] of context.nativeGroupAuthors) {
    const members: [string, string][] = [];
    for (const [contact, at] of authors) {
      const key = contact.sourceKey;
      if (!key || context.ownerContacts.has(contact)) continue;
      members.push([key, at]);
      const dates = exactDatesByContact.get(key) ?? new Map<string, string>();
      dates.set(chat, at);
      exactDatesByContact.set(key, dates);
    }
    exactGroupActivityByChat.set(chat, { size, snapshot, members });
  }
  const groupContactKeys = new Map<string, string>();
  const whatsappContactKeysByNode = new Map<string, string>();
  if (context.whatsappNameContacts.size) {
    const exact = contactsByConnectionRoot(context);
    const byRoot = new Map<string, Set<SavedContact>>();
    for (const [key, contact] of context.whatsappNameContacts) {
      const root = context.find(key);
      const candidates = byRoot.get(root) ?? new Set(exact.get(root));
      candidates.add(contact);
      byRoot.set(root, candidates);
    }
    for (const [root, contacts] of byRoot) {
      const node = nodes.get(root), contact = [...contacts][0];
      if (node && contacts.size === 1 && !context.ownerContacts.has(contact)) whatsappContactKeysByNode.set(node.id, contact.sourceKey);
    }
  }
  if (context.contacts?.some(contact => !contact.sheet)) {
    const groupMembers = new Set(chats.flatMap(chat => [
      ...(chat.kind === 'group' || chat.kind === 'shared-email') && !chat.unresolved ? chat.members : [],
      ...chat.sharedGroupActivity?.members ?? [], ...chat.groupActivity?.members.map(([id]) => id) ?? []]));
    if (groupMembers.size || exactDatesByContact.size) for (const [root, contacts] of contactsByConnectionRoot(context)) {
      const node = nodes.get(root);
      if (!node || contacts.size !== 1) continue;
      const key = [...contacts][0].sourceKey;
      if (groupMembers.has(node.id) || exactDatesByContact.has(key)) groupContactKeys.set(node.id, key);
    }
  }
  // A member's own group date, else the chat's latest date; a Facebook group shared with a peer source dates only
  // the members on the roster that supplied each date.
  const contactAt = (chat: GraphChat, nodeId: string, exactDates: Map<string, string> | undefined) => {
    const own = exactGroupActivityByChat.has(chat.id) ? exactDates?.get(chat.id) : ownGroupAt.get(chat.id)?.get(nodeId);
    if (own) return { at: own, museAt: chat.groupMemberMuseAt?.[nodeId] };
    if (chat.memberDatesOnly) return { at: null, museAt: chat.latestMuseAt };
    const activity = memberChatActivity(chat, nodeId);
    if (chat.sharedGroupActivity) return activity?.sourceLocalDay ?
      { at: activity.at?.slice(0, 10) ?? null, museAt: activity.at?.length > 10 ? activity.at : undefined } : { at: activity?.at ?? null };
    return { at: chat.memberDatesUnknown ? chat.latest : activity?.at ?? null, museAt: chat.latestMuseAt };
  };
  const result = [...nodes].map(([root, { kinds, profile, reported, mail, named, ...node }]) => {
    const business = businessOf(root, node, mail, named);
    const address = mail.size === 1 ? [...mail][0] : null;
    const headerName = profile === 'address' && address !== null ? headerNames.get(address) : undefined;
    if (headerName !== undefined) appliedNames.add(address);
    // Platforms where this person has a reported profile ID, so the page can refuse combining two different profiles.
    const reportedOn = [...reported].map(key => key.slice(0, key.indexOf('|')) as Platform).sort();
    const kind: Kind = kinds.has('one-to-one') ? 'direct' : kinds.has('text') ? 'text' :
      kinds.has('group') || kinds.has('shared-email') ? 'group' : 'unknown';
    let last: { day: string; chat: GraphChat } | null = null;
    // Every shared chat counts, including groups known only by their latest date.
    const exactDates = exactDatesByContact.get(node.sheetContactKey ?? groupContactKeys.get(node.id));
    const dated = [...new Set([...node.chats, ...exactDates?.keys() ?? []])].map(id => chatsById.get(id));
    for (const chat of dated) {
      const at = contactAt(chat, node.id, exactDates);
      const day = contactDay(at.at, at.museAt) ?? contactFallbackDays.get(chat.id);
      if (!day) continue;
      if (last === null || day > last.day || (day === last.day && direct(chat) && !direct(last.chat))) last = { day, chat };
    }
    const ring = ringForDay(last?.day ?? null, ringDay);
    const nameMissing = headerName === undefined && node.naming !== 'named' && emailKey(node.label) !== null;
    return { ...node, ...(nameMissing ? { nameMissing: true as const } : {}),
      ...(headerName === undefined ? {} : { label: headerName, initials: initials(headerName),
      naming: displayNaming(headerName), editLabel: address,
      unmatchedAddresses: [...node.unmatchedAddresses ?? [], { source: 'gmail' as const, type: 'email' as const, value: address }] }),
      ring: ring.id, ringLabel: ring.label, kind, lastActivity: last?.day ?? null,
      lastNote: last === null ? (!timeZone && dated.some(chat => contactAt(chat, node.id, exactDates).at !== null) ?
        'No time zone supplied, so the activity day is unknown.' : 'No activity date returned for any shared chat.') :
        `${last.day} · ${
          last.chat.kind === 'group' ? `contacted in ${last.chat.label}` :
            last.chat.kind === 'shared-email' ? 'contacted in a group email' :
            last.chat.kind === 'unknown' ? `contacted on ${PLATFORMS[last.chat.platform]}` :
              last.chat.kind === 'text' ? 'latest observed message (inferred day)' :
                last.chat.platform === 'gmail' ? 'latest email with only them' :
                last.chat.platform === 'messages' && last.chat.latestFromMuse ? 'latest text activity reported by Muse' :
                last.chat.platform === 'messages' && last.chat.latestFromList ?
                  'latest conversation-list activity date (direction unknown)' :
                last.chat.platform === 'messages' ? 'latest observed one-to-one text (inferred day)' : 'latest one-to-one activity'}`,
      platformLabels: node.platforms.map(p => PLATFORMS[p]),
      identityNote: (profile === 'sameAs' ? 'Combined because you said these names are the same person.' :
        profile === 'sameName' ? 'Joined by a unique full name. Names marked separate and entries with conflicting identity evidence stay apart.' :
        profile === 'joined' ? 'You confirmed these entries are one person; they are joined only where you confirmed it.' :
        kind === 'text' ? 'Participants were not captured; not linked to any contact.' :
        profile === 'address' ? 'An email address you wrote to; joined with other sources only where you confirmed it.' :
        profile === 'phone' ? 'One-to-one texts whose captured participant number matches exactly one saved contact.' :
        profile === 'whatsappPhone' ? 'A WhatsApp number matched exactly one saved contact.' :
        profile === 'memberPhone' ? 'Observed Messages group member whose captured number matches exactly one saved contact; never linked by name.' :
        profile === 'memberTitle' ? 'Linked from a participant name or number in the Messages group title.' :
        profile === 'roster' ? 'Name seen in a Messages group roster.' :
        profile === 'reviewed' ? 'You reviewed this observed Messages group member as this saved contact.' :
        profile === 'reviewedDirect' ? 'You reviewed the one participant of this direct Messages conversation, shown by name without a number, as this saved contact; Details names never link automatically.' :
        profile === 'contact' ? 'An email address you wrote to, named by the one contact it is saved under; addresses on that one contact show together.' :
        profile === 'confirmed' ? 'You confirmed this person matches a saved friend photo; joined only where you confirmed it.' :
        profile === 'reported' && node.platforms.includes('groupme') ? 'Matched across GroupMe chats by saved user ID, not name.' :
        profile ? `Muse-reported profile ID; unverified.${node.photoSource === 'facebook' ? ' Photo attached by exact profile ID match.' : ''}` :
          'No profile ID; not joined with any other entry.') +
        (headerName === undefined ? '' : ` Name came from Google (Gmail headers or your Google contacts) for ${address}.`) +
        (googleAttached.has(node.id) ? ' Google photo attached by unique exact connection email/phone evidence, not by name or image.' : ''),
      ...(reportedOn.length ? { reportedOn } : {}), ...(hiddenNames.has(comparableName(node.label)) ? { hidden: true } : {}),
      ...(business === 'person' ? { personRule: true as const } : business ? { business } : {}) };
  });
  const groups: GraphNode[] = chats.filter(chat => chat.kind === 'group' && !chat.unresolved &&
    (chat.members.length || chat.membersKnown === false || chat.groupPhoto)).map(chat => {
    const day = contactDay(chat.latest, chat.latestMuseAt);
    const ring = ringForDay(day, ringDay);
    return { id: `group-${chat.id}`, groupChat: chat.id, label: chat.label, initials: chat.initials ?? initials(chat.label), kind: 'group',
      ring: ring.id, ringLabel: ring.label, lastActivity: day,
      lastNote: day === null ? 'Group activity date unknown.' : `${day} · Latest message in this group.`,
      platforms: [chat.platform], platformLabels: [PLATFORMS[chat.platform]], chats: [chat.id], photo: chat.groupPhoto ?? null,
      identityNote: chat.membersKnown === false ? 'Observed group; its members are unknown.' :
        chat.unlinkedMembers !== undefined ? `Observed current members; ${
          chat.unlinkedMembers === null ? 'total unknown' : `${chat.unlinkedMembers} unnamed`}. Past membership unknown.` :
        'Members retain their own identity and hide/combine choices.' };
  });
  const photoCoverage: NonNullable<ConnectionModel['photoCoverage']> = { contacts: 0, groupme: 0, facebook: 0, missing: [], duplicatePortraitFiles,
    groups: { instagram: 0, messenger: 0 },
    byRing: RINGS.map(({ id, label }) => ({ id, label, people: 0, withPhoto: 0 })) };
  const coverageByRing = new Map(photoCoverage.byRing.map(ring => [ring.id, ring]));
  const classifiedBusinesses = new Set<SavedContact>();
  for (const node of result) {
    const contact = context.contactForNode.get(node.id);
    if (contact && node.business) classifiedBusinesses.add(contact);
    if (!node.isOwner && !node.business) {
      const ring = coverageByRing.get(node.ring);
      ring.people++;
      if (node.photo) ring.withPhoto++;
    }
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
  return { nodes: result, groups, chats, linkedPhotos: [...linked.values()], selfIdentified, selfHidden, asOf, ringDay, buildAt, timeZone, gmailHidden,
    participantApprovals: {
      photoUsed: context.usedLinks.size, photoUnused: (context.photoLinks?.size ?? 0) - context.usedLinks.size,
      selfUsed: context.usedSelf.size, selfUnused: (context.selfLinks?.size ?? 0) - context.usedSelf.size,
      promoted: context.promotedApprovals
    },
    contactPhotos: context.contactPhotos, contactPortraitKeys: context.contactPortraitKeys, photoCoverage, addressNames: context.addressNames,
    ownerContactKeys: new Set([...context.ownerContacts].flatMap(contact => contact.sourceKey ? [contact.sourceKey] : [])),
    groupReviewMembers: context.groupReviewMembers,
    nameMatches: { ...context.nameMatches, guards: new Map([...context.nameGuards].map(([name, guards]) => {
      const ids = (roots: Iterable<string>) => [...new Set([...roots].map(key => nodes.get(context.find(key))?.id).filter(Boolean))];
      return [name, guards.map(guard => ({ reason: guard.reason, scope: guard.scope, contactKeys: guard.contactKeys,
        nodeIds: new Set(ids(guard.roots)), evidence: { nodeIds: ids(guard.evidenceRoots), contactKeys: guard.evidenceContacts } }))];
    })) },
    textThreadChats: context.textThreadChats, gmailDirect: context.gmailDirect, latestSnapshotDays: context.latestSnapshotDays,
    rejectedSheetLinks: context.unplacedRejections,
    messagesRoster: new Map([...context.messagesRoster].map(([key, { entryKey, chatId }]) =>
      [key, { nodeId: nodes.get(context.find(entryKey)).id, chatId }])),
    ...(context.linkEvidence ? { linkEvidence: context.linkEvidence, linkRosterRefs: context.linkRosterRefs,
      reviewNameAccounts: context.reviewNameAccounts, reviewNativeSlots: context.reviewNativeSlots, reviewCaptureAccounts: context.reviewCaptureAccounts,
      reviewRejectionAliases: reviewRejectionAliases(context) } : {}),
    activityDatesByChat: context.activityDatesByChat, nativeUtcDaysByChat: context.nativeUtcDaysByChat,
    ...(contactFallbackDays.size && { contactFallbackDays }),
    exactContactKeysByChat: context.exactContactKeysByChat, namedGroupChats: context.namedGroupChats,
    ...(whatsappContactKeysByNode.size && { whatsappContactKeysByNode }),
    ...(context.whatsappGroupSizes.size && { whatsappGroupSizes: context.whatsappGroupSizes }),
    ...(groupContactKeys.size && { groupContactKeys }),
    ...(exactGroupActivityByChat.size && { exactGroupActivityByChat }),
    fieldTrace: { nodes: context.fieldTrace.entries, self: context.fieldTrace.self, chats: context.fieldTrace.chats,
      savedNamed: context.fieldTrace.savedNamed },
    ...(context.groupMembers.groups || context.memberLinks ? { messagesGroupMembers: context.groupMembers } : {}),
    ...(context.participantIdentities ? { messagesDirectIdentities: context.directIdentities } : {}),
    ...(context.textThreadChats.size ? { messagesProjection: context.textProjection } : {}),
    ...(gmailNames ? { gmailNames: { applied: appliedNames.size,
      conflicting: [...gmailNames.names.values()].filter(names => names.size > 1).length,
      empty: [...gmailNames.names.values()].filter(names => names.size === 0).length } } : {}),
    ...(aliases.size ? { sameAsUnjoined } : {}) };
}

function connectionModel(options: ConnectionProjectionOptions, conflicts?: ReviewConflicts): ConnectionModel {
  const buildAt = options.buildAt ?? new Date().toISOString();
  const context = createConnectionContext(options, Boolean(conflicts?.retainedPhoneAccounts?.size));
  collectMuseEntries(context, Date.parse(buildAt));
  const { titleGroups, owner } = collectTextEntries(context, buildAt);
  collectWhatsAppEntries(context, options.whatsapp, buildAt);
  collectGmailEntries(context);
  const held = joinConfirmedPeople(context, conflicts);
  if (held) {
    const mailboxReviewRefs = new Set(options.mailboxReviewRefs);
    for (const person of held)
      for (const member of person.members) if (member.source !== 'google-contacts') mailboxReviewRefs.add(memberRef(member));
    const peopleLinks = { ...options.peopleLinks, people: options.peopleLinks.people.filter(person => !held.has(person)) };
    // Recollect address evidence without the held members before validating any other approvals.
    return connectionModel({ ...options, buildAt, peopleLinks, mailboxReviewRefs },
      { retainedPhoneAccounts: conflicts.retainedPhoneAccounts, onSheetConflict: conflicts.onSheetConflict,
        onOwnerPhoneConflict: conflicts.onOwnerPhoneConflict });
  }
  // Keep the group's link evidence separate from display-name joins in the chart.
  const groupEvidence = groupReviewEvidence(context);
  context.personOf.forEach((_, key) => context.linkedPeople.add(key));
  const exactRoots = new Map<string, string>();
  let exactContacts: ReturnType<typeof portraitContactOwners> | undefined;
  if (!options.exactIdentitiesOnly) {
    // Sheet row merges are exact identity evidence even when the chart applies them after name joins.
    const aliasParents = new Map<string, string>();
    joinSheetAliasRoots(context, aliasParents);
    const findExact = (key: string) => {
      let root = context.find(key);
      while (aliasParents.has(root)) root = aliasParents.get(root);
      return root;
    };
    exactContacts = portraitContactOwners(context, findExact);
    for (const { key } of context.entries) if (!exactRoots.has(key)) {
      const root = findExact(key);
      exactRoots.set(key, root);
      exactRoots.set(context.find(key), root);
    }
    joinUniqueFullNames(context);
  }
  joinSheetAliasRoots(context);
  const messagesTitleNameJoins = options.exactIdentitiesOnly ? undefined : linkMessagesTitleGroups(context, titleGroups, owner);
  for (const [root, reason] of context.nameJoinReasons) {
    if (context.find(root) !== root) context.nameJoinReasons.delete(root);
    else context.nameMatches.byReason[reason] = (context.nameMatches.byReason[reason] ?? 0) + 1;
  }
  const creationMethods = options.collectCreationMethods ? new Map<string, { email?: string; phone?: string }>() : undefined;
  buildConnectionNodes(context, groupEvidence, creationMethods);
  attachSharedGroupDates(context);
  const model = finishConnectionModel(context, attachConnectionPhotos(context, exactRoots, exactContacts),
    buildAt);
  if (creationMethods?.size) model.creationMethods = creationMethods;
  if (context.instagramHandles.shown.size) {
    const { shown, named, joined, suggested } = context.instagramHandles;
    model.instagramHandles = { shown: shown.size, named: named.size, joined, suggested,
      unresolved: model.nodes.filter(node => !node.hidden && !node.sheetContactKey &&
        node.platforms.every(platform => platform === 'instagram') && instagramHandle(node.label)).length };
  }
  if (model.linkEvidence) {
    if (messagesTitleNameJoins?.length) model.messagesTitleNameJoins = messagesTitleNameJoins;
    model.linkCaptureKeys = new Map((['messenger', 'instagram'] as const).map(source =>
      [source, hashJSON((options.muse ?? []).filter(capture => capture.source === source))]));
    model.legacyTrackingKeys = options.muse?.find(source => source.legacyTrackingKeys)?.legacyTrackingKeys;
  }
  return model;
}

function contactSnapshotGraph({ snapshot, observations, whatsapp, muse, photos, timeZone, buildAt, photoLinks, selfLinks, gmail, peopleLinks,
  googlePhotos, gmailNames, memberLinks, participantIdentities, collectLinkEvidence, collectCreationMethods, mailboxReviewRefs, exactIdentitiesOnly }: Omit<ConnectionOptions, 'contacts' | 'muse'> & {
    snapshot: Pick<ContactSnapshot, 'contacts' | 'sheet'>;
    muse?: (MuseSource | Extract<MuseRecency, { source: 'whatsapp' }>)[];
  }, conflicts?: ReviewConflicts) {
  const aliases = snapshot.sheet?.aliases;
  const modelContacts = sheetModelContacts(snapshot);
  const sheetAliases = sheetModelAliases(snapshot, modelContacts);
  let separateRosterSlots: ConnectionOptions['separateRosterSlots'];
  let originalMemberKeys: ConnectionProjectionOptions['originalMemberKeys'];
  let originalPeople: ConnectionProjectionOptions['originalPeople'];
  if (aliases?.length) {
    const contacts = new Map(modelContacts.map(contact => [contact.id, contact]));
    const byKey = new Map(aliases.map(alias => [alias.sourceKey, alias]));
    const resolve = (key: string, name: string) => {
      const alias = byKey.get(key);
      return alias?.displayName === name ? contacts.get(alias.targetId) : undefined;
    };
    if (memberLinks) {
      const projected = sheetMemberBindings(snapshot, memberLinks, observations, { selfLinks, participantIdentities });
      memberLinks = { ...memberLinks, bindings: projected.bindings };
      separateRosterSlots = projected.separateRosterSlots;
      originalMemberKeys = projected.originalKeysByBinding;
    }
    if (peopleLinks) {
      const grouped = new Map<string, typeof peopleLinks.people[number]>();
      const original = new Map<ReviewedPerson, ReviewedPerson[]>();
      const mergedTargets = new Set(aliases.map(alias => contacts.get(alias.targetId)?.sourceKey));
      const people = peopleLinks.stableReview ? peopleLinks.people : peopleLinks.people.flatMap(person => {
        const anchor = person.members.find(member => member.source === 'google-contacts');
        if (!anchor) return [person];
        const target = resolve(anchor.sourceKey, person.displayName), key = target?.sourceKey ?? anchor.sourceKey;
        if (!mergedTargets.has(key)) return [person];
        if (target && !target.displayName) return [person];
        const members = person.members.map(member => {
          if (member.source !== 'google-contacts') return member;
          const resolved = resolve(member.sourceKey, person.displayName);
          return resolved ? { ...member, sourceKey: resolved.sourceKey } : member;
        });
        const prior = grouped.get(key);
        if (!prior) {
          const merged = { ...person, displayName: target?.displayName ?? person.displayName, members };
          grouped.set(key, merged);
          original.set(merged, [person]);
          return [merged];
        }
        const unique = new Map([...prior.members, ...members].map(member =>
          [member.source === 'google-contacts' ? member.sourceKey : memberRef(member), member]));
        prior.members = [...unique.values()];
        original.get(prior).push(person);
        if (person.carriedLegacy !== true) delete prior.carriedLegacy;
        return [];
      });
      const bySource = sheetContactsBy(snapshot, 'sourceKey');
      originalPeople = original;
      peopleLinks = { ...peopleLinks, people, rejections: peopleLinks.rejections?.map(rejection =>
        ({ ...rejection, contact: bySource.get(rejection.contact)?.sourceKey ?? rejection.contact })) };
      if (conflicts && original.size) {
        const report = (onConflict?: ConflictingPerson): ConflictingPerson | undefined => onConflict &&
          (person => (original.get(person) ?? [person]).forEach(onConflict));
        conflicts = { ...conflicts, onSheetConflict: report(conflicts.onSheetConflict), onMailboxConflict: report(conflicts.onMailboxConflict),
          onOwnerPhoneConflict: report(conflicts.onOwnerPhoneConflict) };
      }
    }
  }
  return connectionModel({ observations, whatsapp, muse: muse?.filter(source => source.source !== 'whatsapp'),
    photos, timeZone, buildAt, photoLinks, selfLinks, gmail, peopleLinks,
    contacts: modelContacts, googlePhotos, gmailNames, memberLinks, participantIdentities, collectLinkEvidence, collectCreationMethods, mailboxReviewRefs,
    exactIdentitiesOnly, separateRosterSlots, sheetAliases, originalMemberKeys, originalPeople }, conflicts);
}

// Measures every person's and group's ring from one day, the page's build day, so rings show time since last contact.
function applyRingDay(model: ConnectionModel, day: string): ConnectionModel {
  if (model.ringDay === day) return model;
  model.ringDay = day;
  const coverage = new Map(model.photoCoverage?.byRing.map(row => [row.id, row]));
  for (const row of coverage.values()) row.people = row.withPhoto = 0;
  for (const node of [...model.nodes, ...model.groups]) {
    const ring = ringForDay(node.lastActivity?.slice(0, 10) ?? null, day);
    node.ring = ring.id;
    node.ringLabel = ring.label;
  }
  for (const node of model.nodes) {
    const row = coverage.get(node.ring);
    if (!row || node.isOwner || node.business) continue;
    row.people++;
    if (node.photo) row.withPhoto++;
  }
  return model;
}

export { connectionModel, contactSnapshotGraph, chatChronology, correspondenceHistory, applyRingDay, ringForDay,
  savedAddressKeys, addressDigests, PLATFORMS, RINGS };
