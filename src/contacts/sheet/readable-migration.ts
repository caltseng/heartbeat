import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import { decodeJSON, errorCode, hash, instant, isDigest, manualOutputLocation, object, persistText, REPO_ROOT,
  publish, publishText, readPrivateFile, requireValue, runCLI, text } from '../core/lib.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { contactRowParity, readableContactRows } from '../model/sheet-readable.ts';
import { CHRISTIAN_STATUS_COLUMN, HOUSEHOLDS_TAB, isBlankRow, type SheetWorkbook } from '../model/sheet-tables.ts';
import { loadPrivateRefreshConfig } from '../preview/private-refresh-config.ts';
import { assertCheckout, isRevision, savedRefreshBuild } from '../preview/readable-paired-build.ts';
import { executeMigrationCli, gridDigest, migrationGrid, MAX_SHEET_BYTES, type Execute, type Grid } from './readable-migration-grid.ts';
import { loadConfig as loadHelperConfig } from './triage-sync.ts';

type Request = {
  schemaVersion: 1; kind: 'heartbeat-readable-sheet'; spreadsheetId: string; activeTab: string;
  trialTab: string; backupTab: string; snapshotFile: string; helperConfig: string; refreshConfig: string; gwscli: string;
  baseline: string; candidate: string;
};
type Trial = {
  requestDigest: string; legacyId: number; readableId: number; legacyGrid: string; readableGrid: string;
  householdId: number | null; householdGrid: string | null; buildAt: string; rows: number;
  legacySnapshot: string; readableSnapshot: string;
};
const privateFile = (file: string, limit = MAX_SHEET_BYTES) => readPrivateFile(file, limit,
  'Choose a bounded local migration file outside Git.');
const localJSON = (file: string) => decodeJSON(privateFile(file, 64 * 1024), 'Migration metadata') as unknown;
const tabName = (value: unknown) => {
  const name = text(value, 'Sheet tab name');
  requireValue(name === name.trim() && name.length <= 100 && !/[\u0000-\u001f[\]:*?/\\]/.test(name), 'Invalid Sheet tab name.');
  return name;
};

function readRequest(file: string) {
  const bytes = privateFile(file, 64 * 1024), request = decodeJSON(bytes, 'Migration request') as unknown;
  object(request, ['schemaVersion', 'kind', 'spreadsheetId', 'activeTab', 'trialTab', 'backupTab', 'snapshotFile', 'helperConfig',
    'refreshConfig', 'gwscli', 'baseline', 'candidate'], 'Migration request');
  const { spreadsheetId, snapshotFile, helperConfig, refreshConfig, gwscli, baseline, candidate } = request;
  const activeTab = tabName(request.activeTab), trialTab = tabName(request.trialTab), backupTab = tabName(request.backupTab);
  requireValue(request.schemaVersion === 1 && request.kind === 'heartbeat-readable-sheet' &&
    typeof spreadsheetId === 'string' && /^[a-zA-Z0-9_-]+$/.test(spreadsheetId) &&
    isRevision(baseline) && isRevision(candidate) && baseline !== candidate &&
    new Set([activeTab, trialTab, backupTab, HOUSEHOLDS_TAB].map(title => title.toLowerCase())).size === 4 &&
    /\b\d{4}-\d\d-\d\d$/.test(backupTab) &&
    [snapshotFile, helperConfig, refreshConfig].every(file => typeof file === 'string' && path.isAbsolute(file)) &&
    typeof gwscli === 'string' && path.isAbsolute(gwscli) && path.basename(gwscli).toLowerCase() === 'gwscli.exe',
  'Pin the approved revisions, spreadsheet, three distinct tabs (including a dated backup), shared snapshot, both consumer configs and official gwscli.');
  return { request: { ...request, spreadsheetId, activeTab, trialTab, backupTab, gwscli, snapshotFile } as Request, digest: hash(bytes) };
}

function sheetSnapshot(request: Request, grid: Grid, household: Grid | undefined, at: string): SheetWorkbook {
  // Both offline builds use the publication name. Only a verified cutover publishes the shared live snapshot.
  return { schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts', spreadsheetId: request.spreadsheetId,
    selectedTab: request.activeTab, retrievedAt: at, asOf: null,
    tabs: [{ title: request.activeTab, values: grid.values }, ...(household ? [{ title: HOUSEHOLDS_TAB, values: household.values }] : [])] };
}

