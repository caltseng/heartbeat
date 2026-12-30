import { escape, jsonForHtml } from '../core/lib.ts';
import { chatChronology, PLATFORMS } from '../model/connection-graph.ts';
import type { ConnectionModel } from '../model/connection-types.ts';
import { initials } from '../model/connection-identity.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { chartTag, dashboardChartKey } from '../model/decision-keys.ts';
import { QUICK_TAG_HASH } from '../model/triage-sync-protocol.ts';
import type { ActivityRow } from './activity-summary.ts';
import { nodeBusinessTag } from './chart-preferences.ts';
import { contactName } from './contact-name.ts';
import { packContactInfo } from './contact-info.ts';
import { dashboardBrand } from './dashboard-assets.ts';
import { SHEET_TAG_CACHE_SOURCE } from './sheet-tag-cache.ts';
import { sourceCardState, type SourceAttention } from './source-attention.ts';
import { contactDateLines, type GroupContactDate } from './contact-dates.ts';
import { rawPhoneLabel, SHOW_NUMBERS_KEY } from './reach-out.ts';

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
  sparkle: '<path d="M12 3c0 5-4 9-9 9 5 0 9 4 9 9 0-5 4-9 9-9-5 0-9-4-9-9Z"/>',
  cross: '<path d="M10 3h4v5h5v4h-5v9h-4v-9H5V8h5z"/>',
  briefcase: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18M10 12v2h4v-2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.2V12l3.2 2"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  chart: '<path d="M4 20V11M10 20V5M16 20v-7M21 20H3"/>',
  edit: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14.5 6.5 3 3"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 3.5V8h4.5"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20.5V16h-4.5"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  previous: '<path d="M19 12H5m7-7-7 7 7 7"/>',
  bolt: '<path d="M13 2.5 4.5 13.5H12L11 21.5l8.5-11H12z"/>',
  skip: '<path d="M5 4l12 8L5 20zM19 4v16"/>',
  undo: '<path d="m9 5-5 5 5 5M4 10h11a5 5 0 0 1 0 10h-3"/>',
  repeat: '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  filter: '<path d="M4 6h16M7 12h10m-7 6h4"/>'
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
  { page: 'reach-out', file: 'reach-out.html', label: 'Reach out', icon: 'msg' },
  { page: 'connections', file: 'connections.html', label: 'Connections', icon: 'map' },
  { page: 'people', file: 'people.html', label: 'People', icon: 'users' },
  { page: 'triage', file: `triage.html${QUICK_TAG_HASH}`, label: 'Tag', icon: 'tag' },
  { page: 'link-people', file: 'link-people.html', label: 'Review links', icon: 'link' },
  { page: 'activity', file: 'activity.html', label: 'Activity', icon: 'chart' },
  { page: 'sources', file: 'sources.html', label: 'Sources', icon: 'db' }
] as const;
export type WorkspacePage = typeof WORKSPACE_PAGES[number]['page'];

export function workspaceGroups(graph: ConnectionModel,
  routes: ReadonlyMap<string, { route: string; canTag: boolean }> = new Map()) {
  const groups = new Map(graph.groups.map(node => [node.groupChat, node]));
  const chats = graph.chats.filter(chat => groups.has(chat.id));
  if (!chats.length) return [];
  const people = new Map(graph.nodes.filter(node => !node.isOwner).map(node => [node.id, node]));
  return chatChronology(chats, graph.timeZone ?? 'UTC').map(({ chat, day }) => {
    const node = groups.get(chat.id)!;
    return { id: chat.id, name: node.label, initials: node.initials, connection: node.id, ...routes.get(chat.id),
      source: PLATFORMS[chat.platform], day, members: [...new Set(chat.members)].flatMap(id => {
        const member = people.get(id);
        return member ? [{ name: member.label, initials: member.initials, key: member.sheetContactKey,
          business: nodeBusinessTag(member), basis: member.business }] : [];
      }), known: chat.membersKnown !== false, unlinked: chat.unlinkedMembers };
  });
}

export function workspaceChrome(snapshot: ContactSnapshot, activity: ActivityRow[] = [], {
  reviewCount, reviewItems, photoFor, connectionsByContact, addressNames, untaggableIds, storeBacked = false,
  groups = [], portraitKeys, duplicatePairs, groupDates
}: {
  reviewCount?: number; reviewItems?: LinkReviewItems; photoFor?: (key: string) => string | undefined;
  connectionsByContact?: ReadonlyMap<string, string>; addressNames?: ReadonlyMap<string, string>;
  untaggableIds?: ReadonlySet<string>;
  storeBacked?: boolean;
  groups?: ReturnType<typeof workspaceGroups>;
  portraitKeys?: ReadonlyMap<string, string>;
  duplicatePairs?: DuplicatePair[];
  groupDates?: ReadonlyMap<string, readonly GroupContactDate[]>;
} = {}) {
  const direct = new Map<string, ActivityRow[]>();
  for (const row of activity) if (row.direct && row.contactKey) {
    const rows = direct.get(row.contactKey) ?? [];
    if (!rows.some(prior => prior.platform === row.platform)) rows.push(row);
    direct.set(row.contactKey, rows);
  }
  return { reviewCount, reviewItems, storeBacked, groups, portraitKeys, duplicatePairs, people: snapshot.contacts.map(contact => {
    const key = contact.sourceKey;
    const name = contactName(contact, addressNames).name ?? contact.addresses[0]?.value ?? 'Unnamed contact';
    return { key, id: contact.id, name, initials: initials(name), photo: photoFor?.(key), tags: contact.sheet?.friendshipTags ?? [],
      taggable: !!contact.sheet && !untaggableIds?.has(contact.id), unsaved: !contact.sheet, business: chartTag('', key), connection: connectionsByContact?.get(key),
      groupDate: groupDates?.get(key)?.[0], contact: packContactInfo(contact),
      chats: (direct.get(key) ?? []).map(row => ({ day: row.day, at: row.at, source: PLATFORMS[row.platform], nameMatched: row.nameMatched })) };
  }) };
}
export type WorkspaceChrome = ReturnType<typeof workspaceChrome>;

