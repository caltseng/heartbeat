import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempFolder } from '../dev/fixtures.ts';
import { comparableName } from '../core/identity.ts';
import { hashJSON } from '../core/lib.ts';
import { observedSocialHandles } from '../core/social-handle.ts';
import { readPeopleLinks, readSelfLinks } from '../links/link-files.ts';
import { deduplicateMuseChats, type MuseRecency } from '../links/messages-observations.ts';
import { mergeNativeMeta, type NativeMetaInput } from '../links/native-meta-inputs.ts';
import { saveOwnerNameRule } from '../links/self-links.ts';
import { connectionModel } from '../model/connection-graph.ts';
import { legacyChatReviewKey } from '../model/connection-identity.ts';
import type { ConnectionModel, MuseSource, PeopleLinks } from '../model/connection-types.ts';
import { stablePeopleReview } from '../model/people-review.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { renderWorkspace } from './contact-dashboard.ts';
import { autoJoinSummary, linkPeopleFile, pendingLinkSuggestions, prepareLinkPeople } from './link-people-data.ts';
import { businessCheck, classify, replayChoice } from './review-edits.ts';
import { mergeRowsSection } from './auto-join-panel.ts';
import { activityRows } from './activity-summary.ts';
import { indexDirectContacts } from './reach-out.ts';

const now = '2026-11-26T12:00:00.000Z';
const sheetRows: [string, string, string][] = [
  ['s-michael', 'Michael Stone', ''], ['s-alexandra', 'Alexandra Lane', ''], ['s-jordan', 'Jordan Q. Field', ''],
  ['s-dana', 'Dana Marsh Brook', ''], ['s-erin', 'Erin Vale', ''], ['s-christopher', 'Christopher Pine', ''],
  ['s-christina', 'Christina Pine', ''], ['s-robert', 'Robert Hale', 'robert.hale@example.invalid'],
  ['s-matthew', 'Matthew Grove', ''], ['s-samuel', 'Samuel Birch', ''], ['s-sam', 'Sam Birch', '']
];
const chatNames = ['Mike Stone', 'Alexa Lane', 'Jordan Field', 'Dana Marsh', 'Erin Vale 🌿', 'Chris Pine'];

test('Muse Instagram usernames add unbound accounts without moving existing links or their dates', () => {
  const snapshotFor = (aliases: boolean) => projectPreviewSheet(Buffer.from(JSON.stringify({
    schemaVersion: 1, dataClass: 'synthetic', kind: 'google-sheets-contacts', spreadsheetId: 'fixture',
    selectedTab: 'Fixture', retrievedAt: now, asOf: now, tabs: [{ title: 'Fixture', values: [
      ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows', 'Household (review)'],
      ['a', 'Taylor Fen', [], [], [], [], [], ''],
      ['b', 'River Dale', aliases ? [{ Name: '@TAYLOR.FEN' }, { Name: '@blue.camera' }, { Name: '@native.label' }] : [], [], [], [], [], ''],
      ['c', 'Cedar Vale', [], [], [], [], [], '']
    ] }]
  })), 'synthetic', now);
  const direct = (reportedChatId: string, id: string | null, name: string, reportedLatestSentAt: string) => ({
    chatType: 'one_to_one' as const, reportedChatId, participants: [{ id, name }], reportedLatestSentAt
  });
  const muse: MuseSource[] = [
    { source: 'instagram', retrievedAt: now, records: [
      direct('100', '9001', 'taylor.fen', '2026-11-25T12:00:00Z'),
      direct('200', '9002', 'blue.camera', '2026-11-24T12:00:00Z')
    ] },
    { source: 'instagram', nativeProfile: 'instagram-accounts-center-v1', retrievedAt: now, records: [
      direct('300', null, 'native.label', now)
    ] }
  ];
  const build = (aliases: boolean, savedRule = false) => {
    const snapshot = snapshotFor(aliases);
    const selfLinks = savedRule ? Object.assign(new Map<string, string>(), {
      sameAs: [{ name: comparableName('blue.camera'), as: comparableName('Cedar Vale'), label: 'Cedar Vale' }]
    }) : undefined;
    const graph = connectionModel({ observations: null, contacts: snapshot.contacts, muse, selfLinks, buildAt: now, timeZone: 'UTC' });
    const { contactsByChat } = indexDirectContacts(snapshot, graph, null);
    const days = activityRows({ graph, contacts: contactsByChat, zone: 'UTC', observations: null, buildAt: now });
    return { graph, owners: [...contactsByChat].map(([chat, contact]) => [chat, contact.displayName]),
      dates: days.filter(row => row.contactKey).map(row => [row.name, row.day]),
      river: snapshot.contacts.find(contact => contact.displayName === 'River Dale').sourceKey };
  };
  const before = build(false), after = build(true);
  assert.deepEqual(before.owners, [['c1', 'Taylor Fen']]);
  assert.deepEqual(after.owners, [...before.owners, ['c2', 'River Dale']]);
  assert.deepEqual(before.dates, [['Taylor Fen', '2026-11-25']]);
  assert.deepEqual(after.dates, [...before.dates, ['River Dale', '2026-11-24']]);
  assert.equal(after.graph.nodes.find(node => node.sheetContactKey === after.river)?.autoJoinReason, 'sheet-handle');
  const beforeRule = build(false, true), afterRule = build(true, true);
  assert.deepEqual(beforeRule.owners, [['c1', 'Taylor Fen'], ['c2', 'Cedar Vale']]);
  assert.deepEqual(afterRule.owners, beforeRule.owners);
  assert.deepEqual(beforeRule.dates, [['Taylor Fen', '2026-11-25'], ['Cedar Vale', '2026-11-24']]);
  assert.deepEqual(afterRule.dates, beforeRule.dates);
});

