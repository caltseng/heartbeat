import { isDeepStrictEqual } from 'node:util';
import type { ManualRun } from '../review/manual-retrieval.ts';
import { validateManualRun } from '../review/manual-retrieval.ts';
import { array, decodeUTF8, object, text, instant, requireValue, hash, hashJSON, readPrivateJSON } from '../core/lib.ts';
import { isTimeZone, localDateTime, type ResolvedPeriod } from '../core/period.ts';
import type { HandoffPage, HandoffRecord } from '../core/types.ts';
import type { GroupThreadMetadata } from '../model/connection-types.ts';
import { validateGroupName } from '../model/connection-identity.ts';
import { capturedPhoneKey, comparableName, normalized } from '../core/identity.ts';
import { repairMetaName } from '../core/meta-name.ts';
import { retainSocialHandles, type SocialHandleEvidence } from '../core/social-handle.ts';

// Validation, merging and readers for saved Google Messages observation batches and Muse recency snapshots.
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
  requestedWindowMembership: 'inferred-inside' | 'inferred-outside' | 'inferred-overlaps-boundary' | 'observed-date' | 'unknown';
  observedLocalClock?: string;
  // Original UI labels are retained separately from the parsed calendar evidence.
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
  participants: { key: string; phones: string[]; displayName?: string | null; isSelf?: boolean | null; selfRoleEvidence?: string | null }[] | null;
  listActivityLabel?: string | null;
  // Calendar day of the conversation list's displayed activity label, resolved against the conversation's observation.
  displayedActivityDay?: string;
  detailsParticipantCount?: number | null;
  incremental?: true;
  conversationName?: string | null;
  gaps?: string[];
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
  rawThreads?: number;
  rawObservations?: number;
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
  sourceProvenance?: IncrementalSourceProvenance[];
  runBudget?: ObservationRunBudget;
}
interface IncrementalSourceProvenance {
  runId: string;
  asOf: string;
  batchIndex: number;
  sourceRoute: string;
  selectedScope: string | null;
  rawThreads: number;
  rawObservations: number;
  saveRecovery?: Record<string, unknown>;
  supplementalInboxIndex?: unknown;
  inputDigest?: string;
}
interface ObservationRunBudget {
  batches: number;
  threads: number;
  observations: number;
}
// Per saved batch; larger retrievals need an explicitly supplied run budget.
const BATCH_RECORDS = 1000, BATCH_CONVERSATIONS = 50, MAX_BATCHES = 50;
const MAX_EXPLICIT_BATCHES = 100;
export interface MuseReviewSlot { captureDigest: string; snapshotChatIndex: number; participantIndex: number }
export interface MuseGroupRoster { at: string | null; retrievedAt: string; retrievedDay?: string; positions: number[] }
type MuseRecency = ({ source: 'messenger' | 'instagram' | 'text-messages' } | { source: 'whatsapp' }) & {
  inputDigest?: string;
  retrievedAt: string;
  requestedPeriod?: string;
  retrievedDay?: string;
  coverage?: 'partial';
  selfIds?: string[];
  // Protected native exports omit owner-identified participants instead of reporting self IDs.
  selfOmitted?: true;
  nativeEvidence?: MuseNativeEvidence;
  droppedDirectGroupNames?: number;
  records: {
    chatType: 'group' | 'direct' | 'private' | 'one-to-one' | 'one_to_one' | 'unknown';
    reportedChatId: string | null;
    chatName?: string | null;
    groupName?: string | null;
    participants: (SocialHandleEvidence & { name: string | null; id: string | null; phone?: string | null })[];
    reportedLatestSentAt: string | null;
    lastActivityAt?: string | null;
    latestSnapshotAt?: string;
    museReviewSlots?: (MuseReviewSlot | null)[];
    museGroupRosters?: MuseGroupRoster[];
    nativeEvidenceVerified: false;
  }[];
  gaps: string[];
};
interface MuseNativeParticipantEvidence {
  nativeParticipantId: string | null;
  name: string | null;
  isSelf: boolean | null;
  selfRoleEvidence: unknown;
}
interface MuseNativeChatEvidence {
  nativeChatId: string | null;
  reportedChatId: string | null;
  chatType: MuseRecency['records'][number]['chatType'];
  groupName?: string | null;
  participants: MuseNativeParticipantEvidence[];
  ownerSentAt: string | null;
  lastActivityAt: string | null;
}
interface MuseNativeEvidence {
  schemaVersion: 2;
  dataClass: string;
  kind: 'muse-selected-sourceReply-evidence';
  source: 'messenger' | 'instagram';
  localCapturedAt: string;
  sourceReply: {
    operation: string;
    account: { id: string | null; evidence: unknown };
    selfIds: string[] | null;
    requestedWindow: { startInclusive: string; endExclusive: string; timeZone: string | null };
    sourceSnapshotAt: string | null;
    sourceObservedAt: string | null;
    cursor: string | null;
    moreBefore: boolean | null;
    readCount: number | null;
    remainingReferences: unknown[];
    chats: MuseNativeChatEvidence[];
  };
}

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
  const expected = meta.selectedForRequestedWindow === undefined ? null : new Map<string, Observation>();
  const messageKey = (threadUiId: string, messageUiId: string) => JSON.stringify([threadUiId, messageUiId]);
  const localTimes = new Map<string, ReturnType<typeof localDateTime>>();
  const local = (time: string) => {
    let dateTime = localTimes.get(time);
    if (dateTime === undefined) {
      dateTime = localDateTime(time, period.timeZone);
      localTimes.set(time, dateTime);
    }
    return dateTime;
  };
  for (const row of rows) {
    object(row, ['messageUiId', 'threadUiId', 'coreUiIdMatches', 'isOutgoing', 'isRcs', 'inferredLocalDate', 'dateBasis',
      'temporalPrecision', 'possibleInstantRange', 'yearIndependentlyVerified', 'requestedWindowMembership'], 'message observation');
    text(row.messageUiId, 'message UI ID'); text(row.threadUiId, 'conversation UI ID');
    requireValue(declared.has(row.threadUiId), 'Observed conversation is not declared in its source receipt.');
    const key = messageKey(row.threadUiId, row.messageUiId);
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
    if (row.requestedWindowMembership === 'inferred-inside' || row.requestedWindowMembership === 'inferred-overlaps-boundary') {
      expected?.set(key, row);
    }
  }
  if (expected !== null) {
    const selected: unknown[] = array(meta.selectedForRequestedWindow, 'selected observations');
    const mismatch = 'Selected observations must exactly match the validated window candidates.';
    requireValue(selected.length === expected.size, mismatch);
    for (const candidate of selected) {
      requireValue(candidate !== null && typeof candidate === 'object' && 'threadUiId' in candidate && 'messageUiId' in candidate &&
        typeof candidate.threadUiId === 'string' && typeof candidate.messageUiId === 'string', mismatch);
      const key = messageKey(candidate.threadUiId, candidate.messageUiId), row = expected.get(key);
      requireValue(row !== undefined && isDeepStrictEqual(candidate, row), mismatch);
      expected.delete(key);
    }
  }
  return { period, retrievedAt: run.sources[0].retrievedAt, coverage: run.sources[0].handoff.coverage,
    messages: rows, gaps: run.sources[0].gaps, ...(groupThreads ? { groupThreads } : {}), threads,
    namespace: JSON.stringify([run.sources[0].account, run.sources[0].connector]) };
}

