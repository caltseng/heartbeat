import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import type { TestContext } from 'node:test';
import { WORKSPACE_SAVING_BANNER, WORKSPACE_SAVING_SCRIPT } from '../src/contacts/preview/workspace-saving.ts';

// Keep legacy component interactions testable in disposable, wholly fictional CLI builds.
function writablePreviewFixture(html: string): string {
  return html.replace(WORKSPACE_SAVING_BANNER, '').replace(`<script>${WORKSPACE_SAVING_SCRIPT}</script>`, '');
}

function tempFolder(t: { after: (cleanup: () => void) => void }, prefix: string): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return folder;
}

function findBrowser(): string | undefined {
  return process.env.HEARTBEAT_BROWSER || [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].find(file => fs.existsSync(file));
}

// Stops only processes descended from the owned browser root that carry its synthetic profile.
const WINDOWS_PROFILE_TEARDOWN = `
$ErrorActionPreference = 'Stop'
$known = [Collections.Generic.HashSet[uint32]]::new()
[void]$known.Add([uint32]$env:HEARTBEAT_TEST_PID)
$name = $env:HEARTBEAT_TEST_BROWSER.Replace("'", "\\'")
$handler = [IO.Path]::GetFileNameWithoutExtension($name) + '_crashpad_handler.exe'
do {
  $rows = @(Get-CimInstance Win32_Process -Filter "(Name='$name' OR Name='$handler')" -OperationTimeoutSec 2 |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:HEARTBEAT_TEST_PROFILE) })
  do {
    $added = $false
    foreach ($row in $rows) { if ($known.Contains([uint32]$row.ParentProcessId) -and $known.Add([uint32]$row.ProcessId)) { $added = $true } }
  } while ($added)
  # Exited processes can linger in CIM; repeat only after stopping a live one.
  $stopped = $false
  foreach ($row in $rows) {
    if (!$known.Contains([uint32]$row.ProcessId) -or $row.CreationDate.ToUniversalTime() -lt [DateTime]::Parse($env:HEARTBEAT_TEST_STARTED).ToUniversalTime()) { throw 'Unowned browser process; refusing teardown.' }
    if ($row.ProcessId -eq [uint32]$env:HEARTBEAT_TEST_PID -and $row.ParentProcessId -ne [uint32]$env:HEARTBEAT_TEST_PARENT) { throw 'Browser root parent changed.' }
    try { $process = [Diagnostics.Process]::GetProcessById([int]$row.ProcessId) } catch [ArgumentException] { continue }
    try {
      try { $handle = $process.Handle } catch { if ($process.HasExited) { continue }; throw }
      if ($process.HasExited) { continue }
      if ([Math]::Abs($process.StartTime.ToUniversalTime().Ticks - $row.CreationDate.ToUniversalTime().Ticks) -ge 10) { throw 'Browser PID identity changed.' }
      try { Stop-Process -Id $row.ProcessId -ErrorAction Stop } catch { if (!$process.HasExited) { throw } }
      $stopped = $true
    } finally { $process.Dispose() }
  }
  if ($stopped) { Start-Sleep -Milliseconds 200 }
} while ($stopped)
# -Command exits 1 without output when the last statement handled an error, such as an owned
# process exiting between the CIM query and Stop-Process. Unhandled errors still exit 1 above.
exit 0
`;

function stopWindowsProfileProcesses(browser: string, profile: string, pid: number, started: string,
  script = WINDOWS_PROFILE_TEARDOWN): void {
  // A cold Windows PowerShell launch alone was measured at 15s on CI runners; bound it like the browser.
  const cleanup = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
  { encoding: 'utf8', timeout: 45000, env: { ...process.env, HEARTBEAT_TEST_PID: String(pid),
    HEARTBEAT_TEST_PROFILE: profile, HEARTBEAT_TEST_BROWSER: path.basename(browser), HEARTBEAT_TEST_STARTED: started,
    HEARTBEAT_TEST_PARENT: String(process.pid) } });
  if (cleanup.error || cleanup.status !== 0) {
    const output = `${cleanup.stderr ?? ''}${cleanup.stdout ?? ''}`.trim() || 'no output';
    throw new Error(`Owned browser teardown failed (${cleanup.signal ?? `exit code ${cleanup.status}`}): ${cleanup.error?.message ?? output}`,
      { cause: cleanup.error });
  }
}

