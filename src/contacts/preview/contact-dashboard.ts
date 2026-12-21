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
import { connectionTagData, connectionTagEditor } from './connection-tag-editor.ts';
import { FRIENDSHIP_TAGS_SCRIPT, INLINE_FRIENDSHIP_TAGS_SCRIPT } from './friendship-tag-script.ts';
import { groupTagChartData, groupTagData, groupTagPanel, groupTagReviewData, GROUP_TAG_STYLE } from './group-tag-panel.ts';
import { TRIAGE_SYNC_SCRIPT } from './triage-sync-client.ts';
import { WORKSPACE_SAVING_SCRIPT } from './workspace-saving.ts';
import { EDIT_STORE_SCRIPT, EDIT_STORE_STYLE } from './edit-store-client.ts';
import { TRIAGE_SYNC_ORIGIN } from '../model/triage-sync-protocol.ts';
import { messagesRosterActivity, prefersSharedActivity, triageActivity, triageGroups } from './triage-activity.ts';
import { projectFriendshipTagCatalogue, validateFriendshipTagProposals } from '../model/friendship-tag-data.ts';
import type { FriendshipTagRelationship, FriendshipTagRules } from '../model/friendship-tag-data.ts';
import { ACTIVITY_SCRIPT, dashboardBrand } from './dashboard-assets.ts';
import { localDate } from '../core/period.ts';
import { FRESHNESS_SCRIPT, FRESHNESS_STYLE, displayZone, formatDay, formatInstant, freshnessSummary, importSourceSection, sourceCards } from './source-freshness.ts';
import { dashboardSources, sourceProvenance } from '../model/source-coverage.ts';
import type { FreshnessSource } from '../model/source-coverage.ts';
import { indexDirectContacts, prepareReachOut } from './reach-out.ts';
import { savedGroupDates } from './contact-dates.ts';
import type { ReachOutData, ReachOutDisplay } from './reach-out.ts';
import { reachOutAbout, reachOutPanel, workspaceReachOutData, HOME_REACH_STYLE, REACH_OUT_SCRIPT, STORE_REACH_OUT_SCRIPT, REACH_OUT_STYLE } from './reach-out-panel.ts';
import { decisionTransferData, decisionTransferPanel, DECISION_TRANSFER_SCRIPT, DECISION_TRANSFER_STYLE } from './decision-transfer-panel.ts';
import { LINK_PEOPLE_FILE, linkPeopleNotice, linkPeoplePanel } from './link-people-panel.ts';
import { AUTO_JOIN_STYLE, autoJoinSection } from './auto-join-panel.ts';
import type { AutoJoinSummary } from './link-people-data.ts';
import { trackingScope } from './tracking-choice.ts';
import type { LinkPeopleData } from './link-people-data.ts';
import type { TriageActivity } from './triage-activity.ts';
import { businessList, businessTransfer, CHART_PREFERENCES_SCRIPT, sheetBusinessChoices, sheetBusinessData } from './chart-preferences.ts';
import { activityRows, activitySummary, ACTIVITY_SUMMARY_STYLE, ACTIVITY_TIMELINE_SCRIPT } from './activity-summary.ts';
import { peopleDirectory, PEOPLE_SCRIPT, PEOPLE_STYLE } from './people-directory.ts';
import { homePage } from './workspace-home.ts';
import { icon, pageHeading, workspaceChrome, workspaceGroups, workspaceHeader, workspaceFind, workspaceDetails, workspaceData, WORKSPACE_SCRIPT,
  PORTRAIT_SCRIPT, PORTRAIT_STYLE,
  type WorkspacePage, type WorkspaceChrome } from './workspace-ui.ts';
import { WORKSPACE_STYLE } from './workspace-style.ts';
import { CONTACT_INFO_SCRIPT, CONTACT_INFO_STYLE } from './contact-info.ts';

