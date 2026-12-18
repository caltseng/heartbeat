import { errorCode } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { directoryViews, parseDirectoryV2, readDirectoryV2, type ActivityRow, type DirectorySnapshot } from './v2-directory.ts';
import { legacyCapture, migrationTabs, previewMigrationV2, type LegacyBinding, type LegacySelection,
  type MigrationReview, type SeedLayout } from './v2-migration.ts';
import { CANONICAL_TABLES, TABLES, cellValue, openWorkbook, populated, readBounded, requireFreeTabs, requireReadBackBudget, requireTab,
  requireWriteWindow, sheetDigest, sheetGuard, withSheetWriter, type Manifest, type RichTab,
  type SheetV2Adapter, type SheetWrite, type Table, type TablePin, type ViewTable } from './v2-workbook.ts';

export type SheetAuthority = { contract: 'legacy'; binding: LegacyBinding } |
  { contract: 'v2'; binding: LegacyBinding; layout: SeedLayout; sourceDigest: string; revision: number };
export interface ActiveSheetSelection {
  selected: SheetAuthority;
  generation: number;
}
type WritePlan = { digest: string; writes: readonly SheetWrite[] };
type ApprovedPlan = { expectedDigest: string };
export interface SeedRequest {
  selection: LegacySelection;
  layout: SeedLayout;
  review: MigrationReview;
  legacyCatalogue?: unknown;
}
export interface SeedReceipt {
  legacy: LegacyBinding;
  layout: SeedLayout;
  review: MigrationReview;
  legacyCatalogue?: unknown;
  tabsDigest: string;
  viewDigests: Record<ViewTable, string>;
}
type SeedPlan = WritePlan & { expected: SeedReceipt };
const VIEW_TABLES = ['connections', 'activity'] as const;
const ARCHIVE = { label: 'Legacy archive (not authoritative)', protected: true } as const;

function stripRange({ range: _, hasOutsideData: _outside, ...tab }: RichTab & { range: unknown; hasOutsideData: boolean }): RichTab {
  return tab;
}

function verifyLegacy(expected: LegacyBinding, current: LegacyBinding) {
  sheetGuard(sheetDigest(expected) === sheetDigest(current),
    'The archived or selected legacy source changed; review divergence rather than merging it.', 'sheet_legacy_diverged');
}

export function planSeedV2(dataClass: unknown, adapter: SheetV2Adapter, request: SeedRequest): SeedPlan {
  requireSyntheticV2(dataClass);
  const before = openWorkbook(dataClass, adapter, request.selection.workbook);
  const preview = previewMigrationV2(dataClass, adapter, request.selection, request.legacyCatalogue);
  const after = openWorkbook(dataClass, adapter, request.selection.workbook);
  sheetGuard(before.revision === after.revision, 'Workbook changed while preparing the seed.', 'sheet_v2_conflict');
  const tabs = migrationTabs(dataClass, preview, request.review, request.layout);
  requireFreeTabs(after, tabs);
  const parsed = parseDirectoryV2(dataClass, request.selection.workbook, request.layout.pins, after,
    tabs.slice(0, CANONICAL_TABLES.length));
  sheetGuard(parsed.status === 'ready', 'Proposed v2 tabs still need ID review.', 'pending_id');
  const writes = tabs.map(tab => ({ kind: 'add' as const, tab }));
  const expected: SeedReceipt = { legacy: preview.binding, layout: structuredClone(request.layout),
    review: structuredClone(request.review), legacyCatalogue: structuredClone(request.legacyCatalogue), tabsDigest: sheetDigest(tabs),
    viewDigests: { connections: sheetDigest(tabs[4]), activity: sheetDigest(tabs[5]) } };
  return { writes, expected, digest: sheetDigest(['seed-v2', after.revision, expected, writes]) };
}

