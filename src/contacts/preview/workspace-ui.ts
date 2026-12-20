import { jsonForHtml } from '../core/lib.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import { initials } from '../model/connection-identity.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { chartTag, dashboardChartKey } from '../model/decision-keys.ts';
import type { FreshnessSource } from '../model/source-coverage.ts';
import { TRIAGE_SYNC_KEY, TRIAGE_SYNC_ORIGIN, TRIAGE_SYNC_TOKEN_HEADER } from '../model/triage-sync-protocol.ts';
import type { ActivityRow } from './activity-summary.ts';
import { contactName } from './contact-name.ts';
import { QUICK_TAG_HASH } from './quick-tag.ts';
import { SHEET_TAG_CACHE_SOURCE } from './sheet-tag-cache.ts';

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  map: '<circle cx="12" cy="12" r="2.2"/><circle cx="12" cy="12" r="6.2"/><circle cx="12" cy="12" r="10"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18.2 14a6.5 6.5 0 0 1 3.3 6"/>',
  tag: '<path d="M3 12.2V4a1 1 0 0 1 1-1h8.2l8.6 8.6a1.5 1.5 0 0 1 0 2.1l-7 7a1.5 1.5 0 0 1-2.1 0z"/><circle cx="7.6" cy="7.6" r="1.4"/>',
  db: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7.5 8.5 6 8.5-6"/>',
  msg: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.8 18.3h2.4"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.2V12l3.2 2"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  heart: '<path d="M12 20.5s-7.5-4.6-7.5-10.4A4.2 4.2 0 0 1 12 7.4a4.2 4.2 0 0 1 7.5 2.7c0 5.8-7.5 10.4-7.5 10.4z"/>',
  chart: '<path d="M4 20V11M10 20V5M16 20v-7M21 20H3"/>',
  edit: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14.5 6.5 3 3"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 3.5V8h4.5"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20.5V16h-4.5"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  bolt: '<path d="M13 2.5 4.5 13.5H12L11 21.5l8.5-11H12z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>'
};
export const icon = (name: keyof typeof ICONS) =>
  `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
export function avatarTone(name: string) {
  let hash = 0;
  for (const letter of name) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
  return hash % 10;
}

export const WORKSPACE_PAGES = [
  { page: 'home', file: 'dashboard.html', label: 'Home', icon: 'home' },
  { page: 'connections', file: 'connections.html', label: 'Connections', icon: 'map' },
  { page: 'people', file: 'people.html', label: 'People', icon: 'users' },
  { page: 'triage', file: `triage.html${QUICK_TAG_HASH}`, label: 'Tag', icon: 'tag' },
  { page: 'link-people', file: 'link-people.html', label: 'Review links', icon: 'link' },
  { page: 'activity', file: 'activity.html', label: 'Activity', icon: 'chart' },
  { page: 'sources', file: 'sources.html', label: 'Sources', icon: 'db' }
] as const;
export type WorkspacePage = typeof WORKSPACE_PAGES[number]['page'];

export function workspaceChrome(snapshot: ContactSnapshot, activity: ActivityRow[] = [], {
  reviewCount, photoFor, connectionsByContact, addressNames, untaggableIds, storeBacked = false
}: {
  reviewCount?: number; photoFor?: (key: string) => string | undefined;
  connectionsByContact?: ReadonlyMap<string, string>; addressNames?: ReadonlyMap<string, string>;
  untaggableIds?: ReadonlySet<string>;
  storeBacked?: boolean;
} = {}) {
  const direct = new Map<string, ActivityRow[]>();
  for (const row of activity) if (row.direct && row.contactKey) {
    const rows = direct.get(row.contactKey) ?? [];
    if (!rows.some(prior => prior.platform === row.platform)) rows.push(row);
    direct.set(row.contactKey, rows);
  }
  return { reviewCount, storeBacked, people: snapshot.contacts.map(contact => {
    const key = contact.sourceKey;
    const name = contactName(contact, addressNames).name ?? contact.addresses[0]?.value ?? 'Unnamed contact';
    return { key, id: contact.id, name, initials: initials(name), tone: avatarTone(name), photo: photoFor?.(key), tags: contact.sheet?.friendshipTags ?? [],
      taggable: !!contact.sheet && !untaggableIds?.has(contact.id), business: chartTag('', key), connection: connectionsByContact?.get(key),
      chats: (direct.get(key) ?? []).map(row => ({ day: row.day, source: PLATFORMS[row.platform] })) };
  }) };
}
export type WorkspaceChrome = ReturnType<typeof workspaceChrome>;

export function workspaceHeader(page: WorkspacePage, hasSheet: boolean, reviewCount?: number): string {
  const current = WORKSPACE_PAGES.find(entry => entry.page === page)?.label ?? page;
  const count = (key: string, value?: number) =>
    `<span class="ui-count" data-nav-count="${key}"${value ? '' : ' hidden'}>${value || ''}</span>`;
  const search = `<button type="button" class="ui-icon-button app-mobile-search" data-find aria-label="Find anyone" title="Find anyone">${icon('search')}</button>`;
  const nav = WORKSPACE_PAGES.map(entry => {
    const disabled = entry.page === 'triage' && !hasSheet;
    const suffix = entry.page === 'people' ? count('people') : entry.page === 'triage' ? count('triage') :
      entry.page === 'link-people' ? count('link-people', reviewCount) : entry.page === 'sources' ?
        '<span class="ui-attention" title="A source needs attention" aria-label="A source needs attention" hidden></span>' : '';
    const contents = `${icon(entry.icon)}${entry.label}${suffix}`;
    return `${entry.page === 'activity' ? '<li class="app-nav-label">Data</li>' : ''}<li>${disabled ?
      `<span class="app-nav-unavailable" aria-disabled="true" title="Tagging needs a saved Sheet">${contents}</span>` :
      `<a href="${entry.file}"${entry.page === page ? ' aria-current="page"' : ''}>${contents}</a>`}</li>`;
  }).join('');
  return `<header class="app-sidebar"><div class="app-brand-row">
