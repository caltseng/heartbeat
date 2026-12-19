import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ConnectionModel, GraphChat } from '../model/connection-types.ts';
import type { Observations } from '../links/messages-observations.ts';
import type { GmailSource } from '../sources/gmail-metadata.ts';
import { localDate } from '../core/period.ts';
import { PLATFORMS } from '../model/connection-graph.ts';

interface ActivityBasis { day: string; asOf: string; source: string; group: boolean }
interface TriageActivity extends ActivityBasis { days: number }
const SHARED_ACTIVITY_LABEL = 'Shared activity (not one-to-one)';

function rankActivity(evidence: ReadonlyMap<string, ActivityBasis[]>, asOf = ''): Map<string, TriageActivity> {
  for (const rows of evidence.values()) for (const row of rows) if (row.asOf > asOf) asOf = row.asOf;
  if (!asOf) return new Map();
  // Clamp February 29 when looking back one calendar year.
  const year = Number(asOf.slice(0, 4)) - 1, suffix = asOf.slice(4);
  const since = `${year}${suffix === '-02-29' ? '-02-28' : suffix}`;
  const ranked = new Map<string, TriageActivity>();
  for (const [id, rows] of evidence) {
    const ordered = rows.filter(row => row.day <= row.asOf).sort((a, b) =>
      Number(a.group) - Number(b.group) || b.day.localeCompare(a.day) ||
      b.asOf.localeCompare(a.asOf) || a.source.localeCompare(b.source));
    const latest = ordered[0];
    if (latest) ranked.set(id, { ...latest,
      days: new Set(ordered.filter(row => !row.group && row.day > since).map(row => row.day)).size });
  }
  return ranked;
}

function triageActivity(snapshot: ContactSnapshot, graph: ConnectionModel,
  observations: Observations | null, gmail: GmailSource | null): Map<string, TriageActivity> {
  const contactIds = new Map(snapshot.contacts.map(contact => [contact.sourceKey, contact.id]));
  const people = new Map(graph.nodes.map(node =>
    [node.id, node.sheetContactKey === undefined ? undefined : contactIds.get(node.sheetContactKey)]));
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const evidence = new Map<string, ActivityBasis[]>();
  const dayOf = (value: string | null) => value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value :
    value !== null && graph.timeZone && Number.isFinite(Date.parse(value)) ? localDate(value, graph.timeZone) : null;
  function record(chat: GraphChat | undefined, day: string | null, group: boolean) {
    if (!chat || chat.memberDatesUnknown) return;
    const asOf = graph.latestSnapshotDays?.get(chat.id) ?? chat.asOf;
    if (!asOf || !day || day > asOf || (!group && chat.members.length !== 1)) return;
    for (const member of chat.members) {
      const id = people.get(member);
      if (id === undefined) continue;
      const rows = evidence.get(id) ?? [];
      rows.push({ day, asOf, source: PLATFORMS[chat.platform], group });
      evidence.set(id, rows);
    }
  }
  for (const chat of graph.chats) {
    if (chat.kind === 'group' || chat.kind === 'shared-email') record(chat, dayOf(chat.latest), true);
    else if (chat.kind === 'one-to-one' && chat.platform !== 'gmail' && chat.platform !== 'messages') {
      record(chat, dayOf(chat.latest), false);
      for (const day of graph.activityDatesByChat?.get(chat.id) ?? []) record(chat, dayOf(day), false);
    }
  }
  for (const message of observations?.messages ?? []) {
    if (message.requestedWindowMembership !== 'inferred-inside') continue;
    const chat = chats.get(graph.textThreadChats?.get(message.threadUiId) ?? '');
    if (chat?.kind === 'one-to-one') record(chat, message.inferredLocalDate, false);
  }
  const mail = graph.gmailDirect;
  if (gmail && mail) for (const row of gmail.observations) {
    if (row.direction !== 'sent' || !row.from || !mail.owner.has(row.from)) continue;
    const others = [...new Set([...row.to, ...row.cc])].filter(address => !mail.owner.has(address));
    if (others.length === 1) record(chats.get(mail.chats.get(others[0]) ?? ''), dayOf(row.timestamp), false);
  }
  const asOf = graph.chats.reduce((latest, chat) => chat.asOf && chat.asOf > latest ? chat.asOf : latest, '');
  return rankActivity(evidence, asOf);
}

export { rankActivity, triageActivity, SHARED_ACTIVITY_LABEL };
export type { ActivityBasis, TriageActivity };
