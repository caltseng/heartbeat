import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hash, scriptHash } from '../core/lib.ts';
import { phoneResolver } from '../core/identity.ts';
import { localDate, resolvePeriod } from '../core/period.ts';
import { findBrowser } from '../../../scripts/fixtures.ts';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { projectGoogleCSV, type ContactSnapshot, type PreviewContact } from '../model/contact-data.ts';
import type { ConnectionModel, GraphChat, GraphNode, SelfLinks } from '../model/connection-types.ts';
import { connectionModel } from '../model/connection-graph.ts';
import type { Observations } from '../links/messages-observations.ts';
import { tempFolder, runBrowserChecks } from '../dev/fixtures.ts';
import type { DashboardProjection } from '../store/dashboard-summary.ts';
import { renderWorkspace } from './contact-dashboard.ts';
import { renderStoreDashboard } from './store-dashboard.ts';
import { prepareReachOut, rawPhoneLabel, reachOutQueue, latestReachOut, isReachOutDecision, reachOutAge, snoozeUntil, chartTag } from './reach-out.ts';
import { REACH_OUT_SCRIPT, STORE_REACH_OUT_SCRIPT } from './reach-out-panel.ts';
import { sheetBusinessChoices } from './chart-preferences.ts';

const now = '2026-12-18T12:00:00.000Z', today = '2026-12-18';
const contact = (id: string, tags: string[] = [], householdId: string | null = null): PreviewContact => ({
  id, sourceKey: JSON.stringify(['google-sheets', 'sheet:synthetic', 'identity', id]), personId: `person-${id}`,
  idKind: 'provider', displayName: `${id} Fixture`, addresses: [{ type: 'email', value: `${id}@example.invalid` },
    { type: 'phone', value: `+12025550${String(id.charCodeAt(0)).padStart(3, '0')}` }],
  sheet: { fields: {}, householdReview: householdId, householdId, householdStatus: householdId ? 'explicit' : 'blank', friendshipTags: tags }
});
function snapshot(contacts: PreviewContact[]): ContactSnapshot {
  return { schemaVersion: 1, dataClass: 'synthetic', source: 'google-sheets', connector: 'google-sheets-contacts-snapshot-v1',
    namespace: 'sheet:synthetic', inputDigest: hash(JSON.stringify(contacts)), importedAt: now, contacts, ignoredRows: 0,
    sheet: { spreadsheetId: 'synthetic-sheet', selectedTab: 'Contacts', retrievedAt: now, asOf: now,
      households: { home: { label: 'Fixture household', people: contacts.filter(c => c.sheet?.householdId === 'home').map(c => c.personId) } },
      friendshipTagsColumn: true, identityFingerprint: hash('synthetic identity') } };
}
function fixture(contacts = [contact('a'), contact('b', ['Old friends']), contact('c')]) {
  const saved = snapshot(contacts), nodes: GraphNode[] = [], chats: GraphChat[] = [];
  const graph: ConnectionModel = { nodes, chats, groups: [], linkedPhotos: [], selfIdentified: true, selfHidden: 0,
    asOf: '2026-11-26', timeZone: 'America/Los_Angeles', textThreadChats: new Map() };
  const observations: Observations = { period: resolvePeriod({ preset: 'custom', timeZone: graph.timeZone, asOf: now,
    start: '2026-10-01T00:00:00Z', end: '2026-11-27T00:00:00Z' }), messages: [], gaps: ['Synthetic partial capture'], threads: [] };
  const addChat = (c: PreviewContact, kind: GraphChat['kind'], latest: string | null, platform: GraphChat['platform'] = 'messages') => {
    let node = nodes.find(n => n.sheetContactKey === c.sourceKey);
    if (!node) {
      node = { id: `n${nodes.length}`, label: c.displayName, initials: c.id, kind: 'direct', ring: 'today', ringLabel: 'Today',
        lastActivity: today, lastNote: 'Do not use this group-derived date.', platforms: [platform], platformLabels: [platform],
        chats: [], photo: null, identityNote: 'Synthetic linked person', sheetContactKey: c.sourceKey, editKey: c.sourceKey };
      nodes.push(node);
    }
    const chat: GraphChat = { id: `c${chats.length}`, platform, kind, label: 'Synthetic saved chat', latest,
      asOf: '2026-11-26', members: [node.id], ...(kind === 'group' ? { memberDatesUnknown: true as const } : {}) };
    chats.push(chat); node.chats.push(chat.id); return chat;
  };
  const addTexts = (c: PreviewContact, days: (string | null)[], scope = 'synthetic-lineage') => {
    const chat = addChat(c, 'one-to-one', days.filter((d): d is string => d !== null).sort().at(-1) ?? null);
    const threadUiId = `thread-${chat.id}`;
    graph.textThreadChats.set(threadUiId, chat.id);
    observations.threads.push({ threadUiId, idKind: 'local', kind: 'direct', participants: [{ key: c.id,
      phones: [c.addresses.find(a => a.type === 'phone').value], isSelf: false }], scope });
    for (const [index, day] of days.entries()) observations.messages.push({ threadUiId, messageUiId: `message-${index}`, coreUiIdMatches: true,
      isOutgoing: true, isRcs: null, inferredLocalDate: day, dateBasis: 'Synthetic inferred day', temporalPrecision: day ? 'day' : 'unknown',
      possibleInstantRange: null, yearIndependentlyVerified: false, requestedWindowMembership: day ? 'inferred-inside' : 'unknown' });
    return chat;
  };
  return { saved, graph, observations, addChat, addTexts, prepare: (selfLinks?: SelfLinks) =>
    prepareReachOut({ snapshot: saved, graph, observations, selfLinks }) };
}

test('Reach out visits each direct association once without changing contact identity or chat order', () => {
  const a = contact('a'), b = { ...contact('b'), displayName: a.displayName };
  const groupOnly = contact('c'), unlinked = contact('d');
  const f = fixture([a, b, groupOnly, unlinked]);
  const first = f.addChat(a, 'one-to-one', '2026-11-02', 'messenger');
  const other = f.addChat(b, 'one-to-one', '2026-11-03', 'instagram');
  const second = f.addChat(a, 'one-to-one', '2026-11-01');
  const decoy = f.addChat(a, 'one-to-one', '2026-11-04');
  f.addChat(a, 'group', '2026-11-05', 'messenger');
  f.addChat(groupOnly, 'shared-email', '2026-11-06', 'gmail');
  const chats = new Map(f.graph.chats.map(chat => [chat.id, chat]));
  const nodesByContact = new Map(f.graph.nodes.map(node => [node.sheetContactKey, [node]]));
  let visits = 0;
  class CountedAssociations extends Map<string, PreviewContact> {
    override [Symbol.iterator]() {
      const entries = super[Symbol.iterator]();
      const next = entries.next.bind(entries);
      entries.next = () => {
        const entry = next();
        if (!entry.done) visits++;
        return entry;
      };
      return entries;
    }
  }
  const associations = new CountedAssociations([
    [second.id, a], [other.id, b], [first.id, a], [decoy.id, { ...unlinked }]
  ]);
  const data = prepareReachOut({ snapshot: f.saved, graph: f.graph, observations: null,
    directIndex: { chats, contactsByChat: associations, nodesByContact, phones: phoneResolver(f.saved.contacts),
      activityContactsByChat: associations, activityNodesByContact: nodesByContact } });
  const members = new Map(data.candidates.flatMap(candidate => candidate.members.map(member => [member.id, member] as const)));
  assert.deepEqual(members.get(a.sourceKey)?.direct.map(row => row.day), ['2026-11-01', '2026-11-02']);
  assert.deepEqual(members.get(b.sourceKey)?.direct.map(row => row.day), ['2026-11-03']);
  assert.deepEqual(members.get(groupOnly.sourceKey)?.direct, []);
  assert.deepEqual(members.get(unlinked.sourceKey)?.direct, []);
  assert.deepEqual(members.get(a.sourceKey)?.group?.map(row => row.day), ['2026-11-05']);
  assert.deepEqual(members.get(groupOnly.sourceKey)?.group?.map(row => row.day), ['2026-11-06']);
  assert.equal(visits, associations.size);
});

test('Reach out rebuilds its direct-chat index on the next build after a refresh', () => {
  const a = contact('a'), b = contact('b');
  const f = fixture([a, b]);
  f.addChat(a, 'one-to-one', '2026-11-02');
  const moved = f.addChat(b, 'one-to-one', '2026-11-03');
  const days = (data: ReturnType<typeof f.prepare>) => Object.fromEntries(data.candidates.flatMap(candidate =>
    candidate.members.map(member => [member.id, member.direct.map(row => row.day)])));
  const before = days(f.prepare());
  assert.deepEqual(before, { [a.sourceKey]: ['2026-11-02'], [b.sourceKey]: ['2026-11-03'] });

  // Same contact objects, refreshed graph: one new chat and one chat now owned by another person.
  f.addChat(a, 'one-to-one', '2026-11-04');
  const [nodeA, nodeB] = f.graph.nodes;
  nodeB.chats.splice(nodeB.chats.indexOf(moved.id), 1);
  nodeA.chats.push(moved.id);
  moved.members = [nodeA.id];
  assert.deepEqual(days(f.prepare()), { [a.sourceKey]: ['2026-11-02', '2026-11-04', '2026-11-03'], [b.sourceKey]: [] });
});

test('Reach out requires saved contact evidence and counts group chats and group emails', () => {
  const people = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => contact(id));
  const f = fixture(people);
  f.addTexts(people[0], ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22', '2026-10-22']);
  f.addTexts(people[1], ['2026-11-01']);
  f.addChat(people[2], 'group', '2026-10-01');
  f.addChat(people[3], 'shared-email', '2026-10-01', 'gmail');
  f.addTexts(people[4], [null, null]);
  f.addChat(people[5], 'one-to-one', '2027-01-01', 'messenger');
  const before = JSON.stringify([f.saved, f.graph.nodes, f.graph.chats, f.observations]);
  const queue = reachOutQueue(f.prepare(), {}, today);
  assert.deepEqual(queue.map(row => row.category), ['regular', 'reconnect', 'reconnect', 'reconnect']);
  assert.equal(queue[0].members[0].id, people[0].sourceKey);
  assert.equal(queue[1].members[0].id, people[1].sourceKey);
  assert.deepEqual(new Set(queue.slice(2, 4).map(row => row.members[0].id)), new Set([people[2].sourceKey, people[3].sourceKey]));
  assert.ok(queue.slice(2, 4).every(row => row.evidence.startsWith('Last contacted Oct 1 in ')));
  assert.equal(queue[0].reason, 'Usually every week');
  assert.match(queue[0].evidence, /^Last contacted Oct 22 on /);
  assert.doesNotMatch(JSON.stringify(queue), /overdue|neglect|meaningful|2026-12-18/);
  assert.equal(JSON.stringify([f.saved, f.graph.nodes, f.graph.chats, f.observations]), before);
});

