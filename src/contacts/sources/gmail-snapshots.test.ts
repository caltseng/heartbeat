import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempFolder } from '../dev/fixtures.ts';
import { fakeGmail } from '../dev/fake-gwscli.ts';
import { errorCode } from '../core/lib.ts';
import { gmailAddressNames, readGmailMetadata } from './gmail-metadata.ts';
import { gmailCoverageComparison, gmailCoverageSummary, gmailSnapshotFiles, mergeGmailSources,
  readGmailSnapshots, requireGmailKept, GMAIL_COVERAGE_FILE } from './gmail-snapshots.ts';
import { importContactCSV } from '../preview/contact-csv.ts';
import { connectionModel } from '../model/connection-graph.ts';
import { retrieveGmailMetadata } from './gmail-gwscli.ts';

// Synthetic shape of a saved native Gmail copy: provider message/thread IDs, SENT label and From/To/Date headers only.
const owner = 'owner@example.invalid';
const sent = (id: string, threadId: string, to: string, at: string) => ({
  message: { id, threadId, historyId: null as string | null, labelIds: ['SENT'], internalDate: null as string | null,
    payload: { headers: [{ name: 'From', value: `Owner Fixture <${owner}>` }, { name: 'To', value: to },
      { name: 'Date', value: new Date(at).toUTCString() }] } },
  direction: 'sent', directionEvidence: 'SENT label' });
const snapshot = (dataClass: string, retrievedAt: string, messages: ReturnType<typeof sent>[]) => ({
  schemaVersion: 2, dataClass, kind: 'gmail-native-metadata-evidence', source: 'email', connector: 'gmail-metadata-native-v2',
  account: owner, accountEvidence: 'owner-confirmed',
  selectedFields: ['id', 'threadId', 'labelIds', 'historyId', 'internalDate', 'payload.headers'],
  retrieval: { retrievedAt, asOf: null as string | null, route: 'synthetic', query: null as string | null, pages: 1,
    cursorComplete: false, cursors: [] as string[] },
  coverage: { start: '2026-10-01T00:00:00.000Z', end: retrievedAt, completeness: 'partial', basis: 'Synthetic fixture',
    gaps: [] as string[] },
  messages, excludedCandidates: [] as unknown[] });

// A full earlier copy, then a budget-limited newer copy: it adds a name and a newer message but lacks two older threads.
function fixtures(folder: string, dataClass: string) {
  const full = path.join(folder, 'full.json'), partial = path.join(folder, 'partial.json');
  fs.writeFileSync(full, JSON.stringify(snapshot(dataClass, '2026-11-20T00:00:00.000Z', [
    sent('m1', 't1', 'Ada Fixture <ada@example.invalid>', '2026-11-01T10:00:00Z'),
    sent('m2', 't2', 'bo@example.invalid', '2026-11-05T10:00:00Z'),
    sent('m3', 't3', 'Cy Fixture <cy@example.invalid>', '2026-11-10T10:00:00Z')])));
  fs.writeFileSync(partial, JSON.stringify(snapshot(dataClass, '2026-11-25T00:00:00.000Z', [
    sent('m2', 't2', 'Bo Fixture <bo@example.invalid>', '2026-11-05T10:00:00Z'),
    sent('m4', 't4', 'Di Fixture <di@example.invalid>', '2026-11-24T10:00:00Z')])));
  return { full, partial };
}

