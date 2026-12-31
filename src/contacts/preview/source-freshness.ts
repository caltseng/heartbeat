import { escape } from '../core/lib.ts';
import { isTimeZone } from '../core/period.ts';
import { fieldCoverageDetails } from '../model/field-coverage.ts';
import { newestMuseExports, usableRetrievalTimes, type FreshnessSource } from '../model/source-coverage.ts';
import { MUSE_REFRESH_AFTER, type CoverageLedger } from './coverage-ledger.ts';
import { IMPORT_GUIDE, IMPORT_INTRO } from './import-guide.ts';
import { sourceCardState, type SourceAttention } from './source-attention.ts';
import { icon } from './workspace-ui.ts';

// One relative-age phrase, shared verbatim by the build (Node) and the browser so both say the same thing.
const RELATIVE_AGE_SOURCE = `function relativeAge(ms,suffix){
if(!Number.isFinite(ms))return 'at an unknown time';if(ms<0)return 'later than the reference time (check the clock)';
const plural=(n,unit)=>n+' '+unit+(n===1?'':'s')+suffix;const minutes=Math.floor(ms/60000);
if(minutes<1)return 'less than a minute'+suffix;if(minutes<60)return plural(minutes,'minute');
const hours=Math.floor(minutes/60);if(hours<48)return plural(hours,'hour');const days=Math.floor(hours/24);
if(days<60)return plural(days,'day');const months=Math.floor(days/30.4375);if(months<24)return plural(months,'month');
return plural(Math.floor(days/365.25),'year');}`;
const relativeAge = new Function(`${RELATIVE_AGE_SOURCE};return relativeAge;`)() as (ms: number, suffix: string) => string;

const FRESHNESS_SCRIPT = `${RELATIVE_AGE_SOURCE}
const now=Date.now();
for(const el of document.querySelectorAll('[data-age]')){el.textContent=relativeAge(now-Date.parse(el.dataset.age),' ago');}
for(const el of document.querySelectorAll('[data-muse-retrieved]')){el.hidden=now-Date.parse(el.dataset.museRetrieved)<=${MUSE_REFRESH_AFTER};}
`;

function displayZone(timeZone: string | null | undefined): string {
  return isTimeZone(timeZone) ? timeZone : 'UTC';
}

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

function ageSpan(retrievedAt: string, builtAt: string): string {
  return `<span data-age="${escape(retrievedAt)}">${escape(relativeAge(Date.parse(builtAt) - Date.parse(retrievedAt),
    ' before this page was built'))}</span>`;
}

const validTime = (stamp: string | null) => stamp && Number.isFinite(Date.parse(stamp));
const sortedTimes = (stamps: string[]) => stamps.filter(validTime).sort((a, b) => Date.parse(a) - Date.parse(b));
const countLabel = (count: number, unit: string) => `${count.toLocaleString('en-US')} ${unit}${count === 1 ? '' : 's'}`;

export function coverageLedgerSection(ledger: CoverageLedger): string {
  const museGuide = `<a class="ui-link" href="${GUIDE_URL}#daily-muse-exports">Daily Muse setup</a>`;
  const details = ledger.sources.map(row => {
    const counts = `Saved chats or threads: ${row.captured ?? 'unknown'}. Total: ${row.known ?? 'unknown'}.`;
    const freshness = row.asOf ? `As of ${escape(formatDay(row.asOf))}${row.route ? ` ${escape(row.route)}` : ''} (${
      row.daysStale === 0 ? 'same day' : `${countLabel(row.daysStale!, 'day')} old`}). ` : 'Date unknown. ';
    const { resolved, unresolved } = row.ownerMisses;
    const muse = row.muse ? row.muse.retrievedAt && row.muse.date ?
      `<p>Newest Muse export: <time datetime="${escape(row.muse.date)}">${escape(formatDay(row.muse.date))}</time>.</p>
<p class="source-next" data-muse-retrieved="${escape(row.muse.retrievedAt)}"${row.muse.stale ? '' : ' hidden'}><strong>Needs refresh.</strong>
Sync the Muse folder from Drive, then run your private refresh. ${museGuide}</p>` :
      `<p>No dated Muse export saved. ${museGuide}</p>` : '';
    const status = { complete: 'Complete', partial: 'Partial', missing: 'Not saved', unknown: 'Coverage unknown' }[row.completeness];
    return `<li><strong>${escape(row.label)}</strong> <span class="coverage-status">${status}</span>
<p>${freshness}${counts}</p>
${muse}
${resolved || unresolved ? `<p>Reported misses: ${resolved} found, ${unresolved} still missing.</p>` : ''}
${row.nextAction ? `<p class="source-next">${escape(row.nextAction)}</p>` : ''}</li>`;
  }).join('');
  return `<section class="source-overview" id="source-coverage"><h2>Source coverage</h2><ul>${details}</ul></section>`;
}

