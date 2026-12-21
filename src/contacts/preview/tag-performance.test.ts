import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findBrowser, tempFolder } from '../../../scripts/fixtures.ts';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { renderTriagePage } from './contact-dashboard.ts';

const NOW = '2026-12-01T12:00:00.000Z', SHEET = 'synthetic-tag-performance', TAB = 'Synthetic people';
const CONTACTS = 1000, TAGS = 40;
const tagName = (i: number) => `Synthetic group ${String(i + 1).padStart(2, '0')}`;
const domain = (i: number) => `group-${i + 1}.example.invalid`;

// A deterministic synthetic directory: no real names, addresses or numbers.
function syntheticTriage(): string {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const headers = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
    'Source CSV rows', 'Household (review)', 'friendship_tags', 'christian_status'];
  const rows = Array.from({ length: CONTACTS }, (_, i) => {
    const group = Math.floor(random() * TAGS), tagged = random() < 0.3;
    return [`synthetic-${i}`, `Synthetic Person ${i}`, '[]',
      JSON.stringify([{ label: 'Home', value: `person-${i}@${domain(group)}` }]), '[]', '[]', `[${i + 2}]`, '',
      tagged ? JSON.stringify([tagName(group)]) : '', random() < 0.2 ? true : ''];
  });
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: SHEET, selectedTab: TAB, retrievedAt: NOW, asOf: null,
    tabs: [{ title: TAB, values: [headers, ...rows] }] })), 'synthetic', NOW);
  return renderTriagePage({ snapshot, observations: null,
    friendshipTagCatalogue: Array.from({ length: TAGS }, (_, i) => tagName(i)) });
}

// Keyword rules give every contact a strong email-domain suggestion, so Accept is measurable.
const KEYWORDS = `localStorage.setItem(${JSON.stringify('heartbeat.friendshipTagKeywords.v1:' + JSON.stringify([SHEET, TAB, null]))},
${JSON.stringify(JSON.stringify({ schemaVersion: 1, tags: Object.fromEntries(Array.from({ length: TAGS },
    (_, i) => [tagName(i), { groupKeywords: [] as string[], domains: [domain(i)], areaCodes: [] as string[] }])) }))});`;

// Each action is timed from its click: `respond` is the synchronous handler and `shown` ends after the next paint.
const MEASURE = `(async () => {
const $=id=>document.getElementById(id);
const painted=()=>new Promise(resolve=>requestAnimationFrame(()=>{const c=new MessageChannel();c.port1.onmessage=resolve;c.port2.postMessage(0);}));
const long=[];
new PerformanceObserver(list=>{for(const entry of list.getEntries())long.push(Math.round(entry.duration));}).observe({entryTypes:['longtask']});
const timings={},failures=[];
async function time(name,action,check){
const t0=performance.now();action();const respond=performance.now()-t0;await painted();const shown=performance.now()-t0;
(timings[name]??=[]).push([respond,shown]);
if(check&&!check())failures.push(name);}
const nodes=()=>document.getElementsByTagName('*').length;
const navigation=performance.getEntriesByType('navigation')[0];
const load={nodes:nodes(),loadMs:Math.round(navigation.loadEventEnd),allTagsCards:$('tag-page').children.length};
await painted();
// Quick tag: tag toggles, Accept, Done, Skip and Previous.
for(let i=0;i<24;i++){
const before=$('quick-name').textContent;
await time('quick tag toggle',()=>$('quick-chips').querySelector('button').click());
await time('quick tag toggle',()=>$('quick-chips').querySelector('button').click());
// Accept suggestions and Done finishes the person, like Done.
if(i%5===4)await time('quick skip',()=>$('quick-skip').click(),()=>$('quick-name').textContent!==before);
else if(i%2&&!$('quick-accept').hidden)await time('quick accept',()=>$('quick-accept').click(),()=>$('quick-name').textContent!==before);
else await time('quick done',()=>$('quick-done').click(),()=>$('quick-name').textContent!==before);
if(i%6===5){const next=$('quick-name').textContent;
await time('quick previous',()=>$('quick-previous').click(),()=>$('quick-name').textContent===before);
await time('quick done',()=>$('quick-done').click(),()=>$('quick-name').textContent===next);}}
const quickLong=[...long];long.length=0;
// A background Sheet save must not redraw the Quick tag card.
const bridge=window.heartbeatTriageSyncBridge;
const drafts=Object.keys(localStorage).filter(key=>key.startsWith('heartbeat.friendshipTagDraft.v1:')).map(key=>JSON.parse(key.slice(key.indexOf(':')+1))[2]);
const quickMutations=[];const quickWatch=new MutationObserver(list=>{for(const m of list)quickMutations.push(m.type);});
quickWatch.observe($('quick-card'),{subtree:true,childList:true,characterData:true,attributes:true});
bridge.status(drafts,'pending','Queued for the Sheet');await painted();quickWatch.disconnect();
// All tags renders only when its tab opens.
const t0=performance.now();location.hash='#friendship-tags';await new Promise(resolve=>setTimeout(resolve,0));await painted();
const allTags={openMs:Math.round(performance.now()-t0),nodes:nodes(),cards:$('tag-page').children.length};
long.length=0;
const card=()=>$('tag-page').querySelector('li:not([aria-current]) [data-role="done"]')?.closest('li')??$('tag-page').querySelector('li');
for(let i=0;i<16;i++){
const li=card(),id=li.dataset.contactId;
await time('all tags toggle',()=>li.querySelector('[data-role="tag"]').click());
const same=$('tag-page').querySelector('[data-contact-id="'+id+'"]');
const accept=same?.querySelector('[data-role="accept-suggestions"]');
if(accept&&!accept.disabled&&i%2)await time('all tags accept and done',()=>accept.click());
else if(same?.querySelector('[data-role="done"]'))await time('all tags done',()=>same.querySelector('[data-role="done"]').click());
if(i%4===3){await time('all tags previous',()=>$('tag-prev').click());await time('all tags next',()=>$('tag-next').click());}}
const allLong=[...long];
// A background Sheet save updates the affected card in place, not the list.
const edited=card();edited.querySelector('[data-role="tag"]').click();await painted();
const target=edited.dataset.contactId,targetCard=$('tag-page').querySelector('[data-contact-id="'+target+'"]');
const listMutations=[];const listWatch=new MutationObserver(list=>{for(const m of list)listMutations.push(m.type);});
listWatch.observe($('tag-page'),{childList:true});
const syncStart=performance.now();bridge.status([target],'pending','Queued for the Sheet');const syncMs=performance.now()-syncStart;
const syncKept=$('tag-page').querySelector('[data-contact-id="'+target+'"]')===targetCard;
await painted();listWatch.disconnect();
const p95=values=>{const sorted=[...values].sort((a,b)=>a-b);return Math.round(sorted[Math.ceil(sorted.length*0.95)-1]*10)/10;};
return {load,allTags,failures,quickLong,allLong,quickMutations:quickMutations.length,listMutations:listMutations.length,
syncTarget:!!targetCard,syncKept,syncMs:Math.round(syncMs*10)/10,
actions:Object.fromEntries(Object.entries(timings).map(([name,rows])=>[name,{count:rows.length,
respondP95:p95(rows.map(r=>r[0])),shownP95:p95(rows.map(r=>r[1]))}]))};
})()`;