export function workspaceHeader(page: WorkspacePage, hasSheet: boolean, reviewCount?: number, saveStatus = false, inlineSheetStatus = false): string {
  const current = WORKSPACE_PAGES.find(entry => entry.page === page)?.label ?? page;
  const savedSheet = hasSheet && !inlineSheetStatus;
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
      `<a class="ui-link" href="${entry.file}"${entry.page === page ? ' aria-current="page"' : ''}>${contents}</a>`}</li>`;
  }).join('');
  const brand = dashboardBrand();
  return `<header class="app-sidebar"><div class="app-brand-row">
<a class="ui-link app-brand" href="dashboard.html"><picture>
<source media="(max-width: 899px)" srcset="${brand.icon}" width="274" height="252">
<img src="${brand.wordmark}" width="486" height="90" alt="Heartbeat home">
</picture></a><span class="app-mobile-title">${current}</span>
${search}<button type="button" class="ui-icon-button app-menu" aria-label="Toggle navigation" aria-expanded="false" aria-controls="app-nav" title="Menu">${icon('menu')}</button>
</div><nav id="app-nav" class="site-nav" aria-label="Workspace pages"><ul>${nav}</ul></nav>
<div class="app-sheet-status"${savedSheet || saveStatus ? '' : ' hidden'}${saveStatus ? ' data-save-status' : ''}>${icon('sync')}<span id="workspace-save-label" role="status">${saveStatus ? 'Checking saves' : savedSheet ? 'Using saved Sheet' : ''}</span>${saveStatus ?
    '<button id="workspace-save-retry" class="ui-button" type="button" aria-label="Retry saving changes" hidden>Retry</button>' +
    '<button id="workspace-save-approve" class="ui-button" type="button" hidden>Add Christian column</button>' +
    '<p id="workspace-save-warning" role="status" hidden></p>' +
    '<button id="workspace-save-ack" class="ui-button" type="button" aria-describedby="workspace-save-warning" hidden>Acknowledge</button>' : ''}</div></header>`;
}

const workspaceFind = () => `<button type="button" class="ui-button app-find" data-find>${icon('search')}Find anyone <kbd>Ctrl K</kbd></button>`;
export const workspaceHeadActions = () => `<div class="app-head-actions">${workspaceFind()}
<button type="button" class="ui-icon-button ui-ghost" data-business-saves aria-label="Recent saves" title="Recent saves" hidden>${icon('clock')}</button></div>`;
export const pageHeading = (title: string, subtitle: string) =>
  `<div class="app-page-heading"><h1>${escape(title)}</h1>${subtitle ? `<p class="muted">${escape(subtitle)}</p>` : ''}</div>`;
export const PORTRAIT_STYLE = `[data-portrait-hidden] > img{display:none!important}
.portrait-action:not([hidden]){display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2)}`;
export const PORTRAIT_SCRIPT = `(()=>{
const prefix='heartbeat.wrongPhoto.v1:';
const portraitKeys=new Map(JSON.parse(document.getElementById('workspace-data').textContent).portraitKeys);
const storedKey=key=>prefix+(portraitKeys.get(key)??key);
const hidden=key=>!!key&&localStorage.getItem(storedKey(key))==='1';
function mark(badge,key){
 if(key)badge.dataset.personPortrait=key;
 else delete badge.dataset.personPortrait;
 badge.toggleAttribute('data-portrait-hidden',hidden(key));
 return badge;
}
function refresh(){
 for(const badge of document.querySelectorAll('[data-person-portrait]'))mark(badge,badge.dataset.personPortrait);
 document.dispatchEvent(new Event('heartbeat-portraits'));
}
function action(panel,key,photo){
 const button=panel.querySelector('[data-wrong-photo]'),row=button.parentElement;
 const removed=hidden(key),available=!!(key&&photo&&window.heartbeatEditStore);
 row.hidden=!available;
 button.disabled=available&&window.heartbeatEditStore.mode()!=='connected';
 button.textContent=removed?'Undo':'Wrong photo';
 button.setAttribute('aria-label',removed?'Undo photo removal':'Wrong photo');
 button.onclick=()=>{
   const status=row.querySelector('[role=status]');
   try{
     if(removed)localStorage.removeItem(storedKey(key));
     else localStorage.setItem(storedKey(key),'1');
   }catch(error){status.textContent=error.message;return;}
   refresh();
   status.textContent=removed?'Photo restored.':'Photo removed.';
 };
}
window.heartbeatPortrait={hidden,mark,action};
window.addEventListener('storage',event=>{if(event.key===null||event.key.startsWith(prefix))refresh();});
window.addEventListener('heartbeat-edit-store',refresh);
refresh();
})();`;

export function selectionPanel({ id, nameId, avatarId, summaryId, closeId = '', closeLabel = 'Close details', before = '', body }: {
  id: string; nameId: string; avatarId: string; summaryId: string; closeId?: string; closeLabel?: string; before?: string; body: string;
}) {
  return `<section class="app-selection" id="${id}" data-workspace-inspector aria-labelledby="${nameId}" hidden>
