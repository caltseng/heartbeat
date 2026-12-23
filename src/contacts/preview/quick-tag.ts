import { QUICK_TAG_HASH } from '../model/triage-sync-protocol.ts';
import { icon } from './workspace-ui.ts';

const QUICK_TAG_STYLE = `
#quick-tag{--control:44px;--icon-button:44px;position:relative;overflow-wrap:anywhere}
#quick-tag h2,#quick-tag h3{margin:0}
#quick-tag input,#quick-tag select,#quick-tag a{max-width:100%}
.quick-top,.quick-controls{display:flex;gap:var(--space-2);flex-wrap:wrap;align-items:center}
.quick-top{justify-content:space-between;margin-bottom:var(--space-3)}
.quick-tools{display:flex;align-items:center;gap:var(--space-2)}
.quick-round{display:flex;align-items:center;gap:var(--space-2);min-width:0}
.quick-round label{flex:none}
.quick-round select{width:auto;min-width:0;min-height:var(--control);padding:var(--space-1) var(--space-2)}
#quick-progress,.quick-card p{margin:4px 0}
#quick-progress{min-inline-size:16ch;font-variant-numeric:tabular-nums}
.quick-deck{position:relative;isolation:isolate;overflow-anchor:none}
.quick-card{position:relative;overflow:hidden}
#quick-card,#quick-recap,.quick-card-body{touch-action:pan-y pinch-zoom}
.quick-card-body{block-size:clamp(240px,45dvh,410px);overflow:auto;
scrollbar-gutter:stable;overflow-anchor:none}
.quick-card.quick-exit{position:absolute;inset:0 0 auto;z-index:1;pointer-events:none}
#quick-tag:has(.quick-exit) :is(#quick-card,#quick-recap,#quick-undo){pointer-events:none}
.quick-person{display:flex;align-items:center;gap:var(--space-3)}
.quick-person div{min-width:0;flex:1}
.quick-person h2,#quick-activity{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#quick-avatar{--avatar-size:56px}
.quick-recognition{display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center;margin-top:var(--space-2)}
#quick-details{flex:1;min-width:0}
#quick-contact:empty{display:none}#quick-contact{margin-bottom:var(--space-2);max-inline-size:36rem}
#quick-contact .ci-row,#quick-contact .ci-postal>summary{min-height:28px}
#quick-contact .ci-value{font-size:var(--text-small)}
#quick-tag #quick-contact .ui-icon-button{--icon-button:28px;width:28px;min-height:28px}
.quick-flags{display:flex;gap:var(--space-1);margin-inline-start:auto}
.quick-flag[aria-pressed="true"]{background:var(--accent-soft);border-color:var(--accent);color:var(--accent)}
.quick-flag .quick-badge{display:none;position:absolute;inset:auto 3px 3px auto;width:12px;height:12px}
.quick-flag[aria-pressed="true"] .quick-check,.quick-flag.suggested[aria-pressed="false"] .quick-sparkle{display:block}
.quick-flag{position:relative}
.quick-disclosure{font-size:var(--text-small);margin:0}
.quick-disclosure summary{display:flex;align-items:center;gap:var(--space-2);min-height:var(--control);
width:fit-content;cursor:pointer;color:var(--text-2);border-radius:var(--radius-button);list-style:none}
.quick-disclosure summary::-webkit-details-marker{display:none}
.quick-disclosure summary:is(:hover,:active){background:var(--sunken)}
.quick-disclosure[open]>summary>.ui-icon:last-child{transform:rotate(90deg)}
.quick-disclosure ul{margin:0 0 var(--space-2);padding-inline-start:20px}
.quick-top>.quick-tools{margin-inline-start:auto}
#quick-help{position:relative}
#quick-help summary{width:var(--icon-button);justify-content:center}
.quick-help-panel{position:absolute;z-index:3;inset:100% 0 auto auto;width:min(270px,calc(100vw - 32px));
padding:var(--space-3);background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-input);
box-shadow:var(--shadow-card);color:var(--text-2)}
.quick-help-panel ul{margin:var(--space-2) 0 0}
.quick-tag-picker,.quick-footer{border-top:1px solid var(--line-soft);margin-top:var(--space-3);padding-top:var(--space-3)}
.quick-tag-picker .quick-tag-line{margin:0 0 var(--space-2);font-weight:600}
.quick-tag-tools{display:flex;gap:var(--space-2);align-items:center}
#quick-filter{flex:0 1 320px;min-width:0;min-height:var(--control);padding:var(--space-2) var(--space-3)}
.quick-tags{display:flex;flex-wrap:wrap;gap:var(--space-2);margin-top:var(--space-3)}
.quick-tags kbd{display:none}
#quick-tag:has(#quick-help[open]) .quick-tags kbd{display:inline}
#quick-tag .tag-choice{min-height:28px;min-width:28px}
#quick-tag .tag-choice .ui-icon{width:16px;height:16px;flex:none}
#quick-tag .tag-choice:is([aria-pressed="true"],.suggested)::before{display:none}
#quick-tag :is(.tag-choice,.quick-flag).suggested[aria-pressed="false"]{background:var(--surface);border-color:var(--warm);color:var(--text)}
#quick-tag :is(.tag-choice,.quick-flag).suggested[aria-pressed="false"]:is(:hover,:active){background:var(--warm-soft);border-color:var(--warm)}
#quick-tag .tag-choice[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
#quick-tag .tag-choice[aria-pressed="true"]:is(:hover,:active){background:var(--accent-hover)}
#quick-tag #quick-household-offer .primary{background:var(--accent-soft);color:var(--accent);border-color:var(--accent-line)}
#quick-tag #quick-household-offer .primary:hover{border-color:var(--accent)}
.quick-decisions{margin-inline-start:auto;flex-wrap:wrap;justify-content:flex-end}
#quick-accept{white-space:nowrap}
/* Keep the action row in place without exposing the unavailable button. */
.quick-accept[hidden]{display:inline-flex!important;visibility:hidden}
#quick-stop{white-space:nowrap}
#quick-done{min-height:var(--control);min-inline-size:84px}
.quick-links{display:inline-flex;align-items:center;min-height:var(--control);padding:var(--space-1) var(--space-2)}
.quick-notice{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);
max-inline-size:min(28rem,calc(100% - 24px));box-shadow:var(--shadow-card)}
.quick-notice button{margin:0;min-block-size:var(--control)}
@media(min-width:1360px){.quick-notice{max-inline-size:20rem}}
@media(max-width:899px){
body[data-workspace-page="triage"]:has(#quick-tag:not([hidden])) .app-main-head{display:none}
body:has(#quick-tag:not([hidden])) main .notice:has(.review-links-action){padding:0 var(--space-3)}
body:has(#quick-tag:not([hidden])) main .review-links-action{display:inline-flex;align-items:center;min-height:var(--control)}
body:has(#quick-tag:not([hidden])) .app-sidebar:not(.app-nav-open)
 .app-sheet-status[data-save-status] > :is(button,p){display:none}
#quick-tag{--quick-banner-space:0px}
main:has(.review-links-action) #quick-tag{--quick-banner-space:60px}
.quick-card-body{block-size:calc(clamp(160px,40dvh - 84px - var(--quick-banner-space),378px) - var(--quick-action-row,0px))}
#quick-contact{margin:var(--space-2) 0 0}
.quick-notice #quick-message{flex-basis:100%;max-block-size:3lh;overflow:auto;overflow-wrap:anywhere}
#quick-tag .tag-choice{min-height:44px;min-width:44px}
#quick-tag #quick-contact .ui-icon-button{width:44px;min-height:44px}
}
@media(max-width:575px){
/* Reserve space when decision buttons wrap below the icon controls. */
#quick-tag{--quick-action-row:calc(var(--control) + var(--space-2))}
.quick-tag-picker{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);align-items:center;gap:0 var(--space-2);
margin-top:var(--space-2);padding-top:var(--space-2)}
.quick-tag-picker .quick-tag-line{margin:0}
.quick-tags,#quick-suggestion-status{grid-column:1/-1}
.quick-tags{margin-top:var(--space-2)}
}
@media(max-width:479px){
body:has(#quick-tag:not([hidden])) main .notice:has(.review-links-action){margin-block:0 var(--space-1)}
main:has(.review-links-action) #quick-tag{--quick-banner-space:42px}
}
@media(min-width:360px) and (max-width:899px){
.quick-notice #quick-message{flex:1 1 0;min-inline-size:0}
}
`;

