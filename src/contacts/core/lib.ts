import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { RecordEntry, StoredRevision, HandoffRecord } from './types.ts';

const SOURCES = ['google-contacts', 'email', 'text-messages', 'messenger', 'whatsapp'];
const CHANNELS: Record<string, string[]> = {
  email: ['email'], 'text-messages': ['sms', 'mms', 'rcs', 'imessage'],
  messenger: ['messenger'], whatsapp: ['whatsapp'], 'google-contacts': []
};
const versions = (entry: RecordEntry): StoredRevision[] => entry.revisions ||
  [{ id: '$initial', supersedes: null, record: entry.record, provenance: entry.provenance }];

export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const PRIVATE = path.join(REPO_ROOT, '.private', 'contacts');
const hash = (value: crypto.BinaryLike): string => crypto.createHash('sha256').update(value).digest('hex');
export const scriptHash = (script: string) => `'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`;
const isDigest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const hashJSON = (value: unknown): string => hash(JSON.stringify(value));
const stripBOM = (value: string): string => value.replace(/^\uFEFF/, '');
// Malformed JSON throws `invalid()` when given; otherwise the SyntaxError propagates.
function parseJSON(value: string, invalid?: () => Error) {
  try { return JSON.parse(stripBOM(value)); }
  catch (error) {
    if (invalid && error instanceof SyntaxError) throw invalid();
    throw error;
  }
}
function strictUTF8(bytes: Buffer, label: string): string {
  const decoded = bytes.toString('utf8');
  requireValue(Buffer.from(decoded, 'utf8').equals(bytes), `${label} must be valid UTF-8.`);
  return decoded;
}
const decodeUTF8 = (bytes: Buffer, label: string): string => stripBOM(strictUTF8(bytes, label));
const decodeJSON = (bytes: Buffer, label: string) =>
  parseJSON(strictUTF8(bytes, label), () => new CollectionError('invalid_input', `${label} must be valid JSON.`));
const hasUnsupportedTextControls = (value: string): boolean => /\r(?!\n)|[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFEFF]/.test(value);

class CollectionError extends Error {
  constructor(public readonly code: string, message = code,
    public readonly status = 'failed', public readonly retryable = false,
    public readonly domain = 'collection') { super(message); }
}
function requireValue(condition: unknown, message: string, code = 'invalid_input'): asserts condition {
  if (!condition) throw new CollectionError(code, message);
}
type Guard = (condition: unknown, message: string, code?: string) => void;
function createGuard(defaultCode: string): Guard {
  return (condition, message, code = defaultCode) => {
    if (!condition) throw new CollectionError(code, message);
  };
}
function createError(domain: string, message: (code: string) => string = code => code) {
  return (code: string, status = 'failed', retryable = false) =>
    new CollectionError(code, message(code), status, retryable, domain);
}
function isError(error: unknown, domain: string): error is CollectionError {
  return error instanceof CollectionError && error.domain === domain;
}
function createConversionError(domain: string) {
  // Keep the exported (code, status) constructors without adding error subclasses.
  return new Proxy(CollectionError, {
    construct(target, [code, status = 'failed'], newTarget) {
      return Reflect.construct(target, [code, code, status, false, domain], newTarget);
    },
    get(target, property, receiver) {
      if (property === Symbol.hasInstance) return function (error: unknown) {
        return isError(error, domain) && Function.prototype[Symbol.hasInstance].call(this, error);
      };
      return Reflect.get(target, property, receiver);
    }
  });
}
function need(condition: unknown, code: string, status = 'failed',
  failure = createError('conversion')): void {
  if (!condition) throw failure(code, status);
}
function createCodeGuard(defaultCode: string, failure: ReturnType<typeof createError>) {
  return (condition: unknown, code = defaultCode, status?: string) => need(condition, code, status, failure);
}
function createCodeValidators(guard: ReturnType<typeof createCodeGuard>, defaultCode: string,
  options: { optionalList?: boolean; dottedIds?: boolean } = {}) {
  return {
    object: (value: unknown, fields: readonly string[], code = defaultCode) => shape(value, fields, guard, code),
    list: <T>(value: T, optional = options.optionalList ?? false) => list(value, undefined, condition => guard(condition), { optional }),
    id: (value: unknown, allowDots = options.dottedIds ?? false) => id(value, guard, allowDots),
    instant: (value: unknown) => instant(value, undefined, (condition) => guard(condition), {
      canonicalInstant: true, fourDigitYear: true
    })
  };
}
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
type ValidationMessage = string | ((label: string) => string);
interface ValidationOptions {
  objectMessage?: ValidationMessage;
  fieldsMessage?: ValidationMessage;
  textMessage?: ValidationMessage;
  identifierMessage?: string;
  instantMessage?: string;
  canonicalInstant?: boolean;
  microseconds?: boolean;
  fourDigitYear?: boolean;
  dateMessage?: string;
  nullableDate?: boolean;
}
const validationMessage = (message: ValidationMessage, label: string): string =>
  typeof message === 'function' ? message(label) : message;
