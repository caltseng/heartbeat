import path from 'node:path';
import { canonical, CollectionError, createValidators, hash, hashJSON, instant, isDigest, isText, object, parseJSON, publishText,
  readPrivateJSON, requireValue } from '../core/lib.ts';
import { expandCollection } from '../core/collection-store.ts';
import { normalized } from '../core/identity.ts';
import type { CollectionState, CompactCollectionState, IdentityReviewState, MappingView } from '../core/types.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { friendshipTagKey, parseFriendshipTags } from '../model/sheet-tables.ts';
import { validateView } from '../review/identity-review.ts';
import { legacyIdentityId, stageLegacyCollection, validateCollection } from './legacy-collection.ts';
import { addScope, artifactPath, readInteractionStore, registerArtifact, validateRetention, writeInteractionStore,
  type Retention, type StoreLocation, type StoreTransaction } from './interaction-store.ts';

type LegacyKind = 'collection' | 'identity-review' | 'mapping-view' | 'decisions';
interface LegacySource {
  kind: LegacyKind;
  relativePath: string;
  digest: string;
}
interface StandaloneMapping {
  schemaVersion: 1;
  dataClass: 'synthetic';
  revision: number;
  collectionDigest: string;
  view: MappingView;
}
interface LegacyDecisions {
  schemaVersion: 1;
  dataClass: 'synthetic';
  entries: Record<string, string>;
}
type LegacyInput = LegacySource & (
  { kind: 'collection'; value: CollectionState | CompactCollectionState; expanded: CollectionState } |
  { kind: 'identity-review'; value: IdentityReviewState } |
  { kind: 'mapping-view'; value: StandaloneMapping } |
  { kind: 'decisions'; value: LegacyDecisions }
);
interface Migration extends StoreLocation, Retention {
  sources: readonly LegacySource[];
  projectMappingDigest?: string;
}
type MappingInput = Extract<LegacyInput, { kind: 'identity-review' | 'mapping-view' }>;

const REACH = 'heartbeat.reachOut.v1:synthetic:';
const DRAFT = 'heartbeat.friendshipTagDraft.v1:';
const SKIP = 'heartbeat.friendshipTagSkip.v1:';
const GRAPH = 'heartbeat.chartEdits.v1';
const MAX_LEGACY_BYTES = 128 * 1024 * 1024;
const { date, list, text } = createValidators(requireValue);

function dictionary(value: unknown): asserts value is Record<string, unknown> {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value),
    'Expected a legacy JSON dictionary.', 'invalid_legacy_store');
}

function reviewTextList(value: unknown, label: string, minimum = 0) {
  requireValue(list(value, label, minimum).every(isText), `Expected nonempty text entries in ${label}.`, 'invalid_legacy_store');
}

function validateReviewOperations(operations: unknown) {
  requireValue(Array.isArray(operations), 'Invalid legacy review operations.', 'invalid_legacy_store');
  for (const operation of operations as unknown[]) {
    dictionary(operation);
    switch (operation.type) {
      case 'sheet':
        object(operation, ['type', 'file', 'inputDigest'], 'legacy Sheet operation');
        text(operation.file, 'Sheet snapshot');
        requireValue(isDigest(operation.inputDigest), 'Invalid legacy Sheet operation digest.', 'invalid_legacy_store');
        break;
      case 'assign':
        object(operation, ['type', 'identityKey', 'personId'], 'legacy assignment');
        text(operation.identityKey, 'assigned identity');
        text(operation.personId, 'assigned person');
        break;
      case 'refresh':
        object(operation, ['type', 'identityKeys'], 'legacy identity refresh');
        reviewTextList(operation.identityKeys, 'refresh identities', 1);
        break;
      case 'merge':
        object(operation, ['type', 'people', 'into', 'evidence'], 'legacy merge');
        reviewTextList(operation.people, 'merge people', 2);
        text(operation.into, 'merge destination');
        requireValue(Array.isArray(operation.evidence) && operation.evidence.length > 0,
          'Invalid legacy merge evidence.', 'invalid_legacy_store');
        for (const evidence of operation.evidence as unknown[]) {
          object(evidence, ['kind', 'identityKeys', 'reference'], 'legacy merge evidence');
          reviewTextList(evidence.identityKeys, 'merge evidence identities', 2);
          requireValue(evidence.kind === 'provider' ? isText(evidence.reference) :
            (evidence.kind === 'email' || evidence.kind === 'phone') && evidence.reference === undefined,
          'Invalid legacy merge evidence.', 'invalid_legacy_store');
        }
        break;
      case 'split':
        object(operation, ['type', 'from', 'into', 'identityKeys'], 'legacy split');
        text(operation.from, 'split source');
        text(operation.into, 'split destination');
        reviewTextList(operation.identityKeys, 'split identities', 1);
        break;
      case 'household':
        object(operation, ['type', 'id', 'label', 'people'], 'legacy household');
        text(operation.id, 'household ID');
        text(operation.label, 'household label');
        reviewTextList(operation.people, 'household people');
        break;
      case 'undo':
        object(operation, ['type', 'revision'], 'legacy undo');
        requireValue(typeof operation.revision === 'number' && Number.isSafeInteger(operation.revision) && operation.revision > 0,
          'Invalid legacy undo revision.', 'invalid_legacy_store');
        break;
      default:
        throw new CollectionError('invalid_legacy_store', 'Unknown legacy review operation.');
    }
  }
}

