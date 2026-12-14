import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli as invokeCLI, tempFolder } from '../dev/fixtures.ts';
import { handoff, period } from '../dev/demo.ts';
import { persistGuarded, publishImmutable, readJSONValue } from '../core/lib.ts';
import { planRecurring, prepareRecurringSave, recurringPlan, recurringScopeDigest,
  saveRecurringRun as blockedSaveRecurringRun, validateRecurringConfig, validateRecurringState } from './recurring-retrieval.ts';
import type { RecurringConfig, RecurringPlan, RecurringSourceResult, SourceScope } from './recurring-retrieval.ts';

const now = new Date(Date.parse(period.asOf)).toISOString();
const expiresAt = '2027-01-01T00:00:00.000Z';
const fields = ['identities.id', 'identities.idKind', 'identities.isSelf',
  'threads.id', 'threads.idKind', 'threads.kind', 'memberships.threadId', 'memberships.identityId',
  'events.id', 'events.idKind', 'events.eventType', 'events.threadId', 'events.senderId',
  'events.timestamp', 'events.channel', 'events.recipients', 'events.classification'];

function configFor(folder: string, accounts = ['fixture-account']): RecurringConfig {
  const outputRoot = path.join(folder, 'output');
  fs.mkdirSync(outputRoot);
  const sources: SourceScope[] = accounts.map(account => ({
    source: 'email', account, connector: 'gmail-metadata-v1', mode: 'interaction_delta',
    fields: [...fields], lookbackMs: 30 * 86400000, overlapMs: 86400000,
    budgets: { actions: 20, items: 200, durationMs: 30000 }
  }));
  const config: RecurringConfig = {
    schemaVersion: 1, dataClass: 'private', enabled: true,
    ownerApproval: { approvedAt: '2026-11-01T00:00:00.000Z', expiresAt, scopeDigest: '' },
    schedule: { cadence: 'weekly', timeZone: period.timeZone }, outputRoot, sources
  };
  config.ownerApproval.scopeDigest = recurringScopeDigest(config);
  return config;
}

function sourceResult(scope: SourceScope, planned: RecurringPlan['sources'][number], options: {
  overlap?: boolean; status?: RecurringSourceResult['status']; overBudget?: boolean;
} = {}): RecurringSourceResult {
  const retrievedAt = planned.end ?? now;
  const metadata = handoff('email', 'email');
  metadata.dataClass = 'private';
  metadata.account = scope.account;
  metadata.connector = scope.connector;
  metadata.coverage.completeness = 'partial';
  metadata.coverage.basis = 'Synthetic provider omissions; bounded query only.';
  metadata.pages[0].identities.forEach(identity => { delete identity.displayName; });
  metadata.pages[0].events[0].id = 'provider-message-1';
  metadata.pages[0].events[0].idKind = 'provider';
  metadata.pages[0].retrievedAt = retrievedAt;
  if (options.overlap) metadata.pages[0].events = [];
  const itemCount = metadata.pages.reduce((total, page) =>
    total + page.identities.length + page.threads.length + page.memberships.length + page.events.length, 0);
  return {
    source: scope.source, account: scope.account, connector: scope.connector, mode: scope.mode,
    fields: [...scope.fields], status: options.status ?? 'partial',
    operation: options.status === 'requires_setup' ? null : 'gwscli.search_threads+get_thread',
    responseRefs: options.status === 'requires_setup' ? [] : ['synthetic-response-1'],
    retrievedAt: options.status === 'requires_setup' ? null : retrievedAt,
    gaps: options.status === 'requires_setup' ? ['Native sign-in required; no content read.'] :
      ['Provider omissions remain partial.'],
    handoff: options.status === 'requires_setup' ? null : metadata,
    requestedStart: planned.start, requestedEnd: planned.end,
    actionCount: options.status === 'requires_setup' ? 1 : (options.overBudget ? 21 : 2),
    itemCount: options.status === 'requires_setup' ? 0 : itemCount,
    durationMs: 10,
    observedProviderIds: options.status === 'requires_setup' ? [] : ['event:provider-message-1'],
    overlapProviderIds: options.overlap ? ['event:provider-message-1'] : [],
    checkpoint: options.status === 'requires_setup' ? null : {
      kind: 'provider-cursor', value: 'cursor-1', traversalComplete: !options.overBudget
    }
  };
}

