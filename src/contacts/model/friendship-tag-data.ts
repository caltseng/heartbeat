import type { ContactSnapshot } from './contact-data.ts';
import { createGuard, readPrivateJSON } from '../core/lib.ts';
import { FRIENDSHIP_TAG_RULE, MAX_FRIENDSHIP_TAGS, friendshipTagKey, isFriendshipTag } from './sheet-tables.ts';

const CATALOGUE_KIND = 'friendship-tag-catalogue';
const catalogueGuard = createGuard('invalid_friendship_tag_catalogue');

const MAX_RELATIONSHIPS = 500;
interface FriendshipTagRelationship { child: string; parent: string }
interface RetiredFriendshipTag { tag: string; mergeInto?: string }
interface FriendshipTagRules {
  christianDefaultTags?: string[];
  retiredTags?: RetiredFriendshipTag[];
}
interface FriendshipTagCatalogue extends FriendshipTagRules { tags: string[]; relationships: FriendshipTagRelationship[] }

// An owner-saved reusable vocabulary: labels offered as choices only. It never assigns a tag, creates a draft or joins
// identity evidence, and is not bound to one Sheet so the same vocabulary can be reused across rebuilds. Optional
// relationships make a child label imply its parent labels (transitively); they also never write tags.
function parseFriendshipTagCatalogue(value: unknown, dataClass: string): FriendshipTagCatalogue {
  catalogueGuard(typeof value === 'object' && value !== null && !Array.isArray(value), 'Friendship tag catalogue must be a JSON object.');
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter(key => !['relationships', 'christianDefaultTags', 'retiredTags'].includes(key)).sort().join();
  catalogueGuard(keys === 'dataClass,kind,schemaVersion,tags' && record.schemaVersion === 1 &&
    record.kind === CATALOGUE_KIND && record.dataClass === dataClass,
  `Friendship tag catalogue needs schemaVersion 1, kind "${CATALOGUE_KIND}", dataClass "${dataClass}", tags and only supported optional fields.`);
  const tags = record.tags;
  catalogueGuard(Array.isArray(tags) && tags.length <= MAX_FRIENDSHIP_TAGS,
    `Friendship tag catalogue tags must be an array of at most ${MAX_FRIENDSHIP_TAGS} labels.`);
  const labels = new Map<string, string>();
  for (const tag of tags as unknown[]) {
    catalogueGuard(isFriendshipTag(tag), FRIENDSHIP_TAG_RULE);
    catalogueGuard(!labels.has(friendshipTagKey(tag as string)), 'Friendship tag catalogue lists the same label twice.');
    labels.set(friendshipTagKey(tag as string), tag as string);
  }
  const label = (input: unknown) => {
    const canonical = typeof input === 'string' ? labels.get(friendshipTagKey(input)) : undefined;
    catalogueGuard(canonical !== undefined, 'Friendship tag rules may only name labels listed in the catalogue tags.');
    return canonical!;
  };
  const retired = new Set<string>(), retiredTags: RetiredFriendshipTag[] = [];
  if (record.retiredTags !== undefined) {
    catalogueGuard(Array.isArray(record.retiredTags) && record.retiredTags.length <= labels.size,
      'Retired tags must be a bounded list of catalogue labels with optional merge targets.');
    for (const entry of record.retiredTags as unknown[]) {
      catalogueGuard(typeof entry === 'object' && entry !== null &&
        ['tag', 'mergeInto,tag'].includes(Object.keys(entry).sort().join()), 'Invalid retired tag entry.');
      const { tag: source, mergeInto: target } = entry as Record<string, unknown>;
      const tag = label(source);
      catalogueGuard(!retired.has(tag), 'Retired tags must be distinct.');
      retired.add(tag);
      retiredTags.push(target === undefined ? { tag } : { tag, mergeInto: label(target) });
    }
    catalogueGuard(retiredTags.every(entry => !entry.mergeInto || !retired.has(entry.mergeInto)),
      'Merge targets must be active catalogue tags.');
  }
  const defaults = new Set<string>();
  if (record.christianDefaultTags !== undefined) {
    catalogueGuard(Array.isArray(record.christianDefaultTags) && record.christianDefaultTags.length <= labels.size,
      'Christian defaults must be a bounded list of catalogue labels.');
    for (const input of record.christianDefaultTags as unknown[]) {
      const tag = label(input);
      catalogueGuard(!retired.has(tag) && !defaults.has(tag), 'Christian defaults must be distinct active catalogue tags.');
      defaults.add(tag);
    }
  }
  const relationships = validateRelationships(record.relationships, labels)
    .filter(({ child, parent }) => !retired.has(child) && !retired.has(parent));
  return { tags: tags as string[], relationships,
    ...(defaults.size ? { christianDefaultTags: [...defaults] } : {}),
    ...(retiredTags.length ? { retiredTags } : {}) };
}

