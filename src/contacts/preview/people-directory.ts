import { displayNaming } from '../core/identity.ts';
import { escape } from '../core/lib.ts';
import { localDate } from '../core/period.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import { initials } from '../model/connection-identity.ts';
import { profileBadge } from './profile-badge.ts';
import type { GraphNode } from '../model/connection-types.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { latestActivityOrder, type ActivityRow } from './activity-summary.ts';
import { contactMethodIcon, CONTACT_METHOD_STYLE } from './contact-method-icon.ts';
import { isReachOutDay, reachOutAge } from './reach-out.ts';
import { formatDay, formatInstant } from './source-freshness.ts';
import { SHARED_ACTIVITY_LABEL, type TriageActivity } from './triage-activity.ts';
import { chartTag } from '../model/decision-keys.ts';
import { contactName } from './contact-name.ts';
import { icon } from './workspace-ui.ts';

function peopleDirectory(snapshot: ContactSnapshot, activity: ActivityRow[], nodesByContact: ReadonlyMap<string, GraphNode[]>,
  zone: string, { triageActivityByContact, connectionsByContact, photoFor, addressNames }: {
    triageActivityByContact?: ReadonlyMap<string, TriageActivity>; connectionsByContact?: ReadonlyMap<string, string>;
    photoFor?: (key: string) => string | undefined; addressNames?: ReadonlyMap<string, string>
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
    const triage = triageActivityByContact?.get(contact.id), shared = triage?.group ? triage : undefined;
    const matchNote = (row: ActivityRow | TriageActivity) => row.nameMatched ? ' · matched by name' : '';
    const sharedDetail = shared ? `${SHARED_ACTIVITY_LABEL}: ${shared.day} · ${shared.source}${matchNote(shared)}` : null;
    const activityDetail = latest ? `Latest known one-to-one activity: ${latest.day} · ${PLATFORMS[latest.platform]}${matchNote(latest)}` :
      sharedDetail ?? 'No linked dated activity in this snapshot.';
    const resolved = contactName(contact, addressNames);
    const named = !resolved.nameMissing && displayNaming(resolved.name) === 'named' && resolved.name !== contact.id &&
      resolved.name !== contact.personId;
    const name = resolved.name ?? contact.addresses[0]?.value ?? (contact.sheet ? contact.id : 'Unnamed contact');
    const nodes = nodesByContact.get(contact.sourceKey) ?? [];
    const sources = [...new Set([directory, ...nodes.flatMap(node => node.platformLabels),
      ...activities.map(row => PLATFORMS[row.platform])])];
    const household = snapshot.sheet?.households[contact.sheet?.householdId ?? '']?.label;
    return { contact, index, named, name, nameMissing: resolved.nameMissing, latest, shared, sharedDetail, activityDetail, sources, household,
      connection: connectionsByContact ? connectionsByContact.get(contact.sourceKey) : nodes.length === 1 ? nodes[0].id : null,
      photo: photoFor?.(contact.sourceKey), tags: contact.sheet?.friendshipTags ?? [] };
  }).sort((a, b) => Number(b.named) - Number(a.named) ||
    (a.latest && b.latest ? latestActivityOrder(a.latest, b.latest) : Number(!!b.latest) - Number(!!a.latest)) ||
    (b.shared?.day ?? '').localeCompare(a.shared?.day ?? '') ||
    a.name.localeCompare(b.name));
  const filter = (id: string, label: string, empty: string, options: string[]) =>
    `<label for="${id}">${label}<select id="${id}"><option value="">${empty}</option>${[...new Set(options)].sort((a, b) => a.localeCompare(b))
      .map(value => `<option value="${escape(value)}">${escape(value)}</option>`).join('')}</select></label>`;
  return `<div class="workspace people-workspace" data-zone="${escape(zone)}"><section class="panel">
<h2>Directory</h2><div class="directory-controls">
<label for="contact-search">Find a contact<input id="contact-search" type="search" placeholder="Name, email or phone…" autocomplete="off"></label>
<label for="contact-sort">Sort<select id="contact-sort"><option value="recent">Most recent contact</option><option value="name">Name</option></select></label>
${filter('contact-source', 'Source', 'All sources', rows.flatMap(row => row.sources))}
${filter('contact-tag', 'Friendship tag', 'All tags', rows.flatMap(row => row.tags))}
</div><p class="muted" id="contact-count" role="status">${rows.length} contact${rows.length === 1 ? '' : 's'} shown</p>
<p id="contact-no-results" class="muted"${rows.length ? ' hidden' : ''}>${rows.length ? 'No contacts match those filters.' : 'No saved contacts.'}</p>
<p id="person-business-status" role="status" hidden>Saved business choices could not be read. The directory is unavailable.</p>
<ul class="contact-list">${rows.map(row => `<li data-contact data-business-tag="${chartTag('', row.contact.sourceKey)}" data-named="${Number(row.named)}" data-name="${escape(row.name)}">
<button type="button" class="contact-select" data-index="${row.index}"${row.connection ? ` data-connection="${escape(row.connection)}"` : ''}${triageActivityByContact ? ` data-activity="${escape(row.activityDetail)}"` : ''}><span class="avatar" aria-hidden="true"${row.photo ? ` data-photo="${escape(row.photo)}"` : ''}>${escape(row.named ? initials(row.name) : '?')}</span>
<span class="contact-copy"><strong>${escape(row.name)}</strong>${row.nameMissing ? ' <small class="muted no-name">No name yet</small>' : ''}<small class="contact-methods">${escape(row.contact.addresses.map(a => a.value).join(' · ') || 'No saved phone or email')}</small>
<small>${row.latest ? `<time data-contact-day="${row.latest.day}" datetime="${escape(row.latest.at ?? row.latest.day)}" title="${escape(row.latest.at ?
    formatInstant(row.latest.at, zone) : formatDay(row.latest.day))}">${escape(reachOutAge(row.latest.day, today))}</time> · ${PLATFORMS[row.latest.platform]}` :
      escape(row.sharedDetail ?? 'No saved contact date')}</small>