function verifySeed(dataClass: unknown, adapter: SheetV2Adapter, seed: SeedReceipt) {
  const legacy = legacyCapture(dataClass, adapter, seed.legacy.selection);
  const review = previewMigrationV2(dataClass, adapter, seed.legacy.selection, seed.legacyCatalogue);
  verifyLegacy(seed.legacy, legacy.binding);
  verifyLegacy(seed.legacy, review.binding);
  sheetGuard(sheetDigest(migrationTabs(dataClass, review, seed.review, seed.layout)) === seed.tabsDigest,
    'The seed does not match the reviewed legacy migration.', 'sheet_v2_conflict');
  const readTabs = (tables: readonly Table[], pins: readonly TablePin[]) => {
    tables.forEach((table, i) => requireTab(legacy.manifest, table, pins[i].sheetId));
    return readBounded(adapter, legacy.manifest, pins).map(stripRange);
  };
  const tabs = [...readTabs(CANONICAL_TABLES, CANONICAL_TABLES.map(table => seed.layout.pins[table])),
    ...readTabs(VIEW_TABLES, VIEW_TABLES.map(table => seed.layout.views[table]))];
  sheetGuard(sheetDigest(tabs) === seed.tabsDigest,
    'Seeded tabs do not match the reviewed values, markers and layout.', 'sheet_v2_conflict');
  const directory = readDirectoryV2(dataClass, adapter, seed.legacy.selection.workbook, seed.layout.pins);
  sheetGuard(directory.status === 'ready' && directory.snapshot.revision === legacy.manifest.revision,
    'Seeded directory did not validate at the expected revision.', 'sheet_v2_conflict');
  return { legacy, snapshot: directory.snapshot };
}

export function seedV2(dataClass: unknown, adapter: SheetV2Adapter, request: SeedRequest, approval: ApprovedPlan): SeedReceipt {
  requireSyntheticV2(dataClass);
  requireSyntheticV2(adapter?.dataClass);
  return withSheetWriter(adapter, () => {
    const plan = planSeedV2(dataClass, adapter, request);
    sheetGuard(approval?.expectedDigest === plan.digest, 'The approved seed write set changed.', 'sheet_v2_conflict');
    requireWriteWindow(adapter)(plan.writes);
    verifySeed(dataClass, adapter, plan.expected);
    return plan.expected;
  });
}

export function planCutoverV2(dataClass: unknown, adapter: SheetV2Adapter, seed: SeedReceipt): WritePlan {
  requireSyntheticV2(dataClass);
  const { legacy, snapshot } = verifySeed(dataClass, adapter, seed);
  const writes = legacy.captures.filter(tab => sheetDigest(tab.layout.archive) !== sheetDigest(ARCHIVE))
    .map(tab => {
      sheetGuard(tab.layout.archive === undefined, 'Existing legacy archive metadata conflicts with the cutover.');
      return { kind: 'archive' as const, sheetId: tab.id };
    });
  return { writes, digest: sheetDigest(['cutover-v2', seed, snapshot.sourceDigest, legacy.manifest.revision, writes]) };
}

export interface CutoverRequest {
  seed: SeedReceipt;
  selected: SheetAuthority;
  approval: ApprovedPlan;
}
export function cutoverV2(dataClass: unknown, adapter: SheetV2Adapter, request: CutoverRequest,
  activate: (state: Extract<SheetAuthority, { contract: 'v2' }>, snapshot: DirectorySnapshot) => void): void {
  requireSyntheticV2(dataClass);
  requireSyntheticV2(adapter?.dataClass);
  sheetGuard(request.selected.contract === 'legacy', 'Only the selected legacy authority may cut over.');
  verifyLegacy(request.selected.binding, request.seed.legacy);
  withSheetWriter(adapter, () => {
    const plan = planCutoverV2(dataClass, adapter, request.seed);
    sheetGuard(request.approval?.expectedDigest === plan.digest, 'The approved cutover write set changed.', 'sheet_v2_conflict');
    const write = requireWriteWindow(adapter);
    if (plan.writes.length) write(plan.writes);
    const { legacy, snapshot } = verifySeed(dataClass, adapter, request.seed);
    sheetGuard(legacy.captures.every(tab => sheetDigest(tab.layout.archive) === sheetDigest(ARCHIVE)),
      'Legacy archive protection was not verified; legacy remains selected.', 'sheet_v2_conflict');
    activate({ contract: 'v2', binding: request.seed.legacy, layout: request.seed.layout,
      sourceDigest: snapshot.sourceDigest, revision: snapshot.revision }, snapshot);
  });
}

