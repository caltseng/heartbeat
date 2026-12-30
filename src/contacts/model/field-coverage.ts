import { comparableName, displayNaming, emailKey, normalized } from '../core/identity.ts';
import { decodeJSON, requireValue } from '../core/lib.ts';
import { hasNameMojibake } from '../core/meta-name.ts';
import { explicitMessageDay, listActivityDay, messageCaptureScopeParts, museContactAt, museTextActivityDay, museTextServiceParticipant,
  newestMuseTextDate, observedActivityDay, type Observations } from '../links/messages-observations.ts';
import { localDate } from '../core/period.ts';
import type { GraphRecency } from '../links/native-meta-inputs.ts';
import { nativeProjectionName } from '../protected/run-request.ts';
import { gmailAddressNames, type GmailNames, type GmailSource } from '../sources/gmail-metadata.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE } from '../sources/native-meta-profiles.ts';
import { whatsappChatDate, whatsappMemberDate, type WhatsAppInput } from '../sources/whatsapp-metadata.ts';
import { gmailMailboxKey, gmailPeople, memberChatActivity, messagesGroupPeer, messagesOwner, messagesPersonName, messagesRosterKey, sheetAliasOwner } from './connection-identity.ts';
import { duplicateCoverage } from './duplicate-coverage.ts';
import type { ConnectionModel, GraphChat, GraphNode, SelfLinks } from './connection-types.ts';
import type { ContactSnapshot } from './contact-data.ts';
import { sheetModelAliases, sheetModelContacts } from './preview-sheet.ts';
import { MERGED_INTO_COLUMN, resolveSheetAliases } from './sheet-tables.ts';

// Critical-field coverage gate. Every source reports, from its raw input and again from the chart data, how many people
// have a name, group chats have a group name, chats have a date, chats have participants and people have a photo. A
// critical field that the raw input carries but the projection drops beyond a tiny tolerance fails the build, naming the
// source and field, unless the owner explicitly excluded that source field. Photos are reported, never blocking. A chat or
// person whose shown latest activity is older than the newest date its raw evidence carries also fails the build.
const FIELDS = ['personName', 'groupName', 'chatDate', 'chatParticipants', 'personPhoto'] as const;
type CoverageField = typeof FIELDS[number];
const CRITICAL: readonly CoverageField[] = ['personName', 'groupName', 'chatDate', 'chatParticipants'];
const FIELD_LABELS: Record<CoverageField, string> = { personName: 'person name', groupName: 'group chat name',
  chatDate: 'chat date', chatParticipants: 'chat participants', personPhoto: 'person photo' };
const SOURCES = ['groupme', 'instagram', 'messenger', 'facebook-accounts-center', 'muse-instagram', 'muse-messenger', 'muse-text-messages',
  'google-messages', 'gmail', 'whatsapp', 'sheet'] as const;
type CoverageSource = typeof SOURCES[number];
const SOURCE_LABELS: Record<CoverageSource, string> = { groupme: 'GroupMe', instagram: 'Instagram', messenger: 'Messenger',
  'facebook-accounts-center': 'Messenger via Facebook Accounts Center',
  'muse-instagram': 'Instagram via Muse', 'muse-messenger': 'Messenger via Muse',
  'muse-text-messages': 'Google Messages via Muse', 'google-messages': 'Google Messages',
  gmail: 'Gmail', whatsapp: 'WhatsApp', sheet: 'Selected Sheet' };
// Lost items allowed per critical field: half a percent of the raw items carrying it, rounded down, so small sources allow none.
const TOLERANCE = 0.005;

interface Count { total: number; present: number }
interface FieldCount extends Tally { critical: boolean; status: 'passed' | 'failed' | 'excluded' | 'reported' }
interface SourceFieldCoverage { source: CoverageSource; label: string; card: string; fields: Record<CoverageField, FieldCount> }
interface FieldCoverageReport {
  schemaVersion: 1;
  status: 'passed' | 'failed';
  tolerance: number;
  criticalFields: CoverageField[];
  exclusions: CriticalFieldExclusion[];
  sources: SourceFieldCoverage[];
  duplicates: ReturnType<typeof duplicateCoverage>;
  latestActivity: LatestActivityConsistency;
  nameMojibake: { source: string; participantNames: number; groupNames: number }[];
}
// Chats and people checked against their newest raw evidence; stale ones show an older latest activity than that evidence.
interface LatestActivityConsistency { status: 'passed' | 'failed'; chats: number; people: number;
  staleChats: { source: CoverageSource; count: number }[]; stalePeople: number; datedByListLabel: number }
interface CriticalFieldExclusion { source: CoverageSource; field: CoverageField }

interface FieldCoverageInput {
  snapshot: Pick<ContactSnapshot, 'source' | 'contacts' | 'sheet'> & Partial<Pick<ContactSnapshot, 'importedAt'>>;
  bytes?: Buffer;
  observations: Observations | null;
  whatsapp?: WhatsAppInput | null;
  graphMuse: readonly GraphRecency[];
  museCount: number;
  gmail: GmailSource | null;
  gmailNames: GmailNames | null;
  selfLinks: SelfLinks | null;
  noActivityContactKeys?: ReadonlySet<string>;
  nicknameSuggestions?: number;
}

type Tally = { raw: Count; chart: Count; lost: number; excludedAfterBuild?: number };
const tally = (): Tally => ({ raw: { total: 0, present: 0 }, chart: { total: 0, present: 0 }, lost: 0 });
type Tallies = Record<CoverageField, Tally>;
const tallies = () => Object.fromEntries(FIELDS.map(field => [field, tally()])) as Tallies;
const named = (name: string | null | undefined) => displayNaming(name) === 'named';
const recencyCoverageSource = (source: GraphRecency['source'], viaMuse: boolean): CoverageSource =>
  source === 'text-messages' ? 'muse-text-messages' : viaMuse && source !== 'groupme' ? `muse-${source}` : source;

