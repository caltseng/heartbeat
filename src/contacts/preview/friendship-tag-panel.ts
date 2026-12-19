import type { ContactSnapshot } from '../model/contact-data.ts';
import { escape, jsonForHtml } from '../core/lib.ts';
import type { FriendshipTagCatalogue, validateFriendshipTagProposals } from '../model/friendship-tag-data.ts';
import { MAX_FRIENDSHIP_TAG_LENGTH } from '../model/sheet-tables.ts';
import type { DirectActivity } from './direct-text-activity.ts';

const FRIENDSHIP_TAGS_STYLE = `
.tag-progress{display:grid;gap:6px;margin:12px 0 16px}.tag-progress progress{width:100%;height:10px;accent-color:#df806a}
.tag-toolbar{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,260px);gap:12px;margin-bottom:16px}.tag-card{border-top:1px solid #ede7dd;padding-top:14px}
.tag-card h3:focus-visible,#tag-empty-text:focus-visible{outline:3px solid #cc624f;outline-offset:3px}
.tag-list{display:flex;flex-wrap:wrap;gap:6px;list-style:none;padding:0;margin:6px 0 14px}
.tag{display:inline-flex;align-items:center;gap:2px;border:1px solid #e3ddd4;border-radius:20px;padding:3px 10px;background:#f4f0e9;font-size:var(--text-small);line-height:var(--leading-small);overflow-wrap:anywhere}
.tag button{border:0;background:transparent;min-width:28px;min-height:28px;border-radius:50%;font-size:var(--text-small)}
.tag.inherited{border-style:dashed;background:#fffdf9}.tag.inherited small{opacity:.75}.tag-choice.inherited{border-style:dashed}
.tag-choices{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 14px}fieldset.tag-fieldset{border:0;padding:0;margin:0;min-width:0}
.tag-choice{border:1px solid #e3ddd4;border-radius:20px;padding:6px 12px;min-height:36px;background:#fffdf9;font-size:var(--text-small);overflow-wrap:anywhere}
.tag-choice[aria-pressed="true"]{background:#e9eee7;border-color:#9bb5a3;font-weight:650}
.tag-row{display:flex;flex-wrap:wrap;gap:8px}.tag-row input{flex:1;min-width:160px;width:auto}
.tag-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.tag-button{border:1px solid #ded8ce;border-radius:9px;padding:9px 14px;min-height:44px;background:#fffdf9;font-size:var(--text-small)}
.tag-button.primary{background:#f0e6dc;border-color:#c9b4a2;font-weight:650}#tag-sync code{overflow-wrap:anywhere}
.tag-queues{display:flex;flex-wrap:wrap;gap:6px;align-items:end}.tag-queue{border:1px solid #ded8ce;border-radius:20px;padding:6px 12px;min-height:36px;background:#fffdf9;font-size:var(--text-small)}
.tag-queue[aria-pressed="true"]{background:#f0e6dc;border-color:#c9b4a2;font-weight:650}.tag-count{opacity:.75}
.tag-proposal{border:1px dashed #c9b4a2;border-radius:9px;padding:10px 12px;margin:0 0 14px;overflow-wrap:anywhere}
.tag-pager{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
.tag-page{list-style:none;padding:0;margin:10px 0 16px;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:10px}
.tag-item{border:1px solid #e3ddd4;border-radius:12px;padding:8px 10px;background:#fffdf9;min-width:0}
.tag-item[aria-current="true"]{border-color:#c9b4a2;box-shadow:0 0 0 2px #f0e6dc}.tag-item .tag-choices{margin:6px 0}.tag-item .tag-actions{margin-top:6px}
.tag-faith{display:grid;gap:4px;margin:8px 0}.tag-faith select{min-height:44px;max-width:100%}
.tag-pick{display:block;width:100%;text-align:left;border:0;background:transparent;padding:4px;border-radius:8px;overflow-wrap:anywhere}
.tag-pick:hover{background:#f4f0e9}#tag-page-label:focus-visible{outline:3px solid #cc624f;outline-offset:3px}
@media(max-width:900px){.tag-toolbar{grid-template-columns:1fr}}
`;