function planFor(config: RecurringConfig, plannedAt: string, runId: string, state = {
  schemaVersion: 1 as const, sources: {}, appliedRuns: {}
}): RecurringPlan {
  return planRecurring(config, state, plannedAt, runId);
}

function writeRun(folder: string, run: object): string {
  const file = path.join(folder, 'run.private.json');
  fs.writeFileSync(file, JSON.stringify(run), { flag: 'w' });
  return file;
}

// Exercise the pure preparation and immutable publication against synthetic fixtures only.
function saveRecurringRun(configFile: string, runFile: string, at: string) {
  const config = validateRecurringConfig(readJSONValue(configFile), at);
  const run = readJSONValue(runFile);
  const stateFile = path.join(config.outputRoot, 'recurring-state.json');
  const state = fs.existsSync(stateFile) ? validateRecurringState(readJSONValue(stateFile)) :
    { schemaVersion: 2 as const, sources: {}, appliedRuns: {} };
  const prepared = prepareRecurringSave(config, run, state);
  const file = path.join(config.outputRoot, `recurring-run-${run.runId}.json`);
  if (prepared.idempotent) {
    assert.ok(fs.existsSync(file));
    return { file, exitCode: prepared.exitCode, idempotent: true };
  }
  publishImmutable(file, prepared.receipt, () => new Error('recurring_receipt_conflict'));
  persistGuarded(stateFile, prepared.next, () => new Error('unsafe_output'));
  return { file, exitCode: prepared.exitCode, idempotent: false };
}

test('recurring config requires a fresh scope-bound approval and finite safe scope', t => {
  const folder = tempFolder(t, 'heartbeat-recurring-config-');
  const config = configFor(folder);
  assert.doesNotThrow(() => validateRecurringConfig(config, now));
  assert.throws(() => validateRecurringConfig({ ...config, ownerApproval: undefined }, now));
  assert.throws(() => validateRecurringConfig({ ...config,
    ownerApproval: { ...config.ownerApproval, expiresAt: '2026-11-24T19:00:00.000Z' } }, now), /stale|not yet valid/i);
  assert.throws(() => validateRecurringConfig({ ...config, sources: [{
    ...config.sources[0], fields: ['events.body']
  }] }, now), /allowed metadata fields|digest/i);
  assert.throws(() => validateRecurringConfig({ ...config, sources: [{
    ...config.sources[0], budgets: { actions: 0, items: 10, durationMs: 10 }
  }] }, now), /finite positive/i);
  assert.notEqual(recurringScopeDigest({ ...config, schedule: { cadence: 'weekly', timeZone: 'UTC' } }), config.ownerApproval.scopeDigest);
});

