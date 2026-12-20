import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { tempFolder } from '../dev/fixtures.ts';
import { CollectionError, errorCode } from '../core/lib.ts';
import { fakeGmail, parseGwscli, type FakeGmailMessage } from '../dev/fake-gwscli.ts';
import { retrieveGmailMetadata, GWSCLI_NAME_PROVENANCE } from './gmail-gwscli.ts';
import { gmailAddressNames, readGmailMetadata } from './gmail-metadata.ts';
import { readGmailSnapshots } from './gmail-snapshots.ts';
import { connectionModel } from '../model/connection-graph.ts';

// Synthetic mailbox only; no test runs the real gwscli or reads a real account.
const owner = 'owner@example.invalid', secret = { subject: 'SECRET-SUBJECT', snippet: 'SECRET-SNIPPET', plaintextBody: 'SECRET-BODY' };
const sent = (id: string, date: string, to: string, extra: Partial<FakeGmailMessage> = {}): FakeGmailMessage => ({ id, date,
  historyId: `h-${id}`, internalDate: String(Date.parse(date)), labelIds: ['SENT'], sender: owner, toRecipients: [to], ...secret, ...extra });
function mailbox() {
  return fakeGmail([
    { id: 't-cy', messages: [
      sent('m1', '2026-10-05T10:00:00Z', 'cy@example.invalid', { addressDisplayNames: [{ emailAddress: 'cy@example.invalid', displayName: 'Cy F' }] }),
      { id: 'm2', date: '2026-10-06T10:00:00Z', labelIds: ['INBOX'], sender: 'cy@example.invalid', toRecipients: [owner],
        ccRecipients: ['dee@example.invalid'], addressDisplayNames: [{ emailAddress: 'cy@example.invalid', displayName: 'Cy Fixture' },
          { emailAddress: owner, displayName: 'Owner Fixture' }, { emailAddress: 'stranger@example.invalid', displayName: 'Not On It' }],
        ...secret }] },
    { id: 't-noname', messages: [sent('m3', '2026-11-03T09:00:00Z', 'noname@example.invalid')] },
    { id: 't-shop', messages: [sent('m4', '2026-11-04T09:00:00Z', 'orders@shop.example',
      { addressDisplayNames: [{ emailAddress: 'orders@shop.example', displayName: 'Shop Orders' }] })] },
    { id: 't-old', messages: [sent('m5', '2026-09-01T09:00:00Z', 'old@example.invalid',
      { addressDisplayNames: [{ emailAddress: 'old@example.invalid', displayName: 'Old Fixture' }] })] },
    ...Array.from({ length: 52 }, (_, index) => ({ id: `t-pad-${index}`,
      messages: [sent(`p${index}`, '2026-11-20T09:00:00Z', `pad${index}@example.invalid`)] }))
  ]);
}
const clock = () => { let at = Date.parse('2026-12-02T00:00:00Z'); return () => (at += 1000); };
const options = (output: string, maxCalls = 2000) => ({ account: owner, start: '2026-10-01', end: '2026-12-01', maxCalls,
  maxMinutes: 45, output, dataClass: 'synthetic' });
const savedText = (folder: string) => fs.readdirSync(path.join(folder, 'responses'))
  .map(name => fs.readFileSync(path.join(folder, 'responses', name), 'utf8')).join('\n') +
  fs.readFileSync(path.join(folder, 'gmail-gwscli-metadata.json'), 'utf8');

test('the fake gwscli enforces the recorded Gmail grammar', () => {
  const rejects = (args: string[], message: RegExp) => assert.throws(() => parseGwscli(args), message);
  rejects(['gmail', 'get_thread', '--threadId', 't', '--fields', 'messages.id'], /unknown flag: --fields/);
  rejects(['gmail', 'search_threads', '--query', 'after:2026/10/01', '--fields=threads.id'], /unknown flag: --fields/);
  rejects(['gmail', 'get_thread', '--threadId', 't', '--messageFormat', 'METADATA'], /invalid value for --messageFormat/);
  rejects(['gmail', 'get_thread', '--messageFormat', 'METADATA_ONLY'], /required flag "threadId"/);
  rejects(['gmail', 'search_threads', '--view', 'IDS_ONLY'], /invalid value for --view/);
  rejects(['gmail', 'search_threads', '--pageSize', 'many'], /invalid argument/);
  rejects(['gmail', 'list_messages'], /unknown command/);
  assert.deepEqual(parseGwscli(['gmail', 'get_thread', '--threadId=t', '--messageFormat=METADATA_ONLY']).flags.get('messageFormat'),
    ['METADATA_ONLY']);
});

