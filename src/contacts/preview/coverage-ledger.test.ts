import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempFolder } from '../dev/fixtures.ts';
import { connectionModel } from '../model/connection-graph.ts';
import type { GraphChat } from '../model/connection-types.ts';
import { projectGoogleCSV } from '../model/contact-data.ts';
import type { LoadedContactImport } from '../model/contact-import.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { dashboardSources } from '../model/source-coverage.ts';
import { importContactCSV } from './contact-csv.ts';
import { buildCoverageLedger, COVERAGE_LEDGER, requireUnusedEvidence } from './coverage-ledger.ts';

const asOf = '2026-01-01T12:00:00Z', builtAt = '2026-01-21T12:00:00Z';
const csv = 'Name,Phone 1 - Value\nFictional Person,+12025550100\n';

test('coverage distinguishes saved chats, unknown totals, and missing sources; asserts a date for the right medium', () => {
  const snapshot = projectGoogleCSV(Buffer.from(csv), 'synthetic', builtAt);
  const observations: LoadedContactImport['observations'] = {
    inputDigest: 'a'.repeat(64), batches: [],
    period: { preset: 'custom', timeZone: 'UTC', start: asOf, end: asOf, asOf, bounds: '[start,end)', currentDayPartial: false },
    retrievedAt: asOf, coverage: { start: null, end: null, completeness: 'partial', basis: 'Synthetic' },
    messages: [], gaps: [], threads: [{ threadUiId: 'fixture', idKind: 'local', kind: 'group', participants: null }]
  };
  const sources = dashboardSources({ snapshot, observations, muse: [], photoRounds: [] });
  const model = connectionModel({ contacts: snapshot.contacts, observations: null, buildAt: builtAt, timeZone: 'UTC' });
  const node = { ...model.nodes[0], id: 'synthetic', label: 'Fictional Person', lastActivity: '2026-01-01' };
  const group: GraphChat = { id: 'fixture', label: 'Fictional Chat', platform: 'messages', kind: 'group',
    members: [node.id], latest: '2026-01-01', asOf: '2026-01-01', memberDatesUnknown: true };
  const ledger = buildCoverageLedger({ snapshot, observations, sources, gmail: null, graphMuse: [], selfLinks: null },
    { ...model, nodes: [node], chats: [group] }, null, builtAt, [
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
  const stale = { ...model.nodes[0], id: 'synthetic', lastActivity: '2025-12-01' };
  const group: GraphChat = { id: 'group', label: 'Group', platform: 'messages', kind: 'group',
    members: [stale.id], latest: '2026-01-01', asOf: '2026-01-01', memberDatesUnknown: true };
  const email: GraphChat = { ...group, id: 'email', platform: 'gmail', kind: 'shared-email' };
  const ledger = buildCoverageLedger({ snapshot, observations: null, sources: [], gmail: null, graphMuse: [], selfLinks: null },
    { ...model, nodes: [stale], chats: [group, email] }, null, builtAt);
  assert.equal(ledger.unusedEvidence.groupMemberDate, 1);
  assert.equal(ledger.unusedEvidence.emailMemberDate, 1);
  assert.throws(() => requireUnusedEvidence(ledger.unusedEvidence,
    [{ ...ledger.unusedEvidence, emailMemberDate: 0, unappliedReviewDecision: 9 }]), /emailMemberDate: 0 -> 1/);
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
      participants: [{ key: 'one', phones: ['2025550100', '2025550101'], isSelf: null }] }]
  };
  const model = connectionModel({ contacts: snapshot.contacts, observations: null, timeZone: 'UTC' });
  const [contact] = snapshot.contacts;
  const node = { ...model.nodes[0], id: 'synthetic', sheetContactKey: contact.sourceKey };
  const group: GraphChat = { id: 'chat', label: 'Fictional Group', platform: 'messages', kind: 'group',
    members: [], latest: null, asOf: null };
  const input: Parameters<typeof buildCoverageLedger>[0] = {
    snapshot, observations, sources: [], gmail: null, graphMuse: [], selfLinks: null
  };
  const run = (members: string[]) => buildCoverageLedger(input,
    { ...model, nodes: [node], chats: [{ ...group, members }], textThreadChats: new Map([['fixture', group.id]]) },
    null, builtAt).unusedEvidence.exactParticipantPhone;
  assert.equal(run([]), 1);
  assert.equal(run([node.id]), 0);
});

test('a saved unapplied choice refuses publication but leaves counts in the failed build', t => {
  const folder = tempFolder(t, 'contact-coverage-');
  const input = path.join(folder, 'fixture.csv');
  fs.writeFileSync(input, csv);
  const before = path.join(folder, 'before'), after = path.join(folder, 'after');
  fs.mkdirSync(before);
  fs.mkdirSync(after);
  importContactCSV({ input, output: before });
  const reviewEditsFile = path.join(folder, 'fixture.jsonl');
  const key = `heartbeat.linkPeople.v1:${'a'.repeat(64)}`;
  const journal = JSON.stringify({ rev: 1, key, value:
    JSON.stringify([{ kind: 'confirmed', person: 'fixture-review', contact: 'fixture-contact' }]) }) + '\n\n';
  fs.writeFileSync(reviewEditsFile, journal);
  assert.throws(() => importContactCSV({ input, output: after, reviewEditsFile,
    previousCoverageFiles: [path.join(before, 'preview', COVERAGE_LEDGER)] }), /unappliedReviewDecision: 0 -> 1/);
  assert.deepEqual(fs.readdirSync(after), [COVERAGE_LEDGER]);
  assert.equal(fs.readFileSync(reviewEditsFile, 'utf8'), journal);
  assert.doesNotMatch(fs.readFileSync(path.join(after, COVERAGE_LEDGER), 'utf8'), /fixture-review|fixture-contact/);
  assert.match(fs.readFileSync(path.join(before, 'preview', 'sources.html'), 'utf8'), /Source coverage[\s\S]*WhatsApp/);
});
