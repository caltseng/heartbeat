import type { ContactSnapshot } from '../model/contact-data.ts';
import { escape, jsonForHtml } from '../core/lib.ts';
import type { FriendshipTagCatalogue, validateFriendshipTagProposals } from '../model/friendship-tag-data.ts';
import { MAX_FRIENDSHIP_TAG_LENGTH } from '../model/sheet-tables.ts';
import { chartTag } from '../model/decision-keys.ts';
import { QUICK_TAG_HASH, TRIAGE_SYNC_COMMAND } from '../model/triage-sync-protocol.ts';
import type { SheetBusinessChoices } from './chart-preferences.ts';
import type { TriageActivity, TriageGroups } from './triage-activity.ts';
import { contactName } from './contact-name.ts';
import { capturedPhoneKey, emailKey } from '../core/identity.ts';
import { QUICK_TAG_STYLE, quickTagPanel } from './quick-tag.ts';
import { contactMethods } from './reach-out.ts';
import { CONTACT_METHOD_STYLE } from './contact-method-icon.ts';
import { icon } from './workspace-ui.ts';

const FRIENDSHIP_TAGS_STYLE = `
html:has(#tag-page){scrollbar-gutter:stable}
@media(max-width:899px){html:has(#tag-page){scrollbar-gutter:auto}}
.tag-tabs{display:flex;gap:var(--space-1);margin-bottom:var(--space-3);padding:var(--space-1);
width:fit-content;max-width:100%;background:var(--sunken);border:1px solid var(--line);border-radius:var(--radius-input)}
.tag-tabs .ui-button{background:transparent;border-color:transparent;color:var(--text-2)}
.tag-tabs .ui-button[aria-selected="true"]{background:var(--accent);color:#fff}
.tag-tabs .ui-button:not([aria-selected="true"]):hover{background:var(--surface)}
.tag-tabs .ui-button[aria-selected="true"]:hover,.tag-tabs .ui-button[aria-selected="true"]:active{background:var(--accent-hover)}
.tag-sheet{margin:0 0 var(--space-card);background:var(--sunken);border:1px solid var(--line);
border-radius:var(--radius-input);padding:0 var(--space-3);color:var(--text-2)}
.tag-sheet summary{min-height:var(--control);align-content:center}
.tag-sheet summary .ui-icon{vertical-align:middle;margin-right:var(--space-2);color:var(--accent)}
.tag-sheet .notice{margin-bottom:var(--space-3)}
.tag-sheet .tag-row{align-items:center}
.tag-sheet-note{margin:0;padding-block:var(--space-3)}
.tag-intro{display:flex;justify-content:space-between;flex-wrap:wrap;align-items:center;gap:var(--space-3)}
.tag-intro h2,.tag-intro p{margin:0}
.tag-person .tag-avatar{--avatar-size:48px}
.tag-progress{display:grid;gap:var(--space-2);margin:var(--space-card) 0}.tag-progress progress{width:100%;height:8px;accent-color:var(--accent)}
#tag-progress-text,.tag-count{font-variant-numeric:tabular-nums}
.tag-toolbar{display:grid;gap:var(--space-3);margin-bottom:var(--space-card)}
.tag-card{border-top:1px solid var(--line);padding-top:var(--space-grid)}
.tag-list{display:flex;flex-wrap:wrap;gap:var(--space-2);list-style:none;padding:0;margin:var(--space-2) 0 var(--space-grid)}
.tag{background:var(--surface);overflow-wrap:anywhere}
.tag button{border:0;background:transparent;border-radius:var(--radius-button);font-size:var(--text-small)}
.tag-choices{display:flex;flex-wrap:wrap;gap:var(--space-2);margin:var(--space-2) 0 var(--space-grid)}
fieldset.tag-fieldset{border:0;padding:0;margin:0;min-width:0}
.tag-choice,.tag-button,.tag-queue{border:1px solid var(--line);border-radius:var(--radius-button);padding:4px 10px;
min-height:var(--control);background:var(--surface);font-size:var(--text-small);font-weight:600;max-width:100%;overflow-wrap:anywhere;
transition:background var(--motion) ease-out}
.tag-choice.ui-chip{min-height:28px;border-radius:var(--radius-pill);text-align:left}
.tag-choice[aria-pressed="true"],.tag-queue[aria-pressed="true"]{background:var(--accent-soft);border-color:var(--accent-line);color:var(--accent)}
.tag-choice.inherited,.tag.inherited{background:var(--accent-soft);border-style:dashed;color:var(--muted)}
.tag-choice.suggested[aria-pressed="false"]{background:var(--warm-soft);border-color:#c68e48}
.tag-choice.suggested[aria-pressed="false"]::before{background:#9a531c}
.tag-choice[data-key-hint]::after,.quick-tags kbd{min-width:16px;text-align:center;
padding:0 var(--space-1);border-radius:4px;background:var(--sunken);color:var(--text-2);font:inherit;font-size:var(--text-caption)}
.tag-choice[data-key-hint]::after{content:attr(data-key-hint);margin-inline-start:auto}
:is(.tag-choice,.tag-button,.tag-queue):not(:disabled):hover{border-color:var(--accent)}
:is(.tag-choice,.tag-button,.tag-queue):not(:disabled):active{background:var(--accent-soft)}
.tag-suggestions{margin:6px 0;padding-inline-start:1.5em}
.tag-suggestions:empty,.tag-choices:empty,#tag-status:empty{display:none}
.tag-suggestions button{margin-inline-start:6px}
#tag-keywords-input{display:block;width:100%;min-height:12em;font-family:monospace}
.tag-row{display:flex;flex-wrap:wrap;gap:8px}.tag-row input{flex:1;min-width:160px;width:auto}
.tag-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.tag-button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
.tag-button.primary:not(:disabled):is(:hover,:active){background:var(--accent-hover)}
.tag-icon-button{display:inline-flex;justify-content:center;align-items:center;width:var(--icon-button);min-height:var(--icon-button);padding:0}
#tag-sync code,#tag-sync-banner code{overflow-wrap:anywhere}#tag-sync-banner .tag-row input{min-width:0}
.tag-queues{display:flex;flex-wrap:wrap;gap:var(--space-2)}
.tag-queue{white-space:nowrap}.tag-count{padding:0 var(--space-1);border-radius:var(--radius-pill);background:var(--count);color:var(--text-2)}
.tag-count:empty{display:none}
.tag-proposal{border:1px dashed var(--line);border-radius:var(--radius-input);padding:var(--space-3);margin:0 0 var(--space-grid);overflow-wrap:anywhere}
.tag-pager{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
.tag-page{list-style:none;padding:0;margin:var(--space-grid) 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-grid);align-items:start}
.tag-item{min-width:0}
.tag-exit{position:absolute;z-index:1;pointer-events:none;list-style:none;overflow:hidden}
.tag-sticky{position:sticky;top:0;z-index:2}
.tag-undo-bar:has(button:disabled){display:none}
.tag-batch{padding:var(--space-3);background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-input);max-height:40vh;overflow:auto}
.tag-batch .tag-choices{margin:4px 0}
.tag-batch .tag-choice{display:inline-flex;align-items:center;gap:var(--space-1);text-align:left}
.tag-batch .tag-choice .ui-icon{visibility:hidden}
.tag-batch .tag-choice[aria-pressed="true"] .ui-icon{visibility:visible}
.tag-batch-scroll{margin:0 0 var(--space-2);font-size:var(--text-small)}
.tag-batch select{width:auto;max-width:100%}
.tag-batch-actions{display:inline-flex;gap:var(--space-2)}
.tag-toast{position:fixed;bottom:12px;right:12px;z-index:3;max-width:calc(100% - 24px);padding:8px 12px;background:var(--surface);border:1px solid var(--accent-line);border-radius:var(--radius-input)}
.tag-toast button{margin-left:8px}
.tag-pick{scroll-margin-top:52px}
.tag-item[aria-current="true"],.tag-item:has([data-role="select"]:checked){border-color:var(--accent)}
.tag-item .tag-choices{margin:var(--space-3) 0}.tag-item .tag-actions{margin-top:var(--space-2)}
.tag-card-controls{align-items:center}.tag-card-checks{display:inline-flex;flex-wrap:wrap;gap:var(--space-3)}
.tag-card-checks label,.tag-select{display:inline-flex;align-items:center;gap:var(--space-1);min-height:var(--control);font-size:var(--text-small)}
.tag-card-checks input,.tag-select input{width:auto;min-height:0;margin:0;accent-color:var(--accent)}
.tag-card-controls .tag-done{margin-inline-start:auto}
.tag-business-basis{display:block;color:var(--muted)}
.tag-item .tag-row{flex-wrap:nowrap}
.tag-item{overflow-wrap:anywhere}.tag-row input{min-width:0}
.tag-person{display:flex;gap:var(--space-2);align-items:flex-start}
.tag-person .tag-pick{display:flex;align-items:center;gap:var(--space-3);flex:1;min-width:0;
text-align:left;border:0;background:none;padding:var(--space-1);border-radius:var(--radius-button);min-height:44px}
.tag-pick:hover,.tag-pick:active{background:var(--sunken)}
.tag-person-copy{min-width:0;flex:1}
.tag-item>small:not(:empty){margin-top:var(--space-2)}
.tag-household{margin-top:var(--space-2);padding:var(--space-3);background:var(--sunken);border:1px solid var(--accent-line);border-radius:var(--radius-input)}
.tag-household p{margin:2px 0}.tag-household .tag-actions{margin-top:6px}
#friendship-tags details>summary{min-height:var(--control);align-content:center}
@media(max-width:899px){
.tag-page{grid-template-columns:minmax(0,1fr)}.tag-sticky{top:57px}
.tag-choice.ui-chip,.tag button{min-height:44px;min-width:44px}
.tag-batch .tag-choices{max-height:calc(2 * var(--control) + var(--space-2));overflow:auto}
html:has(#quick-tag:not([hidden]) + .tag-toast:not([hidden])){
--quick-toast-space:calc(72px + env(safe-area-inset-bottom));scroll-padding-bottom:var(--quick-toast-space)}
main:has(#quick-tag:not([hidden]) + .tag-toast:not([hidden])){padding-bottom:var(--quick-toast-space)}
#quick-tag:not([hidden]) + .tag-toast:not([hidden]){
display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);max-width:none;
inset:auto var(--space-card) calc(var(--space-2) + env(safe-area-inset-bottom))}
#quick-tag:not([hidden]) + .tag-toast button{flex:none;margin:0}
}
@media(prefers-reduced-motion:reduce){.tag-choice,.tag-button,.tag-queue{transition:none}}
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
    ...(groups?.suggestionGroups.length ? { suggestionGroups: groups.suggestionGroups } : {}),
    ...(contacts.some(contact => contact.household) ? { households: Object.fromEntries(
      [...new Set(contacts.flatMap(contact => contact.household ? [contact.household] : []))]
        .map(id => [id, households[id].label])) } : {}),
    ...(catalogue?.relationships.length ? { relationships: catalogue.relationships } : {}),
    ...(proposals === null ? {} : { proposals: proposals.proposals, staleProposals: proposals.stale }) };
}

function sheetSyncBanner(standalone = false): string {
  const key = `<label for="tag-sync-key" class="label">Helper key</label><input id="tag-sync-key" autocomplete="off" spellcheck="false">