// Relationships name catalogue labels (by the canonical tag comparison) and are stored with the catalogue spelling. Self-links,
// repeated pairs, unknown labels and cycles are rejected, so every child's ancestors are finite and well defined.
function validateRelationships(value: unknown, labels: Map<string, string>): FriendshipTagRelationship[] {
  if (value === undefined) return [];
  catalogueGuard(Array.isArray(value) && value.length <= MAX_RELATIONSHIPS,
    `Friendship tag relationships must be an array of at most ${MAX_RELATIONSHIPS} child-parent pairs.`);
  const pairs = new Set<string>(), relationships: FriendshipTagRelationship[] = [];
  for (const row of value as unknown[]) {
    catalogueGuard(typeof row === 'object' && row !== null && !Array.isArray(row) && Object.keys(row).sort().join() === 'child,parent' &&
      isFriendshipTag((row as Record<string, unknown>).child) && isFriendshipTag((row as Record<string, unknown>).parent),
    `Each friendship tag relationship needs exactly a child and a parent label. ${FRIENDSHIP_TAG_RULE}`);
    const { child, parent } = row as { child: string; parent: string };
    const childKey = friendshipTagKey(child), parentKey = friendshipTagKey(parent);
    catalogueGuard(labels.has(childKey) && labels.has(parentKey), 'Friendship tag relationships may only name labels listed in the catalogue tags.');
    catalogueGuard(childKey !== parentKey, 'A friendship tag cannot be its own parent.');
    const pair = JSON.stringify([childKey, parentKey]);
    catalogueGuard(!pairs.has(pair), 'Friendship tag relationships list the same child-parent pair twice.');
    pairs.add(pair);
    relationships.push({ child: labels.get(childKey), parent: labels.get(parentKey) });
  }
  const parents = parentMap(relationships, friendshipTagKey), state = new Map<string, 'visiting' | 'done'>();
  const visit = (key: string) => {
    catalogueGuard(state.get(key) !== 'visiting', 'Friendship tag relationships must not form a cycle.');
    if (state.get(key) === 'done') return;
    state.set(key, 'visiting');
    for (const parent of parents.get(key) ?? []) visit(friendshipTagKey(parent));
    state.set(key, 'done');
  };
  for (const key of parents.keys()) visit(key);
  return relationships;
}

const parentMap = (relationships: FriendshipTagRelationship[], tagKey: typeof friendshipTagKey) => {
  const parents = new Map<string, string[]>();
  for (const { child, parent } of relationships) {
    const key = tagKey(child);
    parents.set(key, [...parents.get(key) ?? [], parent]);
  }
  return parents;
};

