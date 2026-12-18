import { isDeepStrictEqual } from 'node:util';
import { expandCollection } from '../core/collection-store.ts';
import { hashJSON, instant, isDigest, isText, object, requireValue, SOURCES, versions } from '../core/lib.ts';
import type { CollectionState, CompactCollectionState, RecordEntry, SourceRecord } from '../core/types.ts';
import { addScope, type Retention, type StoreTransaction } from './interaction-store.ts';

const HEADER_FIELDS = ['schemaVersion', 'dataClass', 'recordStorage', 'records', 'reconciliation',
  'checkpoints', 'manifest', 'history', 'overlapReviews', 'textArchives', 'whatsappArchives', 'operations'];
const COMMON = ['type', 'idKind'];
const RECORD_FIELDS: Record<string, readonly string[]> = {
  identity: ['isSelf', 'displayName', 'addresses', 'deleted'],
  thread: ['kind', 'title', 'deleted'],
  membership: ['threadKey', 'identityKey', 'validFrom', 'validUntil'],
  event: ['threadKey', 'senderKey', 'timestamp', 'channel', 'eventType', 'recipients', 'classification', 'targetKey'],
  threadCoverage: ['threadKey', 'start', 'end', 'completeness', 'basis', 'kind']
};
const NULLABLE_TEXT = ['validFrom', 'validUntil', 'senderKey', 'senderId', 'start', 'end'];
const NESTED_RECORD = ['addresses', 'recipients', 'revision'];
const COVERAGE_KINDS = ['identity-snapshot', 'activity-interval'];
const ORIGINAL_FIELDS: Record<string, readonly string[]> = {
  identity: ['id', 'idKind', 'revision', 'isSelf', 'displayName', 'addresses', 'deleted'],
  thread: ['id', 'idKind', 'revision', 'kind', 'title', 'deleted'],
  membership: ['threadId', 'identityId', 'validFrom', 'validUntil'],
  event: ['id', 'idKind', 'revision', 'threadId', 'senderId', 'timestamp', 'channel', 'eventType', 'recipients',
    'classification', 'targetId'],
  threadCoverage: ['threadId', 'start', 'end', 'completeness', 'basis']
};

function tuple(key: string) {
  let parts: unknown;
  try { parts = JSON.parse(key); }
  catch { requireValue(false, 'Invalid legacy source key.', 'invalid_legacy_store'); }
  requireValue(Array.isArray(parts) && parts.length === 4 && parts.every(isText) &&
    SOURCES.includes(parts[0]) && Object.hasOwn(RECORD_FIELDS, parts[2]) && JSON.stringify(parts) === key,
  'Invalid legacy source key.', 'invalid_legacy_store');
  const [platform, account, type, nativeKey] = parts as [string, string, string, string];
  return { platform, account, type, nativeKey };
}

function validateRecord(record: SourceRecord, type: string) {
  validateRecordMetadata(record, [...COMMON, ...RECORD_FIELDS[type]], 'legacy record', 'identityKey');
  requireValue(record.type === type, 'Legacy record namespace conflicts with its type.', 'invalid_legacy_store');
  if (type === 'identity') requireValue(typeof record.isSelf === 'boolean', 'Legacy identity lacks explicit self evidence.');
  if (type === 'threadCoverage') validateCoverageKind(record.kind);
  if (type === 'event') {
    instant(record.timestamp, 'Legacy event');
    requireValue(isText(record.eventType) && isText(record.threadKey) && Array.isArray(record.recipients),
      'Invalid legacy event.');
  }
}

function validateCoverageKind(kind: unknown) {
  requireValue(kind === undefined || isText(kind) && COVERAGE_KINDS.includes(kind),
    'Invalid legacy coverage kind.', 'invalid_legacy_store');
}

function validateRecordMetadata(value: unknown, allowed: readonly string[], label: string,
  identity: string): asserts value is Record<string, unknown> {
  object(value, allowed, label);
  for (const [field, child] of Object.entries(value)) {
    if (NESTED_RECORD.includes(field)) continue;
    requireValue(field === 'isSelf' || field === 'deleted' ? typeof child === 'boolean' :
      isText(child) || child === null && NULLABLE_TEXT.includes(field),
    'Invalid legacy record field value.', 'invalid_legacy_store');
  }
  for (const [children, fields] of [[value.addresses, ['type', 'value']], [value.recipients, [identity, 'role']]] as const) {
    if (children === undefined) continue;
    requireValue(Array.isArray(children), 'Invalid nested legacy record.');
    for (const child of children) {
      object(child, fields, 'legacy record metadata');
      requireValue(fields.every(field => isText(child[field])), 'Invalid nested legacy record.');
    }
  }
  if (value.revision !== undefined) {
    object(value.revision, ['id', 'supersedes'], 'legacy record revision');
    const { id, supersedes } = value.revision;
    requireValue(isText(id) && (supersedes === null || isText(supersedes) ||
      Array.isArray(supersedes) && supersedes.length > 0 && supersedes.every(isText)),
    'Invalid legacy record revision.', 'invalid_legacy_store');
  }
}

