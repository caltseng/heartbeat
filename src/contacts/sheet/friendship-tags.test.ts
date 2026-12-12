import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { browserFixture, cli, tempFolder } from '../core/fixtures.ts';
import { hash } from '../core/lib.ts';
import { projectPreviewSheet } from '../preview/preview-sheet.ts';
import { PEOPLE_TAB, HOUSEHOLDS_TAB, MAX_FRIENDSHIP_TAGS, MAX_FRIENDSHIP_TAG_LENGTH,
  friendshipTagKey, parseFriendshipTags, projectSheet } from './sheet-directory.ts';
import type { SheetWorkbook } from './sheet-directory.ts';
import { planFriendshipTags, applyFriendshipTagPlan, friendshipTagReadback } from './friendship-tags.ts';
import { renderDashboard, renderTriagePage } from '../preview/contact-dashboard.ts';
import { FRESHNESS_SCRIPT } from '../preview/source-freshness.ts';
import { FRIENDSHIP_TAGS_SCRIPT, validateFriendshipTagCatalogue, validateFriendshipTagProposals, parseFriendshipTagCatalogue,
  createFriendshipTagResolver } from '../preview/friendship-tag-panel.ts';
import { projectGoogleCSV } from '../preview/contact-csv.ts';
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

test('tag plans locate cells by stable ID, add a missing column, apply tag cells only and read back', () => {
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
  // Saved coordinates never apply to a reordered Sheet, even when the target cell still looks the same.
  const reordered = structuredClone(original);
  reordered.tabs[0].values = [original.tabs[0].values[0], original.tabs[0].values[2], original.tabs[0].values[1], ...original.tabs[0].values.slice(3)];
  assert.throws(() => applyFriendshipTagPlan(plan, encode(reordered)), (error: { code?: string }) => error.code === 'friendship_tags_stale');
  const applied = applyFriendshipTagPlan(plan, bytes) as unknown as Snapshot;
  const before = original.tabs[0].values, after = applied.tabs[0].values;
  assert.deepEqual(applied.tabs[1], original.tabs[1]);
  assert.deepEqual(after.map(row => row.slice(0, HEADERS.length)), before, 'every other cell is preserved');
  assert.deepEqual(after.map(row => row[HEADERS.length] ?? ''), ['friendship_tags', '["Work"]', '', '', '["College","Book club"]']);
  const reread = project(applied);
  assert.equal(reread.sheet.identityFingerprint, project(original).sheet.identityFingerprint);
  assert.deepEqual(reread.contacts.map(contact => contact.sheet.friendshipTags), [['Work'], [], ['College', 'Book club']]);
  // Matching values in a read no newer than the planned snapshot may predate the change, so they stay unverified.
  const stale = friendshipTagReadback(plan, 'c'.repeat(64), encode(applied));
  assert.equal(stale.status, 'incomplete');
  assert.equal(stale.counts.unverified, 2);
  applied.retrievedAt = '2026-12-02T12:00:00.000Z';
  const report = friendshipTagReadback(plan, 'c'.repeat(64), encode(applied));
  assert.equal(report.status, 'applied');
  assert.deepEqual(report.counts, { applied: 2, unverified: 0, pending: 0, conflict: 0, missing: 0, unrelatedFieldsChanged: 0 });
  // A newer read that omits the tag column cannot verify anything, including removals.
  const removal0 = planFriendshipTags(changes(applied, [{ contactId: 'contact-a', before: ['Work'], after: [] }]), encode(applied));
  const noColumn = structuredClone(applied);
  noColumn.retrievedAt = '2026-12-03T12:00:00.000Z';
  noColumn.tabs[0].values = noColumn.tabs[0].values.map(row => row.slice(0, HEADERS.length));
  assert.deepEqual(friendshipTagReadback(removal0, 'c'.repeat(64), encode(noColumn)).updates.map(update => update.state), ['unverified']);
  assert.equal(friendshipTagReadback(plan, 'c'.repeat(64), bytes).counts.pending, 2, 'an unapplied Sheet is never reported as saved');
  const drifted = structuredClone(applied);
  drifted.tabs[0].values[1][1] = 'Renamed';
  drifted.tabs[0].values[4][HEADERS.length] = '["Other"]';
  // Readback follows stable IDs even after the ID and name columns swap places.
  const swapped = structuredClone(applied);
  swapped.tabs[0].values = swapped.tabs[0].values.map(row => [row[1], row[0], ...row.slice(2)]);
  assert.equal(friendshipTagReadback(plan, 'c'.repeat(64), encode(swapped)).counts.applied, 2);
  const partial = friendshipTagReadback(plan, 'c'.repeat(64), encode(drifted));
  assert.equal(partial.status, 'incomplete');
  assert.deepEqual(partial.updates.map(update => [update.state, update.unrelatedFieldsChanged]), [['applied', true], ['conflict', false]]);
  // Removing every tag from someone writes an explicit empty array into the existing column.
  const removal = planFriendshipTags(changes(applied, [{ contactId: 'contact-a', before: ['Work'], after: [] }]), encode(applied));
  assert.deepEqual(removal.header, { range: "'Friends'' tab'!J1", expected: 'friendship_tags', value: 'friendship_tags' });
  assert.deepEqual(removal.updates.map(update => [update.range, update.expected, update.value]), [["'Friends'' tab'!J2", '["Work"]', '[]']]);
});