export function rollbackV2(dataClass: unknown, adapter: SheetV2Adapter, selected: SheetAuthority,
  reselect: (state: Extract<SheetAuthority, { contract: 'legacy' }>, observedAt: string) => void): void {
  requireSyntheticV2(dataClass);
  requireSyntheticV2(adapter?.dataClass);
  sheetGuard(selected.contract === 'v2', 'Rollback needs a selected v2 contract.');
  withSheetWriter(adapter, () => {
    const current = legacyCapture(dataClass, adapter, selected.binding.selection);
    verifyLegacy(selected.binding, current.binding);
    reselect({ contract: 'legacy', binding: selected.binding }, current.manifest.observedAt);
  });
}

export function inspectLegacyArchive(dataClass: unknown, adapter: SheetV2Adapter, selected: SheetAuthority): void {
  requireSyntheticV2(dataClass);
  sheetGuard(selected.contract === 'v2', 'There is no archived legacy authority to compare.');
  const legacy = legacyCapture(dataClass, adapter, selected.binding.selection);
  verifyLegacy(selected.binding, legacy.binding);
  sheetGuard(legacy.captures.every(tab => sheetDigest(tab.layout.archive) === sheetDigest(ARCHIVE)),
    'Legacy archive protection changed.', 'sheet_legacy_diverged');
}

function requireCurrent(snapshot: DirectorySnapshot, selected: Extract<SheetAuthority, { contract: 'v2' }>) {
  sheetGuard(snapshot.revision > selected.revision ||
    (snapshot.revision === selected.revision && snapshot.sourceDigest === selected.sourceDigest),
  'Canonical snapshot is stale or changed without a new revision.', 'sheet_v2_conflict');
}

export function refreshV2(dataClass: unknown, adapter: SheetV2Adapter, selected: SheetAuthority,
  publish: (state: Extract<SheetAuthority, { contract: 'v2' }>, snapshot: DirectorySnapshot) => void) {
  requireSyntheticV2(dataClass);
  requireSyntheticV2(adapter?.dataClass);
  sheetGuard(selected.contract === 'v2', 'v2 is not the selected canonical contract.');
  try {
    const read = readDirectoryV2(dataClass, adapter, selected.binding.selection.workbook, selected.layout.pins);
    if (read.status === 'pending_id') return { ...read, stale: true as const };
    const { snapshot } = read;
    requireCurrent(snapshot, selected);
    if (snapshot.revision !== selected.revision) {
      publish({ ...selected, sourceDigest: snapshot.sourceDigest, revision: snapshot.revision }, snapshot);
    }
    return { status: 'current' as const, sourceDigest: snapshot.sourceDigest };
  } catch (error) {
    return { status: 'rejected' as const, stale: true as const, code: errorCode(error) ?? 'sheet_v2_refresh_failed' };
  }
}

export interface ViewRequest {
  view: ViewTable;
  selected: Extract<SheetAuthority, { contract: 'v2' }>;
  readSelection: () => ActiveSheetSelection | null;
  expectedViewDigest: string;
  activity?: readonly ActivityRow[];
}
type ViewPlan = WritePlan & { revision: number; authorityGeneration: number; readBackDigest: string };
function viewAuthorityGeneration(request: ViewRequest): number {
  const active = request.readSelection();
  sheetGuard(active?.selected.contract === 'v2' && sheetDigest(active.selected) === sheetDigest(request.selected) &&
    Number.isSafeInteger(active.generation) && active.generation >= 0,
  'The approved v2 directory is no longer the selected authority.', 'sheet_v2_conflict');
  return active.generation;
}
function viewRange(adapter: SheetV2Adapter, manifest: Manifest, pin: TablePin, view: ViewTable) {
  sheetGuard(VIEW_TABLES.includes(view), 'Only managed generated views can be published.');
  requireTab(manifest, view, pin.sheetId);
  return stripRange(readBounded(adapter, manifest, [pin])[0]);
}

