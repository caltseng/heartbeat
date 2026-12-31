import { text, requireValue, hashJSON } from '../core/lib.ts';
import type { SavedContact } from '../core/identity.ts';
import { normalized, emailKey, mailboxKey, capturedPhoneKey, comparableName, contactLookup, displayNaming, phoneResolver } from '../core/identity.ts';
import type { GmailRow, GmailSource } from '../sources/gmail-metadata.ts';
import type { ChartMember, ConnectionOptions, GroupThreadMetadata, MuseSource, PersonMember, Platform, TextObservations } from './connection-types.ts';
import type { GraphChat } from './connection-types.ts';

// Exact identity keys and display naming shared by the connection graph, link files and identity review.
const memberRef = (member: PersonMember) => member.source === 'gmail' ? `gmail|${member.address}` :
  member.source === 'google-contacts' ? member.sourceKey : member.source === 'groupme' ? `groupme|user:${member.userId}` :
  member.source === 'whatsapp' ? `whatsapp|${member.participantKey}` :
  member.captureDigest ? `capture|${member.source}|${member.captureDigest}|${member.snapshotChatIndex}|${member.participantIndex}` :
  member.reportedChatId === null ?
    `snapshot|${member.source}|${member.snapshotChatIndex}|${member.participantIndex}` :
    `${member.source}|${member.reportedChatId}|${member.participantIndex}`;
const memberGroupKey = (refs: Iterable<string>) => hashJSON([...new Set(refs)].sort());

export function metaChatMember(source: 'messenger' | 'instagram',
  row: Pick<MuseSource['records'][number], 'reportedChatId' | 'participants' | 'museReviewSlots'>, position: number,
  rowIndex?: number): Extract<ChartMember, { reportedChatId: string | null }> {
  const scope = row.museReviewSlots?.[position];
  return { source, reportedChatId: row.reportedChatId ?? null, participantName: row.participants[position].name,
    ...(scope ?? { participantIndex: position, ...(row.reportedChatId == null && { snapshotChatIndex: rowIndex }) }) };
}

export function memberChatActivity(chat: GraphChat, member: string, snapshot = chat.asOf): {
  at: string | null; snapshot: string | null; sourceLocalDay?: true; members?: string[];
} | null {
  if (chat.memberDatesUnknown) return null;
  const shared = chat.sharedGroupActivity;
  if (!shared) return { at: chat.latest, snapshot };
  const micros = (value: string) => Number(/\.\d{3}(\d{1,3})(?=Z|[+-])/.exec(value)?.[1].padEnd(3, '0') ?? 0);
  const newer = (a: string, b: string) => a.length === 10 || b.length === 10 ?
    a.slice(0, 10) > b.slice(0, 10) || a.slice(0, 10) === b.slice(0, 10) && a.length > b.length :
    Date.parse(a) > Date.parse(b) || Date.parse(a) === Date.parse(b) && micros(a) > micros(b);
  let best = shared.at && shared.members.includes(member) ? shared : null;
  for (const roster of [shared.prior, ...shared.archived ?? []])
    if (roster?.at && roster.members.includes(member) && (!best?.at || newer(roster.at, best.at))) best = roster;
  return best;
}

function reviewAccountKey(member: ChartMember, reported?: string, anonymousChat?: string) {
  if (member.source === 'gmail') return hashJSON(['gmail', 'address', member.address]);
  if (member.source === 'groupme') return hashJSON(['groupme', 'account', member.userId]);
  if (member.source === 'whatsapp') return hashJSON([member.source, member.participantKey]);
  if (reported) return hashJSON([member.source, 'account', reported]);
  return chatReviewNameKey(member) ??
    (member.captureDigest ? hashJSON([memberRef(member), member.participantName]) : legacyChatReviewKey(member, anonymousChat));
}

