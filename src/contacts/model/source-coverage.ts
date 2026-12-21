import type { ContactSnapshot } from './contact-data.ts';
import type { ConnectionOptions } from './connection-types.ts';
import type { Observations, MuseRecency } from '../links/messages-observations.ts';
import { NATIVE_EXPORT_LABELS, type NativeMetaInput } from '../links/native-meta-inputs.ts';
import { nativeProjectionName } from '../protected/run-request.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE } from '../sources/native-meta-profiles.ts';
import type { SourceFieldCoverage } from './field-coverage.ts';

// Per-source retrieval freshness shared by every workspace page. It only restates saved provenance: a source's
// Retrieval time is never replaced by page build, file, as-of, coverage or latest-message times.
// Combined saves keep every constituent retrieval time.
interface FreshnessSource {
  source: string;
  family: 'text-messages' | 'email' | 'whatsapp' | 'groupme' | MuseRecency['source'] | 'facebook-photos' | 'google-photos' |
    'contacts-csv' | 'google-people' | 'google-sheets' | 'other';
  round?: number;
  label: string;
  retrievedAt: string | null;
  usable?: boolean;
  hasFailedSave?: boolean;
  viaMuse?: boolean;
  asOf: string | null;
  coverage: { start: string | null; end: string | null; completeness: string; basis: string };
  // Separately retrieved constituents (merged batches or combined snapshot sources), present only when there are several.
  retrievals?: { label: string; retrievedAt: string | null; usable?: boolean }[];
  savedCount?: { value: number; unit: 'contact' | 'email record' | 'text record' | 'chat record' };
  // Build-time raw-versus-chart critical-field counts, shown in the card's technical details; not saved provenance.
  fieldCoverage?: readonly SourceFieldCoverage[];
}

interface DashboardSourcesOptions {
  snapshot: ContactSnapshot;
  observations: Observations | null;
  muse: MuseRecency[];
  nativeMeta?: readonly Pick<NativeMetaInput, 'profile' | 'source' | 'retrievedAt' | 'builtAt'>[];
  photoRounds: { retrievedAt: string; observedAt?: string | null }[];
  gmail?: ConnectionOptions['gmail'];
  googlePhotos?: ConnectionOptions['googlePhotos'];
}

function dashboardSources({ snapshot, observations, muse, nativeMeta = [], photoRounds, gmail, googlePhotos }: DashboardSourcesOptions): FreshnessSource[] {
  const unknown: FreshnessSource['coverage'] = { start: null, end: null, completeness: 'unknown', basis: 'Scope unknown' };
  const partial = { ...unknown, completeness: 'partial', basis: 'Bounded snapshot; incomplete coverage' };
  // Merged or combined Messages saves keep each batch's own retrieval time; the newest never stands for all of them.
  const inGroup = new Map<number, number>();
  const retrievals = (observations?.batches?.length ?? 0) > 1 ? observations.batches.map((batch, index) => {
    if (batch.sourceGroup === undefined) return { label: `Saved batch ${index + 1}`, retrievedAt: batch.retrievedAt };
    inGroup.set(batch.sourceGroup, (inGroup.get(batch.sourceGroup) ?? 0) + 1);
    return { label: `Messages source ${batch.sourceGroup}, batch ${inGroup.get(batch.sourceGroup)}`, retrievedAt: batch.retrievedAt };
  }) : null;
  const contactFamily = snapshot.sheet ? 'google-sheets' :
    snapshot.connector === 'google-contacts-csv-snapshot-v1' ? 'contacts-csv' : 'google-people';
  return [
    { source: snapshot.source, family: contactFamily, label: snapshot.sheet ? 'Selected Sheet snapshot (offline; not live sync)' :
      snapshot.connector === 'google-contacts-csv-snapshot-v1' ? 'Contacts CSV' : 'Google People snapshot',
      retrievedAt: snapshot.sheet ? snapshot.sheet.retrievedAt : snapshot.exportedAt ?? null,
      asOf: snapshot.sheet ? snapshot.sheet.asOf : snapshot.exportedAt ?? null, coverage: unknown,
      savedCount: { value: snapshot.contacts.length, unit: 'contact' } },
    ...(observations ? [{ source: 'text-messages', family: 'text-messages' as const, label: observations.sourceGroups ?
      `Google Messages (${observations.sourceGroups.length} separate snapshot sources)` : 'Google Messages',
      retrievedAt: observations.retrievedAt ?? null, asOf: observations.period.asOf,
      coverage: observations.coverage ?? unknown, ...(retrievals ? { retrievals } : {}),
      savedCount: { value: observations.messages.length, unit: 'text record' as const } }] : []),
    ...muse.map((source): FreshnessSource => ({ source: source.source, family: source.source, viaMuse: true,
      label: source.source === 'messenger' ? 'Messenger via Muse' : 'Instagram via Muse',
      retrievedAt: source.retrievedAt, asOf: null, savedCount: { value: source.records.length, unit: 'chat record' },
      coverage: { ...partial, basis: source.requestedPeriod ? `Requested period: ${source.requestedPeriod}; native coverage unverified` : partial.basis } })),
    ...nativeMeta.map((source): FreshnessSource => ({ source: nativeProjectionName(source.profile).slice(0, -'.json'.length), family: source.source,
      label: source.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE ? 'Messenger via Facebook Accounts Center' : NATIVE_EXPORT_LABELS[source.source],
      retrievedAt: source.retrievedAt, asOf: null,
      coverage: { ...partial, basis: 'Saved native export imported by a protected run; export completeness unverified' } })),
    ...(gmail ? [{ source: 'email', family: 'email' as const, label: 'Gmail', retrievedAt: gmail.retrievedAt ?? null,
      asOf: gmail.asOf ?? null, coverage: gmail.coverage,
      savedCount: { value: gmail.observations.length, unit: 'email record' as const } }] : []),
    ...photoRounds.map(({ retrievedAt, observedAt }, index) => {
      const round = index + 1;
      return { source: `facebook-photos-${round}`, family: 'facebook-photos' as const, round,
        label: `Facebook photos round ${round}`, retrievedAt, asOf: observedAt ?? null, coverage: partial };
    }),
    ...(googlePhotos ? [{ source: 'google-photos', family: 'google-photos' as const, label: 'Google photos',
      retrievedAt: googlePhotos.retrievedAt ?? null, asOf: googlePhotos.observedAt, coverage: partial }] : [])
  ];
}

// Display groupings, counts, and usability do not change the saved provenance.
const sourceProvenance = ({ family, round, usable, hasFailedSave, viaMuse, fieldCoverage, savedCount, retrievals, ...source }: FreshnessSource) =>
  ({ ...source, ...(retrievals && { retrievals: retrievals.map(({ label, retrievedAt }) => ({ label, retrievedAt })) }) });

export { dashboardSources, sourceProvenance };
export type { FreshnessSource };
