import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { TRIAGE_SYNC_MAX_BODY_BYTES, TRIAGE_SYNC_COLUMN_APPROVAL_HEADER } from '../model/triage-sync-protocol.ts';
import { createTriageSyncController, TRIAGE_SYNC_SCRIPT, type SyncEnvironment, type SyncPause, type SyncResult } from './triage-sync-client.ts';

// A fake helper and fake timers: no network and no real Sheet.
function harness(options: { token?: string | null; status?: () => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  post?: (body: { changes: { contactId: string }[] }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  drafts?: string[]; max?: number; draftText?: string; readOnlyId?: string; begin?: SyncEnvironment['begin'];
  pause?: { value: SyncPause }; withSheetLock?: SyncEnvironment['withSheetLock'] } = {}) {
  const tasks: { task: () => void; ms: number }[] = [], banners: string[] = [], statuses: string[] = [], settled: SyncResult[][] = [];
  const requests: string[] = [], sentHeaders: Record<string, string>[] = [], pause = options.pause ?? { value: null };
  let drafts = options.drafts ?? ['contact-a'];
  const reply = (value: unknown, status = 200) => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(value) });
  const env: SyncEnvironment = {
    fetch: (url, init) => {
      requests.push(init.method + ' ' + url.slice(url.lastIndexOf('/v1')));
      sentHeaders.push(init.headers);
      assert.equal(url.startsWith('http://127.0.0.1:47613/v1/'), true);
      if (url.endsWith('/status')) return options.status ? options.status() :
        reply({ kind: 'heartbeat-triage-sync', spreadsheetId: 'sheet', selectedTab: 'tab', writes: true });
      const body = JSON.parse(init.body);
      return options.post ? options.post(body) : reply({ results: body.changes.map((c: { contactId: string }) =>
        ({ contactId: c.contactId, state: 'saved', message: 'Saved' })) });
    },
    schedule: (task, ms) => { const entry = { task, ms }; tasks.push(entry); return entry; },
    cancel: handle => { const index = tasks.indexOf(handle as { task: () => void; ms: number }); if (index >= 0) tasks.splice(index, 1); },
    origin: 'http://127.0.0.1:47613', header: 'x-heartbeat-sync-token', approvalHeader: TRIAGE_SYNC_COLUMN_APPROVAL_HEADER,
    debounce: 3000, max: options.max ?? 200,
    maxBytes: TRIAGE_SYNC_MAX_BODY_BYTES,
    token: () => options.token === undefined ? 'k'.repeat(43) : options.token,
    target: { spreadsheetId: 'sheet', selectedTab: 'tab' },
    loadPaused: () => pause.value,
    savePaused: value => { pause.value = value; },
    withSheetLock: options.withSheetLock ?? (async (task: () => Promise<void>) => { await task(); return true; }),
    pending: (max, verifyOnly) => {
      const ids = (verifyOnly ? drafts.filter(id => id === options.readOnlyId) : drafts).slice(0, max);
      return ids.length ? { body: { changes: ids.map(contactId => ({ contactId, draftText: options.draftText,
        ...(contactId === options.readOnlyId ? { verifyOnly: true as const } : {}) })) },
        keys: Object.fromEntries(ids.map(id => [id, id])) } : null;
    },
    begin: (keys, readOnlyIds) => options.begin?.(keys, readOnlyIds) ?? true,
    status: (ids, state) => { statuses.push(state + ':' + ids.join()); },
    settle: results => { settled.push(results); drafts = drafts.filter(id => !results.some(r => r.contactId === id && r.state === 'saved')); },
    banner: kind => { banners.push(kind); }
  };
  return { controller: createTriageSyncController(env), tasks, banners, statuses, settled, requests, sentHeaders,
    replaceDrafts: (next: string[]) => { drafts = next; } };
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

