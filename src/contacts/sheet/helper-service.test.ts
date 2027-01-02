import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { command, launcher, probeHelper, readService, supervise, taskXml, LOG_FILE, PID_FILE, SERVICE_FILE, TASK_NAME,
  type HelperState, type Platform } from './helper-service.ts';
import { loadKey } from './triage-sync.ts';
import { fakeSheet } from './triage-sync-fixture.ts';
import { errorCode } from '../core/lib.ts';
import { tempFolder } from '../dev/fixtures.ts';

// A fake Windows: Task Scheduler calls are recorded, nothing is installed and no browser opens.
function fakePlatform(t: { after: (cleanup: () => void) => void }, options: { states?: HelperState[]; os?: NodeJS.Platform;
  commandLine?: () => string } = {}) {
  const root = tempFolder(t, 'heartbeat-helper-service-');
  const states = options.states ?? ['running'], waits: number[] = [];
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
    // Reports each state once, then repeats the last.
    probe: async () => states.length > 1 ? states.shift() : states[0],
    wait: async ms => { waits.push(ms); },
    print: line => { printed.push(line); }
  };
  const config = path.join(root, 'triage-sync.json');
  fs.writeFileSync(config, '{}');
  return { platform, calls, waits, opened, printed, config, xml: () => taskXmlSeen };
}

test('install registers a hidden per-user sign-in task, starts it and opens the live app', async t => {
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
  assert.deepEqual(fake.opened, ['http://127.0.0.1:47613/']);
  assert.ok(!fake.printed.join('\n').includes(service.token), 'the key is never shown');

  // Reinstalling keeps the key, so other allowed origins keep working.
  await command('install', ['--config', fake.config], fake.platform);
  assert.equal(readService(fake.platform).token, service.token);
});

test('an install from before pairing was removed loads unchanged', async t => {
  const fake = fakePlatform(t), serviceFile = path.join(fake.platform.stateDir, SERVICE_FILE);
  fs.mkdirSync(fake.platform.stateDir, { recursive: true });
  const saved = JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'heartbeat-sheet-helper', configFile: fake.config,
    token: 'k'.repeat(43), cookieSecret: 'c'.repeat(43) }, null, 2) + '\n';
  fs.writeFileSync(serviceFile, saved);
  assert.equal(readService(fake.platform).configFile, fake.config);
  assert.equal(loadKey(serviceFile), 'k'.repeat(43));
  let started = '';
  await supervise(fake.platform, { runs: 1, spawnHelper: async (_platform, service) => { started = service.configFile; return 0; } });
  assert.equal(started, fake.config);
  assert.equal(await command('open', [], fake.platform), 0);
  assert.equal(fs.readFileSync(serviceFile, 'utf8'), saved);
  fs.writeFileSync(serviceFile, saved.replace('k'.repeat(43), 'short'));
  assert.throws(() => readService(fake.platform), { code: 'invalid_input' });
  assert.throws(() => loadKey(serviceFile), { code: 'invalid_input' });
});

test('open starts the helper only when needed, replaces an older one and opens the live app', async t => {
  const schedule = (fake: ReturnType<typeof fakePlatform>) => fake.calls.map(call => call[1]);
  const installed = async (states: HelperState[]) => {
    const fake = fakePlatform(t, { states: ['running', ...states] });
    await command('install', ['--config', fake.config], fake.platform);
    fake.calls.length = fake.opened.length = fake.waits.length = 0;
    return fake;
  };
  const live = ['http://127.0.0.1:47613/'];
  const running = await installed(['running']);
  assert.equal(await command('open', [], running.platform), 0);
  assert.deepEqual([schedule(running), running.waits.length, running.opened], [[], 0, live]);
  const stopped = await installed(['absent', 'absent', 'running']);
  assert.equal(await command('open', [], stopped.platform), 0);
  assert.deepEqual([schedule(stopped), stopped.waits.length, stopped.opened], [['/Run'], 2, live]);
  const outdated = await installed(['outdated', 'absent', 'running']);
  assert.equal(await command('open', [], outdated.platform), 0);
  assert.deepEqual([schedule(outdated), outdated.opened], [['/End', '/Run'], live]);
  const broken = await installed(['absent']);
  await assert.rejects(command('open', [], broken.platform), (error: Error) =>
    errorCode(error) === 'service_failed' && error.message.includes(LOG_FILE));
  assert.deepEqual(broken.opened, [], 'no dead page is opened');
  const foreground = fakePlatform(t);
  assert.equal(await command('open', [], foreground.platform), 0, 'a helper started by hand needs no install');
  assert.deepEqual(foreground.opened, live);
});

test('the service recognizes a running helper, an older one and other programs', async t => {
  const { helper } = fakeSheet();
  const port = await helper.listen();
  assert.equal(await probeHelper(port), 'running');
  await helper.close();
  assert.equal(await probeHelper(port), 'absent');
  let status = 401, text = '{"error":"token"}';
  const server = http.createServer((_req, res) => { res.writeHead(status); res.end(text); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const other = (server.address() as { port: number }).port;
  assert.equal(await probeHelper(other), 'outdated');
  status = 200; text = '<!doctype html>';
  assert.equal(await probeHelper(other), 'absent');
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
  const stopped = fakePlatform(t, { states: ['running', 'absent'] });
  await command('install', ['--config', stopped.config], stopped.platform);
  assert.equal(await command('status', [], stopped.platform), 3);
  assert.match(stopped.printed.at(-1), /Running: no/);
});

test('the service command refuses unsupported systems, missing installs and unknown commands', async t => {
  const linux = fakePlatform(t, { os: 'linux' });
  await assert.rejects(command('install', ['--config', linux.config], linux.platform), (error: Error) => errorCode(error) === 'unsupported');
  const fresh = fakePlatform(t, { states: ['absent'] });
  await assert.rejects(command('open', [], fresh.platform), (error: Error) => errorCode(error) === 'not_installed');
  await assert.rejects(command('pair', [], fresh.platform), (error: Error) => errorCode(error) === 'invalid_arguments');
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