function validateLegacyView(view: MappingView, retained: Set<string>) {
  validateView(view, {}, retained);
  requireValue(Object.values(view.assignments).every(isText) &&
    Object.values(view.people).every(person => person.mergedInto === null || isText(person.mergedInto)) &&
    Object.values(view.households).every(household => household.people.every(isText)),
  'Invalid legacy mapping target IDs.', 'invalid_legacy_store');
}

function validateMapping(value: IdentityReviewState | StandaloneMapping, history: boolean) {
  object(value, ['schemaVersion', 'dataClass', 'revision', 'collectionDigest', 'view',
    ...(history ? ['identityDigests', 'inactiveIdentityKeys', 'history'] : [])], 'legacy mapping');
  requireValue(Number.isSafeInteger(value.revision) && value.revision >= 0 &&
    (isDigest(value.collectionDigest) || (history && value.revision === 0 && value.collectionDigest === null)),
  'Invalid legacy mapping revision or collection digest.', 'invalid_legacy_store');
  dictionary(value.view);
  dictionary(value.view.assignments);
  if ('history' in value) {
    requireValue(Array.isArray(value.history) && value.history.length === value.revision &&
      Array.isArray(value.inactiveIdentityKeys), 'Invalid ordered identity review history.', 'invalid_legacy_store');
    dictionary(value.identityDigests);
    requireValue(Object.values(value.identityDigests).every(isDigest) &&
      value.inactiveIdentityKeys.every(key => isText(key) && Object.hasOwn(value.view.assignments, key)),
    'Invalid legacy identity fingerprints or inactive keys.', 'invalid_legacy_store');
    const retained = new Set(Object.keys(value.identityDigests));
    validateLegacyView(value.view, retained);
    for (const [index, entry] of value.history.entries()) {
      object(entry, ['revision', 'before', 'after', 'collectionDigest', 'reviewedAt', 'reason', 'inactiveIdentityKeys', 'operations'],
        'legacy identity history');
      requireValue(entry.revision === index + 1 && isDigest(entry.collectionDigest),
        'Invalid review history revision or digest.', 'invalid_legacy_store');
      if (entry.reason !== undefined) text(entry.reason, 'legacy review reason');
      if (entry.reviewedAt !== undefined) instant(entry.reviewedAt, 'legacy review time');
      if (entry.inactiveIdentityKeys !== undefined) reviewTextList(entry.inactiveIdentityKeys, 'inactive legacy identities');
      if (entry.operations !== undefined) validateReviewOperations(entry.operations);
      validateLegacyView(entry.before, retained);
      if (entry.after !== undefined) validateLegacyView(entry.after as MappingView, retained);
    }
  } else {
    requireValue(!history, 'Legacy identity review is missing its history.', 'invalid_legacy_store');
    validateLegacyView(value.view, new Set(Object.keys(value.view.assignments)));
  }
}

function decodeFixture(raw: string): unknown {
  return parseJSON(raw, () => new CollectionError('invalid_legacy_decision', 'Invalid legacy decision JSON.'));
}

