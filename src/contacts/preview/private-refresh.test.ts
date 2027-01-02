import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { findBrowser } from '../../../scripts/fixtures.ts';
import { CollectionError, hash, hashJSON, REPO_ROOT, scriptHash } from '../core/lib.ts';
import { handoff, period } from '../dev/demo.ts';
import { cli, tempFolder } from '../dev/fixtures.ts';
import { fixtureZip } from '../dev/meta-zip-fixture.ts';
import { fakeSheetGrid, gwscliSchema, parseGwscli } from '../dev/fake-gwscli.ts';
import { RECEIPT_KIND } from '../protected/native-meta-run.ts';
import { ALLOWED_FIELDS, parseRunRequest, RUN_REQUEST_KIND } from '../protected/run-request.ts';
import { slimGroupMeExport } from '../review/groupme-slim.ts';
import { GMAIL_COVERAGE_FILE, gmailCoverageFile } from '../sources/gmail-snapshots.ts';
import { COVERAGE_LEDGER, type CoverageLedger } from './coverage-ledger.ts';
import { checkRefreshBrowser } from './private-refresh-browser.ts';
import { loadPrivateRefreshConfig, refreshCoverageBaselines } from './private-refresh-config.ts';
import { publishableFiles, publishRefreshTargets, REFRESH_PAGES, treeHashes } from './private-refresh-publish.ts';
import { runPrivateRefresh, standingSavedFiles } from './private-refresh.ts';

const approve = async () => true;
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const refreshCLI = path.join(__dirname, 'refresh-dashboard.ts');

function fixture(t: TestContext) {
  const root = fs.realpathSync(tempFolder(t, 'heartbeat-refresh-fixture-'));
  const directory = (name: string) => { const folder = path.join(root, name); fs.mkdirSync(folder); return folder; };
  const run = directory('run'), targets = [directory('primary'), directory('secondary')];
  const write = (name: string, value: unknown) => {
    const file = path.join(root, name);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const config = { schemaVersion: 1, kind: 'heartbeat-private-refresh', runDirectory: 'run',
    sources: { sheetRequest: 'sheet-request.json', manualRuns: ['projected.json'] },
    recipe: { args: [] as string[] }, publishTargets: ['primary', 'secondary'] };
  const readTime = '2026-12-01T00:00:00.000Z';
  const fields = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
    'Source CSV rows', 'Household (review)'];
  const values = [fields, ['fixture-contact', 'Fixture Contact', '[]', '[]', '[]', '[]', '[2]', '']];
  const sheetFile = write('baseline.json', { schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
    spreadsheetId: 'fixture-sheet', selectedTab: 'Fixture tab', retrievedAt: period.asOf, asOf: period.asOf,
    tabs: [{ title: 'Fixture tab', values }] });
  const original = fs.readFileSync(sheetFile);
  const schema = gwscliSchema('sheets', 'get_spreadsheet');
  write('sheet-request.json', { schemaVersion: 1, dataClass: 'private', kind: 'sheet-dashboard-refresh', sheetFile,
    saved: {}, cli: { schemaDigest: hash(schema), spreadsheetFlag: 'spreadsheetId' },
    tables: [{ title: 'Fixture tab', range: 'A1:H5', fields }], budget: { maxCalls: 2, timeoutMs: 1000, maxBytes: 10000 } });
  const metadata = { ...handoff('email', 'email'), dataClass: 'private' };
  metadata.pages[0].identities.forEach(identity => { delete identity.displayName; });
  const selected = Object.entries(metadata.pages[0]).flatMap(([kind, records]) =>
    Array.isArray(records) ? records.flatMap((record: object) => Object.keys(record).map(field => `${kind}.${field}`)) : []);
  write('projected.json', { schemaVersion: 1, dataClass: 'private', period, sources: [{
    source: metadata.source, account: metadata.account, connector: metadata.connector,
    fields: [...new Set(selected)], status: 'collected', operation: 'fixture-list-metadata', responseRefs: ['fixture-page'],
    retrievedAt: period.asOf, handoff: metadata, gaps: []
  }] });
  const receipts = () => read(path.join(run, 'private-refresh-receipt.json'));
  const commands: string[][] = [];
  const readSheet = { now: () => readTime, execute: (args: string[]) => {
    commands.push(args);
    const call = parseGwscli(args);
    return call.flags.has('schema') ? schema : fakeSheetGrid('Fixture tab', values);
  } };
  const configFile = () => write('private-refresh.json', config);
  return { root, directory, targets, run, readSheet, commands, original, sheetFile, config, configFile, receipts, write };
}

test('schema accepts the example and conversion preserves ordered saved arguments without overwriting files', async t => {
  const f = fixture(t), { config } = f;
  const source = f.directory('former'), results = f.directory('converted');
  const legacy = path.join(source, 'recipe.json'), converted = path.join(results, 'private-refresh.json');
  const args = ['--output', 'unused', '--sheet', 'old-sheet.json', '--observations', 'first.json',
    '--observations', 'second.json', '--previous-coverage', 'coverage-floor.json', '--time-zone', 'UTC'];
  fs.writeFileSync(legacy, JSON.stringify({ args }));
  const example = read(path.join(REPO_ROOT, 'docs', 'runbooks', 'private-refresh.synthetic.example.json'));
  assert.equal(loadPrivateRefreshConfig(f.write('example.json', example)).targets.length, 2);
  const template = f.write('template.json', config);
  const command = ['--convert-recipe', legacy, '--template', template, '--config', converted];
  assert.equal((await cli(refreshCLI, command)).status, 0);
  const migrated = loadPrivateRefreshConfig(converted);
  assert.deepEqual(migrated.recipe.observationsFile, ['first.json', 'second.json'].map(file => path.join(source, file)));
  assert.equal(migrated.recipe.timeZone, 'UTC');
  // An explicit saved coverage floor survives conversion, is pinned, and stays beside published ledgers.
  const floor = path.join(source, 'coverage-floor.json'), published = path.join(f.targets[0], COVERAGE_LEDGER);
  fs.writeFileSync(published, '{}');
  assert.equal(migrated.previousCoverageFile, floor);
  assert.ok(migrated.inputs.includes(floor) && migrated.savedBuildFiles.includes(floor));
  assert.deepEqual(refreshCoverageBaselines(migrated), [floor, published]);
  assert.deepEqual(refreshCoverageBaselines({ ...migrated, previousCoverageFile: published }), [published]);
  assert.equal(migrated.runDirectory, f.run);
  assert.equal(migrated.sheetRequest, path.join(f.root, config.sources.sheetRequest));
  assert.deepEqual(read(legacy), { args });
  assert.equal((await cli(refreshCLI, command)).status, 1);
  assert.throws(() => loadPrivateRefreshConfig(f.write('bad.json', { ...config, publishTargets: [] })), /does not match/);
});

test('a Gmail folder in the recipe passes and pins every saved copy, earlier ones included', t => {
  const f = fixture(t), copies = f.directory('gmail'), resumed = path.join(copies, 'run-2');
  fs.mkdirSync(resumed);
  const files = [path.join(copies, 'earlier.json'), path.join(resumed, 'gmail-gwscli-metadata.json')];
  files.forEach(file => fs.writeFileSync(file, '{}'));
  f.config.recipe.args.push('--gmail', 'gmail', '--gmail-remove', 'names');
  const loaded = loadPrivateRefreshConfig(f.configFile());
  assert.deepEqual(loaded.recipe.gmailFile, files);
  assert.deepEqual(loaded.recipe.gmailRemovals, ['names']);
  assert.ok(files.every(file => loaded.inputs.includes(file)) && !loaded.inputs.includes(copies));
});

