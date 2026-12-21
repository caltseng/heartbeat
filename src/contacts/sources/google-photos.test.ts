import { cli as invokeCLI } from '../dev/fixtures.ts';
import { tempFolder } from '../dev/fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hash, PNG_SIGNATURE } from '../core/lib.ts';
import { readGooglePhotos, matchGooglePhotos } from './google-photos.ts';
import { connectionModel, contactSnapshotGraph } from '../model/connection-graph.ts';
import type { ConnectionOptions } from '../model/connection-types.ts';
import { projectGoogleCSV } from '../model/contact-data.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { importContactCSV } from '../preview/contact-csv.ts';
import { renderDashboard } from '../preview/contact-dashboard.ts';
import type { GmailSource } from './gmail-metadata.ts';


const now = '2026-11-27T12:00:00.000Z';
const png = Buffer.concat([PNG_SIGNATURE, Buffer.from('synthetic raster fixture')]);
const digest = hash(png), filename = `google-photo-${digest}.png`;
const asset = (sourceId = 'fixture') => ({ url: 'https://lh3.googleusercontent.com/fixture', default: false,
  sourceType: 'PROFILE', sourceId, redirectUrls: [] as string[], file: filename, sha256: digest });
const profileAddress = (value: string, sourceId = 'fixture') => ({ value, sourceId, sourceType: 'PROFILE' });
const connection = (id = 'fixture') => ({ resourceName: `people/${id}`,
  emailAddresses: [profileAddress('ada@example.invalid', id)], phoneNumbers: [profileAddress('+1 (202) 555-0100', id)], photos: [asset(id)] });
const manifest = (dataClass = 'synthetic') => ({ schemaVersion: 1, dataClass, kind: 'google-connections-photo-assets',
  observedAt: now, coverage: 'partial', connections: [connection()] });
function fixture(t: { after: (fn: () => void) => void }, value = manifest()) {
  const folder = tempFolder(t, 'heartbeat-google-photo-');
  const file = path.join(folder, 'google-photos.json');
  fs.writeFileSync(file, JSON.stringify(value));
  fs.writeFileSync(path.join(folder, filename), png);
  return { folder, file, read: () => readGooglePhotos(file, value.dataClass) };
}
const person = (...addresses: [string, string][]) => ({ addresses: addresses.map(([type, value]) => ({ type, value })) });
const gmail = (): GmailSource => ({ account: 'owner@example.invalid',
  coverage: { start: '2026-11-01T00:00:00Z', end: now, completeness: 'partial', basis: 'synthetic fixture' },
  observations: [{ timestamp: '2026-11-26T12:00:00Z', direction: 'sent', from: 'owner@example.invalid',
    to: ['ada@example.invalid'], cc: [] }] });
const adaGmailName = {
  names: new Map([['ada@example.invalid', new Map([['ada fixture', 'Ada Fixture']])]]),
  inputDigest: 'synthetic', originalBytes: Buffer.from('synthetic')
};

test('only an unambiguous account PROFILE is eligible, not a local CONTACT photo', t => {
  const profileBytes = Buffer.concat([png, Buffer.from('other synthetic picture')]), profileDigest = hash(profileBytes);
  const value = manifest(), profile = { ...asset(), sourceType: 'PROFILE',
    file: `google-photo-${profileDigest}.png`, sha256: profileDigest };
  const contactPhoto = { ...asset(), sourceType: 'CONTACT' };
  value.connections[0].photos = [profile, contactPhoto, { ...asset(), default: true, file: null, sha256: null }];
  const { read, file, folder } = fixture(t, value);
  fs.writeFileSync(path.join(folder, profile.file), profileBytes);
  const saved = read();
  assert.equal(saved.inputDigest, hash(fs.readFileSync(file)));
  assert.equal(saved.saved, 2);
  assert.equal(saved.skippedDefault, 1);
  assert.equal(saved.connections[0].photo.file, profile.file);
  value.connections[0].photos = [contactPhoto];
  fs.writeFileSync(file, JSON.stringify(value));
  assert.equal(read().connections[0].photo, null, 'address-book picture does not establish ownership');
  value.connections[0].photos = [asset(), profile];
  fs.writeFileSync(file, JSON.stringify(value));
  assert.equal(read().connections[0].photo, null, 'ambiguous account photos stay unattached');
  value.connections[0].photos = [{ ...asset(), default: true, file: null, sha256: null }];
  fs.writeFileSync(file, JSON.stringify(value));
  assert.equal(read().connections[0].photo, null, 'default-only connection is never attached');
});

