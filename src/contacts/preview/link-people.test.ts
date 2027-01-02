import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { hash, hashJSON } from '../core/lib.ts';
import { browserResult, cli, tempFolder } from '../dev/fixtures.ts';
import { importContactCSV } from './contact-csv.ts';
import { addressConflict, exactLinkBatch, linkConflict, linkPeopleFile, pendingLinkSuggestions, prepareLinkPeople, unpackLinkPeopleData,
  type LinkPeopleData, type LinkRow, type PackedLinkPeopleData } from './link-people-data.ts';
import { reachOutQueue, type ReachOutData } from './reach-out.ts';
import type { ChartMember, ConfirmedPerson, GraphNode, SavedLinkRejection } from '../model/connection-types.ts';
import type { FieldCoverageReport } from '../model/field-coverage.ts';
import type { MuseRecency } from '../links/messages-observations.ts';
import type { GmailRow } from '../sources/gmail-metadata.ts';
import type { TriageActivity } from './triage-activity.ts';
import { HOUSEHOLDS_TAB, MERGED_INTO_COLUMN } from '../model/sheet-tables.ts';
import { TRIAGE_SYNC_KEY } from '../model/triage-sync-protocol.ts';
import { contactSnapshotGraph } from '../model/connection-graph.ts';
import { readPeopleLinks, validatePeopleLinks } from '../links/link-files.ts';
import { contactImportArgs, loadContactImport } from '../model/contact-import.ts';
import { migrateReviewLinks } from '../model/people-review.ts';
import { readTrackingChoices, trackingMemberKeys, trackingUpgrades } from './tracking-choice.ts';

test('tracking carries durable evidence through added chats but not positions reused in new captures', () => {
  const gmail = { source: 'gmail', address: 'synthetic@example.invalid' } as const;
  const instagram = { source: 'instagram', reportedChatId: 'fixture-chat', participantIndex: 0, participantName: 'Fixture Person' } as const;
  const positional: ChartMember = { ...instagram, reportedChatId: null, snapshotChatIndex: 0 };
  const [saved] = trackingMemberKeys([gmail]);
  assert.ok(trackingMemberKeys([instagram, gmail]).includes(saved));
  assert.notDeepEqual(trackingMemberKeys([instagram]), trackingMemberKeys([{ ...instagram, participantName: 'Different Person' }]));
  const moved = { ...instagram, participantIndex: 1, participantName: 'Renamed Fixture' };
  const account = new Map([['instagram|fixture-chat|0', 'instagram|42']]);
  const [unverified] = trackingMemberKeys([instagram]);
  const verified = trackingMemberKeys([instagram], undefined, account);
  const facts = { members: [instagram], accounts: new Map<ChartMember, string>(),
    profiles: new Array<string>(), trackingAccounts: account };
  const scope = 'test:', key = scope + unverified;
  const records = new Map([[key, JSON.stringify({ label: instagram.participantName, members: [unverified] })]]);
  const storage = {
    get length() { return records.size; },
    key: (index: number) => [...records.keys()][index] ?? null,
    getItem: (id: string) => records.get(id) ?? null,
    setItem: (id: string, value: string) => { records.set(id, value); }
  };
  const conflicting = new Map([['first', facts], ['second', { ...facts,
    trackingAccounts: new Map([['instagram|fixture-chat|0', 'instagram|43']]) }]]);
  assert.deepEqual(readTrackingChoices(scope, trackingUpgrades({ linkEvidence: conflicting }), storage)[0].members, [unverified]);
  const rosterRefs = new Set(['instagram|fixture-chat|0', 'instagram|fixture-chat|1']);
  const before = new Map([['instagram', 'capture-a']] as const);
  const after = new Map([['instagram', 'capture-b']] as const);
  const rosterChoice = trackingMemberKeys([instagram], before, undefined, rosterRefs);
  const namesakes = new Map([['first', { ...facts, trackingAccounts: new Map([['instagram|fixture-chat|0', 'instagram|43']]) }],
    ['second', { ...facts, members: [{ ...instagram, participantIndex: 1 }],
      trackingAccounts: new Map([['instagram|fixture-chat|1', 'instagram|42']]) }]]);
  assert.notDeepEqual(rosterChoice, trackingMemberKeys([instagram], after, undefined, rosterRefs));
  assert.deepEqual(trackingUpgrades({ linkEvidence: namesakes, linkRosterRefs: rosterRefs }), {},
    'a capture with reordered namesakes cannot promote a roster slot to the wrong account');
  const upgrades = trackingUpgrades({ linkEvidence: new Map([['person', facts]]) });
  assert.deepEqual(readTrackingChoices(scope, upgrades, storage)[0].members, verified);
  const movedAccounts = new Map([['instagram|fixture-chat|1', 'instagram|42']]);
  const renamed = readTrackingChoices(scope, trackingUpgrades({ linkEvidence: new Map([['person',
    { ...facts, members: [moved], trackingAccounts: movedAccounts }]]) }), storage);
  assert.deepEqual(renamed, [{ key, label: instagram.participantName, members: trackingMemberKeys([moved], undefined, movedAccounts) }]);
  records.delete(renamed[0].key);
  assert.deepEqual(readTrackingChoices(scope, upgrades, storage), []);
  assert.notDeepEqual(trackingMemberKeys([positional], new Map([['instagram', 'capture-a']])),
    trackingMemberKeys([positional], new Map([['instagram', 'capture-b']])));
});

const now = '2026-11-26T12:00:00.000Z';
const instant = (day: number) => `2026-11-${day}T12:00:00.000Z`;
const owner = 'owner@example.invalid';
const phone = '+12025550100';
const HELPER_KEY = 'k'.repeat(43);

// Owner pages save edits only through the helper, so editable browser cases open the fixture's pages from a disposable
// report-only helper (in a child, because the browser harness blocks this process) with its own edit store.
async function serveHelper(t: TestContext, preview: string, sheetFile: string): Promise<(name: string) => string> {
  const sheet = JSON.parse(fs.readFileSync(sheetFile, 'utf8'));
  const script = `const { createTriageSync } = require(${JSON.stringify(path.join(__dirname, '..', 'sheet', 'triage-sync.ts'))});
const helper = createTriageSync({ sheetBytes: require('node:fs').readFileSync(${JSON.stringify(sheetFile)}),
  spreadsheetId: ${JSON.stringify(sheet.spreadsheetId)}, selectedTab: ${JSON.stringify(sheet.selectedTab)},
  triageFile: ${JSON.stringify(path.join(preview, 'triage.html'))}, receiptFile: null,
  editStoreFile: ${JSON.stringify(path.join(path.dirname(preview), 'heartbeat-edits.jsonl'))},
  range: { qualified: 'A1:L20', columns: 12, rows: 20 }, allowedOrigins: [], cli: {} },
  { mode: 'report-only', token: ${JSON.stringify(HELPER_KEY)}, port: 0, execute: () => { throw new Error('offline fake gwscli'); } });
helper.listen().then(port => process.stdout.write('port ' + port + '\\n'));`;
  const server = spawn(process.execPath, ['--import', 'tsx', '-e', script], { cwd: path.join(__dirname, '..', '..', '..'),
    stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { server.kill(); });
  const port = await new Promise<number>((resolve, reject) => {
    let out = '';
    server.stdout.on('data', (chunk: Buffer) => { out += chunk; const match = /port (\d+)\n/.exec(out); if (match) resolve(Number(match[1])); });
    server.once('exit', code => reject(new Error(`synthetic helper exited ${code}`)));
  });
  return name => `http://127.0.0.1:${port}/${name}`;
}
// Run in the harness page (same origin as the helper) so the framed owner pages carry the helper key.
const helperKeyScript = `localStorage.setItem(${JSON.stringify(TRIAGE_SYNC_KEY)},${JSON.stringify(HELPER_KEY)});`;

interface ImportReport {
  identityReview: { autoJoined: number; suggested: number; keptApart: number; gainedActivity: number;
    autoJoinedByReason: Record<string, number>; sheetDuplicates: number };
  fieldCoverage: FieldCoverageReport;
}

function fixture(t: TestContext, sharedEmail = false, identityVariants = false) {
  const folder = tempFolder(t, 'link-people-synthetic-');
  const save = (name: string, value: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const sheetFile = save('sheet.json', { schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: 'synthetic-review-sheet', selectedTab: 'Fixture', retrievedAt: now, asOf: now, tabs: [{
      title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
        'Postal addresses', 'Source CSV rows', 'Household (review)'], ...[
        ['older', 'Older Fixture', 'older@example.invalid', null],
        ['same-a', 'Same Fixture', sharedEmail ? 'same.fixture@example.invalid' : 'one@example.invalid', null],
        ['same-b', 'Same Fixture', sharedEmail ? 'same.fixture@example.invalid' : 'two@example.invalid', null],
        ['group', 'Group Fixture', 'group@example.invalid', null],
        ['native', 'Native Fixture', 'native@example.invalid', null],
        ['groupme-direct', 'GroupMe Direct', 'groupme-direct@example.invalid', null],
        ['groupme-shared', 'GroupMe Shared', 'groupme-shared@example.invalid', null],
        ['owner', 'Owner Fixture', owner, null],
        ['number-a', 'Number One', null, phone],
        ['number-b', 'Number Two', null, phone],
        ...(identityVariants ? [
          ['mailbox', 'Harper Meadow', 'Fixture.Harper.Meadow@gmail.com', null],
          ['nongmail', 'River Meadow', 'fixture.river.meadow@example.invalid', null],
          ['mailbox-a', 'Jordan Prairie', 'fixture.prairie@gmail.com', null, 'a'],
          ['mailbox-b', 'Casey Prairie', 'fixtureprairie+home@googlemail.com', null, 'b'],
          ['nickname', 'Samantha Valley', null, null],
          ['short-form', 'William Canyon', null, null],
          ['namesake', 'Alexander Summit', null, null],
          ['ambiguous-a', 'Christina Orchard', null, null, 'a'],
          ['ambiguous-b', 'Christopher Orchard', null, null, 'b']
        ] : [])
      ].map(([id, name, email, number, household]) => [id, name, [], email ? [{ label: 'Home', value: email }] : [],
        number ? [{ label: 'Phone', value: number }] : [], [], [], household ?? ''])]
    }, ...(identityVariants ? [{ title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['a', 'Fixture A'], ['b', 'Fixture B']] }] : [])] });
  const send = (day: number, address: string, name?: string): GmailRow => ({
    timestamp: instant(day), direction: 'sent', from: owner, to: [address], cc: [],
    ...(name ? { headerNames: [{ address, name }] } : {})
  });
  const reply = (day: number, address = 'same.fixture@example.invalid'): GmailRow => ({
    timestamp: instant(day), direction: 'received', from: address, to: [owner], cc: []
  });
  const gmailFile = save('gmail.json', { dataClass: 'private', source: 'email', account: owner, retrievedAt: now, asOf: now,
    coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial', basis: 'Synthetic fixture' },
    observations: [send(20, 'older@example.invalid'), send(21, 'same.fixture@example.invalid', 'Same Fixture'),
      send(23, 'same.fixture@example.invalid', 'Same Fixture'), reply(22), reply(22), reply(24), reply(25, 'received.only@example.invalid'),
      ...[21, 22, 24].map(day => send(day, 'other@example.invalid')),
      ...(identityVariants ? [
        send(20, 'FIXTUREHARPERMEADOW+work@GOOGLEMAIL.COM'), send(21, 'fixtureharpermeadow@gmail.com'),
        send(19, 'fixturerivermeadow+work@example.invalid', 'River Meadow'),
        send(20, 'fixture.prairie@gmail.com', 'Jordan Prairie')
      ] : [])] });
  const slot = (name: string): MuseRecency['records'][number]['participants'][number] => ({ id: null, name });
  const records: MuseRecency['records'] = [{
    chatType: 'group', reportedChatId: null, reportedLatestSentAt: instant(24), nativeEvidenceVerified: false,
    participants: [slot('Group Fixture'), slot('Same Fixture'), slot('Same Fixture'), slot(phone), slot(owner), slot('Owner Fixture')]
  }];
  if (identityVariants) records.push(
    ...['Sam Valley', 'Bill Canyon', 'Chris Orchard'].map((name, index) => ({
      chatType: 'one_to_one' as const, reportedChatId: `fictional-chat-${index}`, reportedLatestSentAt: instant(18),
      nativeEvidenceVerified: false as const, participants: [slot(name)]
    })),
    { chatType: 'group', reportedChatId: 'fictional-namesakes', reportedLatestSentAt: instant(18),
      nativeEvidenceVerified: false, participants: [slot('Alex Summit'), slot('Alex Summit')] });
  const muse = { schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'Synthetic period', coverage: 'partial', gaps: ['Synthetic gap'],
    records
  };
  const museFile = save('muse.json', muse);
  const nativeMetaFiles = [save('native.json', { schemaVersion: 1, dataClass: 'private', kind: 'heartbeat-native-meta-dashboard-input',
    source: 'instagram', profile: 'instagram-accounts-center-v1', profileVersion: '1', profileStatus: 'canary-passed',
    runId: '11111111-1111-1111-1111-111111111111', requestDigest: 'd'.repeat(64), accountId: 'fixture-account',
    archiveSha256: 'f'.repeat(64), retrievedAt: now, builtAt: now, expiresAt: '2099-01-01T00:00:00.000Z',
    retentionBasis: 'Synthetic fixture', coverage: 'partial', limitations: [], gaps: ['Synthetic gap'],
    records: [{ chatType: 'one_to_one', reportedChatId: 'native-fixture', participants: [{ name: null, id: 'synthetic-peer' }],
      reportedLatestSentAt: instant(23) }]
  })];
  const limitations: string[] = [];
  const groupMe = { schemaVersion: 1, dataClass: 'private', kind: 'heartbeat-native-meta-dashboard-input',
    source: 'groupme', profile: 'groupme-export-v1', profileVersion: '1', profileStatus: 'canary-passed',
    runId: '22222222-2222-2222-2222-222222222222', requestDigest: 'd'.repeat(64), accountId: 'fixture-groupme',
    archiveSha256: 'f'.repeat(64), retrievedAt: now, builtAt: now, expiresAt: '2099-01-01T00:00:00.000Z',
    retentionBasis: 'Synthetic fixture', coverage: 'partial', limitations, gaps: ['Synthetic gap'],
    records: [{ chatType: 'one_to_one', reportedChatId: '11_12', participants: [{ name: 'GroupMe Direct', id: '12' }],
      reportedLatestSentAt: instant(21) }, { chatType: 'group', reportedChatId: '99',
      participants: [{ name: 'GroupMe Direct', id: '12' }, { name: 'GroupMe Shared', id: '13' }],
      reportedLatestSentAt: instant(22) }]
  };
  nativeMetaFiles.push(save('groupme.json', groupMe));
  const selfLinksFile = save('self.json', { kind: 'owner-name-rule', schemaVersion: 1, dataClass: 'private',
    ownerName: 'Owner Fixture', confirmedAt: now, ownerAddresses: [owner],
    separateNames: ['Group Fixture', 'GroupMe Direct', 'GroupMe Shared'] });
  const options = { sheetFile, gmailFile, museFiles: [museFile], nativeMetaFiles, selfLinksFile, timeZone: 'UTC' };
  const output = (name: string) => { const dir = path.join(folder, name); fs.mkdirSync(dir); return dir; };
  const first = output('first');
  // Rings count from the build day, so build the fixture on its own snapshot day.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
  try { importContactCSV({ ...options, output: first }); } finally { t.mock.timers.reset(); }
  const page = (dir: string, name: string) => fs.readFileSync(path.join(dir, 'preview', name), 'utf8');
  const data = <T>(dir: string, file: string, id: string): T => {
    const match = page(dir, file).match(new RegExp(`<script id="${id}" type="application/json">([^]*?)</script>`));
    assert.ok(match, `${id} is present on ${file}`);
    return JSON.parse(match[1]);
  };
  const review = (dir = first) => unpackLinkPeopleData(data<PackedLinkPeopleData>(dir, 'link-people.html', 'link-people-data'));
  const graph = (dir = first) => data<{ nodes: GraphNode[] }>(dir, 'connections.html', 'connections-data');
  const triage = (dir = first) => data<{ contacts: { id: string; activity: TriageActivity | null }[] }>(
    dir, 'triage.html', 'friendship-tag-data').contacts;
  const reach = (dir = first) => reachOutQueue(data<ReachOutData>(dir, 'dashboard.html', 'reach-out-data'), {}, '2026-11-26', {}, 20)
    .flatMap(entry => entry.members.map(member => member.exclusionId));
  const target = (id: string) => review().contacts.find(contact => contact.id === id).key;
  return { folder, options, save, output, first, page, data, review, graph, triage, reach, target, muse, groupMe };
}

function v3Review(data: LinkPeopleData) {
  const { dataClass, kind, confirmedAt } = linkPeopleFile(data, [], now);
  const people: ConfirmedPerson[] = [], rejections: SavedLinkRejection[] = [];
  return { schemaVersion: 3, dataClass, kind, confirmedAt, inputs: data.inputs, people, rejections };
}

test('Sheet review drops an approval when its target acquires the owner address', t => {
  const f = fixture(t), review = f.review();
  const row = review.rows.find(row => row.label === 'same.fixture@example.invalid');
  assert.ok(row);
  const decision = linkPeopleFile(review, [{ person: row.key, contact: f.target('same-a'), kind: 'confirmed' }], now);
  const next = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  next.tabs[0].values[2][3].push({ label: 'Home', value: owner });
  const output = f.output('owner-now');
  importContactCSV({ ...f.options, sheetFile: f.save('sheet-edited.json', next), reviewedSheetFile: f.options.sheetFile,
    peopleLinksFile: f.save('approved.json', decision), output });
  assert.match(f.page(output, 'sources.html'), /People link: Same Fixture/);
  assert.deepEqual(f.review(output).people, []);
  assert.deepEqual(f.review(output).savedPeople, decision.people);
});

test('a Sheet rename retains a stable confirmation without relaxing address ownership', t => {
  const f = fixture(t), contact = f.target('groupme-direct');
  const sheet: { tabs: { values: [string, string, unknown, { label: string; value: string }[]][] }[] } =
    JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  const target = sheet.tabs[0].values.find(row => row[0] === 'groupme-direct');
  target[1] = 'Earlier Fixture Name';
  const reviewedSheetFile = f.save('initial-sheet.json', sheet), original = f.output('before-rename');
  importContactCSV({ ...f.options, sheetFile: reviewedSheetFile, output: original });
  const review = f.review(original), row = review.rows.find(row => row.label === 'GroupMe Direct');
  const decision = linkPeopleFile(review, [{ person: row.key, contact, kind: 'confirmed' }], now);
  const peopleLinksFile = f.save('approved.json', decision);
  target[1] = row.label;
  const rebuild = (name: string) => {
    const output = f.output(name);
    importContactCSV({ ...f.options, sheetFile: f.save(`${name}.json`, sheet), reviewedSheetFile,
      peopleLinksFile, output });
    return output;
  };
  const renamed = rebuild('renamed');
  const after = f.review(renamed);
  assert.deepEqual(after.reviewAttention, []);
  assert.ok(f.graph(renamed).nodes.some(node => node.sheetContactKey === contact && node.confirmed && node.label === target[1]));
  const linked = after.rows.find(candidate => candidate.identity.person === row.identity.person);
  assert.equal(linked?.confirmedMatch, 'review');
  assert.deepEqual(linkPeopleFile(after, [{ person: linked.key, contact, kind: 'rejected' }], now).people, []);
  const other = sheet.tabs[0].values.find(row => row[0] === 'groupme-shared');
  other[3].push(...target[3]);
  const conflict = rebuild('address-conflict');
  assert.deepEqual(f.review(conflict).people, []);
  assert.deepEqual(f.review(conflict).reviewAttention, [{ kind: 'Confirmation', label: 'Earlier Fixture Name', reason: 'conflict' }]);
  assert.deepEqual(linkPeopleFile(f.review(conflict), [], now).people, decision.people);
});

test('an unrelated Sheet edit preserves a manual link to an unchanged shared address', t => {
  const f = fixture(t, true), review = f.review();
  const row = review.rows.find(row => row.label === 'same.fixture@example.invalid');
  assert.ok(row);
  const decision = linkPeopleFile(review, [{ person: row.key, contact: f.target('same-a'), kind: 'confirmed' }], now);
  const next = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  next.tabs[0].values[1][1] = 'Renamed Unrelated Fixture';
  const output = f.output('unrelated-edit');
  importContactCSV({ ...f.options, sheetFile: f.save('sheet-edited.json', next), reviewedSheetFile: f.options.sheetFile,
    peopleLinksFile: f.save('approved.json', decision), output });
  assert.deepEqual(f.review(output).people, decision.people);
});

test('a newly exact group slot cannot join a different participant through a reviewed Sheet anchor', t => {
  const f = fixture(t), review = f.review();
  const row = review.rows.find(row => row.members.some(member =>
    member.source === 'messenger' && member.participantIndex === 1));
  assert.ok(row);
  const decision = linkPeopleFile(review, [{ person: row.key, contact: f.target('same-a'), kind: 'confirmed' }], now);
  const next = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  next.tabs[0].values[2][4].push({ label: 'Mobile', value: phone });
  next.tabs[0].values[9][4] = [];
  next.tabs[0].values[10][4] = [];
  const output = f.output('competing-slot');
  importContactCSV({ ...f.options, sheetFile: f.save('sheet-edited.json', next), reviewedSheetFile: f.options.sheetFile,
    peopleLinksFile: f.save('approved.json', decision), output });
  assert.match(f.page(output, 'sources.html'), /People link: Same Fixture/);
  assert.deepEqual(f.review(output).people, []);
  assert.deepEqual(f.review(output).savedPeople, decision.people);
});

