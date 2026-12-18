import { hash } from '../core/lib.ts';
import { comparableName, contactLookup, emailKey, normalized, phoneResolver } from '../core/identity.ts';
import { localDate } from '../core/period.ts';
import type { ContactSnapshot, PreviewContact } from '../model/contact-data.ts';
import type { ConnectionModel, GraphNode, SelfLinks } from '../model/connection-types.ts';
import { messageLineage } from '../links/messages-observations.ts';
import type { Observations } from '../links/messages-observations.ts';

interface ReachOutFilter { tag: string; hidden: boolean; business: GraphNode['business'] | null }
interface ReachOutMember {
  id: string;
  name: string;
  methods: { label: string; href: string }[];
  tags: string[];
  filters: ReachOutFilter[];
  direct: { day: string; snapshot: string | null; platform: string }[];
  samples: string[][];
}
interface ReachOutCandidate { id: string; label: string | null; members: ReachOutMember[] }
interface ReachOutData { namespace: string; timeZone: string | null; candidates: ReachOutCandidate[] }
interface ReachOutDecision { kind: 'snoozed' | 'reached-out'; on: string; until: string }
type ReachOutDecisions = Record<string, ReachOutDecision>;
interface ChartExclusions { hide?: string[]; show?: string[]; business?: string[]; person?: string[] }
interface ReachOutRow {
  id: string; label: string; members: ReachOutMember[]; category: 'regular' | 'reconnect';
  reason: string; evidence: string;
}

// Matches heartbeat.chartEdits.v1 without changing the existing graph program or its storage format.
function chartTag(label: string, editKey?: string): string {
  const value = editKey ?? (comparableName(label) ?? '');
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of value) {
    const c = ch.codePointAt(0);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (editKey ? 'sheet:' : '') + (b >>> 0).toString(36) + '-' + (a >>> 0).toString(36);
}

function contactMethods(contact: PreviewContact): ReachOutMember['methods'] {
  return contact.addresses.flatMap(address => {
    const value = normalized(address.type, address.value);
    if (value === null) return [];
    return address.type === 'email' ?
      [{ label: 'Email', href: `mailto:${encodeURIComponent(value).replace(/%40/g, '@')}` }] :
      [{ label: 'Text', href: `sms:${value}` }, { label: 'Call', href: `tel:${value}` }];
  }).filter((method, index, methods) => methods.findIndex(other => other.href === method.href) === index);
}