test('a couple sharing one Google portrait file never shows the same face on both people', t => {
  const value = manifest();
  const partner: ReturnType<typeof connection> = {
    ...connection('partner'), emailAddresses: [profileAddress('pat@example.invalid', 'partner')], phoneNumbers: []
  };
  value.connections.push(partner);
  const { read, file } = fixture(t, value);
  const contacts = [
    { sourceKey: 'ada', displayName: 'Ada Fixture', addresses: [{ type: 'email', value: 'ada@example.invalid' }] },
    { sourceKey: 'pat', displayName: 'Pat Fixture', addresses: [{ type: 'email', value: 'pat@example.invalid' }] }
  ];
  const build = () => connectionModel({ observations: null, gmail: gmail(), contacts, googlePhotos: read() });
  const ambiguous = build();
  assert.equal(ambiguous.photoCoverage.duplicatePortraitFiles, 1);
  assert.equal(ambiguous.contactPhotos.size, 0);
  assert.equal(ambiguous.nodes.find(node => node.platforms.includes('gmail'))?.photo, null);
  assert.deepEqual(ambiguous.linkedPhotos, []);
  const unlinked = connectionModel({ observations: null, gmail: gmail(), contacts: [contacts[0]], googlePhotos: read() });
  assert.equal(unlinked.photoCoverage.duplicatePortraitFiles, 1);
  assert.equal(unlinked.contactPhotos.size, 0, 'another profile still claims the file even if not linked locally');
  const noContacts = connectionModel({ observations: null, googlePhotos: read() });
  assert.equal(noContacts.photoCoverage.duplicatePortraitFiles, 1, 'source conflicts are reported without local matches');

  partner.photos = [{ ...asset(), sourceType: 'CONTACT' }];
  fs.writeFileSync(file, JSON.stringify(value));
  const unambiguous = build();
  assert.deepEqual([...unambiguous.contactPhotos], [['ada', filename]]);
  assert.equal(unambiguous.nodes.find(node => node.platforms.includes('gmail'))?.photo, filename);
});

test('a merged Google record cannot lend its profile photo to a contact-only phone', t => {
  const value = manifest();
  const spouse = person(['phone', '+12025550100']);
  const owner = person(['email', 'ada@example.invalid']);
  value.connections[0].phoneNumbers[0].sourceType = 'CONTACT';
  const { read, file } = fixture(t, value);
  assert.equal(matchGooglePhotos([spouse], read()).size, 0);
  assert.equal(matchGooglePhotos([owner], read()).get(owner).file, filename);
  value.connections[0].phoneNumbers[0] = profileAddress('+12025550100', 'different-profile');
  fs.writeFileSync(file, JSON.stringify(value));
  assert.equal(matchGooglePhotos([spouse], read()).size, 0);
  value.connections[0].emailAddresses[0].sourceId = undefined;
  fs.writeFileSync(file, JSON.stringify(value));
  assert.equal(matchGooglePhotos([owner], read()).size, 0, 'legacy provenance is not inferred');
});

