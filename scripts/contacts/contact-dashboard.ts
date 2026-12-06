import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ContactSnapshot } from './contact-csv.ts';
import type { ManualRun } from './manual-retrieval.ts';
import { validateManualRun } from './manual-retrieval.ts';
import { array, object, text, instant, requireValue, hash, readPrivateFile, decodeJSON } from './lib.ts';
import type { ResolvedPeriod } from './period.ts';
import type { HandoffPage, HandoffRecord } from './types.ts';
import { normalized } from './identity-review.ts';
import type { GroupThreadMetadata, ConnectionOptions, ConnectionModel } from './connection-graph.ts';
import { connectionModel, groupChatLabel, validateGroupName, connectionsPanel, CONNECTIONS_SCRIPT, CONNECTIONS_STYLE } from './connection-graph.ts';
import { identityCandidates, namingCoverage } from './preview-identities.ts';
import { escape } from './preview.ts';
import { friendshipTagPanel, FRIENDSHIP_TAGS_SCRIPT, FRIENDSHIP_TAGS_STYLE } from './friendship-tag-panel.ts';

interface Observation {
  messageUiId: string;
  threadUiId: string;
  coreUiIdMatches: boolean;
  isOutgoing: boolean | null;
  isRcs: boolean | null;
  inferredLocalDate: string | null;
  dateBasis: string | null;
  temporalPrecision: 'day' | 'unknown';
  possibleInstantRange: { startInclusive: string; endExclusive: string } | null;
  yearIndependentlyVerified: boolean;
  requestedWindowMembership: 'inferred-inside' | 'inferred-outside' | 'inferred-overlaps-boundary' | 'unknown';
  // Literal UI evidence from incremental batches; never parsed into dates, years or chronology.
  uiLabels?: { dateLabel: string | null; dateAccessibilityLabel: string | null; clockLabel: string | null;
    clockAccessibilityLabel: string | null; outgoingAttribute: string | null; observedAt: string; timestampEvidence: string };
}
// A conversation declared in the reviewed handoff. `participants` lists the non-owner members with their explicitly
// captured phone numbers, or is null when membership/owner evidence was not captured or is ambiguous. Each participant's
// `key` is its receipt identity or incremental participant index, meaningful only within the thread's snapshot `scope`.
interface ObservedThread {
  threadUiId: string;
  idKind: 'provider' | 'local';
  kind: 'direct' | 'group' | 'broadcast' | 'unknown';
  participants: { key: string; phones: string[] }[] | null;
  observedThrough?: string;
  // Set when batches merge: the snapshot namespace in which `sourceThreadUiId` is meaningful (provider account, incremental
  // runId + asOf, or one legacy batch's bytes). Merged IDs such as `@capture-N` depend on argument order and are never keys.
  scope?: string;
  sourceThreadUiId?: string;
  // Set when saved batches captured different participant numbers; `participants` is then null and stays unlinked.
  participantsConflicted?: true;
}
interface ObservationBatch {
  file: string;
  inputDigest: string;
  retrievedAt: string | null;
  period: ResolvedPeriod;
  records: number;
  added: number;
  overlapping: number;
  conflicting: number;
  // Present only when separate snapshot formats are combined: the 1-based source group this batch belongs to.
  sourceGroup?: number;
  originalBytes?: Buffer;
}
// One separately merged snapshot namespace when legacy and incremental saves are combined.
interface ObservationSourceGroup {
  sourceGroup: number;
  snapshotFormat: 'bounded-ui-metadata-observations' | typeof INCREMENTAL_KIND;
  accountBinding: 'receipt-bound' | 'unrecorded';
  namespaceDigest: string;
  threadSuffix: string;
  batches: number;
  records: number;
  retrievedAt: string | null;
  period: ResolvedPeriod;
  coverage: Observations['coverage'] | null;
}
interface Observations {
  period: ResolvedPeriod;
  retrievedAt?: string | null;
  coverage?: { start: string | null; end: string | null; completeness: string; basis: string };
  messages: Observation[];
  gaps: string[];
  groupThreads?: GroupThreadMetadata[];
  threads?: ObservedThread[];
  namespace?: string;
  // Snapshot-local IDs repeat only within one capture (runId + fixed asOf); absent for legacy saves.
  captureScope?: string;
  batchIndex?: number;
  batches?: ObservationBatch[];
  sourceGroups?: ObservationSourceGroup[];
}
// Per saved batch; larger retrievals are split into batches and fail closed rather than being truncated.
const BATCH_RECORDS = 1000, BATCH_CONVERSATIONS = 50, MAX_BATCHES = 50;
interface MuseRecency {
  source: 'messenger' | 'instagram';
  retrievedAt: string;
  requestedPeriod?: string;
  selfIds?: string[];
  records: {
    chatType: 'group' | 'direct' | 'private' | 'one-to-one' | 'one_to_one' | 'unknown';
    reportedChatId: string | null;
    groupName?: string | null;
    participants: { name: string | null; id: string | null }[];
    reportedLatestSentAt: string | null;
    nativeEvidenceVerified: false;
  }[];
  gaps: string[];
}
const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

