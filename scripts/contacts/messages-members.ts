import fs from 'node:fs';
import path from 'node:path';
import { manualOutputLocation } from './manual-retrieval.ts';
import { readMetadata } from './messages-observations.ts';
import { contactLookup } from './connection-identity.ts';
import { phoneResolver } from './connection-graph.ts';
import type { GroupThreadMetadata, TextObservations } from './connection-types.ts';
import type { ContactSnapshot } from './contact-csv.ts';
import { MEMBER_LINKS_KIND, memberEvidenceDigest, validateMessagesMemberLinks } from './messages-member-links.ts';
import type { MessagesMemberBinding } from './messages-member-links.ts';
import { directParticipantSlot } from './messages-participant-identities.ts';
import type { ParticipantIdentities } from './messages-participant-identities.ts';
import { array, object, text, requireValue, publish, hash, runCLI, errorCode } from './lib.ts';

const CANDIDATES_KIND = 'messages-member-candidates';
interface MemberCandidate {
  number: number; scope: string; threadUiId: string; conversation: 'group' | 'direct'; member: string; groupName?: string | null;
  phones?: string[]; evidenceDigest?: string; exactNumberContactId?: string | null; memberName?: string; detailsName?: string;
}

// Lists every retained Messages group member slot, and the one Details-named participant of each genuinely direct conversation
// from correlated participant-identity sidecars, for the owner's review. Nothing here proposes a contact: an exact unique
// participant number is shown only as the automatic link it already makes, and the owner supplies Contact IDs explicitly.
function messagesMemberCandidates(snapshot: ContactSnapshot, observations: TextObservations & { inputDigest: string },
  identities: ParticipantIdentities | null = null) {
  const phoneContact = phoneResolver(snapshot.contacts, contactLookup(snapshot.contacts));
  const groups = new Map<string, GroupThreadMetadata>((observations.groupThreads ?? []).map(group => [group.threadUiId, group]));
  // The graph projects direct conversations only through their retained messages, so only those can be reviewed.
  const retained = new Set(observations.messages.map(message => message.threadUiId));
  let number = 0;
  const candidates = (observations.threads ?? []).flatMap((thread): MemberCandidate[] => {
    const group = groups.get(thread.threadUiId);
    const slot = group || !retained.has(thread.threadUiId) ? null : directParticipantSlot(thread, identities);
    if (slot?.identity) {
      const exact = slot.phones.length ? phoneContact(slot.phones) as ContactSnapshot['contacts'][number] | null : null;
      return [{ number: ++number, scope: thread.scope, threadUiId: thread.sourceThreadUiId, conversation: 'direct',
        member: `details-name:${slot.participantIndex}`, detailsName: slot.identity.detailsName,
        evidenceDigest: slot.identity.evidenceDigest, exactNumberContactId: exact?.sheet ? exact.id : null }];
    }
    if (!group || thread.kind !== 'group' || thread.scope === undefined) return [];
    const base = { scope: thread.scope, threadUiId: thread.sourceThreadUiId, conversation: 'group' as const,
      groupName: group.groupName ?? null };
    return [
      ...(thread.participants ?? []).map(participant => {
        const exact = phoneContact(participant.phones) as ContactSnapshot['contacts'][number] | null;
        return { number: ++number, ...base, member: participant.key, phones: participant.phones,
          evidenceDigest: memberEvidenceDigest(participant.phones), exactNumberContactId: exact?.sheet ? exact.id : null };
      }),
      ...(group.memberNames ?? []).map((memberName, position) =>
        ({ number: ++number, ...base, member: `member-name:${position}`, memberName }))
    ];
  });
  return { schemaVersion: 1, dataClass: 'private', kind: CANDIDATES_KIND,
    sheetNamespace: snapshot.sheet ? snapshot.namespace : null, contactsInputDigest: snapshot.inputDigest,
    observationsInputDigest: observations.inputDigest,
    participantIdentitiesInputDigests: identities?.files.map(file => file.inputDigest) ?? [], candidates };
}