test('refresh pins each historical Review links input alongside its tuple', t => {
  const f = fixture(t), oldMuse = f.write('old-muse.json', {});
  const journal = f.write('historical-edits.json', { kind: 'heartbeat-edits', entries: {} });
  const page = f.write('historical-page.html', {});
  const tuple = f.write('review-tuple.json', ['--sheet', path.basename(f.sheetFile), '--time-zone', 'UTC',
    '--muse', path.basename(oldMuse), '--historical-review-edits', path.basename(journal),
    '--historical-review-edits-sha256', hash(fs.readFileSync(journal)),
    '--historical-review-page', path.basename(page), '--historical-review-page-sha256', hash(fs.readFileSync(page))]);
  f.config.recipe.args.push('--reviewed-link-inputs', path.basename(tuple));
  const loaded = loadPrivateRefreshConfig(f.configFile());
  for (const file of [tuple, f.sheetFile, oldMuse, journal, page]) {
    assert.ok(loaded.inputs.includes(file));
    assert.ok(loaded.savedBuildFiles.includes(file));
  }
  assert.equal(loaded.recipe.reviewedLinkInputs[0].options.sheetFile, f.sheetFile);
  assert.deepEqual(loaded.recipe.reviewedLinkInputs[0].options.museFiles, [oldMuse]);
  assert.deepEqual(loaded.recipe.reviewedLinkInputs[0].historicalJournal,
    { file: journal, digest: hash(fs.readFileSync(journal)) });
  assert.deepEqual(loaded.recipe.reviewedLinkInputs[0].historicalPage,
    { file: page, digest: hash(fs.readFileSync(page)) });
  f.write(path.basename(tuple), ['--sheet', path.basename(f.sheetFile), '--historical-review-edits', path.basename(journal),
    '--historical-review-edits-sha256', hash(fs.readFileSync(journal))]);
  assert.throws(() => loadPrivateRefreshConfig(f.configFile()), /must be supplied together/);
  f.write(path.basename(tuple), ['--sheet', path.basename(f.sheetFile), '--historical-review-edits', path.basename(journal)]);
  assert.throws(() => loadPrivateRefreshConfig(f.configFile()), /must be supplied together/);
  f.write(path.basename(tuple), ['--sheet', path.basename(f.sheetFile), '--review-edits', 'journal.json']);
  assert.throws(() => loadPrivateRefreshConfig(f.configFile()), /only specify historical Sheet build inputs/);
});

test('refresh rejects tuple changes during approval but rollback does not need the tuple', async t => {
  const f = fixture(t), args = ['--sheet', path.basename(f.sheetFile)], name = 'review-tuple.json';
  const tuple = f.write(name, args);
  f.config.recipe.args.push('--reviewed-link-inputs', name);
  const config = f.configFile();
  await assert.rejects(runPrivateRefresh(config, 'refresh', { approve: async () => {
    f.write(name, [...args, '--time-zone', 'UTC']);
    return true;
  } }), { code: 'refresh_input_changed' });
  assert.deepEqual(fs.readdirSync(f.run), []);
  await runPrivateRefresh(config, 'refresh', { approve, readSheet: f.readSheet, browser: async () => {} });
  assert.equal(f.receipts().status, 'published');
  fs.unlinkSync(tuple);
  await runPrivateRefresh(config, 'rollback', { approve });
  assert.equal(f.receipts().status, 'rolled-back');
  assert.ok(f.targets.every(target => fs.readdirSync(target).length === 0));
});

test('daily Muse refresh pins unchanged exports and recovers a verified interrupted capture', async t => {
  const f = fixture(t), sync = f.directory('chat-recency');
  const input = path.join(f.root, 'contacts.csv');
  fs.writeFileSync(input, 'Name,Phone 1 - Value\nFictional Person,+12025550100\n');
  const config = f.write('muse-refresh.json', { ...f.config, sources: { museDirectory: sync },
    recipe: { args: ['--input', input] } });
  const exports = [
    { source: 'text-messages', file: 'chat-recency-2026-01-21.json', latest: 'latest.json', id: '+12025550100' },
    { source: 'messenger', file: 'messenger-2026-01-21.json', latest: 'messenger-latest.json', id: '1100' },
    { source: 'instagram', file: 'instagram-fixture-2026-01-21.json', latest: 'instagram-fixture-latest.json', id: '1200' },
    { source: 'whatsapp', file: 'whatsapp-2026-01-21.json', latest: 'whatsapp-latest.json', id: null }
  ].map(({ source, file, latest, id }) => {
    const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
      source, retrievedAt: '2026-01-21T23:27:00.123456-05:00', requestedPeriod: 'This month',
      ...(source !== 'whatsapp' && { request: 'Dates only' }),
      coverage: 'partial', gaps: ['Named chats only.'], selfIds: [], records: [{ chatType: 'direct',
        reportedChatId: source === 'messenger' ? 'a.a.9:9' : '900', groupName: null,
        participants: [{ id, name: 'Fictional Person', ...(source === 'whatsapp' && { phone: '+12025550100' }) }],
        lastActivityAt: '2026-01-21T20:01:00.987654-05:00',
        reportedLatestSentAt: null, nativeEvidenceVerified: false }]
    }, null, 2) + '\n');
    for (const name of [file, latest]) fs.writeFileSync(path.join(sync, name), bytes);
    return { source, bytes };
  });
  fs.writeFileSync(path.join(sync, 'other.json'), 'not an export');
  fs.writeFileSync(path.join(sync, 'HEARTBEAT-IMPORT-NOTES.md'), 'not an export');
  const build = path.join(f.run, 'build', 'preview'), capture = path.join(f.run, 'muse');
  await assert.rejects(runPrivateRefresh(config, 'refresh', { approve: async () => false }), { code: 'refresh_approval_required' });
  assert.deepEqual(fs.readdirSync(f.run), []);
  await assert.rejects(runPrivateRefresh(config, 'refresh', { approve, browser: async () => { throw new Error('fixture interruption'); } }),
    /stopped at browser \(refresh_step_failed\)/);
  assert.deepEqual(f.receipts().failure, { step: 'browser', code: 'refresh_step_failed' });
  const manifest: { exports: { source: string; inputDigest: string; retrievedDay: string; file: string }[] } =
    read(path.join(capture, 'muse-capture.private.json'));
  const report: { museSources: { source: string; droppedDirectGroupNames: number; file: string }[] } =
    read(path.join(build, 'contact-import.json'));
  assert.equal(manifest.exports.length, 4);
  assert.equal(report.museSources.length, 4);
  for (const { source, bytes } of exports) {
    const saved = manifest.exports.find(item => item.source === source);
    assert.ok(saved);
    assert.deepEqual([saved.inputDigest, saved.retrievedDay], [hash(bytes), '2026-01-21']);
    assert.deepEqual(fs.readFileSync(path.join(capture, saved.file)), bytes);
    const original = report.museSources.find(item => item.source === source);
    assert.ok(original);
    assert.equal(original.droppedDirectGroupNames, 1);
    assert.deepEqual(fs.readFileSync(path.join(build, original.file)), bytes);
  }
  fs.writeFileSync(path.join(sync, 'messenger-latest.json'), 'partial download during the next sync');
  const stage = path.join(f.run, '.refresh-stage-muse-fixture');
  fs.renameSync(capture, stage);
  const receipt = f.receipts();
  delete receipt.steps.muse;
  fs.writeFileSync(path.join(f.run, 'private-refresh-receipt.json'), JSON.stringify(receipt));
  const marker = path.join(stage, 'private-refresh-step.json'), markerBytes = fs.readFileSync(marker);
  fs.unlinkSync(marker);
  const dependencies = { approve, browser: async () => {} };
  await assert.rejects(runPrivateRefresh(config, 'refresh', dependencies), { code: 'refresh_muse_interrupted' });
  assert.ok(!fs.existsSync(capture), 'an unpinned stage must not be promoted or recaptured');
  fs.writeFileSync(marker, markerBytes);
  const copied = path.join(stage, manifest.exports[0].file), bytes = fs.readFileSync(copied);
  fs.appendFileSync(copied, '\n');
  await assert.rejects(runPrivateRefresh(config, 'refresh', dependencies), { code: 'refresh_checkpoint_changed' });
  assert.ok(!fs.existsSync(capture), 'the tree digest must match before promotion');
  fs.writeFileSync(copied, bytes);
  await runPrivateRefresh(config, 'refresh', { approve, browser: async () => {} });
  assert.deepEqual(read(path.join(capture, 'muse-capture.private.json')), manifest);
  const ledger: CoverageLedger = read(path.join(f.targets[0], 'coverage-ledger.json'));
  const messages = ledger.sources.find(source => source.source === 'messages');
  assert.ok(messages?.muse);
  assert.deepEqual([messages.captured, messages.muse.date, messages.muse.stale], [1, '2026-01-21', true]);
  assert.equal(ledger.sources.find(source => source.source === 'whatsapp')?.captured, 1);
  assert.match(fs.readFileSync(path.join(f.targets[0], 'sources.html'), 'utf8'), /Newest Muse export:[^]*data-muse-retrieved[^>]*><strong>Needs refresh\.<\/strong>/);
});

