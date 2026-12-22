import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { findBrowser } from '../../../scripts/fixtures.ts';
import { hash } from '../core/lib.ts';
import { cli, tempFolder } from '../dev/fixtures.ts';
import { readPeopleLinks } from '../links/link-files.ts';
import { readMuseRecency } from '../links/messages-observations.ts';
import { contactSnapshotGraph } from '../model/connection-graph.ts';
import { contactImportArgs, loadContactImport } from '../model/contact-import.ts';
import { dashboardSources, newestMuseExports, usableRetrievalTimes } from '../model/source-coverage.ts';
import { HOUSEHOLDS_TAB } from '../model/sheet-tables.ts';
import { detachedGroupDates, groupMemberCount } from '../preview/connection-network.ts';
import { importContactCSV } from '../preview/contact-csv.ts';
import { workspaceActivity } from '../preview/contact-dashboard.ts';
import { buildCoverageLedger } from '../preview/coverage-ledger.ts';
import { linkPeopleFile, prepareLinkPeople } from '../preview/link-people-data.ts';
import { importSourceSection } from '../preview/source-freshness.ts';
import { reachOutQueue } from '../preview/reach-out.ts';
import { projectIPhoneChat, readWhatsAppBatches, whatsappBatch, type Participant, type WhatsAppBatch } from './whatsapp-metadata.ts';

const account = '00000000-0000-4000-8000-000000000001';
const direct = '00000000-0000-4000-8000-000000000002';
const group = '00000000-0000-4000-8000-000000000003';
const buildAt = '2025-02-12T12:00:00.000Z';
const adaPhone = '+12025550100', ownerPhone = '+12025550101', sharedPhone = '+12025550102';
const ada: Participant = { name: 'Ada Alder', phone: adaPhone, self: false, days: [] };
const will: Participant = { name: 'Will Alder', phone: null, self: false, days: [] };
const lena: Participant = { name: 'Lena Fixture', phone: '+12025550103', self: false, days: [] };
const self: Participant = { name: 'Owner Fixture', phone: ownerPhone, self: true, days: [] };
const webBatch = (date: string, chats: WhatsAppBatch['chats']): WhatsAppBatch => ({
  schema: 'whatsapp-chat-days-v1', dataClass: 'private', method: 'web', account,
  retrievedAt: `${date}T12:00:00.000Z`, timeZone: 'UTC', chats
});
const chat = (id: string, kind: 'direct' | 'group', day: string, participants: WhatsAppBatch['chats'][number]['participants']) =>
  ({ id, kind, name: kind === 'group' ? 'Fixture group' : 'Fixture direct', participants, days: [day] });

test('WhatsApp Web saves only the selected metadata and refuses unsafe or unsupported layouts', async () => {
  const makePanel = (groupChat: boolean, problem?: 'unread' | 'drawer' | 'roster' | 'origin') => {
    const node = (fields: Record<string, string> = {}, find: Record<string, object[]> = {}) => ({
      children: [] as const, getClientRects: () => [1],
      getAttribute: (key: string) => fields[key] ?? null,
      querySelectorAll: (selector: string) => find[selector] ?? [],
      querySelector: () => problem === 'unread' ? {} : null,
      get textContent() { throw Error('Page content must not be read'); },
      click() { throw Error('Provider controls must not be clicked'); }
    });
    const title = (value: string) => node({ title: value });
    const adaRow = node({ 'data-self': 'false' }, {
      '[data-testid="participant-name"]': [title(ada.name)],
      '[data-testid="participant-phone"]': [title('+1 (202) 555-0100')]
    });
    const selfRow = node({ 'data-self': 'true' }, { '[data-testid="participant-name"]': [title('You')] });
    const roster = node({ 'data-participant-count': problem === 'roster' ? '3' : '2' },
      { '[data-testid="group-participant"]': [adaRow, selfRow] });
    const name = groupChat ? 'Fixture group' : ada.name, day = '2025-02-09';
    const row = node({ 'aria-selected': 'true', 'data-chat-key': 'fixture-chat' }, {
      '[data-testid="cell-frame-title"]': [title(name)],
      'time[data-testid="cell-frame-date"]': [node({ datetime: day })]
    });
    const drawer = node({ 'data-chat-key': problem === 'drawer' ? 'other-chat' : 'fixture-chat' }, {
      '[data-testid="chat-info-title"]': [title(name)],
      ...(groupChat ? { '[data-testid="group-info"]': [node({}, { '[data-testid="group-participants"]': [roster] })] } :
        { '[data-testid="contact-info"]': [adaRow] })
    });
    const downloads: { name: string; blob: Blob }[] = [];
    const module = { exports: {} };
    let blob: Blob;
    const root = node({}, { '#pane-side [role="row"][aria-selected="true"]': [row], '[data-testid="chat-info-drawer"]': [drawer] });
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'whatsapp-web.cjs'), 'utf8'), {
      module, Blob, location: { origin: problem === 'origin' ? 'https://example.invalid' : 'https://web.whatsapp.com' },
      document: { querySelectorAll: root.querySelectorAll, createElement(tag: string) {
          assert.equal(tag, 'a');
          return { download: '', click() { downloads.push({ name: this.download, blob }); } };
        } },
      crypto: { randomUUID: () => String(downloads.length + 1) }, setTimeout: () => {},
      URL: { createObjectURL(value: Blob) { blob = value; return 'blob:fixture'; }, revokeObjectURL() {} }
    });
    return { downloads, run: (module.exports as { whatsappWeb: (options: object) => unknown }).whatsappWeb };
  };
  const options = { mode: 'save', account, chatId: direct, alreadyRead: true, privateDownloadVerified: true };
  for (const problem of ['unread', 'drawer', 'roster', 'origin'] as const) {
    const { run, downloads } = makePanel(true, problem);
    assert.throws(() => run(options), /capture stopped/);
    assert.equal(downloads.length, 0);
  }
  const { run, downloads } = makePanel(false);
  assert.match(JSON.stringify(run({ mode: 'estimate' })), /zero requests.*about a minute/);
  assert.throws(() => run({ ...options, alreadyRead: false }), /capture stopped/);
  assert.throws(() => run({ ...options, privateDownloadVerified: false }), /capture stopped/);
  run(options);
  run(options);
  assert.notEqual(downloads[0].name, downloads[1].name);
  assert.deepEqual(whatsappBatch(JSON.parse(await downloads[0].blob.text())).chats,
    [{ ...chat(direct, 'direct', '2025-02-09', [ada]), name: ada.name }]);
  const panel = makePanel(true);
  panel.run({ ...options, chatId: group });
  assert.deepEqual(whatsappBatch(JSON.parse(await panel.downloads[0].blob.text())).chats,
    [chat(group, 'group', '2025-02-09', [ada, { name: 'You', phone: null, self: true, days: [] }])]);
  const fallback = makePanel(true, 'drawer');
  fallback.run({ ...options, chatId: group, explicitDay: '2025-02-09', reviewed: {
    name: 'Fixture group', kind: 'group', participants: [ada, self].map(({ days, ...person }) => person)
  } });
  assert.deepEqual(whatsappBatch(JSON.parse(await fallback.downloads[0].blob.text())).chats,
    [chat(group, 'group', '2025-02-09', [ada, self])]);
});

