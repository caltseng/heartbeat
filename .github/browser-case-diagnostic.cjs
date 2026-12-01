const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const directory = path.join(process.env.RUNNER_TEMP, 'heartbeat-browser-case-diagnostic');
fs.mkdirSync(directory, { mode: 0o700 });
const report = fs.openSync(path.join(directory, 'report.jsonl'), 'wx', 0o600);
const trace = path.join(directory, 'fixture.jsonl');
fs.closeSync(fs.openSync(trace, 'wx', 0o600));
let captured = 0;
const emit = value => {
  const line = JSON.stringify({ observedAt: new Date().toISOString(), ...value }) + '\n';
  captured += Buffer.byteLength(line);
  if (captured > 2 * 1024 * 1024 - 65536) throw new Error('Diagnostic output bound exceeded.');
  fs.writeSync(report, line);
  process.stdout.write(line);
};
const read = (entry, name) => fs.readFileSync(`/proc/self/fd/${entry.fd}/${name}`, 'utf8');
const state = entry => {
  const text = read(entry, 'stat');
  const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/);
  return { state: fields[0], parent: Number(fields[1]), started: fields[19] };
};
const gone = error => ['ENOENT', 'ESRCH'].includes(error.code);
const pin = (pid, parent, minimum) => {
  const fd = fs.openSync(`/proc/${pid}`, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  const entry = { pid, fd };
  try {
    const current = state(entry);
    if (current.parent !== parent || BigInt(current.started) < BigInt(minimum)) {
      throw new Error('Diagnostic process ancestry/creation mismatch.');
    }
    return { ...entry, started: current.started };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
};
const children = entry => {
  const value = read(entry, `task/${entry.pid}/children`).trim();
  const result = value ? value.split(/\s+/).map(Number) : [];
  if (result.length > 32) throw new Error('Scoped child-list bound exceeded.');
  return result;
};
const owned = new Map(), runners = new Map();
let worker, launch, browserRoot, lastSnapshot;
let nativeReturned = false, closed = false, status, processError;
const testName = 'browser line toggles preserve nodes, filters, dimming and edits across reload';
const command = ['test', '--', `--test-name-pattern=^${testName}$`];
const child = spawn('npm', command, {
  env: { ...process.env, TMPDIR: directory, HEARTBEAT_BROWSER_DIAGNOSTIC_TRACE: trace },
  stdio: ['ignore', 'pipe', 'pipe']
});
child.on('error', error => { processError = error.message; });
child.on('close', value => { status = value; closed = true; });
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', chunk => emit({ testOutput: chunk.toString() }));
  stream.on('error', error => { processError = error.message; });
}
const finish = reason => {
  emit({ diagnosticOnly: true, reason, testName, closed, status, processError,
    browserRootObserved: !!browserRoot, nativeReturned,
    browserStreamClosure: nativeReturned ? 'See native result/error; not inferred from test-step success.' : 'UNKNOWN',
    retained: directory, noProcessStopOperation: true });
  for (const entry of [...owned.values(), ...runners.values()]) fs.closeSync(entry.fd);
  fs.closeSync(report);
  process.exit(1);
};
(async () => {
  assert.equal(process.platform, 'linux');
  emit({ diagnostic: 2, testName, command: ['npm', ...command],
    actualStepOverride: process.env.HEARTBEAT_BROWSER ?? null });
  const preflight = process.env.HEARTBEAT_BROWSER_DIAGNOSTIC_PREFLIGHT;
  if (preflight && fs.existsSync(preflight)) {
    if (fs.statSync(preflight).size > 16384) throw new Error('Preflight evidence exceeds bound.');
    emit({ preflight: fs.readFileSync(preflight, 'utf8') });
  } else emit({ preflight: 'ABSENT; branch unknown' });
  if (!child.pid) throw new Error('Diagnostic test process did not spawn.');
  runners.set(child.pid, pin(child.pid, process.pid, '0'));
  let deadline = Date.now() + 75000;
  let events = 0;
  const consumeTrace = () => {
    const content = fs.readFileSync(trace, 'utf8');
    if (Buffer.byteLength(content) > 32768) throw new Error('Fixture trace exceeds bound.');
    const complete = content.slice(0, content.lastIndexOf('\n') + 1).split('\n').filter(Boolean);
    for (const line of complete.slice(events)) {
      const event = JSON.parse(line);
      emit({ fixture: event });
      if (event.event === 'launch') {
        if (launch) throw new Error('More than one browser invocation; diagnostic refused.');
        assert.equal(path.dirname(event.profile), directory);
        assert.ok(path.basename(event.profile).startsWith('heartbeat-browser-synthetic-'));
        launch = event;
        deadline = Math.min(deadline, event.deadline + 250);
      }
      if (event.event === 'native-return') nativeReturned = true;
    }
    events = complete.length;
  };
  while (!closed && Date.now() < deadline) {
    consumeTrace();
    if (launch && !worker) {
      worker = runners.get(launch.pid);
      findWorker: for (const entry of runners.values()) {
        if (worker) break;
        let direct;
        try { direct = children(entry); }
        catch (error) { if (gone(error)) continue; throw error; }
        for (const pid of direct) {
          if (runners.has(pid)) continue;
          if (runners.size >= 32) throw new Error('Scoped runner ancestry bound exceeded.');
          try {
            const discovered = pin(pid, entry.pid, entry.started);
            runners.set(pid, discovered);
            if (pid === launch.pid) {
              worker = discovered;
              break findWorker;
            }
          }
          catch (error) { if (!gone(error)) throw error; }
        }
      }
      if (worker) {
        assert.equal(state(worker).parent, launch.parent);
        emit({ workerAncestryVerified: worker.pid });
      }
    }
    if (worker && !browserRoot) {
      for (const pid of children(worker)) {
        let entry;
        try {
          entry = pin(pid, worker.pid, worker.started);
          const args = read(entry, 'cmdline').split('\0');
          if (!args.includes(`--user-data-dir=${launch.profile}`)) {
            fs.closeSync(entry.fd);
            continue;
          }
          browserRoot = entry;
          owned.set(pid, entry);
          emit({ browserRoot: pid, actualExecutable: fs.readlinkSync(`/proc/self/fd/${entry.fd}/exe`),
            launchInvocation: launch.invocation });
        } catch (error) {
          if (entry && !owned.has(entry.pid)) fs.closeSync(entry.fd);
          if (!gone(error)) throw error;
        }
      }
    }
    const snapshot = [];
    for (const entry of owned.values()) {
      try {
        const current = state(entry);
        assert.equal(current.started, entry.started);
        const pipes = [1, 2].map(fd => {
          try { return fs.readlinkSync(`/proc/self/fd/${entry.fd}/fd/${fd}`); }
          catch (error) { if (gone(error)) return 'closed'; throw error; }
        });
        snapshot.push({ pid: entry.pid, name: read(entry, 'comm').trim(), ...current, pipes });
        for (const pid of children(entry)) {
          if (owned.has(pid)) continue;
          if (owned.size >= 128) throw new Error('Owned browser process bound exceeded.');
          try { owned.set(pid, pin(pid, entry.pid, browserRoot.started)); }
          catch (error) { if (!gone(error)) throw error; }
        }
      } catch (error) {
        if (!gone(error)) throw error;
        snapshot.push({ pid: entry.pid, absent: true });
      }
    }
    const serialized = JSON.stringify(snapshot);
    if (serialized !== lastSnapshot) emit({ owned: snapshot });
    lastSnapshot = serialized;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  consumeTrace();
  finish(closed ? 'Selected actual-case process closed; never full-CI acceptance.' :
    'Observation bound reached; root/streams not assumed closed. Existing runner owns job cleanup.');
})().catch(error => finish(error.message));
