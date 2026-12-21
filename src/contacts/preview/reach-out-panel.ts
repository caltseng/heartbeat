import { jsonForHtml } from '../core/lib.ts';
import { readTrackingChoices } from './tracking-choice.ts';
import { initials } from '../model/connection-identity.ts';
import { LEGACY_REACH_RETURNED, TRANSFER_BYTES, TRANSFER_ROWS } from '../model/decision-keys.ts';
import { contactIcon, CONTACT_METHOD_STYLE } from './contact-method-icon.ts';
import { reachOutQueue, latestReachOut, reachOutActivity, reachOutExclusionId, reachOutMethodKey, safeReachOutMethods, reachOutBlockedMethods, visibleReachOutMembers,
  latestReachOutGroup, reachOutRecency, isReachOutDay, isReachOutInstant, isReachOutDecision, reachOutAge, snoozeUntil } from './reach-out.ts';
import type { ReachOutData, ReachOutDisplay } from './reach-out.ts';
import { contactDateLines } from './contact-dates.ts';
import { formatDay, formatInstant } from './source-freshness.ts';
import { avatarTone, icon } from './workspace-ui.ts';

export function workspaceReachOutData(data: ReachOutData): string {
  const methods = (items: ReachOutData['candidates'][number]['members'][number]['methods']) =>
    items.map(({ label, href, mailbox }) => ({ label, href, mailbox }));
  // Inspector actions use the same decision IDs and exclusions, but don't need the suggestion evidence.
  const candidates = data.candidates.map(({ id, members, household }) => ({
    id, members: members.map(({ id, exclusionId, legacyPersonId, name, filters, businessTag, methods: individual }) =>
      ({ id, exclusionId, legacyPersonId, name, filters, businessTag, methods: methods(individual) })),
    household: household && { membership: household.membership, methods: methods(household.methods) }
  }));
  return `<script id="reach-out-data" type="application/json">${jsonForHtml({ ...data, candidates })}</script>`;
}

function reachOutPanel(data: ReachOutData, display: ReachOutDisplay = {},
  { compact = false, helperManaged = false } = {}): string {
  return `<section class="${compact ? 'home-reach home-section' : 'panel'} reach-out-panel" aria-labelledby="reach-out-heading">
<div class="reach-out-heading"><h2 id="reach-out-heading" tabindex="-1">Reach out</h2>${compact ?
    '<span class="muted reach-out-caption">It has been a while</span><a href="connections.html#reach-out-heading" id="home-reach-all" hidden>See all</a>' : ''
}<div class="reach-out-heading-actions"><button type="button" id="reach-out-undo" hidden>Undo</button>${helperManaged ? '' :
    '<button type="button" id="reach-out-save" aria-describedby="reach-out-save-status" hidden>Save reach-outs</button>'}</div></div>
${compact ? '' : '<p class="muted reach-out-caption">A few people you might like to contact.</p>'}
<ul id="reach-out-list" class="reach-out-list"></ul>
<p id="reach-out-empty" class="ui-empty" hidden>${compact ? icon('users') : ''}People you might want to contact will appear here.</p>
<p id="reach-out-status" role="status" aria-live="polite"></p>
${helperManaged ? '' : '<p id="reach-out-save-status" class="muted" role="status"></p>'}
<details class="reach-out-decisions"><summary id="reach-out-decisions-label">Snoozed &amp; reached out</summary><ul id="reach-out-decisions"></ul></details>
<details class="reach-out-decisions"><summary id="reach-out-excluded-label">Excluded people</summary>
<p class="muted">Exclusions don't expire. Restore someone to make them eligible again without changing their Snoozes or contact history.</p>
<ul id="reach-out-excluded"></ul></details>
<noscript><p>Enable JavaScript to see the queue and save choices. <a href="people.html">People</a> remains available; no action is recorded.</p></noscript>
<script id="reach-out-data" type="application/json">${jsonForHtml({ ...data, ...display })}</script></section>`;
}

function reachOutAbout(saveMode: 'helper' | 'record' | 'transfer' = 'record'): string {
  return `<h3>Reach-out suggestions</h3>
<p>Suggestions use saved one-to-one chats and group chats where you both took part. Smaller groups count more. Saved tags or contact methods can also suggest people when history is missing. Contact with one household member isn't contact with everyone.</p>
<p>Reached out pauses the suggestion for one month. Neither it nor Snooze changes contact history or sends a message.
${saveMode === 'helper' ? 'Changes are saved in Heartbeat when connected.' :
    saveMode === 'transfer' ? 'Export and import decisions locally, then rebuild to keep them.' :
    'Use Save reach-outs and include the decision file in your next rebuild to keep these choices.'}</p>`;
}

