import { array, object, text, requireValue, hash, hashJSON, isDigest, readPrivateFile, decodeJSON } from './lib.ts';
import { normalized } from './identity-review.ts';

// A reviewed binding names one retained Messages group member slot: a captured participant (`participant:<index>` for
// incremental batches, `identity:<receipt id>` for legacy receipts) pinned by a digest of its captured numbers, or a displayed
// member name (`member-name:<position>`) pinned by its exact text, or the one participant of a direct conversation named by a
// correlated Details-name sidecar (`details-name:<participantIndex>`, see messages-participant-identities.ts) pinned by that
// sidecar entry's evidence digest. Slots exist only inside one snapshot `scope` and its
// original conversation UI ID, so equal opaque IDs from different runs never share a binding.
interface MessagesMemberBinding {
  scope: string;
  threadUiId: string;
  member: string;
  evidenceDigest?: string;
  memberName?: string;
  contactId: string;
  contactName: string;
  contactSourceKey: string;
}
interface MessagesMemberLinks {
  sheetNamespace: string;
  confirmedAt: string;
  bindings: MessagesMemberBinding[];
  originalBytes?: Buffer;
  inputDigest?: string;
}
const MEMBER_LINKS_KIND = 'owner-confirmed-messages-member-links';
const MEMBER_SLOT = /^(participant:\d+|identity:[^\u0000-\u001f]{1,200}|member-name:\d+|details-name:\d{1,2})$/;
const MAX_BINDINGS = 500;

// Order-insensitive fingerprint of the numbers captured for one participant.
const memberEvidenceDigest = (phones: readonly string[]) =>
  hashJSON([...new Set(phones.map(phone => normalized('phone', phone) ?? phone.trim()))].sort());
const sheetSourceKey = (namespace: string, contactId: string) => JSON.stringify(['google-sheets', namespace, 'identity', contactId]);
const slotKey = (binding: Pick<MessagesMemberBinding, 'scope' | 'threadUiId' | 'member'>) =>
  JSON.stringify([binding.scope, binding.threadUiId, binding.member]);

function validateMessagesMemberLinks(value: unknown, dataClass: string): MessagesMemberLinks {
  object(value, ['schemaVersion', 'dataClass', 'kind', 'confirmedAt', 'sheetNamespace', 'bindings'], 'Messages member links');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass && value.kind === MEMBER_LINKS_KIND &&
    !Number.isNaN(Date.parse(text(value.confirmedAt, 'confirmation time'))), 'Invalid owner-confirmed Messages member links.');
  const sheetNamespace = text(value.sheetNamespace, 'Sheet namespace');
  requireValue(/^sheet:[a-f0-9]{64}$/.test(sheetNamespace), 'Messages member links must name a selected Sheet namespace.');
  const rows = array(value.bindings, 'Messages member bindings');
  requireValue(rows.length >= 1 && rows.length <= MAX_BINDINGS, `Choose between 1 and ${MAX_BINDINGS} Messages member bindings.`);
  const slots = new Set<string>();
  const bindings = rows.map(row => {
    object(row, ['scope', 'threadUiId', 'member', 'evidenceDigest', 'memberName', 'contactId', 'contactName'], 'Messages member binding');
    const scope = text(row.scope, 'snapshot scope'), threadUiId = text(row.threadUiId, 'conversation UI ID');
    const member = text(row.member, 'member slot'), contactId = text(row.contactId, 'Sheet Contact ID');
    requireValue(scope.length <= 1000 && threadUiId.length <= 200 && contactId.length <= 200 && MEMBER_SLOT.test(member),
      'Invalid Messages member slot.');
    const byName = member.startsWith('member-name:');
    requireValue(byName ? row.evidenceDigest === undefined && typeof row.memberName === 'string' &&
      row.memberName.length <= 200 && text(row.memberName, 'member name') === row.memberName :
      row.memberName === undefined && isDigest(row.evidenceDigest),
    'Participant and Details-name slots pin their captured evidence; member-name slots pin their exact displayed name.');
    const binding: MessagesMemberBinding = { scope, threadUiId, member, ...(byName ? { memberName: row.memberName as string } :
      { evidenceDigest: row.evidenceDigest as string }), contactId, contactName: text(row.contactName, 'contact name'),
    contactSourceKey: sheetSourceKey(sheetNamespace, contactId) };
    requireValue(!slots.has(slotKey(binding)), 'Each Messages member slot has at most one reviewed contact.');
    slots.add(slotKey(binding));
    return binding;
  });
  return { sheetNamespace, confirmedAt: value.confirmedAt as string, bindings };
}

function readMessagesMemberLinks(file: string, dataClass: string): MessagesMemberLinks {
  const originalBytes = readPrivateFile(file, 1024 * 1024, 'Choose a bounded, non-redirected Messages member links file.', dataClass);
  return { ...validateMessagesMemberLinks(decodeJSON(originalBytes, 'Messages member links'), dataClass),
    originalBytes, inputDigest: hash(originalBytes) };
}

export { MEMBER_LINKS_KIND, memberEvidenceDigest, sheetSourceKey, slotKey, validateMessagesMemberLinks, readMessagesMemberLinks };
export type { MessagesMemberBinding, MessagesMemberLinks };
