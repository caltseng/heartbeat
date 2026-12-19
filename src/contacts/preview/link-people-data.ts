import { comparableName, displayNaming, emailKey, normalized } from '../core/identity.ts';
import { hashJSON } from '../core/lib.ts';
import { memberRef, observedAddress, exactAddressOwners, reviewContactAllowed, gmailParticipants } from '../model/connection-identity.ts';
import type { ChartMember, ConnectionModel, GraphNode, LinkRejection, PersonMember } from '../model/connection-types.ts';
import type { LoadedContactImport } from '../model/contact-import.ts';
import { localDate } from '../core/period.ts';
import { googlePhotoAddressKey, indexGooglePhotoAddress, matchGooglePhotosByAddress } from '../sources/google-photos.ts';

interface DistinctFacts { chats: string[]; profiles: string[]; photo: string | null }
interface LinkChoice { contact: number; evidence: string[]; warnings: string[]; blocked: boolean }
interface LinkRow {
  id: string; key: string; label: string; day: string; samples: number; activity: string; sources: string[];
  members: ChartMember[]; previous: number[]; warnings: string[]; choices: LinkChoice[]; facts: DistinctFacts;
  exactTargets: number[][]; observed: string[];
}

// Two slots in one social chat are distinct even when the source reports the same display name.
function linkConflict(a: DistinctFacts, b: DistinctFacts): string | null {
  if (a.chats.some(chat => b.chats.includes(chat))) return 'Distinct participants in the same chat.';
  if (a.profiles.some(profile => b.profiles.some(other => profile !== other && profile.split('|')[0] === other.split('|')[0])))
    return 'Different saved profile IDs on the same platform.';
  return a.photo && b.photo && a.photo !== b.photo ? 'Different saved photo pairings.' : null;
}