// One item's journey: whether the raw input carried the field, whether the chart shows it, and whether the chart has the item.
function note(row: Tally, raw: boolean, chart: boolean | 'afterBuild' | null) {
  row.raw.total++;
  if (raw) row.raw.present++;
  if (chart !== null) {
    row.chart.total++;
    if (chart === true) row.chart.present++;
  }
  if (chart === 'afterBuild') row.excludedAfterBuild = (row.excludedAfterBuild ?? 0) + 1;
  else if (raw && !chart) row.lost++;
}

function whatsappCoverage(input: WhatsAppInput, model: ConnectionModel, nodes: Map<string, GraphNode>, chats: Map<string, GraphChat>) {
  const rows = tallies(), trace = model.fieldTrace;
  const cutoff = { day: model.ringDay, instant: Date.parse(model.buildAt) };
  for (const [id, { kind, observations }] of input.chats) {
    const chat = chats.get(trace?.chats.get(`whatsapp|${id}`));
    const datesByMember = new Map(chat?.groupActivity?.members);
    const peers = observations.flatMap((observation, round) => observation.chat.participants.flatMap((person, index) => {
      const slot = `whatsapp|${id}|${round}|${index}`;
      const at = whatsappMemberDate(observation, person, cutoff);
      return trace?.self.has(slot) ? [] : [{ person, node: nodes.get(trace?.nodes.get(slot)), at }];
    }));
    for (const { person, node } of peers) note(rows.personName, named(person.name), node ? node.naming === 'named' : null);
    note(rows.chatParticipants, peers.length > 0, chat ? peers.every(({ node }) => node && chat.members.includes(node.id)) && !!chat.members.length : null);
    const rawAt = whatsappChatDate(observations, { instant: Infinity });
    const chatAt = whatsappChatDate(observations, cutoff);
    note(rows.chatDate, rawAt !== null, chat ? chatAt === null ? rawAt ? 'afterBuild' : false :
      (chat.latestMuseAt ?? chat.latest) === chatAt : null);
    if (kind === 'group') {
      const titled = observations.some(({ batch }) => batch.method === 'muse') ? observations : observations.slice(-1);
      for (const title of new Set(titled.map(({ chat }) => chat.name).filter(Boolean)))
        note(rows.groupName, true, chat ? chat.label === title || chat.otherGroupNames?.includes(title) === true : null);
      const memberDates = new Map<string, string[]>();
      for (const { node, at } of peers) if (at) {
        if (!node) note(rows.chatDate, true, null);
        else {
          const dates = memberDates.get(node.id) ?? [];
          dates.push(at);
          memberDates.set(node.id, dates);
        }
      }
      for (const [node, dates] of memberDates)
        note(rows.chatDate, true, chat ? (chat.groupMemberMuseAt?.[node] ?? datesByMember.get(node)) === newestMuseTextDate(dates) : null);
    }
  }
  return rows;
}

function chatCoverageSource(source: GraphRecency, muse: boolean): CoverageSource {
  if (source.nativeProfile === FACEBOOK_ACCOUNTS_CENTER_PROFILE) return 'facebook-accounts-center';
  return recencyCoverageSource(source.source, muse);
}