test('tag changes reject stale targets, conflicts, duplicate or unknown IDs and private local application', () => {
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
  // A moved tag column fails the header check rather than writing into another column.
  const shifted = structuredClone(value);
  shifted.tabs[0].values = shifted.tabs[0].values.map(row => [...row.slice(0, 8), row[9], row[8]]);
  const shiftedPlan = planFriendshipTags(changes(value, [{ contactId: 'contact-b', before: [], after: ['Work'] }]), encode(shifted));
  assert.equal(shiftedPlan.header.range, "'Friends'' tab'!I1");
  const moved = structuredClone(fresher);
  moved.tabs[0].values[2][9] = '["Gym"]';
  assert.throws(() => applyFriendshipTagPlan(plan, encode(moved)), (error: { code?: string }) => error.code === 'friendship_tags_stale');
  assert.equal((applyFriendshipTagPlan(plan, encode(fresher)) as unknown as Snapshot).tabs[0].values[2][9], '["Work"]');
  assert.throws(() => applyFriendshipTagPlan({ ...plan, updates: [{ ...plan.updates[0], value: '["Edited"]' }] }, encode(fresher)));
  const privateSheet = sheet(['["College"]', '', '', ''], 'private');
  const privatePlan = planFriendshipTags(changes(privateSheet, [{ contactId: 'contact-b', before: [], after: ['Work'] }]), encode(privateSheet));
  assert.throws(() => applyFriendshipTagPlan(privatePlan, encode(privateSheet)),
    (error: { code?: string }) => error.code === 'private_collection_disabled');
  const full = sheet();
  full.tabs[0].values = full.tabs[0].values.map((row, index) => [...row, ...Array.from({ length: 500 - HEADERS.length },
    (_, column) => index === 0 ? `Extra ${column}` : '')]);
  assert.throws(() => planFriendshipTags(changes(full, [{ contactId: 'contact-b', before: [], after: ['Work'] }]), encode(full)),
    (error: { code?: string }) => error.code === 'friendship_tags_conflict');
  const extra = sheet();
  extra.tabs[0].values[1].push('stray');
  assert.throws(() => planFriendshipTags(changes(extra, [{ contactId: 'contact-b', before: [], after: ['Work'] }]), encode(extra)));
});

