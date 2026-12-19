import test from 'node:test';
import assert from 'node:assert/strict';
import { createTriageSyncController, TRIAGE_SYNC_SCRIPT, type SyncEnvironment, type SyncPause, type SyncResult } from './triage-sync-client.ts';

// A fake helper and fake timers: no network and no real Sheet.
function harness(options: { token?: string | null; status?: () => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  post?: (body: { changes: { contactId: string }[] }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  drafts?: string[]; max?: number; pause?: { value: SyncPause } } = {}) {
  const tasks: { task: () => void; ms: number }[] = [], banners: string[] = [], statuses: string[] = [], settled: SyncResult[][] = [];
  const requests: string[] = [];
  let drafts = options.drafts ?? ['contact-a'];
  const reply = (value: unknown, status = 200) => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(value) });
  const env: SyncEnvironment = {
    fetch: (url, init) => {
      requests.push(init.method + ' ' + url.slice(url.lastIndexOf('/v1')));
      assert.equal(url.startsWith('http://127.0.0.1:47613/v1/'), true);
      if (url.endsWith('/status')) return options.status ? options.status() :
        reply({ kind: 'heartbeat-triage-sync', spreadsheetId: 'sheet', selectedTab: 'tab', writes: true });
      const body = JSON.parse(init.body);
      return options.post ? options.post(body) : reply({ results: body.changes.map((c: { contactId: string }) =>
        ({ contactId: c.contactId, state: 'saved', message: 'Saved' })) });
    },
    schedule: (task, ms) => { const entry = { task, ms }; tasks.push(entry); return entry; },
    cancel: handle => { const index = tasks.indexOf(handle as { task: () => void; ms: number }); if (index >= 0) tasks.splice(index, 1); },
    origin: 'http://127.0.0.1:47613', header: 'x-heartbeat-sync-token', debounce: 3000, max: options.max ?? 200,
    token: () => options.token === undefined ? 'k'.repeat(43) : options.token,
    target: { spreadsheetId: 'sheet', selectedTab: 'tab' },
    loadPaused: () => options.pause?.value ?? null,
    savePaused: value => { if (options.pause) options.pause.value = value; },
    pending: max => {
      const ids = drafts.slice(0, max);
      return ids.length ? { body: { changes: ids.map(contactId => ({ contactId })) }, keys: Object.fromEntries(ids.map(id => [id, id])) } : null;
    },
    status: (ids, state) => { statuses.push(state + ':' + ids.join()); },
    settle: results => { settled.push(results); drafts = drafts.filter(id => !results.some(r => r.contactId === id && r.state === 'saved')); },
    banner: kind => { banners.push(kind); }
  };
  return { controller: createTriageSyncController(env), tasks, banners, statuses, settled, requests };
}

test('edits are debounced into one request and settled by the page', async () => {
  const h = harness();
  h.controller.changed();
  h.controller.changed();
  assert.deepEqual(h.tasks.map(t => t.ms), [3000], 'repeated edits keep a single debounce timer');
  await h.controller.flush();
  assert.deepEqual(h.requests, ['GET /v1/status', 'POST /v1/changes']);
  assert.deepEqual(h.banners, ['ready', 'waiting-for-approval', 'ready']);
  assert.deepEqual(h.statuses, ['waiting-for-approval:contact-a']);
  assert.deepEqual(h.settled.map(r => r.map(x => x.state)), [['saved']]);
  await h.controller.flush();
  assert.equal(h.requests.length, 2, 'nothing left to send');
});

test('a draft that becomes ineligible during helper detection is not sent', async () => {
  const drafts = ['contact-a'];
  let finishDetection: () => void;
  const h = harness({ drafts, status: () => new Promise(resolve => {
    finishDetection = () => resolve({ ok: true, status: 200,
      json: async () => ({ kind: 'heartbeat-triage-sync', spreadsheetId: 'sheet', selectedTab: 'tab', writes: true }) });
  }) });
  const flush = h.controller.flush();
  drafts.pop();
  finishDetection();
  await flush;
  assert.deepEqual(h.requests, ['GET /v1/status']);
  assert.deepEqual(h.settled, []);
});

test('without the helper, drafts stay local, are marked pending and the page keeps checking', async () => {
  const h = harness({ status: () => Promise.reject(new Error('connection refused')) });
  await h.controller.flush();
  assert.deepEqual(h.banners, ['absent']);
  assert.deepEqual(h.statuses, ['pending:contact-a']);
  assert.deepEqual(h.tasks.map(t => t.ms), [15000]);
  assert.deepEqual(h.settled, []);
  const keyless = harness({ token: null });
  await keyless.controller.flush();
  assert.deepEqual([keyless.banners, keyless.requests, keyless.statuses], [['token'], [], ['pending:contact-a']]);
});

