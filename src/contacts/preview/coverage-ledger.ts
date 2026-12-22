import path from 'node:path';
import { comparableName, phoneResolver } from '../core/identity.ts';
import { object, readPrivateJSON, publish, requireValue } from '../core/lib.ts';
import { localDate } from '../core/period.ts';
import { compareMuseInstants, museSources } from '../links/messages-observations.ts';
import type { LoadedContactImport } from '../model/contact-import.ts';
import type { ConnectionModel, Platform } from '../model/connection-types.ts';
import { messagesOwner } from '../model/connection-identity.ts';
import { sheetModelContacts } from '../model/preview-sheet.ts';
import { newestMuseExports, usableRetrievalTimes } from '../model/source-coverage.ts';
import { detachedGroupDates } from './connection-network.ts';
import type { ReviewEditsReport } from './review-edits.ts';

export const COVERAGE_LEDGER = 'coverage-ledger.json';
const DAY = 86_400_000;
export const MUSE_REFRESH_AFTER = 2 * DAY;
const sources = {
  messages: ['Google Messages', 'Refresh Google Messages.'],
  messenger: ['Messenger', 'Download the standard Facebook messages export.'],
  instagram: ['Instagram', 'Download the Instagram messages export.'],
  whatsapp: ['WhatsApp', 'Export WhatsApp chat metadata.'],
  groupme: ['GroupMe', 'Prepare a fresh GroupMe export.'],
  gmail: ['Gmail', 'Refresh the saved Gmail metadata.']
} satisfies Record<Platform, [string, string]>;
const platforms = Object.keys(sources) as Platform[];
const emptyCounts = () => ({ exactParticipantPhone: 0, groupMemberDate: 0, emailMemberDate: 0, unappliedReviewDecision: 0,
  unappliedParticipantApproval: 0 });