test('WhatsApp iPhone projection saves activity days but never content or unobserved group members', async t => {
  const folder = tempFolder(t, 'whatsapp-txt-fixture-');
  const txt = path.join(folder, 'fixture.txt'), ledgerFile = path.join(folder, 'fixture-ledger.json'), output = path.join(folder, 'out');
  fs.mkdirSync(output);
  const bytes = Buffer.from('[3/2/25, 23:05:54] Display Ada: discarded message\r\n' +
    '[4/2/25, 09:20:00] Display Will: discarded lookalike continuation\r\n' +
    '[8/2/2025, 12:01:03\u202fAM] Display Owner: discarded media placeholder\r\n' +
    '[8/2/2025, 1:30:01 PM] Display Ada: discarded message again');
  const ledger = { schema: 'whatsapp-iphone-days-ledger-v1', account, timeZone: 'UTC', dateOrder: 'DMY', sha256: hash(bytes),
    chat: { id: group, name: 'Fixture group', kind: 'group',
      participants: [ada, will, self].map(({ days, name, ...row }) => ({ sender: `Display ${name.split(' ')[0]}`, name, ...row })) },
    messageStarts: [1, 3, 4] };
  const expected = { ...chat(group, 'group', '2025-02-03', [
    { ...ada, days: ['2025-02-03', '2025-02-08'] }, { ...self, days: ['2025-02-08'] }
  ]), days: ['2025-02-03', '2025-02-08'] };
  assert.deepEqual(projectIPhoneChat(bytes, ledger, buildAt).chats, [expected]);
  const us = Buffer.from('[2/9/25, 3:30:00 PM] Display Owner: discarded direct message');
  const directLedger = { ...ledger, sha256: hash(us), dateOrder: 'MDY', messageStarts: [1], chat: {
    ...ledger.chat, id: direct, kind: 'direct', participants: [ledger.chat.participants[0], ledger.chat.participants[2]]
  } };
  assert.deepEqual(projectIPhoneChat(us, directLedger, buildAt).chats[0].days, ['2025-02-09']);
  assert.throws(() => projectIPhoneChat(bytes, { ...ledger, sha256: hash('wrong') }, buildAt), /WhatsApp metadata/);
  assert.throws(() => projectIPhoneChat(bytes, { ...ledger, messageStarts: [1, 1] }, buildAt), /WhatsApp metadata/);
  assert.throws(() => projectIPhoneChat(bytes, { ...ledger, chat: {
    ...ledger.chat, participants: ledger.chat.participants.slice(1)
  } }, buildAt), /WhatsApp metadata/);
  fs.writeFileSync(txt, bytes);
  fs.writeFileSync(ledgerFile, JSON.stringify(ledger));
  const result = await cli(path.join(__dirname, 'whatsapp-metadata.ts'), ['--txt', txt, '--ledger', ledgerFile, '--output', output]);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stdout, /Estimate: 0 provider calls[\s\S]*Saved one private batch/);
  assert.doesNotMatch(result.stdout + result.stderr, /Display|Alder|discarded/);
  const files = fs.readdirSync(output);
  assert.equal(files.length, 1);
  const raw = fs.readFileSync(path.join(output, files[0]), 'utf8');
  assert.doesNotMatch(raw, /messageStarts|Display|discarded/);
  assert.deepEqual(whatsappBatch(JSON.parse(raw)).chats, [expected]);
  assert.deepEqual(fs.readFileSync(txt), bytes);
});

