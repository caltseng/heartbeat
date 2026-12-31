import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { tempFolder, cli } from '../dev/fixtures.ts';
import { hash, PNG_SIGNATURE } from '../core/lib.ts';
import { projectPreviewSheet, projectSheetAliases, sheetContactsBy, validateSheetReviewBinding } from './preview-sheet.ts';
import { sheetDuplicatePairs } from './sheet-duplicates.ts';
import { importContactCSV } from '../preview/contact-csv.ts';
import { loadContactImport } from './contact-import.ts';
import { renderTriagePage, renderWorkspace } from '../preview/contact-dashboard.ts';
import { projectGoogleCSV } from './contact-data.ts';
import { connectionModel, contactSnapshotGraph } from './connection-graph.ts';
import { stablePeopleReview } from './people-review.ts';
import { linkPeopleFile, prepareLinkPeople } from '../preview/link-people-data.ts';
import { readSelfLinks, validatePeopleLinks } from '../links/link-files.ts';
import { CONNECTIONS_SCRIPT } from '../preview/connection-panel.ts';
import { dashboardSources } from './source-coverage.ts';
import { HOUSEHOLDS_TAB, MERGE_ADDED_MAILBOXES_COLUMN } from './sheet-tables.ts';
import type { MuseSource, PeopleLinks } from './connection-types.ts';
import { emailKey, mailboxKey, normalized } from '../core/identity.ts';
import { saveOwnerNameRule, updateNameRule } from '../links/self-links.ts';
import { readGmailMetadata } from '../sources/gmail-metadata.ts';


const now = '2026-11-26T12:00:00.000Z';
const asOf = '2026-11-25T10:00:00.000Z';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
function fixture(dataClass = 'synthetic') {
  const values: unknown[][] = [
    ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
      'Source CSV rows', 'Household (review)', 'Future field'],
    ['contact-fixture-a', 'Same Fixture', '[{"givenName":"Same","unknown":"retained"}]',
      '[{"label":"Home","value":"a@example.invalid","future":true}]', '[]',
      '[{"unknownPostalShape":"retained"}]', '[2]', '', { unknown: ['retained'] }],
    ['contact-fixture-b', 'Same Fixture', [], [{ label: 'Work', value: 'b@example.invalid' }], [], [], [3], 'household-fixture', null],
    ['contact-fixture-c', '', '[]', '[]', '[]', '[]', '[4]', 'unrecognized-reference', 'retained']
  ];
  return { schemaVersion: 1, dataClass, kind: 'google-sheets-contacts', spreadsheetId: 'synthetic-sheet-namespace',
    selectedTab: 'Selected fixture', retrievedAt: now, asOf,
    tabs: [{ title: 'Selected fixture', values }, { title: HOUSEHOLDS_TAB,
      values: [['household_id', 'label'], ['household-fixture', 'Explicit fixture household']] },
    { title: 'Unknown fixture tab', values: [['keep'], ['unchanged']] }], futureEnvelope: { retained: true } };
}
const project = (value = fixture()) => projectPreviewSheet(encode(value), value.dataClass as 'synthetic', now);

test('selected enriched Sheet preserves JSON arrays, explicit households, blanks and unknown data without combining names', () => {
  const snapshot = project();
  assert.equal(snapshot.contacts.length, 3);
  assert.notEqual(snapshot.contacts[0].personId, snapshot.contacts[1].personId);
  assert.deepEqual(snapshot.contacts[0].addresses, [{ type: 'email', value: 'a@example.invalid' }]);
  assert.deepEqual(snapshot.contacts[0].sheet.fields['Name details'], [{ givenName: 'Same', unknown: 'retained' }]);
  assert.deepEqual(snapshot.contacts[0].sheet.fields['Future field'], { unknown: ['retained'] });
  assert.deepEqual(snapshot.contacts[0].sheet.fields['Postal addresses'], [{ unknownPostalShape: 'retained' }]);
  assert.equal(snapshot.contacts[1].sheet.fields['Future field'], null);
  assert.deepEqual(snapshot.contacts.map(contact => [contact.sheet.householdStatus, contact.sheet.householdId]),
    [['blank', null], ['explicit', 'household-fixture'], ['unrecognized', null]]);
  assert.deepEqual(snapshot.sheet.households['household-fixture'].people, [snapshot.contacts[1].personId]);
  const changed = fixture();
  changed.tabs[0].values[1][1] = 'Renamed Fixture';
  changed.tabs[0].values = [changed.tabs[0].values[0], ...changed.tabs[0].values.slice(1).reverse()];
  const refreshed = project(changed);
  for (const contact of snapshot.contacts) {
    const next = refreshed.contacts.find(row => row.id === contact.id);
    assert.equal(next.personId, contact.personId);
    assert.equal(next.sourceKey, contact.sourceKey);
  }
  assert.notEqual(refreshed.inputDigest, snapshot.inputDigest);
  changed.spreadsheetId = 'different-synthetic-sheet';
  assert.notEqual(project(changed).contacts.find(row => row.id === snapshot.contacts[0].id).sourceKey,
    snapshot.contacts[0].sourceKey);
});

test('malformed selected Sheet fails explicitly rather than selecting a different tab or interpreting delimited data', () => {
  const invalid = [
    (value: ReturnType<typeof fixture>) => { value.selectedTab = 'missing'; },
    (value: ReturnType<typeof fixture>) => { value.tabs[0].values[2][0] = 'contact-fixture-a'; },
    (value: ReturnType<typeof fixture>) => { value.tabs[0].values[1][0] = ' '; },
    (value: ReturnType<typeof fixture>) => { value.tabs[0].values[0][1] = 'Contact ID'; },
    (value: ReturnType<typeof fixture>) => { value.tabs[0].values[1][3] = 'a@example.invalid'; },
    (value: ReturnType<typeof fixture>) => { value.tabs[0].values[1][4] = '{}'; },
    (value: ReturnType<typeof fixture>) => { value.tabs[0].values[1][3] = '[{"value":"a@example.invalid"}]'; },
    (value: ReturnType<typeof fixture>) => { value.asOf = 'not-an-instant'; },
    (value: ReturnType<typeof fixture>) => { value.retrievedAt = undefined; },
    (value: ReturnType<typeof fixture>) => { value.tabs.push(value.tabs[0]); }
  ];
  for (const mutate of invalid) {
    const value = fixture(); mutate(value);
    assert.throws(() => project(value));
  }
  const unknownTime = fixture(); unknownTime.asOf = null; unknownTime.retrievedAt = null;
  assert.equal(project(unknownTime).sheet.asOf, null);
  const snapshot = project(unknownTime);
  assert.deepEqual(dashboardSources({ snapshot, observations: null, muse: [], photoRounds: [] })[0],
    { source: 'google-sheets', family: 'google-sheets', label: 'Selected Sheet snapshot (offline; not live sync)', retrievedAt: null, asOf: null,
      coverage: { start: null, end: null, completeness: 'unknown', basis: 'Scope unknown' },
      savedCount: { value: snapshot.contacts.length, unit: 'contact' } });
});

test('Sheet duplicate review distinguishes normalized names, nicknames and confirmed rules', () => {
  const value = fixture(), rows = value.tabs[0].values;
  rows[1][1] = 'Bob Fixture';
  rows[2][1] = 'Robert Q. Fixture';
  rows[3][1] = ' Bób  Fixture ';
  const snapshot = project(value);
  const pairs = sheetDuplicatePairs(snapshot.contacts);
  assert.deepEqual(pairs.map(pair => pair.reason), ['name', 'nickname', 'nickname']);
  rows[3][1] = '';
  assert.deepEqual(sheetDuplicatePairs(project(value).contacts, {
    sameAs: [{ name: 'Bob Fixture', as: 'Robert Q. Fixture' }]
  }).map(pair => pair.reason), ['confirmed']);
  assert.deepEqual(sheetDuplicatePairs(snapshot.contacts, { separateNames: ['Bob Fixture'] }), []);
});

