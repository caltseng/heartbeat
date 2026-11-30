import type { CollectionState, CompactCollectionState, Provenance } from './types.ts';
import type { PathOrFileDescriptor } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { requireValue, persistText, readJSON, versions } from './lib.ts';

const STORAGE = 'revision-references-v1';
function isLegacyCollection(state: CollectionState | CompactCollectionState): state is CollectionState {
  return state.recordStorage === undefined;
}
function expandCollection(state: CollectionState | CompactCollectionState): CollectionState {
  if (isLegacyCollection(state)) return state;
  requireValue(state.recordStorage === STORAGE, 'Unsupported collection record storage.', 'invalid_store');
  const { recordStorage, reconciliation, ...metadata } = state;
  const expanded: CollectionState = { ...metadata, records: {} };
  for (const [key, entry] of Object.entries(state.records)) {
    const rows = entry.revisions;
    requireValue(Array.isArray(rows) && rows.length > 0 &&
      new Set(rows.map(row => row.id)).size === rows.length &&
      rows.every(row => row.record && Array.isArray(row.provenance)),
    'Invalid stored record revisions.', 'invalid_store');
    const provenance: Provenance[] = [];
    for (const row of rows) {
      for (const evidence of row.provenance) {
        if (!provenance.some(saved => isDeepStrictEqual(saved, evidence))) provenance.push(evidence);
      }
    }
    expanded.records[key] = { record: rows[0].record, provenance, revisions: rows };
  }
  if (reconciliation) {
    expanded.reconciliation = { ...reconciliation, records: {} };
    for (const [key, entry] of Object.entries(reconciliation.records)) {
      const version = expanded.records[key]?.revisions.find(row => row.id === entry.revision);
      requireValue(version, 'Reconciliation references a missing record revision.', 'invalid_store');
      expanded.reconciliation.records[key] = { ...entry, record: structuredClone(version.record) };
    }
  }
  return expanded;
}

function compactCollection(state: CollectionState): CompactCollectionState {
  return { ...state, recordStorage: STORAGE,
    records: Object.fromEntries(Object.entries(state.records).map(([key, entry]) =>
      [key, { revisions: versions(entry) }])),
    reconciliation: state.reconciliation && { ...state.reconciliation,
      records: Object.fromEntries(Object.entries(state.reconciliation.records).map(([key, entry]) => {
        const { record, ...reference } = entry;
        return [key, reference];
      })) } };
}

function readCollection(file: PathOrFileDescriptor): { value: CollectionState; digest: string } {
  const input = readJSON(file);
  return { ...input, value: expandCollection(input.value) };
}

function persistCollection(file: string, state: CollectionState): void {
  persistText(file, JSON.stringify(compactCollection(state)) + '\n');
}

export { expandCollection, compactCollection, readCollection, persistCollection };
