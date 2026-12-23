import { jsonForHtml } from '../core/lib.ts';
import { dashboardChartKey } from '../model/decision-keys.ts';
import { friendshipTagData, sheetSyncBanner } from './friendship-tag-panel.ts';
import { icon } from './workspace-ui.ts';

export function connectionTagData(options: Parameters<typeof friendshipTagData>[0]) {
  const data = friendshipTagData({ ...options, includeFaith: false });
  if (!data) return '';
  const connectionContacts = options.storeBacked ? undefined :
    Object.fromEntries(options.snapshot.contacts.map(contact => [contact.sourceKey, contact.id]));
  const contacts = data.contacts.map(({ detail, search, saved, activity, photo, ...contact }) => contact);
  const triageOnlyTags = options.catalogue?.christianDefaultTags;
  return jsonForHtml({ ...data, contacts, connectionContacts,
    ...(triageOnlyTags?.length ? { triageOnlyTags } : {}) });
}

export function connectionTagEditor(sheet: boolean, storeBacked: boolean, reviewLink: string, mode: 'chart' | 'selection' | 'triage' = 'chart') {
  return `<section id="connection-tag-row" aria-labelledby="connection-tags-heading" hidden>
<div class="connection-tag-heading"><h3 id="connection-tags-heading">Tags</h3>
${sheet ? `<button type="button" id="connection-edit-tags" class="ui-icon-button" aria-label="Edit tags" title="Edit tags"
aria-expanded="false" aria-controls="connection-tag-editor" hidden>${icon('tag')}<span hidden>Add tags</span></button>` : ''}</div>
<div id="connection-tags" class="app-tags ui-chip-list"></div>
${reviewLink}<span id="connection-tag-hint" class="muted" hidden></span></section>
${sheet ? `<section id="connection-tag-editor" aria-label="Edit tags" hidden>
<label class="connection-tag-search">Find a tag
<input class="ui-input" id="connection-tag-filter" type="search" autocomplete="off"></label>
<template id="connection-tag-check">${icon('check')}</template>
<div id="connection-tag-choices" class="tag-choices" role="group" aria-label="Tag choices"></div>
<div id="connection-tag-household" class="tag-household" role="group" aria-label="Tag household too" hidden></div>
${storeBacked ? '' : `<label id="connection-tag-faith-row" class="tag-faith" hidden><input class="ui-check" type="checkbox" id="connection-tag-faith"> Christian</label>
<p id="connection-tag-faith-hint" class="muted" hidden>To mark Christian here, add the Christian column in Tag first.</p>`}
<p id="connection-tag-create-note" class="muted" hidden></p>
<div class="tag-actions">
<button type="button" id="connection-tag-done" class="ui-button ui-primary">Done</button>
<button type="button" id="connection-tag-reopen" class="ui-button" hidden>Reopen for tagging</button>
<button type="button" id="connection-tag-undo" class="ui-button" disabled>Undo</button>
</div></section>
<div id="connection-tag-saving" hidden>
<p id="connection-tag-state" class="muted" role="status"></p>
${mode === 'triage' ? '' : storeBacked ? '<a class="ui-button" href="sources.html#decision-transfer-export">Backup options</a>' :
  mode === 'selection' ? '<a class="ui-button" href="triage.html">Review changes in Tag</a>' :
  `<button type="button" id="connection-tag-download" class="ui-button" aria-describedby="connection-tag-download-privacy">Prepare Sheet changes</button>
<p id="connection-tag-download-privacy" class="muted">May include private choices.</p>`}
${storeBacked || mode !== 'chart' ? '' : `<details><summary class="ui-disclosure">Sheet helper</summary>${sheetSyncBanner()}</details>`}
</div><p id="${mode === 'triage' ? 'selection-tag-status' : 'tag-status'}" class="muted app-action-status" role="status"></p>` : ''}`;
}

