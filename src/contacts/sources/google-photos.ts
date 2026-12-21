import path from 'node:path';
import { array, object, text, instant, requireValue, hash, readPrivateFile, readPrivateJSON, isDigest, PNG_SIGNATURE } from '../core/lib.ts';
import { normalized } from '../core/identity.ts';

interface GooglePhoto {
  key: string;
  file: string;
  bytes: Buffer;
  digest: string;
  profileSourceId?: string;
}
interface GooglePhotoConnection {
  resourceName: string;
  addresses: { type: string; value: string; profileSourceId?: string }[];
  photo: GooglePhoto | null;
  profilePhotos?: GooglePhoto[];
}
interface GooglePhotoSet {
  inputDigest: string;
  observedAt: string;
  retrievedAt?: string | null;
  connections: GooglePhotoConnection[];
  saved: number;
  skippedDefault: number;
}
const googlePhotoAddressKey = (address: { type: string; value: string }) => {
  if (!['email', 'phone'].includes(address.type)) return null;
  const value = normalized(address.type, address.value);
  return value === null ? null : `${address.type}:${value}`;
};

function googleImageURL(value: unknown): void {
  const url = new URL(text(value, 'Google image URL'));
  requireValue(url.protocol === 'https:' && url.hostname.endsWith('.googleusercontent.com') &&
    !url.username && !url.password && !url.port && !url.hash &&
    ![...url.searchParams.keys()].some(key => /token|auth|password|cookie|credential|secret|key/i.test(key)),
  'Use only credential-free HTTPS Google image URLs.', 'google_photo_url_disallowed');
}

// This validates a projected, already saved round. It never follows URLs or reads credentials.
function readGooglePhotos(file: string, dataClass: string): GooglePhotoSet {
  const manifest = path.resolve(file), folder = path.dirname(manifest);
  const { value, inputDigest } = readPrivateJSON(manifest, dataClass, 'Google photo manifest', 1024 * 1024,
    'Choose a bounded, non-redirected Google photo manifest.');
  object(value, ['schemaVersion', 'dataClass', 'kind', 'observedAt', 'retrievedAt', 'coverage', 'connections'], 'Google photo bundle');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass &&
    value.kind === 'google-connections-photo-assets' && value.coverage === 'partial', 'Invalid Google photo bundle.');
  const observedAt = instant(value.observedAt, 'Google photo observation time');
  const rows = array(value.connections, 'Google connections'), ids = new Set<string>();
  requireValue(rows.length <= 100, 'Google photo round exceeds 100 connections.');
  let totalBytes = 0, saved = 0, skippedDefault = 0, photoRows = 0;
  const connections = rows.map((row): GooglePhotoConnection => {
    object(row, ['resourceName', 'emailAddresses', 'phoneNumbers', 'photos'], 'Google photo connection');
    const resourceName = text(row.resourceName, 'connection resourceName');
    requireValue(/^people\/[A-Za-z0-9_-]+$/.test(resourceName) && !ids.has(resourceName), 'Invalid or duplicate connection resourceName.');
    ids.add(resourceName);
    const addresses: GooglePhotoConnection['addresses'] = [];
    for (const [field, type] of [['emailAddresses', 'email'], ['phoneNumbers', 'phone']]) {
      const values = array(row[field], field);
      requireValue(values.length <= 100, 'Connection address field exceeds 100 values.');
      for (const address of values) {
        object(address, ['value', 'sourceType', 'sourceId'], 'connection address');
        addresses.push({ type, value: text(address.value, 'connection address value'),
          profileSourceId: address.sourceType === 'PROFILE' && address.sourceId !== undefined
            ? text(address.sourceId, 'connection address profile source ID') : undefined });
      }
    }
    const candidates: { source: string; photo: GooglePhoto }[] = [];
    for (const photo of array(row.photos, 'connection photos')) {
      requireValue(++photoRows <= 100, 'Google photo round exceeds 100 photo records.');
      object(photo, ['url', 'default', 'sourceType', 'sourceId', 'redirectUrls', 'file', 'sha256'], 'Google photo');
      googleImageURL(photo.url);
      requireValue(typeof photo.default === 'boolean' && ['CONTACT', 'PROFILE'].includes(photo.sourceType as string),
        'Each Google photo needs an explicit default flag and CONTACT/PROFILE source.');
      const redirects = array(photo.redirectUrls, 'Google photo redirects');
      requireValue(redirects.length <= 3, 'Google photo redirect limit exceeded.');
      redirects.forEach(googleImageURL);
      if (photo.default) {
        requireValue(photo.file === null && photo.sha256 === null, 'Default photos must not carry saved assets.');
        skippedDefault++;
        continue;
      }
      const digest = text(photo.sha256, 'Google photo sha256'), name = text(photo.file, 'Google photo file');
      requireValue(isDigest(digest) &&
        new RegExp(`^google-photo-${digest}\\.(png|jpg|webp)$`).test(name), 'Google photo filename must bind its sha256.');
      const target = path.join(folder, name);
      const image = readPrivateFile(target, 5 * 1024 * 1024, 'Choose bounded, contained Google photo assets.', dataClass);
      totalBytes += image.length;
      requireValue(totalBytes <= 50 * 1024 * 1024, 'Google photo bundle exceeds 50 MB.');
      requireValue(hash(image) === digest, 'Google photo sha256 mismatch.', 'google_photo_digest_mismatch');
      requireValue(name.endsWith('.png') ? image.length >= 24 && image.subarray(0, 8).equals(PNG_SIGNATURE) :
        name.endsWith('.jpg') ? image.length >= 4 && image[0] === 255 && image[1] === 216 && image[2] === 255 :
          image.length >= 16 && image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP',
      'Invalid Google raster signature.', 'google_photo_image_invalid');
      saved++;
      candidates.push({ source: photo.sourceType as string, photo: { key: resourceName, file: name, bytes: image, digest,
        profileSourceId: photo.sourceType === 'PROFILE' && photo.sourceId !== undefined
          ? text(photo.sourceId, 'photo profile source ID') : undefined } });
    }
    // A CONTACT photo is assigned to an address book entry, not by the account owner.
    const profilePhotos = candidates.filter(candidate => candidate.source === 'PROFILE').map(candidate => candidate.photo);
    return { resourceName, addresses, profilePhotos, photo: profilePhotos.length === 1 ? profilePhotos[0] : null };
  });
  const retrievedAt = value.retrievedAt == null ? null : instant(value.retrievedAt, 'Google photo retrieval time');
  return { inputDigest, observedAt, retrievedAt, connections, saved, skippedDefault };
}

