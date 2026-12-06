import { text, requireValue } from './lib.ts';
import { normalized } from './identity-review.ts';
import type { GmailSource } from './gmail-metadata.ts';
import type { GroupThreadMetadata, PersonMember, Platform, SavedContact } from './connection-types.ts';

// Exact identity keys and display naming shared by the connection graph, link files and identity review.
const memberRef = (member: PersonMember) => member.source === 'gmail' ? `gmail|${member.address}` :
  member.source === 'google-contacts' ? member.sourceKey : `${member.source}|${member.reportedChatId}|${member.participantIndex}`;
const emailKey = (value: string) => normalized('email', value)?.toLowerCase() ?? null;
// Gmail itself ignores dots and +tags in gmail.com addresses, so those spellings are one mailbox; other domains match exactly.
const mailboxKey = (value: string) => {
  const key = emailKey(value);
  if (key === null) return null;
  const [local, domain] = key.split('@');
  return domain === 'gmail.com' || domain === 'googlemail.com' ? `${local.split('+')[0].replace(/\./g, '')}@gmail.com` : key;
};
function contactLookup<T extends SavedContact>(contacts: readonly T[]) {
  const addressKey = (type: string, value: string) => {
    const key = type === 'email' ? emailKey(value) : type === 'phone' ? normalized(type, value) : null;
    return key === null ? null : `${type}|${key}`;
  };
  const index = new Map<string, T | null>();
  for (const contact of contacts) {
    const keys = new Set(contact.addresses.map(address => addressKey(address.type, address.value)).filter(Boolean));
    for (const key of keys) index.set(key, index.has(key) ? null : contact);
  }
  return (type: 'email' | 'phone', value: string): T | null => index.get(addressKey(type, value)) ?? null;
}
function exactContact<T extends SavedContact>(contacts: readonly T[], type: 'email' | 'phone', value: string): T | null {
  return contactLookup(contacts)(type, value);
}
// Guesses only: role mailboxes (orders@, noreply@ …) and bulk-mail sending subdomains usually belong to organizations.
const ROLE_MAILBOX = /^(no-?reply|do-?not-?reply|donotreply|info|support|help|hello|team|sales|billing|orders?|receipts?|notifications?|news|newsletters?|marketing|admin|contact|service|customer-?service|accounts?|updates|mail|mailer|jobs|careers|office|events|reservations?|bookings?|feedback|press|shop|store|front-?desk|reception|appointments?|scheduling|general|registrar|webmaster|postmaster|alerts?|membership|donations?|giving|invoices?|payments?|bounces?)([._+-].*)?$/;
// The prefix must be a subdomain of an organization's domain (mail.shop.example), not a consumer provider (mail.com) or a school.
const BULK_DOMAIN = /^(e|em|email|mail|mailer|news|reply|notifications?|mg|mkt|marketing|info|bounce)\d*\.[^.]+\.[^.]+/;
const SCHOOL_DOMAIN = /\.(edu|edu\.[a-z]{2}|ac\.[a-z]{2})$/;
const automatedAddress = (address: string) => {
  const [local, domain = ''] = address.toLowerCase().split('@');
  return ROLE_MAILBOX.test(local) || (BULK_DOMAIN.test(domain) && !SCHOOL_DOMAIN.test(domain)) || /noreply|newsletter|mailer-daemon/.test(local);
};
const comparableName = (name: string | null | undefined) =>
  typeof name !== 'string' ? null : name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US') || null;
const displayNaming = (name: string | null | undefined): 'named' | 'raw-address' | 'unknown' =>
  !name ? 'unknown' : emailKey(name) || normalized('phone', name) ? 'raw-address' : 'named';
function groupChatLabel(groupName: string | null | undefined, members: readonly (string | null)[]): string {
  if (groupName?.trim()) return groupName.trim();
  const names = members.map(name => name?.trim() || 'Member name unknown');
  return names.slice(0, 2).join(', ') + (names.length > 2 ? ` and ${names.length - 2} others` : '') || 'Members unknown';
}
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
  linked: readonly string[] = [], slots: number | null = null) {
  const byName = new Map<string, string | null>();
  for (const contact of contacts) {
    const name = comparableName(contact.displayName);
    if (name) byName.set(name, byName.has(name) ? null : contact.displayName.trim());
  }
  const members = (group.memberNames ?? []).map(name => {
    const phone = normalized('phone', name), email = emailKey(name);
    if (phone || email) return contactFor(phone ? 'phone' : 'email', phone ?? email)?.displayName?.trim() || null;
    return byName.get(comparableName(name)) ?? null;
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
  const letters = label.split(/\s+/).filter(Boolean).slice(0, 2).map(word => Array.from(word)[0] ?? '');
  return letters.join('').toLocaleUpperCase() || '?';
}

// Every sent row's sender is one of the owner's addresses, as are any the owner listed. Only addresses the owner wrote to
// count as correspondents; received-only senders (often automated) stay hidden until the owner writes to them.
// A message is one-to-one only when exactly one non-owner address, hidden ones included, is on it.
function gmailPeople(gmail: GmailSource, ownerAddresses: readonly string[] = []) {
  const sent = gmail.observations.filter(row => row.direction === 'sent');
  const owner = new Set([gmail.account, ...ownerAddresses, ...sent.map(row => row.from)]);
  const correspondents = new Set(sent.flatMap(row => [...row.to, ...row.cc]).filter(a => !owner.has(a)));
  const hidden = new Set(gmail.observations.flatMap(row => [row.from, ...row.to, ...row.cc])
    .filter(a => !owner.has(a) && !correspondents.has(a)));
  const threads = new Map<string, { people: string[]; direct: boolean; latest: string }>();
  for (const row of gmail.observations) {
    const others = [...new Set([row.from, ...row.to, ...row.cc])].filter(a => !owner.has(a)).sort();
    const people = others.filter(a => correspondents.has(a));
    if (!people.length) continue;
    const key = JSON.stringify(others), found = threads.get(key);
    if (!found || row.timestamp > found.latest) threads.set(key, { people, direct: others.length === 1, latest: row.timestamp });
  }
  return { owner, correspondents, hiddenAddresses: hidden.size, threads: [...threads.values()] };
}

export { memberRef, emailKey, mailboxKey, contactLookup, exactContact, automatedAddress, comparableName, displayNaming, groupChatLabel,
  groupInitials, smsGroupPresentation, validateGroupName, profileKey, participantKey, initials, gmailPeople };
