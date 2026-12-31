import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { tempFolder, browserFixture } from '../dev/fixtures.ts';
import { projectPreviewSheet, sheetMemberBindings } from '../model/preview-sheet.ts';
import { fieldCoverage, requireFieldCoverage, type FieldCoverageInput } from '../model/field-coverage.ts';
import { messagesRosterKey } from '../model/connection-identity.ts';
import { loadContactImport } from '../model/contact-import.ts';
import { stablePeopleReview } from '../model/people-review.ts';
import { importContactCSV } from '../preview/contact-csv.ts';
import { connectionModel, contactSnapshotGraph, RINGS } from '../model/connection-graph.ts';
import { MERGED_INTO_COLUMN, MERGE_ADDED_MAILBOXES_COLUMN } from '../model/sheet-tables.ts';
import { connectionNetwork, sourceIcons } from '../preview/connection-network.ts';
import { validateIncrementalBatch, mergeObservationBatches } from './messages-observations.ts';
import { renderDashboard, renderTriagePage, renderWorkspace, workspaceActivity } from '../preview/contact-dashboard.ts';
import { directTextActivity } from '../preview/direct-text-activity.ts';
import { homePage } from '../preview/workspace-home.ts';
import { autoJoinSummary, linkPeopleFile, prepareLinkPeople } from '../preview/link-people-data.ts';
import { autoJoinSection } from '../preview/auto-join-panel.ts';
import { classify, replayChoice } from '../preview/review-edits.ts';
import { validateMessagesMemberLinks, memberEvidenceDigest } from './messages-member-links.ts';
import { validatePeopleLinks } from './link-files.ts';
import { messagesMemberCandidates, confirmMessagesMemberLinks } from './messages-members.ts';
import { validateParticipantIdentities, correlateParticipantIdentities } from './messages-participant-identities.ts';
import { comparableName } from '../core/identity.ts';
import { planSheetMerge, withMergeCells } from '../sheet/helper-merges.ts';


const now = '2026-11-26T12:00:00.000Z', runA = '2026-11-30T18:00:00.000Z', runB = '2026-12-02T18:00:00.000Z';
const header = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows', 'Household (review)'];
const sheet = (rename: Record<string, string> = {}) => ({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
  spreadsheetId: 'synthetic-sheet', selectedTab: 'Contacts', retrievedAt: now, asOf: now,
  tabs: [{ title: 'Contacts', values: [header, ...[['c-ada', 'Ada Saved', '+12025550100'], ['c-bo', 'Bo Saved', '+12025550102'],
    ['c-cy', 'Cy Saved', null], ['c-di', 'Di Saved', '+12025550104']].map(([id, name, phone]) =>
    [id, rename[id] ?? name, [], [], phone ? [{ label: 'Mobile', value: phone }] : [], [], [], ''])] }] });
const project = (value = sheet()) => projectPreviewSheet(Buffer.from(JSON.stringify(value)), 'private', now);
const mergeFixtureRows = (before: ReturnType<typeof sheet>, ids: [string, string] = ['c-ada', 'c-bo']) => {
  const values = before.tabs[0].values.map(row => row.map(cell => Array.isArray(cell) ? JSON.stringify(cell) : cell));
  const { cells } = planSheetMerge({ sheetId: 1, values, entered: values }, project(before), ids,
    { limit: 20, isBusiness: () => false });
  const after = structuredClone(before);
  after.tabs[0].values = withMergeCells(values, cells, cell => {
    assert.equal(typeof cell.written, 'string');
    return String(cell.written);
  });
  return after;
};

type Conversation = { id: string; kind?: 'direct' | 'group'; phones?: (string | null)[]; names?: string[]; title?: string;
  detailsParticipantCount?: number };
function batch(runId: string, asOf: string, conversations: Conversation[],
  sourceRoute = '/web/u/0/conversations', selectedScope: string | null = null) {
  return { schemaVersion: 1, dataClass: 'private', kind: 'google-messages-incremental-ui-metadata-batch', runId, asOf,
    timeZone: 'UTC', batchIndex: 1, retrievedAt: asOf, sourceRoute, ...(selectedScope === null ? {} : { selectedScope }),
    sourceActionsUsed: 3, stop: null as string | null,
    bodyExtraction: false, spamExclusion: { scope: 'normal-inbox-only', knownSpamExcluded: true, unknownSpamStatusNotInferred: true },
    coverage: { completeness: 'partial', exactNativeTimestamps: false, historicalMembershipVerified: false, sourceEndVerified: false,
      snapshotLocalIdsOnly: true },
    conversations: conversations.map(({ id, kind = 'group', phones = [], names, title, detailsParticipantCount }) => ({
      threadUiId: id, idKind: 'snapshot-local',
      sourcePath: `${sourceRoute}/${id}`, kind, groupName: title ?? null, displayedActivityLabel: 'Fixture label',
      normalInboxObserved: true, spamStatus: 'no-explicit-flag-observed-otherwise-unknown', observedAt: asOf,
      participantMetadata: phones.map((phone, participantIndex) => ({ participantIndex, phone, evidence: 'Fixture details row',
        displayName: undefined as string | undefined,
        isSelf: false as boolean | null | undefined, selfRoleEvidence: 'Fixture non-owner role' as string | undefined,
        identityVerifiedAgainstDirectory: false, observedAt: asOf })),
      observations: [{ messageUiId: `${id}-m`, idKind: 'snapshot-local', dateLabel: 'Yesterday', clockLabel: '9:41 PM',
        outgoingAttribute: null as string | null, observedAt: asOf, timestampEvidence: 'Fixture label only', bodyExtracted: false }],
      ...(detailsParticipantCount === undefined ? {} : { detailsParticipantCount }),
      ...(names ? { memberNames: names } : {}) }))
  };
}
const merge = (...batches: ReturnType<typeof batch>[]) => mergeObservationBatches(batches.map((value, index) =>
  ({ ...validateIncrementalBatch(value, 'private'), inputDigest: String(index).repeat(64) })));
const scope = (runId: string, asOf: string) =>
  JSON.stringify(['capture', runId, asOf]);
const links = (bindings: Record<string, unknown>[], namespace = project().namespace) => validateMessagesMemberLinks({
  schemaVersion: 1, dataClass: 'private', kind: 'owner-confirmed-messages-member-links', confirmedAt: now,
  sheetNamespace: namespace, bindings }, 'private');

test('unique exact participant numbers link observed group members to saved people without direct activity', () => {
  const snapshot = project();
  const observations = merge(batch('run-a', runA, [
    { id: 'direct-ada', kind: 'direct', phones: ['+12025550100'] },
    { id: 'g1', phones: ['+1 (202) 555-0100', '+12025550102', '+12025550199'], names: ['Ada Saved', 'Bo Saved', 'Unknown'] },
    { id: 'g2', phones: ['+12025550104', '+1 202 555 0104'] }]));
  const model = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC' });
  const [ada, bo] = model.nodes;
  assert.deepEqual(model.nodes.map(node => [node.label, node.kind, node.sheetContactKey]),
    [['Ada Saved', 'direct', snapshot.contacts[0].sourceKey], ['Bo Saved', 'group', snapshot.contacts[1].sourceKey]],
    'linked members are the saved directory people; two participants resolving to one contact stay unlinked');
  const g1 = model.chats.find(chat => chat.id === model.textThreadChats.get('g1'));
  assert.deepEqual(ada.chats, [model.textThreadChats.get('direct-ada'), g1.id], 'one saved contact is one Messages person');
  assert.deepEqual([g1.kind, g1.members, g1.unlinkedMembers, g1.label, g1.memberDatesUnknown],
    ['group', [ada.id, bo.id], 1, 'Ada Saved, Bo Saved and 1 other', true]);
  assert.equal(model.chats.find(chat => chat.id === model.textThreadChats.get('g2')).unresolved, true);
  assert.deepEqual(model.messagesGroupMembers, { groups: 2, linkedByPhone: 2, linkedByReview: 0, unlinked: 3, uncounted: 0,
    ambiguous: 2, reviewedBindings: 0, unlinkedReasons: [
      { chatId: g1.id, slot: 'participant:2', reason: 'phone-not-in-directory' },
      ...[0, 1].map(index => ({ chatId: model.textThreadChats.get('g2'), slot: `participant:${index}`, reason: 'duplicate-participant' }))
    ] });
  assert.doesNotMatch(bo.identityNote, /not a direct interaction/);
  assert.equal(bo.lastNote, 'No activity date returned for any shared chat.');
  assert.match(model.groups[0].identityNote, /1 unnamed.*Past membership unknown/);
  const mapped = connectionNetwork([ada, ...model.groups], RINGS, true,
    new Map(), { rosters: new Map([[g1.id, { chat: g1, members: [ada, bo], named: false }]]), icons: sourceIcons });
  assert.deepEqual(mapped.edges.filter(edge => edge.role === 'direct').map(edge => edge.target), [ada.id],
    'group-only members get no direct line');
  const group = mapped.nodes.find(node => node.id === model.groups[0].id).group;
  assert.equal(group.countText, '3 members · 2 members linked, 1 not linked');
  assert.deepEqual(group.countPill, { text: '3', accessibleLabel: 'Group chat, 3 members' });
  const filtered = connectionNetwork([model.groups[0]], RINGS, true, new Map(),
    { rosters: new Map([[g1.id, { chat: g1, members: [ada], named: false }]]), icons: sourceIcons }).nodes[1];
  assert.equal(filtered.group.countText, '3 members · 1 member linked, 1 not linked');
  assert.deepEqual(filtered.group.countPill, group.countPill, 'filtering the roster does not change the saved count');
  const pages = renderWorkspace({ snapshot, observations, suggestions: [] });
  for (const html of Object.values(pages)) assert.doesNotMatch(html, /5550199|555-0199|Unknown<\/option>/, 'unknown numbers stay hidden');
  assert.match(pages.people, /Last contact counts one-to-one chats, every shared group chat and group emails/);
  assert.match(pages.activity, /Ada Saved, Bo Saved and 1 other · members listed<\/option>/);
});

