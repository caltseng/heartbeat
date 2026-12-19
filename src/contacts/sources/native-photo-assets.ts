import fs from 'node:fs';
import path from 'node:path';
import { hash, PNG_SIGNATURE, readPrivateFile, requireValue } from '../core/lib.ts';

export interface NativePhoto { key: string; file: string; bytes: Buffer; digest: string }
export const MAX_NATIVE_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_NATIVE_PHOTO_TOTAL = 64 * 1024 * 1024;
export const MAX_NATIVE_PHOTOS = 512;
const PHOTO_FILE = /^native-photo-([a-f0-9]{64})\.(png|jpg|webp)$/;

export const isNativePhotoFile = (file: unknown): file is string => typeof file === 'string' && PHOTO_FILE.test(file);

export function rasterExtension(bytes: Buffer) {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export function nativePhotoCache(folder: string) {
  const files = new Set<string>();
  let total = 0;
  return {
    files,
    save(bytes: Buffer): string | null {
      const ext = rasterExtension(bytes);
      if (ext === null || bytes.length > MAX_NATIVE_PHOTO_BYTES) return null;
      const file = `native-photo-${hash(bytes)}.${ext}`;
      if (!files.has(file)) {
        if (files.size >= MAX_NATIVE_PHOTOS || total + bytes.length > MAX_NATIVE_PHOTO_TOTAL) return null;
        fs.writeFileSync(path.join(folder, file), bytes, { flag: 'wx', mode: 0o600 });
        files.add(file);
        total += bytes.length;
      }
      return file;
    }
  };
}

export function readNativePhotoCache(projection: string, files: ReadonlySet<string>, dataClass: string) {
  requireValue(files.size <= MAX_NATIVE_PHOTOS, 'Native photo cache exceeds its file limit.', 'native_meta_photo_limit');
  let total = 0;
  const photos = new Map<string, NativePhoto>();
  for (const file of files) {
    const match = PHOTO_FILE.exec(file);
    requireValue(match, 'Invalid native photo reference.', 'native_meta_photo_invalid');
    const [, digest, ext] = match;
    const bytes = readPrivateFile(path.join(path.dirname(projection), file), MAX_NATIVE_PHOTO_BYTES,
      'Choose intact local protected-run photo assets.', dataClass);
    total += bytes.length;
    requireValue(total <= MAX_NATIVE_PHOTO_TOTAL, 'Native photo cache exceeds its size limit.', 'native_meta_photo_limit');
    requireValue(hash(bytes) === digest && rasterExtension(bytes) === ext, 'Invalid native photo asset.', 'native_meta_photo_invalid');
    photos.set(file, { key: file, file, bytes, digest });
  }
  return photos;
}
