import { escape } from '../core/lib.ts';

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

const knownTimes = (source: FreshnessSource) => (source.retrievals ?? [{ label: source.label, retrievedAt: source.retrievedAt }])
  .flatMap(row => row.retrievedAt ? [row.retrievedAt] : []).sort();

// Header strip on every page: one chip per source, never a single newest time standing for everything.
function freshnessStrip(sources: FreshnessSource[], builtAt: string, timeZone: string): string {
  const chips = sources.map(source => {
    const times = knownTimes(source), parts = source.retrievals?.length ?? 1;
    const missing = (source.retrievals ?? [source]).filter(row => !row.retrievedAt).length;
    const when = !times.length ? '<span class="fresh-unknown">retrieval date unknown</span>' :
      parts > 1 ? `${parts} saves, oldest ${ageSpan(times[0], builtAt)}, newest ${ageSpan(times.at(-1), builtAt)}` +
        (missing ? `, ${missing} undated` : '') : ageSpan(times[0], builtAt);
    return `<li><a class="fresh-chip${times.length ? '' : ' unknown'}" href="sources.html#source-${escape(source.source)}">` +
      `<strong>${escape(source.label.replace(/ \([^)]*\)$/, ''))}</strong> ${when}</a></li>`;
  }).join('');
  return `<section class="freshness-strip" aria-label="Data freshness"><span class="strip-title">Last retrieved</span>
<ul>${chips}</ul><p class="strip-note"><span data-age-reference>Ages are measured from when this page was built.</span>
Page built ${escape(formatInstant(builtAt, timeZone))}; building a page does not collect new data. <a href="sources.html">Source details</a></p></section>`;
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
    const parts = lineage ? `<ul class="lineage">${lineage.map(row => `<li>${escape(row.label)}: ${row.retrievedAt ?
      `${escape(formatInstant(row.retrievedAt, timeZone))} (${ageSpan(row.retrievedAt, builtAt)})` : 'retrieval date unknown'}</li>`).join('')}</ul>` : '';
    return `<article class="fresh-card${times.length ? '' : ' unknown'}" id="source-${escape(source.source)}" aria-labelledby="source-${escape(source.source)}-title">
<h3 id="source-${escape(source.source)}-title">${escape(source.label)}</h3>${headline}${parts}
<p>${escape(coverageWords(source.coverage.completeness))}${source.asOf ? ` Source data as of ${escape(formatInstant(source.asOf, timeZone))}.` : ''}</p>
<details><summary>Technical details</summary>
<small>Last pulled: ${escape(source.retrievedAt ?? 'Unknown')}</small>
<small>As-of: ${escape(source.asOf ?? 'Unknown')}</small>
<small>Coverage: ${escape(source.coverage.completeness)}; ${escape(source.coverage.start ?? 'Unknown')} to ${escape(source.coverage.end ?? 'Unknown')} (end exclusive)</small>
<small>${escape(source.coverage.basis)}</small></details></article>`;
  }).join('');
}

const FRESHNESS_STYLE = `.freshness-strip{max-width:1300px;margin:auto;padding:10px 32px 12px;display:flex;flex-wrap:wrap;gap:6px 12px;align-items:baseline;border-bottom:1px solid #e3ddd4;font-size:var(--text-small);line-height:var(--leading-small)}
.strip-title{font-weight:700}.freshness-strip ul{display:flex;flex-wrap:wrap;gap:6px 8px;list-style:none;margin:0;padding:0}
.fresh-chip{display:inline-block;padding:4px 10px;border-radius:14px;background:#eef1ea;color:#2f4a39;text-decoration:none;border:1px solid #d9e0d3}
.fresh-chip:hover{text-decoration:underline}.fresh-chip.unknown,.fresh-card.unknown{background:#fbf1e4;border-color:#e6cfae;color:#6a4b1f}
.fresh-unknown{font-weight:650}.strip-note{flex-basis:100%;margin:0;color:var(--muted)}
.fresh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px}
.fresh-card{background:#fffdf9;border:1px solid #e5dfd6;border-radius:14px;padding:18px}.fresh-card h3{font-size:var(--text-title)}
.fresh-when{font-size:17px;font-weight:650;margin:8px 0 2px}.fresh-when.unknown{color:#7a4f12}.fresh-exact{margin:0 0 8px;color:var(--fg)}
.lineage{padding-left:18px;font-size:var(--text-small)}.fresh-card details small{overflow-wrap:anywhere}
@media(max-width:900px){.freshness-strip{padding:10px 18px}}`;

export { FRESHNESS_SCRIPT, FRESHNESS_STYLE, displayZone, formatInstant, relativeAge, freshnessStrip, freshnessCards, coverageWords };
export type { FreshnessSource };
