import path from 'node:path';
import { comparableName, phoneResolver } from '../core/identity.ts';
import { object, readPrivateFile, readPrivateJSON, publish, requireValue } from '../core/lib.ts';
import { localDate } from '../core/period.ts';
import type { LoadedContactImport } from '../model/contact-import.ts';
import type { ConnectionModel, Platform } from '../model/connection-types.ts';
import { memberGroupKey, memberRef, messagesOwner } from '../model/connection-identity.ts';
import { EDIT_STORE_MAX_BYTES } from '../model/triage-sync-protocol.ts';
import { readSavedEditEntries } from '../sheet/edit-store.ts';
import { rejectionMatches, type LinkPeopleData } from './link-people-data.ts';

export const COVERAGE_LEDGER = 'coverage-ledger.json';
const DAY = 86_400_000;
const sources = {
  messages: ['Google Messages', 'Refresh Google Messages.'],
  messenger: ['Messenger', 'Download the standard Facebook messages export.'],
  instagram: ['Instagram', 'Download the Instagram messages export.'],
  whatsapp: ['WhatsApp', 'Export WhatsApp chat metadata.'],
  groupme: ['GroupMe', 'Prepare a fresh GroupMe export.'],
  gmail: ['Gmail', 'Refresh the saved Gmail metadata.']
} satisfies Record<Platform, [string, string]>;
const platforms = Object.keys(sources) as Platform[];
const emptyCounts = () => ({ exactParticipantPhone: 0, groupMemberDate: 0, emailMemberDate: 0, unappliedReviewDecision: 0 });
type Counts = ReturnType<typeof emptyCounts>;
type Miss = { source: Platform; person: string; chat?: string; date: string };
export interface CoverageLedger {
  schemaVersion: 1;
  builtAt: string;
  sources: { source: Platform; label: string; asOf: string | null; daysStale: number | null;
    known: number | null; captured: number | null; completeness: 'missing' | 'partial' | 'complete' | 'unknown';
    nextAction: string | null; ownerMisses: { resolved: number; unresolved: number } }[];
  unusedEvidence: Counts;
}
export interface CoverageInputs {
  ownerMissesFile?: string;
  reviewEditsFile?: string;
  previousCoverageFiles?: readonly string[];
}

function readMisses(file: string | undefined, dataClass: string): Miss[] {
  if (!file) return [];
  const value: unknown = readPrivateJSON(file, dataClass, 'Owner misses', 256 * 1024,
    'Choose a bounded local owner assertions file outside Git.').value;
  object(value, ['schemaVersion', 'misses'], 'Owner misses');
  requireValue(value.schemaVersion === 1 && Array.isArray(value.misses), 'Invalid owner misses file.');
  return value.misses.map((entry: unknown) => {
    object(entry, ['source', 'person', 'chat', 'date'], 'Owner miss');
    const { source, person, chat, date } = entry;
    requireValue(platforms.some(platform => platform === source) && typeof person === 'string' && !!person.trim() &&
      (chat === undefined || typeof chat === 'string' && !!chat.trim()) && typeof date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(date) && day(date) === date, 'Invalid owner miss.');
    return { source: source as Platform, person, ...(typeof chat === 'string' && { chat }), date };
  });
}

function day(value: string | null | undefined) {
  const stamp = Date.parse(value ?? '');
  return Number.isFinite(stamp) ? new Date(stamp).toISOString().slice(0, 10) : null;
}

function reviewCount(entries: Record<string, string>, review: LinkPeopleData | null): number {
  const decisions = new Map<string, { kind: string; person: string; contact: string }>();
  for (const [key, value] of Object.entries(entries)) {
    if (!key.startsWith('heartbeat.linkPeople.v1:')) continue;
    const rows: unknown = JSON.parse(value);
    requireValue(Array.isArray(rows), 'Invalid saved Review links decisions.');
    for (const row of rows) {
      if (row?.kind === 'none') continue;
      requireValue((row?.kind === 'confirmed' || row?.kind === 'rejected') &&
        typeof row.person === 'string' && typeof row.contact === 'string', 'Invalid saved Review links decision.');
      decisions.set(JSON.stringify([row.kind, row.person, row.contact]), row);
    }
  }
  return [...decisions.values()].filter(decision => {
    const row = review?.rows.find(row => row.key === decision.person);
    const contact = review?.contactAliases[decision.contact] ?? decision.contact;
    if (!review) return true;
    if (decision.kind === 'rejected') return !review.activeRejections.some(saved => saved.contact === contact &&
      (saved.person === decision.person || row && rejectionMatches(saved, row)));
    return !review.people.some(saved => {
      const anchor = saved.members.find(member => member.source === 'google-contacts')?.sourceKey;
      if (!anchor || (review.contactAliases[anchor] ?? anchor) !== contact) return false;
      const refs = saved.members.filter(member => member.source !== 'google-contacts').map(memberRef);
      if (memberGroupKey(refs) === decision.person) return true;
      return row && (saved.together ?? [saved.identity?.accounts ?? []]).some(group =>
        group.length === row.identity.accounts.length && group.every(account => row.identity.accounts.includes(account)));
    });
  }).length;
}

