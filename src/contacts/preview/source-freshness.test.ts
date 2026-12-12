import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { browserFixture, tempFolder } from '../dev/fixtures.ts';
import { resolvePeriod } from '../core/period.ts';
import { contactSuggestions, projectGoogleCSV } from '../model/contact-data.ts';
import { renderWorkspace } from './contact-dashboard.ts';
import { formatInstant, relativeAge, freshnessCards, freshnessStrip } from './source-freshness.ts';
import type { FreshnessSource } from '../model/source-coverage.ts';
import type { Observation } from '../links/messages-observations.ts';

const built = '2026-12-06T18:00:00.000Z';
const DAY = 86400000;
const coverage = { start: null as string | null, end: null as string | null, completeness: 'partial', basis: 'Synthetic capture' };
const source = (name: string, retrievedAt: string | null, extra: Partial<FreshnessSource> = {}): FreshnessSource =>
  ({ source: name, label: `${name} label`, retrievedAt, asOf: null, coverage, ...extra });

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

test('tiles show retrieval age and evidence status without implying freshness', () => {
  const sources = [source('old', '2026-11-26T18:00:00.000Z'),
    source('missing', null, { coverage: { ...coverage, completeness: 'unknown' } })];
  const cards = freshnessCards(sources, built, 'UTC');
  const old = cards.match(/<article[^>]*id="source-old"[^]*?<\/article>/)[0];
  assert.match(old, /Last retrieved: <span data-age="2026-11-26T18:00:00.000Z">10 days before this page was built<\/span>/);
  assert.match(old, /<time datetime="2026-11-26T18:00:00.000Z">Nov 26, 2026, 6:00 PM UTC<\/time>/);
  assert.match(old, /Partial: only what was captured is included/);
  assert.match(old, /Coverage partial/);
  assert.match(old, /<details><summary>Technical details<\/summary>/);
  assert.doesNotMatch(old, /Dec 6, 2026/, 'the build time never stands in for the retrieval time');
  const missing = cards.match(/<article[^>]*id="source-missing"[^]*?<\/article>/)[0];
  assert.match(missing, /^<article class="fresh-card unknown"[^]*Retrieval date unknown[^]*not treated as current/);
  assert.match(missing, /Coverage unknown/);
  assert.doesNotMatch(missing, /data-age|Dec 6, 2026/);
  const strip = freshnessStrip(sources, built, 'UTC');
  assert.match(strip, /class="fresh-tile" href="sources.html#source-old"[^]*<strong class="fresh-tile-name">old label<\/strong><strong class="fresh-tile-age"><span data-age="2026-11-26T18:00:00.000Z">10 days before this page was built/);
  assert.match(strip, /class="fresh-tile" href="sources.html#source-missing"[^]*<strong class="fresh-tile-name">missing label<\/strong><strong class="fresh-tile-age unknown">Retrieval date unknown/);
  assert.match(strip, /<span class="fresh-tile-status"><span class="status-mark" aria-hidden="true">!<\/span>Coverage partial<\/span>/);
  assert.match(strip, /class="source-icon" viewBox="0 0 32 32" aria-hidden="true"/);
  assert.match(strip, /Ages are measured from when this page was built/);
  assert.doesNotMatch(strip, /Page built|building a page|\bfresh\b(?!-)|up to date|healthy|current/i,
    'no build explanation, threshold or source-health label is shown in the compact board');
});

test('combined saves show every constituent retrieval, not one newest time for all of them', () => {
  const combined = source('text-messages', '2026-12-05T00:00:00.000Z', { retrievals: [
    { label: 'Messages source 1 (2 saved batches)', retrievedAt: '2026-11-20T00:00:00.000Z' },
    { label: 'Messages source 2 (1 saved batch)', retrievedAt: '2026-12-05T00:00:00.000Z' },
    { label: 'Messages source 3 (1 saved batch)', retrievedAt: null }] });
  const card = freshnessCards([combined], built, 'UTC');
  assert.match(card, /Retrieved in 3 separate saves: newest <span data-age="2026-12-05T00:00:00.000Z">[^<]*<\/span>, oldest <span data-age="2026-11-20T00:00:00.000Z">[^<]*<\/span>; 1 with retrieval date unknown<\/p>/);
  assert.match(card, /Nov 20, 2026, 12:00 AM UTC to Dec 5, 2026, 12:00 AM UTC/);
  assert.match(card, /Not all of it was retrieved on the newest date/);
  assert.match(card, /<li>Messages source 3 \(1 saved batch\): retrieval date unknown<\/li>/);
  const strip = freshnessStrip([combined], built, 'UTC');
  assert.match(strip, /<strong class="fresh-tile-age">3 separate saves<\/strong>[^]*Oldest <span data-age="2026-11-20T00:00:00.000Z">[^]*newest <span data-age="2026-12-05T00:00:00.000Z">[^]*1 undated/);
  assert.match(card, /<summary>Save history and technical details<\/summary>/);
  assert.match(card, /Each separately captured save:<\/p><ul class="lineage">/);
  assert.doesNotMatch(strip, /Messages source 3 \(1 saved batch\)/, 'constituent inventory stays in source details');
});