function freshnessSummary(sources: FreshnessSource[], builtAt: string, href = 'sources.html'): string {
  const usable = sources.filter(source => source.usable !== false);
  const newest = newestMuseExports(usable);
  const stamps = [...usable.filter(source => !newest.has(source.family)).flatMap(usableRetrievalTimes),
    ...[...newest.values()].map(row => row.retrievedAt)], times = sortedTimes(stamps);
  const age = times.length ? ` · oldest ${times.length < stamps.length ? 'dated save ' : ''}${ageSpan(times[0], builtAt)}` :
    usable.length ? ' · retrieval dates unknown' : '';
  return `<p class="source-summary">${usable.length ? `Data from ${countLabel(usable.length, 'source')}` : 'No saved sources'}${age} · <a class="ui-link" href="${href}">Sources</a></p>`;
}

type SourceCard = {
  attention: SourceAttention;
  latest: string | null;
  evidence: FreshnessSource[];
  usable: FreshnessSource[];
  guide?: typeof IMPORT_GUIDE[number];
};

function sourceCards(sources: FreshnessSource[]): SourceCard[] {
  const family = (source: FreshnessSource) => source.viaMuse && source.family !== 'text-messages' ? 'muse' : source.family;
  const guideNames = new Map(IMPORT_GUIDE.map(guide => [guide.id, guide.name]));
  // Daily exports date their platform on every card, including native cards for the same platform.
  const dailyFamilies = newestMuseExports(sources.filter(source => source.usable !== false));
  function card(id: string, label: string, evidence: FreshnessSource[], guide?: SourceCard['guide']): SourceCard {
    const usable = evidence.filter(source => source.usable !== false);
    const stamps = usable.flatMap(usableRetrievalTimes), times = sortedTimes(stamps);
    const newest = newestMuseExports(usable);
    const families = new Map<FreshnessSource['family'], { oldest: string | null; undated: boolean }>();
    for (const row of usable.filter(source => !dailyFamilies.has(source.family))) {
      // A route is as old as its oldest current save; the platform is as current as its newest route.
      const rowStamps = usableRetrievalTimes(row), rowTimes = sortedTimes(rowStamps);
      const route = { oldest: rowTimes[0] ?? null, undated: rowTimes.length !== rowStamps.length };
      const prior = families.get(row.family);
      if (!prior || route.oldest !== null && (prior.oldest === null || Date.parse(route.oldest) > Date.parse(prior.oldest)))
        families.set(row.family, route);
    }
    const otherTimes = sortedTimes([...families.values()].flatMap(route => route.oldest === null ? [] : [route.oldest]));
    const daily = [...newest.values()].map(({ family, label, retrievedAt }) => {
      const stamp = Date.parse(retrievedAt);
      return { label: family === 'text-messages' ? 'Google Messages' : guideNames.get(family) ?? label,
        retrievedAt: stamp, expiresAt: stamp + MUSE_REFRESH_AFTER };
    }).sort((a, b) => a.expiresAt - b.expiresAt);
    const covered = usable.some(source => dailyFamilies.has(source.family));
    return { attention: { id: `source-${id}`, label, failing: evidence.some(source => source.usable === false || source.hasFailedSave),
      oldest: otherTimes[0] ?? null, undated: [...families.values()].some(route => route.undated), saves: stamps.length,
      ...(daily.length && { daily }), ...(covered && { covered: true as const }) },
    latest: times.at(-1) ?? null, evidence, usable, guide };
  }
  return [...IMPORT_GUIDE.map(guide => card(guide.id, guide.id === 'text-messages' ? 'Google Messages' : guide.name,
    sources.filter(source => family(source) === guide.id), guide)),
  ...sources.filter(source => !guideNames.has(family(source))).map(source => card(source.source, source.label, [source]))];
}

const GUIDE_URL = 'https://github.com/caltseng/heartbeat/blob/main/docs/import-data.md';
const APPROVAL_URL = 'https://github.com/caltseng/heartbeat/blob/main/docs/privacy.md#standing-owner-approval-for-routine-bounded-runs';

