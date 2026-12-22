import { cli as invokeCLI } from '../dev/fixtures.ts';
import { findBrowser } from '../../../scripts/fixtures.ts';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { runBrowserChecks, tempFolder } from '../dev/fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { hash, jsonForHtml, scriptHash, PNG_SIGNATURE, REPO_ROOT } from '../core/lib.ts';
import { profileKey } from '../model/connection-identity.ts';
import { readProfilePhotos, readPhotoLinks, readSelfLinks, readPeopleLinks } from '../links/link-files.ts';
import { participantApprovalKey, promoteParticipantApprovals } from '../model/participant-approvals.ts';
import { connectionModel, contactSnapshotGraph, correspondenceHistory, RINGS } from '../model/connection-graph.ts';
import { connectionsAbout, connectionsPanel, groupOnly, CONNECTIONS_SCRIPT, CONNECTIONS_STYLE } from './connection-panel.ts';
import { connectionAssets, connectionNetwork, connectionData, sourceIcons } from './connection-network.ts';
import { CHART_PREFERENCES_SCRIPT } from './chart-preferences.ts';
import { WORKSPACE_STYLE } from './workspace-style.ts';
import type { ConnectionModel, GraphChat, GraphNode, MuseSource, PeopleLinks } from '../model/connection-types.ts';
import { projectGoogleCSV } from '../model/contact-data.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { comparableName } from '../core/identity.ts';
import type { SavedContact } from '../core/identity.ts';
import { importContactCSV } from './contact-csv.ts';
import { renderDashboard, renderWorkspace } from './contact-dashboard.ts';
import { readMuseRecency } from '../links/messages-observations.ts';
import type { MuseRecency } from '../links/messages-observations.ts';
import type { GraphRecency } from '../links/native-meta-inputs.ts';
import { gmailAddressNames, readGmailMetadata, readGmailNames } from '../sources/gmail-metadata.ts';
import type { GmailRow } from '../sources/gmail-metadata.ts';
import { peopleLinkCandidates, confirmPeopleLinks } from '../links/people-links.ts';
import { photoLinkCandidates, confirmPhotoLinks } from '../links/photo-links.ts';
import { selfLinkCandidates, confirmSelfLinks, saveOwnerNameRule, updateNameRule } from '../links/self-links.ts';
import { resolvePeriod } from '../core/period.ts';
import { chartTag, indexDirectContacts, prepareReachOut, reachOutRecency } from './reach-out.ts';
import { savedGroupDates } from './contact-dates.ts';
import { linkPeopleFile, linkPeopleQueueRows, pendingLinkSuggestions, prepareLinkPeople } from './link-people-data.ts';


const now = '2026-11-26T12:00:00.000Z';
const png = Buffer.concat([PNG_SIGNATURE, Buffer.from('synthetic fixture image')]);
const photoName = `profile-photo-${'a'.repeat(64)}.png`;
const otherPhotoName = `profile-photo-${'b'.repeat(64)}.png`;

function readGraphMuseFixture(file: string) {
  const report = readMuseRecency(file, 'private');
  assert.ok(report.source !== 'whatsapp', 'WhatsApp fixtures use the WhatsApp import path');
  return report;
}

const readCamera = `() => {
  const scene=map.querySelector('[data-network-node="you"]').parentElement;
  const {a,b,c,d,e,f}=scene.getScreenCTM(),{left,top}=scene.ownerSVGElement.getBoundingClientRect();
  return [a,b,c,d,e-left,f-top];
}`;
function assertCamera(actual: number[], expected: number[], action: string) {
  assert.ok(actual.every((value, index) => Math.abs(value - expected[index]) < 0.01),
    `${action}: expected ${expected}, got ${actual}`);
}

const waitForMemberPreview = `await new Promise((resolve,reject)=>{
  const deadline=performance.now()+1500;
  function check(){
    const button=map.querySelector('button[data-network-member]');
    if(button?.checkVisibility({opacityProperty:true})&&
      button.getAnimations().every(animation=>animation.playState!=='running')&&
      button.parentElement.getAnimations().every(animation=>animation.playState!=='running'))return resolve();
    if(performance.now()>deadline)return reject(new Error('Group member preview did not open'));
    requestAnimationFrame(check);
  }
  check();
});`;
const muse = (selfIds?: string[]) => ({ source: 'messenger' as const, retrievedAt: now, gaps: ['Synthetic gap'], ...(selfIds ? { selfIds } : {}),
  records: [
    { chatType: 'one_to_one' as const, reportedChatId: 'direct', reportedLatestSentAt: now, nativeEvidenceVerified: false as const,
      participants: [{ name: 'Owner Fixture', id: '100001' }, { name: '<b>Ada</b> Fixture', id: 'https://www.facebook.com/Ada.Fixture' }] },
    { chatType: 'group' as const, reportedChatId: 'group', reportedLatestSentAt: null, nativeEvidenceVerified: false as const,
      participants: [{ name: 'Owner Fixture', id: '100001' }, { name: '<b>Ada</b> Fixture', id: 'https://www.facebook.com/other.fixture' },
        { name: 'Name Only', id: null }, { name: 'Ada Fixture', id: 'https://www.facebook.com/ada.fixture/' }] },
    { chatType: 'group' as const, reportedChatId: 'group-2', reportedLatestSentAt: '2026-11-16T12:00:00.000Z', nativeEvidenceVerified: false as const,
      participants: [{ name: 'Name Only', id: null }] }
  ] });
const manifest = (dataClass: string, extra: Record<string, unknown> = {}) => ({ schemaVersion: 1, dataClass,
  kind: 'facebook-profile-photo-assets', inputDigest: 'x', observedAt: now, retrievedAt: now, coverage: 'partial', attempts: 1, gaps: [],
  limitations: [], profiles: [{ profileReference: 'https://www.facebook.com/ada.fixture', displayName: 'Ada Fixture',
    friendshipEvidence: 'friends-list', pictureReference: null, status: 'saved', file: photoName, digest: hash(png), ...extra }] });
const photos = { inputDigest: 'x', photos: [{ key: 'user:ada.fixture', file: photoName, bytes: png, digest: hash(png) }] };

function syntheticPortrait(rgb: readonly [number, number, number], second: readonly [number, number, number] = [255, 255, 255]) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    let checksum = ~0;
    for (const byte of body) {
      checksum ^= byte;
      for (let bit = 0; bit < 8; bit++) checksum = checksum & 1 ? (checksum >>> 1) ^ 0xedb88320 : checksum >>> 1;
    }
    const crc = Buffer.alloc(4); crc.writeUInt32BE(~checksum >>> 0);
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    return Buffer.concat([length, body, crc]);
  };
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
    chunk('IDAT', deflateSync(Buffer.from([0, ...rgb, ...second]))), chunk('IEND', Buffer.alloc(0))]);
}

function network(model: ConnectionModel) {
  const chats = new Map(model.chats.map(chat => [chat.id, chat]));
  const people = new Map(model.nodes.map(node => [node.id, node]));
  const rosters = new Map(model.chats.filter(chat => chat.kind === 'group').map(chat =>
    [chat.id, { chat, members: chat.members.map(id => people.get(id)).filter(Boolean), named: model.namedGroupChats?.has(chat.id) ?? false }]));
  return connectionNetwork([...model.nodes.filter(node => !groupOnly(node, chats)), ...model.groups],
    RINGS, true, new Map(), { rosters, icons: sourceIcons });
}

test('only people with one-to-one chats are eligible for a focused line', () => {
  const model = connectionModel({ observations: { messages: [{ threadUiId: 'text', inferredLocalDate: null, requestedWindowMembership: 'unknown' }] },
    muse: [muse(['100001'])], photos: null, timeZone: 'UTC' });
  const panel = connectionsPanel(model);
  const controls = [...panel.matchAll(/<input class="ui-check" type="checkbox" data-line-filter value="([^"]+)"( checked)?>([^<]*)/g)];
  assert.deepEqual(controls.map(([, type, checked, label]) => [type, !!checked, label]), [['direct', true, 'Show lines for one-to-one chats']]);
  const snapshot = network(model);
  assert.deepEqual(snapshot.edges.map(edge => [edge.source, edge.target, edge.role]),
    model.nodes.filter(node => node.kind === 'direct').map(node => ['you', node.id, 'direct']));
  assert.ok(model.groups.every(group => snapshot.nodes.some(node =>
    node.id === group.id && node.role === 'thread' && node.kind === 'conversation')));
  const records = new Map([...model.nodes, ...model.groups].map(record => [record.id, record]));
  assert.ok(snapshot.nodes.every(node => node.initials === (node.role === 'thread' ? records.get(node.id)?.initials : undefined)),
    'thread discs carry model initials; people and the center keep Graphiti defaults');
  const guide = connectionsAbout(model);
  assert.doesNotMatch(panel + guide, /solid|dashed|dotted/i);
  assert.match(guide, /Rings show how long ago you were last in touch, one-to-one or in any group chat or group email\./);
});

test('browser harness reports failed check names', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const harness = path.join(tempFolder(t, 'browser-checks-synthetic-'), 'browser.html');
  assert.throws(() => runChecks(harness, `
finishBrowserCheck({ passed: true, 'failed <check>': false, missingValue: undefined });
`), /Browser checks failed: failed <check>, missingValue/);
});

test('only the selected person gets a faint center line, without moving the chart', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'line-filters-synthetic-');
  const dashboard = path.join(folder, 'dashboard.html'), rebuilt = path.join(folder, 'rebuilt.html'), harness = path.join(folder, 'browser.html');
  const source = muse(['100001']);
  source.records.push({ ...source.records[0], reportedChatId: 'second-direct',
    participants: [source.records[0].participants[0], { name: 'Fixture, Second', id: '200001' }] },
  { ...source.records[0], reportedChatId: 'suffix-direct',
    participants: [source.records[0].participants[0], { name: 'Nico, Jr. Fixture', id: '200002' }] });
  const input: Parameters<typeof renderDashboard>[0] = { snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: { period: resolvePeriod({ preset: '7d', timeZone: 'UTC', asOf: now }),
      messages: [{ messageUiId: 'message', threadUiId: 'text', coreUiIdMatches: true, isOutgoing: null, isRcs: null,
        inferredLocalDate: '2026-11-25', dateBasis: 'Synthetic day observation', temporalPrecision: 'day',
        possibleInstantRange: null, yearIndependentlyVerified: false, requestedWindowMembership: 'inferred-inside' }],
      groupThreads: [{ threadUiId: 'unlinked-group', groupName: 'Unlinked Circle', memberNames: ['Fixture'] }], gaps: ['Synthetic fixture'] },
    suggestions: [], muse: [source], photos: null, timeZone: 'UTC' };
  const html = renderDashboard(input);
  assert.ok(Buffer.byteLength(html) < 512 * 1024);
  fs.writeFileSync(dashboard, html);
  fs.writeFileSync(rebuilt, html.replace('<title>Heartbeat', '<title>Rebuilt Heartbeat'));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:1000px';
let phase=0;const checks={},KEY='heartbeat.chartEdits.v1';
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,map=doc.getElementById('connections-map');
const model=JSON.parse(doc.getElementById('connections-data').textContent);
const direct=model.nodes.find(n=>n.label==='<b>Ada</b> Fixture');
const second=model.nodes.find(n=>n.label==='Fixture, Second');
const suffix=model.nodes.find(n=>n.label==='Nico, Jr. Fixture');
const group=model.groups.find(g=>g.platforms.includes('messenger'));
const node=id=>map.querySelector('[data-network-node="'+id+'"]');
const cue=doc.querySelector('[data-line-filter][value="direct"]');
const edges=()=>[...map.querySelectorAll('line[data-network-focus-target="you"]')];
const distance=(point,id)=>{
  const r=node(id).querySelector('.gn-node-shape').getBoundingClientRect();
  return Math.hypot(point.x-r.left-r.width/2,point.y-r.top-r.height/2);
};
const only=(id,other)=>{
  const paths=edges(),line=paths[0];
  if(paths.length!==1||line.dataset.networkFocusSource!==id)return false;
  const space=line.getScreenCTM();
  const start=line.getPointAtLength(0).matrixTransform(space);
  const end=line.getPointAtLength(line.getTotalLength()).matrixTransform(space);
  const [self,center]=distance(start,id)<distance(end,id)?[start,end]:[end,start];
  return distance(center,'you')<distance(center,id)&&distance(self,id)<distance(self,other)&&distance(self,id)<distance(self,'you');
};
const click=id=>node(id).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const clear=()=>doc.getElementById('connection-clear').click();
const snapshot=()=>JSON.stringify([...map.querySelectorAll('[data-network-node]')].map(el=>[el.dataset.networkNode,el.getAttribute('transform')]));
const camera=()=>map.querySelector('.gn-map svg>g>g:has([data-network-node])').getAttribute('transform');
if(phase===0){
checks.defaults=cue.checked&&edges().length===0&&!map.querySelector('optgroup[label="Relationships"] option');
doc.getElementById('older-filter').click();
checks.withOlder=!!node(direct.id)&&!!node(second.id)&&!!node(group.id)&&edges().length===0;
checks.commaName=map.querySelector('.gn-map [data-network-label-node="'+second.id+'"]')?.firstElementChild.textContent==='Second';
checks.suffixName=map.querySelector('.gn-map [data-network-label-node="'+suffix.id+'"]')?.firstElementChild.textContent==='Nico';
const fitted=camera();[...map.querySelectorAll('.gn-controls button')].find(b=>b.textContent==='Zoom in').click();
const zoomed=camera(),baseline=snapshot();
const stable=()=>fitted!==zoomed&&camera()===zoomed&&snapshot()===baseline;
click(direct.id);
checks.selected=only(direct.id,second.id)&&stable()&&doc.getElementById('connection-name').textContent===direct.label;
const style=edges()[0]&&win.getComputedStyle(edges()[0]);
checks.legibleCue=map.querySelector('.gn-map').classList.contains('gn-shaded')&&parseFloat(style?.strokeOpacity)===1&&
  parseFloat(style?.strokeWidth)<=1.5&&style?.pointerEvents==='none';
click(second.id);
checks.replaced=only(second.id,direct.id)&&stable();
clear();
checks.cleared=edges().length===0&&stable();
[...map.querySelectorAll('.gn-controls button')].find(b=>b.textContent==='Fit map').click();
click(group.id);
checks.group=edges().length===0&&!!map.querySelector('.gn-member-connector');
clear();click(direct.id);
const beforeToggle=camera(),positionsBeforeToggle=snapshot();
cue.click();
checks.disabled=edges().length===0&&node(direct.id).classList.contains('gn-selected')&&
  camera()===beforeToggle&&snapshot()===positionsBeforeToggle;
checks.saved=JSON.parse(win.localStorage.getItem(KEY)).lines.direct===false;
phase=1;frame.src=${JSON.stringify(pathToFileURL(rebuilt).href)};return;
}
if(phase===1){
click(direct.id);
checks.restored=!cue.checked&&edges().length===0;
const saved=JSON.parse(win.localStorage.getItem(KEY));
saved.lines={text:true,group:true};win.localStorage.setItem(KEY,JSON.stringify(saved));phase=2;win.location.reload();return;
}
checks.legacyNoRestingLines=cue.checked&&edges().length===0;
click(group.id);
checks.legacyNoGroupLine=edges().length===0;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(dashboard).href)};document.body.append(frame);
`);
});

test('the Group chats toggle hides group chats, keeps their members as people and persists', t => {
  const page = renderDashboard({ snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [muse(['100001'])], photos: null, timeZone: 'UTC' });
  assert.match(page, /<button type="button" class="ui-toggle" id="group-chat-filter" aria-pressed="true" title="Show group chats on the chart"><svg [^]*?<\/svg>Group chats<\/button>/);
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'group-chat-filter-synthetic-');
  const dashboard = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(dashboard, page);
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:1000px';
let phase=0,baseline;const checks={},KEY='heartbeat.showGroupChats.v1';
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow,map=doc.getElementById('connections-map');
const model=JSON.parse(doc.getElementById('connections-data').textContent);
const toggle=doc.getElementById('group-chat-filter'),older=doc.getElementById('older-filter');
const ada=model.nodes.find(n=>n.label==='<b>Ada</b> Fixture'),member=model.nodes.find(n=>n.label==='Name Only');
const node=id=>map.querySelector('[data-network-node="'+id+'"]');
const drawn=()=>[...map.querySelectorAll('[data-network-node]')].map(el=>el.dataset.networkNode).sort().join(' ');
const groupsShown=()=>model.groups.filter(g=>node(g.id)||map.querySelector('[data-network-label-node="'+g.id+'"]')).length;
const pressed=()=>toggle.getAttribute('aria-pressed');
if(phase===0){
if(!older.checked)older.click();
if(pressed()==='false')toggle.click();
checks.accessible=toggle.tagName==='BUTTON'&&toggle.textContent==='Group chats'&&pressed()==='true';
checks.onByDefault=groupsShown()===model.groups.length&&!node(member.id)&&!!node(ada.id);
baseline=drawn();
toggle.focus();toggle.click();
checks.off=pressed()==='false'&&groupsShown()===0&&!map.querySelector('.gn-member-connector')&&doc.activeElement===toggle;
checks.peopleStay=!!node(ada.id)&&!!node(member.id);
checks.saved=win.localStorage.getItem(KEY)==='false';
const search=doc.getElementById('connection-search');
search.value='Name Only';search.dispatchEvent(new win.Event('input',{bubbles:true}));
checks.search=!!node(member.id)&&groupsShown()===0;
search.value='';search.dispatchEvent(new win.Event('input',{bubbles:true}));
node(member.id).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
checks.panel=doc.getElementById('connection-name').textContent==='Name Only';
doc.getElementById('connection-clear').click();
phase=1;win.location.reload();return;
}
checks.persisted=pressed()==='false'&&groupsShown()===0&&!!node(member.id);
const group=model.groups[0],name=doc.getElementById('connection-name'),clear=doc.getElementById('connection-clear');
const temporarilyRevealed=()=>pressed()==='false'&&win.localStorage.getItem(KEY)==='false'&&
  groupsShown()===1&&node(group.id)&&name.textContent===group.label;
const search=doc.getElementById('connection-search');
search.value=[...search.list.options].find(option=>option.dataset.nodeId===group.id)?.value??'';
search.dispatchEvent(new win.Event('input',{bubbles:true}));
search.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
checks.findRevealsOnlySelection=!!temporarilyRevealed();
clear.click();
await Promise.resolve();
checks.clearHidesTemporaryGroup=groupsShown()===0;
win.location.hash='connection='+encodeURIComponent(group.id);
await new Promise(resolve=>win.addEventListener('hashchange',resolve,{once:true}));
checks.linkRevealsOnlySelection=!!temporarilyRevealed()&&doc.activeElement===name;
clear.click();
await Promise.resolve();
win.localStorage.setItem(KEY,'true');
win.dispatchEvent(new win.StorageEvent('storage',{key:KEY,newValue:'true',storageArea:win.localStorage}));
checks.storageSync=pressed()==='true'&&groupsShown()===model.groups.length&&!node(member.id);
win.localStorage.setItem(KEY,'false');
win.dispatchEvent(new win.PageTransitionEvent('pageshow',{persisted:true}));
checks.pageshowSync=pressed()==='false'&&groupsShown()===0&&!!node(member.id);
toggle.click();
checks.restored=pressed()==='true'&&drawn()===baseline&&groupsShown()===model.groups.length&&win.localStorage.getItem(KEY)==='true';
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(dashboard).href)};document.body.append(frame);
`);
});

test('hiding group chats preserves person recency with and without a source filter', async t => {
  if (!findBrowser()) return t.skip('No Chromium browser found.');
  const folder = tempFolder(t, 'group-chat-recency-synthetic-');
  const dashboard = path.join(folder, 'connections.html');
  const base = muse(['100001']), [direct, group] = base.records, [owner] = direct.participants;
  const mixed = { name: 'Casey Fixture', id: '200001' };
  const groupOnly = { name: 'Jamie Fixture', id: '200002' };
  const older = { name: 'Robin Fixture', id: '200003' };
  const messenger: MuseRecency = { ...base, records: [
    { ...group, groupName: 'Fixture Book Club', participants: [owner, mixed, groupOnly],
      reportedLatestSentAt: '2026-11-24T12:00:00Z' },
    { ...group, reportedChatId: 'old-group', groupName: 'Fixture Walking Club', participants: [owner, older],
      reportedLatestSentAt: '2026-10-12T12:00:00Z' }
  ] };
  const instagram: MuseRecency = { ...base, source: 'instagram', records: [
    { ...direct, participants: [{ ...mixed, id: 'ig-casey' }], reportedLatestSentAt: '2026-10-05T12:00:00Z' }
  ] };
  const model = contactSnapshotGraph({
    snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now), buildAt: now,
    observations: null, muse: [messenger, instagram], timeZone: 'UTC'
  });
  // Keep the real chart and styles without cold-loading unrelated workspace scripts.
  const assets = connectionAssets();
  const style = `${WORKSPACE_STYLE}\n${assets.style}\n${CONNECTIONS_STYLE}`;
  const scripts = [CHART_PREFERENCES_SCRIPT, assets.script, CONNECTIONS_SCRIPT];
  fs.writeFileSync(dashboard, `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${scripts.map(scriptHash).join(' ')}; style-src ${scriptHash(style)}">
<style>${style}</style><h1 id="graph-heading">Connections</h1>
${connectionsPanel(model)}${connectionsAbout(model)}
<script id="connections-data" type="application/json">${jsonForHtml(connectionData(model))}</script>
${scripts.map(script => `<script>${script}</script>`).join('')}`);
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, pathToFileURL(dashboard).href, 1280, 900);
    const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
      returnByValue: true, awaitPromise: true, expression: `(async()=>{
const doc=document,win=window;
await win.heartbeatConnectionsReady;
const model=JSON.parse(doc.getElementById('connections-data').textContent);
const person=label=>model.nodes.find(n=>n.label===label).id;
const mixed=person('Casey Fixture'),member=person('Jamie Fixture'),older=person('Robin Fixture');
const group=model.groups.find(n=>n.label==='Fixture Book Club').id;
const toggle=doc.getElementById('group-chat-filter'),showOlder=doc.getElementById('older-filter');
const search=doc.getElementById('connection-search');
const mark=id=>doc.querySelector('[data-network-node="'+id+'"]');
const ring=id=>mark(id)?.querySelector('.gn-node-shape').getAttribute('stroke');
const click=id=>mark(id).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const searchFor=value=>{search.value=value;search.dispatchEvent(new win.Event('input',{bubbles:true}));};
const clear=()=>doc.getElementById('connection-clear').click();
const fill=()=>new Promise(resolve=>win.requestAnimationFrame(()=>win.requestAnimationFrame(resolve)));
const read=async id=>{
  await fill();
  return {
    summary:doc.getElementById('connection-summary').textContent,
    date:doc.querySelector('#connection-chats time')?.dateTime,
    picker:[...search.list.options].find(option=>option.dataset.nodeId===id)?.label
  };
};
const matches=({summary,date,picker})=>date==='2026-11-24'&&
  /^Last contacted Nov 24(?:, 2026)? in Fixture Book Club$/.test(summary)&&picker?.includes('Contacted Nov 24');
const sameContact=(before,after)=>before.summary===after.summary&&before.date===after.date&&matches(after);
const checks={};
for(const phase of ['all sources','Messenger only']){
  if(phase==='Messenger only')doc.querySelector('[data-platform-filter][value="instagram"]').click();
  checks[phase+' draws the cross-source person']=!!mark(mixed);
  const groupRing=ring(group),mixedRing=ring(mixed);
  const mixedBefore=mark(mixed)?(click(mixed),await read(mixed)):null;
  click(group);
  doc.querySelector('#connection-members [data-member="'+member+'"]').click();
  const memberBefore=await read(member);
  checks[phase+' dates members through the group']=matches(memberBefore)&&!!mixedBefore&&matches(mixedBefore);
  clear();toggle.click();await fill();
  checks[phase+' hides group marks']=model.groups.every(n=>!mark(n.id));
  checks[phase+' hides group lines']=[...doc.querySelectorAll('.gn-member-connector')]
    .every(line=>!line.checkVisibility({opacityProperty:true,visibilityProperty:true}));
  checks[phase+' draws both recent people but not the older one']=!!mark(mixed)&&!!mark(member)&&!mark(older);
  checks[phase+' keeps both recent rings']=!!groupRing&&!!mixedRing&&ring(member)===groupRing&&ring(mixed)===mixedRing;
  if(mark(mixed)){
    click(mixed);
    checks[phase+' keeps the mixed person date']=!!mixedBefore&&sameContact(mixedBefore,await read(mixed));
    clear();
  }
  searchFor('Jamie Fixture');
  checks[phase+' finds the group-only person']=!!mark(member)&&!mark(mixed)&&!mark(group);
  if(mark(member)){click(member);checks[phase+' keeps the group-only date']=sameContact(memberBefore,await read(member));clear();}
  searchFor('');
  showOlder.click();
  checks[phase+' reveals the older group-only person separately']=!!mark(older)&&!!mark(mixed)&&!!mark(member);
  showOlder.click();toggle.click();
}
return Object.entries(checks).filter(([,passed])=>!passed).map(([name])=>name);
})()`
    }, sessionId);
    assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
    assert.deepEqual(result?.value, []);
  });
});

test('chart notes are concise, dismissible and restorable, and typography follows one role scale', t => {
  const page = renderDashboard({ snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [muse(['100001'])], photos: null, timeZone: 'UTC' });
  assert.match(page, /<summary class="ui-disclosure">About this data<\/summary>[^]*Reading the chart[^]*Rings show how long ago you were last in touch/);
  assert.match(page, /<button type="button" class="ui-icon-button ui-ghost" data-dismiss="graph-guide" aria-label="Close chart guide" title="Close chart guide"><svg /);
  assert.match(page, /id="graph-provenance"[^]*Partial history/);
  assert.match(page, /<button type="button" class="ui-icon-button ui-ghost" data-dismiss="graph-provenance" aria-label="Close data notes" title="Close data notes"><svg /);
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'chart-notes-synthetic-');
  const dashboard = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(dashboard, page);
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:1280px;height:1000px';
let phase=0;const checks={},KEY='heartbeat.dismissedNotes.v1';
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,css=el=>win.getComputedStyle(el);
const size=selector=>{const el=doc.querySelector(selector);return el?css(el).fontSize:null;};
const shown=id=>css(doc.getElementById(id)).display!=='none';
const guide='graph-guide',notes='graph-provenance',restore=doc.getElementById('explainers-restore');
const about=doc.querySelector('.about-data');
checks['collapsed'+phase]=!about.open;
about.open=true;
const controls=()=>['connection-search','business-filter','hidden-people','business-people','connections-map'].every(id=>doc.getElementById(id)&&
  css(doc.getElementById(id).closest('label')||doc.getElementById(id)).display!=='none');
if(phase===0){
const toolbar=doc.querySelector('.graph-tools'),menu=toolbar.querySelector('details'),map=doc.querySelector('.gn-map');
const zoom=[...doc.querySelectorAll('.gn-controls button')];
checks.chartReady=doc.getElementById('connections-error').hidden&&
  Number(doc.querySelector('[data-platform-filter][value="messenger"]').nextElementSibling.querySelector('span').textContent)>0;
checks.iconOnlyCameraControls=['Zoom in','Zoom out','Fit map'].every(label=>zoom.some(button=>
  button.title===label&&button.getAttribute('aria-label')===label&&
  button.querySelector('svg')?.checkVisibility()&&button.innerText.trim()===''));
checks.oneSearch=toolbar.querySelectorAll('input[list]').length===1&&
  !doc.querySelector('.gn-info>.gn-chooser');
checks.noLinesRow=doc.querySelectorAll('.graph-tools').length===1&&
  [...doc.querySelectorAll('[data-line-filter]')].every(el=>menu.contains(el));
checks.noOverlayKey=!doc.querySelector('.gn-band-key')&&
  css(doc.querySelector('.gn-band-overflow')).position==='static';
checks.summary=doc.querySelector('#connection-ring-summary li')!==null&&!doc.getElementById('hidden-people').open;
for(const width of [320,375,797,1280]){frame.style.width=width+'px';
const fg=css(doc.body).color,family=css(doc.body).fontFamily;
checks['controls'+width]=['.graph-tools .ui-chip','#connection-search','.gn-controls button','#connection-count','#connection-same'].every(s=>size(s)==='12.5px')&&
  ['.graph-tools .ui-chip','#connection-search','.gn-controls button'].every(s=>css(doc.querySelector(s)).fontFamily===family);
checks['roles'+width]=[...doc.querySelectorAll('h3')].every(h=>css(h).fontSize==='16px'&&css(h).fontWeight==='700')&&size('h2')==='20px'&&size('h1')==='24px'&&
  [...doc.querySelectorAll('.muted,.notice')].every(el=>css(el).fontSize==='12.5px')&&size('body')==='14px';
checks['buttons'+width]=zoom.every(b=>css(b).color===fg);
const box=map.getBoundingClientRect();
checks['mapControls'+width]=zoom.length===3&&zoom.every((el,i)=>{
  const r=el.getBoundingClientRect(),size=width<900?44:34;return r.height===size&&r.width===size&&el.title===el.getAttribute('aria-label')&&
  r.bottom<=box.top&&
  (i===0||r.left>=zoom[i-1].getBoundingClientRect().right);});
menu.open=true;
checks['fits'+width]=doc.documentElement.scrollWidth<=width&&toolbar.scrollWidth<=toolbar.clientWidth&&
  menu.querySelector('.graph-filters-menu').getBoundingClientRect().right<=width;
menu.open=false;}
checks.initial=shown(guide)&&shown(notes)&&!shown('explainers-restore');
doc.querySelector('[data-dismiss="'+guide+'"]').click();
checks.dismissGuide=!shown(guide)&&shown(notes)&&shown('explainers-restore')&&doc.activeElement===restore&&controls();
doc.querySelector('[data-dismiss="'+notes+'"]').click();
checks.dismissNotes=!shown(notes)&&controls()&&win.localStorage.getItem(KEY)==='["'+guide+'","'+notes+'"]';
phase=1;win.location.reload();return;}
if(phase===1){
checks.persisted=!shown(guide)&&!shown(notes)&&shown('explainers-restore')&&controls()&&
  doc.getElementById(notes).textContent.includes('Partial history.');
restore.click();
checks.restored=shown(guide)&&shown(notes)&&!shown('explainers-restore')&&win.localStorage.getItem(KEY)==='[]'&&
  doc.activeElement===doc.querySelector('[data-dismiss="'+guide+'"]');
win.localStorage.setItem(KEY,'{"graph-guide":true}');phase=2;win.location.reload();return;}
checks.invalidIgnored=shown(guide)&&shown(notes)&&!shown('explainers-restore');
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(dashboard).href)};document.body.append(frame);
`);
});

test('embedded avatars render locally and undecodable assets fall back to initials', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'zoom-drag-synthetic-');
  const dashboard = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  const real = syntheticPortrait([200, 80, 60]);
  const good = `profile-photo-${'b'.repeat(64)}.png`, bad = `profile-photo-${'c'.repeat(64)}.png`;
  const source = { ...muse(['100001']), records: [muse(['100001']).records[0], { ...muse(['100001']).records[0], reportedChatId: 'direct-2',
    participants: [{ name: 'Owner Fixture', id: '100001' }, { name: 'Bo Fixture', id: 'https://www.facebook.com/bo.fixture' }] }] };
  const set = { inputDigest: 'x', photos: [{ key: 'user:ada.fixture', file: good, bytes: real, digest: hash(real) },
    { key: 'user:bo.fixture', file: bad, bytes: png, digest: hash(png) }] };
  const html = renderDashboard({ snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [source], photos: set, timeZone: 'UTC' });
  assert.doesNotMatch(html, /href="photos\//, 'photos are embedded, so the export never depends on long local paths');
  fs.writeFileSync(dashboard, html);
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:1000px';
const checks={};
frame.onload=()=>setTimeout(()=>{
const doc=frame.contentDocument;
doc.getElementById('older-filter').click();
const model=JSON.parse(doc.getElementById('connections-data').textContent);
const ada=model.nodes.find(n=>n.label.includes('Ada')),bo=model.nodes.find(n=>n.label==='Bo Fixture');
const el=id=>doc.querySelector('[data-network-node="'+id+'"]');
checks.photoLoads=el(ada.id).querySelector('image')?.getAttribute('href')?.startsWith('data:image/png;base64,')&&
!el(ada.id).textContent.includes('AF');
checks.brokenFallsBack=!el(bo.id).querySelector('image')&&el(bo.id).textContent.includes('BF');
finishBrowserCheck(checks);
},500);
frame.src=${JSON.stringify(pathToFileURL(dashboard).href)};document.body.append(frame);
`);
});

test('generated Connections file supports native keyboard, mouse and touch without external assets', async t => {
  if (!findBrowser()) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return;
  }
  const file = path.join(tempFolder(t, 'connections-input-synthetic-'), 'dashboard.html');
  fs.writeFileSync(file, renderDashboard({ snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [muse(['100001'])], timeZone: 'UTC' }));
  await withBrowser(async browser => {
    const url = pathToFileURL(file).href;
    const { sessionId } = await openPage(browser, 'about:blank', 1280, 900);
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.failures=[];
document.addEventListener('securitypolicyviolation',e=>failures.push(e.effectiveDirective+': '+e.blockedURI));
window.addEventListener('error',e=>failures.push(e.message||'Resource error'),true);
window.addEventListener('unhandledrejection',e=>failures.push(String(e.reason)));` }, sessionId);
    await browser.navigate(url, sessionId);
    const evaluate = async <T>(expression: string): Promise<T> => {
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate',
        { expression, returnByValue: true, awaitPromise: true }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      return result.value as T;
    };
    const frame = () => evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    const key = async (value: string, code: number) => {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await browser.send('Input.dispatchKeyEvent', { type, key: value, code: value, windowsVirtualKeyCode: code }, sessionId);
      }
    };
    const scene = '.gn-map svg > g > g:has([data-network-node])';
    const camera = () => evaluate<string>(`document.querySelector('${scene}').getAttribute('transform')`);
    const detail = () => evaluate<string | null>("document.getElementById('connection-detail').hidden ? null : document.getElementById('connection-name').textContent");
    const scrollMap = () => evaluate(`(() => {
      const map=document.querySelector('.gn-map');
      if(!map)throw new Error(JSON.stringify({ failures, fallback:document.getElementById('connections-error')?.textContent }));
      map.scrollIntoView({block:'center'});
    })()`);
    await scrollMap(); await frame();
    const point = () => evaluate<{ x: number; y: number }>(`(() => {
const r=document.querySelector('[data-network-node]:not([data-network-node="you"]).gn-peer .gn-node-shape').getBoundingClientRect();
return {x:Math.round((r.left+r.right)/2),y:Math.round((r.top+r.bottom)/2)};
})()`);
    const worldAt = ({ x, y }: Awaited<ReturnType<typeof point>>) => evaluate<{ x: number; y: number }>(
      `new DOMPoint(${x},${y}).matrixTransform(document.querySelector('${scene}').getScreenCTM().inverse()).toJSON()`);
    const anchored = (before: { x: number; y: number }, after: { x: number; y: number }) =>
      assert.ok(Math.hypot(before.x - after.x, before.y - after.y) < 1, JSON.stringify({ before, after }));
    const initial = await camera(), origin = await point(), before = await worldAt(origin);
    for (let i = 0; i < 3; i++) {
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...origin, deltaX: 0, deltaY: -120 }, sessionId);
    }
    await frame();
    const zoomed = await camera();
    assert.notEqual(zoomed, initial);
    anchored(before, await worldAt(origin));
    const moved = { x: origin.x + 22, y: origin.y + 14 };
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...origin, button: 'left', buttons: 1, clickCount: 1 }, sessionId);
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...moved, button: 'left', buttons: 1 }, sessionId);
    await frame();
    assert.notEqual(await camera(), zoomed);
    anchored(before, await worldAt(moved));
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...moved, button: 'left', clickCount: 1 }, sessionId);
    assert.equal(await detail(), null, 'drag from a person does not inspect them');
    await evaluate("[...document.querySelectorAll('.gn-controls button')].find(b=>b.textContent==='Fit map').click()");
    await frame();
    assert.equal(await camera(), initial);

    await browser.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...origin, deltaX: 0, deltaY: -480 }, sessionId);
    await frame();
    const beforeFilter = await camera();
    assert.notEqual(beforeFilter, initial);
    const filter = (value: string) => evaluate(`(() => {
      const input=document.getElementById('connection-search');
      input.value=${JSON.stringify(value)};
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await filter('Name Only');
    await frame();
    assert.notEqual(await camera(), beforeFilter, 'changing the visible marks fits the new layout');
    assert.equal(await evaluate(`(() => {
      const box=document.querySelector('.gn-map').getBoundingClientRect();
      const threads=[...document.querySelectorAll('[data-network-node].gn-thread .gn-node-shape')];
      return threads.length>0&&threads.every(el=>{
        const r=el.getBoundingClientRect();
        return r.left>=box.left&&r.right<=box.right&&r.top>=box.top&&r.bottom<=box.bottom;
      });
    })()`), true, 'matching threads are visible after filtering a zoomed map');
    await filter('');
    const adaOption = await evaluate<string>(`(() => {
      const model=JSON.parse(document.getElementById('connections-data').textContent);
      const ada=model.nodes.find(n=>n.kind==='direct'&&n.label==='<b>Ada</b> Fixture');
      return [...document.querySelectorAll('#connection-options option')].find(el=>el.dataset.nodeId===ada.id).value;
    })()`);
    await filter(adaOption);
    await evaluate("document.getElementById('connection-search').focus()");
    await key('Enter', 13);
    assert.equal(await detail(), '<b>Ada</b> Fixture', 'keyboard search selection opens Heartbeat details');
    await evaluate("document.getElementById('connection-clear').click()");
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: false }, sessionId);
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 }, sessionId);
    await evaluate("[...document.querySelectorAll('.gn-controls button')].find(b=>b.textContent==='Fit map').click()");
    await scrollMap(); await frame();
    const finger = await point();
    const touchTarget = await evaluate(`(() => {
      const target=document.elementFromPoint(${finger.x},${finger.y});
      return { node:target?.closest('[data-network-node]')?.dataset.networkNode,
        target:target?.outerHTML.slice(0,180), focused:document.activeElement.id,
        open:[...document.querySelectorAll('dialog[open]')].map(dialog=>dialog.id) };
    })()`);
    await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] }, sessionId);
    await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
    await frame();
    assert.equal(await detail(), '<b>Ada</b> Fixture',
      `touch selection opens the same details without writing a decision: ${JSON.stringify(touchTarget)}`);
    assert.equal(await evaluate("document.getElementById('app-mobile-details').matches(':modal')"), true);
    assert.deepEqual(await evaluate(`({
external:performance.getEntriesByType('resource').map(e=>e.name).filter(url=>!url.startsWith('data:')),
failures, fits:document.documentElement.scrollWidth<=innerWidth, saved:localStorage.getItem('heartbeat.chartEdits.v1')
})`), { external: [], failures: [], fits: true, saved: null });
  });
});

