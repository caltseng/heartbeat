import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fakeGmail } from '../dev/fake-gwscli.ts';
import { tempFolder } from '../dev/fixtures.ts';
import { fixtureZip } from '../dev/meta-zip-fixture.ts';
import { importContactCSV } from '../preview/contact-csv.ts';
import { loadContactImport } from '../model/contact-import.ts';
import { retrieveGmailMetadata } from './gmail-gwscli.ts';
import { gmailAddressNames, readGmailMetadata } from './gmail-metadata.ts';
import { mergeGmailSources, readGmailSnapshots } from './gmail-snapshots.ts';
import { importGmailTakeout } from './gmail-takeout.ts';

const owner = 'owner@example.invalid';
const envelope = 'From 1729384756123456789@xxx Mon Nov  2 09:14:02 +0000 2020';
const first = [
  envelope,
  'X-GM-MSGID: 9007199254740993',
  'X-GM-THRID: 9007199254740995',
  'X-Gmail-Labels: Inbox,"Project, One"',
  'Date: Mon, 2 Nov 2020 10:14:02 +0100 (CET)',
  'From: =?UTF-8?Q?Jos=C3=A9?= =?UTF-8?B?IFNpbHZh?= <joe@example.invalid>',
  `To: ${owner},`,
  ' "Smith, Ada" <ada@example.invalid>, malformed-address',
  'not a header',
  'Cc: Team: (comment) Cy Fixture <cy@example.invalid>;',
  'Subject: NEVER-SAVE-THIS-SUBJECT',
  'Content-Type: multipart/mixed; boundary=NEVER-SAVE-THIS-BOUNDARY',
  '',
  'NEVER-SAVE-THIS-BODY'.repeat(4096),
  `>${envelope}`,
  'From: never-save-body-header@example.invalid',
  'Content-Disposition: attachment; filename=NEVER-SAVE-THIS-ATTACHMENT',
  '',
].join('\r\n');
const second = [
  envelope, 'Message-ID: <rfc@example.invalid>', 'X-GM-THRID: 9007199254740996', 'X-Gmail-Labels: Sent',
  `From: ${owner}`, 'To: Ty Fixture <ty@example.invalid>', 'Date: Tue, 3 Nov 2020 10:00 -0000', '', 'payload', '',
].join('\n');

test('streams raw and zipped Gmail Takeout; only approved header metadata reaches the snapshot', async t => {
  const folder = tempFolder(t, 'takeout-mbox-'), raw = path.join(folder, 'mail.mbox'), zip = path.join(folder, 'mail.zip');
  const third = `${envelope}\nDate: bad date\nFrom: Un Dated <undated@example.invalid>\nTo: ${owner}\n\nbody`;
  const original = first + second + third;
  const zipBytes = fixtureZip([{ name: 'Takeout/Mail/One.mbox', data: original, deflate: true, zip64: true },
    { name: 'Takeout/Mail/Second.mbox', data: second }, { name: 'Takeout/Mail/Empty.mbox' },
    { name: 'Takeout/Mail/ignored.html', data: 'NEVER-SAVE-THIS-FILE' }]);
  fs.writeFileSync(raw, original);
  fs.writeFileSync(zip, zipBytes);
  const rawOutput = fs.mkdtempSync(path.join(folder, 'raw-')), zipOutput = fs.mkdtempSync(path.join(folder, 'zipped-'));
  const a = await importGmailTakeout(raw, rawOutput, owner), b = await importGmailTakeout(zip, zipOutput, owner);
  assert.equal(fs.readFileSync(raw, 'utf8'), original);
  assert.deepEqual(fs.readFileSync(zip), zipBytes);
  assert.deepEqual(fs.readdirSync(zipOutput), ['gmail-takeout-metadata.json']);
  assert.doesNotMatch(fs.readFileSync(b.snapshot, 'utf8'), /never-save|malformed-address|not a header/i);
  const source = readGmailMetadata(a.snapshot, 'private'), zipped = readGmailMetadata(b.snapshot, 'private');
  assert.deepEqual(zipped.observations, source.observations);
  assert.equal(zipped.nativeProvenance.duplicateProviderIdsCollapsed, 1, 'overlapping ZIP members are deduplicated');
  const [one, two, three] = source.observations;
  assert.deepEqual([one.providerMessageId, one.providerThreadId, one.timestamp, one.from, one.to, one.cc, one.labelIds],
    ['20000000000001', '20000000000003', '2020-11-02T09:14:02.000Z', 'joe@example.invalid', [owner, 'ada@example.invalid'],
      ['cy@example.invalid'], ['Inbox', 'Project, One']]);
  assert.deepEqual([...gmailAddressNames(source, null).values()].map(item => item.name),
    ['Jos\u00e9 Silva', 'Smith, Ada', 'Cy Fixture', 'Ty Fixture', 'Un Dated']);
  assert.deepEqual([two.providerMessageId, two.timestamp, two.direction], ['rfc822:<rfc@example.invalid>', '2020-11-03T10:00:00.000Z', 'sent']);
  assert.equal(three.timestamp, null);
  assert.equal(three.providerThreadId, undefined);
  assert.match(a.gaps.join('\n'), /3 malformed header lines or values/);
  assert.match(a.gaps.join('\n'), /1 messages lack any message ID/);
  await assert.rejects(importGmailTakeout(raw, rawOutput, owner), /already exists/);
});

