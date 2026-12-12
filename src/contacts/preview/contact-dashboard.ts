import crypto from 'node:crypto';
import type { ContactSnapshot } from './contact-csv.ts';
import { requireValue, escape, jsonForHtml } from '../core/lib.ts';
import type { ConnectionOptions, ConnectionModel } from './connection-types.ts';
import { connectionModel } from './connection-graph.ts';
import { groupChatLabel } from './connection-identity.ts';
import { connectionsPanel, CONNECTIONS_SCRIPT, CONNECTIONS_STYLE } from './connection-panel.ts';
import type { Observations, MuseRecency } from '../links/messages-observations.ts';
import { identityCandidates, namingCoverage } from './preview-identities.ts';
import { friendshipTagPanel, FRIENDSHIP_TAGS_STYLE } from './friendship-tag-panel.ts';
import { FRIENDSHIP_TAGS_SCRIPT } from './friendship-tag-script.ts';
import { directTextActivity } from './direct-text-activity.ts';
import { validateFriendshipTagChoices, validateFriendshipTagProposals } from '../sheet/friendship-tag-catalogue.ts';
import type { FriendshipTagRelationship } from '../sheet/friendship-tag-catalogue.ts';
import { ACTIVITY_SCRIPT, PEOPLE_SCRIPT, wordmarkBase64 } from './dashboard-assets.ts';
import { localDate } from '../core/period.ts';
import { FRESHNESS_SCRIPT, FRESHNESS_STYLE, displayZone, formatInstant, freshnessCards, freshnessStrip } from './source-freshness.ts';
import type { FreshnessSource } from './source-freshness.ts';