function sourceDetails(source: FreshnessSource, builtAt: string, zone: string, note?: string): string {
  const saved = (stamp: string | null) => validTime(stamp) ?
    `${escape(formatInstant(stamp, zone))} (${ageSpan(stamp, builtAt)})` : 'retrieval date unknown';
  const retrievalNote = note && validTime(source.retrievedAt) ? ` ${escape(note)}` : '';
  const { start, end, basis, completeness } = source.coverage;
  return `<div class="source-evidence"><small><strong>${escape(source.label)}</strong>${source.retrievals ? '' :
    source.usable === false ? ': no usable save' : `: ${saved(source.retrievedAt)}${retrievalNote}`}</small>
${source.retrievals ? `<ul class="lineage">${source.retrievals.map(row =>
    `<li>${escape(row.label)}: ${row.usable === false ? 'no usable save' : saved(row.retrievedAt)}${row.superseded ? ' · newer saves available' : ''}</li>`).join('')}</ul>` : ''}
<small>Coverage starts: ${escape(start ? formatInstant(start, zone) : 'Unknown')}. Covers activity before: ${escape(end ? formatInstant(end, zone) : 'Unknown')}.</small>
<small>${escape(basis)}${source.asOf ? ` Source data as of ${escape(formatInstant(source.asOf, zone))}.` : ''}</small>
${!['complete', 'partial'].includes(completeness) ? '<small>Coverage unknown</small>' : ''}
${source.fieldCoverage ? fieldCoverageDetails(source.fieldCoverage) : ''}</div>`;
}