function stageDecisions(tx: StoreTransaction, input: LegacyDecisions, scopeId: string) {
  object(input, ['schemaVersion', 'dataClass', 'entries'], 'legacy decision fixture');
  dictionary(input.entries);
  for (const [key, raw] of Object.entries(input.entries)) {
    requireValue(typeof raw === 'string', 'Legacy browser values must retain their original serialized form.');
    if (key.startsWith(REACH) && key.length > REACH.length) {
      const value = decodeFixture(raw);
      object(value, ['kind', 'on', 'until'], 'legacy outreach decision');
      requireValue(value.kind === 'snoozed' || value.kind === 'reached-out', 'Unsupported legacy outreach decision.');
      date(value.on); date(value.until);
      requireValue(typeof value.on === 'string' && typeof value.until === 'string' && value.until > value.on,
        'Legacy decision end must follow the effective day.');
      const operation = hashJSON(['heartbeat-legacy-outreach-v1', key, canonical(value)]);
      tx.prepare(`INSERT INTO outreach_decisions(operation_id,scope_id,target_kind,action,effective_on,until_on,
        timezone_basis,legacy_key,legacy_namespace,legacy_value_json) VALUES(?,?,'orphan',?,?,?,'legacy/unknown',?,?,?)
        ON CONFLICT(operation_id) DO NOTHING`).run(operation, scopeId, value.kind === 'snoozed' ? 'snooze' : 'reached_out',
        value.on, value.until, key, REACH, raw);
      continue;
    }
    if (key === GRAPH) {
      const value = decodeFixture(raw);
      object(value, ['hide', 'show', 'combine', 'business', 'person', 'lines'], 'legacy graph preferences');
      for (const field of ['hide', 'show', 'business', 'person'] as const) {
        const tags = value[field];
        requireValue(tags === undefined || Array.isArray(tags) && tags.every(isText), 'Invalid legacy graph tags.');
      }
      requireValue(Array.isArray(value.combine) && value.combine.every(pair => Array.isArray(pair) &&
        pair.length === 2 && pair.every(isText)), 'Invalid legacy graph display combinations.');
      if (value.lines !== undefined) {
        object(value.lines, ['direct', 'text', 'group'], 'legacy graph line preferences');
        requireValue(Object.values(value.lines).every(field => typeof field === 'boolean'), 'Invalid graph line choice.');
      }
      tx.prepare(`INSERT INTO graph_preferences(id,scope_id,namespace,legacy_key,preference_json,disposition)
        VALUES(?,?,'legacy-global/unknown',?,?,'unresolved') ON CONFLICT(id) DO NOTHING`)
        .run(hashJSON([key, canonical(value)]), scopeId, key, raw);
      continue;
    }
    const prefix = key.startsWith(DRAFT) ? DRAFT : key.startsWith(SKIP) ? SKIP : null;
    requireValue(prefix, 'Unsupported legacy decision key.', 'invalid_legacy_decision');
    const parts = decodeFixture(key.slice(prefix.length));
    requireValue(Array.isArray(parts) && parts.length === 3 && parts.every(isText), 'Invalid workbook/tab/person draft identity.');
    const [workbook, tab, person] = parts;
    if (prefix === SKIP) {
      requireValue(raw === '1', 'Invalid legacy skip state.');
      tx.prepare(`INSERT INTO tag_draft_skips(legacy_namespace,legacy_key,scope_id,workbook_id,tab_id,legacy_person_id)
        VALUES(?,?,?,?,?,?) ON CONFLICT(legacy_namespace,legacy_key) DO NOTHING`).run(prefix, key, scopeId, workbook, tab, person);
    } else {
      const value = decodeFixture(raw);
      object(value, ['base', 'tags', 'editedAt', 'exportedAt'], 'legacy tag draft');
      requireValue(Array.isArray(value.base) && Array.isArray(value.tags), 'Invalid legacy tag draft selection.');
      parseFriendshipTags(value.base); parseFriendshipTags(value.tags);
      requireValue([value.editedAt, value.exportedAt].every(time => time == null || typeof time === 'string'),
        'Invalid legacy tag draft timestamps.');
      tx.prepare(`INSERT INTO curated_edit_proposals(id,scope_id,legacy_namespace,legacy_key,workbook_id,tab_id,legacy_person_id,
        field,proposed_json,status) VALUES(?,?,?,?,?,?,?,'tags',?,'orphan') ON CONFLICT(id) DO NOTHING`)
        .run(hashJSON([key, canonical(value)]), scopeId, prefix, key, workbook, tab, person, raw);
    }
  }
}