test('Tag page stays responsive on a synthetic 1,000-contact build', async t => {
  if (!findBrowser()) return t.skip('No Chromium browser found.');
  const folder = tempFolder(t, 'tag-performance-synthetic-'), triage = path.join(folder, 'triage.html');
  const started = performance.now();
  fs.writeFileSync(triage, syntheticTriage());
  const buildMs = Math.round(performance.now() - started);
  let result: Record<string, any>;
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, pathToFileURL(triage).href + '#quick-tag', 1440, 900, { init: KEYWORDS });
    const reply = await browser.send('Runtime.evaluate', { expression: MEASURE, awaitPromise: true, returnByValue: true }, sessionId);
    assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
    result = reply.result.value;
  });
  const bytes = fs.statSync(triage).size;
  t.diagnostic(`Synthetic Tag page: ${CONTACTS} contacts, ${(bytes / 1024 / 1024).toFixed(2)} MB, built in ${buildMs} ms`);
  t.diagnostic(`Tag page performance: ${JSON.stringify(result)}`);
  assert.deepEqual(result.failures, [], 'each action shows the expected person');
  assert.ok(result.load.nodes < 3000, `Quick tag initial DOM has ${result.load.nodes} nodes`);
  assert.equal(result.load.allTagsCards, 0, 'All tags renders only when its tab opens');
  assert.ok(result.allTags.cards > 0 && result.allTags.cards <= 10, 'All tags is paginated');
  for (const name of ['quick tag toggle', 'quick accept', 'quick done', 'quick skip', 'quick previous',
    'all tags toggle', 'all tags done', 'all tags accept and done', 'all tags previous']) {
    const action = result.actions[name];
    assert.ok(action?.count > 0, `${name} was measured`);
    assert.ok(action.respondP95 < 50, `${name} responds in ${action.respondP95} ms at p95`);
    assert.ok(action.shownP95 < 100, `${name} shows the result in ${action.shownP95} ms at p95`);
  }
  assert.deepEqual([...result.quickLong, ...result.allLong].filter(ms => ms > 50), [], 'no long tasks during actions');
  assert.equal(result.quickMutations, 0, 'a background save does not redraw the Quick tag card');
  assert.ok(result.syncTarget, 'a visible card has a draft for the background save check');
  assert.ok(result.syncKept, 'a background save keeps the affected card in place');
  assert.equal(result.listMutations, 0, 'a background save does not rebuild the All tags list');
});