function museCoverage(input: FieldCoverageInput, model: ConnectionModel, nodes: Map<string, GraphNode>, chats: Map<string, GraphChat>) {
  const trace = model.fieldTrace;
  const cutoff = { day: model.ringDay, instant: model.buildAt ? Date.parse(model.buildAt) : Infinity };
  type PersonFacts = { name: boolean; photo: boolean; textNameShown: boolean; nodes: Set<string> };
  const bySource = new Map<CoverageSource, { card: string; rows: Tallies }>();
  const entryFor = (id: CoverageSource, card: string) => {
    const entry = bySource.get(id) ?? { card, rows: tallies() };
    bySource.set(id, entry);
    return entry;
  };
  const notePeople = (rows: Tallies, people: Map<string, PersonFacts>) => {
    for (const person of people.values()) {
      const shown = [...person.nodes].map(id => nodes.get(id)).filter(Boolean);
      note(rows.personName, person.name, shown.length ? person.textNameShown || shown.some(node => node.naming === 'named') : null);
      note(rows.personPhoto, person.photo, shown.length ? shown.some(node => !!node.photo) : null);
    }
  };
  // Facebook Accounts Center people are counted once across the sources that carry its threads.
  const facebookPeople = new Map<string, PersonFacts>();
  input.graphMuse.forEach((source, sourceIndex) => {
    const muse = sourceIndex < input.museCount;
    const id = chatCoverageSource(source, muse);
    const text = source.source === 'text-messages';
    const card = source.nativeProfile ? nativeProjectionName(source.nativeProfile).slice(0, -'.json'.length) :
      text ? 'muse-text-messages' : muse ? source.source : `native-meta-${source.source}`;
    const entry = entryFor(id, card);
    const people = id === 'facebook-accounts-center' ? facebookPeople : new Map<string, PersonFacts>();
    source.records.forEach((record, recordIndex) => {
      const ref = `muse|${sourceIndex}|${recordIndex}`;
      const chat = chats.get(trace?.chats.get(ref) ?? '');
      const noteRoster = (participants: typeof record.participants, into: Map<string, PersonFacts>, positions?: number[]) => {
        let others = 0, carried = 0;
        participants.forEach((participant, position) => {
          const slot = `${ref}|${positions?.[position] ?? position}`;
          if (trace?.self.has(slot) || text && !(participant.name || participant.id || participant.phone)) return;
          others++;
          const key = participant.id ? `id|${participant.id}` : slot;
          const person = into.get(key) ?? { name: false, photo: false, textNameShown: false, nodes: new Set<string>() };
          person.name ||= text ? messagesPersonName(participant.name) : named(participant.name);
          person.photo ||= !!participant.id && !positions && !!source.avatarPhotos?.has(participant.id);
          const node = trace?.nodes.get(slot);
          if (node) {
            person.nodes.add(node);
            if (chat?.members.includes(node)) carried++;
            // A reported label can be shown without using it to identify a person.
            person.textNameShown ||= text && messagesPersonName(participant.name) &&
              (chat?.reportedTextNames?.some(([id, name]) => id === node && name === participant.name) === true ||
                museTextServiceParticipant(participant) && nodes.get(node)?.label === participant.name);
          }
          into.set(key, person);
        });
        return { others, carried };
      };
      const facebook = record.facebook;
      if (facebook) {
        const raw = facebook.chat;
        const meta = entryFor('facebook-accounts-center', nativeProjectionName(FACEBOOK_ACCOUNTS_CENTER_PROFILE).slice(0, -'.json'.length));
        const { others, carried } = noteRoster(raw.participants, facebookPeople, facebook.positions);
        note(meta.rows.chatDate, raw.reportedLatestSentAt !== null, chat ? chat.latest !== null : null);
        note(meta.rows.chatParticipants, others > 0, chat ? others > 0 && carried === others : null);
        if (raw.chatType === 'group')
          note(meta.rows.groupName, !!raw.threadTitle?.trim(), chat ? chat.label === raw.threadTitle?.trim() : null);
      }
      if (id === 'facebook-accounts-center' && facebook) return;
      const { others } = noteRoster(record.participants.slice(0, facebook?.prior?.participantCount), people);
      const at = facebook?.prior ? facebook.prior.latest : museContactAt(record);
      const afterBuild = text && at && !museTextActivityDay(at, cutoff);
      note(entry.rows.chatDate, at !== null, chat ? afterBuild ? 'afterBuild' : chat.latest !== null : null);
      note(entry.rows.chatParticipants, others > 0, chat ? hasParticipants(chat) : null);
      const title = record.groupName?.trim();
      if (record.chatType === 'group')
        note(entry.rows.groupName, !!title, chat ? chat.label === title || chat.otherGroupNames?.includes(title) === true : null);
    });
    if (people !== facebookPeople) notePeople(entry.rows, people);
  });
  const facebookEntry = bySource.get('facebook-accounts-center');
  if (facebookEntry) notePeople(facebookEntry.rows, facebookPeople);
  return [...bySource].map(([source, { card, rows }]) => ({ source, card, rows }));
}

const nonEmpty = (value: unknown) => typeof value === 'string' && value.trim() !== '';
// A chart chat shows participants as person nodes or a count of members whose names are not shown.
const hasParticipants = (chat: GraphChat) => chat.members.length > 0 || (chat.unlinkedMembers ?? 0) > 0;
// Saved JSON is untyped; a missing or malformed list reads as empty.
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
// Names the projection may display: phone numbers and email addresses are never shown as a person's name.
const displaySafe = (name: unknown): name is string =>
  typeof name === 'string' && named(name) && !/^[\d\s()+.-]+$/.test(name) && !emailKey(name);
// Placeholder labels the projection gives an unnamed text conversation; they are not a person's name.
const PLACEHOLDER = /^Text conversation \d+$/;

interface RawRosterName { slot: string; name: unknown }
interface RawDetailName extends RawRosterName { signature: string; name: string | null | undefined; isSelf: unknown; phones: string[] }
type DetailSlot = Omit<RawDetailName, 'signature'>;
interface RawThread { scope: string; id: string; dated: boolean; latest: string | null; participants: boolean; groupName: string | null; names: Set<string>;
  groupRoster?: RawRosterName[]; details?: RawDetailName[]; groupSlots?: string[]; recoveredSlots?: string[];
  directNames: Set<string>; directRefused: boolean; signatures: Set<string>; roster: boolean }

const ownerDetail = (owner: ReturnType<typeof messagesOwner>, row: DetailSlot) => owner.slot({ ...row, displayName: row.name });

function recoveredGroupSlots(details: readonly DetailSlot[], owner: ReturnType<typeof messagesOwner>) {
  const slots = details.flatMap(row => {
    if (ownerDetail(owner, row)) return [];
    const contact = owner.resolvePhone(row.phones);
    return contact?.sheet ? [{ row, contact }] : [];
  });
  const counts = new Map<string, number>();
  for (const { contact } of slots) counts.set(contact.sourceKey, (counts.get(contact.sourceKey) ?? 0) + 1);
  return new Set(slots.filter(({ row, contact }) => !messagesGroupPeer(row.isSelf, true) && counts.get(contact.sourceKey) === 1)
    .map(({ row }) => row.slot));
}

function groupNameSlots(roster: readonly RawRosterName[], details: readonly DetailSlot[],
  owner: ReturnType<typeof messagesOwner>, recovered: ReadonlySet<string>, incremental: boolean) {
  const isOwner = (row: DetailSlot) => ownerDetail(owner, row);
  const ownerNames = new Set([owner.name, ...details.filter(isOwner).map(row => comparableName(row.name))]);
  return [
    ...roster.filter(row => messagesPersonName(row.name) && !ownerNames.has(comparableName(row.name))),
    ...details.filter(row => messagesPersonName(row.name) &&
      (messagesGroupPeer(row.isSelf, incremental) || recovered.has(row.slot)) && !isOwner(row))
  ].map(row => row.slot);
}

// A displayed date label's calendar day under the importer's own rules (year-less labels included); malformed input reads as none.
function rawMessageDay(label: unknown, observedAt: unknown, timeZone: string) {
  if (typeof label !== 'string' || !label.trim() || typeof observedAt !== 'string') return null;
  try { return explicitMessageDay(label, observedAt, timeZone)?.day ?? null; } catch { return null; }
}

