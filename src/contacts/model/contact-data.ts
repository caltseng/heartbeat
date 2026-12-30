import type { Address } from '../core/types.ts';
import { hash, instant, requireValue, decodeUTF8 } from '../core/lib.ts';
import { normalized } from '../core/identity.ts';

type InheritedMailboxes = { copied: string[]; possible: string[] };

interface PreviewContact {
  personId: string;
  sourceKey: string;
  id: string;
  idKind: 'local' | 'provider';
  displayName: string | null;
  addresses: Address[];
  // Set when the owner filed the contact under a "Business" label, or saved it with a company and no person's name.
  business?: 'label' | 'company';
  sheet?: { fields: Record<string, unknown>; householdReview: string | null; householdId: string | null;
    householdIds?: string[];
    inheritedPhoneKeys?: string[] | null;
    inheritedMailboxes?: InheritedMailboxes;
    householdStatus: 'blank' | 'unrecognized' | 'explicit'; friendshipTags: string[]; christianStatus?: boolean;
    christianStatusNative?: boolean; christianStatusBlank?: boolean };
}
interface ContactSnapshot {
  schemaVersion: 1;
  dataClass: 'private' | 'synthetic';
  source: 'google-contacts' | 'google-sheets';
  connector: 'google-contacts-csv-snapshot-v1' | 'google-people-connections-snapshot-v1' | 'google-sheets-contacts-snapshot-v1';
  inputDigest: string;
  namespace: string;
  importedAt: string;
  exportedAt?: string | null;
  contacts: PreviewContact[];
  ignoredRows: number;
  sheet?: { spreadsheetId: string; selectedTab: string; selectedGridId?: number; retrievedAt: string | null; asOf: string | null;
    households: Record<string, { label: string; people: string[] }>; identityFingerprint: string; friendshipTagsColumn: boolean;
    christianStatusColumn?: boolean;
    aliases?: { id: string; sourceKey: string; personId: string; displayName: string | null; addresses: Address[]; targetId: string;
      inheritedPhoneKeys?: string[] | null; sharedPhoneKeys?: string[]; inheritedMailboxes?: InheritedMailboxes }[] };
}

function withoutChristianStatus(contacts: PreviewContact[]): PreviewContact[] {
  return contacts.map(contact => {
    if (!contact.sheet) return contact;
    const { christianStatus, christianStatusNative, christianStatusBlank, ...sheet } = contact.sheet;
    return { ...contact, sheet };
  });
}

const allowedColumn = (name: string) => /^(Name|Given Name|Additional Name|Family Name|First Name|Middle Name|Last Name|E-mail \d+ - Value|Email \d+ - Value|Phone \d+ - Value|Labels|Group Membership|Organization Name|Organization 1 - Name)$/.test(name);
// Label and company text is read only to decide whether a contact is a business; neither is kept.
const BUSINESS_LABEL = /^(\*\s*)?business(es)?$/i;
export const hasBusinessLabel = (value: unknown): boolean =>
  typeof value === 'string' && value.split(/\s+:::\s+/).some(label => BUSINESS_LABEL.test(label.trim()));

