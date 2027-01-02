import { sourceFamily } from './preview-helpers.ts';
import { withoutChristianStatus, type ContactSnapshot } from '../model/contact-data.ts';
import { requireValue, escape, jsonForHtml, scriptHash } from '../core/lib.ts';
import type { ConnectionOptions, ConnectionModel } from '../model/connection-types.ts';
import { applyRingDay, connectionModel, contactSnapshotGraph, PLATFORMS } from '../model/connection-graph.ts';
import { groupChatLabel } from '../model/connection-identity.ts';
import { connectionsAbout, connectionsPanel, connectionsScript, CONNECTIONS_STYLE } from './connection-panel.ts';
import { connectionAssets, connectionData } from './connection-network.ts';
import { GRAPHITI_SCRIPT_ID } from '../core/renderer-pin.ts';
import type { Observations, MuseRecency } from '../links/messages-observations.ts';
import { deduplicateMuseChats, museContactAt } from '../links/messages-observations.ts';
import type { NativeMetaInput } from '../links/native-meta-inputs.ts';
import { identityCandidates, namingCoverage } from '../model/preview-identities.ts';
import { friendshipTagPanel, FRIENDSHIP_TAGS_STYLE } from './friendship-tag-panel.ts';
import { connectionTagData, connectionTagEditor } from './connection-tag-editor.ts';
import { FRIENDSHIP_TAGS_SCRIPT, INLINE_FRIENDSHIP_TAGS_SCRIPT } from './friendship-tag-script.ts';
import { groupTagChartData, groupTagData, groupTagPanel, groupTagReviewData, GROUP_TAG_STYLE } from './group-tag-panel.ts';
import { TRIAGE_SYNC_SCRIPT } from './triage-sync-client.ts';
import { WORKSPACE_SAVING_SCRIPT } from './workspace-saving.ts';
import { EDIT_STORE_SCRIPT, EDIT_STORE_STYLE } from './edit-store-client.ts';
import { TRIAGE_SYNC_ORIGIN } from '../model/triage-sync-protocol.ts';
import { messagesRosterActivity, prefersSharedActivity, triageActivity, triageGroups } from './triage-activity.ts';
import { createFriendshipTagResolver, projectFriendshipTagCatalogue, validateFriendshipTagProposals } from '../model/friendship-tag-data.ts';
import { friendshipTagKey } from '../model/sheet-tables.ts';
import type { FriendshipTagRelationship, FriendshipTagRules } from '../model/friendship-tag-data.ts';
import { ACTIVITY_SCRIPT, dashboardBrand } from './dashboard-assets.ts';
import { localDate } from '../core/period.ts';
import { FRESHNESS_SCRIPT, FRESHNESS_STYLE, coverageLedgerSection, displayZone, formatDay, freshnessSummary, importSourceSection, sourceCards } from './source-freshness.ts';
import type { CoverageLedger } from './coverage-ledger.ts';
import { dashboardSources, museTextCoverage, sourceProvenance } from '../model/source-coverage.ts';
import type { FreshnessSource } from '../model/source-coverage.ts';
import { indexDirectContacts, prepareReachOut } from './reach-out.ts';
import { savedGroupDates } from './contact-dates.ts';
import type { ReachOutData, ReachOutDisplay } from './reach-out.ts';
import { reachOutBackup, reachOutPanel, workspaceReachOutData, HOME_REACH_STYLE, REACH_OUT_SCRIPT, STORE_REACH_OUT_SCRIPT, REACH_OUT_STYLE } from './reach-out-panel.ts';
import { decisionTransferData, decisionTransferPanel, DECISION_TRANSFER_SCRIPT, DECISION_TRANSFER_STYLE } from './decision-transfer-panel.ts';
import { LINK_PEOPLE_FILE, linkPeopleNotice, linkPeoplePanel } from './link-people-panel.ts';
import { sheetDuplicatePairs } from '../model/sheet-duplicates.ts';
import { AUTO_JOIN_STYLE, autoJoinSection, mergeRowsSection } from './auto-join-panel.ts';
import { trackingScope } from './tracking-choice.ts';
import type { AutoJoinSummary, LinkPeopleData, LinkReviewItems } from './link-people-data.ts';
import type { TriageActivity } from './triage-activity.ts';
import { businessList, businessTransfer, CHART_PREFERENCES_SCRIPT, sheetBusinessChoices, sheetBusinessData } from './chart-preferences.ts';
import { activityRows, activitySummary, ACTIVITY_SUMMARY_STYLE, ACTIVITY_TIMELINE_SCRIPT } from './activity-summary.ts';
import { peopleDirectory, PEOPLE_SCRIPT, PEOPLE_STYLE } from './people-directory.ts';
import { homePage } from './workspace-home.ts';
import { icon, pageHeading, workspaceChrome, workspaceGroups, workspaceHeader, workspaceHeadActions, workspaceDetails, workspaceData, WORKSPACE_SCRIPT,
  PORTRAIT_SCRIPT, PORTRAIT_STYLE,
  type WorkspacePage, type WorkspaceChrome } from './workspace-ui.ts';
