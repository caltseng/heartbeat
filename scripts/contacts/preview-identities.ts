import { array, object, text, instant, requireValue, hash } from './lib.ts';
import { normalized } from './identity-review.ts';
import { comparableName, displayNaming, emailKey, exactContact, gmailPeople } from './connection-graph.ts';
import type { ConnectionModel, PeopleLinks, PersonMember } from './connection-graph.ts';
import type { ContactSnapshot, PreviewContact } from './contact-csv.ts';
import type { GmailSource } from './gmail-metadata.ts';

function projectGooglePeople(bytes: Buffer, dataClass: ContactSnapshot['dataClass'],
  importedAt = new Date().toISOString()): ContactSnapshot {
  requireValue(bytes.length <= 10 * 1024 * 1024, 'People snapshot exceeds the 10 MB limit.');
  const decoded = bytes.toString('utf8');
  requireValue(Buffer.from(decoded, 'utf8').equals(bytes), 'People snapshot must be UTF-8.');
  const value = JSON.parse(decoded.replace(/^\uFEFF/, ''));
  object(value, ['schemaVersion', 'dataClass', 'kind', 'retrievedAt', 'coverage', 'connections'], 'People snapshot');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass &&
    value.kind === 'google-people-connections' && value.coverage === 'partial', 'Invalid saved People snapshot.');
  const rows = array(value.connections, 'People connections');
  requireValue(rows.length <= 5000, 'People snapshot exceeds the 5,000-connection limit.');
  const inputDigest = hash(bytes), namespace = `people-snapshot:${inputDigest}`, seen = new Set<string>();
  const contacts: PreviewContact[] = rows.map(row => {
    object(row, ['resourceName', 'names', 'emailAddresses', 'phoneNumbers'], 'People connection');
    const id = text(row.resourceName, 'connection resource name');
    requireValue(/^people\/[A-Za-z0-9_-]+$/.test(id) && !seen.has(id), 'Connections need distinct People resource names.');
    seen.add(id);
    const names = row.names === undefined ? [] : array(row.names, 'connection names').map(name => {
      object(name, ['displayName'], 'connection name');
      const display = text(name.displayName, 'contact display name');
      requireValue(display.length <= 200, 'Contact names must be at most 200 characters.');
      return display;
    });
    requireValue(new Set(names.map(comparableName)).size <= 1, 'Conflicting connection names require a selected saved name.');
    const addresses = (['emailAddresses', 'phoneNumbers'] as const).flatMap(field =>
      (row[field] === undefined ? [] : array(row[field], 'connection addresses')).map(address => {
        object(address, ['value'], 'connection address');
        const type = field === 'emailAddresses' ? 'email' as const : 'phone' as const;
        const value = text(address.value, 'contact address');
        requireValue(normalized(type, value) !== null, 'Contacts need valid email or international phone evidence.');
        return { type, value };
      }));
    const sourceKey = JSON.stringify(['google-contacts', namespace, 'identity', id]);
    return { id, idKind: 'provider', sourceKey, personId: `person-${hash(sourceKey)}`,
      displayName: names[0] ?? null, addresses };
  });
  return { schemaVersion: 1, dataClass, source: 'google-contacts', connector: 'google-people-connections-snapshot-v1',
    inputDigest, namespace, importedAt: instant(importedAt, 'importedAt'),
    exportedAt: instant(value.retrievedAt, 'People retrieval time'), contacts, ignoredRows: 0 };
}

