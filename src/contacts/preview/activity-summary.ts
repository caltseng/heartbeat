import { escape } from '../core/lib.ts';
import { localDate } from '../core/period.ts';
import type { Observations } from '../links/messages-observations.ts';
import { observedActivityDay } from '../links/messages-observations.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import type { ConnectionModel, GraphChat, Platform } from '../model/connection-types.ts';
import type { PreviewContact } from '../model/contact-data.ts';
import { isReachOutDay, isReachOutInstant } from './reach-out.ts';
import { formatInstant } from './source-freshness.ts';
import { nodeBusinessTag } from './chart-preferences.ts';
import { chartTag } from '../model/decision-keys.ts';
import { initials } from '../model/connection-identity.ts';
import { avatarTone, icon } from './workspace-ui.ts';

export interface ActivityRow {
  id: string;
  contactKey?: string;
  businessTag?: string;
  name: string;
  day: string;
  at: string | null;
  sourceLocalDay?: true;
  platform: Platform;
  direct: boolean;
  group?: boolean;
  nameMatched?: true;
  exactName?: true;
}

export const latestActivityOrder = (a: ActivityRow, b: ActivityRow): number =>
  b.day.localeCompare(a.day) || Number(!!b.at) - Number(!!a.at) ||
  (a.at && b.at ? Date.parse(b.at) - Date.parse(a.at) : 0) || Number(!!a.nameMatched) - Number(!!b.nameMatched);

export function activityRows({ graph, contacts, zone, observations, buildAt, whatsappGraph = graph }: {
  graph: ConnectionModel;
  contacts: ReadonlyMap<string, PreviewContact>;
  zone: string;
  observations: Observations | null;
  buildAt: string;
  whatsappGraph?: ConnectionModel;
}): ActivityRow[] {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const whatsappNodes = whatsappGraph === graph ? nodes : new Map(whatsappGraph.nodes.map(node => [node.id, node]));
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const buckets = new Map<string, ActivityRow>();
  const buildDay = localDate(buildAt, zone), buildInstant = Date.parse(buildAt);
  function record(chat: GraphChat | undefined, value: string | null, museAt?: string) {
    if (!chat) return;
    const at = museAt ?? (isReachOutInstant(value) ? value : null);
    const day = museAt ? value : at ? localDate(at, zone) : isReachOutDay(value) ? value : null;
    if (!day || !museAt && day > buildDay || at && Date.parse(at) > buildInstant) return;
    const whatsapp = chat.platform === 'whatsapp';
    const person = chat.kind === 'one-to-one' && !chat.unresolved && !chat.memberDatesUnknown && chat.membersKnown !== false &&
      chat.members.length === 1 ? (whatsapp ? whatsappNodes : nodes).get(chat.members[0]) : undefined;
    const contact = person ? contacts.get(chat.id) : undefined;
    const id = contact ? `contact:${contact.sourceKey}` : person ? `peer:${person.id}` : `thread:${chat.id}`;
    const row = { id, contactKey: contact?.sourceKey, businessTag: contact ? chartTag('', contact.sourceKey) :
      person ? nodeBusinessTag(person) : undefined, name: contact?.displayName ?? person?.label ?? chat.label,
      ...(contact && (person.sheetContactKey ?? (whatsapp ? whatsappGraph.whatsappContactKeysByNode?.get(person.id) : undefined)) === contact.sourceKey &&
        person.nameMatchedChats?.includes(chat.id) && { nameMatched: true as const,
          ...(person.exactNameMatchedChats?.includes(chat.id) && { exactName: true as const }) }),
      day, at, ...(museAt && { sourceLocalDay: true as const }), platform: chat.platform, direct: !!person,
      ...(chat.kind === 'group' && { group: true }) };
    const key = JSON.stringify([id, chat.platform, day.slice(0, 7)]);
    const prior = buckets.get(key);
    if (!prior || latestActivityOrder(row, prior) < 0) buckets.set(key, row);
  }
  for (const source of whatsappGraph === graph ? [graph] : [graph, whatsappGraph]) {
    for (const chat of source.chats) {
      if (whatsappGraph !== graph && (chat.platform === 'whatsapp') !== (source === whatsappGraph)) continue;
      record(chat, chat.latest, chat.latestMuseAt);
      record(chat, chat.browserListDay ?? null);
      record(chat, source.contactFallbackDays?.get(chat.id) ?? null);
      const futureLatestDay = isReachOutInstant(chat.latest) && Date.parse(chat.latest) > buildInstant ? localDate(chat.latest, zone) : null;
      for (const date of source.activityDatesByChat?.get(chat.id) ?? []) if (date !== futureLatestDay) record(chat, date);
    }
  }
  // Some saved sources contain multiple dated observations per conversation, not just a latest date.
  for (const message of observations?.messages ?? []) {
    record(chats.get(graph.textThreadChats?.get(message.threadUiId) ?? ''), observedActivityDay(message));
  }
  return [...buckets.values()].sort(latestActivityOrder);
}