function chatReviewNameKey(member: ChartMember) {
  // A capture-scoped Muse slot in a local chat keeps its capture key: local chat IDs can repeat across daily captures.
  if (!('reportedChatId' in member) || !member.reportedChatId || !member.participantName ||
    member.captureDigest && member.reportedChatId.startsWith('local-')) return null;
  return hashJSON([member.source, 'chat-name', member.reportedChatId, member.participantName]);
}

function legacyChatReviewKey(member: Extract<ChartMember, { reportedChatId: unknown }>, anonymousChat?: string) {
  return hashJSON([member.source, 'slot', member.reportedChatId ?? anonymousChat ?? memberRef(member),
    member.participantIndex, member.participantName]);
}

export { chatReviewNameKey, legacyChatReviewKey };
function observedAddress(name: string | null, keyOfEmail = emailKey, keyOfPhone = (value: string) => normalized('phone', value)): string | null {
  if (!name) return null;
  const email = keyOfEmail(name);
  if (email) return `email:${email}`;
  const phone = keyOfPhone(name);
  return phone ? `phone:${phone}` : null;
}

function exactAddressOwners(contacts: readonly SavedContact[], keyOfEmail = emailKey, keyOfPhone?: (value: string) => string | null) {
  const owners = new Map<string, Set<string>>();
  for (const contact of contacts) for (const { type, value } of contact.addresses) {
    const key = observedAddress(value, keyOfEmail, keyOfPhone);
    if (!key?.startsWith(`${type}:`) || !contact.sourceKey) continue;
    const keys = owners.get(key) ?? new Set<string>();
    keys.add(contact.sourceKey);
    owners.set(key, keys);
  }
  return owners;
}

function reviewContactAllowed(contact: SavedContact, ownerName: string | undefined, hiddenNames: ReadonlySet<string>,
  { emails, phones, keyOfEmail = mailboxKey }: { emails: ReadonlySet<string>; phones: ReadonlySet<string>; keyOfEmail?: typeof emailKey }): boolean {
  const name = comparableName(contact.displayName);
  return Boolean(contact.sheet) && displayNaming(contact.displayName) === 'named' && name !== ownerName &&
    !hiddenNames.has(name) && !contact.addresses.some(({ type, value }) => type === 'email' ? emails.has(keyOfEmail(value)) :
      type === 'phone' && hasOwnerPhone(phones, value));
}

const isGroupMeUserId = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
// Role mailboxes (orders@, noreply@ …), bulk-mail sending subdomains and hosted bulk senders belong to organizations; an
// address no saved contact names is classified a business by these and excluded until the owner marks it a person.
const ROLE_MAILBOX = /^(no-?reply|do-?not-?reply|donotreply|info|support|help|hello|team|sales|billing|orders?|receipts?|notifications?|news|newsletters?|marketing|admin|contact|service|customer-?service|accounts?|updates|mail|mailer|jobs|careers|office|events|reservations?|bookings?|feedback|press|shop|store|front-?desk|reception|appointments?|scheduling|general|registrar|webmaster|postmaster|alerts?|membership|donations?|giving|invoices?|payments?|bounces?|shipping|shipments?|deliver(y|ies)|tracking|auto-?confirm|confirm(ation)?s?|digest|promos?|promotions?|offers?|deals|rewards|statements?|security|verify|verification|subscriptions?|unsubscribe|community|hr|recruiting|automated|robot|daemon)([._+-].*)?$/;
// The prefix must be a subdomain of an organization's domain (mail.shop.example), not a consumer provider (mail.com) or a school.
const BULK_DOMAIN = /^(e|em|email|mail|mailer|news|reply|notifications?|mg|mkt|marketing|info|bounce|send|sender|txn|transactional)\d*\.[^.]+\.[^.]+/;
// Hosted bulk-sending services; mail from their domains is sent for an organization, not by a person.
const BULK_SENDER = /(^|\.)(amazonses\.com|sendgrid\.net|mcsv\.net|mcdlv\.net|rsgsv\.net|mailchimpapp\.net|mandrillapp\.com|sparkpostmail\.com|mktomail\.com|exacttarget\.com|messagegears\.net|cmail\d*\.com|createsend\.com|klaviyomail\.com|sailthru\.com|postmarkapp\.com|mailgun\.org|facebookmail\.com)$/;
const SCHOOL_DOMAIN = /\.(edu|edu\.[a-z]{2}|ac\.[a-z]{2})$/;
const automatedAddress = (address: string) => {
  const [local, domain = ''] = address.toLowerCase().split('@');
  return ROLE_MAILBOX.test(local) || (BULK_DOMAIN.test(domain) && !SCHOOL_DOMAIN.test(domain)) || BULK_SENDER.test(domain) ||
    /noreply|no-reply|newsletter|mailer-daemon|notification|auto-?confirm/.test(local);
};
function groupChatLabel(groupName: string | null | undefined, members: readonly (string | null)[], total = members.length): string {
  if (groupName?.trim()) return groupName.trim();
  const names = members.map(name => name?.trim() || 'Member name unknown');
  const remaining = Math.max(names.length, total) - Math.min(2, names.length);
  return names.slice(0, 2).join(', ') + (remaining > 0 ? ` and ${remaining} ${remaining === 1 ? 'other' : 'others'}` : '') || 'Members unknown';
}
const messagesPersonName = (name: unknown): name is string => typeof name === 'string' && /\p{L}/u.test(name) &&
  displayNaming(name) === 'named' && !capturedPhoneKey(name) && !/^(?:unknown|member name unknown)$/i.test(name.trim());