function scalarMetadata(value: unknown, fields: readonly string[], label: string,
  nested: readonly string[] = []): asserts value is Record<string, unknown> {
  object(value, fields, label);
  requireValue(Object.entries(value).every(([key, child]) => nested.includes(key) || child === null ||
    ['boolean', 'number', 'string'].includes(typeof child)), 'Legacy metadata has unsupported nested fields.', 'invalid_legacy_store');
}

function metadataList(value: unknown, label: string): unknown[] {
  requireValue(Array.isArray(value), `Expected a legacy ${label} list.`, 'invalid_legacy_store');
  return value;
}

function metadataTextList(value: unknown, label: string) {
  requireValue(metadataList(value, label).every(isText), `Expected legacy ${label} text.`, 'invalid_legacy_store');
}

function validateSourceReport(value: unknown) {
  const nested = ['error', 'upstreamErrors', 'coverage', 'lastKnownCoverage', 'threadCoverage'];
  const coverage = ['start', 'end', 'completeness', 'basis', 'kind'];
  scalarMetadata(value, ['source', 'account', 'connector', 'status', 'retrievedAt', 'observedOnly', 'reason',
    'lastKnownStatus', 'persistedPages', 'duplicateRecords', 'paginationComplete', 'nextCursor', 'threadCoverageMode',
    'transport', ...nested], 'legacy source report', nested);
  requireValue(isText(value.source) && SOURCES.includes(value.source) && isText(value.account),
    'Invalid legacy report account scope.', 'invalid_legacy_store');
  if (value.error != null) scalarMetadata(value.error, ['code', 'message'], 'legacy source error');
  if (value.upstreamErrors !== undefined) {
    for (const error of metadataList(value.upstreamErrors, 'upstream error')) {
      scalarMetadata(error, ['code', 'retryable'], 'legacy upstream error');
    }
  }
  for (const field of ['coverage', 'lastKnownCoverage'] as const) {
    const row = value[field];
    if (row != null) {
      scalarMetadata(row, coverage, 'legacy source coverage');
      validateCoverageKind(row.kind);
    }
  }
  if (value.threadCoverage !== undefined) {
    for (const row of metadataList(value.threadCoverage, 'thread coverage')) {
      validateRecordMetadata(row, ['type', ...RECORD_FIELDS.threadCoverage], 'legacy per-thread coverage', 'identityKey');
      requireValue(row.type === 'threadCoverage', 'Invalid legacy per-thread coverage.', 'invalid_legacy_store');
      validateCoverageKind(row.kind);
    }
  }
}

