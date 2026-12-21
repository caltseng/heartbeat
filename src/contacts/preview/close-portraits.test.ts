import assert from 'node:assert/strict';
import test from 'node:test';
import { groupMeRoster, planPortraitCalls } from './close-portraits.ts';
import { mergeGooglePortraitFill } from '../sources/close-portrait-assets.ts';
import type { GooglePhotoSet } from '../sources/google-photos.ts';

test('closest rings consume the cap before later rings, counting batches and images', () => {
  const contacts = Array.from({ length: 22 }, (_, index) => ({
    google: { id: `people/fixture${index}`, addresses: new Set<string>() }
  }));
  const group = { groupme: { id: '12', url: 'https://i.groupme.com/fixture' } };
  const rings = [contacts, [group]];
  const short = planPortraitCalls(rings, 22);
  assert.deepEqual(short.plan.map(ring => ring.length), [20, 0], 'a later ring cannot use the closer ring budget');
  assert.equal(short.estimatedCalls, 21);
  const tight = planPortraitCalls(rings, 23);
  assert.deepEqual(tight.plan.map(ring => ring.length), [21, 0]);
  assert.deepEqual([tight.apiCalls, tight.images, tight.estimatedCalls], [2, 21, 23]);
  const enough = planPortraitCalls(rings, 25);
  assert.deepEqual(enough.plan.map(ring => ring.length), [22, 1]);
  assert.deepEqual([enough.apiCalls, enough.images, enough.estimatedCalls], [2, 23, 25]);
});

test('saved GroupMe rosters exclude the group portrait and URLs shared by distinct users', () => {
  const url = (suffix: string) => `https://i.groupme.com/${suffix}`;
  const roster = groupMeRoster({ response: { image_url: 'http://i.groupme.com/group', members: [
    { user_id: '11', image_url: url('group') },
    { user_id: '12', image_url: url('shared') },
    { user_id: '13', image_url: url('shared') },
    { user_id: '14', image_url: url('unique') },
    { user_id: '15', image_url: '' },
    { user_id: '16', image_url: url('default-avatar.png') },
    { user_id: '17', image_url: url('a1b2') }
  ] } }, [['18', [url('shared')]], ['19', [url('native-account')]], ['20', [url('group')]]]);
  assert.deepEqual([...roster].map(([id, urls]) => [id, [...urls]]), [
    ['19', [url('native-account')]], ['14', [url('unique')]]
  ]);
});

test('a portrait fill cannot overwrite an existing People account or discard its asset', () => {
  const photo = (file: string) => ({ key: file, file, bytes: Buffer.from(file), digest: file });
  const row = (id: string, file: string): GooglePhotoSet['connections'][number] =>
    ({ resourceName: `people/${id}`, addresses: [], photo: photo(file) });
  const bundle = (inputDigest: string, connections: GooglePhotoSet['connections']): GooglePhotoSet =>
    ({ inputDigest, observedAt: '2026-01-01T00:00:00Z', connections, saved: connections.length, skippedDefault: 0 });
  const existing = bundle('base', [row('same', 'original')]);
  const overlay = bundle('fill', [row('same', 'replacement'), row('new', 'addition')]);
  const merged = mergeGooglePortraitFill(existing, overlay);
  assert.deepEqual(merged.connections.map(connection => connection.photo.file), ['original', 'addition']);
  assert.equal(merged.saved, 2);
  assert.equal(existing.connections.length, 1);
});
