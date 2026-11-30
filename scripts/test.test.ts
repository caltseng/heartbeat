import childProcess, { spawnSync } from 'node:child_process';
import type { SpawnSyncOptions, SpawnSyncReturns } from 'node:child_process';
import { browserFixture, tempFolder } from './fixtures.ts';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function failingBrowser(t: TestContext) {
  const folder = tempFolder(t, 'heartbeat-fake-browser-');
  const executable = path.join(folder, 'msedge.exe');
  fs.writeFileSync(executable, 'Synthetic non-executable fixture; all process calls are mocked.');
  const previous = process.env.HEARTBEAT_BROWSER;
  process.env.HEARTBEAT_BROWSER = executable;
  t.after(() => {
    if (previous === undefined) delete process.env.HEARTBEAT_BROWSER;
    else process.env.HEARTBEAT_BROWSER = previous;
  });
  const failure = Object.assign(new Error('Synthetic native timeout with exit status zero.'), { code: 'ETIMEDOUT' });
  const result = (stdout: string, error?: Error): SpawnSyncReturns<string> => ({
    pid: 424242, status: 0, signal: null, stdout, stderr: '', output: [null, stdout, ''], error
  });
  const mock = t.mock.method(childProcess, 'spawnSync',
    (command: string, _args?: readonly string[], options?: SpawnSyncOptions) => {
      if (command === executable) {
        if (Array.isArray(options?.stdio)) {
          for (const handle of options.stdio) if (typeof handle === 'number') fs.writeFileSync(handle, 'synthetic output');
        }
        return result('synthetic output', failure);
      }
      if (path.basename(command).toLowerCase() === 'powershell.exe') return result('{"remaining":0}');
      throw new Error('Unexpected real process request in the synthetic browser regression.');
    });
  const run = browserFixture(t);
  assert.ok(run);
  return { failure, run: () => run(path.join(folder, 'unused.html')), restore: () => mock.mock.restore() };
}

test('browser fixture rejects a native timeout even when the process exit status is zero', async t => {
  const browser = failingBrowser(t);
  try { await assert.rejects(browser.run(), error => error === browser.failure); }
  finally { browser.restore(); }
});

test('browser fixture retains the native failure when profile cleanup also fails', async t => {
  const browser = failingBrowser(t);
  const cleanup = Object.assign(new Error('Synthetic profile cleanup failure.'), { code: 'EACCES' });
  const original = fs.rmSync;
  const mock = t.mock.method(fs, 'rmSync', (target, options) => {
    if (typeof target === 'string' && path.basename(target).startsWith('heartbeat-browser-synthetic-')) throw cleanup;
    return original(target, options);
  });
  try {
    await assert.rejects(browser.run(), error =>
      error instanceof AggregateError && error.errors.includes(browser.failure) && error.errors.includes(cleanup));
  } finally {
    mock.mock.restore();
    browser.restore();
  }
});

test('Windows file-backed browser output keeps the exact combined 2 MiB ceiling',
  { skip: process.platform !== 'win32' }, async t => {
    const folder = tempFolder(t, 'heartbeat-fake-output-');
    const executable = path.join(folder, 'msedge.exe');
    fs.writeFileSync(executable, 'Synthetic non-executable fixture; all process calls are mocked.');
    const previous = process.env.HEARTBEAT_BROWSER;
    process.env.HEARTBEAT_BROWSER = executable;
    let extra = 0;
    const mock = t.mock.method(childProcess, 'spawnSync',
      (command: string, _args?: readonly string[], options?: SpawnSyncOptions): SpawnSyncReturns<string> => {
        let output = '';
        if (command === executable) {
          assert.ok(Array.isArray(options?.stdio));
          const stdout = options.stdio[1], stderr = options.stdio[2];
          assert.ok(typeof stdout === 'number' && typeof stderr === 'number');
          fs.writeFileSync(stdout, Buffer.alloc(1024 * 1024, 'a'));
          fs.writeFileSync(stderr, Buffer.alloc(1024 * 1024 + extra, 'b'));
        } else if (path.basename(command).toLowerCase() === 'powershell.exe') output = '{"remaining":0}';
        else throw new Error('Unexpected real process request in the output-boundary regression.');
        return { pid: 424242, status: 0, signal: null, stdout: output, stderr: '', output: [null, output, ''] };
      });
    try {
      const first = browserFixture(t);
      assert.ok(first);
      const accepted = await first(path.join(folder, 'unused.html'));
      assert.equal(accepted.stdout.length + accepted.stderr.length, 2 * 1024 * 1024);
      extra = 1;
      const second = browserFixture(t);
      assert.ok(second);
      await assert.rejects(second(path.join(folder, 'unused.html')), /2 MiB capture limit/);
    } finally {
      mock.mock.restore();
      if (previous === undefined) delete process.env.HEARTBEAT_BROWSER;
      else process.env.HEARTBEAT_BROWSER = previous;
    }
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
  const result = spawnSync(process.execPath, ['--import', 'tsx', path.join(__dirname, 'test.ts'),
    directory, '--test-name-pattern=selected TypeScript case'], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /selected TypeScript case/);
  assert.match(result.stdout, /# pass 1/);
});

test('test runner preserves test failures and rejects an empty selection', t => {
  const directory = tempFolder(t, 'heartbeat-runner-failure-');
  const run = () => spawnSync(process.execPath, ['--import', 'tsx', path.join(__dirname, 'test.ts'), directory], { encoding: 'utf8' });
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
