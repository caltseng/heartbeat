import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempFolder } from '../dev/fixtures.ts';
import { connectionModel } from '../model/connection-graph.ts';
import type { GraphChat, GraphNode } from '../model/connection-types.ts';
import { projectGoogleCSV } from '../model/contact-data.ts';
import type { LoadedContactImport } from '../model/contact-import.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { dashboardSources } from '../model/source-coverage.ts';
import { importContactCSV } from './contact-csv.ts';
import { buildCoverageLedger, COVERAGE_LEDGER, requireUnusedEvidence } from './coverage-ledger.ts';
import { coverageLedgerSection } from './source-freshness.ts';

const asOf = '2026-01-01T12:00:00Z', builtAt = '2026-01-21T12:00:00Z';
const csv = 'Name,Phone 1 - Value\nFictional Person,+12025550100\n';
const person: GraphNode = { id: 'synthetic', label: 'Fictional Person', initials: 'FP', kind: 'direct',
  ring: 'unknown', ringLabel: 'Unknown', lastActivity: null, lastNote: '', platforms: [], platformLabels: [],
  chats: [], photo: null, identityNote: '' };

test('coverage distinguishes saved chats, unknown totals, and missing sources; asserts a date for the right medium', () => {
  const snapshot = projectGoogleCSV(Buffer.from(csv), 'synthetic', builtAt);
  const observations: LoadedContactImport['observations'] = {
    inputDigest: 'a'.repeat(64), batches: [],
    period: { preset: 'custom', timeZone: 'UTC', start: asOf, end: builtAt, asOf: builtAt, bounds: '[start,end)', currentDayPartial: false },
    retrievedAt: asOf, coverage: { start: null, end: null, completeness: 'partial', basis: 'Synthetic' },
    messages: [], gaps: [], threads: [{ threadUiId: 'fixture', idKind: 'local', kind: 'group', participants: null }]
  };
  const sources = dashboardSources({ snapshot, observations, muse: [], photoRounds: [] });
  const model = connectionModel({ contacts: snapshot.contacts, observations: null, buildAt: builtAt, timeZone: 'UTC' });
  const node = { ...person, chats: ['fixture'], lastActivity: '2026-01-01' };
  const group: GraphChat = { id: 'fixture', label: 'Fictional Chat', platform: 'messages', kind: 'group',
    members: [node.id], latest: '2026-01-01', asOf: '2026-01-01', memberDatesUnknown: true };
  const ledger = buildCoverageLedger({ snapshot, observations, sources, gmail: null, graphMuse: [], selfLinks: null },
    { ...model, nodes: [node], chats: [group] }, builtAt, [
      { source: 'messages', person: node.label, chat: group.label, date: '2026-01-04' },
      { source: 'messages', person: node.label, chat: 'Different Chat', date: '2026-01-01' },
      { source: 'whatsapp', person: node.label, date: '2026-01-01' }
    ]);
  assert.equal(ledger.sources.length, 6);
  const message = ledger.sources.find(row => row.source === 'messages');
  assert.deepEqual([message.asOf, message.daysStale, message.known, message.captured, message.ownerMisses, message.nextAction],
    ['2026-01-01', 20, null, 1, { resolved: 1, unresolved: 1 }, 'Refresh Google Messages.']);
  const whatsapp = ledger.sources.find(row => row.source === 'whatsapp');
  assert.deepEqual([whatsapp.completeness, whatsapp.known, whatsapp.captured, whatsapp.ownerMisses],
    ['missing', null, 0, { resolved: 0, unresolved: 1 }]);
  assert.doesNotMatch(JSON.stringify(ledger), /Fictional Person|Fictional Chat|2025550100/);
});

