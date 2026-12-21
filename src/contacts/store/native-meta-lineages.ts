import { hashJSON, requireValue } from '../core/lib.ts';
import { localDate, resolvePeriod, type PeriodRequest, type ResolvedPeriod } from '../core/period.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE } from '../sources/native-meta-profiles.ts';
import { addScope, writeInteractionStore, type StoreLocation, type StoreTransaction } from './interaction-store.ts';

const ALGORITHM = 'meta-direct-days-v1';
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

interface ImportLineage {
  id: string;
  accountId: string;
  platform: 'messenger' | 'instagram' | 'groupme';
  observedAt: string | null;
  retrievedAt: string | null;
  scopeId: string;
  status: string;
}

interface Evidence {
  importId: string;
  personId: string;
  personScope: string;
  bindingScope: string;
  at: string;
}

interface Rank {
  importId: string;
  observedAt: string | null;
  days: number;
}
interface RecentDay { day: string; at: string; importId: string }
type Target = Pick<ImportLineage, 'platform' | 'accountId'> & { personId: string };
type Lineage = Target & { importId: string; count: number; certainty: 'at_least'; ranks: Rank[] };
type Exclusions = Target & { imports: { importId: string; reason: 'unresolved_overlap' | 'no_reviewed_direct_days' }[] };

const ACTIVE_BINDINGS_SQL = `active_bindings AS (
  SELECT b.* FROM identity_bindings b WHERE NOT EXISTS
    (SELECT 1 FROM identity_bindings newer WHERE newer.supersedes_id=b.id)
  AND NOT EXISTS (SELECT 1 FROM privacy_scope_support s JOIN imports owner ON owner.scope_id=s.support_id
    WHERE s.scope_id=b.scope_id AND owner.expires_at<=?)
), unambiguous AS (
  SELECT identity_id, MIN(person_id) AS person_id FROM active_bindings
  GROUP BY identity_id HAVING COUNT(DISTINCT person_id)=1
)`;

// Use the opposite endpoint, not roster membership, and never pick a person from competing active bindings.
export const NATIVE_DIRECT_EVIDENCE_SQL = `WITH ${ACTIVE_BINDINGS_SQL}
SELECT DISTINCT o.import_id AS importId,p.id AS personId,p.scope_id AS personScope,
  b.scope_id AS bindingScope,e.occurred_at AS at
FROM events e JOIN event_evidence ee ON ee.event_id=e.id JOIN observations o ON o.id=ee.observation_id
JOIN imports i ON i.id=o.import_id JOIN source_accounts a ON a.id=i.account_id
LEFT JOIN observation_recipients r ON r.observation_id=o.id AND r.ordinal=0
JOIN unambiguous u ON u.identity_id=CASE e.direction WHEN 'incoming' THEN o.sender_id ELSE r.identity_id END
JOIN active_bindings b ON b.identity_id=u.identity_id AND b.person_id=u.person_id
JOIN people p ON p.id=u.person_id AND p.is_self IS NOT 1
WHERE a.platform IN ('messenger','instagram','groupme') AND i.expires_at>? AND i.status IN ('complete','partial')
  AND e.event_type='message' AND e.classification='direct' AND e.direction IN ('incoming','outgoing')
  AND (i.profile<>'${FACEBOOK_ACCOUNTS_CENTER_PROFILE}' OR o.classification='direct' AND o.direction=e.direction)
  AND e.time_precision='instant' AND e.occurred_at>=? AND e.occurred_at<?`;

