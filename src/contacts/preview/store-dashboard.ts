import { gzipSync } from 'node:zlib';
import { escape, hashJSON, jsonForHtml } from '../core/lib.ts';
import { GRAPHITI_SCRIPT_ID } from '../core/renderer-pin.ts';
import { localDate } from '../core/period.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { ringForDay, PLATFORMS } from '../model/connection-graph.ts';
import type { ConnectionModel, GraphChat, GraphNode } from '../model/connection-types.ts';
import type { ContactSnapshot, PreviewContact } from '../model/contact-data.ts';
import { chartTag, dashboardChartKey } from '../model/decision-keys.ts';
import { createFriendshipTagResolver } from '../model/friendship-tag-data.ts';
import { friendshipTagKey } from '../model/sheet-tables.ts';
import type { FreshnessSource } from '../model/source-coverage.ts';
import { FACEBOOK_ACCOUNTS_CENTER_PROFILE } from '../sources/native-meta-profiles.ts';
import type { DashboardProjection } from '../store/dashboard-summary.ts';
import { connectionsAbout, connectionsPanel, CONNECTIONS_SCRIPT, CONNECTIONS_STYLE } from './connection-panel.ts';
import { connectionAssets, connectionData } from './connection-network.ts';
import { connectionAnchors, pageShell, renderLinkPeoplePage, type PageShell } from './contact-dashboard.ts';
import { decisionTransferData, decisionTransferPanel, DECISION_TRANSFER_SCRIPT, DECISION_TRANSFER_STYLE } from './decision-transfer-panel.ts';
import { friendshipTagPanel, FRIENDSHIP_TAGS_STYLE } from './friendship-tag-panel.ts';
import { connectionTagData, connectionTagEditor } from './connection-tag-editor.ts';
import { rankActivity, type ActivityBasis } from './triage-activity.ts';
import { FRIENDSHIP_TAGS_SCRIPT, STORE_INLINE_FRIENDSHIP_TAGS_SCRIPT } from './friendship-tag-script.ts';
import { reachOutPanel, workspaceReachOutData, HOME_REACH_STYLE, STORE_REACH_OUT_SCRIPT, REACH_OUT_STYLE } from './reach-out-panel.ts';
import { contactMethods, type ReachOutCandidate, type ReachOutData, type ReachOutMember } from './reach-out.ts';
import { formatDay, formatInstant, importSourceSection } from './source-freshness.ts';
import { businessList, BUSINESS_ROW_SCRIPT, CHART_PREFERENCES_SCRIPT, sheetBusinessChoices, sheetBusinessData } from './chart-preferences.ts';
import { activitySummary, latestActivityOrder, ACTIVITY_SUMMARY_STYLE, ACTIVITY_TIMELINE_SCRIPT, type ActivityRow } from './activity-summary.ts';
import { peopleDirectory, PEOPLE_SCRIPT, PEOPLE_STYLE } from './people-directory.ts';
import { homePage } from './workspace-home.ts';
import { icon, workspaceChrome, workspaceGroups } from './workspace-ui.ts';
import type { ReachOutGroup } from './reach-out.ts';

const MAX_GRAPH_PEOPLE = 120;
const NATIVE_EXPORTS = new Map<string | undefined, string>([
  ['instagram-accounts-center-v1', 'Instagram native exports'], ['groupme-export-v1', 'GroupMe native exports']]);
const dayOrder = (a: { latestDay: string }, b: { latestDay: string }) => b.latestDay.localeCompare(a.latestDay);
const evidenceOrder = (a: DashboardProjection['direct'][number], b: DashboardProjection['direct'][number]) =>
  dayOrder(a, b) || Number(!a.latestAt) - Number(!b.latestAt) ||
  (a.latestAt && b.latestAt ? Date.parse(b.latestAt) - Date.parse(a.latestAt) : 0);
const STYLE = `.directory-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:12px}
.directory-grid .panel{margin:0;padding:14px;overflow-wrap:anywhere}.directory-grid ul{padding-left:20px}
.activity-scroll{overflow:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;vertical-align:top;border-bottom:1px solid var(--line-soft)}`;

