import test from 'node:test';
import assert from 'node:assert/strict';
import { WINDOWS_PROFILE_TEARDOWN, stopWindowsProfileProcesses } from './fixtures.ts';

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
