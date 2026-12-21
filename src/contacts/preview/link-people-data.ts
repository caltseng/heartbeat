import { comparableName, displayNaming, emailKey, fullNameKey, mailboxKey, nameParts, normalized } from '../core/identity.ts';
import { hashJSON } from '../core/lib.ts';
import { NICKNAMES, nameMatchReasonText, type NameMatchReason } from '../core/name-variants.ts';
import { initials, memberRef, memberGroupKey, observedAddress, exactAddressOwners, reviewContactAllowed } from '../model/connection-identity.ts';
import type { ChartMember, ConnectionModel, GraphNode, LinkRejection, PersonMember } from '../model/connection-types.ts';
import type { LoadedContactImport } from '../model/contact-import.ts';
import { localDate } from '../core/period.ts';
import { googlePhotoAddressKey, indexGooglePhotoAddress, matchGooglePhotosByAddress } from '../sources/google-photos.ts';
import { nodeBusinessTag } from './chart-preferences.ts';
import { chartTag } from '../model/decision-keys.ts';
import { connectionPhotoURLs } from './connection-network.ts';
import { trackingMemberKeys, trackingUpgrades } from './tracking-choice.ts';

interface DistinctFacts { chats: string[]; profiles: string[]; photo: string | null }
interface LinkChoice { contact: number; evidence: string[]; warnings: string[]; blocked: boolean }
interface LinkRow {
  id: string; key: string; businessTag: string; label: string; day: string; samples: number; activity: string; sources: string[];
  members: ChartMember[]; previous: number[]; warnings: string[]; choices: LinkChoice[]; facts: DistinctFacts;
  exactTargets: number[][]; observed: string[];
  inferredTarget?: number;
  // Connections joined this person to `inferredTarget` automatically because the names obviously match.
  autoJoin?: { reason: NameMatchReason; text: string };
  confirmedMatch?: GraphNode['reviewableSheetLink'];
  directDay: string | null; bulkTarget: number | null; platform?: string; needsDecision?: true;
  initials: string; photo?: string; nameMissing?: true; trackingKeys?: string[];
}

const nicknameMatch = (chatGiven: string, sheetGiven: string) => chatGiven !== sheetGiven &&
  (NICKNAMES.get(chatGiven)?.includes(sheetGiven) ||
    (sheetGiven.startsWith(chatGiven) && (chatGiven.match(/\p{L}/gu)?.length ?? 0) >= 3));
const nicknameEvidencePrefix = 'Nickname of ';

// Two slots in one social chat are distinct even when the source reports the same display name.
function linkConflict(a: DistinctFacts, b?: DistinctFacts): string | null {
  if (b && a.chats.some(chat => b.chats.includes(chat))) return 'Distinct participants in the same chat.';
  const profiles = [...new Set([...a.profiles, ...(b?.profiles ?? [])])];
  if (new Set(profiles.map(profile => profile.split('|')[0])).size < profiles.length)
    return 'Different saved profile IDs on the same platform.';
  return a.photo && b?.photo && a.photo !== b.photo ? 'Different saved photo pairings.' : null;
}