test('phone recovery links a custom group without directory verification or explicit peer roles', () => {
  const value = sheet({ 'c-di': 'Owner Fixture' });
  value.tabs[0].values[3][4] = [{ label: 'Mobile', value: '+12025550103' }];
  value.tabs[0].values.push(['c-shared', 'Other Fixture', [], [], [{ label: 'Mobile', value: '+12025550103' }], [], [], '']);
  const snapshot = project(value);
  const captured = batch('run-a', runA, [
    { id: 'group', title: 'Weekend / Plans', phones: ['+12025550100', '+12025550102', '+12025550104'] },
    { id: 'gaps', title: 'Ada Saved, Bo Saved', phones: ['+12025550103', '+12025550199'] },
    { id: 'name-only', title: 'Book Club', phones: [null, null] },
    { id: 'direct', kind: 'direct', phones: ['+12025550102'] }
  ]);
  for (const conversation of captured.conversations) {
    conversation.participantMetadata.forEach((row, i) => {
      row.isSelf = i === 0 && ['name-only', 'group'].includes(conversation.threadUiId) ? undefined : null;
      row.selfRoleEvidence = undefined;
    });
  }
  captured.conversations[0].participantMetadata[1].displayName = 'Bo Details';
  captured.conversations[2].participantMetadata[0].displayName = 'Cy Saved';
  captured.conversations[2].participantMetadata[1].displayName = 'Ada Saved';
  captured.conversations[0].displayedActivityLabel = 'Nov 25';
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(captured, 'private'),
    originalBytes: Buffer.from(JSON.stringify(captured)), inputDigest: 'a'.repeat(64) }]);
  const selfLinks = Object.assign(new Map<string, string>(), { ownerName: 'owner fixture' });
  const { graph, groupDates, reachOutDisplay, chrome, activityData } =
    workspaceActivity({ snapshot, observations, selfLinks, buildAt: runA, timeZone: 'UTC', suggestions: [] });
  const chat = graph.chats.find(row => row.id === graph.textThreadChats.get('group'));
  assert.deepEqual(chat.members.map(id => graph.nodes.find(node => node.id === id).label), ['Ada Saved', 'Bo Saved']);
  assert.equal(chat.unlinkedMembers, 0);
  assert.equal(chat.membersKnown, undefined);
  assert.equal(chat.memberDatesUnknown, true);
  assert.equal(chat.latest, '2026-11-25');
  const keys = snapshot.contacts.slice(0, 2).map(row => row.sourceKey);
  for (const key of keys) {
    assert.equal(groupDates.get(key)[0].day, chat.latest);
    assert.deepEqual(reachOutDisplay.sharedActivity[key], { day: chat.latest, source: 'Google Messages' });
    assert.equal(reachOutDisplay.directActivity[key], undefined);
    const node = graph.nodes.find(node => node.sheetContactKey === key);
    assert.equal(node.lastActivity, chat.latest);
    assert.notEqual(node.ring, 'unknown');
  }
  const recent = JSON.parse(homePage(snapshot, chrome, activityData, '')
    .match(/<script id="home-recent-data" type="application\/json">([^<]+)<\/script>/)[1]);
  assert.deepEqual(recent, keys.map(key => [key, chat.latest, 'Google Messages']));
  assert.deepEqual([...directTextActivity(snapshot, graph, observations)], []);
  const gaps = graph.chats.find(row => row.id === graph.textThreadChats.get('gaps'));
  const nameOnly = graph.chats.find(row => row.id === graph.textThreadChats.get('name-only'));
  assert.equal(gaps.membersKnown, false, 'a title cannot override a captured phone');
  assert.deepEqual(nameOnly.members, [], 'neither omitted nor null role can link a Details name without a phone');
  assert.deepEqual(graph.messagesGroupMembers.unlinkedReasons, [
    { chatId: gaps.id, slot: 'participant:0', reason: 'ambiguous-phone' },
    { chatId: gaps.id, slot: 'participant:1', reason: 'phone-not-in-directory' }
  ]);
  const input: FieldCoverageInput = { snapshot, bytes: Buffer.from(JSON.stringify(value)), observations, graphMuse: [], museCount: 0,
    gmail: null, gmailNames: null, selfLinks };
  const coverage = fieldCoverage(input, graph);
  requireFieldCoverage(coverage);
  const fields = coverage.sources.find(source => source.source === 'google-messages').fields;
  assert.equal(fields.personName.raw.present, 1, 'a recoverable unknown-role Details name is covered');
  assert.equal(fields.chatParticipants.raw.present, 1, 'ambiguous, unknown and owner numbers do not add coverage requirements');
  const roster = new Map(graph.messagesRoster);
  const thread = observations.threads.find(row => row.threadUiId === 'group');
  const slot = messagesRosterKey(thread.scope, 'group', 'participant:1');
  roster.set(messagesRosterKey(thread.scope, 'group', 'title:1'), roster.get(slot));
  roster.delete(slot);
  const lost = fieldCoverage(input, { ...graph, messagesRoster: roster }).sources.find(source => source.source === 'google-messages').fields;
  assert.deepEqual([lost.personName.lost, lost.chatParticipants.lost], [1, 1], 'title evidence cannot cover a lost Details slot');
  const missingPhoneOnly = new Map(graph.messagesRoster);
  missingPhoneOnly.delete(messagesRosterKey(thread.scope, 'group', 'participant:0'));
  const missing = fieldCoverage(input, { ...graph, messagesRoster: missingPhoneOnly }).sources
    .find(source => source.source === 'google-messages').fields;
  assert.deepEqual([missing.personName.lost, missing.chatParticipants.lost], [0, 1],
    'an omitted-role phone-only slot must survive even when another participant still shows');
});

test('participant-list titles use obvious Sheet identities without guessing a custom or conflicted roster', () => {
  const value = sheet({ 'c-ada': 'Robert Fixture', 'c-bo': 'Spouse Fixture', 'c-di': 'Owner Fixture' });
  value.tabs[0].values.push(['c-cy2', 'Cy Saved', [], [], [], [], [], ''],
    ['c-owner-namesake', 'Me', [], [], [{ label: 'Mobile', value: '+12025550105' }], [], [], '']);
  const snapshot = project(value);
  const captured = batch('run-a', runA, [
    { id: 'names', title: 'Bob Fixture, Spouse Fixture, Owner Fixture, Me', detailsParticipantCount: 4 },
    { id: 'mixed', title: 'Bert Fixture, (202) 555-0102, (202) 555-0104' },
    { id: 'namesake', title: 'Cy Saved, Spouse Fixture' },
    { id: 'custom', title: 'Weekend Plans, Spouse Fixture' },
    { id: 'conflict', title: 'Bob Fixture, Spouse Fixture', phones: ['+12025550100'] },
    { id: 'late-roster', title: 'Bob Fixture, Spouse Fixture' },
    { id: 'changed-title', title: 'Bob Fixture, Spouse Fixture' },
    { id: 'partial-title', title: 'Bob Fixture, Spouse Fixture', detailsParticipantCount: 6 },
    { id: 'late-count', title: 'Bob Fixture, Spouse Fixture' },
    { id: 'conflicting-count', title: 'Bob Fixture, Spouse Fixture', detailsParticipantCount: 2 },
    { id: 'details', phones: ['+12025550104', '+12025550105'] }
  ]);
  captured.conversations[0].displayedActivityLabel = 'Nov 25';
  const [self, peer] = captured.conversations.at(-1).participantMetadata;
  self.isSelf = true;
  self.selfRoleEvidence = 'Fixture explicit owner role';
  self.displayName = peer.displayName = 'Me';
  const observations = merge(captured,
    batch('run-a', runA, [{ id: 'conflict', title: 'Bob Fixture, Spouse Fixture', phones: ['+12025550102'] },
      { id: 'late-roster', title: 'Bob Fixture, Spouse Fixture', names: ['Cy Saved'] },
      { id: 'changed-title', title: 'Weekend Plans' },
      { id: 'late-count', title: 'Bob Fixture, Spouse Fixture', detailsParticipantCount: 6 },
      { id: 'conflicting-count', title: 'Bob Fixture, Spouse Fixture', detailsParticipantCount: 3 }]));
  const selfLinks = Object.assign(new Map<string, string>(), { ownerName: 'owner fixture',
    sameAs: [{ name: 'bert fixture', as: 'robert fixture', label: 'Robert Fixture' }] });
  const model = contactSnapshotGraph({ snapshot, observations, selfLinks, timeZone: 'UTC' });
  const chat = (id: string) => model.chats.find(row => row.id === model.textThreadChats.get(id));
  const labels = (id: string) => chat(id).members.map(id => model.nodes.find(node => node.id === id).label).sort();
  for (const id of ['names', 'mixed']) {
    assert.deepEqual(labels(id), ['Robert Fixture', 'Spouse Fixture']);
    assert.equal(chat(id).membersKnown, undefined);
    assert.equal(chat(id).unlinkedMembers, 0);
  }
  assert.deepEqual(labels('namesake'), ['Spouse Fixture']);
  assert.equal(chat('namesake').unlinkedMembers, null);
  assert.deepEqual(model.messagesGroupMembers.unlinkedReasons,
    [{ chatId: chat('namesake').id, slot: 'title:0', reason: 'namesake' }]);
  for (const id of ['custom', 'conflict', 'late-roster', 'changed-title', 'partial-title', 'late-count', 'conflicting-count']) {
    assert.deepEqual(labels(id), []);
    assert.equal(chat(id).membersKnown, false);
  }
  assert.equal(chat('changed-title').label, 'Bob Fixture, Spouse Fixture', 'keep the original displayed title');
  assert.deepEqual(labels('details'), ['Me'], 'a different person with the owner alias still links by phone');
  const coverage = fieldCoverage({ snapshot, bytes: Buffer.from(JSON.stringify(value)), observations,
    graphMuse: [], museCount: 0, gmail: null, gmailNames: null, selfLinks }, model);
  requireFieldCoverage(coverage);
});

test('a Messages title name rejection survives rebuilding and only separates that title slot', () => {
  const snapshot = project(sheet({ 'c-ada': 'Robert Fixture' }));
  const observations = merge(batch('run-a', runA, [
    { id: 'title', title: 'Bob Fixture, Bo Saved' },
    { id: 'other-title', title: 'Bo Saved, Bob Fixture' },
    { id: 'phone', title: 'Weekend Plans', phones: ['+12025550100'] }
  ]));
  const build = (peopleLinks?: ReturnType<typeof validatePeopleLinks>) =>
    contactSnapshotGraph({ snapshot, observations, peopleLinks, collectLinkEvidence: true });
  const before = build(), robert = snapshot.contacts[0];
  const review: Omit<Parameters<typeof prepareLinkPeople>[0], 'peopleLinks'> = {
    snapshot, observations, selfLinks: null, gmail: null, gmailNames: null,
    googlePhotos: null, mailboxReviewRefs: new Set(), linkReviewEvidence: { contactsInputDigest: snapshot.inputDigest,
      sheetIdentityFingerprint: snapshot.sheet.identityFingerprint, gmailInputDigest: null, reviewEvidenceDigest: 'd'.repeat(64) }
  };
  const data = prepareLinkPeople({ ...review, peopleLinks: null }, before);
  const summary = autoJoinSummary(data, before, snapshot.contacts);
  const { account } = before.messagesTitleNameJoins.find(join => join.chatId === before.textThreadChats.get('title') &&
    join.contactKey === robert.sourceKey);
  const title = data.rows.find(row => row.identity?.accounts[0] === account);
  assert.equal(summary.items.filter(row => row.label === 'Bob Fixture').length, 2);
  const { body } = autoJoinSection(summary);
  assert.match(body, /Not the same: Bob Fixture and Robert Fixture in Bob Fixture, Bo Saved/);
  assert.match(body, /Not the same: Bob Fixture and Robert Fixture in Bo Saved, Bob Fixture/);
  assert.match(body, /Google Messages group: Bo Saved, Bob Fixture/);
  const decision = { person: title.key, contact: robert.sourceKey };
  const edit = { ...decision, kind: 'rejected' as const, scope: data.draftScope };
  assert.equal(classify(data, edit, []), 'apply');
  for (const rows of [[], [{ ...title, legacyKey: title.key }, { ...title, legacyKey: title.key }]]) {
    const unverified = replayChoice(data, before, edit, { ...data, rows });
    assert.equal(classify(data, unverified, []), 'missing-person');
  }
  assert.equal(classify(data, { ...edit, kind: 'confirmed' }, []), 'conflict');
  assert.throws(() => linkPeopleFile(data, [{ ...decision, kind: 'confirmed' }], now), /does not belong/);
  const saved = validatePeopleLinks(linkPeopleFile(data, [{ ...decision, kind: 'rejected' }], now), 'private');
  const active = stablePeopleReview(saved, before, new Map(snapshot.contacts.map(row => [row.sourceKey, row])));
  assert.deepEqual(active.attention, []);
  const peopleLinks = { ...saved, rejections: active.rejections };
  const after = build(peopleLinks);
  const rebuilt = prepareLinkPeople({ ...review, peopleLinks }, after);
  assert.equal(classify(rebuilt, edit, []), 'applied');
  const contact = after.nodes.find(node => node.sheetContactKey === robert.sourceKey);
  assert.deepEqual(contact.chats.slice().sort(), ['other-title', 'phone'].map(id => after.textThreadChats.get(id)).sort());
  assert.deepEqual(after.messagesGroupMembers.unlinkedReasons, [
    { chatId: after.textThreadChats.get('title'), slot: 'title:0', reason: 'name-kept-separate' }
  ]);
});

