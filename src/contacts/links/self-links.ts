import fs from 'node:fs';
import path from 'node:path';
import { readMuseRecency } from './messages-observations.ts';
import { groupChatLabel } from '../model/connection-identity.ts';
import { readSelfLinks } from './link-files.ts';
import { requireValue, publish, publishText, readJSONValue, hash, manualOutputLocation, escape } from '../core/lib.ts';
import { selfLinksCLI } from './links-cli.ts';
import { confirmSelfLinks } from './link-confirmation.ts';
import { comparableName, emailKey } from '../core/identity.ts';

// The owner's name only proposes slots for review, unless the owner saves a standing exact-name rule with --owner-name.
const comparable = comparableName;

function selfLinkCandidates(museFile: string, ownerName: string, output: string, dataClass = 'private') {
  const folder = manualOutputLocation(path.resolve(output), dataClass);
  requireValue(fs.readdirSync(folder).length === 0, 'Choose a fresh empty review directory.', 'existing_output');
  const target = comparable(ownerName);
  requireValue(target !== null, 'Supply your own display name.');
  const muse = readMuseRecency(path.resolve(museFile), dataClass);
  requireValue(muse.source === 'messenger' || muse.source === 'instagram', 'Self links apply to Messenger and Instagram participants only.');
  const candidates: Record<string, unknown>[] = [];
  let withoutChatId = 0;
  muse.records.forEach((record, chatIndex) => record.participants.forEach((participant, participantIndex) => {
    if (participant.id !== null || comparable(participant.name) !== target) return;
    if (record.reportedChatId === null) { withoutChatId++; return; }
    const kind = record.chatType === 'group' ? 'group chat' : record.chatType === 'unknown' ? 'chat' : 'one-to-one chat';
    candidates.push({ number: candidates.length + 1, source: muse.source, reportedChatId: record.reportedChatId,
      chatLabel: record.chatType === 'group' ? groupChatLabel(record.groupName, record.participants.map(p => p.name)) :
        `${muse.source === 'messenger' ? 'Messenger' : 'Instagram'} ${kind} ${chatIndex + 1}`, participantIndex,
      participantName: participant.name, otherParticipants: record.participants.filter((_, i) => i !== participantIndex)
        .map(other => other.name ?? 'Participant (ID only)').slice(0, 8), otherCount: record.participants.length - 1 });
  }));
  publish(path.join(folder, 'self-link-candidates.json'), { schemaVersion: 1, dataClass, kind: 'self-link-candidates',
    museInputDigest: muse.inputDigest, candidates, excludedWithoutChatId: withoutChatId });
  publishText(path.join(folder, 'review.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Confirm which participants are you</title><style>body{font:14px system-ui;margin:24px;background:#fffdf9}table{border-collapse:collapse}td,th{padding:8px 12px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}b{font-size:18px}</style></head>
<body><h1>Confirm which participants are you</h1><p>Each row is one chat participant with exactly your name. Approve the numbers that are you; they will be hidden from the graph. Anyone you leave out stays as a separate person. ${withoutChatId} participant(s) in chats without a reported chat ID are not offered.</p>
<table><tr><th>#</th><th>Chat</th><th>Others in this chat</th></tr>${candidates.map(c => `<tr><td><b>${c.number}</b></td><td>${escape(c.chatLabel)}</td><td>${
  escape((c.otherParticipants as string[]).join(', '))}${(c.otherCount as number) > 8 ? ` and ${(c.otherCount as number) - 8} more` : ''}</td></tr>`).join('')}</table></body></html>\n`);
  return { candidates: candidates.length, withoutChatId };
}

// Optional owner email addresses are hidden from Gmail people, in addition to the account and addresses you sent from.
// Preserve the legacy envelope for names the owner wants to keep separate.
function saveOwnerNameRule(ownerName: string, output: string, { dataClass = 'private', now = new Date().toISOString(),
  ownerAddresses = [], sameName = null }: { dataClass?: string; now?: string; ownerAddresses?: string[];
  sameName?: { separateNames: string[] } | null } = {}) {
  const target = path.resolve(output);
  manualOutputLocation(path.dirname(target), dataClass);
  requireValue(!fs.existsSync(target), 'Choose a new self links file.', 'existing_output');
  requireValue(comparable(ownerName) !== null, 'Supply your own display name.');
  const addresses = ownerAddresses.map(address => emailKey(address.trim()));
  requireValue(addresses.every(address => address !== null) && new Set(addresses).size === addresses.length,
    'Supply distinct plain email addresses of your own.');
  const separate = (sameName?.separateNames ?? []).map(name => name.trim());
  requireValue(separate.every(name => comparable(name) !== null) && new Set(separate.map(comparable)).size === separate.length,
    'Supply distinct names to keep separate.');
  publish(target, { schemaVersion: 1, dataClass, kind: 'owner-name-rule', ownerName: ownerName.trim(), confirmedAt: now,
    ...(addresses.length ? { ownerAddresses: addresses } : {}),
    ...(sameName ? { sameNamePeople: true, separateNames: separate } : {}) });
  return { digest: hash(fs.readFileSync(target)) };
}