test('dense offline Connections paints captions and opens real circular group portraits without adding spokes', async t => {
  if (!findBrowser()) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return;
  }
  const owner = { name: 'Owner Fixture', id: '100001' };
  const ada = { name: 'Ada Direct Fixture', id: 'https://www.facebook.com/ada.fixture' };
  const bea = { name: 'Bea Shared Fixture', id: 'https://www.facebook.com/bea.fixture' };
  const other = { name: 'Cy Unknown Fixture', id: '100002' };
  const later = ['Dan', 'Eve', 'Fay'].map((name, i) => ({ name: `${name} Fixture`, id: String(100005 + i) }));
  const title = 'Synthetic Weekend Circle';
  const secondTitle = 'Synthetic Orchard Friends';
  const direct = (reportedChatId: string, peer: { name: string; id: string }, date = now): MuseRecency['records'][number] =>
    ({ chatType: 'one_to_one', reportedChatId, nativeEvidenceVerified: false, reportedLatestSentAt: date, participants: [owner, peer] });
  const messenger: MuseRecency = { source: 'messenger', retrievedAt: now, selfIds: [owner.id], gaps: ['Synthetic fixture'], records: [
    direct('direct-ada', ada), ...Array.from({ length: 38 }, (_, i) => direct(`direct-${i}`,
      { name: i ? `Peer${i + 1} Fixture` : 'Fixture, Peer1', id: String(200000 + i) },
      new Date(Date.UTC(2026, 10, 26 - i % 6 * 6)).toISOString())),
    { chatType: 'group', reportedChatId: 'weekend', groupName: title, nativeEvidenceVerified: false,
      reportedLatestSentAt: '2026-11-24T12:00:00Z', participants: [owner, ada, bea, other,
        ...later, { name: 'Hidden Guest', id: '100003' }, { name: 'Business Guest', id: '100004' }] },
    { chatType: 'group', reportedChatId: 'orchard', groupName: secondTitle, nativeEvidenceVerified: false,
      reportedLatestSentAt: '2026-11-24T12:00:00Z', participants: [owner, ada,
        { name: 'Orchard Guest', id: '100011' }] }
  ] };
  const instagram: MuseRecency = { ...messenger, source: 'instagram', records: [
    direct('instagram-only', { name: 'Instagram Fixture', id: '300001' })
  ] };
  const face = (key: string, serial: string, rgb: readonly [number, number, number]) => {
    const bytes = syntheticPortrait(rgb);
    return { key: `user:${key}.fixture`, bytes, file: `profile-photo-${serial.repeat(64)}.png`, digest: hash(bytes) };
  };
  const portraits = [face('ada', 'a', [200, 80, 60]), face('bea', 'b', [60, 100, 220])];
  const file = path.join(tempFolder(t, 'connections-roster-synthetic-'), 'dashboard.html');
  fs.writeFileSync(file, renderDashboard({
    snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now), observations: null, suggestions: [],
    muse: [messenger, instagram], timeZone: 'UTC', photos: { inputDigest: 'synthetic', photos: portraits },
    selfLinks: Object.assign(new Map(), { hiddenNames: ['hidden guest'], businessNames: ['business guest'] })
  }));
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, 'about:blank', 1280, 900);
    await browser.send('Network.enable', {}, sessionId);
    await browser.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }, sessionId);
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.failures=[];
document.addEventListener('securitypolicyviolation',e=>failures.push(e.effectiveDirective+': '+e.blockedURI));
window.addEventListener('error',e=>failures.push(e.message||'Resource error'),true);` }, sessionId);
    await browser.navigate(pathToFileURL(file).href, sessionId);
    const evaluate = async <T>(body: string): Promise<T> => {
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
        expression: `(async()=>{
const map=document.querySelector('#connections-map .gn-map'),model=JSON.parse(document.querySelector('#connections-data').textContent);
const group=model.groups.find(n=>n.label===${JSON.stringify(title)}).id, person=name=>model.nodes.find(n=>n.label===name).id;
const marks=()=>[...map.querySelectorAll('[data-network-node]')],node=id=>marks().find(n=>n.dataset.networkNode===id);
const members=()=>[...map.querySelectorAll('button[data-network-member]')],button=name=>members().find(b=>b.dataset.networkMember===person(name));
const detail=()=>document.querySelector('#connection-name').textContent;
const painted=el=>{const r=el.getBoundingClientRect(),box=map.getBoundingClientRect(),s=getComputedStyle(el);
return r.width>0&&r.height>0&&s.visibility==='visible'&&s.opacity!=='0'&&
r.left>=box.left&&r.right<=box.right&&r.top>=box.top&&r.bottom<=box.bottom;};
const point=el=>{const r=el.getBoundingClientRect();return {x:Math.round((r.left+r.right)/2),y:Math.round((r.top+r.bottom)/2)};};
${body}
})()`, returnByValue: true, awaitPromise: true
      }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      return result.value as T;
    };
    const frame = () => evaluate('await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));');
    const key = async (value: string, code: number) => {
      const text = value === 'Enter' ? '\r' : value === ' ' ? ' ' : '';
      const event = { key: value, code: value === ' ' ? 'Space' : value, windowsVirtualKeyCode: code };
      await browser.send('Input.dispatchKeyEvent', { ...event, type: text ? 'keyDown' : 'rawKeyDown', text }, sessionId);
      await browser.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' }, sessionId);
    };
    const point = (selector: string) => evaluate<{ x: number; y: number }>(`return point(${selector});`);
    const mouse = (type: string, p: { x: number; y: number }, click = false) => browser.send('Input.dispatchMouseEvent', {
      type, ...p, ...(click ? { button: 'left', clickCount: 1 } : {})
    }, sessionId);
    const adaName = JSON.stringify(ada.name), beaName = JSON.stringify(bea.name), cyName = JSON.stringify(other.name);
    const groupPoint = () => point("node(group).querySelector('.gn-node-shape')");
    const graphState = () => evaluate(`return {
      positions:marks().map(n=>[n.dataset.networkNode,n.getAttribute('transform')]),
      spokes:map.querySelectorAll('line[data-network-focus-target]').length,
      camera:map.querySelector('svg>g').getAttribute('transform')
    };`);
    const captions = () => evaluate<{ count: number; names: string[]; groupInPicker: boolean }>(
      `return { count:marks().length-1, names:[...document.querySelectorAll('[data-network-label-node]')]
  .filter(el=>el.checkVisibility({checkOpacity:true})).map(el=>el.firstElementChild.textContent),
groupInPicker:[...document.querySelectorAll('#connection-options option')].some(el=>el.label.startsWith(${JSON.stringify(title + ' — ')})) };`);
    await evaluate("document.querySelector('#older-filter').click();[...document.querySelectorAll('.gn-controls button')].find(b=>b.textContent==='Fit map').click();map.scrollIntoView({block:'center'});");
    await frame();
    for (const [i, count] of [42, 41, 42].entries()) {
      if (i) await evaluate(`document.querySelector('[data-platform-filter][value="instagram"]').click();`);
      const visible = await captions();
      assert.equal(visible.count, count);
      assert.ok(visible.names.includes('You') && visible.groupInPicker &&
        visible.names.some(name => /^(?:Ada|Peer\d+)$/.test(name)), JSON.stringify(visible));
    }
    for (const name of [title, secondTitle]) {
      assert.equal(await evaluate(`const record=model.groups.find(n=>n.label===${JSON.stringify(name)});
const label=map.parentElement.querySelector(
  ':is(.gn-caption,.gn-priority-group-rail [data-network-label-node])[data-network-label-node="'+record.id+'"]');
const text=label?.firstElementChild.textContent.replace(/(?:\\u2026|\\.{3})$/, '').trimEnd();
const rail=label?.closest('.gn-priority-group-rail');
const shown=rail?label.checkVisibility()&&label.getBoundingClientRect().width<=rail.clientWidth:label&&painted(label);
return !!text&&shown&&record.label.startsWith(text)&&node(record.id).querySelector('title').textContent.includes(record.label);`), true,
      `named group remains labeled on the crowded map: ${name}`);
    }
    assert.equal(await evaluate(`const peer=node(person('Fixture, Peer1')),label=peer.querySelector('title').textContent;
return label.includes('Contacted Nov 26')&&
[...document.querySelectorAll('#connection-options option')].some(el=>el.label===label);`), true);
    assert.equal(await evaluate(`const image=node(person(${adaName})).querySelector('image');
      if (!image || image.hasAttribute('data-network-avatar-loaded')) return !!image;
      return new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(false),1000);
        for(const event of ['load','error']) image.addEventListener(event,()=>{
          clearTimeout(timer);resolve(event==='load');
        },{once:true});
      });`), true, 'the direct portrait decodes in the generated map');
    assert.equal(await evaluate(`const center=node('you'),groupNode=node(group),peer=node(person(${adaName})),photo=peer.querySelector('image');
return [center,groupNode,peer].map(el=>el.querySelector('.gn-node-shape')).every(el=>el.localName==='circle'&&painted(el))&&
!center.querySelector('image')&&groupNode.querySelector('[data-group-portrait]')&&['Y','SW'].every((value,i)=>
[center,groupNode][i].querySelector('.gn-portrait-initials').textContent===value)&&
photo.getAttribute('preserveAspectRatio')==='xMidYMid slice'&&getComputedStyle(photo).clipPath==='circle(50%)';`), true);
    const baseline = await graphState();
    assert.equal(await evaluate(`return !node(person(${beaName}))&&!node(person(${cyName}))&&
map.querySelectorAll('line[data-network-focus-target]').length===0;`), true, 'no lines from You at rest');
    const anchor = await groupPoint();
    const camera = () => evaluate<number[]>(`return (${readCamera})();`);
    const beforePreview = await camera();
    const personConnections = (center: boolean) => evaluate<{ expected: string[]; targets: string[]; straight: boolean; legacyLine: boolean }>(`const id=person(${adaName});
const expected=[group,model.groups.find(n=>n.label===${JSON.stringify(secondTitle)}).id];
if(${center})expected.push('you');
expected.sort();
const visible=line=>getComputedStyle(line).visibility==='visible'&&getComputedStyle(line).display!=='none'&&
  getComputedStyle(line.ownerSVGElement).display!=='none'&&line.getTotalLength()>0;
const lines=[...map.querySelectorAll('line[data-network-focus-source][data-network-focus-target]')].filter(visible);
const near=(p,mark)=>{
  const r=node(mark).querySelector('.gn-node-shape').getBoundingClientRect();
  return Math.hypot(p.x-r.left-r.width/2,p.y-r.top-r.height/2)<=Math.max(r.width,r.height)/2+6;
};
return {expected,targets:lines.map(line=>line.dataset.networkFocusTarget).sort(),straight:lines.every(line=>{
  const ctm=line.getScreenCTM(),start=line.getPointAtLength(0).matrixTransform(ctm);
  const end=line.getPointAtLength(line.getTotalLength()).matrixTransform(ctm);
  const target=line.dataset.networkFocusTarget;
  return line.dataset.networkFocusSource===id&&!!node(target)&&
    ((near(start,id)&&near(end,target))||(near(end,id)&&near(start,target)));
}),legacyLine:[...map.parentElement.querySelectorAll('.gn-center-hint,[data-network-label-for]')].some(visible)};`);
    const checkPersonConnections = async (center = true) => {
      const { expected, ...actual } = await personConnections(center);
      assert.deepEqual(actual, { targets: expected, straight: true, legacyLine: false });
      assertCamera(await camera(), beforePreview, 'highlighting a person');
    };
    const checkUnobscuredFocusName = async (viewport: string) => {
      assert.equal(await evaluate(`const label=document.querySelector('.connection-focus-name');
const cue=map.querySelector('line[data-network-focus-target="you"]');
return label.textContent===${adaName}&&label.checkVisibility()&&
  label.getBoundingClientRect().bottom<=map.getBoundingClientRect().top&&
  !!cue&&cue.getTotalLength()>0&&getComputedStyle(map.querySelector('.gn-preview')).visibility==='hidden';`), true,
      `the full name stays outside the ${viewport} plot and leaves the center cue clear`);
    };
    await mouse('mouseMoved', await point(`node(person(${adaName})).querySelector('.gn-node-shape')`));
    await frame();
    await checkPersonConnections();
    await checkUnobscuredFocusName('desktop');
    await mouse('mouseMoved', { x: 0, y: 0 });
    await evaluate(`const search=document.querySelector('#connection-search');
search.focus();search.value=[...search.list.options].find(option=>option.dataset.nodeId===person(${adaName})).value;`);
    await key('Enter', 13);
    await frame();
    assert.equal(await evaluate('return detail();'), ada.name);
    await checkPersonConnections();
    const savedEdits = `localStorage.getItem('heartbeat.chartEdits.v1')`;
    assert.equal(await evaluate(`return ${savedEdits};`), null);
    const toggleCenterLine = `document.querySelector('[data-line-filter][value="direct"]').click();`;
    await evaluate(toggleCenterLine);
    await frame();
    await checkPersonConnections(false);
    await evaluate(toggleCenterLine);
    const savedLineSettings = await evaluate(`return ${savedEdits};`);
    await evaluate("document.querySelector('#connection-clear').click();map.focus();");
    await frame();
    await mouse('mouseMoved', anchor);
    await evaluate(waitForMemberPreview);
    assertCamera(await camera(), beforePreview, 'hovering a group');
    assert.deepEqual(await evaluate(`await Promise.all(members().flatMap(b=>[...b.querySelectorAll('img')].map(img=>img.decode())));
return { names:members().map(b=>b.getAttribute('aria-label').split(', ')[0]).sort(),
  painted:members().every(b=>{
    const p=point(b),r=b.getBoundingClientRect();return painted(b)&&r.width>=44&&r.height>=44&&b.contains(document.elementFromPoint(p.x,p.y));}),
  photos:[button(${adaName}),button(${beaName})].map(b=>{const img=b.querySelector('img'),face=img.parentElement;
    return img.complete&&img.naturalWidth===2&&img.naturalHeight===1&&painted(img)&&getComputedStyle(img).objectFit==='cover'&&
      getComputedStyle(face).borderRadius==='50%'&&getComputedStyle(face).overflow==='hidden'?img.src:null;}),
  fallback:button(${cyName}).querySelector('.gn-member-face').textContent==='CU'&&!button(${cyName}).querySelector('.gn-member-face img'),
  badges:members().every(b=>b.getAttribute('aria-label').endsWith('Messenger')&&painted(b.querySelector('[data-network-badge] img'))),
  context:node(person(${adaName})).dataset.networkFocus==='muted'&&
  +getComputedStyle(node(person('Fixture, Peer1'))).opacity<+getComputedStyle(node('you')).opacity
};`), {
      names: [ada.name, bea.name, other.name, ...later.map(person => person.name)].sort(), painted: true,
      photos: portraits.map(({ bytes }) => `data:image/png;base64,${bytes.toString('base64')}`),
      fallback: true, badges: true, context: true
    });
    const target = await point(`button(${beaName})`);
    await mouse('mouseMoved', { x: (anchor.x + target.x) / 2, y: (anchor.y + target.y) / 2 });
    await mouse('mouseMoved', target);
    assert.equal(await evaluate(`return painted(button(${beaName}))&&button(${beaName}).title.split(', ')[0];`), bea.name);
    await mouse('mousePressed', target, true); await mouse('mouseReleased', target, true);
    assertCamera(await camera(), beforePreview, 'selecting a group member');
    assert.equal(await evaluate("return detail();"), bea.name);
    assert.match(await evaluate(`return document.querySelector('#connection-summary').textContent;`),
      /^Last contacted Nov 24(?:, 2026)? in Synthetic Weekend Circle$/);
    await mouse('mouseMoved', { x: 0, y: 0 });
    assert.equal(await evaluate("return node(group).classList.contains('gn-selected')&&members().every(painted)&&members().length;"), 6);
    assert.deepEqual(await graphState(), baseline, 'group focus changes the display, not layout, spokes or base camera');

    await evaluate("document.querySelector('#connection-clear').click();");
    assert.equal(await evaluate(`const status=document.querySelector('#connections-map [role=status]');
return status.textContent==='Selection cleared.'&&getComputedStyle(status).clipPath==='inset(50%)';`), true);
    await evaluate("map.querySelector('.gn-group-focus').focus();");
    assert.equal(await evaluate("return document.activeElement.getAttribute('aria-expanded')==='true'&&members().length;"), 6);
    assertCamera(await camera(), beforePreview, 'focusing a group with the keyboard');
    await key('Tab', 9);
    assert.equal(await evaluate("return members().includes(document.activeElement)&&painted(document.activeElement);"), true);
    for (const [value, code] of [['Enter', 13], [' ', 32]] as const) {
      const selected = await evaluate("return document.activeElement.getAttribute('aria-label').split(', ')[0];");
      await key(value, code);
      assert.equal(await evaluate("return detail();"), selected, `${value === ' ' ? 'Space' : value} opens the focused member`);
      await key('ArrowRight', 39);
    }
    assert.equal(await evaluate(`return !map.querySelector('[aria-label="Next member page"]')&&!!button(${beaName});`), true);
    await evaluate(`const input=document.querySelector('#connection-search');input.focus();input.value=${beaName};
input.dispatchEvent(new Event('input',{bubbles:true}));`);
    assert.deepEqual(await evaluate(`return { focus:document.activeElement.id,
selected:node(group).classList.contains('gn-selected'), member:painted(button(${beaName})),
direct:!!node(person(${beaName})) };`), { focus: 'connection-search', selected: true, member: true, direct: false });
    await evaluate("document.querySelector('#connection-clear').click();");
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }, sessionId);
    await evaluate(`const input=document.querySelector('#connection-search');
input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));
document.querySelector('.gn-controls button[aria-label="Fit map"]').click();map.scrollIntoView({block:'center'});`);
    await frame();
    await mouse('mouseMoved', await point(`node(person(${adaName})).querySelector('.gn-node-shape')`));
    await frame();
    await checkUnobscuredFocusName('phone');
    await mouse('mouseMoved', { x: 0, y: 0 });
    await frame();
    assert.equal(await evaluate("return document.querySelector('.connection-focus-name').textContent;"), '');
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: false }, sessionId);
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 }, sessionId);
    await evaluate("map.scrollIntoView({block:'center'});");
    await frame();
    const tap = async (finger: { x: number; y: number }) => {
      await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] }, sessionId);
      await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
      await frame();
    };
    await tap(await groupPoint());
    await evaluate(waitForMemberPreview);
    assert.equal(await evaluate("return members().length===6&&members().every(painted);"), true);
    assert.equal(await evaluate(`const details=document.querySelector('#connection-group-details');
return !details.hidden&&details.getBoundingClientRect().bottom<=map.getBoundingClientRect().top&&
!document.querySelector('#app-mobile-details').open;`), true, 'the group action does not cover the interactive fan');
    await tap(await point(`button(${cyName})`));
    assert.equal(await evaluate("return detail();"), other.name);
    assert.deepEqual(await evaluate(`return { failures, fits:document.documentElement.scrollWidth<=innerWidth,
external:performance.getEntriesByType('resource').map(e=>e.name).filter(url=>!url.startsWith('data:')),
saved:${savedEdits} };`), { failures: [], fits: true, external: [], saved: savedLineSettings });
  });
});

test('Fit paints plain activity labels without collisions on sparse and dense Connections maps', async t => {
  if (!findBrowser()) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return;
  }
  const folder = tempFolder(t, 'connections-band-labels-synthetic-');
  const owner = { name: 'Owner Fixture', id: '100001' };
  const dates = [now, '2026-11-23T12:00:00Z', '2026-11-16T12:00:00Z', '2026-11-05T12:00:00Z', '2026-10-25T12:00:00Z', null];
  const labels = ['Today', '1–6 days', '7–13 days', '14–29 days', '30+ days', 'Age unknown'];
  const tints = ['#2f5b4c', '#4f8a73', '#86b39c', '#c9a66b', '#cbbfb2', '#e3ddd4'];
  const rims = ['#2f5b4c', '#35634f', '#48685a', '#765724', '#6c5f51', '#66625b'];
  const failures: string[] = [];
  const placements = new Set<string>();
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, 'about:blank', 797, 824);
    for (const [peerCount, groupCount] of [[7, 1], [300, 54]]) {
      const peers = Array.from({ length: peerCount }, (_, i) => ({ name: `Peer${i} Fixture`, id: String(200000 + i) }));
      const records: MuseRecency['records'] = peers.map((peer, i) => ({
        chatType: 'one_to_one', reportedChatId: `direct-${i}`, nativeEvidenceVerified: false,
        reportedLatestSentAt: dates[i % dates.length], participants: [owner, peer]
      }));
      // Match group and member dates so group activity cannot move a peer to a newer band.
      for (let i = 0; i < groupCount; i++) records.push({
        chatType: 'group', reportedChatId: `group-${i}`, groupName: `Synthetic Circle ${i}`,
        nativeEvidenceVerified: false, reportedLatestSentAt: dates[i % dates.length],
        participants: [owner, peers[i], peers[i + dates.length]]
      });
      const file = path.join(folder, `connections-${peerCount}.html`);
      fs.writeFileSync(file, renderDashboard({
        snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now), observations: null, suggestions: [],
        muse: [{ source: 'messenger', retrievedAt: now, selfIds: [owner.id], gaps: ['Synthetic fixture'], records }],
        timeZone: 'UTC', photos: null
      }));
      await browser.navigate(pathToFileURL(file).href, sessionId);
      for (const width of [797, 320]) {
        await browser.send('Emulation.setDeviceMetricsOverride',
          { width, height: 824, deviceScaleFactor: width === 797 ? 1.5 : 1, mobile: false }, sessionId);
        for (const [phase, showOlder] of [['default off', false], ['on', true], ['restored off', false]] as const) {
          const expected = showOlder ? labels : labels.slice(0, 4);
          const visibleCount = (count: number) => Array.from({ length: count }, (_, i) => i)
            .filter(i => i % dates.length < expected.length).length;
          const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
          returnByValue: true, awaitPromise: true, expression: `(async () => {
const host=document.getElementById('connections-map'),map=host.querySelector('.gn-map');
const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
const older=document.getElementById('older-filter');
if(${phase !== 'default off'})older.click();
await frame();
[...host.querySelectorAll('.gn-controls button')].find(button=>button.textContent==='Fit map').click();
await frame();
const visible=el=>el.checkVisibility({opacityProperty:true,visibilityProperty:true});
const clipBox=el=>{
  const {left,top}=el.getBoundingClientRect(),x=left+el.clientLeft,y=top+el.clientTop;
  return {left:x,top:y,right:x+el.clientWidth,bottom:y+el.clientHeight};
};
const mapBox=clipBox(map),hostBox=clipBox(host);
const inside=(r,b)=>r.left>=b.left-.5&&r.right<=b.right+.5&&r.top>=b.top-.5&&r.bottom<=b.bottom+.5;
const overlaps=(a,b)=>a.left<b.right-.5&&a.right>b.left+.5&&a.top<b.bottom-.5&&a.bottom>b.top+.5;
const painted=[],captions=[],legendEntries=[],diagnostics=[];
const overflow=host.querySelector('.gn-band-overflow'), overflowBox=overflow.getBoundingClientRect();
for(const el of host.querySelectorAll('[data-network-band-label]')){
  const text=el.textContent.trim(),legend=el.matches('li');
  (legend?legendEntries:captions).push(text);
  const content=legend?el:el.firstElementChild;
  const range=document.createRange();range.selectNodeContents(content);
  const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0);
  const fontSize=parseFloat(getComputedStyle(el).fontSize);
  const status=!visible(el)?'hidden':fontSize<10?'small font':
    !rects.length?'no text geometry':!legend&&(content.scrollWidth>content.clientWidth||
    content.scrollHeight>content.clientHeight)?'caption text overflows':
    !rects.every(r=>inside(r,legend?overflowBox:mapBox)&&r.left>=-.5&&r.right<=document.documentElement.clientWidth+.5)?
    'outside map clip':'painted';
  diagnostics.push({text,legend,status,...(status==='painted'||status==='hidden'?{}:{fontSize,rects,mapBox,hostBox})});
  if(status==='painted')painted.push({name:text,rects,legend});
}
const panel=host.closest('.graph-panel');
const summaryLabels=[...panel.querySelectorAll('#connection-ring-summary li')].map(el=>el.textContent.split(':')[0]);
const tooltipsAndNames=[...panel.querySelectorAll('[title],[aria-label],[aria-description],title')]
  .flatMap(el=>[el.getAttribute('title'),el.getAttribute('aria-label'),el.getAttribute('aria-description'),
    el.matches('title')?el.textContent:null]).filter(Boolean);
const jargon=[panel.innerText,...captions,...legendEntries,...tooltipsAndNames]
  .flatMap(copy=>copy.match(/\\bsnapshots?\\b|\\bring\\s+\\d+\\b|\\bend exclusive\\b/ig)??[]);
const legendName=host.querySelector('.gn-band-overflow').getAttribute('aria-label');
const marks=[...map.querySelectorAll('[data-network-node]')];
const shades=[...map.querySelectorAll('.gn-band-shading path')];
const rimCounts=role=>${JSON.stringify(rims)}.slice(0,${expected.length}).map(rim=>
  marks.filter(mark=>mark.classList.contains(role)&&mark.querySelector('.gn-node-shape').getAttribute('stroke')===rim).length);
const obstructions=[...map.querySelectorAll('.gn-node-shape,.gn-caption:not(.gn-caption-band),.gn-member-face,.gn-member-name')]
  .filter(visible).map(el=>el.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0);
return { checked:older.checked, peers:marks.filter(el=>el.classList.contains('gn-peer')).length,
  groups:marks.filter(el=>el.classList.contains('gn-thread')).length, names:painted.map(label=>label.name).sort(),
  captions,legendEntries,legendName,summaryLabels,jargon,diagnostics,placements:painted.map(label=>label.legend?'key':'ring'),
  tints:shades.map(shade=>shade.getAttribute('fill')),
  shadingVisible:shades.every(shade=>visible(shade)&&Number(getComputedStyle(shade).fillOpacity)>=.3),
  peerRims:rimCounts('gn-peer'),groupRims:rimCounts('gn-thread'),
  centerRim:marks.find(mark=>mark.dataset.networkNode==='you').querySelector('.gn-node-shape').getAttribute('stroke'),
  legendBelowMap:!visible(overflow)||overflowBox.top>=mapBox.bottom,
  collisions:painted.filter(({rects,legend},i)=>rects.some(rect=>!legend&&obstructions.some(r=>overlaps(r,rect))||
    painted.slice(i+1).some(label=>label.rects.some(r=>overlaps(r,rect))))).map(label=>label.name) };
})()`
          }, sessionId);
          assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
          const { diagnostics, placements: observedPlacements, ...observed } = result.value as {
            checked: boolean; peers: number; groups: number; names: string[];
            captions: string[]; legendEntries: string[]; legendName: string; summaryLabels: string[]; jargon: string[];
            collisions: string[]; diagnostics: unknown;
            placements: string[];
            legendBelowMap: boolean;
            tints: string[];
            shadingVisible: boolean;
            peerRims: number[];
            groupRims: number[];
            centerRim: string | null;
          };
          for (const placement of observedPlacements) placements.add(placement);
          try {
            assert.deepEqual(observed, {
              checked: showOlder, peers: visibleCount(peerCount), groups: visibleCount(groupCount), names: [...expected].sort(),
              captions: expected, legendEntries: expected, legendName: 'Map label key', summaryLabels: expected,
              jargon: [], collisions: [], legendBelowMap: true,
              tints: tints.slice(0, expected.length), shadingVisible: true,
              peerRims: expected.map((_, i) => Math.ceil((peerCount - i) / dates.length)),
              groupRims: expected.map((_, i) => Math.ceil((groupCount - i) / dates.length) || 0),
              centerRim: null
            });
          } catch (error) {
            if (!(error instanceof assert.AssertionError)) throw error;
            failures.push(`${peerCount} peers and ${groupCount} groups at Fit (${width} CSS px, ${phase}): ${error.message}\n${JSON.stringify(diagnostics)}`);
          }
        }
      }
    }
  });
  assert.equal(failures.join('\n'), '');
  assert.deepEqual(placements, new Set(['ring', 'key']), 'labels use the ring when possible and the key when crowded');
});

test('Connections packs uneven recency bands into compact lanes on desktop and mobile', async t => {
  if (!findBrowser()) return t.skip('No Chromium browser found');
  const owner = { name: 'Owner Fixture', id: '100001' };
  const counts = [14, 97, 80, 110, 470, 41];
  const dates = [now, '2026-11-23T12:00:00Z', '2026-11-16T12:00:00Z', '2026-11-05T12:00:00Z', '2026-10-25T12:00:00Z', null];
  const records: MuseRecency['records'] = counts.flatMap((count, band) =>
    Array.from({ length: count }, (_, index): MuseRecency['records'][number] => {
      const id = `${band}${String(index).padStart(3, '0')}`;
      return { chatType: 'one_to_one', reportedChatId: `direct-${id}`, nativeEvidenceVerified: false,
        reportedLatestSentAt: dates[band], participants: [owner, { name: `Peer${id} Fixture`, id: `20${id}` }] };
    }));
  const file = path.join(tempFolder(t, 'connections-packed-synthetic-'), 'connections.html');
  fs.writeFileSync(file, renderDashboard({
    snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now), observations: null, suggestions: [],
    muse: [{ source: 'messenger', retrievedAt: now, selfIds: [owner.id], gaps: ['Synthetic fixture'], records }],
    timeZone: 'UTC', photos: null
  }));
  await withBrowser(async browser => {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const { sessionId, targetId } = await openPage(browser, pathToFileURL(file).href, width, height, { offline: true });
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
        returnByValue: true, awaitPromise: true, expression: `(async () => {
const host=document.getElementById('connections-map'),older=document.getElementById('older-filter');
if(!older.checked)older.click();
await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
const {nodes}=JSON.parse(document.getElementById('connections-data').textContent);
const marks=new Map([...host.querySelectorAll('[data-network-node]')].map(mark=>[mark.dataset.networkNode,mark]));
const center=marks.get('you').getCTM(),scale=Math.hypot(center.a,center.b);
const bands=${JSON.stringify(RINGS.map(({ id }) => id))};
const radii=bands.map(()=>[]);
for(const {id,ring,label} of nodes){
  if(!/^Peer\\d+ Fixture$/.test(label))continue;
  const mark=marks.get(id);
  if(!mark)continue;
  const point=mark.getCTM();
  radii[bands.indexOf(ring)].push(Math.round(Math.hypot(point.e-center.e,point.f-center.f)/scale));
}
return {counts:radii.map(r=>r.length),lanes:new Set(radii[4]).size,
  guides:host.querySelectorAll('.gn-packed-lane[aria-hidden="true"]').length,
  ordered:radii.slice(1).every((r,i)=>Math.min(...r)>Math.max(...radii[i])),
  outerRadius:Math.max(...radii.flat())};
})()`
      }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      const actual = result.value as { counts: number[]; lanes: number; guides: number; ordered: boolean; outerRadius: number };
      const context = `${width}x${height}: ${JSON.stringify(actual)}`;
      assert.deepEqual(actual.counts, counts, context);
      assert.ok(actual.lanes > 1 && actual.guides > 0 && actual.ordered && actual.outerRadius < 2000, context);
      await browser.send('Target.closeTarget', { targetId });
    }
  });
});

test('generated Connections pairs group labels and fits a twelve-member focus ring', async t => {
  if (!findBrowser()) return t.skip('No Chromium browser found');
  const graph = connectionModel({ observations: null, muse: [muse(['100001'])], photos: null, timeZone: 'UTC' });
  const group = graph.groups[0], chat = graph.chats.find(row => row.id === group.groupChat);
  const direct = graph.chats.find(row => row.kind === 'one-to-one');
  graph.groups = [group];
  graph.chats = [chat, direct];
  group.label = chat.label = 'Synthetic Group UninterruptedCaptionWordUninterruptedCaptionWordUninterruptedCaptionWord';
  graph.namedGroupChats = new Set([chat.id]);
  group.lastActivity = '2026-11-26';
  group.ring = 'today';
  direct.asOf = '2026-11-25';
  direct.platform = 'instagram';
  const names = ['Ada Mason', 'Ava Moss', 'Bea Reed', 'Cy Fox', 'Dan Park', 'Eve Lake',
    'Fay Bell', 'Gus Day', 'Hana Tate', 'Ira Shaw', 'Jae Hall', 'Kai Moon'];
  const platforms: ConnectionModel['nodes'][number]['platforms'][] = [
    ['gmail', 'messenger'], ['instagram'], ['messages'], ['whatsapp']
  ];
  graph.nodes = names.map<ConnectionModel['nodes'][number]>((label, i) => ({ ...graph.nodes[0], id: `m${i}`, label,
    platforms: platforms[i % platforms.length], platformLabels: platforms[i % platforms.length].map(p => sourceIcons.find(s => s.platform === p).label),
    chats: i ? [chat.id] : [chat.id, direct.id], lastActivity: i > 3 ? null : `2026-11-${26 - i}`,
    photo: `profile-photo-${i.toString(16).repeat(64)}.png` }));
  const palette = [[200, 40, 30], [30, 200, 40], [30, 40, 200], [200, 200, 30]] as const;
  graph.linkedPhotos = graph.nodes.map(({ id, photo }, i) => {
    const rgb = palette[i % palette.length], bytes = syntheticPortrait(rgb, rgb);
    return { key: id, file: photo, bytes, digest: hash(bytes) };
  });
  chat.members = graph.nodes.map(n => n.id);
  direct.members = [graph.nodes[0].id];
  const otherChat: GraphChat = { ...direct, id: 'other-direct-chat', latest: null, members: ['unrelated'] };
  graph.chats.push(otherChat);
  graph.nodes.push({ ...graph.nodes[0], id: 'unrelated', label: 'Unrelated Person', chats: [otherChat.id],
    ring: 'unknown', lastActivity: null, photo: undefined });
  const folder = tempFolder(t, 'connections-source-icons-synthetic-');
  const page = (file: string) => {
    const location = path.join(folder, file);
    const html = renderDashboard({ graph, snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'),
      'synthetic', now), observations: null, suggestions: [] });
    if (file === 'listed.html') {
      const embeddedPhotos = new Map<string, number>();
      for (const { bytes } of graph.linkedPhotos) {
        const uri = `data:image/png;base64,${bytes.toString('base64')}`;
        embeddedPhotos.set(uri, (embeddedPhotos.get(uri) ?? 0) + 1);
      }
      for (const [uri, count] of embeddedPhotos) {
        assert.equal(html.split(uri).length - 1, count);
        assert.ok(!html.includes(encodeURIComponent(uri)), 'group portraits must not embed a second copy');
      }
      assert.ok(Buffer.byteLength(html) < 512 * 1024);
    }
    fs.writeFileSync(location, html);
    return pathToFileURL(location).href;
  };
  const listed = page('listed.html');
  graph.namedGroupChats = new Set();
  const unnamed = page('unnamed.html');
  graph.namedGroupChats = new Set([chat.id]);
  chat.unlinkedMembers = 2;
  const linked = page('linked.html');
  chat.unlinkedMembers = null;
  const partial = page('partial.html');
  chat.membersKnown = false; chat.members = [];
  delete chat.unlinkedMembers;
  const unknown = page('unknown.html');
  chat.unlinkedMembers = 3;
  const unlistable = page('unlistable.html');
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, 'about:blank', 797, 900);
    const evaluate = async <T = unknown>(body: string): Promise<T> => {
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true,
        expression: `(async()=>{
const map=document.querySelector('#connections-map .gn-map');
const all=(s,root=map)=>[...root.querySelectorAll(s)];
const painted=el=>{const r=el.getBoundingClientRect(),box=map.getBoundingClientRect();
return el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&r.width>0&&r.height>0&&
r.left>=box.left-1&&r.right<=box.right+1&&r.top>=box.top-1&&r.bottom<=box.bottom+1};
const labels=kind=>all('.gn-caption-'+kind).filter(painted).map(el=>el.innerText);
const paired=()=>all('[data-network-label-node="${group.id}"]',map.parentElement)
  .filter(el=>el.checkVisibility({checkOpacity:true}));
const pill=()=>map.querySelector('.gn-count-pill[data-network-count-pill="${group.id}"]');
const shape=()=>map.querySelector('[data-network-node="${group.id}"] .gn-node-shape').getBoundingClientRect();
const sourceBadge=()=>map.querySelector('[data-network-badges="${group.id}"] [data-network-badge]');
const intersectsBoxes=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
const visible=el=>el.checkVisibility({opacityProperty:true,visibilityProperty:true});
const center=box=>(box.left+box.right)/2;
const frame=()=>new Promise(r=>requestAnimationFrame(r));
const fit=()=>all('.gn-controls button',document).find(b=>b.textContent==='Fit map').click();
const zoom=async deltaY=>{
  const box=shape();
  map.dispatchEvent(new WheelEvent('wheel',{deltaY,bubbles:true,cancelable:true,
    clientX:center(box),clientY:(box.top+box.bottom)/2}));
  await frame();
};
const colors=async root=>{const result=[],boxes=[];
for(const img of all('[data-network-badge] img',root)){
await img.decode();if(!painted(img))throw Error('Source glyph not painted');
const r=img.parentElement.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,radius=r.width/2;
if(boxes.some(b=>Math.hypot(b.x-x,b.y-y)<b.radius+radius-0.1))throw Error('Overlapping badges');
boxes.push({x,y,radius});
const canvas=document.createElement('canvas');canvas.width=canvas.height=48;const ctx=canvas.getContext('2d');
ctx.drawImage(img,0,0,48,48);const pixels=ctx.getImageData(0,0,48,48).data,counts=new Map();
for(let i=0;i<pixels.length;i+=4){if(pixels[i+3]!==255)continue;const rgb=[...pixels.subarray(i,i+3)].join(',');
counts.set(rgb,(counts.get(rgb)||0)+1);}
if((counts.get('255,255,255')||0)<10)throw Error('Missing white pictogram');
counts.delete('255,255,255');counts.delete('255,253,249'); // Exclude the pictogram and cream border.
result.push([...counts].sort((a,b)=>b[1]-a[1])[0][0]);}return result;};
await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
${body}})()` }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      return result.value as T;
    };
    for (const width of [797, 320]) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
      for (const [url, count, accessible, detail, unlinked] of [
        [linked, '14', '14 members · 12 members linked, 2 not linked', '14 members · 12 members listed', '2 other members not named'],
        [partial, '12+', 'At least 12 members', 'At least 12 members · 12 members listed', 'The total number of members is unknown.'],
        [unknown, '?', 'Member count unknown · Members not linked yet', 'Member count unknown · Members not linked yet', ''],
        [unlistable, '3', '3 members · Members not linked yet', '3 members · Members not linked yet', '3 other members not named'],
        [unnamed, '12', '12 members listed', '12 members', ''],
        [listed, '12', '12 members listed', '12 members', '']
      ]) {
        await browser.navigate(url, sessionId);
        assert.deepEqual(await evaluate(`const older=document.querySelector('#older-filter');