const messagesRosterKey = (scope: string | undefined, thread: string, slot: string) =>
  `messages|roster|${hashJSON([scope ?? null, thread, slot])}`;
function hasOwnerPhone(phones: ReadonlySet<string>, value: string | null | undefined) {
  const key = value == null ? null : capturedPhoneKey(value);
  return key !== null && phones.has(key);
}
export function sheetAliasOwner(contacts: readonly SavedContact[], aliases: Iterable<{ contact: SavedContact; name: string | null }>,
  ownerName?: string) {
  if (!aliases || !ownerName) return null;
  const targets = new Set<SavedContact>();
  for (const { contact, name } of aliases) if (comparableName(name) === ownerName) targets.add(contact);
  if (!targets.size) return null;
  for (const contact of contacts) if (comparableName(contact.displayName) === ownerName) targets.add(contact);
  return targets.size === 1 ? [...targets][0] : null;
}

export function messagesSelfParticipants(threads: TextObservations['threads'] = []) {
  return threads.flatMap(thread => (thread.participants ?? []).filter(row => row.isSelf === true));
}
function messagesOwnerPhones(threads: TextObservations['threads']) {
  return new Set(messagesSelfParticipants(threads).flatMap(row => row.phones.map(capturedPhoneKey))
    .filter((key): key is string => key !== null));
}
function messagesOwner(contacts: readonly SavedContact[], selfLinks: ConnectionOptions['selfLinks'],
  threads: TextObservations['threads'], resolvePhone = phoneResolver(contacts), mergedOwner?: SavedContact | null) {
  const name = selfLinks?.ownerName, phones = messagesOwnerPhones(threads);
  const names = new Set([name].filter(Boolean));
  const capturedSelfNames = messagesSelfParticipants(threads).map(row => row.displayName).filter(messagesPersonName);
  const email = contacts.some(row => row.sheet) ? mailboxKey : emailKey;
  const emails = new Set((selfLinks?.ownerAddresses ?? []).map(email).filter(Boolean));
  const contact = (row: SavedContact) => row === mergedOwner || names.has(comparableName(row.displayName)) || row.addresses.some(({ type, value }) =>
    type === 'email' ? emails.has(email(value)) : type === 'phone' && hasOwnerPhone(phones, value));
  const slot = ({ isSelf, displayName, phones: numbers }: {
    isSelf?: unknown; displayName?: string | null; phones: readonly string[]
  }) =>
    isSelf === true || (isSelf !== false && names.has(comparableName(displayName))) || numbers.some(number => {
      const saved = resolvePhone.each(number);
      return hasOwnerPhone(phones, number) || Boolean(saved && contact(saved));
    });
  // An explicit self name can rule out a title label, not a different person identified by phone.
  return { name, names, phones, contact, slot, capturedSelfNames, resolvePhone };
}