const INCREMENTAL_KIND = 'google-messages-incremental-ui-metadata-batch';
const DEFAULT_SOURCE_ROUTE = '/web/u/0/conversations';
const SOURCE_ROUTE_PATTERN = /^(?:https:\/\/messages\.google\.com)?\/web\/u\/[^/?#]+\/conversations(?:\/[^?#]*)?\/?$/;
function isValidMessagesSourceRoute(route: string): boolean {
  return SOURCE_ROUTE_PATTERN.test(route);
}
function messageCaptureScopeParts(runId: string, asOf: string, sourceRoute: string, selectedScope: string | null): (string | null)[] {
  return sourceRoute === DEFAULT_SOURCE_ROUTE && selectedScope === null
    ? [runId, asOf]
    : [runId, asOf, sourceRoute, selectedScope];
}
export { explicitMessageDay, isValidMessagesSourceRoute, messageCaptureScopeParts };
const HISTORY_COVERAGE = ['currently-rendered-only', 'partial-bounded-loaded-dom-and-history-scrolling'];
const PROHIBITED_PROVENANCE_KEY = /body|snippet|message.?text|content|token|cookie|password|credential|secret|authorization|attachment|html|header/i;

function provenanceRecord(input: unknown, allowed: readonly string[], label: string): asserts input is Record<string, unknown> {
  requireValue(input !== null && typeof input === 'object' && !Array.isArray(input), `${label} must be an object.`);
  for (const key of Object.keys(input)) {
    if (allowed.includes(key)) continue;
    requireValue(!/details.?name/i.test(key), `${label} includes unsupported Details-name identity evidence.`);
    requireValue(!PROHIBITED_PROVENANCE_KEY.test(key), `${label} includes prohibited message content or credential fields.`);
    requireValue(false, `${label} includes unsupported fields.`);
  }
}

function nullableSelfRole(value: unknown, message: string): boolean | null {
  if (typeof value === 'boolean') return value;
  requireValue(value === null, message);
  return null;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = /^(Jan(uary)?|Feb(ruary)?|Mar(ch)?|Apr(il)?|May|Jun(e)?|Jul(y)?|Aug(ust)?|Sep(t(ember)?)?|Oct(ober)?|Nov(ember)?|Dec(ember)?)$/i;
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);

// Resolves one displayed Google Messages date label to its local calendar day. A year-bearing label must not be after the
// observation. Labels without a year resolve against the observation's local day in the capture time zone: `Mon D` is the
// latest such date on or before it, a weekday is the most recent such weekday on or before it, and a time alone is that day.
function explicitMessageDay(label: string | null, observedAt: string, timeZone: string): { day: string; yearless: boolean } | null {
  const head = label?.split('\u00b7', 1)[0].trim() ?? '';
  const observed = localDateTime(observedAt, timeZone).date;
  const observedTime = Date.parse(`${observed}T00:00:00Z`);
  const weekdayOf = (time: number) => WEEKDAYS[new Date(time).getUTCDay()];
  const dated = /^(?:(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),?\s+)?([A-Za-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?$/i.exec(head);
  if (dated) {
    if (!MONTHS.test(dated[2])) return null;
    const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
      .indexOf(dated[2].slice(0, 3).toLowerCase()), date = Number(dated[3]);
    const valid = (year: number) => {
      const time = Date.UTC(year, month, date);
      return new Date(time).getUTCDate() === date ? time : null;
    };
    let time: number | null = null;
    if (dated[4]) time = valid(Number(dated[4]));
    else for (let year = Number(observed.slice(0, 4)); year > Number(observed.slice(0, 4)) - 8 && time === null; year--) {
      const candidate = valid(year);
      if (candidate !== null && candidate <= observedTime) time = candidate;
    }
    if (time === null || time > observedTime || dated[1] && weekdayOf(time) !== dated[1].toLowerCase()) return null;
    return { day: isoDay(time), yearless: !dated[4] };
  }
  const weekday = WEEKDAYS.indexOf(head.toLowerCase());
  if (weekday !== -1) {
    const back = (new Date(observedTime).getUTCDay() - weekday + 7) % 7;
    return { day: isoDay(observedTime - back * 86_400_000), yearless: true };
  }
  return explicitMessageClock(head) ? { day: observed, yearless: true } : null;
}

function explicitMessageClock(label: string | null): string | undefined {
  const match = /^(\d{1,2}):([0-5]\d)(?:\s*(AM|PM))?$/i.exec(label?.trim() ?? '');
  if (!match) return undefined;
  let hour = Number(match[1]);
  if (match[3]) {
    if (hour < 1 || hour > 12) return undefined;
    hour = hour % 12 + (match[3].toUpperCase() === 'PM' ? 12 : 0);
  } else if (hour > 23) return undefined;
  return `${String(hour).padStart(2, '0')}:${match[2]}`;
}

const SHORT_WEEKDAYS: Record<string, string> = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', tues: 'Tuesday',
  wed: 'Wednesday', thu: 'Thursday', thur: 'Thursday', thurs: 'Thursday', fri: 'Friday', sat: 'Saturday' };

// Resolves a conversation list's displayed activity label against that conversation's observation in the capture time zone:
// `N min` and a clock time are the observation day, a short or long weekday is the most recent such weekday on or before it,
// `Mon D` is the latest such date on or before it and `Mon D, YYYY` is that date. Any other label is unknown.
function listActivityDay(label: unknown, observedAt: string, timeZone: string): string | null {
  const head = typeof label === 'string' ? label.trim() : '';
  if (!head) return null;
  if (/^\d+\s*min(?:s|utes?)?$/i.test(head)) return localDateTime(observedAt, timeZone).date;
  const weekday = SHORT_WEEKDAYS[head.replace(/\.$/, '').toLowerCase()];
  return explicitMessageDay(weekday ?? head, observedAt, timeZone)?.day ?? null;
}

// Latest day per conversation: the newest dated observation, or the list label's day when it is newer.
function threadActivityDays(observations: { messages?: { threadUiId: string; inferredLocalDate: string | null; requestedWindowMembership: string }[];
  threads?: { threadUiId: string; displayedActivityDay?: string }[] } | null | undefined, latestDay?: string) {
  const days = new Map<string, { day: string; fromList: boolean }>();
  for (const message of observations?.messages ?? []) {
    const day = observedActivityDay(message), current = days.get(message.threadUiId);
    if (day && (!latestDay || day <= latestDay) && (!current || day > current.day))
      days.set(message.threadUiId, { day, fromList: false });
  }
  for (const thread of observations?.threads ?? []) {
    const day = thread.displayedActivityDay, current = days.get(thread.threadUiId);
    if (day && (!latestDay || day <= latestDay) && (!current || day > current.day))
      days.set(thread.threadUiId, { day, fromList: true });
  }
  return days;
}

function observedActivityDay(row: { inferredLocalDate: string | null; requestedWindowMembership: string }): string | null {
  return row.requestedWindowMembership === 'observed-date' || row.requestedWindowMembership === 'inferred-inside'
    ? row.inferredLocalDate : null;
}

function bounded(value: unknown, label: string, max: number, nullable = false) {
  if (nullable && value === null) return null;
  const result = text(value, label);
  requireValue(result.length <= max, `${label} must be at most ${max} characters.`);
  return result;
}

function validateIncrementalBatch(input: unknown, dataClass: string): Observations {
  provenanceRecord(input, ['schemaVersion', 'dataClass', 'kind', 'runId', 'asOf', 'timeZone', 'batchIndex',
    'retrievedAt', 'sourceRoute', 'selectedScope', 'sourceActionsUsed', 'stop', 'bodyExtraction', 'spamExclusion', 'coverage',
    'conversations', 'saveRecovery', 'supplementalInboxIndex'], 'incremental Messages batch');
  requireValue(input.schemaVersion === 1 && input.dataClass === 'private' && input.dataClass === dataClass &&
    input.kind === INCREMENTAL_KIND && input.bodyExtraction === false,
  'Invalid incremental Messages batch envelope.');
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
  const sourceRoute = bounded(input.sourceRoute, 'sourceRoute', 500);
  requireValue(isValidMessagesSourceRoute(sourceRoute),
    'Incremental batches must preserve an observed normal-inbox route.');
  const selectedScope = input.selectedScope === undefined ? null : bounded(input.selectedScope, 'selectedScope', 200);
  requireValue(isTimeZone(input.timeZone), 'Incremental batches need a valid IANA time zone.');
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
  const conversationGaps: string[] = [];
  for (const thread of conversations) {
    provenanceRecord(thread, ['threadUiId', 'idKind', 'sourcePath', 'kind', 'kindBasis', 'groupName', 'conversationName', 'displayedActivityLabel',
      'listActivityLabel', 'gaps', 'normalInboxObserved', 'spamStatus', 'observedAt', 'participantMetadata', 'observations',
      'memberNames', 'detailsParticipantCount', 'participantMetadataRetrievedAt', 'historyRetrievedAt',
      'participantMetadataReusedWithinRun', 'captured', 'batchComplete', 'participantMetadataGap', 'participantIdentityStatus',
      'scrollStop', 'historyCoverage', 'historySourceEndVerified'], 'conversation');
    const threadUiId = opaque(thread.threadUiId, 'thread UI ID');
    requireValue(!ids.has(threadUiId), 'Duplicate conversation in an incremental batch.'); ids.add(threadUiId);
    requireValue(thread.idKind === 'snapshot-local' && ['group', 'direct', 'unknown'].includes(thread.kind as string) &&
      typeof thread.normalInboxObserved === 'boolean' && thread.spamStatus === 'no-explicit-flag-observed-otherwise-unknown',
    'Invalid incremental conversation identity, kind or inbox scope.');
    const sourcePath = bounded(thread.sourcePath, 'conversation source path', 500);
    requireValue(sourcePath.startsWith(`${sourceRoute.replace(/\/$/, '')}/`),
      'Conversation source path must remain within its observed normal-inbox route.');
    bounded(thread.displayedActivityLabel, 'displayed activity label', 200, true);
    const listActivityLabel = thread.listActivityLabel === undefined ? null :
      bounded(thread.listActivityLabel, 'list activity label', 200, true);
    const gaps = thread.gaps === undefined ? [] : array(thread.gaps, 'conversation gaps')
      .map(value => bounded(value, 'conversation gap', 500));
    requireValue(gaps.length <= 100, 'Conversation gaps exceed their bounded source budget.');
    const threadObservedAt = utc(thread.observedAt, 'conversation observedAt');
    const displayedActivityDay = listActivityDay(thread.displayedActivityLabel, threadObservedAt, timeZone);
    const kind = thread.kind as ObservedThread['kind'];
    if (thread.kindBasis !== undefined) bounded(thread.kindBasis, 'conversation kind basis', 500, true);
    const conversationName = thread.conversationName === undefined ? null : bounded(thread.conversationName, 'conversation name', 200, true);
    requireValue(conversationName === null || kind === 'direct', 'Conversation names are supported only for direct chats.');
    const groupName = bounded(thread.groupName, 'group name', 200, true);
    requireValue(kind === 'group' || (groupName === null && thread.memberNames === undefined),
      'Group names and member names are supported only for group conversations.');
    const memberNames = thread.memberNames === undefined ? undefined :
      array(thread.memberNames, 'member names').map(name => bounded(name, 'group member name', 200));
    requireValue(!memberNames || memberNames.length <= 100, 'Group member names exceed the bounded source budget.');
    const detailsParticipantCount = thread.detailsParticipantCount === undefined ? undefined :
      count(thread.detailsParticipantCount, 'detailsParticipantCount');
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
    const participants = new Map<number, { phones: string[]; displayName?: string; isSelf?: boolean | null; selfRoleEvidence: string | null }>();
    for (const participant of array(thread.participantMetadata, 'participant metadata')) {
      provenanceRecord(participant, ['participantIndex', 'phone', 'evidence', 'observedAt',
        'identityVerifiedAgainstDirectory', 'displayName', 'isSelf', 'selfRoleEvidence'], 'participant metadata');
      const index = count(participant.participantIndex, 'participantIndex');
      const phone = participant.phone === undefined || participant.phone === null ? null :
        bounded(participant.phone, 'participant phone', 40);
      bounded(participant.evidence, 'participant evidence', 500);
      const isSelf = participant.isSelf === undefined ? undefined :
        nullableSelfRole(participant.isSelf, 'Participant self-role must be true, false or unknown.');
      const selfRoleEvidence = participant.selfRoleEvidence === undefined ? null :
        bounded(participant.selfRoleEvidence, 'self-role evidence', 500, true);
      requireValue(typeof isSelf !== 'boolean' || selfRoleEvidence !== null,
        'Known participant self-role needs its captured evidence.');
      if (participant.observedAt !== undefined) utc(participant.observedAt, 'participant observedAt');
      requireValue(participant.identityVerifiedAgainstDirectory === undefined || participant.identityVerifiedAgainstDirectory === false,
        'Participant identity cannot be claimed directory-verified.');
      const displayName = participant.displayName === undefined ? null :
        bounded(participant.displayName, 'participant display name', 200, true);
      const previous = participants.get(index);
      requireValue(!previous || (previous.isSelf === isSelf || kind === 'group' && previous.isSelf == null && isSelf == null) &&
        previous.selfRoleEvidence === selfRoleEvidence,
        'Repeated participant rows have conflicting role or provenance evidence.');
      const row = previous ?? { phones: [], isSelf, selfRoleEvidence };
      requireValue(!row.displayName || !displayName || row.displayName === displayName, 'Repeated participant rows have conflicting names.');
      if (displayName) row.displayName = displayName;
      if (phone !== null) row.phones.push(phone);
      participants.set(index, row);
    }
    requireValue(participants.size <= 100, 'Participant metadata exceeds the bounded source budget.');
    const rows = array(thread.observations, 'conversation observations');
    records += rows.length;
    requireValue(records <= BATCH_RECORDS, 'Observation batch exceeds its bounded budget; save the retrieval as more batches.',
      'observation_budget_exceeded');
    const projected = rows.map((row): Observation => {
      // `unreadAttribute` from earlier captures is ignored, never projected.
      provenanceRecord(row, ['messageUiId', 'idKind', 'dateLabel', 'dateAccessibilityLabel', 'clockLabel',
        'clockAccessibilityLabel', 'outgoingAttribute', 'observedAt', 'timestampEvidence', 'transport', 'bodyExtracted',
        'unreadAttribute', 'requestedWindowMembership'], 'message observation');
      const messageUiId = opaque(row.messageUiId, 'message UI ID');
      requireValue(row.idKind === 'snapshot-local' && row.bodyExtracted === false &&
        (row.transport === undefined || row.transport === null) &&
        (row.requestedWindowMembership === undefined || row.requestedWindowMembership === 'unknown'),
      'Invalid incremental message observation.');
      const key = JSON.stringify([threadUiId, messageUiId]);
      requireValue(!keys.has(key), 'Duplicate observed message.'); keys.add(key);
      const label = (field: string) => {
        const value = row[field];
        if (value === undefined || typeof value === 'string' && !value.trim() && value.length <= 300) return null;
        return bounded(value, field, 300, true);
      };
      const uiLabels = { dateLabel: label('dateLabel'), dateAccessibilityLabel: label('dateAccessibilityLabel'),
          clockLabel: label('clockLabel'), clockAccessibilityLabel: label('clockAccessibilityLabel'),
          outgoingAttribute: label('outgoingAttribute'),
          observedAt: utc(row.observedAt, 'message observedAt'), timestampEvidence: bounded(row.timestampEvidence, 'timestampEvidence', 500) };
      const accessible = explicitMessageDay(uiLabels.dateAccessibilityLabel, uiLabels.observedAt, timeZone);
      const displayed = explicitMessageDay(uiLabels.dateLabel, uiLabels.observedAt, timeZone);
      const resolved = accessible && displayed && accessible.day !== displayed.day ? null : accessible ?? displayed;
      const day = resolved?.day ?? null;
      const inlineClock = (value: string | null) => value?.includes('\u00b7') ? value.split('\u00b7')[1].trim() :
        explicitMessageClock(value) ? value : null;
      const clocks = new Set([uiLabels.clockAccessibilityLabel, uiLabels.clockLabel, inlineClock(uiLabels.dateAccessibilityLabel),
        inlineClock(uiLabels.dateLabel)].map(explicitMessageClock).filter(Boolean));
      const clock = day && clocks.size === 1 ? [...clocks][0] : undefined;
      return { messageUiId, threadUiId, coreUiIdMatches: false, isOutgoing: uiLabels.outgoingAttribute === 'true' ? true :
        uiLabels.outgoingAttribute === 'false' ? false : null, isRcs: null, inferredLocalDate: day,
        dateBasis: !resolved ? null : resolved.yearless ? 'Displayed date without a year, resolved on or before the observation time' :
          'Explicit calendar date displayed on the message',
        temporalPrecision: day ? 'day' : 'unknown', possibleInstantRange: null, yearIndependentlyVerified: false,
        ...(clock ? { observedLocalClock: clock } : {}), requestedWindowMembership: day ? 'observed-date' : 'unknown', uiLabels };
    });
    // Only conversations seen in the normal inbox are projected; originals keep the rest.
    if (!thread.normalInboxObserved) { excluded++; continue; }
    if (thread.historyCoverage !== 'partial-bounded-loaded-dom-and-history-scrolling') renderedOnly++;
    if (thread.captured === false || thread.batchComplete === false) uncaptured++;
    messages.push(...projected);
    const projectedThread: ObservedThread = { threadUiId, idKind: 'local', kind, incremental: true,
      ...(conversationName ? { conversationName } : {}),
      ...(kind === 'group' && detailsParticipantCount !== undefined ? { detailsParticipantCount } : {}),
      participants: participants.size === 0 ? null : [...participants].map(([index, participant]) => ({
        key: `participant:${index}`, ...participant
      })),
      ...(listActivityLabel !== null ? { listActivityLabel } : {}),
      ...(displayedActivityDay !== null ? { displayedActivityDay } : {}),
      ...(gaps.length ? { gaps } : {}) };
    threads.push(projectedThread);
    conversationGaps.push(...gaps.map(gap => `${threadUiId}: ${gap}`));
    if (kind === 'group') groupThreads.push({ threadUiId, groupName, ...(memberNames ? { memberNames } : {}) });
  }
  const gaps = ['Exact native timestamps are unverified; incomplete or ambiguous UI dates remain unknown.',
    'Snapshot-local IDs only; historical membership and source end are unverified.',
    'Normal inbox only; spam status of other senders is unknown, not inferred.'];
  const undated = messages.filter(message => observedActivityDay(message) === null).length;
  if (undated) gaps.push(`${undated} observations have no usable displayed calendar day.`);
  const unknownDirection = messages.filter(message => message.isOutgoing === null).length;
  if (unknownDirection) gaps.push(`${unknownDirection} observations have no usable outgoing attribute.`);
  if (stopped) gaps.push('The capture recorded an early stop; see its saved original.');
  if (excluded) gaps.push(`${excluded} conversations not observed in the normal inbox were excluded.`);
  if (renderedOnly) gaps.push(`${renderedOnly} conversations include only currently rendered or unknown history.`);
  if (uncaptured) gaps.push(`${uncaptured} conversations were not completely captured.`);
  gaps.push(...conversationGaps);
  let saveRecovery: Record<string, unknown> | undefined;
  if (input.saveRecovery !== undefined) {
    provenanceRecord(input.saveRecovery, ['state', 'outputDigest', 'retryIndex'], 'saveRecovery');
    requireValue(typeof input.saveRecovery.state === 'string' &&
      ['prepared', 'sent', 'confirmed', 'durable'].includes(input.saveRecovery.state),
      'Invalid save recovery state.');
    requireValue(input.saveRecovery.outputDigest === undefined || input.saveRecovery.outputDigest === null ||
      typeof input.saveRecovery.outputDigest === 'string' && /^[a-f0-9]{64}$/.test(input.saveRecovery.outputDigest),
    'Invalid save recovery digest.');
    if (input.saveRecovery.retryIndex !== undefined) {
      requireValue(Number.isSafeInteger(input.saveRecovery.retryIndex), 'Invalid save recovery retryIndex.');
      count(input.saveRecovery.retryIndex, 'save recovery retryIndex');
    }
    saveRecovery = { state: input.saveRecovery.state,
      ...(input.saveRecovery.outputDigest !== undefined ? { outputDigest: input.saveRecovery.outputDigest } : {}),
      ...(input.saveRecovery.retryIndex !== undefined ? { retryIndex: input.saveRecovery.retryIndex } : {}) };
  }
  let supplementalInboxIndex: { capturedIds: string[]; capturedCount: number } | undefined;
  if (input.supplementalInboxIndex !== undefined) {
    provenanceRecord(input.supplementalInboxIndex, ['capturedIds', 'capturedCount'], 'supplemental inbox index');
    const capturedIds = array(input.supplementalInboxIndex.capturedIds, 'captured IDs')
      .map(value => opaque(value, 'captured ID'));
    requireValue(capturedIds.length <= 200 && capturedIds.every(id => /^[A-Za-z0-9._:=+/-]+$/.test(id)) &&
      new Set(capturedIds).size === capturedIds.length, 'Invalid supplemental captured IDs.');
    requireValue(Number.isSafeInteger(input.supplementalInboxIndex.capturedCount), 'Invalid supplemental capturedCount.');
    const capturedCount = count(input.supplementalInboxIndex.capturedCount, 'capturedCount');
    requireValue(capturedCount >= capturedIds.length, 'Supplemental captured count cannot omit listed IDs.');
    supplementalInboxIndex = { capturedIds, capturedCount };
  }
  const period: ResolvedPeriod = { preset: 'custom', timeZone, start: asOf, end: asOf, asOf, bounds: '[start,end)', currentDayPartial: false };
  return { period, retrievedAt, messages, gaps, groupThreads, threads,
    coverage: { start: null, end: null, completeness: 'partial', basis: 'Incremental Google Messages UI metadata; no requested window or exact timestamps' },
    namespace: INCREMENTAL_KIND, captureScope: JSON.stringify(messageCaptureScopeParts(runId, asOf, sourceRoute, selectedScope)), batchIndex,
    sourceProvenance: [{ runId, asOf, batchIndex, sourceRoute, selectedScope, rawThreads: conversations.length,
      rawObservations: records, ...(saveRecovery ? { saveRecovery } : {}),
      ...(supplementalInboxIndex ? { supplementalInboxIndex } : {}) }] };
}

function windowMembership(row: Observation, period: { start: string; end: string }): Observation['requestedWindowMembership'] {
  if (row.uiLabels && row.requestedWindowMembership === 'observed-date') return 'observed-date';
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

function readObservations(file: string, dataClass: string): Observations & { originalBytes: Buffer; inputDigest: string } {
  const { value, ...input } = readPrivateJSON(file, dataClass);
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
function mergeObservationBatches(inputs: SavedObservations[], budget?: ObservationRunBudget): MergedObservations {
  requireValue(inputs.length >= 1, 'Choose at least one saved observation batch.', 'observation_budget_exceeded');
  if (inputs.length > MAX_BATCHES) {
    requireValue(inputs.length <= MAX_EXPLICIT_BATCHES,
      `Explicit run budgets support at most ${MAX_EXPLICIT_BATCHES} saved batches.`, 'observation_budget_exceeded');
    requireValue(budget !== undefined, 'More than 50 saved observation batches require an explicit run budget.',
      'observation_budget_exceeded');
  }
  const seenDigests = new Map<string, SavedObservations>();
  for (const batch of inputs) {
    const previous = seenDigests.get(batch.inputDigest);
    requireValue(!previous || previous.namespace === INCREMENTAL_KIND && batch.namespace === INCREMENTAL_KIND &&
      previous.captureScope === batch.captureScope && previous.batchIndex === batch.batchIndex,
    'Duplicate saved observation batch is only valid as an exact retry in the same incremental run.');
    seenDigests.set(batch.inputDigest, previous ?? batch);
  }
  if (budget !== undefined) validateObservationRunBudget(inputs, budget);
  const namespaces = [...new Set(inputs.map(batch => batch.namespace))]
    .sort((a, b) => Number(a === INCREMENTAL_KIND) - Number(b === INCREMENTAL_KIND));
  requireValue(namespaces.filter(namespace => namespace !== INCREMENTAL_KIND).length <= 1 &&
    new Set(inputs.map(batch => batch.period.timeZone)).size === 1, ACCOUNT_MISMATCH);
  const merged = namespaces.length === 1 ? mergeNamespaceBatches(inputs) :
    combineSourceGroups(namespaces.map(namespace => inputs.filter(batch => batch.namespace === namespace)));
  return budget === undefined ? merged : { ...merged, runBudget: { ...budget } };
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
    messages: parts.flatMap((part, index) =>
      part.messages.map(row => ({ ...row, threadUiId: relabel(row.threadUiId, index) }))),
    gaps, ...(groupThreads.length || parts.some(part => part.groupThreads) ? { groupThreads } : {}),
    threads: parts.flatMap((part, index) => (part.threads ?? []).map(thread => ({ ...thread, threadUiId: relabel(thread.threadUiId, index) }))),
    sourceProvenance: parts.flatMap(part => part.sourceProvenance ?? []),
    inputDigest: hash(JSON.stringify(batches.map(batch => batch.inputDigest))), batches, sourceGroups };
}

// Combines saved batches of one Google Messages source in retrieval order. Provider conversation IDs are stable, so their
// repeated messages deduplicate; snapshot-local IDs match only within one capture scope (runId + fixed asOf for incremental
// batches, otherwise a single batch) and are never claimed stable across unrelated snapshots. Conflicting observations
// keep the earliest message data; equivalent copies can supply eligibility from their own capture window.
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
  const groups = new Map<string, GroupThreadMetadata>(), blockedTitles = new Set<string>();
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
      if (thread.detailsParticipantCount !== undefined) {
        existing.detailsParticipantCount = existing.detailsParticipantCount === undefined ||
          existing.detailsParticipantCount === thread.detailsParticipantCount ? thread.detailsParticipantCount : null;
      }
      const signature = (p: NonNullable<ObservedThread['participants']>[number]) => JSON.stringify({
        phones: p.phones.map(phone => normalized('phone', phone) ?? phone).sort(),
        isSelf: thread.kind === 'group' ? p.isSelf ?? null : p.isSelf, selfRoleEvidence: p.selfRoleEvidence
      });
      const signatures = (rows: ObservedThread['participants']) => rows?.map(signature).sort();
      if (existing.participants === null && thread.participants !== null && !conflicted.has(id)) {
        existing.participants = thread.participants;
      } else if (thread.participants !== null &&
        !isDeepStrictEqual(signatures(existing.participants), signatures(thread.participants))) {
        // Different captured participants make the conversation's identity evidence ambiguous, so it stays unlinked.
        existing.participants = null; existing.participantsConflicted = true; conflicted.add(id); conflicting++;
      } else if (existing.participants && thread.participants) {
        const incoming = thread.participants;
        existing.participants = existing.participants.map(participant => {
          const candidates = incoming.filter(row => signature(row) === signature(participant));
          const slot = candidates.find(row => row.key === participant.key);
          const names = (slot ? [slot] : candidates).map(row => row.displayName);
          const name = participant.displayName ?? names.find(value => typeof value === 'string');
          const conflict = participant.displayName === null ||
            names.some(value => value === null || value !== undefined && comparableName(value) !== comparableName(name));
          return { ...participant, displayName: conflict ? null : name };
        });
      }
      if (thread.listActivityLabel !== undefined && existing.listActivityLabel !== thread.listActivityLabel) {
        existing.listActivityLabel = thread.listActivityLabel;
      }
      if (thread.displayedActivityDay && thread.displayedActivityDay > (existing.displayedActivityDay ?? '')) {
        existing.displayedActivityDay = thread.displayedActivityDay;
      }
      if (thread.conversationName && existing.conversationName !== null) {
        existing.conversationName = existing.conversationName && comparableName(existing.conversationName) !== comparableName(thread.conversationName)
          ? null : thread.conversationName;
      }
      if (thread.gaps?.length) existing.gaps = [...new Set([...(existing.gaps ?? []), ...thread.gaps])];
    }
    let added = 0, overlapping = 0, conflicts = 0;
    for (const row of batch.messages) {
      // Membership is evidence from the original batch, not the merged reporting span.
      const merged = { ...row, threadUiId: ids.get(row.threadUiId) };
      const key = JSON.stringify([merged.threadUiId, row.messageUiId]), existing = messages.get(key);
      if (!existing) { messages.set(key, merged); added++; continue; }
      overlapping++;
      // Capture time and window membership can differ without the message data changing.
      const comparable = (value: Observation) => ({ ...value, requestedWindowMembership: null as string | null,
        possibleInstantRange: value.possibleInstantRange && {
          startInclusive: Date.parse(value.possibleInstantRange.startInclusive),
          endExclusive: Date.parse(value.possibleInstantRange.endExclusive)
        },
        uiLabels: value.uiLabels ? { ...value.uiLabels, observedAt: null as string | null } : undefined });
      if (!isDeepStrictEqual(comparable(existing), comparable(merged))) {
        conflicts++;
      } else if (existing.requestedWindowMembership !== 'inferred-inside' &&
        merged.requestedWindowMembership === 'inferred-inside') {
        messages.set(key, merged);
      }
    }
    for (const group of batch.groupThreads ?? []) {
      const id = ids.get(group.threadUiId), existing = groups.get(id);
      if (!existing) groups.set(id, { ...group, threadUiId: id });
      else if (!isDeepStrictEqual(existing, { ...group, threadUiId: id })) {
        conflicts++;
        if (group.memberNames?.length || group.groupName !== existing.groupName) blockedTitles.add(id);
      }
    }
    conflicting += conflicts;
    return { file: single ? 'messages.original.json' : `messages-${index + 1}.original.json`, inputDigest: batch.inputDigest,
      retrievedAt: batch.retrievedAt ?? null, period: batch.period, records: batch.messages.length, added, overlapping,
      conflicting: conflicts,
      ...(batch.sourceProvenance?.[0] ? { rawThreads: batch.sourceProvenance[0].rawThreads,
        rawObservations: batch.sourceProvenance[0].rawObservations } : {}),
      ...(batch.originalBytes ? { originalBytes: batch.originalBytes } : {}) };
  });
  for (const id of blockedTitles) groups.get(id).titleInferenceBlocked = true;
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
    ...(order.some(batch => batch.sourceProvenance) ? { sourceProvenance: order.flatMap(batch =>
      (batch.sourceProvenance ?? []).map(source => ({ ...source, inputDigest: batch.inputDigest }))) } : {}),
    inputDigest: single ? order[0].inputDigest : hash(JSON.stringify(order.map(batch => batch.inputDigest))), batches };
}

