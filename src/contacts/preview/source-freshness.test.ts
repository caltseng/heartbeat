import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findBrowser } from '../../../scripts/fixtures.ts';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { runBrowserChecks, tempFolder } from '../dev/fixtures.ts';
import { hash, scriptHash } from '../core/lib.ts';
import { resolvePeriod } from '../core/period.ts';
import { contactSuggestions, projectGoogleCSV } from '../model/contact-data.ts';
import { chartTag, dashboardChartKey } from '../model/decision-keys.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { renderTriagePage, renderWorkspace } from './contact-dashboard.ts';
import { renderStoreDashboard } from './store-dashboard.ts';
import { formatInstant, relativeAge, importSourceSection, freshnessSummary } from './source-freshness.ts';
import { sourceCardState } from './source-attention.ts';
import { IMPORT_GUIDE } from './import-guide.ts';
import { sourceProvenance, type FreshnessSource } from '../model/source-coverage.ts';
import type { MuseRecency, Observation } from '../links/messages-observations.ts';
import type { GmailSource } from '../sources/gmail-metadata.ts';
import type { DashboardProjection } from '../store/dashboard-summary.ts';

const built = '2026-12-06T18:00:00.000Z';
const DAY = 86400000;
const coverage = { start: null as string | null, end: null as string | null, completeness: 'partial', basis: 'Synthetic capture' };
const source = (name: string, retrievedAt: string | null, extra: Partial<FreshnessSource> = {}): FreshnessSource =>
  ({ source: name, family: 'other', label: `${name} label`, retrievedAt, asOf: null, coverage, ...extra });

test('relative ages and exact dates are plain, honest about their reference and never invent freshness', () => {
  assert.equal(relativeAge(30000, ' ago'), 'less than a minute ago');
  assert.equal(relativeAge(60000, ' ago'), '1 minute ago');
  assert.equal(relativeAge(5 * 3600000, ' ago'), '5 hours ago');
  assert.equal(relativeAge(5 * DAY, ' ago'), '5 days ago');
  assert.equal(relativeAge(90 * DAY, ' ago'), '2 months ago');
  assert.equal(relativeAge(800 * DAY, ' ago'), '2 years ago');
  assert.equal(relativeAge(-DAY, ' ago'), 'later than the reference time (check the clock)');
  assert.equal(relativeAge(Number.NaN, ' ago'), 'at an unknown time');
  assert.equal(formatInstant('2026-12-01T18:00:00.000Z', 'UTC'), 'Dec 1, 2026, 6:00 PM UTC');
  assert.equal(formatInstant('2026-12-01T18:00:00.000Z', 'America/Los_Angeles'), 'Dec 1, 2026, 10:00 AM PST');
});

test('source summary and cards show retrieval age without implying freshness', () => {
  const sources = [source('old', '2026-11-26T18:00:00.000Z'),
    source('missing', null, { coverage: { ...coverage, completeness: 'unknown' } })];
  const cards = importSourceSection(sources, built, 'UTC');
  const old = cards.match(/<article[^>]*id="source-old"[^]*?<\/article>/)[0];
  assert.match(old, /Last refresh <time[^>]+>Nov 26, 2026<\/time>/);
  assert.match(old, /Nov 26, 2026, 6:00 PM UTC \(<span data-age="2026-11-26T18:00:00.000Z">10 days before this page was built<\/span>\)/);
  assert.match(old, /<strong>Partial<\/strong> coverage/);
  assert.match(old, /<details class="source-disclosure"><summary class="ui-disclosure">Technical details<\/summary>/);
  assert.doesNotMatch(old, /Dec 6, 2026/, 'the build time never stands in for the retrieval time');
  const missing = cards.match(/<article[^>]*id="source-missing"[^]*?<\/article>/)[0];
  assert.match(missing, /data-source-state="unknown">Save date unknown/);
  assert.match(missing, /Last refresh unknown/);
  assert.match(missing, /Coverage unknown/);
  assert.doesNotMatch(missing, /data-age|Dec 6, 2026/);
  const summary = freshnessSummary(sources, built);
  assert.match(summary, /^<p class="source-summary">Data from 2 sources · oldest dated save <span data-age="2026-11-26T18:00:00.000Z">10 days[^<]*<\/span> · <a class="ui-link" href="sources.html">Sources<\/a><\/p>$/);
  assert.match(freshnessSummary([sources[1]], built), /Data from 1 source · retrieval dates unknown/);
  assert.doesNotMatch(freshnessSummary([sources[1]], built), /data-age=/);
});

test('combined saves show every constituent retrieval, not one newest time for all of them', () => {
  const combined = source('text-messages', '2026-12-05T00:00:00.000Z', { family: 'text-messages', retrievals: [
    { label: 'Messages source 1 (2 saved batches)', retrievedAt: '2026-11-20T00:00:00.000Z' },
    { label: 'Messages source 2 (1 saved batch)', retrievedAt: '2026-12-05T00:00:00.000Z' },
    { label: 'Messages source 3 (1 saved batch)', retrievedAt: null }] });
  const card = importSourceSection([combined], built, 'UTC');
  assert.match(card, /data-source-state="stale">Needs refresh/);
  assert.match(card, /Last refresh <time datetime="2026-12-05T00:00:00.000Z">Dec 5, 2026<\/time>/);
  assert.match(card, /<li>Messages source 1 \(2 saved batches\): Nov 20, 2026, 12:00 AM UTC/);
  assert.match(card, /<li>Messages source 2 \(1 saved batch\): Dec 5, 2026, 12:00 AM UTC/);
  assert.match(card, /<li>Messages source 3 \(1 saved batch\): retrieval date unknown<\/li>/);
  const summary = freshnessSummary([combined], built);
  assert.match(summary, /oldest dated save <span data-age="2026-11-20T00:00:00.000Z">/);
  assert.doesNotMatch(summary, /2026-12-05|Messages source 3/);
  const whatsapp = source('whatsapp', '2026-12-05T00:00:00.000Z', { family: 'whatsapp', museExportDay: '2026-12-05',
    museRetrievedAt: '2026-12-05T00:00:00.000Z', retrievals: [
      { label: 'Native batch', retrievedAt: '2026-11-01T00:00:00.000Z' },
      { label: 'Daily Muse export', retrievedAt: '2026-12-05T00:00:00.000Z' }] });
  assert.match(freshnessSummary([whatsapp], built), /oldest <span data-age="2026-12-05T00:00:00.000Z">/,
    'a daily export dates its platform even when an older native batch is still retained');
  assert.match(card, /<summary class="ui-disclosure">Technical details<\/summary>[^]*?<ul class="lineage">/);
  assert.ok(combined.retrievals);
  const unavailable: FreshnessSource['retrievals'][number] = { label: 'Unavailable batch', retrievedAt: null };
  assert.deepEqual(sourceProvenance({ ...combined, retrievals: [...combined.retrievals, { ...unavailable, usable: false }] })
    .retrievals, [...combined.retrievals, unavailable]);
});

test('only dated old saves and failed imports need attention', () => {
  const time = Date.parse(built), old = new Date(time - 14 * DAY).toISOString();
  const source = { id: 'source-email', label: 'Gmail', oldest: old, undated: true, failing: false, saves: 2 };
  assert.equal(sourceCardState(source, time - 1).kind, 'unknown', 'unknown constituents keep a newer combined save from appearing current');
  assert.equal(sourceCardState(source, time).kind, 'stale', 'the dated constituent reaches the cutoff');
  assert.equal(sourceCardState({ ...source, failing: true }, time).kind, 'failing');
  assert.equal(sourceCardState({ ...source, oldest: null }, time).kind, 'unknown');
  assert.equal(sourceCardState({ ...source, undated: false }, time - 1).kind, 'recent');
  assert.equal(sourceCardState({ ...source, saves: 0 }, time).kind, 'missing');
  assert.equal(sourceCardState({ ...source, saves: 0, failing: true }, time).kind, 'failing');
});

const daily = (family: 'text-messages' | 'messenger' | 'instagram', retrievedAt: string, label: string = family) =>
  source(family, retrievedAt, { family, viaMuse: true, museExportDay: retrievedAt.slice(0, 10), label });

test('daily Muse attention uses the newest save per platform and keeps archive evidence', () => {
  const archived = daily('messenger', '2026-10-01T00:00:00Z', 'Archived Messenger');
  const current = daily('messenger', '2026-12-04T18:00:00.000000Z');
  const stale = daily('instagram', '2026-12-04T17:59:59.999000Z');
  const native = source('native-meta-messenger', '2026-11-22T18:00:00Z', { family: 'messenger' });
  const card = (sources: FreshnessSource[], id = 'muse', time = built) =>
    importSourceSection(sources, time, 'UTC').match(new RegExp(`<article[^>]*id="source-${id}"[^]*?</article>`))?.[0] ?? '';

  const recent = card([archived, current]);
  assert.match(recent, /data-source-state="recent"/, 'exactly 48 hours is still current');
  assert.match(recent, /Archived Messenger[^]*Oct 1, 2026/, 'old saves stay in Technical details');
  assert.match(card([archived, current], 'muse', '2026-12-06T18:00:00.001Z'), /data-source-state="stale"/);
  assert.match(card([archived, current, stale]), /data-source-state="stale"[^]*Sync the Muse folder from Drive/);
  assert.match(card([native, current], 'messenger'), /data-source-state="covered">Covered by Muse[^]*Download a messages export/,
    'a daily export dates the platform, so its older native card defers to the Muse card');
  assert.match(card([native, current], 'messenger', '2026-12-30T00:00:00Z'), /data-source-state="covered"/,
    'the native card stays neutral while the Muse card carries the stale-export warning');
  const browser = source('text-messages', '2026-11-16T18:00:00Z', { family: 'text-messages' });
  const museTexts = source('muse-text-messages', '2026-12-05T18:00:00Z', { family: 'text-messages', viaMuse: true });
  assert.match(card([browser, museTexts], 'text-messages'), /data-source-state="recent"/,
    'a newer Muse report keeps an old browser batch from making Google Messages stale');
  assert.match(card([browser], 'text-messages'), /data-source-state="stale"/);
});

