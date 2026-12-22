import { comparableName, displayNaming, emailKey, mailboxKey } from '../core/identity.ts';
import { jsonForHtml } from '../core/lib.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { automatedAddress, exactAddressOwners, sheetBusinessEvidence } from '../model/connection-identity.ts';
import type { ConnectionModel, GraphNode, SelfLinks } from '../model/connection-types.ts';
import { chartTag, CHART_EDIT_SOURCE, LEGACY_CHART, TRANSFER_BYTES, TRANSFER_ROWS } from '../model/decision-keys.ts';

type BusinessBasis = GraphNode['business'] | null;
interface BusinessEntry { tag: string; aliases: string[]; label: string; basis: BusinessBasis; reason: string | null; evidence?: string }
export type SheetBusinessChoices = Map<string, BusinessEntry>;
const legacyNodeTag = (node: GraphNode) => chartTag(node.editLabel ?? node.label, node.editKey);
export const nodeBusinessTag = (node: GraphNode) => !node.editKey && node.businessTag || legacyNodeTag(node);
function uniqueLegacyTags(nodes: readonly GraphNode[]) {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const tag = legacyNodeTag(node);
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return counts;
}
const personalDomains = new Set('gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com ymail.com icloud.com me.com mac.com aol.com proton.me protonmail.com pm.me fastmail.com mail.com gmx.com zoho.com comcast.net att.net verizon.net hey.com'.split(' '));
const companyName = /\b(?:inc|llc|ltd|llp|corp|gmbh|corporation|limited)\.?$/i;
export function sheetBusinessChoices(snapshot: ContactSnapshot, graph: ConnectionModel, selfLinks?: SelfLinks | null): SheetBusinessChoices {
  const contactKeys = new Set(snapshot.contacts.map(contact => contact.sourceKey));
  const graphBases = new Map<string, BusinessBasis | 'person'>();
  const aliases = new Map<string, Set<string>>();
  const contactEmailKey = snapshot.sheet ? mailboxKey : emailKey;
  const owners = exactAddressOwners(snapshot.contacts, contactEmailKey);
  const addressesByContact = new Map<string, string[]>();
  if (snapshot.source === 'google-contacts') for (const [address, keys] of owners) {
    if (keys.size !== 1) continue;
    const [key] = keys;
    const addresses = addressesByContact.get(key) ?? [];
    addresses.push(address);
    addressesByContact.set(key, addresses);
  }
  const graphTagCounts = new Map<string, number>();
  const legacyCounts = uniqueLegacyTags(graph.nodes);
  for (const node of graph.nodes) {
    const tag = nodeBusinessTag(node);
    graphTagCounts.set(tag, (graphTagCounts.get(tag) ?? 0) + 1);
  }
  const directChats = new Set(graph.chats.filter(chat => chat.kind === 'one-to-one' && !chat.unresolved &&
    !chat.memberDatesUnknown && chat.membersKnown !== false && chat.members.length === 1).map(chat => chat.id));
  const contactByChat = new Map(graph.exactContactKeysByChat);
  for (const [address, chat] of graph.gmailDirect?.chats ?? []) {
    const keys = owners.get(`email:${contactEmailKey(address)}`);
    if (keys?.size === 1 && !contactByChat.has(chat)) contactByChat.set(chat, [...keys][0]);
  }
  const direct = new Set<string>();
  const rank = { contacts: 4, person: 3, rule: 2, automated: 2, 'name-guess': 1 };
  for (const node of graph.nodes) {
    const exact = new Set(node.chats.flatMap(chat => {
      const key = contactByChat.get(chat);
      return key === undefined ? [] : [key];
    }));
    const key = [node.sheetContactKey, node.editKey].find(key => key && contactKeys.has(key)) ??
      (exact.size === 1 ? [...exact][0] : undefined);
    if (!key || !contactKeys.has(key)) continue;
    if (node.chats.some(chat => directChats.has(chat))) direct.add(key);
    const tags = aliases.get(key) ?? new Set<string>();
    const nodeTag = nodeBusinessTag(node);
    if (graphTagCounts.get(nodeTag) === 1) tags.add(nodeTag);
    const legacy = legacyNodeTag(node);
    if (legacyCounts.get(legacy) === 1) tags.add(legacy);
    aliases.set(key, tags);
    const previous = graphBases.get(key);
    const basis = node.business ?? (node.personRule ? 'person' : null);
    if (!graphBases.has(key) || basis && (!previous || rank[basis] > rank[previous])) {
      graphBases.set(key, basis);
    }
  }
  const businesses = new Set(selfLinks?.businessNames), people = new Set(selfLinks?.personNames);
  return new Map(snapshot.contacts.map(contact => {
    const name = comparableName(contact.displayName);
    const linked = graphBases.get(contact.sourceKey);
    const emails = [...new Set(contact.addresses.filter(a => a.type === 'email').map(a => emailKey(a.value)).filter(Boolean))];
    const names = [name, ...emails];
    const person = linked === 'person' || names.some(value => people.has(value));
    const automatedOnly = emails.length > 0 && emails.every(automatedAddress) && contact.addresses.every(a => a.type === 'email');
    const basis: BusinessBasis = contact.business || linked === 'contacts' ? 'contacts' :
      person ? null : linked === 'rule' || names.some(value => businesses.has(value)) ? 'rule' :
      linked === 'automated' || automatedOnly && displayNaming(contact.displayName) !== 'named' ? 'automated' : null;
    const domain = emails[0]?.split('@')[1];
    const reason = person || basis ? null : contact.displayName && companyName.test(contact.displayName) ?
      'Saved name looks like a company' : automatedOnly ? 'Only automated or role email addresses' :
      emails.length === 1 && contact.addresses.every(a => a.type === 'email') && displayNaming(contact.displayName) !== 'named' &&
      !direct.has(contact.sourceKey) && domain && !personalDomains.has(domain) && !/\.(?:edu|gov|ac)(?:\.[a-z]{2})?$/.test(domain) ?
      'One work-domain email, no saved personal name or direct chat' : null;
    const snapshotTag = chartTag('', contact.sourceKey);
    const exactAddresses = addressesByContact.get(contact.sourceKey);
    const tag = exactAddresses?.length ?
      chartTag('', JSON.stringify(['csv-business-v1', snapshot.dataClass, exactAddresses.sort()])) : snapshotTag;
    const alternateTags = new Set([snapshotTag, ...(aliases.get(contact.sourceKey) ?? [])]);
    alternateTags.delete(tag);
    return [contact.id, { tag, aliases: [...alternateTags],
      ...(snapshot.sheet && (basis === 'rule' || basis === 'automated') ? { evidence: sheetBusinessEvidence(contact) } : {}),
      label: contact.displayName ?? contact.addresses[0]?.value ?? 'Unnamed contact', basis, reason }] as const;
  }));
}