// Shared page typography and controls for every workspace page, including the standalone triage page.
const BASE_STYLE = `:root{--fg:#263332;--muted:#6c7570;--text-display:32px;--text-title:18px;--text-heading:15px;--text-body:15px;--text-small:13px;--text-caption:12px;--leading-body:1.5;--leading-small:1.45;--leading-heading:1.3}
*{box-sizing:border-box}body{margin:0;background:#faf7f2;color:var(--fg);font:var(--text-body)/var(--leading-body) system-ui,sans-serif}
header,main{max-width:1300px;margin:auto;padding:24px 32px}header{display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;align-items:center;border-bottom:1px solid #e3ddd4}
.wordmark{display:block;width:243px;max-width:100%;height:auto}.badge{padding:7px 12px;border-radius:20px;background:#e9eee7;color:#3c614a;font-size:var(--text-caption);font-weight:650}
h1,h2,h3{font-weight:700;line-height:var(--leading-heading)}h1{font-size:var(--text-display);letter-spacing:-1px;margin:0}h2{font-size:var(--text-title);margin:0 0 6px}h3{font-size:var(--text-heading);margin:0}p{margin:6px 0 18px}
.muted,small{color:var(--muted)}.muted,small,.notice,details{font-size:var(--text-small);line-height:var(--leading-small)}.intro{margin-bottom:24px}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-bottom:22px}
.card,.panel{background:#fffdf9;border:1px solid #e5dfd6;border-radius:16px}.card{padding:20px}.metric{font-size:34px;font-weight:750;letter-spacing:-1px}.label{font-size:var(--text-caption);text-transform:uppercase;letter-spacing:1px;color:#737970}.workspace{display:grid;grid-template-columns:360px minmax(0,1fr);gap:22px;overflow-wrap:anywhere}.workspace>*{min-width:0}.panel{padding:22px;min-width:0}.panel+.panel{margin-top:20px}
input,select,button{font:inherit;color:var(--fg)}input,select{width:100%;min-height:44px;border:1px solid #ded8ce;border-radius:9px;padding:10px;background:#fffdf9}
button{cursor:pointer}button:disabled{color:#9aa09b;cursor:not-allowed}button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid #cc624f;outline-offset:3px}.contact-list{padding:0;list-style:none;margin:16px -8px 0;max-height:590px;overflow:auto}
.contact-select{display:flex;align-items:center;gap:12px;width:100%;text-align:left;border:0;border-radius:10px;background:transparent;padding:12px 8px;color:inherit}.contact-select:hover{background:#f4f0e9}.contact-select span:nth-child(2){min-width:0;flex:1}.contact-select small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:var(--text-caption)}.avatar{display:grid;place-items:center;background:#f0e6dc;color:#735746;width:38px;height:38px;border-radius:50%;flex-shrink:0;font-weight:bold}.chevron{color:#a09b91}
.toolbar{display:flex;justify-content:space-between;align-items:center;gap:16px}.toolbar select{width:auto;max-width:250px}.timeline{display:flex;align-items:end;gap:8px;min-height:190px;padding:20px 0 6px;overflow:auto}.timeline-day{min-width:32px;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:end;gap:5px;align-self:stretch}.bar{width:100%;max-width:40px;min-height:2px;background:#df806a;border-radius:5px 5px 0 0}.bar-value,.day-label{font-size:10px;color:#777b73}.directions{display:flex;gap:28px;padding-top:15px;border-top:1px solid #ede7dd;margin-top:12px}.directions strong{font-size:22px;display:block}.notice{padding:14px 16px;background:#f4eee3;border-radius:10px;color:#6a5a40}.source-row{display:flex;align-items:center;justify-content:space-between;padding:13px 0;border-bottom:1px solid #eee8de}.source-state{font-size:var(--text-caption);border-radius:20px;background:#f1eee7;padding:5px 9px}.footer{font-size:var(--text-small);margin:24px 0;color:var(--muted)}
details{margin:14px 0}summary{cursor:pointer;font-weight:600}.source-id{font-size:var(--text-caption);overflow-wrap:anywhere}small{display:block}[hidden]{display:none!important}
header{padding-top:14px;padding-bottom:14px}.brand{display:block;flex:none}header .wordmark{width:170px}a{color:#9c3f2f}a:focus-visible{outline:3px solid #cc624f;outline-offset:2px;border-radius:4px}
.site-nav{flex:1}.site-nav ul{display:flex;flex-wrap:wrap;gap:4px;list-style:none;margin:0;padding:0}
.site-nav a{display:block;padding:9px 14px;border-radius:10px;color:var(--fg);text-decoration:none;font-weight:600}.site-nav a:hover{background:#f1ece3}
.site-nav a[aria-current="page"]{background:#263332;color:#fffdf9}.page-title{margin:4px 0 18px}.page-title p{margin:6px 0 0}
.cards.three{grid-template-columns:repeat(3,1fr)}.card small{font-size:var(--text-small)}.limits{padding-left:20px;font-size:var(--text-small)}.limits li{margin:6px 0}
.not-included{margin:16px 0 0}
@media(max-width:900px){.cards.three{grid-template-columns:1fr}header{gap:8px 12px}header .wordmark{width:130px}.site-nav{flex-basis:100%;order:3}.site-nav a{padding:7px 10px}}`;

type DashboardSource = FreshnessSource;

interface DashboardSourcesOptions {
  snapshot: ContactSnapshot;
  observations: Observations | null;
  muse: MuseRecency[];
  photoRounds: { retrievedAt: string; observedAt?: string | null }[];
  gmail?: ConnectionOptions['gmail'];
  googlePhotos?: ConnectionOptions['googlePhotos'];
}