const now = '2026-11-26T12:00:00.000Z';
function workspace(sources?: FreshnessSource[], gmail?: GmailSource) {
  const snapshot = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\nAda Fixture,ada@example.invalid\nBo Fixture,bo@example.invalid\n'),
    'synthetic', now);
  const muse: MuseRecency[] = [{ source: 'messenger', retrievedAt: '2026-11-21T12:00:00.000Z', gaps: ['Synthetic gap'], selfIds: ['10001'],
    records: [{ chatType: 'one_to_one', reportedChatId: 'direct', reportedLatestSentAt: '2026-11-20T12:00:00.000Z',
      nativeEvidenceVerified: false, participants: [{ name: 'Owner', id: '10001' }, { name: 'Cy Fixture', id: '10002' }] }] }];
  const messages: Observation[] = [{ messageUiId: 'm1', threadUiId: 't1', coreUiIdMatches: true, isOutgoing: null, isRcs: null,
    inferredLocalDate: null, dateBasis: null, temporalPrecision: 'unknown', possibleInstantRange: null, yearIndependentlyVerified: false,
    requestedWindowMembership: 'unknown' }];
  const observations = { period: resolvePeriod({ preset: '7d', timeZone: 'UTC', asOf: now }), retrievedAt: null as string | null,
    messages, gaps: ['Synthetic capture gap'] };
  return renderWorkspace({ snapshot, observations, suggestions: [], gmail, muse, timeZone: 'UTC', sources });
}

test('source labels do not determine icons or which families are present', () => {
  const photo = source('photo-save-2', now, { family: 'facebook-photos', round: 2, label: 'Archive (round 99)' });
  const csv = source('google-contacts', now, { family: 'contacts-csv', label: 'Address book export' });
  const { sources } = workspace([photo, csv]);
  assert.match(sources, /id="source-photo-save-2"[^]*?<svg class="ui-icon"[^]*?id="source-photo-save-2-title">Archive \(round 99\)/);
  assert.match(sources, /id="source-text-messages"[^]*?data-source-state="missing">Never imported/);
});