test('build merges matching provider IDs with a gwscli ledger and reports gained names, participants and dates', async t => {
  const folder = tempFolder(t, 'takeout-merge-'), raw = path.join(folder, 'mail.mbox');
  fs.writeFileSync(raw, first + second);
  const takeout = await importGmailTakeout(raw, fs.mkdtempSync(path.join(folder, 'takeout-')), owner);
  const fake = fakeGmail([{ id: '20000000000003', messages: [{ id: '20000000000001', date: '2020-11-02T09:14:02Z',
    sender: 'joe@example.invalid', toRecipients: [owner], bccRecipients: ['bee@example.invalid'], labelIds: ['SENT'],
    addressDisplayNames: [{ emailAddress: 'bee@example.invalid', displayName: 'Bee Fixture' }] }] },
  { id: '20000000000008', messages: [{ id: '20000000000007', date: '2020-11-04T10:00:00Z',
    sender: owner, toRecipients: ['zed@example.invalid'], labelIds: ['SENT'] }] }]);
  const { file } = retrieveGmailMetadata({ account: owner, start: '2020-11-01', end: '2020-12-01',
    maxCalls: 10, maxMinutes: 1, output: fs.mkdtempSync(path.join(folder, 'gws-')) },
  { execute: fake.execute, now: () => Date.parse('2020-12-02T00:00:00Z') });
  const { gmail } = readGmailSnapshots([file, takeout.snapshot], 'private');
  assert.equal(gmail.observations.length, 3);
  const matched = gmail.observations.find(row => row.providerMessageId === '20000000000001');
  assert.equal(matched.direction, 'sent', 'the gwscli SENT label establishes sent mail even from a different address');
  assert.deepEqual(matched.bcc, ['bee@example.invalid']);
  assert.deepEqual(matched.cc, ['cy@example.invalid']);
  assert.equal(gmailAddressNames(gmail, null).get('bee@example.invalid')?.name, 'Bee Fixture');
  const original = readGmailMetadata(takeout.snapshot, 'private');
  const [row] = original.observations;
  for (const nativeProvenance of [undefined, original.nativeProvenance]) {
    const partial = mergeGmailSources([{ ...original, retrievedAt: '2020-12-01T00:00:00.000Z' }, {
      ...original, inputDigest: 'partial-fixture', retrievedAt: '2020-12-02T00:00:00.000Z',
      nativeProvenance, observations: [{ ...row, direction: 'unknown', from: null, to: [], cc: [],
        timestamp: '2020-12-02T09:14:02.000Z', bcc: ['bee@example.invalid'] }]
    }]).observations.find(message => message.providerMessageId === row.providerMessageId);
    assert.ok(partial);
    assert.deepEqual([partial.timestamp, partial.direction, partial.from, partial.to, partial.cc, partial.bcc],
      [row.timestamp, row.direction, row.from, row.to, row.cc, ['bee@example.invalid']]);
  }
  const input = path.join(folder, 'contacts.csv'), output = fs.mkdtempSync(path.join(folder, 'build-'));
  fs.writeFileSync(input, 'Name,E-mail 1 - Value\nZed Fixture,zed@example.invalid\n');
  importContactCSV({ input, output, timeZone: 'UTC', gmailFile: [file, takeout.snapshot] });
  const manifest = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));
  assert.deepEqual(manifest.gmail.coverageComparison.gained, { namedAddresses: 4, participantAddresses: 3, datedMessages: 1 });
  assert.equal(manifest.gmail.coverageComparison.duplicatesRemoved, 1);
  assert.equal(manifest.fieldCoverage.status, 'passed');
  const { fields } = manifest.fieldCoverage.sources.find((source: { source: string }) => source.source === 'gmail');
  for (const key of ['personName', 'chatParticipants', 'chatDate']) {
    assert.ok(fields[key].raw.present > 0, `${key} has Gmail evidence`);
    assert.equal(fields[key].lost, 0, `${key} reached the dashboard`);
  }

  fs.writeFileSync(raw, first.replace('X-GM-THRID: 9007199254740995', 'X-GM-THRID: 9007199254740997'));
  const conflict = await importGmailTakeout(raw, fs.mkdtempSync(path.join(folder, 'conflict-')), owner);
  assert.throws(() => readGmailSnapshots([file, conflict.snapshot], 'private'), { code: 'snapshot_conflict' });
});