test('Sheet handles link exact social accounts, remain reversible, and flag competing claims', t => {
  const rows = [
    ['a', 'Robin Grove', [{ Name: '@FiXtUrE.Peer_19' }], [], [], [], [], ''],
    ['b', 'Taylor Fen', [{ Name: 'shared.fixture' }], [], [], [], [], ''],
    ['c', 'River Dale', [{ Name: '@SHARED.FIXTURE' }], [], [], [], [], ''],
    ['d', 'Cedar Vale', [{ Name: 'roster_handle' }], [{ label: 'Home', value: 'cedar@example.invalid' }], [], [], [], ''],
    ['e', 'Rowan Fox', [{ Name: 'rowan_handle' }], [], [], [], [], ''],
    ['f', 'Elm Brook', [{ Name: 'elm.handle' }], [], [], [], [], '']
  ];
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
      'Postal addresses', 'Source CSV rows', 'Household (review)'], ...rows] }] })), 'synthetic', now);
  const direct = (id: string, name: string, evidence: { username?: string; handle?: string; instagramUsernameKey?: string } = {}) => ({
    chatType: 'one_to_one' as const, reportedChatId: id, reportedLatestSentAt: now,
    participants: [{ id, name, username: evidence.username, handle: evidence.handle }],
    ...(evidence.instagramUsernameKey && { instagramUsernameKey: evidence.instagramUsernameKey })
  });
  const instagramKey = (name: string) => hashJSON(['instagram-dm-username', name]);
  const muse: MuseSource[] = [
    { source: 'instagram', nativeProfile: 'instagram-accounts-center-v1', retrievedAt: now, records: [
      { ...direct('local-0123456789abcdef0123456789abcdef', 'A different display name',
        { instagramUsernameKey: instagramKey('fixture.peer_19') }), participants: [{ id: null, name: 'A different display name' }] },
      direct('2', 'Fixture Peer 19'),
      direct('3', 'Only a prefix', { instagramUsernameKey: instagramKey('fixture.peer_190') }),
      direct('4', 'shared.fixture', { instagramUsernameKey: instagramKey('shared.fixture') })
    ] },
    { source: 'messenger', retrievedAt: now, records: [direct('50005', 'Other Display', { username: '@FIXTURE.PEER_19' })] },
    { source: 'groupme', retrievedAt: now, records: [direct('6', 'Third Display', { handle: 'fixture.peer_19' }),
      { ...direct('7', 'No saved ID'), participants: [{ id: null, name: 'No saved ID', handle: 'fixture.peer_19' }] },
      { ...direct('8', 'Undated', { handle: 'fixture.peer_19' }), reportedLatestSentAt: null }] },
    { source: 'messenger', retrievedAt: now, records: [{ chatType: 'group', reportedChatId: '9', reportedLatestSentAt: now,
      participants: [{ id: '90090', name: 'cedar@example.invalid' }, { id: '90091', name: 'Other Member', handle: 'roster_handle' }] },
    { chatType: 'group', reportedChatId: '10', reportedLatestSentAt: now,
      participants: [{ id: '90100', name: 'Other Name', handle: 'rowan_handle' }, { id: '90101', name: 'Rowan Fox' }] },
    { ...direct('11', 'No stable Messenger account'), lastActivityAt: now,
      participants: [{ id: null, name: 'No stable Messenger account', handle: 'fixture.peer_19' }] }] },
    { source: 'messenger', retrievedAt: now, records: [direct('92000', 'Elm Brook')] },
    { source: 'instagram', retrievedAt: now, records: [direct('40000', 'Other Elm Display', { handle: 'elm.handle' })] }
  ];
  const build = (peopleLinks?: PeopleLinks, sources = muse) => connectionModel({ observations: null, contacts: snapshot.contacts, muse: sources,
    buildAt: now, timeZone: 'UTC', peopleLinks, collectLinkEvidence: true });
  const graph = build();
  const contact = snapshot.contacts[0].sourceKey;
  assert.deepEqual(graph.nodes.find(node => node.sheetContactKey === contact)?.chats, ['c1', 'c5', 'c6']);
  const elmContact = snapshot.contacts[5].sourceKey;
  assert.deepEqual(graph.nodes.filter(node => node.sheetContactKey === elmContact).map(node => node.chats), [['c12', 'c13']]);
  for (const chat of ['c2', 'c3', 'c4', 'c7', 'c8', 'c11']) assert.ok(graph.nodes.some(node => node.chats.includes(chat) && !node.sheetContactKey));
  const withRoster = graph.nodes.filter(node => node.chats.includes('c9'));
  assert.equal(withRoster.filter(node => node.sheetContactKey === snapshot.contacts[3].sourceKey).length, 1);
  assert.ok(withRoster.some(node => node.label === 'Other Member' && !node.sheetContactKey));
  assert.equal(graph.nodes.filter(node => node.chats.includes('c10') && node.sheetContactKey === snapshot.contacts[4].sourceKey).length, 1);
  const reviewFor = (model: typeof graph) => prepareLinkPeople({ snapshot, observations: null, peopleLinks: null, selfLinks: null, gmail: null, gmailNames: null,
    googlePhotos: null, mailboxReviewRefs: new Set(), linkReviewEvidence: { contactsInputDigest: snapshot.inputDigest, gmailInputDigest: null,
      sheetIdentityFingerprint: snapshot.sheet.identityFingerprint, reviewEvidenceDigest: 'd'.repeat(64) } }, model);
  const review = reviewFor(graph);
  const summary = autoJoinSummary(review, graph, snapshot.contacts);
  assert.equal(summary.items.filter(item => item.reason === 'sheet-handle').length, 4);
  assert.match(mergeRowsSection(summary.duplicates), /Both rows claim the same account handle; neither claim was used/);
  const instagram = review.rows.find(row => row.autoJoin?.name === 'A different display name');
  assert.ok(instagram);
  const links = path.join(tempFolder(t, 'sheet-handle-separation-'), 'links.json');
  const exactName = review.rows.find(row => row.autoJoin?.name === 'Elm Brook');
  assert.ok(exactName);
  fs.writeFileSync(links, JSON.stringify(linkPeopleFile(review, [{ person: exactName.key, contact: elmContact, kind: 'rejected' }], now)));
  assert.deepEqual(build(readPeopleLinks(links, 'synthetic')).nodes.find(node => node.sheetContactKey === elmContact)?.chats, ['c13']);
  const elmHandle = review.rows.find(row => row.autoJoin?.name === 'Other Elm Display');
  assert.ok(elmHandle);
  fs.writeFileSync(links, JSON.stringify(linkPeopleFile(review, [{ person: elmHandle.key, contact: elmContact, kind: 'rejected' }], now)));
  const nameOnly = [...muse.slice(0, -1), { ...muse[muse.length - 1], records: [direct('40000', 'elm.handle')] }];
  assert.ok(build(readPeopleLinks(links, 'synthetic'), nameOnly).nodes.some(node => node.chats.includes('c13') && !node.sheetContactKey));
  fs.writeFileSync(links, JSON.stringify(linkPeopleFile(review, [{ person: instagram.key, contact, kind: 'rejected' }], now)));
  const remaining = () => build(readPeopleLinks(links, 'synthetic')).nodes.find(node => node.sheetContactKey === contact)?.chats;
  assert.deepEqual(remaining(), ['c5', 'c6']);
  muse[0].retrievedAt = '2026-11-27T12:00:00Z';
  muse[0].records[0].participants[0].name = 'Updated Display Name';
  assert.deepEqual(remaining(), ['c5', 'c6']);
  muse[0].records[0].participants[0].id = '92001';
  assert.deepEqual(remaining(), ['c5', 'c6']);

  const native: NativeMetaInput = { source: 'instagram', profile: 'instagram-accounts-center-v1',
    profileStatus: 'canary-passed', runId: 'fixture', accountId: 'fixture', archiveSha256: 'a'.repeat(64),
    inputDigest: 'b'.repeat(64), retrievedAt: now, builtAt: now, expiresAt: now, retentionBasis: 'fixture',
    gaps: [], limitations: [], records: [{ chatType: 'one_to_one', reportedChatId: '10000', reportedLatestSentAt: now,
      participants: [{ id: null, name: 'Native Only Display' }], instagramUsernameKey: instagramKey('fixture.peer_19') }] };
  const nativeOnlyGraph = build(undefined, mergeNativeMeta([], [native]).graph);
  const nativeOnly = reviewFor(nativeOnlyGraph);
  const nativeRow = nativeOnly.rows.find(row => row.autoJoin?.name === 'Native Only Display');
  assert.ok(nativeRow);
  const byContact = new Map(snapshot.contacts.map(row => [row.sourceKey, row]));
  const v4Slot = legacyChatReviewKey({ source: 'instagram', reportedChatId: '10000', participantIndex: 0, participantName: 'Native Only Display' });
  const v4Review = stablePeopleReview({ people: [], rejections: [{ person: 'f'.repeat(64), contact, accounts: [v4Slot] }] } as
    unknown as PeopleLinks, nativeOnlyGraph, byContact);
  assert.deepEqual([v4Review.attention, v4Review.rejections[0]?.accounts], [[], nativeRow.identity?.accounts],
    'a v4 slot rejection follows its unchanged native slot after it gains a thread anchor');
  fs.writeFileSync(links, JSON.stringify(linkPeopleFile(nativeOnly, [{ person: nativeRow.key, contact, kind: 'rejected' }], now)));
  const overlap: MuseRecency = { source: 'instagram', retrievedAt: now, gaps: [], records: [{
    chatType: 'direct', reportedChatId: '10000', reportedLatestSentAt: now, nativeEvidenceVerified: false,
    participants: [{ id: '92001', name: 'New Muse Display' }]
  }] };
  const merged = mergeNativeMeta([overlap], [native]).graph;
  assert.equal(build(undefined, merged).nodes.find(node => node.sheetContactKey === contact)?.label, 'Robin Grove');
  const rejection = readPeopleLinks(links, 'synthetic');
  assert.ok(build(rejection, merged).nodes.some(node => node.label === 'New Muse Display' && !node.sheetContactKey));
  // The importer filters saved decisions through stable review before the graph sees them.
  const stable = stablePeopleReview(rejection, build(undefined, merged), byContact);
  assert.deepEqual([stable.rejections.length, stable.attention.length], [1, 0]);
  assert.ok(build({ ...rejection, rejections: stable.rejections }, merged).nodes
    .some(node => node.label === 'New Muse Display' && !node.sheetContactKey), 'the rejected auto-join stays blocked');
  const resaved = { ...rejection, rejections: stable.savedRejections };
  const reopened = stablePeopleReview(resaved, nativeOnlyGraph, byContact);
  assert.deepEqual([reopened.rejections.length, reopened.attention.length], [1, 0],
    'links saved during the overlap still reject the native-only thread');
  assert.ok(build({ ...resaved, rejections: reopened.rejections }, mergeNativeMeta([], [native]).graph).nodes
    .some(node => node.label === 'Native Only Display' && !node.sheetContactKey));
  // Confirming the same match during the overlap supersedes the native-thread rejection for later native-only builds.
  const overlapGraph = build({ ...rejection, rejections: stable.rejections }, merged);
  const overlapReview = prepareLinkPeople({ snapshot, observations: null, peopleLinks: { ...rejection, rejections: stable.rejections },
    savedRejections: stable.savedRejections, selfLinks: null, gmail: null, gmailNames: null, googlePhotos: null, mailboxReviewRefs: new Set(),
    linkReviewEvidence: { contactsInputDigest: snapshot.inputDigest, gmailInputDigest: null,
      sheetIdentityFingerprint: snapshot.sheet.identityFingerprint, reviewEvidenceDigest: 'd'.repeat(64) } }, overlapGraph);
  const museRow = overlapReview.rows.find(row => row.label === 'New Muse Display');
  assert.ok(museRow);
  const confirmed = linkPeopleFile(overlapReview, [{ person: museRow.key, contact, kind: 'confirmed' }], now) as unknown as PeopleLinks;
  assert.deepEqual(confirmed.rejections, [], 'the confirmation removes the rejection it reverses');
  delete native.records[0].instagramUsernameKey;
  overlap.records[0].participants[0].name = 'Robin Grove';
  const withoutHandle = mergeNativeMeta([overlap], [native]).graph;
  assert.ok(build(undefined, withoutHandle).nodes.some(node => node.sheetContactKey === contact));
  assert.ok(!build(rejection, withoutHandle).nodes.some(node => node.sheetContactKey === contact));
});

