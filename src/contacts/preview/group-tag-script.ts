import { GROUP_TAG_DRAFT_SOURCE } from '../model/group-tag-drafts.ts';

// This fragment uses the same tag choices, draft guards, and undo stack as the triage cards.
export const GROUP_TAG_SCRIPT = `
function initGroupTags(){
const element=$('group-tag-data');if(!element)return null;
${GROUP_TAG_DRAFT_SOURCE}
const {scope,groups,chartMembers}=JSON.parse(element.textContent);
const chartPeople=new Map(chartMembers.map(p=>[p.id,p]));
const dialog=$('tag-group-dialog'),list=$('tag-group-list'),view=$('tag-groups'),search=$('tag-group-search');
const find=$('tag-group-find'),add=$('tag-group-add'),choices=$('tag-group-choices'),members=$('tag-group-members');
const apply=$('tag-group-apply'),notice=$('tag-group-status'),issue=$('tag-group-issue');
const editButton=(text,run)=>{const b=document.createElement('button');b.type='button';b.className='tag-button';
b.textContent=text;b.addEventListener('click',run);return b;};
let group=null,chosen=new Map(),manual=new Map(),edits=null,initial=null,rule=null,opener=null;
let chartTags=new Map();
const chartBusiness=(member,settings)=>preferences.businessState(settings,member.businessTag,member.businessBasis).active;
const isBusiness=(member,settings)=>chartBusiness(member,settings)||
member.contactId!==undefined&&(reviewOf(member.contactId)==='business'||
preferences.businessState(settings,byId.get(member.contactId).businessTag,byId.get(member.contactId).businessBasis).active);
const label=group=>group.platform+' · '+(group.count===null?'Member count unknown':
group.count+' '+(group.count===1?'member':'members'))+' · '+(group.latest?'Last active '+group.latest:'Activity date unknown');
const raw=()=>localStorage.getItem(scope);
const read=()=>{const key=raw();return {key,state:readGroupTagDrafts(key)};};
function write(expected,next){
if(!isGroupTagDrafts(next))throw new Error('Invalid group draft');
const key=JSON.stringify({version:[...crypto.getRandomValues(new Uint32Array(4))],state:next});
if(raw()!==expected)throw new Error('Group drafts changed');
localStorage.setItem(scope,key);return key;}
const chartTagsOf=(m,records)=>[...new Map(m.chartIds.flatMap(id=>(records.get(id)??[]).map(tag=>[tagKey(tag),tag]))).values()];
const tagsOf=m=>m.contactId===undefined?chartTagsOf(m,chartTags):explicit(m.contactId);
const missing=(tags,added)=>{const have=new Set(resolve(tags).effective.map(tagKey));return added.filter(t=>!have.has(tagKey(t)));};
const pending=(m,tags)=>missing(tagsOf(m),tags);
const newcomer=(m,rule)=>m.roster.length>0&&!m.roster.some(key=>rule.reviewed.has(key));
const deferred=m=>m.contactId!==undefined&&(awaitingDone(m.contactId)||hasConflict(m.contactId)||
unsaved.has(m.contactId)||verifying(m.contactId));
const baseReason=m=>!m.id?'Identity not available':m.owner?'You':isBusiness(m,edits)?'Business':
deferred(m)?'Finish or resolve the individual review first':'';
const reviewRows=()=>[...members.querySelectorAll('input:not(:disabled)')].map(box=>{
const index=Number(box.dataset.memberIndex);return {box,index,member:group.members[index]};});
const exceptions=rows=>rule?rows.filter(({member,index})=>
manual.get(index)===false&&newcomer(member,rule)).map(({member})=>member):[];
const reviewable=g=>!g.members.every(m=>!m.id||m.owner);
const available=()=>new Map([...tagChoices,...initial.state.rules.flatMap(([,tag])=>
tagChoices.has(tagKey(tag))||retired.has(tagKey(tag))?[]:[[tagKey(tag),tag]]),...manual]);
function commitCustom(){
if(rule)return;
const tag=find.value.trim().replace(/\\s+/g,' ');
if(!validTag(tag)||retired.has(tagKey(tag)))return;
const key=tagKey(tag);if(!available().has(key))manual.set(key,tag);
chosen.set(key,available().get(key));find.value='';drawChoices();drawMembers();find.focus();}
function drawChoices(focus){
choices.replaceChildren();if(rule)return;
const term=tagKey(find.value.trim()),options=available(),inherited=inheritedByKey([...chosen.values()]);
for(const [key,tag] of options){
if(!chosen.has(key)&&!key.includes(term))continue;
const button=editButton(tag,()=>{
if(!chosen.delete(key))chosen.set(key,tag);drawChoices(key);drawMembers();
});
button.className='tag-choice';button.setAttribute('aria-pressed',String(chosen.has(key)));
markInheritedChoice(button,inherited.get(key));choices.append(button);
if(key===focus)button.focus({preventScroll:true});}
const value=find.value.trim().replace(/\\s+/g,' ');
add.hidden=!validTag(value)||options.has(tagKey(value))||retired.has(tagKey(value));}
function drawMembers(){
const tags=[...chosen.values()];members.replaceChildren();let eligible=0;
for(const [index,member] of group.members.entries()){
const mine=tagsOf(member),want=pending(member,tags);
const reason=baseReason(member)||(!tags.length?'Choose tags above':!want.length?'Already has these tags':
resolve([...mine,...want]).effective.length>Math.max(MAX,resolve(mine).effective.length)?'Tag limit reached':'');
const row=document.createElement('li'),item=document.createElement('label'),box=document.createElement('input');
box.type='checkbox';box.disabled=!!reason;box.dataset.memberIndex=String(index);
box.checked=!reason&&(manual.get(index)??(!rule||newcomer(member,rule)));
if(!reason)eligible++;
box.addEventListener('change',()=>{manual.set(index,box.checked);updateCount();});
item.append(box,member.name+(reason?' — '+reason:member.contactId===undefined?' — Chart only':''));
row.append(item);
if(mine.length){const info=document.createElement('small');info.textContent='Current tags: '+describe(mine);row.append(info);}
members.append(row);}
if(group.count===null||group.count>group.members.length){
const note=document.createElement('li');note.textContent='Members without an identified person cannot be tagged.';members.append(note);}
function updateCount(){
const rows=reviewRows(),selected=rows.filter(({box})=>box.checked).length,excluded=exceptions(rows).length;
$('tag-group-selection').textContent=selected+' selected of '+eligible+' eligible';
apply.textContent=!selected&&excluded?'Save exceptions':'Apply to '+selected;apply.disabled=!selected&&!excluded;}
updateCount();}
function open(g,from,suggestion=null){
try{initial=read();edits=preferences.read();}
catch{notice.textContent='Saved group drafts or business choices could not be read. No tags changed.';return;}
group=g;rule=suggestion;opener=from;chartTags=new Map(initial.state.chartTags);chosen=new Map();manual=new Map();
if(suggestion)chosen.set(tagKey(suggestion.tag),suggestion.tag);
$('tag-group-picker').hidden=!!suggestion;
const detail=$('tag-group-suggestion');detail.hidden=!suggestion;
detail.textContent=suggestion?'Tag for new members: '+suggestion.tag:'';
$('tag-group-title').textContent=g.name;$('tag-group-context').textContent=label(g)+
(g.key?'':'. New-member suggestions are unavailable without a stable group ID.');
find.value='';issue.textContent='';drawChoices();drawMembers();dialog.showModal();
if(!suggestion)find.focus();}
function refresh(){
if(!view.open||dialog.open)return;
let state,settings;
try{state=read().state;settings=preferences.read();}
catch{notice.textContent='Saved group drafts or business choices could not be read.';}
const records=new Map(state?.chartTags??[]),rules=new Map();
for(const [key,tag,ids] of state?.rules??[]){
if(retired.has(tagKey(tag)))continue;
const values=rules.get(key)??[];values.push({tag,reviewed:new Set(ids)});rules.set(key,values);}
const term=search.value.trim().toLocaleLowerCase(),rows=[];
for(const g of groups){
if(![g.name,g.platform].some(v=>v.toLocaleLowerCase().includes(term)))continue;
const row=document.createElement('li'),title=document.createElement('strong'),small=document.createElement('small');
row.dataset.route=g.route;
title.textContent=g.name;small.textContent=label(g);row.append(title,small);
if(reviewable(g)){
const button=editButton('Tag members',()=>open(g,button));row.append(button);}
if(window.heartbeatHasWorkspaceGroup?.(g.route)){
const inspect=editButton('Group details',()=>window.heartbeatOpenWorkspaceGroup(g.route,inspect));
row.append(inspect);}
for(const rule of rules.get(g.key)??[]){
if(!settings||!g.members.some(m=>m.id&&!m.owner&&!isBusiness(m,settings)&&!deferred(m)&&newcomer(m,rule)&&
missing(m.contactId===undefined?chartTagsOf(m,records):explicit(m.contactId),[rule.tag]).length))continue;
const button=editButton('Review new members: '+rule.tag,()=>open(g,button,rule));row.append(button);}
rows.push(row);}
if(!rows.length){const row=document.createElement('li');row.textContent=term?'No matching groups.':'No saved group chats.';rows.push(row);}
list.replaceChildren(...rows);}
function applyGroup(){
let currentEdits,next;
try{if(raw()!==initial.key)throw new Error('Group drafts changed');currentEdits=preferences.read();
next={chartTags:new Map(initial.state.chartTags),rules:new Map(initial.state.rules.map(row=>[JSON.stringify([row[0],tagKey(row[1])]),row]))};}
catch{issue.textContent='Saved group drafts or business choices changed. Reopen this review before applying.';return;}
const rows=reviewRows(),targets=rows.filter(({box})=>box.checked).map(({member})=>member);
const tags=[...chosen.values()],start=undo.length;
let sheets=0,charts=0,blocked=0,rememberFailed=false,restoreGroup=null;
const touched=new Set(),failed=new Set();
for(const m of targets){
if(!m.id||m.owner||isBusiness(m,currentEdits)||deferred(m)){blocked++;failed.add(m.id);continue;}
const added=pending(m,tags);if(!added.length)continue;
const mine=tagsOf(m),after=[...mine,...added];
if(!validTags(after)||resolve(after).effective.length>Math.max(MAX,resolve(mine).effective.length)){blocked++;failed.add(m.id);continue;}
if(m.contactId===undefined){next.chartTags.set(m.id,[...(next.chartTags.get(m.id)??[]),...added]);charts++;}
else if(saveGroupMember(m.contactId,after))sheets++;
else{blocked++;failed.add(m.id);continue;}
for(const tag of added)touched.add(tagKey(tag));}
const canRemember=m=>m.id&&!m.owner&&!failed.has(m.id)&&!isBusiness(m,currentEdits)&&!deferred(m);
const excluded=exceptions(rows).filter(canRemember),selectable=new Set(rows.map(({member})=>member));
if(group.key)for(const [key,tag] of chosen){
const applied=touched.has(key);
if(!applied&&(!excluded.length||key!==tagKey(rule?.tag??'')))continue;
const reviewed=applied?group.members.filter(m=>canRemember(m)&&(selectable.has(m)||!pending(m,[tag]).length)):excluded;
const entry=JSON.stringify([group.key,key]),previous=next.rules.get(entry)?.[2]??[];
next.rules.set(entry,[group.key,tag,[...new Set([...previous,...reviewed.flatMap(m=>m.roster)])]]);
}
const state={chartTags:[...next.chartTags],rules:[...next.rules.values()]};
if(charts||JSON.stringify(state.rules)!==JSON.stringify(initial.state.rules)){
try{const previous=initial.key,saved=write(previous,state);
restoreGroup=()=>{if(raw()!==saved)return false;
if(previous===null)localStorage.removeItem(scope);else localStorage.setItem(scope,previous);return true;};}
catch{blocked+=charts;charts=0;rememberFailed=true;}}
const actions=undo.splice(start),total=sheets+charts;
if(!total&&!restoreGroup){
issue.textContent=blocked||rememberFailed?'No changes saved. Check member eligibility or browser storage.':'No members need these tags.';return;}
const action={kind:'batch',id:actions[0]?.id??current,actions,restoreGroup,chartCount:charts};
undo.push(action);dialog.close();
const summary=total?total+' '+(total===1?'member':'members')+' tagged.':'New-member exceptions saved.';
const message=summary+(charts?' '+charts+' chart only.':'')+
(blocked?' '+blocked+' not saved.':'')+
(rememberFailed?' New-member suggestions could not be saved.':'');
notice.textContent=message;status(message);render();showUndo(summary,action);
(list.querySelector('[data-route="'+group.route+'"] button')??view.querySelector('summary')).focus();
}
function exportGroupTagging(settings){
const state=read().state;
const chartTags=state.chartTags.filter(([id])=>!chartPeople.has(id)||!chartBusiness(chartPeople.get(id),settings));
return chartTags.length||state.rules.length?{chartTags,rules:state.rules}:undefined;}
function importGroupTagging(incoming){
const previous=read(),settings=preferences.read();
const chartTags=new Map(previous.state.chartTags),rules=new Map(previous.state.rules.map(row=>[JSON.stringify([row[0],tagKey(row[1])]),row]));
let loaded=0,kept=0;
for(const [id,tags] of incoming.chartTags){
const m=chartPeople.get(id);
if((m&&chartBusiness(m,settings))||chartTags.has(id)){kept++;continue;}
chartTags.set(id,tags);loaded++;}
for(const row of incoming.rules){
const key=JSON.stringify([row[0],tagKey(row[1])]);
if(rules.has(key)){kept++;continue;}
rules.set(key,row);loaded++;}
if(loaded)write(previous.key,{chartTags:[...chartTags],rules:[...rules.values()]});
refresh();
return '; '+loaded+' group or chart draft(s) loaded'+(kept?', '+kept+' existing or unavailable item(s) not replaced':'');}
function route(){
const id=new URLSearchParams(location.hash.slice(1)).get('tag-group');
if(id===null)return;
view.open=true;
const target=groups.find(g=>g.route===id);
if(!dialog.open&&target&&reviewable(target))open(target,view.querySelector('summary'));
else if(!target)notice.textContent='That group is no longer in this view.';}
window.heartbeatReopenGroupTagReview=(id,from)=>{
const target=groups.find(g=>g.route===id);
if(!target||dialog.open||!reviewable(target))return false;
open(target,from);return true;};
dialog.addEventListener('close',()=>{if(opener?.isConnected)opener.focus();});
search.addEventListener('input',refresh);view.addEventListener('toggle',()=>{if(view.open)refresh();});
find.addEventListener('input',()=>drawChoices());
find.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();if(!add.hidden)commitCustom();}});
add.addEventListener('click',commitCustom);
apply.addEventListener('click',applyGroup);
$('tag-group-cancel').addEventListener('click',()=>dialog.close());
window.addEventListener('hashchange',route);
window.addEventListener('storage',e=>{if((e.key===scope||e.key===null)&&view.open)refresh();});
view.open=new URLSearchParams(location.hash.slice(1)).has('tag-group');
route();
return {refresh,exportGroupTagging,importGroupTagging,isGroupTagDrafts,renderDrafts(list){
try{const state=exportGroupTagging(preferences.read());
for(const [id,tags] of state?.chartTags??[]){
const item=document.createElement('li');
const person=chartPeople.get(id);
item.textContent=(person?.name??'Unmatched chart draft')+': '+describe(tags)+' (chart only; not sent to the Sheet)';
list.append(item);}
return !!state;}
catch{notice.textContent='Saved group drafts or business choices could not be read.';return false;}}};
}
`;
