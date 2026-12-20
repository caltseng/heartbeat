import { sourceFamily } from './preview-helpers.ts';
import { withoutChristianStatus, type ContactSnapshot } from '../model/contact-data.ts';
import { requireValue, escape, jsonForHtml, scriptHash } from '../core/lib.ts';
import type { ConnectionOptions, ConnectionModel } from '../model/connection-types.ts';
import { connectionModel, contactSnapshotGraph, PLATFORMS } from '../model/connection-graph.ts';
import { groupChatLabel } from '../model/connection-identity.ts';
import { connectionsAbout, connectionsPanel, connectionsScript, CONNECTIONS_STYLE } from './connection-panel.ts';
import { connectionAssets, connectionData } from './connection-network.ts';
import { GRAPHITI_SCRIPT_ID } from '../core/renderer-pin.ts';
import type { Observations, MuseRecency } from '../links/messages-observations.ts';
import type { NativeMetaInput } from '../links/native-meta-inputs.ts';
import { identityCandidates, namingCoverage } from '../model/preview-identities.ts';
import { friendshipTagPanel, FRIENDSHIP_TAGS_STYLE } from './friendship-tag-panel.ts';
import { connectionTagData } from './connection-tag-editor.ts';
import { FRIENDSHIP_TAGS_SCRIPT } from './friendship-tag-script.ts';
import { groupTagChartData, groupTagData, groupTagPanel, groupTagReviewData, GROUP_TAG_STYLE } from './group-tag-panel.ts';
import { TRIAGE_SYNC_SCRIPT } from './triage-sync-client.ts';
import { TRIAGE_SYNC_ORIGIN } from '../model/triage-sync-protocol.ts';
import { QUICK_TAG_HASH } from './quick-tag.ts';
import { messagesRosterActivity, prefersSharedActivity, triageActivity, triageGroups } from './triage-activity.ts';
import { projectFriendshipTagCatalogue, validateFriendshipTagProposals } from '../model/friendship-tag-data.ts';
import type { FriendshipTagRelationship, FriendshipTagRules } from '../model/friendship-tag-data.ts';
import { ACTIVITY_SCRIPT, wordmarkBase64 } from './dashboard-assets.ts';
import { localDate } from '../core/period.ts';
import { FRESHNESS_SCRIPT, FRESHNESS_STYLE, displayZone, formatDay, formatInstant, freshnessSummary, importSourceSection } from './source-freshness.ts';
import { dashboardSources, sourceProvenance } from '../model/source-coverage.ts';
import type { FreshnessSource } from '../model/source-coverage.ts';
import { indexDirectContacts, prepareReachOut } from './reach-out.ts';
import type { ReachOutDisplay } from './reach-out.ts';
import { reachOutAbout, reachOutPanel, REACH_OUT_SCRIPT, REACH_OUT_STYLE } from './reach-out-panel.ts';
import { decisionTransferPanel, DECISION_TRANSFER_SCRIPT, DECISION_TRANSFER_STYLE } from './decision-transfer-panel.ts';
import { LINK_PEOPLE_FILE, linkPeopleNotice, linkPeoplePanel } from './link-people-panel.ts';
import type { LinkPeopleData } from './link-people-data.ts';
import type { TriageActivity } from './triage-activity.ts';
import { businessList, businessTransfer, BUSINESS_ROW_SCRIPT, CHART_PREFERENCES_SCRIPT, sheetBusinessChoices, sheetBusinessData } from './chart-preferences.ts';
import { activityRows, activitySummary, ACTIVITY_SUMMARY_STYLE } from './activity-summary.ts';
import { peopleDirectory, PEOPLE_SCRIPT, PEOPLE_STYLE } from './people-directory.ts';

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
.not-included{margin:16px 0 0}.source-summary{margin:16px 0 0;color:var(--muted);font-size:var(--text-small)}.footer{margin:8px 0 0}
.about-data{margin-top:20px;padding:10px 14px;overflow-wrap:anywhere}.about-data>summary{padding:4px 0}.about-data p:last-child{margin-bottom:8px}
.source-row{gap:10px;overflow-wrap:anywhere}.source-state{flex-shrink:0;max-width:45%}
@media(max-width:900px){.cards.three{grid-template-columns:1fr}header{gap:8px 12px}header .wordmark{width:130px}.site-nav{flex-basis:100%;order:3}.site-nav a{padding:7px 10px}}`;

import type { SheetReviewReceipt } from '../model/preview-sheet.ts';
import { connectionPhotoURLs, contactPhotoFor } from './connection-network.ts';
import { PROFILE_BADGE_STYLE } from './profile-badge.ts';

interface DashboardOptions extends Omit<ConnectionOptions, 'contacts' | 'observations' | 'muse'> {
  snapshot: ContactSnapshot;
  localPhotos?: boolean;
  observations: Observations | null;
  suggestions: { evidence: string; people: string[] }[];
  muse?: MuseRecency[];
  // Protected native export inputs; their chats reach pages through `graph`, these only label provenance.
  nativeMeta?: readonly Pick<NativeMetaInput, 'source' | 'records' | 'gaps' | 'retrievedAt' | 'builtAt'>[];
  sources?: FreshnessSource[];
  coverage?: ReturnType<typeof namingCoverage>;
  graph?: ConnectionModel;
  activityGraph?: ConnectionModel;
  reachOutRecord?: { value: unknown };
  linkPeopleIds?: string[];
  sheetReviewReceipt?: SheetReviewReceipt;
  triageActivityByContact?: Map<string, TriageActivity>;
  friendshipTagCatalogue?: string[] | null;
  friendshipTagRules?: FriendshipTagRules;
  friendshipTagRelationships?: FriendshipTagRelationship[] | null;
  friendshipTagProposals?: unknown;
}

interface TriageOptions extends Pick<DashboardOptions, 'snapshot' | 'observations' | 'graph' | 'sources' | 'timeZone' | 'gmail' | 'selfLinks' | 'triageActivityByContact'> {
  groupGraph?: ConnectionModel;
  // Owner-saved reusable friendship-tag labels offered as unused choices; null/absent leaves the triage view unchanged.
  friendshipTagCatalogue?: string[] | null;
  friendshipTagRules?: FriendshipTagRules;
  // Optional catalogue child-parent relationships: a child implies its parents, derived on every build and never written.
  friendshipTagRelationships?: FriendshipTagRelationship[] | null;
  // A decoded friendship-tag-proposals file, validated against this snapshot.
  friendshipTagProposals?: unknown;
  linkPeopleCount?: number;
  // The one portrait per contact, keyed by contact source key, as the People page shows it.
  photoFor?: (sourceKey: string) => string | undefined;
}

type WorkspacePage = 'connections' | 'people' | 'activity' | 'sources' | 'triage' | 'link-people';
// Every page of the offline workspace, published together; dashboard.html and triage.html keep their stable names.
const WORKSPACE_PAGES: readonly { page: WorkspacePage; file: string; label: string }[] = [
  { page: 'connections', file: 'dashboard.html', label: 'Connections' },
  { page: 'people', file: 'people.html', label: 'People' },
  { page: 'activity', file: 'activity.html', label: 'Activity' },
  { page: 'sources', file: 'sources.html', label: 'Data sources' },
  { page: 'triage', file: 'triage.html', label: 'Tag triage' }
];
interface PageShell {
  page: WorkspacePage;
  title: string;
  snapshot: ContactSnapshot;
  sources: FreshnessSource[];
  style: string;
  body: string;
  about: string;
  timeZone?: string | null;
  // Executable scripts, each pinned by hash in the page's Content-Security-Policy; JSON data blocks go in `data`.
  scripts: string[];
  rendererScript?: string;
  // Hashes pinned even when the script is absent, so one page's policy does not vary with its data.
  pins?: string[];
  data?: string;
  storeBacked?: boolean;
  // Tag editors may connect only to the loopback Sheet helper or its own origin when served by it.
  // Every other page keeps connect-src 'none'.
  connect?: string;
}

function pageShell({ page, title, snapshot, sources, style, body, about, timeZone, scripts, rendererScript, pins = [], data = '', storeBacked = false,
  connect }: PageShell): string {
  const all = [...scripts, FRESHNESS_SCRIPT];
  const pinned = [...new Set([...scripts, ...pins, FRESHNESS_SCRIPT])];
  const nav = WORKSPACE_PAGES.filter(entry => entry.page !== 'triage' || snapshot.sheet).map(entry =>
    `<li><a href="${entry.file}"${entry.page === page ? ' aria-current="page"' : ''}>${entry.label}</a></li>` +
    (entry.page === 'triage' ? `<li><a href="${entry.file}${QUICK_TAG_HASH}">Quick tag</a></li>` : '')).join('');
  const connections = page === 'connections';
  const triage = page === 'triage';
  const navigation = `<nav class="site-nav" aria-label="Workspace pages"><ul>${nav}</ul></nav>`;
  const sourceStatus = connections ? '' : freshnessSummary(sources, snapshot.importedAt, page === 'sources' ? '#data-sources' : undefined);
  const updated = `<p class="footer">Last updated <time datetime="${escape(snapshot.importedAt)}">${escape(formatDay(snapshot.importedAt, displayZone(timeZone)))}</time></p>`;
  const connectionsHeader = connections ? `<div class="page-title connections-heading"><h1 id="graph-heading">Your connections</h1><div>${updated}<a href="sources.html">Data sources</a></div></div>` : '';
  const css = `
