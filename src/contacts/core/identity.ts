interface SavedContact { displayName: string | null; addresses: { type: string; value: string }[]; business?: 'label' | 'company';
  sourceKey?: string; idKind?: 'local' | 'provider'; sheet?: { householdId: string | null } }

// Exact, conservative address and name keys shared by importers, review and the connection graph. Nothing here merges people.
function normalized(type: string, value: string): string | null {
  if (type === 'email') {
    const email = value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return null;
    const [local, domain] = email.split('@');
    return `${local}@${domain.toLowerCase()}`;
  }
  const phone = value.replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{6,14}$/.test(phone) ? phone : null;
}
const emailKey = (value: string) => normalized('email', value)?.toLowerCase() ?? null;
// Gmail itself ignores dots and +tags in gmail.com addresses, so those spellings are one mailbox; other domains match exactly.
const mailboxKey = (value: string) => {
  const key = emailKey(value);
  if (key === null) return null;
  const [local, domain] = key.split('@');
  if (domain !== 'gmail.com' && domain !== 'googlemail.com') return key;
  const mailbox = local.split('+')[0].replace(/\./g, '');
  return mailbox ? `${mailbox}@gmail.com` : key;
};
function contactLookup<T extends SavedContact>(contacts: readonly T[], keyOfEmail = emailKey) {
  const addressKey = (type: string, value: string) => {
    const key = type === 'email' ? keyOfEmail(value) : type === 'phone' ? normalized(type, value) : null;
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
const comparableName = (name: string | null | undefined) =>
  typeof name !== 'string' ? null : name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US') || null;
const nameParts = (name: string | null) => name?.match(/^(\p{L}[\p{L}\p{M}.'’-]*) (\p{L}[\p{L}\p{M}.'’-]*(?: \p{L}[\p{L}\p{M}.'’-]*)*)$/u);
const shortForms = new Map([
  ['bill', ['william']], ['bob', ['robert']], ['dick', ['richard']], ['jack', ['john']],
  ['jim', ['james']], ['johnny', ['john', 'jonathan']], ['jon', ['jonathan', 'john']], ['jonny', ['jonathan', 'john']],
  ['liz', ['elizabeth']], ['maggie', ['margaret']], ['peggy', ['margaret']],
  ['sam', ['samantha', 'samuel']], ['sammi', ['samantha', 'samuel']], ['sammy', ['samantha', 'samuel']],
  ['ted', ['theodore', 'edward']], ['tom', ['thomas']], ['will', ['william']]
]);
export const nicknameMatch = (short: string, full: string) => short !== full &&
  (shortForms.get(short)?.includes(full) || (full.startsWith(short) && (short.match(/\p{L}/gu)?.length ?? 0) >= 3));
// A preview full-name key, not an address key, a nickname match or a canonical ID.
function fullNameKey(value: string | null | undefined): string | null {
  if (!value) return null;
  let name = value.normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1');
  while (/\([^()]*\)/.test(name)) name = name.replace(/\([^()]*\)/g, ' ');
  if (/[@&/;<>\p{N}()]/u.test(name)) return null;
  name = name.replace(/['\u2019]/gu, '').replace(/\p{P}/gu, ' ');
  const key = comparableName(name);
  return nameParts(key) ? key : null;
}
const displayNaming = (name: string | null | undefined): 'named' | 'raw-address' | 'unknown' =>
  !name ? 'unknown' : emailKey(name) || normalized('phone', name) ? 'raw-address' : 'named';

// E.164 key for one phone number in any display or Sheet format: formatting, invisible marks and a `tel:` prefix are
// stripped, an explicit `+` country code is kept, and a bare 10-digit (or 1-prefixed 11-digit) number is taken as US +1.
function capturedPhoneKey(phone: string) {
  const value = phone.normalize('NFKC').replace(/\p{Cf}/gu, '').trim().replace(/^tel:/i, '')
    .replace(/[\s().\-\u2010-\u2015\u2212/]/g, '');
  if (/^\+[1-9]\d{6,14}$/.test(value)) return value;
  if (/^[2-9]\d{9}$/.test(value)) return `+1${value}`;
  return /^1[2-9]\d{9}$/.test(value) ? `+${value}` : null;
}

// Both sides of a phone match use `capturedPhoneKey`, so every Sheet format meets every capture format.
function phoneResolver<T extends SavedContact>(contacts: readonly T[]) {
  const index = new Map<string, T | null>();
  for (const contact of contacts) {
    const keys = new Set(contact.addresses.filter(address => address.type === 'phone')
      .map(address => capturedPhoneKey(address.value)).filter((key): key is string => key !== null));
    for (const key of keys) index.set(key, index.has(key) ? null : contact);
  }
  // The saved contact one captured number uniquely identifies, or null when it identifies none or several.
  const each = (phone: string): T | null => {
    const key = capturedPhoneKey(phone);
    return key === null ? null : index.get(key) ?? null;
  };
  return Object.assign((phones: readonly string[]): T | null => {
    const matches = phones.map(each);
    const contact = matches[0];
    return contact && matches.every(match => match === contact) && contact.displayName?.trim() ? contact : null;
  }, { each });
}

export type { SavedContact };
export { phoneResolver, capturedPhoneKey, normalized, emailKey, mailboxKey, comparableName, nameParts, fullNameKey,
  displayNaming, contactLookup, exactContact };
