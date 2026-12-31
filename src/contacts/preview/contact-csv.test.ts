import { cli as invokeCLI } from '../dev/fixtures.ts';
import { tempFolder } from '../dev/fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { projectGoogleCSV, contactSuggestions } from '../model/contact-data.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { importContactCSV, prepareContactPreview } from './contact-csv.ts';
import { loadContactImport } from '../model/contact-import.ts';
import { readGmailNames } from '../sources/gmail-metadata.ts';
import { projectGooglePeople, exactContact, identityCandidates, namingCoverage } from '../model/preview-identities.ts';
import { connectionModel } from '../model/connection-graph.ts';
import { mergeNativeMeta } from '../links/native-meta-inputs.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { fieldCoverage } from '../model/field-coverage.ts';
import { museTextCoverage } from '../model/source-coverage.ts';
import { initials } from '../model/connection-identity.ts';
import { readPeopleLinks } from '../links/link-files.ts';
import { confirmPeopleLinks } from '../links/people-links.ts';
import { readGmailMetadata } from '../sources/gmail-metadata.ts';
import type { GmailSource } from '../sources/gmail-metadata.ts';
import { validateObservations, validateIncrementalBatch, mergeObservationBatches, readObservationBatches,
  readMuseRecency as readMuseReport } from '../links/messages-observations.ts';
import { renderDashboard, renderWorkspace, workspaceActivity } from './contact-dashboard.ts';
import { peopleDirectory } from './people-directory.ts';
import { groupMemberCount, type connectionData } from './connection-network.ts';
import { ACTIVITY_SCRIPT } from './dashboard-assets.ts';
import type { MuseRecency, Observation, ObservationBatch } from '../links/messages-observations.ts';
import { memberEvidenceDigest } from '../links/messages-member-links.ts';
import type { SavedContact } from '../core/identity.ts';
import { wrappedReport } from '../reports/wrapped.ts';
import { prepareReachOut, reachOutRecency } from './reach-out.ts';
import { rankActivity, triageActivity } from './triage-activity.ts';
import { savedGroupDates } from './contact-dates.ts';
import type { ManualRun } from '../review/manual-retrieval.ts';


const now = '2026-11-26T12:00:00.000Z';
function readMuseRecency(file: string, dataClass: string) {
  const report = readMuseReport(file, dataClass);
  assert.ok(report.source !== 'whatsapp');
  return report;
}
// Every workspace page in one string, for content checks that do not depend on which page shows it.
const workspaceHTML = (options: Parameters<typeof renderWorkspace>[0]) => Object.values(renderWorkspace(options)).join('\n');
const bytes = (csv: string) => Buffer.from(csv, 'utf8');
const csv = 'First Name,Middle Name,Last Name,E-mail 1 - Value,Phone 1 - Value,Notes\r\n' +
  '"Ada, Jr.",,Fixture,ada@example.invalid,+1 (202) 555-0100,"excluded fixture note, with ""quote""\r\nnewline"\r\n' +
  'Ada,,Fixture,other@example.invalid,+12025550100,excluded second note\r\n';

test('avatar initials omit punctuation in the unknown-participant fallback', () => {
  const value = initials('Participant (ID only)');
  assert.equal(value, 'PI');
  assert.match(value, /^[\p{L}\p{N}]+$/u);
});

test('saved Gmail names validate defined fields and combine repeated addresses without interpreting opaque headers', t => {
  const folder = tempFolder(t, 'gmail-name-validation-'), file = path.join(folder, 'names.json');
  const entry = { address: 'Fixture@Example.invalid', displayNames: ['Ada Fixture'], emailsChecked: 1 };
  const source = { schemaVersion: 1, kind: 'gmail-display-names', connector: 'gemini-app-gmail-extension',
    entries: [entry, { ...entry, address: 'fixture@example.invalid', displayNames: ['Bo Fixture'] }],
    window: 'Synthetic unspecified window', retrievedAt: { unavailable: true }, completeness: null, gaps: 7, dataClass: null };
  const save = (value: unknown) => fs.writeFileSync(file, JSON.stringify(value));
  save(source);
  const parsed = readGmailNames(file, 'synthetic');
  assert.equal(parsed.names.size, 1);
  assert.deepEqual([...parsed.names.get('fixture@example.invalid').values()], ['Ada Fixture', 'Bo Fixture']);
  assert.deepEqual(parsed.originalBytes, fs.readFileSync(file));
  assert.deepEqual(Object.keys(parsed).sort(), ['inputDigest', 'names', 'originalBytes']);
  for (const invalid of [
    { ...source, schemaVersion: 2 }, { ...source, kind: 'other' }, { ...source, connector: 'other' },
    { ...source, body: 'excluded fixture body' }, { ...source, entries: {} },
    { ...source, entries: [{ ...entry, subject: 'excluded fixture subject' }] },
    { ...source, entries: [{ ...entry, address: 'Not a plain address' }] },
    { ...source, entries: [{ ...entry, displayNames: [null] }] },
    { ...source, entries: [{ ...entry, displayNames: ['x'.repeat(201)] }] },
    ...[-1, 1.5, '1', undefined].map(emailsChecked => ({ ...source, entries: [{ ...entry, emailsChecked }] }))
  ]) {
    save(invalid);
    assert.throws(() => readGmailNames(file, 'synthetic'));
  }
  save({ schemaVersion: 1, kind: source.kind, connector: source.connector, entries: [] });
  assert.equal(readGmailNames(file, 'synthetic').names.size, 0, 'unspecified headers are optional');
  fs.writeFileSync(file, Buffer.from([0xff]));
  assert.throws(() => readGmailNames(file, 'synthetic'), /UTF-8/);
});

test('contacts:csv --gmail-names preserves private bytes, applies label fallback and reports counts without opaque headers', async t => {
  const folder = tempFolder(t, 'gmail-name-preview-'), input = path.join(folder, 'contacts.csv'),
    gmail = path.join(folder, 'gmail.json'), names = path.join(folder, 'names.json'), output = path.join(folder, 'out');
  fs.mkdirSync(output);
  fs.writeFileSync(input, 'Name,E-mail 1 - Value\nContacts Fixture,contact@example.invalid\n');
  fs.writeFileSync(gmail, JSON.stringify({ dataClass: 'private', source: 'email', account: 'owner@example.invalid',
    coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial', basis: 'Synthetic fixture' },
    observations: [{ timestamp: now, direction: 'sent', from: 'owner@example.invalid',
      to: ['single@example.invalid', 'other@example.invalid', 'contact@example.invalid',
        'conflict@example.invalid', 'empty@example.invalid'], cc: [] }] }));
  fs.writeFileSync(names, JSON.stringify({ schemaVersion: 1, kind: 'gmail-display-names',
    connector: 'gemini-app-gmail-extension', window: { opaque: 'uninterpreted fixture header' },
    retrievedAt: 'not-interpreted-as-a-time', completeness: 'not-interpreted-as-coverage', gaps: null,
    entries: [
      { address: 'single@example.invalid', displayNames: ['<Header> Fixture'], emailsChecked: 1 },
      { address: 'other@example.invalid', displayNames: ['Other Fixture'], emailsChecked: 1 },
      { address: 'contact@example.invalid', displayNames: ['Wrong Fixture'], emailsChecked: 1 },
      { address: 'conflict@example.invalid', displayNames: ['One', 'Two'], emailsChecked: 2 },
      { address: 'empty@example.invalid', displayNames: [], emailsChecked: 0 }
    ] }, null, 2));
  const cli = (await invokeCLI(path.join(__dirname, 'contact-csv.ts'), [
    '--input', input, '--output', output, '--gmail', gmail, '--gmail-names', names, '--time-zone', 'UTC']));
  assert.equal(cli.status, 2, cli.stderr);
  assert.ok(!/Fixture|example.invalid/.test(cli.stdout + cli.stderr), 'CLI does not print private labels or addresses');
  const preview = path.join(output, 'preview'), report = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.deepEqual([report.gmailNames.applied, report.gmailNames.conflicting, report.gmailNames.empty], [2, 1, 1]);
  for (const field of ['window', 'retrievedAt', 'completeness', 'gaps', 'dataClass']) assert.equal(field in report.gmailNames, false);
  assert.deepEqual(fs.readFileSync(path.join(preview, report.gmailNames.file)), fs.readFileSync(names));
  const html = fs.readFileSync(path.join(preview, 'connections.html'), 'utf8');
  assert.ok(!html.includes('uninterpreted fixture header'));
  assert.ok(!html.includes('<Header> Fixture'));
  const graph = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.ok(graph.nodes.some(n => n.label === '<Header> Fixture' && /Name came from Google .* for single@example.invalid/.test(n.identityNote)));
  assert.ok(graph.nodes.some(n => n.label === 'Contacts Fixture'));
  assert.ok(!graph.nodes.some(n => n.label === 'Wrong Fixture'));
  assert.deepEqual(report.namingCoverage.perSource.find(s => s.source === 'gmail').named, 3);
  const candidates = JSON.parse(fs.readFileSync(path.join(preview, 'candidate-links.json'), 'utf8'));
  assert.ok(candidates.unmatched.some(row => row.source === 'gmail' && row.value === 'single@example.invalid'),
    'a display-only name does not resolve identity candidates');
  fs.writeFileSync(names, JSON.stringify({ schemaVersion: 1, kind: 'gmail-display-names', connector: 'other', entries: [] }));
  const badOutput = path.join(folder, 'bad'); fs.mkdirSync(badOutput);
  assert.throws(() => importContactCSV({ input, output: badOutput, museFiles: [], timeZone: 'UTC', gmailFile: gmail,
    gmailNamesFile: names }));
  assert.deepEqual(fs.readdirSync(badOutput), [], 'bad names do not partially publish');
});

const peopleFixture = (dataClass = 'synthetic') => ({
  schemaVersion: 1, dataClass, kind: 'google-people-connections', retrievedAt: now, coverage: 'partial',
  connections: [
    { resourceName: 'people/ada', names: [{ displayName: 'Ada Fixture' }],
      emailAddresses: [{ value: 'ada@contacts.invalid' }], phoneNumbers: [{ value: '+1 (202) 555-0100' }] },
    { resourceName: 'people/bo', names: [{ displayName: 'Bo Example' }], emailAddresses: [{ value: 'bo@another.invalid' }] },
    { resourceName: 'people/cy', names: [{ displayName: 'Cy Person' }], emailAddresses: [{ value: 'cy@business.invalid' }] }
  ]
});
const gmailFixture = (dataClass = 'synthetic') => ({
  dataClass, source: 'email', account: 'owner@example.invalid',
  coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial', basis: 'Synthetic headers' },
  observations: [
    { timestamp: now, direction: 'sent', from: 'owner@example.invalid',
      to: ['header@unrelated.invalid', 'bo.example@nowhere.invalid', 'other@business.invalid', 'unmatched@elsewhere.invalid',
        'ada@contacts.invalid'], cc: [], headerNames: [{ address: 'header@unrelated.invalid', name: ' Ada  Fixture ' }] }
  ]
});

test('saved People connections retain provider IDs and unique exact email/phone evidence without Gmail aliases or guessed regions', () => {
  const snapshot = projectGooglePeople(bytes(JSON.stringify(peopleFixture())), 'synthetic', now);
  assert.equal(snapshot.contacts[0].idKind, 'provider');
  assert.equal(exactContact(snapshot.contacts, 'phone', '+12025550100')?.displayName, 'Ada Fixture');
  assert.equal(exactContact(snapshot.contacts, 'phone', '2025550100'), null);
  assert.equal(exactContact(snapshot.contacts, 'email', 'ada@CONTACTS.INVALID')?.displayName, 'Ada Fixture');
  assert.equal(exactContact(snapshot.contacts, 'email', 'ada+tag@contacts.invalid'), null);
  const duplicate = { ...snapshot.contacts[0], personId: 'other', displayName: null };
  assert.equal(exactContact([...snapshot.contacts, duplicate], 'phone', '+12025550100'), null);
  const invalid = peopleFixture();
  Object.assign(invalid.connections[0], { biographies: [{ value: 'Excluded fixture note' }] });
  assert.throws(() => projectGooglePeople(bytes(JSON.stringify(invalid)), 'synthetic', now), /unsupported fields/);
  const repeated = peopleFixture();
  repeated.connections.push(repeated.connections[0]);
  assert.throws(() => projectGooglePeople(bytes(JSON.stringify(repeated)), 'synthetic', now), /distinct/);
  assert.throws(() => projectGooglePeople(bytes(JSON.stringify(peopleFixture())), 'private', now), /snapshot/);
  const aliases = projectGooglePeople(bytes(JSON.stringify({ ...peopleFixture(), connections: [
    { resourceName: 'people/one', names: [{ displayName: 'One Fixture' }], emailAddresses: [{ value: 'a.da@gmail.com' }] },
    { resourceName: 'people/two', names: [{ displayName: 'Two Fixture' }], emailAddresses: [{ value: 'ada@gmail.com' }] }
  ] })), 'synthetic', now);
  const gmail: GmailSource = { account: 'owner@example.invalid', coverage: gmailFixture().coverage, observations: [
    { timestamp: now, direction: 'sent', from: 'owner@example.invalid', to: ['a.da@gmail.com', 'ada@gmail.com'], cc: [] }
  ] };
  const graph = connectionModel({ observations: null, muse: [], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: null, gmail, peopleLinks: null, contacts: aliases.contacts });
  assert.deepEqual(graph.nodes.map(node => node.label), ['One Fixture', 'Two Fixture'],
    'contact-card grouping must not reintroduce Gmail mailbox aliases for People connections');
});

test('address-only chat participants use unique exact phone contacts; unmatched phones and ID-only people stay explicit', () => {
  const snapshot = projectGooglePeople(bytes(JSON.stringify(peopleFixture())), 'synthetic', now);
  const muse = [{ source: 'messenger' as const, records: [{ chatType: 'group', reportedChatId: 'fixture-chat',
    reportedLatestSentAt: now, participants: [{ name: '+12025550100', id: null },
      { name: '+12025550999', id: null }, { name: null, id: '1234567' }] }] }];
  const graph = connectionModel({ observations: null, muse, photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: null, gmail: null, peopleLinks: null, contacts: snapshot.contacts });
  assert.deepEqual(graph.nodes.map(node => [node.label, node.naming]),
    [['Ada Fixture', 'named'], ['+12025550999', 'raw-address'], ['Participant (ID only)', 'unknown']]);
  const review = identityCandidates(snapshot, null, null, [], graph);
  assert.deepEqual(review.unmatched, [{ source: 'messenger', type: 'phone', value: '+12025550999' }]);
  assert.equal(review.candidates.length, 0, 'no guesses based on similar phone numbers');
  const coverage = namingCoverage(snapshot, graph, review);
  assert.deepEqual(coverage.perSource.find(row => row.source === 'messenger'), {
    source: 'messenger', named: 1, rawAddress: 1, unknown: 1, unmatchedEmail: 0, unmatchedPhone: 1, pendingCandidates: 0
  });
  const rawNamed = projectGoogleCSV(bytes('Name,Phone 1 - Value\n+12025550999,+12025550999\n'), 'synthetic', now);
  const rawGraph = connectionModel({ observations: null, muse, photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: null, gmail: null, peopleLinks: null, contacts: rawNamed.contacts });
  const rawReview = identityCandidates(rawNamed, null, null, [], rawGraph);
  assert.equal(namingCoverage(rawNamed, rawGraph, rawReview).perSource[0].named, 0,
    'an address stored in a contact name field is still a raw address, not naming coverage');
  for (const names of [['+12025550999', null], [null, '+12025550999']]) {
    const repeated = [{ source: 'messenger' as const, records: names.map((name, index) => ({
      chatType: 'direct', reportedChatId: `repeat-${index}`, reportedLatestSentAt: now,
      participants: [{ name, id: '1234567' }]
    })) }];
    const repeatedGraph = connectionModel({ observations: null, muse: repeated, photos: null, timeZone: 'UTC',
      photoLinks: null, selfLinks: null, gmail: null, peopleLinks: null, contacts: snapshot.contacts });
    const repeatedReview = identityCandidates(snapshot, null, null, [], repeatedGraph);
    assert.deepEqual(repeatedReview.unmatched, [{ source: 'messenger', type: 'phone', value: '+12025550999' }],
      'address evidence survives both orderings of repeated profile and ID-only observations');
    assert.equal(repeatedGraph.nodes[0].label, '+12025550999');
    assert.equal(repeatedGraph.nodes[0].naming, 'raw-address');
  }
});

