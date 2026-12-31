import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { decodeJSON, errorCode, hash, hashJSON, isDigest, manualOutputLocation, openLock, persist, persistText, publish, readPrivateFile,
  releaseLock, requireValue, within, CollectionError, REPO_ROOT } from '../core/lib.ts';
import { RENDERER_MISMATCH } from '../core/renderer-pin.ts';
import { readNativeMetaInput } from '../links/native-meta-inputs.ts';
import { runProtectedNativeMeta } from '../protected/native-meta-run.ts';
import { runArchives } from '../protected/run-request.ts';
import { saveManualRun, type ManualRun } from '../review/manual-retrieval.ts';
import { slimGroupMeExport } from '../review/groupme-slim.ts';
import { readSheetRefreshRequest, refreshSheet, sheetReadFile } from '../sheet/refresh-sheet.ts';
import { GMAIL_COVERAGE_FILE, readPreviousGmailCoverage, requireNoGmailLoss } from '../sources/gmail-snapshots.ts';
import { importContactCSV } from './contact-csv.ts';
import { connectionAssets } from './connection-network.ts';
import { checkRefreshBrowser, REFRESH_WIDTHS } from './private-refresh-browser.ts';
import { loadPrivateRefreshConfig, refreshCoverageBaselines, refreshGmailBaselines } from './private-refresh-config.ts';
import { fileHash, publishableFiles, publishRefreshTargets, treeHashes, verifyRefreshRenderer } from './private-refresh-publish.ts';
import { COVERAGE_LEDGER, readUnusedEvidence, requireUnusedEvidence } from './coverage-ledger.ts';
import { captureMuseExports, capturedMuseFiles, museExportFiles } from './muse-refresh.ts';
import { committedNativeRun, readNativeRequest, savedNativeRuns } from './committed-native.ts';
import { readHistoricalPage } from './review-edits.ts';

const RECEIPT = 'private-refresh-receipt.json';
const CHECKPOINT = 'private-refresh-step.json';
const CHECKPOINT_TEMP = 'private-refresh-step.pending';
const MAX_STATE = 16 * 1024 * 1024;
const MAX_HANDOFF = 64 * 1024 * 1024;
const read = (file: string, max = MAX_STATE): unknown =>
  decodeJSON(readPrivateFile(file, max, 'Choose a bounded local refresh input.'), 'Refresh input');
type Receipt = {
  schemaVersion: 1; generation: string; configDigest: string; inputDigest: string | null;
  steps: Record<string, { digest: string; completedAt: string }>;
  targets: Record<string, 'published' | 'restored'>;
  nativeStarted?: string;
  rendererDigest?: string;
  authority?: 'owner' | 'standing';
  status: 'running' | 'failed' | 'published' | 'rolling-back' | 'rolled-back';
  failure?: { step: string; code: string };
};
type Dependencies = {
  approve?: (mode: 'refresh' | 'rollback', digest: string) => Promise<boolean>;
  readSheet?: Parameters<typeof refreshSheet>[3];
  runNative?: typeof runProtectedNativeMeta;
  browser?: typeof checkRefreshBrowser;
};
const overlap = (a: string, b: string) => within(a, b) || within(b, a);

function implementationDigest() {
  const repo = fs.realpathSync(REPO_ROOT);
  const inputs = [
    ['package.json'], ['package-lock.json'], ['tsconfig.json'], ['docs', 'runbooks', 'private-refresh.schema.json'],
    ['scripts', 'docs-screenshots.ts'], ['scripts', 'fixtures.ts']
  ];
  return hashJSON([treeHashes(path.join(repo, 'src', 'contacts')), ...inputs.map(parts => fileHash(path.join(repo, ...parts)))]);
}

// Bounds recorded verbatim in docs/privacy.md; MB are decimal so a borderline run fails closed.
const STANDING_BOUNDS = { sheetCalls: 8, sheetRows: 5000, sheetColumns: 500, sheetBytes: 10_000_000,
  savedFiles: 256, savedBytes: 256_000_000 } as const;
