import { chartTag, legacyReachId } from '../model/decision-keys.ts';
import { sheetBusinessChoices, type SheetBusinessChoices } from './chart-preferences.ts';
import { hashJSON, object, requireValue } from '../core/lib.ts';
import { comparableName, contactLookup, emailKey, mailboxKey, normalized, phoneResolver } from '../core/identity.ts';
import { localDate } from '../core/period.ts';
import type { ContactSnapshot, PreviewContact } from '../model/contact-data.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import type { ConnectionModel, GraphNode, SelfLinks } from '../model/connection-types.ts';
import { messageLineage, observedActivityDay } from '../links/messages-observations.ts';
import type { Observations } from '../links/messages-observations.ts';
import { contactDateLines, savedGroupDates, type GroupContactDate } from './contact-dates.ts';
import { trackingMemberKeys, trackingScope, trackingUpgrades } from './tracking-choice.ts';

const formatReachOutDate = contactDateLines;

interface ReachOutFilter { tag: string; hidden?: boolean; business?: GraphNode['business'] | null }
interface ReachOutObservation {
  day: string;
  at?: string;
  utcFallback?: true;
  sourceLocalDay?: true;
  snapshot: string | null;
  platform: string;
  nameMatched?: true;
  coverage?: 'partial' | 'unknown';
}
export type ReachOutGroup = GroupContactDate & { size: number | null; at: string | null; snapshot: string | null };
interface ReachOutMember {
  id: string;
  exclusionId?: string;
  legacyPersonId?: string;
  connectionId?: string;
  connectionActions?: true;
  trackingKeys?: string[];
  name: string;
  photo?: string;
  methods: { label: string; href: string; mailbox?: string; saved?: { value: string; label?: string }[] }[];
  tags: string[];
  filters: ReachOutFilter[];
  businessTag?: string;
  direct: ReachOutObservation[];
  group?: ReachOutGroup[];
  samples?: string[][];
  desiredMonths?: number | null;
}
interface ReachOutCandidate {
  id: string; label?: string | null; members: ReachOutMember[];
  household?: { id: string; membership: string[]; methods: ReachOutMember['methods'] };
}
interface ReachOutData {
  namespace: string; timeZone: string | null; candidates: ReachOutCandidate[]; storeBacked?: boolean;
  recordScope?: string; savedDecisions?: ReachOutDecisions; trackingScope?: string; trackingUpgrades?: Record<string, string>;
}
interface ReachOutDisplay {
  directActivity?: Record<string, { day: string; at: string | null; platform: string; utcFallback?: true; nameMatched?: true; sourceLocalDay?: true }>;
  sharedActivity?: Record<string, { day: string; source: string; nameMatched?: true }>;
  unavailableSources?: string[];
}
interface ReachOutDecision { kind: 'snoozed' | 'reached-out'; on: string; until: string }
type ReachOutDecisions = Record<string, ReachOutDecision>;
interface ChartExclusions { hide?: string[]; show?: string[]; business?: string[]; person?: string[]; activeBusinessTags?: ReadonlySet<string> }
interface ReachOutRow {
  id: string; label: string; members: ReachOutMember[]; category: 'regular' | 'reconnect' | 'directory';
  reason: string; evidence: string;
  longLost?: boolean;
  review?: Record<string, string>;
  household?: ReachOutCandidate['household'];
}

function contactMethods(addresses: (PreviewContact['addresses'][number] & { label?: string })[]): ReachOutMember['methods'] {
  const methods = new Map<string, ReachOutMember['methods'][number]>();
  for (const address of addresses) {
    const value = normalized(address.type, address.value);
    if (value === null) continue;
    const links: ReachOutMember['methods'] = address.type === 'email' ?
      [{ label: 'Email', href: `mailto:${encodeURIComponent(value).replace(/%40/g, '@')}`, mailbox: mailboxKey(value) }] :
      [{ label: 'Text', href: `sms:${value}` }, { label: 'Call', href: `tel:${value}` }];
    for (const link of links) {
      const saved = methods.get(link.href)?.saved ?? [];
      const label = address.label || undefined;
      if (link.label !== 'Text' && !saved.some(entry => entry.value === address.value && entry.label === label))
        saved.push({ value: address.value, ...(label && { label }) });
      methods.set(link.href, { ...link, saved });
    }
  }
  return [...methods.values()];
}

