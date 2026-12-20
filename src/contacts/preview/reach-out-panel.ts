import { jsonForHtml } from '../core/lib.ts';
import { initials } from '../model/connection-identity.ts';
import { LEGACY_REACH_RETURNED, TRANSFER_BYTES, TRANSFER_ROWS } from '../model/decision-keys.ts';
import { contactMethodIcon, CONTACT_METHOD_STYLE } from './contact-method-icon.ts';
import { reachOutQueue, latestReachOut, reachOutActivity, reachOutExclusionId, reachOutMethodKey, safeReachOutMethods, reachOutBlockedMethods, visibleReachOutMembers,
  isReachOutDay, isReachOutInstant, isReachOutDecision, reachOutAge, snoozeUntil } from './reach-out.ts';
import type { ReachOutData, ReachOutDisplay } from './reach-out.ts';
import { formatDay, formatInstant } from './source-freshness.ts';
import { SHARED_ACTIVITY_LABEL } from './triage-activity.ts';
import { avatarTone, icon, uiIcons } from './workspace-ui.ts';

function reachOutPanel(data: ReachOutData, display: ReachOutDisplay = {}, compact = false): string {
  return `<section class="${compact ? 'home-reach home-section' : 'panel'} reach-out-panel" aria-labelledby="reach-out-heading">
<div class="reach-out-heading"><h2 id="reach-out-heading" tabindex="-1">Reach out</h2>${compact ?
    '<span class="muted reach-out-caption">It has been a while</span><a href="connections.html#reach-out-heading" id="home-reach-all">See all</a>' : ''
}<button type="button" id="reach-out-undo" hidden>Undo</button></div>
${compact ? '' : '<p class="muted reach-out-caption">A few people you might like to contact.</p>'}
<ul id="reach-out-list" class="reach-out-list"></ul>
<p id="reach-out-empty" class="ui-empty" hidden>${compact ? `${icon('users')}People to reach out to will appear here.` :
    'No eligible reach-out suggestions in this saved directory.'}</p>
<p id="reach-out-status" role="status" aria-live="polite"></p>
<button type="button" id="reach-out-save" aria-describedby="reach-out-save-status" hidden>Save reach-outs</button>
<p id="reach-out-save-status" class="muted" role="status"></p>
<details class="reach-out-decisions"><summary id="reach-out-decisions-label">Snoozed &amp; reached out</summary><ul id="reach-out-decisions"></ul></details>
<details class="reach-out-decisions"><summary id="reach-out-excluded-label">Excluded people</summary>
<p class="muted">Exclusions don't expire. Restore someone to make them eligible again without changing their Snoozes or contact history.</p>
<ul id="reach-out-excluded"></ul></details>
<noscript><p>Enable JavaScript to see the queue and save local decisions. <a href="people.html">People</a> remains available; no action is recorded.</p></noscript>
<script id="reach-out-data" type="application/json">${jsonForHtml({ ...data, ...display })}</script></section>`;
}

function reachOutAbout(storeBacked = false): string {
  return `<h3>Reach-out suggestions</h3>
<p>Suggestions use saved one-to-one activity, friendship tags or a saved way to get in touch. Missing history may include more recent contact. Contact with one household member isn't contact with everyone.</p>
<p>Mark reached out pauses the suggestion for one month. Neither it nor Snooze changes contact history or sends a message.
${storeBacked ? 'Export and import decisions locally, then rebuild to keep them.' :
    'Use Save reach-outs and include the decision file in your next rebuild to keep these choices.'}</p>`;
}