test('Sources, Home and the sidebar agree on alerts and link to every affected card', (t: TestContext) => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'home-source-attention-synthetic-');
  const current = new Date().toISOString(), older = new Date(Date.now() - 20.5 * DAY).toISOString();
  const batch = source('messages', current, { retrievals: [
    { label: 'Older save', retrievedAt: older }, { label: 'Newer save', retrievedAt: current }
  ] });
  const cases = [
    [source('unknown', null)],
    [batch],
    [batch, source('email', null, { family: 'email', usable: false })],
    [daily('messenger', older), daily('messenger', current)],
    [daily('messenger', current), daily('instagram', older)]
  ];
  const urls = cases.map((sources, index) => {
    const dir = path.join(folder, String(index));
    fs.mkdirSync(dir);
    const pages = workspace(sources);
    fs.writeFileSync(path.join(dir, 'sources.html'), pages.sources);
    const home = path.join(dir, 'dashboard.html');
    fs.writeFileSync(home, pages.dashboard);
    return pathToFileURL(home).href;
  });
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe'),pages=${JSON.stringify(urls)};
const expected=[[],['source-messages'],['source-email','source-messages'],[],['source-muse']];
const checks={};let index=0,homeTiles=[];
frame.onload=()=>{
 const doc=frame.contentDocument,dot=doc.querySelector('.ui-attention'),show=!!expected[index].length;
 if(doc.body.dataset.workspacePage==='home'){
  homeTiles=[...doc.querySelectorAll('#home-tiles a[href^="sources.html#"]')];
  checks['home-'+index]=dot.hidden===!show&&doc.getElementById('home-attention-empty').hidden===show&&
   JSON.stringify(homeTiles.map(tile=>new URL(tile.href).hash.slice(1)))===JSON.stringify(expected[index]);
  if(index===4)checks['daily-platform']=homeTiles[0]?.querySelector('strong').textContent==='Instagram Muse export is stale';
  frame.src=homeTiles[0]?.href??new URL('sources.html',frame.src).href;return;
 }
 const alerts=[...doc.querySelectorAll('[data-source-state="stale"],[data-source-state="failing"]')];
 checks['sources-'+index]=dot.hidden===!show&&alerts.length===expected[index].length&&homeTiles.every(tile=>{
  const card=doc.getElementById(new URL(tile.href).hash.slice(1)),next=card?.querySelector('[data-source-next]');
  return alerts.some(alert=>card.contains(alert))&&!next.hidden&&next.textContent===tile.querySelector('small').textContent;
 });
 if(++index<pages.length)frame.src=pages[index];else finishBrowserCheck(checks);
};
frame.src=pages[0];document.body.append(frame);
`);
});

test('saved cards and available imports have actionable steps and honest counts and dates', () => {
  const fromSaved = source('text-messages', '2026-11-22T12:00:00.000Z', { family: 'text-messages',
    retrievals: [{ label: 'Saved batch 1', retrievedAt: '2026-11-22T12:00:00.000Z' },
      { label: 'Saved batch 2', retrievedAt: '2026-11-23T12:00:00.000Z' }] });
  const fromComplete = source('email', now, { family: 'email', savedCount: { value: 17, unit: 'email record' },
    coverage: { ...coverage, completeness: 'complete' } });
  const { sources } = workspace([fromSaved, fromComplete]);
  const section = sources.match(/<section class="source-overview" id="data-sources"[^]*?<\/section>/)[0];
  assert.match(section, />Import guide<\/summary>\s*<p>View saved data offline\.[^<]*Get fresh approval for new access, pairing, scope changes or exceeding limits\./);
  assert.match(section, /href="https:\/\/github\.com\/caltseng\/heartbeat\/blob\/main\/docs\/privacy\.md#standing-owner-approval-for-routine-bounded-runs">standing approval limits<\/a>/);
  const cards = [...section.matchAll(/<article[^>]* id="source-([^"]+)"[^]*?<\/article>/g)];
  assert.deepEqual(cards.map(card => card[1]), ['email', 'text-messages', ...IMPORT_GUIDE.map(guide => guide.id)
    .filter(id => id !== 'email' && id !== 'text-messages')]);
  const visible = section.split('<details class="panel source-more">')[0].replace(/<details[^>]*>[^]*?<\/details>/g, '');
  assert.doesNotMatch(visible, /Saved batch|end exclusive|Never imported/);
  for (const [html, id] of cards) {
    assert.match(html, /<ol class="import-steps"><li>[^<]+/);
    if (id === 'google-sheets') {
      assert.match(html, /To save tags, use your connected Sheet helper\. Only the owner can authorize writes\. If starting it manually, run <code>/);
    }
    if (id === 'text-messages') {
      assert.match(html, /<summary class="ui-disclosure">Use the browser<\/summary>[^]*?<code>--observations<\/code>/);
      assert.match(html, /<summary class="ui-disclosure">Use Muse on your device<\/summary>[^]*?<code>--muse [^<]+<\/code>/);
    } else {
      assert.match(html, id === 'email' ? /<summary class="ui-disclosure">How to refresh<\/summary>/ : /data-source-state="missing">Never imported/);
    }
  }
  assert.match(visible, /17 email records/);
  assert.match(visible, /2 usable saves/);
  assert.match(visible, /Last refresh <time[^>]+>Nov 23, 2026<\/time>/);
  assert.match(section, /<summary class="ui-disclosure">Technical details<\/summary>[^]*?Saved batch 1[^]*?Saved batch 2[^]*?<\/details>/);
  assert.match(section, /href="[^"]+\/docs\/import-data\.md"/);
});

test('unavailable store imports stay in the details but do not count toward saved freshness', () => {
  const workbookId = 'fixture-availability';
  const projection: DashboardProjection = {
    workbookId, builtAt: built, window: resolvePeriod({ preset: '30d', timeZone: 'UTC', asOf: built }),
    people: [], households: [], methods: [], tags: [], catalogue: [], direct: [], sources: [],
    decisions: { workbookId, generation: 1, epoch: 1, entries: {}, operations: [], heads: [], legacyHeads: [], priorTargets: 0,
      orphans: 0, chart: { hide: [], show: [], business: [], person: [], combine: [], lines: { direct: true, text: true, group: false } } },
    history: null, sourceDigest: hash('synthetic availability'), peopleTab: 'Fixture people'
  };
  const recent = { id: 'recent-import', platform: 'messenger' as const, retrievedAt: built, status: 'partial' };
  const unavailable: DashboardProjection['sources'][number] = {
    id: 'unavailable-import', platform: 'messenger', retrievedAt: null, status: 'unsupported'
  };
  const card = (sources: DashboardProjection['sources']) => renderStoreDashboard('synthetic', { ...projection, sources })
    ['sources.html'].match(/<article[^>]*id="source-messenger"[^]*?<\/article>/)[0];
  const mixed = card([recent, unavailable]);
  assert.match(mixed, /data-source-state="recent">Recently saved<\/span><span>1 usable save<\/span>/);
  assert.match(mixed, /Last refresh <time[^>]+>Dec 6, 2026<\/time>/);
  assert.match(mixed, /<li>unavailable-import: no usable save<\/li>/);
  const failed = { ...unavailable, status: 'failed' };
  assert.match(card([recent, failed]), /data-source-state="failing">Needs attention<\/span><span>1 usable save<\/span>/);
  assert.match(card([failed]), /data-source-state="failing">Needs attention<\/span><span>No usable saves<\/span>/);
});

test('the graph is the Connections hero; capture counts, sources and people live on their own pages', () => {
  const pages = workspace();
  const dashboard = pages.connections;
  const order = ['<header class="app-sidebar">', '<main', '<h1 id="graph-heading">Connections</h1>', 'Last updated', 'class="panel graph-panel"', 'class="panel about-data"', '</main>']
    .map(mark => dashboard.indexOf(mark));
  assert.ok(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1])), `hero order: ${order}`);
  assert.match(dashboard, /class="connections-heading"/);
  assert.doesNotMatch(dashboard, /class="source-summary"/);
  assert.match(dashboard, /<summary class="ui-disclosure">About this data<\/summary>[^]*Reading the chart/);
  assert.match(pages.sources, /<summary class="ui-disclosure">About this data<\/summary>[^]*Synthetic capture gap/);
  assert.doesNotMatch(pages.activity, /Synthetic capture gap/);
  for (const absent of ['class="cards', 'id="data-sources"', 'id="contact-search"', 'id="timeline"', 'id="naming-coverage"']) {
    assert.ok(!dashboard.includes(absent), absent);
  }
  for (const [name, html] of Object.entries(pages)) {
    const nav = html.match(/<nav id="app-nav"[^]*?<\/nav>/)[0];
    assert.equal([...nav.matchAll(/aria-current="page"/g)].length, 1, name);
    assert.deepEqual([...nav.matchAll(/<a class="ui-link" href="([^"]+)"/g)].map(match => match[1]),
      ['dashboard.html', 'reach-out.html', 'connections.html', 'people.html', 'link-people.html', 'activity.html', 'sources.html']);
    assert.ok(!nav.includes('triage.html'), 'no triage link without a selected Sheet');
    assert.equal(html.match(/<summary class="ui-disclosure">About this data<\/summary>/g)?.length ?? 0, ['dashboard', 'reachOut'].includes(name) ? 0 : 1, name);
    assert.equal(html.match(/<p class="source-summary">/g)?.length ?? 0, ['dashboard', 'connections'].includes(name) ? 0 : 1, name);
    if (name === 'people' || name === 'activity') assert.match(html, /class="source-summary"><a class="ui-link" href="sources\.html">Sources<\/a><\/p>/);
    const hasFooter = !['dashboard', 'sources'].includes(name);
    assert.equal(html.match(/<p class="footer">Last updated <time/g)?.length ?? 0, hasFooter ? 1 : 0, name);
    if (hasFooter) assert.match(html, /<p class="footer">Last updated <time[^>]*>Nov 26, 2026<\/time>/);
    if (name !== 'dashboard' && name !== 'connections') assert.ok(html.indexOf('<h1>') < html.indexOf('class="source-summary"'), name);
  }
  assert.match(pages.sources, /id="data-sources" aria-labelledby="sources-heading">\s*<h2 id="sources-heading">Saved sources<\/h2>/);
  assert.match(pages.sources, /id="source-text-messages"[^]*?Last refresh unknown/);
  assert.match(pages.sources, /id="source-muse"[^]*?Last refresh <time datetime="2026-11-21T12:00:00.000Z">/);
  // The unknown-period metric counts requestedWindowMembership === 'unknown' in plain words, not as failures or zeros.
  assert.match(pages.activity, /class="panel activity-summary"[^]*Cy Fixture[^]*<summary class="ui-disclosure">About this data<\/summary>[^]*id="unknown-count"[^>]*>—</);
  assert.match(pages.activity, /id="boundary-count"/);
});

test('activity buckets use the saved time zone and the directory retains named, raw and unlinked contacts', () => {
  const snapshot = projectGoogleCSV(Buffer.from([
    'Name,E-mail 1 - Value', 'Ada Fixture,ada@example.invalid', 'Zed Fixture,zed@example.invalid',
    'Cy Fixture,cy@example.invalid', '+15550101001,', ...Array.from({ length: 599 }, (_, i) => `Person ${i},`)
  ].join('\n')), 'synthetic', built);
  snapshot.contacts[1].sheet = { fields: {}, householdId: null, householdReview: null,
    householdStatus: 'blank', friendshipTags: ['Fixture friend'] };
  const gmail: GmailSource = { account: 'owner@example.invalid',
    coverage: { ...coverage, start: '2026-10-01T00:00:00Z', end: built },
    observations: [
      { timestamp: '2026-10-15T12:00:00Z', direction: 'received', from: 'zed@example.invalid', to: ['owner@example.invalid'], cc: [] },
      { timestamp: '2026-10-20T12:00:00Z', direction: 'received', from: 'zed@example.invalid',
        to: ['owner@example.invalid'], cc: ['bystander@example.invalid'] },
      { timestamp: '2026-11-25T12:00:00Z', direction: 'sent', from: 'owner@example.invalid', to: ['zed@example.invalid'], cc: [] },
      { timestamp: '2026-12-01T02:30:00Z', direction: 'received', from: 'zed@example.invalid', to: ['owner@example.invalid'], cc: [] },
      { timestamp: '2026-12-02T00:00:00Z', direction: 'sent', from: 'owner@example.invalid', to: ['zed@example.invalid', 'ada@example.invalid'], cc: [] }
    ] };
  const muse: MuseRecency[] = [{ source: 'messenger', retrievedAt: built, gaps: [], selfIds: ['10001'],
    records: [{ chatType: 'one_to_one', reportedChatId: 'direct', reportedLatestSentAt: '2026-11-29T23:00:00Z',
      nativeEvidenceVerified: false, participants: [{ name: 'Owner', id: '10001' }, { name: 'cy@example.invalid', id: '10002' }] }] }];
  const pages = renderWorkspace({ snapshot, observations: null, suggestions: [], gmail, muse, timeZone: 'America/Los_Angeles' });
  const summary = pages.activity.split('<details class="panel about-data">')[0];
  const days = [...summary.matchAll(/data-activity-day="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(days, ['2026-12-01', '2026-11-30', '2026-11-29', '2026-10-20', '2026-10-15']);
  const day = (value: string) => summary.split(`data-activity-day="${value}"`)[1].split('data-activity-day=')[0];
  assert.match(day('2026-12-01'), /1 other conversation with dated activity \(not direct contact\)<\/span><small>Gmail<\/small>/);
  assert.doesNotMatch(day('2026-12-01'), /data-person=/);
  assert.match(day('2026-11-30'), /Monday, Nov 30, 2026<\/time><\/h2>[^]*<button type="button" class="ui-row activity-person" data-person="[^"]+">[^]*<strong title="Zed Fixture">Zed Fixture<\/strong><small>Gmail · Direct chat<\/small><\/span><time datetime="2026-12-01T02:30:00Z" title="Nov 30, 2026, 6:30 PM PST">6:30 PM PST<\/time>/);
  assert.match(day('2026-11-29'), /Cy Fixture<\/strong><small>Messenger · Direct chat<\/small>/);
  assert.match(day('2026-10-20'), /1 other conversation/);
  assert.match(day('2026-10-15'), /<strong title="Zed Fixture">Zed Fixture<\/strong>[^]*datetime="2026-10-15T12:00:00Z"/);
  assert.doesNotMatch(summary, /<strong[^>]*>Ada Fixture/);
  assert.match(summary, /data-activity-filter="gmail" aria-pressed="false">Gmail<\/button>[^]*data-activity-filter="messenger"/);
  assert.equal(pages.people.match(/<li data-contact /g)?.length, 603);
  // The Dec 1 group email with Ada is newer than Zed's last direct email, so it is Zed's last contact.
  assert.match(pages.people, /<li data-contact data-business-tag="[^"]+" data-named="1" data-name="Zed Fixture"(?:(?!<\/li>)[^])*title="Contacted Dec 1 in [^"]+"/);
  assert.match(pages.people, /data-name="Cy Fixture">(?:(?!<\/li>)[^])*<\/time> · Messenger/);
  assert.match(pages.people, /<option value="Gmail">Gmail<\/option>[^]*<option value="Fixture friend">Fixture friend<\/option>/);
  assert.ok(pages.people.indexOf('data-name="Ada Fixture"') < pages.people.indexOf('data-name="+15550101001"'));
  assert.doesNotMatch(pages.people, /class="contact-household"/);
});

test('browser pages navigate locally, age retrievals against the device clock and never write browser storage', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-pages-synthetic-');
  const pages = workspace(undefined, { account: 'owner@example.invalid', retrievedAt: now, coverage,
    observations: [{ timestamp: now, direction: 'sent', from: 'owner@example.invalid', to: ['raw-peer@example.invalid'], cc: [] }] });
  for (const [name, file] of [['dashboard', 'dashboard.html'], ['connections', 'connections.html'],
    ['people', 'people.html'], ['activity', 'activity.html'], ['sources', 'sources.html']] as const) {
    fs.writeFileSync(path.join(folder, file), pages[name]);
  }
  const harness = path.join(folder, 'browser.html'), url = (file: string) => pathToFileURL(path.join(folder, file)).href;
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px;border:0';
const checks={};let phase=0,storage=null;
const keys=win=>JSON.stringify(Object.keys(win.localStorage).sort().map(k=>[k,win.localStorage.getItem(k)]));
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow;
if(storage===null)storage=keys(win);
if(phase===4){
 if(doc.body.dataset.workspacePage==='home')return;
 checks.legacyMap=doc.body.dataset.workspacePage==='connections'&&win.location.hash==='#connections-map'&&
   !!doc.getElementById('connections-map');
 checks.noStorage=keys(win)===storage;finishBrowserCheck(checks);return;
}
if(doc.body.dataset.workspacePage==='home'){
checks.home=doc.querySelector('.site-nav [aria-current="page"]').getAttribute('href')==='dashboard.html'&&
  !!doc.querySelector('#home-greeting')&&win.location.hash==='#home-recent';
const brand=doc.querySelector('.app-brand img'),brandBox=brand.getBoundingClientRect();
checks.desktopWordmark=brand.currentSrc===brand.src&&brandBox.width>0&&
  brandBox.right<=doc.querySelector('.app-sidebar').getBoundingClientRect().right&&
  brand.naturalWidth>=2*brandBox.width&&brand.naturalHeight>=2*brandBox.height;
doc.querySelector('.app-find').focus();
doc.dispatchEvent(new win.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}));
const query=doc.getElementById('app-query');query.value='bo';query.dispatchEvent(new win.Event('input'));
const matches=doc.querySelectorAll('#app-results .ui-row');
const search=doc.getElementById('app-search');
checks.find=search.open&&matches.length===1&&matches[0].textContent.includes('Bo Fixture');
if(!checks.find){finishBrowserCheck(checks);return;}
matches[0].click();
const selected=doc.querySelector('.app-side .app-selection');
checks.selection=selected?.querySelector('h2').textContent==='Bo Fixture'&&
  selected.querySelector('[aria-label="Mark reached out to Bo Fixture"]')?.hidden===false;
win.location.hash='graph-guide';return;}
if(phase===0){
const panel=doc.querySelector('.graph-panel').getBoundingClientRect();
checks.heroVisible=panel.top<win.innerHeight/2&&panel.height>400;
checks.activeNav=doc.querySelector('.site-nav [aria-current="page"]').getAttribute('href')==='connections.html'&&
  win.location.hash==='#graph-guide'&&!!doc.getElementById('graph-guide');
const heading=doc.querySelector('.connections-heading');
checks.updated=heading.querySelector('time').textContent==='Nov 26, 2026'&&doc.querySelectorAll('main time').length===1;
checks.sourceLink=heading.querySelector('a').getAttribute('href')==='sources.html'&&!doc.querySelector('.source-summary');
const model=JSON.parse(doc.getElementById('connections-data').textContent);
const peer=model.nodes.find(node=>node.label==='raw-peer@example.invalid');
const find=doc.getElementById('connection-search');find.value=peer.label;find.dispatchEvent(new win.Event('input'));
doc.querySelector('[data-network-node="'+peer.id+'"]').dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const review=doc.getElementById('connection-link-review');
checks.reviewLink=!!review.closest('.app-side')&&!review.hidden&&review.getAttribute('href')==='sources.html#candidate-links';
phase=1;frame.src=doc.querySelector('.site-nav a[href="people.html"]').href;return;}
if(phase===1){
const search=doc.getElementById('contact-search');search.value='bo';search.dispatchEvent(new win.Event('input'));
checks.search=doc.getElementById('contact-count').textContent==='1 contact shown';
const selectedRow=doc.querySelector('[data-contact]:not([hidden]) .contact-select');
selectedRow.click();
const details=doc.querySelector('.app-side #contact-inspector:not([hidden])');
const showsSavedTags=[...details.querySelectorAll('h3')].some(heading=>heading.textContent==='Tags');
const hasNoChatHistory=!details.querySelector('.app-chats:not([hidden])');
const opened=doc.getElementById('selected-contact').textContent==='Bo Fixture'&&!!details.querySelector('.app-contact:not([hidden]) .ci-value')?.textContent&&
doc.querySelector('[data-contact][aria-current="true"]')?.dataset.name==='Bo Fixture';
details.querySelector('[data-close]').click();
checks.inspect=opened&&showsSavedTags&&hasNoChatHistory&&details.hidden&&doc.activeElement===selectedRow&&
!doc.querySelector('[data-contact][aria-current="true"]');
phase=2;frame.src=${JSON.stringify(url('activity.html'))};return;}
if(phase===2){
checks.counts=doc.getElementById('unknown-count').textContent==='1'&&doc.getElementById('inside-count').textContent==='0';
phase=3;frame.src=${JSON.stringify(url('sources.html'))};return;}
const card=doc.getElementById('source-muse');
checks.cardAge=/^\\d+ (days?|months?|years?) ago$/.test(card.querySelector('[data-age]').textContent);
checks.cardUnknown=doc.getElementById('source-text-messages').textContent.includes('Last refresh unknown');
checks.technicalClosed=[...doc.querySelectorAll('#data-sources details')].every(detail=>!detail.open);
const cardBox=doc.getElementById('data-sources').getBoundingClientRect();checks.sourcesProminent=cardBox.top<win.innerHeight/2;
phase=4;frame.src=${JSON.stringify(url('dashboard.html'))}+'#connections-map';
};
frame.src=${JSON.stringify(url('dashboard.html'))}+'#home-recent';document.body.append(frame);
`);
});

