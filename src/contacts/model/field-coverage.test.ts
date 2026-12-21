import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionModel } from './connection-graph.ts';
import { messagesRosterKey } from './connection-identity.ts';
import { fieldCoverage, parseCriticalFieldExclusion, requireFieldCoverage } from './field-coverage.ts';
import type { CoverageField, CoverageSource, FieldCoverageInput, FieldCoverageReport } from './field-coverage.ts';
import type { ConnectionOptions, GraphChat, MuseSource } from './connection-types.ts';
import { projectPreviewSheet } from './preview-sheet.ts';
import { HOUSEHOLDS_TAB } from './sheet-tables.ts';
import { mergeObservationBatches, validateIncrementalBatch } from '../links/messages-observations.ts';
import { memberEvidenceDigest, validateMessagesMemberLinks } from '../links/messages-member-links.ts';
import type { GmailNames, GmailSource } from '../sources/gmail-metadata.ts';
import type { GraphRecency } from '../links/native-meta-inputs.ts';
import { workspaceActivity } from '../preview/contact-dashboard.ts';
import { reachOutActivity } from '../preview/reach-out.ts';

const now = '2026-12-02T18:00:00.000Z';
const png = Buffer.from('89504e470d0a1a0a', 'hex');
const input = (overrides: Partial<FieldCoverageInput>): FieldCoverageInput => ({ snapshot: { source: 'google-contacts', contacts: [] },
  observations: null, graphMuse: [], museCount: 0, gmail: null, gmailNames: null, selfLinks: null, ...overrides });
const field = (report: FieldCoverageReport, source: CoverageSource, name: CoverageField) =>
  report.sources.find(row => row.source === source).fields[name];
const dropped = (report: FieldCoverageReport) => report.sources.flatMap(row =>
  Object.entries(row.fields).filter(([, count]) => count.status === 'failed').map(([name]) => `${row.source}:${name}`));
const refuses = (report: FieldCoverageReport, message: RegExp) => assert.throws(() => requireFieldCoverage(report),
  (error: Error & { code?: string }) => error.code === 'critical_field_dropped' && message.test(error.message));

// Mirrors a GroupMe export after slimming: a named group, member names or nicknames, an owner entry and an http avatar
// that the native run downloaded into a local photo.
const groupme: GraphRecency = { source: 'groupme', selfIds: ['11'], retrievedAt: now, gaps: [],
  avatarPhotos: new Map([['12', { key: '12', file: 'native-photo-fixture.png', bytes: png, digest: 'fixture' }]]),
  records: [
    { chatType: 'group', reportedChatId: 'circle', groupName: 'Fixture Circle', reportedLatestSentAt: now, nativeEvidenceVerified: false,
      participants: [{ id: '11', name: 'Owner Fixture' }, { id: '12', name: 'Ada Fixture' }, { id: '13', name: 'Bo Nickname' }] },
    { chatType: 'one_to_one', reportedChatId: '11+12', reportedLatestSentAt: now, nativeEvidenceVerified: false,
      participants: [{ id: '11', name: 'Owner Fixture' }, { id: '12', name: 'Ada Fixture' }] }
  ] };

test('remaining Meta name mojibake fails coverage even when no fields were dropped', () => {
  const graphMuse: GraphRecency[] = [{ ...groupme, source: 'messenger', avatarPhotos: undefined,
    records: [{ ...groupme.records[0], groupName: 'Mixed \u6d4b\u8bd5 \u00e2\u009d\u00a4',
      participants: [{ id: '12', name: 'Fixture Caf\u00c3\u00a9' }, { id: '13', name: 'Fixture \u00e2\u0080' },
        { id: '14', name: 'CAF\u00c9\u00a0CLUB' }] }] }];
  const model = connectionModel({ observations: null, contacts: [], muse: graphMuse, timeZone: 'UTC' });
  const report = fieldCoverage(input({ graphMuse, museCount: 1 }), model);
  assert.deepEqual(dropped(report), []);
  assert.equal(report.status, 'failed');
  assert.deepEqual(report.nameMojibake[0], { source: 'Messenger via Muse', participantNames: 2, groupNames: 1 });
  assert.throws(() => requireFieldCoverage(report), (error: Error & { code?: string }) =>
    error.code === 'critical_name_mojibake' && error.message.includes('Messenger via Muse: 2 person/participant name(s), 1 group name(s)') &&
    !error.message.includes('Fixture'));
});

test('GroupMe names, group names, dates and participants reach the chart; a lossy projection is refused by source and field', () => {
  const model = connectionModel({ observations: null, timeZone: 'UTC', contacts: [], muse: [groupme] });
  const source = input({ graphMuse: [groupme] });
  const report = fieldCoverage(source, model);
  assert.equal(report.status, 'passed');
  assert.deepEqual(report.criticalFields, ['personName', 'groupName', 'chatDate', 'chatParticipants']);
  assert.deepEqual(report.sources.map(row => [row.source, row.card]), [['groupme', 'native-meta-groupme']]);
  assert.deepEqual(Object.fromEntries(Object.entries(report.sources[0].fields).map(([name, count]) =>
    [name, [count.raw.present, count.raw.total, count.lost, count.status]])), {
    personName: [2, 2, 0, 'passed'], groupName: [1, 1, 0, 'passed'], chatDate: [2, 2, 0, 'passed'],
    chatParticipants: [2, 2, 0, 'passed'], personPhoto: [1, 2, field(report, 'groupme', 'personPhoto').lost, 'reported']
  }, 'the owner is never counted as a person and both chats count');
  assert.doesNotThrow(() => requireFieldCoverage(report));

  const ids = { ...model, nodes: model.nodes.map(node => ({ ...node, label: 'Participant (ID only)', naming: 'unknown' as const })) };
  const unnamed = fieldCoverage(source, ids);
  assert.deepEqual(dropped(unnamed), ['groupme:personName']);
  refuses(unnamed, /GroupMe person name: 2 in source, 2 dropped before the chart/);
  const unlabelled = fieldCoverage(source, { ...model,
    chats: model.chats.map(chat => chat.kind === 'group' ? { ...chat, label: 'Unresolved group conversation' } : chat) });
  assert.deepEqual(dropped(unlabelled), ['groupme:groupName']);
  refuses(unlabelled, /GroupMe group chat name: 1 in source, 1 dropped/);
  const missing = fieldCoverage(source, { ...model, chats: [] });
  assert.deepEqual(dropped(missing), ['groupme:groupName', 'groupme:chatDate', 'groupme:chatParticipants'],
    'a chat missing from the chart loses every field it carried');

  const excluded = fieldCoverage(source, ids, [parseCriticalFieldExclusion('groupme:personName')]);
  assert.equal(excluded.status, 'passed');
  assert.equal(field(excluded, 'groupme', 'personName').status, 'excluded');
  assert.deepEqual(excluded.exclusions, [{ source: 'groupme', field: 'personName' }]);
  const photoless = fieldCoverage(source, { ...model, nodes: model.nodes.map(node => ({ ...node, photo: null as string | null })) });
  assert.equal(photoless.status, 'passed', 'photos are reported, never blocking');
  assert.equal(field(photoless, 'groupme', 'personPhoto').chart.present, 0);
});

