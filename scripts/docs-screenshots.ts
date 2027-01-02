// Rebuilds the README screenshots (Home, Connections, People, Quick tag, Review links and Sources
// at 1440x900 plus Home at 390x844, all at 2x) from a wholly fictional fixture: `contacts:csv`'s
// preview pipeline writes fixture pages to a temporary folder for capture with a throwaway headless browser
// profile (no browser chrome, no owner data). Usage:
//   npm run docs:screenshots -- [--output docs/assets/screenshots]
//   npm run docs:screenshots -- --connections-polish --output <directory>
//   npm run docs:screenshots -- --workspace-polish --output <directory>
//   npm run docs:screenshots -- --sources-review-polish --output <directory>
//   npm run docs:screenshots -- --quick-tag-polish --output <directory>
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { hash, REPO_ROOT } from '../src/contacts/core/lib.ts';
import { resolvePeriod } from '../src/contacts/core/period.ts';
import { projectGoogleCSV } from '../src/contacts/model/contact-data.ts';
import { loadContactImport } from '../src/contacts/model/contact-import.ts';
import type { MuseRecency } from '../src/contacts/links/messages-observations.ts';
import type { GraphRecency } from '../src/contacts/links/native-meta-inputs.ts';
import { connectionModel } from '../src/contacts/model/connection-graph.ts';
import { projectPreviewSheet, sheetAliasRevision } from '../src/contacts/model/preview-sheet.ts';
import { HOUSEHOLDS_TAB } from '../src/contacts/model/sheet-tables.ts';
import type { FreshnessSource } from '../src/contacts/model/source-coverage.ts';
import { buildCoverageLedger } from '../src/contacts/preview/coverage-ledger.ts';
import { EDIT_STORE_IMPORT_PATH, EDIT_STORE_IMPORT_VERSION, EDIT_STORE_PATH, HELPER_OPEN_COMMAND, TRIAGE_SYNC_DEBOUNCE_MS, TRIAGE_SYNC_KEY,
  TRIAGE_SYNC_ORIGIN } from '../src/contacts/model/triage-sync-protocol.ts';
import { renderLinkPeoplePage, renderTriagePage, renderWorkspace, workspaceActivity } from '../src/contacts/preview/contact-dashboard.ts';
import { prepareContactPreview } from '../src/contacts/preview/contact-csv.ts';
import { withFaithData, withHelperUI } from '../src/contacts/preview/helper-ui.ts';
import { exactLinkBatch, linkReviewItems, packLinkPeopleData, pendingLinkSuggestions, rejectionMatches, unpackLinkPeopleData,
  type AutoJoinSummary, type LinkChoice, type LinkPeopleData } from '../src/contacts/preview/link-people-data.ts';
import { nameMatchReasonText } from '../src/contacts/core/name-variants.ts';
import { readWhatsAppBatches } from '../src/contacts/sources/whatsapp-metadata.ts';
import { renderStoreDashboard } from '../src/contacts/preview/store-dashboard.ts';
import type { DashboardProjection } from '../src/contacts/store/dashboard-summary.ts';
import { findBrowser, stopWindowsProfileProcesses } from './fixtures.ts';

// The CLI reads owner handoffs, so the fixture uses the private class; every value is invented.
const DATA_CLASS = 'private';
const RETRIEVED = '2026-12-01T18:00:00.000Z';
const fixtureClock = (instant: string) => `{
  const NativeDate = Date;
  Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [${JSON.stringify(instant)}])); }
  };
}`;
export const fictionalReachOutClock = fixtureClock('2026-12-31T18:00:00.000Z');
const PERIOD = { start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z' };
const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
  'Source CSV rows', 'Household (review)', 'friendship_tags'];
type Person = [id: string, name: string, email: string, phone: string, household: string, tags: string[]];
const PEOPLE: Person[] = [
  ['c-maya', 'Maya Rivera', 'maya.rivera@example.com', '+12025550101', 'hh-rivera', ['Maple Street']],
  ['c-daniel', 'Daniel Rivera', 'daniel.rivera@example.com', '+12025550102', 'hh-rivera', []],
  ['c-priya', 'Priya Natarajan', 'priya@example.com', '+12025550103', '', ['Westfield Class of 2015']],
  ['c-tomas', 'Tomas Lindqvist', 'tomas@example.org', '+12025550104', '', []],
  ['c-amara', 'Amara Okafor', 'amara.okafor@example.com', '+12025550105', 'hh-okafor', []],
  ['c-chidi', 'Chidi Okafor', '', '+12025550106', 'hh-okafor', []],
  ['c-jun', 'Jun Park', 'jun.park@example.net', '+12025550107', '', []],
  ['c-elena', 'Elena Petrova', 'elena@example.com', '', '', ['Book club']],
  ['c-sam', 'Sam Whitaker', 'sam@example.org', '+12025550109', '', []],
  ['c-noor', 'Noor Haddad', 'noor@example.com', '+12025550110', '', []],
  ['c-grace', 'Grace Liu', 'grace.liu@example.com', '', '', []],
  ['c-owen', 'Owen Brooks', '', '+12025550112', '', []],
  ['c-lucia', 'Lucia Moreno', 'lucia@example.net', '', '', []],
  ['c-ben', 'Ben Adeyemi', 'ben@example.com', '+12025550114', '', []]
];
const json = (value: unknown) => JSON.stringify(value);

function sheet(people = PEOPLE) {
  const rows = people.map(([id, name, email, phone, household, tags], index) => [id, name, '[]',
    json(email ? [{ label: 'Home', value: email }] : []), json(phone ? [{ label: 'Mobile', value: phone }] : []), '[]',
    json([index + 2]), household, tags.length ? json(tags) : '']);
  return { schemaVersion: 1, dataClass: DATA_CLASS, kind: 'google-sheets-contacts', spreadsheetId: 'example-sheet',
    selectedTab: 'Contacts', retrievedAt: RETRIEVED, asOf: null as string | null, tabs: [{ title: 'Contacts', sheetId: 0, values: [HEADERS, ...rows] },
      { title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['hh-rivera', 'Rivera household'],
        ['hh-okafor', 'Okafor household']] }] };
}

const catalogue = { schemaVersion: 1, dataClass: DATA_CLASS, kind: 'friendship-tag-catalogue',
  tags: ['Maple Street', 'Neighbors', 'Westfield Class of 2015', 'Westfield University', 'Riverside Choir', 'Choir',
    'Book club', 'Climbing gym', 'Acme Labs', 'Work'],
  relationships: [{ child: 'Maple Street', parent: 'Neighbors' }, { child: 'Westfield Class of 2015', parent: 'Westfield University' },
    { child: 'Riverside Choir', parent: 'Choir' }, { child: 'Acme Labs', parent: 'Work' }] };

function proposals(sheetBytes: Buffer) {
  const snapshot = projectPreviewSheet(sheetBytes, DATA_CLASS, RETRIEVED);
  return { schemaVersion: 1, dataClass: DATA_CLASS, kind: 'friendship-tag-proposals', spreadsheetId: snapshot.sheet.spreadsheetId,
    selectedTab: snapshot.sheet.selectedTab, idColumn: 'Contact ID', sheetIdentityFingerprint: snapshot.sheet.identityFingerprint,
    proposals: [
      { contactId: 'c-tomas', currentTags: [] as string[], proposedTags: ['Climbing gym'], reason: 'Owner note: met at the Tuesday bouldering night' },
      { contactId: 'c-jun', currentTags: [] as string[], proposedTags: ['Acme Labs'], reason: 'Owner note: same team at Acme Labs' }] };
}

// Saved one-to-one text metadata only (no bodies), dated by inferred day.
const TEXTS: [thread: string, phone: string | null, days: number[]][] = [
  ['t-maya', '+12025550101', [2, 3, 3, 5, 9, 12, 14, 18, 21, 22, 26, 28, 29]],
  ['t-priya', '+12025550103', [4, 11, 19, 27, 28]],
  ['t-amara', '+12025550105', [6, 13, 20, 25, 27, 29]],
  ['t-jun', '+12025550107', [8, 15, 23]],
  ['t-tomas', '+12025550104', [1, 10, 24]],
  ['t-sam', '+12025550109', [16, 17]],
  ['t-noor', '+12025550110', [7]],
  ['t-owen', '+12025550112', [3, 30]],
  ['t-group', null, [5, 12, 19, 26]]
];

function messages() {
  const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}`;
  const rows = TEXTS.flatMap(([thread, , days]) => days.map((d, index) => {
    const date = day(d), next = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString();
    return { messageUiId: `${thread}-m${index}`, threadUiId: thread, coreUiIdMatches: true, isOutgoing: index % 2 === 0, isRcs: null as boolean | null,
      inferredLocalDate: date, dateBasis: 'Example day divider', temporalPrecision: 'day', yearIndependentlyVerified: false,
      possibleInstantRange: { startInclusive: `${date}T00:00:00Z`, endExclusive: next }, requestedWindowMembership: 'inferred-inside' };
  }));
  const direct = TEXTS.filter(([, phone]) => phone);
  const group = TEXTS.filter(([, phone]) => !phone).map(([thread]) => thread);
  const page = { cursor: null as string | null, nextCursor: null as string | null, retrievedAt: RETRIEVED,
    threads: TEXTS.map(([thread, phone]) => ({ id: thread, idKind: 'provider', kind: phone ? 'direct' : 'group' })),
    identities: [{ id: 'owner', idKind: 'local', isSelf: true }, ...direct.map(([thread, phone]) =>
      ({ id: `${thread}-peer`, idKind: 'local', isSelf: false, addresses: [{ type: 'phone', value: phone }] }))],
    memberships: [...direct.flatMap(([thread]) => [{ threadId: thread, identityId: 'owner' }, { threadId: thread, identityId: `${thread}-peer` }]),
      ...group.flatMap(thread => ['owner', 't-amara-peer', 't-jun-peer', 't-tomas-peer'].map(identityId => ({ threadId: thread, identityId })))],
    events: [] as unknown[] };
  const source = { source: 'text-messages', account: 'example-messages', connector: 'example-ui',
    fields: ['threads.id', 'threads.idKind', 'threads.kind', 'identities.id', 'identities.idKind', 'identities.isSelf',
      'identities.addresses', 'memberships.threadId', 'memberships.identityId'], status: 'partial', operation: 'example.metadata',
    responseRefs: ['example-metadata.json'], retrievedAt: RETRIEVED, gaps: ['Only conversations visible in the example capture'],
    handoff: { schemaVersion: 1, dataClass: DATA_CLASS, source: 'text-messages', account: 'example-messages', connector: 'example-ui',
      coverage: { ...PERIOD, completeness: 'partial', basis: 'Example bounded capture' }, pages: [page] } };
  return { schemaVersion: 1, dataClass: DATA_CLASS, kind: 'bounded-ui-metadata-observations',
    manualRun: { schemaVersion: 1, dataClass: DATA_CLASS, period: { preset: 'custom', timeZone: 'UTC', ...PERIOD, asOf: PERIOD.end },
      sources: [source] },
    observedUiMetadata: { account: source.account, messages: rows, dateEvidence: [] as unknown[],
      groupThreads: group.map(threadUiId => ({ threadUiId, groupName: 'Riverside Trail Club' })) } };
}

const gmail = { dataClass: DATA_CLASS, source: 'email', account: 'owner@example.com', retrievedAt: '2026-11-27T15:30:00.000Z', asOf: PERIOD.end,
  coverage: { ...PERIOD, completeness: 'partial', basis: 'Example sent-mail capture' },
  observations: [...[['elena@example.com', 4], ['grace.liu@example.com', 9], ['lucia@example.net', 15], ['priya@example.com', 22],
    ['elena@example.com', 25]].map(([to, d]) => ({ timestamp: `2026-11-${String(d).padStart(2, '0')}T16:00:00Z`, direction: 'sent',
    from: 'owner@example.com', to: [to], cc: [] as string[] })),
  { timestamp: '2026-11-23T16:00:00Z', direction: 'sent', from: 'owner@example.com', to: ['elena+books@example.com'], cc: [] as string[],
    headerNames: [{ address: 'elena+books@example.com', name: 'Elena Petrova' }] }] };

const BROWSER_TIMEOUT = 10_000;
// A navigation that keeps responding still has to finish within this backstop.
const LOAD_LIMIT = 60_000;
const LOAD_PROGRESS_CHECK = 2_000;
type Reply = { targetId?: string; sessionId?: string; loaderId?: string; errorText?: string; identifier?: string;
  data?: string; exceptionDetails?: unknown; result?: { value: unknown }; root?: { nodeId: number }; nodeId?: number;
  currentIndex?: number; entries?: { id: number; url: string }[]; frameTree?: { frame: { url: string } };
  targetInfos?: { targetId: string; openerId?: string }[] };
type Message = { id?: number; sessionId?: string; method?: string; result?: Reply; error?: unknown;
  params?: { loaderId: string; name: string } };

// Minimal DevTools protocol client over --remote-debugging-pipe (no network port, no extra dependency).
export class Browser {
  private next = 1;
  private pending = new Map<number | string, { resolve: (value: Reply) => void; reject: (error: Error) => void }>();
  private loaded = new Set<string>();
  private disconnected?: Error;
  private buffer = '';
  constructor(private child: ChildProcess) {
    const input = child.stdio[4];
    const output = child.stdio[3];
    child.on('error', error => this.disconnect(error));
    child.once('exit', (code, signal) => this.disconnect(new Error(`Browser exited (${signal ?? `code ${code}`})`)));
    for (const pipe of [input, output]) {
      pipe.on('error', error => this.disconnect(error));
      pipe.once('close', () => this.disconnect(new Error('Browser debugging pipe closed')));
    }
    (input as NodeJS.ReadableStream).setEncoding('utf8');
    input.on('data', (chunk: string) => {
      this.buffer += chunk;
      for (let end; (end = this.buffer.indexOf('\0')) >= 0;) {
        let message: Message;
        try {
          message = JSON.parse(this.buffer.slice(0, end));
        } catch (error) {
          this.disconnect(new Error('Invalid browser debugging response', { cause: error }));
          return;
        }
        this.buffer = this.buffer.slice(end + 1);
        if (message.method === 'Page.lifecycleEvent' && message.params?.name === 'load') {
          const key = `${message.sessionId}:${message.params.loaderId}`;
          const waiter = this.pending.get(key);
          if (waiter) waiter.resolve(undefined);
          else this.loaded.add(key);
          continue;
        }
        const waiter = this.pending.get(message.id);
        if (waiter) {
          if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
          else waiter.resolve(message.result);
        }
      }
    });
  }
  private disconnect(error: Error) {
    this.disconnected ??= error;
    for (const waiter of this.pending.values()) waiter.reject(this.disconnected);
  }
  private wait(key: number | string, step: string, timeout = BROWSER_TIMEOUT): Promise<Reply> {
    return new Promise((resolve, reject) => {
      if (this.disconnected) {
        reject(new Error(`${step}: ${this.disconnected.message}`, { cause: this.disconnected }));
        return;
      }
      const finish = () => { clearTimeout(timer); this.pending.delete(key); };
      const timer = setTimeout(() => {
        finish();
        reject(new Error(`${step} timed out after ${timeout} ms`));
      }, timeout);
      this.pending.set(key, {
        resolve: value => { finish(); resolve(value); },
        reject: error => { finish(); reject(new Error(`${step}: ${error.message}`, { cause: error })); }
      });
    });
  }
  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Reply> {
    const id = this.next++;
    const command = JSON.stringify({ id, method, params, sessionId }) + '\0';
    const reply = this.wait(id, method);
    if (!this.disconnected) (this.child.stdio[3] as NodeJS.WritableStream).write(command);
    return reply;
  }
  async navigate(url: string, sessionId: string) {
    this.loaded.clear();
    const { loaderId, errorText } = await this.send('Page.navigate', { url }, sessionId);
    if (errorText || !loaderId) throw new Error(`Page.navigate: ${errorText || 'No document loader returned'}`);
    // The initial about:blank or a fast navigation may finish before the reply arrives.
    const key = `${sessionId}:${loaderId}`;
    if (this.loaded.delete(key)) return;
    // A fresh renderer compiles, runs and lays out a large inline page before `load`. On a busy Windows
    // runner that took 1-6 s (up to 10+ s) while the same page reloads in 0.1 s. Fail when the page stops
    // answering between its own tasks, not on a fixed deadline that a slow but live load can exceed.
    const step = 'Page.lifecycleEvent (load)';
    const load = this.wait(key, step, LOAD_LIMIT).then(() => true);
    for (;;) {
      let timer: NodeJS.Timeout;
      const pause = new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), LOAD_PROGRESS_CHECK); });
      const loaded = await Promise.race([load, pause]).finally(() => clearTimeout(timer));
      if (loaded) return;
      const alive = this.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sessionId)
        .then((): boolean => false, (error: Error): boolean => {
          // An error reply is still an answer, for example while the committed document replaces the old one.
          if (error.cause && error.cause !== this.disconnected) return false;
          throw new Error(`${step}: the page stopped responding: ${error.message}`, { cause: error });
        });
      alive.catch(() => {});
      if (await Promise.race([load, alive])) return;
    }
  }
  async close() {
    try {
      await this.send('Browser.close');
    } catch (error) {
      // Chromium can close its pipes before replying. The exit status is checked separately.
      if (error.cause !== this.disconnected || !this.disconnected) throw error;
    }
  }
}

// Without `to`, capture the viewport. Otherwise clip from `from` (or the page top) through `to`.
type OpenPageOptions = { offline?: boolean; init?: string; deviceScale?: number };
type Shot = OpenPageOptions & { page: string; width: number; height: number; script?: string;
  clips: { file: string; from?: string; to?: string }[]; checkControls?: boolean;
  beforeCapture?: (browser: Browser, sessionId: string) => Promise<void>;
  afterCapture?: (browser: Browser, sessionId: string) => Promise<void> };

export const workspacePages = {
  home: 'dashboard.html', 'reach-out': 'reach-out.html', connections: 'connections.html', people: 'people.html',
  activity: 'activity.html', tag: 'triage.html', 'review-links': 'link-people.html', sources: 'sources.html'
} as const;

function cleanFolder(folder: string, failures: unknown[]) {
  try {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    failures.push(error);
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, failures.map(String).join('; '));
}

// Opens a page at a fixed viewport in the throwaway browser.
export async function openPage(browser: Browser, url: string, width: number, height: number, { offline, init, deviceScale = 1 }: OpenPageOptions = {}) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  await browser.send('Page.enable', {}, sessionId);
  await browser.send('Page.setLifecycleEventsEnabled', { enabled: true }, sessionId);
  // Pages opened as files look for the live app; never let a fixture reach the owner's running helper.
  if (offline || url.startsWith('file:')) {
    await browser.send('Network.enable', {}, sessionId);
    await browser.send('Network.setBlockedURLs', { urls: offline ? ['http://*', 'https://*', 'ws://*', 'wss://*'] :
      [TRIAGE_SYNC_ORIGIN + '/*'] }, sessionId);
  }
  if (init) await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: init }, sessionId);
  await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: deviceScale, mobile: false }, sessionId);
  await browser.navigate(url, sessionId);
  return { targetId, sessionId };
}

async function capture(shots: Shot[], output: string) {
  await withBrowser(async browser => {
    for (const shot of shots) {
      const url = shot.page.startsWith(TRIAGE_SYNC_ORIGIN + '/') ? shot.page : pathToFileURL(shot.page).href;
      const { targetId, sessionId } = await openPage(browser, url, shot.width, shot.height, shot);
      if (shot.script) {
        const result = await browser.send('Runtime.evaluate', { expression: shot.script, awaitPromise: true,
          returnByValue: true }, sessionId);
        if (result.exceptionDetails) throw new Error(`${shot.clips[0]?.file ?? shot.page}: ${JSON.stringify(result.exceptionDetails)}`);
      }
      if (shot.checkControls) await checkReviewControls(browser, sessionId);
      await shot.beforeCapture?.(browser, sessionId);
      await new Promise(resolve => setTimeout(resolve, 300));
      for (const region of shot.clips) {
        const clip = region.to ? await browser.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
          const rect = selector => { const el = document.querySelector(selector); if (!el) throw new Error(selector); return el.getBoundingClientRect(); };
          const top = Math.max(0, ${region.from ? `rect(${json(region.from)}).top + scrollY - 16` : '0'});
          const bottom = rect(${json(region.to)}).bottom + scrollY + 16;
          return { x: 0, y: top, width: document.documentElement.clientWidth, height: bottom - top, scale: 1 }; })()` },
        sessionId) : undefined;
        if (clip?.exceptionDetails) throw new Error(`${region.file}: ${JSON.stringify(clip.exceptionDetails)}`);
        const { data } = await browser.send('Page.captureScreenshot',
          { format: 'png', captureBeyondViewport: !!clip, ...(clip ? { clip: clip.result.value } : {}) }, sessionId);
        fs.writeFileSync(path.join(output, region.file), Buffer.from(data, 'base64'));
        process.stdout.write(`Captured ${region.file}\n`);
      }
      await shot.afterCapture?.(browser, sessionId);
      await browser.send('Target.closeTarget', { targetId });
    }
  });
}

async function checkReviewControls(browser: Browser, sessionId: string) {
  const send = (method: string, params: Record<string, unknown> = {}) => browser.send(method, params, sessionId);
  const selector = '.link-row:has([data-confirm]:not(:disabled)) [data-confirm]:not(:disabled)';
  const read = async (expression: string) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(`Review controls: ${JSON.stringify(result.exceptionDetails)}`);
    return result.result.value;
  };
  // Tab from the row's last suggestion to the next control: the Sheet search for an open suggestion, else None of these.
  const confirm = `[...document.querySelector(${json(selector)}).closest('.link-row').querySelectorAll('[data-confirm]:not(:disabled)')].at(-1)`;
  await read(`${confirm}.focus()`);
  for (const type of ['rawKeyDown', 'keyUp'])
    await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  const next = `(${confirm}.closest('.link-row').querySelector('.link-other>summary')??${confirm}.closest('.link-row').querySelector('[data-none]'))`;
  if (!await read(`document.activeElement===${next}&&getComputedStyle(document.activeElement).outlineWidth==='2px'`))
    throw new Error(`Review keyboard tab did not reach the next row control with a visible focus ring (reached ${
      await read('document.activeElement.outerHTML.slice(0,160)')})`);
  await send('DOM.enable');
  await send('CSS.enable');
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
  const color = () => read(`getComputedStyle(document.querySelector(${json(selector)})).backgroundColor`);
  const base = await color();
  for (const pseudo of ['hover', 'active']) {
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [pseudo] });
    await new Promise(resolve => setTimeout(resolve, 160));
    if (await color() === base) throw new Error(`Review confirmation has no visible ${pseudo} state`);
  }
  await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
  await read('document.activeElement.blur()');
}

