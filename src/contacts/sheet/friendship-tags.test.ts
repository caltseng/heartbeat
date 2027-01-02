import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runBrowserChecks, cli, tempFolder } from '../dev/fixtures.ts';
import { findBrowser } from '../../../scripts/fixtures.ts';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { hash } from '../core/lib.ts';
import { resolvePeriod } from '../core/period.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { HOUSEHOLDS_TAB, MAX_FRIENDSHIP_TAGS, MAX_FRIENDSHIP_TAG_LENGTH,
  friendshipTagKey, parseFriendshipTags, type SheetWorkbook } from '../model/sheet-tables.ts';
import { PEOPLE_TAB, projectSheet } from './sheet-directory.ts';
import { planFriendshipTags, friendshipTagReadback } from './friendship-tags.ts';
import { renderDashboard, renderTriagePage, renderWorkspace, workspaceActivity } from '../preview/contact-dashboard.ts';
import { groupTagData } from '../preview/group-tag-panel.ts';
import { renderStoreDashboard } from '../preview/store-dashboard.ts';
import { DECISION_TRANSFER_SCRIPT } from '../preview/decision-transfer-panel.ts';
import { FRESHNESS_SCRIPT } from '../preview/source-freshness.ts';
import { PORTRAIT_SCRIPT, WORKSPACE_SCRIPT } from '../preview/workspace-ui.ts';
import { CONTACT_INFO_SCRIPT } from '../preview/contact-info.ts';
import { FRIENDSHIP_TAGS_SCRIPT } from '../preview/friendship-tag-script.ts';
import { ACCEPT_TAG_CONFIDENCE, rankTagSuggestions } from '../preview/tag-suggestions.ts';
import type { TagSuggestionGroup } from '../preview/tag-suggestions.ts';
import { CHART_PREFERENCES_SCRIPT } from '../preview/chart-preferences.ts';
import { TRIAGE_SYNC_SCRIPT } from '../preview/triage-sync-client.ts';
import { TRIAGE_SYNC_ORIGIN } from '../model/triage-sync-protocol.ts';
import { validateFriendshipTagCatalogue, validateFriendshipTagProposals, parseFriendshipTagCatalogue,
  createFriendshipTagResolver } from '../model/friendship-tag-data.ts';
import { projectGoogleCSV } from '../model/contact-data.ts';
import { connectionModel } from '../model/connection-graph.ts';
import type { MuseRecency } from '../links/messages-observations.ts';
import { mergeNativeMeta, type NativeMetaInput } from '../links/native-meta-inputs.ts';
import type { GmailSource } from '../sources/gmail-metadata.ts';
import type { DashboardProjection } from '../store/dashboard-summary.ts';
import crypto from 'node:crypto';


const now = '2026-12-01T12:00:00.000Z';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
const HEADERS = ['Contact ID', 'Name', 'Name details', 'Email addresses', 'Phone numbers', 'Postal addresses',
  'Source CSV rows', 'Household (review)', 'Future field'];
type Snapshot = { schemaVersion: number; dataClass: string; kind: string; spreadsheetId: string; selectedTab: string;
  retrievedAt: string | null; asOf: string | null; tabs: { title: string; values: unknown[][] }[] };
// Synthetic directory only; tags are optional and the old snapshot shape has no friendship_tags column.
function sheet(tags?: unknown[], dataClass = 'synthetic'): Snapshot {
  const rows: unknown[][] = [
    ['contact-a', 'Ada Fixture', '[]', '[{"label":"Home","value":"ada@example.invalid"}]', '[]', '[]', '[2]', '', 'keep-a'],
    ['contact-b', 'Ben Fixture', '[]', '[{"label":"A","value":"b1@example.invalid"},{"label":"B","value":"b2@example.invalid"},{"label":"C","value":"b3@example.invalid"}]',
      '[{"label":"Mobile","value":"+15550000002"}]', '[]', '[3]', '', { keep: 'b' }],
    ['', '', '', '', '', '', '', '', ''],
    ['contact-c', 'Cy <b>Fixture</b>', '[]', '[]', '[]', '[]', '[4]', '', null]
  ];
  const values = tags ? [[...HEADERS, 'friendship_tags'], ...rows.map((row, index) => [...row, tags[index]])] : [HEADERS, ...rows];
  return { schemaVersion: 1, dataClass, kind: 'google-sheets-contacts', spreadsheetId: 'synthetic-tag-sheet',
    selectedTab: "Friends' tab", retrievedAt: now, asOf: null,
    tabs: [{ title: "Friends' tab", values }, { title: 'Untouched fixture', values: [['keep'], ['same']] }] };
}
const project = (value: Snapshot) => projectPreviewSheet(encode(value), value.dataClass as 'synthetic', now);
const changes = (value: Snapshot, rows: { contactId: string; before: string[]; after: string[] }[], extra = {}) => encode({
  schemaVersion: 1, dataClass: value.dataClass, kind: 'friendship-tag-changes', spreadsheetId: value.spreadsheetId,
  selectedTab: value.selectedTab, idColumn: 'Contact ID', sheetInputDigest: hash(encode(value)), changes: rows, ...extra });

function withStatus(value: Snapshot, statuses: unknown[]) {
  const [head, ...rows] = value.tabs[0].values;
  value.tabs[0].values = [[...head, 'christian_status'], ...rows.map((row, index) => [...row, statuses[index] ?? ''])];
  return value;
}

test('catalogue maintenance rules canonicalize active labels and reject invalid defaults and merges', () => {
  const base = { schemaVersion: 1, dataClass: 'synthetic', kind: 'friendship-tag-catalogue',
    tags: ['Parent X', 'Child X', 'Retired X', 'Merged X'],
    relationships: [{ child: 'Child X', parent: 'Parent X' }, { child: 'Retired X', parent: 'Parent X' }] };
  const parse = (rules: object) => parseFriendshipTagCatalogue({ ...base, ...rules }, 'synthetic');
  assert.deepEqual(parse({ christianDefaultTags: ['parent x'],
    retiredTags: [{ tag: 'retired x' }, { tag: 'merged x', mergeInto: 'CHILD X' }] }), {
    tags: base.tags, relationships: [base.relationships[0]], christianDefaultTags: ['Parent X'],
    retiredTags: [{ tag: 'Retired X' }, { tag: 'Merged X', mergeInto: 'Child X' }]
  });
  for (const rules of [
    { christianDefaultTags: ['unknown'] }, { christianDefaultTags: ['parent x', 'Parent X'] },
    { christianDefaultTags: ['Retired X'], retiredTags: [{ tag: 'Retired X' }] },
    { retiredTags: [{ tag: 'Retired X', mergeInto: 'Retired X' }] },
    { retiredTags: [{ tag: 'Retired X' }, { tag: 'Merged X', mergeInto: 'Retired X' }] },
    { retiredTags: [{ tag: 'Retired X', mergeInto: 'unknown' }] }
  ]) assert.throws(() => parse(rules), { code: 'invalid_friendship_tag_catalogue' });
});

test('catalogue status drafts cannot replace explicit Sheet values, even if the checkbox looks unchecked', () => {
  const tags = ['Fixture tag'];
  const row = { contactId: 'contact-a', before: tags, after: tags,
    christianStatus: { before: false, after: true, onlyIfBlank: true, expectedTags: tags } };
  const base = withStatus(sheet(['["Fixture tag"]']), ['']);
  const draft = changes(base, [row], { schemaVersion: 3 });
  assert.equal(planFriendshipTags(draft, encode(base)).christianStatus.updates[0].expected, '');
  for (const choice of [false, true, 'not_christian', 'not_sure']) {
    assert.throws(() => planFriendshipTags(draft, encode(withStatus(sheet(['["Fixture tag"]']), [choice]))), /status changed/i);
  }
  assert.throws(() => planFriendshipTags(draft, encode(withStatus(sheet(['["Other tag"]']), ['']))), /tags changed/i);
});

test('browser reviews tag defaults and maintenance together without replacing explicit status', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-maintenance-browser-synthetic-'), triage = path.join(folder, 'triage.html');
  const snapshot = project(withStatus(sheet(['', '["Child X","Merge X","Note X"]', '',
    '["Merge X","Note X","Target X","Remove X","Child X"]']), ['', false, '', '']));
  fs.writeFileSync(triage, renderTriagePage({ snapshot, observations: null,
    friendshipTagCatalogue: ['Parent X', 'Child X', 'Merge X', 'Remove X', 'Target X', 'Extra X'],
    friendshipTagRelationships: [{ child: 'Child X', parent: 'Parent X' }],
    friendshipTagRules: { christianDefaultTags: ['Parent X'],
      retiredTags: [{ tag: 'Merge X', mergeInto: 'Target X' }, { tag: 'Remove X' }] } }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let seeded=false;
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const key=(prefix,id)=>'heartbeat.friendship'+(prefix==='Faith'?'StatusDraft':'Tag'+prefix)+'.v1:'+
  JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
const rules=(groupKeywords,domains=[])=>({groupKeywords,domains,areaCodes:[]});
if(!seeded){
s.clear();s.setItem(key('Keywords',null),JSON.stringify({schemaVersion:1,tags:{
'Merge X':rules(['Fixture alias'],['example.invalid']),'Remove X':rules(['Removed alias']),'Target X':rules(['Target alias'])}}));
seeded=true;win.location.reload();return;}
const checks={},card=id=>[...$('tag-page').children].find(li=>li.dataset.contactId===id);
const tag=(id,text)=>[...card(id).querySelectorAll('[data-role="tag"]')].find(el=>el.textContent===text);
const faith=id=>card(id).querySelector('[data-role="faith"]');
const row=(prefix,id)=>JSON.parse(s.getItem(key(prefix,id)));
$('tag-queue-all').click();
const a='contact-a',b='contact-b',c='contact-c';
checks.retiredChoices=!tag(a,'Merge X')&&!tag(a,'Remove X');
const keywords=JSON.parse($('tag-keywords-input').value).tags;
checks.keywords=!keywords['Merge X']&&!keywords['Remove X']&&keywords['Target X'].groupKeywords.join()==='Target alias,Fixture alias'&&
  keywords['Target X'].domains.join()==='example.invalid';
tag(a,'Child X').click();
checks.checked=faith(a).checked&&win.heartbeatTriageSyncBridge.pending(10)===null;
$('tag-undo').click();
checks.undone=!faith(a).checked&&!row('Draft',a);
tag(a,'Child X').click();faith(a).click();
checks.uncheck=!faith(a).checked&&row('Draft',a).tags.join()==='Child X';
$('tag-faith-backfill').click();
checks.explicitChoice=!row('Faith',b);
checks.backfill=faith(c).checked&&win.heartbeatTriageSyncBridge.pending(10)===null;
const setItem=win.Storage.prototype.setItem;
$('tag-batch-toggle').click();
card(c).querySelector('[data-role="select"]').click();
[...$('tag-batch-tags').querySelectorAll('button')].find(el=>el.textContent==='Extra X').click();
$('tag-batch-faith').value='false';
$('tag-batch-faith').dispatchEvent(new win.Event('change'));
win.Storage.prototype.setItem=function(name,value){
if(name===key('Draft',c))throw new win.DOMException('Fixture quota failure','QuotaExceededError');
return setItem.call(this,name,value);};
$('tag-batch-apply').click();
win.Storage.prototype.setItem=setItem;
checks.failedBatchPreservesChoices=!row('Draft',c)&&row('Faith',c)?.faith.after===true&&!row('Faith',c)?.declined;
$('tag-batch-toggle').click();
win.Storage.prototype.setItem=function(name,value){
if(name===key('Faith',c))throw new win.DOMException('Fixture quota failure','QuotaExceededError');
return setItem.call(this,name,value);};
faith(c).click();
checks.clearFailure=!!card(c).querySelector('[data-role="retry"]')&&
  $('tag-status').textContent.includes('Could not save the unchecked choice');
card(c).querySelector('[data-role="done"]').click();
checks.clearCannotFinalize=!!card(c).querySelector('[data-role="retry"]')&&win.heartbeatTriageSyncBridge.pending(10)===null;
checks.failedClearPreservesStoredDraft=row('Faith',c)?.faith.after===true&&!row('Faith',c)?.declined;
win.Storage.prototype.setItem=setItem;
card(c).querySelector('[data-role="pick"]').click();
$('tag-new').value='Extra X';$('tag-add').click();
checks.detailCannotBypassClear=!row('Draft',c)&&row('Faith',c)?.faith.after===true&&
  $('tag-status').textContent.includes('Retry saving the unchecked choice');
card(c).querySelector('[data-role="retry"]').click();
checks.clearRetried=!card(c).querySelector('[data-role="retry"]')&&row('Faith',c)?.declined===true&&!row('Faith',c)?.faith;
$('tag-faith-backfill').click();
checks.oneTime=!row('Faith',c)?.faith;
$('tag-draft-retirements').click();
checks.mergeOrder=row('Draft',b).tags.join()==='Child X,Target X,Note X';
checks.retireAndDedupe=row('Draft',c).tags.join()==='Target X,Note X,Child X';
checks.reviewBeforeSync=win.heartbeatTriageSyncBridge.pending(10)===null;
card(c).querySelector('[data-role="done"]').click();
const queued=win.heartbeatTriageSyncBridge.pending(10)?.body.changes;
checks.onlyReviewedQueued=queued?.length===1&&queued[0].contactId===c&&
  queued[0].after.join()==='Target X,Note X,Child X'&&!queued[0].christianStatus;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);
`);
});

test('Sheet planning omits newly classified businesses from both columns until explicitly restored', () => {
  const snapshot = withStatus(sheet(), []);
  snapshot.tabs[0].values = snapshot.tabs[0].values.map((row, index) =>
    [...row, index === 0 ? 'Business' : index === 1 ? true : '']);
  const row = (id: string) => ({
    contactId: id, before: [] as string[], after: ['Fixture tag'], christianStatus: { before: false, after: true }
  });
  const draft = (restore: boolean) => planFriendshipTags(changes(snapshot, [
    { ...row('contact-a'), ...(restore ? { notBusiness: true } : {}) }, row('contact-b')
  ], { schemaVersion: 3 }), encode(snapshot));
  for (const restore of [false, true]) {
    const plan = draft(restore);
    const expected = restore ? ['contact-a', 'contact-b'] : ['contact-b'];
    assert.deepEqual(plan.updates.map(update => update.contactId), expected);
    assert.deepEqual(plan.christianStatus.updates.map(update => update.contactId), expected);
  }
});

test('selected Sheet status is explicit, individual, identity-neutral and visible only in triage', () => {
  const household = (value: Snapshot) => {
    value.tabs.push({ title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['fixture', 'Fixture household']] });
    value.tabs[0].values[1][7] = value.tabs[0].values[2][7] = 'fixture';
    return value;
  };
  const old = project(household(sheet(['["Church"]', '', '', ''])));
  const current = project(withStatus(household(sheet(['["Church"]', '', '', ''])), ['not_sure', 'christian', '', 'not_christian']));
  assert.deepEqual(old.contacts.map(c => c.sheet.christianStatus), [false, false, false]);
  assert.deepEqual(current.contacts.map(c => c.sheet.christianStatus), [false, true, false]);
  assert.equal(current.sheet.identityFingerprint, old.sheet.identityFingerprint);
  assert.deepEqual(current.sheet.households, old.sheet.households);
  assert.ok(current.contacts.every(c => !Object.hasOwn(c.sheet.fields, 'christian_status')));
  const options: Parameters<typeof renderWorkspace>[0] = { snapshot: current, suggestions: [], observations: null };
  assert.match(renderTriagePage(options), /"christianStatus":true/);
  for (const [page, html] of Object.entries(renderWorkspace(options))) {
    const markupAndData = html.replace(/<script>[\s\S]*?<\/script>/g, '');
    assert.equal(/christianStatus|not_christian|Christian status/.test(markupAndData), false, `${page} must omit private status`);
  }
  for (const invalid of ['unknown', ' Christian ', 'true', ['christian']]) {
    assert.throws(() => project(withStatus(sheet(), [invalid])), /christian_status/);
  }
});

test('private status drafts write booleans and read back exact cells; legacy files remain readable', () => {
  const old = sheet();
  const row = (before: unknown, after: unknown, tags: string[] = []) =>
    ({ contactId: 'contact-a', before: [] as string[], after: tags, christianStatus: { before, after } });
  const plan = (snapshot: Snapshot, change: ReturnType<typeof row>, schemaVersion = 3) =>
    planFriendshipTags(changes(snapshot, [change], { schemaVersion }), encode(snapshot));
  const combined = plan(old, row(false, true, ['Church']));
  assert.deepEqual([combined.header.range, combined.christianStatus.header.range], ["'Friends'' tab'!J1", "'Friends'' tab'!K1"]);
  const initial = plan(old, row(false, true));
  const undated: Snapshot = { ...old, retrievedAt: null };
  assert.throws(() => plan(undated, row(false, true)), /retrieval timestamp/);
  assert.equal(planFriendshipTags(changes(undated, [{ contactId: 'contact-a', before: [], after: ['Church'] }]),
    encode(undated)).schemaVersion, 1);
  assert.equal(initial.header, undefined);
  assert.deepEqual(initial.updates, []);
  const update = initial.christianStatus.updates[0];
  assert.equal(initial.schemaVersion, 3);
  assert.deepEqual([update.idRange, update.range, update.expected, update.value], ["'Friends'' tab'!A2", "'Friends'' tab'!J2", '', true]);
  const set = withStatus(sheet(), [true]), legacySet = withStatus(sheet(), ['christian']),
    oldUnmarked = withStatus(sheet(), ['not_christian']), unset = withStatus(sheet(), [false]);
  const read = (p: unknown, snapshot: Snapshot, retrievedAt = '2026-12-02T00:00:00.000Z') =>
    friendshipTagReadback(p, hash(encode(p)), encode({ ...snapshot, retrievedAt }));
  assert.deepEqual(read(initial, old).counts, { applied: 0, pending: 1, conflict: 0 });
  assert.equal(read(initial, set).status, 'applied');
  assert.equal(read(initial, withStatus(sheet(), ['TRUE'])).christianStatus[0].state, 'conflict',
    'a formatted value is not native write readback');
  assert.equal(read(initial, oldUnmarked).christianStatus[0].state, 'conflict', 'a changed expected cell needs a new plan');
  assert.equal(read(initial, legacySet).christianStatus[0].state, 'conflict', 'legacy equivalent is not exact readback');
  const cleared = plan(legacySet, row('christian', 'not_christian'), 2);
  assert.deepEqual(cleared.christianStatus.updates[0], { ...update, expected: 'christian', before: true, after: false, value: false });
  assert.equal(read(cleared, old).status, 'incomplete', 'missing column is not evidence of clearing');
  assert.equal(read(cleared, unset, '2026-11-30T00:00:00.000Z').christianStatus[0].state, 'pending');
  assert.deepEqual(read(cleared, unset).christianStatus, [{ contactId: 'contact-a', state: 'applied', before: true, after: false }]);
  const v2 = { ...cleared, schemaVersion: 2, christianStatus: { ...cleared.christianStatus,
    updates: [{ ...update, expected: 'christian', value: 'not_christian', before: 'christian', after: 'not_christian' }] } };
  assert.equal(read(v2, oldUnmarked).status, 'applied');
  assert.throws(() => plan(oldUnmarked, row(null, 'not_sure'), 2), /Nothing to plan/);
  assert.equal(plan(oldUnmarked, row(null, 'not_sure', ['Church']), 2).christianStatus, undefined);
  assert.throws(() => plan(oldUnmarked, row(true, false)), /status changed/i);
  assert.throws(() => plan(old, row(false, 'unknown')), /before\/after values/);
  assert.throws(() => planFriendshipTags(changes(old, [row(false, true)]), encode(old)), /unsupported fields/);
});

test('formatted Sheet status allows unrelated tag updates but not status writes', () => {
  const snapshot = withStatus(sheet(), ['TRUE', 'FALSE']);
  const tagChange: Parameters<typeof changes>[1][number] = { contactId: 'contact-c', before: [], after: ['Fixture tag'] };
  const plan = planFriendshipTags(changes(snapshot, [tagChange]), encode(snapshot));
  assert.deepEqual(plan.updates.map(({ contactId, value }) => [contactId, value]),
    [['contact-c', '["Fixture tag"]']]);
  assert.equal(plan.christianStatus, undefined);
  const statusChange = { ...tagChange, contactId: 'contact-a', christianStatus: { before: true, after: false } };
  assert.throws(() => planFriendshipTags(changes(snapshot, [statusChange], { schemaVersion: 3 }), encode(snapshot)),
    { code: 'friendship_tags_conflict', message: /Refresh typed Sheet values/ });
});

test('friendship_tags is optional, strict JSON-array text and never part of Sheet identity evidence', () => {
  const old = project(sheet());
  assert.equal(old.sheet.friendshipTagsColumn, false);
  assert.ok(old.contacts.every(contact => contact.sheet.friendshipTags.length === 0));
  const tagged = project(sheet(['["College","Church"]', ['Work'], '', '']));
  assert.equal(tagged.sheet.friendshipTagsColumn, true);
  assert.deepEqual(tagged.contacts.map(contact => contact.sheet.friendshipTags), [['College', 'Church'], ['Work'], []]);
  assert.deepEqual(tagged.contacts[0].sheet.fields.friendship_tags, ['College', 'Church']);
  assert.equal(tagged.sheet.identityFingerprint, old.sheet.identityFingerprint, 'tagging never stales reviewed identity links');
  assert.deepEqual(tagged.contacts.map(contact => contact.personId), old.contacts.map(contact => contact.personId));
  for (const invalid of ['College', '{}', '["College","college"]', '[" padded"]', '[""]', '[1]',
    `["${'x'.repeat(MAX_FRIENDSHIP_TAG_LENGTH + 1)}"]`, '["line\\nbreak"]',
    JSON.stringify(Array.from({ length: MAX_FRIENDSHIP_TAGS + 1 }, (_, i) => `t${i}`))]) {
    assert.throws(() => project(sheet([invalid, '', '', ''])), /friendship/i, invalid);
  }
  assert.deepEqual(parseFriendshipTags(null), []);
});

test('managed people table accepts the optional column and keeps existing Sheets without it unchanged', () => {
  const workbook = (tags?: string[]): SheetWorkbook => ({ schemaVersion: 1, dataClass: 'synthetic', spreadsheetId: 'synthetic-managed',
    tabs: [{ title: PEOPLE_TAB, values: [['person_id', 'household_id', 'display_name', 'emails', 'phones', 'is_self',
      ...(tags ? ['friendship_tags'] : [])], ['person-a', '', 'Ada', '[]', '[]', false, ...(tags ? [tags[0]] : [])],
    ['person-b', '', 'Ben', '[]', '[]', false, ...(tags ? [tags[1]] : [])]] },
    { title: HOUSEHOLDS_TAB, values: [['household_id', 'label']] }] });
  const old = projectSheet(workbook(), 'a'.repeat(64));
  assert.equal(Object.hasOwn(old.directory.profiles['person-a'], 'friendshipTags'), false);
  const tagged = projectSheet(workbook(['["Neighbors"]', '']), 'a'.repeat(64));
  assert.deepEqual(tagged.directory.profiles['person-a'].friendshipTags, ['Neighbors']);
  assert.deepEqual(tagged.directory.profiles['person-b'].friendshipTags, []);
  assert.throws(() => projectSheet(workbook(['Neighbors', '']), 'a'.repeat(64)), /friendship_tags/);
  const plan = planFriendshipTags(encode({ schemaVersion: 1, dataClass: 'synthetic', kind: 'friendship-tag-changes',
    spreadsheetId: 'synthetic-managed', selectedTab: PEOPLE_TAB, idColumn: 'person_id', sheetInputDigest: 'b'.repeat(64),
    changes: [{ contactId: 'person-b', before: [], after: ['Work'] }] }), encode(workbook(['["Neighbors"]', ''])));
  assert.deepEqual(plan.updates.map(update => [update.range, update.value]), [[`'${PEOPLE_TAB}'!G3`, '["Work"]']]);
});

test('tag plans locate cells by stable ID, plan a missing column and report three readback states', () => {
  const original = sheet();
  const bytes = encode(original);
  const plan = planFriendshipTags(changes(original, [{ contactId: 'contact-c', before: [], after: ['College', 'Book club'] },
    { contactId: 'contact-a', before: [], after: ['Work'] }]), bytes);
  assert.deepEqual(plan.header, { range: "'Friends'' tab'!J1", expected: '', value: 'friendship_tags' });
  assert.deepEqual(plan.headerRow, { range: "'Friends'' tab'!1:1", compare: 'entire-row-ignoring-trailing-blanks', expected: HEADERS });
  assert.equal(plan.sheetRetrievedAt, now);
  assert.deepEqual(plan.updates.map(update => [update.contactId, update.row, update.range, update.value]),
    [['contact-a', 2, "'Friends'' tab'!J2", '["Work"]'], ['contact-c', 5, "'Friends'' tab'!J5", '["College","Book club"]']]);
  assert.equal(plan.updates[1].name, 'Cy <b>Fixture</b>');
  assert.deepEqual(plan.updates.map(update => update.idRange), ["'Friends'' tab'!A2", "'Friends'' tab'!A5"]);
  const applied = sheet(['["Work"]', '', '', '["College","Book club"]']);
  const report = friendshipTagReadback(plan, 'c'.repeat(64), encode(applied));
  assert.equal(report.status, 'applied');
  assert.deepEqual(report.counts, { applied: 2, pending: 0, conflict: 0 }, 'readback does not depend on timestamps');
  assert.deepEqual(friendshipTagReadback(plan, 'c'.repeat(64), bytes).counts, { applied: 0, pending: 2, conflict: 0 });
  const swapped = structuredClone(applied);
  swapped.tabs[0].values[1][1] = 'Renamed';
  swapped.tabs[0].values = swapped.tabs[0].values.map(row => [row[1], row[0], ...row.slice(2)]);
  assert.equal(friendshipTagReadback(plan, 'c'.repeat(64), encode(swapped)).status, 'applied');
  for (const missing of [false, true]) {
    const drifted = sheet(['["Work"]', '', '', '["Other"]']);
    if (missing) drifted.tabs[0].values.pop();
    const partial = friendshipTagReadback(plan, 'c'.repeat(64), encode(drifted));
    assert.equal(partial.status, 'incomplete');
    assert.deepEqual(partial.counts, { applied: 1, pending: 0, conflict: 1 });
    assert.deepEqual(partial.updates.map(update => update.state), ['applied', 'conflict']);
  }
  const removal = planFriendshipTags(changes(applied, [{ contactId: 'contact-a', before: ['Work'], after: [] }]), encode(applied));
  assert.deepEqual(removal.header, { range: "'Friends'' tab'!J1", expected: 'friendship_tags', value: 'friendship_tags' });
  assert.deepEqual(removal.updates.map(update => [update.range, update.expected, update.value]), [["'Friends'' tab'!J2", '["Work"]', '[]']]);
  assert.equal(friendshipTagReadback(removal, 'c'.repeat(64), bytes).counts.conflict, 1, 'a missing column is not an applied removal');
  assert.equal(friendshipTagReadback(removal, 'c'.repeat(64), encode(sheet(['[]', '', '', '']))).counts.applied, 1);
  assert.throws(() => friendshipTagReadback({ ...plan, sheetInputDigest: 'bad' }, 'c'.repeat(64), bytes), /Invalid friendship tag plan/);
  assert.throws(() => friendshipTagReadback({ ...plan, selectedTab: 'Other tab' }, 'c'.repeat(64), bytes), /different Sheet/);
  const edited = { ...plan, updates: [{ ...plan.updates[0], value: '["Other"]' }, plan.updates[1]] };
  assert.throws(() => friendshipTagReadback(edited, 'c'.repeat(64), encode(applied)), /write value does not match/);
});

test('tag plans ignore completed reviews and leave a completion-only handoff unwritten', () => {
  const value = sheet(), bytes = encode(value), completion = { completedContactIds: ['contact-a', 'contact-b'] };
  const plan = planFriendshipTags(changes(value, [{ contactId: 'contact-b', before: [], after: ['Work'] }], completion), bytes);
  assert.deepEqual(plan.updates.map(update => update.contactId), ['contact-b']);
  assert.throws(() => planFriendshipTags(changes(value, [], completion), bytes), /no Sheet changes to apply/);
});

test('tag changes reject stale targets, conflicts, duplicate or unknown IDs and invalid columns', () => {
  const value = sheet(['["College"]', '', '', '']), bytes = encode(value);
  const rejects = (input: Buffer, code: string) => assert.throws(() => planFriendshipTags(input, bytes),
    (error: { code?: string }) => error.code === code, code);
  rejects(changes(value, [{ contactId: 'contact-a', before: [], after: ['Work'] }]), 'friendship_tags_conflict');
  rejects(changes(value, [{ contactId: 'contact-b', before: [], after: ['Work'] }, { contactId: 'contact-b', before: [], after: ['Gym'] }]),
    'friendship_tags_duplicate');
  rejects(changes(value, [{ contactId: 'contact-missing', before: [], after: ['Work'] }]), 'friendship_tags_unknown');
  rejects(changes(value, [{ contactId: 'contact-b', before: [], after: ['Work'] }], { spreadsheetId: 'another-sheet' }), 'friendship_tags_stale');
  rejects(changes(value, [{ contactId: 'contact-b', before: [], after: ['Work'] }], { selectedTab: 'Other tab' }), 'friendship_tags_stale');
  rejects(changes(value, [{ contactId: 'contact-b', before: [], after: ['Work'] }], { dataClass: 'private' }), 'friendship_tags_stale');
  assert.throws(() => planFriendshipTags(changes(value, [{ contactId: 'contact-b', before: [], after: [] }]), bytes));
  assert.throws(() => planFriendshipTags(changes(value, [{ contactId: 'contact-b', before: [], after: ['A', 'a'] }]), bytes));
  // A fresher Sheet read is accepted when the drafted value still matches; unrelated edits elsewhere do not block.
  const fresher = structuredClone(value);
  fresher.tabs[0].values[1][8] = 'edited elsewhere';
  const plan = planFriendshipTags(changes(value, [{ contactId: 'contact-b', before: [], after: ['Work'] }]), encode(fresher));
  assert.notEqual(plan.sheetInputDigest, plan.draftedSheetInputDigest);
  // Planning uses the current position of the tag column.
  const shifted = structuredClone(value);
  shifted.tabs[0].values = shifted.tabs[0].values.map(row => [...row.slice(0, 8), row[9], row[8]]);
  const shiftedPlan = planFriendshipTags(changes(value, [{ contactId: 'contact-b', before: [], after: ['Work'] }]), encode(shifted));
  assert.equal(shiftedPlan.header.range, "'Friends'' tab'!I1");
  const full = sheet();
  full.tabs[0].values = full.tabs[0].values.map((row, index) => [...row, ...Array.from({ length: 500 - HEADERS.length },
    (_, column) => index === 0 ? `Extra ${column}` : '')]);
  assert.throws(() => planFriendshipTags(changes(full, [{ contactId: 'contact-b', before: [], after: ['Work'] }]), encode(full)),
    (error: { code?: string }) => error.code === 'friendship_tags_conflict');
  const extra = sheet();
  extra.tabs[0].values[1].push('stray');
  assert.throws(() => planFriendshipTags(changes(extra, [{ contactId: 'contact-b', before: [], after: ['Work'] }]), encode(extra)));
});

test('contacts:friendship-tags CLI only plans and reports readback without overwriting', async t => {
  const folder = tempFolder(t, 'friendship-tags-synthetic-');
  const file = (name: string) => path.join(folder, name);
  const value = sheet();
  fs.writeFileSync(file('sheet.json'), encode(value));
  fs.writeFileSync(file('changes.json'), changes(value, [{ contactId: 'contact-b', before: [], after: ['Neighbors'] }]));
  const run = (args: string[]) => cli(path.join(__dirname, 'friendship-tags.ts'), args);
  let result = await run(['--changes', file('changes.json'), '--sheet', file('sheet.json'), '--output', file('plan.json')]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Planned 1 tag-only cell update\(s\) plus the friendship_tags header\. Nothing was written to the Sheet/);
  assert.ok(!result.stdout.includes('Ben'));
  result = await run(['--readback', file('plan.json'), '--sheet', file('sheet.json'), '--output', file('readback-before.json')]);
  assert.equal(result.status, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(file('readback-before.json'), 'utf8')).counts, { applied: 0, pending: 1, conflict: 0 });
  fs.writeFileSync(file('reread.json'), encode(sheet(['', '["Neighbors"]', '', ''])));
  result = await run(['--readback', file('plan.json'), '--sheet', file('reread.json'), '--output', file('readback.json')]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(fs.readFileSync(file('readback.json'), 'utf8'));
  assert.equal(report.status, 'applied');
  assert.equal(report.planDigest, hash(fs.readFileSync(file('plan.json'))));
  result = await run(['--readback', file('plan.json'), '--sheet', file('reread.json'), '--output', file('readback.json')]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /existing_output/);
  result = await run(['--apply', file('plan.json'), '--sheet', file('sheet.json'), '--output', file('applied.json')]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unknown flag/i);
  assert.equal(fs.existsSync(file('applied.json')), false);
  assert.deepEqual(fs.readFileSync(file('sheet.json')), encode(value));
});

const scriptHashes = (page: string) => [...page.matchAll(/<script(?: id="graphiti-renderer")?>([\s\S]*?)<\/script>/g)]
  .map(match => `'sha256-${crypto.createHash('sha256').update(match[1]).digest('base64')}'`);
const csp = (page: string) => page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];

test('a tag shared by three distinct peers reaches the accept threshold, but repeated peers and businesses do not count again', () => {
  const people = ['target', 'one', 'two', 'three', 'business'].map(id => ({ id, tags: id === 'target' ? [] : ['Fixture tag'] }));
  const choices = new Map([['fixture tag', 'Fixture tag']]), businesses = new Set(['business']);
  const confidence = (members: string[][]) =>
    rankTagSuggestions({ people, groups: members.map<TagSuggestionGroup>(ids => ({ name: null, members: ids })), choices,
      rules: new Map(), businesses, tagKey: friendshipTagKey }).get('target')?.[0]?.confidence;
  assert.equal(confidence([['target', 'one', 'two'], ['target', 'three']]) >= ACCEPT_TAG_CONFIDENCE, true);
  assert.equal(confidence([['target', 'one', 'two', 'three']]), ACCEPT_TAG_CONFIDENCE);
  assert.ok(confidence([['target', 'one', 'two', 'two', 'business'], ['target', 'one']]) < ACCEPT_TAG_CONFIDENCE);
  const combined = rankTagSuggestions({ people: people.map(p => p.id === 'target' || p.id === 'one' ?
    { ...p, tags: ['Fixture tag'], household: 'fixture' } : p),
  groups: [{ name: null, members: ['target', 'one', 'two', 'business'] }],
  choices, rules: new Map(), businesses, tagKey: friendshipTagKey }).get('target')?.[0];
  assert.equal(combined?.relatedCount, 2, 'chip order includes saved tags, but counts neither the contact nor a housemate twice');
});

test('Quick tag suggests Christian from MCCC or a tagged Christian housemate without replacing explicit choices', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-faith-synthetic-');
  const value = withStatus(sheet(['', '', '', '']), ['', '', '', false]);
  const rows = value.tabs[0].values;
  rows[2][7] = rows[4][7] = 'fixture-household';
  rows.push(['housemate', 'Fixture Housemate', '[]', '[]', '[]', '[]', '[]', 'fixture-household', '', '["NJ"]', 'TRUE']);
  value.tabs.push({ title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['fixture-household', 'Fixture house']] });
  const snapshot = project(value);
  const graph = connectionModel({ observations: null, contacts: snapshot.contacts });
  for (const [id, label, tag] of [['contact-a', 'Ada Fixture', 'MCCC'], ['contact-b', 'Ben Fixture', 'Work']]) {
    const contact = snapshot.contacts.find(person => person.id === id);
    graph.nodes.push({ id, label, sheetContactKey: contact.sourceKey, initials: 'F', kind: 'group',
      ring: 'unknown', ringLabel: '', lastActivity: null, lastNote: '', platforms: ['whatsapp'],
      platformLabels: ['WhatsApp'], chats: [], photo: null, identityNote: 'Synthetic exact link' });
    graph.chats.push({ id: tag, label: tag, members: [id], platform: 'whatsapp', kind: 'group', latest: now, asOf: '2026-12-01' });
  }
  graph.namedGroupChats = new Set(['MCCC', 'Work']);
  const render = (snapshot: ReturnType<typeof project>) => renderTriagePage({ snapshot, observations: null, graph,
    friendshipTagCatalogue: ['MCCC', 'NJ', 'Work', 'Later'], friendshipTagRules: { christianDefaultTags: ['MCCC'] } });
  fs.writeFileSync(path.join(folder, 'triage.html'), render(snapshot));
  rows[rows.length - 1][10] = '';
  fs.writeFileSync(path.join(folder, 'triage-unconfirmed.html'), render(project(value)));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe'),checks={};
frame.style.width='390px';
let phase=0;
frame.onload=async()=>{
 const win=frame.contentWindow,$=id=>frame.contentDocument.getElementById(id);
 const faith=$('quick-faith'),summary=()=>$('quick-tag-line').textContent;
 const bridge=win.heartbeatTriageSyncBridge,a='contact-a',b='contact-b';
 Object.defineProperty(win.navigator,'locks',{value:{request:async(_,update)=>update()}});
 const accept=()=>$('quick-accept').click(),change=id=>bridge.pending(10)?.body.changes.find(row=>row.contactId===id);
 const tab=id=>new Promise(resolve=>{win.addEventListener('hashchange',resolve,{once:true});$(id).click();});
 const control=(selector,id=b)=>frame.contentDocument.querySelector('[data-contact-id="'+id+'"] '+selector);
 const reopen=(id=b)=>{
   $('tag-queue-done').click();control('[data-role="reopen"]',id).click();$('tag-queue-all').click();
 };
 const settle=(wroteDefault=true)=>{
   const batch=bridge.pending(10);
   if(!batch)return;
   bridge.begin(batch.keys);
   return bridge.settle(batch.body.changes.map(({contactId,christianStatus})=>({contactId,state:'saved',
     ...(wroteDefault&&christianStatus?.onlyIfBlank?{christianDefaultWritten:true}:{})})),batch.keys);
 };
 const both=(id,tag)=>{
   const row=change(id),status=row?.christianStatus;
   return row?.after.slice().sort().join()===tag&&status?.before===false&&status.after===true&&
     status.onlyIfBlank===true&&status.expectedTags.length===0;
 };
 if(phase===1){
   await tab('tag-all-tab');
   reopen();
   control('[data-tag-key="later"]').click();
   control('[data-role="done"]').click();
   checks.reopenedDraftKeepsHouseholdFaith=both(b,'Later,NJ,Work')&&!Object.hasOwn(change(b).christianStatus,'householdTags');
   reopen();
   control('[data-tag-key="nj"]').click();
   control('[data-role="done"]').click();
   checks.removingHouseholdTagDropsQueuedFaith=change(b)?.after.slice().sort().join()==='Later,Work'&&!change(b).christianStatus;
   const batch=bridge.pending(10),keys={[b]:batch.keys[b]};
   checks.conflictStarted=bridge.begin(keys);
   bridge.settle([{contactId:b,state:'conflict',message:'Tags changed.',
     current:{tags:['Later'],christianStatus:false,christianStatusNative:false,christianStatusBlank:true}}],keys);
   $('tag-queue-done').click();control('[data-role="sync-discard"]').click();
   await new Promise(resolve=>setTimeout(resolve,0));
   reopen();
   checks.tookSheetTags=!change(b);
   phase=2;await tab('tag-quick-link');win.location.reload();return;
 }
 // The recent round keeps the fixture in name order rather than preferring household evidence.
 if(win.location.hash!=='#quick-tag')await tab('tag-quick-link');
 $('quick-round').value='recent';$('quick-round').dispatchEvent(new win.Event('change'));
 if(phase===2){
   checks.adoptedBlankSuggestsAfterReload=$('quick-name').textContent==='Ben Fixture'&&faith.classList.contains('suggested')&&
     summary()==='Tags: Later · 3 suggested';
   win.localStorage.clear();win.sessionStorage.clear();
   const cache='heartbeat.friendshipTagSaved.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'housemate']);
   win.localStorage.setItem(cache,JSON.stringify({savedAt:new Date().toISOString(),unconfirmedChristianStatus:true}));
   phase=3;frame.src='triage-unconfirmed.html#quick-tag';return;
 }
 if(phase===3){
   $('quick-skip').click();
   checks.unconfirmedHouseholdStatusDoesNotSuggest=$('quick-name').textContent==='Ben Fixture'&&
     $('quick-chips').querySelector('[data-quick-tag="nj"]').classList.contains('suggested')&&
     !faith.classList.contains('suggested')&&summary()==='No tags chosen · 2 suggested';
   $('quick-undo').click();
   accept();await settle(false);$('quick-undo').click();
   const tagsOnly=change('contact-a');
   checks.undoPreservesOwnerSheetTrue=tagsOnly?.before.join()==='MCCC'&&tagsOnly.after.length===0&&
     !tagsOnly.christianStatus&&faith.getAttribute('aria-pressed')==='true';
   win.localStorage.clear();win.sessionStorage.clear();
   phase=4;frame.src='triage.html#quick-tag';return;
 }
 if(phase===4){
   await tab('tag-all-tab');
   $('tag-queue-all').click();
   control('[data-tag-key="mccc"]',a).click();control('[data-role="done"]',a).click();
   await settle();
   reopen(a);
   control('[data-tag-key="later"]',a).click();control('[data-role="done"]',a).click();
   await settle();
   $('tag-undo').click();$('tag-undo').click();$('tag-undo').click();
   const inverse=change(a);
   checks.laterTagSaveKeepsFirstWriteEvidence=inverse?.before.slice().sort().join()==='Later,MCCC'&&
     inverse.after.length===0&&inverse.christianStatus?.restoreBlank===true;
   control('[data-role="faith"]',a).click();control('[data-role="done"]',a).click();
   checks.recheckingCancelsPendingClear=change(a)?.after.length===0&&!change(a).christianStatus;
   await settle();
   $('tag-undo').click();$('tag-undo').click();
   const restored=change(a)?.christianStatus;
   checks.rebaseKeepsBlankRestore=restored?.before===true&&restored.after===false&&
     restored.restoreBlank===true&&restored.expectedTags.length===0;
   win.localStorage.clear();win.sessionStorage.clear();
   phase=5;await tab('tag-quick-link');win.location.reload();return;
 }
 if(phase===5){
   $('quick-skip').click();accept();
   await tab('tag-all-tab');
   reopen();
   control('[data-tag-key="nj"]').click();control('[data-role="done"]').click();
   await settle();
   $('tag-undo').click();$('tag-undo').click();
   const restored=change(b);
   checks.rebaseKeepsBlankOnlyGuard=restored?.before.join()==='Work'&&restored.after.slice().sort().join()==='NJ,Work'&&
     restored.christianStatus?.before===false&&restored.christianStatus.after===true&&
     restored.christianStatus.onlyIfBlank===true&&restored.christianStatus.expectedTags.join()==='Work';
   finishBrowserCheck(checks);return;
 }
 const mccc=$('quick-chips').querySelector('[data-quick-tag="mccc"]');
 const style=el=>win.getComputedStyle(el);
 checks.mcccSuggestsChristian=$('quick-name').textContent==='Ada Fixture'&&mccc.classList.contains('suggested')&&
   faith.classList.contains('suggested')&&faith.getAttribute('aria-pressed')==='false'&&
   faith.getAttribute('aria-description')?.includes('Suggested:')&&summary()==='No tags chosen · 2 suggested'&&
   style(faith).borderColor===style(mccc).borderColor&&style(faith).color===style(mccc).color&&
   style(faith.querySelector('.quick-sparkle')).display!=='none'&&!change('contact-a');
 const bounds=()=>['quick-faith','quick-done'].map(id=>{const r=$(id).getBoundingClientRect();return [r.x,r.y,r.width,r.height];}).join();
 const before=bounds(),scroll=win.scrollY;
 accept();
 checks.defaultIsQueuedWithTag=both('contact-a','MCCC')&&$('quick-name').textContent==='Ben Fixture';
 checks.householdSuggestsWithoutADefault=$('quick-chips').querySelector('[data-quick-tag="nj"]').classList.contains('suggested')&&
   faith.classList.contains('suggested')&&faith.title.includes('household')&&summary()==='No tags chosen · 3 suggested';
 checks.acceptDoesNotShiftControls=bounds()===before&&win.scrollY===scroll;
 $('quick-undo').click();
 checks.undoRestoresBothSuggestions=!change('contact-a')&&faith.classList.contains('suggested');
 accept();await settle();$('quick-undo').click();
 const inverse=change('contact-a'),status=inverse?.christianStatus;
 checks.undoWritesBlankWithTags=inverse?.before.join()==='MCCC'&&inverse.after.length===0&&
   status?.before===true&&status.after===false&&status.restoreBlank===true&&status.expectedTags.join()==='MCCC';
 await settle();
 checks.readBackBlankSuggestsAgain=!change('contact-a')&&faith.classList.contains('suggested')&&
   faith.getAttribute('aria-pressed')==='false';
 faith.click();faith.click();
 checks.ownerDeclineClearsSuggestion=!faith.classList.contains('suggested')&&!faith.hasAttribute('aria-description')&&
   summary()==='No tags chosen · 1 suggested';
 accept();
 checks.ownerDeclineSurvivesAccept=change('contact-a')?.after.join()==='MCCC'&&!change('contact-a').christianStatus;
 const dismissed='heartbeat.friendshipTagDismissed.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-b']);
 win.localStorage.setItem(dismissed,'["nj"]');
 accept();
 checks.disappearingEvidenceRequiresReview=$('quick-name').textContent==='Ben Fixture'&&!change('contact-b')&&
   !faith.classList.contains('suggested')&&summary()==='No tags chosen · 1 suggested';
 win.localStorage.removeItem(dismissed);
 win.dispatchEvent(new win.StorageEvent('storage',{key:dismissed}));
 accept();
 checks.householdFaithIsQueuedWithTag=both('contact-b','NJ,Work');
 checks.explicitSheetFalseIsNotSuggested=$('quick-name').textContent==='Cy <b>Fixture</b>'&&!faith.classList.contains('suggested')&&
   summary()==='No tags chosen · 1 suggested';
 accept();
 checks.explicitSheetFalseSurvivesAccept=change('contact-c')?.after.join()==='NJ'&&!change('contact-c').christianStatus;
 phase=1;win.location.reload();
};
frame.src='triage.html';document.body.append(frame);`);
});

