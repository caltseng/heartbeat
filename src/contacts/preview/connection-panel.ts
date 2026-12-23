import { chatChronology, PLATFORMS, RINGS } from '../model/connection-graph.ts';
import { memberChatActivity } from '../model/connection-identity.ts';
import type { ConnectionModel, GraphChat, GraphNode, Platform } from '../model/connection-types.ts';
import { jsonForHtml } from '../core/lib.ts';
import { LEGACY_CHART } from '../model/decision-keys.ts';
import { connectionNetwork, groupMemberCount, groupPortrait, mountConnections, sourceIcons } from './connection-network.ts';
import { businessList } from './chart-preferences.ts';
import { profileBadge } from './profile-badge.ts';
import { connectionCombobox, connectionPicker, CONNECTION_PICKER_STYLE } from './connection-combobox.ts';
import { GROUP_TAG_CHART_SOURCE, groupTagEditor } from './group-tag-panel.ts';
import { avatarTone, icon, selectionPanel } from './workspace-ui.ts';
import { connectionTagEditor } from './connection-tag-editor.ts';
import { rawPhoneLabel, SHOW_NUMBERS_KEY } from './reach-out.ts';

const BADGES = `<g id="badge-messenger"><circle r="8" fill="#0a7cff" stroke="#fffdf9" stroke-width="2"/><path d="M-4.6 2.3L-1.2-1.9L1 .4L4.6-2.3L1.2 1.9L-1-.4Z" fill="#fff"/></g>
<g id="badge-instagram"><circle r="8" fill="#d62976" stroke="#fffdf9" stroke-width="2"/><rect x="-3.8" y="-3.8" width="7.6" height="7.6" rx="2.2" fill="none" stroke="#fff" stroke-width="1.3"/><circle r="1.7" fill="none" stroke="#fff" stroke-width="1.3"/></g>
<g id="badge-messages"><circle r="8" fill="#1e8e3e" stroke="#fffdf9" stroke-width="2"/><path d="M-4-3.4h8a1 1 0 0 1 1 1v4.1a1 1 0 0 1-1 1h-4.2l-2.6 2.1v-2.1h-1.2a1 1 0 0 1-1-1v-4.1a1 1 0 0 1 1-1z" fill="#fff"/></g>
<g id="badge-gmail"><circle r="8" fill="#c5221f" stroke="#fffdf9" stroke-width="2"/><rect x="-4.4" y="-3.2" width="8.8" height="6.4" rx="1" fill="#fff"/><path d="M-4.2-2.8L0 .6L4.2-2.8" fill="none" stroke="#c5221f" stroke-width="1.2"/></g>
<g id="badge-whatsapp"><circle r="8" fill="#187b48" stroke="#fffdf9" stroke-width="2"/><path d="M-3-3-1-1l-.6 1L0 1.6l1-.6 2 2C1 6-5-1-3-3Z" fill="#fff"/></g>
<g id="badge-groupme"><circle r="8" fill="#0b72a8" stroke="#fffdf9" stroke-width="2"/><path d="M-1.8-4v8M1.8-4v8M-4-1.8h8M-4 1.8h8" stroke="#fff" stroke-width="1.3"/></g>`;