// Turns the owner's explicit "candidate number = Sheet Contact ID" decisions into a new reviewed bindings file. Contact names
// are read from the same preview's contacts.json; the rebuild re-verifies every binding against the supplied snapshots.
function confirmMessagesMemberLinks(candidatesFile: string, bind: string, output: string, dataClass = 'private',
  now = new Date().toISOString()) {
  const file = path.resolve(candidatesFile), target = path.resolve(output);
  manualOutputLocation(path.dirname(target), dataClass);
  requireValue(!fs.existsSync(target), 'Choose a new Messages member links file.', 'existing_output');
  const { value } = readMetadata(file, dataClass);
  object(value, ['schemaVersion', 'dataClass', 'kind', 'sheetNamespace', 'contactsInputDigest', 'observationsInputDigest',
    'participantIdentitiesInputDigests', 'candidates'],
    'Messages member candidates');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass && value.kind === CANDIDATES_KIND,
    'Invalid Messages member candidates.');
  requireValue(typeof value.sheetNamespace === 'string', 'Reviewed Messages member links need a selected Sheet preview.');
  const contacts = readMetadata(path.join(path.dirname(file), 'contacts.json'), dataClass).value as ContactSnapshot;
  requireValue(contacts?.namespace === value.sheetNamespace && contacts.inputDigest === value.contactsInputDigest &&
    Array.isArray(contacts.contacts), 'Candidates and contacts.json come from different previews.');
  const candidates = array(value.candidates, 'candidates');
  const decisions = bind.split(';').map(row => row.trim()).filter(Boolean).map(row => {
    const at = row.indexOf('=');
    requireValue(at > 0, 'Use --bind "<candidate number>=<Sheet Contact ID>;…".');
    return { number: Number(row.slice(0, at).trim()), contactId: row.slice(at + 1).trim() };
  });
  requireValue(decisions.length > 0 && new Set(decisions.map(row => row.number)).size === decisions.length,
    'Bind each candidate number at most once.');
  const bindings = decisions.map(({ number, contactId }): Omit<MessagesMemberBinding, 'contactSourceKey'> => {
    const candidate = candidates.find(row => row?.number === number);
    requireValue(Number.isInteger(number) && candidate !== undefined, 'Bind candidate numbers from this review.');
    const matches = contacts.contacts.filter(contact => contact.sheet && contact.id === contactId);
    requireValue(matches.length === 1 && matches[0].displayName !== null, 'Each bound Contact ID must name one named Sheet contact.');
    return { scope: text(candidate.scope, 'scope'), threadUiId: text(candidate.threadUiId, 'conversation UI ID'),
      member: text(candidate.member, 'member slot'),
      ...(candidate.memberName !== undefined ? { memberName: candidate.memberName } : { evidenceDigest: candidate.evidenceDigest }),
      contactId, contactName: matches[0].displayName };
  });
  // Two slots of one kind in one conversation are different people; the rebuild rejects the same case.
  const kinds = bindings.map(row => JSON.stringify([row.scope, row.threadUiId, row.memberName === undefined, row.contactId]));
  requireValue(new Set(kinds).size === kinds.length, 'One contact cannot be two members of the same group.', 'messages_member_link_ambiguous');
  const result = { schemaVersion: 1, dataClass, kind: MEMBER_LINKS_KIND, confirmedAt: now,
    sheetNamespace: value.sheetNamespace, bindings };
  validateMessagesMemberLinks(result, dataClass);
  publish(target, result);
  return { bindings: bindings.length, digest: hash(fs.readFileSync(target)) };
}

export function main() {
  return runCLI(() => {
    const args = process.argv.slice(2), flags = new Map<string, string>();
    requireValue(args.length % 2 === 0, 'Expected flag/value pairs.');
    for (let i = 0; i < args.length; i += 2) {
      requireValue(['--candidates', '--bind', '--output'].includes(args[i]) && !flags.has(args[i]), 'Invalid Messages member link arguments.');
      flags.set(args[i], args[i + 1]);
    }
    requireValue(flags.size === 3,
      'Usage: contacts:messages-members --candidates <preview\\messages-member-candidates.json> --bind "<n>=<Sheet Contact ID>;…" --output <new member-links.json>');
    const result = confirmMessagesMemberLinks(flags.get('--candidates'), flags.get('--bind'), flags.get('--output'));
    process.stdout.write(`Saved ${result.bindings} owner-confirmed Messages group member binding(s).\n`);
    return 0;
  }, error => {
    process.stderr.write(`Messages member links not saved (${errorCode(error) ?? 'messages_member_links_failed'}); inspect local inputs/output. No names printed.\n`);
    return 1;
  });
}
if (require.main === module) main();

export { messagesMemberCandidates, confirmMessagesMemberLinks };