// Owner edits to people in the chart: hide names, show them again, or say one name is another person ("same as").
// Each update writes a new rule file from an existing owner name rule, keeping every earlier decision.
function updateNameRule(from: string, output: string, changes: { hide?: string[]; show?: string[]; sameAs?: string[]; notSame?: string[];
  business?: string[]; person?: string[] }, dataClass = 'private', now = new Date().toISOString()) {
  const source = path.resolve(from), target = path.resolve(output);
  const rule = readSelfLinks(source, dataClass);
  requireValue(rule.ownerName !== undefined, 'Update an owner name rule saved with --owner-name.');
  manualOutputLocation(path.dirname(target), dataClass);
  requireValue(!fs.existsSync(target), 'Choose a new self links file.', 'existing_output');
  const value = readJSONValue(source);
  const clean = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ');
  const names = (list: string[] | undefined) => (list ?? []).map(clean).filter(Boolean);
  let hidden: string[] = value.hiddenNames ?? [];
  const hide = names(changes.hide), show = new Set(names(changes.show).map(comparable));
  requireValue(hide.every(name => !show.has(comparable(name))), 'A name cannot be both hidden and shown.');
  hidden = [...hidden.filter(name => !show.has(comparable(name))), ...hide.filter(name =>
    !hidden.some(old => comparable(old) === comparable(name)))];
  const notSame = new Set(names(changes.notSame).map(comparable));
  let sameAs: { name: string; as: string }[] = (value.sameAs ?? []).filter((row: { name: string }) => !notSame.has(comparable(row.name)));
  for (const pair of names(changes.sameAs)) {
    const at = pair.indexOf('=');
    requireValue(at > 0 && at < pair.length - 1, 'Write each same-as pair as "Other name=Person name".');
    const row = { name: clean(pair.slice(0, at)), as: clean(pair.slice(at + 1)) };
    sameAs = [...sameAs.filter(old => comparable(old.name) !== comparable(row.name)), row];
  }
  // Business and person are exclusive: marking a name as one removes it from the other.
  const toBusiness = names(changes.business), toPerson = names(changes.person);
  const marked = new Set([...toBusiness, ...toPerson].map(comparable));
  requireValue(marked.size === new Set(toBusiness.map(comparable)).size + new Set(toPerson.map(comparable)).size,
    'A name cannot be both a business and a person.');
  const keep = (old: string[] | undefined, added: string[]) => [...(old ?? []).filter(name => !marked.has(comparable(name))),
    ...added.filter((name, i) => added.findIndex(other => comparable(other) === comparable(name)) === i)];
  const businessNames = keep(value.businessNames, toBusiness), personNames = keep(value.personNames, toPerson);
  const next = { ...value, confirmedAt: now };
  delete next.hiddenNames; delete next.sameAs; delete next.businessNames; delete next.personNames;
  if (hidden.length) next.hiddenNames = hidden;
  if (sameAs.length) next.sameAs = sameAs;
  if (businessNames.length) next.businessNames = businessNames;
  if (personNames.length) next.personNames = personNames;
  const counts = { hidden: hidden.length, sameAs: sameAs.length, business: businessNames.length, person: personNames.length };
  publish(target, next);
  try { readSelfLinks(target, dataClass); } catch (error) { fs.rmSync(target); throw error; }
  return { ...counts, digest: hash(fs.readFileSync(target)) };
}

export function main() {
  return selfLinksCLI({ selfLinkCandidates, confirmSelfLinks, saveOwnerNameRule, updateNameRule });
}
if (require.main === module) main();

export { selfLinkCandidates, confirmSelfLinks, saveOwnerNameRule, updateNameRule };