function validateObservationRunBudget(inputs: SavedObservations[], budget: ObservationRunBudget) {
  const count = (value: unknown, label: string) => {
    requireValue(Number.isSafeInteger(value) && (value as number) >= 1, `${label} must be a positive finite integer.`);
    return value as number;
  };
  const batches = count(budget.batches, 'Run batch budget');
  const threads = count(budget.threads, 'Run thread budget');
  const observations = count(budget.observations, 'Run observation budget');
  requireValue(batches <= MAX_EXPLICIT_BATCHES && threads <= batches * BATCH_CONVERSATIONS &&
    observations <= batches * BATCH_RECORDS, 'Explicit run budgets exceed the bounded per-batch limits.', 'observation_budget_exceeded');
  requireValue(inputs.length <= batches,
    `Saved batch count ${inputs.length} exceeds the explicitly approved run budget ${batches}.`, 'observation_budget_exceeded');
  requireValue(inputs.every(batch => batch.namespace === INCREMENTAL_KIND && batch.captureScope === inputs[0].captureScope),
    'Explicit run budgets require one incremental capture with a consistent route and selected scope.');
  const provenance = inputs.flatMap(batch => batch.sourceProvenance ?? []);
  requireValue(provenance.length === inputs.length && provenance.every(row => row.selectedScope !== null &&
    row.sourceRoute === provenance[0].sourceRoute && row.selectedScope === provenance[0].selectedScope),
  'Explicit run budgets require the observed route and selected scope to match across every batch.');
  const rawThreads = provenance.reduce((sum, row) => sum + row.rawThreads, 0);
  const rawObservations = provenance.reduce((sum, row) => sum + row.rawObservations, 0);
  requireValue(rawThreads <= threads,
    `Saved thread count ${rawThreads} exceeds the explicitly approved run budget ${threads}.`, 'observation_budget_exceeded');
  requireValue(rawObservations <= observations,
    `Saved observation count ${rawObservations} exceeds the explicitly approved run budget ${observations}.`,
    'observation_budget_exceeded');
}

