import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { tempFolder } from '../dev/fixtures.ts';
import { CollectionError, errorCode } from '../core/lib.ts';
import { fakeGmail, gmailQuery, parseGwscli, type FakeGmailMessage } from '../dev/fake-gwscli.ts';
import { executeGwscli, retrieveGmailMetadata, GWSCLI_NAME_PROVENANCE, PEOPLE_EXCLUSIONS } from './gmail-gwscli.ts';
import { gmailAddressNames, readGmailMetadata } from './gmail-metadata.ts';
import { readGmailSnapshots } from './gmail-snapshots.ts';

// Synthetic mailbox and Sheet only; no test runs the real gwscli or reads a real account.
const owner = 'owner@example.invalid', secret = { subject: 'SECRET-SUBJECT', snippet: 'SECRET-SNIPPET', plaintextBody: 'SECRET-BODY' };
const amy = 'amy@example.invalid', ben = 'ben@example.invalid', cat = 'cat@example.invalid';
const message = (id: string, date: string, sender: string, to: string[], labelIds: string[],
  extra: Partial<FakeGmailMessage> = {}): FakeGmailMessage => ({ id, date, labelIds, sender, toRecipients: to, ...secret, ...extra });
const sent = (id: string, date: string, to: string, extra: Partial<FakeGmailMessage> = {}) =>
  message(id, date, owner, [to], ['SENT'], extra);
const received = (id: string, date: string, from: string, labels: string[] = ['INBOX']) => message(id, date, from, [owner], labels);

// Sheet contacts: Amy, Ben and Cat (Cat has no mail in the window), a business and the owner. Others are reached only
// through sent mail: Dan (two threads), Eve, and Fay, who shares a seven-message thread with Ben.
function mailbox(extra: Record<string, FakeGmailMessage[]> = {}) {
  return fakeGmail(([
    { id: 't-amy-new', messages: [message('m-amy2', '2026-11-20T09:00:00Z', amy, [owner], ['INBOX', 'CATEGORY_PERSONAL'],
      { addressDisplayNames: [{ emailAddress: amy, displayName: 'Amy Fixture' }] })] },
    { id: 't-amy-old', messages: [sent('m-amy1', '2026-10-10T09:00:00Z', amy)] },
    { id: 't-ben', messages: [sent('m-ben1', '2026-11-15T09:00:00Z', ben), received('m-ben2', '2026-11-16T09:00:00Z', ben)] },
    // Ben's newest message opens a long thread; a search summary shows only its five newest (Fay) messages.
    { id: 't-long', messages: [received('m-l0', '2026-11-17T09:00:00Z', ben), ...Array.from({ length: 6 }, (_, index) =>
      index % 2 ? received(`m-l${index + 1}`, `2026-11-${18 + index}T09:00:00Z`, 'fay@example.invalid') :
        sent(`m-l${index + 1}`, `2026-11-${18 + index}T09:00:00Z`, 'fay@example.invalid'))] },
    { id: 't-dan-new', messages: [sent('m-dan2', '2026-11-18T10:00:00Z', 'dan@example.invalid')] },
    { id: 't-dan-old', messages: [sent('m-dan1', '2026-10-20T09:00:00Z', 'dan@example.invalid')] },
    { id: 't-eve', messages: [sent('m-eve', '2026-11-05T09:00:00Z', 'eve@example.invalid', { ccRecipients: ['dan@example.invalid'] })] },
    // Promotions, notifications and junk, several of them from or to Sheet contacts.
    { id: 't-promo', messages: [received('m-promo', '2026-11-25T09:00:00Z', 'deals@shop.example', ['INBOX', 'CATEGORY_PROMOTIONS'])] },
    { id: 't-amy-promo', messages: [received('m-amy-promo', '2026-11-28T09:00:00Z', amy, ['INBOX', 'CATEGORY_PROMOTIONS'])] },
    { id: 't-social', messages: [received('m-social', '2026-11-27T09:00:00Z', ben, ['INBOX', 'CATEGORY_SOCIAL'])] },
    { id: 't-updates', messages: [message('m-updates', '2026-11-24T09:00:00Z', 'receipts@shop.example', [owner, cat],
      ['INBOX', 'CATEGORY_UPDATES'])] },
    { id: 't-forums', messages: [received('m-forums', '2026-11-29T09:00:00Z', amy, ['INBOX', 'CATEGORY_FORUMS'])] },
    { id: 't-spam', messages: [received('m-spam', '2026-11-30T09:00:00Z', ben, ['SPAM'])] },
    { id: 't-trash', messages: [message('m-trash', '2026-11-29T10:00:00Z', owner, ['dan@example.invalid'], ['SENT', 'TRASH'])] }
      ] as { id: string; messages: FakeGmailMessage[] }[]).map(thread => ({ ...thread, messages: [...thread.messages, ...(extra[thread.id] ?? [])] })));
}
const JUNK = ['t-promo', 't-amy-promo', 't-social', 't-updates', 't-forums', 't-spam', 't-trash'];
const WINDOW = 'after:2026/10/01 before:2026/12/01';
const CONTACTS_QUERY = `{from:${amy} to:${amy} from:${ben} to:${ben} from:${cat} to:${cat}} ${WINDOW} ${PEOPLE_EXCLUSIONS}`;
const SENT_QUERY = `{in:sent from:me} ${WINDOW} ${PEOPLE_EXCLUSIONS}`;

