import { comparableName, displayNaming, emailKey, fullNameKey, mailboxKey, nameParts, normalized } from '../core/identity.ts';
import { hashJSON } from '../core/lib.ts';
import { NICKNAMES, nameMatchReasonText, type NameMatchReason } from '../core/name-variants.ts';
import { instagramHandle, instagramHandleGivenName, instagramHandleMatch, instagramHandleText } from '../core/instagram-handles.ts';
import { initials, memberRef, memberGroupKey, memberChatActivity, observedAddress, exactAddressOwners, reviewContactAllowed, sheetAliasOwner } from '../model/connection-identity.ts';
import type { ChartMember, ConnectionModel, GraphNode, PersonMember, LinkRejection, ReviewPersonKey, SavedLinkRejection } from '../model/connection-types.ts';
import type { LoadedContactImport } from '../model/contact-import.ts';
import { sheetContactsBy, sheetModelAliases, sheetModelContacts } from '../model/preview-sheet.ts';
import { sheetNameKeys } from '../model/sheet-name-details.ts';
import { MAX_STABLE_PEOPLE_LINK_BYTES, packReviewRejections } from '../links/link-files.ts';
import { reviewPersonKey, withReviewIdentity } from '../model/people-review.ts';
import { localDate } from '../core/period.ts';
import { nodeBusinessTag } from './chart-preferences.ts';
import { chartTag } from '../model/decision-keys.ts';
import { connectionPhotoURLs } from './connection-network.ts';
import { formatDay } from './source-freshness.ts';
import { trackingMemberKeys, trackingUpgrades } from './tracking-choice.ts';

interface DistinctFacts { chats: string[]; profiles: string[]; photo: string | null }
interface LinkChoice { contact: number; evidence: string[]; warnings: string[]; blocked: boolean }
interface LinkRow {
  id: string; key: string; businessTag: string; label: string; day: string; samples: number; activity: string; sources: string[];
  legacyKey?: string;
  legacyChatSlots?: boolean;
  members: ChartMember[]; previous: number[]; warnings: string[]; choices: LinkChoice[]; facts: DistinctFacts;
  identity?: ReviewPersonKey;
  rejectedContacts?: string[];
  exactTargets: number[][]; observed: string[];
  inferredTarget?: number;
  // Connections joined this person to `inferredTarget` automatically because the names obviously match.
  // `name` is the chat name that was joined.
  autoJoin?: { reason: NameMatchReason; name: string; text: string; chat?: string };
  rejectionOnly?: true;
  confirmedMatch?: GraphNode['reviewableSheetLink'];
  directDay: string | null; bulkTarget: number | null; platform?: string; needsDecision?: true;
  initials: string; photo?: string; portraitKey?: string; nameMissing?: true; trackingKeys?: string[];
  // Keys this person had before its Instagram usernames took their display names and joined its other entries.
  usernameKeys?: string[];
}

// One key per Instagram username over that username's own entries, as the person was keyed before the username was named.
export function usernameGroupKeys(members: readonly PersonMember[]) {
  const byHandle = new Map<string, string[]>();
  for (const member of members) {
    const handle = member.source === 'instagram' ? instagramHandle(member.participantName) : null;
    if (handle) byHandle.set(handle, [...byHandle.get(handle) ?? [], memberRef(member)]);
  }
  return [...byHandle.values()].map(memberGroupKey);
}

const reviewChoiceKey = (accounts: readonly string[]) => `accounts:${accounts.join('.')}`;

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