function readObservationBatches(files: string[], dataClass: string, budget?: ObservationRunBudget) {
  requireValue(files.length >= 1 && (files.length <= MAX_BATCHES ||
    budget !== undefined && files.length <= MAX_EXPLICIT_BATCHES),
  budget === undefined ? `Choose between one and ${MAX_BATCHES} saved observation batches.` :
    `Explicit run budgets support at most ${MAX_EXPLICIT_BATCHES} saved observation batches.`, 'observation_budget_exceeded');
  return mergeObservationBatches(files.map(file => readObservations(file, dataClass)), budget);
}

function validateNativeMuseEvidence(value: unknown, dataClass: string): MuseRecency {
  const bounded = (entry: unknown, label: string, max: number) => {
    const result = text(entry, label);
    requireValue(result.length <= max && !/[\u0000-\u001f\u007f]/.test(result),
      `${label} must be at most ${max} plain characters.`);
    return result;
  };
  const count = (entry: unknown, label: string) => {
    requireValue(Number.isSafeInteger(entry) && (entry as number) >= 0, `${label} must be a nonnegative integer.`);
    return entry as number;
  };
  provenanceRecord(value, ['schemaVersion', 'dataClass', 'kind', 'source', 'localCapturedAt', 'sourceReply'],
    'native Muse evidence');
  const sourceValue = text(value.source, 'Muse source');
  requireValue(value.schemaVersion === 2 && value.dataClass === dataClass &&
    value.kind === 'muse-selected-sourceReply-evidence' && ['messenger', 'instagram'].includes(sourceValue),
  'Invalid versioned native Muse evidence.');
  const source = sourceValue as MuseNativeEvidence['source'];
  const localCapturedAt = text(value.localCapturedAt, 'local capture time');
  const retrievedAt = instant(localCapturedAt, 'local capture time');
  const reply = value.sourceReply;
  provenanceRecord(reply, ['operation', 'account', 'selfIds', 'requestedWindow', 'sourceSnapshotAt', 'sourceObservedAt',
    'cursor', 'moreBefore', 'readCount', 'remainingReferences', 'chats'], 'Muse sourceReply');
  const operation = text(reply.operation, 'Muse operation');
  provenanceRecord(reply.account, ['id', 'evidence'], 'Muse account evidence');
  const accountId = reply.account.id === null ? null : bounded(reply.account.id, 'Muse account ID', 200);
  const evidence = (entry: unknown, label: string) => {
    if (entry === null) return null;
    if (typeof entry === 'string') return bounded(entry, label, 200);
    provenanceRecord(entry, ['source'], label);
    return { source: bounded(entry.source, `${label} source`, 200) };
  };
  const accountEvidence = evidence(reply.account.evidence, 'Muse account evidence');
  const selfIds = reply.selfIds === null ? null : array(reply.selfIds, 'Muse self IDs')
    .map(id => bounded(id, 'Muse self ID', 200));
  requireValue(selfIds === null || new Set(selfIds).size === selfIds.length, 'Duplicate Muse self ID.');
  provenanceRecord(reply.requestedWindow, ['startInclusive', 'endExclusive', 'timeZone'],
    'Muse requested window');
  const startInclusive = text(reply.requestedWindow.startInclusive, 'Muse requested window start');
  const endExclusive = text(reply.requestedWindow.endExclusive, 'Muse requested window end');
  instant(startInclusive, 'Muse requested window start');
  instant(endExclusive, 'Muse requested window end');
  requireValue(Date.parse(startInclusive) < Date.parse(endExclusive), 'Muse requested window must be a non-empty half-open range.');
  const timeZone = reply.requestedWindow.timeZone === null ? null : text(reply.requestedWindow.timeZone, 'Muse requested time zone');
  requireValue(timeZone === null || isTimeZone(timeZone), 'Muse requested time zone must be an IANA time zone.');
  const sourceSnapshotAt = reply.sourceSnapshotAt === null ? null : text(reply.sourceSnapshotAt, 'Muse source snapshot time');
  const sourceObservedAt = reply.sourceObservedAt === null ? null : text(reply.sourceObservedAt, 'Muse source observation time');
  if (sourceSnapshotAt !== null) instant(sourceSnapshotAt, 'Muse source snapshot time');
  if (sourceObservedAt !== null) instant(sourceObservedAt, 'Muse source observation time');
  const cursor = reply.cursor === null ? null : bounded(reply.cursor, 'Muse cursor', 1000);
  requireValue(reply.moreBefore === null || typeof reply.moreBefore === 'boolean', 'Muse moreBefore must be boolean or unknown.');
  const moreBefore = reply.moreBefore as boolean | null;
  const readCount = reply.readCount === null ? null : count(reply.readCount, 'Muse read count');
  const remainingReferences = array(reply.remainingReferences, 'Muse remaining references').map(reference => {
    provenanceRecord(reference, ['nativeChatId'], 'Muse remaining reference');
    const nativeChatId = bounded(reference.nativeChatId, 'Muse remaining native chat ID', 200);
    requireValue(/^[A-Za-z0-9._:=+/-]+$/.test(nativeChatId), 'Invalid Muse remaining native chat ID.');
    return { nativeChatId };
  });
  requireValue(remainingReferences.length <= 200, 'Muse remaining references exceed their bounded source budget.');
  const chats = array(reply.chats, 'Muse selected chats');
  requireValue(chats.length <= 100, 'Muse snapshot exceeds its approved source budget.');
  const nativeIds = new Set<string>(), reportedIds = new Set<string>();
  const projections = chats.map(chat => {
    provenanceRecord(chat,
      ['nativeChatId', 'reportedChatId', 'chatType', 'groupName', 'participants', 'ownerSentAt', 'lastActivityAt'],
      'Muse selected chat');
    const chatTypeValue = bounded(chat.chatType, 'Muse chat type', 32);
    requireValue(['group', 'direct', 'private', 'one-to-one', 'one_to_one', 'unknown'].includes(chatTypeValue),
      'Invalid native Muse chat type.');
    const nativeChatId = chat.nativeChatId === null ? null : bounded(chat.nativeChatId, 'native Muse chat ID', 200);
    const reportedChatId = chat.reportedChatId === null ? null : bounded(chat.reportedChatId, 'reported Muse chat ID', 200);
    if (nativeChatId !== null) {
      requireValue(!nativeIds.has(nativeChatId), 'Duplicate native Muse chat ID.'); nativeIds.add(nativeChatId);
    }
    if (reportedChatId !== null) {
      requireValue(!reportedIds.has(reportedChatId), 'Duplicate reported Muse chat ID.'); reportedIds.add(reportedChatId);
    }
    const groupName = chat.groupName === undefined ? undefined : chat.groupName === null ? null :
      bounded(chat.groupName, 'Muse group name', 200);
    if (groupName !== undefined && groupName !== null) {
      requireValue(chat.chatType === 'group', 'Group names are supported only for group chats.');
      validateGroupName(groupName);
    }
    const participants = array(chat.participants, 'native Muse participants');
    requireValue(participants.length <= 100, 'Muse participant evidence exceeds its bounded source budget.');
    const nativeParticipants = participants.map(participant => {
      provenanceRecord(participant,
        ['nativeParticipantId', 'name', 'isSelf', 'selfRoleEvidence'], 'native Muse participant');
      const nativeParticipantId = participant.nativeParticipantId === null ? null :
        bounded(participant.nativeParticipantId, 'native Muse participant ID', 200);
      const name = participant.name === null ? null : bounded(participant.name, 'native Muse participant name', 200);
      const isSelf = nullableSelfRole(participant.isSelf, 'Native Muse participant role must be true, false or unknown.');
      const roleEvidence = evidence(participant.selfRoleEvidence, 'native Muse participant role evidence');
      requireValue(isSelf === null || roleEvidence !== null,
        'Known native Muse participant role needs its captured evidence.');
      return { nativeParticipantId, name, isSelf, selfRoleEvidence: roleEvidence };
    });
    const ownerSentAt = chat.ownerSentAt === null ? null : text(chat.ownerSentAt, 'Muse owner-sent time');
    const lastActivityAt = chat.lastActivityAt === null ? null : text(chat.lastActivityAt, 'Muse last-activity time');
    if (ownerSentAt !== null) instant(ownerSentAt, 'Muse owner-sent time');
    if (lastActivityAt !== null) instant(lastActivityAt, 'Muse last-activity time');
    const chatType = chatTypeValue as MuseRecency['records'][number]['chatType'];
    return { record: { chatType, reportedChatId, ...(groupName !== undefined ? { groupName: repairMetaName(groupName) } : {}),
        participants: [] as MuseRecency['records'][number]['participants'],
        reportedLatestSentAt: ownerSentAt, nativeEvidenceVerified: false as const },
      evidence: { nativeChatId, reportedChatId, chatType, ...(groupName !== undefined ? { groupName } : {}),
        participants: nativeParticipants, ownerSentAt, lastActivityAt } };
  });
  const records = projections.map(projection => projection.record);
  const nativeChats = projections.map(projection => projection.evidence);
  const sourceReply = {
    operation, account: { id: accountId, evidence: accountEvidence },
    selfIds, requestedWindow: { startInclusive, endExclusive, timeZone },
    sourceSnapshotAt, sourceObservedAt, cursor, moreBefore, readCount, remainingReferences, chats: nativeChats
  };
  return { source, retrievedAt, selfIds: selfIds ?? undefined, coverage: 'partial',
    gaps: ['Native source history and enumeration remain unverified.'], records,
    nativeEvidence: { schemaVersion: 2, dataClass, kind: 'muse-selected-sourceReply-evidence', source, localCapturedAt, sourceReply } };
}