// Effective tags are the explicit tags (kept first, in order and spelling) followed by every ancestor not already present by
// the canonical comparison. Each inherited tag records the explicit tags it comes from, so a parent shared by two children or
// also selected explicitly is never duplicated and stays while any source remains.
function createFriendshipTagResolver(relationships: FriendshipTagRelationship[], tagKey: typeof friendshipTagKey) {
  const parents = parentMap(relationships, tagKey);
  return (explicit: string[]) => {
    const keys = new Set(explicit.map(tagKey));
    const inherited = new Map<string, { tag: string; via: string[] }>();
    for (const source of explicit) {
      const queue = [...parents.get(tagKey(source)) ?? []], seen = new Set<string>();
      while (queue.length) {
        const tag = queue.shift(), key = tagKey(tag);
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push(...parents.get(key) ?? []);
        if (keys.has(key)) continue;
        const entry = inherited.get(key) ?? { tag, via: [] };
        entry.via.push(source);
        inherited.set(key, entry);
      }
    }
    return { effective: [...explicit, ...[...inherited.values()].map(entry => entry.tag)], inherited: [...inherited.values()] };
  };
}

function validateFriendshipTagCatalogue(value: unknown, dataClass: string): string[] {
  return parseFriendshipTagCatalogue(value, dataClass).tags;
}

function readFriendshipTagCatalogue(file: string, dataClass: string) {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, dataClass, 'Friendship tag catalogue', 64 * 1024,
    'Choose a bounded, non-redirected friendship tag catalogue.');
  return { ...parseFriendshipTagCatalogue(value, dataClass), originalBytes, inputDigest };
}

function projectFriendshipTagCatalogue(tags: string[] | null, relationships: FriendshipTagRelationship[] | null,
  dataClass: ContactSnapshot['dataClass'], rules?: FriendshipTagRules) {
  catalogueGuard(tags !== null || !relationships?.length && !rules?.retiredTags?.length && !rules?.christianDefaultTags?.length,
    'Friendship tag rules and relationships need the catalogue that lists their labels.');
  return tags === null ? null : parseFriendshipTagCatalogue({ schemaVersion: 1, dataClass, kind: CATALOGUE_KIND,
    tags, ...(relationships?.length ? { relationships } : {}), ...rules }, dataClass);
}

const PROPOSALS_KIND = 'friendship-tag-proposals', MAX_PROPOSALS = 5000, MAX_REASON = 280;
const proposalsGuard = createGuard('invalid_friendship_tag_proposals');
// Plain text only: no control, zero-width or bidirectional formatting characters that could disguise what is shown.
const UNSAFE_TEXT = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/;
interface FriendshipTagProposal { contactId: string; proposedTags: string[]; reason: string }