export function sheetBusinessData(choices: SheetBusinessChoices, graph?: ConnectionModel) {
  const counts = uniqueLegacyTags(graph?.nodes ?? []);
  const contactTags = new Set([...choices.values()].flatMap(row => [row.tag, ...row.aliases]));
  return `<script id="sheet-business-data" type="application/json">${jsonForHtml([...choices.values(), ...(graph?.nodes ?? [])
    .filter(node => !node.groupChat && !(node.kind === 'text' && node.platforms.length === 1 && node.platforms[0] === 'whatsapp'))
    .filter(node => !contactTags.has(nodeBusinessTag(node)))
    .map((node): BusinessEntry => ({ tag: nodeBusinessTag(node),
      aliases: legacyNodeTag(node) !== nodeBusinessTag(node) && counts.get(legacyNodeTag(node)) === 1 ? [legacyNodeTag(node)] : [],
      label: node.label,
      basis: node.business === 'contacts' || node.business === 'rule' || node.business === 'automated' ? node.business : null,
      reason: node.business === 'name-guess' ? 'Same name as a saved business, but no exact link' : null }))])}</script>`;
}
export const businessList = (about = '', inline = false) =>
  `${inline ? '<div id="business-people"><h3>' : '<details id="business-people" class="notice"><summary class="ui-disclosure">'}Businesses (<span id="business-list-count">0</span>)${inline ? '</h3>' : '</summary>'}<ul id="business-list"></ul>
<p id="business-list-status" role="status" hidden></p>${about}${inline ? '</div>' : '</details>'}
<details id="probable-business-people" class="notice"><summary class="ui-disclosure">Probably businesses (<span id="probable-business-count">0</span>)</summary>
<p>Review these suggestions. They are not excluded unless you confirm.</p>
<button class="ui-button" type="button" id="confirm-probable-businesses">Confirm all</button><ul id="probable-business-list"></ul>
<p id="probable-business-status" role="status"></p></details>`;

