import { localDate } from '../core/period.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import { memberChatActivity } from '../model/connection-identity.ts';
import type { ConnectionModel } from '../model/connection-types.ts';

export interface ContactDate { day: string; at?: string | null; source: string; nameMatched?: true }
export interface GroupContactDate extends ContactDate { groupName?: string | null; email?: true }

// One line naming the newest contact in any chat, group or email. Serialized into page scripts, so it stays self-contained.
export function contactDateLines(direct: ContactDate | undefined | null, group: GroupContactDate | undefined | null, today: string): string[] {
  const groupIsNewer = !!group && (!direct || group.day > direct.day ||
    group.day === direct.day && !!group.at && !!direct.at && Date.parse(group.at) > Date.parse(direct.at));
  const row: GroupContactDate | undefined | null = groupIsNewer ? group : direct ?? group;
  if (!row) return [];
  const date = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric',
    ...(row.day.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }) }).format(new Date(row.day));
  const where = !groupIsNewer && direct ? `on ${row.source}` : row.groupName ? `in ${row.groupName}` :
    row.email ? 'in a group email' : `in a ${row.source} group`;
  return [`Contacted ${date} ${where}${row.nameMatched ? ' · matched by name' : ''}`];
}

type SavedGroupDate = GroupContactDate & { size: number; at: string | null; snapshot: string | null };

// Every group chat and group email counts as contact with each member: their own date when the chat records one,
// otherwise the chat's latest date. `finishConnectionModel` rings people by the same rule.
export function savedGroupDates(graph: ConnectionModel, asOf: string) {
  const zone = graph.timeZone ?? 'UTC';
  const asOfDay = localDate(asOf, zone);
  const asOfInstant = Date.parse(asOf);
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const byContact = new Map<string, SavedGroupDate[]>();
  const add = (key: string, row: SavedGroupDate) => {
    const rows = byContact.get(key) ?? [];
    rows.push(row);
    byContact.set(key, rows);
  };
  const contactKey = (identity: string) => {
    const node = nodes.get(identity);
    return { node, key: !node || node.isOwner ? null : node.sheetContactKey ?? graph.groupContactKeys?.get(identity) ?? null };
  };
  for (const chat of graph.chats) {
    if (chat.kind !== 'group' && chat.kind !== 'shared-email' || chat.unresolved) continue;
    const exact = graph.exactGroupActivityByChat?.get(chat.id);
    const activity = exact ?? chat.groupActivity;
    const where = { source: PLATFORMS[chat.platform],
      ...(chat.kind === 'shared-email' ? { email: true as const } : graph.namedGroupChats?.has(chat.id) && { groupName: chat.label }) };
    const dated = new Set<string>();
    for (const [identity, at] of activity?.members ?? []) {
      const { node, key } = exact ? { node: undefined, key: identity } : contactKey(identity);
      if (!key) continue;
      const dayOnly = /^\d{4}-\d\d-\d\d$/.test(at);
      if (!Number.isFinite(Date.parse(at))) continue;
      const day = dayOnly ? at : localDate(at, zone);
      dated.add(key);
      if (day > asOfDay || !dayOnly && Date.parse(at) > asOfInstant) continue;
      add(key, { day, at: dayOnly ? null : at, snapshot: activity.snapshot, size: activity.size, ...where,
        ...(node?.nameMatchedChats?.includes(chat.id) && { nameMatched: true as const }) });
    }
    const shared = chat.sharedGroupActivity;
    if (shared) {
      // A Facebook group shared with a peer source dates each member from the roster that listed them.
      const latestByKey = new Map<string, SavedGroupDate>();
      for (const identity of new Set(chat.members)) {
        const { node, key } = contactKey(identity);
        const member = memberChatActivity(chat, identity);
        if (!key || dated.has(key) || !member?.at || !Number.isFinite(Date.parse(member.at))) continue;
        const dayOnly = /^\d{4}-\d\d-\d\d$/.test(member.at);
        const day = dayOnly ? member.at : localDate(member.at, zone);
        if (day > asOfDay || !dayOnly && Date.parse(member.at) > asOfInstant) continue;
        if (member.at <= (latestByKey.get(key)?.at ?? '')) continue;
        latestByKey.set(key, { day, at: dayOnly ? null : member.at, snapshot: member.snapshot, size: shared.members.length + 1, ...where,
          ...(node?.nameMatchedChats?.includes(chat.id) && { nameMatched: true as const }) });
      }
      for (const [key, row] of latestByKey) add(key, row);
      continue;
    }
    let at = chat.latest;
    if (at !== null && !/^\d{4}-\d\d-\d\d$/.test(at) && Date.parse(at) > asOfInstant) {
      at = graph.contactFallbackDays?.get(chat.id) ?? at;
    }
    if (at === null || !Number.isFinite(Date.parse(at))) continue;
    const dayOnly = /^\d{4}-\d\d-\d\d$/.test(at);
    const day = dayOnly ? at : localDate(at, zone);
    if (day > asOfDay || !dayOnly && Date.parse(at) > asOfInstant) continue;
    const size = activity?.size ?? chat.members.length + (chat.unlinkedMembers ?? 0);
    for (const identity of new Set(chat.members)) {
      const { node, key } = contactKey(identity);
      if (!key || dated.has(key)) continue;
      dated.add(key);
      add(key, { day, at: dayOnly ? null : at, snapshot: chat.asOf, size, ...where,
        ...(node?.nameMatchedChats?.includes(chat.id) && { nameMatched: true as const }) });
    }
  }
  for (const rows of byContact.values()) rows.sort((a, b) => b.day.localeCompare(a.day) ||
    (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0) || a.size - b.size);
  return byContact;
}
