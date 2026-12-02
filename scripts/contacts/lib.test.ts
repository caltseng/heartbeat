import { spawnSync } from 'node:child_process';
import { tempFolder } from './fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJSON, readJSONValue, readJSONWithDigest, openLock, releaseLock,
  persist, persistText, publishText, CollectionError, createGuard, createValidators,
  createError, isError, createCodeGuard, createCodeValidators, instant, canonical, readPrivateFile, decodeJSON } from './lib.ts';
import { ConversionError as TextConversionError } from './text-xml.ts';
import { ConversionError as WhatsAppConversionError } from './whatsapp.ts';

function fixture(t) {
  const folder = tempFolder(t, 'heartbeat-lib-');
  return folder;
}

test('bounded private reads preserve exact bytes and reject oversized or non-file inputs before reading', t => {
  const folder = fixture(t), file = path.join(folder, 'input.bin'), bytes = Buffer.from([0, 255, 13, 10]);
  fs.writeFileSync(file, bytes);
  assert.deepEqual(readPrivateFile(file, bytes.length, 'bounded input'), bytes);
  const read = t.mock.method(fs, 'readFileSync', () => { throw new Error('must not read'); });
  for (const [input, limit] of [[file, bytes.length - 1], [folder, 1024]] as const) {
    assert.throws(() => readPrivateFile(input, limit, 'bounded input'),
      { code: 'invalid_input', message: 'bounded input' });
  }
  assert.equal(read.mock.callCount(), 0);
});

test('bounded private reads retain the Git-worktree boundary and reject redirects', t => {
  const folder = fixture(t), file = path.join(folder, 'input.bin');
  fs.writeFileSync(file, 'data');
  fs.writeFileSync(path.join(folder, '.git'), 'synthetic git marker');
  assert.throws(() => readPrivateFile(file, 4, 'bounded input'), { code: 'unsafe_output' });
  assert.equal(readPrivateFile(file, 4, 'bounded input', 'synthetic').toString(), 'data');
  const realpath = fs.realpathSync;
  t.mock.method(fs, 'realpathSync', input => input === file ? path.join(folder, 'elsewhere.bin') : realpath(input));
  assert.throws(() => readPrivateFile(file, 4, 'redirected input', 'synthetic'),
    { code: 'invalid_input', message: 'redirected input' });
});

test('bounded private reads reject bytes that grew beyond the stat budget', t => {
  const file = path.join(fixture(t), 'input.bin');
  fs.writeFileSync(file, 'data');
  t.mock.method(fs, 'readFileSync', () => Buffer.from('larger'));
  assert.throws(() => readPrivateFile(file, 4, 'bounded input'),
    { code: 'invalid_input', message: 'bounded input' });
});

test('shared validators retain command messages, identifier bounds and canonical timestamp policies', () => {
  const validators = createValidators(createGuard('invalid_curation'), {
    fieldsMessage: label => `Invalid ${label} fields.`,
    identifierMessage: 'Invalid curated identifier.',
    canonicalInstant: true, instantMessage: 'Invalid capture instant.'
  });
  for (const value of [null, [], 'text', { unexpected: true }]) {
    assert.throws(() => validators.object(value, ['allowed'], 'note'),
      { code: 'invalid_curation', message: 'Invalid note fields.' });
  }
  validators.object({ allowed: null }, ['allowed'], 'note');
  assert.equal(validators.text(' original note ', 'note'), ' original note ');
  assert.throws(() => validators.text(' \n', 'note'),
    { code: 'invalid_curation', message: 'note must be nonempty text.' });
  assert.equal(validators.identifier('a' + '1'.repeat(95)), 'a' + '1'.repeat(95));
  for (const value of ['a'.repeat(97), 'A', 'a_b', 'a b', null]) {
    assert.throws(() => validators.identifier(value),
      { code: 'invalid_curation', message: 'Invalid curated identifier.' });
  }
  assert.equal(validators.instant('2026-01-02T03:04:05.000Z'), '2026-01-02T03:04:05.000Z');
  for (const value of ['2026-01-02T03:04:05Z', '2026-01-02T04:04:05.000+01:00', '2026-02-30T00:00:00.000Z', null]) {
    assert.throws(() => validators.instant(value),
      { code: 'invalid_curation', message: 'Invalid capture instant.' });
  }
  assert.equal(instant('2026-01-02T04:04:05+01:00', 'timestamp'), '2026-01-02T03:04:05.000Z');
  assert.throws(() => instant('2026-02-30T00:00:00Z', 'timestamp'), { code: 'invalid_input' });
});

