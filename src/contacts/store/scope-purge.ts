import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { errorCode, hashJSON, isText, requireValue } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import {
  artifactPath, closeRegisteredSQLiteCopy, maintainInteractionStore, PURGE_SCOPE_PREFIX, SQLITE_SIDECAR_SUFFIXES,
  STORE_FILE, STORE_SIDECARS, type StoreLocation, type StoreTransaction
} from './interaction-store.ts';
import { SCOPE_EXCLUSIONS } from './schema.ts';

const scoped = 'scope_id IN (SELECT id FROM purge_scopes)';
const removedLegacy = 'input_digest IN (SELECT digest FROM purged_legacy)';
const removedIdentity = 'identity_id IN (SELECT id FROM purged_identities)';
const evidenceFirst = ['summary_support', 'summary_generations', 'event_evidence', 'observation_recipients',
  'observations', 'thread_memberships'] as const;

// Extra predicates remove dependent copies whose own scope also supports other data.
const PURGE_RULES = {
  private_artifacts: '', // Moved into a durable cleanup inventory before deleting their owners.
  summary_support: ` OR summary_id IN (SELECT id FROM summary_generations WHERE ${scoped})`,
  summary_generations: '',
  event_evidence: '',
  observation_recipients: '',
  observations: '',
  thread_memberships: '',
  identity_bindings: ` OR ${removedIdentity} OR mapping_id IN (SELECT id FROM mapping_revisions WHERE ${scoped} OR ${removedLegacy})`,
  source_identities: '', // Remove from the selected identity set after preserving independently supported identities.
  threads: '', // Evidence-backed shared threads may move to their account scope.
  identity_review_history: ` OR mapping_id IN (SELECT id FROM mapping_revisions WHERE ${scoped} OR ${removedLegacy})`,
  person_aliases: '',
  mapping_revisions: ` OR ${removedLegacy}`,
  legacy_records: ` OR ${removedLegacy}`,
  legacy_reconciliation: ` OR ${removedLegacy}`,
  legacy_inputs: '',
  imports: '',
  source_accounts: '',
  decision_members: ` OR operation_id IN (SELECT operation_id FROM outreach_decisions WHERE ${scoped})`,
  outreach_decisions: '',
  legacy_target_crosswalk: '',
  curated_edit_proposals: '',
  tag_draft_skips: '',
  graph_preferences: '',
  person_tags: '',
  contact_methods: '',
  people: '',
  households: '',
  tag_catalogue: '',
  directory_snapshots: ''
} as const;

interface Target { kind: 'account' | 'import'; id: string }
interface Artifact { id: string; relative_path: string; digest: string | null; kind: string }
type Problem = 'missing-copy' | 'copy-changed' | 'copy-not-removable' | 'sqlite-sidecar-unresolved'
  | 'store-sidecar-unresolved' | 'unregistered-remnant';

function assertRuleCoverage(tx: StoreTransaction): void {
  const actual = tx.prepare<[], string>(`SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'`).pluck().all();
  const declared = [...Object.keys(PURGE_RULES), ...Object.keys(SCOPE_EXCLUSIONS)];
  requireValue(actual.length === declared.length && new Set(declared).size === declared.length &&
    actual.every(name => declared.includes(name)), 'Purge rules do not cover the installed schema.', 'store_purge_schema_coverage');
}

function seedScopePlan(tx: StoreTransaction, target: Target) {
  const selected = target.kind === 'account'
    ? tx.prepare<[string], { scope_id: string; account_id: string }>(
      'SELECT scope_id,id AS account_id FROM source_accounts WHERE id=?').get(target.id)
    : tx.prepare<[string], { scope_id: string; account_id: string }>(
      'SELECT scope_id,account_id FROM imports WHERE id=?').get(target.id);
  requireValue(selected, 'The requested account or import is not registered.', 'store_purge_scope_missing');
  requireValue(tx.prepare('SELECT 1 FROM privacy_scopes WHERE id=? AND kind=?').get(selected.scope_id, target.kind),
    'The requested scope has conflicting ownership.', 'store_purge_scope_conflict');
  const accountWide = Number(target.kind === 'account');
  tx.prepare('CREATE TEMP TABLE purge_scopes (id TEXT PRIMARY KEY)').run();
  tx.prepare(`INSERT INTO purge_scopes
    WITH RECURSIVE selected(id) AS (
      SELECT ? UNION SELECT scope_id FROM imports WHERE ? AND account_id=?
      UNION SELECT p.scope_id FROM privacy_scope_support p JOIN selected s ON p.support_id=s.id
      UNION SELECT g.scope_id FROM summary_generations g JOIN summary_support p ON p.summary_id=g.id
        JOIN selected s ON p.scope_id=s.id
    ) SELECT id FROM selected`).run(selected.scope_id, accountWide, selected.account_id);
  requireValue(!tx.prepare(`SELECT 1 FROM source_accounts WHERE ${scoped} AND NOT (? AND id=?)
    UNION ALL SELECT 1 FROM imports WHERE ${scoped} AND NOT (account_id=? AND (? OR id=?))
    UNION ALL SELECT 1 FROM purge_scopes WHERE id='store-generation' OR id GLOB ? LIMIT 1`)
    .get(accountWide, selected.account_id, selected.account_id, accountWide, target.id, `${PURGE_SCOPE_PREFIX}*`),
  'Purge would cross an independent account, import, or active-store scope.', 'store_purge_scope_conflict');
  return selected.account_id;
}

