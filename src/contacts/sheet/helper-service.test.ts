import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { command, launcher, readService, supervise, taskXml, LOG_FILE, PID_FILE, SERVICE_FILE, TASK_NAME,
  type Platform } from './helper-service.ts';
import { createHelperSession } from './helper-auth.ts';
import { errorCode } from '../core/lib.ts';
import { tempFolder } from '../dev/fixtures.ts';

// A fake Windows: Task Scheduler calls are recorded, nothing is installed and no browser opens.
function fakePlatform(t: { after: (cleanup: () => void) => void }, options: { running?: boolean; os?: NodeJS.Platform;
  commandLine?: () => string } = {}) {
  const root = tempFolder(t, 'heartbeat-helper-service-');
  const calls: string[][] = [], opened: string[] = [], printed: string[] = [];
  let taskXmlSeen = '';
  const platform: Platform = {
    os: options.os ?? 'win32', stateDir: path.join(root, 'state'), repoRoot: path.join(root, 'repo'), node: 'C:\\Program Files\\nodejs\\node.exe',
    run: (name, args) => {
      calls.push([name, ...args]);
      if (args[0] === '/Create') taskXmlSeen = fs.readFileSync(args[args.indexOf('/XML') + 1], 'utf16le');
      return { status: 0, stdout: name === 'powershell.exe' ? options.commandLine?.() ?? '' : '' };
    },
    open: url => { opened.push(url); },
    probe: async () => options.running ?? true,
    print: line => { printed.push(line); }
  };
  const config = path.join(root, 'triage-sync.json');
  fs.writeFileSync(config, '{}');
  return { platform, calls, opened, printed, config, xml: () => taskXmlSeen };
}

test('install registers a hidden per-user sign-in task, starts it and opens a one-time pairing link', async t => {
  const fake = fakePlatform(t);
  assert.equal(await command('install', ['--config', fake.config], fake.platform), 0);
  assert.deepEqual(fake.calls.map(call => call.slice(0, 3)), [['schtasks.exe', '/Create', '/TN'], ['schtasks.exe', '/Run', '/TN']]);
  assert.equal(fake.calls[0][3], TASK_NAME);
  const xml = fake.xml();
  for (const part of ['<LogonTrigger>', '<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>', '<RestartOnFailure>',
    '<Hidden>true</Hidden>', '<LogonType>InteractiveToken</LogonType>', 'wscript.exe'])
    assert.ok(xml.includes(part), part);
  assert.ok(!fs.existsSync(path.join(fake.platform.stateDir, 'task.xml')), 'the task definition is not left behind');
  const service = readService(fake.platform);
  assert.equal(service.configFile, fake.config);
  assert.match(fs.readFileSync(path.join(fake.platform.stateDir, 'launch.vbs'), 'utf8'), /shell\.Run\(".*helper-service\.ts"" run", 0, True\)/);
  assert.equal(fake.opened.length, 1);
  const code = new URL(fake.opened[0]).searchParams.get('code');
  assert.equal(new URL(fake.opened[0]).origin + new URL(fake.opened[0]).pathname, 'http://127.0.0.1:47613/pair');
  assert.ok(createHelperSession(service).redeem(code), 'the link pairs with the saved secret');
  assert.ok(!fake.printed.join('\n').includes(service.token) && !fake.opened[0].includes(service.token), 'the key is never shown');

  // Reinstalling keeps the key, so paired browsers keep working after updates and restarts.
  await command('install', ['--config', fake.config], fake.platform);
  assert.equal(readService(fake.platform).token, service.token);
  assert.equal(readService(fake.platform).cookieSecret, service.cookieSecret);
});

