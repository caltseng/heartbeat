import { displayNaming } from '../core/identity.ts';
import { escape } from '../core/lib.ts';
import { localDate } from '../core/period.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import { initials } from '../model/connection-identity.ts';
import type { GraphNode } from '../model/connection-types.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import type { createFriendshipTagResolver } from '../model/friendship-tag-data.ts';
import { friendshipTagKey } from '../model/sheet-tables.ts';
import { latestActivityOrder, type ActivityRow } from './activity-summary.ts';
import { isReachOutDay, rawPhoneLabel, reachOutAge, SHOW_NUMBERS_KEY } from './reach-out.ts';
import { formatDay, formatInstant } from './source-freshness.ts';
import { SHARED_ACTIVITY_LABEL, type TriageActivity } from './triage-activity.ts';
import { chartTag } from '../model/decision-keys.ts';
import { contactName } from './contact-name.ts';
import { avatarTone, icon } from './workspace-ui.ts';
import { contactDateLines, type GroupContactDate } from './contact-dates.ts';

// "Last contacted 3 weeks ago" reads as "3 weeks ago" in a column headed Last contact.
// Takes reachOutAge output; it is serialized into the page, so it must not call imports.
function shortAge(age: string, fallback = 'Date unknown'): string {
  if (!age.startsWith('Last contacted ')) return fallback;
  const short = age.slice('Last contacted '.length);
  return short[0].toLocaleUpperCase() + short.slice(1);
}