// Owner-prepared proposals are review prompts only: separate from Sheet tags, drafts and the catalogue. They are pinned to
// one Sheet tab's identity fingerprint and each contact's starting tags; a proposal whose contact's tags have since changed
// is stale and is not offered.
function validateFriendshipTagProposals(value: unknown, snapshot: ContactSnapshot): { proposals: FriendshipTagProposal[]; stale: number } {
  proposalsGuard(snapshot.sheet !== undefined, 'Friendship tag proposals need a selected Sheet.');
  proposalsGuard(typeof value === 'object' && value !== null && !Array.isArray(value), 'Friendship tag proposals must be a JSON object.');
  const record = value as Record<string, unknown>;
  proposalsGuard(Object.keys(record).sort().join() ===
    'dataClass,idColumn,kind,proposals,schemaVersion,selectedTab,sheetIdentityFingerprint,spreadsheetId' &&
    record.schemaVersion === 1 && record.kind === PROPOSALS_KIND && record.idColumn === 'Contact ID',
  `Friendship tag proposals need exactly schemaVersion 1, kind "${PROPOSALS_KIND}", dataClass, spreadsheetId, selectedTab, ` +
    'idColumn "Contact ID", sheetIdentityFingerprint and proposals.');
  proposalsGuard(record.dataClass === snapshot.dataClass && record.spreadsheetId === snapshot.sheet.spreadsheetId &&
    record.selectedTab === snapshot.sheet.selectedTab && record.sheetIdentityFingerprint === snapshot.sheet.identityFingerprint,
  'Friendship tag proposals were prepared for a different Sheet, tab, data class or Sheet identity; prepare them again.',
  'friendship_tag_proposals_stale');
  const rows = record.proposals;
  proposalsGuard(Array.isArray(rows) && rows.length <= MAX_PROPOSALS, `Friendship tag proposals must be an array of at most ${MAX_PROPOSALS}.`);
  const contacts = new Map(snapshot.contacts.map(contact => [contact.id, contact]));
  const seen = new Set<string>(), proposals: FriendshipTagProposal[] = [];
  let stale = 0;
  const tagList = (tags: unknown, min: number, plain = false) => {
    proposalsGuard(Array.isArray(tags) && tags.length >= min && tags.length <= MAX_FRIENDSHIP_TAGS &&
      tags.every(tag => isFriendshipTag(tag) && !(plain && UNSAFE_TEXT.test(tag as string))) &&
      new Set(tags.map(friendshipTagKey)).size === tags.length,
    `Proposal tags must be ${min}-${MAX_FRIENDSHIP_TAGS} distinct labels. ${FRIENDSHIP_TAG_RULE}` +
      (plain ? ' Proposed labels also exclude zero-width and bidirectional formatting characters.' : ''));
    return tags as string[];
  };
  for (const row of rows as unknown[]) {
    proposalsGuard(typeof row === 'object' && row !== null && !Array.isArray(row) &&
      Object.keys(row).sort().join() === 'contactId,currentTags,proposedTags,reason',
    'Each proposal needs exactly contactId, currentTags, proposedTags and reason.');
    const { contactId, currentTags, proposedTags, reason } = row as Record<string, unknown>;
    proposalsGuard(typeof contactId === 'string' && contactId !== '', 'Each proposal needs a Sheet Contact ID.');
    proposalsGuard(!seen.has(contactId as string), 'Each contact may appear only once in friendship tag proposals.');
    seen.add(contactId as string);
    const contact = contacts.get(contactId as string);
    proposalsGuard(contact !== undefined, 'Friendship tag proposals name a Contact ID that is not in this Sheet.');
    const current = tagList(currentTags, 0), proposed = tagList(proposedTags, 1, true);
    const currentKeys = new Set(current.map(friendshipTagKey));
    proposalsGuard(proposed.every(tag => !currentKeys.has(friendshipTagKey(tag))) &&
      current.length + proposed.length <= MAX_FRIENDSHIP_TAGS,
    `Proposed tags must add new labels and keep each contact within ${MAX_FRIENDSHIP_TAGS} tags.`);
    proposalsGuard(typeof reason === 'string' && reason.length > 0 && reason.length <= MAX_REASON && reason === reason.trim() &&
      !UNSAFE_TEXT.test(reason), `Each proposal needs a plain-text reason of 1-${MAX_REASON} characters without control or formatting characters.`);
    const tags = contact.sheet.friendshipTags;
    if (tags.length !== current.length || tags.some((tag, index) => tag !== current[index])) { stale++; continue; }
    proposals.push({ contactId: contactId as string, proposedTags: proposed, reason: reason as string });
  }
  return { proposals, stale };
}

function readFriendshipTagProposals(file: string, snapshot: ContactSnapshot) {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, snapshot.dataClass, 'Friendship tag proposals', 1024 * 1024,
    'Choose a bounded, non-redirected friendship tag proposals file.');
  return { ...validateFriendshipTagProposals(value, snapshot), value, originalBytes, inputDigest };
}

export { readFriendshipTagCatalogue, validateFriendshipTagCatalogue, parseFriendshipTagCatalogue,
  projectFriendshipTagCatalogue, parentMap, createFriendshipTagResolver, readFriendshipTagProposals, validateFriendshipTagProposals };
export type { FriendshipTagRelationship, FriendshipTagCatalogue, FriendshipTagRules };
