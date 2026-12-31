import { chatReviewNameKey, hasOwnerPhone, legacyChatReviewKey, memberGroupKey, memberRef,
  metaChatMember, participantKey, reviewAccountKey } from './connection-identity.ts';
import type { ChartMember, ConfirmedPerson, ConnectionModel, MuseSource, PeopleLinks, ReviewPersonKey } from './connection-types.ts';
import type { SavedContact } from '../core/identity.ts';
import { hashJSON } from '../core/lib.ts';
import { deduplicateMuseChats, type MuseRecency } from '../links/messages-observations.ts';

interface ReviewAttention {
  kind: 'Confirmation' | 'Rejection';
  label: string;
  reason: 'missing-contact' | 'missing-person' | 'unverified-person' | 'split-person' | 'conflict';
}

function reviewPersonKey(accounts: Iterable<string>, sourceGroups?: ReadonlyMap<string, string>): ReviewPersonKey {
  const keys = [...new Set(accounts)].sort();
  const groups = new Map<string, string[]>();
  if (sourceGroups) for (const key of keys) {
    const node = sourceGroups.get(key) ?? key;
    const group = groups.get(node) ?? [];
    group.push(key);
    groups.set(node, group);
  }
  return { person: memberGroupKey(keys), accounts: keys, ...(groups.size > 1 ? { together: [...groups.values()] } : {}) };
}

function withReviewIdentity(person: ConfirmedPerson, accountOf: (member: ChartMember) => string | null | undefined,
  sourceGroups?: ReadonlyMap<string, string>): ConfirmedPerson {
  if (person.identity) return person;
  const { accounts, together } = reviewPersonKey(person.members.flatMap(member =>
    member.source === 'google-contacts' ? [] : [accountOf(member) ?? reviewAccountKey(member)]), sourceGroups);
  return { ...person, identity: { accounts }, ...(together ? { together } : {}) };
}

function reviewIndex(graph: ConnectionModel) {
  const byRef = new Map<string, { account: string; node: string } | null>();
  const byAccount = new Map<string, { nodes: Set<string>; members: Map<string, ChartMember> }>();
  const byLegacyKey = new Map<string, (ReviewPersonKey & { label: string }) | null>();
  const byNode = new Map(graph.nodes.map(node => [node.id, node]));
  for (const [node, { members, accounts }] of graph.linkEvidence ?? []) {
    const person = byNode.get(node);
    for (const [member, account] of accounts) {
      const ref = memberRef(member);
      const known = byRef.get(ref);
      if (known === undefined) byRef.set(ref, { account, node });
      else if (known && (known.account !== account || known.node !== node)) byRef.set(ref, null);
      if (person?.hidden || person?.isOwner || !account) continue;
      const facts = byAccount.get(account) ?? { nodes: new Set<string>(), members: new Map<string, ChartMember>() };
      facts.nodes.add(node);
      facts.members.set(ref, member);
      byAccount.set(account, facts);
    }
    if (person && accounts.size) {
      const remember = (refs: string[], keys: Iterable<string>) => {
        const legacyKey = memberGroupKey(refs), identity = reviewPersonKey(keys);
        const prior = byLegacyKey.get(legacyKey);
        if (prior === undefined) byLegacyKey.set(legacyKey, { ...identity, label: person.label });
        else if (prior && prior.person !== identity.person) byLegacyKey.set(legacyKey, null);
      };
      remember(members.map(memberRef), accounts.values());
      for (const { refs } of person.autoJoinVariants ?? []) {
        const variants = new Set(refs);
        const keys = [...accounts].flatMap(([member, key]) => variants.has(memberRef(member)) ? [key] : []);
        if (keys.length) remember(refs, keys);
      }
    }
  }
  return { byRef, byAccount, byLegacyKey };
}