const now = '2026-11-26T12:00:00.000Z';
function workspace(sources?: FreshnessSource[]) {
  const snapshot = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\nAda Fixture,ada@example.invalid\nBo Fixture,bo@example.invalid\n'),
    'synthetic', now);
  const muse = [{ source: 'messenger' as const, retrievedAt: '2026-11-21T12:00:00.000Z', gaps: ['Synthetic gap'], selfIds: ['owner'],
    records: [{ chatType: 'one_to_one' as const, reportedChatId: 'direct', reportedLatestSentAt: '2026-11-20T12:00:00.000Z',
      nativeEvidenceVerified: false as const, participants: [{ name: 'Owner', id: 'owner' }, { name: 'Cy Fixture', id: 'cy' }] }] }];
  const messages: Observation[] = [{ messageUiId: 'm1', threadUiId: 't1', coreUiIdMatches: true, isOutgoing: null, isRcs: null,
    inferredLocalDate: null, dateBasis: null, temporalPrecision: 'unknown', possibleInstantRange: null, yearIndependentlyVerified: false,
    requestedWindowMembership: 'unknown' }];
  const observations = { period: resolvePeriod({ preset: '7d', timeZone: 'UTC', asOf: now }), retrievedAt: null as string | null,
    messages, gaps: ['Synthetic capture gap'] };
  return renderWorkspace({ snapshot, observations, suggestions: [], muse, timeZone: 'UTC', sources });
}

test('the graph is the Connections hero; capture counts, sources and people live on their own pages', () => {
  const pages = workspace();
  const dashboard = pages.dashboard;
  const order = ['<header>', 'class="freshness-strip"', '<main>', '<h1>Connections</h1>', 'class="panel graph-panel"'].map(mark => dashboard.indexOf(mark));
  assert.ok(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1])), `hero order: ${order}`);
  for (const absent of ['class="cards', 'id="data-sources"', 'id="contact-search"', 'id="timeline"', 'id="naming-coverage"']) {
    assert.ok(!dashboard.includes(absent), absent);
  }
  for (const [name, html] of Object.entries(pages)) {
    assert.equal([...html.match(/<nav class="site-nav"[^]*?<\/nav>/)[0].matchAll(/aria-current="page"/g)].length, 1, name);
    assert.match(html, /<a href="dashboard.html"[^>]*>Connections<\/a>[^]*<a href="people.html"[^>]*>People<\/a>[^]*<a href="activity.html"[^>]*>Activity<\/a>[^]*<a href="sources.html"[^>]*>Data sources<\/a>/);
    assert.ok(!html.includes('triage.html'), 'no triage link without a selected Sheet');
    assert.ok(html.indexOf('class="freshness-strip"') < html.indexOf('<main>'), `${name}: freshness is in the page header`);
  }
  assert.match(pages.sources, /<main><div class="page-title"><h1>Data sources<\/h1>[^]*?<details class="freshness-context"><summary>About retrieval ages<\/summary>[^]*Page built/);
  assert.match(pages.sources, /<section class="panel" id="data-sources"><h2>Freshness by source<\/h2>/,
    'per-source freshness is the first section of Data sources');
  assert.match(pages.sources, /Not included in this build:<\/strong> Gmail, Instagram via Muse, Facebook photos, Google photos\./);
  assert.match(pages.sources, /id="source-text-messages"[^]*Retrieval date unknown/);
  assert.match(pages.sources, /id="source-messenger"[^]*Last retrieved: <span data-age="2026-11-21T12:00:00.000Z">/);
  // The unknown-period metric counts requestedWindowMembership === 'unknown' in plain words, not as failures or zeros.
  assert.match(pages.activity, /<div class="label">Can't place in the date range<\/div><div id="unknown-count" class="metric">—<\/div><small>Captured messages without a usable calendar day, so they cannot be counted inside or outside the range\. Some keep partial date labels\. These are not import failures, missing contacts or zero activity\.<\/small>/);
  assert.match(pages.activity, /<div class="label">On the range edge<\/div><div id="boundary-count"/);
});

