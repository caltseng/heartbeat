import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decodeJSON, manualOutputLocation, publish, requireValue, within, writeExclusive } from '../core/lib.ts';
import { groupMeEntry, groupMeFolders, slimGroupMeFile } from '../sources/groupme-export.ts';

const MAX_FILE = 256 * 1024 * 1024;
const LEAVES = ['conversation.json', 'message.json', 'profile.json'];
const EXTRACTION = '.groupme-extract-';

// Extracted message files hold bodies: retry transient Windows locks and name the leftover if deletion still fails.
function removeExtraction(folder: string) {
  try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  catch { requireValue(false, 'Delete the leftover .groupme-extract-* folder; it holds export message files.',
    'groupme_extract_cleanup_failed'); }
}

function digest(file: string): string {
  const sha = createHash('sha256'), buffer = Buffer.alloc(1 << 20), fd = fs.openSync(file, 'r');
  try {
    for (let read; (read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0;) sha.update(buffer.subarray(0, read));
  } finally { fs.closeSync(fd); }
  return sha.digest('hex');
}

// Lists each part, refuses a selected file present in two parts, and extracts only selected names with the
// Windows/bsdtar `tar`, so media, likes, galleries and device files are never written.
function extractParts(parts: readonly string[], folder: string) {
  const seen = new Set<string>();
  for (const part of parts) {
    const names = execFileSync('tar', ['-tf', part], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      .split(/\r?\n/).filter(name => groupMeEntry(name) !== undefined);
    for (const name of names) {
      requireValue(!seen.has(name), 'A selected export file appears in more than one part.', 'groupme_part_overlap');
      seen.add(name);
    }
    for (let i = 0; i < names.length; i += 200) execFileSync('tar', ['-xf', part, '-C', folder, ...names.slice(i, i + 200)]);
  }
}

function slimFolder(source: string, target: string) {
  const files = fs.readdirSync(source).flatMap(folder => LEAVES.map(leaf => `${folder}/${leaf}`))
    .filter(name => groupMeEntry(name) && fs.existsSync(path.join(source, ...name.split('/')))).sort();
  requireValue(files.length > 0, 'No GroupMe export files were found.', 'groupme_unsupported_layout');
  const slimmed: [string, unknown][] = [];
  for (const name of files) {
    const file = path.join(source, ...name.split('/'));
    const stat = fs.lstatSync(file);
    requireValue(stat.isFile() && stat.size <= MAX_FILE, 'An export file is unsafe or too large.', 'groupme_unsupported_shape');
    const slim = slimGroupMeFile(name, decodeJSON(fs.readFileSync(file), 'GroupMe export file'));
    fs.mkdirSync(path.join(target, path.dirname(name)), { recursive: true });
    writeExclusive(path.join(target, ...name.split('/')), JSON.stringify(slim));
    slimmed.push([name, slim]);
  }
  const check = groupMeFolders(null, Number.MAX_SAFE_INTEGER);
  let importCheck = 'ok';
  try { for (const [name, slim] of slimmed) check.add(name, slim); }
  catch (error) { importCheck = (error as { code?: string }).code ?? 'groupme_check_failed'; }
  const shards = importCheck === 'ok' ? check.shards() : [];
  return { files: files.length, importCheck,
    groups: shards.filter(row => row.shard.marker === 'group').length,
    directs: shards.filter(row => row.shard.marker === 'direct').length,
    messages: shards.reduce((sum, row) => sum + row.shard.messages.length, 0),
    countedMessages: shards.reduce((sum, row) => sum + row.shard.messages.filter(item => item.kind === 'message').length, 0),
    mutedExcluded: importCheck === 'ok' ? check.excluded() : null, ownerKnown: check.selfKnown() };
}

// Writes metadata-only copies of a GroupMe export into a fresh private folder from either its downloaded ZIP parts
// or an already extracted folder, then checks the copies with the importer's projection. Inputs are never modified;
// the temporary extraction (which contains message bodies) is always deleted. Only counts and digests are reported.
export function slimGroupMeExport(inputs: readonly string[], output: string) {
  const target = manualOutputLocation(path.resolve(output), 'private');
  requireValue(inputs.length > 0 && fs.readdirSync(target).length === 0, 'Choose a fresh, empty output folder.', 'unsafe_output');
  const sources = inputs.map(input => path.resolve(input));
  for (const source of sources) {
    manualOutputLocation(fs.statSync(source).isDirectory() ? source : path.dirname(source), 'private');
    requireValue(!within(source, target) && !within(target, source), 'The output must be outside every input.', 'unsafe_output');
  }
  let result: ReturnType<typeof slimFolder>, parts: { sha256: string; bytes: number }[] = [];
  if (sources.length === 1 && fs.statSync(sources[0]).isDirectory()) result = slimFolder(sources[0], target);
  else {
    requireValue(sources.every(source => /\.zip$/i.test(source) && fs.lstatSync(source).isFile()),
      'Pass one extracted folder or the downloaded ZIP parts.', 'groupme_unsupported_layout');
    parts = sources.map(source => ({ sha256: digest(source), bytes: fs.statSync(source).size }));
    // An interrupted earlier run can leave an extraction behind; clear it before writing another.
    for (const name of fs.readdirSync(path.dirname(target))) {
      if (name.startsWith(EXTRACTION)) removeExtraction(path.join(path.dirname(target), name));
    }
    const temporary = fs.mkdtempSync(path.join(path.dirname(target), EXTRACTION));
    try {
      extractParts(sources, temporary);
      result = slimFolder(temporary, target);
    } finally { removeExtraction(temporary); }
  }
  const report = { schemaVersion: 1, profile: 'groupme-export-v1', parts, ...result };
  publish(path.join(target, 'groupme-slim-report.json'), report);
  return { report, exitCode: result.importCheck === 'ok' ? 0 : 2 };
}