function prepareLinkPeople({ snapshot, peopleLinks, selfLinks, observations, gmail, gmailNames, linkReviewEvidence,
  mailboxReviewRefs, savedPeople, savedRejections, reviewAttention = [], sourceGroups, reviewEditsDigest }:
  Pick<LoadedContactImport, 'snapshot' | 'peopleLinks' | 'selfLinks' | 'observations' | 'gmail' | 'gmailNames' | 'googlePhotos' | 'linkReviewEvidence' | 'mailboxReviewRefs'> &
  Partial<Pick<LoadedContactImport, 'savedPeople' | 'savedRejections' | 'reviewAttention' | 'sourceGroups'>> &
  { reviewEditsDigest?: string },
graph: ConnectionModel, localPhotos = false) {
  if (!linkReviewEvidence) return null;
  const { nodes, chats, linkEvidence } = graph;
  const photos = connectionPhotoURLs(graph, localPhotos);
  const mailOwner = new Set([...(selfLinks?.ownerAddresses ?? []), ...(graph.gmailDirect?.owner ?? [])].map(mailboxKey));
  const phoneOwner = new Set((observations?.threads ?? []).flatMap(thread => (thread.participants ?? [])
    .filter(participant => participant.isSelf === true).flatMap(participant => participant.phones.map(phone =>
      normalized('phone', phone) ?? phone.replace(/\D/g, '')))).filter(Boolean));
  const hidden = new Set(selfLinks?.hiddenNames ?? []);
  const modelContacts = sheetModelContacts(snapshot);
  const mergedOwner = sheetAliasOwner(modelContacts, sheetModelAliases(snapshot, modelContacts)?.values(), selfLinks?.ownerName);
  const directory = modelContacts.filter(contact => contact !== mergedOwner &&
    reviewContactAllowed(contact, selfLinks?.ownerName, hidden, { emails: mailOwner, phones: phoneOwner }))
    .sort((a, b) => a.sourceKey < b.sourceKey ? -1 : a.sourceKey === b.sourceKey ? 0 : 1);
  const contacts = directory.map(contact => ({ key: contact.sourceKey, id: contact.id, name: contact.displayName,
    initials: initials(contact.displayName), photo: photos.get(graph.contactPhotos?.get(contact.sourceKey)),
    businessTag: chartTag('', contact.sourceKey),
    addresses: contact.addresses.map(address => address.value),
    normalized: contact.addresses.map(address => observedAddress(address.value, mailboxKey)).filter(Boolean) }));
  const contactIndex = new Map(contacts.map((contact, index) => [contact.key, index]));
  const byChat = new Map(chats.map(chat => [chat.id, chat]));
  const byContact = new Map<string, GraphNode[]>();
  for (const node of nodes) if (node.sheetContactKey) {
    const bound = byContact.get(node.sheetContactKey) ?? [];
    bound.push(node); byContact.set(node.sheetContactKey, bound);
  }
  const factsFor = (node: GraphNode): DistinctFacts => ({
    chats: node.chats.filter(id => ['messenger', 'instagram', 'groupme', 'whatsapp'].includes(byChat.get(id)?.platform)),
    profiles: linkEvidence?.get(node.id)?.profiles ?? [], photo: node.legacyPhotoPairing ?? null
  });
  const boundFacts = contacts.map(contact => (byContact.get(contact.key) ?? []).map(node => ({ id: node.id, ...factsFor(node) })));
  const groupChats = (node: GraphNode) => node.chats.filter(id => byChat.get(id)?.kind === 'group');
  const groupByContact = contacts.map(contact => new Set((byContact.get(contact.key) ?? []).flatMap(groupChats)));

  const named = (name: string | null) => displayNaming(name) === 'named' ? comparableName(name) : null;
  const memberAddressEvidence = (member: ChartMember) =>
    member.source === 'gmail' ? member.address : member.source === 'groupme' ? null :
      member.source === 'whatsapp' ? member.phone : member.participantName;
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
  const sheetIdentityNames = directory.map(contact => sheetNameKeys(contact));
  const sheetIdentityCounts = countNames(sheetIdentityNames);
  const sheetFirstNames = countNames(directory.filter(contact => contact.sheet).map(contact => {
    const key = fullNameKey(contact.displayName);
    return key ? [key.split(' ')[0]] : [];
  }));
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
  const accountsByRef: Record<string, string> = Object.create(null);
  for (const { accounts } of linkEvidence?.values() ?? []) for (const [member, account] of accounts) {
    const ref = memberRef(member);
    accountsByRef[ref] = !Object.hasOwn(accountsByRef, ref) || accountsByRef[ref] === account ? account : null;
  }
  // Keep the rules for untouched v1/v2 approvals; extending one requires the dashboard's stricter review.
  const people = peopleLinks?.stableReview ? peopleLinks.people : (peopleLinks?.people ?? []).map(person => withReviewIdentity(
    peopleLinks?.reviewEvidenceDigest ? person : { ...person, carriedLegacy: true },
    member => accountsByRef[memberRef(member)], sourceGroups));
  const persisted = savedPeople ?? people;
  const bySource = sheetContactsBy(snapshot, 'sourceKey');
  const contactAliases: Record<string, string> = Object.fromEntries((snapshot.sheet?.aliases ?? [])
    .map(({ sourceKey }) => [sourceKey, bySource.get(sourceKey).sourceKey]));
  const groupsOf = (person: typeof people[number]) => person.identity ? person.together ?? [person.identity.accounts] : [];
  const pairKey = (person: typeof people[number], accounts: string[]) => {
    const contact = person.members.find(member => member.source === 'google-contacts')?.sourceKey;
    return JSON.stringify([memberGroupKey(accounts), contactAliases[contact] ?? contact]);
  };
  const active = new Set(people.flatMap(person => groupsOf(person).map(group => pairKey(person, group))));
  const applied: number[] = [];
  const previousByAccount = new Map<string, number[]>();
  persisted.forEach((person, index) => {
    const groups = groupsOf(person).filter(group => active.has(pairKey(person, group)));
    if (!groups.length) return;
    applied.push(index);
    for (const key of groups.flat()) {
      const indexes = previousByAccount.get(key) ?? [];
      indexes.push(index);
      previousByAccount.set(key, indexes);
    }
  });
  const previousFor = (members: Iterable<ChartMember>, accounts: Iterable<string> = []) =>
    [...new Set([...accounts, ...[...members].map(memberRef)].flatMap(key => previousByAccount.get(key) ?? []))];
  const boundPrevious = contacts.map(contact => previousFor((byContact.get(contact.key) ?? []).flatMap(node =>
    linkEvidence?.get(node.id)?.members ?? []), (byContact.get(contact.key) ?? []).flatMap(node =>
    [...linkEvidence?.get(node.id)?.accounts.values() ?? []]))
    .filter(index => !persisted[index].members.some(member => member.source === 'google-contacts')));
  const rows: LinkRow[] = [];
  for (const node of nodes) {
    const linkFacts = linkEvidence?.get(node.id), members = linkFacts?.members;
    const inferredTarget = node.inferredSheetLink || node.reviewableSheetLink ? contactIndex.get(node.sheetContactKey) : undefined;
    const variants = (node.autoJoinVariants ?? []).flatMap(variant => {
      const included = new Set(variant.refs);
      const accounts = [...linkFacts?.accounts ?? []].flatMap(([member, account]) =>
        account && included.has(memberRef(member)) ? [account] : []);
      return accounts.length ? [{ ...variant, accounts }] : [];
    });
    const primaryVariant = variants[0];
    let autoJoin: LinkRow['autoJoin'];
    const autoJoinReason = primaryVariant?.reason ?? (!node.autoJoinVariants?.length ? node.autoJoinReason : undefined);
    if (node.inferredSheetLink && !node.reviewableSheetLink && autoJoinReason && inferredTarget !== undefined && members?.length) {
      const saved = directory[inferredTarget].displayName ?? '';
      const observedName = primaryVariant?.label ?? members.map(member => 'participantName' in member ? member.participantName : null)
        .find(name => name && fullNameKey(name) && name.trim() !== saved.trim()) ?? node.label;
      autoJoin = { reason: autoJoinReason, name: observedName, text: nameMatchReasonText(autoJoinReason, observedName, saved) };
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
      if (!chat) return [];
      const snapshot = graph.latestSnapshotDays?.get(id) ?? chat.asOf;
      const activity = chat.sharedGroupActivity ? memberChatActivity(chat, node.id, snapshot) : { at: chat.memberDatesOnly ?
        chat.groupActivity?.members.find(([id]) => id === node.id)?.[1] ?? null : chat.latest, snapshot };
      const asOf = activity?.snapshot;
      const day = activity && 'sourceLocalDay' in activity && activity.sourceLocalDay ? activity.at?.slice(0, 10) : dayOf(activity?.at ?? null);
      return day && asOf && day <= asOf && !chat.memberDatesUnknown ? [{ chat, day, asOf }] : [];
    }).sort((a, b) => b.day.localeCompare(a.day) ||
      Number(b.chat.kind === 'one-to-one') - Number(a.chat.kind === 'one-to-one'));
    if (!dated.length) continue;
    const days = new Set(dated.map(entry => entry.day));
    for (const { chat, asOf } of dated) for (const date of chat.memberDatesOnly ? [] : graph.activityDatesByChat?.get(chat.id) ?? []) {
      if (chat.sharedGroupActivity && !chat.sharedGroupActivity.members.includes(node.id)) continue;
      const day = dayOf(date);
      if (day && day <= (chat.sharedGroupActivity?.snapshot ?? asOf)) days.add(day);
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
    const groups = new Set(groupChats(node)), facts = factsFor(node);
    const normalizedLabels = new Set([...labels].map(fullNameKey).filter(Boolean));
    const sameChat = node.chats.some(id => [...labels].some(name => (repeated.get(id)?.get(name) ?? 0) > 1));
    const warnings = sameChat ? ['This name is repeated within a chat. Review the distinct participants.'] :
      [...labels].some(name => chartNames.get(name) > 1) ? ['More than one chart person has this name.'] : [];
    if (!node.reviewableSheetLink && !warnings.length && [...labels].some(name => graph.nameMatches?.keptApart.has(name)))
      warnings.push('People with this name are kept separate.');
    if (needsMailboxReview) warnings.push('Gmail mailbox matching conflicts with a saved decision. Review this link again.');
    const observedKeys = [...observed];
    const exact = observedKeys.map(key => addresses.get(key)).filter(Boolean);
    const exactTargets = exact.map(owners => [...owners].map(key => contactIndex.get(key)).filter(index => index !== undefined));
    const nickname = uniqueShortMatch(labels, name => {
      const parts = nameParts(name);
      return parts ? (sheetBySurname.get(parts[2]) ?? []).filter(match => nicknameMatch(parts[1], match.given)).map(match => match.name) : [];
    });
    const handle = node.platforms.every(platform => platform === 'instagram') ? instagramHandle(node.label) : null;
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
      const primaryKey = fullNameKey(contact.displayName);
      if (autoJoin && index === inferredTarget) evidence.push(autoJoin.text);
      else if (nameParts(name) && labels.has(name) || primaryKey && normalizedLabels.has(primaryKey)) evidence.push('Same normalized name');
      else if ([...sheetIdentityNames[index]].some(key => key !== primaryKey && normalizedLabels.has(key)))
        evidence.push('Saved Sheet alias matches');
      const shortEligible = !hard && !shared && !conflicting && !contact.business && !node.business;
      const given = shortEligible && name === nickname && contact.sheet ?
        contact.displayName?.trim().split(/\s+/u, 1)[0] : undefined;
      if (given) evidence.push(`${nicknameEvidencePrefix}${given}, same last name`);
      const handleMatch = handle && contact.sheet && !(autoJoin && index === inferredTarget) ? instagramHandleMatch(handle,
        sheetIdentityNames[index], contact.addresses.filter(address => address.type === 'email').map(address => address.value)) : null;
      if (handleMatch) evidence.push(instagramHandleText(handleMatch));
      else if (handle && contact.sheet && primaryKey && !(autoJoin && index === inferredTarget)) {
        const first = primaryKey.split(' ')[0];
        if (sheetFirstNames.get(first) === 1 && instagramHandleGivenName(handle, first))
          evidence.push('Instagram username contains this first name, and no other Sheet contact has it');
      }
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
      if (sheetNames.get(name) > 1 || [...normalizedLabels].some(key =>
        sheetIdentityNames[index].has(key) && sheetIdentityCounts.get(key) > 1))
        cautions.push('Multiple Sheet contacts have this name.');
      return [{ contact: index, evidence, warnings: cautions, blocked: Boolean(hard),
        strength: addressMatch ? 2 : given ? 1 : 0,
        score: evidence.reduce((score, reason) => score +
          (reason === 'Same normalized name' || reason === 'Saved email display name matches' ? 4 : 1), 0) }];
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
    // Not the same on an automatic variant join separates only the accounts that join added.
    const identity = reviewPersonKey(primaryVariant?.accounts ?? linkFacts.accounts.values(), sourceGroups);
    const legacyKey = memberGroupKey(primaryVariant?.refs ?? refs);
    const usernameKeys = usernameGroupKeys(members ?? []).filter(alias => alias !== legacyKey);
    rows.push({ id: node.id, key: identity.accounts.length ? reviewChoiceKey(identity.accounts) : legacyKey, legacyKey, identity,
      ...(usernameKeys.length ? { usernameKeys } : {}),
      trackingKeys: trackingMemberKeys(members, graph.linkCaptureKeys, linkFacts.trackingAccounts, graph.linkRosterRefs, graph.legacyTrackingKeys),
      businessTag: nodeBusinessTag(node), label: node.label, day: latest.day, samples: days.size,
      ...(node.rejectedSheetLinks ? { rejectedContacts: node.rejectedSheetLinks } : {}),
      initials: node.initials, photo: photos.get(node.photo), portraitKey: node.portraitKey, ...(node.nameMissing ? { nameMissing: true as const } : {}),
      activity: latest.chat.kind === 'one-to-one' && latest.chat.members.length === 1 ? 'One-to-one' :
        latest.chat.kind === 'group' || latest.chat.kind === 'shared-email' ? 'Shared activity only on this date' : 'Chat type unknown',
      sources: node.platformLabels, members, facts, warnings, choices, exactTargets, observed: observedKeys, directDay, bulkTarget,
      platform: { gmail: 'Gmail', messenger: 'Messenger', instagram: 'Instagram', groupme: 'GroupMe',
        messages: 'Messages', whatsapp: 'WhatsApp' }[latest.chat.platform],
      ...(needsMailboxReview || inferredTarget !== undefined && !node.reviewableSheetLink && !autoJoin ? { needsDecision: true as const } : {}),
      ...(inferredTarget === undefined ? {} : { inferredTarget }),
      ...(autoJoin ? { autoJoin } : {}),
      ...(node.reviewableSheetLink ? { confirmedMatch: node.reviewableSheetLink } : {}),
      previous: previousFor(members, identity.accounts) });
    if (autoJoin && inferredTarget !== undefined) for (const { label, reason, refs, accounts } of variants.slice(1)) {
      const identity = reviewPersonKey(accounts, sourceGroups);
      const legacyKey = memberGroupKey(refs);
      const key = identity.accounts.length ? reviewChoiceKey(identity.accounts) : legacyKey;
      rows.push({ id: `${node.id}-${legacyKey}`, key, legacyKey,
        legacyChatSlots: refs.some(ref => /^(?:snapshot|messenger|instagram|messages)\|/.test(ref)),
        identity, rejectionOnly: true, inferredTarget,
        autoJoin: { name: label, reason, text: nameMatchReasonText(reason, label, directory[inferredTarget].displayName ?? '') },
        label, businessTag: nodeBusinessTag(node), initials: initials(label), day: latest.day, samples: 0,
        activity: 'Joined automatically', sources: node.platformLabels, members: [], facts: { chats: [], profiles: [], photo: null },
        warnings: [], choices: [], exactTargets: [], observed: [], directDay: null, bulkTarget: null, previous: [] });
    }
  }
  for (const { account, chatId, contactKey, label, reason } of graph.messagesTitleNameJoins ?? []) {
    const index = contactIndex.get(contactKey), chat = byChat.get(chatId);
    if (index === undefined || !chat) continue;
    const node = byContact.get(contactKey)?.find(node => chat.members.includes(node.id));
    if (!node || node.hidden || node.business) continue;
    const identity = reviewPersonKey([account]);
    const day = dayOf(chat.latest) ?? '';
    const chatLabel = day ? `${chat.label} · ${formatDay(day)}` : chat.label;
    rows.push({ id: node.id, key: identity.person, identity, rejectionOnly: true, inferredTarget: index,
      autoJoin: { name: label, reason, text: `Google Messages group: ${chatLabel}`, chat: chatLabel },
      label, businessTag: nodeBusinessTag(node), initials: initials(label), day, samples: chat.latest ? 1 : 0,
      activity: 'Shared activity', sources: node.platformLabels, members: [], facts: { chats: [], profiles: [], photo: null },
      warnings: [], choices: [], exactTargets: [], observed: [], directDay: null, bulkTarget: null, previous: [] });
  }
  const activeRejections = (peopleLinks?.rejections ?? []).map(row => ({ ...row, contact: contactAliases[row.contact] ?? row.contact }));
  // Choices a build already merged from the edit store never reappear as drafts: their page gets a fresh scope.
  return { inputs: linkReviewEvidence, draftScope: hashJSON(['review-accounts', linkReviewEvidence.reviewEvidenceDigest, peopleLinks?.inputDigest ?? null,
    ...(mailboxReviewRefs.size ? [[...mailboxReviewRefs].sort()] : []), ...(reviewEditsDigest ? [reviewEditsDigest] : [])]),
    dataClass: snapshot.dataClass, contacts, boundFacts, boundPrevious, boundObserved, people, savedPeople: persisted, applied, accountsByRef,
    contactAliases, rejections: savedRejections ?? peopleLinks?.rejections ?? [], activeRejections, reviewAttention,
    mailboxReviewRefs: [...mailboxReviewRefs], trackingUpgrades: trackingUpgrades(graph),
    rows: rows.sort((a, b) => (b.directDay ?? '').localeCompare(a.directDay ?? '') ||
      b.day.localeCompare(a.day) || b.samples - a.samples || a.key.localeCompare(b.key)) };
}