// Runs `use` in a headless browser with a throwaway profile, then checks shutdown and removes the profile.
export async function withBrowser(use: (browser: Browser) => Promise<void>, profileRoot = os.tmpdir()) {
  const executable = findBrowser();
  if (!executable) throw new Error('No Chromium browser found; set HEARTBEAT_BROWSER.');
  const windows = process.platform === 'win32';
  const profile = fs.realpathSync.native(fs.mkdtempSync(path.join(profileRoot, '.heartbeat-browser-')));
  const started = new Date().toISOString();
  const child = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    ...(windows ? ['--disable-crashpad-for-testing'] : []),
    '--disable-background-networking', '--disable-extensions', '--disable-sync', '--hide-scrollbars', '--mute-audio',
    '--force-device-scale-factor=1', `--user-data-dir=${profile}`, '--remote-debugging-pipe', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
    if (!child.pid) child.once('error', () => resolve({ code: null, signal: null }));
  });
  const waitForExit = async (phase: string) => {
    let timer: NodeJS.Timeout;
    try {
      return await Promise.race([exited, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Browser ${phase} timed out after ${BROWSER_TIMEOUT} ms`)), BROWSER_TIMEOUT);
      })]);
    } finally {
      clearTimeout(timer);
    }
  };
  const browser = new Browser(child);
  const failures: unknown[] = [];
  try {
    await use(browser);
    // Under Windows CI load, Edge can stay alive after Browser.close or a pipe disconnect.
    // No browser state needs to be flushed from this disposable profile.
    if (!windows) await browser.close();
  } catch (error) {
    failures.push(error);
  } finally {
    // Release the DevTools transport before waiting for the browser process, not after it.
    child.stdio[3].destroy();
    child.stdio[4].destroy();
  }
  const completed = failures.length === 0;
  let stopped = false;
  try {
    const terminated = windows && child.kill('SIGKILL');
    if (!windows && !completed) child.kill();
    const { code, signal } = await waitForExit('exit').catch(async error => {
      failures.push(error);
      child.kill('SIGKILL');
      return waitForExit('exit after forced termination');
    });
    if (windows && child.pid) stopWindowsProfileProcesses(executable, profile, child.pid, started);
    stopped = true;
    if (completed && failures.length === 0 && code !== 0 && !(terminated && signal === 'SIGKILL')) {
      throw new Error(`Browser shutdown failed (${signal ?? `exit code ${code}`})`);
    }
  } catch (error) {
    failures.push(error);
  } finally {
    child.unref();
  }
  if (!stopped) throw new AggregateError(failures, `Browser teardown not confirmed; retained the throwaway profile: ${profile}: ${failures.map(String).join('; ')}`);
  cleanFolder(profile, failures);
}

const CHECK_QUICK_UNDO = `(() => {
  const undo = $('quick-undo');
  if ($('quick-card').hidden || undo.disabled || !$('quick-notice').hidden || !$('tag-toast').hidden) {
    throw new Error('Quick tag did not advance with a single visible Undo action.');
  }
  const y = scrollY;
  for (const button of [undo, $('quick-done')]) {
    button.scrollIntoView({ block: 'center', behavior: 'instant' });
    const { x, y, width, height } = button.getBoundingClientRect();
    if (width < 44 || height < 44 || !button.contains(document.elementFromPoint(x + width / 2, y + height / 2))) {
      throw new Error(button.id + ' is clipped or covered at ' + innerWidth + 'px.');
    }
  }
  scrollTo(0, y);
})();`;

const QUICK_TAG_SCREENSHOT = `(async () => {
  const $ = id => document.getElementById(id);
  await new Promise(resolve => {
    window.addEventListener('hashchange', resolve, { once: true });
    $('tag-quick-link').click();
  });
  const name = $('quick-name').textContent;
  const chip = () => $('quick-chips').querySelector('[data-quick-tag="climbing gym"]');
  if (!chip()) throw new Error('Missing fictional tag: Climbing gym');
  if (chip().getAttribute('aria-pressed') !== 'true') chip().click();
  if ($('quick-name').textContent !== name || chip()?.getAttribute('aria-pressed') !== 'true') {
    throw new Error('Quick tag did not keep the fictional contact and its chosen tag on screen.');
  }
  document.activeElement?.blur();
  scrollTo(0, 0);
})()`;

const CHECK_REVIEW_NOTICE_TARGET = `(() => {
  if (innerWidth >= 900) return;
  const box = document.querySelector('.notice .review-links-action')?.getBoundingClientRect();
  if (!box || box.width < 44 || box.height < 44) throw new Error('Review links notice touch target is too small.');
})()`;

const CHECK_SOURCE_FOOTER_TARGET = `(() => {
  if (innerWidth >= 900) return;
  const box = document.querySelector('.source-summary a')?.getBoundingClientRect();
  if (!box || box.width < 44 || box.height < 44) throw new Error('Sources footer link touch target is too small.');
})()`;

// Home, People and Activity empty states use a fictional directory with its only contact removed.
function peopleActivityShots(preview: (name: string) => string): Shot[] {
  const folder = path.dirname(preview('people.html'));
  const empty = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\nNobody Fixture,nobody@example.invalid\n'), 'synthetic', RETRIEVED);
  const pages = renderWorkspace({ snapshot: { ...empty, contacts: [] }, observations: null, suggestions: [], timeZone: 'UTC' });
  fs.writeFileSync(path.join(folder, 'home-empty.html'), pages.dashboard);
  fs.writeFileSync(path.join(folder, 'people-empty.html'), pages.people);
  fs.writeFileSync(path.join(folder, 'activity-empty.html'), pages.activity);
  const expect = (check: string, message: string) => `if (!(${check})) throw new Error(${json(message)});`;
  const states: [file: string, page: string, script?: string][] = [
    ['home-empty', 'home-empty.html', expect(`!document.getElementById('home-recent-empty').hidden &&
      !document.getElementById('reach-out-empty').hidden && document.getElementById('home-reach-all').hidden`,
    'Empty Home should show empty activity and reach-out messages without a See all link')],
    ['people', 'people.html'],
    ['people-selected', 'people.html', `const row = document.querySelector('[data-contact]:not([hidden]) .contact-select'); row.click();
      ${expect(`document.querySelector('.app-selection .app-contact:not([hidden]) .ci') && row.parentElement.getAttribute('aria-current') === 'true'`, 'People selection did not open the shared panel with contact info')}`],
    ['people-no-results', 'people.html', `const search = document.getElementById('contact-search'); search.value = 'zzzz';
      search.dispatchEvent(new Event('input')); ${expect(`!document.getElementById('contact-no-results').hidden`, 'No-results state did not show')}`],
    ['people-untagged', 'people.html', `document.getElementById('contact-untagged').click();
      ${expect(`document.querySelectorAll('[data-contact]:not([hidden])').length > 0 && [...document.querySelectorAll('[data-contact]:not([hidden])')].every(row => !row.querySelector('[data-contact-tag]'))`, 'Untagged filter did not apply')}`],
    ['people-error', 'people.html', `window.heartbeatChartPreferences.read = () => { throw new Error('Synthetic unreadable choices'); };
      document.dispatchEvent(new Event('heartbeat-chart-identities'));
      ${expect(`!document.getElementById('person-business-status').hidden`, 'Error state did not show')}`],
    ['people-empty', 'people-empty.html', expect(`document.querySelector('.people-directory .ui-empty-state')`, 'Empty People state is missing')],
    ['activity', 'activity.html', `const date = document.querySelector('.activity-day h2');
      ${expect(`document.querySelector('.activity-days [data-person]')`, 'Activity has no selectable people')}
      ${expect(`innerWidth >= 900 || Math.abs(parseFloat(getComputedStyle(date).top) -
        document.querySelector('.app-sidebar').getBoundingClientRect().height) < 1`, 'Sticky Activity heading does not meet the mobile bar')}`],
    ['activity-filtered', 'activity.html', `const filter = document.querySelectorAll('.activity-filters [data-activity-filter]')[1]; filter.click();
      ${expect(`filter.getAttribute('aria-pressed') === 'true' && [...document.querySelectorAll('.activity-entry:not([hidden])')].every(entry => entry.dataset.activitySource === filter.dataset.activityFilter)`, 'Source filter did not apply')}`],
    ['activity-selected', 'activity.html', `const person = document.querySelector('.activity-days [data-person]'); person.click();
      ${expect(`document.querySelector('.app-selection h2') && person.getAttribute('aria-current') === 'true'`, 'Activity selection did not open the shared panel')}`],
    ['activity-empty', 'activity-empty.html', expect(`document.querySelector('.activity-summary .ui-empty-state')`, 'Empty Activity state is missing')]
  ];
  return states.flatMap(([file, page, script]) => [[1440, 900], [390, 844]].map(([width, height]) => ({
    page: path.join(folder, page), width, height, clips: [{ file: `${file}-${width}x${height}.png` }],
    script: `(() => { ${script ?? ''}; document.activeElement?.blur(); })()`
  })));
}

function contactInfoShots(preview: (name: string) => string): Shot[] {
  const select = (name: string, change = '') => `const ws = window.heartbeatWorkspace;
    const person = ws.people.find(p => p.name === ${json(name)});
    if (!person) throw new Error('Missing fictional person ${name}');
    ${change}
    document.querySelector('[data-contact][data-name=${json(name)}] .contact-select').click();
    const area = document.querySelector('.app-selection .app-contact');
    if (!area || area.hidden) throw new Error('Contact info is missing from the side panel');`;
  const states: [file: string, script: string][] = [
    ['contact-info-panel', `${select('Maya Rivera', `person.contact.postal = ['12 Example Lane, Springfield, IL 62701'];`)}
      area.querySelector('details.ci-postal summary').click();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
      area.querySelector('[data-contact-copy]').click();
      await new Promise(resolve => setTimeout(resolve, 100));
      if (area.querySelector('.ci-toast')?.textContent !== 'Copied') throw new Error('Copy did not confirm');`],
    ['contact-info-long', select('Priya Natarajan', `person.contact.methods[0].value = 'priya.natarajan.longer.fictional.mailbox.for.layout@example.com';`) +
      `const value = area.querySelector('.ci-value');
      if (value.scrollWidth <= value.clientWidth || value.getClientRects().length !== 1) throw new Error('Long value should truncate on one line');`],
    ['contact-info-empty', `${select('Owen Brooks', 'if (person.contact) { person.contact.methods.length = 0; person.contact.postal.length = 0; }')}
      if (area.querySelector('.ci-empty')?.textContent !== 'No contact info saved') throw new Error('Missing empty state');`]
  ];
  return states.flatMap(([file, script]) => [[1440, 900], [390, 844]].map(([width, height]) => ({
    page: preview('people.html'), width, height, clips: [{ file: `${file}-${width}x${height}.png` }],
    script: `(async () => { ${script}
      const area2 = document.querySelector('.app-selection .app-contact');
      if (document.documentElement.scrollWidth > innerWidth || area2.scrollWidth > area2.clientWidth) throw new Error('Contact info overflows');
      area2.scrollIntoView({ block: 'center', behavior: 'instant' }); })()`
  })));
}

function tagPolishShots(page: string): Shot[] {
  const quick = `
    if (location.hash !== '#quick-tag') {
      await new Promise(resolve => {
        window.addEventListener('hashchange', resolve, { once: true });
        $('tag-quick-link').click();
      });
    }
    if ($('quick-card').hidden) throw new Error('Quick tag did not open a fictional contact.');
  `;
  const complete = `${quick}
    $('quick-chips').querySelector('[aria-pressed="false"]').click();
    $('quick-done').click();
  `;
  const draft = `${complete}
    $('quick-stop').click();
    if ($('quick-recap').hidden) throw new Error('Quick tag did not open the round recap.');
  `;
  const all = `
    $('tag-queue-all').click();
    if (!$('tag-page').querySelector('.tag-avatar')) throw new Error('Missing fictional tag cards.');
  `;
  const sheetStatus = (kind: string) => `
    await waitFor(() => $('tag-sync-banner').dataset.state === ${json(kind)});
    $('tag-sheet-saving').open = true;
    const mode = document.querySelector('[data-tag-sheet-mode]').textContent;
    if ($('tag-sync-banner').hidden || document.body.innerText.split(mode).length !== 2) {
      throw new Error('Sheet status is missing or repeated.');
    }
    if ($('tag-sync-start').hidden !== !['absent', 'closed'].includes('${kind}')) {
      throw new Error('The setup link does not match this Sheet state.');
    }
  `;
  const target = { spreadsheetId: 'example-sheet', selectedTab: 'Contacts' };
  const helper = (writes: boolean) => `
    window.fetch = async url => {
      if (url === ${json(`${TRIAGE_SYNC_ORIGIN}/v1/status`)}) {
        return Response.json(${json({ kind: 'heartbeat-triage-sync', ...target, writes })});
      }
      if (url === ${json(`${TRIAGE_SYNC_ORIGIN}/v1/changes`)} && ${writes}) return new Promise(() => {});
      throw new Error('Unexpected request in the fictional Sheet helper.');
    };
  `;
  const sheetResult = (kind: 'saved' | 'conflict') => `
    await waitFor(() => $('tag-sync-banner').dataset.state === 'ready');
    ${draft}
    const bridge = window.heartbeatTriageSyncBridge;
    const pending = bridge.pending(1);
    const contactId = pending?.body.changes[0]?.contactId;
    if (!contactId || !bridge.begin(pending.keys)) throw new Error('Missing fictional Sheet draft.');
    bridge.settle([${kind === 'saved' ? '{contactId, state:"saved"}' :
      '{contactId, state:"conflict", message:"The Sheet changed.", current:{tags:[], christianStatus:false}}'}], pending.keys);
    if (${kind === 'saved'} ? !$('quick-notice').hidden : $('quick-notice').hidden ||
        !$('quick-message').textContent.includes('The Sheet changed.')) {
      throw new Error('Missing fictional Sheet result.');
    }
  `;
  const paused = TRIAGE_SYNC_KEY + '.paused.' + json([target.spreadsheetId, target.selectedTab]);
  const scenarios: [name: string, setup: string, focus?: string, init?: string][] = [
    ['tag-quick', `${quick}
      const shortcuts = $('quick-help');
      const summary = shortcuts.querySelector('summary');
      summary.focus();
      if (shortcuts.open || !summary.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))) {
        throw new Error('Quick tag intercepts the keyboard shortcut disclosure.');
      }
      summary.click();
      if (!shortcuts.open) throw new Error('Quick tag shortcuts did not open.');
      summary.click();
    `],
    ['tag-quick-actions', quick, '#quick-done'],
    ['tag-quick-undo', complete, '#quick-undo'],
    ['tag-quick-previous', `${complete}
      await waitFor(() => !document.querySelector('.quick-exit'));
      $('quick-skip').click();
      await waitFor(() => !document.querySelector('.quick-exit'));
      const previous = $('quick-previous');
      previous.click();
      if (previous.disabled || $('quick-done').textContent !== 'Next' || document.activeElement !== $('quick-name')) {
        throw new Error('Quick tag did not reopen the skipped card.');
      }
      const target = previous.getBoundingClientRect();
      if (innerWidth < 900 && Math.min(target.width, target.height) < 44) {
        throw new Error('The Previous touch target is too small.');
      }
      if (document.elementFromPoint(target.x + target.width / 2, target.y + target.height / 2)?.closest('button') !== previous) {
        throw new Error('Previous is not reachable on the historical card.');
      }
    `, '#quick-card'],
    ['tag-quick-save-failure', `${quick}
      const done = $('quick-done');
      const doneRect = () => done.getBoundingClientRect();
      const isAvailable = (button, {left, top, right, bottom} = button.getBoundingClientRect()) =>
        left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight &&
        document.elementFromPoint((left + right) / 2, (top + bottom) / 2)?.closest('button') === button;
      const before = doneRect();
      const beforeAvailable = isAvailable(done, before);
      const originalScroll = scrollY;
      const store = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key.startsWith('heartbeat.friendshipTagReview.v1:')) throw new DOMException('Fictional quota', 'QuotaExceededError');
        return store.call(this, key, value);
      };
      done.click();
      Storage.prototype.setItem = store;
      const after = doneRect();
      if (!beforeAvailable || !isAvailable(done, after) || scrollY !== originalScroll ||
          ['left', 'top', 'right', 'bottom'].some(edge => Math.abs(before[edge] - after[edge]) > 1)) {
        throw new Error('Done did not remain visible and reachable during the fictional save failure: ' +
          JSON.stringify({before, beforeAvailable, after, afterAvailable: isAvailable(done, after), originalScroll, scrollY}));
      }
      if ($('quick-notice').hidden || $('quick-retry').hidden || $('quick-open').hidden ||
          !isAvailable($('quick-retry')) || !isAvailable($('quick-open')) ||
          !$('quick-message').textContent.endsWith('Could not save the review.') ||
          $('workspace-save-label').textContent !== '1 change not saved') {
        throw new Error('Missing fictional save failure actions.');
      }
      const chip = $('quick-chips').querySelector('button');
      const {top, bottom} = chip.getBoundingClientRect();
      const body = $('quick-card-body').getBoundingClientRect();
      if (top < body.top || bottom > body.bottom || !isAvailable(chip)) {
        throw new Error('The first tag is clipped or unreachable during the fictional save failure: ' +
          JSON.stringify({top, bottom, bodyTop: body.top, bodyBottom: body.bottom}));
      }
    `],
    ['tag-tab-focus', `
      $('tag-all-tab').focus();
      $('tag-all-tab').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      await waitFor(() => document.activeElement === $('tag-quick-link'));
      if (location.hash !== '#quick-tag' || !$('tag-quick-link').matches(':focus-visible')) {
        throw new Error('Keyboard tab focus is not visible.');
      }
    `],
    ['tag-recap', `${draft}
      if ($('quick-save').disabled) throw new Error('Quick tag did not prepare a fictional draft.');
    `, '#quick-save'],
    ['tag-all', all],
    ['tag-all-cards', all, '.tag-item .tag-person'],
    ['tag-empty', `
      $('tag-search').value = 'No such fictional contact';
      $('tag-search').dispatchEvent(new Event('input'));
      if ($('tag-empty').hidden || !$('tag-empty-text').textContent.includes('match your search')) {
        throw new Error('Missing empty search state.');
      }
    `, '#tag-empty'],
    ['tag-batch', `${all}
      $('tag-batch-toggle').click();
      $('tag-page').querySelector('[data-role="select"]').click();
      const [chosen, unchosen] = $('tag-batch-tags').querySelectorAll('button');
      chosen.click();
      if (getComputedStyle(chosen.querySelector('svg')).visibility !== 'visible' ||
          getComputedStyle(unchosen.querySelector('svg')).visibility !== 'hidden') {
        throw new Error('Selected batch tags do not show a checkmark.');
      }
      if ($('tag-batch-apply').disabled) throw new Error('Missing fictional batch preview.');
      const chips = $('tag-batch-tags');
      if ($('tag-batch-scroll').hidden === (chips.scrollHeight > chips.clientHeight)) {
        throw new Error('Batch scroll hint does not match the available choices.');
      }
      if ($('tag-batch-clear').getBoundingClientRect().bottom > $('tag-batch').getBoundingClientRect().bottom) {
        throw new Error('Batch actions are clipped.');
      }
    `, '#tag-batch'],
    ['tag-group', `
      $('tag-groups').open = true;
      await waitFor(() => $('tag-group-list').querySelector('button'));
      $('tag-group-list').querySelector('button').click();
      if (!$('tag-group-dialog').open) throw new Error('Missing fictional group review.');
      const choices = $('tag-group-choices');
      if (choices.lastElementChild?.getBoundingClientRect().bottom > choices.getBoundingClientRect().bottom) {
        throw new Error('The fictional group tag choices are clipped.');
      }
      choices.querySelector('button').click();
      const chosen = () => choices.querySelector('button');
      const inherited = choices.querySelector('button.inherited');
      const hasCheck = button => {
        const icon = button?.querySelector('svg');
        return icon?.getAttribute('aria-hidden') === 'true' && getComputedStyle(icon).visibility === 'visible';
      };
      if (chosen().getAttribute('aria-pressed') !== 'true' || !hasCheck(chosen()) ||
          inherited?.getAttribute('aria-pressed') !== 'false' || hasCheck(inherited)) {
        throw new Error('Group checkmarks must mark explicitly selected tags, not inherited tags.');
      }
      chosen().click();
      if (chosen().getAttribute('aria-pressed') !== 'false' || hasCheck(chosen())) {
        throw new Error('Deselecting a group tag did not clear its checkmark.');
      }
      chosen().click();
      if ($('tag-group-apply').disabled || !$('tag-group-members').querySelector('input:checked')) {
        throw new Error('Missing eligible members in the fictional group review.');
      }
      if (innerWidth < 900 && [...$('tag-group-members').querySelectorAll('label')].some(label =>
        Math.min(label.getBoundingClientRect().height, label.getBoundingClientRect().width) < 44)) {
        throw new Error('Fictional group member touch targets are too small.');
      }
    `],
    ['tag-group-return', `
      $('tag-groups').open = true;
      const groupDetails = () => [...$('tag-group-list').querySelectorAll('button')].find(b => b.textContent.includes('Group details'));
      await waitFor(() => groupDetails());
      groupDetails().click();
      const panel = document.querySelector(innerWidth >= 1360 ? '.app-side .app-selection:not([hidden])' :
        '#app-mobile-details[open] .app-selection:not([hidden])');
      const link = [...(panel?.querySelectorAll('a') ?? [])].find(a => a.textContent === 'Tag group');
      if (!link) throw new Error('Tag group is unavailable in fictional group details.');
      const dialog = $('tag-group-dialog');
      const start = () => {
        link.focus();
        link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        if (!dialog.matches(':modal') || document.activeElement !== $('tag-group-find')) {
          throw new Error('Tag group did not open the group editor on Tag.');
        }
      };
      const returned = async (step, immediate) => {
        await new Promise(resolve => setTimeout(resolve, 100));
        if (!immediate || dialog.open || document.activeElement !== link || !panel.isConnected || panel.closest('[hidden]')) {
          throw new Error('Focus did not return to Tag group after ' + step + '.');
        }
      };
      start();
      $('tag-group-cancel').click();
      await returned('cancelling', document.activeElement === link);
      start();
      $('tag-group-choices').querySelector('button').click();
      if ($('tag-group-apply').disabled) throw new Error('Missing eligible members in the fictional group review.');
      $('tag-group-apply').click();
      await returned('applying', document.activeElement === link);
    `],
    ['tag-sheet-checking', `
      $('tag-sheet-saving').open = true;
      if ($('tag-sync-banner').hidden || $('tag-sync-banner').dataset.state !== 'unknown' ||
          $('tag-sync-message').textContent !== 'Checking Sheet connection…' ||
          !$('tag-sync-start').hidden || !$('tag-sync-retry').hidden) {
        const seen = { hidden: $('tag-sync-banner').hidden, state: $('tag-sync-banner').dataset.state,
          message: $('tag-sync-message').textContent,
          start: !$('tag-sync-start').hidden, retry: !$('tag-sync-retry').hidden };
        throw new Error('The Sheet helper status is blank or shows controls while checking: ' + JSON.stringify(seen));
      }
    `, undefined, `
      window.fetch = async () => new Promise(() => {});
    `],
    ['tag-sheet-setup', sheetStatus('absent')],
    ['tag-sheet-ready', sheetStatus('ready'), undefined, helper(true)],
    ['tag-sheet-restarted', `
      await waitFor(() => $('tag-sync-banner').dataset.state === 'ready');
      window.fetch = async () => Response.json({}, { status: 401 });
      window.dispatchEvent(new Event('focus'));
      ${sheetStatus('closed')}
      if ($('tag-sync-message').textContent !== 'Open Heartbeat to save to the Sheet.') {
        throw new Error('Returning to Tag did not show the restarted helper.');
      }
    `, undefined, helper(true)],
    ['tag-sheet-read-only', sheetStatus('read-only'), undefined, helper(false)],
    ['tag-sheet-paused', sheetStatus('unverified'), undefined, `localStorage.setItem(${json(paused)}, 'unverified');`],
    ['tag-sheet-approval', `
      await waitFor(() => $('tag-sync-banner').dataset.state === 'ready');
      ${draft}
      if (!$('quick-save').disabled) $('quick-save').click();
      ${sheetStatus('waiting-for-approval')}
    `, '#quick-save', helper(true)],
    ['tag-sheet-saved', sheetResult('saved'), '#quick-finish', helper(true)],
    ['tag-sheet-conflict', sheetResult('conflict'), '#quick-conflicts', helper(true)],
    ['tag-person', `${quick}
      $('quick-look').click();
      if (!document.querySelector('.app-side .app-selection, #app-mobile-details[open] .app-selection')) {
        throw new Error('Fictional contact details did not open.');
      }
    `]
  ];
  return scenarios.flatMap(([name, setup, focus, init]) => [[1440, 900], [390, 844]].map(([width, height]) => ({
    page, width, height, offline: true, init: `if (location.protocol === 'file:') { localStorage.clear(); ${init ?? ''} }`,
    clips: [{ file: `${name}-${width}x${height}.png` }],
    script: `(async () => {
      const $ = id => document.getElementById(id);
      const waitFor = async predicate => {
        const deadline = Date.now() + ${TRIAGE_SYNC_DEBOUNCE_MS + 2000};
        while (Date.now() < deadline) {
          if (predicate()) return;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error('Fictional state did not appear in ${name}.');
      };
      ${setup}
      await new Promise(resolve => setTimeout(resolve, 200));
      ${name === 'tag-quick-undo' ? `${CHECK_QUICK_UNDO}\n${CHECK_REVIEW_NOTICE_TARGET};` : ''}
      if (!['tag-tab-focus', 'tag-group-return'].includes(${json(name)})) document.activeElement?.blur();
      scrollTo(0, 0);
      const selector = ${json(focus ?? '')};
      const toast = $('tag-toast');
      const undo = $('tag-toast-undo').getBoundingClientRect();
      const toastTop = ${width} < 900 && !toast.hidden ? toast.getBoundingClientRect().top : innerHeight;
      if (!toast.hidden && (undo.top < 0 || undo.bottom > innerHeight || (${width} < 900 && undo.height < 44))) {
        throw new Error('The timed Undo action is not reachable at ${width}px.');
      }
      if (selector) {
        const control = document.querySelector(selector);
        if (!control?.getClientRects().length) throw new Error('Missing ' + selector);
        let rect = control.getBoundingClientRect();
        const top = document.querySelector('.app-sidebar').getBoundingClientRect().bottom;
        const minY = ${width} < 900 ? top : 0;
        if (rect.bottom > toastTop || rect.top < minY) {
          control.scrollIntoView({ block: 'center', behavior: 'instant' });
          rect = control.getBoundingClientRect();
        }
        if (rect.top < minY || rect.bottom > toastTop) throw new Error('Clipped ' + selector);
      }
      if (document.documentElement.scrollWidth > innerWidth) throw new Error('Tag page overflow at ${width}px.');
    })()`
  })));
}

function quickTagStateShots(folder: string): Shot[] {
  const catalogue = ['Family', 'Garden club', 'Book club', 'Choir', 'Neighbors', 'Volunteering', 'School'];
  const chosenTags = ['Neighbors', 'Volunteering'];
  const groups = ['Family', 'Garden club', 'Book club'];
  const photo = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56"><path fill="#e1b293" d="M0 0h56v56H0z"/>' +
    '<path fill="#a76652" d="M9 56a19 19 0 0 1 38 0"/><circle cx="28" cy="24" r="11" fill="#9b684d"/>' +
    '<path fill="#504237" d="M17 25c-3-18 23-19 22 0-4-1-7-3-11-8-4 5-7 7-11 8Z"/></svg>');
  const states = [
    { file: 'no-tags', chosen: false, suggested: false }, { file: 'suggestions-only', chosen: false, suggested: true },
    { file: 'chosen-only', chosen: true, suggested: false }, { file: 'chosen-and-suggested', chosen: true, suggested: true }
  ];
  return states.flatMap(({ file, chosen, suggested }) => {
    const fixture = sheet(), row = fixture.tabs[0].values[2];
    fixture.tabs[0].values = [[...HEADERS, 'christian_status'], [...row.slice(0, -1), chosen ? json(chosenTags) : '', '']];
    const snapshot = projectPreviewSheet(Buffer.from(json({ ...fixture, dataClass: 'synthetic' })), 'synthetic', RETRIEVED);
    const [person] = snapshot.contacts;
    const graph = connectionModel({ observations: null, contacts: snapshot.contacts });
    graph.nodes.push({
      id: person.id, label: row[1], sheetContactKey: person.sourceKey, initials: 'DR', kind: 'group',
      ring: 'unknown', ringLabel: '', lastActivity: null, lastNote: '', platforms: ['instagram'],
      platformLabels: ['Instagram'], chats: [], photo: null, identityNote: 'Synthetic exact link'
    });
    graph.chats.push(...Array.from({ length: 38 }, (_, i) => ({
      id: `fixture-chat-${i}`, label: suggested && i < groups.length ? groups[i] : `Fictional chat ${i + 1}`,
      members: [person.id], platform: 'instagram' as const, kind: 'group' as const, latest: '2026-12-18', asOf: '2026-12-18'
    })));
    graph.namedGroupChats = new Set(graph.chats.map(chat => chat.id));
    const page = path.join(folder, `quick-tag-${file}.html`);
    fs.writeFileSync(page, renderTriagePage({
      snapshot, observations: null, graph, friendshipTagCatalogue: catalogue,
      friendshipTagRules: { christianDefaultTags: ['Family'] }, photoFor: () => photo,
      triageActivityByContact: new Map([[person.id, { source: 'Instagram', group: false, days: 1, day: '2026-12-18', asOf: '2026-12-18' }]])
    }));
    const summary = `${chosen ? 'Tags: ' + chosenTags.join(', ') : 'No tags chosen'}${suggested ? ' · 4 suggested' : ''}`;
    return [[1440, 900], [390, 844]].map(([width, height]) => ({
      page, width, height, offline: true, init: `if (location.protocol === 'file:') localStorage.clear();`,
      clips: [{ file: `quick-tag-${file}-${width}x${height}.png` }],
      script: `(async () => {
        const $ = id => document.getElementById(id);
        await new Promise(resolve => {
          window.addEventListener('hashchange', resolve, { once: true });
          $('tag-quick-link').click();
        });
        if (${chosen}) {
          $('quick-round').value = 'faith';
          $('quick-round').dispatchEvent(new Event('change'));
        }
        document.activeElement?.blur();
        const card = $('quick-card');
        const line = $('quick-tag-line').textContent;
        if (card.hidden || line !== ${json(summary)} || $('quick-chats')?.querySelector('summary')?.textContent !== 'In 38 group chats') {
          throw new Error('Wrong Quick tag fixture for ${file}: ' + line);
        }
        if ($('quick-faith').classList.contains('suggested') !== ${suggested}) {
          throw new Error('Wrong Christian suggestion state for ${file}.');
        }
        await $('quick-avatar').querySelector('img').decode();
        scrollTo({ top: 0, behavior: 'instant' });
        if (${width === 390 && (file === 'no-tags' || file === 'chosen-and-suggested')}) {
          const chips = [...card.querySelectorAll(${json(suggested ? '#quick-chips button.suggested' : '#quick-chips button')})];
          if (!chips.length) throw new Error('Missing Quick tag choices in ${file}.');
          const rowTop = chips[0].getBoundingClientRect().top;
          const body = $('quick-card-body').getBoundingClientRect();
          const reachable = (button, {left, top, width, height} = button.getBoundingClientRect()) =>
            document.elementFromPoint(left + width / 2, top + height / 2)?.closest('button') === button;
          for (const chip of chips) {
            const bounds = chip.getBoundingClientRect();
            if (bounds.top !== rowTop) break;
            if (bounds.top < body.top || bounds.bottom > body.bottom || !reachable(chip, bounds)) {
              throw new Error('The first Quick tag row is clipped or unreachable in ${file}: ' +
                JSON.stringify({top: bounds.top, bottom: bounds.bottom, bodyTop: body.top, bodyBottom: body.bottom}));
            }
          }
          if (!reachable($('quick-done')) || (${suggested} && !reachable($('quick-accept')))) {
            throw new Error('Quick tag completion controls are not reachable in ${file}.');
          }
        }
        const { top, bottom } = card.getBoundingClientRect();
        const header = document.querySelector('.app-sidebar').getBoundingClientRect().bottom;
        const scrollWidth = document.documentElement.scrollWidth;
        if (top < (${width} < 900 ? header : 0) || bottom > innerHeight || scrollWidth > innerWidth) {
          throw new Error('Quick tag ${file} is clipped: ' + JSON.stringify({
            top, bottom, header, scrollWidth, innerWidth, innerHeight, scrollY
          }));
        }
      })()`
    }));
  });
}

export async function withFictionalPreview(use: (preview: (name: string) => string) => Promise<void>, reviewFixture = false) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'heartbeat-docs-fixture-'));
  const failures: unknown[] = [];
  try {
    const file = (name: string, value: unknown) => {
      const target = path.join(work, name);
      fs.writeFileSync(target, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
      return target;
    };
    // The review fixture saves a different address for Chidi than the Gmail one, so the pair stays a suggestion
    // instead of joining automatically by name.
    const sheetBytes = Buffer.from(JSON.stringify(sheet(reviewFixture ? PEOPLE.map((person): Person =>
      person[0] === 'c-chidi' ? [person[0], person[1], 'chidi@example.com', person[3], person[4], person[5]] : person) : PEOPLE), null, 2));
    const mail = reviewFixture ? { ...gmail, observations: [...gmail.observations,
      { timestamp: '2026-11-29T16:00:00Z', direction: 'sent', from: gmail.account, to: ['chidi.okafor@example.invalid'],
        cc: [], headerNames: [{ address: 'chidi.okafor@example.invalid', name: 'Chidi Okafor' }] }] } : gmail;
    const build = path.join(work, 'build');
    fs.mkdirSync(build);
    const fixtureProposals = proposals(sheetBytes);
    const imported = loadContactImport({ sheetFile: file('example-sheet.json', sheetBytes),
      observationsFile: file('example-texts.json', messages()), gmailFile: file('example-gmail.json', mail),
      friendshipTagCatalogueFile: file('example-tags.json', catalogue),
      friendshipTagProposalsFile: file('example-proposals.json', fixtureProposals), timeZone: 'UTC', output: build });
    // The import format uses the private class; the fixture pages are synthetic and can exercise edits offline.
    const syntheticClass = 'synthetic';
    const synthetic = { ...imported, snapshot: { ...imported.snapshot, dataClass: syntheticClass },
      tagProposals: imported.tagProposals && { ...imported.tagProposals, value: { ...fixtureProposals, dataClass: syntheticClass } } } as const;
    const buildAt = '2026-11-30T23:00:00Z';
    const { pageFiles } = prepareContactPreview(synthetic, undefined, buildAt);
    for (const [name, html] of pageFiles) fs.writeFileSync(path.join(build, name), html);
    if (reviewFixture) {
      const held = prepareContactPreview({ ...synthetic, reviewAttention: [
        { kind: 'Confirmation', label: 'Elena', reason: 'missing-contact' },
        { kind: 'Rejection', label: 'Chidi Okafor', reason: 'split-person' }
      ] }, undefined, buildAt);
      const html = held.pageFiles.find(([name]) => name === 'link-people.html')[1];
      const data = unpackLinkPeopleData(JSON.parse(html.match(reviewData)[2]));
      fs.writeFileSync(path.join(build, 'review-saved-links.html'),
        renderReviewFixture(html, { ...data, draftScope: `${data.draftScope}-saved-links` }));
    }
    await use(name => path.join(build, name));
  } catch (error) {
    failures.push(error);
  }
  cleanFolder(work, failures);
}

const reviewData = /(<script id="link-people-data" type="application\/json">)(.*?)<\/script>/;
const workspaceDataScript = /(<script id="workspace-data" type="application\/json">)(.*?)<\/script>/;

function renderReviewFixture(html: string, data: LinkPeopleData): string {
  const count = pendingLinkSuggestions(data).suggested + data.reviewAttention.length;
  return html.replace(reviewData, (_, opening: string) => `${opening}${json(packLinkPeopleData(data))}</script>`)
    .replace(workspaceDataScript, (_, opening: string, value: string) => {
      const workspace = JSON.parse(value);
      if (workspace.review) workspace.review = linkReviewItems(data, workspace.review.tracking, data.reviewAttention.length);
      return `${opening}${json({ ...workspace, reviewCount: count })}</script>`;
    })
    .replace(/data-nav-count="link-people"[^>]*>\d*/, `data-nav-count="link-people"${count ? `>${count}` : ' hidden>'}`);
}

export function fictionalReviewVariant(html: string, kind: 'unlinked' | 'linked' | 'rejected') {
  const data = unpackLinkPeopleData(JSON.parse(html.match(reviewData)[2]));
  const newChoice = data.rows.flatMap(row => row.inferredTarget === undefined && row.identity?.accounts.length ? row.choices
    .filter(choice => !choice.blocked && !data.activeRejections.some(rejection =>
      rejectionMatches(rejection, row) && rejection.contact === data.contacts[choice.contact].key))
    .map(choice => ({ row, choice })) : [])[0];
  if (!newChoice?.row.identity) throw new Error('Missing fictional unlinked review choice');
  const { row, choice } = newChoice;
  const rejection = { ...newChoice.row.identity, contact: data.contacts[choice.contact].key, label: row.label };
  const item: LinkPeopleData['rows'][number] = kind === 'linked' ?
    { ...row, inferredTarget: choice.contact, confirmedMatch: 'review', warnings: [] } : { ...row, choices: [choice] };
  return { html: renderReviewFixture(html, {
    ...data, draftScope: `${data.draftScope}-${kind}`, rows: [item],
    rejections: kind === 'rejected' ? [...data.rejections, rejection] : data.rejections,
    activeRejections: kind === 'rejected' ? [...data.activeRejections, rejection] : data.activeRejections
  }), rowId: row.id };
}

function sourcesReviewShots(preview: (name: string) => string): Shot[] {
  const save = (name: string, html: string) => {
    const file = preview(`${name}.html`);
    fs.writeFileSync(file, html);
    return file;
  };
  const stamp = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
  const coverage = { ...PERIOD, completeness: 'partial', basis: 'Example saved coverage' };
  const saved: FreshnessSource[] = [
    { source: 'google-sheets', family: 'google-sheets', label: 'Google Sheet', retrievedAt: stamp(2), asOf: null, coverage,
      savedCount: { value: PEOPLE.length, unit: 'contact' } },
    { source: 'email', family: 'email', label: 'Gmail', retrievedAt: stamp(22), asOf: null, coverage,
      savedCount: { value: 6, unit: 'email record' } },
    { source: 'text-messages', family: 'text-messages', label: 'Google Messages', retrievedAt: stamp(4), asOf: null, coverage,
      hasFailedSave: true, savedCount: { value: 39, unit: 'text record' } },
    { source: 'messenger', family: 'messenger', viaMuse: true, label: 'Messenger via Muse', retrievedAt: null, asOf: null, coverage,
      savedCount: { value: 3, unit: 'chat record' } }
  ];
  const snapshot = projectPreviewSheet(Buffer.from(json(sheet())), DATA_CLASS, stamp(0));
  const pages = (sources: FreshnessSource[], directory = snapshot) =>
    renderWorkspace({ snapshot: directory, sources, observations: null, suggestions: [], timeZone: 'UTC' });
  const mixed = pages(saved), clean = pages(saved.slice(0, 1));
  const empty = pages([], projectGoogleCSV(Buffer.from('Name\n'), DATA_CLASS, snapshot.importedAt));
  const home = save('polish-home', mixed.dashboard), homeClean = save('polish-home-clear', clean.dashboard);
  const sources = save('polish-sources', mixed.sources), sourcesEmpty = save('polish-sources-empty', empty.sources);
  const daily: FreshnessSource[] = [
    { source: 'muse-text-messages', family: 'text-messages', label: 'Google Messages via Muse',
      retrievedAt: stamp(1), museExportDay: stamp(1).slice(0, 10), asOf: null, viaMuse: true, coverage },
    { ...saved[3], retrievedAt: stamp(3), museExportDay: stamp(3).slice(0, 10) }
  ];
  const dailySources = [saved[0], ...daily, { ...daily[0], source: 'muse-text-messages-2',
    retrievedAt: stamp(30), museExportDay: stamp(30).slice(0, 10) }];
  const dailyReport = (source: 'text-messages' | 'messenger', retrievedAt: string, ids: string[]): MuseRecency & GraphRecency => ({
    source, coverage: 'partial', gaps: [], retrievedAt, records: ids.map((id): MuseRecency['records'][number] => ({
      chatType: 'direct', reportedChatId: id, groupName: null, nativeEvidenceVerified: false,
      participants: [{ id: `${source}-${id}`, name: `Daily Fixture ${id}` }],
      reportedLatestSentAt: null, lastActivityAt: retrievedAt }))
  });
  const dailyMuse = [dailyReport('text-messages', stamp(1), ['1', '2']), dailyReport('messenger', stamp(3), ['3', '4', '5'])];
  const dailyOptions: Parameters<typeof workspaceActivity>[0] = {
    snapshot, sources: dailySources, observations: null, suggestions: [], timeZone: 'UTC', muse: dailyMuse
  };
  const dailyActivity = workspaceActivity(dailyOptions);
  const dailyLedger = buildCoverageLedger({ snapshot, sources: dailySources, observations: null, gmail: null, graphMuse: dailyMuse, selfLinks: null },
    dailyActivity.graph, snapshot.importedAt);
  const dailyPages = renderWorkspace({ ...dailyOptions, coverageLedger: dailyLedger }, dailyActivity);
  const sourcesDaily = save('polish-sources-daily-muse', dailyPages.sources);
  const homeDaily = save('polish-home-daily-muse', dailyPages.dashboard);
  const textBuildAt = '2026-12-07T22:40:00Z', textPhone = '+12025550100';
  const groupPhones = ['+12025550101', '+12025550102'];
  const textReport = (groupName: string, gap: string, reportedName: string): MuseRecency => ({
    source: 'text-messages', coverage: 'partial', gaps: [`No messages were returned for ${gap} on this device`],
    retrievedAt: textBuildAt, records: [{
      chatType: 'group', reportedChatId: null, groupName,
      participants: groupPhones.map<MuseRecency['records'][number]['participants'][number]>((phone, index) =>
        ({ id: phone, phone, name: index === 0 ? reportedName : null })), nativeEvidenceVerified: false, reportedLatestSentAt: '2026-12-07'
    }]
  });
  const phoneOne = textReport('Fixture Book Club', '2026-12-03 through 2026-12-05', 'Bea Fixture');
  phoneOne.records.push({ chatType: 'direct', reportedChatId: null, chatName: 'Ada Fixture',
    participants: [{ id: textPhone, name: null, phone: textPhone }], nativeEvidenceVerified: false,
    reportedLatestSentAt: null, lastActivityAt: '2026-12-08T00:15:00.123456+02:00' });
  const textPages = renderWorkspace({
    snapshot: projectGoogleCSV(Buffer.from(`Name,Phone 1 - Value\nAda Fixture,${textPhone}\nBea Fixture,${groupPhones[0]}\nCy Fixture,${groupPhones[1]}\n`),
      DATA_CLASS, textBuildAt),
    observations: null, suggestions: [], timeZone: 'UTC', buildAt: textBuildAt,
    muse: [phoneOne, textReport('Fixture Reading and Discussion Group', '2026-12-05 through 2026-12-06', 'Beatrice Example')]
  });
  const textPeople = save('polish-people-muse-text', textPages.people);
  const textSources = save('polish-sources-muse-text', textPages.sources);
  const textActivity = save('polish-activity-muse-text', textPages.activity);
  const textConnections = save('polish-connections-muse-text', textPages.connections);
  const textReachOut = save('polish-reach-out-muse-text', textPages.reachOut);
  const whatsappMuse = [
    { ...textReport('Fixture Book Club', '2026-12-03 through 2026-12-05', 'Bea Fixture'),
      source: 'whatsapp' as const, inputDigest: hash('whatsapp phone one'), retrievedAt: stamp(2) },
    { ...textReport('Fixture Book Club', '2026-12-05 through 2026-12-06', 'Bea Fixture'),
      source: 'whatsapp' as const, inputDigest: hash('whatsapp phone two'), retrievedAt: stamp(1) }
  ];
  const sourcesWhatsApp = save('polish-sources-whatsapp', renderWorkspace({
    snapshot, observations: null, suggestions: [], timeZone: 'UTC', muse: whatsappMuse,
    whatsapp: readWhatsAppBatches([], whatsappMuse)
  }).sources);
  const recovery = save('save-recovery-legacy-copy', pages([]).sources);
  const review = preview('link-people.html'), html = fs.readFileSync(review, 'utf8');
  const baseline = unpackLinkPeopleData(JSON.parse(html.match(reviewData)[2]));
  const reviewWith = (name: string, change: (data: LinkPeopleData) => LinkPeopleData) =>
    save(name, renderReviewFixture(html, change(baseline)));
  const reviewEmpty = reviewWith('polish-review-empty', data => ({ ...data, rows: [], rejections: [], activeRejections: [] }));
  const reviewUnmatched = reviewWith('polish-review-unmatched', data => {
    const row = data.rows.find(row => row.inferredTarget === undefined && row.trackingKeys?.length);
    if (!row) throw new Error('Missing fictional unlinked person');
    return { ...data, rows: [{ ...row, label: 'Avery Dorian', choices: [], bulkTarget: null, warnings: [] }], rejections: [] };
  });
  const reviewExact = reviewWith('polish-review-exact', data => {
    const original = data.contacts.findIndex(candidate => candidate.id === 'c-elena');
    const candidate = data.rows.find(row => row.inferredTarget === undefined && !row.exactTargets.length &&
      row.choices.some(choice => choice.contact === original && !choice.blocked));
    if (!candidate) throw new Error('Missing fictional exact-match fixture');
    // An unlinked conversation and a directory entry with no saved address to contradict the name.
    const contact = data.contacts.length, name = 'Avery Dorian', initials = 'AD';
    const exact: LinkPeopleData = { ...data, contacts: [...data.contacts, { ...data.contacts[original], id: 'c-avery',
      key: 'example-avery-contact', name, initials, addresses: [], normalized: [], businessTag: 'example-avery' }],
      boundFacts: [...data.boundFacts, []], boundObserved: [...data.boundObserved, []], boundPrevious: [...data.boundPrevious, []],
      rows: [{ ...candidate, label: name, initials, nameMissing: undefined, warnings: [],
        choices: [{ contact, evidence: ['Same normalized name'], warnings: [], blocked: false }], bulkTarget: contact }] };
    if (exactLinkBatch(exact, []).length !== 1) throw new Error('Fictional exact match is not eligible for bulk confirmation');
    return exact;
  });
  const namesakeWarning = 'Multiple Sheet contacts have this name.';
  const reviewNamesakes = reviewWith('polish-review-namesakes', data => {
    const original = data.contacts.findIndex(candidate => candidate.id === 'c-elena');
    const candidate = data.rows.find(row => row.inferredTarget === undefined && !row.exactTargets.length &&
      row.choices.some(choice => choice.contact === original && !choice.blocked));
    if (!candidate) throw new Error('Missing fictional namesake review fixture');
    const contact: LinkPeopleData['contacts'][number] = {
      ...data.contacts[original], photo: undefined, addresses: [], normalized: []
    };
    const contacts = [contact, { ...contact, id: 'c-elena-example', key: 'example-elena', businessTag: 'example-elena' }];
    const namesakes: LinkPeopleData = { ...data, contacts, boundFacts: [[], []], boundObserved: [[], []], boundPrevious: [[], []],
      rows: [{ ...candidate, label: contact.name, initials: contact.initials, nameMissing: undefined, warnings: [],
        choices: contacts.map((_, contact): LinkChoice => ({
          contact, evidence: ['Same normalized name'], warnings: [namesakeWarning], blocked: false
        })),
        bulkTarget: null }] };
    return namesakes;
  });
  const reviewAutoJoin = reviewWith('polish-review-auto-join', data => {
    const daniel = data.contacts.findIndex(candidate => candidate.id === 'c-daniel');
    const candidate = data.rows.find(row => row.inferredTarget === undefined && !row.exactTargets.length);
    if (daniel < 0 || !candidate) throw new Error('Missing fictional automatic-join fixture');
    const text = nameMatchReasonText('nickname', 'Dan Rivera', data.contacts[daniel].name);
    const joined: LinkPeopleData['rows'][number] = { ...candidate, id: 'example-auto-join', key: 'example-auto-join-key',
      label: 'Dan Rivera', initials: 'DR', nameMissing: undefined, warnings: [], inferredTarget: daniel,
      autoJoin: { reason: 'nickname', name: 'Dan Rivera', text }, choices: [{ contact: daniel, evidence: [text], warnings: [], blocked: false }], bulkTarget: null };
    return { ...data, rows: [joined, ...data.rows] };
  });
  const autoJoins: AutoJoinSummary = { draftScope: 'example-auto-join', byReason: { 'sheet-handle': 1, nickname: 1, 'first-name-prefix': 1, 'middle-name': 1 },
    items: ([['Sky Finch', 'Morgan Finch', 'sheet-handle'], ['Dan Rivera', 'Daniel Rivera', 'nickname'], ['Tom Lindqvist', 'Tomas Lindqvist', 'first-name-prefix'],
      ['Priya S. Natarajan', 'Priya Natarajan', 'middle-name']] as const).map(([label, name, reason], index) => ({
      person: `example-auto-${index}`, contact: `example-contact-${index}`, label, contactName: name, reason,
      text: nameMatchReasonText(reason, label, name) })),
    duplicates: [{ names: ['Avery Dale', 'Robin Grove'], rowIds: ['c-avery', 'c-robin'], reason: 'shared-handle', obvious: false,
      text: 'Both rows claim the same account handle; neither claim was used.' },
    { names: ['Amara Okafor', 'Amara N. Okafor'], rowIds: ['c-amara', 'c-amara-2'], reason: 'middle-name', obvious: true,
      text: nameMatchReasonText('middle-name', 'Amara Okafor', 'Amara N. Okafor') },
    { names: ['Rowan Chen', 'Rowan Chen'], rowIds: ['c-rowan-1', 'c-rowan-2'], reason: 'same-name', obvious: false, text: 'Same name' }] };
  const sourcesAutoJoin = save('polish-sources-auto-join',
    renderWorkspace({ snapshot, sources: saved, observations: null, suggestions: [], timeZone: 'UTC',
      autoJoins, remainingIdentityPairs: autoJoins.duplicates.length }).sources);
  const mergeRowsActivity = workspaceActivity({ snapshot, sources: saved, observations: null, suggestions: [], timeZone: 'UTC' });
  const reviewMergeRows = save('polish-review-merge-rows',
    renderLinkPeoplePage({ snapshot, sources: saved, data: null, chrome: mergeRowsActivity.chrome,
      businessData: '', reachActions: mergeRowsActivity.reachOut, sheetDuplicates: autoJoins.duplicates }));
  const reviewVariant = (kind: 'unlinked' | 'linked' | 'rejected') => {
    const fixture = fictionalReviewVariant(html, kind);
    return { page: save(`polish-review-${kind}`, fixture.html), rowId: fixture.rowId };
  };
  const unlinked = reviewVariant('unlinked'), linked = reviewVariant('linked'), rejected = reviewVariant('rejected');
  const reviewLoading = save('polish-review-loading', html.replace(/<script>\(\(\)=>\{\s*const linkConflict=[\s\S]*?<\/script>/, ''));
  const storePages = renderStoreDashboard('synthetic', {
    workbookId: 'example-store', builtAt: stamp(0), peopleTab: 'Contacts', sourceDigest: 'example-store',
    window: resolvePeriod({ ...PERIOD, asOf: PERIOD.end, timeZone: 'UTC', preset: 'custom' }),
    people: [], households: [], methods: [], tags: [], direct: [], catalogue: [], history: null,
    sources: [
      { id: 'Example recent import', platform: 'messenger', status: 'partial', retrievedAt: stamp(2) },
      { id: 'Example unavailable import', platform: 'messenger', status: 'unsupported', retrievedAt: null }
    ],
    decisions: { workbookId: 'example-store', generation: 1, epoch: 1, entries: {}, operations: [],
      heads: [], legacyHeads: [], priorTargets: 0, orphans: 0,
      chart: { hide: [], show: [], business: [], person: [], combine: [], lines: { direct: true, text: true, group: false } } }
  });
  const reviewStore = save('polish-store-review-empty', storePages['link-people.html']);
  const sourcesStore = save('polish-store-source-imports', storePages['sources.html']);
  const choose = 'const row=document.querySelector(".link-row:has([data-confirm]:not(:disabled))");if(!row)throw Error("Missing review suggestion");';
  const hideDraft = choose + `const data=JSON.parse(document.getElementById('link-people-data').textContent);
    row.querySelector('[data-confirm]:not(:disabled)').click();
    const tag=data.rows.find(item=>item.id===row.id).businessTag;
    if(!window.heartbeatChartPreferences.directoryChoice(tag,null).change(true))throw Error("Could not exclude a fictional draft");
    document.dispatchEvent(new Event('heartbeat-chart-identities'));
    const hidden=document.getElementById('link-hidden-drafts');
    if(hidden.hidden||!hidden.textContent.startsWith('1 choice hidden'))throw Error("Missing hidden choice notice");`;
  const js = (body: string) => `(async()=>{${body}})()`;
  const select = (selector: string) => `document.querySelector(${json(selector)})`;
  const click = (selector: string) => `${select(selector)}.click();`;
  const show = (selector: string) => `${select(selector)}.scrollIntoView({block:'start'});`;
  // Follow the fragment on a page tall enough to scroll, then prove the heading lands below the sticky header.
  const clearsHeader = (selector: string) => `const target=${select(selector)},spacer=document.createElement('div');
    spacer.style.height='200vh';document.querySelector('main').append(spacer);location.hash='';location.hash=target.id;
    const gap=target.getBoundingClientRect().top-document.querySelector('.app-sidebar').getBoundingClientRect().bottom;
    spacer.remove();if(innerWidth<900&&gap<0)throw Error('Sticky header covers '+target.id);${show(selector)}`;
  const group = (id: string) => `location.hash='member='+encodeURIComponent(${id});
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    if(document.getElementById('link-group-scope').hidden)throw Error("Missing group scope");`;
  const shots: { page: string; name: string; script: string; init?: string }[] = [
    { page: unlinked.page, name: 'review-links-unlinked', script: `
      if(!document.querySelector('#link-rows [data-confirm]')||!document.querySelector('.link-question')?.textContent.startsWith('Who is '))
        throw Error('Missing unlinked review question or action');` },
    { page: linked.page, name: 'review-links-linked', script: `
      const panel=document.getElementById('link-linked'),item=document.getElementById(${json(linked.rowId)});
      if(panel.hidden||panel.open||!panel.contains(item)||document.querySelector('#link-rows .link-question')||
        item.querySelector('.link-status-chip')?.textContent!=='Linked'||!item.querySelector('.link-unlink'))
        throw Error('Expected a collapsed Linked section with status and Unlink, outside the question queue');
      panel.open=true;` },
    { page: linked.page, name: 'review-links-unlink-pending', script: `
      document.getElementById('link-linked').open=true;
      const item=()=>document.getElementById(${json(linked.rowId)});
      item().querySelector('.link-unlink').click();
      if(item().querySelector('.link-unlink').textContent!=='Undo unlink'||item().querySelector('.link-result').hidden)
        throw Error('Expected pending unlink with an Undo unlink action');` },
    { page: rejected.page, name: 'review-links-rejected', script: `
      const card=document.getElementById(${json(rejected.rowId)});
      if(!card?.querySelector('.link-question')?.textContent.startsWith('No Sheet match suggested for ')||
        card.querySelector('[data-confirm]'))
        throw Error('Rejected contact is still offered as a match');` },
    { page: recovery, name: 'save-recovery-file-copy', script: `(async()=>{
        const text=()=>document.querySelector('.edit-store-banner p')?.textContent;
        for(let i=0;i<100&&!text()?.includes(${json(HELPER_OPEN_COMMAND)});i++)await new Promise(done=>setTimeout(done,50));
        if(!text()?.startsWith('Read-only because Heartbeat isn’t running.')||!text().includes(${json(HELPER_OPEN_COMMAND)}))
          throw Error('Missing how to start Heartbeat: '+text());
      })()` },
    { page: recovery, name: 'save-recovery-legacy-copy',
      init: `window.fetch=async()=>Response.json({error:'token'},{status:401});
        localStorage.setItem('heartbeat.friendshipTagDraft.v1:'+JSON.stringify(['example-sheet','Contacts','c-tomas']),
        JSON.stringify({base:[],tags:['Climbing gym']}));`,
      script: `const banner=document.querySelector('.edit-store-banner');
        if(document.getElementById('workspace-save-label').textContent!=='Read-only copy'||
          banner.querySelector('p')?.textContent!==${json('Read-only. 1 change that isn’t in Heartbeat yet.')}||
          banner.querySelector('button')?.textContent!=='Move to Heartbeat'||
          banner.querySelector('a')?.origin!==${json(TRIAGE_SYNC_ORIGIN)})
          throw Error("Read-only recovery controls are missing");` },
    { page: home, name: 'home-source-alerts', script: `${show('#home-attention-heading')}
      if(document.querySelectorAll('#home-tiles a[href^="sources.html#"]').length!==2)throw Error("Missing source alerts");` },
    { page: homeClean, name: 'home-no-source-alerts', script: `${show('#home-attention-heading')}
      if(document.getElementById('home-attention-empty').hidden)throw Error("Missing clear state");` },
    { page: sources, name: 'sources-saved', script: `if(document.querySelectorAll('.fresh-card [data-source-next]:not([hidden])').length!==2)throw Error("Missing source states");` },
    { page: sources, name: 'sources-details', script: `
      const sheet = document.getElementById('source-google-sheets');
      const email = document.getElementById('source-email');
      const details = email.querySelector('details:last-child');
      const height = card => card.getBoundingClientRect().height;
      const sheetHeight = height(sheet);
      const emailHeight = height(email);
      details.querySelector('summary').click();
      if (!details.open || height(email) <= emailHeight || height(sheet) > sheetHeight + 1) {
        throw new Error('Opening Gmail details must not stretch the Google Sheet card.');
      }
      ${show('#source-email')}` },
    { page: sources, name: 'sources-unknown-date', script: show('#source-muse') +
      `if(document.querySelector('#source-muse [data-source-state]').dataset.sourceState!=='unknown')throw Error("Missing unknown date");` },
    { page: sources, name: 'sources-refresh-steps', script: click('#source-text-messages details:first-child summary') + show('#source-text-messages') },
    { page: sources, name: 'sources-muse-text-steps', script: `
      const card=document.getElementById('source-text-messages');
      const guide=[...card.querySelectorAll('summary')].find(row=>row.textContent==='Use Muse on your device');
      if(!guide?.parentElement.textContent.includes('--muse'))throw Error('Missing Muse text import steps');
      guide.click();
      guide.scrollIntoView({block:'center'});` },
    { page: sourcesDaily, name: 'sources-daily-muse', script: `
      const section=document.getElementById('source-coverage'), warnings=[...section.querySelectorAll('[data-muse-retrieved]')];
      if(warnings.length!==2||!warnings[0].hidden||warnings[1].hidden||
        !warnings[1].textContent.includes('Sync the Muse folder from Drive')||
        !section.textContent.includes('No dated Muse export saved.')||section.scrollWidth>section.clientWidth)
        throw Error('Expected fresh, stale and missing daily export states without overflow');
      ${show('#source-coverage')}` },
    { page: sourcesDaily, name: 'sources-daily-muse-cards', script: `
      const state=id=>document.querySelector('#source-'+id+' [data-source-state]').dataset.sourceState;
      if(state('text-messages')!=='recent'||state('muse')!=='stale')
        throw Error('A retained text archive must not hide a current export');
      ${show('#source-text-messages')}` },
    { page: homeDaily, name: 'home-daily-muse', script: `
      const alerts=[...document.querySelectorAll('#home-tiles a[href^="sources.html#"]')];
      if(alerts.length!==1||!alerts[0].textContent.includes('Messenger Muse export is stale'))
        throw Error('Only the stale daily platform should need attention');
      alerts[0].scrollIntoView({block:'center'});` },
    { page: textSources, name: 'sources-muse-text-coverage', script: `
      const about=document.querySelector('.about-data');
      about.open=true;
      if(!about.textContent.includes('Activity is unknown for dates Muse could not read.') ||
        !about.textContent.includes('Dates not covered by any report: Dec 5, 2026.') ||
        !about.textContent.includes('No messages were returned for Dec 3, 2026 through Dec 5, 2026') ||
        [...about.querySelectorAll('h4')].map(row=>row.textContent).join(',')!=='File 1,File 2')
        throw Error('Expected the shared gap and one note per file');
      about.scrollIntoView({block:'center'});` },
    { page: textPeople, name: 'people-muse-text-date',
      init: `Date = class extends Date { constructor(value = ${json(textBuildAt)}) { super(value); } };`,
      script: `const date = document.querySelector('[data-name="Ada Fixture"] [data-contact-day]');
      if (date?.dateTime !== '2026-12-08' || date?.textContent !== 'Dec 8, 2026')
        throw Error('People must show the reported text date even before that day starts locally');` },
    { page: textPeople, name: 'people-muse-text-duplicates', script: show('.people-duplicates') },
    { page: textActivity, name: 'activity-muse-text-disclosure', script: `
      const about=document.querySelector('.about-data');
      const label=[...about.querySelectorAll('details > summary')]
        .find(row=>row.textContent==='Google Messages activity reported by Muse');
      about.open=true;
      label.click();
      if(!label.parentElement.open||!label.parentElement.textContent.includes('Latest contact reported: Dec 8, 2026')||
        label.parentElement.textContent.includes('T00:15:00'))
        throw Error('Expected the source-local day without a timestamp in the Muse activity disclosure');
      label.scrollIntoView({block:'center'});` },
    { page: textConnections, name: 'connections-muse-text-other-title', script: `
      const model=JSON.parse(document.getElementById('connections-data').textContent);
      const id=model.nodes.find(row=>row.label==='Bea Fixture').id;
      location.hash='connection='+encodeURIComponent(id);
      const alias=await new Promise((resolve,reject)=>{
        let frames=0;
        const find=()=>{
          const row=document.querySelector('#connection-detail .connection-chat-alias');
          if(row?.checkVisibility())resolve(row);
          else if(++frames===60)reject(Error('Expected visible alternate text group title'));
          else requestAnimationFrame(find);
        };
        requestAnimationFrame(find);
      });
      if(!alias.textContent.startsWith('Also called Fixture')||alias.scrollWidth>alias.clientWidth)
        throw Error('Expected an unclipped alternate title');
      const names=alias.nextElementSibling;
      if(names?.textContent!=='Names reported by Muse: Bea Fixture, Beatrice Example'||names.scrollWidth>names.clientWidth)
        throw Error('Expected both unclipped names reported by the phones');
      const heading=document.getElementById('connection-name'),summary=document.getElementById('connection-summary');
      const focusStyle=getComputedStyle(heading);
      if(!heading.matches(':focus-visible') || summary.getBoundingClientRect().top-heading.getBoundingClientRect().bottom
        <=parseFloat(focusStyle.outlineWidth)+parseFloat(focusStyle.outlineOffset))
        throw Error('Expected the heading focus outline to clear the contact summary');
      alias.scrollIntoView({block:'center'});` },
    { page: textReachOut, name: 'reach-out-muse-text-day', init: fixtureClock('2027-01-15T18:00:00.000Z'), script: `
      const rows=()=>[...document.querySelectorAll('#reach-out-list .reach-out-item')];
      let row=rows().find(item=>item.querySelector('.reach-out-card-title').textContent.includes('Ada Fixture'));
      if(!row){
        document.getElementById('reach-out-show-more').click();
        row=rows().find(item=>item.querySelector('.reach-out-card-title').textContent.includes('Ada Fixture'));
      }
      if(!row?.querySelector('.reach-out-age')?.textContent.includes('Last contacted Dec 8, 2026'))
        throw Error('Expected the day in the contact summary across years');
      const label=row.querySelector('summary[aria-label^="Contact dates and why"]');
      label.click();
      if(!label.parentElement.textContent.includes('Dec 8')||
        /12:15|AM|PM/.test(label.parentElement.textContent))throw Error('Expected a day without a time');
      label.scrollIntoView({block:'center'});` },
    { page: sourcesWhatsApp, name: 'sources-whatsapp', script: click('#source-whatsapp details:first-child summary') +
      `const card=${select('#source-whatsapp')};
      if(!card.textContent.includes('Muse phone file 1')||!card.textContent.includes('Muse phone file 2')||
        !card.textContent.includes('1 chat record'))throw Error('Missing merged WhatsApp phone files');
      card.scrollIntoView({block:'center'});` },
    { page: sourcesWhatsApp, name: 'sources-whatsapp-gaps', script: `
      const about=document.querySelector('.about-data');
      about.open=true;
      if(!about.textContent.includes('WhatsApp via Muse')||
        [...about.querySelectorAll('h4')].map(row=>row.textContent).join(',')!=='Muse phone file 1,Muse phone file 2')
        throw Error('Missing separate WhatsApp gap notes');
      about.scrollIntoView({block:'center'});` },
    { page: sourcesEmpty, name: 'sources-empty-and-import', script: click('.source-more summary') +
      `if(document.querySelector('.app-sheet-status').textContent.includes('Using saved Sheet'))throw Error("Empty page has a saved Sheet");` },
    { page: sourcesStore, name: 'sources-mixed-imports', script: click('#source-messenger details:last-child summary') + show('#source-messenger') +
      `const card=document.getElementById('source-messenger');
      if(card.querySelector('[data-source-state]').dataset.sourceState!=='recent' ||
        !card.querySelector('.source-facts').textContent.includes('1 usable save'))throw Error("Unavailable import counted as a usable save");` },
    { page: sourcesStore, name: 'sources-messenger-import', script:
      click('#source-messenger details:first-child summary') + show('#source-messenger') +
      `const steps=document.querySelectorAll('#source-messenger details[open] .import-steps li');
      if(!['Facebook Accounts Center','Download your information','Facebook profile'].every(label=>steps[0]?.textContent.includes(label)) ||
        !['Messages only','All time','JSON','low media quality'].every(label=>steps[1]?.textContent.includes(label)))
        throw Error("Messenger guide must lead with the Facebook Messages export");` },
    { page: preview('review-saved-links.html'), name: 'review-saved-links',
      script: `const notice=document.querySelector('[aria-labelledby="saved-link-attention"]');
        if(notice.querySelectorAll('li').length!==2||!notice.textContent.includes('now appear as separate people'))
          throw Error("Saved links needing attention should explain each decision");` },
    { page: review, name: 'review-comparison', script: choose +
      `if(!row.textContent.includes('Chidi Okafor')||!row.textContent.includes('Observed and saved email or phone differ'))
        throw Error("Ambiguous pair should explain the conflicting address");
      row.scrollIntoView({block:"nearest"});` },
    { page: review, name: 'review-saved', script: choose + 'row.querySelector("[data-confirm]:not(:disabled)").click();' },
    { page: review, name: 'review-hidden-draft', script: hideDraft + 'window.scrollTo(0,0);' },
    { page: review, name: 'review-partial-export', script: hideDraft +
      `const other=document.querySelector('.link-row [data-confirm=c-elena]:not(:disabled)');
      if(!other)throw Error("Missing the second fictional draft");
      other.click();
      HTMLAnchorElement.prototype.click=function(){};
      document.getElementById('link-export').click();
      if(!document.getElementById('link-status').textContent.includes('1 hidden choice was left out.'))throw Error("Missing download disclosure");
      window.scrollTo(0,0);` },
    { page: review, name: 'review-none-of-these', script: choose + 'row.querySelector("[data-none]").click();' +
      'const saved=document.getElementById(row.id);if(!saved.querySelector(".link-result")||saved.querySelector("details"))' +
      'throw Error("The no-match decision should be shown without another search");' },
    { page: review, name: 'review-skipped', script: choose + 'row.querySelector("[data-skip]").click();' +
      click('#link-skipped summary') + 'window.scrollTo(0,0);' },
    { page: reviewUnmatched, name: 'review-unmatched', script: show('#link-unmatched-title') },
    { page: reviewUnmatched, name: 'review-unmatched-find', script: click('.link-unmatched-actions [aria-controls]') +
      `const input=document.querySelector('.link-unmatched-card input');
      if(document.activeElement!==input)throw Error("Find should focus inline search");
      input.value='Elena';input.dispatchEvent(new Event('input'));
      ${show('#link-unmatched-title')}` },
    { page: reviewUnmatched, name: 'review-unmatched-undo', script:
      `Array.from(document.querySelectorAll('.link-unmatched-actions button')).find(
        button=>button.textContent==='Not someone I track').click();
      if(!document.getElementById('link-not-tracking').open||document.activeElement?.textContent!=='Undo')
        throw Error("Missing tracking undo");
      ${show('#link-not-tracking')}` },
    { page: reviewNamesakes, name: 'review-search', script: 'const row=document.querySelector(".link-row:has([data-confirm=c-elena]):has(input[type=search])");' +
      'if(!row)throw Error("Missing searchable pair");row.querySelector("details").open=true;' +
      'row.querySelector("input").value="Elena";row.querySelector("input").dispatchEvent(new Event("input"));' +
      `const detail=row.querySelector('details'),matches=detail.querySelectorAll('li.link-side');
      const ids=['c-elena','c-elena-example'];
      if(matches.length!==2||ids.some((id,i)=>!Array.from(matches[i].querySelectorAll('small')).some(
        line=>line.textContent==='Contact ID: '+id)))throw Error("Missing distinguishable namesakes");
      if(Array.from(matches).some(match=>match.querySelector('.link-warning')?.textContent!==${json(namesakeWarning)}))
        throw Error("Namesakes should show only the duplicate-name warning");
      if(matches[0].textContent.replace('Contact ID: '+ids[0],'')!==matches[1].textContent.replace('Contact ID: '+ids[1],'')||
        Array.from(matches).some(match=>match.querySelector('[data-confirm]:disabled')||
          match.querySelector('.link-evidence').textContent!=='Matching names'))
        throw Error("Namesake matches should differ only by contact ID");` +
      'row.querySelector("details").scrollIntoView({block:"start"});' },
    { page: reviewExact, name: 'review-exact-preview', script: click('#link-exact-preview summary') +
      `if(document.getElementById('link-confirm-exact').disabled)throw Error("Missing exact match");` },
    { page: reviewExact, name: 'review-exact-saved', script: click('#link-exact-preview summary') + click('#link-confirm-exact') +
      `if(document.getElementById('link-undo-all').disabled ||
        document.getElementById('link-status').textContent!=='1 exact match accepted.')throw Error("Missing accepted batch and undo");` },
    { page: reviewExact, name: 'review-exact-undo-blocked', script: click('#link-exact-preview summary') + click('#link-confirm-exact') +
      `const tag=JSON.parse(document.getElementById('link-people-data').textContent).rows[0].businessTag;
      if(!window.heartbeatChartPreferences.directoryChoice(tag,null).change(true))throw Error("Could not save the fictional business exclusion");
      document.dispatchEvent(new Event('heartbeat-chart-identities'));
      if(document.getElementById('link-status').textContent!=='1 new choice saved.' ||
        document.getElementById('link-hidden-drafts').hidden ||
        document.getElementById('link-undo-note').hidden ||
        !document.getElementById('link-undo-all').disabled)throw Error("Missing blocked undo state");` },
    { page: review, name: 'review-group', script: choose + group('row.id') +
      `if(document.querySelectorAll('#link-rows .link-row').length!==1)throw Error("Group scope should show one person");` },
    { page: review, name: 'review-group-empty', script: group(json('example-absent-member')) +
      `if(!document.querySelector('#link-rows .ui-empty')?.textContent.includes('No links to review for this group.'))throw Error("Missing empty group state");` },
    { page: reviewEmpty, name: 'review-empty', script: `if(!document.querySelector('#link-rows .ui-empty') ||
      !document.querySelector('[data-nav-count="link-people"]').hidden)throw Error("Missing empty state");` },
    { page: reviewStore, name: 'review-store-empty', script: 'if(!document.querySelector(".ui-empty"))throw Error("Missing store empty state");' },
    { page: reviewAutoJoin, name: 'review-auto-join', script: `const auto=document.getElementById('link-auto');
      if(auto.hidden||!auto.querySelector('summary').textContent.includes('Joined automatically'))throw Error("Missing automatic joins");
      auto.open=true;
      if(!auto.textContent.includes('Dan is a nickname for Daniel, same last name'))throw Error("Missing plain-words reason");
      ${show('#link-auto')}` },
    { page: reviewAutoJoin, name: 'review-auto-join-separated', script: `const auto=document.getElementById('link-auto');auto.open=true;
      Array.from(auto.querySelectorAll('button')).find(button=>button.textContent==='Not the same').click();
      if(!document.getElementById('link-auto').textContent.includes('Separation draft saved'))throw Error("Missing separation draft");
      ${show('#link-auto')}` },
    { page: sourcesAutoJoin, name: 'sources-auto-join', script: `const section=document.getElementById('joined-automatically');
      if(!section||section.querySelectorAll('[data-auto-reject]').length!==4||!section.textContent.includes('Saved handle: 1')||
        !section.querySelector('a[href="link-people.html#merge-rows"]'))throw Error("Missing saved-handle join or review link");
      ${clearsHeader('#joined-automatically')}` },
    { page: reviewMergeRows, name: 'review-merge-rows', script: `const rows=document.getElementById('merge-rows');
      if(!rows||!rows.textContent.includes('Likely duplicate:')||!rows.textContent.includes('Needs review: Both rows claim the same account handle'))
        throw Error("Missing duplicate review states");
      ${clearsHeader('#merge-rows')}` },
    { page: reviewLoading, name: 'review-loading', script: 'if(!document.querySelector("#link-rows .link-loading"))throw Error("Missing loading state");' },
    { page: review, name: 'review-read-error', init: `const get=Storage.prototype.getItem;
      Storage.prototype.getItem=function(key){if(key.startsWith('heartbeat.linkPeople.v1:'))return '{';return get.call(this,key);};`,
      script: 'if(!document.getElementById("link-error"))throw Error("Missing error state");' }
  ];
  const narrow = [
    { page: sources, name: 'sources-mobile-menu', script: click('.app-menu') +
      `const current=document.querySelector('#app-nav [aria-current=page]');
      if(current.textContent.trim()!=='Sources'||current.querySelector('.ui-attention').hidden||
        document.querySelector('.app-menu').getAttribute('aria-expanded')!=='true')throw Error("Missing Sources in mobile navigation");` },
    { page: review, name: 'review-mobile-details', script: click('.app-mobile-search') +
      `const input=document.getElementById('app-query');input.value='Elena';input.dispatchEvent(new Event('input'));
      document.querySelector('#app-results button').click();
      const sheet=document.getElementById('app-mobile-details'),close=sheet.querySelector('[data-close]');
      if(!sheet.open||document.activeElement!==close||!close.title||!close.getAttribute('aria-label'))
        throw Error("Mobile detail sheet did not open and focus its named close control");` }
  ];
  const shotAt = ({ page, name, script, init }: typeof shots[number], width: number, height: number): Shot => ({
    page, width, height, offline: true, init: `localStorage.clear();\n${init ?? ''}`,
    script: js(`${script}
      if(document.documentElement.scrollWidth>innerWidth)throw Error("Page overflows");
      if(innerWidth===390)for(const control of document.querySelectorAll(
        'main :is(button,input,summary),.link-row a.ui-button,.link-row footer a,.source-guide-link,#app-nav a,.app-brand-row :is(button,a),#app-mobile-details button')){
        if(!control.checkVisibility({visibilityProperty:true}))continue;
        const target=control.matches('input[type=checkbox],input[type=radio]') ? control.labels?.[0] ?? control : control;
        const box=target.getBoundingClientRect();
        if(box.width&&(box.width<44||box.height<44))
          throw Error("Small touch target ("+box.width+"x"+box.height+"): "+target.outerHTML.slice(0,240));
      }`),
    clips: [{ file: `${name}-${width}x${height}.png` }],
    checkControls: name === 'review-comparison' && width === 1440
  });
  return [...shots.flatMap(shot => [shotAt(shot, 1440, 900), shotAt(shot, 390, 844)]),
    ...narrow.map(shot => shotAt(shot, 390, 844))];
}

async function captureHelper(output: string, focus?: 'contact-retry' | 'household') {
  const snapshot = projectPreviewSheet(Buffer.from(json(sheet())), DATA_CLASS, RETRIEVED);
  const maya = snapshot.contacts.find(contact => contact.id === 'c-maya');
  if (!maya) throw new Error('Missing fictional photo owner');
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYkhcAAANMAXNaBvWFAAAAAElFTkSuQmCC', 'base64');
  const photo = { key: 'synthetic', file: 'portrait.png', bytes, digest: hash(bytes) };
  const owner = { name: 'Example Owner', id: '100001' };
  const graph = connectionModel({ observations: null, contacts: snapshot.contacts, timeZone: 'UTC',
    muse: [{ source: 'instagram', retrievedAt: RETRIEVED, selfIds: [owner.id],
      records: PEOPLE.filter(([, , email, , household]) => email && !household).slice(0, 4).map(([, , email], i) => ({
        chatType: 'one_to_one', reportedChatId: String(300000 + i), reportedLatestSentAt: '2022-10-13T18:00:00Z',
        participants: [owner, { name: email, id: String(200000 + i) }]
      })) }] });
  graph.linkedPhotos.push(photo);
  graph.contactPhotos = new Map([[maya.sourceKey, photo.file]]);
  graph.contactPortraitKeys = new Map([[maya.sourceKey, 'synthetic-portrait-account']]);
  const pages = renderWorkspace({ snapshot, graph, observations: null, suggestions: [], timeZone: 'UTC' });
  const portraitTag = renderTriagePage({
    snapshot: { ...snapshot, contacts: [{ ...maya, sheet: { ...maya.sheet, friendshipTags: [] } }] },
    graph, observations: null, photoFor: () => `data:image/png;base64,${bytes.toString('base64')}`
  });
  const duplicateSheet = sheet(), duplicateRows = duplicateSheet.tabs[0].values;
  duplicateRows.push(['c-maya-copy', 'Maya Rivera', '[]', duplicateRows[1][3], '[]', '[]', '[20]', '', '']);
  const duplicateSnapshot = projectPreviewSheet(Buffer.from(json(duplicateSheet)), DATA_CLASS, RETRIEVED);
  const duplicateOptions: Parameters<typeof renderWorkspace>[0] = {
    snapshot: duplicateSnapshot, observations: null, suggestions: [], timeZone: 'UTC'
  };
  const duplicateActivity = workspaceActivity(duplicateOptions);
  const duplicatePages = renderWorkspace(duplicateOptions, duplicateActivity);
  const privatePages = new Map([
    ['/dashboard.html', pages.dashboard], ['/people.html', pages.people], ['/sources.html', pages.sources],
    ['/triage.html', renderTriagePage({ snapshot, observations: null })], ['/portrait-tag.html', portraitTag],
    ['/duplicate-people.html', duplicatePages.people],
    ['/link-people.html', renderLinkPeoplePage({ snapshot: duplicateSnapshot, sources: [], chrome: duplicateActivity.chrome,
      data: null, businessData: '', reachActions: null })]
  ].map(([name, html]) => [name, withHelperUI(html)] as const));
  const key = 'heartbeat.friendshipStatusDraft.v1:' + json(['example-sheet', 'Contacts', 'c-maya']);
  const draft = json({ faith: { before: false, after: true }, editedAt: RETRIEVED });
  const paused = TRIAGE_SYNC_KEY + '.paused.' + json(['example-sheet', 'Contacts']);
  const household = { id: 'hh-rivera', name: 'Rivera household', members: ['c-maya', 'c-daniel'],
    notes: 'Ask about the neighborhood garden.' };
  const portraitKey = 'heartbeat.wrongPhoto.v1:synthetic-portrait-account';
  let portraitEdit: string | null = null;
  const mergeEdits = new Map<string, string>();
  let revision = 1;
  let sheetMerged = false;
  const mergeState = () => sheetMerged ? { aliasRevision: 'b'.repeat(64), mergedIds: ['c-maya-copy'] } :
    { aliasRevision: sheetAliasRevision(snapshot.sheet), mergedIds: [] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', TRIAGE_SYNC_ORIGIN);
    const html = privatePages.get(url.pathname);
    if (html && req.method === 'GET') { res.setHeader('content-type', 'text/html'); res.end(html); return; }
    res.setHeader('content-type', 'application/json');
    switch (`${req.method} ${url.pathname}`) {
      case `GET ${EDIT_STORE_PATH}`:
        res.end(json({ kind: 'heartbeat-edits', importVersion: EDIT_STORE_IMPORT_VERSION, revision, imported: [],
          entries: {
            ...(!url.searchParams.has('since') && /[?&](?:pending=1|resume-sheet)\b/.test(req.headers.referer ?? '') ? { [key]: draft } : {}),
            ...Object.fromEntries(mergeEdits),
            ...(portraitEdit === null ? {} : { [portraitKey]: portraitEdit })
          },
          changes: {} }));
        break;
      case `POST ${EDIT_STORE_IMPORT_PATH}`:
        req.resume(); res.end(json({ revision, added: 0, kept: 0, already: false, unchanged: 0, skipped: 0, skippedKeys: [] })); break;
      case `POST ${EDIT_STORE_PATH}`: {
        req.setEncoding('utf8');
        let body = '';
        req.on('data', (chunk: string) => { body += chunk; });
        req.on('end', () => {
          const edit = JSON.parse(body);
          if (edit.key === portraitKey) {
            if (edit.expected !== portraitEdit) { res.writeHead(409); res.end(json({ current: portraitEdit, revision })); return; }
            portraitEdit = edit.value;
          }
          if (/^heartbeat\.sheetMerge\.separate\.[a-f0-9]{64}$/.test(edit.key)) {
            const current = mergeEdits.get(edit.key) ?? null;
            if (edit.expected !== current) { res.writeHead(409); res.end(json({ current, revision })); return; }
            if (edit.value === null) mergeEdits.delete(edit.key);
            else mergeEdits.set(edit.key, edit.value);
          }
          res.end(json({ ok: true, revision: ++revision }));
        });
        break;
      }
      case 'GET /v1/status':
        res.end(json({ kind: 'heartbeat-triage-sync', spreadsheetId: 'example-sheet',         selectedTab: 'Contacts', writes: true,
          ...mergeState() })); break;
      case 'POST /v1/sheet-merges/review':
        req.resume(); res.end(json({ state: 'ready', reviewed: 'a'.repeat(64), rows: [2, 16], names: ['Maya Rivera', 'Maya Rivera'],
          statuses: [true, false], writable: true })); break;
      case 'POST /v1/sheet-merges/commit':
        req.resume(); sheetMerged = true;
        res.end(json({ state: 'saved', message: 'Rows merged.', ...mergeState() })); break;
      case 'GET /v1/saves':
        res.end(json({ saves: [{ id: 'example-save', ...(sheetMerged ? { kind: 'merge', summary: 'Duplicate rows merged' } :
          { kind: 'tags', summary: 'Friendship tags and Christian status' }),
          state: 'saved', at: new Date().toISOString(), undoable: true }] })); break;
      case 'GET /v1/households':
        res.end(json({ households: household.members.includes(url.searchParams.get('contact') ?? '') ? [household] : [] })); break;
      case 'GET /v1/households/check':
        res.end(json({ generation: 'synthetic', spreadsheetId: 'example-sheet', selectedTab: 'Contacts' })); break;
      case 'POST /v1/households/check':
        req.resume(); res.end(json({ checked: true })); break;
      case 'POST /v1/households/commit':
        req.setEncoding('utf8');
        let body = '';
        req.on('data', (chunk: string) => { body += chunk; });
        req.on('end', () => {
          const { creationId, edit } = JSON.parse(body);
          if (edit.name === 'New household') res.end(json({ state: 'saved', household: { ...edit, id: 'hh-' + creationId } }));
          else res.end(json(edit.name === household.name ? { state: 'saved', household } :
            { state: 'unverified', message: 'Could not confirm the household in the Sheet.' }));
        });
        break;
      case 'POST /v1/changes':
        req.resume(); res.end(json({ results: [{ contactId: 'c-maya', state: 'not-sent', notWritten: true,
          columnApproval: 'a'.repeat(43), message: 'Your Sheet needs a Christian status column.' }] })); break;
      default:
        res.writeHead(404); res.end(json({ error: 'not_found' }));
    }
  });
  const origin = new URL(TRIAGE_SYNC_ORIGIN);
  // Bind before starting Chromium so this fixture never opens a running owner's helper.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port: Number(origin.port), host: origin.hostname, exclusive: true }, resolve);
  });
  try {
    const shot = (page: string, name: string, width: number, height: number, script: string, init = ''): Shot => ({
      page: TRIAGE_SYNC_ORIGIN + '/' + page, width, height, init: 'if(window===top){localStorage.clear();' + init + '}',
      clips: [{ file: `save-recovery-${name}-${width}x${height}.png` }],
      script: `(async()=>{
        const $=selector=>document.querySelector(selector);
        const until=async (read,description)=>{const end=Date.now()+4000;
          while(Date.now()<end){const value=read();if(value)return value;
            await new Promise(resolve=>setTimeout(resolve,25));}
          throw Error('Missing '+description);};
        const wait=selector=>until(()=>{const node=$(selector);return node?.getClientRects().length&&node;},selector);
        ${script}
        if(document.documentElement.scrollWidth>innerWidth)throw Error('Page overflows');
      })()`
    });
    const contactRetryShots = ([width, height]: number[]) => {
      return [
        ...[true, false].map(present => shot('people.html', present ? 'contact-retry-present' : 'contact-retry-different', width, height, `
          const maya=window.heartbeatWorkspace.people.find(person=>person.id==='c-maya');
          maya.contact=null;
          $('.contact-select[data-person="c-maya"]').click();
          const area=$('#contact-inspector .app-contact'), entered='new.maya@example.invalid';
          const current=${json(present ? 'new.maya@example.invalid' : 'different.maya@example.invalid')};
          const originalFetch=window.fetch.bind(window);
          let calls=0,statusRefreshed=false;
          window.fetch=async(url,options)=>{
            if(url==='/v1/status'){
              const response=await originalFetch(url,options);
              statusRefreshed=true;
              return response;
            }
            if(url!=='/v1/contact-methods')return originalFetch(url,options);
            const body=JSON.parse(options.body);
            if(body.contactId!=='c-maya'||body.spreadsheetId!=='example-sheet'||body.selectedTab!=='Contacts'||
              body.email!==entered||body.before.emails.length||body.before.phones.length)
              throw Error('Unexpected contact request');
            if(++calls===1)return Promise.reject(new TypeError('Synthetic lost response'));
            if(calls!==2)throw Error('Unexpected automatic retry');
            return Promise.resolve(Response.json({state:'conflict',notWritten:true,contact:{emails:[current],phones:[]},
              message:${json(present ? 'This contact info is already in your Sheet.' :
                'Your Sheet does not contain all the contact info you entered. Review what is shown before trying again.')}}));
          };
          await wait('.app-contact-add');
          window.dispatchEvent(new Event('focus'));
          await until(()=>statusRefreshed,'helper status refresh');
          $('.contact-select[data-person="c-daniel"]').click();
          $('.contact-select[data-person="c-maya"]').click();
          (await wait('.app-contact-add')).click();
          const form=area.querySelector('form'),save=form.querySelector('[type=submit]');
          form.elements.email.value=entered;
          save.click();
          await until(()=>calls===1&&!save.disabled,'lost response');
          save.focus();
          save.click();
          const status=await until(()=>area.querySelector('.app-contact-status')?.textContent?.includes(${json(
            present ? 'already in your Sheet' : 'does not contain all the contact info')})&&
            area.querySelector('.app-contact-status'),'retry status');
          if(area.querySelector('.ci-value')?.textContent!==current||
            area.querySelector('.app-contact-undo,.app-contact-form')||document.activeElement!==status)
            throw Error('The retry must show the verified read-back without offering a save or Undo');
          status.scrollIntoView({block:'nearest'});`)),
        shot('people.html', 'contact-postal-only', width, height, `
          const maya=window.heartbeatWorkspace.people.find(person=>person.id==='c-maya');
          maya.contact=window.heartbeatContactInfo.unpack([[],['10 Example Lane, Example City']]);
          $('.contact-select[data-person="c-maya"]').click();
          const address=await wait('#contact-inspector .ci-postal summary');
          address.click();
          const add=await wait('#contact-inspector .app-contact-add');
          if(add.closest('.app-contact').querySelector('.ci-empty'))throw Error('Postal address should remain visible');
          address.scrollIntoView({block:'nearest'});`)
      ];
    };
    if (focus === 'contact-retry') {
      await capture([[1440, 900], [390, 844]].flatMap(contactRetryShots), output);
      return;
    }
    const wrongPhotoShot = (width: number, height: number) =>
      shot('people.html', 'wrong-photo', width, height, `
        const select=doc=>[...doc.querySelectorAll('.contact-select')].find(row=>row.dataset.person==='c-maya').click();
        select(document);
        const button=await wait('[data-wrong-photo]'),badge=$('#selected-avatar [data-person-portrait]');
        await badge.querySelector('img').decode();
        if(button.textContent==='Undo')button.click();
        if(button.disabled||button.textContent!=='Wrong photo'||badge.hasAttribute('data-portrait-hidden'))
          throw Error('Wrong photo is not available for a saved portrait');
        button.click();
        if(button.textContent!=='Undo'||!badge.hasAttribute('data-portrait-hidden'))throw Error('Portrait was not removed');
        const fresh=document.createElement('iframe');fresh.hidden=true;fresh.src='people.html';
        await new Promise(resolve=>{fresh.onload=resolve;document.body.append(fresh);});
        if(!fresh.contentDocument.querySelector('[data-person-portrait]').hasAttribute('data-portrait-hidden'))
          throw Error('A freshly opened page showed the removed portrait');
        fresh.remove();
        const checkTagPortraits=async hidden=>{
          const tag=document.createElement('iframe');tag.hidden=true;tag.src='portrait-tag.html';
          await new Promise(resolve=>{tag.onload=resolve;document.body.append(tag);});
          try{
            const doc=tag.contentDocument;
            const check=async (selector,label)=>{
              const avatar=await until(()=>doc.querySelector(selector),label);
              await avatar.querySelector('img').decode();
              if(avatar.hasAttribute('data-portrait-hidden')!==hidden||
                (tag.contentWindow.getComputedStyle(avatar.querySelector('img')).display==='none')!==hidden)
                throw Error(label+' did not follow the saved portrait correction');
            };
            await check('[data-contact-id="c-maya"] .tag-avatar','Tag portrait');
            doc.getElementById('tag-quick-link').click();
            await check('#quick-avatar[data-id="c-maya"]','Quick Tag portrait');
          }finally{tag.remove();}
        };
        ${width >= 900 ? 'await checkTagPortraits(true);' : ''}
        button.click();
        if(button.textContent!=='Wrong photo'||badge.hasAttribute('data-portrait-hidden'))throw Error('Undo did not restore the portrait');
        ${width >= 900 ? 'await checkTagPortraits(false);' : ''}
        button.click();`);
    const reachOutShot = (width: number, height: number, confirmation = false) =>
      shot('dashboard.html', confirmation ? 'reach-out-confirmation' : 'reach-out', width, height, `
        const done=await wait(${json(confirmation ? '#reach-out-list .reach-out-item:last-child [data-reach-out-done]' :
          '#reach-out-list [data-reach-out-done]')});
        const label=await wait('#workspace-save-label');
        done.click();
        const panel=$('.reach-out-panel'),message=$('#reach-out-status');
        if(label.textContent!=='All changes saved'||!message.textContent.includes('Marked reached out')||
          panel.querySelector('#reach-out-save, #reach-out-save-status')||
          /Saved in this browser|Save reach-outs/.test(panel.textContent))throw Error('Reach out did not use shared saving');
        const undo=await wait('#reach-out-undo'),heading=$('.reach-out-heading');
        await Promise.allSettled(panel.getAnimations({subtree:true}).map(animation=>animation.finished));
        const narrow=matchMedia('(max-width: 899px)').matches;
        const sidebar=$('.app-sidebar');
        const frame=${confirmation ? "await wait('#reach-out-list [data-reach-out-id]:focus-within')" : 'heading'};
        if(narrow)window.scrollBy({top:frame.getBoundingClientRect().top-sidebar.getBoundingClientRect().bottom-12,behavior:'instant'});
        const visible=(node,top=0)=>{
          const rect=node.getBoundingClientRect();
          return rect.top>=top&&rect.bottom<=innerHeight&&rect.left>=0&&rect.right<=innerWidth&&rect.height>0;
        };
        const contentTop=narrow?sidebar.getBoundingClientRect().bottom:0;
        if(!visible(label)||!(${confirmation ? 'visible(frame,contentTop)&&visible(message,contentTop)' :
          'visible(heading,contentTop)&&visible(undo,contentTop)&&(narrow||visible(message))'}))
          throw Error('Reach out evidence is outside the visible viewport');`);
    const shots = [reachOutShot(390, 844, true), ...[[1440, 900], [390, 844]].flatMap(([width, height]) => [
      reachOutShot(width, height),
      shot('link-people.html', 'sheet-merge-review', width, height, `
        const panel=await wait('main .app-merge-panel:not([hidden])');
        const action=(root,text)=>[...root.querySelectorAll('button')].find(button=>button.textContent===text);
        action(panel,'Keep separate').click();
        if(action(panel,'Merge rows'))throw Error('Kept-separate row still offered a merge');
        const response=await fetch(${json(EDIT_STORE_PATH)});
        const {entries}=await response.json();
        if(!Object.entries(entries).some(([key,value])=>key.startsWith('heartbeat.sheetMerge.separate.')&&value==='yes'))
          throw Error('The helper did not persist Keep separate');
        const reopened=document.createElement('iframe');reopened.hidden=true;reopened.src='link-people.html';
        try{
          document.body.append(reopened);
          const other=await until(()=>reopened.contentDocument?.querySelector('main .app-merge-panel:not([hidden])'),'reopened Review links');
          if(action(other,'Merge rows')||!action(other,'Show kept separate'))throw Error('Keep separate was lost when reopened');
        }finally{reopened.remove();}
        action(panel,'Show kept separate').click();
        action(panel,'Review again').click();
        const merge=await wait('main .app-merge-panel .ui-primary');
        if(merge.textContent!=='Merge rows')throw Error('Missing duplicate row action');
        merge.click();
        await wait('#app-sheet-merge fieldset:not([hidden])');
        if(!$('#app-sheet-merge').open||!$('#app-sheet-merge [name=samePerson]').required)
          throw Error('Merge requires a same-person decision');
        for(const choice of document.querySelectorAll('#app-sheet-merge label')){
          const control=choice.querySelector('input').getBoundingClientRect(),label=choice.getBoundingClientRect();
          if(control.width!==20||control.left!==label.left||label.height<44)
            throw Error('Merge choices need aligned controls and touch-sized labels');
        }`),
      shot('duplicate-people.html', 'sheet-merge-side-panel', width, height, `
        (await wait('[data-contact] [data-person="c-maya"]')).click();
        const merge=await wait('.app-selection .app-merge-panel .ui-primary');
        if(merge.textContent!=='Merge rows')throw Error('Missing side-panel duplicate row action');
        const separate=merge.nextElementSibling;
        const sheet=merge.closest('.app-sheet');
        if(sheet)await Promise.all(sheet.getAnimations().map(animation=>animation.finished));
        await until(()=>{
          merge.scrollIntoView({block:'center',behavior:'instant'});
          const a=merge.getBoundingClientRect(),b=separate?.getBoundingClientRect(),panel=sheet?.getBoundingClientRect();
          return b&&a.top===b.top&&a.top>=Math.max(0,panel?.top??0)&&
            Math.max(a.bottom,b.bottom)<=Math.min(innerHeight,panel?.bottom??innerHeight);
        },'both duplicate row actions in the viewport');`),
      ...(width === 390 ? [{ ...shot('duplicate-people.html', 'mobile-merge-saves', width, height, `
        (await wait('[data-contact] [data-person="c-maya"]')).click();
        const inspector=$('#app-mobile-details'), dialog=$('#app-sheet-merge');
        if(!inspector.open)throw Error('Missing mobile contact dialog');
        (await wait('.app-selection .app-merge-panel .ui-primary')).click();
        (await wait('#app-sheet-merge [name=samePerson]')).click();
        (await wait('#app-sheet-merge [name=christian]')).click();
        dialog.querySelector('[type=submit]').click();
        await until(()=>dialog.querySelector('[role=status]').textContent.includes('You can undo'), 'verified merge');
        dialog.querySelector('[data-close]').click();
        await until(()=>!dialog.open, 'closed merge review');
        if(document.body.hasAttribute('data-sheet-merge-stale')||document.querySelector('main [inert]')||
          [...document.querySelectorAll('.app-merge-notice')].some(node=>!node.hidden)||/Refresh your Heartbeat/.test(document.body.innerText))
          throw Error('A saved merge must not lock the page or ask for a refresh');
        if(!$('[data-contact] [data-person="c-maya-copy"]').closest('[hidden]'))throw Error('The merged row still shows');
        if(inspector.open)inspector.querySelector('[data-close]').click();
        await until(()=>!inspector.open, 'closed contact details');
        (await wait('.app-saves-open')).click();
        await wait('#app-saves[open] [aria-label="Undo: Duplicate rows merged"]');`), clips: [],
        afterCapture: async () => { sheetMerged = false; } }] : []),
      wrongPhotoShot(width, height),
      shot('people.html', 'contact-info-after-switch', width, height, `
        const maya=window.heartbeatWorkspace.people.find(person=>person.id==='c-maya');
        maya.contact=null;
        const email='new.maya@example.invalid', inspector=$('#contact-inspector'), area=inspector.querySelector('.app-contact');
        const select=id=>{
          if(!inspector.hidden)inspector.querySelector('[data-close]').click();
          $('.contact-select[data-person="'+id+'"]').click();
        };
        const beginSave=async()=>{
          (await wait('.app-contact-add')).click();
          const form=area.querySelector('form');form.elements.email.value=email;form.requestSubmit();
          return until(()=>window.finishContactWrite,'contact save request');
        };
        const saved={state:'saved',contact:{emails:[email],phones:[]},saveId:'example-contact-save',message:'Contact info saved.'};
        const checkDaniel=()=>{
          if($('#selected-contact').textContent!=='Daniel Rivera'||!area.textContent.includes('daniel.rivera@example.com')||
            area.textContent.includes(email)||area.querySelector('.app-contact-undo'))
            throw Error('A contact write replaced the person currently shown');
        };
        select('c-maya');
        (await beginSave())(saved);
        (await wait('.app-contact-undo')).click();
        const undo=await until(()=>window.finishContactWrite,'contact Undo request');
        select('c-daniel');undo({state:'saved'});
        await until(()=>!maya.contact,'restored contact info');
        checkDaniel();
        select('c-maya');
        const save=await beginSave();
        select('c-daniel');save(saved);
        await until(()=>maya.contact?.methods[0]?.value===email,'saved contact info');
        checkDaniel();
        select('c-maya');
        if(!area.textContent.includes(email))throw Error('Reopened contact did not show their saved email');
        area.scrollIntoView({block:'center'});`, `
        const fetchFixture=window.fetch.bind(window);
        window.fetch=(url,options)=>url==='/v1/contact-methods'||url==='/v1/saves/undo'
          ? new Promise(resolve=>{window.finishContactWrite=result=>{
            window.finishContactWrite=null;resolve(Response.json(result));
          };}) : fetchFixture(url,options);`),
      shot('sources.html?pending=1', 'paused', width, height, `
        await wait('#workspace-save-retry');
        const label=$('#workspace-save-label');
        if(label.textContent!=='1 change not saved'||$('#workspace-save-warning').textContent!=='Paused')throw Error('Missing paused count');
        await wait('.app-saves-open');
        const text=document.createRange();text.selectNodeContents(label);
        if(text.getClientRects().length!==1)throw Error('Paused count wraps');`,
      `localStorage.setItem(${json(paused)},'1');`),
      shot('sources.html', 'household-unconfirmed', width, height, `
        const sender=document.createElement('iframe');sender.hidden=true;sender.src='dashboard.html';
        await new Promise(resolve=>{sender.onload=resolve;document.body.append(sender);});
        let sent;
        void sender.contentWindow.heartbeatSaving.saveHousehold(()=>new Promise(()=>{sent=true;}));
        await until(()=>sent,'the interrupted household request');
        const check=await wait('#workspace-save-ack');
        if(check.textContent!=='Check status')throw Error('An interrupted save became acknowledgeable without checking');
        const locks=(await navigator.locks.query()).held.map(lock=>lock.name);
        sender.remove();
        const deadline=Date.now()+4000;
        while((await navigator.locks.query()).held.some(lock=>locks.includes(lock.name))){
          if(Date.now()>deadline)throw Error('The closed page retained its household lock');
          await new Promise(resolve=>setTimeout(resolve,25));
        }
        const originalFetch=window.fetch;
        let confirmRead;
        window.fetch=(url,options)=>url==='/v1/households/check'&&options?.method==='POST'?new Promise(resolve=>{
          confirmRead=()=>resolve(originalFetch.call(window,url,options));}):originalFetch.call(window,url,options);
        check.click();
        await until(()=>confirmRead,'Household read-back');
        if(check.textContent!=='Check status'||!check.disabled)throw Error('Acknowledgment was offered before read-back');
        window.fetch=originalFetch;confirmRead();
        await until(()=>check.textContent==='Acknowledge','Acknowledge after the helper checks');
        if(!$('#workspace-save-warning').textContent.includes('Household save not confirmed'))throw Error('Missing household warning');
        await wait('.app-saves-open');`),
      shot('sources.html?pending=1', 'column-approval', width, height, `
        await wait('#workspace-save-approve');
        const label=$('#workspace-save-label');
        if(label.textContent!=='1 change not saved')throw Error('Missing approval count');
        const text=document.createRange();text.selectNodeContents(label);
        if(text.getClientRects().length!==1)throw Error('Approval count wraps');
        await wait('.app-saves-open');`),
      shot('dashboard.html', 'recent-saves', width, height, `
        const opener=await wait('.app-saves-open');opener.click();
        await wait('.app-save button[title=Undo]');
        const dialog=$('#app-saves'),close=dialog.querySelector('[data-close]');
        if(!dialog.open||document.activeElement!==close)throw Error('Recent saves is missing focus');`),
      shot('people.html', 'household-edit', width, height, `
        const select=name=>[...document.querySelectorAll('.contact-select')].find(row=>row.textContent.includes(name)).click();
        select('Maya Rivera');
        await wait('.app-household-view strong');
        (await wait('.app-household-edit')).click();
        const input=await wait('.app-household-form input[name=name]');
        if(document.activeElement!==input||input.value!=='Rivera household')throw Error('Household editor did not open and focus');
        const form=input.form,label=$('#workspace-save-label');
        const originalFetch=window.fetch;
        let release;
        window.fetch=(url,options)=>{
          const result=originalFetch.call(window,url,options);
          return url==='/v1/households/commit'?
            new Promise(resolve=>{release=()=>resolve(result);}):result;
        };
        input.value='Unconfirmed household';
        form.requestSubmit();
        await until(()=>release,'the household save request');
        if(label.textContent!=='Saving to Sheet')throw Error('Household incorrectly shown as saved while in progress');
        const next=document.createElement('iframe');next.hidden=true;next.src='dashboard.html';
        const load=()=>new Promise(resolve=>{next.onload=resolve;document.body.append(next);});
        await load();
        const other=id=>next.contentDocument.getElementById('workspace-save-'+id);
        if(other('label').textContent!=='1 change not saved'||other('ack').textContent!=='Check status')
          throw Error('Another page could acknowledge a household save in progress');
        other('ack').click();
        await until(()=>other('warning').textContent.includes('still in progress'),'the active household save warning');
        if(other('ack').textContent!=='Check status')throw Error('Another page cleared an active household save');
        window.fetch=originalFetch;release();
        const warning=await wait('#workspace-save-warning');
        if(label.textContent!=='1 change not saved'||!warning.textContent.includes('Household save not confirmed'))
          throw Error('Household failure did not reach the save indicator');
        window.fetch=(url,options)=>{
          if(url==='/v1/households/commit')throw Error('An unconfirmed household save was sent again');
          return originalFetch.call(window,url,options);
        };
        form.requestSubmit();
        await until(()=>$('.app-household-status').textContent.includes('acknowledge the previous household save'),
          'The retry blocked by an unconfirmed save');
        window.fetch=originalFetch;
        form.querySelector('.app-household-cancel').click();
        if(label.textContent!=='1 change not saved')throw Error('Cancel cleared an unconfirmed save');
        next.remove();await load();
        if(!other('warning').textContent.includes('Household save not confirmed'))
          throw Error('Household warning did not survive navigation');
        next.remove();
        (await wait('#workspace-save-ack')).click();
        await until(()=>label.textContent==='No changes waiting','Neutral status after acknowledgment');
        await load();
        if(other('label').textContent!=='No changes waiting')throw Error('Reload reported the unconfirmed save as saved');
        next.remove();
        (await wait('.app-household-edit')).click();
        input.value='Rivera household';
        form.requestSubmit();
        await wait('.app-household-edit');
        if(label.textContent!=='All changes saved')throw Error('Confirmed household save did not clear the warning');
        select('Priya Natarajan');
        const create=await wait('.app-household-edit'),firstId=crypto.randomUUID(),random=crypto.randomUUID;
        crypto.randomUUID=()=>firstId;create.click();crypto.randomUUID=random;
        let releasePreflight,releaseSave,created;
        window.fetch=(url,options)=>{
          if(url==='/v1/households/check'&&options?.method==='GET')return new Promise(resolve=>{
            releasePreflight=()=>resolve(originalFetch.call(window,url,options));});
          if(url==='/v1/households/commit')return new Promise(resolve=>{
            created=JSON.parse(options.body);releaseSave=()=>resolve(originalFetch.call(window,url,options));});
          return originalFetch.call(window,url,options);
        };
        input.value='New household';form.requestSubmit();
        await until(()=>releasePreflight,'the first form preflight');
        select('Tomas Lindqvist');(await wait('.app-household-edit')).click();
        releasePreflight();
        await until(()=>releaseSave,'the first form commit');
        if(created.creationId!==firstId||created.openingContact!=='c-priya'||created.edit.householdId!==null||created.edit.members.join()!=='c-priya')
          throw Error('The pending create used a different form identity or draft');
        select('Priya Natarajan');(await wait('.app-household-edit')).click();
        input.value='A newer draft';
        window.fetch=originalFetch;releaseSave();
        await until(()=>!form.querySelector('[type=submit]').disabled,'settled first form');
        if(form.hidden||input.value!=='A newer draft'||$('.app-household-status').textContent)
          throw Error('An old save response changed the newer form for the same person');
        window.fetch=(url,options)=>url==='/v1/households/commit'?Promise.resolve(Response.json({
          state:'conflict',notWritten:true,message:'This person already has a household. Review it before applying your draft.',
          household:{id:'hh-'+firstId,name:'New household',notes:'',members:['c-priya']}
        })):originalFetch.call(window,url,options);
        form.requestSubmit();
        const current=await wait('.app-household-current strong');
        if(current.textContent!=='New household'||input.value!=='A newer draft'||
          $('.app-household-apply').hidden)
          throw Error('The newer draft did not show the saved household for review');
        window.fetch=originalFetch;
        if(!$('#workspace-save-ack').hidden||label.textContent!=='No changes waiting')
          throw Error('A definite conflict still requires acknowledgment or reports a save');
        select('Maya Rivera');(await wait('.app-household-edit')).click();
        input.closest('.app-household-form').scrollIntoView({block:'nearest'});`),
      { ...shot('people.html', 'household-conflict', width, height, `
        [...document.querySelectorAll('.contact-select')].find(row=>row.textContent.includes('Maya Rivera')).click();
        (await wait('.app-household-edit')).click();
        const input=await wait('.app-household-form input[name=name]'),originalFetch=window.fetch;
        const note=input.form.elements.notes,originalName=input.value;
        let commits=0,applied,blocked=false;
        window.fetch=(url,options)=>{
          if(url!=='/v1/households/commit')return originalFetch.call(window,url,options);
          commits++;
          return Promise.resolve(Response.json({
            state:'conflict',notWritten:true,message:'The Sheet changed since you opened this household.',
            household:{id:'hh-rivera',name:originalName,notes:'Saturday afternoon.',members:['c-maya','c-priya']},
            moves:[{contactId:'c-tomas',householdId:'hh-other',householdName:'Lindqvist household'}]
          }));
        };
        const search=input.form.querySelector('.app-household-search');
        search.value='Tomas';search.dispatchEvent(new Event('input'));
        (await wait('.app-household-results button')).click();
        input.value='Household draft';note.value='Friday evening.';input.form.requestSubmit();
        await wait('.app-household-moves li');
        input.form.requestSubmit();input.form.requestSubmit();
        if(commits!==1||input.value!=='Household draft'||note.value!=='Friday evening.'||
          ![...input.form.querySelectorAll('.app-household-members .ui-chip')].some(chip=>chip.textContent.includes('Tomas'))||
          !document.querySelector('.app-household-moves').textContent.includes('Lindqvist household'))
          throw Error('Ordinary Save did not preserve the separate draft and Sheet review');
        document.querySelector('.app-household-review').scrollIntoView({block:'start'});
        window.fetch=(url,options)=>{
          if(url!=='/v1/households/commit')return originalFetch.call(window,url,options);
          applied=JSON.parse(options.body).edit;
          if(!blocked){
            blocked=true;
            return Promise.resolve(Response.json({
              state:'conflict',notWritten:true,message:'A chosen person is no longer in the Sheet.',
              household:{id:'hh-rivera',name:originalName,notes:'Saturday afternoon.',members:['c-maya','c-priya']}
            }));
          }
          return Promise.resolve(Response.json({state:'saved',household:{...applied,id:applied.householdId}}));
        };
        window.verifyHouseholdApply=async()=>{
          const deadline=Date.now()+5000;
          while(!document.querySelector('.app-household-conflict').textContent.includes('no longer in the Sheet')){
            if(Date.now()>deadline)throw Error('The blocking conflict did not appear');
            await new Promise(resolve=>setTimeout(resolve,25));
          }
          if(!document.querySelector('.app-household-moves').hidden)
            throw Error('The blocking conflict displayed a move the Sheet had not confirmed');
          (await wait('.app-household-apply')).click();
          await wait('.app-household-edit');
          if(applied?.householdId!=='hh-rivera'||applied.before.name!==originalName||applied.before.notes!=='Saturday afternoon.'||
            !applied.before.members.includes('c-priya')||applied.name!=='Household draft'||applied.notes!=='Friday evening.'||
            applied.reviewedMoves[0]?.householdId!=='hh-other')
            throw Error('Apply draft did not target the reviewed household');
        };`),
        afterCapture: async (browser: Browser, sessionId: string) => {
          const point = await browser.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
            const button = document.querySelector('.app-household-apply');
            if (button.disabled || button.hidden || button.textContent.trim() !== 'Apply draft') throw Error('Apply draft is not available');
            button.scrollIntoView({ block: 'center' });
            const rect = button.getBoundingClientRect();
            return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
          })()` }, sessionId);
          if (point.exceptionDetails) throw new Error(`Household draft: ${JSON.stringify(point.exceptionDetails)}`);
          const coords = point.result?.value;
          if (!coords || typeof coords !== 'object' || !('x' in coords) || typeof coords.x !== 'number' ||
            !('y' in coords) || typeof coords.y !== 'number') throw new Error('Apply draft has no click position');
          for (const type of ['mousePressed', 'mouseReleased'])
            await browser.send('Input.dispatchMouseEvent', { type, x: coords.x, y: coords.y, button: 'left', clickCount: 1 }, sessionId);
          const result = await browser.send('Runtime.evaluate', {
            expression: 'window.verifyHouseholdApply()', awaitPromise: true
          }, sessionId);
          if (result.exceptionDetails) throw new Error(`Household draft: ${JSON.stringify(result.exceptionDetails)}`);
        }
      }
    ])];
    await capture(focus === 'household' ? shots.filter(shot =>
      shot.clips.some(clip => /^save-recovery-household-(edit|conflict)-/.test(clip.file))) : shots, output);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

