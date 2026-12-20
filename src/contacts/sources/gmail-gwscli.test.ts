import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
    'after:2026/11/01 before:2026/12/01', 'after:2026/11/01 before:2026/12/01', 't-noname', 't-shop',
    ...Array.from({ length: 52 }, (_, index) => `t-pad-${index}`), 'after:2026/10/01 before:2026/11/01', 't-cy'
  ]);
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
  assert.match(first.gaps.join('\n'), /52 of 54 threads are not yet read/);
  assert.deepEqual(first.months.map(month => month.status), ['partial', 'missing']);
  const partial = readGmailMetadata(first.file, 'synthetic');
  assert.equal(partial.coverage.completeness, 'partial');
  assert.match(partial.nativeProvenance.gaps.join('\n'), /52 found threads were not read/);
  assert.deepEqual(partial.observations.map(row => row.providerMessageId), ['m3', 'm4']);
  const before = new Map(fs.readdirSync(path.join(folder, 'responses'))
    .map(name => [name, fs.readFileSync(path.join(folder, 'responses', name))]));
  const spent = retrieveGmailMetadata(options(folder, 4), { execute: fake.execute, now });
  assert.equal(spent.calls, 4, 'the approved call budget is a total across reruns');
  assert.match(spent.gaps.join('\n'), /52 of 54 threads are not yet read; the approved budget is spent/);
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
  assert.match(gmail.nativeProvenance.gaps.join('\n'), /54 of 54 threads are not yet read/);
});