function prepareLinkPeople({ snapshot, peopleLinks, selfLinks, observations, gmail, gmailNames, googlePhotos, linkReviewEvidence }:
  Pick<LoadedContactImport, 'snapshot' | 'peopleLinks' | 'selfLinks' | 'observations' | 'gmail' | 'gmailNames' | 'googlePhotos' | 'linkReviewEvidence'>,
graph: ConnectionModel) {
  if (!linkReviewEvidence) return null;
  const { nodes, chats, linkEvidence } = graph;
  const mailOwner = new Set([...(selfLinks?.ownerAddresses ?? []), ...(graph.gmailDirect?.owner ?? [])].map(emailKey));
  const phoneOwner = new Set((observations?.threads ?? []).flatMap(thread => (thread.participants ?? [])
    .filter(participant => participant.isSelf === true).flatMap(participant => participant.phones.map(phone =>
      normalized('phone', phone) ?? phone.replace(/\D/g, '')))).filter(Boolean));
  const hidden = new Set(selfLinks?.hiddenNames ?? []);
  const directory = snapshot.contacts.filter(contact => reviewContactAllowed(contact, selfLinks?.ownerName, hidden, mailOwner, phoneOwner))
    .sort((a, b) => a.sourceKey < b.sourceKey ? -1 : a.sourceKey === b.sourceKey ? 0 : 1);
  const contacts = directory.map(contact => ({ key: contact.sourceKey, id: contact.id, name: contact.displayName,
    addresses: contact.addresses.map(address => address.value),
    normalized: contact.addresses.map(address => observedAddress(address.value)).filter(Boolean) }));
  const contactIndex = new Map(contacts.map((contact, index) => [contact.key, index]));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const byChat = new Map(chats.map(chat => [chat.id, chat]));
  const byContact = new Map<string, GraphNode[]>();
  const digestByFile = new Map(graph.linkedPhotos.map(photo => [photo.file, photo.digest]));
  for (const node of nodes) if (node.sheetContactKey) {
    const bound = byContact.get(node.sheetContactKey) ?? [];
    bound.push(node); byContact.set(node.sheetContactKey, bound);
  }
  const factsFor = (node: GraphNode): DistinctFacts => ({
    chats: node.chats.filter(id => ['messenger', 'instagram'].includes(byChat.get(id)?.platform)),
    profiles: linkEvidence?.get(node.id)?.profiles ?? [], photo: node.photo
  });
  const boundFacts = contacts.map(contact => (byContact.get(contact.key) ?? []).map(factsFor));
  const groupPeers = (node: GraphNode) => node.chats.flatMap(id => {
    const chat = byChat.get(id);
    return chat?.kind === 'group' ? chat.members.filter(id => id !== node.id).flatMap(id => {
      const key = byId.get(id)?.sheetContactKey;
      return key && key !== node.sheetContactKey ? [key] : [];
    }) : [];
  });
  const groupByContact = contacts.map(contact => new Set((byContact.get(contact.key) ?? []).flatMap(groupPeers)));
  const photoOwners = new Map<string, Set<typeof directory[number]>>();
  for (const contact of snapshot.contacts) for (const address of contact.addresses)
    indexGooglePhotoAddress(photoOwners, googlePhotoAddressKey(address), contact);
  const googlePairings = googlePhotos ? matchGooglePhotosByAddress(photoOwners, googlePhotos) : new Map();
  const photosByContact = directory.map(contact => new Set([
    ...(byContact.get(contact.sourceKey) ?? []).flatMap(node => node.photo ? [digestByFile.get(node.photo)] : []),
    googlePairings.get(contact)?.digest
  ].filter(Boolean)));

  const named = (name: string | null) => displayNaming(name) === 'named' ? comparableName(name) : null;
  const namesFor = (node: GraphNode) => new Set([node.naming === 'named' ? named(node.label) : null, ...(linkEvidence?.get(node.id)?.members ?? [])
    .flatMap(member => member.source === 'gmail' ? [] : [named(member.participantName)])].filter(Boolean));
  const namesByNode = new Map(nodes.map(node => [node.id, namesFor(node)]));
  const countNames = (sets: Iterable<Iterable<string>>) => {
    const counts = new Map<string, number>();
    for (const names of sets) for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
    return counts;
  };
  const sheetNames = countNames(contacts.map(contact => [comparableName(contact.name)]));
  const chartNames = countNames(namesByNode.values());
  const repeated = new Map(chats.map(chat => [
    chat.id, countNames(chat.members.map((id): Iterable<string> => namesByNode.get(id) ?? []))
  ]));
  const addresses = exactAddressOwners(snapshot.contacts);
  const headers = new Map<string, Set<string>>(), mailDays = new Map<string, Set<string>>();
  for (const [address, names] of gmailNames?.names ?? [])
    headers.set(address, new Set([...names.values()].map(named).filter(Boolean)));
  const dayOf = (value: string | null) => value && (/^\d{4}-\d\d-\d\d$/.test(value) ? value :
    graph.timeZone ? localDate(value, graph.timeZone) : null);
  for (const row of gmail?.observations ?? []) {
    for (const { address, name } of row.headerNames ?? []) {
      const key = named(name), mailbox = emailKey(address), names = headers.get(mailbox) ?? new Set<string>();
      if (key && mailbox) { names.add(key); headers.set(mailbox, names); }
    }
    if (row.direction === 'unknown' || !row.from || !graph.gmailDirect) continue;
    const day = dayOf(row.timestamp);
    if (!day) continue;
    for (const address of gmailParticipants(row, graph.gmailDirect.owner)) {
      const days = mailDays.get(address) ?? new Set<string>();
      days.add(day); mailDays.set(address, days);
    }
  }
  const people = peopleLinks?.people ?? [];
  const previousByMember = new Map(people.flatMap((person, index) => person.members.map(member => [memberRef(member), index] as const)));
  const previousFor = (members: ChartMember[]) =>
    [...new Set(members.map(member => previousByMember.get(memberRef(member))).filter(index => index !== undefined))];
  const boundPrevious = contacts.map(contact => previousFor((byContact.get(contact.key) ?? []).flatMap(node =>
    linkEvidence?.get(node.id)?.members ?? [])).filter(index => !people[index].members.some(member => member.source === 'google-contacts')));
  const rows: LinkRow[] = [];
  for (const node of nodes) {
    const members = linkEvidence?.get(node.id)?.members;
    if (node.sheetContactKey || node.hidden || node.lastActivity === null || !members?.length ||
      members.some(member => {
        const name = member.source === 'gmail' ? member.address : member.participantName;
        if (!name) return false;
        const key = comparableName(name), phone = normalized('phone', name);
        return key === selfLinks?.ownerName || hidden.has(key) || mailOwner.has(emailKey(name)) || (phone && phoneOwner.has(phone));
      })) continue;
    const dated = node.chats.flatMap(id => {
      const chat = byChat.get(id);
      const asOf = graph.latestSnapshotDays?.get(id) ?? chat?.asOf;
      const day = chat && dayOf(chat.latest);
      return day && asOf && day <= asOf && !chat.memberDatesUnknown ? [{ chat, day, asOf }] : [];
    }).sort((a, b) => b.day.localeCompare(a.day) ||
      Number(b.chat.kind === 'one-to-one') - Number(a.chat.kind === 'one-to-one'));
    if (!dated.length) continue;
    const days = new Set(dated.map(entry => entry.day));
    const refs = members.map(memberRef).sort();
    const observed = new Set<string>();
    const labels = namesByNode.get(node.id), headerNames = new Set<string>(), localParts: string[][] = [];
    const gmailAsOf = dated.find(entry => entry.chat.platform === 'gmail')?.asOf;
    for (const member of members) {
      const name = member.source === 'gmail' ? member.address : member.participantName;
      const address = observedAddress(name);
      if (address) observed.add(address);
      const email = name && emailKey(name);
      if (email) {
        const current = headers.get(email);
        if (current?.size === 1) headerNames.add([...current][0]);
        localParts.push(email.split('@')[0].split(/[._+-]+/).filter(token => token.length >= 2));
        if (gmailAsOf && member.source === 'gmail')
          for (const day of mailDays.get(member.address) ?? []) if (day <= gmailAsOf) days.add(day);
      }
    }
    const peers = new Set(groupPeers(node)), facts = factsFor(node), photo = digestByFile.get(node.photo);
    const sameChat = node.chats.some(id => [...labels].some(name => (repeated.get(id)?.get(name) ?? 0) > 1));
    const warnings = sameChat ? ['This name is repeated within a chat. Review the distinct participants.'] :
      [...labels].some(name => chartNames.get(name) > 1) ? ['More than one chart person has this name.'] : [];
    const observedKeys = [...observed];
    const exact = observedKeys.map(key => addresses.get(key)).filter(Boolean);
    const exactTargets = exact.map(owners => [...owners].map(key => contactIndex.get(key)).filter(index => index !== undefined));
    const choices = directory.flatMap((contact, index) => {
      const name = comparableName(contact.displayName), words = name.split(/[^\p{L}\p{N}]+/u);
      const evidence: string[] = [], cautions: string[] = [];
      const hard = exact.some(owners => !owners.has(contact.sourceKey)) ? 'Exact email or phone points to a different contact.' :
        boundFacts[index].map(other => linkConflict(facts, other)).find(Boolean);
      const conflicting = observedKeys.some(key => !contacts[index].normalized.includes(key) &&
        contacts[index].normalized.some(other => other.split(':')[0] === key.split(':')[0]));
      const shared = exact.some(owners => owners.has(contact.sourceKey) && owners.size > 1);
      if (photo && photosByContact[index].has(photo)) evidence.push('Same saved photo pairing');
      if (labels.has(name)) evidence.push('Same normalized name');
      if (headerNames.has(name)) evidence.push('Saved email display name matches');
      if (localParts.some(tokens => tokens.length >= 2 && tokens.every(token => words.includes(token))))
        evidence.push('Email local-part words match');
      if (shared) evidence.push('Exact email or phone is shared by multiple contacts');
      const overlap = [...peers].filter(key => groupByContact[index].has(key)).length;
      if (overlap) evidence.push(`${overlap} saved ${overlap === 1 ? 'contact appears' : 'contacts appear'} in both people’s group chats`);
      if (hard) cautions.push(hard);
      else if (conflicting) cautions.push('Observed and saved email or phone differ; verify before linking.');
      if (sheetNames.get(name) > 1) cautions.push('Multiple Sheet contacts have this name.');
      if (!evidence.length) return [];
      return [{ contact: index, evidence, warnings: cautions, blocked: Boolean(hard),
        score: evidence.reduce((score, reason) => score + (reason === 'Same saved photo pairing' ? 8 :
          reason === 'Same normalized name' || reason === 'Saved email display name matches' ? 4 : 1), 0) }];
    }).sort((a, b) => Number(a.blocked) - Number(b.blocked) || b.score - a.score || a.contact - b.contact)
      .map(({ score: _score, ...choice }) => choice);
    const latest = dated[0];
    rows.push({ id: node.id, key: hashJSON(refs), label: node.label, day: latest.day, samples: days.size,
      activity: latest.chat.kind === 'one-to-one' && latest.chat.members.length === 1 ? 'One-to-one' :
        latest.chat.kind === 'group' || latest.chat.kind === 'shared-email' ? 'Shared activity only on this date' : 'Chat type unknown',
      sources: node.platformLabels, members, facts, warnings, choices, exactTargets, observed: observedKeys,
      previous: previousFor(members) });
  }
  return { inputs: linkReviewEvidence, draftScope: hashJSON([linkReviewEvidence.reviewEvidenceDigest, peopleLinks?.inputDigest ?? null]),
    dataClass: snapshot.dataClass, contacts, boundFacts, boundPrevious, people, rejections: peopleLinks?.rejections ?? [],
    rows: rows.sort((a, b) => b.day.localeCompare(a.day) || b.samples - a.samples || a.key.localeCompare(b.key)) };
}