function load(source: LegacySource, request: Migration): LegacyInput {
  requireValue(isDigest(source.digest) && /[.]json$/i.test(source.relativePath), 'Expected a digest-pinned legacy JSON input.');
  const file = artifactPath(request, source.relativePath);
  const data = readPrivateJSON(file, 'synthetic', 'Legacy store input', MAX_LEGACY_BYTES, 'Expected a bounded legacy JSON input.');
  requireValue(data.inputDigest === source.digest, 'Legacy input does not match its original byte digest.', 'legacy_digest_mismatch');
  requireValue(path.basename(file) === `heartbeat-original-${source.digest}.json`,
    'Stage the exact original bytes at a digest-addressed path before migration.', 'legacy_original_not_pinned');
  const raw: unknown = data.value;
  dictionary(raw);
  requireSyntheticV2(raw.dataClass);
  requireValue(raw.schemaVersion === 1, 'Unsupported legacy JSON schema.', 'invalid_legacy_store');
  switch (source.kind) {
    case 'collection': {
      const value: CollectionState | CompactCollectionState = data.value;
      return { ...source, kind: source.kind, value, expanded: validateCollection(value) };
    }
    case 'identity-review':
    case 'mapping-view': {
      const value: IdentityReviewState | StandaloneMapping = data.value;
      validateMapping(value, source.kind === 'identity-review');
      return source.kind === 'identity-review' ? { ...source, kind: source.kind, value: value as IdentityReviewState } :
        { ...source, kind: source.kind, value: value as StandaloneMapping };
    }
    case 'decisions': return { ...source, kind: source.kind, value: data.value };
    default: throw new CollectionError('invalid_legacy_store', 'Unsupported legacy store input kind.');
  }
}

