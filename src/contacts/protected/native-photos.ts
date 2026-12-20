import { spawn } from 'node:child_process';
import path from 'node:path';
import { INSTAGRAM_PROFILE } from '../sources/native-meta-profiles.ts';
import { MAX_NATIVE_PHOTO_BYTES, MAX_NATIVE_PHOTOS, nativePhotoCache, rasterExtension } from '../sources/native-photo-assets.ts';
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

// Downloads may be a few MB; anything above the stored portrait budget is downscaled before caching.
export const MAX_AVATAR_DOWNLOAD_BYTES = 8 * 1024 * 1024;
export const MAX_PORTRAIT_BYTES = 512 * 1024;
export const PORTRAIT_EDGE = 512;
const AVATAR_TIMEOUT = 10_000;
const DOWNSCALE_TIMEOUT = 30_000;
const DOWNLOAD_WINDOW = 90_000;
const MIMES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
// Legacy hex-only CDN paths (https://i.groupme.com/<hex>) return 403 at the source, so they are never retried.
const LEGACY_AVATAR = /^https:\/\/i\.groupme\.com\/[0-9a-f]+$/i;

export const AVATAR_OUTCOMES = ['saved', 'unavailable', 'too_large', 'timeout', 'wrong_type', 'network_error',
  'cache_full'] as const;
export type AvatarOutcome = typeof AVATAR_OUTCOMES[number];
export type Downscale = (bytes: Buffer, format: 'png' | 'jpg') => Promise<Buffer | null>;
export interface AvatarAttempt { kind: 'person' | 'group'; id: string; outcome: AvatarOutcome; attempts: number;
  httpStatus?: number; legacy?: true; downscaled?: true }

type Fetched = { bytes: Buffer; ext: 'png' | 'jpg' | 'webp' } |
  { outcome: Exclude<AvatarOutcome, 'saved'>; transient: boolean; httpStatus?: number };