const STANDING_RECORD = ['## Standing owner approval for routine bounded runs',
  '| Contact Sheet reads | Via `gwscli`: 8 calls, 5,000 rows, 500 columns, 10 MB. |',
  '| Saved exports | Daily Muse and other exports already saved on this machine: 256 JSON files, 256 MB; no new setup, sync, pairing or sign-in. |',
  '| Rebuild and publish | Rebuilds, trials, helper freeze/switch and local publication; gates unchanged. |'];
const outsideStanding: (condition: unknown, reason: string) => asserts condition = (condition, reason) => requireValue(condition,
  `This run is outside standing approval (${reason}); it needs exact owner approval in an owner-operated terminal.`,
  'refresh_standing_scope');

// Saved inputs must be existing local JSON files within the recorded file and byte bounds. Archived Review links pages pinned
// by digest in a parsed reviewed-link tuple are earlier gate evidence, not imported exports; they count toward the same bounds.
export function standingSavedFiles(files: readonly string[], pages: readonly { file: string; digest: string }[] = []) {
  const unique = [...new Set(files)], pageFiles = [...new Set(pages.map(page => page.file))];
  outsideStanding(pageFiles.every(file => !unique.includes(file)), 'a historical review page is also used as another input');
  let bytes = 0;
  for (const file of unique) {
    const stat = fs.existsSync(file) ? fs.lstatSync(file) : undefined;
    outsideStanding(stat?.isFile() && /\.jsonl?$/i.test(file), 'a saved input is not an existing JSON file');
    bytes += stat.size;
  }
  for (const file of pageFiles) {
    const stat = fs.existsSync(file) ? fs.lstatSync(file) : undefined;
    outsideStanding(stat?.isFile() && /\.html?$/i.test(file) &&
      pages.every(page => page.file !== file || fileHash(file) === page.digest),
    'a historical review page is not an existing HTML file matching its pinned digest');
    try {
      readHistoricalPage(pages.find(page => page.file === file)!);
    } catch {
      outsideStanding(false, 'a historical review page is not a valid archived Review links page');
    }
    bytes += stat.size;
  }
  outsideStanding(unique.length + pageFiles.length <= STANDING_BOUNDS.savedFiles && bytes <= STANDING_BOUNDS.savedBytes,
    'saved inputs exceed 256 files or 256 MB');
}

function standingSheet(tables: ReturnType<typeof readSheetRefreshRequest>['tables'], budget: { maxCalls: number; maxBytes: number }) {
  // A read returns fewer rows than its range, one of which is the header.
  const rows = tables.reduce((sum, table) => sum + table.rows - 2, 0), columns = tables.reduce((sum, table) => sum + table.columns, 0);
  outsideStanding(budget.maxCalls <= STANDING_BOUNDS.sheetCalls && budget.maxBytes <= STANDING_BOUNDS.sheetBytes &&
    rows <= STANDING_BOUNDS.sheetRows && columns <= STANDING_BOUNDS.sheetColumns,
  'the Sheet read exceeds 8 calls, 5,000 rows, 500 columns or 10 MB');
}

function standingRecorded() {
  const policy = path.join(fs.realpathSync(REPO_ROOT), 'docs', 'privacy.md');
  const text = fs.existsSync(policy) ? fs.readFileSync(policy, 'utf8').replace(/\r\n/g, '\n') : '';
  outsideStanding(STANDING_RECORD.every(line => text.split('\n').includes(line)), 'the recorded owner approval was not found');
}