function projectMapping(tx: StoreTransaction, input: MappingInput) {
  const { view, collectionDigest } = input.value;
  const { directory } = view;
  const scopeId = `legacy-directory-${input.digest}`;
  if (tx.prepare('SELECT 1 FROM privacy_scopes WHERE id=?').get(scopeId)) return;
  const projected = tx.prepare(`SELECT id FROM people UNION ALL SELECT id FROM households
    UNION ALL SELECT id FROM directory_snapshots LIMIT 1`).get();
  requireValue(!projected, 'Legacy projection cannot replace an existing canonical directory.', 'store_directory_conflict');
  addScope(tx, scopeId, 'directory');
  const snapshot = directory ? `legacy-sheet-${directory.inputDigest}` : null;
  if (directory) tx.prepare(`INSERT INTO directory_snapshots(id,scope_id,workbook_id,contract_version,
    source_digest,applied_generation) VALUES(?,?,?,1,?,?)`).run(snapshot, scopeId, directory.spreadsheetId,
    directory.inputDigest, tx.metadata.generation + 1);
  const household = tx.prepare('INSERT INTO households(id,scope_id,snapshot_id,label,interval_months) VALUES(?,?,?,?,?)');
  const person = tx.prepare('INSERT INTO people(id,scope_id,snapshot_id,name,household_id,is_self) VALUES(?,?,?,?,?,?)');
  const alias = tx.prepare('INSERT INTO person_aliases(alias_id,scope_id,person_id,mapping_id) VALUES(?,?,?,?)');
  const method = tx.prepare(`INSERT INTO contact_methods(id,scope_id,snapshot_id,person_id,kind,raw_value,normalized_key,is_primary)
    VALUES(?,?,?,?,?,?,?,0)`);
  const tag = tx.prepare(`INSERT INTO person_tags(person_id,position,scope_id,explicit_label,normalized_key) VALUES(?,?,?,?,?)`);
  const households = new Map<string, string>();
  for (const [id, value] of Object.entries(view.households)) {
    household.run(id, scopeId, snapshot, value.label, directory?.monthRhythms[id] ?? null);
    for (const member of value.people) households.set(member, id);
  }
  for (const [id, value] of Object.entries(view.people)) {
    if (value.mergedInto !== null) continue;
    const profile = directory?.profiles[id];
    person.run(id, scopeId, snapshot, profile?.displayName ?? null, households.get(id) ?? null,
      profile ? Number(profile.isSelf) : null);
    profile?.addresses.forEach(({ type, value: raw }, index) =>
      method.run(hashJSON(['legacy-method-v1', id, type, raw, index]), scopeId, snapshot, id, type, raw, normalized(type, raw)));
    profile?.friendshipTags?.forEach((label, index) => tag.run(id, index, scopeId, label, friendshipTagKey(label)));
  }
  for (const [id, value] of Object.entries(view.people)) {
    if (value.mergedInto !== null) alias.run(id, scopeId, value.mergedInto, input.digest);
  }
  const inactive = new Set('inactiveIdentityKeys' in input.value ? input.value.inactiveIdentityKeys : []);
  const assignments = Object.entries(view.assignments).filter(([key]) => !inactive.has(key));
  if (!assignments.length) return;
  const missing = 'Active reviewed bindings require the exact digest-pinned collection and identity.';
  requireValue(isDigest(collectionDigest), missing, 'legacy_binding_input_missing');
  const receipt = readRetainedInput(tx, collectionDigest);
  requireValue(receipt?.kind === 'collection', missing, 'legacy_binding_input_missing');
  const collection = expandCollection(readLegacyCollection(tx, collectionDigest, receipt.metadata_json));
  const projection = collection.reconciliation;
  requireValue(projection, missing, 'legacy_binding_input_missing');
  const collisions = new Set(projection.collisions.map(row => row.key));
  const binding = tx.prepare(`INSERT INTO identity_bindings(id,scope_id,identity_id,person_id,mapping_id,review_ref)
    SELECT ?,r.scope_id,s.id,?,?,? FROM source_identities s
    JOIN legacy_records r ON r.record_key=? AND r.input_digest=? WHERE s.id=?`);
  for (const [key, id] of assignments) {
    if (!Object.hasOwn(collection.records, key) || collisions.has(key)) continue;
    const row = projection.records[key];
    requireValue(row?.record?.type === 'identity', missing, 'legacy_binding_input_missing');
    if (row.record.deleted || row.deletedBy?.length > 0) continue;
    const saved = binding.run(hashJSON([input.digest, key]), id, input.digest, input.digest,
      key, collectionDigest, legacyIdentityId(key));
    requireValue(saved.changes === 1, missing, 'legacy_binding_input_missing');
  }
}