<button type="button" id="tag-sync-connect" class="tag-button">Connect</button>`;
  const retry = '<button type="button" id="tag-sync-retry" class="tag-button" hidden>Retry Sheet sync</button>';
  return `<div id="tag-sync-banner" class="notice" data-state="unknown"${standalone ? '' : ' hidden'}><p id="tag-sync-message" role="status">Checking for the Sheet helper…</p>
<p id="tag-sync-start"${standalone ? ' hidden' : ''}>Run <code>${escape(TRIAGE_SYNC_COMMAND)}</code>, then open the link it gives you.</p>
${standalone ? `${retry}
<details id="tag-sync-credentials" open hidden><summary id="tag-sync-key-summary" hidden>Use a different helper key</summary>
<p class="tag-row">${key}</p></details>` : `<p class="tag-row">${key}
${retry}</p>`}</div>`;
}

function friendshipTagPanel(options: Parameters<typeof friendshipTagData>[0] & { groupReview?: string }): string {
  const { groupReview = '', storeBacked = false } = options;
  const data = friendshipTagData(options);
  if (!data) return '';
  const { catalogue: activeTags, christianDefaultTags, retiredTags, relationships } = data;
  const queueButton = (queue: string, label: string, hidden = false) =>
    `<button type="button" id="tag-queue-${queue}" class="tag-queue" data-queue="${queue}" aria-pressed="false"${hidden ? ' hidden' : ''}>${label} <span class="tag-count"></span></button>`;
  return `<div class="tag-tabs" role="tablist" aria-label="Tag views">