function writeSheet(folder: string) {
  const file = path.join(folder, 'sheet.json');
  const headers = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows',
    'Household (review)', 'Business'];
  const row = (id: string, name: string, emails: string[], business: boolean | '' = '') => [id, name, '[]',
    JSON.stringify(emails.map(value => ({ label: 'home', value }))), '[]', '[]', '[]', '', business];
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', kind: 'google-sheets-contacts',
    spreadsheetId: 'synthetic-sheet', selectedTab: 'Contacts', retrievedAt: null, asOf: null, tabs: [{ title: 'Contacts', values: [
      headers, row('c1', 'Amy Fixture', [amy]), row('c2', 'Ben Fixture', [ben]), row('c3', 'Cat Fixture', [cat]),
      row('c4', 'Shop', ['orders@shop.example'], true), row('c5', 'Owner Fixture', [owner])] }] }));
  return file;
}
const clock = () => { let at = Date.parse('2026-12-02T00:00:00Z'); return () => (at += 1000); };
const options = (output: string, sheet: string, maxCalls = 2000) => ({ account: owner, start: '2026-10-01', end: '2026-12-01',
  maxCalls, maxMinutes: 45, output, sheet, dataClass: 'synthetic' });
const asked = (calls: { flags: Map<string, string[]> }[]) => calls.map(call =>
  call.flags.get('threadId')?.[0] ?? (call.flags.get('query')?.[0] === CONTACTS_QUERY ? 'contacts' :
    call.flags.get('query')?.[0] === SENT_QUERY ? 'sent' : call.flags.get('query')?.[0]));
const reads = (calls: { command: string; flags: Map<string, string[]> }[]) =>
  calls.filter(call => call.command === 'get_thread').map(call => call.flags.get('threadId')[0]);
const savedText = (folder: string) => fs.readdirSync(path.join(folder, 'responses'))
  .map(name => fs.readFileSync(path.join(folder, 'responses', name), 'utf8')).join('\n') +
  fs.readFileSync(path.join(folder, 'gmail-gwscli-metadata.json'), 'utf8');
const ALL_MESSAGES = ['m-l0', 'm-l1', 'm-l2', 'm-l3', 'm-l4', 'm-l5', 'm-l6', 'm-amy2', 'm-dan2', 'm-eve'].sort();
const newFolder = (parent: string, name: string) => { const folder = path.join(parent, name); fs.mkdirSync(folder); return folder; };