test('saved Gmail copies merge by message identity so a partial newer copy loses nothing saved', t => {
  const folder = tempFolder(t, 'gmail-snapshots-merge-'), { full, partial } = fixtures(folder, 'synthetic');
  const older = readGmailMetadata(full, 'synthetic'), newer = readGmailMetadata(partial, 'synthetic');
  const merged = mergeGmailSources([newer, older]);
  assert.deepEqual(merged.observations.map(row => row.providerMessageId), ['m1', 'm2', 'm3', 'm4'],
    'older messages a partial copy lacks are kept and the repeated message appears once');
  assert.equal(merged.duplicatesRemoved, 1);
  assert.deepEqual(merged.observations.find(row => row.providerMessageId === 'm2').headerNames,
    [{ address: owner, name: 'Owner Fixture' }, { address: 'bo@example.invalid', name: 'Bo Fixture' }], 'the newer copy adds a name');
  assert.equal(merged.inputDigest, mergeGmailSources([older, newer, older]).inputDigest, 'input order and repeats do not change the merge');
  assert.deepEqual(merged.snapshots.map(source => source.inputDigest), [older.inputDigest, newer.inputDigest]);
  assert.deepEqual([merged.retrievedAt, merged.coverage.start, merged.coverage.end],
    ['2026-11-25T00:00:00.000Z', '2026-10-01T00:00:00.000Z', '2026-11-25T00:00:00.000Z']);
  assert.deepEqual(gmailCoverageSummary(older), { threads: 3, messages: 3, namedAddresses: 3, latestActivity: '2026-11-10T10:00:00.000Z',
    participantAddresses: 4, datedMessages: 3 });
  assert.deepEqual(gmailCoverageSummary(newer), { threads: 2, messages: 2, namedAddresses: 3, latestActivity: '2026-11-24T10:00:00.000Z',
    participantAddresses: 3, datedMessages: 2 });
  const comparison = gmailCoverageComparison(merged, ['gmail-1.original.json', 'gmail-2.original.json'], null, []);
  assert.deepEqual(comparison.merged, { threads: 4, messages: 4, namedAddresses: 5, latestActivity: '2026-11-24T10:00:00.000Z',
    participantAddresses: 5, datedMessages: 4 });
  assert.deepEqual(comparison.snapshots.map(row => [row.file, row.threads]), [['gmail-1.original.json', 3], ['gmail-2.original.json', 2]]);
  assert.equal(comparison.status, 'passed');

  const previous = gmailCoverageSummary(older);
  assert.throws(() => gmailCoverageComparison(newer, ['gmail.original.json'], previous, []),
    (error: unknown) => errorCode(error) === 'gmail_coverage_dropped' && /threads/.test((error as Error).message),
    'replacing the saved copy with the partial one alone is caught');
  assert.equal(gmailCoverageComparison(newer, ['gmail.original.json'], previous, ['threads']).removed[0], 'threads',
    'an explicit owner removal lets fewer threads through');

  const other = path.join(folder, 'other.json');
  fs.writeFileSync(other, JSON.stringify({ ...snapshot('synthetic', '2026-11-26T00:00:00.000Z', []), account: 'else@example.invalid' }));
  assert.throws(() => mergeGmailSources([older, readGmailMetadata(other, 'synthetic')]),
    (error: unknown) => errorCode(error) === 'gmail_account_mismatch');
  assert.deepEqual(gmailSnapshotFiles([folder]), [full, other, partial], 'a directory passes every saved copy in name order');
  assert.equal(readGmailSnapshots([full, full], 'synthetic').gmail.inputDigest, older.inputDigest, 'a repeated copy reads as one');

  const complete = (source: typeof older, start: string, end: string) =>
    ({ ...source, coverage: { ...source.coverage, start, end, completeness: 'complete' } });
  const january = complete(older, '2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z');
  assert.equal(mergeGmailSources([january, complete(newer, '2026-02-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z')])
    .coverage.completeness, 'complete', 'touching complete windows stay complete');
  assert.equal(mergeGmailSources([january, complete(newer, '2026-07-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')])
    .coverage.completeness, 'partial', 'a gap between complete copies was never read');
  assert.throws(() => requireGmailKept(previous, []), (error: unknown) => errorCode(error) === 'gmail_coverage_dropped',
    'dropping Gmail from the build is a loss too');
  requireGmailKept(previous, ['threads', 'names', 'latest-date']);
});

