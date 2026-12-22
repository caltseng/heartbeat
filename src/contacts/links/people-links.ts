import fs from 'node:fs';
import path from 'node:path';
import { readMuseRecency } from './messages-observations.ts';
import { mergeNativeMeta, readNativeMetaInput } from './native-meta-inputs.ts';
import { gmailPeople, participantKey } from '../model/connection-identity.ts';
import { readSelfLinks } from './link-files.ts';
import type { PersonMember } from '../model/connection-types.ts';
import { readGmailMetadata } from '../sources/gmail-metadata.ts';
import { projectGoogleCSV } from '../model/contact-data.ts';
import { requireValue, publish, publishText, readPrivateFile, manualOutputLocation, escape } from '../core/lib.ts';
import { peopleLinksCLI } from './links-cli.ts';
import { confirmPeopleLinks } from './link-confirmation.ts';
import { comparableName, emailKey } from '../core/identity.ts';

// Same-name chat participants and contact-bridged email addresses are only proposals; nothing joins until the owner approves.
function peopleLinkCandidates(options: { muse: string[]; nativeMeta?: string[]; gmail?: string; contacts?: string; selfLinks?: string;
  output: string }, dataClass = 'private') {
  const folder = manualOutputLocation(path.resolve(options.output), dataClass);
  requireValue(fs.readdirSync(folder).length === 0, 'Choose a fresh empty review directory.', 'existing_output');
  const nativeFiles = options.nativeMeta ?? [];
  requireValue(options.muse.length <= 2 && nativeFiles.length <= 3 && options.muse.length + nativeFiles.length >= 1,
    'Choose one or two Muse snapshots and/or protected native exports.');
  const museSnapshots = options.muse.map(file => readMuseRecency(path.resolve(file), dataClass));
  requireValue(museSnapshots.every(source => source.source !== 'text-messages'), 'Review Google Messages identities in the contact dashboard.');
  requireValue(museSnapshots.every(source => source.source !== 'whatsapp'), 'Review WhatsApp identities in the contact dashboard.');
  requireValue(new Set(museSnapshots.map(source => source.source)).size === museSnapshots.length, 'Duplicate Muse source snapshot.');
  const native = nativeFiles.map(file => readNativeMetaInput(path.resolve(file), dataClass));
  // Native chats use the same Muse merge as the dashboard, so candidate slots match the chart's participant slots.
  const selfLinks = options.selfLinks === undefined ? null : readSelfLinks(options.selfLinks, dataClass);
  const muse = mergeNativeMeta(museSnapshots, native, { selfLinks }).graph;
  const gmail = options.gmail === undefined ? null : readGmailMetadata(path.resolve(options.gmail), dataClass);
  let contacts = null;
  if (options.contacts !== undefined) {
    contacts = projectGoogleCSV(readPrivateFile(options.contacts, 10 * 1024 * 1024,
      'Choose a non-redirected contacts CSV.', dataClass), dataClass as 'private');
  }
  const byName = new Map<string, { displayName: string; members: PersonMember[]; chats: Set<string>; bridge: string | null }>();
  // Two same-name entries in one chat are visibly different people, so that name is never proposed.
  const sameChat = new Set<string>();
  for (const source of muse) {
    // GroupMe members carry user IDs only; they join people through owner-reviewed user_id members, never same-name proposals.
    const platform = source.source;
    if (platform === 'groupme' || platform === 'text-messages') continue;
    const self = new Set((source.selfIds ?? []).map(id => participantKey(platform, id)).filter(Boolean));
    source.records.forEach(record => record.participants.forEach((participant, participantIndex) => {
      const name = comparableName(participant.name), at = `${platform}|${record.reportedChatId}|${participantIndex}`;
      if (name === null || participant.id !== null || record.reportedChatId === null || self.has(participantKey(platform, participant.id)) ||
        name === selfLinks?.ownerName || selfLinks?.has(at)) return;
      const entry = byName.get(name) ?? { displayName: participant.name, members: [], chats: new Set(), bridge: null };
      const chat = `${platform}|${record.reportedChatId}`;
      if (entry.chats.has(chat)) sameChat.add(name);
      entry.members.push({ source: platform, reportedChatId: record.reportedChatId, participantIndex, participantName: participant.name });
      entry.chats.add(chat);
      byName.set(name, entry);
    }));
  }
  sameChat.forEach(name => byName.delete(name));
  let ambiguousNames = 0, bridged = 0;
  if (gmail && contacts) {
    const names = new Map<string, number>(), owners = new Map<string, Set<string>>();
    for (const contact of contacts.contacts) {
      const name = comparableName(contact.displayName);
      if (name !== null) names.set(name, (names.get(name) ?? 0) + 1);
      for (const address of contact.addresses.filter(a => a.type === 'email').flatMap(a => a.value.split(':::'))) {
        const key = emailKey(address.trim());
        if (key) owners.set(key, new Set([...owners.get(key) ?? [], contact.personId]));
      }
    }
    ambiguousNames = [...names.values()].filter(count => count > 1).length;
    const people = gmailPeople(gmail, selfLinks?.ownerAddresses);
    for (const address of people.correspondents) {
      const owner = owners.get(address);
      if (owner?.size !== 1) continue;
      const contact = contacts.contacts.find(c => c.personId === [...owner][0]), name = comparableName(contact.displayName);
      if (name === null || names.get(name) !== 1 || sameChat.has(name) || name === selfLinks?.ownerName) continue;
      const entry = byName.get(name) ?? { displayName: contact.displayName, members: [], chats: new Set(), bridge: null };
      entry.members.push({ source: 'gmail', address });
      entry.bridge = contact.displayName;
      byName.set(name, entry);
      bridged++;
    }
  }
  const numbered = [...byName.values()].filter(entry => entry.members.length >= 2).map((entry, index) => ({
    number: index + 1, displayName: entry.displayName, members: entry.members,
    evidence: { chats: entry.chats.size, emailAddresses: entry.members.filter(m => m.source === 'gmail').length,
      contactBridge: entry.bridge !== null } }));
  publish(path.join(folder, 'people-link-candidates.json'), { schemaVersion: 1, dataClass, kind: 'people-link-candidates',
    inputs: { muse: museSnapshots.map(source => source.inputDigest),
      ...(native.length ? { nativeMeta: native.map(source => source.inputDigest) } : {}), gmailInputDigest: gmail?.inputDigest ?? null,
      contactsInputDigest: contacts?.inputDigest ?? null }, candidates: numbered, ambiguousContactNames: ambiguousNames });
  publishText(path.join(folder, 'review.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Confirm people</title><style>body{font:14px system-ui;margin:24px;background:#fffdf9}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}
section{padding:12px;border:1px solid #ddd;border-radius:12px;background:#fff}b{font-size:20px}</style></head>
<body><h1>Confirm people</h1><p>Each card proposes that entries with exactly the same name, or an email address saved on exactly one of your contacts with that name, are one person. Approve only the numbers that really are one person. ${ambiguousNames} contact name(s) shared by several contacts are never used as a bridge.</p>
<main>${numbered.map(c => `<section><b>#${c.number}</b><h2>${escape(c.displayName)}</h2><p>${c.evidence.chats} chat(s)${
  c.evidence.emailAddresses ? ` · ${c.evidence.emailAddresses} email address(es) via your contact` : ''}</p></section>`).join('')}</main></body></html>\n`);
  return { candidates: numbered.length, entries: numbered.reduce((sum, c) => sum + c.members.length, 0), bridged };
}

export function main() {
  return peopleLinksCLI({ peopleLinkCandidates, confirmPeopleLinks });
}
if (require.main === module) main();

export { peopleLinkCandidates, confirmPeopleLinks };