test('Google bundle rejects remote/credential/redirect, path, digest, signature and bounded-size violations', t => {
  const { file, folder, read } = fixture(t);
  const reject = (edit: (value: ReturnType<typeof manifest>) => void) => {
    const value = manifest(); edit(value);
    fs.writeFileSync(file, JSON.stringify(value));
    assert.throws(read);
  };
  for (const url of ['http://lh3.googleusercontent.com/a', 'https://googleusercontent.com/a',
    'https://lh3.googleusercontent.com.evil.invalid/a', 'https://user:pass@lh3.googleusercontent.com/a',
    'https://lh3.googleusercontent.com/a?access_token=secret', 'https://evil.invalid/a']) {
    reject(value => { value.connections[0].photos[0].url = url; });
  }
  reject(value => { value.connections[0].photos[0].redirectUrls = ['https://evil.invalid/a']; });
  reject(value => { value.connections[0].photos[0].redirectUrls = Array(4).fill(asset().url); });
  reject(value => { Object.assign(value.connections[0].photos[0], { cookies: 'not permitted' }); });
  reject(value => { value.connections[0].photos[0].file = `..\\${filename}`; });
  reject(value => { value.connections[0].photos[0].sha256 = 'a'.repeat(64); });
  reject(value => { value.connections.push(connection()); });
  reject(value => { value.connections = Array.from({ length: 101 }, (_, i) => connection(`fixture${i}`)); });
  reject(value => { value.connections[0].photos = Array.from({ length: 101 }, asset); });
  reject(value => { value.connections[0].emailAddresses = Array(101).fill({ value: 'a@example.invalid' }); });
  fs.writeFileSync(file, JSON.stringify(manifest()));
  fs.writeFileSync(path.join(folder, filename), Buffer.alloc(5 * 1024 * 1024 + 1));
  assert.throws(read, /bounded/);
  fs.writeFileSync(path.join(folder, filename), Buffer.from('not the saved image'));
  assert.throws(read, /sha256 mismatch/);
  const invalid = Buffer.from('not a raster image signature'), invalidDigest = hash(invalid);
  const value = manifest();
  value.connections[0].photos[0] = { ...asset(), file: `google-photo-${invalidDigest}.png`, sha256: invalidDigest };
  fs.writeFileSync(path.join(folder, value.connections[0].photos[0].file), invalid);
  fs.writeFileSync(file, JSON.stringify(value));
  assert.throws(read, /signature/);
});

test('Google photos match exact normalized email/phone only and preserve all ambiguity', t => {
  const { read } = fixture(t), bundle = read(), email = person(['email', ' ada@EXAMPLE.INVALID ']),
    phone = person(['phone', '+12025550100']);
  assert.equal(matchGooglePhotos([email], bundle).get(email).file, filename);
  assert.equal(matchGooglePhotos([phone], bundle).get(phone).file, filename);
  assert.equal(matchGooglePhotos([email, phone], bundle).size, 0, 'one connection matching two people is ambiguous');
  assert.equal(matchGooglePhotos([email, person(['email', 'ada@example.invalid'])], bundle).size, 0, 'shared address');
  assert.equal(matchGooglePhotos([person(['phone', '2025550100'])], bundle).size, 0, 'no country inference');
  assert.equal(matchGooglePhotos([person(['email', 'ada+tag@example.invalid'])], bundle).size, 0, 'no mailbox alias inference');
  assert.equal(matchGooglePhotos([person(['email', 'ADA@example.invalid'])], bundle).size, 0, 'email local-part case is preserved');
  assert.equal(matchGooglePhotos([{ displayName: 'Ada', addresses: [] }], bundle).size, 0, 'no name matching');
  const duplicate = { ...bundle.connections[0], resourceName: 'people/second', photo: null };
  assert.equal(matchGooglePhotos([email], { ...bundle, connections: [...bundle.connections, duplicate] }).size, 0,
    'a connection without a selected photo still blocks shared evidence');
  const other = { ...duplicate, addresses: [{ type: 'phone', value: '+12025550101' }] };
  assert.equal(matchGooglePhotos([person(['email', 'ada@example.invalid'], ['phone', '+12025550101'])],
    { ...bundle, connections: [...bundle.connections, other] }).size, 0, 'multiple connections matching one person stay unresolved');
});

