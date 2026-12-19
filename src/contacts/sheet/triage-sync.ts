import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { object, text, requireValue, hash, decodeJSON, isDigest, readPrivateFile, runCLI, flagPairs, errorCode,
  CollectionError } from '../core/lib.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { CHRISTIAN_STATUS_COLUMN, FRIENDSHIP_TAGS_COLUMN, isLegacyChristianStatus, parseChristianStatus,
  parseFriendshipTags } from '../model/sheet-tables.ts';
import { TRIAGE_SYNC_PORT, TRIAGE_SYNC_TOKEN_HEADER, TRIAGE_SYNC_FRAGMENT, TRIAGE_SYNC_MAX_CHANGES,
  TRIAGE_SYNC_COMMAND } from '../model/triage-sync-protocol.ts';
import { planFriendshipTags, friendshipTagReadback } from './friendship-tags.ts';

// Whether the helper may write. `report-only` plans every change against a fresh read and reports it pending; `single-writer`
// also writes the planned cells and reads them back. Google Sheets has no conditional cell write, so a manual edit made in
// the second between the fresh re-read and the write can be overwritten. The owner accepted that window on 2026-12-19:
// every write first records the prior cell values in a private receipt so they can be restored.
export type WriteMode = 'report-only' | 'single-writer';
export const WRITE_MODE: WriteMode = 'single-writer';
export const RECEIPT_FILE = 'triage-sync-receipts.jsonl';

const MAX_CONFIG_BYTES = 64 * 1024, MAX_SHEET_BYTES = 10 * 1024 * 1024, MAX_BODY_BYTES = 1024 * 1024;
const READ_ATTEMPTS = 3, TIMEOUT_MS = 60000;

interface WriteProfile { args: string[]; schemaDigest: string; spreadsheetFlag: string; bodyFlag: string }
interface SyncConfig {
  sheetBytes: Buffer; spreadsheetId: string; selectedTab: string; triageFile: string; receiptFile: string | null;
  range: { qualified: string; columns: number; rows: number };
  cli: { schemaDigest: string; spreadsheetFlag: string; valuesPath: string[]; write: WriteProfile | null };
}
type Execute = (args: string[], limits: { timeoutMs: number; maxBytes: number }) => Buffer;
type Receipt = (entry: Record<string, unknown>) => void;
interface Dependencies {
  execute?: Execute; now?: () => string; sleep?: (ms: number) => Promise<void>; token?: string; port?: number; mode?: WriteMode;
  receipt?: Receipt;
}
type CardState = 'saved' | 'pending' | 'conflict' | 'retry';
interface CardResult { contactId: string; state: CardState; message: string;
  current?: { tags: string[]; christianStatus: boolean; christianStatusNative: boolean } }
interface Change { contactId: string; before: string[]; after: string[]; inheritedAfter?: string[];
  christianStatus?: { before: boolean; after: boolean }; notBusiness?: true }

const flagName = (value: unknown) => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(value);
const pathKey = (key: unknown) => flagName(key) && !['constructor', 'prototype', '__proto__'].includes(key as string);

