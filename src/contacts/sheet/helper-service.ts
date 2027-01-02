import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { decodeJSON, errorCode, requireValue, runCLI, CollectionError } from '../core/lib.ts';
import { HELPER_OPEN_COMMAND, TRIAGE_SYNC_ORIGIN, TRIAGE_SYNC_PORT } from '../model/triage-sync-protocol.ts';
import { newKey, validKey } from './helper-auth.ts';

// The Sheet helper as a per-user background service: Task Scheduler starts it hidden at sign-in, a small supervisor restarts it
// if it stops, one instance runs at a time and output goes to a private log. The key other allowed origins
// must send lives in a private service file, so it survives restarts. No window has to stay open.
export const TASK_NAME = 'Heartbeat Sheet helper';
export const SERVICE_FILE = 'service.json', LOG_FILE = 'sheet-helper.log', PID_FILE = 'sheet-helper.pid', LAUNCHER = 'launch.vbs';
export const SERVICE_COMMAND = 'npm run contacts:sheet-helper --';
const MAX_LOG_BYTES = 1024 * 1024, MAX_BACKOFF_MS = 60_000, STEADY_MS = 60_000;
const OPEN_TRIES = 60, OPEN_WAIT_MS = 1000;
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

// Files written before browser pairing was removed also hold a `cookieSecret`, which is ignored.
export interface ServiceFile { schemaVersion: 1; dataClass: 'private'; kind: 'heartbeat-sheet-helper'; configFile: string; token: string }
// `outdated`: a helper from before pairing was removed is still running and would turn away new browsers.
export type HelperState = 'running' | 'outdated' | 'absent';
export interface Platform {
  os: NodeJS.Platform; stateDir: string; repoRoot: string; node: string;
  run: (command: string, args: string[]) => { status: number | null; stdout: string };
  open: (url: string) => void;
  probe: () => Promise<HelperState>;
  wait: (ms: number) => Promise<void>;
  print: (line: string) => void;
}

export function defaultPlatform(): Platform {
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  return {
    os: process.platform, stateDir: path.join(local, 'Heartbeat', 'sheet-helper'), repoRoot: REPO_ROOT, node: process.execPath,
    run: (command, args) => {
      const result = spawnSync(command, args, { shell: false, windowsHide: true, encoding: 'utf8', timeout: 30_000 });
      return { status: result.error ? null : result.status, stdout: result.stdout ?? '' };
    },
    open: url => { spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); },
    probe: () => probeHelper(TRIAGE_SYNC_PORT),
    wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    print: line => process.stdout.write(line + '\n')
  };
}

// Asks for the status the way Heartbeat's own pages do.
export function probeHelper(port: number): Promise<HelperState> {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/v1/status', timeout: 3000, headers: { 'sec-fetch-site': 'same-origin' } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => { if (text.length < 65536) text += chunk; });
      res.on('error', () => resolve('absent'));
      res.on('end', () => {
        let body: { kind?: unknown; error?: unknown } | null = null;
        try { body = JSON.parse(text) as typeof body; } catch { /* Another program owns the port. */ }
        resolve(res.statusCode === 200 && body?.kind === 'heartbeat-triage-sync' ? 'running' :
          res.statusCode === 401 && body?.error === 'token' ? 'outdated' : 'absent');
      });
    });
    req.on('error', () => resolve('absent'));
    req.on('timeout', () => { req.destroy(); resolve('absent'); });
  });
}

const file = (platform: Platform, name: string) => path.join(platform.stateDir, name);
export function readService(platform: Platform): ServiceFile | null {
  const target = file(platform, SERVICE_FILE);
  if (!fs.existsSync(target)) return null;
  requireValue(!fs.lstatSync(target).isSymbolicLink() && fs.statSync(target).size <= 64 * 1024,
    'The helper service file must be a small private file.', 'invalid_input');
  const value = decodeJSON(fs.readFileSync(target), 'Helper service file') as Partial<ServiceFile> | null;
  const configFile = value?.configFile;
  requireValue(value?.kind === 'heartbeat-sheet-helper' && value.schemaVersion === 1 && typeof configFile === 'string' &&
    path.isAbsolute(configFile) && validKey(value.token), 'The helper service file is damaged; run install again.',
  'invalid_input');
  return value as ServiceFile;
}
function writePrivate(target: string, contents: string) {
  requireValue(!fs.existsSync(target) || !fs.lstatSync(target).isSymbolicLink(), 'Helper files must not be links.', 'unsafe_output');
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, contents, { mode: 0o600 });
  fs.renameSync(temp, target);
}

const xml = (value: string) => value.replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' } as Record<string, string>)[c]);
// Starts at this user's sign-in, never twice, and Task Scheduler restarts it if the supervisor itself exits with an error.
export function taskXml(platform: Platform, user: string): string {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Saves Heartbeat changes to your Google Sheet. Runs in the background.</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(user)}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
    <StartWhenAvailable>true</StartWhenAvailable>
    <Hidden>true</Hidden>
  </Settings>
  <Actions Context="Author"><Exec><Command>wscript.exe</Command><Arguments>//B //NoLogo "${xml(file(platform, LAUNCHER))}"</Arguments></Exec></Actions>