export function planViewV2(dataClass: unknown, adapter: SheetV2Adapter, request: ViewRequest): ViewPlan {
  requireSyntheticV2(dataClass);
  requireSyntheticV2(adapter?.dataClass);
  const { selected, view, expectedViewDigest } = request;
  sheetGuard(selected.contract === 'v2' && VIEW_TABLES.includes(view), 'Only a selected v2 view may be published.');
  const authorityGeneration = viewAuthorityGeneration(request);
  const workbook = selected.binding.selection.workbook;
  const manifest = openWorkbook(dataClass, adapter, workbook);
  const directory = readDirectoryV2(dataClass, adapter, workbook, selected.layout.pins);
  sheetGuard(directory.status === 'ready' && directory.snapshot.sourceDigest === selected.sourceDigest &&
    directory.snapshot.revision === manifest.revision, 'Refresh the canonical directory before publishing a view.',
  'sheet_v2_conflict');
  const pin = selected.layout.views[view], width = TABLES[view].required.length;
  const current = viewRange(adapter, manifest, pin, view);
  // Only the pinned prefix is managed. The approved digest includes adjacent annotations.
  sheetGuard(TABLES[view].required.every((header, index) => pin.headers[index] === header) &&
    pin.headers.every((header, index) => cellValue(current.rows[0]?.[index]) === header) &&
    sheetDigest(current) === expectedViewDigest &&
    openWorkbook(dataClass, adapter, workbook).revision === manifest.revision &&
    current.rows.slice(1).every(row => row.slice(0, width).every(cell => cell?.formula === undefined)),
  'Generated range, formulas or coordinates changed; no observed edits will be overwritten.', 'sheet_v2_conflict');
  sheetGuard(current.layout.protections?.some(protection => protection.firstColumn === 1 &&
    protection.lastColumn === width && (protection.fromRow ?? 1) <= 2 && protection.toRow === undefined),
  'Generated columns are not protected as an owned range.', 'sheet_v2_unsupported');
  const values = directoryViews(dataClass, directory.snapshot, request.activity)[view];
  sheetGuard(values.length + 1 < pin.maxRows, 'Generated rows exceed the bound.', 'sheet_range_filled');
  let ownedRows = 0;
  for (const [index, row] of current.rows.slice(1).entries()) {
    if (row.slice(0, width).some(populated)) ownedRows = index + 1;
  }
  while (values.length < ownedRows) values.push(Array<null>(width).fill(null));
  const expected = structuredClone(current);
  for (const [index, row] of values.entries()) {
    const cells = expected.rows[index + 1] ?? [];
    for (const [column, value] of row.entries()) cells[column] = { ...cells[column], value };
    expected.rows[index + 1] = cells;
  }
  requireReadBackBudget([expected], [pin]);
  const writes = [{ kind: 'generated' as const, sheetId: pin.sheetId, width, values }];
  const readBackDigest = sheetDigest(expected);
  return { writes, revision: manifest.revision, authorityGeneration, readBackDigest,
    digest: sheetDigest(['view-v2', workbook, authorityGeneration, manifest.revision, expectedViewDigest, writes, readBackDigest]) };
}

export function publishViewV2(dataClass: unknown, adapter: SheetV2Adapter, request: ViewRequest,
  approval: ApprovedPlan): string {
  requireSyntheticV2(dataClass);
  requireSyntheticV2(adapter?.dataClass);
  return withSheetWriter(adapter, () => {
    const workbook = request.selected.binding.selection.workbook, pin = request.selected.layout.views[request.view];
    const plan = planViewV2(dataClass, adapter, request);
    sheetGuard(plan.digest === approval?.expectedDigest, 'The approved generated write set changed.', 'sheet_v2_conflict');
    const manifest = openWorkbook(dataClass, adapter, workbook);
    const before = viewRange(adapter, manifest, pin, request.view);
    sheetGuard(manifest.revision === plan.revision && sheetDigest(before) === request.expectedViewDigest,
      'Generated range or canonical data changed immediately before write.',
      'sheet_v2_conflict');
    const write = plan.writes[0];
    sheetGuard(write.kind === 'generated', 'Expected a generated range write.');
    const apply = requireWriteWindow(adapter);
    sheetGuard(viewAuthorityGeneration(request) === plan.authorityGeneration,
      'The selected authority changed immediately before publication.', 'sheet_v2_conflict');
    apply(plan.writes);
    const after = viewRange(adapter, openWorkbook(dataClass, adapter, workbook), pin, request.view);
    const directory = readDirectoryV2(dataClass, adapter, workbook, request.selected.layout.pins);
    sheetGuard(directory.status === 'ready' && directory.snapshot.sourceDigest === request.selected.sourceDigest &&
      sheetDigest(after) === plan.readBackDigest && write.values.every((row, i) =>
      row.every((value, j) => cellValue(after.rows[i + 1]?.[j]) === (value === '' ? null : value))),
    'Generated read-back differed from the approved write.', 'sheet_v2_conflict');
    return sheetDigest(after);
  });
}
