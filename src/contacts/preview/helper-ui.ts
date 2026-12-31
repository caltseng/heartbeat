import { jsonForHtml, scriptHash } from '../core/lib.ts';
import { TRIAGE_SYNC_KEY, TRIAGE_SYNC_ORIGIN, TRIAGE_SYNC_TOKEN_HEADER } from '../model/triage-sync-protocol.ts';
import { icon } from './workspace-ui.ts';
import { SHEET_MERGE_SCRIPT, SHEET_MERGE_STYLE } from './sheet-merge-ui.ts';

// Add Sheet saves and household editing only on pages served by the helper.
const SAVES_BUTTON = `<button type="button" class="ui-icon-button ui-ghost app-saves-open" aria-label="Recent saves" title="Recent saves" hidden>${icon('clock')}</button>`;
const SHEET_SAVES = `<section class="app-sheet-saves" hidden>
<p class="muted">Recent Sheet changes saved by the helper.</p>
<ul class="app-saves-list"></ul><p class="muted app-saves-status" role="status"></p></section>`;
const HOUSEHOLD = `<section class="app-household" hidden><div class="app-household-heading"><h3>Household</h3>
<button type="button" class="ui-icon-button ui-ghost app-household-edit" aria-label="Edit household" title="Edit household">${icon('edit')}</button></div>
<div class="app-household-view"></div>
<div class="app-household-review" hidden>
<h4 tabindex="-1">Review Sheet changes</h4><p class="app-household-conflict muted" role="status"></p>
<div class="app-household-current app-household-view"></div>
<ul class="app-household-moves" hidden></ul></div>
<form class="app-household-form" hidden><label>Household name<input class="ui-input" name="name" maxlength="120" required autocomplete="off"></label>
<fieldset><legend>Members</legend><div class="ui-chip-list app-household-members"></div>
<input type="search" class="ui-input app-household-search" aria-label="Add a member by name" placeholder="Add a member by name" autocomplete="off">
<div class="app-household-results"></div></fieldset>
<label>Notes<textarea class="ui-input" name="notes" maxlength="2000" rows="3" placeholder="For example, children's names"></textarea></label>
<div class="app-household-actions"><button type="submit" class="ui-button ui-primary">${icon('check')}Save</button>
<button type="button" class="ui-button ui-primary app-household-apply" hidden>${icon('check')}Apply draft</button>
<button type="button" class="ui-button app-household-cancel">Cancel</button></div></form>
<p class="app-household-status muted" role="status"></p></section>`;