test('all three weak candidate evidence types are review-only; confirmation uses people-links and rejects stale bytes', async t => {
  const folder = tempFolder(t, 'identity-candidates-synthetic-');
  const save = (name: string, value: unknown) => {
    const file = path.join(folder, name); fs.writeFileSync(file, JSON.stringify(value)); return file;
  };
  const peopleFile = save('people-fixture.json', peopleFixture('private'));
  const gmailFile = save('gmail-fixture.json', gmailFixture('private'));
  const output = path.join(folder, 'first'); fs.mkdirSync(output);
  const first = importContactCSV({ input: path.join(folder, 'must-not-read.csv'), output, museFiles: [], timeZone: 'UTC',
    gmailFile, googlePeopleFile: peopleFile });
  const preview = path.dirname(first.file), report = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  const reviewFile = path.join(preview, 'candidate-links.json'), review = JSON.parse(fs.readFileSync(reviewFile, 'utf8'));
  assert.deepEqual(review.candidates.map(candidate => candidate.evidence),
    [['exact-gmail-header-name'], ['local-part-name-tokens'], ['same-domain']]);
  assert.equal(review.unmatched.length, 4, 'addresses without any candidates are still listed');
  assert.equal(review.autoApplied, false);
  assert.equal(report.namingCoverage.pendingCandidates, 3);
  assert.equal(report.namingCoverage.perSource.find(row => row.source === 'gmail').rawAddress, 4);
  assert.equal(report.connector, 'google-people-connections-snapshot-v1');
  assert.ok(!fs.existsSync(path.join(preview, 'contacts.original.csv')), 'People snapshot takes precedence without reading CSV');
  const sourcesPage = fs.readFileSync(path.join(preview, 'sources.html'), 'utf8');
  assert.ok(sourcesPage.includes('4 raw-address people'));
  const embedded = JSON.parse(sourcesPage
    .match(/<script id="preview-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(embedded.namingCoverage, report.namingCoverage);
  const cliOutput = path.join(folder, 'cli'); fs.mkdirSync(cliOutput);
  const cli = (await invokeCLI(path.join(__dirname, 'contact-csv.ts'), [
    '--google-people', peopleFile, '--input', path.join(folder, 'must-not-read.csv'),
    '--gmail', gmailFile, '--output', cliOutput]));
  assert.equal(cli.status, 2, cli.stderr);
  assert.ok(fs.existsSync(path.join(cliOutput, 'preview', 'candidate-links.json')));
  const linksFile = path.join(folder, 'confirmed.json');
  confirmPeopleLinks(reviewFile, '1,2,3', linksFile);
  assert.equal(readPeopleLinks(linksFile, 'private').people.length, 3);
  const secondOutput = path.join(folder, 'second'); fs.mkdirSync(secondOutput);
  const second = importContactCSV({ output: secondOutput, museFiles: [], timeZone: 'UTC', gmailFile,
    peopleLinksFile: linksFile, googlePeopleFile: peopleFile });
  const secondReport = JSON.parse(fs.readFileSync(path.join(path.dirname(second.file), 'contact-import.json'), 'utf8'));
  assert.equal(secondReport.namingCoverage.pendingCandidates, 0);
  assert.equal(secondReport.namingCoverage.perSource.find(row => row.source === 'gmail').rawAddress, 1);
  assert.equal(secondReport.namingCoverage.perSource.find(row => row.source === 'gmail').named, 3,
    'confirmed alternate emails join the contact already visible through its unique exact address');
  fs.appendFileSync(gmailFile, '\n');
  const stale = path.join(folder, 'stale'); fs.mkdirSync(stale);
  assert.throws(() => importContactCSV({ output: stale, museFiles: [], timeZone: 'UTC', gmailFile,
    peopleLinksFile: linksFile, googlePeopleFile: peopleFile }), /different contact or Gmail input bytes/);
  assert.deepEqual(fs.readdirSync(stale), []);
});

test('ambiguous contact alternatives cannot all be confirmed; several addresses may explicitly link to one contact', t => {
  const folder = tempFolder(t, 'identity-ambiguity-synthetic-');
  const snapshot = projectGooglePeople(bytes(JSON.stringify(peopleFixture())), 'synthetic', now);
  const gmail: GmailSource = { account: 'owner@example.invalid', inputDigest: 'a'.repeat(64),
    coverage: gmailFixture().coverage, observations: [{ timestamp: now, direction: 'sent', from: 'owner@example.invalid',
      to: ['ada.fixture@elsewhere.invalid', 'second@elsewhere.invalid'], cc: [],
      headerNames: [{ address: 'second@elsewhere.invalid', name: 'Ada Fixture' }] }] };
  const review = identityCandidates(snapshot, gmail);
  const file = path.join(folder, 'candidates.json'); fs.writeFileSync(file, JSON.stringify(review));
  const links = path.join(folder, 'links.json');
  confirmPeopleLinks(file, 'all', links, 'synthetic', now);
  const confirmed = readPeopleLinks(links, 'synthetic');
  assert.equal(confirmed.people.length, 1);
  assert.equal(confirmed.people[0].members.length, 3);
  const conflicting = [{ source: 'messenger' as const, records: [{ chatType: 'group', reportedChatId: 'conflicting',
    reportedLatestSentAt: now, participants: [{ name: '+12025550100', id: '1234567' },
      { name: '+12025550100', id: '7654321' }] }] }];
  assert.equal(connectionModel({ observations: null, muse: conflicting, photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: null, gmail, peopleLinks: null, contacts: snapshot.contacts }).nodes.length, 4);
  assert.throws(() => connectionModel({ observations: null, muse: conflicting, photos: null, timeZone: 'UTC',
    photoLinks: null, selfLinks: null, gmail, peopleLinks: confirmed, contacts: snapshot.contacts }),
    /contact anchor would join different participants in one chat/);
  const alternate = { ...review, candidates: [review.candidates[0],
    { ...review.candidates[0], number: 2, displayName: 'Bo Example',
      members: [review.candidates[0].members[0], { source: 'google-contacts', sourceKey: snapshot.contacts[1].sourceKey }] }] };
  fs.writeFileSync(file, JSON.stringify(alternate));
  const invalid = path.join(folder, 'invalid.json');
  assert.throws(() => confirmPeopleLinks(file, 'all', invalid, 'synthetic', now), /at most one/);
  assert.equal(fs.existsSync(invalid), false);
});

test('saved Gmail header display names are address-bound metadata, not subjects or automatic identity names', t => {
  const folder = tempFolder(t, 'gmail-header-synthetic-'), file = path.join(folder, 'headers.json');
  const value = gmailFixture();
  fs.writeFileSync(file, JSON.stringify(value));
  assert.equal(readGmailMetadata(file, 'synthetic').observations[0].headerNames[0].name, ' Ada  Fixture ');
  value.observations[0].headerNames[0].address = 'absent@example.invalid';
  fs.writeFileSync(file, JSON.stringify(value));
  assert.throws(() => readGmailMetadata(file, 'synthetic'), /refer to a row address/);
});

test('versioned native Gmail evidence preserves provenance, collapses enrichment and keeps unknown evidence out of the graph', t => {
  const folder = tempFolder(t, 'gmail-native-evidence-'), input = path.join(folder, 'contacts.csv'),
    gmailFile = path.join(folder, 'gmail.json'), output = path.join(folder, 'out');
  const nativeDate = String(Date.parse(now) - 1000);
  const sentDate = new Date(Date.parse(now) - 5000).toUTCString();
  fs.writeFileSync(input, 'Name\nFixture\n');
  fs.mkdirSync(output);
  const message = (internalDate: string | null, labelIds: string[], headers: { name: string; value: string }[],
    direction: 'sent' | 'received' | 'unknown', directionEvidence: string | null) => ({
    message: { id: 'provider-message-1', threadId: 'provider-thread-1', historyId: 'history-fixture', labelIds, internalDate,
      payload: { headers } }, direction, directionEvidence
  });
  const base = (messages: ReturnType<typeof message>[], accountEvidence: 'owner-confirmed' | 'provider-reported' | 'unknown',
    account: string | null, exclusions: { messageId: string; threadId: string | null; reason: string }[] = []) => ({
    schemaVersion: 2, dataClass: 'private', kind: 'gmail-native-metadata-evidence', source: 'email',
    connector: 'gmail-metadata-native-v2', account, accountEvidence,
    selectedFields: ['id', 'threadId', 'labelIds', 'historyId', 'internalDate', 'payload.headers'],
    retrieval: { retrievedAt: now, asOf: null as string | null, route: 'users.messages.list/get', query: 'after:2026/11/01',
      pages: 1, cursorComplete: null as boolean | null, cursors: ['cursor-fixture'] },
    coverage: { start: null as string | null, end: null as string | null, completeness: 'unknown', basis: 'No bounded date window',
      gaps: ['Search did not establish history coverage'] }, messages, excludedCandidates: exclusions
  });
  const unknown = base([message(nativeDate, ['INBOX'], [
    { name: 'From', value: 'Sender Fixture <sender@example.invalid>' },
    { name: 'To', value: 'owner@example.invalid' }, { name: 'Date', value: sentDate }
  ], 'unknown', null)], 'provider-reported', 'owner@example.invalid',
  [{ messageId: 'excluded-message-1', threadId: 'excluded-thread-1', reason: 'outside selected scope' }]);
  fs.writeFileSync(gmailFile, JSON.stringify(unknown));
  const native = readGmailMetadata(gmailFile, 'private');
  assert.equal(native.account, null, 'provider-reported account identity is not treated as the owner');
  assert.equal(native.accountEvidence, 'provider-reported');
  assert.equal(native.coverage.end, null);
  assert.deepEqual(native.nativeProvenance?.selectedFields, unknown.selectedFields);
  assert.deepEqual(native.nativeProvenance?.retrieval, { ...unknown.retrieval, retrievedAt: now });
  assert.deepEqual(native.nativeProvenance?.exclusions, unknown.excludedCandidates);
  assert.equal(native.observations[0].providerMessageId, 'provider-message-1');
  assert.equal(native.observations[0].providerThreadId, 'provider-thread-1');
  assert.equal(native.observations[0].providerHistoryId, 'history-fixture');
  assert.equal(native.observations[0].internalDate, nativeDate);
  assert.equal(native.observations[0].timestamp, new Date(Date.parse(sentDate)).toISOString());
  assert.notEqual(native.observations[0].timestamp, new Date(Number(nativeDate)).toISOString(),
    'sent time comes from the Date header, not internalDate');
  assert.deepEqual(native.observations[0].labelIds, ['INBOX']);
  assert.deepEqual(native.observations[0].nativeHeaders, unknown.messages[0].message.payload.headers);
  for (const selectedFields of [['threadId'], ['id']]) {
    const missingProviderId = base([message(null, [], [], 'unknown', null)], 'unknown', null);
    missingProviderId.selectedFields = selectedFields;
    const missingProviderIdFile = path.join(folder, `missing-${selectedFields[0]}.json`);
    fs.writeFileSync(missingProviderIdFile, JSON.stringify(missingProviderId));
    assert.throws(() => readGmailMetadata(missingProviderIdFile, 'private'),
      /must uniquely include provider message and thread IDs/);
  }
  const unselectedHeaders = base([message(null, [], [{ name: 'Date', value: sentDate }], 'unknown', null)],
    'unknown', null);
  unselectedHeaders.selectedFields = ['id', 'threadId'];
  unselectedHeaders.messages[0].message.historyId = null;
  const unselectedHeadersFile = path.join(folder, 'unselected-headers.json');
  fs.writeFileSync(unselectedHeadersFile, JSON.stringify(unselectedHeaders));
  assert.throws(() => readGmailMetadata(unselectedHeadersFile, 'private'), /Gmail headers were returned but not selected/);
  const idOnly = base([message(null, [], [], 'unknown', null)], 'unknown', null);
  idOnly.selectedFields = ['id', 'threadId'];
  idOnly.messages[0].message.historyId = null;
  const idOnlyFile = path.join(folder, 'id-only.json');
  fs.writeFileSync(idOnlyFile, JSON.stringify(idOnly));
  const idOnlyProjection = readGmailMetadata(idOnlyFile, 'private');
  assert.equal(idOnlyProjection.observations[0].timestamp, null);
  assert.equal(idOnlyProjection.observations[0].internalDate, undefined);
  assert.equal(idOnlyProjection.observations[0].labelIds, undefined);
  assert.equal(idOnlyProjection.observations[0].nativeHeaders, undefined);
  assert.match(idOnlyProjection.nativeProvenance?.gaps.join(' ') ?? '', /sent time remains unknown/);
  const malformedDate = base([message(nativeDate, ['INBOX'], [{ name: 'Date', value: 'fixture date header' }],
    'unknown', null)], 'unknown', null);
  const malformedDateFile = path.join(folder, 'malformed-date.json');
  fs.writeFileSync(malformedDateFile, JSON.stringify(malformedDate));
  assert.throws(() => readGmailMetadata(malformedDateFile, 'private'), /Unsupported or future Gmail Date header format/);
  const unknownGraph = connectionModel({ observations: null, muse: [], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: null, gmail: native, peopleLinks: null, contacts: [] });
  assert.equal(unknownGraph.chats.length, 0, 'unknown direction/account evidence never becomes a graph event');
  const knownOwnerUnknownDirectionFile = path.join(folder, 'unknown-direction.json');
  fs.writeFileSync(knownOwnerUnknownDirectionFile, JSON.stringify(base([message(nativeDate, ['INBOX'], [
    { name: 'From', value: 'sender@example.invalid' }, { name: 'To', value: 'owner@example.invalid' }
  ], 'unknown', null)], 'owner-confirmed', 'owner@example.invalid')));
  const knownOwnerUnknownDirection = readGmailMetadata(knownOwnerUnknownDirectionFile, 'private');
  assert.equal(knownOwnerUnknownDirection.observations[0].timestamp, null,
    'internalDate alone is not a sent-time source');
  assert.equal(connectionModel({ observations: null, muse: [], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: null, gmail: knownOwnerUnknownDirection, peopleLinks: null, contacts: [] }).chats.length, 0,
  'unknown direction alone cannot create a graph event');
  const unknownOwnerSent = base([message(nativeDate, ['SENT'], [
    { name: 'From', value: 'owner@example.invalid' }, { name: 'To', value: 'person@example.invalid' }
  ], 'sent', 'labelIds contains SENT')], 'provider-reported', 'owner@example.invalid');
  const unknownOwnerFile = path.join(folder, 'unknown-owner.json');
  fs.writeFileSync(unknownOwnerFile, JSON.stringify(unknownOwnerSent));
  assert.equal(connectionModel({ observations: null, muse: [], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: null, gmail: readGmailMetadata(unknownOwnerFile, 'private'), peopleLinks: null, contacts: [] }).chats.length, 0,
  'known direction without confirmed owner evidence cannot create a graph event');
  const unknownOutput = importContactCSV({ input, output, museFiles: [], gmailFile });
  const unknownPreview = path.dirname(unknownOutput.file);
  const unknownReport = JSON.parse(fs.readFileSync(path.join(unknownPreview, 'contact-import.json'), 'utf8'));
  assert.deepEqual(fs.readFileSync(path.join(unknownPreview, 'gmail.original.json')), fs.readFileSync(gmailFile));
  assert.equal(unknownReport.gmail.records, 1);
  assert.equal(unknownReport.gmail.coverage, 'unknown');
  assert.deepEqual(unknownReport.gmail.nativeEvidence.exclusions, unknown.excludedCandidates);
  assert.deepEqual(unknownReport.gmail.nativeEvidence.selectedProviderMessageIds, ['provider-message-1']);

  const enriched = base([
    message(null, [], [], 'unknown', null),
    message(nativeDate, ['INBOX', 'SENT'], [
      { name: 'From', value: 'owner@example.invalid' }, { name: 'To', value: 'person@example.invalid' },
      { name: 'Date', value: sentDate }
    ], 'sent', 'labelIds contains SENT')
  ], 'owner-confirmed', 'owner@example.invalid');
  const enrichedFile = path.join(folder, 'enriched.json');
  fs.writeFileSync(enrichedFile, JSON.stringify(enriched));
  const projected = readGmailMetadata(enrichedFile, 'private');
  assert.equal(projected.observations.length, 1, 'provider ID enrichment is not another interaction');
  assert.equal(projected.nativeProvenance?.duplicateProviderIdsCollapsed, 1);
  assert.deepEqual(projected.observations[0].labelIds, ['INBOX', 'SENT']);
  assert.deepEqual(projected.observations[0].nativeHeaders, enriched.messages[1].message.payload.headers);
  assert.deepEqual(projected.observations[0].directionEvidence, ['labelIds contains SENT']);
  assert.ok(!projected.nativeProvenance?.gaps.some(gap => /sent time remains unknown/.test(gap)),
    'a duplicate enriched with its Date header is not left with a sent-time gap');
  const enrichedOutput = path.join(folder, 'enriched-out'); fs.mkdirSync(enrichedOutput);
  const enrichedImport = importContactCSV({ input, output: enrichedOutput, museFiles: [], gmailFile: enrichedFile });
  const enrichedReport = JSON.parse(fs.readFileSync(path.join(path.dirname(enrichedImport.file), 'contact-import.json'), 'utf8'));
  assert.equal(enrichedReport.gmail.records, 1);
  assert.equal(enrichedReport.gmail.nativeEvidence.duplicateProviderIdsCollapsed, 1);
  assert.deepEqual(enrichedReport.gmail.nativeEvidence.selectedProviderMessageIds, ['provider-message-1']);
  const enrichedHtml = fs.readFileSync(path.join(path.dirname(enrichedImport.file), 'connections.html'), 'utf8');
  assert.equal(JSON.parse(enrichedHtml.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1])
    .chats.length, 1);
  const eligibleCopy = message(nativeDate, ['SENT'], [
    { name: 'From', value: 'owner@example.invalid' }, { name: 'To', value: 'person@example.invalid' },
    { name: 'Date', value: sentDate }
  ], 'sent', 'labelIds contains SENT');
  const unknownCopy = message(null, [], [{ name: 'Cc', value: 'other@example.invalid' }], 'unknown', null);
  for (const order of [[eligibleCopy, unknownCopy], [unknownCopy, eligibleCopy], [eligibleCopy, unknownCopy, eligibleCopy]]) {
    const orderFile = path.join(folder, 'unknown-cc-duplicate.json');
    fs.writeFileSync(orderFile, JSON.stringify(base(order, 'owner-confirmed', 'owner@example.invalid')));
    const [row] = readGmailMetadata(orderFile, 'private').observations;
    assert.equal(row.direction, 'sent');
    assert.equal(row.from, 'owner@example.invalid');
    assert.deepEqual([row.to, row.cc], [['person@example.invalid'], []],
      'an unknown duplicate cannot add recipients to an attributed message');
  }
  const datedNoRecipient = message(nativeDate, ['SENT'], [
    { name: 'From', value: 'owner@example.invalid' }, { name: 'Date', value: sentDate }
  ], 'sent', 'labelIds contains SENT');
  const undatedRecipient = message(nativeDate, ['SENT'], [
    { name: 'From', value: 'owner@example.invalid' }, { name: 'To', value: 'person@example.invalid' }
  ], 'sent', 'labelIds contains SENT');
  for (const order of [[datedNoRecipient, undatedRecipient], [undatedRecipient, datedNoRecipient]]) {
    const orderFile = path.join(folder, 'known-complement-duplicate.json');
    fs.writeFileSync(orderFile, JSON.stringify(base(order, 'owner-confirmed', 'owner@example.invalid')));
    const [row] = readGmailMetadata(orderFile, 'private').observations;
    assert.notEqual(row.timestamp, null);
    assert.deepEqual(row.to, ['person@example.invalid'], 'known-direction copies still complete each other');
  }

  const empty = base([], 'unknown', null,
    [{ messageId: 'excluded-only', threadId: null, reason: 'unsupported candidate' }]);
  const emptyFile = path.join(folder, 'empty.json');
  fs.writeFileSync(emptyFile, JSON.stringify(empty));
  const emptyProjection = readGmailMetadata(emptyFile, 'private');
  assert.equal(emptyProjection.observations.length, 0);
  assert.deepEqual(emptyProjection.nativeProvenance?.exclusions.map(row => row.messageId), ['excluded-only']);
  const emptyOutput = path.join(folder, 'empty-out'); fs.mkdirSync(emptyOutput);
  const emptyImport = importContactCSV({ input, output: emptyOutput, museFiles: [], gmailFile: emptyFile });
  const emptyReport = JSON.parse(fs.readFileSync(path.join(path.dirname(emptyImport.file), 'contact-import.json'), 'utf8'));
  assert.equal(emptyReport.gmail.records, 0);
  assert.deepEqual(emptyReport.gmail.nativeEvidence.exclusions, empty.excludedCandidates);
  const invalid = base([message(null, [], [], 'unknown', null)], 'unknown', null);
  Object.assign(invalid.messages[0].message, { body: 'excluded fixture content' });
  const invalidFile = path.join(folder, 'invalid.json');
  fs.writeFileSync(invalidFile, JSON.stringify(invalid));
  assert.throws(() => readGmailMetadata(invalidFile, 'private'), /unsupported fields/);
});

function capture() {
  const source: ManualRun['sources'][number] = {
    source: 'text-messages', account: 'fixture-messages', connector: 'fixture-ui',
    fields: ['threads.id', 'threads.idKind', 'threads.kind'], status: 'partial',
    operation: 'fixture.metadata', responseRefs: ['fixture-metadata.json'], retrievedAt: now,
    gaps: ['Incomplete fixture capture'], handoff: {
      schemaVersion: 1, dataClass: 'synthetic', source: 'text-messages', account: 'fixture-messages', connector: 'fixture-ui',
      coverage: { start: null, end: null, completeness: 'unknown', basis: 'Bounded fixture' },
      pages: [{ cursor: null, nextCursor: null, retrievedAt: now, identities: [],
        threads: [{ id: 'fixture-thread', idKind: 'local', kind: 'unknown' }], memberships: [], events: [] }]
    }
  };
  const rows: Observation[] = [
    { messageUiId: 'fixture-1', threadUiId: 'fixture-thread', coreUiIdMatches: true, isOutgoing: true, isRcs: true,
      inferredLocalDate: '2026-11-14', dateBasis: 'Fixture divider, inferred year', temporalPrecision: 'day',
      possibleInstantRange: { startInclusive: '2026-11-14T00:00:00Z', endExclusive: '2026-11-15T00:00:00Z' },
      yearIndependentlyVerified: false, requestedWindowMembership: 'inferred-inside' },
    { messageUiId: 'fixture-2', threadUiId: 'fixture-thread', coreUiIdMatches: true, isOutgoing: false, isRcs: null,
      inferredLocalDate: '2026-11-26', dateBasis: 'Fixture today divider', temporalPrecision: 'day',
      possibleInstantRange: { startInclusive: '2026-11-26T00:00:00Z', endExclusive: '2026-11-27T00:00:00Z' },
      yearIndependentlyVerified: false, requestedWindowMembership: 'inferred-overlaps-boundary' },
    { messageUiId: 'fixture-3', threadUiId: 'fixture-thread', coreUiIdMatches: true, isOutgoing: null, isRcs: null,
      inferredLocalDate: null, dateBasis: null, temporalPrecision: 'unknown', possibleInstantRange: null,
      yearIndependentlyVerified: false, requestedWindowMembership: 'unknown' }
  ];
  return { schemaVersion: 1, dataClass: 'synthetic', kind: 'bounded-ui-metadata-observations',
    manualRun: { schemaVersion: 1, dataClass: 'synthetic', period: { preset: 'custom', timeZone: 'UTC',
      start: '2026-11-13T00:00:00Z', end: now, asOf: now }, sources: [source] },
    observedUiMetadata: { account: source.account, messages: rows, dateEvidence: [], selectedForRequestedWindow: rows.slice(0, 2) } };
}

test('Google CSV projects selected columns, handles quoted multiline cells and preserves snapshot-local identities', () => {
  const snapshot = projectGoogleCSV(bytes('\uFEFF' + csv), 'synthetic', now);
  assert.equal(snapshot.contacts.length, 2);
  assert.equal(snapshot.contacts[0].displayName, 'Ada, Jr. Fixture');
  assert.equal(snapshot.contacts[0].idKind, 'local');
  assert.ok(!JSON.stringify(snapshot).includes('excluded'));
  assert.notEqual(snapshot.contacts[0].personId, snapshot.contacts[1].personId, 'same names do not merge');
  assert.deepEqual(projectGoogleCSV(bytes('\uFEFF' + csv), 'synthetic', now), snapshot, 'exact bytes replay identically');
  assert.notEqual(projectGoogleCSV(bytes(csv), 'synthetic', now).contacts[0].personId, snapshot.contacts[0].personId,
    'different export bytes require review instead of claiming cross-export identity');
  const matches = contactSuggestions(snapshot);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].people.length, 2);
});

test('a Business label or a company with no person name marks a contact as a business without keeping label text', () => {
  const snapshot = projectGoogleCSV(bytes('First Name,Last Name,Organization Name,E-mail 1 - Value,Labels\r\n' +
    'Ada,Fixture,Fixture Labs,ada@example.invalid,* myContacts ::: Family\r\n' +
    ',,Corner Shop,shop@example.invalid,* myContacts\r\n' +
    'Bo,Store,,bo@example.invalid,* myContacts ::: Business\r\n'), 'synthetic', now);
  assert.deepEqual(snapshot.contacts.map(c => [c.displayName, c.business ?? null]),
    [['Ada Fixture', null], ['Corner Shop', 'company'], ['Bo Store', 'label']], 'a person at a company stays a person');
  assert.ok(!/Family|myContacts|Fixture Labs/.test(JSON.stringify(snapshot)));
});

test('CSV rejects malformed rows, duplicate headers and invalid UTF-8 without partial import', () => {
  for (const invalid of ['Name,Name\nA,B\n', 'Name,Phone 1 - Value\nA\n', 'Name\n"unfinished',
    'Name\n"quoted"x\n', 'Name\nun"quoted\n']) {
    assert.throws(() => projectGoogleCSV(bytes(invalid), 'synthetic', now));
  }
  assert.throws(() => projectGoogleCSV(Buffer.from([0xff]), 'synthetic', now), /UTF-8/);
  const snapshot = projectGoogleCSV(bytes('Name,Notes\n,"ignored note"\nReplacement �,\n'), 'synthetic', now);
  assert.equal(snapshot.ignoredRows, 1);
  assert.equal(snapshot.contacts[0].displayName, 'Replacement �');
});

test('observation validation preserves uncertainty and rejects false ranges, duplicate IDs and extra fields', () => {
  const original = capture();
  const valid = validateObservations(original, 'synthetic');
  assert.deepEqual(valid.messages.map(m => m.requestedWindowMembership), ['inferred-inside', 'inferred-overlaps-boundary', 'unknown']);
  assert.throws(() => validateObservations(capture(), 'private'), /envelope/);
  const badMembership = capture();
  badMembership.observedUiMetadata.messages[1].requestedWindowMembership = 'inferred-inside';
  assert.throws(() => validateObservations(badMembership, 'synthetic'), /membership/);
  const badRange = capture();
  badRange.observedUiMetadata.messages[0].possibleInstantRange.endExclusive = '2026-11-16T00:00:00Z';
  assert.throws(() => validateObservations(badRange, 'synthetic'), /calendar day/);
  const duplicates = capture();
  duplicates.observedUiMetadata.messages.push(duplicates.observedUiMetadata.messages[0]);
  assert.throws(() => validateObservations(duplicates, 'synthetic'), /Duplicate/);
  const extra = capture();
  Object.assign(extra.observedUiMetadata.messages[0], { body: 'excluded fixture body' });
  assert.throws(() => validateObservations(extra, 'synthetic'), /unsupported fields/);
  const fractional = capture();
  fractional.observedUiMetadata.messages[0].possibleInstantRange.startInclusive = '2026-11-14T00:00:00.500Z';
  assert.throws(() => validateObservations(fractional, 'synthetic'), /calendar day/);
  const undeclared = capture();
  undeclared.observedUiMetadata.messages[0].threadUiId = 'undeclared-fixture-thread';
  assert.throws(() => validateObservations(undeclared, 'synthetic'), /source receipt/);
});

test('legacy window selection requires one exact copy per conversation and message, in any order', () => {
  const input = capture(), meta = input.observedUiMetadata;
  input.manualRun.sources[0].handoff.pages[0].threads.push({ id: 'other-thread', idKind: 'local', kind: 'unknown' });
  const other = { ...meta.messages[0], threadUiId: 'other-thread' };
  meta.messages.push(other);
  const selected = structuredClone([other, meta.messages[1], meta.messages[0]]);
  meta.selectedForRequestedWindow = selected;
  assert.deepEqual(validateObservations(input, 'synthetic').messages, meta.messages);

  const [first, second, third] = selected;
  for (const invalid of [[first, second], [first, second, second],
    [first, second, { ...third, possibleInstantRange: { ...third.possibleInstantRange, endExclusive: now } }]]) {
    meta.selectedForRequestedWindow = invalid;
    assert.throws(() => validateObservations(input, 'synthetic'),
      { message: 'Selected observations must exactly match the validated window candidates.' });
  }
});

test('day ranges use local midnights across both daylight-saving transitions', () => {
  for (const [day, start, end, periodStart] of [
    ['2026-03-08', '2026-03-08T08:00:00Z', '2026-03-09T07:00:00Z', '2026-03-07T08:00:00Z'],
    ['2026-11-01', '2026-11-01T07:00:00Z', '2026-11-02T08:00:00Z', '2026-10-31T07:00:00Z']
  ]) {
    const input = capture(), row = input.observedUiMetadata.messages[0];
    Object.assign(input.manualRun.period, { timeZone: 'America/Los_Angeles', start: periodStart, end, asOf: now });
    Object.assign(row, { inferredLocalDate: day, possibleInstantRange: { startInclusive: start, endExclusive: end } });
    input.observedUiMetadata.messages = [row];
    input.observedUiMetadata.selectedForRequestedWindow = [row];
    assert.equal(validateObservations(input, 'synthetic').messages[0].requestedWindowMembership, 'inferred-inside');
  }
});

test('observed group metadata is bounded and projects current members with legacy title fallback', () => {
  const input = capture();
  input.manualRun.sources[0].handoff.pages[0].threads[0].kind = 'group';
  const groups = [{ threadUiId: 'fixture-thread', groupName: '<Fixture> Circle', memberNames: ['Fixture', 'Bo', 'Cy'] }];
  Object.assign(input.observedUiMetadata, { groupThreads: groups });
  const snapshot = projectGoogleCSV(bytes('Name\nFixture\n'), 'synthetic', now);
  const observations = validateObservations(input, 'synthetic');
  assert.deepEqual(observations.groupThreads, groups);
  const html = workspaceHTML({ snapshot, observations, suggestions: [] });
  assert.match(html, /&lt;Fixture&gt; Circle/);
  assert.ok(!html.includes('<Fixture> Circle'));
  const graphOf = (html: string) => html.match(/<select class="ui-select" id="conversation-filter">[\s\S]*?<\/select>/)[0] +
    (html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)?.[1] ?? '');
  const chart: ReturnType<typeof connectionData> = JSON.parse(
    html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(chart.nodes.map(node => [node.label, node.lastActivity]), [['Fixture', '2026-11-14'], ['Bo', '2026-11-14'], ['Cy', '2026-11-14']],
    'group chat contact dates every current member');
  assert.deepEqual(chart.groups.map(group => [group.id, group.groupChat]), [['group-c1', 'c1']]);
  assert.equal(chart.chats[0].kind, 'group');
  assert.deepEqual(chart.chats[0].members, chart.nodes.map(node => node.id));
  groups[0].memberNames = [];
  const titledUnresolved = graphOf(workspaceHTML({ snapshot, observations: validateObservations(input, 'synthetic'), suggestions: [] }));
  assert.doesNotMatch(titledUnresolved, /Circle|<option value="fixture-thread"/, 'the legacy title alone does not show an unresolved group');
  groups[0].groupName = null;
  groups[0].memberNames = ['Ada', 'Bo', 'Cy'];
  const listed = graphOf(workspaceHTML({ snapshot, observations: validateObservations(input, 'synthetic'), suggestions: [] }));
  assert.match(listed, /<option value="fixture-thread">Ada, Bo and 1 other · members listed<\/option>/);
  groups[0].memberNames = ['Ada', '+1 (202) 555-0101', 'Cy'];
  const saved = projectGoogleCSV(bytes('Name,Phone 1 - Value\nAda Saved,+12025550101\n'), 'synthetic', now);
  const resolved = graphOf(workspaceHTML({ snapshot: saved, observations: validateObservations(input, 'synthetic'), suggestions: [] }));
  assert.match(resolved, /<option value="fixture-thread">Ada Saved and 2 others · members listed<\/option>/);
  assert.match(resolved, /"label":"Ada Saved and 2 others"/);
  assert.match(resolved, /"initials":"A"/, 'the group carries its resolved member initial, not GC');
  assert.match(resolved, /"label":"Cy"/, 'the observed name remains a member without a saved contact');
  assert.doesNotMatch(resolved, /555|"initials":"GC"/, 'raw numbers are never shown');
  groups[0].memberNames = ['Ada', 'Bo', 'Cy'];
  groups[0].groupName = 'x'.repeat(201);
  assert.throws(() => validateObservations(input, 'synthetic'), /200 characters/);
  groups[0].groupName = ' ';
  assert.throws(() => validateObservations(input, 'synthetic'), /nonempty/);
  groups[0].groupName = 'Fixture';
  groups.push(groups[0]);
  assert.throws(() => validateObservations(input, 'synthetic'), /distinct group thread/);
  groups.pop();
  groups[0].memberNames = Array.from({ length: 101 }, () => 'Ada');
  assert.throws(() => validateObservations(input, 'synthetic'), /bounded source budget/);
  groups[0].memberNames = ['x'.repeat(201)];
  assert.throws(() => validateObservations(input, 'synthetic'), /200 characters/);
  groups[0].memberNames = ['Ada'];
  input.manualRun.sources[0].handoff.pages[0].threads[0].kind = 'direct';
  assert.throws(() => validateObservations(input, 'synthetic'), /group thread/);
  input.manualRun.sources[0].handoff.pages[0].threads[0].kind = 'group';
  Object.assign(groups[0], { subject: 'excluded' });
  assert.throws(() => validateObservations(input, 'synthetic'), /unsupported fields/);
  assert.equal(validateObservations(capture(), 'synthetic').groupThreads, undefined);
});