test('Reach out mixes a lapsed regular with strong long-lost ties before large-group-only contacts', t => {
  const [regular, direct, tagged, weak, fresh, stale, small] = [...'abcdefg'].map(id =>
    contact(id, id === 'c' ? ['Saved circle'] : []));
  const f = fixture([regular, direct, tagged, weak, fresh, stale, small]);
  const weeks = ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22'];
  f.addTexts(regular, weeks);
  f.addTexts(fresh, weeks);
  f.addTexts(stale, ['2019-10-01', '2019-10-08', '2019-10-15', '2019-10-22']);
  f.addChat(direct, 'one-to-one', '2022-10-03', 'instagram');
  const group = (person: PreviewContact, day: string, size: number, label?: string) => {
    const chat = f.addChat(person, 'group', day, 'instagram');
    chat.groupActivity = { size, snapshot: today, members: [[chat.members[0], day]] };
    if (label) {
      chat.label = label;
      f.graph.namedGroupChats = new Set([...(f.graph.namedGroupChats ?? []), chat.id]);
    }
    return chat;
  };
  group(regular, '2026-10-29', 5, 'Fixture family chat');
  group(fresh, '2026-12-17', 50);
  const weakChat = group(weak, '2016-01-03', 50);
  f.graph.nodes.find(node => node.sheetContactKey === weak.sourceKey).nameMatchedChats = [weakChat.id];
  group(tagged, '2017-12-03', 50);
  group(small, '2021-12-03', 5);
  const data = f.prepare();
  for (const storeBacked of [false, true]) {
    const queueData = { ...data, storeBacked };
    const rows = reachOutQueue(queueData, {}, today, {}, { limit: Infinity });
    const ids = (result: typeof rows) => result.map(row => row.members[0].id);
    assert.deepEqual(ids(rows.slice(0, 3)), [regular, stale, direct].map(person => person.sourceKey));
    assert.deepEqual(rows.slice(0, 3).map(row => [row.category, row.longLost]),
      [['regular', false], ['reconnect', true], ['reconnect', true]]);
    assert.equal(rows[0].reason, 'Usually every week');
    assert.equal(rows[0].evidence, 'Last contacted Oct 29 in Fixture family chat');
    assert.ok(ids(rows).includes(tagged.sourceKey));
    assert.ok(ids(rows).includes(small.sourceKey));
    assert.ok(!ids(rows).includes(weak.sourceKey) && !ids(rows).includes(fresh.sourceKey));
    const remaining = reachOutQueue(queueData, {
      [rows[0].id]: { kind: 'reached-out', on: today, until: '2027-01-18' },
      [rows[1].id]: { kind: 'snoozed', on: today, until: '2026-12-25' }
    }, today, { business: [chartTag(tagged.displayName, tagged.sourceKey)] },
    { paused: new Set([direct.sourceKey]), excluded: new Set([storeBacked ? small.sourceKey : small.id]) });
    assert.deepEqual(ids(remaining), [weak.sourceKey]);
    assert.equal(remaining[0].evidence, 'Last contacted Jan 2016 in an Instagram group');
    const weakWithRegular = reachOutQueue(queueData, {}, today, {},
      { limit: 3, paused: new Set([direct, tagged, stale, small].map(person => person.sourceKey)) });
    assert.deepEqual(ids(weakWithRegular), [regular.sourceKey, weak.sourceKey]);
  }
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'reach-out-mix-synthetic-');
  const pages = renderWorkspace({ snapshot: f.saved, graph: f.graph, observations: f.observations, suggestions: [] });
  const clock = `const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:[${JSON.stringify(now)}]));}};`;
  for (const [name, html] of [['dashboard.html', pages.dashboard], ['connections.html', pages.connections], ['reach-out.html', pages.reachOut]]) {
    fs.writeFileSync(path.join(folder, name), html.replace(REACH_OUT_SCRIPT, clock + REACH_OUT_SCRIPT)
      .replace(scriptHash(REACH_OUT_SCRIPT), scriptHash(clock + REACH_OUT_SCRIPT)));
  }
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe'),checks={};
let phase=0,width=1440;
const url=(file)=>new URL(file,location.href).href;
const load=(file)=>{frame.src=url(file);};
frame.style.cssText='height:844px;border:0;width:1440px';
frame.onload=()=>{
 const doc=frame.contentDocument,win=frame.contentWindow;
 if(phase===0){
  const cards=[...doc.querySelectorAll('.reach-out-item')];
  const link=doc.getElementById('home-reach-all');
  checks['preview'+width]=cards.length===3&&cards[0].textContent.includes('Usually every week; Last contacted Oct 29 in Fixture family chat')&&
   cards.slice(1).some(card=>card.textContent.includes('Last contacted Oct 2019'))&&link.getAttribute('href')==='reach-out.html';
  phase++;link.click();
 }else if(phase===1){
  const headings=[...doc.querySelectorAll('.reach-out-section:not([hidden]) h3')].map(heading=>heading.textContent);
  const nav=doc.querySelector('#app-nav [aria-current="page"]');
  if(width===390)doc.querySelector('.app-menu').click();
  checks['tab'+width]=win.location.pathname.endsWith('/reach-out.html')&&nav?.textContent.trim()==='Reach out'&&
   !!nav.querySelector('svg')&&nav.checkVisibility()&&headings[0]==='People you usually contact'&&headings[1]==='People to reconnect with';
  phase++;doc.querySelector('#app-nav [href="connections.html"]').click();
 }else if(phase===2){
  checks['connections'+width]=!doc.querySelector('.reach-out-panel')&&
   doc.querySelector('#app-nav [aria-current="page"]').textContent.trim()==='Connections';
  phase++;win.location.hash='reach-out-heading';
 }else{
  if(win.location.pathname.endsWith('/connections.html'))return;
  checks['redirect'+width]=win.location.href===url('reach-out.html#reach-out-heading');
  const card=()=>doc.querySelector('.reach-out-item');
  for(const selector of ['[data-reach-out-done]','[data-reach-out-snooze="week"]','[data-reach-out-exclude]']){
   const id=card().dataset.reachOutId;
   card().querySelector(selector).click();
   const undo=doc.getElementById('reach-out-undo');
   checks[width+selector]=!undo.hidden&&!doc.querySelector('.reach-out-item[data-reach-out-id="'+id+'"]');
   undo.click();
   checks[width+selector+'undo']=!!doc.querySelector('.reach-out-item[data-reach-out-id="'+id+'"]');
  }
  if(width===390){finishBrowserCheck(checks);return;}
  width=390;phase=0;frame.style.width='390px';load('dashboard.html');
 }
};
load('dashboard.html');document.body.append(frame);`);
});

test('Reach out groups one inherited Sheet household without repeating multi-household survivors', () => {
  const inherited = contact('a'), ambiguous = contact('b'), original = contact('c', [], 'home');
  inherited.sheet.householdIds = ['home'];
  ambiguous.sheet.householdIds = ['home', 'other'];
  original.sheet.householdIds = ['home', 'other'];
  const candidates = fixture([inherited, ambiguous, original]).prepare().candidates;
  assert.deepEqual(candidates.find(row => row.label === 'Fixture household').members.map(member => member.id),
    [inherited.sourceKey, original.sourceKey]);
  assert.deepEqual(candidates.find(row => row.label === null).members.map(member => member.id), [ambiguous.sourceKey]);
});

test('Reach out uses group chat dates without counting group messages as one-to-one cadence', () => {
  const people = [...'abcdef'].map(id => contact(id, ['Fixture friends']));
  const [small, large, recent, groupOnly, rosterOnly, newerDirect] = people;
  const f = fixture(people);
  const group = (person: PreviewContact, day: string, size: number) => {
    const at = `${day}T19:00:00.000Z`, chat = f.addChat(person, 'group', at, 'messenger');
    delete chat.memberDatesUnknown;
    chat.groupActivity = { size, snapshot: today, members: [[chat.members[0], at]] };
    f.graph.namedGroupChats = new Set([...(f.graph.namedGroupChats ?? []), chat.id]);
  };
  for (const person of [small, large, recent]) f.addChat(person, 'one-to-one', '2021-12-01T19:00:00.000Z', 'instagram');
  group(small, '2026-11-13', 4);
  group(large, '2026-11-13', 45);
  group(recent, '2026-12-10', 45);
  group(groupOnly, '2026-10-01', 5);
  group(groupOnly, '2026-12-18', 5);
  f.addChat(rosterOnly, 'group', '2026-12-17').asOf = today;
  f.addChat(newerDirect, 'one-to-one', '2026-12-10T19:00:00.000Z', 'instagram').asOf = today;
  group(newerDirect, '2026-10-01', 4);
  const data = f.prepare();
  for (const storeBacked of [false, true]) {
    const queue = reachOutQueue({ ...data, storeBacked }, {}, today, {}, { limit: 10, viewedAt: Date.parse(now) });
    assert.deepEqual(queue.map(row => row.members[0].id), [large, groupOnly].map(person => person.sourceKey));
    assert.match(queue[0].evidence, /^Last contacted Nov 13 in /);
    assert.match(queue[1].evidence, /^Last contacted Oct 1 in /);
    assert.equal(queue[0].members[0].direct[0].day, '2021-12-01');
    assert.ok(!queue.some(row => row.members[0].id === rosterOnly.sourceKey), 'a recent group chat without member dates counts');
    const decisions = { [queue[1].id]: { kind: 'snoozed' as const, on: '2026-12-08', until: '2026-12-22' } };
    assert.ok(!reachOutQueue({ ...data, storeBacked }, decisions, today).some(row => row.id === queue[1].id));
  }
});

test('workspace lists and inspector show one unhedged line for a recent named group over an older one-to-one date', t => {
  const [friend, groupOnly] = ['friend', 'peer'].map(id => contact(id));
  const f = fixture([friend, groupOnly]);
  const direct = f.addChat(friend, 'one-to-one', '2021-12-04T18:00:00.000Z', 'instagram');
  const chat = f.addChat(friend, 'group', '2026-11-15T18:00:00.000Z', 'messenger');
  const otherChat = f.addChat(groupOnly, 'group', '2026-10-01T18:00:00.000Z', 'messenger');
  for (const [room, at] of [[chat, '2026-11-13T18:00:00.000Z'], [otherChat, '2026-10-01T18:00:00.000Z']] as const) {
    delete room.memberDatesUnknown;
    room.groupActivity = { size: 4, snapshot: today, members: [[room.members[0], at]] };
  }
  chat.label = 'Fixture Book Club';
  f.graph.namedGroupChats = new Set([chat.id]);
  f.graph.nodes.find(node => node.id === direct.members[0]).platforms = ['instagram', 'messenger'];
  const pages = renderWorkspace({ snapshot: f.saved, graph: f.graph, observations: null, suggestions: [], timeZone: 'UTC' });
  assert.match(pages.dashboard, /One-to-one and group chats/);
  assert.match(pages.people, /Contacted Nov 13 in Fixture Book Club/);
  assert.doesNotMatch(pages.people, /not necessarily|not one-to-one|Last one-to-one/);
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'heartbeat-group-contact-'), file = path.join(folder, 'dashboard.html');
  fs.writeFileSync(file, pages.dashboard);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px';
frame.onload=()=>{
const doc=frame.contentDocument,rows=[...doc.querySelectorAll('#home-recent button')];
rows[0].click();
const details=[...doc.querySelectorAll('.app-last-talk .contact-date-line')].map(line=>line.textContent);
finishBrowserCheck({home:rows.length===2&&/Contacted Nov 13(?:, 2026)? in Fixture Book Club/.test(rows[0].textContent)&&
  /Contacted Oct 1(?:, 2026)? in a Messenger group/.test(rows[1].textContent),
  inspector:details.length===1&&/^Contacted Nov 13(?:, 2026)? in Fixture Book Club$/.test(details[0])});
};
frame.src=${JSON.stringify(pathToFileURL(file).href)};document.body.append(frame);`);
});

test('separate samples never create cadence and a tag alone is not saved contact history', () => {
  const people = ['sampled', 'tagged'].map(id => contact(id, ['Saved circle']));
  const f = fixture(people);
  f.addTexts(people[0], ['2026-10-01', '2026-10-08'], 'one');
  f.addTexts(people[0], ['2026-10-15', '2026-10-22'], 'two');
  const data = f.prepare(), rows = reachOutQueue(data, {}, today);
  assert.deepEqual(rows.map(row => [row.category, row.members[0].id]), [['reconnect', people[0].sourceKey]]);
});

test('a usual-contact prompt explains the actual median, including an even number of observed intervals', () => {
  const person = contact('a'), f = fixture([person]);
  f.addTexts(person, ['2026-10-01', '2026-10-02', '2026-10-04', '2026-10-14', '2026-11-03']);
  const rows = reachOutQueue(f.prepare(), {}, today);
  assert.equal(rows[0].category, 'regular');
  assert.equal(rows[0].reason, 'Usually every 6 days');
});

test('explicit households stay together with individual safe methods; self, hidden and business stay out', () => {
  const people = [contact('a', ['Friends'], 'home'), contact('b', [], 'home'), contact('self', ['Friends']),
    contact('hidden', ['Friends']), contact('business', ['Friends']), contact('separate')];
  people[4].business = 'label';
  const f = fixture(people), links: SelfLinks = new Map();
  links.ownerName = 'self fixture'; links.hiddenNames = ['hidden fixture'];
  for (const person of people) f.addChat(person, 'one-to-one', '2026-10-01', 'instagram');
  const data = f.prepare(links), rows = reachOutQueue(data, {}, today);
  assert.equal(rows.length, 2); assert.equal(rows[0].label, 'Fixture household');
  assert.deepEqual(rows[0].members.map(m => m.id), people.slice(0, 2).map(p => p.sourceKey));
  assert.ok(rows[0].members.every(member => member.methods.every(method => /^(mailto:|sms:\+|tel:\+)/.test(method.href))));
  assert.ok(rows[0].members[0].methods.some(method => method.href === 'mailto:a@example.invalid'));
  const hidden = { hide: [chartTag(people[0].displayName, people[0].sourceKey)] };
  assert.deepEqual(reachOutQueue(data, {}, today, hidden).flatMap(row => row.members.map(m => m.id)).sort(),
    [people[1].sourceKey, people[5].sourceKey].sort());
  assert.deepEqual(reachOutQueue(data, { [rows[0].id]: { kind: 'snoozed', on: today, until: '2027-01-18' } }, today), rows.slice(1));
  const changed = snapshot([...people].reverse());
  changed.contacts.find(p => p.id === 'a').displayName = 'Renamed Fixture';
  const rebuilt = prepareReachOut({ snapshot: changed, graph: f.graph, observations: f.observations, selfLinks: links });
  assert.equal(reachOutQueue(rebuilt, {}, today)[0].id, rows[0].id, 'stable household ID survives rename and reorder');
});

test('unsaved phone numbers stay out of Reach out unless shown, and a saved name brings them back', () => {
  const people = [contact('named'), contact('number')];
  people[1].displayName = '+1 (202) 555-0147';
  const f = fixture(people);
  for (const person of people) f.addChat(person, 'one-to-one', '2026-10-01', 'instagram');
  const data = f.prepare();
  const ids = (exclusions: Parameters<typeof reachOutQueue>[3]) =>
    reachOutQueue(data, {}, today, exclusions).flatMap(row => row.members.map(m => m.id)).sort();
  assert.deepEqual(ids({ hideNumbers: true }), [people[0].sourceKey]);
  assert.deepEqual(ids({}), people.map(p => p.sourceKey).sort());
  people[1].displayName = 'Saved Fixture';
  const named = prepareReachOut({ snapshot: snapshot(people), graph: f.graph, observations: f.observations });
  assert.equal(reachOutQueue(named, {}, today, { hideNumbers: true }).length, 2);
});

