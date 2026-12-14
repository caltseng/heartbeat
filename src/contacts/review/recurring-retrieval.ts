import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonical, errorCode, hash, hashJSON, manualOutputLocation, openLock, persistGuarded,
  publishImmutable, readPrivateJSON, readJSONValue, releaseLock, requireValue, object, array, text,
  SOURCES, runCLI } from '../core/lib.ts';
import { isTimeZone } from '../core/period.ts';
import { validateManualRun } from './manual-retrieval.ts';
import type { ManualRun, ManualSource } from './manual-retrieval.ts';
import { allowedFields } from './manual-retrieval.ts';

type SourceName = typeof SOURCES[number];
type SourceMode = 'interaction_delta' | 'directory_snapshot';
interface SourceScope {
  source: SourceName;
  account: string;
  connector: string;
  mode: SourceMode;
  fields: string[];
  lookbackMs: number;
  overlapMs: number;
  budgets: { actions: number; items: number; durationMs: number };
}
interface RecurringConfig {
  schemaVersion: 1;
  dataClass: 'private';
  enabled: boolean;
  ownerApproval: { approvedAt: string; expiresAt: string; scopeDigest: string };
  schedule: { cadence: 'weekly'; timeZone: string };
  outputRoot: string;
  sources: SourceScope[];
}
interface SourceState {
  scopeDigest: string;
  successfulWatermark: string | null;
  lastReceipt: string | null;
  providerCheckpoint: { kind: string; value: string } | null;
  seenProviderIds: Record<string, string>;
}
interface RecurringState {
  schemaVersion: 1 | 2;
  sources: Record<string, SourceState>;
  appliedRuns: Record<string, string>;
}
interface SourcePlan {
  bindingDigest: string;
  source: SourceName;
  capability: 'supported' | 'unsupported';
  mode: SourceMode;
  fields: string[];
  start: string | null;
  end: string | null;
  historyGap: boolean;
  checkpointKind: string | null;
  budgets: SourceScope['budgets'];
}
interface RecurringPlan {
  schemaVersion: 1;
  runId: string;
  plannedAt: string;
  authorizationDigest: string;
  planDigest: string;
  sources: SourcePlan[];
}
interface RecurringSourceResult extends ManualSource {
  mode: SourceMode;
  requestedStart: string | null;
  requestedEnd: string | null;
  actionCount: number;
  itemCount: number;
  durationMs: number;
  observedProviderIds: string[];
  overlapProviderIds: string[];
  checkpoint: { kind: string; value: string; traversalComplete: boolean } | null;
}
interface RecurringRun {
  schemaVersion: 1;
  dataClass: 'private';
  runId: string;
  plannedAt: string;
  finishedAt: string;
  authorizationDigest: string;
  planDigest: string;
  sources: RecurringSourceResult[];
}