type BatchThread = { id: string; kind: string; idKind?: string; phones?: string[] };
type BatchRow = [thread: string, message: string, date: string, outgoing?: boolean];
function textBatch(retrievedAt: string, period: { start: string; end: string }, threads: BatchThread[], rows: BatchRow[]) {
  const input = capture(), source = input.manualRun.sources[0], page = source.handoff.pages[0];
  Object.assign(input.manualRun.period, { ...period, asOf: period.end });
  source.retrievedAt = page.retrievedAt = retrievedAt;
  source.fields = ['threads.id', 'threads.idKind', 'threads.kind', 'identities.id', 'identities.idKind', 'identities.isSelf',
    'identities.addresses', 'memberships.threadId', 'memberships.identityId'];
  page.threads = threads.map(thread => ({ id: thread.id, idKind: thread.idKind ?? 'provider', kind: thread.kind }));
  page.identities = [{ id: 'owner', idKind: 'local', isSelf: true }, ...threads.filter(thread => thread.phones).map(thread =>
    ({ id: `${thread.id}-peer`, idKind: 'local', isSelf: false, addresses: thread.phones.map(value => ({ type: 'phone', value })) }))];
  page.memberships = threads.filter(thread => thread.phones).flatMap(thread =>
    [{ threadId: thread.id, identityId: 'owner' }, { threadId: thread.id, identityId: `${thread.id}-peer` }]);
  const start = Date.parse(period.start), end = Date.parse(period.end);
  input.observedUiMetadata.messages = rows.map(([threadUiId, messageUiId, date, outgoing = true]) => {
    const from = Date.parse(`${date}T00:00:00Z`), to = from + 86400000;
    return { messageUiId, threadUiId, coreUiIdMatches: true, isOutgoing: outgoing, isRcs: null as boolean | null, inferredLocalDate: date,
      dateBasis: 'Fixture divider', temporalPrecision: 'day' as const, yearIndependentlyVerified: false,
      possibleInstantRange: { startInclusive: `${date}T00:00:00Z`, endExclusive: new Date(to).toISOString() },
      requestedWindowMembership: to <= start || from >= end ? 'inferred-outside' as const :
        from >= start && to <= end ? 'inferred-inside' as const : 'inferred-overlaps-boundary' as const };
  });
  delete input.observedUiMetadata.selectedForRequestedWindow;
  return input;
}

test('incremental observation batches deduplicate stable IDs, keep earlier data and report truthful coverage', async t => {
  const first = textBatch(now, { start: '2026-11-13T00:00:00Z', end: now },
    [{ id: 'p1', kind: 'direct', phones: ['+1 (202) 555-0100'] }, { id: 'local', kind: 'direct', idKind: 'local' }],
    [['p1', 'm1', '2026-11-14'], ['p1', 'm2', '2026-11-21'], ['p1', 'm4', '2026-11-22'], ['local', 'x1', '2026-11-15']]);
  first.manualRun.sources[0].handoff.coverage = { start: '2026-11-13T00:00:00Z', end: now, completeness: 'partial', basis: 'Fixture batch 1' };
  const later = '2026-11-28T00:00:00Z';
  const second = textBatch(later, { start: '2026-11-20T00:00:00Z', end: later },
    [{ id: 'p1', kind: 'direct', phones: ['+12025550100'] }, { id: 'local', kind: 'direct', idKind: 'local' }],
    [['p1', 'm2', '2026-11-21'], ['p1', 'm3', '2026-11-27'], ['p1', 'm4', '2026-11-22', false], ['local', 'x1', '2026-11-22']]);
  second.manualRun.sources[0].gaps = ['Second fixture gap'];
  second.manualRun.sources[0].handoff.coverage = { start: '2026-11-20T00:00:00Z', end: later, completeness: 'partial', basis: 'Fixture batch 2' };
  const earlier = validateObservations(first, 'synthetic');
  const merged = mergeObservationBatches([{ ...validateObservations(second, 'synthetic'), inputDigest: 'b' }, { ...earlier, inputDigest: 'a' }]);
  assert.deepEqual(merged.batches.map(batch => [batch.inputDigest, batch.file, batch.records, batch.added, batch.overlapping, batch.conflicting]),
    [['a', 'messages-1.original.json', 4, 4, 0, 0], ['b', 'messages-2.original.json', 4, 2, 2, 1]], 'retrieval order, not argument order');
  assert.deepEqual(merged.messages.filter(row => row.threadUiId === 'p1').slice(0, 3), earlier.messages.slice(0, 3),
    'earlier stable observations are retained unchanged, including the conflicting later copy of m4');
  assert.deepEqual(merged.messages.map(row => `${row.threadUiId}/${row.messageUiId}`),
    ['p1/m1', 'p1/m2', 'p1/m4', 'local@batch-1/x1', 'p1/m3', 'local@batch-2/x1'], 'snapshot-local IDs never match across batches');
  assert.deepEqual([merged.period.start, merged.period.end], ['2026-11-13T00:00:00.000Z', later.replace('Z', '.000Z')]);
  assert.ok(merged.messages.every(row => row.requestedWindowMembership === 'inferred-inside'));
  assert.deepEqual({ ...merged.coverage, basis: merged.coverage.basis.slice(0, 22) },
    { start: '2026-11-13T00:00:00.000Z', end: '2026-11-28T00:00:00.000Z', completeness: 'partial', basis: 'Merged 2 saved batches' });
  assert.equal(merged.retrievedAt, '2026-11-28T00:00:00.000Z');
  assert.deepEqual(merged.gaps.slice(0, 2), ['Incomplete fixture capture', 'Second fixture gap']);
  assert.match(merged.gaps.join(' '), /1 repeated observations differed.*earliest saved copy was kept/);
  assert.match(merged.gaps.join(' '), /2 conversations use snapshot-local IDs from separate captures/);
  assert.equal(merged.threads.find(thread => thread.threadUiId === 'p1').observedThrough, '2026-11-28T00:00:00.000Z');
  const alone = mergeObservationBatches([{ ...earlier, inputDigest: 'a' }]);
  assert.deepEqual([alone.messages, alone.period, alone.coverage, alone.gaps, alone.inputDigest],
    [earlier.messages, earlier.period, earlier.coverage, earlier.gaps, 'a'], 'a single batch is unchanged');
  assert.throws(() => mergeObservationBatches([{ ...earlier, inputDigest: 'a' }, { ...earlier, inputDigest: 'a' }]), /Duplicate/);
  const otherAccount = textBatch(now, { start: '2026-11-13T00:00:00Z', end: now }, [{ id: 'p1', kind: 'direct' }], []);
  otherAccount.manualRun.sources[0].account = otherAccount.manualRun.sources[0].handoff.account = otherAccount.observedUiMetadata.account = 'other';
  assert.throws(() => mergeObservationBatches([{ ...earlier, inputDigest: 'a' },
    { ...validateObservations(otherAccount, 'synthetic'), inputDigest: 'c' }]), /one Messages account/);
  const regrouped = textBatch(later, { start: '2026-11-20T00:00:00Z', end: later }, [{ id: 'p1', kind: 'group' }], []);
  assert.throws(() => mergeObservationBatches([{ ...earlier, inputDigest: 'a' },
    { ...validateObservations(regrouped, 'synthetic'), inputDigest: 'd' }]), /inconsistently across saved batches/);

  const folder = tempFolder(t, 'observation-batches-'), output = path.join(folder, 'out'), input = path.join(folder, 'contacts.csv');
  fs.mkdirSync(output);
  fs.writeFileSync(input, 'Name,Phone 1 - Value\nAda Saved,+12025550100\n');
  const files = [second, first].map((batch, index) => {
    batch.dataClass = batch.manualRun.dataClass = batch.manualRun.sources[0].handoff.dataClass = 'private';
    const file = path.join(folder, `batch-${index}.json`);
    fs.writeFileSync(file, JSON.stringify(batch));
    return file;
  });
  const result = importContactCSV({ input, output, observationsFile: files, timeZone: 'UTC' });
  const preview = path.join(output, 'preview');
  const report: { observations: { file: string | null; records: number; batches: ObservationBatch[]; directTexts: { linked: number; unlinked: number } };
    sources: { source: string; coverage: { completeness: string } }[] } = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.deepEqual(fs.readFileSync(path.join(preview, 'messages-1.original.json')), fs.readFileSync(files[1]), 'each original batch is kept');
  assert.deepEqual(fs.readFileSync(path.join(preview, 'messages-2.original.json')), fs.readFileSync(files[0]));
  assert.equal(report.observations.file, null);
  assert.equal(report.observations.records, 6);
  assert.deepEqual(report.observations.batches.map(batch => [batch.records, batch.added, batch.overlapping, batch.conflicting]),
    [[4, 4, 0, 0], [4, 2, 2, 1]]);
  assert.deepEqual([report.observations.directTexts.linked, report.observations.directTexts.unlinked], [1, 2]);
  assert.equal(report.sources.find(source => source.source === 'text-messages').coverage.completeness, 'partial');
  assert.match(fs.readFileSync(path.join(preview, 'sources.html'), 'utf8'), /2 conversations use snapshot-local IDs from separate captures/);
  const messagesCard = fs.readFileSync(path.join(preview, 'sources.html'), 'utf8').match(/<article class="fresh-card" id="source-text-messages"[^]*?<\/article>/)[0];
  const times = report.observations.batches.map(batch => batch.retrievedAt).sort();
  assert.notEqual(times[0], times[1]);
  assert.match(messagesCard, new RegExp(`Last refresh <time datetime="${times[1]}">`));
  assert.doesNotMatch(messagesCard.split('<details')[0], /Saved batch/);
  assert.match(messagesCard, /<li>Saved batch 1: [^<]+\(<span data-age=[^]*<li>Saved batch 2: /, 'each batch keeps its own retrieval time');
  assert.doesNotMatch(fs.readFileSync(result.file, 'utf8'), /class="source-summary"|<span data-age=/,
    'retrieval dates stay on Data sources rather than the chart');
  const tooMany = path.join(folder, 'too-many'); fs.mkdirSync(tooMany);
  assert.throws(() => importContactCSV({ input, output: tooMany, observationsFile: Array(51).fill(files[0]) }), /between one and 50/);
  assert.deepEqual(fs.readdirSync(tooMany), []);
});

test('observation batches fail closed beyond their record and conversation budgets instead of truncating', () => {
  const period = { start: '2026-11-13T00:00:00Z', end: now };
  const rows = Array.from({ length: 1001 }, (_, index): BatchRow => ['p1', `m${index}`, '2026-11-14']);
  assert.throws(() => validateObservations(textBatch(now, period, [{ id: 'p1', kind: 'direct' }], rows), 'synthetic'), /bounded budget/);
  assert.equal(validateObservations(textBatch(now, period, [{ id: 'p1', kind: 'direct' }], rows.slice(0, 1000)), 'synthetic').messages.length, 1000);
  const threads = Array.from({ length: 51 }, (_, index) => ({ id: `p${index}`, kind: 'direct' }));
  assert.throws(() => validateObservations(textBatch(now, period, threads, threads.map((thread, index): BatchRow =>
    [thread.id, `m${index}`, '2026-11-14'])), 'synthetic'), /bounded budget/);
});

test('one-to-one SMS links only through exact saved-contact phone evidence; group members link without direct activity', () => {
  const snapshot = projectGoogleCSV(bytes('Name,Phone 1 - Value\nAda Saved,+12025550100\nBo Saved,+12025550102\n' +
    'Cy Shared,+12025550103\nDi Shared,+12025550103\n,+12025550104\nEd National,(202) 555-0105\n'), 'synthetic', now);
  const input = textBatch(now, { start: '2026-11-13T00:00:00Z', end: now }, [
    { id: 'ada', kind: 'direct', phones: ['+1 (202) 555-0100', '+12025550100'] },
    { id: 'unknown', kind: 'direct', phones: ['+12025550199'] },
    { id: 'national', kind: 'direct', phones: ['(202) 555-0105'] },
    { id: 'assumedUs', kind: 'direct', phones: ['(202) 555-0102'] },
    { id: 'shared', kind: 'direct', phones: ['+12025550103'] },
    { id: 'mixed', kind: 'direct', phones: ['+12025550100', '+12025550102'] },
    { id: 'unnamed', kind: 'direct', phones: ['+12025550104'] },
    { id: 'uncaptured', kind: 'direct' },
    { id: 'kindless', kind: 'unknown', phones: ['+12025550102'] },
    { id: 'group', kind: 'group', phones: ['+12025550102'] }
  ], ['ada', 'unknown', 'national', 'assumedUs', 'shared', 'mixed', 'unnamed', 'uncaptured', 'kindless', 'group']
    .map((thread, index): BatchRow => [thread, `m=${index}==`, '2026-11-20']));
  Object.assign(input.observedUiMetadata, { groupThreads: [{ threadUiId: 'group', groupName: null, memberNames: ['Bo Saved', 'Ada'] }] });
  const observations = validateObservations(input, 'synthetic');
  assert.deepEqual(observations.threads.find(thread => thread.threadUiId === 'ada').participants,
    [{ key: 'identity:ada-peer', phones: ['+1 (202) 555-0100', '+12025550100'] }], 'only the non-owner member is a participant');
  const model = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC' });
  assert.deepEqual(model.nodes.map(node => [node.label, node.kind, node.platforms, node.lastActivity]),
    [['Ada Saved', 'direct', ['messages'], '2026-11-20'], ['Ed National', 'direct', ['messages'], '2026-11-20'],
      ['Bo Saved', 'direct', ['messages'], '2026-11-20'], ['Ada', 'group', ['messages'], '2026-11-20']],
    'only exact numbers link direct chats; a roster-only person is dated by the group chat');
  assert.ok(observations.messages.every(row => row.messageUiId.includes('=')), 'opaque message UI IDs are accepted');
  assert.match(model.nodes[0].identityNote, /captured participant number matches exactly one saved contact/);
  assert.match(model.nodes[0].lastNote, /latest observed one-to-one text \(inferred day\)/);
  assert.deepEqual(model.chats.map(chat => chat.kind), ['one-to-one', 'text', 'one-to-one', 'one-to-one', 'text', 'text', 'text', 'text', 'text', 'group']);
  assert.deepEqual(model.groups.map(group => group.label), ['Bo Saved and 1 other'], 'group semantics come from group metadata only');
  const html = workspaceHTML({ snapshot, observations, suggestions: [] });
  const graph: ReturnType<typeof connectionData> = JSON.parse(
    html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(graph.nodes.map(node => node.label), ['Ada Saved', 'Ed National', 'Bo Saved', 'Ada']);
  assert.doesNotMatch(JSON.stringify(graph), /555|Cy Shared|Di Shared/, 'unresolved numbers and ambiguous contacts stay hidden');
  assert.match(html, /Rings show how long ago you were last in touch, one-to-one or in any group chat or group email/);
  const withoutParticipants = connectionModel({ observations: { ...observations, threads: undefined }, contacts: snapshot.contacts, timeZone: 'UTC' });
  assert.deepEqual(withoutParticipants.nodes.map(node => [node.label, node.kind]), [['Bo Saved', 'group'], ['Ada', 'group']],
    'legacy saves without participant evidence show roster names but cannot link one-to-one SMS');
  const emailed = projectGoogleCSV(bytes('Name,E-mail 1 - Value,Phone 1 - Value\nAda Saved,ada@example.invalid,+12025550100\n'), 'synthetic', now);
  const gmail = { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial', basis: 'Synthetic' },
    observations: [{ timestamp: '2026-11-18T10:00:00Z', direction: 'sent', from: 'owner@example.invalid', to: ['ada@example.invalid'], cc: [] }] } as GmailSource;
  const joined = connectionModel({ observations, contacts: emailed.contacts, timeZone: 'UTC', gmail });
  assert.deepEqual(joined.nodes.filter(node => node.kind === 'direct').map(node => [node.label, node.platforms]), [['Ada Saved', ['messages', 'gmail']]],
    'texts and emails on the same exact saved contact are one person');
  const selfUnknown = textBatch(now, { start: '2026-11-13T00:00:00Z', end: now },
    [{ id: 'ada', kind: 'direct', phones: ['+12025550100'] }], [['ada', 'm0', '2026-11-20']]);
  delete selfUnknown.manualRun.sources[0].handoff.pages[0].identities[0].isSelf;
  assert.equal(validateObservations(selfUnknown, 'synthetic').threads[0].participants, null, 'unknown owner membership stays unknown');
});

type IncrementalConversation = { id: string; kind?: string; phones?: string[]; messages?: string[]; inbox?: boolean;
  extra?: Record<string, unknown> };
function incrementalBatch(runId: string, asOf: string, batchIndex: number, conversations: IncrementalConversation[]) {
  return { schemaVersion: 1, dataClass: 'private', kind: 'google-messages-incremental-ui-metadata-batch', runId, asOf,
    timeZone: 'UTC', batchIndex, retrievedAt: asOf, sourceRoute: '/web/u/0/conversations',
    selectedScope: 'normal-inbox-only', sourceActionsUsed: 12, stop: null as string | null,
    bodyExtraction: false,
    spamExclusion: { scope: 'normal-inbox-only', knownSpamExcluded: true, unknownSpamStatusNotInferred: true },
    coverage: { completeness: 'partial', exactNativeTimestamps: false, historicalMembershipVerified: false,
      sourceEndVerified: false, snapshotLocalIdsOnly: true },
    conversations: conversations.map(({ id, kind = 'direct', phones = [], messages = [], inbox = true, extra = {} }) => ({
      threadUiId: id, idKind: 'snapshot-local', sourcePath: `/web/u/0/conversations/${id}`, kind, groupName: null as string | null,
      displayedActivityLabel: 'Fixture label', normalInboxObserved: inbox, spamStatus: 'no-explicit-flag-observed-otherwise-unknown',
      observedAt: asOf, historyCoverage: 'currently-rendered-only',
      participantMetadata: phones.map(phone => ({ participantIndex: 0, phone, evidence: 'Fixture details row',
        isSelf: false, selfRoleEvidence: 'Fixture explicitly labels this participant as non-owner' })),
      observations: messages.map(messageUiId => ({ messageUiId, idKind: 'snapshot-local', dateLabel: 'Yesterday',
        clockLabel: '9:41 PM', outgoingAttribute: 'fixture-outgoing', observedAt: asOf, timestampEvidence: 'Fixture label only',
        transport: null as string | null, bodyExtracted: false, unreadAttribute: 'fixture-unread' })),
      ...extra }))
  };
}

test('legacy and incremental Messages snapshots combine as separate sources with explicit account uncertainty', async t => {
  const asOf = '2026-11-30T18:00:00.000Z';
  const legacyInput = textBatch(now, { start: '2026-11-13T00:00:00Z', end: now },
    [{ id: 'p1', kind: 'direct', phones: ['+12025550100'] }], [['p1', 'm1', '2026-11-20']]);
  legacyInput.dataClass = legacyInput.manualRun.dataClass = legacyInput.manualRun.sources[0].handoff.dataClass = 'private';
  legacyInput.manualRun.sources[0].handoff.coverage = { start: '2026-11-13T00:00:00Z', end: now, completeness: 'partial', basis: 'Fixture legacy' };
  const incrementalInput = incrementalBatch('run-a', asOf, 1, [
    { id: 'p1', phones: ['+12025550100'], messages: ['m1'] },
    { id: 'spam', phones: ['+12025550100'], messages: ['m9'], inbox: false }]);
  const legacy = { ...validateObservations(legacyInput, 'private'), inputDigest: 'a' };
  const incremental = { ...validateIncrementalBatch(incrementalInput, 'private'), inputDigest: 'b' };
  assert.deepEqual(mergeObservationBatches([legacy]).messages, legacy.messages, 'legacy-only refreshes are unchanged');
  assert.deepEqual(mergeObservationBatches([incremental]).messages, incremental.messages, 'incremental-only refreshes are unchanged');
  const merged = mergeObservationBatches([incremental, legacy]);
  assert.deepEqual(merged.messages.map(row => [`${row.threadUiId}/${row.messageUiId}`, row.inferredLocalDate,
    row.requestedWindowMembership, row.uiLabels?.dateLabel ?? null, row.uiLabels?.clockLabel ?? null]),
  [['p1@source-1/m1', '2026-11-20', 'inferred-inside', null, null], ['p1@source-2/m1', null, 'unknown', 'Yesterday', '9:41 PM']],
  'matching IDs are never deduplicated across unrelated snapshots and raw labels stay literal');
  assert.deepEqual(merged.sourceGroups.map(group => [group.sourceGroup, group.snapshotFormat, group.accountBinding, group.records]),
    [[1, 'bounded-ui-metadata-observations', 'receipt-bound', 1], [2, 'google-messages-incremental-ui-metadata-batch', 'unrecorded', 1]]);
  assert.deepEqual(merged.batches.map(batch => [batch.inputDigest, batch.file, batch.sourceGroup]),
    [['a', 'messages-1.original.json', 1], ['b', 'messages-2.original.json', 2]]);
  assert.deepEqual(merged.period, legacy.period, 'no calendar window is implied for the incremental capture');
  assert.deepEqual([merged.coverage.start, merged.coverage.end, merged.coverage.completeness], [null, null, 'partial']);
  assert.match(merged.gaps.join(' '), /same Messages account is unknown.*overlap may be counted more than once/);
  assert.match(merged.gaps.join(' '), /1 conversations not observed in the normal inbox were excluded/);
  assert.ok(!JSON.stringify(merged.messages).includes('fixture-unread'));
  const snapshot = projectGoogleCSV(bytes('Name,Phone 1 - Value\nAda Saved,+12025550100\n'), 'synthetic', now);
  assert.deepEqual(connectionModel({ observations: merged, contacts: snapshot.contacts, timeZone: 'UTC' }).nodes.map(node => node.label),
    ['Ada Saved'], 'exact phones link from both sources to the one saved contact');

  const otherZone = { ...validateIncrementalBatch({ ...incrementalInput, timeZone: 'America/New_York' }, 'private'), inputDigest: 'c' };
  assert.throws(() => mergeObservationBatches([legacy, otherZone]), /one Messages account and time zone/);
  const otherAccount = textBatch(now, { start: '2026-11-13T00:00:00Z', end: now }, [{ id: 'p1', kind: 'direct' }], []);
  otherAccount.manualRun.sources[0].account = otherAccount.manualRun.sources[0].handoff.account = otherAccount.observedUiMetadata.account = 'other';
  assert.throws(() => mergeObservationBatches([legacy, incremental,
    { ...validateObservations(otherAccount, 'synthetic'), inputDigest: 'd' }]), /one Messages account/,
  'two receipt-bound accounts never collapse, even beside an unbound snapshot');

  const folder = tempFolder(t, 'mixed-snapshots-'), output = path.join(folder, 'out'), input = path.join(folder, 'contacts.csv');
  fs.mkdirSync(output);
  fs.writeFileSync(input, 'Name,Phone 1 - Value\nAda Saved,+12025550100\n');
  const files = [incrementalInput, legacyInput].map((value, index) => {
    const file = path.join(folder, `snapshot-${index}.json`); fs.writeFileSync(file, JSON.stringify(value)); return file; });
  const result = importContactCSV({ input, output, observationsFile: files, timeZone: 'UTC' });
  const preview = path.join(output, 'preview');
  const report: { observations: { records: number; sourceGroups: { snapshotFormat: string }[] }; sources: { source: string; label: string }[];
    fieldCoverage: { status: string; sources: { source: string; card: string }[] } } =
    JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.equal(report.fieldCoverage.status, 'passed', 'the manifest records the passing critical-field gate');
  assert.deepEqual(report.fieldCoverage.sources.map(row => [row.source, row.card]), [['google-messages', 'text-messages']]);
  assert.deepEqual(fs.readFileSync(path.join(preview, 'messages-1.original.json')), fs.readFileSync(files[1]));
  assert.deepEqual(fs.readFileSync(path.join(preview, 'messages-2.original.json')), fs.readFileSync(files[0]));
  assert.equal(report.observations.records, 2);
  assert.deepEqual(report.observations.sourceGroups.map(group => group.snapshotFormat),
    ['bounded-ui-metadata-observations', 'google-messages-incremental-ui-metadata-batch']);
  assert.equal(report.sources.find(source => source.source === 'text-messages').label, 'Google Messages (2 separate snapshot sources)');
  assert.match(fs.readFileSync(path.join(preview, 'sources.html'), 'utf8'), /same Messages account is unknown/);
  assert.doesNotMatch(fs.readFileSync(path.join(preview, 'activity.html'), 'utf8'), /same Messages account is unknown/);
  assert.match(fs.readFileSync(path.join(preview, 'sources.html'), 'utf8'),
    /id="source-text-messages"[^]*<summary class="ui-disclosure">Technical details<\/summary>[^]*<li>Messages source 1, batch 1: [^]*<li>Messages source 2, batch 1: /,
    'combined independent snapshots keep each source\'s own retrieval time');
  assert.ok(fs.existsSync(result.file));
});

test('incremental UI-metadata batches keep raw labels, deduplicate only within one capture and link only exact phones', async t => {
  const asOf = '2026-11-30T18:00:00.000Z', later = '2026-12-02T18:00:00.000Z';
  const first = incrementalBatch('run-a', asOf, 1, [
    { id: 't=1', phones: ['(202) 555-0105'], messages: ['m=1==', 'm2'] },
    { id: 't2', phones: ['(202) 555-0100'], messages: ['m3'] },
    { id: 'spam', phones: ['(202) 555-0105'], messages: ['m4'], inbox: false },
    { id: 'g1', kind: 'group', phones: ['(202) 555-0105', '+12025550100'], messages: ['m5'],
      extra: { groupName: 'Fixture Circle', memberNames: ['Ed National'] } }]);
  const observations = validateIncrementalBatch(first, 'private');
  assert.deepEqual(observations.messages.map(row => [row.messageUiId, row.temporalPrecision, row.inferredLocalDate,
    row.requestedWindowMembership, row.isOutgoing, row.uiLabels.dateLabel, row.uiLabels.clockLabel, row.uiLabels.outgoingAttribute]),
  [['m=1==', 'unknown', null, 'unknown', null, 'Yesterday', '9:41 PM', 'fixture-outgoing'],
    ['m2', 'unknown', null, 'unknown', null, 'Yesterday', '9:41 PM', 'fixture-outgoing'],
    ['m3', 'unknown', null, 'unknown', null, 'Yesterday', '9:41 PM', 'fixture-outgoing'],
    ['m5', 'unknown', null, 'unknown', null, 'Yesterday', '9:41 PM', 'fixture-outgoing']], 'labels stay literal; spam-scope thread excluded');
  assert.ok(!JSON.stringify(observations).includes('fixture-unread'), 'legacy unread attributes are not projected');
  assert.match(observations.gaps.join(' '), /1 conversations not observed in the normal inbox were excluded/);
  assert.match(observations.gaps.join(' '), /4 observations have no usable displayed calendar day/);
  const snapshot = projectGoogleCSV(bytes('Name,Phone 1 - Value\nAda Saved,+12025550100\nEd National,(202) 555-0105\n'), 'synthetic', now);
  const model = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'UTC' });
  assert.deepEqual(model.nodes.filter(node => node.kind === 'direct').map(node => [node.label, node.lastActivity]),
    [['Ed National', null], ['Ada Saved', null]],
    'exact saved national digits link, and a 10-digit display number matches its saved +1 form');
  assert.deepEqual(model.groups.map(group => group.label), ['Fixture Circle'], 'group phones never create direct people');
  const pages = renderWorkspace({ snapshot, observations, suggestions: [] });
  assert.match(pages.activity, /No dated activity found[^]*About this data[^]*No date range/);
  assert.match(pages.activity, /Date uncertain/);
  assert.equal(JSON.parse(pages.activity.match(/<script id="preview-data" type="application\/json">([\s\S]*?)<\/script>/)[1]).days.length, 0);

  const revisionInput = incrementalBatch('run-a', asOf, 2, [{ id: 't=1', phones: ['(202) 555-0105'], messages: ['m2', 'm6'] }]);
  revisionInput.retrievedAt = revisionInput.conversations[0].observedAt = '2026-11-30T18:05:00.000Z';
  revisionInput.conversations[0].observations.forEach(row => { row.observedAt = '2026-11-30T18:05:00.000Z'; });
  const revision = validateIncrementalBatch(revisionInput, 'private');
  const otherRun = validateIncrementalBatch(incrementalBatch('run-b', later, 1, [
    { id: 't=1', phones: ['(202) 555-0105'], messages: ['m=1=='] }]), 'private');
  const merged = mergeObservationBatches([{ ...otherRun, inputDigest: 'c' }, { ...revision, inputDigest: 'b' },
    { ...observations, inputDigest: 'a' }]);
  assert.deepEqual(merged.batches.map(batch => [batch.inputDigest, batch.added, batch.overlapping, batch.conflicting]),
    [['a', 4, 0, 0], ['b', 1, 1, 0], ['c', 1, 0, 0]], 'a later re-read of an unchanged message is overlap, not conflict');
  assert.deepEqual(merged.messages.map(row => `${row.threadUiId}/${row.messageUiId}`),
    ['t=1@capture-1/m=1==', 't=1@capture-1/m2', 't2@capture-1/m3', 'g1@capture-1/m5', 't=1@capture-1/m6', 't=1@capture-2/m=1=='],
    'IDs repeat only inside one runId + asOf capture');
  assert.deepEqual([merged.period.start, merged.period.end], [later, later], 'no window is implied between captures');
  assert.match(merged.gaps.join(' '), /conversations use snapshot-local IDs from separate captures/);
  const sameRun = mergeObservationBatches([{ ...revision, inputDigest: 'b' }, { ...observations, inputDigest: 'a' }]);
  assert.ok(!sameRun.gaps.some(gap => /separate captures/.test(gap)) && sameRun.messages.length === 5);

  const bad = (change: (value: ReturnType<typeof incrementalBatch>) => void) => {
    const value = incrementalBatch('run-a', asOf, 1, [{ id: 't1', phones: ['(202) 555-0105'], messages: ['m1'] }]);
    change(value);
    return () => validateIncrementalBatch(value, 'private');
  };
  assert.throws(bad(value => { value.bodyExtraction = true as false; }), /envelope/);
  assert.throws(bad(value => { Object.assign(value.conversations[0].observations[0], { body: 'excluded' }); }),
    /prohibited message content or credential fields/);
  assert.throws(bad(value => { Object.assign(value.conversations[0].observations[0], { bodyExtracted: true }); }), /Invalid incremental message/);
  assert.throws(bad(value => { Object.assign(value.coverage, { completeness: 'complete' }); }), /partial/);
  assert.throws(bad(value => { Object.assign(value.spamExclusion, { scope: 'all' }); }), /spam scope/);
  assert.throws(bad(value => { Object.assign(value.conversations[0], { groupName: 'Direct title' }); }), /only for group/);
  assert.throws(bad(value => { Object.assign(value.conversations[0], { threadUiId: 'bad\u0001id' }); }), /control characters/);
  assert.throws(bad(value => { Object.assign(value, { retrievedAt: '2026-11-30T10:00:00-08:00' }); }), /UTC instant/);
  assert.throws(bad(value => { Object.assign(value, { timeZone: 'Not/AZone' }); }), /IANA/);
  assert.throws(bad(value => { Object.assign(value.conversations[0].participantMetadata[0], { phone: '1'.repeat(41) }); }), /40 characters/);
  assert.throws(bad(value => { Object.assign(value.conversations[0], { historySourceEndVerified: true }); }), /source end/);
  assert.throws(bad(value => { value.conversations = Array.from({ length: 51 }, (_, index) => ({ ...value.conversations[0],
    threadUiId: `t${index}` })); }), /conversation budget/);

  const folder = tempFolder(t, 'incremental-batches-'), output = path.join(folder, 'out'), input = path.join(folder, 'contacts.csv');
  fs.mkdirSync(output);
  fs.writeFileSync(input, 'Name,Phone 1 - Value\nEd National,(202) 555-0105\n');
  const files = [first, incrementalBatch('run-a', asOf, 2, [{ id: 't=1', phones: ['(202) 555-0105'], messages: ['m2', 'm6'] }])]
    .map((value, index) => { const file = path.join(folder, `incremental-${index}.json`); fs.writeFileSync(file, JSON.stringify(value)); return file; });
  const result = importContactCSV({ input, output, observationsFile: files, timeZone: 'UTC' });
  const report: { observations: { records: number; directTexts: { linked: number } } } =
    JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));
  assert.deepEqual([report.observations.records, report.observations.directTexts.linked], [5, 1]);
  assert.match(fs.readFileSync(result.file, 'utf8'), /Ed National/);
});

