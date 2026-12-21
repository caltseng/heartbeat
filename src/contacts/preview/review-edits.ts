import { hash, hashJSON, readPrivateFile, requireValue } from '../core/lib.ts';
import { replayEditJournal } from '../sheet/edit-store.ts';
import { validatePeopleLinks } from '../links/link-files.ts';
import { memberGroupKey, memberRef } from '../model/connection-identity.ts';
import { contactSnapshotGraph } from '../model/connection-graph.ts';
import { loadContactImport, type ContactImportOptions, type LoadedContactImport } from '../model/contact-import.ts';
import type { PeopleLinks } from '../model/connection-types.ts';
import type { ReviewAttention } from '../model/people-review.ts';
import { linkConflict, linkPeopleFile, prepareLinkPeople, rejectionMatches, type LinkPeopleData } from './link-people-data.ts';

// Every Review links choice the owner saves lives in the helper's edit store under one key per draft scope. Builds merge
// all of them, oldest to newest, into the owner-confirmed people links, so no saved choice waits for a manual download.
export const LINK_DRAFT_PREFIX = 'heartbeat.linkPeople.v1:';
export const REVIEW_EDITS_FILE = 'review-edits.json';
// The journal also keeps replaced values until the helper next compacts it.
const MAX_REVIEW_EDIT_BYTES = 256 * 1024 * 1024;
const MAX_ROUNDS = 4;

type Kind = 'confirmed' | 'rejected';
interface SavedChoice { person: string; contact: string; kind: Kind; scope: string }
type StaleReason = ReviewAttention['reason'];
interface ReportedChoice { kind: Kind; person: string; contact: string; label: string; reason?: StaleReason }
interface ReviewEditsReport {
  file: string; inputDigest: string; scopes: number; choices: number; applied: number; alreadyApplied: number;
  unreadable: number; stale: ReportedChoice[]; ambiguous: ReportedChoice[];
  rule: string;
}

// The helper journal (heartbeat-edits.jsonl) or its exported snapshot ({ kind: 'heartbeat-edits', entries }); never written.
function readReviewEdits(file: string) {
  const bytes = readPrivateFile(file, MAX_REVIEW_EDIT_BYTES, 'Choose the bounded, non-redirected helper edit store or its exported edits.');
  const text = bytes.toString('utf8');
  let entries: [string, string][], exported: unknown;
  try { exported = JSON.parse(text); } catch { exported = undefined; }
  if (exported && typeof exported === 'object' && (exported as { kind?: unknown }).kind === 'heartbeat-edits') {
    const values = (exported as { entries?: unknown }).entries;
    requireValue(values !== null && typeof values === 'object' && !Array.isArray(values), 'Exported edits need their saved entries.');
    entries = Object.entries(values as Record<string, unknown>).filter((pair): pair is [string, string] => typeof pair[1] === 'string');
  } else entries = [...replayEditJournal(text).entries];
  // Oldest write first, as the store keeps them.
  const scopes = entries.filter(([key]) => key.startsWith(LINK_DRAFT_PREFIX));
  return { entries: scopes, inputDigest: hash(bytes), digest: scopes.length ? hashJSON(scopes) : undefined };
}

