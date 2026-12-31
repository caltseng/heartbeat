import type { ContactSnapshot } from './contact-data.ts';
import type { ConnectionOptions } from './connection-types.ts';
import { compareMuseInstants, type Observations, type MuseRecency } from '../links/messages-observations.ts';
import { NATIVE_EXPORT_LABELS, type NativeMetaInput } from '../links/native-meta-inputs.ts';
import { nativeProjectionName } from '../protected/run-request.ts';
import { hasConfirmedGmailAccount } from '../sources/gmail-metadata.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE } from '../sources/native-meta-profiles.ts';
import type { SourceFieldCoverage } from './field-coverage.ts';

type DayRange = { start: string; end: string };
type DaySpan = [start: number, end: number];
const DAY_MS = 86_400_000;
const dayLabel = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const dayIndex = (value: string) => {
  const day = Date.parse(value) / DAY_MS;
  return Number.isInteger(day) && dayLabel(day) === value ? day : null;
};
const daySpan = (start: string, end: string): DaySpan | null => {
  const a = dayIndex(start), b = dayIndex(end);
  return a !== null && b !== null && a <= b ? [a, b] : null;
};
const dayRange = ([start, end]: DaySpan): DayRange => ({ start: dayLabel(start), end: dayLabel(end) });

function museTextCoverage(muse: readonly MuseRecency[]) {
  const parsed = muse.flatMap((source, index) => {
    if (source.source !== 'text-messages') return [];
    const scans: DaySpan[] = [], gaps: DaySpan[] = [];
    const requestedStarts: number[] = [];
    for (const note of source.gaps) {
      const scan = /^Scanned contiguously backward from (\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d) \([^)]+\) and stopped at \d+ conversations on \2 before reaching (\d{4}-\d\d-\d\d)\.?$/i.exec(note);
      const noData = /^No messages were returned for (\d{4}-\d\d-\d\d) through (\d{4}-\d\d-\d\d)(?: on this device)?\.?$/i.exec(note);
      const bounds = scan && daySpan(scan[2], scan[1]);
      const gap = noData && daySpan(noData[1], noData[2]);
      if (bounds) {
        scans.push(bounds);
        const requested = dayIndex(scan[3]);
        if (requested !== null && requested < bounds[0]) requestedStarts.push(requested);
      }
      if (gap) gaps.push(gap);
    }
    // Unrecognized or conflicting scan notes don't prove that a day was skipped.
    const scanned = scans.length === 1 ? scans[0] : null;
    return [{ index, notes: source.gaps, scanned, gaps, requestedStart: scanned ? requestedStarts[0] : undefined }];
  });
  const files = parsed.map(({ index, notes, scanned, gaps }) => ({ index, notes, scanned: scanned && dayRange(scanned),
    readGaps: gaps.map(dayRange) }));
  // A scan stopping early establishes only the skipped portion of that request, not a gap outside it.
  let shared: DaySpan[] | undefined;
  for (const { scanned, gaps, requestedStart } of parsed) {
    const unavailable: DaySpan[] = [...gaps];
    if (scanned && requestedStart !== undefined) unavailable.push([requestedStart, scanned[0] - 1]);
    const overlaps = shared ? shared.flatMap(([start, end]) => unavailable.flatMap(([left, right]): DaySpan[] =>
      Math.max(start, left) <= Math.min(end, right) ? [[Math.max(start, left), Math.min(end, right)]] : [])) : unavailable;
    shared = [];
    for (const [start, end] of overlaps.sort(([a], [b]) => a - b)) {
      const prior = shared.at(-1);
      if (prior && start <= prior[1] + 1) prior[1] = Math.max(prior[1], end);
      else shared.push([start, end]);
    }
  }
  return { files, sharedReadGaps: (shared ?? []).map(dayRange) };
}

const museSourceNames = (sources: readonly MuseRecency[]) => {
  const counts = new Map<MuseRecency['source'], number>();
  return sources.map(({ source }) => {
    const count = (counts.get(source) ?? 0) + 1;
    counts.set(source, count);
    return `muse-${source}${count === 1 ? '' : `-${count}`}`;
  });
};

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
  museExportDay?: string;
  // Newest Muse export when the source also combines other saves; the 48-hour refresh rule uses it.
  museRetrievedAt?: string;
  asOf: string | null;
  coverage: { start: string | null; end: string | null; completeness: string; basis: string };
  // Separately retrieved constituents (merged batches or combined snapshot sources), present only when there are several.
  retrievals?: { label: string; retrievedAt: string | null; usable?: boolean; superseded?: true }[];
  savedCount?: { value: number; unit: 'contact' | 'email record' | 'text record' | 'chat record' };
  // Build-time raw-versus-chart critical-field counts, shown in the card's technical details; not saved provenance.
  fieldCoverage?: readonly SourceFieldCoverage[];
}

interface DashboardSourcesOptions {
  snapshot: ContactSnapshot;
  observations: Observations | null;
  whatsapp?: ConnectionOptions['whatsapp'];
  muse: MuseRecency[];
  nativeMeta?: readonly Pick<NativeMetaInput, 'profile' | 'source' | 'retrievedAt' | 'builtAt'>[];
  photoRounds: { retrievedAt: string; observedAt?: string | null }[];
  gmail?: ConnectionOptions['gmail'];
  googlePhotos?: ConnectionOptions['googlePhotos'];
}