test('a falling total does not hide an increase in a group or email date reason', () => {
  const snapshot = projectGoogleCSV(Buffer.from(csv), 'synthetic', asOf);
  const model = connectionModel({ contacts: snapshot.contacts, observations: null, timeZone: 'UTC' });
  const stale = { ...person, lastActivity: '2025-12-01' };
  const group: GraphChat = { id: 'group', label: 'Group', platform: 'messages', kind: 'group',
    members: [stale.id], latest: '2026-01-01', asOf: '2026-01-01', memberDatesUnknown: true };
  const email: GraphChat = { ...group, id: 'email', platform: 'gmail', kind: 'shared-email' };
  const ledger = buildCoverageLedger({ snapshot, observations: null, sources: [], gmail: null, graphMuse: [], selfLinks: null },
    { ...model, nodes: [stale], chats: [group, email] }, builtAt);
  assert.equal(ledger.unusedEvidence.groupMemberDate, 1);
  assert.equal(ledger.unusedEvidence.emailMemberDate, 1);
  assert.throws(() => requireUnusedEvidence(ledger.unusedEvidence,
    [{ ...ledger.unusedEvidence, emailMemberDate: 0, unappliedReviewDecision: 9 }]), /emailMemberDate: 0 -> 1/);
  const direct: GraphChat = { ...group, id: 'direct', kind: 'one-to-one', latest: '2026-01-15' };
  const later = { ...stale, chats: [group.id, direct.id], lastActivity: direct.latest };
  const after = buildCoverageLedger({ snapshot, observations: null, sources: [], gmail: null, graphMuse: [], selfLinks: null },
    { ...model, nodes: [later], chats: [group, email, direct] }, builtAt, [
      { source: 'messages', person: later.label, chat: group.label, date: '2026-01-01' },
      { source: 'gmail', person: later.label, date: '2026-01-01' }
    ]);
  assert.equal(after.unusedEvidence.groupMemberDate, 0);
  assert.equal(after.unusedEvidence.emailMemberDate, 1);
  assert.equal(after.sources.find(row => row.source === 'messages')?.ownerMisses.resolved, 1);
  assert.equal(after.sources.find(row => row.source === 'gmail')?.ownerMisses.unresolved, 1);
});

test('Muse freshness uses the latest export offset day and warns strictly after 48 hours', () => {
  const snapshot = projectGoogleCSV(Buffer.from(csv), 'synthetic', builtAt);
  const first = '2026-01-18T04:30:00Z', latest = '2026-01-20T04:30:00.123400Z';
  const sources: LoadedContactImport['sources'] = [
    { source: 'muse-messenger', family: 'messenger', label: 'Messenger via Muse', viaMuse: true,
      retrievedAt: first, museExportDay: '2026-01-17', asOf: null,
      coverage: { start: null, end: null, completeness: 'partial', basis: 'Synthetic' } }
  ];
  sources.push({ ...sources[0], retrievedAt: latest, museExportDay: '2026-01-19' });
  sources.push({ ...sources[0], retrievedAt: '2026-01-22T00:00:00Z', museExportDay: undefined });
  const graph = connectionModel({ contacts: snapshot.contacts, observations: null, timeZone: 'UTC' });
  const ledger = (at: string) => buildCoverageLedger({ snapshot, observations: null, sources, gmail: null, graphMuse: [], selfLinks: null }, graph, at);
  const row = (at: string) => ledger(at).sources.find(row => row.source === 'messenger');
  assert.deepEqual(row(latest)?.muse, { date: '2026-01-19', retrievedAt: latest, stale: false });
  assert.deepEqual([row(latest)?.asOf, row(latest)?.nextAction], ['2026-01-19', null]);
  assert.equal(row('2026-01-22T04:30:00.123Z')?.muse?.stale, false);
  assert.equal(row('2026-01-22T04:30:00.124Z')?.muse?.stale, true);
  assert.deepEqual(ledger(builtAt).sources.find(row => row.source === 'instagram')?.muse,
    { date: null, retrievedAt: null, stale: null });
  sources.push({ source: 'native-meta-messenger', family: 'messenger', label: 'Messenger export', retrievedAt: '2025-12-01T00:00:00Z',
    asOf: null, coverage: { start: null, end: null, completeness: 'partial', basis: 'Synthetic' } });
  assert.deepEqual([row(latest)?.asOf, row(latest)?.nextAction], ['2026-01-19', null],
    'an older native save does not date a platform that has a daily export');
  sources.push({ ...sources[0], retrievedAt: '2026-01-20T08:00:00Z', museExportDay: '2026-01-21' });
  assert.deepEqual([row('2026-01-20T12:00:00Z')?.asOf, row('2026-01-20T12:00:00Z')?.muse?.date], ['2026-01-21', '2026-01-21'],
    'a phone-local export day ahead of the UTC build day still dates the platform');
});