test('code-oriented validators preserve override codes, converter statuses and strict Messenger instants', () => {
  const failure = createError('messenger', code => `Messenger conversion failed [${code}].`);
  const guard = createCodeGuard('invalid_manifest', failure);
  const validators = createCodeValidators(guard, 'invalid_manifest');
  assert.throws(() => validators.object({ extra: true }, [], 'unsupported_layout'),
    { code: 'unsupported_layout', message: 'Messenger conversion failed [unsupported_layout].' });
  for (const value of ['2026-01-02T03:04:05Z', '+010000-01-02T03:04:05.000Z', '2026-02-30T03:04:05.000Z']) {
    assert.throws(() => validators.instant(value), { code: 'invalid_manifest' });
  }
  assert.equal(validators.instant('2026-01-02T03:04:05.000Z'), '2026-01-02T03:04:05.000Z');
  assert.throws(() => guard(false, 'missing_time_evidence', 'requires_setup'),
    { code: 'missing_time_evidence', status: 'requires_setup' });
});

test('one shared error type preserves adapter catch boundaries and retryability', () => {
  const google = createError('google');
  const email = createError('email', code => `Email acquisition failed [${code}].`);
  const error = google('quota_exhausted', 'failed', true);
  assert.ok(error instanceof CollectionError);
  assert.equal(error.retryable, true);
  assert.equal(isError(error, 'google'), true);
  assert.equal(isError(error, 'email'), false);
  assert.equal(isError(new CollectionError('invalid_input'), 'google'), false);
  assert.equal(isError(Object.assign(new Error('external'), { code: 'quota_exhausted' }), 'google'), false);
  assert.equal(email('metadata_incomplete').message, 'Email acquisition failed [metadata_incomplete].');
});

test('calendar, list and local identifier policies retain their distinct contracts', () => {
  const validators = createValidators(createGuard('invalid_review'), { dateMessage: 'Invalid date.' });
  validators.date('2024-02-29');
  for (const value of ['2023-02-29', '2026-02-30', '2026-1-01', null]) {
    assert.throws(() => validators.date(value), { code: 'invalid_review', message: 'Invalid date.' });
  }
  createValidators(createGuard('invalid_prayer'), { nullableDate: true }).date(null);
  assert.deepEqual(validators.list(['a', 'b'], 'people', 2), ['a', 'b']);
  for (const value of [null, ['a'], ['a', 'a']]) {
    assert.throws(() => validators.list(value, 'people', 2),
      { code: 'invalid_review', message: 'people must be an array of distinct values.' });
  }
  const codes = createCodeValidators(createCodeGuard('invalid_manifest', createError('text-xml')), 'invalid_manifest');
  codes.id('local.id', true);
  assert.throws(() => codes.id('local.id'), { code: 'invalid_local_id' });
  assert.deepEqual(codes.list(['same', 'same']), ['same', 'same']);
  assert.deepEqual(codes.list(undefined, true), []);
  assert.throws(() => codes.list(undefined), { code: 'invalid_manifest' });
  assert.deepEqual(canonical({ z: [{ b: 2, a: 1 }], a: null }), { a: null, z: [{ a: 1, b: 2 }] });
  assert.equal(JSON.stringify(canonical({ z: 1, a: 2 })), '{"a":2,"z":1}');
});

test('lock metadata preserves caller clocks and cleans up an initialization failure', t => {
  const folder = fixture(t), lock = path.join(folder, 'metadata.lock');
  const startedAt = '2026-01-02T03:04:05.000Z';
  const fd = openLock(lock, () => new CollectionError('store_locked'), { startedAt, newline: false });
  try {
    const raw = fs.readFileSync(lock, 'utf8');
    const metadata = JSON.parse(raw);
    assert.ok(Number.isSafeInteger(metadata.pid) && metadata.pid > 0);
    assert.equal(metadata.startedAt, startedAt);
    assert.equal(raw.endsWith('\n'), false);
  } finally { releaseLock(lock, fd); }
  const failure = Object.assign(new Error('Synthetic metadata write failure.'), { code: 'EIO' });
  const write = t.mock.method(fs, 'writeFileSync', () => { throw failure; });
  try {
    assert.throws(() => openLock(lock, () => new CollectionError('store_locked'), {}), error => error === failure);
    assert.equal(fs.existsSync(lock), false);
  } finally { write.mock.restore(); }
});

test('exported converter error constructors retain status arguments and converter-specific instance checks', () => {
  for (const [Constructor, other, domain] of [
    [TextConversionError, WhatsAppConversionError, 'text-xml'],
    [WhatsAppConversionError, TextConversionError, 'whatsapp']
  ] as const) {
    for (const status of [undefined, 'requires_setup', 'unsupported']) {
      const error = new Constructor('missing_time_evidence', status);
      assert.equal(error.code, 'missing_time_evidence');
      assert.equal(error.message, 'missing_time_evidence');
      assert.equal(error.status, status ?? 'failed');
      assert.ok(error instanceof CollectionError);
      assert.ok(error instanceof Constructor);
      assert.equal(error instanceof other, false);
      assert.equal(isError(error, domain), true);
    }
    assert.ok(createError(domain)('invalid_utf8') instanceof Constructor);
    assert.equal(new CollectionError('invalid_input') instanceof Constructor, false);
    class SpecificError extends Constructor {}
    class SiblingError extends Constructor {}
    class DerivedError extends SpecificError {}
    const specific = new SpecificError('specific_failure', 'requires_setup');
    const derived = new DerivedError('derived_failure', 'unsupported');
    assert.equal(specific.status, 'requires_setup');
    assert.ok(specific instanceof Constructor);
    assert.ok(specific instanceof SpecificError);
    assert.ok(derived instanceof DerivedError);
    assert.ok(derived instanceof SpecificError);
    assert.ok(derived instanceof Constructor);
    assert.equal(new Constructor('base_failure') instanceof SpecificError, false);
    assert.equal(createError(domain)('base_failure') instanceof SpecificError, false);
    assert.equal(specific instanceof SiblingError, false);
    assert.equal(new SiblingError('sibling_failure') instanceof SpecificError, false);
    assert.equal(derived instanceof SiblingError, false);
  }
});