test('exact email or phone attaches one portrait; Google Contacts beats GroupMe, then Facebook', t => {
  const { read } = fixture(t), bundle = read();
  const build = (photos = bundle, contacts: ConnectionOptions['contacts'] = [], facebook: ConnectionOptions['photos'] = null,
    muse: ConnectionOptions['muse'] = [], links: ConnectionOptions['peopleLinks'] = null) =>
    connectionModel({ observations: null, muse, photos: facebook, timeZone: 'UTC', photoLinks: null, selfLinks: null,
      gmail: gmail(), peopleLinks: links, contacts, googlePhotos: photos });
  assert.equal(build().nodes[0].photo, filename);
  assert.match(build().nodes[0].identityNote, /exact connection email\/phone/);
  const phoneOnly = { ...bundle, connections: bundle.connections.map(row => ({ ...row,
    addresses: row.addresses.filter(address => address.type === 'phone') })) };
  const contacts = [{ displayName: 'Different name', addresses: [
    { type: 'email', value: 'ada@example.invalid' }, { type: 'phone', value: '+12025550100' }] }];
  assert.equal(build(phoneOnly, contacts).nodes[0].photo, filename, 'phone matches same saved contact, never a name');
  assert.equal(build(phoneOnly).nodes[0].photo, null, 'no phone identity exists without contact bridge');
  assert.equal(build(phoneOnly, [...contacts, { displayName: 'Other', addresses: [
    { type: 'phone', value: '+12025550100' }] }]).nodes[0].photo, null, 'unshown contact still makes shared phone ambiguous');
  const nameOnly = { ...bundle, connections: bundle.connections.map(row => ({ ...row, addresses: [] })) };
  assert.equal(build(nameOnly, contacts).nodes[0].photo, null);
  const aliasOnly = { ...bundle, connections: bundle.connections.map(row => ({ ...row,
    addresses: [{ type: 'email', value: 'absent@example.invalid', profileSourceId: 'fixture' }] })) };
  const aliases = [{ type: 'email', value: 'ada@example.invalid' }, { type: 'email', value: 'absent@example.invalid' }];
  const aliasedContact = [{ displayName: 'Ada', addresses: aliases }];
  assert.equal(build(aliasOnly, aliasedContact).nodes[0].photo, null,
    'the phone bridge must not promote a secondary CSV email absent from the graph');
  const bothAddresses = { ...bundle, connections: bundle.connections.map(row => ({ ...row,
    addresses: [...row.addresses.filter(address => address.type === 'email'), aliases[1]] })) };
  assert.equal(build(bothAddresses, aliasedContact).nodes[0].photo, filename,
    'a second address on the same contact does not negate a confirmed match');
  const facebook = { inputDigest: 'fixture', photos: [{ key: 'id:123456', file: 'profile-photo-fixture.png', bytes: png, digest }] };
  const muse = [{ source: 'messenger' as const, records: [{ chatType: 'direct', reportedChatId: 'fixture',
    participants: [{ id: '123456', name: 'Ada' }], reportedLatestSentAt: now }] }];
  const links = { people: [{ displayName: 'Ada', members: [{ source: 'gmail' as const, address: 'ada@example.invalid' },
    { source: 'messenger' as const, reportedChatId: 'fixture', participantIndex: 0, participantName: 'Ada' }] }] };
  const avatar = { key: '12', file: `native-photo-${digest}.png`, bytes: png, digest };
  const groupme = { source: 'groupme' as const, avatarPhotos: new Map([['12', avatar]]), records: [
    { chatType: 'one_to_one' as const, reportedChatId: 'direct', participants: [{ id: '12', name: 'Ada' }],
      reportedLatestSentAt: now }
  ] };
  const merged = { people: [{ ...links.people[0], members: [...links.people[0].members, { source: 'groupme' as const, userId: '12' }] }] };
  for (const [savedGoogle, savedGroupMe, expected, source] of [
    [bundle, groupme, filename, 'contacts'],
    [null, groupme, avatar.file, 'groupme'],
    [null, { ...groupme, avatarPhotos: undefined }, 'profile-photo-fixture.png', 'facebook']
  ] as const) {
    const model = build(savedGoogle, [], facebook, [...muse, savedGroupMe], merged);
    assert.equal(model.nodes.length, 1);
    assert.deepEqual([model.nodes[0].photo, model.nodes[0].photoSource], [expected, source]);
    assert.deepEqual(model.linkedPhotos.map(photo => photo.file), [expected]);
    assert.equal(model.photoCoverage[source], 1);
  }
});

test('a chat-only correction key follows the account across reordered nodes and a saved-contact join', () => {
  const avatar = { key: '12', file: filename, bytes: png, digest };
  const contact = { sourceKey: 'saved-fixture', displayName: 'Fixture 12', addresses: [{ type: 'email', value: 'fixture@example.invalid' }] };
  const build = (ids: string[], linked = false) => connectionModel({ observations: null,
    ...(linked ? {
      contacts: [contact], peopleLinks: { people: [{ displayName: contact.displayName, members: [
        { source: 'google-contacts', sourceKey: contact.sourceKey }, { source: 'groupme', userId: '12' }
      ] }] }
    } : {}), muse: [{
    source: 'groupme', avatarPhotos: new Map([['12', avatar]]),
    records: ids.map(id => ({ chatType: 'one_to_one', reportedChatId: id,
      participants: [{ id, name: `Fixture ${id}` }], reportedLatestSentAt: now }))
  }] });
  const [before] = build(['12']).nodes;
  const after = build(['11', '12']).nodes.find(node => node.label === before.label);
  assert.equal(after?.photo, filename);
  assert.notEqual(after?.id, before.id);
  assert.ok(before.portraitKey && before.portraitKey !== before.id);
  assert.equal(after?.portraitKey, before.portraitKey);
  const joined = build(['11', '12'], true);
  assert.equal(joined.contactPhotos.get(contact.sourceKey), filename);
  assert.equal(joined.contactPortraitKeys.get(contact.sourceKey), before.portraitKey);
  assert.equal(joined.nodes.find(node => node.photo === filename)?.portraitKey, before.portraitKey);
});