const reachOutScript = (storeBacked: boolean) => `(()=>{
const source=document.getElementById('reach-out-data');if(!source)return;
const data=JSON.parse(source.textContent),$=id=>document.getElementById(id);
const transfer=window.heartbeatDecisions,preferences=window.heartbeatChartPreferences;
const exclusionStore=transfer||window.heartbeatReachExclusions;
const pendingMessage=transfer||$('decision-transfer-export')?' Pending SQLite acknowledgement.':' Saved in this browser only.';
const panel=source.closest('.reach-out-panel');
const isReachOutDay=${isReachOutDay.toString()},isReachOutInstant=${isReachOutInstant.toString()},isReachOutDecision=${isReachOutDecision.toString()};
const reachOutAge=${reachOutAge.toString()};
const initials=${initials.toString()},contactMethodIcon=${contactMethodIcon.toString()};
const icons=${JSON.stringify(uiIcons)},avatarTone=${avatarTone.toString()};
const sharedActivityLabel=${JSON.stringify(SHARED_ACTIVITY_LABEL)},noActivity='No messages found in loaded data';
const latestReachOut=${latestReachOut.toString()},formatInstant=${formatInstant.toString()},formatDay=${formatDay.toString()};
const reachOutActivity=${reachOutActivity.toString()};
const reachOutMethodKey=${reachOutMethodKey.toString()},safeReachOutMethods=${safeReachOutMethods.toString()};
const reachOutExclusionId=${reachOutExclusionId.toString()};
const reachOutBlockedMethods=${reachOutBlockedMethods.toString()};
const visibleReachOutMembers=${visibleReachOutMembers.toString()},reachOutQueue=${reachOutQueue.toString()},snoozeUntil=${snoozeUntil.toString()};
const zone=data.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone;
const day=(inZone=zone,date=new Date())=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:inZone,year:'numeric',month:'2-digit',day:'2-digit'})
.formatToParts(date).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;};
let state=Object.create(null),exclusions={},exclusionsReadable=true,signature='',undo=null,readable=true,saving=false;
const embedded=data.savedDecisions||{};
const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
const list=$('reach-out-list'),saveButton=$('reach-out-save'),saveStatus=$('reach-out-save-status');
const compact=panel.classList.contains('home-reach'),seeAll=$('home-reach-all');
const returned=${JSON.stringify(LEGACY_REACH_RETURNED)};
${storeBacked ? '' : 'let savedRecord=JSON.stringify(record(embedded)),recordConfirmed=!!data.savedDecisions;'}
function status(message){$('reach-out-status').textContent=message;}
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
if(data.storeBacked&&!transfer){$('reach-out-status').textContent='Browser decision transfer is unavailable; no decisions can be saved.';return;}
const tagCounts=new Map();
for(const member of people)for(const tag of new Set(member.filters.map(f=>f.tag)))
tagCounts.set(tag,(tagCounts.get(tag)||0)+1);
const photos=new Map(people.some(member=>member.photo)&&$('connections-data')?JSON.parse($('connections-data').textContent).photos:[]);
${storeBacked ? 'const legacyTargets=[];function load(){}' : `const legacyTargets=data.candidates.flatMap(candidate=>[candidate,...candidate.members.filter(member=>member.legacyPersonId)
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
${storeBacked ? `function updateSaveStatus(){
const {saved,pending,readable}=transfer.reachOutSaveState();
saveButton.hidden=!pending;
saveStatus.textContent=!readable?'Browser decision storage could not be read.':
pending?'Saved in this browser. Export, import and rebuild to save to Heartbeat.':
saved?'Saved to Heartbeat (SQLite).':'';}
saveButton.addEventListener('click',()=>{saveStatus.textContent=transfer.exportDecisions();});` : `
function record(decisions){return {schemaVersion:1,scope:data.recordScope,
decisions:Object.fromEntries(Object.entries(decisions).sort(([a],[b])=>a.localeCompare(b)))};}
function updateSaveStatus(){
if(saving)return;
const pending=JSON.stringify(record(state))!==savedRecord;
saveButton.hidden=!data.recordScope||(compact&&!pending);
saveStatus.textContent=!readable?'Browser reach-out storage could not be fully read. The local record was not changed.':
pending?'Saved in this browser. Use Save reach-outs to keep a local copy.':
recordConfirmed?'Saved to Heartbeat (local decision file).':'';
}
saveButton.addEventListener('click',async()=>{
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
savedRecord=payload;recordConfirmed=true;
}else{
const url=URL.createObjectURL(new Blob([payload],{type:'application/json'})),link=document.createElement('a');
link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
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
function portrait(member){
const el=text('span',initials(member.name),compact?'ui-avatar ui-tone-'+avatarTone(member.name):'reach-out-portrait'),src=photos.get(member.photo);
if(src){const img=document.createElement('img');img.alt='';img.hidden=true;
img.addEventListener('load',()=>{img.hidden=false;},{once:true});img.src=src;el.append(img);}
return el;}
function observedTime(value,label){const time=text('time',label);time.setAttribute('datetime',value);return time;}
function correspondence(member,latest,shared,household){
const label=text('p',household?member.name+': ':'','reach-out-date');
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
function methodGroup(parent,label,methods,{shared=false,showLabel=true,showMethodLabel=false}={}){
const group=text('div','','reach-out-method-links');
if(showLabel)parent.append(text('strong',label));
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
if(compact){a.classList.add('ui-icon-button');a.innerHTML=icons[method.label==='Email'?'mail':method.label==='Text'?'msg':'phone'];}
else a.append(contactMethodIcon(method.label));
if(showMethodLabel)a.append(text('span',method.label));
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
(replacement&&acted?' Next suggestion: '+replacement.querySelector('h3').textContent+'.':'')+
(!current.length?' No eligible suggestions remain.':''));
}
function savedMethods(parent,methods){
const list=text('ul','','reach-out-saved-methods');
for(const method of methods){
if(method.label==='Text')continue;
const kind=method.label==='Email'?'Email':'Phone';
for(const saved of method.saved??[]){
const item=text('li',' '+kind+(saved.label?' ('+saved.label+')':'')+': '+saved.value);
item.prepend(contactMethodIcon(method.label));list.append(item);}}
parent.append(list.children.length?list:text('p','No saved phone or email.'));}
let refreshConnectionActions=null;
function renderPersonActions(link,element,report){
refreshConnectionActions=null;
if(!link)return false;
const {member}=link;
const allowed=()=>exclusionsReadable&&visibleReachOutMembers(link.candidate,exclusions).includes(member);
const actions=text('div','',compact?'home-person-actions':'connection-actions');
const id=reachOutExclusionId(member,data.storeBacked),excluded=()=>id&&excludedIds.has(id);
const apply=(action,value,message)=>{
load();readExclusions();
if(!readable||!allowed()||excluded()){
report('That decision could not be saved. Check this person’s reach-out eligibility and saved decisions.');return false;}
return transfer?transferChange(['person',member.id],action,value,message,link.candidate.id,report):
change(member.legacyPersonId??link.candidate.id,value,message,link.candidate.id,report);};
const done=button('Mark reached out',()=>{const on=day();apply('reached_out',{kind:'reached-out',on,until:snoozeUntil(on,'month')},
'Marked reached out. Suggestions are paused for one month.');},'Mark reached out to '+member.name);
const check=text('span','\\u2713 ');check.setAttribute('aria-hidden','true');done.prepend(check);
const snooze=document.createElement('details'),summary=text('summary','Snooze');
snooze.className='connection-snooze';snooze.append(summary);
const methods=text('div','','connection-methods');
const tools=compact?text('div','','home-person-tools'):actions;
if(compact){
done.className='ui-button';check.innerHTML=icons.check;
summary.className='ui-icon-button';summary.innerHTML=icons.clock;
summary.title='Snooze';summary.setAttribute('aria-label','Snooze '+member.name);
actions.append(methods,tools,done);
}else actions.append(done);
for(const [value,label] of [['week','1 week'],['month','1 month'],['quarter','3 months']]){
const option=button(label,()=>{const on=day();
if(apply('snooze',{kind:'snoozed',on,until:snoozeUntil(on,value)},'Snoozed for '+label+'.')){
snooze.open=false;summary.focus();}},'Snooze '+member.name+' for '+label);
if(compact)option.className='ui-button ui-ghost';snooze.append(option);}
tools.append(snooze);
const toggle=id&&exclusionStore?button('',()=>{
readExclusions();
if(!allowed()||!decisionExclusionsReadable){
report('That decision could not be saved. Check this person’s reach-out eligibility and saved decisions.');return;}
exclude(id,!excluded(),link.candidate.id,report);
}):null;
const more=compact&&toggle?document.createElement('details'):null;
if(more){
const trigger=text('summary','','ui-icon-button');trigger.innerHTML=icons.more;
trigger.title='More actions';trigger.setAttribute('aria-label','More actions for '+member.name);
toggle.className='ui-button ui-ghost';more.append(trigger,toggle);tools.append(more);
}else if(toggle)tools.append(toggle);
refreshConnectionActions=()=>{
const available=allowed()&&decisionExclusionsReadable,active=excluded();
methods.replaceChildren();
const safe=available&&!active?safeReachOutMethods(member.methods,blockedMethods):[];
if(safe.length)methodGroup(methods,member.name,safe,{showLabel:false,showMethodLabel:!compact});
done.hidden=snooze.hidden=!available||!!active;
if(toggle){
toggle.hidden=!available;toggle.textContent=active?'Restore':'Exclude';
toggle.setAttribute('aria-label',active?'Restore '+member.name+' to reach-out suggestions':'Exclude '+member.name+' from reach-out suggestions');
if(more)more.hidden=!available;}
};
refreshConnectionActions();if(compact)element.append(actions);else element.append(methods,actions);return true;
}
window.heartbeatRenderConnectionActions=(member,element,report)=>{
const link=byConnection.get(member?.connectionId);
renderPersonActions(link?.member===member?link:null,element,report);
};
if(compact)window.heartbeatRenderWorkspaceActions=(item,element,report)=>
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
decisionRender(row.id,false,member.name+(choice.active?' marked not a business.':' marked as business.')+
(data.storeBacked?pendingMessage:' Saved in this browser only.'));
},label+': '+member.name);
if(row.members.length>1)action.textContent=label+': '+member.name;
action.dataset.reachOutBusiness='';return action;}
let excludedIds=new Set(),blockedMethods=new Set(),decisionExclusionsReadable=true;
function render(){const viewedAt=new Date(),today=day(zone,viewedAt),utcToday=data.timeZone?undefined:day('UTC',viewedAt),
byHousehold=new Map(data.candidates.filter(c=>c.household).map(c=>[c.household.id,c]));
let exclusionHeads=[],reachReadable=exclusionsReadable;
decisionExclusionsReadable=true;
try{exclusionHeads=(exclusionStore?.all(true)??[]).filter(op=>op.target[0]==='reach-exclusion'&&op.value==='1');}
catch(e){decisionExclusionsReadable=reachReadable=false;status('This browser could not read saved exclusions. Reach-out suggestions are unavailable until they can be read.');}
const excluded=excludedIds=new Set(exclusionHeads.map(op=>op.target[1]));
blockedMethods=reachOutBlockedMethods(data,excludedIds);
const active=(transfer?transfer.all():[]).filter(op=>['person','household'].includes(op.target[0])&&op.value!==null)
.map(op=>({target:op.target,zone:op.zone,state:JSON.parse(op.value)}));
const current=target=>target[0]==='person'||JSON.stringify(byHousehold.get(target[1])?.household.membership)===JSON.stringify(target[2]);
const paused=new Set(active.filter(op=>current(op.target)&&op.state.until>(op.zone&&op.zone!==zone?day(op.zone):today))
.flatMap(op=>op.target[0]==='person'?[op.target[1]]:op.target[3]));
const expanded=!compact&&location.hash==='#reach-out-heading';
const queue=reachReadable?reachOutQueue(data,state,today,exclusions,{paused,excluded,viewedAt:viewedAt.getTime(),
...(compact||expanded?{limit:Infinity}:{})}):[];
const rows=compact?queue.slice(0,3):queue;list.replaceChildren();
if(seeAll)seeAll.textContent='See all'+(queue.length>3?' '+queue.length:'');
for(const row of rows){const li=document.createElement('li');li.className='reach-out-item';li.dataset.reachOutId=row.id;li.tabIndex=-1;
const household=row.members.length>1;
const heading=text('div','','reach-out-card-heading'),portraits=text('div','','reach-out-portraits'),title=text('div','','reach-out-card-title');
portraits.setAttribute('aria-hidden','true');portraits.append(...row.members.slice(0,2).map(portrait));
title.append(text('h3',row.label));
if(compact){
  const open=button(row.label,()=>{
    if(household){const details=li.querySelector('.home-reach-more');details.open=true;details.querySelector('summary').focus();}
    else if(!window.heartbeatOpenWorkspacePerson?.(row.members[0].id,open)){
      const details=li.querySelector('.home-reach-more');details.open=true;details.querySelector('summary').focus();}
  },'Details for '+row.label);
  open.title=row.label;open.className='ui-ellipsis';title.firstElementChild.replaceChildren(open);
  portraits.className=household?'ui-couple':'home-reach-portrait';
}
heading.append(portraits,title);li.append(heading);
const dates=household?text('ul','','reach-out-ages'):null;
if(dates)li.append(dates);
const evidence=document.createElement('details');evidence.className='reach-out-evidence';
const datesToggle=text('summary','Contact dates');
datesToggle.setAttribute('aria-label','Contact dates and why for '+row.label);
evidence.append(datesToggle,...row.category==='regular'?[text('p','It has been longer than usual in the saved history.')]:[]);
for(const member of row.members){
const {latest,shared}=reachOutActivity(member,data,today,utcToday,viewedAt.getTime());
const reason=latest?((latest.utcFallback?'Last contact age unknown':reachOutAge(latest.day,today))+' via '+latest.platform):
shared?reachOutAge(shared.day,today).replace('Last contacted',sharedActivityLabel)+' via '+shared.source:noActivity;
const age=text('span',reason,'reach-out-age');
if(compact){age.textContent=reason.replace(/^Last contacted /,'').replace(' via ',' · ');
  if(household)age.textContent=latest?'Individual contact dates':'Household';}
age.title=reason;
if(dates&&!compact){const perPerson=text('li','','reach-out-person-age');perPerson.append(text('strong',member.name),age);dates.append(perPerson);}
else if(compact&&household){if(!title.querySelector('.reach-out-age'))title.append(age);}
else title.append(age);
evidence.append(correspondence(member,latest,shared,household));}
if(data.unavailableSources?.length)evidence.append(text('p','Not loaded: '+data.unavailableSources.join(', ')+'.'));
const tags=[...new Set(row.members.flatMap(member=>member.tags))];
if(tags.length)evidence.append(text('p','Saved tags: '+tags.join(', ')+'.'));
if(transfer&&row.review)for(const member of row.members)evidence.append(text('p',member.name+': '+row.review[member.id]+
'; desired interval '+(member.desiredMonths==null?'unset':member.desiredMonths+' months')+'.'));
const actions=document.createElement('div');actions.className='reach-out-actions';
const contactActions=text('div','','reach-out-contact-actions');
if(row.members.some(member=>member.methods.length)||row.household?.methods.length){
const methods=text('div','','reach-out-methods');
for(const member of row.members)methodGroup(methods,member.name,member.methods,{showLabel:household||member.name!==row.label});
if(row.household?.methods.length)methodGroup(methods,'Shared household methods',row.household.methods,{shared:true});
contactActions.append(methods);}
else{const link=text('a','Review in People','reach-out-people');link.href='people.html';
contactActions.append(link);actions.append(text('small','No saved phone or email.'));}
const selected=new Set();
const apply=(action,value,message)=>transfer?transferChange(row.household?
['household',row.household.id,row.household.membership,[...selected].sort()]:['person',row.members[0].id],action,value,message,row.id):change(row.id,value,message,row.id);
const done=button('Mark reached out',()=>{const on=day();apply('reached_out',{kind:'reached-out',on,until:snoozeUntil(on,'month')},
'Marked reached out by you; paused for one month. No source event or meaningful connection was recorded.');});
done.dataset.reachOutDone='';done.setAttribute('aria-label','Mark reached out to '+row.label);
const check=text('span','\\u2713');check.setAttribute('aria-hidden','true');done.prepend(check);
if(compact){check.innerHTML=icons.check;done.classList.add('ui-button');}
const snooze=document.createElement('div');snooze.className='reach-out-snooze';
const pauseButtons=[['week','1 week','1w'],['month','1 month','1m'],['quarter','3 months','3m']].map(([value,label,short])=>{
const name='Snooze '+row.label+' for '+label+' ('+short+')';
const later=button(short,()=>{const on=day(),until=snoozeUntil(on,value);
apply('snooze',{kind:'snoozed',on,until},'Snoozed for '+label+'.');},name);
later.title=name;
later.dataset.reachOutSnooze=value;return later;});
snooze.setAttribute('role','group');snooze.setAttribute('aria-label','Snooze');
const snoozeLabel=text('small','','snooze-label');
if(household&&!compact)snoozeLabel.innerHTML=icons.clock;
snoozeLabel.append(text('span','Snooze'));
snoozeLabel.title='Snooze';
snooze.append(snoozeLabel,...pauseButtons);
const controls=text('div','','reach-out-controls'+(household?' reach-out-household-controls':''));
// Keep member actions in tab order while the layout groups Exclude with Snooze.
controls.append(snooze);
for(const member of row.members){
const business=businessButton(row,member);if(business)controls.append(business);
const id=reachOutExclusionId(member,data.storeBacked);if(!exclusionStore||!id)continue;
const remove=button(row.members.length>1?'Exclude '+member.name:'Exclude',
()=>exclude(id,true,row.id),row.members.length>1?'Exclude '+member.name+' from reach-out':'Exclude from reach-out: '+member.name);
remove.dataset.reachOutExclude=id;controls.append(remove);}
if(transfer&&row.household){
const updateButtons=()=>{done.disabled=!selected.size;for(const later of pauseButtons)later.disabled=done.disabled;
if(compact){done.lastChild.textContent=selected.size===2?'Mark both reached out':selected.size>2?'Mark group reached out':'Mark reached out';
done.setAttribute('aria-label',selected.size?'Mark reached out to '+row.members.filter(member=>selected.has(member.id)).map(member=>member.name).join(', '):'Choose who to mark reached out');}};
updateButtons();
const scope=document.createElement('fieldset');scope.append(text('legend','Apply mark or snooze to'));
for(const member of row.members){const label=text('label',' '+member.name),input=document.createElement('input');input.type='checkbox';
input.checked=selected.has(member.id);
input.addEventListener('change',()=>{if(input.checked)selected.add(member.id);else selected.delete(member.id);
updateButtons();});label.prepend(input);scope.append(label);}
if(compact)controls.prepend(scope);else actions.append(scope);}
contactActions.append(done);actions.append(contactActions);
const disclosures=text('div','','reach-out-disclosures');
disclosures.append(evidence,detailsFor(row));controls.append(disclosures);
if(compact){
 const extra=document.createElement('details'), trigger=document.createElement('summary');
 extra.className='home-reach-more';trigger.className='ui-icon-button ui-ghost';trigger.innerHTML=icons.more;
 trigger.title='More actions';trigger.setAttribute('aria-label','More actions for '+row.label);extra.append(trigger,controls);
 const pause=document.createElement('details'), pauseTrigger=document.createElement('summary');
 pause.className='home-reach-pause';pauseTrigger.className='ui-icon-button ui-ghost';pauseTrigger.innerHTML=icons.clock;
 pauseTrigger.title='Snooze';pauseTrigger.setAttribute('aria-label','Snooze '+row.label);pause.append(pauseTrigger,snooze);
 const tools=text('div','','home-reach-tools');
 for(const child of [...contactActions.children])if(child!==done)tools.append(child);
 tools.append(pause,extra);li.append(tools,done);
 if(household&&!transfer){done.lastChild.textContent=row.members.length===2?'Mark both reached out':'Mark group reached out';}
}else li.append(actions,controls);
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
$('reach-out-decisions-label').textContent='Snoozed & reached out ('+decisions.children.length+')';updateSaveStatus();
refreshConnectionActions?.();}
$('reach-out-undo').addEventListener('click',()=>{if(!undo)return;const previous=undo;
if(previous.restoreBusiness){
if(!previous.restoreBusiness()){status('This browser could not save Undo. The business choice was not changed.');return;}
readExclusions();
}else{
if(previous.bridge?!previous.after||!previous.bridge.save(previous.target,'undo',previous.before,day(),previous.before?previous.beforeZone:null,previous.after):!store(previous.id,previous.before)){
if(previous.bridge)status('This browser could not save Undo. The decision was not changed.');return;}}
undo=null;decisionRender(previous.card,false,'Undone. Original source evidence is unchanged.'+
(previous.bridge||previous.restoreBusiness&&data.storeBacked?pendingMessage:''),true);});
load();readExclusions();render();
document.addEventListener('heartbeat-chart-identities',()=>{if(readExclusions())render();});
window.addEventListener('storage',event=>{if(transfer||event.key===null||event.key.startsWith(data.namespace)||event.key.startsWith('heartbeat.decisionOps.v2:')){load();readExclusions();render();}
else if(event.key==='heartbeat.chartEdits.v1'&&readExclusions())render();});
window.addEventListener('focus',()=>{load();readExclusions();render();});
window.addEventListener('hashchange',()=>{if(!compact)render();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){load();readExclusions();render();}});
})();`;

const REACH_OUT_SCRIPT = reachOutScript(false), STORE_REACH_OUT_SCRIPT = reachOutScript(true);

const HOME_REACH_STYLE = `
.home-reach{margin-bottom:0;padding:0;overflow-wrap:anywhere}
.app-methods .home-person-actions{width:100%;display:flex;gap:var(--space-2);align-items:start;flex-wrap:wrap}
.home-person-actions>button{width:100%;justify-content:center}
.home-person-tools{display:flex;align-items:flex-start;justify-content:flex-end;flex-wrap:wrap;gap:var(--space-2);margin-inline-start:auto}
.home-person-tools details{margin:0}.home-person-tools details>summary{list-style:none}
.home-person-tools details[open]{display:flex;flex-wrap:wrap;gap:var(--space-1)}
.app-methods .connection-methods a:has(span){width:auto;padding-inline:var(--space-2)}
.app-methods .connection-methods:empty{display:none}
.home-reach .reach-out-heading{justify-content:flex-start;gap:var(--space-2);min-height:0;margin-bottom:var(--space-3)}
.home-reach .reach-out-caption{margin:0}.home-reach .reach-out-heading a{margin-left:auto;white-space:nowrap}
.home-reach .reach-out-list{grid-template-columns:repeat(3,minmax(0,1fr))}
.home-reach .reach-out-item,.home-reach .reach-out-exiting{display:flex;flex-direction:column;gap:var(--space-3);min-height:192px}
.home-reach .reach-out-card-heading{gap:var(--space-3)}.home-reach-portrait .ui-avatar{--avatar-size:44px}
.home-reach .reach-out-card-title{flex:1}.home-reach .reach-out-card-title h3{font-size:var(--text-body)}
.home-reach .reach-out-card-title button{display:block;width:100%;padding:0;background:transparent;border:0;min-height:20px;
font-weight:700;color:var(--text);font-size:inherit;text-align:left;line-height:1.3}
.home-reach .reach-out-card-title button:hover{text-decoration:underline}
.home-reach .reach-out-age{display:block;overflow:hidden;color:var(--muted)}
.home-reach .reach-out-ages:empty,.home-reach .reach-out-decisions,.home-reach p:empty{display:none}
.home-reach .reach-out-method-links a,.home-reach-tools summary{width:var(--icon-button);min-height:var(--icon-button);padding:0}
.home-reach .reach-out-method-links a:has(span){width:auto;padding-inline:6px}
.home-reach .reach-out-method-links small{margin-block:auto}
.home-reach-tools{display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--space-1)}
.home-reach-tools>div{flex:1;min-width:0}.home-reach-tools>details:last-child{margin-left:auto}
.home-reach-tools details[open]{flex:1 0 100%}.home-reach-tools summary{list-style:none}
.home-reach-tools .reach-out-controls{display:flex;flex-direction:column;padding:var(--space-2) 0}
.home-reach-tools .reach-out-controls fieldset{min-width:0;border:0;padding:0;margin:0}
.home-reach-tools .reach-out-controls input{width:auto;min-height:0}
.home-reach-tools .reach-out-disclosures{display:flex;flex-direction:column}
.home-reach-tools .reach-out-disclosures summary{display:list-item;width:auto}
.home-reach .reach-out-item>[data-reach-out-done]{margin-top:auto;justify-content:center;min-height:var(--control);
width:100%;padding:0 var(--space-1);color:var(--accent);background:var(--accent-soft);border-color:var(--accent-line);
font-size:var(--text-small);border-radius:var(--radius-button)}
.home-reach .reach-out-item>[data-reach-out-done]:not(:disabled):hover{color:var(--accent);background:var(--sunken)}
.home-reach .reach-out-item>[data-reach-out-done]>span{display:flex}
@media(max-width:899px){
.home-reach{margin-top:var(--space-card)}
.home-reach .reach-out-list{grid-template-columns:minmax(0,1fr)}
.home-reach .reach-out-item{min-height:0}
.home-reach .reach-out-card-title button,.home-reach .reach-out-controls button,.home-reach .reach-out-controls summary{min-height:44px}
.home-reach .reach-out-heading{margin-bottom:var(--space-1)}
.home-reach .reach-out-heading a{display:inline-flex;align-items:center;min-height:var(--control)}
}
`;

const REACH_OUT_STYLE = `.reach-out-panel{position:relative;margin-bottom:20px;overflow-wrap:anywhere}
.reach-out-heading{display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:44px}.reach-out-heading h2{margin:0}
.reach-out-caption{margin:4px 0 16px}.reach-out-list{display:grid;align-content:start;gap:14px;margin:0;padding:0;list-style:none;
grid-template-columns:repeat(auto-fill,minmax(min(100%,max(16rem,calc((100% - 28px) / 3))),1fr))}
.reach-out-item,.reach-out-exiting{display:grid;align-content:start;gap:4px;min-width:0;padding:6px;border:1px solid #e5dfd6;border-radius:12px;background:#fcf9f4}
.reach-out-item>p{margin:0}
.reach-out-exiting{position:absolute;pointer-events:none;overflow:hidden;z-index:1}
.reach-out-sparks{position:absolute;inset:36% 0 auto;text-align:center;color:#244634;font-size:2rem;font-weight:800;
text-shadow:0 0 12px #fffdf9;animation:reach-out-pop 370ms ease-out both}
@keyframes reach-out-pop{from{opacity:0;transform:scale(.55)}35%{opacity:1;transform:scale(1.18)}to{opacity:0;transform:translateY(-20px) scale(1)}}
@media(prefers-reduced-motion:reduce){.reach-out-sparks{animation:none}}
.reach-out-card-heading{display:flex;gap:10px;align-items:center}.reach-out-card-title{min-width:0}
.reach-out-card-title h3{font-size:var(--text-title)}
.reach-out-portraits{display:flex;flex:none}.reach-out-portrait{position:relative;display:grid;place-items:center;
width:32px;height:32px;border:2px solid #fcf9f4;border-radius:50%;background:#f0e6dc;color:#735746;font-size:var(--text-small);font-weight:700;overflow:hidden}
.reach-out-portrait+.reach-out-portrait{margin-left:-11px;background:#e9eee7;color:#3c614a}
.reach-out-portrait img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.reach-out-age{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;
font-size:var(--text-small);color:#4c6057;line-height:1.3}
.reach-out-card-title .reach-out-age{margin-top:2px}
.reach-out-ages{display:grid;gap:7px;margin:0;padding:0 0 0 10px;border-left:2px solid #e0ded4;list-style:none;font-size:var(--text-small)}
.reach-out-person-age strong{display:block}
.reach-out-panel :is(button,summary,.reach-out-people,.reach-out-method-links a){min-height:44px}
.reach-out-panel button,.reach-out-people,.reach-out-method-links a{padding:8px 10px;border:1px solid #dcd5c9;border-radius:9px;background:#fffdf9;font-size:var(--text-small)}
.reach-out-panel button:not(:disabled):hover,.reach-out-method-links a:hover{background:#f4f0e9}
.reach-out-actions{display:grid;gap:4px;min-width:0}.reach-out-actions>small{font-size:var(--text-caption)}
.reach-out-item details{min-width:0;margin:0}
.reach-out-contact-actions{display:flex;flex-wrap:wrap;align-items:flex-start;gap:4px;min-width:0}
.reach-out-controls{display:grid;grid-template-columns:minmax(5.5rem,max-content) minmax(0,1fr) minmax(0,1fr) max-content;
align-items:start;gap:4px;border-top:1px solid #e5dfd6;padding-top:4px}
.reach-out-snooze{grid-area:1 / 1 / 2 / 3}
.reach-out-controls>[data-reach-out-exclude]{grid-area:1 / 3 / 2 / 5;justify-self:start}
.reach-out-controls>[data-reach-out-business]{grid-area:2 / 1;justify-self:start}
.reach-out-disclosures{display:contents}
.reach-out-evidence{grid-area:2 / 2 / 3 / 4}
.reach-out-details{grid-area:2 / 4}
.reach-out-controls details[open]{grid-area:auto / 1 / auto / -1}
.reach-out-household-controls,.reach-out-household-controls .reach-out-disclosures{display:flex;flex-wrap:wrap;align-items:flex-start;gap:4px}
.reach-out-household-controls>.reach-out-snooze{flex:none}
.reach-out-household-controls>[data-reach-out-exclude]{flex:1 0 32px;padding-inline:2px}
.reach-out-household-controls:has(>[data-reach-out-business])::before{content:'';flex-basis:100%;order:1}
.reach-out-household-controls>[data-reach-out-business]{order:1}
.reach-out-household-controls .reach-out-disclosures{flex-basis:100%;order:2}
.reach-out-household-controls details[open]{flex-basis:100%}
.reach-out-item details p{margin:6px 0}
.reach-out-panel :is(.reach-out-actions button,.reach-out-controls button,.reach-out-controls summary,.reach-out-people,.reach-out-method-links a){
min-height:32px;padding:4px 6px;font-size:var(--text-caption);line-height:var(--leading-small)}
.reach-out-panel .reach-out-controls summary{padding:7px 3px;list-style-position:inside;white-space:nowrap}
.reach-out-people{display:inline-flex;align-items:center;text-decoration:none;color:#314940}
.reach-out-panel .reach-out-actions [data-reach-out-done]{display:flex;align-items:center;justify-content:center;gap:3px;padding-inline:2px;text-align:left;
background:#314940;color:#fffdf9;border-color:#314940;font-weight:700}
.reach-out-panel [data-reach-out-done]:not(:disabled):hover{background:#263832}
.reach-out-panel [data-reach-out-done]:disabled{opacity:.55}
.reach-out-methods{min-width:0}
.reach-out-methods strong{display:block;margin-bottom:2px;font-size:var(--text-small)}
.reach-out-method-links+strong{margin-top:4px}.reach-out-method-links{display:flex;flex-wrap:wrap;gap:3px}
.reach-out-method-links a{display:inline-flex;align-items:center;justify-content:center;gap:2px;min-width:32px;max-width:100%;color:#314940;font-weight:600;text-decoration:none}
${CONTACT_METHOD_STYLE}
.contact-method-icon+span{min-width:0}
.reach-out-controls :is([data-reach-out-business],[data-reach-out-exclude]){
min-width:32px;max-width:100%;text-align:left;border-color:transparent;background:transparent;color:#4c6057}
.reach-out-controls:not(.reach-out-household-controls) [data-reach-out-business]{white-space:nowrap}
.reach-out-evidence summary,.reach-out-details summary{color:#4c6057}
.reach-out-details{font-size:var(--text-small);line-height:var(--leading-small)}
.reach-out-details strong{display:block;margin-top:6px}
.reach-out-details [data-reach-out-connection]{display:inline-flex;align-items:center;min-height:44px}
.reach-out-saved-methods{margin:4px 0;padding-inline-start:20px;overflow-wrap:anywhere}
.reach-out-snooze{display:flex;align-items:center;min-width:0}
.snooze-label{margin-right:2px;font-size:var(--text-caption)}
.snooze-label svg{display:none}
@media(min-width:900px){
.snooze-label:has(svg)>span{display:none}.snooze-label svg{display:block}
}
.reach-out-snooze button{min-width:32px;border-radius:0}
.reach-out-snooze button:first-of-type{border-radius:8px 0 0 8px}
.reach-out-snooze button:last-of-type{border-radius:0 8px 8px 0}
.reach-out-snooze button+button{border-inline-start:0}
.reach-out-snooze button:focus-visible{z-index:1}
.reach-out-actions fieldset{min-width:0;margin:8px 0 2px;padding:0 8px;border:1px solid #e5dfd6;border-radius:9px;font-size:var(--text-small)}
.reach-out-actions fieldset label{display:flex;align-items:center;gap:8px;min-height:44px}
.reach-out-actions input[type=checkbox]{flex:none;width:20px;min-height:20px;margin:0}
.reach-out-decisions,.reach-out-help{margin:4px 0 0}.reach-out-decisions ul{padding-left:18px}.reach-out-decisions li{margin:8px 0}
#reach-out-status,#reach-out-save-status{font-size:var(--text-small);margin:8px 0}
#reach-out-status:empty,#reach-out-save-status:empty{margin:0}#reach-out-empty{margin:8px 0}
@media(max-width:600px){.reach-out-panel{padding:12px}}
@media(max-width:420px){.reach-out-panel{padding-inline:4px}
.reach-out-card-title h3{font-size:var(--text-heading)}}
@media(max-width:360px){.reach-out-panel{margin-inline:-10px}}`;

export { reachOutPanel, reachOutAbout, REACH_OUT_SCRIPT, STORE_REACH_OUT_SCRIPT, REACH_OUT_STYLE, HOME_REACH_STYLE };