test('WhatsApp Web batches and iPhone activity update a Sheet couple without leaking identity across group members', t => {
  const folder = tempFolder(t, 'whatsapp-preview-fixture-');
  const save = (name: string, value: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
    return file;
  };
  const sheetFile = save('sheet.json', {
    schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts', spreadsheetId: 'whatsapp-fixture',
    selectedTab: 'Fixture', retrievedAt: buildAt, asOf: buildAt, tabs: [
      { title: 'Fixture', values: [
        ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses', 'Source CSV rows', 'Household (review)'],
        ['ada', ada.name, [], [], [{ label: 'Mobile', value: adaPhone }], [], [2], 'couple'],
        ['william', 'William Alder', [], [], [], [], [3], 'couple'],
        ['owner', self.name, [], [], [{ label: 'Mobile', value: ownerPhone }], [], [4]],
        ['wrong', 'Wrong Fixture', [], [], [], [], [5]],
        ['same-a', 'Same Fixture', [], [], [{ label: 'Home', value: sharedPhone }], [], [6]],
        ['same-b', 'Same Fixture', [], [], [{ label: 'Home', value: sharedPhone }], [], [7]],
        ['lena', lena.name, [], [], [{ label: 'Mobile', value: lena.phone }], [], [8]]
      ] },
      { title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['couple', 'Fixture couple']] }
    ]
  });
  const first = webBatch('2025-02-03', [chat(group, 'group', '2025-02-03', [ada, will, lena, self])]);
  const last = webBatch('2025-02-09', [
    chat(group, 'group', '2025-02-09', [will, self, { name: 'Same Fixture', phone: sharedPhone, self: false, days: [] }]),
    chat(direct, 'direct', '2025-02-06', [{ ...ada, name: 'Wrong Fixture' }])
  ]);
  const txt = Buffer.from('[7/2/25, 20:05:54] Display Ada: discarded message');
  const iphone = projectIPhoneChat(txt, { schema: 'whatsapp-iphone-days-ledger-v1', account, timeZone: 'UTC',
    dateOrder: 'DMY', sha256: hash(txt), messageStarts: [1], chat: {
      id: group, kind: 'group', name: 'Fixture group', participants: [
        { name: ada.name, phone: null, self: false, sender: 'Display Ada' },
        { name: self.name, phone: ownerPhone, self: true, sender: 'Display Owner' }
      ]
    } }, '2025-02-10T12:00:00.000Z');
  const files = [save('web-first.json', first), save('web-last.json', last), save('iphone.json', iphone)];
  const output = path.join(folder, 'out');
  fs.mkdirSync(output);
  const { options } = contactImportArgs(['--sheet', sheetFile, '--output', output, '--time-zone', 'UTC',
    ...[...files, files[0]].flatMap(file => ['--whatsapp', file])], [], 'Invalid fixture arguments');
  const imported = loadContactImport(options);
  assert.deepEqual(imported.whatsapp.batches.map(batch => batch.originalBytes), files.map(file => fs.readFileSync(file)));
  const graphFor = (peopleLinks = imported.peopleLinks, source = imported) => contactSnapshotGraph({
    ...source, peopleLinks, buildAt, collectLinkEvidence: true
  });
  const graph = graphFor();
  const { reachOut, reachOutDisplay, groupDates, activityData, connectionsByContact } = workspaceActivity({
    ...imported, graph, buildAt, suggestions: []
  });
  const directoryKey = (label: string) => imported.snapshot.contacts.find(row => row.displayName === label).sourceKey;
  const adaKey = directoryKey(ada.name), willKey = directoryKey('William Alder');
  const couple = reachOut.candidates.find(row => row.label === 'Fixture couple');
  assert.deepEqual(couple.members.map(member => [member.name, member.direct[0]?.day]).sort(),
    [[ada.name, '2025-02-06'], ['William Alder', undefined]]);
  assert.equal(groupDates.get(adaKey)?.[0].day, '2025-02-07');
  assert.equal(groupDates.get(adaKey)?.[0].size, null);
  assert.equal(groupDates.get(adaKey)?.[0].nameMatched, true);
  assert.equal(groupDates.get(willKey)?.[0].day, '2025-02-09');
  assert.equal(groupDates.get(willKey)?.[0].size, 2);
  assert.equal(groupDates.get(willKey)?.[0].nameMatched, true);
  assert.equal(reachOutDisplay.sharedActivity[directoryKey(lena.name)]?.day, '2025-02-03');
  assert.equal(activityData.find(row => row.direct && row.platform === 'whatsapp')?.contactKey, adaKey);
  assert.ok(!reachOut.candidates.flatMap(row => row.members).some(member => member.name === self.name));
  const detailDates = new Map(detachedGroupDates(graph));
  for (const [key, day] of [[adaKey, '2025-02-07'], [willKey, '2025-02-09']]) {
    const node = graph.nodes.find(row => row.id === connectionsByContact.get(key));
    assert.equal(node.lastActivity, day);
    assert.ok(node.ring !== null);
    const chat = graph.chats.find(row => row.platform === 'whatsapp' && row.kind === 'group');
    assert.ok(chat);
    assert.equal(groupMemberCount(chat).wording, '2 members in last Web capture');
    assert.ok(chat.groupActivity.members.some(([id, memberDay]) => id === node.id && memberDay === day));
    assert.deepEqual(detailDates.get(node.id)?.map(([id, day]) => [id, day]), [[chat.id, day]]);
  }
  const coverage = buildCoverageLedger(imported, graph, buildAt);
  assert.equal(coverage.sources.find(row => row.source === 'whatsapp').captured, 2);
  assert.equal(coverage.unusedEvidence.groupMemberDate, 0);

  const savedTexts = save('muse-text.json', {
    schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'text-messages',
    retrievedAt: buildAt, requestedPeriod: '2025-02-01 to 2025-02-12', coverage: 'partial',
    gaps: ['Only one conversation was returned'], records: [{ chatType: 'direct', groupName: null, reportedChatId: null,
      participants: [{ id: adaPhone, name: null }], reportedLatestSentAt: '2025-02-11T22:15:00-05:00',
      nativeEvidenceVerified: false }]
  });
  const mixed = loadContactImport({ ...options, museFiles: [savedTexts] });
  const mixedActivity = workspaceActivity({ ...mixed, graph: graphFor(mixed.peopleLinks, mixed), buildAt, suggestions: [] });
  const tagActivity = (key: string) => mixedActivity.activityByContact.get(mixed.snapshot.contacts.find(row => row.sourceKey === key).id);
  assert.equal(tagActivity(adaKey)?.day, '2025-02-11');
  assert.equal(tagActivity(willKey)?.day, '2025-02-09');
  assert.equal(mixedActivity.groupDates.get(adaKey)?.[0].day, '2025-02-07');

  assert.ok(!graph.nodes.some(row => row.label === 'Same Fixture' && row.sheetContactKey));
  const review = prepareLinkPeople(imported, graph);
  const inferred = review.rows.find(row => row.label === 'William Alder');
  assert.equal(inferred.autoJoin?.reason, 'nickname');
  const rejected = readPeopleLinks(save('separated.json', linkPeopleFile(review,
    [{ person: inferred.key, contact: willKey, kind: 'rejected' }], buildAt)), 'private');
  const apart = graphFor(rejected);
  assert.ok(apart.nodes.some(row => row.label === will.name && !row.sheetContactKey && row.lastActivity === '2025-02-09'));
  assert.ok(!apart.nodes.some(row => row.sheetContactKey === willKey && row.platforms.includes('whatsapp')));
  const recapture = (day: string, peer: Participant) => save(`web-${day}.json`, webBatch(day, [chat(group, 'group', day, [peer, self])]));
  const source = loadContactImport({ ...options, whatsappFiles: [...files, recapture('2025-02-10', will),
    recapture('2025-02-11', { ...will, name: 'Bill Alder' })] });
  const stillApart = graphFor(rejected, source);
  assert.ok(!stillApart.nodes.some(row => row.sheetContactKey === willKey && row.platforms.includes('whatsapp')));
  for (const day of ['2025-02-10', '2025-02-11'])
    assert.ok(stillApart.nodes.some(row => !row.sheetContactKey && row.rejectedSheetLinks?.includes(willKey) && row.lastActivity === day));
});

