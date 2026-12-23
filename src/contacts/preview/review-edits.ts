import fs from 'node:fs';
import { decodeJSON, hash, hashJSON, readPrivateFile, requireValue } from '../core/lib.ts';
import { replayEditJournal } from '../sheet/edit-store.ts';
import { validatePeopleLinks } from '../links/link-files.ts';
import { memberGroupKey, memberRef } from '../model/connection-identity.ts';
import { contactSnapshotGraph } from '../model/connection-graph.ts';
import { loadContactImport, loadLegacyJournalBaselines, readReviewedLinkInputs,
  type ContactImportOptions, type LoadedContactImport } from '../model/contact-import.ts';
import type { ConnectionModel, PeopleLinks } from '../model/connection-types.ts';
import { LEGACY_CHART } from '../model/decision-keys.ts';
import { sheetBusinessChoices, sheetBusinessData } from './chart-preferences.ts';
import { reviewAccountResolver, reviewPersonKey, type ReviewAttention } from '../model/people-review.ts';
import { linkConflict, linkPeopleFile, prepareLinkPeople, rejectionMatches, reviewChoiceKey, type LinkPeopleData } from './link-people-data.ts';

// Every Review links choice the owner saves lives in the helper's edit store under one key per draft scope. Builds merge
// all of them, oldest to newest, into the owner-confirmed people links, so no saved choice waits for a manual download.
export const LINK_DRAFT_PREFIX = 'heartbeat.linkPeople.v1:';
export const REVIEW_EDITS_FILE = 'review-edits.json';
// The journal also keeps replaced values until the helper next compacts it.
const MAX_REVIEW_EDIT_BYTES = 256 * 1024 * 1024;
const MAX_ROUNDS = 4;

type Kind = 'confirmed' | 'rejected';
interface SavedChoice { person: string; contact: string; kind: Kind; scope: string; accounts?: string[]; unresolved?: true; unverifiedScope?: true }
type StaleReason = ReviewAttention['reason'];
interface ReportedChoice { kind: Kind; person: string; contact: string; label: string; reason?: StaleReason }
interface ReviewEditsReport {
  file: string; inputDigest: string; scopes: number; choices: number; applied: number; alreadyApplied: number; inSavedLinks: number;
  unreadable: number; businessSetAside: number; stale: ReportedChoice[]; ambiguous: ReportedChoice[];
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
  // The page leaves choices for people or contacts marked as a business out of its download; builds do the same.
  const chart = entries.find(([key]) => key === LEGACY_CHART)?.[1];
  return { entries: scopes, chart, inputDigest: hash(bytes),
    digest: scopes.length ? hashJSON(chart === undefined ? scopes : [scopes, chart]) : undefined };
}

interface BusinessRow { tag: string; aliases: string[]; basis: string | null }