function dashboardSources({ snapshot, observations, whatsapp, muse, nativeMeta = [], photoRounds, gmail, googlePhotos }: DashboardSourcesOptions): FreshnessSource[] {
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
  const museNames = museSourceNames(muse);
  const multipleTextSaves = muse.filter(source => source.source === 'text-messages').length > 1;
  let textFile = 0;
  const latestWhatsAppBatches = new Set([...(whatsapp?.chats.values() ?? [])]
    .map(({ observations }) => observations.at(-1)?.batch));
  // The newest Drive export is a successful save even when it re-observes nothing or lists no chats.
  const newestWhatsAppReport = whatsapp?.reports.reduce<typeof whatsapp.reports[number] | undefined>((newest, report) =>
    !newest || compareMuseInstants(report.retrievedAt, newest.retrievedAt) > 0 ? report : newest, undefined);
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
    ...(whatsapp ? [{
      source: 'whatsapp', family: 'whatsapp' as const, label: 'WhatsApp',
      retrievedAt: [...whatsapp.batches.map(({ batch }) => batch.retrievedAt), ...whatsapp.reports.map(report => report.retrievedAt)]
        .sort().at(-1) ?? null, asOf: null,
      coverage: { ...partial, basis: whatsapp.reports.length ?
        'Only saved chats, people and dates; activity in Muse gaps is unknown' : 'Only saved chats, participants and dates' },
      retrievals: [...whatsapp.batches.map(({ batch }, index) => ({ label: `Saved batch ${index + 1}`, retrievedAt: batch.retrievedAt,
        ...(!latestWhatsAppBatches.has(batch) && { superseded: true as const }) })),
      // Older Muse files stay chat evidence, but only the newest Drive export answers whether WhatsApp needs a refresh.
      ...whatsapp.reports.map((report, index) => ({ label: `Muse phone file ${index + 1}`, retrievedAt: report.retrievedAt,
        ...(report !== newestWhatsAppReport && { superseded: true as const }) }))],
      ...(newestWhatsAppReport && { museExportDay: newestWhatsAppReport.retrievedDay, museRetrievedAt: newestWhatsAppReport.retrievedAt }),
      savedCount: { value: whatsapp.chats.size, unit: 'chat record' as const }
    }] : []),
    ...muse.flatMap((source, index): FreshnessSource[] => source.source === 'whatsapp' ? [] : [{ source: source.source === 'text-messages' ? museNames[index] : source.source,
      family: source.source, viaMuse: true,
      label: source.source === 'text-messages' ? `Google Messages via Muse${multipleTextSaves ? ` (file ${++textFile})` : ''}` :
        source.source === 'messenger' ? 'Messenger via Muse' : 'Instagram via Muse',
      retrievedAt: source.retrievedAt, asOf: null, savedCount: { value: source.records.length, unit: 'chat record' },
      ...(source.retrievedDay && { museExportDay: source.retrievedDay }),
      coverage: { ...partial, basis: source.requestedPeriod ? `Requested period: ${source.requestedPeriod}; native coverage unverified` : partial.basis } }]),
    ...nativeMeta.map((source): FreshnessSource => ({ source: nativeProjectionName(source.profile).slice(0, -'.json'.length), family: source.source,
      label: source.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE ? 'Messenger via Facebook Accounts Center' : NATIVE_EXPORT_LABELS[source.source],
      retrievedAt: source.retrievedAt, asOf: null,
      coverage: { ...partial, basis: 'Saved native export imported by a protected run; export completeness unverified' } })),
    ...(gmail ? [{ source: 'email', family: 'email' as const, label: 'Gmail', retrievedAt: gmail.retrievedAt ?? null,
      asOf: gmail.asOf ?? null, coverage: gmail.coverage,
      ...(!hasConfirmedGmailAccount(gmail) && { usable: false as const }),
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

function usableRetrievalTimes(source: FreshnessSource) {
  return source.retrievals?.length ? source.retrievals.filter(row => row.usable !== false && !row.superseded)
    .map(row => row.retrievedAt) : [source.retrievedAt];
}

export function newestMuseExports(sources: readonly FreshnessSource[]) {
  const newest = new Map<FreshnessSource['family'], FreshnessSource & { retrievedAt: string; museExportDay: string }>();
  for (const source of sources) {
    const { family, museExportDay } = source, retrievedAt = source.museRetrievedAt ?? source.retrievedAt;
    if (source.usable === false || !museExportDay || !retrievedAt || !Number.isFinite(Date.parse(retrievedAt))) continue;
    const prior = newest.get(family);
    if (!prior || compareMuseInstants(retrievedAt, prior.retrievedAt) > 0) newest.set(family, { ...source, retrievedAt, museExportDay });
  }
  return newest;
}

// Display groupings, counts, and usability do not change the saved provenance.
const sourceProvenance = ({ family, round, usable, hasFailedSave, viaMuse, fieldCoverage, savedCount, retrievals, ...source }: FreshnessSource) =>
  ({ ...source, ...(retrievals && { retrievals: retrievals.map(({ label, retrievedAt }) => ({ label, retrievedAt })) }) });

export { dashboardSources, museSourceNames, museTextCoverage, sourceProvenance, usableRetrievalTimes };
export type { FreshnessSource };