const reachOutScript = (storeBacked: boolean) => `(()=>{
const source=document.getElementById('reach-out-data');if(!source)return;
const data=JSON.parse(source.textContent),$=id=>document.getElementById(id);
const transfer=window.heartbeatDecisions,preferences=window.heartbeatChartPreferences;
const exclusionStore=transfer||window.heartbeatReachExclusions;
const helperManaged=!!window.heartbeatEditStore;
const pendingMessage=helperManaged?'':' Saved in this browser only.';
const panel=source.closest('.reach-out-panel');
const isReachOutDay=${isReachOutDay.toString()},isReachOutInstant=${isReachOutInstant.toString()};
const reachOutAge=${reachOutAge.toString()};
const initials=${initials.toString()},contactIcon=${contactIcon.toString()};
const icons=${JSON.stringify(Object.fromEntries(
    (['mail', 'msg', 'phone', 'check', 'clock', 'more'] as const).map(name => [name, icon(name)])))},avatarTone=${avatarTone.toString()};
const sharedActivityLabel='Last in a group chat',noActivity='No saved messages found';
const latestReachOut=${latestReachOut.toString()},formatInstant=${formatInstant.toString()},formatDay=${formatDay.toString()};
const latestReachOutGroup=${latestReachOutGroup.toString()},reachOutRecency=${reachOutRecency.toString()},contactDateLines=${contactDateLines.toString()};
const reachOutActivity=${reachOutActivity.toString()};
const reachOutMethodKey=${reachOutMethodKey.toString()},safeReachOutMethods=${safeReachOutMethods.toString()};
const reachOutExclusionId=${reachOutExclusionId.toString()};
const readTrackingChoices=${readTrackingChoices.toString()};
const reachOutBlockedMethods=${reachOutBlockedMethods.toString()};
const visibleReachOutMembers=${visibleReachOutMembers.toString()},reachOutQueue=${reachOutQueue.toString()},snoozeUntil=${snoozeUntil.toString()};
const zone=data.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone;
const day=(inZone=zone,date=new Date())=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:inZone,year:'numeric',month:'2-digit',day:'2-digit'})
.formatToParts(date).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;};
let state=Object.create(null),exclusions={},exclusionsReadable=true,signature='',undo=null,readable=true,saving=false;
const embedded=data.savedDecisions||{};
const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
const list=$('reach-out-list'),saveButton=$('reach-out-save'),saveStatus=$('reach-out-save-status');
const compact=panel?.classList.contains('home-reach'),seeAll=$('home-reach-all');
const returned=${JSON.stringify(LEGACY_REACH_RETURNED)};
${storeBacked ? '' : 'let savedRecord=JSON.stringify(record(embedded)),downloadRecord=null,recordConfirmed=!!data.savedDecisions;'}
let readError='';
function status(message){if(panel)$('reach-out-status').textContent=message;else readError=message;}
const people=data.candidates.flatMap(candidate=>candidate.members);
const byConnection=new Map(),byPerson=new Map();
for(const candidate of data.candidates)for(const member of candidate.members){
byPerson.set(member.id,byPerson.has(member.id)?null:{candidate,member});
if(member.connectionId)byConnection.set(member.connectionId,
member.connectionActions&&!byConnection.has(member.connectionId)?{candidate,member}:null);}
window.heartbeatConnectionPerson=ids=>{
const links=ids.filter(id=>byConnection.has(id)).map(id=>byConnection.get(id));
return links.length===1?links[0]?.member:null;
};
if(data.storeBacked&&!transfer){
 const message='Browser decision transfer is unavailable; no decisions can be saved.';
 status(message);window.heartbeatRenderWorkspaceActions=(_item,_element,report)=>{report(message);return false;};return;
}
const tagCounts=new Map();
if(panel)for(const member of people)for(const tag of new Set(member.filters.map(f=>f.tag)))
tagCounts.set(tag,(tagCounts.get(tag)||0)+1);
const photos=new Map(people.some(member=>member.photo)&&$('connections-data')?JSON.parse($('connections-data').textContent).photos:[]);
${storeBacked ? 'const legacyTargets=[];function load(){}' : `const isReachOutDecision=${isReachOutDecision.toString()};
const legacyTargets=data.candidates.flatMap(candidate=>[candidate,...candidate.members.filter(member=>member.legacyPersonId)
.map(member=>({id:member.legacyPersonId,label:null,members:[member]}))]);
function load(){const next=Object.assign(Object.create(null),embedded);let invalid=0;
if(transfer)return;
readable=false;
try{for(const candidate of legacyTargets){const raw=localStorage.getItem(data.namespace+candidate.id);if(raw===null)continue;
if(raw===returned){delete next[candidate.id];continue;}
try{const decision=JSON.parse(raw);if(isReachOutDecision(decision))next[candidate.id]=decision;else invalid++;}catch(e){invalid++;}}}
catch(e){status('This browser could not read saved reach-out decisions; previous Snoozes may not be reflected.');return;}
state=next;readable=!invalid;if(invalid)status(invalid+' saved reach-out decision(s) could not be read. They were not changed.');}`}
function readExclusions(){let next={};exclusionsReadable=true;try{const v=preferences.read();
for(const key of ['hide','show','business','person']){
next[key]=v[key].filter(x=>typeof x==='string');}
next.activeBusinessTags=new Set(people.flatMap(member=>member.filters.filter(filter=>
preferences.businessState(v,filter.tag,filter.business).active).map(filter=>filter.tag)));}
catch(e){exclusionsReadable=false;status('This browser could not read chart exclusions. Reach-out suggestions are unavailable until they can be read.');}
const nextSignature=JSON.stringify([exclusionsReadable,next,[...(next.activeBusinessTags??[])]]),changed=signature!==nextSignature;
exclusions=next;signature=nextSignature;return changed;}
function store(id,value,report=status){try{if(value||Object.hasOwn(embedded,id))localStorage.setItem(data.namespace+id,value?JSON.stringify(value):returned);
else localStorage.removeItem(data.namespace+id);}
catch(e){report('This browser could not save that decision. Nothing was marked or snoozed; keep this page open and try again.');return false;}
if(value)state[id]=value;else delete state[id];return true;}
function showSave(pending){
if(!pending&&document.activeElement===saveButton)$('reach-out-heading').focus();
saveButton.hidden=!pending;}
${storeBacked ? `function updateSaveStatus(){
const {saved,pending,readable}=transfer.reachOutSaveState();
showSave(pending);
saveStatus.textContent=!readable?'Browser decision storage could not be read.':
pending?'Saved in this browser. Use Save reach-outs, then import and rebuild to keep your changes.':
saved?'Saved to Heartbeat.':'';}
saveButton?.addEventListener('click',()=>{saveStatus.textContent=transfer.exportDecisions();});` : `
function record(decisions){return {schemaVersion:1,scope:data.recordScope,
decisions:Object.fromEntries(Object.entries(decisions).sort(([a],[b])=>a.localeCompare(b)))};}
function updateSaveStatus(){
if(saving)return;
const payload=JSON.stringify(record(state));
const pending=payload!==savedRecord||(downloadRecord!==null&&payload!==downloadRecord);
showSave(!!data.recordScope&&pending);
saveStatus.textContent=!readable?'Browser reach-out storage could not be fully read. The local record was not changed.':
pending?'Saved in this browser. Use Save reach-outs to keep a local copy.':
recordConfirmed?'Saved to Heartbeat (local decision file).':'';
}
saveButton?.addEventListener('click',async()=>{
if(saving)return;
load();updateSaveStatus();
if(!readable)return;
const snapshot=record(state),payload=JSON.stringify(snapshot),filename='heartbeat-decision-recovery-reach-out.json';
if(Object.keys(state).length>${TRANSFER_ROWS}||new TextEncoder().encode(payload).length>${TRANSFER_BYTES}){
saveStatus.textContent='Reach-out record exceeds its limit. Saved in this browser only; nothing was cleared.';return;}
saving=true;saveButton.setAttribute('aria-disabled','true');
try{
if(typeof window.showSaveFilePicker==='function'&&window.top===window){
const handle=await window.showSaveFilePicker({suggestedName:filename,types:[{description:'Heartbeat decisions',accept:{'application/json':['.json']}}]});
const file=await handle.createWritable();
try{await file.write(payload);await file.close();}catch(error){await file.abort();throw error;}
savedRecord=payload;downloadRecord=null;recordConfirmed=true;
}else{
const url=URL.createObjectURL(new Blob([payload],{type:'application/json'})),link=document.createElement('a');
link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
downloadRecord=payload;saving=false;updateSaveStatus();
saveStatus.textContent='Download requested. Keep the completed file and include it in the next rebuild. Download completion could not be verified.';return;
}
}catch(error){
saveStatus.textContent=(error?.name==='AbortError'?'Save canceled.':'Could not write the Heartbeat decision file.')+' Browser decisions were kept.';return;
}finally{saving=false;saveButton.removeAttribute('aria-disabled');}
updateSaveStatus();
});`}
function change(id,value,message,card,report=status){const before=state[id]||null;if(!store(id,value,report))return false;
undo={id,before,card};decisionRender(card,value?.kind==='reached-out',message,false,report);return true;}
function journalChange(bridge,target,action,value,on,message,card,report=status){
const previous=bridge.get(target),before=previous?.value??null;
if(!bridge.save(target,action,value,on,zone,previous?.id??null)){
report('This browser could not save that decision. Suggestions and saved decisions were not changed.');return false;}
undo={bridge,target,before,beforeZone:previous?.zone??null,after:bridge.get(target)?.id,card};
decisionRender(card,action==='reached_out',message+pendingMessage,false,report);return true;}
function transferChange(target,action,value,message,card,report){
return journalChange(transfer,target,action,value?JSON.stringify(value):null,value?.on??day(),message,card,report);}
function exclude(id,active,card,report){
return journalChange(exclusionStore,['reach-exclusion',id],active?'exclude':'restore',active?'1':null,day(),active?
'Excluded from reach-out suggestions.':'Restored eligibility for reach-out suggestions.',card,report);}
function text(tag,value,className){const el=document.createElement(tag);el.textContent=value;if(className)el.className=className;return el;}
function button(label,action,name=label){const el=text('button',label);el.type='button';el.setAttribute('aria-label',name);el.addEventListener('click',action);return el;}
const durations=[['week','1 week'],['month','1 month'],['quarter','3 months']];
function markReached(apply){const on=day();return apply('reached_out',{kind:'reached-out',on,until:snoozeUntil(on,'month')},
'Marked reached out. Suggestions are paused for one month.');}
function snoozeFor(apply,value,label){const on=day();return apply('snooze',{kind:'snoozed',on,until:snoozeUntil(on,value)},'Snoozed for '+label+'.');}
function cardDisclosure(kind,label,name,mark){
const details=text('details','','reach-out-menu reach-out-'+kind),summary=text('summary','','reach-out-icon');
details.name='reach-out-card-menu';
summary.title=label;summary.setAttribute('aria-label',name);
if(compact)summary.innerHTML=icons[mark==='Clock'?'clock':'more'];else summary.append(contactIcon(mark));
const content=text('div','','reach-out-menu-content');
details.append(summary,content);return {details,summary,content};}
function portrait(member){
const el=text('span',initials(member.name),compact?'ui-avatar ui-tone-'+avatarTone(member.name):'reach-out-portrait'),src=photos.get(member.photo);
if(!compact){
let hue=0;for(const char of member.name)hue=(hue*31+char.codePointAt(0))>>>0;
el.dataset.hue=String(hue%5);}
if(src){window.heartbeatPortrait?.mark(el,member.id);const img=document.createElement('img');img.alt='';img.hidden=true;
img.addEventListener('load',()=>{img.hidden=false;},{once:true});img.src=src;el.append(img);}
return el;}
function observedTime(value,label){const time=text('time',label);time.setAttribute('datetime',value);return time;}
function correspondence(member,latest,shared,household,group){
const label=text('p',household?member.name+': ':'','reach-out-date');
if(group){
 const lines=contactDateLines(latest&&{...latest,source:latest.platform},group,day());
 label.append(...lines.map(line=>text('span',line,'reach-out-contact-line')));
 return label;
}
if(!latest){
if(shared)label.append(text('span',sharedActivityLabel+': '),
observedTime(shared.day,formatDay(shared.day)),text('span',' via '+shared.source+(shared.nameMatched?' · matched by name':'')));
else label.append(text('span',noActivity));
return label;}
const sameDayUnknown=!!latest.at&&member.direct.some(other=>other.day===latest.day&&!other.at);
const hasTime=!!latest.at&&!sameDayUnknown, timeZone=data.timeZone||'UTC';
const date=hasTime?formatInstant(latest.at,timeZone,true):formatDay(latest.day);
label.append(observedTime(hasTime?latest.at:latest.day,date));
if(sameDayUnknown)label.append(text('span',' (time order unknown; timed observation: '),
observedTime(latest.at,formatInstant(latest.at,timeZone,true)),text('span',')'));
else if(!hasTime)label.append(text('span',' (day only)'));
label.append(text('span',' via '+latest.platform+(latest.nameMatched?' · matched by name':'')));
return label;}
function methodGroup(parent,label,methods,{shared=false,showLabel=true,workspaceIcons=compact}={}){
const group=text('div','','reach-out-method-links');
if(showLabel){const heading=text('strong',label);heading.title=label;parent.append(heading);}
parent.append(group);
if(!methods.length)group.append(text('small','No saved phone or email.'));
const destination=method=>decodeURIComponent(method.href.split(':')[1]);
const shortDestination=method=>{
const value=destination(method);
if(method.label!=='Email')return '\\u2026'+value.slice(-4);
const mailbox=value.split('@')[0],chars=Array.from(mailbox);
return chars.length<=8?mailbox:chars.slice(0,4).join('')+'\\u2026';};
for(const method of methods){
const alternatives=methods.filter(other=>other.label===method.label);
const detail=alternatives.length>1?destination(method):'';
const short=detail?shortDestination(method):'';
const visible=short&&alternatives.some(other=>other!==method&&shortDestination(other)===short)?detail:short;
const a=text('a','');a.href=method.href;
if(workspaceIcons){a.classList.add('ui-icon-button');a.innerHTML=icons[method.label==='Email'?'mail':method.label==='Text'?'msg':'phone'];}
else a.append(contactIcon(method.label));
if(visible)a.append(text('span',visible));
const name=method.label+' '+(shared?'(shared household method)':label)+(detail?' ('+detail+')':'');
a.setAttribute('aria-label',name+(visible&&!name.includes(visible)?' '+visible:''));
a.title=name;
if(!shared)a.dataset.reachOutMethod='';
group.append(a);}}
let effects=[];
function animate(el,frames,duration,clean){
const animation=el.animate(frames,{duration,easing:'ease-out'});
effects.push(animation);
const finish=()=>{effects=effects.filter(effect=>effect!==animation);clean?.();};
animation.finished.then(finish,finish);
}
function decisionRender(card,celebrate,message,restoring=false,report=status){
if(!panel){render();report(message+(helperManaged?'':' Use Save reach-outs in Connections to keep your choices.'));return;}
for(const effect of effects)effect.cancel();
panel.querySelectorAll('.reach-out-exiting,.reach-out-sparks').forEach(el=>el.remove());
if(report!==status){render();report(message);return;}
const old=[...list.children],before=new Map(old.map(el=>[el.dataset.reachOutId,el.getBoundingClientRect()]));
const oldBox=list.getBoundingClientRect(),acted=card&&old.find(el=>el.dataset.reachOutId===card);
const actedIndex=old.indexOf(acted);
render();
const current=[...list.children],keys=new Set(current.map(el=>el.dataset.reachOutId));
const replacement=current.find(el=>!before.has(el.dataset.reachOutId));
const target=(restoring&&current.find(el=>el.dataset.reachOutId===card))||replacement||current[actedIndex]||current.at(-1)||$('reach-out-heading');
target.focus({preventScroll:true});
target.scrollIntoView({block:'nearest',inline:'nearest'});
if(!motion.matches&&typeof list.animate==='function'){
const box=list.getBoundingClientRect();
for(const el of current){
const prior=before.get(el.dataset.reachOutId);
if(!prior){el.classList.add('reach-out-entering');
animate(el,[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],240,()=>el.classList.remove('reach-out-entering'));continue;}
const next=el.getBoundingClientRect(),x=prior.left-oldBox.left-next.left+box.left,y=prior.top-oldBox.top-next.top+box.top;
if(x||y)animate(el,[{transform:'translate('+x+'px,'+y+'px)'},{transform:'none'}],220);
}
if(acted&&(!keys.has(card)||celebrate)){
const prior=before.get(card),ghost=acted.cloneNode(true),panelBox=panel.getBoundingClientRect();
ghost.className='reach-out-exiting';ghost.inert=true;ghost.setAttribute('aria-hidden','true');delete ghost.dataset.reachOutId;
for(const menu of ghost.querySelectorAll('.reach-out-menu')){menu.open=false;menu.removeAttribute('name');}
for(const el of ghost.querySelectorAll('[data-reach-out-done],[data-reach-out-snooze],[data-reach-out-exclude],[data-reach-out-method],[data-reach-out-business]')){
for(const attr of [...el.attributes])if(attr.name.startsWith('data-reach-out-'))el.removeAttribute(attr.name);}
Object.assign(ghost.style,{top:(box.top-panelBox.top+prior.top-oldBox.top)+'px',left:(prior.left-oldBox.left+box.left-panelBox.left)+'px',
width:prior.width+'px',height:prior.height+'px'});
if(celebrate){const burst=text('span','*','reach-out-sparks');burst.textContent='\\u2726 \\u2713 \\u2726';ghost.append(burst);}
panel.append(ghost);
animate(ghost,[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-8px) scale(.98)'}],celebrate?380:180,()=>ghost.remove());}
const height=list.getBoundingClientRect().height;
if(oldBox.height!==height)animate(list,[{height:oldBox.height+'px'},{height:height+'px'}],240);
}
status((celebrate?'Nice work! ':'')+message+
(replacement&&acted?' Next suggestion: '+replacement.getAttribute('aria-label')+'.':'')+
(!current.length?' No eligible suggestions remain.':''));
}
function savedMethods(parent,methods){
const list=text('ul','','reach-out-saved-methods');
for(const method of methods){
if(method.label==='Text')continue;
const kind=method.label==='Email'?'Email':'Phone';
for(const saved of method.saved??[]){
const item=text('li',' '+kind+(saved.label?' ('+saved.label+')':'')+': '+saved.value);
item.prepend(contactIcon(method.label));list.append(item);}}
parent.append(list.children.length?list:text('p','No saved phone or email.'));}
let refreshConnectionActions=null;
function renderPersonActions(link,element,report){
refreshConnectionActions=null;
if(!link)return false;
const {member}=link;
const allowed=()=>exclusionsReadable&&visibleReachOutMembers(link.candidate,exclusions).includes(member);
const actions=text('div','','app-person-actions');
const id=reachOutExclusionId(member,data.storeBacked),excluded=()=>id&&excludedIds.has(id);
const apply=(action,value,message)=>{
load();readExclusions();readDecisionExclusions();
if(!readable||!allowed()||!decisionExclusionsReadable||excluded()){
report('That decision could not be saved. Check this person’s reach-out eligibility and saved decisions.');return false;}
return transfer?transferChange(['person',member.id],action,value,message,link.candidate.id,report):
change(member.legacyPersonId??link.candidate.id,value,message,link.candidate.id,report);};
const done=button('Mark reached out',()=>markReached(apply),'Mark reached out to '+member.name);
done.className='ui-button';done.insertAdjacentHTML('afterbegin',icons.check);
const snooze=document.createElement('details'),summary=text('summary','','ui-icon-button');
summary.innerHTML=icons.clock;
summary.title='Snooze';summary.setAttribute('aria-label','Snooze '+member.name);snooze.append(summary);
const methods=text('div','','connection-methods');
const tools=text('div','','app-person-tools');
actions.append(methods,tools,done);
for(const [value,label] of durations){
const option=button(label,()=>{
if(snoozeFor(apply,value,label)){
snooze.open=false;summary.focus();}},'Snooze '+member.name+' for '+label);
option.className='ui-button ui-ghost';snooze.append(option);}
tools.append(snooze);
const toggle=id&&exclusionStore?button('',()=>{
readExclusions();readDecisionExclusions();
if(!allowed()||!decisionExclusionsReadable){
report('That decision could not be saved. Check this person’s reach-out eligibility and saved decisions.');return;}
exclude(id,!excluded(),link.candidate.id,report);
}):null;
const more=toggle?document.createElement('details'):null;
if(more){
const trigger=text('summary','','ui-icon-button');trigger.innerHTML=icons.more;
trigger.title='More actions';trigger.setAttribute('aria-label','More actions for '+member.name);
toggle.className='ui-button ui-ghost';more.append(trigger,toggle);tools.append(more);
}
refreshConnectionActions=()=>{
const available=allowed()&&decisionExclusionsReadable,active=excluded();
methods.replaceChildren();
const safe=available&&!active?safeReachOutMethods(member.methods,blockedMethods):[];
if(safe.length)methodGroup(methods,member.name,safe,{showLabel:false,workspaceIcons:true});
done.hidden=snooze.hidden=!available||!readable||!!active;
if(toggle){
toggle.hidden=!available;toggle.textContent=active?'Restore':'Exclude';
toggle.setAttribute('aria-label',active?'Restore '+member.name+' to reach-out suggestions':'Exclude '+member.name+' from reach-out suggestions');
if(more)more.hidden=!available;}
};
refreshConnectionActions();if(!panel&&readError)report(readError);element.append(actions);return true;
}
window.heartbeatRenderConnectionActions=(member,element,report)=>{
const link=byConnection.get(member?.connectionId);
renderPersonActions(link?.member===member?link:null,element,report);
};
window.heartbeatRenderWorkspaceActions=(item,element,report)=>
renderPersonActions(byPerson.get(data.storeBacked?item.id:item.key),element,report);
function detailsFor(row){
const details=text('details','','reach-out-details'),summary=text('summary','Details');
summary.setAttribute('aria-label','Details for '+row.label);details.append(summary);
for(const member of row.members){
details.append(text('strong',member.name));savedMethods(details,member.methods);
if(member.connectionId){const link=text('a','View in Connections');
link.href=(compact?'connections.html':'')+'#connection='+encodeURIComponent(member.connectionId);link.dataset.reachOutConnection='';details.append(link);}
if(member.tags.length)details.append(text('p','Saved tags: '+member.tags.join(', ')+'.'));
}
if(row.household?.methods.length){
details.append(text('strong','Shared household methods'));savedMethods(details,row.household.methods);}
return details;}
function businessButton(row,member){
const fallback=member.businessTag;
const tags=[...new Set((fallback===member.filters[0]?.tag?member.filters:member.filters.slice(1)).map(f=>f.tag))].filter(tag=>tagCounts.get(tag)===1);
const getChoice=()=>fallback?
preferences.directoryChoice(fallback,member.filters.find(filter=>filter.tag===fallback)?.business):
window.heartbeatChartBusiness?.(tags);
const choice=getChoice();
if(!choice||choice.locked)return null;
const label=choice.active?'Not a business':'Mark as business';
const action=button(label,()=>{
const current=getChoice();
const restore=current&&current.active===choice.active&&current.change(!choice.active);
if(!restore){status('This browser could not save that business choice. Suggestions and saved decisions were not changed.');return;}
undo={restoreBusiness:restore,card:row.id};readExclusions();
decisionRender(row.id,false,member.name+(choice.active?' marked not a business.':' marked as business.')+pendingMessage);
},label+': '+member.name);
if(row.members.length>1)action.textContent=label+': '+member.name;
action.dataset.reachOutBusiness='';return action;}
let excludedIds=new Set(),blockedMethods=new Set(),decisionExclusionsReadable=true;
const cardScopes=new Map();
let untrackedPeople=new Set();
function readDecisionExclusions(){
let heads=[];
decisionExclusionsReadable=true;
try{heads=(exclusionStore?.all(true)??[]).filter(op=>op.target[0]==='reach-exclusion'&&op.value==='1');
const tracking=new Set(readTrackingChoices(data.trackingScope,data.trackingUpgrades).flatMap(choice=>choice.members));
untrackedPeople=new Set(people.filter(member=>member.trackingKeys?.some(key=>tracking.has(key))).map(member=>member.id));}
catch(e){decisionExclusionsReadable=false;status('This browser could not read saved exclusions. Reach-out suggestions are unavailable until they can be read.');}
excludedIds=new Set(heads.map(op=>op.target[1]));
blockedMethods=reachOutBlockedMethods(data,excludedIds);
return heads;}
function render(){
const exclusionHeads=readDecisionExclusions(),excluded=excludedIds,reachReadable=exclusionsReadable&&decisionExclusionsReadable;
if(!panel){refreshConnectionActions?.();return;}
const viewedAt=new Date(),today=day(zone,viewedAt),utcToday=data.timeZone?undefined:day('UTC',viewedAt),
byHousehold=new Map(data.candidates.filter(c=>c.household).map(c=>[c.household.id,c]));
const active=(transfer?transfer.all():[]).filter(op=>['person','household'].includes(op.target[0])&&op.value!==null)
.map(op=>({target:op.target,zone:op.zone,state:JSON.parse(op.value)}));
const current=target=>target[0]==='person'||JSON.stringify(byHousehold.get(target[1])?.household.membership)===JSON.stringify(target[2]);
const paused=new Set([...untrackedPeople,...active.filter(op=>current(op.target)&&op.state.until>(op.zone&&op.zone!==zone?day(op.zone):today))
.flatMap(op=>op.target[0]==='person'?[op.target[1]]:op.target[3])]);
const expanded=!compact&&location.hash==='#reach-out-heading';
const queue=reachReadable?reachOutQueue(data,state,today,exclusions,{paused,excluded,viewedAt:viewedAt.getTime(),
...(compact||expanded?{limit:Infinity}:{})}):[];
const rows=compact?queue.slice(0,3):queue;list.replaceChildren();
if(seeAll){
  const moveFocus=!queue.length&&document.activeElement===seeAll;
  seeAll.textContent='See all'+(queue.length>3?' '+queue.length:'');
  seeAll.hidden=!queue.length;
  if(moveFocus)$('reach-out-heading').focus();
}
for(const row of rows){const li=document.createElement('li');li.className='reach-out-item';li.dataset.reachOutId=row.id;li.tabIndex=-1;
const household=row.members.length>1;
if(compact&&household)li.classList.add('home-reach-household');
li.setAttribute('aria-label',row.label);
const heading=text('div','','reach-out-card-heading'),portraits=text('div','','reach-out-portraits'),title=text('div','','reach-out-card-title');
portraits.setAttribute('aria-hidden','true');portraits.append(...row.members.slice(0,2).map(portrait));
const memberNames=row.members.map(member=>member.name).join(' & ');
const name=household?(row.label===memberNames?'Household':row.label):row.members[0].name;
const cardName=text('h3',name);cardName.title=name;title.append(cardName);
if(compact){
  const open=button(name,event=>{
    if(!household&&window.heartbeatOpenWorkspacePerson?.(row.members[0].id,open))return;
    event.stopPropagation();
    const details=li.querySelector('.reach-out-more');details.open=true;details.querySelector('summary').focus();
  },'Details for '+row.label);
  open.title=row.label;open.className='ui-ellipsis';cardName.replaceChildren(open);
  portraits.className=household?'ui-couple':'home-reach-portrait';
}
heading.append(portraits,title);li.append(heading);
const evidence=document.createElement('details');evidence.className='reach-out-evidence';
const datesToggle=text('summary','Contact dates');
datesToggle.setAttribute('aria-label','Contact dates and why for '+row.label);
evidence.append(datesToggle,...row.category==='regular'?[text('p','It has been longer than usual in the saved history.')]:[]);
const direct=[],groups=[];
const qualified=[];
for(const member of row.members){
const {latest,shared,group}=reachOutActivity(member,data,today,utcToday,viewedAt.getTime());
if(latest)direct.push(latest);else if(shared)groups.push(shared);
if(group)qualified.push({latest,group,day:latest?.day>group.day?latest.day:group.day});
evidence.append(correspondence(member,latest,shared,household,group));}
const latest=direct.sort((a,b)=>b.day.localeCompare(a.day)||Number(!!b.at)-Number(!!a.at)||
(a.at&&b.at?Date.parse(b.at)-Date.parse(a.at):0))[0];
const shared=groups.sort((a,b)=>b.day.localeCompare(a.day))[0];
const datedGroup=qualified.sort((a,b)=>b.day.localeCompare(a.day))[0];
const reason=latest?(latest.utcFallback?'Last contact age unknown':reachOutAge(latest.day,today)
.replace('Last contacted',household?'Last one-to-one contact':'Last contacted'))+' via '+latest.platform:
shared?reachOutAge(shared.day,today).replace('Last contacted',sharedActivityLabel)+' via '+shared.source:noActivity;
if(datedGroup&&(!latest||datedGroup.day>=latest.day)){
 const {latest:direct,group}=datedGroup;
 for(const line of contactDateLines(direct&&{...direct,source:direct.platform},group,today)){
  const age=text('span',line,'reach-out-age reach-out-shared-date');age.title=line;title.append(age);}
}else{
 const age=text('span',compact?reason.replace(/^Last (?:contacted|one-to-one contact) /,'').replace(' via ',' · '):reason,'reach-out-age');
 age.title=reason;title.append(age);}
if(data.unavailableSources?.length)evidence.append(text('p','Not loaded: '+data.unavailableSources.join(', ')+'.'));
if(transfer&&row.review)for(const member of row.members)evidence.append(text('p',member.name+': '+row.review[member.id]+
'; desired interval '+(member.desiredMonths==null?'unset':member.desiredMonths+' months')+'.'));
const methods=text('div','','reach-out-methods'),hasMethods=row.members.some(member=>member.methods.length)||row.household?.methods.length;
if(household||hasMethods){
const addMethods=(label,items,options)=>{
const line=text('div','','reach-out-method-row');methods.append(line);
methodGroup(line,label,items,options);};
for(const member of row.members)addMethods(member.name,member.methods,{showLabel:household});
if(row.household?.methods.length)addMethods('Shared household methods',row.household.methods,{shared:true});}
if(!hasMethods){const link=text('a','Review in People','reach-out-people');link.href='people.html';
methods.append(link);}
const previousScope=cardScopes.get(row.id);
let selected=previousScope?row.members.filter(member=>previousScope.has(member.id)):row.members;
const selectMembers=members=>{selected=members;cardScopes.set(row.id,new Set(members.map(member=>member.id)));updateScope();};
const apply=(action,value,message)=>{
if(!selected.length)return;
const scope=cardScopes.get(row.id);
cardScopes.delete(row.id);
const saved=transfer?transferChange(row.household?
['household',row.household.id,row.household.membership,selected.map(member=>member.id).sort()]:['person',row.members[0].id],action,value,message,row.id):
change(selected.length<row.members.length?selected[0].legacyPersonId:row.id,value,message,row.id);
if(!saved&&scope)cardScopes.set(row.id,scope);};
const done=button('',()=>markReached(apply));
done.dataset.reachOutDone='';
const doneLabel=text('span','');
if(compact){done.className='ui-button';done.innerHTML=icons.check;}else done.append(contactIcon('Check'));
done.append(doneLabel);
const snooze=cardDisclosure('snooze','Snooze','Snooze '+row.label,'Clock');
const pauseButtons=durations.map(([value,label])=>{
const later=button(label,()=>snoozeFor(apply,value,label));
later.dataset.reachOutSnooze=value;snooze.content.append(later);return later;});
const more=cardDisclosure('more','More','More options for '+row.label,'More');
const updateScope=()=>{
const all=selected.length===row.members.length,label=all?row.label:selected.map(member=>member.name).join(' & ');
done.setAttribute('aria-label','Mark reached out to '+(label||'selected people'));
doneLabel.textContent=compact&&household&&all
  ? (selected.length===2?'Mark both reached out':'Mark all reached out')
  : (compact?'Mark reached out':'Reached out')+(all?'':' ('+selected.length+')');
if(compact&&household)done.title=done.getAttribute('aria-label');
done.disabled=!selected.length;
snooze.summary.setAttribute('aria-label','Snooze '+(label||'selected people'));
if(compact&&household)snooze.summary.title=snooze.summary.getAttribute('aria-label');
for(const [i,later] of pauseButtons.entries()){
later.disabled=done.disabled;
later.setAttribute('aria-label','Snooze '+(label||'selected people')+' for '+durations[i][1]);}};
if(household||row.household&&!selected.length){
const scope=document.createElement('fieldset');scope.append(text('legend','Who to mark or snooze'));
if(transfer&&row.household){
const inputs=row.members.map(member=>{
const label=text('label',' '+member.name),input=document.createElement('input');input.type='checkbox';input.checked=selected.includes(member);
label.prepend(input);scope.append(label);
input.addEventListener('change',()=>selectMembers(row.members.filter((_,i)=>inputs[i].checked)));return input;});}
else{
const select=text('select',''),all=text('option','Everyone');all.value='';select.append(all);
select.setAttribute('aria-label','Who to mark or snooze');
for(const member of row.members.filter(member=>member.legacyPersonId)){
const option=text('option',member.name);option.value=member.id;select.append(option);}
if(!selected.length)select.selectedIndex=-1;
else if(selected.length===1)select.value=selected[0].id;
select.addEventListener('change',()=>selectMembers(select.value?row.members.filter(member=>member.id===select.value):row.members));
scope.append(select);}
more.content.append(scope);}
updateScope();
for(const member of row.members){
const business=businessButton(row,member);if(business)more.content.append(business);
const id=reachOutExclusionId(member,data.storeBacked);if(!exclusionStore||!id)continue;
const remove=button(row.members.length>1?'Exclude '+member.name:'Exclude',
()=>exclude(id,true,row.id),row.members.length>1?'Exclude '+member.name+' from reach-out':'Exclude from reach-out: '+member.name);
remove.dataset.reachOutExclude=id;more.content.append(remove);}
more.content.append(evidence,detailsFor(row));
if(compact){
const tools=text('div','','home-reach-tools');
if(household)li.append(methods);else tools.append(methods);
tools.append(snooze.details,more.details);
li.append(tools,done);
}else{
const controls=text('div','','reach-out-controls');controls.append(done,snooze.details,more.details);
li.append(methods,controls);}
list.append(li);}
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
(decision.kind==='snoozed'?'Snoozed':'You marked reached out on '+formatDay(decision.on))+'; pause until '+formatDay(decision.until)+
(op.zone?' ('+op.zone+')':' (original time zone unknown)')+'. '));
const clear=button('Return to queue',()=>transferChange(target,'return',null,'Decision removed. Suggestions still follow the saved evidence.'));
clear.setAttribute('aria-label','Return '+label+' to queue');li.append(clear);decisions.append(li);}
}else for(const candidate of legacyTargets){const decision=state[candidate.id],members=exclusionsReadable?visibleReachOutMembers(candidate,exclusions):[];if(!decision||!members.length)continue;
const label=candidate.label&&members.length===candidate.members.length?candidate.label:members.map(member=>member.name).join(' & ');
const li=document.createElement('li');li.append(text('span',label+': '+(decision.kind==='snoozed'?'Snoozed':'You marked reached out on '+formatDay(decision.on))+
'; '+(decision.until>today?'returns ':'pause ended ')+formatDay(decision.until)+'. '));
const clear=button('Return to queue',()=>change(candidate.id,null,'Decision removed. Suggestions still follow the saved evidence.'));
clear.setAttribute('aria-label','Undo decision for '+label);li.append(clear);decisions.append(li);}
$('reach-out-decisions-label').textContent='Snoozed & reached out ('+decisions.children.length+')';
if(saveButton)updateSaveStatus();
refreshConnectionActions?.();}
function closeOtherMenu(event){
const open=list.querySelector('.reach-out-menu[open]');
if(open&&!open.contains(event.target))open.open=false;}
if(panel){
document.addEventListener('click',closeOtherMenu);
document.addEventListener('focusin',closeOtherMenu);
list.addEventListener('keydown',event=>{
const open=event.target.closest('.reach-out-menu[open]');
if(event.key==='Escape'&&open){
event.stopPropagation();open.open=false;open.querySelector('summary').focus();}});
$('reach-out-undo').addEventListener('click',()=>{if(!undo)return;const previous=undo;
if(previous.restoreBusiness){
if(!previous.restoreBusiness()){status('This browser could not save Undo. The business choice was not changed.');return;}
readExclusions();
}else{
if(previous.bridge?!previous.after||!previous.bridge.save(previous.target,'undo',previous.before,day(),previous.before?previous.beforeZone:null,previous.after):!store(previous.id,previous.before)){
if(previous.bridge)status('This browser could not save Undo. The decision was not changed.');return;}}
undo=null;decisionRender(previous.card,false,'Undone. Original source evidence is unchanged.'+
(previous.bridge||previous.restoreBusiness&&data.storeBacked?pendingMessage:''),true);});
}
function refresh(){readError='';load();readExclusions();render();}
refresh();
document.addEventListener('heartbeat-chart-identities',()=>{if(readExclusions())render();});
window.addEventListener('storage',event=>{if(transfer||event.key===null||event.key.startsWith(data.namespace)||event.key.startsWith('heartbeat.decisionOps.v2:'))refresh();
else if(event.key==='heartbeat.chartEdits.v1'&&readExclusions())render();});
window.addEventListener('focus',refresh);
if(panel&&!compact)window.addEventListener('hashchange',render);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
})();`;

