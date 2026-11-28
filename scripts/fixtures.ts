import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncOptions, SpawnSyncOptionsWithStringEncoding,
  SpawnSyncOptionsWithBufferEncoding, SpawnSyncReturns } from 'node:child_process';

function tempFolder(t: { after: (cleanup: () => void) => void }, prefix: string): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function runProcess(command: string, args: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding): SpawnSyncReturns<string>;
function runProcess(command: string, args: readonly string[],
  options?: SpawnSyncOptionsWithBufferEncoding): SpawnSyncReturns<Buffer>;
function runProcess(command: string, args: readonly string[],
  options: SpawnSyncOptions): SpawnSyncReturns<string | Buffer>;
function runProcess(command: string, args: readonly string[],
  options?: SpawnSyncOptions): SpawnSyncReturns<string | Buffer> {
  return spawnSync(command, args, options);
}

export { tempFolder, runProcess };