test('native Gmail retains blind recipients from repeated messages and partial copies without projecting them', t => {
  const folder = tempFolder(t, 'gmail-snapshots-blind-');
  const older = path.join(folder, 'older.json'), newer = path.join(folder, 'newer.json');
  const message = sent('m1', 't1', 'Ada Fixture <ada@example.invalid>', '2026-11-01T10:00:00Z');
  const bcc = { name: 'Bcc', value: 'Blind Fixture <blind@example.invalid>' };
  const partial = { ...message, message: { ...message.message, payload: { headers: [bcc] } } };
  fs.writeFileSync(older, JSON.stringify(snapshot('private', '2026-11-20T00:00:00.000Z', [
    message, partial,
    { ...message, message: { ...message.message, id: 'm2', payload: { headers: [...message.message.payload.headers, bcc] } } }
  ])));
  fs.writeFileSync(newer, JSON.stringify(snapshot('private', '2026-11-25T00:00:00.000Z', [message])));
  const fake = fakeGmail([{ id: 't1', messages: [{ id: 'm1', date: '2026-11-01T10:00:00Z',
    sender: owner, toRecipients: ['ada@example.invalid'], labelIds: ['SENT'] },
  { id: 'm2', date: '2026-11-01T10:00:00Z', sender: owner, toRecipients: ['ada@example.invalid'],
    bccRecipients: [], labelIds: ['SENT'] }] }]);
  const { file } = retrieveGmailMetadata({ account: owner, start: '2026-11-01', end: '2026-11-26',
    maxCalls: 10, maxMinutes: 1, output: fs.mkdtempSync(path.join(folder, 'gws-')) },
  { execute: fake.execute, now: () => Date.parse('2026-11-27T00:00:00Z') });
  const { gmail } = readGmailSnapshots([older, newer, file], 'private');
  assert.deepEqual(gmail.observations.map(row => row.bcc), [['blind@example.invalid'], ['blind@example.invalid']]);
  const graph = connectionModel({ observations: null, gmail, timeZone: 'UTC', buildAt: '2026-11-25T00:00:00Z' });
  assert.deepEqual(graph.chats.filter(chat => chat.platform === 'gmail').map(chat => [chat.kind, chat.members.length]),
    [['shared-email', 1]]);
  assert.doesNotMatch(JSON.stringify([graph.nodes, graph.chats]), /Blind Fixture|blind@example\.invalid/);
});

test('existing Gmail copies keep the latest name when it returns to an earlier value', t => {
  const folder = tempFolder(t, 'gmail-snapshots-names-');
  const copies = ['Ada Fixture', 'Adele Fixture', 'Ada Fixture'].map((name, index) => {
    const file = path.join(folder, `${index}.json`);
    fs.writeFileSync(file, JSON.stringify(snapshot('synthetic', `2026-11-2${index}T00:00:00.000Z`, [
      sent('m1', 't1', `${name} <ada@example.invalid>`, '2026-11-01T10:00:00Z'),
    ])));
    return file;
  });
  const { gmail } = readGmailSnapshots(copies, 'synthetic');
  assert.equal(gmailAddressNames(gmail, null).get('ada@example.invalid')?.name, 'Ada Fixture');
});

// The same synthetic message saved twice: once with full headers, once sparse (no peer, names, labels or direction).
const sparse = (id: string, threadId: string, at: string) => ({
  message: { id, threadId, historyId: null as string | null, labelIds: [] as string[],
    internalDate: null as string | null, payload: { headers: [{ name: 'Date', value: new Date(at).toUTCString() }] } },
  direction: 'unknown', directionEvidence: null as string | null });
const received = (id: string, threadId: string, from: string, at: string) => {
  const message = sent(id, threadId, owner, at);
  message.message.labelIds = ['INBOX'];
  message.message.payload.headers[0].value = from;
  return { ...message, direction: 'received', directionEvidence: 'INBOX label' };
};