const DENSE_GROUP_NAME = 'Moonlight Adventure and Walking Club';

function syntheticGroupConnections(dense = true, named = true) {
  const owner = { name: 'Example Owner', id: '100001' };
  const asOf = '2026-11-30T23:00:00Z';
  const records: MuseRecency['records'] = [];
  (dense ? ['30', '26', '20', '09'] : ['30']).forEach((day, ring) => {
    const reportedLatestSentAt = `2026-11-${day}T12:00:00Z`;
    const people = PEOPLE.slice(0, 12).map(([, name], i) => ({
      name: `${name.split(' ')[0]} ${['Brook', 'Hill', 'Forest', 'Vale'][ring]}`,
      id: String(200000 + ring * 12 + i)
    }));
    (dense ? people : people.slice(0, 2)).forEach(person => records.push({
      chatType: 'one_to_one', reportedChatId: `direct-${person.id}`, reportedLatestSentAt,
      nativeEvidenceVerified: false, participants: [owner, person]
    }));
    for (let i = 0; i < (dense ? 4 : 1); i++) records.push({
      chatType: 'group', reportedChatId: `group-${ring}-${i}`,
      reportedLatestSentAt: !dense && named ? '2026-11-22T12:00:00Z' : reportedLatestSentAt, nativeEvidenceVerified: false,
      groupName: !named ? undefined : ring === 0 && i === 0 ? DENSE_GROUP_NAME : i % 2 ? undefined
        : ['Cedar Circle', 'Orchard Neighbors', 'Riverside Book Club', 'Saturday Makers'][ring],
      participants: [owner, ...people.slice(i, 12 - i)]
    });
  });
  const snapshot = projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', RETRIEVED);
  return renderWorkspace({ snapshot, observations: null, suggestions: [], timeZone: 'UTC', buildAt: asOf,
    muse: [{ source: 'messenger', selfIds: [owner.id], retrievedAt: asOf, records, gaps: [] }] }).connections;
}

