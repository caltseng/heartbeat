import { tempFolder, tsx } from './fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function copyRunner(directory: string, quarantined: { test: string; item: string }[] = []): string {
  const runner = path.join(directory, 'scripts', 'test.ts');
  fs.mkdirSync(path.dirname(runner));
  fs.copyFileSync(path.join(__dirname, 'test.ts'), runner);
  fs.mkdirSync(path.join(directory, '.github'));
  fs.writeFileSync(path.join(directory, '.github', 'quarantine.json'), JSON.stringify({ quarantined }));
  return runner;
}

test('test runner discovers nested TypeScript tests, excludes helpers and forwards filters', t => {
  const directory = tempFolder(t, 'heartbeat runner ');
  const nested = path.join(directory, 'nested');
  fs.mkdirSync(nested);
  fs.writeFileSync(path.join(nested, 'example.test.ts'), `
    const { test } = require('node:test');
    const value: number = 42;
    test('selected TypeScript case', () => { if (value !== 42) throw new Error('bad value'); });
    test('excluded case', () => { throw new Error('filter was not forwarded'); });
  `);
  fs.writeFileSync(path.join(directory, 'helper.ts'), 'throw new Error("helper must not run");');
  const result = tsx([path.join(__dirname, 'test.ts'), directory, '--test-name-pattern=selected TypeScript case']);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /selected TypeScript case/);
  assert.match(result.stdout, /# pass 1/);
});

test('test runner preserves test failures and rejects an empty selection', t => {
  const directory = tempFolder(t, 'heartbeat-runner-failure-');
  const run = () => tsx([path.join(__dirname, 'test.ts'), directory]);
  const empty = run();
  assert.ifError(empty.error);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /No TypeScript tests found/);
  fs.writeFileSync(path.join(directory, 'failure.test.ts'),
    "require('node:test').test('synthetic failure', () => { throw new Error('expected failure'); });");
  const failed = run();
  assert.ifError(failed.error);
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /expected failure/);
});

test('explicit shards run disjoint files and reject an empty shard', t => {
  const directory = tempFolder(t, 'heartbeat runner shards ');
  for (const name of ['alpha', 'beta']) {
    fs.writeFileSync(path.join(directory, `${name}.test.ts`),
      `require('node:test').test('shard ${name}', () => {});`);
  }
  const run = (shard: string) => tsx([path.join(__dirname, 'test.ts'), directory, `--shard=${shard}`]);
  for (const [shard, included, excluded] of [['1/2', 'alpha', 'beta'], ['2/2', 'beta', 'alpha']]) {
    const result = run(shard);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, new RegExp(`shard ${included}`));
    assert.doesNotMatch(result.stdout, new RegExp(`shard ${excluded}`));
  }
  const empty = run('3/3');
  assert.ifError(empty.error);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /Invalid --shard/);
});

test('three shards start with different long-running browser files and still cover every file', t => {
  const directory = tempFolder(t, 'heartbeat runner balance ');
  const runner = copyRunner(directory);
  const contacts = path.join(directory, 'src', 'contacts');
  const browserMarker = 'browserFixture';
  for (const [area, name] of [
    ['links', 'messages-members'],
    ['preview', 'connection-graph'],
    ['preview', 'link-people'],
    ['preview', 'reach-out'],
    ['sheet', 'friendship-tags'],
  ]) {
    const file = path.join(contacts, area, `${name}.test.ts`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `// ${browserMarker}()
      require('node:test').test('runs ${name}', () => {});`);
  }
  for (const [shard, expected] of [
    ['1', ['link-people', 'messages-members']],
    ['2', ['connection-graph', 'reach-out']],
    ['3', ['friendship-tags']],
  ] as const) {
    const result = tsx([runner, contacts, `--shard=${shard}/3`]);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual([...result.stdout.matchAll(/^ok \d+ - runs ([\w-]+)$/gm)].map(match => match[1]), expected);
  }
});

test('test runner reports quarantined files without loading them or skipping other files', t => {
  const directory = tempFolder(t, 'heartbeat runner quarantine ');
  const runner = copyRunner(directory, [{ test: 'src/flaky.latency.test.ts', item: 'synthetic-item' }]);
  const source = path.join(directory, 'src');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'flaky.latency.test.ts'), "throw new Error('quarantined file was loaded');");
  fs.writeFileSync(path.join(source, 'active.test.ts'), "require('node:test').test('active case', () => {});");

  const alternateCase = path.join(directory, 'SRC');
  const result = tsx([runner, fs.existsSync(alternateCase) ? alternateCase : source]);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /# quarantined: src\/flaky\.latency\.test\.ts \(Phalanx item synthetic-item\)/);
  assert.match(result.stdout, /^ok 1 - active case$/m);

  fs.unlinkSync(path.join(source, 'active.test.ts'));
  const allQuarantined = tsx([runner, source]);
  assert.ifError(allQuarantined.error);
  assert.equal(allQuarantined.status, 0, allQuarantined.stderr + allQuarantined.stdout);
  assert.match(allQuarantined.stdout, /# quarantined: src\/flaky\.latency\.test\.ts/);
  assert.match(allQuarantined.stdout, /^1\.\.0$/m);
});