function indexGooglePhotoAddress<T>(map: Map<string, Set<T>>, key: string | null, owner: T) {
  if (key !== null) map.set(key, (map.get(key) ?? new Set()).add(owner));
}

function matchGooglePhotos<T extends { addresses: { type: string; value: string }[] }>(
  people: readonly T[], bundle: GooglePhotoSet): Map<T, GooglePhoto> {
  const owners = new Map<string, Set<T>>();
  for (const person of people) for (const address of person.addresses)
    indexGooglePhotoAddress(owners, googlePhotoAddressKey(address), person);
  return matchGooglePhotosByAddress(owners, bundle);
}

// Match the complete connection, not a photo/name. Shared evidence and competing connections fail closed.
function matchGooglePhotosByAddress<T>(owners: ReadonlyMap<string, ReadonlySet<T>>, bundle: GooglePhotoSet,
  canAttach?: (key: string, person: T) => boolean): Map<T, GooglePhoto> {
  const connections = new Map<string, Set<GooglePhotoConnection>>();
  const profiles = new Map<string, Set<GooglePhotoConnection>>();
  for (const connection of bundle.connections) {
    for (const address of connection.addresses) indexGooglePhotoAddress(connections, googlePhotoAddressKey(address), connection);
    for (const photo of connection.profilePhotos ?? (connection.photo ? [connection.photo] : []))
      if (photo.profileSourceId) indexGooglePhotoAddress(profiles, photo.profileSourceId, connection);
  }
  const byPerson = new Map<T, Set<GooglePhotoConnection>>();
  for (const connection of bundle.connections) for (const address of connection.addresses) {
    for (const person of owners.get(googlePhotoAddressKey(address)) ?? []) {
      byPerson.set(person, (byPerson.get(person) ?? new Set()).add(connection));
    }
  }
  const proposals = new Map<T, GooglePhoto[]>();
  for (const connection of bundle.connections) {
    if (!connection.photo) continue;
    const keys = [...new Set(connection.addresses.map(googlePhotoAddressKey).filter(key => key !== null))];
    const matches = new Set(keys.flatMap(key => [...owners.get(key) ?? []]));
    if (matches.size !== 1 || keys.some(key => (owners.get(key)?.size ?? 0) > 1 || connections.get(key).size > 1)) continue;
    const person = [...matches][0];
    const sourceId = connection.photo.profileSourceId;
    if (!sourceId || profiles.get(sourceId)?.size !== 1 || byPerson.get(person).size !== 1 || !connection.addresses.some(address => {
      if (address.profileSourceId !== sourceId) return false;
      const key = googlePhotoAddressKey(address);
      return key !== null && owners.get(key)?.has(person) && (!canAttach || canAttach(key, person));
    })) continue;
    proposals.set(person, [...proposals.get(person) ?? [], connection.photo]);
  }
  return new Map([...proposals].filter(([, photos]) => photos.length === 1).map(([person, photos]) => [person, photos[0]]));
}

export { readGooglePhotos, googlePhotoAddressKey, indexGooglePhotoAddress, matchGooglePhotos, matchGooglePhotosByAddress };
export type { GooglePhotoSet, GooglePhoto };