function peopleDirectory(snapshot: ContactSnapshot, activity: ActivityRow[], nodesByContact: ReadonlyMap<string, GraphNode[]>,
  zone: string, { triageActivityByContact, connectionsByContact, photoFor, addressNames, groupDates, resolveTags }: {
    triageActivityByContact?: ReadonlyMap<string, TriageActivity>; connectionsByContact?: ReadonlyMap<string, string>;
    photoFor?: (key: string) => string | undefined; addressNames?: ReadonlyMap<string, string>;
    groupDates?: ReadonlyMap<string, readonly GroupContactDate[]>;
    resolveTags?: ReturnType<typeof createFriendshipTagResolver>;
  } = {}): string {
  const indexed = new Map<string, ActivityRow[]>();
  for (const row of activity) if (row.contactKey) {
    const rows = indexed.get(row.contactKey) ?? [];
    rows.push(row);
    indexed.set(row.contactKey, rows);
  }
  const directory = snapshot.sheet ? 'Selected Sheet' :
    snapshot.connector === 'google-contacts-csv-snapshot-v1' ? 'Contacts CSV' : 'Google People';
  const today = localDate(snapshot.importedAt, zone);
  const rows = snapshot.contacts.map((contact, index) => {
    const activities = indexed.get(contact.sourceKey) ?? [], latest = activities[0];
    const group = groupDates?.get(contact.sourceKey)?.[0];
    const lastDay = group && (!latest || group.day > latest.day) ? group.day : latest?.day;
    const triage = triageActivityByContact?.get(contact.id), shared = triage?.group ? triage : undefined;
    const matchNote = (row: ActivityRow | TriageActivity) =>
      row.nameMatched && !row.exactName ? ' · matched by name' : '';
    const sharedDetail = shared ? `${SHARED_ACTIVITY_LABEL}: ${formatDay(shared.day)} · ${shared.source}${matchNote(shared)}` : null;
    const activityDetail = group ? contactDateLines(latest && { ...latest, source: PLATFORMS[latest.platform] }, group, today).join(' / ') :
      latest ? `Last contacted: ${formatDay(latest.day)} · ${PLATFORMS[latest.platform]}${matchNote(latest)}` :
      sharedDetail ?? 'No known activity date.';
    const resolved = contactName(contact, addressNames);
    const named = !resolved.nameMissing && displayNaming(resolved.name) === 'named' && resolved.name !== contact.id &&
      resolved.name !== contact.personId;
    const name = resolved.name ?? contact.addresses[0]?.value ?? (contact.sheet ? contact.id : 'Unnamed contact');
    const nodes = nodesByContact.get(contact.sourceKey) ?? [];
    const sources = [...new Set([directory, ...nodes.flatMap(node => node.platformLabels),
      ...activities.map(row => PLATFORMS[row.platform]), ...groupDates?.get(contact.sourceKey)?.map(row => row.source) ?? []])];
    const households = (contact.sheet?.householdIds ?? [contact.sheet?.householdId]).flatMap(id => {
      const label = snapshot.sheet?.households[id]?.label;
      return label === undefined ? [] : [label];
    });
    const household = households.length ? `${households.length === 1 ? 'Household' : 'Households'}: ${households.join(' · ')}` : '';
    const explicit = contact.sheet?.friendshipTags ?? [];
    const resolvedTags = resolveTags?.(explicit);
    const tags = resolvedTags?.effective ?? explicit;
    const inherited = new Map(resolvedTags?.inherited.map(({ tag, via }) => [friendshipTagKey(tag), via]));
    return { contact, index, named, name, nameMissing: resolved.nameMissing, latest, group, lastDay, shared, sharedDetail, activityDetail, sources, household,
      connection: connectionsByContact ? connectionsByContact.get(contact.sourceKey) : nodes.length === 1 ? nodes[0].id : null,
      photo: photoFor?.(contact.sourceKey), tags, inherited,
      methods: contact.addresses.map(address => address.value).join(' · ') || 'No saved phone or email' };
  }).sort((a, b) => Number(b.named) - Number(a.named) ||
    (b.lastDay ?? '').localeCompare(a.lastDay ?? '') ||
    (a.latest && b.latest ? latestActivityOrder(a.latest, b.latest) : 0) ||
    (b.shared?.day ?? '').localeCompare(a.shared?.day ?? '') ||
    a.name.localeCompare(b.name));
  const filter = (id: string, label: string, empty: string, options: string[]) =>
    `<label class="people-select" for="${id}"><span class="ui-sr">${label}</span><select class="ui-select" id="${id}"><option value="">${empty}</option>${[...new Set(options)].sort((a, b) => a.localeCompare(b))
      .map(value => `<option value="${escape(value)}">${escape(value)}</option>`).join('')}</select></label>`;
  const tagOptions = [...new Map(rows.flatMap(row => row.tags.map(tag => [friendshipTagKey(tag), tag] as const))).values()];
  const lastContact = (row: typeof rows[number]) => {
    if (row.group) return contactDateLines(row.latest && { ...row.latest, source: PLATFORMS[row.latest.platform] }, row.group, today)
      .map(line => `<span class="contact-date-line" title="${escape(line)}">${escape(line)}</span>`).join('');
    if (row.latest) {
      const { at, day, platform, sourceLocalDay } = row.latest;
      const date = at && !sourceLocalDay ? formatInstant(at, zone) : formatDay(day);
      return `<time data-contact-day="${day}"${sourceLocalDay ? ' data-source-local-day' : ''} datetime="${escape(sourceLocalDay ? day : at ?? day)}" title="${escape(date)}">${
        escape(shortAge(reachOutAge(day, today), sourceLocalDay ? date : undefined))}</time> · ${PLATFORMS[platform]}`;
    }
    return row.shared && row.sharedDetail ? `<span title="${escape(row.sharedDetail)}">Group chat · <span data-shared-day="${escape(row.shared.day)}">${
      escape(isReachOutDay(row.shared.day) ? shortAge(reachOutAge(row.shared.day, today)) : 'Date unknown')}</span></span>` : '<span>No saved date</span>';
  };
  const person = (row: typeof rows[number]) => `<li data-contact data-business-tag="${chartTag('', row.contact.sourceKey)}" data-named="${Number(row.named)}" data-name="${escape(row.name)}"${rawPhoneLabel(row.name) ? ' data-number-only' : ''}>
<button type="button" class="ui-row contact-select" data-index="${row.index}" data-person="${escape(row.contact.id)}" data-taggable="${Number(!!row.contact.sheet)}"${row.connection ? ` data-connection="${escape(row.connection)}"` : ''}${triageActivityByContact ? ` data-activity="${escape(row.activityDetail)}"` : ''}>
<span class="ui-avatar ui-tone-${avatarTone(row.name)}" aria-hidden="true"${row.photo ? ` data-photo="${escape(row.photo)}" data-person-portrait="${escape(row.contact.sourceKey)}"` : ''}>${escape(row.named ? initials(row.name) : '?')}</span>
<span class="contact-copy"><span class="contact-name" title="${escape(row.name)}"><strong>${escape(row.name)}</strong>${row.nameMissing ? ' <small class="muted no-name">No name yet</small>' : ''}</span><small class="contact-methods" title="${escape(row.methods)}">${escape(row.methods)}</small></span>
<span class="contact-chips">${row.tags.map(tag => {
    const via = row.inherited.get(friendshipTagKey(tag));
    const description = via ? `Included via ${via.join(', ')}` : '';
    return `<span class="ui-chip${via ? ' inherited' : ''}" data-contact-tag="${escape(tag)}" title="${escape(description || tag)}"><span>${escape(tag)}</span>${via ? `<span class="ui-sr"> (${escape(description)})</span>` : ''}</span>`;
  }).join('')}${row.household ? `<span title="${escape(row.household)}" class="contact-household">${escape(row.household)}</span>` : ''}</span>
<span class="contact-meta"><small class="contact-sources" title="${escape(row.sources.join(' · '))}">${row.sources.map(label => `<span data-contact-source="${escape(label)}"${label === directory ? ' data-directory' : ''}>${escape(label)}</span>`).join('')}</small>
<small class="contact-last">${lastContact(row)}</small></span>
</button></li>`;
  const empty = `<div class="ui-empty-state">${icon('users')}<p>People you save will appear here.</p><a class="ui-button" href="sources.html">${icon('db')}See sources</a></div>`;
  return `<div class="people-workspace" data-zone="${escape(zone)}"><section class="panel people-directory${rows.some(row => row.group) ? ' has-group-dates' : ''}" aria-label="Directory">
${rows.length ? `<div class="people-toolbar">
<label class="people-search" for="contact-search"><span class="ui-sr">Find a person</span>${icon('search')}<input class="ui-input" id="contact-search" type="search" placeholder="Name, email or phone" autocomplete="off"></label>
<label class="people-select" for="contact-sort"><span class="ui-sr">Sort</span><select class="ui-select" id="contact-sort"><option value="recent">Recent contact first</option><option value="name">Name A to Z</option></select></label>
</div><div class="people-filters">
${filter('contact-source', 'Source', 'All sources', rows.flatMap(row => row.sources))}
${snapshot.sheet || tagOptions.length ? filter('contact-tag', 'Tag', 'All tags', tagOptions) : ''}
${snapshot.sheet ? '<button type="button" class="ui-toggle" id="contact-untagged" aria-pressed="false">Untagged</button>' : ''}
<button type="button" class="ui-toggle" id="contact-numbers" aria-pressed="false" title="People known only by a phone number are left out unless this is on"><span>Show unsaved numbers (<span id="contact-number-count">0</span>)</span></button>
<p class="muted" id="contact-count" role="status">${rows.length} contact${rows.length === 1 ? '' : 's'} shown</p></div>` : ''}
<div id="person-business-status" class="ui-error-state" role="status" hidden><p>Saved business choices could not be read, so people can't be shown.</p>
<button type="button" class="ui-button" id="contact-retry">${icon('sync')}Try again</button></div>
${rows.length ? `<div class="people-columns" aria-hidden="true"><span>Name</span><span>Tags</span><span>Sources</span><span>Last contact</span></div>
<ul class="contact-list">${rows.map(person).join('')}</ul>
<div id="contact-no-results" class="ui-empty-state" hidden>${icon('search')}<p>No people match your search and filters.</p>
<button type="button" class="ui-button" id="contact-clear">${icon('x')}Clear filters</button></div>` : empty}
</section></div>`;
}