test('adding Gmail by name keeps only an unambiguous portrait from the existing GroupMe account', t => {
  const { read } = fixture(t), googlePhotos = read();
  const name = 'Ada Fixture';
  const bytes = Buffer.concat([png, Buffer.from('synthetic GroupMe avatar')]), avatarDigest = hash(bytes);
  const avatar = { key: '12', file: `native-photo-${avatarDigest}.png`, bytes, digest: avatarDigest };
  const groupme: ConnectionOptions['muse'][number] = {
    source: 'groupme', avatarPhotos: new Map([['12', avatar]]),
    records: ['one_to_one', 'group'].map(chatType => ({
      chatType, reportedChatId: `${chatType}-fixture`, participants: [{ id: '12', name }],
      reportedLatestSentAt: now
    }))
  };
  const mail = { gmail: gmail(), gmailNames: adaGmailName };
  assert.equal(connectionModel({ observations: null, googlePhotos, ...mail }).nodes[0].photo, filename);
  const build = (source = groupme, withMail = true) => connectionModel({
    observations: null, muse: [source], googlePhotos, ...(withMail ? mail : {})
  });
  const [before] = build(groupme, false).nodes;
  assert.equal(before.photo, avatar.file);
  assert.ok(before.portraitKey);

  const joined = build();
  assert.equal(joined.nodes.length, 1);
  const [after] = joined.nodes;
  assert.deepEqual([after.id, after.businessTag, after.portraitKey], [before.id, before.businessTag, before.portraitKey]);
  assert.deepEqual(after.platforms, ['groupme', 'gmail']);
  assert.equal(after.chats.length, before.chats.length + 1);
  assert.deepEqual(after.chats.slice(0, -1), before.chats);
  assert.deepEqual([after.photo, after.photoSource], [avatar.file, 'groupme']);
  assert.deepEqual(joined.linkedPhotos.map(photo => photo.file), [avatar.file]);

  const noAvatar = build({ ...groupme, avatarPhotos: undefined });
  assert.equal(noAvatar.nodes[0].photo, null, 'the added mailbox cannot supply a portrait');
  const sharedAvatar = build({ ...groupme, avatarPhotos: new Map([['12', avatar], ['13', { ...avatar, key: '13' }]]) });
  assert.equal(sharedAvatar.nodes[0].photo, null, 'an off-chart GroupMe account still blocks a shared image');
  assert.equal(sharedAvatar.photoCoverage.duplicatePortraitFiles, 1);
  assert.deepEqual(sharedAvatar.linkedPhotos, []);

  const otherSource: ConnectionOptions['muse'][number] = {
    source: 'instagram', records: [{ chatType: 'one_to_one', reportedChatId: 'other-fixture',
      participants: [{ id: null, name }], reportedLatestSentAt: now }]
  };
  const broaderJoin = connectionModel({ observations: null, muse: [groupme, otherSource], googlePhotos, ...mail });
  assert.deepEqual(broaderJoin.nodes.map(node => node.platforms), [['groupme', 'instagram', 'gmail']]);
  assert.equal(broaderJoin.nodes[0].photo, avatar.file, 'the exact GroupMe account keeps its portrait across obvious joins');
});

