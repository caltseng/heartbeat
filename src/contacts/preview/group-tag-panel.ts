import { hashJSON, jsonForHtml } from '../core/lib.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import { chatChronology, PLATFORMS } from '../model/connection-graph.ts';
import type { ConnectionModel, GroupReviewMember } from '../model/connection-types.ts';
import { createFriendshipTagResolver, parentMap, type FriendshipTagRelationship } from '../model/friendship-tag-data.ts';
import { GROUP_TAG_DRAFT_SOURCE, groupTagScope } from '../model/group-tag-drafts.ts';
import { MAX_FRIENDSHIP_TAG_LENGTH } from '../model/sheet-tables.ts';
import { nodeBusinessTag } from './chart-preferences.ts';
import { displayZone, formatDay } from './source-freshness.ts';

export function groupTagData(snapshot: ContactSnapshot, graph: ConnectionModel) {
  const sheet = snapshot.sheet;
  if (!sheet) return null;
  const contactByKey = new Map(snapshot.contacts.map(contact => [contact.sourceKey, contact.id]));
  const groupCounts = new Map<string, number>();
  const people = new Map(graph.nodes.map(node => [node.id, { name: node.label, owner: !!node.isOwner,
    businessTag: nodeBusinessTag(node), businessBasis: node.business ?? null }] as const));
  type Person = NonNullable<ReturnType<typeof people.get>>;
  const chart = new Map<string, Person & { node: string; id: string }>();
  const chats = graph.chats.filter(chat => chat.kind === 'group');
  for (const chat of chats) if (chat.groupReviewKey) groupCounts.set(chat.groupReviewKey, (groupCounts.get(chat.groupReviewKey) ?? 0) + 1);
  const groups = chatChronology(chats.sort((a, b) => a.label.localeCompare(b.label)), displayZone(graph.timeZone))
    .map(({ chat, day }) => {
      const evidence = new Map<string, GroupReviewMember[]>();
      for (const entry of graph.groupReviewMembers?.get(chat.id) ?? []) {
        const rows = evidence.get(entry.nodeId) ?? [];
        rows.push(entry);
        evidence.set(entry.nodeId, rows);
      }
      const members = new Map<string, Person & { id: string | null; contactId?: string; roster: string[];
        chartIds: string[]; nodes: string[] }>();
      for (const node of new Set(chat.members)) {
        const person = people.get(node);
        if (!person) continue;
        const rows = evidence.get(node) ?? [], contactKey = rows[0]?.contactKey;
        const contactId = contactKey !== undefined && rows.every(row => row.contactKey === contactKey) ?
          contactByKey.get(contactKey) : undefined;
        const chartIds = [...new Set(rows.map(row => row.chartKey))].sort();
        const id = contactId !== undefined ? hashJSON(['sheet', contactId]) : chartIds[0] ?? null;
        const key = id ?? node, previous = members.get(key);
        const roster = [...new Set([...(previous?.roster ?? []), ...rows.flatMap(row => row.rosterKeys)])];
        const member = previous && (previous.owner || (!person.owner && previous.businessBasis)) ? previous : person;
        members.set(key, { ...member, id, contactId, roster, nodes: [...(previous?.nodes ?? []), node],
          chartIds: previous ? [...new Set([...previous.chartIds, ...chartIds])] : chartIds });
        // Keep an existing local draft exportable even if this member has since linked to the Sheet.
        if (!person.owner) for (const chartId of chartIds) chart.set(chartId, { ...person, id: chartId, node });
      }
      const known = chat.unlinkedMembers !== null && (chat.membersKnown !== false || chat.unlinkedMembers !== undefined);
      const key = chat.groupReviewKey && groupCounts.get(chat.groupReviewKey) === 1 ? chat.groupReviewKey : null;
      return { id: chat.id, route: key ?? hashJSON([snapshot.inputDigest, chat.id, chat.platform, chat.label, [...members.keys()]]),
        name: chat.label, platform: PLATFORMS[chat.platform],
        latest: day ? formatDay(day) : null,
        count: known ? members.size + (chat.unlinkedMembers ?? 0) : null, key,
        members: [...members.values()].sort((a, b) => a.name.localeCompare(b.name)) };
    });
  return { scope: groupTagScope(sheet.spreadsheetId, sheet.selectedTab, snapshot.dataClass), groups,
    chart: [...chart.values()].map(({ node, id }) => [node, id]),
    chartMembers: [...chart.values()].map(({ node, owner, ...member }) => member) };
}