test('saved review ranks observed days and evidence without joining namesakes or exposing the owner', t => {
  const f = fixture(t), { rows, contacts } = f.review();
  const [first] = rows;
  assert.equal(first.label, 'same.fixture@example.invalid');
  assert.deepEqual([first.day, first.samples], ['2026-11-24', 4], 'distinct reply days break the tie');
  const other = rows.find(row => row.label === 'other@example.invalid');
  assert.deepEqual([other.day, other.samples], [first.day, 3]);
  assert.ok(!rows.some(row => row.label === 'received.only@example.invalid'));
  assert.deepEqual(first.choices.map(choice => contacts[choice.contact].id), ['same-a', 'same-b']);
  assert.ok(first.choices.every(choice => choice.evidence.includes('Saved email display name matches') &&
    choice.evidence.includes('Email local-part words match') && choice.warnings.some(text => /Multiple Sheet contacts/.test(text))));
  const repeated = rows.filter(row => row.label === 'Same Fixture');
  assert.equal(repeated.length, 2);
  assert.notEqual(repeated[0].key, repeated[1].key);
  assert.notEqual(repeated[0].businessTag, repeated[1].businessTag);
  assert.ok(repeated.every(row => row.warnings.some(text => /repeated within a chat/.test(text))));
  assert.equal(rows.find(row => row.label === phone).exactTargets[0].length, 2);
  assert.ok(rows.every(row => row.label !== owner && row.label !== 'Owner Fixture'));
  assert.ok(contacts.every(contact => contact.id !== 'owner'));
  assert.equal(f.triage()[0].id, 'older');
  assert.ok(!f.reach().includes('same-b'), 'an unresolved namesake has no saved contact history');
  assert.ok(!f.reach().includes('groupme-direct'), 'unconfirmed GroupMe activity does not reach the Sheet contact');
  assert.equal(f.graph().nodes.find(node => node.id === first.id).sheetContactKey, undefined);
  const groupMe = rows.find(row => row.label === 'GroupMe Direct');
  assert.deepEqual(groupMe.members, [{ source: 'groupme', userId: '12' }]);
  assert.deepEqual([groupMe.day, groupMe.samples], ['2026-11-22', 2]);
  assert.ok(groupMe.choices[0].evidence.includes('Same normalized name'));
  assert.equal(groupMe.directDay, '2026-11-21');
  assert.ok(rows.indexOf(groupMe) < rows.findIndex(row => row.label === 'Group Fixture'));
  assert.equal(f.graph().nodes.find(node => node.id === groupMe.id).sheetContactKey, undefined);
  for (const file of ['dashboard.html', 'people.html', 'triage.html'])
    assert.match(f.page(f.first, file), /href="link-people.html"/);
});

test('a common saved group contact does not turn an unrelated chat into a review candidate', t => {
  const f = fixture(t, false, true), imported = loadContactImport({ ...f.options, output: f.output('group-overlap') });
  const graph = contactSnapshotGraph({ ...imported, muse: imported.graphMuse, collectLinkEvidence: true });
  const observed = graph.nodes.find(node => node.label === 'other@example.invalid');
  const unrelated = graph.nodes.find(node => node.sheetContactKey === f.target('mailbox'));
  const sharedContact = graph.nodes.find(node => node.sheetContactKey === f.target('older'));
  assert.ok(observed && unrelated && sharedContact);
  const baseline = prepareLinkPeople(imported, graph);
  const observedGroup = { id: 'synthetic-observed-a', platform: 'messenger', kind: 'group', label: 'Fixture A',
    latest: observed.lastActivity, asOf: now, members: [observed.id, sharedContact.id] } as const;
  const groups: typeof graph.chats = [
    { ...observedGroup, members: [...observedGroup.members] },
    { ...observedGroup, id: 'synthetic-observed-b', label: 'Fixture B', members: [unrelated.id, sharedContact.id] }
  ];
  const withGroups = prepareLinkPeople(imported, { ...graph, chats: [...graph.chats, ...groups],
    nodes: graph.nodes.map(node => ({ ...node, chats: [...node.chats, ...groups.filter(group =>
      group.members.includes(node.id)).map(group => group.id)] })) });
  const row = withGroups.rows.find(item => item.id === observed.id);
  assert.deepEqual(row.choices, []);
  assert.equal(row.needsDecision, undefined);
  assert.deepEqual(pendingLinkSuggestions(withGroups), pendingLinkSuggestions(baseline));
});

test('bulk exact matches exclude namesakes, address conflicts, and previously rejected people', t => {
  const f = fixture(t), review = f.review();
  assert.deepEqual(exactLinkBatch(review, []), [], 'the default rule resolves safe names and excludes explicit separations');
  for (const label of ['Group Fixture', 'GroupMe Direct', 'GroupMe Shared']) {
    const row = review.rows.find(row => row.label === label);
    row.bulkTarget = review.contacts.findIndex(contact => contact.name === label);
  }
  const rows = (decisions = [] as ReturnType<typeof exactLinkBatch>) => exactLinkBatch(review, decisions)
    .map(d => review.rows.find(row => row.key === d.person).label).sort();
  assert.deepEqual(rows(), ['Group Fixture', 'GroupMe Direct', 'GroupMe Shared']);
  const group = review.rows.find(row => row.label === 'Group Fixture');
  assert.deepEqual(rows([{ person: group.key, contact: f.target('group'), kind: 'rejected' }]),
    ['GroupMe Direct', 'GroupMe Shared']);
  review.activeRejections.push({ ...group.identity, contact: f.target('older') });
  assert.deepEqual(rows(), ['GroupMe Direct', 'GroupMe Shared']);
  assert.ok(review.rows.filter(row => row.label === 'Same Fixture' || row.label === phone)
    .every(row => row.bulkTarget === null));
  const target = group.bulkTarget;
  const native = review.rows.find(row => row.members[0].source === 'instagram');
  const conflicting: LinkPeopleData = { ...review,
    contacts: review.contacts.map((contact, i) => i === target ? { ...contact, normalized: [], addresses: [] } : contact),
    rows: [
      { ...group, observed: ['email:one@example.invalid'] },
      { ...native, label: group.label, bulkTarget: target, observed: ['email:two@example.invalid'] }
    ], activeRejections: [] };
  assert.deepEqual(exactLinkBatch(conflicting, []), []);
  assert.deepEqual(exactLinkBatch(conflicting, [{ person: group.key, contact: f.target('group'), kind: 'confirmed' }]), []);
  const eligible = (row: LinkRow) => row.key !== group.key;
  assert.equal(exactLinkBatch(conflicting, [], linkConflict, addressConflict, eligible).length, 1);
  assert.deepEqual(exactLinkBatch(conflicting, [{ person: group.key, contact: f.target('group'), kind: 'confirmed' }],
    linkConflict, addressConflict, eligible), []);
});

test('bulk drafts survive reload and block competing matches even when filtered', async (t: TestContext) => {
  const read = browserResult(t);
  if (!read) return;
  const f = fixture(t), data = f.review();
  const group = data.rows.find(row => row.label === 'Group Fixture');
  const other = data.rows.find(row => row.members[0].source === 'instagram');
  const bulkTarget = data.contacts.findIndex(contact => contact.id === 'group');
  const review = { ...data, draftScope: `${data.draftScope}-business`, rows: [
    { ...group, bulkTarget, observed: ['phone:+12025550101'] },
    { ...other, bulkTarget, observed: ['phone:+12025550102'] }
  ] };
  assert.deepEqual(exactLinkBatch(review, [], undefined, undefined, row => row.id === other.id)
    .map(decision => decision.person), [other.key]);
  const page = path.join(f.first, 'preview', 'link-people.html');
  fs.writeFileSync(page, f.page(f.first, 'link-people.html').replace(
    /(<script id="link-people-data" type="application\/json">)[^]*?(<\/script>)/,
    (_match, start: string, end: string) => start + JSON.stringify(review) + end));
  const served = await serveHelper(t, path.join(f.first, 'preview'), f.options.sheetFile);
  const result = JSON.parse(read(path.join(f.first, 'preview', 'activity.html'), `${helperKeyScript}
const frame=document.createElement('iframe');
const checks={};
const storage=${JSON.stringify(`heartbeat.linkPeople.v1:${review.draftScope}`)};
let phase=0,saved;
frame.onload=()=>{
  const w=frame.contentWindow,d=frame.contentDocument;
  const confirmed=()=>d.getElementById(${JSON.stringify(group.id)})?.textContent.includes('Link accepted; not yet applied.');
  const bulk=d.getElementById('link-confirm-exact');
  if(phase===2){
    checks.hiddenConflictBlocked=!!d.getElementById(${JSON.stringify(other.id)})&&bulk.disabled;
    bulk.click();
    checks.draftIntact=w.localStorage.getItem(storage)===saved;
    finishBrowserCheck(checks);return;
  }
  if(phase===1){
    checks.resumed=confirmed()&&!d.getElementById('link-export').disabled;
    saved=w.localStorage.getItem(storage);
    w.heartbeatChartPreferences.directoryChoice(${JSON.stringify(group.businessTag)},null).change(true);
    w.heartbeatChartPreferences.directoryChoice(${JSON.stringify(other.businessTag)},null).change(false);
    phase++;frame.src=frame.src+'?group#'+new URLSearchParams([['member',${JSON.stringify(other.id)}]]);return;
  }
  if(!bulk.disabled)throw new Error('Conflicting candidates must prevent bulk confirmation');
  w.heartbeatChartPreferences.directoryChoice(${JSON.stringify(other.businessTag)},null).change(true);
  d.dispatchEvent(new w.Event('heartbeat-chart-identities'));
  bulk.click();
  if(!confirmed())throw new Error('The non-business row should now qualify for bulk confirmation');
  if(d.getElementById('link-status').textContent!=='1 exact match accepted.')throw new Error('Expected plain bulk confirmation status');
  phase++;w.location.reload();
};
frame.src=${JSON.stringify(served('link-people.html'))};
document.body.append(frame);`, served('activity.html')));
  assert.deepEqual(result, { resumed: true, hiddenConflictBlocked: true, draftIntact: true });
});

test('group link review preserves drafts when reload filters a saved batch member', async t => {
  const read = browserResult(t);
  if (!read) return;
  const f = fixture(t), data = f.review();
  const picks: [string, string | null][] = [
    ['Group Fixture', 'group'], ['GroupMe Direct', 'groupme-direct'], ['GroupMe Shared', null]
  ];
  const rows = picks.map(([label, contact]) => {
    const row = data.rows.find(row => row.label === label);
    assert.ok(row, `Missing fixture row for ${label}`);
    return { ...row, bulkTarget: contact === null ? null : data.contacts.findIndex(card => card.id === contact) };
  });
  const page = path.join(f.first, 'preview', 'link-people.html');
  fs.writeFileSync(page, f.page(f.first, 'link-people.html').replace(
    /(<script id="link-people-data" type="application\/json">)[^]*?(<\/script>)/,
    (_match, start: string, end: string) => start + JSON.stringify({ ...data, rows }) + end));
  const served = await serveHelper(t, path.join(f.first, 'preview'), f.options.sheetFile);
  const result = JSON.parse(read(path.join(f.first, 'preview', 'activity.html'), `${helperKeyScript}
const frame=document.createElement('iframe');
const [member,other,shared]=${JSON.stringify(rows.map(row => row.id))};
const otherTag=${JSON.stringify(rows[1].businessTag)};
const storage=${JSON.stringify(`heartbeat.linkPeople.v1:${data.draftScope}`)};
const url=${JSON.stringify(served('link-people.html'))};
const scoped=url+'?group#'+new URLSearchParams([['member',member],['member',shared]]);
let phase=0,batch,single;
const checks={};
frame.onload=()=>{
  const w=frame.contentWindow,d=frame.contentDocument,$=id=>d.getElementById(id);
  const confirmed=id=>$(id)?.textContent.includes('Link accepted; not yet applied.');
  const undo=$('link-undo'),undoBulk=$('link-undo-all'),hidden=$('link-hidden-drafts');
  if(phase===0){
    $('link-confirm-exact').click();
    checks.globalBatchSaved=confirmed(member)&&confirmed(other);
    batch=w.localStorage.getItem(storage);
    w.heartbeatChartPreferences.directoryChoice(otherTag,null).change(true);
    phase++;frame.src=scoped;return;
  }
  if(phase===1){
    checks.batchFilteredOnReload=confirmed(member)&&!$(other)&&
      $('link-status').textContent==='2 new choices saved.'&&!hidden.hidden&&hidden.textContent.startsWith('1 choice hidden');
    checks.scopedBatchUndoDisabled=undo.disabled&&undoBulk.disabled&&
      $('link-group-scope').querySelector('a').textContent==='Show all people';
    undo.click();undoBulk.click();
    checks.scopedBatchIntact=w.localStorage.getItem(storage)===batch;
    $(shared).querySelector('[data-skip]').click();
    const canUndoSkip=!undo.disabled&&undoBulk.disabled&&!$(shared);
    undo.click();
    checks.scopedSkipIsLocal=canUndoSkip&&d.activeElement===$(shared)&&w.localStorage.getItem(storage)===batch;
    $(shared).querySelector('[data-confirm="groupme-shared"]').click();
    const persisted=JSON.parse(w.localStorage.getItem(storage)),original=JSON.parse(batch);
    checks.scopedConfirmKeepsBatch=confirmed(shared)&&persisted.length===original.length+1&&
      JSON.stringify(persisted.slice(0,original.length))===JSON.stringify(original);
    phase++;$('link-group-scope').querySelector('a').click();return;
  }
  if(phase===2){
    const withSingle=w.localStorage.getItem(storage),hint=$('link-undo-note');
    undoBulk.click();
    checks.globalBatchUndoBlocked=undoBulk.disabled&&!hint.hidden&&w.localStorage.getItem(storage)===withSingle;
    undo.click();
    checks.globalUndoKeepsHiddenBatch=!confirmed(shared)&&w.localStorage.getItem(storage)===batch;
    undo.click();
    checks.globalLastUndoBlocksPartialBatch=undo.disabled&&!hint.hidden&&w.localStorage.getItem(storage)===batch;
    $(shared).querySelector('[data-confirm="groupme-shared"]').click();
    const persisted=JSON.parse(w.localStorage.getItem(storage)),original=JSON.parse(batch);
    checks.globalConfirmKeepsBatch=confirmed(shared)&&persisted.length===original.length+1&&
      JSON.stringify(persisted.slice(0,original.length))===JSON.stringify(original);
    const restore=w.heartbeatChartPreferences.directoryChoice(otherTag,null).change(false);
    w.dispatchEvent(new w.StorageEvent('storage',{storageArea:w.localStorage}));
    checks.batchVisibleAgain=!!restore&&confirmed(member)&&confirmed(other)&&confirmed(shared)&&!undoBulk.disabled&&hint.hidden;
    undoBulk.click();
    checks.globalBatchUndo=!confirmed(member)&&!confirmed(other)&&confirmed(shared);
    undo.click();
    $(other).querySelector('[data-confirm="groupme-direct"]').click();
    single=w.localStorage.getItem(storage);
    phase++;frame.src=scoped;return;
  }
  undo.click();undoBulk.click();
  checks.hiddenSingleIntact=undo.disabled&&undoBulk.disabled&&JSON.parse(single).length===1&&
    w.localStorage.getItem(storage)===single;
  checks.groupScopeIsNotAnExclusion=hidden.hidden&&!$('link-export').disabled;
  $(member).querySelector('[data-confirm="group"]').click();
  const all=w.localStorage.getItem(storage);
  const changeOther=value=>{
    w.heartbeatChartPreferences.directoryChoice(otherTag,null).change(value);
    d.dispatchEvent(new w.Event('heartbeat-chart-identities'));
  };
  changeOther(true);
  let exported;
  const NativeBlob=w.Blob;
  w.Blob=class extends NativeBlob{constructor(parts,options){super(parts,options);exported=JSON.parse(parts[0]);}};
  w.HTMLAnchorElement.prototype.click=function(){};
  $('link-export').click();
  checks.excludedManualDraftStaysSaved=!hidden.hidden&&hidden.textContent.startsWith('1 choice hidden')&&
    $('link-status').textContent.includes('1 hidden choice was left out.')&&
    exported.people.length===1&&exported.people[0].displayName==='Group Fixture'&&
    w.localStorage.getItem(storage)===all;
  changeOther(false);
  $('link-export').click();
  checks.restoredManualDraftExports=hidden.hidden&&exported.people.length===2&&w.localStorage.getItem(storage)===all;
  finishBrowserCheck(checks);
};
frame.src=url;
document.body.append(frame);`, served('activity.html')));
  assert.deepEqual(result, { globalBatchSaved: true, batchFilteredOnReload: true, scopedBatchUndoDisabled: true,
    scopedBatchIntact: true, scopedSkipIsLocal: true, scopedConfirmKeepsBatch: true, globalBatchUndoBlocked: true, globalUndoKeepsHiddenBatch: true,
    globalLastUndoBlocksPartialBatch: true, globalConfirmKeepsBatch: true,
    batchVisibleAgain: true, globalBatchUndo: true, hiddenSingleIntact: true, groupScopeIsNotAnExclusion: true,
    excludedManualDraftStaysSaved: true, restoredManualDraftExports: true });
});

test('Sheet review binds unique Gmail mailboxes and auto-joins obvious nicknames individually and unambiguously', t => {
  const f = fixture(t, false, true), review = f.review(), graph = f.graph();
  const row = (label: string) => review.rows.find(row => row.label === label);
  const choice = (label: string, id: string) => row(label)?.choices.find(c => review.contacts[c.contact].id === id);
  const mailbox = graph.nodes.filter(node => node.sheetContactKey === f.target('mailbox'));
  assert.deepEqual(mailbox.map(node => node.label), ['Harper Meadow']);
  assert.equal(mailbox[0].chats.length, 2, 'observed mailbox variants share one Sheet person');
  assert.ok(!review.rows.some(row => row.id === mailbox[0].id), 'equivalent addresses need no review');
  assert.equal(f.triage().find(contact => contact.id === 'mailbox').activity?.day, '2026-11-21');
  const otherDomain = row('fixturerivermeadow+work@example.invalid');
  assert.ok(otherDomain);
  assert.deepEqual(otherDomain.exactTargets, []);
  assert.match(choice(otherDomain.label, 'nongmail').warnings.join(' '), /Observed and saved email or phone differ/);
  const sharedMailbox = row('fixture.prairie@gmail.com');
  assert.ok(sharedMailbox, 'even a literal address match stays unbound when two households list the mailbox');
  assert.equal(sharedMailbox.exactTargets[0].length, 2);
  assert.ok(choice(sharedMailbox.label, 'mailbox-b').evidence.includes('Exact email or phone is shared by multiple contacts'));
  assert.deepEqual(choice(sharedMailbox.label, 'mailbox-b').warnings, []);
  for (const [alias, id, given] of [['Sam', 'nickname', 'Samantha'], ['Bill', 'short-form', 'William']]) {
    const node = graph.nodes.find(node => node.sheetContactKey === f.target(id));
    assert.equal(node?.autoJoinReason, 'nickname', id);
    const joined = review.rows.find(row => row.id === node.id);
    assert.equal(joined?.autoJoin?.text, `${alias} is a nickname for ${given}, same last name`);
    assert.equal(joined.needsDecision, undefined);
    assert.equal(joined.bulkTarget, null);
    assert.ok(!exactLinkBatch(review, []).some(decision => decision.person === joined.key));
  }
  const namesakes = review.rows.filter(row => row.label === 'Alex Summit');
  assert.equal(namesakes.length, 2);
  assert.ok(namesakes.every(person => !person.choices.length));
  assert.deepEqual(row('Chris Orchard').choices, [], 'two plausible short forms stay in manual search');
});

test('curated Sheet nicknames and long first-name prefixes join their chat sources automatically', t => {
  const f = fixture(t);
  const pairs = [
    ['Jonny Fixturepine', 'Jonathan Fixturepine'],
    ['Sammi Fixturebrook', 'Samantha Fixturebrook'],
    ['Gab Fixturehill', 'Gabrielle Fixturehill']
  ];
  const sheet: { tabs: { values: unknown[][] }[] } = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  for (const [i, [, full]] of pairs.entries()) sheet.tabs[0].values.push([`alias-${i}`, full, [], [], [], [], [], '']);
  const names = [...pairs.map(([alias]) => alias), 'Sammi Fixturepark', 'Ga Fixturehill'];
  const records = names.map((name, i): MuseRecency['records'][number] => ({
    chatType: 'one_to_one', reportedChatId: `fictional-alias-${i}`, reportedLatestSentAt: instant(18),
    nativeEvidenceVerified: false, participants: [{ id: null, name }]
  }));
  const museFile = f.save('nickname-muse.json', { ...f.muse, records });
  const groupMeFile = f.save('nickname-groupme.json', { ...f.groupMe, records: pairs.slice(0, 2).map(([name], i) => ({
    chatType: 'one_to_one', reportedChatId: `11_${14 + i}`, reportedLatestSentAt: instant(19),
    participants: [{ id: `${14 + i}`, name }]
  })) });
  const options = { ...f.options, sheetFile: f.save('nickname-sheet.json', sheet), museFiles: [museFile],
    nativeMetaFiles: [f.options.nativeMetaFiles[0], groupMeFile] };
  const output = f.output('nickname-review');
  importContactCSV({ ...options, output });
  const review = f.review(output), graph = f.graph(output);
  const rowFor = (label: string) => review.rows.find(row => row.label === label);
  for (const [[alias, full], reason, platforms] of [[pairs[0], 'nickname', ['groupme', 'messenger']],
    [pairs[1], 'nickname', ['groupme', 'messenger']], [pairs[2], 'first-name-prefix', ['messenger']]] as const) {
    const contact = review.contacts.find(contact => contact.name === full);
    const nodes = graph.nodes.filter(node => node.sheetContactKey === contact.key);
    assert.deepEqual(nodes.map(node => [node.label, node.autoJoinReason, [...node.platforms].sort()]), [[full, reason, platforms]], alias);
    assert.ok(!rowFor(alias), `${alias} is listed under its Sheet name`);
  }
  for (const label of names.slice(pairs.length)) {
    assert.deepEqual(rowFor(label)?.choices, [], label);
    assert.equal(graph.nodes.find(node => node.label === label)?.sheetContactKey, undefined, label);
  }
  const report: ImportReport = JSON.parse(f.page(output, 'contact-import.json'));
  assert.equal(report.identityReview.autoJoinedByReason.nickname, 2);
  assert.equal(report.identityReview.autoJoinedByReason['first-name-prefix'], 1);
});