const REACH_OUT_SCRIPT = reachOutScript(false), STORE_REACH_OUT_SCRIPT = reachOutScript(true);

const HOME_REACH_STYLE = `
.home-reach{margin-bottom:0;padding:0;overflow-wrap:anywhere}
.home-reach .reach-out-heading{justify-content:flex-start;flex-wrap:wrap;gap:var(--space-2);min-height:0;margin-bottom:var(--space-3)}
.home-reach .reach-out-caption{margin:0}.home-reach .reach-out-heading a{margin-inline-start:auto;white-space:nowrap}
.home-reach .reach-out-heading-actions:not(:has(button:not([hidden]))){display:none}
.home-reach .reach-out-list{grid-template-columns:repeat(3,minmax(0,1fr));align-items:stretch}
.home-reach .reach-out-item,.home-reach .reach-out-exiting{display:flex;flex-direction:column;gap:var(--space-3);min-height:192px}
.home-reach .reach-out-card-heading{gap:var(--space-3)}.home-reach-portrait .ui-avatar{--avatar-size:44px}
.home-reach .reach-out-card-title{flex:1}.home-reach .reach-out-card-title h3{font-size:var(--text-body)}
.home-reach .reach-out-card-title button{display:block;width:100%;padding:0;background:transparent;border:0;min-height:20px;
font-weight:700;color:var(--text);font-size:inherit;text-align:left;line-height:1.3}
.home-reach .reach-out-card-title button:hover{text-decoration:underline}
.home-reach .reach-out-age{white-space:normal;color:var(--muted)}
.home-reach .reach-out-decisions,.home-reach p:empty{display:none}
.home-reach .reach-out-method-links a{width:var(--icon-button);min-height:var(--icon-button);padding:0}
.home-reach .reach-out-method-links a:has(span){width:auto;padding-inline:6px}
.home-reach .reach-out-method-links a span{overflow-wrap:anywhere}
.home-reach-tools{display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--space-1)}
.home-reach-tools>.reach-out-methods{flex:1 1 min(44%,var(--icon-button));min-width:0}
.home-reach-tools>.reach-out-menu{flex:none}
.home-reach-household .reach-out-method-row strong{white-space:normal}
.home-reach-household .reach-out-method-row strong+.reach-out-method-links{max-width:55%}
.home-reach-household .home-reach-tools{justify-content:flex-end;border-top:1px solid var(--line-soft);padding-top:var(--space-2)}
.home-reach .reach-out-item>[data-reach-out-done]{margin-top:auto;justify-content:center;min-height:var(--control);
width:100%;padding:0 var(--space-1);color:var(--accent);background:var(--accent-soft);border-color:var(--accent-line);
font-size:var(--text-small);border-radius:var(--radius-button)}
.home-reach .reach-out-item>[data-reach-out-done]:not(:disabled):hover{color:var(--accent);background:var(--sunken)}
.home-reach .reach-out-item>[data-reach-out-done]>span{display:flex}
@media(max-width:899px){
.home-reach{margin-top:var(--space-card)}
.home-reach .reach-out-list{grid-template-columns:minmax(0,1fr)}
.home-reach .reach-out-item{min-height:0}
.home-reach .reach-out-card-title button{min-height:var(--control)}
.home-reach .reach-out-heading{margin-bottom:var(--space-1)}
.home-reach .reach-out-heading a{display:inline-flex;align-items:center;min-height:var(--control)}
}
`;