function saveInput(tx: StoreTransaction, input: LegacyInput, request: Migration, project: boolean) {
  const scopeId = `legacy-${input.digest}`;
  const saved = tx.prepare<[string], { kind: LegacyKind; imported_generation: number }>(
    'SELECT kind, imported_generation FROM legacy_inputs WHERE digest=?').get(input.digest);
  requireValue(!saved || saved.kind === input.kind, 'Legacy digest was registered with a different input kind.');
  if (!saved) {
    const collection = input.kind === 'collection' ? stageLegacyCollection(tx, input.expanded, input.digest, request) : null;
    const dependencies = collection?.dependencies ?? [];
    if (input.kind === 'identity-review' || input.kind === 'mapping-view') {
      const digests = new Set([input.value.collectionDigest, ...('history' in input.value ?
        input.value.history.map(row => row.collectionDigest) : [])]);
      const source = tx.prepare<[string], { scope_id: string }>(`SELECT scope_id FROM legacy_inputs WHERE digest=? AND kind='collection'`);
      for (const digest of digests) {
        const registered = isDigest(digest) ? source.get(digest) : undefined;
        if (registered) dependencies.push(registered.scope_id);
      }
    }
    addScope(tx, scopeId, input.kind === 'decisions' ? 'decision' : 'generation', dependencies);
    const insert = tx.prepare('INSERT INTO legacy_inputs VALUES(?,?,?,?,?,?)');
    const generation = tx.metadata.generation + 1;
    const canonicalDigest = hashJSON(canonical(input.value));
    if (input.kind === 'collection') {
      const { records, reconciliation, ...rest } = input.value;
      const metadata = { ...rest, ...(reconciliation ? { reconciliation: { ...reconciliation, records: undefined } } : {}) };
      insert.run(input.digest, scopeId, input.kind, JSON.stringify(metadata), generation, canonicalDigest);
      const write = tx.prepare(`INSERT INTO legacy_records VALUES(?,?,?,?)`);
      for (const [key, entry] of Object.entries(records)) write.run(input.digest, key, collection.scopes.get(key), JSON.stringify(entry));
      const reconcile = tx.prepare(`INSERT INTO legacy_reconciliation VALUES(?,?,?,?)`);
      for (const [key, row] of Object.entries(reconciliation?.records ?? {}))
        reconcile.run(input.digest, key, collection.scopes.get(key), JSON.stringify(row));
      tx.prepare(`INSERT OR IGNORE INTO privacy_scope_support(scope_id,support_id)
        SELECT scope_id,? FROM mapping_revisions WHERE collection_digest=?
        UNION SELECT scope_id,? FROM identity_review_history WHERE collection_digest=?`)
        .run(scopeId, input.digest, scopeId, input.digest);
    } else if (input.kind === 'decisions') {
      insert.run(input.digest, scopeId, input.kind, JSON.stringify(input.value), generation, canonicalDigest);
      stageDecisions(tx, input.value, scopeId);
    } else {
      const { view, ...rest } = input.value;
      const { history, ...metadata } = { ...rest, history: 'history' in rest ? rest.history : undefined };
      insert.run(input.digest, scopeId, input.kind, JSON.stringify(metadata), generation, canonicalDigest);
      tx.prepare(`INSERT INTO mapping_revisions(id,scope_id,revision,collection_digest,input_digest,view_json)
        VALUES(?,?,?,?,?,?)`).run(input.digest, scopeId, input.value.revision, input.value.collectionDigest, input.digest, JSON.stringify(view));
      const write = tx.prepare(`INSERT INTO identity_review_history VALUES(?,?,?,?,?,?)`);
      for (const row of history ?? []) write.run(input.digest, row.revision, scopeId,
        row.collectionDigest ?? null, row.reviewedAt ?? null, JSON.stringify(row));
    }
  }
  if (project && (input.kind === 'identity-review' || input.kind === 'mapping-view')) projectMapping(tx, input);
  const original = tx.prepare<[string], { digest: string }>(
    'SELECT digest FROM private_artifacts WHERE relative_path=?').get(input.relativePath);
  requireValue(!original || original.digest === input.digest, 'Registered original path now references different bytes.', 'legacy_digest_mismatch');
  if (!original) registerArtifact(tx, { id: hashJSON(['legacy-original', input.relativePath]), scopeId,
    kind: input.kind === 'decisions' ? 'decision-recovery' : 'original', relativePath: input.relativePath, digest: input.digest,
    generation: saved?.imported_generation ?? tx.metadata.generation + 1, disposition: 'retained',
    retentionBasis: request.retentionBasis, expiresAt: request.expiresAt });
}

export function migrateLegacy(request: Migration): string[] {
  requireSyntheticV2(request?.dataClass);
  validateRetention(request);
  requireValue(request.expiresAt > new Date().toISOString(), 'Legacy import retention has expired.', 'store_expired_import');
  readInteractionStore(request, tx => tx.metadata);
  requireValue(Array.isArray(request.sources) && request.sources.length > 0 && request.sources.length <= 32,
    'Supply a bounded list of pinned legacy sources.');
  const inputs = request.sources.map(source => load(source, request));
  const mappings = inputs.filter((input): input is MappingInput => input.kind === 'identity-review' || input.kind === 'mapping-view');
  const project = request.projectMappingDigest ?? (mappings.length === 1 ? mappings[0].digest : undefined);
  requireValue((mappings.length <= 1 && !project) || mappings.some(input => input.digest === project),
    'Select the current mapping explicitly when migrating multiple mapping inputs.');
  return writeInteractionStore(request, tx => {
    for (const input of inputs.filter(item => item.kind === 'collection')) saveInput(tx, input, request, false);
    for (const input of inputs.filter(item => item.kind !== 'collection')) saveInput(tx, input, request, input.digest === project);
    return inputs.map(input => input.digest);
  });
}