test('a restarted helper key, a helper for another Sheet and helper errors never settle drafts', async () => {
  const restarted = harness({ status: () => Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) }) });
  await restarted.controller.flush();
  assert.deepEqual([restarted.banners, restarted.settled], [['token'], []]);
  const other = harness({ status: () => Promise.resolve({ ok: true, status: 200,
    json: () => Promise.resolve({ kind: 'heartbeat-triage-sync', spreadsheetId: 'other', selectedTab: 'tab', writes: true }) }) });
  await other.controller.flush();
  assert.deepEqual([other.banners, other.requests], [['other'], ['GET /v1/status']]);
  const pause: { value: SyncPause } = { value: null };
  const failing = harness({ pause, post: () => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'sync_failed' }) }) });
  await failing.controller.flush();
  assert.deepEqual([failing.statuses, failing.settled, failing.tasks.map(t => t.ms)],
    [['waiting-for-approval:contact-a', 'unverified:contact-a'], [], []]);
  assert.equal(pause.value, 'unverified');
});

test('approval remains visible until the helper responds, and declined drafts do not retry automatically', async () => {
  let finish = () => {};
  const post = new Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>(resolve => {
    finish = () => resolve({ ok: true, status: 200, json: async () => ({ results: [
      { contactId: 'contact-a', state: 'not-sent', message: 'The write was declined.' }
    ] }) });
  });
  const pause: { value: SyncPause } = { value: null };
  const h = harness({ max: 1, post: () => post, pause });
  const sent = h.controller.flush();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.banners.at(-1), 'waiting-for-approval');
  assert.deepEqual(h.settled, []);
  finish();
  await sent;
  assert.equal(h.banners.at(-1), 'not-sent');
  h.controller.changed();
  await h.controller.flush();
  assert.equal(h.tasks.length, 0);
  assert.equal(h.requests.length, 2);
  const reopened = harness({ pause });
  reopened.controller.start();
  await reopened.controller.flush();
  assert.deepEqual(reopened.banners, ['not-sent']);
  assert.deepEqual(reopened.requests, []);
  reopened.controller.retry();
  assert.deepEqual(reopened.tasks.map(t => t.ms), [0]);
  assert.equal(pause.value, null);
});

test('a batch under approval or with unverified readback cannot resend after reload without explicit retry', async () => {
  const pause: { value: SyncPause } = { value: null };
  let finish = () => {};
  const post = new Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>(resolve => {
    finish = () => resolve({ ok: true, status: 200, json: async () => ({ results: [
      { contactId: 'contact-a', state: 'conflict', message: 'Check the receipt.', requiresReview: true }
    ] }) });
  });
  const h = harness({ pause, post: () => post });
  const sent = h.controller.flush();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pause.value, 'unverified');
  const inFlightReload = harness({ pause });
  await inFlightReload.controller.flush();
  assert.deepEqual(inFlightReload.requests, []);
  finish();
  await sent;
  const reopened = harness({ pause });
  reopened.controller.start();
  reopened.controller.reconnect();
  await reopened.controller.flush();
  assert.equal(reopened.banners.at(-1), 'unverified');
  assert.deepEqual(reopened.requests, []);
  reopened.controller.retry();
  await reopened.controller.flush();
  assert.deepEqual(reopened.requests, ['GET /v1/status', 'POST /v1/changes']);
  assert.equal(pause.value, null);
});

test('large backlogs go in bounded batches, one request at a time', async () => {
  const h = harness({ drafts: ['a', 'b', 'c'], max: 2 });
  await h.controller.flush();
  assert.deepEqual(h.settled.map(r => r.map(x => x.contactId)), [['a', 'b']]);
  assert.deepEqual(h.tasks.map(t => t.ms), [0], 'the next batch is queued right away');
  h.tasks.shift().task();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.settled.map(r => r.map(x => x.contactId)), [['a', 'b'], ['c']]);
});

test('the pinned page script is plain browser JavaScript', () => {
  assert.doesNotThrow(() => new Function(TRIAGE_SYNC_SCRIPT));
  assert.doesNotMatch(TRIAGE_SYNC_SCRIPT, /: string|as \{|interface |SyncEnvironment|__name/);
});