// Mirrors a saved Google Messages incremental capture: date labels with a "·" clock suffix, with or without a year,
// formatted phones, an outgoing attribute on every observation, and a named group with member names.
function messagesCapture(unsaved = false, refused = false, conflicted = false,
  { dateLabel, listLabel, namesake, edgeCases, retry, boundAliases, ownerNamesake }: {
    dateLabel?: string; listLabel?: string; namesake?: boolean; edgeCases?: boolean; retry?: boolean; boundAliases?: boolean; ownerNamesake?: boolean
  } = {}) {
  const conversation = (threadUiId: string, kind: string, phones: string[], extra: Record<string, unknown> = {},
    dateLabel = 'Wednesday, Dec 2, 2026 \u00b7 9:41 AM') => ({
    threadUiId, idKind: 'snapshot-local', sourcePath: `/web/u/0/conversations/${threadUiId}`, kind, groupName: null as string | null,
    displayedActivityLabel: 'Fixture label', normalInboxObserved: true, spamStatus: 'no-explicit-flag-observed-otherwise-unknown',
    observedAt: now, historyCoverage: 'currently-rendered-only',
    participantMetadata: phones.map((phone, participantIndex) => ({ participantIndex, phone, evidence: 'Fixture details row',
      isSelf: false, selfRoleEvidence: 'Fixture explicitly labels this participant as non-owner' })),
    observations: [{ messageUiId: `${threadUiId}-m1`, idKind: 'snapshot-local', dateLabel,
      clockLabel: '9:41 AM', outgoingAttribute: 'fixture-outgoing', observedAt: now, timestampEvidence: 'Fixture label only',
      transport: null as string | null, bodyExtracted: false, unreadAttribute: 'fixture-unread' }],
    ...extra });
  const named = (threadUiId: string, kind: string, people: string[][], extra: Record<string, unknown>, dateLabel?: string) => {
    const row = conversation(threadUiId, kind, people.map(([phone]) => phone), extra, dateLabel);
    row.participantMetadata.forEach((participant, index) => Object.assign(participant, { displayName: people[index][1] }));
    return row;
  };
  const raw = { schemaVersion: 1, dataClass: 'private', kind: 'google-messages-incremental-ui-metadata-batch', runId: 'run-a',
    asOf: now, timeZone: 'UTC', batchIndex: 1, retrievedAt: now, sourceRoute: '/web/u/0/conversations',
    selectedScope: 'normal-inbox-only', sourceActionsUsed: 4, stop: null as string | null, bodyExtraction: false,
    spamExclusion: { scope: 'normal-inbox-only', knownSpamExcluded: true, unknownSpamStatusNotInferred: true },
    coverage: { completeness: 'partial', exactNativeTimestamps: false, historicalMembershipVerified: false,
      sourceEndVerified: false, snapshotLocalIdsOnly: true },
    conversations: [
      conversation('direct-1', 'direct', ['(202) 555-0100'],
        listLabel ? { displayedActivityLabel: listLabel } : {}, dateLabel ?? 'Wednesday, Dec 2 \u00b7 9:41 AM'),
      conversation('group-1', 'group', ['(202) 555-0101', '+1 202-555-0102'],
        { groupName: 'Fixture Circle', memberNames: ['Ada Fixture', 'Bo Fixture'] }, 'Tuesday \u00b7 9:41 AM'),
      // Groups of unsaved numbers, whose member names may be the numbers themselves, and a named unlinked member.
      ...unsaved ? [conversation('group-2', 'group', ['(202) 555-0103', '(202) 555-0104'],
        { memberNames: ['(202) 555-0103', '(202) 555-0104'] }), conversation('group-3', 'group', ['(202) 555-0103']),
      conversation('group-4', 'group', [], { groupName: 'Second Circle',
        memberNames: namesake ? ['Cy Fixture', 'Cy Fixture'] : ['Cy Fixture', 'Owner Fixture'],
        participantMetadata: [{ participantIndex: 0, displayName: 'Owner Fixture', isSelf: true,
          selfRoleEvidence: 'Fixture explicitly labels the owner', evidence: 'Fixture details row' }] })] : [],
      // Preserve group Details names, but not a direct participant name that disagrees with its conversation name.
      ...refused ? [named('group-5', 'group', [['(202) 555-0106', 'Ed Details'], ['(202) 555-0107', 'Flo Details']], { memberNames: ['Ed Details'] }),
        named('direct-2', 'direct', [['(202) 555-0108', 'Gus Fixture']], { conversationName: 'Hal Fixture' }),
        named('direct-3', 'direct', [['(202) 555-0109', 'Ivy Fixture']], { conversationName: 'Ivy Fixture' }, '9:41 AM')] : [],
      ...edgeCases ? [
        conversation('group-6', 'group', [], { groupName: 'Owner reference', participantMetadata: [
          { participantIndex: 0, phone: '+12025550119', isSelf: true, selfRoleEvidence: 'Fixture owner role', evidence: 'Fixture details row' }
        ] }),
        conversation('group-7', 'group', [], { groupName: 'Phone roster', memberNames: ['Owner Fixture', 'Iris Fixture'],
          participantMetadata: [
            { participantIndex: 0, phone: '(202) 555-0119', displayName: 'Owner Fixture', evidence: 'Fixture details row' },
            { participantIndex: 1, phone: '(202) 555-0120', displayName: '+12025550120', evidence: 'Fixture details row' }
          ] }),
        conversation('group-8', 'group', [], { groupName: 'Retried roster', participantMetadata: [
          { participantIndex: 0, displayName: 'Eve Fixture', isSelf: false,
            selfRoleEvidence: 'Fixture non-owner role', evidence: 'Fixture details row' },
          { participantIndex: 1, displayName: 'Eli Fixture', isSelf: false,
            selfRoleEvidence: 'Fixture non-owner role', evidence: 'Fixture details row' }
        ] })
      ] : [],
      ...boundAliases ? [
        named('group-9', 'group', [['(202) 555-0121', 'Owner Alias'], ['(202) 555-0122', 'Mia Fixture']],
          { groupName: 'Owner alias roster', memberNames: ['Owner Alias', '(202) 555-0121', 'Mia Fixture'] }),
        ...[['Nora Saved', 'Nora Displayed'], ['Nora Displayed', 'Nora Saved'], ['Nora Saved'], ['Nora Saved', 'Nora Saved']]
          .map((memberNames, index) =>
            named(`alias-${index}`, 'group', [['(202) 555-0123', 'Nora Displayed']], { groupName: `Alias roster ${index}`, memberNames }))
      ] : [],
      ...ownerNamesake ? [
        conversation('group-10', 'group', [], { groupName: 'Owner namesake roster', memberNames: ['Alex Fixture', 'Alex Fixture'],
          participantMetadata: [
            { participantIndex: 0, phone: '(202) 555-0124', displayName: 'Alex Fixture', isSelf: true,
              evidence: 'Fixture details row', selfRoleEvidence: 'Fixture owner role' },
            { participantIndex: 1, phone: '(202) 555-0125', displayName: 'Alex Fixture', isSelf: false,
              evidence: 'Fixture details row', selfRoleEvidence: 'Fixture non-owner role' }
          ] })
      ] : []
    ] };
  // A later batch of the same run whose participant role evidence differs, which the merge treats as conflicting participants.
  const later = { ...raw, batchIndex: 2, conversations: [named('direct-3', 'direct', [['(202) 555-0109', 'Ivy Fixture']],
    { conversationName: 'Ivy Fixture' }, '9:41 AM')] };
  later.conversations[0].participantMetadata[0].selfRoleEvidence = 'Fixture role evidence worded differently';
  later.conversations[0].observations[0].messageUiId = 'direct-3-m2';
  return mergeObservationBatches([raw, ...conflicted ? [later] : [], ...retry ? [raw] : []].map(batch => ({ ...validateIncrementalBatch(batch, 'private'),
    inputDigest: `fixture-${batch.batchIndex}`, originalBytes: Buffer.from(JSON.stringify(batch)) })));
}

test('Google Messages date labels, phones and group names are counted from the original capture bytes', () => {
  const observations = messagesCapture();
  const model = connectionModel({ observations, contacts: [], timeZone: 'UTC' });
  const source = input({ observations });
  const report = fieldCoverage(source, model);
  assert.equal(report.status, 'passed');
  const row = report.sources.find(entry => entry.source === 'google-messages');
  assert.equal(row.card, 'text-messages');
  assert.deepEqual(Object.fromEntries(Object.entries(row.fields).map(([name, count]) => [name, [count.raw.present, count.lost]])),
    { personName: [2, 0], groupName: [1, 0], chatDate: [2, 0], chatParticipants: [2, 0], personPhoto: [0, 0] });

  const undated = fieldCoverage(source, { ...model, chats: model.chats.map(entry => ({ ...entry, latest: null as string | null })) });
  assert.deepEqual(dropped(undated), ['google-messages:chatDate']);
  refuses(undated, /Google Messages chat date: 2 in source, 2 dropped before the chart/);
  const empty = fieldCoverage(source, { ...model, chats: model.chats.map(entry => ({ ...entry, members: [] as string[], unlinkedMembers: 0 })) });
  assert.deepEqual(dropped(empty), ['google-messages:personName', 'google-messages:chatParticipants']);
  const unresolved = fieldCoverage(source, { ...model,
    chats: model.chats.map(entry => entry.kind === 'group' ? { ...entry, label: 'Unresolved group conversation' } : entry) });
  assert.deepEqual(dropped(unresolved), ['google-messages:groupName']);
  const nameless = fieldCoverage(source, { ...model, nodes: model.nodes.map(entry => ({ ...entry, naming: 'raw-address' as const })) });
  assert.deepEqual(dropped(nameless), ['google-messages:personName']);
  assert.equal(fieldCoverage(source, { ...model, chats: model.chats.map(entry => ({ ...entry, latest: null as string | null })) },
    [{ source: 'google-messages', field: 'chatDate' }]).status, 'passed', 'only the owner exclusion waives a dropped field');
});

test('the real Messages projection passes unsaved-number groups and unlinked names, and fails when it hides them', () => {
  const observations = messagesCapture(true), source = input({ observations });
  const model = connectionModel({ observations, contacts: [], timeZone: 'UTC' });
  const report = fieldCoverage(source, model);
  assert.equal(report.status, 'passed', 'participants shown only as a count or as roster nodes still reach the chart');
  assert.deepEqual([field(report, 'google-messages', 'personName').raw.present, field(report, 'google-messages', 'chatParticipants').raw.present],
    [3, 5], 'phone numbers shown as member names are never counted as names');
  const hidden = fieldCoverage(source, { ...model, chats: model.chats.map((chat): GraphChat => ({ ...chat,
    members: [], unlinkedMembers: 0 })) });
  assert.deepEqual(dropped(hidden), ['google-messages:personName', 'google-messages:chatParticipants']);
  refuses(hidden, /Google Messages person name: 3 in source, 3 dropped/);
});