test('Quick tag separates suggestions from chosen chips and accepts all suggestions as one undoable completion', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'tag-suggestions-synthetic-');
  const value = sheet(['', '', '', '']);
  const tags = ['Fixture Club', 'Workshop', 'Campus', 'Region', 'Peer Tag', 'Household Tag', 'Manual', 'Fixture Parent',
    'Fixture Area', 'Another Club'];
  value.tabs[0].values[1][3] = '[{"label":"Work","value":"ada@FIXTURE.INVALID"}]';
  value.tabs[0].values[1][4] = '[{"label":"Mobile","value":"(999) 555-0101"}]';
  value.tabs[0].values[1][7] = 'household-fixture';
  value.tabs[0].values[4][3] = '[{"label":"Work","value":"cy@sub.fixture.invalid"}]';
  value.tabs[0].values[4][4] = '[{"label":"Mobile","value":"+44 999 555 0101"}]';
  value.tabs.push({ title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['household-fixture', 'Fixture house']] });
  const row = (id: string, name: string, saved: string[] = [], household = '') =>
    [id, name, '[]', '[]', '[]', '[]', '[]', household, '', JSON.stringify(saved)];
  value.tabs[0].values.push(row('peer-a', 'Peer A', ['Peer Tag']), row('peer-b', 'Peer B', ['Peer Tag']),
    row('peer-c', 'Peer C', ['Peer Tag']), row('housemate', 'Fixture Housemate', ['Household Tag'], 'household-fixture'),
    row('business', 'Fixture Business'), row('no-identity', ''), row('recent', 'Fixture Recent'));
  const snapshot = project(withStatus(value, []));
  snapshot.contacts.find(p => p.id === 'business').business = 'label';
  const graph = connectionModel({ observations: null, contacts: snapshot.contacts });
  for (const contact of snapshot.contacts) graph.nodes.push({
    id: contact.id, label: contact.displayName ?? contact.id, sheetContactKey: contact.sourceKey, initials: 'F', kind: 'group',
    ring: 'unknown', ringLabel: '', lastActivity: null, lastNote: '', platforms: ['whatsapp'], platformLabels: ['WhatsApp'],
    chats: [], photo: null, identityNote: 'Synthetic exact link'
  });
  graph.chats.push(...([
    ['club', 'Fixture Club', ['contact-a', 'contact-b', 'contact-c', 'business', 'no-identity']],
    ['other', 'Synthetic Lab', ['contact-a']],
    ['peers', 'Untitled', ['contact-a', 'peer-a', 'peer-b', 'peer-b']],
    ['more-peers', 'Untitled', ['contact-a', 'peer-a', 'peer-c']],
    ['weak-peers', 'Untitled', ['contact-b', 'peer-a', 'peer-b', 'peer-b']],
    ['same-peers-again', 'Untitled', ['contact-b', 'peer-a', 'peer-b']],
    ['near-match', 'Unrelated Campuswide', ['contact-c']],
  ] as const).map(([id, label, members]) => ({ id, label, members: [...members], platform: 'whatsapp' as const,
    kind: 'group' as const, latest: now, asOf: '2026-12-01' })));
  graph.namedGroupChats = new Set(['club', 'other', 'near-match']);
  const activity = new Map([
    ['contact-a', '2026-11-20'], ['contact-b', '2026-11-25'], ['contact-c', '2026-11-24'], ['recent', '2026-11-30']
  ].map(([id, day]) => [id, { source: 'Messages', group: false, days: 1, day, asOf: '2026-12-01' }]));
  fs.writeFileSync(path.join(folder, 'triage.html'), renderTriagePage({ snapshot, observations: null, graph,
    triageActivityByContact: activity, friendshipTagCatalogue: tags,
    friendshipTagRules: { christianDefaultTags: ['Workshop'], retiredTags: [] },
    friendshipTagRelationships: [{ child: 'Fixture Club', parent: 'Fixture Parent' },
      { child: 'Fixture Parent', parent: 'Fixture Area' }, { child: 'Another Club', parent: 'Fixture Parent' }] }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe'),checks={};
frame.style.width='390px';
let phase=0;
frame.onload=async()=>{
 const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
 const key=(target,key)=>target.dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
 const go=action=>new Promise(resolve=>{win.addEventListener('hashchange',resolve,{once:true});action();});
 const card=id=>$('tag-page').querySelector('[data-contact-id="'+id+'"]');
 const done=id=>win.heartbeatFriendshipTagChanges().completedContactIds?.includes(id);
 const change=id=>win.heartbeatFriendshipTagChanges().changes.find(change=>change.contactId===id);
 const sheetChange=id=>win.heartbeatTriageSyncBridge.pending(10)?.body.changes.find(change=>change.contactId===id);
 const exported=id=>change(id)?.after;
 const storageKey=(kind,id)=>'heartbeat.friendship'+(kind==='Faith'?'StatusDraft':'Tag'+kind)+'.v1:'+
   JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
 const draft=id=>JSON.parse(win.localStorage.getItem(storageKey('Draft',id)))?.tags;
 const exact=(tags,expected)=>tags?.slice().sort().join()===expected.slice().sort().join();
 const strong=['Fixture Club','Workshop','Campus','Household Tag'];
 const all=[...strong,'Region','Peer Tag'];
 const name=()=>$('quick-name').textContent,quick=(k)=>key($('quick-name'),k),a='contact-a';
 const chip=tag=>$('quick-chips').querySelector('[data-quick-tag="'+tag+'"]');
 const suggestions=()=>$('quick-chips').querySelectorAll('.suggested');
 const included=b=>b?.classList.contains('suggested')&&b.querySelector('.tag-included')?.textContent==='Included'&&
   b.getAttribute('aria-description').includes('Included via Fixture Club')&&b.getAttribute('aria-pressed')==='false';
 const suggested=()=>[...suggestions()].map(chip=>chip.title).join(' ');
 const summary=()=>$('quick-tag-line').textContent;
 const skipped=id=>win.localStorage.getItem(storageKey('Skip',id))==='1';
 const skipIn=other=>{
   const od=other.contentDocument,ow=other.contentWindow;
   od.getElementById('tag-queue-all').click();
   od.querySelector('[data-contact-id="contact-a"] .tag-pick')
     .dispatchEvent(new ow.KeyboardEvent('keydown',{key:'s',bubbles:true,cancelable:true}));
 };
 if(phase===2){
   const store=win.Storage.prototype.setItem,remove=win.Storage.prototype.removeItem;
   win.Storage.prototype.setItem=function(key,value){
     if(key===storageKey('Faith',a))throw new win.DOMException('Fixture quota','QuotaExceededError');
     return store.call(this,key,value);
   };
   win.Storage.prototype.removeItem=function(key){
     if(key===storageKey('Draft',a))throw new win.DOMException('Fixture rollback failed','QuotaExceededError');
     return remove.call(this,key);
   };
   try{
     $('quick-accept').click();
     checks.partialDraftStaysOnCard=name()==='Ada Fixture'&&!done(a)&&exact(draft(a),all)&&
       !$('quick-retry').hidden&&$('quick-message').textContent.includes('Some choices were not saved. Retry before leaving this page.');
     $('quick-retry').click();
     await Promise.resolve();
     checks.partialRetryStillStaysOnCard=name()==='Ada Fixture'&&!done(a)&&!$('quick-retry').hidden&&
       win.localStorage.getItem(storageKey('Faith',a))===null;
   }finally{
     win.Storage.prototype.setItem=store;win.Storage.prototype.removeItem=remove;
   }
   const other=document.createElement('iframe');
   await new Promise(resolve=>{other.onload=resolve;other.src='triage.html';document.body.append(other);});
   skipIn(other);
   $('quick-retry').click();
   await Promise.resolve();
   let opened;
   win.heartbeatOpenWorkspacePerson=id=>{opened=id;return true;};
   $('quick-open').click();
   checks.partialRetryRespectsExternalSkip=skipped(a)&&!done(a)&&exact(draft(a),all)&&
     win.localStorage.getItem(storageKey('Faith',a))===null&&$('quick-retry').hidden&&
     !$('quick-open').hidden&&opened===a&&$('quick-message').textContent.includes('Skipped on another page.');
   other.remove();
   await go(()=>$('tag-all-tab').click());
   $('tag-queue-skipped').click();
   card(a).querySelector('[data-role="retry"]').click();
   checks.allTagsRecoversDraft=skipped(a)&&!done(a)&&exact(draft(a),all)&&
     JSON.parse(win.localStorage.getItem(storageKey('Faith',a)))?.faith?.onlyIfBlank===true&&
     $('tag-quick-save-status').hidden;
   await go(()=>$('tag-quick-link').click());
   checks.recoveredDraftClearsNotice=$('quick-notice').hidden;
   finishBrowserCheck(checks);return;
 }
 if(phase===1){
   checks.suggestionsPersist=name()==='Ada Fixture'&&chip('workshop').classList.contains('suggested')&&
     suggested().includes('Email domain fixture.invalid');
   await go(()=>$('tag-all-tab').click());
   const pick=card(a).querySelector('.tag-pick');
   key(pick,'a');checks.triageStillReviewsDefault=!done(a)&&!exported(a)&&exact(draft(a),[...strong,'Peer Tag']);
   $('tag-undo').click();checks.triageUndo=!done(a)&&!draft(a);
   await go(()=>$('tag-quick-link').click());
   chip('manual').click();
   const store=win.Storage.prototype.setItem,chosen=['Manual'],combined=[...all,...chosen];
   let interruptRollback=false;
   win.Storage.prototype.setItem=function(key,value){
     if(key===storageKey('Review',a)&&value.startsWith('done:'))
       throw new win.DOMException('Fixture Done failed','QuotaExceededError');
     if(interruptRollback&&key===storageKey('Draft',a)&&exact(JSON.parse(value).tags,chosen))
       throw new win.DOMException('Fixture rollback failed','QuotaExceededError');
     return store.call(this,key,value);
   };
   try{
     $('quick-accept').click();
     checks.firstDoneFailureRestoresPriorChoice=!done(a)&&exact(draft(a),chosen)&&!$('quick-retry').hidden;
     interruptRollback=true;
     $('quick-retry').click();
     await Promise.resolve();
     checks.doneFailureKeepsRollbackPending=name()==='Ada Fixture'&&!done(a)&&exact(draft(a),combined)&&
       !$('quick-retry').hidden&&$('quick-message').textContent.includes('could not be undone');
     $('quick-retry').click();
     await Promise.resolve();
     checks.failedRollbackRemainsRetryable=!$('quick-retry').hidden&&exact(draft(a),combined);
   }finally{
     win.Storage.prototype.setItem=store;
   }
   $('quick-retry').click();
   await Promise.resolve();
   checks.retryRestoresDraftAndReview=name()==='Ada Fixture'&&!done(a)&&exact(draft(a),chosen)&&$('quick-notice').hidden&&
     win.localStorage.getItem(storageKey('Review',a))==='pending'&&win.localStorage.getItem(storageKey('Faith',a))===null;
   $('quick-accept').click();
   checks.acceptWorksAfterRollback=name()==='Ben Fixture'&&done(a)&&exact(exported(a),combined);
   quick('z');quick('z');
   const failAccept=()=>{
     win.Storage.prototype.setItem=function(key,value){
       if(key.startsWith('heartbeat.friendshipTagDraft.v1:'))throw new win.DOMException('Fixture quota','QuotaExceededError');
       return store.call(this,key,value);
     };
     try{$('quick-accept').click();}finally{win.Storage.prototype.setItem=store;}
   };
   failAccept();
   checks.acceptDraftFailureCanRetry=name()==='Ada Fixture'&&!done(a)&&!draft(a)&&
     !$('quick-retry').hidden&&!$('quick-open').hidden&&$('tag-quick-save-status').textContent==='1 change not saved';
   $('quick-retry').click();
   checks.retryAcceptCompletes=name()==='Ben Fixture'&&done(a)&&exact(exported(a),all)&&$('quick-notice').hidden;
   quick('z');
   const other=document.createElement('iframe');
   await new Promise(resolve=>{other.onload=resolve;other.src='triage.html';document.body.append(other);});
   failAccept();
   skipIn(other);
   $('quick-retry').click();
   checks.retryRespectsExternalSkip=!done(a)&&!draft(a)&&name()!=='Ada Fixture'&&
     $('quick-message').textContent.includes('Skipped on another page.');
   other.contentDocument.getElementById('tag-undo').click();
   other.remove();
   phase=2;win.location.reload();return;
 }
 const input=$('tag-keywords-input'),settings=JSON.parse(input.value);
 const choice=(id,tag)=>[...card(id).querySelectorAll('[data-role="tag"]')].find(button=>button.textContent.startsWith(tag));
 checks.directAndTransitiveParents=['Fixture Parent','Fixture Area'].every(tag=>included(choice(a,tag)));
 card(a).querySelector('[aria-label="Dismiss Fixture Club suggestion"]').click();
 checks.dismissClearsImpliedParents=['Fixture Parent','Fixture Area'].every(tag=>!choice(a,tag).classList.contains('suggested'));
 win.localStorage.removeItem(storageKey('Dismissed',a));
 checks.catalogueSeed=settings.tags['Fixture Club'].groupKeywords[0]==='Fixture Club'&&!settings.tags.Region.areaCodes.length;
 settings.tags['Fixture Club'].areaCodes=['999'];
 settings.tags.Region.areaCodes=['999'];
 settings.tags.Campus.domains=['fixture.invalid'];
 settings.tags['Fixture Parent'].domains=['fixture.invalid'];
 settings.tags.Workshop.groupKeywords.push('Synthetic Lab');
 input.value=JSON.stringify(settings);$('tag-keywords-save').click();
 input.value=JSON.stringify({...settings,tags:{...settings.tags,Region:{...settings.tags.Region,areaCodes:['000']}}});
 $('tag-keywords-save').click();
 checks.invalidKeywordsRejected=$('tag-keywords-status').textContent.startsWith('Keywords not saved.');
 checks.triageExplains=card(a).querySelector('.tag-suggestions').textContent.includes('Household with someone tagged')&&
   card(a).querySelector('.suggested').getAttribute('aria-pressed')==='false'&&!draft(a);
 $('tag-queue-all').click();
 key(card('peer-c').querySelector('.tag-pick'),'b');
 checks.pendingBusinessExcluded=[...card(a).querySelectorAll('.tag-suggestions li')].some(li=>
   li.textContent.startsWith('Peer Tag')&&li.textContent.includes('2 people tagged')&&li.textContent.includes('choose separately'));
 $('tag-undo').click();
 await go(()=>$('tag-quick-link').click());
 checks.easiestFirst=$('quick-round').value==='easiest'&&name()==='Ada Fixture'&&
   $('quick-progress').textContent==='4 left in this round';
 checks.fiveSources=['Group chat name matches','Email domain fixture.invalid','Area code 999',
   'Household with someone tagged','3 people tagged'].every(reason=>suggested().includes(reason));
 checks.alias=suggested().includes('Group chat name matches Workshop');
 checks.suggestionsOnly=summary()==='No tags chosen · '+(suggestions().length+1)+' suggested'&&!draft(a)&&
   !$('quick-card').querySelector('.tag-suggestions,[aria-label^="Dismiss"]');
 checks.quickIncludesParents=['fixture parent','fixture area'].every(tag=>included(chip(tag)));
 const workshop=chip('workshop'),sparkle=workshop.querySelector('svg path')?.getAttribute('d');
 checks.outlinedSuggestion=!!sparkle&&workshop.getAttribute('aria-pressed')==='false'&&
   workshop.getAttribute('aria-description').includes(workshop.title)&&
   win.getComputedStyle(workshop).backgroundColor===win.getComputedStyle($('quick-card')).backgroundColor;
 const peer=()=>chip('peer tag');
 const peerKey=peer().getAttribute('aria-keyshortcuts');
 checks.relatedHighlighted=peerKey==='5'&&peer().classList.contains('suggested')&&peer().getAttribute('aria-pressed')==='false';
 const staging=document.createElement('iframe');
 await new Promise(resolve=>{staging.onload=resolve;staging.src='triage.html';document.body.append(staging);});
 const sd=staging.contentDocument,sw=staging.contentWindow;
 const businessKey='heartbeat.friendshipTagReview.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'housemate']);
 const changed=()=>new Promise(resolve=>win.addEventListener('storage',function onChange(e){
   if(e.key===businessKey){win.removeEventListener('storage',onChange);resolve();}
 }));
 sd.getElementById('tag-queue-all').click();
 const staged=changed();
 sd.querySelector('[data-contact-id="housemate"] .tag-pick')
   .dispatchEvent(new sw.KeyboardEvent('keydown',{key:'b',bubbles:true,cancelable:true}));
 quick('a');
 checks.removedSuggestionNeedsConfirmation=name()==='Ada Fixture'&&!done(a)&&!draft(a)&&
   !$('quick-chips').querySelector('[data-quick-tag="household tag"]').classList.contains('suggested')&&
   $('quick-message').textContent.includes('Suggestions changed.');
 quick('a');
 checks.acceptReadsBusinessBeforeEvent=name()==='Ben Fixture'&&done(a)&&exact(exported(a),all.filter(tag=>tag!=='Household Tag'));
 const faith=sheetChange(a)?.christianStatus;
 checks.defaultCommitted=faith?.after===true&&faith.onlyIfBlank===true&&exact(faith.expectedTags,[]);
 quick('z');
 checks.defaultUndone=!sheetChange(a);
 await staged;
 checks.otherTabUpdatesEvidence=!chip('household tag').classList.contains('suggested');
 const restored=changed();
 sd.getElementById('tag-undo').click();
 quick('a');
 checks.unseenSuggestionNeedsConfirmation=name()==='Ada Fixture'&&!done(a)&&!draft(a)&&
   $('quick-message').textContent.includes('Suggestions changed.');
 await restored;
 checks.otherTabRestoresEvidence=chip('household tag').classList.contains('suggested');
 staging.remove();
 chip('fixture parent').click();
 checks.explicitParentIsNotSuggested=chip('fixture parent').getAttribute('aria-pressed')==='true'&&
   !chip('fixture parent').classList.contains('suggested')&&!chip('fixture area').classList.contains('suggested');
 quick('z');
 chip('another club').click();
 checks.inheritedParentIsNotSuggested=['fixture parent','fixture area'].every(tag=>chip(tag).classList.contains('inherited')&&
   !chip(tag).classList.contains('suggested'));
 quick('z');
 peer().click();checks.suggestedChipStaysOnCard=name()==='Ada Fixture'&&peer().getAttribute('aria-keyshortcuts')===peerKey&&
   peer().getAttribute('aria-pressed')==='true'&&!done(a)&&!exported(a)&&!peer().classList.contains('suggested');
 checks.chosenAndSuggested=summary()==='Tags: Peer Tag · '+(suggestions().length+1)+' suggested'&&
   !!peer().querySelector('svg')&&peer().querySelector('svg path').getAttribute('d')!==sparkle&&
   win.getComputedStyle(peer()).backgroundColor!==win.getComputedStyle(chip('workshop')).backgroundColor;
 quick('z');quick(chip('manual').getAttribute('aria-keyshortcuts'));$('quick-done').click();
 checks.doneUsesOnlyChosenTags=done(a)&&exact(exported(a),['Manual'])&&!sheetChange(a)?.christianStatus&&name()==='Ben Fixture';
 quick('z');quick('a');
 checks.keyboardAcceptsEverything=done(a)&&exact(exported(a),[...all,'Manual'])&&name()==='Ben Fixture';
 checks.acceptKeepsParentsImplicit=exact(change(a)?.inheritedAfter,['Fixture Parent','Fixture Area']);
 $('quick-previous').click();
 checks.acceptedParentsAreIncluded=['fixture parent','fixture area'].every(tag=>chip(tag).classList.contains('inherited')&&
   !chip(tag).classList.contains('suggested')&&chip(tag).querySelector('.tag-included')?.textContent==='Included'&&
   chip(tag).getAttribute('aria-pressed')==='false');
 quick('z');
 const manual=chip('manual');
 checks.singleUndo=name()==='Ada Fixture'&&!done(a)&&draft(a)?.join()==='Manual'&&manual.getAttribute('aria-pressed')==='true';
 quick('z');quick('s');checks.tieUsesRecency=name()==='Ben Fixture'&&suggested().includes('2 people tagged');
 const accept=$('quick-accept'),doneButton=$('quick-done');
 $('quick-previous').click();
 const remove=win.Storage.prototype.removeItem;
 win.Storage.prototype.removeItem=function(key){
   if(key===storageKey('Skip',a))throw new win.DOMException('Fixture quota','QuotaExceededError');
   return remove.call(this,key);
 };
 try{accept.click();}finally{win.Storage.prototype.removeItem=remove;}
 checks.blockedUnskipRollsBackSuggestions=name()==='Ada Fixture'&&skipped(a)&&!draft(a)&&!done(a)&&!$('quick-retry').hidden;
 $('quick-retry').click();
 await Promise.resolve();
 checks.acceptOnRevisitCompletes=name()==='Ben Fixture'&&!skipped(a)&&done(a)&&exact(exported(a),all);
 quick('z');
 checks.undoRevisitedAcceptRestoresSkip=name()==='Ada Fixture'&&skipped(a)&&!done(a)&&!draft(a)&&
   doneButton.textContent==='Next';
 doneButton.click();
 accept.focus();accept.click();
 checks.buttonAcceptsWeakSuggestions=done('contact-b')&&exact(exported('contact-b'),['Fixture Club','Peer Tag'])&&
   name()==='Cy <b>Fixture</b>'&&doc.activeElement===$('quick-name');
 checks.internationalCodeAndSubstringIgnored=!suggested().includes('Area code')&&!suggested().includes('Campus');
 const positions=()=>['quick-previous','quick-repeat','quick-undo','quick-skip','quick-done'].map(id=>{
   const {x,y}=$(id).getBoundingClientRect();
   return [x,y-$('quick-card-actions').parentElement.getBoundingClientRect().top];
 }).join();
 const before=positions();
 chip('fixture club').click();quick('a');
 checks.noSuggestionsNoAdvance=accept.hidden&&win.getComputedStyle(accept).visibility==='hidden'&&
   name()==='Cy <b>Fixture</b>'&&!done('contact-c')&&positions()===before&&
   doneButton.getBoundingClientRect().width>0;
 quick('z');
 quick('z');quick('z');quick('z');phase=1;win.location.reload();
};
frame.src='triage.html';document.body.append(frame);`);
});

test('Tag queues stay on triage.html while details use inert tag data and pinned scripts', () => {
  const snapshot = project(sheet(['["</script><b>x</b>"]', '', '', '']));
  const page = renderTriagePage({ snapshot, observations: null });
  assert.match(page, /id="tag-all-tab"[^>]*role="tab"[^>]*aria-controls="friendship-tags"[^>]*>[^]*?All tags<\/a>/);
  assert.match(page, /id="friendship-tags" role="tabpanel" aria-labelledby="tag-all-tab"/);
  assert.ok(page.indexOf('<nav id="app-nav"') < page.indexOf('id="tag-page"'), 'shared navigation precedes the main content');
  assert.ok(!page.includes('</script><b>x</b>'));
  const pinned = [CONTACT_INFO_SCRIPT, PORTRAIT_SCRIPT, DECISION_TRANSFER_SCRIPT, CHART_PREFERENCES_SCRIPT, FRIENDSHIP_TAGS_SCRIPT, TRIAGE_SYNC_SCRIPT, FRESHNESS_SCRIPT, WORKSPACE_SCRIPT]
    .map(script => `'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`);
  assert.deepEqual(scriptHashes(page), pinned, 'only pinned workspace, contact info and triage scripts run');
  assert.ok(csp(page).startsWith(`default-src 'none'; script-src ${[...pinned].sort().join(' ')}; `) &&
    csp(page).includes(`connect-src 'self' ${TRIAGE_SYNC_ORIGIN};`), 'triage may connect only to the Sheet helper or its own origin');
  assert.doesNotMatch(TRIAGE_SYNC_SCRIPT, /innerHTML|insertAdjacentHTML|eval\(|XMLHttpRequest|https:|sessionStorage/);
  assert.deepEqual([...TRIAGE_SYNC_SCRIPT.matchAll(/https?:\/\/[^'"\s)]+/g)].map(match => match[0]).filter((url, index, all) => all.indexOf(url) === index),
    [TRIAGE_SYNC_ORIGIN], 'the sync script names no other network origin');
  assert.match(page, /<nav id="app-nav" class="site-nav" aria-label="Workspace pages">[^]*<a class="ui-link" href="triage.html#quick-tag" aria-current="page">/);
  assert.doesNotMatch(FRESHNESS_SCRIPT, /innerHTML|insertAdjacentHTML|eval\(|fetch\(|XMLHttpRequest|https?:|localStorage|sessionStorage/);
  assert.doesNotMatch(FRIENDSHIP_TAGS_SCRIPT, /innerHTML|insertAdjacentHTML|eval\(|fetch\(|XMLHttpRequest|https?:|__name/);
  assert.doesNotMatch(DECISION_TRANSFER_SCRIPT, /innerHTML|insertAdjacentHTML|eval\(|fetch\(|XMLHttpRequest|https?:/);
  const { dashboard, connections } = renderWorkspace({ snapshot, observations: null, suggestions: [] });
  assert.match(dashboard, /id="home-tag-start"[^>]*href="triage.html#quick-tag"/);
  const tagSection = connections.match(/<section class="panel" id="friendship-tags">([\s\S]*?)<\/section>/)?.[1];
  assert.match(tagSection ?? '', /<a\b[^>]*\bhref="triage\.html"/);
  for (const view of [dashboard, connections]) {
    assert.match(view, /<a class="ui-link" href="triage.html#quick-tag"><svg[^]*<\/svg>Tag<span/);
    assert.match(view, /id="connection-tag-editor"/);
    assert.ok(!view.includes('function startQuick(') && page.includes('function startQuick('), 'Quick tag code ships only on the Tag page');
    for (const absent of ['id="friendship-tags-title"', 'id="tag-page"', 'id="tag-contact"', 'id="tag-new"', 'x</b>',
      'id="quick-card"', '"christianStatus":']) assert.ok(!view.includes(absent), absent);
    const hashes = scriptHashes(view), policy = csp(view);
    assert.ok(hashes.length > 0);
    assert.deepEqual(hashes.filter(hash => !policy.includes(hash)), [], 'every inline script is pinned');
    assert.match(policy, /connect-src 'self';/, 'status is limited to the page origin');
  }
  const old = renderTriagePage({ snapshot: project(sheet()), observations: null });
  assert.match(old, /"column":false/);
  const csvSnapshot = projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now);
  assert.equal(renderTriagePage({ snapshot: csvSnapshot, observations: null }), '');
  const csv = renderWorkspace({ snapshot: csvSnapshot, observations: null, suggestions: [] });
  for (const view of [csv.dashboard, csv.connections]) {
    assert.doesNotMatch(view, /id="friendship-tags"|href="triage\.html(?:#quick-tag)?"/);
    assert.match(csp(view), /connect-src 'none';/, 'a CSV-only preview needs no helper');
  }
});

test('triage orders by owner-sent Gmail day, distinct recent days, shared activity, then named unknowns', () => {
  const value = sheet();
  value.tabs[0].values.push(
    ['contact-d', '+15550000004', '[]', '[]', '[]', '[]', '[5]', '', ''],
    ['contact-e', 'Eve Fixture', '[]', '[{"label":"Home","value":"eve@example.invalid"}]', '[]', '[]', '[6]', '', '']);
  const owner = 'owner@example.invalid', a = 'ada@example.invalid', b = 'b1@example.invalid', e = 'eve@example.invalid';
  const sent = (timestamp: string, ...to: string[]) => ({ timestamp, direction: 'sent' as const, from: owner, to, cc: [] as string[] });
  const gmail: GmailSource = { account: owner, accountEvidence: 'owner-confirmed',
    coverage: { start: '2025-01-01T00:00:00Z', end: '2026-12-02T00:00:00Z', completeness: 'partial', basis: 'synthetic' },
    observations: [
      sent('2026-11-29T23:00:00Z', a), sent('2026-11-29T22:00:00Z', a), sent('2025-01-01T15:00:00Z', a),
      sent('2026-11-30T02:00:00Z', b), sent('2026-11-27T23:00:00Z', b),
      sent('2026-12-01T16:00:00Z', a, e),
      { timestamp: '2026-12-01T17:00:00Z', direction: 'received', from: a, to: [owner], cc: [] }
    ] };
  const { contacts } = tagData(renderTriagePage({ snapshot: project(value), observations: null, gmail, timeZone: 'America/Los_Angeles' }));
  assert.deepEqual(contacts.map((person: { id: string }) => person.id), ['contact-b', 'contact-a', 'contact-e', 'contact-c', 'contact-d']);
  assert.deepEqual(contacts.slice(0, 3).map((person: { activity: unknown }) => person.activity), [
    { day: '2026-11-29', asOf: '2026-12-01', source: 'Gmail', group: false, days: 2 },
    { day: '2026-11-29', asOf: '2026-12-01', source: 'Gmail', group: false, days: 1 },
    { day: '2026-12-01', asOf: '2026-12-01', source: 'Gmail', group: true, days: 0 }
  ]);
});

test('confirming a Gmail name match preserves Triage dates and interaction counts', () => {
  const value = sheet(), owner = 'owner@example.invalid', peer = 'casey@example.invalid';
  const row = ['casey', 'Casey Fixture', '[]', '[]', '[]', '[]', '[6]', '', ''];
  value.tabs[0].values.push(row);
  const received: GmailSource['observations'][number] = { timestamp: '2026-11-29T14:00:00Z', direction: 'received',
    from: peer, to: [owner], cc: [], headerNames: [{ address: peer, name: 'Casey Fixture' }] };
  const sent: GmailSource['observations'][number] = { timestamp: '2026-11-22T14:00:00Z', direction: 'sent',
    from: owner, to: [peer], cc: [] };
  const shared = { ...sent, to: [peer, 'other@example.invalid'] };
  const gmail: GmailSource = { account: owner, accountEvidence: 'owner-confirmed',
    coverage: { start: '2026-11-01T00:00:00Z', end: '2026-12-02T00:00:00Z', completeness: 'partial', basis: 'synthetic' },
    observations: [shared, received] };
  const activity = (exact: boolean, hasSent: boolean) => {
    row[3] = exact ? JSON.stringify([{ label: 'Home', value: peer }]) : '[]';
    const snapshot = project(value), source = { ...gmail, observations: hasSent ? [...gmail.observations, sent] : gmail.observations };
    const graph = connectionModel({ contacts: snapshot.contacts, observations: null, gmail: source, timeZone: 'UTC' });
    return tagData(renderTriagePage({ snapshot, observations: null, gmail: source, graph, timeZone: 'UTC' }))
      .contacts.find((person: { id: string }) => person.id === 'casey').activity;
  };
  for (const [hasSent, day, days] of [[false, '2026-11-29', 0], [true, '2026-11-22', 1]] as const) {
    const expected = { day, days, group: false, source: 'Gmail', asOf: '2026-12-01' };
    assert.deepEqual(activity(false, hasSent), { ...expected, nameMatched: true, exactName: true });
    assert.deepEqual(activity(true, hasSent), expected);
  }
});

test('Quick tag holds the Done target across ten pointer clicks and a failed save', async t => {
  if (!findBrowser()) { t.skip('Chromium browser unavailable'); return; }
  const folder = tempFolder(t, 'quick-tag-layout-'), triage = path.join(folder, 'triage.html');
  const value = withStatus(sheet(['', '', '', '']), []);
  const tags = Array.from({ length: 16 }, (_, i) => `Test group ${i + 1}`);
  for (let i = 0; i < 13; i++) {
    const emails = Array.from({ length: i % 8 }, (_, j) => ({ label: `Fixture ${j}`, value: `p${i}-${j}@example.invalid` }));
    value.tabs[0].values.push([`person-${i}`, i % 2 ? `Fixture ${i} With A Long Fictional Family Name` : `Fixture ${i}`,
      '[]', JSON.stringify(emails), '[]', '[]', JSON.stringify([i + 6]), '', '', JSON.stringify(tags.slice(0, i % tags.length)), '']);
  }
  fs.writeFileSync(triage, renderTriagePage({ snapshot: project(value), observations: null, friendshipTagCatalogue: tags }));
  await withBrowser(async browser => {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const { sessionId, targetId } = await openPage(browser, pathToFileURL(triage).href + '#quick-tag', width, height,
        { offline: true, init: 'localStorage.clear()' });
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
      const evaluate = async <T>(expression: string): Promise<T> => {
        const reply = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
        assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
        return reply.result?.value as T;
      };
      const before = await evaluate<{ point: { x: number; y: number }; boxes: number[]; scroll: number }>(`(async()=>{
        const $=id=>document.getElementById(id);
        $('quick-round').value='faith';
        $('quick-round').dispatchEvent(new Event('change'));
        const button=$('quick-done');
        button.scrollIntoView({block:'center'});
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        window.shifts=[];
        window.measureShifts=new PerformanceObserver(list=>shifts.push(...list.getEntries()));
        measureShifts.observe({type:'layout-shift'});
        window.quickGeometry=()=>['quick-progress','quick-card','quick-done'].flatMap(id=>{
          const {x,y,width,height}=$(id).getBoundingClientRect();
          return id==='quick-progress'?[x,y]:[x,y,width,height];
        });
        const {x,y,width,height}=button.getBoundingClientRect();
        return {point:{x:x+width/2,y:y+height/2},boxes:quickGeometry(),scroll:scrollY};
      })()`);
      const clickDone = async () => {
        assert.equal(await evaluate(`document.elementFromPoint(${before.point.x},${before.point.y})?.closest('button')?.id`), 'quick-done');
        for (const type of ['mousePressed', 'mouseReleased']) {
          await browser.send('Input.dispatchMouseEvent', { type, ...before.point, button: 'left', clickCount: 1 }, sessionId);
        }
      };
      const press = async (key: 's' | 'z' | 'Enter') => {
        const code = key === 'Enter' ? key : `Key${key.toUpperCase()}`;
        const windowsVirtualKeyCode = key === 'Enter' ? 13 : key.toUpperCase().charCodeAt(0);
        const event = { key, code, windowsVirtualKeyCode };
        await browser.send('Input.dispatchKeyEvent', key === 'Enter' ?
          { ...event, type: 'keyDown', text: '\r' } : { ...event, type: 'rawKeyDown' }, sessionId);
        await browser.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' }, sessionId);
      };
      // DOM clicks do not renew Chromium's recent-input window; earlier shifts remain in the cumulative sample.
      const activate = async (selector: string) => {
        assert.equal(await evaluate(`(()=>{
          const button=document.querySelector(${JSON.stringify(selector)});
          button.focus({preventScroll:true});
          return document.activeElement===button;
        })()`), true, `${selector} must receive focus`);
        await press('Enter');
      };
      const retrySave = async () => {
        await evaluate('Storage.prototype.setItem=writeStorage;');
        await activate('#quick-retry');
      };
      const sample = () => evaluate<{ boxes: number[]; scroll: number; name: string; focus: string; notice: string; visible: boolean;
        motion: boolean; cls: number; statusText: string[]; shiftDetails: unknown }>(`(async()=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const $=id=>document.getElementById(id);
        const walker=document.createTreeWalker($('quick-tag'),NodeFilter.SHOW_TEXT),statusText=[];
        for(let node; (node=walker.nextNode());){
          const element=node.parentElement,text=node.textContent.trim();
          if(!text||!element.checkVisibility({visibilityProperty:true}))continue;
          if(element.closest('[role="status"],[aria-live]')||
            !element.closest('.quick-person,.quick-recognition,.quick-card-body,#quick-progress'))statusText.push(text);
        }
        shifts.push(...measureShifts.takeRecords());
        const unexpected=shifts.filter(entry=>!entry.hadRecentInput);
        return {boxes:quickGeometry(),scroll:scrollY,name:$('quick-name').textContent,focus:document.activeElement.id,
          notice:$('quick-message').textContent,visible:!$('quick-notice').hidden,motion:!!document.querySelector('.quick-exit'),statusText,
          cls:unexpected.reduce((sum,entry)=>sum+entry.value,0),
          shiftDetails:unexpected.map(({value,startTime,lastInputTime,sources})=>({value,startTime,lastInputTime,
            sources:sources.map(({node})=>node?.id || node?.className)}))};
      })()`);
      const stable = (after: Awaited<ReturnType<typeof sample>>) => {
        assert.ok(after.boxes.every((edge, i) => Math.abs(edge - before.boxes[i]) <= 1),
          `${width}px geometry: ${before.boxes} -> ${after.boxes}`);
        assert.equal(after.scroll, before.scroll);
        assert.equal(after.cls, 0, `${width}px ${after.name}: ${JSON.stringify(after.shiftDetails)}`);
      };
      let previous = await sample();
      for (let i = 0; i < 10; i++) {
        await clickDone();
        const after = await sample();
        stable(after);
        assert.notEqual(after.name, previous.name);
        assert.equal(after.focus, 'quick-name');
        assert.deepEqual(after.statusText, previous.statusText);
        assert.equal(after.notice, '');
        assert.equal(after.visible, false);
        assert.equal(after.motion, false);
        previous = after;
      }
      await evaluate(`window.writeStorage=Storage.prototype.setItem;
        Storage.prototype.setItem=function(key,value){
          if(key.startsWith('heartbeat.friendshipTagReview.v1:'))throw new DOMException('Fixture quota','QuotaExceededError');
          return writeStorage.call(this,key,value);
        };void 0;`);
      await clickDone();
      const failed = await sample();
      stable(failed);
      assert.equal(failed.name, previous.name);
      assert.ok(failed.visible && failed.notice.includes(failed.name));
      assert.equal(await evaluate(`(()=>{
        const label=document.getElementById('tag-quick-save-status');
        return label.checkVisibility()&&label.textContent==='1 change not saved'&&
          document.querySelector('[data-tag-sheet-mode]').hidden;
      })()`), true);
      assert.equal(await evaluate(`['quick-retry','quick-open'].every(id=>!document.getElementById(id).hidden) &&
        getComputedStyle(document.getElementById('quick-notice')).position==='fixed'`), true);
      await retrySave();
      const retried = await sample();
      stable(retried);
      assert.notEqual(retried.name, failed.name);
      assert.equal(retried.visible, false);
      assert.equal(await evaluate(`document.getElementById('tag-quick-save-status').hidden&&
        document.querySelector('[data-tag-sheet-mode]').checkVisibility()`), true);
      const editedChip = () => evaluate(`document.querySelector('#quick-chips [data-quick-tag="'+clickedQuickTag+'"]')
        .getAttribute('aria-pressed')`);
      const failEdit = async () => {
        const selector = '#quick-chips [aria-pressed="false"]';
        await evaluate(`window.clickedQuickTag=document.querySelector(${JSON.stringify(selector)}).dataset.quickTag;
          Storage.prototype.setItem=function(key,value){
            if(key.startsWith('heartbeat.friendshipTagDraft.v1:'))throw new DOMException('Fixture quota','QuotaExceededError');
            return writeStorage.call(this,key,value);
          };`);
        await activate(selector);
        return editedChip();
      };
      assert.equal(await failEdit(), 'true');
      const failedEdit = await sample();
      stable(failedEdit);
      assert.ok(failedEdit.visible && failedEdit.notice.includes(failedEdit.name));
      await retrySave();
      stable(await sample());
      assert.equal(await evaluate(`document.getElementById('quick-notice').hidden`), true);
      await activate('#quick-undo');
      assert.equal(await editedChip(), 'false');
      assert.equal(await failEdit(), 'true');
      await evaluate(`Storage.prototype.setItem=writeStorage;`);
      await clickDone();
      stable(await sample());
      await activate('#quick-undo');
      assert.equal(await editedChip(), 'true');
      await activate('#quick-undo');
      assert.equal(await editedChip(), 'false');
      assert.equal(await failEdit(), 'true');
      await activate('#quick-skip');
      const skipped = await sample();
      stable(skipped);
      assert.notEqual(skipped.name, failedEdit.name);
      assert.ok(skipped.visible && skipped.notice.includes(failedEdit.name));
      await retrySave();
      assert.equal((await sample()).visible, false);
      await activate('#quick-undo');
      await activate('#quick-undo');
      const beforeShortcuts = await sample();
      stable(beforeShortcuts);
      assert.equal(beforeShortcuts.focus, 'quick-name');
      let shortcutName = beforeShortcuts.name;
      for (const key of ['s', 'z', 'Enter'] as const) {
        await press(key);
        const after = await sample();
        stable(after);
        assert.notEqual(after.name, shortcutName, `${key} should change the current contact`);
        shortcutName = after.name;
        assert.equal(after.focus, 'quick-name');
        assert.equal(after.visible, false);
        assert.deepEqual(after.statusText, previous.statusText);
      }
      await evaluate(`window.removeStorage=Storage.prototype.removeItem;
      Storage.prototype.removeItem=function(key){
        if(key.startsWith('heartbeat.friendshipTagReview.v1:'))throw new DOMException('Fixture quota','QuotaExceededError');
        return removeStorage.call(this,key);
      };Storage.prototype.setItem=function(key,value){
        if(key.startsWith('heartbeat.friendshipTagReview.v1:'))throw new DOMException('Fixture quota','QuotaExceededError');
        return writeStorage.call(this,key,value);
      };`);
      await activate('#quick-undo');
      assert.equal((await sample()).visible, true);
      await evaluate(`document.getElementById('quick-round').dispatchEvent(new Event('change'));
        Storage.prototype.removeItem=removeStorage;`);
      await retrySave();
      assert.equal((await sample()).visible, false);
      await browser.send('Target.closeTarget', { targetId });
    }
  });
});

test('Quick tag picks, repeats and finalizes tags with stable keys and shared drafts', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-tag-synthetic-'), triage = path.join(folder, 'triage.html');
  const value = withStatus(sheet(['', '', '', '']), [true]);
  for (let i = 0; i < 12; i++) value.tabs[0].values.push([`fixture-${i}`, `Extra ${String(i).padStart(2, '0')}`,
    '[]', '[]', '[]', '[]', JSON.stringify([i + 5]), '', '', i === 11 ? '["Neighbors"]' : '', '']);
  const snapshot = project(value);
  snapshot.contacts[2].business = 'label';
  const graph = connectionModel({ observations: null, contacts: snapshot.contacts });
  const people = snapshot.contacts.filter(contact => ['contact-a', 'contact-b', 'fixture-0', 'fixture-11'].includes(contact.id));
  for (const contact of people) graph.nodes.push({
    id: contact.id, label: contact.displayName, sheetContactKey: contact.sourceKey, initials: 'F', kind: 'group',
    ring: 'unknown', ringLabel: '', lastActivity: null, lastNote: '', platforms: ['whatsapp'], platformLabels: ['WhatsApp'],
    chats: ['shared-fixture'], photo: null, identityNote: 'Synthetic exact link'
  });
  const members = ['contact-a', 'contact-b'];
  graph.chats.push({ id: 'shared-fixture', platform: 'whatsapp', kind: 'group', label: 'Westside', members, latest: now, asOf: '2026-12-01' });
  graph.chats.push({ id: 'neighbors-fixture', platform: 'whatsapp', kind: 'group', label: 'Porch chat',
    members: ['fixture-0', 'fixture-11'], latest: now, asOf: '2026-12-01' });
  graph.namedGroupChats = new Set(['shared-fixture', 'neighbors-fixture']);
  const tags = ['Westside', 'Neighbors', ...Array.from({ length: 18 }, (_, i) => `Fixture tag ${i + 3}`), 'Q'];
  const activity = new Map([
    ['contact-a', { source: 'Messages', group: false, days: 2, day: '2026-11-30', asOf: '2026-12-01' }],
    ['contact-b', { source: 'Gmail', group: false, days: 7, day: '2026-11-28', asOf: '2026-12-01' }],
    ['fixture-0', { source: 'WhatsApp', group: false, days: 0, day: '2026-11-29', asOf: '2026-12-01' }]
  ]);
  const html = renderTriagePage({ snapshot, observations: null, graph, triageActivityByContact: activity, friendshipTagCatalogue: tags });
  fs.writeFileSync(triage, html);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:797px;height:1200px';
const checks={};
let phase=0;
frame.onload=async()=>{
 const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),storage=win.localStorage;
 Object.defineProperty(win.navigator,'locks',{value:{request:async(_,update)=>update()}});
 const name=()=>$('quick-name').textContent,click=id=>$(id).click(),chips=()=>[...$('quick-chips').querySelectorAll('button')];
 const key=(key,extra={})=>$('quick-name').dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...extra}));
 const select=value=>{$('quick-round').value=value;$('quick-round').dispatchEvent(new win.Event('change'));};
 const go=action=>new Promise(resolve=>{win.addEventListener('hashchange',resolve,{once:true});action();});
 const draft=id=>win.heartbeatFriendshipTagChanges().changes.find(change=>change.contactId===id);
 const localTags=id=>JSON.parse(storage.getItem('heartbeat.friendshipTagDraft.v1:'+
   JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id])))?.tags;
 const pick=(id,action)=>{
   const card=$('tag-page').querySelector('[data-contact-id="'+id+'"] .tag-pick');
   if(!card)throw new Error('Expected triage card for '+id+' in phase '+phase+
     ' ('+action+'); found '+[...$('tag-page').children].map(item=>item.dataset.contactId).join());
   card.click();
 };
 const timers=new Map(),nativeTimeout=win.setTimeout,nativeClear=win.clearTimeout;
 let clock=0,serial=0;
 win.setTimeout=(fn,ms,...args)=>ms===600?(timers.set(--serial,{fn,due:clock+ms}),serial):nativeTimeout.call(win,fn,ms,...args);
 win.clearTimeout=id=>id<0?timers.delete(id):nativeClear.call(win,id);
 const tick=ms=>{clock+=ms;for(const [id,{fn,due}] of timers)if(due<=clock){timers.delete(id);fn();}};
 const a='contact-a',b='contact-b';
 const activePage=()=>doc.querySelector('#app-nav [aria-current="page"]')?.getAttribute('href');
 const fits=()=>doc.documentElement.scrollWidth<=doc.documentElement.clientWidth&&
 [...$('quick-tag').querySelectorAll('a,button,select')].filter(e=>e.getClientRects().length)
   .every(e=>e.getBoundingClientRect().height>=44);
 if(phase===2){
   const id='fixture-11',bridge=win.heartbeatTriageSyncBridge;
   click('tag-queue-drafts');$('tag-search').value='Extra 11';
   $('tag-search').dispatchEvent(new win.Event('input'));pick(id);click('tag-revert');
   checks.reloadKeepsVerification=$('tag-status').textContent.includes('Wait for the Sheet save to be confirmed')&&draft(id)?.after.includes('Outside round');
   const keys={[id]:bridge.pending(200).keys[id]};
   bridge.begin(keys,[id]);bridge.settle([{contactId:id,state:'retry',notWritten:true,message:'Receipt could not be saved.'}],keys);
   click('tag-revert');checks.noWriteDoesNotClearPriorUncertainty=draft(id)!==undefined;
   const twin=document.createElement('iframe');
   await new Promise(resolve=>{twin.onload=resolve;twin.src=frame.src;document.body.append(twin);});
   const peer=twin.contentWindow.heartbeatTriageSyncBridge;
   checks.racingAttemptsHaveDifferentGuards=bridge.begin(keys,[id])&&peer.begin({[id]:peer.pending(200).keys[id]},[id]);
   const marker='heartbeat.friendshipTagSheetPending.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
   const duplicate=storage.getItem(marker);
   await bridge.settle([{contactId:id,state:'saved'}],keys);
   checks.oldResultCannotClearLaterAttempt=draft(id)!==undefined&&storage.getItem(marker)===duplicate;
   await new Promise(resolve=>{twin.onload=resolve;twin.contentWindow.location.reload();});
   const reloaded=twin.contentWindow.heartbeatTriageSyncBridge;
   const retry={[id]:reloaded.pending(200).keys[id]};
   checks.canRecoverAfterLostDuplicateResponse=reloaded.begin(retry,[id]);
   const confirmed=storage.getItem(marker);
   Object.defineProperty(twin.contentWindow.navigator,'locks',{value:{request:async(_,update)=>update()}});
   await reloaded.settle([{contactId:id,state:'saved'}],retry);
   checks.readbackClearsReloadedDraft=!twin.contentWindow.heartbeatFriendshipTagChanges().changes.some(c=>c.contactId===id)&&
     storage.getItem(marker)===null;
   storage.setItem(marker,confirmed);
   await new Promise(resolve=>{twin.onload=resolve;twin.contentWindow.location.reload();});
   checks.cachedReadbackRecoversSameAttempt=storage.getItem(marker)===null;
   twin.remove();
   finishBrowserCheck(checks);return;
 }
 if(phase===1){
   checks.reloadKeepsChoices=name()==='Extra 08'&&draft(a)?.after.join()==='Westside'&&draft(b)?.after.join()==='Westside';
   const bridge=win.heartbeatTriageSyncBridge;
   let notified=0;
   bridge.subscribe(()=>notified++);
   $('tag-sync-banner').dataset.state='ready';
   const id='fixture-8';
   key('1');
   checks.draftBeforeDoneIsNotQueued=!bridge.pending(200)?.keys[id];
   click('quick-done');
   const first={[id]:bridge.pending(200).keys[id]};
   checks.sendsOnlyAfterMarker=bridge.begin(first);
   bridge.settle([{contactId:id,state:'retry',notWritten:true,message:'Receipt could not be saved.'}],first);
   click('quick-undo');key('z');
   checks.knownNoWriteAllowsUndo=name()==='Extra 08'&&localTags(id)===undefined;
   key('1');key('c');key('Enter');click('quick-stop');
   const eligible=bridge.pending(200),beforeSave=notified;
   const changes=eligible.body.changes;
   checks.roundSaveUsesSharedStore=$('quick-save').textContent==='Queue Sheet changes'&&changes.some(row=>row.contactId===id&&row.christianStatus.after===true);
   click('quick-save');checks.saveNotifiesSameBridge=notified===beforeSave+1;
   bridge.begin({[id]:eligible.keys[id]});bridge.status([id],'saving','Saving');
   checks.recapSaving=$('quick-save').disabled&&$('quick-notice').hidden;
   click('quick-undo');
   checks.undoWaitsForReadback=$('quick-message').textContent.includes('Wait for the Sheet save to be confirmed');
   bridge.settle([{contactId:id,state:'retry',message:'Could not read back.'}],eligible.keys);
   const retry=bridge.pending(200);
   checks.retryPreservesDraft=retry.keys[id]===eligible.keys[id]&&retry.body.changes.some(row=>row.contactId===id&&row.verifyOnly);
   bridge.begin({[id]:retry.keys[id]},[id]);
   await bridge.settle([{contactId:id,state:'saved'}],eligible.keys);
   checks.recapReadback=draft(id)===undefined&&!$('quick-message').textContent.includes('Saved to Sheet');
   click('quick-undo');click('quick-undo');
   checks.undoChristianAfterReadback=$('quick-faith').getAttribute('aria-pressed')==='false'&&!bridge.pending(200)?.keys[id];
   click('quick-undo');
   const faith=()=>bridge.pending(200)?.body.changes.find(row=>row.contactId===id)?.christianStatus;
   checks.undoTagAfterReadback=draft(id)?.before.join()==='Westside'&&draft(id)?.after.length===0&&faith()?.after===false;
   const inverse=bridge.pending(200);
   click('quick-stop');
   bridge.begin({[id]:inverse.keys[id]});
   bridge.settle([{contactId:id,state:'conflict',message:'The Sheet changed.',current:{tags:[],christianStatus:false}}],inverse.keys);
   checks.recapConflict=!$('quick-conflicts').hidden&&$('quick-save').disabled&&$('quick-message').textContent.includes('The Sheet changed.')&&
     $('quick-retry').hidden&&!$('quick-open').hidden&&
     !bridge.pending(200)?.body.changes.some(row=>row.contactId===id);
   await go(()=>click('quick-open'));
   checks.conflictLink=$('quick-tag').hidden&&$('tag-queue-drafts').getAttribute('aria-pressed')==='true'&&
     doc.activeElement===$('tag-queue-drafts');
   const unknown='fixture-11',keys={[unknown]:bridge.pending(200).keys[unknown]};
   bridge.begin(keys);bridge.settle([{contactId:unknown,state:'retry',message:'Lost read-back.'}],keys);
   phase=2;win.location.reload();return;
 }
 checks.triageNav=activePage()==='triage.html#quick-tag';
 const activeTab=id=>$(id).getAttribute('aria-selected')==='true'&&$(id).tabIndex===0;
 const tabKey=(id,key)=>{const tab=$(id);tab.focus();tab.dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));};
 checks.legacyAllTags=activeTab('tag-all-tab')&&$('quick-tag').hidden&&!$('friendship-tags').hidden;
 await go(()=>tabKey('tag-all-tab','Home'));
 checks.keyboardQuickTab=activeTab('tag-quick-link')&&$('tag-all-tab').tabIndex===-1&&doc.activeElement===$('tag-quick-link');
 await go(()=>tabKey('tag-quick-link','ArrowRight'));
 checks.keyboardAllTab=activeTab('tag-all-tab')&&doc.activeElement===$('tag-all-tab');
 await go(()=>win.history.back());
 checks.historyQuickTag=activeTab('tag-quick-link')&&name()==='Ada Fixture';
 await go(()=>win.history.forward());
 checks.historyAllTags=activeTab('tag-all-tab');
 await go(()=>{win.location.hash='#tag-sync';});
 await go(()=>tabKey('tag-all-tab','Home'));
 await go(()=>win.history.back());
 checks.historySheetReview=activeTab('tag-all-tab')&&$('tag-sync').open&&
   doc.activeElement===$('tag-sync').querySelector('summary');
 $('tag-search').focus();
 await go(()=>click('tag-quick-link'));
 checks.quickTagNav=activePage()==='triage.html#quick-tag';
 checks.opensOnePerson=$('friendship-tags').hidden&&!$('quick-card').hidden&&name()==='Ada Fixture'&&
   doc.activeElement===$('quick-name')&&$('quick-avatar').textContent==='AF';
 checks.directAndHint=$('quick-activity').textContent==='Contacted Nov 30 on Messages'&&
   $('quick-chats').querySelector('summary').textContent==='In 1 group chat'&&
   $('quick-chats').querySelector('li').textContent==='Westside (WhatsApp)';
 checks.catalogueOrder=chips().map(chip=>chip.getAttribute('aria-label').split(' for ')[0]).join()===${JSON.stringify(tags.slice(0, 18).join())};
 checks.noScore=!/XP|streak|game stats|daily goal|milestone|completed collections/i.test($('quick-tag').textContent)&&
   !$('quick-tag').querySelector('#quick-score,#quick-badges,#quick-reset,[role="progressbar"]')&&/left in this round$/.test($('quick-progress').textContent);
 checks.cannotRepeatBeforeTagging=$('quick-repeat').disabled;
 checks.width797=fits();
 frame.style.width='320px';checks.width320=fits();frame.style.width='797px';
 select('recent');
 const search=$('quick-filter');
 frame.style.width='390px';
 search.value='Q';search.dispatchEvent(new win.Event('input'));
 const shortChip=chips()[0],box=shortChip?.getBoundingClientRect();
 checks.shortSearchChipIsTouchable=chips().length===1&&shortChip.dataset.quickTag==='q'&&
   !shortChip.hasAttribute('aria-keyshortcuts')&&box.width>=44&&box.height>=44;
 frame.style.width='797px';
 search.value='20';search.dispatchEvent(new win.Event('input'));
 checks.filterBeyondHotkeys=chips().length===1&&chips()[0].dataset.quickTag==='fixture tag 20'&&!chips()[0].hasAttribute('aria-keyshortcuts');
 search.focus();
 search.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
 tick(5000);
 checks.filterEnterStays=name()==='Ada Fixture'&&localTags(a)?.join()==='Fixture tag 20'&&!draft(a)&&search.value==='20';
 chips()[0].click();tick(5000);
 checks.tapRemovalStays=name()==='Ada Fixture'&&!draft(a)&&!localTags(a);
 select('recent');
 key('1');tick(5000);
 checks.singleKeyStays=name()==='Ada Fixture'&&localTags(a)?.join()==='Westside'&&!draft(a);
 key('2');tick(5000);
 checks.multipleKeysStay=name()==='Ada Fixture'&&localTags(a)?.join()==='Westside,Neighbors'&&!draft(a);
 key('Enter');checks.doneFinalizesTogether=name()==='Ben Fixture'&&draft(a)?.after.join()==='Westside,Neighbors'&&!search.value;
 key('r');tick(5000);
 checks.repeatOneKeyStays=name()==='Ben Fixture'&&localTags(b)?.join()==='Westside,Neighbors'&&!draft(b);
 key(' ');checks.spaceFinalizesRepeat=name()==='Extra 00'&&draft(b)?.after.join()==='Westside,Neighbors';
 checks.stableKeyAcrossSuggestions=chips()[0]?.dataset.quickTag==='westside'&&chips()[1]?.dataset.quickTag==='neighbors'&&
   chips()[1].classList.contains('suggested')&&chips()[1].getAttribute('aria-keyshortcuts')==='2';
 click('quick-repeat');tick(5000);
 checks.repeatButtonStays=name()==='Extra 00'&&localTags('fixture-0')?.join()==='Westside,Neighbors'&&!draft('fixture-0');
 key('z');key('z');
 checks.undoDoneKeepsChoices=name()==='Ben Fixture'&&!draft(b)&&localTags(b)?.join()==='Westside,Neighbors';
 key('z');key('z');key('z');key('z');
 checks.undoEachChoice=name()==='Ada Fixture'&&!localTags(a)&&!localTags(b)&&!localTags('fixture-0')&&$('quick-repeat').disabled;
 key('1');key('Enter');key('Enter');
 checks.repeatDoesNotReuseOlderTags=name()==='Extra 00'&&$('quick-repeat').disabled;
 key('z');key('z');key('z');
 key('1');key('Enter');await go(()=>click('tag-all-tab'));
 checks.backToTriageNav=activePage()==='triage.html#quick-tag';
 click('tag-undo');click('tag-undo');await go(()=>click('tag-quick-link'));key('r');
 checks.triageUndoDisablesRepeat=name()==='Ben Fixture'&&$('quick-repeat').disabled&&!localTags(a)&&!draft(b);
 select('recent');
 key('1');await go(()=>click('tag-all-tab'));tick(5000);
 checks.leavingKeepsDraft=!draft(a)&&localTags(a)?.join()==='Westside';
 click('tag-undo');await go(()=>click('tag-quick-link'));
 select('active');checks.activeFirst=name()==='Ben Fixture'&&$('quick-progress').textContent==='2 left in this round';
 select('faith');checks.faithIsExplicit=name()==='Extra 00'&&$('quick-faith').getAttribute('aria-pressed')==='false';
 const triage=()=>click('tag-all-tab');
 key('c');key('Enter');select('active');checks.faithDoneLeavesTagRound=name()==='Ben Fixture';
 await go(triage);click('tag-undo');click('tag-undo');await go(()=>click('tag-quick-link'));
 select('active');key('1');key('Enter');select('faith');
 checks.tagDoneLeavesFaithRound=name()==='Extra 00';
 await go(triage);click('tag-undo');click('tag-undo');await go(()=>click('tag-quick-link'));
 select('random');checks.randomCapsAtTen=$('quick-progress').textContent==='10 left in this round';
 select('recent');
 key('!',{shiftKey:true,code:'Digit1'});
 checks.secondBank=localTags(a)?.join()==='Fixture tag 10'&&!draft(a);
 key('z');checks.undoTag=localTags(a)===undefined;
 key('1');key('2');await go(triage);click('tag-undo');await go(()=>click('tag-quick-link'));key('z');
 checks.triageUndoKeepsQuickUndo=localTags(a)===undefined;
 key('1');key('Enter');key('1');await go(triage);click('tag-queue-drafts');pick(b,'discard draft');click('tag-revert');
 await go(()=>click('tag-quick-link'));key('z');key('z');
 checks.triageDiscardKeepsEarlierQuickUndo=name()==='Ada Fixture'&&localTags(a)===undefined&&localTags(b)===undefined;
 for(const role of ['sync-keep','sync-discard']){
   key('1');key('Enter');key('1');key('Enter');
   const bridge=win.heartbeatTriageSyncBridge,keys={[b]:bridge.pending(200).keys[b]};
   bridge.begin(keys);bridge.settle([{contactId:b,state:'conflict',message:'Review the Sheet value.',current:{tags:[]}}],keys);
   await go(triage);click('tag-queue-drafts');pick(b,role);
   checks[role+'AvailableAfterDone']=!!doc.querySelector('[data-contact-id="'+b+'"] [data-role="reopen"]');
   doc.querySelector('[data-contact-id="'+b+'"] [data-role="'+role+'"]').click();
   await new Promise(resolve=>setTimeout(resolve,0));
   click('tag-queue-done');doc.querySelector('[data-contact-id="'+b+'"] [data-role="reopen"]').click();
   await go(()=>click('tag-quick-link'));key('z');key('z');
   checks[role+'KeepsEarlierQuickUndo']=name()==='Ada Fixture'&&!draft(a)&&
     (role==='sync-keep'?draft(b)?.after.join()==='Westside':!draft(b));
   if(role==='sync-keep'){
     await go(triage);click('tag-queue-drafts');pick(b,'discard kept draft');click('tag-revert');await go(()=>click('tag-quick-link'));
   }
 }
 await go(triage);click('tag-queue-uncategorized');pick(a);click('tag-skip');await go(()=>click('tag-quick-link'));
 const skip=id=>storage.getItem('heartbeat.friendshipTagSkip.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]));
 checks.sharedSkipDoesNotReappear=name()==='Ben Fixture'&&skip(a)==='1';
 key('s');key('z');checks.undoKeepsSharedSkip=skip(a)==='1'&&skip(b)===null;
 await go(triage);click('tag-unskip');await go(()=>click('tag-quick-link'));select('recent');
 key('1');checks.oneKeyDraft=localTags(a)?.join()==='Westside'&&!draft(a)&&name()==='Ada Fixture';
 key('c');tick(5000);checks.oneKeyChristian=name()==='Ada Fixture'&&$('quick-faith').getAttribute('aria-pressed')==='false';
 key('z');checks.undoChristian=$('quick-faith').getAttribute('aria-pressed')==='true';
 const swipe=(start,end)=>{
   for(const [type,x] of [['pointerdown',start],['pointerup',end]])
     $('quick-name').dispatchEvent(new win.PointerEvent(type,{pointerType:'touch',pointerId:1,isPrimary:true,clientX:x,bubbles:true}));
 };
 swipe(15,100);swipe(100,15);key('d');
 checks.noGestureOrDAdvance=name()==='Ada Fixture'&&localTags(a)?.join()==='Westside'&&!draft(a);
 key('s');checks.explicitSkip=name()==='Ben Fixture'&&localTags(a)?.join()==='Westside'&&!draft(a);
 key('z');checks.undoSkip=name()==='Ada Fixture';
 const media=win.matchMedia.bind(win);
 win.matchMedia=query=>query==='(prefers-reduced-motion: reduce)'?{matches:false}:media(query);
 click('quick-business');tick(5000);checks.businessStaged=name()==='Ada Fixture'&&$('quick-business').getAttribute('aria-pressed')==='true';
 click('quick-done');checks.businessExit=name()==='Ben Fixture'&&!!doc.querySelector('.quick-exit[inert][aria-hidden="true"]')&&
   JSON.parse(storage.getItem('heartbeat.chartEdits.v1')).business.length===1&&win.heartbeatTriageSyncBridge.pending(10)===null;
 const bounds=chips()[0].getBoundingClientRect();
 checks.outgoingCardBlocksTap=!$('quick-card').contains(doc.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2));
 key('z');checks.undoBusiness=name()==='Ada Fixture';key('z');
 win.matchMedia=query=>query==='(prefers-reduced-motion: reduce)'?{matches:true}:media(query);
 key('b');click('quick-done');checks.reducedMotion=name()==='Ben Fixture'&&!doc.querySelector('.quick-exit');
 key('z');key('z');
 click('quick-done');checks.doneButtonAdvances=name()==='Ben Fixture'&&
   win.heartbeatFriendshipTagChanges().completedContactIds.includes(a);
 click('quick-faith');chips()[0].click();
 checks.faithAndTag=$('quick-faith').getAttribute('aria-pressed')==='true'&&localTags(b)?.join()==='Westside';
 key('Enter');checks.groupRun=name()==='Extra 00';
 for(let i=0;i<8;i++){key('2');key(' ');}
 click('quick-stop');
 checks.recap=$('quick-card').hidden&&!$('quick-recap').hidden&&doc.activeElement===$('quick-finish')&&
   $('quick-changes').textContent.includes('Ada Fixture: Westside')&&$('quick-changes').textContent.includes('Extra 07: Neighbors')&&
   $('quick-summary').textContent==='Tags changed for 10 people.'&&$('quick-restart').textContent==='Keep going'&&
   !Object.keys(storage).some(key=>key.startsWith('heartbeat.quickTag.'));
 const originalClick=win.HTMLAnchorElement.prototype.click,originalURL=win.URL.createObjectURL;
 const unrelated={...win.heartbeatFriendshipTagChanges(),changes:[{contactId:'fixture-11',before:['Neighbors'],after:['Neighbors','Outside round']}]};
 win.heartbeatLoadFriendshipTagChanges(JSON.stringify(unrelated));
 let downloaded=false,blob;
 win.URL.createObjectURL=value=>{blob=value;return originalURL.call(win.URL,value);};
 win.HTMLAnchorElement.prototype.click=function(){if(this.download==='friendship-tag-changes.json')downloaded=true;};
 click('quick-save');win.HTMLAnchorElement.prototype.click=originalClick;
 win.URL.createObjectURL=originalURL;
 const prepared=blob&&JSON.parse(await blob.text());
 checks.offlineSave=downloaded&&prepared?.changes.length===10&&!prepared.changes.some(row=>row.contactId==='fixture-11')&&
   $('quick-save').textContent==='Prepare Sheet changes'&&$('quick-notice').hidden;
 phase=1;win.location.reload();
};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);`);
});

test('Quick tag respects another tab’s Skip and blocks recap taps during the final exit', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-tag-exit-synthetic-'), triage = path.join(folder, 'triage.html');
  const snapshot = project(withStatus(sheet(['', '', '', '']), []));
  snapshot.contacts[2].business = 'label';
  fs.writeFileSync(triage, renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Westside'] }));
  runChecks(path.join(folder, 'browser.html'), `