</Task>
`;
}
// wscript runs the supervisor with no window (style 0) and waits, so Task Scheduler sees it running.
export function launcher(platform: Platform): string {
  const quote = (value: string) => `""${value}""`;
  const script = path.join(platform.repoRoot, 'src', 'contacts', 'sheet', 'helper-service.ts');
  const command = [quote(platform.node), '--import', 'tsx', quote(script), 'run'].join(' ');
  return `Set shell = CreateObject("WScript.Shell")\r\nshell.CurrentDirectory = "${platform.repoRoot}"\r\n` +
    `WScript.Quit shell.Run("${command}", 0, True)\r\n`;
}

const schtasks = (platform: Platform, args: string[]) => platform.run('schtasks.exe', args);

function pid(platform: Platform): number | null {
  try {
    const value = Number(fs.readFileSync(file(platform, PID_FILE), 'utf8').trim());
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  } catch { return null; }
}
const alive = (id: number) => { try { process.kill(id, 0); return true; } catch (error) { return errorCode(error) === 'EPERM'; } };
// Windows reuses process IDs, so a leftover pid file counts only while that process is still this helper's supervisor.
function supervisor(platform: Platform, id: number | null): id is number {
  if (id === null || id === process.pid || !alive(id)) return false;
  if (platform.os !== 'win32') return true;
  const line = platform.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `(Get-CimInstance Win32_Process -Filter 'ProcessId=${id}').CommandLine`]).stdout;
  return /helper-service\.ts\W+run\b/.test(line);
}

export async function command(name: string, args: string[], platform: Platform): Promise<number> {
  const print = platform.print;
  requireValue(platform.os === 'win32' || name === 'run',
    'The background helper is set up with Windows Task Scheduler. On other systems run npm run contacts:triage-sync.', 'unsupported');
  switch (name) {
    case 'install': {
      requireValue(args.length === 2 && args[0] === '--config', `Usage: ${SERVICE_COMMAND} install --config "<private triage-sync.json>"`,
        'invalid_arguments');
      const configFile = path.resolve(args[1]);
      requireValue(fs.existsSync(configFile), 'Choose your private triage-sync.json.', 'invalid_arguments');
      fs.mkdirSync(platform.stateDir, { recursive: true, mode: 0o700 });
      // Reinstalling keeps the key, so other allowed origins keep working.
      const existing = (() => { try { return readService(platform); } catch { return null; } })();
      const service: ServiceFile = { schemaVersion: 1, dataClass: 'private', kind: 'heartbeat-sheet-helper', configFile,
        token: existing?.token ?? newKey() };
      writePrivate(file(platform, SERVICE_FILE), JSON.stringify(service, null, 2) + '\n');
      writePrivate(file(platform, LAUNCHER), launcher(platform));
      const user = process.env.USERDOMAIN && process.env.USERNAME ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : os.userInfo().username;
      const taskFile = file(platform, 'task.xml');
      fs.writeFileSync(taskFile, '\ufeff' + taskXml(platform, user), { encoding: 'utf16le', mode: 0o600 });
      const created = schtasks(platform, ['/Create', '/TN', TASK_NAME, '/XML', taskFile, '/F']);
      fs.rmSync(taskFile, { force: true });
      requireValue(created.status === 0, 'Windows did not add the helper to Task Scheduler.', 'service_failed');
      if (existing) await command('stop', [], platform);
      requireValue(schtasks(platform, ['/Run', '/TN', TASK_NAME]).status === 0, 'The helper was installed but did not start.', 'service_failed');
      print('The Heartbeat Sheet helper is installed. It starts when you sign in and restarts if it stops.');
      return command('open', [], platform);
    }
    case 'open': {
      let state = await platform.probe();
      if (state !== 'running') {
        requireValue(readService(platform) !== null,
          `Install the helper first: ${SERVICE_COMMAND} install --config "<private triage-sync.json>"`, 'not_installed');
        // Starting again is harmless when the helper is only busy: Task Scheduler and the pid file keep one instance.
        if (state === 'outdated') await command('stop', [], platform);
        await command('start', [], platform);
        for (let tries = 0; tries < OPEN_TRIES && state !== 'running'; tries++) {
          await platform.wait(OPEN_WAIT_MS);
          state = await platform.probe();
        }
        requireValue(state === 'running', `Heartbeat did not start. See ${file(platform, LOG_FILE)}`, 'service_failed');
      }
      platform.open(`${TRIAGE_SYNC_ORIGIN}/`);
      print(`Heartbeat is open at ${TRIAGE_SYNC_ORIGIN}/ and works in any browser on this PC.`);
      return 0;
    }
    case 'start': {
      requireValue(schtasks(platform, ['/Run', '/TN', TASK_NAME]).status === 0, 'The helper is not installed or did not start.', 'service_failed');
      print('The Heartbeat Sheet helper is starting.');
      return 0;
    }
    case 'stop': {
      schtasks(platform, ['/End', '/TN', TASK_NAME]);
      const id = pid(platform);
      if (supervisor(platform, id)) platform.run('taskkill.exe', ['/PID', String(id), '/T', '/F']);
      fs.rmSync(file(platform, PID_FILE), { force: true });
      print('The Heartbeat Sheet helper is stopped. It starts again at your next sign-in, or run start.');
      return 0;
    }
    case 'status': {
      const service = readService(platform), task = schtasks(platform, ['/Query', '/TN', TASK_NAME, '/FO', 'LIST']);
      const installed = service !== null && task.status === 0;
      const state = await platform.probe(), answering = state === 'running';
      print(`Installed: ${installed ? 'yes, starts at sign-in' : 'no'}\n` +
        `Running: ${answering ? `yes, at ${TRIAGE_SYNC_ORIGIN}/` : state === 'outdated' ? `an older version; run ${HELPER_OPEN_COMMAND}` : 'no'}\n` +
        `Log: ${file(platform, LOG_FILE)}`);
      return installed && answering ? 0 : 3;
    }
    case 'uninstall': {
      await command('stop', [], platform);
      schtasks(platform, ['/Delete', '/TN', TASK_NAME, '/F']);
      fs.rmSync(file(platform, LAUNCHER), { force: true });
      print(`The Heartbeat Sheet helper is removed. Your key and log stay in ${platform.stateDir}.`);
      return 0;
    }
    case 'run': return supervise(platform);
    default:
      throw new CollectionError('invalid_arguments', `Usage: ${SERVICE_COMMAND} install|open|start|stop|status|uninstall`);
  }
}

// One supervisor per user: it holds the pid file and keeps the helper running, waiting longer after each quick failure.
export async function supervise(platform: Platform, options: { spawnHelper?: typeof defaultSpawn; runs?: number;
  wait?: (ms: number) => Promise<void> } = {}): Promise<number> {
  const spawnHelper = options.spawnHelper ?? defaultSpawn, stopAfter = options.runs ?? Infinity;
  const wait = options.wait ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const service = readService(platform);
  requireValue(service !== null, 'Install the helper first.', 'not_installed');
  fs.mkdirSync(platform.stateDir, { recursive: true, mode: 0o700 });
  const pidFile = file(platform, PID_FILE);
  if (supervisor(platform, pid(platform))) return 0;
  writePrivate(pidFile, String(process.pid));
  const log = file(platform, LOG_FILE);
  let backoff = 1000, stopping = false, runs = 0;
  const stop = () => { stopping = true; };
  process.once('SIGTERM', stop);
  try {
    while (!stopping && runs++ < stopAfter) {
      if (fs.existsSync(log) && fs.statSync(log).size > MAX_LOG_BYTES) fs.renameSync(log, `${log}.1`);
      const fd = fs.openSync(log, 'a', 0o600);
      const started = Date.now();
      let code: number | null;
      try {
        fs.writeSync(fd, `${new Date().toISOString()} Starting the Sheet helper.\n`);
        code = await spawnHelper(platform, service, fd);
        fs.writeSync(fd, `${new Date().toISOString()} The Sheet helper stopped (exit ${code ?? 'signal'}).\n`);
      } finally { fs.closeSync(fd); }
      if (stopping || runs >= stopAfter) break;
      backoff = Date.now() - started > STEADY_MS ? 1000 : Math.min(backoff * 2, MAX_BACKOFF_MS);
      await wait(backoff);
    }
  } finally {
    process.off('SIGTERM', stop);
    if (pid(platform) === process.pid) fs.rmSync(pidFile, { force: true });
  }
  return 0;
}
function defaultSpawn(platform: Platform, service: ServiceFile, fd: number): Promise<number | null> {
  const child = spawn(platform.node, ['--import', 'tsx', path.join(platform.repoRoot, 'src', 'contacts', 'sheet', 'triage-sync.ts'),
    '--config', service.configFile, '--secrets', file(platform, SERVICE_FILE)],
  { cwd: platform.repoRoot, stdio: ['ignore', fd, fd], windowsHide: true, shell: false });
  const stop = () => child.kill();
  process.once('SIGTERM', stop);
  return new Promise(resolve => {
    const done = (code: number | null) => { process.off('SIGTERM', stop); resolve(code); };
    child.once('error', () => done(1));
    child.once('exit', done);
  });
}

export function main() {
  return runCLI(() => {
    const [name = '', ...args] = process.argv.slice(2);
    return command(name, args, defaultPlatform());
  }, error => {
    process.stderr.write(`Heartbeat Sheet helper: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return 1;
  });
}
if (require.main === module) main();
