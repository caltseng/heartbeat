import { escape } from '../core/lib.ts';
import { isTimeZone } from '../core/period.ts';
import type { FreshnessSource } from '../model/source-coverage.ts';
import { IMPORT_GUIDE, IMPORT_INTRO } from './import-guide.ts';
import { fieldCoverageDetails } from '../model/field-coverage.ts';

// One relative-age phrase, shared verbatim by the build (Node) and the browser so both say the same thing.
const RELATIVE_AGE_SOURCE = `function relativeAge(ms,suffix){
if(!Number.isFinite(ms))return 'at an unknown time';if(ms<0)return 'later than the reference time (check the clock)';
const plural=(n,unit)=>n+' '+unit+(n===1?'':'s')+suffix;const minutes=Math.floor(ms/60000);
if(minutes<1)return 'less than a minute'+suffix;if(minutes<60)return plural(minutes,'minute');
const hours=Math.floor(minutes/60);if(hours<48)return plural(hours,'hour');const days=Math.floor(hours/24);
if(days<60)return plural(days,'day');const months=Math.floor(days/30.4375);if(months<24)return plural(months,'month');
return plural(Math.floor(days/365.25),'year');}`;
const relativeAge = new Function(`${RELATIVE_AGE_SOURCE};return relativeAge;`)() as (ms: number, suffix: string) => string;

// Fixed browser program: re-expresses each saved retrieval time against this device's clock when the page is opened.
// It reads only data attributes, never refreshes or contacts any source.
const FRESHNESS_SCRIPT = `${RELATIVE_AGE_SOURCE}
const now=Date.now();
for(const el of document.querySelectorAll('[data-age]')){el.textContent=relativeAge(now-Date.parse(el.dataset.age),' ago');}
for(const el of document.querySelectorAll('[data-age-reference]')){el.textContent='Ages use this device\\u2019s clock; opening a page does not refresh any data.';}
`;

function displayZone(timeZone: string | null | undefined): string {
  return isTimeZone(timeZone) ? timeZone : 'UTC';
}

// Human-readable date and time with an explicit time zone, e.g. "Dec 1, 2026, 6:00 PM UTC".
function formatInstant(value: string, timeZone: string, seconds = false): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric',
    minute: '2-digit', ...(seconds && { second: '2-digit' }), timeZoneName: 'short' }).format(date);
}

function formatDay(value: string, timeZone = 'UTC'): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' :
    new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'medium' }).format(date);
}

// Age relative to the page build time; the browser script replaces it with an age against the viewer's clock.
function ageSpan(retrievedAt: string, builtAt: string): string {
  return `<span data-age="${escape(retrievedAt)}">${escape(relativeAge(Date.parse(builtAt) - Date.parse(retrievedAt),
    ' before this page was built'))}</span>`;
}

const COVERAGE_WORDS: Record<string, string> = {
  complete: 'Complete for the period it covers.',
  partial: 'Partial: only what was captured is included, so some data is likely missing.',
  unknown: 'Coverage unknown: there is no saved evidence of what this includes.'
};
const coverageWords = (completeness: string) => COVERAGE_WORDS[completeness] ?? COVERAGE_WORDS.unknown;
const coverageMarker = (completeness: string) => completeness === 'complete' ? '✓' : completeness === 'partial' ? '!' : '?';
const coverageStatus = (completeness: string) => completeness === 'complete' ? 'Coverage complete for documented period' :
  completeness === 'partial' ? 'Coverage partial' : 'Coverage unknown';

const contactsIcon = `<circle cx="16" cy="10" r="5" fill="#4285f4"/><path d="M6 28a10 10 0 0 1 20 0Z" fill="#34a853"/>`;
const genericIcon = `<rect x="5" y="5" width="22" height="22" rx="4" fill="none" stroke="#66736c" stroke-width="2.5"/>
<path d="M10 11h12M10 16h12M10 21h7" stroke="#66736c" stroke-width="2.5" stroke-linecap="round"/>`;