const GROUP_SNAPSHOT_AT = 'COALESCE(i.observed_at, i.exported_at, i.retrieved_at)';
const GROUP_PARTICIPATION_SQL = `WITH ${ACTIVE_BINDINGS_SQL},
authored AS (
  SELECT o.import_id, o.thread_id, o.sender_id, u.person_id, p.is_self, MAX(e.occurred_at) AS at
  FROM events e JOIN event_evidence ee ON ee.event_id=e.id
  JOIN observations o ON o.id=ee.observation_id AND o.thread_id=e.thread_id AND o.sender_id=e.sender_id
  JOIN imports i ON i.id=o.import_id JOIN source_accounts a ON a.id=i.account_id
  JOIN threads t ON t.id=o.thread_id AND t.classification='group'
  JOIN unambiguous u ON u.identity_id=o.sender_id JOIN people p ON p.id=u.person_id
  WHERE a.platform IN ('messenger','instagram','groupme') AND i.expires_at>? AND i.status IN ('complete','partial')
    AND e.event_type='message' AND o.record_type='message' AND e.classification='group' AND o.classification='group'
    AND e.time_precision='instant' AND e.occurred_at=o.occurred_at
    AND e.occurred_at>=? AND e.occurred_at<? AND e.occurred_at<=? AND e.occurred_at<=${GROUP_SNAPSHOT_AT}
    AND EXISTS (SELECT 1 FROM thread_memberships m WHERE m.import_id=o.import_id AND m.thread_id=o.thread_id
      AND m.identity_id=o.sender_id AND (m.valid_from IS NULL OR m.valid_from<=e.occurred_at)
      AND (m.valid_until IS NULL OR e.occurred_at<m.valid_until))
  GROUP BY o.import_id, o.thread_id, o.sender_id, u.person_id
), rosters AS (
  SELECT m.import_id, m.thread_id, COUNT(DISTINCT m.identity_id) AS size
  FROM thread_memberships m JOIN (SELECT DISTINCT import_id,thread_id FROM authored) d
    ON d.import_id=m.import_id AND d.thread_id=m.thread_id
  WHERE NOT EXISTS (SELECT 1 FROM observations o WHERE o.import_id=m.import_id AND o.thread_id=m.thread_id
    AND o.record_type='unresolved-roster-member')
  GROUP BY m.import_id,m.thread_id HAVING size BETWEEN 3 AND 1000
)
SELECT DISTINCT peer.person_id AS personId,peer.import_id AS importId,peer.thread_id AS threadId,r.size,
  MIN(peer.at,owner.at) AS at, ${GROUP_SNAPSHOT_AT} AS snapshotAt, pb.scope_id AS peerScope, ob.scope_id AS ownerScope
FROM rosters r JOIN authored peer ON peer.import_id=r.import_id AND peer.thread_id=r.thread_id AND peer.is_self IS NOT 1
JOIN authored owner ON owner.import_id=r.import_id AND owner.thread_id=r.thread_id AND owner.is_self=1
JOIN active_bindings pb ON pb.identity_id=peer.sender_id AND pb.person_id=peer.person_id
JOIN active_bindings ob ON ob.identity_id=owner.sender_id AND ob.person_id=owner.person_id
JOIN imports i ON i.id=r.import_id
JOIN privacy_scope_support owner_review ON owner_review.scope_id=ob.scope_id AND owner_review.support_id=i.scope_id
WHERE NOT EXISTS (SELECT 1 FROM authored other WHERE other.import_id=r.import_id AND other.thread_id=r.thread_id
  AND other.is_self=1 AND other.sender_id<>owner.sender_id)
ORDER BY peer.thread_id,peer.person_id,at DESC`;

export interface NativeGroupDate {
  personId: string; threadId: string; platform: ImportLineage['platform'];
  day: string; at: string; size: number; snapshot: string;
}

export function nativeGroupDates(tx: StoreTransaction, window: ResolvedPeriod, {
  builtAt, imports, people, limit, reachOut = false
}: { builtAt: string; imports: readonly ImportLineage[]; people: ReadonlySet<string>; limit: number; reachOut?: boolean }) {
  const byId = new Map(imports.map(source => [source.id, source]));
  const dates = new Map<string, NativeGroupDate>(), scopes = new Set<string>();
  const recent = new Map<string, { latest: NativeGroupDate; small?: NativeGroupDate }>();
  const isNewer = (row: NativeGroupDate, previous?: NativeGroupDate) =>
    !previous || row.at > previous.at || row.at === previous.at && row.size < previous.size;
  const evidence = tx.prepare<[string, string, string, string, string],
    Omit<NativeGroupDate, 'platform' | 'day' | 'snapshot'> & { importId: string; snapshotAt: string; peerScope: string; ownerScope: string }>(
      GROUP_PARTICIPATION_SQL).iterate(builtAt, builtAt, window.start, window.end, builtAt);
  for (const { personId, importId, threadId, at, size, snapshotAt, peerScope, ownerScope } of evidence) {
    if (!people.has(personId)) continue;
    const source = byId.get(importId), key = JSON.stringify([threadId, personId]);
    requireValue(source && snapshotAt, 'Group activity is missing its source snapshot.', 'store_integrity_failure');
    scopes.add(source.scopeId);
    scopes.add(peerScope);
    scopes.add(ownerScope);
    if (reachOut) {
      const row = { personId, threadId, at, size, platform: source.platform,
        day: localDate(at, window.timeZone), snapshot: localDate(snapshotAt, window.timeZone) };
      const entry = recent.get(personId) ?? { latest: row };
      if (isNewer(row, entry.latest)) entry.latest = row;
      if (size <= 12 && isNewer(row, entry.small)) entry.small = row;
      recent.set(personId, entry);
      continue;
    }
    if (!dates.has(key)) dates.set(key, { personId, threadId, at, size, platform: source.platform,
      day: localDate(at, window.timeZone), snapshot: localDate(snapshotAt, window.timeZone) });
    requireValue(dates.size <= limit, 'Dashboard group activity exceeds its row budget.', 'dashboard_budget_exhausted');
  }
  return { dates: reachOut ? [...recent.values()].flatMap(({ latest, small }) =>
    small && small !== latest ? [latest, small] : [latest]) : [...dates.values()], scopes };
}

