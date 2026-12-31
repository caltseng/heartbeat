import { cli, tempFolder } from '../dev/fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { requestedWindow, placedDate, wrappedReport } from './wrapped.ts';
import type { WrappedReport } from './wrapped.ts';
import type { Observation } from '../links/messages-observations.ts';
import { contactImportArgs, loadContactImport } from '../model/contact-import.ts';
import { HOUSEHOLDS_TAB } from '../model/sheet-tables.ts';
import { projectGoogleCSV } from '../model/contact-data.ts';
import { contactSnapshotGraph } from '../model/connection-graph.ts';
import type { GmailRow, GmailSource } from '../sources/gmail-metadata.ts';
import { mergeGmailSources } from '../sources/gmail-snapshots.ts';

// Synthetic fixtures only: invented names, reserved example numbers and example.invalid addresses.
type Thread = { id: string; kind: string; idKind?: string; phones?: string[] };
type Row = [thread: string, message: string, date: string, yearIndependentlyVerified?: boolean];
function batch(retrievedAt: string, period: { start: string; end: string }, threads: Thread[], rows: Row[],
  completeness: 'partial' | 'complete' = 'partial') {
  const start = Date.parse(period.start), end = Date.parse(period.end);
  return {
    schemaVersion: 1, dataClass: 'private', kind: 'bounded-ui-metadata-observations',
    manualRun: { schemaVersion: 1, dataClass: 'private', period: { preset: 'custom', timeZone: 'UTC', ...period, asOf: retrievedAt },
      sources: [{ source: 'text-messages', account: 'fixture-messages', connector: 'fixture-ui',
        status: completeness === 'complete' ? 'collected' : 'partial',
        fields: ['threads.id', 'threads.idKind', 'threads.kind', 'identities.id', 'identities.idKind', 'identities.isSelf',
          'identities.addresses', 'memberships.threadId', 'memberships.identityId'],
        operation: 'fixture.metadata', responseRefs: ['fixture-metadata.json'], retrievedAt,
        gaps: completeness === 'complete' ? [] : ['Synthetic private gap note'],
        handoff: { schemaVersion: 1, dataClass: 'private', source: 'text-messages', account: 'fixture-messages', connector: 'fixture-ui',
          coverage: { start: period.start, end: period.end, completeness, basis: 'Synthetic fixture batch' },
          pages: [{ cursor: null as string | null, nextCursor: null as string | null, retrievedAt,
            threads: threads.map(thread => ({ id: thread.id, idKind: thread.idKind ?? 'provider', kind: thread.kind })),
            identities: [{ id: 'owner', idKind: 'local', isSelf: true }, ...threads.filter(thread => thread.phones).map(thread =>
              ({ id: `${thread.id}-peer`, idKind: 'local', isSelf: false, addresses: thread.phones.map(value => ({ type: 'phone', value })) }))],
            memberships: threads.filter(thread => thread.phones).flatMap(thread =>
              [{ threadId: thread.id, identityId: 'owner' }, { threadId: thread.id, identityId: `${thread.id}-peer` }]),
            events: [] as unknown[] }] } }] },
    observedUiMetadata: { account: 'fixture-messages', dateEvidence: [] as unknown[],
      messages: rows.map(([threadUiId, messageUiId, date, yearIndependentlyVerified = false]) => {
        const from = Date.parse(`${date}T00:00:00Z`), to = from + 86400000;
        return { messageUiId, threadUiId, coreUiIdMatches: true, isOutgoing: true, isRcs: null as boolean | null, inferredLocalDate: date,
          dateBasis: yearIndependentlyVerified ? 'Fixture divider with explicit year' : 'Fixture divider',
          temporalPrecision: 'day', yearIndependentlyVerified,
          possibleInstantRange: { startInclusive: `${date}T00:00:00Z`, endExclusive: new Date(to).toISOString() },
          requestedWindowMembership: to <= start || from >= end ? 'inferred-outside' :
            from >= start && to <= end ? 'inferred-inside' : 'inferred-overlaps-boundary' };
      }) }
  };
}