test('a column offer releases the pause but is sent back only after explicit approval', async () => {
  const pause: { value: SyncPause } = { value: null };
  const key = 'c'.repeat(43);
  let requests = 0;
  const h = harness({ pause, post: async () => ({ ok: true, status: 200, json: async () => ({ results: [++requests === 1 ?
    { contactId: 'contact-a', state: 'not-sent', message: 'Add Christian column', notWritten: true, columnApproval: key } :
    { contactId: 'contact-a', state: 'saved', message: 'Saved' }] }) }) });
  await h.controller.flush();
  assert.equal(h.banners.at(-1), 'column-approval');
  assert.equal(pause.value, null);
  await h.controller.flush();
  assert.equal(requests, 1);
  assert.ok(h.sentHeaders.every(headers => !(TRIAGE_SYNC_COLUMN_APPROVAL_HEADER in headers)));
  h.controller.approveColumn();
  await h.controller.flush();
  assert.equal(h.sentHeaders.at(-1)[TRIAGE_SYNC_COLUMN_APPROVAL_HEADER], key);
  assert.equal(h.banners.at(-1), 'ready');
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

test('a paired page on the helper address saves with its cookie and sends no key', async () => {
  const paired = harness({ token: '' });
  await paired.controller.flush();
  assert.deepEqual(paired.requests, ['GET /v1/status', 'POST /v1/changes']);
  assert.deepEqual(paired.sentHeaders.map(headers => 'x-heartbeat-sync-token' in headers), [false, false]);
  assert.deepEqual(paired.settled.map(r => r.map(x => x.state)), [['saved']]);
  const unpaired = harness({ token: '', status: () => Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) }) });
  await unpaired.controller.flush();
  assert.deepEqual([unpaired.banners, unpaired.settled], [['token'], []]);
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

test('a confirmed non-start resumes after reconnect without replaying an uncertain write', async () => {
  const pause: { value: SyncPause } = { value: null };
  let up = true, launched = false;
  const h = harness({ pause, status: async () => {
    if (!up) throw new Error('helper offline');
    return { ok: true, status: 200,
      json: async () => ({ kind: 'heartbeat-triage-sync', spreadsheetId: 'sheet', selectedTab: 'tab', writes: true }) };
  }, post: async () => ({ ok: true, status: 200, json: async () => ({ results: [launched ?
    { contactId: 'contact-a', state: 'saved', message: 'Saved' } :
    { contactId: 'contact-a', state: 'not-sent', message: 'Command did not start', notWritten: true, retryOnReconnect: true }] }) }) });
  await h.controller.flush();
  assert.equal(pause.value, 'reconnect');
  up = false;
  await h.controller.flush();
  assert.equal(pause.value, 'reconnect');
  assert.equal(h.requests.filter(request => request.startsWith('POST')).length, 1);
  up = launched = true;
  await h.controller.flush();
  assert.deepEqual(h.settled.map(batch => batch[0].state), ['not-sent', 'saved']);
  assert.equal(pause.value, null);
});

test('a stopped helper is detected before a new write even after a successful status check', async () => {
  let up = true;
  const h = harness({ status: async () => {
    if (!up) throw new Error('helper offline');
    return { ok: true, status: 200,
      json: async () => ({ kind: 'heartbeat-triage-sync', spreadsheetId: 'sheet', selectedTab: 'tab', writes: true }) };
  } });
  await h.controller.refreshStatus();
  up = false;
  await h.controller.flush();
  assert.deepEqual(h.requests, ['GET /v1/status', 'GET /v1/status']);
  assert.deepEqual(h.settled, []);
  up = true;
  await h.controller.flush();
  assert.equal(h.settled[0][0].state, 'saved');
});

test('refreshing a previously connected helper detects its restart without sending drafts', async () => {
  let restarted = false;
  const h = harness({ status: async () => ({
    ok: !restarted, status: restarted ? 401 : 200,
    json: async () => ({ kind: 'heartbeat-triage-sync', spreadsheetId: 'sheet', selectedTab: 'tab', writes: true })
  }) });
  await h.controller.refreshStatus();
  restarted = true;
  await h.controller.refreshStatus();
  assert.deepEqual(h.banners, ['ready', 'token']);
  assert.deepEqual(h.requests, ['GET /v1/status', 'GET /v1/status']);
  assert.deepEqual(h.tasks, []);
  assert.deepEqual(h.settled, []);
});

test('a refresh requested during the initial helper check runs after it finishes', async () => {
  let finish = () => {};
  const initial = new Promise<Awaited<ReturnType<SyncEnvironment['fetch']>>>(resolve => {
    finish = () => resolve({ ok: true, status: 200,
      json: async () => ({ kind: 'heartbeat-triage-sync', spreadsheetId: 'sheet', selectedTab: 'tab', writes: true }) });
  });
  let attempts = 0;
  const h = harness({ status: async () => ++attempts === 1 ? initial : { ok: false, status: 401, json: async () => ({}) } });
  h.controller.start();
  await h.controller.refreshStatus();
  assert.deepEqual(h.requests, ['GET /v1/status']);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.requests, ['GET /v1/status', 'GET /v1/status']);
  assert.equal(h.banners.at(-1), 'token');
});

