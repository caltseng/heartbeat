import { jsonForHtml } from '../core/lib.ts';
import { friendshipTagData, sheetSyncBanner } from './friendship-tag-panel.ts';

export function connectionTagData(options: Parameters<typeof friendshipTagData>[0]) {
  const data = friendshipTagData({ ...options, includeFaith: false });
  if (!data) return '';
  const connectionContacts = Object.fromEntries(options.snapshot.contacts.map(contact => [contact.sourceKey, contact.id]));
  const contacts = data.contacts.map(({ detail, search, saved, activity, photo, ...contact }) => contact);
  return `<script id="friendship-tag-data" type="application/json">${jsonForHtml({ ...data, contacts, connectionContacts })}</script>`;
}

export function connectionTagEditor(sheet: boolean, storeBacked: boolean, reviewLink: string) {
  return `<div id="connection-tag-row" class="connection-tag-row" role="group" aria-label="Tags" hidden>
<strong>Tags</strong><div id="connection-tags" class="connection-badges"></div>
<button type="button" id="connection-edit-tags" class="graph-icon-button" aria-label="Edit tags" title="Edit tags"
aria-expanded="false" aria-controls="connection-tag-editor" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h8l10 10-7 7L3 10z"/><circle cx="7.5" cy="8" r="1"/></svg></button>
${reviewLink}<span id="connection-tag-hint" class="muted" hidden></span></div>
<section id="connection-tag-editor" aria-label="Edit tags" hidden>
<label for="connection-tag-filter">Find a tag</label>
<input id="connection-tag-filter" type="search" autocomplete="off">
<p class="muted">Press 1–9 on a tag button to toggle a numbered tag.</p>
<div id="connection-tag-choices" class="tag-choices" role="group" aria-label="Tag choices"></div>
<div id="connection-tag-household" class="tag-household" role="group" aria-label="Tag household too" hidden></div>
<div class="tag-actions">
<button type="button" id="connection-tag-done" class="tag-button primary">Done</button>
<button type="button" id="connection-tag-undo" class="tag-button" disabled>Undo</button>
</div></section>
<div id="connection-tag-saving" hidden>
<p id="connection-tag-state" class="muted" role="status"></p>
${sheet ? storeBacked ? '<a href="triage.html#decision-transfer-export">Review and export drafts</a>' :
  '<button type="button" id="connection-tag-download" class="tag-button">Prepare Sheet changes</button>' : ''}
${sheet && !storeBacked ? `<details><summary>Sheet helper</summary>${sheetSyncBanner()}</details>` : ''}
</div><p id="tag-status" class="muted" role="status"></p>`;
}