type GroupParticipant = NonNullable<NonNullable<TextObservations['threads']>[number]['participants']>[number];
export const messagesGroupPeer = (isSelf: unknown, incremental: boolean | undefined) =>
  isSelf === false || !incremental && isSelf === undefined;

export function reconcileMessagesRoster(names: readonly string[], captured: readonly GroupParticipant[],
  linkedSlots: ReadonlyMap<string, SavedContact>, reviewed: ReadonlyMap<string, SavedContact>,
  { owner, separate, incremental }: { owner: ReturnType<typeof messagesOwner>;
    separate?: ReadonlyMap<string, ReadonlySet<string>>; incremental?: true }) {
  const ownerNames = new Set([...owner.names, ...captured.filter(owner.slot).map(row => comparableName(row.displayName))]);
  type RosterEntry = { slots: string[]; label: string; phones: readonly string[]; contact?: SavedContact };
  const details: (RosterEntry & { capturedName: boolean })[] = [], roster: RosterEntry[] = [];
  for (const [index, participant] of captured.entries()) {
    const contact = linkedSlots.get(participant.key), capturedName = participant.displayName;
    if ((!messagesGroupPeer(participant.isSelf, incremental) && !contact) || owner.slot(participant)) continue;
    const label = messagesPersonName(capturedName) ? capturedName : contact?.displayName;
    if (!messagesPersonName(label)) continue;
    details.push({ slots: [participant.key ?? `participant:${index}`], label, phones: participant.phones, contact,
      capturedName: messagesPersonName(capturedName) });
  }
  const matched = new Set<RosterEntry>(), assigned = new Set<string>();
  const labels = names.flatMap((label, index) => {
    const slot = `member-name:${index}`, name = comparableName(label);
    return messagesPersonName(label) && !ownerNames.has(name) ? [{ slot, label, name, contact: reviewed.get(slot) }] : [];
  }).sort((a, b) => Number(!!b.contact) - Number(!!a.contact));
  const counts = new Map<string, number>(), unreviewedCounts = new Map<string, number>();
  for (const { name, contact } of labels) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
    if (!contact) unreviewedCounts.set(name, (unreviewedCounts.get(name) ?? 0) + 1);
  }
  const observedNames = new Set(details.filter(row => row.capturedName).map(row => comparableName(row.label)));
  // Reconcile observed names first; ambiguous observed matches must not give way to a conflicting fallback.
  for (const fallback of [false, true]) {
    for (const { slot, name, contact } of labels) {
      if (assigned.has(slot) || (fallback && (counts.get(name) !== 1 || observedNames.has(name)))) continue;
      const candidates = details.filter(row => !matched.has(row) &&
        !separate?.get(slot)?.has(row.slots[0]) &&
        (!contact || row.contact === contact || !row.contact && !row.phones.length) &&
        (fallback ? !!row.contact && comparableName(row.contact.displayName) === name &&
          (!row.capturedName || !counts.has(comparableName(row.label))) : row.capturedName && comparableName(row.label) === name));
      const match = candidates.find(row => contact && row.contact === contact) ??
        (candidates.length === 1 && (fallback || contact || unreviewedCounts.get(name) === 1) ? candidates[0] : undefined);
      if (!match) continue;
      assigned.add(slot);
      matched.add(match);
      match.slots.push(slot);
      match.contact ??= contact;
    }
  }
  for (const { slot, label, contact } of labels)
    if (!assigned.has(slot)) roster.push({ slots: [slot], label, phones: [], contact });
  return { roster: [...details.filter(row => row.capturedName || matched.has(row)), ...roster], ownerNames };
}

export const sheetBusinessEvidence = (contact: Pick<SavedContact, 'displayName' | 'addresses'>) =>
  hashJSON([contact.displayName, contact.addresses]);