test('reviewed bindings link exact snapshot-scoped slots; equal opaque IDs from another run stay separate', () => {
  const snapshot = project();
  const observations = merge(batch('run-a', runA, [{ id: 'g1', phones: ['+12025550177'], names: ['Cy old phone', 'Bo'] }]),
    batch('run-b', runB, [{ id: 'g1', phones: ['+12025550177'], names: ['Cy old phone', 'Bo'] }]));
  const candidates = messagesMemberCandidates(snapshot, observations).candidates;
  assert.deepEqual(candidates.map(row => [row.scope, row.threadUiId, row.member]), [
    [scope('run-a', runA), 'g1', 'participant:0'], [scope('run-a', runA), 'g1', 'member-name:0'], [scope('run-a', runA), 'g1', 'member-name:1'],
    [scope('run-b', runB), 'g1', 'participant:0'], [scope('run-b', runB), 'g1', 'member-name:0'], [scope('run-b', runB), 'g1', 'member-name:1']]);
  const memberLinks = links([
    { scope: scope('run-a', runA), threadUiId: 'g1', member: 'participant:0', evidenceDigest: memberEvidenceDigest(['+1 202 555 0177']),
      contactId: 'c-cy', contactName: 'Cy Saved' },
    { scope: scope('run-a', runA), threadUiId: 'g1', member: 'member-name:1', memberName: 'Bo', contactId: 'c-bo', contactName: 'Bo Saved' }]);
  const model = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC', memberLinks });
  assert.deepEqual(model.nodes.map(node => [node.label, node.kind, node.sheetContactKey]),
    [['Cy Saved', 'group', snapshot.contacts[2].sourceKey], ['Bo Saved', 'group', snapshot.contacts[1].sourceKey],
      ['Cy old phone', 'group', undefined], ['Bo', 'group', undefined]]);
  assert.match(model.nodes[0].identityNote, /You reviewed this observed Messages group member/);
  const [a, b] = ['g1@capture-1', 'g1@capture-2'].map(id => model.chats.find(chat => chat.id === model.textThreadChats.get(id)));
  const members = (chat: typeof a) => chat.members.map(id => model.nodes.find(node => node.id === id).label);
  assert.deepEqual(members(a), ['Cy Saved', 'Bo Saved', 'Cy old phone'], 'a reviewed roster slot shows its saved contact');
  assert.deepEqual(members(b), ['Cy old phone', 'Bo'], 'the other run keeps its own roster without inheriting reviewed links');
  assert.equal(a.members[2], b.members[0], 'the shared name joins without inheriting a reviewed phone binding');
  assert.equal(model.messagesGroupMembers.linkedByReview, 2);
  const muse = [{ source: 'messenger' as const, retrievedAt: runA, records: [{ chatType: 'direct', reportedChatId: 'm1',
    participants: [{ name: 'Cy Chat', id: null as string | null }], reportedLatestSentAt: null as string | null }] }];
  const peopleLinks = { people: [{ displayName: 'Cy Saved', members: [{ source: 'google-contacts' as const, sourceKey: snapshot.contacts[2].sourceKey },
    { source: 'messenger' as const, reportedChatId: 'm1', participantIndex: 0, participantName: 'Cy Chat' }] }] };
  const joined = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC', memberLinks, muse, peopleLinks });
  assert.deepEqual(joined.nodes.filter(node => node.sheetContactKey === snapshot.contacts[2].sourceKey).map(node => node.platforms),
    [['messenger', 'messages']], 'a reviewed member joins the people-link anchor of the same Sheet contact');
});