test('browser pages navigate locally, age retrievals against the device clock and never write browser storage', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'workspace-pages-synthetic-');
  const pages = workspace();
  for (const [name, file] of [['dashboard', 'dashboard.html'], ['people', 'people.html'], ['activity', 'activity.html'], ['sources', 'sources.html']] as const) {
    fs.writeFileSync(path.join(folder, file), pages[name]);
  }
  const harness = path.join(folder, 'browser.html'), url = (file: string) => pathToFileURL(path.join(folder, file)).href;
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><body><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:900px;border:0';
const checks={};let phase=0,storage=null;
const keys=win=>JSON.stringify(Object.keys(win.localStorage).sort().map(k=>[k,win.localStorage.getItem(k)]));
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow;
if(storage===null)storage=keys(win);
if(phase===0){
const panel=doc.querySelector('.graph-panel').getBoundingClientRect();
checks.heroVisible=panel.top<win.innerHeight/2&&panel.height>400;
checks.activeNav=doc.querySelector('.site-nav [aria-current="page"]').getAttribute('href')==='dashboard.html';
const age=doc.querySelector('.freshness-strip [data-age]');
const days=Math.floor((Date.now()-Date.parse(age.dataset.age))/864e5);
checks.deviceAge=age.textContent===days+' days ago'&&doc.querySelector('[data-age-reference]').textContent.includes('this device');
checks.unknownChip=doc.querySelector('.fresh-tile .fresh-tile-age.unknown').textContent.includes('Retrieval date unknown');
phase=1;frame.src=doc.querySelector('.site-nav a[href="people.html"]').href;return;}
if(phase===1){
const search=doc.getElementById('contact-search');search.value='bo';search.dispatchEvent(new win.Event('input'));
checks.search=doc.getElementById('contact-count').textContent==='1 contacts shown';
doc.querySelector('[data-contact]:not([hidden]) .contact-select').click();
checks.inspect=!doc.getElementById('contact-inspector').hidden&&doc.getElementById('contact-empty').hidden&&
doc.getElementById('selected-contact').textContent==='Bo Fixture';
phase=2;frame.src=${JSON.stringify(url('activity.html'))};return;}
if(phase===2){
checks.counts=doc.getElementById('unknown-count').textContent==='1'&&doc.getElementById('inside-count').textContent==='0';
phase=3;frame.src=${JSON.stringify(url('sources.html'))};return;}
const card=doc.getElementById('source-messenger');
checks.cardAge=/^\\d+ days ago$/.test(card.querySelector('[data-age]').textContent);
checks.cardUnknown=doc.getElementById('source-text-messages').textContent.includes('Retrieval date unknown');
const cardBox=doc.getElementById('data-sources').getBoundingClientRect();checks.sourcesProminent=cardBox.top<win.innerHeight/2;
checks.noStorage=keys(win)===storage;
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(url('dashboard.html'))};document.body.append(frame);
</script></body>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 11, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
});