type MuseTextParticipantFixture = { name?: string | null; id?: string | null; phone?: string };
type MuseTextRecordFixture = { reportedChatId: string | null; chatType: 'direct' | 'one_to_one' | 'group';
  reportedLatestSentAt: string | null; participants: MuseTextParticipantFixture[]; chatName?: string; groupName: null;
  nativeEvidenceVerified: false };
type MuseTextImportReport = { observations: unknown; fieldCoverage: { status: string };
  museSources: { file: string; records: number; directWithoutParticipants: number; directWithoutParticipantPhones: number; gaps: string[] }[];
  museTextSharedReadGaps: { start: string; end: string }[] };

const museTextRecord = (reportedChatId: string | null, chatType: MuseTextRecordFixture['chatType'], reportedLatestSentAt: string | null,
  participants: MuseTextParticipantFixture[], chatName?: string): MuseTextRecordFixture =>
  ({ reportedChatId, chatType, reportedLatestSentAt, participants, chatName, groupName: null, nativeEvidenceVerified: false });

const museTextFixture = (records: ReturnType<typeof museTextRecord>[], dataClass = 'synthetic') =>
  ({ schemaVersion: 1, dataClass, kind: 'muse-reported-chat-recency', source: 'text-messages', coverage: 'partial',
    retrievedAt: '2026-12-09T00:00:00Z', requestedPeriod: 'Last 14 days',
    gaps: ['Dates in the fixture gap were not read.'], records });

test('Muse texts import above 100 records, keep offset days and preserve unknown chat coverage', t => {
  const folder = tempFolder(t, 'muse-texts-'), file = path.join(folder, 'texts.json');
  const output = path.join(folder, 'out'), input = path.join(folder, 'contacts.csv');
  fs.mkdirSync(output);
  fs.writeFileSync(input, 'Name,Phone 1 - Value\nAda Fixture,+12025550100\nBo Fixture,+12025550101\n');
  const fixture = museTextFixture([
    museTextRecord(null, 'direct', '2026-12-06T23:30:00-05:00', [{ name: 'Bo Fixture', id: '+12025550100' }]),
    museTextRecord(null, 'group', '2026-12-08', [{ id: '+12025550101' }], 'Fixture Circle'),
    museTextRecord(null, 'direct', '2026-12-07', [{ name: null, id: null }]),
    ...Array.from({ length: 98 }, () => museTextRecord(null, 'direct', null, [{ name: null, id: null }], '12345'))
  ], 'private');
  const original = JSON.stringify(fixture);
  fs.writeFileSync(file, original);
  const result = importContactCSV({ input, output, museFiles: [file], timeZone: 'UTC' });
  const preview = path.dirname(result.file);
  assert.equal(fs.readFileSync(path.join(preview, 'muse-text-messages.original.json'), 'utf8'), original);
  const report: MuseTextImportReport = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.equal(report.observations, null, 'Muse must not produce browser message events');
  const [{ records, directWithoutParticipants, directWithoutParticipantPhones, gaps }] = report.museSources;
  assert.deepEqual([records, directWithoutParticipants, directWithoutParticipantPhones, gaps], [101, 0, 99, fixture.gaps]);
  const sources = fs.readFileSync(path.join(preview, 'sources.html'), 'utf8');
  assert.match(sources, /id="source-text-messages"[^]*Google Messages via Muse/);
  assert.match(sources, /Use the browser[^]*Use Muse on your device/);
  assert.match(sources, /Dates in the fixture gap were not read/);
  const activity = fs.readFileSync(path.join(preview, 'activity.html'), 'utf8');
  assert.match(activity, /<summary class="ui-disclosure">Google Messages activity reported by Muse<\/summary>/);
  assert.match(activity, /Ada Fixture/);
  assert.match(activity, /Fixture Circle/);
  const source = readMuseRecency(file, 'private');
  const snapshot = projectGoogleCSV(fs.readFileSync(input), 'synthetic', fixture.retrievedAt);
  const model = connectionModel({ observations: null, contacts: snapshot.contacts, muse: [source], timeZone: 'UTC' });
  const node = (name: string) => model.nodes.find(person => person.label === name);
  assert.equal(node('Ada Fixture')?.lastActivity, '2026-12-06', 'exact phone wins and the report keeps its Eastern calendar day');
  assert.equal(node('Bo Fixture')?.lastActivity, '2026-12-08', 'a group-only contact still has a last contact day');
  const unlinked = model.chats.filter(chat => chat.kind === 'text' && !chat.members.length);
  assert.equal(unlinked.length, 99);
  assert.deepEqual(unlinked.flatMap(chat => chat.latest ? [chat.latest] : []), ['2026-12-07']);
});

test('a reviewed Muse snapshot needs exactly one current snapshot from its source', t => {
  const folder = tempFolder(t, 'muse-texts-reviewed-'), input = path.join(folder, 'contacts.csv');
  fs.writeFileSync(input, 'Name,Phone 1 - Value\nAda Fixture,+12025550100\n');
  const save = (name: string, day: string) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(museTextFixture([museTextRecord(null, 'direct', day, [{ name: 'Ada Fixture', id: '+12025550100' }])], 'private')));
    return file;
  };
  const output = path.join(folder, 'out');
  fs.mkdirSync(output);
  assert.throws(() => importContactCSV({ input, output, timeZone: 'UTC', museFiles: [save('a.json', '2026-12-06'), save('b.json', '2026-12-07')],
    reviewedMuseFiles: [save('reviewed.json', '2026-12-05')] }), /needs one current snapshot from the same source/);
});

test('Two Muse text reports reconcile the same browser slots without overwriting reviewed members', t => {
  const asOf = '2026-12-07T18:00:00Z';
  const input = incrementalBatch('fixture-run', asOf, 1, [
    { id: 'direct', phones: ['+12025550100'], messages: ['m1'] },
    { id: 'group', kind: 'group', phones: ['+12025550100'], messages: ['m2'],
      extra: { groupName: 'Fixture Circle', memberNames: ['Reviewed Member'] } }
  ]);
  input.conversations.forEach(thread => {
    thread.observations[0].dateLabel = thread.kind === 'group' ? 'Sunday, Dec 6, 2026 \u00b7 9:41\u202fAM' :
      'Tuesday, Dec 1, 2026 \u00b7 9:41\u202fAM';
    thread.observations[0].clockLabel = null;
  });
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const thread = observations.threads.find(thread => thread.sourceThreadUiId === 'group');
  const csvSnapshot = projectGoogleCSV(bytes('Name,Phone 1 - Value\nAda Fixture,+12025550100\nBea Fixture,\nCy Fixture,+12025550102\n'),
    'synthetic', asOf);
  const snapshot = { ...csvSnapshot, contacts: csvSnapshot.contacts.map((contact): ContactSnapshot['contacts'][number] => ({ ...contact, sheet: {
    householdId: null, fields: {}, householdReview: null, householdStatus: 'blank', friendshipTags: []
  } })) };
  const bea = snapshot.contacts.find(contact => contact.displayName === 'Bea Fixture');
  const memberLinks = { sheetNamespace: 'fixture', confirmedAt: asOf,
    bindings: [{ scope: thread.scope, threadUiId: 'group', member: 'member-name:0', memberName: 'Reviewed Member',
      contactId: bea.id, contactSourceKey: bea.sourceKey, contactName: bea.displayName }] };
  const fixture = museTextFixture([
    museTextRecord('other-direct-id', 'one_to_one', '2026-12-05', [{ phone: '(202) 555-0100' }]),
    museTextRecord('other-group-id', 'group', '2026-12-08', [{ phone: '+12025550100' },
      { name: 'Bea Fixture', id: '+12025550101' }], 'Fixture Circle'),
    museTextRecord(null, 'group', '2026-12-09', [{ id: '+12025550100' },
      { name: 'Cy Fixture', id: '+12025550102' }], 'Fixture Circle')
  ]);
  const folder = tempFolder(t, 'muse-text-overlap-');
  const file = path.join(folder, 'texts.json'), second = path.join(folder, 'texts-2.json');
  fs.writeFileSync(file, JSON.stringify(fixture));
  fs.writeFileSync(second, JSON.stringify(museTextFixture([
    museTextRecord(null, 'direct', '2026-12-07', [{ id: '+12025550100' }]),
    museTextRecord(null, 'group', '2026-12-07', [{ id: '+12025550101' }, { id: '+12025550100' }])
  ])));
  const muse = [file, second].map(path => readMuseRecency(path, 'synthetic'));
  const options = { observations, contacts: snapshot.contacts, memberLinks };
  const baseline = connectionModel(options);
  const graph = connectionModel({ ...options, muse });
  assert.deepEqual(graph.textThreadChats, baseline.textThreadChats);
  assert.equal(graph.chats.length, baseline.chats.length + 1, 'a matching title does not replace a reviewed member without a phone');
  const group = graph.chats.find(row => row.id === graph.textThreadChats.get(thread.threadUiId));
  const direct = graph.chats.find(row => row.kind === 'one-to-one');
  assert.deepEqual([direct.latest, direct.latestFromMuse, group.latest, group.label, group.initials],
    ['2026-12-07', true, '2026-12-08', 'Fixture Circle', baseline.chats.find(row => row.kind === 'group').initials]);
  assert.deepEqual(graph.nodes.filter(node => group.members.includes(node.id)).map(node => node.label).sort(),
    ['Ada Fixture', 'Bea Fixture'], 'the reviewed member survives and the conflicting member stays out');
  assert.equal(graph.messagesGroupMembers?.linkedByReview, 1);
  const activity = workspaceActivity({ snapshot, observations, muse, graph, activityGraph: graph, buildAt: fixture.retrievedAt, suggestions: [] });
  assert.equal(activity.groupDates.get(bea.sourceKey)?.[0].day, '2026-12-08');
  assert.equal(activity.activityByContact.get(bea.id)?.days, 0, 'a shared chat does not add direct cadence');
  assert.equal(activity.activityByContact.get(bea.id)?.day, '2026-12-08');
  const ada = snapshot.contacts.find(contact => contact.displayName === 'Ada Fixture');
  assert.deepEqual([activity.activityByContact.get(ada.id)?.day, activity.activityByContact.get(ada.id)?.days],
    ['2026-12-09', 1], 'a newer Muse group day changes last contact but does not erase or add direct cadence');
  const reversed = connectionModel({ ...options, muse: [...muse].reverse() });
  assert.deepEqual(reversed.chats.map(chat => [chat.id, chat.latest, chat.label]), graph.chats.map(chat => [chat.id, chat.latest, chat.label]));
  const [report] = muse;
  const sameDay = report.records.find(record => record.groupName === 'Fixture Circle');
  assert.ok(sameDay);
  for (const [reportedDay, expected] of [['2026-12-06', '2026-12-06'], [null, '2026-12-01']]) {
    const dated = { ...report, records: [{ ...sameDay, reportedLatestSentAt: reportedDay }] };
    const { activityByContact } = workspaceActivity({ snapshot, observations, memberLinks, muse: [dated],
      buildAt: fixture.retrievedAt, suggestions: [] });
    const contact = activityByContact.get(ada.id);
    assert.deepEqual([contact?.day, contact?.days], [expected, 1],
      'Tag honors corroborated group recency on a tie, but an undated Muse row adds no date evidence');
  }
});

test('a name-only Muse direct report does not veto an exact phone match to a browser thread', t => {
  const asOf = '2026-12-07T18:00:00Z', phone = '+12025550100', name = 'Ada Fixture';
  const input = incrementalBatch('fixture-direct-claims', asOf, 1, [{ id: 'direct', phones: [phone], messages: ['m1'] }]);
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const contacts = projectGoogleCSV(bytes(`Name,Phone 1 - Value\n${name},${phone}\n`), 'synthetic', asOf).contacts;
  const folder = tempFolder(t, 'muse-direct-claims-');
  const muse = [[{ id: phone }], [{ name }]].map((participants, index) => {
    const file = path.join(folder, `texts-${index + 1}.json`);
    fs.writeFileSync(file, JSON.stringify(museTextFixture([
      museTextRecord(null, 'direct', index ? '2026-12-08' : '2026-12-07', participants)
    ])));
    return readMuseRecency(file, 'synthetic');
  });
  for (const reports of [muse, [...muse].reverse()]) {
    const graph = connectionModel({ observations, contacts, muse: reports, timeZone: 'UTC',
      buildAt: '2026-12-09T00:00:00Z' });
    const browserId = graph.textThreadChats.get(observations.threads[0].threadUiId);
    const browser = graph.chats.find(chat => chat.id === browserId);
    assert.deepEqual([browser?.latest, browser?.latestFromMuse, graph.chats.length], ['2026-12-07', true, 2]);
    assert.ok(graph.chats.some(chat => chat.id !== browserId && chat.latest === '2026-12-08'));
  }
});

test('a Muse phone does not turn ambiguous or name-only browser history into exact direct activity', t => {
  const asOf = '2026-12-07T18:00:00Z', phone = '+12025550100', name = 'Ada Fixture';
  const snapshot = projectGoogleCSV(bytes(`Name,Phone 1 - Value\n${name},${phone}\nBea Fixture,+12025550101\n`),
    'synthetic', asOf);
  const file = path.join(tempFolder(t, 'muse-direct-attribution-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'direct', '2026-12-08', [{ name, id: phone }])
  ])));
  const muse = [readMuseRecency(file, 'synthetic')];
  for (const phones of [[], [phone, '+12025550101']]) {
    const input = incrementalBatch('fixture-direct-attribution', asOf, 1, [
      { id: 'direct', phones, messages: ['m1'], extra: { conversationName: name } }
    ]);
    const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
    const options = { observations, contacts: snapshot.contacts, muse, timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z' };
    const activityGraph = connectionModel({ ...options, exactIdentitiesOnly: true });
    const [thread] = observations.threads;
    const browser = activityGraph.textThreadChats?.get(thread.threadUiId);
    const reported = activityGraph.chats.find(chat => chat.includesMuseTexts);
    assert.ok(browser && reported);
    const [ada] = snapshot.contacts;
    assert.notEqual(reported.id, browser);
    assert.equal(activityGraph.exactContactKeysByChat?.has(browser), false);
    assert.equal(activityGraph.exactContactKeysByChat?.get(reported.id), ada.sourceKey);
    const activity = workspaceActivity({ ...options, snapshot, activityGraph, suggestions: [] });
    assert.equal(activity.directIndex.contactsByChat.has(browser), false);
    const person = activity.reachOut.candidates.flatMap(candidate => candidate.members).find(member => member.id === ada.sourceKey);
    assert.deepEqual(person?.direct.map(row => row.day), ['2026-12-08']);
    assert.deepEqual(person?.samples, []);
  }
});

test('a Muse name that conflicts with its exact phone does not claim the named browser thread', t => {
  const asOf = '2026-12-07T18:00:00Z', phone = '+12025550100';
  const input = incrementalBatch('fixture-direct-conflict', asOf, 1, [
    { id: 'name-only', messages: ['m1'], extra: { conversationName: 'Bea Fixture' } }
  ]);
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const contacts = projectGoogleCSV(bytes(`Name,Phone 1 - Value\nAda Fixture,${phone}\nBea Fixture,\n`),
    'synthetic', asOf).contacts;
  const file = path.join(tempFolder(t, 'muse-direct-conflict-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'direct', '2026-12-08', [{ name: 'Bea Fixture', id: phone }])
  ])));
  const options = { observations, contacts, timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z' };
  const baseline = connectionModel(options);
  const graph = connectionModel({ ...options, muse: [readMuseRecency(file, 'synthetic')] });
  const browserId = graph.textThreadChats.get(observations.threads[0].threadUiId);
  assert.equal(graph.chats.find(chat => chat.id === browserId)?.latest, baseline.chats.find(chat => chat.id === browserId)?.latest);
  const reported = graph.chats.find(chat => chat.id !== browserId);
  assert.equal(reported?.latest, '2026-12-08');
  assert.deepEqual(graph.nodes.find(node => node.label === 'Ada Fixture')?.chats, [reported?.id]);
});

test('a named Muse short code does not match a browser conversation or Sheet contact', t => {
  const asOf = '2026-12-07T18:00:00Z', name = 'Ada Fixture';
  const input = incrementalBatch('fixture-short-code', asOf, 1, [
    { id: 'human', messages: ['m1'], extra: { conversationName: name } }
  ]);
  input.conversations[0].observations[0].dateLabel = 'Sunday, Dec 6, 2026';
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const csvSnapshot = projectGoogleCSV(bytes(`Name\n${name}\n`), 'synthetic', asOf);
  const snapshot = { ...csvSnapshot, contacts: csvSnapshot.contacts.map((contact): ContactSnapshot['contacts'][number] => ({
    ...contact, sheet: { householdId: null, fields: {}, householdReview: null, householdStatus: 'blank', friendshipTags: [] }
  })) };
  const file = path.join(tempFolder(t, 'muse-short-code-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'direct', '2026-12-08', [{ name, id: '12345' }])
  ])));
  const muse = [readMuseRecency(file, 'synthetic')];
  const graph = connectionModel({ observations, contacts: snapshot.contacts, muse,
    timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z' });
  const browserId = graph.textThreadChats.get(observations.threads[0].threadUiId);
  const browser = graph.chats.find(chat => chat.id === browserId);
  const reported = graph.chats.find(chat => chat.id !== browserId);
  assert.deepEqual([browser?.latest, browser?.includesMuseTexts], ['2026-12-06', undefined]);
  assert.deepEqual([reported?.label, reported?.latest, reported?.unattributed], [name, '2026-12-08', true]);
  const person = graph.nodes.find(node => node.sheetContactKey === snapshot.contacts[0].sourceKey);
  assert.deepEqual(person?.chats, [browserId]);
  assert.equal(person?.lastActivity, '2026-12-06');
  const coverage = fieldCoverage({ snapshot, observations, graphMuse: muse, museCount: 1,
    gmail: null, gmailNames: null, selfLinks: null }, graph);
  assert.equal(coverage.status, 'passed', JSON.stringify(coverage));
  const fields = coverage.sources.find(source => source.source === 'muse-text-messages')?.fields;
  assert.equal(fields?.personName.chart.present, 1);
  assert.equal(fields?.chatParticipants.chart.present, 1);
});

