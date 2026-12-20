import { canonical, decodeJSON, hash, hashJSON, isDigest, object, publishText, readPrivateJSON, requireValue } from '../core/lib.ts';
import { isTimeZone } from '../core/period.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { applyChartEdit, chartTag, dashboardChartKey, decisionJournalId, legacyReachId, LEGACY_CHART, LEGACY_DRAFT,
  LEGACY_REACH, LEGACY_SKIP, TRANSFER_BYTES, TRANSFER_ROWS,
  type ChartChoices, type DecisionAcknowledgements, type DecisionOperation, type DecisionTarget,
  type DecisionTransfer } from '../model/decision-keys.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { parseFriendshipTags } from '../model/sheet-tables.ts';
import { readSheetSelectionInTransaction } from '../sheet/v2-cache.ts';
import { addScope, artifactPath, readInteractionStore, registerArtifact, validateRetention, writeInteractionStore,
  type Retention, type StoreLocation, type StoreTransaction } from './interaction-store.ts';
import { stageLegacyDecisions } from './legacy-migration.ts';

type Person = { id: string; householdId: string | null };
type LegacyRef = { kind: 'person' | 'household'; id: string; members: string[] };
type Crosswalk = LegacyRef & { disposition: 'resolved' | 'prior_target' };
type LegacyDecisionGroup = { candidates: DecisionOperation[]; ambiguous: number };
const OPERATION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const GRAPH_FIELDS = ['hide', 'show', 'business', 'person'] as const;
const MAX_RECEIPTS = 128;
const keyOf = (target: DecisionTarget) => JSON.stringify(target);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 2048 &&
  !/[\u0000-\u001f\u007f]/.test(value);
const validList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 5000 && value.every(text) &&
  new Set(value).size === value.length;
const isoDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const nullableText = (value: unknown): value is string | null => value === null || typeof value === 'string';
const guard: typeof requireValue = (condition, message, code = 'invalid_decision_transfer') =>
  requireValue(condition, message, code);

function parseValue(raw: string): unknown {
  return decodeJSON(Buffer.from(raw), 'Decision value');
}

function validateDecisionValue(raw: string) {
  const value = parseValue(raw);
  object(value, ['kind', 'on', 'until'], 'Outreach decision');
  guard((value.kind === 'snoozed' || value.kind === 'reached-out') && isoDay(value.on) &&
    isoDay(value.until) && value.until > value.on, 'Invalid outreach dates or decision kind.');
  return { kind: value.kind, on: value.on, until: value.until };
}

function validateTagDraft(raw: string) {
  const value = parseValue(raw);
  object(value, ['base', 'tags', 'editedAt', 'exportedAt'], 'Tag draft');
  guard(Array.isArray(value.base) && Array.isArray(value.tags) &&
    [value.editedAt, value.exportedAt].every(time => time == null ||
      typeof time === 'string' && Number.isFinite(Date.parse(time))), 'Invalid tag draft.');
  parseFriendshipTags(value.base);
  parseFriendshipTags(value.tags);
}

function validateChart(value: unknown) {
  object(value, [...GRAPH_FIELDS, 'combine', 'lines'], 'Graph preferences');
  guard(GRAPH_FIELDS.every(key => value[key] === undefined || validList(value[key])) &&
    Array.isArray(value.combine) && value.combine.length <= 5000 &&
    value.combine.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(text)),
  'Invalid graph preferences.');
  if (value.lines !== undefined) {
    object(value.lines, ['direct', 'text', 'group'], 'Graph lines');
    guard(Object.values(value.lines).every(field => typeof field === 'boolean'), 'Invalid graph lines.');
  }
  return value;
}

function chartEdit(raw: string) {
  const edit = parseValue(raw);
  object(edit, ['before', 'after'], 'Chart edit');
  function readChoices(input: unknown): ChartChoices {
    const { hide, show, combine, business, person, lines } = validateChart(input);
    object(lines, ['direct', 'text', 'group'], 'Graph lines');
    const { direct, text, group } = lines;
    guard(validList(hide) && validList(show) && validList(business) && validList(person) &&
      typeof direct === 'boolean' && typeof text === 'boolean' && typeof group === 'boolean', 'Incomplete graph edit.');
    return { hide, show, combine: combine as string[][], business, person, lines: { direct, text, group } };
  }
  return { before: readChoices(edit.before), after: readChoices(edit.after) };
}

