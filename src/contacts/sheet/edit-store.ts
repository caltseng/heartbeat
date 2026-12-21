import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { requireValue } from '../core/lib.ts';
import { EDIT_STORE_MAX_BYTES, EDIT_STORE_MAX_KEYS, EDIT_STORE_MAX_VALUE_BYTES, isSharedEditKey,
  type EditImport } from '../model/triage-sync-protocol.ts';

// The helper's private store of every owner edit made on its pages. Pages keep browser storage only as a cache of it.
// One append-only journal beside the helper config (outside every Git worktree): each line is a key's new value (null
// removes it) or a record that one page address's older browser edits were imported. Start-up replays and compacts it.
export const EDIT_STORE_FILE = 'heartbeat-edits.jsonl';

type Transfer = { source: string; additions: [string, string][]; handled: string[]; complete: boolean };
type RecordBody = { key: string; value: string | null } | { imported: string } | { transfer: Transfer };
type Line = { rev: number } & RecordBody;
export interface EditSnapshot { revision: number; entries: Record<string, string>; imported: string[] }
export type EditChanges = { revision: number; changes: Record<string, string | null> } | (EditSnapshot & { reset: true });
export type EditWrite = { ok: true; revision: number } | { ok: false; revision: number; current: string | null };

const bytes = (value: string) => Buffer.byteLength(value, 'utf8');
const validValue = (value: unknown): value is string => typeof value === 'string' && bytes(value) <= EDIT_STORE_MAX_VALUE_BYTES;
const validSource = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 512;

// Entries keep last-write order (oldest first), so readers can tell which of two saved values is newer.
function setLast(entries: Map<string, string>, key: string, value: string | null) {
  entries.delete(key);
  if (value !== null) entries.set(key, value);
}

function remember(imported: Set<string>, partial: Map<string, Set<string>>, source: string, handled: string[], complete: boolean) {
  if (complete) { imported.add(source); partial.delete(source); return; }
  const known = partial.get(source) ?? new Set<string>();
  for (const receipt of handled) known.add(receipt);
  partial.set(source, known);
}

// Replays the journal text without touching the file, so builds can read it while the helper keeps appending.
export function replayEditJournal(journal: string) {
  const entries = new Map<string, string>(), imported = new Set<string>(), partial = new Map<string, Set<string>>();
  let revision = 0;
  {
    const lines = journal.split('\n');
    lines.forEach((text, index) => {
      if (!text) return;
      let line: Line;
      // Only a final line cut short by a crash mid-append is skipped; damage anywhere else stops start-up.
      try { line = JSON.parse(text); }
      catch { requireValue(index === lines.length - 1, 'The edit store is damaged.', 'invalid_input'); return; }
      requireValue(line !== null && typeof line === 'object' && Number.isSafeInteger(line.rev) && line.rev > revision,
        'The edit store is damaged.', 'invalid_input');
      revision = line.rev;
      if ('imported' in line) { remember(imported, partial, String(line.imported), [], true); return; }
      if ('transfer' in line) {
        const record = line.transfer;
        requireValue(record && validSource(record.source) && typeof record.complete === 'boolean' && Array.isArray(record.handled) &&
          record.handled.every((receipt: unknown) => typeof receipt === 'string' && /^[\da-f]{64}$/.test(receipt)) && Array.isArray(record.additions),
          'The edit store is damaged.', 'invalid_input');
        for (const pair of record.additions) {
          requireValue(Array.isArray(pair) && pair.length === 2 && isSharedEditKey(pair[0]) && validValue(pair[1]),
            'The edit store is damaged.', 'invalid_input');
          setLast(entries, pair[0], pair[1]);
        }
        remember(imported, partial, record.source, record.handled, record.complete);
        return;
      }
      requireValue(isSharedEditKey(line.key) && (line.value === null || validValue(line.value)), 'The edit store is damaged.', 'invalid_input');
      setLast(entries, line.key, line.value);
    });
  }
  return { entries, imported, partial, revision };
}