test('Gmail name joins preserve exact Messenger portraits without adding Google photo evidence', t => {
  const { read } = fixture(t), googlePhotos = read();
  const bytes = Buffer.concat([png, Buffer.from('synthetic Facebook portrait')]);
  const facebook = { key: 'id:123456', file: 'profile-photo-fixture.png', bytes, digest: hash(bytes) };
  const options: ConnectionOptions = {
    observations: null, gmail: gmail(), googlePhotos, photos: { inputDigest: 'synthetic', photos: [facebook] },
    muse: [{ source: 'messenger', records: ['Ada Fixture', '+12025550100'].map((name, index) => ({
      chatType: 'direct', reportedChatId: `fixture-${index}`, participants: [{ id: '123456', name }],
      reportedLatestSentAt: now
    })) }]
  };
  const snapshotFor = (emailAddresses: { label: string; value: string }[] = []) =>
    projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
      kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
      tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
        'Postal addresses', 'Source CSV rows', 'Household (review)'],
      ['sheet-fixture', 'Ada Fixture', [], emailAddresses, [{ label: 'Home', value: '+12025550100' }], [], [], '']] }] })),
    'synthetic', now);
  const snapshot = snapshotFor();
  const exactGoogle: Parameters<typeof contactSnapshotGraph>[0] = { ...options, snapshot, gmail: undefined, photos: undefined };
  const exact = contactSnapshotGraph(exactGoogle);
  assert.equal(exact.nodes[0].photoSource, 'contacts');
  const socialJoin = contactSnapshotGraph({ ...exactGoogle, muse: [...options.muse, {
    source: 'instagram', records: [{ chatType: 'one_to_one', reportedChatId: 'instagram-fixture',
      participants: [{ id: null, name: 'Ada Fixture' }], reportedLatestSentAt: now }]
  }] });
  assert.deepEqual(socialJoin.nodes.map(node => [[...node.platforms].sort(), node.photo]),
    [[['instagram', 'messenger'], exact.nodes[0].photo]]);
  for (const saved of [false, true]) {
    const build = (input: ConnectionOptions) =>
      saved ? contactSnapshotGraph({ ...input, snapshot }) : connectionModel(input);
    const separate = build(options);
    assert.equal(separate.nodes.length, 2);
    const messenger = separate.nodes.find(node => node.platforms.includes('messenger'));
    assert.equal(messenger?.photo, facebook.file);
    assert.equal(separate.nodes.find(node => node.platforms.includes('gmail'))?.photo, null);

    const joined = build({ ...options, gmailNames: adaGmailName });
    assert.deepEqual(joined.nodes.map(node => [node.platforms, node.photo, node.portraitKey]),
      [[['messenger', 'gmail'], facebook.file, messenger.portraitKey]]);
    assert.deepEqual(joined.linkedPhotos.map(photo => photo.file), [facebook.file]);
    const expectedContactPhotos = saved ? [[snapshot.contacts[0].sourceKey, facebook.file]] : [];
    assert.deepEqual([...separate.contactPhotos], expectedContactPhotos);
    assert.deepEqual([...joined.contactPhotos], expectedContactPhotos);
  }

  const alias = 'alias@example.invalid', aliasOnly = manifest();
  aliasOnly.connections[0].emailAddresses = [profileAddress(alias)];
  aliasOnly.connections[0].phoneNumbers = [];
  const aliasPhotos = fixture(t, aliasOnly).read();
  const selfLinks = Object.assign(new Map<string, string>(), {
    sameAs: [{ name: 'ada@example.invalid', as: 'ada fixture', label: 'Ada Fixture' }]
  });
  for (const savedAlias of [false, true]) {
    const ruledSnapshot = savedAlias ? snapshotFor([{ label: 'Other', value: alias }]) : snapshot;
    const before = contactSnapshotGraph({ ...options, snapshot: ruledSnapshot, selfLinks, googlePhotos: aliasPhotos, gmail: undefined });
    const joined = contactSnapshotGraph({ ...options, snapshot: ruledSnapshot, selfLinks, googlePhotos: aliasPhotos });
    const contactKey = ruledSnapshot.contacts[0].sourceKey;
    assert.equal(before.nodes[0].photo, facebook.file);
    assert.deepEqual(joined.nodes.map(node => [node.platforms, node.photo, node.portraitKey]),
      [[['messenger', 'gmail'], facebook.file, before.nodes[0].portraitKey]]);
    assert.deepEqual([...joined.contactPhotos], [[contactKey, facebook.file]]);
    assert.deepEqual(joined.linkedPhotos.map(photo => photo.file), [facebook.file], 'a name rule cannot authorize an unobserved email');
  }
});

