import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { fromFdPromise, validateFileName, type Entry, type ZipFile } from 'yauzl';
import { CollectionError, errorCode, parseJSON } from '../core/lib.ts';
import { requireArchiveAccess, requireSyntheticV2, type ArchiveAccess } from '../core/v2-policy.ts';
import { artifactPath, type StoreLocation } from '../store/interaction-store.ts';

const MiB = 1024 * 1024;
export const META_ZIP_LIMITS = Object.freeze({
  archive: 128 * MiB, entries: 8192, entry: 64 * MiB, expanded: 512 * MiB,
  pathDepth: 12, json: 8 * MiB, jsonDepth: 48, records: 100_000, countUnselected: true
});
// Owner-approved protected runs read whole saved exports: media entries are never opened, so only selected JSON counts
// toward expansion and per-entry ceilings.
export const PROTECTED_META_ZIP_LIMITS = Object.freeze({
  archive: 16 * 1024 * MiB, entries: 262_144, entry: 64 * MiB, expanded: 4096 * MiB,
  pathDepth: 12, json: 64 * MiB, jsonDepth: 48, records: 2_000_000, countUnselected: false
});
export type MetaZipLimits = Readonly<{ archive: number; entries: number; entry: number; expanded: number; json: number;
  countUnselected: boolean }>;

export function metaCheck(condition: unknown, code: string): asserts condition {
  if (!condition) throw new CollectionError(code, `Native Meta import failed [${code}].`, 'failed', false, 'native-meta');
}

const decoder = new TextDecoder('utf-8', { fatal: true });

function utf8(bytes: Buffer): string {
  try { return decoder.decode(bytes); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    metaCheck(false, 'native_meta_encoding');
  }
}

function safeEntry(entry: Entry, seen: Set<string>): string {
  const name = entry.fileName;
  const raw = entry.fileNameRaw;
  // An alternate Unicode path must not reinterpret an unsafe legacy filename.
  const spelling = entry.generalPurposeBitFlag & 0x800 ? utf8(raw) : raw.toString('latin1');
  const safe = (value: string) => {
    const parts = value.replace(/\/$/, '').split('/');
    return !validateFileName(value) && value.length <= 512 && parts.length <= META_ZIP_LIMITS.pathDepth &&
      parts.every(part => part.length > 0 && !/[\u0000-\u001f\u007f<>:"|?*\\\uFFFD]/.test(part) &&
        !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part));
  };
  metaCheck(safe(name) && safe(spelling), 'native_meta_unsafe_entry');
  const key = name.replace(/\/$/, '').normalize('NFC').toLowerCase();
  metaCheck(!seen.has(key), 'native_meta_duplicate_entry');
  seen.add(key);
  const kind = (entry.externalFileAttributes >>> 16) & 0xf000;
  metaCheck([0, name.endsWith('/') ? 0x4000 : 0x8000].includes(kind) &&
    !(entry.externalFileAttributes & 0x400), 'native_meta_unsafe_entry');
  metaCheck(entry.canDecodeFileData() && !(entry.generalPurposeBitFlag & ~0x80e) &&
    (!name.endsWith('/') || entry.uncompressedSize === 0), 'native_meta_unsupported_entry');
  return name;
}