function syntheticSharedContact(month = '11') {
  const snapshot = projectPreviewSheet(Buffer.from(json(sheet())), DATA_CLASS, RETRIEVED);
  snapshot.contacts = snapshot.contacts.filter(contact => contact.id === 'c-elena');
  const owner = { name: 'Example Owner', id: '100001' };
  const peer = { name: 'elena@example.com', id: '100002' };
  const stamp = `2026-${month}-13T18:00:00.000Z`;
  const recency: GraphRecency[] = [
    { source: 'instagram', retrievedAt: RETRIEVED, selfIds: [owner.id], gaps: [], records: [{
      chatType: 'one_to_one', reportedChatId: '100010', reportedLatestSentAt: '2021-12-04T18:00:00.000Z',
      nativeEvidenceVerified: false, participants: [owner, peer]
    }] },
    { source: 'messenger', retrievedAt: RETRIEVED, selfIds: [owner.id], gaps: [], records: [{
      chatType: 'group', reportedChatId: '100011', reportedLatestSentAt: `2026-${month}-15T18:00:00.000Z`,
      nativeEvidenceVerified: false, participants: [owner, { name: 'Ellie', id: '100004' }, { name: 'Owen Brooks', id: '100003' }],
      groupName: 'Riverside Book Club', unmatchedGroupParticipation: { participants: [owner, peer, { name: 'Owen Brooks', id: null }],
        evidence: { size: 3, members: [[1, stamp]] }, snapshot: RETRIEVED }
    }] }
  ];
  const graph = connectionModel({ contacts: snapshot.contacts, observations: null, muse: recency, timeZone: 'UTC' });
  return renderWorkspace({ snapshot: { ...snapshot, dataClass: 'synthetic' }, graph,
    observations: null, suggestions: [], timeZone: 'UTC' });
}