${BASE_STYLE}
${PROFILE_BADGE_STYLE}
${page === 'sources' ? FRESHNESS_STYLE : ''}
${style}
@media(max-width:900px){.workspace{grid-template-columns:minmax(0,1fr)}.cards{grid-template-columns:repeat(2,1fr)}header,main{padding:18px}.contact-list{max-height:330px}.toolbar{flex-wrap:wrap}}
`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${pinned.map(scriptHash).join(' ')}; style-src ${scriptHash(css)}; img-src 'self' data:; connect-src ${connect ?? "'none'"}; base-uri 'none'; form-action 'none'">
<title>Heartbeat — ${escape(title)}</title><style>${css}</style></head><body><header><a class="brand" href="dashboard.html"><img class="wordmark" src="data:image/png;base64,${wordmarkBase64()}" width="486" height="90" alt="Heartbeat — ping-and-reply H logo and wordmark"></a>
${triage ? '' : navigation}<span class="badge">${storeBacked ?
  'Synthetic · offline · saved generation' : 'Private · offline · read-only'}</span></header>
<main${connections ? ' class="connections-main"' : ''}>${connectionsHeader}${body}
${triage ? navigation : ''}
<details class="panel about-data"><summary>About this data</summary>${about}</details>
${sourceStatus}
${connections || page === 'sources' ? '' : updated}</main>
${data}${all.map(script => `<script${script === rendererScript ? ` id="${GRAPHITI_SCRIPT_ID}"` : ''}>${script}</script>`).join('')}</body></html>`;
}