export function persistNativeMetaLineages(location: StoreLocation, period: PeriodRequest) {
  requireSyntheticV2(location?.dataClass);
  const window = resolvePeriod(period);
  return writeInteractionStore(location, tx => {
    const builtAt = new Date().toISOString();
    const { lineage, exclusions, scopes } = nativeMetaProjection(tx, window, builtAt);
    const id = `meta-summary-${hashJSON([ALGORITHM, lineage, exclusions, scopes])}`;
    const existing = tx.prepare<[string], { publication_state: string }>(
      'SELECT publication_state FROM summary_generations WHERE id=?').get(id);
    requireValue(existing?.publication_state !== 'invalidated', 'Native summary was invalidated.', 'native_meta_summary_invalidated');
    if (!existing) {
      const scopeId = `${id}-scope`;
      addScope(tx, scopeId, 'generation', scopes);
      tx.prepare(`INSERT INTO summary_generations VALUES(?,?,?,?,?,?,?,?,?)`).run(id, scopeId, tx.metadata.generation,
        String(tx.metadata.privatePolicyVersion), ALGORITHM, builtAt, JSON.stringify(lineage), JSON.stringify(exclusions), 'staged');
      const putSupport = tx.prepare('INSERT INTO summary_support VALUES(?,?)');
      for (const scope of scopes) putSupport.run(id, scope);
    }
    return { id, algorithm: ALGORITHM, window, lineages: lineage.lineages, exclusions };
  });
}

export function nativeMetaProjection(tx: StoreTransaction, window: ResolvedPeriod, builtAt: string, sampleStart = window.start) {
    requireSyntheticV2(tx.metadata.dataClass);
    const imports = tx.prepare<[string], ImportLineage>(`SELECT i.id, i.account_id AS accountId,
      a.platform, i.scope_id AS scopeId, i.observed_at AS observedAt, i.retrieved_at AS retrievedAt, i.status FROM imports i
      JOIN source_accounts a ON i.account_id=a.id WHERE a.platform IN ('messenger','instagram','groupme') AND i.expires_at>?
      ORDER BY i.id`).all(builtAt);
    const byId = new Map(imports.map(item => [item.id, item]));
    const byAccount = new Map<string, ImportLineage[]>();
    for (const item of imports) {
      const list = byAccount.get(item.accountId) ?? [];
      list.push(item);
      byAccount.set(item.accountId, list);
    }

    const evidence = tx.prepare<[string, string, string, string], Evidence>(NATIVE_DIRECT_EVIDENCE_SQL)
      .iterate(builtAt, builtAt, window.start, window.end);
    const support = new Set<string>();
    const groups = new Map<string, { personId: string; account: ImportLineage; days: Map<string, Set<string>>; latest: RecentDay }>();
    for (const row of evidence) {
      const account = byId.get(row.importId);
      requireValue(account, 'Native summary evidence is missing its import.', 'native_meta_summary_import');
      support.add(row.personScope);
      support.add(row.bindingScope);
      const groupKey = JSON.stringify([row.personId, account.platform, account.accountId]);
      const recent = { day: localDate(row.at, window.timeZone), at: row.at, importId: row.importId };
      const group = groups.get(groupKey) ?? { personId: row.personId, account, days: new Map<string, Set<string>>(), latest: recent };
      if (recent.at > group.latest.at || recent.at === group.latest.at && recent.importId < group.latest.importId) group.latest = recent;
      if (row.at >= sampleStart) {
        const days = group.days.get(row.importId) ?? new Set<string>();
        days.add(recent.day);
        group.days.set(row.importId, days);
      }
      groups.set(groupKey, group);
    }
    const lineages: Lineage[] = [], exclusions: Exclusions[] = [];
    const chosenDays = new Map<string, string[]>();
    const latestDays = new Map<string, RecentDay>();
    for (const [, { personId, account, days, latest }] of [...groups].sort(([a], [b]) => compareText(a, b))) {
      const candidates = byAccount.get(account.accountId) ?? [];
      const ranks: Rank[] = candidates.map(item => {
        support.add(item.scopeId);
        return { importId: item.id, observedAt: item.observedAt, days: days.get(item.id)?.size ?? 0 };
      }).sort((a, b) => b.days - a.days || compareText(b.observedAt ?? '', a.observedAt ?? '') ||
        compareText(a.importId, b.importId));
      const [chosen, ...others] = ranks;
      const target = { personId, platform: account.platform, accountId: account.accountId };
      const key = JSON.stringify([personId, account.accountId]);
      chosenDays.set(key, [...(days.get(chosen.importId) ?? [])].sort());
      latestDays.set(key, latest);
      lineages.push({ ...target, importId: chosen.importId, count: chosen.days, certainty: 'at_least', ranks });
      exclusions.push({ ...target, imports: others.map(rank => ({
        importId: rank.importId, reason: rank.days > 0 ? 'unresolved_overlap' : 'no_reviewed_direct_days'
      })) });
    }
    return { lineage: { window, lineages }, exclusions, scopes: [...support].sort(), chosenDays, latestDays, imports };
}