test('contacts:friendship-tags CLI plans, applies synthetic snapshots and reports read-back without overwriting', async t => {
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
  assert.equal(JSON.parse(fs.readFileSync(file('readback-before.json'), 'utf8')).counts.pending, 1);
  result = await run(['--apply', file('plan.json'), '--sheet', file('sheet.json'), '--output', file('applied.json')]);
  assert.equal(result.status, 0, result.stderr);
  // A later read of the written Sheet carries its own, newer retrieval time.
  fs.writeFileSync(file('reread.json'), encode({ ...JSON.parse(fs.readFileSync(file('applied.json'), 'utf8')),
    retrievedAt: '2026-12-02T12:00:00.000Z' }));
  result = await run(['--readback', file('plan.json'), '--sheet', file('reread.json'), '--output', file('readback.json')]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(fs.readFileSync(file('readback.json'), 'utf8'));
  assert.equal(report.status, 'applied');
  assert.equal(report.planDigest, hash(fs.readFileSync(file('plan.json'))));
  result = await run(['--apply', file('plan.json'), '--sheet', file('sheet.json'), '--output', file('applied.json')]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /existing_output/);
  result = await run(['--changes', file('changes.json'), '--apply', file('plan.json'), '--output', file('x.json')]);
  assert.equal(result.status, 1);
});

const scriptHashes = (page: string) => [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(match => `'sha256-${crypto.createHash('sha256').update(match[1]).digest('base64')}'`);
const csp = (page: string) => page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];

test('triage lives only on triage.html: it embeds tag text as inert data and pins its script; the dashboard only links to it', () => {
  const snapshot = project(sheet(['["</script><b>x</b>"]', '', '', '']));
  const page = renderTriagePage({ snapshot, observations: null });
  assert.match(page, /<h2 id="friendship-tags-title">Friendship tags: where you know people from<\/h2>/);
  assert.match(page, /Nothing is tagged automatically/);
  assert.match(page, /<a href="dashboard.html">Back to the dashboard<\/a>/);
  assert.ok(!page.includes('</script><b>x</b>'));
  const pinned = [FRIENDSHIP_TAGS_SCRIPT, FRESHNESS_SCRIPT].map(script => `'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`);
  assert.deepEqual(scriptHashes(page), pinned, 'only the triage and read-only freshness scripts run');
  assert.ok(csp(page).startsWith(`default-src 'none'; script-src ${pinned.join(' ')}; `) && csp(page).includes("connect-src 'none'"));
  assert.match(page, /<nav class="site-nav" aria-label="Workspace pages">[^]*<a href="triage.html" aria-current="page">Tag triage<\/a>/);
  assert.doesNotMatch(FRESHNESS_SCRIPT, /innerHTML|insertAdjacentHTML|eval\(|fetch\(|XMLHttpRequest|https?:|localStorage|sessionStorage/);
  assert.doesNotMatch(FRIENDSHIP_TAGS_SCRIPT, /innerHTML|insertAdjacentHTML|eval\(|fetch\(|XMLHttpRequest|https?:/);
  const dashboard = renderDashboard({ snapshot, observations: null, suggestions: [] });
  assert.match(dashboard, /<section class="panel" id="friendship-tags">[\s\S]*?<a href="triage.html">/);
  for (const absent of ['friendship-tag-data', 'friendship-tags-title', 'tag-page', 'tag-contact', 'tag-new', 'x</b>',
    FRIENDSHIP_TAGS_SCRIPT.slice(0, 200), '.tag-item', scriptHashes(page)[0]]) assert.ok(!dashboard.includes(absent), absent);
  assert.ok(scriptHashes(dashboard).length > 0 && scriptHashes(dashboard).every(hash => csp(dashboard).includes(hash)) &&
    csp(dashboard).includes("connect-src 'none'"));
  const old = renderTriagePage({ snapshot: project(sheet()), observations: null });
  assert.match(old, /"column":false/);
  const csvSnapshot = projectGoogleCSV(Buffer.from('Name\nFixture\n'), 'synthetic', now);
  assert.equal(renderTriagePage({ snapshot: csvSnapshot, observations: null }), '');
  assert.ok(!renderDashboard({ snapshot: csvSnapshot, observations: null, suggestions: [] }).includes('friendship-tags'));
});

test('browser triage keeps drafts across reload, adopts applied values and flags Sheet conflicts', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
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
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:375px;height:1000px';
let phase=0;const checks={};
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
const tags=id=>[...$(id).querySelectorAll('.tag span')].map(el=>el.textContent);
const choice=text=>[...$('tag-choices').querySelectorAll('button')].find(b=>b.textContent===text);
if(phase===0){
win.localStorage.clear();
checks.queue=$('tag-contact').textContent==='Ben Fixture'&&$('tag-queue-uncategorized').getAttribute('aria-pressed')==='true'&&
  $('tag-progress-text').textContent.startsWith('1 of 3 contacts categorized');
checks.safeText=choice('<i>Choir</i>')!==undefined&&!$('tag-choices').querySelector('i');
$('tag-new').value='  Work  ';$('tag-new').dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
checks.added=tags('tag-draft').join()==='Work'&&tags('tag-applied').length===0&&$('tag-state').textContent.startsWith('Local draft')&&
  choice('Work').getAttribute('aria-pressed')==='true';
$('tag-new').value='Typed only';$('tag-save').click();
checks.next=$('tag-contact').textContent==='Cy <b>Fixture</b>'&&$('tag-new').value===''&&!$('tag-contact').querySelector('b')&&doc.activeElement===$('tag-contact')&&
  $('tag-status').textContent.includes('not in the Sheet');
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
checks.olderKeeps=$('tag-contact').textContent==='Ben Fixture'&&$('tag-state').textContent.includes('may predate')&&
  !$('tag-status').textContent.includes('cleared')&&JSON.stringify(win.heartbeatFriendshipTagChanges().changes.map(c=>c.contactId))==='[]';
phase=3;frame.src=${JSON.stringify(pathToFileURL(second).href)};return;}
checks.adopted=$('tag-status').textContent.includes('1 saved draft(s) appear in this newer Sheet snapshot')&&$('tag-pending-count').textContent==='0';
$('tag-queue-drafts').click();
checks.conflict=$('tag-contact').textContent==='Cy <b>Fixture</b>'&&$('tag-state').textContent.startsWith('Conflict')&&!$('tag-keep').hidden&&
  win.heartbeatFriendshipTagChanges().changes.length===0;
$('tag-keep').click();
checks.kept=JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"contact-c","before":["Gym"],"after":["Work"]}]';
$('tag-revert').click();
checks.discarded=win.heartbeatFriendshipTagChanges().changes.length===0&&tags('tag-draft').join()==='Gym';
checks.fits=[$('friendship-tags'),...$('friendship-tags').querySelectorAll('*')].every(el=>el.getBoundingClientRect().right<=376);
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(pathToFileURL(first).href)};document.body.append(frame);
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 16, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
});

test('browser drafts from two open dashboards merge per contact and reusable tags respect the tag limit', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'friendship-tabs-synthetic-');
  const page = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  const full = JSON.stringify(Array.from({ length: MAX_FRIENDSHIP_TAGS }, (_, index) => `Tag ${index}`));
  fs.writeFileSync(page, renderTriagePage({ snapshot: project(sheet([full, '["Extra"]', '', ''])), observations: null }));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const checks={},PREFIX='heartbeat.friendshipTagDraft.v1:';
const frames=[0,1].map(()=>{const f=document.createElement('iframe');f.style.cssText='border:0;width:800px;height:900px';return f;});
let loaded=0;
const run=()=>{try{
const [a,b]=frames.map(f=>f.contentDocument),$=(doc,id)=>doc.getElementById(id);
const add=(doc,value)=>{$(doc,'tag-new').value=value;$(doc,'tag-add').click();};
const drafts=()=>{const s=frames[0].contentWindow.localStorage,out={};for(let i=0;i<s.length;i++){const k=s.key(i);
if(k.startsWith(PREFIX))out[JSON.parse(k.slice(PREFIX.length))[2]]=JSON.parse(s.getItem(k));}return out;};
checks.start=$(a,'tag-contact').textContent==='Cy <b>Fixture</b>'&&$(b,'tag-contact').textContent==='Cy <b>Fixture</b>';
add(a,'Work');
$(b,'tag-queue-all').click();
checks.limitTarget=$(b,'tag-contact').textContent==='Ada Fixture';
const extra=[...$(b,'tag-choices').querySelectorAll('button')].find(x=>x.textContent==='Extra');
extra.click();
checks.limit=extra.getAttribute('aria-pressed')==='false'&&$(b,'tag-status').textContent.includes('at most ${MAX_FRIENDSHIP_TAGS}')&&drafts()['contact-a']===undefined;
$(b,'tag-save').click();$(b,'tag-save').click();
checks.otherContact=$(b,'tag-contact').textContent==='Cy <b>Fixture</b>';
$(b,'tag-queue-all').click();$(b,'tag-save').click();
checks.ben=$(b,'tag-contact').textContent==='Ben Fixture';
add(b,'Gym');
checks.merged=JSON.stringify(Object.keys(drafts()).sort())==='["contact-b","contact-c"]'&&drafts()['contact-c'].tags.join()==='Work';
setTimeout(()=>{try{
checks.liveRefresh=$(a,'tag-pending-count').textContent==='2';
$(a,'tag-queue-all').click();$(a,'tag-save').click();
checks.aBen=$(a,'tag-contact').textContent==='Ben Fixture'&&[...$(a,'tag-draft').querySelectorAll('.tag span')].map(x=>x.textContent).join()==='Extra,Gym';
frames[0].contentWindow.localStorage.removeItem(PREFIX+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-b']));
add(b,'Hiking');
checks.competing=$(b,'tag-status').textContent.includes('Another open dashboard')&&drafts()['contact-b']===undefined&&
  [...$(b,'tag-draft').querySelectorAll('.tag span')].map(x=>x.textContent).join()==='Extra';
frames[0].contentWindow.localStorage.setItem(PREFIX+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-b']),
  JSON.stringify({base:['Extra'],tags:['Extra','Remote'],exportedAt:null,editedAt:new Date().toISOString()}));
$(a,'tag-save').click();
checks.saveKeepsNewer=drafts()['contact-b'].tags.join()==='Extra,Remote';
const cKey=PREFIX+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-c']);
frames[0].contentWindow.localStorage.setItem(cKey,JSON.stringify({base:[],tags:['Elsewhere'],exportedAt:null,editedAt:new Date().toISOString()}));
$(a,'tag-download').click();
checks.downloadRefuses=$(a,'tag-status').textContent.includes('Nothing was downloaded')&&drafts()['contact-c'].exportedAt===null&&
  JSON.stringify(frames[0].contentWindow.heartbeatFriendshipTagChanges().changes.find(c=>c.contactId==='contact-c').after)==='["Elsewhere"]';
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}},100);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
for(const f of frames){f.onload=()=>{if(++loaded===2)setTimeout(run,50);};f.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(f);}
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 11, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
});
test('browser triage keeps focus on reusable tags, tolerates prototype-like IDs and never reports failed writes as saved', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'friendship-unsaved-synthetic-');
  const page = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  const value = sheet(['["Choir"]', '', '', '']);
  value.tabs[0].values[2][0] = 'constructor';
  fs.writeFileSync(page, renderTriagePage({ snapshot: project(value), observations: null }));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0;const checks={};
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
const choice=text=>[...$('tag-choices').querySelectorAll('button')].find(b=>b.textContent===text);
if(phase===0){
checks.constructorId=$('tag-contact').textContent==='Ben Fixture'&&$('tag-contact-detail').textContent.includes('constructor');
choice('Choir').focus();choice('Choir').click();
checks.focus=doc.activeElement===choice('Choir')&&choice('Choir').getAttribute('aria-pressed')==='true';
const setItem=win.Storage.prototype.setItem;win.Storage.prototype.setItem=function(){throw new Error('quota');};
$('tag-new').value='Work';$('tag-add').click();
checks.unsaved=$('tag-state').textContent.startsWith('Not saved')&&$('tag-status').textContent.includes('could not save')&&
  $('tag-progress-text').textContent.includes('NOT saved');
$('tag-save').click();
checks.noFalseSuccess=!$('tag-status').textContent.includes('Saved as a local draft');
checks.exportable=JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"constructor","before":[],"after":["Choir","Work"]}]';
// Another dashboard saves this contact while the edit here is unsaved; retrying must not overwrite it.
win.Storage.prototype.setItem=setItem;
const key='heartbeat.friendshipTagDraft.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'constructor']);
const other=JSON.stringify({base:[],tags:['Choir','Remote'],exportedAt:null,editedAt:new Date().toISOString()});
win.localStorage.setItem(key,other);win.dispatchEvent(new win.StorageEvent('storage',{key:null}));
$('tag-queue-drafts').click();$('tag-save').click();
checks.retryKeepsOther=win.localStorage.getItem(key)===other&&$('tag-status').textContent.includes('Another open dashboard');
phase=1;win.location.reload();return;}
checks.reloadKeepsStored=$('tag-pending-count').textContent==='1'&&
  JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"constructor","before":[],"after":["Choir","Remote"]}]';
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 7, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
});
test('browser drafts with tagged baselines stay unknown and unexported in snapshots without the tag column', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'friendship-nocolumn-synthetic-');
  const page = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(page, renderTriagePage({ snapshot: project(sheet()), observations: null }));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0;const checks={},PREFIX='heartbeat.friendshipTagDraft.v1:',key=id=>PREFIX+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