function readOperation(input: unknown): DecisionOperation {
  object(input, ['id', 'previous', 'target', 'action', 'value', 'on', 'zone', 'legacyTab'], 'Decision operation');
  const { id, previous, target, action, value, on, zone, legacyTab } = input;
  guard(typeof id === 'string' && OPERATION_ID.test(id) && nullableText(previous) && previous !== id &&
    (previous === null || OPERATION_ID.test(previous) || isDigest(previous)) &&
    Array.isArray(target) && nullableText(value), 'Invalid decision operation identity.');
  const kind: unknown = target[0];
  let exclusionSource: string | undefined;
  if (legacyTab !== undefined) {
    guard(kind === 'reach-exclusion' && text(legacyTab), 'Invalid exclusion provenance.');
    exclusionSource = legacyTab;
  }
  const validZone = typeof zone === 'string' && zone.length <= 64 && isTimeZone(zone);
  if (kind === 'person' || kind === 'household') {
    guard(text(target[1]) && (kind === 'person' ? target.length === 2 :
      target.length === 4 && validList(target[2]) && validList(target[3]) && target[3].length > 0 &&
      [...target[2]].sort().join('\0') === target[2].join('\0') && [...target[3]].sort().join('\0') === target[3].join('\0') &&
      target[3].every((id: string) => target[2].includes(id))), 'Invalid outreach target or household member selection.');
    guard(isoDay(on) && (action === 'undo' && zone === null || validZone) &&
      (action === 'snooze' || action === 'reached_out' || action === 'return' || action === 'undo'),
    'Invalid outreach action or timezone.');
    if (value !== null) {
      const state = validateDecisionValue(value);
      guard(action === 'undo' || action === (state.kind === 'snoozed' ? 'snooze' : 'reached_out') && state.on === on,
        'Outreach action and state disagree.');
    } else guard(action === 'return' || action === 'undo', 'Outreach state is missing.');
    guard(action !== 'undo' || previous !== null, 'Undo needs a prior operation.');
  } else if (kind === 'reach-exclusion') {
    guard(target.length === 2 && text(target[1]) && isoDay(on) &&
      (action === 'exclude' && value === '1' && validZone ||
       action === 'restore' && value === null && validZone ||
       action === 'undo' && previous !== null && (value === null ? zone === null : value === '1' && validZone)),
    'Invalid person exclusion action or state.');
  } else {
    guard(on === null && zone === null && (kind === 'chart' ? action === kind && target.length === 1 && value !== null :
      (kind === 'draft' || kind === 'skip' || kind === 'tag-review') && action === kind && target.length === 2 && text(target[1])),
    'Invalid tag or graph operation.');
    if (value !== null) {
      if (kind === 'chart') chartEdit(value);
      if (kind === 'draft') validateTagDraft(value);
      if (kind === 'skip') guard(value === '1', 'Invalid skip state.');
      if (kind === 'tag-review') guard(['pending', 'business', 'done', 'reopened'].includes(value), 'Invalid tag review state.');
    }
  }
  return { id, previous, target: target as DecisionTarget, action: action as DecisionOperation['action'],
    value, on: on as string | null, zone: zone as string | null,
    ...(exclusionSource !== undefined && { legacyTab: exclusionSource }) };
}

function readTransfer(input: unknown): DecisionTransfer {
  object(input, ['schemaVersion', 'dataClass', 'workbookId', 'entries', 'operations'], 'Decision transfer');
  requireSyntheticV2(input.dataClass);
  guard(input.schemaVersion === 2 && text(input.workbookId) && Array.isArray(input.operations) &&
    input.entries && typeof input.entries === 'object' && !Array.isArray(input.entries), 'Invalid decision transfer.');
  const entries = Object.entries(input.entries);
  guard(entries.length + input.operations.length <= TRANSFER_ROWS && entries.every(([key, raw]) =>
    typeof raw === 'string' && key.length <= 8192 &&
    (key === LEGACY_CHART || [LEGACY_REACH, LEGACY_DRAFT, LEGACY_SKIP].some(prefix => key.startsWith(prefix)))),
  'Decision transfer contains unknown keys, invalid entries or too many rows.');
  const result = { schemaVersion: 2 as const, dataClass: input.dataClass, workbookId: input.workbookId,
    entries: Object.fromEntries(entries) as Record<string, string>, operations: input.operations.map(readOperation) };
  guard(Buffer.byteLength(JSON.stringify(result)) <= TRANSFER_BYTES, 'Decision transfer exceeds the byte limit.');
  return result;
}

function directory(tx: StoreTransaction, workbookId: string) {
  const selection = readSheetSelectionInTransaction(tx);
  guard(selection?.selected.contract === 'v2' && selection.selected.binding.selection.workbook.spreadsheetId === workbookId,
  'Decision transfer must match the installed directory.', 'decision_directory_mismatch');
  const people = tx.prepare<[string], Person>(`SELECT p.id,p.household_id AS householdId FROM people p WHERE p.scope_id=?
    AND p.is_self IS NOT 1 AND NOT EXISTS (SELECT 1 FROM person_aliases a WHERE a.alias_id=p.id)`).all(selection.scopeId);
  const byId = new Map(people.map(person => [person.id, person]));
  const members = new Map(tx.prepare<[string], { id: string }>('SELECT id FROM households WHERE scope_id=?')
    .all(selection.scopeId).map(({ id }) => [id, [] as string[]]));
  for (const { id, householdId } of people) {
    if (householdId !== null) members.get(householdId)?.push(id);
  }
  for (const list of members.values()) list.sort();
  return { byId, members, selection };
}