function dashboardSources({ snapshot, observations, muse, photoRounds, gmail, googlePhotos }: DashboardSourcesOptions): DashboardSource[] {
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

interface DashboardOptions extends Omit<ConnectionOptions, 'contacts' | 'observations' | 'muse'> {
  snapshot: ContactSnapshot;
  observations: Observations | null;
  suggestions: { evidence: string; people: string[] }[];
  muse?: MuseRecency[];
  sources?: DashboardSource[];
  coverage?: ReturnType<typeof namingCoverage>;
  graph?: ConnectionModel;
}

interface TriageOptions extends Pick<DashboardOptions, 'snapshot' | 'observations' | 'graph' | 'sources' | 'timeZone'> {
  // Owner-saved reusable friendship-tag labels offered as unused choices; null/absent leaves the triage view unchanged.
  friendshipTagCatalogue?: string[] | null;
  // Optional catalogue child-parent relationships: a child implies its parents, derived on every build and never written.
  friendshipTagRelationships?: FriendshipTagRelationship[] | null;
  // A decoded friendship-tag-proposals file, validated against this snapshot.
  friendshipTagProposals?: unknown;
}

type WorkspacePage = 'connections' | 'people' | 'activity' | 'sources' | 'triage';
// Every page of the offline workspace, published together; dashboard.html and triage.html keep their stable names.
const WORKSPACE_PAGES: readonly { page: WorkspacePage; file: string; label: string }[] = [
  { page: 'connections', file: 'dashboard.html', label: 'Connections' },
  { page: 'people', file: 'people.html', label: 'People' },
  { page: 'activity', file: 'activity.html', label: 'Activity' },
  { page: 'sources', file: 'sources.html', label: 'Data sources' },
  { page: 'triage', file: 'triage.html', label: 'Tag triage' }
];
// Known source families; ones absent from a build are listed as not included rather than silently omitted.
const SOURCE_FAMILIES: readonly [prefix: string, label: string][] = [['text-messages', 'Google Messages'], ['email', 'Gmail'],
  ['messenger', 'Messenger via Muse'], ['instagram', 'Instagram via Muse'], ['facebook-photos', 'Facebook photos'],
  ['google-photos', 'Google photos']];
const FOOTER = (snapshot: ContactSnapshot) => `<p class="footer">Saved locally. No network calls, source writes, scheduling or private pipeline bypass. Imported ${escape(snapshot.importedAt)}.</p>`;
const scriptHash = (script: string) => `'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`;

interface PageShell {
  page: WorkspacePage;
  title: string;
  snapshot: ContactSnapshot;
  sources: DashboardSource[];
  style: string;
  body: string;
  // Executable scripts, each pinned by hash in the page's Content-Security-Policy; JSON data blocks go in `data`.
  scripts: string[];
  // Hashes pinned even when the script is absent, so one page's policy does not vary with its data.
  pins?: string[];
  data?: string;
}

function pageShell({ page, title, snapshot, sources, style, body, scripts, pins = [], data = '' }: PageShell): string {
  const all = [...scripts, FRESHNESS_SCRIPT];
  const pinned = [...new Set([...scripts, ...pins, FRESHNESS_SCRIPT])];
  const nav = WORKSPACE_PAGES.filter(entry => entry.page !== 'triage' || snapshot.sheet).map(entry =>
    `<li><a href="${entry.file}"${entry.page === page ? ' aria-current="page"' : ''}>${entry.label}</a></li>`).join('');
  const connections = page === 'connections';
  const sourceStatus = freshnessStrip(sources, snapshot.importedAt, connections);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${pinned.map(scriptHash).join(' ')}; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>Heartbeat — ${escape(title)}</title><style>
${BASE_STYLE}
${FRESHNESS_STYLE}
${style}
@media(max-width:900px){.workspace{grid-template-columns:minmax(0,1fr)}.cards{grid-template-columns:repeat(2,1fr)}header,main{padding:18px}.contact-list{max-height:330px}.toolbar{flex-wrap:wrap}}
</style></head><body><header><a class="brand" href="dashboard.html"><img class="wordmark" src="data:image/png;base64,${wordmarkBase64()}" width="972" height="180" alt="Heartbeat — ping-and-reply H logo and wordmark"></a>
<nav class="site-nav" aria-label="Workspace pages"><ul>${nav}</ul></nav><span class="badge">Private · offline · read-only</span></header>
${connections ? '' : sourceStatus}
<main${connections ? ' class="connections-main"' : ''}>${body}
${FOOTER(snapshot)}</main>
${connections ? sourceStatus : ''}
${data}${all.map(script => `<script>${script}</script>`).join('')}</body></html>`;
}

// Builds every workspace page from one graph and one source list so the pages never disagree.
function renderWorkspace(options: DashboardOptions): Record<'dashboard' | 'people' | 'activity' | 'sources', string> {
  const { snapshot, observations, suggestions, muse = [], photos = null, timeZone = null, photoLinks = null,
    selfLinks = null, gmail = null, peopleLinks = null, googlePhotos = null, gmailNames = null, memberLinks = null,
    participantIdentities = null,
    sources = dashboardSources({ snapshot, observations, muse, photoRounds: [], gmail, googlePhotos }) } = options;
  let { coverage } = options;
  const graph = options.graph ?? connectionModel({ observations, muse, photos, timeZone, photoLinks, selfLinks, gmail,
    peopleLinks, contacts: snapshot.contacts, googlePhotos, gmailNames, memberLinks, participantIdentities });
  coverage ??= namingCoverage(snapshot, graph, identityCandidates(snapshot, gmail, peopleLinks, selfLinks?.ownerAddresses, graph),
    sources.map(source => source.source === 'email' ? 'gmail' : source.source === 'text-messages' ? 'messages' : source.source));
  const zone = displayZone(timeZone ?? observations?.period.timeZone ?? graph.timeZone);
  const shell = (page: Omit<PageShell, 'snapshot' | 'sources'>) => pageShell({ ...page, snapshot, sources });
  const threads = [...new Set([...(observations?.messages.map(m => m.threadUiId) ?? []),
    ...(observations?.groupThreads?.map(row => row.threadUiId) ?? [])])];
  const days: string[] = [];
  // Windowless incremental captures have no requested calendar window, so no timeline days are implied.
  const windowless = !observations || observations.period.start === observations.period.end;
  if (!windowless) {
    const dayAt = (value: string) => localDate(value, observations.period.timeZone);
    const end = dayAt(new Date(Date.parse(observations.period.end) - 1).toISOString());
    for (let day = dayAt(observations.period.start); day <= end;
      day = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)) {
      requireValue(days.length < 366, 'Preview period exceeds its bounded timeline.');
      days.push(day);
    }
  }
  const range = windowless ? null : `${observations.period.start.slice(0, 10)} to ${observations.period.end.slice(0, 10)}`;

  // Connections: the interactive graph is the page's hero; friendship-tag triage lives only on its standalone page.
  const tagLink = snapshot.sheet ? `<section class="panel" id="friendship-tags"><h2>Friendship tags</h2>
<p><a href="triage.html">Open friendship-tag triage (triage.html)</a> to choose where you know each Sheet contact from.
Triage has its own page; your drafts stay local to this browser.</p></section>` : '';
  const hasGraph = graph.nodes.length > 0 || graph.groups.length > 0;
  const dashboard = shell({ page: 'connections', title: 'Connections',
    style: `${CONNECTIONS_STYLE}
@media(max-width:600px){
main.connections-main{padding-top:8px}.connections-main .page-title{margin:0 0 8px}
.connections-main .graph-panel{padding:10px 12px 16px}.connections-main .graph-tools{gap:4px 6px;margin:6px 0}
}
@media(max-width:420px){
.connections-main .graph-tools input[type=search]{width:145px}
.connections-main .graph-tools[role=group]{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));justify-items:start}
}`,
    body: `<div class="page-title"><h1>Connections</h1>