function syntheticCuratedReachOut() {
  const workbookId = 'example-curated-reach-out';
  const people = ['Brook', 'Hill'].flatMap(last => PEOPLE.slice(0, 12).map<DashboardProjection['people'][number]>(([id, name]) => ({
    id: `${id}-${last}`, name: `${name.split(' ')[0]} ${last}`, isSelf: 0, householdId: null, interval: null
  })));
  return renderStoreDashboard('synthetic', {
    workbookId, builtAt: RETRIEVED, sourceDigest: workbookId, peopleTab: 'Contacts',
    window: resolvePeriod({ ...PERIOD, asOf: PERIOD.end, timeZone: 'UTC', preset: 'custom' }),
    people, households: [], tags: [], direct: [], sources: [], catalogue: [], history: null,
    methods: people.map<DashboardProjection['methods'][number]>(({ id }) => ({ id, personId: id, householdId: null, kind: 'email',
      raw: `${id}@example.invalid`, normalized: `${id}@example.invalid`, label: 'Home' })),
    reachOutDirect: people.map(({ id }, index) => {
      const contactDays = index < 12 ? ['2026-09-05', '2026-09-12', '2026-09-19', '2026-09-26'] : ['2022-05-10'];
      const day = contactDays.at(-1);
      return { personId: id, platform: 'messenger', accountId: 'example-account', importId: 'example-history',
        days: contactDays.length, contactDays, lastDay: day, latestDay: day, medianGap: index < 12 ? 7 : null,
        latestObservedAt: RETRIEVED, observedAt: RETRIEVED, coverage: 'partial' };
    }),
    decisions: { workbookId, generation: 1, epoch: 1, entries: {}, operations: [],
      heads: [], legacyHeads: [], priorTargets: 0, orphans: 0,
      chart: { hide: [], show: [], business: [], person: [], combine: [], lines: { direct: true, text: true, group: false } } }
  });
}

