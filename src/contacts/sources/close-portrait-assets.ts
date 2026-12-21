import path from 'node:path';
import fs from 'node:fs';
import { array, hashJSON, object, readPrivateJSON, requireValue } from '../core/lib.ts';
import { readGooglePhotos, type GooglePhotoSet } from './google-photos.ts';
import { isNativePhotoFile, readNativePhotoCache, type NativePhoto } from './native-photo-assets.ts';
import { isGroupMeUserId } from '../model/connection-identity.ts';

export const CLOSE_GOOGLE_PHOTOS = 'google-photos.json';
export const CLOSE_GROUPME_PHOTOS = 'groupme-avatars.json';

export function readClosePortraitAssets(folder: string) {
  const googleFile = path.resolve(folder, CLOSE_GOOGLE_PHOTOS);
  const groupmeFile = path.resolve(folder, CLOSE_GROUPME_PHOTOS);
  const google = fs.existsSync(googleFile) ? readGooglePhotos(googleFile, 'private') : null;
  const groupme = new Map<string, NativePhoto>();
  if (fs.existsSync(groupmeFile)) {
    const { value } = readPrivateJSON(groupmeFile, 'private', 'GroupMe portrait fill', 32 * 1024);
    object(value, ['schemaVersion', 'dataClass', 'avatars'], 'GroupMe portrait fill');
    requireValue(value.schemaVersion === 1 && value.dataClass === 'private', 'Invalid GroupMe portrait fill.');
    const ids = new Set<string>(), files = new Set<string>();
    const pairs = array(value.avatars, 'GroupMe portraits').map((pair): [string, string] => {
      requireValue(Array.isArray(pair) && pair.length === 2 && isGroupMeUserId(pair[0]) &&
        isNativePhotoFile(pair[1]) && !ids.has(pair[0]), 'Invalid or duplicate GroupMe portrait pairing.');
      ids.add(pair[0]);
      files.add(pair[1]);
      return [pair[0], pair[1]];
    });
    const assets = readNativePhotoCache(groupmeFile, files, 'private');
    for (const [id, file] of pairs) groupme.set(id, assets.get(file));
  }
  requireValue(google !== null || fs.existsSync(groupmeFile), 'No close-portrait bundles found.');
  return { google, groupme };
}

export function mergeGooglePortraitFill(base: GooglePhotoSet | null, fill: GooglePhotoSet): GooglePhotoSet {
  if (!base) return fill;
  const held = new Set(base.connections.map(connection => connection.resourceName));
  const additions = fill.connections.filter(connection => !held.has(connection.resourceName));
  if (!additions.length) return base;
  return { ...base, inputDigest: hashJSON([base.inputDigest, fill.inputDigest]),
    observedAt: base.observedAt > fill.observedAt ? base.observedAt : fill.observedAt,
    retrievedAt: [base.retrievedAt, fill.retrievedAt].filter(Boolean).sort().at(-1) ?? null,
    connections: [...base.connections, ...additions],
    saved: base.saved + additions.reduce((count, row) => count + (row.profilePhotos?.length ?? Number(!!row.photo)), 0),
    skippedDefault: base.skippedDefault };
}