test('adding Gmail by name keeps the portrait on the same account or already-merged Sheet contact', () => {
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
      'Postal addresses', 'Source CSV rows', 'Household (review)', 'merged_into'],
    ['sheet-fixture', 'Ada Fixture', [], [], [{ label: 'Home', value: '+12025550100' }], [], [], '', ''],
    ['sheet-alias-fixture', 'A Fixture', [], [], [{ label: 'Home', value: '+12025550101' }], [], [], '', 'sheet-fixture']] }] })),
  'synthetic', now);
  const facebook = { key: 'id:123456', file: 'profile-photo-fixture.png', bytes: png, digest };
  const build = (withGmail: boolean, sharedRoster: boolean) => {
    const participants = [{ id: '123456', name: '+12025550100' }, { id: '234567', name: '+12025550101' }];
    const records: NonNullable<ConnectionOptions['muse']>[number]['records'] = participants.map(participant => ({
      chatType: 'direct', reportedChatId: participant.id, participants: [participant], reportedLatestSentAt: now
    }));
    if (sharedRoster) records.push({ chatType: 'group', reportedChatId: 'group-fixture', groupName: 'Fixture group',
      participants, reportedLatestSentAt: now });
    return contactSnapshotGraph({
      snapshot, observations: null, photos: { inputDigest: 'synthetic', photos: [facebook] },
      ...(withGmail ? { gmail: gmail(), gmailNames: adaGmailName } : {}),
      muse: [{ source: 'messenger', records }]
    });
  };
  for (const sharedRoster of [false, true]) {
    const before = build(false, sharedRoster), joined = build(true, sharedRoster);
    assert.equal(before.nodes.length, sharedRoster ? 2 : 1);
    assert.equal(joined.nodes.length, before.nodes.length);
    const original = before.nodes.find(node => node.photo === facebook.file);
    assert.ok(original);
    const recipient = joined.nodes.find(node => node.platforms.includes('gmail'));
    assert.deepEqual([recipient?.photo, recipient?.portraitKey], [facebook.file, original.portraitKey]);
    assert.deepEqual(recipient.chats.filter(id => id !== joined.chats.find(chat => chat.platform === 'gmail')?.id), original.chats);
    assert.deepEqual(joined.nodes.filter(node => node.photo === facebook.file), [recipient]);
    const expectedContactPhotos = sharedRoster ? [] : [[snapshot.contacts[0].sourceKey, facebook.file]];
    assert.deepEqual([...before.contactPhotos], expectedContactPhotos);
    assert.deepEqual([...joined.contactPhotos], expectedContactPhotos);
  }
});

test('off-chart accounts still block copies of a portrait on another account', () => {
  const photo = { key: 'id:123456', file: 'profile-photo-fixture.png', bytes: png, digest };
  const model = connectionModel({ observations: null,
    photos: { inputDigest: 'fixture', photos: [photo, { ...photo, key: 'id:123457', file: 'other-copy.png' }] },
    muse: [{ source: 'messenger', records: [{ chatType: 'direct', reportedChatId: 'fixture',
      participants: [{ id: '123456', name: 'Ada Fixture' }], reportedLatestSentAt: now }] }]
  });
  assert.equal(model.nodes.length, 1);
  assert.equal(model.nodes[0].photo, null);
  assert.equal(model.photoCoverage.duplicatePortraitFiles, 2);
});

test('distinct profiles sharing a contact address keep only their own platform photos', t => {
  const { read } = fixture(t);
  const address = 'ada@example.invalid', ids = ['123456', '123457'];
  const photos = ids.map((id, index) => {
    const bytes = Buffer.concat([png, Buffer.from([index])]);
    return { key: `id:${id}`, file: `profile-photo-${hash(bytes)}.png`, bytes, digest: hash(bytes) };
  });
  const graph = connectionModel({ observations: null, timeZone: 'UTC', googlePhotos: read(),
    contacts: [{ displayName: 'Ada', sourceKey: 'contact', addresses: [{ type: 'email', value: address }] }],
    photos: { inputDigest: 'fixture', photos }, muse: [{ source: 'messenger', records: [
      { chatType: 'group', reportedChatId: 'distinct', reportedLatestSentAt: now,
        participants: ids.map(id => ({ id, name: address })) }
    ] }] });
  assert.deepEqual(graph.nodes.map(node => node.photo).sort(), photos.map(photo => photo.file).sort());
  assert.equal(graph.contactPhotos.has('contact'), false);
});

