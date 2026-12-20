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
const summary=${sheetDraftContacts.toString()};
const householdPrefix=${JSON.stringify(TRIAGE_SYNC_KEY + '.household.')}+JSON.stringify(target&&[target.id,target.tab])+'.';
const resuming=window.parent!==window&&new URLSearchParams(location.search).has('resume-sheet');
let phase=$('tag-sync-banner')?.dataset.state??null,phaseMessage=$('tag-sync-message')?.textContent??'',frame=null;
let activeHousehold=null,unconfirmedHouseholds=[],householdProblem='',householdExpiry;
const editor=()=>window.heartbeatTagSaving;
function render(){
  const mode=store.mode();
  if(mode==='read-only'){label.textContent='Read-only copy';retry.hidden=approve.hidden=notice.hidden=ack.hidden=true;return;}
  const connected=mode==='connected';
  let ids=null,nextExpiry=Infinity;
  try{
    const entries=[];
    for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key!==null)entries.push([key,localStorage.getItem(key)]);}
    ids=target?summary(entries,target):new Set();
    for(const id of editor()?.unsaved()??[])ids.add(id);
    unconfirmedHouseholds=entries.filter(([key,value])=>{
      if(!key.startsWith(householdPrefix)||key===activeHousehold)return false;
      if(value==='pending')return true;
      const deadline=Number(value);
      if(!Number.isSafeInteger(deadline)||deadline<=0)return false;
      if(deadline<=Date.now())return true;
      nextExpiry=Math.min(nextExpiry,deadline);return false;
    }).map(([key])=>key);
  }catch{}
  clearTimeout(householdExpiry);
  const savingHousehold=!!activeHousehold||Number.isFinite(nextExpiry);
  if(Number.isFinite(nextExpiry))householdExpiry=setTimeout(render,Math.max(1,nextExpiry-Date.now()));
  const count=ids?.size??0,warning=(editor()??frame?.contentWindow?.heartbeatTagSaving)?.draftWarning(ids)??null;
  if(count&&connected&&target&&!target.storeBacked&&!window.heartbeatSheetSync&&!resuming&&!frame&&document.body.dataset.workspacePage!=='triage'){
    frame=document.createElement('iframe');frame.src='triage.html?resume-sheet';frame.hidden=true;
    frame.title='Sheet saving';document.body.append(frame);
  }
  const paused=!connected||ids===null||['absent','token','other','read-only','not-sent','unverified','reconnect'].includes(phase);
  const needsColumn=count>0&&!paused&&phase==='column-approval';
  const outstanding=count+unconfirmedHouseholds.length,pending=outstanding+' '+(outstanding===1?'change':'changes')+' not saved';
  const text=outstanding?pending:savingHousehold?'Saving to Sheet':
    paused?'Saving paused':!target||target.storeBacked?'Saved in Heartbeat':'Saved to Sheet';
  const help=[
    phase==='unverified'?phaseMessage:paused&&outstanding?'Paused':!paused&&!needsColumn&&count?
      phase==='waiting-for-approval'?'Saving to Sheet':warning:null,
    savingHousehold&&outstanding?'Saving household to Sheet':null,
    unconfirmedHouseholds.length?'Household save not confirmed. Check the Sheet before acknowledging.':null,
    householdProblem
  ].filter(Boolean).join(' ');
  if(label.textContent!==text)label.textContent=text;
  if(notice.textContent!==help)notice.textContent=help;
  notice.hidden=!help;
  retry.hidden=!(paused||editor()?.unsaved().length);
  ack.hidden=!unconfirmedHouseholds.length||savingHousehold;
  approve.hidden=!needsColumn;
  approve.title=needsColumn?phaseMessage:'';
}
window.heartbeatSaving={
  changed:render,
  beginHousehold:()=>{
    const key=householdPrefix+crypto.randomUUID();
    // An in-flight marker expires if its tab closes before it can report the result.
    try{localStorage.setItem(key,String(Date.now()+120000));}
    catch{throw Error('Heartbeat could not track this household save. Nothing was sent.');}
    activeHousehold=key;householdProblem='';render();
  },
  finishHousehold:confirmed=>{
    if(activeHousehold)try{
      if(confirmed)localStorage.removeItem(activeHousehold);
      else localStorage.setItem(activeHousehold,'pending');
    }catch{householdProblem=confirmed?'The Sheet confirmed your save, but this browser could not clear its warning.':
      'The household save was not confirmed. This browser could not update its warning.';}
    activeHousehold=null;render();
  },
  sheetState:(kind,source,message)=>{
    if(source&&source!==frame?.contentWindow)return;
    phase=kind;phaseMessage=message??'';render();
    if(resuming)window.parent.heartbeatSaving?.sheetState(kind,window,message);
  }
};
ack.addEventListener('click',()=>{
  try{for(const key of unconfirmedHouseholds)localStorage.removeItem(key);householdProblem='';}
  catch{householdProblem='This browser could not clear the save warnings.';}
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
window.addEventListener('storage',render);
window.addEventListener('focus',render);
if(resuming&&phase)window.parent.heartbeatSaving?.sheetState(phase,window,$('tag-sync-message')?.textContent);
render();
})();`;

export { sheetDraftContacts, WORKSPACE_SAVING_SCRIPT };