test('conflicting Muse labels stay visible without linking an unsaved number by name', t => {
  const asOf = '2026-12-09T00:00:00Z', phone = '+12025550100';
  const names = ['Ada Fixture', 'Bea Fixture'];
  const folder = tempFolder(t, 'muse-conflicting-labels-');
  const muse = names.map((name, index) => {
    const file = path.join(folder, `texts-${index}.json`);
    fs.writeFileSync(file, JSON.stringify(museTextFixture([
      museTextRecord(null, 'direct', index ? '2026-12-08' : '2026-12-07', [{ name, id: phone }])
    ])));
    return readMuseRecency(file, 'synthetic');
  });
  const csvSnapshot = projectGoogleCSV(bytes(`Name\n${names.join('\n')}\n`), 'synthetic', asOf);
  const snapshot = { ...csvSnapshot, contacts: csvSnapshot.contacts.map((contact): ContactSnapshot['contacts'][number] => ({
    ...contact, sheet: { householdId: null, fields: {}, householdReview: null, householdStatus: 'blank', friendshipTags: [] }
  })) };
  const graph = connectionModel({ observations: null, contacts: snapshot.contacts, muse, timeZone: 'UTC', buildAt: asOf });
  const [chat] = graph.chats;
  assert.equal(graph.chats.length, 1);
  assert.deepEqual([chat.latest, chat.unattributed, chat.members.length], ['2026-12-08', true, 1]);
  assert.deepEqual(chat.reportedTextNames, names.map(name => [chat.members[0], name]));
  assert.equal(graph.nodes.find(node => node.id === chat.members[0])?.sheetContactKey, undefined);
  const coverage = fieldCoverage({ snapshot, observations: null, graphMuse: muse, museCount: 2,
    gmail: null, gmailNames: null, selfLinks: null }, graph);
  const namesField = coverage.sources.find(source => source.source === 'muse-text-messages')?.fields.personName;
  assert.deepEqual([namesField?.raw.present, namesField?.chart.present, namesField?.lost], [2, 2, 0]);
});

test('Activity retains a browser list day when Muse supplies a newer month', t => {
  const asOf = '2026-12-07T18:00:00Z', phone = '+12025550100';
  const input = incrementalBatch('fixture-browser-list', asOf, 1, [
    { id: 'list-date-only', phones: [phone], extra: { displayedActivityLabel: 'Nov 14, 2026' } }
  ]);
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const snapshot = projectGoogleCSV(bytes(`Name,Phone 1 - Value\nAda Fixture,${phone}\n`), 'synthetic', asOf);
  const file = path.join(tempFolder(t, 'muse-list-date-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'direct', '2026-12-08T14:00:00-05:00', [{ id: phone }])
  ])));
  const { graph, activityData } = workspaceActivity({ snapshot, observations, muse: [readMuseRecency(file, 'synthetic')],
    timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z', suggestions: [] });
  assert.equal(graph.chats.length, 1);
  assert.deepEqual(activityData.filter(row => row.platform === 'messages').map(row => [row.day, row.at]),
    [['2026-12-08', '2026-12-08T14:00:00-05:00'], ['2026-11-14', null]]);
});

test('a conflicting unsaved Muse number does not break an existing browser name link', t => {
  const asOf = '2026-12-07T18:00:00Z', name = 'Ada Fixture';
  const input = incrementalBatch('fixture-direct-unknown-number', asOf, 1, [
    { id: 'name-only', messages: ['m1'], extra: { conversationName: name } }
  ]);
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const contacts: SavedContact[] = [{ sourceKey: 'ada', displayName: name, sheet: { householdId: null },
    addresses: [{ type: 'phone', value: '+12025550100' }] }];
  const file = path.join(tempFolder(t, 'muse-direct-unknown-number-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'direct', '2026-12-08', [{ name, id: '+12025550101' }])
  ])));
  const options = { observations, contacts, timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z' };
  const baseline = connectionModel(options);
  const graph = connectionModel({ ...options, muse: [readMuseRecency(file, 'synthetic')] });
  const browserId = graph.textThreadChats.get(observations.threads[0].threadUiId);
  assert.deepEqual(baseline.nodes.find(node => node.sheetContactKey === 'ada')?.nameMatchedChats, [browserId]);
  const saved = graph.nodes.find(node => node.sheetContactKey === contacts[0].sourceKey);
  assert.deepEqual(saved?.nameMatchedChats, [browserId]);
  assert.deepEqual(saved?.chats, [browserId]);
  assert.equal(graph.chats.find(chat => chat.id === browserId)?.latestFromMuse, undefined);
  assert.equal(graph.chats.find(chat => chat.id !== browserId)?.latest, '2026-12-08');
});

test('Muse text groups with different known rosters do not merge by title', t => {
  const asOf = '2026-12-07T18:00:00Z', title = 'Fixture Circle';
  const phones = ['+12025550100', '+12025550101', '+12025550102'];
  const input = incrementalBatch('fixture-rosters', asOf, 1, [{ id: 'group', kind: 'group', messages: ['m1'], extra: {
    groupName: title,
    participantMetadata: phones.slice(0, 2).map((phone, participantIndex) => ({ participantIndex, phone,
      evidence: 'Fixture details row', isSelf: false, selfRoleEvidence: 'Fixture non-owner' }))
  } }]);
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const contacts = projectGoogleCSV(bytes(`Name,Phone 1 - Value\nAda Fixture,${phones[0]}\nBea Fixture,${phones[1]}\nCy Fixture,${phones[2]}\n`),
    'synthetic', asOf).contacts;
  const file = path.join(tempFolder(t, 'muse-rosters-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'group', '2026-12-08', [{ id: phones[0] }, { id: phones[2] }], title),
    museTextRecord(null, 'group', '2026-12-07', [{ id: phones[0] }, { id: phones[1] }])
  ])));
  const graph = connectionModel({ observations, contacts, muse: [readMuseRecency(file, 'synthetic')], timeZone: 'UTC',
    buildAt: '2026-12-09T00:00:00Z' });
  const browserId = graph.textThreadChats.get(observations.threads[0].threadUiId);
  const group = (id: string) => graph.chats.find(chat => chat.id === id);
  const person = (name: string) => graph.nodes.find(node => node.label === name);
  assert.equal(graph.chats.length, 2, 'the unnamed exact roster merges; the conflicting titled roster stays separate');
  assert.equal(group(browserId)?.latest, '2026-12-07');
  assert.equal(person('Bea Fixture')?.lastActivity, '2026-12-07');
  assert.deepEqual(person('Cy Fixture')?.chats, [graph.chats.find(chat => chat.id !== browserId)?.id]);
});

test('an unnamed browser group becomes visible when an exact Muse roster supplies names', t => {
  const asOf = '2026-12-07T18:00:00Z', phones = ['+12025550100', '+12025550101'];
  const names = ['Ada Fixture', 'Bea Fixture'];
  const input = incrementalBatch('fixture-unnamed-roster', asOf, 1, [{ id: 'group', kind: 'group', messages: ['m1'],
    extra: { participantMetadata: phones.map((phone, participantIndex) => ({ participantIndex, phone,
      evidence: 'Fixture details row', isSelf: false, selfRoleEvidence: 'Fixture non-owner' })) } }]);
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const file = path.join(tempFolder(t, 'muse-unnamed-roster-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'group', '2026-12-08', phones.map((id, index) => ({ id, name: names[index] })))
  ])));
  const options = { observations, timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z' };
  assert.equal(connectionModel(options).groups.length, 0, 'the unnamed browser roster alone is unresolved');
  const graph = connectionModel({ ...options, muse: [readMuseRecency(file, 'synthetic')] });
  const browserId = graph.textThreadChats.get(observations.threads[0].threadUiId);
  assert.equal(graph.chats.length, 1);
  assert.equal(graph.chats[0].id, browserId);
  assert.equal(graph.chats[0].label, names.join(', '));
  assert.equal(graph.groups[0]?.lastActivity, '2026-12-08');
});

test('a Muse title on an untitled browser group survives Sheet name resolution of its members', t => {
  const asOf = '2026-12-07T18:00:00Z', phones = ['+12025550100', '+12025550101'];
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(incrementalBatch('fixture-untitled', asOf, 1, [
    { id: 'group', kind: 'group', messages: ['m1'], extra: { participantMetadata: phones.map((phone, participantIndex) =>
      ({ participantIndex, phone, displayName: ['Ada Fixture', 'Sky Frost'][participantIndex],
        evidence: 'Fixture details row', isSelf: false, selfRoleEvidence: 'Fixture non-owner' })) } }
  ]), 'private'), inputDigest: 'fixture' }]);
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: asOf, asOf,
    tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
      'Postal addresses', 'Source CSV rows', 'Household (review)'],
    ['a', 'Ada Fixture', [], [], [{ label: 'Mobile', value: phones[0] }], [], [], ''],
    ['b', 'Riley Holt', [{ Name: 'Sky Frost' }], [], [], [], [], '']] }] })), 'synthetic', asOf);
  const file = path.join(tempFolder(t, 'muse-untitled-browser-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'group', '2026-12-08', phones.map((id, index) => ({ id, name: ['Ada Fixture', 'Sky Frost'][index] })), 'Phone Circle')])));
  const graph = connectionModel({ contacts: snapshot.contacts, timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z',
    observations, muse: [readMuseRecency(file, 'synthetic')] });
  assert.equal(graph.chats.length, 1);
  assert.equal(graph.chats[0].label, 'Phone Circle', 'resolving a member to its Sheet name keeps the reported title');
  assert.ok(graph.nodes.some(node => node.label === 'Riley Holt'), 'the saved alias still resolves the member');
});

test('Muse text groups with unique phone rosters reconcile across renames without losing titles', t => {
  const asOf = '2026-12-07T18:00:00Z', phones = ['+12025550100', '+12025550101'];
  const participants = phones.map(id => ({ id }));
  const conversations: IncrementalConversation[] = [{ id: 'group', kind: 'group', messages: ['m1'], extra: {
    groupName: 'Browser Circle',
    participantMetadata: phones.map((phone, participantIndex) => ({ participantIndex, phone,
      evidence: 'Fixture details row', isSelf: false, selfRoleEvidence: 'Fixture non-owner' }))
  } }];
  const readBrowser = (rows: IncrementalConversation[]) => mergeObservationBatches([
    { ...validateIncrementalBatch(incrementalBatch('fixture-renames', asOf, 1, rows), 'private'), inputDigest: 'fixture' }
  ]);
  const observations = readBrowser(conversations);
  const snapshot = projectGoogleCSV(bytes(`Name,Phone 1 - Value\nAda Fixture,${phones[0]}\nBea Fixture,${phones[1]}\n`),
    'synthetic', asOf);
  const folder = tempFolder(t, 'muse-renamed-roster-');
  const muse = ['Phone Circle', 'Renamed Circle'].map((name, index) => {
    const file = path.join(folder, `texts-${index + 1}.json`);
    fs.writeFileSync(file, JSON.stringify(museTextFixture([
      museTextRecord(null, 'group', index ? '2026-12-08' : '2026-12-07', participants, name)
    ])));
    return readMuseRecency(file, 'synthetic');
  });
  const options = { contacts: snapshot.contacts, timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z' };
  assert.equal(connectionModel({ ...options, observations: null, muse }).chats.length, 1, 'a rename does not split a phone-only roster');
  const graph = connectionModel({ ...options, observations, muse: [...muse].reverse() });
  const [chat] = graph.chats;
  assert.equal(graph.chats.length, 1);
  assert.equal(graph.textThreadChats.get(observations.threads[0].threadUiId), chat.id);
  assert.equal(chat.label, 'Browser Circle');
  assert.deepEqual(chat.otherGroupNames, ['Phone Circle', 'Renamed Circle']);
  assert.equal(chat.latest, '2026-12-08');
  assert.deepEqual(graph.nodes.filter(node => chat.members.includes(node.id)).map(node => node.lastActivity),
    ['2026-12-08', '2026-12-08']);
  const coverage = fieldCoverage({ snapshot, observations, graphMuse: muse, museCount: 2,
    gmail: null, gmailNames: null, selfLinks: null }, graph);
  assert.equal(coverage.status, 'passed');
  assert.equal(coverage.sources.find(source => source.source === 'muse-text-messages')?.fields.groupName.chart.present, 2);

  const sameDevice = [{ ...muse[0], records: muse.flatMap(report => report.records) }];
  assert.equal(connectionModel({ ...options, observations, muse: sameDevice }).chats.length, 3,
    'two reports of the roster on one device do not claim the browser chat');
  const ambiguous = readBrowser([...conversations, { ...conversations[0], id: 'second', messages: ['m2'] }]);
  assert.equal(connectionModel({ ...options, observations: ambiguous, muse }).chats.length, 3,
    'an exact roster cannot choose between two browser chats');
  const raw = incrementalBatch('fixture-roster-count', asOf, 1, conversations);
  raw.conversations[0].participantMetadata.push({ participantIndex: 2, phone: '+12025550102',
    isSelf: true, selfRoleEvidence: 'Fixture owner role', evidence: 'Fixture details row' });
  for (const detailsCount of [3, 4]) {
    const batch = { ...raw, conversations: [{ ...raw.conversations[0], detailsParticipantCount: detailsCount }] };
    const counted = mergeObservationBatches([{ ...validateIncrementalBatch(batch, 'private'), inputDigest: 'fixture' }]);
    const { chats } = connectionModel({ ...options, observations: counted, muse });
    assert.equal(chats.length, detailsCount === 3 ? 1 : 2,
      'the Details count includes captured owner slots; a missing peer prevents an exact match');
  }
});

test('a same-title Muse group cannot exceed the browser Details participant count', t => {
  const asOf = '2026-12-07T18:00:00Z', title = 'Fixture Circle';
  const input = incrementalBatch('fixture-title-count', asOf, 1, [{ id: 'group', kind: 'group', messages: ['m1'], extra: {
    groupName: title, detailsParticipantCount: 4, participantMetadata: [
      { participantIndex: 0, phone: '+12025550100', isSelf: false, selfRoleEvidence: 'Fixture peer', evidence: 'Details' },
      { participantIndex: 1, displayName: 'Bea Fixture', isSelf: false, selfRoleEvidence: 'Fixture peer', evidence: 'Details' },
      { participantIndex: 2, phone: '+12025550109', isSelf: true, selfRoleEvidence: 'Fixture owner', evidence: 'Details' }
    ]
  } }]);
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const options = { observations, timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z' };
  const file = path.join(tempFolder(t, 'muse-same-title-count-'), 'texts.json');
  const participants = [{ id: '+12025550100' }, { id: '+12025550101', name: 'Bea Fixture' },
    { id: '+12025550102' }, { id: '+12025550103' }];
  const baseline = connectionModel(options);
  for (const size of [3, 4]) {
    fs.writeFileSync(file, JSON.stringify(museTextFixture([
      museTextRecord(null, 'group', '2026-12-08', participants.slice(0, size), title)
    ])));
    const graph = connectionModel({ ...options, muse: [readMuseRecency(file, 'synthetic')] });
    const browserId = graph.textThreadChats.get(observations.threads[0].threadUiId);
    assert.equal(graph.chats.length, size === 3 ? 1 : 2);
    const chat = graph.chats.find(chat => chat.id === browserId);
    assert.equal(chat?.latest, size === 3 ? '2026-12-08' : baseline.chats[0].latest);
    if (size === 3) assert.deepEqual([chat?.members.length, chat?.unlinkedMembers], [3, 0]);
  }
});

test('a complete browser group without a Details total counts an anonymous slot only once', t => {
  const asOf = '2026-12-07T18:00:00Z', title = 'Fixture Circle';
  const phones = ['+12025550100', '+12025550101'];
  const { contacts } = projectGoogleCSV(bytes(`Name,Phone 1 - Value\nAda Fixture,${phones[0]}\nBea Fixture,${phones[1]}\n`),
    'synthetic', asOf);
  const file = path.join(tempFolder(t, 'muse-anonymous-slot-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'group', '2026-12-08', phones.map(id => ({ id })), title)
  ])));
  const muse = [readMuseRecency(file, 'synthetic')];
  for (const isSelf of [false, null]) {
    const input = incrementalBatch('fixture-anonymous-slot', asOf, 1, [{ id: 'group', kind: 'group', messages: ['m1'], extra: {
      groupName: title, participantMetadata: [
        { participantIndex: 0, phone: phones[0], isSelf: false, selfRoleEvidence: 'Fixture peer', evidence: 'Details' },
        { participantIndex: 1, isSelf, selfRoleEvidence: 'Fixture anonymous row', evidence: 'Details' }
      ]
    } }]);
    const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
    const { chats } = connectionModel({ observations, contacts, muse, timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z' });
    assert.equal(chats.length, 1);
    assert.deepEqual([chats[0].members.length, chats[0].unlinkedMembers], [2, isSelf === false ? 0 : null]);
  }
});

test('anonymous Muse group slots stay uncertain and retained reports reconcile a later identification', t => {
  const asOf = '2026-12-07T18:00:00Z', title = 'Fixture Circle', phone = '+12025550100';
  const folder = tempFolder(t, 'muse-partial-roster-');
  const unknown: MuseTextParticipantFixture = { name: null, id: null };
  const report = (device: string, participants: MuseTextParticipantFixture[], day = '2026-12-08') => {
    const file = path.join(folder, `${device}.json`);
    fs.writeFileSync(file, JSON.stringify(museTextFixture([
      museTextRecord(null, 'group', day, participants, title)
    ])));
    return readMuseRecency(file, 'synthetic');
  };
  const partial = report('phone-1', [{ id: phone }, unknown]);
  const identified = report('phone-2', [{ id: phone }, { id: '+12025550101' }], '2026-12-09');
  const conflicting = report('phone-3', [{ id: phone }, { id: '+12025550102' }], '2026-12-09');
  const overfull = report('overfull', [{ id: phone }, unknown, unknown]);
  const options = { muse: [partial], timeZone: 'UTC', buildAt: '2026-12-10T00:00:00Z' };
  const alone = connectionModel({ ...options, observations: null }).chats;
  assert.equal(alone.length, 1);
  assert.deepEqual(groupMemberCount(alone[0]), { text: '1+', wording: 'At least 1 member' });
  for (const isSelf of [false, null]) {
    const input = incrementalBatch('fixture-partial-roster', asOf, 1, [{ id: 'group', kind: 'group', messages: ['m1'], extra: {
      groupName: title, detailsParticipantCount: 2, participantMetadata: [
        { participantIndex: 0, phone, isSelf: false, selfRoleEvidence: 'Fixture peer', evidence: 'Details' },
        { participantIndex: 1, isSelf, selfRoleEvidence: 'Fixture anonymous row', evidence: 'Details' }
      ]
    } }]);
    const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
    const { chats } = connectionModel({ ...options, observations });
    assert.equal(chats.length, 1);
    assert.equal(chats[0].latest, '2026-12-08');
    assert.equal(groupMemberCount(chats[0]).text, isSelf === false ? '2' : '1+');
    for (const muse of [[partial, identified], [identified, partial]]) {
      const combined = connectionModel({ ...options, observations, muse }).chats;
      assert.equal(combined.length, 1);
      assert.equal(combined[0].latest, '2026-12-09');
      assert.equal(combined[0].members.length, 2);
      if (isSelf === false) assert.equal(groupMemberCount(combined[0]).text, '2');
    }
    assert.equal(connectionModel({ ...options, observations, muse: [partial, identified, conflicting] }).chats.length, 4);
    assert.equal(connectionModel({ ...options, observations, muse: [overfull] }).chats.length, 2);
    if (isSelf === false) {
      // Partial daily saves of one stable thread must not hide a member only the complete report identifies.
      const daily = (day: string) => {
        const file = path.join(folder, `daily-${day}.json`);
        fs.writeFileSync(file, JSON.stringify({ ...museTextFixture([museTextRecord('777', 'group', day, [{ id: phone }, unknown], title)]),
          retrievedAt: `${day}T23:00:00Z` }));
        return readMuseRecency(file, 'synthetic');
      };
      const saves = mergeNativeMeta([daily('2026-12-07'), daily('2026-12-08')], []).graph;
      for (const muse of [[identified, ...saves], [...saves, identified]]) {
        const combined = connectionModel({ ...options, observations, muse }).chats;
        assert.equal(combined.length, 1);
        assert.deepEqual(combined[0].members.length, 2);
      }
    }
  }
});

test('one numbered peer alone does not identify a Muse group across phones', t => {
  const folder = tempFolder(t, 'muse-single-peer-');
  const muse = ['Fixture Circle A', 'Fixture Circle B'].map((title, index) => {
    const file = path.join(folder, `texts-${index + 1}.json`);
    fs.writeFileSync(file, JSON.stringify(museTextFixture([
      museTextRecord(null, 'group', index ? '2026-12-08' : '2026-12-07', [{ id: '+12025550100' }], title)
    ])));
    return readMuseRecency(file, 'synthetic');
  });
  const options: Parameters<typeof connectionModel>[0] = {
    observations: null, timeZone: 'UTC', buildAt: '2026-12-09T00:00:00Z'
  };
  const { chats } = connectionModel({ ...options, muse });
  assert.deepEqual(chats.map(chat => [chat.kind, chat.label, chat.latest]), [
    ['group', 'Fixture Circle A', '2026-12-07'], ['group', 'Fixture Circle B', '2026-12-08']
  ]);
  const [first, second] = muse;
  const matchingTitle = { ...second, records: [{ ...second.records[0],
    groupName: first.records[0].groupName, chatName: first.records[0].chatName }] };
  assert.deepEqual(connectionModel({ ...options, muse: [first, matchingTitle] }).chats.map(chat => [chat.kind, chat.latest]),
    [['group', '2026-12-08']]);
  const input = incrementalBatch('fixture-single-browser-peer', '2026-12-07T18:00:00Z', 1, [
    { id: 'single-peer', kind: 'group', phones: ['+12025550100'], extra: { groupName: 'Fixture Circle B', detailsParticipantCount: 1 } }
  ]);
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const withBrowser = connectionModel({ ...options, observations, muse });
  assert.equal(withBrowser.chats.length, 2);
  const browserId = withBrowser.textThreadChats.get(observations.threads[0].threadUiId);
  assert.deepEqual(withBrowser.chats.map(chat => [chat.id === browserId, chat.label, chat.latest]), [
    [true, 'Fixture Circle B', '2026-12-08'], [false, 'Fixture Circle A', '2026-12-07']
  ]);
});

test('a later Muse text report cannot hide eligible browser or phone group activity', t => {
  const buildAt = '2026-12-07T22:40:00Z', phones = ['+12025550100', '+12025550101'];
  const input = incrementalBatch('fixture-cutoff', '2026-12-07T18:00:00Z', 1, [{
    id: 'group', kind: 'group', messages: ['m1'], extra: { groupName: 'Fixture Circle',
      participantMetadata: phones.map((phone, participantIndex) => ({ participantIndex, phone,
        evidence: 'Fixture details row', isSelf: false, selfRoleEvidence: 'Fixture non-owner' })) }
  }]);
  input.conversations[0].observations[0].dateLabel = 'Sunday, Dec 6, 2026 \u00b7 9:41\u202fAM';
  input.conversations[0].observations[0].clockLabel = null;
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'fixture' }]);
  const snapshot = projectGoogleCSV(bytes(`Name,Phone 1 - Value\nAda Fixture,${phones[0]}\nBea Fixture,${phones[1]}\n`), 'synthetic', buildAt);
  const folder = tempFolder(t, 'muse-text-cutoff-');
  const [future, eligible, laterDay] = ['2026-12-08T00:45:00+02:00', '2026-12-08T00:15:00+02:00', '2026-12-09'];
  const [afterBuild, beforeBuild, dayAfterBuild] = [future, eligible, laterDay].map((at, index) => {
    const file = path.join(folder, `texts-${index + 1}.json`);
    fs.writeFileSync(file, JSON.stringify(museTextFixture([
      museTextRecord(null, 'group', at, phones.map(id => ({ id })), 'Fixture Circle')
    ])));
    return readMuseRecency(file, 'synthetic');
  });
  for (const [muse, latest, latestAt] of [
    [[afterBuild, dayAfterBuild], '2026-12-06', undefined],
    [[afterBuild, beforeBuild], '2026-12-08', eligible]
  ] as const) {
    const activity = workspaceActivity({ snapshot, observations, muse: [...muse], timeZone: 'UTC', buildAt, suggestions: [] });
    const { graph } = activity, [chat] = graph.chats;
    assert.equal(graph.chats.length, 1);
    assert.deepEqual([chat.latest, chat.latestMuseAt, chat.museTextDate], [latest, latestAt, latestAt]);
    assert.deepEqual(graph.nodes.filter(node => chat.members.includes(node.id)).map(node => node.lastActivity), [latest, latest]);
    assert.equal(activity.groupDates.get(snapshot.contacts[0].sourceKey)?.[0].day, latest);
    const coverage = fieldCoverage({ snapshot, observations, graphMuse: muse, museCount: muse.length,
      gmail: null, gmailNames: null, selfLinks: null }, graph);
    assert.equal(coverage.status, 'passed');
    const dates = coverage.sources.find(source => source.source === 'muse-text-messages')?.fields.chatDate;
    assert.deepEqual([dates?.raw.present, dates?.chart.present, dates?.excludedAfterBuild, dates?.lost],
      latestAt ? [2, 1, 1, 0] : [2, 0, 2, 0]);
  }
});