function groupTagReview(inline: boolean) {
  return `<h3 id="tag-group-title">${inline ? 'Tag group' : ''}</h3>
<p id="tag-group-context" class="muted">${inline ? '0 members can be tagged now. Saved contacts and a group roster are needed.' : ''}</p>
${inline ? `<a class="ui-link" id="tag-group-link" href="sources.html">Review contacts and group data</a>` : '<p id="tag-group-suggestion" hidden></p>'}
<div id="tag-group-picker"${inline ? ' hidden' : ''}>
<label><span class="label">Find or add a tag</span><input class="ui-input" type="search" id="tag-group-find" autocomplete="off" maxlength="${MAX_FRIENDSHIP_TAG_LENGTH}"></label>
<button type="button" id="tag-group-add" class="ui-button tag-button" hidden>Add new tag</button>
<div id="tag-group-choices" class="tag-choices" role="group" aria-label="Tags to add"></div></div>
<p id="tag-group-selection" class="muted" aria-live="polite"></p>
<ul id="tag-group-members" aria-label="Review group members"></ul><p id="tag-group-issue" role="status"></p>
<div class="tag-actions"><button type="button" id="tag-group-apply" class="ui-button ui-primary tag-button primary"${inline ? ' hidden' : ''} disabled>Apply</button>
${inline ? '<button type="button" id="tag-group-undo" class="ui-button tag-button" hidden>Undo</button>' :
    '<button type="button" id="tag-group-cancel" class="ui-button tag-button">Cancel</button>'}</div>`;
}

export function groupTagEditor(available: boolean, sheet: boolean) {
  const fallback = `<h3 id="tag-group-title">Tag group</h3><p class="muted">0 members can be tagged now. ${
    sheet ? 'This group does not have a saved member roster.' : 'A saved Sheet is needed to tag members here.'}</p>
<a class="ui-link" id="tag-group-link" href="sources.html">Review contacts and group data</a>`;
  return `<section id="tag-group-dialog" class="connection-inline-editor" aria-labelledby="tag-group-title" hidden>${
    available ? groupTagReview(true) : fallback}</section>`;
}

export function groupTagPanel(data: ReturnType<typeof groupTagData>): string {
  if (!data) return '';
  return `<details id="tag-groups"><summary class="ui-disclosure">Groups</summary>
<label><span class="label">Find a group</span><input class="ui-input" type="search" id="tag-group-search" autocomplete="off"></label>
<p class="muted">Chart-only tags stay out of the Sheet. Include them in a download with Prepare Sheet changes.</p>
<ul id="tag-group-list" aria-label="Group chats"></ul><p id="tag-group-status" role="status"></p>
<dialog id="tag-group-dialog" aria-labelledby="tag-group-title">${groupTagReview(false)}</dialog>
${groupTagReviewData(data)}</details>`;
}

export function groupTagReviewData(data: ReturnType<typeof groupTagData>) {
  if (!data) return '';
  return `<script id="group-tag-data" type="application/json">${jsonForHtml({ scope: data.scope, groups: data.groups,
    chartMembers: data.chartMembers })}</script>`;
}

export function groupTagChartData(data: ReturnType<typeof groupTagData>, relationships?: FriendshipTagRelationship[] | null) {
  if (!data) return '';
  return `<script id="group-tag-chart-data" type="application/json">${jsonForHtml({ scope: data.scope, chart: data.chart,
    groups: data.groups.map(group => [group.id, group.route]),
    relationships: relationships ?? [] })}</script>`;
}

export const GROUP_TAG_CHART_SOURCE = `
const groupTagChart=(()=>{
const element=document.getElementById('group-tag-chart-data');if(!element)return null;
const MAX_FRIENDSHIP_TAG_LENGTH=${MAX_FRIENDSHIP_TAG_LENGTH};
${GROUP_TAG_DRAFT_SOURCE}
const {scope,groups,chart,relationships}=JSON.parse(element.textContent);
const ids=new Map(),routes=new Map(groups);
for(const [node,id] of chart){const keys=ids.get(node)??[];keys.push(id);ids.set(node,keys);}
const parentMap=${parentMap.toString()},createFriendshipTagResolver=${createFriendshipTagResolver.toString()};
const resolve=createFriendshipTagResolver(relationships,friendshipTagKey);
return {scope,routes,tags(nodeIds){
const state=new Map(readGroupTagDrafts(localStorage.getItem(scope)).chartTags),tags=new Map();
for(const node of nodeIds)for(const id of ids.get(node)??[])for(const tag of state.get(id)??[])tags.set(friendshipTagKey(tag),tag);
return {explicit:[...tags.values()],inherited:resolve([...tags.values()]).inherited};}};
})();`;

export const GROUP_TAG_STYLE = `
#tag-groups summary{width:max-content;min-height:36px}
#tag-group-list,#tag-group-members{list-style:none;padding:0;margin:8px 0}
#tag-group-list{max-height:50vh;overflow:auto}
#tag-group-list li{border-bottom:1px solid #ede7dd;padding:8px}
#tag-group-list button{margin:6px 6px 0 0}
dialog#tag-group-dialog{width:min(640px,96%);max-height:90vh;border:1px solid var(--line);border-radius:var(--radius-panel);background:var(--surface);color:var(--text);padding:18px}
dialog#tag-group-dialog::backdrop{background:#26333288}
#tag-group-dialog h3,#tag-group-dialog p,#tag-group-list li{overflow-wrap:anywhere}
dialog #tag-group-members{max-height:35vh;overflow:auto}
#tag-group-members label{display:flex;gap:8px;align-items:center;padding:6px 0;overflow-wrap:anywhere}
#tag-group-members input{width:auto;min-height:0;accent-color:var(--accent)}
#tag-group-choices{max-height:22vh;overflow:auto}
@media(max-width:899px){
dialog #tag-group-choices{max-height:calc(4 * var(--control) + 3 * var(--space-2))}
dialog #tag-group-members label{min-height:var(--control)}}
`;
