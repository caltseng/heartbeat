import path from 'node:path';
import { decodeJSON, errorCode, manualOutputLocation, persist, readPrivateFile, requireValue } from '../core/lib.ts';
import { PRIVATE_DECISION_PREFIXES, TRIAGE_SYNC_MAX_BODY_BYTES as MAX_BYTES } from '../model/triage-sync-protocol.ts';

function validKey(key: unknown): key is string {
  return typeof key === 'string' && key.length <= 512 && PRIVATE_DECISION_PREFIXES.some(prefix =>
    prefix.endsWith(':') ? key.startsWith(prefix) : key === prefix);
}

type Value = string | null;
type Patch = { key: string; before: Value; value: Value };
const isValue = (value: unknown): value is Value => value === null || typeof value === 'string';

export function workspaceDecisions(file: string | undefined) {
  function read(): Map<string, Value> {
    if (!file) return new Map();
    try {
      const data = decodeJSON(readPrivateFile(file, MAX_BYTES, 'Invalid private decision file.'), 'Heartbeat decisions');
      requireValue(data?.version === 1 && Array.isArray(data.entries), 'Invalid private decision file.');
      const entries = new Map<string, Value>();
      for (const row of data.entries) {
        requireValue(Array.isArray(row) && row.length === 2 && validKey(row[0]) && isValue(row[1]) && !entries.has(row[0]),
          'Invalid private decision entry.');
        entries.set(row[0], row[1]);
      }
      return entries;
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return new Map();
      throw error;
    }
  }
  function apply(input: unknown) {
    requireValue(file !== undefined, 'A private decision file is required.');
    requireValue(Array.isArray(input) && input.length > 0 && input.length <= 200 &&
      input.every((row: Partial<Patch> | null) => row && validKey(row.key) && isValue(row.before) && isValue(row.value)) &&
      new Set(input.map(row => row.key)).size === input.length, 'Invalid decision changes.', 'invalid_changes');
    const entries = read();
    let changed = false;
    const accepted: string[] = [], conflicts: string[] = [];
    for (const { key, before, value } of input as Patch[]) {
      const current = entries.get(key) ?? null;
      if (current === value) accepted.push(key);
      else if (current !== before) conflicts.push(key);
      else { entries.set(key, value); changed = true; accepted.push(key); }
    }
    if (changed) {
      manualOutputLocation(path.dirname(file), 'private');
      const next = { version: 1, entries: [...entries] };
      requireValue(Buffer.byteLength(JSON.stringify(next, null, 2)) < MAX_BYTES - 1024, 'The private decision file is full.');
      persist(file, next);
    }
    return { accepted, conflicts, entries: [...entries] };
  }
  return { read, apply };
}
