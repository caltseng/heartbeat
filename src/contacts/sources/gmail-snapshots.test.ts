import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempFolder } from '../dev/fixtures.ts';
import { fakeGmail } from '../dev/fake-gwscli.ts';
import { errorCode } from '../core/lib.ts';
import { gmailAddressNames, readGmailMetadata, type GmailRow } from './gmail-metadata.ts';
import { gmailCoverageComparison, gmailCoverageFile, gmailCoverageSummary, gmailSnapshotFiles, mergeGmailSources,
  readGmailSnapshots, requireGmailKept, GMAIL_COVERAGE_FILE } from './gmail-snapshots.ts';
import { importContactCSV } from '../preview/contact-csv.ts';
import { loadPairedContactImport } from '../preview/readable-paired-build.ts';
import { loadWithReviewEdits } from '../preview/review-edits.ts';
import { buildCoverageLedger } from '../preview/coverage-ledger.ts';
import { contactSnapshotGraph } from '../model/connection-graph.ts';
import { loadContactImport } from '../model/contact-import.ts';
import { wrappedReport } from '../reports/wrapped.ts';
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

test('unconfirmed Gmail copies cannot add activity or enrich confirmed messages', t => {
  const folder = tempFolder(t, 'gmail-snapshots-confirmation-');
  const write = (name: string, value: unknown) => {
    const file = path.join(folder, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const at = '2026-11-01T10:00:00Z', alias = 'alias@example.invalid';
  const confirmed = sent('shared', 't1', 'Ada Fixture <ada@example.invalid>', at);
  const overlap = sent('shared', 't1', 'Conflicting Fixture <ada@example.invalid>', at);
  overlap.message.payload.headers[0].value = `Unconfirmed Alias <${alias}>`;
  const extra = sent('extra', 't2', 'Bo Fixture <bo@example.invalid>', '2026-11-24T10:00:00Z');
  extra.message.payload.headers[0].value = `Unconfirmed Alias <${alias}>`;
  const older = '2026-11-20T00:00:00.000Z', newer = '2026-11-25T00:00:00.000Z';
  const raw = snapshot('private', newer, [overlap, extra, extra]);
  const unconfirmed = write('unconfirmed', { ...raw, retrieval: { ...raw.retrieval, asOf: newer },
    accountEvidence: 'provider-reported' });
  const another = write('another', { ...snapshot('private', older, []), accountEvidence: 'provider-reported' });
  const empty = write('empty', snapshot('private', older, []));
  const confirmedRaw = snapshot('private', older, [confirmed]);
  const full = write('full', { ...confirmedRaw, retrieval: { ...confirmedRaw.retrieval, asOf: older } });
  const input = path.join(folder, 'contacts.csv');
  fs.writeFileSync(input, 'Name,E-mail 1 - Value\nAda Fixture,ada@example.invalid\n');

  for (const [index, [files, expectedOwners, count]] of ([
    [[unconfirmed, empty], [owner], 0],
    [[empty, unconfirmed], [owner], 0],
    [[unconfirmed], [], 0],
    [[another, unconfirmed], [], 0],
    [[full], [owner], 1],
    [[full, unconfirmed], [owner], 1],
  ] as const).entries()) {
    const output = path.join(folder, `out-${index}`);
    fs.mkdirSync(output);
    const options = { input, output, gmailFile: [...files], timeZone: 'UTC' };
    const imported = loadContactImport(options);
    const graph = contactSnapshotGraph({ ...imported, exactIdentitiesOnly: true });
    assert.deepEqual([...graph.gmailDirect.owner], expectedOwners);
    assert.deepEqual([...graph.gmailDirect.chats.keys()], count ? ['ada@example.invalid'] : []);
    assert.equal(graph.chats.length, count);
    assert.equal(gmailAddressNames(imported.gmail, null).get('ada@example.invalid')?.name, count ? 'Ada Fixture' : undefined);
    assert.equal(imported.gmailComparison.merged.messages, count);
    assert.equal(imported.gmailComparison.merged.threads, count || null);
    assert.equal(imported.gmail.coverage.end, expectedOwners.length ? older : null);
    const wrapped = wrappedReport(imported, graph, { asOf: '2026-12-01T00:00:00Z', timeZone: 'UTC' });
    assert.deepEqual(wrapped.coverage.gmail,
      { rows: count, inWindow: count, direct: count, outsideWindow: 0, ineligible: 0, shared: 0, unlinked: 0, duplicates: 0 });
    const freshness = buildCoverageLedger(imported, graph, '2026-11-26T00:00:00Z')
      .sources.find(source => source.source === 'gmail');
    assert.equal(freshness?.asOf, expectedOwners.length ? '2026-11-20' : null);
    assert.equal(freshness?.nextAction, 'Refresh the saved Gmail metadata.');

    const result = importContactCSV(options);
    const preview = path.dirname(result.file);
    const report = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
    assert.equal(report.gmail.records, count);
    assert.equal(report.gmail.retrievedAt, expectedOwners.length ? older : null);
    assert.equal(report.gmail.asOf, count ? older : null);
    assert.equal(report.gmail.nativeEvidence?.duplicateProviderIdsCollapsed ?? 0, 0);
    if (files.includes(unconfirmed)) {
      const saved = imported.gmailComparison.snapshots.find(source => source.retrievedAt === newer);
      assert.ok(saved);
      assert.equal(saved.asOf, newer);
      assert.equal(saved.messages, 0);
      assert.deepEqual(fs.readFileSync(path.join(preview, saved.file)), fs.readFileSync(unconfirmed));
    }
    if (count && files.includes(unconfirmed)) {
      const legacy = { threads: 2, messages: 2, namedAddresses: 3, latestActivity: '2026-11-24T10:00:00.000Z',
        participantAddresses: 3, datedMessages: 2 };
      report.gmail.coverageComparison.merged = legacy;
      const previousFile = write('legacy-import', report);
      const legacyFloor = write('legacy-floor', { schemaVersion: 1, kind: 'heartbeat-gmail-coverage', merged: legacy });
      const migrationOutput = path.join(folder, 'migration');
      fs.mkdirSync(migrationOutput);
      const compare = (gmailPreviousFile: string, gmailFile = [full, unconfirmed], gmailPublishedFiles: string[] = [],
        gmailRemovals: ['threads'] | [] = []) =>
        loadContactImport({ ...options, output: migrationOutput, gmailFile, gmailPreviousFile, gmailPublishedFiles,
          gmailRemovals }).gmailComparison.previous;
      const dropped = (error: unknown) => errorCode(error) === 'gmail_coverage_dropped';
      assert.deepEqual(compare(previousFile), imported.gmailComparison.merged);
      assert.throws(() => compare(previousFile, undefined, [legacyFloor]), dropped,
        'matching summaries do not prove the published floor came from the replayed inputs');
      const unrelated = { ...imported.gmailComparison.merged, threads: 2 };
      const published = (schemaVersion: number) => write(`unrelated-${schemaVersion}`,
        { schemaVersion, kind: 'heartbeat-gmail-coverage', merged: unrelated });
      assert.throws(() => compare(previousFile, undefined, [published(1)]), dropped);
      const newerFloor = published(2);
      assert.throws(() => compare(previousFile, undefined, [legacyFloor, newerFloor]), dropped);
      assert.deepEqual(compare(previousFile, undefined, [newerFloor], ['threads']), imported.gmailComparison.merged);
      assert.throws(() => compare(previousFile, [unconfirmed]), dropped, 'missing confirmed original cannot lower the floor');
      assert.throws(() => compare(legacyFloor), dropped, 'a summary alone cannot prove what was unconfirmed');
      report.gmail.inputDigest = '0'.repeat(64);
      assert.throws(() => compare(write('unbound-import', report)), dropped, 'the original digests must match the build');

      const complementary = write('complementary', { ...snapshot('private', newer,
        [sent('shared', 't1', `Unconfirmed Alias <${alias}>`, at)]), accountEvidence: 'provider-reported' });
      const split = [full, complementary];
      const splitImport = loadContactImport({ ...options, output: migrationOutput, gmailFile: split });
      report.gmail.inputDigest = splitImport.gmail.inputDigest;
      report.gmail.coverageComparison.snapshots = splitImport.gmailComparison.snapshots;
      report.gmail.coverageComparison.merged = {
        threads: 1, messages: 1, namedAddresses: 3, latestActivity: new Date(at).toISOString(),
        participantAddresses: 3, datedMessages: 1
      };
      assert.deepEqual(compare(write('complementary-legacy-import', report), split), splitImport.gmailComparison.merged);
    }
  }
});

test('migration replays an earlier in-file duplicate merge that kept an unknown copy\'s extra Cc', t => {
  const folder = tempFolder(t, 'gmail-snapshots-in-file-replay-');
  const write = (name: string, value: unknown) => {
    const file = path.join(folder, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const older = '2026-11-20T00:00:00.000Z', newer = '2026-11-25T00:00:00.000Z', at = '2026-11-01T10:00:00Z';
  const confirmedRaw = snapshot('private', older, [sent('shared', 't1', 'Ada Fixture <ada@example.invalid>', at)]);
  const full = write('full', { ...confirmedRaw, retrieval: { ...confirmedRaw.retrieval, asOf: older } });
  const known = sent('dup', 't2', 'bo@example.invalid', '2026-11-24T10:00:00Z');
  const unknown = structuredClone(known);
  unknown.message.payload.headers.push({ name: 'Cc', value: 'cy@example.invalid' });
  Object.assign(unknown, { direction: 'unknown', directionEvidence: null });
  const raw = snapshot('private', newer, [known, unknown]);
  const unconfirmed = write('unconfirmed', { ...raw, retrieval: { ...raw.retrieval, asOf: newer },
    accountEvidence: 'provider-reported' });
  const input = path.join(folder, 'contacts.csv');
  fs.writeFileSync(input, 'Name,E-mail 1 - Value\nAda Fixture,ada@example.invalid\n');
  const options = { input, output: path.join(folder, 'out'), gmailFile: [full, unconfirmed], timeZone: 'UTC' };
  fs.mkdirSync(options.output);
  const result = importContactCSV(options);
  const report = JSON.parse(fs.readFileSync(path.join(path.dirname(result.file), 'contact-import.json'), 'utf8'));
  // An earlier build kept the unknown copy's Cc, so its published floor counts cy among the participants.
  report.gmail.coverageComparison.merged = { threads: 2, messages: 2, namedAddresses: 2,
    latestActivity: '2026-11-24T10:00:00.000Z', participantAddresses: 4, datedMessages: 2 };
  const migration = path.join(folder, 'migration');
  fs.mkdirSync(migration);
  const imported = loadContactImport({ ...options, output: migration, gmailPreviousFile: write('legacy-import', report) });
  assert.equal(imported.gmail.observations.length, 1, 'the unconfirmed copy still adds no activity');
  assert.deepEqual(imported.gmailComparison.previous, imported.gmailComparison.merged);
  const single = readGmailMetadata(unconfirmed, 'private');
  assert.deepEqual(single.observations.map(row => [row.direction, row.cc]), [['sent', []]],
    'the live row keeps only the attributed copy\'s recipients');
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

test('adding an unconfirmed copy leaves a single confirmed legacy projection unchanged', t => {
  const folder = tempFolder(t, 'gmail-snapshots-legacy-confirmation-');
  const legacy = path.join(folder, 'legacy.json'), unconfirmed = path.join(folder, 'unconfirmed.json');
  const retrievedAt = '2026-11-20T00:00:00.000Z';
  const row: GmailRow = { timestamp: '2026-11-01T10:00:00.000Z', direction: 'sent', from: owner, to: ['ada@example.invalid'], cc: [] };
  const raw = snapshot('synthetic', retrievedAt, []);
  const { gaps, ...coverage } = raw.coverage;
  fs.writeFileSync(legacy, JSON.stringify({ dataClass: 'synthetic', source: 'email', account: owner, retrievedAt,
    coverage, observations: [row, row] }));
  fs.writeFileSync(unconfirmed, JSON.stringify({ ...raw, accountEvidence: 'provider-reported' }));

  const single = readGmailSnapshots([legacy], 'synthetic');
  const mixed = readGmailSnapshots([legacy, unconfirmed], 'synthetic');
  assert.equal(gmailCoverageSummary(mixed.gmail).messages, 2);
  assert.deepEqual(mixed.gmail.observations, single.gmail.observations);
  assert.equal(mixed.originals.length, 2);

  const pending = readGmailMetadata(unconfirmed, 'synthetic');
  const gmailNames = { names: new Map([['ada@example.invalid', new Map([['ada fixture', 'Ada Fixture']])]]),
    inputDigest: 'synthetic', originalBytes: Buffer.from('synthetic') };
  const model = (gmail: typeof pending | null) =>
    connectionModel({ observations: null, gmail, gmailNames, timeZone: 'UTC', buildAt: retrievedAt });
  assert.deepEqual(model(pending).addressNames, model(null).addressNames);
  assert.equal(model(single.gmail).addressNames.get('ada@example.invalid'), 'Ada Fixture');
});

test('both paired loaders enforce all published Gmail floors regardless of target order', t => {
  const folder = tempFolder(t, 'paired-gmail-floors-'), output = path.join(folder, 'build');
  const input = path.join(folder, 'contacts.csv'), gmailFile = path.join(folder, 'gmail.json');
  const buildAt = '2026-11-20T00:00:00.000Z';
  fs.mkdirSync(output);
  fs.writeFileSync(input, 'Name,E-mail 1 - Value\nAda Fixture,ada@example.invalid\n');
  fs.writeFileSync(gmailFile, JSON.stringify(snapshot('private', buildAt, [
    sent('m1', 't1', 'Ada Fixture <ada@example.invalid>', '2026-11-01T10:00:00Z')])));
  const floor = (threads: number) => {
    const target = path.join(folder, `target-${threads}`);
    fs.mkdirSync(target);
    const file = path.join(target, GMAIL_COVERAGE_FILE);
    fs.writeFileSync(file, JSON.stringify(gmailCoverageFile({ threads, messages: threads, namedAddresses: 0, latestActivity: null })));
    return file;
  };
  const lower = floor(1), higher = floor(2);
  const options = { input, output, gmailFile, timeZone: 'UTC' };
  const legacyLoad: typeof loadWithReviewEdits = ({ gmailPublishedFiles, ...legacyOptions }, at) =>
    loadWithReviewEdits(legacyOptions, at);
  assert.equal(legacyLoad({ ...options, gmailPreviousFile: lower }, buildAt).imported.gmailComparison.merged.threads, 1);
  for (const gmailPublishedFiles of [[lower, higher], [higher, lower]]) {
    const paired = { ...options, gmailPublishedFiles };
    for (const load of [legacyLoad, loadWithReviewEdits]) {
      assert.throws(() => loadPairedContactImport(load, paired, buildAt), { code: 'gmail_coverage_dropped' });
      const allowed = loadPairedContactImport(load, { ...paired, gmailRemovals: ['threads'] }, buildAt);
      assert.equal(allowed.imported.gmailComparison.merged.threads, 1);
    }
  }
  const incompatibleLoad: typeof loadWithReviewEdits = (opts, at) => {
    const loaded = legacyLoad(opts, at);
    return { ...loaded, imported: { ...loaded.imported, gmailComparison: null } };
  };
  assert.throws(() => loadPairedContactImport(incompatibleLoad, { ...options, gmailPublishedFiles: [lower] }, buildAt),
    { code: 'paired_gmail_coverage_incompatible' });
  assert.deepEqual(fs.readdirSync(output), [], 'the pair does not publish an offline build');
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
  assert.deepEqual(JSON.parse(fs.readFileSync(published, 'utf8')),
    { schemaVersion: 2, kind: 'heartbeat-gmail-coverage', merged: manifest.gmail.coverageComparison.merged });
  fs.mkdirSync(third);
  assert.throws(() => importContactCSV({ input, output: third, timeZone: 'UTC', gmailFile: [partial], gmailPreviousFile: published }),
    (error: unknown) => errorCode(error) === 'gmail_coverage_dropped', 'the published coverage summary is a floor too');
});
