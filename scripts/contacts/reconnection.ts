import type { Connection, CuratedNote, Deferral, Household, PrayerRequest, RecordEntry } from './types.ts';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hashJSON as digest, createGuard, revisionedStore, publish, runCLI, outputLocation,
  readJSON, createValidators } from './lib.ts';
import { summary } from './summary.ts';
import { curate } from './curated.ts';
import { prayer } from './prayer.ts';
import { readCollection } from './collection-store.ts';
import { groupBy, groupByKeys } from './lookup.ts';

const requireValue = createGuard('invalid_reconnection');
const { object, text, identifier } = createValidators(requireValue, {
  fieldsMessage: 'Unsupported reconnection fields.',
  textMessage: 'Expected nonempty text.'
});
function date(value) {
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value,
  'Expected a real YYYY-MM-DD date.');
}
function safeLink(value) {
  text(value);
  let url;
  try { url = new URL(value); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    requireValue(false, 'Invalid source link.');
  }
  requireValue(url.protocol === 'https:' && !url.username && !url.password, 'Only explicit credential-free HTTPS source links are supported.');
}
function validateRecords(records, curated) {
  object(records, ['followups', 'deferrals', 'threadLinks']);
  for (const dictionary of Object.values<RecordEntry>(records)) {
    requireValue(dictionary && typeof dictionary === 'object' && !Array.isArray(dictionary), 'Invalid record dictionary.');
  }
  const household = id => requireValue(Object.hasOwn(curated.canonical.households, id), 'Unknown household.');
  for (const [id, entry] of Object.entries<import('./types.ts').FollowUp>(records.followups)) {
    identifier(id);
    object(entry, ['householdId', 'text', 'noteIds', 'dueOn', 'completedOn']);
    household(entry.householdId);
    text(entry.text);
    requireValue(Array.isArray(entry.noteIds) && entry.noteIds.length > 0 &&
      new Set(entry.noteIds).size === entry.noteIds.length && entry.noteIds.every(noteId =>
        Object.hasOwn(curated.records.notes, noteId) &&
        curated.records.notes[noteId].households.includes(entry.householdId)), 'Follow-ups require original household note evidence.');
    if (entry.dueOn !== null) date(entry.dueOn);
    if (entry.completedOn !== null) date(entry.completedOn);
  }
  for (const [id, entry] of Object.entries<Deferral>(records.deferrals)) {
    household(id);
    object(entry, ['until', 'reason']);
    date(entry.until);
    text(entry.reason);
  }
  for (const [key, link] of Object.entries(records.threadLinks)) {
    text(key);
    safeLink(link);
  }
}
function recommendations(curated, periodReport: ReturnType<typeof summary> & {
  threadAvailability?: Record<string, boolean>
}, prayerView, records, reviewOn, limit) {
  const candidates = [];
  const notesByHousehold = groupByKeys(Object.entries<CuratedNote>(curated.records.notes),
    ([, note]) => note.households);
  const connectionsByHousehold = groupByKeys(Object.entries<Connection>(curated.records.connections)
    .filter(([, connection]) => connection.occurredOn <= reviewOn), ([, connection]) => connection.households);
  const followupsByHousehold = groupBy(Object.entries<import('./types.ts').FollowUp>(records.followups)
    .filter(([, entry]) => entry.completedOn === null || entry.completedOn > reviewOn),
  ([, entry]) => entry.householdId);
  const prayerByHousehold = groupByKeys(Object.entries<PrayerRequest>(prayerView?.requests || {})
    .filter(([, entry]) => entry.originalNotes && (entry.status === 'active' || entry.needsStatusReview)),
  ([, entry]) => Object.keys(entry.originalNotes).flatMap(id => curated.records.notes[id]?.households || []));
  const householdByPerson = new Map(Object.entries<Household>(curated.canonical.households)
    .flatMap(([id, household]) => household.people.map(personId => [personId, id] as const)));
  const eventsByHousehold = groupByKeys(periodReport.evidence.events
    .filter(event => event.disposition === 'included' && !event.deleted),
  event => event.personAttributions.flatMap(row =>
    householdByPerson.has(row.personId) ? [householdByPerson.get(row.personId)] : []));
  const peopleByHousehold = groupByKeys(periodReport.views.peopleTable,
    person => householdByPerson.has(person.personId) ? [householdByPerson.get(person.personId)] : []);
  for (const [householdId, household] of Object.entries<Household>(curated.canonical.households).sort(([a], [b]) => a.localeCompare(b))) {
    const notes = Object.fromEntries(notesByHousehold.get(householdId) || []);
    const connections = connectionsByHousehold.get(householdId) || [];
    const lastConfirmed = connections.map(([, connection]) => connection.occurredOn).sort().at(-1) || null;
    const connectionIds = connections.filter(([, connection]) => connection.occurredOn === lastConfirmed).map(([id]) => id);
    const rhythm = curated.records.rhythms[householdId] || null;
    const elapsedDays = lastConfirmed === null ? null : (Date.parse(reviewOn) - Date.parse(lastConfirmed)) / 86400000;
    const followups = (followupsByHousehold.get(householdId) || [])
      .map(([id, entry]) => ({ id, ...entry }));
    const dueFollowups = followups.filter(entry => entry.dueOn !== null && entry.dueOn <= reviewOn);
    const prayerRequests = (prayerByHousehold.get(householdId) || [])
      .map(([id, entry]) => ({ id, ...entry }));
    const reasons = [];
    if (dueFollowups.length) reasons.push({ code: 'followup_due', followupIds: dueFollowups.map(entry => entry.id) });
    if (rhythm?.intervalDays != null && elapsedDays !== null && elapsedDays >= rhythm.intervalDays) {
      reasons.push({ code: 'curated_rhythm_due', intervalDays: rhythm.intervalDays, elapsedDays, connectionIds, reason: rhythm.reason });
    }
    if (lastConfirmed === null) reasons.push({ code: 'connection_unknown', message: 'No confirmed connection on or before the review date; not proof of neglect.' });
    if (followups.length && !dueFollowups.length) reasons.push({ code: 'outstanding_followup', followupIds: followups.map(entry => entry.id) });
    if (prayerRequests.length) reasons.push({ code: 'prayer_context', requestIds: prayerRequests.map(entry => entry.id) });
    if (!reasons.length) continue;
    const observed = eventsByHousehold.get(householdId) || [];
    const threads = [...groupBy(observed, event => event.threadKey)].map(([threadKey, events]) => {
      const latest = events.map(event => event.timestamp).sort().at(-1);
      const [source, account, , sourceThreadId] = JSON.parse(threadKey);
      return { threadKey, source, account, sourceThreadId, latestObserved: latest,
        kind: events.find(event => event.timestamp === latest).threadKind,
        eventKeys: events.map(event => event.key), url: records.threadLinks[threadKey] || null };
    }).sort((a, b) => (a.kind === 'direct' ? 0 : 1) - (b.kind === 'direct' ? 0 : 1) ||
      b.latestObserved.localeCompare(a.latestObserved) || a.threadKey.localeCompare(b.threadKey));
    const actionableThreads = threads.filter(thread =>
      periodReport.threadAvailability[thread.threadKey] === true);
    const thread = actionableThreads[0] || null;
    candidates.push({
      householdId, label: household.label, reasons, lastConfirmedConnection: lastConfirmed,
      connectionIds, rhythm, elapsedCalendarDays: elapsedDays, originalNotes: notes, followups, prayerRequests,
      observedActivity: { period: periodReport.context.period, threads,
        people: peopleByHousehold.get(householdId) || [] },
      nextAction: thread ? { type: 'existing_thread', ...thread,
        instruction: thread.url ? 'Open the saved source link and review the existing conversation; nothing is sent.' :
          'Locate this existing source/account/thread manually; a source-opening link is unavailable. Nothing is sent.' } :
        { type: 'review_context', threadKey: null, url: null,
          instruction: 'Review saved context or confirm a connection; no usable existing conversation is evidenced in this period.' },
      deferredUntil: records.deferrals[householdId]?.until || null,
      deferralReason: records.deferrals[householdId]?.reason || null
    });
  }
  // Order evidence categories, never relationship worth or message volume.
  const priority = row => row.reasons[0].code === 'followup_due' ? 0 :
    row.reasons.some(reason => reason.code === 'curated_rhythm_due') ? 1 : 2;
  candidates.sort((a, b) => priority(a) - priority(b) || a.householdId.localeCompare(b.householdId));
  const deferred = candidates.filter(row => row.deferredUntil !== null && row.deferredUntil > reviewOn);
  const deferredIds = new Set(deferred.map(row => row.householdId));
  const eligible = candidates.filter(row => !deferredIds.has(row.householdId));
  return { recommendations: eligible.slice(0, limit), deferred, remaining: eligible.slice(limit), candidateCount: candidates.length };
}
function reconnection(request, folder = process.cwd(), mode = '--inspect') {
  object(request, ['schemaVersion', 'dataClass', 'collection', 'mapping', 'curated', 'prayer', 'output',
    'period', 'limit', 'expectedRevision', 'evidenceDigest', 'reason', 'operations']);
  requireValue(request.schemaVersion === 1 && request.dataClass === 'synthetic',
    'Private reconnection review is disabled.', 'private_collection_disabled');
  requireValue(['--inspect', '--request', '--report'].includes(mode), 'Invalid command.', 'invalid_arguments');
  const limit = request.limit === undefined ? 5 : request.limit;
  requireValue(Number.isSafeInteger(limit) && limit > 0, 'Limit must be a positive safe integer.');
  const collection = readCollection(path.resolve(folder, text(request.collection)));
  const curated = curate({ schemaVersion: 1, dataClass: request.dataClass, collection: request.collection,
    mapping: request.mapping, output: text(request.curated) }, folder, true, collection);
  const mapping = readJSON(path.join(path.resolve(folder, text(request.mapping)), 'identity-review.json'));
  requireValue(collection.digest === curated.collectionDigest &&
    digest({ revision: mapping.value.revision, view: mapping.value.view }) === curated.mappingDigest,
  'Evidence changed while reading; inspect again.', 'evidence_conflict');
  const report: ReturnType<typeof summary> & { threadAvailability?: Record<string, boolean> } = summary(collection.value, mapping.value, { collectionDigest: collection.digest,
    identityMappingRevision: curated.mappingRevision, period: request.period });
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: report.context.period.timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(report.context.period.asOf))
    .map(part => [part.type, part.value]));
  const reviewOn = `${parts.year}-${parts.month}-${parts.day}`;
  const prayerView = request.prayer === undefined ? null : prayer({
    schemaVersion: 1, dataClass: request.dataClass, collection: request.collection, mapping: request.mapping,
    curated: request.curated, output: text(request.prayer)
  }, folder, true, curated);
  const curatedDigest = digest({ revision: curated.revision, records: curated.records,
    mappingDigest: curated.mappingDigest, collectionDigest: curated.collectionDigest });
  requireValue(prayerView === null || prayerView.curatedDigest === curatedDigest,
    'Prayer evidence changed while reading; inspect again.', 'evidence_conflict');
  const evidenceDigest = digest({ curatedDigest, report, prayerView, limit });
  const output = outputLocation(path.resolve(folder, text(request.output)));
  return revisionedStore({
    output, name: 'reconnection', inspect: mode === '--inspect', request, guard: requireValue,
    initial: { records: { followups: {}, deferrals: {}, threadLinks: {} } },
    shape: state => object(state, ['schemaVersion', 'dataClass', 'revision', 'records', 'history']),
    lockedMessage: 'Reconnection store is locked; verify the writer stopped.',
    unsafeMessage: 'Unsafe snapshot.', storedMessage: 'Invalid saved review state.',
    revisionMessage: 'Revision changed; inspect again.'
  }, (state, update, file) => {
    validateRecords(state.records, curated);
    report.threadAvailability = Object.fromEntries(Object.entries<RecordEntry>(collection.value.reconciliation.records)
      .filter(([, row]) => row.record.type === 'thread')
      .map(([key, row]) => [key, row.record.deleted !== true]));
    const result = () => ({
      heading: 'Heartbeat weekly reconnection review', schemaVersion: 1, dataClass: 'synthetic',
      audience: 'private-local-only', file, revision: state.revision, evidenceDigest, reviewOn,
      context: report.context, curatedRevision: curated.revision,
      prayer: prayerView === null ? { status: 'not_provided', message: 'Prayer context unavailable; not an empty or resolved request list.' } :
        { status: 'saved_synthetic', revision: prayerView.revision },
      records: state.records, ...recommendations(curated, report, prayerView, state.records, reviewOn, limit),
      limitations: ['Manual review only; no sending, source access or scheduling.',
        'Observed activity never confirms a meaningful connection. Future-dated confirmed connections are excluded.',
        'Thread references are saved evidence, not verified live access. Group posts are not direct exchanges.',
        'Only explicitly saved HTTPS links are used; unsupported source-opening links remain unavailable.'],
      exitCode: report.context.exitCode === 2 || curated.exitCode === 2 || prayerView?.exitCode === 2 ? 2 : 0
    });
    if (mode === '--inspect') return result();
    let published: ReturnType<typeof result> & { reportFile: string };
    update(() => {
      requireValue(request.evidenceDigest === evidenceDigest, 'Evidence changed; inspect again.', 'evidence_conflict');
      if (mode === '--report') {
        requireValue(request.operations === undefined, 'Report publication cannot apply operations.');
        const value = result();
        const reportFile = path.join(output, 'report.json');
        publish(reportFile, value);
        published = { ...value, reportFile };
        return null;
      }
      text(request.reason);
      requireValue(Array.isArray(request.operations) && request.operations.length > 0, 'Provide explicit operations.');
      const before = structuredClone(state.records);
      for (const operation of request.operations) {
        requireValue(operation && typeof operation === 'object', 'Invalid operation.');
        if (operation.type === 'followup') {
          object(operation, ['type', 'id', 'householdId', 'text', 'noteIds', 'dueOn']);
          const id = identifier(operation.id);
          requireValue(!Object.hasOwn(state.records.followups, id), 'Follow-ups are immutable; explicitly complete an existing commitment.');
          state.records.followups[id] = { householdId: operation.householdId, text: operation.text,
            noteIds: operation.noteIds, dueOn: operation.dueOn, completedOn: null };
        } else if (operation.type === 'complete') {
          object(operation, ['type', 'id', 'completedOn']);
          const entry = state.records.followups[identifier(operation.id)];
          requireValue(Object.hasOwn(state.records.followups, operation.id) && entry.completedOn === null, 'Unknown or completed follow-up.');
          date(operation.completedOn);
          requireValue(operation.completedOn <= reviewOn, 'Completion cannot be in the future.');
          entry.completedOn = operation.completedOn;
        } else if (operation.type === 'defer') {
          object(operation, ['type', 'householdId', 'until', 'reason']);
          identifier(operation.householdId);
          date(operation.until);
          requireValue(operation.until > reviewOn, 'Deferral must end after the review date.');
          state.records.deferrals[operation.householdId] = { until: operation.until, reason: operation.reason };
        } else if (operation.type === 'thread-link') {
          object(operation, ['type', 'threadKey', 'url']);
          requireValue(Object.hasOwn(report.threadAvailability, operation.threadKey) &&
            report.threadAvailability[operation.threadKey], 'Link must reference an existing nondeleted thread.');
          state.records.threadLinks[operation.threadKey] = operation.url;
        } else requireValue(false, 'Unsupported operation; record confirmed connections through contacts:curate.');
        validateRecords(state.records, curated);
      }
      requireValue(!isDeepStrictEqual(before, state.records), 'No review changes.');
      return { capturedAt: new Date().toISOString(), reason: request.reason,
        reviewOn, evidenceDigest, operations: structuredClone(request.operations) };
    });
    return published ?? result();
  });
}
if (require.main === module) {
  runCLI(() => {
    const args = process.argv.slice(2);
    requireValue(args.length === 2 && ['--inspect', '--request', '--report'].includes(args[0]),
      'Expected a command and synthetic request file.', 'invalid_arguments');
    const file = path.resolve(args[1]);
    const result = reconnection(readJSON(file).value, path.dirname(file), args[0]);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return result.exitCode;
  }, error => {
    const knownCodes = ['invalid_reconnection', 'private_collection_disabled', 'store_locked',
      'unsafe_output', 'revision_conflict', 'evidence_conflict', 'invalid_arguments', 'collection_conflict'];
    const code = knownCodes.includes(error.code) ? error.code : 'reconnection_failed';
    process.stderr.write(`Reconnection review failed [${code}].\n`);
    return 1;
  });
}

export { reconnection };