test('a newer conversation-list date dates the chat and person; an older shown latest activity fails the build', () => {
  // Observations reach only an older year; the list label shows a newer weekday.
  const observations = messagesCapture(false, false, false,
    { dateLabel: 'Saturday, Dec 20, 2025 \u00b7 9:41 AM', listLabel: 'Sun' }), source = input({ observations });
  const contacts = [{ displayName: 'Ada Fixture', addresses: [{ type: 'phone', value: '+12025550100' }], sourceKey: 'ada',
    sheet: { householdId: null } }] as Parameters<typeof connectionModel>[0]['contacts'];
  const model = connectionModel({ observations, contacts, timeZone: 'UTC' });
  const report = fieldCoverage(source, model);
  assert.deepEqual([report.status, report.latestActivity.status, report.latestActivity.datedByListLabel,
    report.latestActivity.staleChats, report.latestActivity.stalePeople], ['passed', 'passed', 1, [], 0]);
  const stale = (refused: FieldCoverageReport, message: RegExp) => assert.throws(() => requireFieldCoverage(refused),
    (error: Error & { code?: string }) => error.code === 'latest_activity_stale' && message.test(error.message));
  stale(fieldCoverage(source, { ...model, chats: model.chats.map(chat => chat.latest === '2026-11-29' ?
    { ...chat, latest: '2025-12-20' } : chat) }), /Google Messages: 1 chats/);
  stale(fieldCoverage(source, { ...model, nodes: model.nodes.map(node => ({ ...node, lastActivity: '2025-12-20' })) }), /1 people/);
});

test('Messages keeps group Details names but withholds conflicting direct names; year-less dates count', () => {
  const observations = messagesCapture(false, true), source = input({ observations });
  const model = connectionModel({ observations, contacts: [], timeZone: 'UTC' });
  const report = fieldCoverage(source, model);
  assert.deepEqual(dropped(report), []);
  assert.deepEqual([field(report, 'google-messages', 'personName').raw.present, field(report, 'google-messages', 'chatDate').raw.present],
    [6, 5], 'roster and Details slots are checked independently; the conflicting direct name does not count');
  const untitled = fieldCoverage(source, { ...model, chats: model.chats.map(chat => chat.kind === 'group' ? chat :
    { ...chat, label: 'Text conversation 9' }), nodes: model.nodes.map(node => node.label === 'Ivy Fixture' ?
    { ...node, label: 'Text conversation 9', naming: 'unknown' } : node) });
  refuses(untitled, /Google Messages person name: 6 in source, 1 dropped/);

  const conflicting = messagesCapture(false, true, true);
  const merged = fieldCoverage(input({ observations: conflicting }), connectionModel({ observations: conflicting, contacts: [], timeZone: 'UTC' }));
  assert.deepEqual(dropped(merged), [], 'batches that disagree on participants leave the conversation without them, as the merge does');
  assert.deepEqual([field(merged, 'google-messages', 'personName').raw.present,
    field(merged, 'google-messages', 'chatParticipants').raw.present], [5, 4]);
});

test('Messages reconciles bound roster names, excludes a cross-chat owner phone and preserves retried Details names', () => {
  const observations = messagesCapture(false, false, false, { edgeCases: true, retry: true });
  const thread = observations.threads.find(row => row.sourceThreadUiId === 'group-7');
  for (const exact of [true, false]) {
    const { bytes, snapshot } = sameNameSheet([['iris', 'Iris Fixture', '', exact ? '+12025550120' : '']]);
    const memberLinks = exact ? undefined : validateMessagesMemberLinks({ schemaVersion: 1, dataClass: 'private',
      kind: 'owner-confirmed-messages-member-links', confirmedAt: now, sheetNamespace: snapshot.namespace,
      bindings: [{ scope: thread.scope, threadUiId: thread.sourceThreadUiId, member: 'participant:1',
        evidenceDigest: memberEvidenceDigest(['(202) 555-0120']), contactId: 'iris', contactName: 'Iris Fixture' }] }, 'private');
    const graph = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC', memberLinks });
    const chat = graph.chats.find(row => row.label === 'Phone roster');
    const [iris] = graph.nodes.filter(row => row.label === 'Iris Fixture');
    assert.deepEqual(chat.members, [iris.id]);
    assert.equal(iris.sheetContactKey, snapshot.contacts[0].sourceKey);
    assert.equal([...graph.messagesRoster.values()].filter(row => row.chatId === chat.id && row.nodeId === iris.id).length, 2);
    assert.ok(!graph.nodes.some(row => row.label === 'Owner Fixture'));
    const retried = graph.chats.find(row => row.label === 'Retried roster');
    assert.deepEqual(graph.nodes.filter(row => retried.members.includes(row.id)).map(row => row.label).sort(), ['Eli Fixture', 'Eve Fixture']);
    const source = input({ observations, bytes, snapshot });
    requireFieldCoverage(fieldCoverage(source, graph));
    const roster = new Map(graph.messagesRoster);
    const retriedThread = observations.threads.find(row => row.sourceThreadUiId === 'group-8');
    roster.delete(messagesRosterKey(retriedThread.scope, retriedThread.sourceThreadUiId, 'participant:1'));
    assert.equal(field(fieldCoverage(source, { ...graph, messagesRoster: roster }), 'google-messages', 'personName').lost, 1);
  }
});

test('Messages omits a saved owner alias and reconciles Details before using unique saved names', () => {
  const observations = messagesCapture(false, false, false, { boundAliases: true });
  const { bytes, snapshot } = sameNameSheet([
    ['owner', 'Owner Fixture', 'owner@example.invalid', '+12025550121'], ['nora', 'Nora Saved', '', '+12025550123']
  ]);
  const selfLinks = Object.assign(new Map<string, string>(), { ownerAddresses: ['owner@example.invalid'] });
  const graph = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC', selfLinks });
  const ownerChat = graph.chats.find(row => row.label === 'Owner alias roster');
  assert.deepEqual(graph.nodes.filter(row => ownerChat.members.includes(row.id)).map(row => row.label), ['Mia Fixture']);
  const nora = graph.nodes.find(row => row.sheetContactKey === snapshot.contacts[1].sourceKey);
  const lookup = (index: number, slot: number) => {
    const thread = observations.threads.find(row => row.threadUiId === `alias-${index}`);
    return graph.messagesRoster.get(messagesRosterKey(thread.scope, thread.sourceThreadUiId, `member-name:${slot}`)).nodeId;
  };
  for (const index of [0, 1]) {
    assert.equal(lookup(index, 1 - index), nora.id, 'the observed name receives the binding in either roster order');
    assert.notEqual(lookup(index, index), nora.id, 'the competing saved-name label stays apart');
  }
  assert.equal(lookup(2, 0), nora.id, 'a unique saved-name fallback still binds without a matching observed name');
  assert.equal(new Set([nora.id, lookup(3, 0), lookup(3, 1)]).size, 3, 'a saved name never chooses between roster namesakes');
  requireFieldCoverage(fieldCoverage(input({ observations, bytes, snapshot, selfLinks }), graph));
  const legacy: typeof observations = { ...observations, batches: [],
    threads: observations.threads.map((row): typeof row => row.threadUiId === 'group-9' ? { ...row, incremental: undefined } : row),
    groupThreads: observations.groupThreads.map(row => row.threadUiId === 'group-9' ? { ...row, groupName: null } : row) };
  const legacyGraph = connectionModel({ observations: legacy, contacts: snapshot.contacts, timeZone: 'UTC', selfLinks });
  const legacyChat = legacyGraph.chats.find(row => row.id === legacyGraph.textThreadChats.get('group-9'));
  assert.equal(legacyChat.label, 'Mia Fixture', 'the legacy title cannot reintroduce the owner via a raw roster phone');
  requireFieldCoverage(fieldCoverage(input({ observations: legacy, bytes, snapshot, selfLinks }), legacyGraph));
});