test('mobile Find anyone returns focus through the search dialog and person sheet', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-mobile-search-');
  const home = path.join(folder, 'dashboard.html');
  fs.writeFileSync(home, workspace().dashboard);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:390px;height:844px;border:0';
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,checks={};
const brand=doc.querySelector('.app-brand'),logo=brand.querySelector('img');
const target=brand.getBoundingClientRect(),box=logo.getBoundingClientRect();
checks.mobileBrand=logo.currentSrc===doc.querySelector('link[rel="icon"]').href&&logo.currentSrc!==logo.src&&
  target.width>=44&&target.height>=44&&box.width>0&&logo.naturalWidth>=2*box.width&&logo.naturalHeight>=2*box.height;
const find=doc.querySelector('.app-mobile-search'),search=doc.getElementById('app-search'),query=doc.getElementById('app-query');
const shortcut=()=>doc.activeElement.dispatchEvent(new win.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}));
const cancel=dialog=>dialog.dispatchEvent(new win.Event('cancel',{cancelable:true}));
find.focus();shortcut();
query.value='bo';query.dispatchEvent(new win.Event('input'));
const matches=doc.querySelectorAll('#app-results .ui-row');
checks.find=search.matches(':modal')&&doc.activeElement===query&&matches.length===1&&matches[0].textContent.includes('Bo Fixture');
matches[0].click();
const detail=doc.getElementById('app-mobile-details'),close=detail.querySelector('[data-close]');
checks.selection=detail.matches(':modal')&&detail.querySelector('.app-selection h2').textContent==='Bo Fixture'&&doc.activeElement===close;
shortcut();checks.searchOverDetails=search.matches(':modal')&&doc.activeElement===query;
cancel(search);checks.returnToDetails=!search.open&&doc.activeElement===close;
cancel(detail);checks.returnToFind=!detail.open&&doc.activeElement===find;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(home).href)};document.body.append(frame);
`);
});

test('an old chart bookmark opens the Connections empty state after a rebuild without chartable data', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-old-chart-bookmark-');
  const snapshot = projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now);
  const pages = renderWorkspace({ snapshot, observations: null, suggestions: [] });
  const home = path.join(folder, 'dashboard.html');
  fs.writeFileSync(home, pages.dashboard);
  fs.writeFileSync(path.join(folder, 'connections.html'), pages.connections);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
const doc=frame.contentDocument;
if(doc.body.dataset.workspacePage==='home')return;
finishBrowserCheck({destination:doc.body.dataset.workspacePage==='connections'&&frame.contentWindow.location.hash==='#connections-map',
empty:!!doc.getElementById('connections-empty')&&!doc.getElementById('connections-map')});
};
frame.src=${JSON.stringify(pathToFileURL(home).href)}+'#connections-map';document.body.append(frame);
`);
});

test('Recently in touch lists up to five saved people and dates the latest saved activity', t => {
  const names = Array.from({ length: 6 }, (_, index) => `Fixture ${index + 1}`);
  const snapshot = projectGoogleCSV(Buffer.from(`Name,E-mail 1 - Value\n${names.map((name, index) =>
    `${name},peer${index + 1}@example.invalid`).join('\n')}\n`), 'synthetic', now);
  const gmail: GmailSource = { account: 'owner@example.invalid', retrievedAt: now, coverage,
    observations: [...names.map((_, index) => `peer${index + 1}`), 'unlinked1', 'unlinked2', 'unlinked3', 'unlinked4', 'unlinked5']
      .map<GmailSource['observations'][number]>((label, index) => ({ timestamp: `2026-11-${String(12 + index).padStart(2, '0')}T12:00:00Z`,
        direction: 'sent', from: 'owner@example.invalid', to: [`${label}@example.invalid`], cc: [] })) };
  const pages = renderWorkspace({ snapshot, observations: null, suggestions: [], gmail, timeZone: 'UTC' });
  assert.match(pages.activity, /5 other conversations with dated activity \(not direct contact\)|unlinked5@example\.invalid/);
  assert.match(pages.dashboard, /id="home-recent-heading">Recently in touch<\/h2><a class="ui-link" href="activity\.html">Activity<\/a>/);
  assert.match(pages.dashboard, /class="home-recent-description">One-to-one chats, as of Nov 22<\/p>/);
  const empty = renderWorkspace({ snapshot, observations: null, suggestions: [], timeZone: 'UTC' }).dashboard;
  assert.match(empty, /class="home-recent-description">One-to-one chats<\/p>/);
  assert.match(empty, /No recent contact with saved people yet\./);
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-recent-people-'), home = path.join(folder, 'dashboard.html');
  fs.writeFileSync(home, pages.dashboard);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
const rows=[...frame.contentDocument.querySelectorAll('#home-recent .ui-row-copy')];
finishBrowserCheck({people:rows.map(row=>row.querySelector('strong').textContent).join('|')==='Fixture 6|Fixture 5|Fixture 4|Fixture 3|Fixture 2',
sources:rows.every(row=>row.querySelector('small').textContent==='Gmail')});
};
frame.src=${JSON.stringify(pathToFileURL(home).href)};document.body.append(frame);
`);
});

test('Find anyone and the sidebar wait for store business choices while Connections loads', (t: TestContext) => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-search-startup-'), file = path.join(folder, 'connections.html');
  const workbookId = 'synthetic-search';
  const html = renderStoreDashboard('synthetic', {
    workbookId, builtAt: built, window: resolvePeriod({ preset: '30d', timeZone: 'UTC', asOf: built }),
    people: ['Alpha', 'Beta'].map<DashboardProjection['people'][number]>(id =>
      ({ id, name: `${id} Fixture`, householdId: null, interval: null, isSelf: 0 })),
    households: [], methods: [], tags: [], catalogue: [], sources: [],
    direct: [{ personId: 'Alpha', platform: 'messenger', accountId: 'fixture-account', importId: 'fixture-import',
      lastDay: '2026-12-06', latestDay: '2026-12-06', latestObservedAt: built, days: 1, medianGap: null,
      observedAt: built, coverage: 'partial' }],
    decisions: { workbookId, generation: 1, epoch: 1, entries: {}, operations: [], heads: [], legacyHeads: [], priorTargets: 0,
      orphans: 0, chart: { hide: [], show: [], business: [chartTag('', dashboardChartKey('Beta'))],
        person: [], combine: [], lines: { direct: true, text: true, group: false } } },
    history: null, sourceDigest: hash('synthetic search'), peopleTab: 'Fixture people'
  })['connections.html'];
  const delay = `(()=>{const read=Response.prototype.text;let resume;
const ready=new Promise(resolve=>{resume=resolve;});
Response.prototype.text=function(){return ready.then(()=>read.call(this));};
window.resumeConnections=()=>{Response.prototype.text=read;resume();};})();`;
  fs.writeFileSync(file, html.replace('script-src ', `script-src ${scriptHash(delay)} `).replace('</head>', `<script>${delay}</script></head>`));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px;border:0';
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow;
const search=doc.getElementById('app-search'),status=doc.getElementById('app-search-status');
const count=key=>doc.querySelector('[data-nav-count="'+key+'"]'),results=doc.getElementById('app-results');
doc.dispatchEvent(new win.KeyboardEvent('keydown',{key:'k',ctrlKey:true}));
const pending=search.open&&status.textContent.startsWith('Loading')&&!results.children.length;
const countsPending=count('people').hidden&&count('triage').hidden;
win.resumeConnections();
await win.heartbeatConnectionsReady;
finishBrowserCheck({pending,countsPending,ready:search.open&&results.querySelector('strong')?.textContent==='Alpha Fixture'&&
  results.children.length===1&&status.textContent==='',counts:count('people').textContent==='1'&&count('triage').textContent==='1'});
};
frame.src=${JSON.stringify(pathToFileURL(file).href)};document.body.append(frame);`);
});

