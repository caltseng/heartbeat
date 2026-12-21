import { jsonForHtml } from '../core/lib.ts';
import { CHART_EDIT_SOURCE, LEGACY_CHART, LEGACY_DRAFT, LEGACY_REACH, LEGACY_REACH_RETURNED, LEGACY_SKIP, TRANSFER_BYTES, TRANSFER_ROWS,
  type DecisionAcknowledgements } from '../model/decision-keys.ts';

export function decisionTransferData(workbookId: string, acknowledgements: DecisionAcknowledgements | null,
  preview?: { dataClass: 'synthetic' | 'private'; tab: string | null }) {
  return `<script id="decision-transfer-data" type="application/json">${jsonForHtml({ workbookId, acknowledgements, preview })}</script>`;
}

export function decisionTransferPanel(workbookId: string, acknowledgements: DecisionAcknowledgements | null,
  preview?: Parameters<typeof decisionTransferData>[2]) {
  const data = decisionTransferData(workbookId, acknowledgements, preview);
  if (preview && (preview.dataClass !== 'synthetic' || preview.tab === null)) return data;
  return `<details class="panel decision-transfer"><summary class="ui-disclosure">${preview ? 'Workbook backup' : 'Backup'}</summary>
<button class="ui-button" id="decision-transfer-export" type="button">Download backup</button>
<p id="decision-transfer-download-status" role="status"></p>
<p id="decision-transfer-status" role="status"></p>
${data}</details>`;
}