if(phase===0){win.localStorage.clear();
win.localStorage.setItem(key('contact-a'),JSON.stringify({base:['Work'],tags:['Choir'],exportedAt:null,editedAt:'2000-01-01T00:00:00.000Z'}));
win.localStorage.setItem(key('contact-b'),JSON.stringify({base:[],tags:['Choir'],exportedAt:null,editedAt:'2000-01-01T00:00:00.000Z'}));
phase=1;win.location.reload();return;}
$('tag-queue-drafts').click();
const remove=$('tag-draft').querySelector('button');remove.click();
checks.removalKept=JSON.parse(win.localStorage.getItem(key('contact-a'))).tags.length===0&&
  JSON.parse(win.localStorage.getItem(key('contact-a'))).base.join()==='Work';
checks.unknown=$('tag-contact').textContent==='Ada Fixture'&&$('tag-state').textContent.includes('Sheet value is unknown')&&$('tag-keep').hidden&&
  $('tag-progress-text').textContent.includes('1 awaiting a read with the tag column');
$('tag-keep').click();
checks.exportOnlyKnown=JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"contact-b","before":[],"after":["Choir"]}]'&&
  JSON.parse(win.localStorage.getItem(key('contact-a'))).base.join()==='Work';
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 3, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
});
test('browser drafts transfer to a rebuilt dashboard with separate storage, and focus survives removing a one-off tag', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'friendship-transfer-synthetic-');
  const first = path.join(folder, 'first.html'), second = path.join(folder, 'second.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(first, renderTriagePage({ snapshot: project(sheet(['[]', '', '', ''])), observations: null }));
  const rebuilt = sheet(['["Work"]', '[]', '', '']);
  rebuilt.retrievedAt = '2099-01-01T00:00:00.000Z';
  fs.writeFileSync(second, renderTriagePage({ snapshot: project(rebuilt), observations: null }));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0,file='';const checks={};
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
const choice=text=>[...$('tag-choices').querySelectorAll('button')].find(b=>b.textContent===text);
if(phase===0){win.localStorage.clear();
$('tag-new').value='Solo';$('tag-add').click();choice('Solo').focus();choice('Solo').click();
checks.focusFallback=!choice('Solo')&&doc.activeElement===$('tag-new');
$('tag-new').value='Work';$('tag-add').click();$('tag-save').click();
$('tag-new').value='Gym';$('tag-add').click();
file=JSON.stringify(win.heartbeatFriendshipTagChanges());
checks.file=JSON.parse(file).lastEditedAt!==null&&JSON.parse(file).changes.length===2;
win.localStorage.clear();phase=1;frame.src=${JSON.stringify(pathToFileURL(second).href)};return;}
checks.emptyStorage=$('tag-pending-count').textContent==='0';
win.heartbeatLoadFriendshipTagChanges(file);
checks.loaded=$('tag-status').textContent.startsWith('Loaded 1 draft(s)')&&$('tag-status').textContent.includes('1 already appear')&&
  JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"contact-b","before":[],"after":["Gym"]}]';
$('tag-queue-all').click();
$('tag-search').value='+15550000002';$('tag-search').dispatchEvent(new win.Event('input'));
checks.searchPhone=$('tag-contact').textContent==='Ben Fixture';
win.heartbeatLoadFriendshipTagChanges('{"kind":"friendship-tag-changes","spreadsheetId":"other","selectedTab":"x","changes":[]}');
checks.rejectsOther=$('tag-status').textContent.includes('Nothing was loaded');
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(pathToFileURL(first).href)};document.body.append(frame);
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 6, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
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
  assert.ok(dashboard.includes('<a href="triage.html">') && !dashboard.includes('friendship-tag-data') && !/Alumni|Neighbors|Book club/.test(dashboard),
    'the generated dashboard only links to triage and carries no triage data');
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

test('browser triage shows unused catalogue labels with zero assignments and adds one only to an edited contact', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'friendship-catalogue-browser-synthetic-');
  const page = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(page, renderTriagePage({ snapshot: project(sheet(['', '', '', ''])), observations: null,
    friendshipTagCatalogue: LABELS }));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0;const checks={},LABELS=${JSON.stringify(LABELS)};
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id);
const tags=id=>[...$(id).querySelectorAll('.tag span')].map(el=>el.textContent);
const buttons=()=>[...$('tag-choices').querySelectorAll('button')];
const choice=text=>buttons().find(b=>b.textContent===text);
const drafts=()=>Array.from({length:win.localStorage.length},(_,i)=>win.localStorage.key(i)).filter(k=>k.startsWith('heartbeat.friendshipTagDraft.v1:'));
if(phase===0){win.localStorage.clear();phase=1;win.location.reload();return;}
checks.visible=JSON.stringify(buttons().map(b=>b.textContent))===JSON.stringify([...LABELS].sort((a,b)=>a.localeCompare(b)))&&
  buttons().every(b=>b.getAttribute('aria-pressed')==='false');