export const HELPER_UI_STYLE = `textarea:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.app-sheet-status .ui-icon-button{width:28px;min-height:28px;margin:-4px -6px -4px 0}
.app-saves-list{list-style:none;margin:0;padding:0}
.app-save{display:flex;align-items:center;gap:var(--space-3);min-height:48px;padding:var(--space-2) 0;border-bottom:1px solid var(--line-soft)}
.app-save-warning{display:block;margin-top:var(--space-1)}
.app-save:last-child{border-bottom-color:transparent}.app-saves-status:empty{display:none}
.app-selection>.app-household{border-top:1px solid var(--line-soft);padding-top:var(--space-3)}
.app-household-heading{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);margin-bottom:var(--space-2)}
.app-selection .app-household-heading h3{margin:0}
.app-household-view{display:grid;gap:var(--space-1)}.app-household-view p{margin:0}
.app-household-notes{white-space:pre-wrap;color:var(--text-2);overflow-wrap:anywhere}
.app-household-review{display:grid;gap:var(--space-2);background:var(--sunken);border-radius:var(--radius-input);padding:var(--space-3);margin-bottom:var(--space-3);overflow-wrap:anywhere}
.app-household-review h4,.app-household-review p,.app-household-moves{margin:0}
.app-household-review .app-household-moves{padding-inline-start:0;list-style-position:inside}
.app-household-form{display:grid;gap:var(--space-3);padding:var(--space-3);border:1px solid var(--line);border-radius:var(--radius-input)}
.app-household-form label{display:grid;gap:var(--space-1);font-weight:600}
.app-household-form fieldset{display:grid;gap:var(--space-2);margin:0;padding:0;border:0;min-width:0}
.app-household-form legend{font-weight:600;padding:0;margin-bottom:var(--space-1)}
.app-household-members .ui-chip{padding-right:2px}.app-household-members .ui-chip>span{overflow-wrap:anywhere}
.app-household-members .ui-icon-button{width:24px;min-height:24px}
.app-household-results .ui-row{min-height:40px}
.app-household-actions{display:flex;gap:var(--space-2);flex-wrap:wrap}
.app-household-status{margin:var(--space-2) 0 0}.app-household-status:empty{display:none}
.app-contact-add-wrap{display:grid;gap:var(--space-2);margin-top:var(--space-2)}.app-contact-add{justify-self:start}
.app-contact-form{display:grid;gap:var(--space-3);padding:var(--space-3);border:1px solid var(--line);border-radius:var(--radius-input)}
.app-contact-form label{display:grid;gap:var(--space-1);font-weight:600}.app-contact-form input{width:100%;min-width:0}
.app-contact-actions{display:flex;gap:var(--space-2);flex-wrap:wrap}
.app-contact-status{margin:var(--space-2) 0 0}.app-contact-status:empty{display:none}
@media(max-width:899px){
.app-sheet-status .ui-icon-button,.app-household-members .ui-icon-button,.app-save .ui-icon-button{width:44px;min-height:44px}
.app-household-review:not([hidden]) + .app-household-form textarea{height:4.5rem}
}
${SHEET_MERGE_STYLE}`;