test('overlapping Takeout ZIP members retain the eligible copy date and attribution', async t => {
  const folder = tempFolder(t, 'takeout-overlap-'), zip = path.join(folder, 'mail.zip');
  const partial = [envelope, 'X-GM-MSGID: 9007199254740993', 'X-GM-THRID: 9007199254740995',
    'Date: Fri, 2 Oct 2020 09:14:02 +0000', '', 'body', ''].join('\n');
  fs.writeFileSync(zip, fixtureZip([{ name: 'Takeout/Mail/One.mbox', data: first },
    { name: 'Takeout/Mail/Two.mbox', data: partial }]));
  const { snapshot } = await importGmailTakeout(zip, fs.mkdtempSync(path.join(folder, 'out-')), owner);
  const { observations, nativeProvenance } = readGmailMetadata(snapshot, 'private');
  assert.equal(nativeProvenance.duplicateProviderIdsCollapsed, 1);
  assert.equal(observations.length, 1);
  const [row] = observations;
  assert.deepEqual([row.timestamp, row.direction, row.from, row.to],
    ['2020-11-02T09:14:02.000Z', 'received', 'joe@example.invalid', [owner, 'ada@example.invalid']]);
});

test('separate Takeout copies keep eligible attribution and still count a later unknown copy as read coverage', async t => {
  const folder = tempFolder(t, 'takeout-later-unknown-');
  const later = [envelope, 'X-GM-MSGID: 9007199254740993', 'X-GM-THRID: 9007199254740995',
    'Date: Wed, 2 Dec 2020 09:14:02 +0000', 'Cc: bee@example.invalid', '', 'body', ''].join('\n');
  const snapshots: string[] = [];
  for (const [name, data] of [['eligible', first], ['unknown', later]]) {
    const raw = path.join(folder, `${name}.mbox`);
    fs.writeFileSync(raw, data);
    snapshots.push((await importGmailTakeout(raw, fs.mkdtempSync(path.join(folder, `${name}-`)), owner)).snapshot);
  }
  const input = path.join(folder, 'contacts.csv');
  fs.writeFileSync(input, 'Name,E-mail 1 - Value\nAda Fixture,ada@example.invalid\n');
  for (const gmailFile of [snapshots, [...snapshots].reverse()]) {
    const [row] = mergeGmailSources(gmailFile.map(file => readGmailMetadata(file, 'private'))).observations;
    assert.deepEqual([row.timestamp, row.direction, row.cc], ['2020-11-02T09:14:02.000Z', 'received', ['cy@example.invalid']]);
    const output = fs.mkdtempSync(path.join(folder, 'build-'));
    importContactCSV({ input, output, timeZone: 'UTC', gmailFile });
    const manifest = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));
    assert.equal(manifest.gmail.coverageComparison.merged.latestActivity, '2020-12-02T09:14:02.000Z');
  }
});

