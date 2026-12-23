import { escape, jsonForHtml } from '../core/lib.ts';
import { readTrackingChoices } from './tracking-choice.ts';
import { initials } from '../model/connection-identity.ts';
import { LEGACY_REACH_RETURNED, TRANSFER_BYTES, TRANSFER_ROWS } from '../model/decision-keys.ts';
import { friendshipTagKey } from '../model/sheet-tables.ts';
import { contactIcon, CONTACT_METHOD_STYLE } from './contact-method-icon.ts';
import { reachOutQueue, latestReachOut, reachOutActivity, reachOutExclusionId, reachOutMethodKey, safeReachOutMethods, reachOutBlockedMethods, visibleReachOutMembers,
  latestReachOutGroup, reachOutRecency, reachOutRhythm, reachOutTie, reachOutReason,
  isReachOutDay, isReachOutInstant, isReachOutDecision, snoozeUntil, rawPhoneLabel, SHOW_NUMBERS_KEY } from './reach-out.ts';
import type { ReachOutData, ReachOutDisplay } from './reach-out.ts';
import { contactDateLines } from './contact-dates.ts';
import { formatDay, formatInstant } from './source-freshness.ts';
import { avatarTone, icon } from './workspace-ui.ts';

export function workspaceReachOutData(data: ReachOutData, connections = false): string {
  const methods = (items: ReachOutData['candidates'][number]['members'][number]['methods']) =>
    items.map(({ label, href, mailbox }) => ({ label, href, mailbox }));
  // Inspector actions use the same decision IDs and exclusions, but don't need the suggestion evidence.
  const candidates = data.candidates.map(({ id, members, household }) => ({
    id, members: members.map(({ id, exclusionId, legacyPersonId, name, filters, businessTag, methods: individual, connectionId, connectionActions }) =>
      ({ id, exclusionId, legacyPersonId, name, filters, businessTag, methods: methods(individual),
        ...(connections && connectionId ? { connectionId, connectionActions } : {}) })),
    household: household && { membership: household.membership, methods: methods(household.methods) }
  }));
  return `<script id="reach-out-data" type="application/json">${jsonForHtml({ ...data, candidates })}</script>`;
}

function reachOutPanel(data: ReachOutData, display: ReachOutDisplay = {}, { compact = false } = {}): string {
  const tags = compact ? [] : [...new Map(data.candidates.flatMap(candidate => candidate.members.flatMap(member =>
    [...member.tags, ...member.inheritedTags ?? []].map(tag => [friendshipTagKey(tag), tag] as const))))].sort((a, b) => a[1].localeCompare(b[1]));
  return `<section class="${compact ? 'home-reach home-section' : 'panel'} reach-out-panel" aria-labelledby="reach-out-heading">
<div class="reach-out-heading"><h2 id="reach-out-heading" tabindex="-1">${compact ? 'Reach out' : 'Suggestions'}</h2>${compact ?
    '<span class="muted reach-out-caption">It has been a while</span><a class="ui-link" href="reach-out.html" id="home-reach-all" hidden>See all</a>' : ''
}<div class="reach-out-heading-actions"><button class="ui-button" type="button" id="reach-out-undo" hidden>Undo</button></div></div>
${tags.length ? `<label><span class="ui-sr">Tag</span><select class="ui-select" id="reach-out-tag-filter"><option value="">All tags</option>${tags
    .map(([key, tag]) => `<option value="${escape(key)}">${escape(tag)}</option>`).join('')}</select></label>
<p class="muted" id="reach-out-tag-count" role="status" hidden></p>` : ''}
<ul id="reach-out-list" class="reach-out-list"></ul>
${compact ? '' : '<button class="ui-button" type="button" id="reach-out-show-more" aria-controls="reach-out-list" hidden>Show more</button>'}
<p id="reach-out-empty" class="ui-empty" hidden>${compact ? icon('users') : ''}People you might want to contact will appear here.</p>
<p id="reach-out-status" role="status" aria-live="polite"></p>
<details class="reach-out-decisions"><summary class="ui-disclosure" id="reach-out-decisions-label">Snoozed &amp; reached out</summary><ul id="reach-out-decisions"></ul></details>
<details class="reach-out-decisions"><summary class="ui-disclosure" id="reach-out-excluded-label">Excluded people</summary>
<ul id="reach-out-excluded"></ul></details>
<noscript><p>Reach out needs JavaScript. <a class="ui-link" href="people.html">See people</a>.</p></noscript>
<script id="reach-out-data" type="application/json">${jsonForHtml({ ...data, ...display })}</script></section>`;
}

function reachOutBackup(): string {
  return `<details class="panel"><summary class="ui-disclosure">Reach-out backup</summary>
<button class="ui-button" type="button" id="reach-out-backup">Download backup</button>
<p id="reach-out-backup-status" role="status"></p></details>`;
}