test('two phone reports order eligible instants before comparing a day-only report', t => {
  const buildAt = '2026-12-09T00:00:00Z', phone = '+12025550100';
  const snapshot = projectGoogleCSV(bytes(`Name,Phone 1 - Value\nAda Fixture,${phone}\n`), 'synthetic', buildAt);
  const folder = tempFolder(t, 'muse-cross-offset-');
  const newestInstant = '2026-12-07T22:30:00Z';
  const reports = ['2026-12-08T00:15:00+02:00', newestInstant, '2026-12-08', '2026-12-09T00:05:00Z'].map((at, index) => {
    const file = path.join(folder, `texts-${index + 1}.json`);
    fs.writeFileSync(file, JSON.stringify({ ...museTextFixture([
      museTextRecord(null, 'direct', at, [{ id: phone }])
    ]), retrievedAt: '2026-12-09T01:00:00Z' }));
    return readMuseRecency(file, 'synthetic');
  });
  const [offset, precise, dayOnly, future] = reports;
  for (const [muse, date] of [
    [[offset, precise], newestInstant], [[precise, offset], newestInstant],
    [[dayOnly, offset, precise, future], '2026-12-08'], [[future, precise, offset, dayOnly], '2026-12-08']
  ] as const) {
    const { graph, reachOut } = workspaceActivity({ snapshot, observations: null, muse: [...muse], timeZone: 'UTC',
      buildAt, suggestions: [] });
    const day = date.slice(0, 10);
    assert.deepEqual(graph.chats.map(chat => [chat.latest, chat.latestMuseAt, chat.museTextDate]),
      [[day, date.length > 10 ? date : undefined, date]]);
    const person = reachOut.candidates.flatMap(candidate => candidate.members).find(member => member.id === snapshot.contacts[0].sourceKey);
    assert.deepEqual(person?.direct.map(row => row.day), [day]);
    const coverage = fieldCoverage({ snapshot, observations: null, graphMuse: muse, museCount: muse.length,
      gmail: null, gmailNames: null, selfLinks: null }, graph);
    assert.equal(coverage.latestActivity.status, 'passed');
    const [chat] = graph.chats;
    const stale = fieldCoverage({ snapshot, observations: null, graphMuse: muse, museCount: muse.length,
      gmail: null, gmailNames: null, selfLinks: null }, { ...graph, chats: [{ ...chat, museTextDate: '2026-12-08T00:15:00+02:00' }] });
    assert.equal(stale.latestActivity.status, 'failed');
  }
});

test('Muse text instants keep the source day across build zones and link phone-only CSV contacts', t => {
  const buildAt = '2026-12-07T22:40:00Z', at = '2026-12-08T00:15:00+02:00', day = '2026-12-08';
  const snapshot = projectGoogleCSV(bytes('Name,Phone 1 - Value\nAda Fixture,+12025550100\nBea Fixture,+12025550101\nCy Fixture,+12025550102\n'),
    'synthetic', buildAt);
  const file = path.join(tempFolder(t, 'muse-offset-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([
    museTextRecord(null, 'direct', at, [{ id: '+12025550100' }]),
    museTextRecord(null, 'group', at, [{ id: '+12025550101' }]),
    museTextRecord(null, 'direct', '2026-12-07T22:45:00Z', [{ id: '+12025550102' }])
  ])));
  const activity = workspaceActivity({ snapshot, observations: null, muse: [readMuseRecency(file, 'synthetic')],
    timeZone: 'UTC', buildAt, suggestions: [] });
  const [ada, bea, cy] = snapshot.contacts;
  assert.deepEqual([ada, bea, cy].map(contact =>
    activity.graph.nodes.find(node => node.label === contact.displayName)?.lastActivity), [day, day, null]);
  assert.equal(activity.graph.groups[0]?.lastActivity, day);
  assert.deepEqual(activity.chrome.people.find(person => person.key === ada.sourceKey)?.chats.map(row => row.day), [day]);
  assert.equal(activity.groupDates.get(bea.sourceKey)?.[0].day, day);
  const people = peopleDirectory(snapshot, activity.activityData, activity.directIndex.activityNodesByContact, 'UTC',
    { groupDates: activity.groupDates });
  assert.match(people, /<time data-contact-day="2026-12-08"[^>]*>Dec 8, 2026<\/time>/);
  const members = activity.reachOut.candidates.flatMap(candidate => candidate.members);
  const member = (key: string) => members.find(person => person.id === key);
  assert.equal(reachOutRecency(member(ada.sourceKey), '2026-12-07', Date.parse(buildAt))?.latest.day, day);
  assert.equal(reachOutRecency(member(bea.sourceKey), '2026-12-07', Date.parse(buildAt))?.latest.day, day);
  assert.deepEqual(member(ada.sourceKey)?.samples, [], 'report recency does not assert direct cadence');
  assert.deepEqual(member(cy.sourceKey)?.direct, [], 'an instant after the cutoff is excluded even on the build day');
});

test('a future browser day cannot suppress an eligible offset-based Muse instant', t => {
  const buildAt = '2026-12-07T22:40:00Z', at = '2026-12-08T00:15:00+02:00', phone = '+12025550100';
  const csvSnapshot = projectGoogleCSV(bytes(`Name,Phone 1 - Value\nAda Fixture,${phone}\n`), 'synthetic', buildAt);
  const snapshot = { ...csvSnapshot, contacts: csvSnapshot.contacts.map((contact): ContactSnapshot['contacts'][number] => ({
    ...contact, sheet: { householdId: null, fields: {}, householdReview: null, householdStatus: 'blank', friendshipTags: [] }
  })) };
  const file = path.join(tempFolder(t, 'muse-browser-cutoff-'), 'texts.json');
  fs.writeFileSync(file, JSON.stringify(museTextFixture([museTextRecord(null, 'direct', at, [{ id: phone }])])));
  const muse = [readMuseRecency(file, 'synthetic')];
  for (const browserDay of ['2026-12-08', '2026-12-09']) {
    const input = incrementalBatch('fixture-browser-cutoff', `${browserDay}T18:00:00Z`, 1, [
      { id: 'direct', phones: [phone], messages: ['old', 'new'] }
    ]);
    const [old, latest] = input.conversations[0].observations;
    old.dateLabel = 'Monday, Dec 7, 2026';
    latest.dateLabel = browserDay.endsWith('08') ? 'Tuesday, Dec 8, 2026' : 'Wednesday, Dec 9, 2026';
    const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'),
      inputDigest: 'fixture', originalBytes: bytes(JSON.stringify(input)) }]);
    assert.deepEqual(observations.messages.map(row => row.inferredLocalDate), ['2026-12-07', browserDay]);
    const activity = workspaceActivity({ snapshot, observations, muse, timeZone: 'UTC', buildAt, suggestions: [] });
    const [chat] = activity.graph.chats;
    assert.deepEqual([activity.graph.chats.length, chat.latest, chat.latestMuseAt], [1, '2026-12-08', at]);
    assert.equal(activity.graph.nodes.find(node => node.label === 'Ada Fixture')?.lastActivity, '2026-12-08');
    const triage = activity.activityByContact.get(snapshot.contacts[0].id);
    assert.deepEqual([triage?.day, triage?.days], ['2026-12-08', 1]);
    const coverage = fieldCoverage({ snapshot, observations, graphMuse: muse, museCount: 1,
      gmail: null, gmailNames: null, selfLinks: null }, activity.graph);
    assert.equal(coverage.latestActivity.status, 'passed');
    const browserDates = coverage.sources.find(source => source.source === 'google-messages')?.fields.chatDate;
    assert.deepEqual([browserDates?.raw.present, browserDates?.chart.present, browserDates?.lost], [1, 1, 0]);
  }
});

test('Tag recency considers newer non-Muse groups without counting them as direct cadence', () => {
  const asOf = '2026-12-09';
  const activity = rankActivity(new Map([['person', [
    { asOf, day: '2026-12-01', source: 'Google Messages', group: false },
    { asOf, day: '2026-12-05', source: 'Google Messages', group: true, museContact: true as const },
    { asOf, day: '2026-12-08', source: 'Messenger', group: true }
  ]]]));
  assert.deepEqual(activity.get('person'), { asOf, day: '2026-12-08', source: 'Messenger', group: true, days: 1 });
});

test('Muse text read gaps do not extend outside a device request', t => {
  const folder = tempFolder(t, 'muse-scan-bounds-');
  const bounds = [
    { start: '2026-11-01', oldest: '2026-11-14', newest: '2026-12-08', gap: '2026-12-05 through 2026-12-06' },
    { start: '2026-11-03', oldest: '2026-11-10', newest: '2026-12-10', gap: '2026-12-06 through 2026-12-09' }
  ];
  const reports = bounds.map(({ start, oldest, newest, gap }, index) => {
    const file = path.join(folder, `texts-${index + 1}.json`);
    fs.writeFileSync(file, JSON.stringify({
      ...museTextFixture(index ? [] : [museTextRecord(null, 'direct', '2026-12-09', [{ id: '+12025550100' }])]),
      gaps: [`Scanned contiguously backward from ${newest} to ${oldest} (America/New_York) and stopped at 100 conversations on ${oldest} before reaching ${start}`,
        `No messages were returned for ${gap}`]
    }));
    return readMuseRecency(file, 'synthetic');
  });
  assert.deepEqual(museTextCoverage(reports).sharedReadGaps, [
    { start: '2026-11-03', end: '2026-11-09' }, { start: '2026-12-06', end: '2026-12-06' }
  ]);
});

test('Repeatable Muse text imports keep distinct originals, project the newest days and intersect phone read gaps', async t => {
  const folder = tempFolder(t, 'muse-two-phones-'), input = path.join(folder, 'contacts.csv');
  const output = path.join(folder, 'out');
  fs.mkdirSync(output);
  fs.writeFileSync(input, 'Name,Phone 1 - Value\nAda Fixture,+12025550100\nBo Fixture,+12025550101\n');
  const fixtures = [
    { ...museTextFixture([
      museTextRecord(null, 'direct', '2026-02-14', [{ name: 'Ada Fixture', id: '+12025550100' }]),
      museTextRecord(null, 'group', '2026-12-03', [{ id: '+12025550100' }, { name: 'Bo Fixture', id: '+12025550101' }]),
      museTextRecord(null, 'direct', null, [{ name: null, id: null }])
    ], 'private'), gaps: [
      'Scanned contiguously backward from 2026-12-08 to 2026-11-14 (America/New_York) and stopped at 100 conversations on 2026-11-14 before reaching 2026-11-01',
      'No messages were returned for 2026-12-04 through 2026-12-06',
      'A full-day read was withheld but a shorter rescan succeeded.'
    ] },
    { ...museTextFixture([
      museTextRecord(null, 'direct', '2026-08-23', [{ id: '+12025550100' }]),
      museTextRecord(null, 'group', '2026-12-08T22:14:00-05:00', [{ id: '+12025550101' }, { id: '+12025550100' }]),
      museTextRecord(null, 'direct', null, [{ name: null, id: null }])
    ], 'private'), retrievedAt: '2026-12-09T23:00:00-05:00', gaps: [
      'Scanned contiguously backward from 2026-12-09 to 2026-11-10 (America/New_York) and stopped at 100 conversations on 2026-11-10 before reaching 2026-11-01',
      'No messages were returned for 2026-12-06 through 2026-12-07 on this device'
    ] }
  ];
  const files = fixtures.map((fixture, index) => {
    const file = path.join(folder, `texts-${index + 1}.json`);
    fs.writeFileSync(file, JSON.stringify(fixture));
    return file;
  });
  await invokeCLI(path.join(__dirname, 'contact-csv.ts'), ['--input', input, '--output', output, '--time-zone', 'UTC',
    ...files.flatMap(file => ['--muse', file])]);
  const preview = path.join(output, 'preview');
  const report: MuseTextImportReport = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.equal(report.fieldCoverage.status, 'passed');
  assert.deepEqual(report.museSources.map(row => [row.file, row.records, row.directWithoutParticipantPhones]),
    [['muse-text-messages.original.json', 3, 1], ['muse-text-messages-2.original.json', 3, 1]]);
  report.museSources.forEach((row, index) => {
    assert.deepEqual(row.gaps, fixtures[index].gaps);
    assert.deepEqual(fs.readFileSync(path.join(preview, row.file)), fs.readFileSync(files[index]));
  });
  assert.deepEqual(report.museTextSharedReadGaps, [
    { start: '2026-11-01', end: '2026-11-09' }, { start: '2026-12-06', end: '2026-12-06' }
  ]);
  const sources = fs.readFileSync(path.join(preview, 'sources.html'), 'utf8');
  assert.match(sources, /Dates not covered by any report: Nov 1, 2026 through Nov 9, 2026; Dec 6, 2026\./);
  assert.match(sources, /No messages were returned for Dec 4, 2026 through Dec 6, 2026/);
  assert.match(sources, /<h4>File 1<\/h4>[^]*shorter rescan succeeded[^]*<h4>File 2<\/h4>/);
  const contacts = projectGoogleCSV(fs.readFileSync(input), 'synthetic').contacts;
  const graph = connectionModel({ observations: null, contacts, muse: files.map(file => readMuseRecency(file, 'private')), timeZone: 'UTC' });
  assert.deepEqual(graph.chats.map(chat => [chat.kind, chat.latest]), [
    ['one-to-one', '2026-08-23'], ['group', '2026-12-08'], ['text', null], ['text', null]
  ]);
  assert.deepEqual(graph.nodes.filter(node => node.label === 'Ada Fixture' || node.label === 'Bo Fixture')
    .map(node => [node.label, node.lastActivity]).sort(), [['Ada Fixture', '2026-12-08'], ['Bo Fixture', '2026-12-08']]);
});

test('Muse text metadata rejects message contents and impossible dates', t => {
  const file = path.join(tempFolder(t, 'muse-text-schema-'), 'texts.json');
  const fixture = museTextFixture([museTextRecord('fixture', 'one_to_one', '2026-12-07', [{ name: 'Ada Fixture' }])]);
  const read = (input: unknown) => {
    fs.writeFileSync(file, JSON.stringify(input));
    return readMuseRecency(file, 'synthetic');
  };
  const [record] = fixture.records;
  assert.throws(() => read({ ...fixture, body: 'excluded' }), /unsupported fields/);
  assert.throws(() => read({ ...fixture, records: [{ ...record, preview: 'excluded' }] }), /unsupported fields/);
  assert.throws(() => read({ ...fixture, records: [{ ...record, participants: [{ ...record.participants[0], text: 'excluded' }] }] }),
    /unsupported fields/);
  assert.throws(() => read({ ...fixture, records: [{ ...record, reportedLatestSentAt: '2026-11-31' }] }), /real calendar day/);
  assert.throws(() => read({ ...fixture, records: [{ ...record, reportedLatestSentAt: '2026-12-09T00:01:00Z' }] }), /after retrieval/);
  assert.throws(() => read({ ...fixture, records: [{ ...record, lastActivityAt: '2026-12-07T08:03:00.1234567Z' }] }), /ISO timestamp/);
  assert.throws(() => read({ ...fixture, records: [{ ...record, groupName: 'Fictional group' }] }), /only for group chats/);
});

test('successive Muse saves keep microsecond-newest contact activity and fall back to sent dates', t => {
  const folder = tempFolder(t, 'muse-daily-fixture-'), input = path.join(folder, 'contacts.csv');
  const output = path.join(folder, 'out');
  fs.mkdirSync(output);
  fs.writeFileSync(input, 'Name,Phone 1 - Value\nFictional Person,+12025550100\nAnother Person,+12025550101\nThird Person,+12025550102\n');
  const museFiles = Array.from({ length: 14 }, (_, index) => {
    const file = path.join(folder, `text-${index}.json`);
    const newest = index === 0;
    const direct = (id: string | null, phone: string, lastActivityAt: string | null, reportedLatestSentAt: string | null) => ({
      ...museTextRecord(id, 'direct', reportedLatestSentAt, [{ id: phone }]), lastActivityAt
    });
    const report = museTextFixture([
      direct('1001', '+12025550100', newest ? '2026-01-01T23:59:59.123900-05:00' : '2026-01-02T04:59:59.123100+00:00', null),
      direct(null, '+12025550101', null, index % 2 ? '2026-01-01' : '2025-12-31'),
      ...(index < 2 ? [museTextRecord(`100${index + 3}`, 'direct', `2025-12-2${index}`, [{ id: '+12025550102' }])] : [])
    ], 'private');
    fs.writeFileSync(file, JSON.stringify({ ...report, retrievedAt: `2026-01-${String(index + 3).padStart(2, '0')}T21:27:00.123456-05:00` }));
    return file;
  });
  const identical = path.join(folder, 'latest.json');
  fs.copyFileSync(museFiles[0], identical);
  const options = { input, output, museFiles: [...museFiles, identical], timeZone: 'UTC' };
  const preview = prepareContactPreview(loadContactImport(options), undefined, '2026-01-17T17:00:00Z');
  assert.equal(preview.muse.length, 14);
  assert.equal(preview.graphMuse.flatMap(source => source.records).filter(row => row.reportedChatId !== null).length, 3);
  assert.deepEqual(preview.graph.chats.map(chat => chat.latest).sort(), ['2025-12-20', '2025-12-21', '2026-01-01', '2026-01-01']);
  assert.equal(preview.graph.chats.find(chat => chat.latestMuseAt)?.latestMuseAt, '2026-01-01T23:59:59.123900-05:00');
  assert.equal(preview.graphMuse[0].records[0].reportedLatestSentAt, null);
});

test('successive Muse group saves retain titles and only date the members each save lists', () => {
  const firstAt = '2026-01-03T23:59:00.123400-05:00', nextAt = '2026-01-04T23:59:00.123900-05:00';
  for (const source of ['messenger', 'text-messages'] as const) {
    const texts = source === 'text-messages';
    const peer = (name: string, phone: string) => texts ? { name, id: phone, phone } : { name, id: phone.slice(-4) };
    const first = peer('Riley Fixture', '+12025550131'), second = peer('Morgan Fixture', '+12025550132');
    const owner = peer('Owner Fixture', '+12025550133');
    const captures: MuseRecency[] = [
      { source, retrievedAt: '2026-01-04T05:30:00Z', selfIds: [owner.id], gaps: [],
        records: [{ chatType: 'group', reportedChatId: '12345', groupName: 'Fixture Circle',
          participants: [owner, first, second], reportedLatestSentAt: null, lastActivityAt: firstAt, nativeEvidenceVerified: false }] },
      { source, retrievedAt: '2026-01-05T05:30:00Z', selfIds: [owner.id], gaps: [],
        records: [{ chatType: 'group', reportedChatId: '12345',
          participants: [second, owner], reportedLatestSentAt: null, lastActivityAt: nextAt, nativeEvidenceVerified: false }] },
      { source, retrievedAt: '2026-01-06T05:30:00Z', selfIds: [owner.id], gaps: [],
        records: [{ chatType: 'group', reportedChatId: '12345',
          participants: [], reportedLatestSentAt: null, lastActivityAt: nextAt, nativeEvidenceVerified: false }] }
    ];
    const contacts = [first, second].map((member, index): SavedContact => ({
      displayName: member.name, sourceKey: `sheet-${index}`, sheet: { householdId: null },
      addresses: member.phone ? [{ type: 'phone', value: member.phone }] : []
    }));
    const buildAt = '2026-01-06T07:00:00Z';
    const model = connectionModel({ observations: null, muse: mergeNativeMeta(captures, []).graph,
      contacts, buildAt, timeZone: 'UTC' });
    assert.deepEqual(model.chats.map(chat => chat.label), ['Fixture Circle']);
    assert.ok(!model.nodes.some(node => node.label === owner.name));
    const dates = savedGroupDates(model, buildAt);
    for (const [index, at] of [firstAt, nextAt].entries()) {
      const withContact = model.nodes.find(node => node.sheetContactKey === contacts[index].sourceKey);
      const day = texts ? at.slice(0, 10) : new Date(at).toISOString().slice(0, 10);
      assert.equal(withContact?.lastActivity, day);
      assert.deepEqual(dates.get(contacts[index].sourceKey)?.map(date => [date.day, date.at]), [[day, at]]);
    }
  }
  // A capture just after local midnight keeps its source-local day, so its same-day activity is not later than the save.
  const peer = { name: 'Riley Fixture', id: '+12025550131', phone: '+12025550131' }, other = { ...peer, name: 'Morgan Fixture',
    id: '+12025550132', phone: '+12025550132' };
  const local = (retrievedAt: string, retrievedDay: string, lastActivityAt: string, participants: typeof peer[]): MuseRecency =>
    ({ source: 'text-messages', retrievedAt, retrievedDay, gaps: [], records: [{ chatType: 'group', reportedChatId: '777',
      groupName: 'Fixture Late', participants, reportedLatestSentAt: null, lastActivityAt, nativeEvidenceVerified: false }] });
  const contact: SavedContact = { displayName: peer.name, sourceKey: 'sheet-late', sheet: { householdId: null },
    addresses: [{ type: 'phone', value: peer.phone }] };
  const late = connectionModel({ observations: null, contacts: [contact], buildAt: '2026-01-06T00:00:00Z', timeZone: 'UTC',
    muse: mergeNativeMeta([local('2026-01-04T14:30:00.000Z', '2026-01-05', '2026-01-05T00:05:00+10:00', [peer, other]),
      local('2026-01-05T14:30:00.000Z', '2026-01-06', '2026-01-06T00:05:00+10:00', [other])], []).graph });
  assert.deepEqual(savedGroupDates(late, '2026-01-06T00:00:00Z').get('sheet-late')?.map(date => [date.day, date.snapshot]),
    [['2026-01-05', '2026-01-05']]);
  // A legacy report of the current roster, listed first, must not drop a member only an earlier daily save listed.
  const third = { name: 'Casey Fixture', id: '+12025550134', phone: '+12025550134' };
  const daily = (day: string, participants: typeof peer[]): MuseRecency => ({ source: 'text-messages',
    retrievedAt: `${day}T12:00:00Z`, retrievedDay: day, gaps: [], records: [{ chatType: 'group', reportedChatId: '888',
      groupName: 'Fixture Trio', participants, reportedLatestSentAt: null, lastActivityAt: `${day}T06:00:00-05:00`,
      nativeEvidenceVerified: false }] });
  const legacy: MuseRecency = { ...daily('2026-01-01', [peer, other]), retrievedDay: undefined };
  legacy.records[0] = { ...legacy.records[0], reportedChatId: null, lastActivityAt: undefined, reportedLatestSentAt: '2026-01-01' };
  const casey: SavedContact = { displayName: third.name, sourceKey: 'sheet-casey', sheet: { householdId: null },
    addresses: [{ type: 'phone', value: third.phone }] };
  const trio = connectionModel({ observations: null, contacts: [casey], buildAt: '2026-01-08T00:00:00Z', timeZone: 'UTC',
    muse: mergeNativeMeta([legacy, daily('2026-01-05', [peer, other, third]), daily('2026-01-06', [peer, other])], []).graph });
  assert.deepEqual(trio.chats.map(chat => chat.label), ['Fixture Trio']);
  assert.equal(trio.nodes.find(node => node.sheetContactKey === 'sheet-casey')?.lastActivity, '2026-01-05');
  // The same holds for a historical member reported by name only.
  const named = daily('2026-01-05', [peer, other]);
  named.records[0].participants.push({ name: third.name, id: null });
  const unnumbered = connectionModel({ observations: null, contacts: [], buildAt: '2026-01-08T00:00:00Z', timeZone: 'UTC',
    muse: mergeNativeMeta([legacy, named, daily('2026-01-06', [peer, other])], []).graph });
  assert.deepEqual(unnumbered.chats.map(chat => chat.members.length), [3]);
  assert.equal(unnumbered.nodes.find(node => node.label === third.name)?.lastActivity, '2026-01-05');
  // Two name-only namesakes in one save remain two members.
  const namesakes = daily('2026-01-05', [peer, other]);
  namesakes.records[0].participants.push({ name: 'Alex Fixture', id: null }, { name: 'Alex Fixture', id: null });
  const pair = connectionModel({ observations: null, contacts: [], buildAt: '2026-01-08T00:00:00Z', timeZone: 'UTC',
    muse: mergeNativeMeta([legacy, namesakes, daily('2026-01-06', [peer, other])], []).graph });
  assert.deepEqual(pair.chats.map(chat => chat.members.length), [4]);
});