test('a phone-less WhatsApp roster cannot inherit the earlier phone match of a namesake', t => {
  const folder = tempFolder(t, 'whatsapp-namesakes-');
  const input = path.join(folder, 'contacts.csv'), output = path.join(folder, 'out');
  fs.mkdirSync(output);
  fs.writeFileSync(input, `First Name,Last Name,Phone 1 - Value\nAda,Alder,${adaPhone}\nAda,Alder,${lena.phone}\n`);
  const first = webBatch('2025-02-03', [chat(group, 'group', '2025-02-03', [ada, self])]);
  const last = webBatch('2025-02-09', [chat(group, 'group', '2025-02-09', [{ ...ada, phone: null }, self])]);
  const files = [first, last].map((batch, index) => {
    const file = path.join(folder, `batch-${index}.json`);
    fs.writeFileSync(file, JSON.stringify(batch));
    return file;
  });
  const imported = loadContactImport({ input, output, timeZone: 'UTC', whatsappFiles: files });
  const graph = contactSnapshotGraph({ ...imported, buildAt });
  const { groupDates } = workspaceActivity({ ...imported, graph, buildAt, suggestions: [] });
  assert.deepEqual(imported.snapshot.contacts.map(row => groupDates.get(row.sourceKey)?.[0].day), ['2025-02-03', undefined]);
  assert.ok(graph.nodes.some(row => row.label === ada.name && row.lastActivity === '2025-02-09'),
    'the newer observation is kept separately rather than lost');
});

