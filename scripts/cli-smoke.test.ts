import { tsx } from './fixtures.ts';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT as root } from '../src/contacts/core/lib.ts';

// Legacy CLIs without a structured argument code report a usage heading or short diagnostic.
const legacyDiagnostics = new Map<string, RegExp>([
  ['contacts:refresh', /^Usage:/],
  ['contacts:portrait-fill', /^Expected input\/output argument pairs\b/],
  ['contacts:sheet-helper', /^Heartbeat Sheet helper: Usage:/],
  ['contacts:rehearse', /^AssertionError \[ERR_ASSERTION\]: Usage: npm run contacts:rehearse\b/],
  ['docs:screenshots', /^Error: Usage: npm run docs:screenshots\b/],
  ['docs:gifs', /^Error: Usage: npm run docs:gifs\b/],
  ['check:private', /^Private boundary check failed: Usage:/],
  ['check:types', /^Usage:/]
]);
const argumentCode = /^(?:\{"status":"failed","code":"(?:invalid_arguments|ERR_PARSE_ARGS_UNKNOWN_OPTION)"\}$|[^:[\]{}]+ (?:\[(?:invalid_arguments|invalid_input|protected_usage)\]|\((?:invalid_arguments|invalid_input)\)))/;

function failureDiagnostic(result: ReturnType<typeof tsx>) {
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.equal(result.stdout, '', 'Invalid arguments must not start work');
  const [diagnostic] = result.stderr.trim().split(/\r?\n/, 1);
  return diagnostic;
}

function assertUsageFailure(name: string, result: ReturnType<typeof tsx>) {
  assert.match(failureDiagnostic(result), legacyDiagnostics.get(name) ?? argumentCode, 'Expected an argument rejection on stderr');
}

const manifest: { scripts: Record<string, string> } =
  JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
for (const [name, command] of Object.entries(manifest.scripts)) {
  const script = command.match(/^node --import tsx ((?:scripts|src)\/[^ ]+\.ts)$/)?.[1];
  if (!script || name.startsWith('test')) continue;
  // This CLI deliberately hides the cause of all failures behind the same diagnostic.
  const genericFailure = name === 'contacts:whatsapp-days';
  const expectation = genericFailure ? 'shows its generic failure diagnostic for invalid arguments'
    : 'rejects invalid arguments without source access';
  test(`${name} spawned CLI ${expectation}`, () => {
    const result = tsx([path.resolve(root, script), '--invalid-synthetic-smoke'], { timeout: 30000 });
    if (genericFailure) {
      assert.match(failureDiagnostic(result), /^WhatsApp dates not saved\b/);
    } else {
      assertUsageFailure(name, result);
    }
  });
}

test('an exit-1 crash is not an argument rejection, even with usage text later in stderr', () => {
  const result = tsx(['-e', 'console.error(new TypeError("synthetic crash")); console.error("Usage: fixture"); process.exitCode = 1;']);
  assert.throws(() => assertUsageFailure('contacts:csv', result), /Expected an argument rejection/);
  assert.throws(() => assertUsageFailure('contacts:refresh', result), /Expected an argument rejection/);
});