function executeGwscli(args: string[], limits: { timeoutMs: number; maxBytes: number }): Buffer {
  const result = spawnSync('gwscli', args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    timeout: limits.timeoutMs, maxBuffer: limits.maxBytes, env: { ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' } });
  requireValue(!result.error && result.status === 0 && result.signal === null && result.stderr.length === 0,
    'Official gwscli call failed or reported a prompt or warning.', 'gwscli_failed');
  return result.stdout;
}

function loadConfig(file: string): SyncConfig {
  const value = decodeJSON(readPrivateFile(file, MAX_CONFIG_BYTES, 'Choose a bounded, non-redirected private config.'),
    'Triage sync config');
  object(value, ['schemaVersion', 'dataClass', 'kind', 'sheetFile', 'triageFile', 'range', 'cli'], 'Triage sync config');
  requireValue(value.schemaVersion === 1 && value.dataClass === 'private' && value.kind === 'triage-sync-config',
    'Invalid triage sync config.');
  const sheetBytes = readPrivateFile(text(value.sheetFile, 'saved Sheet snapshot'), MAX_SHEET_BYTES,
    'Choose the bounded, non-redirected Sheet snapshot triage was built from.');
  const sheet = projectPreviewSheet(sheetBytes, 'private').sheet;
  requireValue(/^[a-zA-Z0-9_-]+$/.test(sheet.spreadsheetId), 'Expected an exact spreadsheet ID, not a URL.');
  const triageFile = path.resolve(text(value.triageFile, 'triage page'));
  requireValue(path.basename(triageFile) === 'triage.html' && fs.existsSync(triageFile), 'Choose the built triage.html.');
  const match = /^A1:([A-Z]{1,2})([1-9]\d*)$/.exec(String(value.range));
  requireValue(match !== null, 'Choose an explicit bounded A1 range starting at A1, for example A1:AZ5002.');
  const columns = [...match[1]].reduce((count, char) => count * 26 + char.charCodeAt(0) - 64, 0), rows = Number(match[2]);
  const headers = (decodeJSON(sheetBytes, 'Sheet snapshot').tabs as { title: string; values: unknown[][] }[])
    .find(tab => tab.title === sheet.selectedTab).values[0];
  // Room for the tag and status columns the first plan may add, so readback always sees them.
  requireValue(columns <= 500 && rows >= 2 && rows <= 5002 && columns >= headers.length + 2,
    'The range must cover every header plus two free columns, within 500 columns and 5002 rows.');
  const cli = value.cli;
  object(cli, ['schemaDigest', 'spreadsheetFlag', 'valuesPath', 'write'], 'inspected gwscli profile');
  requireValue(isDigest(cli.schemaDigest) && flagName(cli.spreadsheetFlag) && Array.isArray(cli.valuesPath) &&
    cli.valuesPath.length >= 1 && cli.valuesPath.length <= 4 && cli.valuesPath.every(pathKey),
  'Invalid inspected gwscli read profile.');
  let write: WriteProfile | null = null;
  if (cli.write !== undefined) {
    const w = cli.write;
    object(w, ['args', 'schemaDigest', 'spreadsheetFlag', 'bodyFlag'], 'inspected gwscli write profile');
    requireValue(Array.isArray(w.args) && w.args.length >= 1 && w.args.length <= 4 && w.args.every(flagName) &&
      isDigest(w.schemaDigest) && flagName(w.spreadsheetFlag) && flagName(w.bodyFlag), 'Invalid inspected gwscli write profile.');
    write = { args: w.args, schemaDigest: w.schemaDigest, spreadsheetFlag: w.spreadsheetFlag, bodyFlag: w.bodyFlag };
  }
  return { sheetBytes, spreadsheetId: sheet.spreadsheetId, selectedTab: sheet.selectedTab, triageFile,
    // Beside the private config, which readPrivateFile already keeps outside every Git worktree.
    receiptFile: path.join(path.dirname(path.resolve(file)), RECEIPT_FILE),
    range: { qualified: `'${sheet.selectedTab.replace(/'/g, "''")}'!${value.range}`, columns, rows },
    cli: { schemaDigest: cli.schemaDigest, spreadsheetFlag: cli.spreadsheetFlag, valuesPath: cli.valuesPath, write } };
}

function appendReceipt(file: string): Receipt {
  return entry => {
    requireValue(!fs.existsSync(file) || !fs.lstatSync(file).isSymbolicLink(), 'The receipt file must not be a link.', 'unsafe_output');
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600 });
  };
}

