import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { PNG_SIGNATURE } from '../core/lib.ts';
import type { ConnectionModel } from '../model/connection-types.ts';
import { connectionPhotoURLs } from './connection-network.ts';
import { MIN_THUMBNAIL_SOURCE_BYTES, photoThumbnails, windowsThumbnails } from './photo-thumbnails.ts';

const name = (letter: string, ext = 'png') => `profile-photo-${letter.repeat(64)}.${ext}`;

test('large saved photos get 96 px and 192 px thumbnails; small or unreadable ones keep the original', () => {
  const big = Buffer.alloc(MIN_THUMBNAIL_SOURCE_BYTES, 1), batches: number[] = [];
  const photos = [{ file: name('a'), bytes: big }, { file: name('b', 'jpg'), bytes: big },
    { file: name('c'), bytes: Buffer.alloc(MIN_THUMBNAIL_SOURCE_BYTES - 1) }, { file: name('d', 'webp'), bytes: big }];
  const thumbnails = photoThumbnails(photos, sources => {
    batches.push(sources.length);
    return sources.map((_, i) => i === 1 ? null : [Buffer.from('small'), Buffer.from('large')] as const);
  });
  assert.deepEqual(batches, [3]);
  assert.deepEqual([...thumbnails.keys()], [name('a'), name('d', 'webp')]);
  assert.deepEqual(thumbnails.get(name('d', 'webp')), { small: { file: `profile-photo-${'d'.repeat(64)}.96.jpg`, bytes: Buffer.from('small') },
    large: { file: `profile-photo-${'d'.repeat(64)}.192.jpg`, bytes: Buffer.from('large') } });

  const model = { linkedPhotos: photos, photoThumbnails: thumbnails } as unknown as ConnectionModel;
  const local = connectionPhotoURLs(model, true), inline = connectionPhotoURLs(model);
  assert.equal(local.get(name('a')), `photos/profile-photo-${'a'.repeat(64)}.96.jpg`);
  assert.equal(local.get(name('b', 'jpg')), `photos/${name('b', 'jpg')}`);
  assert.equal(inline.get(name('a')), `data:image/jpeg;base64,${Buffer.from('small').toString('base64')}`);
});

function noisyPng(width: number, height: number) {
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
  let seed = 7;
  for (let index = 0; index < rows.length; index++) if (index % stride) rows[index] = (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24;
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

function jpegSize(bytes: Buffer) {
  for (let at = 2; at < bytes.length;) {
    const marker = bytes[at + 1], length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xc2) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    at += 2 + length;
  }
  return null;
}

test('Windows imaging makes square JPEG thumbnails in memory', {
  skip: process.platform !== 'win32' ? 'Windows imaging only' : false, timeout: 240_000
}, () => {
  const [pair, broken] = windowsThumbnails([noisyPng(900, 600), Buffer.from('not an image')]);
  assert.equal(broken, null);
  assert.ok(pair);
  assert.deepEqual(pair.map(bytes => [bytes[0], bytes[1]]), [[255, 216], [255, 216]]);
  assert.deepEqual(pair.map(jpegSize), [[96, 96], [192, 192]]);
});