// Shared page typography and controls for every workspace page, including the standalone triage page.
const BASE_STYLE = `.cards.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--space-grid);margin-bottom:var(--space-section)}
.metric{font-size:34px;font-weight:750;letter-spacing:-1px}.label{font-size:var(--text-caption);text-transform:uppercase;letter-spacing:1px;color:var(--muted)}
.toolbar{display:flex;justify-content:space-between;align-items:center;gap:16px}.toolbar select{width:auto;max-width:250px}.timeline{display:flex;align-items:end;gap:8px;min-height:190px;padding:20px 0 6px;overflow:auto}.timeline-day{min-width:32px;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:end;gap:5px;align-self:stretch}.bar{width:100%;max-width:40px;min-height:2px;background:#df806a;border-radius:5px 5px 0 0}.bar-value,.day-label{font-size:var(--text-caption);color:var(--muted)}.directions{display:flex;flex-wrap:wrap;gap:var(--space-edge);padding-top:var(--space-card);border-top:1px solid var(--line-soft);margin-top:var(--space-3)}.directions strong{font-size:var(--text-title);display:block}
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
  nativeMeta?: readonly Pick<NativeMetaInput, 'source' | 'records' | 'gaps' | 'retrievedAt' | 'builtAt'>[];
  sources?: FreshnessSource[];
  coverage?: ReturnType<typeof namingCoverage>;
  graph?: ConnectionModel;
  activityGraph?: ConnectionModel;
  reachOutRecord?: { value: unknown };
  linkPeopleIds?: string[];
  linkPeopleCount?: number;
  // Automatic name joins and Sheet-internal duplicates shown on Sources.
  autoJoins?: AutoJoinSummary;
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
  connect?: string;
}

function pageShell({ page, title, snapshot, sources, style, stylePins = [], body, about, timeZone, scripts, rendererScript, pins = [], data = '',
  chrome = workspaceChrome(snapshot, [], { reviewCount: 0 }), connect, reachActions, legacyConnectionAnchors, heading: customHeading, selectionEditor }: PageShell): string {
  const zone = displayZone(timeZone), home = page === 'home';
  const connections = page === 'connections', tagging = page === 'triage';
  // Owner pages keep every edit in the helper's store; the edit store script must run before any page script reads storage.
  const owner = snapshot.dataClass === 'private';
  const saveStatus = owner;
  const all = [...(owner ? [EDIT_STORE_SCRIPT] : []), CONTACT_INFO_SCRIPT, PORTRAIT_SCRIPT, ...scripts,
    ...(reachActions ? [reachActions.storeBacked ? STORE_REACH_OUT_SCRIPT : REACH_OUT_SCRIPT] : []), FRESHNESS_SCRIPT, WORKSPACE_SCRIPT,
    ...(saveStatus ? [WORKSPACE_SAVING_SCRIPT] : [])];
  const pinned = [...new Set([...all, ...pins])].map(scriptHash).sort();
  const sourceStatus = connections || home ? '' : freshnessSummary(sources, snapshot.importedAt, page === 'sources' ? '#data-sources' : undefined);
  const updated = `<p class="footer">Last updated <time datetime="${escape(snapshot.importedAt)}">${escape(formatDay(snapshot.importedAt, zone))}</time></p>`;
  const intro = tagging ? 'Record where you know people from.' :
    page === 'link-people' ? 'Compare names from your conversations with people saved in your Sheet.' :
      page === 'sources' ? 'See what is saved and what needs a refresh.' : '';
  const heading = home ? `<div class="home-heading"><h1 id="home-greeting">Welcome</h1><p id="home-date" class="muted"></p></div>` :
    connections ? `<div class="connections-heading"><h1 id="graph-heading">Connections</h1><div>${updated}<a href="sources.html">Sources</a></div></div>` :
      customHeading ?? pageHeading(title, intro);
  const css = `${BASE_STYLE}