if(!older.checked)older.click();
fit();
await frame();
const blocks=paired().map(el=>{
  const box=el.getBoundingClientRect();
  const count=el.querySelector('.gn-record-secondary');
  return {name:el.firstElementChild.textContent,count:count?.textContent,clipped:count?.scrollWidth>count?.clientWidth,
    anchored:el.matches('li')?el.parentElement===map.nextElementSibling&&el.parentElement.matches('.gn-priority-group-rail'):painted(el),
    outside:[...el.children].some(row=>{
      const r=row.getBoundingClientRect();
      return r.left<box.left-1||r.right>box.right+1||r.left<0||r.right>document.documentElement.clientWidth;
    })};
});
await zoom(-240);await zoom(-120);
const badge=pill();
const standalone=badge&&painted(badge)&&!intersectsBoxes(badge.getBoundingClientRect(),sourceBadge().getBoundingClientRect())
  ? badge.textContent : null;
fit();
await frame();
return {blocks,standalone,separate:!!map.querySelector('.gn-caption-count'),pills:all('.gn-count-pill').length};`),
        { blocks: url === unnamed ? [] : [{ name: group.label, count, clipped: false, anchored: true, outside: false }],
          standalone: url === unnamed ? count : null, separate: false, pills: url === unnamed ? 1 : 0 },
        `group labels at ${width}px`);
        assert.equal(await evaluate(`return map.querySelector('[data-network-node="${group.id}"] title').textContent.includes(${JSON.stringify(accessible)});`), true);
        assert.equal(await evaluate(`return all('#connection-options option',document).some(el=>el.label.startsWith('Synthetic Group')&&el.label.includes(${JSON.stringify(accessible)}));`), true);
        if (url === unlistable) {
          const point = await evaluate<{ x: number; y: number }>(`map.scrollIntoView({block:'center'});
const box=shape();return {x:center(box),y:(box.top+box.bottom)/2};`);
          await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point }, sessionId);
          assert.equal(await evaluate("return map.querySelector('.gn-preview:not([hidden]) .gn-group-count')?.textContent;"), accessible);
        }
        assert.deepEqual(await evaluate(`const mark=map.querySelector('[data-network-node="${group.id}"]');
mark.dispatchEvent(new MouseEvent('click',{bubbles:true}));
const details=document.querySelector('#connection-group-details');
const hasDetailsAction=!details.hidden;
if(hasDetailsAction)details.click();
return {hasDetailsAction, count:document.querySelector('#connection-member-count').textContent,
  chatCount:document.querySelector('#connection-chats li small, #connection-undated li small')?.textContent,
  hasUnlinkedNotice:document.querySelector('#connection-members').textContent.includes(${JSON.stringify(unlinked)})};`),
        { hasDetailsAction: true, count: detail, chatCount: detail.split(' · ')[0], hasUnlinkedNotice: true },
        `group details at ${width}px`);
        await evaluate(`document.querySelector('#connection-clear').click();`);
      }
      const zoomed = await evaluate<{ zoomedIn: boolean; zoomedOut: boolean; inLabels: string[]; outLabels: string[] }>(`
const size=shape().width;
await zoom(-240);await zoom(-120);
const zoomedIn=shape().width>size,inLabels=paired().map(el=>el.lastElementChild.textContent);
fit();
await zoom(240);
const zoomedOut=shape().width<size,outLabels=paired().map(el=>el.lastElementChild.textContent);
fit();
await frame();
return {zoomedIn,zoomedOut,inLabels,outLabels};`);
      assert.deepEqual(zoomed, { zoomedIn: true, zoomedOut: true, inLabels: ['12'], outLabels: ['12'] },
        `label pairs at both zoom levels at ${width}px`);
      const multi = ['10,124,255', '197,34,31'];
      assert.deepEqual(await evaluate(`return colors(map.querySelector('[data-network-badges="m0"]'));`), multi);
      assert.deepEqual(await evaluate(`const mark=map.querySelector('[data-group-portrait]');
return all('[data-portrait-tile]',mark).map(tile=>[
  Number(tile.getAttribute('x')),Number(tile.getAttribute('y')),tile.querySelector('image')?.getAttribute('href')
]);`), palette.map((_, i) => [
        i % 2 * 32, Math.floor(i / 2) * 32, `data:image/png;base64,${graph.linkedPhotos[i].bytes.toString('base64')}`
      ]));
      assert.match(await evaluate<string>("return document.querySelector('.connections-heading .footer').textContent;"), /^Last updated [A-Z][a-z]+ \d+, \d{4}$/);
      const bands = await evaluate<{ text: string; painted: boolean; distance: number }[]>(`const rings=all('.gn-ring:not(.gn-thread-ring)').map(ring=>ring.getBoundingClientRect());
return all('.gn-caption-band').map((el,i)=>{
  const box=el.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2;
  const r=rings[i];
  return {text:el.textContent,painted:painted(el),
    distance:Math.abs(Math.hypot(x-r.left-r.width/2,y-r.top-r.height/2)-r.width/2)};
});`);
      assert.ok(bands.filter(band => band.painted).every(band => band.distance <= 12), `${width}px: ${JSON.stringify(bands)}`);
      const anchor = await evaluate<{ x: number; y: number }>(`map.scrollIntoView({block:'center'});
const rect=map.querySelector('[data-network-node="${group.id}"] .gn-node-shape').getBoundingClientRect();
return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};`);
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...anchor }, sessionId);
      await evaluate(waitForMemberPreview);
      assert.equal(await evaluate("return map.querySelector('.gn-group-focus').getAttribute('aria-description');"),
        'Group chat, 12 members');
      const memberRows = `const members=all('button[data-network-member]'),photos=all('.gn-member-face img');
const rects=members.map(b=>b.getBoundingClientRect());
const intersects=(a,b)=>Math.hypot(a.left-b.left,a.top-b.top)<(a.width+b.width)/2-.1;
const opacity=id=>+getComputedStyle(map.querySelector('[data-network-node="'+id+'"]')).opacity;
await Promise.all(photos.map(img=>img.decode()));return {count:members.filter(painted).length, photos:photos.filter(painted).length,
visibleNames:[...new Set([...labels('member'),...all('.gn-member-name').filter(painted).map(el=>el.innerText)])].sort(),
names:members.map(b=>b.getAttribute('aria-label').split(', ')[0]), pager:!!map.querySelector('[aria-label="Next member page"]'),
clipped:document.documentElement.scrollWidth>innerWidth, overlap:rects.some((a,i)=>rects.slice(i+1).some(b=>intersects(a,b))),
dimmed:opacity('unrelated')<opacity('you')&&opacity('you')<opacity(${JSON.stringify(group.id)}),
connectors:all('.gn-member-connector').filter(el=>el.checkVisibility()).map(el=>el.dataset.networkMember).sort(),
centerLines:all('.gn-edge-line').length,
colors:await Promise.all(members.slice(0,4).map(colors))};`;
      assert.deepEqual(await evaluate(memberRows), { count: 12, photos: 12, names, visibleNames: names.map(name => name.split(' ')[0]).sort(), pager: false, clipped: false,
        overlap: false, dimmed: true, connectors: names.map((_, i) => `m${i}`).sort(), centerLines: 0,
        colors: [multi, ['214,41,118'], ['30,142,62'], ['24,123,72']] });
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }, sessionId);
      assert.equal(await evaluate("return all('.gn-edge-line').length;"), 0, `${width}px: no lines from You at rest`);
      assert.deepEqual(await evaluate(`return colors(map.querySelector('[data-network-badges="m0"]'));`), multi);
      assert.deepEqual(await evaluate("await zoom(-240);await zoom(-120);return paired().map(el=>el.lastElementChild.textContent);"),
        ['12'], `restored pair at ${width}px`);
    }
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
      await browser.navigate(listed, sessionId);
      const scan = `
const captionSelector='.gn-caption,.gn-record-overflow,.gn-band-overflow .gn-band-pill,.gn-member-name,.gn-fan-overflow,.gn-count-pill';
const scanCaptions=()=>{
  const captions=all(captionSelector,map.parentElement).filter(visible);
  const splits=[], breakingStyles=[], clippedCounts=[];
  const range=document.createRange();
  for(const caption of captions){
    const count=caption.querySelector('.gn-record-secondary');
    if(count&&count.scrollWidth>count.clientWidth)clippedCounts.push(count.textContent);
    const walker=document.createTreeWalker(caption,NodeFilter.SHOW_TEXT);
    for(let text=walker.nextNode();text;text=walker.nextNode()){
      const style=getComputedStyle(text.parentElement);
      if(style.overflowWrap!=='normal'||style.wordBreak!=='normal')breakingStyles.push(text.data);
      for(const word of text.data.matchAll(/\\S+/gu)){
        range.setStart(text,word.index);range.setEnd(text,word.index+word[0].length);
        const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0);
        if(rects.some(r=>Math.abs(r.top-rects[0].top)>.5))splits.push(word[0]);
      }
    }
  }
  return {captions:captions.length,splits,breakingStyles,clippedCounts};
};`;
      const check = (state: string, result: { captions: number; splits: string[]; breakingStyles: string[]; clippedCounts: string[] }) => {
        assert.ok(result.captions > 0, `${width}x${height} ${state}: expected visible captions`);
        assert.deepEqual(result.splits, [], `${width}x${height} ${state}: words split across lines`);
        assert.deepEqual(result.breakingStyles, [], `${width}x${height} ${state}: caption allows arbitrary breaks`);
        assert.deepEqual(result.clippedCounts, [], `${width}x${height} ${state}: clipped member counts`);
      };
      const { states, sizes, ellipsis, memberNames } = await evaluate<{
        states: Parameters<typeof check>[1][];
        sizes: number[];
        ellipsis: boolean;
        memberNames: number;
      }>(`${scan}
fit();await frame();
const sizes=[shape().width],states=[scanCaptions()];
const ellipsis=paired().some(el=>{
  const name=el.firstElementChild,style=getComputedStyle(name);
  return name.scrollWidth>name.clientWidth&&style.textOverflow==='ellipsis'&&style.overflowX==='hidden';
});
for(const delta of [-120,-240]){
  await zoom(delta);
  sizes.push(shape().width);states.push(scanCaptions());
}
fit();await frame();
map.querySelector('[data-network-node="${group.id}"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));
${waitForMemberPreview}
return {states:[...states,scanCaptions()],sizes,ellipsis,
  memberNames:all('.gn-caption-member,.gn-member-name').filter(visible).length};`);
      states.forEach((result, i) => check(['fit', 'zoom 1', 'zoom 2', 'member fan'][i], result));
      assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2], `${width}px: expected three camera scales, got ${sizes}`);
      assert.ok(ellipsis && memberNames > 0, `${width}px: expected a truncated group title and visible fan names`);
      if (width === 390) {
        await browser.navigate(unnamed, sessionId);
        const mobile = await evaluate<{ diameter: number; count: string | null; overlaps: string[]; scan: Parameters<typeof check>[1] }>(`${scan}
fit();await frame();await zoom(-240);await zoom(-120);
const badge=pill(),box=badge.getBoundingClientRect();
const overlaps=all(captionSelector+', [data-network-badge]',map.parentElement)
  .filter(el=>el!==badge&&visible(el)&&intersectsBoxes(el.getBoundingClientRect(),box)).map(el=>el.className);
return {diameter:shape().width,count:painted(badge)?badge.textContent:null,overlaps,scan:scanCaptions()};`);
        assert.ok(mobile.diameter >= 24, `expected room for the pill at 390px, got ${mobile.diameter}px`);
        assert.equal(mobile.count, '12', 'zooming around an unnamed group keeps its pill in view');
        assert.deepEqual(mobile.overlaps, [], 'member pill must clear every visible caption and badge');
        check('zoomed member pill', mobile.scan);
      }
    }
  });
});

test('Gmail header names label nodes and group members without overriding Contacts or joining namesakes in one chat', t => {
  const folder = tempFolder(t, 'gmail-names-synthetic-'), file = path.join(folder, 'names.json');
  const entries = [
    { address: 'Single@Example.invalid', displayNames: ['Header Fixture', ' Header Fixture '], emailsChecked: 2 },
    { address: 'other@example.invalid', displayNames: ['Header Fixture'], emailsChecked: 1 },
    { address: 'conflict@example.invalid', displayNames: ['One Fixture', 'Two Fixture'], emailsChecked: 2 },
    { address: 'empty@example.invalid', displayNames: ['', ' '], emailsChecked: 2 },
    { address: 'contact@example.invalid', displayNames: ['Wrong Fixture'], emailsChecked: 1 },
    { address: 'ambiguous@example.invalid', displayNames: ['Wrong Fixture'], emailsChecked: 1 }
  ];
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, kind: 'gmail-display-names',
    connector: 'gemini-app-gmail-extension', window: { start: '2026-11-01', end: '2026-11-27' },
    retrievedAt: now, completeness: 'partial', gaps: ['Synthetic incomplete enumeration'], entries }));
  const names = readGmailNames(file, 'synthetic');
  const gmail = { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now,
    completeness: 'partial', basis: 'Synthetic fixture' }, observations: [
    { timestamp: now, direction: 'sent' as const, from: 'owner@example.invalid',
      to: entries.map(e => e.address.toLowerCase()), cc: [] },
    { timestamp: now, direction: 'sent' as const, from: 'owner@example.invalid', to: ['single@example.invalid'], cc: [] },
    { timestamp: now, direction: 'sent' as const, from: 'owner@example.invalid',
      to: ['single@example.invalid', 'other@example.invalid'], cc: [] }
  ] };
  const contacts = [
    { displayName: 'Contacts Fixture', addresses: [{ type: 'email', value: 'contact@example.invalid' }] },
    { displayName: 'Contact One', addresses: [{ type: 'email', value: 'ambiguous@example.invalid' }] },
    { displayName: 'Contact Two', addresses: [{ type: 'email', value: 'ambiguous@example.invalid' }] }
  ];
  const self = Object.assign(new Map<string, string>(), { ownerName: 'owner fixture', sameNamePeople: true, separateNames: [] });
  const source: MuseRecency = { source: 'messenger', retrievedAt: now, gaps: ['Synthetic gap'], records: [{ chatType: 'one_to_one',
    nativeEvidenceVerified: false,
    reportedChatId: 'fixture', participants: [{ name: 'Header Fixture', id: null }], reportedLatestSentAt: now }] };
  const base = connectionModel({ observations: null, muse: [source], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: self, gmail, peopleLinks: null, contacts });
  const model = connectionModel({ observations: null, muse: [source], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: self, gmail, peopleLinks: null, contacts, googlePhotos: null, gmailNames: names });
  assert.equal(model.nodes.length, base.nodes.length);
  assert.equal(model.nodes.filter(n => n.label === 'Header Fixture').length, 3, 'two mailboxes and a chat stay distinct');
  assert.deepEqual(model.gmailNames, { applied: 2, conflicting: 1, empty: 1 });
  assert.deepEqual(model.nodes.filter(n => n.platforms.includes('gmail')).map(n => n.label).sort(),
    ['Header Fixture', 'Header Fixture', 'Contacts Fixture', 'ambiguous@example.invalid',
      'conflict@example.invalid', 'empty@example.invalid'].sort());
  const header = model.nodes.find(n => n.label === 'Header Fixture' && n.platforms.includes('gmail'));
  assert.match(header.identityNote, /Name came from Google \(Gmail headers or your Google contacts\) for (single|other)@example.invalid/);
  assert.equal(model.chats.find(c => c.kind === 'shared-email').label, 'ambiguous@example.invalid, conflict@example.invalid and 4 others');
  assert.ok(model.groups.every(g => !g.platforms.includes('gmail')), 'emails are never group-chat nodes');
  const mapped = network(model);
  for (const node of model.nodes.filter(n => n.platforms.includes('gmail')))
    assert.ok(mapped.nodes.some(mark => mark.id === node.id && mark.role === 'peer'), 'shared-email recipients stay visible as people');
  assert.ok(mapped.nodes.some(mark => mark.id === header.id && mark.label === 'Header Fixture'));
  assert.ok(mapped.nodes.some(mark => mark.label === 'empty@example.invalid' && mark.mapLabel === 'empty@example.invalid' &&
    /\(No name yet\)/.test(mark.pickerLabel)), 'an address with no name shows whole and marked, never cut to a name-like local part');
  assert.equal(model.nodes.find(n => n.label === 'empty@example.invalid').nameMissing, true);
  assert.equal(model.chats.filter(c => c.kind === 'shared-email')[1].label, 'Header Fixture, Header Fixture');
  const html = renderDashboard({ snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [source], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: self, gmail, peopleLinks: null, googlePhotos: null, gmailNames: names });
  const rendered = JSON.parse(html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.match(rendered.nodes.find(n => n.label === 'Header Fixture' && n.platforms.includes('gmail')).identityNote,
    /Name came from Google .* for (single|other)@example.invalid/);
  assert.ok(rendered.chats.some(c => c.label === 'Header Fixture, Header Fixture'));
  assert.match(html, /<a id="connection-link-review"[^>]* href="sources.html#candidate-links" hidden>/);
  assert.ok(base.nodes.some(n => n.label === 'single@example.invalid'), 'no flag preserves address label');
});

test('Google names every email-only person: Contacts first, then the latest human header name; role senders are businesses', t => {
  const folder = tempFolder(t, 'gmail-google-names-synthetic-');
  const gmailFile = path.join(folder, 'gmail.json'), namesFile = path.join(folder, 'names.json');
  const at = (hours: number) => new Date(Date.parse(now) - hours * 3600000).toUTCString();
  const sent = (id: string, to: string, hours: number) => ({ message: { id, threadId: `thread-${id}`, historyId: null as string | null,
    labelIds: ['SENT'], internalDate: null as string | null, payload: { headers: [{ name: 'From', value: 'Owner Fixture <owner@example.invalid>' },
      { name: 'To', value: to }, { name: 'Date', value: at(hours) }] } }, direction: 'sent', directionEvidence: 'SENT label' });
  fs.writeFileSync(gmailFile, JSON.stringify({ schemaVersion: 2, dataClass: 'synthetic', kind: 'gmail-native-metadata-evidence',
    source: 'email', connector: 'gmail-metadata-native-v2', account: 'owner@example.invalid', accountEvidence: 'owner-confirmed',
    selectedFields: ['id', 'threadId', 'labelIds', 'historyId', 'internalDate', 'payload.headers'],
    retrieval: { retrievedAt: now, asOf: null, route: 'users.messages.list/get', query: 'after:2026/11/01', pages: 1,
      cursorComplete: true, cursors: [] },
    coverage: { start: '2026-11-01T00:00:00.000Z', end: now, completeness: 'partial', basis: 'Synthetic fixture', gaps: [] },
    messages: [
      sent('m1', '"Cy F" <cyefixture@example.invalid>', 30),
      sent('m2', '"Cy Fixture" <cyefixture@example.invalid>', 20),
      sent('m3', 'cyefixture <cyefixture@example.invalid>', 10),
      sent('m4', 'Header Rae <rae@example.invalid>', 5),
      sent('m5', 'noname@example.invalid', 4),
      sent('m6', 'Shop Orders <orders@shop.example>', 3)], excludedCandidates: [] }));
  fs.writeFileSync(namesFile, JSON.stringify({ schemaVersion: 2, dataClass: 'synthetic', kind: 'gmail-address-names',
    connector: 'gwscli-people-search-contacts-v1', retrievedAt: now, gaps: ['Other contacts are not available through gwscli'],
    entries: [{ address: 'Rae@Example.invalid', source: 'contacts', name: 'Rae Contact' },
      { address: 'noname@example.invalid', source: 'contacts', name: null },
      { address: 'other@example.invalid', source: 'other-contacts', name: 'other' }] }));
  const gmail = readGmailMetadata(gmailFile, 'synthetic'), names = readGmailNames(namesFile, 'synthetic');
  assert.deepEqual(gmail.observations.find(row => row.providerMessageId === 'm2').headerNames,
    [{ address: 'owner@example.invalid', name: 'Owner Fixture' }, { address: 'cyefixture@example.invalid', name: 'Cy Fixture' }],
    'sender and recipient display names are kept with their addresses');
  assert.deepEqual(Object.fromEntries(gmailAddressNames(gmail, names)), {
    'owner@example.invalid': { name: 'Owner Fixture', source: 'headers' },
    'cyefixture@example.invalid': { name: 'Cy Fixture', source: 'headers' },
    'rae@example.invalid': { name: 'Rae Contact', source: 'contacts' },
    'orders@shop.example': { name: 'Shop Orders', source: 'headers' } },
  'the latest human header name wins over older ones and a later local-part name; Contacts win; local-part names are ignored');
  const self = Object.assign(new Map<string, string>(), { ownerName: 'owner fixture', sameNamePeople: true, separateNames: [] });
  const messenger: MuseRecency = { source: 'messenger', retrievedAt: now, gaps: ['Synthetic gap'], records: [{ chatType: 'one_to_one',
    nativeEvidenceVerified: false, reportedChatId: 'cy', participants: [{ name: 'Cy Fixture', id: null }], reportedLatestSentAt: now }] };
  const model = connectionModel({ observations: null, muse: [messenger], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: self, gmail, peopleLinks: null, contacts: [], googlePhotos: null, gmailNames: names });
  const cy = model.nodes.filter(n => n.label === 'Cy Fixture');
  assert.equal(cy.length, 1, 'the named Gmail person joins the Messenger person with the same full name');
  assert.deepEqual([...cy[0].platforms].sort(), ['gmail', 'messenger']);
  assert.ok(model.nodes.some(n => n.label === 'Rae Contact' && n.platforms.includes('gmail') && !n.nameMissing));
  const noName = model.nodes.find(n => n.label === 'noname@example.invalid');
  assert.equal(noName.nameMissing, true);
  assert.equal(model.nodes.find(n => n.label === 'Shop Orders').business, 'automated', 'role senders are businesses, even when named');
  assert.ok(!model.nodes.some(n => /^cyefixture/.test(n.label)), 'no person is labelled with a raw address or local part');
  const mapped = network(model);
  assert.equal(mapped.nodes.find(mark => mark.id === noName.id).mapLabel, 'noname@example.invalid');
  const snapshot = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\ncyefixture,cyefixture@example.invalid\n' +
    ',noname@example.invalid\nRae Saved,rae@example.invalid\n'), 'synthetic', now);
  const people = renderWorkspace({ snapshot, observations: null, suggestions: [], muse: [messenger], photos: null, timeZone: 'UTC',
    photoLinks: null, selfLinks: self, gmail, peopleLinks: null, googlePhotos: null, gmailNames: names }).people;
  assert.match(people, /data-name="Cy Fixture"/, 'a local-part contact name gives way to the Google name');
  assert.match(people, /<strong>noname@example\.invalid<\/strong> <small class="muted no-name">No name yet<\/small>/);
  assert.match(people, /data-name="Rae Saved"/, 'a saved human contact name is kept');
});

test('Gmail aliases bind one unnamed Sheet person without splitting activity', () => {
  const owner = 'owner@example.invalid', addresses = ['fixture.mailbox@gmail.com', 'fixturemailbox+home@googlemail.com'];
  const [contact] = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
      'Postal addresses', 'Source CSV rows', 'Household (review)'],
    ['unnamed', null, [], [{ label: 'Home', value: addresses[0] }], [], [], [], '']] }] })), 'synthetic', now).contacts;
  const gmail = { account: owner, coverage: { start: '2026-11-01T00:00:00Z', end: now,
    completeness: 'partial', basis: 'Synthetic fixture' }, observations: addresses.map((address, index): GmailRow => ({
    timestamp: `2026-11-2${index}T12:00:00.000Z`, direction: 'sent', from: owner, to: [address], cc: []
  })) };
  const graph = connectionModel({ observations: null, muse: [], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: null, gmail, peopleLinks: null, contacts: [contact] });
  const bound = graph.nodes.filter(node => node.sheetContactKey === contact.sourceKey);
  assert.equal(bound.length, 1);
  assert.equal(bound[0].chats.length, 2);
});

test('browser Gmail header labels cannot inherit name edits and mailbox-confirmed combines survive label changes', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'gmail-edits-synthetic-'), harness = path.join(folder, 'browser.html');
  const snapshot = projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now);
  const source: MuseRecency = { source: 'messenger', retrievedAt: now, gaps: ['Synthetic gap'],
    records: ['Ada Fixture', 'Bo Fixture', 'Cy Fixture', 'Dee Fixture'].map((name, i) => ({ chatType: 'one_to_one', reportedChatId: `fixture-${i}`,
      participants: [{ name, id: null }], reportedLatestSentAt: now, nativeEvidenceVerified: false })) };
  const gmail = { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now,
    completeness: 'partial', basis: 'Synthetic fixture' }, observations: [{ timestamp: now, direction: 'sent' as const,
    from: 'owner@example.invalid', to: ['unrelated@example.invalid'], cc: [] }] };
  const selfLinks = Object.assign(new Map<string, string>(), { separateNames: ['ada fixture'] });
  const pages = ['legacy', 'header', 'renamed'].map((name, i) => {
    const file = path.join(folder, `${name}.html`);
    const names = i === 0 ? null : { names: new Map([['unrelated@example.invalid',
      new Map([[i === 1 ? 'ada fixture' : 'renamed fixture', i === 1 ? 'Ada Fixture' : 'Renamed Fixture']])]]),
    inputDigest: 'synthetic', originalBytes: Buffer.from('synthetic') };
    fs.writeFileSync(file, renderDashboard({ snapshot, observations: null, suggestions: [], muse: [source], photos: null,
      timeZone: 'UTC', photoLinks: null, selfLinks, gmail, peopleLinks: null, googlePhotos: null,
      gmailNames: names }));
    return pathToFileURL(file).href;
  });
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:1000px';
const pages=${JSON.stringify(pages)},checks={},KEY='heartbeat.chartEdits.v1';let phase=0;
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,model=JSON.parse(doc.getElementById('connections-data').textContent);
const node=id=>doc.querySelector('[data-network-node="'+id+'"]');
const click=id=>node(id).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const bo=model.nodes.find(n=>n.label==='Bo Fixture'),mail=model.nodes.find(n=>n.platforms.includes('gmail'));
const combine=(from,to)=>{click(from);
doc.getElementById('connection-person-tools').open=true;
const input=doc.getElementById('connection-same');input.value=model.nodes.find(n=>n.id===to).label;
input.dispatchEvent(new win.Event('input'));
doc.querySelector('#connection-same-options [data-choice="'+to+'"]').click();};
if(phase===0){
doc.getElementById('older-filter').click();
const finder=doc.getElementById('connection-search');
const mailChoice=Array.from(finder.list.options).find(option=>option.dataset.nodeId===mail.id);
finder.value=mailChoice.value;finder.dispatchEvent(new win.Event('change'));
checks.addressWithoutName=mailChoice.label.includes('No name yet')&&
doc.querySelector('#connection-name .no-name')?.textContent==='No name yet';
const ada=model.nodes.find(n=>n.label==='Ada Fixture');
const cy=model.nodes.find(n=>n.label==='Cy Fixture'),dee=model.nodes.find(n=>n.label==='Dee Fixture');
const [a,b,c,d]=${JSON.stringify(['Ada Fixture', 'Bo Fixture', 'Cy Fixture', 'Dee Fixture'].map(name => chartTag(name)))};
const original=[[a,b],['unrelated source','untouched target'],[a,c]];
const writeCombines=combine=>{win.localStorage.setItem(KEY,JSON.stringify({hide:[],show:[],combine}));win.heartbeatRefreshChart();};
const savedCombines=()=>JSON.parse(win.localStorage.getItem(KEY)).combine;
const undo=doc.getElementById('connection-undo');
writeCombines(original);
const visiblePeople=()=>[ada,bo,cy,dee].filter(n=>node(n.id)).map(n=>n.id).join('|');
const peopleBefore=visiblePeople();
const merged=[ada,bo].find(n=>node(n.id));
combine(merged.id,dee.id);
checks.undoAvailableForRewrittenRows=!undo.hidden&&
  JSON.stringify(savedCombines().filter(row=>row[0]===a))===JSON.stringify([[a,d],[a,c]]);
const storage=win.Storage.prototype,getItem=storage.getItem,race=['late source','late target'];
let reads=0;
storage.getItem=function(key){
if(key===KEY&&++reads===2){
const latest=JSON.parse(getItem.call(this,key));latest.combine.push(race);this.setItem(key,JSON.stringify(latest));}
return getItem.call(this,key);};
try{undo.click();}finally{storage.getItem=getItem;}
const restored=savedCombines();
checks.undoRestoresRowOrder=reads>=2&&JSON.stringify(restored.filter(row=>row[0]!==race[0]))===JSON.stringify(original)&&
restored.some(row=>row[0]===race[0]&&row[1]===race[1])&&visiblePeople()===peopleBefore;
writeCombines([]);
combine(cy.id,dee.id);
combine(ada.id,bo.id);
checks.combinedInPlace=[node(ada.id),node(bo.id)].filter(Boolean).length===1;
click(dee.id);doc.getElementById('connection-separate').click();
checks.undoAvailable=!undo.hidden&&!!node(cy.id)&&!!node(dee.id);
const unrelated=[['unrelated source','first target'],['unrelated source','second target']];
const concurrent=JSON.parse(win.localStorage.getItem(KEY));
concurrent.combine.push(...unrelated);
win.localStorage.setItem(KEY,JSON.stringify(concurrent));
undo.click();
checks.undoRestores=undo.hidden&&!!node(ada.id)&&!!node(bo.id)&&
  JSON.stringify(JSON.parse(win.localStorage.getItem(KEY)).combine)===JSON.stringify(unrelated);
concurrent.combine=[];
win.localStorage.setItem(KEY,JSON.stringify(concurrent));win.heartbeatRefreshChart();
combine(ada.id,bo.id);
const saved=JSON.parse(win.localStorage.getItem(KEY)),oldName=saved.combine[0][0];
saved.hide=[oldName];saved.business=[oldName];win.localStorage.setItem(KEY,JSON.stringify(saved));
phase=1;frame.src=pages[1];return;}
const boMark=()=>[node(bo.id),...model.nodes.filter(n=>n.label==='Ada Fixture'||n.id===mail.id).map(n=>node(n.id))]
  .find(el=>el?.querySelector('title')?.textContent?.startsWith('Bo Fixture'));
if(phase===1){
checks.mailVisible=!!node(mail.id)&&!doc.getElementById('hidden-list').textContent.includes('Ada Fixture')&&
doc.getElementById('business-count').textContent===doc.getElementById('business-list-count').textContent;
click(mail.id);checks.notMerged=doc.getElementById('connection-platforms').textContent==='Gmail';
const boId=boMark().dataset.networkNode;
click(boId);checks.oldCombine=doc.getElementById('connection-platforms').textContent==='Messenger';
combine(mail.id,boId);
click(boMark().dataset.networkNode);checks.explicitCombine=doc.getElementById('connection-platforms').textContent.includes('Gmail');
checks.addressExport=win.heartbeatChartEdits().combine.some(row=>row.name==='unrelated@example.invalid'&&row.as==='Bo Fixture');
phase=2;frame.src=pages[2];return;
}
click(boMark().dataset.networkNode);checks.renamedReplay=doc.getElementById('connection-platforms').textContent.includes('Gmail')&&
doc.getElementById('connection-platforms').textContent.includes('Messenger');
finishBrowserCheck(checks);
};
frame.src=pages[0];document.body.append(frame);
`);
});

test('correspondence history orders exact instants, preserves inferred days and keeps missing dates/ages unknown', () => {
  const source = muse(['100001']);
  source.records[1].reportedLatestSentAt = '2026-11-26T14:00:00+02:00';
  source.records[0].reportedLatestSentAt = '2026-11-26T11:00:00.000Z';
  source.records[2].reportedLatestSentAt = null;
  const text = { period: { end: '2026-11-27T00:00:00Z', timeZone: 'UTC' },
    messages: [{ threadUiId: 'text', inferredLocalDate: '2026-11-25', requestedWindowMembership: 'inferred-inside' }] };
  const model = connectionModel({ observations: text, muse: [source], photos: null });
  const rows = correspondenceHistory(model.chats, model.timeZone, now);
  assert.deepEqual(rows.map(row => row.chat.id), ['c2', 'c1', 'c4', 'c3']);
  assert.match(rows[0].date, /Nov 26, 2026.*12:00:00.*UTC/);
  assert.match(rows[0].note, /^Group chat\./);
  assert.equal(rows[0].relative, 'today');
  assert.match(rows[1].note, /One-to-one correspondence/);
  assert.equal(rows[2].date, 'Nov 25, 2026 (inferred day only)');
  assert.equal(rows[2].relative, 'yesterday');
  assert.match(rows[2].note, /participants unlinked/);
  assert.equal(rows[3].date, 'Date unknown');
  assert.equal(rows[3].relative, 'Age unknown');
  const noZone = correspondenceHistory(model.chats);
  assert.match(noZone[0].date, /UTC/);
  assert.match(noZone[0].relative, /Age unknown/);
  const unknown = correspondenceHistory([{ ...model.chats[0], kind: 'unknown', asOf: null }], 'UTC', now)[0];
  assert.equal(unknown.relative, 'today');
  assert.match(unknown.note, /^Chat\./);
  const future = correspondenceHistory([{ ...model.chats[0], latest: '2026-11-27T01:00:00Z' }], 'UTC', now)[0];
  assert.equal(future.relative, 'tomorrow');
  const mixed = correspondenceHistory([
    { ...model.chats[0], latest: '2026-11-26T08:00:00Z' },
    { ...model.chats[3], latest: '2026-11-26' },
    { ...model.chats[1], latest: '2026-11-26T20:00:00Z' }
  ], 'UTC');
  assert.deepEqual(mixed.map(row => row.chat.id), ['c2', 'c1', 'c4']);
  assert.match(mixed[2].note, /Within-day ordering unknown/);
});