// Validates one browser change set before anything is read: this Sheet and tab only, bounded, distinct Contact IDs.
function changeSet(value: unknown, config: SyncConfig): Change[] {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), 'Expected a triage change set.', 'invalid_changes');
  const v = value as Record<string, unknown>;
  requireValue(v.kind === 'friendship-tag-changes' && [1, 3].includes(v.schemaVersion as number) && v.dataClass === 'private' &&
    v.idColumn === 'Contact ID', 'Expected a private triage change set.', 'invalid_changes');
  requireValue(v.spreadsheetId === config.spreadsheetId && v.selectedTab === config.selectedTab,
    'These changes are for a different Sheet or tab.', 'wrong_target');
  requireValue(Array.isArray(v.changes) && v.changes.length >= 1 && v.changes.length <= TRIAGE_SYNC_MAX_CHANGES,
    `Expected 1-${TRIAGE_SYNC_MAX_CHANGES} changes.`, 'invalid_changes');
  const seen = new Set<string>();
  return v.changes.map((change: unknown) => {
    requireValue(change !== null && typeof change === 'object', 'Invalid change.', 'invalid_changes');
    const c = change as Record<string, unknown>;
    requireValue(Object.keys(c).every(key => ['contactId', 'before', 'after', 'inheritedAfter', 'christianStatus', 'notBusiness'].includes(key)) &&
      typeof c.contactId === 'string' && c.contactId.length > 0 && !seen.has(c.contactId) &&
      Array.isArray(c.before) && Array.isArray(c.after) && (c.notBusiness === undefined || c.notBusiness === true),
    'Invalid change.', 'invalid_changes');
    seen.add(c.contactId);
    const status = c.christianStatus as Record<string, unknown> | undefined;
    requireValue(status === undefined || status !== null && typeof status === 'object' &&
      typeof status.before === 'boolean' && typeof status.after === 'boolean' && status.before !== status.after,
    'Christian status changes must be distinct booleans.', 'invalid_changes');
    return { contactId: c.contactId, before: parseFriendshipTags(c.before), after: parseFriendshipTags(c.after),
      ...(Array.isArray(c.inheritedAfter) ? { inheritedAfter: c.inheritedAfter as string[] } : {}),
      ...(c.notBusiness === true ? { notBusiness: true as const } : {}),
      ...(status ? { christianStatus: { before: status.before as boolean, after: status.after as boolean } } : {}) };
  });
}

const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((tag, index) => tag === b[index]);

// Current explicit tags and status cell for each stable Contact ID in a fresh read; row positions are never reused.
function currentRows(sheetBytes: Buffer, tab: string) {
  const values = (decodeJSON(sheetBytes, 'Sheet snapshot').tabs as { title: string; values: unknown[][] }[])
    .find(entry => entry.title === tab).values;
  const headers = values[0], id = headers.indexOf('Contact ID');
  const tags = headers.indexOf(FRIENDSHIP_TAGS_COLUMN), status = headers.indexOf(CHRISTIAN_STATUS_COLUMN);
  const rows = new Map<string, { tags: string[]; status: unknown }>();
  for (const cells of values.slice(1)) {
    if (typeof cells[id] !== 'string' || cells[id] === '') continue;
    rows.set(cells[id] as string, { tags: tags < 0 ? [] : parseFriendshipTags(cells[tags]),
      status: status < 0 ? '' : cells[status] ?? '' });
  }
  return rows;
}
const currentOf = (row: { tags: string[]; status: unknown }) => ({ tags: row.tags,
  christianStatus: isStatusCell(row.status) ? parseChristianStatus(row.status) : false,
  christianStatusNative: typeof row.status === 'boolean' });
const isStatusCell = (value: unknown) => value === '' || typeof value === 'boolean' || isLegacyChristianStatus(value);