void (async()=>{
 const url=${JSON.stringify(pathToFileURL(triage).href)};
 const open=src=>new Promise(resolve=>{
   const frame=document.createElement('iframe');frame.style.cssText='border:0;width:797px;height:1200px';
   frame.onload=()=>resolve(frame.contentWindow);frame.src=src;document.body.append(frame);
 });
 const [win,peer]=await Promise.all([open(url+'#quick-tag'),open(url)]);
 const doc=win.document,$=id=>doc.getElementById(id),a='contact-a',b='contact-b';
 const scoped=id=>JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
 const match=win.matchMedia.bind(win);
 win.matchMedia=query=>query==='(prefers-reduced-motion: reduce)'?{matches:false}:match(query);
 const choose=()=>$('quick-chips').querySelector('button').click();
 choose();
 peer.document.querySelector('[data-contact-id="'+a+'"] .tag-pick').click();
 peer.document.getElementById('tag-skip').click();
 $('quick-done').click();
 const storage=win.localStorage,changes=win.heartbeatFriendshipTagChanges();
 const skipPreserved=storage.getItem('heartbeat.friendshipTagSkip.v1:'+scoped(a))==='1'&&
   JSON.parse(storage.getItem('heartbeat.friendshipTagDraft.v1:'+scoped(a)))?.tags.join()==='Westside'&&
   !changes.completedContactIds?.includes(a)&&!changes.changes.some(row=>row.contactId===a)&&
   $('quick-name').textContent==='Ben Fixture';
 choose();$('quick-done').click();
 const ghost=doc.querySelector('.quick-exit'),save=$('quick-save'),rect=save.getBoundingClientRect();
 const x=rect.left+rect.width/2,y=rect.top+rect.height/2,cover=ghost?.getBoundingClientRect();
 const blocksCoveredSave=!$('quick-recap').hidden&&!save.disabled&&
   win.heartbeatFriendshipTagChanges().completedContactIds.includes(b)&&
   cover?.left<x&&x<cover.right&&cover.top<y&&y<cover.bottom&&
   !$('quick-recap').contains(doc.elementFromPoint(x,y));
 const animation=ghost?.getAnimations()[0];
 if(animation){animation.finish();animation.dispatchEvent(new win.Event('finish'));}
 const restoresRecapTaps=save.contains(doc.elementFromPoint(x,y));
 finishBrowserCheck({skipPreserved,blocksCoveredSave,restoresRecapTaps});
})();`);
});

test('Quick tag revisits Done and Skipped cards without losing the round position or saving twice', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-tag-previous-synthetic-'), triage = path.join(folder, 'triage.html');
  const snapshot = project(withStatus(sheet(['', '', '', '']), []));
  fs.writeFileSync(triage, renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Westside', 'Neighbors'] }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');
frame.onload=async()=>{
 const win=frame.contentWindow,doc=win.document,$=id=>doc.getElementById(id),storage=win.localStorage;
 const match=win.matchMedia.bind(win);
 win.matchMedia=query=>query==='(prefers-reduced-motion: reduce)'?{matches:true}:match(query);
 const previous=$('quick-previous'),primary=$('quick-done'),heading=$('quick-name');
 const key=(key,target=heading)=>target.dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
 const choice=name=>$('quick-chips').querySelector('[data-quick-tag="'+name+'"]');
 const pressed=element=>element.getAttribute('aria-pressed')==='true';
 const scoped=id=>JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
 const review=id=>storage.getItem('heartbeat.friendshipTagReview.v1:'+scoped(id));
 const skip=id=>storage.getItem('heartbeat.friendshipTagSkip.v1:'+scoped(id));
 const bridge=win.heartbeatTriageSyncBridge;
 const a='contact-a',b='contact-b',aName=heading.textContent;
 const firstDisabled=previous.disabled&&previous.title==='Previous'&&previous.getAttribute('aria-label')==='Previous';
 choice('westside').click();$('quick-faith').click();const faith=pressed($('quick-faith'));primary.click();
 const sent=bridge.pending(10),aReview=review(a),bName=heading.textContent;
 const keys={[a]:sent.keys[a]};
 Object.defineProperty(win.navigator,'locks',{value:{request:async(_,update)=>update()}});
 bridge.begin(keys);await bridge.settle([{contactId:a,state:'saved'}],keys);
 choice('neighbors').click();$('quick-skip').click();
 const cName=heading.textContent,progress=$('quick-progress').textContent;
 const swipe=(endX,endY)=>{
   for(const [type,x,y] of [['pointerdown',15,100],['pointerup',endX,endY]])
     heading.dispatchEvent(new win.PointerEvent(type,{pointerType:'touch',pointerId:1,isPrimary:true,clientX:x,clientY:y,bubbles:true}));
 };
 swipe(100,200);
 const ignoresVertical=heading.textContent===cName;
 swipe(100,106);
 const restoresSkipped=heading.textContent===bName&&pressed(choice('neighbors'))&&skip(b)==='1'&&primary.textContent==='Next';
 key('ArrowLeft',$('quick-filter'));
 const leavesSearchAlone=heading.textContent===bName;
 key('ArrowLeft');
 const restoresDone=heading.textContent===aName&&pressed(choice('westside'))&&pressed($('quick-faith'))===faith&&
   doc.activeElement===heading&&previous.disabled&&aReview?.startsWith('done:');
 key('Enter');primary.click();
 const unchanged=heading.textContent===cName&&$('quick-progress').textContent===progress&&
   review(a)===aReview&&skip(b)==='1'&&bridge.pending(10)===null;
 previous.click();
 $('quick-faith').click();
 const showsDone=primary.textContent==='Done';
 primary.click();
 const pending=bridge.pending(10);
 const editedSkipped=heading.textContent===cName&&skip(b)===null&&pending?.body.changes.length===1&&
   pending.body.changes[0].contactId===b&&pending.body.changes[0].after.join()==='Neighbors';
 key('z');
 const undoEditKeepsPosition=heading.textContent===bName&&skip(b)==='1'&&primary.textContent==='Done';
 key('z');
 const undoRestoresNext=primary.textContent==='Next';
 previous.click();
 choice('neighbors').click();primary.click();
 const updated=bridge.pending(10);
 const editedDone=heading.textContent===bName&&updated?.body.changes.length===1&&
   updated.body.changes[0].contactId===a&&updated.body.changes[0].before.join()==='Westside'&&
   updated.body.changes[0].after.join()==='Westside,Neighbors';
 primary.click();$('quick-stop').click();previous.click();
 const fromRecap=heading.textContent===cName&&primary.textContent==='Next';
 primary.click();
 finishBrowserCheck({firstDisabled,ignoresVertical,restoresSkipped,leavesSearchAlone,restoresDone,unchanged,showsDone,
   editedSkipped,undoEditKeepsPosition,undoRestoresNext,editedDone,fromRecap,returnsToRecap:!$('quick-recap').hidden});
};
frame.src=${JSON.stringify(pathToFileURL(triage).href + '#quick-tag')};document.body.append(frame);`);
});

