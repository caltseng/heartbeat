// Rebuilds the README screenshots from a wholly fictional fixture: the real `contacts:csv`
// preview is generated in a temporary folder and captured with a throwaway headless browser
// profile (no browser chrome, no owner data). Usage:
//   npm run docs:screenshots -- [--output docs/assets/screenshots]
//   npm run docs:screenshots -- --connections-polish --output <directory>   (Home, Connections, People and Activity states)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from '../src/contacts/core/lib.ts';
import { projectGoogleCSV } from '../src/contacts/model/contact-data.ts';
import { projectPreviewSheet } from '../src/contacts/model/preview-sheet.ts';
import { HOUSEHOLDS_TAB } from '../src/contacts/model/sheet-tables.ts';
import { TRIAGE_SYNC_DEBOUNCE_MS, TRIAGE_SYNC_KEY, TRIAGE_SYNC_ORIGIN } from '../src/contacts/model/triage-sync-protocol.ts';
import { renderWorkspace } from '../src/contacts/preview/contact-dashboard.ts';
import { findBrowser, stopWindowsProfileProcesses, tsx } from './fixtures.ts';

// The CLI reads owner handoffs, so the fixture uses the private class; every value is invented.
const DATA_CLASS = 'private';
const RETRIEVED = '2026-12-01T18:00:00.000Z';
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

function sheet() {
  const rows = PEOPLE.map(([id, name, email, phone, household, tags], index) => [id, name, '[]',
    json(email ? [{ label: 'Home', value: email }] : []), json(phone ? [{ label: 'Mobile', value: phone }] : []), '[]',
    json([index + 2]), household, tags.length ? json(tags) : '']);
  return { schemaVersion: 1, dataClass: DATA_CLASS, kind: 'google-sheets-contacts', spreadsheetId: 'example-sheet',
    selectedTab: 'Contacts', retrievedAt: RETRIEVED, asOf: null as string | null, tabs: [{ title: 'Contacts', values: [HEADERS, ...rows] },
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
type Reply = { targetId?: string; sessionId?: string; loaderId?: string; errorText?: string; identifier?: string;
  data?: string; exceptionDetails?: unknown; result?: { value: unknown };
  currentIndex?: number; entries?: { id: number; url: string }[]; frameTree?: { frame: { url: string } } };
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
  private wait(key: number | string, step: string): Promise<Reply> {
    return new Promise((resolve, reject) => {
      if (this.disconnected) {
        reject(new Error(`${step}: ${this.disconnected.message}`, { cause: this.disconnected }));
        return;
      }
      const finish = () => { clearTimeout(timer); this.pending.delete(key); };
      const timer = setTimeout(() => {
        finish();
        reject(new Error(`${step} timed out after ${BROWSER_TIMEOUT} ms`));
      }, BROWSER_TIMEOUT);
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
    if (!this.loaded.delete(key)) await this.wait(key, 'Page.lifecycleEvent (load)');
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
type OpenPageOptions = { offline?: boolean; init?: string };
type Shot = OpenPageOptions & { page: string; width: number; height: number; script?: string;
  clips: { file: string; from?: string; to?: string }[] };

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
export async function openPage(browser: Browser, url: string, width: number, height: number, { offline, init }: OpenPageOptions = {}) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  await browser.send('Page.enable', {}, sessionId);
  await browser.send('Page.setLifecycleEventsEnabled', { enabled: true }, sessionId);
  if (offline) {
    await browser.send('Network.enable', {}, sessionId);
    await browser.send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] }, sessionId);
  }
  if (init) await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: init }, sessionId);
  await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
  await browser.navigate(url, sessionId);
  return { targetId, sessionId };
}

