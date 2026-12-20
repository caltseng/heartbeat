import { escape } from '../core/lib.ts';
import { localDate } from '../core/period.ts';
import type { Observations } from '../links/messages-observations.ts';
import { observedActivityDay } from '../links/messages-observations.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import type { ConnectionModel, GraphChat, Platform } from '../model/connection-types.ts';
import type { PreviewContact } from '../model/contact-data.ts';
import { isReachOutDay, isReachOutInstant } from './reach-out.ts';
import { formatDay, formatInstant } from './source-freshness.ts';
import { nodeBusinessTag } from './chart-preferences.ts';
import { chartTag } from '../model/decision-keys.ts';

export interface ActivityRow {
  id: string;
  contactKey?: string;
  businessTag?: string;
  name: string;
  day: string;
  at: string | null;
  platform: Platform;
  direct: boolean;
  group?: boolean;
  nameMatched?: true;
}

export const latestActivityOrder = (a: ActivityRow, b: ActivityRow): number =>
  b.day.localeCompare(a.day) || Number(!!b.at) - Number(!!a.at) ||
  (a.at && b.at ? Date.parse(b.at) - Date.parse(a.at) : 0) || Number(!!a.nameMatched) - Number(!!b.nameMatched);

export function activityRows(graph: ConnectionModel, contacts: ReadonlyMap<string, PreviewContact>, zone: string,
  observations: Observations | null): ActivityRow[] {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const buckets = new Map<string, ActivityRow>();
  function record(chat: GraphChat | undefined, value: string | null) {
    if (!chat) return;
    const at = isReachOutInstant(value) ? value : null;
    const day = at ? localDate(at, zone) : isReachOutDay(value) ? value : null;
    const asOf = graph.latestSnapshotDays?.get(chat.id) ?? chat.asOf;
    if (!day || asOf && day > asOf) return;
    const person = chat.kind === 'one-to-one' && !chat.unresolved && !chat.memberDatesUnknown && chat.membersKnown !== false &&
      chat.members.length === 1 ? nodes.get(chat.members[0]) : undefined;
    const contact = person ? contacts.get(chat.id) : undefined;
    const id = contact ? `contact:${contact.sourceKey}` : person ? `peer:${person.id}` : `thread:${chat.id}`;
    const row = { id, contactKey: contact?.sourceKey, businessTag: contact ? chartTag('', contact.sourceKey) :
      person ? nodeBusinessTag(person) : undefined, name: contact?.displayName ?? person?.label ?? chat.label,
      ...(contact && person.sheetContactKey === contact.sourceKey &&
        person.nameMatchedChats?.includes(chat.id) && { nameMatched: true as const }),
      day, at, platform: chat.platform, direct: !!person, ...(chat.kind === 'group' && { group: true }) };
    const key = JSON.stringify([id, chat.platform, day.slice(0, 7)]);
    const prior = buckets.get(key);
    if (!prior || latestActivityOrder(row, prior) < 0) buckets.set(key, row);
  }
  for (const chat of graph.chats) {
    record(chat, chat.latest);
    for (const date of graph.activityDatesByChat?.get(chat.id) ?? []) record(chat, date);
  }
  // Some saved sources contain multiple dated observations per conversation, not just a latest date.
  for (const message of observations?.messages ?? []) {
    record(chats.get(graph.textThreadChats?.get(message.threadUiId) ?? ''), observedActivityDay(message));
  }
  return [...buckets.values()].sort(latestActivityOrder);
}

export function activitySummary(rows: ActivityRow[], zone: string): string {
  const months = new Map<string, Map<Platform, ActivityRow[]>>();
  for (const row of rows) {
    const month = row.day.slice(0, 7), sources = months.get(month) ?? new Map<Platform, ActivityRow[]>();
    const list = sources.get(row.platform) ?? [];
    list.push(row);
    sources.set(row.platform, list);
    months.set(month, sources);
  }
  const monthLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const content = [...months].map(([month, sources], index) => {
    const title = monthLabel.format(new Date(`${month}-01`));
    const cards = [...sources].map(([platform, rows]) => {
      const peers = new Map<string, ActivityRow>();
      for (const row of rows) if (row.direct && !peers.has(row.id)) peers.set(row.id, row);
      const others = new Set(rows.filter(row => !row.direct).map(row => row.id)).size;
      return `<section class="activity-source"><h3>${PLATFORMS[platform]}</h3>
${peers.size ? `<ul>${[...peers.values()].map(row => `<li${row.businessTag ? ` data-person-business="${escape(row.businessTag)}"` : ''}><strong>${escape(row.name)}</strong><small><time datetime="${escape(row.at ?? row.day)}">${escape(row.at ?
        formatInstant(row.at, zone) : formatDay(row.day))}</time>${row.nameMatched ? ' · matched by name' : ''}</small></li>`).join('')}</ul>` : '<p>No dated one-to-one activity saved.</p>'}
${others ? `<p class="muted">${others} other conversation${others === 1 ? '' : 's'} with dated activity (not direct contact)</p>` : ''}</section>`;
    }).join('');
    return index === 0 ? `<h2>${title}</h2><div class="activity-grid">${cards}</div>` :
      `<details class="activity-month"><summary>${title}</summary><div class="activity-grid">${cards}</div></details>`;
  }).join('');
  return `<section class="panel activity-summary" aria-label="Recent activity"><p>Latest saved contact by person, source and month.</p>
<p id="person-business-status" role="status" hidden>Saved business choices could not be read. Person summaries are unavailable.</p>
${content || '<h2>No dated activity found</h2><p>Saved conversations may have missing dates. This does not mean there was no contact.</p>'}</section>`;
}

export const ACTIVITY_SUMMARY_STYLE = `.activity-summary{overflow-wrap:anywhere}.activity-summary>p:first-child{margin-top:0}
.activity-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px}
.activity-source{padding:12px;border:1px solid #e5dfd6;border-radius:12px;min-width:0}.activity-source p{margin:6px 0 0}
.activity-source ul{list-style:none;margin:4px 0;padding:0}.activity-source li{padding:5px 0;border-bottom:1px solid #eee8de}
.activity-month>summary{margin-bottom:8px}`;
