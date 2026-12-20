import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../core/lib.ts';

// Fixed browser programs for the workspace pages: report data is read from JSON, never interpolated into code.
// Activity page: capture counts and the daily timeline for the selected conversation.
const ACTIVITY_SCRIPT = `
const data=JSON.parse(document.getElementById('preview-data').textContent);
const filter=document.getElementById('conversation-filter');
function update(){
const messages=data.observations?data.observations.messages.filter(m=>!filter.value||m.threadUiId===filter.value):[];
const inside=messages.filter(m=>m.requestedWindowMembership==='inferred-inside'||m.requestedWindowMembership==='observed-date');
const boundary=messages.filter(m=>m.requestedWindowMembership==='inferred-overlaps-boundary');
document.getElementById('inside-count').textContent=inside.length;
document.getElementById('unknown-count').textContent=messages.filter(m=>m.requestedWindowMembership==='unknown').length;
document.getElementById('boundary-count').textContent=boundary.length;
document.getElementById('outgoing-count').textContent=inside.filter(m=>m.isOutgoing===true).length;
document.getElementById('incoming-count').textContent=inside.filter(m=>m.isOutgoing===false).length;
document.getElementById('direction-unknown').textContent=inside.filter(m=>m.isOutgoing===null).length;
const days=data.days.map(date=>({date,count:inside.filter(m=>m.inferredLocalDate===date).length}));
const maximum=Math.max(1,...days.map(day=>day.count));const plot=document.getElementById('timeline');plot.replaceChildren();
for(const day of days){const cell=document.createElement('div');cell.className='timeline-day';
const value=document.createElement('span');value.textContent=day.count;value.className='bar-value';
const bar=document.createElement('div');bar.className='bar';bar.style.height=(day.count/maximum*140)+'px';bar.setAttribute('aria-label',day.date+': '+day.count+' observed messages; total unknown');
const label=document.createElement('span');label.textContent=day.date.slice(5);label.className='day-label';
cell.append(value,bar,label);plot.append(cell);}
document.getElementById('empty-chart').hidden=inside.length>0;
document.getElementById('observation-count').textContent=messages.length+' assessed observations in this selection; history coverage incomplete.';
}
filter.addEventListener('change',update);update();
`;

let brand: { wordmark: string; icon: string } | undefined;

function brandImage(name: 'wordmark' | 'icon'): string {
  const png = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'assets', `heartbeat-${name}.png`));
  return `data:image/png;base64,${png.toString('base64')}`;
}

// Use the approved PNGs without making offline pages depend on companion files.
function dashboardBrand() {
  return brand ??= { wordmark: brandImage('wordmark'), icon: brandImage('icon') };
}

export { ACTIVITY_SCRIPT, dashboardBrand };