function quickTagPanel(faith: boolean): string {
  return `<section id="quick-tag" role="tabpanel" aria-labelledby="tag-quick-link" hidden>
<div class="quick-top"><div class="quick-round"><label for="quick-round">Round</label><select class="ui-select" id="quick-round">
<option value="easiest" selected>Easiest first</option><option value="recent">Recent people</option><option value="active">Untagged with lots of activity</option>
${faith ? '<option value="faith">Christian status</option>' : ''}<option value="random">Random 10</option></select></div>
<p id="quick-progress" class="muted"></p>
<div class="quick-tools"><button class="ui-button tag-button" type="button" id="quick-stop">Finish round</button>
<details id="quick-help" class="quick-disclosure"><summary class="ui-icon-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts">?</summary>
<div class="quick-help-panel"><strong>Keyboard shortcuts</strong>
<ul>
<li>1–9 and Shift+1–9: choose tags</li><li>R: repeat last tags</li><li>A: accept suggestions and go to the next person</li>
${faith ? '<li>C: toggle Christian</li>' : ''}<li>B: toggle Business</li><li>Space or Enter: Done or Next</li>
<li>Left arrow: previous</li>
<li>S: skip</li><li>Z: undo</li><li>H: tag household too</li></ul></div></details></div></div>
<div class="quick-deck">
<article id="quick-card" class="quick-card card" aria-labelledby="quick-name" hidden>
<div class="quick-person"><span id="quick-avatar" class="ui-avatar" aria-hidden="true"></span>
<div><h2 id="quick-name" tabindex="-1"></h2><p id="quick-activity" class="muted"></p></div>
<button class="ui-icon-button" type="button" id="quick-look" title="View contact details" aria-label="View contact details">${icon('users')}</button></div>
<div id="quick-card-body" class="quick-card-body"><div id="quick-contact"></div>
<div class="quick-recognition"><div id="quick-details"></div>
<div class="quick-flags" role="group" aria-label="Contact markers">
${faith ? `<button class="ui-icon-button quick-flag" type="button" id="quick-faith" aria-keyshortcuts="C">${icon('cross')}${flagBadge('check')}${flagBadge('sparkle')}</button>` : ''}
<button class="ui-icon-button quick-flag" type="button" id="quick-business" aria-keyshortcuts="B">${icon('briefcase')}${flagBadge('check')}</button></div></div>
<div id="quick-chat-slot"></div>
<div class="quick-tag-picker"><p id="quick-tag-line" class="quick-tag-line" tabindex="-1"></p>
<div class="quick-tag-tools">
<input class="ui-input" id="quick-filter" type="search" autocomplete="off" aria-label="Find a tag" placeholder="Find a tag" aria-controls="quick-chips">
</div>
<p id="quick-suggestion-status" class="muted" role="status" hidden></p>
<div id="quick-chips" class="quick-tags" role="group" aria-label="Friendship tags"></div>
</div>
<div id="quick-household-offer" class="tag-household" role="group" aria-label="Tag household too" hidden></div>
</div>
<div class="quick-controls quick-footer">
<div class="quick-tools" id="quick-card-actions">
<button class="ui-icon-button" type="button" id="quick-previous" title="Previous" aria-label="Previous" aria-keyshortcuts="ArrowLeft" disabled>${icon('previous')}</button>
<button class="ui-icon-button" type="button" id="quick-repeat" aria-label="Repeat last" aria-keyshortcuts="R">${icon('repeat')}</button>
<button class="ui-icon-button" type="button" id="quick-undo" title="Undo (Z)" aria-label="Undo" aria-keyshortcuts="Z" disabled>${icon('undo')}</button>
<button class="ui-icon-button" type="button" id="quick-skip" title="Skip (S)" aria-label="Skip" aria-keyshortcuts="S">${icon('skip')}</button></div>
<div class="quick-tools quick-decisions">
<button class="ui-button ui-primary quick-accept" type="button" id="quick-accept" aria-keyshortcuts="A" title="Accept suggestions and Done (A)" hidden>Accept suggestions and Done</button>
<button class="ui-button ui-primary" type="button" id="quick-done" aria-keyshortcuts="Space Enter">${icon('check')}Done</button></div></div>
</article></div>
<div id="quick-recap" class="card" hidden><h2 id="quick-finish" tabindex="-1">Round recap</h2><p id="quick-summary"></p>
<ul id="quick-changes" aria-label="Tag changes by person"></ul>
<div class="quick-controls" id="quick-recap-actions">
<button class="ui-button tag-button" type="button" id="quick-restart">Keep going</button>
${faith ? `<button class="ui-button ui-primary tag-button primary" type="button" id="quick-save" aria-describedby="quick-save-privacy">Prepare Sheet changes</button>
<button class="ui-button tag-button" type="button" id="quick-connect" hidden>Set up Sheet saving</button>
<a class="ui-link quick-links" id="quick-review" href="#tag-sync">Review Sheet changes</a>
<a class="ui-link quick-links" id="quick-conflicts" href="#tag-queue-drafts" hidden>Review conflicts in All tags</a>` : ''}
</div>
${faith ? '<p id="quick-save-privacy" class="muted">May include private status choices.</p>' : ''}
</div>
<div id="quick-notice" class="tag-toast quick-notice" hidden>
<span id="quick-message" role="status"></span>
<button id="quick-retry" class="ui-button tag-button" type="button" hidden>Retry</button>
<button id="quick-open" class="ui-button tag-button" type="button" hidden>Open</button>
<button id="quick-dismiss" class="ui-icon-button" type="button" title="Dismiss" aria-label="Dismiss">${icon('x')}</button>
</div>
<template id="quick-chip-sparkle">${icon('sparkle')}</template>
<template id="quick-chat-icon">${icon('chev')}</template>
</section>`;
}