export function openEditStore(file: string) {
  requireValue(!fs.existsSync(file) || !fs.lstatSync(file).isSymbolicLink(), 'The edit store must not be a link.', 'unsafe_output');
  const replayed = replayEditJournal(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  const { entries, imported, partial } = replayed, changed = new Map<string, number>();
  let revision = replayed.revision, size = 0;
  for (const [key, value] of entries) size += bytes(key) + bytes(value);
  // Clients that knew an older revision get a full snapshot, since compaction drops the removals they missed. Compacted
  // lines keep strictly rising revisions ending at the current one (each kept line used its own revision before).
  const floor = revision;
  const kept: RecordBody[] = [
    ...[...entries].map(([key, value]) => ({ key, value })), ...[...imported].map(source => ({ imported: source })),
    ...[...partial].map(([source, handled]): RecordBody => ({ transfer: { source, additions: [], handled: [...handled], complete: false } }))];
  const compacted = kept.map((line, index) => ({ rev: revision - kept.length + index + 1, ...line }));
  const temp = `${file}.${process.pid}.tmp`;
  writeDurably(temp, compacted.map(line => JSON.stringify(line) + '\n').join(''), 'w');
  fs.renameSync(temp, file);

  // A failed append may leave a partial line, so later edits are refused until a restart replays and compacts the journal.
  let broken = false;
  function append(lines: Line[]) {
    requireValue(!broken, 'The edit store needs a helper restart.', 'edit_store_failed');
    try { writeDurably(file, lines.map(line => JSON.stringify(line) + '\n').join(''), 'a'); }
    catch (error) { broken = true; throw error; }
  }
  function apply(key: string, value: string | null) {
    const before = entries.get(key);
    size += (value === null ? 0 : bytes(key) + bytes(value)) - (before === undefined ? 0 : bytes(key) + bytes(before));
    setLast(entries, key, value);
    changed.set(key, revision);
  }
  function fits(key: string, value: string | null) {
    const before = entries.get(key);
    const next = size + (value === null ? 0 : bytes(key) + bytes(value)) - (before === undefined ? 0 : bytes(key) + bytes(before));
    return next <= EDIT_STORE_MAX_BYTES && (before !== undefined || value === null || entries.size < EDIT_STORE_MAX_KEYS);
  }

  return {
    file,
    snapshot(): EditSnapshot {
      return { revision, entries: Object.fromEntries(entries), imported: [...imported] };
    },
    since(known: number): EditChanges {
      if (!Number.isSafeInteger(known) || known < floor || known > revision) return { ...this.snapshot(), reset: true };
      const changes: Record<string, string | null> = {};
      for (const [key, rev] of changed) if (rev > known) changes[key] = entries.get(key) ?? null;
      return { revision, changes };
    },
    // Compare-and-set against the value the page last saw, so an edit made in another window is never silently replaced.
    write(key: unknown, value: unknown, expected: unknown): EditWrite {
      requireValue(isSharedEditKey(key) && (value === null || validValue(value)) && (expected === null || typeof expected === 'string'),
        'Invalid edit.', 'invalid_changes');
      const next = value as string | null;
      const current = entries.get(key) ?? null;
      if (current !== expected) return { ok: false, revision, current };
      if (current === next) return { ok: true, revision };
      requireValue(fits(key, next), 'The edit store is full.', 'too_large');
      append([{ rev: revision + 1, key, value: next }]);
      revision++;
      apply(key, next);
      return { ok: true, revision };
    },
    // A source is complete only after every offered key is handled. Values already in the store win.
    import(source: unknown, offered: unknown, requireComplete: unknown = false): EditImport {
      requireValue(validSource(source) && offered !== null && typeof offered === 'object' && !Array.isArray(offered) &&
        typeof requireComplete === 'boolean',
        'Invalid import.', 'invalid_changes');
      const result: EditImport = { revision, already: imported.has(source), added: 0, kept: 0, unchanged: 0, skipped: 0, skippedKeys: [] };
      if (result.already) return result;
      const known = partial.get(source), handled: string[] = [], additions: [string, string][] = [];
      let extra = 0;
      for (const [key, value] of Object.entries(offered as Record<string, unknown>)) {
        if (!isSharedEditKey(key) || !validValue(value)) { result.skippedKeys.push(key); continue; }
        const receipt = createHash('sha256').update(JSON.stringify([key, value])).digest('hex');
        if (known?.has(receipt)) { result.unchanged++; continue; }
        const current = entries.get(key), cost = bytes(key) + bytes(value);
        if (current === value) result.unchanged++;
        else if (current !== undefined) result.kept++;
        else if (size + extra + cost > EDIT_STORE_MAX_BYTES || entries.size + additions.length >= EDIT_STORE_MAX_KEYS) {
          result.skippedKeys.push(key); continue;
        } else { additions.push([key, value]); extra += cost; }
        handled.push(receipt);
      }
      result.skipped = result.skippedKeys.length;
      if (requireComplete && result.skipped) return result;
      const complete = result.skipped === 0;
      if (complete || handled.length) {
        // Commit the values and receipts on one line, so a lost reply or interrupted append cannot replay handled drafts.
        const rev = revision + additions.length + 1;
        append([{ rev, transfer: { source, additions, handled: complete ? [] : handled, complete } }]);
        revision = rev;
        for (const [key, value] of additions) apply(key, value);
        remember(imported, partial, source, handled, complete);
      }
      result.added = additions.length;
      result.revision = revision;
      return result;
    }
  };
}

// Every edit reaches the file before the helper answers the page; the journal is also flushed to the disk.
function writeDurably(file: string, text: string, flag: 'a' | 'w') {
  const handle = fs.openSync(file, flag, 0o600);
  try { fs.writeFileSync(handle, text, 'utf8'); fs.fsyncSync(handle); }
  finally { fs.closeSync(handle); }
}

export const editStorePath = (configFile: string) => path.join(path.dirname(path.resolve(configFile)), EDIT_STORE_FILE);
export type EditStore = ReturnType<typeof openEditStore>;