function validateObservations(input: unknown, dataClass: string): Observations {
  object(input, ['schemaVersion', 'dataClass', 'kind', 'manualRun', 'observedUiMetadata'], 'observation envelope');
  requireValue(input.schemaVersion === 1 && input.dataClass === dataClass &&
    input.kind === 'bounded-ui-metadata-observations', 'Invalid observation envelope.');
  const run = input.manualRun as ManualRun;
  requireValue(run?.dataClass === dataClass, 'Observation data class must match its receipt.');
  const period = validateManualRun(run);
  requireValue(run.sources.length === 1 && run.sources[0].source === 'text-messages', 'Expected the approved text-message capture.');
  const meta = input.observedUiMetadata;
  object(meta, ['account', 'messages', 'dateEvidence', 'temporalPrecision', 'windowMembership', 'dateInferenceRule',
    'selectedForRequestedWindow', 'dateEvidenceByThread', 'groupThreads'], 'observed metadata');
  requireValue(meta.account === run.sources[0].account, 'Observation namespace must match the receipt.');
  for (const evidence of array(meta.dateEvidence, 'date evidence')) {
    object(evidence, ['index', 'kind', 'messageUiId', 'textAsDisplayed'], 'date evidence');
  }
  if (meta.dateEvidenceByThread !== undefined) {
    for (const evidence of array(meta.dateEvidenceByThread, 'conversation date evidence')) {
      object(evidence, ['threadUiId', 'labels'], 'conversation date evidence');
      for (const label of array(evidence.labels, 'date labels')) object(label, ['index', 'textAsDisplayed', 'messageUiId'], 'date label');
    }
  }
  const rows = array(meta.messages, 'message observations') as Observation[];
  requireValue(rows.length <= BATCH_RECORDS && new Set(rows.map(r => r.threadUiId)).size <= BATCH_CONVERSATIONS,
    'Observation batch exceeds its bounded budget; save the retrieval as more batches.', 'observation_budget_exceeded');
  requireValue(run.sources[0].handoff !== null, 'Observed metadata needs its source receipt.');
  const threads = declaredThreads(run.sources[0].handoff.pages);
  const declared = new Set(threads.map(thread => thread.threadUiId));
  let groupThreads: GroupThreadMetadata[] | undefined;
  if (meta.groupThreads !== undefined) {
    const declaredGroups = new Set(run.sources[0].handoff.pages.flatMap(page => page.threads)
      .filter(thread => thread.kind === 'group').map(thread => thread.id));
    const groups = array(meta.groupThreads, 'observed group threads');
    const groupIds = new Set<string>();
    groupThreads = groups.map(group => {
      object(group, ['threadUiId', 'groupName', 'memberNames'], 'observed group thread');
      const threadUiId = text(group.threadUiId, 'group conversation UI ID');
      requireValue(declaredGroups.has(threadUiId) && !groupIds.has(threadUiId),
        'Each observed group must reference a distinct group thread in its source receipt.');
      groupIds.add(threadUiId);
      validateGroupName(group.groupName);
      const groupName = group.groupName as string | null | undefined;
      const memberNames = group.memberNames === undefined ? undefined : array(group.memberNames, 'group member names')
        .map(value => {
          const name = text(value, 'group member name');
          requireValue(name.length <= 200, 'Group member name must be at most 200 characters.');
          return name;
        });
      requireValue(memberNames === undefined || memberNames.length <= 100, 'Group member names exceed the bounded source budget.');
      return { threadUiId, ...(groupName !== undefined ? { groupName } : {}), ...(memberNames ? { memberNames } : {}) };
    });
    requireValue(new Set([...rows.map(row => row.threadUiId), ...groupIds]).size <= BATCH_CONVERSATIONS,
      'Observation batch exceeds its bounded conversation budget; save the retrieval as more batches.', 'observation_budget_exceeded');
  }
  const ids = new Set<string>();
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: period.timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const local = (time: string) => {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(time)).map(p => [p.type, p.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, clock: `${parts.hour}:${parts.minute}:${parts.second}` };
  };
  for (const row of rows) {
    object(row, ['messageUiId', 'threadUiId', 'coreUiIdMatches', 'isOutgoing', 'isRcs', 'inferredLocalDate', 'dateBasis',
      'temporalPrecision', 'possibleInstantRange', 'yearIndependentlyVerified', 'requestedWindowMembership'], 'message observation');
    text(row.messageUiId, 'message UI ID'); text(row.threadUiId, 'conversation UI ID');
    requireValue(declared.has(row.threadUiId), 'Observed conversation is not declared in its source receipt.');
    const key = JSON.stringify([row.threadUiId, row.messageUiId]);
    requireValue(!ids.has(key), 'Duplicate observed message.'); ids.add(key);
    requireValue(typeof row.coreUiIdMatches === 'boolean' && typeof row.yearIndependentlyVerified === 'boolean' &&
      [row.isOutgoing, row.isRcs].every(flag => flag === null || typeof flag === 'boolean'), 'Invalid UI metadata flags.');
    if (row.temporalPrecision === 'unknown') {
      requireValue(row.inferredLocalDate === null && row.possibleInstantRange === null &&
        row.requestedWindowMembership === 'unknown', 'Unknown dates cannot imply known window membership.');
      continue;
    }
    requireValue(row.temporalPrecision === 'day' && /^\d{4}-\d\d-\d\d$/.test(row.inferredLocalDate), 'Invalid inferred calendar day.');
    text(row.dateBasis, 'date inference basis');
    object(row.possibleInstantRange, ['startInclusive', 'endExclusive'], 'possible day range');
    const start = instant(row.possibleInstantRange.startInclusive, 'day start');
    const end = instant(row.possibleInstantRange.endExclusive, 'day end');
    const first = local(start), last = local(end), beforeEnd = local(new Date(Date.parse(end) - 1).toISOString());
    requireValue(Date.parse(start) % 1000 === 0 && Date.parse(end) % 1000 === 0 &&
      start < end && first.date === row.inferredLocalDate && beforeEnd.date === row.inferredLocalDate &&
      first.clock === '00:00:00' && last.clock === '00:00:00' && last.date !== first.date &&
      new Date(`${row.inferredLocalDate}T00:00:00Z`).toISOString().slice(0, 10) === row.inferredLocalDate,
    'Inferred range must cover the stated local calendar day.');
    requireValue(row.requestedWindowMembership === windowMembership(row, period),
      'Window membership does not agree with the inferred range.');
  }
  if (meta.selectedForRequestedWindow !== undefined) {
    const selected = array(meta.selectedForRequestedWindow, 'selected observations');
    const expected = rows.filter(row => ['inferred-inside', 'inferred-overlaps-boundary'].includes(row.requestedWindowMembership));
    requireValue(selected.length === expected.length && expected.every(row =>
      selected.filter(candidate => isDeepStrictEqual(candidate, row)).length === 1),
    'Selected observations must exactly match the validated window candidates.');
  }
  return { period, retrievedAt: run.sources[0].retrievedAt, coverage: run.sources[0].handoff.coverage,
    messages: rows, gaps: run.sources[0].gaps, ...(groupThreads ? { groupThreads } : {}), threads,
    namespace: JSON.stringify([run.sources[0].account, run.sources[0].connector]) };
}