test('incremental projection attributes dated direct texts by exact phone or guarded full name', () => {
  const asOf = '2026-12-06T02:00:00.000Z';
  const input = incrementalBatch('fixture-run', asOf, 1, [
    { id: 'phone', messages: ['p-old', 'p-new'], extra: { kindBasis: 'Details lists one peer',
      participantMetadata: [{ participantIndex: 0, phone: '(202) 555-0100', evidence: 'Participant details' }] } },
    { id: 'name', messages: ['n'], extra: { conversationName: 'Bo Fixture' } },
    { id: 'unmatched', phones: ['(202) 555-0199'], messages: ['u'] },
    { id: 'group', kind: 'group', phones: ['(202) 555-0100'], messages: ['g'],
      extra: { groupName: 'Fixture Circle', memberNames: ['Cy Fixture'] } },
    { id: 'legacy', messages: ['old'] }
  ]);
  input.timeZone = 'America/Los_Angeles';
  const [phone, name, unmatched, group, legacy] = input.conversations;
  Object.assign(phone.observations[0], { dateLabel: 'Wednesday, Dec 2, 2026 \u00b7', clockLabel: '9:41\u202fAM', outgoingAttribute: 'true' });
  Object.assign(phone.observations[1], { dateLabel: 'Friday, Dec 4 \u00b7 9:41\u202fPM', clockLabel: '',
    dateAccessibilityLabel: 'Friday, December 4, 2026 \u00b7 9:41\u202fPM', outgoingAttribute: 'false' });
  Object.assign(name.observations[0], { dateLabel: 'Thursday, Dec 3, 2026 \u00b7', clockLabel: '', outgoingAttribute: 'false' });
  Object.assign(unmatched.observations[0], { dateLabel: 'Sunday, Dec 6, 2026 \u00b7 9:41\u202fAM', clockLabel: null });
  Object.assign(group.observations[0], { dateLabel: 'Saturday, Dec 5, 2026 \u00b7 9:41\u202fAM', clockLabel: '' });
  Object.assign(legacy.observations[0], { dateLabel: '', clockLabel: '', outgoingAttribute: 'unknown' });
  const batch = validateIncrementalBatch(input, 'private');
  const observations = mergeObservationBatches([{ ...batch, inputDigest: 'fixture' }]);
  assert.deepEqual(observations.messages.slice(0, 2).map(row => [row.inferredLocalDate, row.observedLocalClock, row.isOutgoing]),
    [['2026-12-02', '09:41', true], ['2026-12-04', '21:41', false]]);
  const contact = (displayName: string, phone: string, sourceKey: string): SavedContact =>
    ({ displayName, addresses: [{ type: 'phone', value: phone }], sourceKey, sheet: { householdId: null } });
  const contacts = [contact('Ada Fixture', '+12025550100', 'ada'), contact('Bo Fixture', '+12025550101', 'bo')];
  const selfLinks = Object.assign(new Map<string, string>(), { sameNamePeople: true, separateNames: Array<string>() });
  const graph = connectionModel({ observations, contacts });
  const chat = (id: string) => graph.chats.find(row => row.id === graph.textThreadChats.get(id));
  assert.deepEqual(graph.messagesProjection, { dated: 3, datedByListLabel: 0, boundByPhone: 1, boundByName: 1, unmatched: 2, missingParticipants: 2 });
  assert.deepEqual([chat('phone').latest, chat('legacy').latest, chat('unmatched').latest], ['2026-12-04', null, null]);
  assert.deepEqual(graph.nodes.filter(node => node.sheetContactKey).map(node => [node.sheetContactKey, node.lastActivity, node.platforms]),
    [['ada', '2026-12-05', ['messages']], ['bo', '2026-12-03', ['messages']]], 'the Dec 5 Fixture Circle message is Ada\'s latest contact');
  assert.equal(graph.nodes.find(node => node.sheetContactKey === 'ada').nameMatchedChats, undefined);
  assert.deepEqual(graph.nodes.find(node => node.sheetContactKey === 'bo').nameMatchedChats, [chat('name').id]);
  assert.equal(chat('group').label, 'Fixture Circle');
  assert.deepEqual(graph.nodes.filter(node => chat('group').members.includes(node.id)).map(node => node.label),
    ['Ada Fixture', 'Cy Fixture']);
  const exactOnly = connectionModel({ observations, contacts, selfLinks, exactIdentitiesOnly: true });
  assert.equal(exactOnly.messagesProjection.boundByName, 0);
  assert.ok(!exactOnly.nodes.some(node => node.sheetContactKey === 'bo'));
  const crossSource = connectionModel({ observations, muse: [{ source: 'messenger', retrievedAt: asOf,
    records: [{ chatType: 'one_to_one', reportedLatestSentAt: '2026-12-04T18:00:00Z',
      participants: [{ id: 'synthetic-bo', name: 'Bo Fixture' }] }] }] });
  assert.deepEqual(crossSource.nodes.filter(node => node.label === 'Bo Fixture').map(node => node.platforms.sort()),
    [['messages', 'messenger']]);
  const ambiguous = connectionModel({ observations, selfLinks, contacts: [...contacts, contact('Bo Fixture', '+12025550102', 'other')] });
  assert.equal(ambiguous.messagesProjection.boundByName, 0, 'namesakes stay separate');
  const conflictingNames = { ...observations, threads: observations.threads.map(thread => thread.threadUiId === 'name'
    ? { ...thread, participants: [{ key: 'participant:0', phones: Array<string>(), displayName: 'Cy Fixture' }] } : thread) };
  assert.equal(connectionModel({ observations: conflictingNames, contacts, selfLinks }).messagesProjection.boundByName, 0);
  const phoneConflict = { ...observations, threads: observations.threads.map(thread => thread.threadUiId === 'phone'
    ? { ...thread, conversationName: 'Ada Fixture' } : thread) };
  const conflictingNumbers = connectionModel({ observations: phoneConflict, selfLinks,
    contacts: [...contacts, contact('Cy National', '2025550100', 'national')] });
  assert.equal(conflictingNumbers.chats.find(row => row.id === conflictingNumbers.textThreadChats.get('phone')).unattributed, true);
  const snapshot = projectGoogleCSV(bytes('Name\nAda Fixture\n'), 'synthetic', asOf);
  const wrapped = wrappedReport({ snapshot, observations: phoneConflict, gmail: null, muse: [], sources: [] },
    conflictingNumbers, { asOf, timeZone: input.timeZone, year: 2026 });
  assert.equal(wrapped.coverage.messages.unresolved, 3, 'dated but unlinked messages do not rank a person');

  const next = structuredClone(input);
  next.batchIndex = 2;
  next.conversations = [next.conversations[0]];
  Object.assign(next.conversations[0].participantMetadata[0], { displayName: 'Ada Fixture' });
  const merged = mergeObservationBatches([{ ...batch, inputDigest: 'fixture' },
    { ...validateIncrementalBatch(next, 'private'), inputDigest: 'fixture-next' }]);
  assert.equal(connectionModel({ observations: merged, contacts, selfLinks }).messagesProjection.boundByPhone, 1);

  const groupThread = observations.threads.find(thread => thread.threadUiId === 'group');
  assert.throws(() => connectionModel({ observations, contacts, selfLinks, memberLinks: {
    sheetNamespace: 'fixture', confirmedAt: asOf,
    bindings: [{ scope: groupThread.scope, threadUiId: 'group', member: 'participant:0',
      evidenceDigest: memberEvidenceDigest(['(202) 555-0100']), contactId: 'bo', contactSourceKey: 'bo', contactName: 'Bo Fixture' }]
  } }), /conflicts with exact saved-contact number evidence/);
});

test('year-less Messages date labels resolve against each observation and every Sheet phone format binds', () => {
  // Observed 9 PM Sunday Jan 3 in the capture zone, already Jan 4 in UTC.
  const asOf = '2027-01-04T05:00:00.000Z';
  const input = incrementalBatch('yearless-run', asOf, 1, [
    { id: 'dec', phones: ['(202) 555-0110'], messages: ['dec'] },
    { id: 'weekday', phones: ['(202) 555-0111'], messages: ['weekday'] },
    { id: 'today', phones: ['(202) 555-0112'], messages: ['friday', 'today'] },
    { id: 'intl', phones: ['+44 20 7946 0123'], messages: ['intl'] },
    { id: 'undated', phones: ['(202) 555-0113'], messages: ['undated'] },
    { id: 'stranger', phones: ['(202) 555-0199'], messages: ['stranger'] }
  ]);
  input.timeZone = 'America/Los_Angeles';
  const labels: Record<string, string> = { dec: 'Tuesday, Dec 29 \u00b7 9:41\u202fAM', weekday: 'Thursday \u00b7 8:05\u202fPM',
    friday: 'Friday \u00b7 7:00\u202fAM', today: '10:15\u202fAM', intl: 'Monday, Dec 7, 2026 \u00b7 9:00\u202fAM', undated: '',
    stranger: 'Saturday \u00b7 1:00\u202fPM' };
  for (const conversation of input.conversations) for (const row of conversation.observations)
    Object.assign(row, { dateLabel: labels[row.messageUiId], clockLabel: '' });
  const observations = mergeObservationBatches([{ ...validateIncrementalBatch(input, 'private'), inputDigest: 'yearless' }]);
  assert.deepEqual(observations.messages.map(row => [row.messageUiId, row.inferredLocalDate, row.observedLocalClock ?? null]), [
    ['dec', '2026-12-29', '09:41'], ['weekday', '2026-12-31', '20:05'], ['friday', '2027-01-01', '07:00'],
    ['today', '2027-01-03', '10:15'], ['intl', '2026-12-07', '09:00'], ['undated', null, null], ['stranger', '2027-01-02', '13:00']]);
  assert.match(observations.messages[0].dateBasis, /without a year/);
  const contact = (displayName: string, phone: string, sourceKey: string): SavedContact =>
    ({ displayName, addresses: [{ type: 'phone', value: phone }], sourceKey, sheet: { householdId: null } });
  const contacts = [contact('Dee Plus', '+12025550110', 'dee'), contact('Wes Digits', '2025550111', 'wes'),
    contact('Tia Dashed', '+1 202-555-0112', 'tia'), contact('Ian Abroad', '+442079460123', 'ian'),
    contact('Uma Display', '(202) 555-0113', 'uma')];
  const graph = connectionModel({ observations, contacts });
  const chat = (id: string) => graph.chats.find(row => row.id === graph.textThreadChats.get(id));
  assert.deepEqual(graph.messagesProjection, { dated: 5, datedByListLabel: 0, boundByPhone: 5, boundByName: 0, unmatched: 1, missingParticipants: 0 },
    'every conversation with a date label is dated and every phone saved in the Sheet binds');
  assert.deepEqual(['dec', 'weekday', 'today', 'intl', 'undated', 'stranger'].map(id => chat(id).latest),
    ['2026-12-29', '2026-12-31', '2027-01-03', '2026-12-07', null, '2027-01-02']);
  assert.deepEqual(graph.nodes.filter(node => node.sheetContactKey).map(node => node.sheetContactKey).sort(),
    ['dee', 'ian', 'tia', 'uma', 'wes']);
  const mismatched = structuredClone(input);
  Object.assign(mismatched.conversations[0].observations[0], { dateLabel: 'Monday, Dec 29 \u00b7 9:41\u202fAM' });
  assert.equal(validateIncrementalBatch(mismatched, 'private').messages[0].inferredLocalDate, null,
    'a weekday that contradicts the resolved date stays undated');
});

test('a newer conversation-list label dates each chat, its person, reach-out card and triage, with direction unknown', () => {
  // Every conversation's captured history reaches only an older year; its list label is newer except where noted.
  const label = (id: string, listLabel: string, phone: string) => ({ id, phones: [phone], messages: [`${id}-old`],
    extra: { displayedActivityLabel: listLabel } });
  // Observed Monday Dec 21, 2026 at 10 AM in the capture zone.
  const input = incrementalBatch('list-run', '2026-12-21T18:00:00.000Z', 1, [
    label('short', 'Sun', '(202) 555-0120'),
    { id: 'long', messages: ['long-old'], extra: { displayedActivityLabel: 'Thursday', conversationName: 'Fixture long' } },
    label('min', '5 min', '(202) 555-0122'),
    label('clock', '9:41\u202fAM', '(202) 555-0123'), label('monthday', 'Nov 30', '(202) 555-0124'),
    label('year', 'Jan 5, 2026', '(202) 555-0125'), label('older', 'Dec 3, 2025', '(202) 555-0126'),
    label('unknown', 'Fixture label', '(202) 555-0127')]);
  // Observed 9 PM Sunday Jan 3, 2027 in the capture zone: Jan 2 is this year, Dec 30 the previous one.
  const boundary = incrementalBatch('boundary-run', '2027-01-04T05:00:00.000Z', 1, [
    label('jan2', 'Jan 2', '(202) 555-0128'), label('dec30', 'Dec 30', '(202) 555-0129')]);
  for (const batch of [input, boundary]) {
    batch.timeZone = 'America/Los_Angeles';
    for (const conversation of batch.conversations) Object.assign(conversation.observations[0],
      { dateLabel: 'Saturday, December 20, 2025 \u00b7 9:41\u202fAM', clockLabel: '', outgoingAttribute: 'true' });
  }
  const validated = [input, boundary].map((batch, index) => ({ ...validateIncrementalBatch(batch, 'private'), inputDigest: `list-${index}` }));
  assert.deepEqual(validated[0].threads.map(thread => [thread.threadUiId, thread.displayedActivityDay ?? null]), [
    ['short', '2026-12-20'], ['long', '2026-12-17'], ['min', '2026-12-21'], ['clock', '2026-12-21'], ['monthday', '2026-11-30'],
    ['year', '2026-01-05'], ['older', '2025-12-03'], ['unknown', null]]);
  const observations = mergeObservationBatches(validated);
  const ids = ['short', 'long', 'min', 'clock', 'monthday', 'year', 'older', 'unknown', 'jan2', 'dec30'];
  const csv = projectGoogleCSV(bytes('Name,Phone 1 - Value\n' + ids.map((id, index) =>
    `Fixture ${id},+1202555${String(120 + index).padStart(4, '0')}`).join('\n') + '\n'), 'synthetic', '2027-01-04T05:00:00.000Z');
  const snapshot = { ...csv, contacts: csv.contacts.map((contact: SavedContact) => ({ ...contact, sheet: { householdId: null as string | null } })) } as typeof csv;
  const graph = connectionModel({ observations, contacts: snapshot.contacts, timeZone: 'America/Los_Angeles',
    buildAt: '2026-12-21T20:00:00Z' });
  const chat = (id: string) => graph.chats.find(row => row.id === graph.textThreadChats.get(`${id}@capture-${id === 'jan2' || id === 'dec30' ? 2 : 1}`));
  assert.deepEqual(ids.map(id => [id, chat(id).latest, chat(id).latestFromList ?? false]), [
    ['short', '2026-12-20', true], ['long', '2026-12-17', true], ['min', '2026-12-21', true], ['clock', '2026-12-21', true],
    ['monthday', '2026-11-30', true], ['year', '2026-01-05', true], ['older', '2025-12-20', false], ['unknown', '2025-12-20', false],
    ['jan2', '2027-01-02', true], ['dec30', '2026-12-30', true]]);
  assert.equal(graph.messagesProjection.datedByListLabel, 8);
  assert.ok(!observations.messages.some(row => row.inferredLocalDate !== '2025-12-20'),
    'list labels never become message events, so their direction stays unknown');
  const person = graph.nodes.find(node => node.sheetContactKey === snapshot.contacts[0].sourceKey);
  assert.equal(person.lastActivity, '2026-12-20');
  assert.match(person.lastNote, /conversation-list activity date \(direction unknown\)/);
  assert.deepEqual([person.ring, graph.nodes.find(node => node.sheetContactKey === snapshot.contacts[6].sourceKey).ring !== 'week'],
    ['week', true], 'a list date a day old rings this week, not with year-old observations');
  const reach = prepareReachOut({ snapshot, graph, observations });
  const member = reach.candidates.flatMap(row => row.members).find(row => row.id === snapshot.contacts[0].sourceKey);
  assert.deepEqual(member.direct.map(row => row.day), ['2026-12-20']);
  const nameMatched = reach.candidates.flatMap(row => row.members).find(row => row.id === snapshot.contacts[1].sourceKey);
  assert.ok(nameMatched.direct.some(row => row.day === '2026-12-17' && row.nameMatched));
  const triage = triageActivity(snapshot, graph, observations, null);
  assert.equal(triage.get(snapshot.contacts[0].id).day, '2026-12-20');
  const nameMatchedActivity = triage.get(snapshot.contacts[1].id);
  assert.ok(nameMatchedActivity);
  assert.deepEqual([nameMatchedActivity.day, nameMatchedActivity.nameMatched, nameMatchedActivity.group, nameMatchedActivity.days],
    ['2026-12-17', true, false, 0], 'list recency for a name match does not add an interaction day');
  assert.equal(triage.get(snapshot.contacts[6].id).day, '2025-12-20');
});

test('incremental provenance keeps nullable roles and source scope without promoting unknown participants', t => {
  const asOf = '2026-11-30T18:00:00.000Z';
  const input = incrementalBatch('run-provenance', asOf, 1, [
    { id: 'thread-1', phones: ['+12025550105'], messages: ['message-1'] }
  ]);
  input.sourceRoute = '/web/u/7/conversations';
  input.conversations[0].sourcePath = '/web/u/7/conversations/thread-1';
  input.selectedScope = 'owner-selected normal inbox view';
  const saveRecovery = { state: 'durable', outputDigest: 'a'.repeat(64), retryIndex: 2 };
  const supplementalInboxIndex = { capturedIds: ['thread-1'], capturedCount: 1 };
  Object.assign(input, { saveRecovery, supplementalInboxIndex });
  Object.assign(input.conversations[0], { listActivityLabel: 'Yesterday', gaps: ['older history not loaded'] });
  Object.assign(input.conversations[0].observations[0], { requestedWindowMembership: 'unknown' });
  Object.assign(input.conversations[0].participantMetadata[0], {
    isSelf: null, selfRoleEvidence: 'The displayed role label was ambiguous'
  });

  const observations = validateIncrementalBatch(input, 'private');
  const thread = observations.threads[0];
  assert.equal(observations.sourceProvenance[0].sourceRoute, '/web/u/7/conversations');
  assert.equal(observations.sourceProvenance[0].selectedScope, 'owner-selected normal inbox view');
  assert.deepEqual(observations.sourceProvenance[0].saveRecovery, saveRecovery);
  assert.deepEqual(observations.sourceProvenance[0].supplementalInboxIndex, supplementalInboxIndex);
  assert.equal(thread.listActivityLabel, 'Yesterday');
  assert.deepEqual(thread.gaps, ['older history not loaded']);
  assert.equal(thread.participants[0].isSelf, null);
  assert.equal(thread.participants[0].selfRoleEvidence, 'The displayed role label was ambiguous');
  assert.equal(observations.messages[0].requestedWindowMembership, 'unknown');
  assert.ok(observations.gaps.includes('thread-1: older history not loaded'));
  assert.equal(observations.messages.length, 1, 'supplemental inbox indexes are retained separately, not merged into messages');

  const contacts = projectGoogleCSV(bytes('Name,Phone 1 - Value\nEd National,+12025550105\n'), 'synthetic', now);
  const model = connectionModel({ observations, contacts: contacts.contacts, timeZone: 'UTC' });
  assert.equal(model.nodes.length, 0, 'unknown self-role cannot create a direct contact link');
  assert.equal(observations.messages[0].isOutgoing, null, 'unknown role cannot imply a sent event');

  const body = incrementalBatch('run-provenance', asOf, 1, [{ id: 'thread-1', messages: ['message-1'] }]);
  Object.assign(body.conversations[0].observations[0], { body: 'excluded fixture content' });
  assert.throws(() => validateIncrementalBatch(body, 'private'), /prohibited message content or credential fields/);
  const secret = incrementalBatch('run-provenance', asOf, 1, [{ id: 'thread-1', messages: ['message-1'] }]);
  Object.assign(secret, { saveRecovery: { apiToken: 'excluded credential' } });
  assert.throws(() => validateIncrementalBatch(secret, 'private'), /prohibited message content or credential fields/);

  const mutations = [
    (value: typeof input) => Object.assign(value, { notes: 'excluded fixture content' }),
    (value: typeof input) => Object.assign(value.conversations[0], { summary: 'excluded fixture content' }),
    (value: typeof input) => Object.assign(value.conversations[0].participantMetadata[0], { notes: 'excluded fixture content' }),
    (value: typeof input) => Object.assign(value.conversations[0].observations[0], { summary: 'excluded fixture content' }),
    (value: typeof input) => Object.assign((value as typeof input & { saveRecovery: object }).saveRecovery,
      { notes: 'excluded fixture content' }),
    (value: typeof input) => Object.assign((value as typeof input & { supplementalInboxIndex: object }).supplementalInboxIndex,
      { summary: 'excluded fixture content' })
  ];
  for (const mutate of mutations) {
    const invalid = structuredClone(input);
    mutate(invalid);
    assert.throws(() => validateIncrementalBatch(invalid, 'private'), /unsupported fields/);
  }
  for (const invalid of [
    { state: 'durable', outputDigest: 'excluded fixture content', retryIndex: 2 },
    { state: 'excluded fixture content', outputDigest: 'a'.repeat(64), retryIndex: 2 },
    { state: 'durable', outputDigest: 'a'.repeat(64), retryIndex: Number.MAX_SAFE_INTEGER + 1 }
  ]) {
    assert.throws(() => validateIncrementalBatch({ ...input, saveRecovery: invalid }, 'private'), /Invalid save recovery/);
  }
  assert.throws(() => validateIncrementalBatch({ ...input,
    supplementalInboxIndex: { capturedIds: ['excluded fixture content'], capturedCount: 1 } }, 'private'),
  /Invalid supplemental captured IDs/);
  assert.throws(() => validateIncrementalBatch({ ...input,
    supplementalInboxIndex: { capturedIds: ['thread-1'], capturedCount: Number.MAX_SAFE_INTEGER + 1 } }, 'private'),
  /Invalid supplemental capturedCount/);

  const folder = tempFolder(t, 'incremental-provenance-'), csv = path.join(folder, 'contacts.csv'),
    observationsFile = path.join(folder, 'observations.json'), output = path.join(folder, 'out');
  fs.writeFileSync(csv, 'Name,Phone 1 - Value\nEd National,+12025550105\n');
  fs.writeFileSync(observationsFile, JSON.stringify(input));
  fs.mkdirSync(output);
  importContactCSV({ input: csv, output, observationsFile: [observationsFile], timeZone: 'UTC' });
  const manifest = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));
  assert.deepEqual(manifest.observations.sourceProvenance[0].saveRecovery, saveRecovery);
  assert.deepEqual(manifest.observations.sourceProvenance[0].supplementalInboxIndex, supplementalInboxIndex);
  const invalid = structuredClone(input);
  Object.assign((invalid as typeof input & { saveRecovery: object }).saveRecovery, { notes: 'excluded fixture content' });
  fs.writeFileSync(observationsFile, JSON.stringify(invalid));
  const rejected = path.join(folder, 'rejected'); fs.mkdirSync(rejected);
  assert.throws(() => importContactCSV({ input: csv, output: rejected, observationsFile: [observationsFile],
    timeZone: 'UTC' }), /unsupported fields/);
  assert.deepEqual(fs.readdirSync(rejected), [], 'invalid provenance cannot publish a manifest or original sidecar');
});

test('explicit Messages run budgets import 59 immutable batches and count retry work before deduplication', async t => {
  const folder = tempFolder(t, 'messages-run-budget-'), input = path.join(folder, 'contacts.csv');
  fs.writeFileSync(input, 'Name,Phone 1 - Value\nEd National,+12025550105\n');
  const asOf = '2026-11-30T18:00:00.000Z';
  const batches = Array.from({ length: 58 }, (_, index) =>
    incrementalBatch('run-59', asOf, index + 1, [{ id: `thread-${index + 1}`, messages: [`message-${index + 1}`] }]));
  batches.push(batches[0]);
  const files = batches.map((batch, index) => {
    const file = path.join(folder, `batch-${index + 1}.json`);
    fs.writeFileSync(file, JSON.stringify(batch));
    return file;
  });
  assert.throws(() => readObservationBatches(files, 'private'), /between one and 50/);
  const rejectedOutput = path.join(folder, 'rejected'); fs.mkdirSync(rejectedOutput);
  assert.throws(() => importContactCSV({ input, output: rejectedOutput, observationsFile: files,
    messagesRunBudget: { batches: 59, threads: 58, observations: 59 } }), /thread count 59 exceeds/);
  assert.deepEqual(fs.readdirSync(rejectedOutput), [], 'an exceeded run budget publishes nothing');

  const output = path.join(folder, 'out'); fs.mkdirSync(output);
  const result = importContactCSV({ input, output, observationsFile: files,
    messagesRunBudget: { batches: 59, threads: 59, observations: 59 } });
  const preview = path.join(output, 'preview');
  const report: { observations: { records: number; batches: { rawThreads?: number; rawObservations?: number }[];
    sourceProvenance: { inputDigest?: string }[] } } =
      JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.equal(report.observations.batches.length, 59);
  assert.equal(report.observations.records, 58, 'the qualified same-run retry duplicate is counted once in projected history');
  assert.equal(report.observations.batches.reduce((sum, batch) => sum + (batch.rawThreads ?? 0), 0), 59);
  assert.equal(report.observations.batches.reduce((sum, batch) => sum + (batch.rawObservations ?? 0), 0), 59);
  assert.equal(report.observations.sourceProvenance.length, 59);
  const originalFiles = fs.readdirSync(preview).filter(file => /^messages(?:-\d+)?\.original\.json$/.test(file)).sort();
  assert.equal(originalFiles.length, 59);
  assert.deepEqual(originalFiles.map(file => fs.readFileSync(path.join(preview, file), 'utf8')).sort(),
    files.map(file => fs.readFileSync(file, 'utf8')).sort(), 'all original bytes and retry lineage are retained');
  assert.ok(fs.existsSync(result.file));
});