${before}<div class="app-dialog-heading"><span id="${avatarId}" class="app-selection-avatar" aria-hidden="true"></span>
<div><h2 id="${nameId}" tabindex="-1"></h2><p id="${summaryId}" class="muted app-last-talk"></p></div>
<button type="button"${closeId ? ` id="${closeId}"` : ''} class="ui-icon-button ui-ghost" data-close aria-label="${closeLabel}" title="${closeLabel}">${icon('x')}</button></div>
<div class="portrait-action" hidden><button type="button" class="ui-button app-selection-link" data-wrong-photo>Wrong photo</button><span class="muted" role="status"></span></div>
${body}</section>`;
}

export const workspaceDetails = (page: WorkspacePage, editor = '') => `<aside class="app-side" aria-label="Selection">
<div class="app-side-empty">${icon('users')}<p>Select a person or group to see their details.</p></div>
</aside><dialog class="app-dialog" id="app-search" aria-labelledby="app-search-title">
<div class="app-dialog-heading"><h2 id="app-search-title">Find anyone</h2>
<button type="button" class="ui-icon-button" data-close aria-label="Close search" title="Close">${icon('x')}</button></div>
<input class="ui-input" type="search" id="app-query" aria-label="Search by name" placeholder="Search by name" autocomplete="off">
<div id="app-results"></div><p class="muted" id="app-search-status" role="status"></p></dialog>
<dialog class="app-dialog" id="app-saves" aria-labelledby="recent-saves-title">
<div class="app-dialog-heading"><h2 id="recent-saves-title">Recent saves</h2>
<button type="button" class="ui-icon-button" data-close aria-label="Close recent saves" title="Close">${icon('x')}</button></div>
<ul class="recent-save-list" aria-label="Business choices"></ul>
<p class="recent-save-status muted" role="status"></p></dialog>
<dialog class="app-dialog app-sheet" id="app-mobile-details" aria-label="Selection details"></dialog>
<div id="app-inspector-cache" hidden>${selectionPanel({
    id: page === 'people' ? 'contact-inspector' : 'workspace-selection',
    nameId: 'selected-contact', avatarId: 'selected-avatar', summaryId: 'selected-summary',
    before: '<button type="button" class="ui-button app-selection-link" data-selection-back hidden>Back</button>',
    body: `<div class="app-methods"></div><p class="app-action-status muted" role="status"></p>
<section class="app-contact" aria-label="Contact info" hidden><h3>Contact info</h3></section>
${editor || '<section class="app-tags" hidden></section>'}
<section class="app-platforms" hidden></section><section class="app-chats" hidden></section>
<section class="app-members" hidden></section>
<div class="app-selection-extra" hidden><p id="selected-household" hidden></p>
<p id="selected-activity" hidden></p><details><summary class="ui-disclosure">Contact reference</summary><p id="selected-person" class="muted"></p></details></div>
<a id="selected-connection" class="ui-button app-selection-link" hidden>View in Connections</a>`
  })}</div>`;

export function workspaceData(chrome: WorkspaceChrome, sources: SourceAttention[], timeZone: string, snapshot: ContactSnapshot,
  legacyConnectionAnchors?: string[]) {
  // Keep the offline search index compact; it travels with every standalone page.
  const people = chrome.people.map(({ key, id, name, initials, photo, tags, taggable, unsaved, business, connection, chats, groupDate, contact }) => {
    const saved = contact && (contact[0].length || contact[1].length) ? contact : null;
    return [key === dashboardChartKey(id) ? null : key, id, name, initials, tags, +taggable, business,
      chats.map(({ day, source, nameMatched, at }) => groupDate?.day === day && at ? [day, source, nameMatched ?? null, at] :
        nameMatched ? [day, source, nameMatched] : [day, source]), connection ?? null, photo ?? null,
      ...(groupDate || saved || unsaved ? [groupDate ?? null] : []), ...(saved || unsaved ? [saved] : []), ...(unsaved ? [1] : [])];
  });
  return `<script id="workspace-data" type="application/json">${jsonForHtml({
    people, groups: chrome.groups, reviewCount: chrome.reviewCount, review: chrome.reviewItems, timeZone, legacyConnectionAnchors,
    ...(chrome.portraitKeys?.size ? { portraitKeys: [...chrome.portraitKeys] } : {}),
    duplicatePairs: chrome.duplicatePairs?.length ? chrome.duplicatePairs : undefined,
    sheet: snapshot.sheet ? { id: snapshot.sheet.spreadsheetId, tab: snapshot.sheet.selectedTab,
      gridId: snapshot.sheet.selectedGridId,
      aliasRevision: sheetAliasRevision(snapshot.sheet),
      ...(chrome.storeBacked ? { storeBacked: true } : { retrievedAt: snapshot.sheet.retrievedAt }) } : null,
    sources
  })}</script>`;
}

export const WORKSPACE_SCRIPT = `(()=>{
const $=s=>document.querySelector(s), all=s=>document.querySelectorAll(s);
const data=JSON.parse($('#workspace-data').textContent);
if(document.body.dataset.workspacePage==='connections'){
 const redirectReachOut=()=>{
  if(location.hash==='#reach-out-heading')location.replace('reach-out.html'+location.hash);
 };
 redirectReachOut();window.addEventListener('hashchange',redirectReachOut);
}
if(document.body.dataset.workspacePage==='home'){
 const anchors=new Set(data.legacyConnectionAnchors);
 const redirect=()=>{const hash=location.hash;if(hash.startsWith('#connection=')||anchors.has(hash.slice(1)))location.replace('connections.html'+hash);};
 redirect();window.addEventListener('hashchange',redirect);
}
${SHEET_TAG_CACHE_SOURCE}
const sheetCache=data.sheet&&Object.hasOwn(data.sheet,'retrievedAt')?data.sheet:null;
const retrieved=Date.parse(sheetCache?.retrievedAt);
if(sheetCache)document.addEventListener('heartbeat-sheet-undo',({detail})=>{
 const {restoredTags,waitUntil}=detail??{},observedAt=Date.parse(restoredTags?.savedAt);
 if(!Array.isArray(restoredTags?.contacts)||!Number.isFinite(observedAt))return;
 for(const {contactId,current} of restoredTags.contacts){
  const key=sheetCacheKey(sheetCache.id,sheetCache.tab,contactId);
  waitUntil(withSheetCacheLock(key,()=>{
  const raw=localStorage.getItem(key);
  let previous=null;try{previous=JSON.parse(raw);}catch{ /* An invalid cache entry can be replaced by the verified read-back. */ }
  if(!current){
   localStorage.setItem(key,JSON.stringify(mergeSheetCache(previous,
    {tags:null,christianStatus:null,unconfirmedChristianStatus:null,christianStatusBlank:false},observedAt)));
   return;
  }
  const {tags,christianStatus,christianStatusNative,christianStatusBlank}=current;
  localStorage.setItem(key,JSON.stringify(mergeSheetCache(previous,{...(validTags(tags)?{tags}:{}),
   ...(typeof christianStatus==='boolean'?{
   christianStatus:christianStatusNative?christianStatus:undefined,
   unconfirmedChristianStatus:!christianStatusNative&&!christianStatusBlank?christianStatus:undefined,
   christianStatusBlank}: {})},observedAt)));
  }));
 }
});
function personTags(person){
 if(!sheetCache||!person.taggable)return person.tags;
 const raw=localStorage.getItem(sheetCacheKey(sheetCache.id,sheetCache.tab,person.id));
 if(raw===null)return person.tags;
 let saved;try{saved=JSON.parse(raw);}catch{return person.tags;}
 return confirmedSheetTags(saved,retrieved)??person.tags;
}
const dashboardChartKey=${dashboardChartKey.toString()};
const people=data.people.map(([key,id,name,initials,tags,taggable,business,chats,connection,photo,groupDate,contact,unsaved])=>
 ({key:key??dashboardChartKey(id),id,name,initials,tags,taggable,business,unsaved,chats:chats.map(([day,source,nameMatched,at])=>({day,source,nameMatched,at})),connection,photo,groupDate:groupDate??undefined,
  contact:window.heartbeatContactInfo?.unpack(contact)??null}));
const avatarTone=${avatarTone.toString()};
const menu=$('.app-menu'), sidebar=$('.app-sidebar'), search=$('#app-search'), query=$('#app-query');
const side=$('.app-side'), sheet=$('#app-mobile-details'), cache=$('#app-inspector-cache');
const wide=matchMedia('(min-width:1360px)'), narrow=matchMedia('(max-width:899px)');
// Fragment links and sticky headings clear the whole mobile header, including a wrapped save-status row.
function syncWorkspaceTop(){
 if(!sidebar)return;
 if(!narrow.matches){document.documentElement.style.removeProperty('--workspace-top');return;}
 if(!sidebar.classList.contains('app-nav-open'))
  document.documentElement.style.setProperty('--workspace-top',sidebar.offsetHeight+'px');
}
syncWorkspaceTop();
if(sidebar&&window.ResizeObserver)new ResizeObserver(syncWorkspaceTop).observe(sidebar);
narrow.addEventListener('change',syncWorkspaceTop);
if(narrow.matches&&location.hash)addEventListener('load',()=>{
 let target=null;try{target=document.getElementById(decodeURIComponent(location.hash.slice(1)));}catch{}
 target?.scrollIntoView();},{once:true});
const date=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
const contactDateLines=${contactDateLines.toString()};
const rawPhoneLabel=${rawPhoneLabel.toString()},NUMBERS_KEY=${JSON.stringify(SHOW_NUMBERS_KEY)};
const today=new Intl.DateTimeFormat('en-US',{year:'numeric',timeZone:data.timeZone||'UTC'}).format(new Date());
const packedConnections=!!$('#connections-bundle'), connectionsReady=window.heartbeatConnectionsReady;
const detail=cache.querySelector('.app-selection'), groups=new Map(data.groups.map(group=>[group.id,group]));
const groupsByRoute=new Map(data.groups.filter(group=>group.route).map(group=>[group.route,group]));
const peopleByKey=new Map(people.map(person=>[person.key,person]));
const groupChats=new Map();
for(const group of groups.values())for(const {key} of group.members)if(key){
 const rows=groupChats.get(key)??new Set();rows.add(group.id);groupChats.set(key,rows);}
const sourceMarks={Gmail:['@','gmail'],Messenger:['M','messenger'],Instagram:['IG','instagram'],Messages:['M','messages'],
 GroupMe:['#','groupme'],WhatsApp:['W','whatsapp']};
let selection=null, inspector=null, inspectorReturn=null, searchReturn=null, readable=true, loadingPeople=!!connectionsReady, edits;
let selectionExtra=null, selectionPath=[], shownMembers=[];
function el(tag,value,cls){const node=document.createElement(tag);if(value)node.textContent=value;if(cls)node.className=cls;return node;}
const recentSaves=$('#app-saves'),recentButton=$('[data-business-saves]');
const recentList=recentSaves.querySelector('.recent-save-list'),recentStatus=recentSaves.querySelector('.recent-save-status');
let recentReturn=null;
function drawBusinessSaves(){
 const preferences=window.heartbeatChartPreferences,saves=preferences?.recentBusinessSaves()??[];
 if(recentButton)recentButton.hidden=!saves.length;
 if(!recentSaves.open)return;
 recentList.replaceChildren(...saves.map(save=>{
   const item=el('li','','recent-save'),title=el('strong',save.name+(save.on?' marked as business':' marked not a business'),'ui-ellipsis');
   title.title=title.textContent;
   const undo=el('button','','ui-icon-button ui-ghost');undo.type='button';undo.title='Undo';
   undo.setAttribute('aria-label','Undo: '+title.textContent);undo.dataset.workspaceEdit='';
   undo.innerHTML=${JSON.stringify(icon('undo'))};
   undo.onclick=()=>{
     if(!preferences.undoBusinessSave(save)){recentStatus.textContent='Could not undo the business choice. It may have changed.';return;}
     recentStatus.textContent='Business choice undone.';recentSaves.querySelector('[data-close]').focus();
   };
   item.append(title,undo);return item;
 }));
}
window.heartbeatOpenRecentSaves=from=>{
 recentReturn=from;recentStatus.textContent='';recentSaves.showModal();drawBusinessSaves();
 recentSaves.dispatchEvent(new Event('heartbeat-recent-saves-open'));
};
if(recentButton)recentButton.onclick=()=>window.heartbeatOpenRecentSaves(recentButton);
recentSaves.querySelector('[data-close]').onclick=()=>recentSaves.close();
recentSaves.addEventListener('close',()=>{returnFocus(recentReturn);recentReturn=null;});
document.addEventListener('heartbeat-business-saves',drawBusinessSaves);
drawBusinessSaves();
function avatar(item,node=el('span','','ui-avatar')){
node.classList.add('ui-tone-'+(item.tone??avatarTone(item.name)));node.textContent=item.initials??Array.from(item.name)[0]??'';
if(item.photo){const img=el('img');img.alt='';img.hidden=true;img.onload=()=>{img.hidden=false;};img.src=item.photo;node.append(img);window.heartbeatPortrait.mark(node,item.key);}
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
 const replacement=node?.dataset.selectionContact&&[...all('[data-selection-contact]')].find(button=>
   button.dataset.selectionContact===node.dataset.selectionContact&&button.getClientRects().length);
 const target=node!==document.body&&node?.isConnected&&node.getClientRects().length?node:replacement||findButton();
 target?.focus({preventScroll:true});
}
function dismissInspector(){
 const previous=inspector;inspector=null;selection=null;
 if(previous===detail){
   previous.hidden=true;
   selectionPath=[];selectionExtra=null;
   if(previous.querySelector('#connection-tag-editor'))window.heartbeatShowConnectionTags?.(null,null,false);
   document.dispatchEvent(new Event('heartbeat-workspace-selection-closed'));
   document.dispatchEvent(new CustomEvent('heartbeat-selection',{detail:null}));
 }
 if(previous)cache.append(previous);
 if(sheet.open)sheet.close();reveal($('.app-side-empty'),true);
}
function closeSelection(){
 const from=inspectorReturn;inspectorReturn=null;dismissInspector();
 if(from)returnFocus(from);
}
function requestClose(){inspector?.querySelector('[data-close]')?.click();}
function drawTags(area,person){
 if(!area)return;
 reveal(area,!!person);
 if(!person)return;
 area.replaceChildren(el('h3','Tags'));
 const chips=el('div','','ui-chip-list');
 for(const tag of person.tags??[]){const chip=el('span',tag,'ui-chip');chip.title=tag;chips.append(chip);}
 area.append(chips.children.length?chips:el('p','No saved tags.','muted'));
}
function drawContact(area,key){
 const person=key?peopleByKey.get(key):null;
 const show=!!area&&!!person&&!!window.heartbeatContactInfo;
 if(area)reveal(area,show);
 if(show){area.replaceChildren(area.firstChild,heartbeatContactInfo.render(person.contact,person.name,{label:'Contact info for '+person.name}));
 document.dispatchEvent(new CustomEvent('heartbeat-contact-drawn',{detail:{area,person}}));}
 return show;
}
window.heartbeatDrawContactInfo=drawContact;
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
 if(inspector&&inspector!==detail)requestClose();
 dismissInspector();inspector=view;inspectorReturn=from??null;
 mountInspector(view,keepFocus);
}
window.heartbeatShowWorkspaceInspector=showInspector;
window.heartbeatHideWorkspaceInspector=view=>{
 if(inspector!==view)return false;
 const hasReturn=!!inspectorReturn;closeSelection();return hasReturn;
};
sheet.addEventListener('cancel',event=>{event.preventDefault();requestClose();});
detail.querySelector('[data-close]').onclick=closeSelection;
function sourceMark(source){
 const [glyph,key]=sourceMarks[source]??['·','other'];
 const mark=el('span',glyph,'ui-source-mark ui-source-'+key);
 mark.setAttribute('aria-hidden','true');return mark;
}
const selectionBack=detail.querySelector('[data-selection-back]');
selectionBack.onclick=()=>{
 const previous=selectionPath.pop();
 if(previous)showSelection(previous.item,selectionBack,previous.extra,true);
};
function showSelection(item,from,extra=null,returning=false){
 const group=Array.isArray(item.members), heading=detail.querySelector('h2');
 const inPanel=detail.contains(from), opener=inPanel?inspectorReturn:from;
 if(inPanel&&selection!==item&&!returning)selectionPath.push({item:selection,extra:selectionExtra});
 else if(!inPanel)selectionPath=[];
 reveal(selectionBack,selectionPath.length>0);
 if(selectionPath.length)selectionBack.textContent=Array.isArray(selectionPath.at(-1).item.members)?'Back to group':'Back to person';
 shownMembers=group?visibleMembers(item):[];
 const last=group?item:item.chats[0];
 heading.textContent=heading.title=item.name;
 const portrait=group?el('span','','ui-couple'):avatar(item);
 if(group){
   const faces=shownMembers.slice(0,2);
   portrait.append(...(faces.length?faces:[item]).map(member=>avatar(peopleByKey.get(member.key)??member)));
 }
 detail.querySelector('.app-selection-avatar').replaceChildren(portrait);
 detail.querySelector('[data-wrong-photo]').parentElement.querySelector('[role=status]').textContent='';
 window.heartbeatPortrait.action(detail,group?null:item.key,item.photo);
 const summary=detail.querySelector('.app-last-talk');
 if(!group&&item.groupDate)summary.replaceChildren(...contactDateLines(last,item.groupDate,today).map(line=>el('span',line,'contact-date-line')));
 else summary.textContent=last?.day?
  (group?'Last active ':'Contacted ')+date.format(new Date(last.day))+' on '+last.source:
  group?'No saved activity date':'No saved contact date';
 const methods=detail.querySelector('.app-methods'), actionStatus=detail.querySelector('.app-action-status');
 methods.replaceChildren();actionStatus.textContent='';
 if(!group)window.heartbeatRenderWorkspaceActions?.(item,methods,message=>{actionStatus.textContent=message;});
 drawContact(detail.querySelector('.app-contact'),group?null:item.key);
 const link=$('#selected-connection');reveal(link,!!item.connection);
 if(item.connection)link.href='connections.html#connection='+encodeURIComponent(item.connection);
 const saved=detail.querySelector('.app-selection-extra');saved.querySelector('details').open=false;reveal(saved,!!extra);
 for(const field of ['household','activity','person']){
   const node=$('#selected-'+field),value=extra?.[field];
   node.replaceChildren(...(Array.isArray(value)?value:value?[value]:[]));reveal(node,node.hasChildNodes());
 }
 const tagRow=detail.querySelector('#connection-tag-row');
 if(tagRow){
  reveal(tagRow,!group);
  const chips=tagRow.querySelector('.app-tags');
  chips.replaceChildren(...(group?[]:item.tags.map(tag=>{const chip=el('span',tag,'ui-chip');chip.title=tag;return chip;})));
  if(!chips.childElementCount)chips.textContent='No tags yet';
  const methods=item.contact?.methods??[];
  const one=type=>{const found=methods.filter(method=>method.type===type&&method.links.length);return found.length===1?found[0].value:undefined;};
  const email=one('email'),phone=one('phone');
  const candidate=!group&&item.unsaved&&(email||phone)?{key:item.key,name:item.name,email,phone,connection:item.connection}:null;
  window.heartbeatShowConnectionTags?.(group?null:item.id,group?null:
    document.body.dataset.workspacePage==='triage'?item.id:item.key,!group&&(item.taggable||!!candidate),
    null,[],false,null,null,null,candidate);
 }else drawTags(detail.querySelector('.app-tags'),group?null:item);
 const history=group?[item]:[...item.chats,...[...groupChats.get(item.key)??[]].map(id=>groups.get(id))]
  .sort((a,b)=>(b.day??'').localeCompare(a.day??''));
 function section(cls,title,show){
   const area=detail.querySelector(cls);area.replaceChildren(el('h3',title));reveal(area,show);return area;
 }
 const platforms=section('.app-platforms','Where you talk',history.length), chips=el('div','','ui-chip-list');
 for(const source of new Set(history.map(chat=>chat.source))){
   const chip=el('span','','ui-chip ui-source-chip');chip.append(sourceMark(source),source);chips.append(chip);
 }
 platforms.append(chips);
 const chats=section('.app-chats','Chats',history.length);
 for(const chat of history){
   const isGroup=!!chat.members, open=isGroup&&!group;
   const line=el(open?'button':'div','','ui-row');
   const title=el('span',isGroup?chat.name:'Direct','ui-row-copy ui-ellipsis');title.title=title.textContent;
   if(open){line.type='button';line.onclick=()=>showSelection(chat,line);}
   line.append(sourceMark(chat.source),title,el('small',chat.day?date.format(new Date(chat.day)):'Date unknown'));chats.append(line);
 }
 const members=section('.app-members','Members',group);
 if(group){
   if(!shownMembers.length)members.append(el('p','No saved members to show.','muted'));
   for(const member of shownMembers){
     const person=peopleByKey.get(member.key);
     if(person){const button=row(member);button.onclick=()=>selectPerson(person,button);members.append(button);}
     else{const line=el('div','','ui-row');line.append(avatar(member),el('span',member.name,'ui-row-copy'));members.append(line);}
   }
   if(item.unlinked||item.unlinked===null||!item.known)
     members.append(el('p',item.unlinked?item.unlinked+' other members not listed':'Member count unknown','muted'));
   if(item.canTag){
     const tagGroup=el('a','Tag group','ui-button');tagGroup.href='triage.html#tag-group='+encodeURIComponent(item.route);
     tagGroup.onclick=event=>{
       // On Tag, open in place so closing returns focus here; hash routing would use the Tag groups summary.
       if(window.heartbeatReopenGroupTagReview?.(item.route,tagGroup))event.preventDefault();
     };
     members.querySelector('h3').after(tagGroup);
   }
 }
 detail.hidden=false;showInspector(detail,opener);
 if(inPanel)heading.focus({preventScroll:true});
 selection=item;selectionExtra=extra;
 document.dispatchEvent(new CustomEvent('heartbeat-selection',{detail:item}));
}
wide.addEventListener('change',()=>{if(inspector)mountInspector(inspector);});
narrow.addEventListener('change',()=>{
 if(!wide.matches&&inspector&&sheet.open){sheet.close();mountInspector(inspector);}
});
document.addEventListener('keydown',event=>{
if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();if(!search.open)openSearch(document.activeElement);else query.focus();}
if(event.key==='Escape'&&!search.open&&!sheet.open&&!document.querySelector('dialog[open]')){
 if(inspector)requestClose();
 else if(sidebar.classList.contains('app-nav-open')){closeMenu();menu.focus();}}
else if(event.key==='Escape'&&sheet.open&&!narrow.matches&&!document.querySelector('dialog:modal')){event.preventDefault();requestClose();}
});
let visiblePeople=[], recent=[];
function visibleMembers(group){
 const pref=window.heartbeatChartPreferences;
 return !readable?[]:group.members.filter(member=>!pref?.businessState(edits,member.business,member.basis).active&&
   (!peopleByKey.has(member.key)||visiblePeople.some(person=>person.key===member.key)));
}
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
function selectPerson(person,from,extra){
 if(person.connection&&window.heartbeatOpenGraphPerson?.(person.connection,from))return;
 showSelection(person,from,extra);
}
function closeSearch(person){
 const from=searchReturn;searchReturn=null;
 search.close();
 if(!person){returnFocus(from);return;}
 selectPerson(person,inspector?.contains(from)?inspectorReturn??findButton():from);
}
window.heartbeatOpenWorkspacePerson=(id,from,extra)=>{
const person=visiblePeople.find(item=>item.id===id||item.key===id);if(person)selectPerson(person,from,extra);return !!person;};
window.heartbeatHasWorkspaceGroup=id=>groupsByRoute.has(id);
window.heartbeatOpenWorkspaceGroup=(id,from)=>{
const group=groups.get(id)??groupsByRoute.get(id);if(readable&&group){showSelection(group,from);return true;}return false;};
window.heartbeatCloseWorkspacePerson=()=>{if(inspector===detail)closeSelection();};
function drawHome(){
const list=$('#home-recent');
if(list){let numbers=false;try{numbers=localStorage.getItem(NUMBERS_KEY)==='true';}catch{}
const people=new Map(visiblePeople.filter(person=>numbers||!rawPhoneLabel(person.name)).map(person=>[person.key,person]));
const shown=recent.filter(([key])=>people.has(key)).slice(0,5);
if(JSON.stringify(shown)===list.dataset.shown)return;
list.dataset.shown=JSON.stringify(shown);
list.replaceChildren(...shown.map(([key,day,source])=>{
const person=people.get(key), button=person.groupDate?row(person):row(person,source,date.format(new Date(day)));
if(person.groupDate){
 const copy=button.querySelector('.ui-row-copy');
 copy.append(...contactDateLines(person.chats[0],person.groupDate,today).map(line=>el('small',line,'contact-date-line')));}
button.onclick=()=>{const current=visiblePeople.find(item=>item.key===key);if(current)selectPerson(current,button);};return button;}));
reveal($('#home-recent-empty'),!shown.length);}
}
function refresh(){
const pref=window.heartbeatChartPreferences;
try{
// The packed store chart loads business exclusions asynchronously. Never show unfiltered results or counts.
readable=!packedConnections||!!(pref&&window.heartbeatDecisions);
if(loadingPeople||!readable)visiblePeople=[];
else{
 edits=pref?.read();const blocked=tag=>!!tag&&!!pref?.businessState(edits,tag,null).active;
 const merged=window.heartbeatSheetMerged?.ids;
const added=(window.heartbeatCreatedContacts?.()??[]).filter(row=>!people.some(person=>person.id===row.id));
const matched=new Set();
const current=people.map(person=>{
 const row=person.unsaved&&added.find(row=>!matched.has(row.id)&&(row.candidateKey===person.key||
   row.connection&&row.connection===person.connection&&people.filter(other=>other.connection===row.connection).length===1));
 if(!row)return person;
 matched.add(row.id);
 return {...person,id:row.id,tags:row.tags,taggable:true,unsaved:false};
});
for(const row of added)if(!matched.has(row.id))current.push({id:row.id,key:row.key,name:row.name,tags:row.tags,taggable:true,
 chats:[],connection:row.connection,initials:row.name.split(/\\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase()});
visiblePeople=current.filter(person=>!blocked(person.business)&&!merged?.has(person.id))
  .map(person=>sheetCache?{...person,tags:personTags(person)}:person);
}
}catch{visiblePeople=[];readable=false;}
const taggable=visiblePeople.filter(person=>person.taggable);
const untagged=new Map(taggable.filter(person=>!person.tags.length).map(person=>[person.key,person]));
const left=untagged.size, tagged=taggable.length-left;
let showNumbers=false;try{showNumbers=localStorage.getItem(NUMBERS_KEY)==='true';}catch{}
const shownPeople=showNumbers?visiblePeople.length:visiblePeople.filter(person=>!rawPhoneLabel(person.name)).length;
for(const [key,value] of [['people',shownPeople],['triage',left]]){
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
 const action=hint.querySelector('button');action.onclick=()=>window.heartbeatOpenWorkspaceGroup(suggestion.id,action);}}
if(selection?.key){
 const person=visiblePeople.find(person=>person.key===selection.key);
 if(!person)closeSelection();
 else if(!detail.querySelector('#connection-tag-row')&&JSON.stringify(person.tags)!==JSON.stringify(selection.tags)){
   drawTags(inspector.querySelector('.app-tags'),person);selection=person;}
}
else if(selection?.members){
 if(!readable)closeSelection();
 else if(visibleMembers(selection).length!==shownMembers.length||
   visibleMembers(selection).some((member,i)=>member!==shownMembers[i]))showSelection(selection,selectionBack,null,true);
}
if(search.open)drawSearch();drawHome();}
const recentData=$('#home-recent-data');if(recentData)recent=JSON.parse(recentData.textContent);
refresh();document.addEventListener('heartbeat-chart-identities',refresh);
const finishLoadingPeople=()=>{loadingPeople=false;refresh();drawBusinessSaves();};
connectionsReady?.then(finishLoadingPeople,finishLoadingPeople);
document.addEventListener('heartbeat-sheet-readback',refresh);
document.addEventListener('heartbeat-created-contacts',refresh);document.addEventListener('heartbeat-unsaved-numbers',refresh);
window.addEventListener('storage',refresh);window.addEventListener('focus',refresh);
document.addEventListener('heartbeat-portraits',()=>{if(selection)window.heartbeatPortrait.action(detail,selection.members?null:selection.key,selection.photo);});
const initialInspector=$('[data-workspace-inspector]:not([hidden])');
if(initialInspector)showInspector(initialInspector);
const greeting=$('#home-greeting');
if(greeting){
 const now=new Date(), timeZone=data.timeZone;
 const hour=Number(new Intl.DateTimeFormat('en-US',{timeZone,hour:'numeric',hourCycle:'h23'}).format(now));
 greeting.textContent=hour<12?'Good morning':hour<18?'Good afternoon':'Good evening';
 $('#home-date').textContent=new Intl.DateTimeFormat('en-US',{timeZone,weekday:'long',month:'long',day:'numeric'}).format(now);}
