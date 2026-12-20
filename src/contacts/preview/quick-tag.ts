import { contactMethodIcon } from './contact-method-icon.ts';

const QUICK_TAG_HASH = '#quick-tag';

// The triage script must contain no URL text, so the inlined icon helper reads the SVG namespace from the page's progress ring.
const SVG_NAMESPACE = /(['"`])http:\/\/www\.w3\.org\/2000\/svg\1/;
const QUICK_ICON_SOURCE = (() => {
  const source = contactMethodIcon.toString();
  if (!SVG_NAMESPACE.test(source)) throw new Error('contactMethodIcon no longer names the SVG namespace');
  return source.replace(SVG_NAMESPACE, "document.getElementById('quick-ring').namespaceURI");
})();

const QUICK_TAG_STYLE = `
#quick-tag{position:relative;max-width:760px;margin-inline:auto;overflow-wrap:anywhere}
#quick-tag h2,#quick-tag h3{margin:0}
#quick-tag button,#quick-tag select,#quick-tag a{min-height:44px;max-width:100%}
#quick-tag :focus-visible{outline:3px solid #376547;outline-offset:3px}
.quick-top,.quick-controls{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.quick-top{justify-content:space-between;margin-bottom:12px}
.quick-score{display:flex;align-items:center;gap:12px;padding:8px 0}
.quick-score svg{flex:none;width:54px;height:54px;fill:none;stroke-width:5;transform:rotate(-90deg)}
.quick-score circle:first-child{stroke:#e3ddd4}.quick-score circle+circle{stroke:#467c59;stroke-linecap:round}
.quick-score p,.quick-card p{margin:4px 0}
.quick-card{position:relative;border:1px solid #e3ddd4;border-radius:16px;padding:clamp(10px,3vw,24px);
background:linear-gradient(150deg,#f6efe6,#fffdf9 65%);touch-action:pan-y pinch-zoom;overflow:hidden}
.quick-person{display:flex;align-items:center;gap:12px}
.quick-person div{min-width:0}.quick-person h3{font-size:clamp(1.35rem,4vw,2rem)}
.quick-avatar{display:grid;place-items:center;flex:none;width:56px;height:56px;border-radius:50%;background:#dceadf;color:#263e30;font-weight:750}
.quick-details{display:grid;gap:2px;margin-top:8px;font-size:var(--text-small)}
.quick-details>*{margin:0}
.quick-methods{display:flex;flex-wrap:wrap;gap:4px 12px;list-style:none;padding:0}
.quick-methods li{display:inline-flex;flex-wrap:wrap;align-items:center;gap:2px;min-width:0}
.quick-methods li>span{margin-inline-end:2px}
#quick-tag .quick-methods a{display:inline-flex;align-items:center;justify-content:center;min-width:44px;
border:1px solid #dcd5c9;border-radius:9px;background:#fffdf9;color:#314940}
#quick-sync-last{margin:0 0 8px;color:#254d36}
.quick-tags{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
.quick-tags kbd{margin-right:6px;color:#425b4b;font-size:inherit}
#quick-faith[aria-pressed="true"],#quick-business[aria-pressed="true"]{background:#e9eee7;border-color:#9bb5a3;font-weight:650}
#quick-done{margin-inline-start:auto}
.quick-links{display:inline-flex;align-items:center;padding:6px 8px;color:#254d36}
#quick-message{min-height:1.5em;color:#254d36}
#quick-spark{position:absolute;right:8px;top:8px;color:#a24827;pointer-events:none}
#quick-spark[data-effect="win"]::before{display:inline-block;content:'✦ ✧ ✦';font-size:28px;animation:quick-spark 550ms ease-out both}
#quick-spark[data-effect="business"]::before{display:inline-block;content:'↗ ✧';font-size:26px;animation:quick-spark 300ms ease-out both}
@keyframes quick-spark{from{opacity:1;transform:translate(-14px,10px) scale(.7)}to{opacity:0;transform:translate(5px,-5px) scale(1.2)}}
@media(prefers-reduced-motion:reduce){#quick-spark::before{animation:none!important;content:none!important}}
`;

function quickTagPanel(faith: boolean): string {
  return `<section class="panel" id="quick-tag" aria-labelledby="quick-title" hidden>
<div class="quick-top"><h2 id="quick-title" tabindex="-1">Quick tag</h2><a class="quick-links" href="#friendship-tags">Back to triage</a></div>
<div class="quick-top"><label for="quick-round">Round</label><select id="quick-round">
<option value="easiest" selected>Easiest first</option><option value="recent">Recent people</option><option value="active">Untagged with lots of activity</option>
${faith ? '<option value="faith">Christian status</option>' : ''}<option value="random">Random 10</option></select>
<button class="tag-button" type="button" id="quick-reset">Reset game stats</button></div>
<div class="quick-score"><svg viewBox="0 0 44 44" role="progressbar" aria-label="Round progress" aria-valuemin="0" aria-valuemax="1" aria-valuenow="0" id="quick-ring">
<circle cx="22" cy="22" r="18"></circle><circle id="quick-arc" cx="22" cy="22" r="18" pathLength="100" stroke-dasharray="0 100"></circle></svg>
<div><p id="quick-progress"></p><p id="quick-score"></p></div></div>
<p id="quick-sync-last" role="status" hidden></p>
<article id="quick-card" class="quick-card" aria-labelledby="quick-name" hidden>
<div class="quick-person"><span id="quick-avatar" class="quick-avatar avatar" aria-hidden="true"></span>
<div><h3 id="quick-name" tabindex="-1"></h3><p id="quick-activity"></p></div></div>
<div id="quick-details" class="quick-details"></div>
${faith ? '<p id="quick-sheet-mode" class="muted" role="status"></p>' : ''}
<div id="quick-chips" class="quick-tags" role="group" aria-label="Friendship tags"></div>
<div id="quick-household-offer" class="tag-household" role="group" aria-label="Tag household too" hidden></div>
<div class="quick-controls">${faith ? '<button class="tag-button" type="button" id="quick-faith" aria-keyshortcuts="C">Christian</button>' : ''}
<button class="tag-button" type="button" id="quick-business" aria-keyshortcuts="B">Business</button>
<button class="tag-button" type="button" id="quick-skip" aria-keyshortcuts="S">Skip</button>
<button class="tag-button" type="button" id="quick-accept" aria-keyshortcuts="A" hidden>Accept suggestions &amp; Done (A)</button>
<button class="tag-button primary" type="button" id="quick-done" aria-keyshortcuts="Space Enter">Done</button>
<button class="tag-button" type="button" id="quick-stop">Finish round</button></div>
<p class="muted">1–9 and Shift+1–9 tags · A accept suggestions &amp; Done · ${faith ? 'C Christian · ' : ''}B Business · Space/Enter Done · S skip · H household. Swipe left for Done, right to skip.</p></article>
<div id="quick-recap" hidden><h3 id="quick-finish" tabindex="-1">Round recap</h3><p id="quick-summary"></p>
<ul id="quick-counts" aria-label="Tags chosen this round"></ul><ul id="quick-badges" aria-label="Completed collections"></ul>
<div class="quick-controls">
${faith ? `<button class="tag-button primary" type="button" id="quick-save">Prepare Sheet changes</button>
<a class="quick-links" id="quick-connect" href="#tag-sync-banner" hidden>Set up Sheet saving</a>
<a class="quick-links" id="quick-review" href="#tag-sync">Sheet review instructions</a>
<a class="quick-links" id="quick-conflicts" href="#tag-queue-drafts" hidden>Review conflicts in triage</a>` : ''}
<button class="tag-button" type="button" id="quick-restart">Play again</button></div>
<p id="quick-sync-message" role="status"></p><ul id="quick-sync-cards" aria-label="Sheet save status by contact"></ul></div>
<div class="quick-controls"><button class="tag-button" type="button" id="quick-undo" aria-keyshortcuts="Z">Undo (Z)</button></div>
<p id="quick-message" role="status"></p><div id="quick-spark" aria-hidden="true"></div>
</section>`;
}

// This fragment runs inside the triage script so its actions use the same draft, Undo, and business state.
const QUICK_TAG_SCRIPT = `
const quick=$('quick-tag'),quickHash=${JSON.stringify(QUICK_TAG_HASH)};
const progressKey=keyOf('heartbeat.quickTag.v2:',null),dailyGoal=10,milestones=[10,25,50,100];
const syncBanner=$('tag-sync-banner'),helperReady=()=>syncBanner?.dataset.state==='ready';
const helperPaused=()=>['not-sent','unverified'].includes(syncBanner?.dataset.state);
const message=text=>{$('quick-message').textContent=text;};
let reviewed=new Map(),round=[],at=0,finished=false,started=false,gesture=null;
let historyQuick=[],results=[],initialTags=new Map(),initialFaith=new Map(),edited=new Set(),shown;
function readProgress(){
const raw=JSON.parse(localStorage.getItem(progressKey)||'{}');
if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Invalid game stats');
return new Map(Object.entries(raw).filter(([,entry])=>entry&&typeof entry==='object'&&
(entry.tag===''||typeof entry.tag==='string'&&/^\\d{4}-\\d{2}-\\d{2}$/.test(entry.tag)||entry.tag===undefined&&entry.faith===true)));}
function loadProgress(){
try{reviewed=readProgress();}catch{message('Game stats could not be read. Contact drafts are not affected.');}}
function writeProgress(id,after,before){
try{const latest=readProgress();
if(JSON.stringify(latest.get(id))!==JSON.stringify(before)){reviewed=latest;message('Game stats changed in another tab.');return false;}
if(after===undefined)latest.delete(id);else latest.set(id,after);
localStorage.setItem(progressKey,JSON.stringify(Object.fromEntries(latest)));reviewed=latest;return true;}
catch{message('Game stats could not be saved. Contact drafts are not affected.');return false;}}
const today=()=>{const d=new Date();return [d.getFullYear(),d.getMonth()+1,d.getDate()].map(n=>String(n).padStart(2,'0')).join('-');};
const totalTagged=()=>[...reviewed.values()].filter(entry=>entry.tag).length;
const newTags=id=>{const old=initialTags.get(id);return old?explicit(id).filter(t=>!old.has(tagKey(t))):[];};
const report=()=>{let tagged=0,streak=0,best=0;
for(const r of results){if(r.kind==='next'&&r.tagged){tagged++;streak++;}else streak=0;best=Math.max(best,streak);}
return {tagged,streak,best};};
function badges(businesses){
if(!businesses)return [];
const result=[];
for(const [tag,ids] of data.collections||[]){
const candidates=ids.filter(id=>!businesses.has(id));
if(candidates.length&&candidates.every(id=>!unsaved.has(id)&&draftState(id)!=='conflict'&&effective(id).some(t=>tagKey(t)===tagKey(tag))))
result.push(tag+' complete: all '+candidates.length+' known '+tag+' shared-chat contacts are tagged.');
}
return result;}
function items(list,values){list.replaceChildren();for(const value of values){
const li=document.createElement('li');li.textContent=value;list.append(li);}}
function recap(businesses){
const counts=new Map(),summary=report();
for(const id of initialTags.keys())if(businesses&&!businesses.has(id)&&!unsaved.has(id)){
for(const tag of newTags(id)){const key=tagKey(tag);counts.set(key,(counts.get(key)||0)+1);}}
$('quick-summary').textContent=(summary.tagged?'Nice work! ':'Good practice! ')+summary.tagged+' completed with tags, '+
results.filter(r=>r.kind==='skip').length+' skipped, '+results.filter(r=>r.kind==='business').length+
' businesses parked. Best combo: '+summary.best+'. '+(dayTagged()>=dailyGoal?'Daily goal reached!':'Every tag gets you closer.');
items($('quick-counts'),[...tagChoices].filter(([key])=>counts.has(key)).map(([key,tag])=>tag+': '+counts.get(key)));
items($('quick-badges'),badges(businesses));
quickSyncStatus(businesses);}
const roundDrafts=businesses=>sheetDrafts(businesses).filter(id=>edited.has(id)&&!verifying(id));
const roundDone=()=>completedIds(new Set(round));
function quickSheetMode(){
const line=$('quick-sheet-mode');if(!line)return;
const mode=!syncBanner?'Choices are saved as local drafts.':helperReady()?
'Choose Done to queue Sheet changes. Approve batches in the helper terminal.':
'Choose Done to finalize local choices. Prepare Sheet changes when you are ready.';
if(line.textContent!==mode)line.textContent=mode;}
function quickSyncStatus(businesses){
if(!data.faithReview)return;
const ready=helperReady(),paused=helperPaused(),ids=businesses?[...edited].filter(id=>!businesses.has(id)):[];
$('quick-save').textContent=ready?'Queue Sheet changes':'Prepare Sheet changes';
$('quick-save').disabled=!roundDrafts(businesses).length&&(ready||!roundDone().length);
$('quick-connect').hidden=ready||!syncBanner;
$('quick-connect').textContent=paused?'Review Sheet sync in triage':'Set up Sheet saving';
$('quick-review').hidden=ready;
$('quick-conflicts').hidden=!ids.some(hasConflict);
items($('quick-sync-cards'),ids.flatMap(id=>{
const text=stateText(id);
return text?[(byId.get(id).name||'Unnamed contact')+': '+text]:[];}));}
const dayTagged=()=>[...reviewed.values()].filter(entry=>entry.tag===today()).length;
const pruneHistory=()=>{historyQuick=historyQuick.filter(({u})=>!u||undo.includes(u));};
const contactMethodIcon=${QUICK_ICON_SOURCE};
const quickLine=(text,className='muted')=>{const line=document.createElement('p');line.className=className;line.textContent=text;return line;};
function quickMethods(p,name){
const list=document.createElement('ul');list.id='quick-methods';list.className='quick-methods';
list.setAttribute('aria-label','Saved emails and phones');
if(!p.saved?.length){const li=document.createElement('li');li.textContent='No saved phone or email';list.append(li);return list;}
for(const method of p.saved){
const li=document.createElement('li'),value=document.createElement('span');value.textContent=method.value;li.append(value);
for(const link of method.links){const a=document.createElement('a');a.href=link.href;a.dataset.quickMethod=link.label;
a.append(contactMethodIcon(link.label));a.setAttribute('aria-label',link.label+' '+name+' ('+method.value+')');
a.title=link.label+' '+method.value;li.append(a);}
list.append(li);}
return list;}
function relatedTags(p,businesses){
const counts=new Map();
for(const id of relatedPeople(p)){if(businesses.has(id))continue;
for(const tag of effective(id)){const key=tagKey(tag),entry=counts.get(key)||{tag,n:0};entry.n++;counts.set(key,entry);}}
return [...counts.values()].sort((a,b)=>b.n-a.n||a.tag.localeCompare(b.tag)).slice(0,5);}
// Each row renders one recognition detail for the current person, or nothing. Later features add rows here.
const quickDetailRows=[
p=>p.platforms?.length?quickLine('On '+p.platforms.join(', '),'muted quick-platforms'):null,
(p,name)=>quickMethods(p,name),
p=>quickLine(sharedText(p)||'No shared group chats saved.','muted quick-shared'),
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
let lastDone=null;
function quickSyncLast(){
const line=$('quick-sync-last'),s=lastDone&&syncState(lastDone);
const text=!s||!syncBanner?'':s.state==='saved'?'Saved to Sheet':s.state==='waiting-for-approval'?'Waiting for approval':
helperReady()||s.state!=='pending'?stateText(lastDone):'';
line.hidden=!text;line.textContent=text?(byId.get(lastDone).name||'Unnamed contact')+': '+text:'';}
function drawQuick(focus=false){
if(quick.hidden||!started)return;
const businesses=businessIds(true);
if(!businesses)message(statusMessage);
while(businesses&&at<round.length&&(businesses.has(round[at])||state.skipped.includes(round[at])||done(round[at])))at++;
const id=businesses&&!finished?round[at]:undefined,showRecap=id===undefined;
if(householdOffer?.where==='quick'&&householdOffer.id!==id)householdOffer=null;
focus=focus||id!==shown&&$('quick-card').contains(document.activeElement);shown=id;
$('quick-card').hidden=showRecap;$('quick-recap').hidden=!showRecap;
const reviewedThisRound=Math.min(at,round.length),ring=$('quick-ring');
ring.setAttribute('aria-valuenow',String(reviewedThisRound));ring.setAttribute('aria-valuemax',String(Math.max(round.length,1)));
$('quick-arc').setAttribute('stroke-dasharray',(round.length?100*reviewedThisRound/round.length:0)+' 100');
$('quick-progress').textContent=reviewedThisRound+' of '+round.length+' through this round';
const n=totalTagged(),{streak}=report();
$('quick-score').textContent='Level '+(1+Math.floor(n/5))+' · '+(10*n)+' XP · '+streak+
(streak>1?' combo':' streak')+' · Daily goal '+dayTagged()+'/'+dailyGoal;
pruneHistory();$('quick-undo').disabled=!historyQuick.length;quickSyncLast();
if(showRecap){recap(businesses);if(focus)$('quick-finish').focus();return;}
const p=byId.get(id),name=p.name||'Unnamed contact',mine=explicit(id),tags=new Set(mine.map(tagKey)),inherited=inheritedByKey(mine);
if(!initialTags.has(id)){initialTags.set(id,tags);initialFaith.set(id,savedFaith(id));}
quickSheetMode();
$('quick-name').textContent=name;
const avatar=$('quick-avatar');
if(avatar.dataset.id!==id){avatar.dataset.id=id;
avatar.textContent=p.named?name.trim().split(/\\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase():'?';
if(p.photo){const image=document.createElement('img');image.alt='';
image.addEventListener('error',()=>image.remove(),{once:true});image.src=p.photo;avatar.append(image);}}
$('quick-activity').textContent=activityText(p);
const suggestions=suggestionsFor(id);
const suggested=new Map((suggestions??[]).map(row=>[tagKey(row.tag),row]));
const counts=new Map((suggestionRows.get(id)??[]).map(row=>[tagKey(row.tag),row.relatedCount]));
$('quick-accept').hidden=!suggestions?.some(row=>row.confidence>=ACCEPT_CONFIDENCE);
const details=$('quick-details'),focusedLink=details.contains(document.activeElement)?document.activeElement.getAttribute('href'):null;
details.replaceChildren();
for(const row of quickDetailRows){const node=row(p,name,mine,businesses,suggestions);if(node)details.append(node);}
if(focusedLink!==null&&!focus)[...details.querySelectorAll('a')].find(a=>a.getAttribute('href')===focusedLink)?.focus({preventScroll:true});
const chips=$('quick-chips'),previous=document.activeElement?.dataset.quickTag;
chips.replaceChildren();
if(!tagChoices.size)chips.textContent='No tag choices yet. Add a tag in triage to use it here.';
const ordered=[...tagChoices].sort(([a],[b])=>(counts.get(b)??0)-(counts.get(a)??0));
for(const [i,[key,tag]] of ordered.entries()){
const b=document.createElement('button');b.type='button';b.className='tag-choice';b.dataset.quickTag=key;
b.setAttribute('aria-pressed',String(tags.has(key)));b.setAttribute('aria-label',tag+' for '+name);
markInheritedChoice(b,inherited.get(key));
markSuggestedChoice(b,suggested.get(key));
if(i<18){const k=document.createElement('kbd'),number=String(i%9+1);
k.textContent=(i>=9?'⇧':'')+number;k.setAttribute('aria-hidden','true');b.append(k);
b.setAttribute('aria-keyshortcuts',(i>=9?'Shift+':'')+number);}
b.append(tag);b.addEventListener('click',()=>choose('tag',tag));chips.append(b);
if(!focus&&previous===key)b.focus({preventScroll:true});}
fillHouseholdOffer($('quick-household-offer'),'quick',quickHousehold,()=>$('quick-name').focus());
const faith=$('quick-faith');
if(faith){faith.setAttribute('aria-pressed',String(savedFaith(id)));faith.setAttribute('aria-label','Christian for '+name);}
$('quick-business').setAttribute('aria-pressed',String(reviewOf(id)==='business'));
$('quick-business').setAttribute('aria-label','Business for '+name);
if(focus)$('quick-name').focus();}
function celebrate(kind){
const spark=$('quick-spark');spark.removeAttribute('data-effect');
if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
spark.getBoundingClientRect();spark.dataset.effect=kind;}
function startQuick(){
hideUndo();
at=0;finished=false;historyQuick=[];results=[];initialTags=new Map();initialFaith=new Map();edited=new Set();gesture=null;
$('quick-sync-message').textContent='';message('');
loadProgress();const businesses=businessIds(true),kind=$('quick-round').value;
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
round=(kind==='random'?candidates.slice(0,10):candidates).map(p=>p.id);
started=true;drawQuick(true);}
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
const step=at,was=reviewed.get(id),tagged=kind==='next'&&newTags(id).length>0,oldTotal=totalTagged();
const faithRound=$('quick-round').value==='faith',faithChanged=savedFaith(id)!==initialFaith.get(id);
const tag=tagged?(was?.tag||today()):!faithRound&&!faithChanged?(was?.tag??''):was?.tag;
const faith=was?.faith||faithRound||faithChanged;
const stamp=kind==='next'?{...(tag===undefined?{}:{tag}),...(faith?{faith:true}:{})}:undefined;
const changed=stamp!==undefined&&JSON.stringify(stamp)!==JSON.stringify(was);
const update=changed&&writeProgress(id,stamp,was);
results.push({kind,tagged});at++;if(kind==='next')lastDone=id;
historyQuick.push({u,restore:()=>{
if(u&&!undoEdit(u))return false;
const restored=!update||writeProgress(id,was,stamp);
results.pop();at=step;finished=false;return restored?'undone':'stats-changed';}});
drawQuick(true);
if(kind==='business'){message('Done. Business excluded from Sheet changes.');celebrate('business');}
else if(kind==='skip')message('Skipped for now.');
else if(!changed||update){
const n=totalTagged(),{streak}=report();
const milestone=n>oldTotal&&milestones.includes(n),goal=n>oldTotal&&dayTagged()===dailyGoal;
message(milestone?n+' people tagged! Milestone unlocked.':goal?'Daily goal reached!':
tagged?(n>oldTotal?'+10 XP. ':'')+(streak>1?streak+' in a row!':'Tagged!'):'Done. On to the next person!');
if(milestone||goal||streak>1)celebrate('win');}}
function choose(kind,tag){
if($('quick-card').hidden)return;
const id=round[at],businesses=businessIds(true);
if(!businesses||businesses.has(id)||state.skipped.includes(id)){drawQuick(true);return;}
hideUndo();
message('');
if((kind==='tag'||kind==='faith'||kind==='business')&&waitForReadback(id)){message(statusMessage);return;}
const previous=undo.length;
if(kind==='tag'||kind==='faith'||kind==='business'){
const beforeBadges=kind==='tag'?badges(businesses):[];
const adding=kind==='tag'&&!explicit(id).some(t=>tagKey(t)===tagKey(tag));
const result=editCard(id,kind==='tag'?
{[explicit(id).some(t=>tagKey(t)===tagKey(tag))?'remove':'add']:[tag]}:
kind==='faith'?{christian:!savedFaith(id)}:{business:reviewOf(id)!=='business'});
if(result==='blocked'){message('Resolve the draft in triage or check the tag limit.');return;}
if(result==='failed'||result==='waiting'){message(statusMessage);drawQuick();return;}
edited.add(id);
if(undo.length>previous){const u=undo.at(-1);historyQuick.push({u,restore:()=>undoEdit(u)});}
if(adding)offerHousehold(id,tag,'quick');
render();
const earned=kind==='tag'&&badges(businesses).find(b=>!beforeBadges.includes(b));
message(earned||'Choice saved locally. Choose Done to finalize it.');if(earned)celebrate('win');return;}
if(kind==='skip'){
if(!saveSkip(id)){message(statusMessage);drawQuick(true);return;}
complete(id,kind,undo.at(-1));render();return;}
const add=kind==='accept'?suggestionChoices(id,businesses):[];
if(kind==='accept'&&!add.length){drawQuick();message(evidenceError||'No suggestions meet the accept threshold.');return;}
const action=saveDone(id,add);
if(!action){message(statusMessage);return;}
edited.add(id);
if(action.kind==='draft'){
historyQuick.push({u:action,restore:()=>undoEdit(action)});
render();message(statusMessage);showUndo('Suggested tags drafted.',action,undoQuick);return;}
complete(id,action.restoreBusiness?'business':'next',action);render();
showUndo(add.length?'Accepted suggestions and marked done.':'Marked done.',action,undoQuick);}
function quickHousehold(){
if($('quick-card').hidden)return;
const result=tagHousehold();
if(!result){drawQuick();return;}
for(const id of result.ids)edited.add(id);
if(result.action)historyQuick.push({u:result.action,restore:()=>undoEdit(result.action)});
render();message(result.text.trim());$('quick-name').focus();
if(result.action)showUndo(result.text.trim(),result.action,undoQuick);}
function undoQuick(){
pruneHistory();const entry=historyQuick.at(-1),result=entry?.restore();if(!result)return;
if(entry.u===toastAction)hideUndo();
historyQuick.pop();if(result!=='stats-changed')message('Undone.');render();drawQuick(true);}
function routeQuick(){
const on=location.hash.split('&',1)[0]===quickHash;quick.hidden=!on;$('friendship-tags').hidden=on;
hideUndo();householdOffer=null;
if(on&&batchMode){batchMode=false;clearBatch();}
for(const link of document.querySelectorAll('.site-nav a[href="triage.html"],.site-nav a[href="triage.html#quick-tag"]'))
if(link.hash===quickHash?on:!on)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
if(on){if(!started)startQuick();else drawQuick(true);}
else if(started){render();if(location.hash==='#tag-sync'){
$('tag-sync').open=true;$('tag-sync').querySelector('summary').focus();}
else if(location.hash==='#tag-sync-banner'&&syncBanner)$('tag-sync-key').focus();
else if(location.hash==='#tag-queue-drafts'){
const drafts=$('tag-queue-drafts');drafts.click();drafts.focus();}
else $('tag-quick-link').focus();}}
window.addEventListener('hashchange',routeQuick);
window.addEventListener('storage',e=>{if(!quick.hidden){if(e.key===progressKey||e.key===null)loadProgress();drawQuick();}});
$('quick-round').addEventListener('change',startQuick);
$('quick-restart').addEventListener('click',startQuick);
$('quick-reset').addEventListener('click',()=>{try{localStorage.removeItem(progressKey);startQuick();
message('Game stats reset. Your saved choices are unchanged.');}catch{message('Game stats could not be reset.');}});
$('quick-faith')?.addEventListener('click',()=>choose('faith'));
for(const kind of ['business','done','skip','accept'])$('quick-'+kind).addEventListener('click',()=>choose(kind));
$('quick-stop').addEventListener('click',()=>{finished=true;drawQuick(true);});
$('quick-undo').addEventListener('click',undoQuick);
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
if(e.defaultPrevented||e.repeat||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.target.closest('select,input,textarea,[contenteditable]'))return;
const key=e.key.toLowerCase(),digit=e.shiftKey?(/^Digit([1-9])$/.exec(e.code)?.[1]):(/^[1-9]$/.test(key)?key:null);
const chip=digit?$('quick-chips').children[Number(digit)-1+(e.shiftKey?9:0)]:null;
const tag=tagChoices.get(chip?.dataset.quickTag);
if(tag!==undefined&&!$('quick-card').hidden)choose('tag',tag);
else if(e.shiftKey)return;
else if(key==='z'&&historyQuick.length)undoQuick();
else if($('quick-card').hidden)return;
else if(key==='c'&&data.faithReview)choose('faith');
else if(key==='h'&&householdOffer?.where==='quick'&&householdPlan()?.todo.length)quickHousehold();
else if(key==='b')choose('business');
else if(key==='s')choose('skip');
else if(key==='a'&&!$('quick-accept').hidden)choose('accept');
else if((key===' '||key==='enter')&&!e.target.closest('a,button'))choose('done');
else return;e.preventDefault();});
const swipeCard=$('quick-card');
swipeCard.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'&&e.isPrimary&&!e.target.closest('button'))
gesture={id:e.pointerId,x:e.clientX,y:e.clientY};});
swipeCard.addEventListener('pointercancel',()=>{gesture=null;});
swipeCard.addEventListener('pointerup',e=>{if(gesture?.id!==e.pointerId)return;
const x=e.clientX-gesture.x,y=e.clientY-gesture.y;gesture=null;
if(Math.abs(x)>55&&Math.abs(x)>Math.abs(y)*1.5)choose(x<0?'done':'skip');});
renderQuick=drawQuick;
routeQuick();
`;

export { QUICK_TAG_HASH, QUICK_TAG_SCRIPT, QUICK_TAG_STYLE, quickTagPanel };