function validateHeader(raw: CollectionState | CompactCollectionState) {
  const entryFields = ['collectedAt', 'period', 'status', 'sources'];
  const nested = ['period', 'sources', 'unresolvedIdentityKeys', 'limitations'];
  for (const entry of raw.manifest ? [...raw.history, raw.manifest] : raw.history) {
    const manifest = entry === raw.manifest;
    scalarMetadata(entry, manifest ? [...entryFields, 'schemaVersion', 'dataClass', 'identityMappingRevision',
      'reconciliationRequired', 'unresolvedIdentityKeys', 'limitations'] : entryFields, 'legacy collection history', nested);
    if (entry.period != null) scalarMetadata(entry.period,
      ['preset', 'timeZone', 'start', 'end', 'asOf', 'bounds', 'currentDayPartial'], 'legacy collection period');
    for (const report of metadataList(entry.sources, 'source report')) validateSourceReport(report);
  }
  if (raw.manifest) {
    requireValue(raw.manifest.dataClass === 'synthetic', 'Legacy collection manifest has a mismatched class.', 'invalid_legacy_store');
    metadataTextList(raw.manifest.unresolvedIdentityKeys, 'unresolved identity keys');
    metadataTextList(raw.manifest.limitations, 'limitations');
  }
  for (const value of Object.values(raw.checkpoints)) {
    scalarMetadata(value, ['periodSignature', 'nextCursor', 'finished'], 'legacy checkpoint');
  }
  for (const review of metadataList(raw.overlapReviews ?? [], 'overlap review')) {
    scalarMetadata(review, ['revision', 'reviewedAt', 'basis', 'mappings'], 'legacy overlap review', ['mappings']);
    for (const row of metadataList(review.mappings, 'overlap mapping')) {
      scalarMetadata(row, ['source', 'account', 'connector', 'type', 'id', 'targetId'], 'legacy overlap mapping');
    }
  }
  for (const archives of [raw.textArchives, raw.whatsappArchives]) {
    if (archives === undefined) continue;
    requireValue(archives && typeof archives === 'object' && !Array.isArray(archives), 'Invalid legacy archive references.');
    for (const snapshot of Object.values(archives)) {
      scalarMetadata(snapshot, ['profile', 'archiveRef', 'sha256', 'ledgerDigest', 'threadId', 'metadataDigest'], 'legacy archive reference');
    }
  }
  if (raw.operations !== undefined) {
    scalarMetadata(raw.operations, ['schemaVersion', 'asOf', 'cutoff', 'deletedThrough', 'pendingArtifacts'],
      'legacy operation state', ['pendingArtifacts']);
    requireValue(raw.operations.pendingArtifacts === undefined, 'Finish interrupted legacy purge before migration.', 'recovery_required');
  }
}

export function validateCollection(raw: CollectionState | CompactCollectionState): CollectionState {
  object(raw, HEADER_FIELDS, 'legacy collection');
  requireValue(raw.schemaVersion === 1 && (raw.recordStorage === undefined || raw.recordStorage === 'revision-references-v1') &&
    raw.records && typeof raw.records === 'object' && !Array.isArray(raw.records) &&
    raw.checkpoints && typeof raw.checkpoints === 'object' && !Array.isArray(raw.checkpoints) && Array.isArray(raw.history),
  'Unsupported legacy collection state.', 'invalid_legacy_store');
  validateHeader(raw);
  if (raw.reconciliation !== undefined) {
    object(raw.reconciliation, ['schemaVersion', 'records', 'collisions', 'unresolvedTargets', 'pendingTargets'], 'legacy reconciliation');
    requireValue(raw.reconciliation.schemaVersion === 1 && raw.reconciliation.records &&
      typeof raw.reconciliation.records === 'object' && !Array.isArray(raw.reconciliation.records) &&
      [raw.reconciliation.collisions, raw.reconciliation.unresolvedTargets, raw.reconciliation.pendingTargets].every(Array.isArray),
    'Invalid legacy reconciliation.', 'invalid_legacy_store');
    for (const collision of raw.reconciliation.collisions) {
      object(collision, ['key', 'revisions'], 'legacy collision');
      requireValue(isText(collision.key), 'Invalid legacy collision key.');
      metadataTextList(collision.revisions, 'collision revisions');
    }
    metadataTextList(raw.reconciliation.unresolvedTargets, 'unresolved targets');
    metadataTextList(raw.reconciliation.pendingTargets, 'pending targets');
  }
  for (const [key, entry] of Object.entries(raw.records)) {
    const { type } = tuple(key);
    if (raw.recordStorage) object(entry, ['revisions'], 'compact legacy entry');
    else object(entry, ['record', 'provenance', 'revisions'], 'legacy entry');
    if ('record' in entry) validateRecord(entry.record as SourceRecord, type);
    if ('provenance' in entry) validateProvenance(entry.provenance, type);
    if (entry.revisions === undefined && !raw.recordStorage) continue;
    requireValue(Array.isArray(entry.revisions) && entry.revisions.length > 0, 'Invalid legacy revision list.');
    const prior = new Set<string>();
    for (const revision of entry.revisions) {
      object(revision, ['id', 'supersedes', 'record', 'provenance'], 'legacy revision');
      requireValue(isText(revision.id) && !prior.has(revision.id) && (revision.supersedes === null ||
        [revision.supersedes].flat().every(id => prior.has(id))), 'Invalid legacy revision chain.');
      prior.add(revision.id);
      validateRecord(revision.record, type);
      validateProvenance(revision.provenance, type);
    }
  }
  for (const [key, row] of Object.entries(raw.reconciliation?.records ?? {})) {
    object(row, raw.recordStorage ? ['revision', 'editedBy', 'deletedBy'] :
      ['record', 'revision', 'editedBy', 'deletedBy'], 'legacy reconciled entry');
    if ('record' in row) validateRecord(row.record as SourceRecord, tuple(key).type);
  }
  const state = expandCollection(raw);
  requireValue(!state.manifest || state.manifest.dataClass === 'synthetic' && Array.isArray(state.manifest.sources),
    'Legacy collection manifest has a mismatched class or source list.', 'invalid_legacy_store');
  for (const [key, row] of Object.entries(state.reconciliation?.records ?? {})) {
    const entry = state.records[key];
    const version = entry && versions(entry).find(revision => revision.id === row.revision);
    requireValue(version && isDeepStrictEqual(version.record, row.record) &&
      Array.isArray(row.editedBy) && row.editedBy.every(isText) && Array.isArray(row.deletedBy) && row.deletedBy.every(isText),
    'Malformed legacy reconciliation reference.');
  }
  return state;
}