function friendshipTagPanel(snapshot: ContactSnapshot, catalogue: FriendshipTagCatalogue | null,
  proposals: ReturnType<typeof validateFriendshipTagProposals> | null, activity: Map<string, DirectActivity> | null,
  storeBacked = false): string {
  if (!snapshot.sheet) return '';
  const byName = (a: { name: string | null; id: string }, b: { name: string | null; id: string }) =>
    (a.name ?? '\uffff').localeCompare(b.name ?? '\uffff') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // Most observed direct activity first; unknown follows every known count; ties by name, then stable ID.
  const contacts = snapshot.contacts.map(contact => ({ id: contact.id, name: contact.displayName,
    detail: contact.addresses.slice(0, 3).map(address => address.value).join(' · '),
    search: contact.addresses.map(address => address.value).join(' '), tags: contact.sheet.friendshipTags,
    direct: activity?.get(contact.id) ?? null,
    ...(!storeBacked ? { christianStatus: contact.sheet.christianStatus ?? null } : {}) }))
    .sort((a, b) => (a.direct === null ? 1 : 0) - (b.direct === null ? 1 : 0) || (b.direct?.count ?? 0) - (a.direct?.count ?? 0) || byName(a, b));
  const data = { spreadsheetId: snapshot.sheet.spreadsheetId, selectedTab: snapshot.sheet.selectedTab, dataClass: snapshot.dataClass,
    inputDigest: snapshot.inputDigest, retrievedAt: snapshot.sheet.retrievedAt, column: snapshot.sheet.friendshipTagsColumn, contacts, storeBacked,
    ...(!storeBacked ? { faithReview: true, faithColumn: snapshot.sheet.christianStatusColumn === true } : {}),
    ...(catalogue === null ? {} : { catalogue: catalogue.tags }),
    ...(catalogue?.relationships.length ? { relationships: catalogue.relationships } : {}),
    ...(proposals === null ? {} : { proposals: proposals.proposals, staleProposals: proposals.stale }) };
  const queueButton = (queue: string, label: string, hidden = false) =>
    `<button type="button" id="tag-queue-${queue}" class="tag-queue" data-queue="${queue}" aria-pressed="false"${hidden ? ' hidden' : ''}>${label} <span class="tag-count"></span></button>`;
  const order = storeBacked ? 'Contacts are listed by name. See Activity for observed direct days.' :
    activity === null ? 'No saved Messages observations were provided, so contacts are listed by name.' :
    'Listed by most observed direct texts first: saved Google Messages one-to-one conversations linked to a Sheet Contact ID by ' +
    'exact number or your review. Group chats, shared emails, Gmail and Muse recency never count. Counts cover saved, partial ' +
    'history only, not totals; separately kept captures may overlap, so only the larger one counts ("at least"). Contacts with ' +
    'unknown direct activity follow, by name.';
  return `<section class="panel" id="friendship-tags" aria-labelledby="friendship-tags-title"><div class="label">Categorize contacts</div>
<h2 id="friendship-tags-title">Friendship tags: where you know people from</h2>
<p><a href="dashboard.html">Back to the dashboard</a></p>
<p class="muted">Choose one or more tags for each Sheet contact. Nothing is tagged automatically. <strong>In the Sheet</strong> shows this
snapshot (retrieved ${escape(snapshot.sheet.retrievedAt ?? 'at an unknown time')}); ${storeBacked ?
  'imported choices are unapplied tag proposals, never Sheet edits.' :
  'your choices are local drafts in this browser until they are applied to the Sheet and read back.'}</p>
<div class="tag-progress"><progress id="tag-progress" max="1" value="0" aria-labelledby="tag-progress-text"></progress><span id="tag-progress-text" class="muted"></span></div>
<div class="tag-toolbar"><div id="tag-queues" class="tag-queues" role="group" aria-label="Show">${queueButton('proposals', 'Proposals', true)}
${queueButton('uncategorized', 'Uncategorized')}${storeBacked ? '' : queueButton('faith-unreviewed', 'Christian status: not reviewed')}${queueButton('drafts', 'Drafts')}${queueButton('skipped', 'Skipped')}${queueButton('all', 'All')}</div>
<label><span class="label">Find a contact</span><input id="tag-search" type="search" placeholder="Name, email, phone or tag…" autocomplete="off"></label></div>
<div class="tag-actions"><button type="button" id="tag-undo" class="tag-button" disabled>Undo</button></div>
<p id="tag-order" class="muted">${escape(order)}</p>
<p class="muted">Tap tags on a contact to select several, then Submit to save them as a local draft and move on. Moving between
contacts or pages never saves anything.</p>${catalogue?.relationships.length ? `
<p id="tag-inheritance" class="muted">Some tags imply others: ${escape(catalogue.relationships.map(r => `${r.child} → ${r.parent}`).join('; '))}.
Implied tags are shown as inherited (dashed) and come from your tag catalogue on every rebuild. They are never written to the Sheet or
your drafts; choose an inherited tag to keep it explicitly, even without the tag it comes from.</p>` : ''}
${storeBacked ? '' : '<p class="muted">Christian status is optional and private. Only your selection is saved on Submit; choose Not reviewed to clear it. Use the Not reviewed queue with contact search to find people still to review.</p>'}
<div class="tag-pager"><button type="button" id="tag-page-prev" class="tag-button">Previous page</button>
<span id="tag-page-label" class="muted" tabindex="-1"></span><button type="button" id="tag-page-next" class="tag-button">Next page</button></div>
<ul id="tag-page" class="tag-page" aria-label="Contacts on this page"></ul>
<div id="tag-card" class="tag-card"><p id="tag-position" class="muted"></p><h3 id="tag-contact" tabindex="-1"></h3><small id="tag-contact-detail" class="source-id"></small>
<div class="label">In the Sheet</div><ul id="tag-applied" class="tag-list" aria-label="Tags in the Sheet snapshot"></ul>
<div id="tag-proposal" class="tag-proposal" hidden><div class="label">Proposed (not saved until you accept)</div>
<ul id="tag-proposed" class="tag-list" aria-label="Proposed tags"></ul><p id="tag-reason" class="muted"></p>
<button type="button" id="tag-accept" class="tag-button primary">Accept proposal &amp; submit</button></div>
<div class="label">Your tags</div><ul id="tag-draft" class="tag-list" aria-label="Your tags for this contact"></ul>
${storeBacked ? '' : '<p id="tag-faith-sheet" class="muted"></p><div id="tag-faith-editor"></div>'}
<p id="tag-state" class="notice"></p><button type="button" id="tag-keep" class="tag-button" hidden>Keep my draft</button>
<fieldset class="tag-fieldset"><legend class="label">Edit this contact's tags directly (saved right away; stays on this contact)</legend><div id="tag-choices" class="tag-choices"></div></fieldset>
<label for="tag-new" class="label">New tag</label><div class="tag-row"><input id="tag-new" maxlength="${MAX_FRIENDSHIP_TAG_LENGTH}" autocomplete="off" placeholder="For example: College, Church, Work">
<button type="button" id="tag-add" class="tag-button">Add tag</button></div>
<div class="tag-actions"><button type="button" id="tag-prev" class="tag-button">Previous</button><button type="button" id="tag-next" class="tag-button">Next</button>
<button type="button" id="tag-skip" class="tag-button">Skip</button>
<button type="button" id="tag-revert" class="tag-button">Discard draft</button><button type="button" id="tag-save" class="tag-button primary">Submit &amp; next</button></div></div>
<div id="tag-empty" hidden><p id="tag-empty-text" class="notice" tabindex="-1"></p></div>
<button type="button" id="tag-unskip" class="tag-button" hidden>Show skipped contacts again</button>
<p id="tag-status" class="muted" role="status" aria-live="polite"></p>
<details id="tag-sync"><summary>${storeBacked ? 'Review unapplied tag drafts' : 'Apply drafts to the Sheet'} (<span id="tag-pending-count">0</span> ready)</summary>
<ul id="tag-pending-list"></ul><p id="tag-orphans" class="notice" hidden></p>
${storeBacked ? '<p>Use Browser decision transfer to export drafts and skips. Importing does not apply them to the Sheet.</p>' : `<p><button type="button" id="tag-download" class="tag-button">Download tag changes</button></p>
<p><button type="button" id="tag-download-private" class="tag-button">Download private Sheet changes including Christian status</button>
Keep this handoff file private; it is only for your approved Sheet workflow.</p>
<p><label for="tag-import" class="label">Load saved Sheet changes (for a rebuilt dashboard)</label><input id="tag-import" type="file" accept=".json,application/json"></p>
<ol class="muted"><li>Plan exact cell updates (no row numbers or JSON editing):
<code>npm run contacts:friendship-tags -- --changes "&lt;friendship-tag-changes.json&gt;" --sheet "&lt;fresh Sheet snapshot&gt;" --output "&lt;new plan.json&gt;"</code></li>
<li>Apply the plan through your approved Sheet workflow; this dashboard never writes to the Sheet.</li>
<li>Read the Sheet again, confirm with <code>--readback "&lt;plan.json&gt;"</code>, and rebuild this dashboard. Drafts that match the Sheet clear themselves.</li></ol>`}</details>
<script id="friendship-tag-data" type="application/json">${jsonForHtml(data)}</script></section>`;
}

export { friendshipTagPanel, FRIENDSHIP_TAGS_STYLE };
