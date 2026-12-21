import { cli as invokeCLI } from './fixtures.ts';
import { tempFolder } from './fixtures.ts';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { checkBoundary, OUTPUT_ROOTS } from './check-private-boundary.ts';
import { REPO_ROOT } from '../src/contacts/core/lib.ts';

// The graph CLI below runs in-process; preloading keeps its stdout capture free of test-runner output.

function fixture(t: TestContext) {
  const root = tempFolder(t, 'heartbeat-boundary-');
  execFileSync('git', ['init', '--quiet', root]);
  function write(file: string, contents = 'synthetic') {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
    return target;
  }
  return { root, write };
}

test('private ignored workflow stays local, including reports and graph files', t => {
  const f = fixture(t);
  f.write('.gitignore', '.private/\n');
  for (const file of ['config.local.json', 'request.synthetic.json', 'operation.synthetic.json', 'collection.json',
    'collection.lock', 'identity-review.json', 'identity-review.lock', 'identity-review.json.123.tmp',
    'curated.json', 'curated.lock', 'curated.json.123.tmp',
    'audience.json', 'audience.lock', 'audience.json.123.tmp', 'audience.synthetic.json',
    'prayer.json', 'prayer.lock', 'prayer.json.123.tmp',
    'reconnection.json', 'reconnection.lock', 'reconnection.json.123.tmp', 'reconnection.synthetic.json',
    'identity-review.json.lock', 'identity-review.json.tmp', 'google-acquisition.json',
    'google-acquisition.lock', 'google-acquisition.json.123.tmp', 'google-handoff-synthetic.json',
    'whatsapp-registry.synthetic.json', 'whatsapp-conversion.lock', 'whatsapp.synthetic.json',
    'whatsapp.synthetic.json.12345678-abcd.tmp', 'request.synthetic.json.12345678-abcd.tmp',
    'handoff.json', 'checkpoint.json', 'aggregates.json', 'aggregate.synthetic.json',
    'aggregates.12345678-1234-1234-1234-123456789abc.tmp', 'report.json', 'summary.synthetic.json',
    'report.12345678-1234-1234-1234-123456789abc.tmp', 'graph.html', 'graph.svg',
    'graph.json', 'graph.synthetic.json', 'graph.html.12345678-abcd.tmp']) {
    f.write(path.join('.private', 'contacts', 'synthetic', file));
  }
  f.write(path.join('docs', 'spec', 'contacts-local-workflow.md'));
  f.write(path.join('src', 'contacts', 'review', 'fixtures', 'email-gate.synthetic.json'), '{}');
  f.write(path.join('.private', 'contacts', '.email-staging-synthetic', 'opaque.bin'));
  fs.mkdirSync(path.join(f.root, 'dist'));
  assert.doesNotThrow(() => checkBoundary(f.root));
  execFileSync('git', ['add', '--force', '.private'], { cwd: f.root });
  assert.throws(() => checkBoundary(f.root), /Private operational artifact/);
});

test('all public output roots reject docs, tooling, private data, checkpoints and graphs', t => {
  const f = fixture(t);
  const artifacts = ['docs/spec/contacts-local-workflow.md', 'src/contacts/review/collect.ts',
    '.agents/skills/contacts-collect/SKILL.md',
    '.private/contacts/collection.json', 'collection.lock', 'graph.html', 'graph.svg',
    '.email-staging-synthetic/opaque.bin',
    'renamed-dataset.bin'];
  for (const output of OUTPUT_ROOTS) {
    for (const artifact of artifacts) {
      f.write(path.join(output, ...artifact.split('/')));
      assert.throws(() => checkBoundary(f.root), /Public output must/);
      fs.rmSync(path.join(f.root, output), { recursive: true });
    }
  }
});