test('JSON helpers accept one leading BOM without changing byte digests or caller error contracts', t => {
  const file = path.join(fixture(t), 'input.json');
  const bom = String.fromCodePoint(0xfeff);
  const raw = `${bom}{ "synthetic": true }\n`;
  fs.writeFileSync(file, raw);
  const expected = { value: { synthetic: true },
    digest: crypto.createHash('sha256').update(raw).digest('hex') };
  assert.deepEqual(readJSON(file), expected);
  assert.deepEqual(readJSONWithDigest(file), expected);
  assert.deepEqual(readJSONValue(file), expected.value);
  fs.writeFileSync(file, bom + raw);
  assert.throws(() => readJSONValue(file), SyntaxError);
  assert.throws(() => readJSON(file), { code: 'invalid_json' });
  fs.unlinkSync(file);
  assert.throws(() => readJSONValue(file), { code: 'ENOENT' });
  assert.throws(() => readJSON(file), { code: 'input_unreadable' });
  assert.deepEqual(decodeJSON(Buffer.from(raw), 'Input'), expected.value);
  assert.throws(() => decodeJSON(Buffer.from(bom + raw), 'Input'), { code: 'invalid_input', message: 'Input must be valid JSON.' });
  assert.throws(() => decodeJSON(Buffer.from([0xff]), 'Input'), /Input must be valid UTF-8\./);
});

test('lock conflicts keep the existing lock and caller error; other I/O errors propagate', t => {
  const folder = fixture(t), lock = path.join(folder, 'store.lock');
  const conflict = Object.assign(new Error('Synthetic lock conflict.'), { code: 'conversion_locked' });
  const fd = openLock(lock, () => conflict);
  try {
    fs.writeFileSync(fd, 'synthetic owner');
    assert.throws(() => openLock(lock, () => conflict), error => error === conflict);
    releaseLock(lock, undefined);
    assert.equal(fs.readFileSync(lock, 'utf8'), 'synthetic owner');
  } finally { releaseLock(lock, fd); }
  assert.equal(fs.existsSync(lock), false);
  assert.throws(() => openLock(path.join(folder, 'missing', 'store.lock'), () => conflict), { code: 'ENOENT' });
});

test('atomic persistence preserves the snapshot and removes only its own temporary on failure', t => {
  const folder = fixture(t), file = path.join(folder, 'state.json');
  const temporary = `${file}.synthetic.tmp`;
  persist(file, { revision: 1 });
  const before = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(temporary, 'another writer');
  assert.throws(() => persistText(file, '{"revision":2}\n', temporary), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(fs.readFileSync(temporary, 'utf8'), 'another writer');
  fs.unlinkSync(temporary);
  const failure = Object.assign(new Error('Synthetic rename failure.'), { code: 'EIO' });
  const rename = t.mock.method(fs, 'renameSync', () => { throw failure; });
  try {
    assert.throws(() => persistText(file, '{"revision":2}\n', temporary), error => error === failure);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.equal(fs.existsSync(temporary), false);
  } finally { rename.mock.restore(); }
  persist(file, { revision: 2 });
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "revision": 2\n}\n');
});

test('immutable publication never replaces a destination and cleans up after failed publication', t => {
  const folder = fixture(t), file = path.join(folder, 'report.json');
  publishText(file, 'synthetic original\n');
  assert.throws(() => publishText(file, 'replacement\n'), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'synthetic original\n');
  assert.deepEqual(fs.readdirSync(folder), ['report.json']);
});

test('CLI wrapper preserves synchronous and asynchronous status and caller-sanitized failures', () => {
  const library = JSON.stringify(path.join(__dirname, 'lib.ts'));
  for (const [action, expected] of [
    ['() => 0', 0], ['async () => 2', 2],
    ['() => { throw new Error("not for output"); }', 1],
    ['async () => { throw new Error("not for output"); }', 1]
  ]) {
    const result = spawnSync(process.execPath, ['--import', 'tsx', '-e',
      `require(${library}).runCLI(${action}, () => { process.stderr.write('sanitized\\n'); return 1; });`
    ], { encoding: 'utf8' });
    assert.equal(result.status, expected);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, expected === 1 ? 'sanitized\n' : '');
  }
});