const INCREMENTAL_KIND = 'google-messages-incremental-ui-metadata-batch';
const HISTORY_COVERAGE = ['currently-rendered-only', 'partial-bounded-loaded-dom-and-history-scrolling'];
// Validates the incremental Google Messages UI-metadata batch. Date and clock labels stay literal UI evidence: nothing is
// parsed into calendar days, years or chronology, so every message keeps unknown temporal precision and window membership.
function validateIncrementalBatch(input: unknown, dataClass: string): Observations {
  object(input, ['schemaVersion', 'dataClass', 'kind', 'runId', 'asOf', 'timeZone', 'batchIndex', 'retrievedAt', 'sourceRoute',
    'sourceActionsUsed', 'stop', 'bodyExtraction', 'spamExclusion', 'coverage', 'conversations'], 'incremental Messages batch');
  requireValue(input.schemaVersion === 1 && input.dataClass === 'private' && input.dataClass === dataClass &&
    input.kind === INCREMENTAL_KIND && input.bodyExtraction === false && input.sourceRoute === '/web/u/0/conversations',
  'Invalid incremental Messages batch envelope.');
  const bounded = (value: unknown, label: string, max: number, nullable = false) => {
    if (nullable && value === null) return null;
    const result = text(value, label);
    requireValue(result.length <= max, `${label} must be at most ${max} characters.`);
    return result;
  };
  const opaque = (value: unknown, label: string) => {
    const result = bounded(value, label, 200);
    requireValue(!/[\u0000-\u001f\u007f]/.test(result), `${label} must not contain control characters.`);
    return result;
  };
  const utc = (value: unknown, label: string) => {
    requireValue(typeof value === 'string' && /Z$/.test(value), `${label} must be a UTC instant.`);
    return new Date(instant(value, label)).toISOString();
  };
  const count = (value: unknown, label: string, positive = false) => {
    requireValue(Number.isInteger(value) && (value as number) >= (positive ? 1 : 0), `${label} must be a ${positive ? 'positive' : 'nonnegative'} integer.`);
    return value as number;
  };
  const runId = bounded(input.runId, 'runId', 200);
  const asOf = utc(input.asOf, 'asOf'), retrievedAt = utc(input.retrievedAt, 'retrievedAt');
  let zone = false;
  try { zone = typeof input.timeZone === 'string' && !!new Intl.DateTimeFormat('en-US', { timeZone: input.timeZone }).resolvedOptions().timeZone; } catch { zone = false; }
  requireValue(zone, 'Incremental batches need a valid IANA time zone.');
  const timeZone = input.timeZone as string;
  const batchIndex = count(input.batchIndex, 'batchIndex', true); count(input.sourceActionsUsed, 'sourceActionsUsed');
  const stopped = input.stop !== undefined && bounded(input.stop, 'stop', 500, true) !== null;
  object(input.spamExclusion, ['scope', 'knownSpamExcluded', 'unknownSpamStatusNotInferred'], 'spam exclusion');
  requireValue(input.spamExclusion.scope === 'normal-inbox-only' && input.spamExclusion.knownSpamExcluded === true &&
    input.spamExclusion.unknownSpamStatusNotInferred === true, 'Incremental batches must keep the normal-inbox spam scope.');
  object(input.coverage, ['completeness', 'exactNativeTimestamps', 'historicalMembershipVerified', 'sourceEndVerified',
    'snapshotLocalIdsOnly'], 'batch coverage');
  requireValue(input.coverage.completeness === 'partial' && input.coverage.exactNativeTimestamps === false &&
    input.coverage.historicalMembershipVerified === false && input.coverage.sourceEndVerified === false &&
    input.coverage.snapshotLocalIdsOnly === true, 'Incremental batch coverage must stay partial and unverified.');
  const conversations = array(input.conversations, 'conversations');
  requireValue(conversations.length <= BATCH_CONVERSATIONS,
    'Observation batch exceeds its bounded conversation budget; save the retrieval as more batches.', 'observation_budget_exceeded');
  const threads: ObservedThread[] = [], messages: Observation[] = [], groupThreads: GroupThreadMetadata[] = [];
  const ids = new Set<string>(), keys = new Set<string>();
  let excluded = 0, renderedOnly = 0, uncaptured = 0, records = 0;
  for (const thread of conversations) {
    object(thread, ['threadUiId', 'idKind', 'sourcePath', 'kind', 'groupName', 'displayedActivityLabel', 'normalInboxObserved',
      'spamStatus', 'observedAt', 'participantMetadata', 'observations', 'memberNames', 'detailsParticipantCount',
      'participantMetadataRetrievedAt', 'historyRetrievedAt', 'participantMetadataReusedWithinRun', 'captured', 'batchComplete',
      'participantMetadataGap', 'participantIdentityStatus', 'scrollStop', 'historyCoverage', 'historySourceEndVerified'], 'conversation');
    const threadUiId = opaque(thread.threadUiId, 'thread UI ID');
    requireValue(!ids.has(threadUiId), 'Duplicate conversation in an incremental batch.'); ids.add(threadUiId);
    requireValue(thread.idKind === 'snapshot-local' && ['group', 'direct', 'unknown'].includes(thread.kind as string) &&
      typeof thread.normalInboxObserved === 'boolean' && thread.spamStatus === 'no-explicit-flag-observed-otherwise-unknown',
    'Invalid incremental conversation identity, kind or inbox scope.');
    bounded(thread.sourcePath, 'conversation source path', 500);
    bounded(thread.displayedActivityLabel, 'displayed activity label', 200, true);
    utc(thread.observedAt, 'conversation observedAt');
    const kind = thread.kind as ObservedThread['kind'];
    const groupName = bounded(thread.groupName, 'group name', 200, true);
    requireValue(kind === 'group' || (groupName === null && thread.memberNames === undefined),
      'Group names and member names are supported only for group conversations.');
    const memberNames = thread.memberNames === undefined ? undefined :
      array(thread.memberNames, 'member names').map(name => bounded(name, 'group member name', 200));
    requireValue(!memberNames || memberNames.length <= 100, 'Group member names exceed the bounded source budget.');
    if (thread.detailsParticipantCount !== undefined) count(thread.detailsParticipantCount, 'detailsParticipantCount');
    for (const field of ['participantMetadataRetrievedAt', 'historyRetrievedAt']) {
      if (thread[field] !== undefined) utc(thread[field], field);
    }
    for (const field of ['participantMetadataReusedWithinRun', 'captured', 'batchComplete']) {
      requireValue(thread[field] === undefined || typeof thread[field] === 'boolean', `${field} must be boolean.`);
    }
    for (const field of ['participantMetadataGap', 'participantIdentityStatus', 'scrollStop']) {
      if (thread[field] !== undefined) bounded(thread[field], field, 500);
    }
    requireValue(thread.historyCoverage === undefined || HISTORY_COVERAGE.includes(thread.historyCoverage as string),
      'Invalid history coverage.');
    requireValue(thread.historySourceEndVerified === undefined || thread.historySourceEndVerified === false,
      'History source end cannot be claimed verified.');
    const phones = new Map<number, string[]>();
    for (const participant of array(thread.participantMetadata, 'participant metadata')) {
      // `displayName` from the first legacy capture is accepted only as non-linking metadata and is never projected.
      object(participant, ['participantIndex', 'phone', 'evidence', 'observedAt', 'identityVerifiedAgainstDirectory', 'displayName'],
        'participant metadata');
      const index = count(participant.participantIndex, 'participantIndex');
      const phone = bounded(participant.phone, 'participant phone', 40);
      bounded(participant.evidence, 'participant evidence', 500);
      if (participant.observedAt !== undefined) utc(participant.observedAt, 'participant observedAt');
      requireValue(participant.identityVerifiedAgainstDirectory === undefined || participant.identityVerifiedAgainstDirectory === false,
        'Participant identity cannot be claimed directory-verified.');
      if (participant.displayName !== undefined) bounded(participant.displayName, 'participant display name', 200, true);
      phones.set(index, [...phones.get(index) ?? [], phone]);
    }
    requireValue(phones.size <= 100, 'Participant metadata exceeds the bounded source budget.');
    const rows = array(thread.observations, 'conversation observations');
    records += rows.length;
    requireValue(records <= BATCH_RECORDS, 'Observation batch exceeds its bounded budget; save the retrieval as more batches.',
      'observation_budget_exceeded');
    const projected = rows.map((row): Observation => {
      // `unreadAttribute` from earlier captures is ignored, never projected.
      object(row, ['messageUiId', 'idKind', 'dateLabel', 'dateAccessibilityLabel', 'clockLabel', 'clockAccessibilityLabel',
        'outgoingAttribute', 'observedAt', 'timestampEvidence', 'transport', 'bodyExtracted', 'unreadAttribute'], 'message observation');
      const messageUiId = opaque(row.messageUiId, 'message UI ID');
      requireValue(row.idKind === 'snapshot-local' && row.bodyExtracted === false &&
        (row.transport === undefined || row.transport === null), 'Invalid incremental message observation.');
      const key = JSON.stringify([threadUiId, messageUiId]);
      requireValue(!keys.has(key), 'Duplicate observed message.'); keys.add(key);
      const label = (field: string) => row[field] === undefined ? null : bounded(row[field], field, 300, true);
      return { messageUiId, threadUiId, coreUiIdMatches: false, isOutgoing: null, isRcs: null, inferredLocalDate: null,
        dateBasis: null, temporalPrecision: 'unknown' as const, possibleInstantRange: null, yearIndependentlyVerified: false,
        requestedWindowMembership: 'unknown' as const,
        uiLabels: { dateLabel: bounded(row.dateLabel, 'dateLabel', 300, true), dateAccessibilityLabel: label('dateAccessibilityLabel'),
          clockLabel: bounded(row.clockLabel, 'clockLabel', 300, true), clockAccessibilityLabel: label('clockAccessibilityLabel'),
          outgoingAttribute: bounded(row.outgoingAttribute, 'outgoingAttribute', 200, true),
          observedAt: utc(row.observedAt, 'message observedAt'), timestampEvidence: bounded(row.timestampEvidence, 'timestampEvidence', 500) } };
    });
    // Only conversations seen in the normal inbox are projected; originals keep the rest.
    if (!thread.normalInboxObserved) { excluded++; continue; }
    if (thread.historyCoverage !== 'partial-bounded-loaded-dom-and-history-scrolling') renderedOnly++;
    if (thread.captured === false || thread.batchComplete === false) uncaptured++;
    messages.push(...projected);
    threads.push({ threadUiId, idKind: 'local', kind,
      participants: phones.size === 0 ? null : [...phones].map(([index, list]) => ({ key: `participant:${index}`, phones: list })) });
    if (kind === 'group') groupThreads.push({ threadUiId, groupName, ...(memberNames ? { memberNames } : {}) });
  }
  const gaps = ['Date and clock labels are literal UI evidence; exact native timestamps and calendar days are unknown.',
    'Snapshot-local IDs only; historical membership and source end are unverified.',
    'Normal inbox only; spam status of other senders is unknown, not inferred.'];
  if (stopped) gaps.push('The capture recorded an early stop; see its saved original.');
  if (excluded) gaps.push(`${excluded} conversations not observed in the normal inbox were excluded.`);
  if (renderedOnly) gaps.push(`${renderedOnly} conversations include only currently rendered or unknown history.`);
  if (uncaptured) gaps.push(`${uncaptured} conversations were not completely captured.`);
  const period: ResolvedPeriod = { preset: 'custom', timeZone, start: asOf, end: asOf, asOf, bounds: '[start,end)', currentDayPartial: false };
  return { period, retrievedAt, messages, gaps, groupThreads, threads,
    coverage: { start: null, end: null, completeness: 'partial', basis: 'Incremental Google Messages UI metadata; no requested window or exact timestamps' },
    namespace: INCREMENTAL_KIND, captureScope: JSON.stringify([runId, asOf]), batchIndex };
}

function windowMembership(row: Observation, period: { start: string; end: string }): Observation['requestedWindowMembership'] {
  if (row.possibleInstantRange === null) return 'unknown';
  const start = new Date(row.possibleInstantRange.startInclusive).toISOString();
  const end = new Date(row.possibleInstantRange.endExclusive).toISOString();
  return end <= period.start || start >= period.end ? 'inferred-outside' :
    start >= period.start && end <= period.end ? 'inferred-inside' : 'inferred-overlaps-boundary';
}