// Disc text for a group bubble: its saved title's initials, else the first two members' initials joined by "+".
function groupInitials(groupName: string | null | undefined, members: readonly (string | null)[]): string {
  const letter = (word: string | null | undefined) => word?.match(/[\p{L}\p{N}]/u)?.[0];
  if (groupName?.trim()) return groupName.trim().split(/\s+/).map(letter).filter(Boolean).slice(0, 2).join('').toLocaleUpperCase() || '?';
  const firsts = members.map(letter).filter(Boolean).slice(0, 2);
  return firsts.length ? firsts.join('+').toLocaleUpperCase() : '?';
}
// An SMS group is shown only when a member resolves to a saved contact: by exact address or unique exact saved name in its
// displayed member names, or as a `linked` member (exact participant number or owner review). Untitled groups are labelled by
// those members, and raw numbers never surface. `slots` is the observed member count when captured. Returns null when nothing
// resolves.
function smsGroupPresentation(group: GroupThreadMetadata, contacts: readonly SavedContact[], contactFor: ReturnType<typeof contactLookup>,
  { linked, slots, owner, ownerNames }: { linked: readonly string[]; slots: number | null; owner: ReturnType<typeof messagesOwner>;
    ownerNames: ReadonlySet<string> }) {
  const byName = new Map<string, string | null>();
  for (const contact of contacts) {
    const name = comparableName(contact.displayName);
    if (name) byName.set(name, byName.has(name) || owner.contact(contact) ? null : contact.displayName.trim());
  }
  const members = (group.memberNames ?? []).flatMap(name => {
    if (ownerNames.has(comparableName(name))) return [];
    const phone = normalized('phone', name), email = emailKey(name);
    if (!phone && !email) return [byName.get(comparableName(name)) ?? null];
    const contact = contactFor(phone ? 'phone' : 'email', phone ?? email);
    if ((phone && owner.slot({ phones: [name] })) || (contact && owner.contact(contact))) return [];
    return [contact?.displayName?.trim() || null];
  });
  const resolved = [...new Set([...linked, ...members.filter((name): name is string => !!name)])];
  // A saved title names the group only once a member resolves; groups with no saved contact are never shown.
  if (!resolved.length) return null;
  if (group.groupName?.trim()) return { label: group.groupName.trim(), initials: groupInitials(group.groupName, []) };
  const others = Math.max(members.length, slots ?? 0, resolved.length) - Math.min(2, resolved.length);
  return { label: resolved.slice(0, 2).join(', ') + (others > 0 ? ` and ${others} ${others === 1 ? 'other' : 'others'}` : ''),
    initials: groupInitials(null, resolved) };
}
function validateGroupName(value: unknown): void {
  if (value === undefined || value === null) return;
  const name = text(value, 'group name');
  requireValue(name.length <= 200, 'Group name must be at most 200 characters.');
}
const RESERVED = /^(friends|groups|events|messages|photo|photos|watch|pages|reel|reels|home|search|me|people|profile\.php)$/i;

// Exact Facebook profile identity only; bare text (which could be a display name) never yields a key.
function profileKey(value: string | null): string | null {
  if (value === null) return null;
  if (/^\d{5,}$/.test(value)) return `id:${value}`;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || !['facebook.com', 'www.facebook.com', 'm.facebook.com'].includes(url.hostname)) return null;
  if (url.pathname === '/profile.php') {
    const id = url.searchParams.get('id');
    return id && /^\d+$/.test(id) ? `id:${id}` : null;
  }
  const people = url.pathname.match(/^\/people\/[^/]+\/(\d+)\/?$/);
  if (people) return `id:${people[1]}`;
  const user = url.pathname.match(/^\/([a-z0-9.]+)\/?$/i);
  return user && !RESERVED.test(user[1]) ? `user:${user[1].toLowerCase()}` : null;
}
const participantKey = (platform: Platform, id: string | null) =>
  id === null ? null : platform === 'messenger' ? profileKey(id) : `raw:${id}`;