test('legacy merged Sheets still match existing review pins and explicit mailbox provenance changes them', () => {
  const addresses = [{ label: 'Home', value: 'a@example.invalid' }];
  const values = [
    ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
      'Source CSV rows', 'Household (review)', 'merged_into'],
    ['a', 'Alder Fixture', [], addresses, [], [], [], '', 'b'],
    ['b', 'Birch Fixture', [], addresses, [], [], [], '', '']
  ];
  const value = { schemaVersion: 1, dataClass: 'synthetic', kind: 'google-sheets-contacts', spreadsheetId: 'fingerprint-fixture',
    selectedTab: 'Contacts', retrievedAt: now, asOf, tabs: [{ title: 'Contacts', values }] };
  const legacy = projectPreviewSheet(encode(value), 'synthetic', now);
  // Captured from the original sheet-identity-v1 projection.
  const pin = '0b9f0b0d249d5c4a350da7c46eebaaed851eedc1b4da40620acbea736087b817';
  assert.equal(validateSheetReviewBinding(legacy.inputDigest, pin, legacy), false);

  values[0].push(MERGE_ADDED_MAILBOXES_COLUMN);
  values[1].push('[]');
  const shared = projectPreviewSheet(encode(value), 'synthetic', now);
  assert.throws(() => validateSheetReviewBinding(legacy.inputDigest, pin, shared), /identity evidence changed/);
  assert.equal(validateSheetReviewBinding(legacy.inputDigest, pin, shared, legacy), true);

  values[1][9] = '["a@example.invalid"]';
  const copied = projectPreviewSheet(encode(value), 'synthetic', now);
  assert.equal(validateSheetReviewBinding(shared.inputDigest, shared.sheet.identityFingerprint, copied, shared), true);
});

test('Sheet duplicate review uses normalized mailbox and phone evidence', () => {
  const value = fixture(), rows = value.tabs[0].values;
  rows[1][3] = '[{"label":"Work","value":"a.fixture+work@gmail.com"}]';
  rows[2][3] = '[{"label":"Home","value":"afixture@gmail.com"}]';
  rows[2][1] = 'Different Name';
  rows[2][4] = '[{"label":"Home","value":"+12025550110"}]';
  rows[3][4] = '[{"label":"Work","value":"(202) 555-0110"}]';
  assert.deepEqual(sheetDuplicatePairs(project(value).contacts).map(pair => [pair.ids, pair.reason]), [
    [['contact-fixture-a', 'contact-fixture-b'], 'email'], [['contact-fixture-b', 'contact-fixture-c'], 'phone']
  ]);
});

test('Sheet merged rows resolve through chains and share the survivor across explicit households', () => {
  const value = fixture(), rows = value.tabs[0].values;
  const prior = project(value);
  rows[0].push('merged_into');
  rows[1].push('');
  rows[2].push('contact-fixture-a');
  rows[3].push('contact-fixture-b');
  rows[3][7] = 'second-household';
  value.tabs[1].values.push(['second-household', 'Second fixture household']);
  const merged = project(value);
  const [survivor] = merged.contacts;
  assert.deepEqual(merged.contacts.map(contact => contact.id), ['contact-fixture-a']);
  const bySource = sheetContactsBy(merged, 'sourceKey');
  assert.equal(bySource.get(prior.contacts[2].sourceKey), survivor);
  assert.deepEqual(survivor.sheet.householdIds, ['household-fixture', 'second-household']);
  assert.deepEqual(merged.sheet.households['second-household'].people, [survivor.personId]);
  assert.deepEqual(sheetDuplicatePairs(merged.contacts), []);
  const options: Parameters<typeof renderWorkspace>[0] = {
    snapshot: merged, observations: null, suggestions: [], timeZone: 'UTC'
  };
  const pages = renderWorkspace(options);
  const renderedData = <T>(page: string, id: string): T =>
    JSON.parse(new RegExp(`<script id="${id}"[^>]*>([^<]*)</script>`).exec(page)[1]);
  const { people } = renderedData<{ people: [unknown, string][] }>(pages.people, 'workspace-data');
  const { contacts } = renderedData<{ contacts: { id: string }[] }>(renderTriagePage(options), 'friendship-tag-data');
  assert.deepEqual(people.map(contact => contact[1]), [survivor.id]);
  assert.deepEqual(contacts.map(contact => contact.id), [survivor.id]);
  assert.deepEqual(dashboardSources({ snapshot: merged, observations: null, muse: [], photoRounds: [] })[0].savedCount,
    { value: 1, unit: 'contact' });
  rows[1][9] = 'contact-fixture-c';
  assert.throws(() => project(value), /cycle/);
  rows[1][9] = 'missing-contact';
  assert.throws(() => project(value), /existing Contact ID/);
});

test('prior links for merged Sheet rows give one chart contact but conflicting participants stay distinct', () => {
  const value = fixture(), before = project(value);
  const people = before.contacts.slice(0, 2).map((contact, i) => ({ displayName: contact.displayName, members: [
    { source: 'google-contacts' as const, sourceKey: contact.sourceKey },
    { source: 'groupme' as const, userId: String(i + 12) }
  ] }));
  const participants = ['12', '13'].map((id): { id: string; name: string | null } => ({ id, name: null }));
  const muse = [{ source: 'groupme' as const, retrievedAt: now, selfOmitted: true as const,
    records: participants.map(participant => ({ chatType: 'one_to_one' as const, reportedChatId: `11_${participant.id}`,
      participants: [participant], reportedLatestSentAt: asOf })) }];
  const options: Omit<Parameters<typeof contactSnapshotGraph>[0], 'snapshot'> = {
    observations: null, muse, peopleLinks: { people }, timeZone: 'UTC'
  };
  const linked = (snapshot: typeof before) => contactSnapshotGraph({ ...options, snapshot }).nodes.filter(node => node.confirmed);
  assert.equal(linked(before).length, 2);
  value.tabs[0].values[0].push('merged_into');
  value.tabs[0].values[2].push(before.contacts[0].id);
  const merged = project(value);
  assert.deepEqual(linked(merged).map(node => [node.sheetContactKey, node.chats.length]), [[before.contacts[0].sourceKey, 2]]);

  const held: typeof people = [];
  const group = { chatType: 'group' as const, reportedChatId: '1', participants, reportedLatestSentAt: asOf };
  const graph = contactSnapshotGraph({ ...options, snapshot: merged, muse: [{ ...muse[0], records: [...muse[0].records, group] }] },
    { onSheetConflict: person => {
      const original = people.find(link => link === person);
      assert.ok(original, 'carry-forward needs the original link to hold it for review');
      held.push(original);
    } });
  assert.deepEqual(held, people);
  assert.equal(graph.nodes.filter(node => node.confirmed).length, 0);
});

function nameRule(t: Parameters<typeof tempFolder>[0], sameAs: string[]) {
  const folder = tempFolder(t, 'merged-sheet-name-rule-');
  const base = path.join(folder, 'self.json'), rule = path.join(folder, 'self-2.json');
  saveOwnerNameRule('Owner Fixture', base, { now });
  updateNameRule(base, rule, { sameAs }, 'private', now);
  return { folder, selfLinks: readSelfLinks(rule, 'private') };
}