test('Home and People leave unsaved phone numbers out until People shows them', t => {
  const people = [contact('named'), contact('number')];
  people[1].displayName = '+1 (202) 555-0147';
  const f = fixture(people);
  for (const person of people) f.addChat(person, 'one-to-one', '2026-11-20T18:00:00.000Z', 'instagram');
  const pages = renderWorkspace({ snapshot: f.saved, graph: f.graph, observations: null, suggestions: [], timeZone: 'UTC' });
  assert.match(pages.people, /data-number-only/);
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'heartbeat-unsaved-numbers-');
  for (const [name, html] of [['dashboard.html', pages.dashboard], ['people.html', pages.people]] as const)
    fs.writeFileSync(path.join(folder, name), html);
  const url = (name: string) => JSON.stringify(pathToFileURL(path.join(folder, name)).href);
  runChecks(path.join(folder, 'reader.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1440px;height:900px';
const load=src=>new Promise(resolve=>{frame.onload=()=>resolve(frame.contentDocument);frame.src=src;});
const home=doc=>[...doc.querySelectorAll('#home-recent button')].map(row=>row.querySelector('strong').textContent).sort();
const shown=doc=>[...doc.querySelectorAll('.contact-list > li')].filter(row=>!row.hidden).map(row=>row.dataset.name).sort();
document.body.append(frame);
(async()=>{
const checks={};
let doc=await load(${url('dashboard.html')});
checks.homeHidden=JSON.stringify(home(doc))==='["named Fixture"]'&&doc.querySelector('[data-nav-count="people"]').textContent==='1';
doc=await load(${url('people.html')});
const toggle=doc.getElementById('contact-numbers');
checks.peopleHidden=JSON.stringify(shown(doc))==='["named Fixture"]'&&toggle.getAttribute('aria-pressed')==='false'&&
  toggle.textContent==='Show unsaved numbers (1)'&&doc.getElementById('contact-count').textContent==='1 contact shown';
toggle.click();
checks.peopleShown=shown(doc).length===2&&doc.querySelector('[data-nav-count="people"]').textContent==='2'&&toggle.getAttribute('aria-pressed')==='true'&&
  frame.contentWindow.localStorage.getItem('heartbeat.showUnsavedNumbers.v1')==='true';
doc=await load(${url('people.html')});
checks.peopleRemembered=doc.getElementById('contact-numbers').getAttribute('aria-pressed')==='true'&&shown(doc).length===2;
doc=await load(${url('dashboard.html')});
checks.homeShown=home(doc).length===2&&doc.querySelector('[data-nav-count="people"]').textContent==='2';
frame.contentWindow.localStorage.removeItem('heartbeat.showUnsavedNumbers.v1');
finishBrowserCheck(checks);
})();`);
});

test('only labels made of a phone number count as unsaved numbers', () => {
  for (const label of ['+1 (202) 555-0147', '2025550147', '+44 20 7946 0000', '202.555.0147', '\u202a+1 202\u2011555\u20110147\u202c',
    '\uff0b\uff11 \uff12\uff10\uff12 \uff15\uff15\uff15 \uff10\uff11\uff14\uff17'])
    assert.equal(rawPhoneLabel(label), true, label);
  for (const label of ['Ada Fixture', '1234', '', 'Room 2025550147', 'ada@example.invalid', '+1 202 555 0147 (work)'])
    assert.equal(rawPhoneLabel(label), false, label);
});

test('native direct history uses marked UTC fallback without a configured calendar zone', () => {
  const person = contact('linked');
  const { saved, graph, addChat } = fixture([person]);
  const chat = addChat(person, 'one-to-one', '2026-11-03T12:00:00Z', 'instagram');
  const data = prepareReachOut({ snapshot: saved, observations: null, graph: { ...graph, timeZone: undefined,
    nativeUtcDaysByChat: new Map([[chat.id, new Set(['2026-11-03', '2026-11-01'])]]) } });
  assert.deepEqual(data.candidates[0].members[0].direct.map(({ day, utcFallback }) => [day, utcFallback]),
    [['2026-11-03', true], ['2026-11-01', true]]);
});

test('a recent UTC direct timestamp prevents an older group chat from triggering Reach out', () => {
  const person = contact('linked', ['Fixture friend']);
  const f = fixture([person]);
  f.graph.timeZone = undefined;
  const direct = f.addChat(person, 'one-to-one', '2026-12-18T00:05:00Z', 'instagram');
  direct.asOf = today;
  const groupAt = '2026-10-01T12:00:00Z', group = f.addChat(person, 'group', groupAt, 'messenger');
  delete group.memberDatesUnknown;
  group.groupActivity = { size: 4, snapshot: today, members: [[group.members[0], groupAt]] };
  const data = prepareReachOut({ snapshot: f.saved, graph: f.graph, observations: null });
  const localDay = '2026-12-17';
  assert.equal(data.candidates[0].members[0].direct[0].utcFallback, true);
  for (const storeBacked of [false, true]) {
    const queue = { ...data, storeBacked };
    assert.equal(reachOutQueue(queue, {}, localDay, {}, { viewedAt: Date.parse('2026-12-18T00:04:00Z') }).length, 1);
    assert.equal(reachOutQueue(queue, {}, localDay, {}, { viewedAt: Date.parse('2026-12-18T00:06:00Z') }).length, 0);
  }
});

test('a SQLite household suggests and exposes methods only for eligible members', () => {
  const [overdue, recent] = ['overdue', 'recent'].map(id => contact(id, ['Fixture friends'], 'home'));
  const f = fixture([overdue, recent]);
  const old = f.addChat(overdue, 'one-to-one', '2026-10-01', 'instagram');
  const at = '2026-12-15T12:00:00Z', shared = f.addChat(recent, 'group', at, 'messenger');
  delete shared.memberDatesUnknown;
  shared.groupActivity = { size: 4, snapshot: today, members: [[shared.members[0], at]] };
  const data = f.prepare(), [candidate] = data.candidates;
  const membership = candidate.members.map(member => member.id).sort();
  const household = { id: 'home', membership, methods: candidate.members[1].methods };
  const [row] = reachOutQueue({ ...data, storeBacked: true, candidates: [{ ...candidate, household }] },
    {}, today, {}, { viewedAt: Date.parse(now) });
  assert.equal(row.label, overdue.displayName);
  assert.deepEqual(row.members.map(member => [member.id, member.direct[0].day]), [[overdue.sourceKey, old.latest]]);
  assert.deepEqual(row.review, { [overdue.sourceKey]: 'Reconnect idea', [recent.sourceKey]: 'Not suggested' });
  assert.deepEqual(row.household, { ...household, methods: [] });
});

test('reach-out uses exact chart classification before a directory name fallback', () => {
  const [linked, directory] = [contact('linked', ['Friends']), contact('directory', ['Friends'])];
  const f = fixture([linked, directory]), links: SelfLinks = new Map();
  links.businessNames = ['linked fixture', 'directory fixture'];
  links.personNames = ['linked@example.invalid'];
  // The chart node has already applied the person rule on the linked mailbox.
  f.addChat(linked, 'one-to-one', '2026-10-01', 'gmail');
  const data = f.prepare(links);
  data.candidates.find(row => row.members[0].id === directory.sourceKey).members[0].direct =
    [{ day: '2026-10-01', platform: 'Gmail', snapshot: null }];
  const rows = reachOutQueue(data, {}, today);
  assert.deepEqual(rows.flatMap(row => row.members.map(member => member.id)), [linked.sourceKey]);
});

test('an exact linked person rule beats a business name rule from another linked chart entry', () => {
  const linked = contact('linked', ['Friends']);
  const saved = snapshot([linked]), links: SelfLinks = new Map();
  links.businessNames = ['linked fixture'];
  links.personNames = ['linked@example.invalid'];
  const graph = connectionModel({ contacts: saved.contacts, observations: null, timeZone: 'UTC', selfLinks: links,
    gmail: { account: 'owner@example.invalid',
      coverage: { start: null, end: now, completeness: 'partial', basis: 'Synthetic' },
      observations: [{ timestamp: '2026-11-01T00:00:00Z', direction: 'sent',
        from: 'owner@example.invalid', to: ['linked@example.invalid'], cc: [] }] } });
  const [mailbox] = graph.nodes;
  assert.equal(mailbox.editKey, linked.sourceKey);
  const peer: GraphNode = { ...mailbox, id: 'synthetic-messenger-peer', personRule: undefined, business: 'rule',
    platforms: ['messenger'], platformLabels: ['Messenger'], chats: [] };
  for (const nodes of [[mailbox, peer], [peer, mailbox]]) {
    const data = prepareReachOut({ snapshot: saved, graph: { ...graph, nodes }, observations: null, selfLinks: links });
    assert.deepEqual(reachOutQueue(data, {}, today).flatMap(row => row.members.map(member => member.id)), [linked.sourceKey]);
  }
  peer.business = 'contacts';
  const data = prepareReachOut({ snapshot: saved, graph: { ...graph, nodes: [mailbox, peer] }, observations: null, selfLinks: links });
  assert.equal(reachOutQueue(data, {}, today).length, 0, 'Google Contacts still takes precedence');
});

test('a legacy household exclusion ignores the excluded member and any duplicate address', () => {
  const people = [contact('a', [], 'home'), contact('b', ['Friends'], 'home')];
  people[1].addresses.push(people[0].addresses[0]);
  people[0].addresses.push({ type: 'email', value: 'fixture.family+alias@gmail.com' });
  people[1].addresses.push({ type: 'email', value: 'fixturefamily@googlemail.com' });
  const f = fixture(people);
  f.addChat(people[0], 'one-to-one', '2026-11-25');
  f.addChat(people[1], 'group', '2026-09-01');
  const data = f.prepare();
  assert.equal(reachOutQueue(data, {}, today).length, 0, 'recent direct evidence still affects the unmodified household');
  const excluded = new Set(['a']);
  const [row] = reachOutQueue(data, {}, today, {}, { excluded });
  assert.equal(row.label, people[1].displayName);
  assert.deepEqual(row.members.map(person => [person.exclusionId, person.direct]), [['b', []]]);
  assert.deepEqual(row.members[0].methods.map(method => method.href),
    ['mailto:b@example.invalid', 'sms:+12025550098', 'tel:+12025550098']);
  const [renamed] = reachOutQueue(prepareReachOut({ snapshot: snapshot([
    { ...people[1] }, { ...people[0], displayName: 'Renamed Fixture' }
  ]), graph: f.graph, observations: null }), {}, today, {}, { excluded });
  assert.equal(renamed.id, row.id);
  assert.deepEqual(renamed.members.map(member => member.exclusionId), ['b']);
});

test('snoozing a household narrowed by a chart filter does not pause its other members', () => {
  const a = contact('a', ['Friends'], 'home'), b = contact('b', ['Friends'], 'home');
  const f = fixture([a, b]);
  for (const person of [a, b]) f.addChat(person, 'one-to-one', '2026-10-01', 'instagram');
  const data = f.prepare();
  const [full] = reachOutQueue(data, {}, today);
  const tag = chartTag(a.displayName, a.sourceKey);
  for (const filters of [{ business: [tag] }, { hide: [tag] }]) {
    const [narrowed] = reachOutQueue(data, {}, today, filters);
    assert.equal(narrowed.label, b.displayName);
    assert.notEqual(narrowed.id, full.id);
    const [remaining] = reachOutQueue(data, { [narrowed.id]: { kind: 'snoozed', on: today, until: '2027-01-18' } }, today);
    assert.equal(remaining.label, a.displayName);
  }
});

test('an undated household member does not inherit a one-person snooze when new history arrives', () => {
  const a = contact('a', [], 'home'), b = contact('b', [], 'home'), f = fixture([a, b]);
  f.addChat(a, 'one-to-one', '2026-10-01', 'instagram');
  const data = f.prepare(), [row] = reachOutQueue(data, {}, today);
  assert.deepEqual(row.members.map(member => member.id), [a.sourceKey]);
  assert.notEqual(row.id, data.candidates[0].id);
  f.addChat(b, 'one-to-one', '2026-10-01', 'instagram');
  const decision = { kind: 'snoozed', on: today, until: '2027-01-18' } as const;
  const [remaining] = reachOutQueue(f.prepare(), { [row.id]: decision }, today);
  assert.deepEqual(remaining.members.map(member => member.id), [b.sourceKey]);
  assert.deepEqual(reachOutQueue(f.prepare(), { [data.candidates[0].id]: decision }, today), []);
});

test('a partially dated legacy household uses individual decisions for every shown member', () => {
  const people = ['a', 'b', 'undated'].map(id => contact(id, [], 'home')), f = fixture(people);
  for (const person of people.slice(0, 2)) f.addChat(person, 'one-to-one', '2026-10-01', 'instagram');
  const data = f.prepare(), shown = reachOutQueue(data, {}, today);
  assert.deepEqual(shown.flatMap(row => row.members.map(member => member.id)).sort(),
    people.slice(0, 2).map(person => person.sourceKey).sort());
  assert.ok(shown.every(row => row.members.length === 1 && row.id === row.members[0].legacyPersonId));
  assert.match(renderWorkspace({ snapshot: f.saved, graph: f.graph, observations: null, suggestions: [] }).people,
    /undated Fixture/, 'a household member without dates remains in People');
  const decision = { kind: 'snoozed', on: today, until: '2027-01-18' } as const;
  f.addChat(people[2], 'one-to-one', '2026-10-01', 'instagram');
  const updated = f.prepare();
  const remaining = reachOutQueue(updated, Object.fromEntries(shown.map(row => [row.id, decision])), today);
  assert.deepEqual(remaining.flatMap(row => row.members.map(member => member.id)), [people[2].sourceKey]);
  assert.deepEqual(reachOutQueue(updated, { [data.candidates[0].id]: decision }, today), [], 'the old household key is still honored');
});

test('legacy CSV direct links use exact participants, and saved graph rows do not turn one latest date into history', () => {
  const f = fixture([contact('a'), contact('b')]);
  f.saved.contacts.forEach(c => { delete c.sheet; });
  const [a, b] = f.saved.contacts;
  const text = f.addTexts(a, ['2026-10-01']);
  f.graph.nodes[0].sheetContactKey = undefined; f.graph.nodes[0].editKey = undefined;
  f.addChat(b, 'one-to-one', null);
  assert.equal(reachOutQueue(f.prepare(), {}, today).length, 1);
  assert.match(reachOutQueue(f.prepare(), {}, today)[0].evidence, /^Last contacted /);
  f.observations.threads[0].participants[0].isSelf = null;
  assert.deepEqual(reachOutQueue(f.prepare(), {}, today), [], 'unknown self cannot identify a peer');
  f.graph.chats.find(c => c.id === text.id).kind = 'group';
  assert.deepEqual(reachOutQueue(f.prepare(), {}, today), []);
});

test('CSV business choices survive an unrelated export edit without excluding a namesake', () => {
  const build = (extra: string) => projectGoogleCSV(Buffer.from([
    'Name,E-mail 1 - Value', 'Shared Fixture,a@example.invalid', 'Shared Fixture,b@example.invalid', extra
  ].join('\n')), 'synthetic', now);
  const before = build('Other Fixture,other@example.invalid'), after = build('Renamed Fixture,other@example.invalid');
  const evidence = fixture(after.contacts);
  for (const person of after.contacts) evidence.addChat(person, 'one-to-one', '2026-10-01', 'instagram');
  const graph = evidence.graph;
  const previous = sheetBusinessChoices(before, graph), current = sheetBusinessChoices(after, graph);
  const [oldContact] = before.contacts, [business, namesake] = after.contacts;
  assert.notEqual(oldContact.sourceKey, business.sourceKey);
  assert.equal(previous.get(oldContact.id).tag, current.get(business.id).tag);
  assert.notEqual(current.get(business.id).tag, current.get(namesake.id).tag);
  const data = prepareReachOut({ snapshot: after, graph, observations: null, business: current });
  const activeBusinessTags = new Set([chartTag('', business.sourceKey), chartTag('Shared Fixture')]);
  const visible = reachOutQueue(data, {}, today, { activeBusinessTags }).flatMap(row => row.members.map(member => member.id));
  assert.ok(!visible.includes(business.sourceKey));
  assert.ok(visible.includes(namesake.sourceKey));
});

test('explicit self phones stay out and valid UTC-only history can prompt a reconnect', () => {
  const people = [contact('owner', ['Saved circle']), contact('peer')], f = fixture(people);
  f.addChat(people[1], 'one-to-one', '2026-10-01T12:00:00Z', 'messenger');
  f.observations.threads.push({ threadUiId: 'owner-slot', kind: 'direct', idKind: 'local',
    participants: [{ key: 'owner', phones: [people[0].addresses[1].value], isSelf: true }] });
  f.graph.timeZone = null;
  const unknown = f.prepare();
  for (const storeBacked of [false, true]) {
    const queue = { ...unknown, storeBacked };
    const rows = reachOutQueue(queue, {}, today, {}, { viewedAt: Date.parse(now) });
    assert.deepEqual(rows.map(row => [row.members[0].id, row.category, row.evidence]),
      [[people[1].sourceKey, 'reconnect', 'Local contact date unknown']]);
  }
  f.graph.timeZone = 'America/Los_Angeles';
  const rows = reachOutQueue(f.prepare(), {}, today);
  assert.equal(rows.length, 1); assert.equal(rows[0].members[0].id, people[1].sourceKey);
  f.graph.chats[0].asOf = '2026-09-01';
  assert.match(reachOutQueue(f.prepare(), {}, today)[0].evidence, /Oct 1/, 'contact after the source snapshot still counts');
});

test('civil-date snoozes expire in the injected zone, clamp month ends and do not rewrite source activity', () => {
  const f = fixture([contact('b', ['Old friends'])]);
  f.addChat(f.saved.contacts[0], 'one-to-one', '2026-09-01', 'instagram');
  const data = f.prepare(), id = reachOutQueue(data, {}, today)[0].id;
  assert.equal(snoozeUntil('2027-01-31', 'month'), '2027-02-28');
  assert.equal(snoozeUntil('2027-01-31', 'quarter'), '2027-04-30');
  assert.equal(snoozeUntil('2026-10-31', 'week'), '2026-11-07');
  const decisions = { [id]: { kind: 'snoozed' as const, on: '2026-10-31', until: '2026-11-07' } };
  const before = JSON.stringify(data);
  assert.equal(reachOutQueue(data, decisions, localDate('2026-11-07T06:59:59Z', 'America/Los_Angeles')).length, 0);
  assert.equal(reachOutQueue(data, decisions, localDate('2026-11-07T08:00:00Z', 'America/Los_Angeles')).length, 1);
  assert.equal(JSON.stringify(data), before);
  assert.equal(isReachOutDecision({ kind: 'reached-out', on: today, until: '2027-01-18' }), true);
  for (const bad of [null, [], { kind: 'snoozed', on: today, until: '2027-02-30' },
    { kind: 'snoozed', on: today, until: today }, { kind: ['snoozed'], on: today, until: '2027-01-18' },
    { kind: 'observed', on: today, until: '2027-01-18' },
    { kind: 'reached-out', on: today, until: '2027-01-18', observedEvent: true }]) assert.equal(isReachOutDecision(bad), false);
});

test('last contact ages use calendar days, whole weeks and completed year anniversaries', () => {
  for (const [observed, viewingDay, expected] of [
    ['2026-12-18', today, 'Last contacted today'],
    ['2026-12-17', today, 'Last contacted 1 day ago'],
    ['2026-12-12', today, 'Last contacted 6 days ago'],
    ['2026-12-11', today, 'Last contacted 1 week ago'],
    ['2026-12-04', today, 'Last contacted 2 weeks ago'],
    ['2025-12-19', today, 'Last contacted 52 weeks ago'],
    ['2025-12-18', today, 'Last contacted 1 year ago'],
    ['2024-12-18', today, 'Last contacted 2 years ago'],
    ['2024-02-29', '2025-02-27', 'Last contacted 52 weeks ago'],
    ['2024-02-29', '2025-02-28', 'Last contacted 1 year ago'],
    ['2026-12-19', today, 'Last contact date unknown'],
    ['2026-02-30', today, 'Last contact date unknown'],
    [undefined, today, 'Last contact date unknown']
  ] as const) assert.equal(reachOutAge(observed, viewingDay), expected, `${observed} as of ${viewingDay}`);
  const zone = 'America/Los_Angeles', observed = localDate('2026-03-08T08:00:00Z', zone);
  assert.equal(reachOutAge(observed, localDate('2026-03-09T06:59:59Z', zone)), 'Last contacted today');
  assert.equal(reachOutAge(observed, localDate('2026-03-09T07:00:00Z', zone)), 'Last contacted 1 day ago');
});

test('last contact does not use an invalid or not-yet-observed timestamp', () => {
  const data = fixture([contact('a')]).prepare(), member = data.candidates[0].members[0];
  const source: { snapshot: null; platform: string } = { snapshot: null, platform: 'Messenger' };
  member.direct = [{ ...source, day: today, at: '2026-12-18T18:00:00Z' },
    { ...source, day: '2026-12-17', at: '2026-12-17T15:10:12' },
    { ...source, day: '2026-10-01' }];
  const at = Date.parse(now), later = Date.parse('2026-12-18T18:00:00Z');
  assert.equal(latestReachOut(member, today, undefined, at)?.day, '2026-10-01');
  assert.equal(latestReachOut(member, today, undefined, later)?.day, today);
  for (const storeBacked of [false, true]) {
    const queue = { ...data, storeBacked };
    assert.equal(reachOutQueue(queue, {}, today, {}, { viewedAt: at }).length, 1);
    assert.equal(reachOutQueue(queue, {}, today, {}, { viewedAt: later }).length, 0);
  }
});

test('browser reach-out cards count group chats and group emails without per-member dates', t => {
  const [a, b, c, d, e, g, h] = [contact('a', [], 'home'), contact('b', [], 'home'), ...[...'cdegh'].map(id => contact(id))];
  const f = fixture([a, b, c, d, e, g, h]);
  f.addChat(a, 'one-to-one', '2026-11-06', 'gmail');
  for (const person of [c, d, g]) f.addChat(person, 'one-to-one', '2021-11-06', 'instagram');
  const olderGroup = f.addChat(b, 'group', '2026-09-02', 'messenger');
  delete olderGroup.memberDatesUnknown;
  f.addChat(b, 'shared-email', '2026-10-13', 'gmail');
  // A recent group email, a Messages group with unknown member dates and a latest-only Messenger group.
  f.addChat(c, 'shared-email', '2026-11-26', 'gmail');
  f.addChat(d, 'group', '2026-11-26');
  const recentMessenger = f.addChat(h, 'group', '2026-11-26T18:00:00Z', 'messenger');
  delete recentMessenger.memberDatesUnknown;
  const knownGroup = f.addChat(g, 'group', '2026-10-01T18:00:00Z', 'messenger');
  delete knownGroup.memberDatesUnknown;
  f.addChat(e, 'one-to-one', '2026-11-14T13:00:00Z', 'messenger');
  const imported = f.addChat(e, 'one-to-one', '2026-11-14T17:00:00Z', 'instagram');
  imported.asOf = '2026-11-08';
  f.graph.latestSnapshotDays = new Map([[imported.id, '2026-11-15']]);
  const queue = reachOutQueue(f.prepare(), {}, today, {}, { limit: 10, viewedAt: Date.parse(now) });
  assert.deepEqual(new Set(queue.map(row => row.members[0].id)), new Set([a, e, g].map(person => person.sourceKey)));
  assert.equal(queue.find(row => row.members[0].id === g.sourceKey).evidence, 'Last contacted Oct 1 in a Messenger group');
  const pages = renderWorkspace({ snapshot: f.saved, observations: null, graph: f.graph, suggestions: [] });
  assert.match(pages.people, /Last contacted: Nov 14, 2026[^"]+Instagram/);
  assert.match(pages.people, /Contacted Oct 13 in a group email/);
  assert.match(pages.people, /Contacted Nov 26 in a group email/);
  assert.match(pages.people, /Contacted Nov 26 in a Google Messages group/);
  assert.match(pages.people, /Contacted Nov 26 in a Messenger group/);
  assert.doesNotMatch(pages.people, /not one-to-one|not necessarily|5 years ago/);
  const runChecks = runBrowserChecks(t); if (!runChecks) return;
  const folder = tempFolder(t, 'reach-out-activity-synthetic-'), file = path.join(folder, 'dashboard.html');
  const clock = `const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:[${JSON.stringify(now)}]));}};`;
  fs.writeFileSync(file, pages.reachOut.replace(REACH_OUT_SCRIPT, clock + REACH_OUT_SCRIPT)
    .replace(scriptHash(REACH_OUT_SCRIPT), scriptHash(clock + REACH_OUT_SCRIPT)));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
const doc=frame.contentDocument, rows=[...doc.querySelectorAll('.reach-out-item')];
const card=id=>rows.find(row=>row.querySelector('[data-reach-out-exclude="'+id+'"]'));
const ages=id=>[...card(id).querySelectorAll('.reach-out-age')].map(el=>el.textContent).join('|');
const details=card('b').querySelector('.reach-out-evidence');
const shared=details.querySelectorAll('.reach-out-date')[1];
finishBrowserCheck({
  recentGroupsLeave: ['c','d','h'].every(id=>!card(id)),
  household: ages('a')==='Last contacted Nov 6 on Gmail',
  details: details.querySelector('summary').textContent==='Contact dates'&&
    shared.textContent==='b Fixture: Last contacted Oct 13 in a group email',
  groupOnly: ages('g')==='Last contacted Oct 1 in a Messenger group',
  nativeImport: ages('e')==='Last contacted Nov 14 on Instagram'&&
    card('e').querySelector('.reach-out-evidence time').dateTime==='2026-11-14T17:00:00Z'
});};
frame.src=${JSON.stringify(pathToFileURL(file).href)};document.body.append(frame);`);
});