test('daily import carries forward handles only for retained participant IDs and keeps conflicts', () => {
  const daily = (day: string, participants: MuseRecency['records'][number]['participants']): MuseRecency => ({
    source: 'messenger', retrievedAt: `${day}T15:00:00Z`, gaps: [],
    records: [{ chatType: 'direct', reportedChatId: '100', participants, reportedLatestSentAt: `${day}T12:00:00Z`,
      nativeEvidenceVerified: false }]
  });
  const previous = daily('2026-11-25', [{ id: '1', name: 'Older Name', username: '@Saved_Handle' },
    { id: '2', name: 'Same Name', username: 'other_account' }, { id: '3', name: 'Third Name', handle: 'older_handle' }]);
  const current = daily('2026-11-26', [{ id: '1', name: 'New Name' }, { id: '4', name: 'Same Name' },
    { id: '3', name: 'Third Name', handle: 'newer_handle' }]);
  const [record] = deduplicateMuseChats([previous, current]).flatMap(source => source.records);
  assert.equal(record.reportedLatestSentAt, '2026-11-26T12:00:00Z');
  assert.deepEqual(record.participants.map(member => [...observedSocialHandles(member)].sort()),
    [['saved_handle'], [], ['newer_handle', 'older_handle']]);
});

test('native overlap carries handle metadata only on the matching saved participant ID', () => {
  const prior = '2026-11-25T12:00:00Z';
  const muse: MuseRecency = { source: 'instagram', retrievedAt: prior, gaps: [], records: [
    { chatType: 'direct', reportedChatId: '100', participants: [{ id: '1', name: 'Old Name', handle: 'older_handle' }],
      reportedLatestSentAt: prior, nativeEvidenceVerified: false },
    { chatType: 'direct', reportedChatId: '200', participants: [{ id: null, name: 'Same Name' }],
      reportedLatestSentAt: prior, nativeEvidenceVerified: false },
    { chatType: 'direct', reportedChatId: '300', participants: [{ id: '3', name: 'Native Activity' }],
      reportedLatestSentAt: prior, nativeEvidenceVerified: false }
  ] };
  const native: NativeMetaInput = { source: 'instagram', profile: 'instagram-accounts-center-v1',
    profileStatus: 'canary-passed', runId: 'fixture', accountId: 'fixture', archiveSha256: 'a'.repeat(64),
    inputDigest: 'b'.repeat(64), retrievedAt: now, builtAt: now, expiresAt: now, retentionBasis: 'fixture',
    gaps: [], limitations: [], records: [
      { chatType: 'one_to_one', reportedChatId: '100', reportedLatestSentAt: now,
        participants: [{ id: '1', name: 'New Name', handle: 'newer_handle' }] },
      { chatType: 'one_to_one', reportedChatId: '200', reportedLatestSentAt: now,
        participants: [{ id: '2', name: 'Same Name', handle: 'unverified_slot' }] },
      { chatType: 'one_to_one', reportedChatId: '300', reportedLatestSentAt: now,
        participants: [{ id: '3', name: 'Native Activity', handle: 'native_handle' }] }
    ] };
  const { graph: sources } = mergeNativeMeta([muse], [native]);
  const [first, second] = sources[0].records;
  assert.deepEqual([...observedSocialHandles(first.participants[0])].sort(), ['newer_handle', 'older_handle']);
  assert.equal(observedSocialHandles(second.participants[0]).size, 0);
  assert.deepEqual(second.nativePeerId, { id: '2', position: 0 });
  const graph = connectionModel({ observations: null, muse: sources, buildAt: now, timeZone: 'UTC',
    contacts: [{ sourceKey: 'fixture-contact', displayName: 'Maple Ash', addresses: [],
      sheet: { householdId: null, fields: { 'Name details': ['native_handle'] } } }] });
  assert.equal(graph.nodes.find(node => node.sheetContactKey === 'fixture-contact')?.lastActivity, '2026-11-26');
});