const sourceState=${sourceCardState.toString()};
const sourceNow=Date.now();
const sourceAlerts=data.sources.flatMap(source=>{
 const state=sourceState(source,sourceNow);
 const card=document.getElementById(source.id);
 if(card){
  const badge=card.querySelector('[data-source-state]'),next=card.querySelector('[data-source-next]');
  badge.dataset.sourceState=state.kind;badge.textContent=state.label;
  next.textContent=state.next??'';reveal(next,!!state.next);
 }
 return state.next?[{source,state}]:[];
}).sort((a,b)=>Number(b.source.failing)-Number(a.source.failing)||
 (Date.parse(a.source.oldest)||Infinity)-(Date.parse(b.source.oldest)||Infinity));
reveal($('.ui-attention'),sourceAlerts.length>0);
const sourceTile=$('#home-source-template');
if(sourceTile){
 for(const {source,state} of sourceAlerts){
  const tile=sourceTile.content.firstElementChild.cloneNode(true);
  tile.href='sources.html#'+encodeURIComponent(source.id);
  const title=tile.querySelector('strong');title.textContent=title.title=state.title;
  tile.querySelector('small').textContent=state.next;
  $('#home-tiles').append(tile);
 }
 reveal($('#home-attention-empty'),!sourceAlerts.length&&!$('[data-review-tile]:not([hidden])'));
}
const readTrackingChoices=${readTrackingChoices.toString()};
// Keeps every Review links count in step with the same saved choices the Review links page reads.
function drawReview(){
 const items=data.review,merges=window.heartbeatSheetMergePending;
 if(!items&&typeof merges!=='number')return;
 let count=data.reviewCount||0;
 if(items)try{
  const drafts=JSON.parse(localStorage.getItem(items.drafts)??'[]'),settled=new Set(),rejected=new Set();
  for(const d of Array.isArray(drafts)?drafts:[]){
   if(d?.kind==='confirmed'||d?.kind==='none')settled.add(d.person);
   else if(d?.kind==='rejected')rejected.add(JSON.stringify([d.person,d.contact]));
  }
  const hidden=new Set(readTrackingChoices(items.tracking,items.upgrades).flatMap(choice=>choice.members));
  const pref=window.heartbeatChartPreferences,edits=pref?.read();
  count=items.fixed+items.rows.filter(([key,tag,inferred,tracking])=>!settled.has(key)&&
   !(inferred&&rejected.has(JSON.stringify([key,inferred])))&&!(tag&&edits&&pref.businessState(edits,tag,null).active)&&
   !tracking.some(member=>hidden.has(member))).length;
 }catch{count=data.reviewCount||0;}
 count+=merges||0;
 const badge=$('[data-nav-count="link-people"]');
 if(badge){badge.textContent=count||'';reveal(badge,!!count);}
 const label=count+' '+(count===1?'link needs':'links need')+' a look';
 for(const notice of document.querySelectorAll('[data-review-notice]')){
  if(count)notice.querySelector('strong').textContent=label+'.';reveal(notice,!!count);}
 const tile=$('[data-review-tile]');
 if(tile){if(count){const title=tile.querySelector('strong');title.textContent=title.title=label;}reveal(tile,!!count);}
 const empty=$('#home-attention-empty');
 if(empty&&sourceTile)reveal(empty,!sourceAlerts.length&&!count);
}
drawReview();
for(const name of ['heartbeat-chart-identities','heartbeat-review-count'])document.addEventListener(name,drawReview);
window.addEventListener('storage',drawReview);window.addEventListener('focus',drawReview);
document.addEventListener('heartbeat-sheet-merged',refresh);
if(data.sheet)window.heartbeatWorkspace={data,detail,people,row,selection:()=>selection};
})();`;
import { sheetAliasRevision } from '../model/preview-sheet.ts';
import type { DuplicatePair } from '../model/sheet-duplicates.ts';
import type { LinkReviewItems } from './link-people-data.ts';
import { readTrackingChoices } from './tracking-choice.ts';