test('offline dashboard renders contact evidence safely and executes its filters against the same observed dataset', () => {
  const note = 'omitted-preview-note-fixture';
  const snapshot = projectGoogleCSV(bytes(`Name,E-mail 1 - Value,Notes\n"</script><script>bad()</script>",x@example.invalid,${note}\n`), 'synthetic', now);
  const observations = validateObservations(capture(), 'synthetic');
  const pages = renderWorkspace({ snapshot, observations, suggestions: [] });
  for (const page of Object.values(pages)) {
    assert.ok(!page.includes('</script><script>bad()'));
    assert.equal(page.includes(note), false, 'the original Notes cell must not appear in a workspace page');
    assert.ok(page.includes("connect-src 'none'"));
  }
  const instagramCard = pages.sources.match(/id="source-instagram"[^]*?<\/article>/)?.[0] ?? '';
  assert.match(instagramCard, /data-source-state="missing">Never imported</);
  assert.ok(pages.people.includes('No saved date'));
  assert.ok(pages.activity.includes('Estimated message dates'));
  assert.match(pages.activity, /id="observation-count"[^>]*role="status"/);
  const activityData = (html: string) => JSON.parse(html.match(/<script id="preview-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  let data = activityData(pages.activity);
  const elements = new Map<string, { textContent: string; value: string; hidden: boolean; style: { setProperty: (name: string, value: string) => void };
    className: string; children: unknown[]; addEventListener: (name: string, listener: () => void) => void;
    replaceChildren: () => void; append: (...items: unknown[]) => void; setAttribute: () => void }>();
  const make = () => ({ textContent: '', value: '', hidden: false, style: { setProperty() {} }, className: '', children: [],
    addEventListener() {}, replaceChildren() { this.children = []; }, append(...items) { this.children.push(...items); }, setAttribute() {} });
  let filter: () => void;
  const document = {
    getElementById(id: string) {
      if (!elements.has(id)) elements.set(id, make());
      const element = elements.get(id);
      if (id === 'preview-data') element.textContent = JSON.stringify(data);
      if (id === 'conversation-filter') element.addEventListener = (_, listener) => { filter = listener; };
      return element;
    },
    querySelectorAll: () => [],
    createElement: make
  };
  vm.runInNewContext(ACTIVITY_SCRIPT, { document });
  assert.equal(elements.get('inside-count').textContent, 1);
  assert.equal(elements.get('boundary-count').textContent, 1);
  assert.equal(elements.get('unknown-count').textContent, 1);
  assert.equal(elements.get('outgoing-count').textContent, 1);
  assert.equal(elements.get('incoming-count').textContent, 0, 'boundary candidates are not counted as confirmed in-window');
  assert.equal(elements.get('timeline').children.length, 14);
  assert.match(elements.get('observation-count').textContent, /^3 assessed observations/);
  elements.get('conversation-filter').value = 'missing-fixture-thread';
  filter();
  assert.equal(elements.get('inside-count').textContent, 0);
  assert.equal(elements.get('empty-chart').hidden, false);
  const emptySummary = elements.get('observation-count').textContent;
  assert.match(emptySummary, /^0 assessed observations/);

  const empty = renderWorkspace({ snapshot, observations: { ...observations, messages: [] }, suggestions: [] }).activity;
  data = activityData(empty);
  elements.clear();
  vm.runInNewContext(ACTIVITY_SCRIPT, { document });
  for (const id of ['inside-count', 'boundary-count', 'unknown-count', 'outgoing-count', 'incoming-count', 'direction-unknown'])
    assert.equal(elements.get(id).textContent, 0, id);
  assert.equal(elements.get('observation-count').textContent, emptySummary);
  assert.equal(elements.get('empty-chart').hidden, false);

  const missing = renderWorkspace({ snapshot, observations: null, suggestions: [] }).activity;
  assert.match(missing, /<h3>Google Messages<\/h3>\s*<p>No message activity available\.<\/p>/);
  assert.doesNotMatch(missing, /id="(?:inside-count|observation-count|conversation-filter|empty-chart|timeline)"/);
  assert.ok(!missing.includes(ACTIVITY_SCRIPT));
});

test('CSV import builds one graph and reuses it for the dashboard', t => {
  const folder = tempFolder(t, 'contact-one-graph-'), input = path.join(folder, 'contacts.csv'),
    output = path.join(folder, 'output'), gmailFile = path.join(folder, 'gmail.json');
  fs.writeFileSync(input, 'Name\nFixture\n');
  fs.writeFileSync(gmailFile, JSON.stringify(gmailFixture('private')));
  fs.mkdirSync(output);
  const DateTimeFormat = Intl.DateTimeFormat;
  let graphFormats = 0;
  t.mock.method(Intl, 'DateTimeFormat', function(locales: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    if (locales === 'en-CA') graphFormats++;
    return new DateTimeFormat(locales, options);
  });
  // A zone no other test formats, so its first shared formatter construction is observable here.
  const result = importContactCSV({ input, output, gmailFile, timeZone: 'Pacific/Chatham' });
  assert.equal(graphFormats, 1, 'the graph calendar is initialized once, not again by dashboard rendering');
  const html = fs.readFileSync(path.join(path.dirname(result.file), 'connections.html'), 'utf8');
  const graph = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(graph.timeZone, 'Pacific/Chatham');
  const report = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));
  assert.equal(report.namingCoverage.perSource.find(source => source.source === 'google-contacts').named, 1);
});

test('dashboard reuses a supplied graph without interpreting graph inputs again', () => {
  const snapshot = projectGoogleCSV(bytes('Name\nFixture\n'), 'synthetic', now);
  const buildAt = '2026-11-27T12:00:00Z';
  const graph = connectionModel({ observations: null, timeZone: 'UTC', buildAt: now, muse: [{ source: 'messenger', retrievedAt: now,
    records: [{ chatType: 'one_to_one', participants: [{ name: 'Fixture', id: null }], reportedLatestSentAt: now }] }] });
  const html = renderDashboard({ snapshot, observations: null, suggestions: [], graph, buildAt, timeZone: 'Not/AZone' });
  const rendered = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(rendered, { nodes: graph.nodes, groups: graph.groups, chats: graph.chats, timeZone: graph.timeZone,
    photos: [], storeBacked: false, namedGroupChats: [...graph.namedGroupChats], ringDay: '2026-11-27', buildAt });
});

test('private local CSV publication is atomic, preserves input bytes and refuses overwrites or Git locations', t => {
  const folder = tempFolder(t, 'contact-preview-synthetic-');
  const input = path.join(folder, 'fixture.csv'), output = path.join(folder, 'output');
  fs.writeFileSync(input, csv); fs.mkdirSync(output);
  const result = importContactCSV({ input, output });
  assert.equal(result.exitCode, 2);
  assert.equal(result.contacts, 2);
  const preview = path.join(output, 'preview');
  assert.deepEqual(fs.readFileSync(path.join(preview, 'contacts.original.csv')), fs.readFileSync(input));
  assert.equal(JSON.parse(fs.readFileSync(path.join(preview, 'contacts.json'), 'utf8')).dataClass, 'private');
  const dashboard = fs.readFileSync(path.join(preview, 'dashboard.html'), 'utf8');
  for (const note of ['excluded fixture note', 'excluded second note']) assert.equal(dashboard.includes(note), false);
  const before = fs.readFileSync(result.file);
  assert.throws(() => importContactCSV({ input, output }), /fresh empty/);
  assert.deepEqual(fs.readFileSync(result.file), before);
  const bad = path.join(folder, 'bad'); fs.mkdirSync(bad); fs.writeFileSync(input, 'Name,Name\nA,B\n');
  assert.throws(() => importContactCSV({ input, output: bad }));
  assert.deepEqual(fs.readdirSync(bad), []);
  const repo = path.join(folder, 'repository'); fs.mkdirSync(repo); fs.mkdirSync(path.join(repo, '.git'));
  assert.throws(() => importContactCSV({ input, output: repo }), /Git/);
  fs.writeFileSync(input, csv);
  const zoned = path.join(folder, 'zoned'); fs.mkdirSync(zoned);
  assert.throws(() => importContactCSV({ input, output: zoned, museFiles: [], timeZone: 'Not/AZone' }), /IANA time zone/);
  assert.deepEqual(fs.readdirSync(zoned), []);
});

test('dashboard and import report retain every source pull separately from as-of, coverage and generation time', async t => {
  const folder = tempFolder(t, 'contact-source-times-');
  const save = (name: string, value: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const input = path.join(folder, 'contacts.csv');
  fs.writeFileSync(input, 'Name\nFixture\n');
  fs.utimesSync(input, new Date('2001-01-01T00:00:00Z'), new Date('2001-01-01T00:00:00Z'));
  const observations = capture();
  observations.dataClass = observations.manualRun.dataClass = observations.manualRun.sources[0].handoff.dataClass = 'private';
  const messagesFile = save('messages.json', observations);
  const museFiles = ['messenger', 'instagram'].map((source, index) => save(`${source}.json`, {
    schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source,
    retrievedAt: `2026-11-26T1${index}:00:00Z`, requestedPeriod: 'last 14 days', coverage: 'partial',
    gaps: ['Native enumeration unverified'], records: []
  }));
  const photoFiles = [0, 1].map(index => save(`facebook-${index}.json`, {
    schemaVersion: 1, dataClass: 'private', kind: 'facebook-profile-photo-assets',
    retrievedAt: `2026-11-26T0${index}:00:00Z`, observedAt: '2026-11-25T00:00:00Z',
    coverage: 'partial', profiles: []
  }));
  const gmailValue = { dataClass: 'private', source: 'email', account: 'owner@example.invalid',
    coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial', basis: 'Bounded header capture' },
    observations: [] };
  const gmailFile = save('gmail.json', gmailValue);
  const googleValue = { schemaVersion: 1, dataClass: 'private', kind: 'google-connections-photo-assets',
    observedAt: '2026-11-25T00:00:00Z', coverage: 'partial', connections: [] };
  const googleFile = save('google.json', googleValue);
  const run = (name: string, exportedAt?: string) => {
    const output = path.join(folder, name); fs.mkdirSync(output);
    const result = importContactCSV({ input, output, observationsFile: messagesFile, museFiles, photosFile: photoFiles,
      gmailFile, googlePhotosFile: googleFile, contactsExportedAt: exportedAt });
    const preview = path.join(output, 'preview');
    assert.equal(result.file, path.join(preview, 'dashboard.html'), 'the stable landing page stays dashboard.html');
    const home = fs.readFileSync(result.file, 'utf8');
    assert.match(home, /data-workspace-page="home"[^]*id="home-greeting"[^]*id="reach-out-heading"[^]*id="home-tag-heading"[^]*id="home-recent-heading"[^]*id="home-attention-heading"/);
    assert.doesNotMatch(home, /id="graph-heading"/);
    const html = fs.readFileSync(path.join(preview, 'sources.html'), 'utf8');
    const report = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
    assert.deepEqual(report.pageFiles, ['dashboard.html', 'reach-out.html', 'connections.html', 'people.html', 'activity.html', 'sources.html', 'link-people.html']);
    const data = JSON.parse(html.match(/<script id="preview-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
    assert.deepEqual(data.sources, report.sources);
    const visible = html.match(/<section class="source-overview" id="data-sources"[^>]*>([\s\S]*?)<\/section>/)[1];
    const card = (source: string) => visible.match(new RegExp(`<article class="fresh-card[^"]*" id="source-${source}"[\\s\\S]*?</article>`))[0];
    for (const source of report.sources) {
      assert.ok(visible.includes(source.label));
      const shown = card(['instagram', 'messenger'].includes(source.source) ? 'muse' : source.source);
      if (source.retrievedAt) {
        assert.ok(shown.includes(`data-age="${source.retrievedAt}"`), 'all pulls remain in technical details');
      } else {
        const evidence = shown.matchAll(/<div class="source-evidence"><small><strong>([^]*?)<\/strong>([^]*?)<\/small>/g);
        const entry = [...evidence].find(([, label]) => label === source.label);
        assert.ok(entry, `missing saved evidence for ${source.label}`);
        assert.equal(entry[2], ': retrieval date unknown', 'no build or file time stands in for a missing retrieval time');
      }
    }
    assert.ok(!visible.includes('2001-01-01'), 'mtime never supplies export time');
    for (const file of report.pageFiles) {
      const page = fs.readFileSync(path.join(preview, file), 'utf8');
      const summary = page.match(/<p class="source-summary">[^]*?<\/p>/g);
      assert.equal(summary?.length ?? 0, ['dashboard.html', 'connections.html'].includes(file) ? 0 : 1, file);
      if (file === 'sources.html') {
        assert.ok(summary, file);
        assert.ok(summary[0].includes(`Data from ${report.sources.length} sources`), file);
        assert.match(summary[0], /<a class="ui-link" href="#data-sources">Sources<\/a>/);
      } else if (summary) {
        assert.deepEqual(summary, ['<p class="source-summary"><a class="ui-link" href="sources.html">Sources</a></p>']);
      }
      if (file !== 'sources.html') {
        assert.equal(page.match(/<summary class="ui-disclosure">About this data<\/summary>/g)?.length ?? 0,
          ['people.html', 'activity.html'].includes(file) || file === 'connections.html' && page.includes('id="graph-guide"') ? 1 : 0, file);
      }
    }
    return report;
  };
  const unknown = run('unknown');
  assert.deepEqual(unknown.namingCoverage.perSource.find(row => row.source === 'instagram'),
    { source: 'instagram', named: 0, rawAddress: 0, unknown: 0, unmatchedEmail: 0, unmatchedPhone: 0, pendingCandidates: 0 });
  assert.deepEqual(unknown.sources.map(source => [source.source, source.retrievedAt]), [
    ['google-contacts', null], ['text-messages', now], ['messenger', '2026-11-26T10:00:00.000Z'],
    ['instagram', '2026-11-26T11:00:00.000Z'], ['email', null],
    ['facebook-photos-1', '2026-11-26T00:00:00.000Z'], ['facebook-photos-2', '2026-11-26T01:00:00.000Z'],
    ['google-photos', null]
  ]);
  assert.equal(unknown.observations.retrievedAt, now);
  assert.equal(unknown.museSources[0].retrievedAt, unknown.sources[2].retrievedAt);
  assert.equal(unknown.sources[1].asOf, now);
  assert.equal(unknown.sources[1].coverage.start, null);
  assert.equal(unknown.sources[4].coverage.start, '2026-11-01T00:00:00.000Z');
  assert.equal(unknown.sources[7].asOf, '2026-11-25T00:00:00.000Z', 'observation time is not retrieval time');
  assert.equal(unknown.exportedAt, null);
  save('gmail.json', { ...gmailValue, retrievedAt: now, asOf: '2026-11-25T00:00:00Z' });
  save('google.json', { ...googleValue, retrievedAt: now });
  const known = run('known', '2026-11-24T09:00:00-08:00');
  assert.equal(known.sources[0].retrievedAt, '2026-11-24T17:00:00.000Z');
  assert.equal(known.sources[4].retrievedAt, now);
  assert.equal(known.sources[4].asOf, '2026-11-25T00:00:00.000Z');
  assert.equal(known.gmail.retrievedAt, now);
  assert.equal(known.googlePhotos.retrievedAt, now);
  const cliOutput = path.join(folder, 'cli'); fs.mkdirSync(cliOutput);
  const cli = (await invokeCLI(path.join(__dirname, 'contact-csv.ts'), [
    '--input', input, '--output', cliOutput, '--contacts-exported-at', now]));
  assert.equal(cli.status, 2, cli.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(cliOutput, 'preview', 'contact-import.json'), 'utf8')).sources[0].retrievedAt, now);
  assert.throws(() => run('bad-export', 'not-a-time'), /contacts export time/);
  save('gmail.json', { ...gmailValue, retrievedAt: 'not-a-time' });
  assert.throws(() => run('bad-gmail'), /Gmail retrieval time/);
  save('gmail.json', gmailValue);
  save('google.json', { ...googleValue, retrievedAt: 'not-a-time' });
  assert.throws(() => run('bad-google'), /Google photo retrieval time/);
});

test('Muse recency stays separate from message counts and rejects invented native proof or content', t => {
  const folder = tempFolder(t, 'contact-muse-synthetic-');
  const file = path.join(folder, 'muse.private.json');
  const fixture = { schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    source: 'messenger', retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial',
    gaps: ['Synthetic source-reported recency, not native enumeration.'], records: [
      { chatType: 'one_to_one', reportedChatId: 'fixture-direct', participants: [{ name: '<script>fixture</script>', id: null }],
        reportedLatestSentAt: now, nativeEvidenceVerified: false },
      { chatType: 'group', reportedChatId: 'fixture-group', participants: [{ name: 'Group fixture', id: null }],
        reportedLatestSentAt: null, nativeEvidenceVerified: false }
    ] };
  fs.writeFileSync(file, JSON.stringify(fixture));
  const source = readMuseRecency(file, 'private');
  const html = workspaceHTML({ snapshot: projectGoogleCSV(bytes('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [source] });
  assert.ok(html.includes('One-to-one chat') && html.includes('Group chat'));
  assert.ok(html.includes('Latest sent as returned: Unknown'));
  assert.ok(!html.includes('<script>fixture</script>'));
  assert.match(html, /<summary class="ui-disclosure">Reported Messenger and Instagram activity<\/summary>/);
  for (const family of ['instagram', 'messenger']) {
    const card = html.match(new RegExp(`id="source-${family}"[^]*?</article>`))?.[0] ?? '';
    assert.match(card, /data-source-state="missing">Never imported</, `Muse is not native ${family} evidence`);
  }
  assert.throws(() => readMuseRecency(file, 'synthetic'), /Invalid bounded/);
  fixture.records[0].nativeEvidenceVerified = true;
  fs.writeFileSync(file, JSON.stringify(fixture));
  assert.throws(() => readMuseRecency(file, 'private'), /unverified native/);
  fixture.records[0].nativeEvidenceVerified = false;
  Object.assign(fixture.records[0].participants[0], { body: 'excluded fixture body' });
  fs.writeFileSync(file, JSON.stringify(fixture));
  assert.throws(() => readMuseRecency(file, 'private'), /unsupported fields/);
});

test('saved Muse snapshots repair group and participant names without changing correct names or source bytes', t => {
  const file = path.join(tempFolder(t, 'contact-muse-names-'), 'recency.json');
  const groupName = 'Fixture \u2764\ufe0f\u00a0Club', peer = 'Caf\u00e9', intact = '\u6d4b\u8bd5 \u{1f600}', invalid = 'Fixture \u00c3!';
  const ambiguous = ['CAF\u00c9\u00a0CLUB', 'CAF\u00c9\u00b7BAR', '\u00c2\u00a0Club'];
  const spaced = ['Jos\u00e9\u2002Fixture', 'Jos\u00e9\u00a0Fixture'];
  const escaped = (name: string) => Buffer.from(name).toString('latin1');
  const original = JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', kind: 'muse-reported-chat-recency',
    source: 'instagram', retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic'],
    records: [{ chatType: 'group', reportedChatId: 'fixture-group', groupName: escaped(groupName),
      participants: [escaped(peer), intact, invalid, ...ambiguous, escaped('Caf\u00e0'), ...spaced.map(escaped)]
        .map((name): { name: string; id: null } => ({ name, id: null })),
      reportedLatestSentAt: now, nativeEvidenceVerified: false }] });
  fs.writeFileSync(file, original);
  const [record] = readMuseRecency(file, 'synthetic').records;
  assert.equal(record.groupName, groupName);
  assert.deepEqual(record.participants.map(member => member.name), [peer, intact, invalid, ...ambiguous, 'Caf\u00e0', ...spaced]);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('versioned Muse sourceReply evidence preserves provenance without binding participant identities', t => {
  const folder = tempFolder(t, 'contact-muse-source-reply-');
  const file = path.join(folder, 'muse-source-reply.json');
  const fixture = {
    schemaVersion: 2, dataClass: 'synthetic', kind: 'muse-selected-sourceReply-evidence', source: 'messenger',
    localCapturedAt: '2026-11-27T14:00:00+02:00',
    sourceReply: {
      operation: 'selected-sourceReply', account: { id: 'account-fixture', evidence: { source: 'selected reply' } },
      selfIds: ['native-owner-fixture'],
      requestedWindow: { startInclusive: '2026-11-20T00:00:00Z', endExclusive: '2026-11-27T00:00:00Z', timeZone: 'UTC' },
      sourceSnapshotAt: '2026-11-27T11:58:00Z', sourceObservedAt: '2026-11-27T11:59:00Z',
      cursor: 'cursor-fixture', moreBefore: true, readCount: 2, remainingReferences: [{ nativeChatId: 'remaining-fixture' }],
      chats: [{ nativeChatId: 'native-chat-fixture', reportedChatId: 'reported-chat-fixture', chatType: 'group',
        groupName: 'Muse fixture group', ownerSentAt: '2026-11-26T09:00:00Z',
        lastActivityAt: '2026-11-26T10:00:00Z',
        participants: [
          { nativeParticipantId: 'native-owner-fixture', name: 'Owner fixture', isSelf: true,
            selfRoleEvidence: { source: 'explicit owner ID' } },
          { nativeParticipantId: 'native-peer-fixture', name: 'Peer fixture', isSelf: null,
            selfRoleEvidence: 'Role not stated' },
          { nativeParticipantId: 'native-peer-2-fixture', name: 'Second peer fixture', isSelf: false,
            selfRoleEvidence: 'Explicit non-owner role' }
        ] }]
    }
  };
  fs.writeFileSync(file, JSON.stringify(fixture));
  const source = readMuseRecency(file, 'synthetic');
  const evidence = source.nativeEvidence;
  assert.ok(evidence);
  assert.equal(evidence.localCapturedAt, fixture.localCapturedAt, 'the source capture time remains distinct and exact');
  assert.equal(source.retrievedAt, '2026-11-27T12:00:00.000Z', 'the preview retrieval clock uses the local capture time');
  assert.deepEqual(evidence.sourceReply.account, { id: 'account-fixture', evidence: { source: 'selected reply' } });
  assert.deepEqual(evidence.sourceReply.selfIds, ['native-owner-fixture']);
  assert.deepEqual(evidence.sourceReply.requestedWindow,
    { startInclusive: '2026-11-20T00:00:00Z', endExclusive: '2026-11-27T00:00:00Z', timeZone: 'UTC' });
  assert.deepEqual([evidence.sourceReply.sourceSnapshotAt, evidence.sourceReply.sourceObservedAt],
    ['2026-11-27T11:58:00Z', '2026-11-27T11:59:00Z']);
  assert.deepEqual([evidence.sourceReply.cursor, evidence.sourceReply.moreBefore, evidence.sourceReply.readCount,
    evidence.sourceReply.remainingReferences], ['cursor-fixture', true, 2, [{ nativeChatId: 'remaining-fixture' }]]);
  const chat = evidence.sourceReply.chats[0];
  assert.deepEqual([chat.nativeChatId, chat.reportedChatId], ['native-chat-fixture', 'reported-chat-fixture']);
  assert.deepEqual(chat.participants.map(participant => [participant.nativeParticipantId, participant.isSelf,
    participant.selfRoleEvidence]), [
    ['native-owner-fixture', true, { source: 'explicit owner ID' }],
    ['native-peer-fixture', null, 'Role not stated'],
    ['native-peer-2-fixture', false, 'Explicit non-owner role']
  ]);
  assert.equal(source.records[0].reportedLatestSentAt, '2026-11-26T09:00:00Z',
    'last activity is not substituted for the owner-sent timestamp');
  assert.deepEqual(source.records[0].participants, [], 'native participant IDs do not flow into automatic identity linking');
  assert.deepEqual(source.originalBytes, fs.readFileSync(file));
  const model = connectionModel({ observations: null, muse: [source] });
  assert.deepEqual(model.nodes, []);
  assert.equal(model.chats[0].latest, '2026-11-26T09:00:00Z');
  const html = workspaceHTML({ snapshot: projectGoogleCSV(bytes('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [source] });
  assert.doesNotMatch(html, /native-owner-fixture|native-peer-fixture|reported-chat-fixture|Owner fixture|Peer fixture/);
  assert.match(html, /Latest sent as returned: 2026-11-26T09:00:00Z/);

  const body = structuredClone(fixture) as Record<string, any>;
  body.sourceReply.chats[0].body = 'Excluded fixture body';
  fs.writeFileSync(file, JSON.stringify(body));
  assert.throws(() => readMuseRecency(file, 'synthetic'), /prohibited message content or credential fields/);
  for (const mutate of [
    (value: typeof fixture) => Object.assign(value, { notes: 'excluded fixture content' }),
    (value: typeof fixture) => Object.assign(value.sourceReply.account.evidence, { summary: 'excluded fixture content' }),
    (value: typeof fixture) => Object.assign(value.sourceReply.remainingReferences[0], { notes: 'excluded fixture content' }),
    (value: typeof fixture) => Object.assign(value.sourceReply.chats[0].participants[0].selfRoleEvidence,
      { notes: 'excluded fixture content' })
  ]) {
    const invalid = structuredClone(fixture);
    mutate(invalid);
    fs.writeFileSync(file, JSON.stringify(invalid));
    assert.throws(() => readMuseRecency(file, 'synthetic'), /unsupported fields/);
  }
});

test('Muse group names accept absent/null or bounded text only, preserve original metadata and reject content', t => {
  const folder = tempFolder(t, 'group-name-synthetic-');
  const file = path.join(folder, 'muse.json');
  const fixture = { schemaVersion: 1, dataClass: 'synthetic', kind: 'muse-reported-chat-recency',
    source: 'instagram', retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial',
    gaps: ['Synthetic gap'], records: [{ chatType: 'group', reportedChatId: 'fixture-group',
      participants: [{ name: 'Ada', id: null as null }, { name: 'Bo', id: null as null }], reportedLatestSentAt: null as null,
      nativeEvidenceVerified: false }] };
  const read = () => { fs.writeFileSync(file, JSON.stringify(fixture)); return readMuseRecency(file, 'synthetic'); };
  assert.equal(read().records[0].groupName, undefined);
  Object.assign(fixture.records[0], { groupName: null });
  assert.equal(read().records[0].groupName, null);
  Object.assign(fixture.records[0], { groupName: 'Instagram <Fixture> Circle' });
  const source = read();
  assert.equal(source.records[0].groupName, 'Instagram <Fixture> Circle');
  assert.deepEqual(source.originalBytes, fs.readFileSync(file));
  assert.match(workspaceHTML({ snapshot: projectGoogleCSV(bytes('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [source] }),
    /Instagram · Group chat · Instagram &lt;Fixture&gt; Circle/);
  for (const groupName of ['', ' ', 4, 'x'.repeat(201), { title: 'excluded' }]) {
    Object.assign(fixture.records[0], { groupName });
    assert.throws(read);
  }
  Object.assign(fixture.records[0], { groupName: 'x'.repeat(200) });
  assert.equal(read().records[0].groupName.length, 200);
  fixture.records[0].chatType = 'direct';
  assert.throws(read, /only for group chats/);
  fixture.records[0].chatType = 'group';
  Object.assign(fixture.records[0], { subject: 'excluded' });
  assert.throws(read, /unsupported fields/);
});