test('reserved private handoffs fail outside ignored storage', t => {
  const f = fixture(t);
  for (const name of ['contacts.csv', 'contacts.original.csv', 'contacts.json', 'people.json', 'contact-import.json',
    'contacts.original.json', 'candidate-links.json', 'people-link-candidates.json', 'people-links.json', 'people-links.original.json',
    'people-links.reviewed.json', 'review-edits.json',
    'gmail-names.json', 'gmail-names.original.json', 'gmail-takeout-metadata.json', 'gmail-takeout-metadata.12345678-abcd.tmp',
    'All mail Including Spam and Trash.mbox', 'wrapped.json', 'wrapped.md', 'wrapped.md.12345678-abcd.tmp',
    'recurring-state.json', 'recurring-run-12345678-1234-4234-8234-123456789abc.json', 'recurring-config.json', 'recurring.lock',
    'messages-member-candidates.json', 'messages-member-links.original.json',
    'messages-identities-1.original.json',
    'friendship-tag-changes.json', 'friendship-tag-changes (1).json', 'friendship-tag-plan.json', 'friendship-tag-readback.json',
    'friendship-tag-catalogue.json', 'friendship-tag-catalogue.original.json', 'friendship-tag-proposals.json', 'friendship-tag-proposals.original.json', 'triage-sync.json', 'triage-sync-receipts.jsonl',
    'sheet-workbook.json', 'sheet-seed.synthetic.json', 'sheet-request.json', 'sheet-workbook.12345678-abcd.tmp',
    'sheet-snapshot.json', 'sheet-aliases.json', 'sheet-aliases.original.json', 'sheet-refresh.json',
    'private-refresh.json', 'private-refresh-receipt.json', 'private-refresh-recovery.json', 'private-refresh-step.json',
    'private-refresh-generation.json', '.heartbeat-refresh.lock', 'link-people.html',
    'duplicate-coverage.failed.json', 'duplicate-coverage.failed.12345678-abcd.tmp',
    'owner-misses.json', 'coverage-ledger.json', 'coverage-ledger.12345678-abcd.tmp',
    'heartbeat.sqlite3', 'heartbeat.sqlite3-wal', 'heartbeat.sqlite3-shm', 'heartbeat.sqlite3-journal',
    'prior.db-wal', 'heartbeat-backup-1.sqlite3', 'messenger-export.ZIP', 'heartbeat-original-pinned.json', 'heartbeat-export-pinned.json',
    'heartbeat-export-pinned.12345678-abcd.tmp', 'heartbeat-decision-recovery-1.json', 'heartbeat-dashboard-1.html',
    'sheet-refresh-failure.json', 'baseline-sheet.original.json', 'reviewed-sheet.original.json',
    'refresh-request.original.json', 'get-values-schema.original.json', 'get-values-1.original.json', 'get-values-2.original.json',
    'get-spreadsheet-schema.original.json', 'get-spreadsheet-1.original.json', 'get-spreadsheet-2.original.json',
    'messages.original.json', 'messages-2.original.json', 'muse-messenger.original.json', 'muse-instagram.original.json',
    'muse-text-messages.original.json', 'muse-text-messages-2.original.json',
    'dashboard.html', 'dashboard.html.12345678-abcd.tmp', 'connections.html', 'connections.html.12345678-abcd.tmp',
    'link-people.html.12345678-abcd.tmp', 'people.html', 'activity.html', 'sources.html', 'triage.html', 'source.private.json',
    'profile-photos.json', `profile-photo-${'a'.repeat(64)}.png`, `profile-photo-${'a'.repeat(64)}.96.jpg`,
    'google-photos.json', `google-photo-${'a'.repeat(64)}.png`, `native-photo-${'b'.repeat(64)}.webp`, 'gallery.html',
    'manual-handoff.json', 'projected-run.json', 'projected-run.synthetic.json',
    'manual-handoff.12345678-abcd.tmp', 'request.json', 'request.synthetic.json', 'operation.json', 'operation.synthetic.json', 'collection.json', 'collection.lock',
    'collection.json.123.tmp', 'config.local.json', 'identity-review.json', 'identity-review.lock',
    'identity-review.json.123.tmp', 'identity-review.json.lock', 'identity-review.json.tmp',
    'curated.json', 'curated.lock', 'curated.json.123.tmp',
    'audience.json', 'audience.lock', 'audience.json.123.tmp', 'audience.synthetic.json',
    'prayer.json', 'prayer.lock', 'prayer.json.123.tmp',
    'reconnection.json', 'reconnection.lock', 'reconnection.json.123.tmp', 'reconnection.synthetic.json',
    'google-acquisition.json', 'google-acquisition.lock', 'google-acquisition.json.123.tmp',
    'google-handoff-synthetic.json', 'google-handoff-synthetic.json.123.tmp',
    'whatsapp-registry.synthetic.json', 'whatsapp-registry.synthetic.json.12345678-abcd.tmp',
    'whatsapp-conversion.lock', 'whatsapp.synthetic.json', 'whatsapp.synthetic.json.12345678-abcd.tmp',
    'request.synthetic.json.12345678-abcd.tmp',
    'handoff.json', 'checkpoint.json', 'aggregates.json', 'aggregate.json', 'aggregate.synthetic.json',
    'recurring-state.json.12345.tmp',
    'recurring-run-12345678-1234-4234-8234-123456789abc.json.12345678-1234-4234-8234-123456789abc.tmp',
    'aggregates.12345678-1234-1234-1234-123456789abc.tmp',
    'report.json', 'summary.json', 'summary.synthetic.json', 'opportunities.json', 'opportunities.synthetic.json',
    'report.12345678-1234-1234-1234-123456789abc.tmp', 'graph.html', 'graph.svg',
    'graph.json', 'graph.synthetic.json', 'graph.html.12345678-abcd.tmp', '.env.local', 'private.key']) {
    const target = f.write(path.join('accidental', name));
    assert.throws(() => checkBoundary(f.root), /Private operational artifact/);
    fs.unlinkSync(target);
  }
  f.write(path.join('accidental', '.email-staging-synthetic', 'opaque.bin'));
  assert.throws(() => checkBoundary(f.root), /Private operational artifact/);
});

