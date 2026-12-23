import { escape, jsonForHtml } from '../core/lib.ts';
import { NAME_MATCH_REASONS, type NameMatchReason } from '../core/name-variants.ts';
import type { AutoJoinSummary } from './link-people-data.ts';
import { LINK_PEOPLE_FILE } from './link-people-panel.ts';

const REASON_LABELS: Record<NameMatchReason, string> = {
  'same-name': 'Same name', 'middle-name': 'Extra middle name or initial', nickname: 'Nickname',
  'first-name-prefix': 'Short first name', 'other-surname': 'Previous or middle surname', 'sheet-alias': 'Saved alias',
  'sheet-handle': 'Saved handle', 'instagram-handle': 'Instagram username'
};

// Sources page section: counts by reason, each automatic join with a one-click Not the same, and Sheet-internal duplicates.
function autoJoinSection(summary: AutoJoinSummary | undefined) {
  if (!summary || !summary.items.length && !summary.duplicates.length &&
    !Object.values(summary.byReason).some(Boolean)) return { body: '', data: '', scripts: [] as string[] };
  const counts = NAME_MATCH_REASONS.filter(reason => summary.byReason[reason])
    .map(reason => `<li>${REASON_LABELS[reason]}: ${summary.byReason[reason]}</li>`).join('');
  const items = summary.items.map((item, index) => `<li><div><span>${escape(item.label)} → ${escape(item.contactName)}</span>
<small class="muted">${escape(item.text)}</small></div>${summary.draftScope ? `<button class="ui-button" type="button" data-auto-reject="${index}"
aria-label="Not the same: ${escape(item.label)} and ${escape(item.contactName)}${item.chat ? ` in ${escape(item.chat)}` : ''}">Not the same</button>` : ''}</li>`).join('');
  const body = `<section class="panel auto-joins" id="joined-automatically"><h2>Joined automatically</h2>
<p>Connections joins people when an obvious name match or a saved account handle points to one Sheet contact without conflicts.
The Sheet is never changed.
Use Not the same to separate a pair; it applies after you export and rebuild. Unclear matches stay in <a class="ui-link" href="${LINK_PEOPLE_FILE}">Review links</a>.</p>
${counts ? `<ul class="auto-join-counts">${counts}</ul>` : ''}
${items ? `<ul class="auto-join-list">${items}</ul>` : ''}
<p id="auto-join-status" class="muted" role="status"></p>
${summary.duplicates.length ? `<p><a href="${LINK_PEOPLE_FILE}#merge-rows">Review ${summary.duplicates.length} possible duplicates in your Sheet</a>.</p>` : ''}</section>`;
  const data = summary.draftScope && summary.items.length ? `<script id="auto-join-data" type="application/json">${jsonForHtml({
    draftScope: summary.draftScope, items: summary.items.map(({ person, contact, label, chat }) =>
      ({ person, contact, label: chat ? `${label} in ${chat}` : label })) })}</script>` : '';
  return { body, data, scripts: data ? [AUTO_JOIN_SCRIPT] : [] };
}

function mergeRowsSection(duplicates: AutoJoinSummary['duplicates'] = []) {
  if (!duplicates.length) return '';
  return `<section class="panel" id="merge-rows"><h2>Merge rows</h2>
<p>Find the rows by Contact ID. Merge them in the Sheet only if they describe the same person.</p>
<ul class="auto-join-list">${duplicates.map(item => `<li><div><span>${item.names.map((name, index) =>
    `${escape(name)} (${escape(item.rowIds[index])})`).join(' and ')}</span>
<small class="muted">${item.obvious ? 'Likely duplicate: ' : 'Needs review: '}${escape(item.text)}</small></div></li>`).join('')}</ul></section>`;
}

const AUTO_JOIN_STYLE = `.auto-join-list,.auto-join-counts{list-style:none;padding:0;margin:var(--space-2) 0}
.auto-join-list li{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);padding:var(--space-2) 0;overflow-wrap:anywhere}
.auto-join-list li+li{border-top:1px solid var(--line-soft)}.auto-join-list small{display:block}`;

// Appends the same rejected draft Review links writes; Review links rejects a person that already has a draft, so skip those.
const AUTO_JOIN_SCRIPT = `(()=>{
const data=JSON.parse(document.getElementById('auto-join-data').textContent);
const storage='heartbeat.linkPeople.v1:'+data.draftScope,status=document.getElementById('auto-join-status');
for(const button of document.querySelectorAll('[data-auto-reject]'))button.onclick=()=>{
  const item=data.items[Number(button.dataset.autoReject)];
  try{
    const drafts=JSON.parse(localStorage.getItem(storage)??'[]');
    if(!Array.isArray(drafts)||drafts.length>=10500)throw new Error('Invalid review drafts.');
    if(drafts.some(d=>d?.person===item.person)){status.textContent='A Review links draft already covers '+item.label+'. Change it in Review links.';return;}
    drafts.push({person:item.person,contact:item.contact,kind:'rejected'});
    localStorage.setItem(storage,JSON.stringify(drafts));
  }catch(error){status.textContent='This browser could not save the decision. No draft changed.';return;}
  button.disabled=true;button.textContent='Separated';
  status.textContent='Separation draft saved for '+item.label+'. Export and rebuild to apply. Undo it in Review links.';
};
})();`;

export { AUTO_JOIN_SCRIPT, AUTO_JOIN_STYLE, autoJoinSection, mergeRowsSection };