function object<T>(value: T, allowed: readonly string[], label: string,
  guard: Guard = requireValue, options: ValidationOptions = {}): asserts value is T & Record<string, unknown> {
  const valid = value && typeof value === 'object' && !Array.isArray(value);
  const fieldsMessage = validationMessage(options.fieldsMessage ??
    (label => `${label} has unsupported fields; message bodies and credentials are not accepted.`), label);
  guard(valid, options.objectMessage ? validationMessage(options.objectMessage, label) :
    options.fieldsMessage ? fieldsMessage : `${label} must be an object.`);
  guard(Object.keys(value).every(key => allowed.includes(key)), fieldsMessage);
}
function text(value: unknown, label: string, guard: Guard = requireValue,
  message: ValidationMessage = label => `${label} must be nonempty text.`): string {
  guard(isText(value), validationMessage(message, label));
  return value as string;
}
function identifier(value: unknown, guard: Guard, message: string): string {
  guard(typeof value === 'string' && /^[a-z][a-z0-9-]{0,95}$/.test(value), message);
  return value as string;
}
function sourceIdentifier(record: HandoffRecord, fields: string[], label: string): void {
  object(record, ['id', 'idKind', 'revision', ...fields], label);
  text(record.id, `${label}.id`);
  requireValue(['provider', 'local'].includes(record.idKind), `${label}.idKind must distinguish provider and local IDs.`);
}
function shape(value: unknown, fields: readonly string[], guard: (condition: unknown, code: string) => void = need,
  code = 'invalid_manifest'): void {
  object(value, fields, undefined, condition => guard(condition, code));
}
function createValidators(guard: Guard, options: ValidationOptions = {}) {
  return {
    object: (value: unknown, fields: readonly string[], label?: string) => object(value, fields, label, guard, options),
    text: (value: unknown, label?: string) => text(value, label, guard, options.textMessage),
    identifier: (value: unknown) => identifier(value, guard, options.identifierMessage ?? 'Invalid identifier.'),
    instant: (value: unknown, label?: string) => instant(value, label, guard, options),
    date: (value: unknown) => date(value, guard, options),
    list: <T>(value: T, label: string, minimum = 0) => list(value, label, guard, { minimum, distinct: true })
  };
}
function list<T>(value: T, label: string, guard: Guard, options: {
  optional?: boolean; minimum?: number; distinct?: boolean;
} = {}): T extends unknown[] ? T : unknown[] {
  guard((options.optional && value === undefined) || (Array.isArray(value) &&
    value.length >= (options.minimum ?? 0) && (!options.distinct || new Set(value).size === value.length)),
  `${label} must be an array of distinct values.`);
  return (value === undefined ? [] : value) as T extends unknown[] ? T : unknown[];
}
function id(value: unknown, guard: ReturnType<typeof createCodeGuard>, allowDots: boolean): void {
  guard(typeof value === 'string' && (allowDots ? /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/ :
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/).test(value), 'invalid_local_id');
}
function date(value: unknown, guard: Guard, options: ValidationOptions): void {
  guard((options.nullableDate && value === null) || (typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value), options.dateMessage ?? 'Expected a real YYYY-MM-DD date.');
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, entry]) => [key, canonical(entry)]));
  return value;
}
function array(value: unknown, label: string) {
  requireValue(Array.isArray(value), `${label} must be an array.`);
  return value;
}
function instant(value: unknown, label: string, guard: Guard = requireValue, options: ValidationOptions = {}): string {
  if (options.canonicalInstant) {
    guard(typeof value === 'string' && (!options.fourDigitYear || /^\d{4}-/.test(value)) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value, options.instantMessage);
    return value as string;
  }
  const pattern = options.microseconds ? /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/ :
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/;
  guard(typeof value === 'string' && pattern.test(value) &&
    Number.isFinite(Date.parse(value)), `${label} must be an ISO timestamp with an offset.`);
  const timestamp = value as string, date = timestamp.slice(0, 10);
  guard(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date, `${label} has an invalid calendar date.`);
  const utc = new Date(timestamp).toISOString(), fraction = /\.(\d{4,6})(?=Z|[+-])/.exec(timestamp);
  return fraction ? `${utc.slice(0, -1)}${fraction[1].slice(3).padEnd(3, '0')}Z` : utc;
}
function parseEmailSentTime(value: unknown, retrievedAt: string): string | null {
  const match = typeof value === 'string' &&
    /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), )?(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-]\d{4}|GMT|UT)$/.exec(value);
  if (!match) return null;
  const [, day, month, year, hour, minute, second, zone] = match;
  const monthIndex = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(month);
  const local = new Date(Date.UTC(+year, monthIndex, +day, +hour, +minute, +second));
  if (+year < 1900 || local.getUTCFullYear() !== +year || local.getUTCMonth() !== monthIndex ||
    local.getUTCDate() !== +day || +hour >= 24 || +minute >= 60 || +second >= 60 || zone === '-0000') return null;
  const hours = zone === 'GMT' || zone === 'UT' ? 0 : +zone.slice(1, 3);
  const minutes = zone === 'GMT' || zone === 'UT' ? 0 : +zone.slice(3, 5);
  if (hours >= 24 || minutes >= 60) return null;
  const offset = (hours * 60 + minutes) * (zone[0] === '-' ? -1 : 1);
  const timestamp = new Date(local.getTime() - offset * 60000).toISOString();
  return timestamp <= retrievedAt ? timestamp : null;
}
function readJSONValue(file: fs.PathOrFileDescriptor) {
  return parseJSON(fs.readFileSync(file, 'utf8'));
}
function readJSONWithDigest(file: fs.PathOrFileDescriptor) {
  const raw = fs.readFileSync(file, 'utf8');
  return { value: parseJSON(raw), digest: hash(raw) };
}
function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}
function readJSON(file: fs.PathOrFileDescriptor) {
  let data;
  try { data = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (['ENOENT', 'EACCES', 'EISDIR'].includes(errorCode(error) ?? '')) throw new CollectionError('input_unreadable', 'A requested JSON input cannot be read.');
    throw error;
  }
  return { value: parseJSON(data, () => new CollectionError('invalid_json', 'A requested input is not valid JSON.')), digest: hash(data) };
}
function within(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}
function realLocation(file: string): string {
  if (fs.existsSync(file)) return fs.realpathSync(file);
  const parent = path.dirname(file);
  requireValue(parent !== file, 'Cannot resolve output location.');
  return path.join(realLocation(parent), path.basename(file));
}
function outputLocation(value: unknown): string {
  const target = path.resolve(text(value, 'output'));
  const resolved = realLocation(target);
  const root = fs.realpathSync(REPO_ROOT);
  const privateRoot = path.join(root, '.private', 'contacts');
  requireValue(!within(root, resolved) || (within(privateRoot, resolved) && within(PRIVATE, target)),
    'Output inside this checkout is allowed only under .private\\contacts, never in website or tracked data folders.', 'unsafe_output');
  requireValue(target === resolved || !within(root, resolved), 'Private output must not use a redirected directory.', 'unsafe_output');
  return target;
}
function manualOutputLocation(output: string, dataClass: string): string {
  const folder = outputLocation(output);
  requireValue(fs.statSync(folder).isDirectory() && fs.realpathSync(folder) === folder, 'Choose an existing, non-redirected output directory.', 'unsafe_output');
  if (dataClass === 'private') {
    requireValue(!folder.startsWith('\\\\'), 'Private output must be on this computer.', 'unsafe_output');
    for (let ancestor = folder; ; ancestor = path.dirname(ancestor)) {
      requireValue(!fs.existsSync(path.join(ancestor, '.git')), 'Private output must be outside every Git worktree.', 'unsafe_output');
      if (path.dirname(ancestor) === ancestor) break;
    }
    requireValue(!within(REPO_ROOT, folder), 'Private output must be outside the checkout.', 'unsafe_output');
  }
  return folder;
}
function readPrivateFile(file: string, maxBytes: number, message: string, dataClass = 'private'): Buffer {
  const resolved = path.resolve(file);
  if (dataClass === 'private') manualOutputLocation(path.dirname(resolved), 'private');
  requireValue(fs.realpathSync(resolved) === resolved, message);
  const stat = fs.statSync(resolved);
  requireValue(stat.isFile() && stat.size <= maxBytes, message);
  const bytes = fs.readFileSync(resolved);
  requireValue(bytes.length <= maxBytes, message);
  return bytes;
}
// Bounded private JSON with its exact bytes and digest. Defaults are the saved observation metadata limits.
function readPrivateJSON(file: string, dataClass: string, label = 'Saved observations', maxBytes = 10 * 1024 * 1024,
  message = 'Choose a bounded saved observation input.') {
  const originalBytes = readPrivateFile(file, maxBytes, message, dataClass);
  return { value: decodeJSON(originalBytes, label), originalBytes, inputDigest: hash(originalBytes) };
}
const escape = (value: unknown) => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[char]);
const jsonForHtml = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
function openLock(lock: fs.PathLike, lockedError: () => Error,
  metadata?: { startedAt?: string; newline?: boolean }): number {
  let fd: number;
  try { fd = fs.openSync(lock, 'wx', 0o600); }
  catch (error) {
    if (errorCode(error) === 'EEXIST') throw lockedError();
    throw error;
  }
  try {
    if (metadata) fs.writeFileSync(fd, JSON.stringify({
      pid: process.pid, startedAt: metadata.startedAt ?? new Date().toISOString()
    }) + (metadata.newline === false ? '' : '\n'));
    return fd;
  } catch (error) {
    releaseLock(lock, fd);
    throw error;
  }
}
function releaseLock(lock: fs.PathLike, fd: number | undefined): void {
  if (fd !== undefined) { fs.closeSync(fd); fs.unlinkSync(lock); }
}
function writeExclusive(file: fs.PathLike, contents: string): void {
  const fd = fs.openSync(file, 'wx', 0o600);
  writeAndClose(fd, contents);
}
function writeAndClose(fd: number, contents: string): void {
  try { fs.writeFileSync(fd, contents); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
}
function writeTemporary(file: string, contents: string, temporary: string, commit: (from: string, to: string) => void): void {
  // Open before the cleanup scope: a collision belongs to another writer.
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    writeAndClose(fd, contents);
    commit(temporary, file);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function persistText(file: string, contents: string, temporary = `${file}.${process.pid}.tmp`): void {
  writeTemporary(file, contents, temporary, fs.renameSync);
}
function persist(file: string, state: unknown): void {
  persistText(file, JSON.stringify(state, null, 2) + '\n');
}
function publish(file: string, state: unknown): void {
  publishText(file, JSON.stringify(state, null, 2) + '\n');
}
function publishText(file: string, contents: string): void {
  const temporary = `${file.replace(/\.json$/i, '')}.${crypto.randomUUID()}.tmp`;
  // A hard link publishes atomically without replacing an existing file or symlink.
  writeTemporary(file, contents, temporary, fs.linkSync);
}
interface RevisionedState {
  schemaVersion: number;
  dataClass: string;
  revision: number;
  history: { revision: number; [field: string]: unknown }[];
}
function revisionedStore<T extends object, R>(options: {
  output: string; name: string; inspect: boolean; initial: T;
  snapshot?: T & RevisionedState;
  request: { expectedRevision?: number }; guard: Guard;
  shape: (state: T & RevisionedState) => void;
  lockedMessage: string; unsafeMessage: string; storedMessage: string; revisionMessage: string;
}, action: (state: T & RevisionedState, update: (change: () => object | null) => void, file: string) => R): R {
  const { output, name, inspect, initial, request, guard } = options;
  guard(options.snapshot === undefined || inspect, 'A frozen store snapshot is only supported for inspection.');
  const file = path.join(output, `${name}.json`), lock = path.join(output, `${name}.lock`);
  let fd: number | undefined, updated = false;
  if (!inspect) {
    fs.mkdirSync(output, { recursive: true, mode: 0o700 });
    fd = openLock(lock, () => new CollectionError('store_locked', options.lockedMessage), {});
  }
  try {
    guard(!fs.existsSync(file) || !fs.lstatSync(file).isSymbolicLink(), options.unsafeMessage, 'unsafe_output');
    const state: T & RevisionedState = options.snapshot ?? (fs.existsSync(file) ? readJSONValue(file) :
      { schemaVersion: 1, dataClass: 'synthetic', revision: 0, ...initial, history: [] });
    options.shape(state);
    guard(state.schemaVersion === 1 && state.dataClass === 'synthetic' && Number.isSafeInteger(state.revision) &&
      state.revision >= 0 && Array.isArray(state.history) && state.history.length === state.revision, options.storedMessage);
    const result = action(state, change => {
      guard(!inspect && !updated, 'A store update requires one writable transaction.');
      guard(request.expectedRevision === state.revision, options.revisionMessage, 'revision_conflict');
      const history = change();
      if (history === null) return;
      state.revision++;
      state.history.push({ revision: state.revision, ...history });
      updated = true;
    }, file);
    if (updated) persist(file, state);
    return result;
  } finally { releaseLock(lock, fd); }
}
function publishImmutable(file: string, state: unknown, conflict: () => Error): void {
  const contents = JSON.stringify(state, null, 2) + '\n';
  try {
    writeTemporary(file, contents, `${file}.${crypto.randomUUID()}.tmp`, fs.linkSync);
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
    if (fs.lstatSync(file).isSymbolicLink() || fs.readFileSync(file, 'utf8') !== contents) throw conflict();
  }
}
function persistGuarded(file: string, state: unknown, unsafe: () => Error): void {
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw unsafe();
  persist(file, state);
}
async function runCLI(action: () => number | Promise<number>,
  onError: (error: Error & { code?: string; status?: string }) => number | void | { status: string }): Promise<void> {
  try { process.exitCode = await action(); }
  catch (error) {
    const result = onError(error);
    process.exitCode = typeof result === 'number' ? result : result && result.status !== 'failed' ? 2 : 1;
  }
}
type CLIError = Error & { code?: string; status?: string };
interface RequestCLI<R extends { exitCode: number }> {
  usage: string;
  commands?: readonly string[];
  code?: string;
  invalid?: () => Error;
  action: (file: string, folder: string, command: string) => R | Promise<R>;
  print?: (result: R) => string;
  label?: string;
  onError?: (error: CLIError) => number;
  run?: (action: () => number | Promise<number>) => Promise<void>;
}
// Shared `<--command> <request.json>` CLI: resolves the request folder and prints the result.
function requestCLI<R extends { exitCode: number }>(options: RequestCLI<R>): Promise<void> {
  const finish = (result: R) => {
    process.stdout.write(options.print ? options.print(result) : JSON.stringify(result, null, 2) + '\n');
    return result.exitCode;
  };
  const action = () => {
    const args = process.argv.slice(2);
    if (!(args.length === 2 && (options.commands ?? ['--request']).includes(args[0]))) {
      throw options.invalid?.() ?? new CollectionError(options.code ?? 'invalid_arguments', options.usage);
    }
    const file = path.resolve(args[1]);
    const result = options.action(file, path.dirname(file), args[0]);
    return result instanceof Promise ? result.then(finish) : finish(result);
  };
  return options.run ? options.run(action) : runCLI(action, options.onError ?? (error => {
    process.stderr.write(`${options.label} failed [${error.code || 'unexpected_error'}]: ${error.message}\n`);
    return 1;
  }));
}
// Parses `--flag value` pairs; repeatable flags collect every value instead of rejecting repeats.
function flagPairs(args: readonly string[], allowed: readonly string[], options: {
  repeatable?: readonly string[]; invalid?: string; unknownFlag?: string; pairs?: string; code?: string;
} = {}) {
  const flags = new Map<string, string>(), lists = new Map<string, string[]>();
  for (const flag of options.repeatable ?? []) lists.set(flag, []);
  requireValue(args.length % 2 === 0, options.pairs ?? 'Expected flag/value pairs.', options.code);
  const invalid = options.invalid ?? 'Invalid arguments.';
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], known = allowed.includes(flag);
    requireValue(known && !flags.has(flag), known ? invalid : options.unknownFlag ?? invalid, options.code);
    if (lists.has(flag)) lists.get(flag).push(args[i + 1]);
    else flags.set(flag, args[i + 1]);
  }
  return { flags, lists };
}

export {
  manualOutputLocation, readPrivateFile, readPrivateJSON, escape, jsonForHtml, PNG_SIGNATURE,
  hash, hashJSON, isDigest, canonical, stripBOM, parseJSON, decodeUTF8, decodeJSON, hasUnsupportedTextControls, errorCode,
  CollectionError, requireValue, createGuard, createError, createConversionError, isError, need, shape, isText,
  createCodeGuard, createCodeValidators,
  createValidators, object, text, identifier, sourceIdentifier, array, instant, parseEmailSentTime, SOURCES, CHANNELS, versions,
  readJSONValue, readJSONWithDigest, readJSON, within, outputLocation,
  openLock, releaseLock, writeExclusive, persistText, persist, publish, publishText,
  publishImmutable, persistGuarded, revisionedStore, runCLI, requestCLI, flagPairs
};