const dayHeading = (day: string, year = true) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long',
  month: 'short', day: 'numeric', ...(year && { year: 'numeric' }) }).format(new Date(`${day}T12:00:00Z`));
const DAYS_PER_PAGE = 21;

export function activitySummary(rows: ActivityRow[], zone: string,
  { photoFor }: { photoFor?: (key: string) => string | undefined } = {}): string {
  const days = new Map<string, ActivityRow[]>();
  for (const row of rows) days.set(row.day, [...days.get(row.day) ?? [], row]);
  const timeOfDay = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const platforms = [...new Set(rows.map(row => row.platform))].sort((a, b) => PLATFORMS[a].localeCompare(PLATFORMS[b]));
  const entry = (row: ActivityRow) => {
    const photo = row.contactKey ? photoFor?.(row.contactKey) : undefined;
    const time = row.at && !row.sourceLocalDay ? `<time datetime="${escape(row.at)}" title="${escape(formatInstant(row.at, zone))}">${escape(timeOfDay.format(new Date(row.at)))}</time>` : '';
    const inner = `<span class="ui-avatar ui-tone-${avatarTone(row.name)}" aria-hidden="true"${photo ? ` data-photo="${escape(photo)}" data-person-portrait="${escape(row.contactKey)}"` : ''}>${escape(initials(row.name))}</span>
<span class="activity-copy"><strong title="${escape(row.name)}">${escape(row.name)}</strong><small>${PLATFORMS[row.platform]} · Direct chat${row.nameMatched && !row.exactName ? ' · matched by name' : ''}</small></span>${time}`;
    return `<li class="activity-entry" data-activity-source="${row.platform}"${row.businessTag ? ` data-activity-business="${escape(row.businessTag)}"` : ''}>${row.contactKey ?
      `<button type="button" class="ui-row activity-person" data-person="${escape(row.contactKey)}">${inner}</button>` : `<div class="activity-person">${inner}</div>`}</li>`;
  };
  const content = [...days].map(([day, dayRows], index) => {
    const peers = new Map<string, ActivityRow>(), others = new Map<Platform, Set<string>>();
    for (const row of dayRows) {
      if (row.direct) { if (!peers.has(`${row.id} ${row.platform}`)) peers.set(`${row.id} ${row.platform}`, row); }
      else others.set(row.platform, (others.get(row.platform) ?? new Set<string>()).add(row.id));
    }
    const otherLines = [...others].map(([platform, ids]) => `<li class="activity-entry activity-others" data-activity-source="${platform}"><div class="activity-person">
<span class="ui-tile-icon" aria-hidden="true">${icon('msg')}</span><span class="activity-copy"><span>${ids.size} other conversation${ids.size === 1 ? '' : 's'} with dated activity (not direct contact)</span><small>${PLATFORMS[platform]}</small></span></div></li>`);
    return `<li class="activity-day" data-activity-day="${day}"${index >= DAYS_PER_PAGE ? ' data-later hidden' : ''}><h2><time datetime="${day}">${escape(dayHeading(day))}</time></h2>
<ul>${[...peers.values()].map(entry).join('')}${otherLines.join('')}</ul></li>`;
  }).join('');
  const filters = platforms.length > 1 ? `<div class="activity-filters" role="group" aria-label="Filter by source">
<button type="button" class="ui-toggle" data-activity-filter="" aria-pressed="true">All sources</button>
${platforms.map(platform => `<button type="button" class="ui-toggle" data-activity-filter="${platform}" aria-pressed="false">${PLATFORMS[platform]}</button>`).join('')}</div>` : '';
  return `<section class="panel activity-summary" aria-label="Recent activity" data-zone="${escape(zone)}">
${content ? `<div class="activity-head"><p class="muted">Latest known contact by source</p>${filters}</div>` : ''}
<div id="person-business-status" class="ui-error-state" role="status" hidden><p>Saved business choices could not be read, so activity can't be shown.</p>
<button type="button" class="ui-button" id="activity-retry">${icon('sync')}Try again</button></div>
${content ? `<ol class="activity-days">${content}</ol>
<div id="activity-no-results" class="ui-empty-state" hidden>${icon('search')}<p>No activity from this source.</p>
<button type="button" class="ui-button" data-activity-filter="">${icon('x')}Show all sources</button></div>
<div class="activity-more"><button type="button" class="ui-button" id="activity-more" hidden>${icon('clock')}Show earlier days</button></div>` :
    `<div class="ui-empty-state">${icon('clock')}<h2>No dated activity found</h2><p>Saved conversations may have missing dates. This does not mean there was no contact.</p>
<a class="ui-button" href="sources.html">${icon('db')}See sources</a></div>`}</section>`;
}