async function fetchAvatar(url: string, transport: typeof fetch, timeout: number): Promise<Fetched> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
  try {
    // URLs come only from validated GroupMe export avatar fields; never follow redirects or send credentials.
    const response = await transport(url, { redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { Accept: Object.keys(MIMES).join(',') }, signal: controller.signal });
    const httpStatus = response.status;
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    const declared = Number(response.headers.get('content-length') ?? 0);
    const reject = async (outcome: Exclude<AvatarOutcome, 'saved'>, transient = false): Promise<Fetched> => {
      await response.body?.cancel();
      return { outcome, transient, httpStatus };
    };
    if (httpStatus === 429 || httpStatus >= 500) return await reject('network_error', true);
    if (httpStatus !== 200 || !response.body) return await reject('unavailable');
    if (!Object.hasOwn(MIMES, mime)) return await reject('wrong_type');
    if (!Number.isFinite(declared) || declared > MAX_AVATAR_DOWNLOAD_BYTES) return await reject('too_large');
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > MAX_AVATAR_DOWNLOAD_BYTES) return { outcome: 'too_large', transient: false, httpStatus };
        chunks.push(next.value);
      }
    } finally {
      await reader.cancel();
    }
    const bytes = Buffer.concat(chunks), ext = rasterExtension(bytes);
    return ext !== null && ext === MIMES[mime] ? { bytes, ext } : { outcome: 'wrong_type', transient: false, httpStatus };
  } catch (error) {
    if (timedOut) return { outcome: 'timeout', transient: true };
    if (error instanceof TypeError || error instanceof DOMException) return { outcome: 'network_error', transient: true };
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const DOWNSCALE_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
$imaging = 'System.Windows.Media.Imaging'
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$frame = [System.Windows.Media.Imaging.BitmapDecoder]::Create((New-Object System.IO.MemoryStream(,$bytes)),
  [System.Windows.Media.Imaging.BitmapCreateOptions]::None, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad).Frames[0]
$edge = [int]$env:HEARTBEAT_PORTRAIT_EDGE
$scale = [Math]::Min(1.0, $edge / [double][Math]::Max($frame.PixelWidth, $frame.PixelHeight))
$scaled = New-Object "$imaging.TransformedBitmap" ($frame, (New-Object System.Windows.Media.ScaleTransform ($scale, $scale)))
if ($env:HEARTBEAT_PORTRAIT_FORMAT -eq 'png') { $encoder = New-Object "$imaging.PngBitmapEncoder" }
else {
  $scaled = New-Object "$imaging.FormatConvertedBitmap" ($scaled, [System.Windows.Media.PixelFormats]::Bgr24, $null, 0)
  $encoder = New-Object "$imaging.JpegBitmapEncoder"
  $encoder.QualityLevel = 85
}
$encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($scaled))
$out = New-Object System.IO.MemoryStream
$encoder.Save($out)
[Console]::Out.Write([Convert]::ToBase64String($out.ToArray()))
`;

// Windows imaging decodes in memory via stdin/stdout so photo bytes never touch temporary files.
export function windowsDownscale(bytes: Buffer, format: 'png' | 'jpg', timeout = DOWNSCALE_TIMEOUT) {
  return new Promise<Buffer | null>(resolve => {
    if (process.platform !== 'win32') return resolve(null);
    const executable = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0',
      'powershell.exe');
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(DOWNSCALE_SCRIPT, 'utf16le').toString('base64')], { windowsHide: true, timeout,
      env: { ...process.env, HEARTBEAT_PORTRAIT_EDGE: String(PORTRAIT_EDGE), HEARTBEAT_PORTRAIT_FORMAT: format },
      stdio: ['pipe', 'pipe', 'ignore'] });
    const out: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.on('error', () => resolve(null));
    child.on('close', (code: number | null) => {
      if (code !== 0) return resolve(null);
      const result = Buffer.from(Buffer.concat(out).toString('ascii').trim(), 'base64');
      resolve(result.length > 0 ? result : null);
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(bytes.toString('base64'));
  });
}

async function portrait(bytes: Buffer, ext: 'png' | 'jpg' | 'webp', downscale: Downscale) {
  if (bytes.length <= MAX_PORTRAIT_BYTES) return { bytes, downscaled: false };
  const format = ext === 'png' ? 'png' : 'jpg';
  const smaller = await downscale(bytes, format).catch((): null => null);
  // Keep the original when imaging is unavailable; the cache still enforces its own per-file and total limits.
  return smaller && smaller.length < bytes.length && rasterExtension(smaller) === format ?
    { bytes: smaller, downscaled: true } : { bytes, downscaled: false };
}

export async function saveGroupMeAvatars(members: ReadonlySet<string>, candidates: ReadonlyMap<string, string[]>,
  cache: ReturnType<typeof nativePhotoCache>, transport: typeof fetch | undefined,
  { maxUntil, groups, downscale = windowsDownscale, attemptTimeout = AVATAR_TIMEOUT }:
    { maxUntil: number; groups: ReadonlyMap<string, string>; downscale?: Downscale; attemptTimeout?: number }) {
  const deadline = Math.min(Date.now() + DOWNLOAD_WINDOW, maxUntil);
  const requested = new Map<string, Promise<string | null>>();
  const attempts: AvatarAttempt[] = [];
  const saved = new Map<string, string>(), savedGroups = new Map<string, string>();
  type Pending = { kind: AvatarAttempt['kind']; id: string; urls: string[]; into: Map<string, string> };
  const people = [...members].sort().flatMap((id): Pending[] => {
    const urls = candidates.get(id);
    return urls ? [{ kind: 'person', id, urls, into: saved }] : [];
  });
  const groupPhotos = [...groups].map(([id, url]): Pending => ({ kind: 'group', id, urls: [url], into: savedGroups }));
  const download = async (url: string, kind: AvatarAttempt['kind'], id: string, currentTransport: typeof fetch) => {
    const legacy = LEGACY_AVATAR.test(url);
    let fetched: Fetched | null = null, count = 0;
    // One retry for transient failures (timeouts, network errors, 429/5xx), never for legacy URLs.
    while (count < (legacy ? 1 : 2) && (fetched === null || 'transient' in fetched && fetched.transient)) {
      const timeout = Math.min(attemptTimeout, deadline - Date.now());
      if (timeout <= 0) break;
      count++;
      fetched = await fetchAvatar(url, currentTransport, timeout);
    }
    if (fetched === null) return null;
    const entry: AvatarAttempt = { kind, id, outcome: 'saved', attempts: count, ...(legacy && { legacy: true as const }) };
    attempts.push(entry);
    if ('outcome' in fetched) {
      entry.outcome = fetched.outcome;
      if (fetched.httpStatus !== undefined) entry.httpStatus = fetched.httpStatus;
      return null;
    }
    const stored = await portrait(fetched.bytes, fetched.ext, downscale);
    if (stored.downscaled) entry.downscaled = true;
    const file = cache.save(stored.bytes);
    // The cache refuses files over its per-file limit, or any file once its count or total budget is spent.
    if (!file) entry.outcome = stored.bytes.length > MAX_NATIVE_PHOTO_BYTES ? 'too_large' : 'cache_full';
    return file;
  };
  for (const pending of [people, groupPhotos]) {
    for (let offset = 0; offset < pending.length; offset += 8) {
      if (!transport || Date.now() >= deadline || cache.files.size >= MAX_NATIVE_PHOTOS) break;
      await Promise.all(pending.slice(offset, offset + 8).map(async ({ kind, id, urls, into }) => {
        for (const url of urls) {
          if (Date.now() >= deadline) break;
          let result = requested.get(url);
          if (!result) {
            if (requested.size >= MAX_NATIVE_PHOTOS) continue;
            result = download(url, kind, id, transport);
            requested.set(url, result);
          }
          const file = await result;
          if (file) { into.set(id, file); break; }
        }
      }));
    }
  }
  attempts.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id) ||
    AVATAR_OUTCOMES.indexOf(a.outcome) - AVATAR_OUTCOMES.indexOf(b.outcome));
  const urlOutcomes = Object.fromEntries(AVATAR_OUTCOMES.map(outcome =>
    [outcome, attempts.filter(entry => entry.outcome === outcome).length])) as Record<AvatarOutcome, number>;
  return { saved, savedGroups, attempts, coverage: { eligiblePeople: members.size, withAvatarReference: people.length,
    downloadsAttempted: attempts.length, saved: saved.size, missing: members.size - saved.size, urlOutcomes,
    retried: attempts.filter(entry => entry.attempts > 1).length,
    downscaled: attempts.filter(entry => entry.downscaled).length,
    legacyUrls: attempts.filter(entry => entry.legacy).length } };
}