test('the newest route dates a platform, names it, and counts overlapping chats once', () => {
  const snapshot = projectGoogleCSV(Buffer.from(csv), 'synthetic', builtAt);
  const partial = { start: null as string | null, end: null as string | null, completeness: 'partial' as const, basis: 'Synthetic' };
  const observations: LoadedContactImport['observations'] = {
    inputDigest: 'a'.repeat(64), batches: [],
    period: { preset: 'custom', timeZone: 'UTC', start: asOf, end: asOf, asOf, bounds: '[start,end)', currentDayPartial: false },
    retrievedAt: asOf, coverage: partial, messages: [], gaps: [], threads: [
      { threadUiId: 'web-1', idKind: 'provider', kind: 'direct', participants: [{ key: 'a', phones: ['+1 202-555-0100'] }] },
      { threadUiId: 'web-2', idKind: 'provider', kind: 'group',
        participants: [{ key: 'a', phones: ['2025550101'] }, { key: 'b', phones: ['2025550102'] }] },
      { threadUiId: 'web-3', idKind: 'local', kind: 'direct', participants: [{ key: 'a', phones: ['2025550103'] }] }
    ]
  };
  const person = (phone: string | null, id: string | null = null) => ({ name: null as string | null, id, phone });
  const record = (reportedChatId: string | null, chatType: 'direct' | 'group', participants: ReturnType<typeof person>[]) =>
    ({ chatType, reportedChatId, participants, reportedLatestSentAt: null as string | null, nativeEvidenceVerified: false as const });
  const graphMuse: LoadedContactImport['graphMuse'] = [
    { source: 'text-messages', retrievedAt: '2026-01-20T08:00:00Z', selfIds: ['me'], gaps: [], records: [
      record('41', 'direct', [person('+12025550100'), person('+12025550199', 'me')]),
      record('42', 'group', [person('2025550102'), person('2025550101')]),
      record('43', 'direct', [person('2025550104')])
    ] },
    { source: 'text-messages', retrievedAt: '2026-01-19T08:00:00Z', gaps: [], records: [record('43', 'direct', [person('2025550104')])] },
    { source: 'instagram', retrievedAt: '2026-01-20T08:00:00Z', gaps: [], records: [record('ig-1', 'direct', [person(null)]),
      record(null, 'direct', [person(null)])] },
    { source: 'instagram', retrievedAt: '2026-01-02T08:00:00Z', gaps: [], records: [record('ig-1', 'direct', [person(null)])] }
  ];
  const sources: LoadedContactImport['sources'] = [
    ...dashboardSources({ snapshot, observations, muse: [], photoRounds: [] }),
    { source: 'muse-text-messages', family: 'text-messages', label: 'Google Messages via Muse', viaMuse: true,
      retrievedAt: '2026-01-20T08:00:00Z', asOf: null, coverage: partial },
    { source: 'muse-instagram', family: 'instagram', label: 'Instagram via Muse', viaMuse: true,
      retrievedAt: '2026-01-20T08:00:00Z', asOf: null, coverage: partial },
    { source: 'native-meta-instagram', family: 'instagram', label: 'Instagram export', retrievedAt: '2026-01-02T08:00:00Z',
      asOf: null, coverage: partial },
    { source: 'native-meta-messenger', family: 'messenger', label: 'Messenger export', retrievedAt: '2026-01-02T08:00:00Z',
      asOf: null, coverage: partial },
    { source: 'muse-messenger', family: 'messenger', label: 'Messenger via Muse', viaMuse: true,
      retrievedAt: '2026-01-25T08:00:00Z', asOf: null, coverage: partial }
  ];
  const graph = connectionModel({ contacts: snapshot.contacts, observations: null, timeZone: 'UTC' });
  const ledger = buildCoverageLedger({ snapshot, observations, sources, gmail: null, graphMuse, selfLinks: null }, graph, builtAt);
  const row = (source: string) => {
    const found = ledger.sources.find(entry => entry.source === source)!;
    return [found.asOf, found.route, found.daysStale, found.captured, found.nextAction];
  };
  assert.deepEqual(row('messages'), ['2026-01-20', 'via Muse on your phone', 1, 4, null],
    'the Muse export outranks the older browser batch; chats 41 and 42 match browser threads by phones');
  assert.deepEqual(row('instagram'), ['2026-01-20', 'via Muse on your phone', 1, 2, null]);
  assert.deepEqual(row('messenger'), ['2026-01-02', 'from your Messenger export', 19, 0, 'Download the standard Facebook messages export.'],
    'only the old route dates a platform when the newer save is after the build');
  assert.match(coverageLedgerSection(ledger), /As of Jan 20, 2026 via Muse on your phone \(1 day old\)/);
});