type LinkPeopleData = NonNullable<ReturnType<typeof prepareLinkPeople>>;
type LinkDecision = LinkRejection & { kind: 'confirmed' | 'rejected'; batch?: number };

// Joined-automatically rows and Sheet-internal duplicates for the Sources page; never written to the Sheet.
function autoJoinSummary(data: LinkPeopleData | null, graph: ConnectionModel,
  contacts: readonly { sourceKey: string; displayName: string | null; id: string }[]) {
  const byKey = new Map(contacts.map(contact => [contact.sourceKey, contact]));
  const items = (data?.rows ?? []).filter(row => row.autoJoin && row.inferredTarget !== undefined).map(row => {
    const contact = data.contacts[row.inferredTarget];
    const { name: label, reason, text, chat } = row.autoJoin;
    return { person: row.key, contact: contact.key, label, contactName: contact.name ?? '', reason, text, ...(chat ? { chat } : {}) };
  });
  const duplicates = (graph.nameMatches?.sheetDuplicates ?? []).map(({ contactKeys: [a, b], reason, obvious }) => {
    const [first, second] = [byKey.get(a)?.displayName ?? '', byKey.get(b)?.displayName ?? ''];
    const text = reason === 'same-phone' ? 'Same phone number' : reason === 'same-email' ? 'Same email address' :
      nameMatchReasonText(reason, first, second);
    return { names: [first, second] as [string, string],
      rowIds: [byKey.get(a)?.id ?? '', byKey.get(b)?.id ?? ''] as [string, string], reason, obvious, text };
  });
  const byReason = { ...graph.nameMatches?.byReason };
  // The graph counts one reason per joined person; each separately reversible alias row adds its own.
  const nodeReasons = new Map(graph.nodes.map(node => [node.id, node.autoJoinReason]));
  const count = (reason: NameMatchReason, delta: number) => { byReason[reason] = (byReason[reason] ?? 0) + delta; };
  for (const row of data?.rows ?? []) {
    if (!row.autoJoin) continue;
    const counted = nodeReasons.get(row.id);
    if (row.rejectionOnly) count(row.autoJoin.reason, 1);
    else if (counted && counted !== row.autoJoin.reason && byReason[counted]) {
      count(counted, -1);
      count(row.autoJoin.reason, 1);
    }
  }
  return { draftScope: data?.draftScope ?? null, byReason, items, duplicates };
}
type AutoJoinSummary = ReturnType<typeof autoJoinSummary>;

