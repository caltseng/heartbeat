import { hashJSON, requireValue } from '../core/lib.ts';
import { localDate, resolvePeriod, type PeriodRequest } from '../core/period.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { readSheetSelectionInTransaction } from '../sheet/v2-cache.ts';
import { decisionAcknowledgements } from './decision-transfer.ts';
import { addScope, readInteractionStore, writeInteractionStore, type StoreLocation, type StoreTransaction } from './interaction-store.ts';
import { nativeGroupDates, nativeMetaProjection, type NativeGroupDate } from './native-meta-lineages.ts';
import { whatsappChartChats, type WhatsAppChat } from './whatsapp-chart.ts';

export const DASHBOARD_ALGORITHM = 'dashboard-direct-v1';
export const MAX_DASHBOARD_BYTES = 12 * 1024 * 1024;
const MAX_ROWS = 5000;
const MAX_SOURCES = 32;

interface Person {
  id: string;
  name: string | null;
  isSelf: number | null;
  householdId: string | null;
  interval: number | null;
  isAlias?: number;
}
interface Household { id: string; label: string; interval: number | null }
interface Method {
  id: string;
  personId: string | null;
  householdId: string | null;
  kind: 'email' | 'phone';
  raw: string;
  normalized: string | null;
  label: string | null;
}
interface DirectSource {
  personId: string;
  platform: 'messenger' | 'instagram' | 'groupme';
  accountId: string;
  importId: string;
  lastDay: string;
  latestDay: string;
  latestAt?: string;
  latestObservedAt: string | null;
  latestCoverage?: 'partial' | 'unknown';
  days: number;
  medianGap: number | null;
  contactDays?: string[];
  observedAt: string | null;
  coverage: 'partial' | 'unknown';
}
type MonthlyDirect = [personId: string, platform: DirectSource['platform'], day: string, at?: string];
interface DashboardSource {
  id: string;
  platform: DirectSource['platform'] | 'whatsapp';
  retrievedAt: string | null;
  status: string;
  profile?: string;
}

