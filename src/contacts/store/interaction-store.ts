import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CollectionError, errorCode, isDigest, outputLocation, requireValue, within } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { PRIVATE_POLICY_VERSION, STORE_APPLICATION_ID, STORE_DDL, STORE_SCHEMA_VERSION } from './schema.ts';

export const STORE_FILE = 'heartbeat.sqlite3';
export const SQLITE_SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal'] as const;
export const STORE_SIDECARS = SQLITE_SIDECAR_SUFFIXES.map(suffix => `${STORE_FILE}${suffix}`);
export const STORE_SCOPE = 'store-generation';
export const PURGE_SCOPE_PREFIX = 'maintenance-purge-';
const BUSY_MS = 500;

export interface StoreLocation {
  dataClass: unknown;
  root: string;
}

export interface Retention {
  retentionBasis: string;
  expiresAt: string;
}

export interface StoreMetadata {
  generation: number;
  schemaVersion: number;
  dataClass: 'synthetic';
  privatePolicyVersion: number;
}

export type ScopeKind = 'directory' | 'account' | 'import' | 'decision' | 'generation';

export interface ArtifactReceipt extends Retention {
  id: string;
  scopeId: string;
  accountId?: string;
  importId?: string;
  kind: 'original' | 'backup' | 'compatibility-export' | 'decision-recovery' | 'dashboard' | 'store' | 'sidecar';
  relativePath: string;
  digest?: string;
  generation: number;
  disposition: 'pending' | 'retained' | 'purged' | 'cleanup-required';
}

export interface StoreTransaction {
  readonly metadata: Readonly<StoreMetadata>;
  prepare: Database.Database['prepare'];
}

export function requireCanonicalInstant(value: string): void {
  requireValue(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value,
  'Expected a canonical UTC instant.', 'invalid_store_time');
}

export function validateRetention(retention: Retention): void {
  requireValue(typeof retention.retentionBasis === 'string' && retention.retentionBasis.trim(),
    'An explicit retention basis is required.', 'invalid_store_retention');
  requireCanonicalInstant(retention.expiresAt);
}

export function importerRetention(dataClass: unknown, anchor: { kind: 'event' | 'retrieval'; at: string }): Retention {
  requireSyntheticV2(dataClass);
  requireValue(anchor?.kind === 'event' || anchor?.kind === 'retrieval',
    'An evidenced importer retention clock is required.', 'invalid_store_retention');
  requireCanonicalInstant(anchor.at);
  const date = new Date(anchor.at);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  const monthEnd = new Date(date);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, monthEnd.getUTCDate()));
  const retention = { retentionBasis: `CONTACTS-010 ${anchor.kind} ${anchor.at}`, expiresAt: date.toISOString() };
  validateRetention(retention);
  return retention;
}

function localRoot(location: StoreLocation): string {
  requireSyntheticV2(location?.dataClass);
  const root = location.root;
  requireValue(typeof root === 'string' && path.isAbsolute(root) && !/^[\\/]{2}/.test(root),
    'Choose an existing absolute local synthetic store root.', 'unsafe_store_path');
  const resolved = outputLocation(root);
  requireValue(fs.realpathSync(resolved) === resolved && fs.statSync(resolved).isDirectory(),
    'Choose an existing, non-redirected synthetic store root.', 'unsafe_store_path');
  return resolved;
}

function checkRegularFile(file: string, allowAbsent: boolean): void {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  requireValue(info ? info.isFile() && info.nlink === 1 && fs.realpathSync(file) === file : allowAbsent,
    'Store files must be ordinary files at their declared locations.', 'unsafe_store_path');
}

function storeFile(root: string, allowAbsent: boolean) {
  const file = path.join(root, STORE_FILE);
  checkRegularFile(file, allowAbsent);
  for (const name of STORE_SIDECARS) checkRegularFile(path.join(root, name), true);
  return file;
}

function artifactParts(relativePath: string): string[] {
  requireValue(typeof relativePath === 'string' && relativePath.length > 0 &&
    relativePath.split('/').every(part => /^[A-Za-z0-9._-]+$/.test(part) && !part.endsWith('.') &&
      !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)),
  'Artifact references must use portable, relative path components.', 'unsafe_store_path');
  return relativePath.split('/');
}