async function capture(shots: Shot[], output: string) {
  await withBrowser(async browser => {
    for (const shot of shots) {
      const { targetId, sessionId } = await openPage(browser, pathToFileURL(shot.page).href, shot.width, shot.height, shot);
      if (shot.script) {
        const result = await browser.send('Runtime.evaluate', { expression: shot.script, awaitPromise: true,
          returnByValue: true }, sessionId);
        if (result.exceptionDetails) throw new Error(`${shot.clips[0]?.file ?? shot.page}: ${JSON.stringify(result.exceptionDetails)}`);
      }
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
      await browser.send('Target.closeTarget', { targetId });
    }
  });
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

// Draft two fictional contacts and open a third whose Sheet tag implies a parent.
const TRIAGE_SCRIPT = `(async () => {
  const wait = () => new Promise(resolve => setTimeout(resolve, 200));
  const $ = id => document.getElementById(id);
  const card = name => [...$('tag-page').children].find(li => li.querySelector('strong').textContent === name);
  const tag = (name, text) => [...card(name).querySelectorAll('button[data-role="tag"]')].find(b => b.textContent === text);
  $('tag-queue-all').click(); await wait();
  tag('Amara Okafor', 'Riverside Choir').click(); await wait();
  tag('Owen Brooks', 'Climbing gym').click(); await wait();
  card('Maya Rivera').querySelector('button[data-role="pick"]').click(); await wait();
  $('tag-details').open = true; await wait();
  document.activeElement?.blur(); scrollTo(0, 0); await wait();
})()`;

const QUICK_TAG_SCREENSHOT = `(async () => {
  const $ = id => document.getElementById(id);
  await new Promise(resolve => {
    window.addEventListener('hashchange', resolve, { once: true });
    $('tag-quick-link').click();
  });
  const choose = label => {
    const chip = [...$('quick-chips').querySelectorAll('button')].find(button => button.getAttribute('aria-label').startsWith(label + ' for '));
    if (!chip) throw new Error('Missing fictional tag: ' + label);
    chip.click();
  };
  choose('Climbing gym');
  $('quick-done').click();
  document.activeElement?.blur();
  scrollTo(0, 0);
})()`;

// People and Activity states for UI review. Empty pages come from a fictional one-row directory with its contact removed.
function peopleActivityShots(preview: (name: string) => string): Shot[] {
  const folder = path.dirname(preview('people.html'));
  const empty = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\nNobody Fixture,nobody@example.invalid\n'), 'synthetic', RETRIEVED);
  const pages = renderWorkspace({ snapshot: { ...empty, contacts: [] }, observations: null, suggestions: [], timeZone: 'UTC' });
  fs.writeFileSync(path.join(folder, 'people-empty.html'), pages.people);
  fs.writeFileSync(path.join(folder, 'activity-empty.html'), pages.activity);
  const expect = (check: string, message: string) => `if (!(${check})) throw new Error(${json(message)});`;
  const states: [file: string, page: string, script?: string][] = [
    ['people', 'people.html'],
    ['people-selected', 'people.html', `const row = document.querySelector('[data-contact]:not([hidden]) .contact-select'); row.click();
      ${expect(`document.querySelector('.app-selection #selected-addresses') && row.parentElement.getAttribute('aria-current') === 'true'`, 'People selection did not open the shared panel')}`],
    ['people-no-results', 'people.html', `const search = document.getElementById('contact-search'); search.value = 'zzzz';
      search.dispatchEvent(new Event('input')); ${expect(`!document.getElementById('contact-no-results').hidden`, 'No-results state did not show')}`],
    ['people-untagged', 'people.html', `document.getElementById('contact-untagged').click();
      ${expect(`document.querySelectorAll('[data-contact]:not([hidden])').length > 0 && [...document.querySelectorAll('[data-contact]:not([hidden])')].every(row => !row.querySelector('[data-contact-tag]'))`, 'Untagged filter did not apply')}`],
    ['people-error', 'people.html', `window.heartbeatChartPreferences.read = () => { throw new Error('Synthetic unreadable choices'); };
      document.dispatchEvent(new Event('heartbeat-chart-identities'));
      ${expect(`!document.getElementById('person-business-status').hidden`, 'Error state did not show')}`],
    ['people-empty', 'people-empty.html', expect(`document.querySelector('.people-directory .ui-empty-state')`, 'Empty People state is missing')],
    ['activity', 'activity.html', expect(`document.querySelector('.activity-days [data-person]')`, 'Activity has no selectable people')],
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
    if ($('tag-sync-banner').hidden || document.querySelector('.app-sheet-status span').textContent !== mode) {
      throw new Error('Sheet status is missing or differs from the sidebar.');
    }
    const credentials = $('tag-sync-credentials');
    if (credentials.hidden !== ('${kind}' === 'waiting-for-approval') ||
        credentials.open !== ('${kind}' === 'token')) {
      throw new Error('The helper key controls do not match this Sheet state.');
    }
  `;
  const target = { spreadsheetId: 'example-sheet', selectedTab: 'Contacts' };
  const helper = (writes: boolean) => `
    localStorage.setItem(${json(TRIAGE_SYNC_KEY)}, 'fictional-screenshot-helper-key');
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
    if (!$('quick-sync-cards').textContent.includes(${json(kind === 'saved' ? 'Saved to Sheet and read back' : 'Conflict: The Sheet changed.')})) {
      throw new Error('Missing fictional Sheet result.');
    }
  `;
  const paused = TRIAGE_SYNC_KEY + '.paused.' + json([target.spreadsheetId, target.selectedTab]);
  const scenarios: [name: string, setup: string, focus?: string, init?: string][] = [
    ['tag-quick', quick],
    ['tag-quick-actions', quick, '#quick-done'],
    ['tag-quick-undo', `${complete}
      if ($('quick-card').hidden || $('tag-toast').hidden) throw new Error('Missing Quick tag Undo after advancing.');
    `, '#quick-done'],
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
    ['tag-sheet-checking', `
      $('tag-sheet-saving').open = true;
      if ($('tag-sync-banner').hidden || $('tag-sync-banner').dataset.state !== 'unknown' ||
          $('tag-sync-message').textContent !== 'Checking for the Sheet helper…' ||
          !$('tag-sync-credentials').hidden || !$('tag-sync-start').hidden || !$('tag-sync-retry').hidden) {
        throw new Error('The Sheet helper status is blank or shows controls while checking.');
      }
    `, undefined, `
      localStorage.setItem(${json(TRIAGE_SYNC_KEY)}, 'fictional-screenshot-helper-key');
      window.fetch = async () => new Promise(() => {});
    `],
    ['tag-sheet-setup', sheetStatus('token')],
    ['tag-sheet-ready', sheetStatus('ready'), undefined, helper(true)],
    ['tag-sheet-restarted', `
      await waitFor(() => $('tag-sync-banner').dataset.state === 'ready');
      window.fetch = async () => Response.json({}, { status: 401 });
      window.dispatchEvent(new Event('focus'));
      ${sheetStatus('token')}
      if (!$('tag-sync-message').textContent.includes('The Sheet helper restarted')) {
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
      if (${json(name)} !== 'tag-tab-focus') document.activeElement?.blur();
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

export async function withFictionalPreview(use: (preview: (name: string) => string) => Promise<void>) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'heartbeat-docs-fixture-'));
  const failures: unknown[] = [];
  try {
    const file = (name: string, value: unknown) => {
      const target = path.join(work, name);
      fs.writeFileSync(target, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
      return target;
    };
    const sheetBytes = Buffer.from(JSON.stringify(sheet(), null, 2));
    const build = path.join(work, 'build');
    fs.mkdirSync(build);
    const cli = tsx([path.join(REPO_ROOT, 'src', 'contacts', 'preview', 'contact-csv.ts'),
      '--sheet', file('example-sheet.json', sheetBytes), '--observations', file('example-texts.json', messages()),
      '--gmail', file('example-gmail.json', gmail), '--friendship-tag-catalogue', file('example-tags.json', catalogue),
      '--friendship-tag-proposals', file('example-proposals.json', proposals(sheetBytes)), '--time-zone', 'UTC', '--output', build],
    { cwd: REPO_ROOT });
    // Exit 2 is the expected persisted partial preview; anything else is a failure.
    if (cli.error) throw cli.error;
    if (cli.status !== 2) throw new Error(`contacts:csv exited ${cli.status}: ${cli.stderr}`);
    await use(name => path.join(build, 'preview', name));
  } catch (error) {
    failures.push(error);
  }
  cleanFolder(work, failures);
}

export async function main() {
  const args = process.argv.slice(2);
  const polish = args[0] === '--connections-polish';
  const outputArgs = polish ? args.slice(1) : args;
  if ((polish || outputArgs.length) && !(outputArgs.length === 2 && outputArgs[0] === '--output' && outputArgs[1])) {
    throw new Error('Usage: npm run docs:screenshots -- [--output <directory>] or --connections-polish --output <directory>');
  }
  const output = path.resolve(outputArgs[1] ?? path.join(REPO_ROOT, 'docs', 'assets', 'screenshots'));
  fs.mkdirSync(output, { recursive: true });
  await withFictionalPreview(async preview => {
    const checkConnections = `(() => {
      const warning = document.getElementById('connections-error');
      if (!warning?.hidden) throw new Error(warning?.textContent ?? 'Connections chart is missing.');
      const controls = [...document.querySelectorAll('.gn-grid .gn-controls button')];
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
      const homeGroup = inspect(`click($('#home-tag-group button'));`, true);
      const chartPerson = `chart('nodes', 'Maya Rivera');`;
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
      const shots: Shot[] = [[1440, 900], [390, 844]].flatMap(([width, height]) => {
        const shot = (page: string, name: string, script?: string): Shot => ({
          page: preview(page + '.html'), width, height, script, clips: [{ file: `${name}-${width}x${height}.png` }]
        });
        return [
          shot('dashboard', 'home'), shot('dashboard', 'home-person', homePerson), shot('dashboard', 'home-group', homeGroup),
          shot('connections', 'connections', checkConnections),
          shot('connections-empty', 'connections-empty', `if (!document.querySelector('#connections-empty') ||
            document.querySelector('#connections-map')) throw new Error('Expected the empty Connections page')`),
          shot('connections', 'connections-filters', `${checkConnections};document.querySelector('.graph-filters').open=true`),
          shot('connections', 'connections-person', `${checkConnections};${inspect(chartPerson)}`),
          shot('connections', 'connections-edit-tags', `${checkConnections};${inspect(chartPerson, false, true)}`),
          shot('connections', 'connections-group', `${checkConnections};${chartGroup}`),
          ...(width === 390 ? [shot('connections', 'connections-group-fan', `${checkConnections};${mobileFan}`)] : []),
          shot('people', 'people'), shot('people', 'people-person', peoplePerson),
          shot('triage', 'tag-all-details', inspect(tagPerson)),
          shot('triage', 'tag-all-editing', inspect(tagPerson, false, true)),
          shot('triage', 'tag-group-details', tagGroup)
        ];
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
            throw new Error('Group details or the Triage link are not usable');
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
      shots.push(...tagPolishShots(preview('triage.html')));
      await capture(shots, output);
      await capture(peopleActivityShots(preview), output);
      return;
    }
    const triage = preview('triage.html');
    await capture([
      { page: connections, width: 1280, height: 900, script: checkConnections, clips: [
        { file: 'dashboard-connections.png', to: '.graph-panel' }] },
      { page: preview('sources.html'), width: 1280, height: 900, clips: [
        { file: 'dashboard-sources.png', to: '#data-sources' }] },
      { page: triage, width: 1280, height: 900, script: TRIAGE_SCRIPT, clips: [
        { file: 'triage-cards.png', to: '#tag-page' },
        { file: 'triage-contact.png', from: '#tag-card', to: '#tag-sync' }] }
    ], output);
    await capture([{ page: triage, width: 960, height: 760, script: QUICK_TAG_SCREENSHOT, clips: [
      { file: 'quick-tag.png', from: '#quick-tag', to: '#quick-tag' }] }], output);
  });
}

if (require.main === module) main().catch(error => { process.stderr.write(`${error.stack ?? error}\n`); process.exitCode = 1; });
