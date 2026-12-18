import { jsonForHtml } from '../core/lib.ts';
import { reachOutQueue, latestReachOut, reachOutExclusionId, reachOutMethodKey, safeReachOutMethods, visibleReachOutMembers,
  isReachOutDay, isReachOutDecision, snoozeUntil } from './reach-out.ts';
import type { ReachOutData } from './reach-out.ts';
import { formatInstant } from './source-freshness.ts';

function reachOutPanel(data: ReachOutData): string {
  return `<section class="panel reach-out-panel" aria-labelledby="reach-out-heading">
<div class="reach-out-heading"><h2 id="reach-out-heading">Reach out</h2><button type="button" id="reach-out-undo" hidden>Undo</button></div>
<p class="muted reach-out-caption">A few people to consider. Saved snapshots, not a live check on who you've talked to.</p>
<p id="reach-out-status" role="status" aria-live="polite"></p>
<ul id="reach-out-list" class="reach-out-list"></ul>
<p id="reach-out-empty" class="muted" hidden>No suggestions due from this saved evidence. Undated, untagged contacts aren't treated as neglected.</p>
<details class="reach-out-decisions"><summary id="reach-out-decisions-label">Snoozed &amp; reached out</summary><ul id="reach-out-decisions"></ul></details>
<details class="reach-out-decisions"><summary id="reach-out-excluded-label">Excluded people</summary>
<p class="muted">Exclusions don't expire. Restore someone to make them eligible again without changing their Snoozes or contact history.</p>
<ul id="reach-out-excluded"></ul></details>
<details class="reach-out-help"><summary>How these are chosen</summary><p>Up to five, mixing usual-contact reviews and occasional reconnects.
Usual-contact prompts need at least four dated ${data.storeBacked ? 'direct-contact' : 'direct-text'} days spanning three weeks, a median observed gap of at most 30 days,
and a current gap of at least two such intervals or 14 days. This is a partial sample, not a proven rhythm or current inactivity.
Other prompts use your saved tags or a dated direct chat at least 30 days old; tag-only unknowns rotate weekly, never all contacts alphabetically.
The oldest saved direct dates come first within each category. Group posts and shared emails don't count.</p>
<p>Dates and Snooze use <span id="reach-out-zone"></span>. Inferred days stay day-only; missing dates and newer activity stay unknown.
Households come only from saved links, not inferred relationships; an exchange with one member isn't contact with everyone.</p>
<p>Reach out opens only saved contact methods and sends nothing automatically. Mark reached out is your report, not a source event or a confirmed meaningful connection;
it pauses this suggestion for one month. Snooze doesn't change its rhythm. ${data.storeBacked ?
  'Select the household members to pause. Changes are local drafts until imported and acknowledged by a regenerated page.' :
  'Both stay in this browser only and can be undone below. Compatible rebuilds recognize the same contact/household IDs in the same browser storage; moving browsers or clearing storage loses these decisions.'}</p></details>
<noscript><p>Enable JavaScript to see the queue and save local decisions. <a href="people.html">People</a> remains available; no action is recorded.</p></noscript>
<script id="reach-out-data" type="application/json">${jsonForHtml(data)}</script></section>`;
}

