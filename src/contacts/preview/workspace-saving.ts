import { TRIAGE_SYNC_KEY } from '../model/triage-sync-protocol.ts';

function sheetDraftContacts(entries: Iterable<[string, string | null]>, target: { id: string; tab: string }): Set<string> {
  const contacts = new Set<string>();
  for (const [key, value] of entries) {
    const colon = key.indexOf(':');
    const prefix = key.slice(0, colon);
    if (!['heartbeat.friendshipTagDraft.v1', 'heartbeat.friendshipStatusDraft.v1',
      'heartbeat.friendshipTagSheetPending.v1'].includes(prefix)) continue;
    let scope: unknown;
    try { scope = JSON.parse(key.slice(colon + 1)); } catch { continue; }
    if (!Array.isArray(scope) || scope.length !== 3 || scope[0] !== target.id || scope[1] !== target.tab ||
      typeof scope[2] !== 'string' || value === null) continue;
    if (prefix === 'heartbeat.friendshipStatusDraft.v1') {
      // Unchecking a default can leave a preference record with no change to send.
      try { const entry = JSON.parse(value); if (entry?.declined === true && !entry.faith) continue; } catch { /* Keep unreadable drafts visible. */ }
    }
    contacts.add(scope[2]);
  }
  return contacts;
}