export function artifactPath(location: StoreLocation, relativePath: string, allowAbsent = false): string {
  const root = localRoot(location);
  const file = path.join(root, ...artifactParts(relativePath));
  const parent = path.dirname(file);
  requireValue(file !== root && within(root, file) && fs.realpathSync(parent) === parent && fs.statSync(parent).isDirectory(),
    'Artifact escapes the synthetic root or uses a redirected directory.', 'unsafe_store_path');
  checkRegularFile(file, allowAbsent);
  return file;
}

export function artifactDigest(location: StoreLocation, relativePath: string): string {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(64 * 1024);
  const fd = fs.openSync(artifactPath(location, relativePath), 'r');
  try {
    for (let length; (length = fs.readSync(fd, buffer, 0, buffer.length, null)) !== 0;) {
      hash.update(buffer.subarray(0, length));
    }
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

function sqlFailure(error: unknown): never {
  const code = errorCode(error);
  if (!code?.startsWith('SQLITE_')) throw error;
  const detail = code.split('_')[1].toLowerCase();
  throw new CollectionError(`store_sqlite_${detail}`, `SQLite store operation failed (${code}).`, 'failed',
    detail === 'busy' || detail === 'locked', 'interaction-store');
}

function connection<T>(file: string, readonly: boolean, action: (db: Database.Database) => T): T {
  try {
    const db = new Database(file, { readonly, fileMustExist: true, timeout: BUSY_MS });
    try {
      db.pragma('foreign_keys = ON');
      db.pragma('trusted_schema = OFF');
      if (!readonly) db.pragma('synchronous = FULL');
      return action(db);
    } finally { db.close(); }
  } catch (error) { sqlFailure(error); }
}

function readMetadata(db: Database.Database): StoreMetadata {
  requireValue(db.pragma('application_id', { simple: true }) === STORE_APPLICATION_ID &&
    db.pragma('user_version', { simple: true }) === STORE_SCHEMA_VERSION,
  'Unsupported SQLite store format or schema version.', 'unsupported_store_schema');
  const row = db.prepare<[], StoreMetadata>(`SELECT generation, data_class AS dataClass,
    schema_version AS schemaVersion, private_policy_version AS privatePolicyVersion FROM store_metadata WHERE singleton=1`).get();
  requireValue(row && row.schemaVersion === STORE_SCHEMA_VERSION && row.privatePolicyVersion === PRIVATE_POLICY_VERSION &&
    Number.isSafeInteger(row.generation) && row.generation >= 0,
  'Invalid SQLite store metadata or incompatible private policy.', 'unsupported_store_schema');
  requireSyntheticV2(row.dataClass);
  return row;
}

function transactionView(db: Database.Database, metadata: StoreMetadata): StoreTransaction {
  return { metadata: Object.freeze(metadata), prepare: db.prepare.bind(db) };
}

function synchronous<T>(result: T): T {
  requireValue(!(result && typeof result === 'object' && 'then' in result),
    'Store transactions must finish synchronously.', 'invalid_store_transaction');
  return result;
}

export function createInteractionStore(location: StoreLocation & Retention): StoreMetadata {
  const root = localRoot(location);
  validateRetention(location);
  requireValue(location.expiresAt > new Date().toISOString(), 'Store retention has expired.', 'invalid_store_retention');
  const file = storeFile(root, true);
  requireValue(STORE_SIDECARS.every(name => !fs.existsSync(path.join(root, name))),
    'Unresolved SQLite sidecars; inspect the original store before creating another.', 'unsafe_store_path');
  requireValue(!fs.existsSync(file), 'A store already exists in this root.', 'artifact_exists');
  const staged = path.join(root, `heartbeat-init-${randomUUID()}.sqlite3`);
  fs.closeSync(fs.openSync(staged, 'wx', 0o600));
  try {
    const metadata = connection(staged, false, db => {
      enableWAL(db);
      db.transaction(() => {
        db.exec(STORE_DDL);
        db.prepare('INSERT INTO store_metadata VALUES(1, ?, ?, 0, ?)').run(STORE_SCHEMA_VERSION, 'synthetic', PRIVATE_POLICY_VERSION);
        const tx = transactionView(db, readMetadata(db));
        addScope(tx, STORE_SCOPE, 'generation');
        for (const name of [STORE_FILE, ...STORE_SIDECARS]) {
          registerArtifact(tx, { id: name, kind: name === STORE_FILE ? 'store' : 'sidecar',
            relativePath: name, scopeId: STORE_SCOPE, generation: 0, disposition: 'retained',
            retentionBasis: location.retentionBasis, expiresAt: location.expiresAt });
        }
      }).immediate();
      db.pragma('wal_checkpoint(TRUNCATE)');
      return readMetadata(db);
    });
    fs.linkSync(staged, file);
    return metadata;
  } finally { fs.unlinkSync(staged); }
}

function enableWAL(db: Database.Database): void {
  requireValue(db.pragma('journal_mode = WAL', { simple: true }) === 'wal',
    'SQLite could not establish the local WAL protocol.', 'unsupported_store_journal');
}

export function readInteractionStore<T>(location: StoreLocation, read: (tx: StoreTransaction) => T): T {
  const file = storeFile(localRoot(location), false);
  return connection(file, true, db => db.transaction(() => {
    const tx = transactionView(db, readMetadata(db));
    requireCurrentRetention(tx);
    return synchronous(read(tx));
  }).deferred());
}

function writeTransaction<T>(db: Database.Database, write: (tx: StoreTransaction) => T): T {
  return db.transaction(() => {
    const tx = transactionView(db, readMetadata(db));
    const before = db.prepare<[], number>('SELECT total_changes()').pluck().get();
    const result = synchronous(write(tx));
    const changed = before !== db.prepare<[], number>('SELECT total_changes()').pluck().get();
    if (changed) {
      requireValue(!db.prepare(`SELECT 1 FROM events e WHERE NOT EXISTS
          (SELECT 1 FROM event_evidence s WHERE s.event_id=e.id) LIMIT 1`).get(),
      'A canonical event requires supporting observations.', 'store_event_without_evidence');
      db.prepare('UPDATE store_metadata SET generation=generation+1 WHERE singleton=1').run();
    }
    return result;
  }).immediate();
}

function retentionStatus(tx: StoreTransaction, now: string) {
  const count = (sql: string, ...args: string[]) => tx.prepare<string[], number>(sql).pluck().get(...args) ?? 0;
  const expiredImports = count('SELECT count(*) FROM imports WHERE expires_at<=?', now);
  const expired = `disposition IN ('pending','retained') AND expires_at<=?`;
  const expiredArtifacts = count(`SELECT count(*) FROM private_artifacts WHERE ${expired}`, now);
  const storeGenerationExpired = count(`SELECT count(*) FROM private_artifacts WHERE ${expired} AND scope_id=?`,
    now, STORE_SCOPE) > 0;
  const cleanupRequired = count(`SELECT count(*) FROM privacy_scopes WHERE id GLOB ?`, `${PURGE_SCOPE_PREFIX}*`);
  return { expiredImports, expiredArtifacts, storeGenerationExpired, cleanupRequired,
    usable: expiredImports === 0 && expiredArtifacts === 0 };
}

export function inspectStoreRetention(location: StoreLocation, now = new Date().toISOString()) {
  requireSyntheticV2(location?.dataClass);
  requireCanonicalInstant(now);
  const file = storeFile(localRoot(location), false);
  return connection(file, true, db => db.transaction(() =>
    retentionStatus(transactionView(db, readMetadata(db)), now)).deferred());
}

function requireCurrentRetention(tx: StoreTransaction): void {
  const now = new Date().toISOString();
  requireValue(!tx.prepare(`SELECT 1 FROM imports WHERE expires_at<=?
    UNION ALL SELECT 1 FROM private_artifacts WHERE disposition IN ('pending','retained') AND expires_at<=? LIMIT 1`).get(now, now),
    'Stored data has expired; inspect retention and finish explicit cleanup before use.', 'store_retention_required');
}

export function writeInteractionStore<T>(location: StoreLocation, write: (tx: StoreTransaction) => T): T {
  const file = storeFile(localRoot(location), false);
  return connection(file, false, db => {
    readMetadata(db);
    requireValue(db.pragma('journal_mode', { simple: true }) === 'wal',
      'A writable store requires WAL mode.', 'unsupported_store_journal');
    return writeTransaction(db, tx => {
      requireCurrentRetention(tx);
      requireValue(!tx.prepare(`SELECT 1 FROM privacy_scopes WHERE id GLOB ? LIMIT 1`).get(`${PURGE_SCOPE_PREFIX}*`),
        'Finish pending purge maintenance before writing.', 'store_purge_pending');
      return write(tx);
    });
  });
}

function exclusiveCleanup(db: Database.Database): void {
  readMetadata(db);
  db.pragma('locking_mode = EXCLUSIVE');
  requireValue(db.pragma('journal_mode = DELETE', { simple: true }) === 'delete',
    'Close other SQLite connections before cleanup.', 'store_cleanup_busy');
  db.pragma('temp_store = MEMORY');
  db.pragma('secure_delete = ON');
}

export function maintainInteractionStore<T>(location: StoreLocation, maintain: (maintenance: {
  root: string;
  write: <R>(action: (tx: StoreTransaction) => R) => R;
  compact: () => void;
}) => T): { result: T; sidecarsClean: boolean } {
  const root = localRoot(location);
  const file = storeFile(root, false);
  const result = connection(file, false, db => {
    exclusiveCleanup(db);
    try {
      // Acquire and retain the exclusive lock even when resuming in DELETE mode.
      db.exec('BEGIN EXCLUSIVE; COMMIT;');
      return synchronous(maintain({
        root,
        write: action => writeTransaction(db, tx => {
          db.pragma('defer_foreign_keys = ON');
          const value = action(tx);
          requireValue(!db.prepare('PRAGMA foreign_key_check').get(),
            'Purge would break independently stored references.', 'store_purge_scope_conflict');
          return value;
        }),
        compact: () => { db.exec('VACUUM'); }
      }));
    } finally { enableWAL(db); }
  });
  return { result, sidecarsClean: STORE_SIDECARS.every(name => !fs.lstatSync(path.join(root, name), { throwIfNoEntry: false })) };
}

export function finishStorePurge(location: StoreLocation, journal: string, generation: number): void {
  requireSyntheticV2(location?.dataClass);
  requireValue(journal.startsWith(PURGE_SCOPE_PREFIX), 'Invalid purge journal.', 'invalid_store_scope');
  const file = storeFile(localRoot(location), false);
  connection(file, false, db => {
    // The old WAL is already closed. Commit only bookkeeping without another journal-mode transition.
    requireValue(db.pragma('journal_mode', { simple: true }) === 'wal',
      'Finish cleanup in the restored WAL mode.', 'store_purge_pending');
    db.pragma('locking_mode = EXCLUSIVE');
    writeTransaction(db, tx => {
      requireValue(tx.metadata.generation === generation &&
        tx.prepare(`DELETE FROM privacy_scopes WHERE id=? AND NOT EXISTS
          (SELECT 1 FROM private_artifacts WHERE scope_id=?)`).run(journal, journal).changes === 1,
      'Purge state changed before cleanup could be finalized.', 'store_purge_pending');
    });
  });
}

export function closeRegisteredSQLiteCopy(location: StoreLocation, relativePath: string): void {
  const file = artifactPath(location, relativePath);
  for (const suffix of SQLITE_SIDECAR_SUFFIXES) checkRegularFile(file + suffix, true);
  connection(file, false, db => { exclusiveCleanup(db); });
}

export function addScope(tx: StoreTransaction, id: string, kind: ScopeKind, supports: readonly string[] = []) {
  requireValue(typeof id === 'string' && id.trim().length > 0, 'Scope ID is required.', 'invalid_store_scope');
  const existing = tx.prepare<[string], { kind: ScopeKind }>('SELECT kind FROM privacy_scopes WHERE id=?').get(id);
  if (existing) {
    const saved = tx.prepare<[string], { support_id: string }>(
      'SELECT support_id FROM privacy_scope_support WHERE scope_id=?').all(id).map(row => row.support_id);
    requireValue(existing.kind === kind && new Set(supports).size === supports.length &&
      supports.length === saved.length && supports.every(parent => saved.includes(parent)),
      'The registered scope cannot change ownership.', 'store_scope_conflict');
    return;
  }
  tx.prepare('INSERT INTO privacy_scopes VALUES(?, ?)').run(id, kind);
  for (const parent of supports) tx.prepare('INSERT INTO privacy_scope_support VALUES(?, ?)').run(id, parent);
}

export function registerArtifact(tx: StoreTransaction, artifact: ArtifactReceipt): void {
  artifactParts(artifact.relativePath);
  validateRetention(artifact);
  requireValue(artifact.disposition !== 'retained' && artifact.disposition !== 'pending' ||
    artifact.expiresAt > new Date().toISOString(), 'Artifact retention has expired.', 'invalid_store_retention');
  requireValue(artifact.digest === undefined || isDigest(artifact.digest), 'Invalid artifact SHA-256.', 'invalid_artifact');
  requireValue(Number.isSafeInteger(artifact.generation) && artifact.generation >= 0 &&
    artifact.generation <= tx.metadata.generation + 1, 'Invalid artifact generation.', 'invalid_artifact');
  const parentExpiry = tx.prepare(`WITH RECURSIVE upstream(id) AS (
    SELECT ? UNION SELECT p.support_id FROM privacy_scope_support p JOIN upstream u ON u.id=p.scope_id
    UNION SELECT p.scope_id FROM summary_support p JOIN summary_generations g ON g.id=p.summary_id
      JOIN upstream u ON u.id=g.scope_id
  ) SELECT 1 FROM imports WHERE expires_at<? AND
    (scope_id IN (SELECT id FROM upstream) OR id=? OR (? IS NULL AND account_id=?))
  UNION ALL SELECT 1 FROM private_artifacts WHERE expires_at<? AND
    kind IN ('original','decision-recovery','store') AND scope_id IN (SELECT id FROM upstream)
    LIMIT 1`).get(artifact.scopeId, artifact.expiresAt, artifact.importId ?? null, artifact.importId ?? null,
    artifact.accountId ?? null, artifact.expiresAt);
  requireValue(!parentExpiry, 'A retained copy cannot outlive its inputs.', 'invalid_store_retention');
  tx.prepare(`INSERT INTO private_artifacts
    (id, scope_id, account_id, import_id, kind, relative_path, digest, generation, retention_basis, expires_at, disposition)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(artifact.id, artifact.scopeId, artifact.accountId ?? null,
    artifact.importId ?? null, artifact.kind, artifact.relativePath, artifact.digest ?? null, artifact.generation,
    artifact.retentionBasis, artifact.expiresAt, artifact.disposition);
}

export function checkInteractionStore(location: StoreLocation): void {
  readInteractionStore(location, tx => {
    const result = tx.prepare<[], { integrity_check: string }>('PRAGMA integrity_check').all();
    requireValue(result.length === 1 && result[0].integrity_check === 'ok' && !tx.prepare('PRAGMA foreign_key_check').get(),
      'SQLite integrity or foreign-key validation failed.', 'store_integrity_failure');
  });
}

export function backupInteractionStore(location: StoreLocation, backup: Retention & { id: string }): void {
  requireSyntheticV2(location?.dataClass);
  requireValue(/^[A-Za-z0-9_-]+$/.test(backup.id), 'Invalid backup ID.', 'invalid_artifact');
  const root = localRoot(location);
  const source = storeFile(root, false);
  const backupName = `heartbeat-backup-${backup.id}.sqlite3`;
  const target = artifactPath(location, backupName, true);
  writeInteractionStore(location, tx => {
    requireValue(!fs.existsSync(target), 'Backup destination already exists.', 'artifact_exists');
    const parents = tx.prepare<[], { id: string }>('SELECT id FROM privacy_scopes').all().map(row => row.id);
    const scopeId = `backup-${backup.id}`;
    addScope(tx, scopeId, 'generation', parents);
    registerArtifact(tx, { ...backup, id: backupName, scopeId, kind: 'backup', relativePath: backupName,
      generation: tx.metadata.generation + 1, disposition: 'pending' });
  });
  writeInteractionStore(location, tx => {
    requireValue(tx.prepare(`SELECT 1 FROM private_artifacts WHERE id=? AND generation=? AND disposition='pending'`)
      .get(backupName, tx.metadata.generation), 'Store changed before backup; prepare a new backup.', 'store_backup_conflict');
    fs.closeSync(fs.openSync(target, 'wx', 0o600));
    connection(source, true, db => db.prepare('VACUUM INTO ?').run(target));
    connection(target, false, db => {
      const saved = readMetadata(db);
      requireValue(saved.generation === tx.metadata.generation &&
        db.pragma('integrity_check', { simple: true }) === 'ok' && !db.prepare('PRAGMA foreign_key_check').get(),
      'SQLite backup failed integrity or generation validation.', 'store_integrity_failure');
      enableWAL(db);
      db.prepare(`UPDATE private_artifacts SET disposition='retained' WHERE id=? AND disposition='pending'`).run(backupName);
    });
    const digest = artifactDigest(location, backupName);
    tx.prepare(`UPDATE private_artifacts SET digest=?, disposition='retained' WHERE id=? AND disposition='pending'`)
      .run(digest, backupName);
  });
}
