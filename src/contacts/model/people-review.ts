import { memberGroupKey, memberRef, reviewAccountKey } from './connection-identity.ts';
import type { ChartMember, ConfirmedPerson, ConnectionModel, PeopleLinks, ReviewPersonKey } from './connection-types.ts';
import type { SavedContact } from '../core/identity.ts';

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
      const legacyKey = memberGroupKey(members.map(memberRef));
      const identity = reviewPersonKey(accounts.values());
      const prior = byLegacyKey.get(legacyKey);
      if (prior === undefined) byLegacyKey.set(legacyKey, { ...identity, label: person.label });
      else if (prior && prior.person !== identity.person) byLegacyKey.set(legacyKey, null);
    }
  }
  return { byRef, byAccount, byLegacyKey };
}

function migrateReviewLinks(links: PeopleLinks, baseline: ConnectionModel, applied: ConnectionModel,
  mailboxReviewRefs: Set<string>) {
  const before = reviewIndex(baseline), after = reviewIndex(applied);
  const sourceGroups = groupsByAccount(before.byAccount);
  const people = links.people.map(person => withReviewIdentity(person, member => {
    const ref = memberRef(member);
    return (before.byRef.has(ref) ? before.byRef.get(ref) : after.byRef.get(ref))?.account;
  }, sourceGroups));
  const identities = new Map<string, ReviewPersonKey & { label: string }>();
  const rejections = (links.rejections ?? []).map(rejection => {
    const saved = identities.get(rejection.person);
    if (saved) return { ...rejection, ...saved };
    const known = after.byLegacyKey.has(rejection.person) ? after.byLegacyKey.get(rejection.person) : before.byLegacyKey.get(rejection.person);
    if (!known) return rejection;
    const stable = { ...reviewPersonKey(known.accounts, sourceGroups), label: known.label };
    identities.set(rejection.person, stable);
    return { ...rejection, ...stable };
  });
  return { schemaVersion: 4 as const, dataClass: 'private', kind: 'owner-confirmed-people-links',
    confirmedAt: links.confirmedAt, people, rejections,
    ...(mailboxReviewRefs.size ? { mailboxReviewRefs: [...mailboxReviewRefs] } : {}) };
}

function groupsByAccount(byAccount: ReturnType<typeof reviewIndex>['byAccount']) {
  return new Map([...byAccount].flatMap(([account, { nodes }]) => nodes.size === 1 ? [[account, [...nodes][0]] as const] : []));
}

function reviewSourceGroups(graph: ConnectionModel) {
  return groupsByAccount(reviewIndex(graph).byAccount);
}

function stablePeopleReview(links: PeopleLinks, graph: ConnectionModel, byContact: ReadonlyMap<string, SavedContact>,
  retainsAddress?: (key: string, address: string | null) => boolean) {
  const { byAccount } = reviewIndex(graph);
  const sourceGroups = groupsByAccount(byAccount);
  const attention: ReviewAttention[] = [];
  function identityProblem(accounts: readonly string[]): ReviewAttention['reason'] | undefined {
    if (accounts.some(account => !byAccount.has(account))) return 'missing-person';
    const nodes = new Set(accounts.flatMap(account => [...byAccount.get(account).nodes]));
    return nodes.size === 1 ? undefined : 'split-person';
  }
  const hasChatSlot = (person: ConfirmedPerson) => person.members.some(member => 'reportedChatId' in member);
  const savedPeople = links.people.map(person => {
    // An old chat slot and name cannot identify the account the owner originally approved.
    if (person.identity || hasChatSlot(person)) return person;
    const pinned = withReviewIdentity(person, reviewAccountKey, sourceGroups);
    return pinned.identity.accounts.every(account => byAccount.has(account)) ? pinned : person;
  });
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
      const reason = identityProblem(accounts);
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
  const rejections = (links.rejections ?? []).filter(rejection => {
    const contact = byContact.get(rejection.contact);
    const titleSlot = rejection.accounts?.length === 1 && titleAccounts.has(rejection.accounts[0]);
    const reason = !contact ? 'missing-contact' : titleSlot ? undefined : rejection.accounts ?
      (rejection.together ?? [rejection.accounts]).map(identityProblem).find(Boolean) : 'missing-person';
    if (reason) attention.push({ kind: 'Rejection',
      label: rejection.label ?? contact?.displayName ?? 'Saved contact', reason });
    return !reason;
  });
  return { people, rejections, attention, savedPeople };
}

function confirmationConflict(person: ConfirmedPerson): ReviewAttention {
  return { kind: 'Confirmation', label: person.displayName, reason: 'conflict' };
}

export { confirmationConflict, migrateReviewLinks, reviewPersonKey, reviewSourceGroups, stablePeopleReview, withReviewIdentity };
export type { ReviewAttention };