// Runs inside the existing friendship tag draft controller, not a second storage or Sheet client.
export const connectionTagEditorScript = (helper: boolean) => `
const editor=$('connection-tag-editor'),editButton=$('connection-edit-tags'),search=$('connection-tag-filter'),
choiceBox=$('connection-tag-choices'),undoButton=$('connection-tag-undo'),tagList=$('connection-tags'),
hint=$('connection-tag-hint'),householdBox=$('connection-tag-household'),saving=$('connection-tag-saving'),
prepare=$('connection-tag-download'),doneButton=$('connection-tag-done'),reopenButton=$('connection-tag-reopen');
const home=document.body.dataset.workspacePage==='home';
const dashboardChartKey=${dashboardChartKey.toString()};
const contactsByKey=new Map(!inline?people.map(p=>[p.id,p.id]):data.storeBacked?
people.map(p=>[dashboardChartKey(p.id),p.id]):Object.entries(data.connectionContacts));
let selectedNode=null,selectedId=null,canTag=false,eligible=false,link=null,chartOnlyTags=[],combined=false,activeGroup=null;
let sheetKey=null,candidate=null,canCreate=false;
const attempts=new Map(),createNote=$('connection-tag-create-note');
${helper ? `// Christian status is private: the toggle appears only when the paired Sheet helper supplied it (data.faithReview).
const faithRow=$('connection-tag-faith-row'),faithBox=$('connection-tag-faith'),faithHint=$('connection-tag-faith-hint');
const createFaith=new Map();
function paintFaith(pending,completed){
// Pages without the Sheet helper's Christian row (store pages) have nothing to paint.
if(!faithRow)return;
const shown=!!data.faithReview&&(canTag||canCreate);
faithRow.hidden=!shown||!data.faithColumn;faithHint.hidden=!shown||!!data.faithColumn;
if(faithRow.hidden)return;
faithBox.checked=canCreate?(pending?pending.christian===true:createFaith.get(candidate.key)===true):savedFaith(selectedId)===true;
faithBox.disabled=completed||!!pending?.busy||canCreate&&!!pending;
}
faithBox?.addEventListener('change',()=>{
if(canCreate){createFaith.set(candidate.key,faithBox.checked);return;}
if(!canTag||!canEdit(selectedId)||done(selectedId)||reviewOf(selectedId)==='business'){paintTags();return;}
const result=editCard(selectedId,{christian:faithBox.checked});
if(result==='saved')status(faithBox.checked?'Marked Christian.':'Not marked Christian.');
else if(result==='blocked')status('Could not change this choice. Resolve the conflict in Tag.');
render();paintTags();
});
const createdFor=(node,key,connection)=>window.heartbeatCreatedContacts?.().find(row=>
 (node&&row.candidateKey===node)||(key&&(row.candidateKey===key||row.key===key))||
 (connection&&(row.connection===connection||row.candidateKey===connection)));` : 'const paintFaith=()=>{},createdFor=()=>undefined;'}
const householdOwner=new WeakMap(),triageOnlyTags=new Set((data.triageOnlyTags??[]).map(tagKey));
const canUndo=action=>action.groupId===undefined&&(undoIncludes(action,selectedId)||householdOwner.get(action)===selectedId);
function paintTags(){
const created=createdFor(selectedNode,candidate?.key??sheetKey,candidate?.connection);
selectedId=contactsByKey.get(sheetKey)??created?.id??null;
if(!byId.has(selectedId))selectedId=null;
canTag=eligible&&selectedId!==null&&canEdit(selectedId)&&reviewOf(selectedId)!=='business';
canCreate=eligible&&selectedId===null&&!!candidate&&!!window.heartbeatCreateContact;
editButton.hidden=!canTag&&!canCreate;
editButton.setAttribute('aria-label',canCreate?'Add tags':'Edit tags');editButton.title=canCreate?'Add tags':'Edit tags';
editButton.classList.toggle('ui-icon-button',!canCreate);editButton.classList.toggle('ui-button',canCreate);
editButton.querySelector('span').hidden=!canCreate;
hint.hidden=!eligible||canTag||canCreate||selectedId===null&&link&&!link.hidden;
if(!hint.hidden)hint.textContent=selectedId!==null?'Restore this contact in Triage before editing tags.':
combined?'Separate these people before editing tags.':'Link to a saved contact before editing tags.';
if(!canTag&&!canCreate&&!editor.hidden)closeEditor();
const group=activeGroup!==null?groupTags?.chartState?.():null;
saving.hidden=group?!group.ids.size&&!group.hasRules:!canTag||editor.hidden&&!stateText(selectedId);
if(group){
$('connection-tag-state').textContent=group.message;
if(prepare)prepare.disabled=!group.exportable&&!group.hasRules;
}
window.heartbeatPaintChartTags?.();
if(!eligible||selectedId===null&&!canCreate){
 if(candidate)tagList.textContent='No tags yet';
 return;
}
const pending=candidate&&attempts.get(candidate.key);
const explicitTags=selectedId!==null?explicit(selectedId):pending?[pending.tag]:[];
const shownTags=home&&editor.hidden&&selectedId!==null?byId.get(selectedId).tags:explicitTags;
const displayedTags=reviewOf(selectedId)==='business'?[]:[...new Map([...chartOnlyTags,...shownTags].map(tag=>[tagKey(tag),tag])).values()];
const tags=resolve(displayedTags);
tagList.replaceChildren();
for(const [tag,via] of [...displayedTags.map(tag=>[tag,null]),...tags.inherited.map(({tag,via})=>[tag,via])]){
const chip=document.createElement('span');chip.className='ui-chip'+(via?' inherited':'');
chip.textContent=tag+(via?' (inherited)':'');
chip.title=via?'Inherited from '+via.join(', '):tag;
tagList.append(chip);}
if(!tagList.childElementCount)tagList.textContent=home?'No saved tags.':'No tags yet';
$('connection-tag-state').textContent=selectedId===null?'':stateText(selectedId)||'';
if(prepare)prepare.disabled=selectedId===null||needsDone(selectedId)||!state.drafts[selectedId]&&!done(selectedId);
if(editor.hidden)return;
const completed=done(selectedId),hadFocus=editor.contains(document.activeElement),reopenFocused=document.activeElement===reopenButton;
search.disabled=completed||!!pending;
doneButton.hidden=completed||!!pending;
reopenButton.hidden=!completed;
createNote.hidden=!canCreate;
createNote.textContent=pending?(pending.busy?'Adding this person to your Sheet.':pending.message):
 'Choosing a tag also adds this person to your Sheet.';
indexSuggestions(businessIds(true));
const suggested=suggestedChips(selectedId);
const mine=new Set(explicitTags.map(tagKey)),inherited=inheritedByKey(explicitTags);
const filter=tagKey(search.value),focus=choiceBox.contains(document.activeElement)?document.activeElement.dataset.tagKey:null;
choiceBox.replaceChildren();
const matching=pending?[pending.tag]:[...tagChoices.values()].filter(tag=>tagKey(tag).includes(filter));
for(const [i,tag] of matching.entries()){
const key=tagKey(tag),button=document.createElement('button');
button.type='button';button.className='ui-chip tag-choice tag-choice-check';button.dataset.tagKey=key;button.disabled=completed||!!pending?.busy;
const label=document.createElement('span');label.textContent=pending&&!pending.busy?'Retry '+tag:tag;
button.append($('connection-tag-check').content.cloneNode(true),label);
button.setAttribute('aria-label',tag);button.setAttribute('aria-pressed',String(mine.has(key)));
if(i<9)button.setAttribute('aria-keyshortcuts',String(i+1));
markInheritedChoice(button,inherited.get(key));markSuggestedChoice(button,suggested.get(key));
button.title=[label.textContent,button.title,i<9?'Shortcut: '+(i+1):''].filter(Boolean).join(' - ');
button.addEventListener('click',()=>toggleTag(tag));
choiceBox.append(button);if(key===focus)button.focus({preventScroll:true});
}
if(!matching.length)choiceBox.textContent=filter?'No matching tags.':'No tags to choose from yet.';
undoButton.disabled=selectedId===null||!undo.some(canUndo);
paintFaith(pending,completed);
if(canCreate){householdBox.hidden=true;return;}
if(completed){
householdOffer=null;householdBox.hidden=true;
if(hadFocus&&(document.activeElement!==undoButton||undoButton.disabled))reopenButton.focus({preventScroll:true});
return;}
if(reopenFocused)search.focus({preventScroll:true});
fillHouseholdOffer(householdBox,'connection',()=>{const result=tagHousehold();if(result){
if(result.action)householdOwner.set(result.action,selectedId);
status(result.text);
}paintTags();if(!householdBox.contains(document.activeElement))$('connection-tag-done').focus({preventScroll:true});},
()=>search.focus({preventScroll:true}));
}
function toggleTag(tag){
if(canCreate){if(!triageOnly(tag))void createTaggedContact(tag);
else status('Choose a different tag, or add this tag in Tag.');return;}
if(!canTag||!canEdit(selectedId)||done(selectedId)||reviewOf(selectedId)==='business')return;
const adding=!explicit(selectedId).some(value=>tagKey(value)===tagKey(tag));
if(adding&&triageOnly(tag)){
status('Add this tag in Triage to review all changes together.');return;
}
householdOffer=null;
const result=editCard(selectedId,{[adding?'add':'remove']:[tag]});
if(result==='saved'){
status((adding?'Added ':'Removed ')+tag+'.');
if(adding)offerHousehold(selectedId,tag,'connection');
}else if(result==='blocked')status('Could not edit tags. Check the tag limit or resolve the conflict in Tag.');
render();
}
${helper ? `async function createTaggedContact(tag){
const person=candidate;
const attempt=attempts.get(person.key)??{tag,requestId:crypto.randomUUID(),
 ...(data.faithReview&&data.faithColumn&&createFaith.has(person.key)?{christian:createFaith.get(person.key)}:{})};
if(attempt.busy)return;
attempt.busy=true;attempts.set(person.key,attempt);paintTags();
try{
 const result=await window.heartbeatCreateContact(person,attempt.tag,attempt.requestId,attempt.christian);
 if(result.state==='saved'&&result.contact){
  attempts.delete(person.key);createFaith.delete(person.key);
  if(candidate?.key===person.key)status(result.saveId?'Added to your Sheet. Undo in Recent saves.':result.message);
 }else if(result.state==='conflict'){
  attempts.delete(person.key);
  if(candidate?.key===person.key)status(result.message);
 }else attempt.message=result.message;
}catch(error){attempt.message=error.message;}
finally{attempt.busy=false;if(candidate?.key===person.key)paintTags();}
}` : ''}
function closeEditor(){
editor.hidden=true;editButton.setAttribute('aria-expanded','false');
if(householdOffer?.where==='connection')householdOffer=null;
}
window.heartbeatRefreshConnectionTags=paintTags;
if(groupTags?.openChart)window.heartbeatOpenTagGroup=button=>groupTags.openChart(button);
window.heartbeatConnectionHasTags=(key,node)=>{
const id=contactsByKey.get(key)??createdFor(node,key,node)?.id;
return byId.has(id)&&reviewOf(id)!=='business'&&explicit(id).length>0;
};
window.heartbeatConnectionMatchesTag=(key,node,tag)=>{
const id=contactsByKey.get(key)??createdFor(node,key,node)?.id;
return byId.has(id)&&effective(id).some(value=>tagKey(value)===tag);
};
window.heartbeatConnectionTagChoices=()=>[...tagChoices];
window.heartbeatShowConnectionTags=(node,key,taggable,linkControl,localTags=[],isCombined=false,groupId=null,links=null,memberSheetKey=null,person=null)=>{
if(node!==selectedNode||key!==sheetKey||!taggable){
closeEditor();search.value='';
if(inline)status('');else $('selection-tag-status').textContent='';}
selectedNode=node;sheetKey=key;candidate=person;eligible=taggable;link=linkControl;chartOnlyTags=localTags;combined=isCombined;
activeGroup=groupId;groupTags?.selectChart?.(groupId,links,memberSheetKey&&
  (id=>contactsByKey.get(memberSheetKey(id))));
paintTags();
};
editButton.addEventListener('click',()=>{
if(!canTag&&!canCreate)return;
if(!editor.hidden){closeEditor();paintTags();return;}
editor.hidden=false;editButton.setAttribute('aria-expanded','true');search.value='';
paintTags();(done(selectedId)?reopenButton:search).focus({preventScroll:true});
if(matchMedia('(max-width:899px)').matches&&editor.closest('#app-mobile-details[open]'))
editor.scrollIntoView({block:'nearest'});
});
search.addEventListener('input',paintTags);
editor.addEventListener('keydown',e=>{
if(e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeEditor();paintTags();editButton.focus({preventScroll:true});return;}
if(!e.repeat&&e.target!==search&&e.key.toLowerCase()==='h'){
const button=householdBox.querySelector('[data-role="household-tag"]');
if(button){e.preventDefault();button.click();return;}}
if(!e.repeat&&/^[1-9]$/.test(e.key)&&choiceBox.contains(e.target)){
const button=choiceBox.children[Number(e.key)-1];if(button){e.preventDefault();button.click();}}
});
undoButton.addEventListener('click',()=>{
const action=undo.findLast(canUndo);
if(action){status('Change undone.');undoContact(undefined,action,false);paintTags();}
if(undoButton.disabled)(done(selectedId)?reopenButton:search).focus({preventScroll:true});
});
function canChangeReview(){
try{if(!hasOtherDraft(selectedId))return true;
status('This contact has another pending change. Review both in Tag.');}
catch{status('Could not check pending choices. No reviews changed.');}
return false;
}
reopenButton.addEventListener('click',()=>{
// Use the shared pending state so every page waits for Done before offering a Sheet write.
if(!canTag||!canEdit(selectedId)||!done(selectedId)||waitForReadback(selectedId)||waitForUndo(selectedId)||
!currentDraft(selectedId)||!canChangeReview()||!reopenReview(selectedId,'pending'))return;
status('Reopened for tagging.');paintTags();search.focus({preventScroll:true});
});
doneButton.addEventListener('click',()=>{
if(canCreate){closeEditor();editButton.focus({preventScroll:true});return;}
if(!canTag||!canEdit(selectedId)||done(selectedId)||reviewOf(selectedId)==='business')return;
const finish=needsDone(selectedId);
if(finish&&(!canChangeReview()||!saveDone(selectedId))){paintTags();return;}
status(finish?'Done. Tag changes are ready to save.':'');closeEditor();editButton.focus({preventScroll:true});render();
});
prepare?.addEventListener('click',()=>{
if(activeGroup!==null){const group=groupTags?.chartState?.();if(group)download(false,group.ids,group.key);}
else if(canTag&&canChangeReview())download(false,new Set([selectedId]));
});
`;