const PEOPLE_SCRIPT = `(()=>{
const tagKey=${friendshipTagKey.toString()};
const $=id=>document.getElementById(id),list=document.querySelector('.contact-list');
if(!list)return;
const data=JSON.parse($('preview-data').textContent);
const search=$('contact-search'),sort=$('contact-sort'),source=$('contact-source'),tag=$('contact-tag'),untagged=$('contact-untagged');
const workspace=list.closest('.people-workspace'),parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',
{timeZone:workspace.dataset.zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
const today=parts.year+'-'+parts.month+'-'+parts.day,isReachOutDay=${isReachOutDay.toString()},reachOutAge=${reachOutAge.toString()};
const shortAge=${shortAge.toString()};
const numbers=$('contact-numbers'),NUMBERS_KEY=${JSON.stringify(SHOW_NUMBERS_KEY)};
const readNumbers=()=>{let on=false;try{on=localStorage.getItem(NUMBERS_KEY)==='true';}catch{}numbers.setAttribute('aria-pressed',String(on));};
readNumbers();
const rows=[...list.children].map(el=>{
for(const date of el.querySelectorAll('[data-contact-day]'))date.textContent=shortAge(reachOutAge(date.dataset.contactDay,today),
date.hasAttribute('data-source-local-day')?date.title:undefined);
for(const date of el.querySelectorAll('[data-shared-day]'))if(isReachOutDay(date.dataset.sharedDay))date.textContent=shortAge(reachOutAge(date.dataset.sharedDay,today));
const badge=el.querySelector('[data-photo]');
if(badge){const image=document.createElement('img');image.alt='';image.addEventListener('error',()=>image.remove(),{once:true});image.src=badge.dataset.photo;badge.append(image);}
const button=el.querySelector('button');
return {el,button,person:button.dataset.person,named:Number(el.dataset.named),name:el.dataset.name,numberOnly:el.hasAttribute('data-number-only'),
taggable:button.dataset.taggable==='1',text:el.textContent.toLocaleLowerCase(),
sources:[...el.querySelectorAll('[data-contact-source]')].map(chip=>chip.dataset.contactSource),
tags:[...el.querySelectorAll('[data-contact-tag]')].map(chip=>tagKey(chip.dataset.contactTag))};});
let selected=null;
function update(reorder=false){
if(reorder)for(const {el} of [...rows].sort((a,b)=>b.named-a.named||
(sort.value==='name'?a.name.localeCompare(b.name):0)))list.append(el);
const term=search.value.trim().toLocaleLowerCase(),preferences=window.heartbeatChartPreferences;
const onlyUntagged=untagged?.getAttribute('aria-pressed')==='true',showNumbers=numbers.getAttribute('aria-pressed')==='true';
let edits;try{edits=preferences.read();}catch{edits=null;}
$('person-business-status').hidden=!!edits;
let count=0,numberCount=0;const merged=window.heartbeatSheetMerged?.ids;
for(const row of rows){const blocked=!edits||preferences.businessState(edits,row.el.dataset.businessTag,null).active||!!merged?.has(row.person);
if(!blocked&&row.numberOnly)numberCount++;
// A person hidden as a business must not stay open in the shared panel.
if(blocked&&row.person===selected)window.heartbeatCloseWorkspacePerson?.();
row.el.hidden=blocked||!showNumbers&&row.numberOnly||
!row.text.includes(term)||!!source.value&&!row.sources.includes(source.value)||
!!tag?.value&&!row.tags.includes(tagKey(tag.value))||onlyUntagged&&(!row.taggable||row.tags.length>0);if(!row.el.hidden)count++;}
$('contact-count').textContent=count+' contact'+(count===1?'':'s')+' shown';$('contact-count').hidden=!edits;
$('contact-number-count').textContent=String(numberCount);
$('contact-no-results').hidden=count>0||!edits;
list.closest('.people-directory').classList.toggle('people-filtered-empty',!count);
}
function clearFilters(){search.value='';source.value='';if(tag)tag.value='';untagged?.setAttribute('aria-pressed','false');update();search.focus();}
search.addEventListener('input',()=>update());sort.addEventListener('change',()=>update(true));
for(const filter of [source,tag])filter?.addEventListener('change',()=>update());
untagged?.addEventListener('click',()=>{untagged.setAttribute('aria-pressed',String(untagged.getAttribute('aria-pressed')!=='true'));update();});
numbers.addEventListener('click',()=>{const on=numbers.getAttribute('aria-pressed')!=='true';numbers.setAttribute('aria-pressed',String(on));
try{localStorage.setItem(NUMBERS_KEY,String(on));}catch{}update();document.dispatchEvent(new Event('heartbeat-unsaved-numbers'));});
window.addEventListener('pageshow',event=>{if(event.persisted){readNumbers();update();}});
$('contact-clear').addEventListener('click',clearFilters);
$('contact-retry').addEventListener('click',()=>update());
window.addEventListener('storage',event=>{if(event.key===null||event.key===NUMBERS_KEY)readNumbers();update();});window.addEventListener('focus',()=>update());
document.addEventListener('heartbeat-chart-identities',()=>update());document.addEventListener('heartbeat-sheet-merged',()=>update());update();
document.addEventListener('heartbeat-selection',event=>{selected=event.detail?.id??null;
for(const row of rows)if(row.person===event.detail?.id||row.person===event.detail?.key)row.el.setAttribute('aria-current','true');else row.el.removeAttribute('aria-current');});
// Household and contact references join the shared person panel on this page; contact info comes from the shared panel.
function details(row){
const contact=data.contacts[Number(row.button.dataset.index)],household=row.el.querySelector('.contact-household');
const reference=contact.sheet?.householdStatus==='unrecognized'?contact.sheet.householdReview:null;
return {activity:row.button.dataset.activity,
person:contact.personId+(contact.sheet?' · Sheet Contact ID: '+contact.id:''),
household:household?.textContent||(reference?'Household link needs review: '+reference:'')};}
for(const row of rows)row.button.addEventListener('click',()=>window.heartbeatOpenWorkspacePerson?.(row.person,row.button,details(row)));
})();`;

