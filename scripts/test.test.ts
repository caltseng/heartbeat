import { runProcess, tempFolder } from './fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('shared fixtures clean their folder and preserve subprocess options and failures', t => {
  let cleanup: () => void;
  const directory = tempFolder({ after: action => { cleanup = action; } }, 'heartbeat-fixture-');
  t.after(() => cleanup());
  const script = "process.stdout.write(process.cwd()); process.stderr.write('synthetic stderr'); process.exitCode = 2;";
  const result = runProcess(process.execPath, ['-e', script], { cwd: directory, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, directory);
  assert.equal(result.stderr, 'synthetic stderr');
  const binary = runProcess(process.execPath, ['-e', "process.stdout.write('synthetic bytes');"]);
  assert.ifError(binary.error);
  assert.ok(Buffer.isBuffer(binary.stdout));
  assert.equal(binary.stdout.toString(), 'synthetic bytes');
  const missing = runProcess(path.join(directory, 'missing-command'), [], { encoding: 'utf8' });
  assert.ok(missing.error && 'code' in missing.error);
  assert.equal(missing.error.code, 'ENOENT');
  assert.equal(missing.status, null);
  const timed = runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000);'],
    { encoding: 'utf8', timeout: 100 });
  assert.ok(timed.error && 'code' in timed.error);
  assert.equal(timed.error.code, 'ETIMEDOUT');
  assert.equal(timed.status, null);
  fs.writeFileSync(path.join(directory, 'synthetic.txt'), 'fixture');
  cleanup();
  assert.equal(fs.existsSync(directory), false);
});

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
  const result = runProcess(process.execPath, ['--import', 'tsx', path.join(__dirname, 'test.ts'),
    directory, '--test-name-pattern=selected TypeScript case'], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /selected TypeScript case/);
  assert.match(result.stdout, /# pass 1/);
});

test('test runner preserves test failures and rejects an empty selection', t => {
  const directory = tempFolder(t, 'heartbeat-runner-failure-');
  const run = () => runProcess(process.execPath,
    ['--import', 'tsx', path.join(__dirname, 'test.ts'), directory], { encoding: 'utf8' });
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
