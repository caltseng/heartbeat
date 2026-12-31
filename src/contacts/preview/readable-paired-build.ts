import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { canonical, decodeJSON, errorCode, hash, hashJSON, instant, isDigest, jsonForHtml,
  manualOutputLocation, publish, readPrivateFile, REPO_ROOT, requireValue, runCLI } from '../core/lib.ts';
import { readProfilePhotos } from '../links/link-files.ts';
import { readClosePortraitAssets } from '../sources/close-portrait-assets.ts';
import { readGooglePhotos } from '../sources/google-photos.ts';
import { requireGmailCoverageFloors } from '../sources/gmail-snapshots.ts';
import { groupTagData } from './group-tag-panel.ts';
import { loadPrivateRefreshConfig, refreshCoverageBaselines, refreshGmailFloors } from './private-refresh-config.ts';
import { museExportFiles } from './muse-refresh.ts';
import { savedNativeRuns } from './committed-native.ts';
import { readNativeMetaInput } from '../links/native-meta-inputs.ts';
import type { prepareContactPreview } from './contact-csv.ts';
import type { loadWithReviewEdits } from './review-edits.ts';

type Preview = ReturnType<typeof prepareContactPreview>;
export const isRevision = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const privateFile = (file: string, limit = 10 * 1024 * 1024) => readPrivateFile(file, limit,
  'Choose pinned saved build inputs outside Git.');