test('Find anyone and the workspace group roster follow the People number preference', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-unsaved-numbers-synthetic-');
  const file = path.join(folder, 'dashboard.html');
  const owner = { name: 'Owner Fixture', id: '100001' };
  const named = { name: 'Ada Fixture', id: '200001' };
  const number = { name: '+1 (202) 555-0147', id: '300001' };
  const snapshot = projectGoogleCSV(Buffer.from(`Name\nAda Fixture\n${number.name}\n`), 'synthetic', now);
  const { dashboard } = renderWorkspace({ snapshot, observations: null, suggestions: [], timeZone: 'UTC',
    muse: [{ source: 'messenger', retrievedAt: now, selfIds: [owner.id], gaps: [], records: [
      { chatType: 'one_to_one', reportedChatId: 'direct-number', nativeEvidenceVerified: false,
        reportedLatestSentAt: now, participants: [owner, number] },
      { chatType: 'group', reportedChatId: 'group-mixed', groupName: 'Mixed Circle', nativeEvidenceVerified: false,
        reportedLatestSentAt: now, participants: [owner, named, number] }
    ] }] });
  fs.writeFileSync(file, dashboard);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px;border:0';
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,checks={};
const data=JSON.parse(doc.getElementById('workspace-data').textContent);
const group=data.groups.find(group=>group.name==='Mixed Circle');
const find=doc.querySelector('.app-find');
checks.openGroup=win.heartbeatOpenWorkspaceGroup(group.id,find);
const read=()=>{
 const names=selector=>[...doc.querySelectorAll(selector)].map(row=>row.textContent);
 const roster=names('.app-members .ui-row-copy'), results=names('#app-results strong');
 return {people:Number(doc.querySelector('[data-nav-count="people"]').textContent),
   named:roster.includes('Ada Fixture')&&results.includes('Ada Fixture'),
   numberInRoster:roster.includes(${JSON.stringify(number.name)}),
   numberInSearch:results.includes(${JSON.stringify(number.name)})};
};
win.localStorage.removeItem('heartbeat.showUnsavedNumbers.v1');
const refresh=()=>doc.dispatchEvent(new win.Event('heartbeat-unsaved-numbers'));
refresh();
find.click();
const hidden=read();
checks.defaultsOff=hidden.people===1&&hidden.named&&!hidden.numberInRoster&&!hidden.numberInSearch;
win.localStorage.setItem('heartbeat.showUnsavedNumbers.v1','true');refresh();
const shown=read();
checks.toggledOn=shown.people===2&&shown.named&&shown.numberInRoster&&shown.numberInSearch;
win.localStorage.setItem('heartbeat.showUnsavedNumbers.v1','false');refresh();
checks.toggledOff=JSON.stringify(read())===JSON.stringify(hidden);
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(file).href)};document.body.append(frame);`);
});

test('Find anyone on Activity saves individual outreach and respects an exclusion', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-activity-actions-');
  const activity = path.join(folder, 'activity.html');
  fs.writeFileSync(activity, workspace().activity);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px;border:0';
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,checks={};
const $=id=>doc.getElementById(id);
doc.querySelector('.app-find').click();
const query=$('app-query');query.value='bo';query.dispatchEvent(new win.Event('input'));
$('app-results').querySelector('.ui-row').click();
const selected=doc.querySelector('.app-side .app-selection');
const mark=selected.querySelector('[aria-label="Mark reached out to Bo Fixture"]');
const mail=()=>selected.querySelector('.app-methods a[href="mailto:bo@example.invalid"]');
const status=selected.querySelector('.app-action-status');
checks.methods=mail()?.title==='Email Bo Fixture'&&mark.hidden===false;
mark.click();
const reach=JSON.parse($('reach-out-data').textContent);
const person=reach.candidates.find(candidate=>candidate.members.some(member=>member.name==='Bo Fixture'));
const key=reach.namespace+person.id, saved=win.localStorage.getItem(key);
checks.saved=JSON.parse(saved)?.kind==='reached-out'&&status.textContent.startsWith('Marked reached out');
selected.querySelector('[aria-label="More actions for Bo Fixture"]').click();
selected.querySelector('[aria-label="Exclude Bo Fixture from reach-out suggestions"]').click();
checks.excluded=mark.hidden&&!mail()&&status.textContent.startsWith('Excluded');
mark.click();
checks.cannotSaveExcluded=win.localStorage.getItem(key)===saved&&status.textContent.includes('This person is no longer eligible.');
selected.querySelector('[aria-label="Restore Bo Fixture to reach-out suggestions"]').click();
checks.restored=!mark.hidden&&!!mail()&&status.textContent.startsWith('Restored');
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(activity).href)};document.body.append(frame);
`);
});

function taggedSheet(tags = ['Choir']) {
  const sheet = { schemaVersion: 1, kind: 'google-sheets-contacts', dataClass: 'synthetic', spreadsheetId: 'fixture-sheet',
    selectedTab: 'Fixture People', retrievedAt: built, asOf: built, tabs: [{ title: 'Fixture People', values: [
      ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
        'Source CSV rows', 'Household (review)', 'friendship_tags'],
      ['a', 'Ada Fixture', [], [{ label: 'Home', value: 'ada@example.invalid' }], [], [], [], '', []],
      ['b', 'Bo Fixture', [], [{ label: 'Home', value: 'bo@example.invalid' }], [], [], [], '', tags]
    ] }] };
  return projectPreviewSheet(Buffer.from(JSON.stringify(sheet)), 'synthetic', built);
}

test('the person menu saves a business choice across pages and Recent saves can undo it', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-person-business-');
  const gmail: GmailSource = { account: 'owner@example.invalid', retrievedAt: built, coverage,
    observations: [{ timestamp: '2026-12-05T18:00:00.000Z', direction: 'sent',
      from: 'owner@example.invalid', to: ['bo@example.invalid'], cc: [] }] };
  const pages = renderWorkspace({ snapshot: taggedSheet(), observations: null, suggestions: [], gmail, timeZone: 'UTC' });
  const urls = Object.fromEntries(['people', 'connections'].map(name => {
    const file = path.join(folder, name + '.html');
    fs.writeFileSync(file, name === 'people' ? pages.people : pages.connections);
    return [name, pathToFileURL(file).href];
  }));
  runChecks(path.join(folder, 'reader.html'), `
(async()=>{
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px;border:0';
document.body.append(frame);
const urls=${JSON.stringify(urls)},checks={};
async function open(page){
 await new Promise(resolve=>{frame.onload=resolve;frame.src=urls[page];});
 return frame.contentDocument;
}
const bo=doc=>[...doc.querySelectorAll('.contact-select')].find(button=>button.textContent.includes('Bo Fixture'));
const menu=doc=>doc.querySelector('[aria-label="More actions for Bo Fixture"]');
const choice=doc=>menu(doc).parentElement.querySelector('[data-workspace-edit]');
let doc=await open('people');
bo(doc).click();menu(doc).click();
checks.mark=choice(doc).textContent==='Mark as business'&&choice(doc).checkVisibility()&&
 menu(doc).parentElement.querySelector('[aria-label="Exclude Bo Fixture from reach-out suggestions"]').checkVisibility();
choice(doc).click();
await Promise.resolve();
checks.removed=!bo(doc)?.checkVisibility()&&!doc.querySelector('.app-side .app-selection');
doc=await open('connections');
await frame.contentWindow.heartbeatConnectionsReady;
const chart=JSON.parse(doc.getElementById('connections-data').textContent);
const id=chart.nodes.find(node=>node.label==='Bo Fixture').id;
const show=doc.getElementById('business-filter');
const openGraph=()=>frame.contentWindow.heartbeatOpenGraphPerson(id);
checks.chartFiltered=!openGraph();
show.click();openGraph();menu(doc).click();
checks.opposite=choice(doc).textContent==='Not a business'&&choice(doc).checkVisibility();
doc=await open('people');
doc.querySelector('[data-business-saves]').click();
const recent=doc.querySelector('#app-saves[open]');
recent.querySelector('[aria-label="Undo: Bo Fixture marked as business"]').click();
await Promise.resolve();
checks.undone=bo(doc)?.checkVisibility()&&recent.querySelector('[role="status"]').textContent==='Business choice undone.';
recent.querySelector('[data-close]').click();
bo(doc).click();menu(doc).click();
checks.restoredLabel=choice(doc).textContent==='Mark as business';
choice(doc).click();
const preferences=frame.contentWindow.heartbeatChartPreferences;
const stale=preferences.recentBusinessSaves()[0];
preferences.directoryChoice(stale.tag,null).change(false);
preferences.directoryChoice(stale.tag,null).change(true);
checks.staleUndo=!preferences.undoBusinessSave(stale)&&preferences.directoryChoice(stale.tag,null).active;
finishBrowserCheck(checks);
})().catch(error=>finishBrowserCheck({error:String(error)}));
`);
});