function flagBadge(name: 'check' | 'sparkle') {
  return icon(name).replace('class="ui-icon"', `class="ui-icon quick-badge quick-${name}"`);
}

// This fragment runs inside the triage script so its actions use the same draft, Undo, and business state.
const QUICK_TAG_SCRIPT = `
const quick=$('quick-tag'),quickTab=$('tag-quick-link'),allTab=$('tag-all-tab'),allTags=$('friendship-tags');
const tabs=[quickTab,allTab],quickHash=${JSON.stringify(QUICK_TAG_HASH)};
let requestedTabHash=null;
const syncBanner=$('tag-sync-banner'),helperReady=()=>syncBanner?.dataset.state==='ready';
const helperWaiting=()=>syncBanner?.dataset.state==='waiting-for-approval';
const helperPaused=()=>['not-sent','unverified'].includes(syncBanner?.dataset.state);
let quickMessage='',retrying=false;
const quickFailures=new Map(),draftFailures=new Map(),quickEdited=new Set(),dismissedFailures=new Map();
const quickName=id=>byId.get(id)?.name||'Unnamed contact';
const sheetMode=document.querySelector('[data-tag-sheet-mode]');
const staticSaveLabel=document.querySelector('[data-save-status]')?null:$('tag-quick-save-status');
function quickFailure(id,retry,text=statusMessage,failedDraft=false,rollback){
(failedDraft?draftFailures:quickFailures).set(id,{text,retry,rollback});
window.heartbeatSaving?.changed();drawQuickNotice();
}
function pruneDraftFailures(){
for(const [id,{rollback}] of draftFailures)
if(rollback?!undo.includes(rollback):!unsaved.has(id))draftFailures.delete(id);
}
function sheetFailure(id){
const state=syncState(id);
return ['retry','not-sent','conflict','unverified'].includes(state?.state)?state:null;
}
function drawQuickNotice(){
pruneDraftFailures();
if(staticSaveLabel){
const count=new Set([...quickFailures.keys(),...draftFailures.keys(),...[...quickEdited].filter(sheetFailure)]).size;
staticSaveLabel.textContent=count?count+(count===1?' change':' changes')+' not saved':'';
staticSaveLabel.hidden=!count;
sheetMode.hidden=!!count;
}
const failureKey=failure=>Object.hasOwn(failure,'retry')?failure:JSON.stringify([failure.state,failure.marker,failure.key,failure.message]);
let id,failure;
for(const contact of new Set([...quickFailures.keys(),...draftFailures.keys(),...quickEdited])){
const failures=[quickFailures.get(contact),draftFailures.get(contact),sheetFailure(contact)].filter(Boolean);
const dismissed=dismissedFailures.get(contact);
if(dismissed){
const pendingKeys=new Set(failures.map(failureKey));
for(const key of dismissed)if(!pendingKeys.has(key))dismissed.delete(key);
if(!dismissed.size)dismissedFailures.delete(contact);
}
const next=failures.find(entry=>!dismissed?.has(failureKey(entry)));
if(next){id=contact;failure=next;break;}
}
const conflict=['conflict','unverified'].includes(failure?.state);
const text=failure?quickName(id)+': '+(failure.text||failure.message||'Could not save this change.'):quickMessage;
const line=$('quick-message'),toast=$('quick-notice'),retry=$('quick-retry'),open=$('quick-open');
if(line.textContent!==text)line.textContent=text;
toast.hidden=!text;
retry.hidden=!failure||conflict||failure.retry===null;
open.hidden=!failure;
retry.disabled=retrying;
retry.onclick=async()=>{
if(retrying||retry.hidden)return;
const hadFocus=toast.contains(document.activeElement);
quickMessage='';
retrying=true;drawQuickNotice();
try{
if(failure.retry)await failure.retry();
else await window.heartbeatSheetSync?.();
}finally{
retrying=false;window.heartbeatSaving?.changed();drawQuickNotice();
if(hadFocus&&toast.hidden&&document.activeElement===document.body)
$(quickCard.hidden?'quick-finish':'quick-name').focus({preventScroll:true});
}};
open.onclick=()=>{
if(!conflict&&window.heartbeatOpenWorkspacePerson?.(id,open))return;
location.hash='#tag-queue-drafts';
};
$('quick-dismiss').onclick=()=>{
if(failure){
const dismissed=dismissedFailures.get(id)??new Set();
dismissed.add(failureKey(failure));dismissedFailures.set(id,dismissed);
}
message('');
$(quickCard.hidden?'quick-finish':'quick-name').focus({preventScroll:true});
};
}
const message=text=>{quickMessage=text;drawQuickNotice();};
let round=[],at=0,finished=false,started=false,ghost=null;
// The round advances at the frontier; back inspects an earlier card without moving it.
let back=null,seen=new Set(),results=new Map();
let historyQuick=[],initialTags=new Map(),edited=new Set(),shown,lastCompletion=null;
let shownSuggestions;
const quickFilter=$('quick-filter'),quickCard=$('quick-card');
const quickHelp=$('quick-help'),undoButton=$('quick-undo'),acceptButton=$('quick-accept');
const previousButton=$('quick-previous'),doneButton=$('quick-done'),quickRecap=$('quick-recap');
const doneIcon=doneButton.firstElementChild,nextIcon=$('quick-chat-icon').content.firstElementChild.cloneNode(true);
const reduceQuickMotion=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const rememberTags=id=>{if(!initialTags.has(id))initialTags.set(id,new Map(explicit(id).map(tag=>[tagKey(tag),tag])));};
function items(list,values){list.replaceChildren();for(const value of values){
const li=document.createElement('li');li.textContent=value;list.append(li);}}
function recap(businesses){
const changes=[];
for(const id of edited)if(businesses&&!businesses.has(id)&&!unsaved.has(id)){
const before=initialTags.get(id),after=new Map(explicit(id).map(tag=>[tagKey(tag),tag]));
const added=[...after].filter(([key])=>!before.has(key)).map(([,tag])=>tag);
const removed=[...before].filter(([key])=>!after.has(key)).map(([,tag])=>tag);
const previous=new Set(resolve([...before.values()]).effective.map(tagKey));
const included=resolve([...after.values()]).inherited.filter(({tag})=>!previous.has(tagKey(tag))).map(({tag})=>tag);
if(added.length||removed.length)changes.push((byId.get(id).name||'Unnamed contact')+': '+
[added.length&&added.join(', '),included.length&&'Included '+included.join(', '),removed.length&&'Removed '+removed.join(', ')].filter(Boolean).join('; ')+
(awaitingDone(id)?' (not finished)':''));}
const skipped=[...results.values()].filter(result=>result.kind==='skip').length;
$('quick-summary').textContent=(changes.length===0?'No tag changes':changes.length===1?'Tags changed for 1 person':
'Tags changed for '+changes.length+' people')+(skipped?' · '+skipped+' skipped':'')+'.';
items($('quick-changes'),changes);
quickSyncStatus(businesses);}
const roundDrafts=businesses=>sheetDrafts(businesses).filter(id=>edited.has(id)&&!verifying(id));
const roundDone=()=>completedIds(new Set(round));
function quickSyncStatus(businesses){
if(!data.faithReview)return;
const ready=helperReady(),paused=helperPaused(),ids=businesses?[...edited].filter(id=>!businesses.has(id)):[];
const waiting=helperWaiting();
$('quick-save').textContent=ready||waiting?'Queue Sheet changes':'Prepare Sheet changes';
$('quick-save').disabled=waiting||!roundDrafts(businesses).length&&(ready||!roundDone().length);
$('quick-connect').hidden=ready||waiting||!syncBanner;
$('quick-connect').textContent=paused?'Review Sheet saving':'Set up Sheet saving';
$('quick-review').hidden=ready||waiting;
$('quick-conflicts').hidden=!ids.some(hasConflict);
}
const pruneHistory=()=>{historyQuick=historyQuick.filter(({u})=>!u||undo.includes(u));};
const quickLine=(text,className='muted')=>{const line=document.createElement('p');line.className=className;line.textContent=text;return line;};
// Every saved email, phone and postal address as readable text, with Email, Text, Call and Copy actions.
function quickContact(p,name){
return window.heartbeatContactInfo?.render({methods:p.saved??[],postal:p.postal??[]},name,
{empty:false,label:'Contact info for '+name})??null;}
function quickChats(p){
const named=(p.shared??[]).map(i=>data.sharedChats[i]),more=p.sharedMore??0,count=named.length+more;
if(!count)return null;
const details=document.createElement('details'),summary=document.createElement('summary'),list=document.createElement('ul');
details.className='quick-disclosure';summary.className='ui-disclosure';details.id='quick-chats';list.className='muted';
summary.append('In '+count+' group chat'+(count===1?'':'s'),$('quick-chat-icon').content.cloneNode(true));
const names=named.map(([name,source])=>name+' ('+source+')');
if(more)names.push(more+(named.length?' more':'')+' group chat'+(more===1?'':'s'));
items(list,names);details.append(summary,list);return details;}
function quickActivity(p){
if(!p.activity)return 'Last contact unknown';
const {day,asOf,source,group,nameMatched,exactName}=p.activity;
const date=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC',
...(day.slice(0,4)!==asOf.slice(0,4)&&{year:'numeric'})}).format(new Date(day));
return (group?'Contacted in a group':nameMatched&&!exactName?'Possible contact':'Contacted')+' '+date+' on '+source;}
const repeatTags=()=>lastCompletion&&lastCompletion.id!==shown&&done(lastCompletion.id)&&reviewRevision(lastCompletion.id)===lastCompletion.revision?
explicit(lastCompletion.id):[];
const preparedPeople=new Map();
function prepareQuickPerson(id){
if(preparedPeople.has(id))return preparedPeople.get(id);
const p=byId.get(id),name=p.name||'Unnamed contact';
const recognition={
name,initials:tagInitials(p),
activity:quickActivity(p),image:null,contact:quickContact(p,name),chats:quickChats(p)};
if(p.photo){
// Lists use the 96 px thumbnail; the larger Quick tag portrait uses its 192 px sibling.
const image=new Image();image.alt='';image.src=p.photo.replace(/\\.96\\.jpg$/,'.192.jpg');
image.addEventListener('error',()=>image.remove(),{once:true});
recognition.image=image;
// Decode the next portrait before inserting it, with initials as the fallback.
image.decode().catch(()=>image.remove());}
preparedPeople.set(id,recognition);
return recognition;}
const canShow=(id,businesses)=>!businesses.has(id)&&!state.skipped.includes(id)&&!done(id);
function historyStep(from,delta,businesses){
for(let i=from+delta;i>=0&&i<round.length&&(i<at||i===at&&finished);i+=delta)
if(seen.has(i)&&!businesses.has(round[i])&&(!state.skipped.includes(round[i])||results.get(i)?.kind==='skip'))return i;
return null;}
const historyStart=()=>back??(finished?at+1:at);
const skipChoices=id=>JSON.stringify([explicit(id),savedFaith(id),reviewOf(id)]);
function needsQuickDone(id){
if(back===null)return true;
if(done(id))return false;
const result=results.get(back);
return unsaved.has(id)||(result?.kind==='skip'?result.choices!==skipChoices(id):awaitingDone(id));}
function previousQuick(){
if(quick.hidden||previousButton.disabled)return;
const businesses=businessIds(true);
if(!businesses){message(statusMessage);return;}
const step=historyStep(historyStart(),-1,businesses);
if(step===null)return;
ghost?.remove();back=step;message('');drawQuick(true);}
function forwardQuick(businesses){
back=historyStep(back,1,businesses);drawQuick(true);}
function quickChips(id,suggested=suggestedChips(id)){
const name=byId.get(id).name||'Unnamed contact',mine=explicit(id),tags=new Set(mine.map(tagKey)),inherited=inheritedByKey(mine);
const chips=$('quick-chips'),previous=document.activeElement?.dataset.quickTag,filter=tagKey(quickFilter.value.trim());
chips.replaceChildren();
for(const [i,[key,tag]] of [...tagChoices].entries()){
if(filter?!key.includes(filter):i>=18&&!tags.has(key)&&!suggested.has(key)&&!inherited.has(key))continue;
const b=document.createElement('button');b.type='button';b.className='tag-choice ui-chip';b.dataset.quickTag=key;
const chosen=tags.has(key),suggestion=suggested.get(key);
b.setAttribute('aria-pressed',String(chosen));b.setAttribute('aria-label',tag+' for '+name);
markInheritedChoice(b,inherited.get(key));
if(chosen)b.append(cloneTagIcon('check'));
else if(suggestion)b.append($('quick-chip-sparkle').content.cloneNode(true));
if(i<18){const k=document.createElement('kbd'),number=String(i%9+1);
k.textContent=(i>=9?'⇧':'')+number;k.setAttribute('aria-hidden','true');b.append(k);
b.setAttribute('aria-keyshortcuts',(i>=9?'Shift+':'')+number);}
b.append(tag);markSuggestedChoice(b,suggestion);if(inherited.has(key))appendIncluded(b);
b.addEventListener('click',()=>choose('tag',tag));chips.append(b);
if(previous===key)b.focus({preventScroll:true});}
if(!chips.childElementCount)chips.append(quickLine(filter?'No matching tags.':'Add tags in All tags.'));
}
function quickFaithSuggestion(id,rows){
if(!data.faithReview||!rows?.length||!mayDefaultFaith(id))return null;
const householdTags=rows.filter(row=>row.householdSources?.some(source=>{
const p=byId.get(source);
return p?.christianStatus===true&&!p.christianStatusUnconfirmed;
})).map(row=>row.tag);
const reason=matchesDefault(rows.map(row=>row.tag))?'A suggested tag defaults to Christian':
householdTags.length?'A tagged household member is marked Christian':null;
return reason?{reason,householdTags}:null;
}
function drawQuick(focus=false){
if(!started)return;
if(quick.hidden){drawQuickNotice();return;}
const businesses=businessIds(true);
if(!businesses)message(statusMessage);
while(businesses&&!finished&&at<round.length&&!canShow(round[at],businesses))at++;
if(businesses&&back!==null&&businesses.has(round[back]))back=historyStep(back,1,businesses);
const id=businesses?(back!==null?round[back]:!finished?round[at]:undefined):undefined,showRecap=id===undefined;
if(!showRecap&&back===null)seen.add(at);
if(householdOffer?.where==='quick'&&householdOffer.id!==id)householdOffer=null;
if(id!==shown){
focus=focus||quickCard.contains(document.activeElement)||quickRecap.contains(document.activeElement);
shown=id;quickFilter.value='';quickHelp.open=false;
$('quick-card-body').scrollTop=0;}
quickCard.hidden=showRecap;quickRecap.hidden=!showRecap;$('quick-stop').hidden=showRecap||finished;
$('quick-progress').hidden=showRecap;
if(!showRecap)$('quick-progress').textContent=back===null?(round.length-at)+' left in this round':'Earlier in this round';
const undoSlot=$(showRecap?'quick-recap-actions':'quick-card-actions');
if(previousButton.parentElement!==undoSlot)undoSlot.prepend(previousButton);
previousButton.disabled=!businesses||historyStep(historyStart(),-1,businesses)===null;
if(undoButton.parentElement!==undoSlot)undoSlot.insertBefore(undoButton,showRecap?null:$('quick-skip'));
pruneHistory();undoButton.disabled=!historyQuick.length;drawQuickNotice();
if(showRecap){preparedPeople.clear();recap(businesses);if(focus)$('quick-finish').focus({preventScroll:true});return;}
const action=needsQuickDone(id)?'Done':'Next';
if(doneButton.textContent!==action)doneButton.replaceChildren(action==='Done'?doneIcon:nextIcon,action);
$('quick-skip').disabled=back!==null;
const person=prepareQuickPerson(id),{name,image,activity,contact,chats}=person,mine=explicit(id);
rememberTags(id);
$('quick-name').textContent=$('quick-name').title=name;
$('quick-look').setAttribute('aria-label','View details for '+name);
$('quick-look').onclick=()=>window.heartbeatOpenWorkspacePerson?.(id,$('quick-look'));
const avatar=$('quick-avatar');
if(avatar.dataset.id!==id){avatar.dataset.id=id;
avatar.className='ui-avatar ui-tone-'+avatarTone(name);
avatar.textContent=person.initials;
window.heartbeatPortrait?.mark(avatar,byId.get(id).portraitContactKey);
if(image&&(!image.complete||image.naturalWidth))avatar.append(image);}
let i=back===null?at+1:historyStep(back,1,businesses)??(finished?round.length:at);
if(back===null)while(i<round.length&&!canShow(round[i],businesses))i++;
const next=round[i];
// Previous returns to the person before this one, so keep both neighbours decoded.
const previous=round[historyStep(historyStart(),-1,businesses)??-1];
for(const nearby of [next,previous])if(nearby!==undefined&&byId.has(nearby))prepareQuickPerson(nearby);
for(const key of preparedPeople.keys())if(key!==id&&key!==next&&key!==previous)preparedPeople.delete(key);
$('quick-activity').textContent=$('quick-activity').title=activity;
const suggestions=suggestionsFor(id);
const faithSuggestion=quickFaithSuggestion(id,suggestions);
shownSuggestions={tags:new Set((suggestions??[]).map(row=>tagKey(row.tag))),faith:!!faithSuggestion};
const suggested=suggestedChips(id,suggestions);
const suggestionCount=suggested.size+Number(!!faithSuggestion);
const acceptFocused=document.activeElement===acceptButton;
acceptButton.hidden=!suggestions?.length;
doneButton.classList.toggle('ui-primary',acceptButton.hidden);
const summary=mine.length?'Tags: '+mine.join(', '):'No tags chosen';
const summaryLine=$('quick-tag-line');
summaryLine.textContent=summary+(suggestionCount?' · '+suggestionCount+' suggested':'');
if(acceptFocused&&acceptButton.hidden&&!focus)doneButton.focus({preventScroll:true});
const notice=$('quick-suggestion-status');
notice.textContent=keywordError||evidenceError||(suggestions===null?'Suggestions could not be read. Reload to try again.':'');
notice.hidden=!notice.textContent;
const details=$('quick-contact'),chatSlot=$('quick-chat-slot');
if(details.firstElementChild!==contact)details.replaceChildren(...(contact?[contact]:[]));
// Phones keep the first tag choice in view: contact info follows the tag picker there and leads the card body elsewhere.
if(matchMedia('(max-width:899px)').matches)$('quick-household-offer').after(details);else $('quick-card-body').prepend(details);
if(chatSlot.firstElementChild!==chats){if(chats)chats.open=false;chatSlot.replaceChildren(...(chats?[chats]:[]));}
quickChips(id,suggested);
fillHouseholdOffer($('quick-household-offer'),'quick',quickHousehold,()=>$('quick-name').focus({preventScroll:true}));
const repeat=$('quick-repeat'),tags=repeatTags();repeat.disabled=!tags.length;
repeat.title=tags.length?'Repeat last (R): '+tags.join(', '):'Tag someone first';
repeat.setAttribute('aria-description',repeat.title);
const faith=$('quick-faith');
function flag(button,label,key,on){
button.setAttribute('aria-pressed',String(on));button.setAttribute('aria-label',label+' for '+name);
button.title=label+(on?' on':' off')+' ('+key+')';}
if(faith){
flag(faith,'Christian','C',savedFaith(id));
faith.classList.remove('suggested');faith.removeAttribute('aria-description');
markSuggestedChoice(faith,faithSuggestion);}
flag($('quick-business'),'Business','B',reviewOf(id)==='business');
if(focus)$('quick-name').focus({preventScroll:true});}
function exitQuick(kind){
ghost?.remove();
if(reduceQuickMotion())return;
const copy=quickCard.cloneNode(true);copy.removeAttribute('id');copy.removeAttribute('aria-labelledby');
copy.inert=true;copy.setAttribute('aria-hidden','true');copy.classList.add('quick-exit');
for(const el of copy.querySelectorAll('[id]'))el.removeAttribute('id');
quickCard.after(copy);ghost=copy;
const motion=copy.animate([{opacity:1},{opacity:0,transform:'translateX('+(kind==='skip'?'24px':'-24px')+')'}],
{duration:115,easing:'ease-out'});
motion.onfinish=motion.oncancel=()=>{copy.remove();if(ghost===copy)ghost=null;};}
// Start each run from the round's original ranking, then take peers from its best available group.
function quickRuns(candidates){
const groups=new Map(),keysById=new Map(candidates.map(p=>[p.id,[]]));
function member(id,key){
if(!keysById.has(id))return;
if(!groups.has(key))groups.set(key,new Set());
groups.get(key).add(id);keysById.get(id).push(key);}
for(const p of candidates)for(const id of householdIds(p))member(p.id,'h:'+id);
for(const [i,group] of (data.suggestionGroups??[]).entries())if(group.members.length>1)
for(const id of group.members)member(id,'g:'+i);
for(const p of candidates){const tag=suggestionsFor(p.id)?.[0]?.tag;if(tag)member(p.id,'t:'+tagKey(tag));}
const pending=new Set(keysById.keys()),order=[],rank=new Map(candidates.map((p,i)=>[p.id,i]));
for(const {id} of candidates){
if(!pending.has(id))continue;
const keys=keysById.get(id),key=keys.find(k=>k.startsWith('h:')&&groups.get(k).size>1)??
keys.filter(k=>k.startsWith('g:')&&groups.get(k).size>1).sort((a,b)=>groups.get(a).size-groups.get(b).size)[0]??
keys.find(k=>k.startsWith('t:')&&groups.get(k).size>1);
const run=key===undefined?[id]:[...groups.get(key)].sort((a,b)=>rank.get(a)-rank.get(b));
for(const peer of run){
order.push(peer);pending.delete(peer);for(const k of keysById.get(peer))groups.get(k).delete(peer);}
}
return order;}
function startQuick(focus=true){
hideUndo();ghost?.remove();quickFilter.value='';
at=0;back=null;finished=false;seen.clear();historyQuick=[];results.clear();initialTags=new Map();edited=new Set();
message('');
const businesses=businessIds(true),kind=$('quick-round').value;
indexSuggestions(businesses);
const untagged=p=>!effective(p.id).length||awaitingDone(p.id)||reviewOf(p.id)==='reopened';
const skipped=new Set(state.skipped);
const candidates=businesses?people.filter(p=>p.hasIdentity&&!businesses.has(p.id)&&!skipped.has(p.id)&&!done(p.id)&&
(kind==='faith'?data.faithReview&&(!savedFaith(p.id)||awaitingDone(p.id)&&!p.christianStatus):
untagged(p)&&(kind!=='active'||p.activity?.days>0))):[];
if(kind==='easiest'){
const confidence=new Map(candidates.map(p=>[p.id,suggestionsFor(p.id)?.[0]?.confidence??0]));
candidates.sort((a,b)=>confidence.get(b.id)-confidence.get(a.id)||
(b.activity?.day??'').localeCompare(a.activity?.day??''));}
if(kind==='active')candidates.sort((a,b)=>b.activity.days-a.activity.days);
if(kind==='random')for(let i=0;i<Math.min(candidates.length,10);i++){
const j=i+Math.floor(Math.random()*(candidates.length-i));[candidates[i],candidates[j]]=[candidates[j],candidates[i]];}
round=quickRuns(kind==='random'?candidates.slice(0,10):candidates);
started=true;drawQuick(focus);}
function undoEdit(u){
const i=undo.lastIndexOf(u);
if(i<0){message('Could not undo this choice. Review it in All tags.');return false;}
if(u.kind!=='business'&&u.kind!=='done'&&u.kind!=='batch'){
const businesses=businessIds(true);
if(!businesses||businesses.has(u.id)){message('This contact is no longer eligible for tagging.');return false;}}
if(u.kind==='batch'){
const failed=restoreBatch(u);
if(failed.length){u.actions=failed;message(failed.length+' household choice(s) not undone. '+statusMessage);return false;}
}else if(u.kind==='business'){
if(waitForReadback(u.id)){message(statusMessage);return false;}
if(!u.changes[0].restore()){message('Could not undo the business choice.');return false;}
status('Previous business choice restored.');
}else if(!(u.kind==='skip'?restoreSkip(u):u.kind==='done'?restoreDone(u):restoreDraft(u))){message(statusMessage);return false;}
undo.splice(i,1);return true;}
function quickResult(id,kind){return {kind,choices:kind==='skip'?skipChoices(id):null};}
function complete(id,kind,u,step,visible,businesses){
if(!seen.has(step)||step>at){render();return;}
const completedRound=round,revisiting=step<at||finished,previousCompletion=lastCompletion,previousResult=results.get(step);
if(visible)exitQuick(kind);
results.set(step,quickResult(id,kind));
if(!revisiting)at++;
if(kind==='next')lastCompletion=u;
historyQuick.push({u,restore:(move=true)=>{
if(u&&!undoEdit(u))return false;
if(lastCompletion===u||move&&round===completedRound)lastCompletion=previousCompletion;
if(round!==completedRound)return true;
if(previousResult)results.set(step,previousResult);else results.delete(step);
if(move){if(revisiting)back=step;else{at=step;back=null;finished=false;}}
return true;}});
if(!visible)render();
else if(revisiting)forwardQuick(businesses);else drawQuick(true);}
function readQuickSkip(id){
try{return storedSkip(id);}
catch{message('Could not check whether this contact was skipped. No changes were made.');return null;}}
function skipOnAnotherPage(id,businesses,visible,text='Skipped on another page.'){
rememberSkipped(id,true);
if(visible&&back!==null)forwardQuick(businesses);else drawQuick(visible);
message(text);}
function finishQuickContact(id,kind,{confirmed,original}={}){
const contactRound=original?.round??round,inRound=contactRound===round,step=round.indexOf(id);
const visible=inRound&&shown===id&&!quick.hidden&&!quickCard.hidden,businesses=businessIds(true);
if(!businesses){message(statusMessage);return;}
const skipped=readQuickSkip(id);
if(skipped===null)return;
const skippedHere=inRound?results.get(step)?.kind==='skip':original.skippedHere;
const revision=reviewRevision(id),choices=skipChoices(id);
const changed=original&&(original.revision!==revision||original.choices!==choices);
const skippedElsewhere=skipped&&!skippedHere;
if(changed||businesses.has(id)||done(id)||skipped&&(kind==='skip'||skippedElsewhere)){
quickFailures.delete(id);window.heartbeatSaving?.changed();
if(original?.draftOnly)quickFailure(id,null,skippedElsewhere?
'Skipped on another page. Open this contact to review unsaved choices.':
'This contact changed. Open it to review unsaved choices.',true,original.rollback);
if(skippedElsewhere)skipOnAnotherPage(id,businesses,visible,original?.draftOnly?'':undefined);
else{drawQuick(visible);message(original?.draftOnly?'':'This contact can no longer be changed here.');}
return;}
const retry=(choices=confirmed,draftOnly=false,rollback)=>{
const checkpoint={round:contactRound,skippedHere,revision:reviewRevision(id),choices:skipChoices(id),draftOnly,rollback};
return ()=>finishQuickContact(id,kind,{confirmed:choices,original:checkpoint});};
if(original?.draftOnly){
const {rollback}=original;
if(rollback){
if(undoEdit(rollback)){draftFailures.delete(id);message('');render();}
else{quickMessage='';quickFailure(id,retry(confirmed,true,rollback),statusMessage,true,rollback);}
return;}
const retryDraft=retry(confirmed,true);
if(!persistReview(id,reviewOf(id))){quickFailure(id,retryDraft,statusMessage,true);return;}
applyQuickChange(id,{},true,false,undefined,{retryDraft:true,onFailure:retryDraft});return;}
let action;
if(kind==='skip'){
if(!persistReview(id,reviewOf(id))||!saveSkip(id)){quickFailure(id,retry());return;}
action=undo.at(-1);
}else{
if(waitForReadback(id)||waitForUndo(id)){message(statusMessage);return;}
const failedDraft=draftFailures.get(id);
if(failedDraft){failedDraft.retry?.();if(draftFailures.has(id))return;}
const accepting=kind==='accept',add=accepting?suggestionChoices(id,businesses,0):[];
const rows=accepting?suggestionsFor(id):[];
const suggestedFaith=quickFaithSuggestion(id,rows);
const tags=new Set((rows??[]).map(row=>tagKey(row.tag)));
if(accepting&&(!add.length||tags.size!==confirmed.tags.size||
[...tags].some(key=>!confirmed.tags.has(key))||!!suggestedFaith!==confirmed.faith)){
if(quickFailures.delete(id))window.heartbeatSaving?.changed();
drawQuick();message(keywordError||evidenceError||(add.length?
'Suggestions changed. Review them before accepting.':'No suggestions to accept.'));return;}
const onWriteFailure=rollback=>{
const draftOnly=accepting&&(!!rollback||unsaved.has(id));
if(draftOnly)quickFailures.delete(id);
quickFailure(id,retry(accepting?{tags,faith:!!suggestedFaith}:undefined,draftOnly,rollback),statusMessage,draftOnly,rollback);
};
action=saveDone(id,add,{suggestedFaith,unskip:skipped&&skippedHere,onWriteFailure});
if(!action){
if(accepting)drawQuick();
if(!quickFailures.has(id)&&!draftFailures.has(id))message(statusMessage);return;}
if(inRound&&initialTags.has(id))edited.add(id);
quickEdited.add(id);
if(accepting&&visible)quickChips(id);
kind=action.restoreBusiness?'business':'next';
}
quickFailures.delete(id);message('');window.heartbeatSaving?.changed();
if(inRound)complete(id,kind,action,step,visible,businesses);else render();
}
function choose(kind,tag){
if(quick.hidden||quickCard.hidden)return;
const id=shown,businesses=businessIds(true);
if(!businesses||businesses.has(id)||back===null&&!canShow(id,businesses)){drawQuick(true);return;}
if(kind==='done'&&!needsQuickDone(id)){message('');forwardQuick(businesses);return;}
hideUndo();
message('');
if(kind==='accept'){finishQuickContact(id,kind,{confirmed:shownSuggestions});return;}
if(kind==='skip'||kind==='done'){
if(kind==='done'||back===null)finishQuickContact(id,kind);
return;}
const skipped=readQuickSkip(id);
if(skipped===null)return;
if(skipped&&results.get(back)?.kind!=='skip'){skipOnAnotherPage(id,businesses,true);return;}
if(waitForReadback(id)){message(statusMessage);return;}
const bundle=kind==='repeat',mine=explicit(id);
if(bundle&&reviewOf(id)==='business'){message('Clear the Business choice before adding tags.');return;}
const adding=kind==='tag'&&!mine.some(t=>tagKey(t)===tagKey(tag));
let change;
if(kind==='tag')change={[adding?'add':'remove']:[tag]};
else if(kind==='faith')change={christian:!savedFaith(id)};
else if(kind==='business')change={business:reviewOf(id)!=='business'};
else if(kind==='repeat'){
const tags=repeatTags();
if(!tags.length){drawQuick();message('There are no recent tags to repeat.');return;}
if(!persistReview(lastCompletion.id,'done')||!currentDraft(lastCompletion.id)){message(statusMessage);return;}
change={add:tags};
}else return;
applyQuickChange(id,change,bundle,adding,tag);
}
function applyQuickChange(id,change,bundle,adding,tag,{retryDraft=false,onFailure}={}){
if(retryDraft&&waitForReadback(id))return;
const previous=undo.length,result=retryDraft?(saveCard(id)?'saved':'failed'):editCard(id,change,bundle);
if(result==='blocked'){message('Check the tag limit or resolve the conflict in All tags.');return;}
if(result==='failed'){
quickEdited.add(id);
const draftFailed=unsaved.has(id);
quickFailure(id,onFailure??(()=>applyQuickChange(id,change,bundle,adding,tag,{retryDraft:draftFailed})),statusMessage,draftFailed);
drawQuick();
return;}
if(result==='waiting'){message(statusMessage);drawQuick();return;}
if(retryDraft)draftFailures.delete(id);
else{quickFailures.delete(id);draftFailures.delete(id);}
window.heartbeatSaving?.changed();
if(result==='unchanged'){drawQuickNotice();return;}
quickEdited.add(id);if(initialTags.has(id))edited.add(id);
const u=undo.length>previous?undo.at(-1):null;
if(u)historyQuick.push({u,restore:()=>undoEdit(u)});
if(adding&&shown===id)offerHousehold(id,tag,'quick');
drawQuick();
if(adding&&shown===id){
const chip=[...$('quick-chips').children].find(b=>b.dataset.quickTag===tagKey(tag));
if(!reduceQuickMotion())chip?.animate([{transform:'scale(.91)'},{transform:'scale(1.05)',offset:.55},{transform:'scale(1)'}],
{duration:130,easing:'ease-out'});
}
if(state.drafts[id]?.faith?.onlyIfBlank)message('Review Christian status, then choose Done.');}
function quickHousehold(){
if(quickCard.hidden)return;
for(const id of householdPlan()?.todo??[])rememberTags(id);
const result=tagHousehold();
if(!result){drawQuick();return;}
for(const id of result.ids)edited.add(id);
for(const {id,text} of result.failures){
const draftFailed=unsaved.has(id);
quickFailure(id,()=>applyQuickChange(id,{add:[result.tag]},true,false,result.tag,{retryDraft:draftFailed}),text,draftFailed);
}
if(result.action)historyQuick.push({u:result.action,restore:()=>undoEdit(result.action)});
drawQuick(true);}
function undoQuick(){
ghost?.remove();
pruneHistory();const entry=historyQuick.at(-1);
if(!entry)return;
const id=entry.u?.id;
if(!entry.restore()){
if(id!==undefined&&!verifying(id)&&quickMessage)
quickFailure(id,()=>{
if(historyQuick.at(-1)===entry){undoQuick();return;}
if(undo.includes(entry.u)&&!entry.restore(false))return;
quickFailures.delete(id);message('');render();
});
return;}
if(id!==undefined)quickFailures.delete(id);
historyQuick.pop();window.heartbeatSaving?.changed();drawQuick(true);message('');}
function openSheetSaving(){
const sheet=$('tag-sheet-saving');if(!sheet)return;
sheet.open=true;
const credentials=$('tag-sync-credentials');
const focus=syncBanner.hidden||credentials.hidden?sheet.querySelector('summary'):
helperPaused()?$('tag-sync-retry'):$(credentials.open?'tag-sync-key':'tag-sync-key-summary');
focus.focus();}
function routeQuick(){
const hash=location.hash.split('&',1)[0],on=hash===quickHash;
const fromTab=hash===requestedTabHash;
requestedTabHash=null;
const changed=quick.hidden===on;
quick.hidden=!on;allTags.hidden=on;
for(const tab of tabs){const selected=tab===(on?quickTab:allTab);
tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;}
if(!changed&&on)return;
hideUndo();householdOffer=null;ghost?.remove();
if(on&&batchMode){batchMode=false;clearBatch();}
if(on){$('tag-group-dialog')?.close();if(!started)startQuick(!fromTab);else drawQuick(!fromTab);}
else {if(changed)render();if(hash==='#tag-sync'){
$('tag-sync').open=true;$('tag-sync').querySelector('summary').focus();}
else if(hash==='#tag-sync-banner')openSheetSaving();
else if(hash==='#tag-queue-drafts'){
const drafts=$('tag-queue-drafts');drafts.click();drafts.focus();}
else if(changed&&started&&!fromTab&&hash==='#friendship-tags')allTab.focus();}
if(fromTab&&!document.querySelector('dialog[open]')){(on?quickTab:allTab).focus();scrollTo(0,0);}}
for(const tab of tabs){
tab.addEventListener('click',e=>{
if(document.activeElement===tab&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&tab.hash!==location.hash)requestedTabHash=tab.hash;
});
tab.addEventListener('keydown',e=>{
const target=e.key==='Home'?quickTab:e.key==='End'?allTab:
['ArrowLeft','ArrowRight'].includes(e.key)?(tab===quickTab?allTab:quickTab):e.key===' '?tab:null;
if(!target||e.altKey||e.ctrlKey||e.metaKey)return;
e.preventDefault();target.focus();target.click();});}
window.addEventListener('hashchange',routeQuick);
$('quick-connect')?.addEventListener('click',openSheetSaving);
window.addEventListener('storage',()=>{if(!quick.hidden)drawQuick();});
$('quick-round').addEventListener('change',()=>startQuick());
$('quick-restart').addEventListener('click',()=>startQuick());
$('quick-previous').addEventListener('click',previousQuick);
$('quick-faith')?.addEventListener('click',()=>choose('faith'));
for(const kind of ['business','done','skip','accept','repeat'])$('quick-'+kind).addEventListener('click',()=>choose(kind));
$('quick-stop').addEventListener('click',()=>{finished=true;back=null;drawQuick(true);message('');});
$('quick-undo').addEventListener('click',undoQuick);
document.addEventListener('click',e=>{if(quickHelp.open&&!quickHelp.contains(e.target))quickHelp.open=false;});
quickFilter.addEventListener('input',()=>{if(!quickCard.hidden)quickChips(shown);});
let swipe=null;
quick.addEventListener('pointerdown',e=>{
if(e.pointerType!=='touch'||!e.isPrimary)return;
swipe=null;
if(!e.target.closest('#quick-card,#quick-recap')||e.target.closest('a,button,input,select,textarea,summary,[contenteditable]'))return;
swipe={id:e.pointerId,x:e.clientX,y:e.clientY,shown};});
quick.addEventListener('pointercancel',e=>{if(swipe?.id===e.pointerId)swipe=null;});
quick.addEventListener('pointerup',e=>{
if(swipe?.id!==e.pointerId)return;
const {x,y,shown:start}=swipe;swipe=null;
if(start===shown&&e.clientX-x>60&&e.clientX-x>1.5*Math.abs(e.clientY-y))previousQuick();});
$('quick-save')?.addEventListener('click',()=>{
const businesses=businessIds(true),ids=roundDrafts(businesses);
if(!businesses){message(statusMessage);return;}
if(helperReady()){
if(!ids.length)return;
for(const id of ids){quickEdited.add(id);saveCard(id);}
render();
}else download(true,new Set([...ids,...roundDone()]));});
if(syncBanner)new MutationObserver(()=>{if(!quick.hidden&&!$('quick-recap').hidden)quickSyncStatus(businessIds(true));})
.observe(syncBanner,{attributeFilter:['data-state']});
quick.addEventListener('keydown',e=>{
if(e.defaultPrevented||e.repeat||e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
const key=e.key.toLowerCase(),digit=e.shiftKey?(/^Digit([1-9])$/.exec(e.code)?.[1]):(/^[1-9]$/.test(key)?key:null);
if(key==='escape'&&quickHelp.open){
quickHelp.open=false;quickHelp.querySelector('summary').focus();e.preventDefault();e.stopPropagation();return;}
if(quickHelp.contains(e.target))return;
if(e.target===quickFilter){
const match=$('quick-chips').querySelector('button');
if(key==='enter'&&match){$('quick-name').focus({preventScroll:true});match.click();}
else if(key==='escape'){$('quick-name').focus({preventScroll:true});quickFilter.value='';quickChips(shown);}
else return;e.preventDefault();return;}
if(e.target.closest('select,input,textarea,[contenteditable]'))return;
const entry=digit?[...tagChoices][Number(digit)-1+(e.shiftKey?9:0)]:null;
if(entry&&!quickCard.hidden){
if(quickFilter.value&&!entry[0].includes(tagKey(quickFilter.value.trim())))quickFilter.value='';
choose('tag',entry[1]);}
else if(e.shiftKey)return;
else if(key==='z'&&historyQuick.length)undoQuick();
else if(key==='arrowleft'&&!previousButton.disabled)previousQuick();
else if(quickCard.hidden)return;
else if(key==='c'&&data.faithReview)choose('faith');
else if(key==='h'&&householdOffer?.where==='quick'&&householdPlan()?.todo.length)quickHousehold();
else if(key==='b')choose('business');
else if(key==='s'&&back===null)choose('skip');
else if(key==='r'&&!$('quick-repeat').disabled)choose('repeat');
else if(key==='a'&&!acceptButton.hidden)choose('accept');
else if((key===' '||key==='enter')&&!e.target.closest('a,button,summary'))choose('done');
else return;e.preventDefault();});
renderQuick=drawQuick;
quickUnsaved=()=>{pruneDraftFailures();return [...new Set([...draftFailures.keys(),...quickFailures.keys()])];};
retryQuickUnsaved=()=>{for(const failure of [...draftFailures.values(),...quickFailures.values()])failure.retry?.();};
renderQuickSync=()=>{
if(quick.hidden||!started)return;
if(!quickCard.hidden&&shownSuggestions&&
!!quickFaithSuggestion(shown,suggestionsFor(shown))!==shownSuggestions.faith){drawQuick();return;}
drawQuickNotice();if(!quickRecap.hidden)quickSyncStatus(businessIds(true));};
routeQuick();
`;

export { QUICK_TAG_SCRIPT, QUICK_TAG_STYLE, quickTagPanel };