export const businessTransfer = (scope: string) =>
  `<details class="panel"><summary class="ui-disclosure">Business decision transfer</summary>
<p>Keep decisions in a local file to move them to another browser. This never writes to the Sheet.</p>
<button class="ui-button" type="button" id="export-business-choices">Export business decisions</button>
<label>Import business decisions <input class="ui-file" id="import-business-choices" type="file" accept=".json,application/json"></label>
<p id="business-transfer-status" role="status"></p>
<script id="business-transfer-scope" type="application/json">${jsonForHtml(scope)}</script></details>`;

// One browser store for chart controls and directory-only business choices, including an empty chart.
export const CHART_PREFERENCES_SCRIPT = `(()=>{
const key=${JSON.stringify(LEGACY_CHART)},transfer=window.heartbeatDecisions,lines={direct:true,text:true,group:false};
const revisionKey='heartbeat.businessRevisions.v1';
const legacyRevisions=()=>new Map(Object.entries(JSON.parse(localStorage.getItem(revisionKey)||'{}')));
${CHART_EDIT_SOURCE}
const BASIS={contacts:'Business: saved contact label or company-only record.',rule:'Business: saved in your name rule.',automated:'Business: automated or role email address.'};
const data=JSON.parse(document.getElementById('sheet-business-data')?.textContent||'[]');
const directory=new Map(),aliasCounts=new Map();
for(const row of data)if(!directory.has(row.tag))directory.set(row.tag,row);
for(const row of data)for(const alias of row.aliases)aliasCounts.set(alias,(aliasCounts.get(alias)||0)+1);
for(const row of data)for(const alias of row.aliases)if(aliasCounts.get(alias)===1&&!directory.has(alias))directory.set(alias,row);
function read(){
if(transfer)transfer.all(true);
return normalize(JSON.parse((transfer?transfer.get(['chart'])?.value:localStorage.getItem(key))||'null'));}
function normalize(v){
if(v!==null&&![v.hide,v.show,v.combine].every(Array.isArray))throw new Error('Invalid chart edits');
return {hide:v?.hide||[],show:v?.show||[],combine:v?.combine||[],business:Array.isArray(v?.business)?v.business:[],
person:Array.isArray(v?.person)?v.person:[],lines:Object.fromEntries(Object.entries(lines).map(([type,on])=>
[type,typeof v?.lines?.[type]==='boolean'?v.lines[type]:on]))};}
function write(before,after){
if(transfer){
if(!transfer.saveChart(before,after))throw new Error('Graph choice not persisted');
return read();}
const current=read(),next=applyChartEdit(current,before,after);
const revisions=legacyRevisions(),changed=new Set();
for(const field of ['business','person']){
const previous=new Set(current[field]),updated=new Set(next[field]);
for(const tag of new Set([...previous,...updated]))if(previous.has(tag)!==updated.has(tag)){
changed.add(directory.get(tag)?.tag??tag);
}}
for(const canonical of changed){
if(flags(next,canonical).some(pair=>pair.some(Boolean)))revisions.set(canonical,crypto.randomUUID());
else revisions.delete(canonical);
}
if(changed.size)localStorage.setItem(revisionKey,JSON.stringify(Object.fromEntries(revisions)));
localStorage.setItem(key,JSON.stringify(next));return next;}
const tagsFor=tag=>{const row=directory.get(tag);return row?[row.tag,...row.aliases.filter(alias=>directory.get(alias)===row)]:[tag];};
const flags=(edits,tag)=>tagsFor(tag).map(t=>[edits.business.includes(t),edits.person.includes(t)]);
const legacyRevision=tag=>legacyRevisions().get(tagsFor(tag)[0])??null;
function businessState(edits,tag,basis){
const source=directory.has(tag)?directory.get(tag).basis:basis,states=edits?flags(edits,tag):[];
const marked=states.some(state=>state[0]),dismissed=states[0]?.[1]||!states[0]?.[0]&&states.some(state=>state[1]);
const active=!dismissed&&(marked||!!BASIS[source]);
return {active,dismissed,locked:false,readable:!!edits,basis:!edits?'Saved business choices could not be read.':
active?(marked?'Business: confirmed by you.':BASIS[source]):'Not a business'};}
function withFlags(edits,tag,next){
const tags=tagsFor(tag),after={...edits};
for(const [i,key] of ['business','person'].entries()){
after[key]=edits[key].filter(value=>!tags.includes(value));
tags.forEach((t,j)=>{if(next[j][i])after[key].push(t);});}
return after;}
function changeBusinessFlags(tag,expected,next,revision){
try{const stamp=transfer?.businessRevision(tagsFor(tag));
const before=stamp?normalize(stamp.chart):read();
if(JSON.stringify(flags(before,tag))!==JSON.stringify(expected))return null;
if(revision!==undefined&&(stamp?stamp.revision:legacyRevision(tag))!==revision)return null;
const after=withFlags(before,tag,next);
if(transfer){const saved=transfer.saveChart(before,after,stamp?.head);return saved?{revision:saved}:null;}
write(before,after);return {revision:legacyRevision(tag)};}
catch(error){return null;}}
const recentKey='heartbeat.businessUndo.v1:'+(transfer?.businessUndoScope??'chart');
let recent=[];
const validFlags=value=>Array.isArray(value)&&value.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(flag=>typeof flag==='boolean'));
try{const saved=JSON.parse(sessionStorage.getItem(recentKey)||'[]');
if(Array.isArray(saved))recent=saved.filter(row=>typeof row?.tag==='string'&&typeof row.name==='string'&&typeof row.on==='boolean'&&typeof row.revision==='string'&&
validFlags(row.before)&&validFlags(row.after)).slice(0,10);}
catch(error){/* The current page can still offer Undo if tab storage is unavailable. */}
function saveRecent(next){
recent=next;
try{sessionStorage.setItem(recentKey,JSON.stringify(recent));}
catch(error){/* Keep Undo available on this page. */}
document.dispatchEvent(new Event('heartbeat-business-saves'));}
function directoryChoice(tag,basis){
let current=null;try{current=read();}catch(error){}
const initial=current&&flags(current,tag),state=businessState(current,tag,basis);
return {...state,change(on,name){
const next=initial?.map((_,i)=>i===0?[on,!on]:[false,false]);
const saved=initial&&changeBusinessFlags(tag,initial,next);
if(!saved)return null;
if(name&&saved.revision)saveRecent([{tag,name,on,revision:saved.revision,before:initial,after:next},...recent.filter(save=>tagsFor(save.tag)[0]!==tagsFor(tag)[0])].slice(0,10));
notify();
return ()=>{
if(!changeBusinessFlags(tag,next,initial))return false;
notify();return true;
};}};}
function undoBusinessSave(save){
if(!recent.includes(save)||!changeBusinessFlags(save.tag,save.after,save.before,save.revision))return false;
saveRecent(recent.filter(entry=>entry!==save));notify();return true;}
function notify(){
window.heartbeatRefreshChart?.(false);
if(emptyChart)refreshDirectory();
queueMicrotask(()=>document.dispatchEvent(new Event('heartbeat-chart-identities')));}
const uniqueRows=()=>[...new Set(directory.values())].filter(row=>directory.get(row.tag)===row);
function renderProbable(edits){
const list=document.getElementById('probable-business-list');if(!list)return;
const note=document.getElementById('probable-business-status'),bulk=document.getElementById('confirm-probable-businesses');
const probably=v=>uniqueRows().filter(row=>{const state=businessState(v,row.tag,row.basis);return row.reason&&!state.active&&!state.dismissed;});
const rows=probably(edits).sort((a,b)=>a.label.localeCompare(b.label));
list.replaceChildren(...rows.map(row=>{
const item=document.createElement('li');item.append(row.label+' — '+row.reason+' ');
for(const on of [true,false]){
const button=document.createElement('button');button.type='button';button.className='ui-chip ui-chip-plain';
button.textContent=on?'Confirm business':'Not a business';
button.onclick=()=>{note.textContent=directoryChoice(row.tag,row.basis).change(on)?'Business choice saved.':'Business choice could not be saved.';};
item.append(button);}
return item;}));
document.getElementById('probable-business-count').textContent=String(rows.length);bulk.disabled=!rows.length;
bulk.onclick=()=>{try{
const before=read(),current=probably(before),available=new Set(current.map(row=>row.tag));
if(rows.some(row=>!available.has(row.tag)))throw new Error('Suggestions changed');
const after=rows.reduce((result,row)=>withFlags(result,row.tag,flags(result,row.tag).map((_,i)=>[i===0,false])),before);
write(before,after);notify();note.textContent=rows.length+' business choices saved.';
}catch(error){note.textContent='Could not confirm these suggestions. Refresh the list and try again.';}};}
function renderBusinessList(chartRows,edits,chartedTags){
const list=document.getElementById('business-list'),note=document.getElementById('business-list-status');
const rows=[...chartRows];
for(const {tag,label,basis} of uniqueRows()){
if(tagsFor(tag).some(value=>chartedTags.has(value)))continue;
const state=businessState(edits,tag,basis);if(!state.active)continue;
const item=document.createElement('li');item.append(label+' (saved contact; no chart entry) ');
const detail=document.createElement('small');detail.textContent=state.basis;item.append(detail);
if(!state.locked){
const button=document.createElement('button');button.type='button';button.className='ui-chip ui-chip-plain';button.textContent='Not a business';
button.addEventListener('click',()=>{const choice=directoryChoice(tag,basis);
if(!choice.active||!choice.change(false)){note.hidden=false;note.textContent='This browser could not change the saved business choice.';return;}
note.hidden=true;document.dispatchEvent(new Event('heartbeat-chart-identities'));});item.append(button);}
rows.push({label,item});}
rows.sort((a,b)=>a.label.localeCompare(b.label));
document.getElementById('business-list-count').textContent=String(rows.length);
const filterCount=document.getElementById('business-count');
if(filterCount)filterCount.textContent=String(rows.length);
list.replaceChildren(...rows.map(row=>row.item));}
function refreshDirectory(){
const note=document.getElementById('business-list-status');
try{const edits=read();renderBusinessList([],edits,new Set());renderProbable(edits);note.hidden=true;}
catch(error){note.hidden=false;note.textContent='Saved business choices could not be read.';}}
const emptyChart=!document.getElementById('connections-map')&&!!document.getElementById('business-list');
if(emptyChart){
refreshDirectory();window.addEventListener('focus',refreshDirectory);
window.addEventListener('storage',e=>{if(!e.key||e.key===key||transfer&&e.key.startsWith('heartbeat.decisionOps.v2:'))refreshDirectory();});}
const scopeElement=document.getElementById('business-transfer-scope');
if(scopeElement){
const scope=JSON.parse(scopeElement.textContent),note=document.getElementById('business-transfer-status');
const limit=${TRANSFER_ROWS},maxBytes=${TRANSFER_BYTES},validTag=value=>typeof value==='string'&&/^(?:sheet:)?[a-z0-9]{1,7}-[a-z0-9]{1,7}$/.test(value);
const input=document.getElementById('import-business-choices');
document.getElementById('export-business-choices').onclick=()=>{try{
const edits=read(),business=[],person=[];
for(const row of uniqueRows()){
const state=businessState(edits,row.tag,row.basis);
if(state.dismissed)person.push(row.tag);else if(flags(edits,row.tag).some(flag=>flag[0]))business.push(row.tag);}
if(business.length+person.length>limit)throw new Error('Too many decisions.');
const file={kind:'heartbeat-business-decisions',schemaVersion:1,scope,business,person};
const url=URL.createObjectURL(new Blob([JSON.stringify(file)],{type:'application/json'}));
const link=document.createElement('a');link.href=url;link.download='heartbeat-business-decisions.json';link.click();
setTimeout(()=>URL.revokeObjectURL(url),2000);
note.textContent='Download requested. Keep it in your local Heartbeat folder.';
}catch(error){note.textContent='Could not export business decisions.';}};
input.onchange=async()=>{const file=input.files[0];if(!file)return;
try{
if(file.size>maxBytes)throw new Error('File is too large.');
const value=JSON.parse(await file.text());
if(value?.kind!=='heartbeat-business-decisions'||value.schemaVersion!==1||value.scope!==scope||
Object.keys(value).length!==5||!Array.isArray(value.business)||!Array.isArray(value.person))
throw new Error('Wrong decision file.');
const all=[...value.business,...value.person];
if(all.length>limit||!all.every(validTag)||new Set(all).size!==all.length)throw new Error('Invalid decisions.');
const before=read();let after=before,imported=0,unknown=0;
for(const [on,rows] of [[true,value.business],[false,value.person]])for(const tag of rows){
if(!directory.has(tag)){unknown++;continue;}
if(flags(after,tag).some(pair=>pair.some(Boolean)))continue;
after=withFlags(after,tag,flags(after,tag).map((_,i)=>i===0?[on,!on]:[false,false]));imported++;}
if(imported){write(before,after);notify();}
note.textContent=imported+' decisions imported; existing choices kept.'+(unknown?' '+unknown+' unmatched decisions were not applied.':'');
}catch(error){note.textContent='Could not import that business decision file. No choices changed.';}
finally{input.value='';}};}
window.heartbeatChartPreferences={read,write,directoryChoice,businessState,renderBusinessList,
recentBusinessSaves:()=>recent,undoBusinessSave,
renderProbable,
businessLabels:()=>uniqueRows().map(({tag,label})=>[tag,label]),
canonicalBusinessTag:tag=>directory.get(tag)?.tag??tag,
directoryBasis:(tag,fallback)=>fallback==='contacts'||!directory.has(tag)?fallback:directory.get(tag).basis};
})();`;

export const BUSINESS_ROW_SCRIPT = `(()=>{
const preferences=window.heartbeatChartPreferences,rows=document.querySelectorAll('[data-person-business]');
function refresh(){
let edits;try{edits=preferences.read();}catch{edits=null;}
for(const row of rows)row.hidden=!edits||preferences.businessState(edits,row.dataset.personBusiness,null).active;
for(const group of document.querySelectorAll('[data-person-business-group]'))
group.hidden=![...group.querySelectorAll('[data-person-business]')].some(row=>!row.hidden);
const note=document.getElementById('person-business-status');if(note)note.hidden=!!edits;
}
refresh();
window.addEventListener('focus',refresh);window.addEventListener('storage',refresh);
document.addEventListener('heartbeat-chart-identities',refresh);
})();`;