// Newest choice wins for each person and contact, and a newer link replaces an older link for the same person. Older
// choices that disagree with a newer one are reported, not silently dropped.
function resolveChoices(entries: [string, string][]) {
  let unreadable = 0;
  const saved: SavedChoice[] = [];
  for (const [key, value] of entries) {
    let drafts: unknown;
    try { drafts = JSON.parse(value); } catch { unreadable++; continue; }
    if (!Array.isArray(drafts)) { unreadable++; continue; }
    const scope = key.slice(LINK_DRAFT_PREFIX.length);
    for (const draft of drafts) {
      if (draft?.kind === 'none') continue;
      if (typeof draft?.person !== 'string' || typeof draft?.contact !== 'string' || !['confirmed', 'rejected'].includes(draft.kind)) {
        unreadable++; continue;
      }
      saved.push({ person: draft.person, contact: draft.contact, kind: draft.kind, scope });
    }
  }
  const pairs = new Map<string, SavedChoice>(), linked = new Map<string, SavedChoice>();
  const kept: SavedChoice[] = [], ambiguous: SavedChoice[] = [];
  for (const choice of [...saved].reverse()) {
    const pair = JSON.stringify([choice.person, choice.contact]), newer = pairs.get(pair);
    if (newer) { if (newer.kind !== choice.kind) ambiguous.push(choice); continue; }
    if (choice.kind === 'confirmed') {
      if (linked.has(choice.person)) { ambiguous.push(choice); continue; }
      linked.set(choice.person, choice);
    }
    pairs.set(pair, choice);
    kept.push(choice);
  }
  return { choices: kept.reverse(), ambiguous: ambiguous.reverse(), unreadable, scopes: entries.length };
}

type Outcome = 'applied' | 'apply' | StaleReason;

// Mirrors the Review links page: a choice applies only to its own person and contact and never over a hard conflict.
function classify(data: LinkPeopleData, choice: SavedChoice, accepted: SavedChoice[]): Outcome {
  const row = data.rows.find(r => r.key === choice.person), index = data.contacts.findIndex(c => c.key === choice.contact);
  // A saved link made from this exact person is already in the people links even when the linked row now has another key.
  if (!row && choice.kind === 'confirmed' && [...data.savedPeople, ...data.people].some(person =>
    person.members.some(member => member.source === 'google-contacts' &&
      (data.contactAliases[member.sourceKey] ?? member.sourceKey) === choice.contact) &&
    memberGroupKey(person.members.filter(member => member.source !== 'google-contacts').map(memberRef)) === choice.person))
    return 'applied';
  if (!row || !row.identity?.accounts.length) return 'missing-person';
  if (index < 0) return 'missing-contact';
  if (choice.kind === 'rejected') {
    if (row.inferredTarget === index && row.confirmedMatch) return row.confirmedMatch === 'review' ? 'apply' : 'conflict';
    if (data.activeRejections.some(r => rejectionMatches(r, row) && r.contact === choice.contact)) return 'applied';
    return row.inferredTarget === undefined ? 'apply' : 'conflict';
  }
  if (row.inferredTarget !== undefined) return row.inferredTarget === index && row.confirmedMatch ? 'applied' :
    row.inferredTarget === index ? 'apply' : 'conflict';
  const blocked = row.exactTargets.some(targets => !targets.includes(index)) || !!linkConflict(row.facts) ||
    data.boundFacts[index].some(facts => facts.id !== row.id && !!linkConflict(row.facts, facts)) ||
    accepted.some(other => other.kind === 'confirmed' && other.contact === choice.contact &&
      !!linkConflict(row.facts, data.rows.find(r => r.key === other.person)?.facts));
  return blocked ? 'conflict' : 'apply';
}

function peopleLinksValue(file: ReturnType<typeof linkPeopleFile>, dataClass: string): PeopleLinks {
  const originalBytes = Buffer.from(JSON.stringify(file, null, 2) + '\n');
  return { ...validatePeopleLinks(JSON.parse(originalBytes.toString('utf8')), dataClass), originalBytes, inputDigest: hash(originalBytes) };
}

const graphFor = (loaded: LoadedContactImport, buildAt: string) =>
  contactSnapshotGraph({ ...loaded, buildAt, muse: loaded.graphMuse, collectLinkEvidence: true });

function labelFor(data: LinkPeopleData | null, choice: SavedChoice) {
  return data?.rows.find(row => row.key === choice.person)?.label ??
    data?.contacts.find(contact => contact.key === choice.contact)?.name ?? 'An earlier choice';
}

interface ReviewEditsLoad {
  report: ReviewEditsReport; entries: [string, string][]; merged: PeopleLinks | undefined;
  inputPeopleLinks: LoadedContactImport['originalPeopleLinks'];
}