<a class="app-brand" href="dashboard.html">${icon('heart')}Heartbeat</a><span class="app-mobile-title">${current}</span>
${search}<button type="button" class="ui-icon-button app-menu" aria-label="Toggle navigation" aria-expanded="false" aria-controls="app-nav" title="Menu">${icon('menu')}</button>
</div><nav id="app-nav" class="site-nav" aria-label="Workspace pages"><ul>${nav}</ul></nav>
<div class="app-sheet-status" role="status"${hasSheet ? '' : ' hidden'}>${icon('sync')}<span>${hasSheet ? 'Using saved Sheet' : ''}</span></div></header>`;
}

export const workspaceFind = () => `<button type="button" class="app-find" data-find>${icon('search')}Find anyone <kbd>Ctrl K</kbd></button>`;
export const pageHeading = (title: string, subtitle: string) =>
  `<div class="page-title page-heading"><h1>${title}</h1><p class="muted">${subtitle}</p></div>`;
export const workspaceDetails = () => `<aside class="app-side" aria-label="Selection">
<div class="app-side-empty">${icon('users')}<p>Select someone to see their details.</p></div>
</aside><dialog class="app-dialog" id="app-search" aria-labelledby="app-search-title">
<div class="app-dialog-heading"><h2 id="app-search-title">Find anyone</h2>
<button type="button" class="ui-icon-button" data-close aria-label="Close search" title="Close">${icon('x')}</button></div>
<input type="search" id="app-query" aria-label="Search by name" placeholder="Search by name" autocomplete="off">
<div id="app-results"></div><p class="muted" id="app-search-status" role="status"></p></dialog>
<dialog class="app-dialog app-sheet" id="app-mobile-details" aria-label="Selection details"></dialog>
<div id="app-inspector-cache" hidden></div>
<template id="app-selection"><div class="app-selection">
<div class="app-dialog-heading"><span class="ui-avatar ui-avatar-large" aria-hidden="true"></span><div><h2 tabindex="-1"></h2><p class="muted app-last-talk"></p></div>
<button type="button" class="ui-icon-button ui-ghost" data-close aria-label="Close details" title="Close">${icon('x')}</button></div>
<div class="app-methods"></div><p class="app-action-status muted" role="status"></p><div class="app-tags"></div><div class="app-platforms"></div><div class="app-chats"></div><div class="app-extra"></div>
<p class="app-selection-note" hidden><span>${icon('msg')}Marking a reach-out updates your list. It doesn't send a message.</span></p></div></template>`;

