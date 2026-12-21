import { tempFolder } from './fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { collect } from '../review/collect.ts';
import { handoff, period } from './demo.ts';
import { review } from '../review/identity-review.ts';
import { readCollection } from '../core/collection-store.ts';
import { aggregate } from '../reports/aggregate.ts';
import { summary } from '../reports/summary.ts';
import { graphModel } from '../reports/graph.ts';
import { reconnection } from '../reports/reconnection.ts';
import { connectionModel } from '../model/connection-graph.ts';
import type { GooglePhotoSet } from '../sources/google-photos.ts';
import type { GmailSource } from '../sources/gmail-metadata.ts';

test('synthetic Google photo matching builds 3,000 graph nodes in under one second', t => {
  const size = 3000, photoCount = 100, observedAt = '2026-11-27T12:00:00Z', account = 'owner@example.invalid';
  const email = (i: number) => `peer-${i}@example.invalid`;
  const phone = (i: number) => `+1202555${String(i).padStart(4, '0')}`;
  const contacts = Array.from({ length: size }, (_, i) => ({
    displayName: `Synthetic ${i}`, addresses: [
      { type: 'email', value: email(i < size / 2 ? i : i + size) }, { type: 'phone', value: phone(i) }
    ]
  }));
  const gmail: GmailSource = {
    account, coverage: { start: '2026-11-01T00:00:00Z', end: observedAt, completeness: 'partial', basis: 'synthetic fixture' },
    observations: Array.from({ length: size }, (_, i): GmailSource['observations'][number] => ({
      timestamp: observedAt, direction: 'sent', from: account, to: [email(i)], cc: []
    }))
  };
  const googlePhotos: GooglePhotoSet = {
    inputDigest: 'synthetic', observedAt, saved: photoCount, skippedDefault: 0,
    connections: Array.from({ length: photoCount }, (_, i) => ({
      resourceName: `people/${i}`, addresses: [{ type: 'phone', value: phone(i), profileSourceId: String(i) }],
      photo: { key: `people/${i}`, file: `photo-${i}.png`, digest: `synthetic-${i}`, bytes: Buffer.alloc(0), profileSourceId: String(i) }
    }))
  };
  const start = performance.now();
  const model = connectionModel({ observations: null, contacts, gmail, googlePhotos, timeZone: 'UTC' });
  const elapsed = performance.now() - start;
  t.diagnostic(`${size} saved contacts, ${model.nodes.length} nodes, ${model.linkedPhotos.length} photos: ${elapsed.toFixed(1)} ms`);
  assert.equal(model.nodes.length, size);
  assert.equal(model.linkedPhotos.length, photoCount);
  assert.ok(elapsed < 1000, `Google photo graph took ${elapsed.toFixed(1)} ms`);
});