type LinkPeopleData = NonNullable<ReturnType<typeof prepareLinkPeople>>;
type LinkDecision = LinkRejection & { kind: 'confirmed' | 'rejected' };

// Same export path in the offline page and the round-trip tests; no implicit approvals.
function linkPeopleFile(data: LinkPeopleData, decisions: LinkDecision[], confirmedAt: string, ref = memberRef) {
  const people = data.people.map(person => ({ ...person, members: [...person.members] }));
  const rejections = [...data.rejections];
  const absorbed = new Set<number>();
  for (const { person, contact, kind } of decisions) {
    const row = data.rows.find(row => row.key === person), index = data.contacts.findIndex(c => c.key === contact);
    const target = data.contacts[index];
    if (!row || !target) throw new Error('A draft does not belong to this review.');
    if (kind === 'rejected') { rejections.push({ person, contact }); continue; }
    let entry = people.find(p => p.members.some(m => m.source === 'google-contacts' && m.sourceKey === contact));
    if (!entry) {
      entry = { displayName: target.name, members: [{ source: 'google-contacts', sourceKey: contact }] };
      people.push(entry);
    }
    const prior = [...row.previous, ...data.boundPrevious[index]];
    const members: PersonMember[] = [...row.members, ...prior.flatMap(i => people[i].members)];
    prior.forEach(i => absorbed.add(i));
    const known = new Set(entry.members.map(ref));
    for (const member of members) {
      const key = ref(member);
      if (!known.has(key)) { entry.members.push(member); known.add(key); }
    }
  }
  const result = { schemaVersion: 3, dataClass: data.dataClass, kind: 'owner-confirmed-people-links',
    confirmedAt, inputs: data.inputs, people: people.filter((_, i) => !absorbed.has(i)), rejections };
  if (result.people.length > 500 || result.rejections.length > 10000 ||
      new TextEncoder().encode(JSON.stringify(result)).length > 1024 * 1024)
    throw new Error('This export exceeds the local people-links limit.');
  return result;
}

export { linkConflict, linkPeopleFile, prepareLinkPeople };
export type { LinkChoice, LinkDecision, LinkPeopleData, LinkRow };