function legacyRefs(snapshot: ContactSnapshot) {
  const sheet = snapshot.sheet;
  guard(sheet, 'The pinned legacy snapshot must have a selected tab.');
  const refs = new Map<string, LegacyRef[]>(), chart = new Map<string, Set<string>>();
  function add(key: string, value: LegacyRef) {
    const list = refs.get(key) ?? [];
    list.push(value);
    refs.set(key, list);
  }
  const people = new Map(snapshot.contacts.map(person => [person.personId, person.id]));
  for (const person of snapshot.contacts) {
    const ref: LegacyRef = { kind: 'person', id: person.id, members: [] };
    add(LEGACY_REACH + legacyReachId(snapshot.namespace, sheet.selectedTab, 'person', person.sourceKey), ref);
    for (const prefix of [LEGACY_DRAFT, LEGACY_SKIP]) add(prefix + JSON.stringify([sheet.spreadsheetId, sheet.selectedTab, person.id]), ref);
    const tag = chartTag(person.displayName ?? '', person.sourceKey);
    const ids = chart.get(tag) ?? new Set<string>();
    ids.add(person.id);
    chart.set(tag, ids);
  }
  for (const [id, row] of Object.entries(sheet.households)) add(
    LEGACY_REACH + legacyReachId(snapshot.namespace, sheet.selectedTab, 'household', id),
    { kind: 'household', id, members: row.people.map(member => people.get(member)).filter((v): v is string => v !== undefined).sort() });
  return { refs, chart, sheet };
}

function matchTarget(ref: LegacyRef | undefined, current: ReturnType<typeof directory>): Crosswalk | null {
  if (!ref) return null;
  if (ref.kind === 'person') return current.byId.has(ref.id) ? { ...ref, disposition: 'resolved' } : null;
  if (!ref.members.length) return null;
  return { ...ref, disposition: JSON.stringify(current.members.get(ref.id)) === JSON.stringify(ref.members) ?
    'resolved' : 'prior_target' };
}

function saveCrosswalk(tx: StoreTransaction, scope: string, transfer: DecisionTransfer, snapshot: ContactSnapshot | null,
  reviewedGraph: readonly string[], current: ReturnType<typeof directory>) {
  const legacy = snapshot && legacyRefs(snapshot);
  const namespace = snapshot?.namespace ?? 'legacy/unknown';
  const save = tx.prepare(`INSERT INTO legacy_target_crosswalk(legacy_namespace,legacy_key,scope_id,workbook_id,tab_id,
    target_kind,target_id,disposition,reviewed_members_json) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(legacy_namespace,legacy_key) DO UPDATE SET target_kind=excluded.target_kind,target_id=excluded.target_id,
      disposition=excluded.disposition,reviewed_members_json=excluded.reviewed_members_json
    WHERE legacy_target_crosswalk.target_id IS NULL AND excluded.target_id IS NOT NULL`);
  for (const [key, raw] of Object.entries(transfer.entries)) {
    if (key === LEGACY_CHART) continue;
    // The full tag key binds an identity; an outreach hash is never interpreted by name.
    const candidates = legacy?.refs.get(key) ?? [];
    const target = matchTarget(candidates.length === 1 ? candidates[0] : undefined, current);
    save.run(namespace, key, scope, legacy?.sheet.spreadsheetId ?? null, legacy?.sheet.selectedTab ?? null,
      target?.kind ?? null, target?.id ?? null, target?.disposition ?? (candidates.length > 1 ? 'ambiguous' : 'unmatched'),
      target?.kind === 'household' ? JSON.stringify(target.members) : null);
    if (!target) continue;
    if (key.startsWith(LEGACY_REACH)) {
      const operation = hashJSON(['heartbeat-legacy-outreach-v1', key, canonical(parseValue(raw))]);
      tx.prepare(`UPDATE outreach_decisions SET target_kind=?,target_id=? WHERE operation_id=? AND target_kind='orphan'`)
        .run(target.kind, target.id, operation);
    } else if (key.startsWith(LEGACY_DRAFT)) {
      tx.prepare(`UPDATE curated_edit_proposals SET person_id=?,status='pending' WHERE legacy_key=? AND status='orphan'`)
        .run(target.id, key);
    } else {
      tx.prepare('UPDATE tag_draft_skips SET person_id=? WHERE legacy_key=? AND person_id IS NULL').run(target.id, key);
    }
  }
  if (reviewedGraph.length) {
    const raw = transfer.entries[LEGACY_CHART];
    guard(legacy && raw !== undefined, 'Graph review needs the pinned legacy directory and original state.');
    const state = validateChart(parseValue(raw));
    const digest = hashJSON(canonical(state));
    const put = tx.prepare(`INSERT OR IGNORE INTO graph_preferences
      (id,scope_id,namespace,legacy_key,target_id,preference_json,disposition) VALUES(?,?,?,?,?,?,'reviewed')`);
    for (const tag of reviewedGraph) {
      const ids = legacy.chart.get(tag), id = ids?.size === 1 ? [...ids][0] : undefined;
      const fields = GRAPH_FIELDS.filter(field => {
        const values = state[field];
        return Array.isArray(values) && values.includes(tag);
      });
      const combined = (state.combine as string[][]).some(pair => pair.includes(tag));
      guard(id && current.byId.has(id) && (fields.length || combined), 'Reviewed graph tag is unresolved, ambiguous or not in the export.');
      put.run(hashJSON(['legacy-chart-review-v2', namespace, id, fields, digest]), scope, namespace, LEGACY_CHART, id,
        JSON.stringify({ tag, fields, input: digest }));
    }
  }
}