// The Sheet baseline must be the verified snapshot of an earlier published refresh with the same spreadsheet, tabs, fields and
// CLI schema. Standing runs only repeat that scope, so each chain starts at an owner-approved run.
function standingSheetSource({ request }: ReturnType<typeof readSheetRefreshRequest>) {
  const reason = 'the Sheet baseline is not the snapshot of a published earlier refresh with the same spreadsheet, tabs, fields and schema';
  const bundle = path.dirname(path.resolve(request.sheetFile)), sheetStep = path.resolve(bundle, '..', '..'), priorRun = path.dirname(sheetStep);
  outsideStanding(path.basename(request.sheetFile) === 'sheet-snapshot.json' && path.basename(bundle) === 'bundle' &&
    path.basename(path.dirname(bundle)) === 'refresh' && path.basename(sheetStep) === 'sheet' &&
    fs.existsSync(path.join(priorRun, RECEIPT)) && fs.existsSync(path.join(sheetStep, CHECKPOINT)), reason);
  const prior = read(path.join(priorRun, RECEIPT)) as Partial<Receipt> | null;
  const memo = read(path.join(sheetStep, CHECKPOINT)) as { digest?: unknown } | null;
  const earlier = read(path.join(bundle, 'refresh-request.original.json')) as Partial<typeof request> | null;
  const scope = (value: Partial<typeof request> | null) => JSON.stringify([value?.cli?.schemaDigest, value?.cli?.spreadsheetFlag,
    value?.tables?.map(table => [table?.title, table?.fields]), value?.migrateLegacyReviews ?? false]);
  outsideStanding(prior?.status === 'published' && isDigest(memo?.digest) && prior.steps?.sheet?.digest === memo.digest &&
    memo.digest === hashJSON(treeHashes(sheetStep, CHECKPOINT)) && scope(earlier) === scope(request), reason);
}

async function approve(mode: 'refresh' | 'rollback', digest: string) {
  requireValue(process.stdin.isTTY, 'Exact owner approval needs an owner-operated terminal. Routine runs within standing approval ' +
    'use --standing-approval (see the private refresh runbook).', 'refresh_approval_required');
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const phrase = `${mode} ${digest.slice(0, 12)}`;
    return (await prompt.question(`Inspect the private config, source approvals and paths. To approve this ${mode}, type "${phrase}": `)) === phrase;
  } finally { prompt.close(); }
}

function confirmLocation(file: string, writable: readonly string[]) {
  manualOutputLocation(path.dirname(file), 'private');
  requireValue(writable.every(directory => !within(directory, file)), 'An original may not be inside a run or publish directory.',
    'unsafe_refresh_overlap');
}

function receiptFor(file: string, configDigest: string): Receipt {
  const looksLikeReceipt = (value: unknown): value is Receipt => {
    if (!value || typeof value !== 'object') return false;
    const item = value as Partial<Receipt>;
    return item.schemaVersion === 1 && typeof item.generation === 'string' && /^[\da-f-]{36}$/.test(item.generation) &&
      item.configDigest === configDigest && (item.inputDigest === null || isDigest(item.inputDigest)) &&
      (item.rendererDigest === undefined || isDigest(item.rendererDigest)) &&
      !!item.steps && typeof item.steps === 'object' && !Array.isArray(item.steps) &&
      !!item.targets && typeof item.targets === 'object' && !Array.isArray(item.targets) &&
      ['running', 'failed', 'published', 'rolling-back', 'rolled-back'].includes(item.status ?? '');
  };
  if (!fs.existsSync(file)) return { schemaVersion: 1, generation: randomUUID(), configDigest, inputDigest: null,
    steps: {}, targets: {}, status: 'running' };
  fileHash(file);
  const receipt = read(file);
  requireValue(looksLikeReceipt(receipt), 'The private receipt does not match this config; use a fresh run directory.',
    'refresh_receipt_mismatch');
  return receipt;
}

function coveragePassed(preview: string, expectSources: boolean) {
  const manifest = read(path.join(preview, 'contact-import.json')) as {
    fieldCoverage?: { schemaVersion?: unknown; status?: unknown; sources?: unknown };
  } | null;
  requireValue(manifest?.fieldCoverage?.schemaVersion === 1 && manifest.fieldCoverage.status === 'passed' &&
    Array.isArray(manifest.fieldCoverage.sources) && (!expectSources || manifest.fieldCoverage.sources.length > 0),
  'No passing critical-field coverage report was produced; nothing can be published.', 'refresh_coverage_missing');
}