// Reuse Tag's draft bridge on pages without an editor. The same-origin frame holds no separate data or write authority.
const WORKSPACE_SAVING_SCRIPT = `(()=>{
const store=window.heartbeatEditStore,target=JSON.parse(document.getElementById('workspace-data').textContent).sheet;
if(!store)return;
const $=id=>document.getElementById(id),label=$('workspace-save-label'),retry=$('workspace-save-retry'),approve=$('workspace-save-approve');
const notice=$('workspace-save-warning'),ack=$('workspace-save-ack');
const sheetDetails=$('tag-sheet-saving');
const summary=${sheetDraftContacts.toString()};
const householdPrefix=${JSON.stringify(TRIAGE_SYNC_KEY + '.household.')}+JSON.stringify(target&&[target.id,target.tab])+'.';
const reviewedHouseholds=householdPrefix+'reviewed';
const resuming=window.parent!==window&&new URLSearchParams(location.search).has('resume-sheet');
let phase=$('tag-sync-banner')?.dataset.state??null,phaseMessage=$('tag-sync-message')?.textContent??'',frame=null;
let activeHousehold=null,awaitingHouseholds=[],unconfirmedHouseholds=[],householdProblem='';
const editor=()=>window.heartbeatTagSaving;
function render(){
  const mode=store.mode();
  if(mode==='read-only'){label.textContent='Read-only copy';retry.hidden=approve.hidden=notice.hidden=ack.hidden=true;return;}
  const connected=mode==='connected';
  let ids=null,reviewed=false;
  try{
    const entries=[];
    for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key!==null)entries.push([key,localStorage.getItem(key)]);}
    ids=target?summary(entries,target):new Set();
    for(const id of editor()?.unsaved()??[])ids.add(id);
    const receipts=entries.filter(([key])=>key.startsWith(householdPrefix)&&key!==activeHousehold);
    awaitingHouseholds=receipts.filter(([,value])=>value==='sending').map(([key])=>key);
    unconfirmedHouseholds=receipts.filter(([,value])=>value==='pending').map(([key])=>key);
    reviewed=localStorage.getItem(reviewedHouseholds)==='1';
  }catch{}
  const count=ids?.size??0,warning=(editor()??frame?.contentWindow?.heartbeatTagSaving)?.draftWarning(ids)??null;
  if(count&&connected&&target&&!target.storeBacked&&!window.heartbeatSheetSync&&!resuming&&!frame&&document.body.dataset.workspacePage!=='triage'){
    frame=document.createElement('iframe');frame.src='triage.html?resume-sheet';frame.hidden=true;
    frame.title='Sheet saving';document.body.append(frame);
  }
  const paused=!connected||ids===null||['absent','token','other','read-only','not-sent','unverified','reconnect'].includes(phase);
  const needsColumn=count>0&&!paused&&phase==='column-approval';
  const outstanding=count+awaitingHouseholds.length+unconfirmedHouseholds.length,pending=outstanding+' '+(outstanding===1?'change':'changes')+' not saved';
  const text=outstanding?pending:activeHousehold?'Saving to Sheet':
    paused?'Saving paused':store.problem()?'Saving needs attention':
    !target||target.storeBacked?'Saved in Heartbeat':reviewed?'No changes waiting':'All changes saved';
  const help=[
    phase==='unverified'?(sheetDetails?.open?null:phaseMessage):paused&&outstanding?'Paused':!paused&&!needsColumn&&count?
      phase==='waiting-for-approval'?'Saving to Sheet':warning:null,
    activeHousehold&&outstanding?'Saving household to Sheet':null,
    awaitingHouseholds.length&&!householdProblem?'Household save not confirmed yet.':null,
    unconfirmedHouseholds.length?'Household save not confirmed. Check the Sheet before acknowledging.':null,
    householdProblem
  ].filter(Boolean).join(' ');
  if(label.textContent!==text)label.textContent=text;
  if(notice.textContent!==help)notice.textContent=help;
  notice.hidden=!help;
  retry.hidden=!(paused||editor()?.unsaved().length);
  ack.textContent=awaitingHouseholds.length?'Check status':'Acknowledge';
  ack.hidden=(!awaitingHouseholds.length&&!unconfirmedHouseholds.length)||!!activeHousehold;
  approve.hidden=!needsColumn;
  approve.title=needsColumn?phaseMessage:'';
}
const householdLock=action=>{
  if(!navigator.locks)return Promise.reject(Error('Open Heartbeat in a current browser to manage household saves.'));
  return navigator.locks.request(householdPrefix,{ifAvailable:true},lock=>{
    if(!lock)throw Error('A household save is still in progress in another tab.');
    return action();
  });
};
window.heartbeatSaving={
  changed:render,
  saveHousehold:send=>householdLock(async()=>{
    render();
    if(awaitingHouseholds.length||unconfirmedHouseholds.length)
      throw Error('Check and acknowledge the previous household save before saving again.');
    const key=householdPrefix+crypto.randomUUID();
    try{localStorage.setItem(key,'sending');}
    catch{throw Error('Heartbeat could not track this household save. Nothing was sent.');}
    activeHousehold=key;householdProblem='';render();
    let result;
    try{result=await send();return result;}
    finally{
      try{
        if(result?.state==='saved'){localStorage.removeItem(key);localStorage.removeItem(reviewedHouseholds);}
        else if(result?.state==='conflict'&&result.notWritten===true){
          localStorage.setItem(reviewedHouseholds,'1');localStorage.removeItem(key);
        }
        else if(result?.state)localStorage.setItem(key,'pending');
      }catch{householdProblem='Could not update household save status.';}
      activeHousehold=null;render();
    }
  }),
  sheetState:(kind,source,message)=>{
    if(source&&source!==frame?.contentWindow)return;
    phase=kind;phaseMessage=message??'';render();
    if(resuming)window.parent.heartbeatSaving?.sheetState(kind,window,message);
  }
};
ack.addEventListener('click',async()=>{
  ack.disabled=true;
  try{
    const waiting=awaitingHouseholds.slice(),unconfirmed=unconfirmedHouseholds.slice();
    await householdLock(async()=>{
      if(waiting.length){
        const check=window.heartbeatSaving.checkHouseholds;
        if(!check)throw Error('Restart the Heartbeat helper to check this save.');
        await check();
        for(const key of waiting)if(localStorage.getItem(key)==='sending')localStorage.setItem(key,'pending');
      }else if(unconfirmed.length){
        localStorage.setItem(reviewedHouseholds,'1');
        for(const key of unconfirmed)if(localStorage.getItem(key)==='pending')localStorage.removeItem(key);
      }
    });
    householdProblem='';
  }catch(error){householdProblem=error.message;}
  finally{ack.disabled=false;}
  render();
  if(ack.hidden){label.tabIndex=-1;label.focus();}
});
retry.addEventListener('click',async()=>{
  if(store.mode()==='migration'){document.querySelector('.edit-store-actions button')?.focus();return;}
  await store.poll();
  editor()?.retryUnsaved();
  const sync=window.heartbeatSheetSync??frame?.contentWindow?.heartbeatSheetSync;
  if(sync)await sync();
  else if(store.mode()!=='connected')document.querySelector('.edit-store-actions input,.edit-store-banner')?.scrollIntoView({block:'nearest'});
  render();
});
approve.addEventListener('click',()=>{
  (window.heartbeatApproveColumn??frame?.contentWindow?.heartbeatApproveColumn)?.();
});
window.addEventListener('heartbeat-edit-store',render);
sheetDetails?.addEventListener('toggle',render);
window.addEventListener('storage',render);
window.addEventListener('focus',render);
if(resuming&&phase)window.parent.heartbeatSaving?.sheetState(phase,window,$('tag-sync-message')?.textContent);
render();
})();`;

export { sheetDraftContacts, WORKSPACE_SAVING_SCRIPT };