// Reads saved incremental batches straight from their original bytes, so a drop in validation is also caught. Only
// participants and names the projection may use count: non-owner group names and a direct participant or conversation name when they agree.
function rawIncrementalThreads(observations: Observations, owner: ReturnType<typeof messagesOwner>, latestDay?: string) {
  const threads = new Map<string, RawThread>();
  const safe = (name: unknown): name is string => displaySafe(name) && comparableName(name) !== owner.name;
  const text = (value: unknown) => nonEmpty(value) ? (value as string).trim() : undefined;
  for (const batch of observations.batches ?? []) {
    if (!batch.originalBytes) continue;
    const value = decodeJSON(batch.originalBytes, 'Messages batch');
    if (value?.kind !== 'google-messages-incremental-ui-metadata-batch' || !Array.isArray(value.conversations)) continue;
    const scope = JSON.stringify(['capture', ...messageCaptureScopeParts(value.runId, new Date(value.asOf).toISOString(),
      value.sourceRoute, value.selectedScope ?? null)]);
    for (const conversation of value.conversations) {
      if (conversation?.normalInboxObserved !== true) continue;
      const id = `${scope}|${conversation.threadUiId}`;
      const thread: RawThread = threads.get(id) ?? { scope, id: conversation.threadUiId, dated: false, latest: null, participants: false,
        groupName: null, names: new Set<string>(), directNames: new Set<string>(), directRefused: false, signatures: new Set<string>(), roster: false };
      // Repeated rows for one participant index are one participant with several numbers.
      type RawParticipant = { phones: string[]; name?: string; isSelf: unknown; evidence: string | null };
      const byIndex = new Map<unknown, RawParticipant>();
      for (const row of list(conversation.participantMetadata)) {
        const entry: RawParticipant = byIndex.get(row?.participantIndex) ?? { phones: [], isSelf: row?.isSelf, evidence: text(row?.selfRoleEvidence) ?? null };
        if (nonEmpty(row?.phone)) entry.phones.push(row.phone);
        entry.name ??= text(row?.displayName);
        byIndex.set(row?.participantIndex, entry);
      }
      const rows = [...byIndex.values()];
      const others = rows.filter(row => (conversation.kind === 'group' ? messagesGroupPeer(row.isSelf, true) : row.isSelf !== null) &&
        !owner.slot({ ...row, displayName: row.name }));
      // The merge's own participant signature: normalized numbers, role and role evidence.
      const details: RawDetailName[] = [...byIndex].map(([index, row]) => ({
        slot: `participant:${index}`, name: row.name, isSelf: row.isSelf, phones: row.phones,
        signature: JSON.stringify([row.phones.map(phone => normalized('phone', phone) ?? phone).sort(), row.isSelf, row.evidence]) }));
      if (rows.length) thread.signatures.add(JSON.stringify(details.map(row => row.signature).sort()));
      if (conversation.kind === 'group') {
        thread.groupRoster ??= list(conversation.memberNames).map((name, index) => ({ slot: `member-name:${index}`, name }));
        if (details.length) thread.details = thread.details?.map(row => {
          const candidates = details.filter(next => next.signature === row.signature);
          const slot = candidates.find(next => next.slot === row.slot);
          const names = (slot ? [slot] : candidates).map(next => next.name).filter(Boolean);
          const name = row.name ?? names[0];
          return { ...row, name: row.name === null || names.some(other => comparableName(other) !== comparableName(name)) ? null : name };
        }) ?? details;
      }
      if (conversation.kind === 'direct') {
        const known = rows.filter(row => row.isSelf !== true);
        const participant = rows.length ? (known.length === 1 && known[0].isSelf !== null ? known[0] : null) : undefined;
        const conversationName = text(conversation.conversationName), participantName = participant?.name;
        const label = participant === null ? null : conversationName && participantName &&
          comparableName(conversationName) !== comparableName(participantName) ? null : conversationName ?? participantName;
        if (label === null) thread.directRefused = true;
        else if (label !== undefined) thread.directNames.add(safe(label) ? comparableName(label) : '');
      }
      thread.roster ||= others.some(row => row.phones.length > 0 || row.name !== undefined);
      const days = list(conversation.observations).map(row => {
        const accessible = rawMessageDay(row?.dateAccessibilityLabel, row?.observedAt, value.timeZone);
        const displayed = rawMessageDay(row?.dateLabel, row?.observedAt, value.timeZone);
        return accessible && displayed && accessible !== displayed ? null : accessible ?? displayed;
      });
      // The conversation list's activity label dates the chat too, under the importer's own rules.
      try {
        if (typeof conversation.observedAt === 'string')
          days.push(listActivityDay(conversation.displayedActivityLabel, conversation.observedAt, value.timeZone));
      } catch { /* A malformed observation time carries no date. */ }
      for (const day of days) if (day && (!latestDay || day <= latestDay) && day > (thread.latest ?? '')) thread.latest = day;
      thread.dated ||= days.some(day => day !== null);
      if (conversation.kind === 'group' && nonEmpty(conversation.groupName)) thread.groupName ??= conversation.groupName.trim();
      threads.set(id, thread);
    }
  }
  // Batches that disagree on a conversation's participants leave it without them, and on a direct conversation's name leave
  // it unnamed, as their merge does.
  for (const thread of threads.values()) {
    thread.participants ||= thread.roster && thread.signatures.size <= 1;
    const details = thread.signatures.size <= 1 ? thread.details ?? [] : [];
    if (thread.groupRoster) {
      const recovered = recoveredGroupSlots(details, owner);
      thread.recoveredSlots = [...recovered];
      thread.groupSlots = groupNameSlots(thread.groupRoster, details, owner, recovered, true);
      thread.participants ||= thread.groupSlots.length > 0 || recovered.size > 0;
    }
    const [name] = thread.directNames;
    if (!thread.directRefused && thread.signatures.size <= 1 && thread.directNames.size === 1 && name) thread.names.add(name);
  }
  return threads;
}