function packLinkPeopleData<T extends LinkPeopleData>(data: T) {
  const { rejections, activeRejections, ...rest } = data;
  return { ...rest, rejections: packReviewRejections(rejections), activeRejections: packReviewRejections(activeRejections) };
}

type PackedLinkPeopleData = ReturnType<typeof packLinkPeopleData>;

function unpackLinkPeopleData(data: PackedLinkPeopleData): LinkPeopleData {
  // Keep the embedded decoder free of transpiler helpers; page references point directly to inline evidence.
  const [rejections, activeRejections] = [data.rejections, data.activeRejections].map(
    (rows: ReturnType<typeof packReviewRejections>) => rows.map(row =>
      'identityFrom' in row ? { ...rows[row.identityFrom], contact: row.contact } : row));
  return { ...data, rejections, activeRejections };
}

function rejectionMatches(rejection: SavedLinkRejection, row: Pick<LinkRow, 'key' | 'identity' | 'rejectedContacts'>) {
  return rejection.accounts ? row.rejectedContacts?.includes(rejection.contact) ||
    rejection.accounts.every(account => row.identity?.accounts.includes(account)) : rejection.person === row.key;
}
function linkPeopleQueueRows(rows: LinkRow[]): LinkRow[] {
  return rows.filter(row => !row.confirmedMatch && !row.autoJoin);
}

