import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ConnectionModel, GraphChat } from '../model/connection-types.ts';
import type { Observations } from '../links/messages-observations.ts';
import { observedActivityDay } from '../links/messages-observations.ts';
import type { GmailSource } from '../sources/gmail-metadata.ts';
import { localDate } from '../core/period.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import { gmailDirectLookup, gmailMailboxKey, memberChatActivity } from '../model/connection-identity.ts';
import type { TagSuggestionGroup } from './tag-suggestions.ts';

interface ActivityBasis { day: string; asOf: string; source: string; group: boolean; nameMatched?: true; exactName?: true }
interface TriageActivity extends ActivityBasis { days: number }
const SHARED_ACTIVITY_LABEL = 'Contacted in a group chat';

type ActivityEvidence = ActivityBasis & { recencyOnly?: true; museContact?: true };

function rankActivity(evidence: ReadonlyMap<string, ActivityEvidence[]>, asOf = ''): Map<string, TriageActivity> {
  for (const rows of evidence.values()) for (const row of rows) if (row.asOf > asOf) asOf = row.asOf;
  if (!asOf) return new Map();
  // Clamp February 29 when looking back one calendar year.
  const year = Number(asOf.slice(0, 4)) - 1, suffix = asOf.slice(4);
  const since = `${year}${suffix === '-02-29' ? '-02-28' : suffix}`;
  const ranked = new Map<string, TriageActivity>();
  for (const [id, rows] of evidence) {
    const eligible = rows.filter(row => row.day <= row.asOf);
    const preferDirect = !eligible.some(row => row.museContact);
    const ordered = eligible.sort((a, b) =>
      (preferDirect ? Number(a.group) - Number(b.group) : 0) || b.day.localeCompare(a.day) ||
      Number(a.group) - Number(b.group) || Number(!!a.nameMatched) - Number(!!b.nameMatched) ||
      b.asOf.localeCompare(a.asOf) || a.source.localeCompare(b.source));
    if (ordered.length) {
      const { recencyOnly, museContact, ...latest } = ordered[0];
      ranked.set(id, { ...latest,
        days: new Set(ordered.filter(row => !row.group && !row.recencyOnly && row.day > since).map(row => row.day)).size });
    }
  }
  return ranked;
}

function linkedContactIds(snapshot: ContactSnapshot, graph: ConnectionModel, whatsapp = false): Map<string, string | undefined> {
  const contactIds = new Map(snapshot.contacts.map(contact => [contact.sourceKey, contact.id]));
  return new Map(graph.nodes.map(node => [node.id, contactIds.get(node.sheetContactKey ??
    (whatsapp ? graph.whatsappContactKeysByNode?.get(node.id) : undefined))]));
}

const SHARED_CHATS_SHOWN = 5;

interface TriageGroups {
  // Named group chats only; unnamed chats are counted in `moreByContact`, never shown as a generic name.
  sharedChats: [name: string, source: string][];
  // Indices into `sharedChats`, newest first, at most SHARED_CHATS_SHOWN per contact.
  byContact: Map<string, number[]>;
  // Group chats shared with the contact beyond those listed in `byContact`.
  moreByContact: Map<string, number>;
  // Platform labels of the chats linked to the contact.
  platformsByContact: Map<string, string[]>;
  suggestionGroups: TagSuggestionGroup[];
}

function triageGroups(snapshot: ContactSnapshot, graph: ConnectionModel): TriageGroups {
  const people = linkedContactIds(snapshot, graph);
  const nameMatches = nameMatchedChats(graph);
  const platformByChat = new Map(graph.chats.map(chat => [chat.id, chat.platform]));
  const sharedChats: TriageGroups['sharedChats'] = [], byContact = new Map<string, number[]>();
  const chatsByContact = new Map<string, Set<string>>(), platformsByContact = new Map<string, Set<string>>();
  const titleIndex = new Map<string, number>(), suggestionGroups: TagSuggestionGroup[] = [];
  for (const node of graph.nodes) {
    const id = people.get(node.id);
    if (id === undefined || !node.platformLabels.length) continue;
    const labels = platformsByContact.get(id) ?? new Set<string>();
    const inferred = nameMatches.get(node.id);
    if (!inferred) for (const label of node.platformLabels) labels.add(label);
    else for (const chat of node.chats) {
      const platform = platformByChat.get(chat);
      if (platform && !inferred.has(chat)) labels.add(PLATFORMS[platform]);
    }
    platformsByContact.set(id, labels);
  }
  const groups = graph.chats.filter(chat => chat.kind === 'group' && !chat.unresolved && chat.members.length)
    .sort((a, b) => (b.latest ?? '').localeCompare(a.latest ?? ''));
  for (const chat of groups) {
    const named = graph.namedGroupChats?.has(chat.id);
    const hint: TriageGroups['sharedChats'][number] = [chat.label.slice(0, 100), PLATFORMS[chat.platform]];
    const key = JSON.stringify(hint);
    const members = new Set(chat.members.flatMap(member => {
      const id = people.get(member);
      return id === undefined || nameMatches.get(member)?.has(chat.id) ? [] : [id];
    }));
    if (members.size) suggestionGroups.push({ name: named ? chat.label : null, members: [...members] });
    for (const id of members) {
      const chats = chatsByContact.get(id) ?? new Set<string>();
      // Same-named chats on one platform list once, so they also count once.
      chats.add(named ? key : chat.id); chatsByContact.set(id, chats);
      const refs = byContact.get(id) ?? [];
      if (!named || refs.length >= SHARED_CHATS_SHOWN) continue;
      let ref = titleIndex.get(key);
      if (ref === undefined) { ref = sharedChats.push(hint) - 1; titleIndex.set(key, ref); }
      if (!refs.includes(ref)) { refs.push(ref); byContact.set(id, refs); }
    }
  }
  const moreByContact = new Map([...chatsByContact].flatMap(([id, chats]) => {
    const more = chats.size - (byContact.get(id)?.length ?? 0);
    return more > 0 ? [[id, more] as const] : [];
  }));
  return { sharedChats, byContact, moreByContact, suggestionGroups,
    platformsByContact: new Map([...platformsByContact].map(([id, labels]) => [id, [...labels].sort()])) };
}