export const HELPER_UI_SCRIPT = `(()=>{
const ws=window.heartbeatWorkspace,sync=document.querySelector('.app-sheet-status');
if(!ws||!sync)return;
const {data,detail,people,row}=ws,$=s=>document.querySelector(s);
function el(tag,value,cls){const node=document.createElement(tag);if(value)node.textContent=value;if(cls)node.className=cls;return node;}
function reveal(node,show){node.hidden=!show;}
const syncLabel=sync.querySelector(':scope>span'),savedSheetLabel=syncLabel.textContent;
sync.insertAdjacentHTML('beforeend',${JSON.stringify(SAVES_BUTTON)});
$('#app-saves').insertAdjacentHTML('beforeend',${JSON.stringify(SHEET_SAVES)});
detail.querySelector('.app-platforms').insertAdjacentHTML('beforebegin',${JSON.stringify(HOUSEHOLD)});
// Pages opened from the helper's own address save through it. A paired browser sends its cookie; a saved key still works.
const onHelper=!!data.sheet&&location.origin===${JSON.stringify(TRIAGE_SYNC_ORIGIN)};
let helperReady=false;
const contactAreas=new Map();
async function helperCall(path,body){
 const key=localStorage.getItem(${JSON.stringify(TRIAGE_SYNC_KEY)}),headers={};
 if(key)headers[${JSON.stringify(TRIAGE_SYNC_TOKEN_HEADER)}]=key;
 if(body!==undefined)headers['content-type']='application/json';
 const response=await fetch(path,{method:body===undefined?'GET':'POST',headers,credentials:'same-origin',cache:'no-store',
  body:body===undefined?undefined:JSON.stringify(body)});
 const value=await response.json().catch(()=>null);
 if(!response.ok)throw Object.assign(new Error(value?.message||'The Sheet helper could not do this. Try again in a moment.'),
  {code:value?.error});
 return value;
}
if(onHelper){
 let created=[];
 try{const served=JSON.parse(document.getElementById('heartbeat-created-contacts')?.textContent??'[]');
  if(Array.isArray(served))created=served.filter(row=>row&&typeof row.id==='string'&&typeof row.name==='string'&&Array.isArray(row.tags));}
 catch(error){syncLabel.textContent='Could not show recently added contacts.';}
 const publish=()=>document.dispatchEvent(new Event('heartbeat-created-contacts'));
 window.heartbeatCreatedContacts=()=>created;
 window.heartbeatCreateContact=async(candidate,tag,requestId,christianStatus)=>{
  const {name,email,phone}=candidate;
  let result;
  try{result=await helperCall('/v1/contacts/create',{kind:'contact-create',spreadsheetId:data.sheet.id,
   selectedTab:data.sheet.tab,name,email,phone,tag,requestId,candidateKey:candidate.key,connection:candidate.connection,
   ...(typeof christianStatus==='boolean'?{christianStatus}:{})});}
  catch(error){if(error.code==='invalid_contact')return {state:'conflict',message:error.message};throw error;}
  if(result.state==='saved'&&result.contact){
   created=[...created.filter(row=>row.id!==result.contact.id),{...result.contact,
    candidateKey:candidate.key,connection:candidate.connection}];
   publish();
  }
  return result;
 };
 document.addEventListener('heartbeat-contact-removed',event=>{
  created=created.filter(row=>row.id!==event.detail);publish();
 });
 document.dispatchEvent(new Event('heartbeat-created-contacts'));
}
if(window.heartbeatSaving)window.heartbeatSaving.checkHouseholds=async()=>{
 const current=await helperCall('/v1/households/check',{spreadsheetId:data.sheet.id,selectedTab:data.sheet.tab});
 if(current?.checked!==true)throw Error('Heartbeat could not check households in the Sheet. Try again.');
};
const ago=at=>{const seconds=Math.max(0,Math.floor((Date.now()-Date.parse(at))/1000));
 return !Number.isFinite(seconds)?'':seconds<60?'just now':seconds<3600?Math.floor(seconds/60)+' min ago':
 seconds<86400?Math.floor(seconds/3600)+' hr ago':Math.floor(seconds/86400)+' days ago';};
const savesOpen=$('.app-saves-open');
${SHEET_MERGE_SCRIPT}
async function sheetStatus(refreshHousehold=true){
 if(!onHelper)return;
 let state=null;
 try{state=await helperCall('/v1/status');}catch{}
 helperReady=state?.kind==='heartbeat-triage-sync'&&state.spreadsheetId===data.sheet.id&&state.selectedTab===data.sheet.tab;
 showSheetMerges(helperReady?state:null);
 if(savesOpen)reveal(savesOpen,helperReady);
 for(const [area,person] of contactAreas)if(area.isConnected&&!area.hidden)contactAdd(area,person);
 if(refreshHousehold){const shown=ws.selection();if(shown&&!shown.members)void drawHousehold(shown);}
 if(sync.hasAttribute('data-save-status')||$('[data-tag-sheet-mode]')||savingHousehold||householdFailed)return;
 syncLabel.textContent=!helperReady?savedSheetLabel:state.syncedAt?'Sheet synced · '+ago(state.syncedAt):'Sheet helper connected';
}
function legacyHouseholdStatus(){
 if(!window.heartbeatSaving&&!$('[data-tag-sheet-mode]'))syncLabel.textContent=savingHousehold?'Saving to Sheet…':
  householdFailed?'Household save not confirmed':savedSheetLabel;
}
const savesDialog=$('#app-saves'),sheetSaves=savesDialog.querySelector('.app-sheet-saves'),
savesList=sheetSaves.querySelector('.app-saves-list'),savesStatus=sheetSaves.querySelector('.app-saves-status');
async function drawSaves(){
 let saves,message;
 try{({saves,message}=await helperCall('/v1/saves'));}
 catch(error){savesList.replaceChildren();savesStatus.textContent=error.message;return;}
 if(saves.some(save=>save.message&&save.message===savesStatus.textContent&&
  (save.state==='undo-failed'||save.state==='undo-pending')))savesStatus.textContent='';
 if(message)savesStatus.textContent=message;
 savesList.replaceChildren(...saves.map(save=>{
  const item=el('li','','app-save'),copy=el('span','','ui-row-copy');
  const title=el('strong',save.summary,'ui-ellipsis');title.title=save.summary;
  const unconfirmed=save.state==='undo-failed'||save.state==='undo-pending';
  copy.append(title,el('small',(save.state==='undone'?'Undone':unconfirmed?'Undo not confirmed':'Saved')+' · '+ago(save.at)));
  if(unconfirmed&&save.message)copy.append(el('span',save.message,'app-save-warning'));
  item.append(copy);
  if(save.undoable){
   const undo=el('button','','ui-icon-button ui-ghost');undo.type='button';
   undo.setAttribute('aria-label','Undo: '+save.summary);undo.title='Undo';undo.innerHTML=${JSON.stringify(icon('undo'))};
   undo.onclick=async()=>{
    undo.disabled=true;savesStatus.textContent='Undoing…';
    try{
     const result=await helperCall('/v1/saves/undo',{id:save.id});
     if(result.aliasRevision)showSheetMerges(result);
     if(result.removedContactId)document.dispatchEvent(new CustomEvent('heartbeat-contact-removed',{detail:result.removedContactId}));
     if(result.state==='saved')await notifySheetUndo(result);
     savesStatus.textContent=result.state==='saved'?(save.kind==='tags'||save.kind==='contact'?'Undone in your Sheet. Reload this page to see it.':'Undone in your Sheet.'):result.message;
     if(result.restoredTags?.contacts.some(({current})=>current&&!Array.isArray(current.tags)))
      savesStatus.textContent+=' Some tags could not be read from the Sheet.';
    }catch(error){savesStatus.textContent=error.message;}
    await drawSaves();void sheetStatus();
   };
   item.append(undo);
  }
  return item;
 }));
 if(!saves.length&&!savesStatus.textContent)savesStatus.textContent='Nothing saved yet.';
}
if(savesOpen)savesOpen.onclick=()=>window.heartbeatOpenRecentSaves(savesOpen);
savesDialog.addEventListener('heartbeat-recent-saves-open',()=>{
 sheetSaves.hidden=!helperReady;
 if(!helperReady)return;
 savesStatus.textContent='';savesList.replaceChildren();
 void drawSaves().then(()=>sheetStatus(false));
});
const household=detail.querySelector('.app-household'),householdView=household.querySelector('.app-household-view');
const householdForm=household.querySelector('.app-household-form'),householdStatus=household.querySelector('.app-household-status');
const householdEdit=household.querySelector('.app-household-edit'),memberList=household.querySelector('.app-household-members');
const memberSearch=household.querySelector('.app-household-search'),memberResults=household.querySelector('.app-household-results');
const peopleById=new Map(people.filter(person=>person.taggable).map(person=>[person.id,person]));
let shownHousehold=null,householdFor=null,householdRead=0,draftMembers=[],householdFormId=null,savingHousehold=false,householdFailed=false;
let householdConflict=null;
const householdCancel=household.querySelector('.app-household-cancel');
const householdSave=householdForm.querySelector('[type=submit]'),householdApply=household.querySelector('.app-household-apply');
const householdReview=household.querySelector('.app-household-review'),householdCurrent=household.querySelector('.app-household-current');
const householdMoves=household.querySelector('.app-household-moves'),householdConflictMessage=household.querySelector('.app-household-conflict');
const memberName=id=>peopleById.get(id)?.name??'Someone not on this page';
function householdText(value){
 if(!value)return [el('p','No household yet.','muted')];
 const rows=[el('strong',value.name),el('small',value.members.map(memberName).join(', ')||'No members')];
 if(value.notes){const notes=el('p',value.notes,'app-household-notes');rows.push(notes);}
 return rows;
}
function renderHousehold(){
 householdView.replaceChildren(...householdText(shownHousehold));
 const label=shownHousehold?'Edit household':'Add household';
 householdEdit.setAttribute('aria-label',label);householdEdit.title=label;
}
function closeHouseholdForm(){
 householdFormId=null;householdConflict=null;householdReview.hidden=householdApply.hidden=householdForm.hidden=true;
 householdSave.hidden=false;householdView.hidden=false;householdEdit.hidden=false;
}
async function drawHousehold(person){
 const show=onHelper&&helperReady&&!!person?.taggable&&!person.members;
 reveal(household,show);
 if(show&&householdFor===person.id&&householdFormId)return;
 const read=++householdRead;
 householdFor=show?person.id:null;shownHousehold=null;
 closeHouseholdForm();householdEdit.hidden=true;householdStatus.textContent='';
 if(!show)return;
 householdView.replaceChildren(el('p','Reading your Sheet…','muted'));
 try{
  const result=await helperCall('/v1/households?contact='+encodeURIComponent(person.id));
  if(householdRead!==read)return;
  if(result.households.length>1){
   householdView.replaceChildren(...result.households.map(value=>{
    const group=el('div');group.append(...householdText(value));return group;
   }));
   return;
  }
  shownHousehold=result.households[0]??null;renderHousehold();householdEdit.hidden=false;
 }catch(error){if(householdRead===read)householdView.replaceChildren(el('p',error.message,'muted'));}
}
function drawMembers(){
 memberList.replaceChildren(...draftMembers.map(id=>{
  const chip=el('span','','ui-chip');chip.append(el('span',memberName(id)));
  const remove=el('button','','ui-icon-button ui-ghost');remove.type='button';remove.innerHTML=${JSON.stringify(icon('x'))};
  remove.setAttribute('aria-label','Remove '+memberName(id));remove.title='Remove';
  remove.onclick=()=>{draftMembers=draftMembers.filter(member=>member!==id);drawMembers();memberSearch.focus();};
  chip.append(remove);return chip;
 }));
 if(!draftMembers.length)memberList.append(el('small','No members yet.'));
 drawMemberResults();
}
function drawMemberResults(){
 const value=memberSearch.value.trim().toLocaleLowerCase();
 const matches=value?[...peopleById.values()].filter(person=>!draftMembers.includes(person.id)&&
  person.name.toLocaleLowerCase().includes(value)).slice(0,6):[];
 memberResults.replaceChildren(...matches.map(person=>{const button=row(person);button.onclick=()=>{
  draftMembers=[...draftMembers,person.id];memberSearch.value='';drawMembers();memberSearch.focus();};return button;}));
 if(value&&!matches.length)memberResults.append(el('small','No matching people.'));
}
memberSearch.addEventListener('input',drawMemberResults);
householdEdit.onclick=()=>{
 const person=peopleById.get(householdFor);if(!person||householdEdit.hidden)return;
 householdFormId=crypto.randomUUID();
 householdForm.elements.name.value=shownHousehold?.name??'';householdForm.elements.notes.value=shownHousehold?.notes??'';
 draftMembers=shownHousehold?[...shownHousehold.members]:[person.id];memberSearch.value='';drawMembers();
 householdForm.hidden=false;householdView.hidden=true;householdEdit.hidden=true;householdStatus.textContent='';
 householdForm.elements.name.focus();
};
householdCancel.onclick=()=>{
 const conflicted=householdConflict,person=peopleById.get(householdFor);
 closeHouseholdForm();
 if(conflicted)void drawHousehold(person).then(()=>{if(householdFor===person?.id&&!householdFormId)householdEdit.focus();});
 else householdEdit.focus();
};
householdForm.onsubmit=event=>{
 event.preventDefault();
 void saveHouseholdDraft(false);
};
householdApply.onclick=()=>{if(householdForm.reportValidity())void saveHouseholdDraft(true);};
async function saveHouseholdDraft(applying){
 const formId=householdFormId;
 if(savingHousehold||!formId)return;
 if(applying?householdApply.hidden:householdSave.hidden||householdConflict)return;
 const baseline=applying?householdConflict.household:shownHousehold;
 const person=householdFor;
 let confirmed=false,notWritten=false;
 savingHousehold=householdSave.disabled=householdApply.disabled=householdCancel.disabled=true;
 householdStatus.textContent='Saving to your Sheet…';legacyHouseholdStatus();
 try{
  const moves=applying?householdConflict.moves.filter(move=>draftMembers.includes(move.contactId)):[];
  const body={kind:'household-edit',householdId:baseline?.id??null,
   name:householdForm.elements.name.value,notes:householdForm.elements.notes.value,members:draftMembers,
   ...(baseline?{before:{name:baseline.name,notes:baseline.notes,members:baseline.members}}:{}),
   ...(moves.length?{reviewedMoves:moves}:{})};
  const draft={creationId:formId,openingContact:person,edit:body};
  const save=window.heartbeatSaving?.saveHousehold;
  let result;
  if(save){
   const ready=await helperCall('/v1/households/check');
   if(typeof ready?.generation!=='string'||ready.spreadsheetId!==data.sheet.id||ready.selectedTab!==data.sheet.tab)
    throw Error('Heartbeat could not connect to this Sheet. No household edit was sent.');
   result=await save(()=>helperCall('/v1/households/commit',{generation:ready.generation,...draft}));
  }else result=await helperCall('/v1/households',body.householdId===null?draft:body);
  confirmed=result.state==='saved';
  notWritten=result.state==='conflict'&&result.notWritten===true;
  if(householdFormId!==formId)return;
  householdStatus.textContent=confirmed?'Saved to the Sheet.':result.message;
  if(result.state==='conflict'&&Object.hasOwn(result,'household')){
   const moves=result.moves??[];
   // A blocking conflict may skip move comparison; keep the prior evidence for the next Apply.
   householdConflict={household:result.household,moves:result.moves??householdConflict?.moves??[]};
   householdConflictMessage.textContent=result.message+' Your draft is still below.';
   householdCurrent.replaceChildren(el('small','In your Sheet'),...(result.household?householdText(result.household):[]));
   householdCurrent.hidden=!result.household;
   householdMoves.replaceChildren(...moves.map(move=>
    el('li','Move '+memberName(move.contactId)+' from '+(move.householdName||'an unnamed household'))),
    ...(result.unassigned??[]).map(id=>el('li',memberName(id)+' no longer belongs to another household.')));
   householdMoves.hidden=!householdMoves.childElementCount;
   householdReview.hidden=false;householdSave.hidden=true;
   householdApply.hidden=!result.household&&body.householdId!==null;
   householdStatus.textContent='';
   householdReview.querySelector('h4').focus();
  }else if(result.state==='conflict'&&!notWritten){
   householdApply.hidden=householdSave.hidden=true;
   householdCancel.disabled=false;householdCancel.focus();
  }
  if(confirmed){
   shownHousehold=result.household?.members.includes(person)?result.household:null;
   renderHousehold();closeHouseholdForm();householdEdit.focus();
  }
 }catch(error){if(householdFormId===formId)householdStatus.textContent=error.message;}
 finally{
  savingHousehold=householdSave.disabled=householdApply.disabled=householdCancel.disabled=false;
  householdFailed=!confirmed&&!notWritten;legacyHouseholdStatus();
  if(confirmed)void sheetStatus(householdFor!==person);
 }
}
function redrawContact(area,person){
 return contactAreas.get(area)===person&&area.getClientRects().length&&window.heartbeatDrawContactInfo?.(area,person.key);
}
// People with no saved email or phone can add one here; it goes to the Sheet through the helper, is read back and can be undone.
function contactAdd(area,person){
 contactAreas.set(area,person);
 const old=area.querySelector('.app-contact-add-wrap'),ok=onHelper&&helperReady&&person?.taggable&&
  !person.contact?.methods.some(method=>method.type==='email'||method.type==='phone');
 // Status refreshes (window focus, read-back) keep an open form or a running save for the same person.
 if(ok&&old?.dataset.key===person.key)return;
 old?.remove();
 if(!ok)return;
 const wrap=el('div','','app-contact-add-wrap'),add=el('button','Add','ui-button app-contact-add');wrap.dataset.key=person.key;add.type='button';
 add.setAttribute('aria-label','Add contact info for '+person.name);
 const form=el('form','','app-contact-form');form.hidden=true;form.noValidate=true;
 const field=(label,name,type,auto)=>{const wrapper=el('label',label),input=el('input');input.className='ui-input';input.name=name;input.type=type;
  input.autocomplete=auto;input.maxLength=254;wrapper.append(input);return wrapper;};
 const save=el('button','Save','ui-button ui-primary'),cancel=el('button','Cancel','ui-button'),buttons=el('div','','app-contact-actions');
 save.type='submit';cancel.type='button';buttons.append(save,cancel);
 form.append(field('Email','email','email','off'),field('Phone','phone','tel','off'),buttons);
 const status=el('p','','app-contact-status muted');status.setAttribute('role','status');
 add.onclick=()=>{form.hidden=false;add.hidden=true;status.textContent='';form.elements.email.focus();};
 cancel.onclick=()=>{form.hidden=true;add.hidden=false;form.reset();status.textContent='';add.focus();};
 form.onsubmit=async event=>{
  event.preventDefault();
  if(save.disabled)return;
  const email=form.elements.email.value.trim(),phone=form.elements.phone.value.trim();
  if(!email&&!phone){status.textContent='Enter an email or a phone number.';form.elements.email.focus();return;}
  const prior=person.contact,list=type=>(prior?.methods??[]).filter(method=>method.type===type).map(method=>method.value);
  const startedWithFocus=wrap.contains(document.activeElement);
  save.disabled=cancel.disabled=true;status.textContent='Saving to your Sheet…';
  try{
   const result=await helperCall('/v1/contact-methods',{kind:'contact-method-add',contactId:person.id,
    spreadsheetId:data.sheet.id,selectedTab:data.sheet.tab,selectedGridId:data.sheet.gridId,
    ...(email?{email}:{}),...(phone?{phone}:{}),before:{emails:list('email'),phones:list('phone')}});
   if(!result.contact||(result.state!=='saved'&&result.state!=='conflict')){
    status.textContent=result.message;save.disabled=cancel.disabled=false;return;
   }
   // Read-back lists from the Sheet; phone targets keep digits and a leading +.
   const tel=v=>{const t=(v.trim()[0]==='+'?'+':'')+v.replace(/\\D/g,'');return t.length-(t[0]==='+')<3?null:t;};
   person.contact=window.heartbeatContactInfo.unpack([[...result.contact.emails.map(v=>[0,v,v.trim()]),
    ...result.contact.phones.map(v=>[1,v,tel(v)])],prior?.postal??[]]);
   const restoreFocus=wrap.contains(document.activeElement)||
    (startedWithFocus&&wrap.isConnected&&document.activeElement===document.body);
   if(redrawContact(area,person)){
    if(result.state==='saved'&&result.saveId)contactSaved(area,person,prior,result.saveId,result.message);
    else{
     area.append(status);status.textContent=result.message;
     if(restoreFocus){status.tabIndex=-1;status.focus();}
    }
   }
  }catch(error){
   status.textContent=error.code==='wrong_target'?'The helper is connected to a different Sheet or tab. Open an updated page before adding contact info.':error.message;
   save.disabled=cancel.disabled=false;
  }
 };
 wrap.append(add,form,status);area.append(wrap);
}
function contactSaved(area,person,prior,saveId,message){
 const note=el('p','','app-contact-status muted'),undo=el('button','Undo','ui-button app-contact-undo');
 note.setAttribute('role','status');note.append(el('span',message));undo.type='button';
 undo.setAttribute('aria-label','Undo adding contact info for '+person.name);
 undo.onclick=async()=>{
  undo.disabled=true;
  try{
   const result=await helperCall('/v1/saves/undo',{id:saveId});
   if(result.state!=='saved'){note.firstChild.textContent=result.message;undo.disabled=false;return;}
   person.contact=prior;
   if(redrawContact(area,person))area.querySelector('.app-contact-status')?.replaceChildren('Undone in your Sheet.');
   await notifySheetUndo(result);
  }catch(error){note.firstChild.textContent=error.message;undo.disabled=false;}
 };
 note.append(' ',undo);area.append(note);
}
async function notifySheetUndo(result){
 const pending=[];
 document.dispatchEvent(new CustomEvent('heartbeat-sheet-undo',{detail:{
  restoredTags:result.restoredTags,waitUntil:work=>pending.push(work)
 }}));
 try{await Promise.all(pending);}
 catch{throw new Error('Undone in your Sheet, but the confirmed status could not be updated on this page.');}
}
document.addEventListener('heartbeat-contact-drawn',event=>contactAdd(event.detail.area,event.detail.person));
document.addEventListener('heartbeat-selection',event=>void drawHousehold(event.detail));
document.addEventListener('heartbeat-sheet-undo',()=>{householdFor=null;{const shown=ws.selection();if(shown&&!shown.members)void drawHousehold(shown);}});
document.addEventListener('heartbeat-sheet-readback',()=>void sheetStatus());
void sheetStatus();window.addEventListener('focus',()=>void sheetStatus());
})();`;

