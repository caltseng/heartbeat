import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { createInflateRaw } from 'node:zlib';
import { CollectionError, errorCode } from '../core/lib.ts';
import { metaCheck } from './native-meta-profiles.ts';

const U16_MAX = 0xffff, U32_MAX = 0xffffffff;
const INVALID = 'native_meta_invalid_archive';
const HEADER = 'native_meta_entry_header';
const INTEGRITY = 'native_meta_entry_integrity';
const DATA_DESCRIPTOR = 0x8, DEFLATE_OPTIONS = 0x6;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const listingUtf8 = new TextDecoder('utf-8', { ignoreBOM: true });
const readChunk = promisify(fs.read);
const cp437 =
  '\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5' +
  '\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00a2\u00a3\u00a5\u20a7\u0192' +
  '\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u2310\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb' +
  '\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510' +
  '\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567' +
  '\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c\u2588\u2584\u258c\u2590\u2580' +
  '\u03b1\u00df\u0393\u03c0\u03a3\u03c3\u00b5\u03c4\u03a6\u0398\u03a9\u03b4\u221e\u03c6\u03b5\u2229' +
  '\u2261\u00b1\u2265\u2264\u2320\u2321\u00f7\u2248\u00b0\u2219\u00b7\u221a\u207f\u00b2\u25a0\u00a0';

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function updateCrc(bytes: Buffer, crc = U32_MAX): number {
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return crc;
}

function read(fd: number, offset: number, length: number, limit: number, code = INVALID): Buffer {
  metaCheck(offset >= 0 && length >= 0 && length <= limit - offset, code);
  const bytes = Buffer.allocUnsafe(length);
  for (let done = 0; done < length;) {
    const count = fs.readSync(fd, bytes, done, length - done, offset + done);
    metaCheck(count > 0, code);
    done += count;
  }
  return bytes;
}

function uint64(bytes: Buffer, offset: number, code: string): number {
  metaCheck(offset + 8 <= bytes.length, code);
  const value = Number(bytes.readBigUInt64LE(offset));
  metaCheck(Number.isSafeInteger(value), code);
  return value;
}

function directory(fd: number, size: number) {
  const length = Math.min(size, 22 + U16_MAX), start = size - length;
  const tail = read(fd, start, length, size);
  let index = length - 22;
  while (index >= 0 && !(tail.readUInt32LE(index) === 0x06054b50 &&
    tail.readUInt16LE(index + 20) === length - index - 22)) index--;
  metaCheck(index >= 0, INVALID);
  const footer = start + index;
  const disk = tail.readUInt16LE(index + 4), directoryDisk = tail.readUInt16LE(index + 6);
  const diskCount = tail.readUInt16LE(index + 8), count = tail.readUInt16LE(index + 10);
  const length32 = tail.readUInt32LE(index + 12), offset = tail.readUInt32LE(index + 16);
  // A classic directory can legitimately contain exactly 65,535 entries.
  if (disk === 0 && directoryDisk === 0 && diskCount === count &&
      length32 !== U32_MAX && offset !== U32_MAX && length32 + offset === footer) {
    return { count, start: offset, end: footer };
  }
  metaCheck((disk === 0 || disk === U16_MAX) && (directoryDisk === 0 || directoryDisk === U16_MAX), INVALID);
  const locator = read(fd, footer - 20, 20, footer);
  metaCheck(locator.readUInt32LE(0) === 0x07064b50 && locator.readUInt32LE(4) === 0 && locator.readUInt32LE(16) === 1, INVALID);
  const endOffset = uint64(locator, 8, INVALID);
  const end = read(fd, endOffset, 56, footer - 20);
  metaCheck(end.readUInt32LE(0) === 0x06064b50 && uint64(end, 4, INVALID) === footer - 20 - endOffset - 12 &&
    end.readUInt32LE(16) === 0 && end.readUInt32LE(20) === 0, INVALID);
  const count64 = uint64(end, 32, INVALID), length64 = uint64(end, 40, INVALID), offset64 = uint64(end, 48, INVALID);
  metaCheck(uint64(end, 24, INVALID) === count64 && (diskCount === U16_MAX || diskCount === count64) &&
    (count === U16_MAX || count === count64) && (length32 === U32_MAX || length32 === length64) &&
    (offset === U32_MAX || offset === offset64) && length64 === endOffset - offset64, INVALID);
  return { count: count64, start: offset64, end: endOffset };
}

