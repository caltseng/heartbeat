import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess, SpawnSyncReturns } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';

function tempFolder(t: { after: (cleanup: () => void) => void }, prefix: string): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return folder;
}

function browserFixture(t: TestContext) {
  const browser = process.env.HEARTBEAT_BROWSER || [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].find(file => fs.existsSync(file));
  if (!browser) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return null;
  }
  const windows = process.platform === 'win32';
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'heartbeat-browser-synthetic-'));
  let teardownVerified = true;
  t.after(() => {
    if (!teardownVerified) throw new Error(`Browser teardown was not verified; retained synthetic profile: ${profile}`);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const capture = windows ? tempFolder(t, 'heartbeat-browser-output-') : undefined;
  const lock = path.join(os.tmpdir(), `heartbeat-browser-${process.ppid}.lock`);
  return async (harness: string) => {
    let fd: number;
    const leaseDeadline = Date.now() + 300000;
    for (;;) {
      try { fd = fs.openSync(lock, 'wx'); break; }
      catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
        if (Date.now() >= leaseDeadline) throw new Error(`Timed out waiting for the test runner's Chromium fixture: ${lock}`);
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    const started = Date.now(), deadline = started + 60000, maximum = 2 * 1024 * 1024;
    const failures: unknown[] = [];
    const handles: number[] = [];
    let result: SpawnSyncReturns<string> | undefined;
    let launchAttempted = false;
    let child: ChildProcess | undefined, closed: Promise<void> | undefined;
    let helper: ChildProcess | undefined, helperClosed: Promise<void> | undefined;
    let helperStatus: number | null = null, helperError: Error | undefined, signaled = false;
    const invocation = randomUUID();
    let captureStopped = false, wakeRoot: (() => void) | undefined;
    const fail = (error: unknown) => {
      if (!failures.includes(error)) failures.push(error);
    };
    const stopCapture = (error?: Error) => {
      if (error) {
        fail(error);
        if (result && !result.error) result.error = error;
      }
      captureStopped = true;
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        try { child.kill(); }
        catch (failure) { fail(failure); }
      }
      wakeRoot?.();
    };
    const wait = async (completion: Promise<void>, message: string) => {
      let timer: ReturnType<typeof setTimeout>;
      try {
        await Promise.race([completion, new Promise<void>((_resolve, reject) => {
          timer = setTimeout(() => {
            teardownVerified = false;
            const error = Object.assign(new Error(message), { code: 'ETIMEDOUT' });
            stopCapture(error);
            helper?.stdout?.destroy();
            helper?.stderr?.destroy();
            if (helper?.pid && helper.exitCode === null && helper.signalCode === null) {
              try { helper.kill(); }
              catch (failure) { fail(failure); }
            }
            reject(error);
          }, Math.max(1, deadline - Date.now()));
        })]);
      } finally {
        clearTimeout(timer);
      }
    };
    const stdout = capture && path.join(capture, 'stdout');
    const stderr = capture && path.join(capture, 'stderr');
    const helperStdout = capture && path.join(capture, 'teardown-stdout');
    const helperStderr = capture && path.join(capture, 'teardown-stderr');
    const signal = capture && path.join(capture, 'root-terminal.json');
    const proofFile = capture && path.join(capture, 'teardown-proof.json');
    try {
      // Only Chromium is exclusive across workers; profile cleanup remains inside its lease.
      try {
        const args = [
          '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
          '--disable-crashpad-for-testing', '--disable-background-networking',
          '--allow-file-access-from-files', `--user-data-dir=${profile}`, '--dump-dom',
          '--virtual-time-budget=1000', pathToFileURL(harness).href
        ];
        const diagnostic = (event: string, detail: Record<string, unknown> = {}) => {
          const file = process.env.HEARTBEAT_BROWSER_DIAGNOSTIC_TRACE;
          if (file) {
            const line = JSON.stringify({ event, invocation, ...detail }) + '\n';
            if (fs.statSync(file).size + Buffer.byteLength(line) > 32768) throw new Error('Fixture diagnostic bound exceeded.');
            fs.appendFileSync(file, line);
          }
        };
        if (process.env.HEARTBEAT_BROWSER_DIAGNOSTIC_TRACE) {
          diagnostic('launch', { pid: process.pid, parent: process.ppid, browser,
            resolved: fs.existsSync(browser) ? fs.realpathSync(browser) : 'PATH lookup; literal command retained',
            override: process.env.HEARTBEAT_BROWSER ?? null, args, profile, started, deadline });
        }
        if (windows) {
          handles.push(fs.openSync(stdout, 'wx'));
          handles.push(fs.openSync(stderr, 'wx'));
          handles.push(fs.openSync(helperStdout, 'wx'));
          handles.push(fs.openSync(helperStderr, 'wx'));
          const rootDone = new Promise<void>(resolve => { wakeRoot = resolve; });
          launchAttempted = true;
          child = spawn(browser, args, { stdio: ['ignore', 'pipe', 'pipe'] });
          teardownVerified = false;
          result = { pid: child.pid ?? 0, status: null, signal: null, stdout: '', stderr: '', output: [null, '', ''] };
          child.once('spawn', () => { result.pid = child.pid ?? 0; });
          child.on('error', error => {
            fail(error);
            if (!result.error) result.error = error;
            wakeRoot();
          });
          child.once('exit', (status, signal) => {
            result.status = status;
            result.signal = signal;
            wakeRoot();
          });
          closed = new Promise(resolve => {
            child.once('close', (status, signal) => {
              result.status = status;
              result.signal = signal;
              wakeRoot();
              resolve();
            });
          });
          let captured = 0;
          const consume = (handle: number) => (chunk: Buffer) => {
            if (captureStopped) return;
            try {
              if (captured + chunk.length > maximum) {
                stopCapture(Object.assign(new Error('Browser output exceeded the 2 MiB capture limit.'), { code: 'ENOBUFS' }));
                return;
              }
              for (let offset = 0; offset < chunk.length;) {
                const written = fs.writeSync(handle, chunk, offset, chunk.length - offset);
                if (written <= 0) throw new Error('Browser output capture made no progress.');
                offset += written;
                captured += written;
              }
            } catch (error) {
              stopCapture(error instanceof Error ? error : new Error(String(error)));
            }
          };
          if (!child.stdout || !child.stderr) throw new Error('Browser capture streams are unavailable.');
          child.stdout.on('data', consume(handles[0])).on('error', stopCapture);
          child.stderr.on('data', consume(handles[1])).on('error', stopCapture);
          const startHelper = () => {
            if (helper || !child.pid) return;
            try {
              helper = spawn(path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
                ['-NoProfile', '-NonInteractive', '-File', path.join(__dirname, 'browser-teardown.ps1'),
                  '-ProfilePath', profile, '-BrowserName', path.basename(browser), '-RootProcessId', String(child.pid),
                  '-ParentProcessId', String(process.pid), '-StartedUtc', new Date(started).toISOString(),
                  '-DeadlineUtc', new Date(deadline).toISOString(), '-SignalPath', signal,
                  '-ResultPath', proofFile, '-Invocation', invocation],
                { stdio: ['ignore', 'pipe', 'pipe'] });
              helper.on('error', error => {
                helperError = error;
                fail(error);
                stopCapture();
              });
              helperClosed = new Promise(resolve => {
                helper.once('close', status => {
                  helperStatus = status;
                  if (!signaled) {
                    fail(new Error('Owned teardown helper exited before its root-terminal signal.'));
                    stopCapture();
                  }
                  resolve();
                });
              });
              if (!helper.stdout || !helper.stderr) throw new Error('Owned teardown capture streams are unavailable.');
              helper.stdout.on('data', consume(handles[2])).on('error', stopCapture);
              helper.stderr.on('data', consume(handles[3])).on('error', stopCapture);
            } catch (error) {
              fail(error);
              stopCapture();
            }
          };
          child.once('spawn', startHelper);
          startHelper();
          await wait(rootDone, 'Browser lifecycle exceeded its 60-second deadline.');
        } else {
          launchAttempted = true;
          result = spawnSync(browser, args,
            { encoding: 'utf8', timeout: Math.max(1, deadline - Date.now()), maxBuffer: maximum });
          diagnostic('native-return', { pid: result.pid, status: result.status, signal: result.signal,
            error: result.error && { message: result.error.message, code: 'code' in result.error ? result.error.code : null },
            stdoutBytes: Buffer.byteLength(result.stdout ?? ''), stderrBytes: Buffer.byteLength(result.stderr ?? ''),
            marker: /<pre id="result">pending<\/pre>/.test(result.stdout ?? '') ? 'pending' :
              /<pre id="result">\{/.test(result.stdout ?? '') ? 'json' : 'absent' });
          if (result.error) fail(result.error);
        }
      } catch (error) {
        fail(error);
      }
      if (Date.now() > deadline && failures.length === 0) failures.push(new Error('Browser lifecycle exceeded its 60-second deadline.'));
      if (windows) {
        try {
          if (!launchAttempted) {
            teardownVerified = true;
          } else if (result?.pid > 0) {
            if (!helper || !helperClosed) throw new Error('Owned teardown helper did not start.');
            fs.writeFileSync(`${signal}.tmp`, JSON.stringify({
              invocation, rootProcessId: result.pid, parentProcessId: process.pid,
              startedUtc: new Date(started).toISOString(), profile, state: failures.length ? 'failed' : 'exited'
            }), { flag: 'wx' });
            fs.renameSync(`${signal}.tmp`, signal);
            signaled = true;
            await wait(helperClosed, 'Owned teardown exceeded the existing lifecycle deadline.');
            if (helperError) throw helperError;
            if (helperStatus !== 0) throw new Error(`Owned browser teardown failed: ${fs.readFileSync(helperStderr, 'utf8')}`);
            if (fs.statSync(proofFile).size > 4096) throw new Error('Owned teardown proof exceeds its protocol bound.');
            const proof: { remaining?: number; invocation?: string; rootProcessId?: number } =
              JSON.parse(fs.readFileSync(proofFile, 'utf8'));
            if (proof.remaining !== 0 || proof.invocation !== invocation || proof.rootProcessId !== result.pid) {
              throw new Error('Owned browser teardown did not confirm this invocation and an empty process tree.');
            }
            teardownVerified = true;
          } else if (result?.error && 'code' in result.error && typeof result.error.code === 'string' &&
              ['ENOENT', 'EACCES', 'ENOEXEC'].includes(result.error.code)) {
            teardownVerified = true;
          } else {
            throw new Error('Cannot establish the identity of the spawned browser; refusing process teardown.');
          }
        } catch (error) {
          fail(error);
        }
        if (closed) {
          try {
            if (!teardownVerified) stopCapture();
            // Root exit triggers teardown; inherited pipe EOF is awaited only after owned children stop.
            await wait(closed, 'Browser streams exceeded the existing lifecycle deadline.');
          } catch (error) {
            fail(error);
          }
        }
        captureStopped = true;
        for (const handle of handles.splice(0)) {
          try { fs.closeSync(handle); }
          catch (error) { fail(error); }
        }
        try {
          if ([stdout, stderr, helperStdout, helperStderr].reduce((total, file) => total + fs.statSync(file).size, 0) > maximum) {
            throw new Error('Browser output exceeded the 2 MiB capture limit.');
          }
          if (result) {
            const out = fs.readFileSync(stdout, 'utf8'), err = fs.readFileSync(stderr, 'utf8');
            result = { ...result, stdout: out, stderr: err, output: [null, out, err] };
          }
        } catch (error) {
          fail(error);
        }
      }
    } finally {
      captureStopped = true;
      for (const handle of handles.splice(0)) {
        try { fs.closeSync(handle); }
        catch (error) { fail(error); }
      }
      if (teardownVerified) {
        for (const folder of [profile, capture].filter((value): value is string => !!value)) {
          try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
          catch (error) { failures.push(error); }
        }
      }
      try { fs.closeSync(fd); }
      catch (error) { failures.push(error); }
      try { fs.unlinkSync(lock); }
      catch (error) { failures.push(error); }
    }
    if (Date.now() > deadline && failures.length === 0) failures.push(new Error('Browser lifecycle exceeded its 60-second deadline.'));
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures,
      `Browser execution or owned-resource cleanup failed: ${failures.map(error => error instanceof Error ? error.message : String(error)).join('; ')}`);
    if (!result) throw new Error('Browser did not return a process result.');
    return result;
  };
}

async function cli(args: readonly string[], options: { cwd?: string; encoding?: string } = {}):
Promise<Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>> {
  if (args[0] !== '--import' || args.length < 3 || args[2].startsWith('-')) {
    throw new Error('Expected a TypeScript CLI script after --import.');
  }
  const file = path.resolve(args[2]);
  const command: { main: () => void | Promise<void> } = require(file);
  if (typeof command.main !== 'function') throw new Error(`Missing CLI entry point: ${file}`);
  const original = { argv: process.argv, exitCode: process.exitCode, cwd: process.cwd(),
    stdout: process.stdout.write, stderr: process.stderr.write };
  let stdout = '', stderr = '';
  try {
    process.argv = [process.execPath, file, ...args.slice(3)];
    process.exitCode = 0;
    if (options.cwd) process.chdir(options.cwd);
    process.stdout.write = (chunk: string | Uint8Array) => { stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString(); return true; };
    process.stderr.write = (chunk: string | Uint8Array) => { stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString(); return true; };
    await command.main();
    return { status: Number(process.exitCode), stdout, stderr };
  } finally {
    process.argv = original.argv;
    process.exitCode = original.exitCode;
    process.stdout.write = original.stdout;
    process.stderr.write = original.stderr;
    if (process.cwd() !== original.cwd) process.chdir(original.cwd);
  }
}

export { tempFolder, browserFixture, cli };