test('store-backed business Undo survives unrelated decisions and refuses newer choices for the same person', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'store-business-undo-'), file = path.join(folder, 'people.html');
  const workbookId = 'synthetic-business-undo';
  const tags = ['Alice', 'Bob'].map(id => chartTag('', dashboardChartKey(id)));
  const pages = renderStoreDashboard('synthetic', {
    workbookId, builtAt: built, window: resolvePeriod({ preset: '30d', timeZone: 'UTC', asOf: built }),
    people: ['Alice', 'Bob'].map<DashboardProjection['people'][number]>(id =>
      ({ id, name: `${id} Fixture`, householdId: null, interval: null, isSelf: 0 })),
    households: [], methods: [], tags: [], catalogue: [], sources: [], direct: [],
    decisions: { workbookId, generation: 1, epoch: 1, entries: {}, operations: [], heads: [], legacyHeads: [], priorTargets: 0,
      orphans: 0, chart: { hide: [], show: [], business: [], person: [], combine: [],
        lines: { direct: true, text: true, group: false } } },
    history: null, sourceDigest: hash('synthetic business undo'), peopleTab: 'Fixture people'
  });
  fs.writeFileSync(file, pages['people.html']);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
 const p=frame.contentWindow.heartbeatChartPreferences;
 const [alice,bob]=${JSON.stringify(tags)};
 const choice=tag=>p.directoryChoice(tag,null);
 choice(alice).change(true,'Alice Fixture');
 const first=p.recentBusinessSaves()[0];
 choice(bob).change(true,'Bob Fixture');
 const independent=p.undoBusinessSave(first)&&!choice(alice).active&&choice(bob).active;
 choice(alice).change(true,'Alice Fixture');
 const stale=p.recentBusinessSaves()[0];
 choice(alice).change(false);
 choice(alice).change(true);
 const staleUndo=!p.undoBusinessSave(stale)&&choice(alice).active;
 choice(alice).change(false,'Alice Fixture');
 const racingSave=p.recentBusinessSaves()[0];
 const bridge=frame.contentWindow.heartbeatDecisions,revision=bridge.businessRevision;
 bridge.businessRevision=tags=>{
   const stamp=revision(tags);
   bridge.businessRevision=revision;
   choice(alice).change(true);
   choice(alice).change(false);
   return stamp;
 };
 finishBrowserCheck({independent,staleUndo,concurrentUndo:!p.undoBusinessSave(racingSave)&&!choice(alice).active});
};
frame.src=${JSON.stringify(pathToFileURL(file).href)};document.body.append(frame);
`);
});

test('the People sheet fits and Edit tags remains clickable at 1113px and 320px', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-person-sheet-');
  const page = path.join(folder, 'people.html');
  const gmail: GmailSource = { account: 'owner@example.invalid', retrievedAt: built, coverage,
    observations: [{ timestamp: '2026-12-05T18:00:00.000Z', direction: 'sent',
      from: 'owner@example.invalid', to: ['bo@example.invalid'], cc: [] }] };
  const longTags = ['North', 'South'].map(direction =>
    `NeighborhoodEmergencyPreparednessAndMutualAidVolunteers-${direction}`);
  fs.writeFileSync(page, renderWorkspace({ snapshot: taggedSheet(['Choir', ...longTags]),
    observations: null, suggestions: [], gmail, timeZone: 'UTC' }).people);
  runChecks(path.join(folder, 'reader.html'), `
const checks={};
async function run(width) {
 const frame=document.createElement('iframe');frame.style.cssText='width:'+width+'px;height:844px;border:0';
 frame.dataset.check='People sheet '+width+'px: loading';
 await new Promise(resolve=>{
   frame.onload=resolve;frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
 });
 frame.dataset.check='People sheet '+width+'px: checking layout and Edit tags';
 const doc=frame.contentDocument;
 [...doc.querySelectorAll('.contact-select')].find(button=>button.textContent.includes('Bo Fixture')).click();
 const panel=doc.querySelector('#app-mobile-details[open]');
 const edit=panel.querySelector('#connection-edit-tags'),editor=panel.querySelector('#connection-tag-editor');
 // Dump-DOM virtual time can expire without advancing the iframe's animation timeline.
 // Measure the settled layout without waiting for a compositor frame.
 for(const animation of panel.getAnimations())animation.finish();
 checks['fits '+width]=panel.scrollWidth===panel.clientWidth;
 edit.scrollIntoView({block:'nearest',inline:'nearest'});
 const bounds=panel.getBoundingClientRect(),box=edit.getBoundingClientRect();
 checks['clickable '+width]=box.width>0&&box.left>=bounds.left&&box.right<=bounds.left+panel.clientWidth&&
   edit.contains(doc.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
 edit.click();
 const choir=editor.querySelector('[aria-label="Choir"]');
 checks['editor '+width]=!editor.hidden&&panel.scrollWidth===panel.clientWidth&&
   choir.textContent==='Choir'&&choir.getAttribute('aria-pressed')==='true'&&
   getComputedStyle(choir.querySelector('svg')).visibility==='visible';
 const choices=[...editor.querySelectorAll('.tag-choice > span')];
 checks['long labels '+width]=${JSON.stringify(longTags)}.every(tag=>{
   const label=choices.find(choice=>choice.textContent===tag);
   if(!label||label.scrollWidth!==label.clientWidth||label.clientHeight<=choir.querySelector('span').clientHeight)return false;
   const suffix=doc.createRange();
   suffix.setStart(label.firstChild,tag.lastIndexOf('-')+1);
   suffix.setEndAfter(label.firstChild);
   const bounds=label.getBoundingClientRect();
   const iconWidth=label.previousElementSibling.getBoundingClientRect().width;
   return iconWidth===choir.querySelector('svg').getBoundingClientRect().width&&
     [...suffix.getClientRects()].every(rect=>rect.left>=bounds.left-1&&rect.right<=bounds.right+1);
 });
 frame.remove();
}
(async()=>{for(const width of [1113,320])await run(width);finishBrowserCheck(checks);})().catch(error=>finishBrowserCheck({[String(error)]:false}));
`);
});

test('Home and its open inspector reflect confirmed tags, not drafts or older Sheet read-backs', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-tag-counts-');
  const home = path.join(folder, 'dashboard.html');
  fs.writeFileSync(home, renderWorkspace({ snapshot: taggedSheet(), observations: null, suggestions: [] }).dashboard);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px;border:0';
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,checks={};
const $=id=>doc.getElementById(id),key=(prefix,tab,id)=>'heartbeat.friendshipTag'+prefix+'.v1:'+JSON.stringify(['fixture-sheet',tab,id]);
const put=(prefix,tab,id,value)=>win.localStorage.setItem(key(prefix,tab,id),JSON.stringify(value));
const updated='2026-12-07T00:00:00Z',earlier='2026-12-05T00:00:00Z';
const progress=()=>[$('home-tagged').textContent,$('home-tag-total').textContent,
 doc.querySelector('[data-nav-count="triage"]').hidden?'0':doc.querySelector('[data-nav-count="triage"]').textContent].join('/');
const refresh=()=>doc.dispatchEvent(new win.Event('heartbeat-sheet-readback'));
put('Draft','Fixture People','a',{base:[],tags:['Draft']});
put('Saved','Other tab','a',{savedAt:updated,tags:['Wrong tab']});
put('Saved','Fixture People','a',{savedAt:earlier,tags:['Old tag']});
refresh();checks.scopedAndFresh=progress()==='1/2/1';
doc.querySelector('.app-find').click();
$('app-results').querySelector('.ui-row').click();
const tags=doc.querySelector('.app-selection .app-tags'),close=doc.activeElement;
checks.initial=tags.textContent.includes('No saved tags');
put('Saved','Fixture People','a',{savedAt:updated,tagsSavedAt:earlier,tags:['Old tag']});
refresh();checks.fieldTimestamp=progress()==='1/2/1'&&tags.textContent.includes('No saved tags');
put('Saved','Fixture People','a',{savedAt:updated,tagsSavedAt:updated,tags:['Saved tag']});
refresh();checks.confirmed=progress()==='2/2/0'&&tags.textContent.includes('Saved tag')&&doc.activeElement===close;
put('Saved','Fixture People','b',{savedAt:updated,tags:[]});
win.dispatchEvent(new win.StorageEvent('storage',{key:key('Saved','Fixture People','b')}));
checks.removal=progress()==='1/2/1';
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(home).href)};document.body.append(frame);
`);
});