const reachOutScript = (storeBacked: boolean) => `(()=>{
const source=document.getElementById('reach-out-data');if(!source)return;
const data=JSON.parse(source.textContent),$=id=>document.getElementById(id);
const transfer=window.heartbeatDecisions,preferences=window.heartbeatChartPreferences;
const exclusionStore=transfer||window.heartbeatReachExclusions;
const panel=source.closest('.reach-out-panel');
const isReachOutDay=${isReachOutDay.toString()},isReachOutInstant=${isReachOutInstant.toString()};
const initials=${initials.toString()},contactIcon=${contactIcon.toString()};
const icons=${JSON.stringify(Object.fromEntries(
    (['mail', 'msg', 'phone', 'check', 'clock', 'more'] as const).map(name => [name, icon(name)])))},avatarTone=${avatarTone.toString()};
const sharedActivityLabel='Last contacted',noActivity='No saved messages found';
const latestReachOut=${latestReachOut.toString()},formatInstant=${formatInstant.toString()},formatDay=${formatDay.toString()};
const latestReachOutGroup=${latestReachOutGroup.toString()},reachOutRecency=${reachOutRecency.toString()},contactDateLines=${contactDateLines.toString()};
const formatReachOutDate=contactDateLines;
const reachOutRhythm=${reachOutRhythm.toString()},reachOutTie=${reachOutTie.toString()},reachOutReason=${reachOutReason.toString()};
const reachOutActivity=${reachOutActivity.toString()};
const reachOutMethodKey=${reachOutMethodKey.toString()},safeReachOutMethods=${safeReachOutMethods.toString()};
const reachOutExclusionId=${reachOutExclusionId.toString()};
const readTrackingChoices=${readTrackingChoices.toString()};
const reachOutBlockedMethods=${reachOutBlockedMethods.toString()};
const visibleReachOutMembers=${visibleReachOutMembers.toString()},reachOutQueue=${reachOutQueue.toString()},snoozeUntil=${snoozeUntil.toString()};
const rawPhoneLabel=${rawPhoneLabel.toString()},NUMBERS_KEY=${JSON.stringify(SHOW_NUMBERS_KEY)};
const zone=data.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone;
const day=(inZone=zone,date=new Date())=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:inZone,year:'numeric',month:'2-digit',day:'2-digit'})
.formatToParts(date).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;};
let state=Object.create(null),exclusions={},exclusionsReadable=true,signature='',undo=null,readable=true;
const embedded=data.savedDecisions||{};
const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
const list=$('reach-out-list');
const compact=panel?.classList.contains('home-reach'),seeAll=$('home-reach-all'),showMore=$('reach-out-show-more');
const tagFilter=$('reach-out-tag-filter'),tagCount=$('reach-out-tag-count'),tagKey=${friendshipTagKey.toString()};
const undoButton=$('reach-out-undo');
const returned=${JSON.stringify(LEGACY_REACH_RETURNED)};
let readError='';
function status(message){if(panel)$('reach-out-status').textContent=message;else readError=message;}
const people=data.candidates.flatMap(candidate=>candidate.members);
const byConnection=new Map(),byPerson=new Map(),candidateRoots=new Map();
for(const candidate of data.candidates)for(const member of candidate.members){
if(member.legacyPersonId)candidateRoots.set(member.legacyPersonId,candidate.id);
byPerson.set(member.id,byPerson.has(member.id)?null:{candidate,member});
if(member.connectionId)byConnection.set(member.connectionId,
member.connectionActions&&!byConnection.has(member.connectionId)?{candidate,member}:null);}
window.heartbeatConnectionPerson=ids=>{
const links=ids.filter(id=>byConnection.has(id)).map(id=>byConnection.get(id));
return links.length===1?links[0]?.member:null;
};
if(data.storeBacked&&!transfer){
 const message='Reach-out choices are unavailable.';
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
catch(e){status('Could not read reach-out choices.');return;}
state=next;readable=!invalid;if(invalid)status('Some reach-out choices could not be read.');}`}
function readExclusions(){let next={};exclusionsReadable=true;try{const v=preferences.read();
for(const key of ['hide','show','business','person']){
next[key]=v[key].filter(x=>typeof x==='string');}
next.activeBusinessTags=new Set(people.flatMap(member=>member.filters.filter(filter=>
preferences.businessState(v,filter.tag,filter.business).active).map(filter=>filter.tag)));}
catch(e){exclusionsReadable=false;status('Reach-out suggestions are unavailable.');}
try{next.hideNumbers=localStorage.getItem(NUMBERS_KEY)!=='true';}catch(e){next.hideNumbers=true;}
const nextSignature=JSON.stringify([exclusionsReadable,next,[...(next.activeBusinessTags??[])]]),changed=signature!==nextSignature;
exclusions=next;signature=nextSignature;return changed;}
function store(id,value,report=status){try{if(value||Object.hasOwn(embedded,id))localStorage.setItem(data.namespace+id,value?JSON.stringify(value):returned);
else localStorage.removeItem(data.namespace+id);}
catch(e){report('Could not save this choice. Try again.');return false;}
if(value)state[id]=value;else delete state[id];return true;}
${storeBacked ? '' : `$('reach-out-backup')?.addEventListener('click',()=>{
const note=$('reach-out-backup-status');
load();
if(!readable){note.textContent='Could not read reach-out choices.';return;}
const payload=JSON.stringify({schemaVersion:1,scope:data.recordScope,
decisions:Object.fromEntries(Object.entries(state).sort(([a],[b])=>a.localeCompare(b)))});
if(Object.keys(state).length>${TRANSFER_ROWS}||new TextEncoder().encode(payload).length>${TRANSFER_BYTES}){
note.textContent='Backup is too large to download.';return;}
try{
const url=URL.createObjectURL(new Blob([payload],{type:'application/json'})),link=document.createElement('a');
link.href=url;link.download='heartbeat-decision-recovery-reach-out.json';link.click();
setTimeout(()=>URL.revokeObjectURL(url),2000);note.textContent='Download requested.';
}catch(error){note.textContent='Could not download the backup.';}
});`}
function change(id,value,message,card,report=status){const before=state[id]||null;if(!store(id,value,report))return false;
undo={id,before,card};decisionRender(card,value?.kind==='reached-out',message,false,report);return true;}
function journalChange(bridge,target,action,value,on,message,card,report=status){
const previous=bridge.get(target),before=previous?.value??null;
if(!bridge.save(target,action,value,on,zone,previous?.id??null)){
report('Could not save this choice. Try again.');return false;}
undo={bridge,target,before,beforeZone:previous?.zone??null,after:bridge.get(target)?.id,card};
decisionRender(card,action==='reached_out',message,false,report);return true;}
function transferChange(target,action,value,message,card,report){
return journalChange(transfer,target,action,value?JSON.stringify(value):null,value?.on??day(),message,card,report);}
function exclude(id,active,card,report){
return journalChange(exclusionStore,['reach-exclusion',id],active?'exclude':'restore',active?'1':null,day(),active?
'Excluded from reach-out suggestions.':'Restored eligibility for reach-out suggestions.',card,report);}
function text(tag,value,className){const el=document.createElement(tag);el.textContent=value;if(className)el.className=className;return el;}
function button(label,action,name=label){const el=text('button',label,'ui-button');el.type='button';el.setAttribute('aria-label',name);el.addEventListener('click',action);return el;}
const durations=[['week','1 week'],['month','1 month'],['quarter','3 months']];
function markReached(apply){const on=day();return apply('reached_out',{kind:'reached-out',on,until:snoozeUntil(on,'month')},
'Marked reached out.');}
function snoozeFor(apply,value,label){const on=day();return apply('snooze',{kind:'snoozed',on,until:snoozeUntil(on,value)},'Snoozed for '+label+'.');}
function cardDisclosure(kind,label,name,mark){
const details=text('details','','reach-out-menu reach-out-'+kind),summary=text('summary','','ui-icon-button reach-out-icon');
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
 const lines=contactDateLines(latest&&{...latest,source:latest.platform},group,day(),true);
 label.append(...lines.map(line=>text('span',line,'reach-out-contact-line')));
 return label;
}
if(!latest){
if(shared)label.append(text('span',sharedActivityLabel+': '),
observedTime(shared.day,formatDay(shared.day)),text('span',' via '+shared.source));
else label.append(text('span',noActivity));
return label;}
const sameDayUnknown=!latest.sourceLocalDay&&!!latest.at&&member.direct.some(other=>other.day===latest.day&&!other.at);
const hasTime=!latest.sourceLocalDay&&!!latest.at&&!sameDayUnknown, timeZone=data.timeZone||'UTC';
const date=hasTime?formatInstant(latest.at,timeZone,true):formatDay(latest.day);
label.append(observedTime(hasTime?latest.at:latest.day,date));
if(sameDayUnknown)label.append(text('span',' (time order unknown; timed observation: '),
observedTime(latest.at,formatInstant(latest.at,timeZone,true)),text('span',')'));
else if(!hasTime&&!latest.sourceLocalDay)label.append(text('span',' (day only)'));
label.append(text('span',' via '+latest.platform));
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
const a=text('a','','ui-icon-button');a.href=method.href;
if(workspaceIcons){a.innerHTML=icons[method.label==='Email'?'mail':method.label==='Text'?'msg':'phone'];}
else a.append(contactIcon(method.label));
if(visible)a.append(text('span',visible));
const name=method.label+' '+(shared?'(shared household method)':label)+(detail?' ('+detail+')':'');
a.setAttribute('aria-label',name+(visible&&!name.includes(visible)?' '+visible:''));
a.title=name;
if(!shared)a.dataset.reachOutMethod='';
group.append(a);}}
function animate(el,frames,duration,clean){
const animation=el.animate(frames,{duration,easing:'ease-out'});
if(clean)animation.finished.then(clean,clean);
return animation;
}
const pageSize=18;
const groups=[];
let gridInitialized=false,listAnimation,eligibleIds=new Set(),expandedLimit=pageSize;
const gridSlots=()=>groups.flatMap(group=>group.slots);
const candidateRoot=id=>candidateRoots.get(id)??id;
function firstAction(card){return card?.querySelector('a[href],button:not(:disabled),summary');}
function focusSlot(slot){
const slots=gridSlots(),index=slots.indexOf(slot);
const nearest=slot?.row?slot:slots.slice(index+1).find(item=>item.row)??slots.slice(0,index).findLast(item=>item.row);
(firstAction(nearest?.node)??$('reach-out-heading')).focus({preventScroll:true});
}
function fadeCard(slot,old,prior,celebrate){
slot.fadeOut?.cancel();slot.fadeOut=null;
const next=slot.node;
if(!motion.matches&&typeof list.animate==='function'){
if(old&&prior?.width){
const ghost=old.cloneNode(true),panelBox=panel.getBoundingClientRect();
ghost.classList.remove('reach-out-item','reach-out-entering');ghost.classList.add('reach-out-exiting');
ghost.inert=true;ghost.setAttribute('aria-hidden','true');delete ghost.dataset.reachOutId;
for(const menu of ghost.querySelectorAll('.reach-out-menu')){menu.open=false;menu.removeAttribute('name');}
for(const el of ghost.querySelectorAll('*')){
for(const attr of [...el.attributes])if(attr.name.startsWith('data-reach-out-'))el.removeAttribute(attr.name);}
for(const [name,value] of Object.entries({top:prior.top-panelBox.top-panel.clientTop,left:prior.left-panelBox.left-panel.clientLeft,
width:prior.width,height:prior.height}))ghost.style.setProperty('--ghost-'+name,value+'px');
if(celebrate){const burst=text('span','*','reach-out-sparks');burst.textContent='\\u2726 \\u2713 \\u2726';ghost.append(burst);}
panel.append(ghost);
const fadeOut=animate(ghost,[{opacity:1},{opacity:0}],celebrate?240:180,()=>{
ghost.remove();
if(slot.fadeOut===fadeOut)slot.fadeOut=null;
});
slot.fadeOut=fadeOut;
}
if(slot.row){next.classList.add('reach-out-entering');
animate(next,[{opacity:0},{opacity:1}],180,()=>next.classList.remove('reach-out-entering'));}
}}
function decisionRender(card,celebrate,message,restoring=false,report=status,restoreSlot){
const acted=restoring?restoreSlot:gridSlots().find(slot=>slot.row?.id===card);
const previous=acted?.row;
const focused=document.activeElement;
if(!restoring&&acted)undo.slot=acted;
const changed=render({celebrate:celebrate?acted:null,restore:restoring&&acted?{slot:acted,id:card}:null});
if(!panel||report!==status){report(message);return;}
if(acted&&changed.includes(acted))focusSlot(acted);
else if(focused&&(!focused.isConnected||focused===$('reach-out-undo')&&focused.hidden))focusSlot(changed[0]);
const replacement=!restoring&&acted&&previous?.id!==acted.row?.id?acted.row:null;
status((celebrate?'Nice work! ':'')+message+
(replacement?' Next suggestion: '+replacement.label+'.':'')+
(!gridSlots().some(slot=>slot.row)?' No eligible suggestions remain.':''));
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
function personMenu(name,actions){
const menu=text('details','','app-person-menu'),trigger=text('summary','','ui-icon-button');
trigger.innerHTML=icons.more;trigger.title='More actions';trigger.setAttribute('aria-label','More actions for '+name);
const options=text('div','','app-person-menu-options');options.append(...actions);
menu.append(trigger,options);
menu.addEventListener('keydown',event=>{
if(event.key==='Escape'&&menu.open){event.stopPropagation();event.preventDefault();menu.open=false;trigger.focus();}});
options.addEventListener('click',event=>{
if(event.target.closest('button')){menu.open=false;if(menu.isConnected)trigger.focus({preventScroll:true});}});
return menu;}
function panelBusinessButton({tag,basis,name,id},report){
let active;
const action=button('',()=>{
const choice=preferences.directoryChoice(tag,basis);
const next=!active;
if(choice.active===next||!choice.change(next,name)){
report('Could not save the business choice. Try again.');refresh();return;}
refresh();report(next?'Marked as business.':'Marked not a business.');
});
action.className='ui-button ui-ghost';action.dataset.workspaceEdit='';
action.removeAttribute('aria-label');
if(id)action.id=id;
function refresh(){
const choice=preferences.directoryChoice(tag,basis);
active=choice.active;action.textContent=active?'Not a business':'Mark as business';
action.disabled=!choice.readable||choice.locked;}
refresh();return {action,refresh};}
function renderPersonActions(link,element,report,business){
refreshConnectionActions=null;
const mark=business?.tag&&preferences?panelBusinessButton(business,report):null;
if(!link){
if(!mark)return false;
const tools=text('div','','app-person-tools');tools.append(personMenu(business.name,[mark.action]));
element.append(tools);refreshConnectionActions=mark.refresh;return true;}
const {member}=link;
const allowed=()=>exclusionsReadable&&visibleReachOutMembers(link.candidate,exclusions).includes(member);
const actions=text('div','','app-person-actions');
const id=reachOutExclusionId(member,data.storeBacked),excluded=()=>id&&excludedIds.has(id);
const canAct=reachOut=>{
if(reachOut)load();
readExclusions();readDecisionExclusions();
if((reachOut&&!readable)||!exclusionsReadable||!decisionExclusionsReadable){
report('Could not check reach-out choices. Nothing changed. Try again.');return false;}
if(!allowed()||(reachOut&&excluded())){
report('This person is no longer eligible.');return false;}
return true;
};
const apply=(action,value,message)=>{
if(!canAct(true))return false;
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
if(!canAct(false))return;
exclude(id,!excluded(),link.candidate.id,report);
}):null;
if(toggle)toggle.className='ui-button ui-ghost';
const more=toggle||mark?personMenu(business?.name??member.name,[toggle,mark?.action].filter(Boolean)):null;
if(more)tools.append(more);
refreshConnectionActions=()=>{
const available=allowed()&&decisionExclusionsReadable,active=excluded();
methods.replaceChildren();
const safe=available&&!active?safeReachOutMethods(member.methods,blockedMethods):[];
if(safe.length)methodGroup(methods,member.name,safe,{showLabel:false,workspaceIcons:true});
done.hidden=snooze.hidden=!available||!readable||!!active;
if(toggle){
toggle.hidden=!available;toggle.textContent=active?'Restore':'Exclude';
toggle.setAttribute('aria-label',active?'Restore '+member.name+' to reach-out suggestions':'Exclude '+member.name+' from reach-out suggestions');}
mark?.refresh();if(more)more.hidden=!mark&&!available;
};
refreshConnectionActions();if(!panel&&readError)report(readError);element.append(actions);return true;
}
window.heartbeatRenderConnectionActions=(member,element,report,business)=>{
const link=byConnection.get(member?.connectionId);
renderPersonActions(link?.member===member?link:null,element,report,business);
};
window.heartbeatRenderWorkspaceActions=(item,element,report)=>{
const link=byPerson.get(data.storeBacked?item.id:item.key),tag=item.business;
return renderPersonActions(link,element,report,{tag,name:item.name,
basis:link?.member.filters.find(filter=>filter.tag===tag)?.business});};
function closePersonMenu(event){
const open=document.querySelector('.app-person-menu[open]');
if(open&&!open.contains(event.target))open.open=false;}
let pointerDown=false,pointerReset;
document.addEventListener('pointerdown',()=>{
clearTimeout(pointerReset);pointerDown=true;
},true);
document.addEventListener('pointerup',()=>{
pointerReset=setTimeout(()=>{pointerDown=false;},0);
},true);
document.addEventListener('pointercancel',()=>{pointerDown=false;},true);
document.addEventListener('keydown',()=>{pointerDown=false;},true);
document.addEventListener('click',event=>{pointerDown=false;closePersonMenu(event);});
// Collapsing the in-flow menu on pointer focus can move the target before click.
document.addEventListener('focusin',event=>{if(!pointerDown)closePersonMenu(event);});
function detailsFor(row){
const details=text('details','','reach-out-details'),summary=text('summary','Details','ui-disclosure');
summary.setAttribute('aria-label','Details for '+row.label);details.append(summary);
fillDetails(details,row);
return details;}
function fillDetails(details,row){
for(const member of row.members){
details.append(text('strong',member.name));savedMethods(details,member.methods);
if(member.connectionId){const link=text('a','View in Connections','ui-link');
link.href='connections.html#connection='+encodeURIComponent(member.connectionId);link.dataset.reachOutConnection='';details.append(link);}
if(member.tags.length)details.append(text('p','Saved tags: '+member.tags.join(', ')+'.'));
if(member.inheritedTags?.length)details.append(text('p','Included tags: '+member.inheritedTags.join(', ')+'.'));
}
if(row.household?.methods.length){
details.append(text('strong','Shared household methods'));savedMethods(details,row.household.methods);}}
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
if(!restore){status('Could not save the business choice.');return;}
undo={restoreBusiness:restore,card:row.id};readExclusions();
decisionRender(row.id,false,member.name+(choice.active?' marked not a business.':' marked as business.'));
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
catch(e){decisionExclusionsReadable=false;status('Reach-out suggestions are unavailable.');}
excludedIds=new Set(heads.map(op=>op.target[1]));
blockedMethods=reachOutBlockedMethods(data,excludedIds);
return heads;}
function fillMethods(methods,row){
const household=row.members.length>1;
const hasMethods=row.members.some(member=>member.methods.length)||row.household?.methods.length;
if(household||hasMethods){
const addMethods=(label,items,options)=>{
const line=text('div','','reach-out-method-row');methods.append(line);
methodGroup(line,label,items,options);};
for(const member of row.members)addMethods(member.name,member.methods,{showLabel:household});
if(row.household?.methods.length)addMethods('Shared household methods',row.household.methods,{shared:true});}
if(!hasMethods){const link=text('a','Review in People','ui-button reach-out-people');link.href='people.html';
methods.append(link);}}
function makeCard(row,activity,today,expanded){
const li=text('li','','reach-out-item');li.dataset.reachOutId=row.id;li.tabIndex=-1;
const household=row.members.length>1;
if(compact&&household)li.classList.add('home-reach-household');
li.setAttribute('aria-label',row.label);
const heading=text('div','','reach-out-card-heading'),portraits=text('div','','reach-out-portraits'),title=text('div','','reach-out-card-title');
portraits.setAttribute('aria-hidden','true');portraits.append(...row.members.slice(0,2).map(portrait));
const memberNames=row.members.map(member=>member.name).join(' & ');
const name=household?(row.label===memberNames?'Household':row.label):row.members[0].name;
const cardName=text(expanded?'h4':'h3',name);cardName.title=name;title.append(cardName);
if(compact){
  const open=button(name,event=>{
    if(!household&&window.heartbeatOpenWorkspacePerson?.(row.members[0].id,open))return;
    event.stopPropagation();
    const details=li.querySelector('.reach-out-more');details.open=true;details.querySelector('summary').focus();
  },'Details for '+row.label);
  open.title=row.label;open.classList.add('ui-ellipsis');cardName.replaceChildren(open);
  portraits.className=household?'ui-couple':'home-reach-portrait';
}
heading.append(portraits,title);li.append(heading);
const evidence=document.createElement('details');evidence.className='reach-out-evidence';
const datesToggle=text('summary','Contact dates','ui-disclosure');
datesToggle.setAttribute('aria-label','Contact dates and why for '+row.label);
evidence.append(datesToggle);
for(const [i,member] of row.members.entries()){
const {latest,shared,group}=activity[i];
evidence.append(correspondence(member,latest,shared,household,group));}
const reason=[row.reason,row.evidence].filter(Boolean).join('; ');
const age=text('span',reason,'reach-out-age reach-out-shared-date');age.title=reason;title.append(age);
if(data.unavailableSources?.length)evidence.append(text('p','Not loaded: '+data.unavailableSources.join(', ')+'.'));
const methods=text('div','','reach-out-methods');
fillMethods(methods,row);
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
const label=text('label',' '+member.name),input=document.createElement('input');input.className='ui-check';input.type='checkbox';input.checked=selected.includes(member);
label.prepend(input);scope.append(label);
input.addEventListener('change',()=>selectMembers(row.members.filter((_,i)=>inputs[i].checked)));return input;});}
else{
const select=text('select','','ui-select'),all=text('option','Everyone');all.value='';select.append(all);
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
return li;}
const categoryLabels={regular:'People you usually contact',reconnect:'People to reconnect with'};
function trimGrid(){
const slots=gridSlots(),last=slots.findLast(slot=>slot.row),lastTop=compact?last?.node.offsetTop:null;
let trailing=true;
for(const group of [...groups].reverse()){
for(const slot of [...group.slots].reverse()){
if(slot.row)trailing=false;
else slot.node.hidden=trailing&&(!compact||!last||slot.node.hidden||slot.node.offsetTop!==lastTop);
}
if(group.heading){
const categories=new Set(group.slots.flatMap(slot=>slot.row?[slot.row.category]:[]));
const category=categories.values().next().value??group.category;
const label=categories.size>1?'People you could reach out to':categoryLabels[category];
if(group.title.textContent!==label)group.title.textContent=label;
group.heading.hidden=trailing||!group.slots.length;
group.heading.classList.toggle('reach-out-empty-section',!categories.size);
}}
}
function addGroup(category,label){
const heading=label&&text('li','','reach-out-section');
const title=label&&text('h3',label);
if(heading){heading.setAttribute('role','presentation');heading.append(title);heading.hidden=true;list.append(heading);}
const group={category,heading,title,slots:[]};groups.push(group);return group;
}
function updateGrid(queue,today,utcToday,now,expanded,{celebrate,restore,reveal}){
const sections=expanded?Object.entries(categoryLabels):[[null,'']];
const initial=!gridInitialized;
gridInitialized=true;
if(reveal&&expanded)expandedLimit+=pageSize;
const limit=compact?3:expandedLimit;
const all=new Map(queue.map(row=>[row.id,row])),used=new Set(),changes=[],empty=[];
const slots=gridSlots(),reserved=new Map();
function reserve(slot,id){
const row=all.get(id);
if(!row||reserved.has(slot)||used.has(id))return;
reserved.set(slot,row);used.add(id);
}
if(restore&&slots.includes(restore.slot))reserve(restore.slot,restore.id);
// Review links can hide and restore a suggestion from another tab.
for(const slot of slots){
const tracked=slot.trackingRow;
if(tracked&&!tracked.members.some(member=>untrackedPeople.has(member.id))){
reserve(slot,tracked.id);slot.trackingRow=null;
}}
if(!expanded&&!reserved.size&&slots.length===limit&&slots.every(slot=>slot.row&&all.has(slot.row.id))){
const visible=new Set(slots.map(slot=>slot.row.id)),top=queue.slice(0,limit),topIds=new Set(top.map(row=>row.id));
const seats=slots.filter(slot=>!topIds.has(slot.row.id)).reverse();
for(const row of top)if(!eligibleIds.has(row.id)&&!visible.has(row.id)&&seats.length)reserve(seats.shift(),row.id);
}
eligibleIds=new Set(all.keys());
function place(slot,row,group){
if(row)used.add(row.id);
const activity=row?.members.map(member=>reachOutActivity(member,data,today,utcToday,now));
const key=row&&JSON.stringify([row.id,row.label,row.reason,row.evidence,row.category,today,activity,row.members.map(member=>member.id)]);
const methods=row&&JSON.stringify([row.members.map(member=>member.methods),row.household?.methods]);
if(slot.key!==key||slot.methods!==methods||!slot.node)changes.push({slot,row,group,activity,key,methods});
}
for(const group of groups)for(const slot of group.slots){
if(reserved.has(slot))place(slot,reserved.get(slot),group);
else if(slot.row&&all.has(slot.row.id)&&!used.has(slot.row.id))place(slot,all.get(slot.row.id),group);
else empty.push({slot,group});
}
// Give a changed household and then the newly vacated slots first pick of eligible rows.
for(const entry of empty)if(entry.slot.row){
const matches=queue.filter(row=>!used.has(row.id)&&candidateRoot(row.id)===candidateRoot(entry.slot.row.id));
const pictured=entry.slot.row.members.slice(0,2).map(member=>member.id);
const match=matches.find(row=>row.members.some(member=>pictured.includes(member.id)))??matches[0];
if(match){entry.filled=true;place(entry.slot,match,entry.group);}
}
const vacant=empty.filter(entry=>entry.slot.row).concat(empty.filter(entry=>!entry.slot.row)).filter(entry=>!entry.filled);
for(const entry of vacant){
const match=queue.find(row=>!used.has(row.id)&&(!entry.group.category||row.category===entry.group.category));
if(match){entry.filled=true;place(entry.slot,match,entry.group);}
}
for(const {slot,group,filled} of vacant)if(!filled)place(slot,queue.find(row=>!used.has(row.id)),group);
// Restore newly eligible contacts, but reveal surplus members of an existing household only on request.
const existingRoots=new Set(slots.flatMap(slot=>slot.row?[candidateRoot(slot.row.id)]:[]));
const more=queue.filter(row=>!used.has(row.id)&&(!expanded||reveal||!existingRoots.has(candidateRoot(row.id))))
  .slice(0,Math.max(0,limit-slots.length));
let firstAdded;
for(const [category,label] of sections){
const rows=category?more.filter(row=>row.category===category):more;
if(!rows.length)continue;
const tail=groups.at(-1),group=!reveal&&tail?.category===category?tail:addGroup(category,label);
for(const row of rows){
const slot={};group.slots.push(slot);place(slot,row,group);
firstAdded??=slot;
}}
if(!changes.length)return [];
const canAnimate=!initial&&!motion.matches&&typeof list.animate==='function';
const oldHeight=canAnimate?list.getBoundingClientRect().height:0;
listAnimation?.cancel();
const bounds=changes.map(({slot})=>slot.row?slot.node.getBoundingClientRect():null);
const focused=document.activeElement;
let displaced;
for(const [i,{slot,row,group,activity,key,methods}] of changes.entries()){
const old=slot.node,oldRow=slot.row,prior=bounds[i];
if(row&&oldRow&&slot.key===key){
// Exclusion can hide a shared destination without changing the peer's eligibility.
const links=old.querySelector('.reach-out-methods'),details=old.querySelector('.reach-out-details');
const hadFocus=old.contains(focused);
slot.height=prior.height;old.style.setProperty('--reach-slot-height',slot.height+'px');
links.replaceChildren();fillMethods(links,row);
while(details.lastElementChild!==details.firstElementChild)details.lastElementChild.remove();
fillDetails(details,row);
if(hadFocus&&!focused.isConnected){
const link=focused.href&&[...old.querySelectorAll('a[href]')].find(el=>el.href===focused.href);
if(link)link.focus({preventScroll:true});else displaced=slot;
}
Object.assign(slot,{row,methods});
continue;
}
if(oldRow&&old.contains(focused))displaced=slot;
if(!slot.trackingRow&&oldRow?.members.some(member=>untrackedPeople.has(member.id)))slot.trackingRow=oldRow;
const node=row?makeCard(row,activity,today,expanded):text('li','','reach-out-vacancy');
if(!row)node.setAttribute('aria-hidden','true');
if(prior?.height)slot.height=prior.height;
if(slot.height){node.style.setProperty('--reach-slot-height',slot.height+'px');if(row)node.classList.add('reach-out-sized');}
if(old)old.replaceWith(node);
else{
const next=groups.slice(groups.indexOf(group)+1).find(other=>other.heading)?.heading;
if(next)list.insertBefore(node,next);else list.append(node);
}
Object.assign(slot,{node,row,key,methods});
if(!initial)fadeCard(slot,oldRow?old:null,prior,slot===celebrate);
}
if(!initial||expanded)trimGrid();
if(reveal&&firstAdded){
focusSlot(firstAdded);firstAdded.node.scrollIntoView({block:'nearest'});
}else if(displaced)focusSlot(displaced);
if(canAnimate){
const height=list.getBoundingClientRect().height;
if(height<oldHeight)listAnimation=animate(list,[{height:oldHeight+'px'},{height:height+'px'}],180);
}
return changes.map(change=>change.slot);
}
function render(options={}){
const exclusionHeads=readDecisionExclusions(),excluded=excludedIds,reachReadable=exclusionsReadable&&decisionExclusionsReadable;
if(undoButton)undoButton.hidden=undo===null;
if(!panel){refreshConnectionActions?.();return;}
const viewedAt=new Date(),today=day(zone,viewedAt),utcToday=data.timeZone?undefined:day('UTC',viewedAt),
byHousehold=new Map(data.candidates.filter(c=>c.household).map(c=>[c.household.id,c]));
const active=(transfer?transfer.all():[]).filter(op=>['person','household'].includes(op.target[0])&&op.value!==null)
.map(op=>({target:op.target,zone:op.zone,state:JSON.parse(op.value)}));
const current=target=>target[0]==='person'||JSON.stringify(byHousehold.get(target[1])?.household.membership)===JSON.stringify(target[2]);
const paused=new Set([...untrackedPeople,...active.filter(op=>current(op.target)&&op.state.until>(op.zone&&op.zone!==zone?day(op.zone):today))
.flatMap(op=>op.target[0]==='person'?[op.target[1]]:op.target[3])]);
const expanded=!compact;
const available=reachReadable?reachOutQueue(data,state,today,exclusions,{paused,excluded,viewedAt:viewedAt.getTime(),limit:Infinity}):[];
const selectedTag=tagFilter?.value,matching=new Set();
const queue=selectedTag?available.filter(row=>{
const members=row.members.filter(member=>[...member.tags,...member.inheritedTags??[]].some(tag=>tagKey(tag)===selectedTag));
for(const member of members)matching.add(member.id);
return members.length>0;
}):available;
if(tagCount){
tagCount.hidden=!selectedTag||!reachReadable;
tagCount.textContent=matching.size+(matching.size===1?' person matches':' people match');
}
const changes=updateGrid(queue,today,utcToday,viewedAt.getTime(),expanded,options);
if(seeAll){
const moveFocus=!queue.length&&document.activeElement===seeAll;
seeAll.hidden=!queue.length;
if(moveFocus)$('reach-out-heading').focus({preventScroll:true});
}
if(showMore){
showMore.hidden=!expanded||queue.length<=gridSlots().filter(slot=>slot.row).length;
if(showMore.hidden&&document.activeElement===showMore)focusSlot(gridSlots().at(-1));
}
$('reach-out-empty').hidden=queue.length!==0||!reachReadable;
if(tagFilter)$('reach-out-empty').textContent=selectedTag?'No reach-out suggestions match this tag.':'People you might want to contact will appear here.';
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
const clear=button('Return to queue',()=>transferChange(target,'return',null,'Choice cleared.'));
clear.setAttribute('aria-label','Return '+label+' to queue');li.append(clear);decisions.append(li);}
}else for(const candidate of legacyTargets){const decision=state[candidate.id],members=exclusionsReadable?visibleReachOutMembers(candidate,exclusions):[];if(!decision||!members.length)continue;
const label=candidate.label&&members.length===candidate.members.length?candidate.label:members.map(member=>member.name).join(' & ');
const li=document.createElement('li');li.append(text('span',label+': '+(decision.kind==='snoozed'?'Snoozed':'You marked reached out on '+formatDay(decision.on))+
'; '+(decision.until>today?'returns ':'pause ended ')+formatDay(decision.until)+'. '));
const clear=button('Return to queue',()=>change(candidate.id,null,'Choice cleared.'));
clear.setAttribute('aria-label','Undo decision for '+label);li.append(clear);decisions.append(li);}
$('reach-out-decisions-label').textContent='Snoozed & reached out ('+decisions.children.length+')';
refreshConnectionActions?.();return changes;}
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
showMore?.addEventListener('click',()=>render({reveal:true}));
tagFilter?.addEventListener('change',()=>{
listAnimation?.cancel();
for(const ghost of panel.querySelectorAll('.reach-out-exiting'))ghost.remove();
list.replaceChildren();groups.length=0;gridInitialized=false;expandedLimit=pageSize;
render();
});
if(window.ResizeObserver){
let width=list.clientWidth;
new ResizeObserver(()=>{
if(list.clientWidth===width)return;
width=list.clientWidth;listAnimation?.cancel();
for(const slot of gridSlots()){
if(slot.row){
if(!slot.height)continue;
slot.height=0;slot.node.style.removeProperty('--reach-slot-height');slot.node.classList.remove('reach-out-sized');
}else slot.node.hidden=false;
}
trimGrid();
}).observe(list);
}
}
undoButton?.addEventListener('click',()=>{if(!undo)return;const previous=undo;
const report=panel?status:message=>{$('connection-action-status').textContent=message;};
if(previous.restoreBusiness){
if(!previous.restoreBusiness()){report('Could not undo the business choice.');return;}
readExclusions();
}else{
if(previous.bridge?!previous.after||!previous.bridge.save(previous.target,'undo',previous.before,day(),previous.before?previous.beforeZone:null,previous.after):!store(previous.id,previous.before)){
if(previous.bridge||!panel)report('Could not undo this choice.');return;}}
undo=null;decisionRender(previous.card,false,'Undone.',true,report,previous.slot);});
function refresh(){readError='';load();readExclusions();render();}
refresh();
document.addEventListener('heartbeat-chart-identities',()=>{if(readExclusions())render();});
window.addEventListener('storage',event=>{if(transfer||event.key===null||event.key.startsWith(data.namespace)||
event.key.startsWith('heartbeat.decisionOps.v2:')||data.trackingScope&&event.key.startsWith(data.trackingScope))refresh();
else if((event.key==='heartbeat.chartEdits.v1'||event.key===NUMBERS_KEY)&&readExclusions())render();});
window.addEventListener('focus',refresh);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
})();`;

const REACH_OUT_SCRIPT = reachOutScript(false), STORE_REACH_OUT_SCRIPT = reachOutScript(true);

const HOME_REACH_STYLE = `
.home-reach{margin-bottom:0;padding:0;overflow-wrap:anywhere}
.home-reach .reach-out-heading{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:var(--space-2);
min-height:0;margin-bottom:var(--space-3)}
.home-reach .reach-out-caption{margin:0}.home-reach .reach-out-heading a{white-space:nowrap}
.home-reach .reach-out-heading a[hidden]{display:block!important;visibility:hidden}
.home-reach .reach-out-list{grid-template-columns:repeat(3,minmax(0,1fr));align-items:stretch}
.home-reach .reach-out-item,.home-reach .reach-out-exiting{display:flex;flex-direction:column;gap:var(--space-3);min-height:192px}
.home-reach .reach-out-card-heading{gap:var(--space-3)}.home-reach-portrait .ui-avatar{--avatar-size:44px}
.home-reach .reach-out-card-title{flex:1}.home-reach .reach-out-card-title h3{font-size:var(--text-body)}
.home-reach .reach-out-card-title button{display:block;width:100%;padding:0;background:transparent;border:0;min-height:20px;
font-weight:700;color:var(--text);font-size:inherit;text-align:left;line-height:1.3}
.home-reach .reach-out-card-title h3:focus-within{overflow:visible}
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
.home-reach .reach-out-item,.home-reach .reach-out-exiting{min-height:0}
.home-reach .reach-out-card-title button{min-height:var(--control)}
.home-reach .reach-out-heading{margin-bottom:var(--space-1)}
.home-reach .reach-out-heading a{display:inline-flex;align-items:center;justify-content:center;
min-inline-size:var(--control);min-height:var(--control)}
}
.home-reach .reach-out-item.reach-out-sized{display:grid;grid-template-rows:auto minmax(0,1fr) auto;min-height:0}
.home-reach .home-reach-household.reach-out-sized{grid-template-columns:minmax(0,1fr) auto}
.home-reach .home-reach-household.reach-out-sized>:is(.reach-out-card-heading,[data-reach-out-done]){grid-column:1/-1}
.home-reach .home-reach-household.reach-out-sized>.home-reach-tools{border:0;padding:0}
.home-reach .reach-out-sized .home-reach-tools{min-height:0}
.home-reach .reach-out-sized .reach-out-methods{max-height:100%;align-content:start}
`;

const REACH_OUT_STYLE = `.reach-out-panel{--reach-surface:var(--surface);--reach-line:var(--line);--reach-muted:var(--muted);
--reach-accent:var(--accent);--reach-target:var(--icon-button);--reach-button:var(--control);
position:relative;margin-bottom:var(--space-section);overflow-wrap:anywhere}
.reach-out-heading{display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:44px}
.reach-out-heading h2{margin:0;font-size:16px}
.reach-out-heading-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px}
.reach-out-heading-actions button[hidden]{display:block!important;visibility:hidden}
.reach-out-caption{margin:4px 0 12px;color:var(--reach-muted)}
.reach-out-list{display:grid;align-content:start;align-items:start;gap:var(--space-grid);margin:0;padding:0;list-style:none;overflow-anchor:none;
grid-template-columns:repeat(auto-fill,minmax(min(100%,max(14rem,calc((100% - 2 * var(--space-grid)) / 3))),1fr))}
.reach-out-item,.reach-out-exiting{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0;padding:var(--space-card);
border:1px solid var(--reach-line);border-radius:var(--radius-panel);background:var(--reach-surface);color:var(--text);
box-shadow:var(--shadow-card)}
.reach-out-item{position:relative}
.reach-out-item,.reach-out-vacancy{height:var(--reach-slot-height,auto)}
.reach-out-item.reach-out-sized{grid-template-rows:auto minmax(0,1fr) auto}
.reach-out-sized .reach-out-methods{min-height:0;overflow:auto;overflow-wrap:anywhere;
padding:4px;margin:-4px;outline-offset:-2px}
.reach-out-item:has(.reach-out-menu[open]){z-index:2}
.reach-out-exiting{position:absolute;top:var(--ghost-top);left:var(--ghost-left);width:var(--ghost-width);height:var(--ghost-height);pointer-events:none;overflow:hidden;z-index:1}
.reach-out-sparks{position:absolute;inset:36% 0 auto;text-align:center;color:#244634;font-size:2rem;font-weight:800;
text-shadow:0 0 12px #fffdf9;animation:reach-out-pop 370ms ease-out both}
@keyframes reach-out-pop{from{opacity:0;transform:scale(.55)}35%{opacity:1;transform:scale(1.18)}to{opacity:0;transform:translateY(-20px) scale(1)}}
@media(prefers-reduced-motion:reduce){.reach-out-sparks{animation:none}}
.reach-out-card-heading{display:flex;gap:12px;align-items:center}.reach-out-card-title{flex:1;min-width:0}
.reach-out-card-title :is(h3,h4){margin:0;font-size:14px;font-weight:600}
.reach-out-portraits{display:flex;flex:none}.reach-out-portrait{position:relative;display:grid;place-items:center;
width:40px;height:40px;border:2px solid var(--reach-surface);border-radius:50%;background:#5a7997;color:#fff;font-size:15px;font-weight:700;overflow:hidden}
.reach-out-portrait[data-hue="1"]{background:#607d64}.reach-out-portrait[data-hue="2"]{background:#8b6b96}
.reach-out-portrait[data-hue="3"]{background:#4c7f81}.reach-out-portrait[data-hue="4"]{background:#6074ae}
.reach-out-portrait+.reach-out-portrait{margin-inline-start:-5px}
.reach-out-portrait img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.reach-out-card-title :is(h3,h4),.reach-out-age,.reach-out-method-row strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.reach-out-section{grid-column:1/-1}
.reach-out-empty-section{visibility:hidden}
.reach-out-section h3{margin:0;font:inherit;font-weight:600}
.reach-out-age{display:block;margin-top:2px;font-size:12.5px;color:var(--reach-muted);line-height:1.3}
.reach-out-age.reach-out-shared-date{white-space:normal;overflow-wrap:anywhere}
.reach-out-contact-line{display:block;overflow-wrap:anywhere}
.reach-out-panel :is(button,summary,select,.reach-out-people){min-height:var(--reach-button)}
.reach-out-menu-content label{cursor:pointer}
.reach-out-menu-content label:hover{background:var(--sunken)}
.reach-out-item details,.reach-out-exiting details{min-width:0;margin:0}
.reach-out-item details p{margin:6px 0}
.reach-out-heading-actions button,.reach-out-people,.reach-out-controls>button,.reach-out-snooze button{white-space:nowrap}
#reach-out-show-more{margin-block-start:var(--space-grid);color:var(--reach-accent);border-color:var(--accent-line);font-weight:600}
.reach-out-people{display:inline-flex;align-items:center;text-decoration:none;color:var(--reach-accent)}
.reach-out-controls{display:flex;align-items:center;gap:var(--space-2);border-top:1px solid var(--line-soft);padding-top:var(--space-2)}
[data-workspace-page="reach-out"] .reach-out-controls{padding-top:var(--space-1)}
.reach-out-panel [data-reach-out-done]{display:inline-flex;align-items:center;gap:6px;margin-inline-end:auto;
color:var(--reach-accent);border-color:var(--accent-line);font-weight:600;text-align:start}
.reach-out-panel [data-reach-out-done]:disabled{opacity:.55}
.reach-out-panel summary.reach-out-icon{min-width:var(--reach-target);min-height:var(--reach-target)}
.reach-out-action-icon{flex:none}
.reach-out-menu:not([open])>.reach-out-menu-content{display:none}
.reach-out-menu-content{position:absolute;inset-block-start:calc(100% - 4px);inset-inline:8px;display:grid;gap:4px;max-height:min(55vh,24rem);
overflow:auto;padding:8px;border:1px solid var(--reach-line);border-radius:12px;background:var(--reach-surface);box-shadow:0 6px 16px #39352824;font-size:13px}
.reach-out-snooze .reach-out-menu-content{inset-inline-start:auto;display:flex;flex-wrap:wrap}
.reach-out-menu-content>button{text-align:start}
.reach-out-menu-content summary,.reach-out-decisions>summary{color:var(--text-2)}
.reach-out-menu-content fieldset{min-width:0;margin:0;padding:4px 8px;border:1px solid var(--reach-line);border-radius:12px}
.reach-out-menu-content fieldset label{display:flex;align-items:center;gap:6px;min-height:var(--reach-button)}
.reach-out-menu-content .ui-check{margin:0}
.reach-out-menu-content .ui-select{max-width:100%}
.reach-out-methods{display:grid;justify-items:start;gap:4px;min-width:0}
.reach-out-method-row{display:flex;align-items:center;gap:6px;width:100%;min-width:0}
.reach-out-method-row strong{flex:1 1 5rem;min-width:0;color:var(--text-2);font-size:var(--text-small);font-weight:600}
.reach-out-method-links{display:flex;align-items:center;flex-wrap:wrap;gap:4px;min-width:0}
.reach-out-method-row strong+.reach-out-method-links{flex:0 1 auto;justify-content:flex-end}
.reach-out-panel .reach-out-method-links a{display:inline-flex;align-items:center;justify-content:center;gap:4px;padding-inline:6px;
width:auto;min-width:var(--reach-target);min-height:var(--reach-target);max-width:100%;color:var(--text-2);font-size:var(--text-caption);font-weight:600;text-decoration:none}
${CONTACT_METHOD_STYLE}
.reach-out-panel .contact-method-icon{color:inherit}
.contact-method-icon+span{min-width:0}
.reach-out-details strong{display:block;margin-top:6px}
.reach-out-details [data-reach-out-connection]{display:inline-flex;align-items:center;min-height:44px}
.reach-out-saved-methods{margin:4px 0;padding-inline-start:20px;overflow-wrap:anywhere}
.reach-out-decisions,.reach-out-help{margin:4px 0 0}.reach-out-decisions ul{padding-left:18px}.reach-out-decisions li{margin:8px 0}
#reach-out-status{font-size:var(--text-small);margin:8px 0}
#reach-out-status:empty,#reach-out-backup-status:empty{margin:0}#reach-out-empty{margin:8px 0}
@media(width < 900px){.reach-out-panel{padding:12px}
.reach-out-list{grid-template-columns:minmax(0,1fr)}
.reach-out-item,.reach-out-exiting{padding:12px;row-gap:4px}}
@media(max-width:360px){
body[data-workspace-page="reach-out"]>main{padding-inline:8px}
.reach-out-panel,.reach-out-item,.reach-out-exiting{padding:8px}}
@media(prefers-reduced-motion:reduce){.reach-out-panel *{transition:none}}`;

export { reachOutPanel, reachOutBackup, REACH_OUT_SCRIPT, STORE_REACH_OUT_SCRIPT, REACH_OUT_STYLE, HOME_REACH_STYLE };