function coverageMessagesOwner(input: FieldCoverageInput) {
  const contacts = sheetModelContacts(input.snapshot);
  const mergedOwner = sheetAliasOwner(contacts, sheetModelAliases(input.snapshot, contacts)?.values(), input.selfLinks?.ownerName);
  return messagesOwner(contacts, input.selfLinks, input.observations.threads, undefined, mergedOwner);
}

function messagesCoverage(input: FieldCoverageInput, model: ConnectionModel, nodes: Map<string, GraphNode>, chats: Map<string, GraphChat>) {
  const observations = input.observations, rows = tallies();
  const owner = coverageMessagesOwner(input);
  const chatOf = (thread: string) => chats.get(model.textThreadChats?.get(thread) ?? '');
  const rosterNode = (chat: GraphChat, scope: string | undefined, thread: string, slot: string) => {
    const ref = model.messagesRoster?.get(messagesRosterKey(scope, thread, slot));
    return ref?.chatId === chat.id && chat.members.includes(ref.nodeId) ? nodes.get(ref.nodeId) : undefined;
  };
  const preservesParticipants = (chat: GraphChat, scope: string | undefined, thread: string, recovered: Iterable<string>) =>
    hasParticipants(chat) && [...recovered].every(slot => rosterNode(chat, scope, thread, slot));
  // Names are compared per conversation, so names another conversation shows never cover a drop here. An unlinked direct
  // conversation shows its accepted name as the chat title.
  const noteNames = (raw: ReadonlySet<string>, chat: GraphChat | undefined) => {
    const members = chat ? chat.members.map(id => nodes.get(id))
      .filter(node => node?.naming === 'named' && !PLACEHOLDER.test(node.label)).length : 0;
    const shown = chat && chat.kind !== 'group' && raw.has(comparableName(chat.label)) ? Math.max(members, 1) : members;
    const reached = Math.min(raw.size, shown);
    rows.personName.raw.total += raw.size;
    rows.personName.raw.present += raw.size;
    rows.personName.chart.total += chat ? raw.size : 0;
    rows.personName.chart.present += reached;
    rows.personName.lost += raw.size - reached;
  };
  const noteRoster = (chat: GraphChat | undefined, scope: string | undefined, thread: string, slots: readonly string[]) => {
    const used = new Set<string>();
    for (const slot of slots) {
      const node = chat && rosterNode(chat, scope, thread, slot);
      // Corroborating slots from the two lists may share a person; two slots on one list cannot.
      const member = `${slot.split(':', 1)[0]}:${node?.id}`;
      const shown = node?.naming === 'named' && !PLACEHOLDER.test(node.label) && !used.has(member);
      if (shown) used.add(member);
      note(rows.personName, true, chat ? !!shown : null);
    }
  };
  const declared = observations.threads ?? [];
  const merged = new Map(declared.map(thread => [`${thread.scope}|${thread.sourceThreadUiId ?? thread.threadUiId}`, thread.threadUiId]));
  const covered = new Set<string>();
  for (const raw of rawIncrementalThreads(observations, owner).values()) {
    const thread = merged.get(`${raw.scope}|${raw.id}`);
    if (thread) covered.add(thread);
    const chat = thread === undefined ? undefined : chatOf(thread);
    note(rows.chatDate, raw.dated, chat ? chat.latest !== null : null);
    note(rows.chatParticipants, raw.participants, chat ? preservesParticipants(chat, raw.scope, raw.id, raw.recoveredSlots ?? []) : null);
    if (raw.groupName !== null) note(rows.groupName, true, chat ? chat.label === raw.groupName : null);
    if (raw.groupSlots) noteRoster(chat, raw.scope, raw.id, raw.groupSlots);
    else noteNames(raw.names, chat);
  }
  // Legacy and in-memory saves have no separate original conversation shape; their validated observations are the raw input.
  const byThread = new Map(declared.map(thread => [thread.threadUiId, thread]));
  const groups = new Map((observations.groupThreads ?? []).map(group => [group.threadUiId, group]));
  const legacy = [...new Set([...observations.messages.map(message => message.threadUiId), ...groups.keys(),
    ...declared.map(thread => thread.threadUiId)])].filter(thread => !covered.has(thread));
  for (const thread of legacy) {
    const chat = chatOf(thread), group = groups.get(thread), evidence = byThread.get(thread);
    const details = evidence?.kind === 'group' ? (evidence.participants ?? []).map((row, index) =>
      ({ slot: row.key ?? `participant:${index}`, name: row.displayName, isSelf: row.isSelf, phones: row.phones })) : [];
    const recovered = evidence?.incremental ? recoveredGroupSlots(details, owner) : new Set<string>();
    const slots = group ? groupNameSlots((group.memberNames ?? []).map((name, index) => ({ slot: `member-name:${index}`, name })),
      details, owner, recovered, !!evidence?.incremental) : [];
    const participants = slots.length > 0 || recovered.size > 0 ||
      !!evidence?.participants?.some(row => (group ? messagesGroupPeer(row.isSelf, evidence.incremental) : row.isSelf !== null) &&
        !owner.slot(row) && row.phones.length);
    note(rows.chatDate, observations.messages.some(message => message.threadUiId === thread && message.inferredLocalDate !== null),
      chat ? chat.latest !== null : null);
    note(rows.chatParticipants, participants, chat ? preservesParticipants(chat, evidence?.scope, evidence?.sourceThreadUiId ?? thread, recovered) : null);
    if (group?.groupName?.trim()) note(rows.groupName, true, chat ? chat.label === group.groupName.trim() : null);
    if (group) noteRoster(chat, evidence?.scope, evidence?.sourceThreadUiId ?? thread, slots);
  }
  const shown = model.nodes.filter(node => node.platforms.includes('messages'));
  rows.personPhoto.chart = { total: shown.length, present: shown.filter(node => !!node.photo).length };
  return rows;
}

