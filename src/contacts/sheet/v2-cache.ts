import { instant, isDigest } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { friendshipTagKey } from '../model/sheet-tables.ts';
import { addScope, readInteractionStore, writeInteractionStore, type StoreLocation,
  type StoreTransaction } from '../store/interaction-store.ts';
import type { DirectorySnapshot } from './v2-directory.ts';
import type { SheetAuthority } from './v2-sync.ts';
import { sheetDigest, sheetGuard } from './v2-workbook.ts';

type CacheTransition = { expected: SheetAuthority; selected: Extract<SheetAuthority, { contract: 'v2' }>;
  snapshot: DirectorySnapshot } |
  { expected: Extract<SheetAuthority, { contract: 'v2' }>; selected: Extract<SheetAuthority, { contract: 'legacy' }>;
    observedAt: string };
const EVIDENCE_PREFIX = 'heartbeat-sheet-selection-v2:';
type StoredSelection = { scopeId: string; selected: SheetAuthority; catalogue: DirectorySnapshot['tags'] };

function readSelection(tx: StoreTransaction): StoredSelection | null {
  const stored = tx.prepare<[string], { scope_id: string; revision_evidence: string; workbook_id: string;
    contract_version: number; source_digest: string }>(`SELECT scope_id, revision_evidence, workbook_id, contract_version, source_digest
      FROM directory_snapshots WHERE substr(revision_evidence,1,${EVIDENCE_PREFIX.length})=?
      ORDER BY applied_generation DESC LIMIT 1`).get(EVIDENCE_PREFIX);
  if (!stored) return null;
  const { selected, catalogue }: Pick<StoredSelection, 'selected' | 'catalogue'> =
    JSON.parse(stored.revision_evidence.slice(EVIDENCE_PREFIX.length));
  sheetGuard(selected?.binding?.selection?.workbook?.spreadsheetId === stored.workbook_id &&
    isDigest(selected.binding.sourceDigest) &&
    (selected.contract === 'v2' ? stored.contract_version === 2 && selected.sourceDigest === stored.source_digest :
      selected.contract === 'legacy' && stored.contract_version === 1 && selected.binding.sourceDigest === stored.source_digest),
  'Stored Sheet authority evidence is inconsistent.', 'store_directory_conflict');
  sheetGuard(Array.isArray(catalogue), 'Stored Sheet catalogue evidence is missing.', 'store_directory_conflict');
  return { scopeId: stored.scope_id, selected, catalogue };
}

export function readSheetAuthority(location: StoreLocation): SheetAuthority | null {
  requireSyntheticV2(location?.dataClass);
  return readInteractionStore(location, tx => readSelection(tx)?.selected ?? null);
}

export function readSheetCatalogue(location: StoreLocation): DirectorySnapshot['tags'] | null {
  requireSyntheticV2(location?.dataClass);
  return readInteractionStore(location, tx => {
    const stored = readSelection(tx);
    return stored?.selected.contract === 'v2' ? stored.catalogue : null;
  });
}

function writeSnapshot(tx: StoreTransaction, scope: string, selected: SheetAuthority, observedAt: string,
  catalogue: DirectorySnapshot['tags']): string {
  const workbook = selected.binding.selection.workbook.spreadsheetId, version = selected.contract === 'v2' ? 2 : 1;
  const digest = selected.contract === 'v2' ? selected.sourceDigest : selected.binding.sourceDigest;
  const id = `sheet-${sheetDigest([workbook, version, digest])}`;
  const saved = tx.prepare<[string, number, string], { id: string; scope_id: string }>(
    'SELECT id,scope_id FROM directory_snapshots WHERE workbook_id=? AND contract_version=? AND source_digest=?')
    .get(workbook, version, digest);
  sheetGuard(!saved || saved.scope_id === scope, 'Snapshot belongs to another directory scope.', 'store_directory_conflict');
  tx.prepare(`INSERT INTO directory_snapshots(id,scope_id,workbook_id,contract_version,source_digest,
      revision_evidence,observed_at,applied_generation) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(workbook_id,contract_version,source_digest) DO UPDATE SET revision_evidence=excluded.revision_evidence,
      observed_at=excluded.observed_at, applied_generation=excluded.applied_generation`)
    .run(id, scope, workbook, version, digest, EVIDENCE_PREFIX + JSON.stringify({ selected, catalogue }),
      instant(observedAt, 'Sheet observation time'), tx.metadata.generation + 1);
  return saved?.id ?? id;
}