test('daily Muse refresh rejects writable destinations inside the synced folder before writing', async t => {
  const f = fixture(t), sync = f.directory('chat-recency'), nested = path.join(sync, 'writable');
  fs.mkdirSync(nested);
  const setup = { ...f.config, sources: { ...f.config.sources, museDirectory: sync } };
  for (const destinations of [{ runDirectory: nested }, { publishTargets: [nested] }]) {
    const config = f.write('muse-overlap.json', { ...setup, ...destinations });
    await assert.rejects(runPrivateRefresh(config, 'refresh', { approve }), { code: 'unsafe_refresh_overlap' });
    assert.deepEqual(fs.readdirSync(nested), []);
    assert.deepEqual(fs.readdirSync(f.run), []);
  }
});

test('the recipe passes the helper edit store to each build without pinning it', t => {
  const f = fixture(t);
  f.config.recipe.args.push('--review-edits', 'helper/heartbeat-edits.jsonl');
  const loaded = loadPrivateRefreshConfig(f.configFile()), store = path.join(f.root, 'helper', 'heartbeat-edits.jsonl');
  assert.equal(loaded.recipe.reviewEditsFile, store);
  assert.ok(!loaded.inputs.includes(store), 'the helper keeps saving choices, so a refresh must not reject its changes');
});

test('no approval or an edited approved config leaves everything untouched', async t => {
  const f = fixture(t), configFile = f.configFile();
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', { approve: async () => false }),
    { code: 'refresh_approval_required' });
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', { approve: async () => {
    fs.appendFileSync(configFile, '\n'); return true;
  } }), { code: 'refresh_input_changed' });
  assert.deepEqual(fs.readdirSync(f.run), []);
  assert.deepEqual(f.targets.map(target => fs.readdirSync(target)), [[], []]);
});

test('approval pins the referenced Sheet request and baseline before any source call', async t => {
  const f = fixture(t), configFile = f.configFile();
  for (const file of [path.join(f.root, f.config.sources.sheetRequest), f.sheetFile]) {
    const original = fs.readFileSync(file);
    await assert.rejects(runPrivateRefresh(configFile, 'refresh', { readSheet: f.readSheet, approve: async () => {
      fs.appendFileSync(file, '\n'); return true;
    } }), { code: 'refresh_input_changed' });
    fs.writeFileSync(file, original);
  }
  assert.deepEqual(f.commands, []);
  assert.deepEqual(fs.readdirSync(f.run), []);
});

test('a refresh never publishes less Gmail than the targets already show', async t => {
  const f = fixture(t), coverage = JSON.stringify({ schemaVersion: 1, kind: 'heartbeat-gmail-coverage',
    merged: { threads: 3, messages: 3, namedAddresses: 2, latestActivity: '2026-11-24T10:00:00.000Z' } });
  for (const target of f.targets) fs.writeFileSync(path.join(target, 'gmail-coverage.json'), coverage);
  await assert.rejects(runPrivateRefresh(f.configFile(), 'refresh', { approve, readSheet: f.readSheet,
    browser: async () => assert.fail('Browser verification ran after Gmail coverage dropped') }),
  { code: 'gmail_coverage_dropped' });
  for (const target of f.targets) {
    assert.deepEqual(fs.readdirSync(target), ['gmail-coverage.json']);
    assert.equal(fs.readFileSync(path.join(target, 'gmail-coverage.json'), 'utf8'), coverage);
  }
});

test('a saved Gmail migration manifest cannot replace newer published coverage', async t => {
  const f = fixture(t);
  const merged: { threads: number | null; messages: number; namedAddresses: number; latestActivity: string | null } =
    { threads: null, messages: 0, namedAddresses: 0, latestActivity: null };
  const prior = f.write('prior-import.json', { gmail: { coverageComparison: { merged } } });
  f.config.recipe.args.push('--gmail-previous', prior);
  const published = path.join(f.targets[1], 'gmail-coverage.json');
  const newer = { ...merged, threads: 1, messages: 1 };
  fs.writeFileSync(path.join(f.targets[0], 'gmail-coverage.json'),
    JSON.stringify({ kind: 'heartbeat-gmail-coverage', schemaVersion: 2, merged }));
  fs.writeFileSync(published, JSON.stringify({ kind: 'heartbeat-gmail-coverage', schemaVersion: 2, merged: newer }));
  await assert.rejects(runPrivateRefresh(f.configFile(), 'refresh', { approve, readSheet: f.readSheet,
    browser: async () => assert.fail('Browser verification ran after Gmail coverage dropped') }),
  { code: 'gmail_coverage_dropped' });
  assert.deepEqual(read(published).merged, newer);
});

function gmailFixture(f: ReturnType<typeof fixture>) {
  const account = 'owner@example.invalid', latestActivity = '2026-11-24T10:00:00.000Z';
  f.write('gmail.json', { schemaVersion: 2, dataClass: 'private', kind: 'gmail-native-metadata-evidence',
    source: 'email', connector: 'gmail-metadata-native-v2', account, accountEvidence: 'owner-confirmed',
    selectedFields: ['id', 'threadId', 'labelIds', 'payload.headers'],
    retrieval: { retrievedAt: period.asOf, asOf: null, route: 'synthetic', query: null, pages: 1, cursorComplete: false, cursors: [] },
    coverage: { start: null, end: null, completeness: 'partial', basis: 'Synthetic fixture' },
    messages: Array.from({ length: 3 }, (_, index) => ({
      message: { id: `m${index}`, threadId: `t${index}`, labelIds: ['SENT'], payload: { headers: [
        { name: 'From', value: account }, { name: 'To', value: 'fixture@example.invalid' },
        { name: 'Date', value: new Date(latestActivity).toUTCString() }] } },
      direction: 'sent', directionEvidence: 'SENT label' })),
    excludedCandidates: [] });
  f.config.recipe.args.push('--gmail', 'gmail.json');
  const coverage = (threads: number, namedAddresses = 0) =>
    gmailCoverageFile({ threads, messages: threads, namedAddresses, latestActivity });
  const targetFloor = (index: number, threads: number) =>
    fs.writeFileSync(path.join(f.targets[index], GMAIL_COVERAGE_FILE), JSON.stringify(coverage(threads)));
  const assertTargets = (counts: number[]) => {
    for (const [index, target] of f.targets.entries()) {
      assert.deepEqual(fs.readdirSync(target), [GMAIL_COVERAGE_FILE]);
      assert.deepEqual(read(path.join(target, GMAIL_COVERAGE_FILE)), coverage(counts[index]));
    }
    assert.deepEqual(f.receipts().targets, {});
    assert.equal(fs.existsSync(path.join(f.run, 'recovery-1')), false);
  };
  return { coverage, targetFloor, assertTargets };
}

