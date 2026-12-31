import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashJSON, manualOutputLocation, persist, readPrivateJSON, requireValue } from '../core/lib.ts';

// The recent saves the helper reports in the page. Each lists the exact cells it wrote with their prior values, so Undo can
// put them back only while every one still shows what this save wrote and its row still belongs to the same contact.
export type SavedTab = 'selected' | 'households';
export interface SavedCell {
  tab: SavedTab; row: number; column: number; header: string; prior: unknown; written: unknown;
  // The cell that identifies the row (Contact ID or household_id); null for header cells and new IDs, which Undo leaves alone.
  key: { column: number; header: string; value: string } | null;
}
export type SaveState = 'saved' | 'undone' | 'undo-failed' | 'undo-pending';
export interface SaveEntry {
  id: string; at: string; kind: 'tags' | 'household' | 'contact' | 'created-contact' | 'merge'; summary: string; state: SaveState; message?: string;
  sheetIds: Partial<Record<SavedTab, number>>; cells: SavedCell[];
  householdAliasTargets?: ReadonlyMap<string, string>;
  merge?: { ids: [string, string]; before: string; after: string; guard?: 'written-cells' };
}
export const MAX_SAVES = 20;
export const UNDO_MOVED_MESSAGE =
  'Sheet rows or columns changed while undoing; another cell may have been overwritten. Check the helper receipt.';
export const UNDO_PENDING_MESSAGE =
  'Undo could not be confirmed; another cell may have been overwritten. Check your Sheet and the helper receipt.';
type MergeSave = SaveEntry & { kind: 'merge'; sheetIds: { selected: number }; merge: NonNullable<SaveEntry['merge']> };
const MERGE_LOG_BYTES = 8 * 1024 * 1024;
const newSaveId = () => crypto.randomBytes(9).toString('base64url');

const cell = (value: unknown) => value === null || value === undefined ? '' : value;
export const sameCell = (a: unknown, b: unknown) => cell(a) === cell(b);

export function createSaveLog(max = MAX_SAVES) {
  const entries: SaveEntry[] = [];
  return {
    add(entry: Omit<SaveEntry, 'id' | 'state'>): SaveEntry {
      const saved: SaveEntry = { ...entry, id: newSaveId(), state: 'saved' };
      entries.unshift(saved);
      entries.splice(max);
      return saved;
    },
    get: (id: unknown) => typeof id === 'string' ? entries.find(entry => entry.id === id) : undefined,
    getCreated: (contactId: string) => entries.find(entry =>
      entry.kind === 'created-contact' && entry.cells.some(cell => cell.key?.value === contactId)),
    // What the page shows: no cell values, which can hold notes.
    list: (merges: MergeSave[]) => [...entries, ...merges].sort((a, b) => b.at.localeCompare(a.at)).slice(0, max)
      .map(({ id, at, kind, summary, state, message, cells }) => ({ id, at, kind, summary, state,
        ...(message ? { message } : {}), undoable: state === 'saved' && cells.some(c => c.key !== null) }))
  };
}