test('gwscli METADATA_ONLY threads save unchanged and name Gmail-only people on the chart', t => {
  const folder = tempFolder(t, 'gmail-gwscli-synthetic-'), fake = mailbox();
  const result = retrieveGmailMetadata(options(folder), { execute: fake.execute, now: clock() });
  assert.equal(result.status, 'finished');
  assert.equal(result.exitCode, 0);
  assert.equal(result.threads, 55, 'month partitions and pagination find every thread in the window, and only those');
  for (const call of fake.calls) {
    assert.ok(!call.flags.has('fields'));
    if (call.command === 'search_threads') assert.deepEqual(call.flags.get('view'), ['THREAD_VIEW_IDS_ONLY']);
    else assert.deepEqual(call.flags.get('messageFormat'), ['METADATA_ONLY']);
  }
  assert.ok(fake.calls.some(call => call.flags.has('pageToken')), 'a page with a cursor is followed');
  assert.deepEqual(fake.calls.map(call => call.flags.get('query')?.[0] ?? call.flags.get('threadId')?.[0]), [
    'after:2026/11/01 before:2026/12/01', 't-noname', 't-shop', ...Array.from({ length: 48 }, (_, index) => `t-pad-${index}`),
    'after:2026/11/01 before:2026/12/01', ...Array.from({ length: 4 }, (_, index) => `t-pad-${index + 48}`),
    'after:2026/10/01 before:2026/11/01', 't-cy'
  ], 'each search page is read before the next search');
  assert.deepEqual(result.months.map(({ start, status, found, read }) => [start, status, found, read]),
    [['2026-11-01', 'complete', 54, 54], ['2026-10-01', 'complete', 1, 1]]);
  const saved = fs.readdirSync(path.join(folder, 'responses')).map(name => fs.readFileSync(path.join(folder, 'responses', name)));
  assert.equal(saved.length, fake.printed.length);
  assert.ok(saved.every(bytes => fake.printed.some(printed => printed.equals(bytes))), 'original response bytes are saved unchanged');
  assert.doesNotMatch(savedText(folder), /SECRET|"subject"|"snippet"|Body"/, 'no subject, snippet or body is stored');

  const gmail = readGmailMetadata(result.file, 'synthetic');
  const reply = gmail.observations.find(row => row.providerMessageId === 'm2');
  assert.deepEqual({ ...reply }, { timestamp: '2026-10-06T10:00:00.000Z', direction: 'received', from: 'cy@example.invalid',
    to: [owner], cc: ['dee@example.invalid'], bcc: [], providerMessageId: 'm2', providerThreadId: 't-cy', providerHistoryId: null,
    internalDate: null, labelIds: ['INBOX'], directionEvidence: ['no SENT label; sender is not the owner-confirmed account'],
    headerNames: [{ address: 'cy@example.invalid', name: 'Cy Fixture' }, { address: owner, name: 'Owner Fixture' }],
    headerNameSource: GWSCLI_NAME_PROVENANCE }, 'the list form gives names; an address not on the message is dropped');
  assert.deepEqual(gmail.observations.find(row => row.providerMessageId === 'm1').headerNames,
    [{ address: 'cy@example.invalid', name: 'Cy F' }], 'a single listed name is kept');
  assert.equal(gmail.observations.find(row => row.providerMessageId === 'm3').headerNames, undefined);
  assert.ok(gmail.observations.every(row => row.nativeHeaders === undefined), 'no payload.headers are reconstructed');
  assert.ok(!gmail.observations.some(row => row.providerMessageId === 'm5'));
  assert.equal(gmail.nativeProvenance.nameProvenance, GWSCLI_NAME_PROVENANCE);
  assert.equal(gmail.nativeProvenance.retrieval.cursorComplete, true);
  assert.equal(gmail.accountEvidence, 'owner-confirmed');
  assert.match(gmail.nativeProvenance.gaps.join('\n'), /1 display names were dropped/);
  assert.deepEqual(gmailAddressNames(gmail, null).get('cy@example.invalid'), { name: 'Cy Fixture', source: 'headers' },
    'the latest human name wins');

  const model = connectionModel({ observations: null, timeZone: 'UTC', contacts: [], gmail });
  const cy = model.nodes.find(node => node.label === 'Cy Fixture');
  assert.ok(cy && cy.platforms.includes('gmail') && !cy.nameMissing, 'the Gmail-only person is named on the chart');
  assert.equal(model.nodes.find(node => node.label === 'noname@example.invalid').nameMissing, true);
  assert.equal(model.nodes.find(node => node.label === 'Shop Orders').business, 'automated', 'role senders stay excluded');
});

test('the call budget stops a run with recorded gaps, and rerunning resumes it', t => {
  const folder = tempFolder(t, 'gmail-gwscli-resume-synthetic-'), fake = mailbox(), now = clock();
  const first = retrieveGmailMetadata(options(folder, 4), { execute: fake.execute, now });
  assert.equal(first.status, 'partial');
  assert.equal(first.exitCode, 2);
  assert.equal(first.stopped, 'call budget reached');
  assert.match(first.gaps.join('\n'), /47 of 50 threads are not yet read/);
  assert.deepEqual(first.progress, { discovered: 50, expanded: 3, remaining: 47, searching: 2, months: 2, callsPerRun: 4,
    minimumRuns: 13, beyondFolderLimit: false });
  assert.deepEqual(first.months.map(month => month.status), ['partial', 'missing']);
  const partial = readGmailMetadata(first.file, 'synthetic');
  assert.equal(partial.coverage.completeness, 'partial');
  assert.match(partial.nativeProvenance.gaps.join('\n'), /47 found threads were not read/);
  assert.deepEqual(partial.observations.map(row => row.providerMessageId), ['m3', 'm4', 'p0']);
  const before = new Map(fs.readdirSync(path.join(folder, 'responses'))
    .map(name => [name, fs.readFileSync(path.join(folder, 'responses', name))]));
  const spent = retrieveGmailMetadata(options(folder, 4), { execute: fake.execute, now });
  assert.equal(spent.calls, 4, 'the approved call budget is a total across reruns');
  assert.match(spent.gaps.join('\n'), /47 of 50 threads are not yet read; the approved budget is spent/);
  const legacy = JSON.parse(fs.readFileSync(first.file, 'utf8'));
  for (const partition of legacy.partitions) {
    delete partition.threadIds;
    delete partition.omittedCount;
  }
  fs.writeFileSync(first.file, JSON.stringify(legacy));
  const second = retrieveGmailMetadata(options(folder), { execute: fake.execute, now });
  assert.equal(second.status, 'finished');
  assert.equal(second.calls, 3 + 55, 'nothing is requested twice');
  for (const [name, bytes] of before) assert.ok(fs.readFileSync(path.join(folder, 'responses', name)).equals(bytes));
  assert.throws(() => retrieveGmailMetadata({ ...options(folder), start: '2026-09-01' }, { execute: fake.execute, now }),
    (error: unknown) => errorCode(error) === 'resume_mismatch');
  const manifest = path.join(folder, 'gmail-gwscli-metadata.json');
  const responses = fs.readdirSync(path.join(folder, 'responses'));
  fs.appendFileSync(path.join(folder, 'responses', responses[responses.length - 1]), ' ');
  assert.throws(() => readGmailMetadata(manifest, 'synthetic'), (error: unknown) => errorCode(error) === 'snapshot_conflict');
});

test('search failures retry the same page with backoff, keep known newer threads, and continue to older months', t => {
  const folder = tempFolder(t, 'gmail-gwscli-search-synthetic-'), fake = mailbox(), now = clock();
  const delays: number[] = [], cursors: string[] = [];
  let fail = true;
  const execute = (args: string[]) => {
    const token = parseGwscli(args).flags.get('pageToken')?.[0];
    if (token) cursors.push(token);
    if (token && fail) throw new CollectionError('gwscli_failed', 'Synthetic search failure');
    return fake.execute(args);
  };
  const first = retrieveGmailMetadata(options(folder), { execute, now, sleep: ms => delays.push(ms) });
  assert.deepEqual(delays, [1000, 2000]);
  assert.deepEqual(cursors, ['page-50', 'page-50', 'page-50']);
  assert.equal(first.calls, 56);
  assert.equal(first.exitCode, 2);
  assert.deepEqual(first.months.map(({ status, found, read, searchFailed }) => [status, found, read, searchFailed]),
    [['partial', 50, 50, true], ['complete', 1, 1, false]]);
  assert.equal(readGmailMetadata(first.file, 'synthetic').observations.length, 52);
  fail = false;
  const second = retrieveGmailMetadata(options(folder), { execute, now });
  assert.equal(second.exitCode, 0);
  assert.equal(second.calls, first.calls + 5, 'only the failed page and four previously unknown threads are fetched');
  assert.deepEqual(cursors, ['page-50', 'page-50', 'page-50', 'page-50']);
});

test('an interrupted expansion resumes without re-reading committed pages or threads shared by two months', t => {
  const folder = tempFolder(t, 'gmail-gwscli-interrupted-synthetic-'), now = clock();
  const fake = fakeGmail([
    { id: 'shared', messages: [sent('oct', '2026-10-05T10:00:00Z', 'a@example.invalid'),
      sent('nov', '2026-11-05T10:00:00Z', 'a@example.invalid')] },
    { id: 'nov-only', messages: [sent('nov2', '2026-11-06T10:00:00Z', 'b@example.invalid')] }
  ]);
  assert.throws(() => retrieveGmailMetadata(options(folder), { now, execute: args => {
    if (args.includes('nov-only')) throw new Error('synthetic interruption');
    return fake.execute(args);
  } }), /synthetic interruption/);
  const result = retrieveGmailMetadata(options(folder), { now, execute: fake.execute });
  assert.deepEqual(fake.calls.map(call => call.flags.get('query')?.[0] ?? call.flags.get('threadId')?.[0]), [
    'after:2026/11/01 before:2026/12/01', 'shared', 'nov-only', 'after:2026/10/01 before:2026/11/01'
  ]);
  assert.equal(result.calls, 5, 'the interrupted attempt consumes a call too');
  assert.deepEqual(result.months.map(({ status, found, read }) => [status, found, read]),
    [['complete', 2, 2], ['complete', 1, 1]]);
});

test('searches failing in month after month stop the run early instead of spending the budget', t => {
  const folder = tempFolder(t, 'gmail-gwscli-broken-search-synthetic-'), delays: number[] = [];
  const execute = () => { throw new CollectionError('gwscli_failed', 'Synthetic search failure'); };
  const result = retrieveGmailMetadata({ ...options(folder), start: '2026-01-01' }, { execute, now: clock(), sleep: ms => delays.push(ms) });
  assert.equal(result.calls, 6, 'two months of three tries each, not three tries for all eleven months');
  assert.deepEqual(delays, [1000, 2000, 1000, 2000]);
  assert.match(result.stopped, /searches keep failing/);
  assert.equal(result.exitCode, 2);
  assert.deepEqual(result.months.map(month => month.status), Array(11).fill('missing'));
  assert.deepEqual(result.months.slice(0, 3).map(month => month.searchFailed), [true, true, false]);
});

test('a budget-limited newest-first run is a partial snapshot that merges with another saved run', t => {
  const parent = tempFolder(t, 'gmail-gwscli-merge-synthetic-'), fake = mailbox(), now = clock();
  const newer = path.join(parent, 'newer'), older = path.join(parent, 'older');
  fs.mkdirSync(newer);
  fs.mkdirSync(older);
  assert.equal(retrieveGmailMetadata({ ...options(newer, 3), start: '2026-11-01' }, { execute: fake.execute, now }).exitCode, 2);
  assert.equal(retrieveGmailMetadata({ ...options(older), end: '2026-11-01' }, { execute: fake.execute, now }).exitCode, 0);
  const { gmail, files } = readGmailSnapshots([parent], 'synthetic');
  assert.equal(files.length, 2);
  const saved = files.flatMap(file => readGmailMetadata(file, 'synthetic').observations.map(row => row.providerMessageId));
  assert.ok(saved.includes('m3') && saved.includes('m1'), 'both the partial newer month and the older month have saved messages');
  assert.deepEqual(gmail.observations.map(row => row.providerMessageId).sort(), [...new Set(saved)].sort());
  assert.equal(gmail.coverage.completeness, 'partial');
});

// Newest message first in each month, as Gmail search returns it: 60 November threads (two pages), 3 October and 2 September.
function busyMailbox() {
  const month = (prefix: string, count: number, day: (index: number) => string) => Array.from({ length: count }, (_, index) => ({
    id: `${prefix}${index}`, messages: [sent(`${prefix}m${index}`, day(index), `${prefix}${index}@example.invalid`)] }));
  return fakeGmail([...month('n', 60, index => `2026-11-${String(28 - Math.floor(index / 3)).padStart(2, '0')}T09:00:00Z`),
    ...month('o', 3, index => `2026-10-${12 - index}T09:00:00Z`), ...month('s', 2, index => `2026-09-0${5 - index}T09:00:00Z`)]);
}
const busyOptions = (output: string, maxCalls: number) => ({ ...options(output, maxCalls), start: '2026-09-01' });
const asked = (calls: { flags: Map<string, string[]> }[]) => calls.map(call => call.flags.get('threadId')?.[0] ?? 'search');

// The earlier producer's discovery ledger: September and October searched, November's first page only, no thread read.
// Threads in `failed` are marked as failing on that earlier run.
function discoveryLedger(folder: string, failed = new Set<string>()) {
  const fake = busyMailbox(), at = '2026-12-02T00:00:00.000Z', responses: unknown[] = [];
  const threads: { id: string; response: number | null; failed?: boolean }[] = [];
  fs.mkdirSync(path.join(folder, 'responses'));
  const partitions = [['2026-09-01', '2026-10-01'], ['2026-10-01', '2026-11-01'], ['2026-11-01', '2026-12-01']].map(([start, end], index) => {
    const query = `after:${start.replace(/-/g, '/')} before:${end.replace(/-/g, '/')}`;
    const bytes = fake.execute(['gmail', 'search_threads', '--query', query, '--pageSize', '50', '--view', 'THREAD_VIEW_IDS_ONLY']);
    const file = `responses/${String(index + 1).padStart(5, '0')}-search_threads.json`;
    fs.writeFileSync(path.join(folder, file), bytes);
    responses.push({ file, command: 'search_threads', partition: index, threadId: null,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, at });
    const page = JSON.parse(bytes.toString('utf8'));
    const threadIds: string[] = page.threads.map((thread: { id: string }) => thread.id);
    for (const id of threadIds) threads.push({ id, response: null, ...(failed.has(id) ? { failed: true } : {}) });
    return { start, end, query, pages: 1, nextPageToken: page.nextPageToken ?? null, done: !page.nextPageToken, capped: false,
      threadIds, omittedCount: 0 };
  });
  fs.writeFileSync(path.join(folder, 'gmail-gwscli-metadata.json'), JSON.stringify({ schemaVersion: 2, dataClass: 'synthetic',
    kind: 'gmail-gwscli-metadata', source: 'email', connector: 'gwscli-gmail-metadata-only-v1', account: owner,
    accountEvidence: 'owner-confirmed', window: { start: '2026-09-01', end: '2026-12-01' }, budget: { maxCalls: 3, maxMinutes: 45 },
    status: 'partial', startedAt: at, updatedAt: at, calls: 3, activeMs: 3000, partitions, threads, omitted: [], responses, gaps: [] }));
}

test('a call budget smaller than discovery still reads found threads, fresh or resumed from a discovery ledger', t => {
  const parent = tempFolder(t, 'gmail-gwscli-finite-synthetic-'), now = clock();
  const fresh = path.join(parent, 'fresh'), resumed = path.join(parent, 'resumed');
  fs.mkdirSync(fresh);
  fs.mkdirSync(resumed);
  // Discovery alone takes four searches (two November pages, October, September); three calls cannot finish it.
  const freshFake = busyMailbox();
  const first = retrieveGmailMetadata(busyOptions(fresh, 3), { execute: freshFake.execute, now });
  assert.deepEqual(asked(freshFake.calls), ['search', 'n0', 'n1'], 'newest found threads are read before discovery finishes');
  assert.deepEqual(first.progress, { discovered: 50, expanded: 2, remaining: 48, searching: 3, months: 3, callsPerRun: 3,
    minimumRuns: 17, beyondFolderLimit: false });

  // n1 failed on the earlier run and n2 did not; n1 is newer, so it is still read before n2.
  discoveryLedger(resumed, new Set(['n1']));
  const fake = busyMailbox();
  const backlog = retrieveGmailMetadata(busyOptions(resumed, 3 + 20), { execute: fake.execute, now });
  assert.deepEqual(asked(fake.calls), Array.from({ length: 20 }, (_, index) => `n${index}`),
    'a resume reads the ledger newest first, previously failed or not, and searches nothing while found threads remain');
  assert.equal(backlog.stopped, 'call budget reached');
  assert.deepEqual(backlog.progress, { discovered: 55, expanded: 20, remaining: 35, searching: 1, months: 3, callsPerRun: 20,
    minimumRuns: 2, beyondFolderLimit: false });
  const next = retrieveGmailMetadata(busyOptions(resumed, 3 + 20 + 40), { execute: fake.execute, now });
  assert.deepEqual(asked(fake.calls).slice(20), [...Array.from({ length: 30 }, (_, index) => `n${index + 20}`), 'o0', 'o1', 'o2',
    's0', 's1', 'search', 'n50', 'n51', 'n52', 'n53'], 'the remaining ledger is read before November is searched further');
  const reads = fake.calls.map(call => call.flags.get('threadId')?.[0]).filter(Boolean);
  assert.equal(new Set(reads).size, reads.length, 'no thread is read twice across runs');
  assert.deepEqual(next.progress, { discovered: 65, expanded: 59, remaining: 6, searching: 0, months: 3, callsPerRun: 40,
    minimumRuns: 1, beyondFolderLimit: false });

  const { gmail, files } = readGmailSnapshots([parent], 'synthetic');
  assert.equal(files.length, 2);
  assert.equal(gmail.observations.length, 59, 'both partial runs merge by message ID without loss');
  assert.equal(gmail.coverage.completeness, 'partial');
});

test('a second budgeted folder continues discovery and expansion without re-reading threads or losing messages', t => {
  const parent = tempFolder(t, 'gmail-gwscli-seeded-synthetic-'), fake = busyMailbox(), now = clock();
  const earlier = path.join(parent, 'first'), later = path.join(parent, 'second');
  fs.mkdirSync(earlier);
  fs.mkdirSync(later);
  discoveryLedger(earlier);
  const first = retrieveGmailMetadata(busyOptions(earlier, 35), { execute: fake.execute, now });
  assert.equal(first.calls, 35);
  assert.equal(first.exitCode, 2);
  assert.deepEqual(asked(fake.calls), Array.from({ length: 32 }, (_, index) => `n${index}`));
  assert.deepEqual(first.progress, { discovered: 55, expanded: 32, remaining: 23, searching: 1, months: 3, callsPerRun: 32,
    minimumRuns: 1, beyondFolderLimit: false });
  const originals = savedText(earlier);

  const continuation = { ...busyOptions(later, 35), seedFrom: earlier };
  const second = retrieveGmailMetadata(continuation, { execute: fake.execute, now });
  assert.equal(second.exitCode, 0);
  assert.equal(second.calls, 34, 'the new folder has its own call budget');
  const newCalls = fake.calls.slice(32);
  assert.deepEqual(asked(newCalls), [
    ...Array.from({ length: 18 }, (_, index) => `n${index + 32}`), 'o0', 'o1', 'o2', 's0', 's1',
    'search', ...Array.from({ length: 10 }, (_, index) => `n${index + 50}`),
  ], 'all saved discoveries are read newest first before searching again');
  assert.deepEqual(newCalls[23].flags.get('pageToken'), ['page-50']);
  assert.deepEqual(second.progress, { discovered: 65, expanded: 65, remaining: 0, searching: 0, months: 3, callsPerRun: 35,
    minimumRuns: 0, beyondFolderLimit: false });
  assert.deepEqual(second.months.map(({ status, found, read }) => [status, found, read]),
    [['complete', 60, 60], ['complete', 3, 3], ['complete', 2, 2]]);
  assert.equal(retrieveGmailMetadata(continuation, { execute: fake.execute, now }).calls, second.calls,
    'repeating the continuation command resumes the new folder, not the seed');
  assert.equal(fake.calls.length, 66, '65 unique expansions and one search across the two invocations');
  assert.equal(savedText(earlier), originals, 'the earlier manifest and provider response bytes are untouched');

  const firstCopy = readGmailMetadata(first.file, 'synthetic'), secondCopy = readGmailMetadata(second.file, 'synthetic');
  assert.equal(firstCopy.observations.length, 32);
  assert.equal(secondCopy.observations.length, 33, 'a continuation contains only its own responses');
  assert.throws(() => readGmailSnapshots([second.file], 'synthetic'), /include every run folder/);
  const { gmail, files } = readGmailSnapshots([parent], 'synthetic');
  assert.equal(files.length, 2);
  assert.deepEqual(gmail.observations.map(row => row.providerMessageId).sort(),
    ([['n', 60], ['o', 3], ['s', 2]] as const).flatMap(([prefix, count]) =>
      Array.from({ length: count }, (_, index) => `${prefix}m${index}`)).sort());
});

test('a long chain stays importable and stores only changes from each folder', t => {
  const parent = tempFolder(t, 'gmail-gwscli-long-chain-synthetic-'), now = clock();
  const fake = fakeGmail(Array.from({ length: 51 }, (_, index) => ({ id: `t${index}`,
    messages: [sent(`m${index}`, '2026-11-03T09:00:00Z', 'person@example.invalid')] })));
  let previous: string | undefined;
  const files: string[] = [];
  for (let index = 0; index < 53; index++) {
    const output = fs.mkdtempSync(path.join(parent, 'run-'));
    const result = retrieveGmailMetadata({ ...options(output, 1), start: '2026-11-01', seedFrom: previous },
      { execute: fake.execute, now });
    assert.equal(result.exitCode, index === 52 ? 0 : 2);
    previous = output;
    files.push(result.file);
  }
  const deltas: { partitions: { threadIds: string[] }[]; threads: unknown[] }[] =
    files.map(file => JSON.parse(fs.readFileSync(file, 'utf8')));
  assert.equal(deltas.reduce((sum, ledger) => sum + ledger.partitions[0].threadIds.length, 0), 51);
  assert.equal(deltas.reduce((sum, ledger) => sum + ledger.threads.length, 0), 102);
  assert.throws(() => readGmailSnapshots(files.filter((_, index) => index !== 1), 'synthetic'), /include every run folder/);
  const merged = readGmailSnapshots([parent], 'synthetic').gmail;
  const expected = Array.from({ length: 51 }, (_, index) => `m${index}`).sort();
  assert.deepEqual(merged.observations.map(row => row.providerMessageId).sort(), expected);
  assert.equal(new Set(asked(fake.calls).filter(id => id !== 'search')).size, 51);
  assert.equal(fake.calls.length, 53);
});

test('verification stops continuation at a missing or changed earlier response', t => {
  const parent = tempFolder(t, 'gmail-gwscli-seed-response-synthetic-'), fake = busyMailbox(), now = clock();
  const earlier = fs.mkdtempSync(path.join(parent, 'first-')), later = fs.mkdtempSync(path.join(parent, 'second-'));
  const dependencies = { execute: fake.execute, now };
  const first = retrieveGmailMetadata(busyOptions(earlier, 2), dependencies);
  const continuation = { ...busyOptions(later, 1), seedFrom: earlier };
  const { responses }: { responses: { file: string }[] } = JSON.parse(fs.readFileSync(first.file, 'utf8'));
  for (const response of responses) {
    const saved = path.join(earlier, response.file), bytes = fs.readFileSync(saved);
    fs.unlinkSync(saved);
    assert.throws(() => retrieveGmailMetadata(continuation, dependencies), /response is missing/);
    fs.writeFileSync(saved, Buffer.concat([bytes, Buffer.from('\n')]));
    assert.throws(() => retrieveGmailMetadata(continuation, dependencies), /response changed/);
    fs.writeFileSync(saved, bytes);
  }
  assert.equal(fake.calls.length, 2, 'verification does not use an approved Gmail call');
  assert.deepEqual(fs.readdirSync(later), []);
});

test('a fresh folder retries a discovered newer thread before unattempted older threads', t => {
  const parent = tempFolder(t, 'gmail-gwscli-seed-retry-synthetic-'), fake = busyMailbox(), now = clock();
  const first = fs.mkdtempSync(path.join(parent, 'first-')), second = fs.mkdtempSync(path.join(parent, 'second-'));
  const firstRun = retrieveGmailMetadata(busyOptions(first, 2), { now, execute(args) {
    if (args.includes('n0')) throw new CollectionError('gwscli_failed', 'Synthetic newest thread failure.');
    return fake.execute(args);
  } });
  assert.equal(firstRun.progress.expanded, 0);
  const next = retrieveGmailMetadata({ ...busyOptions(second, 1), seedFrom: first }, { execute: fake.execute, now });
  assert.deepEqual(asked(fake.calls), ['search', 'n0']);
  assert.equal(next.progress.expanded, 1);
});

test('a persistently unreadable thread cannot consume every new one-call budget', t => {
  const parent = tempFolder(t, 'gmail-gwscli-seed-deferred-synthetic-'), fake = busyMailbox(), now = clock();
  const run = (maxCalls: number, seedFrom?: string) => {
    const output = fs.mkdtempSync(path.join(parent, 'run-'));
    const result = retrieveGmailMetadata({ ...busyOptions(output, maxCalls), seedFrom }, { now, execute(args) {
      if (args.includes('n0')) throw new CollectionError('gwscli_failed', 'Synthetic deleted thread.');
      return fake.execute(args);
    } });
    return { output, result };
  };
  const first = run(2), second = run(1, first.output), third = run(1, second.output);
  assert.equal(second.result.progress.expanded, 0, 'the first retry keeps its newest-first position');
  assert.deepEqual(asked(fake.calls), ['search', 'n1']);
  assert.equal(third.result.progress.expanded, 1);
  const backlog = run(48, third.output), nextPage = run(1, backlog.output);
  assert.equal(backlog.result.progress.expanded, 49);
  assert.deepEqual(fake.calls.at(-1).flags.get('pageToken'), ['page-50'], 'the saved cursor also progresses despite the failure');
  const later = run(1, nextPage.output);
  assert.equal(asked(fake.calls).at(-1), 'n50');
  assert.equal(later.result.progress.expanded, 50);
  assert.match(later.result.gaps.join('\n'), /1 threads could not be read/);
});

test('seeding refuses a different scope, an active source or an unrelated existing destination before Gmail calls', t => {
  const parent = tempFolder(t, 'gmail-gwscli-seed-guard-synthetic-'), fake = mailbox(), now = clock();
  const earlier = path.join(parent, 'earlier'), later = path.join(parent, 'later');
  fs.mkdirSync(earlier);
  fs.mkdirSync(later);
  const dependencies = { execute: fake.execute, now };
  retrieveGmailMetadata(options(earlier, 2), dependencies);
  const continuation = { ...options(later, 2), seedFrom: earlier };
  assert.throws(() => retrieveGmailMetadata({ ...continuation, start: '2026-09-01' }, dependencies),
    (error: unknown) => errorCode(error) === 'resume_mismatch');
  const lock = path.join(earlier, 'gmail-gwscli.lock');
  fs.writeFileSync(lock, 'synthetic active run');
  assert.throws(() => retrieveGmailMetadata(continuation, dependencies), (error: unknown) => errorCode(error) === 'run_locked');
  fs.unlinkSync(lock);
  assert.deepEqual(fs.readdirSync(later), []);
  retrieveGmailMetadata(options(later, 1), dependencies);
  const originals = savedText(later);
  assert.throws(() => retrieveGmailMetadata(continuation, dependencies), (error: unknown) => errorCode(error) === 'resume_mismatch');
  assert.equal(savedText(later), originals);
  assert.equal(fake.calls.length, 3, 'invalid invocations never call Gmail');
});

test('backoff and time-limited calls share the cumulative budget across reruns', t => {
  const folder = tempFolder(t, 'gmail-gwscli-time-synthetic-'), fake = mailbox();
  let at = Date.parse('2026-12-02T00:00:00Z');
  const now = () => at, delays: number[] = [], timeouts: number[] = [];
  const execute = (args: string[], { timeoutMs }: { timeoutMs: number }) => {
    const query = parseGwscli(args).flags.get('query')?.[0];
    timeouts.push(timeoutMs);
    if (query?.includes('after:2026/11/01')) {
      at += 500;
      throw new CollectionError('gwscli_failed', 'Synthetic search failure');
    }
    at += timeoutMs;
    return fake.execute(args);
  };
  const bounded = { ...options(folder), maxMinutes: 0.05 };
  const dependencies = { execute, now, sleep: (ms: number) => { delays.push(ms); at += ms; } };
  const first = retrieveGmailMetadata(bounded, dependencies);
  assert.deepEqual(delays, [1000], 'the second delay will not fit, so the older month can use the remaining time');
  assert.deepEqual(timeouts, [3000, 1500, 1000]);
  assert.equal(first.stopped, 'time budget reached');
  assert.deepEqual(first.months.map(({ status, searchFailed }) => [status, searchFailed]), [['missing', true], ['partial', false]]);
  at += 60000;
  assert.equal(retrieveGmailMetadata(bounded, dependencies).calls, 3);
  assert.deepEqual(timeouts, [3000, 1500, 1000], 'idle time does not replenish the spent budget');
});

test('a thread gwscli cannot read is skipped and retried later, and a date after retrieval is not trusted', t => {
  const folder = tempFolder(t, 'gmail-gwscli-failure-synthetic-'), now = clock();
  const fake = fakeGmail([
    { id: 't-a', messages: [sent('a1', '2026-10-05T10:00:00Z', 'a@example.invalid'), sent('a2', '2027-03-01T00:00:00Z', 'a@example.invalid')] },
    { id: 't-gone', messages: [sent('g1', '2026-10-06T10:00:00Z', 'g@example.invalid')] },
    { id: 't-b', messages: [sent('b1', '2026-10-07T10:00:00Z', 'b@example.invalid')] }]);
  let gone = true;
  const execute = (args: string[]) => {
    if (gone && args.includes('t-gone')) throw new CollectionError('gwscli_failed', 'Official gwscli get_thread failed.');
    return fake.execute(args);
  };
  const first = retrieveGmailMetadata(options(folder), { execute, now });
  assert.equal(first.status, 'partial');
  assert.match(first.gaps.join('\n'), /1 threads could not be read/);
  const gmail = readGmailMetadata(first.file, 'synthetic');
  assert.deepEqual(gmail.observations.map(row => row.providerMessageId).sort(), ['a1', 'a2', 'b1'], 'later threads are still read');
  assert.equal(gmail.observations.find(row => row.providerMessageId === 'a2').timestamp, null);
  assert.match(gmail.nativeProvenance.gaps.join('\n'), /1 messages are dated after retrieval/);
  gone = false;
  const second = retrieveGmailMetadata(options(folder), { execute, now });
  assert.equal(second.status, 'finished');
  assert.equal(second.calls, first.calls + 1, 'only the failed thread is retried');

  const failing = fakeGmail([{ id: 't-a', messages: [sent('a1', '2026-10-05T10:00:00Z', 'a@example.invalid')] },
    { id: 't-b', messages: [sent('b1', '2026-10-06T10:00:00Z', 'b@example.invalid')] },
    { id: 't-c', messages: [sent('c1', '2026-10-07T10:00:00Z', 'c@example.invalid')] },
    { id: 't-d', messages: [sent('d1', '2026-10-08T10:00:00Z', 'd@example.invalid')] }]);
  const broken = (args: string[]) => {
    if (args[1] === 'get_thread') throw new CollectionError('gwscli_failed', 'Official gwscli get_thread failed.');
    return failing.execute(args);
  };
  assert.throws(() => retrieveGmailMetadata(options(tempFolder(t, 'gmail-gwscli-broken-synthetic-')), { execute: broken, now }),
    (error: unknown) => errorCode(error) === 'gwscli_failed', 'consecutive failures stop the run');
});

test('a gwscli response carrying subject, snippet or body is never saved', t => {
  const folder = tempFolder(t, 'gmail-gwscli-content-synthetic-'), fake = mailbox();
  // A CLI that ignores --messageFormat and answers in its default PLAIN_TEXT format.
  const ignoring = (args: string[]) => fake.execute(args.map(arg => arg === 'METADATA_ONLY' ? 'PLAIN_TEXT' : arg));
  assert.throws(() => retrieveGmailMetadata(options(folder), { execute: ignoring, now: clock() }),
    (error: unknown) => errorCode(error) === 'gmail_content_returned');
  assert.doesNotMatch(savedText(folder), /SECRET/);
  const gmail = readGmailMetadata(path.join(folder, 'gmail-gwscli-metadata.json'), 'synthetic');
  assert.equal(gmail.observations.length, 0);
  assert.match(gmail.nativeProvenance.gaps.join('\n'), /50 of 50 threads are not yet read/);
});
