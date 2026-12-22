import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { CollectionError, errorCode, parseJSON } from '../core/lib.ts';
import { requireArchiveAccess, requireSyntheticV2, type ArchiveAccess } from '../core/v2-policy.ts';
import { artifactPath, type StoreLocation } from '../store/store-paths.ts';
import { metaCheck } from './native-meta-profiles.ts';
import { MAX_NATIVE_PHOTO_BYTES, MAX_NATIVE_PHOTOS, MAX_NATIVE_PHOTO_TOTAL } from './native-photo-assets.ts';
import { readZipEntry, zipEntries, type ZipEntry } from './zip-reader.ts';

export { metaCheck };

const MiB = 1024 * 1024;
export const META_ZIP_LIMITS = Object.freeze({
  archive: 128 * MiB, entries: 8192, entry: 64 * MiB, expanded: 512 * MiB,
  pathDepth: 12, json: 8 * MiB, jsonDepth: 48, records: 100_000, countUnselected: true
});
// Only selected JSON counts toward these ceilings. Explicitly approved thread photos have separate limits.
export const PROTECTED_META_ZIP_LIMITS = Object.freeze({
  archive: 16 * 1024 * MiB, entries: 262_144, entry: 64 * MiB, expanded: 4096 * MiB,
  pathDepth: 12, json: 64 * MiB, jsonDepth: 48, records: 2_000_000, countUnselected: false
});
export type MetaZipLimits = Readonly<{ archive: number; entries: number; entry: number; expanded: number; json: number;
  countUnselected: boolean }>;

const decoder = new TextDecoder('utf-8', { fatal: true });

function utf8(bytes: Buffer): string {
  try { return decoder.decode(bytes); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    metaCheck(false, 'native_meta_encoding');
  }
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

function readJson(buffer: Buffer): unknown {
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
export async function scanMetaArchive(access: ArchiveAccess, archive: {
  profile: string | null; file: string; digest: string; images?: {
    paths: () => Iterable<string>; accept: (name: string, bytes: Buffer) => void
  }; invalidJson?: (code: string) => void; budget?: { expanded: number }
}, limits: MetaZipLimits, select: (name: string) => boolean,
  accept: (name: string, value: unknown) => void): Promise<{ skippedJson: number }> {
  requireArchiveAccess(access, { profile: archive?.profile, file: archive?.file, digest: archive?.digest,
    profilePhotos: !!archive?.images });
  const { file, digest, images, budget = { expanded: limits.expanded } } = archive;
  let fd: number | undefined;
  try {
    const before = fs.lstatSync(file);
    metaCheck(before.isFile() && before.nlink === 1, 'native_meta_unsafe_archive');
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    metaCheck(stat.isFile() && stat.nlink === 1 && stat.ino === before.ino && stat.dev === before.dev &&
      fs.realpathSync(file) === file, 'native_meta_unsafe_archive');
    metaCheck(stat.size > 0 && stat.size <= limits.archive, 'native_meta_archive_limit');
    metaCheck(await archiveDigest(file, fd, stat.size) === digest, 'native_meta_archive_digest');
    let skippedJson = 0;
    const selected: ZipEntry[] = [];
    const raster = new Map<string, ZipEntry>();
    for (const entry of zipEntries(fd, stat.size, limits.entries, META_ZIP_LIMITS.pathDepth)) {
      const use = select(entry.name);
      if (use || limits.countUnselected) {
        budget.expanded -= entry.expanded;
        metaCheck(entry.expanded <= limits.entry && budget.expanded >= 0, 'native_meta_expansion_limit');
      }
      if (use) {
        metaCheck(entry.expanded <= limits.json, 'native_meta_json_limit');
        selected.push(entry);
      } else if (/\.json$/i.test(entry.name)) skippedJson++;
      else if (images && entry.expanded <= MAX_NATIVE_PHOTO_BYTES && /\.(?:png|jpe?g|webp)$/i.test(entry.name))
        raster.set(entry.name, entry);
    }
    // Callers stage their results until all selected JSON and the final digest pass.
    for (const entry of selected) {
      let value: unknown;
      try { value = readJson(await readZipEntry(fd, entry)); }
      catch (error) {
        if (!archive.invalidJson || !(error instanceof CollectionError)) throw error;
        archive.invalidJson(error.code);
        continue;
      }
      accept(entry.name, value);
    }
    let imageBytes = 0, imageCount = 0;
    for (const name of new Set(images?.paths())) {
      const entry = raster.get(name);
      if (!entry || imageCount >= MAX_NATIVE_PHOTOS || imageBytes + entry.expanded > MAX_NATIVE_PHOTO_TOTAL) continue;
      imageCount++;
      imageBytes += entry.expanded;
      images?.accept(name, await readZipEntry(fd, entry));
    }
    metaCheck(fs.fstatSync(fd).size === stat.size && await archiveDigest(file, fd, stat.size) === digest,
      'native_meta_archive_changed');
    return { skippedJson };
  } catch (error) {
    if (error instanceof CollectionError) throw error;
    metaCheck(false, 'native_meta_invalid_archive');
  } finally {
    try {
      if (fd !== undefined) fs.closeSync(fd);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      metaCheck(false, 'native_meta_archive_close');
    }
  }
}