function gmailCoverage(input: FieldCoverageInput, model: ConnectionModel, nodes: Map<string, GraphNode>, chats: Map<string, GraphChat>) {
  const rows = tallies(), trace = model.fieldTrace;
  const owners = [...(input.selfLinks?.ownerAddresses ?? []), ...(model.gmailDirect?.owner ?? [])];
  const people = gmailPeople(input.gmail, owners, gmailMailboxKey(model.gmailDirect?.mailboxConflicts));
  // The importer's own Google name resolution: saved Contacts names, then the latest human header name. Addresses a saved
  // contact names never take a Google name, so conflicting saved names leave no raw name for the chart to lose.
  const googleNames = gmailAddressNames(input.gmail, input.gmailNames);
  for (const address of people.correspondents) {
    const name = !trace?.savedNamed.has(`gmail|${address}`) && named(googleNames.get(emailKey(address) ?? '')?.name);
    const node = nodes.get(trace?.nodes.get(`gmail|${address}`) ?? '');
    note(rows.personName, name, node ? node.naming === 'named' : null);
    note(rows.personPhoto, false, node ? !!node.photo : null);
  }
  for (const thread of people.threads) {
    const chat = chats.get(trace?.chats.get(`gmail-thread|${thread.key}`) ?? '');
    note(rows.chatDate, !!thread.latest, chat ? chat.latest !== null : null);
    note(rows.chatParticipants, thread.people.length > 0, chat ? hasParticipants(chat) : null);
  }
  return rows;
}

function sheetCoverage(input: FieldCoverageInput, model: ConnectionModel) {
  const rows = tallies(), sheet = input.snapshot.sheet;
  const value = decodeJSON(input.bytes, 'Sheet snapshot');
  const values: unknown[][] = list(value?.tabs).find(tab => tab?.title === sheet.selectedTab)?.values ?? [];
  const headers = Array.isArray(values[0]) ? values[0] : [];
  const column = headers.indexOf('Name'), key = headers.indexOf('Contact ID'), marker = headers.indexOf(MERGED_INTO_COLUMN);
  const data = values.slice(1);
  const aliases = marker < 0 ? new Map<string, string>() : resolveSheetAliases(data.flatMap(row =>
    Array.isArray(row) && typeof row[key] === 'string' ? [[row[key], row[marker]] as const] : []));
  const raw = new Map<string | number, boolean>();
  for (const [index, row] of data.entries()) {
    const id = Array.isArray(row) && typeof row[key] === 'string' ? aliases.get(row[key]) ?? row[key] : index;
    const name = Array.isArray(row) ? row[column] : null;
    raw.set(id, raw.get(id) === true || typeof name === 'string' && named(name));
  }
  rows.personName.raw = { total: raw.size, present: [...raw.values()].filter(Boolean).length };
  const contacts = input.snapshot.contacts;
  // Compare one person per surviving Sheet ID, including name evidence in any alias rows.
  rows.personName.chart = { total: contacts.length,
    present: contacts.filter(contact => named(contact.sheet?.fields?.Name as string) && named(contact.displayName)).length };
  rows.personName.lost = Math.max(0, rows.personName.raw.present - rows.personName.chart.present);
  rows.personPhoto.raw.total = raw.size;
  rows.personPhoto.chart = { total: contacts.length, present: contacts.filter(contact => model.contactPhotos?.has(contact.sourceKey)).length };
  return rows;
}

const DAY = /^\d{4}-\d\d-\d\d$/;
// Calendar day of a shown or raw date: a day stays as is; an instant reads in the chart's time zone and is unknown without one.
const activityDay = (value: string | null | undefined, zone: string | null | undefined) =>
  !value ? null : DAY.test(value) ? value : zone && Number.isFinite(Date.parse(value)) ? localDate(value, zone) : null;
// Whether a shown latest activity is older than raw evidence: two instants compare exactly, anything else by calendar day.
function olderThan(shown: string | null, evidence: string | null | undefined, zone: string | null | undefined): boolean {
  if (!shown || !evidence) return false;
  const instant = (value: string) => !DAY.test(value) && Number.isFinite(Date.parse(value));
  if (instant(shown) && instant(evidence)) return Date.parse(shown) < Date.parse(evidence);
  const shownDay = activityDay(shown, zone), evidenceDay = activityDay(evidence, zone);
  return shownDay !== null && evidenceDay !== null && shownDay < evidenceDay;
}