<p class="muted">People you have observed chats with, most recent near the center. Frequency is not relationship quality.</p></div>
${hasGraph ? connectionsPanel(graph) : `<section class="panel" id="connections-empty"><h2>No connections to chart</h2>
<p>None of the saved sources in this build has a chat to draw. See <a href="people.html">People</a> for contacts and
<a href="sources.html">Data sources</a> for what was included.</p></section>`}
${tagLink}`,
    scripts: hasGraph ? [CONNECTIONS_SCRIPT] : [], pins: [CONNECTIONS_SCRIPT],
    data: hasGraph ? `<script id="connections-data" type="application/json">${jsonForHtml({ nodes: graph.nodes, groups: graph.groups, chats: graph.chats, timeZone: graph.timeZone })}</script>` : '' });

  const list = snapshot.contacts.map((c, index) => `<li data-contact>
<button class="contact-select" data-index="${index}"><span class="avatar">${escape((c.displayName ?? '?').slice(0, 1))}</span>
<span><strong>${escape(c.displayName ?? 'Unnamed contact')}</strong><small>${escape(c.addresses.map(a => a.value).join(' · ') || 'No phone/email in export')}</small>
${c.sheet ? `<small>Household: ${c.sheet.householdId === null ? c.sheet.householdStatus === 'blank' ?
  'Unknown (blank link)' : `Unrecognized reference: ${escape(c.sheet.householdReview)}` :
  `${escape(snapshot.sheet.households[c.sheet.householdId].label)} (${escape(c.sheet.householdId)})`}</small>` : ''}