test('Quick tag retries a historical Done without moving the person on screen', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-tag-history-retry-'), triage = path.join(folder, 'triage.html');
  const snapshot = project(withStatus(sheet(['', '', '', '']), []));
  fs.writeFileSync(triage, renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Westside'] }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
 const win=frame.contentWindow,doc=win.document,$=id=>doc.getElementById(id),storage=win.localStorage;
 const name=()=>$('quick-name').textContent,primary=$('quick-done'),previous=$('quick-previous');
 const scope=JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-b']);
 const review='heartbeat.friendshipTagReview.v1:'+scope,skip='heartbeat.friendshipTagSkip.v1:'+scope;
 const first=name();
 $('quick-skip').click();const second=name();$('quick-skip').click();const frontier=name();
 previous.click();$('quick-chips').querySelector('[data-quick-tag="westside"]').click();
 const write=win.Storage.prototype.setItem;
 win.Storage.prototype.setItem=function(key,value){
   if(key===review)throw new win.DOMException('Fixture quota','QuotaExceededError');
   return write.call(this,key,value);
 };
 primary.click();
 const staysOnFailure=name()===second&&storage.getItem(skip)==='1'&&!$('quick-retry').hidden;
 previous.click();win.Storage.prototype.setItem=write;$('quick-retry').click();
 const revision=storage.getItem(review);
 const staysOnRetry=name()===first&&revision?.startsWith('done:')&&storage.getItem(skip)===null&&$('quick-notice').hidden;
 primary.click();
 const resumedHistory=name()===second&&primary.textContent==='Next';
 primary.click();
 const reachesFrontier=name()===frontier&&storage.getItem(review)===revision;
 $('quick-undo').click();
 finishBrowserCheck({staysOnFailure,staysOnRetry,resumedHistory,reachesFrontier,
   undoRestoresSkip:name()===second&&storage.getItem(skip)==='1'&&primary.textContent==='Done'});
};
frame.src=${JSON.stringify(pathToFileURL(triage).href + '#quick-tag')};document.body.append(frame);`);
});

test('Quick tag retries a prior round without changing the current round history', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-tag-round-retry-'), triage = path.join(folder, 'triage.html');
  const snapshot = project(withStatus(sheet(['', '', '', '']), []));
  fs.writeFileSync(triage, renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Westside'] }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');
frame.onload=async()=>{
 const win=frame.contentWindow,doc=win.document,$=id=>doc.getElementById(id),storage=win.localStorage;
 const name=()=>$('quick-name').textContent,primary=$('quick-done'),previous=$('quick-previous'),retry=$('quick-retry');
 const key=(kind,id)=>'heartbeat.friendshipTag'+kind+'.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
 const a='contact-a',b='contact-b',aReview=key('Review',a),bReview=key('Review',b),bSkip=key('Skip',b);
 const reset=()=>$('quick-round').dispatchEvent(new win.Event('change'));
 const remove=win.Storage.prototype.removeItem,write=win.Storage.prototype.setItem;
 const first=name();
 primary.click();const second=name();
 win.Storage.prototype.removeItem=function(k){
   if(k===aReview)throw new win.DOMException('Fixture quota','QuotaExceededError');
   return remove.call(this,k);
 };
 $('quick-undo').click();
 const failedUndo=!retry.hidden&&storage.getItem(aReview)?.startsWith('done:');
 reset();$('quick-skip').click();const frontier=name();
 win.Storage.prototype.removeItem=remove;retry.click();await Promise.resolve();
 const restoredFirst=storage.getItem(aReview)===null&&name()===frontier;
 previous.click();
 const keptNewSkip=name()===second&&primary.textContent==='Next'&&storage.getItem(bSkip)==='1';
 $('quick-chips').querySelector('[data-quick-tag="westside"]').click();
 win.Storage.prototype.setItem=function(k,v){
   if(k===bReview&&v.startsWith('done:'))throw new win.DOMException('Fixture quota','QuotaExceededError');
   return write.call(this,k,v);
 };
 primary.click();
 const failedDone=name()===second&&!retry.hidden&&storage.getItem(bSkip)==='1';
 reset();const returnedFirst=name()===first;$('quick-skip').click();
 win.Storage.prototype.setItem=write;retry.click();await Promise.resolve();
 const finishedPriorDone=name()===frontier&&retry.hidden&&storage.getItem(bSkip)===null&&
   storage.getItem(bReview)?.startsWith('done:')&&
   win.heartbeatTriageSyncBridge.pending(10)?.body.changes.some(row=>row.contactId===b&&row.after.join()==='Westside');
 previous.click();
 const keptCurrentHistory=name()===first&&primary.textContent==='Next';
 primary.click();
 finishBrowserCheck({failedUndo,restoredFirst,keptNewSkip,failedDone,returnedFirst,finishedPriorDone,keptCurrentHistory,
   backAtFrontier:name()===frontier});
};
frame.src=${JSON.stringify(pathToFileURL(triage).href + '#quick-tag')};document.body.append(frame);`);
});

test('Quick tag can undo an edit to a Done card and then undo the original Done', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-tag-previous-undo-'), triage = path.join(folder, 'triage.html');
  const snapshot = project(withStatus(sheet(['', '', '', '']), []));
  fs.writeFileSync(triage, renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Westside'] }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
 const win=frame.contentWindow,doc=win.document,$=id=>doc.getElementById(id),storage=win.localStorage;
 const name=$('quick-name').textContent,primary=$('quick-done'),undo=$('quick-undo');
 const key='heartbeat.friendshipTagReview.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-a']);
 const tag=()=>$('quick-chips').querySelector('[data-quick-tag="westside"]');
 const editAndUndo=()=>{
   primary.click();
   const revision=storage.getItem(key);
   $('quick-previous').click();
   tag().click();
   undo.click();
   const restored=storage.getItem(key);
   return revision?.startsWith('done:')&&restored?.startsWith('done:')&&restored!==revision&&
     tag().getAttribute('aria-pressed')==='false'&&primary.textContent==='Next';
 };
 const undoEditRestoresDone=editAndUndo();
 undo.click();
 const undoDoneReturnsToFirst=storage.getItem(key)===null&&$('quick-name').textContent===name&&
   $('quick-previous').disabled&&primary.textContent==='Done';
 const restoresAgain=editAndUndo();
 const external='done:1-2-3-4';
 storage.setItem(key,external);
 undo.click();
 const preservesExternalReview=storage.getItem(key)===external;
 finishBrowserCheck({undoEditRestoresDone,undoDoneReturnsToFirst,restoresAgain,preservesExternalReview});
};
frame.src=${JSON.stringify(pathToFileURL(triage).href + '#quick-tag')};document.body.append(frame);`);
});

test('Quick tag leaves a newer skip intact when Undo of Done is rejected', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-tag-skip-undo-'), triage = path.join(folder, 'triage.html');
  const snapshot = project(withStatus(sheet(['', '', '', '']), []));
  fs.writeFileSync(triage, renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Westside'] }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
 const win=frame.contentWindow,doc=win.document,$=id=>doc.getElementById(id),storage=win.localStorage;
 const scope=JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-a']);
 const review='heartbeat.friendshipTagReview.v1:'+scope,skip='heartbeat.friendshipTagSkip.v1:'+scope;
 $('quick-skip').click();$('quick-previous').click();
 $('quick-chips').querySelector('[data-quick-tag="westside"]').click();$('quick-done').click();
 const next=$('quick-name').textContent;
 const completed=storage.getItem(review)?.startsWith('done:')&&storage.getItem(skip)===null&&next==='Ben Fixture';
 // Another page reopened and skipped the same contact without touching its draft.
 storage.setItem(review,'reopened');storage.setItem(skip,'1');
 $('quick-undo').click();
 finishBrowserCheck({completed,preservesNewerChoices:storage.getItem(review)==='reopened'&&storage.getItem(skip)==='1',
   preservesPosition:$('quick-name').textContent===next});
};
frame.src=${JSON.stringify(pathToFileURL(triage).href + '#quick-tag')};document.body.append(frame);`);
});

test('Quick tag waits for review of Christian defaults when picking or repeating tags', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-tag-default-synthetic-'), triage = path.join(folder, 'triage.html');
  const snapshot = project(withStatus(sheet(['', '', '', '']), []));
  fs.writeFileSync(triage, renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Westside'],
    friendshipTagRules: { christianDefaultTags: ['Westside'], retiredTags: [] } }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
 const win=frame.contentWindow,doc=win.document,$=id=>doc.getElementById(id);
 let queued=false;
 const timeout=win.setTimeout.bind(win);
 win.setTimeout=(fn,ms,...args)=>ms===600?(queued=true,-1):timeout(fn,ms,...args);
 const completed=id=>!!win.heartbeatFriendshipTagChanges().completedContactIds?.includes(id);
 $('quick-chips').querySelector('button').click();
 const pickWaits=!queued&&$('quick-faith').getAttribute('aria-pressed')==='true'&&!completed('contact-a');
 $('quick-done').click();
 $('quick-repeat').click();
 const repeatWaits=completed('contact-a')&&$('quick-name').textContent==='Ben Fixture'&&
   $('quick-faith').getAttribute('aria-pressed')==='true'&&!completed('contact-b');
 $('quick-repeat').click();
 const existingDefaultWaits=$('quick-name').textContent==='Ben Fixture'&&!completed('contact-b');
 $('quick-done').click();
 const c='contact-c',scope=JSON.stringify(['synthetic-tag-sheet',"Friends' tab",c]);
 const repeatAvailable=!$('quick-repeat').disabled;
 win.localStorage.setItem('heartbeat.friendshipTagSkip.v1:'+scope,'1');
 $('quick-repeat').click();
 const persistedSkipBlocksRepeat=repeatAvailable&&!completed(c)&&
   win.localStorage.getItem('heartbeat.friendshipTagDraft.v1:'+scope)===null&&
   $('quick-message').textContent==='Skipped on another page.';
 finishBrowserCheck({pickWaits,repeatWaits,existingDefaultWaits,explicitDoneCompletes:completed('contact-b'),persistedSkipBlocksRepeat});
};
frame.src=${JSON.stringify(pathToFileURL(triage).href + '#quick-tag')};
document.body.append(frame);`);
});

test('Quick tag recognition card shows contact details, skips like triage and reports Sheet saving after Done', t => {
  const value = sheet(['', '["Choir"]', '', '']);
  value.tabs.push({ title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['fixture', 'Fixture household']] });
  value.tabs[0].values[1][7] = value.tabs[0].values[2][7] = 'fixture';
  const snapshot = project(value), [ada, ben] = snapshot.contacts;
  const graph = connectionModel({ observations: null, contacts: snapshot.contacts });
  for (const contact of [ada, ben]) graph.nodes.push({
    id: contact.id, label: contact.displayName, sheetContactKey: contact.sourceKey, initials: 'F', kind: 'group',
    ring: 'unknown', ringLabel: '', lastActivity: null, lastNote: '', platforms: ['whatsapp'], platformLabels: ['WhatsApp'],
    chats: [], photo: null, identityNote: 'Synthetic exact link'
  });
  graph.chats.push({ id: 'unnamed-fixture', platform: 'whatsapp', kind: 'group', label: 'Ada, Ben', members: [ada.id, ben.id],
    latest: '2026-10-01T12:00:00Z', asOf: '2026-12-01' });
  for (let i = 1; i <= 6; i++) graph.chats.push({ id: `chat-${i}`, platform: 'whatsapp', kind: 'group', label: `Chat ${i}`,
    members: i === 1 ? [ada.id, ben.id] : [ada.id], latest: `2026-11-0${i}T12:00:00Z`, asOf: '2026-12-01' });
  graph.namedGroupChats = new Set(Array.from({ length: 6 }, (_, i) => `chat-${i + 1}`));
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const activity = new Map([['contact-a', { source: 'Messages', group: false, days: 2, day: '2026-11-30', asOf: '2026-12-01' }]]);
  const html = renderTriagePage({ snapshot, observations: null, graph, triageActivityByContact: activity,
    friendshipTagCatalogue: ['Choir', 'Westside'], photoFor: key => key === ada.sourceKey ? photo : undefined });
  const data = tagData(html), card = (id: string) => data.contacts.find((person: { id: string }) => person.id === id);
  assert.deepEqual(card('contact-a').shared.map((i: number) => data.sharedChats[i][0]), ['Chat 6', 'Chat 5', 'Chat 4', 'Chat 3', 'Chat 2']);
  assert.equal(card('contact-a').sharedMore, 2);
  assert.deepEqual(card('contact-a').platforms, ['WhatsApp']);
  assert.equal(card('contact-a').photo, photo);
  assert.equal(card('contact-b').photo, undefined);
  assert.deepEqual([card('contact-a').household, card('contact-b').household, data.households.fixture], ['fixture', 'fixture', 'Fixture household']);
  assert.deepEqual(card('contact-b').saved.at(-1),
    { type: 'phone', value: '+15550000002', links: [{ label: 'Text', href: 'sms:+15550000002' }, { label: 'Call', href: 'tel:+15550000002' }] });
  assert.ok(!data.sharedChats.some(([name]: string[]) => name === 'Ada, Ben'), 'unnamed group chats are counted, not named');

  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'quick-tag-recognition-synthetic-'), triage = path.join(folder, 'triage.html');
  fs.writeFileSync(triage, html);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:797px;height:1200px';
const checks={};
frame.onload=async()=>{
 const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),storage=win.localStorage;
 storage.clear();
 const name=()=>$('quick-name').textContent,click=id=>$(id).click();
 const key=k=>$('quick-name').dispatchEvent(new win.KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
 const go=action=>new Promise(resolve=>{win.addEventListener('hashchange',resolve,{once:true});action();});
 const skip=id=>storage.getItem('heartbeat.friendshipTagSkip.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]));
 const fits=()=>doc.documentElement.scrollWidth<=doc.documentElement.clientWidth&&
   [...$('quick-tag').querySelectorAll('a,button,select')].filter(e=>e.getClientRects().length)
     .every(e=>e.getBoundingClientRect().height>=44&&e.getBoundingClientRect().right<=doc.documentElement.clientWidth);
 await go(()=>click('tag-quick-link'));
 const contact=$('quick-contact'),email=contact.querySelector('a[href="mailto:ada@example.invalid"]');
 const values=[...contact.querySelectorAll('.ci-value')];
 checks.portrait=name()==='Ada Fixture'&&$('quick-avatar').textContent==='AF'&&$('quick-avatar').querySelector('img')?.src===${JSON.stringify(photo)};
 checks.emailAction=!!email&&email.getAttribute('aria-label')==='Email Ada Fixture (ada@example.invalid)'&&!!email.querySelector('svg')&&
   !email.textContent.trim();
 checks.contactValuesVisible=values.map(value=>value.textContent).join('|')===${JSON.stringify(ada.addresses.map(a => a.value).join('|'))}&&
   values.every(value=>value.title===value.textContent&&value.getClientRects().length>0)&&
   contact.querySelectorAll('[data-contact-copy]').length===values.length&&
   contact.compareDocumentPosition($('quick-name'))===doc.DOCUMENT_POSITION_PRECEDING;
 let copied=null;
 Object.defineProperty(win.navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text;}}});
 const copy=contact.querySelector('[data-contact-copy="ada@example.invalid"]');
 copy.click();await new Promise(resolve=>setTimeout(resolve,50));
 checks.copyConfirms=copied==='ada@example.invalid'&&contact.querySelector('.ci-toast')?.textContent==='Copied'&&
   contact.querySelector('[role=status]').textContent==='Copied'&&copy.getAttribute('aria-label')==='Copy ada@example.invalid';
 checks.lastContact=$('quick-activity').textContent==='Contacted Nov 30 on Messages';
 const chats=$('quick-chats'),chatSummary=chats.querySelector('summary');
 checks.chatsCollapsed=!chats.open&&chatSummary.textContent==='In 7 group chats';
 chatSummary.click();
 checks.chatsExpand=chats.open&&[...chats.querySelectorAll('li')].map(li=>li.textContent).join('|')===
   'Chat 6 (WhatsApp)|Chat 5 (WhatsApp)|Chat 4 (WhatsApp)|Chat 3 (WhatsApp)|Chat 2 (WhatsApp)|2 more group chats';
 const help=$('quick-help');help.querySelector('summary').click();
 checks.shortcutsHelp=help.open&&help.textContent.includes('Z: undo');
 key('Escape');checks.helpClosesWithEscape=!help.open&&doc.activeElement===help.querySelector('summary');
 click('quick-faith');checks.flagOn=$('quick-faith').getAttribute('aria-pressed')==='true'&&$('quick-faith').title.includes(' on ');
 click('quick-faith');checks.flagOff=$('quick-faith').getAttribute('aria-pressed')==='false'&&$('quick-faith').title.includes(' off ');
 checks.width797=fits();frame.style.width='320px';checks.width320=fits();frame.style.width='797px';
 click('quick-skip');
 checks.skipButtonAdvances=name()==='Cy <b>Fixture</b>'&&skip('contact-a')==='1'&&!$('quick-chats')&&!$('quick-contact').querySelector('[data-contact-kind]');
 checks.noTags=$('quick-tag-line').textContent==='No tags chosen'&&$('quick-accept').hidden;
 key('z');checks.undoRestoresCard=name()==='Ada Fixture'&&skip('contact-a')===null;
 $('tag-sync-banner').dataset.state='ready';
 key('1');checks.chosenOnly=$('quick-tag-line').textContent==='Tags: Choir'&&
   $('quick-chips').querySelector('[aria-pressed="true"] svg')!==null;
 key('Enter');
 const bridge=win.heartbeatTriageSyncBridge,pending=bridge.pending(10),keys={'contact-a':pending.keys['contact-a']};
 bridge.begin(keys);bridge.status(['contact-a'],'waiting-for-approval','Saving');
 checks.doneWaiting=name()==='Cy <b>Fixture</b>'&&$('quick-notice').hidden;
 Object.defineProperty(win.navigator,'locks',{value:{request:async(_,update)=>update()}});
 await bridge.settle([{contactId:'contact-a',state:'saved'}],keys);
 checks.doneSaved=$('quick-notice').hidden&&$('quick-message').textContent==='';
 key('s');checks.skipShortcut=$('quick-card').hidden&&skip('contact-c')==='1';
 await go(()=>$('tag-all-tab').click());
 click('tag-queue-skipped');
 checks.underSkipped=[...$('tag-page').children].map(li=>li.dataset.contactId).join()==='contact-c';
 click('tag-queue-all');
 const ben=[...$('tag-page').children].find(li=>li.dataset.contactId==='contact-b');
 checks.triageCardChats=ben?.querySelector('.tag-shared')?.textContent==='Group chats: Chat 1 (WhatsApp) +1 more';
 await go(()=>click('tag-quick-link'));
 click('quick-undo');checks.undoAfterTriage=name()==='Cy <b>Fixture</b>'&&skip('contact-c')===null&&!$('quick-card').hidden;
 finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);`);
});

test('Tag household too offers the same tag to the rest of the household, only on confirmation and with Undo', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const value = sheet(['', '["Choir"]', '', '']);
  value.tabs.push({ title: HOUSEHOLDS_TAB, values: [['household_id', 'label'], ['fixture', 'Fixture household']] });
  value.tabs[0].values[1][7] = value.tabs[0].values[2][7] = value.tabs[0].values[4][7] = 'fixture';
  const folder = tempFolder(t, 'household-tag-synthetic-'), triage = path.join(folder, 'triage.html');
  fs.writeFileSync(triage, renderTriagePage({ snapshot: project(value), observations: null, friendshipTagCatalogue: [
    'Choir', 'Westside', ...Array.from({ length: 16 }, (_, i) => `Fixture tag ${i + 3}`)
  ] }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:797px;height:1200px';
const checks={};
frame.onload=async()=>{
 const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),storage=win.localStorage;
 storage.clear();
 const draft=id=>JSON.parse(storage.getItem('heartbeat.friendshipTagDraft.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]))||'null')?.tags??null;
 const press=(target,k)=>target.dispatchEvent(new win.KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
 const pick=id=>[...$('tag-page').children].find(li=>li.dataset.contactId===id).querySelector('.tag-pick');
 const offer=id=>$(id).hidden?'':$(id).textContent;
 const go=action=>new Promise(resolve=>{win.addEventListener('hashchange',resolve,{once:true});action();});
 press(pick('contact-a'),'1');
 checks.triageOffer=offer('tag-household').startsWith('Tag household too? Add Choir for Cy <b>Fixture</b>.')&&
   offer('tag-household').includes('Already tagged, skipped: Ben Fixture')&&draft('contact-c')===null;
 press(pick('contact-a'),'h');
 checks.triageTagged=draft('contact-c')?.join()==='Choir'&&$('tag-household').hidden&&!$('tag-toast').hidden&&
   $('tag-status').textContent.includes('Tagged Cy <b>Fixture</b> with Choir')&&$('tag-status').textContent.includes('Already tagged, skipped: Ben Fixture');
 $('tag-toast-undo').click();
 checks.triageUndo=draft('contact-c')===null&&draft('contact-a')?.join()==='Choir';
 press(pick('contact-a'),'2');
 const dismiss=[...$('tag-household').querySelectorAll('button')].find(b=>b.textContent==='No thanks');
 dismiss.click();press(pick('contact-a'),'h');
 checks.triageDismiss=$('tag-household').hidden&&draft('contact-b')===null&&draft('contact-c')===null;
 press(pick('contact-a'),'1');press(pick('contact-a'),'2');
 checks.triageCleared=draft('contact-a')===null&&$('tag-household').hidden;
 await go(()=>$('tag-quick-link').click());
 $('tag-sync-banner').dataset.state='ready';
 const key=k=>press($('quick-name'),k),name=()=>$('quick-name').textContent;
 frame.style.width='320px';frame.style.height='600px';
 const choir=()=>$('quick-chips').querySelector('[data-quick-tag="choir"]');
 choir().click();
 checks.quickOffer=name()==='Ada Fixture'&&offer('quick-household-offer').startsWith('Tag household too? Add Choir for Cy <b>Fixture</b>.')&&
   offer('quick-household-offer').includes('Already tagged, skipped: Ben Fixture')&&draft('contact-c')===null;
 $('quick-household-offer').querySelector('[data-role="household-dismiss"]').click();
 checks.quickDismissStays=name()==='Ada Fixture'&&$('quick-household-offer').hidden&&draft('contact-c')===null&&
   !win.heartbeatFriendshipTagChanges().completedContactIds?.includes('contact-a');
 choir().click();choir().click();
 $('quick-household-offer').querySelector('[data-role="household-tag"]').click();
 checks.quickTagged=name()==='Ada Fixture'&&draft('contact-c')?.join()==='Choir'&&$('quick-household-offer').hidden&&
   $('quick-notice').hidden;
 key('z');checks.quickUndo=name()==='Ada Fixture'&&draft('contact-c')===null&&draft('contact-a')?.join()==='Choir';
 key('h');checks.offerEndsAfterUndo=draft('contact-c')===null;
 key('2');key('s');
 checks.skipClearsOffer=name()==='Cy <b>Fixture</b>'&&$('quick-household-offer').hidden&&draft('contact-c')===null&&draft('contact-b')===null;
 key('z');key('2');key('1');key('1');key('h');key('Enter');
 const bridge=win.heartbeatTriageSyncBridge,queued=()=>Object.keys(bridge.pending(10)?.keys??{}).sort().join();
 checks.doneQueuesOnlyDone=name()==='Cy <b>Fixture</b>'&&queued()==='contact-a'&&draft('contact-c')?.join()==='Choir'&&
   $('quick-chips').querySelector('[aria-pressed="true"]')?.dataset.quickTag==='choir';
 key('Enter');checks.memberQueuesOnDone=queued()==='contact-a,contact-c';
 await go(()=>$('tag-all-tab').click());
 $('tag-queue-all').click();press(pick('contact-b'),'2');
 checks.doneSkippedNotClaimedTagged=offer('tag-household').startsWith('No one else in this household to tag with Westside.')&&
   offer('tag-household').includes('Done, skipped (reopen to change): Ada Fixture, Cy <b>Fixture</b>')&&
   !$('tag-household').querySelector('[data-role="household-tag"]');
 finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);`);
});

test('browser triage keeps drafts across reload, adopts applied values and flags Sheet conflicts', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-triage-synthetic-');
  const first = path.join(folder, 'first.html'), second = path.join(folder, 'second.html'), older = path.join(folder, 'older.html'),
    harness = path.join(folder, 'browser.html');
  fs.writeFileSync(first, renderTriagePage({ snapshot: project(sheet(['["<i>Choir</i>"]', '', '', ''])), observations: null }));
  // A rebuilt snapshot read after the edits shows Ben's draft applied and Cy's Sheet value changed underneath a draft;
  // an older snapshot with the same values cannot prove the draft reached the Sheet.
  const rebuilt = (retrievedAt: string) => { const value = sheet(['["<i>Choir</i>"]', '["Work","Typed only"]', '', '["Gym"]']);
    value.retrievedAt = retrievedAt; return renderTriagePage({ snapshot: project(value), observations: null }); };
  fs.writeFileSync(second, rebuilt('2099-01-01T00:00:00.000Z'));
  fs.writeFileSync(older, rebuilt('2001-01-01T00:00:00.000Z'));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:375px;height:1000px';
let phase=0;const checks={};
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
const tags=id=>[...$(id).querySelectorAll('.tag span')].map(el=>el.textContent);
const choice=text=>[...$('tag-choices').querySelectorAll('button')].find(b=>b.textContent===text);
if(phase===0){
win.localStorage.clear();
$('tag-details').open=true;
checks.queue=$('tag-contact').textContent==='Ben Fixture'&&$('tag-queue-uncategorized').getAttribute('aria-pressed')==='true'&&
  $('tag-progress-text').textContent.startsWith('1 of 3 contacts with tags');
checks.safeText=choice('<i>Choir</i>')!==undefined&&!$('tag-choices').querySelector('i');
$('tag-new').value='  Work  ';$('tag-new').dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
checks.added=tags('tag-draft').join()==='Work'&&tags('tag-applied').length===0&&$('tag-state').textContent==='Not yet in the Sheet.'&&
  choice('Work').getAttribute('aria-pressed')==='true';
$('tag-new').value='Typed only';$('tag-save').click();
checks.next=$('tag-contact').textContent==='Cy <b>Fixture</b>'&&$('tag-new').value===''&&!$('tag-contact').querySelector('b')&&doc.activeElement===$('tag-contact')&&
  $('tag-status').textContent==='Not yet in the Sheet.';
choice('Work').click();$('tag-new').value='work';$('tag-add').click();
checks.dedupe=tags('tag-draft').join()==='Work'&&$('tag-status').textContent.includes('already has');
$('tag-new').value='Typed';$('tag-skip').click();$('tag-prev').click();
checks.skipClears=$('tag-new').value===''&&!tags('tag-draft').includes('Typed');
$('tag-skip').click();
checks.empty=$('tag-card').hidden&&!$('tag-empty').hidden&&$('tag-empty-text').textContent.includes('No uncategorized contacts left');
const exported=win.heartbeatFriendshipTagChanges();
checks.changes=exported.kind==='friendship-tag-changes'&&exported.idColumn==='Contact ID'&&exported.selectedTab==="Friends' tab"&&
  JSON.stringify(exported.changes)==='[{"contactId":"contact-b","before":[],"after":["Work","Typed only"]},{"contactId":"contact-c","before":[],"after":["Work"]}]';
phase=1;win.location.reload();return;}
if(phase===1){
checks.persisted=$('tag-pending-count').textContent==='2'&&$('tag-card').hidden&&
  win.localStorage.getItem('heartbeat.friendshipTagSkip.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-c']))==='1';
$('tag-queue-drafts').click();
checks.draftView=$('tag-contact').textContent==='Ben Fixture'&&tags('tag-draft').join()==='Work,Typed only'&&tags('tag-applied').length===0;
phase=2;frame.src=${JSON.stringify(pathToFileURL(older).href)};return;}
if(phase===2){
$('tag-queue-drafts').click();
checks.olderKeeps=$('tag-contact').textContent==='Ben Fixture'&&$('tag-state').textContent.includes('change not confirmed')&&
  !$('tag-status').textContent.includes('cleared')&&JSON.stringify(win.heartbeatFriendshipTagChanges().changes.map(c=>c.contactId))==='[]';
phase=3;frame.src=${JSON.stringify(pathToFileURL(second).href)};return;}
checks.adopted=$('tag-status').textContent.includes('1 change confirmed in the Sheet')&&$('tag-pending-count').textContent==='0';
$('tag-queue-drafts').click();
checks.conflict=$('tag-contact').textContent==='Cy <b>Fixture</b>'&&$('tag-state').textContent.includes('differs from the Sheet')&&!$('tag-keep').hidden&&
  win.heartbeatFriendshipTagChanges().changes.length===0;
$('tag-keep').click();
checks.kept=JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"contact-c","before":["Gym"],"after":["Work"]}]';
$('tag-revert').click();
checks.discarded=win.heartbeatFriendshipTagChanges().changes.length===0&&tags('tag-draft').join()==='Gym';
checks.fits=[$('friendship-tags'),...$('friendship-tags').querySelectorAll('*')].every(el=>el.getBoundingClientRect().right<=376);
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(first).href)};document.body.append(frame);
`);
});

test('browser triage keeps focus on reusable tags, tolerates prototype-like IDs and never reports failed writes as saved', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-unsaved-synthetic-');
  const page = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  const value = sheet(['["Choir"]', '', '', '']);
  value.tabs[0].values[2][0] = 'constructor';
  fs.writeFileSync(page, renderTriagePage({ snapshot: project(value), observations: null }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
const checks={};
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
const choice=text=>[...$('tag-choices').querySelectorAll('button')].find(b=>b.textContent===text);
$('tag-details').open=true;
checks.constructorId=$('tag-contact').textContent==='Ben Fixture'&&$('tag-contact-detail').textContent.includes('constructor');
choice('Choir').focus();choice('Choir').click();
checks.focus=doc.activeElement===choice('Choir')&&choice('Choir').getAttribute('aria-pressed')==='true';
const setItem=win.Storage.prototype.setItem;win.Storage.prototype.setItem=function(){throw new Error('quota');};
$('tag-new').value='Work';$('tag-add').click();
checks.unsaved=$('tag-state').textContent.startsWith('Not saved')&&$('tag-status').textContent.includes('Could not save')&&
  $('tag-progress-details').textContent.includes('1 not saved');
$('tag-save').click();
checks.noFalseSuccess=$('tag-state').textContent.startsWith('Not saved')&&$('tag-contact').textContent==='Ben Fixture';
checks.exportable=JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"constructor","before":[],"after":["Choir","Work"]}]';
win.Storage.prototype.setItem=setItem;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
`);
});

test('browser Sheet sync sends only tag and status drafts, keeps conflicts unwritten and remembers read-back saves', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-sync-synthetic-');
  const page = path.join(folder, 'triage.html'), rebuilt = path.join(folder, 'rebuilt.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(page, renderTriagePage({ snapshot: project(sheet(['["Choir"]', '', '', ''])), observations: null }));
  const newer = withStatus(sheet(['["Choir"]', '["Work","Later"]', '', '']), [false, true]);
  newer.retrievedAt = '2026-12-02T12:00:00.000Z';
  fs.writeFileSync(rebuilt, renderTriagePage({ snapshot: project(newer), observations: null }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0;const checks={};
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),bridge=win.heartbeatTriageSyncBridge;
Object.defineProperty(win.navigator,'locks',{value:{request:async(_,update)=>update()}});
const button=text=>[...doc.querySelectorAll('button')].find(b=>b.textContent===text);
const contactControl=(role,id='contact-b')=>doc.querySelector('[data-contact-id="'+id+'"] [data-role="'+role+'"]');
if(phase===0){
win.localStorage.clear();
win.Date.now=()=>Date.parse('2026-12-02T11:59:00.000Z');
checks.banner=!$('tag-sync-banner').hidden&&$('tag-sync-banner').dataset.state==='absent'&&
  $('tag-sync-start').querySelector('a')?.textContent==='Sheet setup guide';
const hasOneSheetNotice=()=>doc.querySelector('[data-tag-sheet-mode]').textContent==='Using saved Sheet'&&
  doc.body.innerText.split('Using saved Sheet').length===2;
checks.singleSheetNotice=hasOneSheetNotice();
const menu=doc.querySelector('.app-menu');menu.click();
checks.singleSheetNoticeWithNavOpen=menu.getAttribute('aria-expanded')==='true'&&hasOneSheetNotice();
menu.click();
checks.tagged=$('tag-progress-text').textContent.includes('1 tagged in the Sheet');
$('tag-new').value='Work';$('tag-add').click();
const next=bridge.pending(10);
checks.pending=next!==null&&JSON.stringify(next.body.changes)==='[{"contactId":"contact-b","before":[],"after":["Work"]}]'&&
  next.body.spreadsheetId==='synthetic-tag-sheet'&&Object.keys(next.keys).join()==='contact-b';
bridge.status(['contact-b'],'pending','Pending: the Sheet helper is not running');
checks.pendingText=$('tag-state').textContent.startsWith('Pending: the Sheet helper');
bridge.begin(next.keys);
bridge.settle([{contactId:'contact-b',state:'conflict',message:'Check the receipt.',requiresReview:true}],next.keys);
checks.unverifiedEligible=$('tag-state').textContent.startsWith('Conflict: Check the receipt.')&&
  bridge.pending(10)?.body.changes[0]?.verifyOnly===true&&!bridge.begin(next.keys)&&bridge.begin(next.keys,['contact-b']);
bridge.settle([{contactId:'contact-b',state:'conflict',message:'The Sheet changed since this draft.',
  current:{tags:['Gym'],christianStatus:false,christianStatusNative:false}}],next.keys);
checks.conflict=$('tag-state').textContent.startsWith('Conflict')&&bridge.pending(10)===null&&
  button('Keep my draft')!==undefined&&button('Use Sheet value')!==undefined;
button('Keep my draft').click();
await new Promise(resolve=>setTimeout(resolve,0));
const kept=bridge.pending(10);
checks.kept=kept!==null&&JSON.stringify(kept.body.changes)==='[{"contactId":"contact-b","before":["Gym"],"after":["Work"]}]';
bridge.begin(kept.keys);
$('tag-new').value='Later';$('tag-add').click();
checks.editsWaitForReadback=$('tag-status').textContent.includes('Wait for the Sheet save to be confirmed')&&
  win.heartbeatFriendshipTagChanges().changes[0]?.after.join()==='Work';
await bridge.settle([{contactId:'contact-b',state:'saved',message:'Saved'}],kept.keys);
$('tag-new').value='Later';$('tag-add').click();
const rest=bridge.pending(10);
checks.editUsesReadback=rest!==null&&JSON.stringify(rest.body.changes)==='[{"contactId":"contact-b","before":["Work"],"after":["Work","Later"]}]';
bridge.begin(rest.keys);
await bridge.settle([{contactId:'contact-b',state:'saved',message:'Saved'}],rest.keys);
checks.saved=bridge.pending(10)===null&&win.heartbeatFriendshipTagChanges().changes.length===0;
const contact=JSON.parse($('friendship-tag-data').textContent).contacts.find(person=>person.id==='contact-b');
$('tag-queue-all').click();
contactControl('faith').click();
checks.statusStaged=bridge.pending(10)===null;
contactControl('done').click();
const marked=bridge.pending(10);
bridge.begin(marked.keys);
await bridge.settle([{contactId:contact.id,state:'saved'}],marked.keys);
$('tag-undo').click();
const restorePerson=win.heartbeatChartPreferences.directoryChoice(contact.businessTag,contact.businessBasis).change(true);
const draftKey='heartbeat.friendshipStatusDraft.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",contact.id]);
$('tag-undo').click();
checks.excludedDraftUndoWaits=win.localStorage.getItem(draftKey)===null&&
  $('tag-status').textContent.includes('Restore this contact as not a business');
restorePerson();$('tag-undo').click();
const undoWrite=bridge.pending(10);
checks.restoredPersonCanUndo=undoWrite?.body.changes[0]?.christianStatus.after===false;
if(!undoWrite){finishBrowserCheck(checks);return;}
bridge.begin(undoWrite.keys);
bridge.settle([{contactId:contact.id,state:'retry',message:'Lost read-back.'}],undoWrite.keys);
bridge.begin(undoWrite.keys,['contact-b']);
bridge.settle([{contactId:contact.id,state:'conflict',message:'The Sheet status cell is blank.',
  current:{christianStatus:false,christianStatusNative:false}}],undoWrite.keys);
button('Use Sheet value').click();
await new Promise(resolve=>setTimeout(resolve,0));
checks.blankSheetValueAdopted=win.localStorage.getItem(draftKey)===null&&bridge.pending(10)===null&&
  contactControl('faith').checked===false;
phase=1;win.location.reload();return;}
if(phase===1){
checks.remembered=$('tag-progress-text').textContent.includes('2 tagged in the Sheet')&&$('tag-pending-count').textContent==='0';
$('tag-queue-all').click();
checks.blankSheetValueSurvivesReload=contactControl('faith').checked===false;
$('tag-queue-uncategorized').click();
$('tag-new').value='Extra';$('tag-add').click();
const extra=bridge.pending(10),held=extra&&Object.keys(extra.keys)[0];
const business=()=>doc.querySelector('[data-contact-id="'+held+'"] [data-role="business"]');
business().click();
contactControl('done',held).click();
checks.businessNotSent=!!held&&bridge.pending(10)===null;
$('tag-queue-done').click();contactControl('reopen',held).click();business().click();
const reopened=bridge.pending(10);
checks.unmarkingBusinessAllowsSync=reopened?.keys[held]&&bridge.begin(reopened.keys);
$('tag-undo').click();
checks.businessUndoWaitsForReadback=$('tag-status').textContent.includes('Wait for the Sheet save to be confirmed')&&
  $('tag-queue-businesses').querySelector('.tag-count').textContent==='0'&&!$('tag-undo').disabled;
bridge.settle([{contactId:held,state:'pending',notWritten:true,message:'Nothing was written.'}],reopened.keys);
$('tag-undo').click();
checks.businessUndoWorksAfterSettlement=$('tag-queue-businesses').querySelector('.tag-count').textContent==='1'&&
  bridge.pending(10)===null;
win.Date.now=()=>Date.parse('2026-12-02T11:59:30.000Z');
$('tag-queue-all').click();
contactControl('faith','contact-a').click();
contactControl('new').value='New tag';
contactControl('add').click();
checks.newChoicesNotSent=bridge.pending(10)===null;
contactControl('done','contact-a').click();
contactControl('done').click();
const mixed=bridge.pending(10),tagOnly=mixed?.body.changes.find(row=>row.contactId==='contact-b');
checks.tagOnlyReadback=tagOnly?.after.includes('New tag')&&!tagOnly.christianStatus&&bridge.begin(mixed.keys);
win.Date.now=()=>Date.parse('2026-12-02T12:01:00.000Z');
await bridge.settle([
  {contactId:'contact-a',state:'saved',observedAt:Date.parse('2026-12-02T11:59:45.000Z')},
  {contactId:'contact-b',state:'saved',observedAt:Date.parse('2026-12-02T12:00:30.000Z')}
],mixed.keys);
phase=2;frame.src=${JSON.stringify(pathToFileURL(rebuilt).href)};return;}
$('tag-queue-done').click();contactControl('reopen').click();
$('tag-queue-done').click();contactControl('reopen','contact-a').click();
checks.newTagKeepsNewerSheetStatus=contactControl('faith').checked===true&&
  contactControl('pick').closest('.tag-item').querySelector('.tag-card-summary').textContent.includes('New tag')&&bridge.pending(10)===null;
checks.delayedReadbackDoesNotOverrideSnapshot=contactControl('faith','contact-a').checked===false;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
`);
});