test('default full-name matching joins across saved sources without confusing namesakes or guesses', (t: TestContext) => {
  const f = fixture(t, false, true);
  const names = ['Harper Meadow', 'Samantha', 'Same Fixture',
    'Multi Source', 'Separated Person', 'Duplicate Ridge', 'Duplicate Ridge', 'Solo'];
  const records = (labels: string[], source: string) => labels.map((name, index) => ({
    chatType: 'one_to_one', reportedChatId: `${source}-fixture-${index}`, reportedLatestSentAt: instant(source === 'messenger' ? 24 : 23),
    ...(source === 'messenger' ? { nativeEvidenceVerified: false } : {}),
    participants: [{ id: source === 'instagram' ? `fixture-${index}` : null, name }]
  }));
  const museFile = f.save('rule-muse.json', { ...f.muse, records: [
    ...f.muse.records.map(record => record.chatType === 'group' && record.reportedChatId === null ?
      { ...record, groupName: 'Fixture Circle' } : record), ...records(names, 'messenger')] });
  const instagram = JSON.parse(fs.readFileSync(f.options.nativeMetaFiles[0], 'utf8'));
  const instagramPeople = records(['Harper Meadow', 'Multi Source', 'Separated Person', 'Duplicate Ridge', 'Solo',
    'River Meadow', 'Jordan Prairie', 'Duplicate Ridge'], 'instagram');
  for (const [index, address] of [[5, 'fixturerivermeadow+work@example.invalid'], [6, 'fixture.prairie@gmail.com']] as const) {
    const observed = instagramPeople[index];
    instagramPeople.push({ ...observed, reportedChatId: `${observed.reportedChatId}-address`,
      participants: [{ id: observed.participants[0].id, name: address }] });
  }
  const instagramFile = f.save('rule-instagram.json', { ...instagram, records: instagramPeople });
  const groupMeFile = f.save('rule-groupme.json', { ...f.groupMe, records: [...f.groupMe.records, {
    chatType: 'one_to_one', reportedChatId: '11_14', participants: [{ name: 'Harper Meadow', id: '14' }],
    reportedLatestSentAt: instant(19)
  }, {
    chatType: 'one_to_one', reportedChatId: '11_15', participants: [{ name: 'Multi Source', id: '15' }],
    reportedLatestSentAt: instant(19)
  }] });
  const selfLinksFile = f.save('same-name.json', { ...JSON.parse(fs.readFileSync(f.options.selfLinksFile, 'utf8')),
    separateNames: ['Separated Person'] });
  const output = f.output('guarded');
  const options = { ...f.options, museFiles: [museFile], nativeMetaFiles: [instagramFile, groupMeFile], selfLinksFile,
    friendshipTagCatalogueFile: f.save('catalogue.json', { schemaVersion: 1, dataClass: 'private', kind: 'friendship-tag-catalogue',
      tags: ['Fixture Circle'] }) };
  importContactCSV({ ...options, output });
  const { nodes } = f.graph(output), review = f.review(output);
  const named = (name: string) => nodes.filter(node => node.label === name);
  assert.equal(named('Harper Meadow').length, 1);
  assert.equal(named('Harper Meadow')[0].sheetContactKey, f.target('mailbox'));
  assert.deepEqual(named('Harper Meadow')[0].platforms.sort(), ['gmail', 'groupme', 'instagram', 'messenger']);
  assert.equal(named('Group Fixture')[0].sheetContactKey, f.target('group'));
  const inferred = review.rows.find(row => row.id === named('Harper Meadow')[0].id);
  assert.ok(inferred);
  assert.deepEqual(inferred.choices.map(choice => [review.contacts[choice.contact].id, choice.blocked]), [['mailbox', false]]);
  assert.equal(inferred.bulkTarget, null);
  // Obvious same-name joins are listed under Joined automatically, not queued for review.
  assert.equal(inferred.autoJoin?.reason, 'same-name');
  assert.doesNotMatch(f.page(output, 'connections.html'), new RegExp(`data-people="[^"]*\\b${inferred.id}\\b[^"]*"[^>]*>Link to a saved contact`));
  assert.deepEqual(named('Multi Source')[0].platforms.sort(), ['groupme', 'instagram', 'messenger']);
  assert.equal(named('Multi Source').length, 1);
  for (const [name, count] of [['Separated Person', 2], ['Duplicate Ridge', 3], ['Same Fixture', 3], ['Solo', 2]] as const)
    assert.equal(named(name).length, count, name);
  const singleName = review.rows.find(row => row.label === 'Samantha');
  assert.deepEqual(singleName.choices, [], 'a first name alone stays in manual search');
  const nickname = nodes.find(node => node.sheetContactKey === f.target('nickname'));
  assert.equal(nickname?.autoJoinReason, 'nickname', 'Sam Valley joins Samantha Valley automatically');
  for (const row of review.rows.filter(row => ['River Meadow', 'Jordan Prairie'].includes(row.label)))
    assert.equal(nodes.find(node => node.id === row.id).sheetContactKey, undefined);
  assert.deepEqual(exactLinkBatch(review, []), []);
  const report: ImportReport = JSON.parse(f.page(output, 'contact-import.json'));
  const counts = report.identityReview;
  assert.ok(counts.autoJoined >= 3 && counts.keptApart >= 3, JSON.stringify(counts));
  assert.ok(counts.autoJoinedByReason.nickname >= 2, JSON.stringify(counts.autoJoinedByReason));
  const { merged, nicknameSuggestions, pairs, sheetNoMessages, unexplainedPairs, unexplainedNoMessages } =
    report.fieldCoverage.duplicates;
  assert.equal(merged, counts.autoJoined);
  assert.ok(nicknameSuggestions <= counts.suggested);
  assert.deepEqual([unexplainedPairs, unexplainedNoMessages], [0, 0]);
  assert.equal(pairs.filter(pair => pair.name === 'duplicate ridge' && pair.reason === 'namesake').length, 3);
  assert.equal(sheetNoMessages.some(row => row.contactKey === f.target('group')), false);
  assert.equal(sheetNoMessages.find(row => row.contactKey === f.target('nongmail'))?.reason, 'conflicting-email');
  assert.equal(sheetNoMessages.find(row => row.contactKey === f.target('mailbox-a'))?.reason, 'conflicting-email');
  assert.equal(sheetNoMessages.some(row => row.contactKey === f.target('mailbox')), false,
    'a dated exact Gmail link does not report a gap');
  const initialReport: ImportReport = JSON.parse(f.page(f.first, 'contact-import.json'));
  const initialGaps = initialReport.fieldCoverage.duplicates.sheetNoMessages;
  assert.deepEqual(initialGaps.filter(row => row.contactKey === f.target('groupme-shared'))
    .map(row => [row.reason, row.person.sources]), [['owner-separate', ['groupme']]],
    'an unlinked Sheet contact and its group-only native namesake are audited without attributing the group activity');
  assert.equal(counts.gainedActivity, 5,
    'group-only, direct and obvious-nickname name matches count, but prior exact Gmail activity does not');
  const activity = (dir: string, id: string) => f.triage(dir).find(contact => contact.id === id).activity;
  assert.deepEqual(activity(output, 'group'),
    { day: '2026-11-24', asOf: '2026-11-26', source: 'Messenger', group: true, days: 0, nameMatched: true, exactName: true });
  assert.deepEqual(activity(output, 'mailbox'),
    { day: '2026-11-24', asOf: '2026-11-26', source: 'Messenger', group: false, days: 5, nameMatched: true, exactName: true });
  assert.equal(activity(output, 'same-a'), null, 'namesake does not gain activity');
  const triage = f.data<{ suggestionGroups?: { name: string | null; members: string[] }[]; contacts: { id: string; shared?: number[] }[] }>(
    output, 'triage.html', 'friendship-tag-data');
  assert.equal(triage.contacts.find(contact => contact.id === 'group').shared, undefined);
  assert.equal(triage.suggestionGroups?.some(({ name, members }) => name === 'Fixture Circle' && members.includes('group')) ?? false, false);
  const reachMembers = (directory: string) => f.data<ReachOutData>(directory, 'dashboard.html', 'reach-out-data').candidates
    .flatMap(candidate => candidate.members);
  const reach = reachMembers(output).find(member => member.exclusionId === 'mailbox');
  assert.deepEqual(reach.direct.filter(row => row.nameMatched && row.platform !== 'Gmail').map(({ day, platform }) => [day, platform]).sort(), [
    ['2026-11-19', 'GroupMe'],
    ['2026-11-23', 'Instagram'], ['2026-11-24', 'Messenger']
  ]);
  assert.ok(reach.direct.some(row => row.day === '2026-11-21' && row.platform === 'Gmail' && !row.nameMatched));
  assert.equal(reach.connectionId, named('Harper Meadow')[0].id);
  assert.equal(named('Harper Meadow')[0].lastActivity?.slice(0, 10), '2026-11-24');
  assert.notEqual(named('Harper Meadow')[0].ring, 'unknown');
  const groupReach = reachMembers(output).find(member => member.exclusionId === 'group');
  assert.equal(named('Group Fixture')[0].inferredSheetLink, true);
  assert.equal(groupReach.connectionId, named('Group Fixture')[0].id, 'a name match can still point to the chart');
  assert.equal(groupReach.connectionActions, undefined, 'a name-only chart match cannot expose saved methods or actions');
  assert.deepEqual(groupReach.direct, []);
  assert.ok(!f.reach(output).includes('group'), 'recent name-matched group chat activity counts as contact');
  assert.ok(!f.reach(output).includes('mailbox'), 'recent direct name-matched activity counts in the reconnect queue');
  const person = f.page(output, 'people.html').match(/<li data-contact [^>]*data-name="Harper Meadow">[^]*?<\/li>/)?.[0];
  assert.ok(person);
  assert.match(person, /data-contact-day="2026-11-24"/);
  assert.match(person, /(?:Last contacted: Nov 24, 2026 · Messenger|Contacted Nov 24 on Messenger)/);
  assert.doesNotMatch(person, /matched by name|Possible contact/);
  assert.ok(person.includes(`data-connection="${named('Harper Meadow')[0].id}"`));

  const contact = f.target('mailbox');
  const prior = f.output('inferred-extension');
  const saved = { ...v3Review(review), people: [{
    displayName: 'Harper Meadow', members: [{ source: 'google-contacts', sourceKey: contact },
      ...inferred.members.filter(member => member.source === 'instagram')]
  }] };
  importContactCSV({ ...options, output: prior, peopleLinksFile: f.save('prior-instagram.json', saved) });
  const extension = f.review(prior);
  const addition = extension.rows.find(row => row.label === 'Harper Meadow' && row.inferredTarget !== undefined);
  assert.ok(addition);
  const extended = linkPeopleFile(extension, [{ person: addition.key, contact, kind: 'confirmed' }], now);
  assert.equal(extended.people.length, 1);
  assert.deepEqual([...new Set(extended.people[0].members.map(member => member.source))].sort(),
    ['gmail', 'google-contacts', 'groupme', 'instagram', 'messenger']);
  const rebuilt = f.output('extended');
  importContactCSV({ ...options, output: rebuilt, peopleLinksFile: f.save('extended-approval.json', extended) });
  assert.deepEqual(f.review(rebuilt).savedPeople, extended.people);
  assert.deepEqual(f.review(rebuilt).applied, [0]);
  assert.ok(f.graph(rebuilt).nodes.some(node => node.label === 'Harper Meadow' && node.confirmed && node.platforms.length === 4));
  assert.equal(reachMembers(rebuilt).find(member => member.exclusionId === 'mailbox').connectionActions, true,
    'a confirmed link enables actions for the saved person');

  const confirmed = f.output('separately-confirmed');
  const legacyPeople = [{
    displayName: 'Multi Source', carriedLegacy: true, members: [{ source: 'gmail', address: 'other@example.invalid' },
      { source: 'messenger', reportedChatId: `messenger-fixture-${names.indexOf('Multi Source')}`, participantIndex: 0, participantName: 'Multi Source' }]
  }, {
    displayName: 'MULTI SOURCE', carriedLegacy: true, members: [{ source: 'groupme', userId: '15' },
      { source: 'instagram', reportedChatId: 'instagram-fixture-1', participantIndex: 0, participantName: 'Multi Source' }]
  }] satisfies ConfirmedPerson[];
  const approvals = { ...v3Review(review), people: legacyPeople };
  importContactCSV({ ...options, output: confirmed, peopleLinksFile: f.save('separately-confirmed.json', approvals) });
  const reopened = f.output('separately-confirmed-v4');
  importContactCSV({ ...options, output: reopened, peopleLinksFile: path.join(confirmed, 'preview', 'people-links.json') });
  assert.deepEqual(f.review(reopened).reviewAttention, []);
  assert.equal(f.graph(reopened).nodes.filter(node => node.label.toLowerCase() === 'multi source' && node.confirmed).length, 2);
  const confirmedReport: ImportReport = JSON.parse(f.page(reopened, 'contact-import.json'));
  const confirmedPairs = confirmedReport.fieldCoverage.duplicates.pairs;
  assert.deepEqual(confirmedPairs.filter(pair => pair.name === 'multi source').map(pair => pair.reason), ['owner-separate']);

  const rejected = f.output('guarded-rejected');
  const rejection = linkPeopleFile(review, [{ person: inferred.key, contact: f.target('mailbox'), kind: 'rejected' }], now);
  const verifyRejection = (folder: string, peopleLinksFile: string) => {
    importContactCSV({ ...options, output: folder, peopleLinksFile });
    const people = f.graph(folder).nodes.filter(node => node.label === 'Harper Meadow');
    assert.equal(people.length, 2);
    assert.deepEqual(people.find(node => node.sheetContactKey === contact)?.platforms, ['gmail']);
    assert.deepEqual(people.find(node => !node.sheetContactKey)?.platforms.sort(), ['groupme', 'instagram', 'messenger']);
    assert.deepEqual(activity(folder, 'mailbox'),
      { day: '2026-11-21', asOf: '2026-11-26', source: 'Gmail', group: false, days: 2 });
    assert.ok(reachMembers(folder).find(member => member.exclusionId === 'mailbox').direct.every(row => !row.nameMatched));
  };
  verifyRejection(rejected, f.save('reviewed-rejection.json', rejection));

  const earlier = f.output('earlier-rejection');
  const file = { ...v3Review(review), rejections: [{ person: 'f'.repeat(64), contact: f.target('mailbox') }] };
  verifyRejection(earlier, f.save('earlier-group-rejection.json', file));
});

test('an unexplained name collision writes only local diagnostics and publishes no preview', t => {
  const f = fixture(t), output = f.output('unexplained');
  const original: { separateNames: string[] } = JSON.parse(fs.readFileSync(f.options.selfLinksFile, 'utf8'));
  const selfLinksFile = f.save('hidden-name.json', { ...original,
    separateNames: original.separateNames.filter(name => name !== 'Group Fixture'), hiddenNames: ['Group Fixture'] });
  assert.throws(() => importContactCSV({ ...f.options, selfLinksFile, output }),
    (error: Error & { code?: string }) => error.code === 'unexplained_duplicate_people' && !error.message.includes('Group Fixture'));
  assert.deepEqual(fs.readdirSync(output).sort(), ['coverage-ledger.json', 'duplicate-coverage.failed.json']);
  const report: FieldCoverageReport['duplicates'] = JSON.parse(fs.readFileSync(path.join(output, 'duplicate-coverage.failed.json'), 'utf8'));
  assert.ok(report.pairs.some(pair => pair.name === 'group fixture' && pair.reason === null));
});

test('a pre-equivalence mailbox approval is held through later exports until the member is re-reviewed', (t: TestContext) => {
  const f = fixture(t, false, true);
  const email = 'fixtureharpermeadow+work@googlemail.com';
  const approvedAlias = 'fixtureharpermeadow@gmail.com';
  const original = v3Review(f.review());
  const groupMe = f.review().rows.find(row => row.label === 'GroupMe Direct');
  const people = [...linkPeopleFile(f.review(), [{ person: groupMe.key, contact: f.target('groupme-direct'),
    kind: 'confirmed' }], now).people.map(({ displayName, members }) => ({ displayName, members })), {
    displayName: 'Older Fixture', members: [{ source: 'google-contacts', sourceKey: f.target('older') },
      { source: 'gmail', address: email }]
  }, {
    displayName: 'Harper Meadow', members: [{ source: 'google-contacts', sourceKey: f.target('mailbox') },
      { source: 'gmail', address: approvedAlias }]
  }];
  const rebuild = (name: string, links: unknown) => {
    const output = f.output(name);
    importContactCSV({ ...f.options, output, peopleLinksFile: f.save(`${name}.json`, links) });
    return f.review(output);
  };
  const view = rebuild('held-mailbox', { ...original, people });
  const reversed = rebuild('held-mailbox-reversed', { ...original, people: [...people].reverse() });
  const row = view.rows.find(row => row.label === email);
  assert.match(row.warnings.join(' '), /review this link again/i);
  assert.ok(reversed.rows.some(other => other.key === row.key && other.warnings.some(warning => /review this link again/i.test(warning))));
  assert.equal(view.people.length, 2, 'unaffected approvals, including another spelling of the mailbox, are preserved');
  assert.equal(row.bulkTarget, null);
  assert.ok(row.choices.some(choice => choice.evidence.includes('Same Gmail mailbox')));
  const candidate = { person: row.key, contact: f.target('mailbox') };
  const unrelated = view.rows.find(row => row.label === 'Group Fixture');
  const next = rebuild('unrelated-export', linkPeopleFile(view, [
    { person: unrelated.key, contact: f.target('group'), kind: 'confirmed' }
  ], now));
  assert.ok(next.rows.some(row => row.key === candidate.person), 'unrelated decisions cannot reattach a held member');
  const rejected = rebuild('declined-mailbox', linkPeopleFile(view, [{ ...candidate, kind: 'rejected' }], now));
  assert.ok(rejected.rows.some(row => row.key === candidate.person));
  assert.deepEqual(rejected.rejections, [{ ...row.identity, contact: candidate.contact, label: row.label }]);
  const pendingFor = (data: LinkPeopleData) => pendingLinkSuggestions({
    ...data, rows: data.rows.filter(item => item.key === candidate.person)
  }).suggested;
  assert.equal(pendingFor(view), 1);
  assert.equal(pendingFor(rejected), 0, 'a rejected mailbox stays held without counting as pending');
  const confirmed = rebuild('confirmed-mailbox', linkPeopleFile(view, [{ ...candidate, kind: 'confirmed' }], now));
  assert.equal(confirmed.mailboxReviewRefs.length, 0);
  assert.ok(!confirmed.rows.some(row => row.key === candidate.person));
  const mailbox = confirmed.people.filter(person => person.displayName === 'Harper Meadow');
  assert.deepEqual(mailbox.flatMap(person => person.members).filter(member => member.source === 'gmail').map(member => member.address).sort(),
    [email, approvedAlias].sort());
});

test('holding a mailbox alias does not invalidate an approval for another participant in its chat', (t: TestContext) => {
  const f = fixture(t, false, true), alias = 'fixtureharpermeadow+team@googlemail.com', reportedChatId = 'synthetic-mailbox-group';
  const names = ['Harper Meadow', alias];
  const museFile = f.save('mailbox-group.json', { ...f.muse, records: [{ chatType: 'group', reportedChatId,
    reportedLatestSentAt: instant(24), nativeEvidenceVerified: false,
    participants: names.map((name): MuseRecency['records'][number]['participants'][number] => ({ name, id: null })) }] });
  const options = { ...f.options, museFiles: [museFile] };
  const baseline = f.output('mailbox-group-baseline');
  importContactCSV({ ...options, output: baseline });
  const review = v3Review(f.review(baseline));
  const people = ['Harper Meadow', 'Older Fixture'].map((displayName, participantIndex) => ({ displayName, members: [
    { source: 'google-contacts', sourceKey: f.target(participantIndex === 0 ? 'mailbox' : 'older') },
    { source: 'messenger', reportedChatId, participantIndex, participantName: names[participantIndex] }
  ] }));
  for (const [index, approvals] of [people, [...people].reverse()].entries()) {
    const output = f.output(`mailbox-group-${index}`);
    importContactCSV({ ...options, output,
      peopleLinksFile: f.save(`mailbox-group-approvals-${index}.json`, { ...review, people: approvals }) });
    const result = f.review(output);
    assert.deepEqual(result.people.map(person => person.displayName), ['Harper Meadow']);
    assert.ok(result.rows.some(row => row.label === alias && row.warnings.some(warning => /review this link again/i.test(warning))));
  }
});