test('fresh Gmail coverage checks both target orders even with a lower explicit floor', async t => {
  for (const order of [['primary', 'secondary'], ['secondary', 'primary']]) {
    await t.test(order.join(' then '), async t => {
      const f = fixture(t), { coverage, targetFloor, assertTargets } = gmailFixture(f);
      targetFloor(0, 3);
      targetFloor(1, 10);
      f.write('gmail-baseline.json', coverage(3));
      f.config.recipe.args.push('--gmail-previous', 'gmail-baseline.json');
      f.config.publishTargets = order;
      await assert.rejects(runPrivateRefresh(f.configFile(), 'refresh', { approve, readSheet: f.readSheet,
        browser: async () => assert.fail('Browser verification ran after Gmail coverage dropped') }), { code: 'gmail_coverage_dropped' });
      assert.deepEqual(f.receipts().failure, { step: 'coverage', code: 'gmail_coverage_dropped' });
      assertTargets([3, 10]);
    });
  }
});

test('a target advanced after build or before resume is not overwritten by a cached three-thread build', async t => {
  const f = fixture(t), { targetFloor, assertTargets } = gmailFixture(f);
  targetFloor(0, 3);
  targetFloor(1, 3);
  const config = f.configFile(), dependencies = { approve, readSheet: f.readSheet };
  await assert.rejects(runPrivateRefresh(config, 'refresh', { ...dependencies, browser: async () => {
    targetFloor(1, 10);
  } }), { code: 'gmail_coverage_dropped' });
  const originalBuild = f.receipts().steps.build;
  assert.ok(originalBuild);
  assertTargets([3, 10]);

  await assert.rejects(runPrivateRefresh(config, 'refresh', { ...dependencies,
    browser: async () => assert.fail('Browser verification should not run again') }), { code: 'gmail_coverage_dropped' });
  assert.deepEqual(f.receipts().steps.build, originalBuild);
  assert.deepEqual(f.receipts().failure, { step: 'coverage', code: 'gmail_coverage_dropped' });
  assertTargets([3, 10]);
});

test('the explicit Gmail baseline still gates losses and approved removals stay in the build receipt', async t => {
  const f = fixture(t), { coverage, targetFloor, assertTargets } = gmailFixture(f);
  targetFloor(0, 3);
  targetFloor(1, 3);
  f.write('gmail-baseline.json', coverage(3, 1));
  f.config.recipe.args.push('--gmail-previous', 'gmail-baseline.json');
  const dependencies = { approve, readSheet: f.readSheet, browser: async () => {} };
  await assert.rejects(runPrivateRefresh(f.configFile(), 'refresh', dependencies), { code: 'gmail_coverage_dropped' });
  assertTargets([3, 3]);

  const approvedRun = f.directory('approved-run');
  f.config.runDirectory = 'approved-run';
  f.config.recipe.args.push('--gmail-remove', 'names', '--gmail-remove', 'threads');
  targetFloor(1, 10);
  await runPrivateRefresh(f.configFile(), 'refresh', dependencies);
  const manifest = read(path.join(approvedRun, 'build', 'preview', 'contact-import.json'));
  assert.deepEqual(manifest.gmail.coverageComparison.removed, ['names', 'threads']);
  assert.equal(manifest.gmail.coverageComparison.previous.namedAddresses, 1);
  assert.deepEqual(f.targets.map(target => read(path.join(target, GMAIL_COVERAGE_FILE)).merged.threads), [3, 3]);
  const receipt = read(path.join(approvedRun, 'private-refresh-receipt.json'));
  assert.equal(receipt.status, 'published');
  assert.deepEqual(receipt.targets, { 1: 'published', 2: 'published' });
});

test('a real critical-field gate failure stops before browser verification and publication', async t => {
  const f = fixture(t), route = '/web/u/0/conversations', now = '2026-12-02T18:00:00.000Z';
  const participantMetadata: unknown[] = [];
  const batch = (batchIndex: number, groupName: string | null) => ({
    schemaVersion: 1, dataClass: 'private', kind: 'google-messages-incremental-ui-metadata-batch',
    runId: 'fixture-run', asOf: now, timeZone: 'UTC', batchIndex, retrievedAt: now, sourceRoute: route,
    selectedScope: 'normal-inbox-only', sourceActionsUsed: 1, bodyExtraction: false,
    spamExclusion: { scope: 'normal-inbox-only', knownSpamExcluded: true, unknownSpamStatusNotInferred: true },
    coverage: { completeness: 'partial', exactNativeTimestamps: false, historicalMembershipVerified: false,
      sourceEndVerified: false, snapshotLocalIdsOnly: true },
    conversations: [{ threadUiId: 'fixture-group', idKind: 'snapshot-local', sourcePath: `${route}/fixture-group`,
      kind: 'group', groupName, displayedActivityLabel: 'Fixture label', normalInboxObserved: true,
      spamStatus: 'no-explicit-flag-observed-otherwise-unknown', observedAt: now, participantMetadata,
      observations: [{ messageUiId: 'fixture-message', idKind: 'snapshot-local', bodyExtracted: false,
        dateLabel: 'Wednesday, Dec 2, 2026 \u00b7 9:41 AM', observedAt: now, timestampEvidence: 'Synthetic date label.' }] }]
  });
  // The merged chart keeps the first group metadata, but the gate sees the later raw group name.
  const first = f.write('messages-1.json', batch(1, null));
  const second = f.write('messages-2.json', batch(2, 'Fixture Circle'));
  f.config.recipe.args.push('--observations', first, '--observations', second, '--time-zone', 'UTC');
  for (const target of f.targets) fs.writeFileSync(path.join(target, 'dashboard.html'), 'prior dashboard');
  await assert.rejects(runPrivateRefresh(f.configFile(), 'refresh', { approve, readSheet: f.readSheet,
    browser: async () => assert.fail('Browser verification ran after a failed gate') }),
  { code: 'critical_field_dropped', message: /Google Messages group chat name: 1 in source, 1 dropped before the chart/ });
  assert.deepEqual(f.receipts().failure, { step: 'coverage', code: 'critical_field_dropped' });
  assert.equal(f.receipts().steps.build, undefined);
  for (const target of f.targets) {
    assert.deepEqual(fs.readdirSync(target), ['dashboard.html']);
    assert.equal(fs.readFileSync(path.join(target, 'dashboard.html'), 'utf8'), 'prior dashboard');
  }
});

test('an unexplained duplicate stops private refresh and retains local diagnostics only', async t => {
  const f = fixture(t), now = '2026-12-02T18:00:00.000Z';
  const muse = f.write('muse.json', { schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    source: 'messenger', retrievedAt: now, requestedPeriod: 'Synthetic period', coverage: 'partial', gaps: ['Synthetic gap'],
    records: [{ chatType: 'one_to_one', reportedChatId: 'fixture-chat', reportedLatestSentAt: '2026-12-01T11:00:00.000Z',
      nativeEvidenceVerified: false, participants: [{ id: null, name: 'Fixture Contact' }] }] });
  const self = f.write('self.json', { schemaVersion: 1, dataClass: 'private', kind: 'owner-name-rule',
    ownerName: 'Fixture Owner', confirmedAt: now, hiddenNames: ['Fixture Contact'] });
  f.config.recipe.args.push('--muse', muse, '--self-links', self);
  for (const target of f.targets) fs.writeFileSync(path.join(target, 'dashboard.html'), 'prior dashboard');
  await assert.rejects(runPrivateRefresh(f.configFile(), 'refresh', { approve, readSheet: f.readSheet,
    browser: async () => assert.fail('Browser verification ran after a failed duplicate gate') }),
  { code: 'unexplained_duplicate_people', message: /1 unexplained full-name pair/ });
  const receipt = f.receipts();
  assert.deepEqual(receipt.failure, { step: 'coverage', code: 'unexplained_duplicate_people' });
  assert.equal(receipt.steps.build, undefined);
  const stage = fs.readdirSync(f.run).find(name => name.startsWith('.refresh-stage-build-'));
  assert.ok(stage);
  assert.deepEqual(fs.readdirSync(path.join(f.run, stage)).sort(), ['coverage-ledger.json', 'duplicate-coverage.failed.json']);
  for (const target of f.targets) {
    assert.deepEqual(fs.readdirSync(target), ['dashboard.html']);
    assert.equal(fs.readFileSync(path.join(target, 'dashboard.html'), 'utf8'), 'prior dashboard');
  }
});

