import { cli as invokeCLI } from './fixtures.ts';
import { tempFolder } from './fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { projectGoogleCSV, contactSuggestions, importContactCSV } from './contact-csv.ts';
import { readGmailNames } from './gmail-metadata.ts';
import { projectGooglePeople, exactContact, identityCandidates, namingCoverage } from './preview-identities.ts';
import { connectionModel, readPeopleLinks } from './connection-graph.ts';
import { confirmPeopleLinks } from './people-links.ts';
import { readGmailMetadata } from './gmail-metadata.ts';
import type { GmailSource } from './gmail-metadata.ts';
import { validateObservations, readMuseRecency, renderDashboard, DASHBOARD_SCRIPT } from './contact-dashboard.ts';
import type { Observation } from './contact-dashboard.ts';
import type { ManualRun } from './manual-retrieval.ts';

const now = '2026-11-26T12:00:00.000Z';
const bytes = (csv: string) => Buffer.from(csv, 'utf8');
const csv = 'First Name,Middle Name,Last Name,E-mail 1 - Value,Phone 1 - Value,Notes\r\n' +
  '"Ada, Jr.",,Fixture,ada@example.invalid,+1 (202) 555-0100,"excluded fixture note, with ""quote""\r\nnewline"\r\n' +
  'Ada,,Fixture,other@example.invalid,+12025550100,excluded second note\r\n';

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
  const html = fs.readFileSync(path.join(preview, 'dashboard.html'), 'utf8');
  assert.ok(!html.includes('uninterpreted fixture header'));
  assert.ok(!html.includes('<Header> Fixture'));
  const graph = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.ok(graph.nodes.some(n => n.label === '<Header> Fixture' && /Gmail headers for single@example.invalid/.test(n.identityNote)));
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
  assert.ok(fs.readFileSync(first.file, 'utf8').includes('4 raw-address people'));
  const embedded = JSON.parse(fs.readFileSync(first.file, 'utf8')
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
  const selected = capture();
  selected.observedUiMetadata.selectedForRequestedWindow = [];
  assert.throws(() => validateObservations(selected, 'synthetic'), /window candidates/);
  const undeclared = capture();
  undeclared.observedUiMetadata.messages[0].threadUiId = 'undeclared-fixture-thread';
  assert.throws(() => validateObservations(undeclared, 'synthetic'), /source receipt/);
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

test('optional observed group metadata is bounded, group-only and display-only with legacy fallback', () => {
  const input = capture();
  input.manualRun.sources[0].handoff.pages[0].threads[0].kind = 'group';
  const groups = [{ threadUiId: 'fixture-thread', groupName: '<Fixture> Circle', memberNames: ['Fixture', 'Bo', 'Cy'] }];
  Object.assign(input.observedUiMetadata, { groupThreads: groups });
  const snapshot = projectGoogleCSV(bytes('Name\nFixture\n'), 'synthetic', now);
  const observations = validateObservations(input, 'synthetic');
  assert.deepEqual(observations.groupThreads, groups);
  const html = renderDashboard({ snapshot, observations, suggestions: [] });
  assert.match(html, /&lt;Fixture&gt; Circle/);
  assert.ok(!html.includes('<Fixture> Circle'));
  assert.match(html, /participants remain unlinked/);
  assert.equal([...html.matchAll(/<line [^>]*data-spoke=/g)].length, 1);
  assert.match(html, /<line class="spoke group line-hidden" data-spoke="group-c1"/);
  assert.doesNotMatch(html, /<line class="spoke (?:direct|text)"/);
  const graphOf = (html: string) => (html.match(/<svg id="connections-svg"[\s\S]*?<\/svg>/)?.[0] ?? '') +
    html.match(/<select id="conversation-filter">[\s\S]*?<\/select>/)[0] +
    (html.match(/<script id="connections-data" type="application\/json">[\s\S]*?<\/script>/)?.[0] ?? '');
  groups[0].memberNames = ['Ada', 'Bo', 'Cy'];
  const titledUnresolved = graphOf(renderDashboard({ snapshot, observations: validateObservations(input, 'synthetic'), suggestions: [] }));
  assert.doesNotMatch(titledUnresolved, /data-bubble=|Circle|<option value="fixture-thread"/, 'a title alone never shows an unresolved group');
  groups[0].groupName = null;
  const unresolved = graphOf(renderDashboard({ snapshot, observations: validateObservations(input, 'synthetic'), suggestions: [] }));
  assert.doesNotMatch(unresolved, /data-bubble=|Ada|<option value="fixture-thread"/, 'untitled groups with no saved contact stay hidden');
  groups[0].memberNames = ['Ada', '+1 (202) 555-0101', 'Cy'];
  const saved = projectGoogleCSV(bytes('Name,Phone 1 - Value\nAda Saved,+12025550101\n'), 'synthetic', now);
  const resolved = graphOf(renderDashboard({ snapshot: saved, observations: validateObservations(input, 'synthetic'), suggestions: [] }));
  assert.match(resolved, /<option value="fixture-thread">Ada Saved and 2 others · unlinked<\/option>/);
  assert.match(resolved, /<text class="node-label"[^>]*>Ada Saved and 2 others<\/text>/);
  assert.match(resolved, /<text class="initials"[^>]*>A<\/text>/, 'the group disc carries its resolved member initial, not GC');
  assert.doesNotMatch(resolved, /555|Ada,|Cy|>GC</, 'unresolved members and raw numbers are never shown');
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

test('offline dashboard renders contact evidence safely and executes its filters against the same observed dataset', () => {
  const snapshot = projectGoogleCSV(bytes('Name,E-mail 1 - Value,Notes\n"</script><script>bad()</script>",x@example.invalid,excluded\n'), 'synthetic', now);
  const observations = validateObservations(capture(), 'synthetic');
  const html = renderDashboard({ snapshot, observations, suggestions: [] });
  assert.ok(!html.includes('</script><script>bad()'));
  assert.ok(!html.includes('excluded'));
  assert.ok(html.includes("connect-src 'none'"));
  assert.ok(html.includes('Not included in this preview'));
  assert.ok(html.includes('No verified participant-number link'));
  assert.ok(html.includes('not exact native timestamps'));
  const data = JSON.parse(html.match(/<script id="preview-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const elements = new Map<string, { textContent: string; value: string; hidden: boolean; style: Record<string, string>;
    className: string; children: unknown[]; addEventListener: (name: string, listener: () => void) => void;
    replaceChildren: () => void; append: (...items: unknown[]) => void; setAttribute: () => void }>();
  const make = () => ({ textContent: '', value: '', hidden: false, style: {}, className: '', children: [],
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
  vm.runInNewContext(DASHBOARD_SCRIPT, { document });
  assert.equal(elements.get('inside-count').textContent, 1);
  assert.equal(elements.get('boundary-count').textContent, 1);
  assert.equal(elements.get('unknown-count').textContent, 1);
  assert.equal(elements.get('outgoing-count').textContent, 1);
  assert.equal(elements.get('incoming-count').textContent, 0, 'boundary candidates are not counted as confirmed in-window');
  assert.equal(elements.get('timeline').children.length, 14);
  elements.get('conversation-filter').value = 'missing-fixture-thread';
  filter();
  assert.equal(elements.get('inside-count').textContent, 0);
  assert.equal(elements.get('empty-chart').hidden, false);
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
  const result = importContactCSV({ input, output, gmailFile, timeZone: 'UTC' });
  assert.equal(graphFormats, 1, 'the graph calendar is initialized once, not again by dashboard rendering');
  const html = fs.readFileSync(result.file, 'utf8');
  const graph = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(graph.timeZone, 'UTC');
  const report = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));
  assert.equal(report.namingCoverage.perSource.find(source => source.source === 'google-contacts').named, 1);
});

test('dashboard reuses a supplied graph without interpreting graph inputs again', () => {
  const snapshot = projectGoogleCSV(bytes('Name\nFixture\n'), 'synthetic', now);
  const graph = connectionModel({ observations: null, timeZone: 'UTC', muse: [{ source: 'messenger', retrievedAt: now,
    records: [{ chatType: 'one_to_one', participants: [{ name: 'Fixture', id: null }], reportedLatestSentAt: now }] }] });
  const html = renderDashboard({ snapshot, observations: null, suggestions: [], graph, timeZone: 'Not/AZone' });
  const rendered = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(rendered, { nodes: graph.nodes, groups: graph.groups, chats: graph.chats, timeZone: graph.timeZone });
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
  assert.ok(!fs.readFileSync(path.join(preview, 'dashboard.html'), 'utf8').includes('excluded'));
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
    const html = fs.readFileSync(result.file, 'utf8');
    const report = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));
    const data = JSON.parse(html.match(/<script id="preview-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
    assert.deepEqual(data.sources, report.sources);
    const visible = html.match(/<section class="panel" id="data-sources">([\s\S]*?)<\/section>/)[1];
    for (const source of report.sources) {
      assert.ok(visible.includes(source.label));
      assert.ok(visible.includes(`Last pulled: ${source.retrievedAt ?? 'Unknown'}`));
    }
    assert.ok(!visible.includes('2001-01-01'), 'mtime never supplies export time');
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
  const html = renderDashboard({ snapshot: projectGoogleCSV(bytes('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [source] });
  assert.ok(html.includes('One-to-one chat') && html.includes('Group chat'));
  assert.ok(html.includes('Latest sent as returned: Unknown'));
  assert.ok(!html.includes('<script>fixture</script>'));
  assert.ok(html.includes('not message totals'));
  assert.ok(html.includes('Not included in this preview'), 'Instagram is not relabeled as Messenger');
  assert.throws(() => readMuseRecency(file, 'synthetic'), /Invalid bounded/);
  fixture.records[0].nativeEvidenceVerified = true;
  fs.writeFileSync(file, JSON.stringify(fixture));
  assert.throws(() => readMuseRecency(file, 'private'), /unverified native/);
  fixture.records[0].nativeEvidenceVerified = false;
  Object.assign(fixture.records[0].participants[0], { body: 'excluded fixture body' });
  fs.writeFileSync(file, JSON.stringify(fixture));
  assert.throws(() => readMuseRecency(file, 'private'), /unsupported fields/);
});

test('Muse group names accept absent/null or bounded text only, preserve original metadata and reject content', t => {
  const folder = tempFolder(t, 'group-name-synthetic-');
  const file = path.join(folder, 'muse.json');
  const fixture = { schemaVersion: 1, dataClass: 'synthetic', kind: 'muse-reported-chat-recency',
    source: 'instagram', retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial',
    gaps: ['Synthetic gap'], records: [{ chatType: 'group', reportedChatId: 'fixture-group',
      participants: [{ name: 'Ada', id: null }, { name: 'Bo', id: null }], reportedLatestSentAt: null,
      nativeEvidenceVerified: false }] };
  const read = () => { fs.writeFileSync(file, JSON.stringify(fixture)); return readMuseRecency(file, 'synthetic'); };
  assert.equal(read().records[0].groupName, undefined);
  Object.assign(fixture.records[0], { groupName: null });
  assert.equal(read().records[0].groupName, null);
  Object.assign(fixture.records[0], { groupName: 'Instagram <Fixture> Circle' });
  const source = read();
  assert.equal(source.records[0].groupName, 'Instagram <Fixture> Circle');
  assert.deepEqual(source.originalBytes, fs.readFileSync(file));
  assert.match(renderDashboard({ snapshot: projectGoogleCSV(bytes('Name\nFixture\n'), 'synthetic', now),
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