test('Sheet primary names, saved aliases and previous surnames resolve together without choosing namesakes', t => {
  const sheetRows: unknown[][] = [
    ['a', 'Riley Holt (Garden club)', [{ First: 'Riley', Last: 'Frost' }, { Name: 'Sky Frost' }], [], [], [], [], ''],
    ['b', 'Avery Page (North)', [{ Name: 'Avery Reed' }], [], [], [], [], ''],
    ['c', 'Avery Page (South)', [{ Name: 'Avery Reed' }], [], [], [], [], ''],
    ['d', 'Ellis Clay', [], [{ label: 'Home', value: 'e.llis+old@gmail.com' }], [{ label: 'Home', value: '(202) 555-0101' }], [], [], ''],
    ['e', 'Ellis North', [], [{ label: 'Home', value: 'ellis@googlemail.com' }], [{ label: 'Home', value: '+1 202 555 0101' }], [], [], ''],
    ['f', 'Quinn Ash (Work)', [{ Name: 'Quinn Moss' }], [], [], [], [], ''],
    ['g', 'Quinn Ash (Home)', [], [], [], [], [], '']
  ];
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
      'Postal addresses', 'Source CSV rows', 'Household (review)'], ...sheetRows] }] })), 'synthetic', now);
  const inputs: MuseSource[] = [{ source: 'messenger', retrievedAt: now, records: [
    ...['Riley Holt', 'Riley Frost', 'Avery Page', 'Avery Reed'].map((name, index): MuseSource['records'][number] => ({ chatType: 'one_to_one',
      reportedChatId: `fixture-direct-${index}`, participants: [{ name, id: null }], reportedLatestSentAt: now })),
    { chatType: 'group', reportedChatId: 'fixture-group', participants: [{ name: 'Sky Frost', id: null },
      { name: 'Morgan Lane', id: null }], reportedLatestSentAt: now },
    { chatType: 'one_to_one', reportedChatId: 'fixture-alias-only', participants: [{ name: 'Quinn Moss', id: null }],
      reportedLatestSentAt: now }
  ] }];
  const build = (peopleLinks?: PeopleLinks) => connectionModel({ observations: null, contacts: snapshot.contacts, muse: inputs,
    buildAt: now, timeZone: 'UTC', peopleLinks, collectLinkEvidence: true });
  const graph = build();
  const joined = graph.nodes.find(node => node.sheetContactKey === snapshot.contacts[0].sourceKey);
  assert.equal(joined?.label, 'Riley Holt (Garden club)');
  assert.equal(joined?.chats.length, 3);
  assert.equal(joined?.exactNameMatchedChats?.length, 1);
  assert.deepEqual(graph.chats.slice(0, 2).map(chat => chat.label), [joined.label, joined.label]);
  assert.equal(graph.chats[4].label, 'Riley Holt (Garden club), Morgan Lane');
  assert.equal(graph.nodes.find(node => node.label === 'Avery Page')?.sheetContactKey, undefined);
  assert.equal(graph.nodes.find(node => node.sheetContactKey === snapshot.contacts.find(contact => contact.id === 'f')?.sourceKey)?.label,
    'Quinn Ash (Work)',
    'a saved alias unique to one row joins it even though another row shares its primary name');
  const duplicates = autoJoinSummary(null, graph, snapshot.contacts).duplicates
    .filter(({ rowIds }) => !rowIds.some(id => id === 'f' || id === 'g'));
  assert.deepEqual(duplicates.map(({ reason, obvious }) => [reason, obvious]).sort(), [['same-name', false], ['same-email', true]].sort());
  assert.match(mergeRowsSection(duplicates), /Merge rows[^]*Ellis North \(e\) and Ellis Clay \(d\)[^]*Likely duplicate: Same email address/);
  const reviewOf = (model: ConnectionModel) => prepareLinkPeople({ snapshot, observations: null, peopleLinks: null, selfLinks: null, gmail: null, gmailNames: null,
    googlePhotos: null, mailboxReviewRefs: new Set(),
    linkReviewEvidence: { contactsInputDigest: snapshot.inputDigest, gmailInputDigest: null,
      sheetIdentityFingerprint: snapshot.sheet.identityFingerprint, reviewEvidenceDigest: 'd'.repeat(64) } }, model);
  const review = reviewOf(graph);
  const ambiguous = review.rows.find(row => row.label === 'Avery Reed');
  assert.deepEqual(ambiguous?.choices.filter(choice => !choice.blocked).map(choice => review.contacts[choice.contact].id).sort(), ['b', 'c']);
  assert.equal(ambiguous?.bulkTarget, null);
  const namesake = review.rows.find(row => row.label === 'Avery Page');
  assert.deepEqual(namesake?.choices.filter(choice => !choice.blocked).map(choice => review.contacts[choice.contact].id).sort(), ['b', 'c'],
    'label-free namesakes keep both Sheet rows as manual choices');
  assert.ok(namesake?.choices.every(choice => choice.warnings.includes('Multiple Sheet contacts have this name.')));
  assert.equal(namesake?.bulkTarget, null);
  const alias = review.rows.find(row => row.autoJoin?.name === 'Riley Frost');
  assert.ok(alias && review.rows.some(row => row.autoJoin?.name === 'Sky Frost'));
  const summary = autoJoinSummary(review, graph, snapshot.contacts);
  const shown = new Map<(typeof summary.items)[number]['reason'], number>();
  for (const item of summary.items) shown.set(item.reason, (shown.get(item.reason) ?? 0) + 1);
  for (const [reason, count] of shown) assert.ok((summary.byReason[reason] ?? 0) >= count,
    `Sources counts every separately reversible ${reason} join`);
  const withUnreviewableAlias = { ...graph, nodes: graph.nodes.map(node => node === joined ?
    { ...node, autoJoinVariants: [{ label: 'River Frost', reason: 'sheet-alias' as const, refs: [] }, ...(node.autoJoinVariants ?? [])] } : node) };
  const riley = review.contacts.findIndex(contact => contact.id === 'a');
  const aliasActions = reviewOf(withUnreviewableAlias).rows.flatMap(row =>
    row.autoJoin && row.inferredTarget === riley ? [row.autoJoin.name] : []).sort();
  assert.deepEqual(aliasActions, ['Riley Frost', 'Sky Frost'], 'a variant without a stable ref never borrows another alias action');
  const links = path.join(tempFolder(t, 'sheet-alias-separation-'), 'links.json');
  fs.writeFileSync(links, JSON.stringify(linkPeopleFile(review,
    [{ person: alias.key, contact: snapshot.contacts[0].sourceKey, kind: 'rejected' }], now)));
  const rebuilt = build(readPeopleLinks(links, 'synthetic'));
  assert.equal(rebuilt.nodes.find(node => node.sheetContactKey === snapshot.contacts[0].sourceKey)?.chats.length, 2);
  assert.ok(rebuilt.nodes.some(node => node.label === 'Riley Frost' && !node.sheetContactKey));
});