test('the fake gwscli enforces the recorded Gmail grammar and evaluates only the people query subset', () => {
  const rejects = (args: string[], message: RegExp) => assert.throws(() => parseGwscli(args), message);
  rejects(['gmail', 'get_thread', '--threadId', 't', '--fields', 'messages.id'], /unknown flag: --fields/);
  rejects(['gmail', 'get_thread', '--threadId', 't', '--messageFormat', 'METADATA'], /invalid value for --messageFormat/);
  rejects(['gmail', 'search_threads', '--view', 'METADATA_ONLY'], /invalid value for --view/);
  rejects(['gmail', 'search_threads', '--pageSize', '51'], /must be between 0 and 50/);
  assert.deepEqual(parseGwscli(['gmail', 'search_threads', '--view', 'THREAD_VIEW_METADATA_ONLY']).flags.get('view'),
    ['THREAD_VIEW_METADATA_ONLY']);
  assert.throws(() => gmailQuery('subject:invoice'), /cannot evaluate/);
  assert.throws(() => gmailQuery('category:promotions'), /cannot evaluate/);
  const matches = gmailQuery(`{from:${amy} to:${amy}} ${PEOPLE_EXCLUSIONS}`);
  assert.equal(matches(received('a', '2026-11-01T00:00:00Z', amy)), true);
  assert.equal(matches(received('b', '2026-11-01T00:00:00Z', amy, ['CATEGORY_PROMOTIONS'])), false);
  assert.equal(matches(received('c', '2026-11-01T00:00:00Z', amy, ['SPAM'])), false);
});

