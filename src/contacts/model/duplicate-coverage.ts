import { comparableName, fullNameKey, mailboxKey, phoneResolver } from '../core/identity.ts';
import { localDate } from '../core/period.ts';
import type { ConnectionModel, GraphNode, NameGuard, NameSeparation } from './connection-types.ts';
import type { PreviewContact } from './contact-data.ts';
import type { CoverageSource, FieldCoverageInput } from './field-coverage.ts';
import { addressDigests, savedAddressKeys } from './connection-graph.ts';
import { sheetNameKeys } from './sheet-name-details.ts';

interface PersonRef { nodeId?: string; sources: CoverageSource[]; sheetContactKey?: string;
  rosterKeys?: string[] }
interface Person { ref: PersonRef; node?: GraphNode; sheet?: PreviewContact }
interface DuplicatePair { name: string; people: [PersonRef, PersonRef]; reason: NameSeparation | null; evidence?: NameGuard['evidence'] }
type NoMessagesReason = NameSeparation | 'linked-without-attributed-activity';
interface SheetNoMessages { contactKey: string; person: PersonRef; reason: NoMessagesReason | null; evidence?: NameGuard['evidence'] }

function duplicateCoverage(input: FieldCoverageInput, model: ConnectionModel) {
  const bySource = new Map<string, Set<CoverageSource>>();
  for (const [slot, nodeId] of model.fieldTrace?.nodes ?? []) {
    const [kind, index] = slot.split('|', 2);
    const record = kind === 'muse' ? input.graphMuse[Number(index)] : undefined;
    if (!record) continue;
    const sources = bySource.get(nodeId) ?? new Set<CoverageSource>();
    const source = record.source === 'text-messages' ? 'muse-text-messages' :
      record.source !== 'groupme' && Number(index) < input.museCount ? `muse-${record.source}` as const : record.source;
    sources.add(source);
    bySource.set(nodeId, sources);
  }
  const ownerMail = new Set([...(input.selfLinks?.ownerAddresses ?? []), ...model.gmailDirect?.owner ?? []].map(mailboxKey));
  const contactForPhones = phoneResolver(input.snapshot.contacts);
  const ownerContacts = new Set((input.observations?.threads ?? []).flatMap(thread => (thread.participants ?? [])
    .filter(participant => participant.isSelf === true).map(participant => contactForPhones(participant.phones))));
  const sheet = new Map(input.snapshot.contacts.filter(contact => contact.sheet && !contact.business &&
    !ownerContacts.has(contact) &&
    comparableName(contact.displayName) !== input.selfLinks?.ownerName &&
    !contact.addresses.some(address => address.type === 'email' && ownerMail.has(mailboxKey(address.value))))
    .map(contact => [contact.sourceKey, contact]));
  const separate = new Set((input.selfLinks?.separateNames ?? []).map(fullNameKey));
  const groups = new Map<string, Person[]>();
  const visible: Person[] = [];
  const add = (name: string | null, person: Person) => {
    if (!name) return;
    const group = groups.get(name) ?? [];
    group.push(person);
    groups.set(name, group);
  };
  const linkedKeys = new Set<string>(), excludedKeys = new Set<string>();
  const rosterByNode = new Map<string, string[]>();
  for (const [key, { nodeId }] of model.messagesRoster ?? []) {
    const keys = rosterByNode.get(nodeId) ?? [];
    keys.push(key);
    rosterByNode.set(nodeId, keys);
  }
  const chartNames = new Map<string, Person[]>();
  const browserChats = new Set(model.textThreadChats?.values());
  const addChartName = (name: string, person: Person) => {
    const peers = chartNames.get(name) ?? [];
    peers.push(person);
    chartNames.set(name, peers);
  };
  for (const node of model.nodes) {
    const key = node.sheetContactKey, row = key ? sheet.get(key) : undefined;
    if (node.business || node.isOwner) {
      if (key) excludedKeys.add(key);
      continue;
    }
    const sources = new Set(bySource.get(node.id));
    for (const platform of node.platforms) {
      if ((platform === 'instagram' || platform === 'messenger') && sources.has(`muse-${platform}`)) continue;
      if (platform === 'messages' && sources.has('muse-text-messages') && !node.chats.some(id => browserChats.has(id))) continue;
      sources.add(platform === 'messages' ? 'google-messages' : platform);
    }
    if (row) { sources.add('sheet'); linkedKeys.add(row.sourceKey); }
    const rosterKeys = rosterByNode.get(node.id);
    const person = { node, sheet: row, ref: { nodeId: node.id, sources: [...sources].sort(),
      ...(row ? { sheetContactKey: row.sourceKey } : {}), ...(rosterKeys ? { rosterKeys: rosterKeys.sort() } : {}) } };
    if (!node.hidden) visible.push(person);
    const name = node.naming === 'named' ? fullNameKey(node.identityLabel ?? node.label) : null, sheetName = fullNameKey(row?.displayName);
    for (const key of new Set([name, sheetName])) add(key, person);
    if (name) addChartName(name, person);
  }
  for (const [key, row] of sheet) {
    if (!linkedKeys.has(key) && (!excludedKeys.has(key) || input.noActivityContactKeys?.has(key))) {
      const person: Person = { sheet: row, ref: { sheetContactKey: key, sources: ['sheet'] } };
      visible.push(person);
      add(fullNameKey(row.displayName), person);
    }
  }

  const rejectedPair = (person: Person, target: Person) => {
    const contact = target.ref.sheetContactKey;
    if (contact && contact !== person.ref.sheetContactKey && person.node?.rejectedSheetLinks?.includes(contact))
      return { nodeIds: [person.node.id], contactKeys: [contact] };
  };
  const separationFor = (name: string, a: Person, b: Person): Pick<DuplicatePair, 'reason' | 'evidence'> => {
    if (separate.has(name)) return { reason: 'owner-separate' };
    const rejection = rejectedPair(a, b) ?? rejectedPair(b, a);
    if (rejection) return { reason: 'owner-separate', evidence: rejection };
    if (a.sheet && b.sheet && a.sheet !== b.sheet &&
      fullNameKey(a.sheet.displayName) === name && fullNameKey(b.sheet.displayName) === name) {
      const left = a.sheet.sheet.householdId, right = b.sheet.sheet.householdId;
      return { reason: left && right && left !== right ? 'household-conflict' : 'namesake',
        evidence: { nodeIds: [], contactKeys: [a.sheet.sourceKey, b.sheet.sourceKey] } };
    }
    const guard = model.nameMatches?.guards?.get(name)?.find(candidate => {
      const covered = ({ ref }: Person) => ref.nodeId ? candidate.nodeIds.has(ref.nodeId) :
        ref.sheetContactKey !== undefined && candidate.contactKeys.has(ref.sheetContactKey);
      if (!covered(a) || !covered(b)) return false;
      const evidenceContact = ({ ref }: Person) => ref.sheetContactKey !== undefined &&
        candidate.evidence.contactKeys.includes(ref.sheetContactKey);
      if (candidate.scope === 'bucket') return true;
      if (candidate.scope === 'contact') return evidenceContact(a) || evidenceContact(b);
      const nodeIds = candidate.evidence.nodeIds;
      const evidenceNode = ({ ref }: Person) => ref.nodeId !== undefined && nodeIds.includes(ref.nodeId);
      if (candidate.scope === 'root') return evidenceNode(a) || evidenceNode(b);
      if (nodeIds.length > 1) return evidenceNode(a) && evidenceNode(b);
      if (nodeIds.length === 1) return evidenceNode(a) && evidenceContact(b) || evidenceNode(b) && evidenceContact(a);
      return evidenceContact(a) && evidenceContact(b) && a.ref.sheetContactKey !== b.ref.sheetContactKey;
    });
    return guard ? { reason: guard.reason, evidence: guard.evidence } : { reason: null };
  };
  const keptApart: Record<NameSeparation, number> = {
    namesake: 0, 'conflicting-email': 0, 'conflicting-phone': 0, 'household-conflict': 0, 'owner-separate': 0
  };
  const candidates = new Map<string, DuplicatePair>(), sheetNoMessages: SheetNoMessages[] = [];
  const personKey = ({ nodeId, sheetContactKey }: PersonRef) => nodeId ? `node:${nodeId}` : `sheet:${sheetContactKey}`;
  let unexplainedPairs = 0, unexplainedNoMessages = 0;
  for (const [name, people] of groups) {
    for (const [index, a] of people.entries()) for (let other = index + 1; other < people.length; other++) {
      const b = people[other], key = JSON.stringify([personKey(a.ref), personKey(b.ref)].sort());
      // A linked Sheet name and a chart label can expose the same pair under two keys.
      const separation = separationFor(name, a, b);
      if (!candidates.has(key) || separation.reason && !candidates.get(key).reason)
        candidates.set(key, { name, people: [a.ref, b.ref], ...separation });
    }
  }
  const pairs = [...candidates.values()];
  for (const { reason } of pairs) {
    if (reason) keptApart[reason]++;
    else unexplainedPairs++;
  }
  const identityBuckets = new Map<string, Person[]>();
  const index = (person: Person) => {
    const names = [...person.node?.identityNames ?? [], ...(person.sheet ? sheetNameKeys(person.sheet) : []),
      person.node?.naming === 'named' ? fullNameKey(person.node.label) : null];
    const keys = new Set([...names.filter(Boolean).map(name => `name:${name}`), ...person.node?.addressKeys ?? [],
      ...addressDigests(savedAddressKeys(person.sheet))]);
    for (const key of keys) {
      const group = identityBuckets.get(key) ?? [];
      group.push(person);
      identityBuckets.set(key, group);
    }
  };
  for (const person of visible) index(person);
  const remaining = new Set<string>(), explicit = new Set<string>();
  for (const [key, people] of identityBuckets) for (const [i, a] of people.entries()) for (const b of people.slice(0, i)) {
    const pair = JSON.stringify([personKey(a.ref), personKey(b.ref)].sort());
    if (rejectedPair(a, b) || rejectedPair(b, a) ||
      key.startsWith('name:') && separate.has(key.slice('name:'.length))) explicit.add(pair);
    else remaining.add(pair);
  }
  for (const pair of explicit) remaining.delete(pair);
  const chats = new Map(model.chats.map(chat => [chat.id, chat]));
  const buildsAt = input.snapshot.importedAt;
  const zone = model.timeZone ?? 'UTC', today = buildsAt ? localDate(buildsAt, zone) : null;
  const hasDatedNameMatch = (node: GraphNode) => node.nameMatchedChats?.some(id => {
    const chat = chats.get(id);
    if (!chat || chat.unresolved || !chat.members.includes(node.id)) return false;
    if (chat.memberDatesUnknown) {
      return chat.platform === 'messages' && !node.hidden &&
        rosterByNode.get(node.id)?.some(key => model.messagesRoster?.get(key)?.chatId === id) &&
        !!chat.latest && !!chat.asOf && chat.latest <= chat.asOf && (!today || chat.latest <= today);
    }
    if (chat.membersKnown === false) return false;
    const direct = chat.kind === 'one-to-one' && chat.members.length === 1;
    if (!direct && chat.kind !== 'group' && chat.kind !== 'shared-email') return false;
    const asOf = model.latestSnapshotDays?.get(id) ?? chat.asOf;
    const dates = direct ? [chat.latest, ...(model.activityDatesByChat?.get(id) ?? []),
      ...(model.nativeUtcDaysByChat?.get(id) ?? [])] : [chat.latest];
    return dates.some(value => {
      if (!value || !Number.isFinite(Date.parse(value))) return false;
      const dayOnly = value.length === 10;
      if (!direct && (!asOf || !dayOnly && !model.timeZone)) return false;
      const day = dayOnly ? value : localDate(value, zone);
      return (!asOf || day <= asOf) && (!today || day <= today) &&
        (!buildsAt || dayOnly || !direct || Date.parse(value) <= Date.parse(buildsAt));
    });
  });
  for (const key of input.noActivityContactKeys ?? []) {
    const row = sheet.get(key);
    const name = fullNameKey(row?.displayName);
    if (!name) continue;
    const identities = groups.get(name)?.filter(person => person.sheet === row) ?? [];
    const namesakes = chartNames.get(name) ?? [];
    for (const person of namesakes) {
      if (!person.ref.sources.some(source => source !== 'sheet')) continue;
      const separation: Pick<SheetNoMessages, 'reason' | 'evidence'> = person.sheet === row ?
        { reason: hasDatedNameMatch(person.node) ? null : 'linked-without-attributed-activity' } :
        identities.map(identity => separationFor(name, identity, person)).find(row => row.reason) ?? { reason: null };
      if (!separation.reason) unexplainedNoMessages++;
      sheetNoMessages.push({ contactKey: key, person: person.ref, ...separation });
    }
  }
  return { merged: model.nameMatches?.autoJoined ?? 0, keptApart, nicknameSuggestions: input.nicknameSuggestions ?? 0,
    unexplainedPairs, unexplainedNoMessages, remainingIdentityPairs: remaining.size, pairs, sheetNoMessages };
}

export { duplicateCoverage };