test('older approvals to newly recognized owner aliases are held without dropping other approvals', (t: TestContext) => {
  const f = fixture(t), base = f.review(), account = 'fixture.owner@gmail.com';
  const gmail = JSON.parse(fs.readFileSync(f.options.gmailFile, 'utf8'));
  const gmailFile = f.save('owner-gmail.json', { ...gmail, account });
  const sheet = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  const group = base.rows.find(row => row.label === 'Group Fixture');
  const direct = base.rows.find(row => row.label === 'GroupMe Direct');
  const people = linkPeopleFile(base, [
    { person: group.key, contact: f.target('group'), kind: 'confirmed' },
    { person: direct.key, contact: f.target('groupme-direct'), kind: 'confirmed' }
  ], now).people.map(({ displayName, members }) => ({ displayName, members }));
  for (const address of ['fixtureowner+home@googlemail.com', account]) {
    sheet.tabs[0].values.find((row: unknown[]) => row[0] === 'group')[3].push({ label: 'Home', value: address });
    const options = { ...f.options, gmailFile, sheetFile: f.save('owner-sheet.json', sheet) };
    const baseline = f.output(`owner-baseline-${address}`);
    importContactCSV({ ...options, output: baseline });
    const input = { ...options, output: f.output(`owner-review-${address}`),
      peopleLinksFile: f.save('owner-approvals.json', { ...v3Review(f.review(baseline)), people }) };
    if (address === account) {
      assert.throws(() => importContactCSV(input), /visible, non-owner Sheet contact/);
    } else {
      importContactCSV(input);
      const rebuilt = f.review(input.output);
      assert.deepEqual(rebuilt.people.map(person => person.displayName), ['GroupMe Direct']);
      assert.ok(rebuilt.rows.find(row => row.label === group.label).warnings.some(warning => /review this link again/i.test(warning)));
      assert.ok(!rebuilt.contacts.some(contact => contact.id === 'group'));
    }
  }
  const alias = 'fixtureowner+home@googlemail.com';
  const observedGmailFile = f.save('owner-alias-observed.json', { ...gmail, account,
    observations: [...gmail.observations, { ...gmail.observations[0], to: [alias] }] });
  const options = { ...f.options, gmailFile: observedGmailFile };
  const baseline = f.output('owner-alias-observed');
  importContactCSV({ ...options, output: baseline });
  const original = v3Review(f.review(baseline));
  const output = f.output('owner-alias-member');
  importContactCSV({ ...options, output, peopleLinksFile: f.save('owner-alias-member.json', { ...original, people: [
    people.find(person => person.displayName === 'GroupMe Direct'),
    { displayName: 'Group Fixture', members: [{ source: 'google-contacts', sourceKey: f.target('group') },
      ...group.members, { source: 'gmail', address: alias }] }
  ] }) });
  assert.deepEqual(f.review(output).people.map(person => person.displayName), ['GroupMe Direct']);
  assert.ok(f.review(output).rows.find(row => row.label === group.label).warnings.some(warning => /review this link again/i.test(warning)));
  assert.ok(!f.graph(output).nodes.some(node => node.label === alias), 'the owner alias stays hidden');

  const reportedChatId = 'owner-alias-chat';
  const museFile = f.save('owner-alias-messenger.json', { ...f.muse, records: [...f.muse.records,
    { chatType: 'one_to_one', reportedChatId, reportedLatestSentAt: instant(25), nativeEvidenceVerified: false,
      participants: [{ name: alias, id: null }] }] });
  const nativeBaseline = f.output('owner-alias-native-baseline');
  importContactCSV({ ...options, museFiles: [museFile], output: nativeBaseline });
  const nativeOutput = f.output('owner-alias-native');
  importContactCSV({ ...options, museFiles: [museFile], output: nativeOutput,
    peopleLinksFile: f.save('owner-alias-native.json', { ...v3Review(f.review(nativeBaseline)), people: [
      people.find(person => person.displayName === 'GroupMe Direct'),
      { displayName: 'Group Fixture', members: [{ source: 'google-contacts', sourceKey: f.target('group') },
        { source: 'messenger', reportedChatId, participantIndex: 0, participantName: alias }] }
    ] }) });
  assert.deepEqual(f.review(nativeOutput).people.map(person => person.displayName), ['GroupMe Direct']);
  assert.ok(!f.review(nativeOutput).rows.some(row => row.label === alias));
  const reach = f.data<ReachOutData>(nativeOutput, 'dashboard.html', 'reach-out-data').candidates
    .flatMap(candidate => candidate.members).find(member => member.exclusionId === 'group');
  assert.deepEqual(reach.direct, []);

  const legacyChatIds = [reportedChatId, 'second-owner-alias-chat'];
  const legacyRecords = legacyChatIds.map((id): MuseRecency['records'][number] => ({
    chatType: 'one_to_one', reportedChatId: id, reportedLatestSentAt: instant(25), nativeEvidenceVerified: false,
    participants: [{ name: alias, id: null }]
  }));
  const legacyMuse = f.save('owner-alias-legacy-messenger.json', { ...f.muse, records: [...f.muse.records, ...legacyRecords] });
  const legacyOutput = f.output('owner-alias-legacy');
  importContactCSV({ ...options, museFiles: [legacyMuse], output: legacyOutput,
    peopleLinksFile: f.save('owner-alias-legacy.json', { schemaVersion: 1, kind: original.kind, dataClass: 'private', confirmedAt: now,
      people: [{ displayName: 'Legacy Owner Alias', members: legacyChatIds.map(id => ({
        source: 'messenger', reportedChatId: id, participantIndex: 0, participantName: alias }))
      }, { displayName: 'Separate Approval', members: [{ source: 'groupme', userId: '12' },
        { source: 'gmail', address: 'other@example.invalid' }] }] }) });
  const legacy = f.review(legacyOutput);
  assert.deepEqual(legacy.people.map(person => person.displayName), ['Separate Approval']);
  assert.ok(legacy.reviewAttention.some(item => item.label === 'Legacy Owner Alias'));
  assert.ok(!f.graph(legacyOutput).nodes.some(node => node.label === 'Legacy Owner Alias'));
});

test('Sheet refresh re-reviews a literal Gmail spelling transferred within a shared mailbox', (t: TestContext) => {
  const f = fixture(t, false, true), view = f.review();
  const row = view.rows.find(row => row.label === 'fixture.prairie@gmail.com');
  const file = linkPeopleFile(view, [{ person: row.key, contact: f.target('mailbox-a'), kind: 'confirmed' }], now);
  const peopleLinksFile = f.save('prior-literal.json', file);
  const workbook = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  workbook.tabs[0].values.find((row: unknown[]) => row[0] === 'mailbox-a')[3][0].value = 'fixtureprairie+other@gmail.com';
  workbook.tabs[0].values.find((row: unknown[]) => row[0] === 'mailbox-b')[3][0].value = 'fixture.prairie@gmail.com';
  const output = f.output('transferred-literal');
  importContactCSV({ ...f.options, sheetFile: f.save('fresh-sheet.json', workbook), reviewedSheetFile: f.options.sheetFile,
    peopleLinksFile, output });
  assert.deepEqual(f.review(output).people, []);
  assert.ok(f.review(output).rows.some(next => next.key === row.key && next.exactTargets[0].length === 2));
});

test('real offline drafts, undo and export rebuild the chart, triage, People and reach-out from saved evidence', async t => {
  const read = browserResult(t);
  if (!read) return;
  const f = fixture(t, false, true), data = f.review(), direct = data.rows[0];
  // A cautioned suggestion stays in individual review and is never bulk-eligible.
  const cautioned = data.rows.find(row => row.label === 'fixturerivermeadow+work@example.invalid');
  const group = data.rows.find(row => row.label === 'Group Fixture');
  const native = data.rows.find(row => row.members[0].source === 'instagram');
  const groupMeDirect = data.rows.find(row => row.label === 'GroupMe Direct');
  const groupMeShared = data.rows.find(row => row.label === 'GroupMe Shared');
  const number = data.rows.find(row => row.label === phone);
  const repeated = data.rows.filter(row => row.label === 'Same Fixture');
  const served = await serveHelper(t, path.join(f.first, 'preview'), f.options.sheetFile);
  const reviewURL = served('link-people.html'), chartURL = served('connections.html');
  const groupReviewURL = `${reviewURL}#${new URLSearchParams([['member', group.id], ['member', cautioned.id]])}`;
  const result: { file: ReturnType<typeof linkPeopleFile> } =   JSON.parse(read(path.join(f.first, 'preview', 'activity.html'), `${helperKeyScript}
const frame=document.createElement('iframe');
let phase=0;
function check(ok,message){if(!ok)throw new Error(message);}
frame.width='797';
frame.onload=()=>{
  const w=frame.contentWindow,d=frame.contentDocument;
  if(phase===0){
    phase++;
    d.querySelector('[data-network-node="${cautioned.id}"]').dispatchEvent(new w.MouseEvent('click',{bubbles:true}));
    const link=d.getElementById('link-person');
    check(!link.hidden&&link.textContent==='Link to a saved contact'&&
      link.href===${JSON.stringify(`${reviewURL}?search=1#${cautioned.id}`)},'selected chart person links to its review search');
    check(d.getElementById('connection-link-review').hidden,'eligible row offers one link review action');
    link.click();
    return;
  }
  const card=id=>d.getElementById(id);
  const control=(id,kind,contact)=>card(id).querySelector('[data-'+kind+'="'+contact+'"]');
  const search=(id,text)=>{const row=card(id),input=row.querySelector('input'),panel=input.closest('.link-other');
    if(panel.tagName==='DETAILS')panel.open=true;
    else if(panel.hidden)row.querySelector('[aria-controls="'+panel.id+'"]').click();
    input.value=text;input.dispatchEvent(new w.Event('input'));return panel;};
  const fits=width=>d.documentElement.clientWidth<=width&&d.documentElement.scrollWidth<=d.documentElement.clientWidth;
  if(phase===1){
    phase++;
    const row=card(${JSON.stringify(cautioned.id)}),input=row.querySelector('input[type=search]');
    check(input.closest('details').open,'chart deep link opens the selected person search');
    check(input.value===${JSON.stringify(cautioned.label)},'chart deep link prefills the selected person search');
    check(d.activeElement===input,'chart deep link focuses the selected person search, not '+d.activeElement?.tagName);
    check(row.textContent.includes('Observed and saved email or phone differ')&&!row.querySelector('[data-confirm="nongmail"]').disabled,
      'a cautioned suggestion is shown for individual review');
    const date=row.querySelector('.link-meta time');
    check(date?.dateTime==='2026-11-19'&&date.textContent==='Nov 19, 2026'&&
      !row.innerText.includes(date.dateTime),'Review links shows a readable date and keeps the ISO day in the date attribute');
    check(fits(797),'797px layout fits');
    frame.src=${JSON.stringify(groupReviewURL)};
    return;
  }
  if(phase===2){
    phase++;
    check(!!card(${JSON.stringify(group.id)})&&!!card(${JSON.stringify(cautioned.id)})&&
      !card(${JSON.stringify(native.id)})&&!d.getElementById('link-group-scope').hidden,
      'group link review shows only the requested members');
    frame.width='320';
    frame.src=${JSON.stringify(`${reviewURL}?compact#${direct.id}`)};
    return;
  }
  if(phase===3){
    phase++;
    check(fits(320),'320px layout fits');
    const namesakes=${JSON.stringify(repeated.map(row => ({ id: row.id, tag: row.businessTag })))};
    const change=w.heartbeatChartPreferences.directoryChoice(namesakes[0].tag,null).change(true);
    d.dispatchEvent(new w.Event('heartbeat-chart-identities'));
    check(change&&!card(namesakes[0].id)&&card(namesakes[1].id),'marking a graph namesake excludes only that person');
    check(change(),'undo restores the graph namesake');
    d.dispatchEvent(new w.Event('heartbeat-chart-identities'));
    check(search(${JSON.stringify(number.id)},'Group Fixture').querySelector('[data-confirm]').disabled,'contradictory exact phone blocks search confirmation');
    check(fits(320),'expanded search layout fits');
    const confirm=control(${JSON.stringify(direct.id)},'confirm','same-b');
    confirm.focus();check(d.activeElement===confirm,'confirmation is keyboard focusable');
    const directId=${JSON.stringify(direct.id)},storage=${JSON.stringify(`heartbeat.linkPeople.v1:${data.draftScope}`)};
    for(const id of ['same-a','same-b'])
      check(control(directId,'confirm',id).closest('li').textContent.includes('Contact ID: '+id),'namesakes show their distinct Sheet IDs');
    const initial=w.localStorage.getItem(storage),skip=()=>card(directId).querySelector('[data-skip]').click();
    check(card(directId).querySelectorAll('.link-comparison .ui-avatar').length>=2&&confirm.textContent==='Same person',
      'both people have a visible comparison and a plainly named confirm action');
    skip();
    check(!card(directId)&&!d.getElementById('link-skipped').hidden&&w.localStorage.getItem(storage)===initial,
      'skip only defers the displayed row and never saves a decision');
    d.getElementById('link-undo').click();
    check(d.activeElement===card(directId)&&d.getElementById('link-skipped').hidden,'undo restores the skipped row and its focus');
    skip();
    d.querySelector('#link-skipped summary').click();
    d.querySelector('#link-skipped button').click();
    check(d.activeElement===card(directId)&&w.localStorage.getItem(storage)===initial,'review now restores the row without changing drafts');
    const none=card(directId).querySelector('[data-none]');
    check(card(directId).querySelector('h2').textContent.startsWith('Who is ')&&
      card(directId).querySelector('.link-context').textContent.includes('This Gmail chat is not linked'),
      'card starts with a clear question');
    none.click();
    const rejected=JSON.parse(w.localStorage.getItem(storage)).filter(d=>d.kind==='rejected');
    check(rejected.length===2&&!card(directId).querySelector('[data-confirm]'),'none rejects both visible candidates');
    const NativeBlob=w.Blob,nativeClick=w.HTMLAnchorElement.prototype.click;
    let noneExport;
    w.Blob=class extends NativeBlob{constructor(parts,options){super(parts,options);noneExport=JSON.parse(parts[0]);}};
    w.HTMLAnchorElement.prototype.click=function(){};
    d.getElementById('link-export').click();
    w.Blob=NativeBlob;w.HTMLAnchorElement.prototype.click=nativeClick;
    const stable=${JSON.stringify(direct.identity)};
    const contactIds=${JSON.stringify([f.target('same-a'), f.target('same-b')].sort())};
    check(noneExport?.schemaVersion===4&&noneExport.rejections.length===2&&
      JSON.stringify(noneExport.rejections.map(r=>r.contact).sort())===JSON.stringify(contactIds)&&
      noneExport.rejections.every(r=>r.person===stable.person&&
        JSON.stringify(r.accounts??noneExport.rejections[r.identityFrom]?.accounts)===JSON.stringify(stable.accounts)),
      'export contains both stable pair rejections but not the browser-only decision marker');
    d.getElementById('link-undo').click();
    check(control(directId,'confirm','same-a')&&control(directId,'confirm','same-b'),'one undo restores both candidates');
    const noMatch=card(${JSON.stringify(native.id)});
    const buttons=[...noMatch.querySelectorAll('.link-unmatched-actions :is(a,button)')];
    const unmatched=noMatch.closest('.link-unmatched');
    check(unmatched===d.getElementById('link-rows').lastElementChild&&
      unmatched.querySelector('h2').textContent==='No suggested matches ('+unmatched.querySelectorAll('.link-row').length+')'&&
      !unmatched.contains(card(directId)),'unmatched people follow suggested people with a count');
    check(noMatch.querySelector('h2').textContent.startsWith('No Sheet match suggested for ')&&
      !noMatch.querySelector('[data-none],.link-comparison')&&
      buttons.map(b=>b.textContent).join('|')==='Add to Sheet|Find in Sheet|Not someone I track|Later'&&
      buttons[0].classList.contains('ui-primary')&&buttons[0].href.includes('/spreadsheets/d/synthetic-review-sheet/'),
      'unmatched card has three choices and a quiet Later, without fake suggestions');
    const input=noMatch.querySelector('input[type=search]');
    check(input.closest('.link-other').hidden,'inline search starts closed');
    buttons[1].click();
    check(!input.closest('.link-other').hidden&&d.activeElement===input,'Find opens and focuses search');
    buttons[2].click();
    check(!card(noMatch.id)&&d.activeElement?.textContent==='Undo'&&d.getElementById('link-export').disabled,
      'not tracking hides the person, focuses Undo and does not export a rejection');
    w.location.reload();
    return;
  }
  if(phase===4){
    phase++;
    const directId=${JSON.stringify(direct.id)},storage=${JSON.stringify(`heartbeat.linkPeople.v1:${data.draftScope}`)};
    const nativeId=${JSON.stringify(native.id)};
    check(!card(nativeId)&&!d.getElementById('link-not-tracking').hidden,'the helper preserves the choice across reload');
    d.querySelector('#link-not-tracking button').click();
    check(d.activeElement===card(nativeId)&&d.getElementById('link-not-tracking').hidden,'Undo restores the person and focus');
    const trackingScope=JSON.parse(d.getElementById('link-people-data').textContent).trackingScope;
    const absentKey=trackingScope+'a'.repeat(64);
    w.localStorage.setItem(absentKey,JSON.stringify({label:'Former Review Fixture',members:['a'.repeat(64)]}));
    w.dispatchEvent(new w.Event('storage'));
    const former=d.querySelector('#link-not-tracking button[aria-label="Undo hiding Former Review Fixture"]');
    check(former,'an exclusion stays undoable when the person is absent from the review queue');
    former.click();
    check(w.localStorage.getItem(absentKey)===null,'Undo clears the exclusion without a review row');
    card(nativeId).querySelector('[data-skip]').click();
    check(!card(nativeId)&&!d.getElementById('link-skipped').hidden,'Later defers this person');
    d.getElementById('link-undo').click();
    check(card(nativeId)&&d.getElementById('link-skipped').hidden,'Later can be undone without a saved choice');
    const searched=search(directId,'Group Fixture');
    check(searched.open&&searched.querySelector('[data-confirm="group"]'),'a manual search result is visible');
    card(directId).querySelector('[data-none]').click();
    const withSearch=JSON.parse(w.localStorage.getItem(storage)).filter(d=>d.kind==='rejected');
    check(withSearch.length===3&&withSearch.some(d=>d.contact===${JSON.stringify(f.target('group'))}),
      'none also rejects visible Sheet search results');
    d.getElementById('link-undo').click();
    check(!JSON.parse(w.localStorage.getItem(storage)).some(d=>d.kind==='rejected'),
      'undo restores suggestions and search rejections together');
    control(${JSON.stringify(direct.id)},'confirm','same-b').click();
    check(card(${JSON.stringify(direct.id)}).textContent.includes('Link accepted; not yet applied.'),'one click saves a draft');
    d.getElementById('link-undo').click();
    check(control(directId,'confirm','same-a')&&control(directId,'confirm','same-b'),'undo restores confirmation choices');
    control(${JSON.stringify(direct.id)},'confirm','same-b').click();
    check(d.getElementById('link-confirm-exact').disabled&&d.getElementById('link-exact-list').children.length===0,
      'bulk excludes namesakes, marked-separate names and cautioned matches');
    control(${JSON.stringify(group.id)},'confirm','group').click();
    check(card(${JSON.stringify(group.id)}).textContent.includes('Link accepted; not yet applied.'),'a marked-separate name can be reviewed individually');
    d.getElementById('link-undo').click();
    check(control(${JSON.stringify(group.id)},'confirm','group')&&
      card(${JSON.stringify(direct.id)}).textContent.includes('Link accepted; not yet applied.'),'undo preserves earlier decisions');
    control(${JSON.stringify(repeated[0].id)},'confirm','same-a').click();
    check(control(${JSON.stringify(repeated[1].id)},'confirm','same-a').disabled,'distinct chat slots cannot share a target');
    d.getElementById('link-undo').click();
    search(${JSON.stringify(native.id)},'Native Fixture').querySelector('[data-confirm]').click();
    control(${JSON.stringify(groupMeDirect.id)},'confirm','groupme-direct').click();
    check(search(${JSON.stringify(groupMeShared.id)},'GroupMe Direct').querySelector('[data-confirm]').disabled,
      'distinct GroupMe participants in one chat cannot share a target');
    control(${JSON.stringify(group.id)},'confirm','group').click();
    control(${JSON.stringify(groupMeShared.id)},'confirm','groupme-shared').click();
    const drafts=JSON.parse(w.localStorage.getItem(storage));
    drafts.push(${JSON.stringify({ person: cautioned.key, contact: f.target('nongmail'), kind: 'confirmed', batch: 900 })});
    w.localStorage.setItem(storage,JSON.stringify(drafts));
    w.location.reload();
    return;
  }
  check(card(${JSON.stringify(direct.id)}).textContent.includes('Link accepted; not yet applied.'),'draft restored after reload');
  check(card(${JSON.stringify(groupMeShared.id)}).textContent.includes('Link accepted; not yet applied.'),'individual draft restored');
  check(!card(${JSON.stringify(cautioned.id)}).textContent.includes('Link accepted; not yet applied.')&&
    !d.getElementById('link-hidden-drafts').hidden,'ineligible old bulk draft stayed in individual review');
  let json,filename;
  const NativeBlob=w.Blob;
  w.Blob=class extends NativeBlob{constructor(parts,options){super(parts,options);json=parts[0];}};
  w.URL.createObjectURL=()=> 'blob:synthetic-review';
  w.HTMLAnchorElement.prototype.click=function(){filename=this.download;};
  d.getElementById('link-export').click();
  check(filename==='people-links.json'&&json,'download contains reviewed file');
  finishBrowserCheck({file:JSON.parse(json)});
};
frame.src=${JSON.stringify(chartURL)};
document.body.append(frame);`, served('activity.html')));
  assert.deepEqual(result.file.rejections, [], 'the earlier no-match decision was undone');
  assert.ok(!result.file.people.some(person => person.displayName === 'River Meadow'));
  assert.deepEqual(result.file.people.find(person => person.displayName === 'GroupMe Direct').members[1],
    { source: 'groupme', userId: '12' });
  const links = f.save('people-links.json', result.file), next = f.output('rebuilt');
  const rebuilt = await cli(path.join(__dirname, 'contact-csv.ts'), ['--sheet', f.options.sheetFile, '--gmail', f.options.gmailFile,
    '--muse', f.options.museFiles[0], ...f.options.nativeMetaFiles.flatMap(file => ['--native-meta', file]), '--self-links', f.options.selfLinksFile,
    '--time-zone', 'UTC', '--people-links', links, '--output', next]);
  assert.equal(rebuilt.status, 2, rebuilt.stderr);
  assert.equal(f.triage(next)[0].id, 'same-b');
  assert.equal(f.triage(next)[0].activity.days, 2);
  assert.equal(f.triage(next)[0].activity.day, '2026-11-23', 'triage still ranks the last day the owner wrote');
  assert.deepEqual(f.triage(next).find(row => row.id === 'group').activity,
    { day: '2026-11-24', asOf: '2026-11-26', source: 'Messenger', group: true, days: 0 });
  assert.deepEqual(f.triage(next).find(row => row.id === 'groupme-direct').activity,
    { day: '2026-11-21', asOf: '2026-11-26', source: 'GroupMe', group: false, days: 1 });
  assert.deepEqual(f.triage(next).find(row => row.id === 'groupme-shared').activity,
    { day: '2026-11-22', asOf: '2026-11-26', source: 'GroupMe', group: true, days: 0 });
  assert.ok(!f.reach(next).includes('same-b'), 'recent direct contact leaves the reconnect queue');
  assert.ok(!f.reach(next).includes('group'), 'recent group chat activity counts as contact');
  assert.ok(!f.reach(next).includes('groupme-direct'), 'confirmed GroupMe DM counts as recent contact');
  assert.ok(!f.reach(next).includes('groupme-shared'), 'recent GroupMe group chat activity counts as contact');
  assert.ok(f.graph(next).nodes.some(node => node.sheetContactKey === f.target('same-b') && node.confirmed));
  assert.ok(f.graph(next).nodes.some(node => node.sheetContactKey === f.target('native') && node.confirmed));
  assert.ok(f.graph(next).nodes.some(node => node.sheetContactKey === f.target('groupme-direct') && node.confirmed));
  const { trackingScope } = f.data<{ trackingScope: string }>(f.first, 'link-people.html', 'link-people-data');
  const reachData = f.data<ReachOutData>(next, 'dashboard.html', 'reach-out-data');
  const reachPeople = reachData.candidates.flatMap(row => row.members);
  assert.equal(reachData.trackingScope, trackingScope);
  assert.ok(native.trackingKeys?.some(key => reachPeople.find(member => member.exclusionId === 'native')?.trackingKeys
    ?.includes(key)), 'reach-out carries the same tracking choice even after linking and rebuilding');
  const people = f.data<{ contacts: { id: string }[] }>(next, 'people.html', 'preview-data');
  const personIndex = (id: string) => people.contacts.findIndex(contact => contact.id === id);
  const peopleURL = pathToFileURL(path.join(next, 'preview', 'people.html')).href;
  const selected = JSON.parse(read(path.join(f.folder, 'people-harness.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
  const d=frame.contentDocument;
  const person=index=>d.querySelector('.contact-select[data-index="'+index+'"]');
  const inspect=button=>{button.click();return d.getElementById('selected-activity').textContent;};
  const direct=person(${personIndex('same-b')}),shared=person(${personIndex('group')});
  finishBrowserCheck({day:direct.querySelector('time').dataset.contactDay,direct:inspect(direct),shared:inspect(shared),
    sharedTooltip:shared.querySelector('.contact-date-line')?.title,
    sharedHasContactDate:!!shared.querySelector('time'),unknown:inspect(person(${personIndex('same-a')}))});
};
frame.src=${JSON.stringify(peopleURL)};document.body.append(frame);`));
  const { direct: directText, shared: sharedText, sharedTooltip, ...rest } = selected as Record<string, unknown>;
  assert.deepEqual(rest, { day: '2026-11-24', sharedHasContactDate: false, unknown: 'No known activity date.' });
  assert.match(String(directText), /^(?:Last contacted: Nov 24, 2026 · Gmail|Contacted Nov 24(?:, 2026)? on Gmail)$/);
  assert.match(String(sharedText), /^Contacted (?:Nov 24(?:, 2026)? in |in a group chat: Nov 24, 2026 · Messenger)/);
  assert.doesNotMatch(String(sharedText), /not one-to-one/);
  assert.match(String(sharedTooltip), /^Contacted Nov 24(?:, 2026)? in /, 'the People row shows the group chat date as contact');
  assert.deepEqual(f.review(next).rejections, result.file.rejections);
});

