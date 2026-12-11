import { array, object, text, requireValue, hashJSON, readPrivateJSON } from '../core/lib.ts';
import type { TextObservations } from '../preview/connection-types.ts';
import { normalized } from '../core/identity.ts';
import { isValidMessagesSourceRoute, messageCaptureScopeParts } from './messages-observations.ts';

// The correlated participant-identity sidecar of an incremental Google Messages capture: for retained conversations of one
// `runId` + fixed `asOf`, the visible Details name of one participant slot when the UI rendered no number. A Details name is
// identity evidence only: never a chat title, message date, direction or membership history, and it never links on its own.
// It links only through an owner-reviewed `details-name:<participantIndex>` binding (messages-member-links.ts).
const IDENTITIES_KIND = 'google-messages-participant-identity-evidence';
const MAX_ENTRIES = 1000;
const STALE = 'messages_identity_stale', FOREIGN = 'messages_identity_foreign', CONFLICT = 'messages_identity_conflict';

interface ParticipantIdentity {
  scope: string;
  threadUiId: string;
  participantIndex: number;
  detailsName: string;
  phone: string | null;
  isSelf: boolean;
  retrievedAt: string;
  evidenceDigest: string;
}
interface ParticipantIdentityFile {
  runId: string;
  asOf: string;
  retrievedAt: string;
  scope: string;
  selectedScope: string | null;
  entries: Omit<ParticipantIdentity, 'evidenceDigest'>[];
  originalBytes?: Buffer;
  inputDigest: string;
}
interface ParticipantIdentities {
  files: ParticipantIdentityFile[];
  entries: ParticipantIdentity[];
}

const utc = (value: unknown, label: string) => {
  requireValue(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)), `${label} must be a UTC instant.`);
  return new Date(value as string).toISOString();
};
const bounded = (value: unknown, label: string, max: number) => {
  const result = text(value, label);
  requireValue(result.length <= max && !/[\u0000-\u001f\u007f]/.test(result), `${label} must be at most ${max} plain characters.`);
  return result;
};
const participantEvidenceDigest = (entry: Omit<ParticipantIdentity, 'evidenceDigest'>) => hashJSON([entry.scope, entry.threadUiId,
  entry.participantIndex, entry.detailsName, entry.phone === null ? null : normalized('phone', entry.phone) ?? entry.phone.trim(),
  entry.isSelf, entry.retrievedAt]);

// Validates one sidecar on its own. Its envelope pins the run (account route, `runId`, fixed `asOf`); every entry must be read
// within that run (not before `asOf`, not after the sidecar's `retrievedAt`). Names that are phone numbers, duplicate slots and
// unknown fields (titles, dates, bodies) fail.
function validateParticipantIdentities(value: unknown, dataClass: string, inputDigest: string): ParticipantIdentityFile {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'runId', 'asOf', 'retrievedAt', 'sourceRoute', 'selectedScope', 'participants'],
    'Messages participant identities');
  const sourceRoute = bounded(value.sourceRoute, 'sourceRoute', 500);
  requireValue(value.schemaVersion === 1 && value.dataClass === 'private' && value.dataClass === dataClass &&
    value.kind === IDENTITIES_KIND && isValidMessagesSourceRoute(sourceRoute), 'Invalid Messages participant identity envelope.');
  const runId = bounded(value.runId, 'runId', 200), asOf = utc(value.asOf, 'asOf'), retrievedAt = utc(value.retrievedAt, 'retrievedAt');
  requireValue(retrievedAt >= asOf, 'Participant identities cannot be retrieved before their run.', STALE);
  const selectedScope = value.selectedScope === undefined || value.selectedScope === null ? null :
    bounded(value.selectedScope, 'selectedScope', 200);
  const scope = JSON.stringify(['capture', ...messageCaptureScopeParts(runId, asOf, sourceRoute, selectedScope)]);
  const rows = array(value.participants, 'participant identities');
  requireValue(rows.length >= 1 && rows.length <= MAX_ENTRIES, `Choose between 1 and ${MAX_ENTRIES} participant identities.`);
  const slots = new Set<string>();
  const entries = rows.map(row => {
    object(row, ['threadUiId', 'participantIndex', 'detailsName', 'phone', 'isSelf', 'retrievedAt', 'evidence'], 'participant identity');
    const threadUiId = bounded(row.threadUiId, 'thread UI ID', 200);
    requireValue(Number.isInteger(row.participantIndex) && (row.participantIndex as number) >= 0 && (row.participantIndex as number) < 100,
      'participantIndex must be an integer from 0 to 99.');
    const detailsName = bounded(row.detailsName, 'Details name', 200);
    requireValue(detailsName.trim() === detailsName && normalized('phone', detailsName) === null && !/^[\d\s()+.-]+$/.test(detailsName),
      'A Details name must be a visible name, not a number.');
    const phone = row.phone === undefined || row.phone === null ? null : bounded(row.phone, 'participant phone', 40);
    requireValue(typeof row.isSelf === 'boolean', 'Each participant identity must state whether it is the owner.');
    bounded(row.evidence, 'participant identity evidence', 500);
    const at = utc(row.retrievedAt, 'participant identity retrievedAt');
    requireValue(at >= asOf && at <= retrievedAt, 'A participant identity was read outside its run.', STALE);
    const slot = JSON.stringify([threadUiId, row.participantIndex]);
    requireValue(!slots.has(slot), 'Each participant slot has at most one identity per sidecar.', CONFLICT);
    slots.add(slot);
    return { scope, threadUiId, participantIndex: row.participantIndex as number, detailsName, phone, isSelf: row.isSelf as boolean,
      retrievedAt: at };
  });
  return { runId, asOf, retrievedAt, scope, selectedScope, entries, inputDigest };
}