const SOURCE_FAMILIES = {
  'text-messages': { label: 'Google Messages', optional: true,
    icon: `<path d="M5 6h22v16H15l-7 5v-5H5z" fill="none" stroke="#4285f4" stroke-width="2.5" stroke-linejoin="round"/>
<circle cx="11" cy="14" r="1.5" fill="#4285f4"/><circle cx="16" cy="14" r="1.5" fill="#4285f4"/><circle cx="21" cy="14" r="1.5" fill="#4285f4"/>` },
  email: { label: 'Gmail', optional: true,
    icon: `<rect x="4" y="7" width="24" height="18" rx="3" fill="none" stroke="#c5221f" stroke-width="2.5"/>
<path d="m6 9 10 8 10-8" fill="none" stroke="#4285f4" stroke-width="2.5"/><path d="m6 23 7-6m13 6-7-6" fill="none" stroke="#34a853" stroke-width="2.5"/>` },
  messenger: { label: 'Messenger', detailLabel: 'Messenger via Muse', optional: true,
    icon: `<path d="M16 3C8.8 3 3 8.3 3 15c0 3.7 1.8 7 4.7 9.1L7 29l5.1-2.7c1.2.4 2.5.6 3.9.6 7.2 0 13-5.3 13-11.9S23.2 3 16 3Z" fill="#1877f2"/>
<path d="m8 18 6-7 4 4 6-4-6 7-4-4-6 4Z" fill="#fff"/>` },
  instagram: { label: 'Instagram', detailLabel: 'Instagram via Muse', optional: true,
    icon: `<rect x="4" y="4" width="24" height="24" rx="7" fill="none" stroke="#a83c83" stroke-width="2.5"/>
<circle cx="16" cy="16" r="5.5" fill="none" stroke="#e14b66" stroke-width="2.5"/><circle cx="23" cy="9" r="1.7" fill="#f2a33a"/>` },
  whatsapp: { label: 'WhatsApp', optional: true,
    icon: `<path d="M6 23 4 29l6-2A12 12 0 1 0 6 23Z" fill="#187b48"/><path d="m11 11 3 3-1 2 3 3 2-1 3 3c-3 4-12-5-10-10Z" fill="#fff"/>` },
  groupme: { label: 'GroupMe', optional: true,
    icon: `<path d="M5 6h22v16H15l-7 5v-5H5z" fill="#0b72a8"/><path d="M13 9v10M19 9v10M10 12h12M10 16h12" stroke="#fff" stroke-width="2"/>` },
  'facebook-photos': { label: 'Facebook photos', optional: true,
    icon: `<path d="M19 29V17h4l.6-4H19v-2.5c0-1.2.4-2 2.2-2H24V5.1c-.5-.1-2-.2-3.8-.2-3.7 0-6.2 2.3-6.2 6.4V13H10v4h4v12h5Z" fill="#1877f2"/>` },
  'google-photos': { label: 'Google Photos', detailLabel: 'Google photos', optional: true,
    icon: `<path d="M16 15 7 6a5 5 0 0 1 9 3v6Z" fill="#4285f4"/><path d="m17 16 9-9a5 5 0 0 1-3 9h-6Z" fill="#ea4335"/>
<path d="m16 17 9 9a5 5 0 0 1-9-3v-6Z" fill="#fbbc04"/><path d="m15 16-9 9a5 5 0 0 1 3-9h6Z" fill="#34a853"/>` },
  'contacts-csv': { label: 'Contacts CSV', icon: contactsIcon },
  'google-people': { label: 'Google People', icon: contactsIcon },
  'google-sheets': { label: 'Selected Sheet snapshot', icon: genericIcon },
  other: { icon: genericIcon }
};

function sourceIcon(family: FreshnessSource['family']): string {
  return `<svg class="source-icon" viewBox="0 0 32 32" aria-hidden="true" focusable="false">${SOURCE_FAMILIES[family].icon}</svg>`;
}

const knownTimes = (source: FreshnessSource) => (source.retrievals ?? [source])
  .flatMap(row => row.retrievedAt && Number.isFinite(Date.parse(row.retrievedAt)) ? [row.retrievedAt] : [])
  .sort((a, b) => Date.parse(a) - Date.parse(b));

function freshnessSummary(sources: FreshnessSource[], builtAt: string, href = 'sources.html'): string {
  const times = sources.flatMap(knownTimes).sort((a, b) => Date.parse(a) - Date.parse(b));
  const hasUndated = sources.some(source => (source.retrievals ?? [source]).some(row => !row.retrievedAt));
  const age = times.length ? ` · oldest ${hasUndated ? 'dated save ' : ''}${ageSpan(times[0], builtAt)}` :
    sources.length ? ' · retrieval dates unknown' : '';
  return `<p class="source-summary">${sources.length ? `Data from ${sources.length} source${sources.length === 1 ? '' : 's'}` : 'No saved sources'}${age} · <a href="${href}">Data sources</a></p>`;
}