test('one Takeout ZIP with a later unknown copy keeps its read date as coverage and rebuilds against its floor', async t => {
  const folder = tempFolder(t, 'takeout-in-file-later-'), zip = path.join(folder, 'mail.zip');
  const later = [envelope, 'X-GM-MSGID: 9007199254740993', 'X-GM-THRID: 9007199254740995',
    'Date: Wed, 2 Dec 2020 09:14:02 +0000', 'Cc: bee@example.invalid', '', 'body', ''].join('\n');
  fs.writeFileSync(zip, fixtureZip([{ name: 'Takeout/Mail/One.mbox', data: first },
    { name: 'Takeout/Mail/Two.mbox', data: later }]));
  const { snapshot } = await importGmailTakeout(zip, fs.mkdtempSync(path.join(folder, 'out-')), owner);
  const [row] = readGmailMetadata(snapshot, 'private').observations;
  assert.deepEqual([row.timestamp, row.direction, row.cc], ['2020-11-02T09:14:02.000Z', 'received', ['cy@example.invalid']]);
  const input = path.join(folder, 'contacts.csv');
  fs.writeFileSync(input, 'Name,E-mail 1 - Value\nAda Fixture,ada@example.invalid\n');
  const output = fs.mkdtempSync(path.join(folder, 'build-'));
  importContactCSV({ input, output, timeZone: 'UTC', gmailFile: [snapshot] });
  const manifestFile = path.join(output, 'preview', 'contact-import.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  // An earlier build kept the December copy, so the saved floor's latest read date is December.
  assert.equal(manifest.gmail.coverageComparison.merged.latestActivity, '2020-12-02T09:14:02.000Z');
  const rebuilt = loadContactImport({ input, output: fs.mkdtempSync(path.join(folder, 'rebuild-')), timeZone: 'UTC',
    gmailFile: [snapshot], gmailPreviousFile: manifestFile });
  assert.deepEqual(rebuilt.gmailComparison.previous, rebuilt.gmailComparison.merged);
});

test('does not publish a damaged or truncated Takeout input', async t => {
  const folder = tempFolder(t, 'takeout-bad-'), archive = path.join(folder, 'mail.zip'), raw = path.join(folder, 'mail.mbox');
  const output = fs.mkdtempSync(path.join(folder, 'out-'));
  fs.writeFileSync(archive, fixtureZip([{ name: 'Takeout/Mail/good.mbox', data: first },
    { name: 'Takeout/Mail/damaged.mbox', data: second, deflate: true, crc: 0 }]));
  await assert.rejects(importGmailTakeout(archive, output, owner), { code: 'native_meta_entry_integrity' });
  fs.writeFileSync(archive, fixtureZip([{ name: 'Takeout/Mail/oversized.mbox', deflate: true,
    data: `${envelope}\nTo: ${'x'.repeat(66000)}\n\n${first}` }]));
  await assert.rejects(importGmailTakeout(archive, output, owner), { code: 'gmail_takeout_header' });
  fs.writeFileSync(raw, `${first}${envelope}\nFrom: ${owner}`);
  await assert.rejects(importGmailTakeout(raw, output, owner), { code: 'gmail_takeout_mbox' });
  assert.deepEqual(fs.readdirSync(output), []);
});