const encode = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const householdDigest = (grid?: Grid) => grid ? gridDigest(grid.values) : null;
const projected = (grid: Grid): Grid => {
  const faith = grid.values[0].indexOf(CHRISTIAN_STATUS_COLUMN);
  const values = grid.values.map((row, i) => {
    // Rows that hold only an unchecked box carry no data; Sheets fills FALSE into every checkbox cell, blank rows included.
    if (i && isBlankRow(row, faith)) return [];
    const cells = row.map((value, j) => value == null ? '' : i && j === faith ? value :
      typeof value === 'boolean' ? value ? 'TRUE' : 'FALSE' : typeof value === 'number' ? String(value) : value);
    while (cells.at(-1) === '') cells.pop();
    return cells;
  });
  while (values.length > 1 && values.at(-1)!.length === 0) values.pop();
  return { ...grid, values };
};
const workbook = (request: Request, grid: Grid, household: Grid | undefined, at: string) =>
  sheetSnapshot(request, projected(grid), household && projected(household), at);

function liveWorkbook(request: Request, grid: Grid, household: Grid | undefined, at: string) {
  const snapshot = workbook(request, grid, household, at);
  snapshot.tabs[0].sheetId = grid.id;
  return Buffer.from(encode(snapshot));
}

function verify(request: Request, legacy: Grid, readable: Grid, household: Grid | undefined, at: string) {
  const left = sheetSnapshot(request, legacy, household, at);
  const legacyBytes = Buffer.from(encode(workbook(request, legacy, household, at)));
  const readableBytes = Buffer.from(encode(workbook(request, readable, household, at)));
  const base = projectPreviewSheet(legacyBytes, 'private', at), next = projectPreviewSheet(readableBytes, 'private', at);
  const names = new Map(Object.entries(base.sheet.households).map(([id, entry]) => [id, entry.label]));
  const rows = contactRowParity(left.tabs[0].values, readable.values, names);
  requireValue(rows > 0 && rows === base.contacts.length + base.sheet.aliases.length &&
    base.sheet.identityFingerprint === next.sheet.identityFingerprint,
  'Contact identities or row counts changed.', 'sheet_migration_mismatch');
  return { rows, legacyBytes, readableBytes };
}

function loadTrial(folder: string, requestDigest: string): Trial {
  const value = localJSON(path.join(folder, 'trial.json'));
  object(value, ['requestDigest', 'legacyId', 'readableId', 'legacyGrid', 'readableGrid', 'householdId', 'householdGrid',
    'buildAt', 'rows', 'legacySnapshot', 'readableSnapshot'], 'Trial receipt');
  requireValue(value.requestDigest === requestDigest && Number.isSafeInteger(value.legacyId) && Number.isSafeInteger(value.readableId) &&
    value.legacyId !== value.readableId && Number.isSafeInteger(value.rows) && Number(value.rows) > 0 &&
    [value.legacyGrid, value.readableGrid, value.legacySnapshot, value.readableSnapshot].every(isDigest) &&
    (value.householdId === null ? value.householdGrid === null :
      Number.isSafeInteger(value.householdId) && isDigest(value.householdGrid)),
  'The trial receipt does not match this request.');
  instant(value.buildAt, 'Trial build time', undefined, { canonicalInstant: true });
  return value as Trial;
}

function checkConsumers(request: Request, grid: Grid, pinned: Buffer) {
  const config = loadHelperConfig(request.helperConfig);
  const refresh = loadPrivateRefreshConfig(request.refreshConfig, { readHistoricalInputs: false });
  const sameFile = (file?: string) => file !== undefined &&
    fs.realpathSync(file) === fs.realpathSync(request.snapshotFile);
  requireValue(sameFile(config.sheetFile) && config.sheetBytes.equals(pinned) && config.selectedTab === request.activeTab &&
    !refresh.sheetRequest && sameFile(refresh.recipe.sheetFile), 'Helper and refresh must use the same local migration snapshot.');
  requireValue(config.range.columns >= grid.values[0].length + 2 && config.range.rows > grid.values.length,
    'The helper range must cover the selected tab with room for new rows and columns.');
}