function projectGoogleCSV(bytes: Buffer, dataClass: ContactSnapshot['dataClass'],
  importedAt = new Date().toISOString(), exportedAt: string | null = null,
  options: { preserveRows?: boolean } = {}): ContactSnapshot {
  const exportTime = exportedAt === null ? null : instant(exportedAt, 'contacts export time');
  requireValue(bytes.length <= 10 * 1024 * 1024, 'Contact CSV exceeds the bounded 10 MB import limit.');
  const inputDigest = hash(bytes), namespace = `csv-export:${inputDigest}`;
  const content = decodeUTF8(bytes, 'Contact CSV');
  let headers: string[] = [], selected = new Map<string, string>(), cell = '', column = 0, row = 1;
  let quoted = false, closedQuote = false, started = false, ignoreLF = false, rowStarted = false, ignoredRows = 0;
  const contacts: PreviewContact[] = [];
  const retain = () => row === 1 || allowedColumn(headers[column] ?? '');
  const pushCell = () => {
    if (row === 1) headers.push(cell.trim());
    else if (retain()) selected.set(headers[column], cell.trim());
    column++; cell = ''; closedQuote = false; started = false;
  };
  const pushRow = () => {
    pushCell();
    requireValue(row <= 5001, 'Contact CSV exceeds the bounded 5,000-row import limit.');
    if (row === 1) {
      requireValue(new Set(headers).size === headers.length && headers.some(allowedColumn),
        'CSV needs distinct supported Google Contacts headers.');
    } else if (rowStarted) {
      requireValue(column === headers.length, 'Contact CSV has an inconsistent row width.');
      const personName = selected.get('Name') || [
        selected.get('Given Name') || selected.get('First Name'),
        selected.get('Additional Name') || selected.get('Middle Name'),
        selected.get('Family Name') || selected.get('Last Name')
      ].filter(Boolean).join(' ') || null;
      const company = selected.get('Organization Name') || selected.get('Organization 1 - Name') || null;
      const labelled = hasBusinessLabel(selected.get('Labels')) || hasBusinessLabel(selected.get('Group Membership'));
      const business = labelled ? 'label' : !personName && company ? 'company' : null;
      const displayName = personName ?? (business ? company : null);
      const addresses: Address[] = [];
      for (const [header, value] of selected) {
        if (!value || !/^(E-mail|Email|Phone) \d+ - Value$/.test(header)) continue;
        for (const address of value.split(/\s+:::\s+/)) {
          if (address.trim()) addresses.push({ type: header.startsWith('Phone') ? 'phone' : 'email', value: address.trim() });
        }
      }
      if (displayName || addresses.length || options.preserveRows) {
        const id = `csv-row:${row}`, sourceKey = JSON.stringify(['google-contacts', namespace, 'identity', id]);
        contacts.push({ id, idKind: 'local', sourceKey, personId: `person-${hash(sourceKey)}`, displayName,
          addresses: [...new Map(addresses.map(a => [JSON.stringify(a), a])).values()], ...(business ? { business } : {}) });
      } else ignoredRows++;
    }
    row++; column = 0; selected = new Map(); rowStarted = false;
  };
  for (let index = 0; index < content.length; index++) {
    const char = content[index];
    if (ignoreLF) { ignoreLF = false; if (char === '\n') continue; }
    if (quoted) {
      if (char === '"') {
        if (content[index + 1] === '"') { if (retain()) cell += '"'; index++; }
        else { quoted = false; closedQuote = true; }
      } else if (retain()) cell += char;
      continue;
    }
    if (char === ',') { pushCell(); rowStarted = true; continue; }
    if (char === '\r' || char === '\n') { pushRow(); ignoreLF = char === '\r'; continue; }
    requireValue(!closedQuote, 'Unexpected characters after a quoted CSV field.');
    if (char === '"') {
      requireValue(!started, 'Unexpected quote in contact CSV.');
      quoted = true;
    } else if (retain()) cell += char;
    started = true; rowStarted = true;
  }
  requireValue(!quoted, 'Unterminated quoted field in contact CSV.');
  if (rowStarted || column > 0 || closedQuote || cell.length) pushRow();
  requireValue(headers.length > 0, 'Contact CSV is empty.');
  return { schemaVersion: 1, dataClass, source: 'google-contacts', connector: 'google-contacts-csv-snapshot-v1',
    inputDigest, namespace, importedAt: instant(importedAt, 'importedAt'), exportedAt: exportTime, contacts, ignoredRows };
}

function contactSuggestions(snapshot: ContactSnapshot): { evidence: string; people: string[] }[] {
  const matches = new Map<string, Set<string>>();
  for (const contact of snapshot.contacts) {
    for (const address of contact.addresses) {
      const value = normalized(address.type, address.value);
      if (!value) continue;
      const key = `${address.type}:${value}`;
      if (!matches.has(key)) matches.set(key, new Set());
      matches.get(key).add(contact.personId);
    }
  }
  return [...matches].filter(([, people]) => people.size > 1)
    .map(([evidence, people]) => ({ evidence, people: [...people].sort() }));
}

export { projectGoogleCSV, contactSuggestions, withoutChristianStatus };
export type { ContactSnapshot, PreviewContact };