function pendingLinkRows(data: LinkPeopleData) {
  return linkPeopleQueueRows(data.rows).flatMap(row => {
    const viable = row.choices.filter(choice => !choice.blocked);
    const eligible = viable.filter(choice => !data.activeRejections.some(rejected =>
      rejectionMatches(rejected, row) && rejected.contact === data.contacts[choice.contact].key));
    return eligible.length || row.needsDecision && !viable.length ? [{ row, eligible }] : [];
  });
}

function pendingLinkSuggestions(data: LinkPeopleData | null) {
  let suggested = 0, nicknameSuggestions = 0;
  if (!data) return { suggested, nicknameSuggestions };
  for (const { eligible } of pendingLinkRows(data)) {
    suggested++;
    if (eligible.some(choice => choice.evidence.some(reason => reason.startsWith(nicknameEvidencePrefix)))) nicknameSuggestions++;
  }
  return { suggested, nicknameSuggestions };
}

// The pending Review links rows every page needs to keep its count in step with the owner's saved link choices.
type LinkReviewItems = { drafts: string; tracking: string; upgrades: Record<string, string>; fixed: number;
  rows: [key: string, businessTag: string, inferredContact: string | null, trackingKeys: string[]][] };
function linkReviewItems(data: LinkPeopleData | null, trackingScope: string, fixed: number): LinkReviewItems | undefined {
  if (!data) return undefined;
  const rows = pendingLinkRows(data).map(({ row }): LinkReviewItems['rows'][number] => [row.key, row.businessTag,
    row.inferredTarget === undefined ? null : data.contacts[row.inferredTarget].key, row.trackingKeys ?? []]);
  const keys = new Set(rows.flatMap(row => row[3]));
  return { drafts: 'heartbeat.linkPeople.v1:' + data.draftScope, tracking: trackingScope, fixed, rows,
    upgrades: Object.fromEntries(Object.entries(data.trackingUpgrades).filter(([, key]) => keys.has(key))) };
}

