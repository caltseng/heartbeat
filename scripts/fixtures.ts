import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { pathToFileURL } from 'node:url';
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
  const profile = tempFolder(t, 'heartbeat-browser-synthetic-');
  const lock = path.join(os.tmpdir(), `heartbeat-browser-${process.ppid}.lock`);
  return async (harness: string) => {
    let fd: number;
    const deadline = Date.now() + 300000;
    for (;;) {
      try { fd = fs.openSync(lock, 'wx'); break; }
      catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
        if (Date.now() >= deadline) throw new Error(`Timed out waiting for the test runner's Chromium fixture: ${lock}`);
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    try {
      // Only Chromium is exclusive across workers; profile cleanup remains inside its lease.
      const result = spawnSync(browser, [
        '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--disable-crashpad-for-testing', '--disable-background-networking',
        '--allow-file-access-from-files', `--user-data-dir=${profile}`, '--dump-dom',
        '--virtual-time-budget=1000', pathToFileURL(harness).href
      ], { encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      return result;
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lock);
    }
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
