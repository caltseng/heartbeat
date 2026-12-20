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
const notice=$('workspace-save-warning');
const summary=${sheetDraftContacts.toString()};
const resuming=window.parent!==window&&new URLSearchParams(location.search).has('resume-sheet');
let phase=$('tag-sync-banner')?.dataset.state??null,phaseMessage=$('tag-sync-message')?.textContent??'',frame=null;
let householdSaving=false,householdFailures=0;
const editor=()=>window.heartbeatTagSaving;
function render(){
  const mode=store.mode();
  if(mode==='read-only'){label.textContent='Read-only copy';retry.hidden=approve.hidden=notice.hidden=true;return;}
  const connected=mode==='connected';
  let ids=null;
  try{
    const entries=[];
    for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key!==null)entries.push([key,localStorage.getItem(key)]);}
    ids=target?summary(entries,target):new Set();
    for(const id of editor()?.unsaved()??[])ids.add(id);
  }catch{}
  const count=ids?.size??0,warning=(editor()??frame?.contentWindow?.heartbeatTagSaving)?.draftWarning(ids)??null;
  if(count&&connected&&target&&!target.storeBacked&&!window.heartbeatSheetSync&&!resuming&&!frame&&document.body.dataset.workspacePage!=='triage'){
    frame=document.createElement('iframe');frame.src='triage.html?resume-sheet';frame.hidden=true;
    frame.title='Sheet saving';document.body.append(frame);
  }
  const paused=!connected||ids===null||['absent','token','other','read-only','not-sent','unverified','reconnect'].includes(phase);
  const needsColumn=count>0&&!paused&&phase==='column-approval';
  const outstanding=count+householdFailures,pending=outstanding+' '+(outstanding===1?'change':'changes')+' not saved';
  const text=outstanding?pending:householdSaving?'Saving to Sheet':
    paused?'Saving paused':!target||target.storeBacked?'Saved in Heartbeat':'Saved to Sheet';
  const help=[
    phase==='unverified'?phaseMessage:paused&&outstanding?'Paused':!paused&&!needsColumn&&count?
      phase==='waiting-for-approval'?'Saving to Sheet':warning:null,
    householdSaving&&outstanding?'Saving household to Sheet':null,
    householdFailures?'Household save not confirmed. Check the Sheet before trying again.':null
  ].filter(Boolean).join(' ');
  if(label.textContent!==text)label.textContent=text;
  if(notice.textContent!==help)notice.textContent=help;
  notice.hidden=!help;
  retry.hidden=!(paused||editor()?.unsaved().length);
  approve.hidden=!needsColumn;
  approve.title=needsColumn?phaseMessage:'';
}
window.heartbeatSaving={
  changed:render,
  householdState:(saving,failures)=>{householdSaving=saving;householdFailures=failures;render();},
  sheetState:(kind,source,message)=>{
    if(source&&source!==frame?.contentWindow)return;
    phase=kind;phaseMessage=message??'';render();
    if(resuming)window.parent.heartbeatSaving?.sheetState(kind,window,message);
  }
};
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