test('triage ranks dated direct texts without assigning historical dates to current-only group members', () => {
  const snapshot = project();
  // Di (alphabetically last) has two linked direct conversations in run-a, one recaptured in run-b; Ada one; Bo appears only
  // in a group; Cy has no number.
  const observations = merge(batch('run-a', runA, [{ id: 'direct-ada', kind: 'direct', phones: ['+12025550100'] },
    { id: 'direct-di', kind: 'direct', phones: ['+12025550104'] }, { id: 'direct-di2', kind: 'direct', phones: ['+12025550104'] },
    { id: 'g1', phones: ['+12025550100', '+12025550102', '+12025550104'], names: ['Ada', 'Bo', 'Di'] }]),
  batch('run-b', runB, [{ id: 'direct-di', kind: 'direct', phones: ['+12025550104'] },
    { id: 'g1', phones: ['+12025550100', '+12025550102', '+12025550104'], names: ['Ada', 'Bo', 'Di'] }]));
  const model = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC' });
  const activity = directTextActivity(snapshot, model, observations);
  assert.deepEqual([...activity].sort(), [['c-ada', { count: 1, separateSources: false }], ['c-di', { count: 2, separateSources: true }]],
    'keyed by stable Sheet Contact ID; a recaptured snapshot-local conversation is never added twice; group-only Bo and ' +
    'unlinked Cy stay unknown rather than zero');
  const renderActivity = (input: typeof observations) => {
    const data = JSON.parse(renderTriagePage({ snapshot, observations: input })
      .match(/<script id="friendship-tag-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
    return data.contacts.map((contact: { id: string; activity: { day: string; days: number; group: boolean } | null }) =>
      [contact.id, contact.activity?.day ?? null, contact.activity?.days ?? null, contact.activity?.group ?? null]);
  };
  assert.deepEqual(renderActivity(observations), ['c-ada', 'c-bo', 'c-cy', 'c-di'].map(id => [id, null, null, null]));
  const dated = { ...observations, messages: observations.messages.map(message => ({
    ...message, requestedWindowMembership: 'inferred-inside' as const,
    inferredLocalDate: message.threadUiId.startsWith('direct-di2') ? '2026-11-28' : '2026-11-29'
  })) };
  assert.deepEqual(renderActivity(dated), [
    ['c-di', '2026-11-29', 2, false], ['c-ada', '2026-11-29', 1, false],
    ['c-bo', null, null, null], ['c-cy', null, null, null]
  ]);
  assert.equal(connectionModel({ observations: dated, contacts: snapshot.contacts, timeZone: 'UTC' })
    .chats.find(chat => chat.kind === 'group').latest, '2026-11-29', 'the group itself retains its observed date');
  assert.equal(directTextActivity(snapshot, model, null), null, 'no saved Messages observations means no ranking');
  // Separately kept snapshot lineages may overlap: repeated IDs count once and only the larger lineage counts, as a floor.
  const chat = model.textThreadChats.get('direct-ada@capture-1');
  const lineages = { sourceGroups: [{ threadSuffix: '@source-1' }, { threadSuffix: '@source-2' }] as never,
    messages: [['t@source-1', 'm1'], ['t@source-1', 'm1'], ['t@source-1', 'm2'], ['t@source-2', 'm1'], ['g@source-1', 'm9']]
      .map(([threadUiId, messageUiId]) => ({ threadUiId, messageUiId })) as never };
  const threads = new Map([['t@source-1', chat], ['t@source-2', chat], ['g@source-1', model.textThreadChats.get('g1@capture-1')]]);
  assert.deepEqual(directTextActivity(snapshot, { ...model, textThreadChats: threads }, lineages).get('c-ada'),
    { count: 2, separateSources: true });
});

test('ambiguous or stale reviewed Messages member bindings fail closed', () => {
  const snapshot = project();
  const observations = merge(batch('run-a', runA, [{ id: 'g1', phones: ['+12025550100', '+12025550177'], names: ['Ada', 'Zed'] }]));
  const slot = (member: string, extra: Record<string, unknown>) => ({ scope: scope('run-a', runA), threadUiId: 'g1', member, ...extra });
  const participant = (index: number, phone: string, contactId: string, contactName: string) =>
    slot(`participant:${index}`, { evidenceDigest: memberEvidenceDigest([phone]), contactId, contactName });
  const build = (bindings: Record<string, unknown>[], contacts = snapshot.contacts) =>
    () => connectionModel({ observations, contacts, timeZone: 'UTC', memberLinks: links(bindings) });
  assert.doesNotThrow(build([participant(1, '+12025550177', 'c-cy', 'Cy Saved')]));
  assert.throws(build([participant(1, '+12025550177', 'c-ada', 'Ada Saved')]), /two group participants/);
  assert.throws(build([participant(0, '+12025550100', 'c-bo', 'Bo Saved')]), /conflicts with exact saved-contact number/);
  assert.throws(build([slot('member-name:0', { memberName: 'Ada', contactId: 'c-cy', contactName: 'Cy Saved' }),
    slot('member-name:1', { memberName: 'Zed', contactId: 'c-cy', contactName: 'Cy Saved' })]), /two displayed group members/);
  assert.throws(build([participant(1, '+12025550178', 'c-cy', 'Cy Saved')]), /no longer matches its captured group participant/);
  assert.throws(build([slot('member-name:1', { memberName: 'Zee', contactId: 'c-cy', contactName: 'Cy Saved' })]),
    /no longer matches its displayed group member name/);
  assert.throws(build([participant(1, '+12025550177', 'c-cy', 'Cy Saved')], project(sheet({ 'c-cy': 'Cy Renamed' })).contacts),
    /no longer matches its selected Sheet contact/);
  assert.throws(build([participant(1, '+12025550177', 'c-missing', 'Cy Saved')]), /no longer matches its selected Sheet contact/);
  assert.throws(build([{ ...participant(1, '+12025550177', 'c-cy', 'Cy Saved'), scope: scope('run-b', runB) }]),
    /no retained group conversation/, 'the same opaque thread ID from another run is never matched');
  assert.throws(() => links([participant(1, '+12025550177', 'c-cy', 'Cy Saved'), participant(1, '+12025550177', 'c-bo', 'Bo Saved')]),
    /at most one reviewed contact/);
  assert.throws(() => links([slot('participant:1', { memberName: 'Zed', contactId: 'c-cy', contactName: 'Cy Saved' })]), /pin/);
});

test('Sheet merge holds colliding Messages roster links without changing the original decisions', t => {
  const captured = batch('run-a', runA, [{ id: 'g1', names: ['First Fixture', 'Second Fixture'] }]);
  const observations = merge(captured);
  const bindings = [['First Fixture', 'c-ada', 'Ada Saved'], ['Second Fixture', 'c-bo', 'Bo Saved']]
    .map(([memberName, contactId, contactName], index) => ({ scope: scope('run-a', runA), threadUiId: 'g1',
      member: `member-name:${index}`, memberName, contactId, contactName }));
  const memberLinks = links(bindings);
  const graph = (snapshot: ReturnType<typeof project>) => contactSnapshotGraph({ snapshot, observations, memberLinks });
  const value = sheet(), rows = value.tabs[0].values;
  rows[0] = [...rows[0], MERGED_INTO_COLUMN];
  rows[1][4] = ['+12025550100', '+12025550102'].map(value => ({ label: 'Mobile', value }));
  rows[2].push('c-ada');
  const held = graph(project(value)).messagesGroupMembers;
  assert.deepEqual([held.linkedByReview, held.reviewedBindings], [0, 0]);
  assert.equal(graph(project()).messagesGroupMembers.linkedByReview, 2);
  const folder = tempFolder(t, 'messages-merged-roster-');
  const save = (name: string, data: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const output = path.join(folder, 'output');
  fs.mkdirSync(output);
  const imported = loadContactImport({ output, sheetFile: save('after.json', value), reviewedSheetFile: save('before.json', sheet()),
    observationsFile: save('batch.json', captured), messagesMemberLinksFile: save('links.json', {
      schemaVersion: 1, dataClass: 'private', kind: 'owner-confirmed-messages-member-links', confirmedAt: now,
      sheetNamespace: project().namespace, bindings
    }) });
  assert.equal(imported.sheetReviewReceipt.carried, 0);
  assert.deepEqual(imported.sheetReviewReceipt.needsAttention.map(item => item.label), ['Ada Saved', 'Bo Saved']);
  assert.equal(imported.memberLinks.bindings.length, 2);
  assert.equal(contactSnapshotGraph(imported).messagesGroupMembers.linkedByReview, 0);
  const invalid = links(bindings.map(binding => ({ ...binding, contactId: 'c-ada', contactName: 'Ada Saved' })));
  assert.throws(() => contactSnapshotGraph({ snapshot: project(value), observations, memberLinks: invalid }), /two displayed group members/);
});

test('Sheet merge holds otherwise valid Messages approvals targeting the newly resolved owner until Undo', () => {
  const phone = '+12025550177';
  const observations = merge(batch('run-a', runA, [
    { id: 'displayed', names: ['Fixture Follower'] }, { id: 'captured', phones: [phone] }, { id: 'direct', kind: 'direct' }
  ]));
  const participantIdentities = identities(observations, sidecar('run-a', runA, [{ thread: 'direct', name: 'Fixture Direct' }]));
  const captured = observations.threads.find(thread => thread.sourceThreadUiId === 'captured').participants[0];
  const target = { scope: scope('run-a', runA), contactId: 'c-ada', contactName: 'Ada Saved' };
  const bindings = [
    { ...target, threadUiId: 'displayed', member: 'member-name:0', memberName: 'Fixture Follower' },
    { ...target, threadUiId: 'captured', member: captured.key, evidenceDigest: memberEvidenceDigest(captured.phones) },
    { ...target, threadUiId: 'direct', member: 'details-name:0', evidenceDigest: participantIdentities.entries[0].evidenceDigest }
  ];
  const value = sheet(), rows = value.tabs[0].values, ownerEmail = 'owner@example.invalid';
  rows[1][3] = ['one@example.invalid', 'two@example.invalid'].map(value => ({ label: 'Home', value }));
  rows[2][3] = [{ label: 'Home', value: ownerEmail }];
  const memberLinks = links(bindings);
  const merged = mergeFixtureRows(value), before = project(value), after = project(merged);
  assert.ok(after.contacts[0].addresses.some(address => address.value === ownerEmail));
  for (const owner of [{ ownerName: 'bo saved' }, { ownerAddresses: [ownerEmail] }]) {
    const selfLinks = Object.assign(new Map(), owner);
    const build = (snapshot: typeof before, saved = memberLinks) =>
      contactSnapshotGraph({ snapshot, observations, selfLinks, memberLinks: saved, participantIdentities });
    const approved = (snapshot: typeof before) => {
      const model = build(snapshot);
      return [model.messagesGroupMembers.linkedByReview, model.messagesDirectIdentities.linkedByReview];
    };
    assert.deepEqual(approved(before), [2, 1]);
    assert.deepEqual(approved(after), [0, 0]);
    assert.deepEqual(sheetMemberBindings(after, memberLinks, observations, { selfLinks, participantIdentities }).held,
      memberLinks.bindings);
    assert.throws(() => build(after, links([{ ...bindings[2], evidenceDigest: '0'.repeat(64) }])), /correlated Details-name evidence/);
    assert.deepEqual(approved(before), [2, 1]);
  }
  const selfLinks = Object.assign(new Map(), { ownerAddresses: [ownerEmail] });
  const held = (value: typeof merged) => sheetMemberBindings(project(value), memberLinks, observations,
    { selfLinks, participantIdentities }).held;
  const legacy = structuredClone(merged);
  const column = legacy.tabs[0].values[0].indexOf(MERGE_ADDED_MAILBOXES_COLUMN);
  for (const row of legacy.tabs[0].values) row.splice(column, 1);
  assert.deepEqual(held(legacy), memberLinks.bindings);
  rows[3][3] = ['three', 'four', 'five', 'six', 'seven'].map(key => ({ label: 'Home', value: `${key}@example.invalid` }));
  assert.deepEqual(held(mergeFixtureRows(mergeFixtureRows(value), ['c-ada', 'c-cy'])), memberLinks.bindings,
    'the original survivor keeps its pre-merge non-owner evidence when it becomes an alias');
  rows[1][3] = [{ label: 'Home', value: ownerEmail.toUpperCase() }, { label: 'Other', value: 'one@example.invalid' }];
  const shared = mergeFixtureRows(value);
  assert.deepEqual(held(shared), [], 'a mailbox already on the survivor is not newly inherited');
  assert.throws(() => contactSnapshotGraph({ snapshot: project(shared), observations, memberLinks, selfLinks, participantIdentities }),
    /no longer matches its selected Sheet contact/);
});

test('Sheet merges preserve a hidden Messages phone link across formats, chains and Undo', () => {
  const value = sheet();
  value.tabs[0].values[2][4] = [{ label: 'Mobile', value: '(202) 555-0102' }];
  value.tabs[0].values[3][3] = ['one', 'two', 'three'].map(key => ({ label: 'Home', value: `${key}@example.invalid` }));
  value.tabs[0].values[3][4] = [{ label: 'Mobile', value: '+12025550103' }];
  const observations = merge(batch('run-a', runA, [
    { id: 'former', kind: 'direct', phones: ['+12025550102'] },
    { id: 'other-survivor', kind: 'direct', phones: ['+12025550103'] },
    { id: 'survivor', kind: 'direct', phones: ['+12025550100'] },
    { id: 'other-former', kind: 'direct', phones: ['+12025550104'] }
  ]));
  const selfLinks = Object.assign(new Map(), { hiddenNames: ['bo saved'] });
  const build = (sheet: typeof value) => contactSnapshotGraph({ snapshot: project(sheet), observations, selfLinks });
  const before = build(value);
  assert.deepEqual(before.nodes.map(node => [node.label, !!node.hidden]),
    [['Bo Saved', true], ['Cy Saved', false], ['Ada Saved', false], ['Di Saved', false]]);
  const first = mergeFixtureRows(value);
  const after = build(mergeFixtureRows(first, ['c-cy', 'c-di']));
  assert.deepEqual(after.nodes.map(node => [node.label, !!node.hidden, node.chats.length]), [['Ada Saved', true, 2], ['Cy Saved', false, 2]]);
  const chained = build(mergeFixtureRows(first, ['c-cy', 'c-ada']));
  assert.deepEqual(chained.nodes.map(node => [node.label, !!node.hidden, node.chats.length]),
    [['Cy Saved', true, 3], ['Di Saved', false, 1]]);
  assert.deepEqual(build(first).nodes.map(node => [node.label, !!node.hidden]), [['Ada Saved', true], ['Cy Saved', false], ['Di Saved', false]]);
  assert.deepEqual(build(value).nodes, before.nodes);
});

test('Sheet merge preserves reviewed captured participants when their slots become ambiguous', () => {
  const phone = '+12025550177', boPhone = '+12025550102';
  const observations = merge(batch('run-a', runA, [{ id: 'g1', phones: [phone, boPhone] }]));
  const ada = { scope: scope('run-a', runA), threadUiId: 'g1', member: 'participant:0',
    evidenceDigest: memberEvidenceDigest([phone]), contactId: 'c-ada', contactName: 'Ada Saved' };
  const bo = { ...ada, member: 'participant:1', evidenceDigest: memberEvidenceDigest([boPhone]),
    contactId: 'c-bo', contactName: 'Bo Saved' };
  const value = sheet(), rows = value.tabs[0].values;
  rows[0] = [...rows[0], MERGED_INTO_COLUMN];
  rows[1][4] = ['+12025550100', boPhone].map(value => ({ label: 'Mobile', value }));
  rows[2].push('c-ada');
  for (const bindings of [[ada], [ada, bo]]) {
    const memberLinks = links(bindings);
    const graph = (snapshot: ReturnType<typeof project>) => contactSnapshotGraph({ snapshot, observations, memberLinks });
    const held = graph(project(value)).messagesGroupMembers;
    assert.deepEqual([held.linkedByReview, held.linkedByPhone, held.reviewedBindings], [0, 1, 0]);
    assert.equal(graph(project()).messagesGroupMembers.linkedByReview, bindings.length);
  }
});

test('Sheet merge distinguishes separate roster slots from corroborating displayed and captured names', () => {
  const captured = batch('run-a', runA, [{ id: 'g1', phones: ['+12025550102'], names: ['First Fixture', 'Second Fixture'] }]);
  const group = captured.conversations[0];
  const participant = { ...group.participantMetadata[0], displayName: 'Second Fixture' };
  const observations = merge({ ...captured, conversations: [{ ...group, participantMetadata: [participant] }] });
  const value = mergeFixtureRows(sheet());
  const snapshot = project(value);
  for (const corroborates of [false, true]) {
    const scopeKey = scope('run-a', runA);
    const memberLinks = links([{ scope: scopeKey, threadUiId: 'g1', member: `member-name:${corroborates ? 1 : 0}`,
      memberName: corroborates ? 'Second Fixture' : 'First Fixture', contactId: corroborates ? 'c-bo' : 'c-ada',
      contactName: corroborates ? 'Bo Saved' : 'Ada Saved' }]);
    const graph = contactSnapshotGraph({ snapshot, observations, memberLinks });
    assert.equal(graph.messagesGroupMembers.reviewedBindings, Number(corroborates));
    const [first, second, detail] = ['member-name:0', 'member-name:1', 'participant:0'].map(slot =>
      graph.messagesRoster.get(messagesRosterKey(scopeKey, 'g1', slot)).nodeId);
    assert.notEqual(first, second);
    assert.equal(second, detail);
    const coverage = fieldCoverage({ snapshot, bytes: Buffer.from(JSON.stringify(value)), observations,
      graphMuse: [], museCount: 0, gmail: null, gmailNames: null, selfLinks: null }, graph);
    assert.equal(coverage.sources.find(source => source.source === 'sheet')?.fields.personName.raw.present, 3);
    requireFieldCoverage(coverage);
  }
});

test('Sheet merge retains the original reviewed slot when its previously shared phone becomes exact', t => {
  const phone = '+12025550102', before = sheet();
  before.tabs[0].values[1][4] = [{ label: 'Mobile', value: phone }];
  const value = structuredClone(before), rows = value.tabs[0].values;
  rows[0] = [...rows[0], MERGED_INTO_COLUMN];
  rows[2].push('c-ada');
  const captured = batch('run-a', runA, [{ id: 'g1', phones: [phone] }]);
  const bindings = [{ scope: scope('run-a', runA), threadUiId: 'g1', member: 'participant:0',
    evidenceDigest: memberEvidenceDigest([phone]), contactId: 'c-cy', contactName: 'Cy Saved' }];
  const observations = merge(captured), memberLinks = links(bindings);
  assert.equal(contactSnapshotGraph({ snapshot: project(before), observations, memberLinks }).messagesGroupMembers.linkedByReview, 1);
  assert.equal(contactSnapshotGraph({ snapshot: project(value), observations, memberLinks }).messagesGroupMembers.linkedByPhone, 1);
  const folder = tempFolder(t, 'messages-merged-phone-');
  const save = (name: string, data: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const output = path.join(folder, 'output');
  fs.mkdirSync(output);
  const sheetFile = save('after.json', value), reviewedSheetFile = save('before.json', before);
  const options = { output, observationsFile: save('batch.json', captured), messagesMemberLinksFile: save('links.json', {
    schemaVersion: 1, dataClass: 'private', kind: 'owner-confirmed-messages-member-links', confirmedAt: now,
    sheetNamespace: project().namespace, bindings
  }) };
  const imported = loadContactImport({ ...options, sheetFile, reviewedSheetFile });
  assert.equal(imported.sheetReviewReceipt.carried, 0);
  assert.deepEqual(imported.sheetReviewReceipt.needsAttention, [{ kind: 'Messages binding', label: 'Cy Saved' }]);
  assert.deepEqual(imported.memberLinks.bindings, memberLinks.bindings);
  const restored = loadContactImport({ ...options, sheetFile: reviewedSheetFile, reviewedSheetFile: sheetFile });
  assert.equal(restored.sheetReviewReceipt.carried, 1);
  assert.equal(contactSnapshotGraph(restored).messagesGroupMembers.linkedByReview, 1);
});

test('Sheet merge does not conflate same-name roster slots backed by different or shared phone evidence', () => {
  const phone = '+12025550102', name = 'Same Fixture', scopeKey = scope('run-a', runA);
  const capture = batch('run-a', runA, [{ id: 'g1', phones: [phone], names: [name] }]);
  const group = capture.conversations[0];
  const participantMetadata = [{ ...group.participantMetadata[0], displayName: name }];
  const observations = merge({ ...capture, conversations: [{ ...group, participantMetadata }] });
  for (const scenario of ['different row', 'exclusive alias', 'shared phone', 'pinned shared phone'] as const) {
    const before = sheet({ 'c-ada': name, 'c-bo': name });
    const pinned = scenario === 'pinned shared phone', corroborates = pinned || scenario === 'exclusive alias';
    const methods = ['+12025550100', phone].map(value => ({ label: 'Mobile', value }));
    if (scenario === 'shared phone' || pinned) before.tabs[0].values[1][4] = methods;
    const after = mergeFixtureRows(before);
    const bindings: Record<string, unknown>[] = [{ scope: scopeKey, threadUiId: 'g1', member: 'member-name:0', memberName: name,
      contactId: scenario === 'different row' ? 'c-ada' : 'c-bo', contactName: name }];
    if (pinned) bindings.push({ scope: scopeKey, threadUiId: 'g1', member: 'participant:0',
      evidenceDigest: memberEvidenceDigest([phone]), contactId: 'c-bo', contactName: name });
    const memberLinks = links(bindings);
    const graph = (value: typeof before) => contactSnapshotGraph({ snapshot: project(value), observations, memberLinks });
    const check = (value: typeof before, reviewed: boolean) => {
      const model = graph(value);
      const [displayed, captured] = ['member-name:0', 'participant:0'].map(slot =>
        model.messagesRoster.get(messagesRosterKey(scopeKey, 'g1', slot)).nodeId);
      assert.equal(displayed === captured, corroborates, scenario);
      assert.equal(model.messagesGroupMembers.reviewedBindings, reviewed ? bindings.length : 0, scenario);
    };
    check(before, true);
    check(after, corroborates);
    check(before, true);
  }
});

test('Sheet merge distinguishes phone-only roster collisions from corroborating reviews', () => {
  const phone = '+12025550102', scopeKey = scope('run-a', runA), before = sheet();
  const observations = merge(batch('run-a', runA, [{ id: 'g1', phones: [phone], names: ['Displayed Fixture'] }]));
  const snapshot = project(mergeFixtureRows(before));
  const detail = { scope: scopeKey, threadUiId: 'g1', member: 'participant:0', evidenceDigest: memberEvidenceDigest([phone]),
    contactId: 'c-bo', contactName: 'Bo Saved' };
  for (const corroborates of [false, true]) {
    const displayed = { scope: scopeKey, threadUiId: 'g1', member: 'member-name:0', memberName: 'Displayed Fixture',
      contactId: corroborates ? detail.contactId : 'c-ada', contactName: corroborates ? detail.contactName : 'Ada Saved' };
    for (const bindings of [[displayed], [displayed, detail]]) {
      const memberLinks = links(bindings), prior = project(before);
      const graph = (value: typeof snapshot) => contactSnapshotGraph({ snapshot: value, observations, memberLinks });
      assert.equal(graph(prior).messagesGroupMembers.reviewedBindings, bindings.length);
      const projected = sheetMemberBindings(snapshot, memberLinks, observations, {});
      assert.deepEqual(projected.held, corroborates ? [] : memberLinks.bindings);
      assert.deepEqual(projected.bindings.map(binding => binding.contactId), corroborates ? bindings.map(() => 'c-ada') : []);
      const merged = graph(snapshot);
      assert.equal(merged.messagesGroupMembers.reviewedBindings, corroborates ? bindings.length : 0);
      assert.equal(merged.messagesGroupMembers.linkedByPhone, corroborates && bindings.length === 2 ? 0 : 1);
      const displayedId = merged.messagesRoster.get(messagesRosterKey(scopeKey, 'g1', displayed.member)).nodeId;
      assert.equal(merged.nodes.find(node => node.id === displayedId)?.sheetContactKey === snapshot.contacts[0].sourceKey,
        corroborates);
      assert.equal(graph(prior).messagesGroupMembers.reviewedBindings, bindings.length);
    }
  }
});

test('offline review path writes candidates, saves owner bindings and rebuilds with retained originals', async t => {
  const folder = tempFolder(t, 'messages-members-'), sheetFile = path.join(folder, 'sheet.json');
  const observationsFile = path.join(folder, 'batch.json'), csvFile = path.join(folder, 'contacts.csv');
  fs.writeFileSync(sheetFile, JSON.stringify(sheet()));
  fs.writeFileSync(observationsFile, JSON.stringify(batch('run-a', runA, [{ id: 'g1', phones: ['+12025550102', '+12025550177'] }])));
  fs.writeFileSync(csvFile, 'Name,Phone 1 - Value\nCy Saved,+12025550188\n');
  const first = path.join(folder, 'first'), second = path.join(folder, 'second'), linksFile = path.join(folder, 'member-links.json');
  fs.mkdirSync(first); fs.mkdirSync(second);
  importContactCSV({ sheetFile, observationsFile: [observationsFile], output: first });
  const candidatesFile = path.join(first, 'preview', 'messages-member-candidates.json');
  const candidates = JSON.parse(fs.readFileSync(candidatesFile, 'utf8')).candidates;
  assert.deepEqual(candidates.map((row: { member: string; exactNumberContactId: string | null }) => [row.member, row.exactNumberContactId]),
    [['participant:0', 'c-bo'], ['participant:1', null]], 'only existing exact links are shown; no contact is proposed');
  assert.throws(() => confirmMessagesMemberLinks(candidatesFile, '2=c-unknown', linksFile), /one named Sheet contact/);
  assert.throws(() => confirmMessagesMemberLinks(candidatesFile, '1=c-cy;2=c-cy', linksFile), /two members of the same group/);
  assert.equal(confirmMessagesMemberLinks(candidatesFile, '2=c-cy', linksFile).bindings, 1);
  importContactCSV({ sheetFile, observationsFile: [observationsFile], output: second, messagesMemberLinksFile: linksFile });
  const preview = path.join(second, 'preview');
  const report = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.deepEqual([report.observations.groupMembers.linkedByPhone, report.observations.groupMembers.linkedByReview,
    report.observations.groupMembers.unlinked, report.ownerConfirmedMessagesMembers.bindings], [1, 1, 0, 1]);
  assert.deepEqual(fs.readFileSync(path.join(preview, 'messages-member-links.original.json')), fs.readFileSync(linksFile));
  const rebuilt = (name: string, next: ReturnType<typeof sheet>, members = linksFile) => {
    const fresh = path.join(folder, `${name}.json`), output = path.join(folder, name);
    fs.writeFileSync(fresh, JSON.stringify(next)); fs.mkdirSync(output);
    importContactCSV({ sheetFile: fresh, reviewedSheetFile: sheetFile, observationsFile: [observationsFile],
      output, messagesMemberLinksFile: members });
    return JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));
  };
  const corroborated = sheet();
  corroborated.tabs[0].values[3][4] = [{ label: 'Mobile', value: '+12025550177' }];
  assert.equal(rebuilt('corroborated', corroborated).ownerConfirmedMessagesMembers.bindings, 1);
  const conflicting = sheet();
  conflicting.tabs[0].values[2][4] = [];
  conflicting.tabs[0].values[3][4] = [{ label: 'Mobile', value: '+12025550102' }];
  assert.deepEqual(rebuilt('conflicting', conflicting).automaticSheetReview.needsAttention,
    [{ kind: 'Messages binding', label: 'Cy Saved' }]);
  const currentSheet = path.join(folder, 'conflicting.json');
  const mixed = path.join(folder, 'mixed'), peopleLinksFile = path.join(folder, 'current-people-links.json');
  fs.mkdirSync(mixed);
  const currentOptions = { sheetFile: currentSheet, observationsFile, output: mixed };
  const pinned = loadContactImport({ ...currentOptions, messagesMemberLinksFile: linksFile }).linkReviewEvidence;
  fs.writeFileSync(peopleLinksFile, JSON.stringify({ schemaVersion: 3, dataClass: 'private', kind: 'owner-confirmed-people-links',
    confirmedAt: now, inputs: pinned, people: [], rejections: [] }));
  importContactCSV({ ...currentOptions, reviewedSheetFile: sheetFile, messagesMemberLinksFile: linksFile, peopleLinksFile });
  const repinned = path.join(mixed, 'preview', 'people-links.json');
  const reused = path.join(folder, 'reused');
  fs.mkdirSync(reused);
  assert.doesNotThrow(() => importContactCSV({ ...currentOptions, output: reused, peopleLinksFile: repinned }));
  const staleFile = path.join(folder, 'stale-members.json');
  const stale = JSON.parse(fs.readFileSync(linksFile, 'utf8'));
  stale.bindings[0].evidenceDigest = 'f'.repeat(64);
  fs.writeFileSync(staleFile, JSON.stringify(stale));
  assert.throws(() => rebuilt('stale', sheet({ 'c-cy': 'Cy Renamed' }), staleFile), /captured group participant/);
  const csvOut = path.join(folder, 'csv');
  fs.mkdirSync(csvOut);
  assert.throws(() => importContactCSV({ input: csvFile, observationsFile: [observationsFile], output: csvOut,
    messagesMemberLinksFile: linksFile }), /need a selected Sheet/);
  const other = path.join(folder, 'other-sheet.json');
  fs.writeFileSync(other, JSON.stringify({ ...sheet(), spreadsheetId: 'another-synthetic-sheet' }));
  assert.throws(() => importContactCSV({ sheetFile: other, observationsFile: [observationsFile], output: csvOut,
    messagesMemberLinksFile: linksFile }), /different selected Sheet/);
  assert.deepEqual(fs.readdirSync(csvOut), [], 'failed rebuilds publish nothing');
});

test('a Sheet refresh holds a saved People link when its contact gains the captured owner phone', t => {
  const folder = tempFolder(t, 'messages-owner-phone-review-');
  const output = path.join(folder, 'output');
  fs.mkdirSync(output);
  const save = (name: string, data: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const before = sheet();
  const capture = batch('run-a', runA, [{ id: 'owner', phones: ['202-555-0199'] }]);
  const owner = capture.conversations[0].participantMetadata[0];
  owner.isSelf = true;
  owner.selfRoleEvidence = 'Fixture owner role';
  const gmailFile = save('gmail.json', { dataClass: 'private', source: 'email', account: 'owner@example.invalid',
    retrievedAt: now, asOf: now, coverage: { start: now, end: now, completeness: 'partial', basis: 'Synthetic fixture' },
    observations: [{ timestamp: now, direction: 'sent', from: 'owner@example.invalid', to: ['cy@example.invalid'], cc: [] }] });
  const reviewedSheetFile = save('before.json', before);
  const options = { output, gmailFile, observationsFile: save('capture.json', capture) };
  const prior = loadContactImport({ ...options, sheetFile: reviewedSheetFile });
  const contact = prior.snapshot.contacts.find(row => row.id === 'c-cy');
  assert.ok(contact);
  const peopleLinksFile = save('people-links.json', { schemaVersion: 3, dataClass: 'private',
    kind: 'owner-confirmed-people-links', confirmedAt: now, inputs: prior.linkReviewEvidence, rejections: [],
    people: [{ displayName: contact.displayName, members: [{ source: 'google-contacts', sourceKey: contact.sourceKey },
      { source: 'gmail', address: 'cy@example.invalid' }] }] });
  const after = structuredClone(before);
  after.tabs[0].values[3][4] = [{ label: 'Mobile', value: '+12025550199' }];
  const imported = loadContactImport({ ...options, sheetFile: save('after.json', after), reviewedSheetFile, peopleLinksFile });
  assert.deepEqual(imported.sheetReviewReceipt.needsAttention, [{ kind: 'People link', label: 'Cy Saved' }]);
  assert.deepEqual(imported.peopleLinks.people, []);
  assert.doesNotThrow(() => contactSnapshotGraph(imported));
});

test('saved People links hold a source account that matches the captured owner phone', t => {
  const folder = tempFolder(t, 'messages-owner-phone-source-');
  const output = path.join(folder, 'output');
  fs.mkdirSync(output);
  const save = (name: string, data: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const capture = batch('run-a', runA, [{ id: 'owner', phones: ['202-555-0199'] }]);
  const owner = capture.conversations[0].participantMetadata[0];
  owner.isSelf = true;
  owner.selfRoleEvidence = 'Fixture owner role';
  const participants = ['+12025550199', 'Owner Account Alias', 'Peer Fixture'];
  const muse = { schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    source: 'messenger', retrievedAt: now, requestedPeriod: 'Synthetic period', coverage: 'partial', gaps: ['Synthetic gap'],
    records: participants.map((name, index) => ({ chatType: 'one_to_one', reportedChatId: `fixture-${index}`,
      participants: [{ id: index === 2 ? '41001' : '41000', name }], reportedLatestSentAt: now, nativeEvidenceVerified: false })) };
  const museFile = save('muse.json', muse);
  const options = { output, sheetFile: save('sheet.json', sheet()), museFiles: [museFile],
    observationsFile: save('capture.json', capture) };
  const prior = loadContactImport(options);
  const [cy, bo] = ['c-cy', 'c-bo'].map(id => prior.snapshot.contacts.find(row => row.id === id));
  assert.ok(cy && bo);
  const confirmation = ({ displayName, sourceKey }: typeof cy, index: number) => ({ displayName, members: [
    { source: 'google-contacts', sourceKey },
    { source: 'messenger', reportedChatId: `fixture-${index}`, participantIndex: 0, participantName: participants[index] }
  ] });
  const peopleLinksFile = save('people-links.json', { schemaVersion: 3, dataClass: 'private', kind: 'owner-confirmed-people-links',
    confirmedAt: now, inputs: prior.linkReviewEvidence, rejections: [],
    people: [confirmation(cy, 1), confirmation(bo, 2)] });
  const imported = loadContactImport({ ...options, peopleLinksFile });
  assert.deepEqual(imported.reviewAttention, [{ kind: 'Confirmation', label: cy.displayName, reason: 'conflict' }]);
  const upgraded = save('upgraded.json', imported.migratedPeopleLinks);
  const refreshed = save('refreshed.json', { ...muse, retrievedAt: runA, records: muse.records.slice(1) });
  const retained = { ...options, museFiles: [refreshed], reviewedMuseFiles: [museFile] };
  const refreshedLinks = save('refreshed-links.json', { schemaVersion: 3, dataClass: 'private', kind: 'owner-confirmed-people-links',
    confirmedAt: now, inputs: loadContactImport(retained).linkReviewEvidence, rejections: [],
    people: [confirmation(cy, 1), confirmation(bo, 2)] });
  const refreshedImport = loadContactImport({ ...retained, peopleLinksFile: refreshedLinks });
  const refreshedUpgrade = save('refreshed-upgrade.json', refreshedImport.migratedPeopleLinks);
  for (const [result, hasPhoneLabel] of [
    [imported, true],
    [loadContactImport({ ...options, peopleLinksFile: upgraded }), true],
    [loadContactImport({ ...retained, peopleLinksFile }), false],
    [refreshedImport, false],
    [loadContactImport({ ...retained, peopleLinksFile: refreshedUpgrade }), false],
    [loadContactImport({ ...retained, peopleLinksFile: upgraded }), false]
  ] as const) {
    assert.deepEqual(result.peopleLinks.people.map(person => person.displayName), [bo.displayName]);
    assert.deepEqual(result.reviewAttention.map(item => item.label), [cy.displayName]);
    assert.equal(result.mailboxReviewRefs.size, 0);
    assert.deepEqual(result.savedPeople.map(person => person.displayName).sort(), [bo.displayName, cy.displayName]);
    const graph = contactSnapshotGraph({ ...result, muse: result.graphMuse });
    const owners = graph.nodes.filter(node => node.isOwner);
    if (hasPhoneLabel) assert.equal(owners.length, 1);
    assert.ok(owners.every(node => node.sheetContactKey === undefined));
    assert.deepEqual(graph.nodes.filter(node => node.confirmed).map(node => node.sheetContactKey), [bo.sourceKey]);
  }
});

test('removing only a competing number preserves a reviewed group slot', (t: Parameters<typeof tempFolder>[0]) => {
  const folder = tempFolder(t, 'messages-multiple-numbers-');
  const numbers = ['+12025550100', '+12025550102'];
  const captured = batch('run-a', runA, [{ id: 'g1', phones: numbers }]);
  captured.conversations[0].participantMetadata[1].participantIndex = 0;
  const save = (name: string, data: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const next = sheet();
  next.tabs[0].values[2][4] = [];
  const output = path.join(folder, 'output');
  fs.mkdirSync(output);
  const imported = loadContactImport({ output, sheetFile: save('next.json', next), reviewedSheetFile: save('before.json', sheet()),
    observationsFile: save('batch.json', captured), messagesMemberLinksFile: save('links.json', {
      schemaVersion: 1, dataClass: 'private', kind: 'owner-confirmed-messages-member-links', confirmedAt: now,
      sheetNamespace: project().namespace, bindings: [{ scope: scope('run-a', runA), threadUiId: 'g1', member: 'participant:0',
        evidenceDigest: memberEvidenceDigest(numbers), contactId: 'c-ada', contactName: 'Ada Saved' }]
    }) });
  assert.equal(imported.memberLinks?.bindings.length, 1);
  assert.deepEqual(imported.sheetReviewReceipt?.needsAttention, []);
});

test('browser group inspector shows linked members, unlinked counts, and the Messages room date', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'messages-members-browser-'), dashboard = path.join(folder, 'dashboard.html');
  const harness = path.join(folder, 'browser.html');
  const captured = batch('run-a', runA, [{ id: 'g1', phones: ['+12025550100', '+12025550102', '+12025550199'] }]);
  captured.conversations[0].participantMetadata[0].isSelf = undefined;
  captured.conversations[0].participantMetadata[1].isSelf = null;
  captured.conversations[0].participantMetadata[0].selfRoleEvidence = undefined;
  captured.conversations[0].participantMetadata[1].selfRoleEvidence = undefined;
  captured.conversations[0].displayedActivityLabel = 'Nov 25';
  const observations = merge(captured);
  fs.writeFileSync(dashboard, renderDashboard({ snapshot: project(), observations, suggestions: [], timeZone: 'UTC' }));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><body><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:1000px';
frame.onload=()=>{try{const doc=frame.contentDocument,win=frame.contentWindow,checks={};
const model=JSON.parse(doc.getElementById('connections-data').textContent),group=model.groups[0];
const click=id=>doc.querySelector('[data-network-node="'+id+'"]').dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const text=id=>doc.getElementById(id).textContent;
doc.getElementById('older-filter').click();
click(group.id);
checks.count=text('connection-member-count')==='3 members · 2 members listed';
checks.members=[...doc.querySelectorAll('#connection-members li')].map(li=>li.textContent).join('|')==='Ada Saved|Bo Saved|1 other member not named'&&
!doc.getElementById('connection-about').open;
doc.querySelector('#connection-members [data-member="'+model.nodes.find(n=>n.label==='Bo Saved').id+'"]').click();
checks.member=/^Last contacted Nov 25(?:, 2026)? · Google Messages group chat$/.test(text('connection-summary'))&&
model.chats.some(chat=>chat.id===group.groupChat&&chat.memberDatesUnknown&&chat.latest==='2026-11-25')&&
!doc.getElementById('connection-group-back').hidden&&
doc.getElementById('connection-data-note').hidden;
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error)});}};
frame.src=${JSON.stringify(pathToFileURL(dashboard).href)};document.body.append(frame);
</script></body>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.deepEqual(JSON.parse(output.replace(/&quot;/g, '"')), { count: true, members: true, member: true });
});