test('browser chooses the latest eligible group contact without guessing times', t => {
  const runChecks = runBrowserChecks(t); if (!runChecks) return;
  const folder = tempFolder(t, 'verified-contact-synthetic-'), file = path.join(folder, 'connections.html');
  const base = muse(['100001']), [direct, group] = base.records;
  const person = { id: '200001', name: 'Reader Fixture' };
  const dayOnlyPeer = { id: '200002', name: 'Neighbor Fixture' };
  const roomPeer = { id: '200003', name: 'Member Fixture' };
  const latePeer = { id: '200004', name: 'Recent Fixture' };
  const futurePeer = { id: '200005', name: 'Future Fixture' };
  const participants = [direct.participants[0], person];
  const source: GraphRecency = { ...base, records: [
    { ...direct, participants, reportedLatestSentAt: '2026-11-10T09:00:00Z' },
    { ...direct, reportedChatId: 'day-only-direct', participants: [participants[0], dayOnlyPeer],
      reportedLatestSentAt: '2026-11-25' },
    { ...direct, reportedChatId: 'older-direct', participants: [participants[0], roomPeer],
      reportedLatestSentAt: '2026-11-10T09:00:00Z' },
    { ...direct, reportedChatId: 'late-direct', participants: [participants[0], latePeer],
      reportedLatestSentAt: '2026-11-10T09:00:00Z' },
    { ...direct, reportedChatId: 'future-member-direct', participants: [participants[0], futurePeer],
      reportedLatestSentAt: '2026-11-10T09:00:00Z' }
  ] };
  const refreshed: GraphRecency = { ...base, retrievedAt: '2026-11-11T12:00:00Z', records: [
    { ...group, groupName: 'Fixture Book Circle', reportedLatestSentAt: '2026-11-25T12:00:00Z',
      latestSnapshotAt: '2026-11-12T12:00:00Z', participants: [...participants, dayOnlyPeer, roomPeer, latePeer, futurePeer],
      groupParticipation: { size: 6, members: [[1, '2026-11-10T12:00:00Z'], [4, '2026-11-18T12:00:00Z'],
        [5, '2026-11-26T13:00:00Z']] } }
  ] };
  const graph = connectionModel({ observations: null, buildAt: now, muse: [source, refreshed, {
    source: 'instagram', retrievedAt: now, records: [{ ...direct, chatType: 'direct',
      participants: [{ id: 'ig-fixture', name: person.name }], reportedLatestSentAt: '2026-11-04T12:00:00Z' },
    { chatType: 'one_to_one', reportedChatId: 'future-latest', participants: [{ id: 'ig-fallback', name: 'Fallback Fixture' }],
      reportedLatestSentAt: '2026-11-26T13:00:00Z',
      directEvents: [[Date.parse('2026-11-22T10:00:00Z'), 'incoming'],
        [Date.parse('2026-11-26T13:00:00Z'), 'incoming']] }]
  }], timeZone: 'UTC' });
  const peer = graph.nodes.find(node => node.label === person.name && node.platforms.includes('messenger'));
  assert.ok(peer?.platforms.includes('instagram'));
  assert.equal(peer.lastActivity, '2026-11-10');
  const room = graph.chats.find(chat => chat.label === 'Fixture Book Circle');
  assert.ok(room);
  graph.chats.push({ ...room, id: 'after-build', latest: '2026-11-26T13:00:00Z', asOf: '2026-11-26',
    members: [peer.id], groupActivity: undefined });
  peer.chats.push('after-build');
  const late = graph.nodes.find(node => node.label === latePeer.name);
  const future = graph.nodes.find(node => node.label === futurePeer.name);
  assert.ok(late && future);
  assert.equal(late.lastActivity, '2026-11-18');
  assert.equal(late.ring, 'fortnight');
  assert.equal(future.lastActivity, '2026-11-10');
  const snapshot = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\nSynthetic,\n'), 'synthetic', '2026-11-24T12:00:00Z');
  fs.writeFileSync(file, renderWorkspace({ snapshot, observations: null, suggestions: [], graph, buildAt: now }).connections);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:900px;border:0';
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow;
await win.heartbeatConnectionsReady;
const chart=JSON.parse(doc.getElementById('connections-data').textContent);
const peer=${JSON.stringify(peer.id)},group=chart.groups.find(n=>n.label==='Fixture Book Circle');
const neighbor=chart.nodes.find(n=>n.label==='Neighbor Fixture'),roomPeer=chart.nodes.find(n=>n.label==='Member Fixture');
const mark=id=>doc.querySelector('[data-network-node="'+id+'"]'),title=id=>mark(id).querySelector('title').textContent;
const select=(id=peer)=>mark(id).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const summary=()=>doc.getElementById('connection-summary').textContent;
const correct=()=>title(peer).includes('Contacted Nov 10')&&
  /^Last contacted Nov 10(?:, 2026)? in Fixture Book Circle$/.test(summary())&&
  [...doc.querySelectorAll('[data-network-band-label]')].some(el=>el.textContent==='14–29 days');
select();
const unfiltered=correct(),roomUnchanged=title(group.id).includes('Contacted Nov 25');
select(neighbor.id);
const dayOnlyTie=/^Last contacted Nov 25(?:, 2026)? on Messenger$/.test(summary());
select(roomPeer.id);
const updatedRoom=title(roomPeer.id).includes('Contacted Nov 25')&&
  /^Last contacted Nov 25(?:, 2026)? in Fixture Book Circle$/.test(summary());
const late=${JSON.stringify(late.id)},future=${JSON.stringify(future.id)};
select(late);
const pastSnapshot=title(late).includes('Contacted Nov 18')&&
  /^Last contacted Nov 18(?:, 2026)? in Fixture Book Circle$/.test(summary())&&
  [...doc.querySelectorAll('[data-network-band-label]')].some(el=>el.textContent==='7–13 days');
select(future);
const rejectsFutureMember=title(future).includes('Contacted Nov 10')&&
  /^Last contacted Nov 10(?:, 2026)? on Messenger$/.test(summary());
const fallback=chart.nodes.find(n=>n.label==='Fallback Fixture');
select(fallback.id);
const keptEarlierContact=title(fallback.id).includes('Contacted Nov 22')&&
  /^Last contacted Nov 22(?:, 2026)? on Instagram$/.test(summary());
doc.querySelector('[data-platform-filter][value="instagram"]').click();
select();
finishBrowserCheck({unfiltered,roomUnchanged,dayOnlyTie,updatedRoom,pastSnapshot,rejectsFutureMember,keptEarlierContact,
  messengerOnly:correct()&&!title(peer).includes('Instagram')});
};
frame.src=${JSON.stringify(pathToFileURL(file).href)};document.body.append(frame);`);
});

test('browser shows compact person details across combine, hide and business choices', async t => {
  if (!findBrowser()) return t.skip('No Chromium browser found.');
  const folder = tempFolder(t, 'correspondence-synthetic-');
  const source: MuseRecency = muse(['100001']);
  source.records[0].reportedLatestSentAt = '2026-11-25T13:00:00Z';
  source.records[1].reportedLatestSentAt = now;
  source.records[1].participants[1].name = 'Other Fixture';
  Object.assign(source.records[1], { groupName: 'Messenger <Fixture> Circle' });
  source.records.push({ ...source.records[0], reportedChatId: 'undated', reportedLatestSentAt: null });
  const detachedGroup: GraphRecency['records'][number] = {
    ...source.records[1], reportedChatId: 'detached-group', groupName: 'Fixture Reading Circle',
    participants: [source.records[0].participants[0], { name: 'Reader Fixture', id: 'reading-peer' }],
    unmatchedGroupParticipation: { participants: [{ name: 'casey@example.invalid', id: null }], snapshot: now,
      evidence: { size: 3, members: [[0, now]] } }
  };
  source.records.push(detachedGroup);
  const instagram = { source: 'instagram' as const, retrievedAt: '2026-11-27T14:00:00Z', gaps: ['Synthetic gap'],
    records: [{ chatType: 'direct' as const, reportedChatId: 'ig', reportedLatestSentAt: '2026-11-27T13:00:00Z',
      nativeEvidenceVerified: false as const, participants: [{ name: 'Íris Fixture', id: 'ig-fixture' }] },
    { chatType: 'direct' as const, reportedChatId: 'ig-exact', reportedLatestSentAt: now,
      nativeEvidenceVerified: false as const, participants: [{ name: 'native@example.invalid', id: 'ig-exact' }] },
    { chatType: 'group' as const, reportedChatId: 'ig-group', reportedLatestSentAt: now, groupName: 'Instagram Fixture Circle',
      nativeEvidenceVerified: false as const, participants: [{ name: 'native@example.invalid', id: 'ig-exact' },
        { name: 'Group Member Fixture', id: 'ig-group-member' }] },
    { chatType: 'direct' as const, reportedChatId: 'ig-undated', reportedLatestSentAt: null,
      nativeEvidenceVerified: false as const, participants: [{ name: 'Undated Fixture', id: 'ig-undated' }] }] };
  const dashboard = path.join(folder, 'dashboard.html');
  const unzoned = path.join(folder, 'unzoned.html');
  const snapshot = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value,Phone 1 - Value\nFixture,,\nCasey Fixture,casey@example.invalid,+12025550100\nNative Fixture,native@example.invalid,+12025550199\n'),
    'synthetic', now);
  const buildAt = '2026-11-27T14:00:00Z';
  const workspace = renderWorkspace({ snapshot, buildAt,
    observations: { period: resolvePeriod({ preset: '7d', timeZone: 'UTC', asOf: now }), messages: [], gaps: ['Synthetic group-only capture'],
      groupThreads: [{ threadUiId: 'text-group', groupName: 'Messages <Fixture> Circle', memberNames: ['Fixture'] }] },
    suggestions: [], muse: [source, instagram], photos: null, timeZone: 'UTC',
    gmailNames: { names: new Map(['left', 'right'].map(label => [label + '@example.invalid',
      new Map([['shared header', 'Shared Header']])])),
    inputDigest: 'synthetic', originalBytes: Buffer.from('synthetic') },
    gmail: { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now,
      completeness: 'partial', basis: 'Synthetic fixture' }, observations: [
      ...['casey', 'left', 'right'].map<GmailRow>(label => ({ timestamp: label === 'casey' ? '2026-11-25T13:00:00Z' : now,
        direction: 'sent', from: 'owner@example.invalid', to: [label + '@example.invalid'], cc: [] })),
      { timestamp: now, direction: 'sent', from: 'owner@example.invalid',
        to: ['shared-a@example.invalid', 'shared-b@example.invalid'], cc: [] }
    ] } });
  assert.match(workspace.activity, /<select class="ui-select" id="conversation-filter">[^]*Messages &lt;Fixture&gt; Circle/, 'the Activity page lists the observed group');
  fs.writeFileSync(dashboard, workspace.connections);
  const unzonedSource = { ...instagram, records: [{ ...instagram.records[0], reportedChatId: 'ig-unzoned',
    participants: [{ name: 'Unzoned Fixture', id: 'ig-unzoned' }] }] };
  fs.writeFileSync(unzoned, renderWorkspace({ snapshot, buildAt, observations: null, suggestions: [], muse: [unzonedSource] }).connections);
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, pathToFileURL(dashboard).href, 1280, 1000);
    const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
      returnByValue: true, awaitPromise: true, expression: `(async()=>{
const doc=document,win=window,checks={};
const older=doc.getElementById('older-filter');if(!older.checked)older.click();
const model=JSON.parse(doc.getElementById('connections-data').textContent);
const person=model.nodes.find(n=>n.kind==='direct'&&n.platforms.includes('messenger'));
const ig=model.nodes.find(n=>n.label==='Íris Fixture');
const node=id=>doc.querySelector('[data-network-node="'+id+'"]');
const click=id=>node(id).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const text=id=>doc.getElementById(id).textContent;
const fill=()=>new Promise(resolve=>win.requestAnimationFrame(()=>win.requestAnimationFrame(resolve)));
const visible=id=>doc.getElementById(id).checkVisibility();
const group=model.groups.find(g=>g.platforms.includes('messenger')&&g.groupChat==='c2');
click(group.id);
checks.groupName=text('connection-name')==='Messenger <Fixture> Circle'&&
node(group.id).querySelector('title').textContent.includes('Messenger <Fixture> Circle');
checks.groupList=text('connection-chats').includes('Messenger <Fixture> Circle')&&
!doc.querySelector('#connection-detail b');
const shared=model.nodes.find(n=>n.label==='Other Fixture');
doc.querySelector('#connection-members [data-member="'+shared.id+'"]').click();
checks.memberSummary=text('connection-summary').startsWith('Last contacted Nov 26')&&
text('connection-summary').endsWith(' in Messenger <Fixture> Circle')&&visible('connection-group-back');
doc.getElementById('connection-group-back').click();
checks.noBackOnGroup=!visible('connection-group-back');
const observed=model.groups.find(g=>g.platforms.includes('messages'));
click(observed.id);
checks.observed=text('connection-name')==='Messages <Fixture> Circle'&&
text('connection-platforms').includes('Google Messages')&&
!!node(observed.id)&&text('connection-member-count')==='At least 1 member · 1 member listed'&&
doc.querySelector('#connection-members [data-member]').textContent.trim()==='Fixture';
checks.observedList=!doc.getElementById('conversation-filter')&&doc.querySelector('.site-nav a[href="activity.html"]')!==null;
const undated=model.nodes.find(n=>n.label==='Undated Fixture');
click(undated.id);await fill();
checks.undated=text('connection-summary')==='Contact date unknown'&&
node(undated.id).querySelector('title').textContent.includes('Contact date unknown')&&
visible('connection-unknown')&&!visible('connection-group-back');
const casey=model.nodes.find(n=>n.label==='Casey Fixture'),finder=doc.getElementById('connection-search');
const emailed=model.nodes.find(n=>n.chats.some(id=>model.chats.some(chat=>chat.id===id&&chat.kind==='shared-email')));
click(emailed.id);
checks.groupEmail=emailed.lastActivity==='2026-11-26'&&text('connection-summary').startsWith('Last contacted Nov 26')&&
text('connection-summary').endsWith(' · group email');
const enter=(element,value)=>{element.value=value;element.dispatchEvent(new win.Event('input'));};
const pick=id=>{
const option=Array.from(finder.list.options).find(option=>option.dataset.nodeId===id);
finder.value=option.value;finder.dispatchEvent(new win.Event('change'));return option;};
const native=model.nodes.find(n=>n.platforms.includes('instagram')&&
[n.label,n.editLabel].some(label=>label?.toLowerCase().startsWith('native')));
const verified=model.chats.find(chat=>chat.label==='Fixture Reading Circle');
const badgeDate=()=>node(casey.id).querySelector('title').textContent;
const messenger=doc.querySelector('[data-platform-filter][value="messenger"]');
const innerRing=()=>node(casey.id).getAttribute('transform');
pick(casey.id);await fill();
const groupPlacement=innerRing();
checks.verifiedGroupDate=!casey.chats.includes(verified.id)&&!verified.members.includes(casey.id)&&
text('connection-summary').startsWith('Last contacted Nov 26')&&text('connection-summary').endsWith(' in Fixture Reading Circle')&&
badgeDate().includes('Contacted Nov 26');
messenger.click();pick(casey.id);await fill();
checks.verifiedGroupSource=innerRing()!==groupPlacement&&text('connection-summary').startsWith('Last contacted Nov 25')&&
text('connection-summary').endsWith(' on Gmail')&&badgeDate().includes('Contacted Nov 25');
messenger.click();
const exact=pick(native.id);await fill();
checks.exactNative=exact.label.includes('Instagram')&&
doc.querySelector('#connection-reach-actions a[href="tel:+12025550199"]')!==null&&
doc.querySelector('#connection-reach-actions button[aria-label="Mark reached out to Native Fixture"]')!==null&&
text('connection-chats').includes('Instagram Fixture Circle');
const search=doc.getElementById('connection-search');
enter(search,casey.label);
checks.filterApplied=!!node(casey.id)&&!node(person.id);
const followed=new Promise(resolve=>win.addEventListener('hashchange',resolve,{once:true}));
win.location.hash='connection='+encodeURIComponent(casey.id);
await followed;await fill();
checks.followLink=search.value===''&&!!node(person.id)&&text('connection-name')===casey.label;
enter(search,casey.label);pick(casey.id);await fill();
checks.pickRestoresMap=search.value===''&&!!node(person.id)&&text('connection-name')===casey.label;
const map=doc.querySelector('#connections-map .gn-map');
const hasFocusedLine=()=>map.querySelectorAll('line[data-network-focus-target="you"]').length===1&&
  !doc.querySelector('[data-network-edge]')&&text('connection-name')===casey.label;
[...doc.querySelectorAll('#connections-map .gn-controls button')].find(b=>b.textContent==='Fit map').click();
await fill();
checks.focusedLine=hasFocusedLine();
const markInView=()=>{
const box=map.getBoundingClientRect(),mark=node(casey.id).querySelector('.gn-node-shape').getBoundingClientRect();
return mark.left>=box.left&&mark.right<=box.right&&mark.top>=box.top&&mark.bottom<=box.bottom;};
for(let i=0;i<30&&markInView();i++)map.dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));
const pannedAway=!markInView();
const viewLink=doc.createElement('a');viewLink.href=win.location.hash;viewLink.dataset.reachOutConnection='';
doc.body.append(viewLink);viewLink.click();viewLink.remove();await fill();
checks.explicitReveal=pannedAway&&markInView()&&text('connection-name')===casey.label;
doc.getElementById('connection-clear').click();
checks.clear=doc.getElementById('connection-detail').hidden&&doc.activeElement===finder;
pick(casey.id);await fill();
const methods=[...doc.querySelectorAll('#connection-reach-actions a')];
checks.methods=methods.length===3&&methods.every(a=>a.querySelector('svg.ui-icon')&&a.title===a.getAttribute('aria-label')&&!a.textContent)&&
methods.map(a=>a.title.split(' ')[0]).sort().join('|')==='Call|Email|Text';
const markReached=doc.querySelector('#connection-reach-actions button[aria-label="Mark reached out to Casey Fixture"]');
checks.sharedInspector=markReached.getBoundingClientRect().width===doc.getElementById('connection-reach-actions').clientWidth&&
visible('connection-tags-heading')&&visible('connection-platforms-heading');
const actions=doc.getElementById('connection-reach-actions');
const action=label=>Array.from(actions.querySelectorAll('button')).find(button=>button.textContent===label&&!button.hidden);
const status=()=>text('connection-action-status'),undo=()=>doc.getElementById('reach-out-undo').click();
action('Exclude').click();
checks.excluded=!actions.querySelector('a')&&!!action('Restore')&&status().startsWith('Excluded');
undo();
checks.restoredMethods=actions.querySelectorAll('a').length===3&&!!action('Exclude');
actions.querySelector('details summary').click();action('1 week').click();
checks.snoozed=status().startsWith('Snoozed for 1 week');
undo();
actions.querySelector('button[aria-label="Mark reached out to Casey Fixture"]').click();
checks.marked=status().startsWith('Marked reached out');
undo();
enter(doc.getElementById('connection-same'),'casey@example');
checks.exactCurrentExcluded=!doc.querySelector('#connection-same-options [data-choice="'+casey.id+'"]');
click(person.id);
checks.newestContact=text('connection-summary').startsWith('Last contacted Nov 26')&&
text('connection-summary').endsWith(' in Messenger <Fixture> Circle')&&!visible('connection-group-back');
await fill();
checks.where=text('connection-chats').includes('Messenger <Fixture> Circle')&&!!doc.querySelector('#connection-chats use[href="#badge-messenger"]');
checks.unknown=visible('connection-unknown')&&text('connection-unknown-heading')==='Contact date unknown'&&
doc.querySelector('#connection-undated li .connection-chat-title').textContent==='Direct';
checks.order=[...doc.querySelectorAll('#connection-chats time')].map(n=>n.dateTime).join('|')==='2026-11-26|2026-11-25';
checks.clean=!doc.getElementById('connection-about').open&&
!/\\d:\\d|\\b(?:UTC|PST|GMT)\\b|before snapshot|one-to-one chat/i.test(doc.getElementById('connection-detail').innerText);
const same=doc.getElementById('connection-same'),tools=doc.getElementById('connection-person-tools');
tools.open=true;same.focus();
const type=value=>enter(same,value);
type('CASEY@EXAMPLE');
checks.emailSearch=doc.querySelector('#connection-same-options [data-choice="'+casey.id+'"] mark')?.textContent==='casey@example';
type('(202) 555-0100');
checks.phoneSearch=doc.querySelector('#connection-same-options [data-choice="'+casey.id+'"] mark')?.textContent.replace(/\\D/g,'')==='2025550100';
type(person.label);
checks.currentExcluded=!doc.querySelector('#connection-same-options [data-choice="'+person.id+'"]');
type('shared header');
const mailboxChoices=[...doc.querySelectorAll('#connection-same-options [role=option]')];
checks.distinctMailboxes=mailboxChoices.length===2&&['left','right'].every(label=>
mailboxChoices.some(row=>row.querySelector('small').textContent.includes(label+'@example.invalid')));
type('RIS instagram');
const key=value=>same.dispatchEvent(new win.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true}));
checks.combobox=same.getAttribute('role')==='combobox'&&doc.getElementById('connection-same-options').role==='listbox'&&
doc.querySelector('#connection-same-options mark').textContent==='ris';
key('ArrowDown');
checks.active=doc.getElementById(same.getAttribute('aria-activedescendant')).dataset.choice===ig.id;
key('Escape');
checks.escape=same.getAttribute('aria-expanded')==='false'&&doc.activeElement===same;
key('ArrowDown');key('Enter');
checks.appliesOnChoose=!doc.getElementById('connection-undo').hidden&&!doc.getElementById('connection-combine');
const live=()=>[...doc.querySelectorAll('[data-network-node]')].find(el=>el.querySelector('title')?.textContent?.startsWith('Íris Fixture'));
const selectLive=()=>live().dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
selectLive();await fill();
checks.combined=text('connection-summary').startsWith('Last contacted Nov 27')&&text('connection-summary').endsWith(' on Instagram')&&
doc.querySelectorAll('#connection-chats li').length===3;
checks.safeText=text('connection-name')==='Íris Fixture'&&!doc.querySelector('#connection-detail b');
tools.open=true;type(person.label);
checks.absorbedExcluded=!Array.from(doc.querySelectorAll('#connection-same-options [data-choice]')).some(option=>
[person.id,ig.id].includes(option.dataset.choice));
doc.getElementById('connection-hide').click();
checks.hidden=doc.getElementById('connection-detail').hidden;
doc.querySelector('#hidden-list button').click();
selectLive();await fill();
checks.restored=text('connection-summary').endsWith(' on Instagram')&&visible('connection-detail');
doc.getElementById('connection-business').click();
checks.businessHidden=doc.getElementById('connection-detail').hidden;
const biz=doc.getElementById('business-filter');biz.checked=true;biz.dispatchEvent(new win.Event('change'));
selectLive();await fill();
checks.businessRestored=text('connection-summary').startsWith('Last contacted Nov 27')&&visible('connection-detail');
doc.getElementById('connection-separate').click();
checks.separated=!!node(person.id)&&!!node(ig.id)&&win.heartbeatChartEdits().combine.length===0;
return checks;
})()`
    }, sessionId);
    assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
    const failed = Object.entries(result.value).filter(([, passed]) => passed !== true).map(([name]) => name);
    assert.deepEqual(failed, [], JSON.stringify(result.value));
    const phone = await openPage(browser, pathToFileURL(dashboard).href, 390, 844);
    const { result: targets, exceptionDetails: targetError } = await browser.send('Runtime.evaluate', {
      returnByValue: true, awaitPromise: true, expression: `(async()=>{
const doc=document,model=JSON.parse(doc.getElementById('connections-data').textContent);
const size=selector=>{const {width,height}=doc.querySelector(selector).getBoundingClientRect();return Math.min(width,height);};
const targets=['#connection-empty','#hidden-people','.about-data'].map(selector=>size(selector+' > summary'));
const person=model.nodes.find(n=>n.label==='Casey Fixture');
doc.querySelector('[data-network-node="'+person.id+'"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));
await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
return [...targets,size('#connection-about > summary')];
})()`
    }, phone.sessionId);
    assert.equal(targetError, undefined, JSON.stringify(targetError));
    assert.ok((targets.value as number[]).every(height => height >= 44), JSON.stringify(targets.value));
    await browser.send('Target.closeTarget', { targetId: phone.targetId });
    for (const width of [797, 320]) {
      await browser.send('Emulation.setDeviceMetricsOverride', {
        width, height: 1000, deviceScaleFactor: 1, mobile: false
      }, sessionId);
      const { result: layout, exceptionDetails: layoutError } = await browser.send('Runtime.evaluate', {
        returnByValue: true, expression: `(()=>{
const doc=document,model=JSON.parse(doc.getElementById('connections-data').textContent);
const person=model.nodes.find(n=>n.label==='Casey Fixture');
doc.querySelector('[data-network-node="'+person.id+'"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));
doc.getElementById('connection-person-tools').open=true;
doc.getElementById('connection-same').click();
const panel=doc.getElementById('connection-detail');
return {page:doc.documentElement.scrollWidth,panel:panel.scrollWidth,content:panel.clientWidth,
name:doc.getElementById('connection-name').textContent};
})()` }, sessionId);
      assert.equal(layoutError, undefined, JSON.stringify(layoutError));
      const { name, page, panel, content } = layout.value as { name: string; page: number; panel: number; content: number };
      assert.equal(name, 'Casey Fixture');
      assert.ok(page <= width && panel <= content, JSON.stringify(layout.value));
    }
    const unzonedPage = await openPage(browser, pathToFileURL(unzoned).href, 1280, 1000);
    const { result: fallback, exceptionDetails: fallbackError } = await browser.send('Runtime.evaluate', {
      returnByValue: true, awaitPromise: true, expression: `(async()=>{
const doc=document,model=JSON.parse(doc.getElementById('connections-data').textContent);
const older=doc.getElementById('older-filter');if(!older.checked)older.click();
const person=model.nodes.find(n=>n.label==='Unzoned Fixture');
const node=doc.querySelector('[data-network-node="'+person.id+'"]');
if(!node)return {person:person.label,ring:person.ring,count:doc.getElementById('connection-count').textContent,
error:doc.getElementById('connections-error').textContent,older:older.checked};
node.dispatchEvent(new MouseEvent('click',{bubbles:true}));
await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
return model.timeZone===null&&node.querySelector('title').textContent.includes('Contacted Nov 27')&&
/^Last contacted Nov 27(?:, 2026)? on Instagram$/.test(doc.getElementById('connection-summary').textContent)&&
doc.querySelector('#connection-chats time')?.dateTime==='2026-11-27'&&
!doc.getElementById('connection-about').open&&!doc.getElementById('connection-detail').innerText.includes('UTC');
})()` }, unzonedPage.sessionId);
    assert.equal(fallbackError, undefined, JSON.stringify(fallbackError));
    assert.equal(fallback.value, true, 'the map and details agree on the known UTC day without an owner time zone');
  });
});

test('group discs paint source-grounded SVG initials independently of their full labels', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'group-initials-synthetic-');
  const dashboard = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  const source = muse(['100001']);
  const [, group, single] = source.records;
  const records: MuseRecency['records'] = [...source.records,
    { ...group, reportedChatId: 'titled', groupName: 'Messenger Fixture Circle' },
    { ...group, reportedChatId: 'unknown-roster', participants: [] },
    { ...single, reportedChatId: 'one-word-roster', participants: [{ name: 'Solo', id: null }] }];
  fs.writeFileSync(dashboard, renderDashboard({ snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [{ ...source, records }], photos: null, timeZone: 'UTC' }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:1000px';
frame.onload=()=>{
const doc=frame.contentDocument;
doc.getElementById('older-filter').click();
const marks=[...doc.querySelectorAll('#connections-map svg [data-network-node]')];
const accessibleLabels=new Set([...doc.querySelectorAll('#connection-options option')].map(el=>el.label));
const hasInitials=(label,expected)=>{
  const mark=marks.find(el=>el.querySelector('title')?.textContent?.startsWith(label+' — group chat'));
  const text=mark?.querySelector('text.gn-portrait-initials');
  return text?.textContent===expected&&text.getBoundingClientRect().width>0&&
    [...accessibleLabels].some(value=>value.startsWith(label+' — ')&&value.includes('group chat'));
};
finishBrowserCheck({
  titled:hasInitials('Messenger Fixture Circle','MF'),
  unnamed:hasInitials('<b>Ada</b> Fixture, Name Only and 1 other','B+N'),
  singleMember:hasInitials('Name Only','N'),
  unknown:hasInitials('Members unknown','?'),
  oneWordWithDateBand:hasInitials('Solo','S'),
  noGenericGroupInitials:!marks.some(el=>el.querySelector('text.gn-portrait-initials')?.textContent==='GC')
});
};
frame.src=${JSON.stringify(pathToFileURL(dashboard).href)};document.body.append(frame);
`);
});

test('offline group portraits prefer an archived photo or split non-owner photo and initials tiles', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'group-portraits-synthetic-'), dashboard = path.join(folder, 'dashboard.html');
  const photosDir = path.join(folder, 'photos');
  fs.mkdirSync(photosDir);
  const asset = (rgb: readonly [number, number, number]) => {
    const bytes = syntheticPortrait(rgb), digest = hash(bytes), file = `native-photo-${digest}.png`;
    fs.writeFileSync(path.join(photosDir, file), bytes);
    return { key: digest, bytes, file, digest };
  };
  const peerPhoto = asset([30, 100, 220]), groupPhoto = asset([90, 190, 40]), ownerPhoto = asset([220, 100, 30]);
  const owner = { name: 'Owner Fixture', id: '11' }, peer = { name: 'Photo Friend', id: '12' };
  const name = (label: string, id: string) => ({ name: label, id });
  const records = [
    { reportedChatId: 'split-a', groupName: 'First Circle', participants: [owner, peer, name('Missed Avatar', '13')] },
    { reportedChatId: 'split-b', groupName: 'Second Circle', participants: [owner, peer, name('Another Friend', '14')] },
    { reportedChatId: 'household', groupName: 'Household Fixture', participants: [owner, peer, name('Outside One', '15'),
      name('Outside Two', '16'), name('Outside Three', '17'), name('Outside Four', '18')] }
  ].map(row => ({ ...row, chatType: 'group', reportedLatestSentAt: now }));
  const phone = '+12025550100', otherOwnerPhone = '+12025550142', ownerEmail = 'owner@example.invalid';
  const household = { householdId: 'home' };
  const graph = connectionModel({ observations: { messages: [], threads: [
    { threadUiId: 'owner-phone', kind: 'direct', participants: [{ phones: [phone], isSelf: true }] },
    { threadUiId: 'owner-phone-2', kind: 'direct', participants: [{ phones: [otherOwnerPhone], isSelf: true }] }
  ] }, photos: null, photoLinks: null, selfLinks: Object.assign(new Map<string, string>(), { ownerAddresses: [ownerEmail] }), timeZone: 'UTC',
    contacts: [{ displayName: owner.name, sourceKey: 'owner', addresses: [{ type: 'phone', value: phone }], sheet: household },
      { displayName: peer.name, sourceKey: 'peer', addresses: [], sheet: household }],
    peopleLinks: { people: [{ displayName: peer.name, members: [
      { source: 'google-contacts', sourceKey: 'peer' }, { source: 'groupme', userId: peer.id }
    ] }] },
    muse: [{ source: 'groupme', selfIds: ['11'], retrievedAt: now, records: [...records,
      { chatType: 'one_to_one', reportedChatId: '11_12', participants: [owner, peer],
        reportedLatestSentAt: now }],
      avatarPhotos: new Map([['11', ownerPhoto], ['12', peerPhoto]]) },
    { source: 'instagram', retrievedAt: now, selfOmitted: true, records: [
      { chatType: 'group', reportedChatId: 'archived', groupName: 'Archived Circle', participants: [{ name: 'Other Member', id: null }],
        reportedLatestSentAt: now, groupPhoto },
      ...['empty-a', 'empty-b'].map((reportedChatId): MuseRecency['records'][number] => ({
        chatType: 'group', reportedChatId, groupName: 'Empty Circle', participants: [], reportedLatestSentAt: now,
        nativeEvidenceVerified: false
      }))
    ] },
    { source: 'messenger', retrievedAt: now, records: [
      { chatType: 'group', reportedChatId: 'owner-addresses', groupName: 'Owner Address Circle', reportedLatestSentAt: now,
        participants: [name(ownerEmail, '100001'), name('First Friend', '100002'), name('Second Friend', '100003'),
          name('+1 (202) 555-0142', '100004')] }
    ] }] });
  assert.equal(graph.nodes.find(node => node.label === peer.name).ownerHousehold, true);
  assert.equal(graph.nodes.some(node => node.label === owner.name), false);
  assert.equal(graph.linkedPhotos.some(photo => photo.file === ownerPhoto.file), false);
  const html = renderDashboard({ graph, localPhotos: true, snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'),
    'synthetic', now), observations: null, suggestions: [] });
  const bytes = Buffer.byteLength(html);
  assert.ok(bytes < 512 * 1024, `Portrait preview is ${bytes} bytes`);
  assert.ok([peerPhoto, groupPhoto, ownerPhoto].every(photo => !html.includes(photo.bytes.toString('base64'))));
  assert.ok(!html.includes(ownerPhoto.file));
  fs.writeFileSync(dashboard, html);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:900px';
frame.onload=async()=>{
  const doc=frame.contentDocument;
  const older=doc.getElementById('older-filter');
  if(!older.checked)older.click();
  const model=JSON.parse(doc.getElementById('connections-data').textContent);
  const mark=id=>[...doc.querySelectorAll('[data-network-node]')].find(mark=>mark.dataset.networkNode===id);
  const find=label=>mark([...model.groups,...model.nodes].find(node=>node.label===label)?.id);
  const tiles=label=>[...find(label).querySelectorAll('[data-portrait-tile]')];
  const src=el=>el?.getAttribute('href');
  const first=tiles('First Circle'),second=tiles('Second Circle'),outside=tiles('Household Fixture');
  const peerImage=first.map(tile=>tile.querySelector('image')).find(Boolean);
  const person=find(${JSON.stringify(peer.name)}).querySelector('image[data-local-portrait]');
  const archive=find('Archived Circle').querySelector('[data-archived-group-photo]');
  const empty=model.groups.filter(node=>node.label==='Empty Circle').map(node=>mark(node.id).querySelector('[data-group-portrait]'));
  const decoded=await Promise.all([person,peerImage,archive].map(el=>{
    const img=doc.createElement('img');img.src=src(el);return img.decode().then(()=>img.naturalWidth>0,()=>false);
  }));
  finishBrowserCheck({
    loaded:decoded.every(Boolean),
    split:first.length===2&&second.length===2&&src(peerImage)===${JSON.stringify(`photos/${peerPhoto.file}`)}&&src(person)===src(peerImage),
    distinct:first.some(tile=>tile.textContent==='MA'&&!tile.querySelector('image'))&&second.some(tile=>tile.textContent==='AF'),
    outside:outside.length===4&&outside.every(tile=>!tile.querySelector('image')&&tile.textContent.startsWith('O')),
    ownerAddress:tiles('Owner Address Circle').map(tile=>tile.textContent).sort().join(',')==='FF,SF',
    emptyDistinct:empty.length===2&&empty.every(portrait=>portrait&&!portrait.querySelector('[data-portrait-tile]'))&&
      empty[0].textContent!==empty[1].textContent,
    archived:src(archive)===${JSON.stringify(`photos/${groupPhoto.file}`)}&&tiles('Archived Circle').every(tile=>!tile.getBoundingClientRect().width)
  });
};
frame.src=${JSON.stringify(pathToFileURL(dashboard).href)};document.body.append(frame);
`);
});

test('group details reveal every eligible non-owner member without promoting shared activity', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'group-members-synthetic-');
  const owner = { name: 'Owner Fixture', id: '100001' };
  const direct = { name: 'Direct Fixture', id: '100002' };
  const shared = { name: 'Shared Fixture', id: '100003' };
  const home = { name: 'Home Fixture', id: '100004' };
  const source: MuseRecency = { source: 'messenger', retrievedAt: now, selfIds: [owner.id], gaps: ['Synthetic fixture'], records: [
    { chatType: 'one_to_one', reportedChatId: 'direct', nativeEvidenceVerified: false, reportedLatestSentAt: now, participants: [owner, direct] },
    { chatType: 'group', reportedChatId: 'opened', nativeEvidenceVerified: false, groupName: 'Opened Circle',
      reportedLatestSentAt: '2026-11-24T12:00:00Z', participants: [owner, direct, shared, home] },
    { chatType: 'group', reportedChatId: 'home', nativeEvidenceVerified: false, groupName: 'Other Home',
      reportedLatestSentAt: now, participants: [owner, shared] },
    { chatType: 'group', reportedChatId: 'direct-only', nativeEvidenceVerified: false, groupName: 'Direct Circle',
      reportedLatestSentAt: now, participants: [owner, direct] }
  ] };
  const model = connectionModel({ observations: null, muse: [source], photos: null, timeZone: 'UTC' });
  const dashboard = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(dashboard, renderDashboard({ snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [source], photos: null, timeZone: 'UTC' }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:1000px';
frame.onload=()=>{const checks={};
const doc=frame.contentDocument,win=frame.contentWindow,model=JSON.parse(doc.getElementById('connections-data').textContent);
doc.getElementById('older-filter').click();
const node=id=>doc.querySelector('[data-network-node="'+id+'"]');
const group=model.groups.find(n=>n.label==='Opened Circle'),other=model.groups.find(n=>n.label==='Other Home');
const direct=model.nodes.find(n=>n.label==='Direct Fixture'),shared=model.nodes.find(n=>n.label==='Shared Fixture');
const expected=model.chats.find(c=>c.id===group.groupChat).members.slice().sort();
const revealed=()=>[...doc.querySelectorAll('#connection-members [data-member]')].map(el=>el.dataset.member).sort();
const member=id=>doc.querySelector('#connection-members [data-member="'+id+'"]');
const click=el=>el.dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
checks.ownerExcluded=model.nodes.every(n=>n.label!=='Owner Fixture')&&expected.length===3;
click(node(group.id));
checks.click=JSON.stringify(revealed())===JSON.stringify(expected);
checks.groupDetails=!doc.getElementById('connection-member-section').hidden&&
doc.querySelector('#connection-member-section h3').textContent==='Members'&&
doc.querySelector('#connection-about summary').textContent==='Group details';
checks.detail=[...doc.querySelectorAll('#connection-members button')].map(b=>b.textContent).sort().join('|')===
expected.map(id=>model.nodes.find(n=>n.id===id).label).sort().join('|');
checks.count=doc.getElementById('connection-member-count').textContent==='3 members';
const original=node(direct.id).getAttribute('transform');
member(direct.id).click();
checks.directInspection=node(group.id).classList.contains('gn-selected')&&
doc.getElementById('connection-name').textContent===direct.label;
checks.directPlacement=node(direct.id).getAttribute('transform')===original;
doc.getElementById('connection-group-back').click();
checks.backFocus=doc.activeElement===member(direct.id);
member(shared.id).click();
checks.sharedInspection=doc.getElementById('connection-name').textContent===shared.label&&
doc.getElementById('connection-summary').textContent.startsWith('Last contacted Nov 26')&&
doc.getElementById('connection-summary').textContent.endsWith(' in Other Home')&&!!node(other.id);
checks.noTopLevelDuplicates=model.nodes.filter(n=>n.kind==='group').every(n=>!node(n.id))&&
doc.querySelectorAll('[data-network-node]').length===2+model.groups.length;
const directGroup=model.groups.find(n=>n.label==='Direct Circle');
click(node(directGroup.id));
checks.directOnlyGroup=JSON.stringify(revealed())===JSON.stringify([direct.id])&&
doc.getElementById('connection-member-count').textContent==='1 member';
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(dashboard).href)};document.body.append(frame);
`);
  assert.equal(model.nodes.length, 3);
});

