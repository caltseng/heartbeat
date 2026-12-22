import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { canonical, decodeJSON, errorCode, hash, hashJSON, instant, isDigest, jsonForHtml,
  manualOutputLocation, object, publish, readPrivateFile, REPO_ROOT, requireValue, runCLI } from '../core/lib.ts';
import { contactImportArgs } from '../model/contact-import.ts';
import { CLOSE_GOOGLE_PHOTOS, CLOSE_GROUPME_PHOTOS } from '../sources/close-portrait-assets.ts';
import { gmailSnapshotFiles } from '../sources/gmail-snapshots.ts';
import type { prepareContactPreview } from './contact-csv.ts';
import type { loadWithReviewEdits } from './review-edits.ts';

type Preview = ReturnType<typeof prepareContactPreview>;
export const isRevision = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const extras = ['--friendship-tag-catalogue', '--friendship-tag-proposals', '--reach-out-decisions',
  '--owner-misses', '--previous-coverage'];
const literals = new Set(['--time-zone', '--messages-batch-budget', '--messages-thread-budget',
  '--messages-observation-budget', '--exclude-critical-field', '--gmail-remove']);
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
  const { snapshot, pageFiles } = preview;
  const statuses = new Map(snapshot.contacts.filter(contact => contact.sheet).map(contact =>
    [contact.id, Boolean(contact.sheet.christianStatusNative)]));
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

export function pairedReadableBuild(baselineRoot: string, baseline: string, candidate: string, recipeFile: string, trialFolder: string) {
  requireValue(path.isAbsolute(baselineRoot) && baseline !== candidate, 'Choose separate exact baseline and candidate checkouts.');
  assertCheckout(baselineRoot, baseline);
  assertCheckout(REPO_ROOT, candidate);
  const folder = manualOutputLocation(trialFolder, 'private');
  const receiptFile = path.join(folder, 'paired.json');
  requireValue(!fs.existsSync(receiptFile), 'This trial already has a paired-build receipt.');
  const trial = decodeJSON(privateFile(path.join(folder, 'trial.json'), 64 * 1024), 'Trial receipt');
  const buildAt = instant(trial?.buildAt, 'Trial build clock', undefined, { canonicalInstant: true });
  const [legacy, readable] = ['legacy.json', 'readable.json'].map(file => path.join(folder, file));
  requireValue(isDigest(trial?.legacySnapshot) && isDigest(trial?.readableSnapshot) &&
    trial.legacySnapshot === hash(privateFile(legacy)) && trial.readableSnapshot === hash(privateFile(readable)),
  'The trial snapshots no longer match their verified receipt.', 'paired_input_changed');
  const raw = privateFile(recipeFile, 256 * 1024);
  const recipe = decodeJSON(raw, 'Paired build recipe') as unknown;
  object(recipe, ['args'], 'Paired build recipe');
  const { args } = recipe;
  requireValue(Array.isArray(args) && args.length <= 200 && args.length % 2 === 0 &&
    args.every(arg => typeof arg === 'string') &&
    !args.some((arg, index) => index % 2 === 0 && ['--input', '--output', '--sheet', '--google-people',
      '--contacts-exported-at'].includes(arg)), 'Use identical saved input arguments without source or output overrides.');
  const resolvedArgs = args.map((arg: string, i: number) => {
    if (i % 2 === 0 || literals.has(args[i - 1])) return arg;
    return path.resolve(path.dirname(recipeFile), arg);
  });
  const { flags, options } = contactImportArgs(resolvedArgs, extras, 'Unsupported paired build argument.');
  const evidence = () => {
    requireValue(raw.equals(privateFile(recipeFile, 256 * 1024)) &&
      trial.legacySnapshot === hash(privateFile(legacy)) && trial.readableSnapshot === hash(privateFile(readable)),
    'The recipe or trial inputs changed during comparison.', 'paired_input_changed');
    return hashJSON([hash(raw), trial.legacySnapshot, trial.readableSnapshot, resolvedArgs.flatMap((file, i) => {
      const flag = resolvedArgs[i - 1];
      if (i % 2 === 0 || literals.has(flag)) return [];
      const files = flag === '--gmail' ? gmailSnapshotFiles([file]) : flag === '--portrait-fill' ?
        [CLOSE_GOOGLE_PHOTOS, CLOSE_GROUPME_PHOTOS].map(name => path.join(file, name)).filter(name => fs.existsSync(name)) :
        [file];
      // Photo readers in each build verify the referenced bytes against their manifest or digest-bound filenames.
      const limit = (flag === '--review-edits' ? 256 : 64) * 1024 * 1024;
      return files.map(entry => hash(privateFile(entry, limit)));
    })]);
  };
  const inputDigest = evidence();
  const saved = { ...options, friendshipTagCatalogueFile: flags.get('--friendship-tag-catalogue'),
    friendshipTagProposalsFile: flags.get('--friendship-tag-proposals') };
  function build(root: string, label: string, sheetFile: string) {
    const output = path.join(folder, label);
    fs.mkdirSync(output);
    const { loadWithReviewEdits: load } = require(path.join(root, 'src', 'contacts', 'preview', 'review-edits.ts')) as
      { loadWithReviewEdits: typeof loadWithReviewEdits };
    const { prepareContactPreview: prepare } = require(path.join(root, 'src', 'contacts', 'preview', 'contact-csv.ts')) as
      { prepareContactPreview: typeof prepareContactPreview };
    const { imported, reviewEdits } = load({ ...saved, sheetFile, output }, buildAt);
    imported.snapshot.importedAt = buildAt;
    return prepare({ ...imported, reviewEdits }, flags.get('--reach-out-decisions'), buildAt,
      { ownerMissesFile: flags.get('--owner-misses'),
        previousCoverageFiles: flags.has('--previous-coverage') ? [flags.get('--previous-coverage')!] : [] });
  }
  const counts = compareReadablePreviews(build(baselineRoot, 'paired-baseline', legacy), build(REPO_ROOT, 'paired-candidate', readable));
  requireValue(inputDigest === evidence(), 'A saved paired build input changed during comparison.', 'paired_input_changed');
  assertCheckout(baselineRoot, baseline);
  assertCheckout(REPO_ROOT, candidate);
  publish(receiptFile, { kind: 'heartbeat-readable-paired', status: 'passed', baseline, candidate, inputDigest,
    legacySnapshot: trial.legacySnapshot, readableSnapshot: trial.readableSnapshot, buildAt, counts });
  return counts;
}

if (require.main === module) runCLI(() => {
  const [root, baseline, candidate, recipe, folder, ...rest] = process.argv.slice(2);
  requireValue(root && baseline && candidate && recipe && folder && !rest.length,
    'Usage: contacts:readable-pair <baseline-checkout> <baseline-sha> <candidate-sha> <private-recipe.json> <private-trial-directory>');
  console.log(JSON.stringify(pairedReadableBuild(root, baseline, candidate, recipe, folder)));
  return 0;
}, error => {
  console.error(`Paired build stopped (${errorCode(error) ?? 'paired_build_failed'}). No contact details printed.`);
  return 1;
});
