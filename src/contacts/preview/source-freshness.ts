import { escape } from '../core/lib.ts';

// Per-source retrieval freshness shared by every workspace page. It only restates saved provenance: a source's
// retrieval time is never replaced by page build, file, as-of, coverage or latest-message times, and no "fresh"
// threshold exists. Combined saves keep every constituent retrieval time.
interface FreshnessSource {
  source: string;
  family: keyof typeof SOURCE_FAMILIES;
  round?: number;
  label: string;
  retrievedAt: string | null;
  asOf: string | null;
  coverage: { start: string | null; end: string | null; completeness: string; basis: string };
  // Separately retrieved constituents (merged batches or combined snapshot sources), present only when there are several.
  retrievals?: { label: string; retrievedAt: string | null }[];
}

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
  try {
    if (timeZone) { new Intl.DateTimeFormat('en-US', { timeZone }); return timeZone; }
  } catch { /* fall through to UTC */ }
  return 'UTC';
}

// Human-readable date and time with an explicit time zone, e.g. "Dec 1, 2026, 6:00 PM UTC".
function formatInstant(value: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric',
    minute: '2-digit', timeZoneName: 'short' }).format(date);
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

// Family and round are presentation data, not part of the saved provenance.
const sourceProvenance = ({ family, round, ...source }: FreshnessSource) => source;

const knownTimes = (source: FreshnessSource) => (source.retrievals ?? [{ label: source.label, retrievedAt: source.retrievedAt }])
  .flatMap(row => row.retrievedAt ? [row.retrievedAt] : []).sort();

function freshnessStrip(sources: FreshnessSource[], builtAt: string, disclosure = false): string {
  const tiles = sources.map(source => {
    const times = knownTimes(source), retrievals = source.retrievals;
    const missing = (source.retrievals ?? [source]).filter(row => !row.retrievedAt).length;
    const when = !times.length ? '<strong class="fresh-tile-age unknown">Retrieval date unknown</strong>' :
      retrievals && retrievals.length > 1 ? `<strong class="fresh-tile-age">${retrievals.length} separate saves</strong>
<span class="fresh-tile-detail">Oldest ${ageSpan(times[0], builtAt)} · newest ${ageSpan(times.at(-1), builtAt)}${missing ? ` · ${missing} undated` : ''}</span>` :
        `<strong class="fresh-tile-age">${ageSpan(times[0], builtAt)}</strong>`;
    const completeness = source.coverage.completeness;
    const marker = completeness === 'complete' ? '✓' : completeness === 'partial' ? '!' : '?';
    const label = source.family === 'other' ? source.label : SOURCE_FAMILIES[source.family].label;
    const name = source.round === undefined ? label : `${label} · round ${source.round}`;
    return `<li><a class="fresh-tile" href="sources.html#source-${escape(source.source)}">
${sourceIcon(source.family)}<strong class="fresh-tile-name">${escape(name)}</strong>${when}
<span class="fresh-tile-status"><span class="status-mark" aria-hidden="true">${marker}</span>${escape(coverageStatus(completeness))}</span></a></li>`;
  }).join('');
  const detailsLink = '<a href="sources.html">All source details</a>';
  const board = `<ul class="fresh-grid">${tiles}</ul><p class="strip-note"><span data-age-reference>Ages are measured from when this page was built.</span></p>`;
  return `<section class="freshness-strip" aria-label="Source status">
${disclosure ? `<details class="freshness-disclosure"><summary>Source status (${sources.length})</summary>
<div class="freshness-heading">${detailsLink}</div>${board}</details>` :
    `<div class="freshness-heading"><strong>Source status</strong>${detailsLink}</div>${board}`}</section>`;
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
    const marker = completeness === 'complete' ? '✓' : completeness === 'partial' ? '!' : '?';
    return `<article class="fresh-card${times.length ? '' : ' unknown'}" id="source-${escape(source.source)}" aria-labelledby="source-${escape(source.source)}-title">
<h3 id="source-${escape(source.source)}-title">${sourceIcon(source.family)}<span>${escape(source.label)}</span></h3>${headline}
<p class="fresh-card-status"><span class="status-mark" aria-hidden="true">${marker}</span>${escape(coverageStatus(completeness))}</p>
<p>${escape(coverageWords(completeness))}${source.asOf ? ` Source data as of ${escape(formatInstant(source.asOf, timeZone))}.` : ''}</p>
<details><summary>${lineage ? 'Save history and technical details' : 'Technical details'}</summary>${parts}
<small>Last pulled: ${escape(source.retrievedAt ?? 'Unknown')}</small>
<small>As-of: ${escape(source.asOf ?? 'Unknown')}</small>
<small>Coverage: ${escape(source.coverage.completeness)}; ${escape(source.coverage.start ?? 'Unknown')} to ${escape(source.coverage.end ?? 'Unknown')} (end exclusive)</small>
<small>${escape(source.coverage.basis)}</small></details></article>`;
  }).join('');
}

