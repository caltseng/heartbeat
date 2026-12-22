import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { hash } from '../core/lib.ts';
import { tempFolder } from '../dev/fixtures.ts';
import { fixtureZip } from '../dev/meta-zip-fixture.ts';
import { META_ZIP_LIMITS, scanMetaArchive, type MetaZipLimits } from './native-meta-zip.ts';

function fixture(t: TestContext) {
  const file = path.join(tempFolder(t, 'heartbeat-zip-reader-'), 'fixture.zip');
  const records: unknown[] = [];
  return { records, scan(bytes: Buffer, limits: MetaZipLimits = META_ZIP_LIMITS,
    budget?: Parameters<typeof scanMetaArchive>[1]['budget']) {
    fs.writeFileSync(file, bytes);
    return scanMetaArchive({ dataClass: 'synthetic' }, { profile: null, file, digest: hash(bytes), budget }, limits,
      name => name.startsWith('selected/'), (name, value) => records.push([name, value]));
  } };
}

test('shares the selected expansion limit across archive parts', async t => {
  const { scan, records } = fixture(t);
  const limits = { ...META_ZIP_LIMITS, expanded: 4, countUnselected: false };
  const budget = { expanded: limits.expanded };
  await scan(fixtureZip([
    { name: 'selected/one.json', data: '[1]' },
    { name: 'media/skip.jpg', data: 'unread' }
  ]), limits, budget);
  await assert.rejects(scan(fixtureZip([{ name: 'selected/two.json', data: '[2]' }]), limits, budget),
    { code: 'native_meta_expansion_limit' });
  assert.deepEqual(records, [['selected/one.json', [1]]]);
});

test('reads ZIP64 stored and deflate entries, both data descriptor forms and a commented footer', async t => {
  const { scan, records } = fixture(t);
  const result = await scan(fixtureZip([
    { name: 'selected/stored.json', data: '[1]', zip64: true },
    { name: 'selected/deflate.json', data: '[2]', zip64: true, deflate: true, descriptor: 'signed' },
    { name: 'selected/unsigned.json', data: '[3]', descriptor: 'unsigned' },
    { name: 'media/skip.jpg', data: 'unread', crc: 0 },
    { name: 'other.json', data: 'not read as JSON' }
  ], { zip64: true, comment: 'Synthetic ZIP64 footer' }));
  assert.deepEqual(records, [['selected/stored.json', [1]], ['selected/deflate.json', [2]], ['selected/unsigned.json', [3]]]);
  assert.deepEqual(result, { skippedJson: 1 });
});

test('reads Messenger-style deflate entries with locally flagged classic and ZIP64 descriptors', async t => {
  const { scan, records } = fixture(t);
  await scan(fixtureZip([
    { name: 'selected/signed.json', data: '[1]', deflate: true, flags: 0x0002, centralFlags: 0x0002, descriptor: 'signed' },
    { name: 'selected/unsigned.json', data: '[2]', deflate: true, flags: 0x0004, centralFlags: 0x0002, descriptor: 'unsigned' },
    { name: 'selected/wide-signed.json', data: '[3]', deflate: true, centralFlags: 0x800, descriptor: 'signed', zip64: true },
    { name: 'selected/wide-unsigned.json', data: '[4]', deflate: true, centralFlags: 0x800, descriptor: 'unsigned', zip64: true }
  ]));
  assert.deepEqual(records, [
    ['selected/signed.json', [1]], ['selected/unsigned.json', [2]],
    ['selected/wide-signed.json', [3]], ['selected/wide-unsigned.json', [4]]
  ]);
});

test('reads a descriptor flagged only by the central directory', async t => {
  const { scan, records } = fixture(t);
  const archive = fixtureZip([{ name: 'selected/one.json', data: '[]', deflate: true, descriptor: 'signed' }]);
  archive.writeUInt16LE(0x800, 6);
  await scan(archive);
  assert.deepEqual(records, [['selected/one.json', []]]);
});

test('reads a classic directory containing exactly 65,535 entries', async t => {
  const { scan, records } = fixture(t);
  const archive = fixtureZip(Array.from({ length: 65_535 }, (_, i) => i === 65_534
    ? { name: 'selected/last.json', data: '[42]' } : { name: `media/${i}.jpg` }));
  await scan(archive, { ...META_ZIP_LIMITS, entries: 65_535 });
  assert.deepEqual(records, [['selected/last.json', [42]]]);
});