function extraFields(bytes: Buffer, code?: string): Map<number, Buffer> {
  const fields = new Map<number, Buffer>();
  for (let offset = 0; offset < bytes.length;) {
    if (bytes.length - offset < 4) {
      if (code) metaCheck(false, code);
      break;
    }
    const id = bytes.readUInt16LE(offset), end = offset + 4 + bytes.readUInt16LE(offset + 2);
    if (end > bytes.length) {
      if (code) metaCheck(false, code);
      break;
    }
    if (code) metaCheck(!fields.has(id) || id !== 1 && id !== 0x7075, code);
    fields.set(id, bytes.subarray(offset + 4, end));
    offset = end;
  }
  return fields;
}

function zip64Values(extra: Buffer | undefined, code: string, expanded: number, compressed: number, offset = 0, disk = 0) {
  let cursor = 0;
  const size = (value: number) => {
    if (value !== U32_MAX) return value;
    metaCheck(extra, code);
    const next = uint64(extra, cursor, code);
    cursor += 8;
    return next;
  };
  const result = { expanded: size(expanded), compressed: size(compressed), offset: size(offset), zip64: expanded === U32_MAX || compressed === U32_MAX };
  if (disk === U16_MAX) {
    metaCheck(extra && extra.length >= cursor + 4, code);
    disk = extra.readUInt32LE(cursor);
  }
  metaCheck(disk === 0, code);
  return result;
}

function unicodePath(raw: Buffer, extra: Buffer | undefined, decoder = utf8): string | undefined {
  if (extra && extra.length >= 5 && extra[0] === 1 && extra.readUInt32LE(1) === (~updateCrc(raw) >>> 0)) {
    return decoder.decode(extra.subarray(5));
  }
}

function entryName(raw: Buffer, flags: number, extra: Buffer | undefined, decoder = utf8) {
  const original = flags & 0x800 ? decoder.decode(raw) : raw.toString('latin1').replace(/[\x80-\xff]/g,
    char => cp437[char.charCodeAt(0) - 128]);
  return { original, name: flags & 0x800 ? original : unicodePath(raw, extra, decoder) ?? original };
}

function safeName(raw: Buffer, flags: number, extra: Buffer | undefined, seen: Set<string>, maxDepth: number): string {
  const { original, name } = entryName(raw, flags, extra);
  const keys = new Set<string>();
  for (const candidate of new Set([original, name])) {
    const parts = candidate.replace(/\/$/, '').split('/');
    metaCheck(!/^(?:[a-z]:|\/)|\\/.test(candidate.toLowerCase()) && !parts.includes('..'), INVALID);
    metaCheck(candidate.length <= 512 && parts.length <= maxDepth && candidate.endsWith('/') === name.endsWith('/') &&
      parts.every(part => part.length > 0 && !/[\u0000-\u001f\u007f<>:"|?*\uFFFD]/.test(part) &&
        !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part)),
    'native_meta_unsafe_entry');
    // Keep the duplicate index bounded even when the archive has many long paths.
    keys.add(createHash('sha256').update(parts.join('/').normalize('NFC').toLowerCase()).digest('base64'));
  }
  for (const key of keys) {
    metaCheck(!seen.has(key), 'native_meta_duplicate_entry');
    seen.add(key);
  }
  return name;
}

interface Sizes { expanded: number; compressed: number; zip64: boolean }
export interface ZipEntry { name: string; start: number; method: number; crc: number; expanded: number; compressed: number }