function migrateReviewLinks(links: PeopleLinks, baseline: ConnectionModel, applied: ConnectionModel,
  mailboxReviewRefs: Set<string>, { activeRejections, legacyRejectionKeys }: {
    activeRejections: PeopleLinks['rejections'];
    // Receives the pinned roster's accounts for each legacy rejection key; never part of the saved file.
    legacyRejectionKeys?: Map<string, string[]>;
  }) {
  const before = reviewIndex(baseline), after = reviewIndex(applied);
  const sourceGroups = groupsByAccount(before.byAccount);
  const people = links.people.map(person => withReviewIdentity(person, member => {
    const ref = memberRef(member);
    return (before.byRef.has(ref) ? before.byRef.get(ref) : after.byRef.get(ref))?.account;
  }, sourceGroups));
  const identities = new Map<string, ReviewPersonKey & { label: string }>();
  const active = new Set((activeRejections ?? []).map(rejectionKey));
  const rejections = (links.rejections ?? []).map(rejection => {
    if (!active.has(rejectionKey(rejection))) return { person: rejection.person, contact: rejection.contact };
    const saved = identities.get(rejection.person);
    if (saved) return { ...rejection, ...saved };
    const known = after.byLegacyKey.has(rejection.person) ? after.byLegacyKey.get(rejection.person) : before.byLegacyKey.get(rejection.person);
    if (!known) return rejection;
    const stable = { ...reviewPersonKey(known.accounts, sourceGroups), label: known.label };
    identities.set(rejection.person, stable);
    return { ...rejection, ...stable };
  });
  for (const [legacy, stable] of identities) legacyRejectionKeys?.set(legacy, stable.accounts);
  return { schemaVersion: 4 as const, dataClass: 'private', kind: 'owner-confirmed-people-links',
    confirmedAt: links.confirmedAt, people: coalesceConfirmations(people), rejections: coalesceRejections(rejections),
    ...(mailboxReviewRefs.size ? { mailboxReviewRefs: [...mailboxReviewRefs] } : {}) };
}

function groupsByAccount(byAccount: ReturnType<typeof reviewIndex>['byAccount']) {
  return new Map([...byAccount].flatMap(([account, { nodes }]) => nodes.size === 1 ? [[account, [...nodes][0]] as const] : []));
}

function reviewSourceGroups(graph: ConnectionModel) {
  return groupsByAccount(reviewIndex(graph).byAccount);
}

type ReviewedMuse = Pick<MuseSource, 'records'> & { source: MuseSource['source'] | 'whatsapp' };

function reviewAccountResolver(graph: ConnectionModel, reviewedMuse: readonly ReviewedMuse[] = []) {
  const { byAccount } = reviewIndex(graph);
  const names = graph.reviewNameAccounts;
  const legacy = new Map<string, string>(), ambiguous = new Set<string>();
  for (const snapshot of reviewedMuse) {
    const { source, records } = snapshot;
    if (source !== 'messenger' && source !== 'instagram') continue;
    for (const { reportedChatId, participants } of records) {
      if (!reportedChatId) continue;
      const counts = new Map<string, number>();
      for (const { name } of participants) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
      participants.forEach(({ name, id }, participantIndex) => {
        if (!name) return;
        const member = { source, reportedChatId, participantIndex, participantName: name };
        if (id !== null || counts.get(name) !== 1) { ambiguous.add(legacyChatReviewKey(member)); return; }
        legacy.set(legacyChatReviewKey(member), chatReviewNameKey(member));
      });
    }
    if (!('retrievedAt' in snapshot)) continue;
    // Before chat-name keys, a daily capture keyed an ID-less slot by that capture; rebuild that exact key from the retained export.
    deduplicateMuseChats([snapshot as MuseRecency])[0].records.forEach((record, index) => {
      if (!record.reportedChatId || record.reportedChatId.startsWith('local-') || !record.museReviewSlots) return;
      const counts = new Map<string, number>();
      for (const { name } of record.participants) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
      record.participants.forEach(({ name, id }, position) => {
        if (!name || !record.museReviewSlots?.[position]) return;
        const member = metaChatMember(source, record, position, index);
        const key = hashJSON([memberRef(member), name]);
        if (id !== null || counts.get(name) !== 1) { ambiguous.add(key); return; }
        const nameKey = chatReviewNameKey(member);
        if (nameKey) legacy.set(key, nameKey);
      });
    });
  }
  // An unchanged ID-less native export slot carries its v4 slot hash unless the reviewed roster made it ambiguous.
  for (const [slot, name] of graph.reviewNativeSlots ?? []) {
    if (name && !legacy.has(slot) && !ambiguous.has(slot)) legacy.set(slot, name);
  }
  return (key: string) => {
    const capture = graph.reviewCaptureAccounts?.get(key);
    if (capture !== undefined) return capture && byAccount.has(capture) ? capture : null;
    const name = legacy.get(key) ?? key;
    if (names?.has(name)) {
      const account = names.get(name);
      return account && byAccount.has(account) ? account : null;
    }
    return byAccount.has(key) ? key : null;
  };
}

