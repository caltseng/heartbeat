import type { ContactSnapshot } from './contact-data.ts';
import type { ConnectionOptions } from './connection-types.ts';
import type { Observations, MuseRecency } from '../links/messages-observations.ts';

// Per-source retrieval freshness shared by every workspace page. It only restates saved provenance: a source's
// retrieval time is never replaced by page build, file, as-of, coverage or latest-message times, and no "fresh"
// threshold exists. Combined saves keep every constituent retrieval time.
interface FreshnessSource {
  source: string;
  label: string;
  retrievedAt: string | null;
  asOf: string | null;
  coverage: { start: string | null; end: string | null; completeness: string; basis: string };
  // Separately retrieved constituents (merged batches or combined snapshot sources), present only when there are several.
  retrievals?: { label: string; retrievedAt: string | null }[];
}

interface DashboardSourcesOptions {
  snapshot: ContactSnapshot;
  observations: Observations | null;
  muse: MuseRecency[];
  photoRounds: { retrievedAt: string; observedAt?: string | null }[];
  gmail?: ConnectionOptions['gmail'];
  googlePhotos?: ConnectionOptions['googlePhotos'];
}

function dashboardSources({ snapshot, observations, muse, photoRounds, gmail, googlePhotos }: DashboardSourcesOptions): FreshnessSource[] {
  const unknown = { start: null, end: null, completeness: 'unknown', basis: 'Scope unknown' };
  const partial = { ...unknown, completeness: 'partial', basis: 'Bounded snapshot; incomplete coverage' };
  // Merged or combined Messages saves keep each batch's own retrieval time; the newest never stands for all of them.
  const inGroup = new Map<number, number>();
  const retrievals = (observations?.batches?.length ?? 0) > 1 ? observations.batches.map((batch, index) => {
    if (batch.sourceGroup === undefined) return { label: `Saved batch ${index + 1}`, retrievedAt: batch.retrievedAt };
    inGroup.set(batch.sourceGroup, (inGroup.get(batch.sourceGroup) ?? 0) + 1);
    return { label: `Messages source ${batch.sourceGroup}, batch ${inGroup.get(batch.sourceGroup)}`, retrievedAt: batch.retrievedAt };
  }) : null;
  return [
    { source: snapshot.source, label: snapshot.sheet ? 'Selected Sheet snapshot (offline; not live sync)' :
      snapshot.connector === 'google-contacts-csv-snapshot-v1' ? 'Contacts CSV' : 'Google People snapshot',
      retrievedAt: snapshot.sheet ? snapshot.sheet.retrievedAt : snapshot.exportedAt ?? null,
      asOf: snapshot.sheet ? snapshot.sheet.asOf : snapshot.exportedAt ?? null, coverage: unknown },
    ...(observations ? [{ source: 'text-messages', label: observations.sourceGroups ?
      `Google Messages (${observations.sourceGroups.length} separate snapshot sources)` : 'Google Messages',
      retrievedAt: observations.retrievedAt ?? null, asOf: observations.period.asOf,
      coverage: observations.coverage ?? unknown, ...(retrievals ? { retrievals } : {}) }] : []),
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

export { dashboardSources };
export type { FreshnessSource };