// Only header cells of the two triage columns and their planned cells may ever be written.
function writeData(plan: ReturnType<typeof planFriendshipTags>, tab: string) {
  const prefix = `'${tab.replace(/'/g, "''")}'!`, data: { range: string; values: unknown[][] }[] = [];
  const column = (index: number) => {
    let name = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
    return name;
  };
  const add = (range: string, value: unknown, columnIndex: number, header: boolean) => {
    const match = range.startsWith(prefix) ? /^([A-Z]+)([1-9]\d*)$/.exec(range.slice(prefix.length)) : null;
    requireValue(match !== null && match[1] === column(columnIndex) && (match[2] === '1') === header,
      'A planned write left the triage columns.', 'unsafe_write');
    data.push({ range, values: [[value]] });
  };
  if (plan.updates.length) {
    if (plan.header.expected === '') add(plan.header.range, plan.header.value, plan.columnIndex, true);
    for (const update of plan.updates) add(update.range, update.value, plan.columnIndex, false);
  }
  const status = plan.christianStatus;
  if (status) {
    if (status.header.expected === '') add(status.header.range, status.header.value, status.columnIndex, true);
    for (const update of status.updates) add(update.range, update.value, status.columnIndex, false);
  }
  return data;
}

export function createTriageSync(config: SyncConfig, dependencies: Dependencies = {}) {
  const execute = dependencies.execute ?? executeGwscli, mode = dependencies.mode ?? WRITE_MODE;
  const receipt = dependencies.receipt ?? (config.receiptFile ? appendReceipt(config.receiptFile) : null);
  const sleep = dependencies.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const clock = dependencies.now ?? (() => new Date().toISOString());
  const baseline = decodeJSON(config.sheetBytes, 'Sheet snapshot');
  let last = 0;
  // Readback only confirms status cells from a strictly newer read, so read times never repeat.
  const now = () => { last = Math.max(Date.parse(clock()), last + 1); return new Date(last).toISOString(); };

  function readOnce(): Buffer {
    const raw = execute(['sheets', 'get_values', `--${config.cli.spreadsheetFlag}=${config.spreadsheetId}`,
      `--range=${config.range.qualified}`], { timeoutMs: TIMEOUT_MS, maxBytes: MAX_SHEET_BYTES });
    let values = decodeJSON(raw, 'gwscli output');
    for (const key of config.cli.valuesPath) {
      requireValue(values !== null && typeof values === 'object' && Object.hasOwn(values, key),
        'gwscli output does not match the inspected values path.', 'sheet_response_invalid');
      values = values[key];
    }
    requireValue(Array.isArray(values) && values.length > 0 && values.length < config.range.rows &&
      values.every((row: unknown) => Array.isArray(row) && row.length <= config.range.columns &&
        row.every((cell: unknown) => cell === null || ['string', 'number', 'boolean'].includes(typeof cell))),
    'The Sheet read changed shape or reached the range limit.', 'sheet_response_invalid');
    const workbook = structuredClone(baseline);
    workbook.tabs.find((tab: { title: string }) => tab.title === config.selectedTab).values = values;
    workbook.retrievedAt = now();
    workbook.asOf = null;
    const bytes = Buffer.from(JSON.stringify(workbook));
    projectPreviewSheet(bytes, 'private', workbook.retrievedAt);
    return bytes;
  }
  // Reads are safe to retry; transient Google errors back off before the change set is reported for a later retry.
  async function read(): Promise<Buffer> {
    for (let attempt = 1; ; attempt++) {
      try { return readOnce(); }
      catch (error) {
        if (attempt >= READ_ATTEMPTS || errorCode(error) !== 'gwscli_failed') throw error;
        await sleep(500 * 2 ** attempt);
      }
    }
  }

  function check() {
    const schema = execute(['sheets', 'get_values', '--schema'], { timeoutMs: TIMEOUT_MS, maxBytes: 1024 * 1024 });
    requireValue(hash(schema) === config.cli.schemaDigest, 'Installed gwscli read schema changed; inspect it first.', 'gwscli_schema_changed');
    if (mode === 'single-writer') {
      const write = config.cli.write;
      requireValue(write !== null, 'Writing needs an inspected gwscli write profile in the config.', 'invalid_input');
      requireValue(receipt !== null, 'Writing needs a private receipt file for prior values.', 'invalid_input');
      const writeSchema = execute([...write.args, '--schema'], { timeoutMs: TIMEOUT_MS, maxBytes: 1024 * 1024 });
      requireValue(hash(writeSchema) === write.schemaDigest, 'Installed gwscli write schema changed; inspect it first.',
        'gwscli_schema_changed');
    }
    try { readOnce(); }
    catch (error) {
      throw new CollectionError('gwscli_not_ready', `gwscli is not signed in or cannot read this Sheet (${errorCode(error) ?? 'failed'}).`);
    }
  }

  async function sync(body: unknown): Promise<CardResult[]> {
    const changes = changeSet(body, config);
    let preflight: Buffer;
    try { preflight = await read(); }
    catch { return changes.map(c => ({ contactId: c.contactId, state: 'retry', message: 'The Sheet could not be read; retrying.' })); }
    const rows = currentRows(preflight, config.selectedTab), results = new Map<string, CardResult>(), plannable: Change[] = [];
    const businesses = new Set(projectPreviewSheet(preflight, 'private').contacts.filter(contact => contact.business).map(contact => contact.id));
    const draft = (list: Change[]) => Buffer.from(JSON.stringify({ schemaVersion: list.some(c => c.christianStatus) ? 3 : 1,
      dataClass: 'private', kind: 'friendship-tag-changes', spreadsheetId: config.spreadsheetId, selectedTab: config.selectedTab,
      idColumn: 'Contact ID', sheetInputDigest: hash(preflight), lastEditedAt: null, changes: list }));
    for (const change of changes) {
      const row = rows.get(change.contactId);
      if (!row) {
        results.set(change.contactId, { contactId: change.contactId, state: 'conflict', message: 'This contact is no longer in the Sheet.' });
        continue;
      }
      if (businesses.has(change.contactId) && !change.notBusiness) {
        results.set(change.contactId, { contactId: change.contactId, state: 'conflict',
          message: 'The Sheet now classifies this contact as a business. Rebuild triage before restoring it.' });
        continue;
      }
      // Parts the Sheet already shows (for example after an earlier partial write) are dropped, never rewritten.
      const c: Change = { ...change };
      if (sameTags(row.tags, c.after)) { c.before = c.after; delete c.inheritedAfter; }
      if (c.christianStatus && row.status === c.christianStatus.after) delete c.christianStatus;
      if (sameTags(c.before, c.after) && !c.christianStatus) {
        results.set(c.contactId, { contactId: c.contactId, state: 'saved', message: 'Saved to Sheet.' });
        continue;
      }
      try { planFriendshipTags(draft([c]), preflight); plannable.push(c); }
      catch (error) {
        results.set(c.contactId, { contactId: c.contactId, state: 'conflict', current: currentOf(row), message:
          errorCode(error) === 'friendship_tags_conflict' ? 'The Sheet changed since this draft.' : 'This change cannot be planned.' });
      }
    }
    const done = () => changes.map(c => results.get(c.contactId));
    if (!plannable.length) return done();
    if (mode === 'report-only') {
      for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'pending',
        message: 'Checked against the Sheet; automatic Sheet writes are turned off.' });
      return done();
    }
    const plan = planFriendshipTags(draft(plannable), preflight), planBytes = Buffer.from(JSON.stringify(plan));
    const write = config.cli.write, planDigest = hash(planBytes), data = writeData(plan, config.selectedTab);
    const cells = [...plan.updates, ...(plan.christianStatus?.updates ?? [])].map(update =>
      ({ contactId: update.contactId, range: update.range, prior: update.expected, written: update.value }));
    // Prior values are recorded before the write, so a manual edit lost in the race window can be restored by hand.
    try {
      if (receipt === null) throw new Error('Writing needs a private receipt file for prior values.');
      receipt({ kind: 'triage-sync-write', at: new Date(last).toISOString(), spreadsheetId: config.spreadsheetId,
        selectedTab: config.selectedTab, planDigest, cells });
    } catch {
      for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'retry',
        message: 'The private receipt could not be saved, so nothing was written.' });
      return done();
    }
    try {
      execute([...write.args, `--${write.spreadsheetFlag}=${config.spreadsheetId}`,
        `--${write.bodyFlag}=${JSON.stringify({ valueInputOption: 'RAW', data })}`],
      { timeoutMs: TIMEOUT_MS, maxBytes: MAX_BODY_BYTES });
    } catch (error) {
      if (errorCode(error) === 'unsafe_write') throw error;
    }
    const finish = () => {
      try {
        receipt?.({ kind: 'triage-sync-readback', at: new Date(last).toISOString(), planDigest,
          results: plannable.map(c => ({ contactId: c.contactId, state: results.get(c.contactId)?.state,
            current: results.get(c.contactId)?.current ?? null })) });
      } catch { /* The write receipt already holds every prior value. */ }
      return done();
    };
    let report: ReturnType<typeof friendshipTagReadback>, after: Buffer;
    try {
      after = await read();
      report = friendshipTagReadback(plan, planDigest, after);
    } catch {
      for (const c of plannable) results.set(c.contactId, { contactId: c.contactId, state: 'retry',
        message: 'The write could not be read back; checking again before any further write.' });
      return finish();
    }
    const readRows = currentRows(after, config.selectedTab), states = new Map<string, string[]>();
    for (const entry of [...report.updates, ...(report.christianStatus ?? [])])
      states.set(entry.contactId, [...states.get(entry.contactId) ?? [], entry.state]);
    for (const c of plannable) {
      const list = states.get(c.contactId) ?? [], row = readRows.get(c.contactId);
      results.set(c.contactId, list.includes('conflict') || !row ?
        { contactId: c.contactId, state: 'conflict', message: 'The Sheet changed while saving; the prior value is in the helper receipt.',
          ...(row ? { current: currentOf(row) } : {}) } :
        list.every(state => state === 'applied') ?
          { contactId: c.contactId, state: 'saved', message: 'Saved to Sheet and read back.' } :
          { contactId: c.contactId, state: 'retry', message: 'The Sheet does not show this change yet; retrying.' });
    }
    return finish();
  }

  const token = dependencies.token ?? crypto.randomBytes(32).toString('base64url');
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>) => { const next = queue.then(task, task); queue = next.catch(() => {}); return next; };
  const tokenBytes = Buffer.from(token);
  // Node decodes header values as latin1; compare those exact bytes so no header can make timingSafeEqual throw.
  const validToken = (value: unknown) => {
    if (typeof value !== 'string') return false;
    const bytes = Buffer.from(value, 'latin1');
    return bytes.length === tokenBytes.length && crypto.timingSafeEqual(bytes, tokenBytes);
  };

  function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const port = (server.address() as { port: number }).port;
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', vary: 'Origin',
        'access-control-allow-origin': 'null', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(value));
    };
    // file:// pages send Origin: null. Any web origin, a rebinding host or a missing token is refused before any work.
    if (req.headers.host !== `127.0.0.1:${port}` || req.headers.origin !== 'null') { send(403, { error: 'forbidden' }); return; }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': 'null', 'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers': `content-type, ${TRIAGE_SYNC_TOKEN_HEADER}`, 'access-control-allow-private-network': 'true',
        'access-control-max-age': '600', vary: 'Origin' });
      res.end();
      return;
    }
    if (!validToken(req.headers[TRIAGE_SYNC_TOKEN_HEADER])) { send(401, { error: 'token' }); return; }
    if (req.method === 'GET' && req.url === '/v1/status') {
      send(200, { kind: 'heartbeat-triage-sync', spreadsheetId: config.spreadsheetId, selectedTab: config.selectedTab,
        writes: mode === 'single-writer' });
      return;
    }
    if (req.method !== 'POST' || req.url !== '/v1/changes') { send(404, { error: 'not_found' }); return; }
    if (!String(req.headers['content-type']).startsWith('application/json')) { send(415, { error: 'content_type' }); return; }
    const chunks: Buffer[] = [];
    let size = 0, refused = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES && !refused) { refused = true; send(413, { error: 'too_large' }); req.destroy(); }
      else if (!refused) chunks.push(chunk);
    });
    req.on('end', () => {
      if (refused) return;
      let body: unknown;
      try { body = decodeJSON(Buffer.concat(chunks), 'Triage changes'); }
      catch { send(400, { error: 'invalid_changes' }); return; }
      serial(() => sync(body)).then(results => send(200, { results }), error => {
        const code = errorCode(error);
        send(['invalid_changes', 'wrong_target', 'invalid_input'].includes(code) ? 400 : 500,
          { error: ['invalid_changes', 'wrong_target', 'invalid_input'].includes(code) ? code : 'sync_failed' });
      });
    });
  }
  // No request, however malformed, may stop the helper.
  const server = http.createServer((req, res) => {
    try { handle(req, res); }
    catch {
      if (res.headersSent) res.destroy();
      else { res.writeHead(500, { 'content-type': 'application/json', 'access-control-allow-origin': 'null' }); res.end('{"error":"sync_failed"}'); }
    }
  });

  return {
    token, mode, server, check, sync: (body: unknown) => serial(() => sync(body)),
    listen: () => new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(dependencies.port ?? TRIAGE_SYNC_PORT, '127.0.0.1', () =>
        resolve((server.address() as { port: number }).port));
    }),
    close: () => new Promise<void>(resolve => server.close(() => resolve()))
  };
}

