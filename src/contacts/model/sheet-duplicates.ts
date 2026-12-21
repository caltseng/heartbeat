import { hashJSON } from '../core/lib.ts';
import { capturedPhoneKey, comparableName, displayNaming, fullNameKey, mailboxKey, nameParts } from '../core/identity.ts';
import { firstNamePrefix, nicknameOf } from '../core/name-variants.ts';
import type { PreviewContact } from './contact-data.ts';

type Rules = { ownerName?: string; ownerAddresses?: string[]; separateNames?: string[];
  hiddenNames?: string[]; sameAs?: { name: string; as: string }[] };
export type DuplicateReason = 'confirmed' | 'email' | 'phone' | 'name' | 'nickname';
export type DuplicatePair = { ids: [string, string]; names: [string | null, string | null]; reason: DuplicateReason; key: string };

export function sheetDuplicatePairs(contacts: PreviewContact[], rules?: Rules): DuplicatePair[] {
  const ownerMail = new Set(rules?.ownerAddresses?.map(mailboxKey).filter(Boolean));
  const nameKey = (name: string | null | undefined) => fullNameKey(name) ?? comparableName(name);
  const apart = new Set([...(rules?.separateNames ?? []), ...(rules?.hiddenNames ?? [])].map(nameKey));
  const ownerName = nameKey(rules?.ownerName);
  const groups = new Map<string, PreviewContact[]>();
  const byName = new Map<string, PreviewContact[]>();
  const add = (index: Map<string, PreviewContact[]>, key: string, contact: PreviewContact) => {
    const group = index.get(key) ?? [];
    if (!group.length) index.set(key, group);
    group.push(contact);
  };
  for (const contact of contacts) {
    const name = nameKey(contact.displayName);
    if (!contact.sheet || name && (name === ownerName || apart.has(name)) ||
      contact.addresses.some(({ type, value }) => type === 'email' && ownerMail.has(mailboxKey(value)))) continue;
    if (name && (contact.business || displayNaming(contact.displayName) === 'named')) {
      add(byName, name, contact);
      add(groups, `name:${name}`, contact);
      const parts = nameParts(name);
      if (parts && !contact.business) add(groups, `nickname:${parts[2]}`, contact);
    }
    const addresses = new Set(contact.addresses.flatMap(({ type, value }) => {
      const key = type === 'email' ? mailboxKey(value) : type === 'phone' ? capturedPhoneKey(value) : null;
      return key ? [`${type}:${key}`] : [];
    }));
    for (const address of addresses) add(groups, address, contact);
  }
  const order: DuplicateReason[] = ['confirmed', 'email', 'phone', 'name', 'nickname'];
  const pairs = new Map<string, DuplicatePair>();
  const record = (a: PreviewContact, b: PreviewContact, reason: DuplicateReason) => {
    if (a.id === b.id) return;
    const [first, second] = a.id < b.id ? [a, b] : [b, a];
    const ids: [string, string] = [first.id, second.id], key = JSON.stringify(ids), previous = pairs.get(key);
    if ((!previous && pairs.size < 250) || previous && order.indexOf(reason) < order.indexOf(previous.reason))
      pairs.set(key, { ids, names: [first.displayName, second.displayName], reason, key: hashJSON([first.sourceKey, second.sourceKey]) });
  };
  for (const rule of rules?.sameAs ?? []) {
    const a = byName.get(nameKey(rule.name)), b = byName.get(nameKey(rule.as));
    if (a?.length === 1 && b?.length === 1) record(a[0], b[0], 'confirmed');
  }
  for (const reason of order.slice(1)) {
    for (const [key, group] of groups) {
      if (!key.startsWith(`${reason}:`)) continue;
      for (let i = 0; i < group.length && pairs.size < 250; i++) for (let j = i + 1; j < group.length && pairs.size < 250; j++) {
        if (reason === 'nickname') {
          const a = nameParts(nameKey(group[i].displayName))[1], b = nameParts(nameKey(group[j].displayName))[1];
          if (!nicknameOf(a, b) && !firstNamePrefix(a, b)) continue;
        }
        record(group[i], group[j], reason);
      }
    }
  }
  return [...pairs.values()];
}