// Every chat's shown latest activity must be at least the newest date in its raw evidence (Messages observations and list
// labels, Muse and native reports, Gmail threads), and every person's at least the newest date of the chats dated to them.
// A missing date is the chat-date field's concern, not a stale one.
function latestActivityConsistency(input: FieldCoverageInput, model: ConnectionModel, nodes: Map<string, GraphNode>,
  chats: Map<string, GraphChat>): LatestActivityConsistency {
  const zone = model.timeZone ?? null, trace = model.fieldTrace;
  const cutoff = { day: model.ringDay, instant: model.buildAt ? Date.parse(model.buildAt) : Infinity };
  const stale = new Map<CoverageSource, number>();
  let checked = 0;
  const check = (source: CoverageSource, chat: GraphChat | undefined, evidence: string | null | undefined) => {
    if (!chat || !evidence) return;
    checked++;
    if (olderThan(chat.latest, evidence, zone)) stale.set(source, (stale.get(source) ?? 0) + 1);
  };
  const observations = input.observations;
  if (observations) {
    const chatOf = (thread: string) => chats.get(model.textThreadChats?.get(thread) ?? '');
    const merged = new Map((observations.threads ?? []).map(thread =>
      [`${thread.scope}|${thread.sourceThreadUiId ?? thread.threadUiId}`, thread.threadUiId]));
    const covered = new Set<string>(), legacy = new Map<string, string>();
    const owner = coverageMessagesOwner(input);
    for (const raw of rawIncrementalThreads(observations, owner, cutoff.day).values()) {
      const thread = merged.get(`${raw.scope}|${raw.id}`);
      if (thread === undefined) continue;
      covered.add(thread);
      check('google-messages', chatOf(thread), raw.latest);
    }
    for (const message of observations.messages) {
      const day = covered.has(message.threadUiId) ? null : observedActivityDay(message);
      if (day && (!cutoff.day || day <= cutoff.day) && day > (legacy.get(message.threadUiId) ?? '')) legacy.set(message.threadUiId, day);
    }
    for (const [thread, day] of legacy) check('google-messages', chatOf(thread), day);
  }
  const textDates = new Map<GraphChat, string[]>();
  input.graphMuse.forEach((source, sourceIndex) => {
    const id = chatCoverageSource(source, sourceIndex < input.museCount);
    source.records.forEach((record, recordIndex) => {
      const chat = chats.get(trace?.chats.get(`muse|${sourceIndex}|${recordIndex}`) ?? '');
      if (record.facebook) check('facebook-accounts-center', chat, record.facebook.chat.reportedLatestSentAt);
      if (record.facebook && id === 'facebook-accounts-center') return;
      const at = record.facebook?.prior ? record.facebook.prior.latest : museContactAt(record);
      if (source.source !== 'text-messages') return check(id, chat, at);
      if (!chat || !at || !museTextActivityDay(at, cutoff)) return;
      const dates = textDates.get(chat) ?? [];
      dates.push(at);
      textDates.set(chat, dates);
    });
  });
  for (const [chat, dates] of textDates) {
    // Losing instants may report a later local day; audit the winning evidence before comparing with the browser day.
    const expected = newestMuseTextDate(dates);
    checked += dates.length;
    if (chat.museTextDate !== expected || olderThan(chat.latest, expected?.slice(0, 10), zone))
      stale.set('muse-text-messages', (stale.get('muse-text-messages') ?? 0) + 1);
  }
  if (input.gmail) {
    const owners = [...(input.selfLinks?.ownerAddresses ?? []), ...(model.gmailDirect?.owner ?? [])];
    for (const thread of gmailPeople(input.gmail, owners, gmailMailboxKey(model.gmailDirect?.mailboxConflicts)).threads)
      check('gmail', chats.get(trace?.chats.get(`gmail-thread|${thread.key}`) ?? ''), thread.latest);
  }
  for (const [id, { observations }] of input.whatsapp?.chats ?? []) {
    const expected = whatsappChatDate(observations, cutoff);
    const chat = chats.get(trace?.chats.get(`whatsapp|${id}`));
    if (!chat || !expected) continue;
    if (expected.length === 10) check('whatsapp', chat, expected);
    else {
      checked++;
      if (chat.latest !== expected.slice(0, 10) || chat.latestMuseAt !== expected)
        stale.set('whatsapp', (stale.get('whatsapp') ?? 0) + 1);
    }
  }
  let people = 0, stalePeople = 0;
  for (const node of nodes.values()) {
    const newest = (node.chats ?? []).map(id => chats.get(id)).filter(chat => chat && !chat.memberDatesUnknown && chat.asOf !== null)
      .map(chat => {
        if (chat.sharedGroupActivity && !chat.memberDatesOnly) {
          const activity = memberChatActivity(chat, node.id);
          return activity?.sourceLocalDay ? activity.at?.slice(0, 10) : activityDay(activity?.at, zone);
        }
        if (chat.platform === 'messages' && (chat.latestMuseAt ? Date.parse(chat.latestMuseAt) > cutoff.instant :
          model.ringDay && chat.latest > model.ringDay)) return null;
        return activityDay(chat.memberDatesOnly ? chat.groupActivity?.members.find(([id]) => id === node.id)?.[1] : chat.latest, zone);
      })
      .filter(Boolean).sort().at(-1);
    if (!newest) continue;
    people++;
    if (!node.lastActivity || node.lastActivity < newest) stalePeople++;
  }
  const staleChats = [...stale].map(([source, count]) => ({ source, count }));
  return { status: staleChats.length || stalePeople ? 'failed' : 'passed', chats: checked, people, staleChats, stalePeople,
    datedByListLabel: model.messagesProjection?.datedByListLabel ?? 0 };
}