test('people-only searches read each person\'s newest thread once and never promotions or notifications', t => {
  const parent = tempFolder(t, 'gmail-gwscli-people-synthetic-'), folder = newFolder(parent, 'run'), fake = mailbox();
  const result = retrieveGmailMetadata(options(folder, writeSheet(parent)), { execute: fake.execute, now: clock() });
  assert.equal(result.status, 'finished');
  assert.equal(result.exitCode, 0);
  for (const call of fake.calls) {
    if (call.command === 'search_threads') assert.deepEqual(call.flags.get('view'), ['THREAD_VIEW_METADATA_ONLY']);
    else assert.deepEqual(call.flags.get('messageFormat'), ['METADATA_ONLY']);
  }
  // The long thread hides Ben behind five newer messages, so it is read to learn who is in it; it is Ben's newest thread,
  // so his older thread is not read. Dan's older thread is not read either, and Cat has no people mail at all.
  assert.deepEqual(asked(fake.calls), ['contacts', 't-long', 't-amy-new', 'sent', 't-dan-new', 't-eve']);
  assert.equal(result.threads, 7, 'promotions, social, updates, forums, spam and trash are never even found');
  assert.ok(!reads(fake.calls).some(id => JUNK.includes(id)));
  assert.deepEqual(result.queries.map(({ type, searches, finished, found, planned, read }) => [type, searches, finished, found, planned, read]),
    [['contacts', 1, 1, 4, 2, 2], ['sent', 1, 1, 6, 3, 3]]);
  assert.deepEqual(result.progress, { found: 7, peopleThreads: 7, planned: 4, read: 4, alreadySaved: 0, remaining: 0, searching: 0,
    searches: 2, contacts: 3, contactsCovered: 2, contactsNotFound: 1, otherPeople: 3, readsSavedVsPeoplePlan: 3,
    readsSavedVsOldPlan: 3, callsPerRun: 2000, minimumRuns: 0, beyondFolderLimit: false });
  assert.doesNotMatch(savedText(folder), /SECRET|"subject"|"snippet"|Body"/, 'no subject, snippet or body is stored');

  const gmail = readGmailMetadata(result.file, 'synthetic');
  assert.deepEqual(gmail.observations.map(row => row.providerMessageId).sort(), ALL_MESSAGES);
  assert.equal(gmail.nativeProvenance.retrieval.cursorComplete, true);
  assert.equal(gmail.nativeProvenance.nameProvenance, GWSCLI_NAME_PROVENANCE);
  assert.doesNotMatch(gmail.nativeProvenance.retrieval.query, /@/, 'provenance never copies contact addresses');
  assert.doesNotMatch(gmail.nativeProvenance.gaps.join('\n'), /not read/, 'skipping older threads by design is not a gap');
  assert.deepEqual(gmailAddressNames(gmail, null).get(amy), { name: 'Amy Fixture', source: 'headers' });
  const ledger = JSON.parse(fs.readFileSync(result.file, 'utf8'));
  assert.deepEqual(ledger.partitions.map((partition: { kind: string; query: string }) => [partition.kind, partition.query]),
    [['sent', SENT_QUERY], ['contacts', CONTACTS_QUERY]], 'the business contact and the owner are not searched');

  // An unchanged mailbox: a fresh folder given the saved copy searches again but reads nothing.
  const again = mailbox(), second = newFolder(parent, 'again');
  const rerun = retrieveGmailMetadata({ ...options(second, path.join(parent, 'sheet.json')), savedGmail: [result.file] },
    { execute: again.execute, now: clock() });
  assert.deepEqual(asked(again.calls), ['contacts', 'sent']);
  assert.equal(rerun.status, 'finished');
  assert.equal(rerun.progress.alreadySaved, 4);
  assert.equal(rerun.progress.read, 0);

  // Messages a saved copy cannot hold (a draft, or one after the window) never make it stale; a real reply does, and only
  // that thread is read again.
  const quiet = mailbox({ 't-amy-new': [message('m-amy-draft', '2026-11-26T09:00:00Z', owner, [amy], ['DRAFT']),
    sent('m-amy-later', '2026-12-03T09:00:00Z', amy)] });
  retrieveGmailMetadata({ ...options(newFolder(parent, 'quiet'), path.join(parent, 'sheet.json')), savedGmail: [result.file] },
    { execute: quiet.execute, now: clock() });
  assert.deepEqual(asked(quiet.calls), ['contacts', 'sent']);
  const replied = mailbox({ 't-amy-new': [received('m-amy3', '2026-11-26T09:00:00Z', amy)] });
  const third = retrieveGmailMetadata({ ...options(newFolder(parent, 'replied'), path.join(parent, 'sheet.json')),
    savedGmail: [result.file] }, { execute: replied.execute, now: clock() });
  assert.deepEqual(asked(replied.calls), ['contacts', 't-amy-new', 'sent']);
  assert.equal(third.status, 'finished');
  assert.deepEqual(readGmailMetadata(third.file, 'synthetic').observations.map(row => row.providerMessageId).sort(),
    ['m-amy2', 'm-amy3']);
});

test('saved thread duplicates retain dated attribution and captured Bcc in either order', t => {
  const parent = tempFolder(t, 'gmail-gwscli-duplicates-synthetic-'), sheet = writeSheet(parent);
  const eligible = message('duplicate', '2026-11-20T09:00:00Z', amy, [owner], ['INBOX'], { bccRecipients: [ben] });
  const unknown: FakeGmailMessage = { id: eligible.id, date: '2026-10-20T09:00:00Z', bccRecipients: [cat] };
  for (const [name, messages] of [['unknown-first', [unknown, eligible]], ['eligible-first', [eligible, unknown]]] as const) {
    const fake = fakeGmail([{ id: 'duplicate-thread', messages: [...messages] }]);
    const result = retrieveGmailMetadata(options(newFolder(parent, name), sheet), { execute: fake.execute, now: clock() });
    assert.equal(result.status, 'finished');
    const { observations, nativeProvenance } = readGmailMetadata(result.file, 'synthetic');
    assert.equal(nativeProvenance.duplicateProviderIdsCollapsed, 1);
    assert.deepEqual(observations.map(row => [row.timestamp, row.direction, row.from, row.to, [...(row.bcc ?? [])].sort()]),
      [['2026-11-20T09:00:00.000Z', 'received', amy, [owner], [ben, cat]]]);
  }
});

test('the call budget stops a run with recorded gaps, and rerunning resumes without reading anything twice', t => {
  const parent = tempFolder(t, 'gmail-gwscli-resume-synthetic-'), folder = newFolder(parent, 'run'), fake = mailbox(), now = clock();
  const sheet = writeSheet(parent);
  const first = retrieveGmailMetadata(options(folder, sheet, 3), { execute: fake.execute, now });
  assert.equal(first.status, 'partial');
  assert.equal(first.exitCode, 2);
  assert.equal(first.stopped, 'call budget reached');
  assert.match(first.gaps.join('\n'), /1 of 2 people searches are unfinished/);
  assert.equal(first.progress.minimumRuns, 1);
  assert.match(readGmailMetadata(first.file, 'synthetic').nativeProvenance.gaps.join('\n'), /people searches are unfinished/);
  const second = retrieveGmailMetadata(options(folder, sheet), { execute: fake.execute, now });
  assert.equal(second.status, 'finished');
  assert.deepEqual(asked(fake.calls), ['contacts', 't-long', 't-amy-new', 'sent', 't-dan-new', 't-eve']);
  assert.throws(() => retrieveGmailMetadata({ ...options(folder, sheet), start: '2026-09-01' }, { execute: fake.execute, now }),
    (error: unknown) => errorCode(error) === 'resume_mismatch');
  const responses = fs.readdirSync(path.join(folder, 'responses'));
  fs.appendFileSync(path.join(folder, 'responses', responses[responses.length - 1]), ' ');
  assert.throws(() => readGmailMetadata(second.file, 'synthetic'), (error: unknown) => errorCode(error) === 'snapshot_conflict');
});

// The earlier date-only producer's ledger: each month searched with IDs only, and `read` threads expanded.
function legacyLedger(folder: string, read: string[]) {
  const fake = mailbox(), at = '2026-12-02T00:00:00.000Z', responses: unknown[] = [];
  fs.mkdirSync(path.join(folder, 'responses'));
  const save = (bytes: Buffer, command: string, partition: number | null, threadId: string | null) => {
    const file = `responses/${String(responses.length + 1).padStart(5, '0')}-${command}.json`;
    fs.writeFileSync(path.join(folder, file), bytes);
    responses.push({ file, command, partition, threadId, sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length, at });
    return responses.length - 1;
  };
  const partitions = [['2026-10-01', '2026-11-01'], ['2026-11-01', '2026-12-01']].map(([start, end], index) => {
    const query = `after:${start.replace(/-/g, '/')} before:${end.replace(/-/g, '/')}`;
    const bytes = fake.execute(['gmail', 'search_threads', '--query', query, '--pageSize', '50', '--view', 'THREAD_VIEW_IDS_ONLY']);
    save(bytes, 'search_threads', index, null);
    const threadIds: string[] = (JSON.parse(bytes.toString('utf8')).threads ?? []).map((thread: { id: string }) => thread.id);
    return { start, end, query, pages: 1, nextPageToken: null as string | null, done: true, capped: false, threadIds, omittedCount: 0 };
  });
  const threads = [...new Set(partitions.flatMap(partition => partition.threadIds))].map(id => ({ id, response: read.includes(id) ?
    save(fake.execute(['gmail', 'get_thread', '--threadId', id, '--messageFormat', 'METADATA_ONLY']), 'get_thread', null, id) : null }));
  fs.writeFileSync(path.join(folder, 'gmail-gwscli-metadata.json'), JSON.stringify({ schemaVersion: 2, dataClass: 'synthetic',
    kind: 'gmail-gwscli-metadata', source: 'email', connector: 'gwscli-gmail-metadata-only-v1', account: owner,
    accountEvidence: 'owner-confirmed', window: { start: '2026-10-01', end: '2026-12-01' }, budget: { maxCalls: 4, maxMinutes: 45 },
    status: 'partial', startedAt: at, updatedAt: at, calls: responses.length, activeMs: 4000, partitions, threads, omitted: [],
    responses, gaps: [] }));
  return threads.length;
}

test('an earlier date-only ledger is narrowed to people: saved reads are kept, junk is dropped, nothing is read twice', t => {
  const parent = tempFolder(t, 'gmail-gwscli-legacy-synthetic-'), legacy = newFolder(parent, 'legacy'), fake = mailbox();
  assert.equal(legacyLedger(legacy, ['t-amy-new', 't-promo']), 12, 'the date-only search found junk too');
  const later = newFolder(parent, 'people');
  const result = retrieveGmailMetadata({ ...options(later, writeSheet(parent)), seedFrom: legacy },
    { execute: fake.execute, now: clock() });
  assert.equal(result.status, 'finished');
  assert.deepEqual(asked(fake.calls), ['contacts', 't-long', 'sent', 't-dan-new', 't-eve'],
    'the already read newest thread is not read again, and earlier-found junk is never read');
  assert.deepEqual(result.queries.map(({ type, found, planned, read }) => [type, found, planned, read]),
    [['contacts', 4, 2, 2], ['sent', 6, 3, 3], ['date-only', 12, 4, 4]]);
  assert.equal(result.progress.readsSavedVsOldPlan, 8, 'the old plan would have read all 12 found threads');
  assert.doesNotMatch(result.gaps.join('\n'), /not yet read/);

  // Lossless: the merged copy keeps the earlier run's messages, including ones this producer would not read.
  const { gmail } = readGmailSnapshots([legacy, later], 'synthetic');
  assert.deepEqual(gmail.observations.map(row => row.providerMessageId).sort(), [...ALL_MESSAGES, 'm-promo'].sort());
});

test('a continuation folder finishes the people searches and merges with the earlier folder without loss', t => {
  const parent = tempFolder(t, 'gmail-gwscli-seeded-synthetic-'), fake = mailbox(), now = clock();
  const runs = newFolder(parent, 'runs'), sheet = writeSheet(parent);
  const earlier = newFolder(runs, 'first'), later = newFolder(runs, 'second');
  const first = retrieveGmailMetadata(options(earlier, sheet, 3), { execute: fake.execute, now });
  assert.equal(first.exitCode, 2);
  const originals = savedText(earlier);
  const continuation = { ...options(later, sheet, 10), seedFrom: earlier };
  const second = retrieveGmailMetadata(continuation, { execute: fake.execute, now });
  assert.equal(second.exitCode, 0);
  assert.equal(second.calls, 3, 'only the sent search and its two newest threads remain');
  assert.deepEqual(asked(fake.calls), ['contacts', 't-long', 't-amy-new', 'sent', 't-dan-new', 't-eve']);
  assert.equal(retrieveGmailMetadata(continuation, { execute: fake.execute, now }).calls, 3, 'repeating it resumes the new folder');
  assert.equal(savedText(earlier), originals, 'the earlier folder is untouched');
  assert.throws(() => readGmailSnapshots([second.file], 'synthetic'), /include every run folder/);
  const { gmail } = readGmailSnapshots([runs], 'synthetic');
  assert.deepEqual(gmail.observations.map(row => row.providerMessageId).sort(), ALL_MESSAGES);
});

test('verification stops continuation at a missing or changed earlier response', t => {
  const parent = tempFolder(t, 'gmail-gwscli-seed-response-synthetic-'), fake = mailbox(), now = clock(), sheet = writeSheet(parent);
  const earlier = newFolder(parent, 'first'), later = newFolder(parent, 'second');
  const first = retrieveGmailMetadata(options(earlier, sheet, 2), { execute: fake.execute, now });
  const continuation = { ...options(later, sheet, 1), seedFrom: earlier };
  const { responses }: { responses: { file: string }[] } = JSON.parse(fs.readFileSync(first.file, 'utf8'));
  for (const response of responses) {
    const saved = path.join(earlier, response.file), bytes = fs.readFileSync(saved);
    fs.unlinkSync(saved);
    assert.throws(() => retrieveGmailMetadata(continuation, { execute: fake.execute, now }), /response is missing/);
    fs.writeFileSync(saved, Buffer.concat([bytes, Buffer.from('\n')]));
    assert.throws(() => retrieveGmailMetadata(continuation, { execute: fake.execute, now }), /response changed/);
    fs.writeFileSync(saved, bytes);
  }
  assert.equal(fake.calls.length, 2, 'verification does not use an approved Gmail call');
  assert.deepEqual(fs.readdirSync(later), []);
});

test('failing searches retry with backoff and stop the run early', t => {
  const parent = tempFolder(t, 'gmail-gwscli-broken-search-synthetic-'), delays: number[] = [];
  const execute = () => { throw new CollectionError('gwscli_failed', 'Synthetic search failure'); };
  const result = retrieveGmailMetadata(options(newFolder(parent, 'run'), writeSheet(parent)),
    { execute, now: clock(), sleep: ms => delays.push(ms) });
  assert.equal(result.calls, 6, 'two searches of three tries each');
  assert.deepEqual(delays, [1000, 2000, 1000, 2000]);
  assert.match(result.stopped, /searches keep failing/);
  assert.equal(result.exitCode, 2);
  assert.deepEqual(result.queries.map(row => [row.type, row.searchFailed]), [['contacts', 1], ['sent', 1]]);
});

test('a thread gwscli cannot read is retried later, and repeated read failures stop the run', t => {
  const parent = tempFolder(t, 'gmail-gwscli-failure-synthetic-'), folder = newFolder(parent, 'run'), fake = mailbox(), now = clock();
  const sheet = writeSheet(parent);
  let gone = true;
  const execute = (args: string[]) => {
    if (gone && args.includes('t-amy-new')) throw new CollectionError('gwscli_failed', 'Official gwscli get_thread failed.');
    return fake.execute(args);
  };
  const first = retrieveGmailMetadata(options(folder, sheet), { execute, now });
  assert.equal(first.status, 'partial');
  assert.match(first.gaps.join('\n'), /1 threads could not be read/);
  gone = false;
  const second = retrieveGmailMetadata(options(folder, sheet), { execute, now });
  assert.equal(second.status, 'finished');
  assert.equal(second.calls, first.calls + 1, 'only the failed thread is retried');

  const broken = (args: string[]) => {
    if (args[1] === 'get_thread') throw new CollectionError('gwscli_failed', 'Official gwscli get_thread failed.');
    return mailbox().execute(args);
  };
  assert.throws(() => retrieveGmailMetadata(options(newFolder(parent, 'broken'), sheet), { execute: broken, now }),
    (error: unknown) => errorCode(error) === 'gwscli_failed', 'consecutive failures stop the run');
});

test('a gwscli response carrying subject, snippet or body is never saved', t => {
  const parent = tempFolder(t, 'gmail-gwscli-content-synthetic-'), sheet = writeSheet(parent);
  // A CLI that ignores --messageFormat, or --view, and answers in its default content-bearing format.
  for (const [from, to] of [['METADATA_ONLY', 'PLAIN_TEXT'], ['THREAD_VIEW_METADATA_ONLY', 'THREAD_VIEW_MINIMAL']]) {
    const folder = newFolder(parent, to), fake = mailbox();
    const ignoring = (args: string[]) => fake.execute(args.map(arg => arg === from ? to : arg));
    assert.throws(() => retrieveGmailMetadata(options(folder, sheet), { execute: ignoring, now: clock() }),
      (error: unknown) => errorCode(error) === 'gmail_content_returned');
    assert.doesNotMatch(savedText(folder), /SECRET/);
    assert.equal(readGmailMetadata(path.join(folder, 'gmail-gwscli-metadata.json'), 'synthetic').observations.length, 0);
  }
});

test('a gwscli read that exits cleanly with a notice succeeds and reports only its class', t => {
  const script = path.join(tempFolder(t, 'gmail-gwscli-notice-'), 'refreshed.js');
  fs.writeFileSync(script, 'process.stderr.write("Refreshing auth token SECRET"); process.stdout.write("{}")');
  const limits = { timeoutMs: 60000, maxBytes: 1024 * 1024 }, notices: string[] = [];
  assert.equal(executeGwscli(process.execPath, kind => notices.push(kind))([script, 'get_thread'], limits).toString(), '{}');
  assert.deepEqual(notices, ['auth']);
  assert.throws(() => executeGwscli(process.execPath)(['-e', 'process.exit(1)', 'get_thread'], limits),
    (error: unknown) => errorCode(error) === 'gwscli_failed');
});