function descriptorLength(fd: number, start: number, limit: number, crc: number, sizes: Sizes, centralZip64: boolean): number {
  // An offset-only ZIP64 entry can use either descriptor width. Prefer the full match.
  const widths = sizes.zip64 ? [8] : centralZip64 ? [8, 4] : [4];
  const bytes = read(fd, start, Math.min(8 + widths[0] * 2, limit - start), limit, HEADER);
  for (const width of widths) {
    const length = 4 + width * 2;
    // The optional descriptor signature can also be the unsigned descriptor's CRC.
    for (const offset of [4, 0]) {
      if (bytes.length < offset + length || offset === 4 && bytes.readUInt32LE(0) !== 0x08074b50 ||
          bytes.readUInt32LE(offset) !== crc) continue;
      const value = (at: number) => width === 8 ? Number(bytes.readBigUInt64LE(at)) : bytes.readUInt32LE(at);
      if (value(offset + 4) === sizes.compressed && value(offset + 4 + width) === sizes.expanded) return offset + length;
    }
  }
  metaCheck(false, HEADER);
}

function localRange(fd: number, offset: number, limit: number, raw: Buffer, name: string, flags: number, method: number,
  crc: number, sizes: Sizes, centralZip64: boolean) {
  const local = read(fd, offset, 30, limit, HEADER);
  const localFlags = local.readUInt16LE(6);
  const allowedDifferences = DATA_DESCRIPTOR | (method === 8 ? DEFLATE_OPTIONS : 0);
  metaCheck(local.readUInt32LE(0) === 0x04034b50 && !((localFlags ^ flags) & ~allowedDifferences) &&
    local.readUInt16LE(8) === method && local.readUInt16LE(26) === raw.length, HEADER);
  const length = raw.length + local.readUInt16LE(28);
  const data = read(fd, offset + 30, length, limit, HEADER);
  metaCheck(raw.equals(data.subarray(0, raw.length)), HEADER);
  const extra = extraFields(data.subarray(raw.length), HEADER);
  const unicode = flags & 0x800 ? undefined : unicodePath(raw, extra.get(0x7075));
  metaCheck(unicode === undefined || unicode === name, HEADER);
  const localCrc = local.readUInt32LE(14);
  const localSizes = zip64Values(extra.get(1), HEADER, local.readUInt32LE(22), local.readUInt32LE(18));
  const descriptor = ((localFlags | flags) & DATA_DESCRIPTOR) !== 0;
  const agrees = (a: number, b: number) => a === b || descriptor && a === 0;
  const start = offset + 30 + length;
  metaCheck(agrees(localCrc, crc) && agrees(localSizes.expanded, sizes.expanded) &&
    agrees(localSizes.compressed, sizes.compressed) && sizes.compressed <= limit - start, HEADER);
  let end = start + sizes.compressed;
  if (descriptor) end += descriptorLength(fd, end, limit, crc,
    { ...sizes, zip64: sizes.zip64 || localSizes.zip64 || extra.has(1) }, centralZip64);
  return { start, end };
}