const REACH_OUT_SCRIPT = `(()=>{
const source=document.getElementById('reach-out-data');if(!source)return;
const data=JSON.parse(source.textContent),$=id=>document.getElementById(id);
const transfer=window.heartbeatDecisions;
const exclusionStore=transfer||window.heartbeatReachExclusions;
const pendingMessage=transfer||$('decision-transfer-export')?' Pending SQLite acknowledgement.':' Saved in this browser only.';
if(data.storeBacked&&!transfer){$('reach-out-status').textContent='Browser decision transfer is unavailable; no decisions can be saved.';return;}
const panel=source.closest('.reach-out-panel'),chart=document.querySelector('.graph-panel')||$('connections-empty');
const isReachOutDay=${isReachOutDay.toString()},isReachOutDecision=${isReachOutDecision.toString()};
const latestReachOut=${latestReachOut.toString()},formatInstant=${formatInstant.toString()};
const reachOutMethodKey=${reachOutMethodKey.toString()},safeReachOutMethods=${safeReachOutMethods.toString()};
const reachOutExclusionId=${reachOutExclusionId.toString()};
const visibleReachOutMembers=${visibleReachOutMembers.toString()},reachOutQueue=${reachOutQueue.toString()},snoozeUntil=${snoozeUntil.toString()};
const zone=data.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone;
$('reach-out-zone').textContent=zone+(data.timeZone?'':' (this device; source time zone unknown)');
const day=(inZone=zone)=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:inZone,year:'numeric',month:'2-digit',day:'2-digit'})
.formatToParts(new Date()).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;};
let state=Object.create(null),exclusions={},exclusionsReadable=true,signature='',undo=null;
function status(message){$('reach-out-status').textContent=message;}
const people=data.candidates.flatMap(candidate=>candidate.members);
const legacyTargets=data.candidates.flatMap(candidate=>[candidate,...candidate.members.filter(member=>member.legacyPersonId)
.map(member=>({id:member.legacyPersonId,label:null,members:[member]}))]);
function load(){const next=Object.create(null);let invalid=0;
if(transfer)return;
try{for(const candidate of legacyTargets){const raw=localStorage.getItem(data.namespace+candidate.id);if(raw===null)continue;
try{const decision=JSON.parse(raw);if(isReachOutDecision(decision))next[candidate.id]=decision;else invalid++;}catch(e){invalid++;}}}
catch(e){status('This browser could not read saved reach-out decisions; previous Snoozes may not be reflected.');return;}
state=next;if(invalid)status(invalid+' saved reach-out decision(s) could not be read. They were not changed.');}
function readExclusions(){let next={};exclusionsReadable=true;try{const raw=transfer?transfer.get(['chart'])?.value:localStorage.getItem('heartbeat.chartEdits.v1');
if(raw){const v=JSON.parse(raw);if(!v||![v.hide,v.show,v.combine].every(Array.isArray))throw new Error('Invalid chart edits');
for(const key of ['hide','show','business','person']){
if(Array.isArray(v[key]))next[key]=v[key].filter(x=>typeof x==='string');}}}
catch(e){exclusionsReadable=false;status('This browser could not read chart exclusions. Reach-out suggestions are unavailable until they can be read.');}
const nextSignature=JSON.stringify([exclusionsReadable,next]),changed=signature!==nextSignature;exclusions=next;signature=nextSignature;return changed;}
function store(id,value){try{if(value)localStorage.setItem(data.namespace+id,JSON.stringify(value));else localStorage.removeItem(data.namespace+id);}
catch(e){status('This browser could not save that decision. Nothing was marked or snoozed; keep this page open and try again.');return false;}
if(value)state[id]=value;else delete state[id];return true;}
function change(id,value,message){const before=state[id]||null;if(!store(id,value))return;
undo={id,before};render();status(message);$('reach-out-undo').focus();}
function journalChange(bridge,target,action,value,on,message){
const previous=bridge.get(target),before=previous?.value??null;
if(!bridge.save(target,action,value,on,zone,previous?.id??null)){
status('This browser could not save that decision. Suggestions and saved decisions were not changed.');return;}
undo={bridge,target,before,beforeZone:previous?.zone??null,after:bridge.get(target)?.id};render();status(message+pendingMessage);$('reach-out-undo').focus();}
function transferChange(target,action,value,message){
journalChange(transfer,target,action,value?JSON.stringify(value):null,value?.on??day(),message);}
function exclude(id,active){
journalChange(exclusionStore,['reach-exclusion',id],active?'exclude':'restore',active?'1':null,day(),active?
'Excluded from reach-out suggestions.':'Restored eligibility for reach-out suggestions.');}
function text(tag,value,className){const el=document.createElement(tag);el.textContent=value;if(className)el.className=className;return el;}
function button(label,action,name=label){const el=text('button',label);el.type='button';el.setAttribute('aria-label',name);el.addEventListener('click',action);return el;}
function correspondence(member,latest,household){
const prefix=household?member.name+': ':'';
const label=text('li',prefix+'Last observed correspondence: ','reach-out-date');
if(!latest){label.append(text('span','Unknown'));return label;}
const sameDayUnknown=!!latest.at&&member.direct.some(other=>other.day===latest.day&&!other.at);
const hasTime=!!latest.at&&!sameDayUnknown;
const date=hasTime?formatInstant(latest.at,data.timeZone||'UTC',true):
new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'medium'}).format(new Date(latest.day));
const observed=text('time',date);observed.setAttribute('datetime',hasTime?latest.at:latest.day);
label.append(observed);
if(!hasTime)label.append(text('span',sameDayUnknown?' (time order unknown)':' (day only)'));
return label;}
function render(){const today=day(),utcToday=data.timeZone?undefined:day('UTC'),
byHousehold=new Map(data.candidates.filter(c=>c.household).map(c=>[c.household.id,c]));
let exclusionHeads=[],reachReadable=exclusionsReadable;
try{exclusionHeads=(exclusionStore?.all(true)??[]).filter(op=>op.target[0]==='reach-exclusion'&&op.value==='1');}
catch(e){reachReadable=false;status('This browser could not read saved exclusions. Reach-out suggestions are unavailable until they can be read.');}
const excluded=new Set(exclusionHeads.map(op=>op.target[1]));
const active=(transfer?transfer.all():[]).filter(op=>['person','household'].includes(op.target[0])&&op.value!==null)
.map(op=>({target:op.target,zone:op.zone,state:JSON.parse(op.value)}));
const current=target=>target[0]==='person'||JSON.stringify(byHousehold.get(target[1])?.household.membership)===JSON.stringify(target[2]);
const paused=new Set(active.filter(op=>current(op.target)&&op.state.until>(op.zone&&op.zone!==zone?day(op.zone):today))
.flatMap(op=>op.target[0]==='person'?[op.target[1]]:op.target[3]));
const rows=reachReadable?reachOutQueue(data,state,today,exclusions,{paused,excluded}):[],list=$('reach-out-list');list.replaceChildren();
if(panel&&chart){if(rows.length){if(panel.nextElementSibling!==chart)chart.before(panel);}
else if(chart.nextElementSibling!==panel)chart.after(panel);}
for(const row of rows){const li=document.createElement('li');li.className='reach-out-item';li.dataset.reachOutId=row.id;
const tags=[...new Set(row.members.flatMap(member=>member.tags))];
li.append(text('h3',row.label),text('small',row.category==='regular'?'Usual-contact review':'Reconnect idea','reach-out-category'),
text('p',row.category==='regular'?(transfer?'Repeated direct-contact days in saved history.':'Repeated direct texts in saved history.'):
tags.length?'Saved tags: '+tags.join(', ')+'.':'An older saved one-to-one chat.','reach-out-reason'));
const dates=text('ul','','reach-out-dates');
li.append(dates);
const evidence=document.createElement('details');evidence.className='reach-out-evidence';
evidence.append(text('summary','Why this person?'),text('p',row.reason),text('p',row.evidence));li.append(evidence);
for(const member of row.members){
const latest=latestReachOut(member,today,utcToday);
dates.append(correspondence(member,latest,row.members.length>1));
const exactAndInferred=latest?.at&&member.direct.some(other=>other.day===latest.day&&!other.at);
if(latest)evidence.append(text('p',member.name+': '+latest.platform+', '+
(latest.snapshot?'saved snapshot '+latest.snapshot:'snapshot date unknown')+
(latest.coverage==='partial'?'; partial coverage':'; coverage not assumed')+'.'+
(exactAndInferred?' Timed observation: '+formatInstant(latest.at,data.timeZone||'UTC',true)+
'; order with day-only observations is unknown.':'')));}
if(transfer)for(const member of row.members)evidence.append(text('p',member.name+': '+row.review[member.id]+
'; desired interval '+(member.desiredMonths==null?'unset':member.desiredMonths+' months')+'.'));
const actions=document.createElement('div');actions.className='reach-out-actions';
const methods=document.createElement('details');methods.className='reach-out-methods';
const intent=text('summary','Reach out');intent.setAttribute('aria-label','Reach out to '+row.label);methods.append(intent);
for(const member of row.members){methods.append(text('strong',member.name));if(!member.methods.length)methods.append(text('small','No saved phone or email.'));
for(const method of member.methods){const a=text('a',method.label+' '+member.name);a.href=method.href;a.dataset.reachOutMethod='';methods.append(a);}}
if(row.household?.methods.length){methods.append(text('strong','Shared household methods'));
for(const method of row.household.methods){const a=text('a',method.label+' (shared)');a.href=method.href;methods.append(a);}}
if(!row.members.some(member=>member.methods.length)&&!row.household?.methods.length){const a=text('a','Review in People');a.href='people.html';methods.append(a);}
actions.append(methods);
const selected=new Set();
const apply=(action,value,message)=>transfer?transferChange(row.household?
['household',row.household.id,row.household.membership,[...selected].sort()]:['person',row.members[0].id],action,value,message):change(row.id,value,message);
const done=button('Mark reached out',()=>{const on=day();apply('reached_out',{kind:'reached-out',on,until:snoozeUntil(on,'month')},
'Marked reached out by you; paused for one month. No source event or meaningful connection was recorded.');});
done.dataset.reachOutDone='';done.setAttribute('aria-label','Mark reached out to '+row.label);actions.append(done);
const snooze=document.createElement('div');snooze.className='reach-out-snooze';
const choice=document.createElement('select');choice.setAttribute('aria-label','Snooze duration for '+row.label);
for(const [value,label] of [['week','1 week'],['month','1 month'],['quarter','3 months']])choice.append(new Option(label,value));
const later=button('Snooze',()=>{const on=day(),until=snoozeUntil(on,choice.value);
apply('snooze',{kind:'snoozed',on,until},'Snoozed until '+until+'. Your original evidence is unchanged.');});
later.dataset.reachOutSnooze='';later.setAttribute('aria-label','Snooze '+row.label);snooze.append(choice,later);
const secondary=text('div','','reach-out-secondary');secondary.append(snooze);actions.append(secondary);
if(exclusionStore)for(const member of row.members){
const id=reachOutExclusionId(member,data.storeBacked);if(!id)continue;
const remove=button(row.members.length>1?'Exclude '+member.name:'Exclude',
()=>exclude(id,true),row.members.length>1?'Exclude '+member.name+' from reach-out':'Exclude from reach-out: '+member.name);
remove.dataset.reachOutExclude=id;secondary.append(remove);}
if(transfer&&row.household){
done.disabled=true;later.disabled=true;
const scope=document.createElement('fieldset');scope.append(text('legend','Select household members for this decision'));
for(const member of row.members){const label=text('label',' '+member.name),input=document.createElement('input');input.type='checkbox';
input.addEventListener('change',()=>{if(input.checked)selected.add(member.id);else selected.delete(member.id);
done.disabled=!selected.size;later.disabled=!selected.size;});label.prepend(input);scope.append(label);}
actions.prepend(scope);}
li.append(actions);list.append(li);}
$('reach-out-empty').hidden=rows.length!==0||!reachReadable;$('reach-out-undo').hidden=undo===null;
const excludedList=$('reach-out-excluded');excludedList.replaceChildren();
const namesByExclusion=new Map(people.map(member=>[reachOutExclusionId(member,data.storeBacked),member.name]));
for(const op of exclusionHeads){
const id=op.target[1],name=namesByExclusion.get(id)||'Unavailable person',li=text('li',name+' ');
const restore=button('Restore',()=>exclude(id,false),'Restore '+name+' to reach-out suggestions');
restore.dataset.reachOutRestore=id;li.append(restore);excludedList.append(li);}
$('reach-out-excluded-label').textContent='Excluded people ('+excludedList.children.length+')';
const decisions=$('reach-out-decisions');decisions.replaceChildren();
if(transfer){
const names=new Map(data.candidates.flatMap(c=>c.members.map(m=>[m.id,m.name])));
for(const op of active){
const {target,state:decision}=op,previous=!current(target),ids=target[0]==='person'?[target[1]]:target[3];
const label=ids.map(id=>names.get(id)||'Unavailable person').join(' & '),li=document.createElement('li');
li.append(text('span',label+': '+(previous?'Prior target; membership changed. ':'')+
(decision.kind==='snoozed'?'Snoozed':'You marked reached out on '+decision.on)+'; pause until '+decision.until+
(op.zone?' ('+op.zone+')':' (original time zone unknown)')+'. '));
const clear=button('Return to queue',()=>transferChange(target,'return',null,'Decision removed. Suggestions still follow the saved evidence.'));
clear.setAttribute('aria-label','Return '+label+' to queue');li.append(clear);decisions.append(li);}
}else for(const candidate of legacyTargets){const decision=state[candidate.id],members=exclusionsReadable?visibleReachOutMembers(candidate,exclusions):[];if(!decision||!members.length)continue;
const label=candidate.label&&members.length===candidate.members.length?candidate.label:members.map(member=>member.name).join(' & ');
const li=document.createElement('li');li.append(text('span',label+': '+(decision.kind==='snoozed'?'Snoozed':'You marked reached out on '+decision.on)+
'; '+(decision.until>today?'returns ':'pause ended ')+decision.until+'. '));
const clear=button('Return to queue',()=>change(candidate.id,null,'Decision removed. Suggestions still follow the saved evidence.'));
clear.setAttribute('aria-label','Undo decision for '+label);li.append(clear);decisions.append(li);}
$('reach-out-decisions-label').textContent='Snoozed & reached out ('+decisions.children.length+')';}
$('reach-out-undo').addEventListener('click',()=>{if(!undo)return;const previous=undo;
if(previous.bridge?!previous.after||!previous.bridge.save(previous.target,'undo',previous.before,day(),previous.before?previous.beforeZone:null,previous.after):!store(previous.id,previous.before)){
if(previous.bridge)status('This browser could not save Undo. The decision was not changed.');return;}
undo=null;render();status('Undone. Original source evidence is unchanged.'+(previous.bridge?pendingMessage:''));
$('reach-out-heading').setAttribute('tabindex','-1');$('reach-out-heading').focus();});
load();readExclusions();render();
window.addEventListener('storage',event=>{if(transfer||event.key===null||event.key.startsWith(data.namespace)||event.key.startsWith('heartbeat.decisionOps.v2:')){load();readExclusions();render();}
else if(event.key==='heartbeat.chartEdits.v1'&&readExclusions())render();});
window.addEventListener('focus',()=>{load();readExclusions();render();});
// Chart handlers write their existing state synchronously. Observe it afterward without changing the graph program.
for(const type of ['click','change'])document.addEventListener(type,event=>{
if(event.composedPath().some(el=>el instanceof Element&&el.classList.contains('graph-panel')))queueMicrotask(()=>{if(readExclusions())render();});});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){load();readExclusions();render();}});
})();`;