import { WORKSPACE_STYLE } from './workspace-style.ts';
import { CONTACT_INFO_SCRIPT, CONTACT_INFO_STYLE } from './contact-info.ts';

// Shared page typography and controls for every workspace page, including the standalone triage page.
const BASE_STYLE = `.cards.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--space-grid);margin-bottom:var(--space-section)}
.metric{font-size:34px;font-weight:750;letter-spacing:-1px}.label{font-size:var(--text-caption);text-transform:uppercase;letter-spacing:1px;color:var(--muted)}
.toolbar{display:flex;justify-content:space-between;align-items:center;gap:16px}.toolbar select{width:auto;max-width:250px}.timeline{display:flex;align-items:end;gap:8px;min-height:190px;padding:20px 0 6px;overflow:auto}.timeline-day{min-width:32px;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:end;gap:5px;align-self:stretch}.bar{height:var(--bar-height,auto);width:100%;max-width:40px;min-height:2px;background:#df806a;border-radius:5px 5px 0 0}.bar-value,.day-label{font-size:var(--text-caption);color:var(--muted)}.directions{display:flex;flex-wrap:wrap;gap:var(--space-edge);padding-top:var(--space-card);border-top:1px solid var(--line-soft);margin-top:var(--space-3)}.directions strong{font-size:var(--text-title);display:block}
.notice{padding:var(--space-grid) var(--space-card);background:var(--sunken);border-radius:var(--radius-input);color:var(--text-2)}
.source-row{display:flex;align-items:center;justify-content:space-between;gap:var(--space-3);padding:var(--space-3) 0;border-bottom:1px solid var(--line-soft);overflow-wrap:anywhere}
.source-id{font-size:var(--text-caption);overflow-wrap:anywhere}
.limits{padding-left:20px;font-size:var(--text-small)}.limits li{margin:var(--space-2) 0}
.source-summary{margin:var(--space-card) 0 0}.footer{margin:var(--space-2) 0 0}
@media(max-width:899px){.cards.three{grid-template-columns:1fr}.toolbar{flex-wrap:wrap}
.review-links-action,.source-summary a{display:inline-flex;align-items:center;min-width:44px;min-height:44px}}`;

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
  nativeMeta?: readonly Pick<NativeMetaInput, 'profile' | 'source' | 'records' | 'gaps' | 'retrievedAt' | 'builtAt'>[];
  sources?: FreshnessSource[];
  coverageLedger?: CoverageLedger;
  coverage?: ReturnType<typeof namingCoverage>;
  graph?: ConnectionModel;
  activityGraph?: ConnectionModel;
  reachOutRecord?: { value: unknown };
  linkPeopleIds?: string[];
  linkPeopleCount?: number;
  linkPeopleItems?: LinkReviewItems;
  // Automatic name joins and Sheet-internal duplicates shown on Sources.
  autoJoins?: AutoJoinSummary;
  remainingIdentityPairs?: number;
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
  chrome?: WorkspaceChrome;
  reachActions?: ReachOutData;
}

interface PageShell {
  page: WorkspacePage;
  title: string;
  snapshot: ContactSnapshot;
  sources: FreshnessSource[];
  style: string;
  stylePins?: readonly string[];
  body: string;
  about: string;
  timeZone?: string | null;
  // Executable scripts, each pinned by hash in the page's Content-Security-Policy; JSON data blocks go in `data`.
  scripts: string[];
  rendererScript?: string;
  // Hashes pinned even when the script is absent, so one page's policy does not vary with its data.
  pins?: string[];
  data?: string;
  chrome?: WorkspaceChrome;
  reachActions?: ReachOutData;
  legacyConnectionAnchors?: string[];
  // Override the shared title and optional subtitle beside Find anyone.
  heading?: string;
  selectionEditor?: string;
  // Tag editors also support connecting from a file to the fixed loopback Sheet helper.
  connect?: boolean;
}