checks.safeText=!$('tag-choices').querySelector('i');
checks.zeroAssigned=$('tag-progress-text').textContent.startsWith('0 of 3 contacts categorized · 0 tagged in the Sheet · 0 local draft(s)')&&
  $('tag-pending-count').textContent==='0'&&win.heartbeatFriendshipTagChanges().changes.length===0&&drafts().length===0&&
  tags('tag-draft').length===0&&tags('tag-applied').length===0;
const first=$('tag-contact').textContent;
choice('Neighbors').click();
checks.added=first==='Ada Fixture'&&tags('tag-draft').join()==='Neighbors'&&choice('Neighbors').getAttribute('aria-pressed')==='true'&&
  $('tag-state').textContent.startsWith('Local draft')&&buttons().length===LABELS.length&&
  JSON.stringify(win.heartbeatFriendshipTagChanges().changes)==='[{"contactId":"contact-a","before":[],"after":["Neighbors"]}]'&&
  drafts().length===1;
$('tag-new').value='alumni';$('tag-add').click();
checks.catalogueSpelling=tags('tag-draft').join()==='Neighbors,Alumni';
$('tag-save').click();
checks.othersUntouched=$('tag-contact').textContent==='Ben Fixture'&&tags('tag-draft').length===0&&
  buttons().every(b=>b.getAttribute('aria-pressed')==='false')&&win.heartbeatFriendshipTagChanges().changes.length===1;
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 6, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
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
  const value = sheet(['["Choir"]', '', '', ''], 'private');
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
  assert.ok(!fs.readFileSync(preview('dashboard.html'), 'utf8').includes('friendship-tag-data'));
  result = await run(['--sheet', file('sheet.json'), '--output', file('invalid'), '--friendship-tag-proposals', file('unknown.json')]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid_friendship_tag_proposals/);
  assert.deepEqual(fs.readdirSync(file('invalid')), []);
  result = await run(['--input', file('contacts.csv'), '--output', file('csv'), '--friendship-tag-proposals', file('proposals.json')]);
  assert.equal(result.status, 1, 'proposals need a selected Sheet');
  assert.deepEqual(fs.readdirSync(file('csv')), []);
});

test('browser triage accepts proposals, selects several card tags before Submit, switches queues without a dropdown, undoes and never advances lost edits', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'friendship-oneclick-synthetic-');
  const page = path.join(folder, 'dashboard.html'), harness = path.join(folder, 'browser.html');
  const snapshot = project(sheet(['["Choir"]', '', '', '']));
  fs.writeFileSync(page, renderTriagePage({ snapshot, observations: null, friendshipTagProposals: proposalFile(snapshot, PROPOSALS) }));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:375px;height:1200px';
let phase=0;const checks={},PREFIX='heartbeat.friendshipTagDraft.v1:',key=(p,id)=>p+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const tags=id=>[...$(id).querySelectorAll('.tag span')].map(el=>el.textContent);
const cardOf=name=>[...$('tag-page').children].find(li=>li.querySelector('strong').textContent===name);
const chip=(name,text)=>[...cardOf(name).querySelectorAll('button[data-role="tag"]')].find(b=>b.textContent===text);
const submit=name=>cardOf(name).querySelector('button[data-role="submit"]').click();
const stored=id=>{const v=s.getItem(key(PREFIX,id));return v===null?null:JSON.parse(v);};
const drafts=()=>Array.from({length:s.length},(_,i)=>s.key(i)).filter(k=>k.startsWith(PREFIX));
const who=()=>$('tag-contact').textContent,pressed=q=>$('tag-queue-'+q).getAttribute('aria-pressed')==='true';
if(phase===0){s.clear();phase=1;win.location.reload();return;}
checks.initial=pressed('proposals')&&!$('tag-queue-proposals').hidden&&who()==='Ada Fixture'&&!$('tag-proposal').hidden&&
  tags('tag-proposed').join()==='Neighbors'&&$('tag-reason').textContent==='Synthetic <b>reason</b>'&&!$('tag-reason').querySelector('b')&&
  drafts().length===0&&win.heartbeatFriendshipTagChanges().changes.length===0&&tags('tag-draft').join()==='Choir'&&$('tag-undo').disabled&&
  $('tag-status').textContent.includes('1 proposal(s) were not offered')&&$('tag-progress-text').textContent.endsWith('2 proposal(s) to review');
checks.fits=[$('friendship-tags'),...$('friendship-tags').querySelectorAll('*')].every(el=>el.getBoundingClientRect().right<=376);
$('tag-accept').click();
checks.accept=who()==='Ben Fixture'&&stored('contact-a').tags.join()==='Choir,Neighbors'&&stored('contact-a').base.join()==='Choir'&&
  !$('tag-undo').disabled&&$('tag-status').textContent.includes('not in the Sheet');
$('tag-undo').click();
checks.undoAccept=who()==='Ada Fixture'&&drafts().length===0&&!$('tag-proposal').hidden;
$('tag-accept').click();
const setItem=win.Storage.prototype.setItem;win.Storage.prototype.setItem=function(){throw new Error('quota');};
$('tag-accept').click();
checks.failNoAdvance=who()==='Ben Fixture'&&$('tag-state').textContent.startsWith('Not saved')&&$('tag-status').textContent.includes('could not save')&&
  stored('contact-b')===null;
win.Storage.prototype.setItem=setItem;$('tag-save').click();
checks.retrySaved=stored('contact-b').tags.join()==='Work'&&$('tag-card').hidden&&$('tag-empty-text').textContent==='No proposals left to review.';
$('tag-queue-uncategorized').click();
checks.queueNoDropdown=pressed('uncategorized')&&!pressed('proposals')&&who()==='Cy <b>Fixture</b>'&&!$('friendship-tags').querySelector('select')&&
  chip('Cy <b>Fixture</b>','Choir')!==undefined&&$('tag-proposal').hidden;