const sidecarAt = '2026-11-30T18:05:00.000Z';
type IdentityRow = { thread: string; index?: number; name: string; phone?: string | null; isSelf?: boolean; at?: string };
const sidecar = (runId: string, asOf: string, rows: IdentityRow[], extra: Record<string, unknown> = {}) => ({ schemaVersion: 1,
  dataClass: 'private', kind: 'google-messages-participant-identity-evidence', runId, asOf, retrievedAt: sidecarAt,
  selectedScope: null as null,
  sourceRoute: '/web/u/0/conversations', ...extra,
  participants: rows.map(({ thread, index = 0, name, phone = null, isSelf = false, at = sidecarAt }) => ({ threadUiId: thread,
    participantIndex: index, detailsName: name, phone, isSelf, retrievedAt: at, evidence: 'Fixture Details row' })) });
const identities = (observations: ReturnType<typeof merge>, ...files: ReturnType<typeof sidecar>[]) =>
  correlateParticipantIdentities(files.map((file, index) => validateParticipantIdentities(file, 'private', String(index + 5).repeat(64))),
    observations);

test('raw Messages batches still reject direct names and Details-name fields', () => {
  const direct = batch('run-a', runA, [{ id: 'd1', kind: 'direct' }]);
  assert.doesNotThrow(() => validateIncrementalBatch(direct, 'private'));
  const named = structuredClone(direct) as Record<string, any>;
  named.conversations[0].memberNames = ['Ana'];
  assert.throws(() => validateIncrementalBatch(named, 'private'), /only for group conversations/);
  const field = structuredClone(direct) as Record<string, any>;
  field.conversations[0].detailsName = 'Ana';
  assert.throws(() => validateIncrementalBatch(field, 'private'), /Details-name identity evidence/);
  const row = structuredClone(batch('run-a', runA, [{ id: 'd1', kind: 'direct', phones: ['+12025550199'] }])) as Record<string, any>;
  row.conversations[0].participantMetadata[0].detailsName = 'Ana';
  assert.throws(() => validateIncrementalBatch(row, 'private'), /Details-name identity evidence/);
});