export const museSources = ['messenger', 'instagram', 'text-messages'] as const;
const museInstant = (value: unknown, label: string) => instant(value, label, requireValue, { microseconds: true });

export function compareMuseInstants(a: string, b: string): number {
  const micros = (value: string) => Number(/\.\d{3}(\d{1,3})(?=Z|[+-])/.exec(value)?.[1].padEnd(3, '0') ?? 0);
  return Date.parse(a) - Date.parse(b) || micros(a) - micros(b);
}

export function museContactAt(record: Pick<MuseRecency['records'][number], 'lastActivityAt' | 'reportedLatestSentAt'>) {
  return record.lastActivityAt ?? record.reportedLatestSentAt;
}

// Daily text exports use numeric thread IDs; older text reports can carry capture-local labels.
export function stableMuseTextChatId(id: string | null | undefined): string | null {
  return id && /^\d+$/.test(id) ? id : null;
}

function requireUniqueMuseKeys(bytes: Buffer) {
  const objects: Set<string>[] = [];
  // The JSON has already parsed. Scan complete string tokens so quoted braces and colons cannot affect the object stack.
  for (const [token, key] of decodeUTF8(bytes, 'Muse WhatsApp report').matchAll(/("(?:[^"\\]|\\.)*")\s*:|"(?:[^"\\]|\\.)*"|[{}]/gs)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (key) {
      const keys = objects.at(-1), decoded = JSON.parse(key) as string;
      requireValue(keys && !keys.has(decoded), 'Muse WhatsApp metadata contains a duplicate field.');
      keys.add(decoded);
    }
  }
}

// WhatsApp reports need their original bytes so duplicate keys cannot hide behind JSON.parse.
function parseMuseRecency(value: unknown, dataClass: string, originalBytes?: Buffer): MuseRecency {
  if (value && typeof value === 'object' && !Array.isArray(value) &&
    (value as Record<string, unknown>).kind === 'muse-selected-sourceReply-evidence') {
    return validateNativeMuseEvidence(value, dataClass);
  }
  object(value, ['schemaVersion', 'dataClass', 'kind', 'source', 'retrievedAt', 'requestedPeriod', 'records', 'coverage', 'gaps', 'request', 'selfIds'], 'Muse recency');
  const source = [...museSources, 'whatsapp' as const].find(source => source === value.source);
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass &&
    value.kind === 'muse-reported-chat-recency' && source &&
    value.coverage === 'partial', 'Invalid bounded Muse recency snapshot.');
  const texts = source === 'text-messages';
  const whatsapp = source === 'whatsapp', phoneReport = texts || whatsapp;
  if (whatsapp) {
    requireValue(!!originalBytes, 'Muse WhatsApp metadata needs its original bytes.');
    requireUniqueMuseKeys(originalBytes);
  }
  const requestedPeriod = text(value.requestedPeriod, 'requested period');
  if (value.request !== undefined) {
    requireValue(!whatsapp, 'Muse WhatsApp metadata contains an unsupported request field.');
    text(value.request, 'retrieval request');
  }
  const retrievedAt = museInstant(value.retrievedAt, 'retrievedAt'), rows = array(value.records, 'chat recency records');
  const retrievedDay = text(value.retrievedAt, 'retrievedAt').slice(0, 10);
  requireValue(rows.length <= (texts ? 1000 : 100), 'Muse snapshot exceeds its approved source budget.');
  const selfIds = value.selfIds === undefined ? undefined : array(value.selfIds, 'self IDs');
  selfIds?.forEach(id => text(id, 'self ID'));
  const self = new Set(selfIds);
  const ids = new Set<string>();
  const records: MuseRecency['records'] = [];
  let droppedDirectGroupNames = 0;
  const activityTime = (value: unknown, label: string): string | null => {
    if (value === null) return null;
    if (phoneReport && typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)) {
      requireValue(Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value,
        'Reported latest date must be a real calendar day.');
      requireValue(value <= retrievedDay, 'Reported latest date is after Muse retrieval.');
      return value;
    }
    const at = museInstant(value, label);
    if (phoneReport || label === 'reported last activity timestamp')
      requireValue(compareMuseInstants(at, retrievedAt) <= 0, 'Reported latest timestamp is after retrieval.');
    return text(value, label);
  };
  for (const row of rows) {
    object(row, ['chatType', 'reportedChatId', 'groupName', 'participants', 'reportedLatestSentAt', 'lastActivityAt', 'nativeEvidenceVerified',
      ...(phoneReport ? ['chatName'] : [])], 'chat recency record');
    requireValue(['group', 'direct', 'private', 'one-to-one', 'one_to_one', ...(phoneReport ? [] : ['unknown'])].includes(row.chatType) &&
      (texts ? typeof row.nativeEvidenceVerified === 'boolean' : row.nativeEvidenceVerified === false),
      'Muse results must preserve their unverified native evidence.');
    const chatName = phoneReport && row.chatName !== undefined ? bounded(row.chatName, 'chat name', 200, true) : undefined;
    const directNull = row.groupName === null && row.chatType !== 'group' && row.chatType !== 'unknown';
    if (directNull) droppedDirectGroupNames++;
    if (row.groupName !== undefined && !directNull && !(phoneReport && row.groupName === null)) {
      requireValue(row.chatType === 'group', 'Group names are supported only for group chats.');
      validateGroupName(row.groupName);
    }
    if (phoneReport && row.chatType === 'group' && chatName) {
      validateGroupName(chatName);
      requireValue(!row.groupName || row.groupName.trim() === chatName.trim(), 'Muse group names disagree.');
    }
    if (row.reportedChatId !== null) {
      text(row.reportedChatId, 'reported chat ID');
      requireValue(!ids.has(row.reportedChatId), 'Duplicate reported chat ID.'); ids.add(row.reportedChatId);
    }
    const { groupName: rawGroupName, ...saved } = row;
    const latest = activityTime(saved.reportedLatestSentAt, 'reported latest sent timestamp');
    const lastActivityAt = saved.lastActivityAt === undefined ? undefined : activityTime(saved.lastActivityAt, 'reported last activity timestamp');
    const members = array(row.participants, 'reported participants');
    requireValue(!phoneReport || members.length <= 100, 'Muse phone chat exceeds its participant budget.');
    const participants = members.map(participant => {
      object(participant, ['name', 'id', ...(phoneReport ? ['phone'] : ['username', 'handle'])], 'reported participant');
      const name = phoneReport ? bounded(participant.name ?? null, 'participant name', 200, true) : participant.name;
      const id = phoneReport ? participant.id ?? null : participant.id;
      if (!phoneReport && name !== null) text(name, 'participant name');
      if (id !== null) text(id, 'participant ID');
      const explicitPhone = phoneReport && participant.phone !== undefined ? bounded(participant.phone, 'participant phone', 40, true) : undefined;
      const idPhone = phoneReport && id !== null && /^\+[1-9]\d{6,14}$/.test(id) ? capturedPhoneKey(id) : null;
      const phoneKey = explicitPhone ? capturedPhoneKey(explicitPhone) : null;
      requireValue(!explicitPhone || phoneKey !== null, 'Invalid Muse participant phone.');
      requireValue(!phoneKey || !idPhone || phoneKey === idPhone, 'Muse participant phones disagree.');
      const phone = explicitPhone ?? idPhone;
      const username = participant.username === undefined ? undefined : bounded(participant.username, 'participant username', 128);
      const handle = participant.handle === undefined ? undefined : bounded(participant.handle, 'participant handle', 128);
      requireValue(phoneReport || name !== null || id !== null, 'Participant evidence is missing.');
      return { name: repairMetaName(name), id, ...(phone && { phone }), ...(username && { username }), ...(handle && { handle }) };
    });
    if (whatsapp && row.chatType !== 'group') {
      requireValue(participants.filter(({ id, name, phone }) => !self.has(id) && (name || phone || id)).length <= 1,
        'A Muse WhatsApp direct chat cannot report more than one peer.');
    }
    const groupName = directNull ? undefined : phoneReport && row.chatType === 'group' ? rawGroupName ?? chatName : rawGroupName;
    records.push({ ...saved, ...(chatName !== undefined && { chatName: repairMetaName(chatName) }),
      ...(groupName !== undefined && { groupName: repairMetaName(groupName) }), reportedLatestSentAt: latest,
      ...(lastActivityAt !== undefined && { lastActivityAt }), participants,
      nativeEvidenceVerified: false });
  }
  const gaps = array(value.gaps, 'Muse gaps');
  requireValue(gaps.length > 0, 'Partial Muse snapshots need explicit gaps.');
  requireValue(!phoneReport || gaps.length <= 1000, 'Muse phone snapshot exceeds its coverage note budget.');
  gaps.forEach(gap => text(gap, 'Muse gap'));
  return { source, retrievedAt, requestedPeriod, droppedDirectGroupNames,
    retrievedDay, ...(selfIds ? { selfIds } : {}), records, gaps };
}