test('same-day WhatsApp Web rosters use each member\'s observed size for reminder timing', t => {
  const folder = tempFolder(t, 'whatsapp-roster-size-');
  const input = path.join(folder, 'contacts.csv'), output = path.join(folder, 'out');
  fs.mkdirSync(output);
  fs.writeFileSync(input, `First Name,Last Name,Phone 1 - Value\nAda,Alder,${adaPhone}\nLena,Fixture,${lena.phone}\n`);
  const day = '2025-02-03';
  const others = Array.from({ length: 11 }, (_, index) => ({ ...will, name: `Fixture Peer ${index}` }));
  const files = [
    webBatch(day, [chat(direct, 'direct', '2025-01-01', [ada]), chat(group, 'group', day, [ada, lena, ...others, self])]),
    webBatch('2025-02-04', [chat(group, 'group', day, [lena, will, self])])
  ].map((batch, index) => {
    const file = path.join(folder, `batch-${index}.json`);
    fs.writeFileSync(file, JSON.stringify(batch));
    return file;
  });
  const imported = loadContactImport({ input, output, timeZone: 'UTC', whatsappFiles: files });
  const graph = contactSnapshotGraph({ ...imported, buildAt });
  const { groupDates, reachOut } = workspaceActivity({ ...imported, graph, buildAt, suggestions: [] });
  const room = graph.chats.find(row => row.kind === 'group');
  assert.ok(room);
  assert.equal(groupMemberCount(room).wording, '2 members in last Web capture');
  assert.deepEqual(imported.snapshot.contacts.map(contact => {
    const latest = groupDates.get(contact.sourceKey)?.[0];
    return [latest?.day, latest?.size];
  }), [[day, 13], [day, 2]]);
  const suggestsAda = (today: string) => reachOutQueue(reachOut, {}, today).some(row =>
    row.category === 'reconnect' && row.members.some(member => member.name === ada.name));
  assert.equal(suggestsAda('2025-03-04'), false);
  assert.equal(suggestsAda('2025-03-05'), true);
});

test('a TXT sender is not a known small group, and display freshness uses the newest save of each chat', t => {
  const folder = tempFolder(t, 'whatsapp-freshness-');
  const input = path.join(folder, 'contacts.csv'), output = path.join(folder, 'out');
  fs.mkdirSync(output);
  fs.writeFileSync(input, `First Name,Last Name,Phone 1 - Value\nAda,Alder,${adaPhone}\n`);
  const old = webBatch('2025-01-01', [chat(direct, 'direct', '2025-01-01', [ada])]);
  const fresh = webBatch('2025-02-09', [chat(direct, 'direct', '2025-01-01', [ada])]);
  const txtBatch: WhatsAppBatch = {
    ...webBatch('2025-01-05', [chat(group, 'group', '2025-01-05', [{ ...ada, days: ['2025-01-05'] }, self])]),
    method: 'iphone-txt'
  };
  const files = [old, fresh, txtBatch].map((batch, index) => {
    const file = path.join(folder, `batch-${index}.json`);
    fs.writeFileSync(file, JSON.stringify(batch));
    return file;
  });
  const load = (whatsappFiles: string[]) => loadContactImport({ input, output, timeZone: 'UTC', whatsappFiles });
  const sources = (imported: ReturnType<typeof load>) => importSourceSection(imported.sources.filter(row => row.source === 'whatsapp'), buildAt, 'UTC')
    .match(/<article[^>]*id="source-whatsapp"[^]*?<\/article>/)?.[0] ?? '';
  const recaptured = load(files.slice(0, 2));
  assert.match(sources(recaptured), /data-source-state="recent"/);
  assert.match(sources(recaptured), /Saved batch 1: Jan 1, 2025[^\n]*newer saves available/);
  const partial = load(files);
  assert.match(sources(partial), /data-source-state="stale"/);
  const graph = contactSnapshotGraph({ ...partial, buildAt });
  const coverage = buildCoverageLedger(partial, graph, buildAt);
  assert.equal(coverage.sources.find(row => row.source === 'whatsapp')?.asOf, '2025-01-05');
  const room = graph.chats.find(row => row.kind === 'group');
  assert.ok(room);
  assert.equal(groupMemberCount(room).wording, 'Member count unknown');
  const { reachOut } = workspaceActivity({ ...partial, graph, buildAt, suggestions: [] });
  assert.ok(!reachOutQueue(reachOut, {}, '2025-02-03').some(row => row.category === 'reconnect'));
  assert.ok(reachOutQueue(reachOut, {}, '2025-02-04').some(row =>
    row.category === 'reconnect' && row.members.some(member => member.name === ada.name) && /Jan 5.*Fixture group/.test(row.evidence)));
});

test('browser sorts WhatsApp Chats by member date and leaves undated membership under Date unknown', async t => {
  if (!findBrowser()) return t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
  const folder = tempFolder(t, 'whatsapp-history-');
  const input = path.join(folder, 'contacts.csv'), output = path.join(folder, 'out');
  fs.writeFileSync(input, `First Name,Last Name,Phone 1 - Value\nAda,Alder,${adaPhone}\nLena,Fixture,${lena.phone}\n`);
  fs.mkdirSync(output);
  const batches = [
    webBatch('2025-02-03', [chat(group, 'group', '2025-02-03', [ada, self])]),
    webBatch('2025-02-09', [chat(group, 'group', '2025-02-09', [will, self]), chat(direct, 'direct', '2025-02-06', [ada])]),
    webBatch('2025-02-10', [{ ...chat(group, 'group', '2025-02-09', [lena, self]), days: [] }])
  ];
  const whatsappFiles = batches.map((batch, index) => {
    const file = path.join(folder, `batch-${index}.json`);
    fs.writeFileSync(file, JSON.stringify(batch));
    return file;
  });
  importContactCSV({ input, output, whatsappFiles, timeZone: 'UTC' });
  const file = path.join(output, 'preview', 'connections.html');
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, pathToFileURL(file).href, 1280, 900);
    const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
      returnByValue: true, awaitPromise: true, expression: `(async()=>{
const doc=document,win=window;
await win.heartbeatConnectionsReady;
const chart=JSON.parse(doc.getElementById('connections-data').textContent);
const older=doc.getElementById('older-filter');if(!older.checked)older.click();
const settle=()=>new Promise(resolve=>win.requestAnimationFrame(()=>win.requestAnimationFrame(resolve)));
const select=async id=>{
  doc.querySelector('[data-network-node="'+id+'"]').dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
  await settle();
};
const dates=()=>[...doc.querySelectorAll('#connection-chats time')].map(time=>time.dateTime);
await select(chart.nodes.find(n=>n.label==='Ada Alder').id);
const ordered=dates().join(',')==='2025-02-06,2025-02-03';
await select(chart.groups.find(n=>n.label==='Fixture group').id);
const roomDate=dates().join(',')==='2025-02-09';
const lena=chart.nodes.find(n=>n.label==='Lena Fixture');
doc.querySelector('#connection-members [data-member="'+lena.id+'"]').click();
await settle();
const undated=!dates().length&&doc.querySelector('#connection-undated .connection-chat-title')?.textContent==='Fixture group';
return {ordered,undated,roomDate};
})()` }, sessionId);
    assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
    assert.deepEqual(result.value, { ordered: true, undated: true, roomDate: true });
  });
});