test('profile keys use exact native Facebook references and never derive identity from names', () => {
  assert.equal(profileKey('https://www.facebook.com/Ada.Fixture/'), 'user:ada.fixture');
  assert.equal(profileKey('https://www.facebook.com/profile.php?id=1234567'), 'id:1234567');
  assert.equal(profileKey('https://www.facebook.com/people/Ada-Fixture/1234567/'), 'id:1234567');
  assert.equal(profileKey('1234567'), 'id:1234567');
  for (const value of ['Ada Fixture', 'ada.fixture', 'https://www.facebook.com/friends', 'https://evil.example/ada.fixture', 'http://www.facebook.com/ada.fixture']) {
    assert.equal(profileKey(value), null, value);
  }
});

test('workspace pages embed the approved responsive brand and favicon without companion assets', () => {
  const pages = renderWorkspace({ snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [] });
  const embedded = (name: string) =>
    fs.readFileSync(path.join(REPO_ROOT, 'docs', 'assets', `heartbeat-${name}-embedded.webp`)).toString('base64');
  const icon = embedded('icon'), wordmark = embedded('wordmark');
  for (const [page, html] of Object.entries(pages)) {
    const brand = html.match(/<a class="ui-link app-brand" href="dashboard.html"><picture>[^]*?<\/picture><\/a>/)?.[0];
    assert.ok(brand, page);
    assert.equal(brand.match(/<source media="\(max-width: 899px\)" srcset="data:image\/webp;base64,([^"]+)"/)?.[1], icon, page);
    assert.equal(brand.match(/<img src="data:image\/webp;base64,([^"]+)"[^>]* alt="Heartbeat home">/)?.[1], wordmark, page);
    assert.equal(html.match(/<link rel="icon" type="image\/webp" href="data:image\/webp;base64,([^"]+)">/)?.[1], icon, page);
    assert.match(html, /img-src 'self' data:; connect-src 'none'/);
  }
  assert.match(pages.connections, /href="connections.html" aria-current="page"/);
});

test('concentric graph keeps group membership spoke-free, excludes self IDs and attaches faces only by exact profile ID', () => {
  const model = connectionModel({ observations: null, muse: [muse(['https://www.facebook.com/profile.php?id=100001'])],
    photos, timeZone: 'America/Los_Angeles', buildAt: now });
  assert.equal(model.selfIdentified, true);
  assert.ok(!model.nodes.some(node => node.label === 'Owner Fixture'));
  const ada = model.nodes.filter(node => node.label.includes('Ada'));
  assert.equal(ada.length, 2, 'same display name with different IDs never merges');
  const direct = ada.find(node => node.kind === 'direct');
  assert.equal(direct.photo, photoName);
  assert.equal(direct.chats.length, 2, 'exact profile ID joins the person across chats');
  assert.equal(ada.find(node => node.kind === 'group').photo, null, 'same name with another profile never gets the photo');
  const nameOnly = model.nodes.filter(node => node.label === 'Name Only');
  assert.equal(nameOnly.length, 1);
  assert.equal(nameOnly[0].chats.length, 2, 'an ID-less full name without conflicts joins across chats');
  assert.equal(model.linkedPhotos.length, 1);
  assert.deepEqual(direct.reportedOn, ['messenger'], 'the page refuses combining two reported profiles on one platform');
  assert.equal(model.nodes.find(node => node.label === 'Name Only').reportedOn, undefined);
  assert.equal(model.asOf, '2026-11-26');
  assert.deepEqual([direct.ring, direct.lastActivity], ['today', '2026-11-26'], 'ring is the latest shared-chat day');
  assert.equal(ada.find(node => node.kind === 'group').ring, 'unknown', 'no returned date stays unknown, not old');
  const older = model.nodes.find(node => node.label === 'Name Only' && node.lastActivity !== null);
  assert.equal(older.ring, 'fortnight');
  assert.equal(older.lastNote, '2026-11-16 · contacted in Name Only');
  const unidentified = connectionModel({ observations: null, muse: [muse()], photos });
  assert.equal(unidentified.selfIdentified, false);
  assert.equal(unidentified.nodes.filter(node => node.label === 'Owner Fixture').length, 1);
  for (const selfIds of [['owner.handle'], ['https://www.facebook.com/profile.php?id=999999']]) {
    const unresolved = connectionModel({ observations: null, muse: [muse(selfIds)], photos });
    assert.equal(unresolved.selfIdentified, false, 'self IDs that resolve to no drawn participant never claim identification');
    assert.equal(unresolved.nodes.filter(node => node.label === 'Owner Fixture').length, 1);
  }

  const html = renderDashboard({ snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now),
    observations: null, suggestions: [], muse: [muse(['100001'])], photos });
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(policy, /style-src 'sha256-[^']+'; img-src 'self' data:; connect-src 'none'/);
  assert.ok(policy.includes(scriptHash(html.match(/<style>([^]*?)<\/style>/)[1])));
  const hashes = [...html.matchAll(/<script(?: id="graphiti-renderer")?>([^]*?)<\/script>/g)].map(([, script]) => scriptHash(script));
  assert.equal(hashes.length, 9, 'Graphiti, its adapter, contact info, portrait corrections, chart preferences, reach-out, decision transfer, freshness and the sidebar are pinned');
  assert.deepEqual(policy.match(/; script-src ([^;]+);/)[1].split(' ').sort(), hashes.sort());
  assert.deepEqual(connectionData(model).photos, [[photoName, `data:image/png;base64,${png.toString('base64')}`]]);
  assert.ok(!html.includes('<b>Ada</b>'));
});

test('group-only people are inspected through one bubble per chat without lines from You and with independent recency', () => {
  const model = connectionModel({ observations: null, muse: [muse(['100001'])], photos: null, timeZone: 'UTC', buildAt: now });
  const mapped = network(model);
  const drawn = mapped.nodes.filter(node => node.role !== 'center').map(node => node.id);
  const direct = model.nodes.find(node => node.kind === 'direct');
  assert.deepEqual(drawn.sort(), [direct.id, ...model.groups.map(node => node.id)].sort());
  assert.equal(model.groups.length, 2, 'one group node, not one node per group-only participant');
  assert.deepEqual(model.groups.map(node => [node.ring, node.lastActivity]), [['unknown', null], ['fortnight', '2026-11-16']]);
  for (const group of model.groups) {
    const { role, kind, bandId } = mapped.nodes.find(node => node.id === group.id);
    assert.deepEqual({ role, kind, bandId }, { role: 'thread', kind: 'conversation', bandId: group.ring },
      'a chat keeps its thread role and uses its own recency band');
  }
  assert.deepEqual(mapped.bands.map(band => band.id), ['today', 'fortnight', 'unknown'], 'bands holding only groups are kept');
  for (const group of model.groups) {
    assert.ok(!mapped.edges.some(edge => edge.target === group.id), 'chats never get a line from You');
    assert.match(group.lastNote, /^(?:2026-11-16 · Latest message in this group\.|Group activity date unknown\.)$/);
    assert.doesNotMatch(group.identityNote, /not evidence|not necessarily|not one-to-one/);
  }
  assert.equal(model.chats[1].members.includes(direct.id), true, 'people with direct chats remain listed group members too');
  const unknown = connectionModel({ observations: null, muse: [muse(['100001'])], photos: null });
  assert.ok(unknown.groups.every(group => group.ring === 'unknown'), 'a group timestamp without a time zone is still unknown');
  const directOnly = connectionModel({ observations: null,
    muse: [{ ...muse(['100001']), records: [muse(['100001']).records[0]] }], photos: null, timeZone: 'UTC' });
  assert.deepEqual(directOnly.groups, []);
});

test('named and unnamed groups share display labels without changing chat or person identity', () => {
  const source = muse(['100001']);
  const original = connectionModel({ observations: null, muse: [source], photos: null, timeZone: 'UTC' });
  const named = { ...source, records: source.records.map(row => row.chatType === 'group' ?
    { ...row, groupName: 'Messenger <Fixture> Circle' } : row) };
  const model = connectionModel({ observations: null, muse: [named], photos: null, timeZone: 'UTC' });
  // The last-contact note names the group, so only identity fields are compared.
  const people = (nodes: GraphNode[]) => nodes.map(({ businessTag, lastNote, ...node }) => node);
  assert.deepEqual(people(model.nodes), people(original.nodes), 'group labels never merge or rename people');
  assert.deepEqual(model.chats.map(c => [c.id, c.members]), original.chats.map(c => [c.id, c.members]));
  assert.equal(model.groups.length, 2, 'the same group name never merges separate chats');
  assert.ok(model.groups.every(g => g.label === 'Messenger <Fixture> Circle'));
  assert.ok(network(model).nodes.filter(node => node.role === 'thread')
    .every(node => node.mapLabel === 'Messenger <Fixture> Circle'));
  assert.equal(original.chats[1].label, '<b>Ada</b> Fixture, Name Only and 1 other');
  const uncaptioned = network(original).nodes.filter(node => node.role === 'thread');
  assert.ok(uncaptioned.every(node => node.mapLabel === undefined));
  assert.ok(uncaptioned.flatMap(node => node.group.members).every(member => member.label !== 'Owner Fixture'));
  const selfLinks = new Map([[participantApprovalKey('messenger', 'group-2', 'Name Only', 0), 'Name Only']]);
  const withoutSelfSlot = connectionModel({ observations: null, muse: [source], photos: null, timeZone: 'UTC', selfLinks });
  assert.equal(withoutSelfSlot.chats[2].label, 'Members unknown');
  assert.equal(original.chats[2].label, 'Name Only');
  const unnamed = { ...source, records: source.records.map(row => ({ ...row, ...(row.chatType === 'group' ? { groupName: null } : {}) })) };
  assert.deepEqual(connectionModel({ observations: null, muse: [unnamed], photos: null, timeZone: 'UTC' }).chats, original.chats);
  const missing = { ...source, records: [{ ...source.records[2], participants: [{ name: null, id: '100002' }] }] };
  assert.equal(connectionModel({ observations: null, muse: [missing], photos: null, timeZone: 'UTC' }).chats[0].label, 'Member name unknown');
  const noMembers = connectionModel({ observations: null,
    muse: [{ ...named, records: [{ ...named.records[1], participants: [] }] }], photos: null, timeZone: 'UTC' });
  assert.equal(noMembers.groups[0].label, 'Messenger <Fixture> Circle');
  const unknown = network(noMembers).nodes.find(node => node.role === 'thread');
  assert.equal(unknown?.mapLabel, 'Messenger <Fixture> Circle');
  assert.deepEqual(unknown?.group, { countText: 'Member count unknown · Members not linked yet', countPill: { text: '?',
    accessibleLabel: 'Group chat, member count unknown' }, members: [], relatedNodeIds: [] });
  assert.deepEqual(model.groups.map(g => g.initials), ['MF', 'MF'], 'titled groups take their title initials');
  assert.deepEqual(original.groups.map(g => g.initials), ['B+N', 'N'],
    'untitled groups use member initials, excluding the owner, instead of a shared GC');
  assert.ok(![...original.groups, ...model.groups].some(g => g.initials === 'GC'));
  assert.deepEqual(network(original).nodes.filter(node => node.role === 'thread').map(node => node.initials), ['B+N', 'N'],
    'group discs receive the model initials, not a fallback derived from date-band labels');
  const long = connectionModel({ observations: null, muse: [{ ...named, records: [{ ...named.records[1],
    groupName: 'A Very Long Synthetic Group Title For Zoom' }] }], photos: null, timeZone: 'UTC' });
  assert.equal(network(long).nodes.find(node => node.role === 'thread')?.mapLabel, long.groups[0].label);
  assert.equal(long.groups[0].label, 'A Very Long Synthetic Group Title For Zoom', 'the full title stays in the inspector');
});

test('group plus unknown chat does not claim that a person has only group chats', () => {
  const source = { ...muse(['100001']), records: muse(['100001']).records.map((row, i) => i ? row : { ...row, chatType: 'unknown' }) };
  const model = connectionModel({ observations: null, muse: [source], photos: null, timeZone: 'UTC' });
  const person = model.nodes.find(node => node.chats.length === 2);
  const mapped = network(model);
  assert.equal(mapped.nodes.find(node => node.id === person.id)?.role, 'peer');
  assert.ok(!mapped.edges.some(edge => edge.target === person.id), 'unknown chat type is not direct interaction evidence');
});

test('every platform chip has a bounded icon and an accessible source name', () => {
  const platforms = ['messenger', 'instagram', 'messages', 'gmail'] as const;
  const labels = ['Messenger', 'Instagram', 'Google Messages', 'Gmail'];
  const model = connectionModel({ observations: null, muse: [muse(['100001'])], photos: null, timeZone: 'UTC' });
  model.nodes = platforms.map((platform, index) => ({ ...model.nodes[0], id: `synthetic-${platform}`,
    platforms: [platform], platformLabels: [labels[index]] }));
  model.groups = [];
  const html = connectionsPanel(model);
  const chips = [...html.matchAll(/<label class="graph-platform"[^>]*>(<input[^>]*data-platform-filter[^>]*>)(.*?)<\/label>/g)];
  assert.equal(chips.length, platforms.length);
  platforms.forEach((platform, index) => {
    const icon = `<svg[^>]*\\bwidth="\\d+"[^>]*\\bheight="\\d+"[^>]*aria-hidden="true"><use href="#badge-${platform}"/></svg>`;
    assert.ok(chips[index][1].includes(`value="${platform}" aria-label="${labels[index]}" checked`));
    assert.match(chips[index][2], new RegExp(`^<span class="ui-chip ui-chip-plain">${icon}<span>0</span></span>$`));
    assert.equal(html.split(`id="badge-${platform}"`).length - 1, 1, 'one shared source definition per badge');
  });
  assert.equal(connectionsPanel({ ...model, nodes: [] }), '');
});

test('owner-confirmed photo links attach faces only where confirmed', t => {
  const folder = tempFolder(t, 'photo-links-synthetic-');
  const file = path.join(folder, 'links.json');
  const link = { source: 'messenger', reportedChatId: 'group-2', participantIndex: 0, participantName: 'Name Only',
    profileReference: 'https://www.facebook.com/ada.fixture' };
  const write = (links: unknown[], extra: Record<string, unknown> = {}) => fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1,
    dataClass: 'synthetic', kind: 'owner-confirmed-photo-links', photosInputDigest: 'x', confirmedAt: now, links, ...extra }));
  write([link]);
  const model = connectionModel({ observations: null, muse: [muse()], photos, timeZone: 'UTC',
    photoLinks: readPhotoLinks(file, 'synthetic', photos), buildAt: now });
  const confirmed = model.nodes.filter(node => node.photo === photoName);
  assert.equal(confirmed.length, 1, 'the confirmed participant joins the exact-ID person rather than duplicating them');
  assert.equal(confirmed[0].chats.length, 3);
  assert.equal(confirmed[0].ring, 'today', 'the joined person keeps their latest shared activity');
  assert.equal(model.nodes.filter(node => node.label === 'Name Only' && node.photo === null).length, 1, 'unconfirmed same name stays separate');
  write([{ ...link, participantName: 'Someone Else' }]);
  assert.equal(connectionModel({ observations: null, muse: [muse()], photos, timeZone: 'UTC',
    photoLinks: readPhotoLinks(file, 'synthetic', photos) }).participantApprovals.photoUnused, 1);
  write([{ ...link, participantIndex: 9 }]);
  assert.equal(connectionModel({ observations: null, muse: [muse()], photos, timeZone: 'UTC',
    photoLinks: readPhotoLinks(file, 'synthetic', photos) }).participantApprovals.photoUsed, 1);
  write([{ ...link, profileReference: 'https://www.facebook.com/unsaved' }]);
  assert.throws(() => readPhotoLinks(file, 'synthetic', photos), /saved photo/);
  write([link], { photosInputDigest: 'y' });
  assert.throws(() => readPhotoLinks(file, 'synthetic', photos), /different photo manifest/);
});

test('photo and self approvals follow participants across refreshes and keep unresolved approvals', t => {
  const folder = tempFolder(t, 'participant-approvals-synthetic-');
  const photoFile = path.join(folder, 'photo.json'), selfFile = path.join(folder, 'self.json');
  type Participant = { name: string; id: string | null };
  const subject: Participant = { name: 'Photo Fixture', id: null }, owner: Participant = { name: 'Owner Fixture', id: null };
  const approval = { source: 'messenger', reportedChatId: 'approved', participantIndex: 0 };
  const write = (file: string, value: object) => fs.writeFileSync(file, JSON.stringify(value));
  const header = { schemaVersion: 1, dataClass: 'synthetic', confirmedAt: now };
  write(photoFile, { ...header, kind: 'owner-confirmed-photo-links', photosInputDigest: 'x', links: [
    { ...approval, participantName: subject.name, profileReference: 'https://www.facebook.com/ada.fixture' }
  ] });
  write(selfFile, { ...header, kind: 'owner-confirmed-self-slots', museInputDigest: 'a'.repeat(64), slots: [
    { ...approval, participantIndex: 1, participantName: owner.name }
  ] });
  const build = (participants: Participant[], chatId = 'approved', selfIds?: string[], otherParticipants?: Participant[]) =>
    connectionModel({ observations: null, photos, timeZone: 'UTC', buildAt: now,
      photoLinks: readPhotoLinks(photoFile, 'synthetic', photos), selfLinks: readSelfLinks(selfFile, 'synthetic'),
      muse: [{ source: 'messenger', retrievedAt: now, ...(selfIds ? { selfIds } : {}),
        records: [{ chatType: 'group', reportedChatId: chatId, reportedLatestSentAt: now, participants },
          ...(otherParticipants ? [{ chatType: 'one_to_one', reportedChatId: 'other', reportedLatestSentAt: now,
            participants: otherParticipants }] : [])] }] });
  const counts = (graph: ReturnType<typeof build>) => {
    const { photoUsed, photoUnused, selfUsed, selfUnused } = graph.participantApprovals;
    return [photoUsed, photoUnused, selfUsed, selfUnused];
  };
  const original = build([subject, owner]);
  const reordered = build([owner, subject]);
  assert.deepEqual(counts(reordered), [1, 0, 1, 0]);
  assert.equal(reordered.nodes.find(node => node.label === subject.name)?.photo, photoName);
  assert.ok(!reordered.nodes.some(node => node.label === owner.name));

  const identified = [{ ...owner, id: '100001' }, { ...subject, id: '100002' }];
  const refreshed = build(identified, 'approved', ['100001']);
  assert.deepEqual(counts(refreshed), [1, 0, 1, 0], 'the now-redundant self approval still counts');
  const portrait = (graph: ReturnType<typeof build>) => graph.nodes.find(node => node.photo === photoName)?.portraitKey;
  assert.ok(portrait(original));
  assert.equal(portrait(refreshed), portrait(original), 'Wrong photo and Undo keep the same portrait key');
  assert.equal(refreshed.selfHidden, 0);
  assert.equal(build(identified).selfHidden, 1, 'a newly identified owner is hidden even without a native self claim');
  assert.deepEqual(counts(build([{ ...subject, name: 'New Photo' }, { ...owner, name: 'New Owner' }])), [0, 1, 0, 1]);
  assert.deepEqual(counts(build([subject, owner, subject, owner])), [0, 1, 0, 1], 'position cannot disambiguate namesakes');
  assert.deepEqual(counts(build([subject, owner], 'another-chat')), [0, 1, 0, 1]);
  assert.throws(() => build(identified, 'approved', ['100002']), /confirmed self link conflicts/);
  assert.throws(() => build([...identified].reverse(), 'approved', ['100002']), /confirmed photo link conflicts/);
  assert.throws(() => build([subject, { ...owner, id: '100003' }], 'approved', ['100001'], [identified[0]]),
    /confirmed self link conflicts/, 'comparable owner evidence applies even when the owner is in a different chat');

  const promoted = refreshed.participantApprovals.promoted;
  for (const [file, field, ids] of [[photoFile, 'links', promoted.photo], [selfFile, 'slots', promoted.self]] as const) {
    const originalBytes = fs.readFileSync(file);
    const saved = promoteParticipantApprovals(originalBytes, field, ids);
    assert.ok(saved);
    assert.ok(!originalBytes.includes('participantId'));
    write(file, saved);
  }
  assert.deepEqual(counts(build(identified.map(person => ({ ...person, name: `Renamed ${person.name}` })))), [1, 0, 1, 0]);

  const other: Participant = { name: 'Alternate Fixture', id: null };
  write(photoFile, { ...header, kind: 'owner-confirmed-photo-links', photosInputDigest: 'x', links: [
    { ...approval, participantName: subject.name, profileReference: 'https://www.facebook.com/ada.fixture' },
    { ...approval, reportedChatId: 'other', participantName: other.name, profileReference: 'https://www.facebook.com/ada.fixture' }
  ] });
  const mixed = build(identified, 'approved', ['100001'], [other]);
  assert.deepEqual(counts(mixed), [2, 0, 1, 0]);
  assert.equal(mixed.nodes.length, 1);
  assert.equal(mixed.nodes[0].chats.length, 2);
  assert.equal(portrait(mixed), portrait(original), 'a partially identified roster keeps the approved portrait');
  assert.throws(() => build(identified, 'approved', ['100001'], [{ ...other, id: '100003' }]),
    /confirmed photo link conflicts/, 'an approval cannot bridge distinct reported IDs through one portrait');
  assert.throws(() => build(identified, 'approved', ['100001'], [
    { name: 'Reported by ID', id: '100002' },
    { name: 'Reported by profile', id: 'https://www.facebook.com/ada.fixture' }
  ]), /confirmed photo link would join distinct participants/,
  'an approved pairing cannot collapse two reported slots in an unapproved roster');
  assert.throws(() => build(identified, 'approved', ['100001'], [{ name: 'Reported by ID', id: '100002' }, other]),
    /confirmed photo link would join distinct participants/, 'a photo-derived account key is also subject to the roster guard');
});

test('positional business identities are scoped to the exact capture without a time zone', () => {
  const tag = (retrievedAt: string, latest: string, id: string | null = null) => connectionModel({
    observations: null, muse: [{ source: 'messenger', retrievedAt, selfOmitted: true, records: [{
      chatType: 'one_to_one', reportedChatId: 'fixture-chat', reportedLatestSentAt: latest,
      participants: [{ name: 'Same Fixture', id }]
    }] }]
  }).nodes[0].businessTag;
  const first = '2026-11-25T19:00:00Z', later = '2026-11-25T20:00:00Z';
  assert.ok(tag(first, first));
  assert.equal(tag(first, first), tag(first, first));
  assert.notEqual(tag(first, first), tag(first, later));
  assert.notEqual(tag(first, first), tag(later, first));
  assert.equal(tag(first, first, '123456'), tag(later, later, '123456'));
});

test('a saved business label requires an exact link and only suggests a name match', () => {
  const graph = connectionModel({
    observations: null,
    contacts: [{ displayName: 'Studio Fixture', business: 'label', addresses: [{ type: 'email', value: 'studio@example.invalid' }] }],
    muse: [{ source: 'instagram', selfOmitted: true, records: [
      { chatType: 'one_to_one', reportedLatestSentAt: now, participants: [{ name: 'Studio Fixture', id: 'unlinked' }] },
      { chatType: 'one_to_one', reportedLatestSentAt: now, participants: [{ name: 'studio@example.invalid', id: 'linked' }] }
    ] }]
  });
  assert.deepEqual(graph.nodes.map(node => node.business).sort(), ['contacts', 'name-guess']);
});

test('recency rings use the same local build day across sources and never guess dates', () => {
  const chat = (chatType: string, at: string | null) => ({ chatType, reportedChatId: null, reportedLatestSentAt: at,
    nativeEvidenceVerified: false as const, participants: [{ name: `${chatType} ${at}`, id: null }] });
  const source = (retrievedAt: string, records: ReturnType<typeof chat>[]) => ({ source: 'messenger' as const, retrievedAt, records });
  const ring = (model: ReturnType<typeof connectionModel>, label: string) => model.nodes.find(node => node.label === label);
  const local = connectionModel({ observations: null,
    muse: [source('2026-11-25T17:00:00-08:00', [chat('one_to_one', '2026-11-25T15:00:00-08:00'),
    chat('unknown', '2026-11-20T10:00:00-08:00'), chat('one_to_one', '2026-10-26T10:00:00-08:00'), chat('one_to_one', '2026-10-27T10:00:00-08:00')])],
    photos: null, timeZone: 'America/Los_Angeles', buildAt: '2026-11-26T01:00:00Z' });
  assert.equal(ring(local, 'one_to_one 2026-11-25T15:00:00-08:00').ring, 'today', 'same local day, despite a different UTC day');
  assert.equal(local.asOf, '2026-11-25');
  assert.match(ring(local, 'unknown 2026-11-20T10:00:00-08:00').lastNote, /^2026-11-20 · contacted on Messenger$/);
  assert.equal(ring(local, 'one_to_one 2026-10-26T10:00:00-08:00').ring, 'older', '30 calendar days old is outside the last 30 days');
  assert.equal(ring(local, 'one_to_one 2026-10-27T10:00:00-08:00').ring, 'month');

  const noZone = connectionModel({ observations: null,
    muse: [source('2026-11-25T17:00:00-08:00', [chat('one_to_one', '2026-11-25T15:00:00-08:00')])] });
  assert.equal(noZone.nodes[0].ring, 'unknown');
  assert.match(noZone.nodes[0].lastNote, /No time zone supplied/);

  const text = { period: { end: '2026-11-27T08:00:00.000Z', timeZone: 'America/Los_Angeles' },
    messages: [{ threadUiId: 't', inferredLocalDate: '2026-11-20', requestedWindowMembership: 'inferred-inside' }] };
  const mixed = connectionModel({ observations: text, buildAt: now,
    muse: [source('2026-10-20T12:00:00-07:00', [chat('one_to_one', '2026-10-20T09:00:00-07:00')])] });
  assert.equal(ring(mixed, 'one_to_one 2026-10-20T09:00:00-07:00').ring, 'older', 'activity on an old source day is still old');
  assert.equal(ring(mixed, 'Conversation 1'), undefined, 'unresolved SMS conversations are not drawn');
  assert.equal(mixed.chats.find(c => c.platform === 'messages').latest, '2026-11-20', 'their stored activity is kept');
  assert.equal(mixed.asOf, '2026-10-20 to 2026-11-26');
});

test('rendered person marks occupy rings counted from the build day and fit desktop and narrow maps', async t => {
  if (!findBrowser()) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return;
  }
  const people: ReadonlyArray<readonly [name: string, latest: string | null]> = [
    ['Today Fixture', '2026-11-25T15:00:00-08:00'], ['Week Fixture', '2026-11-19T12:00:00-08:00'],
    ['Fortnight Fixture', '2026-11-12T12:00:00-08:00'], ['Month Fixture', '2026-10-27T12:00:00-07:00'],
    ['Older Fixture', '2026-10-26T12:00:00-07:00'], ['Undated Fixture', null]
  ];
  const dashboard = path.join(tempFolder(t, 'connections-radius-synthetic-'), 'dashboard.html');
  fs.writeFileSync(dashboard, renderDashboard({
    // Built the evening of Nov 25 in Los Angeles, the same local day as the saved Messenger snapshot.
    snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', '2026-11-26T01:00:00.000Z'), observations: null, suggestions: [],
    timeZone: 'America/Los_Angeles', muse: [{ source: 'messenger', retrievedAt: '2026-11-25T17:00:00-08:00',
      selfIds: ['100001'], gaps: ['Synthetic fixture'], records: [5, 2, 0, 4, 1, 3].map((index, i) => ({
        chatType: 'one_to_one', reportedChatId: `thread-${i}`, nativeEvidenceVerified: false,
        reportedLatestSentAt: people[index][1],
        participants: [{ name: 'Owner Fixture', id: '100001' }, { name: people[index][0], id: String(100002 + i) }]
      })) }]
  }));
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, pathToFileURL(dashboard).href, 1280, 900);
    for (const width of [1280, 320]) {
      if (width === 320) await browser.send('Emulation.setDeviceMetricsOverride',
        { width, height: 700, deviceScaleFactor: 1, mobile: false }, sessionId);
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
        returnByValue: true, awaitPromise: true, expression: `(async () => {
const doc=document,map=doc.querySelector('.gn-map');
const older=doc.getElementById('older-filter');if(!older.checked)older.click();
map.scrollIntoView({block:'center'});
await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
[...doc.querySelectorAll('.gn-controls button')].find(b=>b.textContent==='Fit map').click();
const shape=id=>map.querySelector('[data-network-node="'+id+'"] .gn-node-shape');
const rect=el=>el.getBoundingClientRect(),center=el=>{const r=rect(el);return [r.left+r.width/2,r.top+r.height/2];};
const owner=shape('you'),[x,y]=center(owner),box=rect(map);
const rings=[...map.querySelectorAll('circle.gn-ring:not(.gn-thread-ring)')].sort((a,b)=>rect(a).width-rect(b).width);
const nodes=JSON.parse(doc.getElementById('connections-data').textContent).nodes;
const peers=${JSON.stringify(people.map(([name]) => name))}.map(name=>shape(nodes.find(n=>n.label===name)?.id));
return {
  centered:rings.every(el=>{const [a,b]=center(el);return Math.hypot(a-x,b-y)<1;}),
  radii:rings.map(el=>rect(el).width/2),
  distances:peers.map(el=>{if(!el)return null;const [a,b]=center(el);return Math.hypot(a-x,b-y);}),
  fitted:[owner,...peers].map(el=>{if(!el)return false;const r=rect(el);
    return r.width>0&&r.left>=box.left&&r.right<=box.right&&r.top>=box.top&&r.bottom<=box.bottom;})
};
})()`
      }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      const { centered, fitted, radii, distances } = result.value as {
        centered: boolean; fitted: boolean[]; radii: number[]; distances: (number | null)[];
      };
      assert.equal(centered, true, `owner is centered in the rings at ${width}px`);
      assert.deepEqual(fitted, [true, ...people.map(() => true)], `all marks fit at ${width}px`);
      assert.equal(radii.length, people.length, `each band has a painted ring at ${width}px`);
      for (const [i, [name]] of people.entries()) {
        assert.ok(radii[i] > (radii[i - 1] ?? 0) && distances[i] !== null && Math.abs(distances[i] - radii[i]) < 1,
          `${name} at ${width}px: distance ${distances[i]} vs ring ${radii[i]}`);
      }
    }
  });
});