test('a CSV-only refresh accepts the gate report without covered sources', async t => {
  const f = fixture(t), csv = path.join(f.root, 'contacts.csv');
  fs.writeFileSync(csv, 'First Name,Last Name,E-mail 1 - Value\r\nFixture,Contact,contact@example.com\r\n');
  const configFile = f.write('private-refresh.json', {
    ...f.config, sources: {}, recipe: { args: ['--input', csv] }
  });
  await runPrivateRefresh(configFile, 'refresh', { approve, browser: async preview => {
    const { fieldCoverage } = read(path.join(preview, 'contact-import.json'));
    assert.equal(fieldCoverage.status, 'passed');
    assert.deepEqual(fieldCoverage.sources, []);
  } });
  assert.equal(f.receipts().status, 'published');
  assert.ok(f.targets.every(target => fs.existsSync(path.join(target, 'dashboard.html'))));
});

test('a refresh rechecks Gmail coverage that changed after the build', async t => {
  const f = fixture(t), configFile = f.configFile();
  const published = path.join(f.targets[1], 'gmail-coverage.json');
  const coverage = '{"schemaVersion":2,"kind":"heartbeat-gmail-coverage","merged":{"threads":1,"messages":1,"namedAddresses":0,"latestActivity":null}}';
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', { approve, readSheet: f.readSheet, browser: async () => {
    fs.writeFileSync(published, coverage);
  } }), { code: 'gmail_coverage_dropped' });
  assert.equal(fs.readFileSync(published, 'utf8'), coverage);
  assert.ok(f.targets.every(target => !fs.existsSync(path.join(target, 'dashboard.html'))));
});

test('a refresh with saved group chat activity opens Connections and refuses to publish a chart that does not', async t => {
  const f = fixture(t);
  // Two captures of one group date each member from the roster that listed them, like daily Muse exports.
  for (const day of ['01', '02']) f.config.recipe.args.push('--muse', f.write(`muse-${day}.json`, {
    schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: `2026-12-${day}T12:00:00.000Z`, requestedPeriod: 'Synthetic period', coverage: 'partial', gaps: ['Synthetic gap'],
    records: [{ chatType: 'group', reportedChatId: 'fixture-group', groupName: 'Fixture Circle',
      reportedLatestSentAt: `2026-12-${day}T11:00:00.000Z`, nativeEvidenceVerified: false,
      participants: [{ id: '1', name: 'Other Fixture' }, { id: '2', name: 'Another Fixture' }] }] }));
  f.config.recipe.args.push('--time-zone', 'UTC');
  const configFile = f.configFile(), preview = path.join(f.run, 'build', 'preview');
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', { approve, readSheet: f.readSheet, browser: async () => {
    throw new CollectionError('fixture_browser_failure', 'Synthetic pause before publication.');
  } }), { code: 'fixture_browser_failure' });
  const connections = path.join(preview, 'connections.html'), page = fs.readFileSync(connections, 'utf8');
  assert.match(page, /"sharedGroupActivity":/, 'the chart reads saved group rosters');
  const pages = fs.readdirSync(preview).filter(name => name.endsWith('.html'));
  assert.deepEqual(REFRESH_PAGES.filter(name => !pages.includes(name)), []);
  // tsx wraps named local functions in __name(), which toString() copies into pages that never define it.
  assert.deepEqual(pages.filter(name => /\b__name\b/.test(fs.readFileSync(path.join(preview, name), 'utf8'))), []);
  if (!findBrowser()) return;
  const broken = 'const memberChatActivity=()=>{throw new Error("fixture")};';
  const script = [...page.matchAll(/<script\b[^>]*>([^]*?)<\/script>/g)].map(match => match[1])
    .find(body => body.includes('const memberChatActivity='));
  assert.ok(script);
  const changed = script.replace(/const memberChatActivity=[^]*?(?=const chronology=)/, () => broken);
  assert.ok(changed.includes(broken));
  const profile = f.directory('profile'), copy = path.join(f.root, 'broken-preview');
  fs.cpSync(preview, copy, { recursive: true });
  fs.writeFileSync(path.join(copy, 'connections.html'), page.replace(script, () => changed).replace(scriptHash(script), scriptHash(changed)));
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', { approve, readSheet: f.readSheet,
    browser: () => checkRefreshBrowser(copy, profile) }), { code: 'refresh_connections_chart' });
  assert.deepEqual(f.receipts().failure, { step: 'browser', code: 'refresh_connections_chart' });
  assert.deepEqual(f.targets.map(target => fs.readdirSync(target)), [[], []]);
  await runPrivateRefresh(configFile, 'refresh', { approve, readSheet: f.readSheet });
  assert.equal(f.receipts().status, 'published');
});

test('private refresh rejects a changed built renderer even with a matching CSP hash', async t => {
  const f = fixture(t), now = '2026-12-02T00:00:00.000Z';
  const muse = f.write('muse.json', { schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    source: 'messenger', retrievedAt: now, requestedPeriod: 'Synthetic period', coverage: 'partial', gaps: ['Synthetic gap'],
    records: [{ chatType: 'one_to_one', reportedChatId: 'fixture-chat', reportedLatestSentAt: '2026-12-01T11:00:00.000Z',
      nativeEvidenceVerified: false, participants: [{ id: null, name: 'Other Fixture' }] }] });
  f.config.recipe.args.push('--muse', muse, '--time-zone', 'UTC');
  const configFile = f.configFile();
  for (const target of f.targets) fs.writeFileSync(path.join(target, 'dashboard.html'), 'prior dashboard');
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', { approve, readSheet: f.readSheet, browser: async preview => {
    const file = path.join(preview, 'connections.html'), page = fs.readFileSync(file, 'utf8');
    const bundle = page.match(/<script id="graphiti-renderer">([^]*?)<\/script>/);
    assert.ok(bundle, 'the synthetic Connections chart bundles Graphiti');
    const stale = `${bundle[1]}\n/* different renderer bytes */`;
    fs.writeFileSync(file, page.replace(bundle[1], () => stale).replace(scriptHash(bundle[1]), scriptHash(stale)));
  } }), { code: 'renderer_mismatch', message: /Graphiti script in connections\.html/ });
  assert.deepEqual(f.receipts().failure, { step: 'publish', code: 'renderer_mismatch' });
  for (const target of f.targets) {
    assert.deepEqual(fs.readdirSync(target), ['dashboard.html']);
    assert.equal(fs.readFileSync(path.join(target, 'dashboard.html'), 'utf8'), 'prior dashboard');
  }
});