test('a Sheet primary name outranks another row\'s Name details alias, and namesakes still block', () => {
  // Rows list [Contact ID, Name, Name details, emails]; "b" has Jamie Wren only as a Name details alias.
  const build = (rows: [string, string, unknown[], string | null][], mailbox: string | null, messenger: string[]) => {
    const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
      kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
      tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
        'Postal addresses', 'Source CSV rows', 'Household (review)'],
      ...rows.map(([id, name, details, email]) => [id, name, details, email ? [{ label: 'Home', value: email }] : [], [], [], [], ''])
      ] }] })), 'synthetic', now);
    const muse: MuseSource[] = [{ source: 'messenger', retrievedAt: now, records: messenger.map((name, index): MuseSource['records'][number] => ({
      chatType: 'one_to_one', reportedChatId: `fixture-direct-${index}`, participants: [{ name, id: null }],
      reportedLatestSentAt: now })) }];
    const gmail = mailbox ? { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now,
      completeness: 'partial', basis: 'Synthetic fixture' }, observations: [{ timestamp: '2026-11-24T12:00:00Z',
      direction: 'sent' as const, from: 'owner@example.invalid', to: [mailbox], cc: [] as string[] }] } : null;
    const gmailNames = mailbox ? { names: new Map([[mailbox, new Map([[comparableName('Jamie Wren'), 'Jamie Wren']])]]),
      inputDigest: 'synthetic', originalBytes: Buffer.from('synthetic') } : null;
    const graph = connectionModel({ observations: null, contacts: snapshot.contacts, muse, gmail, gmailNames,
      buildAt: now, timeZone: 'UTC', collectLinkEvidence: true });
    const row = (id: string) => snapshot.contacts.find(contact => contact.id === id)?.sourceKey;
    const chatsOf = (id: string) => graph.nodes.find(node => node.sheetContactKey === row(id))?.chats.length ?? 0;
    const namesake = !!graph.nameMatches?.guards?.get('jamie wren')?.some(guard => guard.reason === 'namesake');
    const duplicates = autoJoinSummary(null, graph, snapshot.contacts).duplicates;
    return { graph, chatsOf, namesake, duplicates };
  };
  const primary: [string, string, unknown[], string | null] = ['a', 'Jamie Wren', [], null];
  const alias: [string, string, unknown[], string | null] = ['b', 'Jordan Wren', [{ Name: 'Jamie Wren' }], null];

  const inferred = build([primary, alias], 'jw@example.invalid', []);
  assert.equal(inferred.chatsOf('a'), 1, 'a name-inferred Gmail person joins the row whose primary name matches');
  assert.equal(inferred.chatsOf('b'), 0);
  assert.equal(inferred.namesake, false);
  assert.deepEqual(inferred.duplicates.map(({ rowIds, reason }) => [[...rowIds].sort(), reason]), [[['a', 'b'], 'sheet-alias']],
    'the alias pair is still offered once under Merge rows');

  const sources = build([primary, alias], 'jw@example.invalid', ['Jamie Wren']);
  assert.equal(sources.chatsOf('a'), 2, 'every same-name source joins the primary row');
  assert.equal(sources.chatsOf('b'), 0);

  const withEmail: typeof primary = ['a', 'Jamie Wren', [], 'jamie@example.invalid'];
  const verified = build([withEmail, ['b', 'Jordan Wren', [{ Name: 'Jamie Wren' }], 'jordan@example.invalid']],
    'jamie@example.invalid', ['Jamie Wren']);
  assert.equal(verified.chatsOf('a'), 2, 'the Messenger namesake joins the row whose email matches');
  assert.equal(verified.chatsOf('b'), 0);
  assert.equal(verified.namesake, false);

  const aliasEmail = build([withEmail, ['b', 'Jordan Wren', [{ Name: 'Jamie Wren' }], 'jw@example.invalid']],
    'jw@example.invalid', ['Jamie Wren']);
  assert.equal(aliasEmail.chatsOf('b'), 1, 'a person bound to the alias row by exact email stays with it');
  assert.equal(aliasEmail.chatsOf('a'), 1, 'the name-only person still joins the primary row');

  const namesakes = build([primary, ['c', 'Jamie Wren (Work)', [], null], alias], 'jw@example.invalid', ['Jamie Wren']);
  assert.ok(!namesakes.graph.nodes.some(node => node.sheetContactKey && node.chats.length > 0),
    'two rows with the same primary name keep people apart');
  assert.equal(namesakes.namesake, true);

  const aliasOnly = build([['d', 'Casey Finch', [{ First: 'Casey', Last: 'Lark' }], null], ['e', 'Casey Finch (Home)', [], null]],
    null, ['Casey Lark']);
  assert.equal(aliasOnly.chatsOf('d'), 1, 'a previous surname with no primary-name row still joins its alias row');

  const nickname = build([['f', 'Robert Hale', [], null], ['g', 'Rob Mill', [{ Name: 'Bob Hale' }], null]], null, ['Bob Hale']);
  assert.equal(nickname.chatsOf('f'), 1, 'a curated nickname of a primary name outranks another row\'s alias');
  assert.equal(nickname.chatsOf('g'), 0);
  const variant = build([['f', 'Robert Hale', [], null], ['g', 'Rob Mill', [{ Name: 'Robert Hale' }], null]], null, ['Bob Hale']);
  assert.equal(variant.chatsOf('f'), 1, 'another row\'s alias of a primary name does not make its variants ambiguous');
  const tie = build([['h', 'Jane Q Doe', [], null], ['i', 'Jane Smith', [{ Name: 'Jane R Doe' }], null]], null, ['Jane Doe']);
  assert.equal(tie.chatsOf('h') + tie.chatsOf('i'), 0, 'equally loose primary and alias variants stay a suggestion');
});

