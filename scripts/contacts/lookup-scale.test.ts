import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { collect } from './collect.ts';
import { handoff, period } from './demo.ts';
import { review } from './identity-review.ts';
import { readCollection } from './collection-store.ts';
import { aggregate } from './aggregate.ts';
import { summary } from './summary.ts';
import { graphModel } from './graph.ts';
import { reconnection } from './reconnection.ts';

test('synthetic per-person lookup scale preserves reporting and reconnection evidence', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'heartbeat-lookup-scale-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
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
    mapping.history.at(-1).after = structuredClone(mapping.view);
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