function validateProvenance(value: unknown, type: string) {
  requireValue(Array.isArray(value), 'Legacy record provenance is not an array.');
  for (const entry of value) {
    scalarMetadata(entry, ['connector', 'inputDigest', 'originalId', 'sourceRecord', 'pageCursor', 'retrievedAt',
      'overlapReview', 'context'], 'legacy provenance', ['sourceRecord', 'context']);
    requireValue(isText(entry.connector) && isDigest(entry.inputDigest), 'Legacy provenance lacks an input digest.');
    for (const field of ['originalId', 'pageCursor', 'retrievedAt', 'overlapReview'] as const) {
      requireValue(entry[field] === undefined || isText(entry[field]) ||
        entry[field] === null && (field === 'pageCursor' || field === 'overlapReview'),
      'Invalid legacy provenance field value.', 'invalid_legacy_store');
    }
    if (entry.context !== undefined) {
      object(entry.context, ['threadRevision', 'threadKind'], 'legacy provenance context');
      requireValue(isText(entry.context.threadRevision) && isText(entry.context.threadKind),
        'Invalid legacy thread context.', 'invalid_legacy_store');
    }
    if (entry.sourceRecord !== undefined) {
      validateRecordMetadata(entry.sourceRecord, ORIGINAL_FIELDS[type], 'legacy original metadata', 'identityId');
    }
  }
}

export const legacyAccountId = (platform: string, account: string) => `legacy-account-${hashJSON([platform, account])}`;
export const legacyIdentityId = (key: string) => `legacy-identity-${hashJSON(key)}`;
const threadId = (digest: string, key: string) => `legacy-thread-${hashJSON([digest, key])}`;
const observationId = (digest: string, key: string, revision: string) => `legacy-observation-${hashJSON([digest, key, revision])}`;