const ADA = '+12025550100', BO = '+12025550102';
function fixture(t: Parameters<typeof tempFolder>[0]) {
  const folder = tempFolder(t, 'wrapped-'), input = path.join(folder, 'contacts.csv'), gmail = path.join(folder, 'gmail.json');
  fs.writeFileSync(input, 'Name,Phone 1 - Value,E-mail 1 - Value\nAda Fixture,+1 (202) 555-0100,ada@example.invalid\n' +
    'Bo Fixture,+12025550102,bo@example.invalid\nCy Fixture,+12025550103,\n');
  const first = batch('2026-03-01T00:00:00Z', { start: '2026-01-01T00:00:00Z', end: '2026-03-01T00:00:00Z' }, [
    { id: 'ada', kind: 'direct', phones: [ADA] }, { id: 'bo', kind: 'direct', phones: [BO] },
    { id: 'grp', kind: 'group', phones: [ADA] }, { id: 'unk', kind: 'direct', phones: ['+12025550199'] },
    { id: 'loc', kind: 'direct', idKind: 'local', phones: [BO] }
  ], [['ada', 'm1', '2026-01-10'], ['ada', 'm2', '2026-02-11'], ['ada', 'm0', '2025-06-01'], ['bo', 'b1', '2026-02-12'],
    ['grp', 'g1', '2026-02-13'], ['grp', 'g2', '2026-02-14'], ['unk', 'u1', '2026-02-14'], ['loc', 'x1', '2026-02-15']]);
  const second = batch('2026-06-01T00:00:00Z', { start: '2026-02-01T00:00:00Z', end: '2026-06-01T00:00:00Z' }, [
    { id: 'ada', kind: 'direct', phones: [ADA] }, { id: 'bo', kind: 'direct', phones: [BO] },
    { id: 'loc', kind: 'direct', idKind: 'local', phones: [BO] }
  ], [['ada', 'm2', '2026-02-11'], ['bo', 'b2', '2026-05-01'], ['loc', 'x1', '2026-02-15']]);
  const files = [first, second].map((value, index) => {
    const file = path.join(folder, `batch-${index}.json`);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  });
  const sent = (timestamp: string, to: string[]) => ({ timestamp, direction: 'sent', from: 'owner@example.invalid', to, cc: [] as string[] });
  fs.writeFileSync(gmail, JSON.stringify({ dataClass: 'private', source: 'email', account: 'owner@example.invalid',
    coverage: { start: '2026-03-01T00:00:00Z', end: '2026-06-01T00:00:00Z', completeness: 'partial', basis: 'Synthetic fixture' },
    observations: [sent('2026-03-05T12:00:00Z', ['ada@example.invalid']), sent('2026-03-05T12:00:00Z', ['ada@example.invalid']),
      sent('2026-03-06T12:00:00Z', ['ada@example.invalid', 'bo@example.invalid']),
      { timestamp: '2026-04-02T12:00:00Z', direction: 'received', from: 'stranger@example.invalid', to: ['owner@example.invalid'], cc: [] },
      sent('2025-05-01T12:00:00Z', ['ada@example.invalid'])] }));
  return { folder, input, gmail, files };
}

const WRAPPED = path.join(__dirname, 'wrapped.ts');
async function wrapped(t: Parameters<typeof tempFolder>[0], args: (f: ReturnType<typeof fixture>) => string[]) {
  const f = fixture(t), output = path.join(f.folder, 'out');
  fs.mkdirSync(output);
  const run = await cli(WRAPPED, ['--input', f.input, '--output', output, '--time-zone', 'UTC', ...args(f)]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'Private Wrapped report saved locally; it describes saved coverage only.\n');
  assert.deepEqual(fs.readdirSync(output).sort(), ['wrapped-summary.json', 'wrapped.json', 'wrapped.md']);
  return { report: JSON.parse(fs.readFileSync(path.join(output, 'wrapped.json'), 'utf8')) as WrappedReport,
    markdown: fs.readFileSync(path.join(output, 'wrapped.md'), 'utf8'), f };
}
const card = (report: WrappedReport, id: string) => report.cards.find(entry => entry.id === id);
const highlights = (markdown: string) => markdown.slice(0, markdown.indexOf('## Not claimed'));

test('requestedWindow defaults to the trailing twelve months ending at the local as-of date, or one calendar year', () => {
  const trailing = requestedWindow({ asOf: '2026-06-01T03:00:00Z', timeZone: 'America/Los_Angeles' });
  assert.equal(trailing.start, '2025-06-01');
  assert.equal(trailing.end, '2026-05-31');
  assert.equal(trailing.months.length, 12);
  assert.equal(trailing.months.at(-1), '2026-05');
  const year = requestedWindow({ asOf: '2026-06-01T00:00:00Z', timeZone: 'UTC', year: 2025 });
  assert.deepEqual([year.kind, year.start, year.end, year.months[0], year.months[11]],
    ['calendar-year', '2025-01-01', '2025-12-31', '2025-01', '2025-12']);
  assert.throws(() => requestedWindow({ asOf: '2026-06-01T00:00:00Z', timeZone: 'UTC', year: 2027 }));
});

test('placedDate ranks only day-precision dates whose year is verified or bounded by the saved batch', () => {
  const base = { inferredLocalDate: '2026-02-01', temporalPrecision: 'day', yearIndependentlyVerified: false,
    requestedWindowMembership: 'inferred-inside' } as unknown as Observation;
  assert.equal(placedDate(base), '2026-02-01');
  assert.equal(placedDate({ ...base, requestedWindowMembership: 'inferred-outside' }), null);
  assert.equal(placedDate({ ...base, requestedWindowMembership: 'inferred-overlaps-boundary' }), null);
  assert.equal(placedDate({ ...base, requestedWindowMembership: 'inferred-outside', yearIndependentlyVerified: true }), '2026-02-01');
  assert.equal(placedDate({ ...base, temporalPrecision: 'month' } as unknown as Observation), null);
  assert.equal(placedDate({ ...base, inferredLocalDate: null }), null);
});