test('rebuilt triage waits for serialized Sheet read-back before reconciling an in-flight draft', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'sheet-verification-synthetic-');
  const pages = [
    withStatus(sheet(['', '', '', '']), [false, false]),
    withStatus(sheet(['["Unrelated"]', '["Third value"]', '', '']), [true, false]),
    withStatus(sheet(), ['christian', false]),
    withStatus(sheet(['["Unrelated"]', '', '', '']), [false, false]),
    withStatus(sheet(['["Unrelated"]', '["Latest value"]', '', '']), [true, false])
  ].map((value, index) => {
    if (index >= 2) value.retrievedAt = '2099-01-01T00:00:00.000Z';
    if (index === 4) value.retrievedAt = '2099-01-02T00:00:00.000Z';
    if (index === 3) value.tabs[0].values = value.tabs[0].values.map((row, i) =>
      [...row, i === 0 ? 'Business' : i === 2 ? true : '']);
    const file = path.join(folder, `triage-${index}.html`);
    fs.writeFileSync(file, renderTriagePage({ snapshot: project(value), observations: null, friendshipTagCatalogue: ['Westside'] }));
    return pathToFileURL(file).href;
  });
  runChecks(path.join(folder, 'browser.html'), `
const pages=${JSON.stringify(pages)},frame=document.createElement('iframe'),checks={};
let phase=0;
frame.onload=async()=>{
 const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
 const bridge=win.heartbeatTriageSyncBridge,a='contact-a',b='contact-b';
 Object.defineProperty(win.navigator,'locks',{value:{request:async(_,update)=>update()}});
 const card=(id,selector)=>doc.querySelector('[data-contact-id="'+id+'"] '+selector);
 const pending=id=>bridge.pending(10)?.body.changes.find(row=>row.contactId===id);
 const keyFor=(kind,id)=>'heartbeat.'+kind+'.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
 const verifying=id=>win.localStorage.getItem(keyFor('friendshipTagSheetPending',id))!==null;
 if(phase===0){
   card(a,'[data-role="faith"]').click();
   card(b,'[data-role="tag"]').click();
   card(b,'[data-role="faith"]').click();
   card(a,'[data-role="done"]').click();
   card(b,'[data-role="done"]').click();
   const batch=bridge.pending(10);
   checks.initialSubmissionDurable=bridge.begin(batch.keys);
   bridge.settle(batch.body.changes.map(({contactId})=>({contactId,state:'retry',message:'Lost read-back.'})),batch.keys);
   const key={[b]:bridge.pending(10).keys[b]};
   bridge.begin(key,[b]);
   bridge.settle([{contactId:b,state:'conflict',businessBlocked:true,message:'The Sheet now labels this a business.'}],key);
 }else if(phase===1){
   checks.staleMatchesDoNotConfirm=verifying(a)&&verifying(b);
 }else if(phase===2){
   checks.missingOrNonnativeValuesDoNotConfirm=verifying(a)&&verifying(b);
 }else if(phase===3){
   const faith=pending(a);
   checks.unrelatedTagsDoNotBlockFaith=faith?.christianStatus.after===true&&faith?.before.length===0&&
     faith?.after.length===0&&faith?.verifyOnly&&verifying(a);
   checks.newBusinessExcludedWhileGuarded=verifying(b)&&pending(b)===undefined;
   $('tag-queue-businesses').click();card(b,'[data-role="business"]').click();
   const restored=pending(b);
   checks.restoredBusinessVerifiesEvenWithUnchangedBaseline=verifying(b)&&restored?.verifyOnly===true&&restored?.notBusiness===true&&
     restored.before.length===0&&restored.christianStatus.before===false;
   $('tag-queue-drafts').click();card(b,'.tag-pick').click();
   const key={[b]:bridge.pending(10).keys[b]};
   checks.conflictOnlyRequestsReadback=pending(b)?.verifyOnly===true&&!bridge.begin(key)&&bridge.begin(key,[b]);
   $('tag-revert').click();
   checks.activeWriteCannotBeDiscarded=verifying(b)&&$('tag-status').textContent.includes('Wait for the Sheet save to be confirmed')&&
     $('tag-keep').hidden&&pending(b)?.verifyOnly===true;
   bridge.settle([{contactId:b,state:'conflict',message:'First Sheet read',current:{tags:['Stale value']}}],key);
   checks.noWriteUntilConflictResolved=verifying(b)&&pending(b)===undefined;
   phase++;win.location.reload();return;
 }else if(phase===4){
   $('tag-queue-drafts').click();
   const keep=card(b,'[data-role="sync-keep"]');
   checks.conflictStaysOnHoldAcrossReload=pending(b)===undefined&&!!keep;
   phase++;frame.src=pages[4];return;
 }else{
   win.Date.now=()=>Date.parse('2099-01-02T00:01:00.000Z');
   $('tag-queue-drafts').click();
   const refresh={[b]:bridge.pending(10).keys[b]};
   checks.newSnapshotCannotAdoptStaleConflict=!card(b,'[data-role="sync-discard"]')&&pending(b)?.verifyOnly===true&&bridge.begin(refresh,[b]);
   bridge.settle([{contactId:b,state:'retry',notWritten:true,message:'Sheet unavailable.'}],refresh);
   checks.refreshRetriesOnlyRead=pending(b)?.verifyOnly===true&&!bridge.begin(refresh)&&bridge.begin(refresh,[b]);
   bridge.settle([{contactId:b,state:'conflict',message:'Latest Sheet read',current:{tags:['Latest value']}}],refresh);
   card(b,'[data-role="sync-keep"]').click();
   await new Promise(resolve=>setTimeout(resolve,0));
   checks.keepPreservesUnreadField=!verifying(b)&&$('tag-status').textContent.includes('unread field remains a draft')&&
     JSON.parse(win.localStorage.getItem(keyFor('friendshipTagDraft',b)))?.base.join()==='Latest value';
   const retry=pending(b);
   checks.rebuiltConflictCanBeKept=retry?.before.join()==='Latest value'&&retry?.after.join()==='Westside'&&
     retry?.christianStatus.before===false&&retry?.christianStatus.after===true&&!retry?.verifyOnly;
   const key={[a]:bridge.pending(10).keys[a]};
   checks.newSnapshotWaitsForHelper=verifying(a)&&pending(a)?.verifyOnly===true&&bridge.begin(key,[a]);
   await bridge.settle([{contactId:a,state:'saved'}],key);
   checks.helperReadbackConfirmsFaith=!verifying(a)&&pending(a)===undefined;
   $('tag-queue-done').click();card(a,'[data-role="reopen"]').click();
   $('tag-queue-all').click();card(a,'[data-role="faith"]').click();
   checks.confirmedContactEditable=!pending(a)&&card(a,'[data-role="faith"]').checked===false;
   card(a,'[data-role="done"]').click();
   checks.confirmedEditSendsAfterDone=pending(a)?.christianStatus.before===true&&pending(a)?.christianStatus.after===false;
   const conflictKey={[b]:bridge.pending(10).keys[b]};
   bridge.begin(conflictKey);
   bridge.settle([{contactId:b,state:'retry',message:'Lost read-back.'}],conflictKey);
   bridge.begin(conflictKey,[b]);
   bridge.settle([{contactId:b,state:'conflict',message:'Latest Sheet read',current:{tags:['Other value']}}],conflictKey);
   $('tag-queue-drafts').click();
   card(b,'[data-role="sync-discard"]').click();
   await new Promise(resolve=>setTimeout(resolve,0));
   checks.usingAvailableValueDoesNotAutoWriteUnreadField=verifying(b)&&pending(b)===undefined&&
     $('tag-status').textContent.includes('unread field remains a draft');
   card(b,'[data-role="sync-keep"]').click();
   await new Promise(resolve=>setTimeout(resolve,0));
   checks.useSheetKeepsUnreadField=pending(b)?.before.length===0&&pending(b)?.after.length===0&&
     pending(b)?.christianStatus.after===true&&$('tag-status').textContent.includes('unread field remains a draft');
   finishBrowserCheck(checks);return;
 }
 frame.src=pages[++phase];
};
frame.src=pages[phase];document.body.append(frame);`);
});

test('browser drafts with tagged baselines stay unknown and unexported in snapshots without the tag column', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-nocolumn-synthetic-');
  const page = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(page, renderTriagePage({ snapshot: project(sheet()), observations: null }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0;const checks={},PREFIX='heartbeat.friendshipTagDraft.v1:',key=id=>PREFIX+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
if(phase===0){win.localStorage.clear();
win.localStorage.setItem(key('contact-a'),JSON.stringify({base:['Work'],tags:['Choir'],exportedAt:null,editedAt:'2000-01-01T00:00:00.000Z'}));
win.localStorage.setItem(key('contact-b'),JSON.stringify({base:[],tags:['Choir'],exportedAt:null,editedAt:'2000-01-01T00:00:00.000Z'}));
phase=1;win.location.reload();return;}
$('tag-queue-drafts').click();
const remove=$('tag-draft').querySelector('button');remove.click();
checks.removalKept=JSON.parse(win.localStorage.getItem(key('contact-a'))).tags.length===0&&
  JSON.parse(win.localStorage.getItem(key('contact-a'))).base.join()==='Work';
checks.unknown=$('tag-contact').textContent==='Ada Fixture'&&$('tag-state').textContent.includes('A Sheet column is missing.')&&$('tag-keep').hidden&&
  $('tag-progress-details').textContent.includes('1 change needs the tag column');
$('tag-keep').click();
checks.exportOnlyKnown=JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"contact-b","before":[],"after":["Choir"]}]'&&
  JSON.parse(win.localStorage.getItem(key('contact-a'))).base.join()==='Work';
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
`);
});
test('browser drafts transfer to a rebuilt dashboard with separate storage, and focus stays on a deselected tag', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-transfer-synthetic-');
  const first = path.join(folder, 'first.html'), second = path.join(folder, 'second.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(first, renderTriagePage({ snapshot: project(sheet(['[]', '', '', ''])), observations: null }));
  const rebuilt = sheet(['["Work"]', '[]', '', '']);
  rebuilt.retrievedAt = '2099-01-01T00:00:00.000Z';
  fs.writeFileSync(second, renderTriagePage({ snapshot: project(rebuilt), observations: null }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0,file='';const checks={};
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
const choice=text=>[...$('tag-choices').querySelectorAll('button')].find(b=>b.textContent===text);
if(phase===0){win.localStorage.clear();
$('tag-details').open=true;
$('tag-new').value='Solo';$('tag-add').click();choice('Solo').focus();choice('Solo').click();
checks.deselectedFocus=choice('Solo').getAttribute('aria-pressed')==='false'&&doc.activeElement===choice('Solo');
$('tag-new').value='Work';$('tag-add').click();$('tag-save').click();
$('tag-new').value='Gym';$('tag-add').click();
file=JSON.stringify(win.heartbeatFriendshipTagChanges());
checks.file=JSON.parse(file).lastEditedAt!==null&&JSON.parse(file).changes.length===2;
win.localStorage.clear();phase=1;frame.src=${JSON.stringify(pathToFileURL(second).href)};return;}
checks.emptyStorage=$('tag-pending-count').textContent==='0';
win.heartbeatLoadFriendshipTagChanges(file);
checks.loaded=$('tag-status').textContent.startsWith('Restored 1 change;')&&$('tag-status').textContent.includes('1 already in the Sheet')&&
  JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"contact-b","before":[],"after":["Gym"]}]';
$('tag-queue-all').click();
$('tag-search').value='+15550000002';$('tag-search').dispatchEvent(new win.Event('input'));
checks.searchPhone=$('tag-contact').textContent==='Ben Fixture';
win.heartbeatLoadFriendshipTagChanges('{"kind":"friendship-tag-changes","spreadsheetId":"other","selectedTab":"x","changes":[]}');
checks.rejectsOther=$('tag-status').textContent.includes('Nothing was loaded');
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(first).href)};document.body.append(frame);
`);
});

// Synthetic reusable labels only; one needs text-safe rendering.
const LABELS = ['Neighbors', '<i>Book club</i>', 'Alumni'];
const catalogue = (extra: Record<string, unknown> = {}, dataClass = 'synthetic') =>
  ({ schemaVersion: 1, dataClass, kind: 'friendship-tag-catalogue', tags: LABELS, ...extra });
const tagData = (page: string) => JSON.parse(page.match(/<script id="friendship-tag-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);

test('reusable tag catalogue is strictly validated and embedded separately without assigning tags', () => {
  assert.deepEqual(validateFriendshipTagCatalogue(catalogue(), 'synthetic'), LABELS);
  assert.deepEqual(validateFriendshipTagCatalogue(catalogue({ tags: [] }), 'synthetic'), []);
  const { tags: _omitted, ...missingTags } = catalogue();
  for (const invalid of [null, [], 'Neighbors', LABELS, missingTags, catalogue({ schemaVersion: 2 }), catalogue({ kind: 'other' }),
    catalogue({}, 'private'), catalogue({ extra: true }), catalogue({ tags: '["Neighbors"]' }), catalogue({ tags: ['Alumni', 'alumni'] }),
    catalogue({ tags: ['\uff21lumni', 'Alumni'] }), catalogue({ tags: [' padded'] }), catalogue({ tags: [''] }), catalogue({ tags: [1] }),
    catalogue({ tags: ['x'.repeat(MAX_FRIENDSHIP_TAG_LENGTH + 1)] }), catalogue({ tags: ['line\nbreak'] }),
    catalogue({ tags: Array.from({ length: MAX_FRIENDSHIP_TAGS + 1 }, (_, i) => `t${i}`) })]) {
    assert.throws(() => validateFriendshipTagCatalogue(invalid, 'synthetic'),
      (error: { code?: string }) => error.code === 'invalid_friendship_tag_catalogue', JSON.stringify(invalid));
  }
  const snapshot = project(sheet()), before = JSON.stringify(snapshot);
  const plain = renderTriagePage({ snapshot, observations: null });
  assert.equal(renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: null }), plain,
    'an absent catalogue leaves the dashboard unchanged');
  assert.equal(Object.hasOwn(tagData(plain), 'catalogue'), false);
  const page = renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: LABELS });
  assert.equal(JSON.stringify(snapshot), before, 'the catalogue never mutates contacts or identity');
  const data = tagData(page);
  assert.deepEqual(data.catalogue, LABELS);
  assert.deepEqual(data.contacts.map((contact: { tags: string[] }) => contact.tags), [[], [], []]);
  assert.ok(!page.includes('<i>Book club</i>'));
  assert.throws(() => renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Alumni', 'ALUMNI'] }),
    (error: { code?: string }) => error.code === 'invalid_friendship_tag_catalogue');
});

test('contacts:csv --friendship-tag-catalogue preserves private bytes and keeps contacts and identity unchanged', async t => {
  const folder = tempFolder(t, 'friendship-catalogue-synthetic-');
  const file = (name: string) => path.join(folder, name);
  fs.writeFileSync(file('sheet.json'), encode(sheet(['["Work"]', '', '', ''], 'private')));
  fs.writeFileSync(file('catalogue.json'), JSON.stringify(catalogue({}, 'private'), null, 2));
  fs.writeFileSync(file('duplicate.json'), JSON.stringify(catalogue({ tags: ['Alumni', 'alumni'] }, 'private')));
  fs.writeFileSync(file('contacts.csv'), 'Name\nFixture\n');
  for (const name of ['with', 'without', 'invalid', 'csv']) fs.mkdirSync(file(name));
  const run = (args: string[]) => cli(path.join(__dirname, '..', 'preview', 'contact-csv.ts'), args);
  let result = await run(['--sheet', file('sheet.json'), '--output', file('with'), '--friendship-tag-catalogue', file('catalogue.json')]);
  assert.equal(result.status, 2, result.stderr);
  assert.ok(!/Alumni|Neighbors|Book club/.test(result.stdout + result.stderr), 'labels are never printed');
  result = await run(['--sheet', file('sheet.json'), '--output', file('without')]);
  assert.equal(result.status, 2, result.stderr);
  const preview = (name: string, part: string) => path.join(file(name), 'preview', part);
  assert.deepEqual(fs.readFileSync(preview('with', 'friendship-tag-catalogue.original.json')), fs.readFileSync(file('catalogue.json')));
  const report = JSON.parse(fs.readFileSync(preview('with', 'contact-import.json'), 'utf8'));
  assert.deepEqual([report.friendshipTagCatalogue.file, report.friendshipTagCatalogue.labels],
    ['friendship-tag-catalogue.original.json', 3]);
  assert.equal(report.friendshipTagCatalogue.inputDigest, hash(fs.readFileSync(file('catalogue.json'))));
  assert.equal(JSON.parse(fs.readFileSync(preview('without', 'contact-import.json'), 'utf8')).friendshipTagCatalogue, undefined);
  assert.equal(fs.existsSync(preview('without', 'friendship-tag-catalogue.original.json')), false);
  const contacts = (name: string) => JSON.parse(fs.readFileSync(preview(name, 'contacts.json'), 'utf8'));
  const [withCatalogue, withoutCatalogue] = [contacts('with'), contacts('without')];
  assert.equal(withCatalogue.sheet.identityFingerprint, withoutCatalogue.sheet.identityFingerprint);
  assert.deepEqual(withCatalogue.contacts, withoutCatalogue.contacts);
  assert.deepEqual(withCatalogue.contacts.map((contact: { sheet: { friendshipTags: string[] } }) => contact.sheet.friendshipTags),
    [['Work'], [], []]);
  const dashboard = fs.readFileSync(preview('with', 'dashboard.html'), 'utf8');
  assert.ok(dashboard.includes('<a class="ui-link" href="triage.html#quick-tag">') && !dashboard.includes('id="tag-page"'),
    'the generated dashboard links to triage without embedding its queue');
  assert.match(dashboard, /id="connection-tag-editor"/);
  assert.deepEqual(tagData(fs.readFileSync(preview('with', 'triage.html'), 'utf8')).catalogue, LABELS);
  assert.equal(report.triageFile, 'triage.html');
  result = await run(['--sheet', file('sheet.json'), '--output', file('invalid'), '--friendship-tag-catalogue', file('duplicate.json')]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid_friendship_tag_catalogue/);
  assert.deepEqual(fs.readdirSync(file('invalid')), []);
  result = await run(['--input', file('contacts.csv'), '--output', file('csv'), '--friendship-tag-catalogue', file('catalogue.json')]);
  assert.equal(result.status, 1, 'a catalogue needs a selected Sheet');
  assert.deepEqual(fs.readdirSync(file('csv')), []);
});

test('browser triage shows unused catalogue labels with zero assignments and adds one only to an edited contact', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-catalogue-browser-synthetic-');
  const page = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(page, renderTriagePage({ snapshot: project(sheet(['', '', '', ''])), observations: null,
    friendshipTagCatalogue: LABELS }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0;const checks={},LABELS=${JSON.stringify(LABELS)};
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
const tags=id=>[...$(id).querySelectorAll('.tag span')].map(el=>el.textContent);
const buttons=()=>[...$('tag-choices').querySelectorAll('button')];
const choice=text=>buttons().find(b=>b.textContent===text);
const drafts=()=>Array.from({length:win.localStorage.length},(_,i)=>win.localStorage.key(i)).filter(k=>k.startsWith('heartbeat.friendshipTagDraft.v1:'));
if(phase===0){win.localStorage.clear();phase=1;win.location.reload();return;}
checks.visible=JSON.stringify(buttons().map(b=>b.textContent))===JSON.stringify(LABELS)&&
  buttons().every(b=>b.getAttribute('aria-pressed')==='false');
checks.safeText=!$('tag-choices').querySelector('i');
checks.zeroAssigned=$('tag-progress-text').textContent==='0 of 3 contacts with tags · 0 tagged in the Sheet'&&
  $('tag-pending-count').textContent==='0'&&win.heartbeatFriendshipTagChanges().changes.length===0&&drafts().length===0&&
  tags('tag-draft').length===0&&tags('tag-applied').length===0;
const first=$('tag-contact').textContent;
choice('Neighbors').click();
checks.added=first==='Ada Fixture'&&tags('tag-draft').join()==='Neighbors'&&choice('Neighbors').getAttribute('aria-pressed')==='true'&&
  $('tag-state').textContent==='Not yet in the Sheet.'&&buttons().length===LABELS.length&&
  JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"contact-a","before":[],"after":["Neighbors"]}]'&&
  drafts().length===1;
$('tag-new').value='alumni';$('tag-add').click();
checks.catalogueSpelling=tags('tag-draft').join()==='Neighbors,Alumni';
$('tag-save').click();
checks.othersUntouched=$('tag-contact').textContent==='Ben Fixture'&&tags('tag-draft').length===0&&
  buttons().every(b=>b.getAttribute('aria-pressed')==='false')&&win.heartbeatFriendshipTagChanges().changes.length===1;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
`);
});
// Synthetic owner-prepared proposals only: stable Contact IDs, pinned Sheet identity and starting tags, plain-text reasons.
type Projected = ReturnType<typeof project>;
const proposalFile = (snapshot: Projected, proposals: unknown[], extra: Record<string, unknown> = {}) => ({ schemaVersion: 1,
  dataClass: snapshot.dataClass, kind: 'friendship-tag-proposals', spreadsheetId: snapshot.sheet.spreadsheetId,
  selectedTab: snapshot.sheet.selectedTab, idColumn: 'Contact ID', sheetIdentityFingerprint: snapshot.sheet.identityFingerprint,
  proposals, ...extra });
const PROPOSALS = [
  { contactId: 'contact-a', currentTags: ['Choir'], proposedTags: ['Neighbors'], reason: 'Synthetic <b>reason</b>' },
  { contactId: 'contact-b', currentTags: [], proposedTags: ['Work'], reason: 'Synthetic shared workplace' },
  { contactId: 'contact-c', currentTags: ['Gym'], proposedTags: ['Alumni'], reason: 'Synthetic stale starting tags' }];

test('friendship tag proposals are pinned, strictly validated, embedded separately and never assign tags', () => {
  const snapshot = project(sheet(['["Choir"]', '', '', ''])), before = JSON.stringify(snapshot);
  const valid = validateFriendshipTagProposals(proposalFile(snapshot, PROPOSALS), snapshot);
  assert.equal(valid.stale, 1, 'a proposal whose starting tags no longer match the Sheet is not offered');
  assert.deepEqual(valid.proposals.map(proposal => [proposal.contactId, proposal.proposedTags]), [['contact-a', ['Neighbors']], ['contact-b', ['Work']]]);
  assert.deepEqual(validateFriendshipTagProposals(proposalFile(snapshot, []), snapshot), { proposals: [], stale: 0 });
  const code = (value: unknown, expected: string) => assert.throws(() => validateFriendshipTagProposals(value, snapshot),
    (error: { code?: string }) => error.code === expected, JSON.stringify(value));
  for (const extra of [{ spreadsheetId: 'other' }, { selectedTab: 'Other' }, { dataClass: 'private' }, { sheetIdentityFingerprint: 'f'.repeat(64) }]) {
    code(proposalFile(snapshot, PROPOSALS, extra), 'friendship_tag_proposals_stale');
  }
  const one = (change: Record<string, unknown>) => proposalFile(snapshot, [{ ...PROPOSALS[1], ...change }]);
  code(one({ christianStatus: 'christian' }), 'invalid_friendship_tag_proposals');
  const { reason: _reason, ...noReason } = PROPOSALS[1];
  for (const invalid of [null, [] as unknown[], proposalFile(snapshot, PROPOSALS, { extra: true }), proposalFile(snapshot, PROPOSALS, { idColumn: 'Name' }),
    proposalFile(snapshot, PROPOSALS, { kind: 'friendship-tag-catalogue' }), proposalFile(snapshot, {} as unknown[]),
    proposalFile(snapshot, [PROPOSALS[1], PROPOSALS[1]]), proposalFile(snapshot, [noReason]), one({ contactId: 'missing' }), one({ extra: 1 }),
    one({ proposedTags: [] }), one({ proposedTags: ['Work', 'work'] }), one({ proposedTags: [' padded'] }), one({ currentTags: 'none' }),
    one({ proposedTags: ['Work\u200b'] }), one({ proposedTags: ['\u202ekrow'] }),
    one({ contactId: 'contact-a', currentTags: ['Choir'], proposedTags: ['choir'] }),
    one({ contactId: 'contact-a', currentTags: ['Choir'], proposedTags: Array.from({ length: MAX_FRIENDSHIP_TAGS }, (_, i) => `t${i}`) }),
    one({ reason: '' }), one({ reason: ' padded' }), one({ reason: 'x'.repeat(281) }), one({ reason: 'line\nbreak' }),
    one({ reason: 'hidden\u202edirection' }), one({ reason: 'zero\u200bwidth' }), one({ reason: 7 }),
    proposalFile(snapshot, Array.from({ length: 5001 }, () => PROPOSALS[1]))]) {
    code(invalid, 'invalid_friendship_tag_proposals');
  }
  const plain = renderTriagePage({ snapshot, observations: null });
  assert.equal(renderTriagePage({ snapshot, observations: null, friendshipTagProposals: null }), plain,
    'absent proposals leave the dashboard unchanged');
  assert.equal(Object.hasOwn(tagData(plain), 'proposals'), false);
  const data = tagData(renderTriagePage({ snapshot, observations: null, friendshipTagProposals: proposalFile(snapshot, PROPOSALS) }));
  assert.equal(JSON.stringify(snapshot), before, 'proposals never mutate contacts or identity');
  assert.deepEqual([data.proposals.length, data.staleProposals], [2, 1]);
  assert.deepEqual(data.contacts.map((contact: { tags: string[] }) => contact.tags), [['Choir'], [], []]);
  const csv = projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now);
  assert.throws(() => validateFriendshipTagProposals(proposalFile(snapshot, []), csv),
    (error: { code?: string }) => error.code === 'invalid_friendship_tag_proposals');
});

test('contacts:csv --friendship-tag-proposals keeps private bytes, reports counts and rejects invalid or Sheet-less input', async t => {
  const folder = tempFolder(t, 'friendship-proposals-synthetic-');
  const file = (name: string) => path.join(folder, name);
  const value = withStatus(sheet(['["Choir"]', '', '', ''], 'private'), ['not_sure']);
  fs.writeFileSync(file('sheet.json'), encode(value));
  const snapshot = projectPreviewSheet(encode(value), 'private', now);
  fs.writeFileSync(file('proposals.json'), JSON.stringify(proposalFile(snapshot, PROPOSALS), null, 2));
  fs.writeFileSync(file('unknown.json'), JSON.stringify(proposalFile(snapshot, [{ ...PROPOSALS[1], contactId: 'missing' }])));
  fs.writeFileSync(file('contacts.csv'), 'Name\nFixture\n');
  for (const name of ['with', 'invalid', 'csv']) fs.mkdirSync(file(name));
  const run = (args: string[]) => cli(path.join(__dirname, '..', 'preview', 'contact-csv.ts'), args);
  let result = await run(['--sheet', file('sheet.json'), '--output', file('with'), '--friendship-tag-proposals', file('proposals.json')]);
  assert.equal(result.status, 2, result.stderr);
  assert.ok(!/Synthetic|Neighbors/.test(result.stdout + result.stderr), 'proposal text is never printed');
  const preview = (part: string) => path.join(file('with'), 'preview', part);
  assert.deepEqual(fs.readFileSync(preview('friendship-tag-proposals.original.json')), fs.readFileSync(file('proposals.json')));
  const report = JSON.parse(fs.readFileSync(preview('contact-import.json'), 'utf8')).friendshipTagProposals;
  assert.deepEqual([report.file, report.offered, report.stale, report.inputDigest],
    ['friendship-tag-proposals.original.json', 2, 1, hash(fs.readFileSync(file('proposals.json')))]);
  assert.equal(tagData(fs.readFileSync(preview('triage.html'), 'utf8')).proposals.length, 2);
  assert.match(fs.readFileSync(preview('triage.html'), 'utf8'), /"christianStatus":false/);
  assert.doesNotMatch(fs.readFileSync(preview('contacts.json'), 'utf8'), /christianStatus|christian_status|not_sure/);
  assert.doesNotMatch(fs.readFileSync(preview('dashboard.html'), 'utf8'), /"proposals":|"christianStatus":/);
  result = await run(['--sheet', file('sheet.json'), '--output', file('invalid'), '--friendship-tag-proposals', file('unknown.json')]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid_friendship_tag_proposals/);
  assert.deepEqual(fs.readdirSync(file('invalid')), []);
  result = await run(['--input', file('contacts.csv'), '--output', file('csv'), '--friendship-tag-proposals', file('proposals.json')]);
  assert.equal(result.status, 1, 'proposals need a selected Sheet');
  assert.deepEqual(fs.readdirSync(file('csv')), []);
});

test('browser stages status until Done, supports skip and undo, and keeps ordinary exports private', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-status-synthetic-');
  const page = path.join(folder, 'triage.html'), refresh = path.join(folder, 'refresh.html'), sources = path.join(folder, 'sources.html');
  const initial = withStatus(sheet(['["Choir"]', '', '', '']), ['', 'christian', '', 'not_christian']);
  const snapshot = project(initial);
  fs.writeFileSync(page, renderTriagePage({ snapshot, observations: null, friendshipTagProposals: proposalFile(snapshot, PROPOSALS),
    friendshipTagCatalogue: ['Choir', 'Church'], friendshipTagRelationships: [{ child: 'Choir', parent: 'Church' }] }));
  fs.writeFileSync(refresh, renderTriagePage({
    snapshot: project(withStatus(sheet(['["Choir"]', '', '', '']), [true, false, '', false])), observations: null
  }));
  fs.writeFileSync(sources, renderWorkspace({ snapshot, observations: null, suggestions: [] }).sources);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');let phase=0;const checks={};
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const key=id=>'heartbeat.friendshipTagDraft.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
const faithKey=id=>key(id).replace('friendshipTagDraft','friendshipStatusDraft');
const draft=id=>Object.assign({},JSON.parse(s.getItem(key(id))),JSON.parse(s.getItem(faithKey(id))));
const card=id=>[...$('tag-page').children].find(li=>li.dataset.contactId===id);
const faith=id=>card(id).querySelector('input[type=checkbox][data-role="faith"]');
const toggle=id=>faith(id).click();
const action=(id,role)=>card(id).querySelector('button[data-role="'+role+'"]').click();
const a='contact-a',b='contact-b',c='contact-c';
const legacy={editedAt:null,faith:{before:'not_christian',after:'not_sure'}};
if(phase===0){s.clear();s.setItem(faithKey(c),JSON.stringify(legacy));phase=1;win.location.reload();return;}
if(phase===1){
checks.inheritance=card(a).textContent.includes('Church (inherited)')&&!faith(a).checked&&!s.getItem(key(a))&&!s.getItem(faithKey(a));
$('tag-accept').click();
checks.proposalOnly=draft(a).tags.includes('Neighbors')&&!draft(a).faith;
$('tag-queue-faith-unmarked').click();
checks.unmarked=[...$('tag-page').children].map(li=>li.dataset.contactId).join()===[a,c].join()&&!faith(c).checked&&
s.getItem(faithKey(c))===JSON.stringify(legacy)&&$('tag-pending-count').textContent==='0';
const search=$('tag-search');
search.value='Ben';search.dispatchEvent(new win.Event('input'));checks.search=!$('tag-page').children.length;
search.value='Ada';search.dispatchEvent(new win.Event('input'));
action(a,'skip');$('tag-undo').click();
checks.skipUndo=!draft(a).faith&&!faith(a).checked;
toggle(a);
checks.submitted=doc.activeElement===faith(a)&&faith(a).checked&&draft(a).faith.before===false&&draft(a).faith.after===true&&
!JSON.stringify(win.heartbeatFriendshipTagChanges()).includes('christianStatus');
$('tag-undo').click();checks.undoSet=!draft(a).faith;
toggle(a);
checks.pendingStatus=!win.heartbeatTriageSyncBridge.pending(10)?.body.changes.some(row=>row.contactId===a);
action(a,'done');
let handoff;const Blob=win.Blob;
win.Blob=class extends Blob{constructor(parts,options){super(parts,options);handoff=JSON.parse(parts[0]);}};
const click=win.HTMLAnchorElement.prototype.click;win.HTMLAnchorElement.prototype.click=()=>{};
$('tag-download-private').click();
win.HTMLAnchorElement.prototype.click=click;win.Blob=Blob;
checks.handoff=handoff?.schemaVersion===3&&handoff.changes[0].christianStatus.after===true&&handoff.completedContactIds.includes(a);
// Download marks the draft as exported; submit a fresh choice before testing Undo.
$('tag-queue-done').click();action(a,'reopen');
toggle(a);$('tag-undo').click();
checks.undoChange=draft(a).faith.after===true;
search.value='';search.dispatchEvent(new win.Event('input'));$('tag-queue-all').click();
checks.legacyChecked=faith(b).checked&&!s.getItem(faithKey(b));
toggle(b);
checks.clear=draft(b).faith.before===true&&draft(b).faith.after===false;
checks.noTagBackup=!$('decision-transfer-export');
const backup=document.createElement('iframe');backup.hidden=true;
await new Promise(resolve=>{backup.onload=resolve;backup.src=${JSON.stringify(pathToFileURL(sources).href)};document.body.append(backup);});
const backupWindow=backup.contentWindow,BackupBlob=backupWindow.Blob;
const backupDoc=backup.contentDocument,download=backupDoc.getElementById('decision-transfer-export');
const downloadStatus=backupDoc.getElementById('decision-transfer-download-status');
const createUrl=backupWindow.URL.createObjectURL;
backupWindow.URL.createObjectURL=()=>{throw new Error('Synthetic download failure');};
download.click();
await Promise.resolve();
checks.backupFailure=downloadStatus?.textContent==='Could not download the backup.';
backupWindow.URL.createObjectURL=createUrl;
backupWindow.Blob=class extends BackupBlob{constructor(parts,options){super(parts,options);handoff=JSON.parse(parts[0]);}};
backupWindow.HTMLAnchorElement.prototype.click=()=>{};
download.click();
await Promise.resolve();
checks.backupRequested=downloadStatus?.textContent==='Download requested.';
backup.remove();
checks.transfer=JSON.parse(handoff.entries[key(a)]).tags.includes('Neighbors')&&!(key(b) in handoff.entries)&&
!JSON.stringify(handoff).includes('faith')&&!JSON.stringify(handoff).includes('christian');
const addTag=id=>card(id).querySelector('button[data-role="tag"]').click();
addTag(b);
const external={editedAt:'2026-12-02T00:00:00.000Z',faith:{before:'christian',after:null}};
s.setItem(faithKey(c),JSON.stringify(external));
addTag(c);
checks.stalePagePreservesClear=!s.getItem(key(c))&&s.getItem(faithKey(c))===JSON.stringify(external)&&
$('tag-status').textContent.includes('changed in another page');
s.setItem(key(c),JSON.stringify({base:['Work'],tags:[],editedAt:new Date().toISOString()}));
phase=2;frame.src=${JSON.stringify(pathToFileURL(refresh).href)};return;
}
$('tag-queue-drafts').click();
checks.conflict=/(not|partly) confirmed/.test($('tag-state').textContent)&&$('tag-keep').hidden;
checks.tagsStillExport=win.heartbeatFriendshipTagChanges().changes.some(c=>c.contactId===a&&
c.after.includes('Neighbors')&&!('christianStatus' in c));
toggle(a);
checks.conflictedClear=draft(a).faith.after===true&&faith(a).checked&&
$('tag-status').textContent.includes('Check for conflicts');
action(b,'pick');
const pendingClear=s.getItem(faithKey(b));
checks.staleSnapshotCannotRebase=$('tag-keep').hidden&&$('tag-state').textContent.includes('partly confirmed');
$('tag-keep').click();
checks.staleSnapshotPreservesClear=s.getItem(faithKey(b))===pendingClear&&draft(b).faith.after===false&&draft(b).tags.length>0;
action(c,'pick');$('tag-keep').click();
checks.legacyReadPreservesBytes=draft(c).faith.after===null&&!s.getItem(key(c)).includes('faith')&&!faith(c).checked;
checks.staleSnapshotPreservesTags=$('tag-keep').hidden&&$('tag-state').textContent.includes('partly confirmed')&&
draft(c).base.join()==='Work'&&draft(c).tags.length===0;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
`);
});