export async function runPrivateRefresh(configFile: string, mode: 'refresh' | 'rollback', dependencies: Dependencies = {},
  authority: 'owner' | 'standing' = 'owner') {
  const config = loadPrivateRefreshConfig(configFile, { readHistoricalInputs: mode === 'refresh' });
  const { digest, runDirectory: root, targets, museDirectory } = config;
  const writable = [root, ...targets];
  writable.forEach((location, index) => {
    manualOutputLocation(location, 'private');
    requireValue(path.dirname(location) !== location && writable.slice(0, index).every(other => !overlap(other, location)),
      'The run and publish directories must be separate, non-nested local directories.', 'unsafe_refresh_overlap');
  });
  confirmLocation(path.resolve(configFile), writable);
  const sheetInput = mode === 'refresh' && config.sheetRequest ? readSheetRefreshRequest(config.sheetRequest) : undefined;
  const native = mode === 'refresh' && config.nativeMetaRequest ? readNativeRequest(config.nativeMetaRequest) : undefined;
  if (native) {
    const nativeOutput = manualOutputLocation(native.outputRoot, 'private');
    requireValue(writable.every(folder => !overlap(folder, nativeOutput)),
      'The protected run needs its own external output root.', 'unsafe_refresh_overlap');
    writable.push(nativeOutput);
  }
  const confirmMuseLocation = () => {
    if (!museDirectory) return;
    requireValue(writable.every(directory => !overlap(directory, museDirectory)),
      'Keep the synced Muse folder separate from refresh output directories.', 'unsafe_refresh_overlap');
    if (fs.existsSync(museDirectory)) manualOutputLocation(museDirectory, 'private');
  };
  confirmMuseLocation();
  const approved: [string, string][] = [[path.resolve(configFile), digest]];
  if (sheetInput) {
    const baseline = sheetInput.request.sheetFile;
    requireValue(path.isAbsolute(baseline), 'Pin an absolute path for the Sheet baseline.', 'refresh_sheet_baseline_path');
    confirmLocation(baseline, writable);
    approved.push([config.sheetRequest!, hash(sheetInput.requestBytes)], [baseline, fileHash(baseline)]);
  }
  if (native) approved.push([config.nativeMetaRequest!, native.requestDigest]);
  const savedNative = mode === 'refresh' ? savedNativeRuns(config.nativeMetaRuns, config.nativeMetaOutputs) : undefined;
  for (const run of savedNative?.runs ?? []) {
    requireValue(writable.every(folder => !overlap(folder, run.native.outputRoot)),
      'Keep committed protected runs outside refresh output directories.', 'unsafe_refresh_overlap');
    approved.push([run.file, run.native.requestDigest]);
  }
  for (const { manifest } of config.recipe.reviewedLinkInputs) approved.push(manifest);
  for (const [file] of approved) confirmLocation(file, writable);
  const verifyApproval = () => requireValue(approved.every(([file, expected]) => fileHash(file) === expected),
    'An approved config, source request or baseline changed.', 'refresh_input_changed');
  verifyApproval();
  const standing = authority === 'standing';
  const standingSaved = (muse: readonly string[]) => standingSavedFiles([...config.nonPageInputs.filter(file =>
    file !== path.resolve(configFile) && file !== config.sheetRequest), ...(sheetInput ? [sheetInput.request.sheetFile] : []),
  ...(config.recipe.reviewEditsFile && fs.existsSync(config.recipe.reviewEditsFile) ? [config.recipe.reviewEditsFile] : []),
  ...(savedNative?.files ?? []), ...muse], config.recipe.reviewedLinkInputs.flatMap(({ historicalPage }) =>
    historicalPage ? [historicalPage] : []));
  if (standing) {
    outsideStanding(mode === 'refresh', 'rollback keeps its exact owner approval');
    outsideStanding(!native && !config.groupMeParts.length, 'a protected extraction from raw archives');
    standingRecorded();
    if (sheetInput) {
      standingSheet(sheetInput.tables, sheetInput.request.budget);
      standingSheetSource(sheetInput);
    }
    standingSaved(museDirectory ? museExportFiles(museDirectory).map(entry => entry.path) : []);
  } else {
    requireValue(await (dependencies.approve ?? approve)(mode, hashJSON(approved)), 'Exact owner approval is required for this invocation.',
      'refresh_approval_required');
  }
  verifyApproval();
  confirmMuseLocation();
  const lock = path.join(root, '.heartbeat-refresh.lock'), receiptFile = path.join(root, RECEIPT);
  const fd = openLock(lock, () => new CollectionError('refresh_locked', 'This private refresh directory is locked.'), {});
  try {
    const existing = fs.existsSync(receiptFile);
    requireValue(existing || (mode === 'refresh' && fs.readdirSync(root).length === 1),
      'Use a fresh empty run directory or the original private receipt.', 'refresh_existing_output');
    const state = receiptFor(receiptFile, digest);
    state.authority = authority;
    const save = () => persist(receiptFile, state);
    const touched = (index: number) => Object.hasOwn(state.targets, index + 1);
    let step = mode === 'rollback' ? 'rollback' : 'inputs';
    const targetDone = (index: number) => {
      state.targets[index + 1] = mode === 'rollback' ? 'restored' : 'published';
      save();
    };
    const publication = { root, targets, generation: state.generation, touched, onTarget: targetDone };
    try {
      if (mode === 'rollback') {
        state.status = 'rolling-back';
        delete state.failure;
        save();
        publishRefreshTargets(publication, null);
        state.status = 'rolled-back';
        save();
        return;
      }
      requireValue(!['rolling-back', 'rolled-back'].includes(state.status) && !Object.values(state.targets).includes('restored'),
        'A rolled-back generation cannot be republished; use a new private run.', 'refresh_already_rolled_back');
      state.status = 'running';
      delete state.failure;
      save();
      const groupMeArchive = path.join(root, 'groupme', 'groupme-metadata.zip');
      const originals = [...config.inputs];
      originals.forEach(file => confirmLocation(file, writable));
      if (native) {
        const group = native.inputs.find(input => input.profile === 'groupme-export-v1');
        requireValue(!config.groupMeParts.length || group?.archive === groupMeArchive,
          'The protected request must pin the deterministic GroupMe output.', 'refresh_groupme_approval_required');
        // Only the protected runner can open raw archives; its request pins their approved digests.
        requireValue(native.inputs.flatMap(runArchives).every(({ archive }) => archive === groupMeArchive ||
          writable.every(folder => !within(folder, archive))), 'A protected original overlaps a refresh output.', 'unsafe_refresh_overlap');
      }
      if (sheetInput) {
        const { request } = sheetInput;
        originals.push(request.sheetFile);
        requireValue(Object.keys(request.saved).length === 0,
          'Move saved Sheet supplements to the refresh recipe; keep request.saved empty.', 'refresh_sheet_recipe_split');
      }
      const inputHashes = () => [...new Set(originals)].map(file => {
        confirmLocation(file, writable);
        return [file, fileHash(file)];
      });
      const hashes = inputHashes(), codeDigest = implementationDigest(), inputDigest = hashJSON([hashes, codeDigest]);
      verifyApproval();
      const verifyOriginals = () => requireValue(hashJSON(inputHashes()) === hashJSON(hashes),
        'An original changed during the refresh; no further target will be updated.', 'refresh_input_changed');
      const verifyApprovedRequest = (file: string, expected: string) => requireValue(fileHash(file) === expected &&
        hashes.find(([name]) => name === file)?.[1] === expected,
        'A source request changed during the refresh.', 'refresh_input_changed');
      for (const { manifest } of config.recipe.reviewedLinkInputs) verifyApprovedRequest(...manifest);
      requireValue(hashes[0][1] === digest, 'The config changed during preflight.', 'refresh_input_changed');
      requireValue(state.inputDigest === null || state.inputDigest === inputDigest,
        'An original or refresh implementation changed since the last attempt; use a fresh config/run.', 'refresh_input_changed');
      state.inputDigest = inputDigest;
      save();

      // A completed step is atomically named only after its exact outputs are pinned.
      const checkpoint = async (name: string, execute: (directory: string, interrupted: boolean) => void | Promise<void>,
        verify?: (files: ReturnType<typeof treeHashes>) => void) => {
        step = name;
        const directory = path.join(root, name), present = fs.existsSync(directory), prior = state.steps[name];
        const verifyCheckpoint = (folder: string) => {
          manualOutputLocation(folder, 'private');
          const memo = read(path.join(folder, CHECKPOINT)) as {
            configDigest?: string; inputDigest?: string; digest?: string; completedAt?: string;
          } | null;
          const files = treeHashes(folder, CHECKPOINT);
          requireValue(memo?.configDigest === digest && memo.inputDigest === inputDigest &&
            isDigest(memo.digest) && typeof memo.completedAt === 'string' &&
            (!prior || prior.digest === memo.digest) && memo.digest === hashJSON(files),
          'A completed checkpoint changed; do not replay it.', 'refresh_checkpoint_changed');
          verify?.(files);
          return memo;
        };
        if (!present) {
          requireValue(!prior, 'A checkpoint is missing; do not replay a completed step.', 'refresh_checkpoint_changed');
          const prefix = `.refresh-stage-${name}-`;
          const previous = fs.readdirSync(root).filter(file => file.startsWith(prefix));
          const interrupted = previous.length > 0;
          const interruptedMuse = name === 'muse' && interrupted;
          requireValue(name !== 'sheet' || previous.length <= 1, 'Multiple Sheet stages need reconciliation.', 'refresh_sheet_interrupted');
          requireValue(!interruptedMuse || previous.length === 1,
            'Multiple Muse capture stages need reconciliation.', 'refresh_muse_interrupted');
          const stage = interrupted && (name === 'sheet' || interruptedMuse) ? path.join(root, previous[0]) :
            fs.mkdtempSync(path.join(root, prefix));
          manualOutputLocation(stage, 'private');
          const marker = path.join(stage, CHECKPOINT), pending = path.join(stage, CHECKPOINT_TEMP);
          if (interruptedMuse) {
            requireValue(fs.existsSync(marker), 'The interrupted Muse capture was not pinned; use a fresh approved run.',
              'refresh_muse_interrupted');
            verifyCheckpoint(stage);
          }
          if (fs.existsSync(pending)) {
            fileHash(pending);
            fs.unlinkSync(pending);
          }
          if (!fs.existsSync(marker)) {
            await execute(stage, interrupted);
            const files = treeHashes(stage);
            verify?.(files);
            persistText(marker, JSON.stringify({ configDigest: digest, inputDigest,
              digest: hashJSON(files), completedAt: new Date().toISOString() }) + '\n', pending);
          }
          fs.renameSync(stage, directory);
        }
        const memo = verifyCheckpoint(directory);
        state.steps[name] = { digest: memo.digest, completedAt: memo.completedAt };
        save();
        return directory;
      };

      const museFiles = [...(config.recipe.museFiles ?? [])];
      if (museDirectory) {
        const capture = await checkpoint('muse', directory => captureMuseExports(museDirectory, directory));
        museFiles.push(...capturedMuseFiles(capture));
        // The synced folder can change after preflight; bound what was actually captured.
        if (standing) standingSaved(capturedMuseFiles(capture));
      }

      const sheet = sheetInput ? await checkpoint('sheet', (directory, interrupted) => {
        verifyApproval();
        const baselineDigest = approved[2][1], requestDigest = hash(sheetInput.requestBytes);
        if (interrupted) {
          const bundle = path.join(directory, 'refresh', 'bundle');
          requireValue(fs.existsSync(bundle), 'A Sheet read may already have run; reconcile before starting a new run.',
            'refresh_sheet_interrupted');
          const files = treeHashes(bundle), receipt = read(path.join(bundle, 'sheet-refresh.json')) as {
            kind?: string; status?: string; requestInputDigest?: string; baselineInputDigest?: string; inputDigest?: string;
            receipts?: { file: string; digest: string }[];
          };
          requireValue(receipt?.kind === 'sheet-dashboard-refresh-result' && receipt.status === 'partial' &&
            receipt.requestInputDigest === requestDigest && files['refresh-request.original.json'] === requestDigest &&
            receipt.baselineInputDigest === baselineDigest && files['baseline-sheet.original.json'] === baselineDigest &&
            isDigest(receipt.inputDigest) && receipt.inputDigest === files['sheet-snapshot.json'] &&
            Array.isArray(receipt.receipts) && receipt.receipts.length === sheetInput.tables.length + 1 &&
            receipt.receipts.every((entry, index) => entry?.file === sheetReadFile(index) &&
              isDigest(entry.digest) && files[entry.file] === entry.digest),
          'The committed Sheet bundle does not match its receipt or approval.', 'refresh_sheet_receipt_mismatch');
          return;
        }
        refreshSheet(config.sheetRequest!, directory, undefined, { ...dependencies.readSheet,
          expected: { requestDigest, baselineDigest } });
      }, files => {
        requireValue(files[`refresh/bundle/${sheetReadFile(0)}`] === sheetInput.request.cli.schemaDigest,
          'The committed Sheet schema does not match its approval.', 'refresh_sheet_receipt_mismatch');
      }) : undefined;
      for (const [index, file] of config.manualRuns.entries()) {
        await checkpoint(`manual-${index + 1}`, directory => {
          const run = read(file, MAX_HANDOFF) as ManualRun;
          requireValue(run?.dataClass === 'private', 'Expected a private projected handoff.', 'refresh_handoff_invalid');
          saveManualRun(run, directory);
          requireValue(run.sources.every(source => ['partial', 'collected'].includes(source.status)),
            'An approved handoff has a failed or unavailable source.', 'refresh_source_unavailable');
        });
      }
      if (config.groupMeParts.length) await checkpoint('groupme', directory => {
        const { report, exitCode } = slimGroupMeExport(config.groupMeParts, directory);
        const group = native?.inputs.find(input => input.profile === 'groupme-export-v1');
        requireValue(exitCode === 0 && report.archive, 'GroupMe slimming/import verification failed.', 'refresh_groupme_failed');
        requireValue(report.archive.sha256 === group?.archiveSha256,
          'The GroupMe metadata digest needs a matching owner-approved protected request.', 'refresh_groupme_approval_required');
      });
      const nativeFiles: string[] = [];
      const verifyNative = () => {
        if (!native) return;
        const run = path.join(native.outputRoot, 'run');
        const memo = read(path.join(root, 'native', 'private-refresh-native.json')) as { outputDigest?: string } | null;
        requireValue(isDigest(memo?.outputDigest) && memo.outputDigest === hashJSON(treeHashes(run)),
          'Protected run outputs were changed or purged.', 'refresh_native_receipt_mismatch');
      };
      if (config.nativeMetaRequest && native) {
        await checkpoint('native', async directory => {
          const run = path.join(native.outputRoot, 'run');
          verifyApprovedRequest(config.nativeMetaRequest!, native.requestDigest);
          if (!state.nativeStarted) {
            requireValue(fs.readdirSync(native.outputRoot).length === 0,
              'The protected run needs a fresh empty output directory.', 'refresh_native_existing_output');
            verifyOriginals();
            state.nativeStarted = native.requestDigest;
            save();
            await (dependencies.runNative ?? runProtectedNativeMeta)(config.nativeMetaRequest!, native.requestDigest);
          }
          requireValue(state.nativeStarted === native.requestDigest && fs.existsSync(run),
            'An interrupted protected run needs reconciliation; do not replay extraction.', 'refresh_native_interrupted');
          const { tree } = committedNativeRun(native);
          publish(path.join(directory, 'private-refresh-native.json'), { outputDigest: hashJSON(tree) });
        });
        step = 'native';
        verifyNative();
        nativeFiles.push(...committedNativeRun(native).files);
        nativeFiles.forEach(file => readNativeMetaInput(file));
      }
      const savedNativeDigest = savedNative && hashJSON(savedNative.files.map(file => fileHash(file)));
      const verifySavedNative = () => requireValue(!savedNative ||
        hashJSON(savedNativeRuns(config.nativeMetaRuns, config.nativeMetaOutputs).files.map(file => fileHash(file))) === savedNativeDigest,
      'Committed protected outputs were changed or purged.', 'refresh_native_receipt_mismatch');
      if (savedNative) {
        savedNative.files.forEach(file => readNativeMetaInput(file));
        nativeFiles.push(...savedNative.files);
      }
      // A CSV or People directory alone is outside the gate's covered sources.
      const expectCoverageSources = Boolean(sheet || config.recipe.sheetFile || config.recipe.observationsFile ||
        config.recipe.gmailFile || museFiles.length || nativeFiles.length);
      const coverageBaselines = () => refreshCoverageBaselines(config);
      const build = await checkpoint('build', directory => {
        const bundle = sheet && path.join(sheet, 'refresh', 'bundle');
        const [gmailPreviousFile, ...gmailAdditionalBaselineFiles] = refreshGmailBaselines(config);
        importContactCSV({ ...config.recipe, output: directory, museFiles, nativeMetaFiles: nativeFiles,
          previousCoverageFiles: coverageBaselines(), gmailPreviousFile, gmailAdditionalBaselineFiles,
          ...(bundle && { sheetFile: path.join(bundle, 'sheet-snapshot.json'), reviewedSheetFile: path.join(bundle, 'baseline-sheet.original.json') }) });
        step = 'coverage';
        coveragePassed(path.join(directory, 'preview'), expectCoverageSources);
      });
      const preview = path.join(build, 'preview');
      const gmailLedger = path.join(preview, GMAIL_COVERAGE_FILE);
      const verifyGmailCoverage = () => requireNoGmailLoss(
        fileHash(gmailLedger, true) === null ? null : readPreviousGmailCoverage(gmailLedger),
        refreshGmailBaselines(config).map(readPreviousGmailCoverage), config.recipe.gmailRemovals ?? []);
      step = 'coverage';
      coveragePassed(preview, expectCoverageSources);
      verifyGmailCoverage();
      requireUnusedEvidence(readUnusedEvidence(path.join(preview, COVERAGE_LEDGER), 'private'),
        coverageBaselines().map(file => readUnusedEvidence(file, 'private')));
      const verified = treeHashes(preview), files = publishableFiles(verified), buildDigest = hashJSON(verified);
      step = 'browser';
      verifyRefreshRenderer(preview, files, connectionAssets());
      const browser = await checkpoint('browser', async directory => {
        await (dependencies.browser ?? checkRefreshBrowser)(preview, directory);
        publish(path.join(directory, 'private-refresh-browser.json'), { buildDigest, widths: REFRESH_WIDTHS });
      });
      const report = read(path.join(browser, 'private-refresh-browser.json')) as { buildDigest?: string; widths?: unknown } | null;
      step = 'publish';
      const renderer = connectionAssets();
      verifyRefreshRenderer(preview, files, renderer);
      requireValue(report?.buildDigest === buildDigest && JSON.stringify(report.widths) === JSON.stringify(REFRESH_WIDTHS) &&
        buildDigest === hashJSON(treeHashes(preview)), 'Build changed during verification; no target was updated.', 'refresh_input_changed');
      verifyOriginals();
      requireValue(implementationDigest() === codeDigest, 'Refresh implementation changed during verification.', 'refresh_input_changed');
      verifyNative();
      verifySavedNative();
      state.rendererDigest = renderer.digest;
      save();
      publishRefreshTargets({ ...publication, beforeWrite: () => {
        requireValue((!native || Date.now() < Date.parse(native.retention.expiresAt)) &&
          (!savedNative?.expiresAt || Date.now() < Date.parse(savedNative.expiresAt)),
          'Protected retention expired; no further target will be updated.', 'protected_retention_expired');
        verifyGmailCoverage();
        requireUnusedEvidence(readUnusedEvidence(path.join(preview, COVERAGE_LEDGER), 'private'),
          coverageBaselines().map(file => readUnusedEvidence(file, 'private')));
      } }, { build: preview, assets: files });
      state.status = 'published';
      save();
    } catch (error) {
      if (mode === 'refresh' && !['rolling-back', 'rolled-back'].includes(state.status)) state.status = 'failed';
      const code = errorCode(error) ?? 'refresh_step_failed';
      const coverageFailure = ['critical_field_dropped', 'unexplained_duplicate_people', 'gmail_coverage_dropped',
        'unused_evidence_increased'].includes(code);
      if (coverageFailure) step = 'coverage';
      state.failure = { step, code };
      save();
      if (error instanceof CollectionError && (coverageFailure || code === 'refresh_coverage_missing' || code === RENDERER_MISMATCH)) throw error;
      throw new CollectionError(code, `Private refresh stopped at ${step} (${code}); inspect the private receipt and runbook.`);
    }
  } finally { releaseLock(lock, fd); }
}