function indexDirectContacts(snapshot: ContactSnapshot, graph: ConnectionModel, observations: Observations | null,
  whatsappGraph = graph) {
  const contactFor = contactLookup(snapshot.contacts, snapshot.sheet ? mailboxKey : emailKey);
  const phones = phoneResolver(snapshot.contacts);
  const byKey = new Map(snapshot.contacts.map(contact => [contact.sourceKey, contact]));
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const contactsByChat = new Map<string, PreviewContact>(), nodesByContact = new Map<string, GraphNode[]>(), ambiguous = new Set<string>();
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const bind = (chatId: string | undefined, contact: PreviewContact | null | undefined,
    bindings = contactsByChat, linkedNodes = nodesByContact) => {
    const chat = chats.get(chatId);
    if (!contact || !chat || ambiguous.has(chatId) || chat.kind !== 'one-to-one' || chat.unresolved ||
      chat.memberDatesUnknown || chat.membersKnown === false || chat.members.length !== 1) return;
    const previous = bindings.get(chatId);
    if (previous && previous !== contact) { bindings.delete(chatId); ambiguous.add(chatId); return; }
    bindings.set(chatId, contact);
    const node = nodes.get(chat.members[0]);
    if (node) linkedNodes.set(contact.sourceKey, [...new Set([...(linkedNodes.get(contact.sourceKey) ?? []), node])]);
  };
  for (const node of graph.nodes) {
    const contact = byKey.get(node.sheetContactKey ?? '');
    const inferred = new Set(node.nameMatchedChats);
    if (contact) for (const chat of node.chats) {
      const exact = inferred.has(chat) ? byKey.get(graph.exactContactKeysByChat?.get(chat)) : undefined;
      bind(chat, exact ?? contact);
    }
    // Group-only nodes can still carry explicit hide/business decisions, but never direct evidence.
    if (contact) nodesByContact.set(contact.sourceKey, [...new Set([...(nodesByContact.get(contact.sourceKey) ?? []), node])]);
  }
  for (const [address, chat] of graph.gmailDirect?.chats ?? []) {
    if (!snapshot.sheet || nodes.get(chats.get(chat)?.members[0])?.sheetContactKey) bind(chat, contactFor('email', address));
  }
  for (const thread of observations?.threads ?? []) {
    if (thread.kind !== 'direct' || !thread.participants || thread.participants.some(person => person.isSelf === null)) continue;
    const peers = thread.participants.filter(person => person.isSelf !== true);
    if (peers.length === 1) bind(graph.textThreadChats?.get(thread.threadUiId), byKey.get(phones(peers[0].phones)?.sourceKey ?? ''));
  }
  for (const [id, key] of graph.exactContactKeysByChat ?? [])
    if (chats.get(id)?.includesMuseTexts) bind(id, byKey.get(key));
  for (const chat of whatsappGraph.chats) if (chat.platform === 'whatsapp' && chat.members.length === 1) {
    const key = whatsappGraph.exactContactKeysByChat?.get(chat.id) ??
      whatsappGraph.whatsappContactKeysByNode?.get(chat.members[0]);
    bind(chat.id, byKey.get(key));
  }
  const activityContactsByChat = new Map(contactsByChat), activityNodesByContact = new Map(nodesByContact);
  for (const [id, key] of graph.exactContactKeysByChat ?? [])
    bind(id, byKey.get(key), activityContactsByChat, activityNodesByContact);
  for (const node of graph.nodes) {
    if (!node.chats.some(id => chats.get(id)?.platform === 'whatsapp')) continue;
    const key = graph.whatsappContactKeysByNode?.get(node.id) ?? graph.groupContactKeys?.get(node.id);
    if (byKey.has(key)) activityNodesByContact.set(key, [...new Set([...(activityNodesByContact.get(key) ?? []), node])]);
  }
  return { chats, contactsByChat, nodesByContact, phones, activityContactsByChat, activityNodesByContact };
}