// Runs inside the existing friendship tag draft controller, not a second storage or Sheet client.
export const CONNECTION_TAG_EDITOR = `
const editor=$('connection-tag-editor'),editButton=$('connection-edit-tags'),search=$('connection-tag-filter'),
choiceBox=$('connection-tag-choices'),undoButton=$('connection-tag-undo'),tagList=$('connection-tags'),
hint=$('connection-tag-hint'),householdBox=$('connection-tag-household'),saving=$('connection-tag-saving'),
prepare=$('connection-tag-download');
let selectedNode=null,selectedId=null,canTag=false,chartOnlyTags=[];
const householdEdits=new Map();
function paintTags(){
saving.hidden=!canTag||editor.hidden&&!stateText(selectedId);
window.heartbeatPaintChartTags?.();
if(!selectedId||!canTag)return;
const explicitTags=explicit(selectedId);
const displayedTags=[...new Map([...chartOnlyTags,...explicitTags].map(tag=>[tagKey(tag),tag])).values()];
const tags=resolve(displayedTags);
tagList.replaceChildren();
for(const [tag,via] of [...displayedTags.map(tag=>[tag,null]),...tags.inherited.map(({tag,via})=>[tag,via])]){
const chip=document.createElement('span');chip.className='connection-badge'+(via?' inherited':'');
chip.textContent=tag+(via?' (inherited)':'');
if(via)chip.title='Inherited from '+via.join(', ');
tagList.append(chip);}
if(!tagList.childElementCount)tagList.textContent='No tags yet';
$('connection-tag-state').textContent=stateText(selectedId)||'';
if(prepare)prepare.disabled=awaitingDone(selectedId);
if(editor.hidden)return;
indexSuggestions(businessIds(true));
const suggested=new Map((suggestionsFor(selectedId)??[]).map(row=>[tagKey(row.tag),row]));
const mine=new Set(explicitTags.map(tagKey)),inherited=inheritedByKey(explicitTags);
const filter=tagKey(search.value),focus=choiceBox.contains(document.activeElement)?document.activeElement.dataset.tagKey:null;
choiceBox.replaceChildren();
const matching=[...tagChoices.values()].filter(tag=>tagKey(tag).includes(filter));
for(const [i,tag] of matching.entries()){
const key=tagKey(tag),button=document.createElement('button');
button.type='button';button.className='tag-choice';button.dataset.tagKey=key;
button.textContent=i<9?(i+1)+' '+tag:tag;
button.setAttribute('aria-label',tag);button.setAttribute('aria-pressed',String(mine.has(key)));
if(i<9)button.setAttribute('aria-keyshortcuts',String(i+1));
markInheritedChoice(button,inherited.get(key));markSuggestedChoice(button,suggested.get(key));
button.addEventListener('click',()=>toggleTag(tag));
choiceBox.append(button);if(key===focus)button.focus({preventScroll:true});
}
if(!matching.length)choiceBox.textContent=filter?'No matching tags.':'No tags to choose from yet.';
undoButton.disabled=!undo.some(action=>undoIncludes(action,selectedId)||householdEdits.get(selectedId)?.actions.has(action));
fillHouseholdOffer(householdBox,'connection',()=>{const result=tagHousehold();if(result){
const edits=householdEdits.get(selectedId)??{ids:new Set(),actions:new Set()};
for(const id of result.ids)edits.ids.add(id);
if(result.action)edits.actions.add(result.action);
householdEdits.set(selectedId,edits);
status(result.text.replace('Choose Done on each to finalize.','Choose Done to finish.'));
}paintTags();if(!householdBox.contains(document.activeElement))$('connection-tag-done').focus({preventScroll:true});},
()=>search.focus({preventScroll:true}));
}
function toggleTag(tag){
if(!canTag||!canEdit(selectedId))return;
const adding=!explicit(selectedId).some(value=>tagKey(value)===tagKey(tag));
householdOffer=null;
const result=editCard(selectedId,{[adding?'add':'remove']:[tag]});
if(result==='saved'){
status((adding?'Added ':'Removed ')+tag+'.');
if(adding)offerHousehold(selectedId,tag,'connection');
}else if(result==='blocked')status('Could not edit tags. Check the tag limit or resolve the draft conflict in Triage.');
render();
}
function closeEditor(){
editor.hidden=true;editButton.setAttribute('aria-expanded','false');householdOffer=null;
}
window.heartbeatRefreshConnectionTags=paintTags;
window.heartbeatConnectionHasTags=key=>Object.hasOwn(data.connectionContacts,key)&&
reviewOf(data.connectionContacts[key])!=='business'&&explicit(data.connectionContacts[key]).length>0;
window.heartbeatShowConnectionTags=(node,key,eligible,link,localTags=[])=>{
const id=Object.hasOwn(data.connectionContacts,key)?data.connectionContacts[key]:null;
if(node!==selectedNode||id!==selectedId||!eligible){closeEditor();search.value='';status('');}
selectedNode=node;selectedId=id;chartOnlyTags=localTags;
canTag=eligible&&id!==null&&canEdit(id)&&reviewOf(id)!=='business';
editButton.hidden=!canTag;
hint.hidden=!eligible||canTag||id===null&&link&&!link.hidden;
if(!hint.hidden){
if(id!==null)hint.textContent='Restore this contact in Triage before editing tags.';
else hint.textContent='Link to a saved contact before editing tags.';
}
if(!canTag)closeEditor();
paintTags();
};
editButton.addEventListener('click',()=>{
if(!canTag)return;
if(!editor.hidden){closeEditor();paintTags();return;}
editor.hidden=false;editButton.setAttribute('aria-expanded','true');search.value='';
paintTags();search.focus({preventScroll:true});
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
const action=undo.findLast(entry=>undoIncludes(entry,selectedId)||householdEdits.get(selectedId)?.actions.has(entry));
if(action){status('Change undone.');undoContact(undefined,action);paintTags();}
if(undoButton.disabled)search.focus({preventScroll:true});
});
$('connection-tag-done').addEventListener('click',()=>{
if(!canTag||!canEdit(selectedId))return;
const ids=[selectedId,...(householdEdits.get(selectedId)?.ids??[])];
try{if(ids.some(id=>awaitingDone(id)&&hasOtherDraft(id))){
status('This contact has another draft. Review both changes in Triage before choosing Done.');return;
}}catch{status('Browser storage could not be checked. No reviews were finished.');return;}
for(const id of ids)if(awaitingDone(id)&&(!canEdit(id)||!currentDraft(id)||!saveDone(id))){paintTags();return;}
householdEdits.delete(selectedId);
status('Done. Tag changes are ready to save.');closeEditor();editButton.focus({preventScroll:true});render();
});
prepare?.addEventListener('click',()=>download(false));
`;