export function materializeDashboard(location: StoreLocation, period: PeriodRequest, historyPerson?: string) {
  requireSyntheticV2(location?.dataClass);
  const window = resolvePeriod(period);
  requireValue(Date.parse(window.end) - Date.parse(window.start) <= 366 * 86400000,
    'Dashboard summaries require a window of at most 366 days.', 'dashboard_budget_exhausted');
  return writeInteractionStore(location, tx => {
    const selection = readSheetSelectionInTransaction(tx);
    requireValue(selection?.selected.contract === 'v2', 'Select a validated Sheet v2 directory before generating a dashboard.',
      'dashboard_directory_required');
    const { selected, scopeId } = selection;
    const workbookId = selected.binding.selection.workbook.spreadsheetId;
    const builtAt = new Date().toISOString();
    const all = <T>(sql: string, limit: number) => {
      const rows = tx.prepare<[string, number], T>(sql).all(scopeId, limit + 1);
      requireValue(rows.length <= limit, 'Dashboard row budget exceeded; no page was published.', 'dashboard_budget_exhausted');
      return rows;
    };
    const people = all<Person>(`SELECT id,name,is_self AS isSelf,household_id AS householdId,interval_months AS interval,
      EXISTS(SELECT 1 FROM person_aliases a WHERE a.alias_id=p.id) AS isAlias
      FROM people p WHERE scope_id=? ORDER BY id LIMIT ?`, MAX_ROWS);
    const households = all<Household>(`SELECT id,label,interval_months AS interval FROM households WHERE scope_id=? ORDER BY id LIMIT ?`, MAX_ROWS);
    const methods = all<Method>(`SELECT id,person_id AS personId,household_id AS householdId,kind,raw_value AS raw,
      normalized_key AS normalized,label FROM contact_methods WHERE scope_id=? ORDER BY is_primary DESC,id LIMIT ?`, MAX_ROWS * 4);
    const tags = all<{ personId: string; label: string }>(`SELECT person_id AS personId,explicit_label AS label
      FROM person_tags WHERE scope_id=? ORDER BY person_id,position LIMIT ?`, MAX_ROWS * 50);
    requireValue(!historyPerson || people.some(person => person.id === historyPerson && person.isSelf !== 1),
      'Recent metadata requires an exact person ID in this directory.', 'dashboard_history_target_missing');
    requireValue(!tx.prepare(`SELECT id FROM imports LIMIT 1 OFFSET ${MAX_SOURCES}`).get(),
      'Dashboard source budget exceeded; narrow the synthetic store before generating a page.', 'dashboard_budget_exhausted');
    const evidence = nativeMetaProjection(tx, window, builtAt);
    // Keep retained last-contact dates even after they age out of the cadence sample.
    const sampleStart = new Date(Date.parse(window.asOf) - 731 * 86400000).toISOString();
    const reachWindow = { ...window, start: '0001-01-01T00:00:00.000Z', end: window.asOf };
    const reachEvidence = nativeMetaProjection(tx, reachWindow, builtAt, sampleStart);
    const imports = new Map(evidence.imports.map(source => [source.id, source]));
    function summarizeDirect(projection: typeof evidence, lineage: typeof evidence.lineage.lineages[number]): DirectSource {
      const key = JSON.stringify([lineage.personId, lineage.accountId]);
      const days = projection.chosenDays.get(key), latest = projection.latestDays.get(key);
      requireValue(latest && days && days.length === lineage.count, 'Inconsistent dashboard lineage.', 'store_integrity_failure');
      const first = days[0], last = days.at(-1) ?? latest.day;
      const gaps = days.slice(1).map((day, i) => (Date.parse(day) - Date.parse(days[i])) / 86400000).sort((a, b) => a - b);
      const medianGap = gaps.length >= 3 && Date.parse(last) - Date.parse(first) >= 21 * 86400000 ?
        (gaps[Math.floor((gaps.length - 1) / 2)] + gaps[Math.floor(gaps.length / 2)]) / 2 : null;
      const source = imports.get(lineage.importId), latestSource = imports.get(latest.importId);
      return { personId: lineage.personId, accountId: lineage.accountId, platform: lineage.platform,
        importId: lineage.importId, lastDay: last, days: days.length, medianGap, latestDay: latest.day, latestAt: latest.at,
        latestObservedAt: latestSource?.observedAt ?? null, latestCoverage: latestSource?.status === 'partial' ? 'partial' : 'unknown',
        observedAt: source?.observedAt ?? null, coverage: source?.status === 'partial' ? 'partial' : 'unknown' };
    }
    const direct: DirectSource[] = [];
    const monthly = new Map<string, MonthlyDirect>();
    function recordMonth(personId: string, platform: DirectSource['platform'], day: string, at?: string) {
      const key = JSON.stringify([personId, platform, day.slice(0, 7)]);
      const prior = monthly.get(key);
      if (!prior || day > prior[2] || day === prior[2] && at && (!prior[3] || Date.parse(at) > Date.parse(prior[3])))
        monthly.set(key, at ? [personId, platform, day, at] : [personId, platform, day]);
    }
    const contactDays = new Map<string, Set<string>>();
    const asOf = localDate(Date.parse(window.end) - 1, window.timeZone);
    const since = `${Number(asOf.slice(0, 4)) - 1}${asOf.endsWith('-02-29') ? '-02-28' : asOf.slice(4)}`;
    const history: { day: string; platform: DirectSource['platform']; importId: string }[] = [];
    const ids = new Set(people.map(person => person.id));
    const groupOptions = { builtAt, imports: evidence.imports, limit: MAX_ROWS,
      people: new Set(people.filter(person => !person.isAlias && person.isSelf !== 1).map(person => person.id)) };
    const group = nativeGroupDates(tx, window, groupOptions);
    const reachGroup = nativeGroupDates(tx, reachWindow, { ...groupOptions, reachOut: true });
    const reachOutDirect = reachEvidence.lineage.lineages.filter(lineage => ids.has(lineage.personId))
      .map(lineage => ({
        ...summarizeDirect(reachEvidence, lineage),
        contactDays: reachEvidence.chosenDays.get(JSON.stringify([lineage.personId, lineage.accountId]))
      }));
    for (const lineage of evidence.lineage.lineages) {
      if (!ids.has(lineage.personId)) continue;
      const key = JSON.stringify([lineage.personId, lineage.accountId]);
      const days = evidence.chosenDays.get(key), latest = evidence.latestDays.get(key);
      requireValue(latest && days?.length && days.length === lineage.count, 'Inconsistent dashboard lineage.', 'store_integrity_failure');
      const source = imports.get(lineage.importId);
      direct.push(summarizeDirect(evidence, lineage));
      for (const day of days) recordMonth(lineage.personId, lineage.platform, day);
      recordMonth(lineage.personId, lineage.platform, latest.day, latest.at);
      if (source?.observedAt) {
        const through = localDate(source.observedAt, window.timeZone);
        const distinct = contactDays.get(lineage.personId) ?? new Set<string>();
        for (const day of days) if (day > since && day <= through) distinct.add(day);
        contactDays.set(lineage.personId, distinct);
      }
      if (historyPerson === lineage.personId) history.push(...days.slice(-20).map(day => ({
        day, platform: lineage.platform, importId: lineage.importId
      })));
    }
    history.sort((a, b) => b.day.localeCompare(a.day) || a.importId.localeCompare(b.importId));
    const historyDays = [...new Set(history.map(row => row.day))].slice(0, 20);
    const historyByDay = new Map<string, typeof history>();
    for (const row of history) {
      const rows = historyByDay.get(row.day) ?? [];
      rows.push(row);
      historyByDay.set(row.day, rows);
    }
    const decisions = decisionAcknowledgements(tx, workbookId);
    const savedSources = tx.prepare<[string], DashboardSource & { scopeId: string }>(`SELECT i.id, a.platform,
      CASE WHEN a.platform='whatsapp' THEN i.observed_at ELSE i.retrieved_at END AS retrievedAt,
      i.status, i.profile, i.scope_id AS scopeId
      FROM imports i JOIN source_accounts a ON a.id=i.account_id
      WHERE a.platform IN ('messenger','instagram','groupme','whatsapp') AND i.expires_at>? ORDER BY i.id`).all(builtAt);
    const sources = savedSources.map(({ scopeId, ...source }) => source);
    const whatsapp = whatsappChartChats(tx, window, builtAt);
    const projection = { workbookId, builtAt, window, people, households, methods, tags, catalogue: selection.catalogue, sources,
      direct, ...(group.dates.length && { groupDates: group.dates }), reachOutDirect, reachOutGroupDates: reachGroup.dates,
      monthlyDirect: [...monthly.values()], triageDays: [...contactDays].map(([id, days]): [string, number] => [id, days.size]),
      whatsapp: whatsapp.chats, decisions, history: historyPerson ? { personId: historyPerson, days: historyDays.map(day => ({
        day, sources: historyByDay.get(day).map(({ platform, importId }) => ({ platform, importId })) })) } : null,
      sourceDigest: selected.sourceDigest, peopleTab: 'People', sheetObservedAt: selection.observedAt };
    const payload = JSON.stringify(projection);
    requireValue(Buffer.byteLength(payload) <= MAX_DASHBOARD_BYTES, 'Dashboard payload exceeds its byte budget.', 'dashboard_budget_exhausted');
    const id = `dashboard-${hashJSON([DASHBOARD_ALGORITHM, payload])}`;
    const decisionScopes = tx.prepare<[string], { scope_id: string }>(`SELECT scope_id FROM legacy_inputs WHERE kind='decisions'
      AND json_extract(metadata_json,'$.schemaVersion')=2 AND json_extract(metadata_json,'$.workbookId')=?`).all(workbookId);
    const scopes = [...new Set([scopeId, ...evidence.scopes, ...group.scopes, ...reachEvidence.scopes, ...reachGroup.scopes,
      ...whatsapp.scopes, ...savedSources.map(source => source.scopeId),
      ...decisionScopes.map(row => row.scope_id)])].sort();
    addScope(tx, id, 'generation', scopes);
    tx.prepare(`INSERT INTO summary_generations VALUES(?,?,?,?,?,?,?,?,?)`).run(id, id, tx.metadata.generation,
      String(tx.metadata.privatePolicyVersion), DASHBOARD_ALGORITHM, builtAt, payload, JSON.stringify(evidence.exclusions), 'staged');
    for (const scope of scopes) tx.prepare('INSERT INTO summary_support VALUES(?,?)').run(id, scope);
    return id;
  });
}