test('a late status response cannot obscure a pause created in another tab', async () => {
  const pause: { value: SyncPause } = { value: null };
  let restart = () => {};
  const status = new Promise<Awaited<ReturnType<SyncEnvironment['fetch']>>>(resolve => {
    restart = () => resolve({ ok: false, status: 401, json: async () => ({}) });
  });
  const h = harness({ pause, status: () => status });
  const refresh = h.controller.refreshStatus();
  pause.value = 'unverified';
  restart();
  await refresh;
  assert.deepEqual(h.banners, ['unverified']);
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
  await h.controller.refreshStatus();
  assert.equal(h.banners.at(-1), 'waiting-for-approval');
  assert.deepEqual(h.requests, ['GET /v1/status', 'POST /v1/changes']);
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
  assert.equal(reopened.banners.at(-1), 'not-sent');
  assert.deepEqual(reopened.requests, []);
  await reopened.controller.retry();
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
  await reopened.controller.retry();
  await reopened.controller.flush();
  assert.deepEqual(reopened.requests, ['GET /v1/status', 'POST /v1/changes']);
  assert.equal(pause.value, null);
});

test('a lost or incomplete write response pauses without settling any of the guards', async () => {
  const h = harness({ post: async () => ({ ok: true, status: 200, json: async () => ({ results: [] }) }) });
  await h.controller.flush();
  assert.deepEqual([h.statuses, h.banners, h.settled, h.tasks.map(t => t.ms)],
    [['waiting-for-approval:contact-a', 'unverified:contact-a'], ['ready', 'waiting-for-approval', 'unverified'], [], []]);
});

test('the helper receives no changes if the page cannot record verification', async () => {
  const h = harness({ begin: () => false });
  await h.controller.flush();
  assert.deepEqual([h.requests, h.statuses, h.settled], [['GET /v1/status'], [], []]);
});

test('only verification-only changes in the batch are guarded as read-only', async () => {
  const guarded: string[][] = [];
  const h = harness({ drafts: ['contact-a', 'contact-b'], readOnlyId: 'contact-b',
    begin: (_, readOnlyIds) => { guarded.push(readOnlyIds); return true; } });
  await h.controller.flush();
  assert.deepEqual(guarded, [['contact-b']]);
});

test('another tab defers its request and rechecks eligibility after the active tab settles', async () => {
  let busy = false;
  const withSheetLock: SyncEnvironment['withSheetLock'] = async task => {
    if (busy) return false;
    busy = true;
    try { await task(); return true; } finally { busy = false; }
  };
  let finish = () => {};
  const first = harness({ withSheetLock, post: () => new Promise(resolve => {
    finish = () => resolve({ ok: true, status: 200, json: async () => ({ results: [
      { contactId: 'contact-a', state: 'conflict', message: 'Checked' }] }) });
  }) });
  const second = harness({ withSheetLock });
  const posting = first.controller.flush();
  await new Promise(resolve => setImmediate(resolve));
  await second.controller.flush();
  assert.deepEqual([second.requests, second.tasks.map(t => t.ms)], [[], [3000]]);
  finish();
  second.replaceDrafts([]);
  await posting;
  await second.controller.flush();
  assert.deepEqual(second.requests, []);
});

test('an already open tab cannot clear a running batch or bypass its declined approval', async () => {
  const pause: { value: SyncPause } = { value: null };
  let busy = false;
  const withSheetLock: SyncEnvironment['withSheetLock'] = async task => {
    if (busy) return false;
    busy = true;
    try { await task(); return true; } finally { busy = false; }
  };
  let finish = () => {};
  const first = harness({ pause, withSheetLock, post: () => new Promise(resolve => {
    finish = () => resolve({ ok: true, status: 200, json: async () => ({ results: [
      { contactId: 'contact-a', state: 'not-sent', message: 'Declined' }] }) });
  }) });
  const peer = harness({ pause, withSheetLock });
  const posting = first.controller.flush();
  await new Promise(resolve => setImmediate(resolve));
  await peer.controller.retry();
  assert.equal(pause.value, 'unverified');
  finish();
  await posting;
  await peer.controller.flush();
  assert.deepEqual([peer.requests, peer.banners.at(-1), pause.value], [[], 'not-sent', 'not-sent']);
  await peer.controller.retry();
  await peer.controller.flush();
  assert.deepEqual(peer.requests, ['GET /v1/status', 'POST /v1/changes']);
});

test('a peer with no pending drafts clears its warning after another tab settles the batch', async () => {
  const pause: { value: SyncPause } = { value: 'unverified' };
  const peer = harness({ pause, drafts: [] });
  peer.controller.start();
  assert.equal(peer.banners.at(-1), 'unverified');
  pause.value = null;
  await peer.controller.flush();
  assert.equal(peer.banners.at(-1), 'ready');
  assert.deepEqual(peer.requests, ['GET /v1/status']);
});