test('partial source progress deduplicates exact provider IDs without advancing successful watermark', async t => {
  const folder = tempFolder(t, 'heartbeat-recurring-overlap-');
  const config = configFor(folder, ['fixture-account-a', 'fixture-account-b']);
  const configFile = path.join(folder, 'config.private.json');
  fs.writeFileSync(configFile, JSON.stringify(config));
  const runId = 'c0d95c18-4f11-4aa3-8a12-239b9c9b42ee';
  const firstPlan = planFor(config, now, runId);
  const firstSources = [
    sourceResult(config.sources[0], firstPlan.sources[0]),
    sourceResult(config.sources[1], firstPlan.sources[1], { status: 'requires_setup' })
  ];
  firstSources[0].observedProviderIds.push('event:provider-not-saved');
  const firstInput = {
    schemaVersion: 1, dataClass: 'private', runId, plannedAt: now,
    finishedAt: new Date(Date.parse(now) + 1000).toISOString(),
    authorizationDigest: config.ownerApproval.scopeDigest, planDigest: firstPlan.planDigest, sources: firstSources
  };
  const firstFile = writeRun(folder, firstInput);
  const firstSaved = saveRecurringRun(configFile, firstFile, now);
  assert.equal(firstSaved.exitCode, 2);
  const firstReceiptBytes = fs.readFileSync(firstSaved.file);
  const firstState = readJSONValue(path.join(config.outputRoot, 'recurring-state.json')) as {
    sources: Record<string, { successfulWatermark: string | null; providerCheckpoint: { kind: string; value: string } | null;
      seenProviderIds: Record<string, string> }>;
  };
  assert.equal(firstState.sources[Object.keys(firstState.sources)[0]].successfulWatermark, null);
  assert.deepEqual(firstSources[1].handoff, null);
  assert.equal(firstState.sources[Object.keys(firstState.sources)[0]].providerCheckpoint?.kind, 'provider-cursor');
  assert.equal(Object.keys(firstState.sources[Object.keys(firstState.sources)[0]].seenProviderIds).length, 1,
    'only provider IDs in the durable handoff enter the deduplication index');

  fs.unlinkSync(path.join(config.outputRoot, 'recurring-state.json'));
  const recovered = saveRecurringRun(configFile, firstFile, now);
  assert.equal(recovered.idempotent, false, 'a receipt published before a crash can complete its state commit on retry');
  assert.deepEqual(fs.readFileSync(recovered.file), firstReceiptBytes);
  const retry = saveRecurringRun(configFile, firstFile, now);
  assert.equal(retry.idempotent, true);
  const conflict = writeRun(folder, { ...firstInput, finishedAt: new Date(Date.parse(now) + 2000).toISOString() });
  assert.throws(() => saveRecurringRun(configFile, conflict, now), /reused with different input/i);

  const nextAt = new Date(Date.parse(now) + 7 * 86400000).toISOString();
  const nextPlan = planFor(config, nextAt, '6c0a4951-1282-48c8-82c8-b965b1d547fe', firstState as never);
  assert.equal(nextPlan.sources[0].historyGap, true);
  assert.equal(nextPlan.sources[0].checkpointKind, 'provider-cursor');
  assert.equal(nextPlan.sources[0].start, new Date(Date.parse(nextAt) - config.sources[0].lookbackMs).toISOString());
  const nextSources = [
    sourceResult(config.sources[0], nextPlan.sources[0], { overlap: true }),
    sourceResult(config.sources[1], nextPlan.sources[1], { status: 'requires_setup' })
  ];
  const nextInput = {
    schemaVersion: 1, dataClass: 'private', runId: nextPlan.runId, plannedAt: nextAt,
    finishedAt: new Date(Date.parse(nextAt) + 1000).toISOString(),
    authorizationDigest: config.ownerApproval.scopeDigest, planDigest: nextPlan.planDigest, sources: nextSources
  };
  const nextFile = writeRun(folder, nextInput);
  const nextSaved = saveRecurringRun(configFile, nextFile, nextAt);
  assert.equal(nextSaved.exitCode, 2);
  assert.deepEqual(fs.readFileSync(firstSaved.file), firstReceiptBytes, 'older source snapshots remain immutable');
  const receipt = readJSONValue(nextSaved.file) as { sources: Array<{ overlap: { deduplicatedProviderIds: number } }> };
  assert.equal(receipt.sources[0].overlap.deduplicatedProviderIds, 1);
  const finalState = readJSONValue(path.join(config.outputRoot, 'recurring-state.json')) as {
    sources: Record<string, { successfulWatermark: string | null; providerCheckpoint: { value: string } | null }>;
  };
  const sourceStates = Object.values(finalState.sources);
  assert.equal(sourceStates.filter(source => source.providerCheckpoint?.value === 'cursor-1').length, 1);
  assert.equal(sourceStates.every(source => source.successfulWatermark === null), true);
});

test('budget overruns are saved as partial and cannot advance a traversal checkpoint', t => {
  const folder = tempFolder(t, 'heartbeat-recurring-budget-');
  const config = configFor(folder);
  config.sources[0].budgets.actions = 1;
  config.ownerApproval.scopeDigest = recurringScopeDigest(config);
  const configFile = path.join(folder, 'config.private.json');
  fs.writeFileSync(configFile, JSON.stringify(config));
  const runId = '12b0918c-7253-4477-a19a-43f5e54ff684';
  const planned = planFor(config, now, runId);
  const run = {
    schemaVersion: 1, dataClass: 'private', runId, plannedAt: now,
    finishedAt: new Date(Date.parse(now) + 1000).toISOString(),
    authorizationDigest: config.ownerApproval.scopeDigest, planDigest: planned.planDigest,
    sources: [sourceResult(config.sources[0], planned.sources[0], { overBudget: true })]
  };
  const result = saveRecurringRun(configFile, writeRun(folder, run), now);
  assert.equal(result.exitCode, 2);
  const state = readJSONValue(path.join(config.outputRoot, 'recurring-state.json')) as {
    sources: Record<string, { successfulWatermark: string | null; providerCheckpoint: unknown }>;
  };
  const saved = Object.values(state.sources)[0];
  assert.equal(saved.successfulWatermark, null);
  assert.equal(saved.providerCheckpoint, null);
});