<a id="tag-quick-link" class="ui-button" role="tab" href="${QUICK_TAG_HASH}" aria-controls="quick-tag" aria-selected="false" tabindex="-1">${icon('bolt')}Quick tag</a>
<a id="tag-all-tab" class="ui-button" role="tab" href="#friendship-tags" aria-controls="friendship-tags" aria-selected="true">${icon('tag')}All tags</a>
</div>
${storeBacked ? `<p class="tag-sheet tag-sheet-note">${icon('sync')} Using saved Sheet. Drafts stay in this browser until you export them.</p>` :
    `<details class="tag-sheet" id="tag-sheet-saving">
<summary>${icon('sync')}<span data-tag-sheet-mode>Using saved Sheet</span></summary>
${sheetSyncBanner(true)}</details>`}
<section class="panel" id="friendship-tags" role="tabpanel" aria-labelledby="tag-all-tab">
<template id="tag-card-icons"><span data-icon="look">${icon('users')}</span><span data-icon="skip">${icon('skip')}</span><span data-icon="undo">${icon('undo')}</span><span data-icon="remove">${icon('x')}</span><span data-icon="check">${icon('check')}</span></template>
<div class="tag-intro"><div><h2 id="friendship-tags-title">Friendship tags</h2><p class="muted">Find people, review suggestions or tag several at once.</p></div>
${storeBacked ? '' : '<button type="button" id="tag-download-private" class="tag-button primary" title="Download drafts for manual review">Prepare Sheet changes</button>'}</div>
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
<p id="tag-batch-scroll" class="tag-batch-scroll muted" hidden>Scroll for more tags</p>
<div class="tag-row">${storeBacked ? '' : '<label>Christian <select id="tag-batch-faith"><option value="">No change</option><option value="true">Mark</option><option value="false">Clear</option></select></label>'}
<label>Business <select id="tag-batch-business"><option value="">No change</option><option value="true">Mark</option><option value="false">Clear</option></select></label>
<span class="tag-batch-actions"><button type="button" id="tag-batch-apply" class="tag-button primary" disabled>Apply to 0</button>
<button type="button" id="tag-batch-clear" class="tag-button" disabled>Clear</button></span></div></div>
<div class="tag-undo-bar"><button type="button" id="tag-undo" class="tag-button tag-icon-button" title="Undo" aria-label="Undo" disabled>${icon('undo')}</button></div>
<div id="tag-household" class="tag-household" role="group" aria-label="Tag household too" hidden></div></div>
<p id="tag-status" class="muted" role="status" aria-live="polite"></p>
<ul id="tag-page" class="tag-page" aria-label="Contacts on this page"></ul>
<div id="tag-empty" class="ui-empty" hidden>${icon('tag')}<p id="tag-empty-text" tabindex="-1"></p></div>
<div class="tag-pager"><button type="button" id="tag-page-prev" class="tag-button">Previous page</button>
<span id="tag-page-label" class="muted" tabindex="-1"></span><button type="button" id="tag-page-next" class="tag-button">Next page</button></div>
<details id="tag-keywords"${activeTags?.length ? '' : ' hidden'}><summary>Suggestion keywords</summary>
<p class="muted">Edit group names, email domains and area codes for each tag. These settings stay in this browser.</p>
<label for="tag-keywords-input">Tag keyword map (JSON)</label>
<textarea id="tag-keywords-input" autocomplete="off" spellcheck="false"></textarea>
<button type="button" id="tag-keywords-save" class="tag-button">Save suggestion keywords</button>
<p id="tag-keywords-status" role="status"></p></details>
<details${storeBacked ? ' open' : ''} id="tag-details"><summary>Contact details and draft conflicts</summary>
<p id="tag-order" class="muted">People you talked to directly come first, then people from shared chats, then people with no known activity.</p>
<p class="muted">Your choices are drafts until saved to the Sheet.</p>${relationships?.length ? `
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