// Participants come only from explicitly captured memberships and identity phone addresses. Every member must state whether
// it is the owner; missing or conflicting evidence leaves participants unknown rather than guessing.
function declaredThreads(pages: HandoffPage[]): ObservedThread[] {
  const identities = new Map<string, string[]>();
  for (const identity of pages.flatMap(page => page.identities)) {
    identities.set(identity.id, [...identities.get(identity.id) ?? [], JSON.stringify(identity)]);
  }
  const memberships = pages.flatMap(page => page.memberships);
  const threads = new Map<string, ObservedThread>();
  for (const thread of pages.flatMap(page => page.threads)) {
    const existing = threads.get(thread.id);
    requireValue(!existing || (existing.kind === thread.kind && existing.idKind === thread.idKind),
      'A conversation is declared inconsistently in its source receipt.');
    if (existing) continue;
    const members = [...new Set(memberships.filter(row => row.threadId === thread.id).map(row => row.identityId))];
    let participants: ObservedThread['participants'] = null;
    if (members.length > 0) {
      const records = members.map(id => new Set(identities.get(id) ?? []));
      if (records.every(set => set.size === 1)) {
        const people = records.map((set, index) => ({ id: members[index], person: JSON.parse([...set][0]) as HandoffRecord }));
        if (people.every(({ person }) => typeof person.isSelf === 'boolean')) {
          participants = people.filter(({ person }) => !person.isSelf).map(({ id, person }) => ({ key: `identity:${id}`,
            phones: (person.addresses ?? []).filter(address => address.type === 'phone').map(address => address.value) }));
        }
      }
    }
    threads.set(thread.id, { threadUiId: thread.id, idKind: thread.idKind as ObservedThread['idKind'],
      kind: thread.kind as ObservedThread['kind'], participants });
  }
  return [...threads.values()];
}

function readMetadata(file: string, dataClass: string) {
  const originalBytes = readPrivateFile(file, 10 * 1024 * 1024, 'Choose a bounded saved observation input.', dataClass);
  return { value: decodeJSON(originalBytes, 'Saved observations'), originalBytes, inputDigest: hash(originalBytes) };
}

function readObservations(file: string, dataClass: string): Observations & { originalBytes: Buffer; inputDigest: string } {
  const { value, ...input } = readMetadata(file, dataClass);
  const kind = value && typeof value === 'object' ? (value as { kind?: unknown }).kind : undefined;
  return { ...(kind === INCREMENTAL_KIND ? validateIncrementalBatch(value, dataClass) : validateObservations(value, dataClass)), ...input };
}

type SavedObservations = Observations & { inputDigest: string; originalBytes?: Buffer };
type MergedObservations = Observations & { inputDigest: string; batches: ObservationBatch[] };
const ACCOUNT_MISMATCH = 'Observation batches must come from one Messages account and time zone.';

// Combines saved Messages observations. Batches of one snapshot namespace merge as below. Receipt-bound legacy observations
// and incremental batches (whose envelopes record no account) may be combined, but each format is merged on its own and kept
// as a separate source: whether they share an account is unknown, so nothing is matched or deduplicated across them.
// Two different receipt-bound accounts, or different time zones, still fail.
function mergeObservationBatches(inputs: SavedObservations[]): MergedObservations {
  requireValue(inputs.length >= 1 && inputs.length <= MAX_BATCHES,
    `Choose between one and ${MAX_BATCHES} saved observation batches.`, 'observation_budget_exceeded');
  requireValue(new Set(inputs.map(batch => batch.inputDigest)).size === inputs.length, 'Duplicate saved observation batch.');
  const namespaces = [...new Set(inputs.map(batch => batch.namespace))]
    .sort((a, b) => Number(a === INCREMENTAL_KIND) - Number(b === INCREMENTAL_KIND));
  requireValue(namespaces.filter(namespace => namespace !== INCREMENTAL_KIND).length <= 1 &&
    new Set(inputs.map(batch => batch.period.timeZone)).size === 1, ACCOUNT_MISMATCH);
  if (namespaces.length === 1) return mergeNamespaceBatches(inputs);
  return combineSourceGroups(namespaces.map(namespace => inputs.filter(batch => batch.namespace === namespace)));
}

function combineSourceGroups(groups: SavedObservations[][]): MergedObservations {
  const parts = groups.map(mergeNamespaceBatches);
  const windowed = parts.filter(part => part.period.start !== part.period.end);
  const period = (windowed.length ? windowed : parts).map(part => part.period).sort((a, b) => a.asOf.localeCompare(b.asOf)).at(-1);
  const suffix = (index: number) => `@source-${index + 1}`;
  const relabel = (id: string, index: number) => `${id}${suffix(index)}`;
  let file = 0;
  const batches = parts.flatMap((part, index) => part.batches.map(batch =>
    ({ ...batch, file: `messages-${++file}.original.json`, sourceGroup: index + 1 })));
  const sourceGroups = parts.map((part, index): ObservationSourceGroup => {
    const incremental = part.namespace === INCREMENTAL_KIND;
    return { sourceGroup: index + 1, snapshotFormat: incremental ? INCREMENTAL_KIND : 'bounded-ui-metadata-observations',
      accountBinding: incremental ? 'unrecorded' : 'receipt-bound', namespaceDigest: hash(part.namespace ?? ''),
      threadSuffix: suffix(index), batches: part.batches.length, records: part.messages.length,
      retrievedAt: part.retrievedAt ?? null, period: part.period, coverage: part.coverage ?? null };
  });
  const gaps = [...new Set(parts.flatMap(part => part.gaps))];
  gaps.push(`${parts.length} saved Messages snapshot formats are kept as separate sources (` +
    sourceGroups.map(group => `source-${group.sourceGroup}: ${group.accountBinding === 'receipt-bound' ?
      'receipt-bound legacy observations' : 'incremental batches with no recorded account'}`).join('; ') +
    '). Whether they come from the same Messages account is unknown; conversations and messages are never matched across ' +
    'them, so overlap may be counted more than once.');
  const groupThreads = parts.flatMap((part, index) =>
    (part.groupThreads ?? []).map(group => ({ ...group, threadUiId: relabel(group.threadUiId, index) })));
  return { period, retrievedAt: parts.map(part => part.retrievedAt ?? null).filter(Boolean).sort().at(-1) ?? null,
    coverage: { start: null, end: null,
      completeness: parts.some(part => !part.coverage || part.coverage.completeness === 'unknown') ? 'unknown' : 'partial',
      basis: `Separate Messages sources: ${sourceGroups.map(group =>
        `source-${group.sourceGroup}: ${group.coverage?.basis ?? 'Scope unknown'}`).join('; ')}` },
    messages: parts.flatMap((part, index) => part.messages.map(row => {
      const moved = { ...row, threadUiId: relabel(row.threadUiId, index) };
      return { ...moved, requestedWindowMembership: windowMembership(moved, period) };
    })),
    gaps, ...(groupThreads.length || parts.some(part => part.groupThreads) ? { groupThreads } : {}),
    threads: parts.flatMap((part, index) => (part.threads ?? []).map(thread => ({ ...thread, threadUiId: relabel(thread.threadUiId, index) }))),
    inputDigest: hash(JSON.stringify(batches.map(batch => batch.inputDigest))), batches, sourceGroups };
}

