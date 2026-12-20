import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { CollectionError } from '../core/lib.ts';
import { verifyGraphiti } from '../core/renderer-pin.ts';
import { tempFolder } from './fixtures.ts';

test('renderer preflight rejects different installed bytes even when the Graphiti version agrees', t => {
  const folder = tempFolder(t, 'heartbeat-renderer-fixture-');
  const installed = path.join(folder, 'node_modules', 'graphiti');
  const original = path.resolve(path.dirname(require.resolve('graphiti/network-browser-classic.js')), '..');
  fs.cpSync(original, installed, { recursive: true });
  const load = createRequire(path.join(folder, 'build.cjs'));
  const { expectedVersion } = verifyGraphiti(load, 'browser');
  fs.appendFileSync(load.resolve('graphiti/network-browser-classic.js'), '\n/* different renderer bytes */');
  const check = () => verifyGraphiti(load, 'browser');
  const mismatch = (found: string) => (error: unknown) => error instanceof CollectionError &&
    error.code === 'renderer_mismatch' && error.message.includes(`expected ${expectedVersion}`) &&
    error.message.includes(`found ${found}`) && error.message.includes('files do not match');
  assert.throws(check, mismatch(expectedVersion));
  fs.writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ name: 'graphiti', version: '99.0.0' }));
  assert.throws(check, mismatch('99.0.0'));
});