export const DECISION_TRANSFER_SCRIPT = `(()=>{
const backup=document.getElementById('decision-transfer-export');
if(backup){
 const reveal=()=>{if(location.hash==='#'+backup.id)backup.closest('details').open=true;};
 window.addEventListener('hashchange',reveal);reveal();
}
const source=document.getElementById('decision-transfer-data');if(!source)return;
const {workbookId,acknowledgements:ack,preview}=JSON.parse(source.textContent);
const panel=source.closest('details'),status=document.getElementById('decision-transfer-status');
const includeLegacy=!!ack||preview?.dataClass==='synthetic'&&preview.tab!==null;
const prefixes=${JSON.stringify([LEGACY_DRAFT, LEGACY_SKIP])},reach=${JSON.stringify(LEGACY_REACH)},chart=${JSON.stringify(LEGACY_CHART)};
const journalPrefix='heartbeat.decisionOps.v2:';
const journal=journalPrefix+JSON.stringify(preview?[workbookId,'preview',preview.dataClass,preview.tab]:[workbookId,ack?.epoch])+':';
const syntheticPreview=journalPrefix+JSON.stringify([workbookId,'preview','synthetic']).slice(0,-1)+',';
const key=target=>JSON.stringify(target);
const storedHeads=new Map((ack?.heads||[]).map(op=>[key(op.target),op])),legacyHeads=new Map((ack?.legacyHeads||[]).map(op=>[key(op.target),op]));
const accepted=new Map((ack?.operations||[]).map(op=>[op.id,op]));
${CHART_EDIT_SOURCE}
const same=(a,b)=>a&&b&&['id','previous','action','value','on','zone','legacyTab'].every(k=>a[k]===b[k])&&key(a.target)===key(b.target);
const visibleHead=(target,heads)=>heads.get(key(target))||legacyHeads.get(key(target))||null;
const previous=(target,heads)=>heads.get(key(target))?.id||
(['person','household'].includes(target[0])?legacyHeads.get(key(target))?.id:null)||null;
const maxBytes=${TRANSFER_BYTES},maxRows=${TRANSFER_ROWS},bytes=value=>new TextEncoder().encode(JSON.stringify(value)).length;
function readStorage(includePreviewStatus=false){
const entries=Object.create(null),ops=new Map();
let previewPending=0;
for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!k)continue;
if(k.startsWith(journal)&&(ack||preview)){const op=JSON.parse(localStorage.getItem(k));
if(!op||journal+op.id!==k||!Array.isArray(op.target)||preview&&op.target[0]!=='reach-exclusion')throw new Error('Invalid local operation');
ops.set(op.id,op);continue;}
if(includePreviewStatus&&ack&&k.startsWith(syntheticPreview)){
const op=JSON.parse(localStorage.getItem(k));
if(!op||typeof op.legacyTab!=='string'||k!==syntheticPreview+JSON.stringify(op.legacyTab)+']:'+op.id||
!Array.isArray(op.target)||op.target[0]!=='reach-exclusion')throw new Error('Invalid preview operation');
if(!same(op,accepted.get(op.id)))previewPending++;
continue;}
if(!includeLegacy)continue;
if(k.startsWith(reach)||k===chart){const raw=localStorage.getItem(k);
if(k===chart||raw!==${JSON.stringify(LEGACY_REACH_RETURNED)})entries[k]=raw;continue;}
const prefix=prefixes.find(prefix=>k.startsWith(prefix));if(!prefix)continue;
try{if(JSON.parse(k.slice(prefix.length))[0]===workbookId)entries[k]=localStorage.getItem(k);}catch(e){entries[k]=localStorage.getItem(k);}
}
const pending=[...ops.values()].filter(op=>!same(op,accepted.get(op.id)));
const next=new Map(storedHeads),conflicts=new Set(),chains=new Map();
for(const op of pending){const k=key(op.target),list=chains.get(k)||[];list.push(op);chains.set(k,list);}
const ordered=[],applied=[];
for(const [k,list] of chains){
if(list.some(op=>accepted.has(op.id))){conflicts.add(k);ordered.push(...list);continue;}
const children=new Map();
for(const op of list){const rows=children.get(op.previous)||[];rows.push(op);children.set(op.previous,rows);}
let parent=previous(list[0].target,next),walked=0;
const chain=[];
while(children.get(parent)?.length===1&&walked<list.length){
const op=children.get(parent)[0];chain.push(op);parent=op.id;walked++;}
if(walked!==list.length){conflicts.add(k);ordered.push(...list);}
else {ordered.push(...chain);applied.push(...chain);next.set(k,chain[chain.length-1]);}}
return {entries,pending:ordered,applied,next,conflicts,previewPending};
}
function envelope(s){return {schemaVersion:2,dataClass:'synthetic',workbookId,entries:s.entries,operations:s.pending};}
const unacknowledged=entries=>Object.entries(entries).filter(([k,v])=>!ack?.entries[k]?.includes(v));
function update(){if(!status)return;try{
const s=readStorage(true),count=s.pending.length+unacknowledged(s.entries).length+s.previewPending;
panel.classList.toggle('decision-transfer-pending',count>0||s.previewPending>0||s.conflicts.size>0);
status.textContent=[count?count+' awaiting review.':'',s.previewPending?s.previewPending+' from the workbook preview.':'',
s.conflicts.size?'Some choices conflict.':'',ack?.orphans?ack.orphans+' unmatched.':'',
ack?.priorTargets?ack.priorTargets+' from earlier household groups.':''].filter(Boolean).join(' ');
}catch(e){panel.classList.add('decision-transfer-pending');status.textContent='Could not read backup choices.';}}
function exportDecisions(){try{
const x=envelope(readStorage());
if(Object.keys(x.entries).length+x.operations.length>maxRows||bytes(x)>maxBytes)throw new RangeError();
const url=URL.createObjectURL(new Blob([JSON.stringify(x)],{type:'application/json'})),link=document.createElement('a');
link.href=url;link.download='heartbeat-decision-recovery-browser.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
return 'Download requested.';
}catch(e){return e instanceof RangeError?'Backup is too large to download.':'Could not download the backup.';}}
backup?.addEventListener('click',()=>{
document.getElementById('decision-transfer-download-status').textContent=exportDecisions();});
function saveOperation(target,action,value,on,zone,expected,draft=false){
try{const s=readStorage(),k=key(target);
if(s.conflicts.has(k)||preview&&target[0]!=='reach-exclusion')return null;
const parent=previous(target,s.next);
// A legacy draft is visible but is not a parent in the operation journal.
const revision=draft?(visibleHead(target,s.next)?.id??null):parent;
if(expected!==undefined&&expected!==revision)return null;
const op={id:crypto.randomUUID(),previous:parent,target,action,value,on,zone,
...(preview?.dataClass==='synthetic'&&preview.tab!==null?{legacyTab:preview.tab}:{})};
if(accepted.has(op.id)||localStorage.getItem(journal+op.id)!=null)return null;
const x=envelope(s);
x.operations.push(op);
if(Object.keys(x.entries).length+x.operations.length>maxRows||bytes(x)>maxBytes)return null;
localStorage.setItem(journal+op.id,JSON.stringify(op));update();return op.id;
}catch(e){update();return null;}}
function chartValue(state){
let chart=ack.chart;
for(const op of state?.applied??[])if(op.target[0]==='chart'){
const {before,after}=JSON.parse(op.value);chart=applyChartEdit(chart,before,after);}
return chart;}
const bridge={
businessUndoScope:journal,
saveChart(before,after,expected){
return saveOperation(['chart'],'chart',JSON.stringify({before,after}),null,null,expected);},
businessRevision(tags){
const state=readStorage(),target=['chart'];
if(state.conflicts.has(key(target)))throw new Error('Conflicting chart choices');
const head=previous(target,state.next),chart=chartValue(state);
const ops=[...accepted.values(),...state.applied];
for(let i=ops.length-1;i>=0;i--){
const op=ops[i];if(op.target[0]!=='chart')continue;
const {before,after}=JSON.parse(op.value);
if(['business','person'].some(field=>tags.some(tag=>before[field].includes(tag)!==after[field].includes(tag))))return {head,chart,revision:op.id};
}
return {head,chart,revision:null};},
ownsStorageKey:key=>key.startsWith(journal),
get(target){let state;try{state=readStorage();}catch(e){update();}
const head=visibleHead(target,state?.next??storedHeads);
if(target[0]!=='chart')return head;
return {...head,value:JSON.stringify(chartValue(state))};},
all(requireReadable=false){let heads=storedHeads;try{heads=readStorage().next;}catch(e){update();if(requireReadable)throw e;}
return [...new Map([...legacyHeads,...heads]).values()];},
draftIsCurrent(id,expected){
const s=readStorage(),target=['draft',id];
return !s.conflicts.has(key(target))&&(visibleHead(target,s.next)?.id??null)===expected;},
saveDraft(id,value,expected){
return saveOperation(['draft',id],'draft',value,null,null,expected,true);},
saveReview(id,value,expected){
return saveOperation(['tag-review',id],'tag-review',value,null,null,expected);},
save(target,action,value,on=null,zone=null,expected){
return saveOperation(target,action,value,on,zone,expected)!==null;}};
if(ack)window.heartbeatDecisions=bridge;
else if(preview)window.heartbeatReachExclusions=bridge;
update();
window.addEventListener('focus',update);window.addEventListener('storage',update);
document.addEventListener('click',()=>queueMicrotask(update));
document.addEventListener('change',()=>queueMicrotask(update));
})();`;

export const DECISION_TRANSFER_STYLE = `.decision-transfer{margin-top:12px;padding:10px 14px}
.decision-transfer p:empty{margin:0}
.decision-transfer button{min-height:44px}.decision-transfer-pending>summary::after{content:' - pending';font-weight:500}`;
