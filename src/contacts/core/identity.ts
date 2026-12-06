import type { SavedContact } from '../preview/connection-types.ts';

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
const comparableName = (name: string | null | undefined) =>
  typeof name !== 'string' ? null : name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US') || null;
const displayNaming = (name: string | null | undefined): 'named' | 'raw-address' | 'unknown' =>
  !name ? 'unknown' : emailKey(name) || normalized('phone', name) ? 'raw-address' : 'named';

export { normalized, emailKey, mailboxKey, comparableName, displayNaming, contactLookup, exactContact };