function fixture(t: Parameters<typeof tempFolder>[0], extraChats: string[] = []) {
  const folder = tempFolder(t, 'auto-join-synthetic-'), owner = path.join(folder, 'owner.json');
  saveOwnerNameRule('owner fixture', owner, { now, dataClass: 'synthetic' });
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
      'Postal addresses', 'Source CSV rows', 'Household (review)'],
    ...sheetRows.map(([id, name, email]): unknown[] => [id, name, [], email ? [{ label: 'Home', value: email }] : [], [], [], [], ''])] }] })),
  'synthetic', now);
  const records = [...chatNames, ...extraChats].map((name, index): MuseSource['records'][number] => ({ chatType: 'one_to_one', reportedChatId: `messenger-${index}`,
    participants: [{ name, id: null }], reportedLatestSentAt: `2026-11-${String(10 + index).padStart(2, '0')}T12:00:00Z` }));
  // Two same-name slots in one group are namesakes, so neither joins Matthew Grove.
  records.push({ chatType: 'group', reportedChatId: 'messenger-group', participants: [{ name: 'Matt Grove', id: null },
    { name: 'Matt Grove', id: null }], reportedLatestSentAt: '2026-11-20T12:00:00Z' });
  const muse: MuseSource[] = [{ source: 'messenger', retrievedAt: now, records }];
  // Rob Hale writes from an address that differs from Robert Hale's saved email.
  const robAddress = 'rob@other.invalid';
  const gmail = { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now,
    completeness: 'partial', basis: 'Synthetic fixture' }, observations: [{ timestamp: '2026-11-24T12:00:00Z', direction: 'sent' as const,
    from: 'owner@example.invalid', to: [robAddress], cc: [] as string[] }] };
  const gmailNames = { names: new Map([[robAddress, new Map([[comparableName('Rob Hale'), 'Rob Hale']])]]),
    inputDigest: 'synthetic', originalBytes: Buffer.from('synthetic') };
  const selfLinks = readSelfLinks(owner, 'synthetic');
  const build = (peopleLinks?: PeopleLinks) => connectionModel({ observations: null, muse, contacts: snapshot.contacts, gmail, gmailNames,
    timeZone: 'UTC', selfLinks, peopleLinks, collectLinkEvidence: true });
  const review = (graph: ConnectionModel, peopleLinks?: PeopleLinks) => prepareLinkPeople({
    snapshot, peopleLinks, selfLinks, observations: null, gmail, gmailNames, googlePhotos: null,
    linkReviewEvidence: { contactsInputDigest: snapshot.inputDigest, gmailInputDigest: null,
      sheetIdentityFingerprint: snapshot.sheet.identityFingerprint, reviewEvidenceDigest: 'd'.repeat(64) },
    mailboxReviewRefs: new Set()
  }, graph);
  const key = (name: string) => snapshot.contacts.find(contact => contact.displayName === name).sourceKey;
  const linkFile = (name: string, value: ReturnType<typeof linkPeopleFile>) => {
    const file = path.join(folder, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(value));
    return readPeopleLinks(file, 'synthetic');
  };
  return { snapshot, selfLinks, build, review, key, linkFile };
}

test('builds apply a saved Not the same on an automatic join, and set aside choices for businesses as the page does', t => {
  const { snapshot, selfLinks, build, review, key } = fixture(t);
  const graph = build(), data = review(graph);
  const mike = data.rows.find(row => row.autoJoin?.reason === 'nickname');
  const contact = data.contacts[mike.inferredTarget];
  assert.equal(classify(data, { person: mike.key, contact: key('Michael Stone'), kind: 'rejected', scope: 'older' }, []), 'apply');
  const chart = (value: unknown) => businessCheck({ snapshot, selfLinks }, graph, JSON.stringify(value));
  const empty = { hide: [] as string[], show: [] as string[], combine: [] as string[][] };
  assert.equal(businessCheck({ snapshot, selfLinks }, graph, undefined)(contact.businessTag), false);
  assert.equal(chart({ ...empty, business: [contact.businessTag] })(contact.businessTag), true);
  assert.equal(chart({ ...empty, business: [contact.businessTag], person: [contact.businessTag] })(contact.businessTag), false);
  assert.equal(businessCheck({ snapshot, selfLinks }, graph, '{')(contact.businessTag), true,
    'unreadable business choices hide every choice on the page, so builds apply none');
});

test('obvious name variants join their unique Sheet contact and conflicts stay for review', t => {
  const { snapshot, build, review, key } = fixture(t);
  const graph = build();
  const reasonFor = (name: string) => graph.nodes.find(node => node.sheetContactKey === key(name))?.autoJoinReason;
  assert.deepEqual(['Michael Stone', 'Alexandra Lane', 'Jordan Q. Field', 'Dana Marsh Brook', 'Erin Vale'].map(reasonFor),
    ['nickname', 'first-name-prefix', 'middle-name', 'other-surname', 'same-name']);
  for (const label of ['Mike Stone', 'Alexa Lane', 'Jordan Field', 'Dana Marsh'])
    assert.ok(!graph.nodes.some(node => node.label === label), `${label} is shown as its Sheet contact`);
  for (const [label, contact] of [['Chris Pine', 'Christopher Pine'], ['Rob Hale', 'Robert Hale'], ['Matt Grove', 'Matthew Grove']]) {
    assert.ok(graph.nodes.some(node => node.label === label && !node.sheetContactKey), `${label} stays apart`);
    assert.ok(!graph.nodes.some(node => node.sheetContactKey === key(contact)), `${contact} is not joined by name`);
  }
  assert.deepEqual(graph.nameMatches.byReason,
    { nickname: 1, 'first-name-prefix': 1, 'middle-name': 1, 'other-surname': 1, 'same-name': 1 });
  assert.deepEqual(graph.nameMatches.sheetDuplicates.map(item => [[...item.contactKeys].sort(), item.reason]),
    [[[key('Sam Birch'), key('Samuel Birch')].sort(), 'nickname']]);

  const data = review(graph), mike = data.rows.find(row => row.autoJoin?.reason === 'nickname');
  assert.equal(mike.autoJoin.text, 'Mike is a nickname for Michael, same last name');
  assert.equal(mike.autoJoin.name, 'Mike Stone', 'the list names the chat entry that was joined');
  assert.equal(mike.needsDecision, undefined);
  assert.ok(!mike.warnings.length);
  assert.equal(data.contacts[mike.inferredTarget].key, key('Michael Stone'));
  assert.ok(!data.rows.some(row => row.autoJoin && pendingLinkSuggestions({ ...data, rows: [row] }).suggested),
    'automatic joins are not pending suggestions');
  const summary = autoJoinSummary(data, graph, snapshot.contacts);
  assert.equal(summary.items.length, 5);
  assert.deepEqual(summary.items.map(item => [item.label, item.contactName]).sort(), [['Alexa Lane', 'Alexandra Lane'],
    ['Dana Marsh', 'Dana Marsh Brook'], ['Erin Vale 🌿', 'Erin Vale'], ['Jordan Field', 'Jordan Q. Field'], ['Mike Stone', 'Michael Stone']]);
  const sources = renderWorkspace({ snapshot, graph, observations: null, suggestions: [], autoJoins: summary }).sources;
  assert.match(sources, /Joined automatically/);
  assert.match(sources, /data-auto-reject="0"/);
  assert.match(sources, /possible duplicates in your Sheet/);
  assert.match(mergeRowsSection(summary.duplicates), /Sam Birch \(s-sam\).*Samuel Birch \(s-samuel\)/s);
});