function importCard({ attention, latest, evidence, usable, guide }: SourceCard, builtAt: string, zone: string, notes: Record<string, string>): string {
  const { id, label } = attention;
  const state = sourceCardState(attention, Date.parse(builtAt));
  const unit = usable[0]?.savedCount?.unit;
  const counts = unit && usable.every(source => source.savedCount?.unit === unit) ?
    countLabel(usable.reduce((total, source) => total + source.savedCount.value, 0), unit) :
    attention.saves ? countLabel(attention.saves, 'usable save') :
    evidence.length ? 'No usable saves' : '';
  const complete = usable.length > 0 && usable.length === evidence.length && !attention.failing &&
    usable.every(source => source.coverage.completeness === 'complete');
  const coverage = !usable.length ? 'Missing' : complete ? 'Complete' :
    usable.every(source => source.coverage.completeness === 'unknown') ? 'Unknown' : 'Partial';
  const gap = !usable.length ? (evidence.length ? 'No saved import could be used.' : 'No import is saved for this source.') :
    complete ? 'Nothing is known to be missing within the recorded period.' :
      guide?.gap ?? 'This may not include everything from the source.';
  const mark = guide?.id === 'email' ? 'mail' : guide?.id === 'text-messages' ? 'phone' :
    guide && guide.id !== 'google-sheets' ? 'msg' : 'db';
  const steps = (label: string, values: readonly string[], whatsapp = false) => `<details class="source-disclosure"><summary class="ui-disclosure">${label}</summary>
<ol class="import-steps">${values.map(step => `<li>${escape(step).replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>')}</li>`).join('')}</ol>
${whatsapp ? `<a class="ui-link source-guide-link" href="${GUIDE_URL}#whatsapp-setup">WhatsApp setup guide</a>` : ''}</details>`;
  return `<article class="fresh-card" id="${escape(id)}" aria-labelledby="${escape(id)}-title">
<header><span class="ui-tile-icon">${icon(mark)}</span><h3 id="${escape(id)}-title">${escape(label)}</h3></header>
${guide ? `<p class="muted source-contribution">${escape(guide.contribution)}</p>` : ''}
<div class="source-facts"><span class="source-freshness" data-source-state="${state.kind}">${state.label}</span>${counts ? `<span>${escape(counts)}</span>` : ''}</div>
${evidence.length ? `<p class="source-date">${latest ? `Last refresh <time datetime="${escape(latest)}">${escape(formatDay(latest, zone))}</time>` :
    'Last refresh unknown'}</p>` : ''}
<div class="source-next" data-source-next${'next' in state ? '' : ' hidden'}>${'next' in state ? state.next : ''}</div>
<div class="source-card-footer">
${guide ? steps(guide.museSteps ? 'Use the browser' : guide.id === 'muse' ? 'Import a saved Muse file' :
    ['messenger', 'instagram'].includes(guide.id) ? 'Download a messages export' : evidence.length ? 'How to refresh' : 'How to import',
    guide.steps, guide.id === 'whatsapp') :
    `<a class="ui-link source-guide-link" href="${GUIDE_URL}">Import guide</a>`}
${guide?.museSteps ? steps('Use Muse on your device', guide.museSteps) : ''}
${evidence.length ? `<details class="source-disclosure"><summary class="ui-disclosure">Technical details</summary>
<p><strong>${coverage}</strong> coverage. ${escape(gap)}</p>
${evidence.map(source => sourceDetails(source, builtAt, zone, notes[source.source])).join('')}</details>` : ''}
</div></article>`;
}

function importSourceSection(sources: FreshnessSource[], builtAt: string, timeZone: string, notes: Record<string, string> = {}): string {
  const cards = sourceCards(sources);
  const grid = (items: SourceCard[]) =>
    `<div class="fresh-grid">${items.map(card => importCard(card, builtAt, timeZone, notes)).join('')}</div>`;
  const saved = cards.filter(card => card.evidence.length);
  const missing = cards.filter(card => !card.evidence.length);
  return `<section class="source-overview" id="data-sources" aria-labelledby="sources-heading">
<h2 id="sources-heading">Saved sources</h2>
${saved.length ? grid(saved) : `<div class="panel"><p class="ui-empty">${icon('db')}No saved sources yet. Choose a source below to get started.</p></div>`}
${missing.length ? `<details class="panel source-more"><summary class="ui-disclosure">Sources you can add</summary>${grid(missing)}</details>` : ''}
<details class="panel source-more"><summary class="ui-disclosure">Import guide</summary>
<p>${escape(IMPORT_INTRO)} See the <a class="ui-link" href="${APPROVAL_URL}">standing approval limits</a> or <a class="ui-link" href="${GUIDE_URL}">read the full import guide</a>.</p></details>
</section>`;
}

const FRESHNESS_STYLE = `
.source-overview{margin-bottom:var(--space-section)}.source-overview>h2{font-size:var(--text-heading);margin-bottom:var(--space-3)}
#source-coverage ul{list-style:none;margin:0;padding:var(--space-1) var(--space-card);background:var(--surface);
  border:1px solid var(--line);border-radius:var(--radius-panel)}
#source-coverage li{padding:var(--space-2) 0}
#source-coverage li+li{border-top:1px solid var(--line-soft)}
#source-coverage p{margin:0;font-size:var(--text-small)}
.coverage-status{color:var(--muted);font-size:var(--text-small);margin-inline-start:var(--space-2)}
.fresh-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-grid)}
.fresh-grid:has(>.fresh-card details[open]){align-items:start}
.fresh-card{display:flex;flex-direction:column;min-width:0;padding:var(--space-card);background:var(--surface);
border:1px solid var(--line);border-radius:var(--radius-panel);box-shadow:var(--shadow-card);overflow-wrap:anywhere}
.fresh-card:target{outline:2px solid var(--accent);outline-offset:2px}
.fresh-card header,.source-facts{display:flex;align-items:center;gap:var(--space-3)}
.fresh-card h3{min-width:0}.source-contribution{margin:var(--space-3) 0}
.source-facts{flex-wrap:wrap;font-size:var(--text-small);color:var(--text-2);margin-top:var(--space-3)}
.source-contribution+.source-facts{margin-top:0}
.source-freshness{display:inline-flex;align-items:center;gap:var(--space-2);padding:var(--space-1) var(--space-3);
border-radius:var(--radius-pill);background:var(--sunken);font-weight:600;white-space:nowrap}
.source-freshness[data-source-state="recent"]{background:var(--accent-soft);color:var(--accent)}
.source-freshness:is([data-source-state="stale"],[data-source-state="failing"]){background:var(--warm-soft);color:var(--warm-text)}
.source-freshness:is([data-source-state="stale"],[data-source-state="failing"])::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.source-date,.source-next{margin:var(--space-2) 0;font-size:var(--text-small)}
.source-date{color:var(--muted)}
.source-next{color:var(--warm-text)}
.source-card-footer{margin-top:auto;padding-top:var(--space-3)}
.source-disclosure{margin:0;border-top:1px solid var(--line-soft)}
.source-disclosure summary,.source-more>summary,.source-guide-link{min-height:var(--control);align-content:center;color:var(--accent)}
.source-disclosure summary:is(:hover,:active),.source-more>summary:is(:hover,:active),.source-guide-link:is(:hover,:active){background:var(--sunken)}
.source-guide-link{display:inline-flex;align-items:center}
.source-evidence+.source-evidence{margin-top:var(--space-3)}
.import-steps,.lineage{padding-left:22px}.import-steps li+li{margin-top:var(--space-2)}
.field-coverage{border-collapse:collapse;font-size:var(--text-small);margin-top:8px}.field-coverage caption{text-align:left;font-weight:600}
.field-coverage th,.field-coverage td{padding:2px 6px;text-align:left}
.source-more{margin:var(--space-grid) 0 0}.source-more .fresh-grid{margin-top:var(--space-3)}
@media(max-width:899px){.fresh-grid{grid-template-columns:minmax(0,1fr)}.fresh-card{scroll-margin-top:var(--space-card)}}
`;

export { FRESHNESS_SCRIPT, FRESHNESS_STYLE, displayZone, formatDay, formatInstant, relativeAge, freshnessSummary, importSourceSection, sourceCards };