// Combines saved batches of one Google Messages source in retrieval order. Provider conversation IDs are stable, so their
// repeated messages deduplicate; snapshot-local IDs match only within one capture scope (runId + fixed asOf for incremental
// batches, otherwise a single batch) and are never claimed stable across unrelated snapshots. The earliest saved
// observation always wins; later differing copies are counted and disclosed, never silently replacing earlier data.
function mergeNamespaceBatches(inputs: SavedObservations[]): MergedObservations {
  requireValue(new Set(inputs.map(batch => batch.namespace)).size === 1 &&
    new Set(inputs.map(batch => batch.period.timeZone)).size === 1, ACCOUNT_MISMATCH);
  const scopes = inputs.map((batch, index) => batch.captureScope ?? `batch:${index}`);
  const scopeLabels = [...new Set(scopes)];
  const order = inputs.map((batch, index) => ({ batch, index })).sort((a, b) =>
    (a.batch.retrievedAt ?? '').localeCompare(b.batch.retrievedAt ?? '') ||
    (a.batch.batchIndex ?? 0) - (b.batch.batchIndex ?? 0) || a.index - b.index).map(row => row.batch);
  const single = order.length === 1, oneScope = scopeLabels.length === 1;
  const scopeOf = new Map(inputs.map((batch, index) => [batch, scopes[index]]));
  const ends = order.map(batch => batch.period.end).sort(), latest = order.find(batch => batch.period.end === ends.at(-1));
  // Windowless incremental captures stay windowless at their latest capture time; no span between captures is implied.
  const windowless = order.every(batch => batch.period.start === batch.period.end);
  const period: ResolvedPeriod = single || order.every(batch => isDeepStrictEqual(batch.period, order[0].period)) ? order[0].period :
    windowless ? latest.period :
    { ...latest.period, preset: 'custom', start: order.map(batch => batch.period.start).sort()[0], end: ends.at(-1),
      asOf: order.map(batch => batch.period.asOf).sort().at(-1) };
  const captureOrder = [...new Set(order.map(batch => scopeOf.get(batch)))];
  const threadId = (thread: ObservedThread, index: number) => {
    const batch = order[index];
    if (oneScope || thread.idKind === 'provider') return thread.threadUiId;
    return batch.captureScope ? `${thread.threadUiId}@capture-${captureOrder.indexOf(scopeOf.get(batch)) + 1}` :
      `${thread.threadUiId}@batch-${index + 1}`;
  };
  const threads = new Map<string, ObservedThread>(), messages = new Map<string, Observation>();
  const groups = new Map<string, GroupThreadMetadata>();
  const conflicted = new Set<string>(), localIds = new Set<string>();
  const threadScope = (batch: SavedObservations, thread: ObservedThread) => JSON.stringify(
    thread.idKind === 'provider' ? ['provider', hash(batch.namespace ?? '')] :
      batch.captureScope ? ['capture', ...JSON.parse(batch.captureScope) as string[]] : ['batch', batch.inputDigest]);
  let conflicting = 0;
  const batches = order.map((batch, index) => {
    const ids = new Map((batch.threads ?? []).map(thread => [thread.threadUiId, threadId(thread, index)]));
    for (const thread of batch.threads ?? []) {
      const id = ids.get(thread.threadUiId), existing = threads.get(id);
      if (!oneScope && thread.idKind === 'local') localIds.add(id);
      if (!existing) {
        threads.set(id, { ...thread, threadUiId: id, observedThrough: batch.period.end, scope: threadScope(batch, thread),
          sourceThreadUiId: thread.threadUiId });
        continue;
      }
      requireValue(existing.idKind === thread.idKind && existing.kind === thread.kind,
        'A conversation is declared inconsistently across saved batches.');
      if (batch.period.end > existing.observedThrough) existing.observedThrough = batch.period.end;
      const same = (a: ObservedThread['participants'], b: ObservedThread['participants']) => {
        const phones = (rows: ObservedThread['participants']) =>
          rows?.map(p => p.phones.map(phone => normalized('phone', phone) ?? phone).sort()).sort();
        return isDeepStrictEqual(phones(a), phones(b));
      };
      if (existing.participants === null && thread.participants !== null && !conflicted.has(id)) {
        existing.participants = thread.participants;
      } else if (thread.participants !== null && !same(existing.participants, thread.participants)) {
        // Different captured participants make the conversation's identity evidence ambiguous, so it stays unlinked.
        existing.participants = null; existing.participantsConflicted = true; conflicted.add(id); conflicting++;
      }
    }
    let added = 0, overlapping = 0, conflicts = 0;
    for (const row of batch.messages) {
      const merged = { ...row, threadUiId: ids.get(row.threadUiId), requestedWindowMembership: windowMembership(row, period) };
      const key = JSON.stringify([merged.threadUiId, row.messageUiId]), existing = messages.get(key);
      if (!existing) { messages.set(key, merged); added++; continue; }
      overlapping++;
      // Capture time is when the UI was read, not message data, so re-observing an unchanged message is not a conflict.
      const comparable = (value: Observation) => ({ ...value, requestedWindowMembership: null as string | null,
        uiLabels: value.uiLabels ? { ...value.uiLabels, observedAt: null as string | null } : undefined });
      if (!isDeepStrictEqual(comparable(existing), comparable(merged))) conflicts++;
    }
    for (const group of batch.groupThreads ?? []) {
      const id = ids.get(group.threadUiId), existing = groups.get(id);
      if (!existing) groups.set(id, { ...group, threadUiId: id });
      else if (!isDeepStrictEqual(existing, { ...group, threadUiId: id })) conflicts++;
    }
    conflicting += conflicts;
    return { file: single ? 'messages.original.json' : `messages-${index + 1}.original.json`, inputDigest: batch.inputDigest,
      retrievedAt: batch.retrievedAt ?? null, period: batch.period, records: batch.messages.length, added, overlapping,
      conflicting: conflicts, ...(batch.originalBytes ? { originalBytes: batch.originalBytes } : {}) };
  });
  const gaps = [...new Set(order.flatMap(batch => batch.gaps))];
  if (conflicting) gaps.push(`${conflicting} repeated observations differed between saved batches; the earliest saved copy was kept.`);
  if (localIds.size) gaps.push(`${localIds.size} conversations use snapshot-local IDs from separate captures and cannot be matched across them; overlap may be counted more than once.`);
  const coverages = order.map(batch => batch.coverage && { ...batch.coverage,
    start: batch.coverage.start === null ? null : new Date(batch.coverage.start).toISOString(),
    end: batch.coverage.end === null ? null : new Date(batch.coverage.end).toISOString() });
  let coverage = order[0].coverage;
  if (!single) {
    const known = coverages.every(row => row && row.completeness !== 'unknown');
    const starts = coverages.map(row => row?.start ?? null), finish = coverages.map(row => row?.end ?? null);
    const bounded = starts.every(Boolean) && finish.every(Boolean);
    const spans = bounded ? coverages.map(row => [row.start, row.end]).sort((a, b) => a[0].localeCompare(b[0])) : [];
    let reach = spans[0]?.[1] ?? '', contiguous = bounded;
    for (const [start, end] of spans.slice(1)) { if (start > reach) contiguous = false; if (end > reach) reach = end; }
    coverage = { start: bounded ? spans[0][0] : null, end: bounded ? reach : null,
      completeness: !known ? 'unknown' : contiguous && coverages.every(row => row.completeness === 'complete') ? 'complete' : 'partial',
      basis: `Merged ${order.length} saved batches: ${[...new Set(coverages.map(row => row?.basis ?? 'Scope unknown'))].join('; ')}` };
  }
  const groupThreads = [...groups.values()];
  return { period, retrievedAt: order.map(batch => batch.retrievedAt ?? null).filter(Boolean).sort().at(-1) ?? null, coverage,
    messages: [...messages.values()], gaps, ...(groupThreads.length || order.some(batch => batch.groupThreads) ? { groupThreads } : {}),
    threads: [...threads.values()], namespace: order[0].namespace,
    inputDigest: single ? order[0].inputDigest : hash(JSON.stringify(order.map(batch => batch.inputDigest))), batches };
}

function readObservationBatches(files: string[], dataClass: string) {
  requireValue(files.length >= 1 && files.length <= MAX_BATCHES,
    `Choose between one and ${MAX_BATCHES} saved observation batches.`, 'observation_budget_exceeded');
  return mergeObservationBatches(files.map(file => readObservations(file, dataClass)));
}