function readParticipantIdentities(file: string, dataClass: string): ParticipantIdentityFile {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, dataClass, 'Messages participant identities', 2 * 1024 * 1024,
    'Choose a bounded, non-redirected Messages participant identity file.');
  return { ...validateParticipantIdentities(value, dataClass, inputDigest), originalBytes };
}

// Correlates sidecars with the merged saved Messages observations. Each sidecar must name a supplied incremental run and every
// entry a retained conversation of that run (by its original UI ID); a visible number must agree with the captured numbers of
// the same slot. Identical repeated entries collapse; differing evidence for one slot fails as ambiguous.
function correlateParticipantIdentities(files: ParticipantIdentityFile[], observations: TextObservations | null): ParticipantIdentities {
  requireValue(observations !== null, 'Messages participant identities need the saved Messages observations they describe.', FOREIGN);
  requireValue(new Set(files.map(file => file.inputDigest)).size === files.length, 'Duplicate Messages participant identity file.');
  const threads = observations.threads ?? [];
  const bySlot = new Map<string, ParticipantIdentity>();
  for (const file of files) {
    requireValue(threads.some(thread => thread.scope === file.scope),
      'Messages participant identities name a run that is not among the supplied observations.', FOREIGN);
    for (const entry of file.entries) {
      const thread = threads.find(row => row.scope === entry.scope && row.sourceThreadUiId === entry.threadUiId);
      requireValue(thread !== undefined, 'A participant identity names no retained conversation of its run.', FOREIGN);
      if (entry.phone !== null) {
        const key = (phone: string) => normalized('phone', phone) ?? phone.replace(/\D/g, '');
        const captured = thread.participants?.find(row => row.key === `participant:${entry.participantIndex}`);
        requireValue(captured?.phones.some(phone => key(phone) === key(entry.phone)),
          'A participant identity number conflicts with the captured participant numbers.', CONFLICT);
      }
      const identity = { ...entry, evidenceDigest: participantEvidenceDigest(entry) };
      const slot = JSON.stringify([entry.scope, entry.threadUiId, entry.participantIndex]), existing = bySlot.get(slot);
      requireValue(!existing || existing.detailsName === identity.detailsName && existing.isSelf === identity.isSelf &&
        existing.phone === identity.phone, 'Participant identity sidecars disagree about one participant.', CONFLICT);
      if (!existing || identity.retrievedAt > existing.retrievedAt) bySlot.set(slot, identity);
    }
  }
  return { files, entries: [...bySlot.values()] };
}

// The participant slots of one retained conversation, from captured numbers and non-owner Details names together. Only a
// direct conversation with exactly one such slot, and no conflicting captured numbers across batches, is genuinely direct.
function directParticipantSlot(thread: NonNullable<TextObservations['threads']>[number] | undefined,
  identities: ParticipantIdentities | null) {
  if (thread?.kind !== 'direct' || thread.scope === undefined || thread.participantsConflicted) return null;
  const captured = thread.participants ?? [];
  if (captured.some(row => row.isSelf === null)) return null;
  const nonOwners = captured.filter(row => row.isSelf === undefined || row.isSelf === false);
  const named = (identities?.entries ?? []).filter(entry => entry.scope === thread.scope && entry.threadUiId === thread.sourceThreadUiId);
  if (named.some(entry => captured.some(row => row.key === `participant:${entry.participantIndex}` &&
    typeof row.isSelf === 'boolean' && row.isSelf !== entry.isSelf))) return null;
  if (named.some(entry => entry.isSelf && captured.some(row => row.key === `participant:${entry.participantIndex}`))) {
    return null;
  }
  const slots = new Set([...nonOwners.map(row => row.key),
    ...named.filter(entry => !entry.isSelf).map(entry => `participant:${entry.participantIndex}`)]);
  if (slots.size !== 1) return null;
  const key = [...slots][0];
  return { key, participantIndex: Number(key.slice('participant:'.length)),
    identity: named.find(entry => !entry.isSelf && `participant:${entry.participantIndex}` === key) ?? null,
    phones: nonOwners.find(row => row.key === key)?.phones ?? [] };
}

export { IDENTITIES_KIND, validateParticipantIdentities, readParticipantIdentities, correlateParticipantIdentities,
  directParticipantSlot, participantEvidenceDigest };
export type { ParticipantIdentity, ParticipantIdentities, ParticipantIdentityFile };
