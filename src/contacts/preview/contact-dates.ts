import { localDate } from '../core/period.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import { memberChatActivity } from '../model/connection-identity.ts';
import type { ConnectionModel } from '../model/connection-types.ts';

export interface ContactDate { day: string; at?: string | null; source: string; nameMatched?: true; exactName?: true; sourceLocalDay?: true }
export interface GroupContactDate extends ContactDate { groupName?: string | null; email?: true }

// One line naming the newest contact in any chat, group or email. Serialized into page scripts, so it stays self-contained.
export function contactDateLines(direct: ContactDate | undefined | null, group: GroupContactDate | undefined | null,
  today: string, plain = false): string[] {
  const groupIsNewer = !!group && (!direct || group.day > direct.day ||
    group.day === direct.day && !!group.at && !!direct.at && Date.parse(group.at) > Date.parse(direct.at));
  const row: GroupContactDate | undefined | null = groupIsNewer ? group : direct ?? group;
  if (!row) return [];
  const date = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short',
    ...((!plain || row.sourceLocalDay || row.day.slice(0, 4) === today.slice(0, 4)) && { day: 'numeric' }),
    ...(row.day.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }) }).format(new Date(row.day));
  const where = !groupIsNewer && direct ? `on ${row.source}` : row.groupName ? `in ${row.groupName}` :
    row.email ? 'in a group email' : `in ${/^[aeiou]/i.test(row.source) ? 'an' : 'a'} ${row.source} group`;
  return [`${plain ? 'Last contacted' : 'Contacted'} ${date} ${where}${!plain && row.nameMatched && !row.exactName ? ' · matched by name' : ''}`];
}

type SavedGroupDate = GroupContactDate & { size: number | null; at: string | null; snapshot: string | null };

