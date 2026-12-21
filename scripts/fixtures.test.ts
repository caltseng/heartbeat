import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { Browser } from './docs-screenshots.ts';
import { WINDOWS_PROFILE_TEARDOWN, stopWindowsProfileProcesses } from './fixtures.ts';

type Command = { id: number; method: string; params: { url?: string }; sessionId?: string };

test('browser navigation waits out a slow but responsive load and fails once the page stops answering', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const toBrowser = new PassThrough(), fromBrowser = new PassThrough();
  const reply = (message: object) => fromBrowser.write(JSON.stringify(message) + '\0');
  let answers: 'result' | 'error' | 'none' = 'result', probes = 0, buffer = '';
  toBrowser.setEncoding('utf8');
  toBrowser.on('data', (chunk: string) => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf('\0')) >= 0; buffer = buffer.slice(end + 1)) {
      const { id, method, params, sessionId } = JSON.parse(buffer.slice(0, end)) as Command;
      if (method === 'Page.navigate') reply({ id, sessionId, result: { loaderId: params.url } });
      else if (method === 'Runtime.evaluate' && answers !== 'none') {
        probes++;
        // A replaced execution context answers with an error, which still proves the page is live.
        reply(answers === 'error' ? { id, sessionId, error: { message: 'Execution context was destroyed.' } }
          : { id, sessionId, result: { result: { value: 'loading' } } });
        answers = answers === 'error' ? 'result' : 'error';
      }
    }
  });
  const browser = new Browser(Object.assign(new EventEmitter(),
    { stdio: [null, null, null, toBrowser, fromBrowser] }) as unknown as ChildProcess);
  const advance = async (ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 500) {
      t.mock.timers.tick(500);
      await new Promise(resolve => setImmediate(resolve));
    }
  };
  let state = 'pending';
  const slow = browser.navigate('cold-page', 'page').then(() => { state = 'loaded'; }, (error: Error) => { state = error.message; });
  await advance(30_000);
  assert.equal(state, 'pending', 'A cold page that still answers must not hit the 10 s stall limit');
  assert.ok(probes >= 10, `expected repeated liveness checks, saw ${probes}`);
  reply({ method: 'Page.lifecycleEvent', sessionId: 'page', params: { name: 'load', loaderId: 'cold-page' } });
  await slow;
  assert.equal(state, 'loaded');

  answers = 'none';
  const stalled = assert.rejects(browser.navigate('hung-page', 'page'),
    /^Error: Page\.lifecycleEvent \(load\): the page stopped responding: Runtime\.evaluate timed out after 10000 ms$/);
  await advance(12_500);
  await stalled;
});

test('Windows browser teardown tolerates an owned process exiting during its final pass but still refuses unowned ones', {
  skip: process.platform !== 'win32' && 'Windows-only browser teardown'
}, () => {
  // Windows PIDs are multiples of four, so this owned root can never be live.
  const pid = 1_000_001, started = '2026-12-01T00:00:00Z', profile = 'heartbeat-teardown-regression';
  // Replays a Win32_Process row that outlived its process, as seen under Windows CI load.
  const lingering = (created: string) => `function Get-CimInstance { [pscustomobject]@{ ProcessId = [uint32]$env:HEARTBEAT_TEST_PID;
  ParentProcessId = [uint32]$env:HEARTBEAT_TEST_PARENT; CommandLine = $env:HEARTBEAT_TEST_PROFILE; CreationDate = [DateTime]'${created}' } }
`;
  stopWindowsProfileProcesses(process.execPath, profile, pid, started, lingering('2026-12-02T00:00:00Z') + WINDOWS_PROFILE_TEARDOWN);
  assert.throws(() => stopWindowsProfileProcesses(process.execPath, profile, pid, started,
    lingering('2026-11-30T00:00:00Z') + WINDOWS_PROFILE_TEARDOWN), /exit code 1\): Unowned browser process; refusing teardown\./);
});
