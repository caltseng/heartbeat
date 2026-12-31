import fs from 'node:fs';
import path from 'node:path';
import { decodeJSON, hash, manualOutputLocation, object, publish, readPrivateFile, requireValue, text } from '../core/lib.ts';
import { contactImportArgs, readReviewedLinkInputs } from '../model/contact-import.ts';
import { CLOSE_GOOGLE_PHOTOS, CLOSE_GROUPME_PHOTOS } from '../sources/close-portrait-assets.ts';
import { GMAIL_COVERAGE_FILE, gmailSnapshotFiles } from '../sources/gmail-snapshots.ts';
import { COVERAGE_LEDGER } from './coverage-ledger.ts';
import { fileHash } from './private-refresh-publish.ts';
import { savedNativeRuns } from './committed-native.ts';

const MAX_CONFIG_BYTES = 256 * 1024;
const extras = ['--friendship-tag-catalogue', '--friendship-tag-proposals', '--reach-out-decisions', '--owner-misses',
  '--previous-coverage'];
const literalFlags = new Set(['--time-zone', '--contacts-exported-at', '--messages-batch-budget', '--messages-thread-budget',
  '--messages-observation-budget', '--exclude-critical-field', '--gmail-remove']);
type Schema = { const?: string | number; type?: 'object' | 'array' | 'string'; required?: string[];
  properties?: Record<string, Schema>; additionalProperties?: false; items?: Schema; uniqueItems?: boolean;
  minItems?: number; maxItems?: number; minLength?: number; maxLength?: number };
const schema: Schema = require('../../../docs/runbooks/private-refresh.schema.json');

// The checked-in schema uses only these structural JSON Schema keywords.
function validate(value: unknown, rule: Schema, label: string): void {
  const mismatch = `${label} does not match the private refresh schema.`;
  if (rule.const !== undefined) requireValue(value === rule.const, mismatch);
  if (rule.type === 'object') {
    const fields = rule.properties ?? {};
    object(value, Object.keys(fields), label);
    requireValue((rule.required ?? []).every(key => Object.hasOwn(value, key)), mismatch);
    for (const [key, entry] of Object.entries(value)) validate(entry, fields[key], `${label}.${key}`);
  } else if (rule.type === 'array') {
    requireValue(Array.isArray(value) && value.length >= (rule.minItems ?? 0) &&
      value.length <= (rule.maxItems ?? Infinity) && (!rule.uniqueItems || new Set(value).size === value.length), mismatch);
    if (rule.items) value.forEach(item => validate(item, rule.items!, label));
  } else if (rule.type === 'string') {
    requireValue(typeof value === 'string' && value.length >= (rule.minLength ?? 0) && value.length <= (rule.maxLength ?? Infinity), mismatch);
  }
}

type RawConfig = { schemaVersion: 1; kind: 'heartbeat-private-refresh'; runDirectory: string; publishTargets: string[];
  sources: { sheetRequest?: string; nativeMetaRequest?: string; nativeMetaRuns?: string[]; nativeMetaOutputs?: string[];
    manualRuns?: string[];
    groupMeParts?: string[]; museDirectory?: string };
  recipe: { args: string[] } };

