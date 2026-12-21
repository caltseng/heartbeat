import { requireValue } from '../core/lib.ts';
import { isMergedRow, MERGED_INTO_COLUMN } from '../model/sheet-tables.ts';
import type { SavedCell } from './helper-saves.ts';

// Adding an email or phone number from the shared side panel. The Sheet keeps each list as JSON text of {label, value};
// the add is planned against a fresh read, checked against what the panel showed, written as exact cells and read back.
export const CONTACT_METHOD_COLUMNS = { email: 'Email addresses', phone: 'Phone numbers' } as const;
const MAX_VALUE = 254, MAX_METHODS = 50;

export interface ContactMethods { emails: string[]; phones: string[] }
export interface ContactMethodAdd { contactId: string; email: string | null; phone: string | null; before: ContactMethods }

const controls = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/;
const fail = (message: string) => { requireValue(false, message, 'invalid_contact'); };
const values = (value: unknown, label: string) => {
  requireValue(Array.isArray(value) && value.length <= MAX_METHODS && value.every(item => typeof item === 'string' &&
    item.length <= MAX_VALUE), `${label} must be a short list of text values.`, 'invalid_contact');
  return [...value as string[]];
};
const EMAIL = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]+$/;

export function contactMethodAdd(value: unknown): ContactMethodAdd {
  requireValue(!!value && typeof value === 'object' && !Array.isArray(value), 'Expected contact info to add.', 'invalid_contact');
  const v = value as Record<string, unknown>;
  requireValue(Object.keys(v).every(key => ['kind', 'contactId', 'email', 'phone', 'before'].includes(key)) &&
    v.kind === 'contact-method-add', 'Expected contact info to add.', 'invalid_contact');
  requireValue(typeof v.contactId === 'string' && v.contactId.length > 0 && v.contactId.length <= 200 &&
    v.contactId === v.contactId.trim() && !controls.test(v.contactId), 'Invalid Contact ID.', 'invalid_contact');
  const field = (raw: unknown, label: string) => {
    if (raw === undefined || raw === null) return null;
    requireValue(typeof raw === 'string' && raw.length <= MAX_VALUE && !controls.test(raw),
      `${label} must be plain text of at most ${MAX_VALUE} characters.`, 'invalid_contact');
    return (raw as string).trim() || null;
  };
  const email = field(v.email, 'Email'), phone = field(v.phone, 'Phone');
  if (!email && !phone) fail('Enter an email or a phone number.');
  if (email && !EMAIL.test(email)) fail('Enter an email like name@example.com.');
  if (phone && (!/^\+?[\d\s().\-/]+$/.test(phone) || (phone.match(/\d/g) ?? []).length < 3 ||
    (phone.match(/\d/g) ?? []).length > 20)) fail('Enter a phone number using digits, spaces and + ( ) - only.');
  const b = v.before as Record<string, unknown> | null;
  requireValue(!!b && typeof b === 'object' && !Array.isArray(b) && Object.keys(b).every(key => ['emails', 'phones'].includes(key)),
    'Contact info to add must say what the panel showed.', 'invalid_contact');
  return { contactId: v.contactId as string, email, phone,
    before: { emails: values(b.emails ?? [], 'Shown emails'), phones: values(b.phones ?? [], 'Shown phone numbers') } };
}

