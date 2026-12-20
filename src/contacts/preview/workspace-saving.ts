import { jsonForHtml } from '../core/lib.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { HELPER_WORKSPACE_MARKER, PRIVATE_DECISION_PREFIXES, SHEET_DRAFT_PREFIXES, TRIAGE_SYNC_FRAGMENT,
  TRIAGE_SYNC_KEY, TRIAGE_SYNC_MAX_BODY_BYTES, TRIAGE_SYNC_ORIGIN, TRIAGE_SYNC_TOKEN_HEADER } from '../model/triage-sync-protocol.ts';

export const workspaceSavingData = (snapshot: ContactSnapshot, linkScope: string | undefined) =>
  `<script id="workspace-saving-data" type="application/json">${jsonForHtml({
    target: snapshot.sheet ? { spreadsheetId: snapshot.sheet.spreadsheetId, selectedTab: snapshot.sheet.selectedTab } : null,
    linkScope
  })}</script>`;

export const WORKSPACE_SAVING_BANNER = `<div id="workspace-read-only" class="notice workspace-saving">
<strong>Read-only preview</strong> <a id="workspace-open" href="${TRIAGE_SYNC_ORIGIN}/triage.html" target="_blank" rel="noopener">Open in Heartbeat</a>
<button id="workspace-move" type="button" class="ui-button" hidden>Move to Heartbeat</button>
<span id="workspace-transfer-status" role="status"></span></div>`;