const FRESHNESS_STYLE = `.freshness-strip{max-width:1300px;margin:auto;padding:12px 32px 14px;border-bottom:1px solid #e3ddd4;font-size:var(--text-small);line-height:var(--leading-small)}
.freshness-disclosure{margin:0}.freshness-disclosure>summary{width:fit-content;padding:13px 0}
.freshness-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}
.freshness-heading a{font-size:var(--text-caption);font-weight:650}.fresh-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:8px;list-style:none;margin:0;padding:0}
.fresh-tile{display:grid;grid-template-columns:28px minmax(0,1fr);grid-template-rows:auto auto 1fr;align-content:start;gap:4px 9px;min-height:122px;padding:11px 12px;border:1px solid #d9e0d3;border-radius:12px;background:#fffdf9;color:var(--fg);text-decoration:none}
.fresh-tile:hover{border-color:#9da99c;background:#f8f8f3}.fresh-tile:focus-visible{outline:3px solid #cc624f;outline-offset:2px}
.source-icon{width:26px;height:26px;flex:none}.fresh-tile>.source-icon{grid-row:1/3}.fresh-tile-name{min-width:0;align-self:center;font-size:var(--text-small);line-height:1.25;overflow-wrap:anywhere}
.fresh-tile-age{grid-column:1/-1;font-size:15px;line-height:1.3;overflow-wrap:anywhere}.fresh-tile-age [data-age]{font-weight:750}
.fresh-tile-age.unknown{font-weight:750}.fresh-tile-detail{grid-column:1/-1;overflow-wrap:anywhere}
.fresh-tile-status,.fresh-card-status{display:flex;align-items:flex-start;gap:6px;font-size:var(--text-caption);line-height:1.35;color:#46524c;overflow-wrap:anywhere}
.fresh-tile-status{grid-column:1/-1;align-self:end;margin-top:3px}.status-mark{display:inline-grid;place-items:center;flex:none;width:17px;height:17px;border:1px solid #9aa59e;border-radius:50%;font-weight:750;font-size:11px;line-height:1}
.strip-note{margin:8px 0 0;color:var(--muted);font-size:var(--text-caption)}
.fresh-grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))}
.fresh-card{background:#fffdf9;border:1px solid #e5dfd6;border-radius:14px;padding:18px;min-width:0}.fresh-card h3{display:flex;align-items:center;gap:10px;font-size:var(--text-title);overflow-wrap:anywhere}.fresh-card h3 span{min-width:0}
.fresh-when{font-size:17px;font-weight:650;margin:8px 0 2px;overflow-wrap:anywhere}.fresh-when.unknown{color:#6a4b1f}.fresh-exact{margin:0 0 8px;color:var(--fg);overflow-wrap:anywhere}
.fresh-card-status{margin:10px 0 4px}.lineage{padding-left:18px;font-size:var(--text-small);overflow-wrap:anywhere}.fresh-card details small{overflow-wrap:anywhere}
.fresh-card details{margin:12px 0 0}.fresh-card details>small{margin-top:5px}.fresh-card.unknown{border-color:#c7b895}
@media(max-width:900px){.freshness-strip{padding:10px 18px}}
@media(max-width:600px){.freshness-strip .fresh-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.fresh-tile{grid-template-columns:24px minmax(0,1fr);min-height:130px;padding:9px;gap:4px 7px}.fresh-tile .source-icon{width:23px;height:23px}}
@media(max-width:340px){.freshness-strip{padding:10px 14px}.freshness-strip .fresh-grid{gap:6px}.fresh-tile{padding:8px;grid-template-columns:21px minmax(0,1fr);gap:4px 6px}.fresh-tile .source-icon{width:20px;height:20px}.fresh-tile-name{font-size:var(--text-caption)}}`;

export { FRESHNESS_SCRIPT, FRESHNESS_STYLE, SOURCE_FAMILIES, displayZone, formatInstant, relativeAge, freshnessStrip, freshnessCards, coverageWords, sourceProvenance };
export type { FreshnessSource };