const CAMERA_ICONS = ['M5 12h14M12 5v14', 'M5 12h14', 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5'];

function groupOnly(node: GraphNode, chats: Map<string, GraphChat>): boolean {
  return !node.groupChat && node.chats.length > 0 && node.chats.every(id => chats.get(id)?.kind === 'group');
}

const connectionsScript = (review = false) => `(()=>{
const host=document.getElementById('connections-map');if(!host)return;
const model=JSON.parse(document.getElementById('connections-data').textContent);
const creationMethods=new Map(model.creationMethods??[]);
if(model.storeBacked)for(const node of model.nodes)if(node.sheetContactKey===null)node.sheetContactKey=node.editKey;
const byId=new Map(),chats=new Map(),photos=new Map(model.photos),namedGroupChats=new Set(model.namedGroupChats);
const portraitURLs=new Map(photos);
const portraitKey=n=>n.portraitKey??n.id;
function syncPortraits(){
 for(const n of model.nodes){if(!n.photo||!portraitURLs.has(n.photo))continue;
 if(window.heartbeatPortrait?.hidden(portraitKey(n)))photos.delete(n.photo);
 else photos.set(n.photo,portraitURLs.get(n.photo));}
}
syncPortraits();
${GROUP_TAG_CHART_SOURCE}
const groupPortrait=${groupPortrait.toString()};
const profileBadge=${profileBadge.toString()};
const avatarTone=${avatarTone.toString()};
const groupOnly=${groupOnly.toString()};
const rawPhoneLabel=${rawPhoneLabel.toString()};
const connectionCombobox=${connectionCombobox.toString()};
const chatChronology=${chatChronology.toString()};
const memberChatActivity=${memberChatActivity.toString()};
const chronology=chatChronology(model.chats,model.timeZone);
const chatDates=new Map(chronology.map(({chat,day,dayOnly,instant},rank)=>[chat.id,{day,dayOnly,instant,rank}]));
const groupContact=chat=>chat.kind==='group'||chat.kind==='shared-email';
const directContact=({chat})=>chat.kind==='one-to-one'||chat.kind==='text';
const contactFallbackDays=new Map(model.contactFallbackDays);
const groupDates=new Map(model.groupDates);
for(const chat of model.chats){
if(chat.unresolved||!groupContact(chat)||!chat.groupActivity)continue;
for(const [id,at] of chat.groupActivity.members){
const dates=groupDates.get(id)??[];
dates.push([chat.id,at,chat.groupMemberMuseAt?.[id]]);groupDates.set(id,dates);}}
let personHistory=new WeakMap(),personContacts=new WeakMap();
const projectNetwork=${connectionNetwork.toString()},groupMemberCount=${groupMemberCount.toString()},mount=${mountConnections.toString()};
const icons=${jsonForHtml(sourceIcons)};
const bands=${jsonForHtml(RINGS.map(({ id }) => ({
  id, label: { today: 'Today', week: '1–6 days', fortnight: '7–13 days', month: '14–29 days',
    older: '30+ days', unknown: 'Age unknown' }[id]
})))};
const ringAges=${jsonForHtml(RINGS.slice(0, -2).map(({ maxAge }) => maxAge))}.concat(Infinity);
const NS='http://www.w3.org/2000/svg';
const detail=document.getElementById('connection-detail'),empty=document.getElementById('connection-empty');
const groupBack=document.getElementById('connection-group-back');
const mobile=matchMedia('(max-width:899px)'),groupDetails=document.getElementById('connection-group-details');
const tagMembers=document.getElementById('connection-tag-members');
const tagGroup=document.getElementById('connection-tag-group'),groupEditor=document.getElementById('tag-group-dialog');
let editedGroup=null;
function closeGroupEditor(){groupEditor.hidden=true;tagGroup.setAttribute('aria-expanded','false');}
function selectTagGroup(id){
if(!tagGroup)return;
if(id!==editedGroup){editedGroup=id;closeGroupEditor();}
tagGroup.hidden=id===null;
}
tagGroup?.addEventListener('click',()=>{
if(!groupEditor.hidden){closeGroupEditor();return;}
groupEditor.hidden=false;tagGroup.setAttribute('aria-expanded','true');
if(window.heartbeatOpenTagGroup)window.heartbeatOpenTagGroup(tagGroup);
else groupEditor.querySelector('a').focus({preventScroll:true});
});
groupEditor?.addEventListener('keydown',e=>{
if(e.key!=='Escape'||e.defaultPrevented||e.isComposing)return;
e.preventDefault();e.stopPropagation();closeGroupEditor();tagGroup.focus({preventScroll:true});
});
const summary=document.getElementById('connection-summary'),content=document.getElementById('connection-content');
const about=document.getElementById('connection-about'),personStatus=document.getElementById('connection-action-status');
${review ? `const link=document.getElementById('link-person'),linkablePeople=new Set(link.dataset.people.split(' '));` : ''}
let graph,layoutKey,selection=null,member=null,selectedSources=null,lastMemberSearch='',openGroupDetails=false;
const dayFormat=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'medium'});
const shortDay=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
const todayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:model.timeZone||'UTC',year:'numeric',month:'2-digit',day:'2-digit'});
const relativeFormat=new Intl.RelativeTimeFormat('en',{numeric:'auto'});
const todayParts=Object.fromEntries(todayFormat.formatToParts(new Date()).map(p=>[p.type,p.value]));
const today=todayParts.year+'-'+todayParts.month+'-'+todayParts.day;
const contactDay=model.ringDay||today,buildInstant=model.buildAt?Date.parse(model.buildAt):Date.now();
const withinBuild=(day,dayOnly,instant)=>day&&day<=contactDay&&(dayOnly||instant<=buildInstant);
const calendarDay=day=>(day.slice(0,4)===todayParts.year?shortDay:dayFormat).format(new Date(day));
const contacted=day=>day?'Contacted '+calendarDay(day):'Contact date unknown';
function relativeAge(day){
const days=(Date.parse(day)-Date.parse(today))/86400000,abs=Math.abs(days);
const [earlier,later]=days>0?[today,day]:[day,today];
const anniversary=later.slice(0,4)+earlier.slice(4);
const civilAnniversary=new Date(anniversary).toISOString().slice(0,10)===anniversary?anniversary:later.slice(0,4)+'-02-28';
const years=Number(later.slice(0,4))-Number(earlier.slice(0,4))-Number(later<civilAnniversary);
return years?relativeFormat.format(Math.sign(days)*years,'year'):
abs>=7?relativeFormat.format(Math.sign(days)*Math.floor(abs/7),'week'):relativeFormat.format(days,'day');}
// Dismissed chart notes persist in this browser; the notes stay in the page and "Show chart notes" restores them.
const NOTES_KEY='heartbeat.dismissedNotes.v1',explainers=[...document.querySelectorAll('[data-explainer]')],restoreNotes=document.getElementById('explainers-restore');
let dismissed=[];try{const v=JSON.parse(localStorage.getItem(NOTES_KEY)||'[]');if(Array.isArray(v))dismissed=v.filter(x=>typeof x==='string');}catch(e){}
function showNotes(){for(const el of explainers)el.hidden=dismissed.includes(el.dataset.explainer);restoreNotes.hidden=!explainers.some(el=>el.hidden);}
function saveNotes(){try{localStorage.setItem(NOTES_KEY,JSON.stringify(dismissed));}catch(e){}}
for(const button of document.querySelectorAll('[data-dismiss]'))button.addEventListener('click',()=>{
dismissed=[...new Set([...dismissed,button.dataset.dismiss])];saveNotes();showNotes();restoreNotes.focus();});
restoreNotes.addEventListener('click',()=>{const first=explainers.find(el=>el.hidden);dismissed=[];saveNotes();showNotes();
if(first)first.querySelector('[data-dismiss]').focus();});
showNotes();
// Hide/combine choices persist in this browser as one-way name tags, never names.
const KEY=${JSON.stringify(LEGACY_CHART)},preferences=window.heartbeatChartPreferences;
const canon=s=>String(s).normalize('NFKC').trim().replace(/\\s+/g,' ').toLocaleLowerCase('en-US');
function tag(s,exact=false){let a=0xdeadbeef,b=0x41c6ce57;for(const ch of exact?String(s):canon(s)){const c=ch.codePointAt(0);a=Math.imul(a^c,2654435761);b=Math.imul(b^c,1597334677);}
a=Math.imul(a^(a>>>16),2246822507)^Math.imul(b^(b>>>13),3266489909);b=Math.imul(b^(b>>>16),2246822507)^Math.imul(a^(a>>>13),3266489909);
return (b>>>0).toString(36)+'-'+(a>>>0).toString(36);}
// Gmail header labels are presentation only; saved edits and name-rule exports keep the original mailbox key.
const editTag=n=>n.editKey?'sheet:'+tag(n.editKey,true):tag(n.editLabel??n.label);
const businessTag=n=>!n.editKey&&n.businessTag||editTag(n);
const lineDefaults={direct:true,text:true,group:false};
const blankEdits=()=>({hide:[],show:[],combine:[],business:[],person:[],lines:{...lineDefaults}});
let edits=blankEdits();
const readEdits=preferences.read;
try{edits=readEdits();}catch(e){}
const note=document.getElementById('edits-note');
let saved=JSON.stringify(edits);
function save(rollback){try{
const next=preferences.write(JSON.parse(saved),edits);
const identitiesChanged=JSON.stringify(next.combine)!==JSON.stringify(edits.combine);
edits=next;
if(identitiesChanged){replayCombines();queueMicrotask(notifyIdentities);}
personLine.checked=edits.lines.direct;
saved=JSON.stringify(edits);return true;}
catch(e){if(model.storeBacked||rollback){edits=JSON.parse(rollback??saved);note.textContent='Could not save chart changes.';return false;}
note.textContent='Chart changes not saved.';return true;}}
const without=(list,t)=>list.filter(x=>x!==t);
const labelOf=new Map(model.nodes.map(n=>[editTag(n),n.editLabel??n.label]));
const platformLabel=new Map(icons.map(({platform,label})=>[platform,label]));
const order=['today','week','fortnight','month','older','unknown'];
const older=n=>n.ring==='older'||n.ring==='unknown';
const newer=(a,b)=>{const x=order.indexOf(a.ring),y=order.indexOf(b.ring);return x<y||(x===y&&(a.lastActivity||'')>(b.lastActivity||''));};
const absorbed=new Map();
const threadOnly=n=>n.groupChat||n.kind==='text'&&n.platforms.length===1&&n.platforms[0]==='whatsapp';
const live=()=>[...byId.values()].filter(x=>!threadOnly(x)&&!absorbed.has(x.id));
let peopleByTag;
const named=t=>peopleByTag?peopleByTag.get(t)??[]:live().filter(x=>editTag(x)===t);
// Mirrors the model's guards: evidence of two different people is never overridden by a browser combine.
function differ(n,T){if(n.legacyPhotoPairing&&T.legacyPhotoPairing&&n.legacyPhotoPairing!==T.legacyPhotoPairing)return 'they have different saved photo pairings';
if(n.sheetContactKey&&T.sheetContactKey&&n.sheetContactKey!==T.sheetContactKey)return 'they have distinct Sheet Contact IDs';
if(n.chats.some(c=>T.chats.includes(c)))return 'they are both in one chat';
const r=new Set(n.reportedOn||[]);if((T.reportedOn||[]).some(p=>r.has(p)))return 'they have different profiles on one platform';
if(n.confirmed&&T.confirmed)return 'each is a different person you confirmed';return '';}
function combineGroup(a,t){
const ns=named(a),ts=named(t);
if(!ns.length||!ts.length)return {};
const picked=[...ns,...ts],keys=new Set(picked.filter(n=>!n.nameMissing).map(n=>tag(n.label)));
const matches=live().filter(n=>!n.isOwner&&(!n.nameMissing&&keys.has(tag(n.label))||n.observedNameTags?.some(k=>keys.has(k))));
let sheet=matches.filter(n=>n.sheetContactKey),one=new Set(sheet.map(n=>n.sheetContactKey)).size<2&&!matches.some(n=>n.sharedName);
if(!one)sheet=sheet.filter(n=>picked.includes(n));
const ks=sheet.map(n=>n.sheetContactKey),anchor=sheet.flatMap(n=>[...n.sheetAddressKeys??[],...n.addressKeys??[]]),
clash=(x=[],y=[])=>['email:','phone:'].some(p=>{const l=x.filter(k=>k.startsWith(p)),r=y.filter(k=>k.startsWith(p));return l.length&&r.length&&!l.some(k=>r.includes(k));}),
unbound=picked.filter(n=>!n.sheetContactKey),
bad=(n,w=anchor)=>clash(n.addressKeys,w)||n.rejectedSheetLinks?.some(k=>ks.includes(k));
if(!picked.some(n=>n.sheetContactKey)&&unbound.some(n=>bad(n)))sheet=[];
if(!sheet.length&&(ns.length!==1||ts.length!==1))return {why:'more than one person has that name'};
const w=[...anchor,...unbound.flatMap(n=>n.addressKeys??[])],loose=sheet.length&&one?matches.filter(n=>!picked.includes(n)&&!n.sheetContactKey&&!bad(n,w)):[];
const people=[...new Set([...picked,...sheet,...loose.filter(n=>!loose.some(o=>o!==n&&clash(n.addressKeys,o.addressKeys)))])],target=sheet.find(n=>ts.includes(n))??sheet[0]??ts[0];
if(people.length===1)return {};
if(people.some(n=>n.isOwner))return {why:'one entry is your own'};
if(sheet.length){if(people.some(n=>n.keepSeparate))return {why:'one entry must be kept separate'};
if(people.some(n=>hiddenNow(n)||bizNow(n)))return {why:'one entry is hidden or marked as a business'};
if(sheet.some(n=>model.rejectedSheetLinks?.includes(n.sheetContactKey))||unbound.some(n=>n.rejectedSheetLinks?.some(k=>ks.includes(k))))return {why:'you marked this as not the same person'};
if(unbound.some((n,i)=>clash(n.addressKeys,anchor)||unbound.slice(0,i).some(o=>clash(n.addressKeys,o.addressKeys))))return {why:'they have different emails or phones'};
if(new Set(people.filter(n=>n.photo&&n.photoSource!=='contacts').map(n=>n.photo)).size>1)return {why:'they have different photos'};}
for(const [i,n] of people.entries())for(let j=0;j<i;j++){
const why=differ(n,people[j]);if(why)return {why};}
return {people,target};}
let blocked=0;
function replayCombines(){
peopleByTag=null;
personHistory=new WeakMap();
personContacts=new WeakMap();
byId.clear();for(const n of [...model.nodes,...model.groups])byId.set(n.id,n);
chats.clear();for(const c of model.chats)chats.set(c.id,{...c,members:c.members.slice()});
absorbed.clear();blocked=0;
// Keep the newer record's ID and recency; decide the whole group before changing any node.
for(const [a,t] of edits.combine){
const {people,target,why}=combineGroup(a,t);
if(why){blocked++;continue;}
if(!people)continue;
let T=target;
for(const n of people){if(n===target)continue;
const keep=newer(n,T)?n:T,other=keep===n?T:n,platforms=[...new Set([...T.platforms,...n.platforms])];
const kind=[keep.kind,other.kind].includes('direct')?'direct':[keep.kind,other.kind].includes('text')?'text':keep.kind;
const sheetContactKey=T.sheetContactKey??n.sheetContactKey;
const keepPortrait=!sheetContactKey||T.sheetContactKey===sheetContactKey;
// A browser-only combine cannot verify an identity for Sheet edits.
const inferredSheetLink=sheetContactKey&&![T,n].every(person=>person.sheetContactKey===sheetContactKey&&!person.inferredSheetLink);
const merged={...keep,label:T.label,nameMissing:T.nameMissing,editLabel:T.editLabel,editKey:T.editKey??n.editKey,businessTag:T.businessTag,sheetContactKey,inferredSheetLink,initials:T.initials,photo:keepPortrait?T.photo:null,photoSource:keepPortrait?T.photoSource:undefined,portraitKey:portraitKey(T),legacyPhotoPairing:n.legacyPhotoPairing||T.legacyPhotoPairing,ownerHousehold:n.ownerHousehold||T.ownerHousehold,kind,chats:[...new Set([...keep.chats,...other.chats])],
nameMatchedChats:[...new Set([...(n.nameMatchedChats??[]),...(T.nameMatchedChats??[])])],
exactNameMatchedChats:[...new Set([...(n.exactNameMatchedChats??[]),...(T.exactNameMatchedChats??[])])],
observedNameTags:[...new Set([...(n.observedNameTags??[]),...(T.observedNameTags??[])])],
addressKeys:[...new Set([...(n.addressKeys??[]),...(T.addressKeys??[])])],sheetAddressKeys:T.sheetAddressKeys??n.sheetAddressKeys,sharedName:n.sharedName||T.sharedName,
rejectedSheetLinks:[...new Set([...(n.rejectedSheetLinks??[]),...(T.rejectedSheetLinks??[])])],
isOwner:n.isOwner||T.isOwner,reportedOn:[...new Set([...(n.reportedOn||[]),...(T.reportedOn||[])])],confirmed:!!(n.confirmed||T.confirmed),
platforms,platformLabels:platforms.map(p=>platformLabel.get(p)),combined:[...(T.combined||[]),...(n.combined||[])],
connectionIds:[...(n.connectionIds??[n.id]),...(T.connectionIds??[T.id])],
unmatchedAddresses:[...(n.unmatchedAddresses??[]),...(T.unmatchedAddresses??[])],
identityNote:target.sheetContactKey?'Confirmed: same person. '+target.identityNote:
'Combined with '+n.label+'. '+T.identityNote};
byId.set(keep.id,merged);absorbed.set(other.id,keep.id);
for(const id of other.chats){const c=chats.get(id);c.members=[...new Set(c.members.map(m=>m===other.id?keep.id:m))];}
T=merged;}
T.combined.push([a,t]);}
const people=live();
peopleByTag=new Map();
for(const n of people){const t=editTag(n);if(!peopleByTag.has(t))peopleByTag.set(t,[]);peopleByTag.get(t).push(n);}
for(const n of byId.values())if(!absorbed.has(n.id))indexHistory(n);
samePicker.setChoices(people.sort((a,b)=>a.label.localeCompare(b.label)).map(n=>pickerChoice(n)));
samePicker.reset();
}
const hiddenNow=n=>{if(threadOnly(n))return false;const t=editTag(n);return edits.hide.includes(t)||(!!n.hidden&&!edits.show.includes(t));};
const sourceBasis=n=>preferences.directoryBasis(businessTag(n),n.business);
const businessState=n=>preferences.businessState(edits,businessTag(n),sourceBasis(n));
const bizNow=n=>!threadOnly(n)&&businessState(n).active;
function refreshChartEdits(notify=true){
try{
const current=readEdits(),snapshot=JSON.stringify(current);
if(snapshot!==saved){edits=current;saved=snapshot;replayCombines();personLine.checked=edits.lines.direct;filter();if(notify)notifyIdentities();}
return true;
}catch(e){note.textContent='Could not check chart choices. Business choice unchanged.';return false;}}
function uniqueChartPerson(tags){
const matches=tags.flatMap(t=>named(t));
return matches.length===1?matches[0]:null;}
window.heartbeatChartBusiness=tags=>{
const n=uniqueChartPerson(tags);
if(!n)return null;
const t=businessTag(n),state=businessState(n);
return {...state,
change(on){if(!refreshChartEdits())return null;
const current=uniqueChartPerson(tags);
if(!current||businessTag(current)!==t||bizNow(current)!==state.active)return null;
return preferences.directoryChoice(t,sourceBasis(current)).change(on);}};};
const same=document.getElementById('connection-same'),combineNote=document.getElementById('combine-note');
const selectedPerson=()=>byId.get(member||selection),name=document.getElementById('connection-name');
const personData=n=>window.heartbeatConnectionPerson?.(n.connectionIds??[n.id]);
function pickerChoice(n,rosterLabel){
const methods=personData(n)?.methods;
const mailbox=n.editLabel?.includes('@')&&n.editLabel!==n.label?n.editLabel:null;
return {id:n.id,label:n.label,detail:[n.groupChat?'Group chat':null,n.nameMissing?'No name yet':null,n.platformLabels.join(' / '),
contacted(sourceView(n).lastActivity),rosterLabel,mailbox].filter(Boolean).join(' · '),
methods:[...new Set([...(methods??[]).map(method=>decodeURIComponent(method.href.slice(method.href.indexOf(':')+1))),
...(n.unmatchedAddresses??[]).map(address=>address.value)])].filter(method=>method!==mailbox)};}
const samePicker=connectionCombobox(same,id=>{samePicker.reset();applySamePerson(id);},
id=>id!==selectedPerson()?.id&&!absorbed.has(id)&&!hiddenNow(byId.get(id)));
const activeChats=n=>n.chats.map(id=>chats.get(id)).filter(c=>!selectedSources||selectedSources.has(c.platform));
function indexHistory(n){
const nameMatches=new Set(n.nameMatchedChats);
const exactNameMatches=new Set(n.exactNameMatchedChats);
const rows=n.chats.map(id=>{
const chat=chats.get(id),date=chatDates.get(id);
if(n.groupChat||!chat.sharedGroupActivity)return {...date,chat,nameMatched:nameMatches.has(id)&&!exactNameMatches.has(id)};
// Reconciled groups date each person only from the roster that listed them.
let latest=null;
for(const member of n.connectionIds??[n.id]){
const activity=memberChatActivity(chat,member);
if(activity?.at&&(!latest||Date.parse(activity.at)>Date.parse(latest.at)))latest=activity;}
const own=!latest?{day:null,dayOnly:false,instant:NaN}:latest.sourceLocalDay?
{day:latest.at.slice(0,10),dayOnly:latest.at.length===10,instant:Date.parse(latest.at)}:
latest.at===chat.latest?date:chatChronology([{...chat,latest:latest.at}],model.timeZone)[0];
return {...date,chat,day:own.day,dayOnly:own.dayOnly,instant:own.instant,nameMatched:nameMatches.has(id)&&!exactNameMatches.has(id)};});
const dates=[],verified=new Map();
if(!n.groupChat&&!n.isOwner)for(const id of n.connectionIds??[n.id])for(const [chatId,at,museAt] of groupDates.get(id)??[]){
const instant=Date.parse(museAt??at);
if(!Number.isFinite(instant))continue;
const dayOnly=/^\\d{4}-\\d\\d-\\d\\d$/.test(at);
const p=dayOnly?null:Object.fromEntries(todayFormat.formatToParts(instant).map(part=>[part.type,part.value]));
const day=dayOnly?at:p.year+'-'+p.month+'-'+p.day;
const previous=verified.get(chatId);
if((museAt?instant<=buildInstant:withinBuild(day,dayOnly,instant))&&(!previous||instant>previous.instant)){
verified.set(chatId,{day,dayOnly:dayOnly&&!museAt,chat:chats.get(chatId),instant});}
else if(!verified.has(chatId))verified.set(chatId,null);}
// Like savedGroupDates, do not substitute the room date for a member's future date.
for(const row of rows){
const {day,dayOnly,chat,instant}=row;
if(chat.memberDatesOnly&&!n.groupChat){
const own=verified.get(chat.id);
Object.assign(row,own||{day:null,dayOnly:false,instant:NaN});}
if(chat.unresolved)continue;
if(verified.has(chat.id)){
const own=verified.get(chat.id);
if(own)dates.push(own);
verified.delete(chat.id);continue;}
if(chat.memberDatesOnly&&!n.groupChat)continue;
if(chat.latestMuseAt?day&&Date.parse(chat.latestMuseAt)<=buildInstant:withinBuild(day,dayOnly,instant)){
dates.push({day,dayOnly,chat,instant});
}else{
const fallback=contactFallbackDays.get(chat.id);
if(withinBuild(fallback,true))dates.push({day:fallback,dayOnly:true,chat});}}
for(const own of verified.values())if(own)dates.push(own);
dates.sort((a,b)=>b.day.localeCompare(a.day)||Number(a.dayOnly)-Number(b.dayOnly)||(a.dayOnly?0:b.instant-a.instant));
personContacts.set(n,dates);
personHistory.set(n,rows.sort((a,b)=>!a.day||!b.day?Number(!a.day)-Number(!b.day)||a.rank-b.rank:
b.day.localeCompare(a.day)||Number(a.dayOnly)-Number(b.dayOnly)||(a.dayOnly?0:b.instant-a.instant)||a.rank-b.rank));}
function historyFor(n){
const rows=personHistory.get(n);
return selectedSources?rows.filter(row=>selectedSources.has(row.chat.platform)):rows;
}
const allNodeSources=n=>!selectedSources||n.platforms.every(p=>selectedSources.has(p));
function lastContact(n){
let latest;
for(const row of personContacts.get(n)){
if(latest&&row.day!==latest.day)break;
if(selectedSources&&!selectedSources.has(row.chat.platform))continue;
if(!latest){latest=row;if(directContact(row))break;}
else if(directContact(row)){
// A direct chat wins a tie only if the within-day order is unknown or equal.
if(row.dayOnly||latest.dayOnly||row.instant===latest.instant)return row;
break;
}}
return latest;
}
function sourceView(n){
const dated=lastContact(n);
const allSources=allNodeSources(n);
const age=dated?(Date.parse(contactDay)-Date.parse(dated.day))/86400000:NaN;
const idx=ringAges.findIndex(max=>age<=max),ring=idx<0?bands.at(-1):bands[idx];
const recency={ring:ring.id,ringLabel:ring.label,lastActivity:dated?.day??null};
if(allSources)return n.ring===recency.ring&&n.lastActivity===recency.lastActivity?n:{...n,...recency};
const selected=activeChats(n),platforms=n.platforms.filter(p=>selectedSources.has(p));
const kinds=selected.map(c=>c.kind),kind=kinds.includes('one-to-one')?'direct':kinds.includes('text')?'text':
kinds.includes('group')||kinds.includes('shared-email')?'group':'unknown';
return {...n,...recency,kind,platforms,platformLabels:platforms.map(p=>platformLabel.get(p))};
}
function contactSummary(n){
const row=lastContact(n);
if(!row)return 'Contact date unknown';
const {chat,day}=row;
const label='Last contacted '+calendarDay(day);
const channel=platformLabel.get(chat.platform);
if(chat.kind==='shared-email')return label+' · group email';
if(chat.kind==='group')return namedGroupChats.has(chat.id)?label+' in '+chat.label:label+' · '+channel+' group chat';
return label+' on '+channel;
}
function pill(container,value,icon){
const item=document.createElement('span');item.className='ui-chip ui-chip-plain';item.title=value;
if(icon)item.append(icon);
item.append(value);container.append(item);}
function sourceIcon(platform){const svg=document.createElementNS(NS,'svg'),use=document.createElementNS(NS,'use');
svg.setAttribute('class','source-icon');svg.setAttribute('width','18');svg.setAttribute('height','18');
svg.setAttribute('viewBox','-10 -10 20 20');svg.setAttribute('aria-hidden','true');
use.setAttribute('href','#badge-'+platform);svg.append(use);return svg;}
function appendReportedTextNames(container,chat,personId){
const names=[...new Set((chat.reportedTextNames??[]).filter(([id])=>livePersonId(id)===personId).map(([,name])=>name))];
if(names.length){
const note=document.createElement('small');note.className='connection-chat-alias';
note.textContent='Names reported by Muse: '+names.join(', ');container.append(note);}
}
function chatRow({chat,day,nameMatched},personId){
const item=document.createElement('li'),caption=document.createElement('div');
const platform=sourceIcon(chat.platform);platform.setAttribute('role','img');
platform.setAttribute('aria-label',platformLabel.get(chat.platform));platform.removeAttribute('aria-hidden');
const title=document.createElement('span');
title.textContent=chat.kind==='one-to-one'?'Direct':chat.kind==='shared-email'?'Email with multiple recipients':
chat.kind==='text'?'Unlinked conversation':chat.kind!=='group'?'Chat':chat.label==='Members unknown'?'Group chat':chat.label;
title.className='connection-chat-title';title.title=title.textContent;caption.append(title);
if(chat.kind==='group'){
const count=document.createElement('small');count.textContent=groupMemberCount(chat).wording;caption.append(count);}
for(const name of chat.otherGroupNames??[]){
const alias=document.createElement('small');alias.className='connection-chat-alias';alias.textContent='Also called '+name;caption.append(alias);}
appendReportedTextNames(caption,chat,personId);
if(nameMatched){const note=document.createElement('small');note.textContent='Matched by name';caption.append(note);}
item.append(platform,caption);
if(day){
const age=document.createElement('time');age.dateTime=day;age.textContent=relativeAge(day);
age.title=calendarDay(day);item.append(age);}
return item;
}
let paintFrame=0,lastPerson=null;
const verifiedSheetKey=n=>n?.inferredSheetLink?null:n?.sheetContactKey;
function livePersonId(id){
while(absorbed.has(id))id=absorbed.get(id);
return id;
}
const memberSheetKey=id=>verifiedSheetKey(byId.get(livePersonId(id)));
function drawTags(n,person,link){
const tags=document.getElementById('connection-tags');
tags.replaceChildren();
const taggable=!threadOnly(n)&&!bizNow(n);
if(taggable)for(const tag of person?.tags??[])pill(tags,tag);
let localTags=[];
if(groupTagChart&&taggable){
try{const local=groupTagChart.tags(n.connectionIds??[n.id]);
localTags=local.explicit;
for(const tag of local.explicit) pill(tags,tag);
for(const {tag,via} of local.inherited){pill(tags,tag+' (inherited)');tags.lastElementChild.classList.add('inherited');
tags.lastElementChild.title='Inherited from '+via.join(', ');}}
catch{personStatus.textContent='Saved chart tags could not be read.';}}
document.getElementById('connection-tag-row').hidden=!!threadOnly(n);
if(!tags.childElementCount&&!threadOnly(n))tags.textContent='No tags yet';
const observed=creationMethods.get(n.id);
const candidate=taggable&&!n.isOwner&&!n.sheetContactKey&&!n.combined&&!n.keepSeparate&&observed?
 {key:n.id,name:n.label,...observed,connection:n.id}:null;
window.heartbeatShowConnectionTags?.(n.id,verifiedSheetKey(n),taggable,
link,localTags,!!n.combined,n.groupChat??null,${review ? 'linkablePeople' : 'null'},memberSheetKey,candidate);
}
function paint(){cancelAnimationFrame(paintFrame);
const active=member||selection;
const browseGroup=mobile.matches&&!member&&!!byId.get(selection)?.groupChat&&!openGroupDetails;
groupDetails.hidden=!browseGroup;
if(browseGroup){const label='Group details: '+byId.get(selection).label;
groupDetails.querySelector('span').textContent=label;groupDetails.title=label;
selectTagGroup(null);detail.hidden=true;empty.hidden=true;
window.heartbeatShowConnectionTags?.(null,null,false);
window.heartbeatHideWorkspaceInspector?.(detail);return;}
if(!active){lastPerson=null;selectTagGroup(null);detail.hidden=true;empty.hidden=false;detail.removeAttribute('aria-busy');
window.heartbeatShowConnectionTags?.(null,null,false);
window.heartbeatHideWorkspaceInspector?.(detail);return;}
const n=byId.get(active),person=personData(n),history=historyFor(n);
const changed=active!==lastPerson;
name.textContent=n.label;groupBack.hidden=!member;
if(n.nameMissing){const mark=document.createElement('small');mark.className='muted no-name';mark.textContent='No name yet';name.append(' ',mark);}
const badge=profileBadge(n.initials,n.groupChat?null:photos.get(n.photo));
badge.classList.add('ui-avatar','ui-tone-'+avatarTone(n.label));
if(n.groupChat){const portrait=groupPortrait(groupMembers(chats.get(n.groupChat)),photos,n,'detail-portrait-'+n.id);if(portrait)badge.append(portrait);}
document.getElementById('connection-avatar').replaceChildren(badge);
if(changed)detail.querySelector('[data-wrong-photo]').parentElement.querySelector('[role=status]').textContent='';
window.heartbeatPortrait?.action(detail,n.groupChat?null:portraitKey(n),portraitURLs.get(n.photo));
const sources=document.getElementById('connection-platforms');
sources.replaceChildren();
for(const {platform,label} of icons){
if(n.platforms.includes(platform)&&(!selectedSources||selectedSources.has(platform)))pill(sources,label,sourceIcon(platform));}
const route=groupTagChart?.routes.get(n.groupChat);
selectTagGroup(n.groupChat??null);
if(tagMembers){tagMembers.hidden=!route;if(route)tagMembers.hash='tag-group='+route;}
summary.textContent=contactSummary(n);
if(changed){lastPerson=active;about.open=false;
about.firstElementChild.textContent=n.groupChat?'Group details':'Contact details';}
const dataNote=document.getElementById('connection-data-note');
dataNote.textContent=!model.timeZone&&history.some(row=>row.day&&!row.dayOnly)?'Dates in UTC.':'';dataNote.hidden=!dataNote.textContent;
detail.hidden=false;empty.hidden=true;
window.heartbeatShowWorkspaceInspector?.(detail,null,host.contains(document.activeElement)||document.activeElement===search);
const actions=document.getElementById('connection-reach-actions');
actions.replaceChildren();personStatus.textContent='';
sources.parentElement.hidden=!sources.children.length;
window.heartbeatRenderConnectionActions?.(person,actions,message=>{personStatus.textContent=message;},
threadOnly(n)?null:{tag:businessTag(n),basis:sourceBasis(n),name:n.label,id:'connection-business'});
{const a=document.getElementById('connection-contact'),k=n.groupChat||threadOnly(n)||bizNow(n)?null:verifiedSheetKey(n),
f=()=>window.heartbeatDrawContactInfo?.(a,k)||(a.hidden=true);a.hidden=true;
if(window.heartbeatDrawContactInfo||!k)f();else addEventListener('DOMContentLoaded',f,{once:true});}
${review ? `const linkIds=(n.connectionIds??[n.id]).filter(id=>linkablePeople.has(id));
link.hidden=!!n.groupChat||bizNow(n)||linkIds.length!==1;if(!link.hidden)link.hash=linkIds[0];
` : ''}
drawTags(n,person,${review ? 'link' : 'null'});
const review=document.getElementById('connection-link-review');
const shownPlatforms=n.platforms.filter(p=>!selectedSources||selectedSources.has(p));
review.hidden=${review ? '!link.hidden||' : ''}model.storeBacked||!!n.sheetContactKey||!(n.editLabel?.includes('@')||n.naming==='raw-address'&&n.label.includes('@'))||
shownPlatforms.length!==1||shownPlatforms[0]!=='gmail';
const tools=document.getElementById('connection-person-tools'),hide=document.getElementById('connection-hide');
tools.hidden=hide.hidden=!!threadOnly(n);
if(changed){tools.open=false;samePicker.reset();}
if(!threadOnly(n)){
const many=named(editTag(n)).length;same.disabled=many>1;combineNote.hidden=many<2;
combineNote.textContent=many>1?many+' people have this name, so combining by name is unavailable for them.':'';
hide.textContent=many>1?'Hide everyone with this name ('+many+')':'Hide from chart';
document.getElementById('connection-separate').hidden=!n.combined;}
if(!n.groupChat&&(changed||content.hidden)){content.hidden=true;detail.setAttribute('aria-busy','true');
paintFrame=requestAnimationFrame(()=>{paintFrame=requestAnimationFrame(fill);});}
else fill();
function fill(){
content.hidden=false;detail.removeAttribute('aria-busy');
const dated=[],undated=[];
for(const row of history)(row.day?dated:undated).push(chatRow(row,n.id));
document.getElementById('connection-chats').replaceChildren(...dated);
document.getElementById('connection-undated').replaceChildren(...undated);
document.getElementById('connection-unknown').hidden=!undated.length;
document.getElementById('connection-chat-section').hidden=!history.length;
const members=document.getElementById('connection-members');members.replaceChildren();
document.getElementById('connection-member-section').hidden=!n.groupChat;
if(n.groupChat){const gc=chats.get(n.groupChat),listed=groupMembers(gc);
const count=groupMemberCount(gc);
const roster=gc.membersKnown===false?'Members not linked yet':gc.memberDatesOnly?listed.length+' seen in saved chats':
listed.length+(listed.length===1?' member listed':' members listed');
document.getElementById('connection-member-count').textContent=gc.membersKnown!==false&&count.text===String(listed.length)
?count.wording:count.wording+' · '+roster;
for(const person of listed){
const item=document.createElement('li'),button=document.createElement('button');button.type='button';button.className='ui-row';button.dataset.member=person.id;button.textContent=person.label;
button.addEventListener('click',()=>{member=person.id;paint();name.focus();});
item.append(button);appendReportedTextNames(item,gc,person.id);members.append(item);}
if(gc.unlinkedMembers!==undefined&&gc.unlinkedMembers!==0){const item=document.createElement('li');
item.className='muted';
item.textContent=gc.unlinkedMembers===null?'The total number of members is unknown.':
gc.unlinkedMembers+(gc.unlinkedMembers===1?' other member not named':' other members not named');members.append(item);}}
}}
groupDetails.addEventListener('click',()=>{openGroupDetails=true;paint();});
mobile.addEventListener('change',()=>{if(byId.get(selection)?.groupChat&&!member)paint();});
groupBack.addEventListener('click',()=>{const previous=member;member=null;openGroupDetails=true;paint();
const button=[...document.querySelectorAll('#connection-members button')].find(b=>b.dataset.member===previous);
(button||name).focus();});
if(groupTagChart){
window.addEventListener('storage',e=>{if(e.key===groupTagChart.scope||e.key===null)paint();});
window.addEventListener('pageshow',e=>{if(e.persisted)paint();});}
const checks=[...document.querySelectorAll('[data-platform-filter]')],search=document.getElementById('connection-search'),showBiz=document.getElementById('business-filter');
const tagFilter=document.getElementById('graph-tag-filter');
let tagMatches=new Set(),tagRefreshQueued=false;
const matchingTagNodes=tag=>new Set([...byId.values()].filter(n=>
  window.heartbeatConnectionMatchesTag?.(n.sheetContactKey,n.combined?null:n.id,tag)).map(n=>n.id));
if(tagFilter){
const choices=window.heartbeatConnectionTagChoices?.()??[];
for(const [key,label] of choices)tagFilter.add(new Option(label,key));
tagFilter.closest('label').hidden=!choices.length;}
const showOlder=document.getElementById('older-filter'),olderNote=document.getElementById('older-note');
const OLDER_KEY='heartbeat.showOlderContacts.v1';
let olderEnabled=false;
let focusId=null,focusGroups,undoCombine,lastOptions,drawnIds=new Set();
const searchOptions=document.getElementById('connection-options');
const undo=document.getElementById('connection-undo');
const cameraIcons=${jsonForHtml(CAMERA_ICONS)};
function readOlder(){
try{olderEnabled=localStorage.getItem(OLDER_KEY)==='true';}
catch(e){note.textContent='Could not read the older contacts setting.';}
showOlder.checked=olderEnabled;}
readOlder();
showOlder.addEventListener('change',()=>{
focusId=null;olderEnabled=showOlder.checked;
try{localStorage.setItem(OLDER_KEY,String(olderEnabled));}
catch(e){note.textContent='Older contacts setting not saved.';}
filter();});
// People known only by a phone number stay off the chart until the owner shows them; groups keep their counts.
const showNumbers=document.getElementById('unsaved-filter'),NUMBERS_KEY=${JSON.stringify(SHOW_NUMBERS_KEY)};
let numbersEnabled=false;
function readNumbers(){
try{numbersEnabled=localStorage.getItem(NUMBERS_KEY)==='true';}
catch(e){note.textContent='Could not read the unsaved numbers setting.';}
showNumbers.checked=numbersEnabled;}
readNumbers();
showNumbers.addEventListener('change',()=>{
focusId=null;numbersEnabled=showNumbers.checked;
try{localStorage.setItem(NUMBERS_KEY,String(numbersEnabled));}
catch(e){note.textContent='Unsaved numbers setting not saved.';}
filter();document.dispatchEvent(new Event('heartbeat-unsaved-numbers'));});
// Hiding group chats draws their members as people at their usual rings instead.
const showGroups=document.getElementById('group-chat-filter'),GROUPS_KEY='heartbeat.showGroupChats.v1';
let groupsEnabled=true;
function readGroups(){
try{groupsEnabled=localStorage.getItem(GROUPS_KEY)!=='false';}
catch(e){note.textContent='Could not read the group chats setting.';}
showGroups?.setAttribute('aria-pressed',String(groupsEnabled));}
readGroups();
showGroups?.addEventListener('click',()=>{
focusId=null;groupsEnabled=!groupsEnabled;showGroups.setAttribute('aria-pressed',String(groupsEnabled));
try{localStorage.setItem(GROUPS_KEY,String(groupsEnabled));}
catch(e){note.textContent='Group chats setting not saved.';}
filter();});
const message=document.getElementById('connections-error');
const personLine=document.querySelector('[data-line-filter][value="direct"]');
personLine.checked=edits.lines.direct;
personLine.addEventListener('change',()=>{
edits.lines.direct=personLine.checked;if(!save())personLine.checked=edits.lines.direct;filter();});
function lists(){const hidden=live().filter(hiddenNow).sort((x,y)=>x.label.localeCompare(y.label));
document.getElementById('hidden-count').textContent=String(hidden.length);
document.getElementById('hidden-list').replaceChildren(...hidden.map(n=>{const item=document.createElement('li'),b=document.createElement('button');
b.type='button';b.className='ui-chip ui-chip-plain';b.textContent='Show';b.addEventListener('click',()=>{const t=editTag(n);edits.hide=without(edits.hide,t);
if(n.hidden&&!edits.show.includes(t))edits.show.push(t);if(save()){filter();notifyIdentities();}});item.append(n.label+' ',b);return item;}));
const combos=edits.combine.filter(([a,t])=>labelOf.has(a)&&labelOf.has(t));
document.getElementById('combined-heading').hidden=!combos.length;
document.getElementById('combined-list').replaceChildren(...combos.map(([a,t])=>{const item=document.createElement('li'),b=document.createElement('button');
b.type='button';b.className='ui-chip ui-chip-plain';b.textContent='Separate again';b.addEventListener('click',()=>{edits.combine=edits.combine.filter(x=>x[0]!==a);saveCombines();});
item.append(labelOf.get(a)+' → '+labelOf.get(t)+' ',b);return item;}));
const stuck=document.getElementById('combine-blocked');stuck.hidden=!blocked;
stuck.textContent=blocked+' saved combine(s) were not applied because more than one person now has that name or the entries show different people.';
const people=live(),chartedTags=new Set(people.map(editTag)),shown=new Set();
const firms=people.filter(n=>{const t=preferences.canonicalBusinessTag(businessTag(n));if(!bizNow(n)||shown.has(t))return false;shown.add(t);return true;});
preferences.renderBusinessList(firms.map(n=>{const item=document.createElement('li'),state=businessState(n);
item.append(n.label+' ');const reason=document.createElement('small');reason.textContent=state.basis;item.append(reason);
const b=document.createElement('button');b.type='button';b.className='ui-chip ui-chip-plain';b.textContent='Not a business';b.addEventListener('click',()=>changeChartBusiness(n,false));
item.append(b);return {label:n.label,item};}),edits,chartedTags);preferences.renderProbable(edits);}
const shownPerson=n=>!absorbed.has(n.id)&&!hiddenNow(n)&&(showBiz.checked||!bizNow(n))&&
 !(n.sheetContactKey&&window.heartbeatSheetMerged?.keys.has(n.sheetContactKey));
const numberOnly=n=>!n.groupChat&&!n.isOwner&&rawPhoneLabel(n.label);
const eligible=n=>shownPerson(n)&&(numbersEnabled||!numberOnly(n));
const groupMembers=chat=>chat.members.map(id=>byId.get(id)).filter(n=>n&&eligible(n));
// Graphiti accepts data images, not file-relative URLs. Add only our published local assets to its existing marks.
function localPortrait(id){const uri=photos.get(byId.get(id)?.photo);return uri?.startsWith('photos/')?uri:null;}
function paintChartTags(){
if(!window.heartbeatConnectionHasTags)return;
const isTagged=node=>node&&!node.groupChat&&!bizNow(node)&&window.heartbeatConnectionHasTags(node.sheetContactKey,node.combined?null:node.id);
for(const mark of host.querySelectorAll('[data-network-node]')){
const node=byId.get(mark.dataset.networkNode),prior=mark.querySelector('.connection-tag-mark');
if(!isTagged(node)){prior?.remove();continue;}
if(prior)continue;
const radius=Number(mark.querySelector('.gn-node-shape')?.getAttribute('r'));
if(!(radius>0))continue;
const dot=document.createElementNS(NS,'circle');dot.classList.add('connection-tag-mark');
dot.setAttribute('cx',-radius*.74);dot.setAttribute('cy',-radius*.74);dot.setAttribute('r','3.5');
dot.setAttribute('aria-hidden','true');mark.append(dot);
}
for(const mark of host.querySelectorAll('button[data-network-member]')){
mark.classList.toggle('connection-member-tagged',Boolean(isTagged(byId.get(mark.dataset.networkMember))));
}}
window.heartbeatPaintChartTags=()=>{
paintChartTags();
if(!tagFilter?.value||tagRefreshQueued)return;
tagRefreshQueued=true;
queueMicrotask(()=>{
tagRefreshQueued=false;
if(!tagFilter.value)return;
const next=matchingTagNodes(tagFilter.value);
if(next.size!==tagMatches.size||[...next].some(id=>!tagMatches.has(id)))filter();
});
};
function updateGroupPortraitScale(){
const portrait=host.querySelector('[data-group-portrait]');
// At small screen sizes the group initials read better than several tiny tiles.
host.classList.toggle('compact-group-portraits',!!portrait&&portrait.getBoundingClientRect().width<28);
}
function paintPortraits(rosters){
for(const mark of host.querySelectorAll('[data-network-node]')){
const prior=mark.querySelector('[data-group-portrait],image[data-local-portrait]');
if(prior?.hasAttribute('data-local-portrait'))mark.querySelector('.gn-portrait-initials')?.removeAttribute('visibility');
prior?.remove();
const id=mark.dataset.networkNode,n=byId.get(id),roster=rosters.get(n?.groupChat);
const uri=!n?.groupChat&&localPortrait(id),r=Number(mark.querySelector('.gn-node-shape')?.getAttribute('r'));
const portrait=roster?groupPortrait(roster.members,photos,n,'chart-portrait-'+roster.chat.id):
  uri?document.createElementNS(NS,'image'):null;
if(!portrait)continue;
portrait.setAttribute('x',-r);portrait.setAttribute('y',-r);portrait.setAttribute('width',2*r);portrait.setAttribute('height',2*r);
if(uri){
portrait.classList.add('gn-avatar','gn-avatar-cover');portrait.setAttribute('data-local-portrait','');
portrait.setAttribute('pointer-events','none');portrait.setAttribute('preserveAspectRatio','xMidYMid slice');
portrait.addEventListener('load',()=>{mark.querySelector('.gn-portrait-initials')?.setAttribute('visibility','hidden');
portrait.setAttribute('data-network-avatar-loaded','');},{once:true});
portrait.addEventListener('error',()=>portrait.remove(),{once:true});
portrait.setAttribute('href',uri);
}
mark.append(portrait);
}updateGroupPortraitScale();paintChartTags();}
function paintMemberPortraits(){
for(const button of host.querySelectorAll('button[data-network-member]')){
const face=button.querySelector('.gn-member-face:not([data-local-portrait])'),uri=localPortrait(button.dataset.networkMember);
if(!face||!uri)continue;
face.dataset.localPortrait='';
const image=document.createElement('img');image.alt='';image.hidden=true;
image.addEventListener('load',()=>{image.hidden=false;},{once:true});
image.addEventListener('error',()=>image.remove(),{once:true});
image.src=uri;face.append(image);
}}
function focusConnection(id,reveal=false){
const group=(groupsEnabled||reveal)&&byId.has(id)&&groupOnly(byId.get(id),chats)?focusGroups.get(id):null;
const target=group??id;
const wasDrawn=drawnIds.has(target);
if(!wasDrawn){focusId=target;filter();}
if(drawnIds.has(target)&&graph.select({kind:'node',id:target})){
if(group){member=id;paint();}
else if(!groupDetails.hidden){openGroupDetails=true;paint();}
if(reveal||!wasDrawn||group)graph.revealSelection();return true;}
olderNote.hidden=false;olderNote.textContent='This entry is not available with the current chart filters.';
}
function filter(navigate=false){const on=new Set(checks.filter(c=>c.checked).map(c=>c.value));selectedSources=on.size===checks.length?null:on;
const term=search.value.trim().toLocaleLowerCase();let total=0,olderCount=0,olderShown=false,numberCount=0;
const focused=document.activeElement,wasInDetail=detail.contains(focused);
const visible=[],rosters=new Map(),memberMatches=[],searchable=new Map(),sourceCounts=new Map();
focusGroups=new Map();
const matchesName=n=>n.label.toLocaleLowerCase().includes(term);
const tag=tagFilter?.value,hasTag=n=>tagMatches.has(n.id);
if(tag)tagMatches=matchingTagNodes(tag);
for(const n of byId.values()){const gone=absorbed.has(n.id);
const chat=n.groupChat?chats.get(n.groupChat):null,members=chat?groupMembers(chat):[];
const matchingMembers=chat&&term?members.filter(matchesName):[];
const groupOnlyPerson=!chat&&groupOnly(n,chats);
if(!chat&&!gone&&numberOnly(n)&&shownPerson(n))numberCount++;
// Hidden numbers are left out of a group's drawing, not the group itself.
const groupDrawable=chat&&(chat.membersKnown===false||members.length>0||!!n.photo||
  !numbersEnabled&&chat.members.some(id=>{const m=byId.get(id);return m&&shownPerson(m);}));
const drawable=chat?groupDrawable&&(groupsEnabled||n.id===focusId):!gone&&(!groupOnlyPerson||!groupsEnabled);
const matches=!term||matchesName(n)||matchingMembers.length>0;
const matchesSource=n.platforms.some(p=>on.has(p))&&(!selectedSources||n.groupChat||
  !n.chats.length||activeChats(n).length>0);
const matchesTag=!tag||(chat?members.some(hasTag):hasTag(n));
const available=drawable&&matchesTag&&(n.groupChat||eligible(n));
if(available)for(const p of n.platforms)sourceCounts.set(p,(sourceCounts.get(p)||0)+1);
if(groupDrawable&&matchesSource&&matchesTag)for(const m of members){
if(!focusGroups.has(m.id))focusGroups.set(m.id,n.id);
// A person link with groups off has no group context when multiple groups match.
else if(!groupsEnabled)focusGroups.set(m.id,null);
}
const ok=available&&matchesSource;
if(ok){const view=sourceView(n),isOlder=older(view);
searchable.set(n.id,view);
for(const m of members)if(groupOnly(m,chats))searchable.set(m.id,sourceView(m));
if(isOlder)olderCount++;
if(matches||n.id===focusId){
if(!isOlder||olderEnabled||term||n.id===focusId){visible.push(view);olderShown ||= isOlder;if(chat){
// Keep matching members visible even when the roster exceeds the ring's capacity.
rosters.set(chat.id,{chat,named:namedGroupChats.has(chat.id),
members:matchingMembers.length?[...matchingMembers,...members.filter(m=>!matchesName(m))]:members});
if(matchingMembers.length)memberMatches.push(n.id);
}}}}else if(groupDrawable&&matchesSource&&matchesTag)searchable.set(n.id,sourceView(n));
if(drawable)total++;}
if(focusId&&!visible.some(n=>n.id===focusId))focusId=null;
drawnIds=new Set(visible.map(n=>n.id));
const next=projectNetwork(visible,bands,edits.lines.direct,photos,
{rosters,icons:selectedSources?icons.filter(i=>selectedSources.has(i.platform)):icons,memberCount:groupMemberCount});
const nextLayout=JSON.stringify(next.nodes.map(({id,role,bandId})=>[id,role,bandId]));
const refit=navigate&&graph&&layoutKey!==nextLayout;
if(graph){const update=graph.update(next);
if(!update.ok){
message.textContent='The connections chart could not update. Change a filter to try again, or use People or Activity.';
message.hidden=false;host.hidden=true;detail.hidden=true;empty.hidden=true;
window.heartbeatHideWorkspaceInspector?.(detail);
if(wasInDetail)search.focus();
throw new Error('Connections graph could not update: '+JSON.stringify(update.diagnostics));}
const status=host.querySelector('.gn-status');
if(status?.textContent==='Observation updated.')status.textContent='';
else if(status?.textContent==='Selection cleared: record is not in the new observation.')
status.textContent='Selected entry is no longer shown.';}
else {graph=mount(GraphitiNetwork,host,next,{onSelection(id,updated){
if(!updated&&focusId&&id!==focusId){focusId=null;queueMicrotask(filter);}
const group=byId.get(id)?.groupChat;
if(updated&&id===selection&&group&&member&&!groupMembers(chats.get(group)).some(n=>n.id===member)){
member=null;graph.clearSelection();return;}
if(id!==selection)openGroupDetails=false;
if(!updated||id!==selection||!group)member=null;
selection=id;paint();},onMember(groupId,id){
graph.select({kind:'node',id:groupId});member=id;paint();
},onViewChange:updateGroupPortraitScale});
const map=host.querySelector('.gn-map');
new ResizeObserver(updateGroupPortraitScale).observe(map);
const controls=host.querySelector('.gn-controls');
host.querySelector('.gn-info>.gn-chooser')?.remove();
host.querySelector('.gn-band-key')?.remove();
[...controls.querySelectorAll('button')].forEach((button,i)=>{
const label=button.textContent;
button.classList.add('ui-icon-button');
button.title=label;button.setAttribute('aria-label',label);
const icon=document.createElementNS(NS,'svg'),path=document.createElementNS(NS,'path');
icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
path.setAttribute('d',cameraIcons[i]);icon.append(path);button.prepend(icon);
const text=button.lastChild,span=document.createElement('span');span.hidden=true;span.append(text);button.append(span);});
// Keep the person preview outside the plot so it cannot cover marks or links.
const focusName=document.createElement('strong'),preview=map.querySelector('.gn-preview');
focusName.className='connection-focus-name';
controls.prepend(focusName);
const updateFocusName=()=>{
const label=!preview.hidden&&!preview.parentElement.hidden&&!map.classList.contains('gn-focus-view')&&preview.querySelector('.gn-group-count').hidden?
preview.firstElementChild.textContent:'';
if(focusName.textContent!==label)focusName.textContent=focusName.title=label;};
const focusObserver=new MutationObserver(updateFocusName);
focusObserver.observe(preview,{attributes:true,attributeFilter:['hidden'],childList:true,subtree:true});
focusObserver.observe(map,{attributes:true,attributeFilter:['class']});
updateFocusName();}
const labels=new Map();
for(const n of searchable.values())labels.set(n.label,(labels.get(n.label)||0)+1);
const details=new Map(next.nodes.map(n=>[n.id,n.pickerLabel]));
const used=new Set();
const options=[...searchable.values()].sort((a,b)=>a.label.localeCompare(b.label)||a.id.localeCompare(b.id)).map(n=>{
const context=[...n.platformLabels,contacted(n.lastActivity)].join(', ');
const base=labels.get(n.label)===1?n.label:n.label+' - '+context;
let value=base;
for(let i=2;used.has(value);i++)value=base+' ('+i+')';
used.add(value);
return [n.id,value,details.get(n.id)||n.label+' - '+context];});
const optionsKey=JSON.stringify(options);
if(optionsKey!==lastOptions){lastOptions=optionsKey;
searchOptions.replaceChildren(...options.map(([id,value,label])=>{
const option=new Option('',value);option.label=label;option.dataset.nodeId=id;return option;}));}
for(const c of checks)c.nextElementSibling.querySelector('span').textContent=String(sourceCounts.get(c.value)||0);
host.hidden=false;message.hidden=true;
paintPortraits(rosters);
if(refit)graph.fit();
const matchedGroup=memberMatches.includes(selection)?selection:memberMatches[0];
const memberSearch=matchedGroup?JSON.stringify([term,matchedGroup]):'';
if(navigate&&!focusId&&memberSearch&&memberSearch!==lastMemberSearch){
// Reopen a pinned group with the matching members first.
if(matchedGroup===selection)graph.clearSelection();
graph.select({kind:'node',id:matchedGroup});
if(!refit)graph.revealSelection();
if(focused===search)search.focus({preventScroll:true});
}
lastMemberSearch=memberSearch;
layoutKey=nextLayout;
if(wasInDetail&&(!focused.isConnected||focused.closest('[hidden]'))){
const replacement=focused.dataset.member&&[...document.querySelectorAll('#connection-members button')].find(b=>b.dataset.member===focused.dataset.member);
(detail.hidden?search:replacement||name).focus({preventScroll:true});}
document.getElementById('older-count').textContent=String(olderCount);
document.getElementById('unsaved-count').textContent=String(numberCount);
olderNote.hidden=olderEnabled||!olderShown;
olderNote.textContent=term?'Older results are shown for this search.':'An older entry is shown because you selected it.';
document.getElementById('connection-count').textContent=visible.length+' of '+total+' shown';
const rings=new Map();
for(const n of visible)if(!threadOnly(n))rings.set(n.ring,(rings.get(n.ring)||0)+1);
document.getElementById('connection-ring-summary').replaceChildren(...bands.filter(b=>rings.has(b.id)).map(b=>{
const row=document.createElement('li');row.textContent=b.label+': '+rings.get(b.id);return row;}));
lists();syncUndo();}
const notifyIdentities=()=>document.dispatchEvent(new Event('heartbeat-chart-identities'));
function saveCombines(){if(!save())return false;replayCombines();filter();notifyIdentities();return true;}
function combineRows(rows){
const bySource=new Map();
for(const row of rows){
const [from]=row;
if(!bySource.has(from))bySource.set(from,[]);
bySource.get(from).push(row);}
return bySource;}
function syncUndo(){
if(undoCombine){
const current=combineRows(edits.combine);
if([...undoCombine.affected].some(([from,after])=>JSON.stringify(current.get(from))!==JSON.stringify(after)))undoCombine=null;}
undo.hidden=!undoCombine;}
function changeChartBusiness(node,on){
if(!node||!refreshChartEdits())return;
const current=byId.get(node.id);
if(current&&businessTag(current)===businessTag(node)&&bizNow(current)!==on){
if(preferences.directoryChoice(businessTag(current),sourceBasis(current)).change(on))notifyIdentities();
else note.textContent='Could not save the business choice.';}}
for(const c of checks)c.addEventListener('change',()=>filter(true));
tagFilter?.addEventListener('change',()=>{focusId=null;filter(true);});
showBiz.addEventListener('change',()=>filter());
search.addEventListener('input',()=>{focusId=null;filter(true);});
function chooseSearch(){
const matches=[...searchOptions.options].filter(option=>option.value===search.value);
if(matches.length!==1)return false;
const id=matches[0].dataset.nodeId;
search.value='';focusId=null;filter();focusConnection(id);return true;}
search.addEventListener('change',chooseSearch);
search.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing&&chooseSearch())event.preventDefault();});
document.getElementById('connection-hide').addEventListener('click',()=>{const t=editTag(selectedPerson());
if(!edits.hide.includes(t))edits.hide.push(t);edits.show=without(edits.show,t);if(save()){filter();notifyIdentities();}});
function notCombined(reason){
combineNote.textContent='Not combined: '+reason+'.';combineNote.hidden=false;}
function applySamePerson(id){
if(!refreshChartEdits())return;
const n=selectedPerson(),T=byId.get(id);
if(!n||!T||n.id===T.id||absorbed.has(T.id)||hiddenNow(T))return notCombined('that choice is no longer available');
let a=editTag(n),pick=editTag(T);
const {people,target,why}=combineGroup(a,pick);
if(why)return notCombined(why);
if(!people)return notCombined('that choice is no longer available');
if(tag(n.label)===tag(T.label)&&people.some(person=>person!==n&&person!==T))
return notCombined('more than one person has that name');
if(editTag(target)===a)[a,pick]=[pick,a];
const t=(edits.combine.find(x=>x[0]===pick)||[pick,pick])[1];
if(a===t)return notCombined(a===pick?'more than one person has that name':'that choice points back to this person');
const original=edits.combine;
const before=combineRows(original);
edits.combine=[...edits.combine.filter(x=>x[0]!==a).map(x=>x[1]===a?[x[0],t]:x),[a,t]];
const expected=combineRows(edits.combine);
if(!saveCombines())return;
const after=combineRows(edits.combine);
const affected=new Map([...new Set([...before.keys(),...expected.keys()])]
.filter(from=>JSON.stringify(before.get(from))!==JSON.stringify(expected.get(from)))
.map(from=>[from,after.get(from)]));
undoCombine=affected.size&&[...affected.keys()].every(from=>JSON.stringify(expected.get(from))===JSON.stringify(after.get(from)))?
{original,affected}:null;
syncUndo();}
undo.addEventListener('click',()=>{
if(!refreshChartEdits())return;
syncUndo();if(undo.hidden)return;
const {original,affected}=undoCombine;
const untouched=edits.combine.filter(row=>!affected.has(row[0]));
const anchors=new Map();
for(let i=0;i<untouched.length;i++){
const key=JSON.stringify(untouched[i]);if(!anchors.has(key))anchors.set(key,[]);anchors.get(key).push(i);}
// Keep unrelated rows in their live order; restore affected rows ahead of the next surviving original row.
const insertions=new Map();let at=untouched.length;
for(let i=original.length-1;i>=0;i--){
const row=original[i];
if(!affected.has(row[0])){at=anchors.get(JSON.stringify(row))?.pop()??at;continue;}
if(!insertions.has(at))insertions.set(at,[]);insertions.get(at).push(row);}
edits.combine=untouched.flatMap((row,i)=>[...(insertions.get(i)||[]).reverse(),row])
.concat((insertions.get(untouched.length)||[]).reverse());
if(saveCombines()){undoCombine=null;syncUndo();(detail.hidden?search:detail.querySelector('#connection-clear')).focus();}});
document.getElementById('connection-separate').addEventListener('click',()=>{const mine=new Set(selectedPerson().combined.map(x=>x[0]));
edits.combine=edits.combine.filter(x=>!mine.has(x[0]));saveCombines();});
// Lets the owner's agent copy these browser choices into the saved name rule.
window.heartbeatChartEdits=()=>{
const counts=new Map(),byBusiness=new Map(),canonical=preferences.canonicalBusinessTag;
const directory=preferences.businessLabels();
for(const n of model.nodes){
const name=n.editLabel??n.label,k=tag(name),t=canonical(businessTag(n));
counts.set(k,(counts.get(k)||0)+1);
const entries=byBusiness.get(t)||[];entries.push(name);byBusiness.set(t,entries);}
const business=[],person=[];let unexportedBusinessChoices=0;
for(const t of new Set([...edits.business,...edits.person].map(canonical))){
const names=byBusiness.get(t);
if(names?.length!==1||counts.get(tag(names[0]))!==1||
directory.some(([other,label])=>other!==t&&tag(label)===tag(names[0]))){unexportedBusinessChoices++;continue;}
const state=preferences.businessState(edits,t,null);
if(state.dismissed)person.push(names[0]);else if(state.active)business.push(names[0]);}
return {hide:edits.hide.map(t=>labelOf.get(t)).filter(Boolean),show:edits.show.map(t=>labelOf.get(t)).filter(Boolean),
business,person,unexportedBusinessChoices,
combine:edits.combine.filter(([a,t])=>labelOf.has(a)&&labelOf.has(t)).map(([a,t])=>({name:labelOf.get(a),as:labelOf.get(t)}))};};
document.getElementById('connection-clear').addEventListener('click',()=>{
graph.clearSelection();
if(document.activeElement===document.body||detail.contains(document.activeElement))search.focus();
});
try{
replayCombines();filter();message.hidden=true;notifyIdentities();
const followLink=()=>{let id=new URLSearchParams(location.hash.slice(1)).get('connection');
if(id){id=livePersonId(id);
const filtered=!!search.value.trim();search.value='';if(filtered)filter(true);
if(focusConnection(id,true))name.focus();}};
followLink();window.addEventListener('hashchange',followLink);
document.addEventListener('click',event=>{
if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
const link=event.target.closest?.('a[data-reach-out-connection]');
if(link&&link.hash===location.hash){event.preventDefault();followLink();}
});
// History can restore the checkbox after the script has read the saved choice.
window.addEventListener('pageshow',event=>{
const beforeOlder=olderEnabled,beforeGroups=groupsEnabled,beforeNumbers=numbersEnabled;
if(event.persisted){readOlder();readNumbers();}
else{showOlder.checked=olderEnabled;showNumbers.checked=numbersEnabled;}
readGroups();
if(beforeOlder!==olderEnabled||beforeGroups!==groupsEnabled||beforeNumbers!==numbersEnabled)filter();
});
window.addEventListener('storage',event=>{
const readOlderSetting=event.key===null||event.key===OLDER_KEY,readGroupSetting=event.key===null||event.key===GROUPS_KEY;
const readNumberSetting=event.key===null||event.key===NUMBERS_KEY;
if(readOlderSetting)readOlder();
if(readGroupSetting)readGroups();
if(readNumberSetting)readNumbers();
if(readOlderSetting||readGroupSetting||readNumberSetting)filter();
if(event.key===null||(!model.storeBacked?event.key===KEY:event.key.startsWith('heartbeat.decisionOps.v2:')))refreshChartEdits();});}
catch(error){message.textContent='The connections chart could not open. People, Activity and Sources remain available.';throw error;}
document.addEventListener('heartbeat-portraits',()=>{syncPortraits();filter();});
document.addEventListener('heartbeat-sheet-merged',()=>filter());
window.heartbeatRefreshChart=refreshChartEdits;
window.heartbeatOpenGraphPerson=(id,from)=>{
 id=livePersonId(id);
 const filtered=!!search.value.trim();search.value='';if(filtered)filter(true);
 if(!focusConnection(id,false))return false;
 window.heartbeatShowWorkspaceInspector?.(detail,from);return true;
};
const localMemberPhotos=[...photos.values()].some(uri=>uri.startsWith('photos/'));
if(localMemberPhotos||window.heartbeatConnectionHasTags){
const paintMembers=()=>{if(localMemberPhotos)paintMemberPortraits();paintChartTags();};
paintMembers();
new MutationObserver(paintMembers).observe(host,{childList:true,subtree:true});
}
const embedded=[...photos].filter(([,uri])=>uri.startsWith('data:'));
if(embedded.length)Promise.all(embedded.map(async ([file,uri])=>{const image=new Image();image.src=uri;
try{await image.decode();}catch{photos.delete(file);portraitURLs.delete(file);}})).then(()=>filter());
})();`;
const CONNECTIONS_SCRIPT = connectionsScript();

const CONNECTIONS_STYLE = `${CONNECTION_PICKER_STYLE}
.graph-panel{margin-bottom:var(--space-section)}.graph-panel>svg{position:absolute}
.graph-layout>*{min-width:0;overflow-wrap:anywhere}
.graph-heading{display:flex;flex-wrap:wrap;gap:var(--space-3);align-items:center;justify-content:space-between}
.connections-heading>div{display:flex;align-items:baseline;flex-wrap:wrap;gap:var(--space-2) var(--space-3);font-size:var(--text-small)}
.connections-heading .footer{margin:0}
.explainer{display:flex;align-items:flex-start;gap:var(--space-2)}.explainer-body{flex:1;min-width:0}
.explainer-body>p{margin:0}.explainer-body>p+p{margin-top:var(--space-2)}
.explainer+.explainer:not([hidden]){margin-top:var(--space-3)}#graph-guide{margin-top:var(--space-2)}
.explainer .ui-icon-button{flex:none}
.graph-tools,.graph-platforms{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:var(--text-small);line-height:var(--leading-small)}
.graph-tools{margin:0 0 var(--space-3)}
.graph-search{position:relative;flex:1 1 11rem;max-width:19rem}
.graph-search .ui-icon{position:absolute;top:50%;left:var(--space-3);transform:translateY(-50%);color:var(--muted);pointer-events:none}
.graph-tools #connection-search{width:100%;min-height:var(--control);padding:var(--space-2) var(--space-3) var(--space-2) 34px;font-size:inherit}
.graph-platforms{min-width:0}
.graph-platform{position:relative;cursor:pointer}
.graph-platform input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
.graph-platform .ui-chip{min-height:var(--control);padding:3px 7px;gap:3px;background:var(--accent-soft);border-color:var(--accent-line)}
.graph-platform input:not(:checked)+.ui-chip{background:var(--surface);border-color:var(--line);color:var(--muted)}
.graph-platform input:not(:checked)+.ui-chip .source-icon{opacity:.45}
.graph-platform input:hover+.ui-chip{border-color:var(--accent)}
.graph-platform input:active+.ui-chip{background:var(--accent-line)}
.graph-platform input:focus-visible+.ui-chip{outline:2px solid currentColor;outline-offset:2px}
.graph-filters{position:relative;z-index:3;margin:0}.graph-filters summary{min-height:var(--control);cursor:pointer;list-style:none}
.graph-filters summary::-webkit-details-marker{display:none}
.graph-filters-menu{position:absolute;z-index:1;inset-inline-end:0;top:calc(100% + 4px);width:max-content;max-width:min(260px,80vw);display:grid;gap:8px;padding:12px;border:1px solid var(--line);border-radius:var(--radius-input);background:var(--surface);box-shadow:var(--shadow-side)}
.graph-filters-menu label{display:flex;align-items:center;gap:6px}.graph-filters-menu input{width:auto;min-height:0}
.graph-filters-menu label[hidden]{display:none}
.graph-filters-menu select{min-width:0;max-width:100%}
#connection-count{margin-inline-start:auto;color:var(--muted);font-size:inherit;font-variant-numeric:tabular-nums}#older-note{display:block;margin:0 0 8px;font-size:var(--text-small)}
#connections-map{--map-accent:var(--accent)}
#connections-map .gn{--page:var(--surface);--ink:var(--text);--muted:var(--text-2);--accent:var(--map-accent);--rule:var(--line);--wash:var(--sunken);padding:0;border:0;font:inherit}
#connections-map :is(.gn-legend,.gn-observation,.gn-center-hint,.gn-overflow-leaders){display:none}
#connections-map .gn-status{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
#connections-map .gn-map{height:max(375px,calc(100dvh - 260px));border-radius:var(--radius-input);background:var(--sunken)}
#connections-map .gn-map:has(+ .gn-priority-group-rail:not([hidden])){border-end-start-radius:0;border-end-end-radius:0}
#connections-map .gn-priority-group-rail{border-end-start-radius:var(--radius-input);border-end-end-radius:var(--radius-input)}
#connections-map.compact-group-portraits [data-group-mosaic]{display:none}
#connections-map.compact-group-portraits [data-group-initials]{display:inline}
#connections-map .gn-focus-view .gn-edge:not([data-network-focus]),#connections-map .gn-focus-view .gn-edge[data-network-focus=muted] .gn-arrow{visibility:hidden}
#connections-map .gn-focus-view .gn-edge:not([data-network-focus=group]) .gn-edge-hit{pointer-events:none}
#connections-map .gn-grid{position:relative}
#connections-map .gn-controls{justify-content:flex-end;gap:4px}
#connections-map .connection-focus-name{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;
  flex:1;min-width:0;padding-inline-end:4px;overflow:hidden;overflow-wrap:anywhere;
  font-size:var(--text-small);line-height:var(--leading-small)}
#connections-map .gn-map:not(.gn-focus-view) .gn-preview:has(>.gn-group-count[hidden]){visibility:hidden;pointer-events:none}
#connections-map .gn-count-pill{background-color:var(--count);color:var(--text-2);border-color:var(--line);border-radius:var(--radius-pill)}
#connections-map :is(.gn-map,.gn-band-overflow){overflow-wrap:normal;word-break:normal}
#connections-map :is(.gn-caption>span,.gn-record-overflow>span,.gn-band-overflow>.gn-band-pill){display:block;overflow:hidden;overflow-wrap:normal;white-space:nowrap;text-overflow:ellipsis}
#connections-map .gn-priority-group-rail .gn-record-overflow>span:first-child{white-space:normal}
#connections-map .gn-controls button,.graph-icon-button{display:grid;place-items:center;width:var(--icon-button);min-height:var(--icon-button);padding:0;font:inherit;font-size:var(--text-small);background:var(--surface)}
#connections-map .gn-controls button:hover{background:var(--sunken)}
#connections-map .gn-controls button:active{background:var(--accent-line)}
.gn-controls button svg,.graph-icon-button svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
#connection-empty{margin-top:var(--space-3)}
#connection-empty p,#connection-ring-summary{margin:0 0 6px}
@media(max-width:899px){
#connection-empty>summary,#connection-about>summary,#hidden-people>summary,#business-people>summary,
#probable-business-people>summary{min-height:var(--control);align-content:center}
}
#connection-ring-summary{padding-inline-start:18px;font-size:var(--text-small)}
.graph-icon-button{flex:none}
#connection-member-count{margin:var(--space-1) 0 0}
#connection-members{margin:0;padding:0;list-style:none;font-size:var(--text-small)}
#connection-members li+li{border-top:1px solid var(--line-soft)}
#connection-members .muted{padding:var(--space-2) 0}
.source-icon{flex:none;vertical-align:-4px}
#connection-detail .ui-chip:has(.source-icon)::before{content:none}
.connection-tag-mark{fill:var(--accent);stroke:var(--surface);stroke-width:1.5;pointer-events:none}
.connection-member-tagged .gn-member-face{position:relative}
.connection-member-tagged .gn-member-face::after{content:"";position:absolute;top:0;right:0;width:7px;height:7px;
border:1.5px solid var(--surface);border-radius:50%;background:var(--accent);pointer-events:none}
#connection-tag-group[aria-expanded="true"]{background:var(--accent-soft)}
.connection-inline-editor{min-width:0;padding:var(--space-3);border:1px solid var(--line);border-radius:var(--radius-input);background:var(--surface)}
.connection-inline-editor>p{margin:var(--space-2) 0}
.connection-inline-editor .tag-choices{max-height:15rem;overflow:auto;padding:4px;margin:4px -4px 6px}
.connection-inline-editor .tag-choice:hover{border-color:var(--accent)}
.connection-inline-editor .tag-button.primary{color:var(--surface);background:var(--accent);border-color:var(--accent)}
.connection-inline-editor .tag-button.primary:disabled{opacity:.6}
.connection-inline-editor #tag-group-members>li{padding:4px;border-bottom:1px solid var(--line-soft)}
.connection-inline-editor #tag-group-members small{display:block}
.connection-inline-editor .tag-values{display:flex;gap:4px;flex-wrap:wrap;list-style:none;margin:0 0 4px;padding:0 0 0 22px}
.connection-inline-editor .tag-values .tag{max-width:100%}
.connection-inline-editor .tag-values .tag>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.connection-inline-editor .tag-values .tag small{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.connection-inline-editor .tag-values .muted{font-size:var(--text-small)}
.connection-inline-editor #tag-group-link{display:inline-flex;align-items:center;min-height:36px}
.connection-inline-editor #tag-group-issue:empty,.connection-inline-editor #tag-group-members:empty{display:none}
@media(max-width:899px){
.connection-inline-editor :is(button,#tag-group-members label,#tag-group-link),#connection-tag-group{min-height:44px}
.connection-inline-editor .tag-choices{max-height:7rem}
}
#connection-content{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-width:0}
#connection-reach-actions:empty{display:none}
.connection-secondary{display:flex;flex-wrap:wrap;gap:5px 9px;align-items:center;min-width:0}
.connection-secondary .connection-picker{flex:1 1 11rem}
#connection-separate{min-height:44px}
.connection-secondary details{flex-basis:100%;margin:0}
.connection-secondary summary,#connection-about summary{cursor:pointer}
.connection-quiet{font-size:var(--text-small)}
#connection-action-status,#combine-note,#connection-about p{margin:0;font-size:var(--text-small)}
#connection-action-status:empty{display:none}
#connection-about{margin:0;color:var(--muted);font-size:var(--text-small)}
#connection-about p{margin-top:4px}
#connection-chat-section h3{margin:0 0 2px}
#connection-unknown h4{font-size:var(--text-small);margin:6px 0 0;color:var(--muted)}
.connection-chat-list{margin:0;padding:0;list-style:none;font-size:var(--text-small)}
.connection-chat-list li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:6px;
padding:5px 0;min-height:42px;border-bottom:1px solid var(--line-soft)}
.connection-chat-title{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.connection-chat-alias{display:block;overflow-wrap:anywhere}
.connection-chat-list :is(small,time){color:var(--muted);font-size:var(--text-caption)}
#connection-summary:not(:empty){margin-block-start:var(--space-2)}
[hidden]{display:none!important}
#hidden-people summary,#business-people summary{cursor:pointer;font-weight:600}#hidden-list,#combined-list,#business-list{padding-left:18px;font-size:var(--text-small)}#hidden-list li,#combined-list li,#business-list li{margin:4px 0}
@media(max-width:899px){
.graph-platform .ui-chip,.graph-filters summary,#group-chat-filter,#connection-detail .connection-quiet{min-height:44px;align-content:center}
.graph-filters-menu label{min-height:44px}
.graph-platform .ui-chip{min-width:44px;justify-content:center}
#connections-map .gn button.gn-group-focus{width:44px;height:44px}
a.connection-quiet{display:inline-flex;align-items:center}
.connections-heading a{display:inline-flex;align-items:center;min-height:var(--control)}
}
@media(max-width:600px){
#connections-map .gn{gap:.35rem}
#connections-map .gn-map{height:max(260px,calc(100dvh - 380px))}
}
@media(max-width:420px){
.graph-search{flex-basis:100%;max-width:none}
.graph-tools{position:relative;z-index:3}.graph-filters{position:static}
.graph-filters-menu{inset-inline:0;top:100%;max-width:100%}
}
.graph-map-area{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-2)}
#connection-group-details{grid-row:1;justify-self:start;min-width:0;max-width:100%}
#connection-group-details span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`;

function connectionsAbout(model: ConnectionModel, storeBacked = false): string {
  const close = (id: string, label: string) => `<button type="button" class="ui-icon-button ui-ghost" data-dismiss="${id}" aria-label="${label}" title="${label}">${icon('x')}</button>`;
  return `<div class="graph-heading"><h3>Reading the chart</h3><button type="button" id="explainers-restore" class="ui-button" hidden>Show chart notes</button></div>
<div class="explainer" id="graph-guide" data-explainer="graph-guide"><div class="explainer-body">
<p>Rings show how long ago you were last in touch, one-to-one or in any group chat or group email.</p></div>
${close('graph-guide', 'Close chart guide')}</div>
<div class="explainer" id="graph-provenance" data-explainer="graph-provenance"><div class="explainer-body"><p>${storeBacked ?
    'Partial history.' :
    `Partial history.${model.gmailHidden ? ` Not shown: ${model.gmailHidden} ${model.gmailHidden === 1 ? 'address' : 'addresses'} you didn't write to.` : ''}
${model.selfHidden ? `${model.selfHidden} of your own entries hidden.` : ''}`}</p></div>
${close('graph-provenance', 'Close data notes')}</div>`;
}

function connectionsPanel(model: ConnectionModel, storeBacked = false, reviewLink = '', groupTagging = false, sheet = false): string {
  if (!model.nodes.length && !model.groups.length) return '';
  const platforms = (Object.keys(PLATFORMS) as Platform[]).filter(p =>
    [...model.nodes, ...model.groups].some(n => n.platforms.includes(p)));
  const badge = (p: Platform) => `<svg class="source-icon" width="18" height="18" viewBox="-10 -10 20 20" aria-hidden="true"><use href="#badge-${p}"/></svg>`;
  return `<section class="panel graph-panel" aria-labelledby="graph-heading"><svg width="0" height="0" aria-hidden="true"><defs>${BADGES}</defs></svg>
<div class="graph-tools"><div class="graph-search">${icon('search')}<input class="ui-input" id="connection-search" type="search" list="connection-options" placeholder="Find people or groups" autocomplete="off" aria-label="Find people or groups"><datalist id="connection-options"></datalist></div>
<div class="graph-platforms" role="group" aria-label="Platforms">
${platforms.map(p => `<label class="graph-platform" title="${PLATFORMS[p]}"><input class="ui-check" type="checkbox" data-platform-filter value="${p}" aria-label="${PLATFORMS[p]}" checked><span class="ui-chip ui-chip-plain">${badge(p)}<span>0</span></span></label>`).join('')}</div>
${model.groups.length ? `<button type="button" class="ui-toggle" id="group-chat-filter" aria-pressed="true" title="Show group chats on the chart">${icon('users')}Group chats</button>` : ''}
<details class="graph-filters"><summary class="ui-button">${icon('filter')}Filters</summary><div class="graph-filters-menu">
${sheet ? '<label hidden><span>Tag</span><select class="ui-select" id="graph-tag-filter"><option value="">All tags</option></select></label>' : ''}
<label><input class="ui-check" type="checkbox" id="older-filter"><span>Show older contacts (<span id="older-count">0</span>)</span></label>
<label title="Businesses are left out unless this is on"><input class="ui-check" type="checkbox" id="business-filter"><span>Show businesses (<span id="business-count">0</span>)</span></label>
<label title="People known only by a phone number are left out unless this is on"><input class="ui-check" type="checkbox" id="unsaved-filter"><span>Show unsaved numbers (<span id="unsaved-count">0</span>)</span></label>
<label><input class="ui-check" type="checkbox" data-line-filter value="direct" checked>Show lines for one-to-one chats</label>
</div></details>
<small id="connection-count" aria-live="polite"></small></div>
<small id="older-note" class="muted" role="status" hidden></small>
<div class="graph-layout"><div><div class="graph-map-area">
<button type="button" id="connection-group-details" class="ui-button" hidden><span>Group details</span></button><div id="connections-map"></div></div>
<p id="connections-error" class="notice">Chart unavailable. <a class="ui-link" href="people.html">Browse people</a> or <a class="ui-link" href="activity.html">see activity</a>.</p></div>
<div><details id="connection-empty" data-inline-empty><summary class="ui-disclosure">People by last contact</summary><ul id="connection-ring-summary"></ul></details>
${selectionPanel({ id: 'connection-detail', nameId: 'connection-name', avatarId: 'connection-avatar', summaryId: 'connection-summary',
    closeId: 'connection-clear', closeLabel: 'Clear selection',
    before: '<button type="button" id="connection-group-back" class="ui-button ui-quiet connection-quiet" hidden>← Back to group</button>',
    body: `<div id="connection-reach-actions" class="app-methods"></div>
<p id="connection-action-status" role="status"></p>
<button type="button" id="reach-out-undo" class="ui-button" hidden>Undo reach-out choice</button>
${model.groups.length ? `<button type="button" id="connection-tag-group" class="ui-button"
aria-label="Tag group" aria-expanded="false" aria-controls="tag-group-dialog" hidden>${icon('tag')}Tag group</button>
${groupTagEditor(groupTagging, sheet)}` : ''}
${groupTagging ? '<a id="connection-tag-members" class="ui-link connection-quiet" href="triage.html" hidden>Review member tags</a>' : ''}
<section id="connection-contact" class="app-contact" aria-label="Contact info" hidden><h3>Contact info</h3></section>
${connectionTagEditor(sheet, storeBacked, reviewLink)}
<section class="app-platform-section" aria-labelledby="connection-platforms-heading"><h3 id="connection-platforms-heading">Where you talk</h3>
<div id="connection-platforms" class="app-platforms ui-chip-list"></div></section>
<div id="connection-content">
<section class="app-chats" id="connection-chat-section" aria-labelledby="connection-chats-heading" hidden><h3 id="connection-chats-heading">Chats</h3>
<ul id="connection-chats" class="connection-chat-list" aria-label="Dated chats"></ul>
<div id="connection-unknown" hidden><h4 id="connection-unknown-heading">Contact date unknown</h4>
<ul id="connection-undated" class="connection-chat-list" aria-labelledby="connection-unknown-heading"></ul></div></section>
<section class="app-members" id="connection-member-section" aria-labelledby="connection-members-heading" hidden>
<h3 id="connection-members-heading">Members</h3>
<p id="connection-member-count" class="muted"></p><ul id="connection-members"></ul></section>
<details id="connection-about"><summary class="ui-disclosure">Contact details</summary><p id="connection-data-note"></p></details></div>
<div class="connection-secondary">
<a id="connection-link-review" class="ui-link connection-quiet" href="sources.html#candidate-links" hidden>Review links to saved contacts</a>
<button type="button" id="connection-hide" class="ui-button ui-quiet connection-quiet">Hide from chart</button>
<details id="connection-person-tools" hidden><summary class="ui-disclosure ui-quiet connection-quiet">Same person as</summary>
<div class="connection-secondary">${connectionPicker('connection-same', 'Same person as')}
<button type="button" id="connection-separate" class="ui-chip ui-chip-plain" hidden>Separate again</button></div>
<p id="combine-note" class="muted" role="status" hidden></p></details></div>` })}
<button type="button" id="connection-undo" class="ui-chip ui-chip-plain" hidden>Undo</button>
<details id="hidden-people" class="notice"><summary class="ui-disclosure">Hidden and businesses</summary><h3>Hidden from chart (<span id="hidden-count">0</span>)</h3><ul id="hidden-list"></ul>
<p id="combined-heading" hidden>Combined names</p><ul id="combined-list"></ul><p id="combine-blocked" class="muted" hidden></p>
<p id="edits-note" class="muted"></p>
${businessList('', true)}</details>
${model.sameAsUnjoined ? `<div class="notice">${model.sameAsUnjoined} ${model.sameAsUnjoined === 1 ? 'name' : 'names'} kept separate because the details conflict.</div>` : ''}
</div></div></section>`;
}

export { connectionsPanel, connectionsAbout, connectionsScript, groupOnly, CONNECTIONS_SCRIPT, CONNECTIONS_STYLE };