test('private refresh resumes after browser failure, verifies both targets and rolls them back', async t => {
  const f = fixture(t), configFile = f.configFile();
  for (const target of f.targets) fs.writeFileSync(path.join(target, 'dashboard.html'), 'prior dashboard');
  const browser = async (preview: string, profile: string) => {
    assert.equal(read(path.join(preview, 'contact-import.json')).fieldCoverage.status, 'passed');
    assert.ok(fs.existsSync(path.join(preview, 'sources.html')));
    assert.ok(fs.existsSync(path.join(preview, 'triage.html')));
    if (findBrowser()) await checkRefreshBrowser(preview, profile);
  };
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', { approve, readSheet: f.readSheet,
    browser: async () => { throw new CollectionError('fixture_browser_failure', 'Synthetic interruption.'); } }),
  { code: 'fixture_browser_failure' });
  assert.equal(f.receipts().failure.step, 'browser');
  const staged = f.receipts().steps;
  const completed = path.join(f.run, 'sheet'), markerName = 'private-refresh-step.json';
  const interrupted = path.join(f.run, '.refresh-stage-sheet-fixture');
  fs.renameSync(completed, interrupted);
  const markerFile = path.join(interrupted, markerName);
  const markerBytes = fs.readFileSync(markerFile);
  fs.unlinkSync(markerFile);
  fs.writeFileSync(path.join(interrupted, 'private-refresh-step.pending'), '{"interrupted":');
  const receiptFile = path.join(f.run, 'private-refresh-receipt.json');
  const partial = f.receipts();
  delete partial.steps.sheet;
  fs.writeFileSync(receiptFile, JSON.stringify(partial));
  assert.equal(fs.existsSync(path.join(f.run, 'manual-1', 'manual-handoff.json')), true);
  assert.deepEqual(f.targets.map(target => fs.readdirSync(target)), [['dashboard.html'], ['dashboard.html']]);
  const bundle = path.join(interrupted, 'refresh', 'bundle');
  const schemaFile = path.join(bundle, 'get-spreadsheet-schema.original.json');
  const sheetReceiptFile = path.join(bundle, 'sheet-refresh.json');
  const schemaBytes = fs.readFileSync(schemaFile), sheetReceiptBytes = fs.readFileSync(sheetReceiptFile);
  const differentSchema = '{"synthetic":"unapproved schema"}';
  const sheetReceipt = read(sheetReceiptFile);
  sheetReceipt.receipts[0].digest = hash(differentSchema);
  sheetReceipt.receipts[0].bytes = Buffer.byteLength(differentSchema);
  fs.writeFileSync(schemaFile, differentSchema);
  fs.writeFileSync(sheetReceiptFile, JSON.stringify(sheetReceipt));
  const rejectUnapprovedSchema = async () => {
    await assert.rejects(runPrivateRefresh(configFile, 'refresh', { approve, readSheet: f.readSheet, browser }),
      { code: 'refresh_sheet_receipt_mismatch' });
    assert.equal(f.receipts().steps.sheet, undefined);
  };
  await rejectUnapprovedSchema();
  fs.writeFileSync(markerFile, JSON.stringify({ ...JSON.parse(markerBytes.toString()),
    digest: hashJSON(treeHashes(interrupted, markerName)) }));
  await rejectUnapprovedSchema();
  assert.ok(fs.existsSync(path.join(completed, markerName)));
  await rejectUnapprovedSchema();
  assert.equal(f.commands.length, 2);
  const completedBundle = path.join(completed, 'refresh', 'bundle');
  fs.writeFileSync(path.join(completedBundle, path.basename(schemaFile)), schemaBytes);
  fs.writeFileSync(path.join(completedBundle, path.basename(sheetReceiptFile)), sheetReceiptBytes);
  fs.writeFileSync(path.join(completed, markerName), markerBytes);
  await runPrivateRefresh(configFile, 'refresh', { approve, readSheet: f.readSheet, browser });
  assert.equal(f.commands.length, 2);
  assert.equal(f.receipts().steps.sheet.digest, staged.sheet.digest);
  for (const key of ['manual-1', 'build']) assert.deepEqual(f.receipts().steps[key], staged[key]);
  assert.deepEqual(f.receipts().targets, { 1: 'published', 2: 'published' });
  const pinnedScript = fs.readFileSync(require.resolve('graphiti/network-browser-classic.js'), 'utf8').replace(/\r\n?/g, '\n');
  assert.equal(f.receipts().rendererDigest, hash(pinnedScript));
  assert.equal(f.receipts().status, 'published');
  assert.deepEqual(fs.readFileSync(f.sheetFile), f.original);
  for (const target of f.targets) {
    for (const page of ['dashboard.html', 'connections.html']) {
      assert.deepEqual(fs.readFileSync(path.join(target, page)), fs.readFileSync(path.join(f.run, 'build', 'preview', page)));
    }
    assert.ok(!fs.existsSync(path.join(target, 'contact-import.json')));
  }
  await runPrivateRefresh(configFile, 'rollback', { approve });
  await runPrivateRefresh(configFile, 'rollback', { approve });
  assert.equal(f.receipts().status, 'rolled-back');
  for (const target of f.targets) {
    assert.deepEqual(fs.readdirSync(target), ['dashboard.html']);
    assert.equal(fs.readFileSync(path.join(target, 'dashboard.html'), 'utf8'), 'prior dashboard');
  }
});

test('GroupMe preparation and a committed protected run can resume without replaying extraction', {
  skip: process.platform !== 'win32' && 'protected paths are Windows-only'
}, async t => {
  const f = fixture(t), archive = path.join(f.root, '00001.zip'), preflight = f.directory('preflight');
  const sample = fixtureZip([
    { name: 'profile/profile.json', data: '{"id":"11"}' },
    { name: '1/conversation.json', data: '{"id":"1","name":"Fixture Group","members":[{"user_id":"11"},{"user_id":"12","name":"Fixture Peer"}]}' },
    { name: '1/message.json', data: JSON.stringify([{ id: '1', created_at: 1772452800, sender_type: 'user',
      sender_id: '12', user_id: '12', group_id: '1', system: false, name: 'Fixture Peer', text: 'Fictional content' }]) }
  ]);
  fs.writeFileSync(archive, sample);
  const { report, exitCode } = slimGroupMeExport([archive], preflight);
  assert.equal(exitCode, 0);
  assert.ok(report.archive);
  const outputRoot = f.directory('protected'), now = new Date(), expiresAt = new Date(now.getTime() + 86_400_000).toISOString();
  const profile = 'groupme-export-v1', accountId = 'fixture', retrievedAt = now.toISOString();
  const request = f.write('native-request.json', { schemaVersion: 1, kind: RUN_REQUEST_KIND, dataClass: 'private',
    authorityExpiresAt: expiresAt, outputRoot, retention: { basis: 'Synthetic fixture', expiresAt }, allowedFields: ALLOWED_FIELDS,
    inputs: [{ profile, accountId, archive: path.join(f.run, 'groupme', 'groupme-metadata.zip'),
      archiveSha256: report.archive.sha256, retrievedAt, self: { nativeIds: ['11'], names: [] } }] });
  const configFile = f.write('private-refresh.json', { ...f.config, sources: { ...f.config.sources,
    groupMeParts: [archive], nativeMetaRequest: request } });
  const runNative = async (file: string): Promise<never> => {
    const parsed = parseRunRequest(fs.readFileSync(file), 'private'), [input] = parsed.inputs;
    assert.equal(hash(fs.readFileSync(input.archive)), input.archiveSha256);
    const committed = path.join(outputRoot, 'run'), output = 'native-meta-groupme.json';
    fs.mkdirSync(committed);
    // Supply a fictional committed projection at the protected boundary; never call live probes.
    const projection = JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'heartbeat-native-meta-dashboard-input',
      source: 'groupme', profile, profileVersion: '1', profileStatus: 'canary-passed', runId: randomUUID(),
      requestDigest: parsed.requestDigest, archiveSha256: input.archiveSha256, accountId, retrievedAt, builtAt: retrievedAt,
      expiresAt, retentionBasis: parsed.retention.basis, coverage: 'partial', limitations: [], gaps: ['Synthetic fixture'],
      records: [{ chatType: 'group', reportedChatId: '1', groupName: 'Fixture Group',
        participants: [{ id: '12', name: 'Fixture Peer' }], reportedLatestSentAt: '2026-03-02T12:00:00.000Z' }] });
    fs.writeFileSync(path.join(committed, output), projection);
    fs.writeFileSync(path.join(committed, 'run-receipt.json'), JSON.stringify({ schemaVersion: 1, kind: RECEIPT_KIND,
      dataClass: 'private', status: 'committed', requestDigest: parsed.requestDigest,
      outputs: [{ file: output, sha256: hash(projection) }] }));
    throw new CollectionError('fixture_native_interrupted', 'Synthetic interruption after commit.');
  };
  const deps = { approve, readSheet: f.readSheet, runNative, browser: async () => {
    throw new CollectionError('fixture_browser_failure', 'Synthetic pause before publication.');
  } };
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', deps), { code: 'fixture_native_interrupted' });
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', { ...deps, runNative: async () => {
    assert.fail('Protected extraction replayed after commit');
  } }), { code: 'fixture_browser_failure' });
  assert.ok(f.receipts().steps.native);
  assert.equal(f.commands.length, 2);
  assert.deepEqual(fs.readFileSync(archive), sample);
  assert.deepEqual(f.targets.map(target => fs.readdirSync(target)), [[], []]);
});