export function* zipEntries(fd: number, size: number, maxEntries: number, maxDepth: number,
  select?: (name: string) => boolean): Generator<ZipEntry> {
  const dir = directory(fd, size);
  metaCheck(dir.count <= maxEntries, 'native_meta_entry_count');
  metaCheck(dir.count <= (dir.end - dir.start) / 46, INVALID);
  const seen = new Set<string>(), ranges: { offset: number; end: number }[] = [];
  let offset = dir.start;
  for (let i = 0; i < dir.count; i++) {
    const header = read(fd, offset, 46, dir.end);
    metaCheck(header.readUInt32LE(0) === 0x02014b50, INVALID);
    const flags = header.readUInt16LE(8), method = header.readUInt16LE(10), crc = header.readUInt32LE(16);
    const nameLength = header.readUInt16LE(28), extraLength = header.readUInt16LE(30);
    const next = offset + 46 + nameLength + extraLength + header.readUInt16LE(32);
    metaCheck(next <= dir.end, INVALID);
    if (!select) metaCheck(nameLength <= 512 * 3, 'native_meta_unsafe_entry');
    const bytes = read(fd, offset + 46, nameLength + extraLength, dir.end);
    offset = next;
    const raw = bytes.subarray(0, nameLength), extraBytes = bytes.subarray(nameLength);
    // Listing does not inspect skipped entries' local headers or enforce their entry-level constraints.
    if (select) {
      const unicode = flags & 0x800 ? undefined : extraFields(extraBytes).get(0x7075);
      if (!select(entryName(raw, flags, unicode, listingUtf8).name)) continue;
    }
    metaCheck(nameLength <= 512 * 3, 'native_meta_unsafe_entry');
    const extra = extraFields(extraBytes, INVALID);
    const sizes = zip64Values(extra.get(1), INVALID, header.readUInt32LE(24), header.readUInt32LE(20),
      header.readUInt32LE(42), header.readUInt16LE(34));
    const name = safeName(raw, flags, extra.get(0x7075), seen, maxDepth);
    const attrs = header.readUInt32LE(38), kind = (attrs >>> 16) & 0xf000, folder = name.endsWith('/');
    metaCheck([0, folder ? 0x4000 : 0x8000].includes(kind) && !(attrs & 0x400), 'native_meta_unsafe_entry');
    metaCheck((method === 0 || method === 8) && !(flags & ~0x80e) && (!folder || sizes.expanded === 0),
      'native_meta_unsupported_entry');
    metaCheck(method !== 0 || sizes.expanded === sizes.compressed, INVALID);
    const { start, end } = localRange(fd, sizes.offset, dir.start, raw, name, flags, method, crc, sizes, extra.has(1));
    ranges.push({ offset: sizes.offset, end });
    yield { name, start, method, crc, expanded: sizes.expanded, compressed: sizes.compressed };
  }
  metaCheck(offset === dir.end, INVALID);
  ranges.sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < ranges.length; i++) metaCheck(ranges[i].offset >= ranges[i - 1].end, HEADER);
}

async function* compressedChunks(fd: number, entry: ZipEntry): AsyncGenerator<Buffer> {
  for (let offset = 0; offset < entry.compressed;) {
    const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, entry.compressed - offset));
    const { bytesRead } = await readChunk(fd, chunk, 0, chunk.length, entry.start + offset);
    metaCheck(bytesRead > 0, INTEGRITY);
    offset += bytesRead;
    yield chunk.subarray(0, bytesRead);
  }
}

export async function* streamZipEntry(fd: number, entry: ZipEntry): AsyncGenerator<Buffer> {
  let size = 0, crc = U32_MAX;
  if (entry.compressed > 0) {
    const chunks = compressedChunks(fd, entry);
    const source = Readable.from(chunks, { objectMode: false });
    const inflate = entry.method === 0 ? null : createInflateRaw();
    if (inflate) source.on('error', error => inflate.destroy(error));
    try {
      for await (const chunk of inflate ? source.pipe(inflate) : source) {
        if (chunk.length > entry.expanded - size)
          throw new CollectionError('native_meta_entry_size', 'A ZIP entry exceeded its declared size.');
        size += chunk.length;
        crc = updateCrc(chunk, crc);
        yield chunk;
      }
      metaCheck(inflate === null || inflate.bytesWritten === entry.compressed, INTEGRITY);
    } catch (error) {
      if (!errorCode(error)?.startsWith('Z_')) throw error;
      metaCheck(false, INTEGRITY);
    } finally {
      source.destroy();
      inflate?.destroy();
      // The caller owns the descriptor. Finish any pending read before it can close it.
      await chunks.return(undefined);
    }
  } else metaCheck(entry.method === 0, INTEGRITY);
  metaCheck(size === entry.expanded && (~crc >>> 0) === entry.crc, INTEGRITY);
}

export async function readZipEntry(fd: number, entry: ZipEntry): Promise<Buffer> {
  const bytes = Buffer.allocUnsafe(entry.expanded);
  let offset = 0;
  for await (const chunk of streamZipEntry(fd, entry)) {
    chunk.copy(bytes, offset);
    offset += chunk.length;
  }
  return bytes;
}