function translatedGroups(groups: readonly string[][], resolve: (key: string) => string | null) {
  const translated: string[][] = [];
  for (const group of groups) {
    const keys = new Set(group.map(key => resolve(key) ?? key));
    for (let i = translated.length - 1; i >= 0; i--) {
      if (!translated[i].some(key => keys.has(key))) continue;
      for (const key of translated.splice(i, 1)[0]) keys.add(key);
    }
    translated.push([...keys].sort());
  }
  return translated;
}

function coalesceConfirmations(people: ConfirmedPerson[]) {
  const saved: ConfirmedPerson[] = [], byConfirmation = new Map<string, number>();
  for (const person of people) {
    if (!person.identity) { saved.push(person); continue; }
    const key = JSON.stringify([memberGroupKey(person.identity.accounts),
      person.members.flatMap(member => member.source === 'google-contacts' ? [member.sourceKey] : [])]);
    const index = byConfirmation.get(key);
    if (index === undefined) {
      byConfirmation.set(key, saved.length);
      saved.push(person);
      continue;
    }
    const { together, ...prior } = saved[index];
    const groups = translatedGroups([...(together ?? [prior.identity.accounts]),
      ...(person.together ?? [person.identity.accounts])], key => key);
    saved[index] = { ...prior, ...(person.carriedLegacy ? { carriedLegacy: true } : {}),
      ...(groups.length > 1 ? { together: groups } : {}) };
  }
  return saved;
}

const rejectionKey = (rejection: NonNullable<PeopleLinks['rejections']>[number]) =>
  JSON.stringify([rejection.person, rejection.contact]);