test('a refresh reuses saved committed native runs after collection authority lapses, without collecting', {
  skip: process.platform !== 'win32' && 'protected paths are Windows-only'
}, async t => {
  const f = fixture(t), outputRoot = f.directory('protected'), day = 86_400_000;
  const expiresAt = new Date(Date.now() + day).toISOString(), retrievedAt = new Date(Date.now() - 2 * day).toISOString();
  const profile = 'groupme-export-v1', accountId = 'fixture';
  const request = f.write('native-request.json', { schemaVersion: 1, kind: RUN_REQUEST_KIND, dataClass: 'private',
    authorityExpiresAt: new Date(Date.now() - day).toISOString(), outputRoot, retention: { basis: 'Synthetic fixture', expiresAt },
    allowedFields: ALLOWED_FIELDS, inputs: [{ profile, accountId, archive: path.join(f.root, 'groupme.zip'),
      archiveSha256: 'a'.repeat(64), retrievedAt, self: { nativeIds: ['11'], names: [] } }] });
  const parsed = parseRunRequest(fs.readFileSync(request), 'private', new Date(), { committedOutputs: true });
  const committed = path.join(outputRoot, 'run'), output = path.join(committed, 'native-meta-groupme.json');
  const projection = JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'heartbeat-native-meta-dashboard-input',
    source: 'groupme', profile, profileVersion: '1', profileStatus: 'canary-passed', runId: randomUUID(),
    requestDigest: parsed.requestDigest, archiveSha256: 'a'.repeat(64), accountId, retrievedAt, builtAt: retrievedAt,
    expiresAt, retentionBasis: parsed.retention.basis, coverage: 'partial', limitations: [], gaps: ['Synthetic fixture'],
    records: [{ chatType: 'group', reportedChatId: '1', groupName: 'Fixture Group',
      participants: [{ id: '12', name: 'Fixture Peer' }], reportedLatestSentAt: '2026-03-02T12:00:00.000Z' }] });
  fs.mkdirSync(committed);
  fs.writeFileSync(output, projection);
  fs.writeFileSync(path.join(committed, 'run-receipt.json'), JSON.stringify({ schemaVersion: 1, kind: RECEIPT_KIND,
    dataClass: 'private', status: 'committed', requestDigest: parsed.requestDigest,
    outputs: [{ file: 'native-meta-groupme.json', sha256: hash(projection) }] }));
  const configFile = f.write('private-refresh.json', { ...f.config, sources: { ...f.config.sources, nativeMetaRuns: [request] } });
  const deps = { approve, readSheet: f.readSheet, runNative: async (): Promise<never> => assert.fail('Saved runs must not collect'),
    browser: async () => { throw new CollectionError('fixture_browser_failure', 'Synthetic pause before publication.'); } };
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', deps), { code: 'fixture_browser_failure' });
  fs.appendFileSync(output, ' ');
  await assert.rejects(runPrivateRefresh(configFile, 'refresh', deps), { code: 'refresh_native_receipt_mismatch' });
  assert.deepEqual(f.targets.map(target => fs.readdirSync(target)), [[], []]);
});

test('recovery resumes interrupted publication but refuses to overwrite a later generation', t => {
  const f = fixture(t), build = f.directory('build-fixture');
  for (const name of ['dashboard.html', 'reach-out.html', 'connections.html', 'people.html', 'activity.html', 'sources.html', 'link-people.html']) {
    fs.writeFileSync(path.join(build, name), 'fixture page');
  }
  fs.writeFileSync(path.join(f.targets[0], 'triage.html'), 'prior optional view');
  const assets = publishableFiles(treeHashes(build));
  const published = new Set<number>();
  const old = { root: f.run, targets: f.targets, generation: randomUUID(), touched: (index: number) => published.has(index),
    onTarget: (index: number) => { published.add(index); } };
  assert.throws(() => publishRefreshTargets({ ...old, onTarget: index => {
    assert.equal(index, 0);
    assert.equal(fs.readFileSync(path.join(f.targets[index], 'dashboard.html'), 'utf8'), 'fixture page');
    assert.ok(!fs.existsSync(path.join(f.targets[index], 'triage.html')));
    throw new Error('synthetic interruption after first target');
  } }, { build, assets }), /synthetic interruption/);
  assert.ok(!fs.existsSync(path.join(f.targets[1], 'dashboard.html')));
  const scratch = (target: string) => path.join(target, `.heartbeat-refresh-${old.generation}-1.tmp`);
  fs.writeFileSync(scratch(f.targets[0]), 'interrupted private copy');
  publishRefreshTargets(old, { build, assets });
  assert.ok(!fs.existsSync(scratch(f.targets[0])));
  const newer = { ...old, generation: randomUUID(), root: f.directory('new-run'), touched: () => false, onTarget: () => {} };
  publishRefreshTargets(newer, { build, assets });
  assert.throws(() => publishRefreshTargets(old, null), { code: 'refresh_publish_conflict' });
  for (const target of f.targets) assert.ok(fs.existsSync(path.join(target, 'dashboard.html')));
  publishRefreshTargets(newer, null);
  fs.writeFileSync(scratch(f.targets[1]), 'interrupted private copy');
  publishRefreshTargets(old, null);
  assert.ok(!fs.existsSync(scratch(f.targets[1])));
  assert.equal(fs.readFileSync(path.join(f.targets[0], 'triage.html'), 'utf8'), 'prior optional view');
  assert.ok(!fs.existsSync(path.join(f.targets[0], 'dashboard.html')));
});

test('new builds require Reach out and Review links but can roll back an older publication without them', t => {
  const f = fixture(t), build = f.directory('legacy-views');
  for (const name of ['connections.html', 'people.html', 'activity.html', 'sources.html', 'dashboard.html']) {
    fs.writeFileSync(path.join(build, name), 'fixture page');
  }
  const digests = treeHashes(build);
  assert.throws(() => publishableFiles(digests), { code: 'refresh_build_incomplete' });
  const { 'connections.html': connections, 'dashboard.html': dashboard, ...supportingPages } = digests;
  assert.ok(connections);
  const assets: Record<string, string | null> = {
    ...supportingPages, 'triage.html': null, 'reach-out.html': null, 'link-people.html': null, 'dashboard.html': dashboard
  };
  const target = f.targets[0], review = path.join(target, 'link-people.html');
  fs.writeFileSync(review, 'prior review page');
  const publication = { root: f.run, targets: [target], generation: randomUUID(), touched: () => false, onTarget: () => {} };
  publishRefreshTargets(publication, { build, assets });
  assert.equal(fs.existsSync(review), false);
  publishRefreshTargets(publication, null);
  assert.equal(fs.readFileSync(review, 'utf8'), 'prior review page');
  assert.equal(fs.existsSync(path.join(target, 'dashboard.html')), false);
});

const ownerPrompt = async (): Promise<boolean> => assert.fail('A standing-approval run must not prompt.');

// A standing run re-reads the Sheet scope of an earlier owner-approved refresh, using its verified snapshot as the baseline.
async function afterOwnerRefresh(f: ReturnType<typeof fixture>) {
  await runPrivateRefresh(f.configFile(), 'refresh', { approve, readSheet: f.readSheet, browser: async () => {} });
  const request = read(path.join(f.root, f.config.sources.sheetRequest)), next = f.directory('next-run');
  const bundle = path.join(f.run, 'sheet', 'refresh', 'bundle');
  const writeRequest = (changes: object = {}) =>
    f.write('standing-request.json', { ...request, sheetFile: path.join(bundle, 'sheet-snapshot.json'), ...changes });
  writeRequest();
  const config = f.write('standing-refresh.json', { ...f.config, runDirectory: 'next-run',
    sources: { ...f.config.sources, sheetRequest: 'standing-request.json' } });
  f.commands.length = 0;
  return { request, next, bundle, writeRequest, config };
}

