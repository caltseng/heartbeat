import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = path.resolve(__dirname, '..');
const manifest: { scripts: Record<string, string> } =
  JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
for (const [name, command] of Object.entries(manifest.scripts)) {
  const script = command.match(/^node --import tsx (scripts\/[^ ]+\.ts)$/)?.[1];
  if (!script || name.startsWith('test')) continue;
  test(`${name} spawned CLI rejects invalid arguments without source access`, () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', path.resolve(root, script),
      '--invalid-synthetic-smoke'], { encoding: 'utf8', timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stderr.trim(), 'CLI must explain its failure');
  });
}
