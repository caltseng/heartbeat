import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openEditStore, replayEditJournal, type EditStore } from './edit-store.ts';
import { tempFolder } from '../dev/fixtures.ts';
import { EDIT_STORE_IMPORT_PATH, EDIT_STORE_IMPORT_VERSION, EDIT_STORE_MAX_VALUE_BYTES, EDIT_STORE_PATH,
  isSharedEditKey } from '../model/triage-sync-protocol.ts';
import { createEditStoreClient, EDIT_STORE_SCRIPT, type EditStoreView } from '../preview/edit-store-client.ts';

// Synthetic edits only. Pages talk to an in-process store exactly as the helper's /v1/edits endpoints answer them.
const TAG = 'heartbeat.friendshipTagDraft.v1', REACH = 'heartbeat.reachOut.v1', CHART = 'heartbeat.chartEdits.v1',
  LINKS = 'heartbeat.linkPeople.v1';

function helper(file: string) {
  const state = { store: openEditStore(file), down: false, outdated: false };
  const answer = (method: string, url: string, body?: unknown): {
    status: number; body: Record<string, unknown>
  } => {
    if (state.down) throw new Error('not reachable');
    if (state.outdated) return { status: 401, body: { error: 'token' } };
    const store: EditStore = state.store, value = body as Record<string, unknown>;
    if (method === 'GET') {
      const since = new URL(url, 'http://127.0.0.1').searchParams.get('since');
      return { status: 200, body: { kind: 'heartbeat-edits', importVersion: EDIT_STORE_IMPORT_VERSION,
        ...(since === null ? store.snapshot() : store.since(Number(since))) } };
    }
    if (url === EDIT_STORE_IMPORT_PATH) return { status: 200, body: { ...store.import(value.source, value.entries, value.requireComplete) } };
    const result = store.write(value.key, value.value, value.expected);
    return { status: result.ok ? 200 : 409, body: { ...result } };
  };
  return { state, answer, restart: () => { state.store = openEditStore(file); } };
}

function page(server: ReturnType<typeof helper>, options: { helperServed?: boolean; source?: string; cache?: Map<string, string>;
  findLive?: () => Promise<boolean> } = {}) {
  const cache = options.cache ?? new Map<string, string>(), events: { key: string; newValue: string | null }[] = [];
  const views: EditStoreView[] = [], tasks: (() => void)[] = [];
  let opened = 0;
  const client = createEditStoreClient({
    helperServed: options.helperServed ?? true, source: options.source ?? 'http://127.0.0.1:47613 browser-a',
    shared: isSharedEditKey,
    storage: { get: key => cache.get(key) ?? null, set: (key, value) => { cache.set(key, value); }, remove: key => { cache.delete(key); },
      keys: () => [...cache.keys()] },
    request: (method, url, body) => server.answer(method, url, body),
    fetch: async url => server.answer('GET', url),
    ...(options.findLive ? { findLive: options.findLive, openLive: () => { opened++; } } : {}),
    dispatch: (key, _old, newValue) => { events.push({ key, newValue }); },
    render: view => { views.push(JSON.parse(JSON.stringify(view))); },
    schedule: task => { tasks.push(task); return null; },
    poll: 2000, importVersion: EDIT_STORE_IMPORT_VERSION, movedMarker: 'heartbeat.editStore.moved.v1',
    paths: { edits: EDIT_STORE_PATH, import: EDIT_STORE_IMPORT_PATH }
  });
  return { client, cache, events, views, tasks, opened: () => opened,
    runTasks: () => { for (const task of tasks.splice(0)) task(); } };
}