const PEOPLE_STYLE = `.people-workspace{overflow-wrap:anywhere}.panel.people-directory{padding:0;overflow:hidden}
.people-toolbar,.people-filters{display:flex;align-items:center;gap:var(--space-3);padding:var(--space-card) var(--space-card) 0}
.people-filters{flex-wrap:wrap;padding-top:var(--space-3)}
.people-search{position:relative;flex:1;min-width:0}.people-search .ui-icon{position:absolute;left:12px;top:50%;translate:0 -50%;color:var(--muted);pointer-events:none}
.people-toolbar input,.people-toolbar select,.people-filters select{min-height:40px;padding:0 var(--space-3)}
.people-search input{padding-left:38px}.people-select select{width:auto;max-width:220px;padding-right:var(--space-2)}
#contact-count{margin:0 0 0 auto;white-space:nowrap}
.contact-chips .ui-chip.inherited{border-style:dashed;color:var(--muted);background:var(--sunken)}
.people-directory.has-group-dates{--people-last-column:minmax(112px,2fr)}
.people-columns,.contact-select{display:grid;grid-template-columns:36px minmax(0,1.35fr) minmax(0,1.5fr) minmax(0,1fr) var(--people-last-column,112px);
column-gap:var(--space-3);align-items:center}
.people-columns{padding:var(--space-card) var(--space-card) var(--space-2);border-bottom:1px solid var(--line-soft)}
.people-columns span{font-size:var(--text-caption);font-weight:600;letter-spacing:.065em;text-transform:uppercase;color:var(--muted)}
.people-columns span:first-child{grid-column:1/3;padding-left:48px}.people-columns span:last-child{text-align:right}
.contact-list{list-style:none;margin:0;padding:0 0 var(--space-2)}
.contact-list [data-contact]{border-bottom:1px solid var(--line-soft)}.contact-list [data-contact]:last-child{border-bottom:0}
.contact-select{width:100%;min-height:56px;padding:var(--space-2) var(--space-card);border:0;background:transparent;text-align:left;color:inherit;
transition:background var(--motion) ease-out}
.contact-select:hover{background:var(--sunken)}.contact-select:active{background:var(--accent-soft)}
.contact-select:focus-visible{outline-offset:-3px}
[aria-current="true"]>.contact-select{background:var(--accent-soft)}
.contact-select .ui-avatar{--avatar-size:36px}
.contact-copy{min-width:0;line-height:1.3}
.contact-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.contact-name small{display:inline}
.contact-methods,.contact-sources,.contact-last{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:var(--text-small)}
.contact-chips{display:flex;flex-wrap:wrap;justify-content:flex-start;gap:var(--space-1);min-width:0}
.contact-chips .ui-chip{min-height:24px;max-width:100%}.contact-chips .ui-chip>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.contact-household{display:inline-block;line-height:22px;padding:0 9px;border:1px dashed var(--line);border-radius:var(--radius-pill);
color:var(--muted);font-size:var(--text-small);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.contact-meta{display:contents}
.contact-sources [data-directory]:not(:only-child){display:none}
.contact-sources [data-contact-source]:not([data-directory])~[data-contact-source]::before{content:" · "}
.contact-last{text-align:right;color:var(--text-2);font-size:0}.contact-last>*{font-size:var(--text-small)}
.people-filtered-empty .people-columns{display:none}.people-filtered-empty .contact-list{border-top:0;margin-top:0;padding:0}
.people-duplicates{margin-top:var(--space-section);overflow-wrap:anywhere}
.people-duplicates h2{font-size:var(--text-heading)}.people-duplicates details{margin:var(--space-2) 0 0}
@media(min-width:900px) and (max-width:1099px){.people-columns,.contact-select{grid-template-columns:36px minmax(0,1.4fr) minmax(0,1.4fr) var(--people-last-column,112px)}
.people-columns span:nth-child(3){display:none}.contact-sources{display:none}}
@media(max-width:899px){
.people-toolbar,.people-filters{padding-inline:var(--space-3)}.people-toolbar{flex-wrap:wrap}.people-search{flex-basis:100%}
.people-toolbar input,.people-toolbar select,.people-filters select{min-height:44px}
.people-select{flex:1 1 140px;min-width:0}.people-select select{width:100%;max-width:none}
#contact-count{flex-basis:100%;margin:0}
.people-columns{display:none}.contact-list{border-top:1px solid var(--line-soft);margin-top:var(--space-3)}
.contact-select{grid-template-columns:36px minmax(0,1fr);grid-template-areas:"avatar copy" "avatar last" "avatar chips";
row-gap:var(--space-1);padding:var(--space-3);min-height:64px}
.contact-select .ui-avatar{grid-area:avatar;align-self:start}.contact-copy{grid-area:copy}.contact-chips{grid-area:chips}.contact-chips:empty{display:none}
.contact-meta{grid-area:last;display:block;min-width:0}.contact-last{text-align:left;font-size:var(--text-small)}.contact-sources{display:none}
.people-duplicates summary{min-height:44px;align-content:center}
.contact-methods{display:block}
}
@media(prefers-reduced-motion:reduce){.contact-select{transition:none}}`;

export { peopleDirectory, PEOPLE_SCRIPT, PEOPLE_STYLE };