function coalesceRejections(rejections: NonNullable<PeopleLinks['rejections']>) {
  const seen = new Set<string>();
  return rejections.filter(rejection => {
    const key = rejectionKey(rejection);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function retainedOwnerPhoneAccounts(reviewedMuse: readonly ReviewedMuse[] = [], ownerPhones?: ReadonlySet<string>) {
  const accounts = new Set<string>();
  if (!ownerPhones?.size) return accounts;
  for (const { source, records } of reviewedMuse) {
    if (source !== 'messenger' && source !== 'instagram') continue;
    for (const record of records) record.participants.forEach(({ id, name }, index) => {
      if (!hasOwnerPhone(ownerPhones, name)) return;
      const key = participantKey(source, id);
      if (key) accounts.add(reviewAccountKey(metaChatMember(source, record, index), key));
    });
  }
  return accounts;
}

function stablePeopleReview(links: PeopleLinks, graph: ConnectionModel, byContact: ReadonlyMap<string, SavedContact>,
  { retainsAddress, reviewedMuse, ownerPhones }: {
    retainsAddress?: (key: string, address: string | null) => boolean;
    reviewedMuse?: readonly ReviewedMuse[];
    ownerPhones?: ReadonlySet<string>;
  } = {}) {
  const { byAccount } = reviewIndex(graph);
  const resolve = reviewAccountResolver(graph, reviewedMuse);
  const sourceGroups = groupsByAccount(byAccount);
  const attention: ReviewAttention[] = [];
  const ownerAccounts = retainedOwnerPhoneAccounts(reviewedMuse, ownerPhones);
  function identityProblem(accounts: readonly string[]): ReviewAttention['reason'] | undefined {
    if (accounts.some(account => !resolve(account))) return 'missing-person';
    const nodes = new Set(accounts.flatMap(account => [...byAccount.get(account).nodes]));
    return nodes.size === 1 ? undefined : 'split-person';
  }
  const hasChatSlot = (person: ConfirmedPerson) => person.members.some(member => 'reportedChatId' in member);
  const translatedPeople = links.people.map(person => {
    // An old chat slot and name cannot identify the account the owner originally approved.
    if (person.identity) {
      const groups = translatedGroups(person.together ?? [person.identity.accounts], resolve);
      const { together, ...base } = person;
      return { ...base, identity: { accounts: [...new Set(groups.flat())].sort() },
        ...(groups.length > 1 ? { together: groups } : {}) };
    }
    if (hasChatSlot(person)) return person;
    const pinned = withReviewIdentity(person, reviewAccountKey, sourceGroups);
    return pinned.identity.accounts.every(account => byAccount.has(account)) ? pinned : person;
  });
  const savedPeople = coalesceConfirmations(translatedPeople);
  const people = savedPeople.flatMap<ConfirmedPerson>(person => {
    const anchor = person.members.find(member => member.source === 'google-contacts');
    const contact = anchor && byContact.get(anchor.sourceKey);
    if (anchor && !contact?.displayName) {
      attention.push({ kind: 'Confirmation', label: person.displayName, reason: 'missing-contact' });
      return [];
    }
    const anchors = contact ? [anchor] : [];
    if (!person.identity) {
      attention.push({ kind: 'Confirmation', label: person.displayName,
        reason: hasChatSlot(person) ? 'unverified-person' : 'missing-person' });
      return [];
    }
    const originals = new Map(person.members.map((member, index) => [memberRef(member), index]));
    const groups = person.together ?? [person.identity.accounts];
    const problems: ReviewAttention['reason'][] = [];
    const active = groups.flatMap(accounts => {
      const reason = accounts.some(account => ownerAccounts.has(account)) ? 'conflict' : identityProblem(accounts);
      if (reason) { problems.push(reason); return []; }
      const members = accounts.map(account => {
        const current = byAccount.get(account).members;
        return [...current].find(([ref]) => originals.has(ref))?.[1] ?? current.values().next().value;
      });
      if (retainsAddress && contact && members.some(member => !retainsAddress(anchor.sourceKey,
        member.source === 'gmail' ? member.address : member.source === 'whatsapp' ? member.phone :
          'participantName' in member ? member.participantName : null))) {
        problems.push('conflict');
        return [];
      }
      return [{ accounts, members }];
    });
    // A legacy rule was approved as one explicit join; only independent Sheet decisions can apply in part.
    if (problems.length && person.carriedLegacy) {
      attention.push({ kind: 'Confirmation', label: person.displayName, reason: problems[0] });
      return [];
    }
    for (const reason of problems) attention.push({ kind: 'Confirmation', label: person.displayName, reason });
    if (!active.length) return [];
    const displayName = contact?.displayName ?? person.displayName;
    if (person.carriedLegacy) {
      const members = active.flatMap(group => group.members).sort((a, b) =>
        (originals.get(memberRef(a)) ?? originals.size) - (originals.get(memberRef(b)) ?? originals.size));
      return [{ ...person, displayName, members: [...anchors, ...members] }];
    }
    // Replay each independently confirmed group so graph conflict checks cannot discard another group.
    const { together: _reviewedGroups, ...confirmation } = person;
    return active.map(({ accounts, members }) => ({ ...confirmation, displayName,
      members: [...anchors, ...members], identity: { accounts } }));
  });
  const titleAccounts = new Set(graph.messagesTitleNameJoins?.map(join => join.account));
  // The graph still honors a rejection saved under a superseded native-thread account, so this build carries it to that
  // account while the saved rejection keeps the native-thread key for builds without the newer account.
  const resolveRejection = (key: string) => {
    const alias = graph.reviewRejectionAliases?.get(key);
    return resolve(key) ?? (alias && byAccount.has(alias) ? alias : null);
  };
  const translateRejections = (resolver: (key: string) => string | null) =>
    coalesceRejections((links.rejections ?? []).map(rejection => {
      if (!rejection.accounts) return rejection;
      const groups = translatedGroups(rejection.together ?? [rejection.accounts], resolver);
      const { together, ...base } = rejection;
      return { ...base, ...reviewPersonKey(groups.flat()), ...(groups.length > 1 ? { together: groups } : {}) };
    }));
  const savedRejections = translateRejections(resolve);
  const rejections = translateRejections(resolveRejection).filter(rejection => {
    const contact = byContact.get(rejection.contact);
    const titleSlot = rejection.accounts?.length === 1 && titleAccounts.has(rejection.accounts[0]);
    const reason = !contact ? 'missing-contact' : titleSlot ? undefined : rejection.accounts ?
      (rejection.together ?? [rejection.accounts]).map(identityProblem).find(Boolean) : 'missing-person';
    if (reason) attention.push({ kind: 'Rejection',
      label: rejection.label ?? contact?.displayName ?? 'Saved contact', reason });
    return !reason;
  });
  return { people, rejections, attention, savedPeople, savedRejections };
}

function confirmationConflict(person: ConfirmedPerson): ReviewAttention {
  return { kind: 'Confirmation', label: person.displayName, reason: 'conflict' };
}

export { confirmationConflict, migrateReviewLinks, reviewAccountResolver, reviewPersonKey, reviewSourceGroups, stablePeopleReview, withReviewIdentity };
export type { ReviewAttention };