export type DashboardProjection = {
  workbookId: string; builtAt: string; window: ReturnType<typeof resolvePeriod>;
  people: Person[]; households: Household[]; methods: Method[]; tags: { personId: string; label: string }[];
  catalogue: NonNullable<ReturnType<typeof readSheetSelectionInTransaction>>['catalogue'];
  sources: DashboardSource[];
  whatsapp?: WhatsAppChat[];
  groupDates?: NativeGroupDate[];
  triageDays?: [string, number][];
  monthlyDirect?: MonthlyDirect[];
  direct: DirectSource[]; decisions: ReturnType<typeof decisionAcknowledgements>;
  reachOutDirect?: DirectSource[]; reachOutGroupDates?: NativeGroupDate[];
  history: { personId: string; days: { day: string; sources: { platform: DirectSource['platform']; importId: string }[] }[] } | null;
  sourceDigest: string; peopleTab: string; sheetObservedAt?: string | null;
};

export function readDashboardProjection(location: StoreLocation, id: string): DashboardProjection {
  requireSyntheticV2(location?.dataClass);
  return readInteractionStore(location, tx => dashboardProjectionInTransaction(tx, id));
}

function dashboardProjectionInTransaction(tx: StoreTransaction, id: string): DashboardProjection {
  const row = tx.prepare<[string, string, number], { payload: string }>(`SELECT lineage_json AS payload
    FROM summary_generations WHERE id=? AND algorithm_version=? AND publication_state IN ('staged','published')
    AND length(CAST(lineage_json AS BLOB))<=?`).get(id, DASHBOARD_ALGORITHM, MAX_DASHBOARD_BYTES);
  requireValue(row && id === `dashboard-${hashJSON([DASHBOARD_ALGORITHM, row.payload])}`,
    'Dashboard generation is missing, invalidated or corrupt.', 'dashboard_generation_missing');
  requireValue(!tx.prepare(`SELECT 1 FROM summary_support s LEFT JOIN imports i ON i.scope_id=s.scope_id
    LEFT JOIN private_artifacts a ON a.scope_id=s.scope_id AND a.kind IN ('original','decision-recovery')
    WHERE s.summary_id=? AND (i.expires_at<=? OR a.expires_at<=?) LIMIT 1`)
    .get(id, new Date().toISOString(), new Date().toISOString()),
  'Dashboard evidence has expired; complete retention cleanup before use.', 'store_expired_import');
  return JSON.parse(row.payload);
}