function readRetainedInput(tx: StoreTransaction, digest: string) {
  return tx.prepare<[string, string], { kind: LegacyKind; metadata_json: string; canonical_digest: string }>(
    `SELECT kind,metadata_json,canonical_digest FROM legacy_inputs i WHERE digest=? AND EXISTS(
      SELECT 1 FROM private_artifacts a WHERE a.scope_id=i.scope_id AND a.digest=i.digest
      AND a.disposition='retained' AND a.expires_at>?)`).get(digest, new Date().toISOString());
}

function readLegacyCollection(tx: StoreTransaction, digest: string, metadata: string): CollectionState | CompactCollectionState {
  const value: CollectionState | CompactCollectionState = JSON.parse(metadata);
  const records = Object.fromEntries(tx.prepare<[string], { record_key: string; record_json: string }>(
    'SELECT record_key,record_json FROM legacy_records WHERE input_digest=?').all(digest)
    .map(row => [row.record_key, JSON.parse(row.record_json)]));
  value.records = records;
  if (value.reconciliation) value.reconciliation.records = Object.fromEntries(
    tx.prepare<[string], { record_key: string; reference_json: string }>(
      'SELECT record_key,reference_json FROM legacy_reconciliation WHERE input_digest=?').all(digest)
      .map(row => [row.record_key, JSON.parse(row.reference_json)]));
  return value;
}

function legacyExport(tx: StoreTransaction, digest: string): unknown {
  requireValue(isDigest(digest), 'Expected a legacy input byte digest.');
  const input = readRetainedInput(tx, digest);
  requireValue(input, 'Legacy input is not registered or has expired.', 'legacy_input_missing');
  const value = input.kind === 'collection' ? readLegacyCollection(tx, digest, input.metadata_json) : JSON.parse(input.metadata_json);
  if (input.kind === 'identity-review' || input.kind === 'mapping-view') {
    const revision = tx.prepare<[string], { view_json: string }>(
      'SELECT view_json FROM mapping_revisions WHERE input_digest=?').get(digest);
    requireValue(revision, 'Legacy mapping projection is missing.', 'store_integrity_failure');
    value.view = JSON.parse(revision.view_json);
    if (input.kind === 'identity-review') value.history = tx.prepare<[string], { entry_json: string }>(
      'SELECT entry_json FROM identity_review_history WHERE mapping_id=? ORDER BY revision').all(digest)
      .map(row => JSON.parse(row.entry_json));
  }
  const result = canonical(value);
  requireValue(hashJSON(result) === input.canonical_digest,
    'Legacy compatibility state is incomplete or changed.', 'store_integrity_failure');
  return result;
}

export function exportLegacy(location: StoreLocation, digest: string): unknown {
  return readInteractionStore(location, tx => legacyExport(tx, digest));
}

export function saveLegacyExport(location: StoreLocation, receipt: Retention & { inputDigest: string; id: string }): void {
  requireSyntheticV2(location?.dataClass);
  requireValue(/^[A-Za-z0-9_-]+$/.test(receipt.id), 'Invalid export ID.', 'invalid_artifact');
  const name = `heartbeat-export-${receipt.id}.json`;
  const file = artifactPath(location, name, true);
  const { inputDigest } = receipt;
  const content = writeInteractionStore(location, tx => {
    const text = JSON.stringify(legacyExport(tx, inputDigest)) + '\n';
    const artifact = { ...receipt, id: name, relativePath: name, generation: tx.metadata.generation, digest: hash(text),
      scopeId: `legacy-${inputDigest}`, kind: 'compatibility-export', disposition: 'pending' } as const;
    registerArtifact(tx, artifact);
    return text;
  });
  writeInteractionStore(location, tx => {
    const expected = tx.prepare(`SELECT 1 FROM private_artifacts WHERE id=? AND disposition='pending' AND expires_at>?`)
      .get(name, new Date().toISOString());
    requireValue(expected && JSON.stringify(legacyExport(tx, inputDigest)) + '\n' === content,
      'Legacy state changed before export.', 'store_export_conflict');
    publishText(file, content);
    tx.prepare(`UPDATE private_artifacts SET disposition='retained' WHERE id=? AND disposition='pending'`)
      .run(name);
  });
}
