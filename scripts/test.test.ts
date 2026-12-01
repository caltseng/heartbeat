import childProcess, { spawnSync } from 'node:child_process';
import type { SpawnOptions, SpawnSyncOptions, SpawnSyncReturns } from 'node:child_process';
import { browserFixture, tempFolder } from './fixtures.ts';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PassThrough } from 'node:stream';

function fakeBrowserProcess(t: TestContext, options: {
  stdout: Buffer; stderr: Buffer; error?: Error; inspect?: () => void; continueWriting?: boolean;
}): childProcess.ChildProcess {
  const child = new childProcess.ChildProcess();
  const stdout = new PassThrough(), stderr = new PassThrough();
  child.stdout = stdout;
  child.stderr = stderr;
  Object.defineProperty(child, 'pid', { value: 424242 });
  t.mock.method(child, 'kill', () => true);
  setImmediate(() => {
    stdout.emit('data', options.stdout);
    options.inspect?.();
    stderr.emit('data', options.stderr);
    options.inspect?.();
    if (options.continueWriting) {
      stdout.emit('data', Buffer.alloc(65536));
      options.inspect?.();
    }
    if (options.error) child.emit('error', options.error);
    Object.defineProperty(child, 'exitCode', { value: 0, configurable: true });
    child.emit('exit', 0, null);
    if (!stdout.destroyed) stdout.end();
    if (!stderr.destroyed) stderr.end();
    setImmediate(() => child.emit('close', 0, null));
  });
  return child;
}

function fakeTeardownProcess(t: TestContext, args: readonly string[]): childProcess.ChildProcess {
  const flag = (name: string) => {
    const index = args.indexOf(name);
    if (index < 0 || !args[index + 1]) throw new Error(`Missing synthetic helper argument: ${name}`);
    return args[index + 1];
  };
  const child = new childProcess.ChildProcess();
  const stdout = new PassThrough(), stderr = new PassThrough();
  child.stdout = stdout;
  child.stderr = stderr;
  Object.defineProperty(child, 'pid', { value: 424243 });
  let finished = false;
  const finish = (status: number, error?: Error) => {
    if (finished) return;
    finished = true;
    clearInterval(timer);
    if (error) child.emit('error', error);
    Object.defineProperty(child, 'exitCode', { value: status, configurable: true });
    child.emit('exit', status, null);
    stdout.end();
    stderr.end();
    setImmediate(() => child.emit('close', status, null));
  };
  const deadline = Date.now() + 2000;
  const timer = setInterval(() => {
    try {
      if (fs.existsSync(flag('-SignalPath'))) {
        const signal = JSON.parse(fs.readFileSync(flag('-SignalPath'), 'utf8'));
        assert.equal(signal.invocation, flag('-Invocation'));
        assert.equal(signal.rootProcessId, Number(flag('-RootProcessId')));
        fs.writeFileSync(flag('-ResultPath'), JSON.stringify({
          remaining: 0, invocation: flag('-Invocation'), rootProcessId: Number(flag('-RootProcessId'))
        }), { flag: 'wx' });
        finish(0);
      } else if (Date.now() >= deadline) {
        finish(1, new Error('Synthetic helper received no terminal signal.'));
      }
    } catch (error) {
      finish(1, error instanceof Error ? error : new Error(String(error)));
    }
  }, 1);
  t.mock.method(child, 'kill', () => { finish(1); return true; });
  return child;
}

