import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempFolder } from '../dev/fixtures.ts';
import { errorCode } from '../core/lib.ts';
import { fakeGmail, parseGwscli, type FakeGmailMessage } from '../dev/fake-gwscli.ts';
import { retrieveGmailMetadata, GWSCLI_NAME_PROVENANCE } from './gmail-gwscli.ts';
import { gmailAddressNames, readGmailMetadata } from './gmail-metadata.ts';
import { connectionModel } from '../model/connection-graph.ts';

// Synthetic mailbox only; no test runs the real gwscli or reads a real account.
const owner = 'owner@example.invalid', secret = { subject: 'SECRET-SUBJECT', snippet: 'SECRET-SNIPPET', plaintextBody: 'SECRET-BODY' };
const sent = (id: string, date: string, to: string, extra: Partial<FakeGmailMessage> = {}): FakeGmailMessage => ({ id, date,
  historyId: `h-${id}`, internalDate: String(Date.parse(date)), labelIds: ['SENT'], sender: owner, toRecipients: [to], ...secret, ...extra });
function mailbox() {
  return fakeGmail([
    { id: 't-cy', messages: [
      sent('m1', '2026-10-05T10:00:00Z', 'cy@example.invalid', { addressDisplayNames: { emailAddress: 'cy@example.invalid', displayName: 'Cy F' } }),
      { id: 'm2', date: '2026-10-06T10:00:00Z', labelIds: ['INBOX'], sender: 'cy@example.invalid', toRecipients: [owner],
        ccRecipients: ['dee@example.invalid'], addressDisplayNames: [{ emailAddress: 'cy@example.invalid', displayName: 'Cy Fixture' },
          { emailAddress: owner, displayName: 'Owner Fixture' }, { emailAddress: 'stranger@example.invalid', displayName: 'Not On It' }],
        ...secret }] },
    { id: 't-noname', messages: [sent('m3', '2026-11-03T09:00:00Z', 'noname@example.invalid')] },
    { id: 't-shop', messages: [sent('m4', '2026-11-04T09:00:00Z', 'orders@shop.example',
      { addressDisplayNames: [{ emailAddress: 'orders@shop.example', displayName: 'Shop Orders' }] })] },
    { id: 't-old', messages: [sent('m5', '2026-09-01T09:00:00Z', 'old@example.invalid',
      { addressDisplayNames: { emailAddress: 'old@example.invalid', displayName: 'Old Fixture' } })] },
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
    [{ address: 'cy@example.invalid', name: 'Cy F' }], 'the object form gives a name');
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
  assert.match(first.gaps.join('\n'), /54 of 55 threads are not yet read/);
  const partial = readGmailMetadata(first.file, 'synthetic');
  assert.equal(partial.coverage.completeness, 'partial');
  assert.match(partial.nativeProvenance.gaps.join('\n'), /54 found threads were not read/);
  const before = new Map(fs.readdirSync(path.join(folder, 'responses'))
    .map(name => [name, fs.readFileSync(path.join(folder, 'responses', name))]));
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

test('a gwscli response carrying subject, snippet or body is never saved', t => {
  const folder = tempFolder(t, 'gmail-gwscli-content-synthetic-'), fake = mailbox();
  // A CLI that ignores --messageFormat and answers in its default PLAIN_TEXT format.
  const ignoring = (args: string[]) => fake.execute(args.map(arg => arg === 'METADATA_ONLY' ? 'PLAIN_TEXT' : arg));
  assert.throws(() => retrieveGmailMetadata(options(folder), { execute: ignoring, now: clock() }),
    (error: unknown) => errorCode(error) === 'gmail_content_returned');
  assert.doesNotMatch(savedText(folder), /SECRET/);
  const gmail = readGmailMetadata(path.join(folder, 'gmail-gwscli-metadata.json'), 'synthetic');
  assert.equal(gmail.observations.length, 0);
  assert.match(gmail.nativeProvenance.gaps.join('\n'), /55 of 55 threads are not yet read/);
});