function initials(label: string): string {
  const letters = label.split(/\s+/u).map(word => word.match(/\p{L}/u)?.[0]).filter(Boolean).slice(0, 2);
  return letters.join('').toLocaleUpperCase() || '?';
}

const gmailMailbox = (address: string) =>
  /@(?:gmail|googlemail)\.com$/i.test(address) ? mailboxKey(address) ?? address : address;

function gmailMailboxConflicts(contacts?: readonly SavedContact[] | null) {
  // Do not collapse distinct provider records even when they list the same mailbox.
  const seen = new Set<string>(), conflicted = new Set<string>();
  for (const contact of contacts ?? []) {
    if (contact.idKind !== 'provider') continue;
    const keys = new Set(contact.addresses.filter(address => address.type === 'email').map(address => gmailMailbox(address.value)));
    for (const key of keys) {
      if (seen.has(key)) conflicted.add(key);
      seen.add(key);
    }
  }
  return conflicted;
}

function gmailMailboxKey(conflicted?: ReadonlySet<string>) {
  if (!conflicted?.size) return gmailMailbox;
  return (address: string) => {
    const key = gmailMailbox(address);
    return conflicted.has(key) ? address : key;
  };
}

function gmailAddressIndex(addresses: Iterable<string>, keyOf = gmailMailbox): Map<string, string> {
  const index = new Map<string, string>();
  for (const address of addresses) {
    const key = keyOf(address);
    if (!index.has(key)) index.set(key, address);
  }
  return index;
}

function gmailParticipants(owner: Iterable<string>, keyOf = gmailMailbox) {
  const owners = gmailAddressIndex(owner, keyOf);
  const isOwner = (address: string) => owners.has(keyOf(address));
  const nonOwner = (address: string | null): address is string => address !== null && !isOwner(address);
  return {
    isOwner,
    roster(row: GmailRow) {
      const visible = [...new Set([row.from, ...row.to, ...row.cc].filter(nonOwner))];
      const count = new Set([...visible, ...(row.bcc ?? []).filter(nonOwner)].map(keyOf)).size;
      return { visible, count };
    }
  };
}

function gmailCorrespondentLookup(correspondents: ReadonlySet<string>, keyOf: (address: string) => string,
  participants: ReturnType<typeof gmailParticipants>, rows: readonly GmailRow[]) {
  const addresses = new Map<string, string[]>();
  for (const address of correspondents) {
    const key = keyOf(address);
    const aliases = addresses.get(key);
    if (aliases) aliases.push(address);
    else addresses.set(key, [address]);
  }
  const byThread = new Map<string, string[] | null>();
  const threadKey = (row: GmailRow, address: string) => JSON.stringify([row.providerThreadId, keyOf(address)]);
  for (const row of rows) {
    if (!row.providerThreadId || row.direction !== 'sent' || row.timestamp === null ||
      row.from === null || !participants.isOwner(row.from)) continue;
    const byMailbox = new Map<string, string[]>();
    for (const address of participants.roster(row).visible.filter(address => correspondents.has(address)).sort()) {
      const key = threadKey(row, address);
      const people = byMailbox.get(key);
      if (people) people.push(address);
      else byMailbox.set(key, [address]);
    }
    for (const [key, people] of byMailbox) {
      const previous = byThread.get(key);
      if (previous === undefined) byThread.set(key, people);
      else if (previous && (previous.length !== people.length || previous.some((address, i) => address !== people[i])))
        byThread.set(key, null);
    }
  }
  const fallback = (row: GmailRow, address: string) => {
    const matching = row.providerThreadId && byThread.get(threadKey(row, address));
    if (matching) return matching;
    const aliases = addresses.get(keyOf(address));
    return aliases?.length === 1 ? aliases : [];
  };
  return {
    addresses,
    direct(row: GmailRow, visible: readonly string[]) {
      const exact = visible.filter(address => correspondents.has(address)).sort();
      return exact.length || !visible.length ? exact : fallback(row, visible[0]);
    },
    shared(row: GmailRow, address: string) {
      if (correspondents.has(address)) return address;
      const matches = fallback(row, address);
      return matches.length === 1 ? matches[0] : address;
    }
  };
}

