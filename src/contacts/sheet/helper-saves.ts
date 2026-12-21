import crypto from 'node:crypto';

// The recent saves the helper reports in the page. Each lists the exact cells it wrote with their prior values, so Undo can
// put them back only while every one still shows what this save wrote and its row still belongs to the same contact.
export type SavedTab = 'selected' | 'households';
export interface SavedCell {
  tab: SavedTab; row: number; column: number; header: string; prior: unknown; written: unknown;
  // The cell that identifies the row (Contact ID or household_id); null for header cells and new IDs, which Undo leaves alone.
  key: { column: number; header: string; value: string } | null;
}
export type SaveState = 'saved' | 'undone' | 'undo-failed';
export interface SaveEntry {
  id: string; at: string; kind: 'tags' | 'household' | 'merge'; summary: string; state: SaveState; message?: string;
  sheetIds: Partial<Record<SavedTab, number>>; cells: SavedCell[];
  merge?: { ids: [string, string]; before: string; after: string };
}
export const MAX_SAVES = 20;

const cell = (value: unknown) => value === null || value === undefined ? '' : value;
export const sameCell = (a: unknown, b: unknown) => cell(a) === cell(b);

export function createSaveLog(max = MAX_SAVES) {
  const entries: SaveEntry[] = [];
  return {
    add(entry: Omit<SaveEntry, 'id' | 'state'>): SaveEntry {
      const saved: SaveEntry = { ...entry, id: crypto.randomBytes(9).toString('base64url'), state: 'saved' };
      entries.unshift(saved);
      entries.splice(max);
      return saved;
    },
    get: (id: unknown) => typeof id === 'string' ? entries.find(entry => entry.id === id) : undefined,
    newerMergeTouches(entry: SaveEntry): boolean {
      const ids = new Set(entry.cells.filter(cell => cell.tab === 'selected' && cell.key?.header === 'Contact ID')
        .map(cell => cell.key.value));
      return entries.slice(0, entries.indexOf(entry)).some(save =>
        save.state !== 'undone' && save.merge?.ids.some(id => ids.has(id)));
    },
    // What the page shows: no cell values, which can hold notes.
    list: () => entries.map(({ id, at, kind, summary, state, message, cells }) => ({ id, at, kind, summary, state,
      ...(message ? { message } : {}), undoable: state === 'saved' && cells.some(c => c.key !== null) }))
  };
}

// Cells Undo rewrites, or why it cannot: every keyed cell must still hold what this save wrote, in a row still keyed the same.
export function undoPlan(entry: SaveEntry, read: (tab: SavedTab) => unknown[][]):
  { ok: true; cells: SavedCell[] } | { ok: false; message: string } {
  const cells = entry.cells.filter(c => c.key !== null);
  if (entry.state !== 'saved' || !cells.length) return { ok: false, message: 'This save cannot be undone.' };
  for (const c of cells) {
    const values = read(c.tab);
    if (values[0]?.[c.column] !== c.header || values[0]?.[c.key.column] !== c.key.header ||
      values[c.row]?.[c.key.column] !== c.key.value)
      return { ok: false, message: 'Sheet rows or columns moved since this save. Nothing was undone.' };
    if (!sameCell(values[c.row]?.[c.column], c.written))
      return { ok: false, message: 'The Sheet changed since this save. Nothing was undone.' };
  }
  return { ok: true, cells };
}