</span><span class="chevron" aria-hidden="true">›</span></button></li>`).join('');
  const contactSource = snapshot.sheet ? 'your selected Sheet snapshot' :
    snapshot.connector === 'google-contacts-csv-snapshot-v1' ? 'the provided Google CSV snapshot' : 'saved Google People connections';
  const people = shell({ page: 'people', title: 'People', style: '', scripts: [PEOPLE_SCRIPT],
    data: `<script id="preview-data" type="application/json">${jsonForHtml({ contacts: snapshot.contacts })}</script>`,
    body: `<div class="page-title"><h1>People</h1>
<p class="muted">${snapshot.contacts.length} imported contacts from ${contactSource}. Each person keeps their own emails and phones; households group people only by explicit reference.</p></div>
<div class="workspace"><aside><section class="panel"><h2>Contacts</h2><p class="muted" id="contact-count">${snapshot.contacts.length} contacts shown</p>
<label for="contact-search" class="label">Find a contact</label><input id="contact-search" type="search" placeholder="Name, email or phone…" autocomplete="off">
<ul class="contact-list">${list}</ul></section></aside><div>
<section id="contact-empty" class="panel"><p class="muted">Select a contact to see their emails, phones and household.</p></section>
<section id="contact-inspector" class="panel" hidden aria-live="polite"><div class="label">Selected contact</div><h2 id="selected-contact"></h2><p id="selected-addresses"></p>
<div class="notice">${graph.chats.some(chat => chat.platform === 'messages' && chat.members.length) ?
  'Only one-to-one conversations whose captured participant number exactly matches one saved contact are linked; other conversations stay unattributed.' +
  (graph.chats.some(chat => chat.platform === 'messages' && chat.kind === 'group' && chat.members.length) ?
    ' Observed group members link only by exact number or your review, as current members without direct activity.' : '') +
  ' Selecting a contact does not filter these message counts.' :
  'No verified participant-number link was captured for these conversations. Selecting a contact does not attribute any messages to them.'}</div><details><summary>Local person reference</summary><p id="selected-person" class="source-id"></p></details></section>
<section class="panel"><h2>Possible duplicates</h2>
<details><summary>${suggestions.length} shared-address match candidates — not merged</summary>${suggestions.map(s => `<p>${escape(s.evidence)}<small>${s.people.length} separate contact identities share this evidence. Review before linking.</small></p>`).join('') || '<p>No shared normalized address found in this export. This does not establish complete identity coverage.</p>'}</details></section>
</div></div>` });

  const conversations = threads.flatMap(id => {
    // Unresolved SMS conversations count in the totals above but are never listed as generic entries.
    const chat = graph.chats.find(row => row.id === graph.textThreadChats?.get(id));
    return chat?.kind === 'group' && !chat.unresolved ? [`<option value="${escape(id)}">${escape(chat.label)} · ${
      chat.members.length ? 'members partly linked' : 'unlinked'}</option>`] : [];
  }).join('');
  const activity = shell({ page: 'activity', title: 'Activity', style: '', scripts: [ACTIVITY_SCRIPT],
    data: `<script id="preview-data" type="application/json">${jsonForHtml({
      observations: observations ? { period: observations.period, messages: observations.messages, gaps: observations.gaps } : null, days })}</script>`,
    body: `<div class="page-title"><h1>Activity</h1>
<p class="muted">Observed message activity from saved captures. Counts cover captured history only; they are not totals.</p></div>
<section class="cards three" aria-label="Capture overview">
<div class="card"><div class="label">In the date range</div><div id="inside-count" class="metric">—</div><small>Messages whose inferred calendar day falls wholly inside ${range ? escape(range) : 'the selected range'}.</small></div>
<div class="card"><div class="label">On the range edge</div><div id="boundary-count" class="metric">—</div><small>The inferred day overlaps the start or end of the range, so it is not confirmed inside.</small></div>
<div class="card"><div class="label">Can't place in the date range</div><div id="unknown-count" class="metric">—</div><small>${observations ?
  `Captured messages without a usable calendar day, so they cannot be counted inside or outside the range. Some keep partial date labels. These are not import failures, missing contacts or zero activity.${
    windowless ? ' This capture has no selected date range, so no message is counted inside one.' : ''}` :
  'No saved message observations were provided.'}</small></div></section>
