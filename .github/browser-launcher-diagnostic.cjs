const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');

if (process.argv[2] === 'probe') {
  const { test } = require('node:test');
  const { browserFixture, tempFolder } = require('../scripts/fixtures.ts');
  test('diagnostic-only synthetic browser capture', async t => {
    const directory = tempFolder(t, 'heartbeat-launcher-harness-');
    const harness = path.join(directory, 'index.html');
    fs.writeFileSync(harness, '<!doctype html><p>HEARTBEAT_DIAGNOSTIC_OK</p>');
    const run = browserFixture(t);
    assert.ok(run);
    const result = await run(harness);
    console.log(JSON.stringify({ diagnosticResult: {
      status: result.status, signal: result.signal,
      error: result.error?.message ?? null,
      stderrPrefix: Buffer.from(result.stderr).subarray(0, 4096).toString(),
      marker: result.stdout.includes('HEARTBEAT_DIAGNOSTIC_OK')
    } }));
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /HEARTBEAT_DIAGNOSTIC_OK/);
  });
} else {
  let bytes = 0;
  const emit = value => {
    const line = JSON.stringify(value) + '\n';
    bytes += Buffer.byteLength(line);
    if (bytes > 2 * 1024 * 1024) throw new Error('Diagnostic output limit exceeded.');
    process.stdout.write(line);
  };
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'heartbeat-launcher-diagnostic-'));
  const describe = file => {
    if (!fs.existsSync(file)) return { file, exists: false };
    const actual = fs.realpathSync(file);
    const fd = fs.openSync(actual, 'r');
    const magic = Buffer.alloc(4);
    try { fs.readSync(fd, magic, 0, magic.length, 0); }
    finally { fs.closeSync(fd); }
    const shell = magic.subarray(0, 2).toString() === '#!';
    if (shell && fs.statSync(actual).size > 32768) throw new Error('Launcher source exceeds diagnostic bound.');
    const content = shell ? fs.readFileSync(actual) : undefined;
    return {
      file, actual, exists: true, executable: !!(fs.statSync(actual).mode & 0o111),
      magic: magic.toString('hex'),
      ...(shell ? {
        sha256: createHash('sha256').update(content).digest('hex'),
        shellExports: content.toString().split('\n').filter(line => /^export |^HERE=|^exec /.test(line)),
        catSubstitution: /exec cat/.test(content.toString())
      } : {})
    };
  };
  const scopedRead = (entry, name) => fs.readFileSync(`/proc/self/fd/${entry.fd}/${name}`, 'utf8');
  const stat = entry => {
    const text = scopedRead(entry, 'stat');
    const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/);
    return { state: fields[0], parent: Number(fields[1]), started: fields[19] };
  };
  const pin = (pid, parent, started) => {
    const entry = { pid, fd: fs.openSync(`/proc/${pid}`, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY) };
    try {
      const current = stat(entry);
      if (current.parent !== parent || (started && current.started !== started)) {
        throw new Error('Diagnostic process ancestry/creation mismatch.');
      }
      return { ...entry, started: current.started };
    } catch (error) {
      fs.closeSync(entry.fd);
      throw error;
    }
  };
  const gone = error => ['ENOENT', 'ESRCH'].includes(error.code);
  async function version(binary) {
    const child = spawn(binary, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', error, status, closed = false;
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', chunk => {
        if (Buffer.byteLength(output) + chunk.length > 4096) {
          error = 'version output exceeds bound';
          stream.destroy();
        } else output += chunk.toString();
      });
    }
    child.on('error', value => { error = value.message; });
    child.on('exit', value => { status = value; });
    child.on('close', () => { closed = true; });
    const deadline = Date.now() + 5000;
    while (!closed && Date.now() < deadline) await delay(25);
    emit({ version: binary, output, error, status, closed });
    if (!closed) {
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      throw new Error('Version process did not close within diagnostic bound; no further launch.');
    }
    if (error || status !== 0) throw new Error('Existing real browser version check failed.');
  }
  async function probe(binary, label) {
    const own = fs.mkdtempSync(path.join(directory, `${label}-`));
    const marker = path.join(own, 'root.json');
    const shim = path.join(own, 'browser');
    const nonce = path.basename(own);
    fs.writeFileSync(shim, `#!/usr/bin/python3
import json, os, sys
with open('/proc/self/stat') as source:
    value = source.read()
started = value[value.rfind(')') + 2:].split()[19]
profile = next(arg.split('=', 1)[1] for arg in sys.argv[1:] if arg.startswith('--user-data-dir='))
with open(${JSON.stringify(marker)}, 'x') as target:
    json.dump(dict(pid=os.getpid(), parent=os.getppid(), started=started, profile=profile, nonce=${JSON.stringify(nonce)}), target)
os.execvp(${JSON.stringify(binary)}, [${JSON.stringify(binary)}] + sys.argv[1:])
`, { mode: 0o700, flag: 'wx' });
    const child = spawn(process.execPath, ['--import', 'tsx', __filename, 'probe'], {
      env: { ...process.env, HEARTBEAT_BROWSER: shim, TMPDIR: own },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let closed = false, status, error, root, previous;
    const owned = new Map();
    child.on('error', value => { error = value.message; });
    child.on('close', value => { status = value; closed = true; });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', chunk => emit({ label, fixture: chunk.toString() }));
    }
    const deadline = Date.now() + 65000;
    while (!closed && Date.now() < deadline) {
      if (!root && fs.existsSync(marker)) {
        try {
          const value = JSON.parse(fs.readFileSync(marker, 'utf8'));
          assert.equal(value.nonce, nonce);
          assert.equal(value.parent, child.pid);
          assert.equal(path.dirname(value.profile), own);
          assert.ok(path.basename(value.profile).startsWith('heartbeat-browser-synthetic-'));
          root = value;
          try { owned.set(root.pid, pin(root.pid, child.pid, root.started)); }
          catch (failure) {
            if (!gone(failure)) throw failure;
            emit({ label, rootExitedBeforePin: root.pid });
          }
          emit({ label, binary, root });
        } catch (failure) {
          if (!(failure instanceof SyntaxError)) throw failure;
        }
      }
      const snapshot = [];
      for (const entry of owned.values()) {
        try {
          const current = stat(entry);
          assert.equal(current.started, entry.started);
          const name = scopedRead(entry, 'comm').trim();
          const pipes = [1, 2].map(fd => {
            try { return fs.readlinkSync(`/proc/self/fd/${entry.fd}/fd/${fd}`); }
            catch (failure) { if (gone(failure)) return 'closed'; throw failure; }
          });
          snapshot.push({ pid: entry.pid, name, ...current, pipes });
          const children = scopedRead(entry, `task/${entry.pid}/children`).trim();
          for (const value of children ? children.split(/\s+/) : []) {
            const pid = Number(value);
            if (owned.has(pid)) continue;
            if (owned.size >= 128) throw new Error('Owned diagnostic process bound exceeded.');
            try { owned.set(pid, pin(pid, entry.pid)); }
            catch (failure) { if (!gone(failure)) throw failure; }
          }
        } catch (failure) {
          if (!gone(failure)) throw failure;
          snapshot.push({ pid: entry.pid, exited: true });
        }
      }
      const serialized = JSON.stringify(snapshot);
      if (serialized !== previous) emit({ label, owned: snapshot });
      previous = serialized;
      await delay(20);
    }
    emit({ label, closed, status, error, rootObserved: !!root,
      observation: 'Only invocation-rooted pinned proc directories; no process inventory or process-stop operation.' });
    for (const entry of owned.values()) fs.closeSync(entry.fd);
    if (!closed) {
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      emit({ label, retained: own, reason: 'Probe did not close; runner owns final job cleanup. No deletion/stop attempted.' });
    }
    return closed && status === 0 && !error;
  }
  (async () => {
    assert.equal(process.platform, 'linux');
    const override = process.env.HEARTBEAT_BROWSER;
    const candidates = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
    const selected = override || candidates.find(file => fs.existsSync(file));
    const resolved = (process.env.PATH || '').split(path.delimiter)
      .map(folder => path.join(folder, 'google-chrome')).filter(file => fs.existsSync(file));
    emit({ configuredOverride: override ?? null, selected, pathResolution: resolved.map(describe),
      defaultCandidates: candidates.map(describe), realBinary: describe('/opt/google/chrome/chrome') });
    assert.ok(selected, 'No existing diagnostic browser.');
    await version(selected);
    const selectedPassed = await probe(selected, 'selected');
    if (!override && fs.existsSync('/opt/google/chrome/chrome')) {
      await version('/opt/google/chrome/chrome');
      const directPassed = await probe('/opt/google/chrome/chrome', 'real-binary');
      emit({ selectedPassed, directPassed, diagnosticOnly: true });
    }
    throw new Error('Diagnostic-only commit: required full CI has deliberately NOT been satisfied. Retain all evidence and remove this step before final validation.');
  })().catch(error => {
    emit({ diagnosticError: error.message });
    process.exit(1);
  });
}