const REACH_OUT_STYLE = `.reach-out-panel{--reach-surface:var(--surface);--reach-line:var(--line);--reach-muted:var(--muted);
--reach-accent:var(--accent);--reach-soft:var(--accent-soft);--reach-target:var(--icon-button);--reach-button:var(--control);
position:relative;margin-bottom:var(--space-section);overflow-wrap:anywhere}
.reach-out-heading{display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:44px}
.reach-out-heading h2{margin:0;font-size:16px}
.reach-out-heading-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px}
.reach-out-caption{margin:4px 0 12px;color:var(--reach-muted)}
.reach-out-list{display:grid;align-content:start;align-items:start;gap:var(--space-grid);margin:0;padding:0;list-style:none;
grid-template-columns:repeat(auto-fill,minmax(min(100%,max(14rem,calc((100% - 2 * var(--space-grid)) / 3))),1fr))}
.reach-out-item,.reach-out-exiting{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0;padding:var(--space-card);
border:1px solid var(--reach-line);border-radius:var(--radius-panel);background:var(--reach-surface);color:var(--text);
box-shadow:var(--shadow-card)}
.reach-out-item{position:relative}
.reach-out-item:has(.reach-out-menu[open]){z-index:2}
.reach-out-exiting{position:absolute;pointer-events:none;overflow:hidden;z-index:1}
.reach-out-sparks{position:absolute;inset:36% 0 auto;text-align:center;color:#244634;font-size:2rem;font-weight:800;
text-shadow:0 0 12px #fffdf9;animation:reach-out-pop 370ms ease-out both}
@keyframes reach-out-pop{from{opacity:0;transform:scale(.55)}35%{opacity:1;transform:scale(1.18)}to{opacity:0;transform:translateY(-20px) scale(1)}}
@media(prefers-reduced-motion:reduce){.reach-out-sparks{animation:none}}
.reach-out-card-heading{display:flex;gap:12px;align-items:center}.reach-out-card-title{flex:1;min-width:0}
.reach-out-card-title h3{font-size:14px;font-weight:600}
.reach-out-portraits{display:flex;flex:none}.reach-out-portrait{position:relative;display:grid;place-items:center;
width:40px;height:40px;border:2px solid var(--reach-surface);border-radius:50%;background:#5a7997;color:#fff;font-size:15px;font-weight:700;overflow:hidden}
.reach-out-portrait[data-hue="1"]{background:#607d64}.reach-out-portrait[data-hue="2"]{background:#8b6b96}
.reach-out-portrait[data-hue="3"]{background:#4c7f81}.reach-out-portrait[data-hue="4"]{background:#6074ae}
.reach-out-portrait+.reach-out-portrait{margin-inline-start:-5px}
.reach-out-portrait img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.reach-out-card-title h3,.reach-out-age,.reach-out-method-row strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.reach-out-age{display:block;margin-top:2px;font-size:12.5px;color:var(--reach-muted);line-height:1.3}
.reach-out-age.reach-out-shared-date{white-space:normal;overflow-wrap:anywhere}
.reach-out-contact-line{display:block;overflow-wrap:anywhere}
.reach-out-panel :is(button,summary,select,.reach-out-people){min-height:var(--reach-button)}
.reach-out-panel :is(button,.reach-out-people,.reach-out-method-links a,.reach-out-icon){
padding:4px 8px;border:1px solid var(--reach-line);border-radius:10px;background:var(--reach-surface);font-size:13px;
transition:background-color 120ms}
.reach-out-panel :is(summary,.reach-out-menu-content label){cursor:pointer}
.reach-out-panel :is(button:not(:disabled),summary,.reach-out-people,.reach-out-method-links a,.reach-out-menu-content label):hover{background:#f4efe6}
.reach-out-panel :is(button:not(:disabled),summary,.reach-out-people,.reach-out-method-links a):active,
.reach-out-panel .reach-out-menu[open]>.reach-out-icon{background:var(--reach-soft)}
.reach-out-panel :focus-visible{outline:2px solid var(--reach-accent);outline-offset:2px}
.reach-out-item details,.reach-out-exiting details{min-width:0;margin:0}
.reach-out-item details p{margin:6px 0}
.reach-out-heading-actions button,.reach-out-people,.reach-out-controls>button,.reach-out-snooze button{white-space:nowrap}
.reach-out-people{display:inline-flex;align-items:center;text-decoration:none;color:var(--reach-accent)}
.reach-out-controls{display:flex;align-items:center;gap:6px;border-top:1px solid #f1ebe1;padding-top:6px}
.reach-out-panel [data-reach-out-done]{display:inline-flex;align-items:center;gap:6px;margin-inline-end:auto;
color:var(--reach-accent);border-color:#cfe0d6;font-weight:600;text-align:start}
.reach-out-panel [data-reach-out-done]:disabled{opacity:.55}
.reach-out-panel summary.reach-out-icon{display:grid;place-items:center;min-width:var(--reach-target);
min-height:var(--reach-target);padding:0;list-style:none;color:#3b4644}
.reach-out-action-icon{flex:none}
.reach-out-icon::-webkit-details-marker{display:none}
.reach-out-menu:not([open])>.reach-out-menu-content{display:none}
.reach-out-menu-content{position:absolute;inset-block-start:calc(100% - 4px);inset-inline:8px;display:grid;gap:4px;max-height:min(55vh,24rem);
overflow:auto;padding:8px;border:1px solid var(--reach-line);border-radius:12px;background:var(--reach-surface);box-shadow:0 6px 16px #39352824;font-size:13px}
.reach-out-snooze .reach-out-menu-content{inset-inline-start:auto;display:flex;flex-wrap:wrap}
.reach-out-menu-content>button{text-align:start}
.reach-out-menu-content summary,.reach-out-decisions>summary{align-content:center;color:#3b4644}
.reach-out-menu-content fieldset{min-width:0;margin:0;padding:4px 8px;border:1px solid var(--reach-line);border-radius:12px}
.reach-out-menu-content fieldset label{display:flex;align-items:center;gap:6px;min-height:var(--reach-button)}
.reach-out-menu-content input[type=checkbox]{flex:none;width:20px;min-height:20px;margin:0}
.reach-out-menu-content select{max-width:100%;padding:4px;border-radius:12px}
.reach-out-methods{display:grid;justify-items:start;gap:4px;min-width:0}
.reach-out-method-row{display:flex;align-items:center;gap:6px;width:100%;min-width:0}
.reach-out-method-row strong{flex:1 1 5rem;min-width:0;color:#3b4644;font-size:13px;font-weight:600}
.reach-out-method-links{display:flex;align-items:center;flex-wrap:wrap;gap:4px;min-width:0}
.reach-out-method-row strong+.reach-out-method-links{flex:0 1 auto;justify-content:flex-end}
.reach-out-panel .reach-out-method-links a{display:inline-flex;align-items:center;justify-content:center;gap:4px;padding-inline:6px;
min-width:var(--reach-target);min-height:var(--reach-target);max-width:100%;color:#3b4644;font-size:11px;font-weight:600;text-decoration:none}
${CONTACT_METHOD_STYLE}
.reach-out-panel .contact-method-icon{color:inherit}
.contact-method-icon+span{min-width:0}
.reach-out-details strong{display:block;margin-top:6px}
.reach-out-details [data-reach-out-connection]{display:inline-flex;align-items:center;min-height:44px}
.reach-out-saved-methods{margin:4px 0;padding-inline-start:20px;overflow-wrap:anywhere}
.reach-out-decisions,.reach-out-help{margin:4px 0 0}.reach-out-decisions ul{padding-left:18px}.reach-out-decisions li{margin:8px 0}
#reach-out-status,#reach-out-save-status{font-size:var(--text-small);margin:8px 0}
#reach-out-status:empty,#reach-out-save-status:empty{margin:0}#reach-out-empty{margin:8px 0}
@media(width < 900px){.reach-out-panel{padding:12px}
.reach-out-list{grid-template-columns:minmax(0,1fr)}
.reach-out-item,.reach-out-exiting{padding:12px}}
@media(max-width:360px){
body[data-workspace-page="connections"]>main{padding-inline:8px}
.reach-out-panel,.reach-out-item,.reach-out-exiting{padding:8px}}
@media(prefers-reduced-motion:reduce){.reach-out-panel *{transition:none}}`;

export { reachOutPanel, reachOutAbout, REACH_OUT_SCRIPT, STORE_REACH_OUT_SCRIPT, REACH_OUT_STYLE, HOME_REACH_STYLE };
