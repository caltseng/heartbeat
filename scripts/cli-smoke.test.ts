import { tsx } from './fixtures.ts';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT as root } from '../src/contacts/core/lib.ts';

const manifest: { scripts: Record<string, string> } =
  JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
for (const [name, command] of Object.entries(manifest.scripts)) {
  const script = command.match(/^node --import tsx ((?:scripts|src)\/[^ ]+\.ts)$/)?.[1];
  if (!script || name.startsWith('test')) continue;
  test(`${name} spawned CLI rejects invalid arguments without source access`, () => {
    const result = tsx([path.resolve(root, script), '--invalid-synthetic-smoke'], { timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stderr.trim(), 'CLI must explain its failure');
  });
}