test('Sheet Undo shows the verified restored tags for triage and the dashboard after reload', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-undo-tags-');
  const snapshot = taggedSheet();
  const triage = path.join(folder, 'triage.html'), dashboard = path.join(folder, 'dashboard.html');
  fs.writeFileSync(triage, renderTriagePage({ snapshot, observations: null }));
  fs.writeFileSync(dashboard, renderWorkspace({ snapshot, observations: null, suggestions: [] }).dashboard);
  runChecks(path.join(folder, 'reader.html'), `
(async()=>{
const frame=document.createElement('iframe'),checks={};
document.body.append(frame);
const open=url=>new Promise(resolve=>{frame.onload=()=>resolve(frame.contentDocument);frame.src=url;});
const triage=${JSON.stringify(pathToFileURL(triage).href)},dashboard=${JSON.stringify(pathToFileURL(dashboard).href)};
const key=(tab,id)=>'heartbeat.friendshipTagSaved.v1:'+JSON.stringify(['fixture-sheet',tab,id]);
const saved=JSON.stringify({savedAt:'2026-12-07T00:00:00Z',tags:['Undo me'],christianStatus:true});
const target=key('Fixture People','b'),otherTab=key('Other tab','b'),otherContact=key('Fixture People','a');
let doc=await open(dashboard);
const store=()=>frame.contentWindow.localStorage;
function dispatchUndo(savedAt,current){
 const pending=[];
 doc.dispatchEvent(new frame.contentWindow.CustomEvent('heartbeat-sheet-undo',{
  detail:{restoredTags:{savedAt,contacts:[{contactId:'b',current}]},waitUntil:work=>pending.push(work)}
 }));
 return Promise.all(pending);
}
for(const cacheKey of [target,otherTab,otherContact])store().setItem(cacheKey,saved);
function dashboardTags(){
 doc.querySelector('.app-find').click();
 const query=doc.getElementById('app-query');query.value='bo';
 query.dispatchEvent(new frame.contentWindow.Event('input'));
 doc.querySelector('#app-results .ui-row').click();
 return doc.querySelector('.app-selection .app-tags').textContent;
}
doc=await open(dashboard);
checks.cached=dashboardTags().includes('Undo me');
let queue=Promise.resolve();
const locks={request:(key,update)=>{
 if(key!==target)throw Error('Undo used the wrong cache lock');
 const work=queue.then(update);queue=work;return work;
}};
Object.defineProperty(frame.contentWindow.navigator,'locks',{value:locks});
await dispatchUndo('2026-12-07T00:01:00Z',{tags:['Band'],christianStatus:false,christianStatusNative:true});
checks.scoped=JSON.parse(store().getItem(target)).christianStatus===false
 &&store().getItem(otherTab)===saved&&store().getItem(otherContact)===saved;
let delayedUndo;
await locks.request(target,async()=>{
 const before=store().getItem(target);
 delayedUndo=dispatchUndo('2026-12-07T00:02:00Z',{tags:['Delayed Undo'],christianStatus:true,christianStatusNative:true});
 await Promise.resolve();
 checks.locked=store().getItem(target)===before;
 const newer=JSON.parse(before);
 newer.savedAt=newer.tagsSavedAt=newer.faithSavedAt='2026-12-07T00:03:00Z';
 store().setItem(target,JSON.stringify(newer));
});
await delayedUndo;
await dispatchUndo('2026-12-07T00:00:40Z',null);
checks.newer=JSON.parse(store().getItem(target)).christianStatus===false
 &&JSON.parse(store().getItem(target)).tags[0]==='Band';
await dispatchUndo('2026-12-07T00:03:30Z',{christianStatus:true,christianStatusNative:true});
const partial=JSON.parse(store().getItem(target));
checks.partial=partial.tags[0]==='Band'&&partial.tagsSavedAt==='2026-12-07T00:03:00Z'&&partial.christianStatus===true;
doc=await open(dashboard);
const tags=dashboardTags();
checks.dashboard=tags.includes('Band')&&!tags.includes('Undo me')&&!tags.includes('Choir');
doc=await open(triage);
doc.getElementById('tag-queue-all').click();
const row=doc.querySelector('#tag-page [data-contact-id="b"] .tag-card-summary');
checks.triage=row?.textContent.includes('Band')&&!row.textContent.includes('Undo me')&&!row.textContent.includes('Choir');
const win=frame.contentWindow,bridge=win.heartbeatTriageSyncBridge;
Object.defineProperty(win.navigator,'locks',{value:locks});
win.heartbeatLoadFriendshipTagChanges(JSON.stringify({
 schemaVersion:1,dataClass:'synthetic',kind:'friendship-tag-changes',spreadsheetId:'fixture-sheet',
 selectedTab:'Fixture People',idColumn:'Contact ID',sheetInputDigest:'a'.repeat(64),lastEditedAt:null,
 changes:[{contactId:'b',before:['Band'],after:['Orchestra']}]
}));
doc.querySelector('#tag-page [data-contact-id="b"] [data-role="done"]')?.click();
const draft=bridge?.pending(1);
checks.beganSave=!!draft&&bridge.begin(draft.keys);
if(checks.beganSave){
 await dispatchUndo('2026-12-07T00:05:00Z',{tags:['Band'],christianStatus:false,christianStatusNative:true});
 await bridge.settle([{contactId:'b',state:'saved',observedAt:Date.parse('2026-12-07T00:04:00Z')}],draft.keys);
 doc.getElementById('tag-queue-done').click();
 const settled=doc.querySelector('#tag-page [data-contact-id="b"] .tag-card-summary')?.textContent;
 checks.lateSave=settled?.includes('Band')&&!settled.includes('Orchestra')&&JSON.parse(store().getItem(target)).tags[0]==='Band';
 doc.querySelector('#tag-page [data-contact-id="b"] [data-role="reopen"]').click();
 doc.getElementById('tag-queue-all').click();
 doc.querySelector('#tag-page [data-contact-id="b"] .tag-pick').click();
 doc.getElementById('tag-new').value='Orchestra';
 doc.getElementById('tag-add').click();
 doc.querySelector('#tag-page [data-contact-id="b"] [data-role="done"]').click();
 const retry=bridge.pending(1);
 checks.beganSecondSave=!!retry&&bridge.begin(retry.keys);
 if(checks.beganSecondSave){
  await dispatchUndo('2026-12-07T00:07:00Z',null);
  await bridge.settle([{contactId:'b',state:'saved',observedAt:Date.parse('2026-12-07T00:06:00Z')}],retry.keys);
  const removed=JSON.parse(store().getItem(target));
  checks.removalRejectsLateSave=removed.tags===null&&removed.tagsSavedAt==='2026-12-07T00:07:00.000Z'&&
   removed.christianStatus===null&&removed.faithSavedAt==='2026-12-07T00:07:00.000Z';
 }
}
finishBrowserCheck(checks);
})();
`);
});

test('Find anyone in Connections shows confirmed Sheet tags and refreshes the open graph inspector', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-chart-tags-'), page = path.join(folder, 'connections.html');
  const gmail: GmailSource = { account: 'owner@example.invalid', retrievedAt: built, coverage,
    observations: [{ timestamp: '2026-12-05T18:00:00.000Z', direction: 'sent',
      from: 'owner@example.invalid', to: ['bo@example.invalid'], cc: [] }] };
  fs.writeFileSync(page, renderWorkspace({ snapshot: taggedSheet(), observations: null, suggestions: [], gmail, timeZone: 'UTC' }).connections);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px;border:0';
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,checks={};
const key='heartbeat.friendshipTagSaved.v1:'+JSON.stringify(['fixture-sheet','Fixture People','b']);
const savedAt='2026-12-07T00:00:00Z';
const put=tags=>win.localStorage.setItem(key,JSON.stringify({savedAt,tags}));
put(['New choir']);
doc.dispatchEvent(new win.Event('heartbeat-sheet-readback'));
doc.dispatchEvent(new win.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}));
const query=doc.getElementById('app-query');query.value='bo';query.dispatchEvent(new win.Event('input'));
doc.querySelector('#app-results .ui-row').click();
const panel=doc.querySelector('.app-side #connection-detail:not([hidden])');
const tags=panel.querySelector('#connection-tags');
checks.linked=panel.querySelector('#connection-name').textContent==='Bo Fixture'&&tags.textContent==='New choir';
const close=panel.querySelector('[data-close]');close.focus();
put([]);win.dispatchEvent(new win.StorageEvent('storage',{key}));
checks.removal=tags.textContent==='No tags yet'&&doc.activeElement===close;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
`);
});

test('Connections offers a first tag for an observed-only person and refreshes the open panel after save and Undo', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'workspace-create-tag-'), page = path.join(folder, 'connections.html');
  const gmail: GmailSource = { account: 'owner@example.invalid', retrievedAt: built, coverage,
    observations: [{ timestamp: '2026-12-05T18:00:00.000Z', direction: 'sent',
      from: 'owner@example.invalid', to: ['new@example.invalid'], cc: [] }] };
  fs.writeFileSync(page, renderWorkspace({ snapshot: taggedSheet(), observations: null, suggestions: [], gmail, timeZone: 'UTC' }).connections);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px;border:0';
frame.onload=async()=>{
 const doc=frame.contentDocument,win=frame.contentWindow,checks={};
 const $=id=>doc.getElementById(id),refresh=()=>doc.dispatchEvent(new win.Event('heartbeat-created-contacts'));
 let rows=[],confirm;
 win.heartbeatCreatedContacts=()=>rows;
 win.heartbeatCreateContact=(candidate,tag)=>new Promise(resolve=>{
  checks.observed=candidate.email==='new@example.invalid'&&tag==='Choir';
  confirm=()=>{
   const contact={id:'new-fixture',key:'sheet-fixture-key',name:'New Fixture',tags:[tag]};
   rows=[{...contact,candidateKey:candidate.key,connection:candidate.connection}];
   refresh();resolve({state:'saved',contact});
  };
 });
 const peer=JSON.parse($('connections-data').textContent).nodes.find(node=>node.label==='new@example.invalid');
 const find=$('connection-search');find.value=peer.label;find.dispatchEvent(new win.Event('input'));
 doc.querySelector('[data-network-node="'+peer.id+'"]').dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
 const edit=$('connection-edit-tags');
 checks.entry=!edit.hidden&&edit.getAttribute('aria-label')==='Add tags';
 if(!checks.entry){finishBrowserCheck(checks);return;}
 edit.click();$('connection-tag-choices').querySelector('[aria-label="Choir"]').click();
 checks.optimistic=$('connection-tags').textContent==='Choir'&&!!confirm;
 confirm();await new Promise(resolve=>setTimeout(resolve));
 checks.saved=$('connection-tags').textContent==='Choir'&&edit.getAttribute('aria-label')==='Edit tags';
 rows=[];refresh();
 checks.undone=$('connection-tags').textContent==='No tags yet'&&edit.getAttribute('aria-label')==='Add tags';
 finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
`);
});