test('native member dates reach the chart even without a roster link; a room date does not replace a member date', () => {
  const snapshot = projectGoogleCSV(Buffer.from(csv), 'synthetic', asOf);
  const model = connectionModel({ contacts: snapshot.contacts, observations: null, buildAt: builtAt, timeZone: 'UTC' });
  const node = { ...person, chats: ['legacy'] };
  const native: GraphChat = { id: 'native', label: 'Native group', platform: 'gmail', kind: 'shared-email',
    members: [], latest: '2026-01-20', asOf: '2026-01-20' };
  const legacy: GraphChat = { ...native, id: 'legacy', label: 'Legacy group', platform: 'messenger', kind: 'group',
    members: [node.id], groupActivity: { size: 1, snapshot: null, members: [[node.id, '2026-01-01']] } };
  const key = snapshot.contacts[0].sourceKey;
  const input: Parameters<typeof buildCoverageLedger>[0] = {
    snapshot, observations: null, sources: [], gmail: null, graphMuse: [], selfLinks: null
  };
  const graph: Parameters<typeof buildCoverageLedger>[1] = {
    ...model, nodes: [node], chats: [native, legacy], groupContactKeys: new Map([[node.id, key]]),
    exactGroupActivityByChat: new Map([[native.id, { size: 1, snapshot: null, members: [[key, '2026-01-01']] }]])
  };
  const ledger = buildCoverageLedger(input, graph, builtAt, [
      { source: 'gmail', person: node.label, chat: native.label, date: '2026-01-01' },
      { source: 'messenger', person: node.label, chat: legacy.label, date: '2026-01-01' }
    ]);
  assert.equal(ledger.unusedEvidence.emailMemberDate, 0);
  assert.equal(ledger.unusedEvidence.groupMemberDate, 1);
  assert.equal(ledger.sources.find(row => row.source === 'gmail')?.ownerMisses.resolved, 1);
  assert.equal(ledger.sources.find(row => row.source === 'messenger')?.ownerMisses.unresolved, 1);
  const missing = buildCoverageLedger(input, { ...graph, nodes: [] }, builtAt);
  assert.throws(() => requireUnusedEvidence(missing.unusedEvidence, [ledger.unusedEvidence]), /emailMemberDate: 0 -> 1/);
});