test('an owner same-person rule joins a merged Sheet row with a saved unnamed source entry', t => {
  const value = fixture(), before = project(value);
  value.tabs[0].values[0].push('merged_into');
  value.tabs[0].values[2].push(before.contacts[0].id);
  const merged = project(value), [survivor] = merged.contacts;
  const { selfLinks } = nameRule(t, ['Bo Fixture=Same Fixture']);
  const muse: MuseSource[] = [
    { source: 'groupme', retrievedAt: now, selfOmitted: true, records: [{ chatType: 'one_to_one', reportedChatId: '11_12',
      participants: [{ id: '12', name: null }], reportedLatestSentAt: asOf }] },
    { source: 'messenger', retrievedAt: now, selfOmitted: true, records: [{ chatType: 'one_to_one', reportedChatId: 'm1',
      participants: [{ id: null, name: 'Bo Fixture' }], reportedLatestSentAt: asOf }] }];
  const peopleLinks = { people: [{ displayName: 'Bo Fixture', members: [{ source: 'groupme' as const, userId: '12' },
    { source: 'messenger' as const, reportedChatId: 'm1', participantIndex: 0, participantName: 'Bo Fixture' }] }] };
  const graph = (snapshot: typeof merged) =>
    contactSnapshotGraph({ snapshot, observations: null, muse, peopleLinks, selfLinks, timeZone: 'UTC' });
  assert.doesNotThrow(() => graph(before), 'two same-name rows stay unjoined before the merge');
  const people = graph(merged).nodes.filter(node => node.platforms.length);
  const joined = people.filter(node => node.sheetContactKey === survivor.sourceKey);
  assert.equal(joined.length, 1, 'the merged person shows once');
  assert.deepEqual([joined[0].label, [...joined[0].platforms].sort(), joined[0].chats.length],
    ['Same Fixture', ['groupme', 'messenger'], 2], 'with every source entry, including the unnamed one');
  assert.deepEqual(people.filter(node => node !== joined[0]), []);
});

test('a Sheet merge carries different names, owner rules and exact addresses to one survivor until Undo', t => {
  const value = fixture(), rows = value.tabs[0].values;
  rows[0].push('merged_into');
  rows[1][1] = 'Robert Alder';
  rows[1][4] = [{ label: 'Home', value: '+12025550177' }];
  rows[2][1] = 'Morgan Finch';
  const { selfLinks } = nameRule(t, ['Chat Alias=Robert Alder']);
  const source = (platform: MuseSource['source'], names: string[]): MuseSource => ({
    source: platform, retrievedAt: now, selfOmitted: true,
    records: names.map((name, index) => ({ chatType: 'one_to_one', reportedChatId: `${platform}-${index}`,
      participants: [{ id: platform === 'groupme' ? String(12 + index) : null, name }], reportedLatestSentAt: asOf }))
  });
  const muse = [source('messenger', ['Chat Alias', 'Morgan Finch', 'a@example.invalid', '+12025550177', 'b@example.invalid']),
    source('instagram', ['Robert Alder']), source('groupme', ['Bob Alder'])];
  const graph = (snapshot = project(value), exactIdentitiesOnly = false) =>
    contactSnapshotGraph({ snapshot, observations: null, muse, selfLinks, exactIdentitiesOnly, collectLinkEvidence: true, timeZone: 'UTC' });
  const activity = (model: ReturnType<typeof graph>) => model.nodes.filter(node => node.chats.length).map(node => ({
    key: node.sheetContactKey, name: node.label, chats: [...node.chats].sort(),
    accounts: [...new Set(model.linkEvidence.get(node.id).accounts.values())].sort()
  }));
  const [old, survivor] = project(value).contacts;
  const before = activity(graph());
  assert.deepEqual(before.map(({ key, chats, accounts }) => [key, chats.length, accounts.length]),
    [[old.sourceKey, 5, 5], [survivor.sourceKey, 2, 2]]);
  rows[1][9] = survivor.id;
  assert.deepEqual(activity(graph()), [{ key: survivor.sourceKey, name: survivor.displayName,
    chats: before.flatMap(node => node.chats).sort(), accounts: before.flatMap(node => node.accounts).sort() }]);
  const exact = activity(graph(project(value), true));
  assert.deepEqual(exact.filter(node => node.key).map(({ key, chats }) => [key, chats.length]), [[survivor.sourceKey, 3]]);
  rows[3][1] = old.displayName;
  const namesake = graph();
  assert.ok(namesake.nodes.some(node => node.label === 'Robert Alder' && !node.sheetContactKey));
  rows[3][1] = '';
  rows[1][9] = '';
  assert.deepEqual(activity(graph()), before);
});

test('independent v4 approvals of different accounts survive a Sheet merge without collapsing a shared roster', () => {
  const value = fixture(), rows = value.tabs[0].values;
  rows[0].push('merged_into');
  rows[1][1] = 'Robert Alder';
  rows[2][1] = 'Morgan Finch';
  const participants = [{ id: '12', name: 'Profile One' }, { id: '13', name: 'Profile Two' }];
  const direct: MuseSource = { source: 'groupme', retrievedAt: now, selfOmitted: true,
    records: participants.map(participant => ({ chatType: 'one_to_one', reportedChatId: `11_${participant.id}`,
      participants: [participant], reportedLatestSentAt: asOf })) };
  const [old, survivor] = project(value).contacts;
  const build = (peopleLinks?: PeopleLinks, source = direct) => contactSnapshotGraph({
    snapshot: project(value), observations: null, muse: [source], peopleLinks, collectLinkEvidence: true, timeZone: 'UTC'
  });
  const baseline = build();
  const peopleLinks: PeopleLinks = { stableReview: true, people: [old, survivor].map((contact, index) => {
    const { members, accounts } = baseline.linkEvidence.get(baseline.nodes[index].id);
    return { displayName: contact.displayName, members: [{ source: 'google-contacts', sourceKey: contact.sourceKey }, ...members],
      identity: { accounts: [...accounts.values()] } };
  }) };
  const keys = (graph: typeof baseline) => graph.nodes.filter(node => node.confirmed).map(node => node.sheetContactKey);
  assert.deepEqual(keys(build(peopleLinks)), [old.sourceKey, survivor.sourceKey]);
  rows[1][9] = survivor.id;
  const merged = build(peopleLinks);
  assert.deepEqual(keys(merged), [survivor.sourceKey]);
  assert.equal(merged.nodes.length, 1);
  assert.deepEqual([...merged.linkEvidence.get(merged.nodes[0].id).accounts.values()].sort(),
    peopleLinks.people.flatMap(person => person.identity.accounts).sort());

  const shared = build(peopleLinks, { ...direct, records: [...direct.records,
    { chatType: 'group', reportedChatId: '11', participants, reportedLatestSentAt: asOf }] });
  assert.equal(shared.chats.find(chat => chat.kind === 'group').members.length, 2);
  rows[1][9] = '';
  assert.deepEqual(keys(build(peopleLinks)), [old.sourceKey, survivor.sourceKey]);
});