test('contacts:wrapped audits a sparse saved sample and ranks only deduplicated, dated, direct, linked evidence', async t => {
  const { report, markdown } = await wrapped(t, f => ['--as-of', '2026-06-01T00:00:00Z', '--gmail', f.gmail,
    ...f.files.flatMap(file => ['--observations', file])]);
  assert.equal(report.dataClass, 'private');
  assert.equal(report.title, 'Observed connections in the saved sample');
  assert.equal(report.coverage.fullCoverage, false);
  assert.deepEqual([report.window.start, report.window.end, report.window.months.length], ['2025-07-01', '2026-06-01', 12]);
  assert.deepEqual(report.window.observedMonths, ['2026-01', '2026-02', '2026-03', '2026-05']);
  assert.equal(report.window.unobservedMonths.length, 8);
  // m0 sits outside its batch period, so its inferred year is unverified: unplaceable and never ranked.
  assert.deepEqual(report.coverage.messages, { ...report.coverage.messages, records: 10, unplaceable: 1, inWindow: 9, direct: 6,
    group: 2, unresolved: 1, uniqueDirect: 4, overlappingBatches: 1 });
  const messages = card(report, 'messages-direct');
  // m2 repeats across batches (counted once); Bo's provider and local lineages are kept apart, never summed (2, not 4).
  assert.deepEqual(messages.items.map(item => [item.label, item.count, item.tied]), [['Ada Fixture', 2, true], ['Bo Fixture', 2, true]]);
  assert.deepEqual(messages.items[0].evidence.months, ['2026-01', '2026-02']);
  assert.ok(messages.items.every(item => item.evidence.chats.length > 0));
  assert.deepEqual(report.coverage.gmail, { rows: 5, ineligible: 0, inWindow: 3, outsideWindow: 1, direct: 1, shared: 1, unlinked: 1, duplicates: 1 });
  const gmail = card(report, 'gmail-direct');
  assert.deepEqual(gmail.items.map(item => [item.label, item.count, item.tied, item.evidence.months]),
    [['Ada Fixture', 1, false, ['2026-03']]]);
  assert.ok(!messages.items[0].evidence.chats.some(id => gmail.items[0].evidence.chats.includes(id)), 'channel evidence stays separate');
  const busiest = card(report, 'busiest-months');
  assert.deepEqual(busiest.items.map(item => [item.label, item.people, item.tied]),
    [['2026-02', 2, false], ['2026-01', 1, true], ['2026-03', 1, true]]);
  assert.deepEqual(card(report, 'repeated').items.map(item => [item.label, item.count]), [['Ada Fixture', 3], ['Bo Fixture', 2]]);
  assert.equal(card(report, 'circles').available, false);
  const shown = report.cards.flatMap(entry => entry.items ?? []).map(item => item.label);
  assert.ok(!shown.includes('Cy Fixture') && !shown.some(label => /Unnamed|stranger|555/.test(label)), 'unresolved or identity-only not ranked');
  assert.match(markdown, /^# Observed connections in the saved sample\n/);
  assert.ok(markdown.indexOf('## Coverage first') < markdown.indexOf('## Highlights'));
  assert.doesNotMatch(highlights(markdown), /Heartbeat Wrapped|new friend|reconnect|strength|score:|%|milestone|trend|gap in/i);
  assert.match(markdown, /1 unplaceable/);
  assert.doesNotMatch(markdown, /\b1 (records|people|months)\b/);
});

test('contacts:wrapped keeps inferred-date eligibility tied to the original batch', async t => {
  for (const [window, end] of [['disjoint', '2026-02-01'], ['overlapping', '2026-03-05']]) {
    for (const order of [[0, 1], [1, 0]]) {
      await t.test(`${window} windows, input order ${order.join(',')}`, async t => {
        const { report } = await wrapped(t, f => {
          const threads = [{ id: 'ada', kind: 'direct', phones: [ADA] }];
          const january = batch('2026-03-10T00:00:00Z', { start: '2026-01-01T00:00:00Z', end: `${end}T00:00:00Z` },
            threads, [['ada', 'january', '2026-01-10']]);
          const march = batch('2026-05-01T00:00:00Z', { start: '2026-03-01T12:00:00Z', end: '2026-04-01T00:00:00Z' },
            threads, [['ada', 'outside', '2026-02-20'], ['ada', 'boundary', '2026-03-01'],
              ['ada', 'inside', '2026-03-12'], ['ada', 'verified', '2026-04-03', true]]);
          [january, march].forEach((value, index) => fs.writeFileSync(f.files[index], JSON.stringify(value)));
          return ['--as-of', '2026-05-01T00:00:00Z', ...order.flatMap(index => ['--observations', f.files[index]])];
        });
        const { records, placed, unplaceable, uniqueDirect } = report.coverage.messages;
        assert.deepEqual({ records, placed, unplaceable, uniqueDirect }, { records: 5, placed: 3, unplaceable: 2, uniqueDirect: 3 });
        assert.deepEqual(report.window.observedMonths, ['2026-01', '2026-03', '2026-04']);
        assert.deepEqual(card(report, 'messages-direct').items.map(item => [item.count, item.evidence.months]),
          [[3, ['2026-01', '2026-03', '2026-04']]]);
      });
    }
  }
});

test('contacts:wrapped counts an equivalent repeated message once when either capture supports its date', async t => {
  for (const order of [[0, 1], [1, 0]]) {
    await t.test(`tied retrieval times, input order ${order.join(',')}`, async t => {
      const { report } = await wrapped(t, f => {
        const threads = [{ id: 'ada', kind: 'direct', phones: [ADA] }];
        const rows: Row[] = [['ada', 'repeated', '2026-02-20']];
        const captures = [
          { start: '2026-03-01T00:00:00Z', end: '2026-04-01T00:00:00Z' },
          { start: '2026-02-01T00:00:00Z', end: '2026-03-05T00:00:00Z' }
        ];
        captures.forEach((period, index) => {
          const capture = batch('2026-05-01T00:00:00Z', period, threads, rows);
          if (index === 1) {
            const range = capture.observedUiMetadata.messages[0].possibleInstantRange;
            range.startInclusive = new Date(range.startInclusive).toISOString();
          }
          fs.writeFileSync(f.files[index], JSON.stringify(capture));
        });
        return ['--as-of', '2026-05-01T00:00:00Z', ...order.flatMap(index => ['--observations', f.files[index]])];
      });
      const { records, uniqueDirect, overlappingBatches, conflictingBatches } = report.coverage.messages;
      assert.deepEqual([records, uniqueDirect, overlappingBatches, conflictingBatches], [1, 1, 1, 0]);
      assert.deepEqual(report.window.observedMonths, ['2026-02']);
    });
  }
});

test('Wrapped counts eligible Gmail messages by provider ID, not headers or thread ID', t => {
  const f = fixture(t), output = path.join(f.folder, 'out');
  fs.mkdirSync(output);
  const { options } = contactImportArgs(['--input', f.input, '--output', output, '--time-zone', 'UTC', '--gmail', f.gmail], [], 'Invalid fixture arguments.');
  const imported = loadContactImport(options);
  const [legacy, , shared, unlinked] = imported.gmail.observations;
  const first = { ...legacy, providerMessageId: 'message-1', providerThreadId: 'thread-1' };
  const input = { ...imported, gmail: { ...imported.gmail, observations: [
    { ...first, direction: 'unknown' as const, timestamp: '2026-01-05T12:00:00Z' },
    first, { ...first, providerMessageId: 'message-2' },
    { ...first, timestamp: '2026-02-05T12:00:00Z' },
    shared, { ...shared, direction: 'unknown' as const },
    { ...legacy, to: ['owner@example.invalid'], timestamp: '2026-05-05T12:00:00Z' },
    { ...legacy, to: ['bo@example.invalid'], direction: 'unknown' as const },
    { ...legacy, to: ['bo@example.invalid'], from: null },
    { ...legacy, timestamp: null },
    { ...legacy, to: ['bo@example.invalid'], timestamp: '2025-05-01T12:00:00Z' }, unlinked,
  ] } };
  const graph = contactSnapshotGraph({ ...input, exactIdentitiesOnly: true });
  const report = wrappedReport(input, graph, { asOf: '2026-06-01T00:00:00Z', timeZone: 'UTC' });
  assert.deepEqual(report.window.observedMonths, ['2026-03']);
  assert.deepEqual(report.coverage.gmail, { rows: 12, ineligible: 5, inWindow: 5, outsideWindow: 1, direct: 2, shared: 2, unlinked: 1, duplicates: 1 });
  assert.deepEqual(card(report, 'gmail-direct').items.map(item => [item.label, item.count]), [['Ada Fixture', 2]]);
});

test('Wrapped retains eligible attribution over an unknown Gmail copy in either order', () => {
  const owner = 'owner@example.invalid', peer = 'ada@example.invalid', asOf = '2026-06-01T00:00:00Z';
  const snapshot = projectGoogleCSV(Buffer.from(`Name,E-mail 1 - Value\nAda Fixture,${peer}\n`), 'synthetic', asOf);
  const row: GmailRow = { providerMessageId: 'message-1', providerThreadId: 'thread-1', direction: 'sent',
    from: owner, to: [peer], cc: [], timestamp: '2026-03-02T12:00:00Z' };
  const older: GmailSource = { account: owner, inputDigest: 'older-fixture', retrievedAt: '2026-04-01T00:00:00Z',
    coverage: { start: '2026-01-01T00:00:00Z', end: asOf, completeness: 'partial', basis: 'Synthetic fixture' },
    observations: [row] };
  const unknown: GmailRow = { ...row, direction: 'unknown', from: null, to: [], cc: ['bee@example.invalid'], timestamp: null };
  for (const [eligibleAt, unknownAt] of [['2026-04-01T00:00:00Z', asOf], [asOf, '2026-04-01T00:00:00Z']]) {
    const gmail = mergeGmailSources([
      { ...older, inputDigest: 'unknown-fixture', retrievedAt: unknownAt, observations: [unknown] },
      { ...older, retrievedAt: eligibleAt }]);
    const input: Parameters<typeof wrappedReport>[0] = { snapshot, gmail, observations: null, muse: [], sources: [] };
    const graph = contactSnapshotGraph({ snapshot, gmail, observations: null, timeZone: 'UTC', buildAt: asOf });
    const report = wrappedReport(input, graph, { asOf, timeZone: 'UTC' });
    assert.equal(gmail.duplicatesRemoved, 1);
    assert.deepEqual(report.window.observedMonths, ['2026-03'], unknownAt);
    assert.deepEqual(card(report, 'gmail-direct').items.map(item => [item.label, item.count]), [['Ada Fixture', 1]], unknownAt);
  }

  const supplemented = mergeGmailSources([{
    ...older, observations: [{ ...row, to: [] }]
  }, {
    ...older, inputDigest: 'recipient-fixture', retrievedAt: asOf, observations: [{ ...row, timestamp: null }]
  }]).observations[0];
  assert.deepEqual([supplemented.timestamp, supplemented.to], [row.timestamp, [peer]]);
});

test('Gmail ingestion and Wrapped read back one observation from equivalent copies in every input order', () => {
  const owner = 'owner@example.invalid', peer = 'ada@example.invalid', asOf = '2026-06-01T00:00:00Z';
  const snapshot = projectGoogleCSV(Buffer.from(`Name,E-mail 1 - Value\nAda Fixture,${peer}\n`), 'synthetic', asOf);
  const row: GmailRow = { providerMessageId: 'message-1', providerThreadId: 'thread-1', direction: 'sent',
    from: owner, to: [peer], cc: [], timestamp: '2026-03-02T12:00:00Z' };
  const copy = (inputDigest: string, retrievedAt: string, observation: GmailRow, accountEvidence?: GmailSource['accountEvidence']): GmailSource =>
    ({ account: owner, ...(accountEvidence && { accountEvidence }), inputDigest, retrievedAt,
      coverage: { start: '2026-01-01T00:00:00Z', end: retrievedAt, completeness: 'partial', basis: 'Synthetic fixture' },
      observations: [observation] });
  // Two confirmed copies each know half the facts; an unconfirmed copy disagrees on the date and adds a recipient.
  const copies = [copy('recipients', '2026-04-01T00:00:00Z', { ...row, timestamp: null }),
    copy('date', '2026-05-01T00:00:00Z', { ...row, to: [] }),
    copy('unconfirmed', asOf, { ...row, timestamp: '2026-01-09T12:00:00Z', cc: ['bee@example.invalid'] }, 'provider-reported')];
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const builds = orders.map(order => {
    const gmail = mergeGmailSources(order.map(index => copies[index]));
    const graph = contactSnapshotGraph({ snapshot, gmail, observations: null, timeZone: 'UTC', buildAt: asOf });
    const report = wrappedReport({ snapshot, gmail, observations: null, muse: [], sources: [] }, graph, { asOf, timeZone: 'UTC' });
    return { observations: gmail.observations, coverage: gmail.coverage, inputDigest: gmail.inputDigest,
      wrapped: report.coverage.gmail, months: report.window.observedMonths,
      cards: card(report, 'gmail-direct').items.map(item => [item.label, item.count]) };
  });
  for (const [index, build] of builds.entries()) assert.deepEqual(build, builds[0], `order ${orders[index].join('')}`);
  assert.deepEqual(builds[0].observations.map(({ providerMessageId, timestamp, to, cc }) => ({ providerMessageId, timestamp, to, cc })),
    [{ providerMessageId: 'message-1', timestamp: row.timestamp, to: [peer], cc: [] }], 'complementary facts join; unconfirmed facts add nothing');
  assert.deepEqual([builds[0].months, builds[0].cards], [['2026-03'], [['Ada Fixture', 1]]]);
  assert.equal(builds[0].wrapped.direct, 1);
});

test('Wrapped counts alias replies but not mail with an additional known blind recipient', () => {
  const address = 'ada.fixture+test@googlemail.com', owner = 'owner@example.invalid', asOf = '2026-06-01T00:00:00Z';
  const otherAddress = 'ada.fixture@gmail.com';
  const snapshot = projectGoogleCSV(Buffer.from(`Name,E-mail 1 - Value,E-mail 2 - Value\nAda Fixture,${address},${otherAddress}\n`),
    'synthetic', asOf);
  const sent = { direction: 'sent' as const, from: owner, to: [address], cc: [] as string[] };
  const gmail: GmailSource = { account: owner, coverage: { start: '2026-03-01T00:00:00Z', end: asOf,
    completeness: 'partial', basis: 'Synthetic fixture' }, observations: [
      { ...sent, timestamp: '2026-03-01T12:00:00Z', bcc: ['blind@example.invalid'] },
      { ...sent, timestamp: '2026-03-02T12:00:00Z', to: [address, otherAddress], providerThreadId: 'direct' },
      { timestamp: '2026-03-08T12:00:00Z', direction: 'received', from: 'adafixture@gmail.com', to: [owner], cc: [],
        providerThreadId: 'direct' },
      { ...sent, timestamp: '2026-03-09T12:00:00Z', bcc: ['blind@example.invalid'] }
    ] };
  const input: Parameters<typeof wrappedReport>[0] = { snapshot, gmail, observations: null, muse: [], sources: [] };
  const graph = contactSnapshotGraph({ snapshot, gmail, observations: null, muse: [], timeZone: 'UTC', buildAt: asOf });
  const report = wrappedReport(input, graph, { asOf, timeZone: 'UTC' });
  const directChats = graph.chats.filter(chat => chat.platform === 'gmail' && chat.kind === 'one-to-one');
  assert.equal(directChats.length, 1);
  const ada = graph.nodes.find(node => node.label === 'Ada Fixture');
  assert.ok(ada);
  for (const spelling of [address, otherAddress]) assert.equal(graph.fieldTrace?.nodes.get(`gmail|${spelling}`), ada.id);
  assert.deepEqual(directChats.map(chat => chat.members), [[ada.id]]);
  assert.deepEqual(report.coverage.gmail, { rows: 4, ineligible: 0, inWindow: 4, outsideWindow: 0, direct: 2, shared: 2, unlinked: 0, duplicates: 0 });
  assert.deepEqual(card(report, 'gmail-direct').items.map(item => [item.label, item.count]), [['Ada Fixture', 2]]);
  assert.doesNotMatch(JSON.stringify(report), /blind@example\.invalid/);
});

test('Wrapped agrees with the graph on mailbox conflicts inherited from reviewed Sheet aliases', () => {
  const owner = 'owner@example.invalid', asOf = '2026-06-01T00:00:00Z';
  const visible = 'ada.fixture@gmail.com', blind = 'adafixture+old@googlemail.com';
  const snapshot = projectGoogleCSV(Buffer.from(`Name,E-mail 1 - Value\nAda Fixture,${visible}\n` +
    `Bo Fixture,bo@example.invalid\nBo Former,${blind}\n`), 'synthetic', asOf);
  const [ada, bo, former] = snapshot.contacts;
  snapshot.contacts = [{ ...ada, idKind: 'provider' }, { ...bo, idKind: 'provider' }];
  snapshot.sheet = { spreadsheetId: 'fixture', selectedTab: 'People', retrievedAt: asOf, asOf,
    households: {}, identityFingerprint: 'fixture', friendshipTagsColumn: false,
    aliases: [{ id: former.id, sourceKey: former.sourceKey, personId: former.personId, displayName: former.displayName,
      addresses: former.addresses, targetId: bo.id }] };
  const sent = { direction: 'sent' as const, from: owner, to: [visible], cc: [] as string[] };
  const gmail: GmailSource = { account: owner, coverage: { start: '2026-03-01T00:00:00Z', end: asOf,
    completeness: 'partial', basis: 'Synthetic fixture' }, observations: [
      { ...sent, timestamp: '2026-03-01T12:00:00Z' },
      { ...sent, timestamp: '2026-03-02T12:00:00Z', bcc: [blind] }
    ] };
  const input: Parameters<typeof wrappedReport>[0] = { snapshot, gmail, observations: null, muse: [], sources: [] };
  const graph = contactSnapshotGraph({ snapshot, gmail, observations: null, muse: [], timeZone: 'UTC', buildAt: asOf });
  const report = wrappedReport(input, graph, { asOf, timeZone: 'UTC' });
  assert.deepEqual(graph.chats.filter(chat => chat.platform === 'gmail').map(chat => chat.kind).sort(), ['one-to-one', 'shared-email']);
  assert.deepEqual(report.coverage.gmail, { rows: 2, ineligible: 0, inWindow: 2, outsideWindow: 0, direct: 1, shared: 1, unlinked: 0, duplicates: 0 });
});

test('An unseen Gmail reply spelling uses a matching thread, not the order of contacted aliases', () => {
  const owner = 'owner@example.invalid', asOf = '2026-06-01T00:00:00Z';
  const saved = 'ada.fixture@gmail.com', unsaved = 'adafixture+tag@googlemail.com';
  const snapshot = projectGoogleCSV(Buffer.from(`Name,E-mail 1 - Value\nAda Fixture,${saved}\n`), 'synthetic', asOf);
  snapshot.contacts = snapshot.contacts.map(contact => ({ ...contact, idKind: 'provider' }));
  const sent = { direction: 'sent' as const, from: owner, cc: [] as string[] };
  const observations: GmailSource['observations'] = [
    { ...sent, timestamp: '2026-03-01T12:00:00Z', to: [unsaved], providerThreadId: 'unsaved' },
    { ...sent, timestamp: '2026-03-02T12:00:00Z', to: [saved], providerThreadId: 'saved' },
    { direction: 'received', from: 'adafixture@gmail.com', to: [owner], cc: [],
      timestamp: '2026-03-03T12:00:00Z', providerThreadId: 'unsaved', providerMessageId: 'unsaved-reply' },
    { direction: 'received', from: 'adafixture@gmail.com', to: [owner], cc: [],
      timestamp: '2026-03-03T12:00:00Z', providerThreadId: 'saved', providerMessageId: 'saved-reply' },
    { direction: 'received', from: 'adafixture@gmail.com', to: [owner], cc: [], timestamp: '2026-03-04T12:00:00Z' }
  ];
  const withRepeat = [...observations, observations[3]];
  const withBlind = withRepeat.map(row => row === observations[1] ? { ...row, bcc: ['blind@example.invalid'] } : row);
  for (const [rows, hasBlind] of [[withRepeat, false], [[...withRepeat].reverse(), false], [withBlind, true]] as const) {
    const gmail: GmailSource = { account: owner, coverage: { start: '2026-03-01T00:00:00Z', end: asOf,
      completeness: 'partial', basis: 'Synthetic fixture' }, observations: rows };
    const graph = contactSnapshotGraph({ snapshot, gmail, observations: null, muse: [], timeZone: 'UTC', buildAt: asOf });
    const ada = graph.nodes.find(node => node.label === 'Ada Fixture');
    assert.ok(ada);
    const activity = graph.chats.find(chat => chat.id === graph.gmailDirect?.chats.get(saved));
    assert.deepEqual([activity?.latest, activity?.members, activity?.kind], ['2026-03-03T12:00:00Z', [ada.id], 'one-to-one']);
    const report = wrappedReport({ snapshot, gmail, observations: null, muse: [], sources: [] }, graph, { asOf, timeZone: 'UTC' });
    assert.deepEqual(report.coverage.gmail, { rows: 6, ineligible: 0, inWindow: 5, outsideWindow: 0,
      direct: hasBlind ? 1 : 2, shared: hasBlind ? 1 : 0, unlinked: 3, duplicates: 1 });
    assert.deepEqual(card(report, 'gmail-direct').items.map(item => [item.label, item.count]), [['Ada Fixture', hasBlind ? 1 : 2]]);
    assert.doesNotMatch(JSON.stringify(report), /blind@example\.invalid/);
  }
});

test('contacts:wrapped does not rank header-only Gmail joined by a chart name', async t => {
  const { report } = await wrapped(t, f => {
    const gmail = JSON.parse(fs.readFileSync(f.gmail, 'utf8'));
    gmail.observations[3] = { timestamp: '2026-04-02T12:00:00Z', direction: 'sent',
      from: 'owner@example.invalid', to: ['stranger@example.invalid'], cc: [],
      headerNames: [{ address: 'stranger@example.invalid', name: 'Cy Fixture' }] };
    fs.writeFileSync(f.gmail, JSON.stringify(gmail));
    const muse = path.join(f.folder, 'muse.json');
    fs.writeFileSync(muse, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
      source: 'messenger', retrievedAt: '2026-06-01T00:00:00Z', requestedPeriod: 'Synthetic period', coverage: 'partial',
      gaps: ['Synthetic gap'], records: [{ chatType: 'one_to_one', reportedChatId: 'fixture-cy',
        reportedLatestSentAt: '2026-04-04T12:00:00Z', nativeEvidenceVerified: false, participants: [{ id: null, name: 'Cy Fixture' }] }] }));
    return ['--as-of', '2026-06-01T00:00:00Z', '--gmail', f.gmail, '--muse', muse];
  });
  assert.equal(report.coverage.gmail.unlinked, 1);
  assert.deepEqual(card(report, 'gmail-direct').items.map(item => item.label), ['Ada Fixture']);
});