<span class="contact-chips">${row.sources.map(label => `<span data-contact-source="${escape(label)}">${escape(label)}</span>`).join('')}
${row.tags.map(tag => `<span data-contact-tag="${escape(tag)}">${escape(tag)}</span>`).join('')}
${row.household ? `<span class="contact-household">Household: ${escape(row.household)}</span>` : ''}</span></span>
<span class="chevron" aria-hidden="true">›</span></button></li>`).join('')}</ul></section>
<div><section id="contact-empty" data-inline-empty class="panel"><p class="muted">Select a contact to see their saved details.</p></section>
<section id="contact-inspector" data-workspace-inspector hidden aria-live="polite"><div class="app-dialog-heading"><span id="selected-avatar"></span><h2 id="selected-contact" tabindex="-1"></h2>
<button type="button" data-close class="ui-icon-button ui-ghost" aria-label="Close details" title="Close">${icon('x')}</button></div>
<p id="selected-addresses"></p><p id="selected-household" hidden></p>
<a id="selected-connection" hidden>View in Connections</a>
${triageActivityByContact ? '<p id="selected-activity"></p>' : ''}
<details><summary>Contact reference</summary><p id="selected-person" class="source-id"></p></details></section></div></div>`;
}

const PEOPLE_SCRIPT = `(()=>{
const data=JSON.parse(document.getElementById('preview-data').textContent),$=id=>document.getElementById(id);
const profileBadge=${profileBadge.toString()};
const search=$('contact-search'),sort=$('contact-sort'),source=$('contact-source'),tag=$('contact-tag');
const list=document.querySelector('.contact-list'),workspace=list.closest('.workspace'),parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',
{timeZone:workspace.dataset.zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
const today=parts.year+'-'+parts.month+'-'+parts.day,isReachOutDay=${isReachOutDay.toString()},reachOutAge=${reachOutAge.toString()};
const contactMethodIcon=${contactMethodIcon.toString()};
const inspector=$('contact-inspector');
function clearPerson(){
 list.querySelector('[aria-current="true"]')?.removeAttribute('aria-current');
 inspector.hidden=true;$('contact-empty').hidden=false;window.heartbeatHideWorkspaceInspector?.(inspector);}
inspector.querySelector('[data-close]').onclick=clearPerson;
const rows=[...list.children].map(el=>{
const date=el.querySelector('[data-contact-day]');if(date)date.textContent=reachOutAge(date.dataset.contactDay,today);
return {el,key:data.contacts[Number(el.querySelector('button').dataset.index)].sourceKey,named:Number(el.dataset.named),name:el.dataset.name,text:el.textContent.toLocaleLowerCase(),
sources:[...el.querySelectorAll('[data-contact-source]')].map(chip=>chip.dataset.contactSource),
tags:[...el.querySelectorAll('[data-contact-tag]')].map(chip=>chip.dataset.contactTag)};});
function update(reorder=false){
if(reorder)for(const {el} of [...rows].sort((a,b)=>b.named-a.named||
(sort.value==='name'?a.name.localeCompare(b.name):0)))list.append(el);
const term=search.value.trim().toLocaleLowerCase(),preferences=window.heartbeatChartPreferences;
let edits;try{edits=preferences.read();}catch{edits=null;}
$('person-business-status').hidden=!!edits;
let count=0;
for(const row of rows){row.el.hidden=!edits||preferences.businessState(edits,row.el.dataset.businessTag,null).active||
!row.text.includes(term)||!!source.value&&!row.sources.includes(source.value)||
!!tag.value&&!row.tags.includes(tag.value);if(!row.el.hidden)count++;}
const selected=list.querySelector('[aria-current="true"]');
if(selected&&(!edits||preferences.businessState(edits,selected.dataset.businessTag,null).active))clearPerson();
$('contact-count').textContent=count+' contact'+(count===1?'':'s')+' shown';$('contact-no-results').hidden=count>0;
}
search.addEventListener('input',()=>update());sort.addEventListener('change',()=>update(true));
window.addEventListener('storage',()=>update());window.addEventListener('focus',()=>update());
document.addEventListener('heartbeat-chart-identities',()=>update());update();
for(const filter of [source,tag])filter.addEventListener('change',()=>update());
for(const row of rows){
const {el,name}=row;
const button=el.querySelector('button'),badge=button.querySelector('.avatar'),initials=badge.textContent,uri=badge.dataset.photo;
if(uri)badge.replaceWith(profileBadge(initials,uri));
row.open=(from=button)=>{
list.querySelector('[aria-current="true"]')?.removeAttribute('aria-current');el.setAttribute('aria-current','true');
const contact=data.contacts[Number(button.dataset.index)],household=el.querySelector('.contact-household');
$('selected-contact').textContent=name;
$('selected-avatar').replaceChildren(profileBadge(initials,uri));
const addresses=$('selected-addresses');addresses.replaceChildren();
for(const address of contact.addresses){
if(addresses.hasChildNodes())addresses.append(' · ');
addresses.append(contactMethodIcon(address.type==='email'?'Email':'Call'),' '+address.type+': '+address.value);}
if(!addresses.hasChildNodes())addresses.textContent='No saved phone or email';
const connection=$('selected-connection');connection.hidden=!button.dataset.connection;
if(!connection.hidden)connection.href='connections.html#connection='+encodeURIComponent(button.dataset.connection);
const activity=$('selected-activity');
if(activity)activity.textContent=button.dataset.activity;
$('selected-person').textContent=contact.personId+(contact.sheet?' · Sheet Contact ID: '+contact.id:'');
const reference=contact.sheet?.householdStatus==='unrecognized'?contact.sheet.householdReview:null;
$('selected-household').textContent=household?.textContent||(reference?'Household link needs review: '+reference:'');
$('selected-household').hidden=!household&&!reference;
$('contact-empty').hidden=true;inspector.hidden=false;
window.heartbeatShowWorkspaceInspector?.(inspector,from);};
button.addEventListener('click',()=>row.open());}
window.heartbeatOpenDirectoryPerson=(key,from)=>{
const row=rows.find(row=>row.key===key);if(!row)return false;
row.open(from);return true;};
})();`;

const PEOPLE_STYLE = `.people-workspace{display:block;margin-bottom:20px}
.directory-controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;font-size:var(--text-small)}
.directory-controls label{min-width:0}.directory-controls input,.directory-controls select{display:block;margin-top:3px}
.contact-chips{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 0}
.contact-chips>span{padding:1px 7px;border-radius:12px;background:#f0eee6;font-size:var(--text-caption);overflow-wrap:anywhere}
.contact-list [data-contact]+[data-contact]{border-top:1px solid #eee8de}
.contact-select .contact-methods{margin-bottom:3px}.contact-select .contact-copy{display:block}
${CONTACT_METHOD_STYLE}
.contact-select:focus-visible{outline-offset:-3px}#contact-inspector,.people-duplicates{overflow-wrap:anywhere}
#contact-inspector .app-dialog-heading{gap:var(--space-3)}
@media(max-width:600px){.people-workspace .panel{padding:12px}}`;

export { peopleDirectory, PEOPLE_SCRIPT, PEOPLE_STYLE };