function prepareReachOut({ snapshot, graph, observations, selfLinks = null, reachOutRecord, directIndex, chartIndex, buildAt,
  groupDates = savedGroupDates(graph, snapshot.importedAt),
  business = sheetBusinessChoices(snapshot, graph, selfLinks) }: {
  snapshot: ContactSnapshot; graph: ConnectionModel; observations: Observations | null; selfLinks?: SelfLinks | null;
  reachOutRecord?: { value: unknown }; directIndex?: ReturnType<typeof indexDirectContacts>;
  chartIndex?: ReturnType<typeof indexDirectContacts>;
  buildAt?: string;
  groupDates?: ReturnType<typeof savedGroupDates>;
  business?: SheetBusinessChoices;
}): ReachOutData {
  const activity = directIndex ?? indexDirectContacts(snapshot, graph, observations);
  const buildInstant = buildAt ? Date.parse(buildAt) : Infinity;
  const buildDay = buildAt ? localDate(buildAt, graph.timeZone ?? 'UTC') : null;
  const { chats, contactsByChat, phones } = activity;
  // Navigation and panel actions address rendered chart nodes, which may differ in a legacy directory.
  const { chats: chartChats, nodesByContact, activityContactsByChat, activityNodesByContact } = chartIndex ?? activity;
  const nameMatchedContacts = new Map(graph.nodes.flatMap(node =>
    (node.nameMatchedChats ?? []).map(chatId =>
      [chatId, node.sheetContactKey ?? (chartChats.get(chatId)?.platform === 'whatsapp' ?
        graph.whatsappContactKeysByNode?.get(node.id) : undefined)] as const)));
  const samples = new Map<string, Map<string, Set<string>>>(), lineageOf = observations ? messageLineage(observations) : null;
  for (const message of observations?.messages ?? []) {
    const chatId = graph.textThreadChats?.get(message.threadUiId), contact = contactsByChat.get(chatId);
    const day = observedActivityDay(message);
    if (!contact || day === null) continue;
    const lineages = samples.get(contact.sourceKey) ?? new Map<string, Set<string>>();
    const lineage = lineageOf(message.threadUiId), days = lineages.get(lineage) ?? new Set<string>();
    days.add(day); lineages.set(lineage, days); samples.set(contact.sourceKey, lineages);
  }
  const contactEmailKey = snapshot.sheet ? mailboxKey : emailKey;
  const ownerAddresses = new Set([...(selfLinks?.ownerAddresses ?? []), ...(graph.gmailDirect?.owner ?? [])].map(contactEmailKey).filter(Boolean));
  const ownerContacts = new Set((observations?.threads ?? []).flatMap(thread =>
    (thread.participants ?? []).filter(person => person.isSelf === true)
      .map(person => phones(person.phones)?.sourceKey).filter(Boolean)));
  const groups = new Map<string, ReachOutCandidate>();
  for (const contact of snapshot.contacts) {
    const name = comparableName(contact.displayName);
    if (!contact.displayName || ownerContacts.has(contact.sourceKey) || graph.ownerContactKeys?.has(contact.sourceKey) || name === selfLinks?.ownerName ||
      contact.addresses.some(address => address.type === 'email' && ownerAddresses.has(contactEmailKey(address.value)))) continue;
    const nodes = nodesByContact.get(contact.sourceKey) ?? [];
    const connection = nodes.length === 1 && nodes[0];
    const activityNodes = activityNodesByContact.get(contact.sourceKey) ?? [];
    const panelConnection = connection && connection.sheetContactKey === contact.sourceKey ? connection :
      activityNodes.length === 1 && activityNodes[0];
    // Group history adds neither positive nor competing evidence for a saved person's contact methods.
    const panelChats = panelConnection ? panelConnection.chats.filter(chatId => chartChats.get(chatId)?.kind !== 'group') : [];
    const photo = graph.contactPhotos?.get(contact.sourceKey) ?? null;
    const memberships = contact.sheet?.householdIds;
    const householdId = memberships?.length === 1 ? memberships[0] : contact.sheet?.householdId ?? null;
    const id = legacyReachId(snapshot.namespace, snapshot.sheet?.selectedTab ?? null,
      householdId === null ? 'person' : 'household', householdId ?? contact.sourceKey);
    const household = householdId === null ? null : snapshot.sheet?.households[householdId];
    const candidate = groups.get(id) ?? { id, label: household?.label ?? null, members: [] };
    const filter = (label: string, editKey: string | undefined, hidden: boolean, business: ReachOutFilter['business']) =>
      ({ tag: chartTag(label, editKey), hidden, business });
    const rule = !(selfLinks?.personNames ?? []).includes(name) && (selfLinks?.businessNames ?? []).includes(name) ? 'rule' : null;
    const choice = business.get(contact.id);
    const filters = [filter(contact.displayName, contact.sheet ? contact.sourceKey : undefined,
      (selfLinks?.hiddenNames ?? []).includes(name),
      choice ? choice.basis : rule),
    ...nodes.map(node => filter(node.editLabel ?? node.label, node.editKey, !!node.hidden,
      choice && node.editKey === contact.sourceKey ? choice.basis : node.business ?? null))];
    // Directory decisions need an exact identity even if a legacy chart name is missing or ambiguous.
    const businessTag = chartTag('', contact.sourceKey);
    if (!contact.sheet) filters.push({ tag: businessTag, hidden: false, business: choice?.basis ?? null });
    const direct = [...contactsByChat].filter(([, row]) => row === contact).flatMap<ReachOutObservation>(([chatId]) => {
      const chat = chats.get(chatId);
      const dayOnly = isReachOutDay(chat.latest);
      const day = dayOnly ? chat.latest :
        isReachOutInstant(chat.latest) ? localDate(chat.latest, graph.timeZone ?? 'UTC') : null;
      const nativeDays = chat.platform === 'whatsapp' ? graph.activityDatesByChat?.get(chatId) :
        chat.platform === 'instagram' || chat.platform === 'messenger' || chat.platform === 'groupme' ?
        (graph.timeZone ? graph.activityDatesByChat : graph.nativeUtcDaysByChat)?.get(chatId) : undefined;
      const snapshot = nativeDays?.size ? graph.latestSnapshotDays?.get(chatId) ?? chat.asOf : chat.asOf;
      const platform = PLATFORMS[chat.platform];
      const attribution = nameMatchedContacts.get(chatId) === contact.sourceKey ? { nameMatched: true as const } : {};
      const museAt = chat.latestMuseAt;
      const latest: ReachOutObservation[] = day !== null && (museAt ? Date.parse(museAt) <= buildInstant :
        (!buildDay || day <= buildDay) && (dayOnly || Date.parse(chat.latest) <= buildInstant)) ?
        [{ day, ...(museAt ? { at: museAt, sourceLocalDay: true } :
          dayOnly ? {} : { at: chat.latest, ...(!graph.timeZone && { utcFallback: true as const }) }),
          snapshot, platform, ...attribution }] : [];
      const fallback = graph.contactFallbackDays?.get(chatId);
      if (graph.timeZone && nativeDays?.size) {
        const lineages = samples.get(contact.sourceKey) ?? new Map<string, Set<string>>();
        lineages.set(chatId, new Set(nativeDays));
        samples.set(contact.sourceKey, lineages);
      }
      const historyDays = nativeDays ?? (fallback ? [fallback] : []);
      return [...latest, ...[...historyDays].filter(date => !latest.length || date !== day)
        .map(day => ({ day, snapshot, platform, ...attribution, ...(!graph.timeZone && chat.platform !== 'whatsapp' && { utcFallback: true as const }) }))];
    });
    const trackingKeys = [...new Set([...nodes, ...activityNodes].flatMap(node => {
      const facts = graph.linkEvidence?.get(node.id);
      return facts ? trackingMemberKeys(facts.members, graph.linkCaptureKeys, facts.trackingAccounts, graph.linkRosterRefs) : [];
    }))];
    candidate.members.push({ id: contact.sourceKey, name: contact.displayName, methods: contactMethods(contact.addresses),
      ...(trackingKeys.length && { trackingKeys }),
      exclusionId: contact.sheet ? contact.id : contact.personId,
      ...(panelConnection && (panelConnection.sheetContactKey === contact.sourceKey ||
        !panelConnection.sheetContactKey && panelChats.length > 0 &&
          panelChats.every(chatId => activityContactsByChat.get(chatId) === contact)) && {
        connectionId: panelConnection.id,
        ...(!panelConnection.inferredSheetLink && { connectionActions: true as const })
      }),
      ...(photo && { photo }),
      ...(householdId !== null && { legacyPersonId: legacyReachId(snapshot.namespace, snapshot.sheet?.selectedTab ?? null,
        'person', contact.sourceKey) }),
      tags: contact.sheet?.friendshipTags ?? [], filters, businessTag,
      direct: direct.filter(row => (row.sourceLocalDay || !buildDay || row.day <= buildDay) &&
        (!row.at || Date.parse(row.at) <= buildInstant)),
      group: groupDates.get(contact.sourceKey),
      samples: [...(samples.get(contact.sourceKey)?.values() ?? [])].map(days => [...days].sort()) });
    groups.set(id, candidate);
  }
  const recordScope = hashJSON(['heartbeat-reach-out-record-v1', snapshot.dataClass, snapshot.namespace,
    snapshot.sheet?.selectedTab ?? null]);
  return { namespace: `heartbeat.reachOut.v1:${snapshot.dataClass}:`, timeZone: graph.timeZone ?? null, recordScope, trackingScope: trackingScope(snapshot),
    trackingUpgrades: trackingUpgrades(graph),
    ...(reachOutRecord && { savedDecisions: readReachOutRecord(reachOutRecord.value, recordScope) }),
    candidates: [...groups.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}

function readReachOutRecord(input: unknown, scope: string): ReachOutDecisions {
  object(input, ['schemaVersion', 'scope', 'decisions'], 'Reach-out record');
  requireValue(input.schemaVersion === 1 && input.scope === scope && input.decisions &&
    typeof input.decisions === 'object' && !Array.isArray(input.decisions),
  'Reach-out record must match this saved directory.', 'reach_out_record_mismatch');
  const entries = Object.entries(input.decisions);
  requireValue(entries.length <= 10000 && entries.every(([id, value]) => /^[a-f0-9]{64}$/.test(id) && isReachOutDecision(value)),
    'Invalid reach-out record entries.', 'invalid_reach_out_record');
  return Object.fromEntries(entries.filter((entry): entry is [string, ReachOutDecision] => isReachOutDecision(entry[1])));
}

function isReachOutDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function isReachOutInstant(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
    isReachOutDay(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}

function reachOutAge(observed: string | undefined, today: string): string {
  if (!isReachOutDay(observed) || !isReachOutDay(today) || observed > today) return 'Last contact date unknown';
  const days = (Date.parse(today) - Date.parse(observed)) / 86400000;
  if (!days) return 'Last contacted today';
  const anniversary = today.slice(0, 4) + observed.slice(4);
  // A leap-day anniversary falls on February 28 in non-leap years.
  const years = Number(today.slice(0, 4)) - Number(observed.slice(0, 4)) -
    Number(today < (isReachOutDay(anniversary) ? anniversary : today.slice(0, 4) + '-02-28'));
  const [count, unit] = years ? [years, 'year'] : days >= 7 ? [Math.floor(days / 7), 'week'] : [days, 'day'];
  return `Last contacted ${count} ${unit}${count === 1 ? '' : 's'} ago`;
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
  return candidate.members.filter(member => {
    const businessFilters = member.businessTag ? member.filters.filter(filter => filter.tag === member.businessTag) : member.filters;
    const hidden = member.filters.some(filter =>
      exclusions.hide?.includes(filter.tag) || (filter.hidden && !exclusions.show?.includes(filter.tag)));
    return !hidden && !businessFilters.some(filter =>
      exclusions.activeBusinessTags ? exclusions.activeBusinessTags.has(filter.tag) :
        !exclusions.person?.includes(filter.tag) && (exclusions.business?.includes(filter.tag) ||
          filter.business === 'contacts' || filter.business === 'rule' || filter.business === 'automated'));
  });
}

function latestReachOut(member: ReachOutMember, today: string, utcToday?: string, now = Infinity): ReachOutObservation | undefined {
  return member.direct.filter(row => isReachOutDay(row.day) && (!row.at || isReachOutInstant(row.at) && Date.parse(row.at) <= now) &&
    (row.sourceLocalDay || (row.utcFallback ? !!utcToday && row.day <= utcToday : row.day <= today)))
    .sort((a, b) => b.day.localeCompare(a.day) ||
      Number(!!b.at) - Number(!!a.at) || (a.at && b.at ? Date.parse(b.at) - Date.parse(a.at) : 0) ||
      Number(!!a.nameMatched) - Number(!!b.nameMatched))[0];
}

function reachOutActivity(member: ReachOutMember, display: ReachOutDisplay, today: string, utcToday: string | undefined, now: number) {
  const known = latestReachOut(member, today, utcToday, now), recent = display.directActivity?.[member.id];
  const latest = recent && (recent.sourceLocalDay || recent.day <= (recent.utcFallback ? utcToday : today)) &&
    (!recent.at || Date.parse(recent.at) <= now) && (!known || recent.day > known.day ||
      recent.day === known.day && recent.at && (!known.at || Date.parse(recent.at) > Date.parse(known.at))) ? recent : known;
  const activity = display.sharedActivity?.[member.id];
  const shared = !latest && isReachOutDay(activity?.day) && activity.day <= today ? activity : null;
  const group = latestReachOutGroup(member, today, now);
  return { latest, shared, ...(group && { group }) };
}

function latestReachOutGroup(member: ReachOutMember, today: string, now = Infinity): ReachOutGroup | undefined {
  return member.group?.filter(row => isReachOutDay(row.day) && (row.sourceLocalDay || row.day <= today) &&
    (row.at === null || isReachOutInstant(row.at) && Date.parse(row.at) <= now))
    .sort((a, b) => b.day.localeCompare(a.day) || (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0) ||
      (a.size ?? Infinity) - (b.size ?? Infinity))[0];
}

function reachOutRecency(member: ReachOutMember, today: string, viewedAt?: number, utcToday?: string) {
  const direct = latestReachOut(member, today, utcToday, viewedAt);
  const group = latestReachOutGroup(member, today, viewedAt);
  const useGroup = group && (!direct || group.day > direct.day ||
    group.day === direct.day && direct.at && group.at && Date.parse(group.at) > Date.parse(direct.at));
  const latest = useGroup ? { ...group, platform: group.source, group: true as const } : direct && { ...direct, group: false as const };
  if (!latest) return;
  // Keep the actual date for display; smaller groups postpone reminders by up to two weeks.
  const size = useGroup ? group.size ?? Infinity : Infinity;
  const delay = size <= 6 ? 14 : size <= 12 ? 7 : 0;
  const sortAt = Date.parse(latest.day) + delay * 86400000;
  return { latest, sortAt, gap: (Date.parse(today) - sortAt) / 86400000 };
}

function reachOutMethodKey(method: ReachOutMember['methods'][number]): string {
  return method.mailbox ? `mailto:${method.mailbox}` : method.href;
}

function safeReachOutMethods(methods: ReachOutMember['methods'], blocked: ReadonlySet<string>): ReachOutMember['methods'] {
  return blocked.size ? methods.filter(method => !blocked.has(reachOutMethodKey(method))) : methods;
}

function reachOutExclusionId(member: ReachOutMember, storeBacked?: boolean): string | undefined {
  return storeBacked ? member.id : member.exclusionId;
}

function reachOutBlockedMethods(data: ReachOutData, excluded?: ReadonlySet<string>): Set<string> {
  const blockedMethods = new Set<string>();
  if (excluded?.size) for (const { members, household } of data.candidates) {
    for (const member of members) if (excluded.has(reachOutExclusionId(member, data.storeBacked))) {
      for (const method of member.methods) blockedMethods.add(reachOutMethodKey(method));
    }
    if (household?.membership.some(id => excluded.has(id))) {
      for (const method of household.methods) blockedMethods.add(reachOutMethodKey(method));
    }
  }
  return blockedMethods;
}

function reachOutRhythm(member: ReachOutMember, today: string): number | undefined {
  const cutoff = Date.parse(today) - 730 * 86400000;
  return (member.samples ?? []).flatMap(sample => {
    const days = [...new Set(sample)].filter(day => isReachOutDay(day) && day <= today && Date.parse(day) >= cutoff).sort();
    if (days.length < 4 || Date.parse(days.at(-1)) - Date.parse(days[0]) < 21 * 86400000) return [];
    const gaps = days.slice(1).map((day, i) => (Date.parse(day) - Date.parse(days[i])) / 86400000).sort((a, b) => a - b);
    const median = (gaps[Math.floor((gaps.length - 1) / 2)] + gaps[Math.floor(gaps.length / 2)]) / 2;
    return median <= 90 ? [{ median, count: days.length, last: days.at(-1) }] : [];
  }).sort((a, b) => b.count - a.count || b.last.localeCompare(a.last))[0]?.median;
}

function reachOutTie(member: ReachOutMember, household: boolean, today: string, viewedAt?: number, utcToday?: string) {
  const direct = latestReachOut(member, today, utcToday, viewedAt);
  const small = latestReachOutGroup({ ...member, group: member.group?.filter(row => (row.size ?? Infinity) <= 12) }, today, viewedAt);
  return (direct ? 4 : 0) + (small ? (small.size ?? Infinity) <= 6 ? 3 : 2 : 0) +
    (member.tags.length ? 2 : 0) + (household ? 2 : 0);
}

function reachOutReason(median: number): string {
  const weeks = median / 7;
  const useWeeks = Number.isInteger(weeks);
  const count = useWeeks ? weeks : Math.round(median);
  const unit = useWeeks ? 'week' : 'day';
  return `Usually every ${count === 1 ? unit : `${count} ${unit}s`}`;
}

// `today` is injected in the selected zone. These are review prompts, never a claim of covered inactivity.
function reachOutQueue(data: ReachOutData, decisions: ReachOutDecisions, today: string,
  exclusions: ChartExclusions = {}, options: number | {
    paused?: ReadonlySet<string>; excluded?: ReadonlySet<string>; limit?: number; viewedAt?: number;
  } = 5): ReachOutRow[] {
  const limit = typeof options === 'number' ? options : options.limit ?? 5;
  const { paused, excluded, viewedAt } = typeof options === 'number' ? {} : options;
  const utcToday = data.timeZone ? undefined : viewedAt === undefined ? today : new Date(viewedAt).toISOString().slice(0, 10);
  const blockedMethods = reachOutBlockedMethods(data, excluded);
  type Ranked = ReachOutRow & { last: number; tie: number; overdue: number; weak: boolean };
  const regular: Ranked[] = [], reconnect: Ranked[] = [];
  const directory: (ReachOutRow & { rank: number })[] = [];
  const week = Math.floor(Date.parse(today) / 604800000);
  const fallback = {
    // UTC-only recency can suppress a suggestion without establishing a local calendar gap.
    recentUtcContact(member: ReachOutMember) {
      if (!utcToday) return false;
      const direct = latestReachOut(member, today, utcToday, viewedAt);
      return !!direct?.utcFallback && Date.parse(utcToday) - Date.parse(direct.day) < 30 * 86400000;
    },
    add(candidate: ReachOutCandidate, members: ReachOutMember[], household?: ReachOutRow['household']) {
      if (!(members.some(member => member.methods.length) || household?.methods.length) || members.some(member => {
        const recent = reachOutRecency(member, today, viewedAt);
        return recent && recent.gap < 30 || fallback.recentUtcContact(member);
      })) return;
      let rank = 2166136261;
      for (const ch of `${candidate.id}:${week}`) rank = Math.imul(rank ^ ch.charCodeAt(0), 16777619);
      rank = Math.imul(rank ^ (rank >>> 16), 2246822507);
      directory.push({ id: candidate.id, members, household, rank: rank >>> 0, category: 'directory',
        label: candidate.label && members.length === candidate.members.length ? candidate.label : members.map(member => member.name).join(' & '),
        reason: 'No recent contact found in saved sources.',
        evidence: 'A saved contact method is available. Newer contact may not be in the saved history.' });
    }
  };
  const candidates = data.candidates.flatMap<ReachOutCandidate>(candidate => {
    if (decisions[candidate.id]?.until > today) return [];
    if (data.storeBacked) return [candidate];
    const visible = visibleReachOutMembers(candidate, exclusions);
    if (!candidate.members.some(member => member.legacyPersonId && (!visible.includes(member) ||
      excluded?.has(member.exclusionId) || paused?.has(member.id) || decisions[member.legacyPersonId]?.until > today))) return [candidate];
    // Keep legacy household decisions intact, but use exact person keys for new actions on the remaining members.
    return visible.flatMap<ReachOutCandidate>(member => member.legacyPersonId && !(decisions[member.legacyPersonId]?.until > today) ?
      [{ id: member.legacyPersonId, label: null, members: [member] }] : []);
  });
  for (const candidate of candidates) {
    const members = visibleReachOutMembers(candidate, exclusions)
      .filter(member => !excluded?.has(reachOutExclusionId(member, data.storeBacked)) && !paused?.has(member.id))
      .map(member => blockedMethods.size ? { ...member, methods: safeReachOutMethods(member.methods, blockedMethods) } : member);
    if (!members.length) continue;
    const evidenceByMember = members.map(member => ({ member, recent: reachOutRecency(member, today, viewedAt),
      recentUtc: fallback.recentUtcContact(member) }));
    const householdGap = !data.storeBacked ? Math.min(...evidenceByMember.map(({ recent, recentUtc }) =>
      recentUtc ? 0 : recent?.gap ?? Infinity)) : Infinity;
    const review = new Map<string, string>();
    const eligible = evidenceByMember.flatMap(({ member, recent, recentUtc }) => {
      const median = reachOutRhythm(member, today);
      const gap = Math.min(recent?.gap ?? Infinity, householdGap);
      const usual = !!recent && median !== undefined && gap >= Math.max(14, median * 2);
      const suggested = !recentUtc && (usual || (recent || Number.isFinite(householdGap) ? gap >= 30 : member.tags.length > 0));
      review.set(member.id, !suggested ? 'Not suggested' : usual ? 'Usual-contact review' : 'Reconnect idea');
      if (!suggested) return [];
      const tie = reachOutTie(member, !!(candidate.household || member.legacyPersonId), today, viewedAt, utcToday);
      const longLost = !!recent && gap >= 365;
      const weak = !!recent?.latest.group && !tie;
      return [{ member, latest: recent?.latest, usual, median, tie, longLost, weak,
        last: recent?.sortAt ?? Infinity, overdue: usual ? gap / median : 0 }];
    }).sort((a, b) => Number(b.usual) - Number(a.usual) || Number(a.weak) - Number(b.weak) ||
      Number(b.longLost) - Number(a.longLost) || b.tie - a.tie || b.overdue - a.overdue ||
      a.last - b.last || a.member.id.localeCompare(b.member.id));
    const best = eligible[0], household = candidate.household;
    const suggestedIds = best && new Set(eligible.filter(row => row.weak === best.weak).map(row => row.member.id));
    const eligibleMembers = data.storeBacked && suggestedIds ? members.filter(member => suggestedIds.has(member.id)) : members;
    const narrowed = household && household.membership.length !== eligibleMembers.length;
    const scopedHousehold = household && { ...household, methods: narrowed ? [] : safeReachOutMethods(household.methods, blockedMethods) };
    if (!best) { fallback.add(candidate, members, scopedHousehold); continue; }
    const label = candidate.label && !narrowed && eligibleMembers.length === candidate.members.length ?
      candidate.label : eligibleMembers.map(member => member.name).join(' & ');
    const latest = eligibleMembers.flatMap(member => {
      const recent = reachOutRecency(member, today, viewedAt, utcToday);
      return recent ? [recent.latest] : [];
    }).sort((a, b) => b.day.localeCompare(a.day) ||
      (a.at && b.at ? Date.parse(b.at) - Date.parse(a.at) : 0))[0];
    const evidence = !latest ? 'No saved contact date' : latest.group === false && latest.utcFallback ? 'Local contact date unknown' :
      formatReachOutDate(latest.group ? null : { ...latest, source: latest.platform }, latest.group ? latest : null, today, true)[0];
    (best.usual ? regular : reconnect).push({ id: candidate.id, label, members: eligibleMembers, household: scopedHousehold,
      category: best.usual ? 'regular' : 'reconnect', longLost: !best.usual && best.longLost, reason: best.usual ?
        reachOutReason(best.median) : latest ? '' : 'Suggested from your tags', evidence, last: best.last, tie: best.tie,
      overdue: best.overdue, weak: best.weak, ...(data.storeBacked && { review: Object.fromEntries(review) }) });
  }
  const order = {
    byTie(a: Ranked, b: Ranked) { return b.tie - a.tie || a.last - b.last || a.id.localeCompare(b.id); }
  };
  regular.sort((a, b) => b.overdue - a.overdue || order.byTie(a, b));
  reconnect.sort((a, b) => Number(b.longLost) - Number(a.longLost) || order.byTie(a, b));
  // Tag-only unknowns rotate weekly by stable ID, not alphabetically or by an invented relationship score.
  const preferred = reconnect.filter(row => !row.weak);
  const available = preferred.length || directory.length ? preferred : reconnect;
  const dated = available.filter(row => Number.isFinite(row.last)), unknown = available.filter(row => !Number.isFinite(row.last));
  const offset = unknown.length ? Math.floor(Date.parse(today) / 604800000) % unknown.length : 0;
  const occasional = [...dated, ...unknown.slice(offset), ...unknown.slice(0, offset)];
  const result: (ReachOutRow & Partial<Ranked>)[] = [];
  for (let index = 0; result.length < limit && (index < regular.length || index < occasional.length); index++) {
    if (regular[index]) result.push(regular[index]);
    if (occasional[index] && result.length < limit) result.push(occasional[index]);
  }
  directory.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  for (const { rank: _rank, ...row } of directory.slice(0, Math.max(0, limit - result.length))) result.push(row);
  return result.map(({ last: _last, tie: _tie, overdue: _overdue, weak: _weak, ...row }) => row);
}

export { indexDirectContacts, prepareReachOut, reachOutQueue, latestReachOut, reachOutActivity, reachOutExclusionId, reachOutMethodKey, safeReachOutMethods, reachOutBlockedMethods, visibleReachOutMembers,
  latestReachOutGroup, reachOutRecency, reachOutRhythm, reachOutTie, reachOutReason,
  isReachOutDay, isReachOutInstant, isReachOutDecision, reachOutAge, snoozeUntil, chartTag };
export { contactMethods };
export type { ReachOutData, ReachOutDisplay, ReachOutCandidate, ReachOutMember, ReachOutDecision, ReachOutDecisions, ChartExclusions };