test('chained Sheet merges keep a jointly approved source group together across a shared roster', () => {
  const value = fixture(), rows = value.tabs[0].values;
  rows[0].push('merged_into', MERGE_ADDED_MAILBOXES_COLUMN);
  rows[1][1] = 'Robert Alder';
  rows[2][1] = 'Morgan Finch';
  rows[3][1] = 'Casey Juniper';
  const finalEmails = [{ label: 'Home', value: 'c@example.invalid' }];
  rows[3][3] = finalEmails;
  const chat = (chatType: 'one_to_one' | 'group', reportedChatId: string, ...slots: [string, string][]) =>
    ({ chatType, reportedChatId, reportedLatestSentAt: asOf, participants: slots.map(([id, name]) => ({ id, name })) });
  const muse: MuseSource[] = [
    { source: 'instagram', retrievedAt: now, selfOmitted: true, records: [chat('one_to_one', 'i', ['44000', 'a@example.invalid'])] },
    { source: 'messenger', retrievedAt: now, selfOmitted: true, records: [
      chat('one_to_one', 'm', ['22000', 'b@example.invalid']),
      chat('group', 'g', ['22000', 'b@example.invalid'], ['55000', 'c@example.invalid'], ['33000', 'a@example.invalid'])] }
  ];
  const build = (peopleLinks?: PeopleLinks) => contactSnapshotGraph({
    snapshot: project(value), observations: null, muse, peopleLinks, collectLinkEvidence: true, timeZone: 'UTC'
  });
  const [old, survivor, finalSurvivor] = project(value).contacts;
  const before = build(), { members, accounts } = before.linkEvidence.get(before.nodes.find(node => node.sheetContactKey === old.sourceKey).id);
  const approval: PeopleLinks = { stableReview: true, people: [{
    displayName: old.displayName, members: [{ source: 'google-contacts', sourceKey: old.sourceKey }, ...members],
    identity: { accounts: [...new Set(accounts.values())] }
  }] };
  assert.equal(approval.people[0].identity.accounts.length, 2);
  const verify = (contactKey: string) => {
    const review = stablePeopleReview(approval, build(), sheetContactsBy(project(value), 'sourceKey'));
    assert.deepEqual(review.attention, []);
    assert.equal(review.people.length, 1);
    const result = build({ ...approval, people: review.people });
    const confirmed = result.nodes.filter(node => node.confirmed);
    assert.deepEqual(confirmed.map(node => node.sheetContactKey), [contactKey]);
    assert.deepEqual([...new Set(result.linkEvidence.get(confirmed[0].id).accounts.values())].sort(),
      [...approval.people[0].identity.accounts].sort());
    assert.equal(result.chats.find(row => row.kind === 'group').members.length, 3);
  };
  verify(old.sourceKey);
  rows[1][9] = survivor.id;
  rows[1][10] = '["a@example.invalid"]';
  rows[2][3] = [...rows[2][3] as unknown[], ...JSON.parse(String(rows[1][3]))];
  verify(survivor.sourceKey);
  rows[2][9] = finalSurvivor.id;
  rows[2][10] = '["a@example.invalid","b@example.invalid"]';
  rows[3][3] = [...finalEmails, ...rows[2][3] as unknown[]];
  verify(finalSurvivor.sourceKey);
  rows[2][9] = rows[2][10] = '';
  rows[3][3] = finalEmails;
  verify(survivor.sourceKey);
  rows[1][9] = rows[1][10] = '';
  rows[2][3] = [{ label: 'Work', value: 'b@example.invalid' }];
  verify(old.sourceKey);
});

test('a Sheet merge keeps a v4 approval for a Gmail address and its original row name match', t => {
  const value = fixture(), rows = value.tabs[0].values;
  rows[0].push('merged_into');
  rows[1][1] = 'Robert Alder';
  rows[2][1] = 'Morgan Finch';
  const [old, survivor] = project(value).contacts;
  const gmail = readGmailMetadata(savedInputs(t).gmail, 'private');
  const muse: MuseSource[] = [{ source: 'messenger', selfOmitted: true, retrievedAt: now, records: [
    { chatType: 'one_to_one', reportedChatId: 'fixture-chat', participants: [{ name: old.displayName, id: null }],
      reportedLatestSentAt: asOf }
  ] }];
  const build = (peopleLinks?: PeopleLinks) => contactSnapshotGraph({
    snapshot: project(value), observations: null, gmail, muse, peopleLinks, collectLinkEvidence: true, timeZone: 'UTC'
  });
  const before = build();
  const { members, accounts } = before.linkEvidence.get(before.nodes.find(node => node.sheetContactKey === old.sourceKey).id);
  const stable = [...new Set(accounts.values())].sort();
  assert.equal(stable.length, 2);
  const approval: PeopleLinks = { stableReview: true, people: [{
    displayName: old.displayName, members: [{ source: 'google-contacts', sourceKey: old.sourceKey }, ...members],
    identity: { accounts: stable }
  }] };
  const verify = (contactKey: string) => {
    const review = stablePeopleReview(approval, build(), sheetContactsBy(project(value), 'sourceKey'));
    assert.deepEqual(review.attention, []);
    assert.equal(review.people.length, 1);
    const result = build({ ...approval, people: review.people });
    const confirmed = result.nodes.filter(node => node.confirmed);
    assert.deepEqual(confirmed.map(node => node.sheetContactKey), [contactKey]);
    assert.ok(stable.every(account => [...result.linkEvidence.get(confirmed[0].id).accounts.values()].includes(account)));
  };
  verify(old.sourceKey);
  const survivorEmails = rows[2][3] as unknown[];
  rows[1][9] = survivor.id;
  rows[2][3] = [...survivorEmails, ...JSON.parse(String(rows[1][3]))];
  assert.equal(build().nodes.length, 1);
  verify(survivor.sourceKey);
  rows[1][9] = '';
  rows[2][3] = survivorEmails;
  verify(old.sourceKey);
});

test('a Sheet merge keeps a prior namesake unlinked and retired-row activity hidden', t => {
  const value = fixture(), rows = value.tabs[0].values;
  rows[0].push('merged_into');
  rows[1][1] = 'Robert Alder';
  rows[2][1] = 'Morgan Finch';
  const { selfLinks } = nameRule(t, []);
  const graph = (withRule = false) => contactSnapshotGraph({
    snapshot: project(value), observations: null, timeZone: 'UTC',
    muse: [{ source: 'messenger', selfOmitted: true, retrievedAt: now,
      records: ['a@example.invalid', 'b@example.invalid', withRule ? 'Fixture Alias' : 'Morgan Finch'].map((name, index) => ({
        chatType: 'one_to_one', reportedChatId: `m-${index}`, participants: [{ id: String(12000 + index), name }], reportedLatestSentAt: asOf
      })) }],
    selfLinks: Object.assign(selfLinks, { hiddenNames: ['robert alder'], sameAs: withRule ?
      [{ name: 'fixture alias', as: 'morgan finch', label: 'Morgan Finch' }] : [] })
  });
  const [old, survivor] = project(value).contacts;
  assert.ok(graph().nodes.find(node => node.sheetContactKey === old.sourceKey).hidden);
  rows[1][9] = survivor.id;
  for (const withRule of [false, true]) {
    const nodes = graph(withRule).nodes.filter(node => node.chats.length);
    const joined = nodes.find(node => node.sheetContactKey === survivor.sourceKey);
    assert.equal(joined.chats.length, 2);
    assert.equal(joined.hidden, true);
    assert.ok(nodes.some(node => !node.sheetContactKey && node.label === (withRule ? 'Fixture Alias' : 'Morgan Finch')));
  }
  rows[1][9] = '';
  assert.equal(graph().nodes.find(node => node.sheetContactKey === survivor.sourceKey).hidden, undefined);
});