test('WhatsApp preview retains only canonical metadata bytes and exposes the verified Sources guide', t => {
  const folder = tempFolder(t, 'whatsapp-csv-fixture-');
  const input = path.join(folder, 'contacts.csv'), batch = path.join(folder, 'days.json'), output = path.join(folder, 'out');
  fs.writeFileSync(input, `First Name,Last Name,Phone 1 - Value\nAda,Alder,${adaPhone}\nWill,Alder,\n`);
  fs.mkdirSync(output);
  const value = webBatch('2025-02-09', [chat(direct, 'direct', '2025-02-09', [will]), chat(group, 'group', '2025-02-09', [ada])]);
  const encoded = JSON.stringify(value, null, 2);
  fs.writeFileSync(batch, encoded.replace('"name": "Fixture direct"', '"name": "discarded message", "name": "Fixture direct"'));
  assert.throws(() => readWhatsAppBatches([batch]), /WhatsApp metadata/);
  fs.writeFileSync(batch, encoded);
  importContactCSV({ input, output, whatsappFiles: [batch, batch], timeZone: 'UTC' });
  const preview = path.join(output, 'preview');
  const read = (name: string) => fs.readFileSync(path.join(preview, name), 'utf8');
  const { whatsapp } = JSON.parse(read('contact-import.json'));
  assert.deepEqual([whatsapp.coverage, whatsapp.chats, whatsapp.batches.length], ['partial', 2, 1]);
  assert.equal(read(whatsapp.batches[0].file), encoded);
  assert.match(read('sources.html'), /id="source-whatsapp"[\s\S]*#whatsapp-setup">WhatsApp setup guide/);
  assert.match(read('activity.html'), /Will Alder[\s\S]*WhatsApp . Direct chat . matched by name/u);
  assert.match(read('connections.html'), /"memberDatesOnly":true/);
});

const phoneReport = (retrievedAt: string, records: unknown[], gap = 'Some chats were not returned.') => ({
  schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'whatsapp', retrievedAt,
  requestedPeriod: 'February 2025', coverage: 'partial', gaps: [gap], records
});
const reportedChat = (id: string, groupName: string | null, at: string | null, participants: Participant[]) => ({
  chatType: groupName === null ? 'direct' : 'group', reportedChatId: id, groupName, reportedLatestSentAt: at,
  participants: participants.map(({ name, phone }) => ({ name, phone })), nativeEvidenceVerified: false
});

test('WhatsApp recency from two phones merges with Web and keeps each group roster dated separately', t => {
  const folder = tempFolder(t, 'muse-whatsapp-fixture-');
  const save = (name: string, content: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(content, null, 2));
    return file;
  };
  const numberedWill = { ...will, phone: sharedPhone };
  const input = path.join(folder, 'contacts.csv'), output = path.join(folder, 'out');
  fs.writeFileSync(input, `Name,Phone 1 - Value\n${ada.name},${adaPhone}\n${will.name},${sharedPhone}\n${lena.name},${lena.phone}\n`);
  fs.mkdirSync(output);
  const web = save('web.json', webBatch('2025-02-03', [
    chat(group, 'group', '2025-02-03', [ada, numberedWill, lena, self]), chat(direct, 'direct', '2025-02-03', [ada, self])
  ]));
  const first = save('first.json', phoneReport('2025-02-11T11:00:00Z', [
    reportedChat('device-one-a', null, '2025-02-11T00:05:00+02:00', [ada]),
    reportedChat('device-one-b', 'Fixture group', '2025-02-08', [ada, numberedWill])
  ]));
  const laterAt = '2025-02-10T20:30:00-06:00';
  const groupAt = '2025-02-12T00:30:00+14:00';
  const second = save('second.json', phoneReport('2025-02-12T11:00:00Z', [
    reportedChat('device-two-a', null, laterAt, [{ ...ada, name: 'Another Display Name', phone: '(202) 555-0100' }]),
    reportedChat('device-two-b', 'Fixture group', groupAt, [numberedWill, ada])
  ], 'No older chats were returned from phone two.'));
  const options = { input, output, whatsappFiles: [web], museFiles: [first, second], timeZone: 'UTC' };
  const imported = loadContactImport(options);
  const graphFor = (buildAt: string) => contactSnapshotGraph({ ...imported, buildAt });
  const graph = graphFor(buildAt);
  const chats = graph.chats.filter(chat => chat.platform === 'whatsapp');
  assert.equal(chats.length, 2);
  const directChat = chats.find(chat => chat.kind === 'one-to-one');
  const groupChat = chats.find(chat => chat.kind === 'group');
  assert.deepEqual([directChat.latest, directChat.latestMuseAt], ['2025-02-10', laterAt]);
  const earlierChat = graphFor('2025-02-11T01:00:00Z').chats.find(chat => chat.kind === 'one-to-one');
  assert.equal(earlierChat.latestMuseAt, '2025-02-11T00:05:00+02:00');
  assert.deepEqual(Object.fromEntries(groupChat.groupActivity.members.map(([id, day]) =>
    [graph.nodes.find(node => node.id === id).label, day])),
  { [ada.name]: '2025-02-12', [will.name]: '2025-02-12', [lena.name]: '2025-02-03' });
  assert.equal(graph.nodes.find(node => node.label === will.name).lastActivity, '2025-02-12');
  assert.equal(graph.nodes.find(node => node.label === lena.name).lastActivity, '2025-02-03');
  const willKey = imported.snapshot.contacts.find(contact => contact.displayName === will.name).sourceKey;
  for (const [asOf, at, day] of [
    ['2025-02-11T11:00:00Z', groupAt, '2025-02-12'], ['2025-02-11T10:00:00Z', null, '2025-02-08']
  ] as const) {
    const { groupDates } = workspaceActivity({ ...imported, suggestions: [], buildAt: asOf });
    const [row] = groupDates.get(willKey);
    assert.deepEqual([row.day, row.at, row.sourceLocalDay, row.source], [day, at, at ? true : undefined, 'WhatsApp']);
    assert.equal(buildCoverageLedger(imported, graphFor(asOf), asOf).unusedEvidence.groupMemberDate, 0);
  }
  assert.equal(buildCoverageLedger(imported, graph, buildAt).sources.find(row => row.source === 'whatsapp').captured, 2);

  importContactCSV(options);
  const read = (name: string) => fs.readFileSync(path.join(output, 'preview', name), 'utf8');
  const receipt: { museSources: { file: string }[]; sources: { source: string; retrievals: { label: string }[] }[] } =
    JSON.parse(read('contact-import.json'));
  assert.deepEqual(receipt.museSources.map(({ file }) => file), ['muse-whatsapp.original.json', 'muse-whatsapp-2.original.json']);
  receipt.museSources.forEach(({ file }, index) => assert.equal(read(file), fs.readFileSync([first, second][index], 'utf8')));
  assert.deepEqual(receipt.sources.filter(({ source }) => source !== imported.snapshot.source).map(({ source, retrievals }) =>
    [source, retrievals.map(({ label }) => label)]), [['whatsapp', ['Saved batch 1', 'Muse phone file 1', 'Muse phone file 2']]]);
  // Phone two re-observes every chat, so only its save drives freshness; earlier saves stay listed.
  assert.deepEqual(imported.sources.find(({ source }) => source === 'whatsapp').retrievals.map(row => !!row.superseded),
    [true, true, false]);
  assert.match(read('sources.html'), /No older chats were returned from phone two/);
  assert.doesNotMatch(read('activity.html'), /Reported Messenger and Instagram activity/);
});