for (const width of [797, 320]) test(`triage removes businesses from work queues and shares choices at ${width}px`, t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'triage-business-synthetic-');
  const triage = path.join(folder, 'triage.html'), dashboard = path.join(folder, 'dashboard.html'),
    people = path.join(folder, 'people.html');
  const snapshot = project(sheet());
  snapshot.contacts[0].displayName = 'Ada Fixture LLC';
  snapshot.contacts[1].displayName = 'Ben Fixture LLC';
  snapshot.contacts[2].business = 'label';
  const options: Parameters<typeof renderDashboard>[0] = { snapshot, observations: null, suggestions: [] };
  fs.writeFileSync(triage, renderTriagePage(options));
  const workspace = renderWorkspace(options);
  const dashboardOnly = sheet();
  dashboardOnly.tabs[0].values.push(['contact-d', 'Unreviewed Fixture LLC', '[]', '[]', '[]', '[]', '[5]', '', null]);
  const expanded = project(dashboardOnly);
  expanded.contacts[0].displayName = snapshot.contacts[0].displayName;
  expanded.contacts[1].displayName = snapshot.contacts[1].displayName;
  expanded.contacts[2].business = 'label';
  const expandedOptions = { ...options, snapshot: expanded };
  const owner = 'owner@example.invalid';
  const gmail: GmailSource = { account: owner, accountEvidence: 'owner-confirmed',
    coverage: { start: '2026-10-01T00:00:00Z', end: now, completeness: 'partial', basis: 'synthetic' },
    observations: ['ada@example.invalid', 'b1@example.invalid'].map<GmailSource['observations'][number]>(address => ({
      timestamp: '2026-10-01T12:00:00Z', direction: 'sent', from: owner, to: [address], cc: []
    })) };
  fs.writeFileSync(dashboard, renderWorkspace(expandedOptions).connections);
  fs.writeFileSync(path.join(folder, 'reach-out.html'), renderWorkspace({ ...expandedOptions, gmail, timeZone: 'UTC' }).reachOut);
  fs.writeFileSync(people, workspace.people);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:${width}px;height:1400px';
let phase=0;const checks={};
const triage=${JSON.stringify(pathToFileURL(triage).href)},dashboard=${JSON.stringify(pathToFileURL(dashboard).href)};
const people=${JSON.stringify(pathToFileURL(people).href)};
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const chartKey='heartbeat.chartEdits.v1',a='contact-a',b='contact-b',c='contact-c';
const role=(id,name)=>doc.querySelector('[data-contact-id="'+id+'"] [data-role="'+name+'"]');
const list=$('business-list');
if(phase===0){s.clear();phase=1;win.location.reload();return;}
if(phase===1){
const ids=()=>[...$('tag-page').children].map(li=>li.dataset.contactId).join();
const queue=q=>$('tag-queue-'+q).click(),count=q=>Number($('tag-queue-'+q).querySelector('.tag-count').textContent);
const undo=()=>$('tag-undo').click();
const pick=id=>role(id,'pick'),rect=id=>pick(id).closest('.tag-item').getBoundingClientRect();
let reduced=false,animated=0;
const matchMedia=win.matchMedia.bind(win),animate=win.Element.prototype.animate;
win.matchMedia=query=>query==='(prefers-reduced-motion: reduce)'?{matches:reduced}:matchMedia(query);
win.Element.prototype.animate=function(...args){
if(this.matches('.tag-exit[aria-hidden="true"][inert]'))animated++;
return animate.apply(this,args);};
checks.defaultQueue=ids()===[a,b].join()&&count('all')===2&&count('businesses')===1;
queue('businesses');
const restore=role(c,'business');
checks.sourceExcluded=ids()===c&&restore.textContent==='Not a business'&&!role(c,'skip')&&!role(c,'faith');
restore.click();checks.sourceRestored=count('all')===3&&count('businesses')===0;
undo();queue('all');
checks.undoKeepsBusinessOut=ids()===[a,b].join()&&
!$('tag-contact-detail').textContent.includes(c);
checks.emptyDefaults=!role(a,'business').checked&&!role(b,'business').checked&&
!doc.querySelector('input[data-role="faith"]:checked')&&
['business','person'].every(flag=>!JSON.parse(s.getItem(chartKey))?.[flag]?.length);
function removeAndUndo(q){
queue(q);
const before=rect(a),motion=animated,counts=['uncategorized','faith-unmarked','drafts','skipped','all','businesses'].map(count);
role(a,'business').click();
checks[q+'Staged']=role(a,'business').checked&&count('businesses')===1;
role(a,'done').click();
const after=rect(b);
checks[q+'Removal']=ids()===b&&count(q)===1&&count('all')===1&&count('businesses')===2&&!$('tag-undo').disabled;
checks[q+'ReplacementFocus']=doc.activeElement===pick(b);
checks[q+'ReplacementPosition']=Math.abs(after.top-before.top)<=1&&Math.abs(after.left-before.left)<=1;
checks[q+'Motion']=animated-motion===(reduced?0:1);
undo();undo();
checks[q+'Undo']=ids()===[a,b].join()&&!role(a,'business').checked&&
['uncategorized','faith-unmarked','drafts','skipped','all','businesses'].map(count).join()===counts.join();
checks[q+'RestoredFocus']=doc.activeElement===pick(a);
checks[q+'RestoredPosition']=Math.abs(rect(a).top-before.top)<=1;
}
removeAndUndo('uncategorized');
reduced=true;removeAndUndo('faith-unmarked');removeAndUndo('all');
const batch=$('tag-batch-toggle'),apply=$('tag-batch-apply');
const choice=(name,value)=>{$('tag-batch-'+name).value=value;$('tag-batch-'+name).dispatchEvent(new win.Event('change'));};
batch.click();role(a,'select').click();role(b,'select').click();choice('faith','true');apply.click();batch.click();
checks.faithMulti=role(a,'faith').checked&&role(b,'faith').checked;
role(b,'undo').click();
checks.faithBatchUndo=!role(a,'faith').checked&&!role(b,'faith').checked;
role(a,'faith').click();role(b,'faith').click();
removeAndUndo('drafts');
role(a,'skip').click();role(b,'skip').click();
removeAndUndo('skipped');
$('tag-unskip').click();queue('all');
role(a,'skip').click();role(b,'skip').click();queue('skipped');
role(a,'business').click();role(a,'done').click();
$('tag-unskip').click();
queue('done');role(a,'reopen').click();role(a,'business').click();
queue('skipped');checks.reopenClearsOldSkip=ids()==='';
$('tag-unskip').click();queue('all');
role(a,'faith').click();role(b,'faith').click();
pick(b).dispatchEvent(new win.KeyboardEvent('keydown',{key:'b',bubbles:true,cancelable:true}));
checks.businessShortcutStages=role(b,'business').checked&&count('businesses')===1;
role(b,'done').click();
checks.businessShortcut=ids()===a&&count('businesses')===2;
queue('done');role(b,'reopen').click();role(b,'business').click();
checks.roundTrip=ids()===c&&doc.activeElement===pick(c)&&count('all')===2;
queue('all');checks.returned=ids()===[a,b].join()&&!role(b,'business').checked;
batch.click();role(a,'select').click();
role(b,'select').dispatchEvent(new win.MouseEvent('click',{bubbles:true,shiftKey:true}));
choice('business','true');apply.click();batch.click();
checks.businessMulti=ids()===[a,b].join()&&count('businesses')===1&&role(a,'business').checked&&role(b,'business').checked;
undo();
checks.batchUndo=ids()===[a,b].join()&&doc.activeElement===pick(a)&&
!role(a,'business').checked&&!role(b,'business').checked;
role(a,'new').value='Business draft fixture';
role(a,'add').click();
role(a,'done').click();
checks.exportIncludesPersonDraft=win.heartbeatFriendshipTagChanges().changes.some(change=>change.contactId===a);
queue('done');role(a,'reopen').click();
role(a,'business').click();role(a,'done').click();
checks.fits=doc.documentElement.scrollWidth<=doc.documentElement.clientWidth;
checks.notSheetChanges=win.heartbeatFriendshipTagChanges().changes.length===0;
phase=2;frame.src=people;return;
}
if(phase===2){
const visibleNames=[...doc.querySelectorAll('[data-contact]:not([hidden])')].map(row=>row.dataset.name);
checks.peopleExcludesBusinesses=visibleNames.join() === 'Ben Fixture LLC';
phase=3;frame.src=dashboard;return;
}
if(phase===3){
const reach=document.createElement('iframe');reach.hidden=true;reach.src=new URL('reach-out.html',dashboard);
await new Promise(resolve=>{reach.onload=resolve;document.body.append(reach);});
const hasPrompt=id=>!!reach.contentDocument.querySelector('[data-reach-out-exclude="'+id+'"]');
const refreshReach=()=>reach.contentWindow.dispatchEvent(new reach.contentWindow.Event('focus'));
checks.crossPage=!hasPrompt(a)&&hasPrompt(b)&&!!$('connections-empty')&&
list.textContent.includes('Ada Fixture')&&!list.textContent.includes('Ben Fixture')&&list.textContent.includes('saved contact label');
const unmark=[...list.querySelectorAll('li')].find(li=>li.textContent.includes('Ada Fixture')).querySelector('button');
unmark.click();refreshReach();
checks.unmarkRestores=hasPrompt(a)&&!list.textContent.includes('Ada Fixture');
const suggestions=$('probable-business-list');
checks.probableStillEligible=hasPrompt(b)&&!suggestions.textContent.includes('Ben Fixture')&&
suggestions.textContent.includes('Unreviewed Fixture')&&
suggestions.textContent.includes('Saved name looks like a company');
$('confirm-probable-businesses').click();
const restoreNew=[...list.querySelectorAll('li')].find(li=>li.textContent.includes('Unreviewed Fixture'));
checks.bulkConfirms=!!restoreNew&&!suggestions.children.length;
restoreNew?.querySelector('button')?.click();
refreshReach();
checks.dismissedStaysOutOfSuggestions=!suggestions.textContent.includes('Unreviewed Fixture')&&
!suggestions.textContent.includes('Ben Fixture')&&hasPrompt(b);
reach.remove();
phase=4;frame.src=triage;return;
}
$('tag-queue-done').click();role(a,'reopen').click();$('tag-queue-all').click();
checks.reloadedBack=role(a,'business')?.checked===false&&role(b,'business')?.checked===false&&!role(c,'business');
finishBrowserCheck(checks);
};
frame.src=triage;document.body.append(frame);
`);
});

test('browser keeps a Christian draft until a newer snapshot shows the exact boolean', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-status-readback-synthetic-');
  const [legacy, native] = ['legacy.html', 'native.html'].map(name => path.join(folder, name));
  for (const [file, value] of [[legacy, 'not_sure'], [native, false]] as const) {
    const data = { ...withStatus(sheet(), [value]), retrievedAt: now };
    fs.writeFileSync(file, renderTriagePage({ snapshot: project(data), observations: null }));
  }
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');let phase=0;const checks={};
const legacy=${JSON.stringify(pathToFileURL(legacy).href)},native=${JSON.stringify(pathToFileURL(native).href)};
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,s=win.localStorage,$=id=>doc.getElementById(id);
const key='heartbeat.friendshipStatusDraft.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-a']);
const draft=JSON.stringify({editedAt:'2026-11-30T12:00:00.000Z',faith:{before:true,after:false}});
if(phase===0){s.clear();s.setItem(key,draft);phase=1;win.location.reload();return;}
const checkbox=doc.querySelector('[data-contact-id="contact-a"] [data-role="faith"]');
if(phase===1){
checks.legacyDoesNotClear=s.getItem(key)===draft&&!checkbox.checked&&
  $('tag-state').textContent.includes('change not confirmed');
checks.noAutomaticRebase=$('tag-keep').hidden;
phase=2;frame.src=native;return;
}
checks.nativeClears=s.getItem(key)===null&&!checkbox.checked&&$('tag-status').textContent.includes('1 change confirmed in the Sheet');
finishBrowserCheck(checks);
};
frame.src=legacy;document.body.append(frame);
`);
});

test('browser triage accepts proposals, saves a tag with one click and preserves failed edits', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-oneclick-synthetic-');
  const page = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  const snapshot = project(sheet(['["Choir"]', '', '', '']));
  fs.writeFileSync(page, renderTriagePage({ snapshot, observations: null, friendshipTagProposals: proposalFile(snapshot, PROPOSALS) }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:375px;height:1200px';
let phase=0;const checks={},PREFIX='heartbeat.friendshipTagDraft.v1:',key=(p,id)=>p+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const tags=id=>[...$(id).querySelectorAll('.tag span')].map(el=>el.textContent);
const cardOf=name=>[...$('tag-page').children].find(li=>li.querySelector('strong').textContent===name);
const action=(name,role)=>cardOf(name).querySelector('[data-role="'+role+'"]').click();
const chip=(name,text)=>[...cardOf(name).querySelectorAll('button[data-role="tag"]')].find(b=>b.textContent===text);
const stored=id=>{const v=s.getItem(key(PREFIX,id));return v===null?null:JSON.parse(v);};
const drafts=()=>Array.from({length:s.length},(_,i)=>s.key(i)).filter(k=>k.startsWith(PREFIX));
const who=()=>$('tag-contact').textContent,pressed=q=>$('tag-queue-'+q).getAttribute('aria-pressed')==='true';
if(phase===0){s.clear();phase=1;win.location.reload();return;}
checks.initial=pressed('proposals')&&!$('tag-queue-proposals').hidden&&who()==='Ada Fixture'&&!$('tag-proposal').hidden&&
  tags('tag-proposed').join()==='Neighbors'&&$('tag-reason').textContent==='Synthetic <b>reason</b>'&&!$('tag-reason').querySelector('b')&&
  drafts().length===0&&win.heartbeatFriendshipTagChanges().changes.length===0&&tags('tag-draft').join()==='Choir'&&$('tag-undo').disabled&&
  $('tag-status').textContent.includes('1 proposal(s) were not offered')&&$('tag-progress-details').textContent.endsWith('2 proposals to review');
checks.fits=[$('friendship-tags'),...$('friendship-tags').querySelectorAll('*')].every(el=>el.getBoundingClientRect().right<=376);
$('tag-accept').click();
checks.accept=who()==='Ada Fixture'&&stored('contact-a').tags.join()==='Choir,Neighbors'&&stored('contact-a').base.join()==='Choir'&&
  !$('tag-undo').disabled&&
  win.heartbeatFriendshipTagChanges().changes.length===0&&win.heartbeatTriageSyncBridge.pending(10)===null;
$('tag-undo').click();
checks.undoAccept=who()==='Ada Fixture'&&drafts().length===0&&!$('tag-proposal').hidden;
action('Ada Fixture','proposal');
checks.cardStages=who()==='Ada Fixture'&&cardOf('Ada Fixture')&&win.heartbeatFriendshipTagChanges().changes.length===0;
action('Ada Fixture','done');
checks.doneExports=who()==='Ben Fixture'&&!cardOf('Ada Fixture')&&win.heartbeatFriendshipTagChanges().changes[0]?.contactId==='contact-a';
const setItem=win.Storage.prototype.setItem;win.Storage.prototype.setItem=function(key,value){
  if(key.startsWith(PREFIX))throw new Error('quota');
  return setItem.call(this,key,value);
};
$('tag-accept').click();
checks.failNoAdvance=who()==='Ben Fixture'&&$('tag-state').textContent.startsWith('Not saved')&&$('tag-status').textContent.includes('Could not save')&&
  stored('contact-b')===null;
win.Storage.prototype.setItem=setItem;action('Ben Fixture','retry');
checks.retrySaved=stored('contact-b').tags.join()==='Work'&&who()==='Ben Fixture';
action('Ben Fixture','done');
checks.queueDrained=$('tag-card').hidden&&$('tag-empty-text').textContent==='No proposals left to review.';
$('tag-queue-uncategorized').click();
checks.queueNoDropdown=pressed('uncategorized')&&!pressed('proposals')&&who()==='Cy <b>Fixture</b>'&&!$('tag-queues').querySelector('select')&&
  chip('Cy <b>Fixture</b>','Choir')!==undefined&&$('tag-proposal').hidden;
chip('Cy <b>Fixture</b>','Work').click();
checks.quick=who()==='Cy <b>Fixture</b>'&&stored('contact-c').tags.join()==='Work'&&
  chip('Cy <b>Fixture</b>','Work').getAttribute('aria-pressed')==='true';
$('tag-undo').click();
checks.undoQuick=who()==='Cy <b>Fixture</b>'&&stored('contact-c')===null&&!$('tag-card').hidden;
$('tag-queue-done').click();action('Ada Fixture','reopen');
$('tag-queue-all').click();
checks.allQueue=pressed('all')&&who()==='Ada Fixture';
$('tag-skip').click();
checks.skip=who()==='Cy <b>Fixture</b>'&&s.getItem(key('heartbeat.friendshipTagSkip.v1:','contact-a'))==='1';
$('tag-undo').click();
checks.undoSkip=who()==='Ada Fixture'&&s.getItem(key('heartbeat.friendshipTagSkip.v1:','contact-a'))===null;
chip('Ada Fixture','Work').click();
checks.additive=who()==='Ada Fixture'&&stored('contact-a').tags.join()==='Choir,Neighbors,Work';
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
`);
});

test('browser triage opts into batch tagging, supports shortcuts and preserves page order', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-pages-synthetic-');
  const page = path.join(folder, 'dashboard.html'), triage = path.join(folder, 'triage.html'), harness = path.join(folder, 'browser.html');
  // 23 synthetic contacts: three pages of ten, with no saved message activity, so they are listed by name.
  const many = sheet(['', '', '', '']);
  many.tabs[0].values = [many.tabs[0].values[0], ...Array.from({ length: 23 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return [`contact-${n}`, `Person ${n}`, '[]', '[]', '[]', '[]', `[${i + 2}]`, '', '', ''];
  })];
  const snapshot = project(many);
  fs.writeFileSync(page, renderDashboard({ snapshot, observations: null, suggestions: [] }));
  const standalone = renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Beta', 'Alpha'] });
  fs.writeFileSync(triage, standalone);
  assert.ok(standalone.includes('href="dashboard.html"') && !standalone.includes('connections-data') && !standalone.includes('naming-coverage') &&
    !standalone.includes('preview-data'), 'the standalone page has only the triage panel');
  assert.ok(standalone.includes(`'sha256-${crypto.createHash('sha256').update(FRIENDSHIP_TAGS_SCRIPT).digest('base64')}'`));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:797px;height:1400px';
let phase=0;const checks={},PREFIX='heartbeat.friendshipTagDraft.v1:';
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const names=()=>[...$('tag-page').children].map(li=>li.querySelector('strong').textContent);
const cardOf=name=>[...$('tag-page').children].find(li=>li.querySelector('strong').textContent===name);
const chip=(name,text)=>[...cardOf(name).querySelectorAll('button[data-role="tag"]')].find(b=>b.textContent===text);
const order=()=>[...$('tag-page').children].map(li=>[...li.querySelectorAll('button[data-role="tag"]')].map(b=>b.textContent).join()).join(';');
const hasOrder=expected=>order()===[...$('tag-page').children].map(()=>expected).join(';');
const pressed=(name,text)=>chip(name,text).getAttribute('aria-pressed')==='true';
const pick=name=>cardOf(name).querySelector('button[data-role="pick"]').click();
const role=(name,action)=>cardOf(name).querySelector('[data-role="'+action+'"]');
const keypress=(el,key)=>el.dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
const who=()=>$('tag-contact').textContent,keys=()=>Object.keys(s).filter(key=>key.startsWith(PREFIX)).length;
const storageKey=(prefix,id)=>prefix+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
const stored=id=>{const v=s.getItem(storageKey(PREFIX,id));return v===null?null:JSON.parse(v);};
const batchToggle=$('tag-batch-toggle'),batch=$('tag-batch'),apply=$('tag-batch-apply');
const batchTag=text=>[...$('tag-batch-tags').querySelectorAll('button')].find(b=>b.textContent===text);
if(phase===0){s.clear();phase=1;win.location.reload();return;}
if(phase===1){
checks.multiple=names().length===10&&names()[0]==='Person 01'&&names()[9]==='Person 10'&&who()==='Person 01'&&
  $('tag-page-label').textContent.startsWith('Page 1 of 3')&&$('tag-page-prev').disabled&&!$('tag-page-next').disabled&&
  cardOf('Person 01').textContent.includes('Contact activity unknown')&&!$('tag-queues').querySelector('select');
checks.link=doc.querySelector('.app-sidebar .site-nav a[href="dashboard.html"]')!==null;
const sameRow=()=>role('Person 01','faith').getBoundingClientRect().top===role('Person 01','business').getBoundingClientRect().top;
const simple=()=>!role('Person 01','select')&&batch.hidden&&batchToggle.textContent==='Tag several at once'&&
  role('Person 01','done').classList.contains('primary');
checks.wide=doc.documentElement.scrollWidth<=doc.documentElement.clientWidth&&sameRow()&&simple();
frame.style.width='320px';
checks.narrow=doc.documentElement.scrollWidth<=doc.documentElement.clientWidth&&sameRow()&&simple();
checks.catalogueOrder=hasOrder('Beta,Alpha');
chip('Person 01','Alpha').click();
checks.clickOrder=hasOrder('Beta,Alpha')&&pressed('Person 01','Alpha');
chip('Person 01','Alpha').click();
checks.unclickOrder=hasOrder('Beta,Alpha')&&!pressed('Person 01','Alpha');
role('Person 01','undo').click();
checks.undoOrder=hasOrder('Beta,Alpha')&&pressed('Person 01','Alpha');
role('Person 01','undo').click();
batchToggle.click();
checks.optIn=!batch.hidden&&batchToggle.getAttribute('aria-pressed')==='true'&&
  win.getComputedStyle(batch.parentElement).position==='sticky'&&
  role('Person 03','select').getAttribute('aria-label')==='Select Person 03'&&
  $('tag-batch-faith')!==null&&$('tag-batch-business')!==null;
role('Person 03','select').click();
role('Person 05','select').dispatchEvent(new win.MouseEvent('click',{bubbles:true,shiftKey:true}));
checks.range=role('Person 04','select').checked&&!role('Person 06','select').checked&&
  $('tag-batch-count').textContent==='3 selected'&&apply.textContent==='Apply to 3'&&apply.disabled;
checks.batchKeysIsolated=keypress(batchTag('Alpha'),'1')&&keypress(batchToggle,'c')&&
  keypress(role('Person 04','select'),'d')&&keys()===0&&!win.heartbeatFriendshipTagChanges().completedContactIds&&
  batchTag('Beta').getAttribute('aria-pressed')==='false'&&apply.disabled;
batchTag('Alpha').click();apply.click();
checks.applied=keys()===3&&['03','04','05'].every(n=>stored('contact-'+n).tags.join()==='Alpha')&&
  win.heartbeatFriendshipTagChanges().changes.length===0&&!$('tag-toast').hidden;
$('tag-toast-undo').click();
checks.batchUndo=keys()===0&&!pressed('Person 03','Alpha')&&!pressed('Person 04','Alpha')&&!pressed('Person 05','Alpha');
role('Person 06','select').click();role('Person 07','select').click();
batchTag('Alpha').click();
$('tag-batch-faith').value=$('tag-batch-business').value='true';
const externalKey=storageKey(PREFIX,'contact-06'),external=JSON.stringify({base:[],tags:['Beta']});
const failedFaithKey=storageKey('heartbeat.friendshipStatusDraft.v1:','contact-07');
s.setItem(externalKey,external);
const write=win.Storage.prototype.setItem;
win.Storage.prototype.setItem=function(key,value){
  if(key===failedFaithKey)throw new Error('quota');
  return write.call(this,key,value);
};
apply.click();win.Storage.prototype.setItem=write;
const failure=$('tag-status').textContent;
checks.batchStale=s.getItem(externalKey)===external&&!role('Person 06','business').checked&&
  s.getItem(storageKey('heartbeat.friendshipTagReview.v1:','contact-06'))===null&&failure.includes('changed in another page');
checks.batchRollback=stored('contact-07')===null&&s.getItem(failedFaithKey)===null&&!role('Person 07','business').checked&&
  s.getItem(storageKey('heartbeat.friendshipTagReview.v1:','contact-07'))===null&&failure.includes('2 not saved');
s.removeItem(externalKey);
role('Person 02','select').click();$('tag-batch-clear').click();
checks.clear=$('tag-batch-count').textContent==='0 selected'&&!role('Person 02','select').checked;
role('Person 02','select').click();batchToggle.click();
checks.exitClears=batch.hidden&&!role('Person 02','select');
batchToggle.click();
checks.noRetainedSelection=apply.textContent==='Apply to 0'&&!role('Person 02','select').checked;
batchToggle.click();chip('Person 03','Alpha').click();
const newTag=role('Person 03','new');newTag.value='Reusable';
keypress(newTag,'1');checks.typing=stored('contact-03').tags.join()==='Alpha';
keypress(newTag,'Enter');
checks.reused=stored('contact-03').tags.join()==='Alpha,Reusable'&&hasOrder('Beta,Alpha,Reusable')&&
  !pressed('Person 01','Reusable');
const setItem=win.Storage.prototype.setItem;
win.Storage.prototype.setItem=function(key,value){
  if(this===win.sessionStorage)throw new Error('quota');
  return setItem.call(this,key,value);
};
role('Person 01','new').value='Aardvark';role('Person 01','add').click();
checks.appendsInCreationOrder=hasOrder('Beta,Alpha,Reusable,Aardvark')&&pressed('Person 01','Aardvark')&&
  $('tag-status').textContent.includes('could not be saved for reload');
win.Storage.prototype.setItem=setItem;
role('Person 01','undo').click();
checks.undoNewTagOrder=hasOrder('Beta,Alpha,Reusable,Aardvark')&&!pressed('Person 01','Aardvark');
keypress(role('Person 10','pick'),'1');
checks.keyboard=stored('contact-10').tags.join()==='Beta'&&who()==='Person 10'&&names()[0]==='Person 01';
keypress(role('Person 10','pick'),'c');
const faithKey=PREFIX.replace('Tag','Status')+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-10']);
checks.keyboardFaith=JSON.parse(s.getItem(faithKey)).faith.after===true;
keypress(role('Person 10','faith'),'c');
const cleared=JSON.parse(s.getItem(faithKey));
checks.keyboardClear=cleared?.declined===true&&!cleared.faith&&!role('Person 10','faith').checked&&
  !win.heartbeatTriageSyncBridge.pending(10)?.body.changes.some(change=>change.contactId==='contact-10'&&change.christianStatus);
batchToggle.click();role('Person 01','select').click();
$('tag-page-next').click();
checks.forward=names()[0]==='Person 11'&&who()==='Person 11'&&$('tag-page-label').textContent.startsWith('Page 2 of 3')&&keys()===2&&
  hasOrder('Beta,Alpha,Reusable,Aardvark')&&$('tag-batch-count').textContent==='0 selected';
role('Person 11','select').click();batchTag('Reusable').click();apply.click();
checks.selectionStaysOnPage=stored('contact-01')===null&&stored('contact-11').tags.join()==='Reusable';
role('Person 11','undo').click();
batchToggle.click();
$('tag-page-prev').click();
checks.back=names()[0]==='Person 01'&&pressed('Person 03','Alpha')&&pressed('Person 03','Reusable')&&keys()===2;
pick('Person 03');
checks.correctable=who()==='Person 03'&&[...$('tag-draft').querySelectorAll('.tag span')].map(x=>x.textContent).join()==='Alpha,Reusable';
$('tag-page-next').click();$('tag-page-next').click();
checks.last=names().join()==='Person 21,Person 22,Person 23'&&$('tag-page-next').disabled&&$('tag-page-label').textContent.startsWith('Page 3 of 3')&&keys()===2;
keypress(role('Person 21','pick'),'j');keypress(role('Person 22','pick'),'k');
checks.nextPrev=who()==='Person 21'&&keys()===2;
$('tag-search').value='nobody';$('tag-search').dispatchEvent(new win.Event('input'));
checks.empty=names().length===0&&$('tag-pager').hidden&&$('tag-card').hidden&&
  $('tag-empty-text').textContent==='No contacts match your search in this view.'&&
  $('tag-page-prev').disabled&&$('tag-page-next').disabled;
checks.fits=[$('friendship-tags'),...$('friendship-tags').querySelectorAll('*')].every(el=>el.getBoundingClientRect().right<=376);
phase=2;frame.src=${JSON.stringify(pathToFileURL(page).href)};return;}
if(phase===2){const link=doc.querySelector('#friendship-tags a[href="triage.html"]');
checks.dashboardLinksOnly=link!==null&&!$('tag-page')&&!$('tag-contact')&&!doc.querySelector('.tag-item')&&
  $('connection-tag-editor').hidden&&!$('friendship-tag-data').textContent.includes('"christianStatus":');
phase=3;link.click();return;}
$('tag-queue-drafts').click();
checks.standaloneShares=win.location.href===${JSON.stringify(pathToFileURL(triage).href)}&&names().join()==='Person 03,Person 10'&&
  $('tag-pending-count').textContent==='0'&&doc.querySelector('a[href="dashboard.html"]')!==null&&!doc.getElementById('connections');
checks.reloadOrder=hasOrder('Beta,Alpha,Reusable,Aardvark');
keypress(role('Person 10','pick'),'1');
checks.reloadShortcut=stored('contact-10')===null&&hasOrder('Beta,Alpha,Reusable,Aardvark');
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);
`);
});