test('participant identity sidecars validate their run and correlate only with retained conversations', () => {
  const observations = merge(batch('run-a', runA, [{ id: 'd1', kind: 'direct' }, { id: 'd2', kind: 'direct', phones: ['+12025550199'] }]));
  const valid = identities(observations, sidecar('run-a', runA, [{ thread: 'd1', name: 'Ana Details' },
    { thread: 'd2', name: 'Zed Details', phone: '+1 202 555 0199' }]));
  assert.deepEqual(valid.entries.map(entry => [entry.threadUiId, entry.detailsName, entry.scope]),
    [['d1', 'Ana Details', scope('run-a', runA)], ['d2', 'Zed Details', scope('run-a', runA)]]);
  const check = (file: unknown) => () => validateParticipantIdentities(file, 'private', '0'.repeat(64));
  assert.throws(check(sidecar('run-a', runA, [{ thread: 'd1', name: 'Ana', at: '2026-11-29T00:00:00.000Z' }])), /outside its run/);
  const alternateRoute = sidecar('run-a', runA, [{ thread: 'd1', name: 'Ana' }], { sourceRoute: '/web/u/1/conversations' });
  assert.doesNotThrow(check(alternateRoute));
  assert.throws(() => identities(observations, alternateRoute), /not among the supplied/);
  assert.throws(check(sidecar('run-a', runA, [{ thread: 'd1', name: '+1 (202) 555-0100' }])), /not a number/);
  assert.throws(check(sidecar('run-a', runA, [{ thread: 'd1', name: 'Ana' }, { thread: 'd1', name: 'Ana B' }])), /at most one identity/);
  assert.throws(check(sidecar('run-a', runA, [{ thread: 'd1', name: 'Ana' }], { title: 'Chat title' })), /unsupported fields/);
  const dated = sidecar('run-a', runA, [{ thread: 'd1', name: 'Ana' }]) as Record<string, any>;
  dated.participants[0].messageDate = runA;
  assert.throws(check(dated), /unsupported fields/, 'name evidence never carries message dates');
  assert.throws(() => identities(observations, sidecar('run-c', runA, [{ thread: 'd1', name: 'Ana' }])), /not among the supplied/);
  assert.throws(() => identities(observations, sidecar('run-a', runA, [{ thread: 'missing', name: 'Ana' }])), /no retained conversation/);
  assert.throws(() => identities(observations, sidecar('run-a', runA, [{ thread: 'd2', name: 'Zed', phone: '+12025550188' }])),
    /conflicts with the captured participant numbers/);
  assert.throws(() => identities(observations, sidecar('run-a', runA, [{ thread: 'd1', name: 'Ana' }]),
    sidecar('run-a', runA, [{ thread: 'd1', name: 'Anna' }])), /disagree/);
});