export function stageLegacyCollection(tx: StoreTransaction, state: CollectionState, digest: string, retention: Retention) {
  const imports = new Map<string, { id: string; scope: string; account: string }>();
  const insertAccount = tx.prepare(`INSERT INTO source_accounts(id,scope_id,platform,account_ref)
    VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING`);
  const insertImport = tx.prepare(`INSERT INTO imports(id,scope_id,account_id,adapter,profile,adapter_version,archive_digest,
    observed_at,status,counts_json,errors_json,coverage_json,retention_basis,expires_at,imported_generation)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  function source(platform: string, account: string) {
    const accountId = legacyAccountId(platform, account);
    const saved = imports.get(accountId);
    if (saved) return saved;
    requireValue(SOURCES.includes(platform) && isText(account), 'Invalid legacy account scope.');
    const accountScope = `${accountId}-scope`;
    const id = `legacy-import-${hashJSON([accountId, digest])}`;
    const scope = `${id}-scope`;
    addScope(tx, accountScope, 'account');
    addScope(tx, scope, 'import', [accountScope]);
    insertAccount.run(accountId, accountScope, platform, account);
    const report = state.manifest?.sources.find(row => row.source === platform && row.account === account);
    const status = report?.status === 'failed' ? 'failed' :
      report?.status === 'unsupported' || report?.status === 'requires_setup' ? 'unsupported' :
        state.manifest?.status === 'collected' && report?.coverage?.completeness === 'complete' ? 'complete' : 'partial';
    insertImport.run(id, scope, accountId, 'heartbeat', 'legacy-collection', '1', digest, report?.retrievedAt ?? null,
      status, '{}', JSON.stringify(report?.error ? [report.error.code] : []),
      JSON.stringify(report?.coverage ?? null), retention.retentionBasis, retention.expiresAt, tx.metadata.generation + 1);
    const result = { id, scope, account: accountId };
    imports.set(accountId, result);
    return result;
  }
  for (const report of [...(state.manifest?.sources ?? []), ...state.history.flatMap(row => row.sources)]) {
    source(report.source, report.account);
  }
  const rows = Object.entries(state.records).map(([key, entry]) => {
    const parts = tuple(key);
    return { key, entry, parts, input: source(parts.platform, parts.account) };
  });
  const scopes = new Map(rows.map(row => [row.key, row.input.scope]));
  const insertIdentity = tx.prepare(`INSERT INTO source_identities(id,scope_id,account_id,namespace,native_key)
    VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);
  const insertThread = tx.prepare(`INSERT INTO threads(id,scope_id,account_id,namespace,native_key,classification)
    VALUES(?,?,?,?,?,?)`);
  for (const { key, entry, parts, input } of rows) {
    if (parts.type === 'identity') insertIdentity.run(legacyIdentityId(key), `${input.account}-scope`, input.account,
      'legacy-collection', parts.nativeKey);
    if (parts.type === 'thread') insertThread.run(threadId(digest, key), input.scope, input.account, digest,
      parts.nativeKey, entry.record.kind === 'group' ? 'group' : 'unknown');
  }
  const insertObservation = tx.prepare(`INSERT INTO observations(id,scope_id,account_id,import_id,thread_id,
    shard_key,record_key,revision_key,record_type,sender_id,provenance_ref,classification,direction,time_precision,occurred_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insertRecipient = tx.prepare(`INSERT INTO observation_recipients(observation_id,account_id,ordinal,scope_id,identity_id,role)
    VALUES(?,?,?,?,?,?)`);
  const insertMembership = tx.prepare(`INSERT INTO thread_memberships(id,scope_id,account_id,import_id,thread_id,
    identity_id,valid_from,valid_until,evidence_ref) VALUES(?,?,?,?,?,?,?,?,?)`);
  const insertEvent = tx.prepare(`INSERT INTO events(id,account_id,thread_id,sender_id,event_type,stable_event_key,
    classification,direction,time_precision,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,?)`);
  const insertSupport = tx.prepare('INSERT INTO event_evidence VALUES(?,?,?,?)');
  const { identities, threads } = {
    identities: new Set(rows.filter(row => row.parts.type === 'identity').map(row => row.key)),
    threads: new Set(rows.filter(row => row.parts.type === 'thread').map(row => row.key))
  };
  for (const { key, entry, input } of rows) {
    const current: RecordEntry | undefined = state.reconciliation?.records[key];
    for (const revision of versions(entry)) {
      const { record } = revision;
      const id = observationId(digest, key, revision.id);
      const thread = record.threadKey && threads.has(record.threadKey) ? threadId(digest, record.threadKey) : null;
      const sender = record.senderKey && identities.has(record.senderKey) ? legacyIdentityId(record.senderKey) : null;
      const provenance = JSON.stringify([digest, key, revision.id]);
      const classification = revision.provenance?.length > 0 &&
        revision.provenance.every(value => value.context?.threadKind === 'group') ? 'group' : 'unknown';
      const precision = record.timestamp ? 'instant' : 'unknown';
      insertObservation.run(id, input.scope, input.account, input.id, thread, 'legacy-collection', key, revision.id,
        record.type, sender, provenance, classification, 'unknown', precision, record.timestamp ?? null);
      record.recipients?.forEach((recipient, index) => insertRecipient.run(id, input.account, index, input.scope,
        identities.has(recipient.identityKey) ? legacyIdentityId(recipient.identityKey) : null, recipient.role));
      if (current?.revision !== revision.id || current.deletedBy?.length > 0) continue;
      if (record.type === 'membership' && thread && identities.has(record.identityKey)) {
        insertMembership.run(id, input.scope, input.account, input.id, thread, legacyIdentityId(record.identityKey),
          record.validFrom ?? null, record.validUntil ?? null, provenance);
      }
      if (record.type === 'event' && !['edit', 'deletion'].includes(record.eventType)) {
        const event = `legacy-event-${hashJSON([digest, key])}`;
        insertEvent.run(event, input.account, thread, sender, record.eventType, null, classification,
          'unknown', precision, record.timestamp ?? null);
        insertSupport.run(event, id, input.account, input.scope);
      }
    }
  }
  return { scopes, dependencies: Array.from(imports.values(), row => row.scope) };
}
