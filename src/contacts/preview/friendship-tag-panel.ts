import type { ContactSnapshot } from '../model/contact-data.ts';
import { escape, jsonForHtml } from '../core/lib.ts';
import type { FriendshipTagCatalogue, validateFriendshipTagProposals } from '../model/friendship-tag-data.ts';
import { MAX_FRIENDSHIP_TAG_LENGTH } from '../model/sheet-tables.ts';
import { chartTag } from '../model/decision-keys.ts';
import { TRIAGE_SYNC_COMMAND } from '../model/triage-sync-protocol.ts';
import type { SheetBusinessChoices } from './chart-preferences.ts';
import type { TriageActivity, TriageGroups } from './triage-activity.ts';
import { contactName } from './contact-name.ts';
import { capturedPhoneKey, emailKey } from '../core/identity.ts';
import { QUICK_TAG_HASH, QUICK_TAG_STYLE, quickTagPanel } from './quick-tag.ts';
import { contactMethods } from './reach-out.ts';
import { CONTACT_METHOD_STYLE } from './contact-method-icon.ts';

const FRIENDSHIP_TAGS_STYLE = `
html:has(#tag-page){scrollbar-gutter:stable}
.tag-progress{display:grid;gap:6px;margin:12px 0 16px}.tag-progress progress{width:100%;height:10px;accent-color:#df806a}
#tag-progress-text,.tag-count{font-variant-numeric:tabular-nums}
.tag-toolbar{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,260px);gap:12px;margin-bottom:16px}.tag-card{border-top:1px solid #ede7dd;padding-top:14px}
.tag-card h3:focus-visible,#tag-empty-text:focus-visible{outline:3px solid #cc624f;outline-offset:3px}
.tag-list{display:flex;flex-wrap:wrap;gap:6px;list-style:none;padding:0;margin:6px 0 14px}
.tag{display:inline-flex;align-items:center;gap:2px;border:1px solid #e3ddd4;border-radius:20px;padding:3px 10px;background:#f4f0e9;font-size:var(--text-small);line-height:var(--leading-small);overflow-wrap:anywhere}
.tag button{border:0;background:transparent;min-width:28px;min-height:28px;border-radius:50%;font-size:var(--text-small)}
.tag.inherited small{opacity:.75}
.tag-choices{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 14px}fieldset.tag-fieldset{border:0;padding:0;margin:0;min-width:0}
.tag-choice{border:1px solid #e3ddd4;border-radius:20px;padding:6px 12px;min-height:36px;background:#fffdf9;font-size:var(--text-small);overflow-wrap:anywhere}
.tag-choice[aria-pressed="true"],.tag-choice.inherited,.tag.inherited{background:#e9eee7;border-color:#9bb5a3}
.tag-choice[aria-pressed="true"],.tag-choice.inherited{font-weight:650}
.tag.inherited,.tag-choice.inherited{border-style:dashed}
.tag-choice.suggested[aria-pressed="false"]{background:#eaf2ff;border-color:#627fa5}
.tag-suggestions{margin:6px 0;padding-inline-start:1.5em}
.tag-suggestions button{margin-inline-start:6px}
#tag-keywords-input{display:block;width:100%;min-height:12em;font-family:monospace}
.tag-row{display:flex;flex-wrap:wrap;gap:8px}.tag-row input{flex:1;min-width:160px;width:auto}
.tag-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.tag-button{border:1px solid #ded8ce;border-radius:9px;padding:9px 14px;min-height:44px;background:#fffdf9;font-size:var(--text-small)}
.tag-button.primary{background:#f0e6dc;border-color:#c9b4a2;font-weight:650}#tag-sync code,#tag-sync-banner code{overflow-wrap:anywhere}#tag-sync-banner{margin-top:16px}#tag-sync-banner .tag-row input{min-width:0}
.tag-queues{display:flex;flex-wrap:wrap;gap:6px;align-items:end}.tag-queue{border:1px solid #ded8ce;border-radius:20px;padding:6px 12px;min-height:36px;background:#fffdf9;font-size:var(--text-small)}
.tag-queue[aria-pressed="true"]{background:#f0e6dc;border-color:#c9b4a2;font-weight:650}.tag-count{opacity:.75}
.tag-proposal{border:1px dashed #c9b4a2;border-radius:9px;padding:10px 12px;margin:0 0 14px;overflow-wrap:anywhere}
.tag-pager{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
.tag-page{list-style:none;padding:0;margin:10px 0 16px;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:10px}
.tag-item{border:1px solid #e3ddd4;border-radius:12px;padding:8px 10px;background:#fffdf9;min-width:0}
.tag-exit{position:absolute;z-index:1;pointer-events:none;list-style:none;overflow:hidden}
.tag-sticky{position:sticky;top:0;z-index:2}
.tag-undo-bar{display:flex;width:max-content}
.tag-undo-bar button:disabled{visibility:hidden}
.tag-batch{padding:8px;background:#fffdf9;border:1px solid #ded8ce;border-radius:9px;max-height:40vh;overflow:auto}
.tag-batch .tag-choices{margin:4px 0}
.tag-batch select{width:auto;max-width:100%}
.tag-toast{position:fixed;bottom:12px;right:12px;z-index:3;max-width:calc(100% - 24px);padding:8px 12px;background:#fffdf9;border:1px solid #9bb5a3;border-radius:9px}
.tag-toast button{margin-left:8px}
.tag-pick{scroll-margin-top:52px}
.tag-item[aria-current="true"]{border-color:#c9b4a2;box-shadow:0 0 0 2px #f0e6dc}.tag-item .tag-choices{margin:6px 0}.tag-item .tag-actions{margin-top:6px}
.tag-item .tag-choices:empty{display:none}
.tag-item .tag-choice,.tag-item .tag-row input,.tag-pick,.tag-queue{min-height:44px}
.tag-card-controls{align-items:center}.tag-card-checks{display:inline-flex;gap:8px}
.tag-card-checks label,.tag-select{display:inline-flex;align-items:center;gap:3px;min-height:32px;font-size:var(--text-small)}
.tag-card-checks input{width:auto;min-height:0;margin:0;accent-color:#416c4e}
.tag-select input{width:auto;min-height:0;margin:0;accent-color:#416c4e}
.tag-card-controls .tag-choice{min-height:36px;padding:2px 7px}.tag-card-controls .tag-done{margin-inline-start:auto}
.tag-business-basis{display:block;color:var(--muted)}
.tag-item .tag-row{flex-wrap:nowrap}
.tag-item[aria-current="true"],.tag-item{overflow-wrap:anywhere}.tag-row input{min-width:0}.tag-choices button{max-width:100%}
.tag-item:has([data-role="select"]:checked){border-color:#9bb5a3}
.tag-pick{display:block;width:100%;text-align:left;border:0;background:transparent;padding:4px;border-radius:8px;overflow-wrap:anywhere}
.tag-pick:hover{background:#f4f0e9}#tag-page-label:focus-visible{outline:3px solid #cc624f;outline-offset:3px}
@media(max-width:900px){.tag-toolbar{grid-template-columns:1fr}}
.tag-pick .tag-shared{display:block}
.tag-household{margin-top:6px;padding:8px 10px;background:#fffdf9;border:1px solid #9bb5a3;border-radius:9px}
.tag-household p{margin:2px 0}.tag-household .tag-actions{margin-top:6px}
${CONTACT_METHOD_STYLE}
${QUICK_TAG_STYLE}
`;