test('Review links does not offer the owner under a Sheet merge survivor name', t => {
  const value = fixture(), rows = value.tabs[0].values;
  rows[0].push('merged_into');
  rows[1][1] = 'Robert Alder';
  rows[2][1] = 'Morgan Finch';
  const { selfLinks } = nameRule(t, []);
  Object.assign(selfLinks, { ownerName: 'robert alder' });
  const targets = () => {
    const input: Parameters<typeof prepareLinkPeople>[0] & { timeZone: string } =
      { snapshot: project(value), selfLinks, observations: null, timeZone: 'UTC', peopleLinks: null,
      gmail: null, gmailNames: null, googlePhotos: null, mailboxReviewRefs: new Set<string>(),
      linkReviewEvidence: { reviewEvidenceDigest: 'fixture', contactsInputDigest: 'fixture', gmailInputDigest: null,
        sheetIdentityFingerprint: 'fixture' } };
    return prepareLinkPeople(input, contactSnapshotGraph({ ...input, collectLinkEvidence: true })).contacts.map(contact => contact.name);
  };
  assert.deepEqual(targets(), ['Morgan Finch']);
  rows[1][9] = rows[2][0];
  assert.deepEqual(targets(), []);
});

test('Review links and Connections exclude only valid captured owner phone matches', t => {
  const value = fixture(), rows = value.tabs[0].values;
  const phoneRow = (id: string, name: string, value: string) =>
    [id, name, [], [], [{ label: 'Home', value }], [], [], ''];
  rows[1] = phoneRow('owner-international', 'International Fixture', '+1 (202) 555-0100');
  rows[2] = phoneRow('owner-national', 'National Fixture', '(202) 555-0101');
  rows[3] = phoneRow('peer', 'Peer Fixture', '+12025550102');
  rows.push(phoneRow('invalid', 'Invalid Fixture', '555-0103'));
  const input: Parameters<typeof prepareLinkPeople>[0] & { timeZone: string } = {
    snapshot: project(value), selfLinks: null, timeZone: 'UTC', peopleLinks: null, gmail: null, gmailNames: null,
    googlePhotos: null, mailboxReviewRefs: new Set(),
    observations: {
      period: { preset: 'custom', timeZone: 'UTC', start: asOf, end: now, asOf: now, bounds: '[start,end)', currentDayPartial: false },
      inputDigest: 'fixture', batches: [], gaps: [], messages: [],
      threads: [{ threadUiId: 'fixture-thread', idKind: 'local', kind: 'group', participants: [
        { key: 'self', phones: ['202-555-0100', '+12025550101', '5550103'], isSelf: true },
        { key: 'peer', phones: ['+12025550102'], isSelf: false }
      ] }]
    },
    linkReviewEvidence: { reviewEvidenceDigest: 'fixture', contactsInputDigest: 'fixture', gmailInputDigest: null,
      sheetIdentityFingerprint: 'fixture' }
  };
  const { selfLinks } = nameRule(t, ['Fixture Alias=Invalid Fixture']);
  for (const [name, rule] of [['Invalid Fixture', null], ['Fixture Alias', selfLinks]] as const) {
    const muse: MuseSource[] = [{ source: 'messenger', selfOmitted: true, retrievedAt: now,
      records: [name, 'Peer Fixture'].map((name, index) => ({
        chatType: 'one_to_one', reportedChatId: `fixture-${index}`, participants: [{ id: String(100 + index), name }],
        reportedLatestSentAt: asOf
      })) }];
    const graph = contactSnapshotGraph({ ...input, selfLinks: rule, muse, collectLinkEvidence: true });
    const review = prepareLinkPeople({ ...input, selfLinks: rule }, graph);
    assert.deepEqual(review.contacts.map(contact => contact.id).sort(), ['invalid', 'peer']);
    const messengerChats = new Set(graph.chats.filter(chat => chat.platform === 'messenger').map(chat => chat.id));
    const people = graph.nodes.filter(node => node.chats.some(id => messengerChats.has(id)));
    assert.equal(people.length, 2);
    assert.deepEqual(people.filter(node => node.sheetContactKey).map(node => node.sheetContactKey),
      [input.snapshot.contacts.find(contact => contact.id === 'peer').sourceKey]);
  }
  for (const { displayName, sourceKey } of input.snapshot.contacts.filter(contact => contact.id.startsWith('owner-'))) {
    const peopleLinks: PeopleLinks = { reviewEvidenceDigest: 'fixture', people: [{ displayName,
      members: [{ source: 'google-contacts', sourceKey }] }] };
    assert.throws(() => contactSnapshotGraph({ ...input, peopleLinks }), /visible, non-owner Sheet contact/);
  }
  const rawNames = ['+12025550100', '202-555-0101', '+12025550102', '555-0103'];
  const graph = contactSnapshotGraph({ ...input, snapshot: { contacts: [] }, muse: [
    { source: 'messenger', selfOmitted: true, retrievedAt: now, records: rawNames.map((name, index) => ({
      chatType: 'one_to_one', reportedChatId: `raw-fixture-${index}`, participants: [{ id: String(200 + index), name }],
      reportedLatestSentAt: asOf
    })) }
  ] });
  assert.deepEqual(Object.fromEntries(graph.nodes.map(node => [node.label, !!node.isOwner])),
    Object.fromEntries(rawNames.map((name, index) => [name, index < 2])));
});

test('identity keys and the connection pipeline tolerate unnamed entries from every source', t => {
  assert.deepEqual([emailKey(null), mailboxKey(null), mailboxKey(undefined), normalized('phone', null)], [null, null, null, null]);
  const value = fixture();
  value.tabs[0].values[0].push('merged_into');
  value.tabs[0].values[1].push('');
  value.tabs[0].values[2].push('contact-fixture-a');
  value.tabs[0].values[3].push('');
  const snapshot = project(value);
  assert.ok(snapshot.contacts.some(contact => !contact.displayName), 'a Sheet row without a name stays saved');
  const { folder, selfLinks } = nameRule(t, ['Bo Fixture=Same Fixture', 'Ann Fixture=Same Fixture']);
  const gmailFile = path.join(folder, 'gmail.json');
  fs.writeFileSync(gmailFile, JSON.stringify({ dataClass: 'private', source: 'email', account: 'owner@example.invalid',
    connector: 'synthetic', fields: [], excluded: [], providerIds: false, rawRows: 1, uniqueRows: 1,
    coverage: { start: '2026-11-12T08:00:00.000Z', end: now, completeness: 'partial', basis: 'synthetic' }, observations: [
      { timestamp: asOf, direction: 'sent', from: 'owner@example.invalid', to: ['a@example.invalid'], cc: [], batch: 1 }] }));
  const unnamed = (source: MuseSource['source'], id: string | null, chat: string): MuseSource => ({ source, retrievedAt: now,
    selfOmitted: true, records: [
      { chatType: 'one_to_one', reportedChatId: chat, participants: [{ id, name: null }], reportedLatestSentAt: asOf },
      { chatType: 'group', reportedChatId: `${chat}-group`, participants: [{ id, name: null }, { id: null, name: 'Bo Fixture' }],
        reportedLatestSentAt: asOf }] });
  const muse = [unnamed('groupme', '12', '11_12'), unnamed('messenger', null, 'm1'), unnamed('instagram', null, 'i1')];
  const peopleLinks: PeopleLinks = { people: [{ displayName: 'Ann Fixture', members: [{ source: 'groupme', userId: '12' },
    { source: 'messenger', reportedChatId: 'm1', participantIndex: 0, participantName: null },
    { source: 'instagram', reportedChatId: 'i1', participantIndex: 0, participantName: null }] }] };
  const model = contactSnapshotGraph({ snapshot, muse, peopleLinks, selfLinks, timeZone: 'UTC',
    observations: { messages: [], threads: [{ threadUiId: 'unnamed-text', kind: 'direct', participants: [{ phones: ['+12025550177'] }] }] },
    gmail: readGmailMetadata(gmailFile, 'private') } as Parameters<typeof contactSnapshotGraph>[0]);
  const platforms = new Set([...model.nodes, ...model.groups].flatMap(node => node.platforms));
  for (const platform of ['groupme', 'messenger', 'instagram', 'gmail'] as const)
    assert.ok(platforms.has(platform), `unnamed ${platform} entries are kept, not dropped`);
});

