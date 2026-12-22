import { isLegacyChristianStatus } from '../model/sheet-tables.ts';
import { parentMap, createFriendshipTagResolver } from '../model/friendship-tag-data.ts';
import { QUICK_TAG_SCRIPT } from './quick-tag.ts';
import { QUICK_TAG_HASH } from '../model/triage-sync-protocol.ts';
import { chartTag } from '../model/decision-keys.ts';
import { GROUP_TAG_SCRIPT } from './group-tag-script.ts';
import { TAG_SUGGESTIONS_SCRIPT } from './tag-suggestion-script.ts';
import { SHEET_TAG_CACHE_SOURCE } from './sheet-tag-cache.ts';
import { connectionTagEditorScript } from './connection-tag-editor.ts';
import { avatarTone } from './workspace-ui.ts';

// Drafts live in browser storage keyed by spreadsheet and tab, never by snapshot, so a rebuilt dashboard can recognize drafts
// that now match the Sheet (applied) or whose Sheet value moved underneath them (conflict). Storage is never the Sheet.
// Quick tag only runs on the Tag page (`inline` is false), so pages with an inline editor omit its code.
const friendshipTagsScript = (quickTag: string, helper = true) => `
(()=>{
const DRAFT='heartbeat.friendshipTagDraft.v1:',FAITH='heartbeat.friendshipStatusDraft.v1:',SKIP='heartbeat.friendshipTagSkip.v1:';
const REVIEW='heartbeat.friendshipTagReview.v1:',reviewValues=['pending','business','done','reopened'];
${SHEET_TAG_CACHE_SOURCE}
const parentMap=${parentMap.toString()},createFriendshipTagResolver=${createFriendshipTagResolver.toString()};
const data=JSON.parse(document.getElementById('friendship-tag-data').textContent);
const transfer=window.heartbeatDecisions,preferences=window.heartbeatChartPreferences;
const ownerStore=window.heartbeatEditStore;
const $=id=>document.getElementById(id);
const editorAvailable=$('connection-tag-editor')!==null,inline=document.body.dataset.workspacePage!=='triage'&&editorAvailable;
${helper ? `// Only the paired Sheet helper adds private status to these pages; built files never carry it.
const faithData=inline&&!data.storeBacked&&!data.faithReview?(()=>{try{return JSON.parse($('friendship-tag-faith')?.textContent??'null');}catch{return null;}})():null;
if(faithData&&faithData.spreadsheetId===data.spreadsheetId&&faithData.selectedTab===data.selectedTab&&
faithData.contacts&&typeof faithData.contacts==='object'){
data.faithReview=true;data.faithColumn=faithData.column===true;
for(const p of data.contacts){const f=Array.isArray(faithData.contacts[p.id])?faithData.contacts[p.id]:[false,false,data.faithColumn];
p.christianStatus=f[0]===true;p.christianStatusNative=f[1]===true;p.christianStatusBlank=f[2]===true;}}` : ''}
const avatarTone=${avatarTone.toString()};
const tagInitials=p=>p.named?p.name.trim().split(/\\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase():'?';
if(data.storeBacked&&!transfer){$('tag-status').textContent='Tag changes are unavailable.';return;}
const same=(a,b)=>a.length===b.length&&a.every((t,i)=>t===b[i]);
const legacyStatus=${isLegacyChristianStatus.toString()},booleanStatus=v=>typeof v==='boolean';
function readFaith(f,valid){
if(!data.faithReview||!f||!valid(f.before)||!valid(f.after)||f.before===f.after)return null;
const marked=v=>v===true||v==='christian';
if(f.onlyIfBlank!==undefined){
if(f.restoreBlank!==undefined||f.onlyIfBlank!==true||f.before!==false||f.after!==true||!validTags(f.expectedTags))return null;
}else if(f.restoreBlank!==undefined){
if(f.restoreBlank!==true||f.before!==true||f.after!==false||!validTags(f.expectedTags))return null;
}else if(f.expectedTags!==undefined)return null;
if(f.householdTags!==undefined&&(!f.onlyIfBlank||!validTags(f.householdTags)))return null;
return {before:marked(f.before),after:marked(f.after),...(f.onlyIfBlank?{onlyIfBlank:true,expectedTags:f.expectedTags,
...(f.householdTags?{householdTags:f.householdTags}:{})}:
f.restoreBlank?{restoreBlank:true,expectedTags:f.expectedTags}:{})};}
const faithLabel=v=>v?'Christian':'Not marked Christian';
const people=data.contacts,byId=new Map(people.map(p=>[p.id,p]));
${helper ? `const createdHere=new Set();
const createdContactBusinessTag=${chartTag.toString()};
function refreshCreatedContacts(){
const rows=window.heartbeatCreatedContacts?.()??[],active=new Set(rows.map(row=>row.id));
if(rows.length)data.column=true;
for(const id of createdHere)if(!active.has(id)){
const at=people.findIndex(person=>person.id===id);
if(at>=0)people.splice(at,1);
byId.delete(id);initialTags?.delete(id);createdHere.delete(id);tagRevision++;
if(!inline&&current===id)current=null;}
for(const row of rows)if(!byId.has(row.id)){
const person={id:row.id,name:row.name,tags:row.tags,named:true,hasIdentity:true,detail:'',search:'',saved:[],
 activity:null,businessTag:createdContactBusinessTag('',row.key),businessBasis:null,
 ...(data.faithReview?{christianStatus:row.christianStatus===true,christianStatusNative:typeof row.christianStatus==='boolean',
 christianStatusBlank:typeof row.christianStatus!=='boolean'}:{})};
people.push(person);byId.set(row.id,person);initialTags?.set(row.id,row.tags);createdHere.add(row.id);tagRevision++;}
try{refreshInlineDrafts(null);render();}
finally{window.heartbeatRefreshConnectionTags?.();}
}` : ''}
const initialTags=inline&&!data.storeBacked?new Map(people.map(p=>[p.id,p.tags])):null;
// Catalogue relationships make a child tag imply its parents, transitively. Sheet tags and drafts hold explicit selections
// only; inherited tags are derived again on every load and never stored or written, so the two stay distinguishable.
const resolveTags=createFriendshipTagResolver((Array.isArray(data.relationships)?data.relationships:[])
.filter(r=>r&&validTag(r.child)&&validTag(r.parent)),tagKey);
// Tag lists are replaced, never edited in place, so each list resolves once; counts no longer re-resolve everyone per action.
const resolved=new WeakMap();
const resolve=tags=>{if(!Array.isArray(tags))return resolveTags(tags);
let result=resolved.get(tags);if(!result)resolved.set(tags,result=resolveTags(tags));return result;};
const retired=new Map((data.retiredTags??[]).map(({tag,mergeInto})=>[tagKey(tag),mergeInto??null]));
const defaultTags=new Set((data.christianDefaultTags??[]).map(tagKey));
const matchesDefault=tags=>defaultTags.size>0&&resolve(tags).effective.some(tag=>defaultTags.has(tagKey(tag)));
const keepsDefault=(faith,tags)=>matchesDefault(tags)||resolve(tags).effective.some(kept=>
faith.householdTags?.some(tag=>tagKey(kept)===tagKey(tag)));
function replaceRetired(tags){
const seen=new Set();
return tags.flatMap(tag=>{const key=tagKey(tag),next=retired.has(key)?retired.get(key):tag;
if(next===null||seen.has(tagKey(next)))return [];
seen.add(tagKey(next));return [next];});}
const describe=tags=>[...tags,...resolve(tags).inherited.map(e=>e.tag+' (inherited)')].join(', ');
const inheritedByKey=tags=>new Map(resolve(tags).inherited.map(e=>[tagKey(e.tag),e.via]));
const triageOnlyTags=new Set((data.triageOnlyTags??[]).map(tagKey));
const triageOnly=tag=>triageOnlyTags.size>0&&resolve([tag]).effective.some(value=>triageOnlyTags.has(tagKey(value)));
function markInheritedChoice(button,via){
if(!via)return;
const description='Inherited from '+via.join(', ')+'. Select to keep explicitly.';
button.classList.add('inherited');
button.title=description;
button.setAttribute('aria-description',description);}
// Older triage pages can still edit tags without reading or replacing private status drafts.
const keyOf=(prefix,id)=>prefix+JSON.stringify([data.spreadsheetId,data.selectedTab,id]);
const backfillKey=keyOf('heartbeat.friendshipTagFaithBackfill.v1:',JSON.stringify([...defaultTags].sort()));
const declinedDefault=new Set();
const storedDrafts=new Map(),draftRevisions=new Map();
let state={drafts:Object.create(null),skipped:[]},current=null,unreadable=0,queue='uncategorized',page=0;
// Edited contacts remain visible until the queue or search changes, without changing the underlying order.
const unsaved=new Set(),undo=[],kept=new Set(),PAGE=10;
const tagChoices=new Map(),selected=new Set(),pendingUndo=new Map();
// Bumped whenever a Sheet tag or tag choice changes, so suggestions are re-ranked only then.
let tagRevision=0;
const reviews=new Map(),batchTags=new Set();
const choiceOrderKey=keyOf('heartbeat.friendshipTagChoiceOrder.v1:',null);
const appendedTags=[];
let choiceOrderError=false,choiceOrderPending=false;
let selectionAnchor=null,batchMode=false,toastTimer,toastAction,toastUndo;
// Proposals are review prompts kept apart from Sheet tags and drafts; nothing is drafted until the owner accepts one.
const proposals=new Map((Array.isArray(data.proposals)?data.proposals:[]).filter(p=>p&&byId.has(p.contactId)&&validTags(p.proposedTags)&&
!p.proposedTags.some(tag=>retired.has(tagKey(tag)))&&typeof p.reason==='string').map(p=>[p.contactId,p]));
const statusLine=$('tag-status');
let statusMessage=statusLine.textContent;
let renderQuick=()=>{},quickUnsaved=()=>[],retryQuickUnsaved=()=>{};
function status(message){statusMessage=message;statusLine.textContent=message+(choiceOrderError?
' Tag order is kept on this page but could not be saved for reload.':'');
const selectionStatus=$('selection-tag-status');if(selectionStatus&&!$('connection-tag-editor').hidden)
selectionStatus.textContent=statusLine.textContent;}
function idOf(key,prefix){if(!key||!key.startsWith(prefix))return null;try{const v=JSON.parse(key.slice(prefix.length));
return Array.isArray(v)&&v.length===3&&v[0]===data.spreadsheetId&&v[1]===data.selectedTab&&typeof v[2]==='string'?v[2]:null;}catch(e){return null;}}
const parseReview=revision=>revision?.startsWith('done:')?'done':revision;
function tagDraft(d,fromJournal=false){
if(!d||!validTags(d.base)||!validTags(d.tags))return null;
return {base:d.base,tags:d.tags,...(!fromJournal&&{
exportedAt:typeof d.exportedAt==='string'?d.exportedAt:null,editedAt:typeof d.editedAt==='string'?d.editedAt:null})};}
function load(){const drafts=Object.create(null),statuses=new Map(),skipped=[];
if(transfer){for(const op of transfer.all()){const [kind,id]=op.target;
if(kind==='draft')draftRevisions.set(id,op.id);
if(kind==='tag-review'&&byId.has(id)&&(op.value===null||reviewValues.includes(op.value)))
reviews.set(id,{value:op.value,revision:op.id});
if(!op.value)continue;
if(kind==='draft'){const d=tagDraft(JSON.parse(op.value),true);if(d)drafts[id]=d;}
if(kind==='skip'&&byId.has(id))skipped.push(id);}
state={drafts,skipped};return;}
try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);let id=idOf(key,DRAFT);
if(id!==null){const raw=localStorage.getItem(key);storedDrafts.set(key,raw);let d=null;try{d=JSON.parse(raw);}catch(e){}
const draft=tagDraft(d);if(draft)drafts[id]=draft;else unreadable++;continue;}
id=idOf(key,FAITH);
if(id!==null&&data.faithReview){const raw=localStorage.getItem(key);storedDrafts.set(key,raw);let d=null;try{d=JSON.parse(raw);}catch(e){}
if(d?.declined===true)declinedDefault.add(id);
const faith=readFaith(d?.faith,booleanStatus)||readFaith(d?.faith,legacyStatus);
if(!faith){if(d?.declined!==true||d.faith!==undefined)unreadable++;}
else if(faith.before!==faith.after)statuses.set(id,{...d,faith});continue;}
id=idOf(key,SKIP);if(id!==null&&byId.has(id))skipped.push(id);
id=idOf(key,REVIEW);if(id!==null&&byId.has(id)){
const revision=localStorage.getItem(key),value=parseReview(revision);
if(reviewValues.includes(value))reviews.set(id,{value,revision});else unreadable++;}}}catch(e){unreadable++;}
for(const [id,entry] of statuses){const d=drafts[id],base=byId.get(id)?.tags??[];
const faithEditedAt=typeof entry.editedAt==='string'?entry.editedAt:null;
const editedAt=!d?faithEditedAt:d.editedAt&&faithEditedAt?(d.editedAt>faithEditedAt?d.editedAt:faithEditedAt):null;
drafts[id]={base,tags:base,...d,faith:entry.faith,editedAt,exportedAt:typeof entry.exportedAt==='string'?entry.exportedAt:null};}
state={drafts,skipped};}
const draftKeys=id=>data.faithReview?[keyOf(DRAFT,id),keyOf(FAITH,id)]:[keyOf(DRAFT,id)];
const changedElsewhere=id=>draftKeys(id).some(key=>localStorage.getItem(key)!==(storedDrafts.get(key)??null));
const draftRevision=id=>draftRevisions.get(id)??null;
function currentDraft(id){
try{if(transfer?transfer.draftIsCurrent(id,draftRevision(id)):!changedElsewhere(id))return true;
status('A choice changed in another page. Reload before continuing.');}
catch{status('Could not check saved choices. This change was not saved.');}
return false;}
function waitForClear(id){
if(!pendingUndo.get(id)?.declining)return false;
status('Retry saving the unchecked choice first.');return true;}
// Returns true only when stored; a draft this browser could not store stays visible as unsaved.
function persistDraft(id,{rollback=false,declined}={}){const d=state.drafts[id],writes=[];
if(declined===undefined&&waitForClear(id))return false;
declined??=declinedDefault.has(id);
if(!currentDraft(id)){if(!rollback)unsaved.add(id);return false;}
try{if(transfer){
const revision=transfer.saveDraft(id,d?JSON.stringify(d):null,draftRevision(id));
if(revision===null)throw new Error('Draft not persisted');
draftRevisions.set(id,revision);}
else{
const keys=draftKeys(id);
const faith=d?.faith?{faith:d.faith,exportedAt:d.exportedAt,editedAt:d.editedAt}:null;
// Clear replaces the checked draft and records the opt-out in one storage operation.
const values=[
d&&tagChange(d)?{base:d.base,tags:d.tags,exportedAt:d.exportedAt,editedAt:d.editedAt}:null,
declined?{...faith,declined:true}:faith
];
for(const [i,key] of keys.entries()){const next=values[i]?JSON.stringify(values[i]):null;
const previous=storedDrafts.get(key)??null;
if(next===previous)continue;
if(next!==null)localStorage.setItem(key,next);else localStorage.removeItem(key);
storedDrafts.set(key,next);writes.push({key,previous,next});}}}
catch{
if(rollback){
try{
for(const {key,previous,next} of writes.reverse()){
if(localStorage.getItem(key)!==next)throw new Error('Draft changed');
if(previous===null)localStorage.removeItem(key);else localStorage.setItem(key,previous);
storedDrafts.set(key,previous);}
status('Could not save the batch choices. This contact was not changed.');return false;}
catch{unsaved.add(id);status('Some choices were not saved. Retry before leaving this page.');return false;}}
unsaved.add(id);status(declined&&!declinedDefault.has(id)?
'Could not save the unchecked choice. Retry before choosing Done.':
writes.length?'Only some changes were saved. Retry before leaving.':
'Could not save this choice. Retry before leaving.');return false;}
if(declined)declinedDefault.add(id);else declinedDefault.delete(id);
unsaved.delete(id);
if(syncing){const e=sync.get(id);if(e&&e.key!==snapshot(id))sync.delete(id);for(const f of listeners)f();}
return true;}
const storedSkip=id=>transfer?transfer.all(true).some(op=>op.target[0]==='skip'&&op.target[1]===id&&op.value):
localStorage.getItem(keyOf(SKIP,id))!==null;
function persistSkip(id,on){try{if(transfer){if(!transfer.save(['skip',id],'skip',on?'1':null))throw new Error('Skip not persisted');}
else if(on)localStorage.setItem(keyOf(SKIP,id),'1');else localStorage.removeItem(keyOf(SKIP,id));return true;}
catch(e){status('Could not save skipped contacts.');return false;}}
function rememberSkipped(id,on){
if(on){if(!state.skipped.includes(id))state.skipped.push(id);}
else state.skipped=state.skipped.filter(x=>x!==id);
}
function setSkipped(id,on){
if(!persistSkip(id,on))return false;
rememberSkipped(id,on);
return true;}
const reviewOf=id=>reviews.get(id)?.value??null,reviewRevision=id=>reviews.get(id)?.revision??null,done=id=>reviewOf(id)==='done';
const awaitingDone=id=>reviewOf(id)==='pending'||reviewOf(id)==='business';
const needsDone=id=>awaitingDone(id)||inline&&reviewOf(id)==='reopened';
function persistReview(id,next){
const before=reviewOf(id),key=keyOf(REVIEW,id);
let revision=reviewRevision(id);
const changed=()=>{status('Could not save the review. Your choice changed on another page. Reload to see it.');return false;};
try{if(transfer){
const op=transfer.all(true).find(op=>op.target[0]==='tag-review'&&op.target[1]===id);
if((op?.id??null)!==revision)return changed();
if(next!==before){revision=transfer.saveReview(id,next,revision);if(revision===null)throw new Error('Review not persisted');}
}else{
if(localStorage.getItem(key)!==revision)return changed();
if(next!==before){
// Done can be reached twice with identical choices; each completion needs its own Undo identity.
revision=next==='done'?'done:'+crypto.getRandomValues(new Uint32Array(4)).join('-'):next;
if(revision===null)localStorage.removeItem(key);else localStorage.setItem(key,revision);}}
if(revision===null)reviews.delete(id);else reviews.set(id,{value:next,revision});
return true;
}catch{status('Could not save the review.');return false;}}
function changeReviewSkip(id,on){
// Validate the persisted review before changing its separate skip marker.
if(!persistReview(id,reviewOf(id)))return null;
let before;
try{before=storedSkip(id);}
catch{status('Could not check whether this contact was skipped.');return null;}
if(before===on){rememberSkipped(id,on);return ()=>true;}
if(!setSkipped(id,on))return null;
return ()=>setSkipped(id,before);}
function restoreDraftReview(id,value,previousDone){
if(!persistReview(id,value))return false;
// The restored Done has a new revision; only rebind the completion this edit replaced.
if(value==='done'&&previousDone)previousDone.revision=reviewRevision(id);
return true;}
// Connections cannot finalize a private status draft it does not display.
const hasOtherDraft=id=>{
if(!inline||data.storeBacked||data.faithReview)return false;
const record=JSON.parse(localStorage.getItem(keyOf(FAITH,id)));
return record!==null&&(record.declined!==true||Object.hasOwn(record,'faith'));};
const syncEligible=id=>localStorage.getItem(keyOf(REVIEW,id))===reviewRevision(id)&&!needsDone(id)&&!hasOtherDraft(id);
// With the loopback Sheet helper, a change counts as saved only after the helper read it back from the Sheet. That
// read-back value is cached per contact until a newer snapshot is built, so reloading this older page never shows stale tags.
const syncing=!data.storeBacked&&(inline||data.faithReview===true)&&!transfer&&ownerStore?.mode()!=='read-only',sync=new Map(),listeners=[];
// A lost response or reload cannot turn a submitted write back into an unsent draft.
const VERIFY='heartbeat.friendshipTagSheetPending.v1:',verifyKey=id=>keyOf(VERIFY,id),requests=new Map();
const tagChange=d=>!same(d.base,d.tags),retrieved=data.retrievedAt?Date.parse(data.retrievedAt):NaN;
const draftVersion=d=>JSON.stringify([tagChange(d)?[d.base,d.tags]:null,d.faith?
[d.faith.before,d.faith.after,...(d.faith.expectedTags?[!!d.faith.onlyIfBlank,d.faith.expectedTags]:[])]:null,d.editedAt]);
function replaceVerification(id,expected,value){
try{const key=verifyKey(id);if(localStorage.getItem(key)!==expected)return;
if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}
catch{status('Could not update the pending Sheet status.');}}
function verificationFits(id){
const marker=localStorage.getItem(verifyKey(id));
if(!marker||JSON.parse(marker).draft===draftVersion(state.drafts[id]))return true;
status('An earlier Sheet save is not confirmed yet.');return false;}
function beginWrite(keys,readOnlyIds=[]){
const started=[];
try{const businesses=businessIds(true);
for(const [id,key] of Object.entries(keys)){
if(!businesses||businesses.has(id)||snapshot(id)!==key||changedElsewhere(id)||
!readOnlyIds.includes(id)&&!syncEligible(id))throw new Error('Draft changed');
const draft=draftVersion(state.drafts[id]),previous=localStorage.getItem(verifyKey(id));
const held=JSON.parse(previous),readOnly=readOnlyIds.includes(id);
if(held&&(held.draft!==draft||!readOnly||
held.conflict&&!refreshConflict(id,held.conflict)))throw new Error('Pending Sheet review');
const marker=JSON.stringify({draft,request:crypto.randomUUID(),...(readOnly?{readOnly:true}:{})});
localStorage.setItem(verifyKey(id),marker);
requests.set(id,{marker,previous,key,observedAfter:Date.now()});started.push(id);
if(changedElsewhere(id)||!readOnly&&!syncEligible(id))throw new Error('Draft changed');}
return true;
}catch{
for(const id of started){const {marker,previous}=requests.get(id);replaceVerification(id,marker,previous);requests.delete(id);}
status('Could not check pending choices. Nothing was sent to the Sheet.');return false;}}
const sheetConflict=(r,observedAfter)=>({state:'conflict',message:'Conflict: '+String(r.message||''),
current:r.current??null,businessBlocked:r.businessBlocked===true,observedAfter,snapshotAt:retrieved||0});
function refreshConflict(id,c){
return retrieved>Math.max(c.observedAfter,c.snapshotAt)||
c.businessBlocked&&byId.get(id)?.businessBasis==='contacts'&&businessChoice(id).dismissed;}
function storedConflict(id){
if(!syncing||!state.drafts[id])return null;
try{const marker=localStorage.getItem(verifyKey(id)),held=JSON.parse(marker);
return held?.conflict&&held.draft===draftVersion(state.drafts[id])?{...held.conflict,marker}:null;}
catch{return null;}}
function reconcileWrite(id,key,result){
const request=requests.get(id);
if(request?.key!==key)return;
requests.delete(id);
if(result.requiresReview===true)return;
if(result.notWritten===true||['pending','not-sent','next-batch'].includes(result.state))
replaceVerification(id,request.marker,request.previous);
else if(result.state==='conflict'&&request.previous){
// Keep ambiguous submissions on hold across reloads until the owner reviews this exact draft.
replaceVerification(id,request.marker,JSON.stringify({...JSON.parse(request.marker),conflict:sheetConflict(result,request.observedAfter)}));}
else if(result.state==='saved'||result.state==='conflict')replaceVerification(id,request.marker,null);}
function remember(id,value,observedAfter=Date.now()){try{const key=sheetCacheKey(data.spreadsheetId,data.selectedTab,id),raw=JSON.parse(localStorage.getItem(key)||'null');
const old=raw&&typeof raw==='object'?raw:{},observed=new Date(observedAfter).toISOString();
// A partial read-back must not advance another field's observation, including legacy cache entries.
for(const [stamp,fields] of [['tagsSavedAt',['tags']],['faithSavedAt',['christianStatus','unconfirmedChristianStatus','christianStatusBlank']]]){
if(Object.hasOwn(old,fields[0]))old[stamp]??=old.savedAt;
if(!Object.hasOwn(value,fields[0])||Date.parse(old[stamp])>observedAfter)continue;
for(const field of fields)old[field]=value[field];old[stamp]=observed;}
if(value.verified)old.verified=value.verified;
if(!(Date.parse(old.savedAt)>observedAfter))old.savedAt=observed;
localStorage.setItem(key,JSON.stringify(old));document.dispatchEvent(new Event('heartbeat-sheet-readback'));}
catch{status('Could not keep the confirmed Sheet status.');}}
function adopt(id,value,verified,observedAfter){const p=byId.get(id),next=verified?{verified}:{};
if(validTags(value.tags)){p.tags=value.tags;tagRevision++;data.column=true;next.tags=value.tags;}
if(booleanStatus(value.christianStatus)){p.christianStatus=value.christianStatus;
p.christianStatusNative=value.christianStatusNative!==false;
p.christianStatusBlank=value.christianStatusBlank===true;
p.christianStatusUnconfirmed=!p.christianStatusNative&&!p.christianStatusBlank;
if(p.christianStatusNative||p.christianStatusBlank)data.faithColumn=true;
// Older triage pages treat every cached boolean in christianStatus as confirmed.
next.christianStatus=p.christianStatusNative?value.christianStatus:null;
next.unconfirmedChristianStatus=p.christianStatusUnconfirmed?value.christianStatus:null;
next.christianStatusBlank=p.christianStatusBlank;}
remember(id,next,observedAfter);}
function loadSheetCache(){try{const keys=[];for(let i=0;i<localStorage.length;i++)keys.push(localStorage.key(i));
for(const key of keys){const id=idOf(key,SAVED);if(id===null)continue;let v=null;try{v=JSON.parse(localStorage.getItem(key));}catch(e){}
if(!v||!byId.has(id)||typeof v.savedAt!=='string'){localStorage.removeItem(key);continue;}
if(typeof v.verified==='string')replaceVerification(id,v.verified,null);
if(retrieved>Date.parse(v.savedAt)){localStorage.removeItem(key);continue;}
const p=byId.get(id),tags=confirmedSheetTags(v,retrieved);if(tags){p.tags=tags;tagRevision++;data.column=true;}
const faith=v.christianStatus??v.unconfirmedChristianStatus;
if(data.faithReview&&(booleanStatus(faith)||v.christianStatusBlank===true)&&sheetFieldFresh(v,'faithSavedAt',retrieved)){
p.christianStatus=faith===true;p.christianStatusNative=booleanStatus(v.christianStatus);
p.christianStatusBlank=v.christianStatusBlank===true;p.christianStatusUnconfirmed=!p.christianStatusNative&&!p.christianStatusBlank;
if(p.christianStatusNative||p.christianStatusBlank)data.faithColumn=true;}}}
catch{status('Could not check the pending Sheet status.');}}
if(syncing)loadSheetCache();
load();
if(unreadable)status(unreadable+' saved tag choice(s) could not be read.');
// Only a snapshot retrieved after the draft's last edit can show that the edit reached the Sheet.
const isNewer=d=>d.editedAt!==null&&retrieved>Date.parse(d.editedAt);
const matchesFaith=(p,d)=>data.faithColumn&&(d.faith.restoreBlank?p.christianStatusBlank===true:
p.christianStatusNative&&p.christianStatus===d.faith.after);
const matchesAfter=(p,d)=>(!tagChange(d)||data.column&&same(p.tags,d.tags))&&
(!d.faith||matchesFaith(p,d));
const applied=!transfer?Object.keys(state.drafts).filter(id=>{const d=state.drafts[id];return byId.has(id)&&!awaitingDone(id)&&matchesAfter(byId.get(id),d)&&
isNewer(d)&&!verifying(id);}):[];
for(const id of applied)delete state.drafts[id];
if(applied.length&&applied.map(id=>persistDraft(id)).every(Boolean))
status(applied.length+(applied.length===1?' change':' changes')+' confirmed in the Sheet.');
function rememberTag(tag){const key=tagKey(tag);
if(tagChoices.has(key)||retired.has(key))return false;
tagChoices.set(key,tag);tagRevision++;return true;}
const remembered=new Map();
try{const saved=JSON.parse(sessionStorage.getItem(choiceOrderKey)??'[]');
if(!Array.isArray(saved)||!saved.every(validTag))throw new Error('Invalid tag order');
for(const tag of saved)remembered.set(tagKey(tag),tag);}
catch(e){choiceOrderError=true;status(statusMessage);}
for(const tag of Array.isArray(data.catalogue)?data.catalogue:[])if(validTag(tag))rememberTag(tag);
const sheetTags=new Map();
for(const p of people)for(const tag of p.tags){const key=tagKey(tag);
if(!remembered.has(key)&&!sheetTags.has(key))sheetTags.set(key,tag);}
for(const tag of [...sheetTags.values()].sort((a,b)=>tagKey(a).localeCompare(tagKey(b))))rememberTag(tag);
for(const tag of remembered.values())if(rememberTag(tag))appendedTags.push(tag);
function rememberDraftTags(drafts){
for(const d of drafts)for(const tag of d.tags)if(rememberTag(tag)){appendedTags.push(tag);choiceOrderPending=true;}
if(choiceOrderPending){
try{sessionStorage.setItem(choiceOrderKey,JSON.stringify(appendedTags));choiceOrderPending=false;
if(choiceOrderError){choiceOrderError=false;status(statusMessage);}}
catch(e){if(!choiceOrderError){choiceOrderError=true;status(statusMessage);}}}}
// Old drafts without a saved choice order seed it once; subsequent edits only append.
rememberDraftTags(Object.values(state.drafts).sort((a,b)=>(a.editedAt??'').localeCompare(b.editedAt??'')));
const draftState=id=>{const d=state.drafts[id];if(!d)return null;const p=byId.get(id);
if(!p)return 'orphan';
// Without the tag column a tagged baseline also differs; that conflict waits for a read that includes the column.
return (!tagChange(d)||same(p.tags,d.base))&&(!d.faith||p.christianStatus===d.faith.before&&
(!d.faith.expectedTags||same(p.tags,d.faith.expectedTags))&&
(!d.faith.onlyIfBlank||p.christianStatusBlank===true)&&(!d.faith.restoreBlank||p.christianStatusNative))?'draft':'conflict';};
// A conflicting draft the snapshot already shows may predate it, so it is neither counted nor kept as a conflict.
const mayMatch=id=>matchesAfter(byId.get(id),state.drafts[id]);
const missingTagColumn=id=>tagChange(state.drafts[id])&&!data.column&&!same(byId.get(id).tags,state.drafts[id].base);
const missingFaithColumn=id=>!data.faithColumn&&state.drafts[id].faith?.before===true;
const unconfirmedMatch=id=>{const d=state.drafts[id],p=byId.get(id);return d.faith&&
(p.christianStatus===d.faith.after&&(!matchesFaith(p,d)||!isNewer(d))||
tagChange(d)&&same(p.tags,d.tags)&&(!data.column||!isNewer(d)));};
const canKeep=id=>draftState(id)==='conflict'&&!verifying(id)&&syncState(id)?.state!=='conflict'&&
!state.drafts[id].faith?.expectedTags&&!missingTagColumn(id)&&!missingFaithColumn(id)&&!mayMatch(id)&&!unconfirmedMatch(id);
const snapshot=id=>state.drafts[id]?JSON.stringify(state.drafts[id]):null;
const explicit=id=>state.drafts[id]&&tagChange(state.drafts[id])?state.drafts[id].tags:byId.get(id).tags;
const savedFaith=id=>state.drafts[id]?.faith?state.drafts[id].faith.after:byId.get(id).christianStatus;
function mayDefaultFaith(id){
if(byId.get(id).christianStatusBlank!==true||state.drafts[id]?.faith||reviewOf(id)==='business'||declinedDefault.has(id))return false;
try{return localStorage.getItem(keyOf(FAITH,id))===(storedDrafts.get(keyOf(FAITH,id))??null);}
catch{status('Could not check saved Christian choices. No default was applied.');return false;}}
const defaultForAdditions=(id,before,after)=>mayDefaultFaith(id)&&
matchesDefault(after.filter(tag=>!before.some(old=>tagKey(old)===tagKey(tag))));
const businessChoice=id=>{const {businessTag,businessBasis}=byId.get(id);return preferences.directoryChoice(businessTag,businessBasis);};
function canEdit(id){
if(ownerStore?.mode()==='read-only'){status('Open in Heartbeat to edit tags.');return false;}
const choice=businessChoice(id);
if(choice.readable&&!choice.active)return true;
status(choice.readable?'Restore this contact as not a business before editing its draft.':'Saved business choices could not be read. No drafts changed.');
return false;}
function businessIds(strict=false){
let edits=null;try{edits=preferences.read();}catch{status('Saved business choices could not be read.');if(strict)return null;}
return new Set(people.filter(p=>preferences.businessState(edits,p.businessTag,p.businessBasis).active).map(p=>p.id));}
const effective=id=>resolve(explicit(id)).effective;
// A proposal is offered only while the contact has no draft, so accepting it can never replace someone's edit.
const pendingProposal=id=>state.drafts[id]||unsaved.has(id)?null:proposals.get(id)||null;
function inQueue(p,view,businesses,shown=false){
if(window.heartbeatSheetMerged?.ids.has(p.id))return false;
if(view==='businesses')return businesses.has(p.id);
if(view==='done')return done(p.id);
if(businesses.has(p.id))return false;
if(done(p.id))return view==='drafts'&&hasConflict(p.id);
const skipped=state.skipped.includes(p.id);
if(shown&&kept.has(p.id)&&(view==='skipped'?skipped:!skipped))return true;
if(view==='proposals')return (pendingProposal(p.id)!==null||awaitingDone(p.id)&&proposals.has(p.id))&&!skipped;
if(view==='uncategorized')return (effective(p.id).length===0||reviewOf(p.id)!==null)&&!skipped;
if(view==='faith-unmarked')return (!savedFaith(p.id)||awaitingDone(p.id)&&!p.christianStatus)&&!skipped;
if(view==='drafts')return state.drafts[p.id]!==undefined||unsaved.has(p.id);
if(view==='skipped')return state.skipped.includes(p.id);
return true;}
function matches(p,businesses,shown){
const term=$('tag-search').value.trim().toLocaleLowerCase();
return inQueue(p,queue,businesses,shown)&&(!term||unsaved.has(p.id)||
[p.name||'',p.search,...effective(p.id),...resolve(p.tags).effective].some(v=>v.toLocaleLowerCase().includes(term)));}
const viewOrder=businesses=>people.filter(p=>matches(p,businesses,true)).map(p=>p.id);
function advance(step){const order=people.map(p=>p.id),start=current===null?(step>0?-1:0):order.indexOf(current);
const businesses=businessIds();
for(let i=1;i<=order.length;i++){const id=order[((start+step*i)%order.length+order.length)%order.length];
if(id!==current&&matches(byId.get(id),businesses)){current=id;return;}}
if(current!==null&&!matches(byId.get(current),businesses))current=null;}
// Returns true only when the change is stored in this browser.
function setTags(id,tags){const p=byId.get(id),d=state.drafts[id],base=d&&tagChange(d)?d.base:p.tags;
if(done(id)){status('Reopen this contact before making changes.');return false;}
if(!canEdit(id)||waitForReadback(id)||waitForUndo(id)||waitForClear(id)||!currentDraft(id))return false;
const mine=explicit(id);
if(tags.some(tag=>retired.has(tagKey(tag))&&!mine.some(old=>tagKey(old)===tagKey(tag)))){
status('Retired tags cannot be added.');return false;}
if(!validTags(tags)){status('A contact can have at most '+MAX+' distinct tags of 1-'+MAXLEN+' characters.');return false;}
const n=resolve(tags).effective.length;if(n>MAX&&n>effective(id).length){status('A contact can have at most '+MAX+' tags, including inherited ones.');return false;}
if(defaultForAdditions(id,mine,tags)||d?.faith?.onlyIfBlank&&!keepsDefault(d.faith,tags)){
const result=editCard(id,{replacement:tags});render();return result==='saved';}
if(reviewOf(id)==='reopened'&&!same(tags,mine)&&!persistReview(id,'pending'))return false;
const faith=d?.faith;
if(same(tags,base)&&!faith)delete state.drafts[id];
else state.drafts[id]={base,tags,exportedAt:null,editedAt:new Date().toISOString(),...(faith?{faith}:{})};
kept.add(id);const stored=persistDraft(id);render();return stored;}
const syncState=id=>{const e=sync.get(id);return storedConflict(id)??(e&&e.key===snapshot(id)?e:null);};
const hasConflict=id=>draftState(id)==='conflict'||['conflict','unverified'].includes(syncState(id)?.state);
function verifying(id){
try{return syncing&&localStorage.getItem(verifyKey(id))!==null;}
catch{return true;}}
function waitForReadback(id){
if(!verifying(id))return false;
status(storedConflict(id)?'Review the Sheet conflict before making changes.':'Wait for the Sheet save to be confirmed.');return true;}
function canReplaceDraft(id,marker){
if(!canEdit(id))return false;
if(marker&&marker!==storedConflict(id)?.marker){status('Sheet review changed. Reload triage before resolving it.');return false;}
if(!marker&&waitForReadback(id))return false;
return currentDraft(id);}
const syncText=id=>syncState(id)?.message??(state.drafts[id]&&verifying(id)?'Sheet save not confirmed yet':'');
const stateText=id=>{const s=draftState(id),synced=syncText(id);return unsaved.has(id)?'Not saved':synced?synced:
s==='conflict'?(missingTagColumn(id)?'Sheet value unknown':mayMatch(id)?'may already be in the Sheet':'conflicts with the Sheet'):s!=='draft'?'':
needsDone(id)?'Not finished':'Not yet in the Sheet';};
const activityText=p=>{if(!p.activity)return 'Contact activity unknown';
const {day,source,group,nameMatched,exactName}=p.activity;
return (group?'Contacted in a group chat':'Last contacted')+' on '+source+': '+day+
(nameMatched&&!exactName?' · matched by name':'');};
// Named group chats newest first, then a count of the rest.
const sharedText=p=>{const names=(p.shared||[]).map(i=>data.sharedChats[i][0]+' ('+data.sharedChats[i][1]+')');
if(!names.length&&!p.sharedMore)return '';
return names.length?'Group chats: '+names.join(', ')+(p.sharedMore?' +'+p.sharedMore+' more':''):
p.sharedMore+' shared group chat'+(p.sharedMore===1?'':'s')+' without a name';};
const householdIds=p=>p.householdIds||(p.household?[p.household]:[]);
const householdMembers=p=>{const ids=householdIds(p);
 return ids.length?people.filter(o=>o.id!==p.id&&householdIds(o).some(id=>ids.includes(id))):[];};
// After a tag is added to someone, offer it for the rest of their household. Nobody is tagged until the owner confirms;
// members who already have the tag, or are Done, are skipped and listed.
let householdOffer=null;
function householdPlan(){
const o=householdOffer,businesses=o&&businessIds(true);
if(!businesses||businesses.has(o.id)||!effective(o.id).some(t=>tagKey(t)===tagKey(o.tag)))return null;
const members=householdMembers(byId.get(o.id)).filter(m=>!businesses.has(m.id)&&reviewOf(m.id)!=='business');
if(!members.length)return null;
const has=m=>effective(m.id).some(t=>tagKey(t)===tagKey(o.tag)),ids=list=>list.map(m=>m.id);
return {tag:o.tag,todo:ids(members.filter(m=>!has(m)&&!done(m.id))),tagged:ids(members.filter(has)),
reviewed:ids(members.filter(m=>!has(m)&&done(m.id)))};}
function offerHousehold(id,tag,where){householdOffer={id,tag,where};if(!householdPlan())householdOffer=null;}
const householdNames=ids=>ids.map(id=>byId.get(id).name||'Unnamed contact').join(', ');
const householdSkipped=plan=>(plan.tagged.length?' Already tagged, skipped: '+householdNames(plan.tagged)+'.':'')+
(plan.reviewed.length?' Done, skipped (reopen to change): '+householdNames(plan.reviewed)+'.':'');
function fillHouseholdOffer(box,where,confirm,dismissed){
const plan=householdOffer?.where===where?householdPlan():null,focused=box.contains(document.activeElement)?document.activeElement.dataset.role:null;
box.replaceChildren();box.hidden=!plan;if(!plan)return;
const line=(text,className)=>{const p=document.createElement('p');p.textContent=text;if(className)p.className=className;box.append(p);return p;};
line(plan.todo.length?'Tag household too? Add '+plan.tag+' for '+householdNames(plan.todo)+'.':
plan.reviewed.length?'No one else in this household to tag with '+plan.tag+'.':
'Everyone else in this household already has '+plan.tag+'.').setAttribute('role','status');
if(plan.tagged.length)line('Already tagged, skipped: '+householdNames(plan.tagged),'muted');
if(plan.reviewed.length)line('Done, skipped (reopen to change): '+householdNames(plan.reviewed),'muted');
const row=document.createElement('div'),button=(role,text,action)=>{const b=document.createElement('button');b.type='button';
b.className='ui-button tag-button'+(role==='household-tag'?' ui-primary primary':'');b.dataset.role=role;b.textContent=text;b.addEventListener('click',action);row.append(b);return b;};
row.className='tag-actions';box.append(row);
if(plan.todo.length)button('household-tag','Tag household too (H)',confirm).setAttribute('aria-keyshortcuts','H');
button('household-dismiss','No thanks',()=>{householdOffer=null;box.hidden=true;box.replaceChildren();dismissed();});
if(focused)row.querySelector('[data-role="'+focused+'"]')?.focus({preventScroll:true});}
// Adds the offered tag to each remaining member in one undoable step; returns null when there is nothing to tag.
function tagHousehold(){
const plan=householdPlan();householdOffer=null;
if(!plan||!plan.todo.length)return null;
const start=undo.length,ids=[],failures=[];let failed=0;
for(const id of plan.todo){
const result=editCard(id,{add:[plan.tag]},true);
if(result==='saved')ids.push(id);
else{failed++;if(result==='failed')failures.push({id,text:statusMessage});}
}
const actions=undo.splice(start),action=actions.length?{kind:'batch',id:ids[0],actions}:null;
if(action)undo.push(action);
return {action,ids,failures,tag:plan.tag,text:(ids.length?'Tagged '+householdNames(ids)+' with '+plan.tag+'.':'')+
(failed?' '+failed+' not tagged. '+statusMessage:'')+householdSkipped(plan)};}
const pageFocus=()=>$('tag-pager').hidden?$('tag-search'):$('tag-page-label');
function refocus(id,role,key){const li=[...$('tag-page').children].find(x=>x.dataset.contactId===id);
const el=li&&[...li.querySelectorAll('button,select,input')].find(b=>b.dataset.role===role&&(key===undefined||b.dataset.tagKey===key));
(el||(li&&li.querySelector('button'))||pageFocus()).focus({preventScroll:true});}
function editCard(target,{add=[],remove=[],christian,business,replacement,maintenance,suggestedFaith},batch=false){
if(waitForReadback(target)||waitForUndo(target))return 'waiting';
if(batch&&unsaved.has(target)){status('Retry saving this contact’s unsaved draft before applying batch choices.');return 'waiting';}
if(!currentDraft(target))return 'failed';
const before=snapshot(target),mine=explicit(target),p=byId.get(target),d=state.drafts[target];
const previous=previousDraftAction(target,before);
let tags=replacement??mine,faith=d?.faith;
if(replacement===undefined&&(add.length||remove.length)){
tags=mine.filter(t=>!remove.some(v=>tagKey(v)===tagKey(t)));
const keys=new Set(tags.map(tagKey));
tags=tags.concat(add.filter(t=>!keys.has(tagKey(t))));
}
const additions=tags.filter(tag=>!mine.some(old=>tagKey(old)===tagKey(tag)));
if(!validTags(tags)||additions.some(tag=>retired.has(tagKey(tag)))||
resolve(tags).effective.length>Math.max(MAX,effective(target).length))return 'blocked';
const declining=christian===false&&p.christianStatusBlank===true&&!declinedDefault.has(target);
if(christian!==undefined){
const base=faith?faith.before:p.christianStatus;
faith=christian===base?undefined:{before:base,after:christian};}
else if(!business&&(maintenance==='backfill'||!maintenance&&
(suggestedFaith?mayDefaultFaith(target):defaultForAdditions(target,mine,tags))))
faith={before:false,after:true,onlyIfBlank:true,expectedTags:p.tags,
...(suggestedFaith?.householdTags?.length?{householdTags:suggestedFaith.householdTags}:{})};
else if(faith?.onlyIfBlank&&!same(tags,mine)&&!keepsDefault(faith,tags))faith=undefined;
const changed=!same(mine,tags)||d?.faith?.after!==faith?.after;
if(changed&&draftState(target)==='conflict')return 'blocked';
const reviewBefore=reviewOf(target);
if(!changed&&!declining&&!unsaved.has(target)&&(business===undefined||business===(reviewBefore==='business')))return 'unchanged';
const reviewAfter=(business??(reviewBefore==='business'))?'business':'pending';
const previousDone=reviewBefore==='done'&&undo.findLast(u=>u.kind==='done'&&u.id===target&&u.revision===reviewRevision(target));
if(!persistReview(target,reviewAfter))return 'failed';
if(!pendingUndo.has(target))pendingUndo.set(target,{before,previous,reviewBefore,previousDone});
if(declining)pendingUndo.get(target).declining=true;
if(changed){
const base=d&&tagChange(d)?d.base:p.tags;
if(same(base,tags)&&!faith)delete state.drafts[target];
else state.drafts[target]={base,tags,exportedAt:null,editedAt:new Date().toISOString(),...(faith?{faith}:{})};
}
const saved=saveCard(target,{rollback:batch});
if(saved||!batch||unsaved.has(target))kept.add(target);
if(!saved&&batch){
if(!unsaved.has(target)){
if(d)state.drafts[target]=d;else delete state.drafts[target];
pendingUndo.delete(target);}
// A partial write that could not roll back must stay ineligible for Sheet sync.
const restoreReview=unsaved.has(target)&&reviewBefore!=='business'?'pending':reviewBefore;
const message=statusMessage;
if(restoreReview!==reviewAfter&&!restoreDraftReview(target,restoreReview,previousDone))
status(message+' The review choice could not be restored. Reload triage before retrying.');
}
return saved?'saved':'failed';
}
function applyCard(id,role,value){
if(done(id)){status('Reopen this contact before making changes.');return;}
if(!canEdit(id))return;
hold(id);current=id;
const adding=role==='tag'&&!explicit(id).some(t=>tagKey(t)===tagKey(value));
const result=editCard(id,role==='tag'?
{[explicit(id).some(t=>tagKey(t)===tagKey(value))?'remove':'add']:[value]}:
role==='proposal'?{add:value}:role==='faith'?{christian:value}:{business:value});
if(result==='saved'){status('');if(adding)offerHousehold(id,value,'triage');}
else if(result==='blocked')status('Could not edit this contact. Check for conflicts or too many tags.');
render();restoreAnchor();refocus(id,role,role==='tag'?tagKey(value):undefined);
}
function applyBatch(){
if(!batchMode||!selected.size)return;
let edits;try{edits=preferences.read();}catch{status('Saved business choices could not be read. No drafts changed.');return;}
const booleanChoice=field=>$(field)?.value?$(field).value==='true':undefined;
const patch={add:[...batchTags].map(key=>tagChoices.get(key)),christian:booleanChoice('tag-batch-faith'),business:booleanChoice('tag-batch-business')};
const ids=[...selected],id=ids[0],start=undo.length;
let saved=0,failed=0,blocked=0,excluded=0;const errors=new Set();
hold(id);
for(const target of ids){
const person=byId.get(target);
if(done(target)||preferences.businessState(edits,person.businessTag,person.businessBasis).active){excluded++;continue;}
const result=editCard(target,patch,true);
if(result==='saved')saved++;
else if(result==='blocked')blocked++;
else if(result==='failed'||result==='waiting'){failed++;errors.add(statusMessage);}
}
const actions=undo.splice(start);
if(actions.length){const action={kind:'batch',id,actions};undo.push(action);showUndo(saved+' contact(s) updated.',action);}
if(failed||blocked||saved||excluded)status((saved?saved+' updated. ':'')+
(failed?failed+' not saved. '+[...errors].join(' ')+' ':'')+
(excluded?excluded+' excluded businesses not changed. ':'')+
(blocked?blocked+' not changed. Check for conflicts or too many tags.':''));
clearBatch();render();restoreAnchor();$('tag-batch-toggle').focus({preventScroll:true});
}
function saveGroupMember(id,tags){
if(needsDone(id)||unsaved.has(id)||hasConflict(id)||!canEdit(id)||waitForReadback(id)||
waitForUndo(id)||!currentDraft(id))return false;
if(inline){try{if(hasOtherDraft(id))return false;}catch{status('Could not check pending choices. No changes made.');return false;}}
if(defaultForAdditions(id,explicit(id),tags))return editCard(id,{replacement:tags},true)==='saved';
if(!persistReview(id,reviewOf(id)))return false;
const before=snapshot(id),previous=previousDraftAction(id,before),d=state.drafts[id];
state.drafts[id]={...d,base:d&&tagChange(d)?d.base:byId.get(id).tags,tags,
exportedAt:null,editedAt:new Date().toISOString()};
if(!persistDraft(id,{rollback:true})){
if(!unsaved.has(id)){if(d)state.drafts[id]=d;else delete state.drafts[id];}
return false;}
recordDraftUndo(id,before,previous);return true;}
function draftCatalogueChanges(kind){
const backfill=kind==='backfill',businesses=businessIds(true);
if(!businesses)return;
try{if(backfill&&localStorage.getItem(backfillKey)!==null){
status('These defaults are already selected.');return;}}
catch{status('Could not read the backfill record. No drafts changed.');return;}
const start=undo.length;
let saved=0,blocked=0;
for(const p of people){
if(businesses.has(p.id)||reviewOf(p.id)==='business')continue;
const tags=explicit(p.id),replacement=backfill?tags:replaceRetired(tags);
if(backfill?!(matchesDefault(p.tags)&&matchesDefault(tags)&&mayDefaultFaith(p.id)):same(tags,replacement))continue;
const result=editCard(p.id,{replacement,maintenance:kind},true);
if(result==='saved')saved++;else if(result!=='unchanged')blocked++;
}
let markerFailed=false;
if(backfill&&!blocked)try{localStorage.setItem(backfillKey,'1');}
catch{markerFailed=true;}
const actions=undo.splice(start);
if(actions.length){
const action={kind:'batch',id:actions[0].id,actions};undo.push(action);
leave();clearBatch();kept.clear();queue='drafts';page=0;current=action.id;
$('tag-search').value='';showUndo(saved+' changes ready to review.',action);}
status((saved?saved+' changes ready to review.':'No changes to review.')+
(blocked?' '+blocked+' changes could not be saved.':'')+
(markerFailed?' Could not mark the review complete.':''));
render();}
function applyBusiness(id,ids,value){
const before=viewOrder(businessIds()),changes=[];let failed=0,waiting=0;
hold(id);
for(const target of ids){
const choice=businessChoice(target);
if(choice.locked||choice.active===value&&choice.readable)continue;
// Restoring eligibility lets the unchanged guarded draft get read back.
if(value&&verifying(target)){waiting++;continue;}
const restore=choice.change(value);
if(restore)changes.push({id:target,restore});else failed++;
}
if(changes.length)undo.push({kind:'business',id,changes});
if(changes.length||failed||waiting)status((changes.length?changes.length+' business choice(s) updated. ':'')+
(failed?failed+' could not be saved. ':'')+
(waiting?'Wait for the Sheet save to be confirmed before changing '+waiting+' business choice(s).':''));
finishBusiness(id,before,changes.map(c=>c.id));
}
const undoKey=u=>'rebased' in u?u.rebased:u.after;
const sameDraftEdit=(key,expected)=>key===expected||!!key&&!!expected&&
JSON.stringify({...JSON.parse(key),exportedAt:JSON.parse(expected).exportedAt})===expected;
function recordDefaultWrite(id,key){
const matches=a=>a?.id===id&&sameDraftEdit(key,undoKey(a));
for(let i=undo.length-1;i>=0;i--){
const u=undo[i],edit=u.kind==='done'?u.draftEdit:
u.kind==='batch'?u.actions.findLast(matches):u.kind==='draft'?u:null;
if(matches(edit)){edit.christianDefaultWritten=true;return;}
}}
const restoringAction=id=>undo.findLast(u=>u.kind==='draft'&&u.id===id&&'restoring' in u||
u.kind==='batch'&&u.actions.some(a=>a.id===id&&'restoring' in a)||
u.kind==='done'&&u.id===id&&'restoredReviewRevision' in u);
function waitForUndo(id){
if(!restoringAction(id))return false;
status('Retry saving the previous Undo before changing this draft.');return true;}
function previousDraftAction(id,before){
const latest=undo.findLast(u=>u.kind==='draft'&&u.id===id||u.kind==='batch'&&u.actions.some(a=>a.id===id));
const prior=latest?.kind==='batch'?latest.actions.findLast(a=>a.id===id):latest,written=syncState(id)?.written;
return prior&&(undoKey(prior)===before||before===null&&written===undoKey(prior))?prior:null;}
function recordDraftUndo(id,before,previous,reviewBefore=reviewOf(id),declining=false,previousDone=null){
const after=snapshot(id);
const reviewAfter=reviewOf(id);
if(before!==after||reviewBefore!==reviewAfter||declining)
undo.push({kind:'draft',id,before:before===null?null:JSON.parse(before),after,previous,reviewBefore,reviewAfter,previousDone,declining});}
function saveCard(id,options){
if(waitForReadback(id))return false;
const pending=pendingUndo.get(id);
if(!persistDraft(id,{...options,declined:pending?.declining||declinedDefault.has(id)}))return false;
if(pending){const {before,previous,reviewBefore,declining,previousDone}=pending;
pendingUndo.delete(id);
recordDraftUndo(id,before,previous,reviewBefore,declining,previousDone);}
return true;
}
function select(id){if(id!==current){leave();current=id;}render();refocus(id,'pick');}
const formState=li=>[...li.querySelectorAll('input')].map(input=>input.type==='checkbox'?input.checked:input.value).join('\\n');
// Moving the current card only flips its markers, so cards are compared without them and updated in place.
function markCurrent(li,on){if(on)li.setAttribute('aria-current','true');else li.removeAttribute('aria-current');
li.querySelector('[data-role="pick"]')?.setAttribute('aria-pressed',String(on));}
function signature(li){const on=li.hasAttribute('aria-current');markCurrent(li,false);const sig=li.outerHTML;markCurrent(li,on);return sig;}
function checkbox(id,role,text,checked,disabled=false,description){
const label=document.createElement('label'),input=document.createElement('input');
input.className='ui-check';input.type='checkbox';input.checked=checked;input.disabled=disabled;input.dataset.role=role;
input.setAttribute('aria-label',text+' for '+(byId.get(id).name||'this contact'));
if(description)input.setAttribute('aria-describedby',description);
input.addEventListener('change',()=>applyCard(id,role,input.checked));
label.append(input,text);return label;}
function tagAvatar(p){
const avatar=document.createElement('span');avatar.className='ui-avatar tag-avatar ui-tone-'+avatarTone(p.name||'');
avatar.setAttribute('aria-hidden','true');avatar.textContent=tagInitials(p);
if(p.photo){const photo=document.createElement('img');photo.alt='';photo.hidden=true;
photo.onload=()=>{photo.hidden=false;};photo.src=p.photo;avatar.append(photo);
window.heartbeatPortrait?.mark(avatar,p.portraitContactKey);}return avatar;}
function cloneTagIcon(key){return $('tag-card-icons').content.querySelector('[data-icon="'+key+'"] svg').cloneNode(true);}
function styleTagChoiceCheck(button){
button.classList.add('tag-choice-check');button.prepend(cloneTagIcon('check'));}
function styleTagAction(button,key,label){
button.className='ui-icon-button tag-button tag-icon-button';button.title=label;
button.replaceChildren(cloneTagIcon(key));}
function card(id,all){const p=byId.get(id),li=document.createElement('li'),mine=explicit(id),s=stateText(id),pr=pendingProposal(id);
li.className='tag-item card';li.dataset.contactId=id;if(id===current)li.setAttribute('aria-current','true');
const row=document.createElement('div');row.className='tag-person';li.append(row);
const pick=document.createElement('button');pick.type='button';pick.className='ui-row tag-pick';pick.dataset.role='pick';
pick.setAttribute('aria-pressed',String(id===current));
const copy=document.createElement('span');copy.className='tag-person-copy';
const name=document.createElement('strong'),info=document.createElement('small'),line=document.createElement('small');
name.className=info.className='ui-ellipsis';name.title=name.textContent=p.name||'Unnamed contact';
if(p.nameMissing){const mark=document.createElement('small');mark.className='muted no-name';mark.textContent='No name yet';copy.append(mark);}
info.title=info.textContent=activityText(p)+(p.detail?' · '+p.detail:'');
line.className='tag-card-summary';
line.textContent=(mine.length?'Tags: '+describe(mine):'No tags yet')+(s?' · '+s:'')+
(pr?' · proposed: '+pr.proposedTags.join(', '):'');
copy.prepend(name);copy.append(info);
pick.append(tagAvatar(p),copy);
pick.addEventListener('click',()=>{select(id);if(!data.storeBacked&&draftState(id)==='conflict')$('tag-details').open=true;});row.append(pick);
if(!businessChoice(id).active){
const look=document.createElement('button');look.type='button';look.dataset.selectionContact=id;
const label='View details for '+name.textContent;styleTagAction(look,'look',label);look.setAttribute('aria-label',label);
look.onclick=()=>window.heartbeatOpenWorkspacePerson?.(id,look);row.append(look);}
li.append(line);
const shared=sharedText(p);if(shared){const chats=document.createElement('small');chats.className='tag-shared muted';chats.textContent=shared;li.append(chats);}
quickControls(li,id,all);return li;}
function quickControls(li,id,all){
const p=byId.get(id),who=p.name||p.detail||p.id;
function button(parent,role,text,action,key,pressed){
const b=document.createElement('button');b.type='button';b.className='ui-chip tag-choice';b.textContent=text;b.dataset.role=role;
if(key!==undefined)b.dataset.tagKey=key;
if(pressed!==undefined)b.setAttribute('aria-pressed',String(pressed));
b.setAttribute('aria-label',text+' for '+who);b.addEventListener('click',action);parent.append(b);return b;}
const row=(label)=>{const el=document.createElement('div');el.className='tag-choices';el.setAttribute('role','group');el.setAttribute('aria-label',label+' for '+who);li.append(el);return el;};
const controls=row('Contact choices');controls.classList.add('tag-card-controls');
const checks=document.createElement('span');checks.className='tag-card-checks';controls.append(checks);
const business=businessChoice(id),basis=document.createElement('small');
basis.id='tag-business-basis-'+id;basis.className='tag-business-basis';basis.textContent=business.basis;
if(business.active){
button(controls,'business','Not a business',()=>applyBusiness(id,[id],false));
if(done(id))button(controls,'reopen','Reopen',()=>reopenContact(id));
li.append(basis);return;}
if(done(id)){
const summary=document.createElement('small');
summary.textContent=data.faithReview?faithLabel(savedFaith(id)):'';
checks.append(summary);button(controls,'reopen','Reopen',()=>reopenContact(id));}
else{
if(data.faithReview)checks.append(checkbox(id,'faith','Christian',savedFaith(id)));
checks.append(checkbox(id,'business','Business',reviewOf(id)==='business',business.locked));
const skip=button(controls,'skip','Skip',()=>{hold(id);skipContact(id);});
styleTagAction(skip,'skip','Skip (S)');skip.setAttribute('aria-keyshortcuts','S');
const doneButton=button(controls,'done','Done',()=>doneContact(id));
doneButton.className='ui-button ui-primary tag-button primary tag-done';
doneButton.setAttribute('aria-keyshortcuts','D');
const suggestions=suggestionsFor(id),suggested=new Map((suggestions??[]).map(row=>[tagKey(row.tag),row]));
if(!batchMode&&suggestions?.some(row=>row.confidence>=ACCEPT_CONFIDENCE)){
const accept=button(controls,'accept-suggestions','Accept suggestions & Done (A)',()=>acceptContactSuggestions(id));
accept.setAttribute('aria-keyshortcuts','A');controls.insertBefore(accept,doneButton);}
if(batchMode){
const label=document.createElement('label'),checkbox=document.createElement('input');
label.className='tag-select';
checkbox.className='ui-check';checkbox.type='checkbox';checkbox.dataset.role='select';checkbox.checked=selected.has(id);
checkbox.setAttribute('aria-label','Select '+who);
checkbox.addEventListener('click',e=>{
const order=[...$('tag-page').querySelectorAll('[data-role="select"]')].map(input=>input.closest('.tag-item').dataset.contactId),
a=order.indexOf(selectionAnchor),b=order.indexOf(id);
if(e.shiftKey&&a>=0){for(const target of order.slice(Math.min(a,b),Math.max(a,b)+1))selected.add(target);}
else if(checkbox.checked)selected.add(id);else selected.delete(id);
selectionAnchor=id;
for(const li of $('tag-page').children){
const input=li.querySelector('[data-role="select"]');
if(input)input.checked=selected.has(li.dataset.contactId);}
renderBatchActions();});
label.append(checkbox,'Select');li.prepend(label);}
const tags=row('Friendship tags'),mine=explicit(id),own=new Set(mine.map(tagKey)),inherited=inheritedByKey(mine);
for(const [i,t] of all.entries()){const key=tagKey(t),b=button(tags,'tag',t,()=>applyCard(id,'tag',t),key,own.has(key));
b.classList.add('ui-chip');if(i<9){const hint=String(i+1);b.dataset.keyHint=hint;b.setAttribute('aria-keyshortcuts',hint);}
markInheritedChoice(b,inherited.get(key));markSuggestedChoice(b,suggested.get(key));}
const suggestionList=document.createElement('ol');
suggestionList.className='tag-suggestions';suggestionList.setAttribute('aria-label','Suggested tags for '+who);
showSuggestions(suggestionList,id,suggestions,status,()=>refocus(id,'pick'));li.append(suggestionList);
const input=document.createElement('input');input.className='ui-input';input.dataset.role='new';input.maxLength=MAXLEN;input.autocomplete='off';
input.placeholder='New tag';input.setAttribute('aria-label','New tag for '+who);
const entry=document.createElement('div');entry.className='tag-row';li.append(entry);entry.append(input);
const add=()=>{const value=input.value.trim().replace(/\\s+/g,' ');
if(!validTag(value)){status('Tags must be 1-'+MAXLEN+' characters without control characters.');return;}
const tag=tagChoices.get(tagKey(value))??value;
if(explicit(id).some(t=>tagKey(t)===tagKey(tag))){status('This contact already has that tag.');return;}
applyCard(id,'tag',tag);};
button(entry,'add','Add tag',add);input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();add();}});
}
const actions=row('Draft actions');
if(unsaved.has(id)||restoringAction(id))button(actions,'retry','Retry save',()=>{
const action=restoringAction(id);
if(action){undoContact(id,action);return;}
if(!canEdit(id))return;hold(id);if(saveCard(id))status('Choice updated.');render();restoreAnchor();refocus(id,'undo');});
if(!done(id)&&undo.some(u=>undoIncludes(u,id)))styleTagAction(button(actions,'undo','Undo',()=>undoContact(id)),'undo','Undo');
if(draftState(id)==='conflict')button(actions,'conflict','Review conflict',()=>{
current=id;render();$('tag-details').open=true;$('tag-contact').focus();});
// A Sheet conflict is never resolved by overwriting: the owner keeps the draft against the newly read Sheet value, or takes that value.
const se=syncState(id);
if(se?.state==='conflict'&&se.current&&!refreshConflict(id,se)){li.conflict=se;
const tagsRead=validTags(se.current.tags),faithRead=typeof se.current.christianStatus==='boolean';
function resolveSheetConflict(keep){
if(!canReplaceDraft(id,se.marker))return;hold(id);const d=state.drafts[id];adopt(id,se.current,undefined,se.observedAfter);sync.delete(id);
const unread=d&&(tagChange(d)&&!tagsRead||d.faith&&!faithRead);
if(d){const p=byId.get(id);
if(tagsRead&&tagChange(d)){d.base=p.tags;if(!keep)d.tags=p.tags;}
if(faithRead&&d.faith){
if(!keep||d.faith.expectedTags||p.christianStatus===d.faith.after&&p.christianStatusNative)delete d.faith;
else if(p.christianStatus!==d.faith.after)d.faith={before:p.christianStatus,after:d.faith.after};}
d.editedAt=new Date().toISOString();if(!tagChange(d)&&!d.faith)delete state.drafts[id];}
if(persistDraft(id)){forgetDraftUndo(id);status(unread?(keep?'Draft kept.':'Using the available Sheet value.')+' The unread field remains a draft.':
keep?'Draft kept against the current Sheet value; saving again.':'Draft discarded; showing the current Sheet value.');
if(se.marker)replaceVerification(id,se.marker,!keep&&unread?JSON.stringify({...JSON.parse(se.marker),
draft:draftVersion(state.drafts[id]),conflict:sheetConflict({message:'Review the remaining field before retrying.',current:{}},se.observedAfter)}):null);}
render();restoreAnchor();refocus(id,'pick');}
button(actions,'sync-keep','Keep my draft',()=>resolveSheetConflict(true));
if(tagsRead||faithRead)button(actions,'sync-discard','Use Sheet value',()=>resolveSheetConflict(false));}
const proposal=pendingProposal(id);
if(!done(id)&&proposal)button(actions,'proposal','Accept proposed tags',()=>applyCard(id,'proposal',proposal.proposedTags));
}
function chip(text,remove,via){const li=document.createElement('li');li.className=via?'tag ui-chip inherited':'tag ui-chip';const label=document.createElement('span');
label.textContent=text;li.append(label);
if(via){const note=document.createElement('small');note.textContent=' inherited from '+via.join(', ');li.append(note);}
if(remove){const b=document.createElement('button');b.type='button';const title='Remove tag: '+text;styleTagAction(b,'remove',title);b.setAttribute('aria-label',title);
b.addEventListener('click',()=>{remove();$('tag-new').focus();});li.append(b);}return li;}
// Explicit tags first (removable in the editor), then inherited ones, which go away only with every tag they come from.
function fill(list,tags,empty,remove){list.replaceChildren();
if(!tags.length){const li=document.createElement('li');li.className='muted';li.textContent=empty;list.append(li);return;}
for(const t of tags)list.append(chip(t,remove?()=>remove(t):null));
for(const e of resolve(tags).inherited)list.append(chip(e.tag,null,e.via));}
const exportable=(includeFaith=false,businesses=businessIds(true))=>businesses?Object.keys(state.drafts).filter(id=>{
const d=state.drafts[id],p=byId.get(id);
return p&&!businesses.has(id)&&!needsDone(id)&&
(includeFaith?draftState(id)==='draft'&&(tagChange(d)||d.faith):tagChange(d)&&same(p.tags,d.base));}).sort():[];
const sheetDrafts=(businesses,verify=new Set())=>businesses?[...new Set([...exportable(true,businesses),...verify])]
.filter(id=>!businesses.has(id)&&!unsaved.has(id)&&(verify.has(id)||syncState(id)?.state!=='conflict')).sort():[];
// lastEditedAt lets a rebuilt dashboard that loads this file clear the drafts once a later Sheet read shows them. before/after
// are the explicit tags the Sheet stores; inheritedAfter is informational only (derived from the catalogue, never written).
const completedIds=(only=null)=>people.filter(p=>done(p.id)&&(!only||only.has(p.id))).map(p=>p.id);
function changes(includeFaith=false,only=null,groupTagging){
const result=changeSet(exportable(includeFaith).filter(id=>!only||only.has(id)),includeFaith),completedContactIds=completedIds(only);
return {...result,...(completedContactIds.length?{completedContactIds}:{}),...(groupTagging?{groupTagging}:{})};}
function changeSet(ids,includeFaith,verify=null){const times=ids.map(id=>state.drafts[id].editedAt).filter(Boolean).sort();
return {schemaVersion:includeFaith&&ids.some(id=>state.drafts[id].faith)?3:1,dataClass:data.dataClass,kind:'friendship-tag-changes',spreadsheetId:data.spreadsheetId,
selectedTab:data.selectedTab,idColumn:'Contact ID',sheetInputDigest:data.inputDigest,lastEditedAt:times.length?times[times.length-1]:null,
changes:ids.map(id=>{const d=state.drafts[id],tagged=tagChange(d),inh=tagged?resolve(d.tags).inherited.map(e=>e.tag):[];
const dismissed=businessChoice(id).dismissed;
const {householdTags,...faith}=d.faith??{};
// Restoring eligibility is not permission to retry an unconfirmed write.
const readOnly=verify&&(verify.has(id)||dismissed&&verifying(id));
return {contactId:id,before:verify&&!tagged?[]:d.base,after:verify&&!tagged?[]:d.tags,
...(inh.length?{inheritedAfter:inh}:{}),...(readOnly?{verifyOnly:true}:{}),
...(byId.get(id).businessBasis==='contacts'&&dismissed?{notBusiness:true}:{}),
...(includeFaith&&d.faith?{christianStatus:faith}:{})};})};}
window.heartbeatFriendshipTagChanges=()=>changes(false,null,groupTags?.exportGroupTagging(preferences.read()));
if(ownerStore)window.heartbeatTagSaving={
unsaved:()=>[...new Set([...unsaved,...quickUnsaved()])],
retryUnsaved:()=>{const handled=new Set(quickUnsaved());retryQuickUnsaved();
for(const id of unsaved)if(!handled.has(id))saveCard(id);render();},
draftWarning:ids=>{
if(!ids)return null;
if(unsaved.size)return 'Keep this page open';
for(const id of ids)if(state.drafts[id]&&draftState(id)==='conflict')return 'Review in Tag';
for(const id of ids)if(state.drafts[id]&&needsDone(id))return 'Choose Done in Tag';
return null;}};
function refreshSheetDrafts(){
  // Keep edits that exist only in this page; sync never submits those without a successful draft save.
  const memory=[...unsaved].map(id=>[id,state.drafts[id],reviewOf(id),reviewRevision(id),
    draftKeys(id).map(key=>[key,storedDrafts.get(key)]),declinedDefault.has(id)]);
  loadSheetCache();storedDrafts.clear();reviews.clear();declinedDefault.clear();unreadable=0;load();
  for(const [id,d,value,revision,keys,declined] of memory){
    if(d)state.drafts[id]=d;else delete state.drafts[id];
    if(revision===null)reviews.delete(id);else reviews.set(id,{value,revision});
    for(const [key,raw] of keys){if(raw===undefined)storedDrafts.delete(key);else storedDrafts.set(key,raw);}
    if(declined)declinedDefault.add(id);else declinedDefault.delete(id);
  }
}
// The separately pinned sync script talks to the helper; this page alone decides which drafts are sent and how results apply.
// A result changes a draft only if the draft is still exactly the one sent.
if(syncing)window.heartbeatTriageSyncBridge={target:{spreadsheetId:data.spreadsheetId,selectedTab:data.selectedTab},
subscribe:f=>{listeners.push(f);},
begin:beginWrite,
pending:(max,verifyOnly=false)=>{
if(ownerStore&&ownerStore.mode()!=='connected')return null;
if(ownerStore&&!inline&&requests.size===0)refreshSheetDrafts();
const verify=new Set();let ids;
try{const businesses=businessIds(true);if(!businesses)return null;
// An unsettled attempt can only be read back, including after an explicit retry or reload.
for(const id of Object.keys(state.drafts))if(byId.has(id)&&!businesses.has(id)){
const held=JSON.parse(localStorage.getItem(verifyKey(id)));
if(held&&(!held.conflict||refreshConflict(id,held.conflict)))verify.add(id);}
ids=sheetDrafts(businesses,verify).filter(id=>!changedElsewhere(id)&&(verify.has(id)||!verifyOnly&&syncEligible(id))&&verificationFits(id)).slice(0,max);}
catch{status('Could not check pending choices. Nothing was sent to the Sheet.');return null;}
if(!ids.length)return null;
return {body:changeSet(ids,true,verify),keys:Object.fromEntries(ids.map(id=>[id,snapshot(id)]))};},
status:(ids,kind,message)=>{for(const id of ids)if(state.drafts[id])
sync.set(id,{state:kind,message:kind==='pending'&&verifying(id)?'Sheet save not confirmed yet':message,key:snapshot(id)});renderSync(ids);},
settle:(results,keys)=>{for(const r of results){const id=r&&r.contactId,key=id?keys[id]:null;
if(typeof key!=='string'||!byId.has(id))continue;
const request=requests.get(id);
if(request?.key!==key)continue;
try{if(localStorage.getItem(verifyKey(id))!==request.marker){
requests.delete(id);status('Another tab is checking this Sheet save.');continue;}
if(changedElsewhere(id)||snapshot(id)!==key){
reconcileWrite(id,key,r);status('A choice changed while checking the Sheet. Reload to see its status.');continue;}}
catch{status('Could not check the Sheet save. Reload to see its status.');continue;}
const sent=JSON.parse(key);
if(r.state==='saved'){const value={};if(tagChange(sent))value.tags=sent.tags;
if(sent.faith){value.christianStatus=sent.faith.after;value.christianStatusNative=!sent.faith.restoreBlank;
value.christianStatusBlank=sent.faith.restoreBlank===true;}
const at=r.observedAt,observed=Number.isFinite(at)&&at>=0&&at<=Date.now()?at:request.observedAfter;
adopt(id,value,request.marker,observed);
delete state.drafts[id];
if(persistDraft(id)){
sync.set(id,{state:'saved',message:'Saved to Sheet',key:null,written:key});
if(sent.faith?.onlyIfBlank===true&&r.christianDefaultWritten===true)recordDefaultWrite(id,key);}
reconcileWrite(id,key,r);}
else {reconcileWrite(id,key,r);sync.set(id,r.requiresReview===true?{state:'unverified',message:'Conflict: '+String(r.message||''),key}:
r.state==='conflict'?{...sheetConflict(r,request.observedAfter),key}:
{state:r.state,message:verifying(id)?'Sheet save not confirmed yet':'Pending: '+String(r.message||''),key});}}
renderSync(results.map(r=>r&&r.contactId).filter(id=>byId.has(id)));}};
let displayedBusinesses='';
function refreshBusinesses(){
if(JSON.stringify([...businessIds()])!==displayedBusinesses)render();
for(const listener of listeners)listener();}
function clearBatch(){
selected.clear();selectionAnchor=null;batchTags.clear();
$('tag-batch-business').value='';
if(data.faithReview)$('tag-batch-faith').value='';}
function renderBatchActions(){
const n=selected.size,hasChoices=batchTags.size||$('tag-batch-faith')?.value||$('tag-batch-business').value;
$('tag-batch-count').textContent=n+' selected';
$('tag-batch-apply').textContent='Apply to '+n;
$('tag-batch-apply').disabled=!n||!hasChoices;$('tag-batch-clear').disabled=!n&&!hasChoices;}
function updateBatchScrollHint(){
const chips=$('tag-batch-tags'),hint=$('tag-batch-scroll');
hint.hidden=chips.scrollHeight<=chips.clientHeight;
if(hint.hidden)chips.removeAttribute('aria-describedby');else chips.setAttribute('aria-describedby',hint.id);}
function renderBatch(all){
$('tag-batch-toggle').disabled=queue==='done'||queue==='businesses';
$('tag-batch-toggle').setAttribute('aria-pressed',String(batchMode));
$('tag-batch').hidden=!batchMode;
if(!batchMode)return;
const chips=$('tag-batch-tags'),focused=chips.contains(document.activeElement)?document.activeElement.dataset.tagKey:null;
chips.replaceChildren();
for(const t of all){
const b=document.createElement('button'),key=tagKey(t);b.type='button';b.className='ui-chip tag-choice';b.dataset.tagKey=key;
b.textContent=t;styleTagChoiceCheck(b);
b.setAttribute('aria-pressed',String(batchTags.has(key)));
b.addEventListener('click',()=>{if(!batchTags.delete(key))batchTags.add(key);
b.setAttribute('aria-pressed',String(batchTags.has(key)));renderBatchActions();});
chips.append(b);if(key===focused)b.focus({preventScroll:true});}
updateBatchScrollHint();
renderBatchActions();}
// All tags stays unrendered while Quick tag is showing; switching tabs renders it once.
const allTagsHidden=()=>$('friendship-tags').hidden||location.hash.split('&',1)[0]===${JSON.stringify(QUICK_TAG_HASH)};
function render(){
window.heartbeatSaving?.changed();
rememberDraftTags(Object.values(state.drafts));
const knownBusinesses=businessIds(true);
if(inline)groupTags?.refresh();
window.heartbeatRefreshConnectionTags?.();
if(inline)return;
indexSuggestions(knownBusinesses);renderQuick();
if(householdOffer?.where==='triage'&&current!==householdOffer.id)householdOffer=null;
const businesses=knownBusinesses??businessIds();
displayedBusinesses=JSON.stringify([...businesses]);
if(allTagsHidden())return;
fillHouseholdOffer($('tag-household'),'triage',triageHousehold,()=>{if(current!==null)refocus(current,'pick');});
const counts=renderSummary(businesses);
const order=viewOrder(businesses),pages=Math.max(1,Math.ceil(order.length/PAGE));
if(queue!=='done'&&current!==null&&businesses.has(current)!==(queue==='businesses'))current=order[Math.min(page,pages-1)*PAGE]??null;
const at=current===null?-1:order.indexOf(current);
if(at>=0)page=Math.floor(at/PAGE);page=Math.min(Math.max(0,page),pages-1);
const visible=order.slice(page*PAGE,page*PAGE+PAGE),visibleIds=new Set(visible);
for(const id of selected)if(!visibleIds.has(id)||done(id)||businesses.has(id))selected.delete(id);
if(!selected.has(selectionAnchor))selectionAnchor=null;
const all=[...tagChoices.values()],list=$('tag-page');
// Unchanged cards stay in place, so an action relays out only the cards it changed. A kept card must also match
// the live form state and the Sheet conflict its handlers act on, which its markup does not show.
const shown=new Map([...list.children].map(li=>[li.dataset.contactId,li]));
for(const [id,li] of shown)if(!visibleIds.has(id))li.remove();
visible.forEach((id,i)=>{const next=card(id,all),prev=shown.get(id);next.sig=signature(next);
const li=prev&&prev.sig===next.sig&&prev.conflict===next.conflict&&formState(prev)===formState(next)?prev:next;
if(li===prev)markCurrent(prev,id===current);
if(prev&&li!==prev)prev.remove();if(list.children[i]!==li)list.insertBefore(li,list.children[i]??null);});
while(list.children.length>visible.length)list.lastElementChild.remove();
renderBatch(all);
$('tag-pager').hidden=!order.length;
$('tag-page-label').textContent=order.length?'Page '+(page+1)+' of '+pages+' · contacts '+(page*PAGE+1)+'–'+
Math.min(order.length,page*PAGE+PAGE)+' of '+order.length+' in this view':'';
$('tag-page-prev').disabled=page===0;$('tag-page-next').disabled=page>=pages-1;
const p=current===null?null:byId.get(current);
$('tag-card').hidden=!p||queue==='businesses'||done(p.id)&&(businesses.has(p.id)||!hasConflict(p.id));$('tag-empty').hidden=!!p;$('tag-unskip').hidden=!counts.skipped;
if(p&&$('tag-card').hidden)return;
if(!p){$('tag-empty-text').textContent=$('tag-search').value.trim()?'No contacts match your search in this view.':queue==='uncategorized'?
'No uncategorized contacts left in this view'+(counts.skipped?' ('+counts.skipped+' skipped).':'.'):
queue==='proposals'?'No proposals left to review.':queue==='faith-unmarked'?'No unmarked Christian status in this view.':'No contacts in this view.';return;}
$('tag-position').textContent=at<0?'No longer in this view; choose Next or Submit & next to continue':'Contact '+(at+1)+' of '+order.length+' in this view';
$('tag-contact').textContent=(p.name||'Unnamed contact')+(p.nameMissing?' (No name yet)':'');
$('tag-contact-detail').textContent=(p.detail?p.detail+' · ':'')+'Sheet contact ID: '+p.id;
renderEditorState(p);
const mine=explicit(p.id),inherited=inheritedByKey(mine);
const completed=done(p.id);
fill($('tag-draft'),mine,'No tags selected',completed?null:t=>setTags(p.id,mine.filter(x=>x!==t)));
$('tag-new').disabled=$('tag-add').disabled=$('tag-save').disabled=$('tag-skip').disabled=completed;
const box=$('tag-choices');box.replaceChildren();const keys=new Set(mine.map(tagKey));
const suggested=new Map((suggestionsFor(p.id)??[]).map(row=>[tagKey(row.tag),row]));
const pr=completed?null:pendingProposal(p.id);$('tag-proposal').hidden=!pr;
if(pr){fill($('tag-proposed'),pr.proposedTags,'');$('tag-reason').textContent=pr.reason;}
for(const t of all){const key=tagKey(t),b=document.createElement('button');b.type='button';b.className='tag-choice ui-chip';b.textContent=t;b.disabled=completed;
b.setAttribute('aria-pressed',String(keys.has(key)));
markInheritedChoice(b,inherited.get(key));markSuggestedChoice(b,suggested.get(key));b.dataset.tagKey=key;
b.addEventListener('click',()=>{setTags(p.id,keys.has(key)?mine.filter(x=>tagKey(x)!==key):[...mine,t]);
const again=[...$('tag-choices').querySelectorAll('button')].find(x=>x.dataset.tagKey===key);
(again||$('tag-choices').querySelector('button')||$('tag-new')).focus();});box.append(b);}
if(!box.children.length){const n=document.createElement('span');n.className='muted';n.textContent='No tags yet. Create the first one below.';box.append(n);}}
// The Sheet-facing part of the detailed editor; a background save refreshes only this for the open contact.
function renderEditorState(p){
fill($('tag-applied'),p.tags,data.column?'No tags in the Sheet yet':'The tag column is missing from the Sheet');
if(data.faithReview)$('tag-faith-sheet').textContent='Christian status in the Sheet: '+faithLabel(p.christianStatus);
const s=draftState(p.id),d=state.drafts[p.id];
$('tag-state').textContent=(syncText(p.id)?syncText(p.id)+'. ':'')+(s===null?'':
s==='conflict'?(missingTagColumn(p.id)||missingFaithColumn(p.id)?'A Sheet column is missing.':
d.faith&&data.faithColumn&&p.christianStatus===d.faith.after&&!p.christianStatusNative?
'Checkbox change not confirmed.':
unconfirmedMatch(p.id)?'Sheet change partly confirmed.':
mayMatch(p.id)?'Matching Sheet value, but change not confirmed.':
'Your choice differs from the Sheet.'):
unsaved.has(p.id)?'Not saved. Retry before leaving this page.':
'Not yet in the Sheet.');
$('tag-keep').hidden=!canKeep(p.id);
$('tag-revert').disabled=s===null;}
// Background Sheet saves change only these contacts' status: refresh the counters, then each affected card in place.
let renderQuickSync=()=>{};
function renderSync(ids){
window.heartbeatSaving?.changed();
renderQuickSync();
if(inline||allTagsHidden())return;
const businesses=businessIds(true);
if(!businesses){render();return;}
renderSummary(businesses);
const all=[...tagChoices.values()];
for(const id of ids){
const li=cardOf(id);if(!li)continue;
const next=card(id,all),roles=el=>[...el.querySelectorAll('[data-role]')].map(b=>[b.dataset.role,b.dataset.tagKey,b.disabled,b.checked,b.getAttribute('aria-pressed')].join('|')).join();
li.querySelector('.tag-card-summary').textContent=next.querySelector('.tag-card-summary').textContent;
if(roles(next)===roles(li)&&li.conflict===next.conflict&&li.outerHTML===next.outerHTML){li.sig=signature(next);continue;}
const focus=document.activeElement,role=li.contains(focus)?focus.dataset.role:null,key=role&&focus.dataset.tagKey;
next.sig=signature(next);li.replaceWith(next);
if(role)(next.querySelector('[data-role="'+role+'"]'+(key?'[data-tag-key="'+CSS.escape(key)+'"]':''))||next.querySelector('button'))?.focus({preventScroll:true});}
const p=current===null?null:byId.get(current);
if(p&&ids.includes(p.id)&&!$('tag-card').hidden)renderEditorState(p);}
function renderSummary(businesses){
const working=people.filter(p=>!businesses.has(p.id));
const ids=Object.keys(state.drafts).filter(id=>!businesses.has(id)),count=s=>ids.filter(id=>draftState(id)===s).length;
const lost=ids.filter(id=>draftState(id)==='draft'&&unsaved.has(id)).length,sent=ids.filter(id=>draftState(id)==='draft'&&state.drafts[id].exportedAt).length;
const inSheet=working.filter(p=>p.tags.length).length,categorized=working.filter(p=>effective(p.id).length).length;
$('tag-progress').max=Math.max(1,working.length);$('tag-progress').value=categorized;
const queues=$('tag-queues').querySelectorAll('button');
const counts=Object.fromEntries([...queues].map(b=>[b.dataset.queue,people.filter(p=>inQueue(p,b.dataset.queue,businesses)).length]));
const conflicts=ids.filter(id=>draftState(id)==='conflict'&&!mayMatch(id));
const missingTags=conflicts.filter(missingTagColumn).length,missingFaith=conflicts.filter(id=>!missingTagColumn(id)&&missingFaithColumn(id)).length;
const summaryCount=(n,label,plural=label+'s')=>n?n+' '+(n===1?label:plural):'';
$('tag-progress-text').textContent=categorized+' of '+working.length+' contacts with tags · '+inSheet+' tagged in the Sheet';
$('tag-progress-details').textContent=[
  summaryCount(count('draft')-lost,'pending change'),lost&&lost+' not saved',
  sent&&sent+' downloaded and pending',summaryCount(conflicts.length-missingTags-missingFaith,'conflict'),
  summaryCount(missingTags,'change needs the tag column','changes need the tag column'),
  summaryCount(missingFaith,'change needs the Christian status column','changes need the Christian status column'),
  counts.skipped&&counts.skipped+' skipped',counts.done&&counts.done+' done',
  summaryCount(counts.proposals,'proposal to review','proposals to review')
].filter(Boolean).join(' · ');
for(const b of queues){b.setAttribute('aria-pressed',String(b.dataset.queue===queue));
b.querySelector('.tag-count').textContent=counts[b.dataset.queue];}
$('tag-undo').disabled=!undo.length;
$('tag-pending-count').textContent=exportable(data.faithReview).length;
const pending=$('tag-pending-list');pending.replaceChildren();
for(const id of exportable(data.faithReview)){const li=document.createElement('li'),p=byId.get(id),d=state.drafts[id];
li.textContent=(p.name||'Unnamed contact')+': '+(tagChange(d)?(describe(d.base)||'no tags')+' → '+(describe(d.tags)||'no tags'):'')+
(d.faith?(tagChange(d)?'; ':'')+'Christian status: '+faithLabel(d.faith.before)+' to '+faithLabel(d.faith.after):'')+
(unsaved.has(id)?' (not saved)':' (not yet in Sheet)');pending.append(li);}
const localGroupDrafts=groupTags?.renderDrafts(pending);
groupTags?.refresh();
if(data.faithReview)$('tag-download-private').disabled=!exportable(true).length&&!counts.done&&!localGroupDrafts;
$('tag-orphans').hidden=!count('orphan');$('tag-orphans').textContent=count('orphan')+' changes for missing contacts.';
return counts;}
// Returns false when typed text could not be added, so callers never carry it to another contact.
function addTag(){if(current===null)return true;const input=$('tag-new'),value=input.value.trim().replace(/\\s+/g,' ');
if(!value){input.value='';return true;}
if(!validTag(value)){status('Tags must be 1-'+MAXLEN+' characters without control characters.');return false;}
if(retired.has(tagKey(value))){status('Retired tags cannot be added.');return false;}
const mine=explicit(current);if(mine.some(t=>tagKey(t)===tagKey(value))){status('This contact already has that tag.');input.value='';return true;}
if(mine.length>=MAX){status('A contact can have at most '+MAX+' tags.');return false;}
const tag=tagChoices.get(tagKey(value))??value;input.value='';setTags(current,[...mine,tag]);return true;}
function leave(){$('tag-new').value='';}
const cardOf=id=>[...$('tag-page').children].find(x=>x.dataset.contactId===id)||null;
let held=null;
// Card actions (Submit, Skip, Undo) remember where each shown card sits on screen, so the next render keeps that card put
// instead of focusing the detailed editor below the list and scrolling the page to it.
function hold(id){held={id,tops:new Map([...$('tag-page').children].map(li=>[li.dataset.contactId,li.getBoundingClientRect().top]))};}
function restoreAnchor(){const h=held;held=null;if(!h)return null;
const anchor=[h.id,current,...h.tops.keys()].find(id=>id!==null&&h.tops.has(id)&&cardOf(id));
if(anchor!==undefined){const dy=cardOf(anchor).getBoundingClientRect().top-h.tops.get(anchor);if(Math.abs(dy)>=1)window.scrollBy(0,dy);}
return h;}
// Animate inert copies over the updated grid, not in its layout or keyboard order.
function exitGhosts(ids){
if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
for(const id of ids){
const li=cardOf(id);if(!li)continue;const r=li.getBoundingClientRect();
if(r.bottom<=0||r.top>=window.innerHeight)continue;
const ghost=li.cloneNode(true);ghost.removeAttribute('data-contact-id');
ghost.inert=true;ghost.setAttribute('aria-hidden','true');ghost.classList.add('tag-exit');
for(const el of ghost.querySelectorAll('[id]'))el.removeAttribute('id');
for(const [name,value] of Object.entries({top:r.top+window.scrollY,left:r.left+window.scrollX,width:r.width,height:r.height}))
ghost.style.setProperty('--ghost-'+name,value+'px');
document.body.append(ghost);
const motion=ghost.animate([{opacity:1},{opacity:0,transform:'translateY(-6px)'}],{duration:160,easing:'ease-out'});
motion.onfinish=motion.oncancel=()=>ghost.remove();
}}
function finishBusiness(id,before,changed,restoring=false){
const after=viewOrder(businessIds()),remaining=new Set(after),removed=changed.filter(target=>!remaining.has(target));
exitGhosts(removed);leave();
const index=before.indexOf(id);
const next=remaining.has(id)?id:before.slice(index+1).find(target=>remaining.has(target));
current=next??after[Math.min(Math.max(0,index),after.length-1)]??null;
if(next!==undefined&&next!==id&&held?.tops.has(id)){
held.tops.set(next,held.tops.get(id));held.id=next;
}
if(restoring&&current===id&&index<0){
const replacement=before[after.indexOf(id)];
if(held?.tops.has(replacement))held.tops.set(id,held.tops.get(replacement));
}
if(restoring||current!==id){focusContact();if(current===null&&!$('tag-undo').disabled)$('tag-undo').focus({preventScroll:true});}
else{render();restoreAnchor();refocus(id,'business');}
}
function focusContact(){render();const h=restoreAnchor();
if(!h){if(!$('tag-details').open&&current!==null){refocus(current,'pick');return;}
($('tag-card').hidden?$('tag-empty-text'):$('tag-contact')).focus();return;}
const li=(current!==null&&cardOf(current))||cardOf(h.id),el=(li&&li.querySelector('button'))||pageFocus();
el.focus({preventScroll:true});
// Only a card no longer on screen (a new page, or one past the edge) is brought into view, by the smallest scroll.
const r=el.getBoundingClientRect();if(r.top<0||r.bottom>window.innerHeight)el.scrollIntoView({block:'nearest'});}
function showUndo(message,action){
clearTimeout(toastTimer);toastAction=action;toastUndo=()=>undoContact(undefined,action);
$('tag-toast').hidden=false;$('tag-toast-message').textContent=message;
toastTimer=setTimeout(hideUndo,7000);}
function hideUndo(){
clearTimeout(toastTimer);toastAction=null;toastUndo=null;$('tag-toast').hidden=true;}
function saveDone(id,add=[],{suggestedFaith=false,unskip=false,onWriteFailure=()=>{}}={}){
if(done(id)||!canReplaceDraft(id)||waitForUndo(id))return null;
let reviewBefore=reviewOf(id);
const business=reviewBefore==='business',wasKept=kept.has(id);
if(!business&&(draftState(id)==='conflict'||syncState(id)?.state==='conflict')){
status('Resolve this contact’s Sheet conflict before choosing Done.');return null;}
if(add.length&&(business||unsaved.has(id))){
status('Clear the Business choice or retry saving the draft before accepting suggestions.');return null;}
if(add.length&&!suggestedFaith&&defaultForAdditions(id,explicit(id),add)){
if(editCard(id,{add},true)==='saved'){
status('Suggested tags drafted. Review Christian status, then choose Done.');
return undo.at(-1);}
return null;}
if(unsaved.has(id)&&!saveCard(id)){onWriteFailure();return null;}
let suggestionEdit;
if(add.length){
const result=editCard(id,{add,suggestedFaith},true);
if(result!=='saved'){
if(result==='blocked')status('Too many tags for this contact. Choose individual tags instead.');
if(result==='failed')onWriteFailure();
return null;}
suggestionEdit=undo.at(-1);reviewBefore=reviewOf(id);
}
const restoreBusiness=business?businessChoice(id).change(true):null;
if(business&&!restoreBusiness){status('Could not save the business choice.');onWriteFailure();return null;}
const restoreSkipped=unskip?changeReviewSkip(id,false):null;
if((unskip&&!restoreSkipped)||!persistReview(id,'done')){
if(restoreBusiness&&!restoreBusiness())status('Business was saved, but the review was not. Reload before retrying.');
if(restoreSkipped&&!restoreSkipped())status('Could not restore the skipped contact. Reload before retrying.');
if(suggestionEdit){
const failure=statusMessage;
if(restoreDraft(suggestionEdit)){undo.pop();if(!wasKept)kept.delete(id);status(failure+' No suggested tags were kept.');}
else{
status(failure+' The suggested tags could not be undone. Retry to restore your previous choices.');
onWriteFailure(suggestionEdit);return null;}
}
onWriteFailure();return null;}
if(suggestionEdit)undo.pop();
const action={kind:'done',id,reviewBefore,revision:reviewRevision(id),restoreBusiness,draftEdit:suggestionEdit,unskip};
undo.push(action);kept.delete(id);selected.delete(id);
for(const listener of listeners)listener();
return action;}
function acceptContactSuggestions(id){
const add=suggestionChoices(id);
if(add.length)doneContact(id,add);
else{status(evidenceError||'No suggestions to accept.');render();refocus(id,'done');}
}
function doneContact(id,add=[]){
if(id===null)return;
const before=viewOrder(businessIds()),index=before.indexOf(id);hold(id);
const action=saveDone(id,add);
if(!action||action.kind==='draft'){
render();restoreAnchor();refocus(id,action?'faith':'done');
if(action)showUndo('Suggested tags drafted.',action);return;}
exitGhosts([id]);leave();
const after=viewOrder(businessIds()),next=after[Math.min(Math.max(0,index),after.length-1)];
current=next??null;
action.replacedBy=next;
if(next!==undefined&&held.tops.has(id)){held.tops.set(next,held.tops.get(id));held.id=next;}
status(action.restoreBusiness?'Business excluded.':'Marked done.');
focusContact();showUndo(add.length?'Accepted suggestions and marked done.':'Marked done.',action);}
function reopenReview(id,next='reopened'){
const skipped=state.skipped.includes(id);
if(skipped&&!persistSkip(id,false))return false;
if(!persistReview(id,next)){
if(skipped)persistSkip(id,true);
return false;}
if(skipped)state.skipped=state.skipped.filter(x=>x!==id);
const index=undo.findLastIndex(u=>u.kind==='done'&&u.id===id);
if(index>=0)undo.splice(index,1);
return true;}
function reopenContact(id){
if(!reopenReview(id))return;
hideUndo();status('Reopened for tagging.');
kept.clear();clearBatch();leave();page=0;current=id;
queue=businessChoice(id).active?'businesses':'uncategorized';hold(id);focusContact();}
if(!inline){
$('tag-add').addEventListener('click',addTag);
$('tag-new').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addTag();}});
$('tag-save').addEventListener('click',()=>{if(!addTag()){$('tag-new').focus();return;}
if(current!==null&&!canEdit(current))return;
// A draft this browser still cannot store keeps the contact on screen.
if(current!==null&&state.drafts[current]&&unsaved.has(current)&&!saveCard(current)){render();return;}
if(current!==null&&state.drafts[current])
status('Not yet in the Sheet.');advance(1);focusContact();});
$('tag-accept').addEventListener('click',()=>{const pr=current===null?null:pendingProposal(current);if(!pr)return;
applyCard(current,'proposal',pr.proposedTags);});
}
function skipContact(id){if(id!==null&&!canEdit(id))return;leave();if(id!==null&&!state.skipped.includes(id)){
if(!saveSkip(id)){current=id;focusContact();return;}
selected.delete(id);}
if(id!==null)current=id;advance(1);focusContact();}
function saveSkip(id){
if(state.skipped.includes(id)){status('This contact is already skipped.');return false;}
try{if(storedSkip(id)){
state.skipped.push(id);status('This contact is already skipped.');return false;}}
catch{status('Could not check whether this contact was already skipped.');return false;}
if(!setSkipped(id,true))return false;
undo.push({kind:'skip',id});return true;}
$('tag-skip')?.addEventListener('click',()=>skipContact(current));
const undoIncludes=(u,id)=>u.kind==='business'?u.changes.some(c=>c.id===id):
u.kind==='batch'?u.actions.some(a=>a.id===id):u.id===id;
function restoreSkip(u){
if(!setSkipped(u.id,false))return false;
status('Skip undone.');return true;}
function forgetDraftUndo(id,includeDone=false){
for(let i=undo.length-1;i>=0;i--){
const u=undo[i];
if(u.kind==='batch')u.actions=u.actions.filter(a=>a.id!==id);
if((u.kind==='draft'||u.kind==='done'&&(includeDone||u.draftEdit))&&u.id===id||
u.kind==='batch'&&!u.actions.length&&!u.restoreGroup)undo.splice(i,1);}
pendingUndo.delete(id);}
function restoreDone(u){
const resumed='restoredReviewRevision' in u;
if(reviewRevision(u.id)!==(resumed?u.restoredReviewRevision:u.revision)||!resumed&&!done(u.id)){
status('This contact’s review changed and was not undone.');return false;}
if(waitForReadback(u.id)||!currentDraft(u.id))return false;
if(u.draftEdit&&(!canEdit(u.id)||!draftRestorePath(u.draftEdit,syncState(u.id))))return false;
if(!resumed){
const restoreSkipped=u.unskip?changeReviewSkip(u.id,true):null;
if(u.unskip&&!restoreSkipped)return false;
if(!persistReview(u.id,u.reviewBefore)){
if(restoreSkipped&&!restoreSkipped())status('Could not restore the skipped contact. Reload before retrying.');
return false;}
if(u.restoreBusiness&&!u.restoreBusiness()){
persistReview(u.id,'done');if(restoreSkipped)restoreSkipped();
status('Could not undo the Business choice. Reload before retrying.');return false;}
if(u.draftEdit)u.restoredReviewRevision=reviewRevision(u.id);
}
if(u.draftEdit&&!restoreDraft(u.draftEdit))return false;
kept.add(u.id);
status(u.draftEdit?'Tags undone.':'Review reopened.');return true;}
function draftRestorePath(u,entry){
const rebased='rebased' in u,expected=undoKey(u),current=snapshot(u.id);
if('restoring' in u){
if(current===u.restoring)return 'retry';
status('This contact’s draft changed after Undo. Reload triage before retrying.');return null;}
if(!rebased&&sameDraftEdit(current,expected))return 'local';
if(rebased&&sameDraftEdit(current,expected)||entry?.written&&sameDraftEdit(entry.written,expected))return 'written';
status('This contact’s draft changed after that action, so it was not undone.');return null;}
function restoreDraft(u){
if(unsaved.has(u.id)&&!('restoring' in u)){status('Retry the unsaved draft before undoing an earlier change.');return false;}
if(waitForReadback(u.id)||!currentDraft(u.id))return false;
const review=reviewOf(u.id);
if(review!==u.reviewAfter&&review!=='reopened'){
status('This contact’s review changed after that action, so it was not undone.');return false;}
const entry=syncState(u.id),path=draftRestorePath(u,entry);
if(!path||!persistReview(u.id,review))return false;
if(path==='local'){
if(u.before)state.drafts[u.id]=u.before;else delete state.drafts[u.id];}
else if(path==='written'){
// After read-back, Undo is a new draft against the confirmed Sheet value, not the old baseline.
const p=byId.get(u.id),after=u.after?JSON.parse(u.after):null,prev=u.before;
const beforeTags=prev?.tags??after?.base,afterTags=after?.tags??prev?.base;
const tags=beforeTags&&afterTags&&!same(beforeTags,afterTags)?beforeTags:explicit(u.id);
const beforeFaith=prev?.faith?.after??after?.faith?.before,afterFaith=after?.faith?.after??prev?.faith?.before;
const guarded=after?.faith?.onlyIfBlank===true,restoreBlank=guarded&&prev?.faith===undefined;
let faith=state.drafts[u.id]?.faith;
if(beforeFaith!==undefined&&beforeFaith!==afterFaith){
// A matching Sheet value alone does not prove that this action wrote the default.
if(beforeFaith===p.christianStatus||guarded&&!u.christianDefaultWritten)faith=undefined;
else if(prev?.faith?.onlyIfBlank)
faith=p.christianStatusBlank===true?{...prev.faith,expectedTags:p.tags}:undefined;
else if(prev?.faith?.restoreBlank)
faith=p.christianStatusNative===true?{...prev.faith,expectedTags:p.tags}:undefined;
else faith={before:p.christianStatus,after:beforeFaith,...(restoreBlank?{restoreBlank:true,expectedTags:p.tags}:{})};}
if(same(p.tags,tags)&&!faith)delete state.drafts[u.id];
else state.drafts[u.id]={base:p.tags,tags,exportedAt:null,editedAt:new Date().toISOString(),
...(faith?{faith}:{})};}
u.restoring=snapshot(u.id);
if(!persistDraft(u.id,{declined:!u.declining&&declinedDefault.has(u.id)}))return false;
if(u.reviewBefore!==review&&!restoreDraftReview(u.id,u.reviewBefore,u.previousDone))return false;
if(u.previous&&('rebased' in u||entry?.written||u.before===null&&undoKey(u.previous)!==null)){
u.previous.rebased=snapshot(u.id);
if(u.christianDefaultWritten&&u.before?.faith?.onlyIfBlank)u.previous.christianDefaultWritten=true;}
status('Undone.');return true;}
// Undo restores the previous choices unless changed in another page.
// Returns the batch entries that could not be restored.
function restoreBatch(u){const failed=[];
for(const a of [...u.actions].reverse())if(!canEdit(a.id)||!restoreDraft(a))failed.unshift(a);
return failed;}
function triageHousehold(){
const anchor=householdOffer?.id,result=tagHousehold();
if(!result){render();return;}
hold(anchor);status(result.text.trim());render();restoreAnchor();refocus(anchor,'pick');
if(result.action)showUndo(result.text.trim(),result.action);}
function undoContact(id,action,fromQueue=!inline){if(fromQueue)leave();const index=action?undo.indexOf(action):id===undefined?undo.length-1:undo.findLastIndex(u=>undoIncludes(u,id));
if(index<0)return;const u=undo[index],target=id??u.id;if(fromQueue)hold(target);
if(u.kind!=='business'&&u.kind!=='done'&&u.kind!=='batch'&&!canEdit(u.id)){if(fromQueue)restoreAnchor();return;}
if(u.kind==='draft'&&waitForReadback(u.id)){if(fromQueue)restoreAnchor();return;}
if(u.kind==='draft'&&unsaved.has(u.id)&&!('restoring' in u)){status('Retry the unsaved draft before undoing an earlier change.');if(fromQueue){current=u.id;focusContact();}return;}
undo.splice(index,1);
if(toastAction===u)hideUndo();
if(u.kind==='skip'){if(!restoreSkip(u))undo.splice(index,0,u);}
else if(u.kind==='done'){
if(!restoreDone(u))undo.splice(index,0,u);
else if(!fromQueue)status('Review reopened.');
else if(queue==='done'||queue==='businesses')queue=businessChoice(u.id).active?'businesses':'uncategorized';
else if(!held.tops.has(u.id)&&held.tops.has(u.replacedBy))held.tops.set(u.id,held.tops.get(u.replacedBy));
}
else if(u.kind==='batch'){
let groupRestored=!u.restoreGroup;
if(u.restoreGroup){try{groupRestored=u.restoreGroup();}catch{groupRestored=false;}}
if(!groupRestored){
undo.splice(index,0,u);
status('No changes undone. Undo newer group changes first, or check for changes in another page.');
}else{
const failed=restoreBatch(u);
if(failed.length)undo.splice(index,0,{...u,actions:failed,restoreGroup:null,chartCount:0});
status(u.restoreGroup&&!u.actions.length&&!u.chartCount?'Group review undone.':
(u.actions.length-failed.length+(u.chartCount??0))+
' batch choice(s) undone.'+(failed.length?' '+failed.length+' not undone. '+statusMessage:''));}}
else if(u.kind==='business'){
const before=viewOrder(businessIds()),restored=[],failed=[];
let waiting=0;
for(const change of u.changes){
if(verifying(change.id)){waiting++;failed.push(change);}
else (change.restore()?restored:failed).push(change);}
if(failed.length)undo.splice(index,0,{...u,changes:failed});
status((restored.length?restored.length+' previous business choice(s) restored. ':'')+
(failed.length>waiting?(failed.length-waiting)+' could not be undone. They may have changed in another page. ':'')+
(waiting?'Wait for the Sheet save to be confirmed before changing '+waiting+' business choice(s).':''));
const included=new Set(viewOrder(businessIds()));
finishBusiness(included.has(target)?target:restored.find(c=>included.has(c.id))?.id??target,before,restored.map(c=>c.id),true);
return;}
else if(!restoreDraft(u))undo.splice(index,0,u);
if(fromQueue){current=u.id;focusContact();}else render();}
if(!inline){
$('tag-undo').addEventListener('click',()=>undoContact());
$('tag-toast-undo').addEventListener('click',()=>toastUndo?.());
$('tag-prev').addEventListener('click',()=>{leave();advance(-1);focusContact();});
$('tag-next').addEventListener('click',()=>{leave();advance(1);focusContact();});
// Page movement only changes which contacts are shown and selected; it never saves, skips or counts anyone as reviewed.
function turn(step){const order=viewOrder(businessIds()),pages=Math.max(1,Math.ceil(order.length/PAGE)),
to=Math.min(pages-1,Math.max(0,page+step));if(to===page)return;leave();page=to;current=order[to*PAGE]===undefined?null:order[to*PAGE];
render();($('tag-page').querySelector('button')||pageFocus()).focus();}
$('tag-page-prev').addEventListener('click',()=>turn(-1));
$('tag-page-next').addEventListener('click',()=>turn(1));
$('tag-revert').addEventListener('click',()=>{if(current===null)return;
const marker=storedConflict(current)?.marker;
if(canReplaceDraft(current,marker)){delete state.drafts[current];if(persistDraft(current)){
forgetDraftUndo(current);status('Draft discarded; showing the Sheet value.');
if(marker)replaceVerification(current,marker,null);}render();}});
$('tag-keep').addEventListener('click',()=>{const d=current!==null&&canKeep(current)&&state.drafts[current];if(d){
if(!canReplaceDraft(current))return;
const p=byId.get(current);if(!tagChange(d))d.tags=p.tags;d.base=p.tags;
if(d.faith){if(p.christianStatus===d.faith.after)delete d.faith;else d.faith={before:p.christianStatus,after:d.faith.after};}
d.exportedAt=null;d.editedAt=new Date().toISOString();
if(!tagChange(d)&&!d.faith)delete state.drafts[current];
if(persistDraft(current)){forgetDraftUndo(current);status('Draft kept against the current Sheet value.');}render();}});
$('tag-unskip').addEventListener('click',()=>{const businesses=businessIds(true);if(!businesses)return;
state.skipped=state.skipped.filter(id=>businesses.has(id)||!persistSkip(id,false));if(current===null)advance(1);focusContact();});
$('tag-batch-toggle').addEventListener('click',()=>{batchMode=!batchMode;clearBatch();render();});
window.addEventListener('resize',()=>{if(batchMode)updateBatchScrollHint();});
$('tag-batch-clear').addEventListener('click',()=>{clearBatch();render();$('tag-batch-toggle').focus();});
$('tag-batch-apply').addEventListener('click',applyBatch);
$('tag-faith-backfill')?.addEventListener('click',()=>draftCatalogueChanges('backfill'));
$('tag-draft-retirements')?.addEventListener('click',()=>draftCatalogueChanges('retirement'));
for(const field of ['tag-batch-faith','tag-batch-business'])$(field)?.addEventListener('change',renderBatchActions);
$('tag-search').addEventListener('input',()=>{leave();kept.clear();clearBatch();page=0;current=null;advance(1);render();});
for(const b of $('tag-queues').querySelectorAll('button'))b.addEventListener('click',()=>{leave();kept.clear();clearBatch();page=0;queue=b.dataset.queue;
if(queue==='done'||queue==='businesses')batchMode=false;current=null;advance(1);render();});
$('friendship-tags').addEventListener('keydown',e=>{
if(e.defaultPrevented||e.repeat||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||
e.target.closest('input:not([type=checkbox]),textarea,select,[contenteditable],#tag-batch,#tag-batch-toggle,#tag-groups,#tag-keywords,[data-role="select"]'))return;
const id=e.target.closest('.tag-item')?.dataset.contactId??current;
if(id===null)return;
const key=e.key.toLowerCase(),tag=/^[1-9]$/.test(key)?[...tagChoices.values()][Number(key)-1]:undefined;
if(ownerStore?.mode()==='read-only'&&key!=='j'&&key!=='k')return;
if(key==='h'&&householdOffer?.where==='triage'&&householdPlan()?.todo.length)triageHousehold();
else if(key==='d'&&e.target.closest('.tag-item')&&!done(id)&&queue!=='businesses')doneContact(id);
else if(key==='a'&&!batchMode&&e.target.closest('.tag-item')&&!done(id)&&queue!=='businesses')acceptContactSuggestions(id);
else if(key==='j'||key==='k'){hold(id);current=id;advance(key==='j'?1:-1);focusContact();}
else if(key==='b'&&businessChoice(id).active)applyBusiness(id,[id],false);
else if(done(id))return;
else if(tag!==undefined)applyCard(id,'tag',tag);
else if(data.faithReview&&key==='c')applyCard(id,'faith',!savedFaith(id));
else if(key==='b'&&!businessChoice(id).locked)applyCard(id,'business',reviewOf(id)!=='business');
else if(key==='s'){hold(id);skipContact(id);}
else return;e.preventDefault();
});
}
function download(includeFaith,only=null,groupKey){
let groupTagging;
try{const settings=preferences.read();if(!only||groupKey)groupTagging=groupTags?.exportGroupTagging(settings,groupKey);}
catch{status('Saved business choices or chart tags could not be read. Nothing was downloaded.');return;}
const result=changes(includeFaith,only,groupTagging);
if(!result.changes.length&&!result.completedContactIds?.length&&!groupTagging){status('There are no drafts or completed reviews to download.');return;}
if(result.changes.length>5000||(result.completedContactIds?.length??0)>5000){status('Too many changes or reviews to download in one file.');return;}
if(result.changes.some(c=>waitForReadback(c.contactId)))return;
if(!transfer){try{if(result.changes.some(c=>changedElsewhere(c.contactId)||!syncEligible(c.contactId))||
result.completedContactIds?.some(id=>!syncEligible(id))){
status('A choice changed in another page. Reload before downloading.');return;}}
catch(e){status('Could not check pending choices. Nothing was downloaded.');return;}}
const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)+'\\n'],{type:'application/json'}));
const a=document.createElement('a');a.href=url;a.download='friendship-tag-changes.json';document.body.append(a);a.click();a.remove();
setTimeout(()=>URL.revokeObjectURL(url),1000);
const at=new Date().toISOString(),ids=result.changes.filter(c=>includeFaith||!state.drafts[c.contactId].faith).map(c=>c.contactId);
for(const id of ids)state.drafts[id].exportedAt=at;
const stored=ids.map(id=>persistDraft(id)).every(Boolean);render();
status('Download requested. No Sheet changes made.'+
(stored?'':' Some choices could not be saved; keep the download.'));}
$('tag-download-private')?.addEventListener('click',()=>{download(true);$('tag-sync').open=true;});
// Rebuilt dashboards may not share browser storage (for example, separate file pages), so a downloaded changes file can be
// loaded back. Existing different drafts are kept, never replaced; values this newer snapshot already shows clear as applied.
function loadChanges(text,includeFaith=false){let v=null;try{v=JSON.parse(text);}catch(e){}
if(!v||![1,2,3].includes(v.schemaVersion)||v.kind!=='friendship-tag-changes'||v.spreadsheetId!==data.spreadsheetId||v.selectedTab!==data.selectedTab||
!Array.isArray(v.changes)||v.changes.length>5000||v.completedContactIds!==undefined&&
(!Array.isArray(v.completedContactIds)||v.completedContactIds.length>5000||
!v.completedContactIds.every(id=>typeof id==='string'&&id.length>0)||
new Set(v.completedContactIds).size!==v.completedContactIds.length)||
v.groupTagging!==undefined&&(v.dataClass!==data.dataClass||!groupTags?.isGroupTagDrafts(v.groupTagging))){
status('That file is not a tag changes file for this Sheet and tab. Nothing was loaded.');return;}
const editedAt=typeof v.lastEditedAt==='string'&&Number.isFinite(Date.parse(v.lastEditedAt))?v.lastEditedAt:null;
let loaded=0,kept=0,ignored=0,applied=0,failed=0,completed=0;
const preserved=new Set();
for(const c of v.changes){
const faith=includeFaith&&v.schemaVersion!==1?readFaith(c?.christianStatus,v.schemaVersion===2?legacyStatus:booleanStatus):null;
const changed=faith&&faith.before!==faith.after;
if(!c||typeof c.contactId!=='string'||!byId.has(c.contactId)||!validTags(c.before)||!validTags(c.after)||
c.christianStatus!==undefined&&!faith||same(c.before,c.after)&&!changed){ignored++;continue;}
const id=c.contactId,d=state.drafts[id];
const loadedDraft={base:c.before,tags:c.after,exportedAt:new Date().toISOString(),editedAt,
...(changed?{faith}:{})};
if(d){if(!same(d.base,c.before)||!same(d.tags,c.after)||d.faith?.before!==loadedDraft.faith?.before||
d.faith?.after!==loadedDraft.faith?.after){kept++;preserved.add(id);}continue;}
if(verifying(id)){kept++;preserved.add(id);continue;}
const p=byId.get(id);
if(matchesAfter(p,loadedDraft)&&editedAt!==null&&retrieved>Date.parse(editedAt)){applied++;continue;}
state.drafts[id]=loadedDraft;
if(persistDraft(id))loaded++;else{failed++;preserved.add(id);}}
for(const id of v.completedContactIds??[])if(byId.has(id)&&reviewOf(id)===null&&!preserved.has(id)){
if(persistReview(id,'done'))completed++;else failed++;}
let groupResult='';
if(v.groupTagging){try{groupResult=groupTags.importGroupTagging(v.groupTagging);}
catch{groupResult='; could not save the chart tags or remembered groups';}}
if(current!==null&&!matches(byId.get(current),businessIds())){current=null;advance(1);}
render();status('Restored '+loaded+(loaded===1?' change':' changes')+(completed?'; '+completed+(completed===1?' review':' reviews')+' restored':'')+
(applied?'; '+applied+' already in the Sheet':'')+
(kept?'; kept '+kept+' different existing draft(s)':'')+(ignored?'; ignored '+ignored+' unknown or invalid row(s)':'')+
(failed?'; could not save '+failed+' draft(s); check storage or reload triage if another page has saved changes':'')+groupResult+'.');}
window.heartbeatLoadFriendshipTagChanges=text=>loadChanges(text);
$('tag-import')?.addEventListener('change',()=>{const file=$('tag-import').files[0];if(!file)return;
const reader=new FileReader();reader.onload=()=>{loadChanges(String(reader.result),true);$('tag-import').value='';};
reader.onerror=()=>status('That file could not be read. Nothing was loaded.');reader.readAsText(file);});
${GROUP_TAG_SCRIPT}
const groupTags=initGroupTags();
if(!inline&&proposals.size){$('tag-queue-proposals').hidden=false;const businesses=businessIds();
if(people.some(p=>inQueue(p,'proposals',businesses)))queue='proposals';}
if(data.staleProposals)status(data.staleProposals+' proposal(s) were not offered because those contacts'+String.fromCharCode(39)+' Sheet tags changed since they were prepared.');
${TAG_SUGGESTIONS_SCRIPT}
if(editorAvailable){${connectionTagEditorScript(helper)}}
if(!inline){advance(1);render();${quickTag}
if(groupTags){groupTags.route();window.addEventListener('hashchange',groupTags.route);}}
function refreshInlineDrafts(key){
const target=transfer?null:[DRAFT,REVIEW,SKIP,SAVED].map(prefix=>idOf(key,prefix)).find(id=>byId.has(id))??null;
if(key!==null&&(transfer?!transfer.ownsStorageKey(key):target===null))return;
try{
const heads=transfer&&new Map(transfer.all(true).map(op=>[JSON.stringify(op.target),op]));
const next=[];
for(const id of target===null?byId.keys():[target]){
// Keep failed local edits and in-flight read-back tied to their original revisions.
if(unsaved.has(id)||requests.has(id)||restoringAction(id))continue;
const op=kind=>heads.get(JSON.stringify([kind,id]));
const draftKey=keyOf(DRAFT,id);
const review=transfer?op('tag-review'):null;
const revision=transfer?review?.id??null:localStorage.getItem(keyOf(REVIEW,id));
const value=transfer?review?.value??null:parseReview(revision);
const actual=transfer?op('draft')?.id??null:localStorage.getItem(draftKey);
const previous=transfer?draftRevision(id):storedDrafts.get(draftKey)??null;
const changed=actual!==previous||revision!==reviewRevision(id);
const raw=transfer?op('draft')?.value??null:actual;
const draft=changed?tagDraft(JSON.parse(raw),!!transfer):null;
if(changed&&(raw!==null&&!draft||value!==null&&!reviewValues.includes(value)))throw new Error('Invalid saved draft or review');
const skipped=transfer?!!op('skip')?.value:localStorage.getItem(keyOf(SKIP,id))!==null;
const saved=transfer?null:confirmedSheetTags(JSON.parse(localStorage.getItem(keyOf(SAVED,id))),retrieved);
next.push({id,draftKey,actual,revision,value,changed,draft,skipped,saved});
}
const skippedIds=new Set(state.skipped);
let changedTags=false;
for(const {id,draftKey,actual,revision,value,changed,draft,skipped,saved} of next){
if(skipped)skippedIds.add(id);else skippedIds.delete(id);
const tags=saved??initialTags?.get(id);
if(tags&&!same(byId.get(id).tags,tags)){byId.get(id).tags=tags;tagRevision++;changedTags=true;}
if(saved)data.column=true;
if(!changed)continue;
changedTags=true;
if(draft)state.drafts[id]=draft;else delete state.drafts[id];
if(transfer)draftRevisions.set(id,actual);else storedDrafts.set(draftKey,actual);
if(revision===null)reviews.delete(id);else reviews.set(id,{value,revision});
forgetDraftUndo(id,true);
}
state.skipped=[...skippedIds];
if(changedTags)render();
}catch{status('Saved tag changes could not be read. Reload before editing.');}}
window.addEventListener('focus',()=>{if(initialTags)refreshInlineDrafts(null);refreshBusinesses();});
if(initialTags)document.addEventListener('heartbeat-sheet-readback',()=>refreshInlineDrafts(null));
window.addEventListener('storage',e=>{
if(inline)refreshInlineDrafts(e.key);
if(ownerStore&&syncing&&!inline&&requests.size===0&&!e.key?.startsWith('heartbeat.triageSync.')&&
  (e.key===null||[DRAFT,FAITH,REVIEW,SAVED].some(prefix=>idOf(e.key,prefix)!==null))){refreshSheetDrafts();render();}
refreshBusinesses();const id=idOf(e.key,VERIFY);if(id!==null&&storedConflict(id))render();});
document.addEventListener('heartbeat-chart-identities',refreshBusinesses);
${helper ? `document.addEventListener('heartbeat-created-contacts',refreshCreatedContacts);
if(window.heartbeatCreatedContacts?.().length)refreshCreatedContacts();` : ''}
document.addEventListener('heartbeat-sheet-merged',()=>{render();for(const listener of listeners)listener();});
})();
`;
const FRIENDSHIP_TAGS_SCRIPT = friendshipTagsScript(QUICK_TAG_SCRIPT);
const INLINE_FRIENDSHIP_TAGS_SCRIPT = friendshipTagsScript('');
// Store pages never talk to the Sheet helper, so they omit its new-contact and private status code.
const STORE_INLINE_FRIENDSHIP_TAGS_SCRIPT = friendshipTagsScript('', false);

export { FRIENDSHIP_TAGS_SCRIPT, INLINE_FRIENDSHIP_TAGS_SCRIPT, STORE_INLINE_FRIENDSHIP_TAGS_SCRIPT };