function readMuseRecency(file: string, dataClass: string): MuseRecency & { originalBytes: Buffer; inputDigest: string } {
  const { value, ...input } = readPrivateJSON(file, dataClass);
  return { ...parseMuseRecency(value, dataClass, input.originalBytes), ...input };
}

export function readMuseRecencyFiles(files: readonly string[], dataClass: string) {
  const unique = new Map<string, ReturnType<typeof readMuseRecency>>();
  for (const file of files) {
    const report = readMuseRecency(file, dataClass);
    if (!unique.has(report.inputDigest)) unique.set(report.inputDigest, report);
  }
  return [...unique.values()];
}

// Keep the winning date on its original report. Roster dates follow the slots actually seen in each save.
export function deduplicateMuseChats<T extends MuseRecency>(sources: readonly T[]): T[] {
  type Record = MuseRecency['records'][number];
  const captures = new Map<MuseRecency, string>();
  const slot = (source: MuseRecency, snapshotChatIndex: number, participantIndex: number): MuseReviewSlot => {
    // Scope slots to the reported rows, not file metadata such as gaps, so an identical roster keeps its decisions.
    let captureDigest = captures.get(source);
    if (!captureDigest) {
      captureDigest = hashJSON([source.source, source.retrievedAt, source.selfIds ?? [], source.records]);
      captures.set(source, captureDigest);
    }
    return { captureDigest, snapshotChatIndex, participantIndex };
  };
  const seen = new Map<string, { source: MuseRecency; record: Record; index: number }[]>();
  const projected = sources.map(source => {
    const records = source.records.map((row, index) => {
      const record = { ...row };
      if (source.nativeEvidence) return record;
      const texts = source.source === 'text-messages';
      const id = texts ? stableMuseTextChatId(row.reportedChatId) : row.reportedChatId;
      const captureLocal = !id || id.startsWith('local-');
      if (!texts && (captureLocal || row.lastActivityAt !== undefined && row.participants.some(p => p.id === null)))
        record.museReviewSlots = row.participants.map((p, position) => captureLocal || p.id === null ? slot(source, index, position) : null);
      if (id && !id.startsWith('local-')) {
        const key = JSON.stringify([source.source, id]), rows = seen.get(key) ?? [];
        rows.push({ source, record, index });
        seen.set(key, rows);
      }
      return record;
    });
    return { ...source, records };
  });
  const losers = new Set<Record>();
  function reconcile(rows: { source: MuseRecency; record: Record; index: number }[]) {
    if (rows.length === 1) return;
    const date = newestMuseTextDate(rows.map(({ record }) => museContactAt(record)));
    const candidates = rows.filter(({ record }) => {
      const at = museContactAt(record);
      return at === date || !!at && !!date && at.length > 10 && date.length > 10 && compareMuseInstants(at, date) === 0;
    });
    const winner = candidates.reduce((a, b) => compareMuseInstants(b.source.retrievedAt, a.source.retrievedAt) > 0 ? b : a);
    for (const row of rows) if (row !== winner) losers.add(row.record);
    const { record } = winner;
    const retainHandles = () => {
      if (winner.source.source === 'messenger' || winner.source.source === 'instagram')
        record.participants = retainSocialHandles(record.participants, ...rows.filter(row => row !== winner).map(row => row.record.participants));
    };
    if (record.chatType !== 'group') { retainHandles(); return; }
    record.participants = [...record.participants];
    const ordered = [winner, ...rows.filter(row => row !== winner)
      .sort((a, b) => compareMuseInstants(b.source.retrievedAt, a.source.retrievedAt))];
    // A name stands in for an ID-less member only when it is unique in both rosters; repeated names stay separate slots.
    const nameKey = (member: Record['participants'][number]) =>
      !member.phone && member.id === null && member.name?.trim() ? `name:${member.name.trim().toLowerCase()}` : null;
    const uniqueNames = (participants: Record['participants'], repeated = false) => {
      const counts = new Map<string, number>();
      for (const member of participants) {
        const key = nameKey(member);
        if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return new Set([...counts].flatMap(([key, count]) => (count > 1) === repeated ? [key] : []));
    };
    const slots = new Map<string, number>();
    const self = new Set(winner.source.selfIds);
    const winnerRepeated = uniqueNames(record.participants, true);
    const identity = (member: Record['participants'][number], names: Set<string>) => {
      const key = member.phone ?? member.id ?? nameKey(member);
      return key && (!key.startsWith('name:') || names.has(key) && !winnerRepeated.has(key)) ? key : null;
    };
    const winnerNames = uniqueNames(record.participants);
    record.participants.forEach((member, position) => {
      const key = identity(member, winnerNames);
      if (key !== null) slots.set(key, position);
    });
    record.museGroupRosters = ordered.map(({ source, record: row, index }) => {
      record.groupName ??= row.groupName;
      const own = new Set(source.selfIds);
      const rowNames = uniqueNames(row.participants);
      const positions = row.participants.flatMap((member, position) => {
        const key = identity(member, rowNames);
        if (member.id !== null && (own.has(member.id) || self.has(member.id))) return [];
        if (row === record) return [position];
        const prior = key === null ? undefined : slots.get(key);
        if (prior !== undefined) {
          if (!record.participants[prior].name && member.name) record.participants[prior] = { ...record.participants[prior], name: member.name };
          return [prior];
        }
        const added = record.participants.push(member) - 1;
        if (key !== null) slots.set(key, added);
        if (source.source !== 'text-messages') {
          record.museReviewSlots ??= Array.from({ length: added }, (): MuseReviewSlot | null => null);
          record.museReviewSlots[added] = slot(source, index, position);
        }
        return [added];
      });
      return { at: museContactAt(row), retrievedAt: source.retrievedAt,
        ...(source.retrievedDay && { retrievedDay: source.retrievedDay }), positions };
    });
    retainHandles();
  }
  for (const bucket of seen.values()) {
    const kinds = new Map<string, typeof bucket>();
    for (const row of bucket) {
      const kind = row.record.chatType === 'group' || row.record.chatType === 'unknown' ? row.record.chatType : 'direct';
      const members = kinds.get(kind) ?? [];
      members.push(row);
      kinds.set(kind, members);
    }
    if (kinds.size > 1) for (const { record, source, index } of bucket) if (source.source !== 'text-messages')
      record.museReviewSlots = record.participants.map((_, position) => slot(source, index, position));
    for (const rows of kinds.values()) reconcile(rows);
  }
  return projected.map(source => ({ ...source, records: source.records.filter(row => !losers.has(row)) }) as T);
}

export function musePhoneRoster(group: boolean, phones: (string | null)[], title: string | null): string | null {
  const singleGroupPeer = group && phones.length === 1;
  return phones.length && (group ? !singleGroupPeer || title : phones.length === 1) &&
    phones.every(Boolean) && new Set(phones).size === phones.length ?
    JSON.stringify([group, [...phones].sort(), ...(singleGroupPeer ? [title] : [])]) : null;
}

export function museTextServiceParticipant(participant: { id: string | null; phone?: string }): boolean {
  return participant.id !== null && !participant.phone;
}

// Compare instants at the cutoff without converting their source-local calendar day.
export function museTextActivityDay(at: string | null, cutoff: { day?: string; instant: number }): string | null {
  if (!at) return null;
  const day = at.slice(0, 10);
  return (at.length === 10 ? !cutoff.day || day <= cutoff.day : Date.parse(at) <= cutoff.instant) ? day : null;
}

// Reduce precise dates first; mixing a day into the instant ordering would make it order-dependent.
export function newestMuseTextDate(dates: Iterable<string | null>): string | null {
  let day: string | null = null, at: string | null = null;
  for (const date of dates) {
    if (!date) continue;
    if (date.length === 10) {
      if (!day || date > day) day = date;
    } else {
      const difference = at ? compareMuseInstants(date, at) : 1;
      if (difference > 0 || difference === 0 && date > at) at = date;
    }
  }
  return at && (!day || at.slice(0, 10) >= day) ? at : day;
}

// A lineage is one source group plus the thread's snapshot scope: snapshot-local IDs from different captures are never
// matched by the merge, so their messages may repeat and are kept apart; provider IDs share one scope and deduplicate.
// Counts across lineages may overlap, so callers use the largest single-lineage count as a lower bound, never a sum.
function messageLineage(observations: Pick<Observations, 'sourceGroups' | 'threads'>): (threadUiId: string) => string {
  const suffixes = observations.sourceGroups?.map(group => group.threadSuffix) ?? [];
  const scopes = new Map((observations.threads ?? []).map(thread => [thread.threadUiId, thread.scope ?? '']));
  return threadUiId => JSON.stringify([suffixes.find(suffix => threadUiId.endsWith(suffix)) ?? '', scopes.get(threadUiId) ?? '']);
}

// Unique messages per key, kept apart by lineage; count(key) is the largest single lineage (a lower bound).
class LineageCounter {
  private readonly sets = new Map<string, Map<string, Set<string>>>();
  add(key: string, lineage: string, message: Pick<Observation, 'threadUiId' | 'messageUiId'>) {
    if (!this.sets.has(key)) this.sets.set(key, new Map());
    const byLineage = this.sets.get(key);
    if (!byLineage.has(lineage)) byLineage.set(lineage, new Set());
    byLineage.get(lineage).add(JSON.stringify([message.threadUiId, message.messageUiId]));
  }
  count(key: string): number { return Math.max(0, ...[...(this.sets.get(key)?.values() ?? [])].map(set => set.size)); }
  lineages(key: string): number { return this.sets.get(key)?.size ?? 0; }
  keys(): string[] { return [...this.sets.keys()]; }
}

export { LineageCounter, messageLineage, observedActivityDay, listActivityDay, threadActivityDays, validateObservations, validateIncrementalBatch, mergeObservationBatches, readObservationBatches, readMuseRecency };
export type { Observations, Observation, ObservationBatch, MuseRecency, ObservationRunBudget };