function replaceProjection(tx: StoreTransaction, scope: string, receipt: string, snapshot: DirectorySnapshot) {
  const peopleIds = new Set(snapshot.people.map(person => person.id));
  const householdIds = new Set(snapshot.households.map(household => household.id));
  const people = tx.prepare<[], { id: string; scope_id: string }>('SELECT id,scope_id FROM people').all();
  const households = tx.prepare<[], { id: string; scope_id: string }>('SELECT id,scope_id FROM households').all();
  const aliases = tx.prepare<[], { alias_id: string }>('SELECT alias_id FROM person_aliases').all();
  sheetGuard(people.every(person => person.scope_id === scope && peopleIds.has(person.id)) &&
    households.every(household => household.scope_id === scope && householdIds.has(household.id)) &&
    !aliases.some(alias => peopleIds.has(alias.alias_id)),
  'Refresh cannot drop an existing person/household, reactivate an alias or take over a different directory.',
  'store_directory_conflict');
  const household = tx.prepare(`INSERT INTO households(id,scope_id,snapshot_id,label,interval_months,sheet_id,sheet_row)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET snapshot_id=excluded.snapshot_id, label=excluded.label,
      interval_months=excluded.interval_months, sheet_id=excluded.sheet_id, sheet_row=excluded.sheet_row`);
  const person = tx.prepare(`INSERT INTO people(id,scope_id,snapshot_id,name,household_id,is_self,interval_months,sheet_id,sheet_row)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET snapshot_id=excluded.snapshot_id, name=excluded.name,
      household_id=excluded.household_id, is_self=excluded.is_self, interval_months=excluded.interval_months,
      sheet_id=excluded.sheet_id, sheet_row=excluded.sheet_row`);
  const method = tx.prepare(`INSERT INTO contact_methods(id,scope_id,snapshot_id,person_id,household_id,kind,raw_value,
    normalized_key,label,is_primary,sheet_id,sheet_row,sheet_column) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const table of ['person_tags', 'tag_catalogue', 'contact_methods']) {
    tx.prepare(`DELETE FROM ${table} WHERE scope_id=?`).run(scope);
  }
  for (const row of snapshot.households) {
    household.run(row.id, scope, receipt, row.label, row.intervalMonths, row.location.sheetId, row.location.row);
  }
  for (const row of snapshot.people) {
    person.run(row.id, scope, receipt, row.name, row.householdId, Number(row.isSelf), row.intervalMonths,
      row.location.sheetId, row.location.row);
  }
  for (const row of snapshot.methods) {
    method.run(row.id, scope, receipt, row.ownerType === 'person' ? row.ownerId : null,
      row.ownerType === 'household' ? row.ownerId : null, row.kind, row.raw, row.normalizedKey, row.label, Number(row.primary),
      row.location.sheetId, row.location.row, String(row.location.column));
  }
  // The existing catalogue table has one parent foreign key per row. Preserve all edges as
  // revision evidence rather than inventing a migration or silently picking one parent.
  const tagId = (name: string) => `tag-${sheetDigest([scope, friendshipTagKey(name)])}`;
  const tag = tx.prepare(`INSERT INTO tag_catalogue(id,scope_id,snapshot_id,label,normalized_key,parent_id,sheet_id,sheet_row)
    VALUES(?,?,?,?,?,?,?,?)`);
  const explicit = tx.prepare(`INSERT INTO person_tags(person_id,position,scope_id,tag_id,explicit_label,normalized_key)
    VALUES(?,?,?,?,?,?)`);
  const tagKeys = new Set(snapshot.tags.map(row => friendshipTagKey(row.label)));
  for (const row of snapshot.tags) {
    tag.run(tagId(row.label), scope, receipt, row.label, friendshipTagKey(row.label),
      row.parents.length === 1 ? tagId(row.parents[0]) : null, row.location.sheetId, row.location.row);
  }
  for (const row of snapshot.people) {
    for (const [index, tagLabel] of row.explicitTags.entries()) {
      const key = friendshipTagKey(tagLabel);
      explicit.run(row.id, index, scope, tagKeys.has(key) ? tagId(tagLabel) : null, tagLabel, key);
    }
  }
}

export function saveSheetAuthority(location: StoreLocation, transition: CacheTransition): void {
  requireSyntheticV2(location?.dataClass);
  const { expected, selected } = transition;
  writeInteractionStore(location, tx => {
    const saved = readSelection(tx), workbook = selected.binding.selection.workbook.spreadsheetId;
    sheetGuard((saved ? sheetDigest(saved.selected) === sheetDigest(expected) : expected.contract === 'legacy') &&
      sheetDigest(expected.binding) === sheetDigest(selected.binding),
    'The selected authority changed before the local transaction.', 'store_directory_conflict');
    const snapshots = tx.prepare<[], { workbook_id: string; scope_id: string }>(
      'SELECT DISTINCT workbook_id,scope_id FROM directory_snapshots').all();
    const directoryScopes = tx.prepare<[], { scope_id: string }>(
      'SELECT scope_id FROM people UNION SELECT scope_id FROM households').all();
    const scopes = new Set([...snapshots, ...directoryScopes].map(row => row.scope_id));
    sheetGuard(snapshots.every(row => row.workbook_id === workbook) && scopes.size <= 1 &&
      (!saved || scopes.has(saved.scopeId)), 'Store has another canonical directory.', 'store_directory_conflict');
    const scope = scopes.values().next().value ?? `sheet-directory-${sheetDigest(workbook)}`;
    if (!scopes.size) addScope(tx, scope, 'directory');
    if ('snapshot' in transition) {
      const { snapshot } = transition;
      sheetGuard(sheetDigest(snapshot.workbook) === sheetDigest(selected.binding.selection.workbook) &&
        selected.sourceDigest === snapshot.sourceDigest && selected.revision === snapshot.revision &&
        sheetDigest(selected.layout.pins) === sheetDigest(snapshot.pins) &&
        (expected.contract !== 'v2' || selected.revision > expected.revision &&
          sheetDigest(selected.layout) === sheetDigest(expected.layout)), 'Stale or mismatched local cache transition.',
      'store_directory_conflict');
      const receipt = writeSnapshot(tx, scope, selected, snapshot.observedAt, snapshot.tags);
      replaceProjection(tx, scope, receipt, snapshot);
    } else {
      writeSnapshot(tx, scope, selected, transition.observedAt, []);
    }
  });
}