function savedInputs(t: Parameters<typeof tempFolder>[0]) {
  const folder = tempFolder(t, 'selected-sheet-preview-');
  const sheet = path.join(folder, 'sheet.json'), gmail = path.join(folder, 'gmail.json');
  fs.writeFileSync(sheet, encode(fixture('private')));
  const email = { dataClass: 'private', source: 'email', account: 'owner@example.invalid',
    retrievedAt: now, asOf, coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial', basis: 'Synthetic fixture' },
    observations: ['a@example.invalid', 'b@example.invalid'].map(address => ({
      timestamp: asOf, direction: 'sent', from: 'owner@example.invalid', to: [address], cc: []
    })) };
  fs.writeFileSync(gmail, encode(email));
  const output = (name: string) => { const result = path.join(folder, name); fs.mkdirSync(result); return result; };
  return { folder, sheet, gmail, output };
}

test('actual CLI selects only the Sheet, preserves provenance/original bytes and never falls back to CSV or People', async t => {
  const f = savedInputs(t), output = f.output('out');
  const csv = path.join(f.folder, 'nonexistent.csv'), people = path.join(f.folder, 'nonexistent-people.json');
  const result = await cli(path.join(__dirname, '..', 'preview', 'contact-csv.ts'), [
    '--sheet', f.sheet, '--input', csv, '--google-people', people, '--output', output, '--gmail', f.gmail,
    '--time-zone', 'UTC']);
  assert.equal(result.status, 2, result.stderr);
  assert.ok(!/Fixture|example.invalid|synthetic-sheet-namespace/.test(result.stdout + result.stderr));
  const preview = path.join(output, 'preview');
  assert.deepEqual(fs.readFileSync(path.join(preview, 'contacts.original.json')), fs.readFileSync(f.sheet));
  assert.equal(fs.existsSync(path.join(preview, 'contacts.original.csv')), false);
  const report = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.equal(report.source, 'google-sheets');
  assert.equal(report.namingCoverage.perSource[0].source, 'google-sheets');
  assert.deepEqual(report.sources[0], { source: 'google-sheets', label: 'Selected Sheet snapshot (offline; not live sync)',
    retrievedAt: now, asOf, coverage: { start: null, end: null, completeness: 'unknown', basis: 'Scope unknown' } });
  const html = fs.readFileSync(path.join(preview, 'connections.html'), 'utf8');
  const page = (file: string) => fs.readFileSync(path.join(preview, file), 'utf8');
  assert.deepEqual(report.pageFiles, ['dashboard.html', 'reach-out.html', 'connections.html', 'people.html', 'activity.html', 'sources.html', 'triage.html', 'link-people.html']);
  assert.match(page('sources.html'), /id="source-google-sheets"[^]*?Last refresh <time/);
  assert.doesNotMatch(page('people.html'), /Unknown \(blank link\)/);
  assert.match(page('people.html'), /class="contact-household">Household: Explicit fixture household/);
  assert.match(page('people.html'), /id="contact-source"[^]*id="contact-tag"/);
  assert.match(page('sources.html'), /Selected Sheet snapshot \(offline; not live sync\)/);
  for (const file of report.pageFiles) {
    const content = page(file);
    if (file === 'dashboard.html' || file === 'connections.html') assert.doesNotMatch(content, /class="source-summary"/);
    else if (file === 'sources.html') assert.match(content, /class="source-summary">Data from [^]*?<span data-age="2026-/);
    else assert.match(content, /class="source-summary"><a class="ui-link" href="sources\.html">Sources<\/a><\/p>/);
    assert.equal(content.match(/<summary class="ui-disclosure">About this data<\/summary>/g)?.length ?? 0,
      ['connections.html', 'people.html', 'activity.html'].includes(file) ? 1 : 0, file);
    assert.equal(content.includes(`<p class="footer">Last updated <time datetime="${report.importedAt}">`),
      !['dashboard.html', 'sources.html'].includes(file), file);
  }
  const graph = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(graph.nodes.length, 2, 'distinct Sheet people retain their separate saved interactions');
  assert.ok(graph.nodes.every(node => node.sheetContactKey && node.editKey === node.sheetContactKey));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(preview, 'people.json'), 'utf8')).households,
    report.sheet.households);
  fs.writeFileSync(f.sheet, '{}');
  const failed = f.output('failed');
  assert.throws(() => importContactCSV({ sheetFile: f.sheet, input: csv, googlePeopleFile: people, output: failed }));
  assert.deepEqual(fs.readdirSync(failed), []);
});

test('Sheet identities never join through a same-name rule and stable browser edit keys survive renaming', () => {
  const contacts = project().contacts;
  const selfLinks = Object.assign(new Map<string, string>(), { sameNamePeople: true, separateNames: [] });
  const muse = [{ source: 'messenger' as const, retrievedAt: now, records: [
    { chatType: 'direct', reportedChatId: 'synthetic-a', participants: [{ id: null, name: 'a@example.invalid' }], reportedLatestSentAt: asOf },
    { chatType: 'direct', reportedChatId: 'synthetic-b', participants: [{ id: null, name: 'b@example.invalid' }], reportedLatestSentAt: asOf }
  ] }];
  const graph = connectionModel({ observations: null, contacts, muse, selfLinks, timeZone: 'UTC' });
  assert.equal(graph.nodes.length, 2);
  const keys = graph.nodes.map(node => node.editKey).sort();
  const renamed = fixture(); renamed.tabs[0].values[1][1] = 'Renamed Fixture';
  assert.deepEqual(connectionModel({ observations: null, contacts: project(renamed).contacts, muse, selfLinks, timeZone: 'UTC' })
    .nodes.map(node => node.editKey).sort(), keys);
});

test('reviewed Sheet anchors without current address evidence retain stable identity and cannot acquire namesakes', () => {
  const contacts = project().contacts;
  contacts[0].addresses = [];
  const selfLinks = Object.assign(new Map<string, string>(), { sameNamePeople: true, separateNames: [] });
  const muse = (['messenger', 'instagram'] as const).map(source => ({
    source, retrievedAt: now, records: [{ chatType: 'direct', reportedChatId: `${source}-fixture`,
      participants: [{ id: null, name: 'Same Fixture' }], reportedLatestSentAt: asOf }]
  }));
  const graph = connectionModel({ observations: null, contacts, muse, selfLinks, timeZone: 'UTC',
    peopleLinks: { people: [{ displayName: 'Same Fixture', members: [
      { source: 'google-contacts', sourceKey: contacts[0].sourceKey },
      { source: 'messenger', reportedChatId: 'messenger-fixture', participantIndex: 0, participantName: 'Same Fixture' }
    ] }] } });
  assert.equal(graph.nodes.length, 2, 'an unreviewed namesake never joins the explicitly Sheet-anchored root');
  const anchored = graph.nodes.find(node => node.confirmed);
  assert.equal(anchored.sheetContactKey, contacts[0].sourceKey);
  assert.equal(anchored.editKey, contacts[0].sourceKey);
});