const REACH_OUT_STYLE = `.reach-out-panel{margin-bottom:20px}.reach-out-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}
.reach-out-heading h2{margin:0}.reach-out-caption{margin:4px 0 10px}.reach-out-panel button,.reach-out-methods>summary{min-height:44px;padding:8px 10px;border:1px solid #dcd5c9;border-radius:9px;background:#fffdf9;font-size:var(--text-small)}
.reach-out-panel button:hover,.reach-out-methods>summary:hover{background:#f4f0e9}.reach-out-list{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(245px,1fr);gap:10px;overflow-x:auto;list-style:none;padding:2px 2px 12px;margin:0;scroll-snap-type:x proximity}
.reach-out-item{min-width:0;padding:12px;border:1px solid #e5dfd6;border-radius:10px;scroll-snap-align:start;overflow-wrap:anywhere}
.reach-out-category{font-size:var(--text-caption);margin:3px 0;color:#6c7570}.reach-out-reason{margin:4px 0}
.reach-out-reason,.reach-out-dates{font-size:var(--text-small);line-height:var(--leading-small)}
.reach-out-dates{list-style:none;margin:4px 0;padding:0}.reach-out-date time{font-weight:600}
.reach-out-item details{margin:6px 0;font-size:var(--text-small)}.reach-out-item details p{margin:6px 0}.reach-out-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;align-items:start}
.reach-out-item .reach-out-evidence{margin:2px 0 4px}
.reach-out-actions .reach-out-methods{margin:0}.reach-out-methods[open]{grid-column:1/-1}.reach-out-methods>summary{display:list-item;list-style-position:inside}
.reach-out-methods a{display:block;min-height:44px;padding:10px 0}.reach-out-methods strong{display:block;margin-top:8px}
.reach-out-secondary{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:6px;align-items:start}
.reach-out-snooze{display:flex;gap:5px;flex:1 0 9em;min-width:0}.reach-out-snooze select{width:auto;flex:1;min-width:0;font-size:var(--text-small);padding:8px}
.reach-out-decisions,.reach-out-help{margin:6px 0 0}.reach-out-decisions ul{padding-left:18px}.reach-out-decisions li{margin:8px 0}
#reach-out-status:empty{display:none}#reach-out-status{font-size:var(--text-small);margin:8px 0}#reach-out-empty{margin:8px 0}
@media(max-width:600px){.reach-out-panel{padding:12px}.reach-out-list{grid-auto-columns:86%}.reach-out-caption{max-width:36em}}`;

export { reachOutPanel, REACH_OUT_SCRIPT, REACH_OUT_STYLE };