const USAGE = `Usage: ${TRIAGE_SYNC_COMMAND}`;
export function main() {
  return runCLI(async () => {
    const args = process.argv.slice(2);
    requireValue(args.length === 2, USAGE, 'invalid_arguments');
    const { flags } = flagPairs(args, ['--config'], { invalid: USAGE, unknownFlag: USAGE, code: 'invalid_arguments' });
    const config = loadConfig(flags.get('--config'));
    const helper = createTriageSync(config);
    helper.check();
    try { await helper.listen(); }
    catch (error) {
      throw new CollectionError('port_in_use', errorCode(error) === 'EADDRINUSE' ?
        `Port ${TRIAGE_SYNC_PORT} is in use; another triage sync helper may already be running.` : 'The helper could not listen.');
    }
    const link = `${pathToFileURL(config.triageFile).href}#${TRIAGE_SYNC_FRAGMENT}=${helper.token}`;
    process.stdout.write(`Heartbeat triage sync is listening on 127.0.0.1:${TRIAGE_SYNC_PORT} for one Sheet tab.\n` +
      `Open triage from this link so it can save to your Sheet:\n${link}\n` +
      `If the page opens without the key, paste this key into its Sheet sync box: ${helper.token}\n` +
      (helper.mode === 'single-writer' ? 'Tags and Christian status are written to the Sheet and read back automatically. ' +
        `Prior cell values are kept in ${config.receiptFile}.\n` :
        'Sheet writes are turned off: triage checks each change against the Sheet and keeps it as a local draft.\n') +
      'Keep this window open while you triage. Press Ctrl+C to stop.\n');
    await new Promise<void>(resolve => process.once('SIGINT', () => { void helper.close().then(resolve); }));
    return 0;
  }, error => {
    const code = errorCode(error) ?? 'triage_sync_failed';
    process.stderr.write(code === 'gwscli_not_ready' ?
      'Triage sync did not start: gwscli is not signed in or cannot read this Sheet. Sign in with gwscli yourself, then start ' +
      'the helper again. Heartbeat never handles your Google credentials.\n' :
      `Triage sync did not start (${code}): ${error instanceof Error ? error.message : 'unknown error'} Nothing was written.\n`);
    return 1;
  });
}
if (require.main === module) main();

export { loadConfig };
export type { SyncConfig };