const gmailThreadKey = (people: readonly string[], direct: boolean) => `gmail-thread|${JSON.stringify([people, direct])}`;

function gmailDirectLookup(owner: Iterable<string>, chats: ReadonlyMap<string, string> | undefined,
  correspondents: ReadonlySet<string>, rows: readonly GmailRow[], keyOf = gmailMailbox) {
  const participants = gmailParticipants(owner, keyOf);
  const resolve = gmailCorrespondentLookup(correspondents, keyOf, participants, rows);
  return (row: GmailRow) => {
    const { visible, count } = participants.roster(row);
    const people = count === 1 ? resolve.direct(row, visible) : [];
    return { count, chat: row.direction !== 'unknown' && row.from !== null &&
      (row.direction !== 'sent' || participants.isOwner(row.from)) && people.length ?
      chats?.get(gmailThreadKey(people, true)) : undefined };
  };
}

// Eligibility follows the mailbox, but the identity and review keys retain the raw address the owner wrote to.
function gmailPeople(gmail: GmailSource, ownerAddresses: readonly string[] = [], keyOf = gmailMailbox) {
  const accountConfirmed = gmail.accountEvidence === 'owner-confirmed' ||
    (gmail.accountEvidence === undefined && gmail.nativeProvenance === undefined && gmail.account !== null);
  const eligible = accountConfirmed && gmail.account !== null ?
    gmail.observations.filter(row => row.direction !== 'unknown' && row.timestamp !== null && row.from !== null) : [];
  const sent = eligible.filter(row => row.direction === 'sent');
  const owner = new Set([...(gmail.account === null ? [] : [gmail.account]), ...ownerAddresses,
    ...sent.map(row => row.from).filter((address): address is string => address !== null)]);
  const participants = gmailParticipants(owner, keyOf);
  const { isOwner, roster } = participants;
  const correspondents = new Set(sent.flatMap(row => [...row.to, ...row.cc]).filter(a => !isOwner(a)));
  const resolve = gmailCorrespondentLookup(correspondents, keyOf, participants, sent);
  const hidden = new Set(eligible.flatMap(row => [row.from, ...row.to, ...row.cc])
    .filter((address): address is string => address !== null && !isOwner(address) && !resolve.addresses.has(keyOf(address)))
    .map(keyOf));
  const threads = new Map<string, { key: string; people: string[]; direct: boolean; latest: string; dates: Set<string> }>();
  for (const row of eligible) {
    if (row.timestamp === null || row.from === null) continue;
    const { visible, count } = roster(row);
    const direct = count === 1;
    const others = direct ? resolve.direct(row, visible) : [...new Set(visible.map(address => resolve.shared(row, address)))].sort();
    const people = direct ? others : others.filter(a => correspondents.has(a));
    if (!people.length) continue;
    // Mailbox equivalence determines directness, not whether different saved address rosters can be merged.
    const key = gmailThreadKey(others, direct), found = threads.get(key);
    if (found) {
      found.dates.add(row.timestamp);
      if (row.timestamp > found.latest) found.latest = row.timestamp;
    } else threads.set(key, { key, people, direct, latest: row.timestamp, dates: new Set([row.timestamp]) });
  }
  return { owner, correspondents, hiddenAddresses: hidden.size, threads: [...threads.values()] };
}

export { memberRef, memberGroupKey, isGroupMeUserId, observedAddress, exactAddressOwners, reviewContactAllowed, automatedAddress, groupChatLabel,
  reviewAccountKey,
  messagesPersonName, messagesRosterKey, hasOwnerPhone, messagesOwnerPhones, messagesOwner,
  groupInitials, smsGroupPresentation, validateGroupName, profileKey, participantKey, initials, gmailPeople, gmailDirectLookup,
  gmailParticipants, gmailMailboxKey, gmailMailboxConflicts };