export const WORKSPACE_SAVING_SCRIPT = `(()=>{
const $=id=>document.getElementById(id);
const origin=${JSON.stringify(TRIAGE_SYNC_ORIGIN)},key=${JSON.stringify(TRIAGE_SYNC_KEY)},header=${JSON.stringify(TRIAGE_SYNC_TOKEN_HEADER)};
const fragment=${JSON.stringify(TRIAGE_SYNC_FRAGMENT)},limit=${TRIAGE_SYNC_MAX_BODY_BYTES};
const [chart,links,reach]=${JSON.stringify(PRIVATE_DECISION_PREFIXES)},sheetPrefixes=${JSON.stringify(SHEET_DRAFT_PREFIXES)};
const page=JSON.parse($('workspace-saving-data').textContent),target=page.target;
const marker=JSON.parse($(${JSON.stringify(HELPER_WORKSPACE_MARKER)})?.textContent||'null');
const matches=value=>!!target&&value?.spreadsheetId===target.spreadsheetId&&value?.selectedTab===target.selectedTab;
const helper=location.origin===origin&&matches(marker),banner=$('workspace-read-only'),move=$('workspace-move');
const transferStatus=$('workspace-transfer-status'),label=$('workspace-save-label'),retry=$('workspace-save-retry');
const stem=target&&JSON.stringify([target.spreadsheetId,target.selectedTab]),outbox='heartbeat.decisionOutbox.v1:'+stem+':';
const pausedKey=key+'.paused.'+stem;
const verifying='heartbeat.friendshipTagSheetPending.v1:';
const review='heartbeat.friendshipTagReview.v1:';
const bytes=value=>new TextEncoder().encode(JSON.stringify(value)).length;
const endpoint=name=>'/v1/'+name+'?'+new URLSearchParams({sheet:target.spreadsheetId,tab:target.selectedTab});
const sameValue=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
let active=new Map(),connected=false,writes=false,ready=false,failure='',sheetState='',busy=false,dirty=false,transferring=false,resumer;
const getToken=()=>localStorage.getItem(key);
if(helper){
  const match=new RegExp('(?:^#|&)'+fragment+'=([A-Za-z0-9_-]{20,})(?=&|$)').exec(location.hash);
  if(match){
    history.replaceState(null,'',location.pathname+location.search+
      (location.hash.startsWith('#quick-tag&')?'#quick-tag':''));
    try{localStorage.setItem(key,match[1]);}catch{failure='Browser storage is unavailable.';}
  }
  banner.hidden=true;
}
document.body.dataset.workspaceReadOnly=helper?'false':'true';
if(!target){
  $('workspace-open').hidden=true;
  transferStatus.textContent='This build is not connected to a Sheet.';
}
function keys(prefix){
  return Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter(k=>k?.startsWith(prefix));
}
function sheetId(k){
  const prefix=sheetPrefixes.find(p=>k.startsWith(p));
  if(!prefix||!target)return null;
  try{
    const parts=JSON.parse(k.slice(prefix.length));
    return parts.length===3&&parts[0]===target.spreadsheetId&&parts[1]===target.selectedTab&&typeof parts[2]==='string'?parts[2]:null;
  }catch{return null;}
}
function isDraft(k,value){
  if(!sheetId(k)||typeof value!=='string')return false;
  try{const d=JSON.parse(value);
    const status=v=>typeof v==='boolean'||['christian','not_christian','not_sure'].includes(v);
    return k.startsWith(sheetPrefixes[0])?Array.isArray(d?.base)&&Array.isArray(d?.tags)&&
      d.base.every(t=>typeof t==='string')&&d.tags.every(t=>typeof t==='string')&&!sameValue(d.base,d.tags):
      status(d?.faith?.before)&&status(d?.faith?.after)&&
      (d.faith.before===true||d.faith.before==='christian')!==(d.faith.after===true||d.faith.after==='christian');
  }catch{return false;}
}
function drafts(){
  return sheetPrefixes.flatMap(prefix=>keys(prefix)).flatMap(k=>{
    const value=localStorage.getItem(k);
    return isDraft(k,value)?[[k,value]]:[];
  });
}
function draftGroups(rows){
  const groups=new Map();
  for(const [key,value] of rows){
    const id=sheetId(key),group=groups.get(id)||new Map();
    if(group.has(key))throw new Error('This move has repeated drafts.');
    group.set(key,value);groups.set(id,group);
  }
  return groups;
}
const suffixFor=id=>JSON.stringify([...JSON.parse(stem),id]);
function copyDrafts(rows,reviews){
  let copied=0,conflicts=0;
  for(const [id,group] of draftGroups(rows)){
    const suffix=suffixFor(id),reviewKey=review+suffix;
    group.set(reviewKey,reviews.get(id)??null);
    const prior=new Map([...sheetPrefixes.map(prefix=>prefix+suffix),reviewKey]
      .map(key=>[key,localStorage.getItem(key)]));
    if(localStorage.getItem(verifying+suffix)!==null||
      [...prior].some(([key,old])=>old!==null&&old!==(group.get(key)??null))){
      conflicts++;continue;
    }
    const written=[];
    try{
      for(const [key,value] of group)if(value!==null&&prior.get(key)===null){
        localStorage.setItem(key,value);written.push([key,value]);
      }
    }catch(error){
      for(const [key,value] of written)if(localStorage.getItem(key)===value)localStorage.removeItem(key);
      throw error;
    }
    copied++;
  }
  return {copied,conflicts};
}
function validDecision(k){
  return k===chart||k===links||typeof k==='string'&&k.startsWith(reach)&&k.length<=512;
}
function pending(){
  return keys(outbox).flatMap(k=>{
    const value=localStorage.getItem(k);
    return value===null?[]:[{...JSON.parse(value),key:k.slice(outbox.length)}];
  });
}
function legacy(){
  const reachData=JSON.parse($('reach-out-data')?.textContent||'null');
  const ids=new Set(reachData?.candidates.flatMap(c=>[c.id,...c.members.map(m=>m.legacyPersonId)])??[]);
  const candidates=[[chart,chart],[links,page.linkScope?links+':'+page.linkScope:''],
    ...keys(reach).filter(k=>ids.has(k.slice(reach.length))).map(k=>[k,k])];
  return candidates.flatMap(([k,old])=>{
    if(!old)return [];
    const value=localStorage.getItem(old);
    if(value===null||value==='[]')return [];
    if(k!==chart)return [[k,value]];
    const edits=JSON.parse(value),business=edits?.business??[],person=edits?.person??[];
    return business.length||person.length?[[k,JSON.stringify([business,person])]]:[];
  });
}
function render(){
  if(!target)return;
  let message='',showRetry=false;
  try{
    const count=new Set(drafts().map(([k])=>sheetId(k))).size;
    const unsaved=count+' '+(count===1?'change':'changes')+' not saved';
    const local=helper?pending().length:legacy().length;
    const pause=helper&&localStorage.getItem(pausedKey);
    const suffix=local?' · '+local+' '+(local===1?'decision':'decisions')+' not saved':'';
    if(!helper){
      move.hidden=!(count||local);
      message=(count?unsaved:'Read-only preview')+suffix;
    }else{
      showRetry=!!(failure||count&&(sheetState==='paused'||!connected||!writes||pause&&sheetState!=='waiting-for-approval'));
      message=(showRetry?'Paused · ':sheetState==='waiting-for-approval'?'Waiting for approval · ':'')+
        (count?unsaved:connected&&writes?'Saved to Sheet':'Using saved Sheet')+suffix;
      if(count&&connected&&writes&&!resumer&&document.body.dataset.workspacePage!=='triage'){
        resumer=document.createElement('iframe');resumer.src='triage.html?resume-sheet';resumer.hidden=true;
        resumer.title='Resume Sheet saving';document.body.append(resumer);
      }
    }
  }catch{message='Paused · Browser storage could not be read';}
  label.textContent=message;retry.hidden=!showRetry;
  label.title=failure;
}
async function request(name,body){
  const token=getToken();
  if(!token)throw new Error('Open the link shown in the Heartbeat terminal to connect.');
  const response=await fetch(endpoint(name),{credentials:'omit',cache:'no-store',
    ...(name==='decisions'?{signal:AbortSignal.timeout(5000)}:{}),
    headers:{[header]:token,...(body===undefined?{}:{'content-type':'application/json'})},
    ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
  if(!response.ok)throw new Error(response.status===401?'Open the link shown in the Heartbeat terminal to reconnect.':
    'The private decisions could not be saved. Your drafts are still here.');
  return response.json();
}
const changed=()=>window.dispatchEvent(new StorageEvent('storage',{key:null}));
async function refresh(){
  if(!helper||busy){dirty=true;return;}
  busy=true;
  try{
    const status=await fetch('/v1/status',{credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(5000),
      headers:{[header]:getToken()||''}});
    const info=status.ok?await status.json():null;
    if(info?.kind!=='heartbeat-triage-sync'||!matches(info))
      throw new Error('Open the link shown in the Heartbeat terminal to reconnect.');
    connected=true;writes=info.writes===true;
    if(!ready){
      const saved=await request('decisions');
      if(!Array.isArray(saved?.entries))throw new Error('Could not read saved decisions.');
      active=new Map(saved.entries);
      for(const [key,value] of legacy())if(!active.has(key)&&localStorage.getItem(outbox+key)===null)
        localStorage.setItem(outbox+key,JSON.stringify({before:null,value}));
    }
    const sent=pending().filter(row=>!row.conflict).map(({key,before,value})=>({key,before,value}));
    const batch=[];
    for(const row of sent){if(batch.length>=200||bytes([...batch,row])>limit)break;batch.push(row);}
    if(sent.length&&!batch.length)throw new Error('A local decision is too large to save.');
    const result=await request('decisions',batch.length?batch:undefined);
    if(!Array.isArray(result?.entries))throw new Error('Could not read saved decisions.');
    const next=new Map(result.entries);
    const firstLoad=!ready,updated=firstLoad||!sameValue([...active],result.entries);
    active=next;ready=true;
    for(const row of batch){
      const out=outbox+row.key,latest=JSON.parse(localStorage.getItem(out));
      if(!latest)continue;
      if(result.accepted.includes(row.key)){
        if(latest.value===row.value)localStorage.removeItem(out);
        else if(latest.before===row.before)localStorage.setItem(out,JSON.stringify({...latest,before:row.value}));
      }else if(result.conflicts.includes(row.key)&&latest.before===row.before)
        localStorage.setItem(out,JSON.stringify({...latest,conflict:true}));
    }
    for(const row of pending().filter(row=>row.conflict)){
      const current=active.get(row.key)??null;
      if(current===row.value)localStorage.removeItem(outbox+row.key);
      else if(current===row.before){localStorage.setItem(outbox+row.key,JSON.stringify({before:row.before,value:row.value}));dirty=true;}
    }
    failure=pending().some(row=>row.conflict)?'A saved decision changed elsewhere. Your draft was kept.':'';
    if(updated||batch.length)changed();
    if(firstLoad)window.dispatchEvent(new Event('heartbeat-decisions-ready'));
    if(sent.length>batch.length)dirty=true;
  }catch(error){connected=false;failure=error instanceof Error&&error.message.startsWith('Open the link')?error.message:
    'Could not reach the Heartbeat helper or read your saved decisions. Your drafts are still here.';}
  finally{busy=false;render();if(dirty){dirty=false;setTimeout(refresh,250);}}
}
function decisionValue(k,fallback=null){
  if(!helper)return fallback;
  const local=JSON.parse(localStorage.getItem(outbox+k));
  if(local)return local.value;
  return active.has(k)?active.get(k):fallback;
}
function saveDecision(k,value){
  if(!helper||!ready||!validDecision(k))throw new Error('Open the Heartbeat helper to save decisions.');
  const current=JSON.parse(localStorage.getItem(outbox+k));
  if(current?.conflict)throw new Error('This decision changed elsewhere. The draft is still in this browser.');
  const before=current?current.before:active.get(k)??null;
  localStorage.setItem(outbox+k,JSON.stringify({before,value}));
  render();void refresh();
}
window.heartbeatSaving={helper,readOnly:!helper,changed:render,decisionValue,saveDecision,
  decisionsReady:()=>ready,
  sheetState:kind=>{sheetState=['not-sent','unverified','reconnect'].includes(kind)?'paused':kind;render();}};
if(helper&&window.parent!==window&&new URLSearchParams(location.search).has('resume-sheet')){
  const update=window.heartbeatSaving.sheetState;
  window.heartbeatSaving.sheetState=kind=>{update(kind);window.parent.heartbeatSaving?.sheetState(kind);};
}
document.addEventListener('DOMContentLoaded',()=>{
  retry.addEventListener('click',e=>{
    const sheetRetry=$('tag-sync-retry')??resumer?.contentDocument?.getElementById('tag-sync-retry');
    if(sheetRetry&&!sheetRetry.hidden){
      e.preventDefault();sheetRetry.click();void refresh();
    }else if(!connected||failure&&!localStorage.getItem(pausedKey)){
      e.preventDefault();void refresh();
    }
  });
  if(helper){
    void refresh();setInterval(refresh,15000);
    window.addEventListener('focus',refresh);
    window.addEventListener('storage',e=>{if(e.key===key||e.key?.startsWith(outbox))void refresh();render();});
  }else window.addEventListener('storage',render);
  render();
});
// Transfer only after a user opens the destination. Send data to the exact helper origin, never in the URL.
const moveSession=new URLSearchParams(location.search).get('move-drafts');
if(helper&&window.opener&&/^[0-9a-f-]{36}$/.test(moveSession||'')){
  const opener=window.opener;
  window.addEventListener('message',async event=>{
    const data=event.data;
    if(event.source!==opener||data?.kind!=='heartbeat-preview-drafts'||data.session!==moveSession||transferring)return;
    transferring=true;
    banner.hidden=false;banner.querySelector('strong').textContent='Moving drafts';
    $('workspace-open').hidden=true;
    const reply=message=>{transferStatus.textContent=message;opener.postMessage({
      kind:'heartbeat-preview-result',session:moveSession,message
    },event.origin==='null'?'*':event.origin);};
    try{
      if(!matches(data.target)||!Array.isArray(data.drafts)||!Array.isArray(data.reviews)||!Array.isArray(data.decisions)||
        data.decisions.length>200||bytes(data)>limit||!data.drafts.every(row=>Array.isArray(row)&&row.length===2&&isDraft(...row))||
        !data.reviews.every(row=>Array.isArray(row)&&row.length===2&&typeof row[0]==='string'&&
          typeof row[1]==='string'&&(/^(pending|business|reopened|done)$/.test(row[1])||/^done:[0-9-]+$/.test(row[1])))||
        !data.decisions.every(row=>Array.isArray(row)&&row.length===2&&validDecision(row[0])&&typeof row[1]==='string'))
        throw new Error('These drafts do not match this Heartbeat Sheet or exceed its transfer limit.');
      transferStatus.textContent='If prompted, approve this move in the Heartbeat terminal.';
      if(!(await request('migrate',event.origin)).approved)throw new Error('The move was not approved. Your drafts are still in the preview.');
      const privateChanges=data.decisions.map(([key,value])=>({key,value,before:null}));
      let conflicts=0,copied=0;
      if(privateChanges.length){
        const result=await request('decisions',privateChanges);
        copied+=result.accepted.length;conflicts+=result.conflicts.length;
      }
      if(data.drafts.length){
        const lock='heartbeat.triageSync:'+JSON.stringify(target);
        if(!navigator.locks)throw new Error('This browser cannot safely move Sheet drafts.');
        const imported=await navigator.locks.request(lock,()=>copyDrafts(data.drafts,new Map(data.reviews)));
        copied+=imported.copied;conflicts+=imported.conflicts;
      }
      history.replaceState(null,'',location.pathname);
      reply(copied+' copied to Heartbeat.'+(conflicts?' '+conflicts+' conflicts kept in the preview.':' The preview still has a backup.')+
        (data.drafts.length?' Check the save status in Heartbeat before closing.':''));
      changed();void refresh();render();
      if(data.drafts.length)location.replace('triage.html');
    }catch(error){reply(error instanceof Error?error.message:'Could not move these drafts. Your preview still has a copy.');}
  });
  // The opener can be opaque (a file); this readiness signal contains no data or credential.
  opener.postMessage({kind:'heartbeat-preview-ready',session:moveSession},'*');
}
if(!helper)move.addEventListener('click',()=>{
  try{
    const session=Array.from(crypto.getRandomValues(new Uint8Array(18)),byte=>byte.toString(16).padStart(2,'0')).join('');
    const allDrafts=drafts(),movable=allDrafts.filter(([k])=>localStorage.getItem(verifying+suffixFor(sheetId(k)))===null);
    const retained=allDrafts.length-movable.length;
    const reviews=[...draftGroups(movable).keys()].flatMap(id=>{
      const value=localStorage.getItem(review+suffixFor(id));return value===null?[]:[[id,value]];
    });
    const payload={kind:'heartbeat-preview-drafts',session,target,drafts:movable,reviews,decisions:legacy()};
    if(!payload.drafts.length&&!payload.decisions.length){
      transferStatus.textContent='These drafts need Sheet verification before they can be moved.';return;
    }
    if(bytes(payload)>limit||payload.decisions.length>200){transferStatus.textContent='Too many drafts to move at once. Nothing was cleared.';return;}
    const destination=window.open(origin+'/triage.html?move-drafts='+session,'_blank');
    if(!destination){transferStatus.textContent='Allow pop-ups for this preview and try again.';return;}
    transferStatus.textContent='Opening Heartbeat. Drafts stay here until copied.';
    const timedOut=()=>{window.removeEventListener('message',receive);
      transferStatus.textContent='Heartbeat did not confirm the move. The preview still has your drafts.';};
    let timer=setTimeout(timedOut,8000);
    function receive(event){
      const data=event.data;
      if(event.source!==destination||event.origin!==origin||data?.session!==session)return;
      if(data.kind==='heartbeat-preview-ready'){
        clearTimeout(timer);timer=setTimeout(timedOut,310000);
        destination.postMessage(payload,origin);
        transferStatus.textContent="Moving drafts. If prompted, approve in Heartbeat's terminal.";
      }else if(data.kind==='heartbeat-preview-result'&&typeof data.message==='string'){
        clearTimeout(timer);window.removeEventListener('message',receive);
        transferStatus.textContent=data.message+(retained?' Some drafts need Sheet verification and were not moved.':'');
      }
    }
    window.addEventListener('message',receive);
  }catch{transferStatus.textContent='Could not open Heartbeat. Your preview drafts were not cleared.';}
});
if(!helper){
  const edits=['[data-workspace-edit]','#tag-batch button','#tag-batch select','#tag-batch-toggle','#tag-household button',
    '#tag-page [data-role]:is(button,input):not([data-role="look"])','#tag-card :is(button,input,select):not(#tag-prev,#tag-next)',
    '#tag-undo','#tag-toast-undo','#tag-unskip','#tag-keywords-input','#tag-keywords-save','#tag-draft-retirements','#tag-faith-backfill',
    '#tag-import','#tag-sync-connect','#tag-sync-key','#tag-details :is(button,input,select)',
    '#connection-tag-editor :is(button,input,select)',
    '#quick-tag :is(button,input,select):not(#quick-restart,#quick-stop)','#link-undo','#link-confirm-exact','#link-undo-all',
    '#reach-out-undo','#connection-business','#connection-hide','#connection-same input','#connection-separate',
    '#connection-undo','#hidden-list button','#combined-list button','#tag-group-dialog :is(button,input,select):not(#tag-group-cancel)',
    '#confirm-probable-businesses','#import-business-choices'].join(',');
  const disable=()=>{for(const control of document.querySelectorAll(edits))if(!control.disabled)control.disabled=true;};
  const observer=new MutationObserver(disable);
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
  disable();
  document.addEventListener('click',e=>{
    if(e.target.closest(edits)){e.stopImmediatePropagation();e.preventDefault();}
  },true);
}
})();`;