test('a standing-approval refresh within the recorded scope publishes without a prompt and records its authority', async t => {
  const f = fixture(t), { next, config } = await afterOwnerRefresh(f);
  await runPrivateRefresh(config, 'refresh', { approve: ownerPrompt, readSheet: f.readSheet, browser: async () => {} }, 'standing');
  assert.equal(f.commands.length, 2);
  const receipt = read(path.join(next, 'private-refresh-receipt.json'));
  assert.deepEqual([receipt.status, receipt.authority, f.receipts().authority], ['published', 'standing', 'owner']);
});

test('standing approval refuses rollback and out-of-scope or uncertain inputs before any read or write', async t => {
  const f = fixture(t), { request, next, bundle, writeRequest, config } = await afterOwnerRefresh(f);
  const published = f.targets.map(target => treeHashes(target));
  const rejects = async (configFile: string, mode: 'refresh' | 'rollback' = 'refresh') => {
    await assert.rejects(runPrivateRefresh(configFile, mode, { approve: ownerPrompt, readSheet: f.readSheet,
      browser: async () => {} }, 'standing'), { code: 'refresh_standing_scope' });
    assert.deepEqual(f.commands, []);
    assert.deepEqual(fs.readdirSync(next), []);
    assert.deepEqual(f.targets.map(target => treeHashes(target)), published);
  };
  await rejects(config, 'rollback');
  await rejects(f.write('unproven-baseline.json', { ...f.config, runDirectory: 'next-run' }));
  writeRequest({ tables: [{ ...request.tables[0], fields: [...request.tables[0].fields.slice(0, -1), 'Added field'] }] });
  await rejects(config);
  // 4,999 contact rows plus 2 household rows exceed 5,000 rows across the run.
  writeRequest({ budget: { ...request.budget, maxCalls: 3 }, tables: [{ ...request.tables[0], range: 'A1:H5001' },
    { title: 'Households', range: 'A1:B4', fields: ['Household', 'Members'] }] });
  await rejects(config);
  writeRequest();
  const snapshot = path.join(bundle, 'sheet-snapshot.json');
  fs.writeFileSync(snapshot, JSON.stringify({ ...read(snapshot), spreadsheetId: 'another-sheet' }));
  await rejects(config);
  const csv = path.join(f.root, 'contacts.csv');
  fs.writeFileSync(csv, 'Name\nFictional Person\n');
  await rejects(f.write('csv-refresh.json', { ...f.config, runDirectory: 'next-run', sources: { manualRuns: ['projected.json'] },
    recipe: { args: ['--input', csv] } }));
  const copies = f.directory('saved'), files = Array.from({ length: 257 }, (_, index) => path.join(copies, `copy-${index}.json`));
  files.forEach(file => fs.writeFileSync(file, '{}'));
  assert.doesNotThrow(() => standingSavedFiles(files.slice(1)));
  assert.throws(() => standingSavedFiles(files), { code: 'refresh_standing_scope' });
  assert.throws(() => standingSavedFiles([copies]), { code: 'refresh_standing_scope' });
});

// Synthetic archived Review links page and the reviewed-link tuple that pins it, used through the saved --sheet route.
function historicalPageRun(f: ReturnType<typeof fixture>, pageName = 'archived-link-people.html',
  content = `<script id="link-people-data" type="application/json">${JSON.stringify({ draftScope: 'a'.repeat(64), rows: [] })}</script>`) {
  const page = path.join(f.root, pageName), journal = f.write('historical-edits.json', { kind: 'heartbeat-edits', entries: {} });
  fs.writeFileSync(page, content);
  const tupleArgs = ['--sheet', path.basename(f.sheetFile), '--historical-review-edits', path.basename(journal),
    '--historical-review-edits-sha256', hash(fs.readFileSync(journal)),
    '--historical-review-page', pageName, '--historical-review-page-sha256', hash(fs.readFileSync(page))];
  const tuple = f.write('review-tuple.json', tupleArgs);
  const next = path.join(f.root, 'next-run');
  fs.mkdirSync(next, { recursive: true });
  const config = (args: string[] = [], tuples = ['review-tuple.json']) => f.write('saved-sheet-refresh.json', { ...f.config,
    runDirectory: 'next-run', sources: { manualRuns: ['projected.json'] },
    recipe: { args: ['--sheet', f.sheetFile, ...tuples.flatMap(name => ['--reviewed-link-inputs', name]), ...args] } });
  return { page, journal, tuple, tupleArgs, next, config };
}

test('a standing saved --sheet refresh admits a digest-pinned archived Review links page without a published Sheet request',
  async t => {
    const f = fixture(t), { page, next, config } = historicalPageRun(f);
    const file = config();
    assert.equal(loadPrivateRefreshConfig(file).sheetRequest, undefined);
    // Preflight passes; the synthetic journal then fails the build's own historical proof, which still applies.
    await assert.rejects(runPrivateRefresh(file, 'refresh', { approve: ownerPrompt, readSheet: f.readSheet,
      browser: async () => {} }, 'standing'), { code: 'historical_journal_changed' });
    assert.deepEqual(f.commands, []);
    const receipt = read(path.join(next, 'private-refresh-receipt.json'));
    assert.deepEqual([receipt.authority, receipt.status, receipt.failure], ['standing', 'failed',
      { step: 'build', code: 'historical_journal_changed' }]);
    assert.ok(fs.existsSync(page));
  });

test('standing approval rejects arbitrary, misbound, unpinned or invalid HTML before any read or write', async t => {
  const f = fixture(t), { page, tupleArgs, next, config } = historicalPageRun(f);
  const published = f.targets.map(target => treeHashes(target));
  const rejects = async (file: string) => {
    await assert.rejects(runPrivateRefresh(file, 'refresh', { approve: ownerPrompt, readSheet: f.readSheet,
      browser: async () => {} }, 'standing'), { code: 'refresh_standing_scope' });
    assert.deepEqual(f.commands, []);
    assert.deepEqual(fs.readdirSync(next), []);
    assert.deepEqual(f.targets.map(target => treeHashes(target)), published);
  };
  // An HTML file outside the historical page role, even the same pinned page reused, stays subject to the JSON rule.
  await rejects(config(['--muse', page]));
  f.write('misbound-tuple.json', [...tupleArgs, '--muse', path.basename(page)]);
  await rejects(config([], ['misbound-tuple.json']));
  const other = path.join(f.root, 'other.html');
  fs.copyFileSync(page, other);
  await rejects(config(['--muse', other]));
  // A page whose bytes no longer match its pinned digest.
  const bytes = fs.readFileSync(page);
  fs.writeFileSync(page, `${bytes} `);
  await rejects(config());
  fs.writeFileSync(page, bytes);
  // A pinned page must be an archived Review links HTML page.
  historicalPageRun(f, 'archived-link-people.txt');
  await rejects(config());
  historicalPageRun(f, 'archived-link-people.html', '<p>not a Review links page</p>');
  await rejects(config());
  fs.unlinkSync(page);
  await rejects(config());
});

test('historical review pages count toward the standing saved-input file bound', t => {
  const f = fixture(t), copies = f.directory('saved'), { page, tupleArgs } = historicalPageRun(f);
  const digest = tupleArgs[tupleArgs.indexOf('--historical-review-page-sha256') + 1];
  const files = Array.from({ length: 256 }, (_, index) => path.join(copies, `copy-${index}.json`));
  files.forEach(file => fs.writeFileSync(file, '{}'));
  assert.doesNotThrow(() => standingSavedFiles(files.slice(1), [{ file: page, digest }, { file: page, digest }]));
  assert.throws(() => standingSavedFiles(files, [{ file: page, digest }]), { code: 'refresh_standing_scope' });
  assert.throws(() => standingSavedFiles(files.slice(1), [{ file: page, digest: 'b'.repeat(64) }]), { code: 'refresh_standing_scope' });
});

test('the refresh CLI keeps exact owner approval for a standing-approval rollback', async t => {
  const f = fixture(t), result = await cli(refreshCLI, ['--rollback', '--standing-approval', '--config', f.configFile()]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /outside standing approval \(rollback keeps its exact owner approval\)/);
});