// Keep the store chart in one offline file. Decoding does not grant execution
// or styling permission: the browser still checks every asset's CSP hash.
const LOAD_CONNECTIONS_SCRIPTS = `
window.heartbeatConnectionsReady=(async()=>{
const message=document.getElementById('connections-error');
message.textContent='Loading connections…';
try{
const packed=document.getElementById('connections-bundle');
const bytes=Uint8Array.from(atob(packed.textContent),ch=>ch.charCodeAt(0));
const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
const {tags,css,scripts}=JSON.parse(await new Response(stream).text());
const style=document.createElement('style');
style.textContent=css;
document.head.insertBefore(style,document.head.querySelector('style'));
if(!style.sheet)throw new Error('Connections styles could not load');
const data=document.createElement('script');
data.id='friendship-tag-data';data.type='application/json';data.textContent=tags;packed.before(data);
for(const [id,text] of scripts){
const script=document.createElement('script');
if(id)script.id=id;
script.textContent=text;document.body.append(script);
}
if(!window.heartbeatRefreshChart||!window.heartbeatShowConnectionTags)throw new Error('Connections scripts could not start');
packed.remove();
document.dispatchEvent(new Event('heartbeat-chart-identities'));
}catch(error){
message.hidden=false;
message.textContent='Connections could not open. People, Activity and Sources are still available.';
throw error;
}
})();`;

function indexRows<T>(rows: readonly T[], key: (row: T) => string | null): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    if (id === null) continue;
    const group = index.get(id) ?? [];
    group.push(row);
    index.set(id, group);
  }
  return index;
}