// Saved emails and phones with the Email, Text and Call actions each one supports; unusable values stay visible without actions.
function savedMethods(addresses: ContactSnapshot['contacts'][number]['addresses']) {
  const seen = new Set<string>();
  return addresses.flatMap(address => {
    const type = address.type === 'email' ? 'email' : 'phone', key = type + '\n' + address.value;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ type, value: address.value, links: contactMethods([address]).map(({ label, href }) => ({ label, href })) }];
  });
}

function friendshipTagData({ snapshot, catalogue, proposals, activity, business, groups, storeBacked = false,
  includeFaith = !storeBacked, addressNames, photoFor }: {
  snapshot: ContactSnapshot; catalogue: FriendshipTagCatalogue | null;
  proposals: ReturnType<typeof validateFriendshipTagProposals> | null; activity: Map<string, TriageActivity> | null;
  business: SheetBusinessChoices; groups?: TriageGroups; storeBacked?: boolean; includeFaith?: boolean; addressNames?: ReadonlyMap<string, string>;
  photoFor?: (sourceKey: string) => string | undefined;
}) {
  if (!snapshot.sheet) return null;
  const christianDefaultTags = includeFaith ? catalogue?.christianDefaultTags : undefined;
  const retiredTags = storeBacked ? undefined : catalogue?.retiredTags;
  const retired = new Set(catalogue?.retiredTags?.map(entry => entry.tag));
  const activeTags = catalogue?.tags.filter(tag => !retired.has(tag));
  const households = snapshot.sheet.households;
  const contacts = snapshot.contacts.map(contact => {
    const resolved = contactName(contact, addressNames);
    const photo = photoFor?.(contact.sourceKey), household = contact.sheet.householdStatus === 'explicit' ? contact.sheet.householdId : null;
    const more = groups?.moreByContact.get(contact.id), platforms = groups?.platformsByContact.get(contact.id);
    const named = Boolean(!resolved.nameMissing && resolved.name?.trim() && !/^[+\d\s().-]+$/.test(resolved.name) &&
      resolved.name.toLowerCase() !== contact.id.toLowerCase());
    const domains = new Set<string>(), areaCodes = new Set<string>();
    let hasIdentity = named;
    for (const { type, value } of contact.addresses) {
      const key = type === 'email' ? emailKey(value) : type === 'phone' ? capturedPhoneKey(value) : null;
      if (!key) continue;
      hasIdentity = true;
      if (type === 'email') domains.add(key.split('@')[1]);
      else if (/^\+1[2-9]\d{9}$/.test(key)) areaCodes.add(key.slice(2, 5));
    }
    return { id: contact.id,
    name: resolved.name,
    ...(resolved.nameMissing ? { nameMissing: true } : {}),
    named, hasIdentity,
    ...(domains.size ? { domains: [...domains] } : {}),
    ...(areaCodes.size ? { areaCodes: [...areaCodes] } : {}),
    detail: contact.addresses.slice(0, 3).map(address => address.value).join(' · '),
    search: contact.addresses.map(address => address.value).join(' '), tags: contact.sheet.friendshipTags,
    activity: activity?.get(contact.id) ?? null,
    ...(groups?.byContact.has(contact.id) ? { shared: groups.byContact.get(contact.id) } : {}),
    ...(more ? { sharedMore: more } : {}), ...(platforms?.length ? { platforms } : {}),
    ...(photo ? { photo } : {}), saved: savedMethods(contact.addresses),
    ...(household && households[household] ? { household } : {}),
    businessTag: chartTag('', contact.sourceKey), businessBasis: business.get(contact.id)?.basis ?? null,
    ...(includeFaith ? { christianStatus: contact.sheet.christianStatus === true,
      christianStatusNative: contact.sheet.christianStatusNative === true,
      ...(christianDefaultTags ? { christianStatusBlank: contact.sheet.christianStatusBlank === true } : {}) } : {}) }; })
    .sort((a, b) => (a.activity ? Number(a.activity.group) : 2) - (b.activity ? Number(b.activity.group) : 2) ||
      (b.activity?.day ?? '').localeCompare(a.activity?.day ?? '') || (b.activity?.days ?? 0) - (a.activity?.days ?? 0) ||
      (!a.activity && !b.activity ? Number(b.named) - Number(a.named) : 0) ||
      (a.name ?? '').localeCompare(b.name ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { spreadsheetId: snapshot.sheet.spreadsheetId, selectedTab: snapshot.sheet.selectedTab, dataClass: snapshot.dataClass,
    inputDigest: snapshot.inputDigest, retrievedAt: snapshot.sheet.retrievedAt, column: snapshot.sheet.friendshipTagsColumn, contacts, storeBacked,
    ...(includeFaith ? { faithReview: true, faithColumn: snapshot.sheet.christianStatusColumn === true } : {}),
    ...(activeTags ? { catalogue: activeTags } : {}),
    ...(christianDefaultTags ? { christianDefaultTags } : {}),
    ...(retiredTags ? { retiredTags } : {}),
    ...(groups?.sharedChats.length ? { sharedChats: groups.sharedChats } : {}),
    ...(groups?.collections.length ? { collections: groups.collections } : {}),
    ...(groups?.suggestionGroups.length ? { suggestionGroups: groups.suggestionGroups } : {}),
    ...(contacts.some(contact => contact.household) ? { households: Object.fromEntries(
      [...new Set(contacts.flatMap(contact => contact.household ? [contact.household] : []))]
        .map(id => [id, households[id].label])) } : {}),
    ...(catalogue?.relationships.length ? { relationships: catalogue.relationships } : {}),
    ...(proposals === null ? {} : { proposals: proposals.proposals, staleProposals: proposals.stale }) };
}

function sheetSyncBanner(): string {
  return `<div id="tag-sync-banner" class="notice" data-state="unknown" hidden><p id="tag-sync-message" role="status">Checking for the Sheet helper…</p>
<p id="tag-sync-start">To save to your Sheet automatically, start the helper with <code>${escape(TRIAGE_SYNC_COMMAND)}</code>
and open Triage from the link it prints. Until then, drafts stay in this browser.</p>
<p class="tag-row"><label for="tag-sync-key" class="label">Helper key</label><input id="tag-sync-key" autocomplete="off" spellcheck="false">
<button type="button" id="tag-sync-connect" class="tag-button">Connect</button>
<button type="button" id="tag-sync-retry" class="tag-button" hidden>Retry Sheet sync</button></p></div>`;
}

function friendshipTagPanel(options: Parameters<typeof friendshipTagData>[0] & { groupReview?: string }): string {
  const { groupReview = '', storeBacked = false } = options;
  const data = friendshipTagData(options);
  if (!data) return '';
  const { catalogue: activeTags, christianDefaultTags, retiredTags, retrievedAt, relationships } = data;
  const queueButton = (queue: string, label: string, hidden = false) =>
    `<button type="button" id="tag-queue-${queue}" class="tag-queue" data-queue="${queue}" aria-pressed="false"${hidden ? ' hidden' : ''}>${label} <span class="tag-count"></span></button>`;
  const order = 'Latest known direct contact first, then distinct direct days in the last 12 months. Shared-chat activity follows, ' +
    'then unknown activity. Dates and ages come from saved source snapshots, not today; unknown does not mean no contact.';
  return `<section class="panel" id="friendship-tags" aria-labelledby="friendship-tags-title"><div class="label">Categorize contacts</div>
<h2 id="friendship-tags-title">Friendship tags: where you know people from</h2>
<a id="tag-quick-link" class="quick-links tag-button primary" href="${QUICK_TAG_HASH}">Play Quick tag</a>
${groupReview}
<div class="tag-progress"><progress id="tag-progress" max="1" value="0" aria-labelledby="tag-progress-text"></progress><span id="tag-progress-text" class="muted"></span></div>
<div class="tag-toolbar"><div id="tag-queues" class="tag-queues" role="group" aria-label="Show">${queueButton('proposals', 'Proposals', true)}
${queueButton('uncategorized', storeBacked ? 'Uncategorized' : 'Tags: not reviewed')}${storeBacked ? '' : queueButton('faith-unmarked', 'Not marked Christian')}${queueButton('drafts', 'Drafts')}${queueButton('skipped', 'Skipped')}${queueButton('all', 'All')}${queueButton('businesses', 'Businesses')}${queueButton('done', 'Done')}</div>
<label><span class="label">Find a contact</span><input id="tag-search" type="search" placeholder="Name, email, phone or tag…" autocomplete="off"></label></div>
<button type="button" id="tag-batch-toggle" class="tag-button" aria-pressed="false" aria-controls="tag-batch">Tag several at once</button>
${christianDefaultTags || retiredTags ? `<div class="tag-actions">
${christianDefaultTags ? '<button type="button" id="tag-faith-backfill" class="tag-button">Draft Christian status for existing tags</button>' : ''}
${retiredTags ? '<button type="button" id="tag-draft-retirements" class="tag-button">Draft retired tag changes</button>' : ''}
</div>` : ''}
<p class="muted">Shortcuts: 1–9 tags · A accept suggestions &amp; Done · ${storeBacked ? '' : 'C toggle Christian · '}B toggle Business · J next · K previous · S skip · D on a card: Done · H tag household too.</p>
<div class="tag-sticky">
<div id="tag-batch" class="tag-batch" role="group" aria-label="Tag several at once" hidden>
<div><span id="tag-batch-count" role="status">0 selected</span> <span class="muted">Shift-click for a range</span></div>
<div id="tag-batch-tags" class="tag-choices" role="group" aria-label="Tags to add"></div>
<div class="tag-row">${storeBacked ? '' : '<label>Christian <select id="tag-batch-faith"><option value="">No change</option><option value="true">Mark</option><option value="false">Clear</option></select></label>'}
<label>Business <select id="tag-batch-business"><option value="">No change</option><option value="true">Mark</option><option value="false">Clear</option></select></label>
<button type="button" id="tag-batch-apply" class="tag-button primary" disabled>Apply to 0</button>
<button type="button" id="tag-batch-clear" class="tag-button" disabled>Clear</button></div></div>
<div class="tag-undo-bar"><button type="button" id="tag-undo" class="tag-button" disabled>Undo</button></div>
<div id="tag-household" class="tag-household" role="group" aria-label="Tag household too" hidden></div></div>
<ul id="tag-page" class="tag-page" aria-label="Contacts on this page"></ul>${storeBacked ? '' : sheetSyncBanner()}
${storeBacked ? '' :
  '<div class="tag-actions"><button type="button" id="tag-download-private" class="tag-button primary">Prepare Sheet changes</button></div>'}
<p id="tag-status" class="muted" role="status" aria-live="polite"></p>
<div class="tag-pager"><button type="button" id="tag-page-prev" class="tag-button">Previous page</button>
<span id="tag-page-label" class="muted" tabindex="-1"></span><button type="button" id="tag-page-next" class="tag-button">Next page</button></div>
<details id="tag-keywords"${activeTags?.length ? '' : ' hidden'}><summary>Suggestion keywords</summary>
<p class="muted">Edit group names, email domains and area codes for each tag. These settings stay in this browser.</p>
<label for="tag-keywords-input">Tag keyword map (JSON)</label>
<textarea id="tag-keywords-input" autocomplete="off" spellcheck="false"></textarea>
<button type="button" id="tag-keywords-save" class="tag-button">Save suggestion keywords</button>
<p id="tag-keywords-status" role="status"></p></details>
<details${storeBacked ? ' open' : ''} id="tag-details"><summary>Contact details and draft conflicts</summary>
<p id="tag-order" class="muted">${escape(order)}</p>
<p class="muted">Choices are local drafts, not Sheet edits. Snapshot retrieved ${escape(retrievedAt ?? 'at an unknown time')}.</p>${relationships?.length ? `
<p id="tag-inheritance" class="muted">Some tags imply others: ${escape(relationships.map(r => `${r.child} → ${r.parent}`).join('; '))}.
Inherited tags light up with a dashed border and show which tags they come from. They are not saved unless you select them explicitly.
Selecting an inherited tag keeps it even if you later remove the tag it comes from.</p>` : ''}
${storeBacked ? '' : '<p class="muted">Christian status is optional, owner-entered, and private.</p>'}
<div id="tag-card" class="tag-card"><p id="tag-position" class="muted"></p><h3 id="tag-contact" tabindex="-1"></h3><small id="tag-contact-detail" class="source-id"></small>
<div class="label">In the Sheet</div><ul id="tag-applied" class="tag-list" aria-label="Tags in the Sheet snapshot"></ul>
<div id="tag-proposal" class="tag-proposal" hidden><div class="label">Proposed (not saved until you accept)</div>
<ul id="tag-proposed" class="tag-list" aria-label="Proposed tags"></ul><p id="tag-reason" class="muted"></p>
<button type="button" id="tag-accept" class="tag-button">Accept proposed tags</button></div>
<div class="label">Your tags</div><ul id="tag-draft" class="tag-list" aria-label="Your tags for this contact"></ul>
${storeBacked ? '' : '<p id="tag-faith-sheet" class="muted"></p>'}
<p id="tag-state" class="notice"></p><button type="button" id="tag-keep" class="tag-button" hidden>Keep my draft</button>
<fieldset class="tag-fieldset"><legend class="label">Edit this contact's tags directly (saved right away; stays on this contact)</legend><div id="tag-choices" class="tag-choices"></div></fieldset>
<label for="tag-new" class="label">New tag</label><div class="tag-row"><input id="tag-new" maxlength="${MAX_FRIENDSHIP_TAG_LENGTH}" autocomplete="off" placeholder="For example: College, Church, Work">
<button type="button" id="tag-add" class="tag-button">Add tag</button></div>
<div class="tag-actions"><button type="button" id="tag-prev" class="tag-button">Previous</button><button type="button" id="tag-next" class="tag-button">Next</button>
<button type="button" id="tag-skip" class="tag-button">Skip</button>
<button type="button" id="tag-revert" class="tag-button">Discard draft</button><button type="button" id="tag-save" class="tag-button primary">Submit &amp; next</button></div></div></details>
<div id="tag-empty" hidden><p id="tag-empty-text" class="notice" tabindex="-1"></p></div>
<button type="button" id="tag-unskip" class="tag-button" hidden>Show skipped contacts again</button>
<details id="tag-sync"><summary>${storeBacked ? 'Review unapplied tag drafts' : 'Sheet review commands and readback'} (<span id="tag-pending-count">0</span> ready)</summary>
<ul id="tag-pending-list"></ul><p id="tag-orphans" class="notice" hidden></p>
${storeBacked ? '<p>Use Browser decision transfer to export drafts and skips. Importing does not apply them to the Sheet.</p>' : `<p>Keep the downloaded changes file private; it can include Christian status.</p>
<p><label for="tag-import" class="label">Load saved Sheet changes (for a rebuilt dashboard)</label><input id="tag-import" type="file" accept=".json,application/json"></p>
<ol class="muted"><li>Plan exact cell updates (no row numbers or JSON editing):
<code>npm run contacts:friendship-tags -- --changes "&lt;friendship-tag-changes.json&gt;" --sheet "&lt;fresh Sheet snapshot&gt;" --output "&lt;new plan.json&gt;"</code></li>
<li>Apply the plan through your approved Sheet workflow, or run the Sheet helper above, which saves drafts for you.</li>
<li>Read the Sheet again, then run <code>npm run contacts:friendship-tags -- --readback "&lt;plan.json&gt;" --sheet "&lt;fresh Sheet snapshot&gt;" --output "&lt;new readback.json&gt;"</code> and rebuild. Drafts clear when a newer snapshot matches the write; Christian status must match as a Sheet boolean.</li></ol>`}</details>
<script id="friendship-tag-data" type="application/json">${jsonForHtml(data)}</script></section>
${quickTagPanel(!storeBacked)}
<div id="tag-toast" class="tag-toast" hidden><span id="tag-toast-message" role="status"></span><button type="button" id="tag-toast-undo" class="tag-button">Undo</button></div>`;
}

export { friendshipTagData, friendshipTagPanel, sheetSyncBanner, FRIENDSHIP_TAGS_STYLE };