chip('Cy <b>Fixture</b>','Work').click();
checks.pickStays=who()==='Cy <b>Fixture</b>'&&stored('contact-c')===null&&chip('Cy <b>Fixture</b>','Work').getAttribute('aria-pressed')==='true';
submit('Cy <b>Fixture</b>');
checks.quick=stored('contact-c').tags.join()==='Work'&&$('tag-card').hidden&&cardOf('Cy <b>Fixture</b>')!==undefined;
$('tag-undo').click();
checks.undoQuick=who()==='Cy <b>Fixture</b>'&&stored('contact-c')===null&&!$('tag-card').hidden;
s.setItem(key(PREFIX,'contact-c'),JSON.stringify({base:[],tags:['Remote'],exportedAt:null,editedAt:new Date().toISOString()}));
chip('Cy <b>Fixture</b>','Choir').click();submit('Cy <b>Fixture</b>');
checks.conflictNoAdvance=who()==='Cy <b>Fixture</b>'&&$('tag-status').textContent.includes('Another open dashboard')&&stored('contact-c').tags.join()==='Remote'&&
  chip('Cy <b>Fixture</b>','Choir').getAttribute('aria-pressed')==='true';
$('tag-queue-all').click();
checks.allQueue=pressed('all')&&who()==='Ada Fixture';
$('tag-skip').click();
checks.skip=who()==='Ben Fixture'&&s.getItem(key('heartbeat.friendshipTagSkip.v1:','contact-a'))==='1';
$('tag-undo').click();
checks.undoSkip=who()==='Ada Fixture'&&s.getItem(key('heartbeat.friendshipTagSkip.v1:','contact-a'))===null;
chip('Ada Fixture','Work').click();submit('Ada Fixture');
checks.additive=who()==='Ben Fixture'&&stored('contact-a').tags.join()==='Choir,Neighbors,Work';
const other=JSON.stringify({base:['Choir'],tags:['Choir','Elsewhere'],exportedAt:null,editedAt:new Date().toISOString()});
s.setItem(key(PREFIX,'contact-a'),other);win.dispatchEvent(new win.StorageEvent('storage',{key:null}));
$('tag-undo').click();
checks.undoRespectsOther=s.getItem(key(PREFIX,'contact-a'))===other&&$('tag-status').textContent.includes('changed after that action');
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(pathToFileURL(page).href)};document.body.append(frame);
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 16, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
});

test('browser triage shows a page of contacts, keeps per-card multi-tag selections across pages until Submit and writes nothing while moving', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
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
  const standalone = renderTriagePage({ snapshot, observations: null, friendshipTagCatalogue: ['Alpha', 'Beta'] });
  fs.writeFileSync(triage, standalone);
  assert.ok(standalone.includes('href="dashboard.html"') && !standalone.includes('connections-data') && !standalone.includes('naming-coverage') &&
    !standalone.includes('preview-data'), 'the standalone page has only the triage panel');
  assert.ok(standalone.includes(`'sha256-${crypto.createHash('sha256').update(FRIENDSHIP_TAGS_SCRIPT).digest('base64')}'`));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:375px;height:1400px';
let phase=0;const checks={},PREFIX='heartbeat.friendshipTagDraft.v1:';
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const names=()=>[...$('tag-page').children].map(li=>li.querySelector('strong').textContent);
const cardOf=name=>[...$('tag-page').children].find(li=>li.querySelector('strong').textContent===name);
const chip=(name,text)=>[...cardOf(name).querySelectorAll('button[data-role="tag"]')].find(b=>b.textContent===text);
const pressed=(name,text)=>chip(name,text).getAttribute('aria-pressed')==='true';
const pick=name=>cardOf(name).querySelector('button[data-role="pick"]').click();
const submit=name=>cardOf(name).querySelector('button[data-role="submit"]').click();
const who=()=>$('tag-contact').textContent,keys=()=>s.length;
const stored=id=>{const v=s.getItem(PREFIX+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]));return v===null?null:JSON.parse(v);};
if(phase===0){s.clear();phase=1;win.location.reload();return;}
if(phase===1){
checks.multiple=names().length===10&&names()[0]==='Person 01'&&names()[9]==='Person 10'&&who()==='Person 01'&&
  $('tag-page-label').textContent.startsWith('Page 1 of 3')&&$('tag-page-prev').disabled&&!$('tag-page-next').disabled&&
  cardOf('Person 01').textContent.includes('Direct activity unknown')&&!$('friendship-tags').querySelector('select');
checks.link=$('friendship-tags').querySelector('a[href="dashboard.html"]')!==null;
pick('Person 03');
checks.directSelect=who()==='Person 03'&&cardOf('Person 03').getAttribute('aria-current')==='true'&&keys()===0;
chip('Person 03','Alpha').click();chip('Person 03','Beta').click();
checks.twoTagsStay=who()==='Person 03'&&pressed('Person 03','Alpha')&&pressed('Person 03','Beta')&&keys()===0&&
  cardOf('Person 03').querySelector('button[data-role="submit"]').textContent==='Submit 2 tags';
chip('Person 04','Beta').click();
checks.separateCards=who()==='Person 04'&&pressed('Person 04','Beta')&&!pressed('Person 04','Alpha')&&pressed('Person 03','Alpha')&&keys()===0;
$('tag-page-next').click();
checks.forward=names()[0]==='Person 11'&&who()==='Person 11'&&$('tag-page-label').textContent.startsWith('Page 2 of 3')&&keys()===0;
$('tag-page-prev').click();
checks.back=names()[0]==='Person 01'&&pressed('Person 03','Alpha')&&pressed('Person 03','Beta')&&pressed('Person 04','Beta')&&keys()===0&&
  win.heartbeatFriendshipTagChanges().changes.length===0;
submit('Person 03');
checks.submitOnce=JSON.stringify(stored('contact-03').tags)==='["Alpha","Beta"]'&&keys()===1&&who()==='Person 04'&&pressed('Person 04','Beta')&&
  cardOf('Person 03').textContent.includes('Tags: Alpha, Beta')&&!$('tag-undo').disabled;
$('tag-page-next').click();$('tag-page-prev').click();
checks.revisit=cardOf('Person 03').textContent.includes('Tags: Alpha, Beta · local draft')&&keys()===1;
pick('Person 03');
checks.correctable=who()==='Person 03'&&[...$('tag-draft').querySelectorAll('.tag span')].map(x=>x.textContent).join()==='Alpha,Beta';
pick('Person 10');chip('Person 10','Alpha').click();submit('Person 10');
checks.boundary=who()==='Person 11'&&names()[0]==='Person 11'&&$('tag-page-label').textContent.startsWith('Page 2 of 3')&&
  stored('contact-10').tags.join()==='Alpha'&&keys()===2;
$('tag-page-prev').click();
checks.noShift=names().length===10&&names()[9]==='Person 10'&&cardOf('Person 10').textContent.includes('Tags: Alpha');
$('tag-page-next').click();$('tag-page-next').click();
checks.last=names().join()==='Person 21,Person 22,Person 23'&&$('tag-page-next').disabled&&$('tag-page-label').textContent.startsWith('Page 3 of 3')&&keys()===2;
$('tag-next').click();$('tag-prev').click();
checks.nextPrev=who()==='Person 21'&&keys()===2;
$('tag-search').value='nobody';$('tag-search').dispatchEvent(new win.Event('input'));
checks.empty=names().length===0&&$('tag-page-label').textContent==='No contacts in this view'&&$('tag-card').hidden&&
  $('tag-page-prev').disabled&&$('tag-page-next').disabled;
checks.fits=[$('friendship-tags'),...$('friendship-tags').querySelectorAll('*')].every(el=>el.getBoundingClientRect().right<=376);
phase=2;frame.src=${JSON.stringify(pathToFileURL(page).href)};return;}
if(phase===2){const link=doc.querySelector('#friendship-tags a[href="triage.html"]');
checks.dashboardLinksOnly=link!==null&&!$('tag-page')&&!$('friendship-tag-data')&&!$('tag-contact')&&!doc.querySelector('.tag-item')&&
  !win.heartbeatFriendshipTagChanges;
phase=3;link.click();return;}
$('tag-queue-drafts').click();
checks.standaloneShares=win.location.href===${JSON.stringify(pathToFileURL(triage).href)}&&names().join()==='Person 03,Person 10'&&
  $('tag-pending-count').textContent==='2'&&doc.querySelector('a[href="dashboard.html"]')!==null&&!doc.getElementById('connections');
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 18, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
});