export function assertCheckout(root: string, head: string) {
  const git = (...args: string[]) => execFileSync('git', ['--no-pager', '-C', root, ...args],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim();
  requireValue(isRevision(head) && git('rev-parse', 'HEAD') === head && git('status', '--porcelain', '--untracked-files=all') === '',
    'Use a clean checkout at the exact approved revision.', 'paired_revision_changed');
}

function contactWithoutCheckboxRepresentation(contact: Preview['snapshot']['contacts'][number]) {
  if (!contact.sheet) return contact;
  const { christianStatusNative, ...sheet } = contact.sheet;
  return { ...contact, sheet };
}

function servedPages(preview: Preview) {
  const { snapshot, graph, pageFiles } = preview;
  const statuses = new Map(snapshot.contacts.filter(contact => contact.sheet).map(contact =>
    [contact.id, Boolean(contact.sheet.christianStatusNative)]));
  // Only the route derived from this snapshot's bytes may vary, not any other reference to the group.
  const fallbackRoutes = new Map(groupTagData(snapshot, graph)?.groups.flatMap(({ id, route, key }) =>
    key === null ? [[id, route] as const] : []));
  const routeFor = (id: string, route: unknown) =>
    fallbackRoutes.has(id) && fallbackRoutes.get(id) === route ? `$verified-group-route:${id}` : route;
  return pageFiles.map(([file, html]) => [file, html.replace(
    /(<script\b[^>]*type="application\/json"[^>]*>)([\s\S]*?)(<\/script>)/g, (_, open: string, json: string, close: string) => {
      const data = decodeJSON(Buffer.from(json), 'Served dashboard data');
      if (open.includes('id="friendship-tag-data"')) {
        if (data.inputDigest === snapshot.inputDigest) data.inputDigest = '$verified-sheet-bytes';
        for (const contact of data.contacts ?? []) {
          if (typeof contact.christianStatusNative === 'boolean' && statuses.get(contact.id) === contact.christianStatusNative)
            delete contact.christianStatusNative;
        }
      } else if (open.includes('id="link-people-data"') && data.inputs?.contactsInputDigest === snapshot.inputDigest) {
        data.inputs.contactsInputDigest = '$verified-sheet-bytes';
      } else if (open.includes('id="group-tag-data"') || open.includes('id="workspace-data"')) {
        for (const group of data.groups ?? []) {
          if (Object.hasOwn(group, 'route')) group.route = routeFor(group.id, group.route);
        }
      } else if (open.includes('id="group-tag-chart-data"')) {
        for (const group of data.groups ?? []) group[1] = routeFor(group[0], group[1]);
      }
      return open + jsonForHtml(canonical(data)) + close;
    })]);
}

export function compareReadablePreviews(before: Preview, after: Preview) {
  const check = (scope: string, left: unknown, right: unknown) =>
    requireValue(isDeepStrictEqual(left, right), `Paired build mismatch: ${scope}.`, `paired_${scope}_mismatch`);
  const count = (value: ReadonlyMap<unknown, ReadonlySet<unknown>> | undefined) =>
    [...(value?.values() ?? [])].reduce((total, dates) => total + dates.size, 0);
  const models = (p: Preview) => {
    const { snapshot: s, graph: g } = p;
    const inputPin = <T extends { contactsInputDigest?: string }>(view: T) => view.contactsInputDigest === s.inputDigest ?
      { ...view, contactsInputDigest: '$verified-sheet-bytes' } : view;
    return {
      contacts: [s.namespace, s.sheet?.spreadsheetId, s.sheet?.selectedTab,
        s.contacts.map(contactWithoutCheckboxRepresentation), s.sheet?.aliases, s.sheet?.households,
        s.sheet?.identityFingerprint, s.sheet?.christianStatusColumn, s.sheet?.friendshipTagsColumn, s.ignoredRows],
      dates: [g.asOf, g.ringDay, g.activityDatesByChat, g.nativeUtcDaysByChat, g.latestSnapshotDays,
        g.contactFallbackDays, g.exactGroupActivityByChat, s.exportedAt],
      links: [p.peopleLinks?.people, p.peopleLinks?.rejections, p.memberLinks?.bindings, p.sheetAliases?.bindings,
        { ...p.candidateLinks, inputs: inputPin(p.candidateLinks.inputs) }, p.memberCandidates && inputPin(p.memberCandidates),
        p.reviewAttention, g.linkEvidence, g.rejectedSheetLinks, g.messagesRoster],
      decisions: [p.reviewEdits?.report, p.tagCatalogue?.tags, p.reviewEditsDigest],
      graph: g,
      coverage: [p.coverage, p.fieldCoverage, p.coverageLedger],
      served: servedPages(p)
    };
  };
  const left = models(before), right = models(after);
  for (const scope of Object.keys(left) as (keyof typeof left)[]) check(scope, left[scope], right[scope]);
  return { contacts: after.snapshot.contacts.length, mergedRows: after.snapshot.sheet?.aliases.length ?? 0,
    dateEntries: count(after.graph.activityDatesByChat) + count(after.graph.nativeUtcDaysByChat),
    confirmedPeople: after.peopleLinks?.people.length ?? 0, memberLinks: after.memberLinks?.bindings.length ?? 0,
    savedReviewChoices: after.reviewEdits?.report.choices ?? 0, pages: after.pageFiles.length,
    coveredFields: after.fieldCoverage.sources.length };
}

export function savedRefreshBuild(configFile: string) {
  const config = loadPrivateRefreshConfig(configFile);
  requireValue(config.recipe.sheetFile && !config.sheetRequest && !config.nativeMetaRequest && !config.groupMeParts.length,
    'Use the actual saved-input refresh config with --sheet. Do not drop protected sources or run collection to make the pair pass.',
    'paired_needs_saved_refresh');
  // Saved native metadata comes only from committed, receipted protected runs, never from new collection or raw paths.
  const native = savedNativeRuns(config.nativeMetaRuns, config.nativeMetaOutputs), nativeMetaFiles = native.files;
  nativeMetaFiles.forEach(file => readNativeMetaInput(file));
  const previousCoverageFiles = refreshCoverageBaselines(config), gmailPublishedFiles = refreshGmailFloors(config);
  // The refresh captures the synced Muse exports at build time; the pair reads the same verified files and pins them.
  const museFiles = [...(config.recipe.museFiles ?? []),
    ...(config.museDirectory ? museExportFiles(config.museDirectory).map(entry => entry.path) : [])];
  const saved = { ...config.recipe, museFiles, nativeMetaFiles, previousCoverageFiles, gmailPublishedFiles };
  const files = [...new Set([...config.savedBuildFiles, ...museFiles, ...config.manualRuns, ...previousCoverageFiles,
    ...gmailPublishedFiles, ...native.pinned])];
  const sheetFile = fs.realpathSync(config.recipe.sheetFile);
  requireValue(files.every(file => fs.realpathSync(file) !== sheetFile),
    'Use an immutable copy for --reviewed-sheet or any other input that refers to the shared Sheet.',
    'paired_shared_sheet_input');
  const journals = new Set([saved.reviewEditsFile,
    ...saved.reviewedLinkInputs.flatMap(({ historicalJournal }) => historicalJournal ? [historicalJournal.file] : [])]);
  const hashes = new Map(files.map(file =>
    [file, hash(privateFile(file, (journals.has(file) ? 256 : 64) * 1024 * 1024))]));
  requireValue(saved.reviewedLinkInputs.every(({ manifest: [file, digest] }) => hashes.get(file) === digest),
    'Historical Review links inputs changed while checking the saved build.', 'paired_input_changed');
  const inputDigest = hashJSON([path.resolve(configFile), config.digest, [...hashes]]);
  // The pinned manifests bind their referenced assets. Check those bytes too, including just before cutover.
  const photoFiles = typeof saved.photosFile === 'string' ? [saved.photosFile] : saved.photosFile ?? [];
  for (const file of photoFiles) readProfilePhotos(file, 'private');
  for (const folder of saved.closePortraitFolders ?? []) readClosePortraitAssets(folder);
  if (saved.googlePhotosFile) readGooglePhotos(saved.googlePhotosFile, 'private');
  requireValue(config.digest === hash(privateFile(configFile, 256 * 1024)),
    'The refresh config changed while checking the saved build.', 'paired_input_changed');
  return { saved, inputDigest };
}

export function loadPairedContactImport(load: typeof loadWithReviewEdits, options: Parameters<typeof loadWithReviewEdits>[0],
  buildAt: string) {
  const { gmailPublishedFiles = [] } = options;
  const loaded = load({ ...options, gmailPreviousFile: options.gmailPreviousFile ?? gmailPublishedFiles[0] }, buildAt);
  if (gmailPublishedFiles.length) {
    const { gmail, gmailComparison } = loaded.imported;
    requireValue(gmail === null || gmailComparison?.merged,
      'The checkout does not report comparable Gmail coverage.', 'paired_gmail_coverage_incompatible');
    // Older loaders only enforce gmailPreviousFile; check their actual merged result against every target.
    requireGmailCoverageFloors(gmailComparison?.merged ?? null, gmailPublishedFiles, options.gmailRemovals);
  }
  return loaded;
}

export function pairedReadableBuild(baselineRoot: string, baseline: string, candidate: string, configFile: string, trialFolder: string) {
  requireValue(path.isAbsolute(baselineRoot) && baseline !== candidate, 'Choose separate exact baseline and candidate checkouts.');
  assertCheckout(baselineRoot, baseline);
  assertCheckout(REPO_ROOT, candidate);
  const folder = manualOutputLocation(trialFolder, 'private');
  const receiptFile = path.join(folder, 'paired.json');
  requireValue(!fs.existsSync(receiptFile), 'This trial already has a paired-build receipt.');
  const trial = decodeJSON(privateFile(path.join(folder, 'trial.json'), 64 * 1024), 'Trial receipt');
  const buildAt = instant(trial?.buildAt, 'Trial build clock', undefined, { canonicalInstant: true });
  const [legacy, readable] = ['legacy.json', 'readable.json'].map(file => path.join(folder, file));
  const verifyTrial = () => requireValue(isDigest(trial?.requestDigest) && isDigest(trial?.legacySnapshot) && isDigest(trial?.readableSnapshot) &&
    isDeepStrictEqual(trial, decodeJSON(privateFile(path.join(folder, 'trial.json'), 64 * 1024), 'Trial receipt')) &&
    trial.legacySnapshot === hash(privateFile(legacy)) && trial.readableSnapshot === hash(privateFile(readable)),
    'The trial snapshots no longer match their verified receipt.', 'paired_input_changed');
  verifyTrial();
  const { inputDigest, saved: { reachOutRecordFile, ownerMissesFile, previousCoverageFiles, ...options } } =
    savedRefreshBuild(configFile);
  function build(root: string, label: string, sheetFile: string) {
    const output = path.join(folder, label);
    fs.mkdirSync(output);
    const { loadWithReviewEdits: load } = require(path.join(root, 'src', 'contacts', 'preview', 'review-edits.ts')) as
      { loadWithReviewEdits: typeof loadWithReviewEdits };
    const { prepareContactPreview: prepare } = require(path.join(root, 'src', 'contacts', 'preview', 'contact-csv.ts')) as
      { prepareContactPreview: typeof prepareContactPreview };
    const { imported, reviewEdits } = loadPairedContactImport(load, { ...options, sheetFile, output }, buildAt);
    imported.snapshot.importedAt = buildAt;
    return prepare({ ...imported, reviewEdits }, reachOutRecordFile, buildAt, { ownerMissesFile, previousCoverageFiles });
  }
  const counts = compareReadablePreviews(build(baselineRoot, 'paired-baseline', legacy), build(REPO_ROOT, 'paired-candidate', readable));
  verifyTrial();
  requireValue(inputDigest === savedRefreshBuild(configFile).inputDigest,
    'A saved paired build input changed during comparison.', 'paired_input_changed');
  assertCheckout(baselineRoot, baseline);
  assertCheckout(REPO_ROOT, candidate);
  publish(receiptFile, { kind: 'heartbeat-readable-paired', status: 'passed', baseline, candidate, inputDigest,
    requestDigest: trial.requestDigest, legacySnapshot: trial.legacySnapshot, readableSnapshot: trial.readableSnapshot, buildAt, counts });
  return counts;
}

if (require.main === module) runCLI(() => {
  const [root, baseline, candidate, config, folder, ...rest] = process.argv.slice(2);
  requireValue(root && baseline && candidate && config && folder && !rest.length,
    'Usage: contacts:readable-pair <baseline-checkout> <baseline-sha> <candidate-sha> <private-refresh.json> <private-trial-directory>');
  console.log(JSON.stringify(pairedReadableBuild(root, baseline, candidate, config, folder)));
  return 0;
}, error => {
  const code = errorCode(error) ?? 'paired_build_failed';
  const hint = code === 'paired_needs_saved_refresh' ? ' Use the actual saved-input refresh config. Stop if it requires protected collection.' :
    code === 'paired_shared_sheet_input' ? ' Use a separate immutable reviewed Sheet input.' :
    code === 'paired_gmail_coverage_incompatible' ? ' Both checkouts must report comparable Gmail coverage.' : '';
  console.error(`Paired build stopped (${code}).${hint} No contact details printed.`);
  return 1;
});