test('participant identity sidecars preserve alternate route and selected-scope evidence', () => {
  const route = '/web/u/7/conversations';
  const selectedScope = 'owner-selected normal inbox view';
  const observations = merge(batch('run-a', runA, [{ id: 'd1', kind: 'direct' }], route, selectedScope));
  const file = sidecar('run-a', runA, [{ thread: 'd1', name: 'Ana Details' }], { sourceRoute: route, selectedScope });
  const result = identities(observations, file);
  assert.equal(result.entries[0].scope, JSON.stringify(['capture', 'run-a', runA, route, selectedScope]));
});

test('reviewed Details-name bindings link only genuinely direct conversations; names never link automatically', () => {
  const snapshot = project();
  const observations = merge(batch('run-a', runA, [{ id: 'd-ana', kind: 'direct' }, { id: 'd-cy', kind: 'direct' },
    { id: 'd-pair', kind: 'direct', phones: ['+12025550199'] }, { id: 'd-self', kind: 'direct' },
    { id: 'd-bo', kind: 'direct', phones: ['+12025550102'] }, { id: 'g1', phones: ['+12025550177'] }]));
  const evidence = identities(observations, sidecar('run-a', runA, [{ thread: 'd-ana', name: 'Ana Details' },
    { thread: 'd-cy', name: 'Cy Saved' }, { thread: 'd-pair', index: 1, name: 'Second Person' },
    { thread: 'd-self', name: 'Owner Details', isSelf: true }, { thread: 'd-bo', name: 'Bobby' }, { thread: 'g1', index: 1, name: 'Gee' }]));
  const plain = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC', participantIdentities: evidence });
  assert.deepEqual(plain.nodes.filter(node => node.sheetContactKey).map(node => node.label), ['Bo Saved'],
    'a Details name equal to a saved name is not matched');
  assert.deepEqual(plain.messagesDirectIdentities, { identities: 6, linkedByReview: 0 });
  const candidates = messagesMemberCandidates(snapshot, observations, evidence).candidates;
  assert.deepEqual(candidates.filter(row => row.conversation === 'direct').map(row => [row.threadUiId, row.member, row.exactNumberContactId]),
    [['d-ana', 'details-name:0', null], ['d-cy', 'details-name:0', null], ['d-bo', 'details-name:0', 'c-bo']],
    'two-slot, owner-only and group conversations are never direct candidates; no contact is proposed');
  const digest = (thread: string) => evidence.entries.find(entry => entry.threadUiId === thread).evidenceDigest;
  const bind = (thread: string, contactId: string, contactName: string, extra: Record<string, unknown> = {}) => ({ scope: scope('run-a', runA),
    threadUiId: thread, member: 'details-name:0', evidenceDigest: digest(thread), contactId, contactName, ...extra });
  const build = (bindings: Record<string, unknown>[], participantIdentities = evidence, selfLinks: unknown = null) =>
    connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC', memberLinks: links(bindings), participantIdentities,
      selfLinks: selfLinks as never });
  const model = build([bind('d-ana', 'c-ada', 'Ada Saved'), bind('d-bo', 'c-bo', 'Bo Saved')]);
  const ada = model.nodes.find(node => node.label === 'Ada Saved'), chat = model.chats.find(row => row.id === ada.chats[0]);
  assert.deepEqual([ada.kind, chat.kind, chat.latest, ada.lastActivity, ada.ring], ['direct', 'one-to-one', null, null, 'unknown']);
  assert.match(ada.identityNote, /You reviewed the one participant of this direct Messages conversation/);
  assert.match(model.nodes.find(node => node.label === 'Bo Saved').identityNote, /captured participant number matches exactly/,
    'exact numbers stay first');
  assert.equal(model.messagesDirectIdentities.linkedByReview, 1);
  const json = JSON.stringify(model.nodes) + JSON.stringify(model.chats);
  assert.ok(!json.includes('Ana Details') && !json.includes(sidecarAt), 'Details names and read times never title or date anything');
  const html = renderDashboard({ snapshot, observations, suggestions: [], memberLinks: links([bind('d-ana', 'c-ada', 'Ada Saved')]),
    participantIdentities: evidence });
  assert.doesNotMatch(html, /Ana Details|Owner Details|5550199/, 'unreviewed names and unknown numbers stay hidden');
  assert.throws(() => build([bind('d-bo', 'c-cy', 'Cy Saved')]), /conflicts with exact saved-contact number/);
  assert.throws(() => build([bind('d-pair', 'c-cy', 'Cy Saved', { member: 'details-name:1',
    evidenceDigest: evidence.entries.find(entry => entry.threadUiId === 'd-pair').evidenceDigest })]), /not one direct participant/);
  assert.throws(() => build([bind('d-self', 'c-cy', 'Cy Saved')]), /names the owner/);
  assert.throws(() => build([bind('d-ana', 'c-ada', 'Ada Saved')], evidence, Object.assign(new Map(), { ownerName: comparableName('Ada Saved') })),
    /names the owner/);
  assert.throws(() => build([bind('g1', 'c-cy', 'Cy Saved', { member: 'details-name:1',
    evidenceDigest: evidence.entries.find(entry => entry.threadUiId === 'g1').evidenceDigest })]), /names a group conversation/);
  assert.throws(() => build([bind('d-ana', 'c-ada', 'Ada Saved', { evidenceDigest: digest('d-cy') })]), /correlated Details-name evidence/);
  assert.throws(() => build([bind('d-ana', 'c-ada', 'Ada Saved')], null), /correlated Details-name evidence/, 'the sidecar is required');
  assert.throws(() => build([bind('d-ana', 'c-ada', 'Ada Renamed')]), /selected Sheet contact/);
  assert.throws(() => build([bind('d-ana', 'c-ada', 'Ada Saved', { scope: scope('run-b', runB) })]), /no retained group conversation or direct/);
  const conflicted = merge(batch('run-a', runA, [{ id: 'd-x', kind: 'direct', phones: ['+12025550100'] }]),
    { ...batch('run-a', runA, [{ id: 'd-x', kind: 'direct', phones: ['+12025550102'] }]), batchIndex: 2 });
  const named = identities(conflicted, sidecar('run-a', runA, [{ thread: 'd-x', name: 'Ex Details' }]));
  assert.deepEqual(messagesMemberCandidates(snapshot, conflicted, named).candidates, [],
    'conflicting captured numbers across batches are never a reviewable direct participant');
  const silent = batch('run-a', runA, [{ id: 'd-quiet', kind: 'direct' }]);
  silent.conversations[0].observations = [];
  const quiet = merge(silent);
  assert.deepEqual(messagesMemberCandidates(snapshot, quiet,
    identities(quiet, sidecar('run-a', runA, [{ thread: 'd-quiet', name: 'Quiet Details' }]))).candidates, [],
  'a direct conversation with no retained messages is never projected, so it is never offered for review');
  assert.throws(() => connectionModel({ observations: conflicted, contacts: snapshot.contacts, timeZone: 'UTC', participantIdentities: named,
    memberLinks: links([{ scope: scope('run-a', runA), threadUiId: 'd-x', member: 'details-name:0',
      evidenceDigest: named.entries[0].evidenceDigest, contactId: 'c-cy', contactName: 'Cy Saved' }]) }), /not one direct participant/);
  const oneSlot = (phones: string[]) => {
    const value = batch('run-a', runA, [{ id: 'd-two', kind: 'direct', phones }]);
    value.conversations[0].participantMetadata[1].participantIndex = 0;
    const merged = merge(value);
    const sidecarEvidence = identities(merged, sidecar('run-a', runA, [{ thread: 'd-two', name: 'Two Details' }]));
    return () => connectionModel({ observations: merged, contacts: snapshot.contacts, timeZone: 'UTC', participantIdentities: sidecarEvidence,
      memberLinks: links([{ scope: scope('run-a', runA), threadUiId: 'd-two', member: 'details-name:0',
        evidenceDigest: sidecarEvidence.entries[0].evidenceDigest, contactId: 'c-ada', contactName: 'Ada Saved' }]) });
  };
  assert.throws(oneSlot(['+12025550100', '+12025550102']), /conflicts with exact saved-contact number/,
    'one participant whose numbers uniquely name Ada and Bo never links to Ada by review');
  const consistent = oneSlot(['+12025550100', '+12025550199'])();
  assert.deepEqual([consistent.nodes.map(node => [node.label, node.kind]), consistent.messagesDirectIdentities.linkedByReview],
    [[['Ada Saved', 'direct']], 1], 'a number naming the reviewed contact plus an unknown number stays consistent evidence');

  const ownerCapture = batch('run-a', runA, [{ id: 'd-owner', kind: 'direct', phones: ['+12025550100'] }]);
  ownerCapture.conversations[0].participantMetadata[0].isSelf = true;
  ownerCapture.conversations[0].participantMetadata[0].selfRoleEvidence = 'Fixture owner role';
  const ownerObservations = merge(ownerCapture);
  const contradictory = identities(ownerObservations, sidecar('run-a', runA, [
    { thread: 'd-owner', name: 'Contradictory peer name', isSelf: false }]));
  assert.deepEqual(messagesMemberCandidates(snapshot, ownerObservations, contradictory).candidates, [],
    'a sidecar cannot turn a captured owner slot into a direct peer candidate');
  assert.throws(() => connectionModel({ observations: ownerObservations, contacts: snapshot.contacts, timeZone: 'UTC',
    participantIdentities: contradictory, memberLinks: links([{ scope: scope('run-a', runA), threadUiId: 'd-owner',
      member: 'details-name:0', evidenceDigest: contradictory.entries[0].evidenceDigest, contactId: 'c-ada',
      contactName: 'Ada Saved' }]) }), /not one direct participant/,
  'an existing reviewed binding cannot override contradictory owner-role evidence');
});

