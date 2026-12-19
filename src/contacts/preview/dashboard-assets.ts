import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../core/lib.ts';

// Fixed browser programs for the workspace pages: report data is read from JSON, never interpolated into code.
// People page: contact search and inspection.
const PEOPLE_SCRIPT = `
const data=JSON.parse(document.getElementById('preview-data').textContent);
const search=document.getElementById('contact-search');
const contacts=[...document.querySelectorAll('[data-contact]')];
search.addEventListener('input',()=>{const term=search.value.trim().toLocaleLowerCase();let count=0;
for(const row of contacts){row.hidden=!row.textContent.toLocaleLowerCase().includes(term);if(!row.hidden)count++;}
document.getElementById('contact-count').textContent=count+' contacts shown';});
document.querySelectorAll('.contact-select').forEach(button=>button.addEventListener('click',()=>{
const contact=data.contacts[Number(button.dataset.index)];
const activity=document.getElementById('selected-activity'),last=data.activity?.[button.dataset.index];
if(activity)activity.textContent=last?
  (last.group?'Shared activity (not one-to-one): ':'Latest known one-to-one activity: ')+last.day+' · '+last.source:
  'No linked dated activity in this snapshot.';
document.getElementById('selected-contact').textContent=contact.displayName||'Unnamed contact';
document.getElementById('selected-addresses').textContent=contact.addresses.map(a=>a.type+': '+a.value).join(' · ')||'No phone/email in export';
document.getElementById('selected-person').textContent=contact.personId+(contact.sheet?' · Sheet Contact ID: '+contact.id:'');
document.getElementById('contact-empty').hidden=true;document.getElementById('contact-inspector').hidden=false;}));
`;

// Activity page: capture counts and the daily timeline for the selected conversation.
const ACTIVITY_SCRIPT = `
const data=JSON.parse(document.getElementById('preview-data').textContent);
const filter=document.getElementById('conversation-filter');
function update(){
const messages=data.observations?data.observations.messages.filter(m=>!filter.value||m.threadUiId===filter.value):[];
const inside=messages.filter(m=>m.requestedWindowMembership==='inferred-inside');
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
const bar=document.createElement('div');bar.className='bar';bar.style.height=(day.count/maximum*140)+'px';bar.setAttribute('aria-label',day.date+': '+day.count+' observed date-inferred messages; total unknown');
const label=document.createElement('span');label.textContent=day.date.slice(5);label.className='day-label';
cell.append(value,bar,label);plot.append(cell);}
document.getElementById('empty-chart').hidden=inside.length>0;
document.getElementById('observation-count').textContent=messages.length+' assessed observations in this selection; history coverage incomplete.';
}
filter.addEventListener('change',update);update();
`;

// The bundled brand wordmark, embedded so the offline dashboard needs no external image.
function wordmarkBase64(): string {
  return fs.readFileSync(path.join(REPO_ROOT, 'docs', 'assets', 'heartbeat-wordmark.png')).toString('base64');
}

export { ACTIVITY_SCRIPT, PEOPLE_SCRIPT, wordmarkBase64 };