test('Messages keeps a non-owner Details namesake without claiming either ambiguous roster label', () => {
  const observations = messagesCapture(false, false, false, { ownerNamesake: true });
  const thread = observations.threads.find(row => row.threadUiId === 'group-10');
  const key = messagesRosterKey(thread.scope, thread.sourceThreadUiId, 'participant:1');
  for (const phone of [undefined, '+12025550125']) {
    const { bytes, snapshot } = sameNameSheet(phone ? [['alex', 'Alex Fixture', '', phone]] : []);
    const selfLinks = phone ? null : Object.assign(new Map<string, string>(), { ownerName: 'alex fixture' });
    const graph = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC', selfLinks });
    const chat = graph.chats.find(row => row.id === graph.textThreadChats.get('group-10'));
    const [member] = graph.nodes.filter(row => chat.members.includes(row.id));
    assert.equal(member.label, 'Alex Fixture');
    assert.deepEqual(chat.members, [member.id]);
    assert.equal(graph.messagesRoster.get(key).nodeId, member.id);
    for (const slot of ['participant:0', 'member-name:0', 'member-name:1'])
      assert.ok(!graph.messagesRoster.has(messagesRosterKey(thread.scope, thread.sourceThreadUiId, slot)));
    const source = input({ observations, bytes, snapshot, selfLinks });
    requireFieldCoverage(fieldCoverage(source, graph));
    const incomplete = { ...graph, messagesRoster: new Map([...graph.messagesRoster].filter(([slot]) => slot !== key)) };
    refuses(fieldCoverage(source, incomplete), /Google Messages person name/);
    if (phone) {
      const contact = snapshot.contacts[0];
      assert.equal(member.sheetContactKey, contact.sourceKey);
      const activity = workspaceActivity({ snapshot, observations, graph, timeZone: 'UTC', suggestions: [] });
      const candidate = activity.reachOut.candidates.flatMap(row => row.members).find(person => person.id === contact.sourceKey);
      assert.deepEqual(reachOutActivity(candidate, activity.reachOutDisplay, '2026-12-02', undefined, Date.parse(now)),
        { latest: undefined, shared: { day: '2026-12-02', source: 'Google Messages' }, group: { day: '2026-12-02', at: null as string | null,
          snapshot: '2026-12-02', size: 1, source: 'Google Messages', groupName: 'Owner namesake roster' } });
      assert.deepEqual(candidate.direct, []);
    }
  }
});

test('Gmail addresses saved contacts name never take a Google name, so conflicting saved names are not a drop', () => {
  const gmail = { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial',
    basis: 'Synthetic' }, observations: [{ timestamp: '2026-11-18T10:00:00Z', direction: 'sent', from: 'owner@example.invalid',
    to: ['family@example.invalid'], cc: [] }] } as GmailSource;
  const names = new Map([['family@example.invalid', new Map([['family fixture', 'Family Fixture']])]]);
  const gmailNames = { names, contacts: names, originalBytes: Buffer.alloc(0) } as GmailNames;
  const google = fieldCoverage(input({ gmail, gmailNames }), connectionModel({ observations: null, timeZone: 'UTC', contacts: [], gmail, gmailNames }));
  assert.deepEqual([field(google, 'gmail', 'personName').raw.present, field(google, 'gmail', 'personName').lost], [1, 0]);

  const headers = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
    'Source CSV rows', 'Household (review)'];
  const values = [headers, ...[['fixture-a', 'Ada Fixture'], ['fixture-b', 'Bo Fixture']].map(([id, name], index) =>
    [id, name, '[]', JSON.stringify([{ label: 'Home', value: 'family@example.invalid' }]), '[]', '[]', `[${index + 2}]`, ''])];
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', kind: 'google-sheets-contacts',
    spreadsheetId: 'synthetic-sheet-namespace', selectedTab: 'Selected fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Selected fixture', values }] }));
  const snapshot = projectPreviewSheet(bytes, 'synthetic', now);
  const model = connectionModel({ observations: null, timeZone: 'UTC', contacts: snapshot.contacts, gmail, gmailNames });
  const shared = fieldCoverage(input({ snapshot, bytes, gmail, gmailNames }), model);
  assert.equal(shared.status, 'passed', 'a mailbox saved under two names keeps neither name nor a Google name');
  assert.deepEqual([field(shared, 'gmail', 'personName').raw.present, field(shared, 'gmail', 'personName').lost], [0, 0]);
});
test('Gmail thread dates and correspondents and Sheet names are checked against the chart', () => {
  const gmail = { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial',
    basis: 'Synthetic' }, observations: [{ timestamp: '2026-11-18T10:00:00Z', direction: 'sent', from: 'owner@example.invalid',
    to: ['ada@example.invalid'], cc: [] }] } as GmailSource;
  const mailModel = connectionModel({ observations: null, timeZone: 'UTC', contacts: [], gmail });
  const mail = input({ gmail });
  const report = fieldCoverage(mail, mailModel);
  assert.equal(report.status, 'passed');
  assert.deepEqual([field(report, 'gmail', 'chatDate').raw.present, field(report, 'gmail', 'chatParticipants').raw.present], [1, 1]);
  const undated = fieldCoverage(mail, { ...mailModel, chats: mailModel.chats.map(chat => ({ ...chat, latest: null as string | null })) });
  assert.deepEqual(dropped(undated), ['gmail:chatDate']);
  refuses(undated, /Gmail chat date: 1 in source, 1 dropped/);
  // A received thread from an unknown sender that cc's the same correspondent is a separate, older chat, not a stale one.
  const shared = { ...gmail, observations: [...gmail.observations, { timestamp: '2026-11-10T10:00:00Z', direction: 'received',
    from: 'list@example.invalid', to: ['owner@example.invalid'], cc: ['ada@example.invalid'] }] } as GmailSource;
  const sharedModel = connectionModel({ observations: null, timeZone: 'UTC', contacts: [], gmail: shared });
  assert.deepEqual(sharedModel.chats.map(chat => chat.latest).sort(), ['2026-11-10T10:00:00Z', '2026-11-18T10:00:00Z']);
  assert.deepEqual(fieldCoverage(input({ gmail: shared }), sharedModel).latestActivity.staleChats, []);
  const headers = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
    'Source CSV rows', 'Household (review)'];
  const values = [headers, ...[['fixture-a', 'Ada Fixture'], ['fixture-b', 'Bo Fixture'], ['fixture-c', '']].map(
    ([id, name], index) => [id, name, '[]', '[]', '[]', '[]', `[${index + 2}]`, ''])];
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', kind: 'google-sheets-contacts',
    spreadsheetId: 'synthetic-sheet-namespace', selectedTab: 'Selected fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Selected fixture', values }] }));
  const snapshot = projectPreviewSheet(bytes, 'synthetic', now);
  const sheetModel = connectionModel({ observations: null, timeZone: 'UTC', contacts: snapshot.contacts });
  const sheet = fieldCoverage(input({ snapshot, bytes }), sheetModel);
  assert.equal(sheet.status, 'passed');
  assert.deepEqual([field(sheet, 'sheet', 'personName').raw.present, field(sheet, 'sheet', 'personName').raw.total], [2, 3]);
  const blanked = { ...snapshot, contacts: snapshot.contacts.map((contact, index) => index === 0 ? { ...contact, displayName: '' } : contact) };
  const lost = fieldCoverage(input({ snapshot: blanked, bytes }), sheetModel);
  assert.deepEqual(dropped(lost), ['sheet:personName']);
  refuses(lost, /Selected Sheet person name: 2 in source, 1 dropped/);
});

test('owner exclusions name one known source and critical field', () => {
  assert.deepEqual(parseCriticalFieldExclusion('google-messages:chatDate'), { source: 'google-messages', field: 'chatDate' });
  for (const value of ['groupme:personPhoto', 'unknown:chatDate', 'groupme', 'groupme:personName:extra']) {
    assert.throws(() => parseCriticalFieldExclusion(value), /<source>:<field>/, value);
  }
});

function sameNameSheet(rows: [id: string, name: string, email?: string, phone?: string, household?: string][]) {
  const headers = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
    'Source CSV rows', 'Household (review)'];
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', kind: 'google-sheets-contacts',
    spreadsheetId: 'synthetic-duplicates', selectedTab: 'Fixture', retrievedAt: now, asOf: now, tabs: [
      { title: 'Fixture', values: [headers, ...rows.map(([id, name, email, phone, home]) =>
        [id, name, [], email ? [{ label: 'Home', value: email }] : [], phone ? [{ label: 'Home', value: phone }] : [], [], [], home ?? ''])] },
      { title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['one', 'Fixture One'], ['two', 'Fixture Two']] }
    ] }));
  return { bytes, snapshot: projectPreviewSheet(bytes, 'synthetic', now) };
}

const peer = (source: MuseSource['source'], id: string, name: string, participantId: string | null = id): MuseSource & GraphRecency => ({
  source, retrievedAt: now, gaps: [], selfOmitted: true,
  records: [{ chatType: 'one_to_one', reportedChatId: id, participants: [{ id: participantId, name }],
    nativeEvidenceVerified: false, reportedLatestSentAt: '2026-12-01T14:00:00.000Z' }]
});