function nameMatchedChats(graph: ConnectionModel) {
  return new Map(graph.nodes.flatMap(node => node.nameMatchedChats?.length ?
    [[node.id, new Set(node.nameMatchedChats)] as const] : []));
}

function triageActivity(snapshot: ContactSnapshot, graph: ConnectionModel, observations: Observations | null, gmail: GmailSource | null,
  { whatsappGraph = graph, buildAt = graph.buildAt }: { whatsappGraph?: ConnectionModel; buildAt?: string } = {}): Map<string, TriageActivity> {
  const people = linkedContactIds(snapshot, graph);
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const nameMatches = nameMatchedChats(graph);
  const whatsappPeople = whatsappGraph.whatsappContactKeysByNode?.size ? linkedContactIds(snapshot, whatsappGraph, true) : people;
  const whatsappNameMatches = whatsappGraph === graph ? nameMatches : nameMatchedChats(whatsappGraph);
  const exactNames = (model: ConnectionModel) => new Map(model.nodes.flatMap(node => node.exactNameMatchedChats?.length ?
    [[node.id, new Set(node.exactNameMatchedChats)] as const] : []));
  const exact = exactNames(graph), whatsappExact = whatsappGraph === graph ? exact : exactNames(whatsappGraph);
  const evidence = new Map<string, ActivityEvidence[]>();
  const buildDay = buildAt ? localDate(buildAt, graph.timeZone ?? 'UTC') : null;
  const buildInstant = buildAt ? Date.parse(buildAt) : Infinity;
  const dayOf = (value: string | null) => value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value :
    value !== null && graph.timeZone && Number.isFinite(Date.parse(value)) ? localDate(value, graph.timeZone) : null;
  function record(chat: GraphChat | undefined, day: string | null, group: boolean, recencyOnly?: true,
    { latest = false, onlyMember }: { latest?: boolean; onlyMember?: string } = {}) {
    if (!chat || chat.unresolved || chat.memberDatesUnknown && !(group && chat.includesMuseTexts) || chat.membersKnown === false ||
      !group && (chat.kind !== 'one-to-one' || chat.members.length !== 1)) return;
    if (chat.platform === 'messages' && (latest && chat.latestMuseAt ? Date.parse(chat.latestMuseAt) > buildInstant :
      buildDay && day > buildDay)) return;
    const whatsapp = chat.platform === 'whatsapp';
    const source = whatsapp ? whatsappGraph : graph;
    const asOf = source.latestSnapshotDays?.get(chat.id) ?? chat.asOf;
    if (!asOf || !day || day > asOf) return;
    const museDate = latest ? chat.museTextDate : undefined;
    const datedMuseText = museDate && (museDate.length === 10 ? !buildDay || museDate <= buildDay :
      Date.parse(museDate) <= buildInstant);
    for (const member of onlyMember ? [onlyMember] : chat.members) {
      // Reconciled groups date each member from the roster that listed them.
      const activity = chat.sharedGroupActivity ? memberChatActivity(chat, member, asOf) : { at: day, snapshot: asOf };
      const memberDay = activity && 'sourceLocalDay' in activity && activity.sourceLocalDay ? activity.at?.slice(0, 10) : dayOf(activity?.at ?? null);
      const memberAsOf = activity?.snapshot;
      if (!memberAsOf || !memberDay || memberDay > memberAsOf) continue;
      const id = (whatsapp ? whatsappPeople : people).get(member);
      if (id === undefined) continue;
      const rows = evidence.get(id) ?? [];
      rows.push({ day: memberDay, asOf: memberAsOf, source: PLATFORMS[chat.platform], group, ...(recencyOnly && { recencyOnly }),
        ...(datedMuseText && { museContact: true as const }),
        ...((whatsapp ? whatsappNameMatches : nameMatches).get(member)?.has(chat.id) && { nameMatched: true as const }),
        ...((whatsapp ? whatsappExact : exact).get(member)?.has(chat.id) && { exactName: true as const }) });
      evidence.set(id, rows);
    }
  }
  for (const message of observations?.messages ?? []) {
    const chat = chats.get(graph.textThreadChats?.get(message.threadUiId) ?? '');
    if (chat?.kind === 'one-to-one') record(chat, observedActivityDay(message), false);
  }
  const mail = graph.gmailDirect;
  if (gmail && mail) {
    const direct = gmailDirectLookup(mail.owner, graph.fieldTrace?.chats, mail.correspondents,
      gmail.observations, gmailMailboxKey(mail.mailboxConflicts));
    for (const row of gmail.observations) {
      if (row.direction !== 'sent' || row.timestamp === null || Date.parse(row.timestamp) > buildInstant) continue;
      const { chat } = direct(row);
      if (chat) record(chats.get(chat), dayOf(row.timestamp), false);
    }
  }
  const ownerSentMail = new Set([...evidence].filter(([, rows]) =>
    rows.some(row => row.source === PLATFORMS.gmail)).map(([id]) => id));
  const activityChats = whatsappGraph === graph ? graph.chats :
    [...graph.chats.filter(chat => chat.platform !== 'whatsapp'), ...whatsappGraph.chats.filter(chat => chat.platform === 'whatsapp')];
  for (const chat of activityChats) {
    if (chat.memberDatesOnly) {
      for (const [member, at] of chat.groupActivity?.members ?? []) record(chat, dayOf(at), true, undefined, { onlyMember: member });
    } else if (chat.kind === 'group' || chat.kind === 'shared-email') record(chat, dayOf(chat.latest), true, undefined, { latest: true });
    else if (chat.kind === 'one-to-one') {
      const member = chat.members[0];
      if (chat.platform === 'gmail') {
        // Keep owner-sent ordering where available, regardless of how the identity linked.
        const id = people.get(member);
        if (snapshot.sheet && id !== undefined && !ownerSentMail.has(id)) record(chat, dayOf(chat.latest), false, true);
        continue;
      }
      if (chat.platform === 'messages') {
        record(chat, dayOf(chat.latest), false,
          (chat.latestFromList || chat.latestFromMuse || nameMatches.get(member)?.has(chat.id)) ? true : undefined, { latest: true });
        continue;
      }
      record(chat, dayOf(chat.latest), false);
      const source = chat.platform === 'whatsapp' ? whatsappGraph : graph;
      for (const day of source.activityDatesByChat?.get(chat.id) ?? []) record(chat, dayOf(day), false);
    }
  }
  const asOf = activityChats.reduce((latest, chat) => chat.asOf && chat.asOf > latest ? chat.asOf : latest, '');
  return rankActivity(evidence, asOf);
}

