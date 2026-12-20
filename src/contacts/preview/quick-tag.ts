import { QUICK_TAG_HASH } from '../model/triage-sync-protocol.ts';
import { contactMethodIcon } from './contact-method-icon.ts';
import { icon } from './workspace-ui.ts';

// The triage script must contain no URL text; reuse the namespace of a control icon.
const SVG_NAMESPACE = /(['"`])http:\/\/www\.w3\.org\/2000\/svg\1/;
const QUICK_ICON_SOURCE = (() => {
  const source = contactMethodIcon.toString();
  if (!SVG_NAMESPACE.test(source)) throw new Error('contactMethodIcon no longer names the SVG namespace');
  return source.replace(SVG_NAMESPACE, "document.querySelector('#quick-undo svg').namespaceURI");
})();

const QUICK_TAG_STYLE = `
#quick-tag{--control:44px;--icon-button:44px;position:relative;overflow-wrap:anywhere}
#quick-tag h2,#quick-tag h3{margin:0}
#quick-tag input,#quick-tag select,#quick-tag a{max-width:100%}
.quick-top,.quick-controls{display:flex;gap:var(--space-2);flex-wrap:wrap;align-items:center}
.quick-top{justify-content:space-between;margin-bottom:var(--space-3)}
.quick-controls+.quick-controls,.quick-controls+[hidden]+.quick-controls{margin-top:6px}
.quick-round{display:flex;align-items:center;gap:var(--space-2);min-width:0}
.quick-round label{flex:none}
.quick-round select{width:auto;min-width:0;min-height:var(--control);padding:var(--space-1) var(--space-2)}
#quick-progress,.quick-card p{margin:4px 0}
.quick-deck{position:relative;isolation:isolate}
.quick-card{position:relative;touch-action:pan-y pinch-zoom;overflow:hidden}
.quick-card.quick-exit{position:absolute;inset:0 0 auto;z-index:1;pointer-events:none}
#quick-tag:has(.quick-exit) :is(#quick-card,#quick-recap,#quick-undo){pointer-events:none}
.quick-person{display:flex;align-items:center;gap:var(--space-3);margin-bottom:var(--space-card)}
.quick-person div{min-width:0;flex:1}.quick-person h2{font-size:var(--text-display)}
#quick-avatar{--avatar-size:clamp(84px,20vw,120px)}
#quick-look{align-self:flex-start}
.quick-details{display:grid;gap:2px;margin-top:8px;font-size:var(--text-small)}
.quick-details>*{margin:0}
.quick-methods{display:flex;flex-wrap:wrap;gap:4px 12px;list-style:none;padding:0}
.quick-methods li{display:inline-flex;flex-wrap:wrap;align-items:center;gap:2px;min-width:0}
.quick-methods li>span{margin-inline-end:2px}
.quick-methods svg{width:17px;height:17px}
#quick-sync-last{margin:0 0 var(--space-2);color:var(--accent)}
.quick-search{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:var(--text-small)}
.quick-search input{flex:1;min-width:120px;min-height:var(--control);padding:var(--space-2) var(--space-3)}
.quick-tags{display:flex;flex-wrap:wrap;gap:var(--space-2);margin:var(--space-3) 0}
#quick-tag .tag-choice{min-height:var(--control);min-width:var(--control)}
.quick-controls button:not([hidden]){display:inline-flex;align-items:center;justify-content:center;gap:var(--space-2)}
.quick-controls .tag-button[aria-pressed="true"]{background:var(--accent-soft);border-color:var(--accent-line);color:var(--accent)}
.quick-controls :is(.primary,.ui-primary){margin-inline-start:auto}
.quick-links{display:inline-flex;align-items:center;min-height:var(--control);padding:var(--space-1) var(--space-2)}
#quick-undo{margin-top:var(--space-2)}
#quick-message{min-height:1.5em;color:var(--accent)}
`;

function quickTagPanel(faith: boolean): string {
  return `<section id="quick-tag" role="tabpanel" aria-labelledby="tag-quick-link" hidden>
<div class="quick-top"><div class="quick-round"><label for="quick-round">Round</label><select id="quick-round">
<option value="easiest" selected>Easiest first</option><option value="recent">Recent people</option><option value="active">Untagged with lots of activity</option>
${faith ? '<option value="faith">Christian status</option>' : ''}<option value="random">Random 10</option></select></div>
<p id="quick-progress" class="muted"></p></div>
<p id="quick-sync-last" role="status" hidden></p>
<div class="quick-deck">
<article id="quick-card" class="quick-card card" aria-labelledby="quick-name" hidden>
<div class="quick-person"><span id="quick-avatar" class="ui-avatar" aria-hidden="true"></span>
<div><h2 id="quick-name" tabindex="-1"></h2><p id="quick-activity" class="muted"></p></div>
<button class="ui-icon-button" type="button" id="quick-look" title="View contact details" aria-label="View contact details">${icon('users')}</button></div>
<div class="quick-search"><label for="quick-filter">Find a tag</label><input id="quick-filter" type="search" autocomplete="off"
aria-controls="quick-chips"></div>
<div id="quick-chips" class="quick-tags" role="group" aria-label="Friendship tags"></div>
<div class="quick-controls">
<button class="ui-icon-button" type="button" id="quick-repeat" aria-label="Repeat last" aria-keyshortcuts="R">${icon('repeat')}</button>
<button class="ui-icon-button" type="button" id="quick-skip" title="Skip (S)" aria-label="Skip" aria-keyshortcuts="S">${icon('skip')}</button>
<button class="ui-button ui-primary" type="button" id="quick-done" aria-keyshortcuts="D Space Enter">${icon('check')}Done</button></div>
<div id="quick-household-offer" class="tag-household" role="group" aria-label="Tag household too" hidden></div>
<div class="quick-controls">${faith ? '<button class="tag-button" type="button" id="quick-faith" aria-keyshortcuts="C">Christian</button>' : ''}
<button class="tag-button" type="button" id="quick-business" aria-keyshortcuts="B">Business</button>
<button class="tag-button" type="button" id="quick-accept" aria-keyshortcuts="A" hidden>Accept suggestions &amp; Done (A)</button>
<button class="tag-button" type="button" id="quick-stop">Finish round</button></div>
<div id="quick-details" class="quick-details"></div>
${faith ? '<p id="quick-sheet-mode" class="muted" role="status"></p>' : ''}
<p class="muted">Pick a tag to move on. Pick another quickly to add it too. 1–9 and Shift+1–9 tags · R repeat · A accept suggestions ·
${faith ? 'C Christian · ' : ''}B Business · D, Space or Enter Done · S Skip · H household. Swipe left for Done, right to skip.</p></article></div>
<div id="quick-recap" class="card" hidden><h2 id="quick-finish" tabindex="-1">Round recap</h2><p id="quick-summary"></p>
<ul id="quick-changes" aria-label="Tag changes by person"></ul>
<div class="quick-controls">
<button class="tag-button" type="button" id="quick-restart">Keep going</button>
${faith ? `<button class="tag-button primary" type="button" id="quick-save">Prepare Sheet changes</button>
<button class="tag-button" type="button" id="quick-connect" hidden>Set up Sheet saving</button>
<a class="quick-links" id="quick-review" href="#tag-sync">Sheet review instructions</a>
<a class="quick-links" id="quick-conflicts" href="#tag-queue-drafts" hidden>Review conflicts in All tags</a>` : ''}
</div>
<p id="quick-sync-message" role="status"></p><ul id="quick-sync-cards" aria-label="Sheet save status by contact"></ul></div>
<div class="quick-controls"><button class="ui-icon-button" type="button" id="quick-undo" title="Undo (Z)" aria-label="Undo" aria-keyshortcuts="Z">${icon('undo')}</button></div>
<p id="quick-message" role="status"></p>
</section>`;
}

// This fragment runs inside the triage script so its actions use the same draft, Undo, and business state.
const QUICK_TAG_SCRIPT = `
const quick=$('quick-tag'),quickTab=$('tag-quick-link'),allTab=$('tag-all-tab'),allTags=$('friendship-tags');
const tabs=[quickTab,allTab],quickHash=${JSON.stringify(QUICK_TAG_HASH)};
let requestedTabHash=null;
const syncBanner=$('tag-sync-banner'),helperReady=()=>syncBanner?.dataset.state==='ready';
const helperWaiting=()=>syncBanner?.dataset.state==='waiting-for-approval';
const helperPaused=()=>['not-sent','unverified'].includes(syncBanner?.dataset.state);
const message=text=>{$('quick-message').textContent=text;};
let round=[],at=0,finished=false,started=false,gesture=null,combo=null,ghost=null;
let historyQuick=[],results=[],initialTags=new Map(),edited=new Set(),shown,lastCompletion=null;
const quickFilter=$('quick-filter'),swipeCard=$('quick-card');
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
if(added.length||removed.length)changes.push((byId.get(id).name||'Unnamed contact')+': '+
[added.length&&added.join(', '),removed.length&&'Removed '+removed.join(', ')].filter(Boolean).join('; ')+
(awaitingDone(id)?' (draft)':''));}
const skipped=results.filter(kind=>kind==='skip').length;
$('quick-summary').textContent=(changes.length===0?'No tag changes':changes.length===1?'Tags changed for 1 person':
'Tags changed for '+changes.length+' people')+(skipped?' · '+skipped+' skipped':'')+'.';
items($('quick-changes'),changes);
quickSyncStatus(businesses);}
const roundDrafts=businesses=>sheetDrafts(businesses).filter(id=>edited.has(id)&&!verifying(id));
const roundDone=()=>completedIds(new Set(round));
function quickSheetMode(){
const line=$('quick-sheet-mode');if(!line)return;
const mode=helperWaiting()?'Approve changes in the helper terminal.':helperReady()?
'Moving on queues Sheet changes. Approve batches in the helper terminal.':helperPaused()?
'Sheet saving is paused. Your drafts are still here.':'Choices stay in this browser. Finish the round to prepare Sheet changes.';
if(line.textContent!==mode)line.textContent=mode;}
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
items($('quick-sync-cards'),ids.flatMap(id=>{
const text=stateText(id);
return text?[(byId.get(id).name||'Unnamed contact')+': '+text]:[];}));}
const pruneHistory=()=>{historyQuick=historyQuick.filter(({u})=>!u||undo.includes(u));};
const contactMethodIcon=${QUICK_ICON_SOURCE};
const quickLine=(text,className='muted')=>{const line=document.createElement('p');line.className=className;line.textContent=text;return line;};
function quickMethods(p,name){
const list=document.createElement('ul');list.id='quick-methods';list.className='quick-methods';
list.setAttribute('aria-label','Saved emails and phones');
if(!p.saved?.length){const li=document.createElement('li');li.textContent='No saved phone or email';list.append(li);return list;}
for(const method of p.saved){
const li=document.createElement('li'),value=document.createElement('span');value.textContent=method.value;li.append(value);
for(const link of method.links){const a=document.createElement('a');a.href=link.href;a.dataset.quickMethod=link.label;a.className='ui-icon-button';
a.append(contactMethodIcon(link.label));a.setAttribute('aria-label',link.label+' '+name+' ('+method.value+')');
a.title=link.label+' '+method.value;li.append(a);}
list.append(li);}
return list;}
function relatedTags(p,businesses){
const counts=new Map();
for(const id of relatedPeople(p)){if(businesses.has(id))continue;
for(const tag of effective(id)){const key=tagKey(tag),entry=counts.get(key)||{tag,n:0};entry.n++;counts.set(key,entry);}}
return [...counts.values()].sort((a,b)=>b.n-a.n||a.tag.localeCompare(b.tag)).slice(0,5);}
const quickDetailRows=[
(p,name,mine,businesses)=>{const members=householdMembers(p).filter(o=>!businesses.has(o.id));
return p.household?quickLine('Household: '+(data.households?.[p.household]||'Unnamed')+(members.length?' · '+
members.map(o=>o.name||'Unnamed contact').join(', '):''),'muted quick-household'):null;},
(p,name,mine)=>quickLine(mine.length?'Tags: '+describe(mine):'No tags yet','quick-tag-line'),
(p,name,mine,businesses)=>{const tags=relatedTags(p,businesses);
return tags.length?quickLine('Related people are tagged: '+tags.map(t=>t.tag+' ('+t.n+')').join(', '),'muted quick-related'):null;},
(p,name,mine,businesses,suggestions)=>{const list=document.createElement('ol');
list.id='quick-suggestions';list.className='tag-suggestions';list.setAttribute('aria-label','Suggested tags');
showSuggestions(list,p.id,suggestions,message,()=>$('quick-name').focus({preventScroll:true}));
return list;}];
const repeatTags=()=>lastCompletion&&done(lastCompletion.id)&&reviewRevision(lastCompletion.id)===lastCompletion.revision?
explicit(lastCompletion.id):[];
function quickSyncLast(){
const lastDone=lastCompletion?.id;
const line=$('quick-sync-last'),s=lastDone&&syncState(lastDone);
const text=!s||!syncBanner?'':s.state==='saved'?'Saved to Sheet':s.state==='waiting-for-approval'?'Waiting for approval':
helperReady()||s.state!=='pending'?stateText(lastDone):'';
line.hidden=!text;line.textContent=text?(byId.get(lastDone).name||'Unnamed contact')+': '+text:'';}
const preparedPeople=new Map();
function prepareQuickPerson(id){
if(preparedPeople.has(id))return preparedPeople.get(id);
const p=byId.get(id),name=p.name||'Unnamed contact';
const recognition={
name,initials:tagInitials(p),
activity:activityText(p),image:null,
details:[p.platforms?.length?quickLine('On '+p.platforms.join(', '),'muted quick-platforms'):null,quickMethods(p,name),
quickLine(sharedText(p)||'No shared group chats saved.','muted quick-shared')].filter(Boolean)};
if(p.photo){
const image=new Image();image.alt='';image.src=p.photo;
image.addEventListener('error',()=>image.remove(),{once:true});
recognition.image=image;
// Decode the next portrait before inserting it, with initials as the fallback.
image.decode().catch(()=>image.remove());}
preparedPeople.set(id,recognition);
return recognition;}
function cancelCombo(){
const pending=combo;combo=null;
if(pending)clearTimeout(pending.timer);
return pending;}
const canShow=(id,businesses)=>!businesses.has(id)&&!state.skipped.includes(id)&&!done(id);
function quickChips(id,suggestions){
const name=byId.get(id).name||'Unnamed contact',mine=explicit(id),tags=new Set(mine.map(tagKey)),inherited=inheritedByKey(mine);
const suggested=new Map((suggestions??[]).map(row=>[tagKey(row.tag),row]));
const chips=$('quick-chips'),previous=document.activeElement?.dataset.quickTag,filter=tagKey(quickFilter.value.trim());
chips.replaceChildren();
for(const [i,[key,tag]] of [...tagChoices].entries()){
if(filter?!key.includes(filter):i>=18&&!tags.has(key)&&!suggested.has(key))continue;
const b=document.createElement('button');b.type='button';b.className='tag-choice ui-chip';b.dataset.quickTag=key;
b.setAttribute('aria-pressed',String(tags.has(key)));b.setAttribute('aria-label',tag+' for '+name);
markInheritedChoice(b,inherited.get(key));markSuggestedChoice(b,suggested.get(key));
if(i<18){const k=document.createElement('kbd'),number=String(i%9+1);
k.textContent=(i>=9?'⇧':'')+number;k.setAttribute('aria-hidden','true');b.append(k);
b.setAttribute('aria-keyshortcuts',(i>=9?'Shift+':'')+number);}
b.append(tag);b.addEventListener('click',()=>choose('tag',tag));chips.append(b);
if(previous===key)b.focus({preventScroll:true});}
if(!chips.childElementCount)chips.append(quickLine(filter?'No matching tags.':'No tags yet. Add a tag in All tags.'));
}
function drawQuick(focus=false){
if(quick.hidden||!started)return;
const businesses=businessIds(true);
if(!businesses)message(statusMessage);
while(businesses&&at<round.length&&!canShow(round[at],businesses))at++;
const id=businesses&&!finished?round[at]:undefined,showRecap=id===undefined;
if(householdOffer?.where==='quick'&&householdOffer.id!==id)householdOffer=null;
if(id!==shown){
focus=focus||swipeCard.contains(document.activeElement);shown=id;cancelCombo();quickFilter.value='';gesture=null;}
swipeCard.hidden=showRecap;$('quick-recap').hidden=!showRecap;
$('quick-progress').hidden=showRecap;
if(!showRecap)$('quick-progress').textContent=(round.length-at)+' left in this round';
pruneHistory();$('quick-undo').disabled=!historyQuick.length;quickSyncLast();
if(showRecap){preparedPeople.clear();recap(businesses);if(focus)$('quick-finish').focus();return;}
const p=byId.get(id),person=prepareQuickPerson(id),{name,image}=person,mine=explicit(id);
rememberTags(id);
quickSheetMode();
$('quick-name').textContent=name;
$('quick-look').setAttribute('aria-label','View details for '+name);
$('quick-look').onclick=()=>window.heartbeatOpenWorkspacePerson?.(id,$('quick-look'));
const avatar=$('quick-avatar');
if(avatar.dataset.id!==id){avatar.dataset.id=id;
avatar.className='ui-avatar ui-tone-'+avatarTone(name);
avatar.textContent=person.initials;
if(image&&(!image.complete||image.naturalWidth))avatar.append(image);}
let i=at+1;while(i<round.length&&!canShow(round[i],businesses))i++;
const next=round[i];
if(next!==undefined)prepareQuickPerson(next);
for(const key of preparedPeople.keys())if(key!==id&&key!==next)preparedPeople.delete(key);
$('quick-activity').textContent=person.activity;
const suggestions=suggestionsFor(id);
$('quick-accept').hidden=!suggestions?.some(row=>row.confidence>=ACCEPT_CONFIDENCE);
const details=$('quick-details'),focusedLink=details.contains(document.activeElement)?document.activeElement.getAttribute('href'):null;
details.replaceChildren(...person.details);
for(const row of quickDetailRows){const node=row(p,name,mine,businesses,suggestions);if(node)details.append(node);}
if(focusedLink!==null&&!focus)[...details.querySelectorAll('a')].find(a=>a.getAttribute('href')===focusedLink)?.focus({preventScroll:true});
quickChips(id,suggestions);
fillHouseholdOffer($('quick-household-offer'),'quick',quickHousehold,()=>{
if(combo?.timer===null)choose('done',undefined,true);else $('quick-name').focus();});
const repeat=$('quick-repeat'),tags=repeatTags();repeat.disabled=!tags.length;
repeat.title=tags.length?'Repeat last (R): '+tags.join(', '):'Tag someone first';
repeat.setAttribute('aria-description',repeat.title);
const faith=$('quick-faith');
if(faith){faith.setAttribute('aria-pressed',String(savedFaith(id)));faith.setAttribute('aria-label','Christian for '+name);}
$('quick-business').setAttribute('aria-pressed',String(reviewOf(id)==='business'));
$('quick-business').setAttribute('aria-label','Business for '+name);
if(focus)$('quick-name').focus();}
function exitQuick(kind){
ghost?.remove();
if(reduceQuickMotion())return;
const copy=swipeCard.cloneNode(true);copy.removeAttribute('id');copy.removeAttribute('aria-labelledby');
copy.inert=true;copy.setAttribute('aria-hidden','true');copy.classList.add('quick-exit');
for(const el of copy.querySelectorAll('[id]'))el.removeAttribute('id');
swipeCard.after(copy);ghost=copy;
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
for(const p of candidates)if(p.household)member(p.id,'h:'+p.household);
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
hideUndo();cancelCombo();ghost?.remove();quickFilter.value='';
at=0;finished=false;historyQuick=[];results=[];initialTags=new Map();edited=new Set();gesture=null;
$('quick-sync-message').textContent='';message('');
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
if(i<0){message('This choice is no longer undoable here. Check the contact’s draft in triage.');return false;}
if(u.kind!=='business'&&u.kind!=='done'&&u.kind!=='batch'){
const businesses=businessIds(true);
if(!businesses||businesses.has(u.id)){message('This contact is no longer eligible for tagging.');return false;}}
if(u.kind==='batch'){
const failed=restoreBatch(u);
if(failed.length){u.actions=failed;message(failed.length+' household choice(s) not undone. '+statusMessage);return false;}
}else if(u.kind==='business'){
if(waitForReadback(u.id)){message(statusMessage);return false;}
if(!u.changes[0].restore()){message('The business choice could not be undone. Check browser storage or reload.');return false;}
status('Previous business choice restored.');
}else if(!(u.kind==='skip'?restoreSkip(u):u.kind==='done'?restoreDone(u):restoreDraft(u))){message(statusMessage);return false;}
undo.splice(i,1);return true;}
function complete(id,kind,u){
const step=at,previousCompletion=lastCompletion;
exitQuick(kind);
results.push(kind);at++;
if(kind==='next')lastCompletion=u;
historyQuick.push({u,restore:()=>{
if(u&&!undoEdit(u))return false;
lastCompletion=previousCompletion;
results.pop();at=step;finished=false;return true;}});
drawQuick(true);
if(kind==='business')message('Done. Business excluded from Sheet changes.');
else if(kind==='skip')message('Skipped for now.');
else{const tags=explicit(id);message((byId.get(id).name||'Unnamed contact')+': '+(tags.length?describe(tags)+'.':'Done.'));}}
function choose(kind,tag,automatic){
if(quick.hidden||swipeCard.hidden)return;
const pending=cancelCombo();
const id=round[at],businesses=businessIds(true);
if(!businesses||!canShow(id,businesses)){drawQuick(true);return;}
let skipped;
try{skipped=storedSkip(id);}
catch{message('Could not check whether this contact was skipped. No changes were made.');return;}
if(skipped){
state.skipped.push(id);drawQuick(true);message('Skipped on another page.');return;}
hideUndo();
message('');
if((kind==='tag'||kind==='faith'||kind==='business')&&waitForReadback(id)){message(statusMessage);return;}
const previous=undo.length;
if(kind==='tag'||kind==='faith'||kind==='business'){
const before=explicit(id),adding=kind==='tag'&&!before.some(t=>tagKey(t)===tagKey(tag));
const result=editCard(id,kind==='tag'?
{[adding?'add':'remove']:[tag]}:
kind==='faith'?{christian:!savedFaith(id)}:{business:reviewOf(id)!=='business'});
if(result==='blocked'){message('Resolve the draft in triage or check the tag limit.');return;}
if(result==='failed'||result==='waiting'){message(statusMessage);drawQuick();return;}
edited.add(id);
const u=undo.length>previous?undo.at(-1):null;
if(u)historyQuick.push({u,restore:()=>undoEdit(u)});
if(adding)offerHousehold(id,tag,'quick');
drawQuick();
if(kind==='tag'&&result==='saved'){
const chip=[...$('quick-chips').children].find(b=>b.dataset.quickTag===tagKey(tag));
if(adding&&!reduceQuickMotion())chip?.animate([{transform:'scale(.91)'},{transform:'scale(1.05)',offset:.55},{transform:'scale(1)'}],
{duration:130,easing:'ease-out'});
const original=pending?.before??before,actions=[...(pending?.actions??[]),...(u?[u]:[])];
if(state.drafts[id]?.faith?.onlyIfBlank){
message('Review Christian status, then choose Done.');return;}
if(!same(original,explicit(id))&&reviewOf(id)!=='business'){
const needsConfirmation=householdOffer?.where==='quick'&&householdPlan()?.todo.length;
const next={before:original,actions,timer:needsConfirmation?null:setTimeout(()=>{
if(combo!==next)return;
if(round[at]===id)choose('done',undefined,true);else cancelCombo();
},600)};
combo=next;message(tag+(adding?' added.':' removed.')+(needsConfirmation?' Choose Done or review the household offer.':''));return;}}
message('Choice saved locally. Choose Done to finalize it.');return;}
if(kind==='skip'){
if(!saveSkip(id)){message(statusMessage);drawQuick(true);return;}
complete(id,kind,undo.at(-1));return;}
const tags=kind==='repeat'?repeatTags():[];
if(kind==='repeat'&&!tags.length){drawQuick();message('There are no recent tags to repeat.');return;}
if((kind==='repeat'||kind==='accept')&&state.drafts[id]?.faith?.onlyIfBlank){
message('Review Christian status, then choose Done.');return;}
if(kind==='repeat'&&(!persistReview(lastCompletion.id,'done')||!currentDraft(lastCompletion.id))){message(statusMessage);return;}
if(kind==='repeat'&&reviewOf(id)==='business'){message('Clear the Business choice before repeating tags.');return;}
const existing=kind==='repeat'?new Set(explicit(id).map(tagKey)):null;
const add=kind==='accept'?suggestionChoices(id,businesses):existing?tags.filter(t=>!existing.has(tagKey(t))):[];
if(kind==='accept'&&!add.length){drawQuick();message(evidenceError||'No suggestions meet the accept threshold.');return;}
const action=saveDone(id,add,automatic?pending?.actions:undefined);
if(!action){message(statusMessage);return;}
edited.add(id);
if(action.kind==='draft'){
historyQuick.push({u:action,restore:()=>undoEdit(action)});
drawQuick();message(statusMessage);showUndo('Tags drafted.',action,undoQuick);return;}
complete(id,action.restoreBusiness?'business':'next',action);
showUndo('Marked done.',action,undoQuick);}
function quickHousehold(){
if(swipeCard.hidden)return;
cancelCombo();
for(const id of householdPlan()?.todo??[])rememberTags(id);
const result=tagHousehold();
if(!result){drawQuick();return;}
for(const id of result.ids)edited.add(id);
if(result.action)historyQuick.push({u:result.action,restore:()=>undoEdit(result.action)});
drawQuick(true);message(result.text.trim());
if(result.action)showUndo(result.text.trim(),result.action,undoQuick);}
function undoQuick(){
cancelCombo();ghost?.remove();
pruneHistory();const entry=historyQuick.at(-1),result=entry?.restore();if(!result)return;
if(entry.u===toastAction)hideUndo();
historyQuick.pop();drawQuick(true);message('Undone.');}
function openSheetSaving(){
const sheet=$('tag-sheet-saving');if(!sheet)return;
sheet.open=true;
const credentials=$('tag-sync-credentials');
const focus=syncBanner.hidden||credentials.hidden?sheet.querySelector('summary'):
helperPaused()?$('tag-sync-retry'):$(credentials.open?'tag-sync-key':'tag-sync-key-summary');
focus.focus();}
function routeQuick(){
const hash=location.hash.split('&',1)[0],on=hash===quickHash;
const fromTab=hash===requestedTabHash||tabs.includes(document.activeElement);
requestedTabHash=null;
const changed=quick.hidden===on;
quick.hidden=!on;allTags.hidden=on;
for(const tab of tabs){const selected=tab===(on?quickTab:allTab);
tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;}
if(!changed&&on)return;
hideUndo();householdOffer=null;cancelCombo();ghost?.remove();
if(on&&batchMode){batchMode=false;clearBatch();}
if(on){$('tag-group-dialog')?.close();if(!started)startQuick(!fromTab);else drawQuick(!fromTab);}
else {if(changed)render();if(hash==='#tag-sync'){
$('tag-sync').open=true;$('tag-sync').querySelector('summary').focus();}
else if(hash==='#tag-sync-banner')openSheetSaving();
else if(hash==='#tag-queue-drafts'){
const drafts=$('tag-queue-drafts');drafts.click();drafts.focus();}
else if(hash==='#decision-transfer-export')$('decision-transfer')?.setAttribute('open','');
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
$('quick-faith')?.addEventListener('click',()=>choose('faith'));
for(const kind of ['business','done','skip','accept','repeat'])$('quick-'+kind).addEventListener('click',()=>choose(kind));
$('quick-stop').addEventListener('click',()=>{cancelCombo();finished=true;drawQuick(true);message('');});
$('quick-undo').addEventListener('click',undoQuick);
quickFilter.addEventListener('focus',()=>{if(cancelCombo())message('Choose Done when you finish tagging.');});
quickFilter.addEventListener('input',()=>{if(!swipeCard.hidden)quickChips(round[at],suggestionsFor(round[at]));});
$('quick-save')?.addEventListener('click',()=>{
const businesses=businessIds(true),ids=roundDrafts(businesses),notice=$('quick-sync-message');
if(!businesses){notice.textContent=statusMessage;return;}
if(helperReady()){
if(!ids.length){notice.textContent='There are no eligible drafts to save.';return;}
const saved=ids.map(id=>saveCard(id)).every(Boolean);
notice.textContent=saved?'Approve the batch in the helper terminal when prompted. Check read-back below.':statusMessage;
render();
}else{download(true,new Set([...ids,...roundDone()]));notice.textContent=statusMessage;}});
if(syncBanner)new MutationObserver(()=>{if(!quick.hidden){quickSheetMode();if(!$('quick-recap').hidden)quickSyncStatus(businessIds(true));}})
.observe(syncBanner,{attributeFilter:['data-state']});
quick.addEventListener('keydown',e=>{
if(e.defaultPrevented||e.repeat||e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
const key=e.key.toLowerCase(),digit=e.shiftKey?(/^Digit([1-9])$/.exec(e.code)?.[1]):(/^[1-9]$/.test(key)?key:null);
if(e.target===quickFilter){
const match=$('quick-chips').querySelector('button');
if(key==='enter'&&match){$('quick-name').focus({preventScroll:true});match.click();}
else if(key==='escape'){$('quick-name').focus({preventScroll:true});quickFilter.value='';quickChips(round[at],suggestionsFor(round[at]));}
else return;e.preventDefault();return;}
if(e.target.closest('select,input,textarea,[contenteditable]'))return;
const entry=digit?[...tagChoices][Number(digit)-1+(e.shiftKey?9:0)]:null;
if(entry&&!swipeCard.hidden){
if(quickFilter.value&&!entry[0].includes(tagKey(quickFilter.value.trim())))quickFilter.value='';
choose('tag',entry[1]);}
else if(e.shiftKey)return;
else if(key==='z'&&historyQuick.length)undoQuick();
else if(swipeCard.hidden)return;
else if(key==='c'&&data.faithReview)choose('faith');
else if(key==='h'&&householdOffer?.where==='quick'&&householdPlan()?.todo.length)quickHousehold();
else if(key==='b')choose('business');
else if(key==='s')choose('skip');
else if(key==='r'&&!$('quick-repeat').disabled)choose('repeat');
else if(key==='a'&&!$('quick-accept').hidden)choose('accept');
else if(key==='d'||(key===' '||key==='enter')&&!e.target.closest('a,button'))choose('done');
else return;e.preventDefault();});
swipeCard.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'&&e.isPrimary&&!e.target.closest('button,input,label,a'))
gesture={id:e.pointerId,x:e.clientX,y:e.clientY};});
swipeCard.addEventListener('pointercancel',()=>{gesture=null;});
swipeCard.addEventListener('pointerup',e=>{if(gesture?.id!==e.pointerId)return;
const x=e.clientX-gesture.x,y=e.clientY-gesture.y;gesture=null;
if(Math.abs(x)>55&&Math.abs(x)>Math.abs(y)*1.5)choose(x<0?'done':'skip');});
renderQuick=drawQuick;
routeQuick();
`;

export { QUICK_TAG_SCRIPT, QUICK_TAG_STYLE, quickTagPanel };