type Method = { label: string; value: string };
// The Sheet's method list, or null when the cell is not a readable list; such a cell is never overwritten.
export function readMethods(cell: unknown): Method[] | null {
  if (cell === '' || cell === null || cell === undefined) return [];
  if (typeof cell !== 'string') return null;
  let parsed: unknown;
  try { parsed = JSON.parse(cell); } catch { return null; }
  if (!Array.isArray(parsed) || !parsed.every(item => item !== null && typeof item === 'object' && !Array.isArray(item) &&
    typeof item.label === 'string' && typeof item.value === 'string')) return null;
  return parsed as Method[];
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((value, i) => value === b[i]);
const shown = (methods: Method[]) => methods.map(method => method.value);

// One contact's saved emails and phone numbers as the panel lists them; null when the person or a list is not in the Sheet.
export function currentMethods(contacts: unknown[][], contactId: string): ContactMethods | null {
  const header = contacts[0] ?? [], id = header.indexOf('Contact ID');
  const row = id < 0 ? undefined : contacts.findIndex((cells, index) => index > 0 && cells[id] === contactId);
  if (row === undefined || row < 1 || isMergedRow(contacts[row], header.indexOf(MERGED_INTO_COLUMN))) return null;
  const emails = readMethods(contacts[row][header.indexOf(CONTACT_METHOD_COLUMNS.email)]);
  const phones = readMethods(contacts[row][header.indexOf(CONTACT_METHOD_COLUMNS.phone)]);
  return emails && phones ? { emails: shown(emails), phones: shown(phones) } : null;
}

export type ContactMethodPlan =
  | { kind: 'conflict'; message: string; current: ContactMethods | null }
  | { kind: 'unchanged'; current: ContactMethods }
  | { kind: 'write'; cells: SavedCell[]; desired: ContactMethods; name: string };

export function planContactMethodAdd(add: ContactMethodAdd, contacts: unknown[][], contactRows: number): ContactMethodPlan {
  const header = contacts[0] ?? [], idColumn = header.indexOf('Contact ID');
  const columns = { email: header.indexOf(CONTACT_METHOD_COLUMNS.email), phone: header.indexOf(CONTACT_METHOD_COLUMNS.phone) };
  requireValue(idColumn >= 0 && columns.email >= 0 && columns.phone >= 0,
    'The Sheet tab needs Contact ID, Email addresses and Phone numbers columns.', 'invalid_contact');
  const row = contacts.findIndex((cells, index) => index > 0 && cells[idColumn] === add.contactId);
  if (row < 1) return { kind: 'conflict', message: 'This person is no longer in the Sheet.', current: null };
  if (isMergedRow(contacts[row], header.indexOf(MERGED_INTO_COLUMN))) return { kind: 'conflict',
    message: 'This row was merged. Refresh and reopen the surviving contact before adding contact info.', current: null };
  requireValue(row < contactRows, 'The Sheet range is too small for this person.', 'invalid_contact');
  const lists = { email: readMethods(contacts[row][columns.email]), phone: readMethods(contacts[row][columns.phone]) };
  if (!lists.email || !lists.phone) return { kind: 'conflict', current: null,
    message: 'This person\u2019s contact info in the Sheet is not in the expected format. Edit it in the Sheet.' };
  const current = { emails: shown(lists.email), phones: shown(lists.phone) };
  if (!sameList(current.emails, add.before.emails) || !sameList(current.phones, add.before.phones))
    return { kind: 'conflict', message: 'The Sheet changed since this panel loaded. Reload before adding.', current };
  const cells: SavedCell[] = [], key = { column: idColumn, header: 'Contact ID', value: add.contactId };
  const desired = { emails: [...current.emails], phones: [...current.phones] };
  for (const [kind, value] of [['email', add.email], ['phone', add.phone]] as const) {
    if (!value) continue;
    const list = lists[kind], target = kind === 'email' ? desired.emails : desired.phones;
    const same = (other: string) => kind === 'email' ? other.toLowerCase() === value.toLowerCase() :
      other.replace(/\D/g, '') === value.replace(/\D/g, '');
    if (target.some(same)) continue;
    requireValue(list.length < MAX_METHODS, 'This person already has the most contact methods the Sheet can hold.', 'invalid_contact');
    target.push(value);
    const column = columns[kind];
    cells.push({ tab: 'selected', row, column, header: CONTACT_METHOD_COLUMNS[kind], prior: contacts[row][column] ?? '',
      written: JSON.stringify([...list, { label: '', value }]), key });
  }
  if (!cells.length) return { kind: 'unchanged', current };
  const nameColumn = header.indexOf('Name'), name = nameColumn < 0 ? '' : contacts[row][nameColumn];
  return { kind: 'write', cells, desired, name: typeof name === 'string' && name.trim() ? name.trim() : 'A contact' };
}