<section class="panel"><div class="toolbar"><div><h2>Observed message activity</h2><small>${!observations ? 'No saved message observations provided' : windowless ?
  `Captured as of ${escape(observations.period.asOf)}; no requested window or calendar days · ${escape(observations.period.timeZone)}` :
  `${escape(range)} · ${escape(observations.period.timeZone)}`}</small></div>
<label><span class="label">Conversation</span><select id="conversation-filter"><option value="">All captured conversations</option>${conversations}</select></label></div>
<div id="timeline" class="timeline" aria-label="Daily date-inferred observed message counts"></div>
<p id="empty-chart" class="notice">No whole-day in-window observations in this selection. This is not proof of zero activity.</p>
<div class="directions"><div><strong id="outgoing-count">—</strong><small>Outgoing UI flags</small></div><div><strong id="incoming-count">—</strong><small>Incoming UI flags</small></div><div><strong id="direction-unknown">—</strong><small>Direction unknown</small></div></div>
<p id="observation-count" class="muted"></p><div class="notice">Dates are inferred calendar days, not exact native timestamps. Outgoing flags do not prove successful sending or direct contact. Zero bars mean none observed, not a known total.</div></section>
${muse.some(source => source.records.length) ? `<section class="panel"><h2>Muse-reported chat recency</h2>
<p class="muted">Latest sent-message times, not message totals. Participants remain unlinked to imported contacts.</p>
${muse.flatMap(source => source.records.map((row, index) => `<div class="source-row"><div><strong>${source.source === 'messenger' ? 'Messenger' : 'Instagram'} · ${row.chatType === 'group' ? `Group chat · ${escape(groupChatLabel(row.groupName, row.participants.map(p => p.name)))}` : `${row.chatType === 'unknown' ? 'Unknown chat type' : 'One-to-one chat'} ${index + 1}`}</strong>
<small>${escape(row.participants.map(p => p.name ?? p.id).join(' · '))}</small>
<small>Latest sent as returned: ${escape(row.reportedLatestSentAt ?? 'Unknown')}</small></div></div>`)).join('')}
<div class="notice">Muse-reported metadata; native IDs, timestamps and enumeration are not independently verified. Group membership does not establish individual interaction or historical recipients.</div></section>` : ''}
<section class="panel" id="capture-limitations"><h2>Capture limitations</h2><ul class="limits"><li>Contacts do not establish past membership or activity; export scope/time are not independently verified.</li>
<li>Another CSV export needs reviewed identity reconciliation. Existing notes and relationships are not modified.</li>
${[...(observations?.gaps ?? []), ...muse.flatMap(source => source.gaps)].map(g => `<li>${escape(g)}</li>`).join('')}</ul>
<p class="muted">See <a href="sources.html">Data sources</a> for when each source was retrieved and what it covers.</p></section>` });

  const absent = SOURCE_FAMILIES.filter(([prefix]) => !sources.some(source => source.source.startsWith(prefix))).map(([, label]) => label);
  const csvNote = snapshot.connector === 'google-contacts-csv-snapshot-v1' && !snapshot.sheet ? { 'google-contacts': '(CSV export time)' } : {};
  const sourcesPage = shell({ page: 'sources', title: 'Data sources', style: '', scripts: [],
    data: `<script id="preview-data" type="application/json">${jsonForHtml({ sources, namingCoverage: coverage })}</script>`,
    body: `<div class="page-title"><h1>Data sources</h1>
