import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { browserFixture, tempFolder } from './fixtures.ts';

test('sandboxed synthetic browser startup', t => {
  const browser = process.env.HEARTBEAT_BROWSER;
  assert.ok(browser && fs.statSync(browser, { throwIfNoEntry: false })?.isFile(),
    'Set HEARTBEAT_BROWSER to an installed Chromium executable before running this probe.');
  const dumpDOM = browserFixture(t);
  assert.ok(dumpDOM);
  const harness = path.join(tempFolder(t, 'heartbeat-startup-synthetic-'), 'index.html');
  fs.writeFileSync(harness,
    `<!doctype html><body>before<script>document.body.textContent='synthetic-startup-ok'</script>`);
  const result = dumpDOM(harness);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /<body>synthetic-startup-ok<\/body>/);
});