export const ACTIVITY_TIMELINE_SCRIPT = `(()=>{
const panel=document.querySelector('.activity-summary'),list=panel?.querySelector('.activity-days');
if(!list)return;
const $=id=>document.getElementById(id),zone=panel.dataset.zone,dayHeading=${dayHeading.toString()};
const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})
.formatToParts(new Date()).map(p=>[p.type,p.value]));
const today=parts.year+'-'+parts.month+'-'+parts.day,yesterday=new Date(Date.parse(today+'T12:00:00Z')-864e5).toISOString().slice(0,10);
const days=[...list.children];
for(const day of days){const label=day.querySelector('h2 time'),value=day.dataset.activityDay;
label.textContent=value===today?'Today':value===yesterday?'Yesterday':dayHeading(value,value.slice(0,4)!==parts.year);}
for(const badge of list.querySelectorAll('[data-photo]')){const image=document.createElement('img');image.alt='';
image.addEventListener('error',()=>image.remove(),{once:true});image.src=badge.dataset.photo;badge.append(image);}
let source='',shown=${DAYS_PER_PAGE};
function update(){
const preferences=window.heartbeatChartPreferences;let edits;try{edits=preferences.read();}catch{edits=null;}
$('person-business-status').hidden=!!edits;
let visible=0;
for(const day of days){let any=false;
for(const entry of day.querySelectorAll('.activity-entry')){entry.hidden=!edits||!!source&&entry.dataset.activitySource!==source||
!!entry.dataset.activityBusiness&&preferences.businessState(edits,entry.dataset.activityBusiness,null).active;any||=!entry.hidden;}
day.hidden=!any||visible>=shown;if(any)visible++;}
$('activity-more').hidden=visible<=shown;
$('activity-no-results').hidden=!edits||visible>0;
for(const button of panel.querySelectorAll('[data-activity-filter]'))if(button.hasAttribute('aria-pressed'))
button.setAttribute('aria-pressed',String(button.dataset.activityFilter===source));
}
panel.addEventListener('click',event=>{
const filter=event.target.closest('[data-activity-filter]');
if(filter){source=filter.dataset.activityFilter;shown=${DAYS_PER_PAGE};update();return;}
const person=event.target.closest('[data-person]');
if(person)window.heartbeatOpenWorkspacePerson?.(person.dataset.person,person);});
$('activity-more').addEventListener('click',()=>{shown+=${DAYS_PER_PAGE};update();});
$('activity-retry').addEventListener('click',update);
window.addEventListener('focus',update);window.addEventListener('storage',update);
document.addEventListener('heartbeat-chart-identities',update);
document.addEventListener('heartbeat-selection',event=>{
for(const button of list.querySelectorAll('[data-person]'))if(event.detail&&(button.dataset.person===event.detail.key||button.dataset.person===event.detail.id))
button.setAttribute('aria-current','true');else button.removeAttribute('aria-current');});
update();
})();`;

export const ACTIVITY_SUMMARY_STYLE = `.panel.activity-summary{overflow-wrap:anywhere;padding:0}
.activity-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-3);padding:var(--space-card) var(--space-card) 0}
.activity-head>p{margin:0}
.activity-filters{display:flex;flex-wrap:wrap;gap:var(--space-2)}
.activity-days{list-style:none;margin:0;padding:var(--space-2) 0 var(--space-card)}
.activity-day h2{position:sticky;top:var(--workspace-top);z-index:1;margin:0;padding:var(--space-card) var(--space-card) var(--space-2);background:var(--surface);
font-size:var(--text-caption);font-weight:600;letter-spacing:.065em;text-transform:uppercase;color:var(--muted)}
.activity-day ul{list-style:none;margin:0;padding:0 var(--space-card)}
.activity-entry+.activity-entry{border-top:1px solid var(--line-soft)}
.activity-person{display:grid;grid-template-columns:36px minmax(0,1fr) auto;align-items:center;column-gap:var(--space-3);width:100%;min-height:56px;
padding:var(--space-2) var(--space-2);margin:0;border:0;border-radius:var(--radius-input);background:transparent;color:inherit;text-align:left;font:inherit}
button.activity-person{transition:background var(--motion) ease-out}button.activity-person:hover{background:var(--sunken)}
button.activity-person:active,button.activity-person[aria-current="true"]{background:var(--accent-soft)}
.activity-person .ui-avatar{--avatar-size:36px}.activity-person .ui-tile-icon{width:36px;height:36px;border-radius:50%}
.activity-copy{display:grid;min-width:0;line-height:1.3}.activity-copy>*{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.activity-copy small{font-size:var(--text-small)}.activity-others .activity-copy>span{color:var(--text-2);white-space:normal}
.activity-person time{color:var(--muted);font-size:var(--text-small);white-space:nowrap}
.activity-more{display:flex;justify-content:center;padding:0 var(--space-card) var(--space-card)}.activity-more:has(>[hidden]){display:none}
@media(max-width:899px){.activity-head,.activity-day h2{padding-inline:var(--space-3)}.activity-day ul{padding:0 var(--space-1)}
.activity-filters .ui-toggle{min-height:44px}
.activity-person{min-height:60px}.activity-copy small{white-space:normal}}
@media(prefers-reduced-motion:reduce){button.activity-person{transition:none}}`;