export function workspaceData(chrome: WorkspaceChrome, sources: FreshnessSource[], timeZone: string, snapshot: ContactSnapshot,
  legacyConnectionAnchors?: string[]) {
  // Keep the offline search index compact; it travels with every standalone page.
  const people = chrome.people.map(({ key, id, name, initials, photo, tags, taggable, business, connection, chats }) =>
    [key === dashboardChartKey(id) ? null : key, id, name, initials, tags, +taggable, business,
      chats.map(({ day, source }) => [day, source]), connection ?? null, photo]);
  return `<script id="workspace-data" type="application/json">${jsonForHtml({
    people, reviewCount: chrome.reviewCount, timeZone, legacyConnectionAnchors,
    sheet: snapshot.sheet ? { id: snapshot.sheet.spreadsheetId, tab: snapshot.sheet.selectedTab,
      ...(chrome.storeBacked ? {} : { retrievedAt: snapshot.sheet.retrievedAt }) } : null,
    sources: sources.map(source => ({ label: source.family === 'google-sheets' ? 'Google Sheet' : source.label, failing: source.usable === false || !!source.hasFailedSave,
      dates: (source.retrievals ?? [source]).flatMap(row => row.retrievedAt ? [row.retrievedAt] : []) }))
  })}</script>`;
}