function failingBrowser(t: TestContext, stderr = '') {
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
  const launches: (readonly string[])[] = [];
  const result = (stdout: string, error?: Error): SpawnSyncReturns<string> => ({
    pid: 424242, status: 0, signal: null, stdout, stderr, output: [null, stdout, stderr], error
  });
  const mock = t.mock.method(childProcess, 'spawnSync',
    (command: string, _args?: readonly string[], options?: SpawnSyncOptions) => {
      if (command === executable) {
        launches.push(_args ?? []);
        if (Array.isArray(options?.stdio)) {
          for (const handle of options.stdio) if (typeof handle === 'number') fs.writeFileSync(handle, 'synthetic output');
        }
        return result('synthetic output', failure);
      }
      if (path.basename(command).toLowerCase() === 'powershell.exe') return result('{"remaining":0}');
      throw new Error('Unexpected real process request in the synthetic browser regression.');
    });
  const asynchronous = t.mock.method(childProcess, 'spawn',
    (command: string, _args?: readonly string[], _options?: SpawnOptions) => {
      if (path.basename(command).toLowerCase() === 'powershell.exe') return fakeTeardownProcess(t, _args ?? []);
      assert.equal(command, executable);
      launches.push(_args ?? []);
      return fakeBrowserProcess(t, { stdout: Buffer.from('synthetic output'), stderr: Buffer.from(stderr), error: failure });
    });
  const run = browserFixture(t);
  assert.ok(run);
  return { failure, launches, run: () => run(path.join(folder, 'unused.html')), restore: () => {
    mock.mock.restore();
    asynchronous.mock.restore();
  } };
}

test('browser fixture rejects a native timeout even when the process exit status is zero', async t => {
  const browser = failingBrowser(t, `SYNTHETIC_START\n${'x'.repeat(8192)}\nSYNTHETIC_END`);
  try {
    await assert.rejects(browser.run(), error => error === browser.failure);
    assert.match(browser.failure.message, /nativeStatus=0, nativeSignal=null/);
    assert.match(browser.failure.message, /stdoutBytes=\d+, stderrBytes=\d+, resultMarker=absent/);
    assert.match(browser.failure.message, /SYNTHETIC_START/);
    assert.match(browser.failure.message, /SYNTHETIC_END/);
    assert.match(browser.failure.message, /\[\.\.\.stderr omitted\.\.\.\]/);
    assert.ok(!browser.failure.message.includes('x'.repeat(4096)));
    assert.ok(Buffer.byteLength(browser.failure.message) < 4096);
    assert.equal(browser.launches.length, 1);
    assert.equal(browser.launches[0].includes('--disable-crashpad-for-testing'), process.platform === 'win32');
    assert.ok(browser.launches[0].includes('--disable-background-networking'));
  }
  finally { browser.restore(); }
});