export async function main() {
  const args = process.argv.slice(2);
  const workspacePolish = args[0] === '--workspace-polish';
  const polish = workspacePolish || args[0] === '--connections-polish';
  const sourcesReview = args[0] === '--sources-review-polish';
  const quickTag = args[0] === '--quick-tag-polish';
  const contactInfo = args[0] === '--contact-info-polish';
  const contactRetry = args[0] === '--contact-retry-polish';
  const household = args[0] === '--household-polish';
  const focused = polish || sourcesReview || quickTag || contactInfo || contactRetry || household;
  const outputArgs = focused ? args.slice(1) : args;
  if ((focused || outputArgs.length) && !(outputArgs.length === 2 && outputArgs[0] === '--output' && outputArgs[1])) {
    throw new Error('Usage: npm run docs:screenshots -- [--connections-polish | --workspace-polish | --sources-review-polish | --quick-tag-polish | --contact-info-polish | --contact-retry-polish | --household-polish] --output <directory>');
  }
  const defaultOutput = path.join(REPO_ROOT, 'docs', 'assets', 'screenshots');
  const output = path.resolve(outputArgs[1] ?? defaultOutput);
  const includeReview = !polish && !!outputArgs.length && path.relative(defaultOutput, output) !== '';
  fs.mkdirSync(output, { recursive: true });
  if (contactRetry || household) return captureHelper(output, household ? 'household' : 'contact-retry');
  const captureReview = () => withFictionalPreview(preview => capture(sourcesReviewShots(preview), output), true);
  if (sourcesReview) return captureReview();
  if (quickTag) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-tag-synthetic-'));
    const failures: unknown[] = [];
    try { await capture(quickTagStateShots(folder), output); } catch (error) { failures.push(error); }
    cleanFolder(folder, failures);
    return;
  }
  // Contact info review captures: the Quick tag card plus the shared side panel's filled, long and empty states.
  const captureContactInfo = async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'contact-info-synthetic-'));
    const failures: unknown[] = [];
    try { await capture(quickTagStateShots(folder).filter(shot => shot.clips[0].file.startsWith('quick-tag-no-tags-')), output); }
    catch (error) { failures.push(error); }
    cleanFolder(folder, failures);
    await withFictionalPreview(preview => capture(contactInfoShots(preview), output));
  };
  if (contactInfo) return captureContactInfo();
  await withFictionalPreview(async preview => {
    const checkConnections = `(() => {
      const warning = document.getElementById('connections-error');
      if (!warning?.hidden) throw new Error(warning?.textContent ?? 'Connections chart is missing.');
      const controls = [...document.querySelectorAll('#connections-map .gn-controls button')];
      const counts = [...document.querySelectorAll('[data-platform-filter]')];
      if (!document.querySelector('.gn-map [data-network-node]') ||
        controls.length !== 3 || !controls.every(button => button.title && button.querySelector('svg')) ||
        !counts.some(input => Number(input.nextElementSibling?.querySelector('span')?.textContent) > 0)) {
        throw new Error('Connections chart controls or source counts did not initialize.');
      }
    })()`;
    const connections = preview('connections.html');
    if (polish) {
      const snapshot = projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', '2026-01-15T12:00:00Z');
      fs.writeFileSync(preview('connections-empty.html'), renderWorkspace({ snapshot, observations: null, suggestions: [] }).connections);
      fs.writeFileSync(preview('connections-dense.html'), syntheticGroupConnections());
      fs.writeFileSync(preview('connections-long-name.html'), syntheticGroupConnections(false));
      fs.writeFileSync(preview('connections-count-pill.html'), syntheticGroupConnections(false, false));
      const shared = syntheticSharedContact();
      fs.writeFileSync(preview('shared-contact-home.html'), shared.dashboard);
      fs.writeFileSync(preview('shared-contact-people.html'), shared.people);
      fs.writeFileSync(preview('shared-contact-connections.html'), shared.connections);
      fs.writeFileSync(preview('shared-contact-reach-out.html'), syntheticSharedContact('10').reachOut);
      const curated = syntheticCuratedReachOut();
      fs.writeFileSync(preview('curated-reach-out.html'), curated['reach-out.html']);
      fs.writeFileSync(preview('curated-reach-out-home.html'), curated['dashboard.html']);
      const interact = (action: string) => `(async () => {
        const $ = selector => document.querySelector(selector);
        const click = element => {
          if (!element || element.closest('[hidden]')) throw new Error('Missing visible fictional control for ' + location.pathname);
          element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        };
        const pick = (selector, label) => [...document.querySelectorAll(selector)].find(node => node.textContent.includes(label));
        const chart = (kind, name) => {
          const data = JSON.parse($('#connections-data').textContent);
          const id = data[kind].find(node => node.label === name)?.id;
          click([...document.querySelectorAll('[data-network-node]')].find(node => node.dataset.networkNode === id));
        };
        const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
        ${action}
      })()`;
      const inspect = (action: string, group = false, edit = false) => interact(`
        ${action}
        for (let i = 0; i < 4; i++) await nextFrame();
        const panel = $(innerWidth >= 1360 ? '.app-side .app-selection:not([hidden])' : '#app-mobile-details[open] .app-selection:not([hidden])');
        const headings = [...(panel?.querySelectorAll('h3') ?? [])].filter(node => !node.closest('[hidden]')).map(node => node.textContent);
        const expected = ${json(group ? ['Where you talk', 'Chats', 'Members'] : ['Tags', 'Where you talk', 'Chats'])};
        if (!panel || !expected.every(title => headings.includes(title))) throw new Error('Missing details sections: ' + headings.join(', '));
        if (${edit}) {
          click(panel.querySelector('#connection-edit-tags'));
          const input = panel.querySelector('#connection-tag-filter');
          if (document.activeElement !== input || !panel.querySelector('.tag-choice')) throw new Error('Tag editing did not open');
          if (innerWidth === 390 && panel.querySelector('#connection-tag-done').getBoundingClientRect().bottom > innerHeight) {
            throw new Error('Tag editing actions are below the viewport');
          }
        }
        if (document.documentElement.scrollWidth > innerWidth || panel.scrollWidth > panel.clientWidth + 1) {
          throw new Error('Details overflow the viewport');
        }
      `);
      const homePerson = inspect(`click(pick('#home-recent .ui-row', 'Maya Rivera'));`);
      const hasSharedDate = (selector: string, month = 'Nov', prefix = 'Contacted') => `{
        const lines = [...document.querySelectorAll(${json(selector)})].map(line => line.textContent);
        if (lines.length !== 1 || lines[0] !== ${json(`${prefix} ${month} 13 in Riverside Book Club`)}) {
          throw new Error('Latest shared contact did not render: ' + lines.join(' / '));
        }
      }`;
      const sharedInspector = interact(`
        ${hasSharedDate('#home-recent .contact-date-line')}
        click(pick('#home-recent .ui-row', 'Elena Petrova'));
        for (let i = 0; i < 4; i++) await nextFrame();
        const panel = $(innerWidth >= 1360 ? '.app-side' : '#app-mobile-details[open]');
        if (!panel || document.documentElement.scrollWidth > innerWidth || panel.scrollWidth > panel.clientWidth + 1) {
          throw new Error('Shared contact details overflow the viewport');
        }
        ${hasSharedDate('.app-selection:not([hidden]) .app-last-talk .contact-date-line')}
        if (innerWidth === 390) {
          const footer = panel.querySelector('#selected-connection:not([hidden])');
          await Promise.all(panel.getAnimations().map(animation => animation.finished));
          footer.scrollIntoView({ block: 'nearest', behavior: 'instant' });
          const bounds = panel.getBoundingClientRect(), action = footer.getBoundingClientRect();
          if (action.top < bounds.top || action.bottom > Math.min(innerHeight, bounds.bottom) + 1) {
            throw new Error('Shared contact details footer cannot be reached');
          }
          panel.scrollTop = 0;
        }
      `);
      const sharedReachOut = interact(`
        await window.heartbeatConnectionsReady;
        const card = $('#reach-out-list .reach-out-item');
        ${hasSharedDate('#reach-out-list .reach-out-age', 'Oct', 'Last contacted')}
        card.scrollIntoView({ block: 'center', behavior: 'instant' });
        const lines = [...card.querySelectorAll('.reach-out-age')];
        if (lines.some(line => line.scrollWidth > line.clientWidth + 1 || !line.checkVisibility()) ||
          document.documentElement.scrollWidth > innerWidth) throw new Error('Shared contact Reach out dates are clipped');
      `);
      const sharedDirectory = interact(`
        ${hasSharedDate('.contact-last .contact-date-line')}
        const lineCount = [...document.querySelectorAll('.contact-last .contact-date-line')].reduce((total, line) => {
          const range = document.createRange();
          range.selectNodeContents(line);
          return total + range.getClientRects().length;
        }, 0);
        if (document.documentElement.scrollWidth > innerWidth || lineCount > 4) {
          throw new Error('Shared contact dates do not fit comfortably in the directory');
        }
      `);
      const sharedConnection = inspect(`
        const messenger = $('[data-platform-filter][value="messenger"]'), older = $('#older-filter');
        if (!older.checked) {
          older.checked = true;
          older.dispatchEvent(new Event('change', { bubbles: true }));
        }
        messenger.checked = false;
        messenger.dispatchEvent(new Event('change', { bubbles: true }));
        chart('nodes', 'Elena Petrova');
        await nextFrame();
        if ($('#connection-summary').textContent !== 'Last contacted Dec 4, 2021 on Instagram') {
          throw new Error('Connections showed group activity from a filtered source');
        }
        messenger.checked = true;
        messenger.dispatchEvent(new Event('change', { bubbles: true }));
        if ($('#connection-detail').hidden) chart('nodes', 'Elena Petrova');
        await nextFrame();
        const data = JSON.parse($('#connections-data').textContent);
        const elena = data.nodes.find(node => node.label === 'Elena Petrova');
        const title = $('[data-network-node="' + elena.id + '"] title')?.textContent;
        const summary = $('#connection-summary').textContent;
        if (summary !== 'Last contacted Nov 13 in Riverside Book Club' || !title?.includes('Contacted Nov 13')) {
          throw new Error('Connections detail does not match the map date and chat: ' + summary + ' / ' + title);
        }
      `);
      const homeGroup = inspect(`click($('#home-tag-group button'));`, true);
      const chartPerson = `
        const name = 'Maya Rivera';
        const id = JSON.parse($('#connections-data').textContent).nodes.find(node => node.label === name)?.id;
        const circle = [...document.querySelectorAll('[data-network-node]')].find(node => node.dataset.networkNode === id);
        if (!circle?.querySelector(':scope > title')?.textContent.includes(name)) throw new Error('Chart tooltip omits the full name');
        if (innerWidth < 900) {
          const search = $('#connection-search');
          search.focus();
          search.value = name;
          search.dispatchEvent(new Event('input', { bubbles: true }));
          if (document.activeElement !== search || search.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Enter', bubbles: true, cancelable: true
          }))) throw new Error('Keyboard search did not select the named contact');
        } else click(circle);
      `;
      const chartGroup = inspect(`chart('groups', 'Riverside Trail Club');
        if (innerWidth < 900) click($('#connection-group-details'));`, true);
      const peoplePerson = inspect(`click(pick('.contact-select', 'Maya Rivera'));`);
      const tagPerson = `click($('#tag-queue-all'));await nextFrame();
        click($('#tag-page [aria-label="View details for Maya Rivera"]'));`;
      const tagGroup = inspect(`$('#tag-groups').open = true;
        const groupDetails = () => pick('#tag-group-list button', 'Group details');
        for (let i = 0; i < 60 && !groupDetails(); i++) await nextFrame();
        click(groupDetails());`, true);
      const mobileFan = interact(`chart('groups', 'Riverside Trail Club');await nextFrame();
        const details = $('#connection-group-details');
        const box = details.getBoundingClientRect();
        if (details.hidden || box.bottom > innerHeight || !details.textContent.includes('Riverside Trail Club') ||
          !details.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) ||
          $('#app-mobile-details').open) {
          throw new Error('Group fan must remain available before opening details');
        }`);
      const checkCounts = `
        const counts = [...document.querySelectorAll('#connections-map .gn-record-secondary')].filter(el => el.checkVisibility());
        if (!counts.length || counts.some(el => el.scrollWidth > el.clientWidth)) {
          throw new Error('Expected visible, unclipped member counts');
        }
      `;
      const denseChart = (zoom: 'fit' | 'out' | 'in') => interact(`
        const map = $('.gn-map'), data = JSON.parse($('#connections-data').textContent);
        if ($('.gn-controls').getBoundingClientRect().bottom > map.getBoundingClientRect().top) {
          throw new Error('Zoom controls must not cover chart marks or pills');
        }
        const drawnGroups = data.groups.filter(node => map.querySelector('[data-network-node="' + node.id + '"]'));
        if (drawnGroups.length !== 16 || new Set(drawnGroups.map(node => node.ring)).size !== 4) {
          throw new Error('Expected 16 fictional groups across four chart rings');
        }
        if (${json(zoom)} === 'fit') {
          const rail = map.nextElementSibling?.matches('.gn-priority-group-rail') ? map.nextElementSibling : null;
          const captions = [...map.querySelectorAll('[data-network-label-node]'), ...rail?.children ?? []];
          const names = new Set(data.namedGroupChats);
          const namedGroups = drawnGroups.filter(group => names.has(group.groupChat));
          if (namedGroups.length !== 8) throw new Error('Expected eight named fictional groups');
          for (const group of namedGroups) {
            const caption = captions.find(el => el.dataset.networkLabelNode === group.id &&
              el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
            const box = caption?.getBoundingClientRect();
            const bounds = (caption?.parentElement === rail ? rail : map).getBoundingClientRect();
            const text = caption?.firstElementChild?.textContent?.replace(/(?:\\u2026|\\.{3})$/, '').trimEnd();
            if (!text || !group.label.startsWith(text) ||
              box.left < bounds.left - 1 || box.right > bounds.right + 1 || box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1) {
              throw new Error('Expected a chart caption for ' + group.label);
            }
          }
          ${checkCounts}
          if (rail && !rail.hidden) rail.scrollIntoView({ block: 'end' });
          return;
        }
        const group = data.groups.find(node => node.label === ${json(DENSE_GROUP_NAME)});
        const shape = map.querySelector('[data-network-node="' + group?.id + '"] .gn-node-shape');
        if (!shape) throw new Error('Missing fictional chart group');
        const before = shape.getBoundingClientRect();
        if (${json(zoom)} === 'in') {
          map.dispatchEvent(new WheelEvent('wheel', { deltaY: -240, cancelable: true, bubbles: true,
            clientX: before.left + before.width / 2, clientY: before.top + before.height / 2 }));
        } else click($('.gn-controls button[aria-label="Zoom out"]'));
        await nextFrame();
        const after = shape.getBoundingClientRect().width;
        if (${json(zoom)} === 'in' ? after <= before.width : after >= before.width) throw new Error('Chart did not zoom');
        ${checkCounts}
      `);
      const longGroupName = interact(`
        const block = [...document.querySelectorAll('#connections-map [data-network-label-node]')]
          .find(el => el.checkVisibility() && el.firstElementChild.textContent === ${json(DENSE_GROUP_NAME)});
        if (!block || !/^\\d+$/.test(block.querySelector('.gn-record-secondary')?.textContent ?? '') ||
          block.scrollWidth > block.clientWidth) {
          throw new Error('Expected the group name and count inside one caption');
        }
        ${checkCounts}
        block.scrollIntoView({ block: 'nearest' });
      `);
      const focusedPerson: NonNullable<Shot['beforeCapture']> = async (browser, sessionId) => {
        const evaluate = async (expression: string) => {
          const result = await browser.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
          if (result.exceptionDetails) throw new Error(`Connections person focus: ${JSON.stringify(result.exceptionDetails)}`);
          return result.result.value;
        };
        const point = await evaluate(interact(`
          const map = $('.gn-map'), data = JSON.parse($('#connections-data').textContent);
          const group = data.groups.find(node => node.label === ${json(DENSE_GROUP_NAME)});
          const members = data.chats.find(chat => chat.id === group?.groupChat)?.members;
          const person = data.nodes.find(node => node.kind === 'direct' && members?.includes(node.id));
          const mark = map.querySelector('[data-network-node="' + person?.id + '"] .gn-node-shape');
          if (!mark || !group) throw new Error('Expected a fictional person and their named group');
          click($('.gn-controls button[aria-label="Fit map"]'));
          map.scrollIntoView({ block: 'end' });
          await nextFrame();
          const box = mark.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
          if (document.elementFromPoint(x, y)?.closest('[data-network-node]') !== mark.closest('[data-network-node]')) {
            throw new Error('Fictional person mark is not reachable by pointer');
          }
          return { x, y, source: person.id, group: group.id };
        `));
        if (!point || typeof point !== 'object' ||
          !('x' in point) || typeof point.x !== 'number' ||
          !('y' in point) || typeof point.y !== 'number' ||
          !('source' in point) || typeof point.source !== 'string' ||
          !('group' in point) || typeof point.group !== 'string') {
          throw new Error('Connections person focus did not return a pointer target');
        }
        const { x, y, source, group } = point;
        await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sessionId);
        await evaluate(interact(`
          await nextFrame();
          const links = [...$('.gn-map').querySelectorAll('line[data-network-focus-source][data-network-focus-target]')]
            .filter(line => getComputedStyle(line).visibility === 'visible' && line.getTotalLength() > 0);
          const targets = links.map(line => line.dataset.networkFocusTarget).sort();
          if (links.some(line => line.dataset.networkFocusSource !== ${json(source)}) ||
            targets.join('|') !== ${json([group, 'you'].sort().join('|'))}) {
            throw new Error('Expected straight hover links to You and ' + ${json(group)} + '; found ' + targets.join(', '));
          }
        `));
      };
      const countPill = interact(`
        const map = $('.gn-map'), shape = $('.gn-thread .gn-node-shape');
        map.scrollIntoView({ block: 'end' });
        const before = shape.getBoundingClientRect();
        map.dispatchEvent(new WheelEvent('wheel', { deltaY: -240, cancelable: true, bubbles: true,
          clientX: before.left + before.width / 2, clientY: before.top + before.height / 2 }));
        await nextFrame();
        const pill = $('.gn-count-pill:not([hidden])');
        const box = pill?.getBoundingClientRect();
        if (!box || !pill.checkVisibility() || box.top < 0 || box.bottom > innerHeight) {
          throw new Error('Expected a visible count pill on the zoomed unnamed group');
        }
      `);
      const syncGroupChatsOff = `
        const toggle = $('#group-chat-filter');
        const key = 'heartbeat.showGroupChats.v1';
        addEventListener('pagehide', () => localStorage.removeItem(key));
        localStorage.setItem(key, 'false');
        dispatchEvent(new StorageEvent('storage', { key, newValue: 'false', storageArea: localStorage }));
        const groups = JSON.parse($('#connections-data').textContent).groups;
        const drawnGroups = () => [...document.querySelectorAll('[data-network-node]')]
          .filter(node => groups.some(group => group.id === node.dataset.networkNode));
        for (let i = 0; i < 4; i++) await nextFrame();
        await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})));
        if (toggle.getAttribute('aria-pressed') !== 'false' || drawnGroups().length ||
          document.documentElement.scrollWidth > innerWidth) {
          throw new Error('Group chats did not hide after syncing the setting');
        }
      `;
      const groupChatsOff = interact(syncGroupChatsOff);
      const groupChatLink = inspect(`${syncGroupChatsOff}
        const group = groups.find(group => group.label === 'Riverside Trail Club');
        const changed = new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
        location.hash = 'connection=' + encodeURIComponent(group.id);
        await changed;
        if (toggle.getAttribute('aria-pressed') !== 'false' || drawnGroups().length !== 1 ||
          drawnGroups()[0].dataset.networkNode !== group.id || $('#connection-name').textContent !== group.label) {
          throw new Error('Link did not reveal just the selected group');
        }
      `, true);
      const shots: Shot[] = [[1440, 900], [390, 844]].flatMap(([width, height]) => {
        const shot = (page: string, name: string, script?: string): Shot => ({
          page: preview(page + '.html'), width, height, script, clips: [{ file: `${name}-${width}x${height}.png` }]
        });
        return [
          { ...shot('curated-reach-out-home', 'curated-reach-out-home', `
            if (document.querySelectorAll('.reach-out-item').length !== 3 || document.getElementById('home-reach-all').hidden)
              throw new Error('Expected three Reach out cards and a See all link');
          `), init: fictionalReachOutClock },
          ...[false, true].map(bottom => ({
            ...shot('curated-reach-out', bottom ? 'curated-reach-out-more' : 'curated-reach-out', interact(`
              const control = $('#reach-out-show-more');
              const cards = document.querySelectorAll('.reach-out-item');
              if (cards.length !== 18 || !control?.checkVisibility() || document.documentElement.scrollWidth > innerWidth)
                throw new Error('Expected 18 suggestions and a visible Show more control with no overflow');
              ${bottom ? "control.scrollIntoView({ block: 'center', behavior: 'instant' });" : ''}
            `)),
            init: fictionalReachOutClock
          })),
          ...(workspacePolish ? [
            shot('dashboard', 'home'),
            shot('shared-contact-home', 'shared-contact-inspector', sharedInspector),
            shot('shared-contact-people', 'shared-contact-directory', sharedDirectory)
          ] : []),
          shot('shared-contact-connections', 'shared-contact-connections', `${checkConnections};${sharedConnection}`),
          shot('shared-contact-reach-out', 'shared-contact-reach-out', sharedReachOut),
          ...(workspacePolish ? [
            ...(width === 390 ? [shot('dashboard', 'home-recent',
              `document.querySelector('#home-recent-heading').closest('section').scrollIntoView({block:'center'});`)] : []),
            shot('dashboard', 'home-person', homePerson), shot('dashboard', 'home-group', homeGroup)
          ] : []),
          shot('connections', 'connections', `${checkConnections};${CHECK_REVIEW_NOTICE_TARGET}`),
          ...(['fit', 'out', 'in'] as const).map(zoom => shot('connections-dense',
            `connections-dense-${zoom === 'fit' ? 'fit' : `zoom-${zoom}`}`, `${checkConnections};${denseChart(zoom)}`)),
          shot('connections-long-name', 'connections-long-name', `${checkConnections};${longGroupName}`),
          { ...shot('connections-long-name', 'connections-person-focus', checkConnections), beforeCapture: focusedPerson },
          shot('connections-count-pill', 'connections-count-pill', `${checkConnections};${countPill}`),
          shot('connections-empty', 'connections-empty', `if (!document.querySelector('#connections-empty') ||
            document.querySelector('#connections-map')) throw new Error('Expected the empty Connections page')`),
          shot('connections', 'connections-filters', `${checkConnections};document.querySelector('.graph-filters').open=true`),
          shot('connections', 'connections-group-chats-off', `${checkConnections};${groupChatsOff}`),
          shot('connections', 'connections-group-link', `${checkConnections};${groupChatLink}`),
          shot('connections', 'connections-person', `${checkConnections};${inspect(chartPerson)}`),
          shot('connections', 'connections-edit-tags', `${checkConnections};${inspect(chartPerson, false, true)}`),
          shot('connections', 'connections-group', `${checkConnections};${chartGroup}`),
          ...(width === 390 ? [shot('connections', 'connections-group-fan', `${checkConnections};${mobileFan}`)] : []),
          ...(workspacePolish ? [
            shot('people', 'people', `${CHECK_REVIEW_NOTICE_TARGET};${CHECK_SOURCE_FOOTER_TARGET}`),
            shot('people', 'people-person', peoplePerson),
            shot('triage', 'tag-all-details', inspect(tagPerson)),
            shot('triage', 'tag-all-editing', inspect(tagPerson, false, true)),
            shot('triage', 'tag-group-details', tagGroup)
          ] : [])
        ];
      });
      const faithPeople = preview('people-with-faith.html');
      fs.writeFileSync(faithPeople, withFaithData(fs.readFileSync(preview('people.html'), 'utf8'),
        { spreadsheetId: 'example-sheet', selectedTab: 'Contacts', column: true, contacts: {} }));
      shots.push(...[[1113, 900], [390, 844], [1440, 900]].flatMap(([width, height]) =>
        [false, true].map(edit => ({
          page: preview('people.html'), width, height,
          clips: [{ file: `people-person-${edit ? 'edit-tags' : 'panel'}-${width}x${height}.png` }],
          script: interact(`
            click(pick('.contact-select', 'Maya Rivera'));
            const panel = $(innerWidth >= 1360 ? '.app-side' : '#app-mobile-details[open]');
            if (!panel) throw new Error('Person panel did not open');
            await Promise.all(panel.getAnimations().map(animation => animation.finished));
            if (${edit}) {
              click(panel.querySelector('#connection-edit-tags'));
              const editor = panel.querySelector('#connection-tag-editor');
              if (editor.hidden || !editor.querySelector('.tag-choice')) throw new Error('Tag editor did not open');
              editor.scrollIntoView({ block: 'center', inline: 'start' });
            }
            panel.scrollLeft = 0;
          `)
        }))));
      shots.push({
        page: faithPeople, width: 390, height: 844, clips: [{ file: 'people-person-faith-390x844.png' }],
        script: interact(`
          click(pick('.contact-select', 'Maya Rivera'));
          const panel = $('#app-mobile-details[open]');
          await Promise.all(panel.getAnimations().map(animation => animation.finished));
          click(panel.querySelector('#connection-edit-tags'));
          const faith = panel.querySelector('#connection-tag-faith-row');
          if (faith.hidden) throw new Error('Fictional Christian checkbox did not render');
          faith.scrollIntoView({ block: 'center' });
        `)
      });
      shots.push(...[[1440, 900], [390, 844]].map(([width, height]) => ({
        page: connections, width, height, clips: [{ file: `selected-group-${width}x${height}.png` }],
        script: `${checkConnections};(() => {
          const $ = id => document.getElementById(id);
          const group = JSON.parse($('connections-data').textContent).groups.find(node => node.label === 'Riverside Trail Club');
          const mark = document.querySelector('[data-network-node="' + group?.id + '"]');
          if (!mark) throw new Error('Missing fictional chart group');
          mark.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          if (!$('connection-group-details').hidden) $('connection-group-details').click();
          const triage = $('connection-tag-members');
          if ($('connection-detail').hidden || triage.hidden ||
            (${width} < 900 && triage.getBoundingClientRect().height < 44)) {
            throw new Error('Group details or the member tag review link are not usable');
          }
          const button = $('connection-tag-group');
          const detail = $('connection-detail');
          const mobile = $('app-mobile-details');
          if (!button || button.hidden || !detail.contains(button) ||
            (${width} < 900 && (!mobile?.open || !mobile.contains(detail)))) {
            throw new Error('Tag group is unavailable in details');
          }
          button.click();
          const search = $('tag-group-find');
          if (document.activeElement !== search || button.getAttribute('aria-expanded') !== 'true' ||
            !detail.contains($('tag-group-dialog'))) throw new Error('Group editor did not open inside details');
          search.value = 'choir';
          search.dispatchEvent(new Event('input'));
          const tag = [...$('tag-group-choices').children].find(node => node.textContent === 'Riverside Choir');
          if (!tag || $('tag-group-dialog').hidden || !$('tag-group-members').querySelector('input:checked')) {
            throw new Error('Fictional group editor did not open with eligible members');
          }
          tag.click();
          document.activeElement?.blur();
        })()`
      })));
      if (workspacePolish) {
        shots.push(...tagPolishShots(preview('triage.html')), ...quickTagStateShots(path.dirname(connections)));
      }
      for (const [width, height] of [[1440, 900], [390, 844]]) {
        for (const state of ['menu', 'recent-saves']) {
          shots.push({ page: preview('people.html'), width, height, offline: true,
            clips: [{ file: `person-business-${state}-${width}x${height}.png` }],
            script: `(async () => {
              const person=[...document.querySelectorAll('.contact-select')].find(row=>row.textContent.includes('Amara Okafor'));
              person.click();
              const trigger=document.querySelector('[aria-label="More actions for Amara Okafor"]');
              trigger.click();
              const action=[...trigger.parentElement.querySelectorAll('button')].find(button=>button.textContent==='Mark as business');
              if (!action?.checkVisibility()) throw new Error('The business action is not visible');
              const done=[...trigger.closest('.app-person-actions').querySelectorAll('button')]
                .find(button=>button.textContent==='Mark reached out');
              if (!done?.checkVisibility()) throw new Error('Mark reached out is not visible');
              const menu=trigger.parentElement.querySelector('.app-person-menu-options').getBoundingClientRect();
              const primary=done.getBoundingClientRect();
              if (menu.bottom>primary.top && menu.top<primary.bottom && menu.right>primary.left && menu.left<primary.right)
                throw new Error('The business menu overlaps Mark reached out');
              ${state === 'recent-saves' ? `action.click();
              await Promise.resolve();
              const saves=document.querySelector('[data-business-saves]');
              const bounds=saves.getBoundingClientRect();
              if (!saves.contains(document.elementFromPoint(bounds.right-3,bounds.top+bounds.height/2)))
                throw new Error('Recent saves button is clipped');
              saves.click();
              if (!document.querySelector('#app-saves[open] [aria-label="Undo: Amara Okafor marked as business"]')?.checkVisibility())
                throw new Error('The business Undo is not visible');` : ''}
              if (document.documentElement.scrollWidth > innerWidth) throw new Error('Person actions overflow the viewport');
            })()`,
            ...(state === 'recent-saves' ? { afterCapture: async (browser, sessionId) => {
              const result = await browser.send('Runtime.evaluate', {
                expression: `document.querySelector('#app-saves [aria-label="Undo: Amara Okafor marked as business"]').click()`
              }, sessionId);
              if (result.exceptionDetails) throw new Error('Could not reset the fictional business choice after capture');
            } } : { afterCapture: async (browser, sessionId) => {
              const point = await browser.send('Runtime.evaluate', {
                returnByValue: true, expression: `(() => {
                  const done=document.querySelector('[aria-label="Mark reached out to Amara Okafor"]');
                  done.addEventListener('click',event=>{
                    event.stopImmediatePropagation();done.dataset.pointerClick=String(event.isTrusted);
                  },{capture:true,once:true});
                  done.scrollIntoView({block:'nearest'});
                  const rect=done.getBoundingClientRect();
                  return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
                })()`
              }, sessionId);
              const coords = point.result?.value;
              if (point.exceptionDetails || !coords || typeof coords !== 'object' ||
                  !('x' in coords) || typeof coords.x !== 'number' ||
                  !('y' in coords) || typeof coords.y !== 'number')
                throw new Error('Could not locate Mark reached out for the pointer check');
              const { x, y } = coords;
              for (const type of ['mousePressed', 'mouseReleased'])
                await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId);
              const click = await browser.send('Runtime.evaluate', {
                returnByValue: true,
                expression: `document.querySelector('[aria-label="Mark reached out to Amara Okafor"]').dataset.pointerClick`
              }, sessionId);
              if (click.result?.value !== 'true') throw new Error('The open business menu swallowed the Mark reached out click');
            } }) });
        }
      }
      await capture(shots, output);
      if (workspacePolish) await capture(peopleActivityShots(preview), output);
      return;
    }
    // The README set: viewport captures at 2x so text stays sharp when GitHub scales them down.
    // Wide shots open a relevant person so the side panel is never an empty placeholder.
    const readme = (page: string, file: string, script = '', [width, height] = [1440, 900]): Shot => ({
      page: preview(page), width, height, deviceScale: 2, offline: true, clips: [{ file }],
      script: `(async () => {
        ${script};
        if (document.documentElement.scrollWidth > innerWidth) throw new Error('${file} overflows the viewport');
        if (innerWidth >= 1360 && !document.querySelector('.app-side .app-selection:not([hidden])')) {
          throw new Error('${file} side panel did not open');
        }
        document.activeElement?.blur(); scrollTo(0, 0); })()`
    });
    const settle = `for (let i = 0; i < 4; i++) await new Promise(resolve => requestAnimationFrame(resolve));`;
    const pick = (selector: string, name: string) => `await (async () => {
      for (let i = 0; i < 50; i++) {
        const match = [...document.querySelectorAll(${json(selector)})].find(row => row.textContent.includes(${json(name)}));
        if (match) { match.click(); return; }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error('Missing fictional person ' + ${json(name)});
    })(); ${settle}`;
    const find = (name: string) => `document.querySelector('[data-find]').click();
      const query = document.getElementById('app-query'); query.value = ${json(name)};
      query.dispatchEvent(new Event('input', { bubbles: true }));
      ${pick('#app-results .ui-row', name)}`;
    const showPeopleDate = `const person = [...document.querySelectorAll('.contact-select')].find(row =>
      row.dataset.activity?.startsWith('Last contacted:'));
      if (!person) throw new Error('Missing fictional one-to-one activity');
      person.click();
      ${settle}
      if (!document.getElementById('selected-activity')?.checkVisibility())
        throw new Error('People did not show the selected activity date');`;
    const checkGroupInitials = `await window.heartbeatConnectionsReady;
      ${settle}
      const group = JSON.parse(document.getElementById('connections-data').textContent)
        .groups.find(node => node.label === 'Riverside Trail Club');
      const mark = [...document.querySelectorAll('#connections-map [data-network-node]')]
        .find(mark => mark.dataset.networkNode === group?.id);
      if (!mark) throw new Error('Missing fictional group portrait');
      const compact = innerWidth === 390;
      const label = mark.querySelector('[data-group-initials]');
      const mosaic = mark.querySelector('[data-group-mosaic]');
      const box = label.getBoundingClientRect();
      const mosaicDisplayed = getComputedStyle(mosaic).display !== 'none';
      if ((box.width > 0) !== compact || mosaicDisplayed === compact)
        throw new Error('Unexpected group portrait at the default map scale: label width ' + box.width +
          ', mosaic displayed ' + mosaicDisplayed);
      if (compact) {
        if (label.textContent !== 'RT' || box.height < 8)
          throw new Error('Group initials are too small at the mobile fit: ' + box.height);
        const { x, y, width, height } = label.getBBox();
        if ([x, x + width].some(x => [y, y + height].some(y => Math.hypot(x - 32, y - 32) > 31)))
          throw new Error('The compact group portrait clips its initials');
      }
      const tiles = [...document.querySelectorAll('#connections-map [data-portrait-tile]')].filter(tile =>
        !tile.querySelector('image') && tile.getBoundingClientRect().width > 0);
      if (!compact && !tiles.length) throw new Error('Missing fictional group tiles');
      for (const tile of tiles) {
        const text = tile.querySelector('text');
        const { x, y, width, height } = text.getBBox();
        const tileWidth = tile.width.baseVal.value, tileHeight = tile.height.baseVal.value;
        const bounds = [x, y, width, height].map(n => n.toFixed(2)).join(', ');
        if (x < 0 || y < 0 || x + width > tileWidth || y + height > tileHeight)
          throw new Error('A group tile clips its initials: ' + bounds + ' in ' + tileWidth + 'x' + tileHeight +
            ' at ' + getComputedStyle(text).fontSize);
        const left = tile.x.baseVal.value + x, top = tile.y.baseVal.value + y;
        if ([left, left + width].some(x => [top, top + height].some(y => Math.hypot(x - 32, y - 32) > 31)))
          throw new Error('A group portrait clips its initials: ' + bounds + ' in tile at ' +
            tile.x.baseVal.value + ', ' + tile.y.baseVal.value);
      }`;
    const copyReview: Shot[] = includeReview ? Object.entries({ ...workspacePages, 'quick-tag': workspacePages.tag }).flatMap(([name, page]) =>
      ([[1440, 900], [390, 844]] as const).map(([width, height]) => ({
        page: preview(page), width, height, offline: true, clips: [{ file: `workspace-${name}-${width}x${height}.png` }],
        script: `(async () => {
          ${name === 'quick-tag' ? `await ${QUICK_TAG_SCREENSHOT};` : ''}
          ${name === 'people' ? showPeopleDate : ''}
          ${name === 'connections' ? checkGroupInitials : ''}
          if (!document.querySelector('main h1') || document.documentElement.scrollWidth > innerWidth)
            throw new Error('Missing page heading or viewport overflow');
          if (innerWidth === 1440 && Math.abs(document.querySelector('.app-side').getBoundingClientRect().right - innerWidth) > 1)
            throw new Error('The workspace side panel does not reach the right edge');
          ${name === 'tag' || name === 'quick-tag' ? `
          if (document.body.innerText.split('Using saved Sheet').length !== 2)
            throw new Error('Expected one visible saved Sheet notice');` : ''}
        })()`
      }))) : [];
    if (includeReview) for (const [width, height] of [[1440, 900], [390, 844]]) {
      copyReview.push({
        page: preview('triage.html'), width, height, offline: true, clips: [{ file: `quick-recap-privacy-${width}x${height}.png` }],
        script: `(async () => {
          await ${QUICK_TAG_SCREENSHOT};
          const $ = id => document.getElementById(id);
          $('quick-chips').querySelector('[aria-pressed="false"]').click();
          $('quick-done').click();
          $('quick-stop').click();
          const save = $('quick-save'), cue = $(save.getAttribute('aria-describedby'));
          if (save.disabled || !cue?.checkVisibility() || document.documentElement.scrollWidth > innerWidth)
            throw new Error('Quick tag recap is missing its visible privacy cue');
        })()`
      });
    }
    await capture([
      readme('dashboard.html', 'home.png', pick('#home-recent .ui-row', 'Priya Natarajan')),
      readme('connections.html', 'connections.png', `${checkConnections};
        document.querySelector('[data-dismiss="graph-provenance"]')?.click();
        const id = JSON.parse(document.getElementById('connections-data').textContent).nodes.find(node => node.label === 'Maya Rivera')?.id;
        const node = [...document.querySelectorAll('[data-network-node]')].find(g => g.dataset.networkNode === id);
        if (!node) throw new Error('Missing fictional chart person');
        node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        ${settle}`),
      readme('people.html', 'people.png', `
        [...document.querySelectorAll('.contact-select')].find(row => row.textContent.includes('Amara Okafor')).click();
        ${settle}
        if (!document.querySelector('.app-side .app-selection .app-contact:not([hidden])')) throw new Error('People details are missing');`),
      readme('triage.html', 'quick-tag.png', `await ${QUICK_TAG_SCREENSHOT}; document.getElementById('quick-look').click(); ${settle}`),
      readme('link-people.html', 'review-links.png', `
        if (!document.querySelector('.link-row [data-confirm]')) throw new Error('Review links has no fictional suggestion');
        ${find('Chidi Okafor')}`),
      readme('sources.html', 'sources.png', find('Elena Petrova')),
      ...(args.includes('--output') ? [[1440, 900], [390, 844]].map(([width, height]): Shot => ({
        page: preview('sources.html'), width, height, offline: true, clips: [{ file: `source-coverage-${width}x${height}.png` }],
        script: `(() => {
          const section = document.querySelector('#source-coverage');
          if (!section || section.querySelectorAll('li').length !== 6 || document.documentElement.scrollWidth > innerWidth)
            throw new Error('The source coverage ledger is missing rows or overflows.');
          section.scrollIntoView();
        })()`
      })) : []),
      readme('dashboard.html', 'home-narrow.png', '', [390, 844]),
      ...copyReview
    ], output);
  }, !polish);
  if (includeReview) { await captureReview(); await captureContactInfo(); await captureHelper(output); }
}


if (require.main === module) main().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