test('contacts:wrapped defaults to the last covered local day for complete coverage', async t => {
  const { report, markdown } = await wrapped(t, f => {
    const period = { start: '2025-12-01T00:00:00Z', end: '2026-12-01T00:00:00Z' };
    fs.writeFileSync(f.files[0], JSON.stringify(batch('2026-12-10T00:00:00Z', period, [{ id: 'ada', kind: 'direct', phones: [ADA] }],
      [['ada', 'm1', '2025-12-01']], 'complete')));
    return ['--observations', f.files[0]];
  });
  assert.deepEqual([report.window.start, report.window.end], ['2025-12-01', '2026-11-30']);
  assert.equal(report.window.asOf, '2026-12-01T00:00:00.000Z');
  assert.deepEqual(report.window.observedMonths, ['2025-12']);
  assert.ok(!report.window.unobservedMonths.includes('2026-12'));
  assert.equal(report.coverage.fullCoverage, true);
  assert.equal(report.title, 'Heartbeat Wrapped');
  assert.match(markdown, /^# Heartbeat Wrapped\n/);
});

test('contacts:wrapped omits every highlight with a reason when saved evidence is empty', async t => {
  const { report, markdown } = await wrapped(t, () => ['--as-of', '2026-06-01T00:00:00Z', '--year', '2025']);
  assert.deepEqual([report.window.kind, report.window.start, report.window.end], ['calendar-year', '2025-01-01', '2025-12-31']);
  assert.equal(report.title, 'Observed connections in the saved sample');
  assert.deepEqual(report.window.observedMonths, []);
  for (const entry of report.cards) {
    assert.equal(entry.available, false, entry.id);
    assert.ok(entry.reason.length > 0 && entry.items === undefined);
  }
  assert.equal(report.coverage.identityOnly.contacts, 3);
  assert.equal((highlights(markdown).match(/^Not shown: /gm) ?? []).length, report.cards.length);
});

test('contacts:wrapped keeps the requested window when observations cover only part of it', async t => {
  const { report } = await wrapped(t, f => ['--year', '2026', ...f.files.flatMap(file => ['--observations', file])]);
  assert.equal(report.window.asOf, '2026-06-01T00:00:00.000Z');
  assert.deepEqual([report.window.start, report.window.end, report.window.months.length], ['2026-01-01', '2026-12-31', 12]);
  assert.equal(card(report, 'gmail-direct').reason, 'No saved Gmail metadata was provided.');
});

test('contacts:wrapped keeps named people and circles local while summarizing their ranked cards', async t => {
  const f = fixture(t), output = path.join(f.folder, 'out'), sheetFile = path.join(f.folder, 'sheet.json');
  const phone = (value: string) => JSON.stringify([{ label: 'Mobile', value }]);
  fs.writeFileSync(sheetFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: 'synthetic-wrapped-sheet', selectedTab: 'People', retrievedAt: '2026-06-01T00:00:00Z', asOf: null,
    tabs: [{ title: 'People', values: [
      ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows', 'Household (review)', 'friendship_tags'],
      ['contact-a', 'Ada Fixture', '[]', '[]', phone(ADA), '[]', '[2]', 'home', '["Choir","Book club"]'],
      ['contact-b', 'Bo Fixture', '[]', '[]', phone(BO), '[]', '[3]', '', '["Choir"]'],
      ['contact-c', 'Cy Fixture', '[]', '[]', phone('+12025550103'), '[]', '[4]', '', '["Hiking"]']] },
      { title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['home', 'Fixture Household']] }] }));
  fs.mkdirSync(output);
  const run = await cli(WRAPPED, ['--sheet', sheetFile, '--output', output, '--time-zone', 'UTC', '--as-of', '2026-06-01T00:00:00Z',
    ...f.files.flatMap(file => ['--observations', file])]);
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(fs.readFileSync(path.join(output, 'wrapped.json'), 'utf8')) as WrappedReport;
  const circles = card(report, 'circles');
  assert.equal(circles.available, true);
  assert.match(circles.note, /not proof of membership/);
  // Hiking has no observed member, so it is omitted rather than shown as zero.
  assert.deepEqual(circles.items.map(item => [item.label, item.people, item.count]),
    [['Choir', 2, 2], ['Book club', 1, 1], ['Fixture Household', 1, 1]]);
  const markdown = fs.readFileSync(path.join(output, 'wrapped.md'), 'utf8');
  assert.match(markdown, /- Ada Fixture:/);
  assert.match(markdown, /- Choir:/);
  assert.match(markdown, /- Fixture Household:/);

  const summaryText = fs.readFileSync(path.join(output, 'wrapped-summary.json'), 'utf8');
  assert.doesNotMatch(summaryText, /Ada Fixture|Bo Fixture|Cy Fixture|Choir|Book club|Hiking|Fixture Household|Synthetic private gap note|"chats"/);
  const summary = JSON.parse(summaryText);
  assert.deepEqual(summary.window.observedMonths, report.window.observedMonths);
  assert.deepEqual(summary.cards.find((entry: { id: string }) => entry.id === 'circles').items, [
    { rank: 1, count: 2, people: 2, tied: false },
    { rank: 2, count: 1, people: 1, tied: true },
    { rank: 3, count: 1, people: 1, tied: true }
  ]);
});

test('contacts:wrapped refuses unusable output folders and missing arguments without printing details', async t => {
  const f = fixture(t), output = path.join(f.folder, 'used');
  fs.mkdirSync(output);
  fs.writeFileSync(path.join(output, 'keep.txt'), 'x');
  const reused = await cli(WRAPPED, ['--input', f.input, '--output', output, '--time-zone', 'UTC', '--as-of', '2026-06-01T00:00:00Z']);
  assert.equal(reused.status, 1);
  assert.doesNotMatch(reused.stderr, /Fixture|example\.invalid|555/);
  assert.deepEqual(fs.readdirSync(output), ['keep.txt']);
  const noAsOf = await cli(WRAPPED, ['--input', f.input, '--output', fs.mkdtempSync(path.join(f.folder, 'fresh')), '--time-zone', 'UTC']);
  assert.equal(noAsOf.status, 1);
  const noZone = await cli(WRAPPED, ['--input', f.input, '--output', fs.mkdtempSync(path.join(f.folder, 'fresh')),
    '--as-of', '2026-06-01T00:00:00Z']);
  assert.equal(noZone.status, 1);
});