test('browser fixture retains the native failure when profile cleanup also fails', async t => {
  const browser = failingBrowser(t);
  const cleanup = Object.assign(new Error('Synthetic profile cleanup failure.'), { code: 'EACCES' });
  const original = fs.rmSync;
  const mock = t.mock.method(fs, 'rmSync', (target: fs.PathLike, options?: fs.RmOptions) => {
    if (typeof target === 'string' && path.basename(target).startsWith('heartbeat-browser-synthetic-')) throw cleanup;
    return original(target, options);
  });
  try {
    await assert.rejects(browser.run(), error =>
      error instanceof AggregateError && error.errors.includes(browser.failure) && error.errors.includes(cleanup) &&
      error.message.includes(browser.failure.message) && error.message.includes(cleanup.message));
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
    let extra = 0, peak = 0;
    const opened: string[] = [];
    const originalOpen = fs.openSync;
    const open = t.mock.method(fs, 'openSync', (file: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
      const handle = originalOpen(file, flags, mode);
      if (typeof file === 'string' && ['stdout', 'stderr'].includes(path.basename(file)) &&
          path.basename(path.dirname(file)).startsWith('heartbeat-browser-output-')) opened.push(file);
      return handle;
    });
    const inspect = (files: string[]) => {
      peak = Math.max(peak, files.reduce((total, file) => total + fs.statSync(file).size, 0));
    };
    const mock = t.mock.method(childProcess, 'spawnSync',
      (command: string, _args?: readonly string[], options?: SpawnSyncOptions): SpawnSyncReturns<string> => {
        let output = '';
        if (command === executable) {
          assert.ok(Array.isArray(options?.stdio));
          const stdout = options.stdio[1], stderr = options.stdio[2];
          assert.ok(typeof stdout === 'number' && typeof stderr === 'number');
          fs.writeFileSync(stdout, Buffer.alloc(1024 * 1024, 'a'));
          inspect(opened.slice(-2));
          fs.writeFileSync(stderr, Buffer.alloc(1024 * 1024 + extra, 'b'));
          inspect(opened.slice(-2));
        } else if (path.basename(command).toLowerCase() === 'powershell.exe') output = '{"remaining":0}';
        else throw new Error('Unexpected real process request in the output-boundary regression.');
        return { pid: 424242, status: 0, signal: null, stdout: output, stderr: '', output: [null, output, ''] };
      });
    const asynchronous = t.mock.method(childProcess, 'spawn',
      (command: string, _args?: readonly string[], _options?: SpawnOptions) => {
        if (path.basename(command).toLowerCase() === 'powershell.exe') return fakeTeardownProcess(t, _args ?? []);
        assert.equal(command, executable);
        const files = opened.slice(-2);
        return fakeBrowserProcess(t, {
          stdout: Buffer.alloc(1024 * 1024, 'a'), stderr: Buffer.alloc(1024 * 1024 + extra, 'b'),
          inspect: () => inspect(files), continueWriting: extra > 0
        });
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
      assert.ok(peak <= 2 * 1024 * 1024, 'capture files must never grow beyond the ceiling, even if the producer keeps emitting');
    } finally {
      mock.mock.restore();
      asynchronous.mock.restore();
      open.mock.restore();
      if (previous === undefined) delete process.env.HEARTBEAT_BROWSER;
      else process.env.HEARTBEAT_BROWSER = previous;
    }
  });

test('Windows teardown is bounded and cannot query or stop before an invocation-bound terminal signal',
  { skip: process.platform !== 'win32' }, t => {
    const folder = tempFolder(t, 'heartbeat-teardown-protocol-');
    const profile = tempFolder(t, 'heartbeat-browser-synthetic-');
    const channel = tempFolder(t, 'heartbeat-browser-output-');
    const script = path.join(folder, 'protocol.ps1');
    fs.writeFileSync(script, String.raw`
param([string]$Worker, [string]$Profile, [string]$Channel)
$ErrorActionPreference='Stop'
$global:Queries=0; $global:Stops=0; $global:QueryMode='ok'
function global:Get-CimInstance {
  param([string]$ClassName,[string]$Filter,[int]$OperationTimeoutSec)
  [void]($global:Queries++)
  if($global:QueryMode -eq 'fail'){throw 'SYNTHETIC_QUERY_FAILURE'}
}
function global:Stop-Process { [void]($global:Stops++); throw 'UNEXPECTED_PROCESS_STOP' }
$invocation='11111111-1111-4111-8111-111111111111'
$signal=Join-Path $Channel 'root-terminal.json'
$proof=Join-Path $Channel 'teardown-proof.json'
$results=@()
foreach($kind in @('startup','missing','mismatch','query-error','relative-profile','drive-relative','current-drive-relative','foreign-profile','success','canonical-profile')){
  foreach($file in @($signal,$proof)){if(Test-Path -LiteralPath $file){Remove-Item -LiteralPath $file -Force}}
  $global:Queries=0; $global:Stops=0; $global:QueryMode='ok'
  $started=[DateTime]::UtcNow.AddSeconds(-1).ToString('o')
  $deadline=[DateTime]::UtcNow.AddSeconds(5).ToString('o')
  if($kind -eq 'missing'){$deadline=[DateTime]::UtcNow.AddMilliseconds(200).ToString('o')}
  $root=[uint32]::MaxValue
  if($kind -eq 'startup'){$root=0}
  $profileArgument=$Profile
  if($kind -eq 'canonical-profile'){$profileArgument=$Profile.Replace('\','/')}
  if($kind -ne 'missing'){
    $token=$invocation
    if($kind -eq 'mismatch'){$token='22222222-2222-4222-8222-222222222222'}
    $terminalProfile=$profileArgument
    if($kind -eq 'relative-profile'){$terminalProfile=[IO.Path]::GetFileName($Profile)}
    if($kind -eq 'drive-relative'){$terminalProfile=$Profile.Substring(0,2)+$Profile.Substring(3)}
    if($kind -eq 'current-drive-relative'){$terminalProfile=$Profile.Substring(2)}
    if($kind -eq 'foreign-profile'){$terminalProfile=$Profile+'-foreign'}
    $terminal=@{invocation=$token;rootProcessId=$root;parentProcessId=1;startedUtc=$started;profile=$terminalProfile;state='exited'}
    [IO.File]::WriteAllText($signal,($terminal|ConvertTo-Json -Compress))
  }
  if($kind -eq 'query-error'){$global:QueryMode='fail'}
  $failure=$null
  $originalDirectory=[Environment]::CurrentDirectory
  if($kind -eq 'drive-relative'){[Environment]::CurrentDirectory=[IO.Path]::GetPathRoot($Profile)}
  $watch=[Diagnostics.Stopwatch]::StartNew()
  try{
    & $Worker -ProfilePath $profileArgument -BrowserName msedge.exe -RootProcessId $root -ParentProcessId 1 -StartedUtc $started -DeadlineUtc $deadline -SignalPath $signal -ResultPath $proof -Invocation $invocation
  }catch{$failure=$_.Exception.Message}
  finally{[Environment]::CurrentDirectory=$originalDirectory}
  $watch.Stop()
  if($watch.Elapsed.TotalSeconds -gt 10){throw 'UNBOUNDED_PROTOCOL_PATH'}
  if($global:Stops -ne 0){throw 'PROCESS_STOP_BEFORE_VERIFIED_SCOPE'}
  if($kind -in @('success','canonical-profile')){
    if($failure){throw $failure}
    if($global:Queries -ne 1 -or -not(Test-Path -LiteralPath $proof)){throw 'MISSING_EXPLICIT_SUCCESS_PROOF'}
    $value=[IO.File]::ReadAllText($proof)|ConvertFrom-Json
    if($value.remaining -ne 0 -or $value.invocation -ne $invocation -or $value.rootProcessId -ne $root){throw 'UNBOUND_SUCCESS_PROOF'}
  }else{
    if(-not $failure -or (Test-Path -LiteralPath $proof)){throw 'SUCCESS_SHAPED_PROTOCOL_FAILURE'}
    if($kind -ne 'query-error' -and $global:Queries -ne 0){throw 'QUERY_BEFORE_TERMINAL_VALIDATION'}
    if($kind -eq 'missing' -and $failure -notmatch 'signal did not arrive'){throw $failure}
    if($kind -in @('mismatch','relative-profile','drive-relative','current-drive-relative','foreign-profile') -and $failure -notmatch 'does not match'){throw $failure}
    if($kind -eq 'query-error' -and ($global:Queries -ne 1 -or $failure -notmatch 'SYNTHETIC_QUERY_FAILURE')){throw $failure}
  }
  $results+=@{kind=$kind;queries=$global:Queries;stops=$global:Stops;failed=($null -ne $failure)}
}
$results|ConvertTo-Json -Compress
`);
    const result = spawnSync(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-File', script, '-Worker', path.join(__dirname, 'browser-teardown.ps1'),
        '-Profile', profile, '-Channel', channel],
      { encoding: 'utf8', timeout: 60000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const outcomes: { kind: string; queries: number; stops: number; failed: boolean }[] = JSON.parse(result.stdout);
    assert.deepEqual(outcomes.map(row => row.kind),
      ['startup', 'missing', 'mismatch', 'query-error', 'relative-profile', 'drive-relative',
        'current-drive-relative', 'foreign-profile', 'success', 'canonical-profile']);
    assert.ok(outcomes.slice(0, 8).every(row => row.failed && row.stops === 0));
    assert.ok(outcomes.filter(row => !['query-error', 'success', 'canonical-profile'].includes(row.kind))
      .every(row => row.queries === 0));
    assert.ok(outcomes.slice(8).every(row => !row.failed && row.queries === 1 && row.stops === 0));
    assert.equal(path.dirname(profile), os.tmpdir());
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
