import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CollectionError, decodeJSON, errorCode, hash, isDigest, manualOutputLocation, openLock, publish, readPrivateFile, releaseLock,
  requireValue } from '../core/lib.ts';
import { GRAPHITI_SCRIPT_ID, RENDERER_MISMATCH } from '../core/renderer-pin.ts';
import { LINK_PEOPLE_FILE } from './link-people-panel.ts';
import { GMAIL_COVERAGE_FILE } from '../sources/gmail-snapshots.ts';
import { COVERAGE_LEDGER } from './coverage-ledger.ts';

const OPTIONAL_PAGES = ['triage.html'];
// Data published beside the pages; absent from a build, it is removed from the target.
const OPTIONAL_DATA = [GMAIL_COVERAGE_FILE, COVERAGE_LEDGER];
const REQUIRED_PAGES = ['reach-out.html', 'connections.html', 'people.html', 'activity.html', 'sources.html', LINK_PEOPLE_FILE, 'dashboard.html'];
export const REFRESH_PAGES = [...REQUIRED_PAGES.slice(0, -1), ...OPTIONAL_PAGES, 'dashboard.html'];
// Older recovery journals could record absent Reach out and Review links pages.
const mayBeAbsentInRecovery = (name: string) =>
  name === 'reach-out.html' || name === LINK_PEOPLE_FILE || OPTIONAL_PAGES.includes(name) || OPTIONAL_DATA.includes(name);
// Saved photos and their 96 px and 192 px avatar thumbnails.
const PHOTO = /^photos\/(?:profile|google|native)-photo-[a-f0-9]{64}(?:\.(?:96|192))?\.(?:jpg|png|webp)$/;
const isAsset = (name: string) => REFRESH_PAGES.includes(name) || OPTIONAL_DATA.includes(name) || PHOTO.test(name);
const STATE_BYTES = 16 * 1024 * 1024;
const GENERATION = 'private-refresh-generation.json';
const RENDERER_ID = new RegExp(`(?:^|\\s)id\\s*=\\s*["']?${GRAPHITI_SCRIPT_ID}\\b`, 'i');
type FileHashes = Record<string, string>;
type PublicationFiles = Record<string, string | null>;
type Recovery = { schemaVersion: 1; generation: string; previousGeneration: string | null;
  files: { name: string; before: string | null; after: string | null }[] };
type Targets = {
  root: string; targets: string[]; generation: string;
  touched: (index: number) => boolean;
  onTarget: (index: number) => void;
  beforeWrite?: () => void;
};

export function fileHash(file: string): string;
export function fileHash(file: string, missing: true): string | null;
export function fileHash(file: string, missing = false): string | null {
  let entry: fs.Stats;
  try { entry = fs.lstatSync(file); }
  catch (error) {
    if (missing && errorCode(error) === 'ENOENT') return null;
    throw error;
  }
  requireValue(entry.isFile() && entry.nlink === 1 && fs.realpathSync(file) === file,
    'A refresh file is redirected, shared, or not a regular file.', 'unsafe_refresh_file');
  const digest = createHash('sha256'), buffer = Buffer.allocUnsafe(64 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    const opened = fs.fstatSync(fd);
    requireValue(opened.ino === entry.ino && opened.dev === entry.dev && opened.nlink === 1,
      'A refresh file changed while opening it.', 'refresh_input_changed');
    for (let n; (n = fs.readSync(fd, buffer, 0, buffer.length, null));) digest.update(buffer.subarray(0, n));
    const after = fs.lstatSync(file);
    requireValue(after.ino === entry.ino && after.dev === entry.dev && after.size === entry.size &&
      after.mtimeMs === entry.mtimeMs && after.ctimeMs === entry.ctimeMs, 'A refresh file changed during verification.', 'refresh_input_changed');
  } finally { fs.closeSync(fd); }
  return digest.digest('hex');
}

