import fs from 'node:fs';
import path from 'node:path';
import { errorCode, hashJSON, isText, requireValue } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { decisionJournalId } from '../model/decision-keys.ts';
import { TRIAGE_SYNC_PAGES } from '../model/triage-sync-protocol.ts';
import { DASHBOARD_ALGORITHM } from './dashboard-summary.ts';
import {
  artifactDigest, artifactPath, finishStorePurge, maintainInteractionStore, PURGE_SCOPE_PREFIX,
  SQLITE_SIDECAR_SUFFIXES, STORE_FILE, STORE_SCOPE, STORE_SIDECARS, type StoreLocation, type StoreTransaction
} from './interaction-store.ts';
import { legacyIdentityId } from './legacy-collection.ts';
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

type Target = { kind: 'account' | 'import' | 'dashboard' | 'decision-journal'; id: string };
interface Artifact { id: string; relative_path: string; digest: string | null; kind: string; disposition: string }
type Problem = 'missing-copy' | 'copy-changed' | 'copy-not-removable' | 'sqlite-sidecar-unresolved'
  | 'store-sidecar-unresolved' | 'unregistered-remnant' | 'copy-unverifiable';

function assertRuleCoverage(tx: StoreTransaction): void {
  const actual = tx.prepare<[], string>(`SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'`).pluck().all();
  const declared = [...Object.keys(PURGE_RULES), ...Object.keys(SCOPE_EXCLUSIONS)];
  requireValue(actual.length === declared.length && new Set(declared).size === declared.length &&
    actual.every(name => declared.includes(name)), 'Purge rules do not cover the installed schema.', 'store_purge_schema_coverage');
}

