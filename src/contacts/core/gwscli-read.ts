import { spawnSync } from 'node:child_process';
import { reportNotice, stderrClass, type Notice } from './gwscli-notice.ts';
import { requireValue } from './lib.ts';

export interface GwscliReadLimits { timeoutMs: number; maxBytes: number }

export function readGwscli(executable: string, args: string[], limits: GwscliReadLimits,
  failure: { message: string; code: string }, notice: Notice = reportNotice): Buffer {
  const result = spawnSync(executable, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    timeout: limits.timeoutMs, maxBuffer: limits.maxBytes, env: { ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' } });
  requireValue(!result.error && result.status === 0 && result.signal === null, failure.message, failure.code);
  if (result.stderr.length > 0) notice(stderrClass(result.stderr.toString()));
  return result.stdout;
}