test('Connections hides older bands until toggled, searched or selected, without dropping older group members', async t => {
  if (!findBrowser()) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return;
  }
  const owner = { name: 'Owner Fixture', id: '100001' };
  const record = (chatType: 'one_to_one' | 'group', i: number, reportedLatestSentAt: string | null,
    participants: { name: string; id: string }[], groupName?: string) => ({ chatType, reportedChatId: `chat-${i}`,
    nativeEvidenceVerified: false as const, reportedLatestSentAt, ...(groupName ? { groupName } : {}), participants });
  const today = { name: 'Today Person', id: '200001' };
  const undated = { name: 'Undated Person', id: '200006' };
  const retrievedAt = '2026-11-25T17:00:00-08:00';
  const graph = connectionModel({
    observations: null,
    timeZone: 'America/Los_Angeles', muse: [{ source: 'messenger', retrievedAt, selfIds: [owner.id],
      records: [
        record('one_to_one', 0, '2026-11-25T15:00:00-08:00', [owner, today]),
        record('group', 1, '2026-11-25T16:00:00-08:00', [owner, today], 'Today Circle'),
        record('group', 2, '2026-10-01T12:00:00-07:00', [owner, { name: 'Older Member', id: '200003' }], 'Older Circle'),
        record('group', 3, '2026-11-14T12:00:00-08:00', [owner, { name: 'Fortnight Member', id: '200004' }], 'Fortnight Circle'),
        record('group', 4, null, [owner, { name: 'Undated Member', id: '200005' }], 'Undated Circle'),
        record('one_to_one', 5, null, [owner, undated])
      ] }, { source: 'instagram', retrievedAt, selfIds: ['owner.fixture'], records: [
        record('one_to_one', 6, '2026-11-20T12:00:00-08:00', [{ name: owner.name, id: 'owner.fixture' },
          { name: 'Week Person', id: 'week.fixture' }])
    ] }]
  });
  const person = graph.nodes.find(n => n.label === undated.name);
  person.ring = 'unknown';
  person.lastActivity = null;
  const snapshot = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\n' +
    'Today Person,namesake@example.invalid\nUndated Person,linked@example.invalid\nOlder Member,group@example.invalid\n'),
  'synthetic', '2026-11-26T01:00:00.000Z');
  person.sheetContactKey = snapshot.contacts.find(contact => contact.displayName === undated.name).sourceKey;
  const olderMember = graph.nodes.find(n => n.label === 'Older Member');
  olderMember.sheetContactKey = snapshot.contacts.find(contact => contact.displayName === olderMember.label).sourceKey;
  const activityGraph = { ...graph, chats: graph.chats.map(chat => person.chats.includes(chat.id)
    ? { ...chat, latest: '2026-09-01' } : chat) };
  const { connections: html, reachOut } = renderWorkspace({ graph, activityGraph, snapshot, observations: null, suggestions: [] });
  assert.ok(Buffer.byteLength(html) < 512 * 1024);
  const pages = new Map([
    ['/connections.html', html], ['/reach-out.html', reachOut],
    ['/rebuilt.html', html.replace('<title>Heartbeat', '<title>Rebuilt Heartbeat')]
  ]);
  const server = http.createServer((req, res) => {
    const page = pages.get(req.url ?? '');
    res.writeHead(page === undefined ? 404 : 200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = `http://127.0.0.1:${address.port}`;
  const rebuiltUrl = `${origin}/rebuilt.html`;
  // Inside to outside; a band exists only while one of its marks is visible.
  const bands: [band: string, labels: string[]][] = [
    ['today', ['Today Person', 'Today Circle']], ['week', ['Week Person']], ['fortnight', ['Fortnight Circle']],
    ['older', ['Older Circle']], ['unknown', ['Undated Person', 'Undated Circle']]
  ];
  const groups = ['Today Circle', 'Fortnight Circle', 'Older Circle', 'Undated Circle'];
  const recent = bands.slice(0, 3);
  const url = `${origin}/connections.html`;
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, url, 797, 900);
    const measure = async (body: string) => {
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate', { returnByValue: true, awaitPromise: true,
        expression: `(async () => {
if(document.readyState!=='complete')await new Promise(resolve=>window.addEventListener('load',resolve,{once:true}));
const doc=document,map=doc.querySelector('#connections-map .gn-map'),older=doc.getElementById('older-filter');
const mark=id=>map.querySelector('[data-network-node="'+id+'"]');
const search=doc.getElementById('connection-search');
const click=id=>mark(id).dispatchEvent(new MouseEvent('click',{bubbles:true}));
const id=${JSON.stringify(person.id)};
${body}
await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
const data=JSON.parse(doc.getElementById('connections-data').textContent),records=[...data.nodes,...data.groups];
const rect=el=>el.getBoundingClientRect(),center=el=>{const r=rect(el);return [r.left+r.width/2,r.top+r.height/2];};
const box=rect(map),[x,y]=center(map.querySelector('[data-network-node="you"] .gn-node-shape'));
const marks=[...map.querySelectorAll('[data-network-node]')];
const placed={};
for(const mark of marks){const id=mark.dataset.networkNode;if(id==='you')continue;
  const label=records.find(n=>n.id===id).label,[a,b]=center(mark.querySelector('.gn-node-shape'));
  placed[label]={distance:Math.hypot(a-x,b-y),thread:mark.classList.contains('gn-thread')};}
return {placed,camera:(${readCamera})(),focus:doc.activeElement.id,
  radii:[...map.querySelectorAll('circle.gn-ring')].map(el=>rect(el).width/2).sort((a,b)=>a-b),
  threadRings:map.querySelectorAll('.gn-thread-ring').length,
  url:location.href,marker:doc.body.dataset.rebuilt,
  storedOlder:localStorage.getItem('heartbeat.showOlderContacts.v1'),
  showBusinesses:doc.getElementById('business-filter').checked,
  checked:older.checked,count:Number(doc.getElementById('older-count').textContent),
  selected:doc.getElementById('connection-detail').hidden?null:doc.getElementById('connection-name').textContent,
  note:doc.getElementById('older-note').hidden?'':doc.getElementById('older-note').textContent,
  memberNames:[...map.querySelectorAll('button[data-network-member]')].map(el=>el.getAttribute('aria-label')),
  centerLine:!!map.querySelector('line[data-network-focus-target="you"]'),
  labels:[...doc.querySelectorAll('#connections-map [data-network-band-label]')]
    .filter(el=>el.checkVisibility({opacityProperty:true,visibilityProperty:true})).map(el=>el.textContent),
  fitsPage:doc.documentElement.scrollWidth<=innerWidth,
  fitted:marks.every(mark=>{const r=rect(mark.querySelector('.gn-node-shape'));
    return r.width>0&&r.left>=box.left&&r.right<=box.right&&r.top>=box.top&&r.bottom<=box.bottom;})};
})()` }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      return result.value as { placed: Record<string, { distance: number; thread: boolean }>; radii: number[];
        camera: number[]; focus: string;
        threadRings: number; fitted: boolean; url: string; marker?: string; storedOlder: string | null;
        showBusinesses: boolean; checked: boolean; count: number; selected: string | null;
        note: string; memberNames: string[]; centerLine: boolean; labels: string[]; fitsPage: boolean };
    };
    const check = (state: Awaited<ReturnType<typeof measure>>, visible: typeof bands, when: string) => {
      assert.equal(state.threadRings, 0, `no chat is forced onto an outer thread ring ${when}`);
      assert.equal(state.fitted, true, `Fit contains every mark ${when}`);
      assert.equal(state.radii.length, visible.length, `one painted ring per occupied band ${when}`);
      assert.deepEqual(Object.keys(state.placed).sort(), visible.flatMap(([, labels]) => labels).sort(), `drawn marks ${when}`);
      for (const [i, [band, labels]] of visible.entries()) {
        for (const label of labels) {
          const { distance, thread } = state.placed[label];
          assert.equal(thread, groups.includes(label), `${label} keeps its person/chat role ${when}`);
          assert.ok(Math.abs(distance - state.radii[i]) < 1,
            `${label} sits on the ${band} ring ${when}: distance ${distance} vs ring ${state.radii[i]}`);
        }
      }
    };
    const fit = "[...doc.querySelectorAll('#connections-map .gn-controls button')].find(b=>b.textContent==='Fit map').click();";
    for (const width of [797, 320]) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
      const initial = await measure(fit);
      check(initial, recent, `by default at ${width}px`);
      assert.ok(initial.fitsPage);
      assert.equal(initial.count, 3);
      assert.equal(initial.checked || initial.centerLine, false);
      assert.ok(!initial.labels.includes('30+ days') && !initial.labels.includes('Age unknown'), `painted bands at ${width}px`);
      const focused = await measure(`click(${JSON.stringify(graph.groups.find(n => n.label === 'Today Circle').id)});`);
      // Group chat contact counts as contact, so Undated Person stays out of recent groups and keeps a Reach out card.
      assert.ok(focused.memberNames.some(name => name.startsWith('Today Person,')));
      const picked = await measure(`search.value=[...search.list.options].find(o=>o.dataset.nodeId===id).value;
search.dispatchEvent(new Event('change'));`);
      assert.equal(picked.selected, 'Undated Person');
      assert.match(picked.note, /because you selected/);
      assert.equal(picked.checked, false);
      assert.ok(picked.fitsPage, `selected details fit at ${width}px`);
      check(await measure("doc.getElementById('connection-clear').click();await Promise.resolve();" + fit), recent, 'after clearing the temporary selection and fitting');
      const searched = await measure(`search.value='Undated Person';search.dispatchEvent(new Event('input'));`);
      assert.ok(searched.placed['Undated Person'] && !searched.checked);
      assert.match(searched.note, /for this search/);
      await measure(`search.value='';search.dispatchEvent(new Event('input'));`);
      const expanded = await measure('older.click();' + fit);
      check(expanded, bands, `after opting in at ${width}px`);
      assert.ok(expanded.fitsPage);
      assert.ok(!expanded.centerLine && expanded.radii[0] < initial.radii[0]);
      const instagram = "doc.querySelector('[data-platform-filter][value=\"instagram\"]').click();";
      check(await measure(instagram), bands.filter(([band]) => band !== 'week'), `with Instagram filtered out at ${width}px`);
      const restored = await measure(instagram);
      check(restored, bands, `after restoring Instagram at ${width}px`);
      assert.ok(restored.radii.every((radius, i) => Math.abs(radius - expanded.radii[i]) < 1));
      await browser.navigate(rebuiltUrl, sessionId);
      const rebuiltState = await measure('');
      assert.equal(rebuiltState.checked, true,
        `the choice survives a compatible rebuild at ${width}px (stored ${restored.storedOlder} before, ${rebuiltState.storedOlder} after)`);
      await measure('older.click();');
      await browser.navigate(`${url}#connection=${person.id}`, sessionId);
      const linked = await measure('');
      assert.equal(linked.selected, 'Undated Person');
      assert.equal(linked.checked, false, 'linking does not change the saved choice');
      await browser.navigate(rebuiltUrl, sessionId);
      assert.equal((await measure('')).checked, false, 'the unchecked choice also survives a reload');
    }
    // Leave an older opt-in in history, opt out on another file, then rebuild at the original path.
    assert.equal((await measure('older.click();')).checked, true);
    const history = await browser.send('Page.getNavigationHistory', {}, sessionId);
    const previous = history.entries?.[history.currentIndex];
    assert.ok(previous && previous.url === rebuiltUrl);
    await browser.navigate(url, sessionId);
    assert.equal((await measure('older.click();')).checked, false);
    const rebuiltAgain = html.replace('<body ', '<body data-rebuilt="again" ');
    assert.notEqual(rebuiltAgain, html);
    pages.set('/rebuilt.html', rebuiltAgain);
    await browser.send('Page.navigateToHistoryEntry', { entryId: previous.id }, sessionId);
    const deadline = Date.now() + 5_000;
    for (;;) {
      const { frameTree } = await browser.send('Page.getFrameTree', {}, sessionId);
      if (frameTree?.frame.url === rebuiltUrl) break;
      assert.ok(Date.now() < deadline, 'the rebuilt file commits after Back navigation');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const back = await measure(fit);
    assert.equal(back.url, rebuiltUrl);
    assert.equal(back.storedOlder, 'false', 'the newer choice is still in profile storage');
    assert.equal(back.checked, false, 'browser history must not restore the old checked value');
    assert.equal(back.showBusinesses, false, 'the older choice must not land in another filter');
    check(back, recent, 'after restoring the rebuilt file from history');
    // Chromium may restore the previous document from its back-forward cache.
    await browser.navigate(url, sessionId);
    await browser.navigate(rebuiltUrl, sessionId);
    const fresh = await measure('');
    assert.equal(fresh.marker, 'again', 'a fresh visit loads the replacement at the original path');
    assert.equal(fresh.checked, false, 'the new build still uses the saved choice');
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
    await browser.navigate(url, sessionId);
    const fitted = await measure(fit + "map.scrollIntoView({block:'center'});");
    const zoom = "[...doc.querySelectorAll('#connections-map .gn-controls button')].find(b=>b.textContent==='Zoom in').click();";
    const zoomed = await measure(zoom);
    const panned = await measure("map.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));");
    assert.ok(zoomed.camera[0] > fitted.camera[0], 'the browser zoomed in');
    assert.notEqual(panned.camera[4], zoomed.camera[4], 'the browser panned');
    const hoverCamera = await measure("[...doc.querySelectorAll('#connections-map .gn-controls button')].find(b=>b.textContent==='Zoom out').click();");
    const drawnPoints = await browser.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      return [...document.querySelectorAll('#connections-map .gn-node-shape')].flatMap(mark=>{
        const r=mark.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
        const node=mark.closest('[data-network-node]');
        return node.contains(document.elementFromPoint(x,y))?[{x,y,group:node.classList.contains('gn-thread')}]:[];
      });
    })()` }, sessionId);
    const points = drawnPoints.result.value as { x: number; y: number; group: boolean }[];
    assert.ok(points.filter(point => point.group).length >= 2 && points.some(point => !point.group), JSON.stringify(points));
    for (const { x, y } of points) {
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, sessionId);
      assertCamera((await measure('')).camera, hoverCamera.camera, 'moving across groups and people');
    }
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 }, sessionId);
    const olderOn = await measure('older.click();');
    assert.ok(olderOn.placed['Undated Person']);
    assertCamera(olderOn.camera, hoverCamera.camera, 'showing older contacts');
    const olderOff = await measure('older.click();');
    assert.equal(olderOff.placed['Undated Person'], undefined);
    assertCamera(olderOff.camera, hoverCamera.camera, 'hiding older contacts');
    assertCamera((await measure(fit)).camera, fitted.camera, 'fitting on request');
    const suggestions = await openPage(browser, `${origin}/reach-out.html`, 797, 900);
    const { result: links, exceptionDetails } = await browser.send('Runtime.evaluate', {
      returnByValue: true, expression: `(() => {
const details=label=>document.querySelector('summary[aria-label="Details for '+label+'"]');
return {namesake:!!details('Today Person'),linked:details('Undated Person')?.parentElement
  .querySelector('[data-reach-out-connection]')?.getAttribute('href')};
})()`
    }, suggestions.sessionId);
    assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
    assert.deepEqual(links.value, { namesake: false, linked: `connections.html#connection=${encodeURIComponent(person.id)}` });
    const { result: clicked, exceptionDetails: clickError } = await browser.send('Runtime.evaluate', {
      returnByValue: true, expression: `(() => {
const details=document.querySelector('summary[aria-label="Details for Older Member"]').parentElement;
details.open=true;
const link=details.querySelector('[data-reach-out-connection]');
localStorage.setItem('heartbeat.showGroupChats.v1','false');
link.click();
return link.getAttribute('href');
})()`
    }, suggestions.sessionId);
    assert.equal(clickError, undefined, JSON.stringify(clickError));
    const memberLink = `connections.html#connection=${encodeURIComponent(olderMember.id)}`;
    assert.equal(clicked.value, memberLink);
    let opened: unknown;
    for (const until = Date.now() + 15_000; Date.now() < until && !opened;) {
      const { result } = await browser.send('Runtime.evaluate', {
        returnByValue: true, expression: `(() => {
if(location.href!==${JSON.stringify(`${origin}/${memberLink}`)}||document.readyState!=='complete')return null;
const model=JSON.parse(document.getElementById('connections-data').textContent);
const map=document.getElementById('connections-map');
return {
  selected:document.getElementById('connection-name').textContent,
  groups:model.groups.filter(group=>map.querySelector('[data-network-node="'+group.id+'"]')).map(group=>group.label),
  toggle:document.getElementById('group-chat-filter').getAttribute('aria-pressed'),
  preference:localStorage.getItem('heartbeat.showGroupChats.v1')
};
})()`
      }, suggestions.sessionId);
      opened = result?.value;
      if (!opened) await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.deepEqual(opened, { selected: 'Older Member', groups: ['Older Circle'], toggle: 'false', preference: 'false' });
    await browser.send('Runtime.evaluate', {
      expression: "localStorage.removeItem('heartbeat.showGroupChats.v1')"
    }, suggestions.sessionId);
    await browser.send('Target.closeTarget', { targetId: suggestions.targetId });
    const reveal = `location.hash=${JSON.stringify(`#connection=${encodeURIComponent(person.id)}`)};
dispatchEvent(new HashChangeEvent('hashchange'));`;
    assert.equal((await measure(reveal)).selected, 'Undated Person');
    const cleared = await measure("doc.getElementById('connection-clear').click();");
    assert.equal(cleared.selected, null);
    assert.equal(cleared.placed['Undated Person'], undefined);
    const reopened = await measure(reveal);
    assert.equal(reopened.selected, 'Undated Person');
    assert.equal(reopened.checked, false);
    await measure("doc.getElementById('connection-clear').click();");
    assert.equal((await measure(`doc.querySelector('[data-platform-filter][value="messenger"]').click();`)).count, 0);
    const beforeBusiness = await measure(`doc.querySelector('[data-platform-filter][value="messenger"]').click();older.click();${fit}${zoom}
      map.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));click(id);`);
    assert.equal(beforeBusiness.selected, 'Undated Person');
    const afterBusiness = await measure("const button=doc.getElementById('connection-business');button.closest('details').open=true;button.focus();button.click();");
    assert.equal(afterBusiness.count, 2);
    assert.equal(afterBusiness.placed['Undated Person'], undefined);
    assert.equal(afterBusiness.selected, null);
    assert.equal(afterBusiness.focus, 'connection-search');
    assertCamera(afterBusiness.camera, beforeBusiness.camera, 'marking the selected person as a business');
    const { result: exported } = await browser.send('Runtime.evaluate', {
      returnByValue: true, expression: `(()=>{
const p=window.heartbeatChartPreferences;
const graph=JSON.parse(document.getElementById('connections-data').textContent);
const undo=p.directoryChoice(graph.nodes.find(n=>n.label==='Today Person').businessTag,null).change(true);
const edits=window.heartbeatChartEdits();undo();return {business:edits.business,omitted:edits.unexportedBusinessChoices};
})()`
    }, sessionId);
    assert.deepEqual(exported.value, { business: ['Undated Person'], omitted: 1 });
    const showBusiness = await measure("doc.getElementById('business-filter').click();");
    assert.equal(showBusiness.count, 3);
    assertCamera(showBusiness.camera, beforeBusiness.camera, 'showing businesses');
    const beforeHide = await measure('click(id);');
    assert.equal(beforeHide.selected, 'Undated Person');
    const afterHide = await measure("const button=doc.getElementById('connection-hide');button.focus();button.click();");
    assert.equal(afterHide.count, 2);
    assert.equal(afterHide.placed['Undated Person'], undefined);
    assert.equal(afterHide.selected, null);
    assert.equal(afterHide.focus, 'connection-search');
    assertCamera(afterHide.camera, beforeHide.camera, 'excluding the selected person from the chart');

    const chainNodes = (['unknown', 'week', 'today'] as const).map<GraphNode>((ring, i) => ({
      ...graph.nodes.find(node => node.label === today.name), id: `combine-${i}`, label: `Combine ${i}`, ring,
      editLabel: undefined, businessTag: undefined, reportedOn: [], chats: []
    }));
    const sameNameGroups = graph.groups.filter(node => node.ring === 'older' || node.ring === 'unknown')
      .map<GraphNode>(node => ({ ...node, label: 'Shared fixture name', ring: 'older', lastActivity: '2026-10-01' }));
    assert.equal(sameNameGroups.length, 2);
    const unlinkedGroups = graph.chats.filter(chat => sameNameGroups.some(node => node.groupChat === chat.id))
      .map<GraphChat>(chat => ({ ...chat, membersKnown: false, members: [] }));
    pages.set('/chain.html', renderDashboard({ graph: { ...graph, nodes: chainNodes, groups: sameNameGroups, chats: unlinkedGroups },
      snapshot, observations: null, suggestions: [] }));
    const tags = chainNodes.map(node => chartTag(node.label));
    const edits = JSON.stringify({ hide: [], show: [], combine: [[tags[0], tags[1]], [tags[1], tags[2]]] });
    await measure(`localStorage.setItem('heartbeat.chartEdits.v1',${JSON.stringify(edits)});older.click();`);
    await browser.navigate(`${origin}/chain.html#connection=combine-0`, sessionId);
    const combined = await measure('');
    assert.equal(combined.selected, 'Combine 2');
    assert.deepEqual(Object.keys(combined.placed), ['Combine 2']);
    const { result: options } = await browser.send('Runtime.evaluate', { returnByValue: true, expression:
      "[...document.querySelectorAll('#connection-options option')].filter(option=>option.value.startsWith('Shared fixture name')).map(option=>[option.dataset.nodeId,option.value])" }, sessionId);
    const entries = options.value;
    assert.ok(Array.isArray(entries) && entries.length === 2);
    assert.equal(new Set(entries.map((entry: string[]) => entry[1])).size, 2);
    for (const [id, value] of entries) {
      const selected = await measure(`search.value=${JSON.stringify(value)};search.dispatchEvent(new Event('input'));
search.dispatchEvent(new Event('change'));`);
      assert.equal(selected.selected, 'Shared fixture name');
      const { result } = await browser.send('Runtime.evaluate', { returnByValue: true, expression:
        "document.querySelector('.gn-selected[data-network-node]')?.dataset.networkNode" }, sessionId);
      assert.equal(result.value, id);
    }
  });
});

test('saved photos require native friendship evidence, matching digests and image signatures', t => {
  const folder = tempFolder(t, 'connection-photos-synthetic-');
  const file = path.join(folder, 'profile-photos.json');
  fs.writeFileSync(path.join(folder, photoName), png);
  fs.writeFileSync(file, JSON.stringify(manifest('synthetic')));
  assert.equal(readProfilePhotos(file, 'synthetic').photos[0].key, 'user:ada.fixture');
  assert.throws(() => readProfilePhotos(file, 'private'), /Invalid saved profile photo/);
  for (const [extra, pattern] of [[{ digest: 'b'.repeat(64) }, /digest/], [{ friendshipEvidence: 'name-match' }, /natively confirmed/],
    [{ file: '../x.png' }, /Invalid saved photo/], [{ profileReference: 'Ada Fixture' }, /distinct observed profile/]] as const) {
    fs.writeFileSync(file, JSON.stringify(manifest('synthetic', extra)));
    assert.throws(() => readProfilePhotos(file, 'synthetic'), pattern);
  }
  fs.writeFileSync(path.join(folder, photoName), Buffer.from('not an image'));
  fs.writeFileSync(file, JSON.stringify(manifest('synthetic', { digest: hash(Buffer.from('not an image')) })));
  assert.throws(() => readProfilePhotos(file, 'synthetic'), /signature/);
});

test('private preview copies only exactly linked photos beside the dashboard', t => {
  const folder = tempFolder(t, 'connection-preview-synthetic-');
  const input = path.join(folder, 'fixture.csv'), output = path.join(folder, 'output'), photoDir = path.join(folder, 'photos');
  fs.writeFileSync(input, 'Name\nFixture\n'); fs.mkdirSync(output); fs.mkdirSync(photoDir);
  const otherPng = Buffer.concat([png, Buffer.from([1])]), otherDigest = hash(otherPng);
  const unlinked = `profile-photo-${otherDigest}.png`;
  fs.writeFileSync(path.join(photoDir, photoName), png); fs.writeFileSync(path.join(photoDir, unlinked), otherPng);
  const saved = manifest('private');
  saved.profiles.push({ ...saved.profiles[0], profileReference: 'https://www.facebook.com/someone.else', file: unlinked, digest: otherDigest });
  fs.writeFileSync(path.join(photoDir, 'profile-photos.json'), JSON.stringify(saved));
  const { gaps, retrievedAt, ...rest } = muse(['100001']);
  const museFile = path.join(folder, 'muse.private.json');
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    retrievedAt, requestedPeriod: 'last 14 days', coverage: 'partial', gaps, ...rest }));
  importContactCSV({ input, output, museFiles: [museFile], photosFile: path.join(photoDir, 'profile-photos.json') });
  const preview = path.join(output, 'preview');
  assert.deepEqual(fs.readdirSync(path.join(preview, 'photos')), [photoName]);
  assert.deepEqual(fs.readFileSync(path.join(preview, 'photos', photoName)), png);
  const record = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8')).profilePhotos;
  assert.deepEqual([record.saved, record.linked, record.directory], [2, 1, 'photos']);
});

test('CSV CLI combines photo rounds with per-round links and newest retrieval wins regardless of argument order', async t => {
  const folder = tempFolder(t, 'photo-rounds-synthetic-');
  const input = path.join(folder, 'contacts.csv'), museFile = path.join(folder, 'muse.json');
  fs.writeFileSync(input, 'Name\nFixture\n');
  const names = ['Ada Fixture', 'Bo Fixture', 'Cy Fixture', 'Unlinked Fixture'];
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency',
    source: 'messenger', retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic fixture'],
    records: names.map((name, index) => ({ chatType: 'one_to_one', reportedChatId: `chat-${index}`,
      reportedLatestSentAt: now, nativeEvidenceVerified: false, participants: [{ name, id: null }] })) }));
  const round = (name: string, retrievedAt: string, participants: number[], tag: string) => {
    const directory = path.join(folder, name), links = path.join(directory, 'links.json'), file = path.join(directory, 'profile-photos.json');
    fs.mkdirSync(directory);
    const saved = { ...manifest('private'), retrievedAt, profiles: participants.map(index => {
      const bytes = Buffer.concat([png, Buffer.from(`${tag}-${index}`)]);
      const filename = `profile-photo-${hash(bytes)}.png`;
      fs.writeFileSync(path.join(directory, filename), bytes);
      return { ...manifest('private').profiles[0], profileReference: `https://www.facebook.com/person${index}.fixture`,
        displayName: names[index], file: filename, digest: hash(bytes) };
    }) };
    fs.writeFileSync(file, JSON.stringify(saved));
    const linksValue = { schemaVersion: 1, dataClass: 'private', kind: 'owner-confirmed-photo-links',
      photosInputDigest: hash(fs.readFileSync(file)), confirmedAt: now, links: participants.map(index => ({
        source: 'messenger', reportedChatId: `chat-${index}`, participantIndex: 0, participantName: names[index],
        profileReference: `https://www.facebook.com/person${index}.fixture`
      })) };
    fs.writeFileSync(links, JSON.stringify(linksValue));
    return { file, links, saved, linksValue };
  };
  const oldest = round('oldest', '2026-11-24T12:00:00Z', [0, 1], 'oldest');
  const newest = round('newest', '2026-11-26T04:00:00-08:00', [0, 2], 'newest');
  const middle = round('middle', '2026-11-26T11:00:00Z', [0], 'middle');
  const rounds = [oldest, newest, middle];
  const invoke = async (output: string, files = rounds.map(round => round.links)) => {
    fs.mkdirSync(output);
    return (await invokeCLI(path.join(__dirname, 'contact-csv.ts'), [
      '--input', input, '--output', output, '--muse', museFile, '--time-zone', 'UTC',
      ...rounds.flatMap((round, index) => ['--photos', round.file, ...(files[index] ? ['--photo-links',       files[index]] : [])])]));
  };
  const output = path.join(folder, 'output'), result = (await invoke(output));
  assert.equal(result.status, 2, result.stderr);
  const preview = path.join(output, 'preview');
  const expected = [newest.saved.profiles[0], oldest.saved.profiles[1], newest.saved.profiles[1]];
  assert.deepEqual(fs.readdirSync(path.join(preview, 'photos')).sort(), expected.map(photo => photo.file).sort());
  for (const photo of expected) assert.equal(hash(fs.readFileSync(path.join(preview, 'photos', photo.file))), photo.digest);
  const html = fs.readFileSync(path.join(preview, 'connections.html'), 'utf8');
  const data: ReturnType<typeof connectionData> = JSON.parse(
    html.match(/<script id="connections-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(data.photos.map(([file]) => file).sort(), expected.map(photo => photo.file).sort(),
    'unapproved slots never get a photo');
  assert.ok(!html.includes(oldest.saved.profiles[0].file), 'superseded photo is not rendered');
  assert.ok(!html.includes(middle.saved.profiles[0].file), 'last flag cannot override a newer retrieval');
  const provenance = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8')).profilePhotos;
  assert.deepEqual([provenance.saved, provenance.linked, provenance.ownerConfirmedLinks.links], [3, 3, 3]);
  assert.deepEqual(provenance.rounds.map(round => round.inputDigest), rounds.map(round => hash(fs.readFileSync(round.file))));
  for (const [index, round] of rounds.entries()) {
    const record = provenance.rounds[index].ownerConfirmedLinks;
    assert.equal(record.inputDigest, hash(fs.readFileSync(round.links)));
    assert.deepEqual(fs.readFileSync(path.join(preview, record.file)), fs.readFileSync(round.links));
  }
  const mismatch = path.join(folder, 'mismatch');
  assert.equal((await invoke(mismatch, [newest.links, oldest.links, middle.links])).status, 1, 'cross-round digests still fail');
  assert.deepEqual(fs.readdirSync(mismatch), [], 'invalid pair publishes nothing');
  const missing = path.join(folder, 'missing');
  assert.equal((await invoke(missing, [oldest.links])).status, 1, 'partial positional link lists are rejected');
  assert.deepEqual(fs.readdirSync(missing), []);
  const [adaLink, boLink] = oldest.linksValue.links;
  fs.writeFileSync(oldest.links, JSON.stringify({ ...oldest.linksValue, links: [
    { ...adaLink, profileReference: boLink.profileReference }, boLink
  ] }));
  const conflict = path.join(folder, 'conflict');
  assert.equal((await invoke(conflict)).status, 1, 'conflicting decisions cannot silently overwrite one another');
  assert.deepEqual(fs.readdirSync(conflict), []);
  const bare = path.join(folder, 'without-links');
  const bareResult = (await invoke(bare, []));
  assert.equal(bareResult.status, 2, bareResult.stderr);
  assert.ok(!fs.existsSync(path.join(bare, 'preview', 'photos')), 'rounds alone cannot match ID-less participants');
});

test('link CLIs retain approval modes, repeated Muse flags and sanitized failures', async t => {
  const folder = tempFolder(t, 'link-cli-synthetic-');
  const invoke = async (kind: string, args: string[]) =>
    (await invokeCLI(path.join(__dirname, '..', 'links', `${kind}-links.ts`), args));
  for (const kind of ['people', 'photo', 'self']) {
    const input = path.join(folder, `${kind}-candidates.json`), output = path.join(folder, `${kind}-links.json`);
    const row = { number: 1, source: 'messenger', reportedChatId: 'g1', participantIndex: 0, participantName: 'Fixture' };
    const envelope = { schemaVersion: 1, dataClass: 'private', kind: `${kind}-link-candidates`, candidates: kind === 'people' ?
      [{ number: 1, displayName: 'Fixture', members: [{ source: row.source, reportedChatId: row.reportedChatId,
        participantIndex: row.participantIndex, participantName: row.participantName },
        { source: 'gmail', address: 'fixture@example.invalid' }] }] : kind === 'photo' ?
        [{ number: 1, profileReference: 'https://www.facebook.com/fixture', slots: [row] }] : [row],
      ...(kind === 'people' ? { inputs: {}, ambiguousContactNames: 0 } : kind === 'photo' ?
        { photosInputDigest: 'a'.repeat(64), museInputDigest: 'b'.repeat(64), ambiguousParticipants: 0 } :
        { museInputDigest: 'b'.repeat(64), excludedWithoutChatId: 0 }) };
    fs.writeFileSync(input, (kind === 'people' ? '' : '\uFEFF') + JSON.stringify(envelope));
    const args = ['--candidates', input, '--approve', kind === 'photo' ? '1' : 'all', '--output', output];
    if (kind === 'photo') {
      const invalidAll = (await invoke(kind, ['--candidates', input, '--approve', 'all', '--output', output]));
      assert.equal(invalidAll.status, 1);
      assert.equal(fs.existsSync(output), false, 'photo approvals never accept all');
    }
    const saved = (await invoke(kind, args));
    assert.equal(saved.status, 0, saved.stderr);
    assert.match(saved.stdout, /Saved 1 owner-confirmed/);
    assert.equal(fs.existsSync(output), true);
    const duplicate = (await invoke(kind, [...args, '--output', path.join(folder, 'unused.json')]));
    assert.equal(duplicate.status, 1);
    assert.equal(duplicate.stdout, '');
    assert.match(duplicate.stderr, new RegExp(`${kind} links not saved \\(invalid_input\\)`, 'i'));
    assert.ok(!duplicate.stderr.includes(input) && !duplicate.stderr.includes('Fixture'));
    assert.equal((await invoke(kind, ['--approve'])).status, 1, 'odd flag/value lists fail');
  }
  const museFiles = ['messenger', 'instagram'].map(source => {
    const file = path.join(folder, `${source}.json`);
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source,
      retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'], records: [] }));
    return file;
  });
  const review = path.join(folder, 'review');
  fs.mkdirSync(review);
  const generated = (await invoke('people', ['--muse', museFiles[0], '--muse', museFiles[1], '--output', review]));
  assert.equal(generated.status, 0, generated.stderr);
  assert.match(generated.stdout, /Review page saved: 0 candidate/);
});

test('photo-link review proposes unique exact-name pairs, and only approved numbers become links', t => {
  const folder = tempFolder(t, 'photo-link-review-synthetic-');
  const photoDir = path.join(folder, 'photos'), review = path.join(folder, 'review'), other = `profile-photo-${'d'.repeat(64)}.png`;
  fs.mkdirSync(photoDir); fs.mkdirSync(review);
  fs.writeFileSync(path.join(photoDir, photoName), png); fs.writeFileSync(path.join(photoDir, other), png);
  const saved = manifest('private');
  saved.profiles.push({ ...saved.profiles[0], profileReference: 'https://www.facebook.com/bo.one', displayName: 'Bo Fixture', file: other },
    { ...saved.profiles[0], profileReference: 'https://www.facebook.com/bo.two', displayName: 'Bo Fixture', file: other });
  const photosFile = path.join(photoDir, 'profile-photos.json');
  fs.writeFileSync(photosFile, JSON.stringify(saved));
  const record = (id: string, participants: { name: string; id: string | null }[]) =>
    ({ chatType: 'group', reportedChatId: id, participants, reportedLatestSentAt: now, nativeEvidenceVerified: false });
  const museFile = path.join(folder, 'muse.private.json');
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'], records: [
      record('g1', [{ name: 'ada  FIXTURE', id: null }, { name: 'Bo Fixture', id: null }]),
      record('g2', [{ name: 'Ada Fixture', id: null }, { name: 'Ada Fixture', id: 'https://www.facebook.com/someone.else' }])] }));
  assert.deepEqual(photoLinkCandidates(museFile, photosFile, review), { candidates: 1, participants: 2, ambiguous: 1 });
  assert.deepEqual(fs.readdirSync(path.join(review, 'photos')), [photoName]);
  assert.ok(!fs.readFileSync(path.join(review, 'review.html'), 'utf8').includes('<script'));
  const candidates = path.join(review, 'photo-link-candidates.json'), links = path.join(folder, 'links.json');
  fs.writeFileSync(candidates, '\uFEFF' + fs.readFileSync(candidates, 'utf8'));
  assert.throws(() => confirmPhotoLinks(candidates, '2', links), /candidate numbers/);
  assert.equal(confirmPhotoLinks(candidates, '1', links, 'private', now).links, 2);
  const model = connectionModel({ observations: null, muse: [readGraphMuseFixture(museFile)],
    photos: readProfilePhotos(photosFile, 'private'), timeZone: 'UTC',
    photoLinks: readPhotoLinks(links, 'private', readProfilePhotos(photosFile, 'private')) });
  const ada = model.nodes.filter(node => node.photo === photoName);
  assert.equal(ada.length, 1);
  assert.equal(ada[0].chats.length, 1, 'a duplicate name remains unresolved even at its old position');
  assert.equal(model.nodes.filter(node => node.label === 'Bo Fixture')[0].photo, null);
  const csv = path.join(folder, 'fixture.csv'), output = path.join(folder, 'preview-out');
  fs.writeFileSync(csv, 'Name\nFixture\n'); fs.mkdirSync(output);
  importContactCSV({ input: csv, output, museFiles: [museFile], photosFile, timeZone: 'UTC', photoLinksFile: links });
  const receipt = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8'));
  const imported = receipt.profilePhotos;
  assert.match(imported.linkRule, /owner-confirmed/);
  assert.deepEqual([imported.ownerConfirmedLinks.links, imported.ownerConfirmedLinks.inputDigest], [2, hash(fs.readFileSync(links))]);
  assert.deepEqual(receipt.participantApprovals, { photoUsed: 1, photoUnused: 1, selfUsed: 0, selfUnused: 0 });
  const ledger = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'coverage-ledger.json'), 'utf8'));
  assert.equal(ledger.unusedEvidence.unappliedParticipantApproval, 1);
  assert.deepEqual(fs.readFileSync(path.join(output, 'preview', 'photo-links.original.json')), fs.readFileSync(links));
});

test('self review hides only owner-approved same-name slots from the graph', t => {
  const folder = tempFolder(t, 'self-link-review-synthetic-');
  const review = path.join(folder, 'review'), museFile = path.join(folder, 'muse.private.json');
  fs.mkdirSync(review);
  const record = (id: string, participants: { name: string; id: string | null }[]) =>
    ({ chatType: 'group', reportedChatId: id, participants, reportedLatestSentAt: now, nativeEvidenceVerified: false });
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'], records: [
      record('g1', [{ name: 'Owner  FIXTURE', id: null }, { name: 'Ada Fixture', id: null }]),
      record('g2', [{ name: 'Owner Fixture', id: null }, { name: 'Bo Fixture', id: null },
        { name: 'Owner Fixture', id: 'https://www.facebook.com/owner.other' }]),
      record('g3', [{ name: 'Owner Fixture', id: null }])] }));
  assert.deepEqual(selfLinkCandidates(museFile, 'owner fixture', review), { candidates: 3, withoutChatId: 0 });
  assert.ok(!fs.readFileSync(path.join(review, 'review.html'), 'utf8').includes('<script'));
  const candidates = path.join(review, 'self-link-candidates.json'), self = path.join(folder, 'self.json');
  fs.writeFileSync(candidates, '\uFEFF' + fs.readFileSync(candidates, 'utf8'));
  assert.throws(() => confirmSelfLinks(candidates, '4', self), /candidate numbers/);
  confirmSelfLinks(candidates, '1,3', self, 'private', now);
  const muse = readGraphMuseFixture(museFile);
  const model = connectionModel({ observations: null, muse: [muse], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: readSelfLinks(self, 'private') });
  assert.deepEqual([model.selfIdentified, model.selfHidden], [false, 2], 'name-based hiding never claims the owner account is identified');
  assert.equal(model.nodes.filter(node => node.label.toLowerCase().replace(/\s+/g, ' ') === 'owner fixture').length, 2,
    'the two co-occurring same-name participants stay separate and visible');
  assert.equal(model.chats[0].members.length, 1);
  const csv = path.join(folder, 'fixture.csv'), output = path.join(folder, 'preview-out');
  fs.writeFileSync(csv, 'Name\nFixture\n'); fs.mkdirSync(output);
  importContactCSV({ input: csv, output, museFiles: [museFile], timeZone: 'UTC', selfLinksFile: self });
  const imported = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8')).ownerConfirmedSelf;
  assert.deepEqual([imported.slots, imported.museInputDigest], [2, muse.inputDigest]);
  assert.deepEqual(fs.readFileSync(path.join(output, 'preview', 'self-links.original.json')), fs.readFileSync(self));
  const stale = JSON.parse(fs.readFileSync(self, 'utf8'));
  fs.writeFileSync(self, JSON.stringify({ ...stale, museInputDigest: 'e'.repeat(64) }));
  const again = path.join(folder, 'preview-again'); fs.mkdirSync(again);
  const rebuilt = importContactCSV({ input: csv, output: again, museFiles: [museFile], timeZone: 'UTC', selfLinksFile: self });
  assert.deepEqual(rebuilt.approvalCounts, { photoUsed: 0, photoUnused: 0, selfUsed: 2, selfUnused: 0 });
});

test('owner name rule hides every exact-name participant in any snapshot', t => {
  const folder = tempFolder(t, 'owner-name-rule-synthetic-');
  const museFile = path.join(folder, 'muse.private.json'), rule = path.join(folder, 'self.json');
  const record = (id: string, participants: { name: string; id: string | null }[]) =>
    ({ chatType: 'group', reportedChatId: id, participants, reportedLatestSentAt: now, nativeEvidenceVerified: false });
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'], records: [
      record('g1', [{ name: 'Owner  FIXTURE', id: null }, { name: 'Ada Fixture', id: null }]),
      record('g2', [{ name: 'Owner Fixture', id: 'https://www.facebook.com/owner.other' }, { name: 'Owner Fixtures', id: null }])] }));
  assert.throws(() => saveOwnerNameRule('  ', rule), /display name/);
  saveOwnerNameRule('owner fixture', rule, { now });
  const model = connectionModel({ observations: null, muse: [readGraphMuseFixture(museFile)], photos: null,
    timeZone: 'UTC', photoLinks: null, selfLinks: readSelfLinks(rule, 'private') });
  assert.deepEqual([model.selfIdentified, model.selfHidden], [false, 2]);
  assert.deepEqual(model.nodes.map(node => node.label).sort(), ['Ada Fixture', 'Owner Fixtures'], 'only an exact normalized match is hidden');
  assert.match(connectionsAbout(model), /2 of your own entries hidden/);
  const csv = path.join(folder, 'fixture.csv'), output = path.join(folder, 'preview-out');
  fs.writeFileSync(csv, 'Name\nFixture\n'); fs.mkdirSync(output);
  importContactCSV({ input: csv, output, museFiles: [museFile], timeZone: 'UTC', selfLinksFile: rule });
  const imported = JSON.parse(fs.readFileSync(path.join(output, 'preview', 'contact-import.json'), 'utf8')).ownerConfirmedSelf;
  assert.deepEqual([imported.slots, imported.museInputDigest], [null, null]);
  assert.match(imported.rule, /exactly the owner/);
});