function readMuseRecency(file: string, dataClass: string): MuseRecency & { originalBytes: Buffer; inputDigest: string } {
  const { value, ...input } = readMetadata(file, dataClass);
  object(value, ['schemaVersion', 'dataClass', 'kind', 'source', 'retrievedAt', 'requestedPeriod', 'records', 'coverage', 'gaps', 'request', 'selfIds'], 'Muse recency');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass &&
    value.kind === 'muse-reported-chat-recency' && ['messenger', 'instagram'].includes(value.source) &&
    value.coverage === 'partial', 'Invalid bounded Muse recency snapshot.');
  text(value.requestedPeriod, 'requested period');
  if (value.request !== undefined) text(value.request, 'retrieval request');
  const retrievedAt = instant(value.retrievedAt, 'retrievedAt'), rows = array(value.records, 'chat recency records');
  requireValue(rows.length <= 100, 'Muse snapshot exceeds its approved source budget.');
  const ids = new Set<string>();
  for (const row of rows) {
    object(row, ['chatType', 'reportedChatId', 'groupName', 'participants', 'reportedLatestSentAt', 'nativeEvidenceVerified'], 'chat recency record');
    requireValue(['group', 'direct', 'private', 'one-to-one', 'one_to_one', 'unknown'].includes(row.chatType) &&
      row.nativeEvidenceVerified === false, 'Muse results must preserve their unverified native evidence.');
    if (row.groupName !== undefined) {
      requireValue(row.chatType === 'group', 'Group names are supported only for group chats.');
      validateGroupName(row.groupName);
    }
    if (row.reportedChatId !== null) {
      text(row.reportedChatId, 'reported chat ID');
      requireValue(!ids.has(row.reportedChatId), 'Duplicate reported chat ID.'); ids.add(row.reportedChatId);
    }
    if (row.reportedLatestSentAt !== null) instant(row.reportedLatestSentAt, 'reported latest sent timestamp');
    for (const participant of array(row.participants, 'reported participants')) {
      object(participant, ['name', 'id'], 'reported participant');
      if (participant.name !== null) text(participant.name, 'participant name');
      if (participant.id !== null) text(participant.id, 'participant ID');
      requireValue(participant.name !== null || participant.id !== null, 'Participant evidence is missing.');
    }
  }
  const gaps = array(value.gaps, 'Muse gaps');
  requireValue(gaps.length > 0, 'Partial Muse snapshots need explicit gaps.');
  gaps.forEach(gap => text(gap, 'Muse gap'));
  const selfIds = value.selfIds === undefined ? undefined : array(value.selfIds, 'self IDs');
  selfIds?.forEach(id => text(id, 'self ID'));
  return { source: value.source, retrievedAt, requestedPeriod: value.requestedPeriod,
    ...(selfIds ? { selfIds } : {}), records: rows, gaps, ...input };
}

interface DashboardSource {
  source: string;
  label: string;
  retrievedAt: string | null;
  asOf: string | null;
  coverage: { start: string | null; end: string | null; completeness: string; basis: string };
}

interface DashboardSourcesOptions {
  snapshot: ContactSnapshot;
  observations: Observations | null;
  muse: MuseRecency[];
  photoRounds: { retrievedAt: string; observedAt?: string | null }[];
  gmail?: ConnectionOptions['gmail'];
  googlePhotos?: ConnectionOptions['googlePhotos'];
}

function dashboardSources({ snapshot, observations, muse, photoRounds, gmail, googlePhotos }: DashboardSourcesOptions): DashboardSource[] {
  const unknown = { start: null, end: null, completeness: 'unknown', basis: 'Scope unknown' };
  const partial = { ...unknown, completeness: 'partial', basis: 'Bounded snapshot; incomplete coverage' };
  return [
    { source: snapshot.source, label: snapshot.sheet ? 'Selected Sheet snapshot (offline; not live sync)' :
      snapshot.connector === 'google-contacts-csv-snapshot-v1' ? 'Contacts CSV' : 'Google People snapshot',
      retrievedAt: snapshot.sheet ? snapshot.sheet.retrievedAt : snapshot.exportedAt ?? null,
      asOf: snapshot.sheet ? snapshot.sheet.asOf : snapshot.exportedAt ?? null, coverage: unknown },
    ...(observations ? [{ source: 'text-messages', label: observations.sourceGroups ?
      `Google Messages (${observations.sourceGroups.length} separate snapshot sources)` : 'Google Messages',
      retrievedAt: observations.retrievedAt ?? null, asOf: observations.period.asOf,
      coverage: observations.coverage ?? unknown }] : []),
    ...muse.map(source => ({ source: source.source,
      label: source.source === 'messenger' ? 'Messenger via Muse' : 'Instagram via Muse',
      retrievedAt: source.retrievedAt, asOf: null,
      coverage: { ...partial, basis: source.requestedPeriod ? `Requested period: ${source.requestedPeriod}; native coverage unverified` : partial.basis } })),
    ...(gmail ? [{ source: 'email', label: 'Gmail', retrievedAt: gmail.retrievedAt ?? null,
      asOf: gmail.asOf ?? null, coverage: gmail.coverage }] : []),
    ...photoRounds.map((round, index) => ({ source: `facebook-photos-${index + 1}`, label: `Facebook photos round ${index + 1}`,
      retrievedAt: round.retrievedAt, asOf: round.observedAt ?? null, coverage: partial })),
    ...(googlePhotos ? [{ source: 'google-photos', label: 'Google photos',
      retrievedAt: googlePhotos.retrievedAt ?? null, asOf: googlePhotos.observedAt, coverage: partial }] : [])
  ];
}

const DASHBOARD_SCRIPT = `
const data=JSON.parse(document.getElementById('preview-data').textContent);
const search=document.getElementById('contact-search');
const contacts=[...document.querySelectorAll('[data-contact]')];
search.addEventListener('input',()=>{const term=search.value.trim().toLocaleLowerCase();let count=0;
for(const row of contacts){row.hidden=!row.textContent.toLocaleLowerCase().includes(term);if(!row.hidden)count++;}
document.getElementById('contact-count').textContent=count+' contacts shown';});
document.querySelectorAll('.contact-select').forEach(button=>button.addEventListener('click',()=>{
const contact=data.contacts[Number(button.dataset.index)];
document.getElementById('selected-contact').textContent=contact.displayName||'Unnamed contact';
document.getElementById('selected-addresses').textContent=contact.addresses.map(a=>a.type+': '+a.value).join(' · ')||'No phone/email in export';
document.getElementById('selected-person').textContent=contact.personId+(contact.sheet?' · Sheet Contact ID: '+contact.id:'');
document.getElementById('contact-inspector').hidden=false;}));
const filter=document.getElementById('conversation-filter');
function update(){
const messages=data.observations?data.observations.messages.filter(m=>!filter.value||m.threadUiId===filter.value):[];
const inside=messages.filter(m=>m.requestedWindowMembership==='inferred-inside');
const boundary=messages.filter(m=>m.requestedWindowMembership==='inferred-overlaps-boundary');
document.getElementById('inside-count').textContent=inside.length;
document.getElementById('unknown-count').textContent=messages.filter(m=>m.requestedWindowMembership==='unknown').length;
document.getElementById('boundary-count').textContent=boundary.length;
document.getElementById('outgoing-count').textContent=inside.filter(m=>m.isOutgoing===true).length;
document.getElementById('incoming-count').textContent=inside.filter(m=>m.isOutgoing===false).length;
document.getElementById('direction-unknown').textContent=inside.filter(m=>m.isOutgoing===null).length;
const days=data.days.map(date=>({date,count:inside.filter(m=>m.inferredLocalDate===date).length}));
const maximum=Math.max(1,...days.map(day=>day.count));const plot=document.getElementById('timeline');plot.replaceChildren();
for(const day of days){const cell=document.createElement('div');cell.className='timeline-day';
const value=document.createElement('span');value.textContent=day.count;value.className='bar-value';
const bar=document.createElement('div');bar.className='bar';bar.style.height=(day.count/maximum*140)+'px';bar.setAttribute('aria-label',day.date+': '+day.count+' observed date-inferred messages; total unknown');
const label=document.createElement('span');label.textContent=day.date.slice(5);label.className='day-label';
cell.append(value,bar,label);plot.append(cell);}
document.getElementById('empty-chart').hidden=inside.length>0;
document.getElementById('observation-count').textContent=messages.length+' assessed observations in this selection; history coverage incomplete.';
}
filter.addEventListener('change',update);update();
`;

interface DashboardOptions extends Omit<ConnectionOptions, 'contacts' | 'observations' | 'muse'> {
  snapshot: ContactSnapshot;
  observations: Observations | null;
  suggestions: { evidence: string; people: string[] }[];
  muse?: MuseRecency[];
  sources?: DashboardSource[];
  coverage?: ReturnType<typeof namingCoverage>;
  graph?: ConnectionModel;
}

