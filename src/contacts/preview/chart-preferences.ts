import { comparableName } from '../core/identity.ts';
import { jsonForHtml } from '../core/lib.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ConnectionModel, GraphNode, SelfLinks } from '../model/connection-types.ts';
import { chartTag, CHART_EDIT_SOURCE, LEGACY_CHART } from '../model/decision-keys.ts';

type BusinessBasis = GraphNode['business'] | null;
export function sheetBusinessChoices(snapshot: ContactSnapshot, graph: ConnectionModel, selfLinks?: SelfLinks | null) {
  const contactKeys = new Set(snapshot.contacts.map(contact => contact.sourceKey));
  const graphBases = new Map<string, BusinessBasis | 'person'>();
  const rank = { contacts: 4, person: 3, rule: 2, guess: 1 };
  for (const node of graph.nodes) {
    const key = node.editKey;
    if (!key || !contactKeys.has(key)) continue;
    const previous = graphBases.get(key);
    const basis = node.business ?? (node.personRule ? 'person' : null);
    if (!graphBases.has(key) || basis && (!previous || rank[basis] > rank[previous])) {
      graphBases.set(key, basis);
    }
  }
  const businesses = new Set(selfLinks?.businessNames), people = new Set(selfLinks?.personNames);
  return new Map(snapshot.sheet ? snapshot.contacts.map(contact => {
    const name = comparableName(contact.displayName);
    const linked = graphBases.get(contact.sourceKey);
    const basis: BusinessBasis = contact.business ? 'contacts' : linked !== undefined ? (linked === 'person' ? null : linked) :
      name !== null && !people.has(name) && businesses.has(name) ? 'rule' : null;
    return [contact.id, { tag: chartTag('', contact.sourceKey), label: contact.displayName ?? 'Unnamed contact', basis }] as const;
  }) : []);
}

export type SheetBusinessChoices = ReturnType<typeof sheetBusinessChoices>;
export const sheetBusinessData = (choices: SheetBusinessChoices) => choices.size ?
  `<script id="sheet-business-data" type="application/json">${jsonForHtml([...choices.values()])}</script>` : '';
export const businessList = (about = '') =>
  `<details id="business-people" class="notice"><summary>Businesses (<span id="business-list-count">0</span>)</summary><ul id="business-list"></ul>
<p id="business-list-status" role="status" hidden></p>${about}</details>`;

// One browser store for chart controls and directory-only business choices, including an empty chart.
export const CHART_PREFERENCES_SCRIPT = `(()=>{
const key=${JSON.stringify(LEGACY_CHART)},transfer=window.heartbeatDecisions,lines={direct:true,text:true,group:false};
${CHART_EDIT_SOURCE}
const BASIS={contacts:'Business: from your Google Contacts (a "Business" label, or saved as a company). Change it there.',
rule:'Business: saved in your name rule.',guess:'Business (guess): every address looks automated, like noreply, orders or a bulk-mail domain. Mark as not a business if wrong.'};
const directory=new Map(JSON.parse(document.getElementById('sheet-business-data')?.textContent||'[]').map(row=>[row.tag,row]));
function read(){
if(transfer)transfer.all(true);
const v=JSON.parse((transfer?transfer.get(['chart'])?.value:localStorage.getItem(key))||'null');
if(v!==null&&![v.hide,v.show,v.combine].every(Array.isArray))throw new Error('Invalid chart edits');
return {hide:v?.hide||[],show:v?.show||[],combine:v?.combine||[],business:Array.isArray(v?.business)?v.business:[],
person:Array.isArray(v?.person)?v.person:[],lines:Object.fromEntries(Object.entries(lines).map(([type,on])=>
[type,typeof v?.lines?.[type]==='boolean'?v.lines[type]:on]))};}
function write(before,after){
if(transfer){
if(!transfer.save(['chart'],'chart',JSON.stringify({before,after})))throw new Error('Graph choice not persisted');
return read();}
const next=applyChartEdit(read(),before,after);localStorage.setItem(key,JSON.stringify(next));return next;}
const flags=(edits,tag)=>[edits.business.includes(tag),edits.person.includes(tag)];
function businessState(edits,tag,basis){
const locked=basis==='contacts',marked=!!edits&&edits.business.includes(tag);
const active=locked||marked||!!basis&&!edits?.person.includes(tag);
return {active,locked,readable:!!edits,basis:locked?BASIS.contacts:!edits?'Saved business choices could not be read.':
active?(marked?'Business: marked in this browser.':BASIS[basis]):'Not a business'};}
const businessFlags=(on,basis)=>[on&&!basis,!on&&!!basis];
function directoryChoice(tag,basis){
let current=null;try{current=read();}catch(error){}
const initial=current&&flags(current,tag),state=businessState(current,tag,basis);
function change(expected,next){
try{const before=read();if(!flags(before,tag).every((flag,i)=>flag===expected[i]))return false;
const after={...before};
for(const [i,k] of ['business','person'].entries()){after[k]=before[k].filter(value=>value!==tag);if(next[i])after[k].push(tag);}
write(before,after);}
catch(error){return false;}
window.heartbeatRefreshChart?.(false);if(emptyChart)refreshDirectory();return true;}
return {...state,change(on){
const next=businessFlags(on,basis);
return initial&&!state.locked&&change(initial,next)?()=>change(next,initial):null;}};}
function renderBusinessList(chartRows,edits,chartedTags){
const list=document.getElementById('business-list'),note=document.getElementById('business-list-status');
const rows=[...chartRows];
for(const {tag,label,basis} of directory.values()){
if(chartedTags.has(tag))continue;
const state=businessState(edits,tag,basis);if(!state.active)continue;
const item=document.createElement('li');item.append(label+' (saved contact; no chart entry) ');
const detail=document.createElement('small');detail.textContent=state.basis;item.append(detail);
if(!state.locked){
const button=document.createElement('button');button.type='button';button.className='chip';button.textContent='Not a business';
button.addEventListener('click',()=>{const choice=directoryChoice(tag,basis);
if(!choice.active||!choice.change(false)){note.hidden=false;note.textContent='This browser could not change the saved business choice.';return;}
note.hidden=true;document.dispatchEvent(new Event('heartbeat-chart-identities'));});item.append(button);}
rows.push({label,item});}
rows.sort((a,b)=>a.label.localeCompare(b.label));
document.getElementById('business-list-count').textContent=String(rows.length);
list.replaceChildren(...rows.map(row=>row.item));}
function refreshDirectory(){
const note=document.getElementById('business-list-status');
try{renderBusinessList([],read(),new Set());note.hidden=true;}
catch(error){note.hidden=false;note.textContent='Saved business choices could not be read.';}}
const emptyChart=!document.getElementById('connections-map')&&!!document.getElementById('business-list');
if(emptyChart){
refreshDirectory();window.addEventListener('storage',e=>{if(!e.key||e.key===key||transfer&&e.key.startsWith('heartbeat.decisionOps.v2:'))refreshDirectory();});}
window.heartbeatChartPreferences={read,write,directoryChoice,businessState,renderBusinessList,
isDirectoryTag:tag=>directory.has(tag),
directoryBasis:(tag,fallback)=>fallback==='contacts'||!directory.has(tag)?fallback:directory.get(tag).basis};
})();`;
