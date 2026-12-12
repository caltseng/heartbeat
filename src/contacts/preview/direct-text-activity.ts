import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ConnectionModel } from '../model/connection-types.ts';
import { messageLineage } from '../links/messages-observations.ts';
import type { Observations } from '../links/messages-observations.ts';

interface DirectActivity { count: number; separateSources: boolean }

// Observed direct activity per Sheet Contact ID, for ordering triage only: saved Google Messages records in one-to-one
// conversations the graph already linked to exactly one Sheet contact (exact number or owner review). Group chats, shared
// emails, unlinked texts, Muse recency and Gmail rows never count, and nothing is joined by name. Messages deduplicate by
// conversation and message ID within one snapshot lineage; separate lineages (legacy and incremental sources, or separate
// captures with snapshot-local IDs) may overlap, so only the largest single-lineage count is used, as a lower bound. Contacts without a linked direct conversation are
// absent (unknown), not zero. Returns null when no saved Messages observations were provided.
function directTextActivity(snapshot: ContactSnapshot, graph: Pick<ConnectionModel, 'nodes' | 'chats' | 'textThreadChats'>,
  observations: Pick<Observations, 'messages' | 'sourceGroups' | 'threads'> | null): Map<string, DirectActivity> | null {
  if (!observations || !graph.textThreadChats) return null;
  const idOf = new Map(snapshot.contacts.filter(contact => contact.sheet).map(contact => [contact.sourceKey, contact.id]));
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const chatContact = new Map<string, string>();
  for (const chat of graph.chats) {
    if (chat.platform !== 'messages' || chat.kind !== 'one-to-one' || chat.members.length !== 1) continue;
    const key = nodes.get(chat.members[0])?.sheetContactKey, id = key === undefined ? undefined : idOf.get(key);
    if (id !== undefined) chatContact.set(chat.id, id);
  }
  const lineages = new Map<string, Map<string, Set<string>>>();
  for (const id of chatContact.values()) lineages.set(id, new Map());
  const lineageOf = messageLineage(observations);
  for (const message of observations.messages) {
    const chat = graph.textThreadChats.get(message.threadUiId), id = chat === undefined ? undefined : chatContact.get(chat);
    if (id === undefined) continue;
    const lineage = lineageOf(message.threadUiId), byLineage = lineages.get(id);
    if (!byLineage.has(lineage)) byLineage.set(lineage, new Set());
    byLineage.get(lineage).add(JSON.stringify([message.threadUiId, message.messageUiId]));
  }
  return new Map([...lineages].map(([id, byLineage]) => [id, { count: Math.max(0, ...[...byLineage.values()].map(set => set.size)),
    separateSources: byLineage.size > 1 }]));
}

export { directTextActivity };
export type { DirectActivity };