function prepareReachOut({ snapshot, graph, observations, selfLinks = null }: {
  snapshot: ContactSnapshot; graph: ConnectionModel; observations: Observations | null; selfLinks?: SelfLinks | null;
}): ReachOutData {
  const contactFor = contactLookup(snapshot.contacts), phones = phoneResolver(snapshot.contacts, contactFor);
  const byKey = new Map(snapshot.contacts.map(contact => [contact.sourceKey, contact]));
  const contactsByChat = new Map<string, PreviewContact>(), nodesByContact = new Map<string, GraphNode[]>(), ambiguous = new Set<string>();
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const bind = (chatId: string | undefined, contact: PreviewContact | null | undefined) => {
    const chat = chats.get(chatId);
    if (!contact || !chat || ambiguous.has(chatId) || chat.kind !== 'one-to-one' || chat.unresolved || chat.members.length !== 1) return;
    const previous = contactsByChat.get(chatId);
    if (previous && previous !== contact) { contactsByChat.delete(chatId); ambiguous.add(chatId); return; }
    contactsByChat.set(chatId, contact);
    const node = graph.nodes.find(row => row.id === chat.members[0]);
    if (node) nodesByContact.set(contact.sourceKey, [...new Set([...(nodesByContact.get(contact.sourceKey) ?? []), node])]);
  };
  for (const node of graph.nodes) {
    const contact = byKey.get(node.sheetContactKey ?? '');
    if (contact) for (const chat of node.chats) bind(chat, contact);
    // Group-only nodes can still carry explicit hide/business decisions, but never direct evidence.
    if (contact) nodesByContact.set(contact.sourceKey, [...new Set([...(nodesByContact.get(contact.sourceKey) ?? []), node])]);
  }
  for (const [address, chat] of graph.gmailDirect?.chats ?? []) bind(chat, contactFor('email', address));
  for (const thread of observations?.threads ?? []) {
    if (thread.kind !== 'direct' || !thread.participants || thread.participants.some(person => person.isSelf === null)) continue;
    const peers = thread.participants.filter(person => person.isSelf !== true);
    if (peers.length === 1) bind(graph.textThreadChats?.get(thread.threadUiId), byKey.get(phones(peers[0].phones)?.sourceKey ?? ''));
  }
  const samples = new Map<string, Map<string, Set<string>>>(), lineageOf = observations ? messageLineage(observations) : null;
  for (const message of observations?.messages ?? []) {
    const chatId = graph.textThreadChats?.get(message.threadUiId), contact = contactsByChat.get(chatId);
    if (!contact || message.inferredLocalDate === null || message.requestedWindowMembership !== 'inferred-inside') continue;
    const lineages = samples.get(contact.sourceKey) ?? new Map<string, Set<string>>();
    const lineage = lineageOf(message.threadUiId), days = lineages.get(lineage) ?? new Set<string>();
    days.add(message.inferredLocalDate); lineages.set(lineage, days); samples.set(contact.sourceKey, lineages);
  }
  const ownerAddresses = new Set([...(selfLinks?.ownerAddresses ?? []), ...(graph.gmailDirect?.owner ?? [])].map(emailKey).filter(Boolean));
  const ownerContacts = new Set((observations?.threads ?? []).flatMap(thread =>
    (thread.participants ?? []).filter(person => person.isSelf === true)
      .map(person => phones(person.phones)?.sourceKey).filter(Boolean)));
  const groups = new Map<string, ReachOutCandidate>();
  for (const contact of snapshot.contacts) {
    const name = comparableName(contact.displayName);
    if (!name || contact.business || ownerContacts.has(contact.sourceKey) || name === selfLinks?.ownerName ||
      contact.addresses.some(address => address.type === 'email' && ownerAddresses.has(emailKey(address.value)))) continue;
    const nodes = nodesByContact.get(contact.sourceKey) ?? [];
    const key = contact.sheet?.householdId === null || contact.sheet?.householdId === undefined ?
      ['person', contact.sourceKey] : ['household', contact.sheet.householdId];
    const id = hash(JSON.stringify([snapshot.namespace, snapshot.sheet?.selectedTab ?? null, ...key]));
    const household = contact.sheet?.householdId ? snapshot.sheet?.households[contact.sheet.householdId] : null;
    const candidate = groups.get(id) ?? { id, label: household?.label ?? null, members: [] };
    const filter = (label: string, editKey: string | undefined, hidden: boolean, business: ReachOutFilter['business']) =>
      ({ tag: chartTag(label, editKey), hidden, business });
    const filters = [filter(contact.displayName, contact.sheet ? contact.sourceKey : undefined,
      (selfLinks?.hiddenNames ?? []).includes(name),
      !(selfLinks?.personNames ?? []).includes(name) && (selfLinks?.businessNames ?? []).includes(name) ? 'rule' : null),
    ...nodes.map(node => filter(node.editLabel ?? node.label, node.editKey, !!node.hidden, node.business ?? null))];
    const direct = [...contactsByChat].filter(([, row]) => row === contact).flatMap(([chatId]) => {
      const chat = chats.get(chatId);
      const day = chat.latest === null ? null : /^\d{4}-\d\d-\d\d$/.test(chat.latest) ? chat.latest :
        graph.timeZone ? localDate(chat.latest, graph.timeZone) : null;
      return day !== null && (chat.asOf === null || day <= chat.asOf) ?
        [{ day, snapshot: chat.asOf, platform: chat.platform }] : [];
    });
    candidate.members.push({ id: contact.sourceKey, name: contact.displayName, methods: contactMethods(contact),
      tags: contact.sheet?.friendshipTags ?? [], filters, direct,
      samples: [...(samples.get(contact.sourceKey)?.values() ?? [])].map(days => [...days].sort()) });
    groups.set(id, candidate);
  }
  return { namespace: `heartbeat.reachOut.v1:${snapshot.dataClass}:`, timeZone: graph.timeZone ?? null,
    candidates: [...groups.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}

function isReachOutDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function snoozeUntil(today: string, choice: 'week' | 'month' | 'quarter'): string {
  const value = new Date(`${today}T00:00:00Z`);
  if (choice === 'week') value.setUTCDate(value.getUTCDate() + 7);
  else {
    const day = value.getUTCDate();
    value.setUTCDate(1); value.setUTCMonth(value.getUTCMonth() + (choice === 'month' ? 1 : 3));
    const end = new Date(value);
    end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
    value.setUTCDate(Math.min(day, end.getUTCDate()));
  }
  return value.toISOString().slice(0, 10);
}

function isReachOutDecision(value: unknown): value is ReachOutDecision {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Object.keys(row).sort().join(',') === 'kind,on,until' && typeof row.kind === 'string' && ['snoozed', 'reached-out'].includes(row.kind) &&
    isReachOutDay(row.on) && isReachOutDay(row.until) && row.until > row.on;
}

function visibleReachOutMembers(candidate: ReachOutCandidate, exclusions: ChartExclusions): ReachOutMember[] {
  return candidate.members.filter(member => member.filters.every(filter => {
    const hidden = exclusions.hide?.includes(filter.tag) || (filter.hidden && !exclusions.show?.includes(filter.tag));
    const business = filter.business === 'contacts' || exclusions.business?.includes(filter.tag) ||
      (filter.business && !exclusions.person?.includes(filter.tag));
    return !hidden && !business;
  }));
}

// `today` is injected in the selected zone. These are review prompts, never a claim of covered inactivity.
function reachOutQueue(data: ReachOutData, decisions: ReachOutDecisions, today: string,
  exclusions: ChartExclusions = {}, limit = 5): ReachOutRow[] {
  const regular: (ReachOutRow & { last: string })[] = [], reconnect: (ReachOutRow & { last: string })[] = [];
  for (const candidate of data.candidates) {
    if (decisions[candidate.id]?.until > today) continue;
    const members = visibleReachOutMembers(candidate, exclusions);
    if (!members.length) continue;
    const direct = members.flatMap(member => member.direct.map(row => ({ ...row, name: member.name })))
      .filter(row => row.day <= today).sort((a, b) => b.day.localeCompare(a.day));
    const last = direct[0]?.day ?? null, gap = last === null ? null : (Date.parse(today) - Date.parse(last)) / 86400000;
    const samples = members.flatMap(member => member.samples.map(days => ({
      name: member.name, days: days.filter(day => day <= today && (last === null || day <= last))
    }))).filter(sample => sample.days.length >= 4 &&
      (Date.parse(sample.days.at(-1)) - Date.parse(sample.days[0])) / 86400000 >= 21)
      .sort((a, b) => b.days.length - a.days.length || a.name.localeCompare(b.name));
    const sample = samples[0];
    const intervals = sample?.days.slice(1).map((day, index) =>
      (Date.parse(day) - Date.parse(sample.days[index])) / 86400000).sort((a, b) => a - b);
    const median = intervals?.length ?
      (intervals[Math.floor((intervals.length - 1) / 2)] + intervals[Math.floor(intervals.length / 2)]) / 2 : null;
    const usual = median !== null && median <= 30 && gap !== null && gap >= Math.max(14, median * 2);
    const tags = [...new Set(members.flatMap(member => member.tags))];
    if (!usual && (gap !== null ? gap < 30 : !tags.length)) continue;
    const label = candidate.label && members.length === candidate.members.length ? candidate.label : members.map(member => member.name).join(' & ');
    const reason = usual ? `Review a usual contact: ${sample.days.length} dated days of direct texts with ${sample.name}; median observed gap ${median} days.` :
      tags.length ? `A reconnect idea from your saved tags: ${tags.join(', ')}.` : 'A reconnect idea from an older saved one-to-one chat.';
    const evidence = last === null ? 'Direct activity date unknown; not evidence of no contact.' :
      `Latest saved direct with ${direct[0].name}: ${last}${direct[0].snapshot ? ` (snapshot ${direct[0].snapshot})` : ' (snapshot date unknown)'}. Newer activity is unknown.`;
    const row = { id: candidate.id, label, members, category: usual ? 'regular' as const : 'reconnect' as const,
      reason, evidence, last: last ?? '9999-12-31' };
    (usual ? regular : reconnect).push(row);
  }
  for (const rows of [regular, reconnect]) rows.sort((a, b) => a.last.localeCompare(b.last) || a.id.localeCompare(b.id));
  // Tag-only unknowns rotate weekly by stable ID, not alphabetically or by an invented relationship score.
  const dated = reconnect.filter(row => row.last !== '9999-12-31'), unknown = reconnect.filter(row => row.last === '9999-12-31');
  const offset = unknown.length ? Math.floor(Date.parse(today) / 604800000) % unknown.length : 0;
  const occasional = [...dated, ...unknown.slice(offset), ...unknown.slice(0, offset)];
  const result: ReachOutRow[] = [];
  for (let index = 0; result.length < limit && (index < regular.length || index < occasional.length); index++) {
    if (regular[index]) result.push(regular[index]);
    if (occasional[index] && result.length < limit) result.push(occasional[index]);
  }
  return result;
}

export { prepareReachOut, reachOutQueue, visibleReachOutMembers, isReachOutDay, isReachOutDecision, snoozeUntil, chartTag };
export type { ReachOutData, ReachOutCandidate, ReachOutDecision, ReachOutDecisions, ChartExclusions };