test('WhatsApp merges reviewed TXT days without assigning its sender dates to the Muse roster', t => {
  const folder = tempFolder(t, 'muse-whatsapp-txt-');
  const write = (name: string, value: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const batch = write('batch.json', {
    ...webBatch('2025-02-10', [chat(group, 'group', '2025-02-09', [{ ...ada, days: ['2025-02-09'] }])]),
    method: 'iphone-txt'
  });
  const file = write('phone.json', phoneReport(buildAt, [
    reportedChat('phone-group', 'Fixture group', '2025-02-08', [ada, lena])
  ]));
  const whatsapp = readWhatsAppBatches([batch], [readMuseRecency(file, 'private')]);
  const graph = contactSnapshotGraph({ snapshot: { contacts: [] }, observations: null, whatsapp, timeZone: 'UTC', buildAt });
  assert.equal(whatsapp.chats.size, 1);
  assert.deepEqual(Object.fromEntries(graph.nodes.map(node => [node.label, node.lastActivity])),
    { [ada.name]: '2025-02-09', [lena.name]: '2025-02-08' });
  assert.equal(graph.chats[0].groupActivity.size, null);
});

test('daily WhatsApp exports date contact by newest activity and fall back to the owner\'s last send', t => {
  const file = path.join(tempFolder(t, 'muse-whatsapp-daily-'), 'whatsapp-2025-02-12.json');
  fs.writeFileSync(file, JSON.stringify({ ...phoneReport('2025-02-12T07:00:00.654321-05:00', [
    { ...reportedChat('daily-group', 'Fixture group', '2025-02-01T09:00:00.000001-05:00', [ada]),
      lastActivityAt: '2025-02-11T10:30:00.123456-05:00' },
    reportedChat('daily-direct', null, '2025-02-07T08:00:00.500000-05:00', [lena])
  ]), selfIds: [] }));
  const whatsapp = readWhatsAppBatches([], [readMuseRecency(file, 'private')]);
  const graph = contactSnapshotGraph({ snapshot: { contacts: [] }, observations: null, whatsapp, timeZone: 'UTC', buildAt });
  assert.deepEqual(Object.fromEntries(graph.nodes.map(node => [node.label, node.lastActivity?.slice(0, 10)])),
    { [ada.name]: '2025-02-11', [lena.name]: '2025-02-07' });
});

test('the newest daily WhatsApp export drives the refresh check even when it lists no chats', t => {
  const folder = tempFolder(t, 'muse-whatsapp-empty-');
  const reports = [['whatsapp-2025-02-08.json', [reportedChat('daily-direct', null, '2025-02-07', [lena])]],
    ['whatsapp-2025-02-09.json', []]].map(([name, records]) => {
    const file = path.join(folder, name as string);
    fs.writeFileSync(file, JSON.stringify({ ...phoneReport(`${(name as string).slice(9, 19)}T07:00:00.000000-05:00`,
      records as ReturnType<typeof reportedChat>[]), selfIds: [] }));
    return readMuseRecency(file, 'private');
  });
  const whatsapp = readWhatsAppBatches([], reports);
  const snapshot = { source: 'contacts-csv', contacts: [] as unknown[], exportedAt: null as string | null } as never;
  const sources = dashboardSources({ snapshot, observations: null, whatsapp, muse: [], photoRounds: [] });
  const card = sources.find(({ family }) => family === 'whatsapp');
  assert.deepEqual(card?.retrievals?.map(row => !!row.superseded), [true, false]);
  assert.deepEqual(card && usableRetrievalTimes(card), [reports[1].retrievedAt], 'an older archive cannot trigger the 14-day warning');
  const daily = newestMuseExports(sources).get('whatsapp');
  assert.deepEqual([daily?.museExportDay, daily?.retrievedAt], ['2025-02-09', reports[1].retrievedAt]);
});

test('WhatsApp does not join differently named groups with the same visible peers', t => {
  const folder = tempFolder(t, 'muse-whatsapp-partial-');
  const write = (name: string, value: unknown) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const peers = [ada, lena];
  const web = write('web.json', webBatch('2025-02-03', [chat(group, 'group', '2025-02-03', peers)]));
  const reports = ['Reading group', 'Weekend group'].map((title, index) => {
    const file = write(`phone-${index}.json`, phoneReport(buildAt,
      [reportedChat('device-group', title, '2025-02-05', peers)], 'Other group members were not visible.'));
    return readMuseRecency(file, 'private');
  });
  const { chats } = readWhatsAppBatches([web], reports);
  assert.deepEqual([...chats.values()].map(entry => entry.observations.map(({ chat }) => chat.name)),
    [['Fixture group'], ['Reading group'], ['Weekend group']]);
});

test('An exact visible roster does not override a second plausible WhatsApp group', t => {
  const folder = tempFolder(t, 'muse-whatsapp-same-title-');
  const web = path.join(folder, 'web.json'), phone = path.join(folder, 'phone.json');
  const peers = [ada, lena];
  fs.writeFileSync(web, JSON.stringify(webBatch('2025-02-03', [
    chat(group, 'group', '2025-02-03', peers),
    chat('00000000-0000-4000-8000-000000000004', 'group', '2025-02-03', [...peers, { ...will, phone: sharedPhone }])
  ])));
  fs.writeFileSync(phone, JSON.stringify(phoneReport(buildAt,
    [reportedChat('device-group', 'Fixture group', '2025-02-05', peers)], 'Other group members were not visible.')));
  const { chats } = readWhatsAppBatches([web], [readMuseRecency(phone, 'private')]);
  assert.deepEqual([...chats.values()].map(entry => entry.observations.map(({ batch }) => batch.method)),
    [['web'], ['web'], ['muse']]);
});

test('WhatsApp keeps ambiguous phone rosters separate and rejects content even under overwritten keys', t => {
  const folder = tempFolder(t, 'muse-whatsapp-metadata-');
  const write = (name: string, data: string) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, data);
    return file;
  };
  const group = reportedChat('one', 'Fixture group', '2025-02-03', [ada]);
  const direct = reportedChat('two', null, null, [lena]);
  const a = phoneReport(buildAt, [group, { ...group, reportedChatId: 'another' }, direct]);
  const b = phoneReport(buildAt, [group, { ...direct, participants: [{ name: lena.name, phone: null }] }]);
  const reports = [a, b].map((report, index) => readMuseRecency(write(`${index}.json`, JSON.stringify(report)), 'private'));
  assert.equal(readWhatsAppBatches([], reports).chats.size, 5);
  const withBody = JSON.stringify(phoneReport(buildAt, [{ ...direct, body: 'Synthetic message text' }]));
  assert.throws(() => readMuseRecency(write('body.json', withBody), 'private'), /unsupported fields|prohibited/);
  const withRequest = JSON.stringify({ ...a, request: 'Synthetic message text\nSynthetic reply' });
  assert.throws(() => readMuseRecency(write('request.json', withRequest), 'private'), /unsupported request field/);
  const hidden = JSON.stringify(a).replace('"name":"Ada Alder"', '"n\\u0061me":"Synthetic message text","name":"Ada Alder"');
  assert.throws(() => readMuseRecency(write('hidden.json', hidden), 'private'), /duplicate field/);
});