function resolveConfig(value: RawConfig, file: string, digest: string, readHistoricalInputs = true) {
  const base = path.dirname(path.resolve(file));
  const resolve = (value: unknown, label: string) => {
    const input = text(value, label);
    requireValue(input.length <= 1024 && !/[\x00-\x1f]/.test(input) && !input.startsWith('\\\\') &&
      (!input.includes(':') || /^[a-z]:[^:]*$/i.test(input) && path.isAbsolute(input)),
    `${label} must be a local filesystem path.`);
    return path.resolve(base, input);
  };
  const optionalPath = (value: unknown, label: string) => value === undefined ? undefined : resolve(value, label);
  const resolvePaths = (value: string[], label: string) => value.map(item => resolve(item, label));
  // Leave non-path operands and repeated flag order to the importer.
  const args = value.recipe.args.map((item, index) => {
    if (index % 2 === 0 || literalFlags.has(value.recipe.args[index - 1])) return item;
    return resolve(item, 'Recipe input');
  });
  const { options, flags } = contactImportArgs(args, extras, 'Unsupported or repeated refresh recipe argument.');
  const { output, nativeMetaFiles, reviewedLinkInputsFiles, ...buildOptions } = options;
  // A Gmail directory passes every saved copy in it, so earlier copies stay in the build; each is pinned like any original.
  const gmailInputs = typeof options.gmailFile === 'string' ? [options.gmailFile] : options.gmailFile ?? [];
  const gmailFiles = gmailSnapshotFiles(gmailInputs);
  if (gmailFiles.length) buildOptions.gmailFile = gmailFiles;
  const reviewedLinkInputs = readHistoricalInputs ? readReviewedLinkInputs(reviewedLinkInputsFiles) : [];
  const reviewedLinkFiles = reviewedLinkInputs.flatMap(({ manifest: [file], dependencies }) => [file, ...dependencies]);
  // The same files minus one occurrence per parsed historical page, so a page reused in any other role still appears.
  const pagelessLinkFiles = reviewedLinkInputs.flatMap(({ manifest: [file], dependencies, historicalPage }) => {
    const others = [...dependencies];
    if (historicalPage) others.splice(others.indexOf(historicalPage.file), 1);
    return [file, ...others];
  });
  const pathInputs = args.flatMap((file, index) => {
    const flag = args[index - 1];
    if (index % 2 === 0 || literalFlags.has(flag) || flag === '--gmail' || flag === '--reviewed-link-inputs') return [];
    const files = flag === '--portrait-fill' ? [CLOSE_GOOGLE_PHOTOS, CLOSE_GROUPME_PHOTOS]
      .map(name => path.join(file, name)).filter(manifest => fs.existsSync(manifest)) : [file];
    return [{ flag, files }];
  });
  const buildFiles = (omit: string, linkFiles = reviewedLinkFiles) => pathInputs.flatMap(({ flag, files }) => flag === omit ? [] : files)
    .concat(gmailFiles, linkFiles);
  const sheetRequest = optionalPath(value.sources.sheetRequest, 'Sheet request');
  const nativeMetaRequest = optionalPath(value.sources.nativeMetaRequest, 'Protected native request');
  const museDirectory = optionalPath(value.sources.museDirectory, 'Synced Muse export folder');
  requireValue(output === undefined && !nativeMetaFiles?.length,
    'Remove --output and --native-meta from the recipe; the refresh owns both.');
  requireValue([options.input, options.googlePeopleFile, options.sheetFile, sheetRequest].filter(Boolean).length === 1,
    'Choose exactly one saved directory source or one Sheet request.');
  requireValue(!sheetRequest || !options.reviewedSheetFile, 'A Sheet request supplies its own reviewed baseline.');
  const groupMeParts = resolvePaths(value.sources.groupMeParts ?? [], 'GroupMe ZIP parts');
  requireValue(groupMeParts.every(part => /\.zip$/i.test(part)) && (!groupMeParts.length || nativeMetaRequest),
    'GroupMe requires saved ZIP parts and a protected native request.');
  const recipe = {
    ...buildOptions,
    reviewedLinkInputs,
    friendshipTagCatalogueFile: flags.get('--friendship-tag-catalogue'),
    friendshipTagProposalsFile: flags.get('--friendship-tag-proposals'),
    reachOutRecordFile: flags.get('--reach-out-decisions'),
    ownerMissesFile: flags.get('--owner-misses')
  };
  const manualRuns = resolvePaths(value.sources.manualRuns ?? [], 'Manual retrieval handoffs');
  const nativeMetaRuns = resolvePaths(value.sources.nativeMetaRuns ?? [], 'Committed protected requests');
  requireValue(!nativeMetaRequest || !nativeMetaRuns.includes(nativeMetaRequest),
    'A fresh protected request cannot also be a saved committed run.');
  const nativeMetaOutputs = value.sources.nativeMetaOutputs &&
    resolvePaths(value.sources.nativeMetaOutputs, 'Selected committed protected outputs');
  requireValue(!nativeMetaOutputs || nativeMetaRuns.length > 0, 'Selected protected outputs need sources.nativeMetaRuns.');
  const targets = resolvePaths(value.publishTargets, 'Publish targets');
  const runDirectory = resolve(value.runDirectory, 'Run directory');
  const inputs = (linkFiles: string[]) => [...new Set([path.resolve(file), ...buildFiles('--review-edits', linkFiles), ...manualRuns,
    ...groupMeParts, ...nativeMetaRuns, ...(sheetRequest ? [sheetRequest] : []), ...(nativeMetaRequest ? [nativeMetaRequest] : [])])];
  return { digest, runDirectory, sheetRequest, manualRuns, groupMeParts, nativeMetaRequest, nativeMetaRuns, nativeMetaOutputs,
    museDirectory,
    recipe, targets, previousCoverageFile: flags.get('--previous-coverage'),
    // The pair supplies the Sheet but pins the mutable edit store. Ordinary refreshes read the store fresh.
    savedBuildFiles: buildFiles('--sheet'),
    inputs: inputs(reviewedLinkFiles),
    // Standing approval bounds pinned historical pages separately from saved exports.
    nonPageInputs: inputs(pagelessLinkFiles) };
}

