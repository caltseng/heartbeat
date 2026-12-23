import { requireValue } from '../core/lib.ts';
import { capturedPhoneKey, mailboxKey } from '../core/identity.ts';
import { DETAIL_ARRAY_FIELDS, detailColumns, readableSheet, writeSheetDetail } from '../model/sheet-readable.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, isFriendshipTag, writeSheetTags } from '../model/sheet-tables.ts';
import { contactMethodAdd, readMethods } from './helper-contact-methods.ts';
import type { SaveEntry, SavedCell } from './helper-saves.ts';
import type { EnteredCell } from './helper-merges.ts';

const SOURCE = 'Heartbeat source';
const ID = 'Contact ID';

export function planCreateContact(body: unknown, values: unknown[][], entered: EnteredCell[][], maxRows: number) {
  const v = body as Record<string, unknown> | null;
  requireValue(v?.kind === 'contact-create' && typeof v.requestId === 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v.requestId) &&
    typeof v.name === 'string' && v.name.length > 0 && v.name.length <= 200 &&
    v.name === v.name.trim() && !/[\u0000-\u001f\u007f]/.test(v.name) &&
    isFriendshipTag(v.tag) && (v.christianStatus === undefined || typeof v.christianStatus === 'boolean'),
    'Choose a tag and a valid contact name.', 'invalid_contact');
  const contactId = `heartbeat-${v.requestId}`;
  const { email, phone } = contactMethodAdd({ kind: 'contact-method-add', contactId, email: v.email,
    phone: v.phone, before: { emails: [], phones: [] } });
  const emailKey = email ? mailboxKey(email) : null, phoneKey = phone ? capturedPhoneKey(phone) : null;
  requireValue(emailKey || phoneKey, 'This person needs a usable email or phone number.', 'invalid_contact');
  const headers = values[0];
  const idColumn = headers.indexOf(ID), readable = readableSheet(headers);
  // Adding the private status column needs its own approval in Tag, so a new contact never creates it.
  requireValue(v.christianStatus === undefined || headers.includes(CHRISTIAN_STATUS_COLUMN),
    'Add the Christian column in Tag before choosing Christian here.', 'invalid_contact');
  if (values.slice(1).filter(row => row[idColumn] === contactId).length > 1)
    return { kind: 'conflict' as const, message: 'More than one row has this Contact ID. Check the Sheet before trying again.' };
  const priorRow = values.findIndex((row, i) => i > 0 && row[idColumn] === contactId);
  const row = priorRow > 0 ? priorRow : entered.length;
  const key = { column: idColumn, header: ID, value: contactId };
  const fields = new Map<string, string | boolean>();
  for (const field of DETAIL_ARRAY_FIELDS) {
    const value = field === 'Email addresses' ? email : field === 'Phone numbers' ? phone : null;
    const encoded = writeSheetDetail(field, value ? [{ label: '', value }] : [], readable);
    detailColumns(field, readable).forEach((header, i) => {
      requireValue(headers.includes(header), 'This Sheet does not have the required contact columns.', 'invalid_contact');
      if (encoded[i] !== null) fields.set(header, encoded[i]);
    });
  }
  fields.set(ID, contactId);
  fields.set('Name', v.name);
  fields.set(FRIENDSHIP_TAGS_COLUMN, writeSheetTags([v.tag], readable));
  if (typeof v.christianStatus === 'boolean') fields.set(CHRISTIAN_STATUS_COLUMN, v.christianStatus);
  fields.set(SOURCE, 'Added from a Heartbeat person panel');
  const cells: SavedCell[] = [];
  let nextColumn = headers.length;
  for (const [header, written] of fields) {
    let column = headers.indexOf(header);
    if (column < 0) {
      requireValue(header === SOURCE || header === FRIENDSHIP_TAGS_COLUMN,
        'This Sheet does not have the required contact columns.', 'invalid_contact');
      column = nextColumn++;
      cells.push({ tab: 'selected', row: 0, column, header, prior: null, written: header, key: null });
    }
    cells.push({ tab: 'selected', row, column, header, prior: null, written, key });
  }
  const contact = { id: contactId, name: v.name, tags: [v.tag],
    ...(typeof v.christianStatus === 'boolean' ? { christianStatus: v.christianStatus } : {}) };
  if (priorRow > 0) {
    if (cells.every(cell => entered[cell.row]?.[cell.column] === cell.written) &&
      !values[row][headers.indexOf('merged_into')])
      return { kind: 'unchanged' as const, contact };
    return { kind: 'conflict' as const, message: 'The contact created by this save has changed. Find it in the Sheet.' };
  }
  for (const existing of values.slice(1)) {
    const emails = readMethods(headers, existing, 'email'), phones = readMethods(headers, existing, 'phone');
    if ((emailKey && emails?.some(method => mailboxKey(method.value) === emailKey)) ||
      (phoneKey && phones?.some(method => capturedPhoneKey(method.value) === phoneKey)))
      return { kind: 'conflict' as const, message: 'This email or phone is already in the Sheet. Link to the saved contact instead.' };
  }
  // Leave room for the helper's bounded read-back to verify the write.
  requireValue(row + 1 < maxRows, 'The Sheet has reached the contact row limit.', 'invalid_contact');
  return { kind: 'write' as const, contact, cells };
}

export function createdRowUnchanged(entry: Pick<SaveEntry, 'cells'>, entered: EnteredCell[][], values: unknown[][]) {
  const cells = entry.cells.filter(cell => cell.key !== null);
  const row = cells[0]?.row, id = cells[0]?.key;
  if (row === undefined || !id) return false;
  const expected = new Map(cells.map(cell => [cell.column, cell.written]));
  const current = entered[row] ?? [];
  return current.every((value, column) => (value ?? null) === (expected.get(column) ?? null)) &&
    cells.every(cell => current[cell.column] === cell.written) &&
    values.filter(other => other[id.column] === id.value).length === 1;
}