test('repeated Gmail messages keep what each copy knows and stop on conflicting facts in either order', t => {
  const folder = tempFolder(t, 'gmail-snapshots-duplicates-');
  const save = (name: string, retrievedAt: string, messages: unknown[]) => {
    const file = path.join(folder, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(snapshot('synthetic', retrievedAt, messages as ReturnType<typeof sent>[])));
    return readGmailMetadata(file, 'synthetic');
  };
  const at = '2026-11-01T10:00:00Z', full = sent('m1', 't1', 'Ada Fixture <ada@example.invalid>', at);
  const record = (source: ReturnType<typeof mergeGmailSources>) => {
    const row = source.observations.find(item => item.providerMessageId === 'm1');
    return { thread: row.providerThreadId, timestamp: row.timestamp, direction: row.direction, from: row.from,
      to: [...row.to].sort(), names: [...row.headerNames ?? []].sort((a, b) => a.address.localeCompare(b.address)),
      labels: [...row.labelIds ?? []].sort(), evidence: row.directionEvidence };
  };
  const expected = { thread: 't1', timestamp: '2026-11-01T10:00:00.000Z', direction: 'sent', from: owner,
    to: ['ada@example.invalid'], names: [{ address: 'ada@example.invalid', name: 'Ada Fixture' }, { address: owner, name: 'Owner Fixture' }],
    labels: ['SENT'], evidence: ['SENT label'] };
  for (const [olderMessage, newerMessage] of [[full, sparse('m1', 't1', at)], [sparse('m1', 't1', at), full]]) {
    const older = save('older', '2026-11-20T00:00:00.000Z', [olderMessage]);
    const newer = save('newer', '2026-11-25T00:00:00.000Z', [newerMessage]);
    const merged = mergeGmailSources([newer, older]);
    assert.deepEqual(record(merged), expected, 'the sparse copy erases no thread, peer, direction or name');
    assert.deepEqual(merged.observations[0].nativeHeaders?.map(header => header.name.toLowerCase()).sort(),
      ['date', 'from', 'to'], 'selected headers survive without duplicating the shared Date header');
    assert.equal(merged.observations.length, 1, 'the message is kept once');
    assert.equal(merged.duplicatesRemoved, 1);
    assert.deepEqual([merged.account, merged.accountEvidence], [owner, 'owner-confirmed'], 'the mailbox stays eligible');
    assert.deepEqual(gmailCoverageSummary(merged), { threads: 1, messages: 1, namedAddresses: 2,
      latestActivity: '2026-11-01T10:00:00.000Z', participantAddresses: 2, datedMessages: 1 });
  }

  const partiallyNamed = sent('m1', 't1', 'ada@example.invalid', at);
  for (const [first, second] of [[full, partiallyNamed], [partiallyNamed, full]]) {
    const older = save('older', '2026-11-20T00:00:00.000Z', [first]);
    const newer = save('newer', '2026-11-25T00:00:00.000Z', [second]);
    const merged = mergeGmailSources([older, newer]);
    assert.deepEqual(record(merged), expected, 'a copy naming only the sender cannot erase the recipient name');
    assert.equal(gmailAddressNames(merged, null).get('ada@example.invalid')?.name, 'Ada Fixture');
  }

  const placeholder = sent('m1', 't1', 'Ada <ada@example.invalid>', at);
  for (const [first, second] of [[full, placeholder], [placeholder, full]]) {
    const older = save('older', '2026-11-20T00:00:00.000Z', [first]);
    const newer = save('newer', '2026-11-25T00:00:00.000Z', [second]);
    const merged = mergeGmailSources([older, newer]);
    assert.equal(gmailAddressNames(merged, null).get('ada@example.invalid')?.name, 'Ada Fixture');
  }
  const renamed = sent('m1', 't1', 'Ada Updated <ada@example.invalid>', at);
  const mergedNames = mergeGmailSources([save('older', '2026-11-20T00:00:00.000Z', [full]),
    save('newer', '2026-11-25T00:00:00.000Z', [renamed])]);
  assert.equal(gmailAddressNames(mergedNames, null).get('ada@example.invalid')?.name, 'Ada Updated');

  const conflicts: [string, unknown][] = [
    ['thread', sent('m1', 't9', 'Ada Fixture <ada@example.invalid>', at)],
    ['date', sent('m1', 't1', 'Ada Fixture <ada@example.invalid>', '2026-11-02T10:00:00Z')],
    ['direction', received('m1', 't1', 'Owner Fixture <owner@example.invalid>', at)],
    ['sender', received('m1', 't1', 'Ada Fixture <ada@example.invalid>', at)]];
  for (const [fact, conflicting] of conflicts) {
    for (const [first, second] of [[full, conflicting], [conflicting, full]]) {
      const older = save('older', '2026-11-20T00:00:00.000Z', [first]), newer = save('newer', '2026-11-25T00:00:00.000Z', [second]);
      assert.throws(() => mergeGmailSources([older, newer]),
        (error: unknown) => errorCode(error) === 'snapshot_conflict' && new RegExp(fact).test((error as Error).message),
        `conflicting ${fact} stops the merge`);
    }
  }
});