test('confirmed links appear in a collapsed Linked section with reversible unlink drafts', async (t: TestContext) => {
  const read = browserResult(t);
  if (!read) return;
  const f = fixture(t), data = f.review(), target = f.target('same-a');
  const candidate = data.rows.find(row => row.choices.some(choice =>
    !choice.blocked && data.contacts[choice.contact].key === target));
  assert.ok(candidate);
  const peopleLinksFile = f.save('confirmed-link.json', linkPeopleFile(data,
    [{ person: candidate.key, contact: target, kind: 'confirmed' }], now));
  const output = f.output('confirmed-link');
  importContactCSV({ ...f.options, peopleLinksFile, output });
  const linkedData = f.review(output), linkedRow = linkedData.rows.find(row => row.confirmedMatch === 'review');
  assert.ok(linkedRow);
  const linkedContact = linkedData.contacts.find(contact => contact.key === target);
  assert.ok(linkedContact);
  const contactId = `Contact ID: ${linkedContact.id}`;
  const portraitKey = 'synthetic-conversation-portrait';
  const photo = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221%22 height=%221%22/%3E';
  const review = { ...linkedData,
    rows: linkedData.rows.map(row => row === linkedRow ? { ...row, portraitKey, photo } : row),
    contacts: linkedData.contacts.map(contact => contact === linkedContact ? { ...contact, photo } : contact)
  };
  fs.writeFileSync(path.join(output, 'preview', 'link-people.html'), f.page(output, 'link-people.html').replace(
    /(<script id="link-people-data" type="application\/json">)[^]*?(<\/script>)/,
    (_match, start: string, end: string) => start + JSON.stringify(review) + end));
  const reviewURL = await serveHelper(t, path.join(output, 'preview'), f.options.sheetFile);
  const result = JSON.parse(read(path.join(output, 'preview', 'activity.html'), `${helperKeyScript}
const frame=document.createElement('iframe');
function check(ok,message){if(!ok)throw new Error(message);}
frame.onload=()=>{
  const d=frame.contentDocument,w=frame.contentWindow,id=${JSON.stringify(linkedRow.id)};
  const item=()=>d.getElementById(id);
  const panel=d.getElementById('link-linked'),storage=${JSON.stringify(`heartbeat.linkPeople.v1:${linkedData.draftScope}`)};
  check(item()?.classList.contains('link-linked-row'),'confirmed record is rendered as a linked row');
  check(!Array.from(d.querySelectorAll('#link-rows .link-row')).some(row=>row.id===id),
    'confirmed record is absent from the question queue');
  check(!panel.hidden&&!panel.open&&d.getElementById('link-linked-summary').textContent==='Linked (1)',
    'linked records start in a collapsed, counted section');
  panel.querySelector('summary').click();
  check(item().textContent.includes('Linked')&&item().querySelector('.link-status-chip')?.getAttribute('aria-label')==='Status: Linked',
    'linked record has an explicit Linked status');
  check(item().querySelector('.link-question')===null&&item().querySelector('button').textContent==='Unlink',
    'linked record does not ask an unlinked question and offers Unlink');
  check(item().textContent.includes(${JSON.stringify(contactId)})&&
    item().querySelector('.link-unlink').getAttribute('aria-label').includes(${JSON.stringify(contactId)}),
    'the linked Sheet namesake is identified visually and in the Unlink label');
  check(!item().querySelector('.link-warning')&&!item().textContent.includes('could not be linked automatically'),
    'confirmed status is not accompanied by contradictory warnings');
  const avatar=index=>item().querySelectorAll('.link-linked-person .ui-avatar')[index];
  const keys=[${JSON.stringify(portraitKey)},${JSON.stringify(target)}];
  const aliases=new Map(JSON.parse(d.getElementById('workspace-data').textContent).portraitKeys);
  for(const [index,key] of keys.entries()){
    const storedKey='heartbeat.wrongPhoto.v1:'+(aliases.get(key)??key);
    check(avatar(index).querySelector('img')&&!avatar(index).hasAttribute('data-portrait-hidden'),'linked portrait starts visible');
    w.localStorage.setItem(storedKey,'1');
    w.dispatchEvent(new w.StorageEvent('storage',{key:storedKey,newValue:'1'}));
    check(avatar(index).hasAttribute('data-portrait-hidden'),'linked portrait respects Wrong photo');
    w.localStorage.removeItem(storedKey);
    w.dispatchEvent(new w.StorageEvent('storage',{key:storedKey,oldValue:'1'}));
    check(!avatar(index).hasAttribute('data-portrait-hidden'),'linked portrait comes back on Undo');
  }
  item().querySelector('.link-unlink').click();
  check(item().querySelector('.link-unlink').textContent==='Undo unlink'&&!item().querySelector('.link-result').hidden,
    'unlink is a reversible draft');
  item().querySelector('.link-unlink').click();
  check(JSON.parse(w.localStorage.getItem(storage)).length===0&&item().querySelector('.link-unlink').textContent==='Unlink',
    'inline Undo restores the original linked state');
  item().querySelector('.link-unlink').click();
  d.getElementById('link-undo').click();
  check(JSON.parse(w.localStorage.getItem(storage)).length===0&&item().querySelector('.link-unlink').textContent==='Unlink',
    'toolbar Undo restores the original linked state');
  item().querySelector('.link-unlink').click();
  const NativeBlob=w.Blob;let exported;
  w.Blob=class extends NativeBlob{constructor(parts,options){super(parts,options);exported=JSON.parse(parts[0]);}};
  w.URL.createObjectURL=()=> 'blob:synthetic-review';
  w.HTMLAnchorElement.prototype.click=function(){};
  d.getElementById('link-export').click();
  w.Blob=NativeBlob;
  check(exported?.rejections.some(d=>d.person===${JSON.stringify(linkedRow.identity.person)}&&d.contact===${JSON.stringify(target)}),
    'export preserves the unlink choice as a rejection');
  finishBrowserCheck({status:item().querySelector('.link-status-chip').textContent});
};
frame.src=${JSON.stringify(reviewURL('link-people.html'))};
document.body.append(frame);`, reviewURL('activity.html')));
  assert.deepEqual(result, { status: 'Linked' });
});

test('v3 review migration requires the original evidence and preserves both decisions', (t: TestContext) => {
  const f = fixture(t), review = f.review();
  const byLabel = (label: string): LinkRow => review.rows.find(row => row.label === label);
  const group = byLabel('Group Fixture'), direct = byLabel('GroupMe Direct');
  const target = f.target('group'), directTarget = f.target('groupme-direct');
  const file = { ...v3Review(review),
    people: [{ displayName: direct.label, members: [{ source: 'google-contacts', sourceKey: directTarget }, ...direct.members] }],
    rejections: [{ person: group.legacyKey, contact: target }] };
  const peopleLinksFile = f.save('v3.json', file);
  const rebuild = (name: string, links: string, overrides: Partial<typeof f.options> = {}) => {
    const output = f.output(name);
    const run = () => importContactCSV({ ...f.options, ...overrides, output, peopleLinksFile: links });
    return { output, run };
  };
  const upgraded = rebuild('upgraded', peopleLinksFile); upgraded.run();
  assert.equal(f.page(upgraded.output, 'people-links.original.json'), fs.readFileSync(peopleLinksFile, 'utf8'));
  const migratedFile = path.join(upgraded.output, 'preview', 'people-links.json');
  const upgradedFile: ReturnType<typeof linkPeopleFile> & { inputs?: unknown } = JSON.parse(fs.readFileSync(migratedFile, 'utf8'));
  assert.equal(upgradedFile.schemaVersion, 4);
  assert.equal(upgradedFile.inputs, undefined);
  assert.deepEqual(upgradedFile.people.map(person => person.identity.accounts), [direct.identity.accounts]);
  assert.deepEqual(upgradedFile.rejections, [{ ...group.identity, contact: target, label: group.label }]);
  const staleMuse = f.save('stale-muse.json', { ...f.muse, gaps: ['Different synthetic snapshot'] });
  const stale = rebuild('stale', peopleLinksFile, { museFiles: [staleMuse] });
  assert.throws(stale.run, { code: 'stale_people_review' });
  assert.deepEqual(fs.readdirSync(stale.output), []);
  const reopened = rebuild('reopened', migratedFile, { museFiles: [staleMuse] });
  reopened.run();
  assert.deepEqual(f.review(reopened.output).reviewAttention, []);
  assert.deepEqual(f.review(reopened.output).rejections, upgradedFile.rejections);
  assert.ok(f.graph(reopened.output).nodes.some(node => node.sheetContactKey === directTarget && node.confirmed));
});

test('a nearly full v3 export upgrades and re-exports without dropping decisions', (t: TestContext) => {
  const f = fixture(t), review = f.review(), legacyLimit = 1024 * 1024;
  const row = review.rows.find(row => row.label === 'Group Fixture');
  const contact = f.target('group');
  const file = { ...v3Review(review), rejections: [{ person: row.legacyKey, contact }] };
  for (let index = 0, bytes = Buffer.byteLength(JSON.stringify(file)); bytes < legacyLimit - 512; index++) {
    const rejection = { person: row.legacyKey, contact: contact.replace('"group"]', `"saved-${index}"]`) };
    file.rejections.push(rejection);
    bytes += Buffer.byteLength(JSON.stringify(rejection)) + 1;
  }
  const saved = f.save('large-v3.json', file), original = fs.readFileSync(saved), output = f.output('large-upgrade');
  assert.ok(original.length > legacyLimit - 512 && original.length <= legacyLimit);
  importContactCSV({ ...f.options, peopleLinksFile: saved, output });
  const upgraded = path.join(output, 'preview', 'people-links.json');
  assert.ok(fs.statSync(upgraded).size > legacyLimit);
  assert.deepEqual(fs.readFileSync(path.join(output, 'preview', 'people-links.original.json')), original);
  const expected = file.rejections.map(({ contact }) => ({ ...row.identity, contact, label: row.label }));
  assert.deepEqual(readPeopleLinks(upgraded, 'private').rejections, expected);
  const payload = f.data<PackedLinkPeopleData>(output, 'link-people.html', 'link-people-data');
  assert.equal('identityFrom' in payload.rejections[1] && payload.rejections[1].identityFrom, 0);
  const embeddedDecoder = new Function('payload', `return (${unpackLinkPeopleData.toString()})(payload);`);
  const reviewAfterUpgrade: LinkPeopleData = embeddedDecoder(payload);
  assert.deepEqual(reviewAfterUpgrade.rejections, expected);
  assert.deepEqual(reviewAfterUpgrade.activeRejections, file.rejections, 'the migration build still applies the original v3 decisions');
  const reexported = linkPeopleFile(reviewAfterUpgrade, [], now);
  assert.equal(reexported.rejections.length, expected.length);
  assert.deepEqual(reexported.rejections[1], { ...file.rejections[1], person: row.identity.person, identityFrom: 0 });
  const reexportedFile = f.save('large-v4.json', reexported);
  const reopened = loadContactImport({ ...f.options, output: f.output('large-reopened'),
    peopleLinksFile: reexportedFile });
  assert.deepEqual(reopened.savedRejections, expected);
  assert.deepEqual(reopened.peopleLinks.rejections, [expected[0]]);

  const malformed = f.save('large-v4-ambiguous.json', { ...reexported,
    rejections: [reexported.rejections[0], { ...reexported.rejections[1], person: '0'.repeat(64) }] });
  assert.throws(() => readPeopleLinks(malformed, 'private'), /shared rejection identity does not match/);
  const oversizedLegacy = path.join(f.folder, 'oversized-v3.json');
  fs.writeFileSync(oversizedLegacy, Buffer.concat([original, Buffer.alloc(513, ' ')]));
  assert.throws(() => readPeopleLinks(oversizedLegacy, 'private'), /bounded, non-redirected people links file/);
});

test('an independent group in a migrated v3 confirmation survives another group disappearing or conflicting', t => {
  const f = fixture(t), contact = f.target('groupme-direct');
  const peer = JSON.parse(fs.readFileSync(f.options.nativeMetaFiles[0], 'utf8'));
  peer.records[0].participants[0].name = 'Native Review Peer';
  const peerFile = f.save('named-peer.json', peer);
  const options = { ...f.options, nativeMetaFiles: [peerFile, f.options.nativeMetaFiles[1]] };
  const before = f.output('before-v3');
  importContactCSV({ ...options, output: before });
  const review = f.review(before);
  const direct = review.rows.find(row => row.label === 'GroupMe Direct');
  const native = review.rows.find(row => row.members[0].source === 'instagram');
  const v3 = { ...v3Review(review), people: [{ displayName: direct.label,
    members: [{ source: 'google-contacts', sourceKey: contact }, ...direct.members, ...native.members] }] };
  const upgraded = f.output('upgraded');
  importContactCSV({ ...options, peopleLinksFile: f.save('v3-groups.json', v3), output: upgraded });
  const migratedFile = path.join(upgraded, 'preview', 'people-links.json');
  const migrated = JSON.parse(fs.readFileSync(migratedFile, 'utf8'));
  assert.equal(migrated.people[0].together.length, 2);
  const changed = f.output('group-removed');
  importContactCSV({ ...options, nativeMetaFiles: [peerFile], peopleLinksFile: migratedFile, output: changed });
  const after = f.review(changed), linked = f.graph(changed).nodes.find(node => node.sheetContactKey === contact);
  assert.ok(linked?.confirmed && linked.platforms.includes('instagram'));
  assert.deepEqual(after.reviewAttention, [{ kind: 'Confirmation', label: direct.label, reason: 'missing-person' }]);
  assert.deepEqual(after.people[0].identity.accounts, native.identity.accounts);
  assert.deepEqual(after.applied, [0]);
  const unrelated = after.rows.find(row => row.label === 'Group Fixture');
  const next = linkPeopleFile(after, [{ person: unrelated.key, contact: f.target('group'), kind: 'confirmed' }], now);
  assert.deepEqual(next.people[0], migrated.people[0]);
  const restored = f.output('group-restored');
  importContactCSV({ ...options, peopleLinksFile: f.save('reexported.json', next), output: restored });
  assert.deepEqual(f.review(restored).reviewAttention, []);
  assert.deepEqual(f.graph(restored).nodes.find(node => node.sheetContactKey === contact)?.platforms.sort(), ['groupme', 'instagram']);
  const current = after.rows.find(row => row.confirmedMatch === 'review' && row.identity.accounts.includes(native.identity.accounts[0]));
  assert.ok(current);
  const reversed = linkPeopleFile(after, [{ person: current.key, contact, kind: 'rejected' }], now);
  assert.deepEqual(reversed.people[0].identity.accounts, direct.identity.accounts);
  const separated = f.output('surviving-link-reversed');
  importContactCSV({ ...options, peopleLinksFile: f.save('reversed.json', reversed), output: separated });
  assert.deepEqual(f.graph(separated).nodes.find(node => node.sheetContactKey === contact)?.platforms, ['groupme']);

  peer.records[0].participants[0].name = 'group@example.invalid';
  const conflict = f.output('group-conflict');
  importContactCSV({ ...options, nativeMetaFiles: [f.save('conflicting-peer.json', peer), f.options.nativeMetaFiles[1]],
    peopleLinksFile: migratedFile, output: conflict });
  const conflicting = f.review(conflict);
  assert.deepEqual(conflicting.reviewAttention, [{ kind: 'Confirmation', label: direct.label, reason: 'conflict' }]);
  assert.deepEqual(conflicting.people.map(person => person.identity.accounts), [direct.identity.accounts]);
  assert.deepEqual(linkPeopleFile(conflicting, [], now).people, migrated.people);
  assert.ok(f.graph(conflict).nodes.some(node => node.sheetContactKey === contact && node.confirmed &&
    node.platforms.length === 1 && node.platforms[0] === 'groupme'));

  const together = f.output('together-conflict');
  const { together: _groups, ...joint } = (migrated.people as ConfirmedPerson[])[0];
  importContactCSV({ ...options, nativeMetaFiles: [f.save('conflicting-peer.json', peer), f.options.nativeMetaFiles[1]],
    peopleLinksFile: f.save('joint-v4.json', { ...migrated, people: [joint] }), output: together });
  assert.deepEqual(f.review(together).people, [], 'a jointly reviewed group cannot be applied in part');
  assert.equal(f.review(together).reviewAttention.length, 1);
});

test('saved review pairs survive more Gmail activity and updated name rules and hold only a vanished identity', (t: TestContext) => {
  const f = fixture(t), review = f.review();
  const confirmed = review.rows.find(row => row.label === 'Group Fixture');
  const rejected = review.rows.find(row => row.label === 'GroupMe Shared');
  const acceptedTarget = f.target('group'), refusedTarget = f.target('groupme-shared');
  const file = linkPeopleFile(review, [
    { person: confirmed.key, contact: acceptedTarget, kind: 'confirmed' },
    { person: rejected.key, contact: refusedTarget, kind: 'rejected' }
  ], now);
  const peopleLinksFile = f.save('stable.json', file);
  const gmail = JSON.parse(fs.readFileSync(f.options.gmailFile, 'utf8'));
  const addedGmail = f.save('gmail-added.json', { ...gmail, observations: [...gmail.observations,
    { timestamp: instant(25), direction: 'sent', from: owner, to: ['new@example.invalid'], cc: [] }] });
  const self: { ownerAddresses: string[]; separateNames: string[] } = JSON.parse(fs.readFileSync(f.options.selfLinksFile, 'utf8'));
  const selfLinksFile = f.save('self-updated.json', { ...self, confirmedAt: instant(27),
    ownerAddresses: [...self.ownerAddresses, 'also-owner@example.invalid'],
    sameAs: [{ name: 'other@example.invalid', as: 'Other Fixture' }],
    separateNames: self.separateNames.filter(name => name !== rejected.label) });
  const options = { ...f.options, peopleLinksFile, gmailFile: [f.options.gmailFile, addedGmail], selfLinksFile };
  const refreshed = f.output('refreshed');
  importContactCSV({ ...options, output: refreshed });
  const data = f.review(refreshed);
  assert.deepEqual(data.reviewAttention, []);
  assert.deepEqual(data.activeRejections, file.rejections);
  assert.ok(f.graph(refreshed).nodes.some(node => node.sheetContactKey === acceptedTarget && node.confirmed));
  assert.ok(f.graph(refreshed).nodes.some(node => node.label === 'Other Fixture'));
  assert.ok(f.graph(refreshed).nodes.some(node => node.label === rejected.label && !node.sheetContactKey));
  const groupMe = f.save('groupme-removed.json', { ...f.groupMe, records: f.groupMe.records.filter(record => record.chatType !== 'group') });
  const removed = f.output('removed');
  importContactCSV({ ...options, nativeMetaFiles: [f.options.nativeMetaFiles[0], groupMe], output: removed });
  const held = f.review(removed);
  assert.deepEqual(held.reviewAttention, [{ kind: 'Rejection', label: rejected.label, reason: 'missing-person' }]);
  assert.deepEqual(held.activeRejections, []);
  assert.deepEqual(linkPeopleFile(held, [], now).rejections, file.rejections);
  assert.ok(f.graph(removed).nodes.some(node => node.sheetContactKey === acceptedTarget && node.confirmed));
  assert.match(f.page(removed, 'link-people.html'), /Saved links to check/);
});

