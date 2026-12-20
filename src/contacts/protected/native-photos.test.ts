import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { PNG_SIGNATURE } from '../core/lib.ts';
import { tempFolder } from '../dev/fixtures.ts';
import { nativePhotoCache } from '../sources/native-photo-assets.ts';
import { MAX_AVATAR_DOWNLOAD_BYTES, PORTRAIT_EDGE, saveGroupMeAvatars, windowsDownscale } from './native-photos.ts';

const jpeg = (size: number, fill = 1) => Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(size - 3, fill)]);
const png = (size: number, fill = 1) => Buffer.concat([PNG_SIGNATURE, Buffer.alloc(size - 8, fill)]);
const image = (bytes: Buffer, type: string, headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(bytes), { headers: { 'content-type': type, ...headers } });

function pngImage(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    let checksum = ~0;
    for (const byte of body) {
      checksum ^= byte;
      for (let bit = 0; bit < 8; bit++) checksum = checksum & 1 ? (checksum >>> 1) ^ 0xedb88320 : checksum >>> 1;
    }
    const crc = Buffer.alloc(4); crc.writeUInt32BE(~checksum >>> 0);
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const stride = width * 3 + 1, rows = Buffer.alloc(stride * height);
  for (let index = 0; index < rows.length; index++) if (index % stride) rows[index] = (index * 7919) % 251;
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

test('GroupMe photo downloads record a category per attempted URL, retry transient failures once and downscale large portraits', async t => {
  const folder = tempFolder(t, 'heartbeat-avatars-'), cache = nativePhotoCache(folder);
  const url = (name: string) => `https://i.groupme.com/600x600.jpeg.${name}`;
  const large = jpeg(700 * 1024), oneMegabyte = png(1024 * 1024), small = jpeg(256 * 1024, 2), shrunk = jpeg(40 * 1024, 3);
  const calls = new Map<string, number>();
  const routes: Record<string, (call: number, signal: AbortSignal) => Promise<Response> | Response> = {
    [url('0a')]: () => image(large, 'image/jpeg'),
    [url('0b')]: () => new Response(null, { status: 404 }),
    'https://i.groupme.com/0123abcd': () => new Response('<Error/>', { status: 403, headers: { 'content-type': 'application/xml' } }),
    [url('0c')]: () => image(jpeg(64), 'image/jpeg', { 'content-length': String(MAX_AVATAR_DOWNLOAD_BYTES + 1) }),
    [url('0d')]: (_, signal) => new Promise<Response>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    [url('0e')]: () => image(Buffer.from('<html></html>'), 'text/html'),
    [url('0f')]: call => { if (call === 1) throw new TypeError('fetch failed'); return image(small, 'image/jpeg'); },
    [url('10')]: () => { throw new TypeError('fetch failed'); },
    'https://i.groupme.com/abcdef01': () => { throw new TypeError('fetch failed'); },
    [url('11')]: () => image(oneMegabyte, 'image/png'),
    [url('12')]: call => call === 1 ? new Response(null, { status: 503 }) : image(png(2048, 4), 'image/png')
  };
  const transport = (async (input: string | URL | Request, options?: RequestInit) => {
    const key = String(input), call = (calls.get(key) ?? 0) + 1;
    calls.set(key, call);
    return routes[key](call, options!.signal!);
  }) as typeof fetch;
  const people = ['0a', '0b', 'legacy-403', '0c', '0d', '0e', '0f', '10', 'legacy-network', '11'];
  const candidates = new Map(people.map((id, index) => [`${index + 1}`,
    [id === 'legacy-403' ? 'https://i.groupme.com/0123abcd' : id === 'legacy-network' ? 'https://i.groupme.com/abcdef01' : url(id)]]));
  const downscaled: [number, string][] = [];
  const result = await saveGroupMeAvatars(new Set(candidates.keys()), candidates, cache, transport, {
    maxUntil: Infinity, attemptTimeout: 50, groups: new Map([['g1', url('12')]]),
    downscale: async (bytes, format) => {
      downscaled.push([bytes.length, format]);
      return format === 'jpg' ? shrunk : null;
    }
  });
  assert.deepEqual(result.attempts, [
    { kind: 'group', id: 'g1', outcome: 'saved', attempts: 2 },
    { kind: 'person', id: '1', outcome: 'saved', attempts: 1, downscaled: true },
    { kind: 'person', id: '10', outcome: 'saved', attempts: 1 },
    { kind: 'person', id: '2', outcome: 'unavailable', attempts: 1, httpStatus: 404 },
    { kind: 'person', id: '3', outcome: 'unavailable', attempts: 1, httpStatus: 403, legacy: true },
    { kind: 'person', id: '4', outcome: 'too_large', attempts: 1, httpStatus: 200 },
    { kind: 'person', id: '5', outcome: 'timeout', attempts: 2 },
    { kind: 'person', id: '6', outcome: 'wrong_type', attempts: 1, httpStatus: 200 },
    { kind: 'person', id: '7', outcome: 'saved', attempts: 2 },
    { kind: 'person', id: '8', outcome: 'network_error', attempts: 2 },
    { kind: 'person', id: '9', outcome: 'network_error', attempts: 1, legacy: true }
  ]);
  assert.deepEqual(result.coverage, { eligiblePeople: 10, withAvatarReference: 10, downloadsAttempted: 11, saved: 3, missing: 7,
    urlOutcomes: { saved: 4, unavailable: 2, too_large: 1, timeout: 1, wrong_type: 1, network_error: 2, cache_full: 0 },
    retried: 4, downscaled: 1, legacyUrls: 2 });
  // Large JPEGs are downscaled; a 1 MB PNG whose downscale fails keeps its original bytes instead of being skipped.
  assert.deepEqual(downscaled.sort(([a], [b]) => a - b), [[large.length, 'jpg'], [oneMegabyte.length, 'png']]);
  assert.deepEqual(fs.readFileSync(path.join(folder, result.saved.get('1')!)), shrunk);
  assert.deepEqual(fs.readFileSync(path.join(folder, result.saved.get('10')!)), oneMegabyte);
  assert.equal(calls.get('https://i.groupme.com/0123abcd'), 1);
  assert.equal(calls.get('https://i.groupme.com/abcdef01'), 1);
  assert.equal(calls.get(url('0e')), 1);
});

// Hosted Windows shards run this beside Edge-based test files; a cold PowerShell/WPF start there can outlast the
// 30s production budget (which then keeps the original photo), so the test checks imaging correctness with headroom.
const IMAGING_TEST_TIMEOUT = 120_000;

test('Windows imaging downscales an oversized synthetic portrait in memory', {
  skip: process.platform !== 'win32' ? 'Windows imaging only' : false, timeout: 4 * IMAGING_TEST_TIMEOUT
}, async () => {
  const source = pngImage(900, 600);
  const asPng = await windowsDownscale(source, 'png', IMAGING_TEST_TIMEOUT);
  assert.ok(asPng && asPng.subarray(0, 8).equals(PNG_SIGNATURE));
  assert.deepEqual([asPng.readUInt32BE(16), asPng.readUInt32BE(20)], [PORTRAIT_EDGE, Math.round(600 * PORTRAIT_EDGE / 900)]);
  const asJpeg = await windowsDownscale(source, 'jpg', IMAGING_TEST_TIMEOUT);
  assert.ok(asJpeg && asJpeg[0] === 255 && asJpeg[1] === 216);
  assert.equal(await windowsDownscale(Buffer.from('not an image'), 'jpg', IMAGING_TEST_TIMEOUT), null);
});