function stagePurge(tx: StoreTransaction, target: Target, journal: string): void {
  assertRuleCoverage(tx);
  if (tx.prepare('SELECT 1 FROM privacy_scopes WHERE id=?').get(journal)) return;
  const account = seedScopePlan(tx, target);
  const artifacts = `${scoped} OR (${target.kind === 'account' ? 'account_id' : 'import_id'}=?)`;
  requireValue(!tx.prepare(`SELECT 1 FROM private_artifacts WHERE (${artifacts}) AND
    (account_id<>? OR (?=0 AND import_id<>?) OR relative_path IN (${[STORE_FILE, ...STORE_SIDECARS].map(() => '?').join(',')}))`)
    .get(target.id, account, Number(target.kind === 'account'), target.id, STORE_FILE, ...STORE_SIDECARS),
  'Registered copies conflict with the selected scope or active store.', 'store_purge_scope_conflict');
  tx.prepare('INSERT INTO privacy_scopes VALUES(?,?)').run(journal, 'generation');
  tx.prepare(`UPDATE private_artifacts SET scope_id=?,account_id=NULL,import_id=NULL,disposition='cleanup-required'
    WHERE ${artifacts}`).run(journal, target.id);

  tx.prepare(`CREATE TEMP TABLE purged_legacy AS SELECT digest FROM legacy_inputs WHERE ${scoped}`).run();
  tx.prepare(`CREATE TEMP TABLE purged_events AS SELECT DISTINCT event_id FROM event_evidence WHERE ${scoped}`).run();
  for (const table of evidenceFirst) {
    tx.prepare(`DELETE FROM ${table} WHERE ${scoped}${PURGE_RULES[table]}`).run();
  }
  tx.prepare(`DELETE FROM events WHERE id IN (SELECT event_id FROM purged_events)
    AND NOT EXISTS (SELECT 1 FROM event_evidence WHERE event_id=events.id)`).run();

  if (target.kind === 'import') preserveSharedMetadata(tx);
  tx.prepare(`CREATE TEMP TABLE purged_identities AS SELECT id FROM source_identities WHERE ${scoped}`).run();
  const processed = new Set<string>(['private_artifacts', ...evidenceFirst]);
  for (const [table, extra] of Object.entries(PURGE_RULES)) {
    if (processed.has(table)) continue;
    tx.prepare(`DELETE FROM ${table} WHERE ${scoped}${extra}`).run();
  }
  tx.prepare(`UPDATE identity_bindings SET supersedes_id=NULL WHERE supersedes_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM identity_bindings p WHERE p.id=identity_bindings.supersedes_id)`).run();
  tx.prepare(`UPDATE outreach_decisions SET supersedes_operation_id=NULL WHERE supersedes_operation_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM outreach_decisions p WHERE p.operation_id=outreach_decisions.supersedes_operation_id)`).run();
  tx.prepare(`DELETE FROM privacy_scope_support WHERE ${scoped} OR support_id IN (SELECT id FROM purge_scopes)`).run();
  tx.prepare('DELETE FROM privacy_scopes WHERE id IN (SELECT id FROM purge_scopes)').run();
}

function preserveSharedMetadata(tx: StoreTransaction): void {
  for (const [table, evidence, canShare] of [
    ['threads', [
      ['observations', 'thread_id'], ['thread_memberships', 'thread_id'], ['events', 'thread_id']
    ], '1'],
    ['source_identities', [
      ['observations', 'sender_id'], ['observation_recipients', 'identity_id'], ['thread_memberships', 'identity_id'], ['events', 'sender_id']
    ], 'import_id IS NULL']
  ] as const) {
    const supported = evidence.map(([from, column]) => `EXISTS (SELECT 1 FROM ${from} WHERE ${column}=${table}.id)`).join(' OR ');
    tx.prepare(`UPDATE ${table} SET scope_id=(SELECT scope_id FROM source_accounts WHERE id=${table}.account_id)
      WHERE ${scoped} AND ${canShare} AND (${supported})`).run();
  }
}