function pageShell({ page, title, snapshot, sources, style, stylePins = [], body, about, timeZone, scripts, rendererScript, pins = [], data = '',
  chrome = workspaceChrome(snapshot, [], { reviewCount: 0 }), connect, reachActions, legacyConnectionAnchors, heading: customHeading, selectionEditor }: PageShell): string {
  const zone = displayZone(timeZone), home = page === 'home';
  const connections = page === 'connections', tagging = page === 'triage';
  // Owner pages keep every edit in the helper's store; the edit store script must run before any page script reads storage.
  const owner = snapshot.dataClass === 'private';
  const saveStatus = owner;
  // Owner pages opened as files look for the running helper, which tells them only that it is there.
  const connectTo = owner || connect ? `'self' ${TRIAGE_SYNC_ORIGIN}` : snapshot.sheet ? "'self'" : "'none'";
  const all = [...(owner ? [EDIT_STORE_SCRIPT] : []), CONTACT_INFO_SCRIPT, PORTRAIT_SCRIPT, ...scripts,
    ...(reachActions ? [reachActions.storeBacked ? STORE_REACH_OUT_SCRIPT : REACH_OUT_SCRIPT] : []), FRESHNESS_SCRIPT, WORKSPACE_SCRIPT,
    ...(saveStatus ? [WORKSPACE_SAVING_SCRIPT] : [])];
  const pinned = [...new Set([...all, ...pins])].map(scriptHash).sort();
  const sourceStatus = page === 'sources' ? freshnessSummary(sources, snapshot.importedAt, '#data-sources') :
    connections || home ? '' : '<p class="source-summary"><a class="ui-link" href="sources.html">Sources</a></p>';
  const updated = `<p class="footer">Last updated <time datetime="${escape(snapshot.importedAt)}">${escape(formatDay(snapshot.importedAt, zone))}</time></p>`;
  const intro = page === 'sources' ? 'See what needs a refresh.' : '';
  const heading = home ? `<div class="home-heading"><h1 id="home-greeting">Welcome</h1><p id="home-date" class="muted"></p></div>` :
    connections ? `<div class="connections-heading"><h1 id="graph-heading">Connections</h1><div>${updated}<a class="ui-link" href="sources.html">Sources</a></div></div>` :
      customHeading ?? pageHeading(title, intro);
  const css = `${BASE_STYLE}
${PROFILE_BADGE_STYLE}${PORTRAIT_STYLE}
${page === 'sources' ? FRESHNESS_STYLE : ''}
${style}
${WORKSPACE_STYLE}
${CONTACT_INFO_STYLE}${owner ? `\n${EDIT_STORE_STYLE}` : ''}`;
  const pinnedStyles = [css, ...stylePins].map(scriptHash).join(' ');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${pinned.join(' ')}; style-src ${pinnedStyles}; img-src 'self' data:; connect-src ${connectTo};${saveStatus && snapshot.sheet && !chrome.storeBacked && !tagging ? " frame-src 'self';" : ''} base-uri 'none'; form-action 'none'">
<link rel="icon" type="image/webp" href="${dashboardBrand().icon}">
<title>Heartbeat — ${escape(title)}</title><style>${css}</style></head><body data-workspace-page="${page}">
${workspaceHeader(page, !!snapshot.sheet, chrome.reviewCount, saveStatus, tagging && !chrome.storeBacked)}
<main><div class="app-main-head">${heading}${workspaceHeadActions()}</div>${body}
${about ? `<details class="panel about-data"><summary class="ui-disclosure">About this data</summary>${about}</details>` : ''}
${sourceStatus}
${connections || home || page === 'sources' ? '' : updated}</main>${workspaceDetails(page, selectionEditor)}
${data}${reachActions ? workspaceReachOutData(reachActions) : ''}${workspaceData(chrome, sourceCards(sources).map(card => card.attention)
    .filter(source => source.saves || source.failing), zone, snapshot, legacyConnectionAnchors)}${all.map(script => `<script${script === rendererScript ? ` id="${GRAPHITI_SCRIPT_ID}"` : ''}>${script}</script>`).join('')}</body></html>`;
}

function connectionAnchors(body: string, about: string) {
  // Keep the old chart bookmarks routable even when a rebuild has no chart to show.
  return [...new Set(['graph-heading', 'connections-map', 'graph-guide', 'graph-provenance', 'connection-empty', 'hidden-people',
    ...[...`${body}\n${about}`.matchAll(/\sid="([\w-]+)"/g)].map(match => match[1])])];
}

function previewDecisionData(snapshot: ContactSnapshot) {
  return decisionTransferData(snapshot.sheet?.spreadsheetId ?? snapshot.namespace, null,
    { dataClass: snapshot.dataClass, tab: snapshot.sheet?.selectedTab ?? null });
}

function workspaceActivity(options: DashboardOptions) {
  const { snapshot, observations, timeZone, selfLinks, gmail = null } = options;
  const buildAt = options.buildAt ?? snapshot.importedAt;
  const graph = options.graph ?? contactSnapshotGraph({ ...options, buildAt, collectCreationMethods: !!options.snapshot.sheet });
  const activityGraph = options.activityGraph ?? (!snapshot.sheet && (graph.nameMatches?.autoJoined || selfLinks?.sameAs?.length) ?
    contactSnapshotGraph({ ...options, buildAt, exactIdentitiesOnly: true }) : graph);
  const ownerZone = timeZone ?? observations?.period.timeZone ?? graph.timeZone;
  const zone = displayZone(ownerZone);
  applyRingDay(graph, localDate(buildAt, graph.timeZone ?? zone));
  const whatsappGraph = graph.whatsappContactKeysByNode?.size ? graph : activityGraph;
  const directIndex = indexDirectContacts(snapshot, activityGraph, observations, whatsappGraph);
  const chartIndex = activityGraph === graph ? directIndex : indexDirectContacts(snapshot, graph, observations);
  const connectionsByContact = new Map([...chartIndex.activityNodesByContact].flatMap(([key, nodes]) =>
    nodes.length === 1 ? [[key, nodes[0].id] as const] : []));
  const activityData = activityRows({ graph: activityGraph, contacts: directIndex.activityContactsByChat, zone,
    observations, buildAt, whatsappGraph });
  const groupDates = savedGroupDates(activityGraph, buildAt, whatsappGraph);
  const photoFor = contactPhotoFor(graph, options.localPhotos);
  const ownerKeys = new Set([...graph.ownerContactKeys ?? [], ...graph.nodes.filter(node => node.isOwner).map(node => node.sheetContactKey)]);
  const groupTagging = groupTagData(snapshot, graph);
  const chrome = workspaceChrome(snapshot, activityData,   { reviewCount: options.linkPeopleCount ?? 0, reviewItems: options.linkPeopleItems,
    photoFor, connectionsByContact, addressNames: graph.addressNames, portraitKeys: graph.contactPortraitKeys,
    duplicatePairs: snapshot.sheet ? sheetDuplicatePairs(snapshot.contacts.filter(contact => !ownerKeys.has(contact.sourceKey)), selfLinks) : undefined,
    groupDates, groups: workspaceGroups(graph, groupTagRoutes(groupTagging)),
    untaggableIds: new Set(snapshot.contacts.filter(contact => ownerKeys.has(contact.sourceKey)).map(contact => contact.id)) });
  const business = sheetBusinessChoices(snapshot, graph, selfLinks);
  const resolveTags = options.friendshipTagCatalogue && options.friendshipTagRelationships?.length
    ? createFriendshipTagResolver(options.friendshipTagRelationships, friendshipTagKey) : undefined;
  const reachOut = prepareReachOut({ snapshot, graph, observations, selfLinks, reachOutRecord: options.reachOutRecord,
    directIndex, chartIndex, business, groupDates, buildAt, resolveTags });
  const activityByContact = options.triageActivityByContact ?? triageActivity(snapshot, activityGraph, observations, gmail, { whatsappGraph, buildAt });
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
      ...(row.sourceLocalDay && { sourceLocalDay: true as const }),
      ...(row.at && !ownerZone && { utcFallback: true }) };
  }
  return { graph, buildAt, ownerZone, zone, directIndex, connectionsByContact, activityData, groupDates, business, reachOut, activityByContact,
    photoFor, chrome, groupTagging, resolveTags, reachOutDisplay: { directActivity, sharedActivity: Object.fromEntries(sharedByContact) } };
}

function groupTagRoutes(data: ReturnType<typeof groupTagData>) {
  return new Map(data?.groups.map(({ id, route, members }) => [id, {
    route, canTag: members.some(member => member.id && !member.owner)
  }]));
}

function renderWorkspace(options: DashboardOptions, preparedActivity = workspaceActivity(options)) {
  const { snapshot, observations, suggestions, whatsapp, muse = [], nativeMeta = [], selfLinks = null, gmail = null,
    peopleLinks = null, googlePhotos = null, sheetReviewReceipt,
    sources = dashboardSources({ snapshot, observations, whatsapp, muse, nativeMeta, photoRounds: [], gmail, googlePhotos }) } = options;
  const { graph, buildAt, zone, directIndex, connectionsByContact, activityData, groupDates, business, reachOut, activityByContact, reachOutDisplay, photoFor, chrome, groupTagging, resolveTags } =
    preparedActivity;
  const photoURLs = connectionPhotoURLs(graph, options.localPhotos);
  const coverage = options.coverage ?? namingCoverage(snapshot, graph, identityCandidates(snapshot, gmail, peopleLinks, selfLinks?.ownerAddresses, graph),
    sources.map(sourceFamily));
  const shell = (page: Omit<PageShell, 'snapshot' | 'sources'>) => pageShell({ ...page, snapshot, sources, timeZone: zone, chrome });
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
<a class="ui-button" href="triage.html">${icon('tag')}Review tags</a></section>` : '';
  const hasGraph = graph.nodes.length > 0 || graph.groups.length > 0;
  const tagEditor = Boolean(snapshot.sheet);
  const catalogue = tagEditor ? projectFriendshipTagCatalogue(options.friendshipTagCatalogue ?? null,
    options.friendshipTagCatalogue == null ? null : options.friendshipTagRelationships ?? null, snapshot.dataClass,
    options.friendshipTagRules) : null;
  const tagOptions = { snapshot, catalogue,
    activity: activityByContact, business, groups: tagEditor ? triageGroups(snapshot, options.activityGraph ?? graph) : undefined,
    addressNames: graph.addressNames };
  const tagData = tagEditor ? connectionTagData({ ...tagOptions,
    proposals: options.friendshipTagProposals == null ? null : validateFriendshipTagProposals(options.friendshipTagProposals, snapshot)
  }) : '';
  const reviewIds = options.linkPeopleIds ?? [];
  const reviewNotice = linkPeopleNotice(chrome.reviewCount ?? 0);
  const reviewLink = reviewIds.length ? `<a id="link-person" class="ui-link connection-quiet" href="${LINK_PEOPLE_FILE}?search=1" data-people="${escape(reviewIds.join(' '))}" hidden>Link to a saved contact</a>` : '';
  const chartScript = connectionsScript(reviewIds.length > 0);
  const assets = connectionAssets();
  const businessData = sheetBusinessData(business, graph);
  const reachOutHTML = reachOutPanel(reachOut, reachOutDisplay);
  const transfer = decisionTransferPanel(snapshot.sheet?.spreadsheetId ?? snapshot.namespace, null,
    { dataClass: snapshot.dataClass, tab: snapshot.sheet?.selectedTab ?? null });
  const inspectorDecisions = previewDecisionData(snapshot);
  const selectionEditor = tagEditor ? connectionTagEditor(true, false, '', 'selection') : undefined;
  const inlineTagData = (data: string) => data ? `<script id="friendship-tag-data" type="application/json">${data}</script>` : '';
  const selectionTagData = inlineTagData(options.friendshipTagProposals == null ? tagData :
    connectionTagData({ ...tagOptions, proposals: null }));
  const inlineScripts = tagEditor ? [INLINE_FRIENDSHIP_TAGS_SCRIPT] : [];
  const connectionBody = `${reviewNotice}${hasGraph ? connectionsPanel(graph, false, reviewLink, !!groupTagging?.groups.length, tagEditor) :
    `<section class="panel" id="connections-empty"><div class="ui-empty-state">${icon('map')}<h2>No saved chats to show</h2>
<p>Your chats will appear here after you add a source with conversation data.</p>
<a class="ui-button" href="sources.html">${icon('db')}See sources</a></div>${businessList()}</section>`}
${tagLink}`;
  const connectionAbout = hasGraph ? connectionsAbout(graph) : '';
  const connections = shell({ page: 'connections', title: 'Connections',
    style: `${assets.style}
${CONNECTIONS_STYLE}
${tagEditor ? FRIENDSHIP_TAGS_STYLE + GROUP_TAG_STYLE : ''}`,
    body: connectionBody, about: connectionAbout,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, REACH_OUT_SCRIPT,
      ...inlineScripts, ...(tagEditor && hasGraph ? [TRIAGE_SYNC_SCRIPT] : []), ...(hasGraph ? [assets.script, chartScript] : [])],
    selectionEditor: hasGraph ? undefined : selectionEditor,
    connect: tagEditor && hasGraph,
    rendererScript: hasGraph ? assets.script : undefined,
    pins: [assets.script, chartScript],
    data: `${inspectorDecisions}${assets.notice}${businessData}${workspaceReachOutData(reachOut, true)}${hasGraph || photoURLs.size ? `\n<script id="connections-data" type="application/json">${jsonForHtml(connectionData(graph, false, options.localPhotos, buildAt))}</script>` : ''}${
      groupTagChartData(groupTagging, options.friendshipTagRelationships)}${groupTagReviewData(groupTagging)}${inlineTagData(tagData)}` });
  const reachPageData = inspectorDecisions + businessData + selectionTagData + (photoURLs.size ?
    `<script id="connections-data" type="application/json">${jsonForHtml({ photos: [...photoURLs] })}</script>` : '');
  const dashboard = shell({ page: 'home', title: 'Home', selectionEditor,
    style: REACH_OUT_STYLE + HOME_REACH_STYLE + (tagEditor ? FRIENDSHIP_TAGS_STYLE : ''),
    legacyConnectionAnchors: connectionAnchors(connectionBody, connectionAbout),
    body: homePage(snapshot, chrome, activityData, reachOutPanel(reachOut, reachOutDisplay, { compact: true }),
      { grouping: groupTagging ?? undefined }),
    about: '', scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, REACH_OUT_SCRIPT, ...inlineScripts],
    data: reachPageData });
  const reachOutPage = shell({ page: 'reach-out', title: 'Reach out', selectionEditor,
    style: REACH_OUT_STYLE + (tagEditor ? FRIENDSHIP_TAGS_STYLE : ''),
    body: reachOutHTML, about: '', scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, REACH_OUT_SCRIPT, ...inlineScripts],
    data: reachPageData });

  const people = shell({ page: 'people', title: 'People', selectionEditor, style: PEOPLE_STYLE + (tagEditor ? FRIENDSHIP_TAGS_STYLE : ''), reachActions: reachOut,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, PEOPLE_SCRIPT, ...inlineScripts],
    data: inspectorDecisions + businessData + selectionTagData + `<script id="preview-data" type="application/json">${jsonForHtml({ contacts: withoutChristianStatus(snapshot.contacts) })}</script>`,
    about: '<p>Last contact counts one-to-one chats, every shared group chat and group emails.</p>',
    body: `${reviewNotice}${peopleDirectory(snapshot, activityData, directIndex.activityNodesByContact, zone, {
    groupDates, triageActivityByContact: snapshot.sheet ? activityByContact : undefined, connectionsByContact, photoFor,
    addressNames: graph.addressNames, resolveTags })}
<section class="panel people-duplicates"><h2>Possible duplicates</h2>
<details><summary class="ui-disclosure">${suggestions.length} shared addresses</summary>${suggestions.map(s => `<p>${escape(s.evidence)}<small>${s.people.length} contacts</small></p>`).join('') || '<p>No shared addresses found.</p>'}</details></section>` });

  const conversations = threads.flatMap(id => {
    // Unresolved SMS conversations count in the totals above but are never listed as generic entries.
    const chat = graph.chats.find(row => row.id === graph.textThreadChats?.get(id));
    return chat?.kind === 'group' && !chat.unresolved ? [`<option value="${escape(id)}">${escape(chat.label)} · ${
      chat.members.length ? 'members listed' : 'unlinked'}</option>`] : [];
  }).join('');
  const captureGaps = [...new Set([...(observations?.gaps ?? []),
    ...muse.filter(source => source.source !== 'text-messages' && source.source !== 'whatsapp').flatMap(source => source.gaps),
    ...nativeMeta.flatMap(source => source.gaps)])];
  const textCoverage = museTextCoverage(muse);
  const readGap = ({ start, end }: { start: string; end: string }) => escape(start === end ? formatDay(start) :
    `${formatDay(start)} through ${formatDay(end)}`);
  const textNote = (note: string) => escape(note.replace(/\b\d{4}-\d\d-\d\d\b/g, day => {
    const date = new Date(day);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? formatDay(day) : day;
  }));
  const textCoverageNotes = !textCoverage.files.length ? '' : `<h3>Google Messages via Muse</h3>
<p>Activity is unknown for dates Muse could not read.</p>
${textCoverage.files.length > 1 ? `<p>Dates not covered by any report: ${textCoverage.sharedReadGaps.length ?
    textCoverage.sharedReadGaps.map(readGap).join('; ') : 'None confirmed'}.</p>` : ''}
${textCoverage.files.map((file, index) => `${textCoverage.files.length > 1 ? `<h4>File ${index + 1}</h4>` : ''}
${file.scanned ? `<p>Reported scan: ${readGap(file.scanned)}.</p>` : ''}
<ul class="limits">${file.notes.map(note => `<li>${textNote(note)}</li>`).join('')}</ul>`).join('')}`;
  const reportedMuse = deduplicateMuseChats(muse.filter(source => source.source !== 'whatsapp'));
  const whatsappGaps = muse.filter(source => source.source === 'whatsapp').map((source, index) =>
    `<h4>Muse phone file ${index + 1}</h4><ul class="limits">${source.gaps.map(note => `<li>${textNote(note)}</li>`).join('')}</ul>`).join('');
  const museActivity = (texts: boolean, title: string) => {
    const museEvidence = reportedMuse.filter(source => (source.source === 'text-messages') === texts).flatMap(source => source.records.map((row, index) => {
    const label = row.chatType === 'group' ? `Group chat · ${groupChatLabel(row.groupName, row.participants.map(p => p.name))}` :
      row.chatName ?? `${row.chatType === 'unknown' ? 'Unknown chat type' : 'One-to-one chat'} ${index + 1}`;
    const platform = source.source === 'text-messages' ? 'Google Messages' : PLATFORMS[source.source];
    const reported = museContactAt(row);
    const date = reported ? (texts ? formatDay(reported.slice(0, 10)) : reported) : 'Unknown';
    return `<div class="source-row"><div><strong>${platform} · ${escape(label)}</strong>
<small>${texts || row.lastActivityAt ? 'Latest contact reported' : 'Latest sent as returned'}: ${escape(date)}</small></div></div>`;
    }));
    return museEvidence.length ? `<details><summary class="ui-disclosure">${title}</summary>${museEvidence.join('')}</details>` : '';
  };
  const activity = shell({ page: 'activity', title: 'Activity', style: ACTIVITY_SUMMARY_STYLE, reachActions: reachOut,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, ACTIVITY_TIMELINE_SCRIPT, ...(observations ? [ACTIVITY_SCRIPT] : [])],
    data: inspectorDecisions + businessData + `<script id="preview-data" type="application/json">${jsonForHtml({
      observations: observations ? { period: observations.period, messages: observations.messages } : null, days })}</script>`,
    body: activitySummary(activityData, zone, { photoFor }),
    about: `<p>Partial history · ${escape(zone)}</p>
<h3>Google Messages</h3>
${observations ? `<p>Estimated message dates</p>
<section class="cards three" aria-label="Message dates">
<div class="card"><div class="label">Dated messages</div><div id="inside-count" class="metric">—</div></div>
<div class="card"><div class="label">Near range boundary</div><div id="boundary-count" class="metric">—</div></div>
<div class="card"><div class="label">Date uncertain</div><div id="unknown-count" class="metric">—</div></div></section>
<section class="panel"><div class="toolbar"><div><h2>Message activity</h2><small>${windowless ?
  'No date range' :
  escape(range)}</small></div>
<label><span class="label">Conversation</span><select class="ui-select" id="conversation-filter"><option value="">All captured conversations</option>${conversations}</select></label></div>
<div id="timeline" class="timeline" aria-label="Daily observed message counts"></div>
<p id="empty-chart" class="notice">No dated messages in this selection.</p>
<div class="directions"><div><strong id="outgoing-count">—</strong><small>Shown as outgoing</small></div><div><strong id="incoming-count">—</strong><small>Shown as incoming</small></div><div><strong id="direction-unknown">—</strong><small>Direction unknown</small></div></div>
<p id="observation-count" class="muted" role="status"></p></section>` : '<p>No message activity available.</p>'}
${museActivity(false, 'Reported Messenger and Instagram activity')}
${museActivity(true, 'Google Messages activity reported by Muse')}` });

  const csvNote = snapshot.connector === 'google-contacts-csv-snapshot-v1' && !snapshot.sheet ? { 'google-contacts': '(CSV export time)' } : {};
  const autoJoins = autoJoinSection(options.autoJoins);
  const sourcesPage = shell({ page: 'sources', title: 'Sources', style: DECISION_TRANSFER_STYLE + (autoJoins.body ? AUTO_JOIN_STYLE : ''), reachActions: reachOut,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, ...autoJoins.scripts],
    data: businessData + autoJoins.data + `<script id="preview-data" type="application/json">${jsonForHtml({ sources: sources.map(sourceProvenance), namingCoverage: coverage })}</script>`,
    about: `${captureGaps.length ? `<ul class="limits">${captureGaps.map(gap => `<li>${escape(gap)}</li>`).join('')}</ul>` : ''}${textCoverageNotes}${
      whatsappGaps ? `<h3>WhatsApp via Muse</h3><p>Activity is unknown for dates Muse could not read.</p>${whatsappGaps}` : ''}`,
    body: `${options.coverageLedger ? coverageLedgerSection(options.coverageLedger) : ''}
${importSourceSection(sources, snapshot.importedAt, zone, csvNote)}
${autoJoins.body}
${options.remainingIdentityPairs ? `<section class="panel"><h2>People still shown separately</h2>
<p>${options.remainingIdentityPairs} pairs share a name, saved alias, phone number or email without a separation decision.
Check <a href="${LINK_PEOPLE_FILE}">Review links</a> before merging people.</p></section>` : ''}
${reachOut.recordScope ? reachOutBackup() : ''}${transfer}${businessTransfer(snapshot.source === 'google-contacts' ? `google-contacts:${snapshot.dataClass}` : snapshot.namespace)}
${sheetReviewReceipt ? `<section class="panel" id="sheet-changes"><h2>What changed in the Sheet</h2>
<p>Contacts: ${sheetReviewReceipt.added} added, ${sheetReviewReceipt.removed} removed, ${sheetReviewReceipt.edited} edited.</p>
<p>Reviews kept automatically: ${sheetReviewReceipt.carried}. Links needing attention: ${sheetReviewReceipt.needsAttention.length}.</p>
${sheetReviewReceipt.needsAttention.length ? `<ul>${sheetReviewReceipt.needsAttention.map(item => `<li>${item.kind}: ${escape(item.label)}</li>`).join('')}</ul>` : ''}</section>` : ''}
<details class="panel" id="naming-coverage"><summary class="ui-disclosure">Technical details: naming coverage</summary>
${coverage.perSource.map(row => `<p><strong>${escape(row.source)}</strong>: ${row.named} named people,
${row.rawAddress} raw-address people, ${row.unknown} unknown-name people;
${row.unmatchedEmail} unmatched emails, ${row.unmatchedPhone} unmatched phones, ${row.pendingCandidates} pending candidates</p>`).join('')}
<p>Unmatched: ${coverage.unmatchedEmail} email identities, ${coverage.unmatchedPhone} phone identities.
${coverage.pendingCandidates} pending contact candidates.</p>
<p id="candidate-links"><a class="ui-link" href="candidate-links.json">Download possible links</a></p></details>` });
  return { dashboard, reachOut: reachOutPage, connections, people, activity, sources: sourcesPage };
}

