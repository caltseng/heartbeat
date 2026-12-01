import type { Connection, CuratedNote, Group, Rhythm, MappingView } from './types.ts';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hashJSON, readJSONValue as readJSON, createGuard, revisionedStore, runCLI,
  outputLocation, createValidators } from './lib.ts';
import { review } from './identity-review.ts';
import type { readCollection } from './collection-store.ts';

const requireValue = createGuard('invalid_curation');
const { object, text, identifier, instant, date } = createValidators(requireValue, {
  fieldsMessage: label => `Invalid ${label} fields.`,
  identifierMessage: 'Invalid curated identifier.',
  canonicalInstant: true, instantMessage: 'Invalid capture instant.',
  dateMessage: 'Encounter/connection dates must be real YYYY-MM-DD calendar dates.'
});
export function rhythmDueOn(lastOn: string | null, rhythm: Rhythm | null): string | null {
  if (lastOn === null || rhythm === null) return null;
  const value = new Date(lastOn);
  if (rhythm.intervalMonths != null) {
    const day = value.getUTCDate();
    value.setUTCDate(1);
    value.setUTCMonth(value.getUTCMonth() + rhythm.intervalMonths);
    const end = new Date(value);
    end.setUTCMonth(end.getUTCMonth() + 1);
    end.setUTCDate(0);
    value.setUTCDate(Math.min(day, end.getUTCDate()));
  } else if (rhythm.intervalDays !== null) value.setUTCDate(value.getUTCDate() + rhythm.intervalDays);
  else return null;
  requireValue(Number.isFinite(value.getTime()) && value.getUTCFullYear() <= 9999,
    'Rhythm due date exceeds the supported calendar range.');
  return value.toISOString().slice(0, 10);
}
interface CuratedRecords {
  groups: Record<string, Group>;
  notes: Record<string, CuratedNote>;
  connections: Record<string, Connection>;
  rhythms: Record<string, Rhythm>;
}
function dictionary(value: unknown) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), 'Expected a record dictionary.');
}
function references(values: unknown, records: object, label: string, minimum = 0) {
  requireValue(Array.isArray(values) && values.length >= minimum && new Set(values).size === values.length &&
    values.every(id => typeof id === 'string' && Object.hasOwn(records, id)), `Invalid ${label} references.`);
}
function validateRecords(records: CuratedRecords, mapping: MappingView) {
  object(records, ['groups', 'notes', 'connections', 'rhythms'], 'curated records');
  for (const field of ['groups', 'notes', 'connections', 'rhythms'] as const) dictionary(records[field]);
  const targets = (record: Pick<Group, 'households' | 'people'>) => {
    references(record.households, mapping.households, 'household', 1);
    references(record.people, mapping.people, 'person');
  };
  for (const [id, group] of Object.entries<Group>(records.groups)) {
    identifier(id);
    object(group, ['label', 'households', 'people'], 'group');
    text(group.label, 'group label');
    targets(group);
  }
  for (const [id, note] of Object.entries<CuratedNote>(records.notes)) {
    identifier(id);
    object(note, ['originalText', 'capturedAt', 'encounteredOn', 'households', 'people'], 'note');
    text(note.originalText, 'original note');
    instant(note.capturedAt);
    if (note.encounteredOn !== null) date(note.encounteredOn);
    targets(note);
  }
  for (const [id, connection] of Object.entries<Connection>(records.connections)) {
    identifier(id);
    object(connection, ['occurredOn', 'capturedAt', 'households', 'people', 'groupId', 'noteIds', 'context'], 'connection');
    date(connection.occurredOn);
    instant(connection.capturedAt);
    targets(connection);
    requireValue(connection.groupId === null || Object.hasOwn(records.groups, connection.groupId), 'Unknown curated group.');
    references(connection.noteIds, records.notes, 'note');
    text(connection.context, 'connection context');
  }
  for (const [household, rhythm] of Object.entries<Rhythm>(records.rhythms)) {
    requireValue(Object.hasOwn(mapping.households, household), 'Unknown rhythm household.');
    object(rhythm, ['intervalDays', 'reason'], 'rhythm');
    requireValue(rhythm.intervalDays === null || (Number.isSafeInteger(rhythm.intervalDays) && rhythm.intervalDays > 0),
      'Rhythm intervalDays must be a positive safe integer or null (unset).');
    text(rhythm.reason, 'rhythm reason');
  }
}
function curate(request, requestFolder = process.cwd(), inspect = false,
  snapshot?: ReturnType<typeof readCollection>,
  mappingSnapshot?: import('./types.ts').IdentityReviewState) {
  object(request, ['schemaVersion', 'dataClass', 'collection', 'mapping', 'output', 'expectedRevision',
    'mappingDigest', 'reason', 'operations'], 'request');
  requireValue(request.schemaVersion === 1 && request.dataClass === 'synthetic',
    'Private curated content is disabled; only schemaVersion 1 synthetic requests are supported.', 'private_collection_disabled');
  requireValue(mappingSnapshot === undefined || inspect, 'A frozen mapping is only supported for curated inspection.');
  const mapping = review({
    schemaVersion: 1, dataClass: request.dataClass, collection: request.collection,
    output: text(request.mapping, 'mapping directory')
  }, requestFolder, true, snapshot, mappingSnapshot);
  requireValue(mapping.revision > 0, 'Register canonical people and households with identity review first.');
  const binding = { revision: mapping.revision, view: mapping.view };
  const mappingDigest = hashJSON(binding);
  const output = outputLocation(path.resolve(requestFolder, text(request.output, 'output')));
  const initial: { records: CuratedRecords } = {
    records: { groups: {}, notes: {}, connections: {}, rhythms: {} }
  };
  return revisionedStore({
    output, name: 'curated', inspect, request, guard: requireValue,
    initial,
    shape: state => object(state, ['schemaVersion', 'dataClass', 'revision', 'records', 'history'], 'stored curation'),
    lockedMessage: 'Curated store is locked; verify the writer stopped before removing this exact lock.',
    unsafeMessage: 'Curated snapshot must not be a symbolic link.', storedMessage: 'Invalid stored curation.',
    revisionMessage: 'Curated revision changed; inspect again.'
  }, (state, update, file) => {
    validateRecords(state.records, mapping.view);
    const result = () => {
      const lastConfirmedConnections = new Map<string, string>();
      for (const connection of Object.values<Connection>(state.records.connections)) {
        for (const id of connection.households) {
          if (!lastConfirmedConnections.has(id) || connection.occurredOn > lastConfirmedConnections.get(id)) {
            lastConfirmedConnections.set(id, connection.occurredOn);
          }
        }
      }
      return {
        heading: 'Heartbeat curated relationships', file, revision: state.revision,
        mappingRevision: mapping.revision, mappingDigest, collectionDigest: mapping.collectionDigest,
        sources: mapping.sources, reconciliationRequired: mapping.reconciliationRequired,
        collisions: mapping.collisions, unresolvedTargets: mapping.unresolvedTargets, pendingTargets: mapping.pendingTargets,
        changedIdentityKeys: mapping.changedIdentityKeys, inactiveIdentityKeys: mapping.inactiveIdentityKeys,
        unassignedPersonIds: mapping.unassignedPersonIds, canonical: mapping.view,
        records: { ...state.records, rhythms: { ...state.records.rhythms,
          ...Object.fromEntries(Object.entries(mapping.view.directory?.monthRhythms ?? {}).map(([id, months]) =>
            [id, { intervalDays: null, intervalMonths: months, reason: 'Explicit calendar-month preference from the canonical Sheet.' }])) } },
        lastConfirmedConnections: Object.fromEntries(Object.keys(mapping.view.households).map(id => [
          id, lastConfirmedConnections.get(id) || null
        ])),
        exitCode: mapping.exitCode
      };
    };
    if (inspect) return result();
    update(() => {
      requireValue(request.mappingDigest === mappingDigest, 'Canonical mapping changed; inspect again.', 'mapping_conflict');
      text(request.reason, 'curation reason');
      requireValue(Array.isArray(request.operations) && request.operations.length > 0, 'Provide explicit curated operations.');
      const before = structuredClone(state.records);
      const capturedAt = new Date().toISOString();
      for (const operation of request.operations) {
        requireValue(operation && typeof operation === 'object', 'Invalid operation.');
        if (operation.type === 'group') {
          object(operation, ['type', 'id', 'label', 'households', 'people'], 'group operation');
          state.records.groups[identifier(operation.id)] = {
            label: operation.label, households: operation.households, people: operation.people
          };
        } else if (operation.type === 'note') {
          object(operation, ['type', 'id', 'originalText', 'encounteredOn', 'households', 'people'], 'note operation');
          const id = identifier(operation.id);
          requireValue(!Object.hasOwn(state.records.notes, id), 'Original notes are immutable; capture a new note with a new identifier.');
          state.records.notes[id] = {
            originalText: operation.originalText, capturedAt, encounteredOn: operation.encounteredOn,
            households: operation.households, people: operation.people
          };
        } else if (operation.type === 'connection') {
          object(operation, ['type', 'id', 'occurredOn', 'households', 'people', 'groupId', 'noteIds', 'context'], 'connection operation');
          const id = identifier(operation.id);
          requireValue(!Object.hasOwn(state.records.connections, id), 'Confirmed connections are append-only.');
          state.records.connections[id] = {
            occurredOn: operation.occurredOn, capturedAt, households: operation.households,
            people: operation.people, groupId: operation.groupId, noteIds: operation.noteIds, context: operation.context
          };
        } else if (operation.type === 'rhythm') {
          object(operation, ['type', 'household', 'intervalDays', 'reason'], 'rhythm operation');
          identifier(operation.household);
          requireValue(!Object.hasOwn(mapping.view.directory?.monthRhythms ?? {}, operation.household),
            'This rhythm is Sheet-managed; edit calendar months in the Sheet and refresh.');
          state.records.rhythms[operation.household] = { intervalDays: operation.intervalDays, reason: operation.reason };
        } else requireValue(false, 'Unknown curated operation; observations cannot confirm connections.');
        validateRecords(state.records, mapping.view);
      }
      requireValue(!isDeepStrictEqual(before, state.records), 'No curated changes.');
      return {
        capturedAt, reason: request.reason, mappingRevision: mapping.revision,
        mappingDigest, collectionDigest: mapping.collectionDigest, operations: structuredClone(request.operations)
      };
    });
    return result();
  });
}
export function main() {
  return runCLI(() => {
    const args = process.argv.slice(2);
    requireValue(args.length === 2 && ['--inspect', '--request'].includes(args[0]),
      'Usage: node --import tsx scripts\\contacts\\curated.ts --inspect <request.json> | --request <request.json>', 'invalid_arguments');
    const file = path.resolve(args[1]);
    const result = curate(readJSON(file), path.dirname(file), args[0] === '--inspect');
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return result.exitCode;
  }, error => {
    process.stderr.write(`Curated relationships failed [${error.code || 'unexpected_error'}]: ${error.message}\n`);
    return 1;
  });
}
if (require.main === module) main();

export { curate };