test('partial coverage cannot advance a bounded-window checkpoint', t => {
  const folder = tempFolder(t, 'heartbeat-recurring-partial-window-');
  const config = configFor(folder);
  const configFile = path.join(folder, 'config.private.json');
  fs.writeFileSync(configFile, JSON.stringify(config));
  const runId = 'c0d95c18-4f11-4aa3-8a12-239b9c9b42ee';
  const planned = planFor(config, now, runId);
  const partial = sourceResult(config.sources[0], planned.sources[0]);
  partial.checkpoint = { kind: 'window-end', value: planned.sources[0].end!, traversalComplete: true };
  const run = {
    schemaVersion: 1, dataClass: 'private', runId, plannedAt: now,
    finishedAt: new Date(Date.parse(now) + 1000).toISOString(),
    authorizationDigest: config.ownerApproval.scopeDigest, planDigest: planned.planDigest,
    sources: [partial]
  };
  assert.throws(() => saveRecurringRun(configFile, writeRun(folder, run), now), /fully traversed approved end bound/i);
  assert.equal(fs.existsSync(path.join(config.outputRoot, 'recurring-state.json')), false);
});

test('a changed metadata scope permits enrichment while retaining scope-specific dedup state', t => {
  const folder = tempFolder(t, 'heartbeat-recurring-scope-change-');
  const config = configFor(folder);
  const configFile = path.join(folder, 'config.private.json');
  fs.writeFileSync(configFile, JSON.stringify(config));
  const firstRunId = 'c0d95c18-4f11-4aa3-8a12-239b9c9b42ee';
  const firstPlan = planFor(config, now, firstRunId);
  const firstRun = {
    schemaVersion: 1, dataClass: 'private', runId: firstRunId, plannedAt: now,
    finishedAt: new Date(Date.parse(now) + 1000).toISOString(),
    authorizationDigest: config.ownerApproval.scopeDigest, planDigest: firstPlan.planDigest,
    sources: [sourceResult(config.sources[0], firstPlan.sources[0])]
  };
  saveRecurringRun(configFile, writeRun(folder, firstRun), now);
  const stateFile = path.join(config.outputRoot, 'recurring-state.json');
  const priorState = readJSONValue(stateFile) as {
    sources: Record<string, { seenProviderIds: Record<string, string>; successfulWatermark: string | null;
      providerCheckpoint: { kind: string; value: string } | null }>;
  };
  const previous = Object.values(priorState.sources)[0];
  assert.equal(previous.providerCheckpoint?.value, 'cursor-1');
  assert.equal(Object.keys(previous.seenProviderIds).length, 1);
  fs.writeFileSync(stateFile, JSON.stringify({
    ...priorState,
    schemaVersion: 1,
    sources: Object.fromEntries(Object.entries(priorState.sources).map(([key, source]) => [
      key, { ...source, seenProviderIds: Object.fromEntries(Object.entries(source.seenProviderIds)
        .map(([scopedId, seenAt]) => [scopedId.slice(65), seenAt])) }
    ]))
  }));

  const changed: RecurringConfig = {
    ...config, sources: [{ ...config.sources[0], fields: [...fields, 'events.targetId'] }]
  };
  changed.ownerApproval.scopeDigest = recurringScopeDigest(changed);
  fs.writeFileSync(configFile, JSON.stringify(changed));
  const nextAt = new Date(Date.parse(now) + 7 * 86400000).toISOString();
  const nextPlan = planFor(changed, nextAt, '6c0a4951-1282-48c8-82c8-b965b1d547fe', priorState as never);
  assert.equal(nextPlan.sources[0].historyGap, true);
  assert.equal(nextPlan.sources[0].checkpointKind, null);
  const nextSource = sourceResult(changed.sources[0], nextPlan.sources[0]);
  nextSource.checkpoint = null;
  const nextRun = {
    schemaVersion: 1, dataClass: 'private', runId: nextPlan.runId, plannedAt: nextAt,
    finishedAt: new Date(Date.parse(nextAt) + 1000).toISOString(),
    authorizationDigest: changed.ownerApproval.scopeDigest, planDigest: nextPlan.planDigest,
    sources: [nextSource]
  };
  const nextSaved = saveRecurringRun(configFile, writeRun(folder, nextRun), nextAt);
  assert.notEqual(nextSource.handoff, null, 'the same provider ID is retained under the changed metadata scope');
  const nextReceipt = readJSONValue(nextSaved.file) as {
    sources: Array<{ overlap: { comparedIds: number; deduplicatedProviderIds: number } }>;
  };
  assert.equal(nextReceipt.sources[0].overlap.comparedIds, 0);
  assert.equal(nextReceipt.sources[0].overlap.deduplicatedProviderIds, 0);
  const finalState = readJSONValue(stateFile) as {
    schemaVersion: number;
    sources: Record<string, { seenProviderIds: Record<string, string>; successfulWatermark: string | null;
      providerCheckpoint: unknown }>;
  };
  assert.equal(finalState.schemaVersion, 2);
  const current = Object.values(finalState.sources)[0];
  assert.equal(current.successfulWatermark, null);
  assert.equal(current.providerCheckpoint, null);
  assert.equal(Object.keys(current.seenProviderIds).length, 2,
    'provider IDs remain deduplicated independently for each metadata scope');
});

