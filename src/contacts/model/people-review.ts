import { memberGroupKey, memberRef, reviewAccountKey } from './connection-identity.ts';
import type { ChartMember, ConfirmedPerson, ConnectionModel, PeopleLinks, ReviewPersonKey, SavedLinkRejection } from './connection-types.ts';
import type { SavedContact } from '../core/identity.ts';

interface ReviewAttention {
  kind: 'Confirmation' | 'Rejection';
  label: string;
  reason: 'missing-contact' | 'missing-person' | 'split-person' | 'conflict';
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
  const people = links.people.map(person => {
    const accounts = person.members.flatMap(member => {
      if (member.source === 'google-contacts') return [];
      const ref = memberRef(member);
      const known = before.byRef.has(ref) ? before.byRef.get(ref) : after.byRef.get(ref);
      return [known?.account ?? reviewAccountKey(member)];
    });
    const key = reviewPersonKey(accounts, sourceGroups);
    return { ...person, identity: { accounts: key.accounts }, ...(key.together ? { together: key.together } : {}) };
  });
  const rejections = (links.rejections ?? []).map(rejection => {
    const known = after.byLegacyKey.has(rejection.person) ? after.byLegacyKey.get(rejection.person) : before.byLegacyKey.get(rejection.person);
    return known ? { ...rejection, ...reviewPersonKey(known.accounts, sourceGroups), label: known.label } : rejection;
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

function stablePeopleReview(links: PeopleLinks, graph: ConnectionModel, contacts: readonly SavedContact[],
  retainsAddress?: (key: string, address: string | null) => boolean) {
  const { byAccount } = reviewIndex(graph);
  const byContact = new Map(contacts.map(contact => [contact.sourceKey, contact]));
  const attention: ReviewAttention[] = [];
  function identityProblem(accounts: readonly string[]): ReviewAttention['reason'] | undefined {
    if (accounts.some(account => !byAccount.has(account))) return 'missing-person';
    const nodes = new Set(accounts.flatMap(account => [...byAccount.get(account).nodes]));
    return nodes.size === 1 ? undefined : 'split-person';
  }
  const people = links.people.flatMap(person => {
    if (!person.identity) return [person];
    const anchors = person.members.filter(member => member.source === 'google-contacts');
    const contact = anchors.length ? byContact.get(anchors[0].sourceKey) : null;
    let reason = anchors.some(anchor => !byContact.get(anchor.sourceKey)?.displayName) ? 'missing-contact' as const :
      (person.together ?? [person.identity.accounts]).map(identityProblem).find(Boolean);
    const originals = new Set(person.members.map(memberRef));
    const members = reason ? [] : person.identity.accounts.map(account => {
      const current = byAccount.get(account).members;
      return [...current].find(([ref]) => originals.has(ref))?.[1] ?? current.values().next().value;
    });
    if (!reason && retainsAddress && contact && anchors.some(anchor => members.some(member => {
      const address = member.source === 'gmail' ? member.address :
        'participantName' in member ? member.participantName : null;
      return !retainsAddress(anchor.sourceKey, address);
    }))) reason = 'conflict';
    if (reason) {
      attention.push({ kind: 'Confirmation', label: person.displayName, reason });
      return [];
    }
    return [{ ...person, displayName: contact?.displayName ?? person.displayName, members: [...anchors, ...members] }];
  });
  const rejections = (links.rejections ?? []).filter(rejection => {
    const contact = byContact.get(rejection.contact);
    const reason = !contact ? 'missing-contact' : rejection.accounts ?
      (rejection.together ?? [rejection.accounts]).map(identityProblem).find(Boolean) : 'missing-person';
    if (reason) attention.push({ kind: 'Rejection',
      label: rejection.label ?? contact?.displayName ?? 'Saved contact', reason });
    return !reason;
  });
  return { people, rejections, attention };
}

function rejectionMatches(rejection: SavedLinkRejection,
  row: { key: string; identity?: ReviewPersonKey; rejectedContacts?: string[] }) {
  return rejection.accounts ? row.rejectedContacts?.includes(rejection.contact) ||
    rejection.accounts.every(account => row.identity?.accounts.includes(account)) : rejection.person === row.key;
}

function confirmationConflict(person: ConfirmedPerson): ReviewAttention {
  return { kind: 'Confirmation', label: person.displayName, reason: 'conflict' };
}

export { confirmationConflict, migrateReviewLinks, rejectionMatches, reviewPersonKey, reviewSourceGroups, stablePeopleReview };
export type { ReviewAttention };