test('Not the same reverses an automatic join and the separation persists across rebuilds', t => {
  const { build, review, key, linkFile } = fixture(t);
  const graph = build(), data = review(graph);
  const mike = data.rows.find(row => row.autoJoin?.reason === 'nickname');
  const links = linkFile('separated', linkPeopleFile(data, [{ person: mike.key, contact: key('Michael Stone'), kind: 'rejected' }], now));
  const apart = build(links);
  assert.ok(apart.nodes.some(node => node.label === 'Mike Stone' && !node.sheetContactKey));
  assert.ok(!apart.nodes.some(node => node.sheetContactKey === key('Michael Stone')));
  assert.equal(apart.nameMatches.byReason.nickname, undefined);
  assert.equal(apart.nodes.find(node => node.sheetContactKey === key('Alexandra Lane'))?.autoJoinReason, 'first-name-prefix',
    'other automatic joins are unaffected');
  const again = review(apart, links);
  assert.ok(!again.rows.some(row => row.autoJoin?.reason === 'nickname'));
  assert.deepEqual(build(links).nodes, apart.nodes, 'the rebuild is stable');
});

test('Not the same on a variant join keeps an earlier same-name join to that contact', t => {
  const { build, review, key, linkFile } = fixture(t, ['Michael Stone', 'Mike Stone']);
  const graph = build(), data = review(graph);
  const michael = graph.nodes.find(node => node.sheetContactKey === key('Michael Stone'));
  assert.equal(michael?.autoJoinReason, 'nickname');
  assert.equal(michael.chats.length, 3, 'both Mike Stone chats joined the same-name Michael Stone chat');
  const mike = data.rows.find(row => row.autoJoin?.reason === 'nickname');
  assert.equal(mike.autoJoin.name, 'Mike Stone');
  assert.equal(mike.identity?.accounts.length, 2, 'the separation names only the two Mike Stone chats the join added');
  const links = linkFile('variant-separated', linkPeopleFile(data, [{ person: mike.key, contact: key('Michael Stone'), kind: 'rejected' }], now));
  const apart = build(links);
  const kept = apart.nodes.find(node => node.sheetContactKey === key('Michael Stone'));
  assert.equal(kept?.autoJoinReason, 'same-name', 'the exact-name chat stays joined');
  assert.equal(kept.chats.length, 1);
  assert.ok(apart.nodes.filter(node => node.label === 'Mike Stone').every(node => !node.sheetContactKey));
  assert.deepEqual(build(links).nodes, apart.nodes, 'the rebuild is stable');
});

test('Instagram usernames take the same account display name and join one Sheet contact by username evidence', () => {
  const rows: [string, string, unknown[], string | null][] = [
    ['tess', 'Tessa Rowe', [{ Name: 'Theresa Rowe' }], null], ['vale', 'Vida Lark', [], null],
    ['mail', 'Ollie Penn', [], 'quietwren+lists@example.invalid'], ['full', 'Mara Quill', [], null],
    ['twin-a', 'Nico Shore', [], null], ['twin-b', 'Nico Shore', [], null],
    ['kit-a', 'Pat Hale', [], null], ['kit-b', 'Patrick Hale', [], null], ['solo', 'Reed Frost', [], null],
    ['mei', 'Mei Fang', [], null], ['binh', 'Binh Tran', [], null], ['cleo-a', 'Cleo Ames', [], null], ['cleo-b', 'Cleo Burns', [], null]
  ];
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
      'Postal addresses', 'Source CSV rows', 'Household (review)'],
    ...rows.map(([id, name, details, email]) => [id, name, details, email ? [{ label: 'Home', value: email }] : [], [], [], [], ''])
    ] }] })), 'synthetic', now);
  const direct = (chat: string, name: string, id: string | null, extra: Partial<MuseSource['records'][number]> = {}):
    MuseSource['records'][number] => ({ chatType: 'one_to_one', reportedChatId: chat, participants: [{ name, id }],
      reportedLatestSentAt: now, ...extra });
  const muse: MuseSource[] = [{ source: 'instagram', retrievedAt: now, selfOmitted: true, records: [
    direct('i-tess', 'tess.rowe14', null), direct('i-vida', 'vlark', null), direct('i-mail', 'quiet.wren', null),
    direct('i-full', 'maraquill', null), direct('i-twin', 'nicoshore', null), direct('i-kit', 'pathale', null),
    direct('i-surname', 'frost', null),
    // The same account ID carries its display name in another thread, and a native folder names another account.
    direct('i-named-a', 'gale.fixture', '7001'), direct('i-named-b', 'Gale Fixture', '7001'),
    direct('i-folder-a', 'june.fixture', null),
    direct('i-folder-b', 'June Fixture', null, { instagramUsernameKey: hashJSON(['instagram-dm-username', 'june.fixture']) }),
    // Two display names for one account stay unresolved.
    direct('i-split-a', 'hal.fixture', '7002'), direct('i-split-b', 'Hal One', '7002'), direct('i-split-c', 'Hal Two', '7002'),
    // A group titled with two names names its two username members when each fits exactly one name.
    { chatType: 'group', reportedChatId: 'i-pair', groupName: 'Mei and Tom Fang', reportedLatestSentAt: now,
      participants: [{ name: 'meifang', id: null }, { name: 'tfang', id: null }] },
    { chatType: 'group', reportedChatId: 'i-pair-unclear', groupName: 'Ada and Ana Kerr', reportedLatestSentAt: now,
      participants: [{ name: 'akerr', id: null }, { name: 'kerr.a', id: null }] },
    direct('i-given', 'binhphoto', null), direct('i-given-shared', 'cleo.art', null)
  ] }];
  const graph = connectionModel({ observations: null, contacts: snapshot.contacts, muse, buildAt: now, timeZone: 'UTC',
    collectLinkEvidence: true });
  const rowOf = (id: string) => snapshot.contacts.find(contact => contact.id === id)?.sourceKey;
  const nodeOf = (id: string) => graph.nodes.find(node => node.sheetContactKey === rowOf(id));
  assert.equal(nodeOf('tess')?.chats.length, 1, 'a nickname username joins the row through its saved alias');
  assert.equal(nodeOf('vale')?.chats.length, 1, 'first initial and last name');
  assert.equal(nodeOf('mail')?.chats.length, 1, 'the saved email name');
  assert.equal(nodeOf('full')?.chats.length, 1, 'first and last name');
  for (const id of ['twin-a', 'twin-b', 'kit-a', 'kit-b', 'solo']) assert.equal(nodeOf(id), undefined, `${id} stays apart`);
  assert.ok(graph.nodes.some(node => node.label === 'frost' && !node.sheetContactKey), 'a last name alone never joins');
  assert.equal(graph.nameMatches?.byReason?.['instagram-handle'], 4);
  const gale = graph.nodes.filter(node => node.label === 'Gale Fixture');
  assert.equal(gale.length, 1);
  assert.equal(gale[0].chats.length, 2, 'the username takes the display name saved for the same account ID');
  assert.equal(graph.nodes.filter(node => node.label === 'June Fixture').length >= 1, true);
  assert.ok(!graph.nodes.some(node => node.label === 'june.fixture'), 'a native folder username names its account');
  assert.ok(graph.nodes.some(node => node.label === 'hal.fixture'), 'conflicting display names leave the username shown');
  assert.equal(nodeOf('mei')?.chats.length, 1, 'a username named by its group title joins by that name');
  assert.ok(graph.nodes.some(node => node.label === 'Tom Fang' && !node.sheetContactKey));
  assert.ok(graph.nodes.some(node => node.label === 'akerr') && graph.nodes.some(node => node.label === 'kerr.a'),
    'usernames that fit both names stay unnamed');
  for (const id of ['binh', 'cleo-a', 'cleo-b']) assert.equal(nodeOf(id), undefined, 'a first name alone never joins');
  assert.deepEqual(graph.instagramHandles, { shown: 16, named: 4, joined: 4, suggested: 2, unresolved: 8 });
  const review = prepareLinkPeople({ snapshot, observations: null, peopleLinks: null, selfLinks: null, gmail: null, gmailNames: null,
    googlePhotos: null, mailboxReviewRefs: new Set(),
    linkReviewEvidence: { contactsInputDigest: snapshot.inputDigest, gmailInputDigest: null,
      sheetIdentityFingerprint: snapshot.sheet.identityFingerprint, reviewEvidenceDigest: 'd'.repeat(64) } }, graph);
  const choicesOf = (label: string) => review.rows.find(row => row.label === label)?.choices
    .filter(choice => choice.evidence.some(text => text.startsWith('Instagram username')))
    .map(choice => review.contacts[choice.contact].id).sort();
  assert.deepEqual(choicesOf('nicoshore'), ['twin-a', 'twin-b'], 'namesakes stay manual Review links choices');
  assert.deepEqual(choicesOf('pathale'), ['kit-a', 'kit-b']);
  assert.equal(review.rows.find(row => row.label === 'nicoshore')?.bulkTarget, null);
  assert.deepEqual(choicesOf('binhphoto'), ['binh'], 'a unique first name in the username is offered for review');
  assert.equal(review.rows.find(row => row.label === 'binhphoto')?.bulkTarget, null);
  assert.deepEqual(choicesOf('cleo.art') ?? [], [], 'a first name shared by Sheet contacts is not offered');
});