test('a source blocked on authentication cannot report observations', t => {
  const folder = tempFolder(t, 'heartbeat-recurring-auth-');
  const config = configFor(folder);
  const configFile = path.join(folder, 'config.private.json');
  fs.writeFileSync(configFile, JSON.stringify(config));
  const runId = '12b0918c-7253-4477-a19a-43f5e54ff684';
  const planned = planFor(config, now, runId);
  const blocked = sourceResult(config.sources[0], planned.sources[0], { status: 'requires_setup' });
  blocked.observedProviderIds = ['event:unexpected-provider-id'];
  const run = {
    schemaVersion: 1, dataClass: 'private', runId, plannedAt: now,
    finishedAt: new Date(Date.parse(now) + 1000).toISOString(),
    authorizationDigest: config.ownerApproval.scopeDigest, planDigest: planned.planDigest,
    sources: [blocked]
  };
  assert.throws(() => saveRecurringRun(configFile, writeRun(folder, run), now),
    /cannot report observations or checkpoints/i);
  assert.equal(fs.existsSync(path.join(config.outputRoot, 'recurring-state.json')), false);
});

test('recurring storage entry points fail before reading private paths', async t => {
  const folder = tempFolder(t, 'heartbeat-recurring-cli-');
  const config = configFor(folder, ['private-account-alias']);
  const configFile = path.join(folder, 'config.private.json');
  const missingRun = path.join(folder, 'missing-run.json');
  assert.doesNotThrow(() => validateRecurringConfig({ ...config, outputRoot: path.join(folder, 'missing') }, now, false));
  const unexpectedIO = () => { throw new Error('unexpected filesystem access'); };
  const spies = [
    t.mock.method(fs, 'readFileSync', unexpectedIO), t.mock.method(fs, 'statSync', unexpectedIO),
    t.mock.method(fs, 'realpathSync', unexpectedIO), t.mock.method(fs, 'existsSync', unexpectedIO),
    t.mock.method(fs, 'lstatSync', unexpectedIO), t.mock.method(fs, 'openSync', unexpectedIO)
  ];
  assert.throws(() => recurringPlan(configFile, now), /recurring_storage_unverified/);
  assert.throws(() => blockedSaveRecurringRun(configFile, missingRun, now), /recurring_storage_unverified/);
  for (const spy of spies) assert.equal(spy.mock.callCount(), 0);
  t.mock.restoreAll();
  for (const args of [['--plan', configFile], ['--scope-digest', configFile],
    ['--save', configFile, '--input', missingRun]]) {
    const child = await invokeCLI(path.join(__dirname, 'recurring-retrieval.ts'), args);
    assert.equal(child.status, 1, child.stderr);
    assert.match(child.stderr, /recurring_storage_unverified/);
    assert.equal(child.stdout, '');
    assert.equal(child.stderr.includes('private-account-alias'), false);
  }
  assert.deepEqual(fs.readdirSync(config.outputRoot), []);
});