test('exact phone contacts can join a matching source name, but different household contacts stay separate', () => {
  const contacts = project().contacts;
  contacts[0].displayName = 'Synthetic Person';
  contacts[0].addresses.push({ type: 'phone', value: '+12025550100' });
  const selfLinks = Object.assign(new Map<string, string>(), { sameNamePeople: true, separateNames: [] });
  const observations = {
    period: { end: now, timeZone: 'UTC' },
    threads: [{ threadUiId: 'direct', kind: 'direct', participants: [{ phones: ['+12025550100'] }] }],
    messages: [{ threadUiId: 'direct', inferredLocalDate: '2026-11-25', requestedWindowMembership: 'inferred-inside' }]
  };
  const muse = [{ source: 'messenger' as const, retrievedAt: now, records: [
    { chatType: 'direct', reportedChatId: 'named', participants: [{ id: '10', name: 'Synthetic Person' }], reportedLatestSentAt: asOf }
  ] }];
  const build = () => connectionModel({ observations, contacts, muse, selfLinks });
  const joined = build().nodes;
  assert.equal(joined.length, 1);
  assert.equal(joined[0].sheetContactKey, contacts[0].sourceKey);
  assert.deepEqual(joined[0].platforms.sort(), ['messages', 'messenger']);
  contacts[1].displayName = contacts[0].displayName;
  contacts[1].addresses.push({ type: 'phone', value: '+12025550101' });
  muse[0].records.push({ chatType: 'direct', reportedChatId: 'other', participants: [{ id: '11', name: '+12025550101' }],
    reportedLatestSentAt: asOf });
  const separate = build().nodes;
  assert.equal(separate.length, 3);
  assert.deepEqual(separate.map(node => node.sheetContactKey).filter(Boolean).sort(),
    [contacts[0].sourceKey, contacts[1].sourceKey].sort());
});

test('GroupMe people links bind only an exact reviewed user ID to a Sheet contact, across its DM and groups', () => {
  const contacts = project().contacts;
  contacts[0].addresses = [];
  const muse = [{ source: 'groupme' as const, retrievedAt: now, selfOmitted: true as const, records: [
    { chatType: 'one_to_one' as const, reportedChatId: '11_12', participants: [{ id: '12', name: null as string | null }], reportedLatestSentAt: asOf },
    { chatType: 'group' as const, reportedChatId: '1', participants: [{ id: '12', name: null as string | null }, { id: '13', name: null as string | null }],
      reportedLatestSentAt: asOf }] }];
  const model = (...userIds: string[]) => connectionModel({ observations: null, contacts, muse, timeZone: 'UTC',
    peopleLinks: { people: [{ displayName: 'Same Fixture', members: [
      { source: 'google-contacts' as const, sourceKey: contacts[0].sourceKey },
      ...userIds.map(userId => ({ source: 'groupme' as const, userId }))] }] } });
  const confirmed = model('12').nodes.filter(node => node.confirmed);
  assert.equal(confirmed.length, 1);
  assert.equal(confirmed[0].sheetContactKey, contacts[0].sourceKey);
  assert.ok(confirmed[0].platforms.includes('groupme'));
  // An ID that is absent (or the owner's, which is never projected) fails closed; two members of one chat never merge.
  assert.throws(() => model('99'), /GroupMe user ID no longer matches/);
  assert.throws(() => model('12', '13'), /join different participants in one chat/);
  assert.throws(() => connectionModel({ observations: null, contacts, muse, timeZone: 'UTC', peopleLinks: { people: [{
    displayName: 'Unanchored', members: [{ source: 'groupme' as const, userId: '12' }, { source: 'groupme' as const, userId: '13' }] }] } }),
  /join different participants in one chat/);
  // Saved GroupMe members hold exactly one canonical user ID and nothing else.
  const file = (...members: Record<string, unknown>[]) => ({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'owner-confirmed-people-links', confirmedAt: now, people: [{ displayName: 'Same Fixture',
      members: [{ source: 'gmail', address: 'a@example.invalid' }, ...members] }] });
  assert.deepEqual(validatePeopleLinks(file({ source: 'groupme', userId: '12' }), 'synthetic').people[0].members[1],
    { source: 'groupme', userId: '12' });
  for (const member of [{ source: 'groupme', userId: '012' }, { source: 'groupme', userId: 12 },
    { source: 'groupme', userId: '12', participantName: 'Same Fixture' }]) {
    assert.throws(() => validatePeopleLinks(file(member), 'synthetic'));
  }
  assert.throws(() => validatePeopleLinks(file({ source: 'groupme', userId: '12' }, { source: 'groupme', userId: '12' }),
    'synthetic'), /at most one confirmed person/);
});

test('actual browser edit tags keep case and Unicode-distinct Sheet IDs separate without changing legacy name tags', () => {
  const script = CONNECTIONS_SCRIPT.slice(CONNECTIONS_SCRIPT.indexOf('const canon='), CONNECTIONS_SCRIPT.indexOf('const lineDefaults='));
  const editTag = vm.runInNewContext(`${script}\neditTag;`) as (node: { label: string; editKey?: string }) => string;
  const values = ['A', 'a', '\uFF21', '\u00e9', 'e\u0301'];
  const tags = values.map(id => editTag({ label: 'Same Fixture',
    editKey: JSON.stringify(['google-sheets', 'synthetic-namespace', 'identity', id]) }));
  assert.equal(new Set(tags).size, values.length);
  assert.equal(editTag({ label: ' SAME  Fixture ' }), editTag({ label: 'same fixture' }));
  assert.ok(tags.every(tag => tag !== editTag({ label: 'Same Fixture' })));
});