function addressConflict(a: string[], b: string[]): boolean {
  return ['email:', 'phone:'].some(prefix => {
    const left = a.filter(key => key.startsWith(prefix)), right = b.filter(key => key.startsWith(prefix));
    return left.length > 0 && right.length > 0 && !left.some(key => right.includes(key));
  });
}

function exactLinkBatch(data: LinkPeopleData, decisions: LinkDecision[], conflict = linkConflict,
  address = addressConflict, eligible: (row: LinkRow, target: number) => boolean = () => true): LinkDecision[] {
  const occupied = new Set(decisions.map(decision => decision.person));
  const rejected = data.activeRejections;
  const pending = new Map(data.rows.map(row => [row.key, row]));
  const regroupedRejections = new Set(rejected.filter(rejection => !rejection.accounts && !pending.has(rejection.person))
    .map(rejection => rejection.contact));
  const byContact = new Map<number, LinkRow[]>();
  for (const row of data.rows) {
    if (row.bulkTarget === null || occupied.has(row.key) || rejected.some(rejection => rejectionMatches(rejection, row)) ||
      regroupedRejections.has(data.contacts[row.bulkTarget].key) ||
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

// Embedded via toString(); named local functions can introduce esbuild's out-of-scope __name helper.
function linkPeopleFile(data: LinkPeopleData, decisions: LinkDecision[], confirmedAt: string,
  { ref, pack, maxBytes } = { ref: memberRef, pack: packReviewRejections, maxBytes: MAX_STABLE_PEOPLE_LINK_BYTES }) {
  const aliases = data.contactAliases;
  const people = [...data.savedPeople];
  const originalAnchors = people.map(person => person.members.find(member => member.source === 'google-contacts')?.sourceKey);
  const anchors = originalAnchors.map(key => key === undefined ? key : aliases[key] ?? key);
  const rejections = [...data.rejections];
  const mailboxReviewRefs = new Set(data.mailboxReviewRefs);
  const reversed = new Set<number>();
  for (const decision of decisions) if (decision.kind === 'rejected') {
    const row = data.rows.find(r => r.key === decision.person && r.confirmedMatch === 'review');
    if (!row) continue;
    for (const index of row.previous) {
      const p = people[index];
      if (anchors[index] !== decision.contact || !p.identity) continue;
      const groups = p.carriedLegacy ? [p.identity.accounts] : p.together ?? [p.identity.accounts];
      const remaining = groups.filter(group => group.some(account => !row.identity.accounts.includes(account)));
      if (remaining.length === groups.length) continue;
      if (!remaining.length) reversed.add(index);
      else {
        const accounts = remaining.flat().sort();
        const members = p.members.filter(member => {
          const known = data.accountsByRef[ref(member)];
          return !known || accounts.includes(known);
        });
        // Unavailable members' refs are retained; the account keys decide which groups can apply.
        people[index] = { ...p, members: members.length >= 2 ? members : p.members,
          identity: { accounts }, together: remaining.length > 1 ? remaining : undefined };
      }
    }
  }
  const absorbed = new Set(reversed);
  for (const { person, contact, kind } of decisions) {
    const row = data.rows.find(row => row.key === person), index = data.contacts.findIndex(c => c.key === contact);
    const target = data.contacts[index];
    if (!row?.identity?.accounts.length || !target || (row.inferredTarget !== undefined && row.inferredTarget !== index) ||
      (row.rejectionOnly && kind !== 'rejected'))
      throw new Error('A draft does not belong to this review.');
    if (kind === 'rejected') {
      if (!rejections.some(saved => saved.person === row.identity.person && (aliases[saved.contact] ?? saved.contact) === contact))
        rejections.push({ ...row.identity, contact, label: row.label });
      continue;
    }
    // An explicit new match for the same account set replaces an earlier held match, even to a different contact.
    for (const [i, anchor] of anchors.entries()) {
      const accounts = people[i].identity?.accounts;
      if ((anchor === contact || !data.applied.includes(i)) && accounts?.length === row.identity.accounts.length &&
        accounts.every(account => row.identity.accounts.includes(account))) absorbed.add(i);
    }
    for (const i of row.previous) {
      const p = people[i];
      if (anchors[i] === contact && p.identity?.accounts.every(account => row.identity.accounts.includes(account))) absorbed.add(i);
    }
    for (let i = rejections.length - 1; i >= 0; i--) {
      const saved = rejections[i];
      if ((aliases[saved.contact] ?? saved.contact) === contact && (saved.person === row.key ||
        saved.accounts?.every(account => row.identity.accounts.includes(account)))) rejections.splice(i, 1);
    }
    const prior = [...new Set([...row.previous, ...data.boundPrevious[index],
      ...data.applied.filter(i => people[i].carriedLegacy && anchors[i] === contact)])]
      // A separate confirmation must not move a legacy approval off an alias that Undo can restore.
      .filter(i => !absorbed.has(i) && people[i].carriedLegacy && anchors[i] === originalAnchors[i]);
    const groups = [...(row.identity.together ?? [row.identity.accounts])];
    const accounts = new Set(row.identity.accounts);
    const members = new Map(row.members.map(member => [ref(member), member]));
    for (const i of prior) {
      const saved = people[i].identity;
      const current = saved && data.people.find(p => p.identity?.accounts.length === saved.accounts.length &&
        p.identity.accounts.every(account => saved.accounts.includes(account)) &&
        p.members.find(m => m.source === 'google-contacts')?.sourceKey === anchors[i]);
      if (!current?.identity) throw new Error('An earlier link is missing its source account.');
      for (const group of current.together ?? [current.identity.accounts]) {
        const added = group.filter(account => !accounts.has(account));
        if (added.length) { groups.push(added); added.forEach(account => accounts.add(account)); }
      }
      for (const member of current.members) if (member.source !== 'google-contacts') members.set(ref(member), member);
      absorbed.add(i);
    }
    for (const key of members.keys()) mailboxReviewRefs.delete(key);
    people.push({
      displayName: target.name, members: [{ source: 'google-contacts', sourceKey: contact }, ...members.values()],
      identity: { accounts: [...accounts].sort() }, ...(groups.length > 1 ? { together: groups } : {})
    });
  }
  const result = { schemaVersion: 4, dataClass: data.dataClass, kind: 'owner-confirmed-people-links',
    confirmedAt, people: people.filter((_, i) => !absorbed.has(i)), rejections: pack(rejections),
    ...(mailboxReviewRefs.size ? { mailboxReviewRefs: [...mailboxReviewRefs] } : {}) };
  if (result.people.length > 500 || result.rejections.length > 10000 || mailboxReviewRefs.size > 10000 ||
      new TextEncoder().encode(JSON.stringify(result)).length > maxBytes)
    throw new RangeError('Too many links to download at once.');
  return result;
}

export { addressConflict, autoJoinSummary, exactLinkBatch, linkConflict, linkPeopleFile, linkPeopleQueueRows, linkReviewItems,
  pendingLinkSuggestions, prepareLinkPeople, packLinkPeopleData, rejectionMatches, reviewChoiceKey, unpackLinkPeopleData };
export type { AutoJoinSummary, LinkChoice, LinkDecision, LinkPeopleData, LinkReviewItems, LinkRow, PackedLinkPeopleData };