// Prominent per-source cards for the Data sources page; exact provenance stays available as secondary details.
function freshnessCards(sources: FreshnessSource[], builtAt: string, timeZone: string, notes: Record<string, string> = {}): string {
  return sources.map(source => {
    const times = knownTimes(source), lineage = source.retrievals ?? null;
    const headline = !times.length ? '<p class="fresh-when unknown">Retrieval date unknown</p><p class="muted">No saved evidence of when this data was collected. It is not treated as current.</p>' :
      lineage ? `<p class="fresh-when">Retrieved in ${lineage.length} separate saves: newest ${ageSpan(times.at(-1), builtAt)}, oldest ${ageSpan(times[0], builtAt)}${
        lineage.length > times.length ? `; ${lineage.length - times.length} with retrieval date unknown` : ''}</p>
<p class="fresh-exact">${escape(formatInstant(times[0], timeZone))} to ${escape(formatInstant(times.at(-1), timeZone))}</p>
<p class="muted">Not all of it was retrieved on the newest date.</p>` :
        `<p class="fresh-when">Last retrieved: ${ageSpan(times[0], builtAt)}</p><p class="fresh-exact"><time datetime="${escape(times[0])}">${escape(formatInstant(times[0], timeZone))}</time>${notes[source.source] ? ` ${escape(notes[source.source])}` : ''}</p>`;
    const parts = lineage ? `<p>Each separately captured save:</p><ul class="lineage">${lineage.map(row => `<li>${escape(row.label)}: ${row.retrievedAt ?
      `${escape(formatInstant(row.retrievedAt, timeZone))} (${ageSpan(row.retrievedAt, builtAt)})` : 'retrieval date unknown'}</li>`).join('')}</ul>` : '';
    const completeness = source.coverage.completeness;
    const marker = coverageMarker(completeness);
    return `<article class="fresh-card${times.length ? '' : ' unknown'}" id="source-${escape(source.source)}" aria-labelledby="source-${escape(source.source)}-title">
<h3 id="source-${escape(source.source)}-title">${sourceIcon(source.family)}<span>${escape(source.label)}</span></h3>${headline}
<p class="fresh-card-status"><span class="status-mark" aria-hidden="true">${marker}</span>${escape(coverageStatus(completeness))}</p>
<p>${escape(coverageWords(completeness))}${source.asOf ? ` Source data as of ${escape(formatInstant(source.asOf, timeZone))}.` : ''}</p>
<details><summary>${lineage ? 'Save history and technical details' : 'Technical details'}</summary>${parts}
<small>Coverage window: ${escape(source.coverage.start ? formatInstant(source.coverage.start, timeZone) : 'Unknown')} to ${escape(source.coverage.end ? formatInstant(source.coverage.end, timeZone) : 'Unknown')} (end exclusive)</small>
<small>${escape(source.coverage.basis)}</small>${source.fieldCoverage ? fieldCoverageDetails(source.fieldCoverage) : ''}</details></article>`;
  }).join('');
}