// Mirrors the pages' businessState: the same directory, the owner's marks and the saved business basis.
function businessCheck(imported: Pick<LoadedContactImport, 'snapshot' | 'selfLinks'>, graph: ConnectionModel, chart: string | undefined): (tag: string) => boolean {
  const html = sheetBusinessData(sheetBusinessChoices(imported.snapshot, graph, imported.selfLinks), graph);
  const rows = JSON.parse(html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'))) as BusinessRow[];
  const directory = new Map<string, BusinessRow>(), counts = new Map<string, number>();
  for (const row of rows) if (!directory.has(row.tag)) directory.set(row.tag, row);
  for (const row of rows) for (const alias of row.aliases) counts.set(alias, (counts.get(alias) ?? 0) + 1);
  for (const row of rows) for (const alias of row.aliases) if (counts.get(alias) === 1 && !directory.has(alias)) directory.set(alias, row);
  let saved: { hide?: unknown; show?: unknown; combine?: unknown; business?: unknown; person?: unknown } | null;
  try { saved = chart === undefined ? null : JSON.parse(chart); } catch { return () => true; }
  // Unreadable business choices hide every choice on the page, so none is applied.
  if (saved !== null && (typeof saved !== 'object' || ![saved.hide, saved.show, saved.combine].every(Array.isArray))) return () => true;
  const list = (value: unknown) => new Set(Array.isArray(value) ? value as string[] : []);
  const business = list(saved?.business), person = list(saved?.person);
  const tagsFor = (tag: string) => {
    const row = directory.get(tag);
    return row ? [row.tag, ...row.aliases.filter(alias => directory.get(alias) === row)] : [tag];
  };
  return tag => {
    const states = tagsFor(tag).map(t => [business.has(t), person.has(t)]);
    const marked = states.some(state => state[0]), dismissed = states[0][1] || !states[0][0] && states.some(state => state[1]);
    return !dismissed && (marked || ['contacts', 'rule', 'automated'].includes(directory.get(tag)?.basis ?? ''));
  };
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
  return { saved, unreadable, scopes: entries.length };
}

function newestChoices(saved: SavedChoice[], resolved: ReadonlyMap<SavedChoice, SavedChoice>) {
  const pairs = new Map<string, SavedChoice>(), linked = new Set<string>();
  const kept: SavedChoice[] = [], ambiguous: SavedChoice[] = [];
  for (const choice of [...saved].reverse()) {
    const candidate = resolved.get(choice), person = candidate?.person ?? choice.person;
    const identity = candidate?.unverifiedScope ? ['unverified-scope', choice.scope, person] : ['person', person];
    const personKey = JSON.stringify(identity), pair = JSON.stringify([identity, choice.contact]), newer = pairs.get(pair);
    if (newer) { if (newer.kind !== choice.kind) ambiguous.push(choice); continue; }
    if (choice.kind === 'confirmed') {
      if (linked.has(personKey)) { ambiguous.push(choice); continue; }
      linked.add(personKey);
    }
    pairs.set(pair, choice);
    kept.push(choice);
  }
  return { choices: kept.reverse(), ambiguous: ambiguous.reverse() };
}

type Outcome = 'applied' | 'apply' | StaleReason;

function choiceInEffect(data: LinkPeopleData, choice: SavedChoice) {
  if (choice.kind === 'rejected') return data.activeRejections.some(rejection =>
    rejection.person === (choice.accounts ? memberGroupKey(choice.accounts) : choice.person) && rejection.contact === choice.contact);
  if (!choice.accounts) return false;
  const active = new Set(data.people.filter(person => person.members.some(member => member.source === 'google-contacts' &&
    (data.contactAliases[member.sourceKey] ?? member.sourceKey) === choice.contact)).flatMap(person => person.identity?.accounts ?? []));
  return choice.accounts.every(account => active.has(account));
}

// Mirrors the Review links page: a choice applies only to its own person and contact and never over a hard conflict.
function classify(data: LinkPeopleData, choice: SavedChoice, accepted: SavedChoice[]): Outcome {
  if (choice.unresolved) return 'missing-person';
  const row = data.rows.find(r => r.key === choice.person), index = data.contacts.findIndex(c => c.key === choice.contact);
  // A linked row can acquire other accounts; verify the saved accounts against active decisions, not held ones.
  if ((choice.kind === 'confirmed' || !row) && choiceInEffect(data, choice)) return 'applied';
  if (!row || !row.identity?.accounts.length) return 'missing-person';
  if (index < 0) return 'missing-contact';
  if (row.rejectionOnly && choice.kind === 'confirmed') return 'conflict';
  if (choice.kind === 'rejected') {
    // Separating an automatic or name-inferred join applies like the page's own Not the same.
    if (row.inferredTarget === index) return !row.confirmedMatch || row.confirmedMatch === 'review' ? 'apply' : 'conflict';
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

const encodedAccounts = (key: string) => /^accounts:[a-f0-9]{64}(?:\.[a-f0-9]{64})*$/.test(key) ?
  key.slice('accounts:'.length).split('.') : undefined;

function legacyChoices(data: LinkPeopleData, includeChatSlots: boolean) {
  const keys = new Map<string, string[] | null>();
  for (const row of data.rows) {
    if (!row.legacyKey || !row.identity?.accounts.length ||
      !includeChatSlots && (row.legacyChatSlots || row.members.some(member => 'reportedChatId' in member))) continue;
    keys.set(row.legacyKey, keys.has(row.legacyKey) ? null : row.identity.accounts);
  }
  return keys;
}

function verifiedLegacyChoices(data: LinkPeopleData, loaded: LoadedContactImport, journalDigest?: string, pageScope?: string) {
  const mailboxRefs = loaded.mailboxReviewRefs;
  const inputs = [data.inputs.reviewEvidenceDigest, loaded.peopleLinks?.inputDigest ?? null,
    ...(mailboxRefs.size ? [[...mailboxRefs].sort()] : []), ...(journalDigest ? [journalDigest] : [])];
  const scopes = journalDigest ? [hashJSON(inputs), hashJSON(['review-accounts', ...inputs])] : [hashJSON(inputs)];
  if (journalDigest) requireValue(scopes.filter(scope => scope === pageScope).length === 1,
    'The historical page scope does not match exactly one retained build format.', 'historical_page_mismatch');
  return { scope: journalDigest ? pageScope : scopes[0], keys: legacyChoices(data, true) };
}

function readHistoricalPage(page: { file: string; digest: string }) {
  const bytes = readPrivateFile(page.file, 64 * 1024 * 1024, 'Choose a bounded historical Review links page outside Git.');
  requireValue(hash(bytes) === page.digest, 'The historical review page does not match its pinned digest.', 'historical_page_changed');
  const matches = [...bytes.toString('utf8').matchAll(/<script id="link-people-data" type="application\/json">([\s\S]*?)<\/script>/g)];
  requireValue(matches.length === 1, 'The historical review page must contain one Review links data block.');
  const data = decodeJSON(Buffer.from(matches[0][1]), 'Historical Review links data');
  requireValue(typeof data?.draftScope === 'string' && /^[a-f0-9]{64}$/.test(data.draftScope),
    'The historical review page needs a valid draft scope.');
  requireValue(Array.isArray(data.rows), 'The historical review page needs its original rows.');
  const keys = new Map<string, string[] | null>();
  for (const row of data.rows) {
    requireValue(row && typeof row.key === 'string', 'The historical review page contains an invalid row.');
    const accounts = row.identity?.accounts;
    const valid = Array.isArray(accounts) && accounts.length > 0 &&
      accounts.every((account: unknown) => typeof account === 'string' && /^[a-f0-9]{64}$/.test(account));
    keys.set(row.key, keys.has(row.key) || !valid ? null : [...new Set<string>(accounts)].sort());
  }
  return { scope: data.draftScope as string, keys };
}

function resolveChoice(data: LinkPeopleData, choice: SavedChoice, resolve: ReturnType<typeof reviewAccountResolver>,
  legacy: ReadonlyMap<string, string[] | null>, requireVerified = false) {
  const keys = encodedAccounts(choice.person) ?? legacy.get(choice.person);
  if (!keys) return requireVerified ? { ...choice, unresolved: true as const, unverifiedScope: true as const } : choice;
  const current = keys.map(resolve);
  if (current.some(key => !key)) return { ...choice, unresolved: true as const,
    ...(requireVerified && !encodedAccounts(choice.person) ? { unverifiedScope: true as const } : {}) };
  const identity = reviewPersonKey(current);
  const person = reviewChoiceKey(identity.accounts);
  if (!data.rows.some(row => row.key === person)) {
    const matches = data.rows.filter(row => identity.accounts.every(account => row.identity?.accounts.includes(account)));
    if (matches.length === 1) {
      const [row] = matches;
      data.rows.push({ ...row, key: person, identity,
        members: row.members.filter(member => identity.accounts.includes(data.accountsByRef[memberRef(member)])) });
    }
  }
  return { ...choice, person, accounts: identity.accounts };
}

// The replay's resolution of one saved choice: a legacy key counts only through the build its draft scope verifies.
export function replayChoice(data: LinkPeopleData, graph: ConnectionModel, choice: SavedChoice, verifiedBuild: LinkPeopleData | null) {
  return resolveChoice(data, choice, reviewAccountResolver(graph), verifiedBuild ? legacyChoices(verifiedBuild, true) : legacyChoices(data, false),
    verifiedBuild !== null);
}

// An older journal choice that carries no verified identity is still the owner's saved decision when the supplied links,
// as they reach this build, hold that exact decision under the same legacy key. That saved link reports its own state
// (in effect, held or dropped with attention), so the choice is neither replayed nor reported a second time.
function savedLinkDecisions(data: LinkPeopleData, legacyRejectionKeys: ReadonlyMap<string, string[]>,
  resolve: (key: string) => string | null) {
  const contact = (key: string) => data.contactAliases[key] ?? key;
  const saved = new Set<string>();
  for (const person of data.savedPeople) {
    const refs = person.members.filter(member => member.source !== 'google-contacts').map(memberRef);
    for (const member of person.members) if (member.source === 'google-contacts' && refs.length)
      saved.add(JSON.stringify(['confirmed', memberGroupKey(refs), contact(member.sourceKey)]));
  }
  for (const rejection of data.rejections) saved.add(JSON.stringify(['rejected', rejection.person, contact(rejection.contact)]));
  return (choice: SavedChoice, candidate: SavedChoice) => {
    if (encodedAccounts(choice.person) || candidate.accounts || candidate.unresolved) return false;
    // A pinned rejection keeps the roster's accounts, which this build's reload translates once more.
    const accounts = choice.kind === 'rejected' ? legacyRejectionKeys.get(choice.person) : undefined;
    const persons = accounts ? [choice.person, memberGroupKey(accounts),
      reviewPersonKey(accounts.map(account => resolve(account) ?? account)).person] : [choice.person];
    return persons.some(person => saved.has(JSON.stringify([choice.kind, person, contact(choice.contact)])));
  };
}

// The same saved choice can sit in several draft scopes. A copy from a scope this build cannot verify is a duplicate of
// a copy with the identical legacy key, contact and kind that resolves to exactly one verified identity; the verified
// copy keeps its own place in the journal and is the one replayed.
function verifiedDuplicates(candidates: ReadonlyMap<SavedChoice, SavedChoice>) {
  const raw = (choice: SavedChoice) => JSON.stringify([choice.kind, choice.person, choice.contact]);
  const verified = new Map<string, string | null>();
  for (const [choice, candidate] of candidates) {
    if (encodedAccounts(choice.person) || !candidate.accounts) continue;
    const key = raw(choice), known = verified.get(key);
    verified.set(key, known === undefined || known === candidate.person ? candidate.person : null);
  }
  return new Set([...candidates].filter(([choice, candidate]) =>
    !candidate.accounts && !candidate.unresolved && !!verified.get(raw(choice))).map(([choice]) => choice));
}

function labelFor(data: LinkPeopleData | null, choice: SavedChoice) {
  return data?.rows.find(row => row.key === choice.person)?.label ??
    data?.contacts.find(contact => contact.key === choice.contact)?.name ?? 'An earlier choice';
}

interface ReviewEditsLoad {
  report: ReviewEditsReport; entries: [string, string][]; chart: string | undefined; merged: PeopleLinks | undefined;
  inputPeopleLinks: LoadedContactImport['originalPeopleLinks'];
}

// Loads the build inputs with every saved Review links choice merged into the people links the build applies.
function loadWithReviewEdits(options: ContactImportOptions, buildAt: string):
  { imported: LoadedContactImport & { reviewEditsDigest?: string }; reviewEdits?: ReviewEditsLoad } {
  const tuples = options.reviewedLinkInputs ?? readReviewedLinkInputs(options.reviewedLinkInputsFiles);
  const historicalDigests = new Map<string, string>();
  const historicalPages = new Map<string, ReturnType<typeof readHistoricalPage>>();
  for (const { historicalJournal, historicalPage } of tuples) {
    if (!historicalJournal) continue;
    requireValue(historicalPage !== undefined, 'A historical journal requires its pinned review page.');
    requireValue(!options.reviewEditsFile || fs.realpathSync(historicalJournal.file) !== fs.realpathSync(options.reviewEditsFile),
      'The historical journal must be an immutable copy, not the current journal.');
    const journal = readReviewEdits(historicalJournal.file);
    requireValue(journal.inputDigest === historicalJournal.digest && journal.digest !== undefined,
      'The historical journal does not match its pinned digest or has no Review links scope.', 'historical_journal_changed');
    historicalDigests.set(historicalJournal.file, journal.digest);
    historicalPages.set(historicalPage.file, readHistoricalPage(historicalPage));
  }
  options = { ...options, reviewedLinkInputs: tuples };
  const read = options.reviewEditsFile === undefined ? undefined : readReviewEdits(options.reviewEditsFile);
  const resolved = read && resolveChoices(read.entries);
  const original: ContactImportOptions = { ...options, reviewEditsFile: undefined };
  let imported = loadContactImport(original), merged: PeopleLinks | undefined;
  const inputPeopleLinks = imported.originalPeopleLinks;
  const hasLegacy = resolved?.saved.some(choice => !encodedAccounts(choice.person)) ?? false;
  const verified = new Map<string, ReturnType<typeof legacyChoices>>();
  const pinnedScopes = new Set<string>();
  if (imported.linkReviewEvidence && hasLegacy || tuples.some(tuple => tuple.historicalJournal)) {
    for (const { baseline, historicalJournal, historicalPage } of loadLegacyJournalBaselines(original, imported)) {
      if (!historicalJournal && !(imported.linkReviewEvidence && hasLegacy)) continue;
      const data = prepareLinkPeople(baseline, graphFor(baseline, buildAt));
      const page = historicalPage && historicalPages.get(historicalPage.file);
      const { scope, keys } = verifiedLegacyChoices(data, baseline,
        historicalJournal && historicalDigests.get(historicalJournal.file),
        page?.scope);
      if (scope && page) {
        const previous = pinnedScopes.has(scope) ? verified.get(scope) : undefined;
        requireValue(!previous || previous.size === page.keys.size && [...previous].every(([key, accounts]) =>
          page.keys.has(key) && JSON.stringify(accounts) === JSON.stringify(page.keys.get(key))),
        'Historical pages with the same scope have different rows.', 'historical_page_mismatch');
        verified.set(scope, page.keys);
        pinnedScopes.add(scope);
      } else if (scope && !pinnedScopes.has(scope)) verified.set(scope, keys);
    }
  }
  if (!read || !resolved) return { imported };
  let { choices: remaining, ambiguous } = newestChoices(resolved.saved, new Map());
  let choiceCount = remaining.length, applied = 0, alreadyApplied = 0, inSavedLinks = 0, setAside = 0;
  let inSavedLinksFile: ReturnType<typeof savedLinkDecisions> | undefined;
  let stale: { choice: SavedChoice; reason: StaleReason }[] = [], data: LinkPeopleData | null = null;
  const submitted: (readonly [SavedChoice, SavedChoice])[] = [];
  for (let round = 0; remaining.length; round++) {
    const graph = imported.linkReviewEvidence ? graphFor(imported, buildAt) : null;
    data = graph ? prepareLinkPeople(imported, graph) : null;
    if (!data) {
      if (round === 0) {
        const held = new Map(resolved.saved.filter(choice => pinnedScopes.has(choice.scope) && !encodedAccounts(choice.person))
          .map(choice => [choice, { ...choice, unresolved: true as const, unverifiedScope: true as const }]));
        ({ choices: remaining, ambiguous } = newestChoices(resolved.saved, held));
        choiceCount = remaining.length;
      }
      stale = remaining.map(choice => ({ choice, reason: 'missing-person' as const }));
      break;
    }
    if (round === 0 && hasLegacy) {
      const { scope, keys } = verifiedLegacyChoices(data, imported);
      if (scope && !pinnedScopes.has(scope)) verified.set(scope, keys);
    }
    const legacy = legacyChoices(data, false);
    const resolve = reviewAccountResolver(graph, imported.reviewedMuse);
    const candidates = new Map((round === 0 ? resolved.saved : remaining).map(choice => [choice,
      resolveChoice(data, choice, resolve, verified.get(choice.scope) ?? legacy, pinnedScopes.has(choice.scope))]));
    if (round === 0) {
      const duplicates = verifiedDuplicates(candidates);
      inSavedLinksFile = savedLinkDecisions(data, imported.legacyRejectionKeys, resolve);
      ({ choices: remaining, ambiguous } = newestChoices(resolved.saved.filter(choice => !duplicates.has(choice)), candidates));
      choiceCount = remaining.length;
      const isBusiness = businessCheck(imported, graph, read.chart), current = data;
      const eligible = remaining.filter(choice => {
        const candidate = candidates.get(choice);
        const row = candidate.unresolved ? undefined : current.rows.find(r => r.key === candidate.person);
        const contact = current.contacts.find(c => c.key === choice.contact);
        return !(row && isBusiness(row.businessTag)) && !(contact && isBusiness(contact.businessTag));
      });
      setAside = remaining.length - eligible.length;
      remaining = eligible;
      if (!remaining.length) break;
    }
    let apply: SavedChoice[] = [];
    stale = [];
    for (const choice of remaining) {
      const outcome = classify(data, candidates.get(choice), apply.map(other => candidates.get(other)));
      if (outcome === 'applied') alreadyApplied++;
      else if (outcome === 'apply') apply.push(choice);
      else if (inSavedLinksFile?.(choice, candidates.get(choice))) inSavedLinks++;
      else stale.push({ choice, reason: outcome });
    }
    if (!apply.length || round === MAX_ROUNDS - 1) {
      stale.push(...apply.map(choice => ({ choice, reason: 'conflict' as const })));
      break;
    }
    const decisions = (choices: SavedChoice[]) => choices.map(choice => {
      const { person, contact, kind } = candidates.get(choice);
      return { person, contact, kind };
    });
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
    submitted.push(...apply.map(choice => [choice, candidates.get(choice)] as const));
    remaining = stale.map(item => item.choice);
  }
  // A merged choice counts as applied only when the final build carries it out; the build can still hold it (for
  // example over a reviewed Sheet conflict), and then it is reported with its reason.
  const held: { choice: SavedChoice; reason: StaleReason }[] = [];
  if (submitted.length) {
    const graph = graphFor(imported, buildAt);
    data = prepareLinkPeople(imported, graph);
    const resolve = reviewAccountResolver(graph, imported.reviewedMuse);
    const legacy = legacyChoices(data, false);
    for (const [choice, sent] of submitted) {
      // Linking can change a legacy key's slot group, so check the identity the build submitted when it no longer resolves.
      const again = resolveChoice(data, choice, resolve, verified.get(choice.scope) ?? legacy);
      const current = again.accounts || again.unresolved ? again : sent;
      if (choiceInEffect(data, current) || !current.accounts && !current.unresolved && classify(data, current, []) === 'applied') applied++;
      else held.push({ choice, reason: current.unresolved ? 'missing-person' : 'conflict' });
    }
  }
  const report = (choice: SavedChoice, reason?: StaleReason): ReportedChoice => ({ kind: choice.kind, person: choice.person,
    contact: choice.contact, label: labelFor(data, choice), ...(reason ? { reason } : {}) });
  const attentionFor = (item: ReportedChoice): ReviewAttention => ({
    kind: item.kind === 'confirmed' ? 'Confirmation' : 'Rejection', label: item.label, reason: item.reason });
  const staleReports = stale.map(({ choice, reason }) => report(choice, reason));
  const heldReports = held.map(({ choice, reason }) => report(choice, reason));
  // Stale choices are listed with the saved links to check, so the owner sees every choice that is not in effect. The
  // build already lists the links it held, under the person or contact name.
  const listed = new Set(imported.reviewAttention.map(item => JSON.stringify([item.kind, item.label, item.reason])));
  const contactName = (item: ReportedChoice) => data?.contacts.find(contact => contact.key === item.contact)?.name;
  imported.reviewAttention.push(...staleReports.map(attentionFor), ...heldReports.map(attentionFor).filter((item, index) =>
    ![item.label, contactName(heldReports[index])].some(label => listed.has(JSON.stringify([item.kind, label, item.reason])))));
  staleReports.push(...heldReports);
  const reviewEdits: ReviewEditsReport = { file: REVIEW_EDITS_FILE, inputDigest: read.inputDigest, scopes: resolved.scopes,
    choices: choiceCount, applied, alreadyApplied, inSavedLinks, unreadable: resolved.unreadable, businessSetAside: setAside, stale: staleReports,
    ambiguous: ambiguous.map(choice => report(choice)),
    rule: 'every saved Review links choice in the helper edit store, from every draft scope, joins the provided people links; ' +
      'the newest choice wins for each person and contact; older conflicting choices are listed as ambiguous and choices that no longer apply as stale' };
  return { imported: { ...imported, reviewEditsDigest: read.digest },
    reviewEdits: { report: reviewEdits, entries: read.entries, chart: read.chart, merged, inputPeopleLinks } };
}

export { businessCheck, classify, loadWithReviewEdits, readHistoricalPage, readReviewEdits, resolveChoices };
export type { ReviewEditsReport };