test('start, stop, status and uninstall drive Task Scheduler and report in plain words', async t => {
  const fake = fakePlatform(t);
  await command('install', ['--config', fake.config], fake.platform);
  fake.calls.length = 0;
  assert.equal(await command('status', [], fake.platform), 0);
  assert.match(fake.printed.at(-1), /Installed: yes[\s\S]*Running: yes[\s\S]*Log: .*sheet-helper\.log/);
  assert.equal(await command('start', [], fake.platform), 0);
  assert.equal(await command('stop', [], fake.platform), 0);
  assert.equal(await command('uninstall', [], fake.platform), 0);
  assert.deepEqual(fake.calls.map(call => call[1]), ['/Query', '/Run', '/End', '/End', '/Delete']);
  assert.ok(fs.existsSync(path.join(fake.platform.stateDir, SERVICE_FILE)), 'uninstall keeps the key for a later reinstall');
  const stopped = fakePlatform(t, { running: false });
  await command('install', ['--config', stopped.config], stopped.platform);
  assert.equal(await command('status', [], stopped.platform), 3);
  assert.match(stopped.printed.at(-1), /Running: no/);
});

test('the service command refuses unsupported systems, missing installs and unknown commands', async t => {
  const linux = fakePlatform(t, { os: 'linux' });
  await assert.rejects(command('install', ['--config', linux.config], linux.platform), (error: Error) => errorCode(error) === 'unsupported');
  const fresh = fakePlatform(t);
  await assert.rejects(command('pair', [], fresh.platform), (error: Error) => errorCode(error) === 'not_installed');
  await assert.rejects(command('install', [], fresh.platform), (error: Error) => errorCode(error) === 'invalid_arguments');
  await assert.rejects(command('explode', [], fresh.platform), (error: Error) => errorCode(error) === 'invalid_arguments');
});

test('the supervisor restarts the helper with growing waits, logs privately and runs once per user', async t => {
  const fake = fakePlatform(t);
  await command('install', ['--config', fake.config], fake.platform);
  const waits: number[] = [], runs: string[] = [];
  await supervise(fake.platform, { runs: 3, wait: async ms => { waits.push(ms); },
    spawnHelper: async (_platform, service, fd) => {
      runs.push(service.configFile);
      fs.writeSync(fd, 'synthetic helper output\n');
      return 1;
    } });
  assert.deepEqual(runs, [fake.config, fake.config, fake.config]);
  assert.deepEqual(waits, [2000, 4000]);
  const log = fs.readFileSync(path.join(fake.platform.stateDir, LOG_FILE), 'utf8');
  assert.equal(log.match(/Starting the Sheet helper/g)?.length, 3);
  assert.equal(log.match(/synthetic helper output/g)?.length, 3);
  assert.ok(!fs.existsSync(path.join(fake.platform.stateDir, PID_FILE)), 'the lock is released on exit');

  // Another live supervisor holds the lock: this one exits without starting a second helper.
  let commandLine = '"C:\\Program Files\\nodejs\\node.exe" --import tsx "C:\\repo\\src\\contacts\\sheet\\helper-service.ts" run';
  const held = fakePlatform(t, { commandLine: () => commandLine });
  await command('install', ['--config', held.config], held.platform);
  const lock = path.join(held.platform.stateDir, PID_FILE);
  fs.writeFileSync(lock, String(process.ppid));
  let started = false;
  await supervise(held.platform, { runs: 1, spawnHelper: async () => { started = true; return 0; } });
  assert.equal(started, false);

  // After a sign-out the pid can belong to an unrelated program: it neither blocks start-up nor is killed by stop.
  commandLine = 'C:\\Programs\\browser.exe --type=renderer';
  await command('stop', [], held.platform);
  assert.ok(!held.calls.some(call => call[0] === 'taskkill.exe'), 'stop never kills a process that is not the helper');
  fs.writeFileSync(lock, String(process.ppid));
  await supervise(held.platform, { runs: 1, spawnHelper: async () => { started = true; return 0; } });
  assert.equal(started, true);
});

test('the launcher and task definition quote paths with spaces', t => {
  const { platform } = fakePlatform(t);
  assert.ok(launcher(platform).includes('""C:\\Program Files\\nodejs\\node.exe""'));
  assert.ok(taskXml(platform, 'HOST\\Fixture & User').includes('<UserId>HOST\\Fixture &amp; User</UserId>'));
});
