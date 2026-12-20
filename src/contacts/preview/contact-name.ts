import { displayNaming } from '../core/identity.ts';
import type { PreviewContact } from '../model/contact-data.ts';

// A saved contact's human name, else the Google name (Contacts, latest Gmail header) for one of its email addresses.
// Without either, the address is shown with a No name yet marker instead of passing it off as a name.
function contactName(contact: Pick<PreviewContact, 'displayName' | 'addresses'>, addressNames?: ReadonlyMap<string, string>) {
  const emails = contact.addresses.filter(address => address.type === 'email').map(address => address.value.trim().toLowerCase());
  const saved = contact.displayName ?? null;
  // A saved name that is an address, or exactly an address's local part (as exports fill it in), is not a name.
  const placeholder = saved !== null && (saved.includes('@') || displayNaming(saved) !== 'named' ||
    emails.some(address => saved.trim() === address.split('@')[0]));
  if (saved && !placeholder) return { name: saved, nameMissing: false };
  for (const address of emails) {
    const google = addressNames?.get(address);
    if (google) return { name: google, nameMissing: false };
  }
  return { name: saved ?? emails[0] ?? null, nameMissing: emails.length > 0 };
}

export { contactName };