export function treeHashes(root: string, ignored?: string): FileHashes {
  const files: [string, string][] = [];
  function visit(folder: string, prefix: string, depth: number) {
    requireValue(depth <= 12 && fs.realpathSync(folder) === folder, 'Invalid refresh output tree.', 'unsafe_refresh_file');
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (depth === 0 && entry.name === ignored) continue;
      const file = path.join(folder, entry.name), name = `${prefix}${entry.name}`;
      requireValue(entry.name.toLowerCase() !== '.git', 'A refresh output contains a repository.', 'unsafe_refresh_file');
      if (entry.isDirectory() && !entry.isSymbolicLink()) visit(file, `${name}/`, depth + 1);
      else files.push([name, fileHash(file)]);
      requireValue(files.length <= 25000, 'Refresh output file limit exceeded.', 'refresh_output_limit');
    }
  }
  visit(root, '', 0);
  return Object.fromEntries(files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

export function publishableFiles(build: FileHashes): PublicationFiles {
  requireValue(REQUIRED_PAGES.every(name => Object.hasOwn(build, name)), 'The verified build is missing a workspace page.', 'refresh_build_incomplete');
  const names = [...Object.keys(build).filter(name => PHOTO.test(name)), ...OPTIONAL_DATA, ...REFRESH_PAGES];
  return Object.fromEntries(names.map(name => [name, build[name] ?? null]));
}

export function verifyRefreshRenderer(build: string, files: PublicationFiles,
  renderer: { digest: string; expectedVersion: string; style: string }) {
  for (const name of REFRESH_PAGES) {
    if (files[name] === null) continue;
    const bytes = fs.readFileSync(path.join(build, name)), html = bytes.toString('utf8');
    const bundles = [...html.matchAll(/<script\b([^>]*)>([^]*?)<\/script\s*>/gi)].filter(([, attrs, script]) =>
      RENDERER_ID.test(attrs) || /^\s*(?:"use strict";)?\s*var\s+GraphitiNetwork\s*=/.test(script));
    const connections = name === 'connections.html';
    const chart = connections && html.includes('<div id="connections-map">');
    requireValue(bundles.length === Number(chart) && (!chart ||
      bundles[0][1] === ` id="${GRAPHITI_SCRIPT_ID}"` && hash(bundles[0][2]) === renderer.digest),
    `The Graphiti script in ${name} does not match the pinned renderer (${renderer.expectedVersion}). Rebuild the dashboard.`, RENDERER_MISMATCH);
    requireValue(!connections || html.match(/<style>([^]*?)<\/style>/)?.[1].includes(`\n${renderer.style}\n`),
      `The Graphiti styles in ${name} do not match the pinned renderer (${renderer.expectedVersion}). Rebuild the dashboard.`, RENDERER_MISMATCH);
    requireValue(hash(bytes) === files[name], 'Build changed during verification; no target was updated.', 'refresh_input_changed');
  }
}

function copy(source: string, destination: string, digest: string, expected: string | null,
  temporary = path.join(path.dirname(destination), `.heartbeat-refresh-${randomUUID()}.tmp`)) {
  fs.copyFileSync(source, temporary, fs.constants.COPYFILE_EXCL);
  try {
    const fd = fs.openSync(temporary, 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    requireValue(fileHash(temporary) === digest, 'A refresh artifact changed during copy.', 'refresh_input_changed');
    requireValue(fileHash(destination, true) === expected, 'A publish target changed; inspect its recovery.', 'refresh_publish_conflict');
    fs.renameSync(temporary, destination);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function recoveryFor(target: string, directory: string, generation: string, assets: PublicationFiles | undefined,
  touched: boolean): Recovery | undefined {
  if (!fs.existsSync(directory)) {
    requireValue(!touched, 'A recorded target is missing its recovery journal.', 'refresh_recovery_missing');
    if (!assets) return undefined;
    const staging = fs.mkdtempSync(`${directory}-staging-`);
    const marker = path.join(target, GENERATION), previousGeneration = fileHash(marker, true);
    if (previousGeneration !== null) copy(marker, path.join(staging, 'previous.backup'), previousGeneration, null);
    publish(path.join(staging, GENERATION), generation);
    const files = Object.entries(assets).map(([name, after], index) => {
      const file = path.join(target, name), before = fileHash(file, true);
      if (before !== null && before !== after) {
        requireValue(!PHOTO.test(name), 'A content-addressed photo already differs at the target.', 'refresh_publish_conflict');
        copy(file, path.join(staging, `${index}.backup`), before, null);
      }
      return { name, before, after };
    });
    publish(path.join(staging, 'private-refresh-recovery.json'), { schemaVersion: 1, generation, previousGeneration, files });
    fs.renameSync(staging, directory);
  }
  manualOutputLocation(directory, 'private');
  const state = decodeJSON(readPrivateFile(path.join(directory, 'private-refresh-recovery.json'), STATE_BYTES,
    'Expected a bounded recovery journal.'), 'Publish recovery') as Partial<Recovery>;
  requireValue(state?.schemaVersion === 1 && state.generation === generation &&
    (state.previousGeneration === null || isDigest(state.previousGeneration)) &&
    Array.isArray(state.files) && state.files.length <= 25000 &&
    state.files.at(-1)?.name === 'dashboard.html' && new Set(state.files.map(row => row?.name)).size === state.files.length &&
    state.files.every(row => row && typeof row.name === 'string' && isAsset(row.name) &&
      (row.before === null || isDigest(row.before)) && (isDigest(row.after) || row.after === null && mayBeAbsentInRecovery(row.name))),
  'Invalid publication recovery journal.', 'refresh_recovery_invalid');
  if (assets) requireValue(JSON.stringify(state.files.map(({ name, after }) => [name, after])) === JSON.stringify(Object.entries(assets)),
    'Recovery does not match the verified build.', 'refresh_recovery_invalid');
  return { schemaVersion: 1, generation, previousGeneration: state.previousGeneration, files: state.files };
}

export function publishRefreshTargets({ root, targets, generation, touched, onTarget, beforeWrite }: Targets,
  change: { build: string; assets: PublicationFiles } | null) {
  const rollback = change === null;
  const current = hash(`${JSON.stringify(generation)}\n`);
  const locks: { file: string; fd: number }[] = [];
  try {
    for (const target of targets) {
      manualOutputLocation(target, 'private');
      const lock = path.join(target, '.heartbeat-refresh.lock');
      locks.push({ file: lock, fd: openLock(lock, () => new CollectionError('refresh_target_locked', 'Refresh target is locked.'), {}) });
    }
    beforeWrite?.();
    const plans = targets.map((target, index) => {
      const photos = path.join(target, 'photos');
      if (fs.existsSync(photos)) manualOutputLocation(photos, 'private');
      const directory = path.join(root, `recovery-${index + 1}`);
      const marker = path.join(target, GENERATION);
      requireValue(fs.existsSync(directory) || fileHash(marker, true) !== current,
        'A started target is missing its recovery journal.', 'refresh_recovery_missing');
      const recovery = recoveryFor(target, directory, generation, change?.assets, touched(index));
      const scratch = (file: string, slot: number) =>
        path.join(path.dirname(file), `.heartbeat-refresh-${generation}-${slot}.tmp`);
      return { target, directory, photos, marker, recovery, touched: touched(index), scratch };
    });
    // Check every recovery and target before switching any page in this invocation.
    for (const { target, directory, marker, recovery, touched } of plans) {
      if (!recovery) continue;
      const generationAtTarget = fileHash(marker, true), previous = recovery.previousGeneration;
      requireValue(generationAtTarget === current || generationAtTarget === previous && (rollback || !touched),
        'A different generation owns the publish target.', 'refresh_publish_conflict');
      requireValue(fileHash(path.join(directory, GENERATION), true) === current &&
        (previous === null || fileHash(path.join(directory, 'previous.backup'), true) === previous),
        'The generation recovery is missing or changed.', 'refresh_recovery_invalid');
      recovery.files.forEach(({ name, before, after }, index) => {
        const actual = fileHash(path.join(target, name), true);
        requireValue(actual === before || generationAtTarget === current && actual === after,
          'A publish target was edited since its recovery was recorded.', 'refresh_publish_conflict');
        if (before !== null && before !== after) requireValue(fileHash(path.join(directory, `${index}.backup`), true) === before,
          'A recovery backup is missing or changed.', 'refresh_recovery_invalid');
      });
    }
    for (const [index, { target, directory, photos, marker, recovery, scratch }] of plans.entries()) {
      if (!recovery) continue;
      const pending = [scratch(marker, 0), ...recovery.files.map(({ name }, index) => scratch(path.join(target, name), index + 1))];
      for (const temporary of pending) {
        if (fileHash(temporary, true) !== null) fs.unlinkSync(temporary);
      }
      const previous = recovery.previousGeneration, generationAtTarget = fileHash(marker, true);
      if (rollback && generationAtTarget === previous) { onTarget(index); continue; }
      beforeWrite?.();
      if (!rollback && generationAtTarget === previous) copy(path.join(directory, GENERATION), marker, current, previous, scratch(marker, 0));
      requireValue(fileHash(marker, true) === current, 'A publish target changed generations.', 'refresh_publish_conflict');
      if (!rollback && recovery.files.some(({ name }) => PHOTO.test(name)) && !fs.existsSync(photos)) fs.mkdirSync(photos);
      recovery.files.forEach(({ name, before, after }, fileIndex) => {
        if (name === 'dashboard.html') beforeWrite?.();
        const destination = path.join(target, name);
        const expected = rollback ? before : after;
        const prior = rollback ? after : before;
        const actual = fileHash(destination, true);
        if (actual === expected) return;
        requireValue(actual === prior, 'A publish target changed during refresh.', 'refresh_publish_conflict');
        if (expected === null) fs.unlinkSync(destination);
        else copy(change === null ? path.join(directory, `${fileIndex}.backup`) : path.join(change.build, name),
          destination, expected, prior, scratch(destination, fileIndex + 1));
        requireValue(fileHash(destination, true) === expected, 'Published bytes failed verification.', 'refresh_publish_failed');
      });
      if (rollback) {
        if (previous === null) fs.unlinkSync(marker);
        else copy(path.join(directory, 'previous.backup'), marker, previous, current, scratch(marker, 0));
        requireValue(fileHash(marker, true) === previous, 'The prior generation could not be restored.', 'refresh_publish_failed');
      }
      onTarget(index);
    }
  } finally {
    for (const { file, fd } of locks.reverse()) releaseLock(file, fd);
  }
}