type CandidateEvidence = 'exact-gmail-header-name' | 'local-part-name-tokens' | 'same-domain';
interface IdentityCandidate {
  number: number; identity: { source: 'gmail' | 'google-contacts' | 'messenger' | 'instagram'; type: 'email' | 'phone'; value: string };
  displayName: string; members: PersonMember[];
  evidence: CandidateEvidence[];
}
function identityCandidates(snapshot: ContactSnapshot, gmail: GmailSource | null, peopleLinks: PeopleLinks | null = null,
  ownerAddresses: readonly string[] = [], graph?: ConnectionModel) {
  const confirmed = new Set((peopleLinks?.people ?? []).flatMap(person =>
    person.members.filter(member => member.source === 'gmail').map(member => member.address)));
  const addresses = gmail ? [...gmailPeople(gmail, ownerAddresses).correspondents].filter(address => !confirmed.has(address)) : [];
  const unmatched: IdentityCandidate['identity'][] = addresses.filter(address => graph ?
    graph.nodes.some(node => node.platforms.includes('gmail') && node.naming === 'raw-address' && node.label === address) :
    displayNaming(exactContact(snapshot.contacts, 'email', address)?.displayName) !== 'named')
    .map(value => ({ source: 'gmail' as const, type: 'email' as const, value }));
  for (const contact of snapshot.contacts.filter(contact => displayNaming(contact.displayName) !== 'named')) {
    for (const address of contact.addresses) {
      const value = address.type === 'email' ? emailKey(address.value) : normalized('phone', address.value);
      if (value && !unmatched.some(row => row.source === 'google-contacts' && row.type === address.type && row.value === value))
        unmatched.push({ source: 'google-contacts', type: address.type as 'email' | 'phone', value });
    }
  }
  for (const node of graph?.nodes ?? []) {
    for (const address of node.unmatchedAddresses ?? []) {
      if (!unmatched.some(row => row.source === address.source && row.type === address.type && row.value === address.value))
        unmatched.push(address);
    }
  }
  const candidates: IdentityCandidate[] = [];
  for (const identity of unmatched) {
    if (identity.source !== 'gmail' || identity.type !== 'email') continue;
    const [local, domain] = identity.value.split('@');
    const tokens = local.split(/[._+-]+/).filter(token => token.length >= 2);
    const headers = new Set((gmail?.observations ?? []).flatMap(row => row.headerNames ?? [])
      .filter(header => header.address === identity.value).map(header => comparableName(header.name)));
    for (const contact of snapshot.contacts) {
      const name = comparableName(contact.displayName);
      if (!name || displayNaming(contact.displayName) !== 'named') continue;
      const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      const evidence: CandidateEvidence[] = [];
      if (headers.has(name)) evidence.push('exact-gmail-header-name');
      if (tokens.length >= 2 && tokens.every(token => words.includes(token))) evidence.push('local-part-name-tokens');
      if (contact.addresses.some(address => address.type === 'email' && emailKey(address.value)?.split('@')[1] === domain))
        evidence.push('same-domain');
      if (evidence.length) candidates.push({ number: candidates.length + 1, identity, displayName: contact.displayName,
        members: [{ source: 'gmail', address: identity.value }, { source: 'google-contacts', sourceKey: contact.sourceKey }], evidence });
      requireValue(candidates.length <= 10000, 'Contact candidates exceed the bounded 10,000-proposal review.');
    }
  }
  return { schemaVersion: 1, dataClass: snapshot.dataClass, kind: 'identity-link-candidates' as const,
    inputs: { contactsInputDigest: snapshot.inputDigest, gmailInputDigest: gmail?.inputDigest ?? null,
      ...(snapshot.sheet ? { sheetIdentityFingerprint: snapshot.sheet.identityFingerprint } : {}) },
    unmatched, candidates, autoApplied: false };
}

function namingCoverage(snapshot: ContactSnapshot, graph: ConnectionModel, review: ReturnType<typeof identityCandidates>,
  suppliedSources: readonly string[] = []) {
  const perSource: { source: string; named: number; rawAddress: number; unknown: number }[] = [
    { source: snapshot.source, named: snapshot.contacts.filter(c => displayNaming(c.displayName) === 'named').length,
    rawAddress: snapshot.contacts.filter(c => displayNaming(c.displayName) === 'raw-address' || !c.displayName && c.addresses.length > 0).length,
    unknown: snapshot.contacts.filter(c => !c.displayName && c.addresses.length === 0).length }];
  for (const source of ['gmail', 'messenger', 'instagram', 'messages']) {
    const nodes = graph.nodes.filter(node => node.platforms.includes(source as typeof node.platforms[number]));
    if (!graph.chats.some(chat => chat.platform === source) && !suppliedSources.includes(source)) continue;
    perSource.push({ source, named: nodes.filter(node => node.naming === 'named').length,
      rawAddress: nodes.filter(node => node.naming === 'raw-address').length,
      unknown: nodes.filter(node => node.naming === 'unknown').length });
  }
  return { perSource: perSource.map(row => ({ ...row,
    unmatchedEmail: review.unmatched.filter(identity => identity.source === (row.source === snapshot.source ? 'google-contacts' : row.source) && identity.type === 'email').length,
    unmatchedPhone: review.unmatched.filter(identity => identity.source === (row.source === snapshot.source ? 'google-contacts' : row.source) && identity.type === 'phone').length,
    pendingCandidates: review.candidates.filter(candidate => candidate.identity.source === row.source).length })),
    unmatchedEmail: review.unmatched.filter(row => row.type === 'email').length,
    unmatchedPhone: review.unmatched.filter(row => row.type === 'phone').length,
    pendingCandidates: review.candidates.length, candidateFile: 'candidate-links.json',
    basis: 'Visible graph people per source (cross-source people count in each source); contacts counted separately; unknown participants stay unknown.' };
}

export { projectGooglePeople, exactContact, identityCandidates, namingCoverage };
export type { IdentityCandidate };