test('two pages on the helper share every edit through its store, and a stale write never replaces another window’s edit', async t => {
  const server = helper(path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl'));
  const a = page(server), b = page(server);
  a.client.start(); b.client.start();
  assert.equal(a.client.view.mode, 'connected');
  a.client.write(TAG, '{"contact-a":["Work"]}');
  assert.equal(a.cache.get(TAG), '{"contact-a":["Work"]}', 'the cache changes only after the helper stored the edit');
  assert.deepEqual(server.state.store.snapshot().entries, { [TAG]: '{"contact-a":["Work"]}' });
  await b.client.poll();
  assert.equal(b.cache.get(TAG), '{"contact-a":["Work"]}');
  assert.deepEqual(b.events, [{ key: TAG, newValue: '{"contact-a":["Work"]}' }], 'the other page refreshes as for another tab');
  await a.client.poll();
  assert.deepEqual(a.events, [], 'a page is not told about its own edit');

  b.cache.set(REACH, 'stale cache only');
  b.client.write(TAG, null);
  a.cache.set(TAG, '{"contact-a":["Old"]}');
  assert.throws(() => a.client.write(TAG, '{"contact-a":["Choir"]}'), /changed in another window/);
  assert.equal(server.state.store.snapshot().entries[TAG], undefined, 'the other window’s removal stands');
  assert.match(a.views.at(-1).problem, /changed in another window/);
  a.runTasks();
  assert.equal(a.cache.has(TAG), false, 'the page then shows the stored value');
  assert.deepEqual(a.events.at(-1), { key: TAG, newValue: null });
  a.client.write(CHART, '[1]');
  assert.equal(a.views.at(-1).problem, null, 'a later saved edit clears the problem');
});

test('the helper store survives a restart, and a new page or cleared browser storage is reconciled from it', async t => {
  const file = path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl');
  const server = helper(file);
  const first = page(server);
  first.client.start();
  first.client.write(TAG, 'tags');
  first.client.write(REACH, 'reach');
  first.client.write(REACH, null);
  const decisions = { [REACH]: '{"fixture":"snoozed"}', [CHART]: '{"business":["fixture"]}', [LINKS]: '{"fixture":"rejected"}' };
  for (const [key, value] of Object.entries(decisions)) first.client.write(key, value);
  const restored = { [TAG]: 'tags', ...decisions };
  server.restart();
  assert.deepEqual(server.state.store.snapshot().entries, restored);
  // Restarting again proves the compacted journal reads back with rising revisions.
  server.restart();
  const revision = server.state.store.snapshot().revision;
  assert.deepEqual(server.state.store.since(revision - 1), { ...server.state.store.snapshot(), reset: true },
    'a page that knew the old journal gets a full snapshot');

  first.client.write(TAG, 'after restart');
  await first.client.poll();
  assert.equal(first.client.view.mode, 'connected', 'an open page keeps saving after a helper restart');
  first.client.write(TAG, 'tags');

  const cleared = page(server, { cache: new Map([[CHART, 'stale chart'], [LINKS, 'stale links'], ['heartbeat.unknown.v1', 'not in helper'],
    ['heartbeat.triageSync.v1', 'this browser only']]) });
  cleared.client.start();
  assert.deepEqual(Object.fromEntries(cleared.cache), { ...restored, 'heartbeat.triageSync.v1': 'this browser only' },
    'browser storage is only a cache: stale and unknown edits give way to the helper');
  const empty = page(server);
  empty.client.start();
  assert.deepEqual(Object.fromEntries(empty.cache), restored, 'choices survive a helper restart and cleared browser storage');

  server.state.down = true;
  assert.throws(() => empty.client.write(TAG, 'offline'), /isn’t responding/);
  assert.equal(empty.cache.get(TAG), 'tags', 'an unsaved edit is never shown as done');
});

test('older browser edits are imported once on the helper page, and copies elsewhere are read-only and offer theirs', async t => {
  const server = helper(path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl'));
  server.state.store.write(CHART, 'helper chart', null);

  const legacy = page(server, { cache: new Map([[TAG, 'browser tags'], [CHART, 'browser chart']]) });
  legacy.client.start();
  assert.deepEqual(legacy.client.view.imported, { added: 1, kept: 1, skipped: 0, from: 'browser' }, 'a visible summary of the import');
  assert.deepEqual(Object.fromEntries(legacy.cache), { [TAG]: 'browser tags', [CHART]: 'helper chart' });
  const again = page(server, { cache: new Map([[REACH, 'later browser edit']]) });
  again.client.start();
  assert.equal(again.client.view.imported, null, 'each browser is imported only once');
  assert.equal(again.cache.has(REACH), false);
  // Another browser or panel on the helper has its own storage, so its older edits are still imported.
  const other = page(server, { source: 'http://127.0.0.1:47613 browser-b', cache: new Map([[LINKS, 'second browser links']]) });
  other.client.start();
  assert.deepEqual(other.client.view.imported, { added: 1, kept: 0, skipped: 0, from: 'browser' });
  assert.equal(other.cache.get(LINKS), 'second browser links');

  const copy = page(server, { helperServed: false, source: 'file: browser-c', cache: new Map([[REACH, 'copy reach'], [TAG, 'copy tags'],
    ['heartbeat.showOlderContacts.v1', 'true']]) });
  copy.client.start();
  assert.equal(copy.client.view.mode, 'read-only');
  assert.equal(copy.client.view.legacy, 2, 'view preferences are not edits');
  assert.throws(() => copy.client.write(REACH, 'new'), /read-only/);
  assert.equal(copy.cache.get(REACH), 'copy reach');
  const offered = copy.client.legacyEntries();
  legacy.client.receiveOffer('file:', 'file: browser-c', offered);
  assert.deepEqual(legacy.client.view.offer, { source: 'file:', count: 2 });
  assert.deepEqual(legacy.client.acceptOffer(), { revision: 7, already: false, added: 1, kept: 1, unchanged: 0, skipped: 0, skippedKeys: [] });
  assert.deepEqual(legacy.client.view.imported, { added: 1, kept: 1, skipped: 0, from: 'copy' });
  copy.client.markMoved(offered, 1, []);
  assert.deepEqual([copy.client.view.legacy, copy.client.view.moved], [0, 1]);
  const reopened = page(server, { helperServed: false, source: 'file: browser-c', cache: copy.cache });
  reopened.client.start();
  assert.equal(reopened.client.view.legacy, 0, 'moved edits are not offered again');
  legacy.client.receiveOffer('file:', 'file: browser-c', offered);
  assert.equal(legacy.client.acceptOffer().already, true);
  legacy.client.receiveOffer('file:', 'file: browser-d', { [TAG]: 'another browser’s copy' });
  assert.deepEqual(legacy.client.acceptOffer(), { revision: 8, already: false, added: 0, kept: 1, unchanged: 0, skipped: 0, skippedKeys: [] },
    'the same file opened in another browser is offered separately');

  const preview = page({ ...server, answer: () => ({ status: 404, body: { error: 'not_found' } }) },
    { cache: new Map([[TAG, 'preview tags']]) });
  preview.client.start();
  assert.deepEqual([preview.client.view.mode, preview.client.view.legacy], ['read-only', 1],
    'another local server is not Heartbeat, so its copy is read-only too');
  server.state.outdated = true;
  const ahead = page(server);
  ahead.client.start();
  assert.equal(ahead.client.view.mode, 'upgrade', 'an older helper that still wants a key must be restarted');
  server.state.outdated = false;
  await ahead.client.poll();
  assert.equal(ahead.client.view.mode, 'connected');
});

test('a page opened as a file goes to the live app, or stays read-only and keeps its own changes', async t => {
  const server = helper(path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl'));
  let running = true;
  const findLive = async () => running, settle = () => new Promise(resolve => setImmediate(resolve));
  const open = async (cache?: Map<string, string>) => {
    const copy = page(server, { helperServed: false, source: 'file: browser-a', findLive, cache });
    copy.client.start();
    await settle();
    return copy;
  };
  const clean = await open(new Map([['heartbeat.showOlderContacts.v1', 'true']]));
  assert.equal(clean.opened(), 1);

  const drafts: [string, string][] = [[TAG, 'file tags']];
  const held = await open(new Map(drafts));
  assert.deepEqual([held.opened(), held.client.view.live, held.client.view.legacy], [0, true, 1], 'unmoved changes keep the copy open');
  held.client.markMoved(held.client.legacyEntries(), 1, []);
  assert.deepEqual([...held.cache].filter(([key]) => key === TAG), drafts, 'moved changes are not deleted either');
  assert.equal((await open(held.cache)).opened(), 1, 'once moved, the copy opens the live app');

  running = false;
  const offline = await open(new Map(drafts));
  assert.deepEqual([offline.opened(), offline.client.view.mode, offline.client.view.live], [0, 'read-only', false]);
  assert.throws(() => offline.client.write(TAG, 'new'), /read-only/);
  assert.deepEqual([...offline.cache], drafts);
  const waiting = await open();
  running = true;
  await waiting.client.goLive();
  assert.equal(waiting.opened(), 1, 'returning after starting Heartbeat opens the live app');
  const hosted = page(server, { helperServed: false });
  hosted.client.start();
  await hosted.client.goLive();
  assert.deepEqual([hosted.opened(), hosted.client.view.live], [0, null], 'only file copies look for the live app');
});

test('a partial transfer keeps skipped edits eligible after both pages reopen without replaying accepted edits', t => {
  const server = helper(path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl'));
  const source = 'file: browser-a', oversized = 'x'.repeat(EDIT_STORE_MAX_VALUE_BYTES + 1);
  const copy = page(server, { helperServed: false, source, cache: new Map([[TAG, 'ready'], [REACH, oversized]]) });
  const dest = page(server);
  copy.client.start(); dest.client.start();
  const entries = copy.client.legacyEntries();
  dest.client.receiveOffer('file:', source, entries);
  const result = dest.client.acceptOffer();
  assert.ok(result);
  assert.deepEqual(result.skippedKeys, [REACH]);
  copy.client.markMoved(entries, result.added, result.skippedKeys);
  assert.deepEqual([copy.client.view.moved, copy.client.view.legacy], [1, 1]);
  assert.equal(copy.cache.get(REACH), oversized);
  server.restart();
  assert.equal(server.state.store.snapshot().imported.includes(source), false);
  assert.equal(server.state.store.snapshot().entries[TAG], 'ready');
  server.state.store.write(TAG, null, 'ready'); // For example, a Tag draft settled after a confirming read.
  const reopened = page(server, { helperServed: false, source, cache: copy.cache }), helperPage = page(server);
  reopened.client.start(); helperPage.client.start();
  assert.equal(reopened.client.view.legacy, 1);
  copy.cache.set(REACH, 'small enough');
  const remaining = reopened.client.legacyEntries();
  assert.deepEqual(remaining, { [REACH]: 'small enough' });
  helperPage.client.receiveOffer('file:', source, remaining);
  const retry = helperPage.client.acceptOffer();
  assert.ok(retry);
  reopened.client.markMoved(remaining, retry.added, retry.skippedKeys);
  assert.equal(reopened.client.view.legacy, 0);
  assert.deepEqual(server.state.store.snapshot().entries, { [REACH]: 'small enough' });
});

test('a blocked migration leaves the helper-origin cache intact until all legacy edits can be reconciled', async t => {
  const server = helper(path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl'));
  const initial: [string, string][] = [[TAG, 'older tags'], [REACH, 'x'.repeat(EDIT_STORE_MAX_VALUE_BYTES + 1)]];
  const legacy = page(server, { cache: new Map(initial) });
  legacy.client.start();
  assert.equal(legacy.client.view.mode, 'migration');
  assert.deepEqual(server.state.store.snapshot(), { revision: 0, entries: {}, imported: [] });
  await legacy.client.poll();
  assert.deepEqual([...legacy.cache], initial);
  legacy.cache.set(REACH, 'older reach');
  legacy.client.retryImport();
  assert.equal(legacy.client.view.mode, 'connected');
  assert.deepEqual(server.state.store.snapshot().entries, { [TAG]: 'older tags', [REACH]: 'older reach' });
});

test('a rebuilt page keeps legacy drafts intact until the helper supports its import version', async t => {
  const server = helper(path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl'));
  let old = true;
  const legacy = page({ ...server, answer: (method, url, body) => {
    if (!old) return server.answer(method, url, body);
    assert.equal(method, 'GET', 'never send a migration to an older helper');
    return { status: 200, body: { kind: 'heartbeat-edits', ...server.state.store.snapshot() } };
  } }, { cache: new Map([[TAG, 'legacy tag']]) });
  legacy.client.start();
  await legacy.client.poll();
  assert.equal(legacy.client.view.mode, 'upgrade');
  assert.equal(legacy.cache.get(TAG), 'legacy tag');
  assert.deepEqual(server.state.store.snapshot().entries, {});
  old = false;
  await legacy.client.poll();
  assert.equal(legacy.client.view.mode, 'connected');
  assert.deepEqual(server.state.store.snapshot().entries, { [TAG]: 'legacy tag' });
});

test('a lost partial-transfer reply cannot restore a removed edit after helper restart', t => {
  const file = path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl');
  let store = openEditStore(file);
  store.import('copy', { [TAG]: 'original', [REACH]: 'x'.repeat(EDIT_STORE_MAX_VALUE_BYTES + 1) });
  store.write(TAG, null, 'original');
  store = openEditStore(file);
  store = openEditStore(file); // Compact the partial receipt and load it alongside the absent value.
  const retry = store.import('copy', { [TAG]: 'original', [REACH]: 'small enough' });
  assert.deepEqual([retry.added, retry.unchanged, retry.skipped], [1, 1, 0]);
  assert.deepEqual(store.snapshot().entries, { [REACH]: 'small enough' });
});

test('a damaged journal stops start-up except for a final line cut short mid-write', t => {
  const folder = tempFolder(t, 'edit-store-synthetic-'), file = path.join(folder, 'heartbeat-edits.jsonl');
  const store = openEditStore(file);
  store.write(TAG, 'one', null);
  store.write(REACH, 'two', null);
  assert.throws(() => store.write('heartbeat.triageSync.v1', 'key', null), { code: 'invalid_changes' });
  fs.appendFileSync(file, '{"rev":3,"key":"heartbeat.chart');
  assert.deepEqual(openEditStore(file).snapshot().entries, { [TAG]: 'one', [REACH]: 'two' });
  fs.writeFileSync(file, '{"rev":1,"key":"heartbeat.a","value":"x"}\nnot json\n{"rev":3,"key":"heartbeat.b","value":"y"}\n');
  assert.throws(() => openEditStore(file), { code: 'invalid_input' });
  fs.writeFileSync(file, '{"rev":2,"key":"heartbeat.a","value":"x"}\n{"rev":2,"key":"heartbeat.b","value":"y"}\n');
  assert.throws(() => openEditStore(file), { code: 'invalid_input' }, 'revisions must rise');
});

test('the page script is plain JavaScript and sends only shared edit keys to the helper', () => {
  assert.doesNotThrow(() => new Function(EDIT_STORE_SCRIPT));
  assert.doesNotMatch(EDIT_STORE_SCRIPT, /: string|as \{|interface |EditStoreEnvironment|__name|import_|require\(/);
  assert.ok(EDIT_STORE_SCRIPT.includes(JSON.stringify(EDIT_STORE_PATH)));
  for (const key of ['heartbeat.triageSync.v1', 'heartbeat.editStore.moved.v1', 'heartbeat.dismissedNotes.v1', 'other.key'])
    assert.equal(isSharedEditKey(key), false, key);
  for (const key of [TAG, REACH, CHART, 'heartbeat.linkPeople.v1']) assert.equal(isSharedEditKey(key), true, key);
});

test('the store keeps last-write order through compaction, and a read-only replay never touches the journal', t => {
  const file = path.join(tempFolder(t, 'edit-store-synthetic-'), 'heartbeat-edits.jsonl');
  const store = openEditStore(file);
  store.write(`${LINKS}:older`, '[1]', null);
  store.write(`${LINKS}:newer`, '[2]', null);
  store.write(`${LINKS}:older`, '[3]', '[1]');
  assert.deepEqual(Object.keys(store.snapshot().entries), [`${LINKS}:newer`, `${LINKS}:older`]);
  const journal = fs.readFileSync(file, 'utf8');
  assert.deepEqual([...replayEditJournal(journal + '{"rev":9,"key"').entries.keys()], [`${LINKS}:newer`, `${LINKS}:older`],
    'a line still being appended is skipped');
  assert.equal(fs.readFileSync(file, 'utf8'), journal);
  assert.deepEqual(Object.keys(openEditStore(file).snapshot().entries), [`${LINKS}:newer`, `${LINKS}:older`]);
});