function browserFixture(t: TestContext) {
  const browser = findBrowser();
  if (!browser) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return null;
  }
  // `url` loads the harness from an HTTP origin (for example a loopback helper) instead of its file.
  return (harness: string, url?: string) => {
    const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'heartbeat-browser-synthetic-')));
    let cleaned = true;
    t.after(() => {
      if (!cleaned) throw new Error(`Browser teardown failed; retained synthetic profile: ${profile}`);
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
    const handles: number[] = [], failures: unknown[] = [], started = new Date().toISOString();
    const stdout = path.join(profile, 'stdout'), stderr = path.join(profile, 'stderr');
    let result: SpawnSyncReturns<string>;
    try {
      handles.push(fs.openSync(stdout, 'wx'));
      handles.push(fs.openSync(stderr, 'wx'));
      // Files avoid waiting for pipe EOF inherited by Windows browser descendants.
      result = spawnSync(browser, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        ...(process.platform === 'win32' ? ['--disable-crashpad-for-testing'] : []), '--disable-background-networking',
        '--allow-file-access-from-files', `--user-data-dir=${profile}`, '--dump-dom',
        '--virtual-time-budget=1000', url ?? pathToFileURL(harness).href],
      { encoding: 'utf8', timeout: 45000, stdio: ['ignore', handles[0], handles[1]] });
      if (result.error) failures.push(new Error(`Browser launch or DOM capture failed: ${result.error.message}`, { cause: result.error }));
    } finally {
      for (const handle of handles) fs.closeSync(handle);
      if (process.platform === 'win32' && result?.pid > 0) {
        cleaned = false;
        try {
          stopWindowsProfileProcesses(browser, profile, result.pid, started);
          cleaned = true;
        } catch (error) {
          failures.push(error);
        }
      }
    }
    for (const file of [stdout, stderr]) if (fs.statSync(file).size > 2 * 1024 * 1024) failures.push(new Error('Browser output exceeded 2 MiB per stream.'));
    if (failures.length) throw new AggregateError(failures, failures.map(error => String(error)).join('; '));
    result.stdout = fs.readFileSync(stdout, 'utf8');
    result.stderr = fs.readFileSync(stderr, 'utf8');
    result.output = [null, result.stdout, result.stderr];
    return result;
  };
}

function browserResult(t: TestContext) {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return null;
  return (harness: string, script: string, url?: string): string => {
    fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><body><pre id="result">pending</pre><script>
const browserResultNode = document.getElementById('result');
let browserResultFailed = false;
function failBrowserCheck(error) {
  if (browserResultFailed) return;
  browserResultFailed = true;
  browserResultNode.textContent = 'error:' + encodeURIComponent(String(error));
}
window.addEventListener('error', event => failBrowserCheck(event.error ?? event.message));
window.addEventListener('unhandledrejection', event => failBrowserCheck(event.reason));
function finishBrowserCheck(value) {
  if (!browserResultFailed)
    browserResultNode.textContent = encodeURIComponent(JSON.stringify(value, (_, entry) => entry === undefined ? null : entry));
}
</script><script>${script}</script></body>`, 'utf8');
    const result = dumpDOM(harness, url);
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
    assert.ok(output && output !== 'pending', `Browser harness did not finish: ${result.stdout}`);
    if (output.startsWith('error:')) assert.fail(`Browser harness error: ${decodeURIComponent(output.slice(6))}`);
    return decodeURIComponent(output);
  };
}

function runBrowserChecks(t: TestContext) {
  const readResult = browserResult(t);
  if (!readResult) return null;
  return (harness: string, script: string, url?: string): void => {
    const output = readResult(harness, script, url);
    const checks: unknown = JSON.parse(output);
    assert.ok(checks && typeof checks === 'object' && !Array.isArray(checks), `Expected named browser checks: ${output}`);
    const entries = Object.entries(checks);
    assert.ok(entries.length > 0, 'Browser harness returned no checks');
    const failed = entries.filter(([, passed]) => passed !== true).map(([name]) => name);
    assert.equal(failed.length, 0, `Browser checks failed: ${failed.join(', ')} (${output})`);
  };
}

function tsx(args: readonly string[], options: { cwd?: string; timeout?: number } = {}): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, ['--import', 'tsx', ...args], { encoding: 'utf8', ...options });
}

async function cli(script: string, args: readonly string[] = [], options: { cwd?: string } = {}):
Promise<Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>> {
  const file = path.resolve(script);
  const command: { main: () => void | Promise<void> } = require(file);
  if (typeof command.main !== 'function') throw new Error(`Missing CLI entry point: ${file}`);
  const original = { argv: process.argv, exitCode: process.exitCode, cwd: process.cwd(),
    stdout: process.stdout.write, stderr: process.stderr.write };
  let stdout = '', stderr = '';
  try {
    process.argv = [process.execPath, file, ...args];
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

export { tempFolder, findBrowser, WINDOWS_PROFILE_TEARDOWN, stopWindowsProfileProcesses, browserFixture, browserResult, runBrowserChecks,
  cli, tsx, writablePreviewFixture };