test('WhatsApp acquisition bundle remains private even if its handoff is renamed', t => {
  const f = fixture(t);
  f.write(path.join('accidental', `acquisition-${'a'.repeat(64)}`, 'renamed.bin'));
  assert.throws(() => checkBoundary(f.root), /Private operational artifact/);
});

test('additional output locations, filesystem redirects and CLI errors fail closed', async t => {
  const f = fixture(t);
  const output = path.join(f.root, 'custom-export');
  assert.doesNotThrow(() => checkBoundary(f.root, [output]));
  f.write(path.join('custom-export', 'renamed.txt'));
  assert.throws(() => checkBoundary(f.root, [output]), /Public output must/);
  fs.symlinkSync(output, path.join(f.root, 'public'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => checkBoundary(f.root), /Public output must/);
  fs.unlinkSync(path.join(f.root, 'public'));
  f.write('dist', '');
  assert.throws(() => checkBoundary(f.root), /Public output must/);
  const cli = path.join(__dirname, 'check-private-boundary.ts');
  const result = (await invokeCLI(cli, ['--output', output]));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Public output must/);
  const bad = (await invokeCLI(cli, ['--unknown']));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Usage:/);
});

test('documented synthetic collection-to-review-to-aggregation handoff stays private and pins unchanged inputs', async t => {
  const f = fixture(t);
  f.write('.gitignore', '.private/\n');
  const demo = path.join(f.root, '.private', 'contacts', 'demo');
  const collector = path.join(REPO_ROOT, 'src', 'contacts', 'review', 'collect.ts');
  const reviewer = path.join(REPO_ROOT, 'src', 'contacts', 'review', 'identity-review.ts');
  async function run(cli, args) {
    const result = (await invokeCLI(cli, args));
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  (await run(collector, ['--demo', '--output', demo]));
  (await run(collector, ['--request', path.join(demo, 'request.synthetic.json')]));
  const snapshot = fs.readFileSync(path.join(demo, 'collection.json'));
  const request: import('../src/contacts/core/types.ts').ReviewRequest = { schemaVersion: 1, dataClass: 'synthetic', collection: 'collection.json',
    output: '../reviewed', expectedRevision: 0,
    reason: 'Register synthetic identities separately; no matching decisions.', operations: [] };
  const requestFile = f.write(path.join('.private', 'contacts', 'demo', 'review.synthetic.json'), JSON.stringify(request));
  const inspection = (await run(reviewer, ['--inspect', requestFile]));
  request.expectedRevision = inspection.revision;
  request.collectionDigest = inspection.collectionDigest;
  fs.writeFileSync(requestFile, JSON.stringify(request));
  const result = (await run(reviewer, ['--request', requestFile]));
  const mapping = JSON.parse(fs.readFileSync(result.file, 'utf8'));
  assert.equal(mapping.schemaVersion, 1);
  assert.equal(mapping.dataClass, 'synthetic');
  assert.equal(mapping.revision, 1);
  assert.equal(mapping.collectionDigest, inspection.collectionDigest);
  const mappingBytes = fs.readFileSync(result.file);
  const aggregationRequest = {
    schemaVersion: 1, dataClass: 'synthetic', collection: 'collection.json',
    mapping: '../reviewed/identity-review.json', identityMappingRevision: 1,
    period: { preset: '7d', timeZone: 'America/Los_Angeles', asOf: '2026-11-24T20:00:00Z' },
    output: '../reports/run-001'
  };
  const aggregationFile = f.write(path.join('.private', 'contacts', 'demo', 'aggregate.synthetic.json'),
    JSON.stringify(aggregationRequest));
  const aggregated = (await run(path.join(REPO_ROOT, 'src', 'contacts', 'reports', 'aggregate.ts'), ['--request', aggregationFile]));
  const dataset = JSON.parse(fs.readFileSync(aggregated.file, 'utf8'));
  assert.equal(dataset.schemaVersion, 1);
  assert.equal(dataset.dataClass, 'synthetic');
  assert.equal(dataset.collectionDigest, inspection.collectionDigest);
  assert.equal(dataset.identityMappingRevision, 1);
  assert.equal(dataset.totals.observedMessages, 48);
  assert.equal(dataset.audit.uniqueSourceEvents, 48);
  const summaryFile = f.write(path.join('.private', 'contacts', 'demo', 'summary.synthetic.json'),
    JSON.stringify({ ...aggregationRequest, output: '../reports/summary-001' }));
  const summarized = (await run(path.join(REPO_ROOT, 'src', 'contacts', 'reports', 'summary.ts'), ['--request', summaryFile]));
  const report = JSON.parse(fs.readFileSync(summarized.file, 'utf8'));
  assert.equal(report.context.collectionDigest, dataset.collectionDigest);
  assert.equal(report.context.identityMappingRevision, dataset.identityMappingRevision);
  assert.deepEqual(report.context.period, dataset.period);
  assert.equal(report.views.summary.metrics.messages.observed, 48);
  assert.equal(report.views.timeline.reduce((total, row) => total + row.observedMessages, 0), 48);
  assert.deepEqual(report.views.perChannel, dataset.perChannel);
  const reportBytes = fs.readFileSync(summarized.file);
  const graphRequest = f.write(path.join('.private', 'contacts', 'demo', 'graph.synthetic.json'),
    JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic', report: summarized.file,
      reportDigest: crypto.createHash('sha256').update(reportBytes).digest('hex'),
      output: '../reports/graph-001' }));
  const graphed = (await run(path.join(REPO_ROOT, 'src', 'contacts', 'reports', 'graph.ts'), ['--request', graphRequest]));
  const graph = fs.readFileSync(graphed.file, 'utf8');
  assert.ok(graph.includes('Heartbeat local interaction graph'));
  assert.ok(graph.includes(graphed.reportDigest));
  assert.deepEqual(fs.readFileSync(summarized.file), reportBytes);
  assert.deepEqual(fs.readFileSync(result.file), mappingBytes);
  assert.deepEqual(fs.readFileSync(path.join(demo, 'collection.json')), snapshot);
  assert.doesNotThrow(() => checkBoundary(f.root));
  execFileSync('git', ['add', '--force', path.relative(f.root, result.file)], { cwd: f.root });
  assert.throws(() => checkBoundary(f.root), /Private operational artifact/);
});
