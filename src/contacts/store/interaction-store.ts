import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CollectionError, errorCode, isDigest, outputLocation, requireValue, within } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { PRIVATE_POLICY_VERSION, STORE_APPLICATION_ID, STORE_DDL, STORE_SCHEMA_VERSION } from './schema.ts';

export const STORE_FILE = 'heartbeat.sqlite3';
export const STORE_SIDECARS = ['-wal', '-shm', '-journal'].map(suffix => `${STORE_FILE}${suffix}`);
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

function requireCanonicalInstant(value: string) {
  requireValue(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value,
  'Expected a canonical UTC instant.', 'invalid_store_time');
}

export function validateRetention(retention: Retention): void {
  requireValue(typeof retention.retentionBasis === 'string' && retention.retentionBasis.trim(),
    'An explicit retention basis is required.', 'invalid_store_retention');
  requireCanonicalInstant(retention.expiresAt);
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
        addScope(tx, 'store-generation', 'generation');
        for (const name of [STORE_FILE, ...STORE_SIDECARS]) {
          registerArtifact(tx, { id: name, kind: name === STORE_FILE ? 'store' : 'sidecar',
            relativePath: name, scopeId: 'store-generation', generation: 0, disposition: 'retained',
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
  return connection(file, true, db => db.transaction(() =>
    synchronous(read(transactionView(db, readMetadata(db))))).deferred());
}

export function writeInteractionStore<T>(location: StoreLocation, write: (tx: StoreTransaction) => T): T {
  const file = storeFile(localRoot(location), false);
  return connection(file, false, db => {
    readMetadata(db);
    requireValue(db.pragma('journal_mode', { simple: true }) === 'wal',
      'A writable store requires WAL mode.', 'unsupported_store_journal');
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
  });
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
  requireValue(artifact.digest === undefined || isDigest(artifact.digest), 'Invalid artifact SHA-256.', 'invalid_artifact');
  requireValue(Number.isSafeInteger(artifact.generation) && artifact.generation >= 0 &&
    artifact.generation <= tx.metadata.generation + 1, 'Invalid artifact generation.', 'invalid_artifact');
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
    tx.prepare(`UPDATE private_artifacts SET disposition='retained' WHERE id=? AND disposition='pending'`).run(backupName);
  });
}