test('synthetic per-person lookup scale preserves reporting and reconnection evidence', t => {
  const folder = tempFolder(t, 'heartbeat-lookup-scale-');
  for (const size of [1000, 2000]) {
    const dir = path.join(folder, String(size));
    fs.mkdirSync(dir);
    const input = handoff('email', 'email');
    const page = input.pages[0];
    page.identities = [page.identities[0], ...Array.from({ length: size }, (_, i) => ({
      id: `peer-${i}`, idKind: 'local', isSelf: false, displayName: `Synthetic ${i}`
    }))];
    page.threads = Array.from({ length: size }, (_, i) => ({
      id: `thread-${i}`, idKind: 'local', kind: 'direct'
    }));
    page.memberships = page.threads.flatMap((thread, i) => [
      { threadId: thread.id, identityId: 'self' }, { threadId: thread.id, identityId: `peer-${i}` }
    ]);
    page.events = page.threads.flatMap((thread, i) => [0, 1].map(direction => ({
      id: `message-${i}-${direction}`, idKind: 'local', eventType: 'message',
      threadId: thread.id, senderId: direction ? 'self' : `peer-${i}`,
      timestamp: `2026-11-${direction ? '23' : '22'}T12:00:00Z`, channel: 'email',
      recipients: [{ identityId: direction ? `peer-${i}` : 'self', role: 'to' }],
      classification: 'interpersonal'
    })));
    fs.writeFileSync(path.join(dir, 'input.json'), JSON.stringify(input));
    const collectionFile = collect({ schemaVersion: 1, dataClass: 'synthetic', period,
      output: 'store', sources: [{ source: 'email', account: input.account,
        connector: input.connector, mode: 'metadata-import', input: 'input.json' }] }, dir).file;
    const request = { schemaVersion: 1, dataClass: 'synthetic', collection: collectionFile,
      output: 'mapping', reason: 'Synthetic scale mapping' };
    const inspected = review(request, dir, true);
    review({ ...request, expectedRevision: inspected.revision,
      collectionDigest: inspected.collectionDigest, operations: [] }, dir);
    const mappingFile = path.join(dir, 'mapping', 'identity-review.json');
    const mapping = JSON.parse(fs.readFileSync(mappingFile, 'utf8'));
    const selfId = mapping.view.assignments[JSON.stringify(['email', input.account, 'identity', 'self'])];
    const personIds = Object.keys(mapping.view.people).filter(id => id !== selfId);
    mapping.view.households = Object.fromEntries(personIds.map((id, i) => [
      `household-${i}`, { label: `Synthetic ${i}`, people: [id] }
    ]));
    fs.writeFileSync(mappingFile, JSON.stringify(mapping));
    const collection = readCollection(collectionFile);
    const options = { collectionDigest: collection.digest, identityMappingRevision: mapping.revision, period };
    const timed = <T>(fn: () => T) => {
      const start = performance.now();
      const value = fn();
      return { value, ms: performance.now() - start };
    };
    // Warm both paths, then compare medians on the identical snapshot.
    aggregate(collection.value, mapping, options);
    summary(collection.value, mapping, options);
    const aggregateTimes = [], summaryTimes = [];
    for (let run = 0; run < 3; run++) {
      aggregateTimes.push(timed(() => aggregate(collection.value, mapping, options)).ms);
      summaryTimes.push(timed(() => summary(collection.value, mapping, options)).ms);
    }
    const report = summary(collection.value, mapping, options);
    assert.equal(report.views.peopleTable.length, size);
    assert.equal(report.views.summary.metrics.messages.observed, size * 2);
    assert.equal(report.views.timeline.reduce((sum, day) => sum + day.messages.observed, 0), size * 2);
    for (const person of report.views.peopleTable) {
      const channel = person.perChannel.find(row => row.channel === 'email');
      assert.deepEqual([channel.direct.sent, channel.direct.received], [1, 1]);
      assert.deepEqual(channel.activeDates, ['2026-11-22', '2026-11-23']);
    }
    const graph = timed(() => graphModel(report));
    assert.ok(graph.value.people.every(person => person.threads.length === 1 &&
      person.threads[0].activities.length === 2 && person.threads[0].memberships.length === 1));
    const reconnect = timed(() => reconnection({ schemaVersion: 1, dataClass: 'synthetic',
      collection: collectionFile, mapping: 'mapping', curated: 'curated', prayer: 'prayer',
      output: 'reconnection', period, limit: size }, dir));
    assert.equal(reconnect.value.candidateCount, size);
    assert.ok(reconnect.value.recommendations.every(row => row.nextAction.type === 'existing_thread' &&
      row.nextAction.eventKeys.length === 2 && row.observedActivity.people.length === 1));
    const median = values => values.sort((a, b) => a - b)[1];
    console.log(JSON.stringify({ people: size, events: size * 2,
      aggregateMs: median(aggregateTimes), summaryMs: median(summaryTimes),
      graphMs: graph.ms, reconnectionMs: reconnect.ms }));
  }
});