function workspaceActivity(options: DashboardOptions) {
  const { snapshot, observations, timeZone, selfLinks, gmail = null } = options;
  const graph = options.graph ?? contactSnapshotGraph(options);
  const activityGraph = options.activityGraph ?? (!snapshot.sheet && (graph.nameMatches?.autoJoined || selfLinks?.sameAs?.length) ?
    contactSnapshotGraph({ ...options, exactIdentitiesOnly: true }) : graph);
  const ownerZone = timeZone ?? observations?.period.timeZone ?? graph.timeZone;
  const zone = displayZone(ownerZone);
  const directIndex = indexDirectContacts(snapshot, activityGraph, observations);
  const chartIndex = activityGraph === graph ? directIndex : indexDirectContacts(snapshot, graph, observations);
  const connectionsByContact = new Map([...chartIndex.activityNodesByContact].flatMap(([key, nodes]) =>
    nodes.length === 1 ? [[key, nodes[0].id] as const] : []));
  const activityData = activityRows(activityGraph, directIndex.activityContactsByChat, zone, observations);
  const business = sheetBusinessChoices(snapshot, graph, selfLinks);
  const reachOut = prepareReachOut({ snapshot, graph, observations, selfLinks, reachOutRecord: options.reachOutRecord,
    directIndex, chartIndex, business });
  const activityByContact = options.triageActivityByContact ?? triageActivity(snapshot, activityGraph, observations, gmail);
  const sharedByContact = messagesRosterActivity(graph);
  for (const contact of snapshot.contacts) {
    const activity = activityByContact.get(contact.id);
    if (activity?.group && prefersSharedActivity(activity, sharedByContact.get(contact.sourceKey)))
      sharedByContact.set(contact.sourceKey, { day: activity.day, source: activity.source,
        ...(activity.nameMatched && { nameMatched: true as const }) });
  }
  const directActivity: ReachOutDisplay['directActivity'] = Object.create(null);
  for (const row of activityData) {
    if (!row.direct || !row.contactKey || directActivity[row.contactKey]) continue;
    directActivity[row.contactKey] = { day: row.day, at: row.at, platform: PLATFORMS[row.platform],
      ...(row.nameMatched && { nameMatched: true as const }),
      ...(row.at && !ownerZone && { utcFallback: true }) };
  }
  return { graph, ownerZone, zone, directIndex, connectionsByContact, activityData, business, reachOut, activityByContact,
    reachOutDisplay: { directActivity, sharedActivity: Object.fromEntries(sharedByContact) } };
}