// Standalone Connections renderer used by chart consumers.
function renderDashboard(options: DashboardOptions): string {
  return renderWorkspace(options).connections;
}

type LinkPeoplePageOptions = {
  sheetDuplicates?: AutoJoinSummary['duplicates'];
  snapshot: ContactSnapshot;
  sources: FreshnessSource[];
  data: LinkPeopleData | null;
  chrome: WorkspaceChrome;
  businessData: string;
  storeDecisions?: string;
  reachActions: ReachOutData;
};

function renderLinkPeoplePage({ snapshot, sources, data, chrome, businessData, storeDecisions, reachActions, sheetDuplicates }: LinkPeoplePageOptions): string {
  const panel = data ? linkPeoplePanel(data, snapshot.sheet?.spreadsheetId ?? '', trackingScope(snapshot)) : { about: '', style: '', data: '', scripts: [],
    body: `<section class="panel"><p class="ui-empty">${icon('link')}No saved people need link review.</p></section>` };
  const mergeRows = mergeRowsSection(sheetDuplicates);
  return pageShell({ page: 'link-people', title: 'Review links', snapshot, sources, ...panel, chrome, reachActions,
    body: mergeRows + panel.body, style: panel.style + (mergeRows ? AUTO_JOIN_STYLE : ''),
    data: (storeDecisions ?? previewDecisionData(snapshot)) + businessData + panel.data,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, ...panel.scripts] });
}