function readConfigInput(file: string) {
  const raw = readPrivateFile(file, MAX_CONFIG_BYTES, 'Choose a bounded local refresh configuration outside Git.');
  return { value: decodeJSON(raw, 'Refresh config') as unknown, digest: hash(raw) };
}

export function loadPrivateRefreshConfig(file: string, { readHistoricalInputs = true } = {}) {
  const { value, digest } = readConfigInput(file);
  validate(value, schema, 'Refresh config');
  return resolveConfig(value as RawConfig, file, digest, readHistoricalInputs);
}

// An explicit saved floor from the recipe stays alongside each ledger already published to a target.
export function refreshCoverageBaselines(config: Pick<ReturnType<typeof loadPrivateRefreshConfig>, 'targets' | 'previousCoverageFile'>) {
  return [...new Set([...(config.previousCoverageFile ? [config.previousCoverageFile] : []),
    ...config.targets.map(target => path.join(target, COVERAGE_LEDGER)).filter(file => fileHash(file, true) !== null)])];
}

export function refreshGmailBaselines(config: ReturnType<typeof loadPrivateRefreshConfig>) {
  const explicit = config.recipe.gmailPreviousFile;
  return [...new Set([...(explicit ? [explicit] : []),
    ...config.targets.map(target => path.join(target, GMAIL_COVERAGE_FILE)).filter(file => fileHash(file, true) !== null)])];
}

export function convertRefreshRecipe(legacyFile: string, templateFile: string, destination: string) {
  const { value: legacy } = readConfigInput(legacyFile);
  if (!Array.isArray(legacy)) object(legacy, ['args'], 'Legacy recipe');
  const args: unknown = Array.isArray(legacy) ? legacy : legacy.args;
  validate(args, schema.properties.recipe.properties.args, 'Legacy recipe');
  requireValue(Array.isArray(args) && args.every((item): item is string => typeof item === 'string'),
    'Expected legacy contacts:csv arguments.');
  const { options } = contactImportArgs(args, extras, 'Unsupported or repeated legacy recipe argument.');
  const { value: template } = readConfigInput(templateFile);
  validate(template, schema, 'Refresh template');
  const config = template as RawConfig;
  requireValue(config.recipe.args.length === 0, 'The template recipe.args must be empty.');
  requireValue(!options.nativeMetaFiles?.length || !!config.sources.nativeMetaRequest || !!config.sources.nativeMetaRuns?.length,
    'Set sources.nativeMetaRuns to the committed requests behind old --native-meta paths, or sources.nativeMetaRequest to collect afresh.');

  const formerRoot = path.dirname(path.resolve(legacyFile)), newArgs: string[] = [];
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    if (flag === '--output' || flag === '--native-meta') continue;
    if (config.sources.sheetRequest && ['--input', '--google-people', '--sheet', '--reviewed-sheet'].includes(flag)) continue;
    newArgs.push(flag, literalFlags.has(flag) ? value : path.resolve(formerRoot, value));
  }
  const templateConfig = resolveConfig({ ...config, recipe: { args: newArgs } }, templateFile, '');
  const { sheetRequest, manualRuns, groupMeParts, nativeMetaRequest, nativeMetaRuns, museDirectory, runDirectory, targets } =
    templateConfig;
  requireValue(!config.sources.nativeMetaOutputs, 'Conversion derives sources.nativeMetaOutputs; leave it out of the template.');
  // Each old --native-meta path is replaced by the one receipted output with exactly its bytes, in recipe order. Other
  // outputs of the same runs stay unselected rather than being adopted.
  let nativeMetaOutputs: string[] | undefined;
  if (nativeMetaRuns.length) {
    const outputs = savedNativeRuns(nativeMetaRuns).files.map(file => ({ file, sha256: fileHash(file) }));
    nativeMetaOutputs = (options.nativeMetaFiles ?? []).map(file => {
      const sha256 = fileHash(path.resolve(formerRoot, file)), matches = outputs.filter(output => output.sha256 === sha256);
      requireValue(matches.length === 1, 'An old --native-meta file is not exactly one committed output of sources.nativeMetaRuns.',
        'refresh_native_receipt_mismatch');
      return matches[0].file;
    });
    savedNativeRuns(nativeMetaRuns, nativeMetaOutputs);
  }
  const result: RawConfig = { schemaVersion: 1, kind: 'heartbeat-private-refresh', runDirectory, publishTargets: targets,
    sources: { sheetRequest, nativeMetaRequest, ...(nativeMetaRuns.length && { nativeMetaRuns, nativeMetaOutputs }), manualRuns,
      groupMeParts, museDirectory }, recipe: { args: newArgs } };
  resolveConfig(result, destination, '');
  manualOutputLocation(path.dirname(path.resolve(destination)), 'private');
  publish(path.resolve(destination), result);
}