export function buildCoverageLedger(input: Pick<LoadedContactImport, 'observations' | 'snapshot' | 'gmail' | 'graphMuse' | 'sources' | 'selfLinks'>,
  graph: ConnectionModel, review: LinkPeopleData | null,
  builtAt: string, misses: Miss[] = [], editEntries: Record<string, string> = {}): CoverageLedger {
  const counts = emptyCounts();
  const nodes = new Map(graph.nodes.filter(node => !node.hidden && !node.business && !node.isOwner).map(node => [node.id, node]));
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const { observations, snapshot, gmail, graphMuse } = input;
  if (snapshot.sheet && observations) {
    const resolve = phoneResolver(snapshot.contacts);
    const owner = messagesOwner(snapshot.contacts, input.selfLinks, observations.threads, resolve);
    for (const thread of observations.threads ?? []) {
      if (thread.participantsConflicted) continue;
      const chat = chats.get(graph.textThreadChats?.get(thread.threadUiId) ?? '');
      const linked = new Set(chat?.members.map(id => nodes.get(id)?.sheetContactKey ?? graph.groupContactKeys?.get(id)));
      for (const participant of thread.participants ?? []) {
        if (owner.slot(participant)) continue;
        const exactContacts = new Set(participant.phones.map(resolve.each));
        for (const contact of exactContacts) {
          if (contact?.displayName?.trim() && !contact.business && !linked.has(contact.sourceKey)) counts.exactParticipantPhone++;
        }
      }
    }
  }
  const missesBySource = new Map<Platform, { resolved: number; unresolved: number }>();
  for (const source of platforms) missesBySource.set(source, { resolved: 0, unresolved: 0 });
  const disputes = misses.map(miss => ({ miss, resolved: false, name: comparableName(miss.person),
    chat: miss.chat === undefined ? null : comparableName(miss.chat) }));
  const nameCounts = new Map<string, number>();
  for (const node of nodes.values()) {
    const name = comparableName(node.label);
    if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  const byContact = new Map([...nodes.values()].flatMap(node => {
    const key = node.sheetContactKey ?? graph.groupContactKeys?.get(node.id);
    return key ? [[key, node.id] as const] : [];
  }));
  const activityDay = (value: string | null | undefined) => value && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value : value && graph.timeZone ? localDate(value, graph.timeZone) : null;
  for (const chat of graph.chats) {
    const group = chat.kind === 'group' || chat.kind === 'shared-email';
    const exactDates = graph.exactGroupActivityByChat?.get(chat.id);
    const memberDates = new Map(exactDates ? exactDates.members.flatMap(([key, at]) => {
      const id = byContact.get(key);
      return id ? [[id, at] as const] : [];
    }) : chat.groupActivity?.members);
    for (const id of new Set([...chat.members, ...memberDates.keys()])) {
      const node = nodes.get(id);
      if (!node) continue;
      const expected = activityDay(memberDates.get(id) ?? chat.latest) ?? graph.contactFallbackDays?.get(chat.id);
      if (group && expected && (!node.lastActivity || node.lastActivity < expected))
        counts[chat.platform === 'gmail' ? 'emailMemberDate' : 'groupMemberDate']++;
      for (const dispute of disputes) {
        if (dispute.resolved || dispute.miss.source !== chat.platform || nameCounts.get(dispute.name) !== 1 ||
          dispute.name !== comparableName(node.label) ||
          (dispute.chat !== null && dispute.chat !== comparableName(chat.label))) continue;
        const dates = group ? new Set([expected, ...(chat.memberDatesUnknown ? graph.activityDatesByChat?.get(chat.id) ?? [] : [])]) :
          new Set([expected, ...graph.activityDatesByChat?.get(chat.id) ?? []]);
        dispute.resolved = [...dates].some(date => date && node.lastActivity >= date &&
          Math.abs(Date.parse(date) - Date.parse(dispute.miss.date)) <= 7 * DAY);
      }
    }
  }
  for (const { miss, resolved } of disputes) missesBySource.get(miss.source)![resolved ? 'resolved' : 'unresolved']++;
  counts.unappliedReviewDecision = reviewCount(editEntries, review);

  const textThreads = observations ? new Set([
    ...observations.messages.map(row => row.threadUiId),
    ...observations.threads?.map(row => row.threadUiId) ?? [],
    ...observations.groupThreads?.map(row => row.threadUiId) ?? []
  ]).size : 0;
  const gmailThreads = gmail?.observations.every(row => row.providerThreadId)
    ? new Set(gmail.observations.map(row => row.providerThreadId)).size : null;
  const rows = platforms.map((source): CoverageLedger['sources'][number] => {
    const [label, action] = sources[source];
    const family = source === 'messages' ? 'text-messages' : source === 'gmail' ? 'email' : source;
    const relevant = input.sources.filter(row => row.family === family);
    const usable = relevant.filter(row => row.usable !== false);
    const asOfDates = usable.flatMap(row => row.retrievals?.length
      ? row.retrievals.filter(save => save.usable !== false).map(save => day(save.retrievedAt))
      : [day(row.asOf ?? row.retrievedAt)]);
    const asOf = asOfDates.length && asOfDates.every(date => date !== null) ? asOfDates.sort()[0] : null;
    const daysStale = asOf === null ? null : Math.max(0, Math.floor((Date.parse(day(builtAt)!) - Date.parse(asOf)) / DAY));
    const captured = source === 'messages' ? textThreads : source === 'gmail' ? (gmail ? gmailThreads : 0) :
      new Set(graphMuse.filter(row => row.source === source).flatMap((row, index) => row.records.map((chat, position) =>
        chat.reportedChatId ? `id:${chat.reportedChatId}` : `slot:${index}:${position}`))).size;
    const completeness = !usable.length ? 'missing' : usable.length !== relevant.length || relevant.some(row => row.hasFailedSave)
      || usable.some(row => row.coverage.completeness === 'partial') ? 'partial'
      : usable.every(row => row.coverage.completeness === 'complete') ? 'complete' : 'unknown';
    const known = completeness === 'complete' ? captured : null;
    const ownerMisses = missesBySource.get(source)!;
    const nextAction = completeness !== 'complete' || daysStale === null || daysStale >= 14 || ownerMisses.unresolved ? action : null;
    return { source, label, asOf, daysStale, known, captured, completeness, nextAction, ownerMisses };
  });
  return { schemaVersion: 1, builtAt, sources: rows, unusedEvidence: counts };
}

export function requireUnusedEvidence(current: Counts, baselines: readonly Counts[]): void {
  const keys = Object.keys(current) as (keyof Counts)[];
  const increases = keys.filter(reason => baselines.some(previous => current[reason] > previous[reason]));
  requireValue(!increases.length, `Unused evidence increased (${increases.map(reason =>
    `${reason}: ${Math.min(...baselines.map(previous => previous[reason]))} -> ${current[reason]}`).join('; ')}).`,
  'unused_evidence_increased');
}

export function readUnusedEvidence(file: string, dataClass: string): Counts {
  const value: unknown = readPrivateJSON(file, dataClass, 'Coverage ledger', 64 * 1024, 'Choose a local coverage ledger.').value;
  object(value, ['schemaVersion', 'builtAt', 'sources', 'unusedEvidence'], 'Coverage ledger');
  requireValue(value.schemaVersion === 1, 'Invalid coverage ledger version.');
  const counts = emptyCounts();
  const saved = value.unusedEvidence;
  object(saved, Object.keys(counts), 'Unused evidence');
  for (const reason of Object.keys(counts) as (keyof Counts)[]) {
    const count = saved[reason];
    requireValue(typeof count === 'number' && Number.isSafeInteger(count) && count >= 0, 'Invalid unused evidence count.');
    counts[reason] = count;
  }
  return counts;
}

export function auditCoverage(input: LoadedContactImport, graph: ConnectionModel, review: LinkPeopleData | null,
  builtAt: string, options: CoverageInputs) {
  const dataClass = input.snapshot.dataClass;
  const edits = options.reviewEditsFile ? readSavedEditEntries(readPrivateFile(options.reviewEditsFile, EDIT_STORE_MAX_BYTES,
    'Choose a bounded local edit store.', dataClass).toString('utf8')) : {};
  const ledger = buildCoverageLedger(input, graph, review, builtAt, readMisses(options.ownerMissesFile, dataClass),
    edits);
  publish(path.join(input.folder, COVERAGE_LEDGER), ledger);
  requireUnusedEvidence(ledger.unusedEvidence, (options.previousCoverageFiles ?? []).map(file => readUnusedEvidence(file, dataClass)));
  return ledger;
}