test('a split person holds only its saved choice even though both source accounts still exist', (t: TestContext) => {
  const f = fixture(t), label = 'Split Fixture';
  const direct = (reportedChatId: string): MuseRecency['records'][number] => ({ chatType: 'one_to_one',
    reportedChatId, reportedLatestSentAt: instant(24), nativeEvidenceVerified: false, participants: [{ id: null, name: label }] });
  const museFiles = [
    f.save('split-messenger.json', { ...f.muse, records: [...f.muse.records, direct('split-messenger')] }),
    f.save('split-instagram.json', { ...f.muse, source: 'instagram', records: [direct('split-instagram')] })
  ];
  const options = { ...f.options, museFiles };
  const before = f.output('before-split');
  importContactCSV({ ...options, output: before });
  const review = f.review(before), row = review.rows.find(row => row.label === label);
  assert.equal(row.identity.accounts.length, 2);
  const confirmed = review.rows.find(row => row.label === 'GroupMe Direct');
  const accepted = f.target('groupme-direct');
  const file = linkPeopleFile(review, [{ person: row.key, contact: f.target('group'), kind: 'rejected' },
    { person: confirmed.key, contact: accepted, kind: 'confirmed' }], now);
  const original = JSON.parse(fs.readFileSync(f.options.selfLinksFile, 'utf8'));
  const selfLinksFile = f.save('split-self.json', { ...original, separateNames: [...original.separateNames, label] });
  const split = f.output('after-split');
  importContactCSV({ ...options, selfLinksFile, peopleLinksFile: f.save('split-links.json', file), output: split });
  const after = f.review(split);
  assert.equal(after.rows.filter(row => row.label === label).length, 2);
  assert.deepEqual(after.reviewAttention, [{ kind: 'Rejection', label, reason: 'split-person' }]);
  assert.deepEqual(after.activeRejections, []);
  assert.deepEqual(after.rejections, file.rejections);
  assert.ok(f.graph(split).nodes.some(node => node.sheetContactKey === accepted && node.confirmed));
});

test('Sheet merge projects saved review decisions without rewriting their export keys, including after Undo', t => {
  const folder = tempFolder(t, 'link-rejected-merge-');
  const save = (name: string, value: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const output = path.join(folder, 'output');
  fs.mkdirSync(output);
  const workbook = { schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: 'synthetic-rejected-merge', selectedTab: 'Fixture', retrievedAt: now, asOf: now, tabs: [{
      title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
        'Postal addresses', 'Source CSV rows', 'Household (review)', MERGED_INTO_COLUMN],
        ['survivor', 'Riley Fixture', [], [{ label: 'Home', value: 'survivor@example.invalid' }], [], [], [], '', ''],
        ['duplicate', 'Riley Fixture', [], [], [], [], [], '', '']] as unknown[][]
    }] };
  const reviewedSheetFile = save('before.json', workbook);
  const museFile = save('muse.json', { schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'Synthetic period', coverage: 'partial', gaps: ['Synthetic gap'],
    records: [{ chatType: 'one_to_one', reportedChatId: 'riley-fixture-chat', reportedLatestSentAt: instant(24),
      nativeEvidenceVerified: false, participants: [{ id: null, name: 'Riley Fixture' }] }] });
  const options = { output, museFiles: [museFile], timeZone: 'UTC' };
  const build = (input: Parameters<typeof loadContactImport>[0]) => {
    const imported = loadContactImport(input);
    const graph = contactSnapshotGraph({ ...imported, muse: imported.graphMuse, collectLinkEvidence: true });
    return { graph, review: prepareLinkPeople(imported, graph) };
  };
  const { review: before } = build({ ...options, sheetFile: reviewedSheetFile });
  const duplicate = before.contacts.find(row => row.id === 'duplicate').key;
  const survivor = before.contacts.find(row => row.id === 'survivor').key;
  const [row] = before.rows;
  const rejection = { person: row.key, contact: duplicate };
  const rejectedFile = linkPeopleFile(before, [{ ...rejection, kind: 'rejected' }], now);
  const confirmedFile = linkPeopleFile(before, [{ ...rejection, kind: 'confirmed' }], now);
  const peopleLinksFile = save('rejected.json', rejectedFile);
  const [savedRejection] = rejectedFile.rejections;
  assert.equal(savedRejection.contact, duplicate);

  workbook.tabs[0].values[1][1] = 'Morgan Fixture';
  workbook.tabs[0].values[2][8] = 'survivor';
  const sheetFile = save('after.json', workbook);
  const unreviewed = build({ ...options, sheetFile });
  assert.ok(unreviewed.graph.nodes.some(node => node.sheetContactKey === survivor && node.lastActivity !== null));
  const rejected = build({ ...options, sheetFile, reviewedSheetFile, peopleLinksFile });
  assert.ok(!rejected.graph.nodes.some(node => node.sheetContactKey === survivor && node.lastActivity !== null));
  assert.equal(pendingLinkSuggestions(rejected.review).suggested, 0);
  assert.deepEqual(rejected.review.activeRejections, [{ ...savedRejection, contact: survivor }]);
  const exported = linkPeopleFile(rejected.review, [], now);
  assert.deepEqual(exported.rejections, rejectedFile.rejections);
  const refreshed = build({ ...options, sheetFile, peopleLinksFile: save('reexported.json', exported) });
  assert.deepEqual(refreshed.review.activeRejections, rejected.review.activeRejections);
  const restored = build({ ...options, sheetFile: reviewedSheetFile, reviewedSheetFile: sheetFile, peopleLinksFile });
  assert.deepEqual(restored.review.activeRejections, rejectedFile.rejections);

  const confirmed = build({ ...options, sheetFile, reviewedSheetFile, peopleLinksFile: save('confirmed.json', confirmedFile) });
  assert.ok(confirmed.graph.nodes.some(node => node.sheetContactKey === survivor && node.confirmed && node.label === 'Morgan Fixture'));
  assert.deepEqual(confirmed.review.reviewAttention, []);
  const kept = linkPeopleFile(confirmed.review, [], now);
  assert.deepEqual(kept.people, confirmedFile.people);
  const linked = confirmed.review.rows.find(row => row.confirmedMatch === 'review');
  assert.ok(linked);
  assert.deepEqual(linkPeopleFile(confirmed.review, [{ person: linked.key, contact: survivor, kind: 'rejected' }], now).people, []);
  const unmerged = build({ ...options, sheetFile: reviewedSheetFile, reviewedSheetFile: sheetFile,
    peopleLinksFile: save('kept.json', kept) });
  assert.ok(unmerged.graph.nodes.some(node => node.sheetContactKey === duplicate && node.confirmed));

  const otherFile = save('other-muse.json', { schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    source: 'instagram', retrievedAt: now, requestedPeriod: 'Synthetic period', coverage: 'partial', gaps: ['Synthetic gap'],
    records: [{ chatType: 'one_to_one', reportedChatId: 'other-fixture-chat', reportedLatestSentAt: instant(23),
      nativeEvidenceVerified: false, participants: [{ id: null, name: 'Other Fixture' }] }] });
  const both = { ...options, museFiles: [museFile, otherFile] };
  const { review: bothBefore } = build({ ...both, sheetFile: reviewedSheetFile });
  const { displayName, members } = confirmedFile.people[0];
  const legacy = { ...v3Review(bothBefore), people: [{ displayName, members }] };
  const carried = { ...confirmedFile, people: [{ ...confirmedFile.people[0], carriedLegacy: true }] };
  for (const input of [legacy, carried]) {
    const merged = build({ ...both, sheetFile, reviewedSheetFile, peopleLinksFile: save(`v${input.schemaVersion}.json`, input) });
    const other = merged.review.rows.find(row => row.label === 'Other Fixture');
    assert.ok(other);
    assert.ok(merged.graph.nodes.some(node => node.sheetContactKey === survivor && node.confirmed));
    const exported = linkPeopleFile(merged.review, [{ person: other.key, contact: survivor, kind: 'confirmed' }], now);
    assert.equal(exported.people.length, 2);
    assert.deepEqual(exported.people[0], merged.review.savedPeople[0], `untouched v${input.schemaVersion} approval`);
    const undone = build({ ...both, sheetFile: reviewedSheetFile, reviewedSheetFile: sheetFile,
      peopleLinksFile: save(`after-v${input.schemaVersion}.json`, exported) });
    assert.deepEqual(undone.review.reviewAttention, []);
    assert.deepEqual(undone.graph.nodes.filter(node => node.confirmed).map(node => node.sheetContactKey).sort(),
      [survivor, duplicate].sort());
  }
});

test('adding a Sheet anchor preserves prior approvals already bound through exact email', (t: TestContext) => {
  const f = fixture(t);
  const museFile = f.save('legacy-muse.json', { ...f.muse, records: [...f.muse.records, {
    chatType: 'one_to_one', reportedChatId: 'prior-fixture', reportedLatestSentAt: instant(22), nativeEvidenceVerified: false,
    participants: [{ id: null, name: 'Prior Fixture' }]
  }] });
  const prior = { source: 'messenger', reportedChatId: 'prior-fixture', participantIndex: 0, participantName: 'Prior Fixture' };
  const baseline = f.output('legacy-anchor-baseline');
  importContactCSV({ ...f.options, museFiles: [museFile], output: baseline });
  const peopleLinksFile = f.save('legacy-links.json', { ...v3Review(f.review(baseline)),
    people: [{ displayName: 'Prior Fixture', carriedLegacy: true,
      members: [prior, { source: 'gmail', address: 'older@example.invalid' }] }] });
  const output = f.output('legacy');
  importContactCSV({ ...f.options, museFiles: [museFile], peopleLinksFile, output });
  const data = f.review(output), direct = data.rows.find(row => row.label === 'same.fixture@example.invalid');
  const contact = f.target('older');
  const file = linkPeopleFile(data, [{ person: direct.key, contact, kind: 'confirmed' }], now);
  assert.equal(file.people.length, 1);
  assert.ok(file.people[0].members.some(member => member.source === 'messenger' && member.reportedChatId === prior.reportedChatId));
  const rebuilt = f.output('legacy-rebuilt');
  importContactCSV({ ...f.options, museFiles: [museFile], peopleLinksFile: f.save('legacy-export.json', file), output: rebuilt });
  assert.equal(f.triage(rebuilt).find(row => row.id === 'older').activity.day, '2026-11-23');
});

test('an absent carried legacy approval does not prevent newer confirmations from rebuilding', t => {
  const f = fixture(t), contact = f.target('groupme-direct');
  const { contactsInputDigest, gmailInputDigest, sheetIdentityFingerprint } = f.review().inputs;
  const legacy = { schemaVersion: 2, dataClass: 'private', kind: 'owner-confirmed-people-links',
    confirmedAt: now, inputs: { contactsInputDigest, gmailInputDigest, sheetIdentityFingerprint },
    people: [{ displayName: 'GroupMe Direct', members: [{ source: 'google-contacts', sourceKey: contact },
      { source: 'groupme', userId: '12' }] }] };
  const before = f.output('legacy-present');
  importContactCSV({ ...f.options, peopleLinksFile: f.save('legacy.json', legacy), output: before });
  const data = f.review(before), row = data.rows.find(row => row.label === 'Group Fixture'), target = f.target('group');
  const exported = linkPeopleFile(data, [{ person: row.key, contact: target, kind: 'confirmed' }], now);
  assert.equal(exported.people[0].carriedLegacy, true);
  assert.equal(exported.people[0].identity.accounts.length, 1);
  const { identity: _, ...oldCarried } = exported.people[0];
  for (const [name, file] of [['stable', exported], ['older', { ...exported, people: [oldCarried, exported.people[1]] }]] as const) {
    const output = f.output(name);
    importContactCSV({ ...f.options, nativeMetaFiles: [f.options.nativeMetaFiles[0]],
      peopleLinksFile: f.save(`${name}.json`, file), output });
    const rebuilt = f.review(output);
    assert.deepEqual(rebuilt.reviewAttention, [{ kind: 'Confirmation', label: 'GroupMe Direct', reason: 'missing-person' }]);
    assert.ok(f.graph(output).nodes.some(node => node.sheetContactKey === target && node.confirmed));
    assert.deepEqual(linkPeopleFile(rebuilt, [], now).people, file.people);
  }
});

test('successive Muse saves keep local chats separate and scope anonymous decisions to their original rows', t => {
  const f = fixture(t);
  const dm = (reportedChatId: string | null, name: string, day: number): MuseRecency['records'][number] => ({
    chatType: 'direct', reportedChatId, participants: [{ id: null, name }],
    reportedLatestSentAt: null, lastActivityAt: instant(day), nativeEvidenceVerified: false
  });
  const older = f.save('older-muse.json', { ...f.muse, retrievedAt: instant(25), records: [
    dm('42', 'Stable Fixture', 18), dm(null, 'First Anonymous', 19), dm('local-1', 'First Local', 20)
  ] });
  const newer = f.save('newer-muse.json', { ...f.muse, records: [
    dm(null, 'Second Anonymous', 22), dm('local-1', 'Second Local', 23), dm('42', 'Stable Fixture', 24)
  ] });
  const options = { ...f.options, gmailFile: undefined as string, nativeMetaFiles: [] as string[] };
  const build = (name: string, museFiles: string[], peopleLinksFile?: string) => {
    const output = f.output(name);
    importContactCSV({ ...options, museFiles, peopleLinksFile, output });
    return output;
  };
  const first = f.review(build('old-export', [older]));
  const oldRow = first.rows.find(row => row.label === 'First Anonymous');
  const oldFile = f.save('old-link.json', linkPeopleFile(first,
    [{ person: oldRow.key, contact: f.target('older'), kind: 'confirmed' }], now));
  const both = f.review(build('both-exports', [newer, older], oldFile));
  assert.deepEqual(both.reviewAttention, []);
  const local = both.rows.filter(row => row.label.endsWith(' Local'));
  assert.deepEqual(local.map(row => row.label).sort(), ['First Local', 'Second Local']);
  const recent = both.rows.find(row => row.label === 'Second Anonymous');
  const approvals = linkPeopleFile(both, [{ person: recent.key, contact: f.target('group'), kind: 'confirmed' }], now);
  const saved = f.save('two-links.json', approvals);
  assert.deepEqual(readPeopleLinks(saved, 'private').people, approvals.people);
  assert.notDeepEqual(approvals.people[0].identity.accounts, approvals.people[1].identity.accounts);
  const applied = f.graph(build('reordered', [older, newer], saved));
  assert.deepEqual(applied.nodes.filter(node => node.confirmed).map(node => [node.sheetContactKey, node.lastActivity]).sort(),
    [[f.target('older'), '2026-11-19'], [f.target('group'), '2026-11-22']].sort());
});

test('an old carried chat slot cannot transfer approval to a replacement account with the same name', t => {
  const f = fixture(t), contact = f.target('groupme-direct');
  const peer = JSON.parse(fs.readFileSync(f.options.nativeMetaFiles[0], 'utf8'));
  peer.records[0].participants[0].name = 'Native Review Peer';
  const options = { ...f.options, nativeMetaFiles: [f.save('old-native.json', peer), f.options.nativeMetaFiles[1]] };
  const before = f.output('original-account');
  importContactCSV({ ...options, output: before });
  const review = f.review(before), row = review.rows.find(row => row.label === 'Native Review Peer');
  const old = { ...linkPeopleFile(review, [], now), people: [{
    displayName: 'GroupMe Direct', carriedLegacy: true, members: [
      { source: 'google-contacts', sourceKey: contact }, ...row.members
    ]
  }] };
  peer.records[0].participants[0].id = 'replacement-peer';
  const output = f.output('replacement-account');
  importContactCSV({ ...options, nativeMetaFiles: [f.save('replacement-native.json', peer), f.options.nativeMetaFiles[1]],
    peopleLinksFile: f.save('old-v4.json', old), output });
  const rebuilt = f.review(output);
  assert.deepEqual(rebuilt.reviewAttention, [{ kind: 'Confirmation', label: 'GroupMe Direct', reason: 'unverified-person' }]);
  assert.match(f.page(output, 'link-people.html'), /This older link does not identify the account you reviewed/);
  assert.deepEqual(rebuilt.people, []);
  const replacement = rebuilt.rows.find(row => row.label === 'Native Review Peer');
  assert.equal(replacement.legacyKey, row.legacyKey, 'only the provider account changed, not the slot or display name');
  assert.notEqual(replacement.key, row.key);
  assert.notDeepEqual(replacement.identity, row.identity);
  const unrelated = rebuilt.rows.find(row => row.label === 'Group Fixture');
  const exported = linkPeopleFile(rebuilt, [{ person: unrelated.key, contact: f.target('group'), kind: 'confirmed' }], now);
  assert.deepEqual(exported.people.slice(0, 1), old.people);
  assert.equal(exported.people.length, 2);
});

test('rejecting a suggestion preserves untouched legacy GroupMe approvals without grandfathering extensions', (t: TestContext) => {
  const f = fixture(t), contact = f.target('groupme-direct');
  const groupMeFile = f.save('legacy-groupme.json', { ...f.groupMe, records: [...f.groupMe.records, {
    chatType: 'one_to_one', reportedChatId: '11_14', participants: [{ name: 'Second GroupMe Profile', id: '14' }],
    reportedLatestSentAt: instant(20)
  }] });
  const { contactsInputDigest, gmailInputDigest, sheetIdentityFingerprint } = f.review().inputs;
  const legacy = { schemaVersion: 2, dataClass: 'private', kind: 'owner-confirmed-people-links',
    confirmedAt: now, inputs: { contactsInputDigest, gmailInputDigest, sheetIdentityFingerprint },
    people: [{ displayName: 'GroupMe Direct', members: [{ source: 'google-contacts', sourceKey: contact },
      { source: 'groupme', userId: '12' }, { source: 'groupme', userId: '14' }] }] };
  const options = { ...f.options, nativeMetaFiles: [f.options.nativeMetaFiles[0], groupMeFile] };
  const before = f.output('legacy-groupme');
  importContactCSV({ ...options, peopleLinksFile: f.save('legacy-groupme-links.json', legacy), output: before });
  const data = f.review(before), row = data.rows.find(row => row.label === 'Group Fixture');
  const file = linkPeopleFile(data, [{ person: row.key, contact: f.target('group'), kind: 'rejected' }], now);
  const after = f.output('preserved-groupme');
  importContactCSV({ ...options, peopleLinksFile: f.save('preserved-groupme-links.json', file), output: after });
  const rebuilt = f.review(after);
  assert.deepEqual(rebuilt.rejections, file.rejections);
  assert.deepEqual(linkPeopleFile(rebuilt, [], now).people, file.people);
  const linked = (dir: string) => f.graph(dir).nodes.find(node => node.sheetContactKey === contact);
  assert.deepEqual(linked(after), linked(before));
  const native = rebuilt.rows.find(row => row.members[0].source === 'instagram');
  const extension = linkPeopleFile(rebuilt, [{ person: native.key, contact, kind: 'confirmed' }], now);
  const extended = f.output('extended-groupme');
  importContactCSV({ ...options, peopleLinksFile: f.save('extended-groupme-links.json', extension), output: extended });
  assert.deepEqual(f.review(extended).reviewAttention,
    [{ kind: 'Confirmation', label: 'GroupMe Direct', reason: 'conflict' }]);
});

const draftKey = (scope: string) => `heartbeat.linkPeople.v1:${scope}`;
const importManifest = (output: string) => JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));

test('an exact historical build tuple recovers scoped choices without carrying forward missing people or old dates', t => {
  const f = fixture(t), contact = f.target('older');
  const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const chat = (name: string, id: string | null, day: number) => ({
    chatType: 'group', reportedChatId: name, reportedLatestSentAt: instant(day), nativeEvidenceVerified: false,
    participants: [{ name, id }, { name: 'Other Member', id: null }]
  });
  const saveMuse = (name: string, source: string, records: ReturnType<typeof chat>[]) =>
    f.save(name, { ...f.muse, source, records });
  const messenger = saveMuse('old-messenger.json', 'messenger', [chat('Returning Peer', null, 22), chat('Missing Peer', null, 23)]);
  const instagram = saveMuse('old-instagram.json', 'instagram', [chat('Returning Peer', 'fixture-handle', 23)]);
  const text = saveMuse('old-text.json', 'text-messages', [chat('Text Peer', null, 19)]);
  const prior = { ...f.options, museFiles: [messenger, instagram, text] };
  const before = f.output('original-tuple');
  importContactCSV({ ...prior, output: before });
  const data = f.review(before);
  const choices = ['Returning Peer', 'Missing Peer'].map(label => ({
    person: data.rows.find(row => row.label === label).legacyKey, contact, kind: 'confirmed'
  }));
  const journal = f.save('historical-journal.json', { kind: 'heartbeat-edits',
    entries: { [draftKey(hashJSON([data.inputs.reviewEvidenceDigest, null]))]: JSON.stringify(choices) } });
  const journalBytes = fs.readFileSync(journal);
  const baseline = f.save('historical-inputs.json', [
    '--sheet', prior.sheetFile, '--gmail', prior.gmailFile, '--self-links', prior.selfLinksFile, '--time-zone', 'UTC',
    ...prior.nativeMetaFiles.flatMap(file => ['--native-meta', file]), ...prior.museFiles.flatMap(file => ['--muse', file])
  ]);
  const sheet = read(prior.sheetFile);
  sheet.tabs[0].values.push(['new', 'Another Contact', [], [], [], [], [], '']);
  const gmail = read(prior.gmailFile);
  gmail.observations.push({ timestamp: instant(25), direction: 'sent', from: owner, to: ['older@example.invalid'], cc: [] });
  const current = { ...prior, sheetFile: f.save('current-sheet.json', sheet), gmailFile: f.save('current-gmail.json', gmail),
    reviewedMuseFiles: [messenger, instagram], reviewEditsFile: journal,
    museFiles: [saveMuse('new-messenger.json', 'messenger', [chat('Returning Peer', '41001', 24)]),
      saveMuse('new-instagram.json', 'instagram', [chat('Returning Peer', 'fixture-handle', 24)]),
      text, saveMuse('new-text.json', 'text-messages', [chat('Text Peer', null, 25)])] };
  const withoutTuple = f.output('rosters-only');
  importContactCSV({ ...current, output: withoutTuple });
  assert.equal(importManifest(withoutTuple).reviewEdits.stale.length, 2);

  const output = f.output('with-original-tuple');
  const { options: historical } = contactImportArgs(['--reviewed-link-inputs', baseline], [], 'Invalid fixture arguments.');
  importContactCSV({ ...historical, ...current, output });
  const { reviewEdits } = importManifest(output);
  assert.equal(reviewEdits.applied, 1);
  assert.deepEqual(reviewEdits.stale.map(({ person, reason }: { person: string; reason: string }) => [person, reason]),
    [[choices[1].person, 'missing-person']]);
  const node = f.graph(output).nodes.find(node => node.sheetContactKey === contact && node.platforms.includes('messenger'));
  assert.ok(node?.platforms.includes('instagram'));
  assert.equal(node.lastActivity?.slice(0, 10), '2026-11-25');
  assert.deepEqual(fs.readFileSync(journal), journalBytes);
});

