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
const displayNaming = (name: string | null | undefined): 'named' | 'raw-address' | 'unknown' =>
  !name ? 'unknown' : emailKey(name) || normalized('phone', name) ? 'raw-address' : 'named';

function capturedPhoneKey(phone: string) {
  return normalized('phone', phone) ?? (/^\(\d{3}\)\s*\d{3}-\d{4}$/.test(phone) ? `+1${phone.replace(/\D/g, '')}` : null);
}

// Incremental captures can match a North American display number to a corroborating Sheet +1 address.
function phoneResolver<T extends SavedContact>(contacts: readonly T[], contactFor: ReturnType<typeof contactLookup<T>>,
  incremental = false) {
  const national = new Map<string, T | null>();
  for (const contact of contacts) {
    const digits = new Set(contact.addresses.filter(address => address.type === 'phone' && !address.value.trim().startsWith('+') &&
      normalized('phone', address.value) === null).map(address => address.value.replace(/\D/g, '')).filter(Boolean));
    for (const key of digits) national.set(key, national.has(key) ? null : contact);
  }
  // The saved contact one captured number uniquely identifies, or null when it identifies none or several.
  const each = (phone: string): T | null => {
    const key = normalized('phone', phone);
    if (key !== null) return contactFor('phone', key);
    const digits = phone.trim().startsWith('+') ? '' : phone.replace(/\D/g, '');
    const literal = digits ? national.get(digits) ?? null : null;
    const international = incremental ? capturedPhoneKey(phone) : null;
    const saved = international === null ? null : contactFor('phone', international);
    if (!saved?.sheet) return literal;
    return !national.has(digits) || literal === saved ? saved : null;
  };
  return Object.assign((phones: readonly string[]): T | null => {
    const matches = phones.map(each);
    const contact = matches[0];
    return contact && matches.every(match => match === contact) && contact.displayName?.trim() ? contact : null;
  }, { each });
}

export type { SavedContact };
export { phoneResolver, capturedPhoneKey, normalized, emailKey, mailboxKey, comparableName, nameParts, displayNaming, contactLookup, exactContact };
