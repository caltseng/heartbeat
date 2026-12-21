import { localDate } from '../core/period.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import type { ConnectionModel } from '../model/connection-types.ts';

export interface ContactDate { day: string; at?: string | null; source: string; nameMatched?: true }
export interface GroupContactDate extends ContactDate { groupName?: string }

export function contactDateLines(direct: ContactDate | undefined, group: GroupContactDate, today: string): string[] {
  const rows = [{ word: 'Last in a group chat', row: group }];
  if (direct) {
    const groupIsNewer = group.day > direct.day ||
      group.day === direct.day && group.at && direct.at && Date.parse(group.at) > Date.parse(direct.at);
    rows.splice(groupIsNewer ? 1 : 0, 0, { word: 'Last one-to-one', row: direct });
  }
  return rows.map(({ word, row }) => {
    const date = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric',
      ...(row.day.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }) }).format(new Date(row.day));
    return `${word} ${date} · ${row.source}${row.groupName ? ` · ${row.groupName}` : ''}${row.nameMatched ? ' · matched by name' : ''}`;
  });
}

export function savedGroupDates(graph: ConnectionModel, asOf: string) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const byContact = new Map<string, (GroupContactDate & { size: number; at: string; snapshot: string | null })[]>();
  for (const chat of graph.chats) {
    if (chat.kind !== 'group' || chat.unresolved) continue;
    const exact = graph.exactGroupActivityByChat?.get(chat.id);
    const activity = exact ?? chat.groupActivity;
    if (!activity) continue;
    const { size, snapshot, members } = activity;
    for (const [identity, at] of members) {
      if (Date.parse(at) > Date.parse(asOf)) continue;
      const node = exact ? null : nodes.get(identity);
      const key = exact ? identity : !node || node.isOwner ? null : node.sheetContactKey ?? graph.groupContactKeys?.get(identity);
      if (!key) continue;
      const day = localDate(at, graph.timeZone ?? 'UTC');
      if (snapshot && day > snapshot) continue;
      const rows = byContact.get(key) ?? [];
      rows.push({ day, at, snapshot, size, source: PLATFORMS[chat.platform],
        ...(graph.namedGroupChats?.has(chat.id) && { groupName: chat.label }),
        ...(node?.nameMatchedChats?.includes(chat.id) && { nameMatched: true as const }) });
      byContact.set(key, rows);
    }
  }
  for (const rows of byContact.values()) rows.sort((a, b) => b.at.localeCompare(a.at) || a.size - b.size);
  return byContact;
}