function renderDashboard(options: DashboardOptions): string {
  const { snapshot, observations, suggestions, muse = [], photos = null, timeZone = null, photoLinks = null,
    selfLinks = null, gmail = null, peopleLinks = null, googlePhotos = null, gmailNames = null, memberLinks = null,
    participantIdentities = null,
    sources = dashboardSources({ snapshot, observations, muse, photoRounds: [], gmail, googlePhotos }) } = options;
  let { coverage } = options;
  const graph = options.graph ?? connectionModel({ observations, muse, photos, timeZone, photoLinks, selfLinks, gmail,
    peopleLinks, contacts: snapshot.contacts, googlePhotos, gmailNames, memberLinks, participantIdentities });
  coverage ??= namingCoverage(snapshot, graph, identityCandidates(snapshot, gmail, peopleLinks, selfLinks?.ownerAddresses, graph),
    sources.map(source => source.source === 'email' ? 'gmail' : source.source === 'text-messages' ? 'messages' : source.source));
  const graphHash = crypto.createHash('sha256').update(CONNECTIONS_SCRIPT).digest('base64');
  const wordmark = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'assets', 'heartbeat-wordmark.png')).toString('base64');
  const threads = [...new Set([...(observations?.messages.map(m => m.threadUiId) ?? []),
    ...(observations?.groupThreads?.map(row => row.threadUiId) ?? [])])];
  const days: string[] = [];
  // Windowless incremental captures have no requested calendar window, so no timeline days are implied.
  if (observations && observations.period.start !== observations.period.end) {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: observations.period.timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit' });
    const dayAt = (value: string) => {
      const p = Object.fromEntries(formatter.formatToParts(new Date(value)).map(v => [v.type, v.value]));
      return `${p.year}-${p.month}-${p.day}`;
    };
    const end = dayAt(new Date(Date.parse(observations.period.end) - 1).toISOString());
    for (let day = dayAt(observations.period.start); day <= end;
      day = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)) {
      requireValue(days.length < 366, 'Preview period exceeds its bounded timeline.');
      days.push(day);
    }
  }
  const scriptHash = crypto.createHash('sha256').update(DASHBOARD_SCRIPT).digest('base64');
  const tagPanel = friendshipTagPanel(snapshot);
  const tagHash = tagPanel ? ` 'sha256-${crypto.createHash('sha256').update(FRIENDSHIP_TAGS_SCRIPT).digest('base64')}'` : '';
  const list = snapshot.contacts.map((c, index) => `<li data-contact>
<button class="contact-select" data-index="${index}"><span class="avatar">${escape((c.displayName ?? '?').slice(0, 1))}</span>
<span><strong>${escape(c.displayName ?? 'Unnamed contact')}</strong><small>${escape(c.addresses.map(a => a.value).join(' · ') || 'No phone/email in export')}</small>
${c.sheet ? `<small>Household: ${c.sheet.householdId === null ? c.sheet.householdStatus === 'blank' ?
  'Unknown (blank link)' : `Unrecognized reference: ${escape(c.sheet.householdReview)}` :
  `${escape(snapshot.sheet.households[c.sheet.householdId].label)} (${escape(c.sheet.householdId)})`}</small>` : ''}
</span><span class="chevron" aria-hidden="true">›</span></button></li>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}' 'sha256-${graphHash}'${tagHash}; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>Heartbeat — local contacts preview</title><style>
:root{--fg:#263332;--muted:#6c7570;--text-display:32px;--text-title:18px;--text-heading:15px;--text-body:15px;--text-small:13px;--text-caption:12px;--leading-body:1.5;--leading-small:1.45;--leading-heading:1.3}
*{box-sizing:border-box}body{margin:0;background:#faf7f2;color:var(--fg);font:var(--text-body)/var(--leading-body) system-ui,sans-serif}
header,main{max-width:1300px;margin:auto;padding:24px 32px}header{display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;align-items:center;border-bottom:1px solid #e3ddd4}
.wordmark{display:block;width:243px;max-width:100%;height:auto}.badge{padding:7px 12px;border-radius:20px;background:#e9eee7;color:#3c614a;font-size:var(--text-caption);font-weight:650}
h1,h2,h3{font-weight:700;line-height:var(--leading-heading)}h1{font-size:var(--text-display);letter-spacing:-1px;margin:0}h2{font-size:var(--text-title);margin:0 0 6px}h3{font-size:var(--text-heading);margin:0}p{margin:6px 0 18px}
.muted,small{color:var(--muted)}.muted,small,.notice,details{font-size:var(--text-small);line-height:var(--leading-small)}.intro{margin-bottom:24px}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-bottom:22px}
.card,.panel{background:#fffdf9;border:1px solid #e5dfd6;border-radius:16px}.card{padding:20px}.metric{font-size:34px;font-weight:750;letter-spacing:-1px}.label{font-size:var(--text-caption);text-transform:uppercase;letter-spacing:1px;color:#737970}.workspace{display:grid;grid-template-columns:360px minmax(0,1fr);gap:22px}.panel{padding:22px;min-width:0}.panel+.panel{margin-top:20px}
input,select,button{font:inherit;color:var(--fg)}input,select{width:100%;min-height:44px;border:1px solid #ded8ce;border-radius:9px;padding:10px;background:#fffdf9}
button{cursor:pointer}button:disabled{color:#9aa09b;cursor:not-allowed}button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid #cc624f;outline-offset:3px}.contact-list{padding:0;list-style:none;margin:16px -8px 0;max-height:590px;overflow:auto}
.contact-select{display:flex;align-items:center;gap:12px;width:100%;text-align:left;border:0;border-radius:10px;background:transparent;padding:12px 8px;color:inherit}.contact-select:hover{background:#f4f0e9}.contact-select span:nth-child(2){min-width:0;flex:1}.contact-select small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:var(--text-caption)}.avatar{display:grid;place-items:center;background:#f0e6dc;color:#735746;width:38px;height:38px;border-radius:50%;flex-shrink:0;font-weight:bold}.chevron{color:#a09b91}
.toolbar{display:flex;justify-content:space-between;align-items:center;gap:16px}.toolbar select{width:auto;max-width:250px}.timeline{display:flex;align-items:end;gap:8px;min-height:190px;padding:20px 0 6px;overflow:auto}.timeline-day{min-width:32px;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:end;gap:5px;align-self:stretch}.bar{width:100%;max-width:40px;min-height:2px;background:#df806a;border-radius:5px 5px 0 0}.bar-value,.day-label{font-size:10px;color:#777b73}.directions{display:flex;gap:28px;padding-top:15px;border-top:1px solid #ede7dd;margin-top:12px}.directions strong{font-size:22px;display:block}.notice{padding:14px 16px;background:#f4eee3;border-radius:10px;color:#6a5a40}.source-row{display:flex;align-items:center;justify-content:space-between;padding:13px 0;border-bottom:1px solid #eee8de}.source-state{font-size:var(--text-caption);border-radius:20px;background:#f1eee7;padding:5px 9px}.footer{font-size:var(--text-small);margin:24px 0;color:var(--muted)}
details{margin:14px 0}summary{cursor:pointer;font-weight:600}.source-id{font-size:var(--text-caption);overflow-wrap:anywhere}small{display:block}[hidden]{display:none!important}
${CONNECTIONS_STYLE}
${tagPanel ? FRIENDSHIP_TAGS_STYLE : ''}
@media(max-width:900px){.workspace{grid-template-columns:1fr}.cards{grid-template-columns:repeat(2,1fr)}header,main{padding:18px}.contact-list{max-height:330px}.toolbar{flex-wrap:wrap}}
</style></head><body><header><img class="wordmark" src="data:image/png;base64,${wordmark}" width="972" height="180" alt="Heartbeat — ping-and-reply H logo and wordmark"><span class="badge">Private · offline · read-only</span></header>
<main><section class="intro"><div class="label">Your local relationship workspace</div><h1>A first look at your connections</h1>
<p class="muted">Contacts alongside observed message activity. Frequency is not relationship quality.</p></section>
<section class="cards" aria-label="Capture overview">
<div class="card"><div class="label">Imported contacts</div><div class="metric">${snapshot.contacts.length}</div><small>${snapshot.connector === 'google-contacts-csv-snapshot-v1' ? 'Provided Google CSV snapshot' : 'Saved Google People connections'}</small></div>
<div class="card"><div class="label">Date-inferred messages</div><div id="inside-count" class="metric">—</div><small>Whole inferred day inside the window</small></div>
<div class="card"><div class="label">Unresolved dates</div><div id="unknown-count" class="metric">—</div><small>Unknown window membership</small></div>
<div class="card"><div class="label">Boundary candidates</div><div id="boundary-count" class="metric">—</div><small>Day overlaps the window; not confirmed inside</small></div></section>
${connectionsPanel(graph)}
${tagPanel}
<section class="panel" id="naming-coverage"><h2>Naming coverage</h2>
<p class="muted">${escape(coverage.basis)}</p>
${coverage.perSource.map(row => `<p><strong>${escape(row.source)}</strong>: ${row.named} named people,
${row.rawAddress} raw-address people, ${row.unknown} unknown-name people;
${row.unmatchedEmail} unmatched emails, ${row.unmatchedPhone} unmatched phones, ${row.pendingCandidates} pending candidates</p>`).join('')}
<p>Unmatched: ${coverage.unmatchedEmail} email identities, ${coverage.unmatchedPhone} phone identities.
${coverage.pendingCandidates} pending contact candidates.</p>
<p>Review <a href="candidate-links.json">candidate-links.json</a> locally. Evidence is a proposal, never applied automatically.
Confirm selected numbers with contacts:people-links, then rebuild with the confirmed people-links file.</p></section>
<section class="panel" id="data-sources"><h2>Data sources</h2>
<p class="muted">Last pull is source retrieval, not preview generation or file modification time. Unknown means no saved evidence.</p>
${sources.map(source => `<div class="source-row"><div><strong>${escape(source.label)}</strong>
<small>Last pulled: ${escape(source.retrievedAt ?? 'Unknown')}${source.source === 'google-contacts' && snapshot.connector === 'google-contacts-csv-snapshot-v1' ? ' (CSV export time)' : ''}</small>
<small>As-of: ${escape(source.asOf ?? 'Unknown')}</small>
<small>Coverage: ${escape(source.coverage.completeness)}; ${escape(source.coverage.start ?? 'Unknown')} to ${escape(source.coverage.end ?? 'Unknown')} (end exclusive)</small>
<small>${escape(source.coverage.basis)}</small></div></div>`).join('')}
</section>
<div class="workspace"><aside><section class="panel"><h2>Contacts</h2><p class="muted" id="contact-count">${snapshot.contacts.length} contacts shown</p>
<label for="contact-search" class="label">Find a contact</label><input id="contact-search" type="search" placeholder="Name, email or phone…" autocomplete="off">
<ul class="contact-list">${list}</ul></section></aside><div>
<section class="panel"><div class="toolbar"><div><h2>Observed message activity</h2><small>${!observations ? 'No saved message observations provided' : observations.period.start === observations.period.end ?
  `Captured as of ${escape(observations.period.asOf)}; no requested window or calendar days · ${escape(observations.period.timeZone)}` :
  `${escape(observations.period.start.slice(0, 10))} to ${escape(observations.period.end.slice(0, 10))} · ${escape(observations.period.timeZone)}`}</small></div>
<label><span class="label">Conversation</span><select id="conversation-filter"><option value="">All captured conversations</option>${threads.flatMap(id => {
  // Unresolved SMS conversations count in the totals above but are never listed as generic entries.
  const chat = graph.chats.find(row => row.id === graph.textThreadChats?.get(id));
  return chat?.kind === 'group' && !chat.unresolved ? [`<option value="${escape(id)}">${escape(chat.label)} · ${
    chat.members.length ? 'members partly linked' : 'unlinked'}</option>`] : [];
}).join('')}</select></label></div>
<div id="timeline" class="timeline" aria-label="Daily date-inferred observed message counts"></div>
<p id="empty-chart" class="notice">No whole-day in-window observations in this selection. This is not proof of zero activity.</p>
<div class="directions"><div><strong id="outgoing-count">—</strong><small>Outgoing UI flags</small></div><div><strong id="incoming-count">—</strong><small>Incoming UI flags</small></div><div><strong id="direction-unknown">—</strong><small>Direction unknown</small></div></div>
<p id="observation-count" class="muted"></p><div class="notice">Dates are inferred calendar days, not exact native timestamps. Outgoing flags do not prove successful sending or direct contact. Zero bars mean none observed, not a known total.</div></section>
<section id="contact-inspector" class="panel" hidden><div class="label">Selected contact</div><h2 id="selected-contact"></h2><p id="selected-addresses"></p>
<div class="notice">${graph.chats.some(chat => chat.platform === 'messages' && chat.members.length) ?
  'Only one-to-one conversations whose captured participant number exactly matches one saved contact are linked; other conversations stay unattributed.' +
  (graph.chats.some(chat => chat.platform === 'messages' && chat.kind === 'group' && chat.members.length) ?
    ' Observed group members link only by exact number or your review, as current members without direct activity.' : '') +
  ' Selecting a contact does not filter these message counts.' :
  'No verified participant-number link was captured for these conversations. Selecting a contact does not attribute any messages to them.'}</div><details><summary>Local person reference</summary><p id="selected-person" class="source-id"></p></details></section>
<section class="panel"><h2>Sources &amp; confidence</h2>
<div class="source-row"><div>${snapshot.sheet ? 'Selected Sheet' : 'Google Contacts'}<small>Snapshot identities; no incremental sync</small></div><span class="source-state">${snapshot.sheet ? 'Offline Sheet snapshot' : snapshot.connector === 'google-contacts-csv-snapshot-v1' ? 'CSV snapshot' : 'People snapshot'}</span></div>
<div class="source-row"><div>Google Messages<small>${threads.length} captured conversations; incomplete history</small></div><span class="source-state">${observations ? 'Partial metadata' : 'Not provided'}</span></div>
${(['messenger', 'instagram'] as const).map(source => {
  const found = muse.find(snapshot => snapshot.source === source);
  return `<div class="source-row"><div>${source === 'messenger' ? 'Facebook Messenger' : 'Instagram DMs'}<small>Via the existing Muse canvas; incomplete coverage</small></div><span class="source-state">${found?.records.length ? `${found.records.length} chat recency results` : found ? 'No records returned; coverage unknown' : 'Not included in this preview'}</span></div>`;
}).join('')}
<details><summary>${suggestions.length} shared-address match candidates — not merged</summary>${suggestions.map(s => `<p>${escape(s.evidence)}<small>${s.people.length} separate contact identities share this evidence. Review before linking.</small></p>`).join('') || '<p>No shared normalized address found in this export. This does not establish complete identity coverage.</p>'}</details>
<details><summary>Capture limitations</summary><ul><li>Contacts do not establish past membership or activity; export scope/time are not independently verified.</li>
<li>Another CSV export needs reviewed identity reconciliation. Existing notes and relationships are not modified.</li>
${[...(observations?.gaps ?? []), ...muse.flatMap(source => source.gaps)].map(g => `<li>${escape(g)}</li>`).join('')}</ul></details></section>
${muse.some(source => source.records.length) ? `<section class="panel"><h2>Muse-reported chat recency</h2>
<p class="muted">Latest sent-message times, not message totals. Participants remain unlinked to imported contacts.</p>
${muse.flatMap(source => source.records.map((row, index) => `<div class="source-row"><div><strong>${source.source === 'messenger' ? 'Messenger' : 'Instagram'} · ${row.chatType === 'group' ? `Group chat · ${escape(groupChatLabel(row.groupName, row.participants.map(p => p.name)))}` : `${row.chatType === 'unknown' ? 'Unknown chat type' : 'One-to-one chat'} ${index + 1}`}</strong>
<small>${escape(row.participants.map(p => p.name ?? p.id).join(' · '))}</small>
<small>Latest sent as returned: ${escape(row.reportedLatestSentAt ?? 'Unknown')}</small></div></div>`)).join('')}
<div class="notice">Muse-reported metadata; native IDs, timestamps and enumeration are not independently verified. Group membership does not establish individual interaction or historical recipients.</div></section>` : ''}
</div></div>
<p class="footer">Saved locally. No network calls, source writes, scheduling or private pipeline bypass. Imported ${escape(snapshot.importedAt)}.</p></main>
<script id="preview-data" type="application/json">${json({ contacts: snapshot.contacts, sources, namingCoverage: coverage,
  observations: observations ? { period: observations.period, messages: observations.messages, gaps: observations.gaps } : null,
  days })}</script><script>${DASHBOARD_SCRIPT}</script>
${tagPanel ? `<script>${FRIENDSHIP_TAGS_SCRIPT}</script>` : ''}
${graph.nodes.length || graph.groups.length ? `<script id="connections-data" type="application/json">${json({ nodes: graph.nodes, groups: graph.groups, chats: graph.chats, timeZone: graph.timeZone })}</script><script>${CONNECTIONS_SCRIPT}</script>` : ''}</body></html>`;
}

export { validateObservations, validateIncrementalBatch, readMetadata, readObservations, mergeObservationBatches, readObservationBatches, readMuseRecency, dashboardSources, renderDashboard, DASHBOARD_SCRIPT };
export type { Observations, Observation, ObservedThread, ObservationBatch, MuseRecency };