<p>When each source was last retrieved and what it covers. Retrieval is when the data was collected, not when this page was built,
when a file changed or the date of the newest message in it. Missing evidence is shown as unknown, never as current.</p></div>
<details class="freshness-context"><summary>About retrieval ages</summary>
<p>Ages use this device's clock; if scripts are unavailable, they are measured from when this page was built.
Page built ${escape(formatInstant(snapshot.importedAt, zone))}; building a page does not collect new data.</p></details>
<section class="panel" id="data-sources"><h2>Freshness by source</h2>
<div class="fresh-grid">${freshnessCards(sources, snapshot.importedAt, zone, csvNote)}</div>
${absent.length ? `<p class="not-included"><strong>Not included in this build:</strong> ${escape(absent.join(', '))}. There is no data from these sources here.</p>` : ''}
</section>
<section class="panel" id="source-contributions"><h2>What each source contributed</h2>
<div class="source-row"><div>${snapshot.sheet ? 'Selected Sheet' : 'Google Contacts'}<small>Snapshot identities; no incremental sync</small></div><span class="source-state">${snapshot.sheet ? 'Offline Sheet snapshot' : snapshot.connector === 'google-contacts-csv-snapshot-v1' ? 'CSV snapshot' : 'People snapshot'}</span></div>
<div class="source-row"><div>Google Messages<small>${threads.length} captured conversations; incomplete history</small></div><span class="source-state">${observations ? 'Partial metadata' : 'Not provided'}</span></div>
${(['messenger', 'instagram'] as const).map(source => {
  const found = muse.find(snapshot => snapshot.source === source);
  return `<div class="source-row"><div>${source === 'messenger' ? 'Facebook Messenger' : 'Instagram DMs'}<small>Via the existing Muse canvas; incomplete coverage</small></div><span class="source-state">${found?.records.length ? `${found.records.length} chat recency results` : found ? 'No records returned; coverage unknown' : 'Not included in this preview'}</span></div>`;
}).join('')}</section>
<section class="panel" id="naming-coverage"><h2>Naming coverage</h2>
<p class="muted">${escape(coverage.basis)}</p>
${coverage.perSource.map(row => `<p><strong>${escape(row.source)}</strong>: ${row.named} named people,
${row.rawAddress} raw-address people, ${row.unknown} unknown-name people;
${row.unmatchedEmail} unmatched emails, ${row.unmatchedPhone} unmatched phones, ${row.pendingCandidates} pending candidates</p>`).join('')}
<p>Unmatched: ${coverage.unmatchedEmail} email identities, ${coverage.unmatchedPhone} phone identities.
${coverage.pendingCandidates} pending contact candidates.</p>
<p>Review <a href="candidate-links.json">candidate-links.json</a> locally. Evidence is a proposal, never applied automatically.
Confirm selected numbers with contacts:people-links, then rebuild with the confirmed people-links file.</p></section>` });
  return { dashboard, people, activity, sources: sourcesPage };
}

// The Connections landing page (dashboard.html); other pages come from renderWorkspace.
function renderDashboard(options: DashboardOptions): string {
  return renderWorkspace(options).dashboard;
}

// The standalone friendship-tag triage page (triage.html): the only page with the triage panel, script and browser storage
// keys; the dashboard just links here. Returns '' without a selected Sheet.
function renderTriagePage(options: TriageOptions): string {
  const { snapshot, observations } = options;
  if (!snapshot.sheet) return '';
  const graph = options.graph ?? connectionModel({ observations, contacts: snapshot.contacts });
  const catalogue = validateFriendshipTagChoices(options.friendshipTagCatalogue ?? null, options.friendshipTagRelationships ?? null,
    snapshot.dataClass);
  const proposals = options.friendshipTagProposals == null ? null : validateFriendshipTagProposals(options.friendshipTagProposals, snapshot);
  const panel = friendshipTagPanel(snapshot, catalogue, proposals, directTextActivity(snapshot, graph, observations));
  const sources = options.sources ?? dashboardSources({ snapshot, observations, muse: [], photoRounds: [] });
  return pageShell({ page: 'triage', title: 'friendship-tag triage', snapshot, sources,
    style: `${FRIENDSHIP_TAGS_STYLE}\n@media(max-width:900px){main{padding:18px}}`, body: panel, scripts: [FRIENDSHIP_TAGS_SCRIPT] });
}

export { dashboardSources, renderDashboard, renderTriagePage, renderWorkspace, WORKSPACE_PAGES };