// Every group chat and group email counts as contact with each member: their own date when the chat records one,
// otherwise the chat's latest date. `finishConnectionModel` rings people by the same rule.
export function savedGroupDates(graph: ConnectionModel, asOf: string, whatsappGraph = graph) {
  const zone = graph.timeZone ?? 'UTC';
  const asOfDay = localDate(asOf, zone);
  const asOfInstant = Date.parse(asOf);
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const whatsappNodes = whatsappGraph === graph ? nodes : new Map(whatsappGraph.nodes.map(node => [node.id, node]));
  const chats = whatsappGraph === graph ? graph.chats :
    [...graph.chats.filter(chat => chat.platform !== 'whatsapp'), ...whatsappGraph.chats.filter(chat => chat.platform === 'whatsapp')];
  const byContact = new Map<string, SavedGroupDate[]>();
  const add = (key: string, row: SavedGroupDate) => {
    const rows = byContact.get(key) ?? [];
    rows.push(row);
    byContact.set(key, rows);
  };
  const contactKey = (identity: string, whatsapp: boolean) => {
    const node = (whatsapp ? whatsappNodes : nodes).get(identity);
    const source = whatsapp ? whatsappGraph : graph;
    return { node, key: !node || node.isOwner ? null : node.sheetContactKey ??
      (whatsapp ? source.whatsappContactKeysByNode?.get(identity) : undefined) ?? source.groupContactKeys?.get(identity) ?? null };
  };
  for (const chat of chats) {
    if (chat.kind !== 'group' && chat.kind !== 'shared-email' || chat.unresolved) continue;
    const whatsapp = chat.platform === 'whatsapp';
    const source = whatsapp ? whatsappGraph : graph;
    const exact = source.exactGroupActivityByChat?.get(chat.id);
    const activity = exact ?? chat.groupActivity;
    const whatsappSizes = source.whatsappGroupSizes?.get(chat.id);
    const where = { source: PLATFORMS[chat.platform],
      ...(chat.kind === 'shared-email' ? { email: true as const } : source.namedGroupChats?.has(chat.id) && { groupName: chat.label }) };
    const dated = new Set<string>();
    for (const [identity, at] of activity?.members ?? []) {
      const { node, key } = exact ? { node: undefined, key: identity } : contactKey(identity, whatsapp);
      if (!key) continue;
      const dayOnly = /^\d{4}-\d\d-\d\d$/.test(at);
      if (!Number.isFinite(Date.parse(at))) continue;
      const day = dayOnly ? at : localDate(at, zone);
      dated.add(key);
      const museAt = chat.groupMemberMuseAt?.[identity];
      if (museAt ? Date.parse(museAt) > asOfInstant : day > asOfDay || !dayOnly && Date.parse(at) > asOfInstant) continue;
      const size = whatsapp ? whatsappSizes?.get(identity) ?? null : activity.size;
      add(key, { day, at: museAt ?? (dayOnly ? null : at), snapshot: activity.snapshot, size, ...where,
        ...(museAt && { sourceLocalDay: true as const }),
        ...(node?.nameMatchedChats?.includes(chat.id) && { nameMatched: true as const }),
        ...(node?.exactNameMatchedChats?.includes(chat.id) && { exactName: true as const }) });
    }
    if (chat.memberDatesOnly) continue;
    const shared = chat.sharedGroupActivity;
    if (shared) {
      // Reconciled groups date each member from the roster that listed them.
      const latestByKey = new Map<string, SavedGroupDate>();
      for (const identity of new Set(chat.members)) {
        const { node, key } = contactKey(identity, whatsapp);
        const member = memberChatActivity(chat, identity);
        if (!key || dated.has(key) || !member?.at || !Number.isFinite(Date.parse(member.at))) continue;
        const dayOnly = /^\d{4}-\d\d-\d\d$/.test(member.at);
        const day = dayOnly || member.sourceLocalDay ? member.at.slice(0, 10) : localDate(member.at, zone);
        if (!member.sourceLocalDay && day > asOfDay || dayOnly && day > asOfDay ||
          !dayOnly && Date.parse(member.at) > asOfInstant) continue;
        const prior = latestByKey.get(key);
        if (prior && (day < prior.day || day === prior.day && (!prior.at || member.at <= prior.at))) continue;
        latestByKey.set(key, { day, at: dayOnly ? null : member.at, snapshot: member.snapshot,
          size: (shared.archived && member.members ? member.members.length : shared.members.length) + 1, ...where,
          ...(member.sourceLocalDay && !dayOnly && { sourceLocalDay: true as const }),
          ...(node?.nameMatchedChats?.includes(chat.id) && { nameMatched: true as const }),
          ...(node?.exactNameMatchedChats?.includes(chat.id) && { exactName: true as const }) });
      }
      for (const [key, row] of latestByKey) add(key, row);
      continue;
    }
    let at = chat.latest;
    if (at !== null && !/^\d{4}-\d\d-\d\d$/.test(at) && Date.parse(at) > asOfInstant) {
      at = source.contactFallbackDays?.get(chat.id) ?? at;
    }
    if (at === null || !Number.isFinite(Date.parse(at))) continue;
    const dayOnly = /^\d{4}-\d\d-\d\d$/.test(at);
    const day = dayOnly ? at : localDate(at, zone);
    const museAt = chat.latestMuseAt;
    if (museAt ? Date.parse(museAt) > asOfInstant : day > asOfDay || !dayOnly && Date.parse(at) > asOfInstant) continue;
    const size = activity?.size ?? chat.members.length + (chat.unlinkedMembers ?? 0);
    for (const identity of new Set(chat.members)) {
      const { node, key } = contactKey(identity, whatsapp);
      if (!key || dated.has(key)) continue;
      dated.add(key);
      add(key, { day, at: museAt ?? (dayOnly ? null : at), snapshot: chat.asOf, size, ...where,
        ...(museAt && { sourceLocalDay: true as const }),
        ...(node?.nameMatchedChats?.includes(chat.id) && { nameMatched: true as const }),
        ...(node?.exactNameMatchedChats?.includes(chat.id) && { exactName: true as const }) });
    }
  }
  for (const rows of byContact.values()) rows.sort((a, b) => b.day.localeCompare(a.day) ||
    (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0) || (a.size ?? Infinity) - (b.size ?? Infinity));
  return byContact;
}