test('a pinned post-replay journal proves a historical scope without replaying it into the current build', t => {
  const f = fixture(t), contact = f.target('older');
  const chat = (name: string, id: string | null, day: number) => ({
    chatType: 'group', reportedChatId: name, reportedLatestSentAt: instant(day), nativeEvidenceVerified: false,
    participants: [{ name, id }, { name: 'Other Member', id: null }]
  });
  const oldMuse = f.save('post-replay-old.json', { ...f.muse, source: 'messenger',
    records: [chat('Returning Peer', null, 22), chat('Missing Peer', null, 23), chat('Prior Peer', '41003', 21)] });
  const prior = { ...f.options, museFiles: [oldMuse] };
  const initial = f.output('post-replay-initial');
  importContactCSV({ ...prior, output: initial });
  const initialData = f.review(initial);
  const oldJournal = f.save('post-replay-prior-journal.json', { kind: 'heartbeat-edits', entries: {
    [draftKey(initialData.draftScope)]: JSON.stringify([{ person: initialData.rows.find(row => row.label === 'Prior Peer').key,
      contact: f.target('group'), kind: 'rejected' }])
  } });
  const historical = f.output('post-replay-page');
  importContactCSV({ ...prior, reviewEditsFile: oldJournal, output: historical });
  assert.equal(importManifest(historical).reviewEdits.applied, 1);
  const data = f.review(historical);
  assert.notEqual(data.draftScope, initialData.draftScope);
  const choices = ['Returning Peer', 'Missing Peer'].map(label => ({
    person: data.rows.find(row => row.label === label).legacyKey, contact, kind: 'confirmed'
  }));
  const currentJournal = f.save('post-replay-current-journal.json', { kind: 'heartbeat-edits', entries: {
    [draftKey(data.draftScope)]: JSON.stringify(choices)
  } });
  const page = path.join(f.folder, 'post-replay-legacy-page.html');
  const legacyRows = data.rows.map(row => ({ ...row, key: row.legacyKey ?? row.key }));
  fs.writeFileSync(page, `<script id="link-people-data" type="application/json">${JSON.stringify({
    ...data, rows: legacyRows
  })}</script>`);
  const tuple = f.save('post-replay-tuple.json', [
    '--sheet', prior.sheetFile, '--gmail', prior.gmailFile, '--self-links', prior.selfLinksFile, '--time-zone', 'UTC',
    ...prior.nativeMetaFiles.flatMap(file => ['--native-meta', file]), '--muse', oldMuse,
    '--people-links', path.join(historical, 'preview', 'people-links.reviewed.json'),
    '--historical-review-edits', oldJournal, '--historical-review-edits-sha256', hash(fs.readFileSync(oldJournal)),
    '--historical-review-page', page, '--historical-review-page-sha256', hash(fs.readFileSync(page))
  ]);
  const newer = f.save('post-replay-new.json', { ...f.muse, source: 'messenger',
    records: [chat('Returning Peer', '41001', 25)] });
  const { options: pinned } = contactImportArgs(['--reviewed-link-inputs', tuple], [], 'Invalid fixture arguments.');
  const options = { ...pinned, ...prior, museFiles: [newer], reviewedMuseFiles: [oldMuse], reviewEditsFile: currentJournal };
  const output = f.output('post-replay-recovered');
  const oldBytes = fs.readFileSync(oldJournal), currentBytes = fs.readFileSync(currentJournal);
  importContactCSV({ ...options, output });
  const edits = importManifest(output).reviewEdits;
  assert.equal(edits.applied, 1);
  assert.deepEqual(edits.stale.map(({ person, reason }: { person: string; reason: string }) => [person, reason]),
    [[choices[1].person, 'missing-person']]);
  assert.equal(f.graph(output).nodes.find(node => node.sheetContactKey === contact && node.platforms.includes('messenger'))
    ?.lastActivity?.slice(0, 10), '2026-11-25');
  assert.deepEqual(fs.readFileSync(oldJournal), oldBytes);
  assert.deepEqual(fs.readFileSync(currentJournal), currentBytes);
  const linksFile = path.join(historical, 'preview', 'people-links.reviewed.json');
  const baseline = loadContactImport({ ...prior, peopleLinksFile: linksFile, output: f.output('unprefixed-baseline') });
  const priorEntries = Object.entries(JSON.parse(oldBytes.toString()).entries);
  const legacyScope = hashJSON([data.inputs.reviewEvidenceDigest, baseline.peopleLinks?.inputDigest ?? null,
    ...(baseline.mailboxReviewRefs.size ? [[...baseline.mailboxReviewRefs].sort()] : []), hashJSON(priorEntries)]);
  const oldPage = path.join(f.folder, 'unprefixed-page.html');
  fs.writeFileSync(oldPage, `<script id="link-people-data" type="application/json">${JSON.stringify({
    ...data, rows: legacyRows, draftScope: legacyScope
  })}</script>`);
  const oldChoices = f.save('unprefixed-current-journal.json', { kind: 'heartbeat-edits', entries: {
    [draftKey(legacyScope)]: JSON.stringify(choices)
  } });
  const oldTupleArgs: string[] = JSON.parse(fs.readFileSync(tuple, 'utf8'));
  oldTupleArgs[oldTupleArgs.indexOf('--historical-review-page') + 1] = oldPage;
  oldTupleArgs[oldTupleArgs.indexOf('--historical-review-page-sha256') + 1] = hash(fs.readFileSync(oldPage));
  const oldTuple = f.save('unprefixed-tuple.json', oldTupleArgs);
  const { options: oldPinned } = contactImportArgs(['--reviewed-link-inputs', oldTuple], [], 'Invalid fixture arguments.');
  const oldOutput = f.output('unprefixed-recovered');
  importContactCSV({ ...options, reviewedLinkInputsFiles: oldPinned.reviewedLinkInputsFiles,
    reviewEditsFile: oldChoices, output: oldOutput });
  assert.equal(importManifest(oldOutput).reviewEdits.applied, 1);
  const returning = data.rows.find(row => row.label === 'Returning Peer');
  const missing = data.rows.find(row => row.label === 'Missing Peer');
  const both = f.save('post-replay-both.json', { ...f.muse, source: 'messenger',
    records: [chat('Returning Peer', '41001', 25), chat('Missing Peer', '41002', 25)] });
  for (const [name, oldKey] of [['absent', 'synthetic-archived-key'], ['drift', missing.legacyKey]] as const) {
    const pageFile = path.join(f.folder, `${name}-roster-page.html`);
    const rows = data.rows.map(row => ({ ...row, key: row === returning ? oldKey :
      row === missing ? 'synthetic-other-key' : row.legacyKey ?? row.key }));
    fs.writeFileSync(pageFile, `<script id="link-people-data" type="application/json">${JSON.stringify({
      ...data, rows, draftScope: legacyScope
    })}</script>`);
    const args = [...oldTupleArgs];
    args[args.indexOf('--historical-review-page') + 1] = pageFile;
    args[args.indexOf('--historical-review-page-sha256') + 1] = hash(fs.readFileSync(pageFile));
    const pageTuple = f.save(`${name}-roster-tuple.json`, args);
    const pageJournal = f.save(`${name}-roster-journal.json`, { kind: 'heartbeat-edits', entries: {
      [draftKey(legacyScope)]: JSON.stringify([{ person: oldKey, contact, kind: 'confirmed' }])
    } });
    const pageOutput = f.output(`${name}-roster-recovered`);
    importContactCSV({ ...options, museFiles: [both], reviewedLinkInputsFiles: [pageTuple], reviewEditsFile: pageJournal, output: pageOutput });
    assert.equal(importManifest(pageOutput).reviewEdits.applied, 1, name);
    const linked = f.review(pageOutput).people.find(person =>
      person.members.some(member => member.source === 'google-contacts' && member.sourceKey === contact));
    assert.ok(linked?.members.some(member => 'participantName' in member && member.participantName === 'Returning Peer'), name);
    assert.ok(!linked?.members.some(member => 'participantName' in member && member.participantName === 'Missing Peer'), name);
  }
  for (const name of ['missing', 'duplicate', 'no-identity'] as const) {
    const pageFile = path.join(f.folder, `${name}-roster-page.html`);
    const rows = legacyRows.filter(row => row.key !== returning.legacyKey);
    if (name === 'duplicate') rows.push({ ...returning, key: returning.legacyKey }, { ...returning, key: returning.legacyKey });
    if (name === 'no-identity') rows.push({ ...returning, key: returning.legacyKey, identity: { ...returning.identity, accounts: [] } });
    fs.writeFileSync(pageFile, `<script id="link-people-data" type="application/json">${JSON.stringify({
      ...data, rows, draftScope: legacyScope
    })}</script>`);
    const args = [...oldTupleArgs];
    args[args.indexOf('--historical-review-page') + 1] = pageFile;
    args[args.indexOf('--historical-review-page-sha256') + 1] = hash(fs.readFileSync(pageFile));
    const pageTuple = f.save(`${name}-roster-tuple.json`, args);
    const pageJournal = f.save(`${name}-roster-journal.json`, { kind: 'heartbeat-edits', entries: {
      [draftKey(legacyScope)]: JSON.stringify([{ person: returning.legacyKey, contact, kind: 'confirmed' }])
    } });
    const pageOutput = f.output(`${name}-roster-held`);
    importContactCSV({ ...options, reviewedLinkInputsFiles: [pageTuple], reviewEditsFile: pageJournal, output: pageOutput });
    const result = importManifest(pageOutput).reviewEdits;
    assert.equal(result.applied, 0, name);
    assert.equal(result.stale[0].reason, 'missing-person', name);
  }
  const unknownChoice = JSON.stringify([{ person: 'unknown-legacy-key', contact, kind: 'confirmed' }]);
  const unknownJournal = f.save('unknown-scope-journal.json', { kind: 'heartbeat-edits', entries: {
    [draftKey(legacyScope)]: unknownChoice, [draftKey('unverified-other-scope')]: unknownChoice
  } });
  const unknownOutput = f.output('unknown-scope-held');
  importContactCSV({ ...options, reviewedLinkInputsFiles: [oldTuple], reviewEditsFile: unknownJournal, output: unknownOutput });
  assert.equal(importManifest(unknownOutput).reviewEdits.stale.length, 2);
  const noSheetOutput = f.output('unknown-scope-no-sheet');
  const csv = path.join(f.folder, 'no-sheet-contacts.csv');
  fs.writeFileSync(csv, 'Name,E-mail 1 - Value\nOlder Fixture,older@example.invalid\n');
  importContactCSV({ ...options, sheetFile: undefined, input: csv, reviewedLinkInputsFiles: [oldTuple],
    reviewEditsFile: unknownJournal, output: noSheetOutput });
  assert.equal(importManifest(noSheetOutput).reviewEdits.stale.length, 2);
  const missingChoice = JSON.stringify([{ person: missing.legacyKey, contact, kind: 'confirmed' }]);
  const missingJournal = f.save('missing-account-scope-journal.json', { kind: 'heartbeat-edits', entries: {
    [draftKey(legacyScope)]: missingChoice, [draftKey('unverified-other-scope')]: missingChoice
  } });
  const missingOutput = f.output('missing-account-scopes-held');
  importContactCSV({ ...options, reviewedLinkInputsFiles: [oldTuple], reviewEditsFile: missingJournal, output: missingOutput });
  assert.equal(importManifest(missingOutput).reviewEdits.stale.length, 2);
  const mismatchPage = path.join(f.folder, 'mismatched-page.html');
  fs.writeFileSync(mismatchPage, `<script id="link-people-data" type="application/json">${JSON.stringify({
    draftScope: 'a'.repeat(64), rows: []
  })}</script>`);
  const mismatchArgs = [...oldTupleArgs];
  mismatchArgs[mismatchArgs.indexOf('--historical-review-page') + 1] = mismatchPage;
  mismatchArgs[mismatchArgs.indexOf('--historical-review-page-sha256') + 1] = hash(fs.readFileSync(mismatchPage));
  const mismatchTuple = f.save('mismatch-tuple.json', mismatchArgs);
  assert.throws(() => importContactCSV({ ...options, reviewedLinkInputsFiles: [mismatchTuple], output: f.output('mismatched-page') }),
    /does not match exactly one/);
  assert.throws(() => importContactCSV({ ...options, reviewEditsFile: undefined, reviewedLinkInputsFiles: [mismatchTuple],
    output: f.output('mismatched-page-without-current-journal') }), /does not match exactly one/);
  fs.appendFileSync(oldPage, ' ');
  assert.throws(() => importContactCSV({ ...options, reviewedLinkInputsFiles: [oldTuple], output: f.output('tampered-page') }),
    /historical review page.*digest/i);
  assert.throws(() => importContactCSV({ ...options, reviewEditsFile: oldJournal, output: f.output('post-replay-same-journal') }),
    /immutable copy/);
  fs.appendFileSync(oldJournal, ' ');
  assert.throws(() => importContactCSV({ ...options, output: f.output('post-replay-tampered') }), /historical.*journal/i);
});