test('browser reach-out decisions persist across compatible builds, remain explicit, undo and surface storage failures', t => {
  const runChecks = runBrowserChecks(t); if (!runChecks) return;
  const people = [...'abcdefghi'].map(id => contact(id));
  people[0].displayName = '<Fixture & Friend>';
  people[0].sheet.friendshipTags = ['Saved friends'];
  const f = fixture(people), folder = tempFolder(t, 'reach-out-browser-synthetic-');
  f.addChat(people[0], 'one-to-one', '2026-10-01');
  f.addChat(people[1], 'one-to-one', '2026-10-03T00:05:06Z', 'messenger');
  f.addChat(people[1], 'one-to-one', '2026-10-03T00:05:00Z', 'gmail');
  for (const person of people.slice(2)) f.addChat(person, 'one-to-one', '2026-10-02', 'instagram');
  const clock = `const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:[${JSON.stringify(now)}]));}static now(){return NativeDate.parse(${JSON.stringify(now)});}};`;
  const writePage = (file: string, input = f) => {
    const html = renderWorkspace({ snapshot: input.saved, observations: null, graph: input.graph, suggestions: [] }).reachOut;
    fs.writeFileSync(path.join(folder, file), html.replace(REACH_OUT_SCRIPT, clock + REACH_OUT_SCRIPT)
      .replace(scriptHash(REACH_OUT_SCRIPT), scriptHash(clock + REACH_OUT_SCRIPT)));
  };
  writePage('dashboard.html');
  f.saved.contacts.reverse(); f.saved.contacts.find(c => c.id === 'a').displayName = 'Renamed Fixture'; writePage('rebuilt.html');
  const recent = fixture([contact('recent')]);
  recent.addChat(recent.saved.contacts[0], 'one-to-one', '2026-11-25');
  writePage('recent.html', recent);
  const unzoned = fixture([contact('utc', ['Saved friends']), contact('muse')]);
  unzoned.graph.timeZone = null;
  unzoned.addChat(unzoned.saved.contacts[0], 'one-to-one', '2026-10-03T00:05:06Z', 'gmail');
  const muse = unzoned.addChat(unzoned.saved.contacts[1], 'one-to-one', '2026-10-04');
  muse.latestFromMuse = true;
  muse.latestMuseAt = '2026-10-04T00:05:06.123456+02:00';
  writePage('unzoned.html', unzoned);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe'),checks={};let phase=0,first=null,second=null,key=null,baseline=null,excluded=null;
frame.style.cssText='width:1280px;height:1000px;border:0';
frame.onload=async()=>{const doc=frame.contentDocument,win=frame.contentWindow;
const data=JSON.parse(doc.getElementById('reach-out-data').textContent),list=doc.getElementById('reach-out-list');
const rows=()=>[...list.querySelectorAll('.reach-out-item')],ids=()=>rows().map(row=>row.dataset.reachOutId);
const stored=()=>Object.keys(win.localStorage).filter(k=>k.startsWith(data.namespace));
const panel=doc.querySelector('.reach-out-panel');
const hasPanel=()=>panel.parentElement===doc.querySelector('main');
if(phase===0){
checks.noInitialWrite=stored().length===0;checks.initialCount=rows().length===${people.length};
checks.reachOutPage=hasPanel();
checks.compact=rows().every(row=>row.getBoundingClientRect().height<356);
const rowFor=id=>rows().find(row=>row.querySelector('[data-reach-out-exclude="'+id+'"]'));
const business=id=>rowFor(id).querySelector('[data-reach-out-business]');
const details=rowFor('a').querySelector('.reach-out-details'),mark=business('a');
const more=mark.closest('.reach-out-more');
checks.detailsCollapsed=!mark.checkVisibility()&&!details.open&&!details.querySelector('summary').checkVisibility()&&
details.querySelector('summary').getAttribute('aria-label')==='Details for <Fixture & Friend>';
more.querySelector('summary').click();
details.querySelector('summary').click();
checks.detailsVisible=mark.checkVisibility()&&details.querySelector('li').checkVisibility()&&
details.innerText.includes('Email: a@example.invalid')&&details.innerText.includes('Phone: +12025550097')&&
details.innerText.includes('Saved tags: Saved friends');
const save=win.Storage.prototype.setItem;
win.Storage.prototype.setItem=()=>{throw new Error('Synthetic quota failure');};
mark.click();
checks.businessFailure=rowFor('a').querySelector('.reach-out-details').open&&
doc.getElementById('reach-out-status').textContent.includes('Could not save the business choice')&&
!JSON.parse(win.localStorage.getItem('heartbeat.chartEdits.v1')||'{"business":[]}').business.length;
win.Storage.prototype.setItem=save;
const chartKey='heartbeat.chartEdits.v1',chartEdits=()=>JSON.parse(win.localStorage.getItem(chartKey));
const writeFromAnotherTab=value=>{
const raw=JSON.stringify(value);
win.localStorage.setItem(chartKey,raw);
win.dispatchEvent(new win.StorageEvent('storage',{key:chartKey,newValue:raw}));
};
writeFromAnotherTab({hide:[],show:[],combine:[],business:[],person:[],lines:{direct:false}});
business('a').click();
checks.businessRemoved=!rowFor('a')&&chartEdits().business.length===1&&
stored().length===0&&chartEdits().lines.direct===false;
const otherTag='other-tab-business-tag',beforeLine=chartEdits();
win.localStorage.setItem(chartKey,JSON.stringify({...beforeLine,business:[...beforeLine.business,otherTag]}));
const beforeToggle=win.heartbeatChartPreferences.read();
win.heartbeatChartPreferences.write(beforeToggle,{...beforeToggle,lines:{...beforeToggle.lines,direct:true}});
checks.chartLinePreservesBusiness=chartEdits().business.includes(otherTag)&&chartEdits().lines.direct===true;
writeFromAnotherTab({...chartEdits(),lines:{direct:false,text:false}});
doc.getElementById('reach-out-undo').click();
checks.businessUndo=!!rowFor('a')&&chartEdits().lines.text===false&&
chartEdits().business.length===1&&chartEdits().business[0]===otherTag;
business('a').click();
phase=6;win.location.reload();return;}
if(phase===6){
const rowFor=id=>rows().find(row=>row.querySelector('[data-reach-out-exclude="'+id+'"]'));
const chartKey='heartbeat.chartEdits.v1',savedChart=JSON.parse(win.localStorage.getItem(chartKey));
checks.businessReload=!rowFor('a')&&savedChart.business.length===2;
const tag=data.candidates.find(c=>c.members.some(m=>m.exclusionId==='a')).members[0].businessTag;
win.localStorage.setItem(chartKey,JSON.stringify({...savedChart,business:savedChart.business.filter(value=>value!==tag)}));
win.dispatchEvent(new win.StorageEvent('storage',{key:chartKey}));
await Promise.resolve();
checks.businessUnmarked=!!rowFor('a');
const inferred=rowFor('a').querySelector('.reach-out-date'),exact=rowFor('b').querySelector('.reach-out-date');
checks.dayPrecision=inferred.textContent.includes('Oct 1, 2026 (day only)')&&inferred.querySelector('time').dateTime==='2026-10-01';
checks.exactZone=/Oct 2, 2026.*5:05:06.*(PDT|GMT-7)/.test(exact.textContent)&&exact.querySelector('time').dateTime==='2026-10-03T00:05:06Z';
checks.plainDate=rowFor('b').querySelector('.reach-out-age').textContent==='Last contacted Oct 2 on Messenger'&&
rows().every(row=>row.querySelector('.reach-out-age').getBoundingClientRect().height>0&&row.querySelector('.reach-out-date').closest('details')?.open===false);
checks.savedDates=rows().every(row=>row.querySelector('.reach-out-date time'));
first=rowFor('a').dataset.reachOutId;key=data.namespace+first;baseline=JSON.stringify(JSON.parse(doc.getElementById('reach-out-data').textContent));
const clickExclude=id=>doc.querySelector('[data-reach-out-exclude="'+id+'"]').click();
clickExclude('a');
checks.exclusionNoPause=!ids().includes(first)&&rows().length===${people.length - 1}&&!win.localStorage.getItem(key)&&
!doc.querySelector('#reach-out-save, #reach-out-save-status');
doc.getElementById('reach-out-undo').click();
checks.excludeUndo=ids().includes(first)&&doc.getElementById('reach-out-excluded').children.length===0;
const method=rowFor('a').querySelector('[data-reach-out-method]');
method.addEventListener('click',e=>e.preventDefault());method.click();
checks.intentNotDone=stored().length===0&&ids().includes(first)&&/^(mailto:|tel:|sms:)/.test(method.getAttribute('href'));
rowFor('a').querySelector('.reach-out-snooze summary').click();
checks.snoozeChoices=[...rowFor('a').querySelectorAll('[data-reach-out-snooze]')]
  .filter(el=>el.checkVisibility()).map(el=>el.textContent).join('|')==='1 week|1 month|3 months';
rowFor('a').querySelector('[data-reach-out-snooze="week"]').click();
const snoozed=JSON.parse(win.localStorage.getItem(key));
checks.snoozed=snoozed.kind==='snoozed'&&snoozed.until==='2026-12-25'&&!ids().includes(first)&&rows().length===${people.length - 1};
second=rows()[0].dataset.reachOutId;rows()[0].querySelector('[data-reach-out-done]').click();
const done=JSON.parse(win.localStorage.getItem(data.namespace+second));
checks.reportedOnly=done.kind==='reached-out'&&done.on==='2026-12-18'&&done.until==='2027-01-18'&&
JSON.stringify(data)===baseline&&!ids().includes(second);
excluded=rows()[0].querySelector('[data-reach-out-exclude]').dataset.reachOutExclude;
clickExclude(excluded);
phase=1;frame.src=${JSON.stringify(pathToFileURL(path.join(folder, 'rebuilt.html')).href)};return;}
if(phase===1){
checks.rebuild=!ids().includes(first)&&!ids().includes(second)&&stored().length===2;
const restore=doc.querySelector('[data-reach-out-restore="'+excluded+'"]');
checks.excludedAfterReload=!!restore&&!doc.querySelector('[data-reach-out-exclude="'+excluded+'"]');
restore.click();
checks.restored=!!doc.querySelector('[data-reach-out-exclude="'+excluded+'"]')&&stored().length===2;
const decisions=doc.getElementById('reach-out-decisions');checks.correctionAfterReload=decisions.children.length===2;
[...decisions.children].find(li=>li.textContent.includes('marked reached out')).querySelector('button').click();
checks.clear=ids().includes(second)&&!win.localStorage.getItem(data.namespace+second);
doc.getElementById('reach-out-undo').click();
checks.undo=JSON.parse(win.localStorage.getItem(data.namespace+second)).kind==='reached-out'&&!ids().includes(second);
const before=ids().join(','),set=win.Storage.prototype.setItem;
win.Storage.prototype.setItem=()=>{throw new Error('Synthetic quota failure');};
rows()[0].querySelector('[data-reach-out-done]').click();
checks.failure=ids().join(',')===before&&doc.getElementById('reach-out-status').textContent.includes('Could not save this choice');
rows()[0].querySelector('[data-reach-out-exclude]').click();
checks.exclusionFailure=ids().join(',')===before&&doc.getElementById('reach-out-excluded').children.length===0&&
doc.getElementById('reach-out-status').textContent.includes('Could not save this choice');
win.Storage.prototype.setItem=set;
win.localStorage.setItem(key,'{"kind":"snoozed","on":"2026-12-18","until":"2027-02-30"}');
phase=2;win.location.reload();return;}
if(phase===2){
checks.invalidVisible=doc.getElementById('reach-out-status').textContent.includes('could not be read')&&
win.localStorage.getItem(key).includes('2027-02-30');
const hidden=rows()[0],hiddenId=hidden.dataset.reachOutId,person=data.candidates.find(c=>c.id===hiddenId).members[0];
win.localStorage.setItem('heartbeat.chartEdits.v1',JSON.stringify({hide:[person.filters[0].tag],combine:[],business:[],person:[],show:[]}));
win.dispatchEvent(new win.StorageEvent('storage',{key:'heartbeat.chartEdits.v1'}));
checks.hidden=!ids().includes(hiddenId);
win.localStorage.setItem('heartbeat.chartEdits.v1',JSON.stringify({hide:data.candidates.flatMap(c=>c.members.flatMap(m=>m.filters.map(f=>f.tag))),
combine:[],business:[],person:[],show:[]}));
win.dispatchEvent(new win.StorageEvent('storage',{key:'heartbeat.chartEdits.v1'}));
checks.allHidden=rows().length===0&&hasPanel();
win.localStorage.removeItem('heartbeat.chartEdits.v1');
win.dispatchEvent(new win.StorageEvent('storage',{key:'heartbeat.chartEdits.v1'}));
checks.unhidden=rows().length>0&&hasPanel();
for(const candidate of data.candidates)win.localStorage.setItem(data.namespace+candidate.id,
JSON.stringify({kind:'snoozed',on:'2026-12-18',until:'2026-12-25'}));
win.dispatchEvent(new win.StorageEvent('storage',{key:data.namespace+data.candidates[0].id}));
checks.allSnoozed=rows().length===0&&hasPanel();
phase=3;win.location.reload();return;}
if(phase===3){
checks.allSnoozedReload=rows().length===0&&hasPanel()&&doc.getElementById('reach-out-decisions').children.length===data.candidates.length;
[...doc.getElementById('reach-out-decisions').querySelectorAll('button')]
.find(button=>/<Fixture & Friend>|Renamed Fixture/.test(button.getAttribute('aria-label'))).click();
checks.returned=rows().length===1&&hasPanel();
phase=4;frame.src=${JSON.stringify(pathToFileURL(path.join(folder, 'recent.html')).href)};return;}
if(phase===4){
checks.recentOnly=rows().length===0&&hasPanel()&&doc.getElementById('reach-out-empty').hidden===false;
phase=5;frame.src=${JSON.stringify(pathToFileURL(path.join(folder, 'unzoned.html')).href)};return;}
const dateRow=id=>rows().find(row=>row.querySelector('[data-reach-out-exclude="'+id+'"]'));
const utc=dateRow('utc')?.querySelector('.reach-out-date time');
checks.utcFallback=utc?.dateTime==='2026-10-03T00:05:06Z'&&utc.textContent.includes('Oct 3, 2026, 12:05:06 AM UTC')&&
dateRow('utc').querySelector('.reach-out-age').textContent.includes('Local contact date unknown');
const muse=dateRow('muse')?.querySelector('.reach-out-date time');
checks.museReportedDay=muse?.dateTime==='2026-10-04'&&muse.textContent==='Oct 4, 2026';
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(path.join(folder, 'dashboard.html')).href)};document.body.append(frame);`);
});

test('browser reach-out cards fit narrow, app-panel and desktop widths and work with native keyboard controls', async t => {
  if (!findBrowser()) {
    t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.');
    return;
  }
  const people = [contact('a', [], 'home'), contact('b', [], 'home'), contact('c'), contact('d', ['Saved friends'])];
  people[0].displayName = `Alexandria ${'Long'.repeat(18)} Fixture`;
  const punctuatedName = 'c \u{1F44B} (Fixture)';
  people[2].displayName = punctuatedName;
  people[0].addresses.push({ type: 'email', value: 'second@example.invalid' });
  const longEmail = 'a'.repeat(55) + '@example.invalid';
  people[2].addresses.push({ type: 'email', value: longEmail });
  people[3].addresses = [];
  for (const id of ['e', 'f', 'g']) {
    const member = contact(id, [], 'home');
    member.addresses = [];
    people.push(member);
  }
  const f = fixture(people);
  f.addChat(people[0], 'one-to-one', '2026-10-01');
  f.addChat(people[0], 'one-to-one', '2026-10-02T00:05:06Z', 'messenger');
  f.addChat(people[1], 'one-to-one', '2026-11-12');
  f.addChat(people[2], 'one-to-one', '2026-10-06');
  f.addChat(people[3], 'one-to-one', '2026-10-09');
  f.addChat(people[3], 'one-to-one', '2026-02-30');
  f.addChat(people[3], 'one-to-one', '2026-11-19T00:05:06', 'messenger');
  f.addChat(people[3], 'one-to-one', '2026-12-19').asOf = '2026-12-20';
  for (const person of people.slice(4)) f.addChat(person, 'one-to-one', '2026-09-01', 'instagram');
  const photo = 'fixture.png', bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYkhcAAANMAXNaBvWFAAAAAElFTkSuQmCC', 'base64');
  f.graph.nodes[0].photo = photo;
  f.graph.contactPhotos = new Map([[f.graph.nodes[0].sheetContactKey!, photo]]);
  f.graph.linkedPhotos.push({ key: 'fixture', file: photo, bytes, digest: hash(bytes) });
  const household = f.prepare().candidates.find(candidate => candidate.members.length === 5);
  assert.ok(household, 'Fixture must have a household');
  const householdSelector = JSON.stringify(`.reach-out-item[data-reach-out-id="${household.id}"]`);
  const file = path.join(tempFolder(t, 'reach-out-layout-synthetic-'), 'dashboard.html');
  fs.writeFileSync(file, renderWorkspace({ snapshot: f.saved, observations: null, graph: f.graph, suggestions: [] }).reachOut);
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, 'data:text/html,', 1280, 900);
    const evaluate = async <T>(expression: string): Promise<T> => {
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate',
        { expression, returnByValue: true, awaitPromise: true }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      return result.value as T;
    };
    const key = async (value: string, code: number) => {
      const event = { key: value, code: value, windowsVirtualKeyCode: code };
      await browser.send('Input.dispatchKeyEvent', value === 'Enter' ?
        { ...event, type: 'keyDown', text: '\r' } : { ...event, type: 'rawKeyDown' }, sessionId);
      await browser.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' }, sessionId);
    };
    const clock = await browser.send('Page.addScriptToEvaluateOnNewDocument', { source:
      `const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:[${JSON.stringify(now)}]));}};` }, sessionId);
    assert.ok(clock.identifier, 'DevTools did not return a script identifier');
    const url = pathToFileURL(file).href;
    await browser.navigate(url, sessionId);
    const ages = () => evaluate<string[]>(`[...document.querySelector(${householdSelector}).querySelectorAll('.reach-out-age')].map(el=>el.textContent)`);
    assert.deepEqual(await ages(), ['Last contacted Nov 12 on Google Messages']);
    assert.deepEqual(await evaluate(`(async () => {
      const card=document.querySelector(${householdSelector});
      const photo=card.querySelector('.reach-out-portrait img');await photo.decode();
      const noMethods=[...document.querySelectorAll('.reach-out-item')].find(el=>el.getAttribute('aria-label')==='d Fixture');
      const portraits=[...card.querySelectorAll('.reach-out-portrait')];
      return [photo.naturalWidth>0, card.querySelectorAll('.reach-out-portrait').length,
        card.querySelectorAll('.reach-out-portrait img').length,
        portraits.every(el=>getComputedStyle(el).borderRadius==='50%'), portraits[1].textContent,
        Math.round(portraits[0].getBoundingClientRect().right-portraits[1].getBoundingClientRect().left),
        [...card.querySelectorAll('.reach-out-date time')].map(el=>el.dateTime),
        noMethods.querySelector('.reach-out-age').textContent,noMethods.querySelector('.reach-out-people').getAttribute('href')];
    })()`), [true, 2, 1, true, 'BF', 5, ['2026-10-01', '2026-10-02T00:05:06Z', '2026-11-12',
      '2026-09-01', '2026-09-01', '2026-09-01'], 'Last contacted Oct 9 on Google Messages', 'people.html']);
    const single = f.prepare().candidates.find(c => c.members[0].exclusionId === 'c');
    assert.ok(single, 'Fixture must have a single-person card with methods');
    const singleSelector = JSON.stringify(`.reach-out-item[data-reach-out-id="${single.id}"]`);
    const links = (card: string) => evaluate<string[][]>(`[...document.querySelector(${card}).querySelectorAll('.reach-out-methods a')]
      .map(a=>[a.querySelector('.contact-method-icon+span')?.textContent??'',a.getAttribute('href'),a.getAttribute('aria-label'),a.title])`);
    assert.deepEqual(await links(singleSelector), [
      ['c', 'mailto:c@example.invalid', `Email ${punctuatedName} (c@example.invalid)`],
      ['', 'sms:+12025550099', `Text ${punctuatedName}`], ['', 'tel:+12025550099', `Call ${punctuatedName}`],
      ['aaaa\u2026', `mailto:${longEmail}`, `Email ${punctuatedName} (${longEmail})`]
    ].map(([label, href, name]) => [label, href, label === 'aaaa\u2026' ? `${name} ${label}` : name, name]));
    assert.deepEqual((await links(householdSelector)).slice(0, 4), [
      ['a', 'mailto:a@example.invalid', `Email ${people[0].displayName} (a@example.invalid)`],
      ['', 'sms:+12025550097', `Text ${people[0].displayName}`],
      ['', 'tel:+12025550097', `Call ${people[0].displayName}`],
      ['second', 'mailto:second@example.invalid', `Email ${people[0].displayName} (second@example.invalid)`]
    ].map(([label, href, name]) => [label, href, name, name]));
    assert.deepEqual(await evaluate(`(() => {
      const card=document.querySelector(${singleSelector}),links=[...card.querySelectorAll('.reach-out-methods a')];
      const icons=links.map(a=>a.querySelector('svg.contact-method-icon'));
      const shape=svg=>svg.querySelector('path').getAttribute('d');
      const saved=[...card.querySelectorAll('.reach-out-details svg')];
      return {initials:card.querySelector('.reach-out-portrait').textContent,
        noLegacyGlyph:!document.querySelector('#reach-out-list').textContent.includes('\\u260E'),
        icons:[...icons,...card.querySelectorAll('svg.reach-out-action-icon')].every(svg=>
          svg?.getAttribute('aria-hidden')==='true'&&svg.getAttribute('stroke')==='currentColor'&&
          svg.getAttribute('width')==='17'&&svg.getAttribute('height')==='17'),
        distinctShapes:new Set(icons.map(shape)).size,
        detailsReuse:saved.length===3&&saved.every(svg=>[shape(icons[0]),shape(icons[2])].includes(shape(svg)))};
    })()`), { initials: 'CF', noLegacyGlyph: true, icons: true, distinctShapes: 3, detailsReuse: true });
    for (const [width, columns] of [[320, 1], [390, 1], [797, 1], [1440, 3]]) {
      const target = width < 900 ? 44 : 34;
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
      // The headless browser hides scrollbars; reserve the app panel's Windows scrollbar space.
      await evaluate(`document.documentElement.style.paddingInlineEnd=${JSON.stringify(width <= 797 ? '17px' : '')}`);
      const layout = () => evaluate(`(() => {
        const list=document.getElementById('reach-out-list'),cards=[...list.querySelectorAll('.reach-out-item')];
        const r=el=>el.getBoundingClientRect();
        const within=(outer,inner)=>inner.left>=outer.left-1&&inner.right<=outer.right+1&&inner.width>0;
        const viewport=document.documentElement.clientWidth;
        const outOfBounds=cards.flatMap(card=>[...card.querySelectorAll('h4, button, select, summary, a')]
          .filter(el=>r(el).height&&(!within(r(card),r(el))||(!el.matches('h4')&&
            (el.scrollWidth>el.clientWidth+1||r(el).height<${target}||r(el).width<${target}))))
          .map(el=>el.getAttribute('aria-label')||el.textContent));
        return {width:window.innerWidth, columns:new Set(cards.map(c=>r(c).left)).size, cards:cards.length,
          noScroll:document.documentElement.scrollWidth<=viewport&&list.scrollWidth<=list.clientWidth,
          cardsInBounds:cards.every(card=>within({left:0,right:viewport},r(card))),outOfBounds};
      })()`);
      const outOfBounds: Array<string | null> = [];
      const expected = { width, columns, cards: 3, noScroll: true, cardsInBounds: true, outOfBounds };
      assert.deepEqual(await layout(), expected, `${width}px collapsed`);
      const compact = await evaluate<{ heights: number[]; alignedMethods: boolean; alignedControls: boolean; names: string[] }>(`(() => {
        const cards=[...document.querySelectorAll('.reach-out-item')],card=document.querySelector(${singleSelector});
        const rect=el=>el.getBoundingClientRect(),center=el=>rect(el).top+rect(el).height/2;
        const oneRow=els=>Math.max(...els.map(center))-Math.min(...els.map(center))<1;
        const controls=el=>[...el.querySelectorAll('[data-reach-out-done], .reach-out-icon')];
        const household=document.querySelector(${householdSelector});
        const memberRows=[...household.querySelectorAll('.reach-out-method-row')];
        const ordinary=memberRows.find(row=>row.querySelector('strong').textContent==='b Fixture');
        return {heights:cards.filter(el=>el!==household).map(el=>rect(el).height),
          alignedMethods:oneRow([...card.querySelectorAll('.reach-out-methods a')])&&
            oneRow([ordinary.querySelector('strong'),...ordinary.querySelectorAll('a')])&&memberRows.length===5&&
            new Set(memberRows.map(row=>row.querySelector('strong').textContent)).size===5,
          alignedControls:cards.every(el=>oneRow(controls(el))&&controls(el).length===3),
          names:controls(card).map(el=>el.getAttribute('aria-label'))};
      })()`);
      const { heights, ...controls } = compact;
      assert.ok(heights.every(height => height > 0 && height <= 184), `${width}px collapsed cards: ${heights}`);
      assert.deepEqual(controls, { alignedMethods: true, alignedControls: true,
        names: [`Mark reached out to ${punctuatedName}`, `Snooze ${punctuatedName}`, `More options for ${punctuatedName}`] },
      `${width}px compact controls`);
      assert.deepEqual(await evaluate(`(() => [${householdSelector},${singleSelector},'.reach-out-item[aria-label="d Fixture"]'].map(selector=>{
        const card=document.querySelector(selector);
        const controls=[...card.querySelectorAll('a, button, summary')];
        return controls.filter(el=>{
          if(!el.checkVisibility()||el.disabled)return false;
          el.scrollIntoView({block:'nearest',inline:'nearest'});
          const {left,top,width,height}=el.getBoundingClientRect();
          return height>=${target}&&width>=${target}&&el.contains(document.elementFromPoint(left+width/2,top+height/2));
        }).length;
      }))()`), [10, 7, 4], `${width}px controls are visible and reachable before opening any details`);
      assert.equal(await evaluate(`document.querySelector(${householdSelector}).querySelector('.reach-out-date').checkVisibility()`), false);
      await evaluate(`document.querySelector(${singleSelector}).querySelector('.reach-out-methods a').focus()`);
      for (const selector of ['a[href^="mailto:"]', 'a[href^="sms:"]', 'a[href^="tel:"]', `a[href="mailto:${longEmail}"]`, '[data-reach-out-done]',
        '.reach-out-snooze summary']) {
        assert.equal(await evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`), true, `${width}px ${selector}`);
        if (selector !== '.reach-out-snooze summary') await key('Tab', 9);
      }
      await key('Enter', 13);
      for (const duration of ['week', 'month', 'quarter']) {
        await key('Tab', 9);
        assert.equal(await evaluate("document.activeElement.dataset.reachOutSnooze"), duration);
      }
      await key('Escape', 27);
      const focused = () => evaluate(`[
        document.activeElement.getAttribute('aria-label') ?? document.activeElement.tagName,
        document.querySelector('.reach-out-menu[open] > summary')?.getAttribute('aria-label') ?? null
      ]`);
      assert.deepEqual(await focused(), [`Snooze ${punctuatedName}`, null], `${width}px Escape from Snooze`);
      await key('Tab', 9);
      assert.deepEqual(await focused(), [`More options for ${punctuatedName}`, null], `${width}px Tab to More`);
      await key('Enter', 13);
      for (const selector of ['[data-reach-out-business]', '[data-reach-out-exclude]', '.reach-out-evidence summary', '.reach-out-details summary']) {
        await key('Tab', 9);
        assert.equal(await evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`), true, `${width}px ${selector}`);
      }
      await key('Enter', 13);
      const showsSavedEmail = await evaluate(`(() => {
        const details = document.querySelector(${singleSelector}).querySelector('.reach-out-details');
        const method = [...details.querySelectorAll('li')].find(el=>el.textContent.includes(${JSON.stringify(longEmail)}));
        return [details.open, method?.checkVisibility() ?? false];
      })()`);
      assert.deepEqual(showsSavedEmail, [true, true], `${width}px Details shows the saved email`);
      await evaluate(`document.querySelector(${singleSelector}).querySelector('.reach-out-evidence summary').focus()`);
      await key('Enter', 13);
      assert.equal(await evaluate(`document.querySelector(${singleSelector}).querySelector('.reach-out-date').checkVisibility()`), true, `${width}px Contact dates`);
      assert.deepEqual(await layout(), expected, `${width}px expanded`);
      await key('Enter', 13);
      await evaluate(`document.querySelector(${singleSelector}).querySelector('.reach-out-details summary').focus()`);
      await key('Enter', 13);
      await key('Escape', 27);
      assert.deepEqual(await focused(), [`More options for ${punctuatedName}`, null], `${width}px Escape from More`);
    }
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: clock.identifier }, sessionId);
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source:
      `const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:['2026-12-24T12:00:00Z']));}};` }, sessionId);
    await browser.navigate(url, sessionId);
    assert.deepEqual(await ages(), ['Last contacted Nov 12 on Google Messages']);
    assert.equal(await evaluate(`(() => {
      const card=()=>document.querySelector(${householdSelector});
      card().querySelector('.reach-out-more summary').click();
      const scope=card().querySelector('select');
      scope.value=${JSON.stringify(people[0].sourceKey)};scope.dispatchEvent(new Event('change'));
      window.dispatchEvent(new Event('focus'));
      if(card().querySelector('select').value!==scope.value)return false;
      const mark=card().querySelector('[data-reach-out-done]');
      if(mark.getAttribute('aria-label')!==${JSON.stringify(`Mark reached out to ${people[0].displayName}`)})return false;
      mark.click();
      const id=${JSON.stringify(household.members[0].legacyPersonId)};
      const data=JSON.parse(document.getElementById('reach-out-data').textContent);
      return JSON.parse(localStorage.getItem(data.namespace+id)).kind==='reached-out'&&
        !document.querySelector('[data-reach-out-exclude="a"]')&&
        !!document.querySelector('[data-reach-out-exclude="b"]');
    })()`), true, 'The CSV preview keeps the per-person choice when you return to the page');
  });
});

test('browser reach-out household card exposes scoped controls and keeps the decision journal', (t: TestContext) => {
  const runChecks = runBrowserChecks(t); if (!runChecks) return;
  const workbookId = 'synthetic-household', folder = tempFolder(t, 'reach-out-household-synthetic-');
  const pages = renderStoreDashboard('synthetic', {
    workbookId, builtAt: now, window: resolvePeriod({ preset: '30d', timeZone: 'UTC', asOf: now }),
    people: ['a', 'b'].map<DashboardProjection['people'][number]>(id =>
      ({ id, name: `${id.toUpperCase()} Fixture`, householdId: 'home', interval: null, isSelf: 0 })),
    households: [{ id: 'home', label: 'Fixture home', interval: null }],
    methods: [
      { id: 'personal', personId: 'a', householdId: null, kind: 'email', raw: 'a@example.invalid', normalized: 'a@example.invalid', label: 'Home' },
      { id: 'personal-alt', personId: 'a', householdId: null, kind: 'email', raw: 'alternate@example.invalid', normalized: 'alternate@example.invalid', label: 'Home' },
      { id: 'shared', personId: null, householdId: 'home', kind: 'email', raw: 'home@example.invalid', normalized: 'home@example.invalid', label: 'Household' }
    ],
    tags: ['a', 'b'].map(personId => ({ personId, label: 'Fixture tag' })), catalogue: [],
    sources: [
      { id: 'fixture-facebook', platform: 'messenger', profile: 'facebook-accounts-center-v1', retrievedAt: now, status: 'partial' },
      { id: 'fixture-storage', platform: 'messenger', profile: 'messenger-secure-storage-v1', retrievedAt: null, status: 'unsupported' }
    ],
    direct: ['a', 'b'].map<DashboardProjection['direct'][number]>(personId => ({ personId, platform: 'messenger', accountId: 'fixture-account',
      importId: 'fixture-import', lastDay: '2026-10-02', latestDay: '2026-10-02',
      latestObservedAt: now, days: 1, medianGap: null, observedAt: now, coverage: 'partial' })),
    decisions: { workbookId, generation: 1, epoch: 1, entries: {}, operations: [], heads: [], legacyHeads: [], priorTargets: 0,
      orphans: 0, chart: { hide: [], show: [], business: [], person: [], combine: [], lines: { direct: true, text: true, group: true } } },
    history: null, sourceDigest: hash('synthetic household'), peopleTab: 'Fixture people'
  });
  const clock = `const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:[${JSON.stringify(now)}]));}};`;
  for (const name of ['dashboard.html', 'reach-out.html'] as const)
    fs.writeFileSync(path.join(folder, name), pages[name].replace(STORE_REACH_OUT_SCRIPT, clock + STORE_REACH_OUT_SCRIPT)
      .replace(scriptHash(STORE_REACH_OUT_SCRIPT), scriptHash(clock + STORE_REACH_OUT_SCRIPT)));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:797px;height:900px;border:0';
const done='[data-reach-out-done]';
frame.onload=()=>{
const home=frame.contentDocument.querySelector('.reach-out-item'),homeDone=home.querySelector(done);
const homeBoth=homeDone.textContent==='Mark both reached out';
home.querySelector('.reach-out-more summary').click();
home.querySelector('fieldset input').click();
const homeNarrowed=homeDone.textContent==='Mark reached out (1)'&&homeDone.getAttribute('aria-label')==='Mark reached out to B Fixture';
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow;
const bridge=win.heartbeatDecisions;
const card=()=>doc.querySelector('.reach-out-item'),find=selector=>card().querySelector(selector);
const visible=el=>el?.checkVisibility()&&el.getBoundingClientRect().height>=32;
const methods=[...card().querySelectorAll('.reach-out-methods a')];
const labels=methods.length===3&&methods.every(visible)&&
methods[0].getAttribute('aria-label')==='Email A Fixture (a@example.invalid)'&&methods[0].getAttribute('href')==='mailto:a@example.invalid'&&
methods[2].getAttribute('aria-label')==='Email (shared household method)'&&methods[2].getAttribute('href')==='mailto:home@example.invalid'&&
[...card().querySelectorAll('.reach-out-methods strong')].map(el=>el.innerText).join(',')==='A Fixture,B Fixture,Shared household methods';
const later='[data-reach-out-snooze="quarter"]';
const excludeA='[data-reach-out-exclude="a"]',excludeB='[data-reach-out-exclude="b"]';
const more=()=>find('.reach-out-more summary').click(),snooze=()=>find('.reach-out-snooze summary').click();
const collapsed=visible(find(done))&&[later,excludeA,excludeB,'[data-reach-out-business]','.reach-out-date']
  .every(selector=>!find(selector).checkVisibility());
const hasSave=()=>!!doc.querySelector('#reach-out-save, #reach-out-save-status, #reach-out-backup'),startsClean=!hasSave();
const target=id=>['household','home',['a','b'],[id]],undo=()=>doc.getElementById('reach-out-undo').click();
const whole=['household','home',['a','b'],['a','b']];
find(done).click();
const both=bridge.get(whole)?.action==='reached_out'&&!card()&&!hasSave();
undo();more();
const scope=index=>card().querySelectorAll('fieldset input')[index].click();
scope(0);scope(1);
const guarded=find(later).disabled&&find(done).disabled;
scope(0);scope(1);
const perPerson=[excludeA,excludeB,'[data-reach-out-business]'].every(selector=>visible(find(selector)));
const unloadedSource=find('.reach-out-evidence').textContent.includes('Not loaded: Messenger Secure Storage.')&&
!find('.reach-out-evidence').textContent.includes('Facebook Accounts Center');
const details=find('.reach-out-details');details.querySelector('summary').click();
const householdDetails=[...details.querySelectorAll('li')].every(el=>el.checkVisibility())&&
details.innerText.includes('Email (Home): a@example.invalid')&&details.innerText.includes('Email (Home): alternate@example.invalid')&&
details.innerText.includes('Shared household methods')&&details.innerText.includes('Email (Household): home@example.invalid')&&
details.innerText.includes('B Fixture')&&details.innerText.includes('No saved phone or email.');
find('button[aria-label="Mark as business: A Fixture"]').click();
const chart=()=>JSON.parse(bridge.get(['chart']).value);
const businessOnlyA=chart().business.length===1&&!find(excludeA)&&!!find(excludeB);
undo();
const businessUndo=chart().business.length===0&&!!find(excludeA)&&!!find(excludeB);
more();scope(1);win.dispatchEvent(new win.Event('focus'));snooze();find(later).click();
const snoozed=bridge.get(target('a'))?.action==='snooze'&&JSON.parse(bridge.get(target('a')).value).until==='2027-03-18'&&!bridge.get(target('b'));
undo();more();scope(0);find(done).click();
const reached=bridge.get(target('b'))?.action==='reached_out'&&bridge.get(target('a'))?.value===null;
undo();more();find(excludeA).click();
const exclusion=['reach-exclusion','a'];
const excludedOnlyA=bridge.get(exclusion)?.action==='exclude'&&!bridge.get(['reach-exclusion','b'])&&!!find(excludeB)&&!find(excludeA);
const excludedMethodsHidden=!find('.reach-out-method-links a');
const restore=doc.querySelector('[data-reach-out-restore="a"]');
restore.closest('details').open=true;restore.click();
const restored=bridge.get(exclusion)?.action==='restore'&&!!find(excludeA)&&!!find('[href="mailto:home@example.invalid"]');
more();scope(1);find(excludeA).click();
more();
const remaining=find('fieldset input'),narrowedScope=remaining&&!remaining.checked&&find(done).disabled&&find(later).disabled;
remaining?.click();
const remainingCanBeChosen=!find(done).disabled&&find(done).getAttribute('aria-label')==='Mark reached out to B Fixture';
doc.querySelector('[data-reach-out-restore="a"]').click();
doc.dispatchEvent(new win.Event('visibilitychange'));
const restoredScope=[...card().querySelectorAll('fieldset input')].map(input=>input.checked).join(',')==='false,true';
finishBrowserCheck({homeBoth,homeNarrowed,labels,collapsed,startsClean,both,guarded,perPerson,unloadedSource,householdDetails,businessOnlyA,businessUndo,snoozed,reached,excludedOnlyA,excludedMethodsHidden,restored,
  narrowedScope,remainingCanBeChosen,restoredScope});
};
frame.src=${JSON.stringify(pathToFileURL(path.join(folder, 'reach-out.html')).href)};
};
frame.src=${JSON.stringify(pathToFileURL(path.join(folder, 'dashboard.html')).href)};document.body.append(frame);`);
});