test('a non-writable helper checks only unsettled writes and backs off until writing is available', async () => {
  let writes = false;
  const started: string[][] = [];
  const h = harness({
    drafts: ['ordinary', 'unsettled'], readOnlyId: 'unsettled', max: 1,
    status: async () => ({ ok: true, status: 200, json: async () => ({
      kind: 'heartbeat-triage-sync', spreadsheetId: 'sheet', selectedTab: 'tab', writes
    }) }),
    begin: keys => { started.push(Object.keys(keys)); return true; }
  });
  await h.controller.flush();
  await h.controller.flush();
  await h.controller.flush();
  assert.deepEqual(started, [['unsettled']], 'do not create markers for ordinary drafts in any non-writable pass');
  assert.deepEqual(h.settled.map(batch => batch.map(({ contactId }) => contactId)), [['unsettled']]);
  assert.deepEqual(h.requests, ['GET /v1/status', 'POST /v1/changes', 'GET /v1/status', 'GET /v1/status']);
  assert.equal(h.banners.at(-1), 'read-only');
  assert.deepEqual(h.tasks.map(({ ms }) => ms), [10000]);
  writes = true;
  h.tasks.shift().task();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [['unsettled'], ['ordinary']]);
  assert.equal(h.settled.at(-1)?.[0].state, 'saved');
});

test('a lost response to verification releases the read-only request guard', async () => {
  const h = harness({
    readOnlyId: 'contact-a',
    status: async () => ({ ok: true, status: 200, json: async () => ({
      kind: 'heartbeat-triage-sync', spreadsheetId: 'sheet', selectedTab: 'tab', writes: false
    }) }),
    post: () => Promise.reject(new Error('connection interrupted'))
  });
  await h.controller.flush();
  assert.deepEqual(h.settled.map(batch => batch.map(({ state, notWritten }) => [state, notWritten])), [[['retry', true]]]);
  assert.equal(h.banners.at(-1), 'absent');
});

test('read-only recovery sends no approval prompt and an explicitly deferred batch keeps moving', async () => {
  const read = harness({ readOnlyId: 'contact-a' });
  await read.controller.flush();
  assert.deepEqual(read.statuses, ['saving:contact-a']);
  assert.ok(!read.banners.includes('waiting-for-approval'));
  const deferred = harness({ post: async () => ({ ok: true, status: 200, json: async () => ({ results: [
    { contactId: 'contact-a', state: 'next-batch', message: 'Deferred', notWritten: true }] }) }) });
  await deferred.controller.flush();
  assert.deepEqual(deferred.tasks.map(task => task.ms), [0]);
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

test('multibyte requests split before creating guards, even below the per-contact cap', async () => {
  const guarded: string[][] = [], posted: string[][] = [];
  const h = harness({ drafts: ['a', 'b', 'c'], draftText: '\u{1F601}'.repeat(100_000),
    begin: keys => { guarded.push(Object.keys(keys)); return true; },
    post: async body => {
      assert.ok(Buffer.byteLength(JSON.stringify(body)) <= TRIAGE_SYNC_MAX_BODY_BYTES);
      posted.push(body.changes.map(c => c.contactId));
      return { status: 200, ok: true, json: async () => ({ results: body.changes.map(({ contactId }) =>
        ({ contactId, state: 'saved', message: 'Saved' })) }) };
    } });
  await h.controller.flush();
  h.tasks.shift().task();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([guarded, posted], [[['a', 'b'], ['c']], [['a', 'b'], ['c']]]);
});

test('an explicit size rejection reports no write without resending the same batch', async () => {
  const h = harness({ post: async () => ({ ok: false, status: 413, json: async () => ({ error: 'too_large' }) }) });
  await h.controller.flush();
  assert.deepEqual(h.settled.map(batch => batch.map(({ state, notWritten }) => [state, notWritten])), [[['pending', true]]]);
  assert.deepEqual(h.tasks, []);
});

test('the pinned page script is plain browser JavaScript', () => {
  assert.doesNotThrow(() => new Function(TRIAGE_SYNC_SCRIPT));
  assert.doesNotMatch(TRIAGE_SYNC_SCRIPT, /: string|as \{|interface |SyncEnvironment|__name/);
});

test('a helper link keeps the Quick tag route but removes its key even if storage fails', () => {
  let route = '';
  const location = { hash: '#quick-tag&heartbeat-sync=' + 'f'.repeat(43), pathname: '/triage.html', search: '' };
  const node = { dataset: {}, addEventListener() {} };
  const window = { heartbeatTriageSyncBridge: { target: {}, subscribe() {} } };
  runInNewContext(TRIAGE_SYNC_SCRIPT, {
    window, document: { getElementById: () => node, querySelector: (): null => null }, location,
    history: { replaceState: (_state: unknown, _title: string, url: string) => { route = url; } },
    localStorage: { setItem() { throw new Error('Storage unavailable'); } },
    fetch: async () => ({ ok: false, status: 401 }),
    setTimeout: () => 1, clearTimeout() {}
  });
  assert.equal(route, '/triage.html#quick-tag');
});