test('indexed contacts retain ambiguous matches and chat recency uses the latest matching ID', () => {
  const address = (value: string) => ({ type: 'email', value });
  const model = connectionModel({ observations: null, timeZone: 'UTC',
    contacts: [
      { displayName: 'Ada Fixture', addresses: [address('ada@example.invalid'), address('ADA@example.invalid')] },
      { displayName: 'Bo Fixture', addresses: [address('shared@example.invalid')] },
      { displayName: 'Cy Fixture', addresses: [address('shared@example.invalid')] }
    ],
    muse: [{ source: 'messenger', retrievedAt: '2026-11-30T12:00:00Z',
      records: [
        { chatType: 'one_to_one', participants: [{ name: 'ada@example.invalid', id: '10001' }],
          reportedLatestSentAt: '2026-11-22T12:00:00Z' },
        { chatType: 'one_to_one', participants: [{ name: 'ADA@example.invalid', id: '10001' }],
          reportedLatestSentAt: '2026-11-29T12:00:00Z' },
        { chatType: 'one_to_one', participants: [{ name: 'shared@example.invalid', id: '10002' }],
          reportedLatestSentAt: null }
      ] }]
  });
  const ada = model.nodes.find(node => node.label === 'Ada Fixture');
  assert.equal(ada.chats.length, 2);
  assert.equal(ada.lastActivity, '2026-11-29');
  const shared = model.nodes.find(node => node.label === 'shared@example.invalid');
  assert.equal(shared.naming, 'raw-address');
  assert.equal(shared.lastActivity, null);
  assert.deepEqual(shared.unmatchedAddresses, [{ source: 'messenger', type: 'email', value: 'shared@example.invalid' }]);
});

test('Gmail shows only addresses you wrote to, and approved people join entries across chats and sources', t => {
  const folder = tempFolder(t, 'people-links-synthetic-');
  const museFile = path.join(folder, 'muse.private.json'), rule = path.join(folder, 'self.json'), gmailFile = path.join(folder, 'gmail.json');
  const csv = path.join(folder, 'contacts.csv'), review = path.join(folder, 'review'), links = path.join(folder, 'people.json');
  fs.mkdirSync(review);
  const record = (id: string, chatType: string, participants: { name: string; id: string | null }[]) =>
    ({ chatType, reportedChatId: id, participants, reportedLatestSentAt: now, nativeEvidenceVerified: false });
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'], records: [
      record('g1', 'group', [{ name: 'Owner Fixture', id: null }, { name: 'Ada Fixture', id: null }, { name: 'Bo Fixture', id: null }]),
      record('g2', 'group', [{ name: 'ada  fixture', id: null }]),
      record('d1', 'one_to_one', [{ name: 'Cy Fixture', id: null }]),
      record('g3', 'group', [{ name: 'Dee Fixture', id: null }, { name: 'Dee Fixture', id: null }]),
      record('g4', 'group', [{ name: 'Dee Fixture', id: null }])] }));
  saveOwnerNameRule('owner fixture', rule, { now, ownerAddresses: ['Me@Example.com'] });
  const row = (direction: string, from: string, to: string[], cc: string[], timestamp: string) => ({ timestamp, direction, from, to, cc, batch: 1 });
  fs.writeFileSync(gmailFile, JSON.stringify({ dataClass: 'private', source: 'email', account: 'Owner@Example.com', connector: 'synthetic',
    fields: [], excluded: [], providerIds: false, rawRows: 4, uniqueRows: 4,
    coverage: { start: '2026-11-12T08:00:00.000Z', end: now, completeness: 'partial', basis: 'synthetic' }, observations: [
      row('sent', 'owner@example.com', ['ada@example.com', 'me@example.com'], [], '2026-11-20T12:00:00.000Z'),
      row('sent', 'alias@example.com', ['cy@example.com', 'owner@example.com'], ['ADA@example.com'], '2026-11-21T12:00:00.000Z'),
      row('received', 'news@example.com', ['owner@example.com', 'ada@example.com'], ['cc-only@example.invalid'], '2026-11-25T12:00:00.000Z'),
      row('received', 'ada@example.com', ['alias@example.com'], [], '2026-11-24T12:00:00.000Z')] }));
  fs.writeFileSync(csv, 'Name,E-mail 1 - Value\nAda Fixture,ada@example.com\nCy Fixture,cy@example.com\nCy Fixture,\n');
  assert.deepEqual(peopleLinkCandidates({ muse: [museFile], gmail: gmailFile, contacts: csv, selfLinks: rule, output: review }),
    { candidates: 1, entries: 3, bridged: 1 }, 'ambiguous contact names, same-chat namesakes and single entries are never proposed');
  assert.ok(!fs.readFileSync(path.join(review, 'review.html'), 'utf8').includes('<script'));
  const candidates = path.join(review, 'people-link-candidates.json');
  assert.throws(() => confirmPeopleLinks(candidates, '2', links), /candidate numbers/);
  assert.equal(confirmPeopleLinks(candidates, 'all', links, 'private', now).entries, 3);
  const muse = readGraphMuseFixture(museFile), gmail = readGmailMetadata(gmailFile, 'private'), self = readSelfLinks(rule, 'private');
  const unjoined = connectionModel({ observations: null, muse: [muse], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: self, gmail });
  assert.deepEqual(unjoined.nodes.filter(n => n.platforms.includes('gmail')).map(n => n.label).sort(), ['ada@example.com', 'cy@example.com'],
    'owner addresses, listed owner addresses and received-only senders are not people');
  assert.equal(unjoined.gmailHidden, 2, 'both the received-only sender and the CC-only recipient are hidden');
  assert.equal(unjoined.chats.find(c => c.platform === 'gmail' && c.kind === 'shared-email').label, 'ada@example.com, cy@example.com');
  const contacts = projectGoogleCSV(fs.readFileSync(csv), 'synthetic', now).contacts;
  assert.equal(connectionModel({ observations: null, muse: [muse], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: self, gmail, peopleLinks: null, contacts })
    .chats.find(c => c.platform === 'gmail' && c.kind === 'shared-email').label, 'Ada Fixture, Cy Fixture');
  const newsletter = unjoined.chats.find(c => c.platform === 'gmail' && c.latest === '2026-11-25T12:00:00.000Z');
  assert.equal(newsletter.kind, 'shared-email', 'mail that also went to a hidden address is never one-to-one');
  assert.deepEqual(unjoined.chats.filter(c => c.platform === 'gmail' && c.kind === 'one-to-one').map(c => c.latest),
    ['2026-11-24T12:00:00.000Z'], 'one-to-one keeps the latest message with only them');
  assert.equal(unjoined.nodes.filter(n => /ada/i.test(n.label)).length, 2,
    'the two Messenger slots join, but the unlabeled Gmail address stays separate until approval');
  const model = connectionModel({ observations: null, muse: [muse], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: self, gmail, peopleLinks: readPeopleLinks(links, 'private') });
  const ada = model.nodes.filter(n => /ada/i.test(n.label));
  assert.equal(ada.length, 1);
  assert.deepEqual([ada[0].label, ada[0].platforms, ada[0].chats.length, ada[0].kind], ['Ada Fixture', ['messenger', 'gmail'], 5, 'direct']);
  assert.equal(ada[0].lastActivity, '2026-11-26');
  assert.match(ada[0].identityNote, /You confirmed these entries are one person/);
  assert.equal(ada[0].confirmed, true);
  assert.match(connectionsAbout(model), /Not shown: 2 addresses you didn't write to/);
  const output = path.join(folder, 'preview-out'); fs.mkdirSync(output);
  importContactCSV({ input: csv, output, museFiles: [museFile], timeZone: 'UTC', selfLinksFile: rule, gmailFile,
    peopleLinksFile: links });
  const preview = path.join(output, 'preview'), imported = JSON.parse(fs.readFileSync(path.join(preview, 'contact-import.json'), 'utf8'));
  assert.deepEqual([imported.gmail.records, imported.ownerConfirmedPeople.people], [4, 1]);
  assert.deepEqual(fs.readFileSync(path.join(preview, 'people-links.original.json')), fs.readFileSync(links));
  assert.deepEqual(fs.readFileSync(path.join(preview, 'gmail.original.json')), fs.readFileSync(gmailFile));
  const saved = JSON.parse(fs.readFileSync(links, 'utf8'));
  saved.people[0].members[0].participantName = 'Someone Else';
  fs.writeFileSync(links, JSON.stringify(saved));
  assert.throws(() => connectionModel({ observations: null, muse: [muse], photos: null, timeZone: 'UTC',
    photoLinks: null, selfLinks: self, gmail, peopleLinks: readPeopleLinks(links, 'private') }), /no longer matches/);
  const ownSlot = { ...saved, people: [{ displayName: 'Owner', members: [
    { source: 'messenger', reportedChatId: 'g1', participantIndex: 0, participantName: 'Owner Fixture' },
    { source: 'messenger', reportedChatId: 'g2', participantIndex: 0, participantName: 'ada  fixture' }] }] };
  fs.writeFileSync(links, JSON.stringify(ownSlot));
  assert.throws(() => connectionModel({ observations: null, muse: [muse], photos: null, timeZone: 'UTC',
    photoLinks: null, selfLinks: self, gmail, peopleLinks: readPeopleLinks(links, 'private') }), /your own entries/);
  const dee = (index: number) => ({ source: 'messenger', reportedChatId: 'g3', participantIndex: index, participantName: 'Dee Fixture' });
  fs.writeFileSync(links, JSON.stringify({ ...saved, people: [{ displayName: 'Dee', members: [dee(0), dee(1)] }] }));
  assert.throws(() => readPeopleLinks(links, 'private'), /one chat are different people/);
});

test('the default full-name rule joins ID-less roots but preserves same-chat, distinct-ID and marked exceptions', t => {
  const folder = tempFolder(t, 'same-name-rule-synthetic-');
  const museFile = path.join(folder, 'muse.private.json'), rule = path.join(folder, 'self.json');
  const record = (id: string, chatType: string, participants: { name: string; id: string | null }[]) =>
    ({ chatType, reportedChatId: id, participants, reportedLatestSentAt: now, nativeEvidenceVerified: false });
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'], records: [
      record('g1', 'group', [{ name: 'Owner Fixture', id: null }, { name: 'Ada Fixture', id: null }, { name: 'Bo Fixture', id: null }]),
      record('d1', 'one_to_one', [{ name: 'ada  FIXTURE', id: null }]),
      record('g2', 'group', [{ name: 'Bo Fixture', id: null }, { name: 'Dee Fixture', id: null }, { name: 'Dee Fixture', id: null }]),
      record('g3', 'group', [{ name: 'Dee Fixture', id: null }, { name: 'Eve Fixture', id: 'https://www.facebook.com/eve.one' }]),
      record('g4', 'group', [{ name: 'Eve Fixture', id: 'https://www.facebook.com/eve.two' }])] }));
  assert.throws(() => saveOwnerNameRule('owner fixture', rule, { now, sameName: { separateNames: ['Bo Fixture', 'bo  fixture'] } }), /distinct names/);
  saveOwnerNameRule('owner fixture', rule, { now, sameName: { separateNames: ['Bo Fixture'] } });
  const messenger = readGraphMuseFixture(museFile);
  const instagram: MuseRecency = { ...messenger, source: 'instagram', records: [
    { ...messenger.records[1], reportedChatId: 'instagram-ada' },
    { ...messenger.records[1], reportedChatId: 'instagram-bo', participants: [{ id: null, name: 'Bo Fixture' }] }
  ] };
  const model = connectionModel({ observations: null, muse: [messenger, instagram], photos: null,
    timeZone: 'UTC', photoLinks: null, selfLinks: readSelfLinks(rule, 'private') });
  const count = (name: RegExp) => model.nodes.filter(n => name.test(n.label)).length;
  assert.deepEqual([count(/ada/i), count(/bo/i), count(/dee/i), count(/eve/i), count(/owner/i)], [1, 3, 3, 2, 0]);
  for (const name of ['dee fixture', 'eve fixture']) {
    const guard = model.nameMatches?.guards?.get(name)?.find(candidate => candidate.reason === 'namesake');
    assert.equal(guard?.evidence.nodeIds.length, 2, name);
  }
  const saved = JSON.parse(fs.readFileSync(rule, 'utf8'));
  fs.writeFileSync(rule, JSON.stringify({ ...saved, sameNamePeople: undefined }));
  assert.deepEqual(readSelfLinks(rule, 'private').separateNames, ['bo fixture']);
});

test('Gmail and Messenger join by a unique full name without a Sheet or opt-in', t => {
  const folder = tempFolder(t, 'contact-email-synthetic-');
  const museFile = path.join(folder, 'muse.private.json'), gmailFile = path.join(folder, 'gmail.json');
  const on = path.join(folder, 'on.json'), off = path.join(folder, 'off.json');
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'], records: [
      { chatType: 'one_to_one', reportedChatId: 'd1', participants: [{ name: 'Ada Fixture', id: null }], reportedLatestSentAt: now,
        nativeEvidenceVerified: false }] }));
  const sent = (to: string[]) => ({ timestamp: '2026-11-20T12:00:00.000Z', direction: 'sent', from: 'owner@example.com', to, cc: [], batch: 1 });
  fs.writeFileSync(gmailFile, JSON.stringify({ dataClass: 'private', source: 'email', account: 'owner@example.com', connector: 'synthetic',
    fields: [], excluded: [], providerIds: false, rawRows: 5, uniqueRows: 5,
    coverage: { start: '2026-11-12T08:00:00.000Z', end: now, completeness: 'partial', basis: 'synthetic' }, observations: [
      sent(['ada@example.com']), sent(['adafix+news@gmail.com']), sent(['bo@example.com']), sent(['me2@example.com']),
      { ...sent(['ada@example.com']), timestamp: '2026-11-21T12:00:00.000Z', cc: ['adafix@gmail.com'] }] }));
  const contacts = [
    { displayName: 'Ada Fixture', addresses: [{ type: 'email', value: 'Ada@Example.com' }, { type: 'email', value: 'ada.fix@gmail.com' }] },
    { displayName: 'Bo One', addresses: [{ type: 'email', value: 'bo@example.com' }] },
    { displayName: 'Bo Two', addresses: [{ type: 'email', value: 'bo@example.com' }] },
    { displayName: 'Owner  Fixture', addresses: [{ type: 'email', value: 'me2@example.com' }] }];
  saveOwnerNameRule('owner fixture', on, { now, sameName: { separateNames: ['Ada Fixture'] } });
  saveOwnerNameRule('owner fixture', off, { now });
  const model = (rule: string) => connectionModel({ observations: null, muse: [readGraphMuseFixture(museFile)],
    photos: null, timeZone: 'UTC', photoLinks: null, selfLinks: readSelfLinks(rule, 'private'),
    gmail: readGmailMetadata(gmailFile, 'private'), peopleLinks: null, contacts }).nodes;
  const joined = model(off);
  assert.deepEqual(joined.map(n => [n.label, n.platforms, n.chats.length]).sort(),
    [['Ada Fixture', ['messenger', 'gmail'], 4], ['bo@example.com', ['gmail'], 1]],
    'saved addresses join the chat entry by name, even when one email went to two of them; an address saved under two names stays unnamed; your own contact is hidden');
  assert.match(joined.find(n => n.label === 'Ada Fixture').identityNote, /unique full name/);
  assert.equal(joined.find(n => n.label === 'Ada Fixture').confirmed, undefined);
  const apart = model(on);
  assert.deepEqual(apart.map(n => [n.label, n.chats.length]).sort(), [['Ada Fixture', 1], ['Ada Fixture', 3], ['bo@example.com', 1]],
    'with this name marked separate, only addresses saved on one contact show together');
  assert.match(apart.find(n => n.platforms[0] === 'gmail' && n.label === 'Ada Fixture').identityNote, /named by the one contact/);
  const zed = path.join(folder, 'zed.json');
  updateNameRule(off, zed, { sameAs: ['Ada Fixture=ada@example.com'] }, 'private', now);
  const aliased = connectionModel({ observations: null, muse: [readGraphMuseFixture(museFile)], photos: null,
    timeZone: 'UTC', photoLinks: null, selfLinks: readSelfLinks(zed, 'private'),
    gmail: readGmailMetadata(gmailFile, 'private'), peopleLinks: null, contacts }).nodes;
  assert.deepEqual(aliased.map(n => [n.label, n.platforms, n.chats.length]).sort(),
    [['Ada Fixture', ['messenger', 'gmail'], 4], ['bo@example.com', ['gmail'], 1]], 'a same-as row naming an address joins that address');
  const gmail = readGmailMetadata(gmailFile, 'private');
  const fromHeaders = connectionModel({ observations: null, muse: [readGraphMuseFixture(museFile)], photos: null,
    timeZone: 'UTC', photoLinks: null, selfLinks: null, gmail, peopleLinks: null,
    gmailNames: { names: new Map([['ada@example.com', new Map([['ada fixture', 'Ada Fixture']])]]),
      inputDigest: 'synthetic', originalBytes: Buffer.from('synthetic') } }).nodes;
  assert.deepEqual(fromHeaders.filter(node => node.label === 'Ada Fixture').map(node => node.platforms.sort()),
    [['gmail', 'messenger']], 'a unique Gmail header name joins even with no directory or rule file');
});

test('owner same-as names combine people across chats and Gmail, hidden names start hidden, and rule updates are new files', t => {
  const folder = tempFolder(t, 'same-as-rule-synthetic-');
  const museFile = path.join(folder, 'muse.private.json'), base = path.join(folder, 'self.json'), gmailFile = path.join(folder, 'gmail.json');
  const record = (id: string, chatType: string, participants: { name: string; id: string | null }[]) =>
    ({ chatType, reportedChatId: id, participants, reportedLatestSentAt: now, nativeEvidenceVerified: false });
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'], records: [
      record('g1', 'group', [{ name: 'Owner Fixture', id: null }, { name: 'MikeyMike Fixture', id: null }, { name: 'Ada Fixture', id: null }]),
      record('d1', 'one_to_one', [{ name: 'Mike Fixture', id: null }]),
      record('g2', 'group', [{ name: 'Zed Alias', id: null }, { name: 'Zed Person', id: null }]),
      record('g3', 'group', [{ name: 'Ada Fixture', id: null }])] }));
  fs.writeFileSync(gmailFile, JSON.stringify({ dataClass: 'private', source: 'email', account: 'owner@example.com', connector: 'synthetic',
    fields: [], excluded: [], providerIds: false, rawRows: 1, uniqueRows: 1,
    coverage: { start: '2026-11-12T08:00:00.000Z', end: now, completeness: 'partial', basis: 'synthetic' }, observations: [
      { timestamp: '2026-11-20T12:00:00.000Z', direction: 'sent', from: 'owner@example.com', to: ['mike@example.com'], cc: [], batch: 1 }] }));
  saveOwnerNameRule('owner fixture', base, { now });
  const original = fs.readFileSync(base);
  const rule = path.join(folder, 'self-2.json');
  assert.deepEqual(Object.values(updateNameRule(base, rule, { sameAs: ['MikeyMike  Fixture=Mike Fixture', 'Mike@Example.com=Mike Fixture',
    'Zed Alias=Zed Person'], hide: ['ada fixture'] }, 'private', now)).slice(0, 2), [1, 3]);
  assert.deepEqual(fs.readFileSync(base), original, 'the earlier rule file is never rewritten');
  const muse = readGraphMuseFixture(museFile), gmail = readGmailMetadata(gmailFile, 'private');
  const model = connectionModel({ observations: null, muse: [muse], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: readSelfLinks(rule, 'private'), gmail });
  const mike = model.nodes.filter(n => /mike/i.test(n.label));
  assert.equal(mike.length, 1, 'only the names you listed join, with the rule for every other same name off');
  assert.deepEqual([mike[0].label, mike[0].platforms, mike[0].chats.length, mike[0].kind], ['Mike Fixture', ['messenger', 'gmail'], 3, 'direct']);
  assert.match(mike[0].identityNote, /you said these names are the same person/);
  assert.equal(mike[0].confirmed, undefined);
  const alone = connectionModel({ observations: null, muse: [], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: readSelfLinks(rule, 'private'), gmail }).nodes;
  assert.deepEqual(alone.map(n => [n.label, n.platforms]), [['Mike Fixture', ['gmail']]],
    'a same-as name with no other entry still shows under the name you gave it');
  assert.equal(model.nodes.filter(n => /zed/i.test(n.label)).length, 2, 'two people in one chat stay separate');
  assert.equal(model.sameAsUnjoined, 1);
  assert.match(connectionsPanel(model), /1 name kept separate because the details conflict/);
  const ada = model.nodes.filter(n => /ada/i.test(n.label));
  assert.deepEqual(ada.map(n => n.hidden), [true, true], 'hidden people stay in the data, marked hidden');
  const unchanged = path.join(folder, 'self-3.json');
  updateNameRule(rule, unchanged, { show: ['Ada Fixture'], notSame: ['zed alias'] }, 'private', now);
  const saved = JSON.parse(fs.readFileSync(unchanged, 'utf8'));
  assert.deepEqual([saved.hiddenNames, saved.sameAs.length, saved.ownerName], [undefined, 2, 'owner fixture']);
  const fail = (changes: Parameters<typeof updateNameRule>[2], pattern: RegExp) => {
    const target = path.join(folder, `fail-${Math.random()}.json`);
    assert.throws(() => updateNameRule(rule, target, changes, 'private', now), pattern);
    assert.equal(fs.existsSync(target), false, 'a rejected update leaves no file');
  };
  fail({ sameAs: ['Mike Fixture=Michael Fixture'] }, /without chains/);
  fail({ sameAs: ['Owner Fixture=Ada Fixture'] }, /your own name/);
  fail({ sameAs: ['Mike Fixture'] }, /Other name=Person name/);
  fail({ hide: ['Ada'], show: ['ada'] }, /both hidden and shown/);
  assert.throws(() => updateNameRule(rule, unchanged, { hide: ['Bo'] }, 'private', now), /new self links file/);
  const separate = path.join(folder, 'separate.json'), conflict = path.join(folder, 'conflict.json');
  saveOwnerNameRule('owner fixture', separate, { now, sameName: { separateNames: ['Mike Fixture'] } });
  assert.throws(() => updateNameRule(separate, conflict, { sameAs: ['MikeyMike Fixture=Mike Fixture'] }, 'private', now), /names kept separate/);
  const ruled = connectionModel({ observations: null, muse: [muse], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: Object.assign(readSelfLinks(rule, 'private'), { sameNamePeople: true, separateNames: [] }) });
  assert.deepEqual([ruled.nodes.filter(n => /mike/i.test(n.label)).length, ruled.nodes.filter(n => /ada/i.test(n.label)).length], [1, 2],
    'explicit aliases still join, but the old flag does not override namesake guards');
});

// `bystanders` adds a same-name Gmail namesake at a different address and an unrelated Messenger person.
// Without `savedAddress` the Sheet contact has no email and Gmail names both addresses only by header.
function sheetNicknameFixture(t: Parameters<typeof tempFolder>[0], nickname = 'Will Alder', bystanders = false, savedAddress = true,
  sharedAvatar = false, messengerAvatar = false, conflictingAvatar = false, matchingAvatar = false) {
  const folder = tempFolder(t, 'same-as-sheet-synthetic-');
  const base = path.join(folder, 'base.json'), rule = path.join(folder, 'confirmed.json'), removed = path.join(folder, 'removed.json');
  const full = 'William Alder', address = 'alder@example.invalid';
  saveOwnerNameRule('owner fixture', base, { now, dataClass: 'synthetic' });
  updateNameRule(base, rule, { sameAs: [`${nickname}=${full}`] }, 'synthetic', now);
  updateNameRule(rule, removed, { notSame: [nickname] }, 'synthetic', now);
  const bytes = syntheticPortrait([40, 100, 150]);
  const avatar = { file: photoName, digest: hash(bytes), bytes, key: 'fixture-avatar' };
  const avatarPhotos = new Map(messengerAvatar && !conflictingAvatar && !matchingAvatar ? [] : [['17', avatar]]);
  if (sharedAvatar) avatarPhotos.set('18', { ...avatar, key: '18' });
  const social = (source: MuseSource['source'], name: string, id: string | null, chatType = 'one_to_one'): MuseSource => ({
    source, retrievedAt: now, records: [{ chatType, reportedChatId: `${source}-fixture`,
      participants: [{ name, id }], reportedLatestSentAt: '2026-11-25T12:00:00Z' }]
  });
  const muse = [social('instagram', nickname, null), social('messenger', messengerAvatar ? full : nickname,
    messengerAvatar ? '1234567' : null), {
    ...social('groupme', full, '17', 'group'), avatarPhotos
  }];
  muse[2].records[0].groupName = 'Synthetic book club';
  if (sharedAvatar) {
    muse[2].records.push({ ...social('groupme', 'Robin Fixture', '18').records[0], reportedChatId: 'distinct-fixture' });
  }
  if (bystanders) muse[1].records.push({ chatType: 'one_to_one', reportedChatId: 'messenger-bystander',
    participants: [{ name: 'Bill Alder', id: null }], reportedLatestSentAt: '2026-11-22T12:00:00Z' });
  const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'synthetic',
    kind: 'google-sheets-contacts', spreadsheetId: 'fixture', selectedTab: 'Fixture', retrievedAt: now, asOf: now,
    tabs: [{ title: 'Fixture', values: [['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers',
      'Postal addresses', 'Source CSV rows', 'Household (review)'],
    ['sheet-fixture', full, [], savedAddress ? [{ label: 'Home', value: address }] : [], [], [], [], '']] }] })), 'synthetic', now);
  const { contacts } = snapshot, [{ sourceKey }] = contacts;
  const gmail = { account: 'owner@example.invalid', coverage: { start: '2026-11-01T00:00:00Z', end: now,
    completeness: 'partial', basis: 'Synthetic fixture' }, observations: [{ timestamp: '2026-11-24T12:00:00Z', direction: 'sent' as const,
    from: 'owner@example.invalid', to: [address], cc: [] as string[] }] };
  const namesake = 'walder@other.invalid';
  if (bystanders) gmail.observations.push({ timestamp: '2026-11-23T12:00:00Z', direction: 'sent' as const,
    from: 'owner@example.invalid', to: [namesake], cc: [] as string[] });
  const headerNames = [...bystanders ? [namesake] : [], ...savedAddress ? [] : [address]];
  const gmailNames = headerNames.length ? { names: new Map(headerNames.map(mail => [mail, new Map([[comparableName(full), full]])])),
    inputDigest: 'synthetic', originalBytes: Buffer.from('synthetic') } : null;
  const messengerBytes = matchingAvatar ? bytes : syntheticPortrait([60, 80, 90]);
  const build = (file: string, peopleLinks?: PeopleLinks, directory: SavedContact[] = contacts, exactIdentitiesOnly = false) => connectionModel({
    observations: null, muse, contacts: directory, gmail, gmailNames, timeZone: 'UTC', selfLinks: readSelfLinks(file, 'synthetic'),
    ...(messengerAvatar && { photos: { inputDigest: 'synthetic', photos: [{
      key: 'id:1234567', file: otherPhotoName, bytes: messengerBytes, digest: hash(messengerBytes)
    }] } }),
    peopleLinks, collectLinkEvidence: true, exactIdentitiesOnly
  });
  const review = (graph: ConnectionModel, file: string, peopleLinks?: PeopleLinks) => prepareLinkPeople({
    snapshot, peopleLinks, selfLinks: readSelfLinks(file, 'synthetic'), observations: null, gmail, gmailNames, googlePhotos: null,
    linkReviewEvidence: { contactsInputDigest: snapshot.inputDigest, gmailInputDigest: null,
      sheetIdentityFingerprint: snapshot.sheet.identityFingerprint, reviewEvidenceDigest: 'd'.repeat(64) },
    mailboxReviewRefs: new Set()
  }, graph);
  return { folder, base, rule, removed, full, nickname, sourceKey, snapshot, build, review, writeLinks: (name: string, value: ReturnType<typeof linkPeopleFile>) => {
    const file = path.join(folder, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(value));
    return readPeopleLinks(file, 'synthetic');
  } };
}

test('a name-linked GroupMe account still blocks its duplicate portrait on another account', t => {
  const { build, rule, full } = sheetNicknameFixture(t, undefined, false, true, true);
  const graph = build(rule);
  const sheetPerson = graph.nodes.find(node => node.label === full);
  const otherAccount = graph.nodes.find(node => node.label === 'Robin Fixture');
  assert.equal(sheetPerson?.photo, null);
  assert.equal(otherAccount?.photo, null);
  assert.equal(graph.photoCoverage.duplicatePortraitFiles, 1);
});

test('an obvious full-name Sheet join retains an account-bound Messenger portrait', t => {
  const { build, base, full, sourceKey } = sheetNicknameFixture(t, 'Will Alder', false, true, false, true);
  const graph = build(base);
  const node = graph.nodes.find(person => person.label === full);
  assert.equal(node?.sheetContactKey, sourceKey);
  assert.ok(node.inferredSheetLink);
  assert.equal(node.photo, otherPhotoName);
  assert.equal(node.photoSource, 'facebook');
  assert.equal(graph.photoCoverage.byRing.find(ring => ring.id === node.ring)?.withPhoto, 1);
});

test('an obvious join with different source-account portraits withholds both', t => {
  const { build, base, full } = sheetNicknameFixture(t, 'Will Alder', false, true, false, true, true);
  const graph = build(base);
  const node = graph.nodes.find(person => person.label === full);
  assert.ok(node?.inferredSheetLink);
  assert.equal(node.photo, null);
  assert.equal(graph.photoCoverage.byRing.find(ring => ring.id === node.ring)?.withPhoto, 0);
});

test('an obvious join does not resolve a shared portrait on separate source accounts', t => {
  const { build, base, full } = sheetNicknameFixture(t, 'Will Alder', false, true, false, true, false, true);
  const graph = build(base);
  const node = graph.nodes.find(person => person.label === full);
  assert.ok(node?.inferredSheetLink);
  assert.ok(node.platforms.includes('messenger') && node.platforms.includes('groupme'));
  assert.equal(node.photo, null);
  assert.equal(graph.photoCoverage.duplicatePortraitFiles, 2);
});

test('an obvious Sheet nickname joins every source automatically without turning group activity into direct activity', t => {
  const { folder, base, rule, removed, full, nickname, sourceKey, snapshot, build, review } = sheetNicknameFixture(t);
  const before = build(base);
  const joined = (graph: ConnectionModel) => {
    assert.equal(graph.nodes.length, 1);
    const [person] = graph.nodes;
    assert.deepEqual([person.label, person.sheetContactKey, person.platforms.slice().sort(), person.lastActivity],
      [full, sourceKey, ['gmail', 'groupme', 'instagram', 'messenger'], '2026-11-25']);
    assert.deepEqual(person.chats, graph.chats.map(chat => chat.id));
    assert.ok(graph.chats.every(chat => chat.members.length === 1 && chat.members[0] === person.id));
    assert.equal(graph.groups.length, 1);
    assert.equal(graph.chats.find(chat => chat.platform === 'groupme').kind, 'group');
    const { contactsByChat } = indexDirectContacts(snapshot, graph, null);
    assert.deepEqual([...contactsByChat].map(([id, contact]) => [graph.chats.find(chat => chat.id === id).platform, contact.sourceKey]).sort(),
      ['gmail', 'instagram', 'messenger'].map(source => [source, sourceKey]));
  };
  joined(before);
  assert.equal(before.nodes[0].autoJoinReason, 'nickname');
  assert.equal(before.nameMatches.byReason.nickname, 1);
  const ruled = build(rule);
  joined(ruled);
  assert.equal(ruled.nodes[0].photo, photoName, 'the portrait still comes from the joined GroupMe account ID');
  assert.deepEqual(build(removed).nodes, build(base).nodes, 'removing the rule restores the original joins');
  assert.deepEqual(build(rule, undefined, undefined, true).nodes, build(base, undefined, undefined, true).nodes,
    'the exact-only identity graph ignores name rules');

  const writeLinks = (name: string, value: ReturnType<typeof linkPeopleFile>) => {
    const file = path.join(folder, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(value));
    return readPeopleLinks(file, 'synthetic');
  };
  const draft = review(before, base), row = draft.rows.find(row => row.label === full);
  assert.deepEqual(row.autoJoin, { reason: 'nickname', name: 'Will Alder', text: 'Will is a nickname for William, same last name' });
  assert.ok(row.choices.some(choice => !choice.blocked), 'the automatic join has a separation choice');
  assert.equal(pendingLinkSuggestions(draft).suggested, 0, 'an automatic join is listed but is not pending');
  const pages = renderWorkspace({ snapshot, graph: before, observations: null, suggestions: [],
    linkPeopleIds: linkPeopleQueueRows(draft.rows).map(row => row.id), linkPeopleCount: pendingLinkSuggestions(draft).suggested });
  for (const page of ['connections', 'people'] as const) assert.doesNotMatch(pages[page], /links need a look/);
  assert.equal(linkPeopleQueueRows(draft.rows).some(candidate => candidate.id === row.id), false, 'automatic joins are not in the question queue');
  const rejected = writeLinks('separated', linkPeopleFile(draft, [{ person: row.key, contact: sourceKey, kind: 'rejected' }], now));
  assert.deepEqual(rejected.people, []);
  const apart = build(rule, rejected);
  assert.equal(apart.sameAsUnjoined, 1);
  assert.deepEqual(apart.nodes.filter(node => node.sheetContactKey === sourceKey).map(node => node.platforms.slice().sort()), [['gmail', 'groupme']],
    'the exact-name GroupMe join stays when the nickname join is undone');
  assert.ok(apart.nodes.some(node => node.label === nickname && node.platforms.length === 2));
  assert.deepEqual(build(base, rejected).nodes, apart.nodes, 'the saved rejection also prevents the nickname rule from rejoining the sources');
  const ruleReview = review(ruled, rule), ruleRow = ruleReview.rows.find(row => row.label === full);
  assert.equal(ruleRow.confirmedMatch, 'rule');
  assert.equal(linkPeopleQueueRows(ruleReview.rows).some(candidate => candidate.id === ruleRow.id), false,
    'name-rule links are not in the question queue');
  const rejectedRule = writeLinks('rejected-rule', linkPeopleFile(ruleReview,
    [{ person: ruleRow.key, contact: sourceKey, kind: 'rejected' }], now));
  assert.deepEqual(build(rule, rejectedRule).nodes.filter(node => node.sheetContactKey === sourceKey).map(node => node.platforms), [['gmail']],
    'a rule can be rejected without a prior manual link');

  const { contacts } = snapshot;
  const otherContact: SavedContact = { ...contacts[0], displayName: nickname, sourceKey: 'another-fixture', addresses: [] };
  const distinct = build(rule, undefined, [...contacts, otherContact]);
  assert.equal(distinct.sameAsUnjoined, 1);
  assert.deepEqual(distinct.nodes.map(node => node.sheetContactKey).sort(), ['another-fixture', sourceKey].sort());
});

test('confirmed names keep a namesake with a different email apart and honor only rejections of the joined people', t => {
  const { base, rule, full, sourceKey, build, review, writeLinks } = sheetNicknameFixture(t, 'Will Alder', true);
  const people = (graph: ConnectionModel) => graph.nodes.map(node =>
    [node.label, node.sheetContactKey ?? null, node.platforms.slice().sort().join('+')]).sort((a, b) => String(a).localeCompare(String(b)));
  const ruled = build(rule);
  const expected = [['Bill Alder', null, 'messenger'], [full, null, 'gmail'],
    [full, sourceKey, 'gmail+groupme+instagram+messenger']];
  assert.deepEqual(people(ruled), expected, 'the namesake at another address is not absorbed');
  assert.equal(ruled.sameAsUnjoined, 0);
  const sheetNode = ruled.nodes.find(node => node.sheetContactKey === sourceKey);
  const namesake = ruled.nodes.find(node => node.label === full && !node.sheetContactKey);
  assert.equal(sheetNode.sheetAddressKeys.length, 1);
  assert.ok(namesake.addressKeys.length === 1 && namesake.addressKeys[0] !== sheetNode.sheetAddressKeys[0] &&
    namesake.addressKeys[0].startsWith('email:'), 'the browser can see the conflict without raw addresses');

  const draft = review(build(base), base), bystander = draft.rows.find(row => row.label === 'Bill Alder');
  const rejected = writeLinks('bystander', linkPeopleFile(draft, [{ person: bystander.key, contact: sourceKey, kind: 'rejected' }], now));
  const withRejection = build(rule, rejected);
  assert.deepEqual(people(withRejection), expected, 'rejecting another person does not block the confirmed names');
  assert.equal(withRejection.sameAsUnjoined, 0);
  assert.deepEqual(withRejection.nodes.find(node => node.label === 'Bill Alder').rejectedSheetLinks, [sourceKey]);
  assert.deepEqual(withRejection.rejectedSheetLinks, []);

  const stale = writeLinks('stale', { ...linkPeopleFile(draft, [], now), rejections: [{ person: 'f'.repeat(64), contact: sourceKey }] });
  assert.deepEqual(people(build(rule, stale)), expected, 'an unplaced stable rejection does not veto the entire contact');
  const held = build(rule, { ...stale, stableReview: undefined });
  assert.equal(held.sameAsUnjoined, 1, 'v3 replay still honors an unplaced rejection under its original rules');
  assert.deepEqual(held.rejectedSheetLinks, [sourceKey]);
});