function readOperations(tx: StoreTransaction, journal: string): DecisionOperation[] {
  const size = tx.prepare<[string], { bytes: number | null }>(
    'SELECT SUM(length(CAST(record_json AS BLOB))) AS bytes FROM legacy_records WHERE input_digest=?').get(journal);
  guard((size?.bytes ?? 0) <= TRANSFER_BYTES, 'Decision journal exceeds its byte limit.', 'decision_budget_exhausted');
  const rows = tx.prepare<[string, number], { record_json: string }>(
    'SELECT record_json FROM legacy_records WHERE input_digest=? ORDER BY rowid LIMIT ?').all(journal, TRANSFER_ROWS + 1);
  guard(rows.length <= TRANSFER_ROWS, 'Decision journal exceeds its bounded operation limit.', 'decision_budget_exhausted');
  return rows.map(({ record_json }) => JSON.parse(record_json));
}

function storeOperation(tx: StoreTransaction, op: DecisionOperation, context: {
  workbook: string; current: ReturnType<typeof directory>; heads: Map<string, DecisionOperation>;
  legacy: Map<string, DecisionOperation>; reviewedPreview: { tab: string; ids: Set<string> } | null;
}) {
  const { workbook, current, heads, legacy, reviewedPreview } = context;
  const journal = decisionJournalId(workbook), scope = `decision-${journal}`, key = keyOf(op.target), raw = JSON.stringify(canonical(op));
  const existing = tx.prepare<[string, string], { record_json: string }>(
    'SELECT record_json FROM legacy_records WHERE input_digest=? AND record_key=?').get(journal, op.id);
  if (existing) {
    guard(existing.record_json === raw, 'Operation ID already refers to different content.', 'decision_conflict');
    return;
  }
  const prior = heads.get(key);
  const [kind, id] = op.target;
  guard(op.legacyTab === undefined || reviewedPreview?.tab === op.legacyTab && reviewedPreview.ids.has(id) && current.byId.has(id),
    'Preview exclusions need their exact reviewed legacy tab and a matching active person ID.', 'decision_directory_mismatch');
  const legacyOp = kind === 'person' || kind === 'household' ? legacy.get(key) : undefined;
  guard(op.previous === (prior?.id ?? legacyOp?.id ?? null), 'Decision changed since this page was generated; retain the export for review.', 'decision_conflict');
  if (op.action === 'return' || op.action === 'restore') {
    guard((prior ?? legacyOp)?.value != null, 'Clearing a decision requires active state on the exact original target.', 'decision_conflict');
  } else if (op.action !== 'undo' && kind !== 'chart') guard(kind === 'household' ? current.members.has(id) &&
    op.target[2].every(member => current.byId.has(member)) : current.byId.has(id),
  'Decision target is not in this directory.', 'decision_directory_mismatch');
  if (op.action === 'undo') {
    guard(prior, 'Undo requires an operation on the exact original target.', 'decision_conflict');
    const before = prior.previous ? tx.prepare<[string, string], { record_json: string }>(
      'SELECT record_json FROM legacy_records WHERE input_digest=? AND record_key=?').get(journal, prior.previous) : null;
    const expected: DecisionOperation | null = before ? JSON.parse(before.record_json) : null;
    const base = !expected && isDigest(prior.previous) ? tx.prepare<[string], { legacy_value_json: string }>(
      'SELECT legacy_value_json FROM outreach_decisions WHERE operation_id=?').get(prior.previous) : null;
    guard(op.value === (expected?.value ?? base?.legacy_value_json ?? null) &&
      op.zone === (expected?.value != null ? expected.zone : null),
    'Undo must restore the prior value and its timezone for the same target.', 'decision_conflict');
  }
  tx.prepare('INSERT INTO legacy_records VALUES(?,?,?,?)').run(journal, op.id, scope, raw);
  heads.set(key, op);
  if (kind === 'person' || kind === 'household') {
    const state = op.value === null ? null : validateDecisionValue(op.value);
    tx.prepare(`INSERT INTO outreach_decisions(operation_id,scope_id,target_kind,target_id,action,effective_on,until_on,
      timezone_basis,supersedes_operation_id) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(op.id, scope, kind, id, op.action, op.on, state?.until ?? null, op.zone ?? 'legacy/unknown', op.previous);
    if (kind === 'household') for (const member of op.target[3]) {
      tx.prepare('INSERT INTO decision_members SELECT ?,id,? FROM people WHERE id=?').run(op.id, scope, member);
    }
  } else if (kind === 'reach-exclusion') {
    // The journal owns the permanent state; index its person dependency as an outreach correction.
    tx.prepare(`INSERT INTO outreach_decisions(operation_id,scope_id,target_kind,target_id,action,effective_on,
      timezone_basis,supersedes_operation_id) VALUES(?,?,'person',?,?,?,?,?)`)
      .run(op.id, scope, id, op.action === 'undo' ? 'undo' : 'correction', op.on, op.zone ?? 'not_applicable', op.previous);
  } else if (kind === 'draft') {
    const superseded = prior ?? legacy.get(key);
    if (superseded) tx.prepare(`UPDATE curated_edit_proposals SET status='rejected' WHERE id=? AND status='pending'`).run(superseded.id);
    if (op.value !== null) tx.prepare(`INSERT INTO curated_edit_proposals(id,scope_id,person_id,workbook_id,field,proposed_json,status)
      VALUES(?,?,?,?,'tags',?,'pending')`).run(op.id, scope, id, workbook, op.value);
  } else if (kind === 'skip') {
    const namespace = `decision-v2:${workbook}`;
    if (op.value === '1') tx.prepare(`INSERT OR IGNORE INTO tag_draft_skips
      (legacy_namespace,legacy_key,scope_id,workbook_id,tab_id,legacy_person_id,person_id) VALUES(?,?,?,?,'v2',?,?)`)
      .run(namespace, key, scope, workbook, id, id);
    else tx.prepare('DELETE FROM tag_draft_skips WHERE legacy_namespace=? AND legacy_key=?').run(namespace, key);
  } else if (kind === 'chart') {
    tx.prepare(`INSERT INTO graph_preferences(id,scope_id,namespace,preference_json,disposition)
      VALUES(?,?,?,?,'reviewed')`).run(op.id, scope, `decision-v2:${workbook}`, op.value);
  }
}

interface ImportRequest extends StoreLocation, Retention {
  input: string;
  legacy?: { file: string; digest: string; reviewedHistoricalTab?: string };
  reviewedGraph?: readonly string[];
}

export function importDecisionTransfer(request: ImportRequest): { digest: string; generation: number } {
  requireSyntheticV2(request?.dataClass);
  validateRetention(request);
  guard(request.expiresAt > new Date().toISOString(), 'Decision recovery retention has expired.', 'store_expired_import');
  readInteractionStore(request, tx => tx.metadata);
  const file = artifactPath(request, request.input);
  const source = readPrivateJSON(file, request.dataClass, 'Decision transfer', TRANSFER_BYTES);
  const transfer = readTransfer(source.value);
  const snapshot = request.legacy ? (() => {
    const { file, digest, reviewedHistoricalTab } = request.legacy;
    guard(isDigest(digest) && (reviewedHistoricalTab === undefined || text(reviewedHistoricalTab)),
      'Supply the approved legacy snapshot byte digest and an exact title for a reviewed historical tab.');
    const legacy = readPrivateJSON(artifactPath(request, file), 'synthetic', 'Legacy directory');
    requireSyntheticV2(legacy.value?.dataClass);
    guard(legacy.inputDigest === digest, 'Legacy directory digest does not match.', 'legacy_digest_mismatch');
    const snapshot = projectPreviewSheet(legacy.originalBytes, 'synthetic');
    guard(snapshot.sheet?.spreadsheetId === transfer.workbookId, 'Legacy directory is for another workbook.');
    return snapshot;
  })() : null;
  const reviewedGraph = request.reviewedGraph ?? [];
  guard(validList(reviewedGraph), 'Invalid reviewed graph tag list.');
  const digest = source.inputDigest;
  writeInteractionStore(request, tx => {
    const current = directory(tx, transfer.workbookId), journal = decisionJournalId(transfer.workbookId);
    const binding = current.selection.selected.binding;
    const approvedTab = request.legacy?.reviewedHistoricalTab ?? binding.selection.contacts.title;
    guard(!snapshot || binding.selection.contract === 'preview-legacy' &&
      binding.namespace === snapshot.namespace && approvedTab === snapshot.sheet?.selectedTab,
    'Legacy snapshot does not match the recorded cutover namespace and tab.', 'decision_directory_mismatch');
    const archived = tx.prepare('SELECT 1 FROM legacy_inputs WHERE digest=?').get(digest);
    const inputArtifact = tx.prepare<[string], { digest: string; scope_id: string; kind: string; disposition: string; expires_at: string }>(
      'SELECT digest,scope_id,kind,disposition,expires_at FROM private_artifacts WHERE relative_path=? COLLATE NOCASE')
      .get(request.input);
    guard(!inputArtifact || inputArtifact.digest === digest && inputArtifact.kind === 'decision-recovery' &&
      inputArtifact.disposition === 'retained', 'Previously registered recovery bytes changed or are unavailable.', 'legacy_digest_mismatch');
    guard(!inputArtifact || inputArtifact.expires_at > new Date().toISOString(),
      'Previously registered decision recovery has expired.', 'store_expired_import');
    if (!archived) {
      guard(!tx.prepare(`SELECT 1 FROM legacy_inputs WHERE kind='decisions' AND json_extract(metadata_json,'$.schemaVersion')=2
        LIMIT 1 OFFSET ${MAX_RECEIPTS - 1}`).get(), 'Decision receipt budget exhausted.', 'decision_budget_exhausted');
      const scope = `decision-${digest}`, journalScope = `decision-${journal}`;
      const next = tx.metadata.generation + 1;
      ensureJournalEpoch(tx, journal);
      addScope(tx, scope, 'decision', [journalScope, ...(inputArtifact ? [inputArtifact.scope_id] : [])]);
      const metadata = JSON.stringify(canonical(transfer));
      tx.prepare(`INSERT INTO legacy_inputs VALUES(?,?,'decisions',?,?,?)`)
        .run(digest, scope, metadata, next, hash(metadata));
      stageLegacyDecisions(tx, transfer.entries, scope);
    }
    if (!inputArtifact) registerArtifact(tx, { id: hashJSON(['decision-recovery', request.input]), digest,
      scopeId: `decision-${digest}`, generation: tx.metadata.generation + 1, relativePath: request.input,
      kind: 'decision-recovery', disposition: 'retained', retentionBasis: request.retentionBasis, expiresAt: request.expiresAt });
    if (snapshot) {
      const recordKey = `dashboard-cutover-snapshot:${hash(approvedTab)}`;
      const evidence = JSON.stringify({ digest: snapshot.inputDigest, tab: approvedTab });
      const pinned = tx.prepare<[string, string], string>(`SELECT reference_json FROM legacy_reconciliation
        WHERE input_digest=? AND record_key=?`).pluck().get(journal, recordKey);
      guard(!pinned || pinned === evidence, 'Use the exact legacy snapshot pinned for this tab.', 'decision_directory_mismatch');
      if (!pinned) {
        guard(!tx.prepare(`SELECT 1 FROM legacy_reconciliation WHERE input_digest=? LIMIT 1 OFFSET ${MAX_RECEIPTS - 1}`)
          .get(journal), 'Reviewed legacy tab budget exhausted.', 'decision_budget_exhausted');
        tx.prepare(`INSERT INTO legacy_reconciliation VALUES(?,?,?,?)`).run(journal, recordKey, `decision-${journal}`, evidence);
      }
    }
    saveCrosswalk(tx, `decision-${digest}`, transfer, snapshot, reviewedGraph, current);
    if (!archived) {
      const ack = decisionAcknowledgements(tx, transfer.workbookId);
      const heads = new Map(ack.heads.map(op => [keyOf(op.target), op]));
      const legacy = new Map(ack.legacyHeads.map(op => [keyOf(op.target), op]));
      const reviewedPreview = snapshot ? { tab: approvedTab, ids: new Set(snapshot.contacts.map(person => person.id)) } : null;
      for (const op of transfer.operations) storeOperation(tx, op, { workbook: transfer.workbookId, current, heads, legacy, reviewedPreview });
      readOperations(tx, journal);
    }
  });
  return { digest, generation: readInteractionStore(request, tx => tx.metadata.generation) };
}

function retainedTransfer(tx: StoreTransaction, digest: string): DecisionTransfer {
  guard(isDigest(digest), 'Supply a digest returned by decision import.');
  const row = tx.prepare<[string, string, string], { metadata_json: string; canonical_digest: string }>(`SELECT metadata_json,canonical_digest
    FROM legacy_inputs i WHERE digest=? AND scope_id=? AND kind='decisions' AND json_extract(metadata_json,'$.schemaVersion')=2
    AND EXISTS(SELECT 1 FROM private_artifacts a WHERE a.digest=i.digest AND a.kind='decision-recovery'
      AND (a.scope_id=i.scope_id OR a.scope_id IN (SELECT support_id FROM privacy_scope_support WHERE scope_id=i.scope_id))
      AND a.disposition='retained' AND a.expires_at>?)`).get(digest, `decision-${digest}`, new Date().toISOString());
  guard(row, 'Decision transfer was not imported or has expired.', 'legacy_input_missing');
  const transfer = readTransfer(parseValue(row.metadata_json));
  guard(hashJSON(canonical(transfer)) === row.canonical_digest, 'Decision recovery data changed.', 'store_integrity_failure');
  return transfer;
}

export function readDecisionTransfer(location: StoreLocation, digest: string): DecisionTransfer {
  requireSyntheticV2(location?.dataClass);
  return readInteractionStore(location, tx => retainedTransfer(tx, digest));
}

export function saveDecisionTransfer(location: StoreLocation, digest: string, id: string, retention: Retention): string {
  requireSyntheticV2(location?.dataClass);
  guard(/^[A-Za-z0-9_-]{1,64}$/.test(id), 'Invalid export ID.');
  const name = `heartbeat-decision-recovery-${id}.json`, file = artifactPath(location, name, true);
  const content = writeInteractionStore(location, tx => {
    const value = JSON.stringify(canonical(retainedTransfer(tx, digest)));
    registerArtifact(tx, { ...retention, id: name, relativePath: name, scopeId: `decision-${digest}`,
      kind: 'decision-recovery', digest: hash(value), generation: tx.metadata.generation + 1, disposition: 'pending' });
    return value;
  });
  writeInteractionStore(location, tx => {
    guard(tx.prepare(`SELECT 1 FROM private_artifacts WHERE id=? AND digest=? AND expires_at>? AND disposition='pending'`)
      .get(name, hash(content), new Date().toISOString()) && JSON.stringify(canonical(retainedTransfer(tx, digest))) === content,
    'Decision recovery changed before export.', 'store_export_conflict');
    publishText(file, content);
    tx.prepare(`UPDATE private_artifacts SET disposition='retained' WHERE id=?`).run(name);
  });
  return name;
}

function ensureJournalEpoch(tx: StoreTransaction, journal: string): number {
  const saved = tx.prepare<[string], number>(`SELECT imported_generation FROM legacy_inputs WHERE digest=?`).pluck().get(journal);
  if (saved !== undefined) return saved;
  const scope = `decision-${journal}`, epoch = tx.metadata.generation + 1;
  addScope(tx, scope, 'decision');
  tx.prepare(`INSERT INTO legacy_inputs VALUES(?,?,'decisions','{}',?,?)`).run(journal, scope, epoch, hash('{}'));
  return epoch;
}

export function decisionAcknowledgements(tx: StoreTransaction, workbookId: string): DecisionAcknowledgements {
  requireSyntheticV2(tx.metadata.dataClass);
  const current = directory(tx, workbookId);
  const journal = decisionJournalId(workbookId), epoch = ensureJournalEpoch(tx, journal);
  guard(!tx.prepare(`SELECT 1 FROM legacy_inputs i WHERE i.kind='decisions'
    AND json_extract(i.metadata_json,'$.schemaVersion')=2 AND json_extract(i.metadata_json,'$.workbookId')=?
    AND NOT EXISTS (SELECT 1 FROM private_artifacts a
      WHERE a.digest=i.digest AND a.kind='decision-recovery' AND a.disposition='retained' AND a.expires_at>?
      AND (a.scope_id=i.scope_id OR a.scope_id IN (SELECT support_id FROM privacy_scope_support WHERE scope_id=i.scope_id)))
    LIMIT 1`).get(workbookId, new Date().toISOString()),
  'Decision recovery has expired or is unavailable; resolve retention before rebuilding.', 'store_expired_import');
  const operations = readOperations(tx, journal);
  const heads = [...new Map(operations.map(op => [keyOf(op.target), op])).values()];
  const transferred = tx.prepare<[string], { key: string; value: string }>(`SELECT DISTINCT e.key,e.value FROM legacy_inputs i,
    json_each(i.metadata_json,'$.entries') e WHERE i.kind='decisions'
    AND json_extract(i.metadata_json,'$.schemaVersion')=2 AND json_extract(i.metadata_json,'$.workbookId')=?
    ORDER BY e.key,e.value LIMIT ${TRANSFER_ROWS + 1}`).all(workbookId);
  guard(transferred.length <= TRANSFER_ROWS, 'Legacy decision acknowledgements exceed their bounded row limit.', 'decision_budget_exhausted');
  const acknowledgedBytes = transferred.reduce((sum, { key, value }) => sum + Buffer.byteLength(key) + Buffer.byteLength(value), 0);
  guard(acknowledgedBytes <= TRANSFER_BYTES, 'Legacy acknowledgements exceed their byte limit.', 'decision_budget_exhausted');
  const pinned = tx.prepare(`SELECT 1 FROM legacy_reconciliation
    WHERE input_digest=? AND record_key GLOB 'dashboard-cutover-snapshot:*' LIMIT 1`).get(journal);
  const walks = tx.prepare<[string, string], {
    legacy_key: string; target_kind: 'person' | 'household' | null; target_id: string | null;
    reviewed_members_json: string | null;
  }>(`SELECT legacy_key,target_kind,target_id,reviewed_members_json FROM legacy_target_crosswalk
    WHERE workbook_id=? AND tab_id IN (SELECT json_extract(reference_json,'$.tab') FROM legacy_reconciliation
      WHERE input_digest=? AND record_key GLOB 'dashboard-cutover-snapshot:*') ORDER BY rowid`).all(workbookId, journal);
  const walkByKey = new Map(walks.map(row => [row.legacy_key, row]));
  const distinct = new Map<string, Set<string>>();
  for (const { key, value } of transferred) {
    const values = distinct.get(key) ?? new Set<string>();
    values.add(value);
    distinct.set(key, values);
  }
  const entries = Object.fromEntries([...distinct].map(([key, values]) => [key, [...values]]));
  const unambiguous = (key: string) => new Set(entries[key].map(raw => hashJSON(canonical(parseValue(raw))))).size === 1;
  const legacyByTarget = new Map<string, LegacyDecisionGroup>();
  let orphans = Object.keys(entries).filter(key => key !== LEGACY_CHART && !walkByKey.has(key)).length;
  for (const [key, row] of walkByKey) {
    if (!entries[key]) continue;
    if (!row.target_id || !row.target_kind) { orphans++; continue; }
    const [raw] = entries[key];
    const target = matchTarget({ kind: row.target_kind, id: row.target_id, members: JSON.parse(row.reviewed_members_json ?? '[]') }, current);
    if (!target) { orphans++; continue; }
    const outreach = key.startsWith(LEGACY_REACH), kind = key.startsWith(LEGACY_DRAFT) ? 'draft' : 'skip';
    const decisionTarget: DecisionTarget = outreach ? (target.kind === 'household' ?
      ['household', target.id, target.members, target.members] : ['person', target.id]) : [kind, target.id];
    const identity = keyOf(decisionTarget);
    const group: LegacyDecisionGroup = legacyByTarget.get(identity) ?? { candidates: [], ambiguous: 0 };
    legacyByTarget.set(identity, group);
    if (!unambiguous(key)) { group.ambiguous++; continue; }
    const id = hashJSON(outreach ?
      ['heartbeat-legacy-outreach-v1', key, canonical(parseValue(raw))] : [key, canonical(parseValue(raw))]);
    let op: DecisionOperation;
    if (outreach) {
      const state = validateDecisionValue(raw);
      const original = tx.prepare<[string], { legacy_value_json: string }>(
        'SELECT legacy_value_json FROM outreach_decisions WHERE operation_id=?').get(id);
      guard(original, 'Original legacy outreach decision is missing.', 'store_integrity_failure');
      op = { id, previous: null, target: decisionTarget,
        action: state.kind === 'snoozed' ? 'snooze' : 'reached_out', value: original.legacy_value_json, on: state.on, zone: null };
    } else {
      op = { id, previous: null, target: decisionTarget, action: kind, value: raw, on: null, zone: null };
    }
    group.candidates.push(op);
  }
  const legacyHeads: DecisionOperation[] = [];
  for (const { candidates, ambiguous } of legacyByTarget.values()) {
    // Keep the first reviewed key as the parent if another tab records identical state.
    if (!ambiguous && new Set(candidates.map(op => hashJSON(canonical(parseValue(op.value))))).size === 1) legacyHeads.push(candidates[0]);
    else orphans += candidates.length + ambiguous;
  }
  const graph: ChartChoices = { hide: [], show: [], business: [], person: [], combine: [],
    lines: { direct: true, text: true, group: false } };
  const reviewedTags = new Map<string, string>();
  if (pinned && entries[LEGACY_CHART] && unambiguous(LEGACY_CHART)) {
    const [original] = entries[LEGACY_CHART];
    const raw = validateChart(parseValue(original));
    const scope = `sheet:${hash(workbookId)}`, graphDigest = hashJSON(canonical(raw));
    const reviewed = tx.prepare<[string], { preference_json: string; target_id: string }>(`SELECT preference_json,target_id
      FROM graph_preferences WHERE namespace=? AND disposition='reviewed' AND legacy_key='heartbeat.chartEdits.v1'`).all(scope);
    const candidates = new Map<string, Set<string>>();
    for (const row of reviewed) {
      const preference: { tag: string; input: string } = JSON.parse(row.preference_json);
      if (preference.input !== graphDigest) continue;
      const ids = candidates.get(preference.tag) ?? new Set<string>();
      ids.add(row.target_id);
      candidates.set(preference.tag, ids);
    }
    for (const [originalTag, ids] of candidates) {
      const [id] = ids;
      if (ids.size === 1 && current.byId.has(id)) reviewedTags.set(originalTag, chartTag('', dashboardChartKey(id)));
    }
    for (const field of GRAPH_FIELDS) {
      const tags = raw[field];
      if (Array.isArray(tags)) graph[field] = [...new Set(tags.flatMap(tag => {
        const mapped = reviewedTags.get(tag);
        return mapped === undefined ? [] : [mapped];
      }))];
    }
    const pending = new Set(GRAPH_FIELDS.flatMap(field => {
      const tags = raw[field];
      return Array.isArray(tags) ? tags.filter(tag => !reviewedTags.has(tag)) : [];
    }));
    for (const [left, right] of raw.combine as string[][]) {
      const a = reviewedTags.get(left), b = reviewedTags.get(right);
      if (a && b && a !== b) graph.combine.push([a, b]);
      else orphans++;
    }
    orphans += pending.size + (raw.lines ? 1 : 0);
    legacyHeads.push({ id: hashJSON(graph), previous: null, target: ['chart'], action: 'chart', value: JSON.stringify(graph), on: null, zone: null });
  } else if (entries[LEGACY_CHART]) orphans++;
  const chart = operations.reduce((choices, op) => {
    if (op.target[0] !== 'chart') return choices;
    const { before, after } = chartEdit(op.value);
    return applyChartEdit(choices, before, after);
  }, graph);
  const active = new Map([...legacyHeads, ...heads].map(op => [keyOf(op.target), op]));
  const priorTargets = [...active.values()].filter(op => op.value !== null && (op.target[0] === 'household' &&
    JSON.stringify(current.members.get(op.target[1])) !== JSON.stringify(op.target[2]) ||
    op.target[0] === 'reach-exclusion' && !current.byId.has(op.target[1]))).length;
  return { workbookId, generation: tx.metadata.generation, epoch, entries, operations, heads, legacyHeads, chart, priorTargets, orphans };
}
