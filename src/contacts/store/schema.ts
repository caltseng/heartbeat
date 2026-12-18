export const STORE_SCHEMA_VERSION = 1;
export const PRIVATE_POLICY_VERSION = 1;
export const STORE_APPLICATION_ID = 0x48425432;

export const SCOPE_TABLES = [
  'directory_snapshots', 'people', 'households', 'contact_methods', 'tag_catalogue', 'person_tags',
  'person_aliases', 'mapping_revisions', 'identity_review_history', 'source_accounts', 'source_identities',
  'identity_bindings', 'imports', 'threads', 'thread_memberships', 'observations', 'observation_recipients', 'event_evidence',
  'outreach_decisions', 'decision_members', 'legacy_target_crosswalk', 'curated_edit_proposals',
  'tag_draft_skips', 'graph_preferences', 'summary_generations', 'summary_support', 'private_artifacts',
  'legacy_inputs', 'legacy_records', 'legacy_reconciliation'
] as const;

export const SCOPE_EXCLUSIONS = {
  store_metadata: 'Singleton schema, class and generation marker; no source payload.',
  privacy_scopes: 'Purge roots, deleted after their payload and support edges.',
  privacy_scope_support: 'Scope dependency edges, not independent payload.',
  events: 'Shared metadata; retain while any event_evidence edge supports it.'
} as const;

const scope = 'scope_id TEXT NOT NULL REFERENCES privacy_scopes(id)';
const evidenceTime = `
  time_precision TEXT NOT NULL CHECK(time_precision IN ('instant', 'day', 'unknown')),
  occurred_at TEXT, occurred_on TEXT, source_timezone TEXT,
  CHECK((time_precision = 'instant' AND occurred_at IS NOT NULL AND occurred_on IS NULL)
     OR (time_precision = 'day' AND occurred_at IS NULL AND occurred_on IS NOT NULL)
     OR (time_precision = 'unknown' AND occurred_at IS NULL AND occurred_on IS NULL))`;