test('browser card edits, retries, Done, Skip and Undo preserve focus and queue order', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-viewport-synthetic-');
  const triage = path.join(folder, 'triage.html'), harness = path.join(folder, 'browser.html');
  const many = sheet(['', '', '', '']);
  many.tabs[0].values = [many.tabs[0].values[0], ...Array.from({ length: 23 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return [`contact-${n}`, `Person ${n}`, '[]', '[]', '[]', '[]', `[${i + 2}]`, '', '', ''];
  })];
  fs.writeFileSync(triage, renderTriagePage({ snapshot: project(many), observations: null, friendshipTagCatalogue: ['Alpha', 'Beta'] }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:375px;height:700px';
let phase=0;const checks={},PREFIX='heartbeat.friendshipTagDraft.v1:',TOLERANCE=2;
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const cardOf=name=>[...$('tag-page').children].find(li=>li.querySelector('strong').textContent===name);
const top=name=>cardOf(name).getBoundingClientRect().top;
const chip=(name,text)=>[...cardOf(name).querySelectorAll('button[data-role="tag"]')].find(b=>b.textContent===text);
const button=(name,role)=>cardOf(name).querySelector('button[data-role="'+role+'"]');
const stored=id=>{const v=s.getItem(PREFIX+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]));return v===null?null:JSON.parse(v);};
const selected=()=>{const li=$('tag-page').querySelector('[aria-current="true"]');return li&&li.querySelector('strong').textContent;};
const visible=el=>{const r=el.getBoundingClientRect();return r.top>=-1&&r.bottom<=win.innerHeight+1;};
const focusedPick=name=>doc.activeElement===button(name,'pick')&&visible(doc.activeElement);
const editorAway=()=>doc.activeElement!==$('tag-contact')&&!$('tag-details').open;
const steady=(name,before)=>Math.abs(top(name)-before)<=TOLERANCE;
if(phase===0){s.clear();phase=1;win.location.reload();return;}
checks.scrollable=doc.documentElement.scrollHeight>win.innerHeight+400;
win.scrollBy(0,top('Person 07')-60);
const scrolled=win.scrollY;
checks.middle=scrolled>200&&visible(cardOf('Person 07'))&&editorAway();
let before=top('Person 07');
chip('Person 07','Alpha').click();chip('Person 07','Beta').click();
checks.saved=JSON.stringify(stored('contact-07').tags)==='["Alpha","Beta"]'&&selected()==='Person 07'&&
  cardOf('Person 07').textContent.includes('Tags: Alpha, Beta')&&steady('Person 07',before)&&Math.abs(win.scrollY-scrolled)<=200;
checks.saveFocus=doc.activeElement===chip('Person 07','Beta')&&editorAway();
const setItem=win.Storage.prototype.setItem;win.Storage.prototype.setItem=function(){throw new Error('quota');};
button('Person 07','undo').click();
checks.undoPending=stored('contact-07').tags.join()==='Alpha,Beta'&&
  cardOf('Person 07').textContent.includes('Not saved')&&button('Person 07','retry')!==null;
win.Storage.prototype.setItem=setItem;button('Person 07','retry').click();
checks.undoRetried=stored('contact-07').tags.join()==='Alpha';
win.Storage.prototype.setItem=function(key,value){
  if(key.startsWith(PREFIX))throw new Error('quota');
  return setItem.call(this,key,value);
};
before=top('Person 09');chip('Person 09','Alpha').click();
checks.failureStays=stored('contact-09')===null&&selected()==='Person 09'&&steady('Person 09',before)&&
  $('tag-status').textContent.includes('Could not save')&&editorAway();
win.Storage.prototype.setItem=setItem;
button('Person 09','retry').click();
checks.retrySaved=stored('contact-09').tags.join()==='Alpha'&&selected()==='Person 09';
const completed=()=>win.heartbeatFriendshipTagChanges().completedContactIds??[];
const exported=()=>win.heartbeatFriendshipTagChanges().changes.map(change=>change.contactId);
checks.beforeDone=exported().length===0&&!completed().length;
button('Person 09','done').click();
checks.commitsAndReplenishes=!cardOf('Person 09')&&!!cardOf('Person 11')&&selected()==='Person 10'&&
  exported().join()==='contact-09'&&completed().join()==='contact-09'&&!$('tag-toast').hidden;
$('tag-toast-undo').click();
checks.doneUndo=!!cardOf('Person 09')&&!cardOf('Person 11')&&focusedPick('Person 09')&&
  stored('contact-09').tags.join()==='Alpha'&&!exported().length&&!completed().length;
button('Person 10','pick').scrollIntoView({block:'nearest'});button('Person 10','skip').click();
checks.skip=selected()==='Person 11'&&!cardOf('Person 10')&&focusedPick('Person 11')&&editorAway();
$('tag-undo').click();
checks.undo=selected()==='Person 10'&&cardOf('Person 11')===undefined&&focusedPick('Person 10')&&editorAway()&&
  s.getItem('heartbeat.friendshipTagSkip.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-10']))===null;
chip('Person 10','Beta').click();
button('Person 10','pick').dispatchEvent(new win.KeyboardEvent('keydown',{key:'j',bubbles:true,cancelable:true}));
checks.pageBoundary=stored('contact-10').tags.join()==='Beta'&&selected()==='Person 11'&&$('tag-page-label').textContent.startsWith('Page 2 of 3')&&
  focusedPick('Person 11')&&editorAway();
$('tag-queue-drafts').click();
const removeItem=win.Storage.prototype.removeItem;win.Storage.prototype.removeItem=function(){throw new Error('quota');};
button('Person 10','undo').click();
checks.undoRemovalPending=stored('contact-10').tags.join()==='Beta'&&button('Person 10','retry')!==null;
win.Storage.prototype.removeItem=removeItem;button('Person 10','retry').click();
checks.undoRemovalRetried=stored('contact-10')===null&&cardOf('Person 10')===undefined;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);
`);
});

test('browser store triage preserves newer journal drafts and distinguishes legacy heads and tombstones', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-journal-synthetic-'), triage = path.join(folder, 'triage.html');
  const workbookId = 'synthetic-journal-triage';
  const pages = renderStoreDashboard('synthetic', {
    workbookId, builtAt: now, window: resolvePeriod({ preset: '30d', timeZone: 'UTC', asOf: now }),
    people: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map<DashboardProjection['people'][number]>(id =>
      ({ id, name: `Fixture ${id.toUpperCase()}`, householdId: ['d', 'e', 'f', 'g'].includes(id) ? 'fixture-home' : null,
        interval: null, isSelf: 0 })),
    households: [{ id: 'fixture-home', label: 'Fixture home', interval: null }], methods: [], tags: [], sources: [],
    direct: [{ personId: 'd', platform: 'messenger', accountId: 'fixture-account', importId: 'synthetic-messenger', lastDay: now.slice(0, 10),
      latestDay: now.slice(0, 10), days: 1, medianGap: null, observedAt: now, latestObservedAt: now, coverage: 'partial' }],
    catalogue: ['Alpha', 'Beta'].map<DashboardProjection['catalogue'][number]>((label, i) =>
      ({ label, parents: [], location: { sheetId: 'tags', row: i + 2 } })),
    decisions: { workbookId, generation: 1, epoch: 1, entries: {}, operations: [], heads: [], priorTargets: 0, orphans: 0,
      legacyHeads: [
        { id: hash('legacy draft'), previous: null, target: ['draft', 'c'], action: 'draft',
          value: '{"base":[],"tags":["Legacy"]}', on: null, zone: null },
        { id: hash('unrelated draft'), previous: null, target: ['draft', 'e'], action: 'draft',
          value: '{"base":[],"tags":["Beta"]}', on: null, zone: null },
        { id: hash('unrelated review'), previous: null, target: ['tag-review', 'e'], action: 'tag-review',
          value: 'pending', on: null, zone: null },
        { id: hash('business review'), previous: null, target: ['tag-review', 'f'], action: 'tag-review',
          value: 'business', on: null, zone: null }
      ],
      chart: { hide: [], show: [], business: [], person: [], combine: [], lines: { direct: true, text: true, group: true } } },
    history: null, sourceDigest: hash('synthetic journal triage'), peopleTab: 'Fixture people'
  });
  fs.writeFileSync(triage, pages['triage.html']);
  fs.writeFileSync(path.join(folder, 'connections.html'), pages['connections.html']);
  runChecks(path.join(folder, 'browser.html'), `
const src=${JSON.stringify(pathToFileURL(triage).href)},stale=document.createElement('iframe'),fresh=document.createElement('iframe');
const checks={};
const $=(frame,id)=>frame.contentDocument.getElementById(id);
const role=(frame,id,name)=>frame.contentDocument.querySelector('[data-contact-id="'+id+'"] [data-role="'+name+'"]');
const chip=(frame,id,label)=>[...frame.contentDocument.querySelectorAll('[data-contact-id="'+id+'"] [data-role="tag"]')]
  .find(button=>button.textContent===label);
stale.onload=()=>{fresh.src=src;document.body.append(fresh);};
fresh.onload=()=>{
  const journal=fresh.contentWindow.heartbeatDecisions,head=id=>journal.get(['draft',id]);
  const review=id=>journal.get(['tag-review',id]);
  const value=JSON.stringify({base:[],tags:['Beta']});
  journal.save(['draft','a'],'draft',value);
  const newer=head('a');
  journal.save(['draft','b'],'draft',value);
  journal.save(['draft','b'],'draft',null);
  const removed=head('b');
  $(fresh,'tag-queue-all').click();
  chip(fresh,'c','Alpha').click();
  const first=head('c');
  chip(fresh,'c','Beta').click();
  const second=head('c');
  checks.legacyThenJournal=first?.previous===null&&second?.previous===first?.id&&
    JSON.parse(second.value).tags.join()==='Legacy,Alpha,Beta';
  $(stale,'tag-batch-toggle').click();
  role(stale,'a','select').click();
  $(stale,'tag-batch-tags').querySelector('button').click();
  $(stale,'tag-batch-business').value='true';
  $(stale,'tag-batch-apply').click();
  checks.staleBatch=head('a')?.id===newer?.id&&head('a')?.value===value&&review('a')===null&&
    !role(stale,'a','business').checked&&$(stale,'tag-status').textContent.includes('changed in another page');
  role(stale,'b','done').click();
  checks.staleDone=!!role(stale,'b','done')&&review('b')===null&&removed?.value===null&&
    $(stale,'tag-status').textContent.includes('changed in another page');
  stale.onload=()=>{
    role(stale,'b','done').click();
    checks.currentTombstone=review('b')?.value==='done'&&head('b')?.id===removed?.id&&!role(stale,'b','done');
    const firstDone=review('b');
    fresh.onload=()=>{
      const current=fresh.contentWindow.heartbeatDecisions,completion=()=>current.get(['tag-review','b']);
      $(fresh,'tag-queue-done').click();
      role(fresh,'b','reopen').click();
      role(fresh,'b','done').click();
      const newerDone=completion();
      $(stale,'tag-toast-undo').click();
      checks.staleDoneUndo=newerDone?.value==='done'&&newerDone.id!==firstDone?.id&&
        completion()?.id===newerDone.id&&$(stale,'tag-status').textContent.includes('Could not save the review');
      finishBrowserCheck(checks);
    };
    fresh.contentWindow.location.reload();
  };
  stale.contentWindow.location.reload();
};
const chart=document.createElement('iframe');
chart.onload=async()=>{
  const win=chart.contentWindow,doc=chart.contentDocument;
  await win.heartbeatConnectionsReady;
  const journal=win.heartbeatDecisions;
  const person=JSON.parse($(chart,'connections-data').textContent).nodes.find(n=>n.label==='Fixture D');
  const mark=doc.querySelector('[data-network-node="'+person.id+'"]');
  mark.dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
  const edit=$(chart,'connection-edit-tags');
  if(edit.hidden)throw new Error('Linked store person has no Edit tags action: '+$(chart,'tag-status').textContent);
  edit.click();
  const first=$(chart,'connection-tag-choices').querySelector('button');
  if(!first)throw new Error('Store editor has no tag choices: '+$(chart,'tag-status').textContent);
  first.click();
  const draft=()=>journal.get(['draft','d']);
  checks.storeInlineDraft=JSON.parse(draft().value).tags.join()==='Alpha'&&
    $(chart,'connection-tags').textContent==='Alpha'&&!win.heartbeatTriageSyncBridge&&!!mark.querySelector('.connection-tag-mark');
  const pressH=target=>target.dispatchEvent(new win.KeyboardEvent('keydown',{key:'h',bubbles:true}));
  const otherDraft=()=>journal.get(['draft','e']);
  const undo=$(chart,'connection-tag-undo');
  pressH($(chart,'connection-tag-filter'));
  checks.storeHouseholdWaitsForExplicitAction=JSON.parse(otherDraft().value).tags.join()==='Beta'&&!$(chart,'connection-tag-household').hidden;
  pressH($(chart,'connection-tag-choices').querySelector('button'));
  checks.storeHouseholdShortcut=JSON.parse(otherDraft().value).tags.join()==='Beta,Alpha'&&
    journal.get(['tag-review','e'])?.value==='pending'&&!journal.get(['draft','f']);
  undo.click();
  checks.storeHouseholdUndo=JSON.parse(otherDraft().value).tags.join()==='Beta'&&JSON.parse(draft().value).tags.join()==='Alpha';
  undo.click();
  checks.storeInlineUndo=draft()?.value===null&&$(chart,'connection-tags').textContent==='No tags yet'&&
    !mark.querySelector('.connection-tag-mark');
  const peer=document.createElement('iframe');
  await new Promise(resolve=>{peer.onload=resolve;peer.src=chart.src;document.body.append(peer);});
  await peer.contentWindow.heartbeatConnectionsReady;
  const other=peer.contentWindow.heartbeatDecisions;
  const observe=write=>new Promise(resolve=>{
    win.addEventListener('storage',resolve,{once:true});
    if(!write())throw new Error('Peer draft or review was not stored');
  });
  $(chart,'connection-tag-choices').querySelector('button').click();
  pressH($(chart,'connection-tag-choices').querySelector('button'));
  const thirdDraft=()=>journal.get(['draft','g']);
  const newValue=JSON.stringify({base:[],tags:['Beta']});
  await observe(()=>other.save(['draft','e'],'draft',newValue));
  const peerHead=otherDraft().id;
  checks.storeHouseholdOtherDraft=JSON.parse(thirdDraft().value).tags.join()==='Alpha';
  undo.click();
  checks.storeHouseholdPartialUndo=thirdDraft().value===null&&otherDraft().id===peerHead&&otherDraft().value===newValue&&JSON.parse(draft().value).tags.join()==='Alpha';
  $(chart,'connection-tag-done').click();
  checks.storeInlineDone=journal.get(['tag-review','d'])?.value==='done'&&
    journal.get(['tag-review','e'])?.value==='pending'&&JSON.parse(otherDraft().value).tags.join()==='Beta'&&
    journal.get(['tag-review','f'])?.value==='business'&&!journal.get(['draft','f'])&&
    $(chart,'connection-tag-saving').querySelector('a').hash==='#decision-transfer-export';
  edit.click();
  const reopen=$(chart,'connection-tag-reopen'),choices=$(chart,'connection-tag-choices');
  choices.querySelector('button').click();
  checks.storeDoneReadOnly=doc.activeElement===reopen&&choices.querySelector('button').disabled&&
    journal.get(['tag-review','d']).value==='done'&&JSON.parse(draft().value).tags.join()==='Alpha';
  undo.click();
  checks.storeDoneUndo=journal.get(['tag-review','d']).value==='pending'&&!choices.querySelector('button').disabled;
  $(chart,'connection-tag-done').click();
  edit.click();reopen.click();
  checks.storeReopensExplicitly=journal.get(['tag-review','d']).value==='pending'&&!choices.querySelector('button').disabled;
  $(chart,'connection-tag-done').click();
  edit.click();
  const firstDone=journal.get(['tag-review','d']).id;
  await observe(()=>other.save(['tag-review','d'],'tag-review','reopened'));
  checks.storeExternalReopen=reopen.hidden&&!choices.querySelector('button').disabled;
  await observe(()=>other.save(['tag-review','d'],'tag-review','done'));
  checks.storeExternalDone=journal.get(['tag-review','d']).id!==firstDone&&undo.disabled&&!reopen.hidden;
  await observe(()=>other.save(['draft','d'],'draft',null));
  checks.storeExternalTombstone=$(chart,'connection-tags').textContent==='No tags yet'&&!mark.querySelector('.connection-tag-mark');
  peer.remove();
  stale.src=src;document.body.append(stale);
};
chart.src=new URL('connections.html',src);document.body.append(chart);
`);
});

test('browser handoff leaves a failed second draft save visible and retryable', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-handoff-retry-synthetic-'), triage = path.join(folder, 'triage.html');
  const value = sheet(['', '', '', '']);
  fs.writeFileSync(triage, renderTriagePage({ snapshot: project(value), observations: null, friendshipTagCatalogue: ['Alpha'] }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');
frame.onload=()=>{
  const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),a='contact-a',b='contact-b';
  const role=(id,name)=>doc.querySelector('[data-contact-id="'+id+'"] [data-role="'+name+'"]');
  const key=id=>'heartbeat.friendshipTagDraft.v1:'+JSON.stringify([${JSON.stringify(value.spreadsheetId)},${JSON.stringify(value.selectedTab)},id]);
  const stored=id=>JSON.parse(win.localStorage.getItem(key(id)));
  for(const id of [a,b]){role(id,'tag').click();role(id,'done').click();}
  const write=win.Storage.prototype.setItem;
  win.Storage.prototype.setItem=function(k,v){if(k===key(b))throw new Error('quota');return write.call(this,k,v);};
  win.HTMLAnchorElement.prototype.click=()=>{};
  $('tag-download-private').click();
  const warned=$('tag-status').textContent.includes('Some choices could not be saved');
  win.Storage.prototype.setItem=write;
  $('tag-queue-done').click();
  const retry=role(b,'retry'),unsaved=warned&&!!stored(a)?.exportedAt&&!stored(b)?.exportedAt&&
    !!retry&&retry.closest('.tag-item').querySelector('.tag-card-summary').textContent.includes('Not saved')&&!role(a,'retry');
  retry?.click();
  finishBrowserCheck({unsaved,retried:!!stored(b)?.exportedAt&&!role(b,'retry')});
};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);
`);
});

test('browser no-tag Done is distinct from Skip and survives reload and reconstructed triage', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-done-synthetic-');
  const triage = path.join(folder, 'triage.html'), rebuilt = path.join(folder, 'rebuilt.html');
  const value = sheet(['', '', '', '']);
  fs.writeFileSync(triage, renderTriagePage({ snapshot: project(value), observations: null }));
  fs.writeFileSync(rebuilt, renderTriagePage({
    snapshot: project({ ...value, retrievedAt: '2026-12-02T12:00:00.000Z' }), observations: null
  }));
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe'),checks={};
let phase=0,handoff;
frame.onload=()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
const ids=()=>[...$('tag-page').children].map(li=>li.dataset.contactId).join();
const role=(id,name)=>doc.querySelector('[data-contact-id="'+id+'"] [data-role="'+name+'"]');
const a='contact-a',b='contact-b',c='contact-c';
if(phase===0){win.localStorage.clear();phase++;win.location.reload();return;}
if(phase===1){
  const key=(target,key)=>target.dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  checks.nameEnterUnchanged=key(role(b,'pick'),'Enter')&&ids()===[a,b,c].join();
  role(b,'pick').click();
  checks.nameSelects=role(b,'pick').getAttribute('aria-pressed')==='true'&&!win.heartbeatFriendshipTagChanges().completedContactIds;
  key(role(a,'pick'),'d');
  role(b,'skip').click();
  checks.differentQueues=ids()===c&&win.heartbeatTriageSyncBridge.pending(10)===null;
  $('tag-queue-skipped').click();checks.skipDefers=ids()===b;
  $('tag-queue-done').click();checks.doneCompletes=ids()===a&&!role(a,'skip')&&!role(a,'tag')&&!!role(a,'reopen');
  const NativeBlob=win.Blob,anchor=win.HTMLAnchorElement.prototype;
  win.Blob=class extends NativeBlob{constructor(parts,options){super(parts,options);handoff=JSON.parse(parts[0]);}};
  anchor.click=()=>{};
  $('tag-download-private').click();
  checks.completionOnlyHandoff=handoff?.completedContactIds.join()===a&&handoff.changes.length===0;
  phase++;win.location.reload();return;
}
if(phase===2){
  checks.reloadKeepsDone=ids()===c;
  $('tag-queue-done').click();checks.reloadListsDone=ids()===a;
  role(a,'reopen').click();
  checks.reopen=ids()===[a,c].join()&&win.heartbeatFriendshipTagChanges().completedContactIds===undefined;
  win.heartbeatLoadFriendshipTagChanges(JSON.stringify(handoff));
  checks.importRespectsReopen=ids()===[a,c].join();
  win.localStorage.clear();
  phase++;frame.src=${JSON.stringify(pathToFileURL(rebuilt).href)};return;
}
checks.rebuildStartsFresh=ids()===[a,b,c].join();
win.heartbeatLoadFriendshipTagChanges(JSON.stringify(handoff));
checks.rebuildReappliesCompletion=ids()===[b,c].join();
$('tag-queue-done').click();checks.rebuildListsDone=ids()===a;
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);
`);
});

test('browser Done undo cannot revert an identical newer completion in another tab', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-done-undo-synthetic-'), triage = path.join(folder, 'triage.html');
  const value = sheet(['', '', '', '']);
  fs.writeFileSync(triage, renderTriagePage({ snapshot: project(value), observations: null }));
  runChecks(path.join(folder, 'browser.html'), `