// Persist the intent before sending, but only offer its Undo after a fresh read matches the exact after-state.
export function openMergeLog(receiptFile: string | null, spreadsheetId: string, tab: string) {
  const file = receiptFile === null ? null : path.join(path.dirname(path.resolve(receiptFile)),
    `sheet-merge-undo-${hashJSON([spreadsheetId, tab])}.json`);
  const message = 'The private Sheet merge log could not be read.';
  let entries: MergeSave[] = [];
  if (file && fs.existsSync(file)) {
    const { value } = readPrivateJSON(file, 'private', 'Sheet merge log',
      MERGE_LOG_BYTES + MAX_SAVES * ('undo-pending'.length - 'saved'.length), message);
    const digest = (x: unknown) => typeof x === 'string' && /^[\da-f]{64}$/.test(x);
    const index = (x: unknown) => Number.isSafeInteger(x) && Number(x) >= 0;
    const valueCell = (x: unknown) => x === null || ['boolean', 'number', 'string'].includes(typeof x);
    requireValue(value?.version === 1 && Array.isArray(value.entries) && value.entries.length <= MAX_SAVES &&
      value.entries.every((entry: MergeSave) => entry?.kind === 'merge' &&
        (entry.state === 'saved' || entry.state === 'undone' || entry.state === 'undo-failed' || entry.state === 'undo-pending') &&
        typeof entry.id === 'string' && typeof entry.at === 'string' && typeof entry.summary === 'string' &&
        index(entry.sheetIds?.selected) && Array.isArray(entry.merge?.ids) && entry.merge.ids.length === 2 &&
        entry.merge.ids.every(id => typeof id === 'string') && digest(entry.merge.before) && digest(entry.merge.after) &&
        (entry.merge.guard === undefined || entry.merge.guard === 'written-cells') &&
        Array.isArray(entry.cells) && entry.cells.length > 0 && entry.cells.every(c => c?.tab === 'selected' &&
          index(c.row) && index(c.column) && typeof c.header === 'string' && valueCell(c.prior) && valueCell(c.written) &&
          (c.row === 0 ? c.key === null : c.key?.header === 'Contact ID' && index(c.key.column) &&
            entry.merge.ids.includes(c.key.value)))), message);
    entries = value.entries.map((entry: MergeSave) => ({ ...entry, message: entry.state === 'undo-failed' ?
      UNDO_MOVED_MESSAGE : entry.state === 'undo-pending' ? UNDO_PENDING_MESSAGE : undefined }));
  }
  const dataFor = (next: MergeSave[]) => ({ version: 1, entries: next.map(({ message: _message, ...entry }) => entry) });
  const privateLogPath = (missingMessage: string) => {
    requireValue(file, missingMessage, 'invalid_merge');
    manualOutputLocation(path.dirname(file), 'private');
    requireValue(!fs.existsSync(file) || !fs.lstatSync(file).isSymbolicLink(),
      'The private merge log must not be a link.', 'unsafe_output');
    return file;
  };
  return {
    get entries(): readonly MergeSave[] { return entries; },
    setUndoState(id: string, state: SaveState) {
      const next = entries.map(entry => entry.id === id ? { ...entry, state, message: state === 'undo-failed' ?
        UNDO_MOVED_MESSAGE : state === 'undo-pending' ? UNDO_PENDING_MESSAGE : undefined } : entry);
      // A failed finalization must not reopen an Undo, even in this process.
      if (state === 'undo-failed' || state === 'undone') entries = next;
      persist(privateLogPath('Could not update the private Sheet merge log.'), dataFor(next));
      entries = next;
    },
    add(entry: Omit<MergeSave, 'kind' | 'id' | 'state'>) {
      const log = privateLogPath('Merging needs a private recovery log. Nothing was written.');
      const saved: MergeSave = { ...entry, kind: 'merge', id: newSaveId(), state: 'saved' };
      const next = [saved, ...entries.filter(previous => !entry.merge.ids.every(id => previous.merge.ids.includes(id)))]
        .slice(0, MAX_SAVES), data = dataFor(next);
      requireValue(Buffer.byteLength(JSON.stringify(data, null, 2)) + 1 <= MERGE_LOG_BYTES,
        'The private merge log is full. Nothing was written.', 'invalid_merge');
      persist(log, data);
      entries = next;
    }
  };
}

type KeyedCell = SavedCell & { key: NonNullable<SavedCell['key']> };
// The cell's column header and its row's key still name the place this save wrote. A rewritten key is compared as a cell value.
const identityHolds = (c: KeyedCell, values: unknown[][], rewritten?: { value: unknown }) =>
  values[0]?.[c.column] === c.header && values[0]?.[c.key.column] === c.key.header &&
  (rewritten ? sameCell(values[c.row]?.[c.key.column], rewritten.value) : values[c.row]?.[c.key.column] === c.key.value);

// Read-back check after an Undo write, mirroring the save's own: true when a written cell's header or row key no longer
// matches, so the write may have landed on another contact. Undo of a created contact or household clears its own key on
// purpose; there the row must show the restored key and the original key must not have moved to another row.
export function undoMoved(cells: SavedCell[], restored: (cell: SavedCell) => unknown, read: (tab: SavedTab) => unknown[][]) {
  const at = (tab: SavedTab, row: number, column: number) => `${tab}\u0000${row}\u0000${column}`;
  const written = new Map(cells.map(c => [at(c.tab, c.row, c.column), { value: restored(c) }]));
  return cells.some(c => {
    if (c.key === null) return false;
    const values = read(c.tab), rewritten = written.get(at(c.tab, c.row, c.key.column));
    if (!rewritten) return !identityHolds(c as KeyedCell, values);
    return !identityHolds(c as KeyedCell, values, rewritten) ||
      values.some((row, index) => index > 0 && index !== c.row && row?.[c.key.column] === c.key.value);
  });
}

// Cells Undo rewrites, or why it cannot: every keyed cell must still hold what this save wrote, in a row still keyed the same.
export function undoPlan(entry: SaveEntry, read: (tab: SavedTab) => unknown[][]):
  { ok: true; cells: SavedCell[] } | { ok: false; message: string } {
  const cells = entry.cells.filter(c => c.key !== null);
  if (entry.state !== 'saved' || !cells.length) return { ok: false, message: 'This save cannot be undone.' };
  for (const c of cells) {
    const values = read(c.tab);
    if (!identityHolds(c as KeyedCell, values))
      return { ok: false, message: 'Sheet rows or columns moved since this save. Nothing was undone.' };
    if (!sameCell(values[c.row]?.[c.column], c.written))
      return { ok: false, message: 'The Sheet changed since this save. Nothing was undone.' };
  }
  return { ok: true, cells };
}