function renderWorkspace(options: DashboardOptions, preparedActivity = workspaceActivity(options)): Record<'dashboard' | 'people' | 'activity' | 'sources', string> {
  const { snapshot, observations, suggestions, muse = [], nativeMeta = [], selfLinks = null, gmail = null,
    peopleLinks = null, googlePhotos = null, sheetReviewReceipt,
    sources = dashboardSources({ snapshot, observations, muse, nativeMeta, photoRounds: [], gmail, googlePhotos }) } = options;
  const { graph, ownerZone, zone, directIndex, connectionsByContact, activityData, business, reachOut, activityByContact, reachOutDisplay } =
    preparedActivity;
  const photoURLs = connectionPhotoURLs(graph, options.localPhotos);
  const photoFor = contactPhotoFor(graph, options.localPhotos);
  const coverage = options.coverage ?? namingCoverage(snapshot, graph, identityCandidates(snapshot, gmail, peopleLinks, selfLinks?.ownerAddresses, graph),
    sources.map(sourceFamily));
  const shell = (page: Omit<PageShell, 'snapshot' | 'sources'>) => pageShell({ ...page, snapshot, sources, timeZone: zone });
  const threads = [...new Set([...(observations?.messages.map(m => m.threadUiId) ?? []),
    ...(observations?.groupThreads?.map(row => row.threadUiId) ?? [])])];
  const observedDays = (observations?.messages ?? []).flatMap(message =>
    message.requestedWindowMembership === 'observed-date' && message.inferredLocalDate ? [message.inferredLocalDate] : []);
  let days: string[] = [];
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
  const range = days.length ? `${formatDay(days[0])} to ${formatDay(days.at(-1))}` : null;
  days = [...new Set([...days, ...observedDays])].sort();

  const tagLink = snapshot.sheet ? `<section class="panel" id="friendship-tags"><h2>Friendship tags</h2>
<p><a href="triage.html">Open friendship-tag triage (triage.html)</a> to choose where you know each Sheet contact from.
Triage has its own page; your drafts stay local to this browser.</p></section>` : '';
  const hasGraph = graph.nodes.length > 0 || graph.groups.length > 0;
  const tagEditor = hasGraph && Boolean(snapshot.sheet);
  const catalogue = tagEditor ? projectFriendshipTagCatalogue(options.friendshipTagCatalogue ?? null,
    options.friendshipTagCatalogue == null ? null : options.friendshipTagRelationships ?? null, snapshot.dataClass,
    options.friendshipTagRules) : null;
  const tagData = tagEditor ? connectionTagData({ snapshot, catalogue,
    proposals: options.friendshipTagProposals == null ? null : validateFriendshipTagProposals(options.friendshipTagProposals, snapshot),
    activity: activityByContact, business, groups: triageGroups(snapshot, options.activityGraph ?? graph, catalogue?.tags ?? []),
    addressNames: graph.addressNames }) : '';
  const groupTagging = hasGraph ? groupTagData(snapshot, graph) : null;
  const reviewIds = options.linkPeopleIds ?? [];
  const reviewNotice = linkPeopleNotice(reviewIds.length);
  const reviewLink = reviewIds.length ? `<a id="link-person" class="connection-quiet" href="${LINK_PEOPLE_FILE}?search=1" data-people="${escape(reviewIds.join(' '))}" hidden>Link to a saved contact</a>` : '';
  const chartScript = connectionsScript(reviewIds.length > 0);
  const assets = connectionAssets();
  const businessData = sheetBusinessData(business, graph);
  const reachOutHTML = reachOutPanel(reachOut, reachOutDisplay);
  const transfer = decisionTransferPanel(snapshot.sheet?.spreadsheetId ?? snapshot.namespace, null,
    { dataClass: snapshot.dataClass, tab: snapshot.sheet?.selectedTab ?? null });
  const dashboard = shell({ page: 'connections', title: 'Connections',
    style: `${assets.style}
${CONNECTIONS_STYLE}
${REACH_OUT_STYLE}${DECISION_TRANSFER_STYLE}${tagEditor ? FRIENDSHIP_TAGS_STYLE + GROUP_TAG_STYLE : ''}
@media(max-width:600px){
main.connections-main{padding-top:8px}.connections-main .page-title{margin:0 0 8px}
.connections-main .graph-panel{padding:10px 12px 16px}
}`,
    body: `${reviewNotice}${hasGraph ? connectionsPanel(graph, false, reviewLink, !!groupTagging?.groups.length, tagEditor) : `<section class="panel" id="connections-empty"><h2>No connections to chart</h2>
<p>None of the saved sources in this build has a chat to draw. See <a href="people.html">People</a> for contacts and
<a href="sources.html">Data sources</a> for what was included.</p>${businessList()}</section>`}
${reachOutHTML}
${tagLink}${transfer}${businessTransfer(snapshot.source === 'google-contacts' ? `google-contacts:${snapshot.dataClass}` : snapshot.namespace)}`,
    about: `${hasGraph ? connectionsAbout(graph) : ''}${reachOutAbout()}`,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, REACH_OUT_SCRIPT,
      ...(tagEditor ? [FRIENDSHIP_TAGS_SCRIPT, TRIAGE_SYNC_SCRIPT] : []), ...(hasGraph ? [assets.script, chartScript] : [])],
    ...(tagEditor ? { connect: `'self' ${TRIAGE_SYNC_ORIGIN}` } : {}),
    rendererScript: hasGraph ? assets.script : undefined,
    pins: [assets.script, chartScript],
    data: `${assets.notice}${businessData}${hasGraph || photoURLs.size ? `\n<script id="connections-data" type="application/json">${jsonForHtml(connectionData(graph, false, options.localPhotos))}</script>` : ''}${
      groupTagChartData(groupTagging, options.friendshipTagRelationships)}${groupTagReviewData(groupTagging)}${
      tagData ? `<script id="friendship-tag-data" type="application/json">${tagData}</script>` : ''}` });

  const linkedTexts = [...directIndex.chats.values()].some(chat => chat.platform === 'messages' &&
    directIndex.activityContactsByChat.has(chat.id));
  const linkedGroups = graph.chats.some(chat => chat.platform === 'messages' && chat.kind === 'group' && chat.members.length);
  const people = shell({ page: 'people', title: 'People', style: PEOPLE_STYLE, scripts: [CHART_PREFERENCES_SCRIPT, PEOPLE_SCRIPT],
    data: businessData + `<script id="preview-data" type="application/json">${jsonForHtml({ contacts: withoutChristianStatus(snapshot.contacts) })}</script>`,
    about: `<p>Last contact shows the latest saved one-to-one activity linked to that person, not group activity. A missing date doesn't mean you haven't talked.
Households come from saved links, not shared names or addresses.</p>
${observations ? `<p>${linkedTexts ?
    (snapshot.sheet ?
      'Saved one-to-one texts can be linked by exact number, your review, or a unique full name without conflicting evidence.' :
      'Saved one-to-one text activity requires an exact number or a link you confirmed.') :
    (snapshot.sheet ?
      'No link to a saved contact was captured for one-to-one text conversations.' :
      'No verified participant-number link was captured for one-to-one text conversations.')}
${linkedGroups ? 'Messages group rosters show current members and shared group activity, not one-to-one contact.' : ''}</p>` : ''}`,
    body: `<div class="page-title"><h1>People</h1></div>
${reviewNotice}${peopleDirectory(snapshot, activityData, directIndex.activityNodesByContact, zone, {
    triageActivityByContact: snapshot.sheet ? activityByContact : undefined, connectionsByContact, photoFor,
    addressNames: graph.addressNames })}
<section class="panel people-duplicates"><h2>Possible duplicates</h2>
<details><summary>${suggestions.length} shared-address candidates</summary>${suggestions.map(s => `<p>${escape(s.evidence)}<small>${s.people.length} separate contacts share this address. They haven't been merged.</small></p>`).join('') || '<p>No shared addresses found.</p>'}</details></section>` });

  const conversations = threads.flatMap(id => {
    // Unresolved SMS conversations count in the totals above but are never listed as generic entries.
    const chat = graph.chats.find(row => row.id === graph.textThreadChats?.get(id));
    return chat?.kind === 'group' && !chat.unresolved ? [`<option value="${escape(id)}">${escape(chat.label)} · ${
      chat.members.length ? 'members listed' : 'unlinked'}</option>`] : [];
  }).join('');
  const captureGaps = [...new Set([...(observations?.gaps ?? []), ...muse.flatMap(source => source.gaps),
    ...nativeMeta.flatMap(source => source.gaps)])];
  const museEvidence = muse.flatMap(source => source.records.map((row, index) => {
    const label = row.chatType === 'group' ? `Group chat · ${groupChatLabel(row.groupName, row.participants.map(p => p.name))}` :
      `${row.chatType === 'unknown' ? 'Unknown chat type' : 'One-to-one chat'} ${index + 1}`;
    return `<div class="source-row"><div><strong>${source.source === 'messenger' ? 'Messenger' : 'Instagram'} · ${escape(label)}</strong>
<small>Latest sent as returned: ${escape(row.reportedLatestSentAt ?? 'Unknown')}</small></div></div>`;
  }));
  const activity = shell({ page: 'activity', title: 'Activity', style: ACTIVITY_SUMMARY_STYLE, scripts: [CHART_PREFERENCES_SCRIPT, BUSINESS_ROW_SCRIPT, ACTIVITY_SCRIPT],
    data: businessData + `<script id="preview-data" type="application/json">${jsonForHtml({
      observations: observations ? { period: observations.period, messages: observations.messages } : null, days })}</script>`,
    body: `<div class="page-title"><h1>Activity</h1></div>${activitySummary(activityData, zone)}`,
    about: `<p>This page shows saved activity, not your full history. Only one-to-one activity is shown as contact with someone. Group, shared email and unlinked threads are listed separately. Only activity with a usable date appears in a month.</p>
<p>${ownerZone ? `Times use ${escape(zone)}.` : 'Times use UTC because no local time zone was saved.'} When only a calendar day was saved, no time is shown. Some sources only provide the latest activity in a conversation.</p>
<h3>Google Messages capture</h3>
<section class="cards three" aria-label="Capture overview">
<div class="card"><div class="label">Dated messages</div><div id="inside-count" class="metric">—</div><small>Messages with an explicit displayed calendar day, or an inferred day wholly inside the requested range.</small></div>
<div class="card"><div class="label">On the range edge</div><div id="boundary-count" class="metric">—</div><small>The inferred day overlaps the start or end of the range, so it is not confirmed inside.</small></div>
<div class="card"><div class="label">Can't place in the date range</div><div id="unknown-count" class="metric">—</div><small>${observations ?
  'Captured messages without a usable day or date range.' :
  'No saved message observations were provided.'}</small></div></section>
<section class="panel"><div class="toolbar"><div><h2>Observed message activity</h2><small>${!observations ? 'No saved message observations provided' : windowless ?
  `Captured as of ${escape(formatInstant(observations.period.asOf, zone))}; no selected date range` :
  escape(range)}</small></div>
<label><span class="label">Conversation</span><select id="conversation-filter"><option value="">All captured conversations</option>${conversations}</select></label></div>
<div id="timeline" class="timeline" aria-label="Daily observed message counts"></div>
<p id="empty-chart" class="notice">No usable calendar days in this selection. This is not proof of zero activity.</p>
<div class="directions"><div><strong id="outgoing-count">—</strong><small>Outgoing UI flags</small></div><div><strong id="incoming-count">—</strong><small>Incoming UI flags</small></div><div><strong id="direction-unknown">—</strong><small>Direction unknown</small></div></div>
<p id="observation-count" class="muted"></p><p>Google Messages dates are inferred calendar days, not exact native timestamps. Direction labels don't confirm sending or identify a person. Empty bars mean none observed, not a known total.</p></section>
${museEvidence.length ? `<details><summary>Messenger and Instagram chat recency reported by Muse</summary>
<p>These are reported latest sent times, not message totals. The saves may be incomplete and the times have not been independently verified. Group membership does not establish individual contact.</p>
${museEvidence.join('')}</details>` : ''}
${captureGaps.length ? `<details><summary>Capture limitations</summary><ul class="limits">${captureGaps.map(gap => `<li>${escape(gap)}</li>`).join('')}</ul></details>` : ''}` });

  const csvNote = snapshot.connector === 'google-contacts-csv-snapshot-v1' && !snapshot.sheet ? { 'google-contacts': '(CSV export time)' } : {};
  const sourcesPage = shell({ page: 'sources', title: 'Data sources', style: '', scripts: [],
    data: `<script id="preview-data" type="application/json">${jsonForHtml({ sources: sources.map(sourceProvenance), namingCoverage: coverage })}</script>`,
    about: `<p>Retrieval means when the data was collected, not when this page was built or when the latest message was sent.
Retrieval ages use this device's clock. Rebuilding the page doesn't refresh any source.</p><p>${escape(coverage.basis)}</p>`,
    body: `<div class="page-title"><h1>Data sources</h1></div>
${importSourceSection(sources, snapshot.importedAt, zone, csvNote)}
${sheetReviewReceipt ? `<section class="panel" id="sheet-changes"><h2>What changed in the Sheet</h2>
<p>Contacts: ${sheetReviewReceipt.added} added, ${sheetReviewReceipt.removed} removed, ${sheetReviewReceipt.edited} edited.</p>
<p>Reviews kept automatically: ${sheetReviewReceipt.carried}. Links needing attention: ${sheetReviewReceipt.needsAttention.length}.</p>
${sheetReviewReceipt.needsAttention.length ? `<p>These links were not carried forward because their evidence changed.</p>
<ul>${sheetReviewReceipt.needsAttention.map(item => `<li>${item.kind}: ${escape(item.label)}</li>`).join('')}</ul>` : ''}</section>` : ''}
<details class="panel" id="naming-coverage"><summary>Technical details: naming coverage</summary>
${coverage.perSource.map(row => `<p><strong>${escape(row.source)}</strong>: ${row.named} named people,
${row.rawAddress} raw-address people, ${row.unknown} unknown-name people;
${row.unmatchedEmail} unmatched emails, ${row.unmatchedPhone} unmatched phones, ${row.pendingCandidates} pending candidates</p>`).join('')}
<p>Unmatched: ${coverage.unmatchedEmail} email identities, ${coverage.unmatchedPhone} phone identities.
${coverage.pendingCandidates} pending contact candidates.</p>
<p id="candidate-links">Review <a href="candidate-links.json">candidate-links.json</a> locally. No links are applied automatically.
Confirm selected numbers with contacts:people-links, then rebuild with the confirmed people-links file.</p></details>` });
  return { dashboard, people, activity, sources: sourcesPage };
}

// The Connections landing page (dashboard.html); other pages come from renderWorkspace.
function renderDashboard(options: DashboardOptions): string {
  return renderWorkspace(options).dashboard;
}

function renderLinkPeoplePage(snapshot: ContactSnapshot, sources: FreshnessSource[], data: LinkPeopleData, businessData = ''): string {
  const panel = linkPeoplePanel(data);
  return pageShell({ page: 'link-people', title: 'Link people', snapshot, sources, ...panel,
    data: businessData + panel.data, scripts: [CHART_PREFERENCES_SCRIPT, ...panel.scripts] });
}

// The only page that edits friendship and group tags. Returns '' without a selected Sheet.
function renderTriagePage(options: TriageOptions): string {
  const { snapshot, observations } = options;
  if (!snapshot.sheet) return '';
  const graph = options.graph ?? connectionModel({ observations, gmail: options.gmail, contacts: snapshot.contacts, selfLinks: options.selfLinks,
    timeZone: options.timeZone ?? observations?.period.timeZone ?? null });
  const catalogue = projectFriendshipTagCatalogue(options.friendshipTagCatalogue ?? null, options.friendshipTagRelationships ?? null,
    snapshot.dataClass, options.friendshipTagRules);
  const proposals = options.friendshipTagProposals == null ? null : validateFriendshipTagProposals(options.friendshipTagProposals, snapshot);
  const business = sheetBusinessChoices(snapshot, graph, options.selfLinks);
  const panel = friendshipTagPanel({ snapshot, catalogue, proposals,
    activity: options.triageActivityByContact ?? triageActivity(snapshot, graph, observations, options.gmail ?? null),
    groups: triageGroups(snapshot, graph, catalogue?.tags ?? []),
    groupReview: groupTagPanel(groupTagData(snapshot, options.groupGraph ?? graph)),
    business, addressNames: graph.addressNames, photoFor: options.photoFor });
  const sources = options.sources ?? dashboardSources({ snapshot, observations, muse: [], photoRounds: [] });
  const transfer = snapshot.dataClass === 'synthetic' ? decisionTransferPanel(snapshot.sheet.spreadsheetId, null,
    { dataClass: snapshot.dataClass, tab: snapshot.sheet.selectedTab }) : '';
  return pageShell({ page: 'triage', title: 'friendship-tag triage', snapshot, sources,
    timeZone: options.timeZone ?? graph.timeZone,
    about: '<p>These contacts come from the saved Sheet. Browser drafts change the Sheet only through the optional local Sheet helper.</p>',
    style: `${FRIENDSHIP_TAGS_STYLE}${GROUP_TAG_STYLE}${transfer ? DECISION_TRANSFER_STYLE : ''}\n@media(max-width:900px){main{padding:18px}}`,
    body: linkPeopleNotice(options.linkPeopleCount ?? 0) + panel + transfer, connect: `'self' ${TRIAGE_SYNC_ORIGIN}`,
    data: sheetBusinessData(business),
    scripts: [CHART_PREFERENCES_SCRIPT, FRIENDSHIP_TAGS_SCRIPT, TRIAGE_SYNC_SCRIPT, ...(transfer ? [DECISION_TRANSFER_SCRIPT] : [])] });
}

export { pageShell, renderDashboard, renderLinkPeoplePage, renderTriagePage, renderWorkspace, workspaceActivity, WORKSPACE_PAGES };
export type { PageShell };