function seedScopePlan(tx: StoreTransaction, target: Target) {
  type Selection = { scope_id: string; account_id: string | null };
  const selected: Selection | undefined = (() => {
    switch (target.kind) {
      case 'account': return tx.prepare<[string], Selection>(
        'SELECT scope_id,id AS account_id FROM source_accounts WHERE id=?').get(target.id);
      case 'import': return tx.prepare<[string], Selection>(
        'SELECT scope_id,account_id FROM imports WHERE id=?').get(target.id);
      case 'dashboard': return tx.prepare<[string, string], Selection>(`SELECT scope_id,NULL AS account_id
        FROM summary_generations WHERE id=? AND scope_id=id AND algorithm_version=?`).get(target.id, DASHBOARD_ALGORITHM);
      case 'decision-journal': {
        const digest = decisionJournalId(target.id);
        return tx.prepare<[string, string], Selection>(`SELECT scope_id,NULL AS account_id FROM legacy_inputs
          WHERE digest=? AND scope_id=? AND kind='decisions' AND metadata_json='{}'`).get(digest, `decision-${digest}`);
      }
    }
  })();
  requireValue(selected, 'The requested scope is not registered.', 'store_purge_scope_missing');
  const kind = target.kind === 'dashboard' ? 'generation' : target.kind === 'decision-journal' ? 'decision' : target.kind;
  requireValue(tx.prepare('SELECT 1 FROM privacy_scopes WHERE id=? AND kind=?').get(selected.scope_id, kind),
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
    UNION ALL SELECT 1 FROM purge_scopes WHERE id=? OR id GLOB ? LIMIT 1`)
    .get(accountWide, selected.account_id, selected.account_id, accountWide, target.id, STORE_SCOPE, `${PURGE_SCOPE_PREFIX}*`),
  'Purge would cross an independent account, import, or active-store scope.', 'store_purge_scope_conflict');
  if (selected.account_id === null) {
    requireValue(!tx.prepare(`SELECT 1 FROM privacy_scopes WHERE id IN (SELECT id FROM purge_scopes)
      AND NOT (kind='generation' OR (?='decision-journal' AND kind='decision'))
      UNION ALL SELECT 1 FROM legacy_inputs WHERE ${scoped} AND digest<>? AND
        NOT (kind='decisions' AND json_extract(metadata_json,'$.schemaVersion') IS 2
          AND json_extract(metadata_json,'$.workbookId') IS ?) LIMIT 1`)
      .get(target.kind, target.kind === 'decision-journal' ? decisionJournalId(target.id) : '', target.id),
    'Purge would cross an independent directory or decision journal.', 'store_purge_scope_conflict');
  }
  return selected.account_id;
}

function stagePurge(tx: StoreTransaction, target: Target, journal: string): void {
  assertRuleCoverage(tx);
  requireValue(!tx.prepare('SELECT 1 FROM privacy_scopes WHERE id GLOB ? AND id<>? LIMIT 1')
    .get(`${PURGE_SCOPE_PREFIX}*`, journal),
  'Finish pending maintenance for the original scope before starting another purge.', 'store_purge_pending');
  if (tx.prepare('SELECT 1 FROM privacy_scopes WHERE id=?').get(journal)) return;
  const account = seedScopePlan(tx, target);
  const artifacts = target.kind === 'account' ? `${scoped} OR account_id=?` :
    target.kind === 'import' ? `${scoped} OR import_id=?` : scoped;
  const artifactArgs = account === null ? [] : [target.id];
  requireValue(!tx.prepare(`SELECT 1 FROM private_artifacts WHERE (${artifacts}) AND
    ((? IS NULL AND (account_id IS NOT NULL OR import_id IS NOT NULL OR NOT
      (kind='dashboard' OR (?='decision-journal' AND kind='decision-recovery'))))
      OR account_id<>? OR (?='import' AND import_id<>?)
      OR relative_path COLLATE NOCASE IN (${[STORE_FILE, ...STORE_SIDECARS].map(() => '?').join(',')}))`)
    .get(...artifactArgs, account, target.kind, account, target.kind, target.id, STORE_FILE, ...STORE_SIDECARS),
  'Registered copies conflict with the selected scope or active store.', 'store_purge_scope_conflict');
  tx.prepare('INSERT INTO privacy_scopes VALUES(?,?)').run(journal, 'generation');
  tx.prepare(`UPDATE private_artifacts SET scope_id=?,account_id=NULL,import_id=NULL,
    disposition=CASE WHEN kind IN ('dashboard','decision-recovery') AND disposition='pending' THEN 'pending' ELSE 'cleanup-required' END
    WHERE ${artifacts}`).run(journal, ...artifactArgs);

  tx.prepare(`CREATE TEMP TABLE purged_legacy AS SELECT digest FROM legacy_inputs WHERE ${scoped}`).run();
  tx.prepare(`CREATE TEMP TABLE purged_events AS SELECT DISTINCT event_id FROM event_evidence WHERE ${scoped}`).run();
  if (target.kind === 'import') stageLegacyIdentitySupport(tx, account);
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

function stageLegacyIdentitySupport(tx: StoreTransaction, account: string): void {
  tx.prepare('CREATE TEMP TABLE legacy_identity_support (id TEXT, scope_id TEXT, PRIMARY KEY (id, scope_id))').run();
  const support = tx.prepare(`INSERT INTO legacy_identity_support VALUES(?,?) ON CONFLICT DO NOTHING`);
  const observations = tx.prepare<[string], { record_key: string; scope_id: string }>(`SELECT DISTINCT o.record_key,o.scope_id
    FROM observations o JOIN imports i ON i.id=o.import_id
    WHERE o.account_id=? AND o.record_type='identity' AND o.shard_key='legacy-collection'
      AND i.adapter='heartbeat' AND i.profile='legacy-collection'`).all(account);
  for (const row of observations) support.run(legacyIdentityId(row.record_key), row.scope_id);
  // Older legacy imports stored their native identity rows at account scope.
  tx.prepare(`UPDATE source_identities SET scope_id=COALESCE((SELECT s.scope_id FROM legacy_identity_support s
      WHERE s.id=source_identities.id AND s.scope_id IN (SELECT id FROM purge_scopes) ORDER BY s.scope_id LIMIT 1),scope_id)
    WHERE account_id=? AND namespace='legacy-collection' AND import_id IS NULL
      AND scope_id=(SELECT scope_id FROM source_accounts WHERE id=?)`).run(account, account);
}

function preserveSharedMetadata(tx: StoreTransaction): void {
  for (const [table, evidence, eventKey, extra, canShare] of [
    ['threads', [['observations', 'thread_id'], ['thread_memberships', 'thread_id']], 'thread_id',
      ' UNION ALL SELECT scope_id FROM source_identities WHERE thread_id=threads.id AND import_id IS NOT NULL AND scope_id NOT IN (SELECT id FROM purge_scopes)', '1'],
    ['source_identities', [['observations', 'sender_id'], ['observation_recipients', 'identity_id'],
      ['thread_memberships', 'identity_id']], 'sender_id',
      ` UNION ALL SELECT scope_id FROM legacy_identity_support WHERE id=source_identities.id
        AND source_identities.namespace='legacy-collection' AND scope_id NOT IN (SELECT id FROM purge_scopes)`,
      'import_id IS NULL']
  ] as const) {
    const support = evidence.map(([from, column]: readonly [string, string]) =>
      `SELECT scope_id FROM ${from} WHERE ${column}=${table}.id`).join(' UNION ALL ');
    // Keep an actual supporting import as owner so its later purge reevaluates the remaining evidence.
    tx.prepare(`UPDATE ${table} SET scope_id=COALESCE((${support}
      UNION ALL SELECT s.scope_id FROM event_evidence s JOIN events e ON e.id=s.event_id
        WHERE e.${eventKey}=${table}.id${extra} ORDER BY scope_id LIMIT 1),scope_id)
      WHERE ${scoped} AND ${canShare}`).run();
  }
}

function removeCopies(location: StoreLocation, copies: Artifact[], registered: ReadonlySet<string>,
  forget: (copy: Artifact, removed: boolean) => void): Problem[] {
  const problems: Problem[] = [];
  const sidecar = (file: string) => SQLITE_SIDECAR_SUFFIXES.some(suffix => file.toLowerCase().endsWith(suffix));
  const abandonedFolders = new Set<string>();
  for (const copy of copies) {
    if (sidecar(copy.relative_path)) { problems.push('sqlite-sidecar-unresolved'); continue; }
    try {
      const pending = copy.disposition === 'pending';
      const unpublished = pending && copy.kind === 'dashboard' &&
        /^(heartbeat-dashboard-[a-f0-9]{64})\/([a-z-]+\.html)$/.exec(copy.relative_path);
      const unwrittenExport = pending && copy.kind === 'decision-recovery' &&
        /^heartbeat-decision-recovery-[a-z0-9_-]{1,64}\.json$/i.test(copy.relative_path);
      const folder = unpublished && TRIAGE_SYNC_PAGES.includes(unpublished[2]) && path.join(location.root, unpublished[1]);
      if (folder && !fs.lstatSync(folder, { throwIfNoEntry: false })) { forget(copy, false); continue; }
      const file = artifactPath(location, copy.relative_path, true);
      if (folder && !abandonedFolders.has(folder) && fs.readdirSync(folder).some(name => {
        const page = /^([a-z-]+\.html)\.[a-f0-9-]{36}\.tmp$/i.exec(name)?.[1];
        return page !== undefined && TRIAGE_SYNC_PAGES.includes(page.toLowerCase());
      })) {
        abandonedFolders.add(folder);
        problems.push('unregistered-remnant');
      }
      if (folder && abandonedFolders.has(folder)) continue;
      if (!fs.lstatSync(file, { throwIfNoEntry: false })) {
        if (folder || unwrittenExport) forget(copy, false);
        else problems.push('missing-copy');
        continue;
      }
      if (!copy.digest) { problems.push('copy-unverifiable'); continue; }
      if (artifactDigest(location, copy.relative_path) !== copy.digest) { problems.push('copy-changed'); continue; }
      if ((/\.(?:sqlite3?|db)$/i.test(file) || copy.kind === 'backup' || copy.kind === 'store') &&
        SQLITE_SIDECAR_SUFFIXES.some(suffix => registered.has(`${copy.relative_path}${suffix}`.toLowerCase()) ||
          fs.lstatSync(file + suffix, { throwIfNoEntry: false }))) {
        // Checkpointing a copy could change its verified bytes or remove sidecars before the journal can commit.
        problems.push('sqlite-sidecar-unresolved'); continue;
      }
      fs.unlinkSync(artifactPath(location, copy.relative_path));
    } catch (error) {
      if (!errorCode(error)) throw error;
      problems.push('copy-not-removable'); continue;
    }
    forget(copy, true);
  }
  return problems;
}

export function purgeStoreScope(location: StoreLocation, target: Target): {
  status: 'complete' | 'incomplete'; removedCopies: number; problems: Problem[]; coverage: 'registered-local-copies-only';
} {
  requireSyntheticV2(location?.dataClass);
  requireValue(target && ['account', 'import', 'dashboard', 'decision-journal'].includes(target.kind) && isText(target.id),
    'Select exactly one registered account, import, dashboard generation or decision journal.', 'invalid_store_scope');
  const journal = `${PURGE_SCOPE_PREFIX}${hashJSON([target.kind, target.id])}`;
  const { result, sidecarsClean } = maintainInteractionStore(location, ({ root, write, compact }) => {
    write(tx => stagePurge(tx, target, journal));
    const { copies, tracked } = write(tx => ({
      copies: tx.prepare<[string], Artifact>(
        'SELECT id,relative_path,digest,kind,disposition FROM private_artifacts WHERE scope_id=? ORDER BY id').all(journal),
      tracked: new Set(tx.prepare<[], string>('SELECT relative_path FROM private_artifacts')
        .pluck().all().map(name => name.toLowerCase()))
    }));
    let removedCopies = 0;
    const problems = removeCopies({ dataClass: 'synthetic', root }, copies, tracked, (copy, removed) => {
      write(tx => tx.prepare('DELETE FROM private_artifacts WHERE scope_id=? AND id=?').run(journal, copy.id));
      tracked.delete(copy.relative_path.toLowerCase());
      if (removed) removedCopies++;
    });
    if (fs.readdirSync(root).some(name => /^heartbeat-(?:(?:init|backup)-.*\.sqlite3(?:-wal|-shm|-journal)?|export-.*\.(?:json|tmp)|decision-recovery-[a-z0-9_-]{1,64}\.[a-f0-9-]{36}\.tmp)$/i.test(name)
      && !tracked.has(name.toLowerCase()))) problems.push('unregistered-remnant');
    compact();
    return { removedCopies, problems, generation: write(tx => tx.metadata.generation) };
  });
  const { removedCopies, problems, generation } = result;
  if (!sidecarsClean) problems.push('store-sidecar-unresolved');
  if (problems.length === 0) finishStorePurge(location, journal, generation);
  return { removedCopies, problems, status: problems.length === 0 ? 'complete' : 'incomplete',
    coverage: 'registered-local-copies-only' };
}