test('confirmed names keep apart entries whose emails conflict when the Sheet contact has no saved email', t => {
  const { folder, base, rule, full, sourceKey, build, review, writeLinks } = sheetNicknameFixture(t, 'Will Alder', true, false);
  const people = (graph: ConnectionModel) => graph.nodes.map(node =>
    [node.label, node.sheetContactKey ?? null, node.platforms.slice().sort().join('+')]).sort((a, b) => String(a).localeCompare(String(b)));
  assert.deepEqual(people(build(rule)), [['Bill Alder', null, 'messenger'], [full, null, 'gmail'], [full, null, 'gmail'],
    [full, sourceKey, 'groupme+instagram+messenger']], 'two different unsaved addresses are not both this person');

  const draft = review(build(base), base);
  const mailbox = draft.rows.find(row => JSON.stringify(row).includes('alder@example.invalid') && !JSON.stringify(row).includes('walder@'));
  assert.ok(mailbox, 'Link people offers the synthetic mailbox');
  const confirmed = writeLinks('mailbox', linkPeopleFile(draft, [{ person: mailbox.key, contact: sourceKey, kind: 'confirmed' }], now));
  assert.deepEqual(people(build(rule, confirmed)), [['Bill Alder', null, 'messenger'], [full, null, 'gmail'],
    [full, sourceKey, 'gmail+groupme+instagram+messenger']], 'a namesake at another address stays apart from the confirmed mailbox');

  const addressRule = path.join(folder, 'address-rule.json');
  updateNameRule(base, addressRule, { sameAs: [`Will Alder=${full}`, `alder@example.invalid=${full}`] }, 'synthetic', now);
  assert.deepEqual(people(build(addressRule)), [['Bill Alder', null, 'messenger'], [full, null, 'gmail'],
    [full, sourceKey, 'gmail+groupme+instagram+messenger']], 'a namesake at another address stays apart from an address named in the rule');
});

test('Link people confirms a short nickname across entries not pinned in the approval', t => {
  const { folder, base, nickname, sourceKey, build, review } = sheetNicknameFixture(t, 'Will');
  const before = build(base);
  const draft = review(before, base), candidates = draft.rows.filter(row => row.label === nickname);
  assert.equal(candidates.length, 2);
  const file = path.join(folder, 'reviewed.json');
  fs.writeFileSync(file, JSON.stringify(linkPeopleFile(draft,
    [{ person: candidates[0].key, contact: sourceKey, kind: 'confirmed' }], now)));
  const links = readPeopleLinks(file, 'synthetic');
  const [person] = links.people;
  assert.equal(person.members.length, 2, 'the approval pins just the Sheet contact and the selected source');
  assert.deepEqual(build(base, links).nodes.map(node => [node.sheetContactKey, node.platforms.slice().sort()]),
    [[sourceKey, ['gmail', 'groupme', 'instagram', 'messenger']]]);
});

test('Connections does not combine unchosen namesakes when picking from a Sheet contact', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const { folder, base, full, nickname, sourceKey, snapshot, build } = sheetNicknameFixture(t, 'Will');
  const graph = build(base);
  const anchor = graph.nodes.find(node => node.sheetContactKey === sourceKey);
  const namesakes = graph.nodes.filter(node => node.label === nickname);
  assert.ok(anchor?.editKey);
  assert.equal(namesakes.length, 2);
  const pages = [false, true].map(distinctKeys => {
    const nodes = graph.nodes.map(node => namesakes.includes(node)
      ? { ...node, label: full, editLabel: distinctKeys && node === namesakes[0] ? 'namesake@example.invalid' : undefined }
      : node);
    const page = path.join(folder, `same-name-${distinctKeys}.html`);
    fs.writeFileSync(page, renderDashboard({ graph: { ...graph, nodes }, snapshot, observations: null, suggestions: [] }));
    return pathToFileURL(page).href;
  });
  runChecks(path.join(folder, 'same-name-browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px';
const pages=${JSON.stringify(pages)},checks={};
let index=0;
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow;
const node=id=>doc.querySelector('[data-network-node="'+id+'"]');
const anchor=${JSON.stringify(anchor.id)},namesakes=${JSON.stringify(namesakes.map(person => person.id))};
node(anchor).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
doc.getElementById('connection-person-tools').open=true;
const input=doc.getElementById('connection-same'),enabled=!input.disabled;
input.value=${JSON.stringify(full)};input.dispatchEvent(new win.Event('input'));
doc.querySelector('#connection-same-options [data-choice="'+namesakes[0]+'"]').click();
const note=doc.getElementById('combine-note');
checks['case '+index]=enabled&&!note.hidden&&note.textContent==='Not combined: more than one person has that name.'&&
  [anchor,...namesakes].every(id=>node(id))&&doc.getElementById('connection-separate').hidden;
if(++index===pages.length)finishBrowserCheck(checks);
else frame.src=pages[index];
};
frame.src=pages[0];document.body.append(frame);`);
});

test('Connections joins all copies of a confirmed Sheet nickname and separates them again', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const { folder, base, full, nickname, sourceKey, snapshot, build, review, writeLinks } = sheetNicknameFixture(t, 'Will', true);
  const draft = review(build(base), base), bystander = draft.rows.find(row => row.label === 'Bill Alder');
  const links = writeLinks('bystander', linkPeopleFile(draft, [{ person: bystander.key, contact: sourceKey, kind: 'rejected' }], now));
  const graph = build(base, links), anchor = graph.nodes.find(node => node.sheetContactKey === sourceKey);
  const aliases = graph.nodes.filter(node => node.label === nickname);
  assert.equal(aliases.length, 2, 'a short name alone does not join two source entries');
  const apart = graph.nodes.filter(node => node.label === 'Bill Alder').concat(graph.nodes.filter(node =>
    node.label === full && !node.sheetContactKey && node.platforms.join() === 'gmail')).map(node => node.id);
  assert.equal(apart.length, 2);
  const page = path.join(folder, 'connections.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(page, renderDashboard({ graph, snapshot, observations: null, suggestions: [] }));
  // Synthetic digests: two "Will" entries on different phones are namesakes, not the confirmed person.
  const conflicted = path.join(folder, 'conflicted.html');
  fs.writeFileSync(conflicted, renderDashboard({ graph: { ...graph, nodes: graph.nodes.map(node => node.label !== nickname ? node :
    { ...node, addressKeys: [`phone:${node.id === aliases[0].id ? 'a' : 'b'}`.padEnd(22, '0')] }) }, snapshot, observations: null, suggestions: [] }));
  // A second synthetic Sheet contact with the same full name must not block the owner's own pick.
  const twin = path.join(folder, 'twin.html');
  fs.writeFileSync(twin, renderDashboard({ graph: { ...graph, nodes: [...graph.nodes, { ...anchor, id: 'twin-synthetic', sheetContactKey: 'sheet:twin-synthetic', editKey: 'twin-synthetic' },
    { ...graph.nodes.find(node => node.id === apart[1]), id: 'loose-synthetic', addressKeys: undefined }] }, snapshot, observations: null, suggestions: [] }));
  // A same-named Sheet contact with no activity has no node, so the model flags the shared name for the browser.
  const shared = build(base, links, [...snapshot.contacts, { ...snapshot.contacts[0], sourceKey: 'sheet-twin-synthetic', addresses: [] }]);
  const sharedAnchor = shared.nodes.find(node => node.sheetContactKey === sourceKey);
  assert.equal(sharedAnchor.sharedName, true);
  assert.equal(anchor.sharedName, undefined);
  const nodeless = path.join(folder, 'nodeless.html');
  fs.writeFileSync(nodeless, renderDashboard({ graph: { ...graph, nodes: [...graph.nodes.map(node => node === anchor ? { ...node, sharedName: true as const } : node),
    { ...graph.nodes.find(node => node.id === apart[1]), id: 'loose-synthetic', addressKeys: undefined }] }, snapshot, observations: null, suggestions: [] }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px';
const anchor=${JSON.stringify(anchor.id)},aliasIds=${JSON.stringify(aliases.map(node => node.id))},apart=${JSON.stringify(apart)};
const checks={};
const pick=doc=>{const win=frame.contentWindow,node=id=>doc.querySelector('[data-network-node="'+id+'"]');
node(anchor).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
doc.getElementById('connection-person-tools').open=true;
const same=doc.getElementById('connection-same');same.value=${JSON.stringify(nickname)};
same.dispatchEvent(new win.Event('input'));
doc.querySelector('#connection-same-options [data-choice="'+aliasIds[0]+'"]').click();
return node;};
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,node=pick(doc);
const click=id=>node(id).dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
const joined=[anchor,...aliasIds].filter(id=>node(id));
checks.onePerson=joined.length===1&&doc.getElementById('connection-name').textContent.includes(${JSON.stringify(anchor.label)});
checks.groupUnchanged=!!doc.querySelector('.gn-thread[data-network-node]');
checks.othersApart=apart.every(id=>node(id));
click(joined[0]);
doc.getElementById('connection-separate').click();
checks.separate=[anchor,...aliasIds].every(id=>node(id));
const [bill,namesake]=apart;click(namesake);
doc.getElementById('connection-person-tools').open=true;
const same=doc.getElementById('connection-same');same.value='Bill Alder';same.dispatchEvent(new win.Event('input'));
doc.querySelector('#connection-same-options [data-choice="'+bill+'"]').click();
checks.namesakeCombinesWithoutSheet=[bill,namesake].filter(id=>node(id)).length===1&&!!node(anchor);
frame.onload=()=>{
const node=pick(frame.contentDocument);
checks.conflictingNamesakesApart=[anchor,...aliasIds].every(id=>node(id));
frame.onload=()=>{
const node=pick(frame.contentDocument);
checks.twinSheetApart=[anchor,...aliasIds].filter(id=>node(id)).length===1&&!!node('twin-synthetic')&&!!node('loose-synthetic');
frame.onload=()=>{
// The saved pick replays on load: the confirmed entries join, the unpicked namesake stays apart.
const d=frame.contentDocument,node=id=>d.querySelector('[data-network-node="'+id+'"]');
checks.nodelessTwinApart=[anchor,...aliasIds].filter(id=>node(id)).length===1&&!!node('loose-synthetic');
document.getElementById('result').textContent=JSON.stringify(checks);
};
frame.src=${JSON.stringify(pathToFileURL(nodeless).href)};
};
frame.src=${JSON.stringify(pathToFileURL(twin).href)};
};
frame.src=${JSON.stringify(pathToFileURL(conflicted).href)};
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);`);
});

test('businesses come from Google Contacts first, then the name rule, and unnamed automated addresses are businesses', t => {
  const folder = tempFolder(t, 'business-synthetic-');
  const museFile = path.join(folder, 'muse.private.json'), gmailFile = path.join(folder, 'gmail.json'), base = path.join(folder, 'self.json');
  fs.writeFileSync(museFile, JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'muse-reported-chat-recency', source: 'messenger',
    retrievedAt: now, requestedPeriod: 'last 14 days', coverage: 'partial', gaps: ['Synthetic gap'], records: [
      { chatType: 'one_to_one', reportedChatId: 'd1', participants: [{ name: 'Cafe Fixture', id: null }], reportedLatestSentAt: now,
        nativeEvidenceVerified: false }] }));
  const to = ['shop@acme.example', 'orders@ink.example', 'deals@news.brand.example', 'bo@example.com', 'help@friend.example',
    'info@rule.example', 'noreply@kept.example', 'alex@mail.com', 'sam@mail.school.edu', 'deals@mail.shop.example',
    'bounce-1@bounces.amazonses.com', 'mailer-daemon@googlemail.example'];
  fs.writeFileSync(gmailFile, JSON.stringify({ dataClass: 'private', source: 'email', account: 'owner@example.com', connector: 'synthetic',
    fields: [], excluded: [], providerIds: false, rawRows: 1, uniqueRows: 1,
    coverage: { start: '2026-11-12T08:00:00.000Z', end: now, completeness: 'partial', basis: 'synthetic' }, observations: [
      { timestamp: '2026-11-20T12:00:00.000Z', direction: 'sent', from: 'owner@example.com', to, cc: [], batch: 1 }] }));
  const contacts = [
    { displayName: 'Acme Store', addresses: [{ type: 'email', value: 'Shop@Acme.example' }], business: 'label' as const },
    { displayName: 'Bo Person', addresses: [{ type: 'email', value: 'bo@example.com' }] },
    { displayName: 'Helpful Friend', addresses: [{ type: 'email', value: 'help@friend.example' }] }];
  saveOwnerNameRule('owner fixture', base, { now });
  const rule = path.join(folder, 'self-2.json');
  assert.deepEqual(Object.values(updateNameRule(base, rule, { business: ['Cafe Fixture', 'info@rule.example', 'cafe fixture'],
    person: ['noreply@kept.example', 'Acme Store'] }, 'private', now)).slice(0, 4), [0, 0, 2, 2]);
  const model = (file: string) => Object.fromEntries(connectionModel({ observations: null,
    muse: [readGraphMuseFixture(museFile)], photos: null, timeZone: 'UTC', photoLinks: null,
    selfLinks: readSelfLinks(file, 'private'), gmail: readGmailMetadata(gmailFile, 'private'), peopleLinks: null,
    contacts }).nodes.map(n => [n.label, n.business ?? null]));
  assert.deepEqual(model(rule), { 'Cafe Fixture': 'rule', 'Acme Store': 'contacts', 'orders@ink.example': 'automated',
    'deals@news.brand.example': 'automated', 'Bo Person': null, 'Helpful Friend': null, 'info@rule.example': 'rule',
    'noreply@kept.example': null, 'alex@mail.com': null, 'sam@mail.school.edu': null, 'deals@mail.shop.example': 'automated',
    'bounce-1@bounces.amazonses.com': 'automated', 'mailer-daemon@googlemail.example': 'automated' },
  'the Contacts label wins over a person mark; marks beat guesses; a saved contact name, a consumer provider or a school is never guessed');
  const moved = path.join(folder, 'self-3.json');
  updateNameRule(rule, moved, { person: ['CAFE  fixture'] }, 'private', now);
  const saved = JSON.parse(fs.readFileSync(moved, 'utf8'));
  assert.deepEqual([saved.businessNames, saved.personNames], [['info@rule.example'], ['noreply@kept.example', 'Acme Store', 'CAFE fixture']]);
  assert.equal(model(moved)['Cafe Fixture'], null, 'marking a name as a person takes it off the business list');
  const target = path.join(folder, 'conflict.json');
  assert.throws(() => updateNameRule(rule, target, { business: ['Bo'], person: ['bo'] }, 'private', now), /both a business and a person/);
  assert.equal(fs.existsSync(target), false);
  const overlap = path.join(folder, 'overlap.json');
  fs.writeFileSync(overlap, JSON.stringify({ ...saved, businessNames: ['Bo'], personNames: ['bo'] }));
  assert.throws(() => readSelfLinks(overlap, 'private'), /no name can be both/);
  const page = connectionsPanel(connectionModel({ observations: null, muse: [], photos: null, timeZone: 'UTC',
    photoLinks: null, selfLinks: null, gmail: readGmailMetadata(gmailFile, 'private'), peopleLinks: null, contacts }));
  assert.match(page, /id="business-filter"><span>Show businesses/);
  assert.doesNotMatch(page, /id="business-filter" checked/, 'businesses start filtered out');
});

test('a confirmed person never carries two different photos', () => {
  const other = `profile-photo-${'b'.repeat(64)}.png`;
  const twoPhotos = { inputDigest: 'x', photos: [...photos.photos, { key: 'user:other.fixture', file: other, bytes: png, digest: hash(png) }] };
  const member = (chat: string) => ({ source: 'messenger' as const, reportedChatId: chat, participantIndex: 1, participantName: '<b>Ada</b> Fixture' });
  const people = { people: [{ displayName: 'Ada Fixture', members: [member('direct'), member('group')] }] };
  assert.equal(connectionModel({ observations: null, muse: [muse()], photos, timeZone: 'UTC', photoLinks: null,
    selfLinks: null, gmail: null, peopleLinks: people }).nodes.filter(n => /Ada/.test(n.label)).length, 1);
  assert.throws(() => connectionModel({ observations: null, muse: [muse()], photos: twoPhotos, timeZone: 'UTC',
    photoLinks: null, selfLinks: null, gmail: null, peopleLinks: people }), /different photos/);
  const sameName = Object.assign(new Map<string, string>(), { sameNamePeople: true, separateNames: [] });
  assert.equal(connectionModel({ observations: null, muse: [muse()], photos: twoPhotos, timeZone: 'UTC',
    photoLinks: null, selfLinks: sameName }).nodes.filter(n => /Ada/.test(n.label)).length, 2,
    'the same-name rule keeps different reported profiles and photos apart instead of failing');
  const chain = (rows: [string, string, string | null][]) => ({ source: 'messenger' as const, retrievedAt: now, gaps: ['Synthetic gap'],
    records: rows.map(([chat, name, id]) => ({ chatType: 'group' as const, reportedChatId: chat, reportedLatestSentAt: now,
      nativeEvidenceVerified: false as const, participants: [{ name, id }] })) });
  const otherBytes = Buffer.concat([png, Buffer.from('second fictional photo')]);
  const two = { inputDigest: 'x', photos: [{ key: 'user:one.fixture', file: photoName, bytes: png, digest: hash(png) },
    { key: 'user:two.fixture', file: other, bytes: otherBytes, digest: hash(otherBytes) }] };
  const contacts = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\nAda Fixture,other@example.invalid\n'), 'synthetic', now).contacts;
  const reviewed: PeopleLinks['people'][number] = { displayName: 'Ada Fixture', members: [
    { source: 'google-contacts' as const, sourceKey: contacts[0].sourceKey },
    { source: 'messenger' as const, reportedChatId: 'one', participantIndex: 0, participantName: 'Ada' }] };
  const separateChats = chain([['one', 'Ada', null], ['two', 'other@example.invalid', null]]);
  const dropped: string[] = [];
  const refreshed = connectionModel({ observations: null, timeZone: 'UTC', contacts, muse: [separateChats], photos: two, peopleLinks: { people: [reviewed] },
    photoLinks: new Map([[participantApprovalKey('messenger', 'one', 'Ada', 0), { name: 'Ada', key: 'user:one.fixture' }],
      [participantApprovalKey('messenger', 'two', 'other@example.invalid', 0), { name: 'other@example.invalid', key: 'user:two.fixture' }]]) },
  { onSheetConflict: person => { dropped.push(person.displayName); } });
  assert.deepEqual(dropped, ['Ada Fixture']);
  assert.deepEqual(refreshed.nodes.map(node => node.photo).filter(Boolean).sort(), [photoName, other].sort());
  const separateContacts = projectGoogleCSV(Buffer.from(
    'Name,E-mail 1 - Value\nAda Fixture,ada@example.invalid\nOther Fixture,other@example.invalid\n'), 'synthetic', now)
    .contacts.map((contact): SavedContact => ({ ...contact, sheet: { householdId: null } }));
  const sharedProfile = chain([['one', 'Ada', '12345'], ['two', 'other@example.invalid', '12345']]);
  const droppedProfile: string[] = [];
  connectionModel({ observations: null, timeZone: 'UTC', contacts: separateContacts, muse: [sharedProfile],
    peopleLinks: { people: [{ ...reviewed, members: [{ source: 'google-contacts', sourceKey: separateContacts[0].sourceKey },
      reviewed.members[1]] }] } },
  { onSheetConflict: person => { droppedProfile.push(person.displayName); } });
  assert.deepEqual(droppedProfile, ['Ada Fixture']);
  const viaPhoto = chain([['c1', 'Ada', null], ['c2', 'Ada', 'https://www.facebook.com/one.fixture'],
    ['c3', 'Ada L', 'https://www.facebook.com/one.fixture'], ['c4', 'Ada L', null]]);
  const photoLink = new Map([[participantApprovalKey('messenger', 'c4', 'Ada L', 0), { name: 'Ada L', key: 'user:two.fixture' }]]);
  assert.deepEqual(connectionModel({ observations: null, muse: [viaPhoto], photos: two, timeZone: 'UTC',
    photoLinks: photoLink, selfLinks: sameName }).nodes.map(n => n.chats.length).sort(), [1, 1, 2],
    'a first-name match cannot bridge distinct photo pairings through a shared profile');
  const viaLink = chain([['d1', 'Ada', null], ['d2', 'Ada', '33333'], ['d3', 'Ada L', null],
    ['d4', 'Ada L', 'https://www.facebook.com/other.fixture']]);
  const shared = new Map([[participantApprovalKey('messenger', 'd1', 'Ada', 0), { name: 'Ada', key: 'user:pp.fixture' }],
    [participantApprovalKey('messenger', 'd3', 'Ada L', 0), { name: 'Ada L', key: 'user:pp.fixture' }]]);
  assert.deepEqual(connectionModel({ observations: null, muse: [viaLink], photos: null, timeZone: 'UTC',
    photoLinks: shared, selfLinks: sameName }).nodes.map(n => n.chats.length).sort(), [1, 1, 2],
    'a full-name match cannot override a distinct username in a confirmed pairing');
});

test('dense Connections selection paints the header first and only fills the latest person', async t => {
  if (!findBrowser()) return t.skip('No Chromium browser found.');
  const dashboard = path.join(tempFolder(t, 'connections-picker-scale-synthetic-'), 'dashboard.html');
  const nodes = Array.from({ length: 700 }, (_, i): GraphNode => ({
    id: `person-${i}`, label: `Fixture ${i}`, initials: 'F', kind: 'direct',
    ring: i % 2 ? 'today' : 'week', ringLabel: '', lastActivity: i % 2 ? '2026-11-26' : '2026-11-23',
    lastNote: '', platforms: ['messenger'], platformLabels: ['Messenger'], chats: [], photo: null, identityNote: ''
  }));
  const chats = Array.from({ length: nodes.length + 24 }, (_, i): GraphChat => {
    const node = nodes[Math.max(0, i - 24)], id = `chat-${i}`;
    node.chats.push(id);
    return { id, platform: 'messenger', kind: 'one-to-one', label: `Messenger one-to-one chat ${i}`,
      latest: node.lastActivity, asOf: '2026-11-26', members: [node.id] };
  });
  const graph: ConnectionModel = { nodes, chats, groups: [], linkedPhotos: [], selfIdentified: true, selfHidden: 0,
    timeZone: 'UTC', asOf: '2026-11-26' };
  const snapshot = projectGoogleCSV(Buffer.from('Name\nSynthetic Directory\n'), 'synthetic', now);
  fs.writeFileSync(dashboard, renderDashboard({ graph, snapshot, observations: null, suggestions: [] }));
  type Measured = { marks: number; initial: number; header: boolean; complete: number; latest: boolean;
    denseComplete: number; dense: boolean; sameMark: boolean; longest: number };
  const fast = (m: Measured) => m.initial <= 100 && m.complete <= 300 && m.longest <= 100 && m.denseComplete <= 300;
  await withBrowser(async browser => {
    // Required CI runs four test files at once, several with their own browser. On hosted Windows runners the
    // first selection takes 50-82 ms alone but 100-122 ms in about one sample in four under that load, sometimes
    // twice in a row. Load only adds time, so after a short pause a missed sample is measured again on a fresh
    // page; every sample keeps the same budgets and is reported.
    const samples: Measured[] = [];
    for (let attempt = 0; attempt < 5 && !samples.some(fast); attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 250));
      const { targetId, sessionId } = await openPage(browser, pathToFileURL(dashboard).href, 1280, 900);
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate', {
        returnByValue: true, awaitPromise: true, expression: `(async()=>{
const doc=document,frame=()=>new Promise(requestAnimationFrame);
const name=doc.getElementById('connection-name');
const detail=doc.getElementById('connection-detail'),content=doc.getElementById('connection-content');
const node=id=>doc.querySelector('[data-network-node="'+id+'"]');
const click=id=>node(id).dispatchEvent(new MouseEvent('click',{bubbles:true}));
const fill=async()=>{for(let i=0;i<12&&detail.hasAttribute('aria-busy');i++)await frame();};
await frame();await frame();
const tasks=[];
const observer=new PerformanceObserver(list=>tasks.push(...list.getEntries()));
observer.observe({type:'longtask'});
const originalMark=node('person-502');
const started=performance.now();
click('person-0');
const initial=await frame()-started;
const header=name.textContent==='Fixture 0'&&!!doc.querySelector('#connection-avatar .avatar')&&
doc.getElementById('connection-platforms').textContent==='Messenger'&&content.hidden;
click('person-502');
const switched=performance.now();
await fill();
const complete=performance.now()-switched;
const latest=name.textContent==='Fixture 502'&&!detail.hasAttribute('aria-busy')&&
doc.querySelectorAll('#connection-chats li').length===1;
const denseStarted=performance.now();
click('person-0');await fill();
const denseComplete=performance.now()-denseStarted;
const dense=name.textContent==='Fixture 0'&&!detail.hasAttribute('aria-busy')&&
doc.querySelectorAll('#connection-chats li').length===25;
await frame();await new Promise(resolve=>setTimeout(resolve,0));
tasks.push(...observer.takeRecords());observer.disconnect();
return {marks:doc.querySelectorAll('[data-network-node]').length,initial,header,complete,latest,
denseComplete,dense,sameMark:node('person-502')===originalMark,
longest:Math.max(0,...tasks.filter(task=>task.startTime>=started-2).map(task=>task.duration))};
})()`
      }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      const measured = result.value as Measured;
      t.diagnostic(JSON.stringify(measured));
      assert.equal(measured.marks, 701);
      assert.ok(measured.header && measured.latest && measured.dense && measured.sameMark, JSON.stringify(measured));
      samples.push(measured);
      await browser.send('Target.closeTarget', { targetId });
    }
    assert.ok(samples.some(fast), JSON.stringify(samples));
  });
});

test('a latest-only Messenger group dates its members and rings count back from the build day', () => {
  const slot = (name: string) => ({ id: null as string | null, name });
  const muse: GraphRecency[] = [{ source: 'messenger', retrievedAt: '2026-11-13T12:00:00.000Z', gaps: ['Synthetic gap'], records: [
    { chatType: 'group', reportedChatId: 'fixture-investing', groupName: 'Fixture Investing',
      reportedLatestSentAt: '2026-11-13T12:00:00.000Z', nativeEvidenceVerified: false,
      participants: [slot('Ann Fixture'), slot('Bo Fixture'), slot('Cy Fixture')] },
    { chatType: 'group', reportedChatId: 'fixture-today', groupName: 'Fixture Today',
      reportedLatestSentAt: '2026-12-21T11:00:00.000Z', nativeEvidenceVerified: false,
      participants: [slot('Dee Fixture'), slot('Eli Fixture')] },
    { chatType: 'group', reportedChatId: 'fixture-future', groupName: 'Fixture Future',
      reportedLatestSentAt: '2026-12-21T13:00:00.000Z', nativeEvidenceVerified: false,
      participants: [slot('Ann Fixture'), slot('Fay Fixture')] }] },
  { source: 'instagram', retrievedAt: '2026-11-26T12:00:00.000Z', gaps: ['Synthetic gap'], records: [
    { chatType: 'one_to_one', reportedChatId: 'fixture-old', reportedLatestSentAt: '2021-03-01T12:00:00.000Z',
      nativeEvidenceVerified: false, participants: [slot('Ann Fixture')] }] }];
  const model = connectionModel({ observations: null, muse, timeZone: 'UTC', buildAt: '2026-12-21T12:00:00Z' });
  const ann = model.nodes.find(node => node.label === 'Ann Fixture');
  assert.equal(ann?.lastActivity, '2026-11-13');
  assert.match(ann.lastNote, /^2026-11-13 · contacted in Fixture Investing$/);
  assert.equal(model.ringDay, '2026-12-21');
  assert.equal(ann.ring, 'older');
  assert.equal(model.groups.find(group => group.label === 'Fixture Investing')?.ring, 'older');
  assert.equal(model.nodes.find(node => node.label === 'Dee Fixture')?.ring, 'today');
  assert.equal(model.groups.find(group => group.label === 'Fixture Today')?.ring, 'today');
  assert.equal(model.groups.find(group => group.label === 'Fixture Future')?.ring, 'unknown');
});

test('a group with per-member dates rings and lists each member by the same date, falling back to the chat latest', () => {
  const slot = (name: string) => ({ id: null as string | null, name });
  const muse: MuseSource[] = [{ source: 'messenger', retrievedAt: '2026-11-26T12:00:00.000Z', records: [
    { chatType: 'group', reportedChatId: 'fixture-club', groupName: 'Fixture Club', reportedLatestSentAt: '2026-11-13T12:00:00.000Z',
      participants: [slot('Ann Fixture'), slot('Bo Fixture')],
      groupParticipation: { size: 3, members: [[0, '2026-11-27T12:00:00.000Z']] } }] },
  { source: 'instagram', retrievedAt: '2026-11-12T12:00:00.000Z', records: [
    { chatType: 'one_to_one', reportedChatId: 'fixture-after-snapshot',
      reportedLatestSentAt: '2026-11-28T13:00:00.000Z', participants: [slot('Bo Fixture')],
      directEvents: [[Date.parse('2026-11-28T10:00:00.000Z'), 'incoming'],
        [Date.parse('2026-11-28T13:00:00.000Z'), 'incoming']] }] }];
  const buildAt = '2026-11-28T12:00:00.000Z';
  const model = connectionModel({ observations: null, muse, timeZone: 'UTC', buildAt });
  const [ann, bo] = ['Ann Fixture', 'Bo Fixture'].map(label => model.nodes.find(node => node.label === label));
  assert.deepEqual([ann.lastActivity, bo.lastActivity], ['2026-11-27', '2026-11-28'], 'keep eligible same-day contact when the latest event is in the future');
  assert.equal(bo.ring, 'today');
  const snapshot = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\nAnn Fixture,ann@example.invalid\nBo Fixture,bo@example.invalid\n'),
    'synthetic', now);
  for (const [node, contact] of [[ann, snapshot.contacts[0]], [bo, snapshot.contacts[1]]] as const)
    node.sheetContactKey = contact.sourceKey;
  const dates = savedGroupDates(model, buildAt);
  assert.deepEqual([ann, bo].map(node => dates.get(node.sheetContactKey)?.map(row => row.day)), [['2026-11-27'], ['2026-11-13']],
    'Reach out and the detail line use the same date as the ring');
  const reach = prepareReachOut({ snapshot, graph: model, observations: null, groupDates: dates, buildAt });
  const annReach = reach.candidates.flatMap(row => row.members).find(row => row.id === ann.sheetContactKey);
  const boReach = reach.candidates.flatMap(row => row.members).find(row => row.id === bo.sheetContactKey);
  assert.equal(reachOutRecency(annReach, '2026-11-28', Date.parse(buildAt))?.latest.day, ann.lastActivity);
  assert.equal(reachOutRecency(boReach, '2026-11-28', Date.parse(buildAt))?.latest.day, bo.lastActivity);
  const { dashboard } = renderWorkspace({ snapshot, graph: model, activityGraph: model, observations: null, suggestions: [], buildAt });
  const recent: [string, string][] = JSON.parse(dashboard.match(/id="home-recent-data" type="application\/json">(.*?)<\/script>/)[1]);
  assert.deepEqual(recent.map(([key, day]) => [key, day]), [[bo.sheetContactKey, bo.lastActivity], [ann.sheetContactKey, ann.lastActivity]]);
});

test('Gmail keeps morning correspondence and ignores future-only conversations at a noon build', () => {
  const buildAt = '2026-11-28T12:00:00Z', owner = 'owner@example.invalid';
  const snapshot = projectGoogleCSV(Buffer.from('Name,E-mail 1 - Value\nMorning Fixture,morning@example.invalid\nFuture Fixture,future@example.invalid\n'),
    'synthetic', buildAt);
  const sent = (hour: number, mailbox: string): GmailRow => ({
    timestamp: `2026-11-28T${hour}:00:00Z`, direction: 'sent', from: owner, to: [`${mailbox}@example.invalid`], cc: []
  });
  const gmail = { account: owner, coverage: { start: '2026-11-01T00:00:00Z', end: '2026-11-29T00:00:00Z',
    completeness: 'partial', basis: 'Synthetic fixture' }, observations: [sent(10, 'morning'), sent(13, 'morning'), sent(14, 'future')] };
  const graph = connectionModel({ observations: null, gmail, contacts: snapshot.contacts, timeZone: 'UTC', buildAt });
  const morning = graph.nodes.find(node => node.label === 'Morning Fixture');
  const future = graph.nodes.find(node => node.label === 'Future Fixture');
  assert.equal(morning?.lastActivity, '2026-11-28');
  assert.equal(morning?.ring, 'today');
  assert.equal(future?.ring, 'unknown');
  const reach = prepareReachOut({ snapshot, graph, observations: null, buildAt });
  const members = reach.candidates.flatMap(row => row.members);
  const recent = (key: string) => reachOutRecency(members.find(member => member.id === key), '2026-11-28', Date.parse(buildAt))?.latest.day;
  assert.equal(recent(snapshot.contacts[0].sourceKey), '2026-11-28');
  assert.equal(recent(snapshot.contacts[1].sourceKey), undefined);
});
test('Connections hides unsaved phone numbers until shown, remembers the choice and keeps group sizes', async t => {
  if (!findBrowser()) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return;
  }
  const folder = tempFolder(t, 'connections-unsaved-numbers-synthetic-');
  const owner = { name: 'Owner Fixture', id: '100001' };
  const ada = { name: 'Ada Fixture', id: '200001' };
  const number = { name: '+1 (202) 555-0147', id: '300001' };
  const records: MuseRecency['records'] = [
    { chatType: 'one_to_one', reportedChatId: 'direct-ada', nativeEvidenceVerified: false, reportedLatestSentAt: now,
      participants: [owner, ada] },
    { chatType: 'one_to_one', reportedChatId: 'direct-number', nativeEvidenceVerified: false, reportedLatestSentAt: now,
      participants: [owner, number] },
    { chatType: 'group', reportedChatId: 'group-mixed', groupName: 'Mixed Circle', nativeEvidenceVerified: false,
      reportedLatestSentAt: now, participants: [owner, ada, number] },
    { chatType: 'group', reportedChatId: 'group-numbers', groupName: 'Numbers Circle', nativeEvidenceVerified: false,
      reportedLatestSentAt: now, participants: [owner, number, { name: '+44 20 7946 0000', id: '300002' }] }
  ];
  const file = path.join(folder, 'connections.html');
  fs.writeFileSync(file, renderDashboard({
    snapshot: projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now), observations: null, suggestions: [],
    muse: [{ source: 'messenger', retrievedAt: now, selfIds: [owner.id], gaps: ['Synthetic fixture'], records }],
    timeZone: 'UTC', photos: null
  }));
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, pathToFileURL(file).href, 1440, 900);
    const read = async (body = '') => {
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate', { returnByValue: true, awaitPromise: true,
        expression: `(async () => {
if(document.readyState!=='complete')await new Promise(resolve=>window.addEventListener('load',resolve,{once:true}));
const doc=document,map=doc.querySelector('#connections-map .gn-map'),box=doc.getElementById('unsaved-filter');
const data=JSON.parse(doc.getElementById('connections-data').textContent),records=[...data.nodes,...data.groups];
const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
${body}
await frame();
const drawn=[...map.querySelectorAll('[data-network-node]')].map(mark=>mark.dataset.networkNode).filter(id=>id!=='you')
  .map(id=>records.find(n=>n.id===id).label).sort();
const group=records.find(n=>n.label==='Mixed Circle');
map.querySelector('[data-network-node="'+group.id+'"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));
await frame();
return {drawn,checked:box.checked,label:box.parentElement.textContent,stored:localStorage.getItem('heartbeat.showUnsavedNumbers.v1'),
  members:[...doc.querySelectorAll('#connection-members [data-member]')].map(el=>el.textContent),
  size:doc.getElementById('connection-member-count').textContent.split(' · ')[0],
  searchable:[...doc.getElementById('connection-search').list.options].map(o=>o.value).some(v=>v.includes('555-0147'))};
})()` }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      return result.value as { drawn: string[]; checked: boolean; label: string; stored: string | null; members: string[];
        size: string; searchable: boolean };
    };
    const hidden = await read();
    assert.deepEqual(hidden.drawn, ['Ada Fixture', 'Mixed Circle', 'Numbers Circle'], 'number-only groups stay drawn');
    assert.equal(hidden.label, 'Show unsaved numbers (2)');
    assert.deepEqual([hidden.checked, hidden.stored, hidden.searchable], [false, null, false]);
    assert.deepEqual(hidden.members, ['Ada Fixture']);
    const shown = await read("box.click();");
    assert.deepEqual(shown.drawn, ['+1 (202) 555-0147', 'Ada Fixture', 'Mixed Circle', 'Numbers Circle']);
    assert.deepEqual([shown.checked, shown.stored, shown.searchable], [true, 'true', true]);
    assert.deepEqual(shown.members.sort(), ['+1 (202) 555-0147', 'Ada Fixture']);
    assert.equal(shown.size, hidden.size, 'a group keeps its member count either way');
    await browser.navigate(pathToFileURL(file).href, sessionId);
    const restored = await read();
    assert.deepEqual([restored.checked, restored.drawn], [true, shown.drawn], 'the choice survives a reload');
    const off = await read("box.click();");
    assert.deepEqual([off.checked, off.stored, off.drawn], [false, 'false', hidden.drawn]);
  });
});