${PROFILE_BADGE_STYLE}${PORTRAIT_STYLE}
${page === 'sources' ? FRESHNESS_STYLE : ''}
${style}
${WORKSPACE_STYLE}
${CONTACT_INFO_STYLE}${owner ? `\n${EDIT_STORE_STYLE}` : ''}`;
  const pinnedStyles = [css, ...stylePins].map(scriptHash).join(' ');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${pinned.join(' ')}; style-src ${pinnedStyles}; img-src 'self' data:; connect-src ${connect ?? (snapshot.sheet || owner ? "'self'" : "'none'")};${saveStatus && snapshot.sheet && !chrome.storeBacked && !tagging ? " frame-src 'self';" : ''} base-uri 'none'; form-action 'none'">
<link rel="icon" type="image/webp" href="${dashboardBrand().icon}">
<title>Heartbeat — ${escape(title)}</title><style>${css}</style></head><body data-workspace-page="${page}">
${workspaceHeader(page, !!snapshot.sheet, chrome.reviewCount, saveStatus)}
<main><div class="app-main-head">${heading}${workspaceFind()}</div>${body}
${about ? `<details class="panel about-data"><summary>About this data</summary>${about}</details>` : ''}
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
  const groupDates = savedGroupDates(activityGraph, snapshot.importedAt);
  const photoFor = contactPhotoFor(graph, options.localPhotos);
  const ownerKeys = new Set(graph.nodes.filter(node => node.isOwner).map(node => node.sheetContactKey));
  const groupTagging = groupTagData(snapshot, graph);
  const chrome = workspaceChrome(snapshot, activityData, { reviewCount: options.linkPeopleCount ?? 0,
    photoFor, connectionsByContact, addressNames: graph.addressNames, portraitKeys: graph.contactPortraitKeys,
    groupDates, groups: workspaceGroups(graph, groupTagRoutes(groupTagging)),
    untaggableIds: new Set(snapshot.contacts.filter(contact => ownerKeys.has(contact.sourceKey)).map(contact => contact.id)) });
  const business = sheetBusinessChoices(snapshot, graph, selfLinks);
  const reachOut = prepareReachOut({ snapshot, graph, observations, selfLinks, reachOutRecord: options.reachOutRecord,
    directIndex, chartIndex, business, groupDates });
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
  return { graph, ownerZone, zone, directIndex, connectionsByContact, activityData, groupDates, business, reachOut, activityByContact,
    photoFor, chrome, groupTagging, reachOutDisplay: { directActivity, sharedActivity: Object.fromEntries(sharedByContact) } };
}

function groupTagRoutes(data: ReturnType<typeof groupTagData>) {
  return new Map(data?.groups.map(({ id, route, members }) => [id, {
    route, canTag: members.some(member => member.id && !member.owner)
  }]));
}

function renderWorkspace(options: DashboardOptions, preparedActivity = workspaceActivity(options)) {
  const { snapshot, observations, suggestions, muse = [], nativeMeta = [], selfLinks = null, gmail = null,
    peopleLinks = null, googlePhotos = null, sheetReviewReceipt,
    sources = dashboardSources({ snapshot, observations, muse, nativeMeta, photoRounds: [], gmail, googlePhotos }) } = options;
  const { graph, ownerZone, zone, directIndex, connectionsByContact, activityData, groupDates, business, reachOut, activityByContact, reachOutDisplay, photoFor, chrome, groupTagging } =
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
<p>Record where you know people from and review any drafts awaiting Sheet saving.</p>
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
  const reviewLink = reviewIds.length ? `<a id="link-person" class="connection-quiet" href="${LINK_PEOPLE_FILE}?search=1" data-people="${escape(reviewIds.join(' '))}" hidden>Link to a saved contact</a>` : '';
  const chartScript = connectionsScript(reviewIds.length > 0);
  const assets = connectionAssets();
  const businessData = sheetBusinessData(business, graph);
  const helperManaged = snapshot.dataClass === 'private';
  const reachOutHTML = reachOutPanel(reachOut, reachOutDisplay, { helperManaged });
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
${reachOutHTML}
${tagLink}${transfer}${businessTransfer(snapshot.source === 'google-contacts' ? `google-contacts:${snapshot.dataClass}` : snapshot.namespace)}`;
  const connectionAbout = `${hasGraph ? connectionsAbout(graph) : ''}${reachOutAbout(helperManaged ? 'helper' : 'record')}`;
  const connections = shell({ page: 'connections', title: 'Connections',
    style: `${assets.style}
${CONNECTIONS_STYLE}
${REACH_OUT_STYLE}${DECISION_TRANSFER_STYLE}${tagEditor ? FRIENDSHIP_TAGS_STYLE + GROUP_TAG_STYLE : ''}`,
    body: connectionBody, about: connectionAbout,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, REACH_OUT_SCRIPT,
      ...inlineScripts, ...(tagEditor && hasGraph ? [TRIAGE_SYNC_SCRIPT] : []), ...(hasGraph ? [assets.script, chartScript] : [])],
    selectionEditor: hasGraph ? undefined : selectionEditor,
    connect: tagEditor && hasGraph ? `'self' ${TRIAGE_SYNC_ORIGIN}` : undefined,
    rendererScript: hasGraph ? assets.script : undefined,
    pins: [assets.script, chartScript],
    data: `${assets.notice}${businessData}${hasGraph || photoURLs.size ? `\n<script id="connections-data" type="application/json">${jsonForHtml(connectionData(graph, false, options.localPhotos))}</script>` : ''}${
      groupTagChartData(groupTagging, options.friendshipTagRelationships)}${groupTagReviewData(groupTagging)}${inlineTagData(tagData)}` });
  const dashboard = shell({ page: 'home', title: 'Home', selectionEditor,
    style: REACH_OUT_STYLE + HOME_REACH_STYLE + DECISION_TRANSFER_STYLE + (tagEditor ? FRIENDSHIP_TAGS_STYLE : ''),
    legacyConnectionAnchors: connectionAnchors(connectionBody, connectionAbout),
    body: homePage(snapshot, chrome, activityData, reachOutPanel(reachOut, reachOutDisplay, { compact: true, helperManaged }),
      { grouping: groupTagging ?? undefined }) + transfer,
    about: '', scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, REACH_OUT_SCRIPT, ...inlineScripts],
    data: businessData + selectionTagData + (photoURLs.size ? `<script id="connections-data" type="application/json">${jsonForHtml({
      photos: [...photoURLs] })}</script>` : '') });

  const linkedTexts = [...directIndex.chats.values()].some(chat => chat.platform === 'messages' &&
    directIndex.activityContactsByChat.has(chat.id));
  const linkedGroups = graph.chats.some(chat => chat.platform === 'messages' && chat.kind === 'group' && chat.members.length);
  const people = shell({ page: 'people', title: 'People', selectionEditor, style: PEOPLE_STYLE + (tagEditor ? FRIENDSHIP_TAGS_STYLE : ''), reachActions: reachOut,
    heading: pageHeading('People', 'Everyone you keep in touch with, newest contact first.'),
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, PEOPLE_SCRIPT, ...inlineScripts],
    data: inspectorDecisions + businessData + selectionTagData + `<script id="preview-data" type="application/json">${jsonForHtml({ contacts: withoutChristianStatus(snapshot.contacts) })}</script>`,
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
    body: `${reviewNotice}${peopleDirectory(snapshot, activityData, directIndex.activityNodesByContact, zone, {
      groupDates,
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
  const activity = shell({ page: 'activity', title: 'Activity', style: ACTIVITY_SUMMARY_STYLE, reachActions: reachOut,
    heading: pageHeading('Activity', 'Saved contact with people, day by day.'),
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, ACTIVITY_TIMELINE_SCRIPT, ACTIVITY_SCRIPT],
    data: inspectorDecisions + businessData + `<script id="preview-data" type="application/json">${jsonForHtml({
      observations: observations ? { period: observations.period, messages: observations.messages } : null, days })}</script>`,
    body: activitySummary(activityData, zone, { photoFor }),
    about: `<p>This page shows saved activity, not your full history. Only one-to-one activity is shown as contact with someone. Group, shared email and unlinked threads are listed separately. Only activity with a usable date appears on a day.</p>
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
  const autoJoins = autoJoinSection(options.autoJoins);
  const sourcesPage = shell({ page: 'sources', title: 'Sources', style: autoJoins.body ? AUTO_JOIN_STYLE : '', reachActions: reachOut,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, ...autoJoins.scripts],
    data: inspectorDecisions + businessData + autoJoins.data + `<script id="preview-data" type="application/json">${jsonForHtml({ sources: sources.map(sourceProvenance), namingCoverage: coverage })}</script>`,
    about: `<p>Retrieval means when the data was collected, not when this page was built or when the latest message was sent.
Retrieval ages use this device's clock. Rebuilding the page doesn't refresh any source.</p><p>${escape(coverage.basis)}</p>`,
    body: `${importSourceSection(sources, snapshot.importedAt, zone, csvNote)}
${autoJoins.body}
${snapshot.dataClass === 'private' ? `<section class="panel" id="saved-edits"><h2>Where changes are saved</h2>
${snapshot.sheet && !chrome.storeBacked ? '<p><strong>Google Sheet:</strong> Friendship tags, Christian marks, households and notes, after a confirming read.</p>' : ''}
<p><strong>Heartbeat's private files:</strong> Pending Sheet drafts, Review links choices, reach-out choices and business marks saved in Heartbeat survive rebuilds and browser storage loss.</p>
<p><strong>This browser:</strong> View preferences, the helper connection, household save warnings and older changes that haven't moved to Heartbeat.</p></section>` : ''}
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
  return { dashboard, connections, people, activity, sources: sourcesPage };
}

// Standalone Connections renderer used by chart consumers.
function renderDashboard(options: DashboardOptions): string {
  return renderWorkspace(options).connections;
}

type LinkPeoplePageOptions = {
  snapshot: ContactSnapshot;
  sources: FreshnessSource[];
  data: LinkPeopleData | null;
  chrome: WorkspaceChrome;
  businessData: string;
  storeDecisions?: string;
  reachActions: ReachOutData;
};

function renderLinkPeoplePage({ snapshot, sources, data, chrome, businessData, storeDecisions, reachActions }: LinkPeoplePageOptions): string {
  const panel = data ? linkPeoplePanel(data, snapshot.sheet?.spreadsheetId ?? '', trackingScope(snapshot), snapshot.dataClass === 'private') : { about: '', style: '', data: '', scripts: [],
    body: `<section class="panel"><p class="ui-empty">${icon('link')}No saved people need link review.</p></section>` };
  return pageShell({ page: 'link-people', title: 'Review links', snapshot, sources, ...panel, chrome, reachActions,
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
  const transfer = snapshot.dataClass === 'synthetic' ? decisionTransferPanel(snapshot.sheet.spreadsheetId, null,
    { dataClass: snapshot.dataClass, tab: snapshot.sheet.selectedTab }) : '';
  return pageShell({ page: 'triage', title: 'Tag', snapshot, sources, reachActions: options.reachActions,
    selectionEditor: connectionTagEditor(true, false, '', 'triage'),
    timeZone: options.timeZone ?? graph.timeZone, chrome: { ...(options.chrome ?? workspaceChrome(snapshot, [],
      { reviewCount: options.linkPeopleCount ?? 0, photoFor: options.photoFor, addressNames: graph.addressNames,
        portraitKeys: graph.contactPortraitKeys })),
      groups: workspaceGroups(groupGraph, groupTagRoutes(grouping)) },
    about: '<p>These contacts come from the saved Sheet. Check the sidebar to see whether a change has reached the Sheet.</p>',
    style: `${FRIENDSHIP_TAGS_STYLE}${GROUP_TAG_STYLE}${transfer ? DECISION_TRANSFER_STYLE : ''}`,
    body: linkPeopleNotice(options.linkPeopleCount ?? 0) + panel + transfer, connect: `'self' ${TRIAGE_SYNC_ORIGIN}`,
    data: sheetBusinessData(business) + (!transfer && options.reachActions ? previewDecisionData(snapshot) : ''),
    scripts: [CHART_PREFERENCES_SCRIPT, FRIENDSHIP_TAGS_SCRIPT, TRIAGE_SYNC_SCRIPT,
      ...(transfer || options.reachActions ? [DECISION_TRANSFER_SCRIPT] : [])] });
}

export { connectionAnchors, pageShell, renderDashboard, renderLinkPeoplePage, renderTriagePage, renderWorkspace, workspaceActivity };
export type { PageShell };