export const WORKSPACE_SCRIPT = `(()=>{
const $=s=>document.querySelector(s), all=s=>document.querySelectorAll(s);
const data=JSON.parse($('#workspace-data').textContent);
if(document.body.dataset.workspacePage==='home'){
 const anchors=new Set(data.legacyConnectionAnchors);
 const redirect=()=>{const hash=location.hash;if(hash.startsWith('#connection=')||anchors.has(hash.slice(1)))location.replace('connections.html'+hash);};
 redirect();window.addEventListener('hashchange',redirect);
}
${SHEET_TAG_CACHE_SOURCE}
const sheetCache=data.sheet&&Object.hasOwn(data.sheet,'retrievedAt')?data.sheet:null;
const retrieved=Date.parse(sheetCache?.retrievedAt);
function personTags(person){
 if(!sheetCache||!person.taggable)return person.tags;
 const raw=localStorage.getItem(sheetCacheKey(sheetCache.id,sheetCache.tab,person.id));
 if(raw===null)return person.tags;
 let saved;try{saved=JSON.parse(raw);}catch{return person.tags;}
 return confirmedSheetTags(saved,retrieved)??person.tags;
}
const dashboardChartKey=${dashboardChartKey.toString()};
const people=data.people.map(([key,id,name,initials,tags,taggable,business,chats,connection,photo])=>
 ({key:key??dashboardChartKey(id),id,name,initials,tags,taggable,business,chats:chats.map(([day,source])=>({day,source})),connection,photo}));
const avatarTone=${avatarTone.toString()};
const menu=$('.app-menu'), sidebar=$('.app-sidebar'), search=$('#app-search'), query=$('#app-query');
const side=$('.app-side'), sheet=$('#app-mobile-details'), cache=$('#app-inspector-cache');
const wide=matchMedia('(min-width:1360px)'), narrow=matchMedia('(max-width:899px)');
const date=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
const packedConnections=!!$('#connections-bundle'), connectionsReady=window.heartbeatConnectionsReady;
let selection=null, inspector=null, inspectorReturn=null, searchReturn=null, readable=true, loadingPeople=!!connectionsReady;
function el(tag,value,cls){const node=document.createElement(tag);if(value)node.textContent=value;if(cls)node.className=cls;return node;}
function avatar(item,node=el('span','','ui-avatar')){
node.classList.add('ui-tone-'+(item.tone??avatarTone(item.name)));node.textContent=item.initials??Array.from(item.name)[0]??'';
if(item.photo){const img=el('img');img.alt='';img.hidden=true;img.onload=()=>{img.hidden=false;};img.src=item.photo;node.append(img);}
node.setAttribute('aria-hidden','true');return node;}
function row(person,sub,tail){
const button=el('button','','ui-row');button.type='button';const title=el('strong',person.name,'ui-ellipsis');title.title=person.name;
const copy=el('span','','ui-row-copy');copy.append(title);if(sub)copy.append(el('small',sub));
button.append(avatar(person),copy);if(tail)button.append(el('small',tail));return button;}
function reveal(node,show){node.hidden=!show;}
function closeMenu(){sidebar.classList.remove('app-nav-open');menu.setAttribute('aria-expanded','false');}
menu.onclick=()=>{const open=sidebar.classList.toggle('app-nav-open');menu.setAttribute('aria-expanded',String(open));};
$('#app-nav').addEventListener('click',event=>{if(event.target.closest('a'))closeMenu();});
function findButton(){return [...all('[data-find]')].find(button=>button.getClientRects().length);}
function returnFocus(node){
 const target=node!==document.body&&node?.isConnected&&node.getClientRects().length?node:findButton();
 target?.focus({preventScroll:true});
}
function dismissInspector(){
 const previous=inspector;inspector=null;selection=null;
 if(previous?.matches('.app-selection'))previous.remove();else if(previous)cache.append(previous);
 if(sheet.open)sheet.close();reveal($('.app-side-empty'),true);
 document.body.classList.remove('app-has-selection');
 if(previous)document.dispatchEvent(new CustomEvent('heartbeat-selection',{detail:null}));
}
function closeSelection(){
 const from=inspectorReturn;inspectorReturn=null;dismissInspector();
 if(from)returnFocus(from);
}
function requestClose(){inspector?.querySelector('[data-close]')?.click();}
function drawTags(area,person){
 area.replaceChildren(el('h3','Tags'));
 const chips=el('div','','ui-chip-list');
 for(const tag of person.tags??[]){const chip=el('span',tag,'ui-chip');chip.title=tag;chips.append(chip);}
 area.append(chips.children.length?chips:el('p','No saved tags.','muted'));
}
function mountInspector(view,keepFocus=false){
 const target=wide.matches?side:sheet;
 const active=document.activeElement;
 const focused=view.contains(active)||keepFocus&&!narrow.matches?active:null;
 if(target===side&&sheet.open)sheet.close();
 if(view.parentElement!==target)target.append(view);
 reveal($('.app-side-empty'),target!==side);
 if(target===sheet&&!sheet.open){if(narrow.matches)sheet.showModal();else sheet.show();}
 (focused??view.querySelector('[data-close]'))?.focus({preventScroll:true});
}
function showInspector(view,from,keepFocus=false){
 if(inspector===view){if(from)inspectorReturn=from;return;}
 if(inspector?.matches('[data-workspace-inspector]'))requestClose();
 dismissInspector();inspector=view;inspectorReturn=from??null;
 document.body.classList.add('app-has-selection');mountInspector(view,keepFocus);
}
window.heartbeatShowWorkspaceInspector=showInspector;
window.heartbeatHideWorkspaceInspector=view=>{
 if(inspector!==view)return false;
 const hasReturn=!!inspectorReturn;closeSelection();return hasReturn;
};
sheet.addEventListener('cancel',event=>{event.preventDefault();requestClose();});
function showSelection(item,from){
const view=$('#app-selection').content.firstElementChild.cloneNode(true);
const heading=view.querySelector('h2');heading.textContent=item.name;
avatar(item,view.querySelector('.ui-avatar'));
const close=view.querySelector('[data-close]');close.onclick=closeSelection;
const last=item.chats?.[0];view.querySelector('.app-last-talk').textContent=last?
'Last talked '+date.format(new Date(last.day))+' on '+last.source:'No saved contact date';
const methods=view.querySelector('.app-methods');
const actionStatus=view.querySelector('.app-action-status');
const hasActions=window.heartbeatRenderWorkspaceActions?.(item,methods,message=>{actionStatus.textContent=message;});
reveal(view.querySelector('.app-selection-note'),!!hasActions);
if(item.connection){const link=el('a','View in Connections','ui-button');link.href='connections.html#connection='+encodeURIComponent(item.connection);methods.append(link);}
function section(cls,title){const area=view.querySelector(cls);area.append(el('h3',title));return area;}
drawTags(view.querySelector('.app-tags'),item);
if(item.chats?.length){
 const platforms=section('.app-platforms','Where you talk'), chips=el('div','','ui-chip-list');
 for(const source of new Set(item.chats.map(chat=>chat.source)))chips.append(el('span',source,'ui-chip'));
 platforms.append(chips);const chats=section('.app-chats','Chats');
 for(const chat of item.chats){const line=el('div','','ui-row');line.append(el('span',chat.label??'Direct'),el('small',date.format(new Date(chat.day))));chats.append(line);}
}
// Pages may add their own details to the shared panel, such as saved contact methods on People.
window.heartbeatWorkspaceDetails?.(item,view.querySelector('.app-extra'));
showInspector(view,from);selection=item;
document.dispatchEvent(new CustomEvent('heartbeat-selection',{detail:item}));}
wide.addEventListener('change',()=>{if(inspector)mountInspector(inspector);});
narrow.addEventListener('change',()=>{
 if(!wide.matches&&inspector&&sheet.open){sheet.close();mountInspector(inspector);}
});
document.addEventListener('keydown',event=>{
if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();if(!search.open)openSearch(document.activeElement);else query.focus();}
if(event.key==='Escape'&&!search.open&&!sheet.open&&!document.querySelector('dialog[open]')){
 if(inspector)requestClose();
 else if(sidebar.classList.contains('app-nav-open')){closeMenu();menu.focus();}}
else if(event.key==='Escape'&&sheet.open&&!narrow.matches&&!search.open){event.preventDefault();requestClose();}
});
let visiblePeople=[], recent=[];
function drawSearch(){
const value=query.value.trim().toLocaleLowerCase(), results=$('#app-results');
const matches=readable?visiblePeople.filter(person=>person.name.toLocaleLowerCase().includes(value)).slice(0,12):[];
results.replaceChildren(...matches.map(person=>{const button=row(person,person.chats[0]?.source);button.onclick=()=>closeSearch(person);return button;}));
$('#app-search-status').textContent=loadingPeople?'Loading saved people…':!readable?'Saved people could not be read.':
matches.length?'':value?'No matching people.':'No saved people.';}
function openSearch(from){if(!search.open){searchReturn=from;query.value='';drawSearch();search.showModal();}query.focus();}
query.addEventListener('input',drawSearch);
for(const button of all('[data-find]'))button.onclick=()=>openSearch(button);
search.querySelector('[data-close]').onclick=()=>closeSearch();
search.addEventListener('cancel',event=>{event.preventDefault();closeSearch();});
function selectPerson(person,from){
 if(person.connection&&window.heartbeatOpenGraphPerson?.(person.connection,from))return;
 showSelection(person,from);
}
function closeSearch(person){
 const from=searchReturn;searchReturn=null;
 search.close();
 if(!person){returnFocus(from);return;}
 selectPerson(person,inspector?.contains(from)?inspectorReturn??findButton():from);
}
window.heartbeatOpenWorkspacePerson=(id,from)=>{
const person=visiblePeople.find(item=>item.id===id||item.key===id);if(person)selectPerson(person,from);return !!person;};
function drawHome(){
const list=$('#home-recent');
if(list){const people=new Map(visiblePeople.map(person=>[person.key,person]));
const shown=recent.filter(([key])=>people.has(key)).slice(0,5);
list.replaceChildren(...shown.map(([key,day,source])=>{
const person=people.get(key), button=row(person,source,date.format(new Date(day)));
button.onclick=()=>showSelection(person,button);return button;}));
reveal($('#home-recent-empty'),!shown.length);}
}
function refresh(){
const pref=window.heartbeatChartPreferences;
try{
// The packed store chart loads business exclusions asynchronously. Never show unfiltered results or counts.
readable=!packedConnections||!!(pref&&window.heartbeatDecisions);
if(loadingPeople||!readable)visiblePeople=[];
else{
 const edits=pref?.read(),blocked=tag=>!!tag&&!!pref?.businessState(edits,tag,null).active;
 visiblePeople=people.filter(person=>!blocked(person.business))
  .map(person=>sheetCache?{...person,tags:personTags(person)}:person);
}
}catch{visiblePeople=[];readable=false;}
const taggable=visiblePeople.filter(person=>person.taggable);
const untagged=new Map(taggable.filter(person=>!person.tags.length).map(person=>[person.key,person]));
const left=untagged.size, tagged=taggable.length-left;
for(const [key,value] of [['people',visiblePeople.length],['triage',left]]){
const count=$('[data-nav-count="'+key+'"]');count.textContent=value||'';reveal(count,!!value);}
const progress=$('#home-tag-progress');
if(progress){
$('#home-tagged').textContent=String(tagged);$('#home-tag-total').textContent=String(taggable.length);
progress.max=taggable.length||1;progress.value=tagged;
$('#home-tag-left').textContent=left?left+' to go':'Everyone is tagged.';
reveal($('#home-tag-start'),left>0);reveal($('#home-tag-stats'),taggable.length>0);
reveal($('#home-tag-empty'),!taggable.length);
$('#home-tag-empty').textContent=readable?'No saved people to tag yet.':'Saved tags could not be read.';
const groups=JSON.parse($('#home-groups').textContent).map(group=>({...group,untagged:[...new Set(group.keys)].flatMap(key=>{
 const contact=untagged.get(key);return contact?[contact]:[];
})}));
const suggestion=groups.sort((a,b)=>b.untagged.length-a.untagged.length)[0], hint=$('#home-tag-group');
reveal(hint,!!suggestion?.untagged.length);
if(suggestion?.untagged.length){const title=hint.querySelector('strong');title.textContent=title.title=suggestion.name;
 hint.querySelector('.home-tag-group-members').replaceChildren(...suggestion.untagged.slice(0,2).map(person=>avatar(person)));
 hint.querySelector('small').textContent='Group chat · '+suggestion.untagged.length+' to tag';
 hint.querySelector('a').href='triage.html#tag-group='+encodeURIComponent(suggestion.route);}}
if(selection?.key){
 const person=visiblePeople.find(person=>person.key===selection.key);
 if(!person)closeSelection();
 else if(JSON.stringify(person.tags)!==JSON.stringify(selection.tags)){drawTags(inspector.querySelector('.app-tags'),person);selection=person;}
}
if(search.open)drawSearch();drawHome();}
const recentData=$('#home-recent-data');if(recentData)recent=JSON.parse(recentData.textContent);
refresh();document.addEventListener('heartbeat-chart-identities',refresh);
const finishLoadingPeople=()=>{loadingPeople=false;refresh();};
connectionsReady?.then(finishLoadingPeople,finishLoadingPeople);
document.addEventListener('heartbeat-sheet-readback',()=>{refresh();void sheetStatus();});
window.addEventListener('storage',refresh);window.addEventListener('focus',refresh);
const initialInspector=$('[data-workspace-inspector]:not([hidden])');
if(initialInspector)showInspector(initialInspector);
const greeting=$('#home-greeting');
if(greeting){
 const now=new Date(), timeZone=data.timeZone;
 const hour=Number(new Intl.DateTimeFormat('en-US',{timeZone,hour:'numeric',hourCycle:'h23'}).format(now));
 greeting.textContent=hour<12?'Good morning':hour<18?'Good afternoon':'Good evening';
 $('#home-date').textContent=new Intl.DateTimeFormat('en-US',{timeZone,weekday:'long',month:'long',day:'numeric'}).format(now);}
const stale=data.sources.flatMap(source=>{
 const oldest=Math.min(...source.dates.map(value=>Date.parse(value)).filter(Number.isFinite));
 const age=Math.floor((Date.now()-oldest)/86400000);return source.failing||Number.isFinite(age)&&age>=14?[{...source,age}]:[];
}).sort((a,b)=>Number(b.failing)-Number(a.failing)||b.age-a.age);
reveal($('.ui-attention'),stale.length>0);
const sourceTile=$('#home-source-tile');
if(sourceTile&&stale.length){
 const source=stale[0], line=source.failing?source.label+' needs attention':
 source.label+(source.dates.length>1?' has a save ':' is ')+source.age+' days old';
 const title=sourceTile.querySelector('strong');title.textContent=title.title=line;reveal(sourceTile,true);
}
if($('#home-attention-empty'))reveal($('#home-attention-empty'),!stale.length&&!data.reviewCount);
const sync=$('.app-sheet-status');
const syncLabel=sync.lastElementChild;
const savedSheetLabel=syncLabel.textContent;
async function sheetStatus(){
 if(!data.sheet||location.origin!==${JSON.stringify(TRIAGE_SYNC_ORIGIN)})return;
 try{
 const key=localStorage.getItem(${JSON.stringify(TRIAGE_SYNC_KEY)});if(!key){syncLabel.textContent=savedSheetLabel;return;}
 const response=await fetch('/v1/status',{headers:{${JSON.stringify(TRIAGE_SYNC_TOKEN_HEADER)}:key},credentials:'omit',cache:'no-store'});
 const state=response.ok?await response.json():null;
 if(state?.kind!=='heartbeat-triage-sync'||state.spreadsheetId!==data.sheet.id||state.selectedTab!==data.sheet.tab){syncLabel.textContent=savedSheetLabel;return;}
 const seconds=Math.max(0,Math.floor((Date.now()-Date.parse(state.syncedAt))/1000));
 syncLabel.textContent=Number.isFinite(seconds)?'Sheet synced · '+(seconds<60?'just now':seconds<3600?Math.floor(seconds/60)+' min ago':
 seconds<86400?Math.floor(seconds/3600)+' hr ago':Math.floor(seconds/86400)+' days ago'):'Sheet helper connected';
 }catch{syncLabel.textContent=savedSheetLabel;}
}
void sheetStatus();window.addEventListener('focus',sheetStatus);
})();`;