test('an exact Sheet phone in a captured group counts until that contact reaches the chart', () => {
  const headers = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows',
    'Household (review)'];
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture',
    retrievedAt: asOf, asOf, tabs: [{ title: 'Fixture', values: [headers,
      ['fixture', 'Fictional Person', [], [], [{ label: 'Home', value: '+12025550100' }], [], [], '']] }]
  })), 'synthetic', builtAt);
  const observations: LoadedContactImport['observations'] = {
    inputDigest: 'a'.repeat(64), batches: [],
    period: { preset: 'custom', timeZone: 'UTC', start: asOf, end: asOf, asOf, bounds: '[start,end)', currentDayPartial: false },
    messages: [], gaps: [], threads: [{ threadUiId: 'fixture', idKind: 'local', kind: 'group',
      participants: [{ key: 'one', phones: ['2025550100', '2025550102'], isSelf: null },
        { key: 'two', phones: ['2025550101'], isSelf: null }] }]
  };
  const model = connectionModel({ contacts: snapshot.contacts, observations: null, timeZone: 'UTC' });
  const [contact] = snapshot.contacts;
  assert.ok(snapshot.sheet);
  snapshot.sheet.aliases = [{ id: 'merged', sourceKey: 'merged', personId: 'merged', targetId: contact.id,
    displayName: 'Fictional Alias', addresses: [{ type: 'phone', value: '+12025550101' }] }];
  const node = { ...person, sheetContactKey: contact.sourceKey };
  const group: GraphChat = { id: 'chat', label: 'Fictional Group', platform: 'messages', kind: 'group',
    members: [], latest: null, asOf: null };
  const input: Parameters<typeof buildCoverageLedger>[0] = {
    snapshot, observations, sources: [], gmail: null, graphMuse: [], selfLinks: null
  };
  const run = (members: string[]) => buildCoverageLedger(input,
    { ...model, nodes: [node], chats: [{ ...group, members }], textThreadChats: new Map([['fixture', group.id]]) },
    builtAt).unusedEvidence.exactParticipantPhone;
  assert.equal(run([]), 2);
  assert.equal(run([node.id]), 0);
});

test('a saved unapplied choice refuses publication but leaves counts in the failed build', t => {
  const folder = tempFolder(t, 'contact-coverage-');
  const input = path.join(folder, 'fixture.csv');
  fs.writeFileSync(input, csv);
  const before = path.join(folder, 'before'), after = path.join(folder, 'after');
  fs.mkdirSync(before);
  fs.mkdirSync(after);
  const ownerMissesFile = path.join(folder, 'owner-misses.json');
  fs.writeFileSync(ownerMissesFile, JSON.stringify({ schemaVersion: 1, misses: [
    { source: 'whatsapp', person: 'Fictional Person', chat: 'Fictional Chat', date: '2000-01-01' }
  ] }));
  importContactCSV({ input, output: before, ownerMissesFile });
  const reviewEditsFile = path.join(folder, 'fixture.jsonl');
  const key = `heartbeat.linkPeople.v1:${'a'.repeat(64)}`;
  const journal = JSON.stringify({ rev: 1, key, value:
    JSON.stringify([{ kind: 'confirmed', person: 'fixture-review', contact: 'fixture-contact' }]) }) + '\n\n';
  fs.writeFileSync(reviewEditsFile, journal);
  const written: string[] = [], write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(String(chunk)); return true; }) as typeof write;
  try {
    assert.throws(() => importContactCSV({ input, output: after, reviewEditsFile,
      previousCoverageFiles: [path.join(before, 'preview', COVERAGE_LEDGER)] }), /unappliedReviewDecision: 0 -> 1/);
  } finally { process.stderr.write = write; }
  assert.match(written.join(''), /0 applied, 0 already in effect, 0 kept by the saved people links, 1 stale \(missing-person 1\)/);
  assert.doesNotMatch(written.join(''), /fixture-review|fixture-contact/);
  assert.deepEqual(fs.readdirSync(after), [COVERAGE_LEDGER]);
  assert.equal(fs.readFileSync(reviewEditsFile, 'utf8'), journal);
  assert.doesNotMatch(fs.readFileSync(path.join(after, COVERAGE_LEDGER), 'utf8'), /fixture-review|fixture-contact/);
  const published = fs.readFileSync(path.join(before, 'preview', COVERAGE_LEDGER), 'utf8');
  assert.match(published, /"source": "whatsapp",[^]*?"unresolved": 1/);
  assert.doesNotMatch(published, /Fictional Person|Fictional Chat|2000-01-01/);
  assert.match(fs.readFileSync(path.join(before, 'preview', 'sources.html'), 'utf8'), /Source coverage[\s\S]*WhatsApp/);
});