function fieldCoverage(input: FieldCoverageInput, model: ConnectionModel,
  exclusions: readonly CriticalFieldExclusion[] = []): FieldCoverageReport {
  const nodes = new Map(model.nodes.map(node => [node.id, node]));
  const chats = new Map(model.chats.map(chat => [chat.id, chat]));
  const rows: { source: CoverageSource; card: string; rows: Tallies }[] = [];
  if (input.snapshot.sheet && input.bytes) rows.push({ source: 'sheet', card: input.snapshot.source, rows: sheetCoverage(input, model) });
  if (input.observations) rows.push({ source: 'google-messages', card: 'text-messages', rows: messagesCoverage(input, model, nodes, chats) });
  rows.push(...museCoverage(input, model, nodes, chats));
  if (input.gmail) rows.push({ source: 'gmail', card: 'email', rows: gmailCoverage(input, model, nodes, chats) });
  if (input.whatsapp) rows.push({ source: 'whatsapp', card: 'whatsapp', rows: whatsappCoverage(input.whatsapp, model, nodes, chats) });
  const excluded = new Set(exclusions.map(row => `${row.source}|${row.field}`));
  const sources = rows.map(({ source, card, rows: counts }): SourceFieldCoverage => ({ source, label: SOURCE_LABELS[source], card,
    fields: Object.fromEntries(FIELDS.map(field => {
      const row = counts[field], critical = CRITICAL.includes(field);
      const allowed = Math.floor((row.raw.present - (row.excludedAfterBuild ?? 0)) * TOLERANCE);
      const status = !critical ? 'reported' : excluded.has(`${source}|${field}`) ? 'excluded' : row.lost > allowed ? 'failed' : 'passed';
      return [field, { ...row, critical, status }];
    })) as Record<CoverageField, FieldCount> }));
  const duplicates = duplicateCoverage(input, model);
  const latestActivity = latestActivityConsistency(input, model, nodes, chats);
  const nameMojibake: FieldCoverageReport['nameMojibake'] = [];
  for (const [index, source] of input.graphMuse.entries()) {
    if (source.source === 'groupme') continue;
    const id = chatCoverageSource(source, index < input.museCount);
    let participantNames = 0, groupNames = 0;
    for (const record of source.records) {
      participantNames += record.participants.filter(member => hasNameMojibake(member.name)).length;
      if (hasNameMojibake(record.groupName)) groupNames++;
    }
    if (participantNames || groupNames) nameMojibake.push({ source: SOURCE_LABELS[id], participantNames, groupNames });
  }
  const participantNames = model.nodes.filter(node => node.naming === 'named' && !node.groupChat && hasNameMojibake(node.label)).length;
  const groupNames = model.chats.filter(chat => chat.kind === 'group' && hasNameMojibake(chat.label)).length;
  if (participantNames || groupNames) nameMojibake.push({ source: 'Chart', participantNames, groupNames });
  const failed = nameMojibake.length || duplicates.unexplainedPairs || duplicates.unexplainedNoMessages || latestActivity.status === 'failed' ||
    sources.some(row => FIELDS.some(field => row.fields[field].status === 'failed'));
  return { schemaVersion: 1, status: failed ? 'failed' : 'passed',
    tolerance: TOLERANCE, criticalFields: [...CRITICAL], exclusions: [...exclusions], sources, duplicates, latestActivity, nameMojibake };
}

// Fails with every dropped critical field named by source and field; counts only, never a name or address.
function requireFieldCoverage(report: FieldCoverageReport): void {
  requireValue(!report.nameMojibake.length, `Mojibake remains in critical names (${report.nameMojibake.map(row =>
    `${row.source}: ${row.participantNames} person/participant name(s), ${row.groupNames} group name(s)`).join('; ')}). Fix the importer.`,
  'critical_name_mojibake');
  const failures = report.sources.flatMap(row => CRITICAL.filter(field => row.fields[field].status === 'failed').map(field => {
    const count = row.fields[field];
    return `${row.label} ${FIELD_LABELS[field]}: ${count.raw.present} in source, ${count.lost} dropped before the chart`;
  }));
  requireValue(!failures.length, `Critical fields were dropped in projection (${failures.join('; ')}). ` +
    'Fix the importer, or rebuild with --exclude-critical-field <source>:<field> only if the owner excluded that field.',
  'critical_field_dropped');
  const latest = report.latestActivity;
  requireValue(latest.status === 'passed', `Latest activity is older than its saved evidence (${[
    ...latest.staleChats.map(row => `${SOURCE_LABELS[row.source]}: ${row.count} chats`),
    ...latest.stalePeople ? [`${latest.stalePeople} people`] : []].join('; ')}). Fix the importer's latest-activity projection.`,
  'latest_activity_stale');
  const { unexplainedPairs, unexplainedNoMessages } = report.duplicates;
  requireValue(!unexplainedPairs && !unexplainedNoMessages,
    `Cross-source identity coverage failed: ${unexplainedPairs} unexplained full-name pair(s), ` +
    `${unexplainedNoMessages} unexplained Sheet match(es) without attributed activity.`,
  'unexplained_duplicate_people');
}

function parseCriticalFieldExclusion(value: string): CriticalFieldExclusion {
  const [source, field, ...rest] = value.split(':');
  requireValue(!rest.length && (SOURCES as readonly string[]).includes(source) && (CRITICAL as readonly string[]).includes(field),
    `Exclude a critical field as <source>:<field>, with source one of ${SOURCES.join(', ')} and field one of ${CRITICAL.join(', ')}.`);
  return { source: source as CoverageSource, field: field as CoverageField };
}

// Raw-versus-chart counts for one Data sources card's Technical details.
function fieldCoverageDetails(rows: readonly SourceFieldCoverage[]): string {
  return rows.map(row => `<table class="field-coverage"><caption>${row.label}: source fields reaching the chart</caption>
<thead><tr><th scope="col">Field</th><th scope="col">In source</th><th scope="col">In chart</th><th scope="col">Dropped</th></tr></thead><tbody>${
  FIELDS.map(field => {
    const count = row.fields[field];
    return `<tr><th scope="row">${FIELD_LABELS[field][0].toUpperCase()}${FIELD_LABELS[field].slice(1)}${count.critical ? '' : ' (not blocking)'}</th>` +
      `<td>${count.raw.present} of ${count.raw.total}</td><td>${count.chart.present} of ${count.chart.total}</td>` +
      `<td>${count.lost}${count.status === 'excluded' ? ' (excluded by owner)' : ''}</td></tr>`;
  }).join('')}</tbody></table>`).join('');
}

export { fieldCoverage, fieldCoverageDetails, parseCriticalFieldExclusion, requireFieldCoverage };
export type { CoverageField, CoverageSource, CriticalFieldExclusion, FieldCoverageInput, FieldCoverageReport, SourceFieldCoverage };