test('the duplicate gate accounts for a normalized join across Sheet, Google names, Messages, Muse and native sources', () => {
  const { bytes, snapshot } = sameNameSheet([['ivy', 'Iv\u00fd Fixture (Carolina Mom)']]);
  const observations = messagesCapture(false, true);
  const mail = 'ivy@example.invalid';
  const gmail: GmailSource = { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial',
    basis: 'Synthetic' }, observations: [{ timestamp: '2026-11-18T10:00:00Z', direction: 'sent',
    from: 'owner@example.invalid', to: [mail], cc: [],
    nativeHeaders: [{ name: 'To', value: `IVY FIXTURE <${mail}>` }],
    headerNames: [{ address: mail, name: 'IVY FIXTURE' }] }] };
  const names = new Map([[mail, new Map([['ivy fixture', 'Ivy-Fixture']])]]);
  const gmailNames: GmailNames = { names, contacts: names, originalBytes: Buffer.alloc(0), inputDigest: 'fixture-names' };
  const muse = [peer('messenger', 'fixture-muse', 'IVY FIXTURE'), peer('instagram', 'fixture-native', 'Ivy, Fixture'),
    peer('groupme', '12', 'Ivy Fixture')];
  const [contact] = snapshot.contacts;
  for (const savedNames of [gmailNames, null]) {
    const model = connectionModel({ observations, muse, contacts: snapshot.contacts, timeZone: 'UTC', gmail, gmailNames: savedNames });
    const source = input({ bytes, snapshot, observations, graphMuse: muse, museCount: 1, gmail, gmailNames: savedNames });
    const report = fieldCoverage(source, model);
    requireFieldCoverage(report);
    const joined = model.nodes.filter(node => node.sheetContactKey === contact.sourceKey);
    assert.equal(joined.length, 1);
    assert.deepEqual(joined[0].platforms.sort(), ['gmail', 'groupme', 'instagram', 'messages', 'messenger']);
    assert.deepEqual(model.chats.filter(chat => joined[0].nameMatchedChats.includes(chat.id)).map(chat => chat.platform).sort(),
      ['gmail', 'groupme', 'instagram', 'messages', 'messenger']);
    assert.equal(report.duplicates.merged, 1);
    assert.deepEqual(report.duplicates.pairs, []);
    assert.deepEqual(report.duplicates.sheetNoMessages, []);
    const lost = fieldCoverage({ ...source, noActivityContactKeys: new Set([contact.sourceKey]) }, model);
    assert.equal(lost.duplicates.unexplainedNoMessages, 1);
    assert.equal(lost.duplicates.sheetNoMessages[0].reason, null);
    assert.throws(() => requireFieldCoverage(lost), { code: 'unexplained_duplicate_people' });
  }
});

test('the duplicate gate counts safe ID-less native and Muse shapes as Sheet joins', () => {
  const shapes = [
    { id: 'six', name: 'Cedar Fixture', muse: true, messenger: 2, instagram: 2, groupme: false },
    { id: 'three', name: 'Cove Fixture', muse: true, messenger: 1, instagram: 0, groupme: false },
    { id: 'five', name: 'Dune Fixture', muse: false, messenger: 1, instagram: 2, groupme: true }
  ];
  const { bytes, snapshot } = sameNameSheet(shapes.map(({ id, name }) => [id, name, `${id}@example.invalid`]));
  const capture = (source: 'messenger' | 'instagram', producer: 'muse' | 'native'): GraphRecency => ({
    source, retrievedAt: now, gaps: [], selfOmitted: true,
    records: shapes.flatMap(shape => Array.from({ length: producer === 'muse' ? Number(shape.muse) : shape[source] },
      (_, index) => peer(source, `${producer}-${shape.id}-${index}`, shape.name, null).records[0]))
  });
  const graphMuse = [
    capture('messenger', 'muse'), capture('messenger', 'native'), capture('instagram', 'native'),
    peer('groupme', '12', shapes.find(shape => shape.groupme).name)
  ];
  const account = 'owner@example.invalid';
  const gmail: GmailSource = { account, coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial',
    basis: 'Synthetic' }, observations: shapes.map<GmailSource['observations'][number]>(({ id }) => ({
    timestamp: '2026-11-18T10:00:00Z', direction: 'sent',
    from: account, to: [`${id}@example.invalid`], cc: [] })) };
  const model = connectionModel({ observations: null, contacts: snapshot.contacts, muse: graphMuse, gmail, timeZone: 'UTC' });
  const report = fieldCoverage(input({ bytes, snapshot, graphMuse, museCount: 1, gmail }), model);
  requireFieldCoverage(report);
  assert.equal(report.duplicates.merged, 3);
  assert.deepEqual(report.duplicates.pairs, []);
  assert.equal(model.nodes.length, 3);
  for (const { id, name, messenger, instagram, muse, groupme } of shapes) {
    const node = model.nodes.find(person => person.label === name);
    assert.equal(node?.sheetContactKey, snapshot.contacts.find(contact => contact.displayName === name)?.sourceKey, id);
    assert.equal(node?.chats.length, 1 + messenger + instagram + Number(muse) + Number(groupme), id);
  }
});