test('contacts:csv keeps every saved Gmail copy and stops when the merge has less than the previous build', t => {
  const folder = tempFolder(t, 'gmail-snapshots-build-'), copies = path.join(folder, 'gmail');
  fs.mkdirSync(copies);
  const { full, partial } = fixtures(copies, 'private');
  const input = path.join(folder, 'contacts.csv'), first = path.join(folder, 'first');
  fs.writeFileSync(input, 'Name,E-mail 1 - Value\nAda Fixture,ada@example.invalid\n');
  fs.mkdirSync(first);
  importContactCSV({ input, output: first, timeZone: 'UTC', gmailFile: [copies] });
  const preview = path.join(first, 'preview'), manifest = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.deepEqual(manifest.gmail.files, ['gmail-1.original.json', 'gmail-2.original.json']);
  assert.deepEqual(fs.readFileSync(path.join(preview, 'gmail-1.original.json')), fs.readFileSync(full), 'original copies stay unchanged');
  assert.deepEqual(fs.readFileSync(path.join(preview, 'gmail-2.original.json')), fs.readFileSync(partial));
  assert.equal(manifest.gmail.records, 4);
  assert.deepEqual(manifest.gmail.coverageComparison.merged,
    { threads: 4, messages: 4, namedAddresses: 5, latestActivity: '2026-11-24T10:00:00.000Z', participantAddresses: 5, datedMessages: 4 });

  const previous = path.join(preview, 'contact-import.json'), second = path.join(folder, 'second');
  fs.mkdirSync(second);
  assert.throws(() => importContactCSV({ input, output: second, timeZone: 'UTC', gmailFile: partial, gmailPreviousFile: previous }),
    (error: unknown) => errorCode(error) === 'gmail_coverage_dropped');
  assert.deepEqual(fs.readdirSync(second), [], 'nothing is published when saved Gmail coverage would drop');
  importContactCSV({ input, output: second, timeZone: 'UTC', gmailFile: [partial, full], gmailPreviousFile: previous });
  const rebuilt = JSON.parse(fs.readFileSync(path.join(second, 'preview', 'contact-import.json'), 'utf8'));
  assert.equal(rebuilt.gmail.inputDigest, manifest.gmail.inputDigest, 'the same copies merge to the same input in any order');
  assert.deepEqual(rebuilt.gmail.coverageComparison.previous, manifest.gmail.coverageComparison.merged);

  const published = path.join(preview, GMAIL_COVERAGE_FILE), third = path.join(folder, 'third');
  assert.deepEqual(JSON.parse(fs.readFileSync(published, 'utf8')).merged, manifest.gmail.coverageComparison.merged);
  fs.mkdirSync(third);
  assert.throws(() => importContactCSV({ input, output: third, timeZone: 'UTC', gmailFile: [partial], gmailPreviousFile: published }),
    (error: unknown) => errorCode(error) === 'gmail_coverage_dropped', 'the published coverage summary is a floor too');
});