test('a carried saved link to an Instagram username still loads after the username gains its display name', () => {
  const muse = (named: boolean): MuseSource[] => [{ source: 'instagram', retrievedAt: now, selfOmitted: true, records: [
    { chatType: 'one_to_one', reportedChatId: 'i-a', participants: [{ name: 'gale.fixture', id: '7001' }], reportedLatestSentAt: now },
    ...named ? [{ chatType: 'one_to_one' as const, reportedChatId: 'i-b', participants: [{ name: 'Gale Fixture', id: '7001' }],
      reportedLatestSentAt: now }] : []
  ] }];
  const peopleLinks: PeopleLinks = { people: [{ displayName: 'Gale Fixture', carriedLegacy: true,
    members: [{ source: 'instagram', reportedChatId: 'i-a', participantIndex: 0, participantName: 'gale.fixture' }] }] };
  for (const named of [false, true]) {
    const graph = connectionModel({ observations: null, contacts: [], muse: muse(named), buildAt: now, timeZone: 'UTC', peopleLinks });
    const person = graph.nodes.find(node => node.confirmed);
    assert.equal(person?.label, 'Gale Fixture');
    assert.equal(person?.chats.length, named ? 2 : 1);
  }
});

test('a saved link for an Instagram username follows it after it takes its display name and joins its other entries', () => {
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
      'Postal addresses', 'Source CSV rows', 'Household (review)'], ['june', 'June Fixture', [], [], [], [], [], '']] }] })),
  'synthetic', now);
  const review = (named: boolean, handle = 'jfx.photos') => {
    const muse: MuseSource[] = [{ source: 'instagram', retrievedAt: now, selfOmitted: true, records: [
      { chatType: 'one_to_one', reportedChatId: 'i-a', participants: [{ name: handle, id: null }], reportedLatestSentAt: now },
      ...named ? [{ chatType: 'one_to_one' as const, reportedChatId: 'i-b', participants: [{ name: 'June Fixture', id: null }],
        reportedLatestSentAt: now, instagramUsernameKey: hashJSON(['instagram-dm-username', handle]) }] : []] }];
    const graph = connectionModel({ observations: null, contacts: snapshot.contacts, muse, buildAt: now, timeZone: 'UTC',
      collectLinkEvidence: true });
    return { graph, data: prepareLinkPeople({ snapshot, observations: null, peopleLinks: null, selfLinks: null, gmail: null, gmailNames: null,
      googlePhotos: null, mailboxReviewRefs: new Set(),
      linkReviewEvidence: { contactsInputDigest: snapshot.inputDigest, gmailInputDigest: null,
        sheetIdentityFingerprint: snapshot.sheet.identityFingerprint, reviewEvidenceDigest: 'd'.repeat(64) } }, graph) };
  };
  const before = review(false).data, username = before.rows.find(row => row.label === 'jfx.photos');
  assert.equal(username?.inferredTarget, undefined, 'the username alone does not join');
  // The key the page saved before this username took its display name.
  const saved = { person: username.legacyKey, contact: before.contacts[0].key, kind: 'confirmed' as const, scope: 'older' };
  const after = review(true), joined = after.data.rows.find(row => row.inferredTarget === 0);
  assert.equal(joined?.members.length, 2, 'the named username joins its other entries and the Sheet contact');
  assert.notEqual(joined.legacyKey, username.legacyKey);
  assert.equal(classify(after.data, saved, []), 'missing-person', 'the saved key alone no longer names a row');
  const verified = replayChoice(after.data, after.graph, saved, before);
  assert.deepEqual(verified.accounts, username.identity?.accounts, 'the build that saved it verifies the username accounts');
  assert.equal(classify(after.data, verified, []), 'apply', 'the choice still applies to its own accounts');
  assert.equal(classify(after.data, replayChoice(after.data, after.graph, saved, null), []), 'missing-person',
    'an unverified legacy key never follows the username into a larger row');
  const replaced = review(true, 'other.handle');
  assert.equal(classify(replaced.data, replayChoice(replaced.data, replaced.graph, saved, before), []), 'missing-person',
    'a replacement username in the same chat does not inherit the choice');
});