test('explicit digest-bound legacy aliases preserve reviewed joins and saved originals without reading the legacy CSV', t => {
  const f = savedInputs(t), legacy = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\nLegacy Fixture,a@example.invalid\n'),
    'private', now);
  const linksFile = path.join(f.folder, 'links.json'), aliasesFile = path.join(f.folder, 'aliases.json');
  const museFile = path.join(f.folder, 'muse.json'), photosFile = path.join(f.folder, 'photos.json'),
    ruleFile = path.join(f.folder, 'rule.json');
  fs.writeFileSync(museFile, encode({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    source: 'messenger', retrievedAt: now, requestedPeriod: 'Synthetic period', coverage: 'partial',
    gaps: ['Synthetic incomplete coverage'], records: [{ chatType: 'direct', reportedChatId: 'fixture-chat',
      participants: [{ id: 'https://www.facebook.com/synthetic.fixture', name: 'Legacy Chat Fixture' }],
      reportedLatestSentAt: asOf, nativeEvidenceVerified: false }] }));
  const photoBytes = Buffer.concat([PNG_SIGNATURE, Buffer.from('synthetic image')]),
    photoFile = `profile-photo-${'a'.repeat(64)}.png`;
  fs.writeFileSync(path.join(f.folder, photoFile), photoBytes);
  fs.writeFileSync(photosFile, encode({ schemaVersion: 1, dataClass: 'private', kind: 'facebook-profile-photo-assets',
    coverage: 'partial', retrievedAt: now, observedAt: asOf, profiles: [{ status: 'saved',
      profileReference: 'https://www.facebook.com/synthetic.fixture', friendshipEvidence: 'friends-list',
      file: photoFile, digest: hash(photoBytes) }] }));
  fs.writeFileSync(ruleFile, encode({ schemaVersion: 1, dataClass: 'private', kind: 'owner-name-rule',
    confirmedAt: now, ownerName: 'Owner Fixture', sameNamePeople: true, separateNames: [], hiddenNames: ['Same Fixture'] }));
  const options = { sheetFile: f.sheet, gmailFile: f.gmail, museFiles: [museFile], photosFile, selfLinksFile: ruleFile, timeZone: 'UTC' };
  const links = { schemaVersion: 1, dataClass: 'private', kind: 'owner-confirmed-people-links', confirmedAt: now,
    inputs: { contactsInputDigest: legacy.inputDigest, gmailInputDigest: hash(fs.readFileSync(f.gmail)) },
    people: [{ displayName: 'Legacy Fixture', members: [{ source: 'google-contacts', sourceKey: legacy.contacts[0].sourceKey },
      { source: 'gmail', address: 'a@example.invalid' }] }] };
  const aliases = { schemaVersion: 1, dataClass: 'private', kind: 'sheet-contact-aliases',
    sheetInputDigest: hash(fs.readFileSync(f.sheet)), legacyContactsInputDigest: legacy.inputDigest,
    bindings: [{ contactId: 'contact-fixture-a', legacySourceKey: legacy.contacts[0].sourceKey }] };
  fs.writeFileSync(linksFile, encode(links)); fs.writeFileSync(aliasesFile, encode(aliases));
  const notesFile = path.join(f.folder, 'curated.json');
  const notes = encode({ notes: [{ personId: legacy.contacts[0].personId, originalText: 'Unchanged synthetic note' }] });
  fs.writeFileSync(notesFile, notes);
  const stale = f.output('stale');
  assert.throws(() => importContactCSV({ ...options, peopleLinksFile: linksFile, output: stale }),
    /exact reviewed Sheet/);
  assert.deepEqual(fs.readdirSync(stale), []);
  const output = f.output('out');
  importContactCSV({ sheetFile: f.sheet, sheetAliasesFile: aliasesFile, gmailFile: f.gmail,
    peopleLinksFile: linksFile, museFiles: [museFile], photosFile, selfLinksFile: ruleFile, output, timeZone: 'UTC' });
  const preview = path.join(output, 'preview');
  for (const [file, original] of [['people-links.original.json', linksFile], ['sheet-aliases.original.json', aliasesFile],
    ['gmail.original.json', f.gmail], ['muse-messenger.original.json', museFile], ['self-links.original.json', ruleFile]]) {
    assert.deepEqual(fs.readFileSync(path.join(preview, file)), fs.readFileSync(original));
  }
  assert.deepEqual(fs.readFileSync(notesFile), notes, 'canonical and curated stores are not rewritten by the preview');
  const html = fs.readFileSync(path.join(preview, 'connections.html'), 'utf8');
  const graph = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const aliased = graph.nodes.find(node => node.confirmed && node.label === 'Same Fixture');
  assert.ok(aliased);
  assert.deepEqual(aliased.platforms, ['gmail']);
  assert.equal(aliased.hidden, true, 'saved owner display rules remain effective');
  const visibleRule = path.join(f.folder, 'visible-rule.json');
  fs.writeFileSync(visibleRule, encode({ ...JSON.parse(fs.readFileSync(ruleFile, 'utf8')), hiddenNames: [] }));
  const imported = loadContactImport({ ...options, selfLinksFile: visibleRule, sheetAliasesFile: aliasesFile,
    peopleLinksFile: linksFile, output: f.output('review-input') });
  const evidence = contactSnapshotGraph({ ...imported, muse: imported.graphMuse, buildAt: now, collectLinkEvidence: true });
  const review = prepareLinkPeople(imported, evidence);
  const chat = review.rows.find(row => row.label === 'Legacy Chat Fixture');
  const contact = review.contacts.find(row => row.name === 'Same Fixture');
  assert.ok(chat && contact);
  const reviewedLinksFile = path.join(f.folder, 'reviewed-links.json');
  fs.writeFileSync(reviewedLinksFile, encode(linkPeopleFile(review,
    [{ person: chat.key, contact: contact.key, kind: 'confirmed' }], now)));
  const reviewedOutput = f.output('reviewed');
  importContactCSV({ ...options, selfLinksFile: visibleRule, peopleLinksFile: reviewedLinksFile, output: reviewedOutput });
  const reviewedHtml = fs.readFileSync(path.join(reviewedOutput, 'preview', 'connections.html'), 'utf8');
  const reviewedGraph = JSON.parse(reviewedHtml.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const confirmed = reviewedGraph.nodes.find((node: { confirmed?: boolean; label: string }) =>
    node.confirmed && node.label === 'Same Fixture');
  assert.ok(confirmed);
  assert.deepEqual(confirmed.platforms.sort(), ['gmail', 'messenger']);
  assert.equal(confirmed.photo, photoFile);
  assert.deepEqual(fs.readFileSync(path.join(reviewedOutput, 'preview', 'photos', photoFile)), photoBytes);
  assert.ok(!graph.nodes.some(node => node.label === 'Legacy Fixture'));
  const refreshed = fixture('private');
  refreshed.tabs[0].values[1][3] = '[]';
  fs.writeFileSync(f.sheet, encode(refreshed));
  aliases.sheetInputDigest = hash(fs.readFileSync(f.sheet));
  fs.writeFileSync(aliasesFile, encode(aliases));
  const aliasRefreshOutput = f.output('alias-refresh');
  importContactCSV({ ...options, sheetAliasesFile: aliasesFile, peopleLinksFile: linksFile, output: aliasRefreshOutput });
  const aliasRefreshHtml = fs.readFileSync(path.join(aliasRefreshOutput, 'preview', 'connections.html'), 'utf8');
  const aliasRefreshGraph = JSON.parse(aliasRefreshHtml.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const aliasRefreshPerson = aliasRefreshGraph.nodes.find((node: { confirmed?: boolean; label: string }) =>
    node.confirmed && node.label === 'Same Fixture');
  assert.ok(aliasRefreshPerson);
  assert.equal(aliasRefreshPerson.sheetContactKey, aliased.sheetContactKey);
  assert.equal(aliasRefreshPerson.editKey, aliased.editKey);
  assert.deepEqual(aliasRefreshPerson.platforms, ['gmail']);
  const refreshOutput = f.output('refresh');
  importContactCSV({ ...options, selfLinksFile: visibleRule, peopleLinksFile: reviewedLinksFile, output: refreshOutput });
  const refreshHtml = fs.readFileSync(path.join(refreshOutput, 'preview', 'connections.html'), 'utf8');
  const refreshGraph = JSON.parse(refreshHtml.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const refreshPerson = refreshGraph.nodes.find(node => node.confirmed);
  assert.equal(refreshPerson.sheetContactKey, confirmed.sheetContactKey);
  assert.equal(refreshPerson.editKey, confirmed.editKey);
  assert.equal(refreshPerson.photo, confirmed.photo, 'explicit reviewed anchors keep photos when current methods change');
  assert.deepEqual(fs.readFileSync(path.join(refreshOutput, 'preview', 'photos', photoFile)), photoBytes);
  const snapshot = projectPreviewSheet(fs.readFileSync(f.sheet), 'private', now);
  for (const bad of [
    { ...aliases, sheetInputDigest: 'a'.repeat(64) },
    { ...aliases, bindings: [...aliases.bindings, aliases.bindings[0]] },
    { ...aliases, bindings: [{ ...aliases.bindings[0], contactId: 'missing' }] },
    { ...aliases, legacyContactsInputDigest: 'b'.repeat(64) }
  ]) assert.throws(() => projectSheetAliases(encode(bad), snapshot));
});