test('reads ZIP64 disk sentinels and both descriptor widths for offset-only entries', async t => {
  const { scan, records } = fixture(t);
  const archive = fixtureZip([
    { name: 'selected/short.json', data: '[1]', zip64: 'offset', descriptor: 'unsigned' },
    { name: 'selected/wide.json', data: '[2]', zip64: 'offset', descriptor: 'signed', descriptor64: true }
  ], { zip64: true });
  archive.writeUInt32LE(0xffffffff, archive.length - 22 + 4);
  await scan(archive);
  assert.deepEqual(records, [['selected/short.json', [1]], ['selected/wide.json', [2]]]);

  const multiDisk = Buffer.from(archive);
  multiDisk.writeUInt32LE(1, multiDisk.length - 22 - 20 - 56 + 16);
  await assert.rejects(scan(multiDisk), { code: 'native_meta_invalid_archive' });
});

test('refuses inconsistent headers, overlapping entries and truncated or misaddressed directories before reading shards', async t => {
  const { scan, records } = fixture(t);
  const archive = fixtureZip([{ name: 'selected/first.json', data: '[]' }, { name: 'media/skip.jpg', data: 'unread' }]);
  const footer = archive.length - 22, central = archive.readUInt32LE(footer + 16);
  const badLocalSize = Buffer.from(archive);
  badLocalSize.writeUInt32LE(3, 22);
  const conflictingName = Buffer.from(archive);
  conflictingName[30] = 0x58;
  const overlap = Buffer.from(archive);
  overlap.writeUInt32LE(3, 18);
  overlap.writeUInt32LE(3, 22);
  overlap.writeUInt32LE(3, central + 20);
  overlap.writeUInt32LE(3, central + 24);
  const badDirectory = Buffer.from(archive);
  badDirectory.writeUInt32LE(central - 1, footer + 16);
  const badZip64 = fixtureZip([{ name: 'selected/one.json', data: '{}', zip64: true }], { zip64: true });
  badZip64.writeBigUInt64LE(1n << 53n, badZip64.length - 22 - 20 + 8);
  for (const [bytes, code] of [[badLocalSize, 'native_meta_entry_header'], [conflictingName, 'native_meta_entry_header'],
    [overlap, 'native_meta_entry_header'], [badDirectory, 'native_meta_invalid_archive'],
    [badZip64, 'native_meta_invalid_archive'], [archive.subarray(0, -1), 'native_meta_invalid_archive']] as const) {
    await assert.rejects(scan(bytes), { code });
    assert.deepEqual(records, []);
  }

  for (const bit of [0x2, 0x4]) {
    const conflictingFlags = Buffer.from(archive);
    conflictingFlags.writeUInt16LE(0x800 ^ bit, 6);
    await assert.rejects(scan(conflictingFlags), { code: 'native_meta_entry_header' });
    assert.deepEqual(records, []);
  }
});

test('refuses malformed descriptors, unused compressed bytes and expansions beyond the declared size', async t => {
  const { scan, records } = fixture(t);
  const badDescriptor = fixtureZip([{ name: 'selected/one.json', data: '{}', deflate: true, descriptor: 'signed' }]);
  const central = badDescriptor.readUInt32LE(badDescriptor.length - 6);
  badDescriptor.writeUInt32LE(99, central - 4);
  const badLocalOnlyDescriptor = Buffer.from(badDescriptor);
  badLocalOnlyDescriptor.writeUInt16LE(0x800, central + 8);
  for (const [bytes, code] of [
    [badDescriptor, 'native_meta_entry_header'],
    [badLocalOnlyDescriptor, 'native_meta_entry_header'],
    [fixtureZip([{ name: 'selected/one.json', data: '{}', deflate: true, flags: 0x000a, centralFlags: 0x0002 }]),
      'native_meta_entry_header'],
    [fixtureZip([{ name: 'selected/one.json', data: '{}', deflate: true, centralFlags: 0x800, descriptor: 'signed', crc: 0 }]),
      'native_meta_entry_integrity'],
    [fixtureZip([{ name: 'selected/one.json', data: '{}', deflate: true, padding: Buffer.of(0) }]), 'native_meta_entry_integrity'],
    [fixtureZip([{ name: 'selected/one.json', data: '[1,2,3]', deflate: true, size: 2 }]), 'native_meta_entry_size']
  ] as const) {
    await assert.rejects(scan(bytes), { code });
    assert.deepEqual(records, []);
  }
});

test('refuses encryption, UTF-8 and unknown flag mismatches on otherwise valid deflate entries', async t => {
  const { scan, records } = fixture(t);
  for (const bit of [0x1, 0x10, 0x800]) {
    const archive = fixtureZip([{ name: 'selected/one.json', data: '{}', deflate: true,
      flags: 0x0002 | bit, centralFlags: 0x0002, descriptor: 'signed' }]);
    await assert.rejects(scan(archive), { code: 'native_meta_entry_header' });
    assert.deepEqual(records, []);
  }
});