function jsonDepth(json: string): void {
  let depth = 0, quoted = false;
  for (let i = 0; i < json.length; i++) {
    const char = json[i];
    if (quoted && char === '\\') { i++; continue; }
    if (char === '"') quoted = !quoted;
    else if (!quoted) {
      if (char === '{' || char === '[') metaCheck(++depth <= META_ZIP_LIMITS.jsonDepth, 'native_meta_json_depth');
      if (char === '}' || char === ']') depth--;
    }
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

async function readJson(zip: ZipFile, entry: Entry, limit: number): Promise<unknown> {
  metaCheck(entry.uncompressedSize <= limit, 'native_meta_json_limit');
  const stream = await zip.openReadStreamPromise(entry);
  const buffer = Buffer.allocUnsafe(entry.uncompressedSize);
  let offset = 0, crc = 0xffffffff;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    metaCheck(offset + chunk.length <= buffer.length, 'native_meta_entry_size');
    for (const byte of chunk) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
    chunk.copy(buffer, offset);
    offset += chunk.length;
  }
  metaCheck(offset === buffer.length && ((crc ^ 0xffffffff) >>> 0) === entry.crc32, 'native_meta_entry_integrity');
  const text = utf8(buffer);
  jsonDepth(text);
  return parseJSON(text, () => new CollectionError('native_meta_invalid_json', 'A native Meta shard is not valid JSON.'));
}

async function archiveDigest(file: string, fd: number, size: number): Promise<string> {
  const digest = createHash('sha256');
  let read = 0;
  for await (const chunk of fs.createReadStream(file, { fd, autoClose: false, start: 0, end: size - 1 })) {
    read += chunk.length;
    digest.update(chunk);
  }
  metaCheck(read === size, 'native_meta_archive_changed');
  return digest.digest('hex');
}

export async function scanMetaZip(input: StoreLocation & { archive: string; archiveDigest: string }, select: (name: string) => boolean,
  accept: (name: string, value: unknown) => void): Promise<{ skippedJson: number }> {
  requireSyntheticV2(input?.dataClass);
  let file: string;
  try { file = artifactPath(input, input.archive); }
  catch (error) {
    if (!['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'unsafe_store_path'].includes(errorCode(error) ?? '')) throw error;
    metaCheck(false, 'native_meta_unsafe_archive');
  }
  return scanMetaArchive({ dataClass: 'synthetic' }, { profile: null, file, digest: input.archiveDigest },
    META_ZIP_LIMITS, select, accept);
}

// Private archives need a live-verified grant naming this exact profile, path and digest; synthetic archives need none.
export async function scanMetaArchive(access: ArchiveAccess, archive: { profile: string | null; file: string; digest: string },
  limits: MetaZipLimits, select: (name: string) => boolean,
  accept: (name: string, value: unknown) => void): Promise<{ skippedJson: number }> {
  requireArchiveAccess(access, { profile: archive?.profile, file: archive?.file, digest: archive?.digest });
  const { file, digest } = archive;
  let fd: number | undefined, zip: ZipFile | undefined;
  try {
    const before = fs.lstatSync(file);
    metaCheck(before.isFile() && before.nlink === 1, 'native_meta_unsafe_archive');
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    metaCheck(stat.isFile() && stat.nlink === 1 && stat.ino === before.ino && stat.dev === before.dev &&
      fs.realpathSync(file) === file, 'native_meta_unsafe_archive');
    metaCheck(stat.size > 0 && stat.size <= limits.archive, 'native_meta_archive_limit');
    metaCheck(await archiveDigest(file, fd, stat.size) === digest, 'native_meta_archive_digest');
    zip = await fromFdPromise(fd, { autoClose: false, strictFileNames: true, validateEntrySizes: true });
    metaCheck(zip.entryCount <= limits.entries, 'native_meta_entry_count');
    let expanded = 0, skippedJson = 0;
    const seen = new Set<string>();
    for await (const entry of zip.eachEntry()) {
      const name = safeEntry(entry, seen);
      const selected = select(name);
      if (selected || limits.countUnselected) {
        expanded += entry.uncompressedSize;
        metaCheck(entry.uncompressedSize <= limits.entry && expanded <= limits.expanded, 'native_meta_expansion_limit');
      }
      const header = await zip.readLocalFileHeaderPromise(entry);
      metaCheck(header.fileName.equals(entry.fileNameRaw) && header.generalPurposeBitFlag === entry.generalPurposeBitFlag &&
        header.compressionMethod === entry.compressionMethod && header.fileDataStart + entry.compressedSize <= stat.size &&
        ((entry.generalPurposeBitFlag & 8) !== 0 || header.crc32 === entry.crc32), 'native_meta_entry_header');
      if (selected) accept(name, await readJson(zip, entry, limits.json));
      else if (/\.json$/i.test(name)) skippedJson++;
    }
    metaCheck(fs.fstatSync(fd).size === stat.size && await archiveDigest(file, fd, stat.size) === digest,
      'native_meta_archive_changed');
    return { skippedJson };
  } catch (error) {
    if (error instanceof CollectionError) throw error;
    metaCheck(false, 'native_meta_invalid_archive');
  } finally {
    try {
      if (zip) {
        const closed = once(zip, 'close');
        zip.close();
        await closed;
      } else if (fd !== undefined) fs.closeSync(fd);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      metaCheck(false, 'native_meta_archive_close');
    }
  }
}