const STATE_FILE = 'recurring-state.json';
const LOCK_FILE = 'recurring.lock';
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[4-9][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const codeError = (code: string) => Object.assign(new Error(code), { code });
const check: (condition: unknown, message: string, code?: string) => asserts condition =
  (condition, message, code = 'invalid_recurring_run') => requireValue(condition, message, code);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function isoInstant(value: unknown, label: string): string {
  check(typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value, `${label} must be a canonical UTC instant.`);
  return value;
}
function scopeDigest(config: Omit<RecurringConfig, 'ownerApproval'> | RecurringConfig): string {
  const { ownerApproval: _ownerApproval, ...scope } = config as RecurringConfig;
  return hashJSON(canonical(scope));
}
function keyFor(source: Pick<SourceScope, 'source' | 'account' | 'connector'>): string {
  return hash(`${source.source}\0${source.account}\0${source.connector}`);
}
function scopeFor(source: SourceScope): string {
  return hashJSON(canonical({ mode: source.mode, fields: source.fields }));
}
function supportsRecurringRoute(source: SourceScope): boolean {
  return source.source === 'email' && source.connector === 'gmail-metadata-v1' &&
    source.mode === 'interaction_delta';
}
function validateConfig(value: unknown, now: string, requireAuthorization = true): RecurringConfig {
  object(value, ['schemaVersion', 'dataClass', 'enabled', 'ownerApproval', 'schedule', 'outputRoot', 'sources'], 'config');
  const config = value as unknown as RecurringConfig;
  check(config.schemaVersion === 1 && config.dataClass === 'private', 'Recurring retrieval requires a version-1 private configuration.');
  check(config.enabled === true, 'Recurring authorization is not enabled.', 'recurring_authorization_missing');
  object(config.schedule, ['cadence', 'timeZone'], 'schedule');
  check(config.schedule.cadence === 'weekly' && isTimeZone(config.schedule.timeZone), 'Only a valid weekly IANA schedule is supported.');
  check(typeof config.outputRoot === 'string' && path.isAbsolute(config.outputRoot), 'outputRoot must be an absolute local path.');
  const sources = array(config.sources, 'sources') as SourceScope[];
  check(sources.length > 0, 'At least one explicitly selected source is required.');
  const namespaces = new Set<string>();
  for (const source of sources) {
    object(source, ['source', 'account', 'connector', 'mode', 'fields', 'lookbackMs', 'overlapMs', 'budgets'], 'source');
    check(SOURCES.includes(source.source) && text(source.account, 'source.account') &&
      /^[A-Za-z0-9._@:+-]{1,200}$/.test(source.account) && text(source.connector, 'source.connector'), 'Invalid source binding.');
    check(source.mode === (source.source === 'google-contacts' ? 'directory_snapshot' : 'interaction_delta'),
      'Directory snapshots and interaction deltas must use separate source modes.');
    const namespace = keyFor(source);
    check(!namespaces.has(namespace), 'A source/account/connector may appear only once.');
    namespaces.add(namespace);
    check(Array.isArray(source.fields) && source.fields.length > 0 &&
      source.fields.every(field => allowedFields.includes(field)) &&
      new Set(source.fields).size === source.fields.length, 'Only explicitly allowed metadata fields may be selected.');
    check(Number.isSafeInteger(source.lookbackMs) && source.lookbackMs > 0 &&
      Number.isSafeInteger(source.overlapMs) && source.overlapMs >= 0 &&
      (source.mode === 'directory_snapshot' ? source.overlapMs === 0 : source.overlapMs < source.lookbackMs),
    'Invalid bounded lookback or overlap.');
    object(source.budgets, ['actions', 'items', 'durationMs'], 'budgets');
    check([source.budgets.actions, source.budgets.items, source.budgets.durationMs]
      .every(limit => Number.isSafeInteger(limit) && limit > 0), 'Every source needs finite positive action, item and time budgets.');
  }
  if (requireAuthorization) {
    object(config.ownerApproval, ['approvedAt', 'expiresAt', 'scopeDigest'], 'ownerApproval');
    const approvedAt = isoInstant(config.ownerApproval.approvedAt, 'ownerApproval.approvedAt');
    const expiresAt = isoInstant(config.ownerApproval.expiresAt, 'ownerApproval.expiresAt');
    check(approvedAt <= now && expiresAt > now && expiresAt > approvedAt,
      'Recurring owner approval is missing, stale or not yet valid.', 'recurring_authorization_stale');
    check(/^[a-f0-9]{64}$/.test(config.ownerApproval.scopeDigest) &&
      config.ownerApproval.scopeDigest === scopeDigest(config), 'Recurring approval does not match the current source scope.',
    'recurring_authorization_mismatch');
  }
  return config;
}

function emptyState(): RecurringState {
  return { schemaVersion: 2, sources: {}, appliedRuns: {} };
}
function validateState(value: unknown): RecurringState {
  const state = value as RecurringState;
  check((state.schemaVersion === 1 || state.schemaVersion === 2) &&
    isRecord(state.sources) && isRecord(state.appliedRuns),
    'Recurring state is invalid.', 'invalid_recurring_state');
  for (const [runId, digest] of Object.entries(state.appliedRuns)) {
    check(RUN_ID.test(runId) && /^[a-f0-9]{64}$/.test(digest),
      'Recurring state is invalid.', 'invalid_recurring_state');
  }
  for (const [key, source] of Object.entries(state.sources)) {
    check(/^[a-f0-9]{64}$/.test(key) && isRecord(source) &&
      /^[a-f0-9]{64}$/.test(source.scopeDigest) &&
      (source.successfulWatermark === null || (typeof source.successfulWatermark === 'string' &&
        Number.isFinite(Date.parse(source.successfulWatermark)) &&
        new Date(source.successfulWatermark).toISOString() === source.successfulWatermark)) &&
      (source.lastReceipt === null || (typeof source.lastReceipt === 'string' &&
        /^recurring-run-[0-9a-f-]{36}\.json$/.test(source.lastReceipt))) &&
      (source.providerCheckpoint === null || (isRecord(source.providerCheckpoint) &&
        typeof source.providerCheckpoint.kind === 'string' && typeof source.providerCheckpoint.value === 'string' &&
        (source.providerCheckpoint.kind !== 'window-end' ||
          (Number.isFinite(Date.parse(source.providerCheckpoint.value)) &&
            new Date(source.providerCheckpoint.value).toISOString() === source.providerCheckpoint.value)))) &&
      isRecord(source.seenProviderIds) &&
      Object.entries(source.seenProviderIds).every(([digest, seenAt]) =>
        (state.schemaVersion === 1 ? /^[a-f0-9]{64}$/.test(digest) :
          /^[a-f0-9]{64}:[a-f0-9]{64}$/.test(digest)) && typeof seenAt === 'string' &&
        Number.isFinite(Date.parse(seenAt)) && new Date(seenAt).toISOString() === seenAt),
    'Recurring state is invalid.', 'invalid_recurring_state');
  }
  if (state.schemaVersion === 1) {
    for (const source of Object.values(state.sources)) {
      source.seenProviderIds = Object.fromEntries(Object.entries(source.seenProviderIds)
        .map(([digest, seenAt]) => [`${source.scopeDigest}:${digest}`, seenAt]));
    }
    state.schemaVersion = 2;
  }
  return state;
}
function loadState(outputRoot: string): RecurringState {
  const file = path.join(outputRoot, STATE_FILE);
  if (!fs.existsSync(file)) return emptyState();
  check(!fs.lstatSync(file).isSymbolicLink(), 'Recurring state must not be a symlink.', 'unsafe_output');
  return validateState(readJSONValue(file));
}
function plan(config: RecurringConfig, state: RecurringState, plannedAt: string, runId: string): RecurringPlan {
  const nowMs = Date.parse(plannedAt);
  const sources = config.sources.map((scope): SourcePlan => {
    const saved = state.sources[keyFor(scope)];
    const reusable = saved?.scopeDigest === scopeFor(scope);
    const checkpointTime = reusable && saved.providerCheckpoint?.kind === 'window-end' &&
      Number.isFinite(Date.parse(saved.providerCheckpoint.value))
      ? Date.parse(saved.providerCheckpoint.value) : null;
    const watermark = reusable ? saved.successfulWatermark : null;
    const floor = nowMs - scope.lookbackMs;
    const progress = checkpointTime ?? (watermark === null ? null : Date.parse(watermark));
    const startMs = scope.mode === 'directory_snapshot' ? null :
      Math.max(floor, progress === null ? floor : progress - scope.overlapMs);
    return {
      bindingDigest: keyFor(scope), source: scope.source,
      capability: supportsRecurringRoute(scope) ? 'supported' : 'unsupported',
      mode: scope.mode, fields: [...scope.fields],
      start: startMs === null ? null : new Date(startMs).toISOString(),
      end: scope.mode === 'directory_snapshot' ? null : plannedAt,
      historyGap: scope.mode === 'interaction_delta' && (progress === null || progress < floor),
      checkpointKind: reusable ? saved.providerCheckpoint?.kind ?? null : null,
      budgets: { ...scope.budgets }
    };
  });
  const base = { schemaVersion: 1 as const, runId, plannedAt,
    authorizationDigest: config.ownerApproval.scopeDigest, sources };
  return { ...base, planDigest: hashJSON(canonical(base)) };
}

function requireRecurringStorageProtection(): void {
  throw codeError('recurring_storage_unverified');
}
function readConfig(file: string, now: string, authorization = true): RecurringConfig {
  requireRecurringStorageProtection();
  const input = readPrivateJSON(path.resolve(file), 'private', 'Recurring configuration', 1024 * 1024,
    'Choose a bounded private recurring configuration outside Git.');
  const config = validateConfig(input.value, now, authorization);
  manualOutputLocation(config.outputRoot, 'private');
  return config;
}
function readRun(file: string): RecurringRun {
  const input = readPrivateJSON(path.resolve(file), 'private', 'Recurring run projection', 10 * 1024 * 1024,
    'Choose a bounded private run projection outside Git.');
  return input.value as RecurringRun;
}
function countItems(handoff: ManualSource['handoff']): number {
  if (!handoff) return 0;
  return handoff.pages.reduce((total, page) =>
    total + page.identities.length + page.threads.length + page.memberships.length + page.events.length, 0);
}
function providerIds(handoff: ManualSource['handoff']): string[] {
  if (!handoff) return [];
  return handoff.pages.flatMap(page => [
    ...page.identities.filter(record => record.idKind === 'provider').map(record => `identity:${record.id}`),
    ...page.threads.filter(record => record.idKind === 'provider').map(record => `thread:${record.id}`),
    ...page.events.filter(record => record.idKind === 'provider').map(record => `event:${record.id}`)
  ]);
}
function sourceIdentity(scope: SourceScope, id: string): string {
  return `${scopeFor(scope)}:${hash(`${scope.source}\0${scope.account}\0${scope.connector}\0${id}`)}`;
}
function validateRun(input: RecurringRun, config: RecurringConfig, state: RecurringState): {
  receipt: Record<string, unknown>; updates: Map<string, SourceState>; exitCode: number;
} {
  object(input, ['schemaVersion', 'dataClass', 'runId', 'plannedAt', 'finishedAt',
    'authorizationDigest', 'planDigest', 'sources'], 'run');
  check(input.schemaVersion === 1 && input.dataClass === 'private' && RUN_ID.test(input.runId),
    'Invalid recurring run identity.');
  const plannedAt = isoInstant(input.plannedAt, 'run.plannedAt');
  const finishedAt = isoInstant(input.finishedAt, 'run.finishedAt');
  check(finishedAt >= plannedAt && input.authorizationDigest === config.ownerApproval.scopeDigest,
    'Run does not match the active authorization.');
  const expectedPlan = plan(config, state, plannedAt, input.runId);
  check(input.planDigest === expectedPlan.planDigest, 'Run is stale or its approved bounds changed.', 'recurring_plan_stale');
  const results = array(input.sources, 'run.sources') as RecurringSourceResult[];
  check(results.length === config.sources.length, 'Every authorized source needs an explicit receipt.');
  const resultByKey = new Map<string, RecurringSourceResult>();
  for (const result of results) {
    object(result, ['source', 'account', 'connector', 'mode', 'fields', 'status', 'operation', 'responseRefs',
      'retrievedAt', 'gaps', 'handoff', 'requestedStart', 'requestedEnd', 'actionCount', 'itemCount',
      'durationMs', 'observedProviderIds', 'overlapProviderIds', 'checkpoint'], 'source result');
    const scope = config.sources.find(candidate => keyFor(candidate) === keyFor(result));
    check(scope && scope.mode === result.mode && scope.fields.length === result.fields.length &&
      scope.fields.every(field => result.fields.includes(field)), 'Run source or fields exceed authorized scope.');
    const key = keyFor(scope);
    check(!resultByKey.has(key), 'A source receipt is duplicated.');
    resultByKey.set(key, result);
  }
  const stateUpdates = new Map<string, SourceState>();
  const receiptSources: Record<string, unknown>[] = [];
  let partial = false;
  for (const scope of config.sources) {
    const result = resultByKey.get(keyFor(scope))!;
    const sourcePlan = expectedPlan.sources.find(item => item.bindingDigest === keyFor(scope))!;
    check(sourcePlan.capability === 'supported' || result.status === 'unsupported',
      'A route without recurring support cannot be read.');
    check(sourcePlan.capability === 'unsupported' || result.status !== 'unsupported',
      'A supported route must report its actual per-source outcome.');
    check(result.requestedStart === sourcePlan.start && result.requestedEnd === sourcePlan.end,
      'Source bounds do not match the approved incremental plan.');
    check([result.actionCount, result.itemCount, result.durationMs].every(value =>
      Number.isSafeInteger(value) && value >= 0), 'Invalid source budget counters.');
    const exceeded = result.actionCount > scope.budgets.actions || result.itemCount > scope.budgets.items ||
      result.durationMs > scope.budgets.durationMs;
    const normalized: RecurringSourceResult = { ...result, gaps: [...result.gaps] };
    if (exceeded) {
      normalized.status = result.handoff ? 'partial' : 'failed';
      normalized.gaps.push('Configured finite source budget was reached; coverage remains partial.');
      if (result.handoff) result.handoff.coverage.completeness = 'partial';
      normalized.checkpoint = null;
      partial = true;
    }
    if (scope.source === 'email') {
      check(normalized.status !== 'collected', 'Gmail retrieval must preserve its provider-omission gaps as partial.');
    }
    const asOf = normalized.retrievedAt ?? finishedAt;
    const manualRun: ManualRun = {
      schemaVersion: 1, dataClass: 'private',
      period: { preset: 'custom', timeZone: config.schedule.timeZone, asOf,
        ...(sourcePlan.start === null ? { start: new Date(Date.parse(asOf) - scope.lookbackMs).toISOString(), end: asOf } :
          { start: sourcePlan.start, end: sourcePlan.end! }) },
      sources: [{
        source: normalized.source, account: normalized.account, connector: normalized.connector,
        fields: normalized.fields, status: normalized.status, operation: normalized.operation,
        responseRefs: normalized.responseRefs, retrievedAt: normalized.retrievedAt,
        gaps: normalized.gaps, handoff: normalized.handoff
      }]
    };
    validateManualRun(manualRun);
    const currentProviderIds = providerIds(normalized.handoff);
    const observed = array(normalized.observedProviderIds, 'observedProviderIds') as string[];
    const overlap = array(normalized.overlapProviderIds, 'overlapProviderIds') as string[];
    check(observed.every(id => typeof id === 'string' && id.length > 0) && new Set(observed).size === observed.length &&
      overlap.every(id => typeof id === 'string' && id.length > 0) && new Set(overlap).size === overlap.length,
    'Provider-ID overlap evidence must be unique.');
    const prior = state.sources[keyFor(scope)];
    const scopePrefix = `${scopeFor(scope)}:`;
    const priorIds = scope.mode === 'interaction_delta'
      ? Object.fromEntries(Object.entries(prior?.seenProviderIds ?? {})
        .filter(([id]) => id.startsWith(scopePrefix)))
      : {};
    const observedDigests = new Set(observed.map(id => sourceIdentity(scope, id)));
    const overlapDigests = [...observedDigests].filter(id => Object.hasOwn(priorIds, id)).sort();
    const claimedOverlap = overlap.map(id => sourceIdentity(scope, id)).sort();
    check(!['requires_setup', 'unsupported', 'failed'].includes(normalized.status) ||
      (normalized.handoff === null && observed.length === 0 && overlap.length === 0 && normalized.checkpoint === null),
    'Unavailable sources cannot report observations or checkpoints.');
    check(JSON.stringify(overlapDigests) === JSON.stringify(claimedOverlap),
      'Overlap evidence does not match the saved provider-ID checkpoint.', 'overlap_mismatch');
    const savedIds = currentProviderIds.map(id => sourceIdentity(scope, id));
    check(savedIds.every(id => observedDigests.has(id) &&
      (scope.mode === 'directory_snapshot' || !Object.hasOwn(priorIds, id))),
      'The delta handoff must contain only newly observed provider IDs.', 'overlap_not_deduplicated');
    check(normalized.itemCount === countItems(normalized.handoff),
      'Item count must match the validated metadata handoff.');
    if (normalized.checkpoint !== null) {
      object(normalized.checkpoint, ['kind', 'value', 'traversalComplete'], 'checkpoint');
      check(text(normalized.checkpoint.kind, 'checkpoint.kind') && text(normalized.checkpoint.value, 'checkpoint.value') &&
        typeof normalized.checkpoint.traversalComplete === 'boolean', 'Invalid provider checkpoint.');
      check(normalized.checkpoint.kind !== 'window-end' ||
        (normalized.checkpoint.value === sourcePlan.end && normalized.checkpoint.traversalComplete &&
          normalized.status === 'collected' && normalized.handoff?.coverage.completeness === 'complete' &&
          normalized.gaps.length === 0),
      'A bounded-window checkpoint must equal the fully traversed approved end bound.');
      check(!['requires_setup', 'unsupported', 'failed'].includes(normalized.status) ||
        !normalized.checkpoint.traversalComplete, 'Failed sources cannot advance provider checkpoints.');
    }
    const gaps = [...normalized.gaps];
    if (sourcePlan.historyGap) gaps.push('History before the configured lookback or last successful watermark is unknown.');
    const shouldBePartial = normalized.status !== 'collected' || sourcePlan.historyGap;
    partial ||= shouldBePartial;
    const { observedProviderIds: _observedProviderIds, overlapProviderIds: _overlapProviderIds, ...receiptFields } = normalized;
    const receiptSource = {
      ...receiptFields,
      overlap: { comparedIds: Object.keys(priorIds).length, matchedIdDigests: overlapDigests,
        deduplicatedProviderIds: overlapDigests.length,
        unknownIdRecords: (normalized.handoff?.pages ?? []).reduce((total, page) =>
          total + [...page.identities, ...page.threads, ...page.events].filter(record => record.idKind !== 'provider').length, 0) },
      gaps
    };
    receiptSources.push(receiptSource);
    const sourceKey = keyFor(scope);
    const reusableProgress = prior?.scopeDigest === scopeFor(scope);
    const latest: SourceState = {
      scopeDigest: scopeFor(scope),
      successfulWatermark: reusableProgress ? prior?.successfulWatermark ?? null : null,
      lastReceipt: prior?.lastReceipt ?? null,
      providerCheckpoint: reusableProgress ? prior?.providerCheckpoint ?? null : null,
      seenProviderIds: prior?.seenProviderIds ?? {}
    };
    const cutoff = Date.parse(finishedAt) - scope.lookbackMs - scope.overlapMs;
    const seenProviderIds = scope.mode === 'interaction_delta'
      ? Object.fromEntries(Object.entries(latest.seenProviderIds).filter(([, seenAt]) => Date.parse(seenAt) >= cutoff))
      : {};
    for (const id of savedIds) {
      if (scope.mode === 'interaction_delta') seenProviderIds[id] = normalized.retrievedAt ?? finishedAt;
    }
    const completeWindow = normalized.status === 'collected' && scope.mode === 'interaction_delta' &&
      normalized.handoff?.coverage.completeness === 'complete' &&
      normalized.gaps.length === 0;
    stateUpdates.set(sourceKey, {
      scopeDigest: scopeFor(scope),
      successfulWatermark: completeWindow ? sourcePlan.end : latest.successfulWatermark,
      lastReceipt: normalized.handoff ? `recurring-run-${input.runId}.json` : latest.lastReceipt,
      providerCheckpoint: normalized.checkpoint?.traversalComplete === true &&
        ['collected', 'partial'].includes(normalized.status)
        ? { kind: normalized.checkpoint.kind, value: normalized.checkpoint.value } : latest.providerCheckpoint,
      seenProviderIds: scope.mode === 'interaction_delta' ? seenProviderIds : latest.seenProviderIds
    });
  }
  const receipt = {
    schemaVersion: 1, dataClass: 'private', runId: input.runId, plannedAt, finishedAt,
    authorizationDigest: input.authorizationDigest, planDigest: input.planDigest, sources: receiptSources
  };
  return { receipt, updates: stateUpdates, exitCode: partial ? 2 : 0 };
}

function prepareRecurringSave(config: RecurringConfig, run: RecurringRun, state: RecurringState) {
  const inputDigest = hashJSON(canonical(run));
  if (Object.hasOwn(state.appliedRuns, run.runId)) {
    check(state.appliedRuns[run.runId] === inputDigest, 'A saved run ID cannot be reused with different input.',
      'recurring_receipt_conflict');
    return { idempotent: true as const, exitCode: 2 };
  }
  const { receipt, updates, exitCode } = validateRun(run, config, state);
  const next: RecurringState = { ...state, sources: { ...state.sources },
    appliedRuns: { ...state.appliedRuns, [run.runId]: inputDigest } };
  for (const [key, update] of updates) next.sources[key] = update;
  return { idempotent: false as const, exitCode, receipt, next };
}

function saveRecurringRun(configFile: string, runFile: string, now = new Date().toISOString()) {
  const config = readConfig(configFile, now);
  const outputRoot = manualOutputLocation(config.outputRoot, 'private');
  const lock = path.join(outputRoot, LOCK_FILE);
  const fd = openLock(lock, () => codeError('recurring_run_locked'), { startedAt: new Date().toISOString() });
  try {
    const state = loadState(outputRoot);
    const run = readRun(runFile);
    const prepared = prepareRecurringSave(config, run, state);
    const file = path.join(outputRoot, `recurring-run-${run.runId}.json`);
    if (prepared.idempotent) {
      check(fs.existsSync(file), 'Applied recurring run receipt is missing.', 'invalid_recurring_state');
      return { file, exitCode: 2, idempotent: true };
    }
    publishImmutable(file, prepared.receipt, () => codeError('recurring_receipt_conflict'));
    persistGuarded(path.join(outputRoot, STATE_FILE), prepared.next, () => codeError('unsafe_output'));
    return { file, exitCode: prepared.exitCode, idempotent: false };
  } finally { releaseLock(lock, fd); }
}

function recurringPlan(configFile: string, now = new Date().toISOString()) {
  const config = readConfig(configFile, now);
  const outputRoot = manualOutputLocation(config.outputRoot, 'private');
  const state = loadState(outputRoot);
  const result = plan(config, state, now, cryptoRandomId());
  return result;
}
function cryptoRandomId(): string {
  return crypto.randomUUID();
}

export function main() {
  return runCLI(() => {
    const args = process.argv.slice(2);
    if (args.length === 2 && args[0] === '--plan') {
      const result = recurringPlan(args[1]);
      process.stdout.write(JSON.stringify({ runId: result.runId, plannedAt: result.plannedAt,
        authorizationDigest: result.authorizationDigest, planDigest: result.planDigest,
        sources: result.sources.map(({ bindingDigest, source, capability, mode, start, end, historyGap, checkpointKind, budgets }) =>
          ({ bindingDigest, source, capability, mode, start, end, historyGap, checkpointKind, budgets })) }) + '\n');
      return 0;
    }
    if (args.length === 2 && args[0] === '--scope-digest') {
      const config = readConfig(args[1], new Date().toISOString(), false);
      process.stdout.write(`${scopeDigest(config)}\n`);
      return 0;
    }
    if (args.length === 4 && args[0] === '--save' && args[2] === '--input') {
      const result = saveRecurringRun(args[1], args[3]);
      process.stdout.write(`Recurring metadata receipt saved locally (${result.idempotent ? 'already saved' : 'verified'}); downstream import remains disabled.\n`);
      return result.exitCode;
    }
    throw codeError('invalid_arguments');
  }, error => {
    process.stderr.write(`Recurring retrieval blocked or not saved (${errorCode(error) || 'recurring_retrieval_failed'}); inspect private configuration and receipts locally. No account data is printed.\n`);
    return 1;
  });
}
if (require.main === module) main();

export { plan as planRecurring, recurringPlan, saveRecurringRun, prepareRecurringSave, validateState as validateRecurringState,
  scopeDigest as recurringScopeDigest, validateConfig as validateRecurringConfig };
export type { RecurringConfig, RecurringPlan, RecurringRun, RecurringSourceResult, SourceScope };