test('Reach out keeps its transitions and can recover from a Sources backup', async t => {
  if (!findBrowser()) { t.skip('No Chromium browser found; set HEARTBEAT_BROWSER to run browser regressions.'); return; }
  const f = fixture([...'abcdefg'].map(id => contact(id)));
  for (const person of f.saved.contacts) f.addChat(person, 'one-to-one', '2024-10-01', 'instagram');
  f.graph.linkEvidence = new Map();
  for (const [index, node] of f.graph.nodes.entries()) f.graph.linkEvidence.set(node.id, {
    members: [{ source: 'gmail', address: `${index}@example.invalid` }], accounts: new Map(), profiles: []
  });
  // Use one origin for cross-page storage; file URL storage is browser-dependent.
  const pagesByPath = new Map<string, string>();
  const server = http.createServer((req, res) => {
    const html = pagesByPath.get(req.url ?? '');
    res.writeHead(html === undefined ? 404 : 200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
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
  const page = (name: string, value?: unknown, input = f) => {
    const pages = renderWorkspace({ snapshot: input.saved, observations: input.observations.messages.length ? input.observations : null,
      graph: input.graph, suggestions: [],
      reachOutRecord: value === undefined ? undefined : { value } });
    pagesByPath.set(`/${name}`, name === 'sources.html' ? pages.sources : name.startsWith('reach-out') ? pages.reachOut : pages.dashboard);
    return `http://127.0.0.1:${address.port}/${name}`;
  };
  const url = page('first.html');
  await withBrowser(async browser => {
    const { sessionId } = await openPage(browser, 'data:text/html,', 797, 900);
    const evaluate = async (expression: string) => {
      const { result, exceptionDetails } = await browser.send('Runtime.evaluate',
        { expression, returnByValue: true, awaitPromise: true }, sessionId);
      assert.equal(exceptionDetails, undefined, JSON.stringify(exceptionDetails));
      return result.value;
    };
    const setup = `
const list=document.getElementById('reach-out-list'),panel=list.closest('section'),rows=()=>[...list.querySelectorAll('.reach-out-item')];
const firstAction=card=>card?.querySelector('a[href],button:not(:disabled),summary');
const rect=el=>JSON.stringify(el.getBoundingClientRect().toJSON());
const unchanged=snapshots=>snapshots.every(([card,observer,bounds])=>card.isConnected&&!observer.takeRecords().length&&
  !observer.changed&&rect(card)===bounds);
const snapshot=except=>rows().filter(card=>card!==except).map(card=>{
  const observer=new MutationObserver(()=>{observer.changed=true;});
  observer.observe(card,{childList:true,attributes:true,characterData:true,subtree:true});
  return [card,observer,rect(card)];
});
const mark=()=>rows()[0].querySelector('[data-reach-out-done]'),undo=document.getElementById('reach-out-undo');
const snooze=card=>{
  card.querySelector('.reach-out-snooze summary').click();
  card.querySelector('[data-reach-out-snooze="week"]').click();
};
const status=document.getElementById('reach-out-status');
const hasSave=()=>!!document.querySelector('#reach-out-save, #reach-out-save-status, #reach-out-backup');
const settle=()=>Promise.allSettled(panel.getAnimations({subtree:true}).map(a=>a.finished));
const fits=()=>document.documentElement.scrollWidth===document.documentElement.clientWidth&&list.scrollWidth===list.clientWidth;
`;
    for (const [width, height, reduced] of [[1440, 900, false], [390, 844, false], [320, 900, true]] as const) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion',
        value: reduced ? 'reduce' : 'no-preference' }] }, sessionId);
      await browser.navigate(url, sessionId);
      assert.deepEqual(await evaluate(`(async()=>{${setup}
const card=rows()[1],done=card.querySelector('[data-reach-out-done]'),old=card.dataset.reachOutId;
const peers=snapshot(card),bounds=rect(card),scroll=window.scrollY,main=document.querySelector('main'),mainScroll=main.scrollTop;
const style=getComputedStyle(done);
const primary=style.borderTopStyle==='solid'&&style.borderTopWidth!=='0px'&&
done.getBoundingClientRect().height>=(innerWidth<900?44:36)&&
!!done.querySelector('svg[aria-hidden="true"]')&&done.textContent==='Mark reached out';
const seeAll=document.getElementById('home-reach-all').getBoundingClientRect();
const touchTarget=innerWidth>=900||seeAll.width>=44&&seeAll.height>=44;
const noSaveBefore=!hasSave();
done.click();
const noSaveAfter=!hasSave();
const replacement=rows()[1];
const swappedInPlace=!card.isConnected&&replacement.dataset.reachOutId!==old&&rect(replacement)===bounds&&rows().length===3;
const replacementFocused=document.activeElement===firstAction(replacement);
const announcement=status.getAttribute('aria-live')==='polite'&&/Nice work!.*Next suggestion/.test(status.textContent);
const ghost=panel.querySelector('.reach-out-exiting');
const animated=!!ghost?.querySelector('.reach-out-sparks')&&replacement.classList.contains('reach-out-entering');
const confined=!ghost||rect(ghost)===bounds;
const overflowFree=fits();
await settle();
const cleaned=!panel.querySelector('.reach-out-exiting,.reach-out-entering,.reach-out-sparks');
const stationary=unchanged(peers)&&window.scrollY===scroll&&main.scrollTop===mainScroll;
undo.click();
const returned=rows().find(el=>el.dataset.reachOutId===old);
const undoFocus=firstAction(returned)===document.activeElement&&status.textContent.startsWith('Undone');
const undoAnimated=returned.classList.contains('reach-out-entering');
await settle();
return {primary,touchTarget,noSaveBefore,noSaveAfter,swappedInPlace,replacementFocused,announcement,animated,confined,overflowFree,cleaned,stationary,
undoFocus,undoAnimated,undoInPlace:rows()[1]===returned&&rect(returned)===bounds&&unchanged(peers),afterFits:fits()};
})()`), { primary: true, touchTarget: true, noSaveBefore: true, noSaveAfter: true, swappedInPlace: true, replacementFocused: true,
        announcement: true, animated: !reduced, confined: true, overflowFree: true, cleaned: true, stationary: true,
        undoFocus: true, undoAnimated: !reduced, undoInPlace: true, afterFits: true }, `${width}px`);
      if (reduced) continue;
      assert.deepEqual(await evaluate(`(async()=>{${setup}
const data=JSON.parse(document.getElementById('reach-out-data').textContent);
const outcomes={};
for(const action of ['snooze','exclude','business','not tracking']){
  const card=rows()[1],id=card.dataset.reachOutId,peers=snapshot(card),bounds=rect(card);
  const candidate=data.candidates.find(row=>row.id===id);
  const storageKey=data.trackingScope+candidate.members[0].trackingKeys[0];
  function changeTracking(value){
    if(value)localStorage.setItem(storageKey,value);else localStorage.removeItem(storageKey);
    window.dispatchEvent(new StorageEvent('storage',{key:storageKey,newValue:value,storageArea:localStorage}));
  }
  if(action==='not tracking'){
    firstAction(card).focus({preventScroll:true});
    changeTracking(JSON.stringify({label:card.getAttribute('aria-label'),members:candidate.members[0].trackingKeys}));
  }else if(action==='snooze')snooze(card);
  else {
    card.querySelector('.reach-out-more summary').click();
    card.querySelector('[data-reach-out-'+action+']').click();
  }
  const replacement=rows()[1];
  const swapped=!card.isConnected&&replacement.dataset.reachOutId!==id&&rect(replacement)===bounds&&
    document.activeElement===firstAction(replacement)&&unchanged(peers);
  if(action==='not tracking')changeTracking(null);else undo.click();
  await settle();
  outcomes[action]=swapped&&rows()[1].dataset.reachOutId===id&&rect(rows()[1])===bounds&&unchanged(peers);
}
return outcomes;
})()`), { snooze: true, exclude: true, business: true, 'not tracking': true }, `Home actions ${width}px`);
    }
    const mixed = fixture([...['j', 'k', 'l'].map(id => contact(id, ['Fixture friends'])),
      ...['m', 'n', 'o'].map(id => contact(id, [], 'home'))]);
    for (const [index, person] of mixed.saved.contacts.entries())
      mixed.addChat(person, 'one-to-one', index < 3 ? '2022-10-01' : '2024-10-01', 'instagram');
    const mixedHome = page('mixed.html', undefined, mixed);
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }, sessionId);
    await browser.navigate(mixedHome, sessionId);
    assert.deepEqual(await evaluate(`(()=>{${setup}
const card=rows()[1],bounds=rect(card),peers=snapshot(card);
card.querySelector('[data-reach-out-done]').click();
const household=rows()[1],box=household.getBoundingClientRect();
const tools=[...household.querySelectorAll('.home-reach-tools > details > summary,[data-reach-out-done]')];
return {
  replacement:!card.classList.contains('home-reach-household')&&household.classList.contains('home-reach-household'),
  sameBounds:rect(household)===bounds,
  stationary:unchanged(peers),
  toolsFit:tools.length===3&&tools.every(el=>{const r=el.getBoundingClientRect();
    return r.top>=box.top&&r.bottom<=box.bottom&&r.left>=box.left&&r.right<=box.right;})
};
})()`), { replacement: true, sameBounds: true, stationary: true, toolsFit: true },
    'mobile: a larger household fits the former single-person slot');
    const all = page('reach-out.html');
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, sessionId);
      await browser.navigate('about:blank', sessionId);
      await browser.navigate(all, sessionId);
      assert.deepEqual(await evaluate(`(async()=>{${setup}
const card=rows()[3],id=card.dataset.reachOutId;
card.scrollIntoView({block:'center'});
const main=document.querySelector('main'),scroll=window.scrollY,mainScroll=main.scrollTop;
const bounds=rect(card),peers=snapshot(card),height=list.getBoundingClientRect().height;
snooze(card);
await settle();
const preserved=!card.isConnected&&rows().length===peers.length&&unchanged(peers)&&
  window.scrollY===scroll&&main.scrollTop===mainScroll;
undo.click();
await settle();
const restored=rows()[3].dataset.reachOutId===id&&rect(rows()[3])===bounds&&
  firstAction(rows()[3])===document.activeElement&&unchanged(peers);
const tail=rows().at(-1);
// The tab ends at the list, so keep scroll clamping from moving the peers while it collapses.
window.scrollTo(0,0);main.scrollTop=0;
const others=snapshot(tail);
snooze(tail);
const collapsing=list.getAnimations().length>0;
await settle();
const collapsedRows=rows().length===others.length,collapsedPeers=unchanged(others),shrunk=list.getBoundingClientRect().height<height;
undo.click();
await settle();
return {scrolled:innerWidth>=900||scroll>0||mainScroll>0,preserved,restored,collapsing,collapsedRows,collapsedPeers,shrunk,allRestored:rows().length===peers.length+1};
})()`), { scrolled: true, preserved: true, restored: true, collapsing: true, collapsedRows: true, collapsedPeers: true, shrunk: true, allRestored: true }, `See all ${width}px`);
    }
    const dated = Array.from({ length: 41 }, (_, index) => {
      const person = contact(`person-${index}`);
      person.addresses[1].value = `+12025550${String(index).padStart(3, '0')}`;
      return person;
    });
    const curated = fixture([...dated, contact('undated', ['Fixture friends'])]);
    for (const [index, person] of dated.entries()) {
      if (index < 21) curated.addTexts(person, ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22']);
      else curated.addChat(person, 'one-to-one', '2022-10-01', 'instagram');
    }
    const clock = await browser.send('Page.addScriptToEvaluateOnNewDocument', { source:
      `const NativeDate=Date;Date=class extends NativeDate{constructor(...a){super(...(a.length?a:[${JSON.stringify(now)}]));}};` }, sessionId);
    await browser.navigate(page('reach-out-curated.html', undefined, curated), sessionId);
    assert.deepEqual(await evaluate(`(async()=>{${setup}
const more=document.getElementById('reach-out-show-more'),initial=rows();
const usual=cards=>cards.filter(card=>card.querySelector('.reach-out-age').textContent.startsWith('Usually')).length;
const firstPage=initial.length===18&&usual(initial)===9&&!more.hidden;
const initialPeers=snapshot(),main=document.querySelector('main'),scroll=window.scrollY,mainScroll=main.scrollTop;
more.click();
await settle();
const secondPage=rows().length===36&&usual(rows().slice(18))===9&&!more.hidden;
const revealFocus=document.activeElement===firstAction(rows()[18]);
window.scrollTo(0,scroll);main.scrollTop=mainScroll;
const appended=unchanged(initialPeers)&&initial.every((card,i)=>rows()[i]===card);
const card=rows()[21],id=card.dataset.reachOutId,bounds=rect(card),peers=snapshot(card);
snooze(card);await settle();
const replaced=rows().length===36&&!card.isConnected&&rect(rows()[21])===bounds&&
  firstAction(rows()[21])===document.activeElement&&unchanged(peers);
undo.click();await settle();
const restored=rows()[21].dataset.reachOutId===id&&rect(rows()[21])===bounds&&
  firstAction(rows()[21])===document.activeElement&&unchanged(peers);
more.click();await settle();
const final=rows(),unique=new Set(final.map(row=>row.dataset.reachOutId));
const exhausted=final.length===41&&unique.size===41&&more.hidden&&
  final.every(row=>!row.textContent.includes('undated Fixture'));
return {firstPage,secondPage,revealFocus,appended,replaced,restored,exhausted,fit:fits()};
})()`), { firstPage: true, secondPage: true, revealFocus: true, appended: true, replaced: true, restored: true,
      exhausted: true, fit: true }, 'curated pages append after stable slots and keep replacements and Undo in place');
    const uneven = fixture([dated[0], ...dated.slice(21, 39)]);
    uneven.addTexts(dated[0], ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22']);
    for (const person of dated.slice(21, 39)) uneven.addChat(person, 'one-to-one', '2022-10-01', 'instagram');
    await browser.navigate(page('reach-out-uneven.html', undefined, uneven), sessionId);
    assert.deepEqual(await evaluate(`(async()=>{${setup}
const card=rows()[0],id=card.dataset.reachOutId,bounds=rect(card),peers=snapshot(card);
const more=document.getElementById('reach-out-show-more');
const title=card.previousElementSibling.querySelector('h3'),before=title.textContent;
snooze(card);await settle();
const replacement=rows()[0];
const filled=rows().length===18&&replacement.dataset.reachOutId!==id&&rect(replacement)===bounds&&
  firstAction(replacement)===document.activeElement&&unchanged(peers)&&more.hidden;
const updatedHeading=before==='People you usually contact'&&title.textContent==='People to reconnect with';
undo.click();await settle();
return {filled,updatedHeading,restored:rows().length===18&&rows()[0].dataset.reachOutId===id&&
  rect(rows()[0])===bounds&&unchanged(peers)&&!more.hidden&&title.textContent===before};
})()`), { filled: true, updatedHeading: true, restored: true }, 'a suggestion from the other category replaces the last regular in its slot');
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: clock.identifier }, sessionId);
    const aliases = ['u', 'v', 'w', 'x'].map(id => contact(id));
    for (const person of aliases.slice(0, 2)) person.addresses.push({ type: 'email', value: 'shared@example.invalid' });
    const shared = fixture(aliases);
    for (const person of aliases)
      shared.addChat(person, 'one-to-one', person.id === 'x' ? '2024-10-02' : '2024-10-01', 'instagram');
    await browser.navigate(page('shared-methods.html', undefined, shared), sessionId);
    assert.deepEqual(await evaluate(`(async()=>{${setup}
const card=rows().find(el=>el.getAttribute('aria-label')==='u Fixture');
const peer=rows().find(el=>el.getAttribute('aria-label')==='v Fixture');
const peers=snapshot(card).filter(([el])=>el!==peer),box=rect(peer);
const primary=peer.querySelector('[data-reach-out-done]'),details=peer.querySelector('.reach-out-details');
const alias=()=>peer.querySelector('a[href="mailto:shared@example.invalid"]');
const safe=()=>peer.querySelector('a[href="mailto:v@example.invalid"]');
const before=!!alias()&&details.textContent.includes('shared@example.invalid');
card.querySelector('.reach-out-more summary').click();
card.querySelector('[data-reach-out-exclude]').click();
await settle();
const preserved=peer.isConnected&&rect(peer)===box&&peer.contains(primary)&&peer.contains(details)&&unchanged(peers);
const filtered=!alias()&&!!safe()&&!details.textContent.includes('shared@example.invalid');
undo.click();
await settle();
return {before,preserved,filtered,restored:!!alias()&&details.textContent.includes('shared@example.invalid')&&
  rect(peer)===box&&peer.contains(primary)&&unchanged(peers)};
})()`), { before: true, preserved: true, filtered: true, restored: true },
    'a shared method is filtered without replacing or moving its eligible peer');

    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
    for (const crossSection of [false, true]) {
      const household = (crossSection ? ['t', 'y'] : ['p', 'q', 'r']).map(id => contact(id, [], 'home'));
      const peer = contact('s'), split = fixture([...household, peer]);
      for (const [index, person] of household.entries()) {
        if (crossSection && index > 0) split.addChat(person, 'one-to-one', '2024-10-01');
        else split.addTexts(person, ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22']);
      }
      split.addChat(peer, 'one-to-one', crossSection ? '2026-09-01' : '2024-10-01');
      await browser.navigate(page(`reach-out-household-${crossSection}.html`, undefined, split), sessionId);
      assert.deepEqual(await evaluate(`(async()=>{${setup}
const card=rows().find(el=>el.querySelector('select')),id=card.dataset.reachOutId,bounds=rect(card),peers=snapshot(card);
const scope=card.querySelector('select'),member=scope.options[1];
scope.value=member.value;scope.dispatchEvent(new Event('change'));
snooze(card);
await settle();
const replacement=rows()[0],preserved=rows().length===peers.length+1&&!card.isConnected&&
  rect(replacement)===bounds&&replacement.dataset.reachOutId!==id&&
  firstAction(replacement)===document.activeElement&&unchanged(peers);
const survivor=!${crossSection}||replacement.getAttribute('aria-label')==='y Fixture';
undo.click();
await settle();
return {preserved,survivor,restored:rows().length===peers.length+1&&rows()[0].dataset.reachOutId===id&&
  rect(rows()[0])===bounds&&unchanged(peers)&&!list.querySelector('.reach-out-vacancy:not([hidden])')};
})()`), { preserved: true, survivor: true, restored: true }, crossSection
        ? 'a survivor from a different section takes the original slot'
        : 'a split household does not move later sections or leave a gap on Undo');
    }
    await browser.navigate(url, sessionId);
    const first = await evaluate(`(async()=>{${setup}
const id=rows()[0].dataset.reachOutId;
mark().click();
if(rows().some(el=>el.dataset.reachOutId===id))throw Error(status.textContent||'Reach-out choice did not take effect');
await settle();
return id;
})()`);
    assert.equal(typeof first, 'string');
    await browser.navigate(page('sources.html'), sessionId);
    const record = await evaluate(`(async()=>{
const button=document.getElementById('reach-out-backup'),status=document.getElementById('reach-out-backup-status');
const create=URL.createObjectURL;
URL.createObjectURL=()=>{throw Error('synthetic denied');};button.click();
if(status.textContent!=='Could not download the backup.')throw Error(status.textContent);
let bytes, filename;
URL.createObjectURL=blob=>{bytes=blob.text();return create(blob);};
HTMLAnchorElement.prototype.click=function(){filename=this.download;};
button.click();
if(status.textContent!=='Download requested.'||filename!=='heartbeat-decision-recovery-reach-out.json')throw Error(status.textContent);
const record=JSON.parse(await bytes);
if(record.decisions[${JSON.stringify(first)}]?.kind!=='reached-out')throw Error('Missing reach-out choice');
localStorage.clear();return record;
})()`);
    const rebuilt = page('rebuilt.html', record);
    await browser.navigate(rebuilt, sessionId);
    assert.equal(await evaluate(`(()=>{${setup}
return !rows().some(el=>el.dataset.reachOutId===${JSON.stringify(first)})&&!hasSave()&&
document.getElementById('reach-out-decisions').textContent.includes('You marked reached out');
})()`), true);
    await evaluate(`(async()=>{${setup}
const id=${JSON.stringify(first)},decision=()=>[...document.querySelectorAll('#reach-out-decisions button')]
  .find(button=>button.textContent==='Return to queue');
decision().click();
snooze(rows().find(el=>el.dataset.reachOutId===id));
decision().click();
})()`);
    await browser.navigate(rebuilt, sessionId);
    assert.equal(await evaluate(`(()=>{${setup}
return rows().some(el=>el.dataset.reachOutId===${JSON.stringify(first)});
})()`), true);
    const last = fixture([contact('last')]);
    last.addChat(last.saved.contacts[0], 'one-to-one', '2024-10-01', 'instagram');
    await browser.navigate(page('one.html', undefined, last), sessionId);
    assert.equal(await evaluate(`(()=>{${setup}
const empty=document.getElementById('reach-out-empty');
const preferences=window.heartbeatChartPreferences,data=JSON.parse(document.getElementById('reach-out-data').textContent);
const exactTag=data.candidates[0].members[0].businessTag;
for(const action of ['done','snooze','exclude','business']){
const card=rows()[0],only=card?.dataset.reachOutId;if(!only)return false;
if(action==='snooze')snooze(card);
else{
if(action!=='done')card.querySelector('.reach-out-more summary').click();
card.querySelector('[data-reach-out-'+action+']').click();
}
if(rows().length||empty.hidden||document.activeElement.id!=='reach-out-heading'||!status.textContent.includes('No eligible suggestions'))return false;
if(action==='business'&&!preferences.read().business.includes(exactTag))return false;
undo.click();
if(rows().length!==1||rows()[0].dataset.reachOutId!==only||!empty.hidden)return false;
if(action==='business'&&preferences.read().business.includes(exactTag))return false;
}
return true;
})()`), true);
    for (const [target, count] of [[url, 3], [page('business-last.html', undefined, last), 0]] as const) {
      await browser.navigate(target, sessionId);
      assert.equal(await evaluate(`(()=>{${setup}
const before=new Set(rows().map(el=>el.dataset.reachOutId)),old=rows()[0].dataset.reachOutId;
rows()[0].querySelector('.reach-out-more summary').click();
rows()[0].querySelector('[data-reach-out-business]').click();
const first=firstAction(rows().find(el=>!before.has(el.dataset.reachOutId)))||document.getElementById('reach-out-heading');
const replaced=rows().length===${count}&&!rows().some(el=>el.dataset.reachOutId===old)&&
document.activeElement===first&&status.textContent.includes(${JSON.stringify(count ? 'Next suggestion' : 'No eligible suggestions')});
undo.click();
return replaced&&document.activeElement.closest('.reach-out-item')?.dataset.reachOutId===old&&status.textContent.startsWith('Undone');
})()`), true, count ? 'Home fills the vacated card' : 'Home can undo the last card');
    }
  });
});