// Adds the helper-only controls to a workspace page, allowing exactly their script and style in its own policy.
export interface FaithData {
  spreadsheetId: string; selectedTab: string; column: boolean;
  // Contact ID → [Christian, a native checkbox value, blank].
  contacts: Record<string, [boolean, boolean, boolean]>;
}

// Christian status is private triage data. Built Connections and People pages never carry it; only the paired helper adds it
// to the inline tag editor it serves, so those panels can show the same toggle as Tag.
export function withFaithData(html: string, faith: FaithData | null): string {
  const marker = '<script id="friendship-tag-data"';
  const at = html.indexOf(marker);
  if (!faith || at < 0 || !html.includes('id="connection-tag-editor"') || html.includes('id="friendship-tag-faith"')) return html;
  return `${html.slice(0, at)}<script id="friendship-tag-faith" type="application/json">${jsonForHtml(faith)}</script>${html.slice(at)}`;
}

// Rows the helper created this run reach every page it serves, so a new contact shows without a rebuild.
export function withCreatedContacts(html: string, rows: readonly unknown[]): string {
  const at = html.lastIndexOf('</body>');
  if (!rows.length || at < 0) return html;
  return `${html.slice(0, at)}<script id="heartbeat-created-contacts" type="application/json">${jsonForHtml(rows)}</script>${html.slice(at)}`;
}

export function withHelperUI(html: string): string {
  const policy = /<meta http-equiv="Content-Security-Policy" content="[^"]*; script-src [^"]*; style-src [^"]*">/.exec(html)?.[0];
  const end = html.lastIndexOf('</body>');
  if (!policy || end < 0 || !html.includes('<script id="workspace-data"') || !html.includes('</head>')) return html;
  const allowed = policy.replace('; script-src ', `; script-src ${scriptHash(HELPER_UI_SCRIPT)} `)
    .replace('; style-src ', `; style-src ${scriptHash(HELPER_UI_STYLE)} `);
  const page = `${html.slice(0, end)}<script>${HELPER_UI_SCRIPT}</script>${html.slice(end)}`;
  return page.replace(policy, () => allowed).replace('</head>', () => `<style>${HELPER_UI_STYLE}</style></head>`);
}