export const STORE_DDL = `
PRAGMA application_id = ${STORE_APPLICATION_ID};
PRAGMA user_version = ${STORE_SCHEMA_VERSION};
CREATE TABLE store_metadata (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
  schema_version INTEGER NOT NULL,
  data_class TEXT NOT NULL CHECK(data_class IN ('synthetic', 'private')),
  generation INTEGER NOT NULL CHECK(generation >= 0),
  private_policy_version INTEGER NOT NULL
) STRICT;
CREATE TRIGGER store_metadata_identity BEFORE UPDATE OF schema_version, data_class, private_policy_version ON store_metadata
BEGIN SELECT RAISE(ABORT, 'Store identity is immutable during ordinary writes'); END;
CREATE TRIGGER store_metadata_delete BEFORE DELETE ON store_metadata
BEGIN SELECT RAISE(ABORT, 'Store identity cannot be deleted'); END;

CREATE TABLE privacy_scopes (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('directory', 'account', 'import', 'decision', 'generation'))
) STRICT;
CREATE TABLE privacy_scope_support (
  scope_id TEXT NOT NULL REFERENCES privacy_scopes(id),
  support_id TEXT NOT NULL REFERENCES privacy_scopes(id),
  PRIMARY KEY(scope_id, support_id), CHECK(scope_id <> support_id)
) STRICT;
CREATE INDEX privacy_scope_support_reverse ON privacy_scope_support(support_id, scope_id);

CREATE TABLE directory_snapshots (
  id TEXT PRIMARY KEY, ${scope},
  workbook_id TEXT NOT NULL, contract_version INTEGER NOT NULL,
  source_digest TEXT NOT NULL, revision_evidence TEXT, observed_at TEXT, applied_generation INTEGER NOT NULL,
  UNIQUE(workbook_id, contract_version, source_digest)
) STRICT;
CREATE TABLE households (
  id TEXT PRIMARY KEY, ${scope}, snapshot_id TEXT REFERENCES directory_snapshots(id),
  label TEXT NOT NULL, interval_months INTEGER CHECK(interval_months BETWEEN 1 AND 1200),
  sheet_id TEXT, sheet_row INTEGER
) STRICT;
CREATE TABLE people (
  id TEXT PRIMARY KEY, ${scope}, snapshot_id TEXT REFERENCES directory_snapshots(id),
  name TEXT, household_id TEXT REFERENCES households(id), is_self INTEGER CHECK(is_self IN (0,1)),
  interval_months INTEGER CHECK(interval_months BETWEEN 1 AND 1200), sheet_id TEXT, sheet_row INTEGER
) STRICT;
CREATE TABLE contact_methods (
  id TEXT PRIMARY KEY, ${scope}, snapshot_id TEXT REFERENCES directory_snapshots(id),
  person_id TEXT REFERENCES people(id), household_id TEXT REFERENCES households(id),
  kind TEXT NOT NULL CHECK(kind IN ('email','phone')), raw_value TEXT NOT NULL, normalized_key TEXT,
  label TEXT, is_primary INTEGER NOT NULL CHECK(is_primary IN (0,1)),
  sheet_id TEXT, sheet_row INTEGER, sheet_column TEXT,
  CHECK((person_id IS NOT NULL) <> (household_id IS NOT NULL)),
  CHECK(is_primary = 0 OR person_id IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX one_person_primary_method ON contact_methods(person_id, kind) WHERE is_primary = 1;
CREATE INDEX method_comparison ON contact_methods(kind, normalized_key);
CREATE TABLE tag_catalogue (
  id TEXT PRIMARY KEY, ${scope}, snapshot_id TEXT REFERENCES directory_snapshots(id),
  label TEXT NOT NULL, normalized_key TEXT NOT NULL,
  parent_id TEXT REFERENCES tag_catalogue(id) DEFERRABLE INITIALLY DEFERRED,
  sheet_id TEXT, sheet_row INTEGER, CHECK(id <> parent_id), UNIQUE(scope_id, normalized_key)
) STRICT;
CREATE TABLE person_tags (
  person_id TEXT NOT NULL REFERENCES people(id), position INTEGER NOT NULL CHECK(position >= 0), ${scope},
  tag_id TEXT REFERENCES tag_catalogue(id), explicit_label TEXT NOT NULL, normalized_key TEXT NOT NULL,
  PRIMARY KEY(person_id, position), UNIQUE(person_id, normalized_key)
) STRICT;

CREATE TABLE legacy_inputs (
  digest TEXT PRIMARY KEY, ${scope}, kind TEXT NOT NULL CHECK(kind IN ('collection','identity-review','mapping-view','decisions')),
  metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json)), imported_generation INTEGER NOT NULL,
  canonical_digest TEXT NOT NULL
) STRICT;
CREATE TABLE legacy_records (
  input_digest TEXT NOT NULL REFERENCES legacy_inputs(digest), record_key TEXT NOT NULL, ${scope},
  record_json TEXT NOT NULL CHECK(json_valid(record_json)), PRIMARY KEY(input_digest, record_key)
) STRICT;
CREATE TABLE legacy_reconciliation (
  input_digest TEXT NOT NULL REFERENCES legacy_inputs(digest), record_key TEXT NOT NULL, ${scope},
  reference_json TEXT NOT NULL CHECK(json_valid(reference_json)), PRIMARY KEY(input_digest, record_key)
) STRICT;
CREATE TABLE mapping_revisions (
  id TEXT PRIMARY KEY, ${scope}, revision INTEGER NOT NULL CHECK(revision >= 0), collection_digest TEXT,
  input_digest TEXT REFERENCES legacy_inputs(digest), view_json TEXT NOT NULL CHECK(json_valid(view_json)),
  reviewed_at TEXT, UNIQUE(scope_id, revision, collection_digest)
) STRICT;
CREATE TABLE person_aliases (
  alias_id TEXT PRIMARY KEY, ${scope}, person_id TEXT NOT NULL REFERENCES people(id),
  mapping_id TEXT REFERENCES mapping_revisions(id) ON DELETE SET NULL, CHECK(alias_id <> person_id)
) STRICT;
CREATE TABLE identity_review_history (
  mapping_id TEXT NOT NULL REFERENCES mapping_revisions(id), revision INTEGER NOT NULL CHECK(revision > 0),
  ${scope}, collection_digest TEXT, reviewed_at TEXT,
  entry_json TEXT NOT NULL CHECK(json_valid(entry_json)), PRIMARY KEY(mapping_id, revision)
) STRICT;
CREATE TRIGGER review_history_append_only BEFORE UPDATE ON identity_review_history
BEGIN SELECT RAISE(ABORT, 'Identity review history is append-only'); END;

CREATE TABLE source_accounts (
  id TEXT PRIMARY KEY, ${scope}, platform TEXT NOT NULL, account_ref TEXT NOT NULL,
  UNIQUE(platform, account_ref), UNIQUE(id, scope_id)
) STRICT;
CREATE TABLE imports (
  id TEXT PRIMARY KEY, ${scope}, account_id TEXT NOT NULL REFERENCES source_accounts(id),
  adapter TEXT NOT NULL, profile TEXT NOT NULL, adapter_version TEXT NOT NULL,
  archive_digest TEXT NOT NULL, retrieved_at TEXT, exported_at TEXT, observed_at TEXT,
  status TEXT NOT NULL CHECK(status IN ('complete','partial','failed','unsupported')),
  counts_json TEXT NOT NULL CHECK(json_valid(counts_json)), errors_json TEXT NOT NULL CHECK(json_valid(errors_json)),
  coverage_json TEXT NOT NULL CHECK(json_valid(coverage_json)), retention_basis TEXT NOT NULL, expires_at TEXT NOT NULL,
  imported_generation INTEGER NOT NULL,
  UNIQUE(account_id, profile, archive_digest), UNIQUE(scope_id), UNIQUE(id, account_id), UNIQUE(id, account_id, scope_id)
) STRICT;
CREATE INDEX imports_archive_digest ON imports(archive_digest);
CREATE TABLE threads (
  id TEXT PRIMARY KEY, ${scope}, account_id TEXT NOT NULL REFERENCES source_accounts(id),
  namespace TEXT NOT NULL, native_key TEXT NOT NULL,
  classification TEXT NOT NULL CHECK(classification IN ('direct','group','unknown')),
  UNIQUE(account_id, namespace, native_key), UNIQUE(id, account_id)
) STRICT;
CREATE TABLE source_identities (
  id TEXT PRIMARY KEY, ${scope}, account_id TEXT NOT NULL REFERENCES source_accounts(id),
  namespace TEXT NOT NULL, native_key TEXT NOT NULL, display_name TEXT, is_self INTEGER CHECK(is_self IN (0,1)),
  import_id TEXT, thread_id TEXT, reviewed_slot TEXT,
  CHECK((import_id IS NULL AND thread_id IS NULL AND reviewed_slot IS NULL)
     OR (import_id IS NOT NULL AND thread_id IS NOT NULL AND reviewed_slot IS NOT NULL)),
  FOREIGN KEY(import_id, account_id, scope_id) REFERENCES imports(id, account_id, scope_id),
  FOREIGN KEY(thread_id, account_id) REFERENCES threads(id, account_id),
  UNIQUE(account_id, namespace, native_key), UNIQUE(id, account_id), UNIQUE(import_id, thread_id, reviewed_slot)
) STRICT;
CREATE TABLE identity_bindings (
  id TEXT PRIMARY KEY, ${scope}, identity_id TEXT NOT NULL REFERENCES source_identities(id),
  person_id TEXT NOT NULL REFERENCES people(id), mapping_id TEXT REFERENCES mapping_revisions(id),
  reviewed_at TEXT, review_ref TEXT NOT NULL, supersedes_id TEXT REFERENCES identity_bindings(id)
) STRICT;
CREATE INDEX identity_bindings_identity ON identity_bindings(identity_id);
CREATE TABLE thread_memberships (
  id TEXT PRIMARY KEY, ${scope}, account_id TEXT NOT NULL, import_id TEXT NOT NULL, thread_id TEXT NOT NULL,
  identity_id TEXT NOT NULL, valid_from TEXT, valid_until TEXT, evidence_ref TEXT NOT NULL,
  FOREIGN KEY(import_id, account_id, scope_id) REFERENCES imports(id, account_id, scope_id),
  FOREIGN KEY(thread_id, account_id) REFERENCES threads(id, account_id),
  FOREIGN KEY(identity_id, account_id) REFERENCES source_identities(id, account_id)
) STRICT;
CREATE TABLE observations (
  id TEXT PRIMARY KEY, ${scope}, account_id TEXT NOT NULL, import_id TEXT NOT NULL, thread_id TEXT,
  shard_key TEXT NOT NULL, record_key TEXT NOT NULL, revision_key TEXT NOT NULL, record_type TEXT NOT NULL,
  native_event_key TEXT, sender_id TEXT, provenance_ref TEXT NOT NULL,
  classification TEXT NOT NULL CHECK(classification IN ('direct','group','unknown')),
  direction TEXT NOT NULL CHECK(direction IN ('incoming','outgoing','unknown')),
  ${evidenceTime},
  FOREIGN KEY(import_id, account_id, scope_id) REFERENCES imports(id, account_id, scope_id),
  FOREIGN KEY(thread_id, account_id) REFERENCES threads(id, account_id),
  FOREIGN KEY(sender_id, account_id) REFERENCES source_identities(id, account_id),
  UNIQUE(import_id, shard_key, record_key, revision_key), UNIQUE(id, account_id, scope_id)
) STRICT;
CREATE TABLE observation_recipients (
  observation_id TEXT NOT NULL, account_id TEXT NOT NULL, ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
  ${scope}, identity_id TEXT, role TEXT NOT NULL,
  PRIMARY KEY(observation_id, ordinal),
  FOREIGN KEY(observation_id, account_id, scope_id) REFERENCES observations(id, account_id, scope_id),
  FOREIGN KEY(identity_id, account_id) REFERENCES source_identities(id, account_id)
) STRICT;
CREATE TABLE events (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES source_accounts(id), thread_id TEXT,
  person_id TEXT REFERENCES people(id), sender_id TEXT,
  event_type TEXT NOT NULL, stable_event_key TEXT,
  classification TEXT NOT NULL CHECK(classification IN ('direct','group','unknown')),
  direction TEXT NOT NULL CHECK(direction IN ('incoming','outgoing','unknown')),
  ${evidenceTime},
  FOREIGN KEY(thread_id, account_id) REFERENCES threads(id, account_id),
  FOREIGN KEY(sender_id, account_id) REFERENCES source_identities(id, account_id),
  UNIQUE(account_id, stable_event_key), UNIQUE(id, account_id)
) STRICT;
CREATE INDEX events_person_time ON events(person_id, occurred_at, occurred_on, id);
CREATE INDEX events_thread_time ON events(thread_id, occurred_at, occurred_on, id);
CREATE TABLE event_evidence (
  event_id TEXT NOT NULL, observation_id TEXT NOT NULL, account_id TEXT NOT NULL, ${scope},
  PRIMARY KEY(event_id, observation_id),
  FOREIGN KEY(event_id, account_id) REFERENCES events(id, account_id),
  FOREIGN KEY(observation_id, account_id, scope_id) REFERENCES observations(id, account_id, scope_id)
) STRICT;
CREATE INDEX event_evidence_observation ON event_evidence(observation_id);

CREATE TABLE outreach_decisions (
  operation_id TEXT PRIMARY KEY, ${scope}, target_kind TEXT NOT NULL CHECK(target_kind IN ('person','household','orphan')),
  target_id TEXT, action TEXT NOT NULL CHECK(action IN ('snooze','reached_out','undo','return','correction')),
  effective_at TEXT, effective_on TEXT, until_on TEXT, timezone_basis TEXT NOT NULL,
  supersedes_operation_id TEXT REFERENCES outreach_decisions(operation_id) DEFERRABLE INITIALLY DEFERRED,
  legacy_key TEXT, legacy_namespace TEXT, legacy_value_json TEXT CHECK(json_valid(legacy_value_json)),
  CHECK((target_kind = 'orphan') = (target_id IS NULL)), CHECK(effective_at IS NULL OR effective_on IS NULL)
) STRICT;
CREATE INDEX outreach_decisions_target ON outreach_decisions(target_kind, target_id);
CREATE TABLE decision_members (
  operation_id TEXT NOT NULL REFERENCES outreach_decisions(operation_id), person_id TEXT NOT NULL REFERENCES people(id),
  ${scope}, PRIMARY KEY(operation_id, person_id)
) STRICT;
CREATE TABLE legacy_target_crosswalk (
  legacy_namespace TEXT NOT NULL, legacy_key TEXT NOT NULL, ${scope}, workbook_id TEXT, tab_id TEXT,
  target_kind TEXT CHECK(target_kind IN ('person','household')), target_id TEXT,
  disposition TEXT NOT NULL CHECK(disposition IN ('resolved','unmatched','ambiguous','prior_target')),
  reviewed_members_json TEXT CHECK(json_valid(reviewed_members_json)),
  PRIMARY KEY(legacy_namespace, legacy_key), CHECK((target_kind IS NULL) = (target_id IS NULL)),
  CHECK(disposition <> 'resolved' OR target_id IS NOT NULL)
) STRICT;
CREATE TABLE curated_edit_proposals (
  id TEXT PRIMARY KEY, ${scope}, person_id TEXT REFERENCES people(id),
  legacy_namespace TEXT, legacy_key TEXT, workbook_id TEXT, tab_id TEXT, legacy_person_id TEXT,
  field TEXT NOT NULL, proposed_json TEXT NOT NULL CHECK(json_valid(proposed_json)),
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','rejected','orphan')), expected_source_digest TEXT
) STRICT;
CREATE TABLE tag_draft_skips (
  legacy_namespace TEXT NOT NULL, legacy_key TEXT NOT NULL, ${scope},
  workbook_id TEXT NOT NULL, tab_id TEXT NOT NULL, legacy_person_id TEXT NOT NULL, person_id TEXT REFERENCES people(id),
  PRIMARY KEY(legacy_namespace, legacy_key)
) STRICT;
CREATE TABLE graph_preferences (
  id TEXT PRIMARY KEY, ${scope}, namespace TEXT NOT NULL, legacy_key TEXT,
  target_id TEXT, preference_json TEXT NOT NULL CHECK(json_valid(preference_json)),
  disposition TEXT NOT NULL CHECK(disposition IN ('reviewed','unresolved'))
) STRICT;
CREATE TABLE summary_generations (
  id TEXT PRIMARY KEY, ${scope}, input_generation INTEGER NOT NULL, policy_version TEXT NOT NULL,
  algorithm_version TEXT NOT NULL, built_at TEXT NOT NULL,
  lineage_json TEXT NOT NULL CHECK(json_valid(lineage_json)), exclusions_json TEXT NOT NULL CHECK(json_valid(exclusions_json)),
  publication_state TEXT NOT NULL CHECK(publication_state IN ('staged','published','superseded','invalidated'))
) STRICT;
CREATE TABLE summary_support (
  summary_id TEXT NOT NULL REFERENCES summary_generations(id), ${scope}, PRIMARY KEY(summary_id, scope_id)
) STRICT;
CREATE TABLE private_artifacts (
  id TEXT PRIMARY KEY, ${scope}, account_id TEXT REFERENCES source_accounts(id), import_id TEXT REFERENCES imports(id),
  kind TEXT NOT NULL CHECK(kind IN ('original','backup','compatibility-export','decision-recovery','dashboard','store','sidecar')),
  relative_path TEXT NOT NULL COLLATE NOCASE UNIQUE, digest TEXT, generation INTEGER NOT NULL,
  retention_basis TEXT NOT NULL, expires_at TEXT NOT NULL,
  disposition TEXT NOT NULL CHECK(disposition IN ('pending','retained','purged','cleanup-required')),
  CHECK(import_id IS NULL OR account_id IS NOT NULL),
  FOREIGN KEY(import_id, account_id, scope_id) REFERENCES imports(id, account_id, scope_id)
) STRICT;
${SCOPE_TABLES.map(table => `CREATE INDEX ${table}_scope ON ${table}(scope_id);`).join('\n')}
`;