test('browser card Submit, Skip and Undo keep the submitted card where it was on screen instead of jumping to the editor', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'friendship-viewport-synthetic-');
  const triage = path.join(folder, 'triage.html'), harness = path.join(folder, 'browser.html');
  const many = sheet(['', '', '', '']);
  many.tabs[0].values = [many.tabs[0].values[0], ...Array.from({ length: 23 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return [`contact-${n}`, `Person ${n}`, '[]', '[]', '[]', '[]', `[${i + 2}]`, '', '', ''];
  })];
  fs.writeFileSync(triage, renderTriagePage({ snapshot: project(many), observations: null, friendshipTagCatalogue: ['Alpha', 'Beta'] }));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:375px;height:700px';
let phase=0;const checks={},PREFIX='heartbeat.friendshipTagDraft.v1:',TOLERANCE=2;
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const cardOf=name=>[...$('tag-page').children].find(li=>li.querySelector('strong').textContent===name);
const top=name=>cardOf(name).getBoundingClientRect().top;
const chip=(name,text)=>[...cardOf(name).querySelectorAll('button[data-role="tag"]')].find(b=>b.textContent===text);
const button=(name,role)=>cardOf(name).querySelector('button[data-role="'+role+'"]');
const stored=id=>{const v=s.getItem(PREFIX+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]));return v===null?null:JSON.parse(v);};
const selected=()=>{const li=$('tag-page').querySelector('[aria-current="true"]');return li&&li.querySelector('strong').textContent;};
const visible=el=>{const r=el.getBoundingClientRect();return r.top>=-1&&r.bottom<=win.innerHeight+1;};
const focusedPick=name=>doc.activeElement===button(name,'pick')&&visible(doc.activeElement);
const editorAway=()=>doc.activeElement!==$('tag-contact')&&!visible($('tag-contact'));
const steady=(name,before)=>Math.abs(top(name)-before)<=TOLERANCE;
if(phase===0){s.clear();phase=1;win.location.reload();return;}
checks.scrollable=doc.documentElement.scrollHeight>win.innerHeight+400;
win.scrollBy(0,top('Person 07')-60);
const scrolled=win.scrollY;
checks.middle=scrolled>200&&visible(cardOf('Person 07'))&&!visible($('tag-contact'));
chip('Person 07','Alpha').click();chip('Person 07','Beta').click();
let before=top('Person 07');button('Person 07','submit').click();
checks.submit=JSON.stringify(stored('contact-07').tags)==='["Alpha","Beta"]'&&selected()==='Person 08'&&
  cardOf('Person 07').textContent.includes('Tags: Alpha, Beta')&&steady('Person 07',before)&&Math.abs(win.scrollY-scrolled)<=200;
checks.submitFocus=focusedPick('Person 08')&&editorAway();
before=top('Person 08');button('Person 08','submit').click();
checks.noChange=stored('contact-08')===null&&selected()==='Person 09'&&steady('Person 08',before)&&focusedPick('Person 09')&&editorAway();
const setItem=win.Storage.prototype.setItem;win.Storage.prototype.setItem=function(){throw new Error('quota');};
chip('Person 09','Alpha').click();before=top('Person 09');button('Person 09','submit').click();
checks.failureStays=stored('contact-09')===null&&selected()==='Person 09'&&steady('Person 09',before)&&focusedPick('Person 09')&&
  $('tag-status').textContent.includes('could not save')&&editorAway();