export function renderStoreDashboard(dataClass: unknown, p: DashboardProjection) {
  requireSyntheticV2(dataClass);
  const { people, households, methods, direct, tags, window, decisions } = p;
  const visible = people.filter(person => person.isSelf !== 1);
  const personMethods = indexRows(methods, method => method.personId);
  const sharedMethods = indexRows(methods, method => method.householdId);
  const personTags = indexRows(tags, tag => tag.personId);
  const catalogue = { tags: p.catalogue.map(tag => tag.label),
    relationships: p.catalogue.flatMap(tag => tag.parents.map(parent => ({ child: tag.label, parent }))) };
  const resolveTags = createFriendshipTagResolver(catalogue.relationships, friendshipTagKey);
  const lineages = indexRows(direct, row => row.personId);
  for (const rows of lineages.values()) rows.sort(evidenceOrder);
  const participation = indexRows(p.groupDates ?? [], row => row.personId);
  const reachLineages = p.reachOutDirect ? indexRows(p.reachOutDirect, row => row.personId) : lineages;
  function groupDatesByKey(index: typeof participation) {
    const dates = new Map<string, ReachOutGroup[]>();
    for (const [personId, rows] of index) {
      rows.sort((a, b) => b.at.localeCompare(a.at) || a.size - b.size);
      dates.set(dashboardChartKey(personId), rows.map(({ day, at, size, snapshot, platform }) =>
        ({ day, at, size, snapshot, source: PLATFORMS[platform] })));
    }
    return dates;
  }
  const groupDates = groupDatesByKey(participation);
  const reachGroupDates = p.reachOutGroupDates ? groupDatesByKey(indexRows(p.reachOutGroupDates, row => row.personId)) : groupDates;
  const name = (person: typeof people[number]) => person.name ?? 'Unnamed person';
  const addresses = (rows: typeof methods = []): (PreviewContact['addresses'][number] & { label?: string })[] =>
    rows.map(row => ({ type: row.kind, value: row.raw, ...(row.label && { label: row.label }) }));
  const byHousehold = indexRows(visible, person => person.householdId);
  const householdsById = new Map(households.map(row => [row.id, row]));
  function latestDay(personId: string) {
    const directDay = lineages.get(personId)?.[0]?.latestDay ?? '';
    const groupDay = participation.get(personId)?.[0]?.day ?? '';
    return groupDay > directDay ? groupDay : directDay;
  }
  const graphPeople = visible.filter(person => latestDay(person.id)).sort((a, b) =>
    latestDay(b.id).localeCompare(latestDay(a.id)) || a.id.localeCompare(b.id));
  const chartedPeople = graphPeople.slice(0, MAX_GRAPH_PEOPLE).map(person =>
    ({ person, editKey: dashboardChartKey(person.id), id: `p-${hashJSON(person.id)}` }));
  const connectionsByContact = new Map(chartedPeople.map(({ editKey, id }) => [editKey, id]));
  const candidates = new Map<string, ReachOutCandidate>();
  for (const person of visible) {
    if (person.isAlias) continue;
    const household = person.householdId === null ? null : householdsById.get(person.householdId);
    const id = JSON.stringify(household ? ['household', household.id] : ['person', person.id]);
    const roster = household ? byHousehold.get(household.id) ?? [] : [];
    const hasAlias = roster.some(row => row.isAlias);
    const candidate = candidates.get(id) ?? { id, label: hasAlias ? undefined : household?.label, members: [], ...(household && {
      household: { id: household.id, membership: roster.filter(row => !row.isAlias).map(row => row.id).sort(),
        methods: hasAlias ? [] : contactMethods(addresses(sharedMethods.get(household.id))) }
    }) };
    const rows = reachLineages.get(person.id) ?? [];
    const connectionId = connectionsByContact.get(dashboardChartKey(person.id));
    const savedTags = personTags.get(person.id)?.map(tag => tag.label) ?? [];
    const member: ReachOutMember = { id: person.id, name: name(person),
      ...(connectionId && { connectionId, connectionActions: true as const }),
      methods: contactMethods(addresses(personMethods.get(person.id))),
      tags: savedTags, inheritedTags: resolveTags(savedTags).inherited.map(parent => parent.tag),
      filters: [{ tag: chartTag('', dashboardChartKey(person.id)) }],
      businessTag: chartTag('', dashboardChartKey(person.id)),
      direct: rows.map(row => ({ day: row.latestDay, at: row.latestAt, coverage: row.latestCoverage,
        snapshot: row.latestObservedAt, platform: PLATFORMS[row.platform] })),
      group: reachGroupDates.get(dashboardChartKey(person.id)),
      desiredMonths: person.interval ?? household?.interval ?? null,
      samples: rows.flatMap(row => row.contactDays ? [row.contactDays] : []) };
    if (person.name) candidate.members.push(member);
    candidates.set(id, candidate);
  }
  const names = new Map(visible.map(person => [person.id, name(person)]));
  const graph: ConnectionModel = { nodes: [], groups: [], chats: [], linkedPhotos: [],
    selfIdentified: people.some(person => person.isSelf === 1), selfHidden: 0, asOf: null, timeZone: window.timeZone };
  const groupChats = new Map<string, GraphChat>();
  // Rings count back from the dashboard's as-of day (the day it is built for), not each source's saved day.
  const ringDay = localDate(window.asOf, window.timeZone);
  graph.ringDay = ringDay;
  const ringFor = (day: string | null) => ringForDay(day, ringDay);
  for (const { person, editKey, id } of chartedPeople) {
    const rows = lineages.get(person.id) ?? [], newest = rows[0], label = name(person);
    const groups = participation.get(person.id) ?? [], day = latestDay(person.id);
    const groupLatest = groups.length > 0 && (!newest || groups[0].day > newest.latestDay);
    const ring = ringFor(day);
    const platforms = [...new Set([...rows, ...groups].map(row => row.platform))];
    const node: GraphNode = { id, label, editKey, sheetContactKey: editKey,
      initials: label.split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toUpperCase(),
      ring: ring.id, ringLabel: ring.label, kind: rows.length ? 'direct' : 'group', lastActivity: day,
      lastNote: groupLatest ? 'Last contacted in a group chat.' : 'Last contacted one-to-one.',
      platforms, platformLabels: platforms.map(platform => PLATFORMS[platform]), chats: [],
      photo: null, identityNote: 'Reviewed match · Partial history' };
    for (const row of rows) {
      const chatId = `c-${hashJSON([id, row.accountId, row.importId])}`;
      node.chats.push(chatId);
      graph.chats.push({ id: chatId, platform: row.platform, kind: 'one-to-one', label,
        latest: row.latestAt ?? row.latestDay, asOf: row.latestObservedAt ? localDate(row.latestObservedAt, window.timeZone) : null, members: [id] });
    }
    for (const row of groups) {
      let chat = groupChats.get(row.threadId);
      if (!chat) {
        chat = { id: `g-${hashJSON(row.threadId)}`, platform: row.platform, kind: 'group', label: `${PLATFORMS[row.platform]} group chat`,
          latest: row.at, asOf: row.snapshot, members: [], membersKnown: false, unlinkedMembers: row.size - 1,
          groupActivity: { size: row.size, snapshot: row.snapshot, members: [] } };
        groupChats.set(row.threadId, chat);
        graph.chats.push(chat);
      }
      if (row.at > chat.latest) chat.latest = row.at;
      node.chats.push(chat.id);
      chat.members.push(id);
      chat.groupActivity.members.push([id, row.at]);
    }
    graph.nodes.push(node);
  }
  for (const chat of groupChats.values()) {
    const day = localDate(chat.latest, window.timeZone);
    const ring = ringFor(day);
    chat.unlinkedMembers = Math.max(0, chat.unlinkedMembers - chat.members.length);
    graph.groups.push({ id: `thread-${chat.id}`, label: chat.label, initials: 'GC', kind: 'group', groupChat: chat.id,
      ring: ring.id, ringLabel: ring.label, lastActivity: day, lastNote: 'Latest saved shared activity in this chat.',
      platforms: [chat.platform], platformLabels: [PLATFORMS[chat.platform]], chats: [chat.id], photo: null,
      identityNote: 'Only reviewed people with shared activity are shown.' });
  }
  for (const row of p.whatsapp ?? []) {
    const group = row.kind === 'group';
    const label = group ? 'WhatsApp group chat' : 'WhatsApp conversation';
    const day = localDate(row.latest, window.timeZone);
    const asOf = row.retrievedAt ? localDate(row.retrievedAt, window.timeZone) : null;
    const ring = ringFor(day);
    graph.chats.push({ id: row.id, platform: 'whatsapp', kind: row.kind, label,
      latest: row.latest, asOf, members: [], membersKnown: false });
    const node: GraphNode = { id: `thread-${row.id}`, label, initials: 'WA', kind: row.kind,
      ...(group && { groupChat: row.id }), ring: ring.id, ringLabel: ring.label,
      lastActivity: day, lastNote: 'Last known WhatsApp activity.',
      platforms: ['whatsapp'], platformLabels: [PLATFORMS.whatsapp], chats: [row.id], photo: null,
      identityNote: 'No verified one-to-one contact. Past membership unknown.' };
    (group ? graph.groups : graph.nodes).push(node);
  }
  const snapshot: ContactSnapshot = { schemaVersion: 1, dataClass, source: 'google-sheets',
    connector: 'google-sheets-contacts-snapshot-v1', inputDigest: p.sourceDigest, namespace: p.workbookId,
    importedAt: p.builtAt, ignoredRows: 0, contacts: visible.map((person): PreviewContact => ({
      id: person.id, idKind: 'provider', sourceKey: dashboardChartKey(person.id), personId: person.id, displayName: person.name,
      addresses: addresses(personMethods.get(person.id)), sheet: { fields: {}, householdReview: null,
        householdId: person.householdId, householdStatus: person.householdId ? 'explicit' : 'blank',
        friendshipTags: personTags.get(person.id)?.map(tag => tag.label) ?? [] } })),
    sheet: { spreadsheetId: p.workbookId, selectedTab: p.peopleTab, retrievedAt: null, asOf: null,
      households: Object.fromEntries(households.map(row => [row.id, { label: row.label, people: (byHousehold.get(row.id) ?? []).map(person => person.id) }])),
      identityFingerprint: p.sourceDigest, friendshipTagsColumn: true } };
  const coverage: FreshnessSource['coverage'] = {
    start: null, end: null, completeness: 'unknown', basis: 'No complete period inferred from saved data' };
  const sourceStatus: FreshnessSource[] = [{ source: 'google-sheets', family: 'google-sheets', label: 'Selected Sheet v2 cache',
    retrievedAt: p.sheetObservedAt ?? null, asOf: null, coverage, savedCount: { value: visible.length, unit: 'contact' } }];
  const unavailableSources: string[] = [];
  for (const [platform, rows] of indexRows(p.sources, row => row.platform)) {
    const family = rows[0].platform;
    const facebook = rows.some(row => row.profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE);
    const secureStorage = rows.some(row => row.profile === 'messenger-secure-storage-v1');
    const native = rows.every(row => row.profile === rows[0].profile) ? NATIVE_EXPORTS.get(rows[0].profile) : undefined;
    const label = family === 'whatsapp' ? 'WhatsApp saved exports' : native ?? PLATFORMS[family];
    const unavailableImport = (row: typeof rows[number]) => row.status === 'failed' || row.status === 'unsupported';
    const unavailable = rows.every(unavailableImport);
    for (const [profile, lineage] of indexRows(rows, row => row.profile ?? '')) {
      if (!lineage.every(unavailableImport)) continue;
      unavailableSources.push(profile === FACEBOOK_ACCOUNTS_CENTER_PROFILE ? 'Facebook Accounts Center' :
        profile === 'messenger-secure-storage-v1' ? 'Messenger Secure Storage' : PLATFORMS[family]);
    }
    const basis = unavailable ? 'No usable import; saved evidence is unavailable' :
      family === 'whatsapp' ? 'Selected exports only; unselected chats, historical rosters and complete history are unknown' :
      facebook && secureStorage ? 'Facebook Accounts Center and Messenger secure storage are separate candidate lineages; possible overlap is not combined' :
      facebook ? 'Facebook Accounts Center candidate export; complete history is unknown' : coverage.basis;
    sourceStatus.push({ source: platform, family, label, usable: !unavailable, hasFailedSave: rows.some(row => row.status === 'failed'),
      retrievedAt: rows.length === 1 && !unavailable ? rows[0].retrievedAt : null,
      asOf: null, coverage: { ...coverage, basis,
        completeness: family !== 'whatsapp' && rows.every(row => row.status === 'partial') ? 'partial' : 'unknown' },
      ...(rows.length > 1 && { retrievals: rows.map(row => ({
        label: facebook ? `${row.profile} (${row.id})` : row.id, retrievedAt: unavailableImport(row) ? null : row.retrievedAt,
        usable: !unavailableImport(row)
      })) }) });
  }
  const latestDirect: ActivityRow[] = visible.flatMap(person => (lineages.get(person.id) ?? []).map(row =>
    ({ id: person.id, contactKey: dashboardChartKey(person.id), businessTag: chartTag('', dashboardChartKey(person.id)), name: name(person), platform: row.platform,
      day: row.latestDay, at: row.latestAt, direct: true })));
  latestDirect.sort(latestActivityOrder);
  const chrome = workspaceChrome(snapshot, latestDirect, { connectionsByContact, storeBacked: true, groups: workspaceGroups(graph), groupDates });
  const shell = (page: Omit<PageShell, 'snapshot' | 'sources'>) => pageShell({
    ...page, snapshot, sources: sourceStatus, timeZone: window.timeZone, chrome, style: STYLE + page.style
  });
  const transfer = decisionTransferPanel(p.workbookId, decisions);
  const decisionData = decisionTransferData(p.workbookId, decisions);
  const business = sheetBusinessChoices(snapshot, graph);
  const businessData = sheetBusinessData(business, graph);
  const triageEvidence = new Map<string, ActivityBasis[]>();
  for (const row of direct) {
    const latestAsOf = row.latestObservedAt ? localDate(row.latestObservedAt, window.timeZone) : null;
    const rows = triageEvidence.get(row.personId) ?? [];
    if (latestAsOf) rows.push({ day: row.latestDay, asOf: latestAsOf, source: PLATFORMS[row.platform], group: false });
    triageEvidence.set(row.personId, rows);
  }
  const triageActivity = rankActivity(triageEvidence);
  for (const [id, days] of p.triageDays ?? []) {
    const evidence = triageActivity.get(id);
    if (evidence) evidence.days = days;
  }
  const tagOptions: Parameters<typeof friendshipTagPanel>[0] =
    { snapshot, catalogue, proposals: null, activity: triageActivity, business, storeBacked: true };
  const tagData = connectionTagData(tagOptions);
  const inlineData = `<script id="friendship-tag-data" type="application/json">${tagData}</script>`;
  const selectionEditor = connectionTagEditor(true, true, '');
  const businessAttr = (id: string) => `data-person-business="${chartTag('', dashboardChartKey(id))}"`;
  const hasGraph = graph.nodes.length > 0 || graph.groups.length > 0;
  const assets = hasGraph ? connectionAssets() : null;
  const reach: ReachOutData = { namespace: p.workbookId, timeZone: window.timeZone, candidates: [...candidates.values()], storeBacked: true };
  const reachDisplay = { unavailableSources: [...new Set(unavailableSources)] };
  const connectionBody = `${hasGraph ? connectionsPanel(graph, true, '', false, true) :
    `<section class="panel" id="connections-empty"><div class="ui-empty-state">${icon('map')}<h2>No saved chats to show</h2>
<p>There are no saved chats in this date range. Saved contacts are still available.</p>
<a class="ui-button" href="people.html">${icon('users')}See people</a></div>${businessList()}</section>`}
${graphPeople.length > MAX_GRAPH_PEOPLE ? `<p class="muted">${MAX_GRAPH_PEOPLE} most recent contacts shown. <a class="ui-link" href="activity.html">See all activity</a></p>` : ''}`;
  const connectionAbout = hasGraph ? connectionsAbout(graph, true) : '';
  const methodsList = (rows: typeof methods = []) => rows.length ? `<ul>${rows.map(row =>
    `<li>${escape(row.label ?? row.kind)}: ${escape(row.raw)}${contactMethods(addresses([row])).map(intent =>
      ` <a class="ui-link" href="${escape(intent.href)}">${escape(intent.label)}</a>`).join('')}</li>`).join('')}</ul>` : '<p>No saved method.</p>';
  const personRow = (person: typeof people[number]) =>
    `<details ${businessAttr(person.id)}><summary class="ui-disclosure">${escape(name(person))} (${escape(person.id)})</summary>
<p>Desired interval: ${person.interval == null ? 'Unset for this person' : `${person.interval} months`}</p>
<strong>Individual methods</strong>${methodsList(personMethods.get(person.id))}</details>`;
  const visibleIds = new Set(visible.map(person => person.id));
  const activityData: ActivityRow[] = p.monthlyDirect?.flatMap(([id, platform, day, at]) => visibleIds.has(id) ?
    [{ id, contactKey: dashboardChartKey(id), name: names.get(id), businessTag: chartTag('', dashboardChartKey(id)), platform, day, at, direct: true }] : []) ?? [...latestDirect];
  const whatsapp: ActivityRow[] = (p.whatsapp ?? []).map(row => ({ id: row.id,
    name: row.kind === 'group' ? 'WhatsApp group chat' : 'WhatsApp conversation', platform: 'whatsapp', direct: false, group: row.kind === 'group',
    day: localDate(row.latest, window.timeZone), at: row.latest }));
  activityData.push(...whatsapp);
  activityData.sort(latestActivityOrder);
  const latestSavedDay = activityData[0] && (!latestDirect[0] || activityData[0].day > latestDirect[0].day)
    ? activityData[0].day : latestDirect[0]?.day;
  const reachPageScripts = [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, STORE_REACH_OUT_SCRIPT, STORE_INLINE_FRIENDSHIP_TAGS_SCRIPT];
  const reachPageData = decisionData + businessData + inlineData;
  const dashboard = shell({ page: 'home', title: 'Home', selectionEditor,
    style: REACH_OUT_STYLE + HOME_REACH_STYLE + FRIENDSHIP_TAGS_STYLE,
    legacyConnectionAnchors: connectionAnchors(connectionBody, connectionAbout),
    scripts: reachPageScripts, data: reachPageData,
    about: '', body: homePage(snapshot, chrome, latestDirect, reachOutPanel(reach, reachDisplay, { compact: true }), { latestSavedDay }) });
  const reachOut = shell({ page: 'reach-out', title: 'Reach out', selectionEditor, style: REACH_OUT_STYLE + FRIENDSHIP_TAGS_STYLE,
    scripts: reachPageScripts, data: reachPageData, about: '', body: reachOutPanel(reach, reachDisplay) });
  const peoplePage = shell({ page: 'people', title: 'People', selectionEditor, style: PEOPLE_STYLE + FRIENDSHIP_TAGS_STYLE, reachActions: reach,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, BUSINESS_ROW_SCRIPT, PEOPLE_SCRIPT, STORE_INLINE_FRIENDSHIP_TAGS_SCRIPT],
    data: decisionData + businessData + inlineData + `<script id="preview-data" type="application/json">${jsonForHtml({ contacts: snapshot.contacts })}</script>`,
    about: '<p>Last contact counts one-to-one chats and every shared group chat.</p>',
    body: `${peopleDirectory(snapshot, latestDirect, new Map(), window.timeZone, { connectionsByContact, groupDates, resolveTags })}
<details class="panel"><summary class="ui-disclosure">Households and saved contact methods</summary>
<div class="directory-grid">${households.map(household => `<section class="panel" data-person-business-group><h2>${escape(household.label)}</h2>
<p>Household desired interval: ${household.interval == null ? 'Unset' : `${household.interval} months`}</p>
${(byHousehold.get(household.id) ?? []).map(personRow).join('')}
<details><summary class="ui-disclosure">Shared household methods</summary>${methodsList(sharedMethods.get(household.id))}</details></section>`).join('')}
${visible.filter(person => person.householdId === null).map(person => `<section class="panel" data-person-business-group>${personRow(person)}</section>`).join('')}</div></details>` });
  const latestDecisions = new Map([...decisions.legacyHeads, ...decisions.heads].map(op => [JSON.stringify(op.target), op]));
  const outreach = new Map<string, Set<string>>();
  for (const op of latestDecisions.values()) {
    if (op.value === null || op.target[0] !== 'person' && op.target[0] !== 'household') continue;
    const { kind, on, until } = JSON.parse(op.value);
    const members = op.target[0] === 'person' ? [op.target[1]] : op.target[3];
    const prior = op.target[0] === 'household' &&
      JSON.stringify((byHousehold.get(op.target[1]) ?? []).map(row => row.id).sort()) !== JSON.stringify(op.target[2]);
    for (const id of members) {
      const states = outreach.get(id) ?? new Set<string>();
      states.add(`${prior ? 'Prior household target: ' : ''}${kind === 'snoozed' ? 'Snoozed' : 'Marked reached out'} on ${formatDay(on)}; pause until ${formatDay(until)}`);
      outreach.set(id, states);
    }
  }
  const sourcesList = (rows: typeof direct) => `<ul>${rows.map(row => `<li>${escape(PLATFORMS[row.platform])}:
at least ${row.days} one-to-one day(s) · Latest ${escape(formatDay(row.lastDay))} · ${escape(row.coverage)} coverage
<small>As of ${escape(row.observedAt ? formatInstant(row.observedAt, window.timeZone) : 'unknown')} · ${escape(row.importId)}</small></li>`).join('')}</ul>`;
  const activity = shell({ page: 'activity', title: 'Activity', style: ACTIVITY_SUMMARY_STYLE, reachActions: reach,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, BUSINESS_ROW_SCRIPT, ACTIVITY_TIMELINE_SCRIPT],
    data: decisionData + businessData,
    about: `<p>Partial history · ${escape(formatInstant(window.start, window.timeZone))} to before ${escape(formatInstant(window.end, window.timeZone))}</p>`,
    body: `${activitySummary(activityData, window.timeZone)}
<details class="panel"><summary class="ui-disclosure">All saved people and contact evidence</summary>
<div class="activity-scroll"><table><thead><tr><th>Person</th><th>Latest saved direct day</th><th>Source counts and coverage</th>
<th>Owner-reported outreach</th></tr></thead><tbody>${visible.map(person => {
    const rows = lineages.get(person.id) ?? [], states = outreach.get(person.id);
    return `<tr ${businessAttr(person.id)}><th scope="row">${escape(name(person))} <small>${escape(person.id)}</small></th><td>${escape(rows[0] ? formatDay(rows[0].latestDay) : 'Unknown')}</td>
<td>${rows.length ? `<details><summary class="ui-disclosure">Source activity</summary>${sourcesList(rows)}</details>` : 'Unknown'}</td>
<td>${states ? [...states].map(escape).join('<br>') : 'Unknown'}</td></tr>`;
  }).join('')}</tbody></table></div></details>${p.history ? `<details ${businessAttr(p.history.personId)}><summary class="ui-disclosure">Recent one-to-one activity for ${escape(names.get(p.history.personId))}</summary>
${p.history.days.length ? `<ol>${p.history.days.map(row => `<li>${escape(formatDay(row.day))}: ${row.sources.map(source =>
    escape(`${PLATFORMS[source.platform]} (${source.importId})`)).join(', ')}</li>`).join('')}</ol>` : '<p>Unknown in this window.</p>'}</details>` : ''}
${p.whatsapp?.length ? `<details><summary class="ui-disclosure">WhatsApp activity</summary><p>People unknown · Partial history</p>
<ul>${p.whatsapp.map(row => `<li>${row.kind === 'group' ? 'Group chat' : 'Unlinked conversation'}:
latest observed ${escape(formatInstant(row.latest, window.timeZone))}</li>`).join('')}</ul></details>` : ''}` });
  const sources = shell({ page: 'sources', title: 'Sources', style: DECISION_TRANSFER_STYLE, reachActions: reach,
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT], data: businessData,
    body: importSourceSection(sourceStatus, p.builtAt, window.timeZone) + transfer,
    about: '' });
  const workspaceScripts = [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, STORE_REACH_OUT_SCRIPT];
  const chartScripts = assets ? [...workspaceScripts, STORE_INLINE_FRIENDSHIP_TAGS_SCRIPT, assets.script, CONNECTIONS_SCRIPT] : [];
  const bundle = assets ? gzipSync(JSON.stringify({
    tags: tagData,
    css: assets.style,
    scripts: chartScripts.map(script => [script === assets.script ? GRAPHITI_SCRIPT_ID : null, script])
  }), { level: 9 }).toString('base64') : '';
  const chartData = assets ? connectionData(graph, true, false, window.asOf) : null;
  // An explicit null reuses the edit key without repeating it for every linked node.
  const compactChart = chartData && { ...chartData, nodes: chartData.nodes.map(node =>
    node.sheetContactKey && node.sheetContactKey === node.editKey ? { ...node, sheetContactKey: null } : node) };
  const connections = shell({ page: 'connections', title: 'Connections', selectionEditor: assets ? undefined : selectionEditor,
    style: CONNECTIONS_STYLE + FRIENDSHIP_TAGS_STYLE,
    stylePins: assets ? [assets.style] : undefined,
    scripts: assets ? [LOAD_CONNECTIONS_SCRIPTS] : [...workspaceScripts, STORE_INLINE_FRIENDSHIP_TAGS_SCRIPT],
    pins: chartScripts, body: connectionBody, about: connectionAbout,
    data: decisionData + businessData + workspaceReachOutData(reach, true) + (assets ? `${assets.notice}\n<script id="connections-data" type="application/json">${jsonForHtml(compactChart)}</script>` +
      `<script id="connections-bundle" type="application/octet-stream">${bundle}</script>` : inlineData) });
  const triage = shell({ page: 'triage', title: 'Tag', style: FRIENDSHIP_TAGS_STYLE,
    selectionEditor: connectionTagEditor(true, true, '', 'triage'),
    reachActions: reach,
    about: '',
    scripts: [DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, FRIENDSHIP_TAGS_SCRIPT],
    data: decisionData + businessData,
    body: friendshipTagPanel(tagOptions) });
  return { 'dashboard.html': dashboard, 'reach-out.html': reachOut, 'connections.html': connections, 'people.html': peoplePage, 'activity.html': activity,
    'sources.html': sources, 'triage.html': triage,
    'link-people.html': renderLinkPeoplePage({ snapshot, sources: sourceStatus, data: null, businessData, chrome,
      storeDecisions: decisionData, reachActions: reach }) };
}