test('exact Messages and confirmed GroupMe links share the saved Google portrait', t => {
  const { read } = fixture(t), bundle = read(), threadUiId = 'exact-local-phone', phone = '2025550142';
  const options: ConnectionOptions = {
    observations: { messages: [{ threadUiId, inferredLocalDate: '2026-11-25', requestedWindowMembership: 'inferred-inside' }],
      threads: [{ threadUiId, kind: 'direct', participants: [{ phones: [phone] }] }] },
    timeZone: 'UTC', googlePhotos: { ...bundle, connections: bundle.connections.map(row => ({ ...row,
      addresses: row.addresses.filter(address => address.type === 'email') })) },
    contacts: [{ displayName: 'Ada', sourceKey: 'ada', addresses: [
      { type: 'phone', value: phone }, { type: 'email', value: 'ada@example.invalid' }
    ] }]
  };
  const avatar = { key: '12', file: `native-photo-${digest}.png`, bytes: png, digest };
  const graph = connectionModel({ ...options, muse: [{ source: 'groupme', avatarPhotos: new Map([['12', avatar]]), records: [
    { chatType: 'one_to_one', reportedChatId: 'direct', participants: [{ id: '12', name: 'Ada' }], reportedLatestSentAt: now }
  ] }], peopleLinks: { people: [{ displayName: 'Ada', members: [
    { source: 'google-contacts', sourceKey: 'ada' }, { source: 'groupme', userId: '12' }
  ] }] } });
  for (const model of [connectionModel(options), graph]) {
    assert.equal(model.nodes.length, 1);
    assert.equal(model.nodes[0].photo, filename);
    assert.equal(model.contactPhotos.get('ada'), filename);
    assert.equal(model.photoCoverage.contacts, 1);
    assert.equal(model.photoCoverage.groupme, 0);
    assert.deepEqual(model.photoCoverage.missing, []);
  }
  assert.deepEqual(graph.nodes[0].platforms.sort(), ['groupme', 'messages']);
});

test('CSV Google bundle option copies only attached hashed assets and records counts with CSP unchanged', async t => {
  const { folder, file } = fixture(t, manifest('private'));
  const input = path.join(folder, 'contacts.csv'), gmailFile = path.join(folder, 'gmail.json'), output = path.join(folder, 'output');
  fs.mkdirSync(output);
  fs.writeFileSync(input, 'Name,E-mail 1 - Value\nAda,ada@example.invalid\n');
  fs.writeFileSync(gmailFile, JSON.stringify({ ...gmail(), dataClass: 'private', source: 'email' }));
  importContactCSV({ input, output, museFiles: [], timeZone: 'UTC', gmailFile, googlePhotosFile: file });
  const preview = path.join(output, 'preview'), html = fs.readFileSync(path.join(preview, 'connections.html'), 'utf8');
  assert.deepEqual(fs.readFileSync(path.join(preview, 'photos', filename)), png);
  const report = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.equal(report.googlePhotos.saved, 1);
  assert.equal(report.googlePhotos.linked, 1);
  assert.deepEqual(report.googlePhotos.assets, [{ file: filename, sha256: digest }]);
  const baseline = renderDashboard({ snapshot:   projectGoogleCSV(fs.readFileSync(input), 'private', now),
    observations: null, suggestions: [] });
  const csp = (page: string) => page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.equal(csp(html), csp(baseline));
  assert.ok(!html.includes('googleusercontent.com'), 'no remote photo URL is embedded');
  const output2 = path.join(folder, 'unattached'); fs.mkdirSync(output2);
  importContactCSV({ input, output: output2, museFiles: [], timeZone: 'UTC', googlePhotosFile: file });
  assert.deepEqual(fs.readdirSync(path.join(output2, 'preview', 'photos')), [filename], 'an exact standalone contact also has a portrait');
  const output3 = path.join(folder, 'cli'); fs.mkdirSync(output3);
  const cli = (await invokeCLI(path.join(__dirname, '..', 'preview', 'contact-csv.ts'), [
    '--input', input, '--output', output3, '--gmail', gmailFile, '--google-photos', file]));
  assert.equal(cli.status, 2, cli.stderr);
  assert.deepEqual(fs.readFileSync(path.join(output3, 'preview', 'photos', filename)), png);
  assert.ok(!cli.stdout.includes('ada@example.invalid') && !cli.stderr.includes('googleusercontent'));
});