test('source status tiles fit desktop and phone layouts with long names, mixed saves and unknown dates', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const variedSources = [
    source('long-synthetic-source', '2026-11-25T12:00:00.000Z', {
      label: `Contacts ${'SyntheticLongName'.repeat(6)}`, coverage: { ...coverage, completeness: 'unknown' }
    }),
    source('text-messages', '2026-12-05T00:00:00.000Z', {
      label: 'Google Messages', coverage,
      retrievals: [
        { label: 'Synthetic source 1, saved batch 1', retrievedAt: '2026-11-20T00:00:00.000Z' },
        { label: 'Synthetic source 2, saved batch 1', retrievedAt: '2026-12-05T00:00:00.000Z' },
        { label: 'Synthetic source 3, saved batch 1', retrievedAt: null }
      ]
    }),
    source('email', null, { label: 'Gmail', coverage: { ...coverage, completeness: 'unknown' } })
  ];
  const pages = workspace(variedSources), folder = tempFolder(t, 'source-tiles-layout-synthetic-');
  fs.writeFileSync(path.join(folder, 'dashboard.html'), pages.dashboard);
  const harness = path.join(folder, 'browser.html');
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><body><pre id="result">pending</pre><script>
const widths=[320,375,1280],checks={};
const frame=document.createElement('iframe');
const inside=(inner,outer)=>inner.left>=outer.left-0.5&&inner.right<=outer.right+0.5;
function inspect(){try{
for(const width of widths){
frame.style.width=width+'px';frame.getBoundingClientRect();
const doc=frame.contentDocument,key='dashboard'+width;
checks[key+'documentFits']=doc.documentElement.scrollWidth<=width;
const tiles=[...doc.querySelectorAll('.freshness-strip .fresh-tile')],view={left:0,right:width};
checks[key+'tileCount']=tiles.length===3;
checks[key+'tilesFit']=tiles.every(tile=>inside(tile.getBoundingClientRect(),view)&&tile.scrollWidth<=tile.clientWidth);
checks[key+'longName']=tiles[0].textContent.includes(${JSON.stringify(`Contacts ${'SyntheticLongName'.repeat(6)}`)});
checks[key+'mixedSaves']=tiles[1].textContent.includes('3 separate saves')&&tiles[1].textContent.includes('undated');
checks[key+'unknownDate']=tiles[2].textContent.includes('Retrieval date unknown');
checks[key+'sourceLinks']=tiles.every(tile=>tile.href.includes('sources.html#source-'));
checks[key+'icons']=tiles.every(tile=>tile.querySelector('svg[aria-hidden="true"]'));
checks[key+'graphFollowsBoard']=doc.querySelector('.graph-panel').getBoundingClientRect().top>
doc.querySelector('.freshness-strip').getBoundingClientRect().bottom;
}
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}}
frame.onload=inspect;
frame.style.cssText='width:1280px;height:900px;border:0';
frame.src=${JSON.stringify(pathToFileURL(path.join(folder, 'dashboard.html')).href)};
document.body.append(frame);
</script></body>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 27, output);
  for (const [check, passed] of Object.entries(checks)) assert.equal(passed, true, `${check}: ${output}`);
});

test('People fits narrow and desktop viewports with long unbroken contact methods fully reachable', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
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
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><body><pre id="result">pending</pre><script>
const widths=[320,375,812,1280],methods=${JSON.stringify(methods)},checks={};let index=0;
const frame=document.createElement('iframe');
const inside=(inner,outer)=>inner.left>=outer.left-0.5&&inner.right<=outer.right+0.5;
function next(){if(index===widths.length){document.getElementById('result').textContent=JSON.stringify(checks);return;}
frame.style.cssText='width:'+widths[index]+'px;height:800px;border:0';frame.src=${JSON.stringify(pathToFileURL(path.join(folder, 'people.html')).href)}+'?'+index;}
frame.onload=()=>{try{
const width=widths[index],doc=frame.contentDocument,win=frame.contentWindow;
const search=doc.getElementById('contact-search');search.value=methods[1].slice(-40);search.dispatchEvent(new win.Event('input'));
const rows=[...doc.querySelectorAll('[data-contact]')].filter(row=>!row.hidden);
checks['search'+width]=rows.length===1&&doc.getElementById('contact-count').textContent==='1 contacts shown';
rows[0].querySelector('.contact-select').click();
doc.querySelectorAll('details').forEach(details=>{details.open=true;});
checks['duplicates'+width]=[...doc.querySelectorAll('details')].some(details=>details.textContent.includes(methods[0]));
const aside=doc.querySelector('.workspace>aside'),inspector=doc.getElementById('contact-inspector'),addresses=doc.getElementById('selected-addresses');
const view={left:0,right:width};
checks['document'+width]=doc.documentElement.scrollWidth<=width;
checks['panels'+width]=[...doc.querySelectorAll('.panel')].every(panel=>inside(panel.getBoundingClientRect(),view)&&panel.scrollWidth<=panel.clientWidth);
checks['row'+width]=inside(rows[0].querySelector('.contact-select').getBoundingClientRect(),aside.getBoundingClientRect());
checks['methods'+width]=methods.every(method=>addresses.textContent.includes(method))&&addresses.scrollWidth<=addresses.clientWidth&&
inside(addresses.getBoundingClientRect(),inspector.getBoundingClientRect());
const heading=doc.getElementById('selected-contact');
checks['name'+width]=heading.textContent===${JSON.stringify(name)}&&heading.scrollWidth<=heading.clientWidth;
const a=aside.getBoundingClientRect(),b=inspector.getBoundingClientRect();
checks['layout'+width]=width>900?a.right<b.left&&Math.abs(a.width-360)<1:b.top>=a.bottom;
index++;next();
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
next();document.body.append(frame);
</script></body>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 32, output);
  for (const [check, passed] of Object.entries(checks)) assert.equal(passed, true, `${check}: ${output}`);
});