export function migrateReadableSheet(action: 'trial' | 'cutover' | 'rollback', requestFile: string, output: string,
  options: { execute?: Execute; now?: () => string; trialId?: () => number; confirmPaused?: boolean;
    verifyCandidate?: (head: string) => void } = {}) {
  const { request, digest } = readRequest(requestFile);
  const folder = manualOutputLocation(output, 'private');
  // After this run attempts a write, any later gwscli failure leaves the Sheet state uncertain, whatever its class.
  const execute = options.execute ?? (args => executeMigrationCli(request.gwscli, args));
  let wrote = false;
  const run = migrationGrid(args => {
    if (args[1] === 'update_spreadsheet') wrote = true;
    try { return execute(args); } catch (error) {
      requireValue(!wrote || errorCode(error) === 'write_unconfirmed',
        'A Sheet call failed after this run wrote. Keep writers paused and inspect by ID; do not retry.', 'write_unconfirmed');
      throw error;
    }
  }, request.spreadsheetId);
  const now = options.now ?? (() => new Date().toISOString());
  const pinnedBytes = privateFile(request.snapshotFile);
  const pinned = projectPreviewSheet(pinnedBytes, 'private');
  requireValue(pinned.sheet.spreadsheetId === request.spreadsheetId && pinned.sheet.selectedTab === request.activeTab,
    'The shared snapshot must already select the approved spreadsheet and active tab.');
  const tabs = run.list(), tab = (title: string) => tabs.find(entry => entry.title === title);
  const active = tab(request.activeTab), trial = tab(request.trialTab), backup = tab(request.backupTab);
  const householdId = tab(HOUSEHOLDS_TAB)?.id ?? null;
  requireValue(active, 'The selected active tab was not found.');
  const grids = (wanted: typeof tabs, listing: typeof tabs, expectedHouseholdId: number | null) => {
    const household = listing.find(tab => tab.title === HOUSEHOLDS_TAB);
    requireValue((household?.id ?? null) === expectedHouseholdId,
      'The household tab changed. Keep both tabs and verify again.', 'sheet_input_changed');
    return run.read([...wanted, ...(household ? [household] : [])]);
  };
  const pin = (bytes: Buffer) => {
    requireValue(privateFile(request.snapshotFile).equals(pinnedBytes), 'The shared snapshot was changed during migration.', 'sheet_input_changed');
    persistText(path.resolve(request.snapshotFile), bytes.toString('utf8'));
    requireValue(privateFile(request.snapshotFile).equals(bytes), 'Could not verify the shared snapshot.', 'sheet_input_changed');
  };
  if (action === 'trial') {
    requireValue(!trial && !backup && fs.readdirSync(folder).length === 0,
      'Use a fresh private output directory and unused trial and backup tab names.');
    const [legacy, hh] = grids([active], tabs, householdId), buildAt = now();
    const old = projectPreviewSheet(Buffer.from(encode(workbook(request, legacy, hh, buildAt))), 'private', buildAt);
    const names = new Map(Object.entries(old.sheet.households).map(([id, entry]) => [id, entry.label]));
    const values = readableContactRows(legacy.values, names);
    const readableId = (options.trialId ?? (() => randomInt(1, 2 ** 31)))();
    requireValue(Number.isInteger(readableId) && readableId > 0 && !tabs.some(tab => tab.id === readableId), 'Trial sheet ID collision.');
    const planned = { ...active, id: readableId, title: request.trialTab, values };
    const expected = verify(request, legacy, planned, hh, buildAt);
    requireValue(expected.legacyBytes.length <= MAX_SHEET_BYTES && expected.readableBytes.length <= MAX_SHEET_BYTES,
      'Expected bounded migration snapshots.');
    publish(path.join(folder, 'trial-intent.json'), { requestDigest: digest, legacyId: active.id, readableId });
    run.create(readableId, request.trialTab, values, active.height);
    const current = run.list();
    const created = current.find(tab => tab.id === readableId && tab.title === request.trialTab);
    const source = current.find(tab => tab.id === active.id && tab.title === request.activeTab);
    requireValue(created && source, 'Trial write unconfirmed; inspect by ID. Do not retry.', 'write_unconfirmed');
    const [fresh, readback, freshHousehold] = grids([source, created], current, householdId);
    requireValue(gridDigest(legacy.values) === gridDigest(fresh.values) && householdDigest(hh) === householdDigest(freshHousehold),
      'Source rows or households changed during trial; keep the trial separate and regenerate.', 'sheet_input_changed');
    const result = verify(request, fresh, readback, freshHousehold, buildAt);
    requireValue(result.readableBytes.equals(expected.readableBytes), 'Trial readback differs from the planned data.', 'sheet_migration_mismatch');
    const receipt: Trial = { requestDigest: digest, legacyId: active.id, readableId, legacyGrid: gridDigest(fresh.values),
      readableGrid: gridDigest(readback.values), householdId, householdGrid: householdDigest(freshHousehold), buildAt, rows: result.rows,
      legacySnapshot: hash(result.legacyBytes), readableSnapshot: hash(result.readableBytes) };
    publishText(path.join(folder, 'legacy.json'), result.legacyBytes.toString('utf8'));
    publishText(path.join(folder, 'readable.json'), result.readableBytes.toString('utf8'));
    publish(path.join(folder, 'trial.json'), receipt);
    return { rows: result.rows, tabsCreated: 1 };
  }
  requireValue(options.confirmPaused, 'Pause helper, refresh and other writers before changing the active tab.');
  const record = loadTrial(folder, digest);
  const cut = path.join(folder, 'cutover-intent.json'), rolled = path.join(folder, 'rollback-intent.json');
  const cutDone = path.join(folder, 'cutover.json'), rollbackDone = path.join(folder, 'rollback.json');
  const preCut = active.id === record.legacyId && trial?.id === record.readableId && !backup;
  const postCut = active.id === record.readableId && backup?.id === record.legacyId && !trial;
  requireValue(preCut || postCut, 'Tab titles or stable IDs differ from the approved migration.');
  const checkPaired = () => {
    const comparison = localJSON(path.join(folder, 'paired.json'));
    object(comparison, ['kind', 'status', 'baseline', 'candidate', 'requestDigest', 'legacySnapshot', 'readableSnapshot', 'buildAt',
      'inputDigest', 'counts'], 'Paired build receipt');
    requireValue(comparison.kind === 'heartbeat-readable-paired' && comparison.status === 'passed' &&
      comparison.baseline === request.baseline && comparison.candidate === request.candidate &&
      comparison.requestDigest === digest &&
      comparison.legacySnapshot === record.legacySnapshot && comparison.readableSnapshot === record.readableSnapshot &&
      comparison.buildAt === record.buildAt, 'The offline paired-build receipt does not match the approved revisions and trial.',
    'paired_input_changed');
    requireValue(comparison.inputDigest === savedRefreshBuild(request.refreshConfig).inputDigest &&
      hash(privateFile(requestFile, 64 * 1024)) === digest && privateFile(request.snapshotFile).equals(pinnedBytes),
    'The saved refresh inputs, migration request or shared snapshot changed after approval. Reverify before cutover.', 'paired_input_changed');
    (options.verifyCandidate ?? (head => assertCheckout(REPO_ROOT, head)))(request.candidate);
  };
  const legacyTab = preCut ? active : backup!;
  const readableTab = postCut ? active : trial!;
  if (action === 'cutover') {
    requireValue(!fs.existsSync(rolled) && !fs.existsSync(cutDone), 'This trial already cut over or was rolled back.');
    const [legacy, readable, hh] = grids([legacyTab, readableTab], tabs, record.householdId);
    requireValue(gridDigest(legacy.values) === record.legacyGrid && gridDigest(readable.values) === record.readableGrid &&
      householdDigest(hh) === record.householdGrid,
    'The legacy tab, trial or households were edited. Preserve both tabs, regenerate a fresh trial and re-run the paired check.', 'sheet_input_changed');
    const { rows, legacyBytes, readableBytes } = verify(request, legacy, readable, hh, record.buildAt);
    requireValue(hash(legacyBytes) === record.legacySnapshot && hash(readableBytes) === record.readableSnapshot,
      'The approved trial snapshots changed.');
    checkConsumers(request, readable, pinnedBytes);
    checkPaired();
    if (preCut) {
      requireValue(!fs.existsSync(cut), 'A cutover write was already attempted; inspect the saved intent before doing anything else.',
        'write_unconfirmed');
      publishText(path.join(folder, 'pre-cutover.json'), pinnedBytes.toString('utf8'));
      publish(cut, { requestDigest: digest, legacyId: record.legacyId, readableId: record.readableId });
      run.rename([{ id: record.legacyId, title: request.backupTab }, { id: record.readableId, title: request.activeTab }]);
    } else requireValue(fs.existsSync(cut), 'No recorded cutover intent; inspect locally.');
    const current = run.list();
    const live = current.find(tab => tab.id === record.readableId && tab.title === request.activeTab);
    const archived = current.find(tab => tab.id === record.legacyId && tab.title === request.backupTab);
    requireValue(live && archived, 'Cutover write unconfirmed. Keep writers paused and inspect by ID.', 'write_unconfirmed');
    const [liveGrid, archiveGrid, liveHousehold] = grids([live, archived], current, record.householdId);
    requireValue(gridDigest(liveGrid.values) === record.readableGrid && gridDigest(archiveGrid.values) === record.legacyGrid &&
      householdDigest(liveHousehold) === record.householdGrid, 'Cutover data changed. Keep writers paused.', 'sheet_input_changed');
    pin(liveWorkbook(request, liveGrid, liveHousehold, record.buildAt));
    publish(cutDone, { requestDigest: digest, rows });
    return { rows, tabsRenamed: preCut ? 2 : 0 };
  }
  requireValue(fs.existsSync(cut) && !fs.existsSync(rollbackDone), 'No active cutover is recorded for this trial.');
  const [legacy, hh] = grids([legacyTab], tabs, householdId);
  requireValue(gridDigest(legacy.values) === record.legacyGrid, 'Legacy backup was edited. Keep both tabs and reconcile locally.');
  checkConsumers(request, legacy, pinnedBytes);
  const at = now(), restored = liveWorkbook(request, legacy, hh, at);
  projectPreviewSheet(restored, 'private', at);
  if (postCut) {
    requireValue(!fs.existsSync(rolled), 'A rollback write was already attempted; inspect the saved intent before doing anything else.',
      'write_unconfirmed');
    publish(rolled, { requestDigest: digest, legacyId: record.legacyId, readableId: record.readableId });
    run.rename([{ id: record.readableId, title: request.trialTab }, { id: record.legacyId, title: request.activeTab }]);
  } else requireValue(fs.existsSync(rolled), 'No recorded rollback intent; inspect locally.');
  const current = run.list();
  const live = current.find(tab => tab.id === record.legacyId && tab.title === request.activeTab);
  requireValue(live && current.some(tab => tab.id === record.readableId && tab.title === request.trialTab),
    'Rollback write unconfirmed. Keep writers paused and inspect by ID.', 'write_unconfirmed');
  const [liveGrid, liveHousehold] = grids([live], current, householdId);
  requireValue(gridDigest(liveGrid.values) === record.legacyGrid && householdDigest(liveHousehold) === householdDigest(hh),
    'Rollback inputs changed. Keep writers paused.', 'sheet_input_changed');
  pin(restored);
  publish(rollbackDone, { requestDigest: digest, rows: record.rows });
  return { rows: record.rows, tabsRenamed: postCut ? 2 : 0 };
}