// Full tag and draft review. Returns '' without a selected Sheet.
function renderTriagePage(options: TriageOptions): string {
  const { snapshot, observations } = options;
  if (!snapshot.sheet) return '';
  const graph = options.graph ?? connectionModel({ observations, gmail: options.gmail, contacts: snapshot.contacts, selfLinks: options.selfLinks,
    timeZone: options.timeZone ?? observations?.period.timeZone ?? null });
  const catalogue = projectFriendshipTagCatalogue(options.friendshipTagCatalogue ?? null, options.friendshipTagRelationships ?? null,
    snapshot.dataClass, options.friendshipTagRules);
  const proposals = options.friendshipTagProposals == null ? null : validateFriendshipTagProposals(options.friendshipTagProposals, snapshot);
  const business = sheetBusinessChoices(snapshot, graph, options.selfLinks);
  const groupGraph = options.groupGraph ?? graph, grouping = groupTagData(snapshot, groupGraph);
  const panel = friendshipTagPanel({ snapshot, catalogue, proposals,
    activity: options.triageActivityByContact ?? triageActivity(snapshot, graph, observations, options.gmail ?? null),
    groups: triageGroups(snapshot, graph),
    groupReview: groupTagPanel(grouping),
    business, addressNames: graph.addressNames, photoFor: options.photoFor });
  const sources = options.sources ?? dashboardSources({ snapshot, observations, muse: [], photoRounds: [] });
  return pageShell({ page: 'triage', title: 'Tag', snapshot, sources, reachActions: options.reachActions,
    selectionEditor: connectionTagEditor(true, false, '', 'triage'),
    timeZone: options.timeZone ?? graph.timeZone, chrome: { ...(options.chrome ?? workspaceChrome(snapshot, [],
      { reviewCount: options.linkPeopleCount ?? 0, photoFor: options.photoFor, addressNames: graph.addressNames,
        portraitKeys: graph.contactPortraitKeys, duplicatePairs: sheetDuplicatePairs(snapshot.contacts, options.selfLinks) })),
      groups: workspaceGroups(groupGraph, groupTagRoutes(grouping)) },
    about: '',
    style: FRIENDSHIP_TAGS_STYLE + GROUP_TAG_STYLE,
    body: linkPeopleNotice(options.linkPeopleCount ?? 0) + panel, connect: true,
    data: sheetBusinessData(business) + previewDecisionData(snapshot),
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, FRIENDSHIP_TAGS_SCRIPT, TRIAGE_SYNC_SCRIPT] });
}

export { connectionAnchors, pageShell, renderDashboard, renderLinkPeoplePage, renderTriagePage, renderWorkspace, workspaceActivity };
export type { PageShell };