function digestFile(file: string): string {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(64 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    for (let length; (length = fs.readSync(fd, buffer, 0, buffer.length, null)) !== 0;) {
      hash.update(buffer.subarray(0, length));
    }
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

function removeCopies(location: StoreLocation, copies: Artifact[], forget: (id: string) => void): Problem[] {
  const problems: Problem[] = [];
  const sidecar = (file: string) => SQLITE_SIDECAR_SUFFIXES.some(suffix => file.toLowerCase().endsWith(suffix));
  const sqliteCleared = new Set<string>();
  const known = new Map(copies.map(copy => [copy.relative_path.toLowerCase(), copy]));
  for (const copy of copies.filter(copy => !sidecar(copy.relative_path))) {
    try {
      const file = artifactPath(location, copy.relative_path, true);
      if (!fs.lstatSync(file, { throwIfNoEntry: false })) { problems.push('missing-copy'); continue; }
      if (copy.digest && digestFile(file) !== copy.digest) { problems.push('copy-changed'); continue; }
      if (/\.(?:sqlite3?|db)$/i.test(file) || (copy.kind === 'backup' || copy.kind === 'store') &&
        SQLITE_SIDECAR_SUFFIXES.some(suffix => fs.existsSync(file + suffix))) {
        const existing = SQLITE_SIDECAR_SUFFIXES.map(suffix => copy.relative_path + suffix)
          .filter(name => fs.lstatSync(path.join(location.root, name), { throwIfNoEntry: false }));
        if (existing.some(name => !known.has(name.toLowerCase()))) {
          problems.push('sqlite-sidecar-unresolved'); continue;
        }
        if (existing.some(name => {
          const registered = known.get(name.toLowerCase());
          const sidecarFile = artifactPath(location, name);
          return registered?.digest && digestFile(sidecarFile) !== registered.digest;
        })) { problems.push('copy-changed'); continue; }
        closeRegisteredSQLiteCopy(location, copy.relative_path);
        for (const name of existing) {
          if (!fs.lstatSync(path.join(location.root, name), { throwIfNoEntry: false })) sqliteCleared.add(name.toLowerCase());
        }
        if (SQLITE_SIDECAR_SUFFIXES.some(suffix => fs.lstatSync(file + suffix, { throwIfNoEntry: false }))) {
          problems.push('sqlite-sidecar-unresolved'); continue;
        }
      }
      fs.unlinkSync(artifactPath(location, copy.relative_path));
    } catch (error) {
      if (!errorCode(error)) throw error;
      problems.push('copy-not-removable'); continue;
    }
    forget(copy.id);
  }
  for (const copy of copies.filter(copy => sidecar(copy.relative_path))) {
    if (sqliteCleared.has(copy.relative_path.toLowerCase())) forget(copy.id);
    else problems.push('sqlite-sidecar-unresolved');
  }
  return problems;
}

export function purgeStoreScope(location: StoreLocation, target: Target): {
  status: 'complete' | 'incomplete'; removedCopies: number; problems: Problem[]; coverage: 'registered-local-copies-only';
} {
  requireSyntheticV2(location?.dataClass);
  requireValue((target?.kind === 'account' || target?.kind === 'import') && isText(target.id),
    'Select exactly one registered account or import ID.', 'invalid_store_scope');
  const journal = `${PURGE_SCOPE_PREFIX}${hashJSON([target.kind, target.id])}`;
  const { result, sidecarsClean } = maintainInteractionStore(location, ({ root, write, compact }) => {
    write(tx => stagePurge(tx, target, journal));
    const copies = write(tx => tx.prepare<[string], Artifact>(
      'SELECT id,relative_path,digest,kind FROM private_artifacts WHERE scope_id=? ORDER BY id').all(journal));
    let removedCopies = 0;
    const problems = removeCopies({ dataClass: 'synthetic', root }, copies, id => {
      write(tx => tx.prepare('DELETE FROM private_artifacts WHERE scope_id=? AND id=?').run(journal, id));
      removedCopies++;
    });
    const tracked = new Set(write(tx => tx.prepare<[], string>(
      'SELECT relative_path FROM private_artifacts').pluck().all()).map(name => name.toLowerCase()));
    if (fs.readdirSync(root).some(name => /^heartbeat-(?:init-.*\.sqlite3|backup-.*\.sqlite3(?:-wal|-shm|-journal)?|export-.*\.tmp)$/i.test(name)
      && !tracked.has(name.toLowerCase()))) problems.push('unregistered-remnant');
    compact();
    if (problems.length === 0) write(tx => tx.prepare('DELETE FROM privacy_scopes WHERE id=?').run(journal));
    return { removedCopies, problems };
  });
  if (!sidecarsClean) result.problems.push('store-sidecar-unresolved');
  return { ...result, status: result.problems.length === 0 ? 'complete' : 'incomplete',
    coverage: 'registered-local-copies-only' };
}