const src=${JSON.stringify(pathToFileURL(triage).href)},old=document.createElement('iframe'),fresh=document.createElement('iframe');
const $=(frame,id)=>frame.contentDocument.getElementById(id);
const role=(frame,name)=>frame.contentDocument.querySelector('[data-contact-id="contact-a"] [data-role="'+name+'"]');
const key='heartbeat.friendshipTagReview.v1:'+JSON.stringify([${JSON.stringify(value.spreadsheetId)},${JSON.stringify(value.selectedTab)},'contact-a']);
old.onload=()=>{
  role(old,'done').click();
  const storage=old.contentWindow.localStorage,first=storage.getItem(key);
  fresh.onload=()=>{
    $(fresh,'tag-queue-done').click();
    role(fresh,'reopen').click();
    role(fresh,'done').click();
    const latest=storage.getItem(key);
    $(old,'tag-toast-undo').click();
    finishBrowserCheck({newCompletion:!!latest&&latest!==first,retained:storage.getItem(key)===latest&&
      $(old,'tag-status').textContent.includes('Could not save the review')&&
      fresh.contentWindow.heartbeatFriendshipTagChanges().completedContactIds?.join()==='contact-a'});
  };
  fresh.src=src;document.body.append(fresh);
};
old.src=src;document.body.append(old);
`);
});

// Synthetic hierarchy only: two communities each imply a region, one region implies an area (transitive) and one community
// implies both regions (shared parents).
const PLACES = ['Community A', 'Community B', 'Community C', 'Region A', 'Region B', 'Area X'];
const LINKS = [{ child: 'Community A', parent: 'Region A' }, { child: 'Community B', parent: 'Region B' },
  { child: 'Region A', parent: 'Area X' }, { child: 'Community C', parent: 'Region A' }, { child: 'Community C', parent: 'Region B' }];
const placeCatalogue = (relationships: unknown = LINKS) => ({ schemaVersion: 1, dataClass: 'synthetic', kind: 'friendship-tag-catalogue',
  tags: PLACES, relationships });

test('catalogue relationships are validated and resolve transitively, deduplicated and without losing explicit parents', () => {
  assert.deepEqual(parseFriendshipTagCatalogue(catalogue(), 'synthetic'), { tags: LABELS, relationships: [] }, 'flat catalogues are unchanged');
  // Relationships match labels by the canonical comparison and keep the catalogue spelling.
  assert.deepEqual(parseFriendshipTagCatalogue(placeCatalogue([{ child: 'community a', parent: 'REGION A' }]), 'synthetic').relationships,
    [{ child: 'Community A', parent: 'Region A' }]);
  const { relationships } = parseFriendshipTagCatalogue(placeCatalogue(), 'synthetic');
  assert.deepEqual(relationships, LINKS);
  for (const invalid of [{}, 'Community A', [{ child: 'Community A' }], [{ child: 'Community A', parent: 'Region A', extra: 1 }],
    [{ child: 'Community A', parent: 'Unknown' }], [{ child: 'Community A', parent: 'community a' }],
    [{ child: 'Community A', parent: 'Region A' }, { child: 'community a', parent: 'region a' }],
    [{ child: 'Region A', parent: 'Area X' }, { child: 'Area X', parent: 'Community A' }, { child: 'Community A', parent: 'Region A' }],
    [{ child: ' Community A', parent: 'Region A' }], Array.from({ length: 501 }, () => LINKS[0])]) {
    assert.throws(() => parseFriendshipTagCatalogue(placeCatalogue(invalid), 'synthetic'),
      (error: { code?: string }) => error.code === 'invalid_friendship_tag_catalogue', JSON.stringify(invalid).slice(0, 120));
  }
  const resolve = createFriendshipTagResolver(relationships, friendshipTagKey);
  assert.deepEqual(resolve(['Community A']), { effective: ['Community A', 'Region A', 'Area X'],
    inherited: [{ tag: 'Region A', via: ['Community A'] }, { tag: 'Area X', via: ['Community A'] }] }, 'transitive');
  assert.deepEqual(resolve(['Community A', 'Community C']).effective, ['Community A', 'Community C', 'Region A', 'Area X', 'Region B']);
  assert.deepEqual(resolve(['Community A', 'Community C']).inherited[0], { tag: 'Region A', via: ['Community A', 'Community C'] },
    'a parent shared by two children appears once and stays while either remains');
  assert.deepEqual(resolve(['Community C']).effective, ['Community C', 'Region A', 'Region B', 'Area X'], 'more than one parent');
  assert.deepEqual(resolve(['Community A', 'region a']), { effective: ['Community A', 'region a', 'Area X'],
    inherited: [{ tag: 'Area X', via: ['Community A', 'region a'] }] }, 'an explicit parent stays explicit in its own spelling');
  assert.deepEqual(resolve(['Neighbors']), { effective: ['Neighbors'], inherited: [] });
  const snapshot = project(sheet(['', '["Community A"]', '', '']));
  const data = tagData(renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: PLACES, friendshipTagRelationships: LINKS }));
  assert.deepEqual([data.catalogue, data.relationships], [PLACES, LINKS]);
  assert.deepEqual(snapshot.contacts[1].sheet.friendshipTags, ['Community A'], 'Sheet tags stay explicit; nothing is rewritten');
  assert.equal(Object.hasOwn(tagData(renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: PLACES })), 'relationships'), false);
  assert.throws(() => renderTriagePage({ snapshot, observations: null, friendshipTagRelationships: LINKS }),
    (error: { code?: string }) => error.code === 'invalid_friendship_tag_catalogue', 'relationships need their catalogue');
  assert.throws(() => renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: PLACES,
    friendshipTagRelationships: [{ child: 'Region A', parent: 'Community A' }, ...LINKS] }),
  (error: { code?: string }) => error.code === 'invalid_friendship_tag_catalogue', 'cycles are rejected when rendering too');
});

test('tag plans write explicit tags only and carry inherited tags for review without treating them as selections', () => {
  const value = sheet(['', '["Community A"]', '', '']), bytes = encode(value);
  const plan = planFriendshipTags(changes(value, [{ contactId: 'contact-a', before: [], after: ['Community B'], inheritedAfter: ['Region B'] },
    { contactId: 'contact-b', before: ['Community A'], after: ['Community A', 'Region A'] }] as never), bytes);
  assert.deepEqual(plan.updates.map(update => [update.contactId, update.value, update.inheritedAfter]),
    [['contact-a', '["Community B"]', ['Region B']], ['contact-b', '["Community A","Region A"]', undefined]]);
  const applied = sheet(['["Community B"]', '["Community A","Region A"]', '', '']);
  assert.equal(friendshipTagReadback(plan, 'c'.repeat(64), encode(applied)).status, 'applied');
  for (const inheritedAfter of [[], 'Region B', ['Community B'], ['community b'], ['Region B', 'region b']]) {
    assert.throws(() => planFriendshipTags(changes(value, [{ contactId: 'contact-a', before: [], after: ['Community B'], inheritedAfter }] as never),
      bytes), /inheritedAfter|friendship/i, JSON.stringify(inheritedAfter));
  }
});

test('group tag downloads plan only known Sheet rows, not chart drafts or remembered rosters', () => {
  const value = sheet(), identity = 'a'.repeat(64), group = 'b'.repeat(64);
  const groupTagging = { chartTags: [[identity, ['Neighbors']]], rules: [[group, 'Neighbors', [identity]]] };
  const row = { contactId: 'contact-a', before: [] as string[], after: ['Neighbors'] };
  const plan = planFriendshipTags(changes(value, [row], { groupTagging }), encode(value));
  assert.deepEqual(plan.updates.map(update => update.contactId), ['contact-a']);
  assert.throws(() => planFriendshipTags(changes(value, [], { groupTagging }), encode(value)), /no Sheet changes/);
  assert.throws(() => planFriendshipTags(changes(value, [row], {
    groupTagging: { ...groupTagging, chartTags: [['contact-a', ['Neighbors']]] }
  }), encode(value)), /Invalid local group tag drafts/);
});

test('group review uses exact membership evidence and preserves observed calendar days', () => {
  const snapshot = project(sheet()), timeZone = 'America/Los_Angeles';
  const group: MuseRecency['records'][number] = { chatType: 'group', reportedChatId: 'local-overlap-1',
    groupName: 'Muse Circle', participants: [{ id: '100002', name: 'Ben Fixture' }],
    nativeEvidenceVerified: false, reportedLatestSentAt: '2026-12-01T02:00:00Z' };
  const graph = connectionModel({ contacts: snapshot.contacts, timeZone,
    muse: [{ source: 'messenger', records: [group], retrievedAt: now }],
    observations: { period: resolvePeriod({ preset: '7d', timeZone, asOf: now }),
      messages: [{ threadUiId: 'fixture', inferredLocalDate: '2026-11-29', requestedWindowMembership: 'inferred-inside' }],
      groupThreads: [{ threadUiId: 'fixture', groupName: 'Messages Circle' }],
      threads: [{ threadUiId: 'fixture', sourceThreadUiId: 'provider-thread', scope: 'fixture-scope', kind: 'group',
        displayedActivityDay: '2026-12-01',
        participants: [{ key: 'fixture-member', phones: ['+15550000002'], isSelf: false }] }] } });
  const [messages, messenger] = groupTagData(snapshot, graph).groups;
  assert.equal(graph.nodes.filter(node => node.label === 'Ben Fixture').length, 1, 'the chart can still join by name');
  assert.equal(messages.name, 'Messages Circle');
  assert.equal(messages.latest, 'Dec 1, 2026');
  assert.equal(messages.members[0].contactId, 'contact-b');
  assert.equal(messenger.latest, 'Nov 30, 2026');
  assert.equal(messenger.members[0].contactId, undefined, 'the name join does not authorize a Sheet draft for this group');
  assert.equal(messenger.key, null, 'a capture-scoped group can be tagged but cannot remember a rule');
  assert.ok(messenger.members[0].id);
});

test('group review distinguishes captured counts from missing rosters and native IDs from overlap aliases', () => {
  const snapshot = project(sheet());
  const localId = 'local-' + hash('fixture native thread').slice(0, 32);
  const record: NativeMetaInput['records'][number] = { chatType: 'group', reportedChatId: localId,
    participants: [{ id: '100011', name: 'Native Fixture' }], reportedLatestSentAt: now };
  const native: NativeMetaInput = { source: 'messenger', profile: 'messenger-secure-storage-v1', profileStatus: 'canary-passed',
    runId: '0'.repeat(36), accountId: 'owner-fixture', archiveSha256: 'a'.repeat(64), retrievedAt: now, builtAt: now,
    expiresAt: '2027-06-01T00:00:00.000Z', retentionBasis: 'fixture', limitations: [], gaps: ['Partial fixture'],
    inputDigest: 'b'.repeat(64), records: [record] };
  const projectGroups = (input: NativeMetaInput, muse: MuseRecency[] = []) =>
    connectionModel({ contacts: snapshot.contacts, muse: mergeNativeMeta(muse, [input]).graph,
      observations: { messages: [], groupThreads: [{ threadUiId: 'known', groupName: 'Captured Circle' },
        { threadUiId: 'unknown', groupName: 'Uncaptured Circle' }],
      threads: [{ threadUiId: 'known', kind: 'group', incremental: true,
        participants: [{ key: 'one', phones: [], isSelf: false }, { key: 'two', phones: [], isSelf: false }] },
      { threadUiId: 'unknown', kind: 'group', incremental: true, participants: null }] } });
  const graph = projectGroups(native);
  const groups = groupTagData(snapshot, graph)?.groups ?? [];
  assert.equal(groups.find(g => g.name === 'Captured Circle')?.count, 2);
  assert.equal(groups.find(g => g.name === 'Uncaptured Circle')?.count, null);
  const key = graph.chats.find(chat => chat.platform === 'messenger')?.groupReviewKey;
  assert.ok(key);
  const refreshed = projectGroups({ ...native, retrievedAt: '2026-12-02T12:00:00.000Z',
    records: [{ ...record, participants: [...record.participants, { id: '100012', name: 'Later Native Fixture' }] }] });
  assert.equal(refreshed.chats.find(chat => chat.platform === 'messenger')?.groupReviewKey, key);
  const overlap = projectGroups(native, [{ source: 'messenger', retrievedAt: now, gaps: [],
    records: [{ ...record, participants: [{ id: '100013', name: 'Separate Fixture' }], nativeEvidenceVerified: false }] }]);
  assert.deepEqual(overlap.chats.filter(chat => chat.platform === 'messenger').map(chat => chat.groupReviewKey),
    [undefined, undefined], 'an overlap alias and an unproven Muse local ID cannot own a rule');
});

test('browser group tagging reviews exceptions, applies and undoes together, and offers later members explicitly', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'group-tags-synthetic-'), value = sheet(['', '["Community A"]', '', '']);
  value.tabs[0].values = value.tabs[0].values.map((row, index) => [...row, index === 0 ? 'Business' : index === 4 ? true : '']);
  value.tabs[0].values[4][3] = '[{"label":"Work","value":"shop@example.invalid"}]';
  value.tabs[0].values.push(['contact-skip', 'Skip Fixture', '[]', '[{"label":"Home","value":"skip@example.invalid"}]',
    '[]', '[]', '[8]', '', null, '', ''],
  ['contact-chart', 'Chart Fixture', '[]', '[]', '[{"label":"Mobile","value":"+15550000005"}]', '[]', '[9]', '', null, '', ''],
  ['contact-later', 'Late Fixture', '[]', '[{"label":"Home","value":"late@example.invalid"}]', '[]', '[]', '[10]', '', null, '', '']);
  const snapshot = project(value);
  const participant = (id: string, name: string) => ({ id, name });
  const owner = participant('100001', 'Owner Fixture'), chartOnly = participant('100005', 'Chart Fixture'),
    exception = participant('100006', 'Skip Fixture'), newcomer = participant('100007', 'New Fixture');
  const roster = [owner, participant('100002', 'ada@example.invalid'), participant('100003', 'b1@example.invalid'),
    participant('100004', 'shop@example.invalid'), chartOnly, exception];
  function graph(later: boolean) {
    const circle: MuseRecency['records'][number] = {
      chatType: 'group', reportedChatId: 'circle', reportedLatestSentAt: now, groupName: 'Fixture Circle', nativeEvidenceVerified: false,
      participants: later ? [newcomer, { id: null, name: 'late@example.invalid' }, ...[...roster].reverse().map(member =>
        member === exception ? participant(member.id, 'skip@example.invalid') : member)] : roster };
    const other = { ...circle, reportedChatId: 'other', groupName: 'Other Circle',
      participants: [owner, later ? exception : participant('100009', 'late@example.invalid')] };
    const partial = { ...circle, reportedChatId: 'partial', groupName: 'Partial Circle',
      participants: [owner, { id: null, name: 'River Fixture' }] };
    const muse: Exclude<MuseRecency, { source: 'whatsapp' }>[] = [{ source: 'messenger', retrievedAt: later ? '2026-12-02T12:00:00.000Z' : now,
      selfIds: [owner.id], gaps: [], records: later ? [other, circle, partial] : [circle, other, partial] }];
    if (!later) muse.push({ source: 'instagram', retrievedAt: now, gaps: [], records: [{
      chatType: 'direct', reportedChatId: 'fixture-native', reportedLatestSentAt: now, nativeEvidenceVerified: false,
      participants: [participant('100008', 'Unlinked Fixture')]
    }] });
    return connectionModel({ contacts: snapshot.contacts, muse, timeZone: 'UTC', observations: later ? {
      messages: [], groupThreads: [{ threadUiId: 'group-thread', groupName: 'Messages Circle' }],
      threads: [{ threadUiId: 'group-thread', kind: 'group',
        participants: [{ key: 'chart-member', phones: ['+15550000005'], isSelf: false }] }]
    } : null });
  }
  const catalogue = { friendshipTagCatalogue: [...PLACES, 'Neighbors', 'Private Review', 'Retired Choice'],
    friendshipTagRelationships: LINKS, friendshipTagRules: {
      christianDefaultTags: ['Private Review'], retiredTags: [{ tag: 'Retired Choice' }]
    } };
  const options: Parameters<typeof renderTriagePage>[0] = { snapshot, graph: graph(false), observations: null, ...catalogue };
  const rebuilt = { ...options, graph: graph(true) };
  assert.equal(rebuilt.graph.nodes.find(n => n.label === 'Chart Fixture').inferredSheetLink, true);
  const linkPeopleIds = options.graph.nodes.filter(n => n.label === 'Chart Fixture' || n.label === 'Unlinked Fixture').map(n => n.id);
  for (const [name, html] of [['dashboard.html', renderDashboard({ ...options, suggestions: [], linkPeopleIds })],
    ['triage.html', renderTriagePage(options)], ['without-groups.html', renderTriagePage({ ...options, graph: undefined })],
    ['rebuilt.html', renderTriagePage(rebuilt)],
    ['rebuilt-dashboard.html', renderDashboard({ ...rebuilt, suggestions: [],
      linkPeopleIds: rebuilt.graph.nodes.filter(n => n.inferredSheetLink).map(n => n.id) })]]) {
    fs.writeFileSync(path.join(folder, name), html);
  }
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');frame.style.cssText='width:1280px;height:900px';
let phase=0,download;const checks={};
frame.onload=async()=>{
 const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
 const draft=()=>win.heartbeatFriendshipTagChanges(),dialog=$('tag-group-dialog');
 const groupRow=name=>[...$('tag-group-list').children].find(li=>li.querySelector('strong')?.textContent===name);
 const circle=()=>groupRow('Fixture Circle');
 const offer=(tag='Community A')=>[...circle().querySelectorAll('button')].find(b=>b.textContent==='Review new members: '+tag);
 const choice=text=>[...$('tag-group-choices').children].find(b=>b.textContent===text);
 const member=text=>[...$('tag-group-members').querySelectorAll('label')].find(el=>el.textContent.startsWith(text))?.firstElementChild;
 const settle=()=>new Promise(resolve=>win.setTimeout(resolve,10));
 if(phase===0||phase===4){
   const model=JSON.parse($('connections-data').textContent);
   if(!$('older-filter').checked)$('older-filter').click();
   const selectGroup=label=>{
     const group=model.groups.find(n=>n.label===label);
     doc.querySelector('[data-network-node="'+group.id+'"]').dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
     return group;
   };
   const group=selectGroup('Fixture Circle');
   const link=$('connection-tag-members');
   if(phase===0){
     checks.chartAction=!link.hidden&&link.hash.startsWith('#tag-group=');
     const groupButton=$('connection-tag-group'),bridge=win.heartbeatTriageSyncBridge;
     const adaId=model.nodes.find(n=>n.label==='Ada Fixture').id;
     const roster=()=>doc.querySelector('button[data-network-member="'+adaId+'"]');
     const map=doc.querySelector('#connections-map .gn-map'),initialCamera=map.getAttribute('viewBox');
     groupButton.click();
     checks.groupOpensInPlace=!dialog.hidden&&doc.activeElement===$('tag-group-find')&&
       groupButton.getAttribute('aria-expanded')==='true'&&groupButton.getAttribute('aria-label')==='Tag group';
     const currentTags=name=>doc.querySelector('[aria-label="Current tags for '+name+'"]');
     checks.groupDefaults=member('Ada Fixture').checked&&member('Ben Fixture').checked&&
       member('Chart Fixture').disabled&&!member('Owner Fixture')&&!$('tag-group-members').textContent.includes('Business')&&
       currentTags('Ben Fixture').querySelector('.inherited').textContent.includes('Region A');
     const reviewLink=$('tag-group-link');
     checks.groupLinksOnlyMembers=!reviewLink.hidden&&reviewLink.pathname.endsWith('/link-people.html')&&
       new URLSearchParams(reviewLink.hash.slice(1)).getAll('member').join()===model.nodes.find(n=>n.label==='Chart Fixture').id;
     choice('Private Review').click();
     checks.groupRoutesDefaultsToTriage=!choice('Retired Choice')&&bridge.pending(10)===null&&
       $('tag-group-issue').textContent.includes($('connection-tag-members').textContent)&&
       $('connection-tag-members').pathname.endsWith('/triage.html')&&$('tag-group-apply').disabled;
     member('Ben Fixture').click();
     choice('Community A').click();
     choice('Neighbors').click();
     checks.groupPicksParentAndKeepsException=choice('Region A').classList.contains('inherited')&&
       !member('Ben Fixture').checked&&$('tag-group-selection').textContent.startsWith('1 selected');
     $('tag-group-apply').click();
     checks.groupSkipsUnchecked=bridge.pending(10)?.body.changes.map(c=>c.contactId).join()==='contact-a';
     $('tag-group-undo').click();
     member('Ben Fixture').click();
     $('tag-group-apply').click();
     const batch=bridge.pending(10)?.body.changes;
     checks.groupAppliesTwoAtOnce=batch?.map(c=>c.contactId).join()==='contact-a,contact-b'&&
       !Object.hasOwn(bridge.pending(10).body,'groupTagging')&&
       batch[0].after.join()==='Community A,Neighbors'&&batch[1].after.join()==='Community A,Neighbors'&&
       currentTags('Ada Fixture').textContent.includes('Region A')&&roster()?.classList.contains('connection-member-tagged')&&
       map.getAttribute('viewBox')===initialCamera;
     let groupBlob;
     const groupURL=win.URL.createObjectURL, groupAnchor=win.HTMLAnchorElement.prototype.click;
     win.URL.createObjectURL=value=>{groupBlob=value;return groupURL.call(win.URL,value);};
     win.HTMLAnchorElement.prototype.click=()=>{};
     $('connection-tag-download').click();
     win.URL.createObjectURL=groupURL;win.HTMLAnchorElement.prototype.click=groupAnchor;
     const groupPayload=groupBlob&&JSON.parse(await groupBlob.text());
     checks.groupDownload=groupPayload?.changes.map(c=>c.contactId).join()==='contact-a,contact-b'&&
       groupPayload.groupTagging?.chartTags.length===0;
     $('tag-group-undo').click();
     checks.groupSingleUndo=bridge.pending(10)===null&&$('tag-group-undo').hidden&&
       currentTags('Ada Fixture').textContent==='No tags yet'&&!roster()?.classList.contains('connection-member-tagged')&&
       map.getAttribute('viewBox')===initialCamera;
     $('tag-group-apply').click();
     selectGroup('Other Circle');groupButton.click();
     choice('Neighbors').click();$('tag-group-apply').click();
     const savedGroups=JSON.parse($('group-tag-data').textContent);
     const ruleGroups=()=>JSON.parse(win.localStorage.getItem(savedGroups.scope)).state.rules.map(([key])=>key);
     const otherKey=savedGroups.groups.find(g=>g.name==='Other Circle').key;
     const bothGroups=ruleGroups().length===3;
     selectGroup('Fixture Circle');groupButton.click();$('tag-group-undo').click();
     checks.groupUndoPreservesOtherGroup=bothGroups&&bridge.pending(10)?.body.changes.map(c=>c.contactId).join()==='contact-later'&&
       ruleGroups().join()===otherKey&&$('tag-group-undo').hidden;
     selectGroup('Other Circle');groupButton.click();$('tag-group-undo').click();
     checks.otherGroupCanStillUndo=bridge.pending(10)===null&&ruleGroups().length===0;
     selectGroup('Partial Circle');groupButton.click();
     checks.groupWithNoLinkedMembers=!groupButton.hidden&&!dialog.hidden&&$('tag-group-context').textContent.startsWith('0 members')&&
       $('tag-group-apply').hidden&&!$('tag-group-link').hidden;
     dialog.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
     checks.groupEscape=dialog.hidden&&doc.activeElement===groupButton;
     const selectNode=id=>{
       const node=doc.querySelector('[data-network-node="'+id+'"]');
       if(!node)throw new Error('Visible Connections node not found: '+model.nodes.find(n=>n.id===id)?.label);
       node.dispatchEvent(new win.MouseEvent('click',{bubbles:true}));
     };
     const edit=$('connection-edit-tags'),search=$('connection-tag-filter');
     const tags=$('connection-tags'),unlinked=model.nodes.find(n=>n.label==='Unlinked Fixture');
     selectNode(unlinked.id);await settle();
     const picker=$('connection-same');picker.value='Ada Fixture';picker.dispatchEvent(new win.Event('input'));
     doc.querySelector('#connection-same-options [data-choice="'+adaId+'"]').click();await settle();
     const merged=[...doc.querySelectorAll('[data-network-node]')].find(el=>el.querySelector('title')?.textContent?.startsWith('Ada Fixture'));
     const combinedId=merged.dataset.networkNode;
     selectNode(combinedId);await settle();
     const combineLink=$('link-person');
     checks.combineCannotEditSheet=edit.hidden&&!$('connection-separate').hidden&&
       !combineLink.hidden&&combineLink.hash==='#'+unlinked.id;
     selectGroup('Fixture Circle');groupButton.click();
     choice('Neighbors').click();
     checks.groupCombineNotEligible=member('Ada Fixture').disabled&&!member('Ada Fixture').checked&&
       member('Ada Fixture').parentElement.textContent.includes('Separate these people')&&member('Ben Fixture').checked;
     $('tag-group-apply').click();
     checks.groupCombineQueuesOnlyVerified=bridge.pending(10)?.body.changes.map(c=>c.contactId).join()==='contact-b';
     $('tag-group-undo').click();
     selectNode(combinedId);await settle();$('connection-separate').click();await settle();
     selectGroup('Fixture Circle');groupButton.click();
     checks.groupSeparationRestoresEligibility=member('Ada Fixture').checked&&bridge.pending(10)===null;
     const ada=[...$('connection-members').querySelectorAll('button')].find(b=>b.textContent==='Ada Fixture');
     ada.click();
     checks.separationRestoresEdit=!edit.hidden&&tags.textContent==='No tags yet';
     checks.inlineEmpty=!$('connection-tag-row').hidden&&tags.textContent==='No tags yet'&&!edit.hidden;
     edit.click();
     checks.inlineFocus=doc.activeElement===search&&edit.getAttribute('aria-expanded')==='true';
     const available=want=>[...$('connection-tag-choices').children].find(b=>b.getAttribute('aria-label')===want);
     available('Private Review').click();
     checks.inlineCatalogueRules=!available('Retired Choice')&&tags.textContent==='No tags yet'&&bridge.pending(10)===null&&
       $('tag-status').textContent.includes('in Triage')&&!$('friendship-tag-data').textContent.includes('christianStatus');
     search.value='community a';search.dispatchEvent(new win.Event('input'));
     const personChoice=$('connection-tag-choices').querySelector('button');
     checks.inlineFilter=$('connection-tag-choices').children.length===1&&personChoice.getAttribute('aria-label')==='Community A';
     personChoice.focus();
     const personCamera=map.getAttribute('viewBox');
     personChoice.dispatchEvent(new win.KeyboardEvent('keydown',{key:'1',bubbles:true}));
     checks.inlineDraft=tags.textContent.includes('Community A')&&tags.textContent.includes('Region A (inherited)')&&bridge.pending(10)===null;
     checks.rosterTagged=roster()?.classList.contains('connection-member-tagged')&&map.getAttribute('viewBox')===personCamera;
     $('connection-tag-undo').click();
     checks.inlineUndo=tags.textContent==='No tags yet'&&bridge.pending(10)===null;
     checks.rosterUndo=roster()&&!roster().classList.contains('connection-member-tagged')&&map.getAttribute('viewBox')===personCamera;
     $('connection-tag-choices').querySelector('button').click();
     $('connection-tag-done').click();
     const pending=bridge.pending(10);
     checks.inlineDone=edit.getAttribute('aria-expanded')==='false'&&pending?.body.changes.length===1&&
       pending.body.changes[0].contactId==='contact-a'&&pending.body.changes[0].after.join()==='Community A'&&
       pending.body.changes[0].inheritedAfter.includes('Region A');
     const peer=document.createElement('iframe');
     await new Promise(resolve=>{peer.onload=resolve;peer.src='triage.html';document.body.append(peer);});
     const staleBridge=peer.contentWindow.heartbeatTriageSyncBridge;
     const prepared=staleBridge.pending(10);
     edit.click();$('connection-tag-reopen').click();
     checks.inlineReopenWaitsForDone=bridge.pending(10)===null&&$('connection-tag-download').disabled&&doc.activeElement===search;
     checks.inlineReopenHoldsOpenTriage=prepared?.body.changes[0]?.contactId==='contact-a'&&
       staleBridge.pending(10)===null&&!staleBridge.begin(prepared.keys);
     await new Promise(resolve=>{peer.onload=resolve;peer.contentWindow.location.reload();});
     const triage=peer.contentWindow;
     checks.inlineReopenHoldsTriage=triage.heartbeatTriageSyncBridge.pending(10)===null&&
       triage.heartbeatFriendshipTagChanges().changes.length===0;
     $('connection-tag-done').click();
     const data=JSON.parse($('friendship-tag-data').textContent);
     const key=(kind,id)=>'heartbeat.friendship'+kind+'.v1:'+JSON.stringify([data.spreadsheetId,data.selectedTab,id]);
     const storage=triage.localStorage,write=(k,v)=>new Promise(resolve=>{
       win.addEventListener('storage',resolve,{once:true});storage.setItem(k,v);
     });
     await write(key('StatusDraft','contact-b'),JSON.stringify({faith:{before:false,after:true}}));
     await write(key('TagReview','contact-b'),'done:other');
     let blob;
     const originalURL=win.URL.createObjectURL,originalClick=win.HTMLAnchorElement.prototype.click;
     win.URL.createObjectURL=value=>{blob=value;return originalURL.call(win.URL,value);};
     win.HTMLAnchorElement.prototype.click=()=>{};
     $('connection-tag-download').click();
     win.URL.createObjectURL=originalURL;win.HTMLAnchorElement.prototype.click=originalClick;
     const payload=blob&&JSON.parse(await blob.text());
     checks.inlineExportScoped=payload?.completedContactIds?.join()==='contact-a'&&payload?.changes.map(c=>c.contactId).join()==='contact-a';
     edit.click();
     await write(key('TagDraft','contact-a'),JSON.stringify({base:[],tags:['Neighbors']}));
     checks.inlineExternalDraft=tags.textContent==='Neighbors'&&$('connection-tag-undo').disabled&&roster()?.classList.contains('connection-member-tagged');
     peer.remove();
     selectNode(group.id);await settle();
     win.localStorage.clear();
     phase=1;link.click();return;
   }
   [...$('connection-members').querySelectorAll('button')].find(b=>b.textContent==='Chart Fixture').click();
   checks.chartShowsExplicitAndInherited=$('connection-tags').textContent.includes('Community A')&&
     $('connection-tags').textContent.includes('Region A (inherited)')&&$('connection-edit-tags').hidden;
   checks.confirmNameMatch=!$('link-person').hidden&&$('link-person').hash==='#'+model.nodes.find(n=>n.label==='Chart Fixture').id;
   finishBrowserCheck(checks);return;
 }
 if(phase===1){
   checks.chartOpenedReview=dialog.open&&$('tag-group-title').textContent==='Fixture Circle';
   const groupHash=win.location.hash;
   const go=hash=>new Promise(resolve=>{
     win.addEventListener('hashchange',resolve,{once:true});
     win.location.hash=hash;
   });
   await go('#quick-tag');
   checks.quickClosesGroup=!dialog.open&&!$('quick-tag').hidden;
   await go(groupHash);
   checks.groupFromQuick=dialog.open&&!$('friendship-tags').hidden&&doc.activeElement===$('tag-group-find');
   $('tag-group-cancel').click();await settle();
   // Start from another Tag hash so Tag group can't rely on matching the group route.
   if(win.location.hash!=='#friendship-tags')await go('#friendship-tags');
   // Start with Groups collapsed: Tag group must expand it rather than open an invisible modal.
   $('tag-groups').open=false;
   const sheet=$('app-mobile-details'),groupDetails=[...circle().querySelectorAll('button')].find(b=>b.textContent==='Group details');
   groupDetails.click();
   const tagGroup=[...sheet.querySelectorAll('a')].find(a=>a.textContent==='Tag group');
   // Match keyboard activation: a scripted click doesn't focus its opener.
   tagGroup.focus();
   tagGroup.click();
   checks.sidePanelGroupOpensInPlace=dialog.open&&$('tag-groups').open&&dialog.getBoundingClientRect().height>0&&$('tag-group-title').textContent==='Fixture Circle';
   const escape=new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});
   doc.activeElement.dispatchEvent(escape);
   checks.groupEscapeNotIntercepted=sheet.open&&!sheet.matches(':modal')&&dialog.matches(':modal')&&!escape.defaultPrevented;
   // Bound the wait so a missing close event fails the checks below instead of hanging the harness.
   const closed=new Promise(resolve=>{dialog.addEventListener('close',resolve,{once:true});win.setTimeout(resolve,100);});
   $('tag-group-cancel').click();
   const focusedOnCancel=doc.activeElement===tagGroup;
   await closed;
   checks.groupFocusReturns=focusedOnCancel&&!dialog.open&&doc.activeElement===tagGroup&&sheet.open;
   sheet.querySelector('[data-close]').click();
   $('tag-queue-all').click();
   const detailsButton='[data-selection-contact][aria-label="View details for Ada Fixture"]';
   doc.querySelector(detailsButton).click();
   $('connection-edit-tags').click();
   const editChoice=tag=>$('connection-tag-choices').querySelector('[aria-label="'+tag+'"]');
   editChoice('Community A').click();
   editChoice('Neighbors').click();
   const undo=$('connection-tag-undo');
   undo.focus();undo.click();
   checks.personUndoKeepsFocus=doc.activeElement===undo&&!undo.disabled;
   undo.click();
   checks.personLastUndoFocusesFilter=doc.activeElement===$('connection-tag-filter')&&undo.disabled;
   editChoice('Neighbors').click();
   $('connection-tag-done').click();
   $('connection-edit-tags').click();
   undo.focus();undo.click();
   checks.personDoneUndoRestoresEditor=doc.activeElement===undo&&!undo.disabled&&
     !$('connection-tag-done').hidden&&!$('connection-tag-filter').disabled&&$('connection-tag-reopen').hidden;
   undo.click();
   sheet.querySelector('[data-close]').click();
   checks.personFocusReturns=doc.activeElement===doc.querySelector(detailsButton);
   const search=$('tag-group-search');search.value='fixture';
   search.dispatchEvent(new win.Event('input'));
   checks.groupListing=$('tag-group-list').children.length===1&&/Messenger.*5 members.*Last active/.test(circle().textContent);
   const select=()=>{circle().querySelector('button').click();choice('Community A').click();
     checks.defaults=member('Ada Fixture').checked&&member('Chart Fixture').checked&&
       member('Ben Fixture').disabled&&!member('Ben Fixture').checked&&
       [...$('tag-group-members').querySelectorAll('label')].some(el=>el.textContent.includes('Business')&&el.firstElementChild.disabled)&&
       !member('Owner Fixture');
     checks.inheritance=choice('Region A').classList.contains('inherited')&&choice('Region A').getAttribute('aria-pressed')==='false';
     choice('Neighbors').click();
     checks.partialCoverage=member('Ben Fixture').checked;
     member('Ben Fixture').click();member('Skip Fixture').click();
     $('tag-group-apply').click();};
   select();
   const row={contactId:'contact-a',before:[],after:['Community A','Neighbors'],inheritedAfter:['Region A','Area X']};
   const sameRows=rows=>JSON.stringify(rows)===JSON.stringify([row]);
   checks.applied=!dialog.open&&sameRows(draft().changes)&&draft().groupTagging.chartTags.length===1&&
     draft().groupTagging.chartTags[0][1].join()==='Community A,Neighbors'&&
     $('tag-pending-list').textContent.includes('Chart Fixture: Community A, Neighbors');
   const sync=win.heartbeatTriageSyncBridge.pending(10);
   checks.sheetPayload=sameRows(sync.body.changes)&&!Object.hasOwn(sync.body,'groupTagging');
   $('tag-undo').click();
   checks.undone=draft().changes.length===0&&!draft().groupTagging&&$('tag-undo').disabled;
   select();
   search.value='';search.dispatchEvent(new win.Event('input'));
   const tagPartial=()=>{groupRow('Partial Circle').querySelector('button').click();
     choice('Neighbors').click();
     checks.captureOnlySelected=member('River Fixture').checked;
     $('tag-group-apply').click();};
   tagPartial();
   $('tag-queue-all').click();
   const undoAda=()=>doc.querySelector('#tag-page [data-contact-id="contact-a"] [data-role="undo"]').click();
   const both=JSON.stringify(draft().groupTagging);
   undoAda();
   checks.blockedOlderUndoKeepsBothStores=sameRows(draft().changes)&&JSON.stringify(draft().groupTagging)===both&&
     $('tag-status').textContent.includes('No changes undone');
   $('tag-undo').click();
   undoAda();
   checks.groupUndoesInOrder=draft().changes.length===0&&!draft().groupTagging;
   select();tagPartial();
   let blob;
   win.URL.createObjectURL=value=>{blob=value;return 'blob:fixture';};
   win.HTMLAnchorElement.prototype.click=function(){};
   $('tag-download-private').click();
   download=await blob.text();
   const exported=JSON.parse(download);
   checks.download=sameRows(exported.changes)&&exported.groupTagging.rules.length===3&&
     exported.groupTagging.chartTags.some(([,tags])=>tags.join()==='Neighbors');
   phase=2;frame.src='without-groups.html';return;
 }
 if(phase===2){
   win.localStorage.clear();
   const rules=JSON.stringify(JSON.parse(download).groupTagging.rules);
   win.heartbeatLoadFriendshipTagChanges(download);
   checks.rulesWithoutGroups=JSON.stringify(draft().groupTagging.rules)===rules;
   download=JSON.stringify(draft());
   phase=3;frame.src='rebuilt.html';return;
 }
 win.localStorage.clear();
 win.heartbeatLoadFriendshipTagChanges(download);
 $('tag-groups').open=true;await settle();
 const prompt=offer();
 checks.notAutomatic=draft().groupTagging.chartTags.length===2&&!!prompt&&
   !draft().changes.some(row=>row.contactId==='contact-later');
 checks.chartDraftSurvivesJoin=JSON.stringify(draft().groupTagging.chartTags)===JSON.stringify(JSON.parse(download).groupTagging.chartTags);
 checks.unmatchedDraftRetained=$('tag-pending-list').textContent.includes('Unmatched chart draft: Neighbors')&&
   $('tag-pending-list').textContent.includes('Chart Fixture: Community A, Neighbors');
 prompt.click();
 checks.newMemberOnly=member('New Fixture').checked&&member('Late Fixture').checked&&!member('Skip Fixture').checked&&!member('Ben Fixture').checked&&
   !member('Skip Fixture').parentElement.textContent.includes('Chart only');
 $('tag-group-cancel').click();await settle();
 $('tag-queue-all').click();
 const late=()=>[...$('tag-page').children].find(li=>li.dataset.contactId==='contact-later');
 [...late().querySelectorAll('[data-role="tag"]')].find(b=>b.textContent==='Neighbors').click();
 offer().click();
 checks.individualReviewDeferred=member('Late Fixture').disabled;
 member('New Fixture').click();
 const apply=$('tag-group-apply');
 checks.canSaveAllExceptions=apply.textContent==='Save exceptions'&&!apply.disabled;
 apply.click();
 checks.onlyExceptionsSaved=!dialog.open&&!offer()&&draft().groupTagging.chartTags.length===2&&
   !draft().changes.some(row=>row.contactId==='contact-later');
 offer('Neighbors').click();
 checks.newcomerReviewKeepsOtherTagExceptions=$('tag-group-picker')?.hidden&&
   $('tag-group-suggestion').textContent.includes('Neighbors')&&!choice('Community A');
 $('tag-group-cancel').click();await settle();
 $('tag-undo').click();
 checks.exceptionsUndo=!!offer();
 offer().click();
 apply.click();
 checks.otherNewcomerSaved=draft().groupTagging.chartTags.length===3&&!offer();
 late().querySelector('[data-role="done"]').click();
 checks.deferredMemberOffered=!!offer();
 offer().click();
 checks.onlyDeferredMemberSelected=member('Late Fixture').checked&&member('New Fixture').disabled;
 $('tag-group-apply').click();
 checks.explicitAcceptance=draft().groupTagging.chartTags.length===3&&
   draft().groupTagging.chartTags.some(([,tags])=>tags.join()==='Community A')&&
   draft().changes.some(row=>row.contactId==='contact-later'&&row.after.join()==='Neighbors,Community A');
 phase=4;frame.src='rebuilt-dashboard.html';
};
frame.src='dashboard.html';document.body.append(frame);
`);
});

test('People, Connections and Reach out filter and count inherited catalogue tags', t => {
  const owner = 'owner@example.invalid';
  const gmail: GmailSource = { account: owner, accountEvidence: 'owner-confirmed',
    coverage: { start: '2026-10-01T00:00:00Z', end: now, completeness: 'partial', basis: 'synthetic' },
    observations: ['ada@example.invalid', 'b1@example.invalid'].map<GmailSource['observations'][number]>(address => ({
      timestamp: '2026-10-01T12:00:00Z', direction: 'sent', from: owner, to: [address], cc: []
    })) };
  const options: Parameters<typeof workspaceActivity>[0] = { snapshot: project(sheet(['["Community A"]', '["Region A"]', '', ''])),
    observations: null, gmail, timeZone: 'UTC', suggestions: [],
    friendshipTagCatalogue: PLACES, friendshipTagRelationships: LINKS };
  const activity = workspaceActivity(options);
  const member = activity.reachOut.candidates.flatMap(candidate => candidate.members).find(row => row.name === 'Ada Fixture');
  assert.deepEqual(member?.tags, ['Community A']);
  assert.deepEqual(member?.inheritedTags, ['Region A', 'Area X']);
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'inherited-people-filters-synthetic-');
  const workspace = renderWorkspace(options, activity);
  fs.writeFileSync(path.join(folder, 'people.html'), workspace.people);
  fs.writeFileSync(path.join(folder, 'reach-out.html'), workspace.reachOut);
  const graph = connectionModel({ observations: null, contacts: options.snapshot.contacts });
  for (const contact of options.snapshot.contacts) graph.nodes.push({
    id: contact.id, label: contact.displayName, sheetContactKey: contact.sourceKey, editKey: contact.sourceKey,
    initials: 'F', kind: 'direct', ring: 'unknown', ringLabel: '', lastActivity: null, lastNote: '',
    platforms: ['gmail'], platformLabels: ['Gmail'], chats: [], photo: null, identityNote: 'Synthetic exact link'
  });
  fs.writeFileSync(path.join(folder, 'connections.html'), renderWorkspace({ ...options, graph }).connections);
  runChecks(path.join(folder, 'browser.html'), `
const frame=document.createElement('iframe');
document.body.append(frame);
const load=page=>new Promise(resolve=>{frame.onload=()=>resolve(frame.contentDocument);frame.src=page+'.html';});
const select=(doc,id,value)=>{
 const tag=doc.getElementById(id);tag.value=value;tag.dispatchEvent(new doc.defaultView.Event('change'));
 return tag.value===value;
};
(async()=>{
 const people=await load('people'), both='Ada Fixture,Ben Fixture';
 const names=()=>[...people.querySelectorAll('[data-contact]:not([hidden])')].map(row=>row.dataset.name).sort().join();
 const count=()=>people.getElementById('contact-count').textContent;
 const parent=select(people,'contact-tag','Region A')&&names()===both&&count()==='2 contacts shown';
 const inheritedChips=[...people.querySelectorAll('[data-contact-tag="Region A"]')];
 const distinctChips=inheritedChips.length===2&&inheritedChips.filter(chip=>chip.classList.contains('inherited')&&
   chip.title==='Included via Community A').length===1;
 const transitive=select(people,'contact-tag','Area X')&&names()===both&&count()==='2 contacts shown';
 const child=select(people,'contact-tag','Community A')&&names()==='Ada Fixture'&&count()==='1 contact shown';
 const reach=await load('reach-out'),reachCount=()=>reach.getElementById('reach-out-tag-count').textContent;
 const reachAncestors=['region a','area x'].every(tag=>select(reach,'reach-out-tag-filter',tag)&&reachCount()==='2 people match');
 const reachChild=select(reach,'reach-out-tag-filter','community a')&&reachCount()==='1 person matches';
 const compactReach=reach.querySelector('.reach-out-item')?.textContent.includes('Ada Fixture')&&
   !reach.querySelector('.reach-out-vacancy:not([hidden]),.reach-out-exiting');
 const graph=await load('connections');
 graph.getElementById('older-filter').click();
 const graphCount=()=>graph.getElementById('connection-count').textContent;
 const graphMatches=(tag,expected)=>{
   if(!select(graph,'graph-tag-filter',tag)||!graphCount().startsWith(expected+' of '))
     throw Error('Connections '+tag+': expected '+expected+' shown, got '+graphCount());
   return true;
 };
 const graphAncestors=['region a','area x'].every(tag=>graphMatches(tag,2));
 const graphChild=graphMatches('community a',1);
 graphMatches('region a',2);
 const ada=[...graph.querySelectorAll('[data-network-node]')].find(node=>node.dataset.networkNode===${JSON.stringify(options.snapshot.contacts[0].id)});
 ada.dispatchEvent(new graph.defaultView.MouseEvent('click',{bubbles:true}));
 graph.getElementById('connection-edit-tags').click();
 const choice=graph.querySelector('#connection-tag-editor [data-tag-key="community a"]');
 if(choice?.getAttribute('aria-pressed')!=='true')throw Error('Missing selected child on Ada');
 choice.click();
 await Promise.resolve();
 const graphUpdated=graphCount().startsWith('1 of ');
 finishBrowserCheck({parent,transitive,child,distinctChips,reachAncestors,reachChild,compactReach,graphAncestors,graphChild,graphUpdated});
})();
`);
});

test('browser triage and Quick tag light inherited ancestors without choosing them explicitly', t => {
  const runChecks = runBrowserChecks(t);
  if (!runChecks) return;
  const folder = tempFolder(t, 'friendship-hierarchy-browser-synthetic-');
  const triage = path.join(folder, 'triage.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(triage, renderTriagePage({ snapshot: project(sheet(['', '["Community A"]', '', ''])), observations: null,
    friendshipTagCatalogue: PLACES, friendshipTagRelationships: LINKS }));
  runChecks(harness, `
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0;const checks={};
const key=id=>'heartbeat.friendshipTagDraft.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
frame.onload=async()=>{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const tags=id=>[...$(id).querySelectorAll('.tag span')].map(el=>el.textContent);
const inherited=id=>[...$(id).querySelectorAll('.tag.inherited')].map(el=>el.textContent);
const choice=text=>[...$('tag-choices').querySelectorAll('button')].find(b=>b.textContent===text);
const remove=text=>[...$('tag-draft').querySelectorAll('.tag')].find(li=>li.querySelector('span').textContent===text).querySelector('button').click();
const cardOf=id=>[...$('tag-page').children].find(li=>li.dataset.contactId===id);
const cardChoice=(id,text)=>[...cardOf(id).querySelectorAll('[data-role="tag"]')].find(b=>b.textContent===text);
const stored=id=>JSON.parse(s.getItem(key(id)));
const style=b=>win.getComputedStyle(b),bg=b=>style(b).backgroundColor;
const pressed=b=>b.getAttribute('aria-pressed');
const lit=(parent,child,off,via)=>pressed(parent)==='false'&&pressed(child)==='true'&&
  bg(parent)===bg(child)&&bg(parent)!==bg(off)&&style(parent).borderStyle==='dashed'&&
  parent.title.includes('Inherited from '+via+'.')&&parent.getAttribute('aria-description')===parent.title;
const off=(parent,other)=>pressed(parent)==='false'&&bg(parent)===bg(other)&&style(parent).borderStyle==='solid'&&
  !parent.hasAttribute('aria-description');
const isExplicit=b=>pressed(b)==='true'&&style(b).borderStyle==='solid'&&!b.hasAttribute('aria-description');
if(phase===0){s.clear();
// A draft saved before hierarchy support: the same explicit-tags shape, with inherited tags derived on load.
s.setItem(key('contact-c'),JSON.stringify({base:[],tags:['Community B'],exportedAt:null,editedAt:'2026-12-01T00:00:00.000Z'}));
phase=1;win.location.reload();return;}
if(phase===1){
checks.noWrites=s.length===1&&stored('contact-c').tags.join()==='Community B';
checks.explained=$('tag-inheritance').textContent.includes('Community A → Region A');
checks.uncategorized=$('tag-contact').textContent==='Ada Fixture'&&$('tag-progress-text').textContent.startsWith('2 of 3 contacts with tags');
$('tag-queue-all').click();
checks.cardShowsInherited=cardOf('contact-b').textContent.includes('Tags: Community A, Region A (inherited), Area X (inherited)')&&
  cardOf('contact-c').textContent.includes('Tags: Community B, Region B (inherited)');
checks.cardChoices=['Region A','Area X'].every(text=>
  lit(cardChoice('contact-b',text),cardChoice('contact-b','Community A'),cardChoice('contact-b','Community B'),'Community A'));
$('tag-search').value='area x';$('tag-search').dispatchEvent(new win.Event('input'));
checks.search=[...$('tag-page').children].map(li=>li.dataset.contactId).join()==='contact-b';
$('tag-search').value='';$('tag-search').dispatchEvent(new win.Event('input'));
$('tag-queue-all').click();
$('tag-details').open=true;
cardChoice('contact-a','Community A').click();
checks.transitive=tags('tag-draft').join()==='Community A,Region A,Area X'&&inherited('tag-draft').length===2&&
  ['Region A','Area X'].every(text=>lit(choice(text),choice('Community A'),choice('Community B'),'Community A'))&&
  stored('contact-a').tags.join()==='Community A';
checks.displayChipsLit=[...$('tag-draft').querySelectorAll('.tag.inherited')].every(chip=>bg(chip)===bg(choice('Community A'))&&
  bg(chip)!==bg($('tag-draft').querySelector('.tag:not(.inherited)')));
choice('Community C').click();
checks.shared=tags('tag-draft').join()==='Community A,Community C,Region A,Area X,Region B'&&
  inherited('tag-draft')[0]==='Region A inherited from Community A, Community C';
remove('Community A');
checks.otherChildKeepsParent=tags('tag-draft').join()==='Community C,Region A,Region B,Area X'&&
  lit(choice('Region A'),choice('Community C'),choice('Community B'),'Community C')&&stored('contact-a').tags.join()==='Community C';
cardChoice('contact-a','Region A').click();
checks.promotionKeepsChild=isExplicit(cardChoice('contact-a','Region A'))&&stored('contact-a').tags.join()==='Community C,Region A';
remove('Community C');
checks.explicitParent=tags('tag-draft').join()==='Region A,Area X'&&inherited('tag-draft').length===1&&
  isExplicit(choice('Region A'))&&off(choice('Region B'),choice('Community B'))&&stored('contact-a').tags.join()==='Region A';
checks.staged=!win.heartbeatFriendshipTagChanges().changes.some(change=>change.contactId==='contact-a');
phase=2;win.location.reload();return;}
$('tag-queue-drafts').click();
checks.reload=$('tag-contact').textContent==='Ada Fixture'&&tags('tag-draft').join()==='Region A,Area X'&&inherited('tag-draft').length===1&&
  stored('contact-a').tags.join()==='Region A'&&!win.heartbeatFriendshipTagChanges().changes.some(change=>change.contactId==='contact-a');
cardOf('contact-a').querySelector('[data-role="done"]').click();
checks.exported=JSON.stringify(win.heartbeatFriendshipTagChanges().changes)===JSON.stringify([
  {contactId:'contact-a',before:[],after:['Region A'],inheritedAfter:['Area X']},
  {contactId:'contact-c',before:[],after:['Community B'],inheritedAfter:['Region B']}]);
$('tag-queue-done').click();cardOf('contact-a').querySelector('[data-role="reopen"]').click();
$('tag-revert').click();
await new Promise(resolve=>{win.addEventListener('hashchange',resolve,{once:true});$('tag-quick-link').click();});
const quick=text=>[...$('quick-chips').querySelectorAll('button')].find(b=>b.dataset.quickTag===text.toLowerCase());
const quickInherited=(tag,via)=>{
  const parent=quick(tag);
  return pressed(parent)==='false'&&bg(parent)!==bg(quick('Community B'))&&style(parent).borderStyle==='dashed'&&
    !parent.querySelector('svg')&&parent.title.includes('Inherited from '+via+'.')&&
    parent.getAttribute('aria-description')===parent.title;
};
quick('Community A').click();
checks.quickLit=$('quick-name').textContent==='Ada Fixture'&&
  ['Region A','Area X'].every(text=>quickInherited(text,'Community A')&&bg(quick(text))!==bg(quick('Community A')));
quick('Community C').click();
checks.quickBothSources=quickInherited('Region A','Community A, Community C');
quick('Community A').click();
checks.quickSecondChildKeepsParent=quickInherited('Region A','Community C');
quick('Community C').click();
checks.quickLastChildClearsParent=off(quick('Region A'),quick('Community B'))&&off(quick('Area X'),quick('Community B'))&&stored('contact-a')===null;
quick('Community A').click();quick('Region A').click();
checks.quickExplicitParentKeepsChild=isExplicit(quick('Region A'))&&stored('contact-a').tags.join()==='Community A,Region A';
quick('Region A').click();
checks.quickUnselectParentFallsBackToInherited=quickInherited('Region A','Community A');
quick('Region A').click();quick('Community A').click();
checks.quickExplicitParentStays=isExplicit(quick('Region A'))&&stored('contact-a').tags.join()==='Region A';
finishBrowserCheck(checks);
};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);
`);
});