type SharedActivity = Pick<ActivityBasis, 'day' | 'source' | 'nameMatched'>;

function prefersSharedActivity(candidate: SharedActivity, current?: SharedActivity): boolean {
  return !current || candidate.day > current.day ||
    candidate.day === current.day && (!candidate.nameMatched || !!current.nameMatched);
}

// Roster names can link shared group activity in Reach out, never a member's own dates or counts.
function messagesRosterActivity(graph: ConnectionModel): Map<string, SharedActivity> {
  const activity = new Map<string, SharedActivity>();
  if (!graph.messagesRoster?.size) return activity;
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const people = new Map(graph.nodes.map(node => [node.id, node]));
  const nameMatches = nameMatchedChats(graph);
  for (const { nodeId, chatId } of graph.messagesRoster.values()) {
    const node = people.get(nodeId), chat = chats.get(chatId), key = node?.sheetContactKey;
    if (!key || node.hidden || node.business || node.isOwner ||
        !chat || chat.unresolved || !chat.latest || !chat.asOf || chat.latest > chat.asOf ||
        chat.latestMuseAt && graph.buildAt && Date.parse(chat.latestMuseAt) > Date.parse(graph.buildAt)) continue;
    const row: SharedActivity = { day: chat.latest, source: PLATFORMS.messages,
      ...(nameMatches.get(nodeId)?.has(chatId) && { nameMatched: true as const }) };
    if (prefersSharedActivity(row, activity.get(key))) activity.set(key, row);
  }
  return activity;
}

export { rankActivity, triageActivity, triageGroups, messagesRosterActivity, prefersSharedActivity, SHARED_ACTIVITY_LABEL };
export type { ActivityBasis, TriageActivity, TriageGroups };
