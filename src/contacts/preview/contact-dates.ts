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
    const rowsByContact = new Map<string, GroupContactDate & { size: number; at: string; snapshot: string | null }>();
    const record = (key: string | null | undefined, at: string, snapshot: string | null, size: number, nameMatched: boolean) => {
      if (!key || Date.parse(at) > Date.parse(asOf)) return;
      const day = localDate(at, graph.timeZone ?? 'UTC');
      if (snapshot && day > snapshot || at <= (rowsByContact.get(key)?.at ?? '')) return;
      rowsByContact.set(key, { day, at, snapshot, size, source: PLATFORMS[chat.platform],
        ...(graph.namedGroupChats?.has(chat.id) && { groupName: chat.label }),
        ...(nameMatched && { nameMatched: true as const }) });
    };
    const keyFor = (node: ConnectionModel['nodes'][number] | undefined) =>
      !node || node.isOwner ? null : node.sheetContactKey ?? graph.groupContactKeys?.get(node.id);
    if (activity) for (const [identity, at] of activity.members) {
      const node = exact ? null : nodes.get(identity);
      record(exact ? identity : keyFor(node), at, activity.snapshot, activity.size, !!node?.nameMatchedChats?.includes(chat.id));
    }
    const shared = chat.sharedGroupActivity;
    if (shared?.at) for (const id of shared.members) {
      const node = nodes.get(id);
      record(keyFor(node), shared.at, shared.snapshot, shared.members.length + 1, !!node?.nameMatchedChats?.includes(chat.id));
    }
    for (const [key, row] of rowsByContact) {
      const rows = byContact.get(key) ?? [];
      rows.push(row);
      byContact.set(key, rows);
    }
  }
  for (const rows of byContact.values()) rows.sort((a, b) => b.at.localeCompare(a.at) || a.size - b.size);
  return byContact;
}