win.Storage.prototype.setItem=setItem;
before=top('Person 09');button('Person 09','submit').click();
checks.retrySaved=stored('contact-09').tags.join()==='Alpha'&&selected()==='Person 10'&&steady('Person 09',before)&&focusedPick('Person 10');
before=top('Person 09');button('Person 10','skip').click();
checks.skip=selected()==='Person 11'&&!cardOf('Person 10')&&steady('Person 09',before)&&focusedPick('Person 11')&&editorAway();
before=top('Person 09');$('tag-undo').click();
checks.undo=selected()==='Person 10'&&cardOf('Person 11')===undefined&&steady('Person 09',before)&&focusedPick('Person 10')&&editorAway()&&
  s.getItem('heartbeat.friendshipTagSkip.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",'contact-10']))===null;
chip('Person 10','Beta').click();button('Person 10','submit').click();
checks.pageBoundary=stored('contact-10').tags.join()==='Beta'&&selected()==='Person 11'&&$('tag-page-label').textContent.startsWith('Page 2 of 3')&&
  focusedPick('Person 11')&&editorAway();
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 10, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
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
  const applied = applyFriendshipTagPlan(plan, bytes) as unknown as Snapshot;
  applied.retrievedAt = '2026-12-02T12:00:00.000Z';
  assert.deepEqual(project(applied).contacts.map(contact => contact.sheet.friendshipTags),
    [['Community B'], ['Community A', 'Region A'], []], 'read back holds the explicit selections; inherited tags are re-derived');
  assert.equal(friendshipTagReadback(plan, 'c'.repeat(64), encode(applied)).status, 'applied');
  for (const inheritedAfter of [[], 'Region B', ['Community B'], ['community b'], ['Region B', 'region b']]) {
    assert.throws(() => planFriendshipTags(changes(value, [{ contactId: 'contact-a', before: [], after: ['Community B'], inheritedAfter }] as never),
      bytes), /inheritedAfter|friendship/i, JSON.stringify(inheritedAfter));
  }
  assert.throws(() => applyFriendshipTagPlan({ ...plan, updates: [{ ...plan.updates[0], inheritedAfter: ['Community B'] }] }, bytes),
    /inheritedAfter/, 'edited plans cannot smuggle an explicit tag in as inherited');
});

test('browser triage shows inherited tags, keeps explicit and inherited parents apart and never writes on load', async t => {
  const dumpDOM = browserFixture(t);
  if (!dumpDOM) return;
  const folder = tempFolder(t, 'friendship-hierarchy-browser-synthetic-');
  const triage = path.join(folder, 'triage.html'), harness = path.join(folder, 'browser.html');
  fs.writeFileSync(triage, renderTriagePage({ snapshot: project(sheet(['', '["Community A"]', '', ''])), observations: null,
    friendshipTagCatalogue: PLACES, friendshipTagRelationships: LINKS }));
  fs.writeFileSync(harness, `<!doctype html><meta charset="utf-8"><pre id="result">pending</pre><script>
const frame=document.createElement('iframe');frame.style.cssText='border:0;width:800px;height:900px';
let phase=0;const checks={};
const key=id=>'heartbeat.friendshipTagDraft.v1:'+JSON.stringify(['synthetic-tag-sheet',"Friends' tab",id]);
frame.onload=()=>{try{
const doc=frame.contentDocument,win=frame.contentWindow,$=id=>doc.getElementById(id),s=win.localStorage;
const tags=id=>[...$(id).querySelectorAll('.tag span')].map(el=>el.textContent);
const inherited=id=>[...$(id).querySelectorAll('.tag.inherited')].map(el=>el.textContent);
const choice=text=>[...$('tag-choices').querySelectorAll('button')].find(b=>b.textContent===text);
const remove=text=>[...$('tag-draft').querySelectorAll('.tag')].find(li=>li.querySelector('span').textContent===text).querySelector('button').click();
const cardOf=id=>[...$('tag-page').children].find(li=>li.dataset.contactId===id);
const stored=id=>JSON.parse(s.getItem(key(id)));
if(phase===0){s.clear();
// A draft saved before hierarchy support: the same explicit-tags shape, with inherited tags derived on load.
s.setItem(key('contact-c'),JSON.stringify({base:[],tags:['Community B'],exportedAt:null,editedAt:'2026-12-01T00:00:00.000Z'}));
phase=1;win.location.reload();return;}
if(phase===1){
checks.noWrites=s.length===1&&stored('contact-c').tags.join()==='Community B';
checks.explained=$('tag-inheritance').textContent.includes('Community A → Region A');
checks.uncategorized=$('tag-contact').textContent==='Ada Fixture'&&$('tag-progress-text').textContent.startsWith('2 of 3 contacts categorized');
$('tag-queue-all').click();
checks.cardShowsInherited=cardOf('contact-b').textContent.includes('Tags: Community A, Region A (inherited), Area X (inherited)')&&
  cardOf('contact-c').textContent.includes('Tags: Community B, Region B (inherited)');
checks.cardChoices=![...cardOf('contact-b').querySelectorAll('.tag-choice')].some(b=>['Community A','Region A','Area X'].includes(b.textContent));
$('tag-search').value='area x';$('tag-search').dispatchEvent(new win.Event('input'));
checks.search=[...$('tag-page').children].map(li=>li.dataset.contactId).join()==='contact-b';
$('tag-search').value='';$('tag-search').dispatchEvent(new win.Event('input'));
$('tag-queue-all').click();
choice('Community A').click();
checks.transitive=tags('tag-draft').join()==='Community A,Region A,Area X'&&inherited('tag-draft').length===2&&
  choice('Region A').classList.contains('inherited')&&choice('Region A').getAttribute('aria-pressed')==='false'&&stored('contact-a').tags.join()==='Community A';
choice('Community C').click();
checks.shared=tags('tag-draft').join()==='Community A,Community C,Region A,Area X,Region B'&&
  inherited('tag-draft')[0]==='Region A inherited from Community A, Community C';
remove('Community A');
checks.otherChildKeepsParent=tags('tag-draft').join()==='Community C,Region A,Region B,Area X'&&stored('contact-a').tags.join()==='Community C';
choice('Region A').click();remove('Community C');
checks.explicitParent=tags('tag-draft').join()==='Region A,Area X'&&inherited('tag-draft').length===1&&stored('contact-a').tags.join()==='Region A';
checks.exported=JSON.stringify(win.heartbeatFriendshipTagChanges().changes)===JSON.stringify([
  {contactId:'contact-a',before:[],after:['Region A'],inheritedAfter:['Area X']},
  {contactId:'contact-c',before:[],after:['Community B'],inheritedAfter:['Region B']}]);
phase=2;win.location.reload();return;}
$('tag-queue-drafts').click();
checks.reload=$('tag-contact').textContent==='Ada Fixture'&&tags('tag-draft').join()==='Region A,Area X'&&inherited('tag-draft').length===1&&
  s.length===2&&stored('contact-a').tags.join()==='Region A';
document.getElementById('result').textContent=JSON.stringify(checks);
}catch(error){document.getElementById('result').textContent=JSON.stringify({error:String(error),checks});}};
frame.src=${JSON.stringify(pathToFileURL(triage).href)};document.body.append(frame);
</script>`);
  const result = await dumpDOM(harness);
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  const output = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
  assert.ok(output && output !== 'pending', result.stdout);
  const checks = JSON.parse(output);
  assert.equal(checks.error, undefined, output);
  assert.equal(Object.keys(checks).length, 12, output);
  for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${name}: ${output}`);
});