type Counts = ReturnType<typeof emptyCounts>;
type Miss = { source: Platform; person: string; chat?: string; date: string };
export interface CoverageLedger {
  schemaVersion: 1;
  builtAt: string;
  sources: { source: Platform; label: string; asOf: string | null; daysStale: number | null;
    known: number | null; captured: number | null; completeness: 'missing' | 'partial' | 'complete' | 'unknown';
    muse?: { retrievedAt: string | null; date: string | null; stale: boolean | null };
    nextAction: string | null; ownerMisses: { resolved: number; unresolved: number } }[];
  unusedEvidence: Counts;
}
export interface CoverageInputs {
  ownerMissesFile?: string;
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

export function buildCoverageLedger(input: Pick<LoadedContactImport, 'observations' | 'snapshot' | 'gmail' | 'graphMuse' | 'sources' | 'selfLinks'>,
  graph: ConnectionModel, builtAt: string, misses: Miss[] = [], review?: ReviewEditsReport): CoverageLedger {
  const counts = emptyCounts();
  const nodes = new Map(graph.nodes.filter(node => !node.hidden && !node.business && !node.isOwner).map(node => [node.id, node]));
  const chats = new Map(graph.chats.map(chat => [chat.id, chat]));
  const { observations, snapshot, gmail, graphMuse } = input;
  if (snapshot.sheet && observations) {
    const contacts = sheetModelContacts(snapshot);
    const resolve = phoneResolver(contacts);
    const owner = messagesOwner(contacts, input.selfLinks, observations.threads, resolve);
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
  const excluded = graph.nodes.filter(node => node.hidden || node.business || node.isOwner);
  const excludedIds = new Set(excluded.map(node => node.id));
  const excludedKeys = new Set([
    ...snapshot.contacts.filter(contact => contact.business).map(contact => contact.sourceKey),
    ...excluded.map(node => node.sheetContactKey ?? graph.groupContactKeys?.get(node.id))
  ]);
  const chartDates = new Map(detachedGroupDates(graph).map(([id, dates]) =>
    [id, new Map(dates.map(([chatId, at]) => [chatId, at]))] as const));
  const timeZone = graph.timeZone ?? 'UTC';
  const buildDay = graph.ringDay ?? localDate(builtAt, timeZone);
  const buildInstant = Date.parse(builtAt);
  const activityDay = (value: string | null | undefined) => {
    if (!value) return null;
    const instant = Date.parse(value);
    if (!Number.isFinite(instant)) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value <= buildDay ? value : null;
    const date = localDate(value, timeZone);
    return date <= buildDay && instant <= buildInstant ? date : null;
  };
  for (const chat of graph.chats) {
    const group = chat.kind === 'group' || chat.kind === 'shared-email';
    const reason = chat.platform === 'gmail' ? 'emailMemberDate' : 'groupMemberDate';
    const exactDates = graph.exactGroupActivityByChat?.get(chat.id);
    const memberDates = new Map(exactDates ? exactDates.members.flatMap(([key, at]) => {
      const id = byContact.get(key);
      if (group && !id && !excludedKeys.has(key) && activityDay(at)) counts[reason]++;
      return id ? [[id, at] as const] : [];
    }) : chat.groupActivity?.members);
    const latest = chat.latestMuseAt ? Date.parse(chat.latestMuseAt) <= buildInstant ? chat.latest : null : activityDay(chat.latest);
    const roomDay = chat.memberDatesOnly ? null : latest ?? activityDay(graph.contactFallbackDays?.get(chat.id));
    for (const id of new Set([...chat.members, ...memberDates.keys()])) {
      const node = nodes.get(id);
      const own = memberDates.get(id);
      const museAt = chat.groupMemberMuseAt?.[id];
      const memberDay = (date: string) => museAt ? Date.parse(museAt) <= buildInstant ? date : null : activityDay(date);
      const expected = own ? memberDay(own) : roomDay;
      if (!node) {
        if (group && own && expected && !excludedIds.has(id)) counts[reason]++;
        continue;
      }
      const renderedOwn = chartDates.get(id)?.get(chat.id);
      // A native member date overrides the room date, even when it is beyond the build cutoff.
      const represented = renderedOwn ? memberDay(renderedOwn) :
        !chat.unresolved && node.chats.includes(chat.id) ? roomDay : null;
      if (group && expected && represented !== expected)
        counts[reason]++;
      for (const dispute of disputes) {
        if (dispute.resolved || dispute.miss.source !== chat.platform || nameCounts.get(dispute.name) !== 1 ||
          dispute.name !== comparableName(node.label) ||
          (dispute.chat !== null && dispute.chat !== comparableName(chat.label))) continue;
        dispute.resolved = !!represented && Math.abs(Date.parse(represented) - Date.parse(dispute.miss.date)) <= 7 * DAY;
      }
    }
  }
  for (const { miss, resolved } of disputes) missesBySource.get(miss.source)![resolved ? 'resolved' : 'unresolved']++;
  counts.unappliedReviewDecision = review ? review.stale.length + review.ambiguous.length + review.unreadable : 0;
  counts.unappliedParticipantApproval = (graph.participantApprovals?.photoUnused ?? 0) + (graph.participantApprovals?.selfUnused ?? 0);

  const textThreads = observations ? new Set([
    ...observations.messages.map(row => row.threadUiId),
    ...observations.threads?.map(row => row.threadUiId) ?? [],
    ...observations.groupThreads?.map(row => row.threadUiId) ?? []
  ]).size : graphMuse.some(row => row.source === 'text-messages')
    ? graph.chats.filter(chat => chat.platform === 'messages').length : 0;
  const gmailThreads = gmail?.observations.every(row => row.providerThreadId)
    ? new Set(gmail.observations.map(row => row.providerThreadId)).size : null;
  const newestMuse = newestMuseExports(input.sources);
  const rows = platforms.map((source): CoverageLedger['sources'][number] => {
    const [label, action] = sources[source];
    const family = source === 'messages' ? 'text-messages' : source === 'gmail' ? 'email' : source;
    const relevant = input.sources.filter(row => row.family === family);
    const usable = relevant.filter(row => row.usable !== false);
    const daily = newestMuse.get(family);
    // A daily Muse export keeps the platform current, so older saves of that platform do not date it.
    const otherSaves = daily ? [] : usable;
    const asOfDates = otherSaves.flatMap(row => row.retrievals?.length
      ? usableRetrievalTimes(row).map(day)
      : [[day(row.asOf), day(row.retrievedAt)].filter(date => date !== null).sort()[0] ?? null]);
    if (daily) asOfDates.push(daily.museExportDay);
    const asOf = asOfDates.length && asOfDates.every(date => date !== null) ? asOfDates.sort()[0] : null;
    const daysStale = asOf === null ? null : Math.max(0, Math.floor((Date.parse(day(builtAt)!) - Date.parse(asOf)) / DAY));
    const whatsappChats = source === 'whatsapp' ? usable.find(row => row.source === 'whatsapp')?.savedCount?.value : undefined;
    const captured = source === 'messages' ? textThreads : source === 'gmail' ? (gmail ? gmailThreads : 0) : whatsappChats ??
      new Set(graphMuse.filter(row => row.source === source).flatMap((row, index) => row.records.map((chat, position) =>
        chat.reportedChatId ? `id:${chat.reportedChatId}` : `slot:${index}:${position}`))).size;
    const completeness = !usable.length ? 'missing' : usable.length !== relevant.length || relevant.some(row => row.hasFailedSave)
      || usable.some(row => row.coverage.completeness === 'partial') ? 'partial'
      : usable.every(row => row.coverage.completeness === 'complete') ? 'complete' : 'unknown';
    const known = completeness === 'complete' ? captured : null;
    const ownerMisses = missesBySource.get(source)!;
    const nextAction = (!daily || ownerMisses.unresolved) &&
      (completeness !== 'complete' || daysStale === null || daysStale >= 14 || ownerMisses.unresolved) ? action : null;
    const retrievedAt = daily?.retrievedAt ?? null;
    const muse = museSources.some(platform => platform === family) ? { retrievedAt,
      date: daily?.museExportDay ?? null,
      stale: retrievedAt === null ? null :
        compareMuseInstants(retrievedAt, new Date(buildInstant - MUSE_REFRESH_AFTER).toISOString()) < 0 } : undefined;
    return { source, label, asOf, daysStale, known, captured, completeness, nextAction, ownerMisses, ...(muse && { muse }) };
  });
  return { schemaVersion: 1, builtAt, sources: rows, unusedEvidence: counts };
}

export function requireUnusedEvidence(current: Counts, baselines: readonly Counts[]): void {
  const keys = Object.keys(current) as (keyof Counts)[];
  const increases = keys.filter(reason => reason !== 'unappliedParticipantApproval' &&
    baselines.some(previous => current[reason] > previous[reason]));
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
    if (reason === 'unappliedParticipantApproval' && !(reason in saved)) continue;
    const count = saved[reason];
    requireValue(typeof count === 'number' && Number.isSafeInteger(count) && count >= 0, 'Invalid unused evidence count.');
    counts[reason] = count;
  }
  return counts;
}

export function auditCoverage(input: LoadedContactImport, graph: ConnectionModel,
  builtAt: string, options: CoverageInputs, review?: ReviewEditsReport) {
  const dataClass = input.snapshot.dataClass;
  const ledger = buildCoverageLedger(input, graph, builtAt, readMisses(options.ownerMissesFile, dataClass), review);
  publish(path.join(input.folder, COVERAGE_LEDGER), ledger);
  requireUnusedEvidence(ledger.unusedEvidence, (options.previousCoverageFiles ?? []).map(file => readUnusedEvidence(file, dataClass)));
  return ledger;
}
