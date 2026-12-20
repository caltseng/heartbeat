import { INSTAGRAM_PROFILE } from '../sources/native-meta-profiles.ts';
import { MAX_NATIVE_PHOTOS, nativePhotoCache, rasterExtension } from '../sources/native-photo-assets.ts';
import type { ProtectedProfile } from './run-request.ts';

export function threadPhotoPath(profile: ProtectedProfile, shardPath: string, value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const image = profile === INSTAGRAM_PROFILE ? row.image : row.threadImage ?? row.image;
  const uri = typeof image === 'string' ? image : image && typeof image === 'object' && 'uri' in image ? image.uri : null;
  if (typeof uri !== 'string' || uri.length > 1024 || /[\\:%?#\u0000-\u001f]/.test(uri) ||
      uri.split('/').some(part => !part || part === '.' || part === '..') || !/\.(?:png|jpe?g|webp)$/i.test(uri)) return null;
  if (profile !== INSTAGRAM_PROFILE) {
    const thread = shardPath.replace(/_[1-9]\d*\.json$/, '');
    return uri.startsWith(`${thread}/`) ? uri : null;
  }
  const prefix = shardPath.slice(0, shardPath.lastIndexOf('/') + 1);
  if (uri.startsWith(prefix)) return uri;
  const relative = prefix.replace(/^your_instagram_activity\//, '');
  return uri.startsWith(relative) ? prefix + uri.slice(relative.length) : null;
}

const MAX_AVATAR_BYTES = 1024 * 1024;
const AVATAR_TIMEOUT = 5000;
const DOWNLOAD_WINDOW = 90_000;
const MIMES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

async function fetchAvatar(url: string, transport: typeof fetch, timeout: number): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    // URLs come only from validated GroupMe export avatar fields; never follow redirects or send credentials.
    const response = await transport(url, { redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { Accept: Object.keys(MIMES).join(',') }, signal: controller.signal });
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (response.status !== 200 || !Object.hasOwn(MIMES, mime) || !Number.isFinite(declared) ||
      declared > MAX_AVATAR_BYTES || !response.body) {
      await response.body?.cancel();
      return null;
    }
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > MAX_AVATAR_BYTES) return null;
        chunks.push(next.value);
      }
    } finally {
      await reader.cancel();
    }
    const bytes = Buffer.concat(chunks);
    return rasterExtension(bytes) === MIMES[mime] ? bytes : null;
  } catch (error) {
    if (error instanceof TypeError || error instanceof DOMException) return null;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function saveGroupMeAvatars(members: ReadonlySet<string>, candidates: ReadonlyMap<string, string[]>,
  cache: ReturnType<typeof nativePhotoCache>, transport: typeof fetch | undefined,
  { maxUntil, groups }: { maxUntil: number; groups: ReadonlyMap<string, string> }) {
  const deadline = Math.min(Date.now() + DOWNLOAD_WINDOW, maxUntil);
  const requested = new Map<string, Promise<string | null>>();
  const saved = new Map<string, string>(), savedGroups = new Map<string, string>();
  const people = [...members].sort().flatMap(id => {
    const urls = candidates.get(id);
    return urls ? [{ id, urls, into: saved }] : [];
  });
  const groupPhotos = [...groups].map(([id, url]) => ({ id, urls: [url], into: savedGroups }));
  for (const pending of [people, groupPhotos]) {
    for (let offset = 0; offset < pending.length; offset += 8) {
      if (!transport || Date.now() >= deadline || cache.files.size >= MAX_NATIVE_PHOTOS) break;
      await Promise.all(pending.slice(offset, offset + 8).map(async ({ id, urls, into }) => {
        for (const url of urls) {
          const timeout = Math.min(AVATAR_TIMEOUT, deadline - Date.now());
          if (timeout <= 0) break;
          let result = requested.get(url);
          if (!result) {
            if (requested.size >= MAX_NATIVE_PHOTOS) continue;
            result = fetchAvatar(url, transport, timeout).then(bytes => bytes && cache.save(bytes));
            requested.set(url, result);
          }
          const file = await result;
          if (file) { into.set(id, file); break; }
        }
      }));
    }
  }
  return { saved, savedGroups, coverage: { eligiblePeople: members.size, withAvatarReference: people.length,
    downloadsAttempted: requested.size, saved: saved.size, missing: members.size - saved.size } };
}
