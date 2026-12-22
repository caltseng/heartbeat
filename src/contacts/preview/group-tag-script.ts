import { GROUP_TAG_DRAFT_SOURCE } from '../model/group-tag-drafts.ts';

// This fragment uses the same tag choices, draft guards, and undo stack as the triage cards.
export const GROUP_TAG_SCRIPT = `
function initGroupTags(){
const element=$('group-tag-data');if(!element)return null;
${GROUP_TAG_DRAFT_SOURCE}
const {scope,groups,chartMembers}=JSON.parse(element.textContent);
const chartPeople=new Map(chartMembers.map(p=>[p.id,p]));
const groupsById=new Map(groups.map(g=>[g.id,g]));
const dialog=$('tag-group-dialog'),list=$('tag-group-list'),view=$('tag-groups'),search=$('tag-group-search');
const find=$('tag-group-find'),add=$('tag-group-add'),choices=$('tag-group-choices'),members=$('tag-group-members');
const apply=$('tag-group-apply'),notice=$('tag-group-status'),issue=$('tag-group-issue'),groupUndo=$('tag-group-undo');
if(!find)return null;
const editButton=(text,run)=>{const b=document.createElement('button');b.type='button';b.className='ui-button tag-button';
b.textContent=text;b.addEventListener('click',run);return b;};
let group=null,chosen=new Map(),manual=new Map(),custom=new Map(),edits=null,initial=null,rule=null,opener=null;
let chartGroup=null,linkable=null,liveContact=null;
let chartTags=new Map();
const chartBusiness=(member,settings)=>preferences.businessState(settings,member.businessTag,member.businessBasis).active;
const isBusiness=(member,settings)=>chartBusiness(member,settings)||
!!byId.get(member.contactId)&&(reviewOf(member.contactId)==='business'||chartBusiness(byId.get(member.contactId),settings));
const label=group=>group.platform+' · '+(group.count===null?'Member count unknown':
group.count+' '+(group.count===1?'member':'members'))+' · '+(group.latest?'Last active '+group.latest:'Activity date unknown');
const raw=()=>localStorage.getItem(scope);
const read=()=>{const key=raw();return {key,state:readGroupTagDrafts(key)};};
const indexRules=rules=>new Map(rules.map(row=>[JSON.stringify([row[0],tagKey(row[1])]),row]));
function write(expected,next){
if(!isGroupTagDrafts(next))throw new Error('Invalid group draft');
const key=JSON.stringify({version:[...crypto.getRandomValues(new Uint32Array(4))],state:next});
if(raw()!==expected)throw new Error('Group drafts changed');
localStorage.setItem(scope,key);return key;}
const chartTagsOf=(m,records)=>[...new Map(m.chartIds.flatMap(id=>(records.get(id)??[]).map(tag=>[tagKey(tag),tag]))).values()];
const linked=m=>byId.has(m.contactId);
const verified=m=>m.nodes.length>0&&m.nodes.every(id=>liveContact?.(id)===m.contactId);
const tagsOf=m=>linked(m)?explicit(m.contactId):chartTagsOf(m,chartTags);
const missing=(tags,added)=>{const have=new Set(resolve(tags).effective.map(tagKey));return added.filter(t=>!have.has(tagKey(t)));};
const pending=(m,tags)=>missing(tagsOf(m),tags);
const newcomer=(m,rule)=>m.roster.length>0&&!m.roster.some(key=>rule.reviewed.has(key));
const deferred=m=>linked(m)&&(needsDone(m.contactId)||hasConflict(m.contactId)||
unsaved.has(m.contactId)||verifying(m.contactId)||inline&&(hasOtherDraft(m.contactId)||restoringAction(m.contactId)));
const baseReason=(m,settings)=>m.owner?'You':isBusiness(m,settings)?'Business':
inline&&!linked(m)?'Not linked to the Sheet':inline&&!verified(m)?'Separate these people before tagging.':!m.id?'Identity not available':
deferred(m)?'Finish or resolve the individual review in Triage':'';
const reviewRows=()=>[...members.querySelectorAll('input:not(:disabled)')].map(box=>{
const index=Number(box.dataset.memberIndex);return {box,index,member:group.members[index]};});
const exceptions=rows=>rule?rows.filter(({member,index})=>
manual.get(index)===false&&newcomer(member,rule)).map(({member})=>member):[];
const reviewable=g=>!g.members.every(m=>!m.id||m.owner);
const available=()=>new Map([...tagChoices,...initial.state.rules.flatMap(([,tag])=>
tagChoices.has(tagKey(tag))||retired.has(tagKey(tag))?[]:[[tagKey(tag),tag]]),...custom]);
function choose(tag,key){
if(inline&&triageOnly(tag)){issue.textContent='Choose Review member tags to review all changes for this tag.';return;}
issue.textContent='';chosen.set(key,tag);
}
function commitCustom(){
if(!initial||rule)return;
const tag=find.value.trim().replace(/\\s+/g,' ');
if(!validTag(tag)||retired.has(tagKey(tag)))return;
const key=tagKey(tag);if(!available().has(key))custom.set(key,tag);
choose(available().get(key),key);find.value='';drawChoices();drawMembers();find.focus();}
function drawChoices(focus){
choices.replaceChildren();if(!initial||rule)return;
const term=tagKey(find.value.trim()),options=available(),inherited=inheritedByKey([...chosen.values()]);
for(const [key,tag] of options){
if(!chosen.has(key)&&!key.includes(term))continue;
const button=editButton(tag,()=>{
if(!chosen.delete(key))choose(tag,key);else issue.textContent='';drawChoices(key);drawMembers();
});
button.className='ui-chip tag-choice';button.dataset.tagKey=key;button.setAttribute('aria-pressed',String(chosen.has(key)));
if(!inline&&chosen.has(key))styleTagChoiceCheck(button);
markInheritedChoice(button,inherited.get(key));choices.append(button);
if(key===focus)button.focus({preventScroll:true});}
const value=find.value.trim().replace(/\\s+/g,' ');
add.hidden=!validTag(value)||options.has(tagKey(value))||retired.has(tagKey(value));}
function drawMembers(){
const focus=members.contains(document.activeElement)?document.activeElement.dataset.memberIndex:null;
const tags=[...chosen.values()];members.replaceChildren();let eligible=0;
for(const [index,member] of group.members.entries()){
if(inline&&(member.owner||isBusiness(member,edits)))continue;
const mine=tagsOf(member),want=pending(member,tags);
const reason=baseReason(member,edits)||(!tags.length?(inline?'':'Choose tags above'):!want.length?'Already has these tags':
!validTags([...mine,...want])||resolve([...mine,...want]).effective.length>Math.max(MAX,resolve(mine).effective.length)?'Tag limit reached':'');
const row=document.createElement('li'),item=document.createElement('label'),box=document.createElement('input');
box.className='ui-check';box.type='checkbox';box.disabled=!!reason;box.dataset.memberIndex=String(index);
box.checked=!reason&&(manual.get(index)??(!rule||newcomer(member,rule)));
if(!reason)eligible++;
box.addEventListener('change',()=>{manual.set(index,box.checked);updateCount();});
const label=document.createElement('span');label.textContent=member.name;
label.title=member.name;
if(reason||!linked(member)){const detail=document.createElement('small');
detail.textContent=reason||'Chart only';label.append(detail);}
item.append(box,label);
row.append(item);
if(inline){const values=document.createElement('ul');values.className='tag-values';values.setAttribute('aria-label','Current tags for '+member.name);
const combined=[...new Map([...chartTagsOf(member,chartTags),...mine].map(t=>[tagKey(t),t])).values()];
fill(values,combined,'No tags yet');
for(const tag of values.querySelectorAll('.tag'))tag.title=tag.textContent;
row.append(values);}
else if(mine.length){const info=document.createElement('small');info.textContent='Current tags: '+describe(mine);row.append(info);}
members.append(row);if(box.dataset.memberIndex===focus&&!box.disabled)box.focus({preventScroll:true});}
if(!inline&&(group.count===null||group.count>group.members.length)){
const note=document.createElement('li');note.textContent='Members without an identified person cannot be tagged.';members.append(note);}
function updateCount(){
const rows=reviewRows(),selected=rows.filter(({box})=>box.checked).length,excluded=exceptions(rows).length;
$('tag-group-selection').textContent=inline&&!eligible&&!tags.length?'':selected+' selected of '+eligible+' eligible';
apply.textContent=!selected&&excluded?'Save exceptions':selected?'Apply to '+selected:'Apply';
apply.disabled=(!selected&&!excluded)||!tags.length;}
updateCount();}
function open(g,from,suggestion=null){
try{initial=read();edits=preferences.read();}
catch{
if(inline){initial=null;$('tag-group-picker').hidden=apply.hidden=groupUndo.hidden=true;
members.replaceChildren();$('tag-group-selection').textContent='';$('tag-group-context').textContent='Tagging is unavailable.';}
(notice??issue).textContent='Saved group drafts or business choices could not be read. No tags changed.';return;}
group=g;rule=suggestion;opener=from;chartTags=new Map(initial.state.chartTags);chosen=new Map();manual=new Map();custom=new Map();
if(suggestion)chosen.set(tagKey(suggestion.tag),suggestion.tag);
find.value='';issue.textContent='';
if(inline){refreshChart();const link=$('tag-group-link');
(find.closest('[hidden]')?(link.hidden?from:link):find).focus({preventScroll:true});return;}
$('tag-group-picker').hidden=!!suggestion;
const detail=$('tag-group-suggestion');detail.hidden=!suggestion;
detail.textContent=suggestion?'Tag for new members: '+suggestion.tag:'';
$('tag-group-title').textContent=g.name;$('tag-group-context').textContent=label(g)+
(g.key?'':'. New-member suggestions are unavailable without a stable group ID.');
drawChoices();drawMembers();dialog.showModal();
if(!suggestion)find.focus();}
function refreshChart(){
if(!chartGroup||dialog.hidden||group!==chartGroup||!initial)return;
try{
edits=preferences.read();chartTags=new Map(read().state.chartTags);
const roster=group.members.filter(m=>!m.owner&&!isBusiness(m,edits));
const count=roster.filter(m=>!baseReason(m,edits)).length;
const unlinked=roster.filter(m=>!linked(m));
const allLinks=[...new Set(unlinked.flatMap(m=>m.nodes.filter(id=>linkable?.has(id))))];
const unlisted=group.count===null?null:group.count-group.members.length;
const link=$('tag-group-link');
link.hidden=!unlinked.length&&unlisted===0;
const params=new URLSearchParams(allLinks.map(id=>['member',id]));
link.href=allLinks.length?'link-people.html#'+params:'sources.html';
link.textContent=allLinks.length?'Link group members to saved contacts':'Review contacts and group data';
$('tag-group-context').textContent=count+' '+(count===1?'member can':'members can')+' be tagged now.'+
(unlinked.length?' '+unlinked.length+' '+(unlinked.length===1?'needs a Sheet link.':'need Sheet links.'):'')+
(unlisted===null?' The full roster is unknown.':unlisted?' '+unlisted+' not listed.':'');
$('tag-group-picker').hidden=apply.hidden=!count;
groupUndo.hidden=!undo.some(action=>action.groupId===group.id);
drawChoices(choices.contains(document.activeElement)?document.activeElement.dataset.tagKey:null);drawMembers();
}catch{
$('tag-group-picker').hidden=apply.hidden=true;members.replaceChildren();
$('tag-group-selection').textContent='';$('tag-group-context').textContent='Tagging is unavailable.';
issue.textContent='Saved group drafts or member choices could not be read. No tags changed.';
}}
function refresh(){
if(inline){refreshChart();return;}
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
if(!initial||!group||apply.disabled)return;
const selectedGroup=group,rows=reviewRows();
let currentEdits,previousRules,next;
try{
if(inline&&(!window.heartbeatRefreshChart?.(false)||group!==selectedGroup||!initial))
throw new Error('Group member choices changed');
if(raw()!==initial.key)throw new Error('Group drafts changed');currentEdits=preferences.read();
previousRules=indexRules(initial.state.rules);
next={chartTags:new Map(initial.state.chartTags),rules:new Map(previousRules)};}
catch{issue.textContent='Saved group drafts or business choices changed. Reopen this review before applying.';return;}
const targets=rows.filter(({box})=>box.checked).map(({member})=>member);
const tags=[...chosen.values()],start=undo.length;
if(inline&&tags.some(triageOnly)){issue.textContent='Choose Review member tags to review all changes for this tag.';return;}
let sheets=0,charts=0,blocked=0,rememberFailed=false,restoreGroup=null;
const touched=new Set(),failed=new Set();
for(const m of targets){
let reason;
try{reason=baseReason(m,currentEdits);}catch{reason='Member choices could not be read';}
if(reason){blocked++;failed.add(m.id);continue;}
const added=pending(m,tags);if(!added.length)continue;
const mine=tagsOf(m),after=[...mine,...added];
if(!validTags(after)||resolve(after).effective.length>Math.max(MAX,resolve(mine).effective.length)){blocked++;failed.add(m.id);continue;}
if(!linked(m)){next.chartTags.set(m.id,[...(next.chartTags.get(m.id)??[]),...added]);charts++;}
else if(saveGroupMember(m.contactId,after))sheets++;
else{blocked++;failed.add(m.id);continue;}
for(const tag of added)touched.add(tagKey(tag));}
const canRemember=m=>{
try{return m.id&&!failed.has(m.id)&&!baseReason(m,currentEdits);}
catch{return false;}};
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
restoreGroup=()=>{
if(raw()===saved){
if(previous===null)localStorage.removeItem(scope);else localStorage.setItem(scope,previous);return true;}
if(!inline)return false;
// Connections can undo by group; inline actions never write chart-only tags.
const latest=read(),rules=indexRules(latest.state.rules);
for(const [key,after] of next.rules){
const before=previousRules.get(key);
if(JSON.stringify(before)===JSON.stringify(after))continue;
if(JSON.stringify(rules.get(key))!==JSON.stringify(after))return false;
if(before)rules.set(key,before);else rules.delete(key);
}
write(latest.key,{chartTags:latest.state.chartTags,rules:[...rules.values()]});return true;};}
catch{blocked+=charts;charts=0;rememberFailed=true;}}
const actions=undo.splice(start),total=sheets+charts;
if(!total&&!restoreGroup){
issue.textContent=blocked||rememberFailed?'No changes saved. Check member choices.':'No members need these tags.';return;}
const action={kind:'batch',id:actions[0]?.id??current,actions,restoreGroup,chartCount:charts,groupId:group.id};
undo.push(action);if(!inline)dialog.close();
const summary=total?total+' '+(total===1?'member':'members')+' tagged.':'New-member exceptions saved.';
const message=summary+(charts?' '+charts+' chart only.':'')+
(blocked?' '+blocked+' not saved.':'')+
(rememberFailed?' New-member suggestions could not be saved.':'');
if(inline){status(message);
try{initial=read();}catch{issue.textContent='Reopen this editor to read saved group drafts.';}
render();groupUndo.focus({preventScroll:true});return;}
notice.textContent=message;status(message);render();showUndo(summary,action);
(opener?.isConnected?opener:list.querySelector('[data-route="'+group.route+'"] button')??view.querySelector('summary')).focus();
}
function exportGroupTagging(settings,groupKey){
const state=read().state;
if(groupKey!==undefined){
const rules=state.rules.filter(([key])=>key===groupKey);
return rules.length?{chartTags:[],rules}:undefined;}
const chartTags=state.chartTags.filter(([id])=>!chartPeople.has(id)||!chartBusiness(chartPeople.get(id),settings));
return chartTags.length||state.rules.length?{chartTags,rules:state.rules}:undefined;}
function importGroupTagging(incoming){
const previous=read(),settings=preferences.read();
const chartTags=new Map(previous.state.chartTags),rules=indexRules(previous.state.rules);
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
if(!dialog.open&&target)open(target,view.querySelector('summary'));
else if(!target)notice.textContent='That group is no longer in this view.';}
find.addEventListener('input',()=>drawChoices());
find.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();if(!add.hidden)commitCustom();}});
add.addEventListener('click',commitCustom);
apply.addEventListener('click',applyGroup);
if(inline){
window.addEventListener('storage',e=>{if(e.key===scope||e.key===null)refreshChart();});
groupUndo.addEventListener('click',()=>{
const action=undo.findLast(a=>a.groupId===chartGroup?.id);
if(!action)return;
undoContact(undefined,action);
try{initial=read();refreshChart();}catch{issue.textContent='Saved group drafts could not be read.';}
if(groupUndo.hidden)(find.closest('[hidden]')?opener:find).focus({preventScroll:true});
});
return {refresh,exportGroupTagging,importGroupTagging,isGroupTagDrafts,
selectChart(id,links,contactForNode){chartGroup=groupsById.get(id)??null;linkable=links;liveContact=contactForNode;
if(chartGroup!==group){group=null;initial=null;}else refreshChart();},
openChart(from){if(chartGroup)open(chartGroup,from);},
chartState(){
if(!chartGroup)return null;
try{const settings=preferences.read(),ids=new Set(chartGroup.members.filter(m=>linked(m)&&verified(m)&&!m.owner&&
!isBusiness(m,settings)&&!hasOtherDraft(m.contactId)).map(m=>m.contactId));
const pending=exportable(false).filter(id=>ids.has(id)).length,saved=[...ids].filter(id=>syncState(id)?.state==='saved').length;
const hasRules=!!chartGroup.key&&!!exportGroupTagging(settings,chartGroup.key);
return {ids:new Set([...ids].filter(id=>stateText(id)||done(id))),key:chartGroup.key,
exportable:!!pending||completedIds(ids).length>0,hasRules,
message:[pending?pending+' '+(pending===1?'member has':'members have')+' changes ready to save.':'',
saved?saved+' '+(saved===1?'member':'members')+' saved to the Sheet.':''].filter(Boolean).join(' ')};}
catch{status('Saved member choices could not be read.');return null;}
}};
}
window.heartbeatReopenGroupTagReview=(id,from)=>{
const target=groups.find(g=>g.route===id);
// A hidden Tag view needs the hash route to switch tabs; otherwise the modal would be invisible.
if(!target||dialog.open||view.closest('[hidden]'))return false;
view.open=true;open(target,from);return dialog.open;};
// The close event is async; also restore focus right away so it never rests on the browser's fallback.
const returnToOpener=()=>{if(opener?.isConnected)opener.focus();};
dialog.addEventListener('close',returnToOpener);
search.addEventListener('input',refresh);view.addEventListener('toggle',()=>{if(view.open)refresh();});
$('tag-group-cancel').addEventListener('click',()=>{dialog.close();returnToOpener();});
window.addEventListener('storage',e=>{if((e.key===scope||e.key===null)&&view.open)refresh();});
return {route,refresh,exportGroupTagging,importGroupTagging,isGroupTagDrafts,renderDrafts(list){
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