test('every surviving same-name pair is recorded and a critical-field exclusion cannot waive an unexplained pair', () => {
  const { bytes, snapshot } = sameNameSheet([['ada', 'Ada Fixture']]);
  const instagram = (id: string, name: string, usernameKey: string) => {
    const source = peer('instagram', id, name, null);
    source.records[0].instagramUsernameKey = usernameKey.repeat(64);
    return source;
  };
  const muse = [peer('messenger', 'muse-one', 'ADA, FIXTURE', null),
    instagram('native-two', 'Ada Fixture (Fixture qualifier)', 'a'), instagram('native-three', 'Ad\u00e1 Fixture', 'b')];
  const model = connectionModel({ observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' });
  const key = snapshot.contacts[0].sourceKey;
  const source = input({ bytes, snapshot, graphMuse: muse, museCount: 1, noActivityContactKeys: new Set([key]) });
  const report = fieldCoverage(source, model);
  requireFieldCoverage(report);
  assert.equal(report.duplicates.pairs.length, 6, 'three chart people and one unlinked Sheet contact make six distinct pairs');
  assert.equal(report.duplicates.keptApart.namesake, 6);
  const namesakes = model.nodes.filter(node => node.platforms.includes('instagram')).map(node => node.id);
  assert.equal(namesakes.length, 2);
  assert.ok(report.duplicates.pairs.every(pair => namesakes.every(id => pair.evidence?.nodeIds.includes(id))),
    'a withheld cross-source join cites the two distinct Instagram usernames');
  assert.deepEqual(report.duplicates.sheetNoMessages.map(({ person, reason }) => [person.sources[0], reason]).sort(),
    [['instagram', 'namesake'], ['instagram', 'namesake'], ['muse-messenger', 'namesake']]);
  const broken = fieldCoverage(source, { ...model, nameMatches: { ...model.nameMatches, guards: new Map() } },
    [parseCriticalFieldExclusion('messenger:personName')]);
  assert.equal(broken.status, 'failed');
  assert.throws(() => requireFieldCoverage(broken), /6 unexplained full-name pair\(s\), 3 unexplained Sheet match/);
});

test('a shared Instagram folder username does not override conflicting saved email evidence', () => {
  const rows: [string, string, string][] = [
    ['first', 'Pine Fixture', 'first@example.invalid'], ['second', 'Pine Fixture', 'second@example.invalid']
  ];
  const { bytes, snapshot } = sameNameSheet(rows);
  const muse = rows.map(([id, , email]) => {
    const source = peer('instagram', id, email, null);
    source.records[0].instagramUsernameKey = 'a'.repeat(64);
    return source;
  });
  const model = connectionModel({ observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' });
  assert.equal(model.nodes.length, 2);
  assert.deepEqual(new Set(model.nodes.map(person => person.sheetContactKey)),
    new Set(snapshot.contacts.map(contact => contact.sourceKey)));
  assert.ok(model.nameMatches.guards.get('pine fixture')?.some(guard => guard.reason === 'conflicting-email' &&
    model.nodes.every(person => guard.evidence.nodeIds.includes(person.id))));
  const report = fieldCoverage(input({ bytes, snapshot, graphMuse: muse }), model);
  requireFieldCoverage(report);
  assert.equal(report.duplicates.merged, 0);
  assert.equal(report.duplicates.keptApart.namesake, 1);
});

test('a cross-platform namesake does not block safe observations of an already linked Sheet contact', () => {
  const email = 'lake@example.invalid', name = 'Lake Fixture';
  const { bytes, snapshot } = sameNameSheet([['lake', name, email]]);
  const muse = [peer('instagram', 'exact', email, null), peer('instagram', 'display', name, null),
    peer('messenger', 'first', name, '123456'), peer('messenger', 'second', name, '234567')];
  muse[0].records[0].reportedLatestSentAt = null;
  const options: ConnectionOptions = { observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' };
  const model = connectionModel(options);
  const source = input({ bytes, snapshot, graphMuse: muse });
  const report = fieldCoverage(source, model);
  requireFieldCoverage(report);
  assert.equal(report.duplicates.merged, 1);
  assert.equal(model.nodes.length, 3);
  const [instagram] = model.nodes.filter(person => person.platforms.includes('instagram'));
  const [contact] = snapshot.contacts;
  assert.equal(instagram.sheetContactKey, contact.sourceKey);
  assert.equal(instagram.chats.length, 2);
  assert.deepEqual([...model.exactContactKeysByChat.keys()], [instagram.chats[0]]);
  assert.deepEqual(instagram.nameMatchedChats, [instagram.chats[1]]);
  const workspace: Parameters<typeof workspaceActivity>[0] = { snapshot, observations: null, suggestions: [], timeZone: 'UTC' };
  const activity = workspaceActivity({ ...workspace, graph: model });
  assert.equal(activity.activityByContact.get(contact.id)?.nameMatched, true);
  const exact = workspaceActivity({ ...workspace, graph: connectionModel({ ...options, exactIdentitiesOnly: true }) });
  assert.equal(exact.activityByContact.has(contact.id), false);
  const lost = fieldCoverage({ ...source, noActivityContactKeys: new Set([contact.sourceKey]) }, model);
  assert.equal(lost.duplicates.unexplainedNoMessages, 1);
});

test('mailbox, captured number, household and explicit separation safeguards have distinct audit reasons', () => {
  const { bytes, snapshot } = sameNameSheet([
    ['ivy', 'Ivy Fixture', '', '+1 202-555-0110'], ['red', 'Red Fixture', 'saved@example.invalid'],
    ['blue-a', 'Blue Fixture', '', '', 'one'], ['blue-b', 'Blue Fixture', '', '', 'two'],
    ['green', 'Green Fixture']
  ]);
  const observations = messagesCapture(false, true);
  const mail = 'different@example.invalid';
  const gmail = { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial',
    basis: 'Synthetic' }, observations: [{ timestamp: '2026-11-18T10:00:00Z', direction: 'sent', from: 'owner@example.invalid',
    to: [mail], cc: [] }] } as GmailSource;
  const gmailNames: GmailNames = { names: new Map([[mail, new Map([['red fixture', 'Red Fixture']])]]),
    originalBytes: Buffer.alloc(0), inputDigest: 'fixture-names' };
  const muse = [peer('instagram', 'green-fixture', 'Green Fixture')];
  const selfLinks = Object.assign(new Map<string, string>(), { separateNames: ['Green Fixture (Fixture qualifier)'] });
  const source = input({ bytes, snapshot, observations, graphMuse: muse, gmail, gmailNames, selfLinks,
    noActivityContactKeys: new Set(snapshot.contacts.map(contact => contact.sourceKey)) });
  const model = connectionModel({ observations, contacts: snapshot.contacts, muse, gmail, gmailNames, selfLinks, timeZone: 'UTC' });
  const report = fieldCoverage(source, model);
  requireFieldCoverage(report);
  assert.deepEqual(report.duplicates.keptApart, { namesake: 0, 'conflicting-email': 1, 'conflicting-phone': 1,
    'household-conflict': 1, 'owner-separate': 1 });
  assert.deepEqual(report.duplicates.sheetNoMessages.map(row => row.reason).sort(),
    ['conflicting-email', 'conflicting-phone', 'owner-separate']);
});

test('a native phone owned by another Sheet contact blocks a name join even in national format', () => {
  const { bytes, snapshot } = sameNameSheet([['green', 'Green Fixture'], ['other', 'Other Fixture', '', '(202) 555-0110']]);
  const muse = [peer('instagram', 'fixture-native', 'Green Fixture'), peer('instagram', 'fixture-native', '+12025550110')];
  const model = connectionModel({ observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' });
  const report = fieldCoverage(input({ bytes, snapshot, graphMuse: muse }), model);
  requireFieldCoverage(report);
  assert.equal(report.duplicates.merged, 0);
  assert.equal(report.duplicates.pairs.find(row => row.name === 'green fixture')?.reason, 'conflicting-phone');
});

test('an email conflict keeps only the conflicting native person apart and cannot explain a different one', () => {
  const { bytes, snapshot } = sameNameSheet([['red', 'Red Fixture', 'saved@example.invalid']]);
  const muse = [peer('instagram', 'fixture-native', 'Red Fixture'), peer('instagram', 'fixture-native', 'other@example.invalid'),
    peer('messenger', 'fixture-other', 'Red Fixture')];
  const [contact] = snapshot.contacts;
  const model = connectionModel({ observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' });
  const source = input({ bytes, snapshot, graphMuse: muse });
  const report = fieldCoverage(source, model);
  requireFieldCoverage(report);
  const linked = model.nodes.find(node => node.sheetContactKey === contact.sourceKey);
  assert.deepEqual(linked?.platforms, ['messenger']);
  assert.deepEqual(report.duplicates.pairs.map(({ reason }) => reason), ['conflicting-email']);
  const unlinked = { ...model, nodes: model.nodes.map(node => node === linked ? { ...node, sheetContactKey: undefined as string } : node) };
  const split = fieldCoverage({ ...source, noActivityContactKeys: new Set([contact.sourceKey]) }, unlinked);
  assert.equal(split.duplicates.keptApart['conflicting-email'], 1);
  assert.equal(split.duplicates.unexplainedPairs, 2);
  assert.deepEqual(split.duplicates.sheetNoMessages.map(({ person, reason }) => [person.sources[0], reason]).sort(),
    [['instagram', 'conflicting-email'], ['messenger', null]]);
  assert.throws(() => requireFieldCoverage(split), /2 unexplained full-name pair\(s\), 1 unexplained Sheet match/);
});

const namedMail = (named: [address: string, name: string][]) => {
  const account = 'owner@example.invalid';
  const gmail: GmailSource = { account, coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial',
    basis: 'Synthetic' }, observations: named.map<GmailSource['observations'][number]>(([address]) => ({
    timestamp: '2026-11-18T10:00:00Z', direction: 'sent', from: account, to: [address], cc: [] })) };
  const names = new Map(named.map(([address, name]) => [address, new Map([[name.toLowerCase(), name]])]));
  return { gmail, gmailNames: { names, contacts: names, originalBytes: Buffer.alloc(0), inputDigest: 'fixture-names' } as GmailNames };
};

test('a conflicting Gmail mailbox stays apart without splitting the people other sources already joined', () => {
  const { bytes, snapshot } = sameNameSheet([['oak', 'Oak Fixture', 'saved@example.invalid']]);
  const muse = [peer('instagram', 'oak-native', 'Oak Fixture'), peer('messenger', 'oak-muse', 'Oak Fixture'),
    peer('groupme', '21', 'Oak Fixture')];
  const [contact] = snapshot.contacts;
  const options: ConnectionOptions = { observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' };
  const before = connectionModel(options);
  const joined = (model: typeof before) => model.nodes.find(node => node.sheetContactKey === contact.sourceKey);
  assert.deepEqual(joined(before)?.platforms.sort(), ['groupme', 'instagram', 'messenger']);
  const mail = namedMail([['other@example.invalid', 'Oak Fixture']]);
  const model = connectionModel({ ...options, ...mail });
  assert.deepEqual(joined(model)?.platforms.sort(), ['groupme', 'instagram', 'messenger'], 'Gmail evidence never splits a join');
  const gmailNode = model.nodes.find(node => node.platforms.includes('gmail'));
  assert.ok(gmailNode && gmailNode.label === 'Oak Fixture' && !gmailNode.sheetContactKey);
  const source = input({ bytes, snapshot, graphMuse: muse, ...mail });
  const report = fieldCoverage(source, model);
  requireFieldCoverage(report);
  assert.deepEqual(report.duplicates.pairs.map(({ reason, evidence }) => [reason, evidence]), [['conflicting-email',
    { nodeIds: [gmailNode.id], contactKeys: [contact.sourceKey] }]]);
  const broken = fieldCoverage(source, { ...model, nameMatches: { ...model.nameMatches, guards: new Map() } });
  assert.throws(() => requireFieldCoverage(broken), /1 unexplained full-name pair/);
});

test('same-name Gmail mailboxes that conflict with each other explain every pair they leave apart', () => {
  const muse = [peer('instagram', 'elm-native', 'Elm Fixture'), peer('messenger', 'elm-muse', 'Elm Fixture')];
  const options: ConnectionOptions = { observations: null, contacts: [], muse, timeZone: 'UTC' };
  const native = (model: ReturnType<typeof connectionModel>) => model.nodes.filter(node => !node.platforms.includes('gmail'));
  assert.deepEqual(native(connectionModel(options)).map(node => node.platforms.sort()), [['instagram', 'messenger']]);
  const mail = namedMail([['first@example.invalid', 'Elm Fixture'], ['second@example.invalid', 'Elm Fixture']]);
  const model = connectionModel({ ...options, ...mail });
  assert.deepEqual(native(model).map(node => node.platforms.sort()), [['instagram', 'messenger']]);
  const mailboxes = model.nodes.filter(node => node.platforms.includes('gmail')).map(node => node.id);
  assert.equal(mailboxes.length, 2);
  const source = input({ graphMuse: muse, ...mail });
  const report = fieldCoverage(source, model);
  requireFieldCoverage(report);
  assert.equal(report.duplicates.pairs.length, 3);
  for (const { reason, evidence } of report.duplicates.pairs) {
    assert.equal(reason, 'conflicting-email');
    assert.ok(mailboxes.every(id => evidence.nodeIds.includes(id)), 'each pair cites both conflicting mailboxes');
  }
  const broken = fieldCoverage(source, { ...model, nameMatches: { ...model.nameMatches, guards: new Map() } });
  assert.throws(() => requireFieldCoverage(broken), /3 unexplained full-name pair/);
});

test('a new conflicting mailbox stays apart from a contact whose own mailbox already joined other sources', () => {
  const { bytes, snapshot } = sameNameSheet([['bay', 'Bay Fixture', 'saved@example.invalid', '+1 202-555-0150']]);
  const muse = [peer('messenger', 'bay-muse', 'Bay Fixture'), peer('instagram', 'bay-native', 'Bay Fixture')];
  const [contact] = snapshot.contacts;
  const options: ConnectionOptions = { observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' };
  const saved = namedMail([['saved@example.invalid', 'Bay Fixture']]);
  const joined = (model: ReturnType<typeof connectionModel>) => model.nodes.find(node => node.sheetContactKey === contact.sourceKey);
  assert.deepEqual(joined(connectionModel({ ...options, ...saved }))?.platforms.sort(), ['gmail', 'instagram', 'messenger']);
  const mail = namedMail([['saved@example.invalid', 'Bay Fixture'], ['new@example.invalid', 'Bay Fixture']]);
  const model = connectionModel({ ...options, ...mail });
  assert.deepEqual(joined(model)?.platforms.sort(), ['gmail', 'instagram', 'messenger']);
  const report = fieldCoverage(input({ bytes, snapshot, graphMuse: muse, ...mail }), model);
  requireFieldCoverage(report);
  assert.deepEqual(report.duplicates.pairs.map(({ reason }) => reason), ['conflicting-email']);
});

// Every person of the prior build keeps its Sheet binding, platforms and chats together, unless a recorded conflict
// covers the node that now holds them.
const assertPreserved = (before: ReturnType<typeof connectionModel>, after: ReturnType<typeof connectionModel>) => {
  const guards = [...after.nameMatches?.guards?.values() ?? []].flat();
  for (const prior of before.nodes) {
    if (!prior.chats.length) {
      if (prior.sheetContactKey) assert.ok(after.nodes.some(node => node.sheetContactKey === prior.sheetContactKey),
        `${prior.label}: the Sheet binding is kept`);
      continue;
    }
    const holders = after.nodes.filter(node => prior.chats.some(chat => node.chats.includes(chat)));
    const holder = holders.find(node => prior.chats.every(chat => node.chats.includes(chat)));
    // The conflict must lie with another node: a person moved onto the conflicting node is not explained by it.
    const holderIds = new Set(holders.map(node => node.id));
    const explained = holders.some(node => guards.some(guard => guard.nodeIds.has(node.id) &&
      guard.evidence.nodeIds.length > 0 && guard.evidence.nodeIds.every(id => !holderIds.has(id))));
    const kept = !!holder && prior.platforms.every(platform => holder.platforms.includes(platform)) &&
      holder.sheetContactKey === prior.sheetContactKey;
    assert.ok(kept || explained, `${prior.label}: platforms, chats and Sheet binding stay on one person`);
  }
};

test('a new conflicting Gmail variant does not detach a middle-name variant already joined to a Sheet person', () => {
  const { bytes, snapshot } = sameNameSheet([['pine', 'Pine Fixture', 'saved@example.invalid']]);
  const muse = [peer('instagram', 'pine-native', 'Pine Fixture'),
    peer('messenger', 'pine-first', 'Pine Middle Fixture', 'pine-muse'),
    peer('messenger', 'pine-second', 'Pine Middle Fixture', 'pine-muse')];
  const [contact] = snapshot.contacts;
  const options: ConnectionOptions = { observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' };
  const joined = (model: ReturnType<typeof connectionModel>) => model.nodes.find(node => node.sheetContactKey === contact.sourceKey);
  const prior = connectionModel({ ...options, ...namedMail([['saved@example.invalid', 'Pine Fixture']]) });
  assert.deepEqual(joined(prior)?.platforms.sort(), ['gmail', 'instagram', 'messenger']);
  // The new mailbox may carry a different variant, or exactly the name the Messenger chats already use.
  for (const variant of ['Pine M Fixture', 'Pine Middle Fixture']) {
    const mail = namedMail([['saved@example.invalid', 'Pine Fixture'], ['new@example.invalid', variant]]);
    const model = connectionModel({ ...options, ...mail });
    const after = joined(model);
    assert.deepEqual(after?.platforms.sort(), ['gmail', 'instagram', 'messenger'], `${variant}: new Gmail evidence only adds accounts`);
    assert.ok(joined(prior).chats.every(chat => after.chats.includes(chat)));
    assertPreserved(prior, model);
    const mailbox = model.nodes.find(node => node !== after && node.platforms.includes('gmail'));
    assert.ok(mailbox && !mailbox.sheetContactKey && mailbox.platforms.length === 1);
    const separation = model.nameMatches?.guards?.get(variant.toLowerCase()) ?? [];
    assert.ok(separation.length && separation.every(guard => guard.reason === 'conflicting-email' &&
      guard.evidence.nodeIds.includes(mailbox.id)), `${variant}: the mailbox left apart cites its own conflict`);
    assert.ok(separation.some(guard => guard.evidence.contactKeys.includes(contact.sourceKey)));
    requireFieldCoverage(fieldCoverage(input({ bytes, snapshot, graphMuse: muse, ...mail }), model));
  }
});

test('adding Gmail evidence preserves every prior Sheet binding and person unless a recorded conflict explains it', () => {
  const pine = sameNameSheet([['pine', 'Pine Fixture', 'saved@example.invalid']]);
  const oak = sameNameSheet([['oak', 'Oak Fixture', 'saved@example.invalid']]);
  const cases: [string, ConnectionOptions, Partial<ConnectionOptions>, Partial<ConnectionOptions>][] = [
    ['middle-name variant', { observations: null, contacts: pine.snapshot.contacts, timeZone: 'UTC', muse: [
      peer('instagram', 'pine-native', 'Pine Fixture'), peer('messenger', 'pine-first', 'Pine Middle Fixture', 'pine-muse'),
      peer('messenger', 'pine-second', 'Pine Middle Fixture', 'pine-muse')] },
    namedMail([['saved@example.invalid', 'Pine Fixture']]),
    namedMail([['saved@example.invalid', 'Pine Fixture'], ['new@example.invalid', 'Pine M Fixture'],
      ['other@example.invalid', 'Pine Middle Fixture']])],
    ['exact name', { observations: null, contacts: oak.snapshot.contacts, timeZone: 'UTC', muse: [
      peer('instagram', 'oak-native', 'Oak Fixture'), peer('messenger', 'oak-muse', 'Oak Fixture')] },
    {}, namedMail([['saved@example.invalid', 'Oak Fixture'], ['other@example.invalid', 'Oak Fixture']])],
    ['unsaved people', { observations: null, contacts: [], timeZone: 'UTC', muse: [
      peer('instagram', 'elm-native', 'Elm Fixture'), peer('messenger', 'elm-muse', 'Elm Fixture')] },
    {}, namedMail([['first@example.invalid', 'Elm Fixture'], ['second@example.invalid', 'Elm Fixture']])]
  ];
  for (const [label, options, prior, added] of cases) {
    const before = connectionModel({ ...options, ...prior });
    assert.ok(before.nodes.some(node => node.platforms.length > 1), `${label}: the prior build joins people`);
    assertPreserved(before, connectionModel({ ...options, ...added }));
  }
});

// A mailbox the same-name pass defers for the variant join must not let it bypass Sheet namesakes.
test('a conflicting variant mailbox cannot merge people that same-name Sheet rows keep apart', () => {
  const { snapshot } = sameNameSheet([['bob-a', 'Bob Fixture'], ['bob-b', 'Bob Fixture'],
    ['robert', 'Robert Fixture', 'saved@example.invalid']]);
  const muse = [peer('messenger', 'bob-one', 'Bob Fixture'), peer('instagram', 'bob-two', 'Bob Fixture')];
  const options: ConnectionOptions = { observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' };
  const merged = (model: ReturnType<typeof connectionModel>) =>
    model.nodes.some(node => node.platforms.includes('messenger') && node.platforms.includes('instagram'));
  assert.equal(merged(connectionModel(options)), false);
  assert.equal(merged(connectionModel({ ...options, ...namedMail([['other@example.invalid', 'Bob Fixture']]) })), false);
});

test('sender names on a saved mailbox join when they shorten the saved name and explain the split when they differ', () => {
  const { bytes, snapshot } = sameNameSheet([['cole', 'Cole Fixture', 'colefixture@gmail.com']]);
  const muse = [peer('groupme', '31', 'Cole Fixture'), peer('instagram', 'cole-native', 'Cole Fixture')];
  const [contact] = snapshot.contacts;
  const account = 'owner@example.invalid';
  const mail = (names: string[]): GmailSource => ({ account, coverage: { start: '2026-11-01T00:00:00Z', end: now,
    completeness: 'partial', basis: 'Synthetic' }, observations: ['colefixture@gmail.com', 'cole.fixture@gmail.com'].map(
    (address, index) => ({ timestamp: '2026-11-18T10:00:00Z', direction: 'sent' as const, from: account, to: [address], cc: [] as string[],
      headerNames: [{ address, name: names[index] }] })) });
  const build = (gmail: GmailSource) => {
    const model = connectionModel({ observations: null, contacts: snapshot.contacts, muse, gmail, timeZone: 'UTC' });
    return { model, report: fieldCoverage(input({ bytes, snapshot, graphMuse: muse, gmail }), model) };
  };
  const variants = build(mail(['Cole', 'COLE FIXTURE']));
  requireFieldCoverage(variants.report);
  assert.deepEqual(variants.model.nodes.find(node => node.sheetContactKey === contact.sourceKey)?.platforms.sort(),
    ['gmail', 'groupme', 'instagram']);
  assert.deepEqual(variants.report.duplicates.pairs, []);
  const other = build(mail(['Dana Other', 'Cole Fixture']));
  requireFieldCoverage(other.report);
  const mailbox = other.model.nodes.find(node => node.sheetContactKey === contact.sourceKey);
  assert.deepEqual(mailbox?.platforms, ['gmail']);
  assert.deepEqual(other.report.duplicates.pairs.map(({ reason, evidence }) => [reason, evidence.nodeIds]),
    [['conflicting-email', [mailbox.id]]]);
  const broken = fieldCoverage(input({ bytes, snapshot, graphMuse: muse, gmail: mail(['Dana Other', 'Cole Fixture']) }),
    { ...other.model, nameMatches: { ...other.model.nameMatches, guards: new Map() } });
  assert.throws(() => requireFieldCoverage(broken), /1 unexplained full-name pair/);
});

test('a household conflict explains its two linked people, not an unlinked namesake', () => {
  const { bytes, snapshot } = sameNameSheet([
    ['one', 'First Fixture', 'first@example.invalid', '', 'one'],
    ['two', 'Second Fixture', 'second@example.invalid', '', 'two']
  ]);
  const muse = [peer('instagram', 'fixture-first', 'Harbor Fixture'), peer('instagram', 'fixture-first', 'first@example.invalid'),
    peer('messenger', '123456', 'Harbor Fixture'), peer('messenger', '123456', 'second@example.invalid'),
    peer('groupme', '12', 'Harbor Fixture')];
  const model = connectionModel({ observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC' });
  const report = fieldCoverage(input({ bytes, snapshot, graphMuse: muse }), model);
  const pairs = report.duplicates.pairs.filter(row => row.name === 'harbor fixture');
  assert.equal(pairs.length, 3);
  for (const { people, reason } of pairs)
    assert.equal(reason, people.every(person => person.sheetContactKey) ? 'household-conflict' : null);
  assert.throws(() => requireFieldCoverage(report), /2 unexplained full-name pair/);
});

test('Messages roster and Details identities join Sheet and GroupMe and show only shared group activity', () => {
  const { bytes, snapshot } = sameNameSheet([['cy', 'Cy Fixture'], ['flo', 'Flo Details'], ['owner', 'Owner Fixture']]);
  const [cy, flo, owner] = snapshot.contacts;
  const observations = messagesCapture(true, true);
  const muse = [peer('groupme', '12', 'Cy Fixture')];
  const graph = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC', muse });
  const chat = graph.chats.find(row => row.label === 'Second Circle');
  const [joined] = graph.nodes.filter(node => node.label === 'Cy Fixture');
  assert.deepEqual([joined.sheetContactKey, joined.platforms, chat.members], [cy.sourceKey, ['groupme', 'messages'], [joined.id]]);
  assert.ok(graph.nodes.some(node => node.label === 'Flo Details' && node.sheetContactKey === flo.sourceKey && node.lastActivity === '2026-12-02'),
    'a Messages group member is dated by the group, since group chat contact counts as contact');
  const ed = graph.nodes.find(node => node.label === 'Ed Details');
  assert.equal([...graph.messagesRoster.values()].filter(member => member.nodeId === ed.id).length, 2,
    'the roster and Details keys reference one person');
  assert.ok(!graph.nodes.some(node => node.sheetContactKey === owner.sourceKey || node.label === 'Owner Fixture'));
  const activityGraph = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC', muse, exactIdentitiesOnly: true });
  const activity = workspaceActivity({ snapshot, observations, graph, activityGraph, timeZone: 'UTC', suggestions: [] });
  const member = activity.reachOut.candidates.flatMap(candidate => candidate.members).find(person => person.id === cy.sourceKey);
  const recent = reachOutActivity(member, activity.reachOutDisplay, '2026-12-02', undefined, Date.parse(now));
  assert.deepEqual([recent.latest, recent.shared], [undefined, { day: '2026-12-02', source: 'Google Messages', nameMatched: true }]);
  assert.equal(recent.group?.day ?? '2026-12-02', '2026-12-02', 'any group date is the shared group chat day');
  assert.deepEqual(member.direct, []);
  assert.equal(activity.activityByContact.has(cy.id), false, 'the Reach out fallback does not enter Triage');
  const source = input({ bytes, snapshot, observations, graphMuse: muse });
  const report = fieldCoverage(source, graph);
  requireFieldCoverage(report);
  assert.deepEqual(report.duplicates.pairs, []);
  const lost = fieldCoverage({ ...source, noActivityContactKeys: new Set([flo.sourceKey]) }, graph);
  assert.equal(lost.duplicates.unexplainedNoMessages, 1, 'an eligible shared date is required in Reach out');
});

test('same-chat Messages roster namesakes keep distinct scoped keys and persisted gate evidence', () => {
  const { bytes, snapshot } = sameNameSheet([['cy', 'Cy Fixture']]);
  const observations = messagesCapture(true, false, false, { namesake: true });
  const [contact] = snapshot.contacts;
  const source = input({ bytes, snapshot, observations, noActivityContactKeys: new Set([contact.sourceKey]) });
  const options = { observations, contacts: snapshot.contacts, timeZone: 'UTC' };
  const graph = connectionModel(options);
  const chat = graph.chats.find(row => row.label === 'Second Circle');
  assert.equal(chat.members.length, 2);
  assert.ok(graph.nodes.filter(node => chat.members.includes(node.id)).every(node => !node.sheetContactKey && node.label === 'Cy Fixture'));
  const rosterKeys = [...graph.messagesRoster].filter(([, member]) => member.chatId === chat.id).map(([key]) => key);
  assert.equal(new Set(rosterKeys).size, 2);
  const extra = connectionModel({ ...options, muse: [peer('groupme', '99', 'Another Fixture')] });
  assert.ok(rosterKeys.every(key => extra.messagesRoster.has(key)), 'scoped keys survive graph renumbering');
  const report = fieldCoverage(source, graph);
  requireFieldCoverage(report);
  assert.equal(report.duplicates.keptApart.namesake, 3);
  assert.deepEqual(report.duplicates.sheetNoMessages.map(({ person, reason, evidence }) => [person.rosterKeys[0], reason, evidence.nodeIds]),
    rosterKeys.map(key => [key, 'namesake', chat.members]));
  const collapsed = new Map(graph.messagesRoster);
  collapsed.set(rosterKeys[1], collapsed.get(rosterKeys[0]));
  refuses(fieldCoverage(source, { ...graph, messagesRoster: collapsed }), /Google Messages person name: 4 in source, 1 dropped/);
  const broken = fieldCoverage(source, { ...graph, nameMatches: { ...graph.nameMatches, guards: new Map() } });
  assert.throws(() => requireFieldCoverage(broken), /3 unexplained full-name pair\(s\), 2 unexplained Sheet match/);
});

test('a captured phone claimed by multiple contacts keeps Messages apart from a same-name GroupMe person', () => {
  const { bytes, snapshot } = sameNameSheet([
    ['one', 'First Fixture', '', '+12025550109'], ['two', 'Second Fixture', '', '(202) 555-0109']
  ]);
  const observations = messagesCapture(false, true);
  const muse = [peer('groupme', '12', 'Ivy Fixture')];
  const graph = connectionModel({ observations, contacts: snapshot.contacts, muse, timeZone: 'UTC' });
  const source = input({ bytes, snapshot, observations, graphMuse: muse });
  const report = fieldCoverage(source, graph);
  const pair = report.duplicates.pairs.find(({ people }) => people.every(person => !person.sheetContactKey));
  assert.equal(pair.reason, 'conflicting-phone');
  assert.deepEqual(pair.evidence.nodeIds, [graph.nodes.find(node => node.label === 'Ivy Fixture' && node.platforms.includes('messages')).id]);
  requireFieldCoverage(report);
  const stripped = fieldCoverage(source, { ...graph, nameMatches: { ...graph.nameMatches, guards: new Map() } });
  assert.ok(stripped.duplicates.unexplainedPairs > 0);
  assert.throws(() => requireFieldCoverage(stripped), /unexplained full-name pair/);
});
