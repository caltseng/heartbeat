import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CollectionError, decodeJSON, manualOutputLocation, publish, requireValue, within, writeExclusive } from '../core/lib.ts';
import { groupMeEntry, groupMeFolders, SLIM_NAME_COUNT, slimGroupMeFile } from '../sources/groupme-export.ts';
import { exactName, NativeShape } from '../sources/native-meta-profiles.ts';
import { PROTECTED_META_ZIP_LIMITS } from '../sources/native-meta-zip.ts';
import { readZipEntry, zipEntries } from '../sources/zip-reader.ts';

const MAX_FILE = 256 * 1024 * 1024;
const LEAVES = ['conversation.json', 'message.json', 'profile.json'];
const EXTRACTION = '.groupme-extract-';
const ARCHIVE = 'groupme-metadata.zip';
const CRC = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

// Minimal deterministic ZIP (stored, UTF-8 names, fixed 1980-01-01 time) so the same metadata always has the same digest.
function storedZip(entries: readonly [string, Buffer][]): Buffer {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [entry, data] of entries) {
    const name = Buffer.from(entry);
    let crc = 0xffffffff;
    for (const byte of data) crc = (crc >>> 8) ^ CRC[(crc ^ byte) & 0xff];
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(0x21, 12);
    header.writeUInt32LE((crc ^ 0xffffffff) >>> 0, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const row = Buffer.alloc(46);
    row.writeUInt32LE(0x02014b50);
    row.writeUInt16LE(0x314, 4);
    header.copy(row, 6, 4, 30);
    row.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    row.writeUInt32LE(offset, 42);
    local.push(header, name, data);
    central.push(row, name);
    offset += header.length + name.length + data.length;
  }
  const size = central.reduce((sum, item) => sum + item.length, 0);
  requireValue(entries.length <= 0xffff && offset + size < 0xffffffff, 'The GroupMe metadata is too large for one archive.',
    'groupme_archive_limit');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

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

type SlimCount = { raw: number; slim: number; total: number };
const SLIM_FIELDS = ['personName', 'groupName', 'chatDate', 'chatParticipants', 'personPhoto'] as const;
const SLIM_CRITICAL = new Set(['personName', 'groupName', 'chatDate', 'chatParticipants']);
const present = (value: unknown) => typeof value === 'string' && value.trim() !== '';
// A name counts only if it survives the importer's own normalization, so discarded junk is never a drop.
const hasName = (value: unknown) => exactName(value) !== null;
const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

// Critical-field counts for one export file, read leniently from its raw JSON and again from its metadata-only copy:
// member or direct names (name or nickname), group names, dated messages, conversations with participants, and photos.
function fileFieldCounts(name: string, value: unknown) {
  const counts = Object.fromEntries(SLIM_FIELDS.map(field => [field, { present: 0, total: 0 }])) as
    Record<typeof SLIM_FIELDS[number], { present: number; total: number }>;
  const count = (field: typeof SLIM_FIELDS[number], has: boolean) => { counts[field].total++; if (has) counts[field].present++; };
  const entry = groupMeEntry(name);
  const photo = (row: Record<string, unknown>) => present(row.image_url) || present(row.avatar_url);
  if (entry?.file === 'conversation') {
    const row = asRecord(value);
    if (row.other_user != null) {
      const other = asRecord(row.other_user);
      count('personName', hasName(other.name));
      count('personPhoto', photo(other));
      count('chatParticipants', true);
    } else if (Array.isArray(row.members)) {
      count('groupName', hasName(row.name));
      count('chatParticipants', row.members.length > 0);
      for (const member of row.members.map(asRecord)) {
        count('personName', hasName(member.name) || hasName(member.nickname));
        count('personPhoto', photo(member));
      }
    }
  } else if (entry?.file === 'message' && Array.isArray(value)) {
    count('chatDate', value.some(item => asRecord(item).created_at != null));
  }
  return counts;
}

// Raw export versus metadata-only copy, per critical field; a field carried by the export but dropped by slimming beyond
// half a percent fails the import check. Photos are reported only.
function slimFieldCoverage(files: Iterable<readonly [string, unknown, unknown]> = []) {
  const fields = Object.fromEntries(SLIM_FIELDS.map(field => [field, { raw: 0, slim: 0, total: 0, lost: 0 }])) as
    Record<typeof SLIM_FIELDS[number], SlimCount & { lost: number }>;
  const add = (name: string, raw: unknown, slim: unknown) => {
    const before = fileFieldCounts(name, raw), after = fileFieldCounts(name, slim);
    for (const field of SLIM_FIELDS) {
      fields[field].raw += before[field].present;
      fields[field].slim += after[field].present;
      fields[field].total += before[field].total;
      fields[field].lost += Math.max(0, before[field].present - after[field].present);
    }
  };
  for (const [name, raw, slim] of files) add(name, raw, slim);
  const result = () => {
    const dropped = SLIM_FIELDS.filter(field => SLIM_CRITICAL.has(field) && fields[field].lost > Math.floor(fields[field].raw * 0.005));
    return { status: dropped.length ? 'failed' as const : 'passed' as const, dropped, fields };
  };
  return { add, result };
}

function selectedFiles(source: string) {
  return fs.readdirSync(source).flatMap(folder => LEAVES.map(leaf => `${folder}/${leaf}`))
    .filter(name => groupMeEntry(name) && fs.existsSync(path.join(source, ...name.split('/')))).sort();
}

function slimFolder(source: string, target: string, slimFile: typeof slimGroupMeFile = slimGroupMeFile) {
  const files = selectedFiles(source);
  requireValue(files.length > 0, 'No GroupMe export files were found.', 'groupme_unsupported_layout');
  const slimmed: [string, unknown][] = [];
  const coverage = slimFieldCoverage();
  let droppedAvatarUrls = 0;
  const names = new NativeShape();
  for (const name of files) {
    const file = path.join(source, ...name.split('/'));
    const stat = fs.lstatSync(file);
    requireValue(stat.isFile() && stat.size <= MAX_FILE, 'An export file is unsafe or too large.', 'groupme_unsupported_shape');
    const raw = decodeJSON(fs.readFileSync(file), 'GroupMe export file');
    const slim = slimFile(name, raw, count => { droppedAvatarUrls += count; }, names);
    coverage.add(name, raw, slim);
    slimmed.push([name, slim]);
  }
  for (const entry of slimmed) {
    const [name, slim] = entry;
    if (names.normalizedNames && groupMeEntry(name)?.file === 'profile') {
      // The protected run can recover the count from the pinned bytes without retaining rejected names.
      entry[1] = { ...(slim as { id: string }), [SLIM_NAME_COUNT]: names.normalizedNames };
    }
    fs.mkdirSync(path.join(target, path.dirname(name)), { recursive: true });
    writeExclusive(path.join(target, ...name.split('/')), JSON.stringify(entry[1]));
  }
  const check = groupMeFolders(null, Number.MAX_SAFE_INTEGER);
  const fieldCoverage = coverage.result();
  let importCheck = fieldCoverage.status === 'passed' ? 'ok' : 'critical_field_dropped';
  if (importCheck === 'ok') {
    try { for (const [name, slim] of slimmed) check.add(name, slim); }
    catch (error) { importCheck = (error as { code?: string }).code ?? 'groupme_check_failed'; }
  }
  const shards = importCheck === 'ok' ? check.shards() : [];
  // The protected run reads one pinned ZIP: the same metadata-only copies, stored uncompressed in a fixed order.
  let archive: { file: string; sha256: string; bytes: number } | null = null;
  if (importCheck === 'ok') {
    const bytes = storedZip(slimmed.map(([name, slim]) => [name, Buffer.from(JSON.stringify(slim))]));
    fs.writeFileSync(path.join(target, ARCHIVE), bytes, { flag: 'wx', mode: 0o600 });
    archive = { file: ARCHIVE, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  }
  return { files: files.length, importCheck,
    groups: shards.filter(row => row.shard.marker === 'group').length,
    directs: shards.filter(row => row.shard.marker === 'direct').length,
    messages: shards.reduce((sum, row) => sum + row.shard.messages.length, 0),
    countedMessages: shards.reduce((sum, row) => sum + row.shard.messages.filter(item => item.kind === 'message').length, 0),
    mutedExcluded: importCheck === 'ok' ? check.excluded() : null, droppedAvatarUrls, normalizedNames: names.normalizedNames,
    ownerKnown: check.selfKnown(), fieldCoverage, archive };
}

function groupMeSources(inputs: readonly string[]) {
  requireValue(inputs.length > 0, 'Pass one extracted folder or the downloaded ZIP parts.', 'groupme_unsupported_layout');
  return inputs.map(input => {
    const source = path.resolve(input);
    manualOutputLocation(fs.statSync(source).isDirectory() ? source : path.dirname(source), 'private');
    return source;
  });
}

function assertZipParts(sources: readonly string[]) {
  requireValue(sources.every(source => /\.zip$/i.test(source) && fs.lstatSync(source).isFile()),
    'Pass one extracted folder or the downloaded ZIP parts.', 'groupme_unsupported_layout');
}

function skippedCategory(name: string) {
  if (/^[^/]+\/gallery\/manifest\.json$/.test(name)) return 'galleryManifest';
  if (/^[^/]+\/gallery(?:\/|$)/.test(name)) return 'galleryMedia';
  if (/^[^/]+\/likes(?:\/|$)/.test(name)) return 'likes';
  if (/^[^/]+\/poll\.json$/.test(name)) return 'poll';
  if (/^[^/]+\/calendar\.json$/.test(name)) return 'calendar';
  if (name.startsWith('profile/')) return 'profile';
  if (name.startsWith('device/')) return 'device';
  return 'other';
}

function countSkippedFiles(root: string, skip: (name: string) => void) {
  const pending = [''];
  while (pending.length) {
    const prefix = pending.pop()!;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(path.join(root, prefix), { withFileTypes: true }); }
    catch (error) {
      if (!prefix || !(error instanceof Error) || !('code' in error) ||
          !['EACCES', 'EPERM', 'ENOENT', 'ENOTDIR'].includes(String(error.code))) throw error;
      skip(prefix);
      continue;
    }
    for (const entry of entries) {
      const name = prefix + entry.name;
      if (groupMeEntry(name)) continue;
      if (entry.isDirectory()) pending.push(`${name}/`);
      else skip(name);
    }
  }
}

export async function checkGroupMeExport(inputs: readonly string[]) {
  const sources = groupMeSources(inputs), shape = new NativeShape(true), seen = new Set<string>();
  const folders = groupMeFolders(null, PROTECTED_META_ZIP_LIMITS.records, false, shape);
  const skippedEntries: Partial<Record<ReturnType<typeof skippedCategory>, number>> = {};
  const skip = (name: string) => {
    const category = skippedCategory(name);
    skippedEntries[category] = (skippedEntries[category] ?? 0) + 1;
  };
  let recordLimitReached = false;
  const accept = (name: string, bytes: Buffer) => {
    let value: unknown;
    try { value = decodeJSON(bytes, 'GroupMe export file'); }
    catch (error) {
      if (!(error instanceof CollectionError)) throw error;
      shape.check(false, groupMeEntry(name)!.file, error.code);
      return;
    }
    try { folders.add(name, value); }
    catch (error) {
      if (!(error instanceof CollectionError) || error.code !== 'native_meta_record_limit') throw error;
      shape.check(false, 'archive', error.code);
      recordLimitReached = true;
    }
  };
  if (sources.length === 1 && fs.statSync(sources[0]).isDirectory()) {
    countSkippedFiles(sources[0], skip);
    for (const name of selectedFiles(sources[0])) {
      if (recordLimitReached) break;
      seen.add(name);
      const file = path.join(sources[0], ...name.split('/')), stat = fs.lstatSync(file);
      if (stat.isFile() && stat.size <= MAX_FILE && fs.realpathSync(file) === file) accept(name, fs.readFileSync(file));
      else shape.check(false, groupMeEntry(name)!.file, 'groupme_unsupported_shape');
    }
  } else {
    assertZipParts(sources);
    let expanded = 0;
    for (const source of sources) {
      const fd = fs.openSync(source, 'r');
      try {
        const entries = [...zipEntries(fd, fs.fstatSync(fd).size, PROTECTED_META_ZIP_LIMITS.entries, 12, name => {
          if (groupMeEntry(name)) return true;
          skip(name);
          return false;
        })];
        for (const entry of entries) {
          if (recordLimitReached) break;
          const selected = groupMeEntry(entry.name)!;
          if (seen.has(entry.name)) {
            shape.check(false, selected.file, 'groupme_part_overlap');
            continue;
          }
          seen.add(entry.name);
          expanded += entry.expanded;
          if (expanded > PROTECTED_META_ZIP_LIMITS.expanded) {
            shape.check(false, 'archive', 'native_meta_expansion_limit');
            recordLimitReached = true;
            break;
          }
          if (entry.expanded > MAX_FILE) shape.check(false, selected.file, 'groupme_unsupported_shape');
          else {
            try { accept(entry.name, await readZipEntry(fd, entry)); }
            catch (error) {
              if (!(error instanceof CollectionError)) throw error;
              shape.check(false, selected.file, error.code);
            }
          }
        }
      } catch (error) {
        if (!(error instanceof CollectionError)) throw error;
        shape.check(false, 'archive', error.code);
      } finally { fs.closeSync(fd); }
    }
  }
  shape.check(seen.size > 0, 'archive', 'groupme_unsupported_layout');
  return { report: { ...shape.report('groupme'), skippedEntries }, exitCode: shape.blocking ? 2 : 0 };
}

// Writes metadata-only copies of a GroupMe export into a fresh private folder from either its downloaded ZIP parts
// or an already extracted folder, then checks the copies with the importer's projection. Inputs are never modified;
// the temporary extraction (which contains message bodies) is always deleted. Only counts and digests are reported.
// `slimFile` is replaceable only so tests can prove a lossy copy trips the critical-field check.
export function slimGroupMeExport(inputs: readonly string[], output: string, slimFile: typeof slimGroupMeFile = slimGroupMeFile) {
  const target = manualOutputLocation(path.resolve(output), 'private');
  requireValue(inputs.length > 0 && fs.readdirSync(target).length === 0, 'Choose a fresh, empty output folder.', 'unsafe_output');
  const sources = groupMeSources(inputs);
  for (const source of sources) {
    requireValue(!within(source, target) && !within(target, source), 'The output must be outside every input.', 'unsafe_output');
  }
  let result: ReturnType<typeof slimFolder>, parts: { sha256: string; bytes: number }[] = [];
  if (sources.length === 1 && fs.statSync(sources[0]).isDirectory()) result = slimFolder(sources[0], target, slimFile);
  else {
    assertZipParts(sources);
    parts = sources.map(source => ({ sha256: digest(source), bytes: fs.statSync(source).size }));
    // An interrupted earlier run can leave an extraction behind; clear it before writing another.
    for (const name of fs.readdirSync(path.dirname(target))) {
      if (name.startsWith(EXTRACTION)) removeExtraction(path.join(path.dirname(target), name));
    }
    const temporary = fs.mkdtempSync(path.join(path.dirname(target), EXTRACTION));
    try {
      extractParts(sources, temporary);
      result = slimFolder(temporary, target, slimFile);
    } finally { removeExtraction(temporary); }
  }
  const report = { schemaVersion: 1, profile: 'groupme-export-v1', parts, ...result };
  publish(path.join(target, 'groupme-slim-report.json'), report);
  return { report, exitCode: result.importCheck === 'ok' ? 0 : 2 };
}
