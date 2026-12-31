import { errorCode, requireValue } from '../core/lib.ts';
import { isMergedRow, MERGED_INTO_COLUMN } from '../model/sheet-tables.ts';
import { detailColumns, isSheetMethod, readSheetDetail, readableSheet, writeSheetDetail } from '../model/sheet-readable.ts';
import type { SavedCell } from './helper-saves.ts';

// Adds are planned against fresh values and checked against what the panel showed.
export const CONTACT_METHOD_COLUMNS = { email: 'Email addresses', phone: 'Phone numbers' } as const;
const MAX_VALUE = 254, MAX_METHODS = 50;

export interface ContactMethods { emails: string[]; phones: string[] }
interface ContactMethodAdd { contactId: string; email: string | null; phone: string | null; before: ContactMethods }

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
  requireValue(Object.keys(v).every(key => ['kind', 'contactId', 'spreadsheetId', 'selectedTab', 'selectedGridId', 'email', 'phone', 'before'].includes(key)) &&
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

export function readMethods(header: unknown[], row: unknown[], kind: keyof typeof CONTACT_METHOD_COLUMNS) {
  const field = CONTACT_METHOD_COLUMNS[kind], readable = readableSheet(header);
  const [visible, retained] = detailColumns(field, readable);
  try {
    const list = readSheetDetail(field, row[header.indexOf(visible)], retained ? row[header.indexOf(retained)] : undefined, readable);
    return list.every(isSheetMethod) ? list : null;
  } catch (error) {
    if (errorCode(error) === 'invalid_sheet') return null;
    throw error;
  }
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((value, i) => value === b[i]);
const shown = (methods: NonNullable<ReturnType<typeof readMethods>>) => methods.map(method => method.value);
const sameMethod = (kind: keyof typeof CONTACT_METHOD_COLUMNS, a: string, b: string) =>
  kind === 'email' ? a.toLowerCase() === b.toLowerCase() : a.replace(/\D/g, '') === b.replace(/\D/g, '');

export function contactMethodReadbackMessage({ email, phone }: ContactMethodAdd, current: ContactMethods) {
  const present = (!email || current.emails.some(value => sameMethod('email', value, email))) &&
    (!phone || current.phones.some(value => sameMethod('phone', value, phone)));
  return present ? 'This contact info is already in your Sheet.' :
    'Your Sheet does not contain all the contact info you entered. Review what is shown before trying again.';
}

function matchingRows(contacts: unknown[][], idColumn: number, contactId: string): number[] {
  return contacts.flatMap((cells, index) => index > 0 && cells[idColumn] === contactId ? [index] : []);
}

export function ambiguousContactMethodHeaders(header: unknown[]) {
  const readable = readableSheet(header);
  const names = ['Contact ID', ...Object.values(CONTACT_METHOD_COLUMNS).flatMap(field => detailColumns(field, readable))];
  return names.some(name => header.indexOf(name) !== header.lastIndexOf(name));
}

export function contactMethodRowHolds(contacts: unknown[][], contactId: string, row: number) {
  const id = (contacts[0] ?? []).indexOf('Contact ID');
  if (id < 0) return false;
  const matches = matchingRows(contacts, id, contactId);
  return matches.length === 1 && matches[0] === row;
}

export function currentMethods(contacts: unknown[][], contactId: string, row: number): ContactMethods | null {
  const header = contacts[0] ?? [];
  if (!contactMethodRowHolds(contacts, contactId, row) || isMergedRow(contacts[row], header.indexOf(MERGED_INTO_COLUMN))) return null;
  const emails = readMethods(header, contacts[row], 'email');
  const phones = readMethods(header, contacts[row], 'phone');
  return emails && phones ? { emails: shown(emails), phones: shown(phones) } : null;
}

type ContactMethodPlan =
  | { kind: 'conflict'; message: string; current: ContactMethods | null }
  | { kind: 'unchanged'; current: ContactMethods }
  | { kind: 'write'; row: number; cells: SavedCell[]; desired: ContactMethods; name: string };

export function planContactMethodAdd(add: ContactMethodAdd, contacts: unknown[][], contactRows: number): ContactMethodPlan {
  const header = contacts[0] ?? [], idColumn = header.indexOf('Contact ID');
  const columns = { email: header.indexOf(CONTACT_METHOD_COLUMNS.email), phone: header.indexOf(CONTACT_METHOD_COLUMNS.phone) };
  requireValue(idColumn >= 0 && columns.email >= 0 && columns.phone >= 0,
    'The Sheet tab needs Contact ID, Email addresses and Phone numbers columns.', 'invalid_contact');
  if (ambiguousContactMethodHeaders(header)) return { kind: 'conflict', current: null,
    message: 'The Sheet has duplicate contact info or Contact ID columns. Nothing was written.' };
  const matches = matchingRows(contacts, idColumn, add.contactId);
  if (matches.length > 1) return { kind: 'conflict', current: null,
    message: 'More than one row has this Contact ID. Check the Sheet before adding contact info.' };
  const [row] = matches;
  if (row === undefined) return { kind: 'conflict', message: 'This person is no longer in the Sheet.', current: null };
  if (isMergedRow(contacts[row], header.indexOf(MERGED_INTO_COLUMN))) return { kind: 'conflict',
    message: 'This row was merged. Refresh and reopen the surviving contact before adding contact info.', current: null };
  requireValue(row < contactRows, 'The Sheet range is too small for this person.', 'invalid_contact');
  const lists = { email: readMethods(header, contacts[row], 'email'), phone: readMethods(header, contacts[row], 'phone') };
  if (!lists.email || !lists.phone) return { kind: 'conflict', current: null,
    message: 'This person\u2019s contact info in the Sheet is not in the expected format. Edit it in the Sheet.' };
  const current = { emails: shown(lists.email), phones: shown(lists.phone) };
  if (!sameList(current.emails, add.before.emails) || !sameList(current.phones, add.before.phones))
    return { kind: 'conflict', message: contactMethodReadbackMessage(add, current), current };
  const cells: SavedCell[] = [], key = { column: idColumn, header: 'Contact ID', value: add.contactId };
  const desired = { emails: [...current.emails], phones: [...current.phones] };
  for (const [kind, value] of [['email', add.email], ['phone', add.phone]] as const) {
    if (!value) continue;
    const list = lists[kind], target = kind === 'email' ? desired.emails : desired.phones;
    if (target.some(other => sameMethod(kind, other, value))) continue;
    requireValue(list.length < MAX_METHODS, 'This person already has the most contact methods the Sheet can hold.', 'invalid_contact');
    target.push(value);
    const field = CONTACT_METHOD_COLUMNS[kind], readable = readableSheet(header);
    const encoded = writeSheetDetail(field, [...list, { label: '', value }], readable);
    for (const [i, name] of detailColumns(field, readable).entries()) {
      const column = header.indexOf(name), written = encoded[i];
      requireValue(column >= 0, 'The Sheet is missing a contact detail column.', 'invalid_contact');
      const prior = contacts[row][column] ?? '';
      if (!readable && prior === written) continue;
      cells.push({ tab: 'selected', row, column, header: name, prior, written, key });
    }
  }
  if (!cells.length) return { kind: 'unchanged', current };
  const nameColumn = header.indexOf('Name'), name = nameColumn < 0 ? '' : contacts[row][nameColumn];
  return { kind: 'write', row, cells, desired, name: typeof name === 'string' && name.trim() ? name.trim() : 'A contact' };
}