function prepareLinkPeople({ snapshot, peopleLinks, selfLinks, observations, gmail, gmailNames, googlePhotos, linkReviewEvidence, mailboxReviewRefs }:
  Pick<LoadedContactImport, 'snapshot' | 'peopleLinks' | 'selfLinks' | 'observations' | 'gmail' | 'gmailNames' | 'googlePhotos' | 'linkReviewEvidence' | 'mailboxReviewRefs'>,
graph: ConnectionModel, localPhotos = false) {
  if (!linkReviewEvidence) return null;
  const { nodes, chats, linkEvidence } = graph;
  const photos = connectionPhotoURLs(graph, localPhotos);
  const mailOwner = new Set([...(selfLinks?.ownerAddresses ?? []), ...(graph.gmailDirect?.owner ?? [])].map(mailboxKey));
  const phoneOwner = new Set((observations?.threads ?? []).flatMap(thread => (thread.participants ?? [])
    .filter(participant => participant.isSelf === true).flatMap(participant => participant.phones.map(phone =>
      normalized('phone', phone) ?? phone.replace(/\D/g, '')))).filter(Boolean));
  const hidden = new Set(selfLinks?.hiddenNames ?? []);
  const directory = snapshot.contacts.filter(contact => reviewContactAllowed(contact, selfLinks?.ownerName, hidden, { emails: mailOwner, phones: phoneOwner }))
    .sort((a, b) => a.sourceKey < b.sourceKey ? -1 : a.sourceKey === b.sourceKey ? 0 : 1);
  const contacts = directory.map(contact => ({ key: contact.sourceKey, id: contact.id, name: contact.displayName,
    initials: initials(contact.displayName), photo: photos.get(graph.contactPhotos?.get(contact.sourceKey)),
    businessTag: chartTag('', contact.sourceKey),
    addresses: contact.addresses.map(address => address.value),
    normalized: contact.addresses.map(address => observedAddress(address.value, mailboxKey)).filter(Boolean) }));
  const contactIndex = new Map(contacts.map((contact, index) => [contact.key, index]));
  const byChat = new Map(chats.map(chat => [chat.id, chat]));
  const byContact = new Map<string, GraphNode[]>();
  const digestByFile = new Map(graph.linkedPhotos.map(photo => [photo.file, photo.digest]));
  const pairingDigest = (node: GraphNode) => linkEvidence?.get(node.id)?.legacyPhotoDigest ??
    (node.photoSource === 'contacts' ? digestByFile.get(node.photo) : undefined);
  for (const node of nodes) if (node.sheetContactKey) {
    const bound = byContact.get(node.sheetContactKey) ?? [];
    bound.push(node); byContact.set(node.sheetContactKey, bound);
  }
  const factsFor = (node: GraphNode): DistinctFacts => ({
    chats: node.chats.filter(id => ['messenger', 'instagram', 'groupme'].includes(byChat.get(id)?.platform)),
    profiles: linkEvidence?.get(node.id)?.profiles ?? [], photo: node.legacyPhotoPairing ?? null
  });
  const boundFacts = contacts.map(contact => (byContact.get(contact.key) ?? []).map(node => ({ id: node.id, ...factsFor(node) })));
  const groupChats = (node: GraphNode) => node.chats.filter(id => byChat.get(id)?.kind === 'group');
  const groupByContact = contacts.map(contact => new Set((byContact.get(contact.key) ?? []).flatMap(groupChats)));
  const photoOwners = new Map<string, Set<typeof directory[number]>>();
  for (const contact of snapshot.contacts) for (const address of contact.addresses)
    indexGooglePhotoAddress(photoOwners, googlePhotoAddressKey(address), contact);
  const googlePairings = googlePhotos ? matchGooglePhotosByAddress(photoOwners, googlePhotos) : new Map();
  const photosByContact = directory.map(contact => new Set([
    ...(byContact.get(contact.sourceKey) ?? []).map(pairingDigest),
    googlePairings.get(contact)?.digest
  ].filter(Boolean)));

  const named = (name: string | null) => displayNaming(name) === 'named' ? comparableName(name) : null;
  const memberAddressEvidence = (member: ChartMember) =>
    member.source === 'gmail' ? member.address : member.source === 'groupme' ? null : member.participantName;
  const boundObserved = contacts.map(contact => [...new Set((byContact.get(contact.key) ?? []).flatMap(node =>
    (linkEvidence?.get(node.id)?.members ?? []).map(member => observedAddress(memberAddressEvidence(member), mailboxKey)).filter(Boolean)))]);
  const namesFor = (node: GraphNode) => new Set([node.naming === 'named' ? named(node.label) : null, ...(linkEvidence?.get(node.id)?.members ?? [])
    .flatMap(member => 'participantName' in member ? [named(member.participantName)] : [])].filter(Boolean));
  const namesByNode = new Map(nodes.map(node => [node.id, namesFor(node)]));
  const countNames = (sets: Iterable<Iterable<string>>) => {
    const counts = new Map<string, number>();
    for (const names of sets) for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
    return counts;
  };
  const sheetNames = countNames(snapshot.contacts.filter(contact => contact.sheet).map(contact => [comparableName(contact.displayName)]));
  const chartNames = countNames(namesByNode.values());
  const sheetBySurname = new Map<string, { name: string; given: string }[]>();
  for (const name of sheetNames.keys()) {
    const parts = nameParts(name);
    if (!parts) continue;
    const [, given, surname] = parts;
    const matches = sheetBySurname.get(surname) ?? [];
    matches.push({ name, given });
    sheetBySurname.set(surname, matches);
  }
  const separateNames = new Set(selfLinks?.separateNames);
  const uniqueShortMatch = (labels: ReadonlySet<string>, candidates: (name: string) => readonly string[]) => {
    if ([...labels].some(name => chartNames.get(name) !== 1 || sheetNames.has(name) || separateNames.has(name))) return null;
    const alternatives = new Set([...labels].flatMap(candidates));
    const [name] = alternatives;
    return alternatives.size === 1 && sheetNames.get(name) === 1 && (chartNames.get(name) ?? 0) <= 1 &&
      !separateNames.has(name) && !graph.nameMatches?.keptApart.has(name) ? name : null;
  };
  const sourceNames = countNames(nodes.map(node => node.platforms.flatMap(source =>
    [...namesByNode.get(node.id)].map(name => `${source}|${name}`))));
  const repeated = new Map(chats.map(chat => [
    chat.id, countNames(chat.members.map((id): Iterable<string> => namesByNode.get(id) ?? []))
  ]));
  const addresses = exactAddressOwners(snapshot.contacts, mailboxKey);
  const headers = new Map<string, Set<string>>();
  for (const [address, names] of gmailNames?.names ?? [])
    headers.set(address, new Set([...names.values()].map(named).filter(Boolean)));
  const dayOf = (value: string | null) => value && (/^\d{4}-\d\d-\d\d$/.test(value) ? value :
    graph.timeZone ? localDate(value, graph.timeZone) : null);
  for (const row of gmail?.observations ?? []) {
    for (const { address, name } of row.headerNames ?? []) {
      const key = named(name), mailbox = emailKey(address), names = headers.get(mailbox) ?? new Set<string>();
      if (key && mailbox) { names.add(key); headers.set(mailbox, names); }
    }
  }
  // Keep the rules for untouched v1/v2 approvals; extending one requires the dashboard's stricter review.
  const people = (peopleLinks?.people ?? []).map(person => peopleLinks?.reviewEvidenceDigest === undefined ?
    { ...person, carriedLegacy: true as const } : person);
  const previousByMember = new Map(people.flatMap((person, index) => person.members.map(member => [memberRef(member), index] as const)));
  const previousFor = (members: ChartMember[]) =>
    [...new Set(members.map(member => previousByMember.get(memberRef(member))).filter(index => index !== undefined))];
  const boundPrevious = contacts.map(contact => previousFor((byContact.get(contact.key) ?? []).flatMap(node =>
    linkEvidence?.get(node.id)?.members ?? [])).filter(index => !people[index].members.some(member => member.source === 'google-contacts')));
  const rows: LinkRow[] = [];
  for (const node of nodes) {
    const linkFacts = linkEvidence?.get(node.id), members = linkFacts?.members;
    const inferredTarget = node.inferredSheetLink || node.reviewableSheetLink ? contactIndex.get(node.sheetContactKey) : undefined;
    let autoJoin: LinkRow['autoJoin'];
    if (node.inferredSheetLink && !node.reviewableSheetLink && node.autoJoinReason && inferredTarget !== undefined && members?.length) {
      const saved = directory[inferredTarget].displayName ?? '', savedKey = fullNameKey(saved);
      const observedName = members.map(member => 'participantName' in member ? member.participantName : null)
        .find(name => name && fullNameKey(name) && fullNameKey(name) !== savedKey) ?? node.label;
      autoJoin = { reason: node.autoJoinReason, text: nameMatchReasonText(node.autoJoinReason, observedName, saved) };
    }
    if ((node.sheetContactKey && inferredTarget === undefined) || node.hidden || node.lastActivity === null || !members?.length ||
      members.some(member => {
        const name = memberAddressEvidence(member);
        if (!name) return false;
        const key = comparableName(name), phone = normalized('phone', name);
        return key === selfLinks?.ownerName || hidden.has(key) || mailOwner.has(mailboxKey(name)) || (phone && phoneOwner.has(phone));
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
    for (const { chat, asOf } of dated) for (const date of graph.activityDatesByChat?.get(chat.id) ?? []) {
      const day = dayOf(date);
      if (day && day <= asOf) days.add(day);
    }
    const refs = members.map(memberRef);
    const needsMailboxReview = refs.some(ref => mailboxReviewRefs.has(ref));
    const observed = new Set<string>();
    const labels = namesByNode.get(node.id), headerNames = new Set<string>(), localParts: string[][] = [];
    for (const member of members) {
      const name = memberAddressEvidence(member);
      const address = observedAddress(name, mailboxKey);
      if (address) observed.add(address);
      const email = name && emailKey(name);
      if (email) {
        const current = headers.get(email);
        if (current?.size === 1) headerNames.add([...current][0]);
        localParts.push(email.split('@')[0].split(/[._+-]+/).filter(token => token.length >= 2));
      }
    }
    const groups = new Set(groupChats(node)), facts = factsFor(node), photo = pairingDigest(node);
    const sameChat = node.chats.some(id => [...labels].some(name => (repeated.get(id)?.get(name) ?? 0) > 1));
    const warnings = sameChat ? ['This name is repeated within a chat. Review the distinct participants.'] :
      [...labels].some(name => chartNames.get(name) > 1) ? ['More than one chart person has this name.'] : [];
    if (!warnings.length && [...labels].some(name => graph.nameMatches?.keptApart.has(name)))
      warnings.push('This full name could not be linked automatically. Review each person separately.');
    if (needsMailboxReview) warnings.push('Gmail mailbox matching conflicts with a saved decision. Review this link again.');
    if (inferredTarget !== undefined && !autoJoin) warnings.push(node.reviewableSheetLink ?
      'This link was previously confirmed.' :
      'Connections linked these records by name alone.');
    const observedKeys = [...observed];
    const exact = observedKeys.map(key => addresses.get(key)).filter(Boolean);
    const exactTargets = exact.map(owners => [...owners].map(key => contactIndex.get(key)).filter(index => index !== undefined));
    const nickname = uniqueShortMatch(labels, name => {
      const parts = nameParts(name);
      return parts ? (sheetBySurname.get(parts[2]) ?? []).filter(match => nicknameMatch(parts[1], match.given)).map(match => match.name) : [];
    });
    const choices = directory.flatMap((contact, index) => {
      if (inferredTarget !== undefined && index !== inferredTarget) return [];
      const name = comparableName(contact.displayName), words = name.split(/[^\p{L}\p{N}]+/u);
      const evidence: string[] = [], cautions: string[] = [];
      const hard = exact.some(owners => !owners.has(contact.sourceKey)) ? 'Exact email or phone points to a different contact.' :
        linkConflict(facts) ?? boundFacts[index].map(other => other.id === node.id ? null : linkConflict(facts, other)).find(Boolean);
      const conflicting = observedKeys.some(key => !contacts[index].normalized.includes(key) &&
        contacts[index].normalized.some(other => other.split(':')[0] === key.split(':')[0]));
      const addressMatch = exact.some(owners => owners.has(contact.sourceKey));
      const shared = exact.some(owners => owners.has(contact.sourceKey) && owners.size > 1);
      const photoMatch = photo && photosByContact[index].has(photo);
      if (photoMatch) evidence.push('Same saved photo pairing');
      if (autoJoin && index === inferredTarget) evidence.push(autoJoin.text);
      else if (nameParts(name) && labels.has(name)) evidence.push('Same normalized name');
      const shortEligible = !hard && !shared && !conflicting && !contact.business && !node.business;
      const given = shortEligible && name === nickname && contact.sheet ?
        contact.displayName?.trim().split(/\s+/u, 1)[0] : undefined;
      if (given) evidence.push(`${nicknameEvidencePrefix}${given}, same last name`);
      if (nameParts(name) && headerNames.has(name)) evidence.push('Saved email display name matches');
      if (shared) evidence.push('Exact email or phone is shared by multiple contacts');
      else if (addressMatch) evidence.push(needsMailboxReview ? 'Same Gmail mailbox' : 'Same email or phone');
      if (!evidence.length && !(node.reviewableSheetLink && inferredTarget === index)) return [];
      if (localParts.some(tokens => tokens.length >= 2 && tokens.every(token => words.includes(token))))
        evidence.push('Email local-part words match');
      const overlap = [...groups].filter(id => groupByContact[index].has(id)).length;
      if (overlap) evidence.push(`In ${overlap === 1 ? 'one of the same group chats' : `${overlap} of the same group chats`}`);
      if (hard) cautions.push(hard);
      else if (conflicting) cautions.push('Observed and saved email or phone differ; verify before linking.');
      if (sheetNames.get(name) > 1) cautions.push('Multiple Sheet contacts have this name.');
      return [{ contact: index, evidence, warnings: cautions, blocked: Boolean(hard),
        strength: addressMatch || photoMatch ? 2 : given ? 1 : 0,
        score: evidence.reduce((score, reason) => score + (reason === 'Same saved photo pairing' ? 8 :
          reason === 'Same normalized name' || reason === 'Saved email display name matches' ? 4 : 1), 0) }];
    }).sort((a, b) => Number(a.blocked) - Number(b.blocked) || b.strength - a.strength || b.score - a.score || a.contact - b.contact)
      .map(({ strength: _strength, score: _score, ...choice }) => choice);
    const latest = dated[0];
    const directDay = dated.find(({ chat }) => chat.kind === 'one-to-one' && chat.members.length === 1)?.day ?? null;
    const displayName = named(node.label);
    const bulkTarget = inferredTarget === undefined && !needsMailboxReview && !graph.nameMatches?.keptApart.has(displayName) &&
      nameParts(displayName) && sheetNames.get(displayName) === 1 &&
      !node.platforms.some(source => sourceNames.get(`${source}|${displayName}`) !== 1) ?
      choices.find(choice => !choice.blocked && !choice.warnings.length &&
        comparableName(contacts[choice.contact].name) === displayName)?.contact ?? null : null;
    rows.push({ id: node.id, key: memberGroupKey(refs),
      trackingKeys: trackingMemberKeys(members, graph.linkCaptureKeys, linkFacts?.trackingAccounts, graph.linkRosterRefs),
      businessTag: nodeBusinessTag(node), label: node.label, day: latest.day, samples: days.size,
      initials: node.initials, photo: photos.get(node.photo), ...(node.nameMissing ? { nameMissing: true as const } : {}),
      activity: latest.chat.kind === 'one-to-one' && latest.chat.members.length === 1 ? 'One-to-one' :
        latest.chat.kind === 'group' || latest.chat.kind === 'shared-email' ? 'Shared activity only on this date' : 'Chat type unknown',
      sources: node.platformLabels, members, facts, warnings, choices, exactTargets, observed: observedKeys, directDay, bulkTarget,
      platform: { gmail: 'Gmail', messenger: 'Messenger', instagram: 'Instagram', groupme: 'GroupMe',
        messages: 'Messages', whatsapp: 'WhatsApp' }[latest.chat.platform],
      ...(needsMailboxReview || inferredTarget !== undefined && !node.reviewableSheetLink && !autoJoin ? { needsDecision: true as const } : {}),
      ...(inferredTarget === undefined ? {} : { inferredTarget }),
      ...(autoJoin ? { autoJoin } : {}),
      ...(node.reviewableSheetLink ? { confirmedMatch: node.reviewableSheetLink } : {}),
      previous: previousFor(members) });
  }
  return { inputs: linkReviewEvidence, draftScope: hashJSON([linkReviewEvidence.reviewEvidenceDigest, peopleLinks?.inputDigest ?? null,
    ...(mailboxReviewRefs.size ? [[...mailboxReviewRefs].sort()] : [])]),
    dataClass: snapshot.dataClass, contacts, boundFacts, boundPrevious, boundObserved, people, rejections: peopleLinks?.rejections ?? [],
    mailboxReviewRefs: [...mailboxReviewRefs], trackingUpgrades: trackingUpgrades(graph),
    rows: rows.sort((a, b) => (b.directDay ?? '').localeCompare(a.directDay ?? '') ||
      b.day.localeCompare(a.day) || b.samples - a.samples || a.key.localeCompare(b.key)) };
}

type LinkPeopleData = NonNullable<ReturnType<typeof prepareLinkPeople>>;
type LinkDecision = LinkRejection & { kind: 'confirmed' | 'rejected'; batch?: number };

// Joined-automatically rows and Sheet-internal duplicates for the Sources page; never written to the Sheet.
function autoJoinSummary(data: LinkPeopleData | null, graph: ConnectionModel, contacts: readonly { sourceKey: string; displayName: string | null }[]) {
  const names = new Map(contacts.map(contact => [contact.sourceKey, contact.displayName ?? '']));
  const items = (data?.rows ?? []).filter(row => row.autoJoin && row.inferredTarget !== undefined).map(row => {
    const contact = data.contacts[row.inferredTarget];
    return { person: row.key, contact: contact.key, label: row.label, contactName: contact.name ?? '', reason: row.autoJoin.reason, text: row.autoJoin.text };
  });
  const duplicates = (graph.nameMatches?.sheetDuplicates ?? []).map(({ contactKeys: [a, b], reason }) => {
    const [first, second] = [names.get(a) ?? '', names.get(b) ?? ''];
    return { names: [first, second] as [string, string], reason, text: nameMatchReasonText(reason, first, second) };
  });
  return { draftScope: data?.draftScope ?? null, byReason: graph.nameMatches?.byReason ?? {}, items, duplicates };
}
type AutoJoinSummary = ReturnType<typeof autoJoinSummary>;

function pendingLinkSuggestions(data: LinkPeopleData | null) {
  let suggested = 0, nicknameSuggestions = 0;
  if (!data) return { suggested, nicknameSuggestions };
  for (const row of data.rows) {
    if (row.confirmedMatch || row.autoJoin) continue;
    const viable = row.choices.filter(choice => !choice.blocked);
    const eligible = viable.filter(choice => !data.rejections.some(rejected =>
      rejected.person === row.key && rejected.contact === data.contacts[choice.contact].key));
    if (eligible.length || row.needsDecision && !viable.length) suggested++;
    if (eligible.some(choice => choice.evidence.some(reason => reason.startsWith(nicknameEvidencePrefix)))) nicknameSuggestions++;
  }
  return { suggested, nicknameSuggestions };
}

function addressConflict(a: string[], b: string[]): boolean {
  return ['email:', 'phone:'].some(prefix => {
    const left = a.filter(key => key.startsWith(prefix)), right = b.filter(key => key.startsWith(prefix));
    return left.length > 0 && right.length > 0 && !left.some(key => right.includes(key));
  });
}

function exactLinkBatch(data: LinkPeopleData, decisions: LinkDecision[], conflict = linkConflict,
  address = addressConflict, eligible: (row: LinkRow, target: number) => boolean = () => true): LinkDecision[] {
  const occupied = new Set([...data.rejections, ...decisions].map(decision => decision.person));
  const pending = new Map(data.rows.map(row => [row.key, row]));
  const regroupedRejections = new Set(data.rejections.filter(rejection => !pending.has(rejection.person)).map(rejection => rejection.contact));
  const byContact = new Map<number, LinkRow[]>();
  for (const row of data.rows) {
    if (row.bulkTarget === null || occupied.has(row.key) || regroupedRejections.has(data.contacts[row.bulkTarget].key) ||
      !eligible(row, row.bulkTarget)) continue;
    const rows = byContact.get(row.bulkTarget) ?? [];
    rows.push(row);
    byContact.set(row.bulkTarget, rows);
  }
  return [...byContact].flatMap(([index, rows]) => {
    const contact = data.contacts[index].key;
    const alreadyConfirmed = decisions.filter(d => d.kind === 'confirmed' && d.contact === contact)
      .map(d => pending.get(d.person));
    const compared = [...rows, ...alreadyConfirmed];
    return rows.flatMap((row): LinkDecision[] => address(row.observed, data.boundObserved[index]) ||
      compared.some(other => other && other !== row &&
        (conflict(row.facts, other.facts) || address(row.observed, other.observed))) ? [] :
      [{ person: row.key, contact, kind: 'confirmed' }]);
  });
}

// Same export path in the offline page and the round-trip tests; no implicit approvals.
function linkPeopleFile(data: LinkPeopleData, decisions: LinkDecision[], confirmedAt: string, ref = memberRef) {
  const people = data.people.map(person => ({ ...person, members: [...person.members] }));
  const rejections = [...data.rejections];
  const mailboxReviewRefs = new Set(data.mailboxReviewRefs);
  const reversedContacts = new Set(decisions.filter(decision => decision.kind === 'rejected' &&
    data.rows.some(row => row.key === decision.person && row.confirmedMatch === 'review')).map(decision => decision.contact));
  const reversed = new Set(data.people.flatMap((person, index) => person.members.some(member =>
    member.source === 'google-contacts' && reversedContacts.has(member.sourceKey)) ? [index] : []));
  const absorbed = new Set(reversed);
  for (const { person, contact, kind } of decisions) {
    const row = data.rows.find(row => row.key === person), index = data.contacts.findIndex(c => c.key === contact);
    const target = data.contacts[index];
    if (!row || !target || (row.inferredTarget !== undefined && row.inferredTarget !== index))
      throw new Error('A draft does not belong to this review.');
    if (kind === 'rejected') {
      rejections.push({ person, contact });
      continue;
    }
    let entry = people.find((p, i) => !absorbed.has(i) && p.members.some(m => m.source === 'google-contacts' && m.sourceKey === contact));
    if (!entry) {
      entry = { displayName: target.name, members: [{ source: 'google-contacts', sourceKey: contact }] };
      people.push(entry);
    }
    const prior = [...row.previous, ...data.boundPrevious[index]].filter(i => !reversed.has(i));
    const members: PersonMember[] = [...row.members, ...prior.flatMap(i => people[i].members)];
    for (const i of prior) if (people[i] !== entry) absorbed.add(i);
    const known = new Set(entry.members.map(ref));
    for (const member of members) {
      const key = ref(member);
      mailboxReviewRefs.delete(key);
      if (!known.has(key)) { entry.members.push(member); known.add(key); }
    }
    delete entry.carriedLegacy;
  }
  const result = { schemaVersion: 3, dataClass: data.dataClass, kind: 'owner-confirmed-people-links',
    confirmedAt, inputs: data.inputs, people: people.filter((_, i) => !absorbed.has(i)), rejections,
    ...(mailboxReviewRefs.size ? { mailboxReviewRefs: [...mailboxReviewRefs] } : {}) };
  if (result.people.length > 500 || result.rejections.length > 10000 || mailboxReviewRefs.size > 10000 ||
      new TextEncoder().encode(JSON.stringify(result)).length > 1024 * 1024)
    throw new Error('This export exceeds the local people-links limit.');
  return result;
}

export { addressConflict, autoJoinSummary, exactLinkBatch, linkConflict, linkPeopleFile, pendingLinkSuggestions, prepareLinkPeople };
export type { AutoJoinSummary, LinkChoice, LinkDecision, LinkPeopleData, LinkRow };