if (require.main === module) runCLI(() => {
  const [action, file, folder, pause, ...rest] = process.argv.slice(2);
  requireValue((action === 'trial' || action === 'cutover' || action === 'rollback') &&
    file && folder && !rest.length && (action === 'trial' ? pause === undefined : pause === '--writers-paused'),
  'Usage: contacts:readable-sheet <trial|cutover|rollback> <private-request.json> <private-trial-directory> [--writers-paused]');
  const counts = migrateReadableSheet(action, file, folder, { confirmPaused: pause === '--writers-paused' });
  console.log(JSON.stringify(counts));
  return 0;
}, error => {
  const code = errorCode(error) ?? 'migration_failed';
  const guidance = code === 'write_unconfirmed' ? ' Keep writers paused, inspect tab IDs and do not retry an uncertain write.' :
    ['gwscli_not_launched', 'gwscli_not_signed_in', 'sheet_access_denied', 'sheet_read_timeout'].includes(code) ?
      ' Nothing was written by this call. Fix gwscli locally, then rerun this step.' :
    code === 'sheet_input_changed' ? ' Preserve both tabs. Inspect or regenerate the trial before cutover.' :
    code === 'paired_shared_sheet_input' ? ' Use a separate immutable reviewed Sheet input.' :
    code === 'paired_input_changed' || code === 'paired_needs_saved_refresh' ?
      ' Check the actual saved-input refresh config and rerun the offline pair before cutover.' :
      ' Inspect the private request and migration files locally.';
  console.error(`Readable Sheet migration stopped (${code}).${guidance} No contact details printed.`);
  return 1;
});