test('seven sources leave the Connections chart visible and all source details reachable on desktop and phone', async t => {
  if (!findBrowser()) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return;
  }
  const longName = `Contacts ${'SyntheticLongName'.repeat(6)}`;
  const variedSources = [
    source('long-synthetic-source', '2026-11-25T12:00:00.000Z', {
      label: longName, coverage: { ...coverage, completeness: 'unknown' }
    }),
    source('text-messages', '2026-12-05T00:00:00.000Z', {
      family: 'text-messages', label: 'Google Messages', coverage,
      retrievals: [
        { label: 'Synthetic source 1, saved batch 1', retrievedAt: '2026-11-20T00:00:00.000Z' },
        { label: 'Synthetic source 2, saved batch 1', retrievedAt: '2026-12-05T00:00:00.000Z' },
        { label: 'Synthetic source 3, saved batch 1', retrievedAt: null }
      ]
    }),
    source('email', null, { family: 'email', label: 'Gmail', coverage: { ...coverage, completeness: 'unknown' } }),
    source('messenger', now, { family: 'messenger' }), source('instagram', now, { family: 'instagram' }),
    source('facebook-photos', now, { family: 'facebook-photos' }), source('google-photos', now, { family: 'google-photos' })
  ];
  const pages = workspace(variedSources), folder = tempFolder(t, 'source-summary-layout-synthetic-');
  fs.writeFileSync(path.join(folder, 'connections.html'), pages.connections);
  fs.writeFileSync(path.join(folder, 'sources.html'), pages.sources);
  const dashboardFile = pathToFileURL(path.join(folder, 'connections.html')).href;
  const sourceIds = variedSources.map(row => `source-${row.source}`);
  const inspectLayout = `
  const ids=${JSON.stringify(sourceIds)},doc=document;
  const pageFits=()=>doc.documentElement.scrollWidth<=doc.documentElement.clientWidth;`;
  await withBrowser(async browser => {
    for (const [width, height, minVisibleChartHeight] of [[1280, 1000, 500], [797, 844, 150], [375, 844, 150], [320, 844, 150]]) {
      const { sessionId, targetId } = await openPage(browser, dashboardFile, width, height);
      const evaluate = async <T>(expression: string): Promise<T> => {
        const { result, exceptionDetails } = await browser.send('Runtime.evaluate',
          { expression, returnByValue: true, awaitPromise: true }, sessionId);
        assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
        return result.value as T;
      };
      // Measure after Graphiti fits to its actual observed dimensions.
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      const report = await evaluate<{ panelTop: number; visibleChartHeight: number; centerTop: number; centerBottom: number;
        sourceLink: string; checks: Record<string, boolean> }>(`(() => {
  ${inspectLayout}
  const chart=doc.querySelector('.gn-map');
  const box=chart.getBoundingClientRect(),center=chart.querySelector('[data-network-node="you"] .gn-node-shape').getBoundingClientRect();
  const checks={viewport:innerWidth===${width}&&innerHeight===${height},documentFits:pageFits()};
  const summary=doc.querySelector('.about-data > summary'),status=doc.querySelector('.connections-heading');
  checks.closed=!summary.parentElement.open;
  summary.focus({preventScroll:true});
  checks.focusable=doc.activeElement===summary;
  summary.click();
  checks.expanded=summary.parentElement.open&&pageFits();
  checks.singleDate=status.querySelectorAll('time').length===1&&!doc.querySelector('.source-summary');
  summary.click();
  checks.reclosed=!summary.parentElement.open&&chart.getBoundingClientRect().top===box.top;
  return {checks,sourceLink:status.querySelector('a').href,panelTop:doc.querySelector('.graph-panel').getBoundingClientRect().top,
    visibleChartHeight:Math.max(0,Math.min(box.bottom,innerHeight)-Math.max(box.top,0)),
    centerTop:center.top,centerBottom:center.bottom};
})()`);
      const key = `${width}x${height}`;
      const { panelTop, visibleChartHeight, centerTop, centerBottom, checks, sourceLink } = report;
      const output = JSON.stringify(report);
      assert.ok(panelTop < height / 2 && visibleChartHeight >= minVisibleChartHeight, `${key}: ${output}`);
      assert.ok(centerBottom - centerTop >= 1 && centerTop >= 0 && centerBottom <= height,
        `${key} graph center not visible at the fitted scale: ${output}`);
      for (const [check, passed] of Object.entries(checks)) assert.equal(passed, true, `${key} ${check}: ${output}`);
      assert.equal(sourceLink, new URL('sources.html', dashboardFile).href);
      await browser.navigate(sourceLink, sessionId);
      assert.deepEqual(await evaluate(`(() => {
        ${inspectLayout}
        const cards=ids.map(id=>doc.getElementById(id)),name=cards[0].querySelector('h3');
        cards[0].querySelector('.source-disclosure').open=true;
        return {fits:pageFits()&&cards.every(card=>card?.matches('.fresh-card')&&card.scrollWidth<=card.clientWidth),
          name:name.textContent===${JSON.stringify(longName)}&&name.scrollWidth<=name.clientWidth,
          mixed:cards[1].querySelectorAll('ul [data-age]').length===2,unknown:!cards[2].querySelector('[data-age]'),
          icons:cards.every(card=>card.querySelector('svg[aria-hidden="true"]'))};
      })()`), { fits: true, name: true, mixed: true, unknown: true, icons: true }, `${key} sources`);
      await browser.send('Target.closeTarget', { targetId });
      t.diagnostic(`${key}: graph panel starts at ${Math.round(panelTop)}px; ${Math.floor(visibleChartHeight)}px of the chart visible; center bottom ${Math.ceil(centerBottom)}px`);
    }
  });
});

test('People fits narrow and desktop viewports with long unbroken contact methods fully reachable', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'people-layout-synthetic-');
  const methods = [`${'unbrokenfictionalcontactmethod'.repeat(5)}@example.invalid`,
    `second.${'fictionalmailboxsegment'.repeat(6)}@long-${'synthetic'.repeat(8)}.example.invalid`, '+15550100999888777'];
  const name = `Zed${'Fictionalperson'.repeat(5)}`;
  const snapshot = projectGoogleCSV(Buffer.from(`Name,E-mail 1 - Value,E-mail 2 - Value,Phone 1 - Value\nAda Fixture,ada@example.invalid,,\n${name},${methods.join(',')}\nBo Fixture,${methods[0]},,\n`),
    'synthetic', now);
  const suggestions = contactSuggestions(snapshot);
  assert.equal(suggestions.length, 1, 'the shared long method is offered as a possible duplicate');
  fs.writeFileSync(path.join(folder, 'people.html'), renderWorkspace({ snapshot, observations: null, suggestions, timeZone: 'UTC' }).people);
  const harness = path.join(folder, 'browser.html');
  runChecks(harness, `
const widths=[320,375,797,1280,1440],methods=${JSON.stringify(methods)},checks={};let index=0;
const frame=document.createElement('iframe');
const inside=(inner,outer)=>inner.left>=outer.left-0.5&&inner.right<=outer.right+0.5;
function next(){if(index===widths.length){finishBrowserCheck(checks);return;}
frame.style.cssText='width:'+widths[index]+'px;height:800px;border:0';frame.src=${JSON.stringify(pathToFileURL(path.join(folder, 'people.html')).href)}+'?'+index;}
frame.onload=()=>{
const width=widths[index],doc=frame.contentDocument,win=frame.contentWindow;
const search=doc.getElementById('contact-search');search.value=methods[1].slice(-40);search.dispatchEvent(new win.Event('input'));
const rows=[...doc.querySelectorAll('[data-contact]')].filter(row=>!row.hidden);
checks['search'+width]=rows.length===1&&doc.getElementById('contact-count').textContent==='1 contact shown';
rows[0].querySelector('.contact-select').click();
doc.querySelectorAll('details').forEach(details=>{details.open=true;});
checks['duplicates'+width]=[...doc.querySelectorAll('details')].some(details=>details.textContent.includes(methods[0]));
const aside=doc.querySelector('.people-directory'),inspector=doc.querySelector('.app-selection'),contact=inspector.querySelector('.app-contact');
const view={left:0,right:width};
checks['document'+width]=doc.documentElement.scrollWidth<=width;
checks['panels'+width]=[...doc.querySelectorAll('.panel')].every(panel=>inside(panel.getBoundingClientRect(),view)&&panel.scrollWidth<=panel.clientWidth);
checks['row'+width]=inside(rows[0].querySelector('.contact-select').getBoundingClientRect(),aside.getBoundingClientRect());
const values=[...contact.querySelectorAll('.ci-value')],tags=[...inspector.querySelectorAll('h3')].find(h=>h.textContent==='Tags');
checks['methods'+width]=values.map(value=>value.textContent).join('|')===methods.join('|')&&
values.every(value=>value.title===value.textContent&&value.getClientRects().length===1&&inside(value.getBoundingClientRect(),inspector.getBoundingClientRect()))&&
contact.scrollWidth<=contact.clientWidth&&inside(contact.getBoundingClientRect(),inspector.getBoundingClientRect())&&
contact.querySelector('h3').textContent==='Contact info'&&(!tags||contact.compareDocumentPosition(tags)===doc.DOCUMENT_POSITION_FOLLOWING);
const actions=[...contact.querySelectorAll('.ci-actions>*')];
checks['methodActions'+width]=contact.querySelectorAll('[data-contact-copy]').length===3&&actions.length>=3&&
actions.every(a=>a.getAttribute('aria-label')&&!a.textContent.trim()&&inside(a.getBoundingClientRect(),inspector.getBoundingClientRect()));
const heading=inspector.querySelector('h2');
checks['name'+width]=heading.textContent===${JSON.stringify(name)}&&heading.scrollWidth<=heading.clientWidth;
const a=aside.getBoundingClientRect(),b=inspector.getBoundingClientRect(),sheet=doc.getElementById('app-mobile-details');
checks['layout'+width]=width>=1360?!!inspector.closest('.app-side')&&!sheet.open&&a.right<b.left:
  sheet.open&&sheet.contains(inspector)&&sheet.matches(':modal')===(width<900)&&inside(sheet.getBoundingClientRect(),view);
index++;next();
};
next();document.body.append(frame);
`);
});