for (const olderAlias of [false, true]) test(
  `Sheet merge holds a direct Messages review against a shared phone and restores it on Undo${olderAlias ? ' with an older alias' : ''}`, t => {
  const phone = '+12025550102', before = sheet();
  const values = before.tabs[0].values;
  values[1][4] = [{ label: 'Mobile', value: phone }];
  if (olderAlias) {
    values[0] = [...values[0], MERGED_INTO_COLUMN];
    values[4].push('c-ada');
    values[1][4].push({ label: 'Mobile', value: '+12025550104' });
  }
  const after = mergeFixtureRows(before);
  const captured = batch('run-a', runA, [{ id: 'd1', kind: 'direct', phones: [phone] }]);
  const observed = merge(captured), evidence = sidecar('run-a', runA, [{ thread: 'd1', name: 'Fixture Details' }]);
  const participantIdentities = identities(observed, evidence);
  const binding = { scope: scope('run-a', runA), threadUiId: 'd1', member: 'details-name:0',
    evidenceDigest: participantIdentities.entries[0].evidenceDigest, contactId: 'c-cy', contactName: 'Cy Saved' };
  const memberLinks = links([binding]), graph = (value: typeof before, review = memberLinks) =>
    contactSnapshotGraph({ snapshot: project(value), observations: observed, participantIdentities, memberLinks: review });
  assert.equal(graph(before).messagesDirectIdentities.linkedByReview, 1);
  assert.equal(graph(after).messagesDirectIdentities.linkedByReview, 0);
  assert.throws(() => graph(after, links([{ ...binding, evidenceDigest: 'd'.repeat(64) }])), /correlated Details-name evidence/);
  assert.throws(() => graph(after, links([binding, { ...binding, member: 'details-name:1' }])), /Only one reviewed Details-name binding/);
  assert.throws(() => graph(mergeFixtureRows(sheet())), /conflicts with exact saved-contact number/,
    'a phone that already had an exact owner does not suspend an invalid review');

  const folder = tempFolder(t, 'messages-merged-direct-'), output = path.join(folder, 'output');
  fs.mkdirSync(output);
  const save = (name: string, data: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(data));
    return file;
  };
  const priorFile = save('before.json', before), mergedFile = save('after.json', after);
  const options = { output, observationsFile: save('capture.json', captured), messagesIdentitiesFile: save('identities.json', evidence),
    messagesMemberLinksFile: save('links.json', { schemaVersion: 1, dataClass: 'private', confirmedAt: now,
      kind: 'owner-confirmed-messages-member-links', sheetNamespace: project().namespace, bindings: [binding] }) };
  const imported = loadContactImport({ ...options, sheetFile: mergedFile, reviewedSheetFile: priorFile });
  assert.deepEqual(imported.sheetReviewReceipt.needsAttention, [{ kind: 'Messages binding', label: 'Cy Saved' }]);
  assert.equal(imported.sheetReviewReceipt.carried, 0);
  assert.deepEqual(imported.memberLinks.bindings, memberLinks.bindings);
  const restored = loadContactImport({ ...options, sheetFile: priorFile, reviewedSheetFile: mergedFile });
  assert.equal(restored.sheetReviewReceipt.carried, 1);
  assert.equal(contactSnapshotGraph(restored).messagesDirectIdentities.linkedByReview, 1);
});

test('offline Details-name review path writes direct candidates, binds and rebuilds with retained sidecars', async t => {
  const folder = tempFolder(t, 'messages-direct-'), sheetFile = path.join(folder, 'sheet.json');
  const observationsFile = path.join(folder, 'batch.json'), identityFile = path.join(folder, 'identities.json');
  fs.writeFileSync(sheetFile, JSON.stringify(sheet()));
  fs.writeFileSync(observationsFile, JSON.stringify(batch('run-a', runA, [{ id: 'd1', kind: 'direct' }])));
  fs.writeFileSync(identityFile, JSON.stringify(sidecar('run-a', runA, [{ thread: 'd1', name: 'Cy Details' }])));
  const first = path.join(folder, 'first'), second = path.join(folder, 'second'), third = path.join(folder, 'third');
  const linksFile = path.join(folder, 'links.json');
  for (const dir of [first, second, third]) fs.mkdirSync(dir);
  importContactCSV({ sheetFile, observationsFile: [observationsFile], output: first, messagesIdentitiesFile: [identityFile] });
  const candidatesFile = path.join(first, 'preview', 'messages-member-candidates.json');
  const listed = JSON.parse(fs.readFileSync(candidatesFile, 'utf8'));
  assert.deepEqual(listed.candidates.map((row: { member: string; detailsName: string }) => [row.member, row.detailsName]),
    [['details-name:0', 'Cy Details']]);
  assert.equal(listed.participantIdentitiesInputDigests.length, 1);
  assert.equal(confirmMessagesMemberLinks(candidatesFile, '1=c-cy', linksFile).bindings, 1);
  importContactCSV({ sheetFile, observationsFile: [observationsFile], output: second, messagesMemberLinksFile: linksFile,
    messagesIdentitiesFile: [identityFile] });
  const preview = path.join(second, 'preview');
  const report = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.deepEqual([report.observations.directTexts.linked, report.messagesParticipantIdentities.directLinkedByReview,
    report.messagesParticipantIdentities.files[0].file], [1, 1, 'messages-identities-1.original.json']);
  assert.deepEqual(fs.readFileSync(path.join(preview, 'messages-identities-1.original.json')), fs.readFileSync(identityFile));
  assert.deepEqual(fs.readFileSync(path.join(preview, 'messages.original.json')), fs.readFileSync(observationsFile));
  assert.throws(() => importContactCSV({ sheetFile, observationsFile: [observationsFile], output: third, messagesMemberLinksFile: linksFile }),
    /correlated Details-name evidence/);
  assert.throws(() => importContactCSV({ sheetFile, output: third, messagesIdentitiesFile: [identityFile] }),
    /need the saved Messages observations/);
  assert.deepEqual(fs.readdirSync(third), [], 'failed rebuilds publish nothing');
});