function importSourceSection(sources: FreshnessSource[], builtAt: string, timeZone: string, notes?: Record<string, string>): string {
  const family = (source: FreshnessSource) => source.viaMuse ? 'muse' : source.family;
  const guideIds = new Set(IMPORT_GUIDE.map(guide => guide.id));
  const cards = IMPORT_GUIDE.map(guide => {
    const evidence = sources.filter(source => family(source) === guide.id);
    const usable = evidence.filter(source => source.usable !== false);
    const latest = usable.flatMap(knownTimes).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);
    const complete = usable.length > 0 && usable.length === evidence.length &&
      usable.every(source => source.coverage.completeness === 'complete');
    const status = !usable.length ? 'Missing' : complete ? 'Complete' : 'Partial';
    const gap = !usable.length ? (evidence.length ? 'No saved import could be used.' : 'No import is saved for this source.') :
      complete ? 'Nothing is known to be missing within the recorded period.' : guide.gap;
    const iconFamily = guide.id === 'muse' ? 'other' : guide.id;
    return `<article class="fresh-card${latest ? '' : ' unknown'}" id="source-${guide.id}" aria-labelledby="source-${guide.id}-title">
<h3 id="source-${guide.id}-title">${sourceIcon(iconFamily)}<span>${escape(guide.name)}</span></h3>
<p>${escape(guide.contribution)}</p>
<p class="fresh-when">${latest ? `Last updated <time datetime="${escape(latest)}">${escape(formatDay(latest, timeZone))}</time>` :
    usable.length ? 'Last updated: Unknown' : 'Never imported'}</p>
<p class="fresh-card-status"><strong>${status}</strong></p><p>${escape(gap)}</p>
<ol class="import-steps">${guide.steps.map(step => `<li>${escape(step).replace(/`([^`]+)`/g, '<code>$1</code>')}</li>`).join('')}</ol>
${evidence.length ? `<details><summary>Technical details</summary>${evidence.map(source => {
      const retrievalDate = (stamp: string | null) => stamp ?
        `${escape(formatInstant(stamp, timeZone))} (${ageSpan(stamp, builtAt)})` : 'retrieval date unknown';
      return `${source.retrievals ?
        `<small>${escape(source.label)}</small><ul class="lineage">${source.retrievals.map(row =>
          `<li>${escape(row.label)}: ${retrievalDate(row.retrievedAt)}</li>`).join('')}</ul>` :
        `<small>${escape(source.label)}: ${retrievalDate(source.retrievedAt)}</small>`}
<small>Coverage window: ${escape(source.coverage.start ? formatInstant(source.coverage.start, timeZone) : 'Unknown')} to ${escape(source.coverage.end ? formatInstant(source.coverage.end, timeZone) : 'Unknown')} (end exclusive)</small>
<small>${escape(source.coverage.basis)}${source.asOf ? ` Source data as of ${escape(formatInstant(source.asOf, timeZone))}.` : ''}</small>`;
    }).join('')}</details>` : ''}</article>`;
  }).join('');
  const other = sources.filter(source => !guideIds.has(family(source)));
  return `<section class="panel" id="data-sources"><h2>Import by source</h2>
<p>${escape(IMPORT_INTRO)} <a href="https://github.com/caltseng/heartbeat/blob/main/docs/import-data.md">Read the import guide</a>.</p>
<div class="fresh-grid">${cards}</div>
${other.length ? `<details><summary>Technical details: other saved sources</summary><div class="fresh-grid">${freshnessCards(other, builtAt, timeZone, notes)}</div></details>` : ''}
</section>`;
}

const FRESHNESS_STYLE = `.fresh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:8px}
.import-steps{padding-left:22px;overflow-wrap:anywhere}.import-steps li+li{margin-top:6px}
.fresh-card .source-icon{width:26px;height:26px;flex:none}
.fresh-card-status{display:flex;align-items:flex-start;gap:6px;font-size:var(--text-caption);line-height:1.35;color:#46524c;overflow-wrap:anywhere}
.status-mark{display:inline-grid;place-items:center;flex:none;width:17px;height:17px;border:1px solid #9aa59e;border-radius:50%;font-weight:750;font-size:11px;line-height:1}
.fresh-card{background:#fffdf9;border:1px solid #e5dfd6;border-radius:14px;padding:18px;min-width:0}.fresh-card h3{display:flex;align-items:center;gap:10px;font-size:var(--text-title);overflow-wrap:anywhere}.fresh-card h3 span{min-width:0}
.fresh-when{font-size:17px;font-weight:650;margin:8px 0 2px;overflow-wrap:anywhere}.fresh-when.unknown{color:#6a4b1f}.fresh-exact{margin:0 0 8px;color:var(--fg);overflow-wrap:anywhere}
.fresh-card-status{margin:10px 0 4px}.lineage{padding-left:18px;font-size:var(--text-small);overflow-wrap:anywhere}.fresh-card details small{overflow-wrap:anywhere}
.field-coverage{border-collapse:collapse;font-size:var(--text-small);margin-top:8px}.field-coverage caption{text-align:left;font-weight:650}.field-coverage th,.field-coverage td{padding:2px 6px;text-align:left}
.fresh-card details{margin:12px 0 0}.fresh-card details>small{margin-top:5px}.fresh-card.unknown{border-color:#c7b895}`;

export { FRESHNESS_SCRIPT, FRESHNESS_STYLE, displayZone, formatDay, formatInstant, relativeAge, freshnessSummary, freshnessCards, coverageWords, importSourceSection };