// Loads the build inputs with every saved Review links choice merged into the people links the build applies.
function loadWithReviewEdits(options: ContactImportOptions, buildAt: string):
  { imported: LoadedContactImport & { reviewEditsDigest?: string }; reviewEdits?: ReviewEditsLoad } {
  if (options.reviewEditsFile === undefined) return { imported: loadContactImport(options) };
  const read = readReviewEdits(options.reviewEditsFile);
  const resolved = resolveChoices(read.entries);
  const original: ContactImportOptions = { ...options, reviewEditsFile: undefined };
  let imported = loadContactImport(original), merged: PeopleLinks | undefined;
  const inputPeopleLinks = imported.originalPeopleLinks;
  let remaining = resolved.choices, applied = 0, alreadyApplied = 0;
  let stale: { choice: SavedChoice; reason: StaleReason }[] = [], data: LinkPeopleData | null = null;
  for (let round = 0; remaining.length; round++) {
    data = imported.linkReviewEvidence ? prepareLinkPeople(imported, graphFor(imported, buildAt)) : null;
    if (!data) { stale = remaining.map(choice => ({ choice, reason: 'missing-person' as const })); break; }
    let apply: SavedChoice[] = [];
    stale = [];
    for (const choice of remaining) {
      const outcome = classify(data, choice, apply);
      if (outcome === 'applied') alreadyApplied++;
      else if (outcome === 'apply') apply.push(choice);
      else stale.push({ choice, reason: outcome });
    }
    if (!apply.length || round === MAX_ROUNDS - 1) {
      stale.push(...apply.map(choice => ({ choice, reason: 'conflict' as const })));
      break;
    }
    const decisions = (choices: SavedChoice[]) => choices.map(({ person, contact, kind }) => ({ person, contact, kind }));
    let file: ReturnType<typeof linkPeopleFile>;
    try { file = linkPeopleFile(data, decisions(apply), buildAt); }
    catch {
      // Keep every choice that applies on its own; report the rest.
      const fits: SavedChoice[] = [];
      for (const choice of apply) {
        try { linkPeopleFile(data, decisions([...fits, choice]), buildAt); fits.push(choice); }
        catch { stale.push({ choice, reason: 'conflict' }); }
      }
      apply = fits;
      if (!apply.length) break;
      file = linkPeopleFile(data, decisions(apply), buildAt);
    }
    merged = peopleLinksValue(file, data.dataClass);
    imported = loadContactImport({ ...original, peopleLinksValue: merged });
    applied += apply.length;
    remaining = stale.map(item => item.choice);
  }
  const report = (choice: SavedChoice, reason?: StaleReason): ReportedChoice => ({ kind: choice.kind, person: choice.person,
    contact: choice.contact, label: labelFor(data, choice), ...(reason ? { reason } : {}) });
  const staleReports = stale.map(({ choice, reason }) => report(choice, reason));
  // Stale choices are listed with the saved links to check, so the owner sees every choice that is not in effect.
  imported.reviewAttention.push(...staleReports.map((item): ReviewAttention => ({
    kind: item.kind === 'confirmed' ? 'Confirmation' : 'Rejection', label: item.label, reason: item.reason })));
  const reviewEdits: ReviewEditsReport = { file: REVIEW_EDITS_FILE, inputDigest: read.inputDigest, scopes: resolved.scopes,
    choices: resolved.choices.length, applied, alreadyApplied, unreadable: resolved.unreadable, stale: staleReports,
    ambiguous: resolved.ambiguous.map(choice => report(choice)),
    rule: 'every saved Review links choice in the helper edit store, from every draft scope, joins the provided people links; ' +
      'the newest choice wins for each person and contact; older conflicting choices are listed as ambiguous and choices that no longer apply as stale' };
  return { imported: { ...imported, reviewEditsDigest: read.digest },
    reviewEdits: { report: reviewEdits, entries: read.entries, merged, inputPeopleLinks } };
}

export { loadWithReviewEdits, readReviewEdits, resolveChoices };
export type { ReviewEditsReport };
