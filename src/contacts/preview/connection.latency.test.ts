import { findBrowser } from '../../../scripts/fixtures.ts';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { tempFolder } from '../dev/fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ConnectionModel, GraphChat, GraphNode } from '../model/connection-types.ts';
import { projectGoogleCSV } from '../model/contact-data.ts';
import { renderDashboard } from './contact-dashboard.ts';

const now = '2026-11-26T12:00:00.000Z';

test('dense Connections selection paints the header first and only fills the latest person', async t => {
  if (!findBrowser()) return t.skip('No Chromium browser found.');
  const dashboard = path.join(tempFolder(t, 'connections-picker-scale-synthetic-'), 'dashboard.html');
  const nodes = Array.from({ length: 700 }, (_, i): GraphNode => ({
    id: `person-${i}`, label: `Fixture ${i}`, initials: 'F', kind: 'direct',
    ring: i % 2 ? 'today' : 'week', ringLabel: '', lastActivity: i % 2 ? '2026-11-26' : '2026-11-23',
    lastNote: '', platforms: ['messenger'], platformLabels: ['Messenger'], chats: [], photo: null, identityNote: ''
  }));
  const chats = Array.from({ length: nodes.length + 24 }, (_, i): GraphChat => {
    const node = nodes[Math.max(0, i - 24)], id = `chat-${i}`;
    node.chats.push(id);
    return { id, platform: 'messenger', kind: 'one-to-one', label: `Messenger one-to-one chat ${i}`,
      latest: node.lastActivity, asOf: '2026-11-26', members: [node.id] };
  });
  const graph: ConnectionModel = { nodes, chats, groups: [], linkedPhotos: [], selfIdentified: true, selfHidden: 0,
    timeZone: 'UTC', asOf: '2026-11-26' };
  const snapshot = projectGoogleCSV(Buffer.from('Name\nSynthetic Directory\n'), 'synthetic', now);
  fs.writeFileSync(dashboard, renderDashboard({ graph, snapshot, observations: null, suggestions: [] }));
  type Measured = { marks: number; initial: number; header: boolean; complete: number; latest: boolean;
    denseComplete: number; dense: boolean; sameMark: boolean; longest: number };
  const fast = (m: Measured) => m.initial <= 100 && m.complete <= 300 && m.longest <= 100 && m.denseComplete <= 300;
  await withBrowser(async browser => {
    // scripts/test.ts runs *.latency.test.ts files alone after the concurrent files: alongside three other
    // browser test files, the 58 ms selection task stretched to 113-174 ms in 29 of 30 samples. A missed sample
    // is still measured again on a fresh page after a short pause; every sample keeps the same budgets and is reported.
    const samples: Measured[] = [];
    for (let attempt = 0; attempt < 5 && !samples.some(fast); attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 250));
      const { targetId, sessionId } = await openPage(browser, pathToFileURL(dashboard).href, 1280, 900);
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
        returnByValue: true, awaitPromise: true, expression: `(async()=>{
const doc=document,frame=()=>new Promise(requestAnimationFrame);
const name=doc.getElementById('connection-name');
const detail=doc.getElementById('connection-detail'),content=doc.getElementById('connection-content');
const node=id=>doc.querySelector('[data-network-node="'+id+'"]');
const click=id=>node(id).dispatchEvent(new MouseEvent('click',{bubbles:true}));
const fill=async()=>{for(let i=0;i<12&&detail.hasAttribute('aria-busy');i++)await frame();};
await frame();await frame();
const tasks=[];
const observer=new PerformanceObserver(list=>tasks.push(...list.getEntries()));
observer.observe({type:'longtask'});
const originalMark=node('person-502');
const started=performance.now();
click('person-0');
const initial=await frame()-started;
const header=name.textContent==='Fixture 0'&&!!doc.querySelector('#connection-avatar .avatar')&&
doc.getElementById('connection-platforms').textContent==='Messenger'&&content.hidden;
click('person-502');
const switched=performance.now();
await fill();
const complete=performance.now()-switched;
const latest=name.textContent==='Fixture 502'&&!detail.hasAttribute('aria-busy')&&
doc.querySelectorAll('#connection-chats li').length===1;
const denseStarted=performance.now();
click('person-0');await fill();
const denseComplete=performance.now()-denseStarted;
const dense=name.textContent==='Fixture 0'&&!detail.hasAttribute('aria-busy')&&
doc.querySelectorAll('#connection-chats li').length===25;
await frame();await new Promise(resolve=>setTimeout(resolve,0));
tasks.push(...observer.takeRecords());observer.disconnect();
return {marks:doc.querySelectorAll('[data-network-node]').length,initial,header,complete,latest,
denseComplete,dense,sameMark:node('person-502')===originalMark,
longest:Math.max(0,...tasks.filter(task=>task.startTime>=started-2).map(task=>task.duration))};
})()`
      }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      const measured = result.value as Measured;
      t.diagnostic(JSON.stringify(measured));
      assert.equal(measured.marks, 701);
      assert.ok(measured.header && measured.latest && measured.dense && measured.sameMark, JSON.stringify(measured));
      samples.push(measured);
      await browser.send('Target.closeTarget', { targetId });
    }
    assert.ok(samples.some(fast), JSON.stringify(samples));
  });
});