test('replacing a Muse export preserves historical and stable choices, including cross-source Sheet bindings', t => {
  const f = fixture(t), contact = f.target('older'), rejectedContact = f.target('same-a');
  const chat = (reportedChatId: string, participants: { name: string; id: string | null }[], day: number) => ({
    chatType: 'group' as const, reportedChatId, participants, reportedLatestSentAt: instant(day), nativeEvidenceVerified: false
  });
  const slot = (name: string, id: string | null = null) => ({ name, id });
  const paired = slot('Paired Fixture'), rejected = slot('Rejected Fixture'), other = slot('Other Member');
  const beforeMuse = f.save('messenger-before.json', { ...f.muse, records: [
    chat('paired-chat', [paired, other], 22), chat('rejected-chat', [rejected, other], 21)
  ] });
  const instagram = f.save('instagram-synthetic.json', { ...f.muse, source: 'instagram', records: [
    chat('paired-instagram', [slot(paired.name, 'paired-handle'), slot('Other Instagram')], 23)
  ] });
  const beforeOptions = { ...f.options, museFiles: [beforeMuse, instagram] };
  const before = f.output('before-refresh');
  importContactCSV({ ...beforeOptions, output: before });
  const data = f.review(before);
  const pair = data.rows.find(row => row.label === paired.name);
  const rejection = data.rows.find(row => row.label === rejected.name);
  assert.deepEqual(pair.members.map(member => member.source).sort(), ['instagram', 'messenger']);
  assert.ok(rejection);
  const decisions = [{ person: pair.key, contact, kind: 'confirmed' as const },
    { person: rejection.key, contact: rejectedContact, kind: 'rejected' as const }];
  const legacyDecisions = decisions.map(decision => ({ ...decision, person: decision.person === pair.key ? pair.legacyKey : rejection.legacyKey }));
  const legacyScope = hashJSON([data.inputs.reviewEvidenceDigest, null]);
  const journal = (name: string, choices: typeof decisions, scope = 'earlier') => f.save(name, { kind: 'heartbeat-edits',
    entries: { [draftKey(scope)]: JSON.stringify(choices) } });
  const afterMuse = f.save('messenger-after.json', { ...f.muse, records: [
    chat('rejected-chat', [other, slot(rejected.name, '41002')], 21),
    chat('paired-chat', [other, slot(paired.name, '41001')], 22),
    chat('new-chat', [slot(paired.name, '41001'), slot('Another Member')], 25)
  ] });
  const refresh = { ...beforeOptions, museFiles: [afterMuse, instagram] };
  const stableJournal = journal('stable-edits.json', decisions);
  const legacyJournal = journal('legacy-edits.json', legacyDecisions, legacyScope);
  const unchanged = f.output('unchanged-legacy');
  importContactCSV({ ...beforeOptions, reviewEditsFile: legacyJournal, output: unchanged });
  const { reviewEdits: unchangedEdits } = importManifest(unchanged);
  assert.deepEqual([unchangedEdits.applied, unchangedEdits.stale], [2, []]);
  for (const [name, options] of [
    ['legacy', { reviewEditsFile: legacyJournal, reviewedMuseFiles: [beforeMuse] }],
    // A repeated current snapshot before an unreplaced source must not shift the retained baseline's files.
    ['duplicate-current', { reviewEditsFile: legacyJournal, reviewedMuseFiles: [beforeMuse],
      museFiles: [afterMuse, f.save('messenger-after-copy.json', JSON.parse(fs.readFileSync(afterMuse, 'utf8'))), instagram] }],
    ['stable', { reviewEditsFile: stableJournal }]
  ] as const) {
    const output = f.output(name);
    importContactCSV({ ...refresh, ...options, reviewedMuseFiles: options.reviewedMuseFiles && [...options.reviewedMuseFiles],
      museFiles: 'museFiles' in options ? [...options.museFiles] : refresh.museFiles, output });
    const { reviewEdits } = importManifest(output);
    assert.deepEqual([reviewEdits.applied, reviewEdits.alreadyApplied, reviewEdits.stale], [2, 0, []]);
    const reviewed = f.review(output);
    assert.deepEqual([reviewed.people.length, reviewed.activeRejections.length, reviewed.reviewAttention.length], [1, 1, 0]);
    const node = f.graph(output).nodes.find(node => node.sheetContactKey === contact && node.platforms.includes('messenger'));
    assert.ok(node?.platforms.includes('instagram'));
    assert.equal(node.lastActivity?.slice(0, 10), '2026-11-25');
  }
  const withoutBaseline = f.output('without-baseline');
  importContactCSV({ ...refresh, reviewEditsFile: legacyJournal, output: withoutBaseline });
  assert.equal(importManifest(withoutBaseline).reviewEdits.stale.length, 2);
  assert.equal(f.review(withoutBaseline).reviewAttention.length, 2);
  const wrongScope = f.output('unverified-scope');
  importContactCSV({ ...refresh, reviewEditsFile: journal('unverified-edits.json', legacyDecisions),
    reviewedMuseFiles: [beforeMuse], output: wrongScope });
  assert.equal(importManifest(wrongScope).reviewEdits.stale.length, 2);
  assert.equal(f.review(wrongScope).people.length, 0);
  const mixed = f.output('mixed-journal');
  const mixedJournal = f.save('mixed-edits.json', { kind: 'heartbeat-edits', entries: {
    [draftKey(legacyScope)]: JSON.stringify([legacyDecisions[0]]),
    [draftKey('newest')]: JSON.stringify([{ ...decisions[0], kind: 'rejected' }])
  } });
  importContactCSV({ ...refresh, reviewEditsFile: mixedJournal, reviewedMuseFiles: [beforeMuse], output: mixed });
  assert.equal(importManifest(mixed).reviewEdits.ambiguous.length, 1);
  assert.deepEqual([f.review(mixed).people.length, f.review(mixed).activeRejections.length], [0, 1]);
  const repeatedRun = (name: string, entries: [string, typeof decisions][]) => {
    const output = f.output(name);
    importContactCSV({ ...refresh, reviewedMuseFiles: [beforeMuse], output, reviewEditsFile: f.save(`${name}.json`,
      { kind: 'heartbeat-edits', entries: Object.fromEntries(entries.map(([scope, choices]) => [draftKey(scope), JSON.stringify(choices)])) }) });
    return { edits: importManifest(output).reviewEdits, review: f.review(output) };
  };
  for (const [name, entries] of [
    ['unverifiable-first', [['unknown-history', legacyDecisions], [legacyScope, legacyDecisions]]],
    ['unverifiable-last', [[legacyScope, legacyDecisions], ['unknown-history', legacyDecisions]]]
  ] as const) {
    const { edits } = repeatedRun(name, entries.map(([scope, choices]) => [scope, [...choices]]));
    assert.deepEqual([edits.choices, edits.applied, edits.stale.length], [2, 2, 0],
      `${name}: an unverifiable copy of a verified choice is a duplicate, not a second stale one`);
  }
  const overridden = repeatedRun('unverifiable-after-newer-rejection', [[legacyScope, [legacyDecisions[0]]],
    ['newest', [{ ...decisions[0], kind: 'rejected' }]], ['unknown-history', [legacyDecisions[0]]]]);
  assert.deepEqual([overridden.edits.ambiguous.length, overridden.review.people.length, overridden.review.activeRejections.length],
    [1, 0, 1], 'an unverifiable duplicate never outranks a newer verified decision');

  const ambiguousOutput = f.output('ambiguous-roster');
  const ambiguousMuse = f.save('ambiguous-roster.json', { ...f.muse, records: [
    chat('paired-chat', [other, slot(paired.name, '41001'), slot(paired.name, '41003')], 22)
  ] });
  importContactCSV({ ...refresh, museFiles: [ambiguousMuse, instagram], reviewEditsFile: stableJournal, output: ambiguousOutput });
  assert.equal(f.review(ambiguousOutput).people.length, 0);
  assert.ok(importManifest(ambiguousOutput).reviewEdits.stale.some((choice: { contact: string }) => choice.contact === contact));

  const stableLinks = linkPeopleFile(data, decisions, now);
  const approvalOnly = f.save('approval-only.json', linkPeopleFile(data, [decisions[0]], now));
  const olderRejection = journal('older-rejection.json', [legacyDecisions[1]], legacyScope);
  for (const [name, options, reviewedMuse] of [
    ['refreshed', refresh, [beforeMuse]],
    ['unchanged', beforeOptions]
  ] as const) {
    const output = f.output(`${name}-legacy-journal-with-v4-links`);
    importContactCSV({ ...options, output, peopleLinksFile: approvalOnly, reviewEditsFile: olderRejection,
      reviewedMuseFiles: reviewedMuse && [...reviewedMuse] });
    const reviewed = f.review(output);
    assert.deepEqual([reviewed.people.length, reviewed.activeRejections.length], [1, 1]);
    const { reviewEdits } = importManifest(output);
    assert.deepEqual([reviewEdits.applied, reviewEdits.stale], [1, []]);
  }
  const pinnedLinks = { ...v3Review(data), people: stableLinks.people.map(({ identity, ...person }) => person),
    rejections: [{ person: rejection.legacyKey, contact: rejectedContact }] };
  const { inputs, rejections: _rejections, ...unpinned } = pinnedLinks;
  assert.ok(inputs.reviewEvidenceDigest);
  const currentPin = f.output('current-pin-with-retained-export');
  importContactCSV({ ...beforeOptions, output: currentPin, reviewedMuseFiles: [afterMuse],
    peopleLinksFile: f.save('current-pin.json', pinnedLinks),
    reviewEditsFile: journal('unknown-history.json', legacyDecisions, 'unknown-history') });
  const currentPinReview = f.review(currentPin);
  assert.deepEqual([currentPinReview.people.length, currentPinReview.activeRejections.length], [1, 1]);
  const { reviewEdits: currentPinEdits } = importManifest(currentPin);
  assert.deepEqual([currentPinEdits.applied, currentPinEdits.alreadyApplied, currentPinEdits.inSavedLinks,
    currentPinEdits.stale.length], [0, 1, 1, 0], 'unverifiable history already held by the saved links is not unused evidence');
  const heldHistory = f.output('held-links-with-unverifiable-history');
  const { reviewEvidenceDigest: _digest, ...legacyInputs } = inputs;
  importContactCSV({ ...refresh, output: heldHistory, reviewedMuseFiles: [beforeMuse],
    peopleLinksFile: f.save('held-history-links-first.json', { ...unpinned, schemaVersion: 2, inputs: legacyInputs,
      people: stableLinks.people.map(({ identity, ...person }) => person) }),
    reviewEditsFile: journal('held-history.json', legacyDecisions, 'unknown-history') });
  const { reviewEdits: heldEdits } = importManifest(heldHistory);
  assert.deepEqual([heldEdits.applied, heldEdits.inSavedLinks, heldEdits.stale.length], [0, 1, 1],
    'only the rejection absent from the saved links stays unused');
  assert.equal(f.review(heldHistory).people.length, 0, 'an unverifiable journal never pins a held chat slot');
  const held = f.output('unpinned-links');
  const unpinnedResult = importContactCSV({ ...refresh, output: held, reviewedMuseFiles: [beforeMuse],
    peopleLinksFile: f.save('unpinned-links.json', { ...unpinned, schemaVersion: 1,
      people: [{ displayName: pair.label, members: pair.members }] }) });
  assert.equal(unpinnedResult.unresolvedPeopleLinks, 1);
  assert.equal(f.review(held).people.length, 0);
  const reusedSlotMuse = f.save('reused-slot.json', { ...f.muse, records: [
    chat('paired-chat', [slot(paired.name, '41004'), other], 22)
  ] });
  const reusedSlot = f.output('unpinned-reused-slot');
  const legacyLinks = f.save('unpinned-reused-slot-links.json', { ...unpinned, schemaVersion: 1,
    people: [{ displayName: pair.label, members: pair.members }] });
  const noHistory = importContactCSV({ ...refresh, output: reusedSlot, museFiles: [reusedSlotMuse, instagram],
    peopleLinksFile: legacyLinks });
  assert.equal(noHistory.unresolvedPeopleLinks, 1);
  assert.equal(f.review(reusedSlot).people.length, 0);
  const heldLinks = f.save('held-history-links.json', { ...unpinned, schemaVersion: 2, inputs: legacyInputs,
    people: stableLinks.people.map(({ identity, ...person }) => person) });
  const reusedRejectionMuse = f.save('reused-rejection-slot.json', { ...f.muse, records: [
    chat('rejected-chat', [other, slot('Replacement Member', '41009')], 21),
    chat('paired-chat', [other, slot(paired.name, '41001')], 22)
  ] });
  const verifiedReuse = f.output('verified-history-on-reused-slot');
  importContactCSV({ ...refresh, output: verifiedReuse, museFiles: [reusedRejectionMuse, instagram],
    reviewedMuseFiles: [beforeMuse], reviewEditsFile: legacyJournal, peopleLinksFile: f.save('reused-pinned.json', pinnedLinks) });
  const reuseEdits = importManifest(verifiedReuse).reviewEdits;
  assert.deepEqual([reuseEdits.inSavedLinks, reuseEdits.stale.some((choice: { kind: string }) => choice.kind === 'rejected')],
    [0, true], 'a choice with verified identity evidence is never excused by a raw slot key in the saved links');
  const anchorless = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  anchorless.tabs[0].values = anchorless.tabs[0].values.filter((row: unknown[]) => row[0] !== 'older');
  const droppedAnchor = f.output('held-history-without-anchor');
  importContactCSV({ ...refresh, output: droppedAnchor, reviewedMuseFiles: [beforeMuse], peopleLinksFile: heldLinks,
    sheetFile: f.save('anchorless-sheet.json', anchorless), reviewedSheetFile: f.options.sheetFile,
    reviewEditsFile: journal('dropped-anchor-history.json', legacyDecisions, 'unknown-history') });
  assert.deepEqual([importManifest(droppedAnchor).reviewEdits.inSavedLinks, importManifest(droppedAnchor).reviewEdits.stale.length],
    [0, 2], 'a saved link dropped before this build cannot hold an unverifiable choice');
  for (const [name, file] of [['stable-links', stableLinks], ['pinned-links', pinnedLinks]] as const) {
    const output = f.output(name), peopleLinksFile = f.save(`${name}.json`, file);
    const result = importContactCSV({ ...refresh, peopleLinksFile, reviewedMuseFiles: [beforeMuse], output,
      ...(name === 'pinned-links' ? { reviewEditsFile: journal('pinned-unverifiable-rejection.json', [legacyDecisions[1]],
        'unknown-history') } : {}) });
    const reviewed = f.review(output);
    if (name === 'pinned-links') {
      const { reviewEdits: pinnedEdits } = importManifest(output);
      assert.deepEqual([pinnedEdits.inSavedLinks, pinnedEdits.stale.length], [1, 0],
        'the pinned rejection, translated through its retained and current accounts, holds the same unverifiable choice');
    }
    assert.equal(result.unresolvedPeopleLinks, 0);
    assert.deepEqual([reviewed.people.length, reviewed.activeRejections.length], [1, 1]);
    assert.equal(f.page(output, 'people-links.original.json'), fs.readFileSync(peopleLinksFile, 'utf8'));
    assert.ok(f.graph(output).nodes.some(node => node.sheetContactKey === contact &&
      node.platforms.includes('messenger') && node.platforms.includes('instagram')));
  }
  const convergedMuse = f.save('converged-roster.json', { ...f.muse, records: [
    chat('paired-chat', [other, slot(paired.name, '41001')], 22),
    chat('second-paired-chat', [slot(paired.name, '41001'), other], 23)
  ] });
  const converging = f.save('converging-links.json', { ...stableLinks, rejections: [],
    people: ['paired-chat', 'second-paired-chat'].map(reportedChatId => ({
      displayName: stableLinks.people[0].displayName,
      members: [{ source: 'google-contacts', sourceKey: contact },
        { source: 'messenger', reportedChatId, participantIndex: 0, participantName: paired.name }],
      identity: { accounts: [hashJSON(['messenger', 'chat-name', reportedChatId, paired.name])] }
    })) });
  const converged = f.output('converged-links');
  importContactCSV({ ...refresh, output: converged, museFiles: [convergedMuse, instagram],
    reviewedMuseFiles: [beforeMuse], peopleLinksFile: converging });
  assert.equal(f.review(converged).people.length, 1);
  assert.equal(JSON.parse(f.page(converged, 'people-links.json')).people.length, 1);

  const editedSheet = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  const editedContact = editedSheet.tabs[0].values.find((row: unknown[]) => row[0] === 'same-a');
  editedContact[1] = 'Replacement Fixture';
  editedContact[3] = [{ label: 'Home', value: 'replacement@example.invalid' }];
  const combined = f.output('combined-refresh');
  importContactCSV({ ...refresh, output: combined, reviewedMuseFiles: [beforeMuse], reviewedSheetFile: f.options.sheetFile,
    sheetFile: f.save('replacement-sheet.json', editedSheet), peopleLinksFile: f.save('combined-pinned.json', pinnedLinks) });
  const combinedReview = f.review(combined);
  assert.equal(combinedReview.people.length, 1);
  assert.equal(combinedReview.activeRejections.length, 0);
  assert.equal(combinedReview.rejections.length, 1);
  assert.ok(combinedReview.reviewAttention.some(item => item.kind === 'Rejection'));
});

test('an unverified journal cannot reject a new account occupying a secondary auto-join slot', t => {
  const f = fixture(t), contact = f.target('older');
  const sheet = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  sheet.tabs[0].values[1][2] = [{ Name: 'Cedar Fixture' }, { Name: 'Maple Fixture' }];
  const sheetFile = f.save('alias-sheet.json', sheet);
  const muse = (file: string, base: number) => f.save(file, { ...f.muse,
    records: ['Older Fixture', 'Cedar Fixture', 'Maple Fixture'].map((name, index) => ({
      chatType: 'one_to_one', reportedChatId: `alias-chat-${index}`,
      participants: [{ name, id: index === 2 ? String(base) : null }],
      reportedLatestSentAt: instant(20 + index), nativeEvidenceVerified: false
    })) });
  const prior = muse('alias-before.json', 51000), current = muse('alias-after.json', 52000);
  const baseline = f.output('prior-aliases');
  importContactCSV({ ...f.options, sheetFile, museFiles: [prior], output: baseline });
  const old = f.review(baseline).rows.find(row => row.rejectionOnly && row.autoJoin?.name === 'Maple Fixture');
  assert.ok(old?.legacyKey);
  const output = f.output('current-aliases');
  const reviewEditsFile = f.save('unverified-alias-edit.json', { kind: 'heartbeat-edits',
    entries: { [draftKey('unverified')]: JSON.stringify([{ person: old.legacyKey, contact, kind: 'rejected' }]) } });
  importContactCSV({ ...f.options, sheetFile, museFiles: [current], reviewedMuseFiles: [prior], reviewEditsFile, output });
  const review = f.review(output), replacement = review.rows.find(row => row.legacyKey === old.legacyKey);
  assert.ok(replacement?.rejectionOnly);
  assert.notEqual(replacement.key, old.key);
  assert.equal(review.activeRejections.length, 0);
  assert.equal(importManifest(output).reviewEdits.stale.length, 1);
});

test('pinned v3 groups sharing provider accounts coalesce before v4 validation', t => {
  const f = fixture(t);
  const names = ['Cedar Fixture', 'Maple Fixture'];
  const records = [0, 1, 2, 3].map(index => ({
    chatType: 'one_to_one', reportedChatId: `converging-chat-${index}`,
    participants: [{ name: names[index % 2], id: String(53000 + index % 2) }], reportedLatestSentAt: instant(20 + index),
    nativeEvidenceVerified: false
  }));
  const prior = f.save('pinned-prior.json', { ...f.muse, records });
  const baseline = f.output('pinned-prior');
  importContactCSV({ ...f.options, museFiles: [prior], output: baseline });
  const groups = [0, 2].map(start => ({
    carriedLegacy: true, displayName: names[0],
    members: records.slice(start, start + 2).map(record => ({
      source: 'messenger', reportedChatId: record.reportedChatId, participantIndex: 0, participantName: record.participants[0].name
    }))
  }));
  const pinned = f.save('converging-v3.json', { ...v3Review(f.review(baseline)), people: groups });
  const imported = loadContactImport({ ...f.options, museFiles: [prior], output: f.output('migration-only') });
  const graph = contactSnapshotGraph({ ...imported, muse: imported.graphMuse, buildAt: now, collectLinkEvidence: true });
  const links = readPeopleLinks(pinned, 'private');
  const migrated = migrateReviewLinks(links, graph, graph, new Set(), { activeRejections: links.rejections });
  assert.equal(validatePeopleLinks(migrated, 'private').people.length, 1);
});

test('a build applies Review links choices saved in the helper edit store under any draft scope, never undone ones', t => {
  const f = fixture(t), review = f.review(), contact = f.target('same-a');
  const row = review.rows.find(row => row.label === 'same.fixture@example.invalid');
  assert.ok(row && !row.confirmedMatch);
  const store = path.join(f.folder, 'heartbeat-edits.jsonl');
  const line = (rev: number, scope: string, drafts: unknown[]) =>
    JSON.stringify({ rev, key: draftKey(scope), value: JSON.stringify(drafts) }) + '\n';
  // Accepted on an older build's page; a newer link to another contact was saved and then undone.
  fs.writeFileSync(store, line(1, 'older-build', [{ person: row.key, contact, kind: 'confirmed' }]) +
    line(2, review.draftScope, [{ person: row.key, contact: f.target('same-b'), kind: 'confirmed' }]) +
    line(3, review.draftScope, []));
  const journal = fs.readFileSync(store);
  const output = f.output('with-edits');
  importContactCSV({ ...f.options, reviewEditsFile: store, output });
  assert.deepEqual(fs.readFileSync(store), journal, 'builds only read the edit store');
  const after = f.review(output);
  const linked = after.rows.find(candidate => candidate.identity.person === row.identity.person);
  assert.equal(linked?.confirmedMatch, 'review');
  assert.equal(after.contacts[linked.inferredTarget].key, contact);
  assert.notEqual(after.draftScope, review.draftScope, 'the page opens without drafts for choices the build applied');
  const { reviewEdits } = importManifest(output);
  assert.deepEqual([reviewEdits.applied, reviewEdits.alreadyApplied, reviewEdits.stale, reviewEdits.ambiguous], [1, 0, [], []]);
  const reviewed = path.join(output, 'preview', 'people-links.reviewed.json');
  assert.equal(JSON.parse(fs.readFileSync(reviewed, 'utf8')).people.length, 1);

  const again = f.output('again');
  importContactCSV({ ...f.options, peopleLinksFile: reviewed, reviewEditsFile: store, output: again });
  const rebuilt = importManifest(again).reviewEdits;
  assert.deepEqual([rebuilt.applied, rebuilt.alreadyApplied, rebuilt.stale], [0, 1, []]);
  assert.equal(f.review(again).rows.find(candidate => candidate.identity.person === row.identity.person)?.confirmedMatch, 'review');
  const legacyLinked = f.output('legacy-key-after-link');
  importContactCSV({ ...f.options, output: legacyLinked, reviewEditsFile: f.save('legacy-key-after-link.json', { kind: 'heartbeat-edits',
    entries: { [draftKey('unverifiable')]: JSON.stringify([{ person: row.legacyKey, contact: f.target('older'), kind: 'confirmed' }]) } }) });
  const legacyEdits = importManifest(legacyLinked).reviewEdits;
  assert.deepEqual([legacyEdits.applied, legacyEdits.stale.length], [1, 0],
    'a replayed legacy choice is checked by the identity it linked, even when linking changes its slot group');
  assert.equal(JSON.parse(fs.readFileSync(path.join(legacyLinked, 'preview', 'people-links.reviewed.json'), 'utf8')).people.length, 1);
});

// A Muse-only Instagram account (Muse chat ID and Muse-reported profile ID, no native evidence) chosen for a Sheet contact
// in a Sheet edited since the reviewed Sheet.
function museOnlyInstagram(t: TestContext, edit: (rows: unknown[][]) => void) {
  const f = fixture(t);
  const sheet = JSON.parse(fs.readFileSync(f.options.sheetFile, 'utf8'));
  edit(sheet.tabs[0].values);
  const museFile = f.save('muse-instagram.json', { ...f.muse, source: 'instagram', records: [{
    chatType: 'one_to_one', reportedChatId: '73519', reportedLatestSentAt: instant(23), nativeEvidenceVerified: false,
    participants: [{ id: '17840000000000001', name: 'fixturehandle' }] }] });
  const options = { ...f.options, sheetFile: f.save('sheet-current.json', sheet), reviewedSheetFile: f.options.sheetFile,
    museFiles: [...f.options.museFiles, museFile] };
  const build = (name: string, extra: { peopleLinksFile?: string; reviewEditsFile?: string } = {}) => {
    const output = f.output(name);
    importContactCSV({ ...options, ...extra, output });
    return output;
  };
  const review = f.review(build('muse-instagram'));
  const row = review.rows.find(row => row.label === 'fixturehandle');
  assert.deepEqual(row?.members.map(member => member.source), ['instagram']);
  const saveChoice = (contact: string) => {
    const store = path.join(f.folder, 'heartbeat-edits.jsonl');
    fs.writeFileSync(store, JSON.stringify({ rev: 1, key: draftKey(review.draftScope),
      value: JSON.stringify([{ person: row.key, contact, kind: 'confirmed' }]) }) + '\n');
    return store;
  };
  return { f, review, row, build, saveChoice };
}

test('an owner choice or saved approval group binds a Muse-only Instagram account to a Sheet contact added since review', t => {
  const { f, review, row, build, saveChoice } = museOnlyInstagram(t, rows => {
    rows.push(['late', 'Late Fixture', [], [], [], [], [], '']);
  });
  const contact = review.contacts.find(contact => contact.name === 'Late Fixture').key;
  const check = (output: string) => {
    const node = f.graph(output).nodes.find(node => node.sheetContactKey === contact);
    assert.ok(node?.confirmed && node.platforms.includes('instagram'), 'the account and its chat are on the chosen contact');
    assert.equal(f.triage(output).find(entry => entry.id === 'late')?.activity?.day, '2026-11-23');
    const rebuilt = f.review(output);
    assert.deepEqual(rebuilt.reviewAttention, []);
    const linked = rebuilt.rows.find(candidate => candidate.identity.person === row.identity.person);
    assert.equal(rebuilt.contacts[linked.inferredTarget].key, contact);
    assert.deepEqual(linkPeopleFile(rebuilt, [{ person: linked.key, contact, kind: 'rejected' }], now).people, [],
      'Undo still separates the account');
  };
  const chosen = build('choice', { reviewEditsFile: saveChoice(contact) });
  check(chosen);
  const { reviewEdits } = importManifest(chosen);
  assert.deepEqual([reviewEdits.applied, reviewEdits.stale], [1, []]);
  check(build('group', { peopleLinksFile: f.save('approval-group.json',
    linkPeopleFile(review, [{ person: row.key, contact, kind: 'confirmed' }], now)) }));
});

test('saved choice counts report a merged choice the build still holds, with its reason', t => {
  // The chosen contact lost the email it had when the links were reviewed, so the build holds the new link.
  const { f, review, build, saveChoice } = museOnlyInstagram(t, rows => {
    rows.find(row => row[0] === 'native')[3] = [];
  });
  const contact = review.contacts.find(contact => contact.name === 'Native Fixture').key;
  const output = build('held', { reviewEditsFile: saveChoice(contact) });
  assert.equal(f.graph(output).nodes.find(node => node.label === 'fixturehandle')?.sheetContactKey, undefined);
  const { reviewEdits } = importManifest(output);
  assert.equal(reviewEdits.applied, 0);
  assert.deepEqual(reviewEdits.stale.map(({ contact, reason }: { contact: string; reason: string }) => ({ contact, reason })),
    [{ contact, reason: 'conflict' }]);
  assert.deepEqual(f.review(output).reviewAttention.map(item => item.reason), ['conflict'], 'the held choice is listed once');
});
test('a saved Review links choice replaces an older file entry for the same pair; stale and replaced choices are reported', t => {
  const f = fixture(t), review = f.review(), contact = f.target('same-a');
  const row = review.rows.find(row => row.label === 'same.fixture@example.invalid');
  const older = linkPeopleFile(review, [{ person: row.key, contact, kind: 'rejected' }], now);
  assert.equal(older.rejections.length, 1);
  const peopleLinksFile = f.save('older-links.json', older);
  // The helper's exported edits keep entries oldest first.
  const reviewEditsFile = f.save('exported-edits.json', { kind: 'heartbeat-edits', importVersion: 2, revision: 2, imported: [],
    entries: {
      [draftKey('first')]: JSON.stringify([{ person: row.key, contact, kind: 'rejected' }]),
      [draftKey('second')]: JSON.stringify([{ person: row.key, contact, kind: 'confirmed' },
        { person: 'no-longer-observed', contact: f.target('older'), kind: 'confirmed' }])
    } });
  const output = f.output('conflict');
  importContactCSV({ ...f.options, peopleLinksFile, reviewEditsFile, output });
  const after = f.review(output);
  assert.equal(after.rows.find(candidate => candidate.identity.person === row.identity.person)?.confirmedMatch, 'review');
  const reviewed = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'people-links.reviewed.json'), 'utf8'));
  assert.deepEqual([reviewed.people.length, reviewed.rejections], [1, []], 'the newer link replaced the older Not the same');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(output, 'preview', 'people-links.original.json'), 'utf8')), older);
  const { reviewEdits, ownerConfirmedPeople } = importManifest(output);
  assert.equal(ownerConfirmedPeople.file, 'people-links.reviewed.json');
  assert.equal(reviewEdits.applied, 1);
  assert.deepEqual(reviewEdits.stale.map(({ kind, contact, reason }: { kind: string; contact: string; reason: string }) =>
    ({ kind, contact, reason })), [{ kind: 'confirmed', contact: f.target('older'), reason: 'missing-person' }]);
  assert.deepEqual(reviewEdits.ambiguous.map(({ kind, person }: { kind: string; person: string }) => ({ kind, person })),
    [{ kind: 'rejected', person: row.key }]);
  assert.deepEqual(after.reviewAttention, [{ kind: 'Confirmation', label: 'Older Fixture', reason: 'missing-person' }]);
});