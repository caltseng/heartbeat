import { jsonForHtml } from '../core/lib.ts';
import { reachOutQueue, latestReachOut, reachOutExclusionId, reachOutMethodKey, safeReachOutMethods, visibleReachOutMembers,
  isReachOutDay, isReachOutInstant, isReachOutDecision, reachOutAge, snoozeUntil } from './reach-out.ts';
import type { ReachOutData } from './reach-out.ts';
import { formatInstant } from './source-freshness.ts';

function reachOutPanel(data: ReachOutData): string {
  return `<section class="panel reach-out-panel" aria-labelledby="reach-out-heading">
<div class="reach-out-heading"><h2 id="reach-out-heading">Reach out</h2><button type="button" id="reach-out-undo" hidden>Undo</button></div>
<p class="muted reach-out-caption">Based on saved one-to-one activity and tags. The history is partial and may miss newer contact.</p>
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
<p>Contact ages and Snooze use <span id="reach-out-zone"></span>. When a timestamp has no source zone, only the UTC timestamp is shown in the details.
Inferred days stay day-only; missing dates and newer activity stay unknown.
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
const isReachOutDay=${isReachOutDay.toString()},isReachOutInstant=${isReachOutInstant.toString()},isReachOutDecision=${isReachOutDecision.toString()};
const reachOutAge=${reachOutAge.toString()};
const latestReachOut=${latestReachOut.toString()},formatInstant=${formatInstant.toString()};
const reachOutMethodKey=${reachOutMethodKey.toString()},safeReachOutMethods=${safeReachOutMethods.toString()};
const reachOutExclusionId=${reachOutExclusionId.toString()};
const visibleReachOutMembers=${visibleReachOutMembers.toString()},reachOutQueue=${reachOutQueue.toString()},snoozeUntil=${snoozeUntil.toString()};
const zone=data.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone;
$('reach-out-zone').textContent=zone+(data.timeZone?'':' (this device; source time zone unknown)');
const day=(inZone=zone,date=new Date())=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:inZone,year:'numeric',month:'2-digit',day:'2-digit'})
.formatToParts(date).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;};
let state=Object.create(null),exclusions={},exclusionsReadable=true,signature='',undo=null;
function status(message){$('reach-out-status').textContent=message;}
const people=data.candidates.flatMap(candidate=>candidate.members);
const tagCounts=new Map();
for(const member of people)for(const tag of new Set(member.filters.map(f=>f.tag)))
tagCounts.set(tag,(tagCounts.get(tag)||0)+1);
const photos=new Map(people.some(member=>member.photo)&&$('connections-data')?JSON.parse($('connections-data').textContent).photos:[]);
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
function portrait(member){
const initials=member.name.trim().split(/\\s+/u).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
const el=text('span',initials||'?','reach-out-portrait'),src=photos.get(member.photo);
if(src){const img=document.createElement('img');img.alt='';img.hidden=true;
img.addEventListener('load',()=>{img.hidden=false;},{once:true});img.src=src;el.append(img);}
return el;}
function observedTime(value,label){const time=text('time',label);time.setAttribute('datetime',value);return time;}
function correspondence(member,latest,household){
const label=text('p',(household?member.name+': ':'')+'Last observed correspondence: ','reach-out-date');
if(!latest){label.append(text('span','Unknown'));return label;}
const sameDayUnknown=!!latest.at&&member.direct.some(other=>other.day===latest.day&&!other.at);
const hasTime=!!latest.at&&!sameDayUnknown, timeZone=data.timeZone||'UTC';
const date=hasTime?formatInstant(latest.at,timeZone,true):
new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'medium'}).format(new Date(latest.day));
label.append(observedTime(hasTime?latest.at:latest.day,date));
if(sameDayUnknown)label.append(text('span',' (time order unknown; timed observation: '),
observedTime(latest.at,formatInstant(latest.at,timeZone,true)),text('span',')'));
else if(!hasTime)label.append(text('span',' (day only)'));
label.append(text('span','; '+latest.platform+', '+(latest.snapshot?'saved snapshot '+latest.snapshot:'snapshot date unknown')+
(latest.coverage==='partial'?'; partial coverage.':'; coverage not assumed.')));
return label;}
function methodGroup(parent,label,methods,{shared=false,showLabel=true}={}){
const group=text('div','','reach-out-method-links');
if(showLabel)parent.append(text('strong',label));
parent.append(group);
if(!methods.length)group.append(text('small','No saved phone or email.'));
for(const method of methods){
const repeated=methods.filter(other=>other.label===method.label).length>1;
const detail=repeated?' ('+decodeURIComponent(method.href.split(':')[1])+')':'';
const a=text('a',method.label+detail);a.href=method.href;
a.setAttribute('aria-label',method.label+' '+(shared?'(shared household method)':label)+detail);
if(!shared)a.dataset.reachOutMethod='';
group.append(a);}}
function savedMethods(parent,methods){
const list=text('ul','','reach-out-saved-methods');
for(const method of methods){
if(method.label==='Text')continue;
const kind=method.label==='Email'?'Email':'Phone';
for(const saved of method.saved??[])list.append(text('li',kind+(saved.label?' ('+saved.label+')':'')+': '+saved.value));}
parent.append(list.children.length?list:text('p','No saved phone or email.'));}
function detailsFor(row){
const details=text('details','','reach-out-details'),summary=text('summary','Details');
summary.setAttribute('aria-label','Details for '+row.label);details.append(summary);
for(const member of row.members){
details.append(text('strong',member.name));savedMethods(details,member.methods);
if(member.tags.length)details.append(text('p','Saved tags: '+member.tags.join(', ')+'.'));
const tags=[...new Set(member.filters.map(f=>f.tag))].filter(tag=>tagCounts.get(tag)===1);
const choice=window.heartbeatChartBusiness?.(tags);
if(!choice)continue;
details.append(text('p',choice.basis));
if(choice.locked)continue;
const label=choice.active?'Not a business':'Mark as business';
details.append(button(label,()=>{
const current=window.heartbeatChartBusiness?.(tags);
const restore=current&&current.active===choice.active&&current.change(!choice.active);
if(!restore){status('This browser could not save that business choice. Suggestions and saved decisions were not changed.');return;}
undo={restoreBusiness:restore};readExclusions();render();
status(member.name+(choice.active?' marked not a business.':' marked as business.')+
(data.storeBacked?pendingMessage:' Saved in this browser only.'));$('reach-out-undo').focus();
},label+': '+member.name));}
if(row.household?.methods.length){
details.append(text('strong','Shared household methods'));savedMethods(details,row.household.methods);}
return details;}
function render(){const viewedAt=new Date(),today=day(zone,viewedAt),utcToday=data.timeZone?undefined:day('UTC',viewedAt),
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
const rows=reachReadable?reachOutQueue(data,state,today,exclusions,{paused,excluded,viewedAt:viewedAt.getTime()}):[],list=$('reach-out-list');list.replaceChildren();
if(panel&&chart){if(rows.length){if(panel.nextElementSibling!==chart)chart.before(panel);}
else if(chart.nextElementSibling!==panel)chart.after(panel);}
for(const row of rows){const li=document.createElement('li');li.className='reach-out-item';li.dataset.reachOutId=row.id;
const household=row.members.length>1;
const heading=text('div','','reach-out-card-heading'),portraits=text('div','','reach-out-portraits'),title=text('div','','reach-out-card-title');
portraits.setAttribute('aria-hidden','true');portraits.append(...row.members.slice(0,2).map(portrait));
title.append(text('small',row.category==='regular'?'Usual-contact review':'Reconnect idea','reach-out-category'),text('h3',row.label));
heading.append(portraits,title);li.append(heading);
const dates=household?text('ul','','reach-out-ages'):null;
if(dates)li.append(dates);
const evidence=document.createElement('details');evidence.className='reach-out-evidence';
evidence.append(text('summary','Why & contact dates'),text('p',row.reason),text('p',row.evidence));
for(const member of row.members){
const latest=latestReachOut(member,today,utcToday,viewedAt.getTime());
const age=text('span',latest?.utcFallback?'Last contact age unknown':reachOutAge(latest?.day,today),'reach-out-age');
if(dates){const perPerson=text('li','','reach-out-person-age');perPerson.append(text('strong',member.name),age);dates.append(perPerson);}
else title.append(age);
evidence.append(correspondence(member,latest,household));}
const tags=[...new Set(row.members.flatMap(member=>member.tags))];
if(tags.length)evidence.append(text('p','Saved tags: '+tags.join(', ')+'.'));
if(transfer)for(const member of row.members)evidence.append(text('p',member.name+': '+row.review[member.id]+
'; desired interval '+(member.desiredMonths==null?'unset':member.desiredMonths+' months')+'.'));
const actions=document.createElement('div');actions.className='reach-out-actions';
if(row.members.some(member=>member.methods.length)||row.household?.methods.length){
const methods=text('div','','reach-out-methods');
for(const member of row.members)methodGroup(methods,member.name,member.methods,{showLabel:household||member.name!==row.label});
if(row.household?.methods.length)methodGroup(methods,'Shared household methods',row.household.methods,{shared:true});
actions.append(methods);}
else{const link=text('a','Review in People','reach-out-primary');link.href='people.html';
actions.append(link,text('small','No saved phone or email.'));}
const selected=new Set();
const apply=(action,value,message)=>transfer?transferChange(row.household?
['household',row.household.id,row.household.membership,[...selected].sort()]:['person',row.members[0].id],action,value,message):change(row.id,value,message);
const done=button('Mark reached out',()=>{const on=day();apply('reached_out',{kind:'reached-out',on,until:snoozeUntil(on,'month')},
'Marked reached out by you; paused for one month. No source event or meaningful connection was recorded.');});
done.dataset.reachOutDone='';done.setAttribute('aria-label','Mark reached out to '+row.label);
const snooze=document.createElement('div');snooze.className='reach-out-snooze';
const choice=document.createElement('select');choice.setAttribute('aria-label','Snooze duration for '+row.label);
for(const [value,label] of [['week','1 week'],['month','1 month'],['quarter','3 months']])choice.append(new Option(label,value));
const later=button('Snooze',()=>{const on=day(),until=snoozeUntil(on,choice.value);
apply('snooze',{kind:'snoozed',on,until},'Snoozed until '+until+'. Your original evidence is unchanged.');});
later.dataset.reachOutSnooze='';later.setAttribute('aria-label','Snooze '+row.label);snooze.append(choice,later);
const manage=text('div','','reach-out-manage'),excludes=text('div','','reach-out-excludes');
if(exclusionStore)for(const member of row.members){
const id=reachOutExclusionId(member,data.storeBacked);if(!id)continue;
const remove=button(row.members.length>1?'Exclude '+member.name:'Exclude',
()=>exclude(id,true),row.members.length>1?'Exclude '+member.name+' from reach-out':'Exclude from reach-out: '+member.name);
remove.dataset.reachOutExclude=id;excludes.append(remove);}
manage.append(snooze);
if(excludes.children.length)manage.append(excludes);
if(transfer&&row.household){
done.disabled=true;later.disabled=true;
const scope=document.createElement('fieldset');scope.append(text('legend','Apply mark or snooze to'));
for(const member of row.members){const label=text('label',' '+member.name),input=document.createElement('input');input.type='checkbox';
input.addEventListener('change',()=>{if(input.checked)selected.add(member.id);else selected.delete(member.id);
done.disabled=!selected.size;later.disabled=!selected.size;});label.prepend(input);scope.append(label);}
actions.append(scope);}
actions.append(done,manage,evidence);
li.append(actions,detailsFor(row));list.append(li);}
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
if(previous.restoreBusiness){
if(!previous.restoreBusiness()){status('This browser could not save Undo. The business choice was not changed.');return;}
readExclusions();
}else{
if(previous.bridge?!previous.after||!previous.bridge.save(previous.target,'undo',previous.before,day(),previous.before?previous.beforeZone:null,previous.after):!store(previous.id,previous.before)){
if(previous.bridge)status('This browser could not save Undo. The decision was not changed.');return;}}
undo=null;render();status('Undone. Original source evidence is unchanged.'+(previous.bridge||previous.restoreBusiness&&data.storeBacked?pendingMessage:''));
$('reach-out-heading').setAttribute('tabindex','-1');$('reach-out-heading').focus();});
load();readExclusions();render();
document.addEventListener('heartbeat-chart-identities',()=>{readExclusions();render();});
window.addEventListener('storage',event=>{if(transfer||event.key===null||event.key.startsWith(data.namespace)||event.key.startsWith('heartbeat.decisionOps.v2:')){load();readExclusions();render();}
else if(event.key==='heartbeat.chartEdits.v1'&&readExclusions())render();});
window.addEventListener('focus',()=>{load();readExclusions();render();});
// Chart handlers write their existing state synchronously. Observe it afterward without changing the graph program.
for(const type of ['click','change'])document.addEventListener(type,event=>{
if(event.composedPath().some(el=>el instanceof Element&&el.classList.contains('graph-panel')))queueMicrotask(()=>{if(readExclusions())render();});});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){load();readExclusions();render();}});
})();`;

const REACH_OUT_STYLE = `.reach-out-panel{margin-bottom:20px;overflow-wrap:anywhere}
.reach-out-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}.reach-out-heading h2{margin:0}
.reach-out-caption{margin:4px 0 16px}.reach-out-list{display:grid;align-items:start;gap:14px;margin:0;padding:0;list-style:none;
grid-template-columns:repeat(auto-fill,minmax(min(100%,max(16rem,calc((100% - 28px) / 3))),1fr))}
.reach-out-item{display:grid;gap:12px;min-width:0;padding:14px;border:1px solid #e5dfd6;border-radius:14px;background:#fcf9f4}
.reach-out-card-heading{display:flex;gap:10px;align-items:center}.reach-out-card-title{min-width:0}
.reach-out-card-title h3{font-size:var(--text-title)}.reach-out-category{font-size:var(--text-caption);font-weight:650;color:#3c614a;margin-bottom:3px}
.reach-out-portraits{display:flex;flex:none}.reach-out-portrait{position:relative;display:grid;place-items:center;
width:40px;height:40px;border:2px solid #fcf9f4;border-radius:50%;background:#f0e6dc;color:#735746;font-size:var(--text-small);font-weight:700;overflow:hidden}
.reach-out-portrait+.reach-out-portrait{margin-left:-11px;background:#e9eee7;color:#3c614a}
.reach-out-portrait img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.reach-out-age{display:block;font-size:var(--text-small);color:#4c6057;line-height:var(--leading-small)}
.reach-out-card-title .reach-out-age{margin-top:4px}
.reach-out-ages{display:grid;gap:7px;margin:0;padding:0 0 0 10px;border-left:2px solid #e0ded4;list-style:none;font-size:var(--text-small)}
.reach-out-person-age strong{display:block}
.reach-out-panel :is(button,summary,.reach-out-primary,.reach-out-method-links a){min-height:44px}
.reach-out-panel button,.reach-out-primary,.reach-out-method-links a{padding:8px 10px;border:1px solid #dcd5c9;border-radius:9px;background:#fffdf9;font-size:var(--text-small)}
.reach-out-panel button:not(:disabled):hover,.reach-out-method-links a:hover{background:#f4f0e9}
.reach-out-actions{display:grid;gap:4px;min-width:0}.reach-out-item details{min-width:0;margin:0}
.reach-out-item details p{margin:6px 0}.reach-out-panel summary{padding:11px 4px;list-style-position:inside}
.reach-out-panel .reach-out-primary{display:block;background:#314940;color:#fffdf9;border-color:#314940;padding:11px 12px;font-weight:650}
.reach-out-panel .reach-out-primary:hover{background:#263832}a.reach-out-primary{text-decoration:none}
.reach-out-methods strong{display:block;margin-bottom:4px;font-size:var(--text-small)}
.reach-out-method-links+strong{margin-top:8px}.reach-out-method-links{display:flex;flex-wrap:wrap;gap:5px}
.reach-out-method-links a{display:inline-flex;align-items:center;justify-content:center;min-width:44px;max-width:100%;color:#314940;font-weight:600}
.reach-out-panel [data-reach-out-done],.reach-out-excludes button{justify-self:start;text-align:left;border-color:transparent;background:transparent}
.reach-out-panel [data-reach-out-done]{padding-inline:4px;font-weight:650}.reach-out-excludes button{max-width:100%;color:#9c3f2f}
.reach-out-evidence,.reach-out-details{border-top:1px solid #e5dfd6}
.reach-out-evidence summary,.reach-out-details summary{color:#4c6057}
.reach-out-details{font-size:var(--text-small);line-height:var(--leading-small)}
.reach-out-details strong{display:block;margin-top:6px}
.reach-out-saved-methods{margin:4px 0;padding-inline-start:20px;overflow-wrap:anywhere}
.reach-out-manage,.reach-out-snooze{display:flex;flex-wrap:wrap;align-items:flex-start;gap:6px;min-width:0}
.reach-out-snooze select{width:auto;max-width:100%;font-size:var(--text-small);padding:8px}
.reach-out-excludes{display:grid;justify-items:start;min-width:0}
.reach-out-actions fieldset{min-width:0;margin:8px 0 2px;padding:0 8px;border:1px solid #e5dfd6;border-radius:9px;font-size:var(--text-small)}
.reach-out-actions fieldset label{display:flex;align-items:center;gap:8px;min-height:44px}
.reach-out-actions input[type=checkbox]{flex:none;width:20px;min-height:20px;margin:0}
.reach-out-decisions,.reach-out-help{margin:4px 0 0}.reach-out-decisions ul{padding-left:18px}.reach-out-decisions li{margin:8px 0}
#reach-out-status:empty{display:none}#reach-out-status{font-size:var(--text-small);margin:8px 0}#reach-out-empty{margin:8px 0}
@media(max-width:600px){.reach-out-panel{padding:12px}}`;

export { reachOutPanel, REACH_OUT_SCRIPT, REACH_OUT_STYLE };
