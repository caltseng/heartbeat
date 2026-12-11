import type { ContactSnapshot } from './contact-csv.ts';
import type { ConnectionModel } from './connection-types.ts';
import type { Observations } from '../links/messages-observations.ts';
import { escape, createGuard, readPrivateJSON } from '../core/lib.ts';
import { FRIENDSHIP_TAG_RULE, MAX_FRIENDSHIP_TAGS, friendshipTagKey, isFriendshipTag } from '../sheet/sheet-directory.ts';

const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
const CATALOGUE_KIND = 'friendship-tag-catalogue';
const catalogueGuard = createGuard('invalid_friendship_tag_catalogue');

const MAX_RELATIONSHIPS = 500;
interface FriendshipTagRelationship { child: string; parent: string }
interface FriendshipTagCatalogue { tags: string[]; relationships: FriendshipTagRelationship[] }

// An owner-saved reusable vocabulary: labels offered as choices only. It never assigns a tag, creates a draft or joins
// identity evidence, and is not bound to one Sheet so the same vocabulary can be reused across rebuilds. Optional
// relationships make a child label imply its parent labels (transitively); they also never write tags.
function parseFriendshipTagCatalogue(value: unknown, dataClass: string): FriendshipTagCatalogue {
  catalogueGuard(typeof value === 'object' && value !== null && !Array.isArray(value), 'Friendship tag catalogue must be a JSON object.');
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter(key => key !== 'relationships').sort().join();
  catalogueGuard(keys === 'dataClass,kind,schemaVersion,tags' && record.schemaVersion === 1 &&
    record.kind === CATALOGUE_KIND && record.dataClass === dataClass,
  `Friendship tag catalogue needs exactly schemaVersion 1, kind "${CATALOGUE_KIND}", dataClass "${dataClass}", tags and optional relationships.`);
  const tags = record.tags;
  catalogueGuard(Array.isArray(tags) && tags.length <= MAX_FRIENDSHIP_TAGS,
    `Friendship tag catalogue tags must be an array of at most ${MAX_FRIENDSHIP_TAGS} labels.`);
  const labels = new Map<string, string>();
  for (const tag of tags as unknown[]) {
    catalogueGuard(isFriendshipTag(tag), FRIENDSHIP_TAG_RULE);
    catalogueGuard(!labels.has(friendshipTagKey(tag as string)), 'Friendship tag catalogue lists the same label twice.');
    labels.set(friendshipTagKey(tag as string), tag as string);
  }
  return { tags: tags as string[], relationships: validateRelationships(record.relationships, labels) };
}

// Relationships name catalogue labels (by the canonical tag comparison) and are stored with the catalogue spelling. Self-links,
// repeated pairs, unknown labels and cycles are rejected, so every child's ancestors are finite and well defined.
function validateRelationships(value: unknown, labels: Map<string, string>): FriendshipTagRelationship[] {
  if (value === undefined) return [];
  catalogueGuard(Array.isArray(value) && value.length <= MAX_RELATIONSHIPS,
    `Friendship tag relationships must be an array of at most ${MAX_RELATIONSHIPS} child-parent pairs.`);
  const pairs = new Set<string>(), relationships: FriendshipTagRelationship[] = [];
  for (const row of value as unknown[]) {
    catalogueGuard(typeof row === 'object' && row !== null && !Array.isArray(row) && Object.keys(row).sort().join() === 'child,parent' &&
      isFriendshipTag((row as Record<string, unknown>).child) && isFriendshipTag((row as Record<string, unknown>).parent),
    `Each friendship tag relationship needs exactly a child and a parent label. ${FRIENDSHIP_TAG_RULE}`);
    const { child, parent } = row as { child: string; parent: string };
    const childKey = friendshipTagKey(child), parentKey = friendshipTagKey(parent);
    catalogueGuard(labels.has(childKey) && labels.has(parentKey), 'Friendship tag relationships may only name labels listed in the catalogue tags.');
    catalogueGuard(childKey !== parentKey, 'A friendship tag cannot be its own parent.');
    const pair = JSON.stringify([childKey, parentKey]);
    catalogueGuard(!pairs.has(pair), 'Friendship tag relationships list the same child-parent pair twice.');
    pairs.add(pair);
    relationships.push({ child: labels.get(childKey), parent: labels.get(parentKey) });
  }
  const parents = parentMap(relationships), state = new Map<string, 'visiting' | 'done'>();
  const visit = (key: string) => {
    catalogueGuard(state.get(key) !== 'visiting', 'Friendship tag relationships must not form a cycle.');
    if (state.get(key) === 'done') return;
    state.set(key, 'visiting');
    for (const parent of parents.get(key) ?? []) visit(friendshipTagKey(parent));
    state.set(key, 'done');
  };
  for (const key of parents.keys()) visit(key);
  return relationships;
}

const parentMap = (relationships: FriendshipTagRelationship[]) => {
  const parents = new Map<string, string[]>();
  for (const { child, parent } of relationships) {
    const key = friendshipTagKey(child);
    parents.set(key, [...parents.get(key) ?? [], parent]);
  }
  return parents;
};

// Effective tags are the explicit tags (kept first, in order and spelling) followed by every ancestor not already present by
// the canonical comparison. Each inherited tag records the explicit tags it comes from, so a parent shared by two children or
// also selected explicitly is never duplicated and stays while any source remains. The triage script mirrors this rule.
function resolveFriendshipTags(explicit: string[], relationships: FriendshipTagRelationship[]) {
  const parents = parentMap(relationships), keys = new Set(explicit.map(friendshipTagKey));
  const inherited = new Map<string, { tag: string; via: string[] }>();
  for (const source of explicit) {
    const queue = [...parents.get(friendshipTagKey(source)) ?? []], seen = new Set<string>();
    while (queue.length) {
      const tag = queue.shift(), key = friendshipTagKey(tag);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push(...parents.get(key) ?? []);
      if (keys.has(key)) continue;
      const entry = inherited.get(key) ?? { tag, via: [] };
      entry.via.push(source);
      inherited.set(key, entry);
    }
  }
  return { effective: [...explicit, ...[...inherited.values()].map(entry => entry.tag)], inherited: [...inherited.values()] };
}

function validateFriendshipTagCatalogue(value: unknown, dataClass: string): string[] {
  return parseFriendshipTagCatalogue(value, dataClass).tags;
}

function readFriendshipTagCatalogue(file: string, dataClass: string) {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, dataClass, 'Friendship tag catalogue', 64 * 1024,
    'Choose a bounded, non-redirected friendship tag catalogue.');
  return { ...parseFriendshipTagCatalogue(value, dataClass), originalBytes, inputDigest };
}

const PROPOSALS_KIND = 'friendship-tag-proposals', MAX_PROPOSALS = 5000, MAX_REASON = 280;
const proposalsGuard = createGuard('invalid_friendship_tag_proposals');
// Plain text only: no control, zero-width or bidirectional formatting characters that could disguise what is shown.
const UNSAFE_TEXT = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/;
interface FriendshipTagProposal { contactId: string; proposedTags: string[]; reason: string }

// Owner-prepared proposals are review prompts only: separate from Sheet tags, drafts and the catalogue. They are pinned to
// one Sheet tab's identity fingerprint and each contact's starting tags; a proposal whose contact's tags have since changed
// is stale and is not offered.
function validateFriendshipTagProposals(value: unknown, snapshot: ContactSnapshot): { proposals: FriendshipTagProposal[]; stale: number } {
  proposalsGuard(snapshot.sheet !== undefined, 'Friendship tag proposals need a selected Sheet.');
  proposalsGuard(typeof value === 'object' && value !== null && !Array.isArray(value), 'Friendship tag proposals must be a JSON object.');
  const record = value as Record<string, unknown>;
  proposalsGuard(Object.keys(record).sort().join() ===
    'dataClass,idColumn,kind,proposals,schemaVersion,selectedTab,sheetIdentityFingerprint,spreadsheetId' &&
    record.schemaVersion === 1 && record.kind === PROPOSALS_KIND && record.idColumn === 'Contact ID',
  `Friendship tag proposals need exactly schemaVersion 1, kind "${PROPOSALS_KIND}", dataClass, spreadsheetId, selectedTab, ` +
    'idColumn "Contact ID", sheetIdentityFingerprint and proposals.');
  proposalsGuard(record.dataClass === snapshot.dataClass && record.spreadsheetId === snapshot.sheet.spreadsheetId &&
    record.selectedTab === snapshot.sheet.selectedTab && record.sheetIdentityFingerprint === snapshot.sheet.identityFingerprint,
  'Friendship tag proposals were prepared for a different Sheet, tab, data class or Sheet identity; prepare them again.',
  'friendship_tag_proposals_stale');
  const rows = record.proposals;
  proposalsGuard(Array.isArray(rows) && rows.length <= MAX_PROPOSALS, `Friendship tag proposals must be an array of at most ${MAX_PROPOSALS}.`);
  const contacts = new Map(snapshot.contacts.map(contact => [contact.id, contact]));
  const seen = new Set<string>(), proposals: FriendshipTagProposal[] = [];
  let stale = 0;
  const tagList = (tags: unknown, min: number, plain = false) => {
    proposalsGuard(Array.isArray(tags) && tags.length >= min && tags.length <= MAX_FRIENDSHIP_TAGS &&
      tags.every(tag => isFriendshipTag(tag) && !(plain && UNSAFE_TEXT.test(tag as string))) &&
      new Set(tags.map(friendshipTagKey)).size === tags.length,
    `Proposal tags must be ${min}-${MAX_FRIENDSHIP_TAGS} distinct labels. ${FRIENDSHIP_TAG_RULE}` +
      (plain ? ' Proposed labels also exclude zero-width and bidirectional formatting characters.' : ''));
    return tags as string[];
  };
  for (const row of rows as unknown[]) {
    proposalsGuard(typeof row === 'object' && row !== null && !Array.isArray(row) &&
      Object.keys(row).sort().join() === 'contactId,currentTags,proposedTags,reason',
    'Each proposal needs exactly contactId, currentTags, proposedTags and reason.');
    const { contactId, currentTags, proposedTags, reason } = row as Record<string, unknown>;
    proposalsGuard(typeof contactId === 'string' && contactId !== '', 'Each proposal needs a Sheet Contact ID.');
    proposalsGuard(!seen.has(contactId as string), 'Each contact may appear only once in friendship tag proposals.');
    seen.add(contactId as string);
    const contact = contacts.get(contactId as string);
    proposalsGuard(contact !== undefined, 'Friendship tag proposals name a Contact ID that is not in this Sheet.');
    const current = tagList(currentTags, 0), proposed = tagList(proposedTags, 1, true);
    const currentKeys = new Set(current.map(friendshipTagKey));
    proposalsGuard(proposed.every(tag => !currentKeys.has(friendshipTagKey(tag))) &&
      current.length + proposed.length <= MAX_FRIENDSHIP_TAGS,
    `Proposed tags must add new labels and keep each contact within ${MAX_FRIENDSHIP_TAGS} tags.`);
    proposalsGuard(typeof reason === 'string' && reason.length > 0 && reason.length <= MAX_REASON && reason === reason.trim() &&
      !UNSAFE_TEXT.test(reason), `Each proposal needs a plain-text reason of 1-${MAX_REASON} characters without control or formatting characters.`);
    const tags = contact.sheet.friendshipTags;
    if (tags.length !== current.length || tags.some((tag, index) => tag !== current[index])) { stale++; continue; }
    proposals.push({ contactId: contactId as string, proposedTags: proposed, reason: reason as string });
  }
  return { proposals, stale };
}

interface DirectActivity { count: number; separateSources: boolean }
// A lineage is one source group plus the thread's snapshot scope: snapshot-local IDs from different captures are never
// matched by the merge, so their messages may repeat and are kept apart; provider IDs share one scope and deduplicate.
// Counts across lineages may overlap, so callers use the largest single-lineage count as a lower bound, never a sum.
function messageLineage(observations: Pick<Observations, 'sourceGroups' | 'threads'>): (threadUiId: string) => string {
  const suffixes = observations.sourceGroups?.map(group => group.threadSuffix) ?? [];
  const scopes = new Map((observations.threads ?? []).map(thread => [thread.threadUiId, thread.scope ?? '']));
  return threadUiId => JSON.stringify([suffixes.find(suffix => threadUiId.endsWith(suffix)) ?? '', scopes.get(threadUiId) ?? '']);
}
// Observed direct activity per Sheet Contact ID, for ordering triage only: saved Google Messages records in one-to-one
// conversations the graph already linked to exactly one Sheet contact (exact number or owner review). Group chats, shared
// emails, unlinked texts, Muse recency and Gmail rows never count, and nothing is joined by name. Messages deduplicate by
// conversation and message ID within one snapshot lineage; separate lineages (legacy and incremental sources, or separate
// captures with snapshot-local IDs) may overlap, so only the largest single-lineage count is used, as a lower bound. Contacts without a linked direct conversation are
// absent (unknown), not zero. Returns null when no saved Messages observations were provided.
function directTextActivity(snapshot: ContactSnapshot, graph: Pick<ConnectionModel, 'nodes' | 'chats' | 'textThreadChats'>,
  observations: Pick<Observations, 'messages' | 'sourceGroups' | 'threads'> | null): Map<string, DirectActivity> | null {
  if (!observations || !graph.textThreadChats) return null;
  const idOf = new Map(snapshot.contacts.filter(contact => contact.sheet).map(contact => [contact.sourceKey, contact.id]));
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const chatContact = new Map<string, string>();
  for (const chat of graph.chats) {
    if (chat.platform !== 'messages' || chat.kind !== 'one-to-one' || chat.members.length !== 1) continue;
    const key = nodes.get(chat.members[0])?.sheetContactKey, id = key === undefined ? undefined : idOf.get(key);
    if (id !== undefined) chatContact.set(chat.id, id);
  }
  const lineages = new Map<string, Map<string, Set<string>>>();
  for (const id of chatContact.values()) lineages.set(id, new Map());
  const lineageOf = messageLineage(observations);
  for (const message of observations.messages) {
    const chat = graph.textThreadChats.get(message.threadUiId), id = chat === undefined ? undefined : chatContact.get(chat);
    if (id === undefined) continue;
    const lineage = lineageOf(message.threadUiId), byLineage = lineages.get(id);
    if (!byLineage.has(lineage)) byLineage.set(lineage, new Set());
    byLineage.get(lineage).add(JSON.stringify([message.threadUiId, message.messageUiId]));
  }
  return new Map([...lineages].map(([id, byLineage]) => [id, { count: Math.max(0, ...[...byLineage.values()].map(set => set.size)),
    separateSources: byLineage.size > 1 }]));
}

function readFriendshipTagProposals(file: string, snapshot: ContactSnapshot) {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, snapshot.dataClass, 'Friendship tag proposals', 1024 * 1024,
    'Choose a bounded, non-redirected friendship tag proposals file.');
  return { ...validateFriendshipTagProposals(value, snapshot), value, originalBytes, inputDigest };
}

// Drafts live in browser storage keyed by spreadsheet and tab, never by snapshot, so a rebuilt dashboard can recognize drafts
// that now match the Sheet (applied) or whose Sheet value moved underneath them (conflict). Storage is never the Sheet.
const FRIENDSHIP_TAGS_SCRIPT = `
(()=>{
const DRAFT='heartbeat.friendshipTagDraft.v1:',SKIP='heartbeat.friendshipTagSkip.v1:',MAX=50,MAXLEN=80;
const data=JSON.parse(document.getElementById('friendship-tag-data').textContent);
const $=id=>document.getElementById(id);
const tagKey=t=>t.normalize('NFKC').toLowerCase();
const same=(a,b)=>a.length===b.length&&a.every((t,i)=>t===b[i]);
const validTag=t=>typeof t==='string'&&t.length>0&&t.length<=MAXLEN&&t===t.trim()&&!/[\\u0000-\\u001F\\u007F]/.test(t);
const validTags=v=>Array.isArray(v)&&v.length<=MAX&&v.every(validTag)&&new Set(v.map(tagKey)).size===v.length;
const people=data.contacts,byId=new Map(people.map(p=>[p.id,p]));
// Catalogue relationships make a child tag imply its parents, transitively. Sheet tags and drafts hold explicit selections
// only; inherited tags are derived again on every load and never stored or written, so the two stay distinguishable.
const parentsOf=new Map();
for(const r of Array.isArray(data.relationships)?data.relationships:[])if(r&&validTag(r.child)&&validTag(r.parent)){
const k=tagKey(r.child);parentsOf.set(k,[...(parentsOf.get(k)||[]),r.parent]);}
function resolve(tags){const keys=new Set(tags.map(tagKey)),inherited=new Map();
for(const s of tags){const queue=[...(parentsOf.get(tagKey(s))||[])],seen=new Set();
while(queue.length){const t=queue.shift(),k=tagKey(t);if(seen.has(k))continue;seen.add(k);queue.push(...(parentsOf.get(k)||[]));
if(keys.has(k))continue;const e=inherited.get(k)||{tag:t,via:[]};e.via.push(s);inherited.set(k,e);}}
return {effective:[...tags,...[...inherited.values()].map(e=>e.tag)],inherited:[...inherited.values()]};}
const describe=tags=>[...tags,...resolve(tags).inherited.map(e=>e.tag+' (inherited)')].join(', ');
// One storage entry per contact, so open dashboards editing different contacts never overwrite each other.
const keyOf=(prefix,id)=>prefix+JSON.stringify([data.spreadsheetId,data.selectedTab,id]);
let state={drafts:Object.create(null),skipped:[]},known=Object.create(null),current=null,unreadable=0,queue='uncategorized',page=0;
// picks: tags selected on a contact's card but not yet submitted; memory only, never storage. kept: contacts edited or
// submitted in this view stay shown (unless skipped) until the queue or search changes, so pages never shift under you and a
// submission can be corrected; moving to the next contact still skips them.
const unsaved=new Set(),undo=[],picks=new Map(),kept=new Set(),PAGE=10;
// Proposals are review prompts kept apart from Sheet tags and drafts; nothing is drafted until the owner accepts one.
const proposals=new Map((Array.isArray(data.proposals)?data.proposals:[]).filter(p=>p&&byId.has(p.contactId)&&validTags(p.proposedTags)&&
typeof p.reason==='string').map(p=>[p.contactId,p]));
const statusLine=$('tag-status');
function status(message){statusLine.textContent=message;}
function idOf(key,prefix){if(!key||!key.startsWith(prefix))return null;try{const v=JSON.parse(key.slice(prefix.length));
return Array.isArray(v)&&v.length===3&&v[0]===data.spreadsheetId&&v[1]===data.selectedTab&&typeof v[2]==='string'?v[2]:null;}catch(e){return null;}}
function load(){const drafts=Object.create(null),skipped=[],previous=known;known=Object.create(null);unreadable=0;
try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i),raw=localStorage.getItem(key);let id=idOf(key,DRAFT);
if(id!==null){known[id]=raw;let d=null;try{d=JSON.parse(raw);}catch(e){}
if(d&&validTags(d.base)&&validTags(d.tags))drafts[id]={base:d.base,tags:d.tags,exportedAt:typeof d.exportedAt==='string'?d.exportedAt:null,
editedAt:typeof d.editedAt==='string'?d.editedAt:null};
else unreadable++;continue;}
id=idOf(key,SKIP);if(id!==null&&byId.has(id))skipped.push(id);}}catch(e){unreadable++;}
// Edits this page could not store stay visible as unsaved, still based on the stored version they were made against,
// so a later retry detects any change another dashboard saved meanwhile instead of overwriting it.
for(const id of unsaved){if(state.drafts[id])drafts[id]=state.drafts[id];else delete drafts[id];
if(previous[id]===undefined)delete known[id];else known[id]=previous[id];}
state={drafts,skipped};}
// Returns true only when stored. A draft another dashboard changed since this page read it is never overwritten:
// the page adopts that version instead and asks the owner to redo the edit if it still applies.
function persistDraft(id){const key=keyOf(DRAFT,id),d=state.drafts[id],value=d?JSON.stringify(d):null;
let stored=null;try{stored=localStorage.getItem(key);}catch(e){}
if(stored!==(known[id]===undefined?null:known[id])){unsaved.delete(id);load();
status('Another open dashboard changed this contact'+String.fromCharCode(39)+'s draft; showing its version. Redo your change if it still applies.');return false;}
try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}
catch(e){unsaved.add(id);status('This browser could not save this draft; it is not saved anywhere and is lost if you close this page.');return false;}
if(value===null)delete known[id];else known[id]=value;unsaved.delete(id);return true;}
function persistSkip(id,on){try{if(on)localStorage.setItem(keyOf(SKIP,id),'1');else localStorage.removeItem(keyOf(SKIP,id));return true;}
catch(e){status('This browser could not save skipped contacts.');return false;}}
load();
if(unreadable)status(unreadable+' saved tag draft(s) could not be read and were ignored.');
window.addEventListener('storage',e=>{if(e.key===null||idOf(e.key,DRAFT)!==null||idOf(e.key,SKIP)!==null){load();render();}});
// Only a snapshot retrieved after the draft's last edit can show that the edit reached the Sheet.
const retrieved=data.retrievedAt?Date.parse(data.retrievedAt):NaN;
const applied=data.column?Object.keys(state.drafts).filter(id=>{const d=state.drafts[id];return byId.has(id)&&same(byId.get(id).tags,d.tags)&&
d.editedAt!==null&&retrieved>Date.parse(d.editedAt);}):[];
for(const id of applied)delete state.drafts[id];
if(applied.length&&applied.map(persistDraft).every(Boolean))status(applied.length+' saved draft(s) appear in this newer Sheet snapshot and were cleared as applied.');
const draftState=id=>{const d=state.drafts[id];if(!d)return null;const p=byId.get(id);
if(!p)return 'orphan';
// Without the tag column this snapshot cannot show the Sheet value a tagged baseline is compared with.
if(!data.column&&d.base.length)return 'unknown';
if(!same(p.tags,d.base))return data.column&&same(p.tags,d.tags)?'matches':'conflict';if(unsaved.has(id))return 'unsaved';return d.exportedAt?'pending-sync':'draft';};
const explicit=id=>state.drafts[id]?state.drafts[id].tags:byId.get(id).tags;
const effective=id=>resolve(explicit(id)).effective,inheritedOf=id=>resolve(explicit(id)).inherited;
// A proposal is offered only while the contact has no draft, so accepting it can never replace someone's edit.
const pendingProposal=id=>state.drafts[id]||unsaved.has(id)?null:proposals.get(id)||null;
function matches(p,shown){const term=$('tag-search').value.trim().toLocaleLowerCase();
if(term&&![p.name||'',p.search,...effective(p.id),...resolve(p.tags).effective].some(v=>v.toLocaleLowerCase().includes(term)))return false;
const view=queue,skipped=state.skipped.includes(p.id);
if(shown&&kept.has(p.id)&&(view==='skipped'?skipped:!skipped))return true;
if(view==='proposals')return pendingProposal(p.id)!==null&&!skipped;
if(view==='uncategorized')return effective(p.id).length===0&&!skipped;
if(view==='drafts')return state.drafts[p.id]!==undefined;
if(view==='skipped')return state.skipped.includes(p.id);
return true;}
function advance(step){const order=people.map(p=>p.id),start=current===null?(step>0?-1:0):order.indexOf(current);
for(let i=1;i<=order.length;i++){const id=order[((start+step*i)%order.length+order.length)%order.length];
if(id!==current&&matches(byId.get(id))){current=id;return;}}
if(current!==null&&!matches(byId.get(current)))current=null;}
function choices(){const seen=new Map();
for(const p of people)for(const t of p.tags)if(!seen.has(tagKey(t)))seen.set(tagKey(t),t);
for(const d of Object.values(state.drafts))for(const t of d.tags)if(!seen.has(tagKey(t)))seen.set(tagKey(t),t);
// Catalogue labels are offered last, so a spelling already used on a contact or draft stays the one chosen.
for(const t of Array.isArray(data.catalogue)?data.catalogue:[])if(validTag(t)&&!seen.has(tagKey(t)))seen.set(tagKey(t),t);
return [...seen.values()].sort((a,b)=>a.localeCompare(b));}
// Returns true only when the change is stored in this browser.
function setTags(id,tags){const p=byId.get(id),d=state.drafts[id],base=d?d.base:p.tags;
if(!validTags(tags)){status('A contact can have at most '+MAX+' distinct tags of 1-'+MAXLEN+' characters.');return false;}
// Inherited tags count toward the limit too, but an existing contact above it can still remove tags.
const n=resolve(tags).effective.length;if(n>MAX&&n>effective(id).length){status('A contact can have at most '+MAX+' tags, including inherited ones.');return false;}
// A draft returning to the value it started from is no longer a change; compare with that baseline, not the
// snapshot, which may lack the tag column or have moved on.
if(same(tags,base))delete state.drafts[id];
else state.drafts[id]={base,tags,exportedAt:null,editedAt:new Date().toISOString()};
kept.add(id);const stored=persistDraft(id);if(!stored)unsaved.add(id);render();return stored;}
// Submitting saves the contact's tags plus every card selection as one additive local draft and advances only once stored;
// a failed or conflicting save keeps the contact selected with its selections.
function commit(id,tags,message){const before=state.drafts[id]?Object.assign({},state.drafts[id]):null;current=id;
if(!setTags(id,tags))return false;picks.delete(id);undo.push({kind:'draft',id,before,after:known[id]});status(message);leave();advance(1);focusContact();return true;}
// Selections become explicit tags; a selected tag that is currently only inherited becomes explicit, so it stays if its child goes.
const pendingPicks=id=>{const keys=new Set(explicit(id).map(tagKey));return (picks.get(id)||[]).filter(t=>!keys.has(tagKey(t)));};
function submit(id,extra,message){const mine=explicit(id),keys=new Set(mine.map(tagKey)),tags=[...mine];
for(const t of [...extra,...pendingPicks(id)])if(!keys.has(tagKey(t))){keys.add(tagKey(t));tags.push(t);}
if(tags.length===mine.length){
// An earlier save this browser could not store is retried before moving on; it stays here if it still is not stored.
if(state.drafts[id]&&unsaved.has(id)){current=id;if(!persistDraft(id)){render();return false;}status(message);}
picks.delete(id);current=id;leave();advance(1);focusContact();return true;}
return commit(id,tags,message);}
function togglePick(id,t){const mine=pendingPicks(id),k=tagKey(t),next=mine.some(x=>tagKey(x)===k)?mine.filter(x=>tagKey(x)!==k):[...mine,t];
if(next.length>mine.length&&resolve([...explicit(id),...next]).effective.length>Math.max(MAX,effective(id).length)){
status('A contact can have at most '+MAX+' tags, including inherited ones.');return;}
if(next.length)picks.set(id,next);else picks.delete(id);}
const STATE_TEXT={draft:'local draft','pending-sync':'downloaded, pending in the Sheet',unsaved:'NOT saved in this browser',
unknown:'Sheet value unknown',matches:'may already be in the Sheet',conflict:'conflicts with the Sheet'};
const activityText=p=>!p.direct?'Direct activity unknown':(p.direct.separateSources?'At least ':'')+p.direct.count+' direct text'+
(p.direct.count===1?'':'s')+' observed';
function refocus(id,role,key){const li=[...$('tag-page').children].find(x=>x.dataset.contactId===id);
const el=li&&[...li.querySelectorAll('button')].find(b=>b.dataset.role===role&&(key===undefined||b.dataset.tagKey===key));
(el||(li&&li.querySelector('button'))||$('tag-page-label')).focus();}
function select(id){if(id!==current){leave();current=id;}render();refocus(id,'pick');}
function card(id,all){const p=byId.get(id),li=document.createElement('li'),mine=explicit(id),s=draftState(id),pr=pendingProposal(id);
li.className='tag-item';li.dataset.contactId=id;if(id===current)li.setAttribute('aria-current','true');
const pick=document.createElement('button');pick.type='button';pick.className='tag-pick';pick.dataset.role='pick';
pick.setAttribute('aria-pressed',String(id===current));
const name=document.createElement('strong'),info=document.createElement('small'),line=document.createElement('small');
name.textContent=p.name||'Unnamed contact';info.textContent=activityText(p)+(p.detail?' · '+p.detail:'');
line.textContent=(mine.length?'Tags: '+describe(mine):'No tags yet')+(s&&STATE_TEXT[s]?' · '+STATE_TEXT[s]:'')+
(pr?' · proposed: '+pr.proposedTags.join(', '):'');
pick.append(name,info,line);pick.addEventListener('click',()=>select(id));li.append(pick);
// Card choices add tags; tags the contact already has, explicitly or inherited, are not offered again here.
const chosen=new Set(pendingPicks(id).map(tagKey)),keys=new Set(effective(id).map(tagKey));
const group=document.createElement('div');group.className='tag-choices';group.setAttribute('role','group');
group.setAttribute('aria-label','Tags to add for '+(p.name||'this contact'));
for(const t of all)if(!keys.has(tagKey(t))){const b=document.createElement('button');b.type='button';b.className='tag-choice';
b.textContent=t;b.dataset.role='tag';b.dataset.tagKey=tagKey(t);b.setAttribute('aria-pressed',String(chosen.has(tagKey(t))));
b.addEventListener('click',()=>{togglePick(id,t);if(id!==current){leave();current=id;}render();refocus(id,'tag',tagKey(t));});group.append(b);}
if(group.children.length)li.append(group);
const actions=document.createElement('div');actions.className='tag-actions';
const go=document.createElement('button');go.type='button';go.className='tag-button primary';go.dataset.role='submit';
go.textContent=chosen.size?'Submit '+chosen.size+' tag'+(chosen.size===1?'':'s'):'Submit';
go.setAttribute('aria-label','Submit selected tags for '+(p.name||'this contact')+' and go to the next contact');
go.addEventListener('click',()=>{hold(id);submit(id,[],'Submitted as a local draft in this browser; it is not in the Sheet.');
// A save that failed or met another dashboard's change stays on this card, still in place.
if(held)focusContact();});
const skip=document.createElement('button');skip.type='button';skip.className='tag-button';skip.dataset.role='skip';skip.textContent='Skip';
skip.setAttribute('aria-label','Skip '+(p.name||'this contact'));skip.addEventListener('click',()=>{hold(id);skipContact(id);});
actions.append(go,skip);li.append(actions);return li;}
function chip(text,remove,via){const li=document.createElement('li');li.className=via?'tag inherited':'tag';const label=document.createElement('span');
label.textContent=text;li.append(label);
if(via){const note=document.createElement('small');note.textContent=' inherited from '+via.join(', ');li.append(note);}
if(remove){const b=document.createElement('button');b.type='button';b.textContent='×';b.setAttribute('aria-label','Remove tag: '+text);
b.addEventListener('click',()=>{remove();$('tag-new').focus();});li.append(b);}return li;}
// Explicit tags first (removable in the editor), then inherited ones, which go away only with every tag they come from.
function fill(list,tags,empty,remove){list.replaceChildren();
if(!tags.length){const li=document.createElement('li');li.className='muted';li.textContent=empty;list.append(li);return;}
for(const t of tags)list.append(chip(t,remove?()=>remove(t):null));
for(const e of resolve(tags).inherited)list.append(chip(e.tag,null,e.via));}
const exportable=()=>Object.keys(state.drafts).filter(id=>['draft','pending-sync','unsaved'].includes(draftState(id))&&
!same(state.drafts[id].base,state.drafts[id].tags)).sort();
// lastEditedAt lets a rebuilt dashboard that loads this file clear the drafts once a later Sheet read shows them. before/after
// are the explicit tags the Sheet stores; inheritedAfter is informational only (derived from the catalogue, never written).
function changes(){const ids=exportable(),times=ids.map(id=>state.drafts[id].editedAt).filter(Boolean).sort();
return {schemaVersion:1,dataClass:data.dataClass,kind:'friendship-tag-changes',spreadsheetId:data.spreadsheetId,
selectedTab:data.selectedTab,idColumn:'Contact ID',sheetInputDigest:data.inputDigest,lastEditedAt:times.length?times[times.length-1]:null,
changes:ids.map(id=>{const after=state.drafts[id].tags,inh=resolve(after).inherited.map(e=>e.tag);
return Object.assign({contactId:id,before:state.drafts[id].base,after},inh.length?{inheritedAfter:inh}:{});})};}
window.heartbeatFriendshipTagChanges=changes;
function render(){
const ids=Object.keys(state.drafts),count=s=>ids.filter(id=>draftState(id)===s).length;
const inSheet=people.filter(p=>p.tags.length).length,categorized=people.filter(p=>effective(p.id).length).length;
$('tag-progress').max=Math.max(1,people.length);$('tag-progress').value=categorized;
const pendingProposals=people.filter(x=>pendingProposal(x.id)&&!state.skipped.includes(x.id)).length;
$('tag-progress-text').textContent=categorized+' of '+people.length+' contacts categorized · '+inSheet+' tagged in the Sheet · '+
(count('draft')+count('pending-sync'))+' local draft(s), '+(count('unsaved')?count('unsaved')+' NOT saved in this browser, ':'')+count('pending-sync')+' downloaded and pending · '+count('conflict')+' conflict(s) · '+(count('unknown')?count('unknown')+' awaiting a read with the tag column · ':'')+
state.skipped.length+' skipped'+(proposals.size?' · '+pendingProposals+' proposal(s) to review':'');
const counts={proposals:pendingProposals,uncategorized:people.filter(x=>!effective(x.id).length&&!state.skipped.includes(x.id)).length,
drafts:ids.filter(id=>byId.has(id)).length,skipped:state.skipped.length,all:people.length};
for(const b of $('tag-queues').querySelectorAll('button')){b.setAttribute('aria-pressed',String(b.dataset.queue===queue));
b.querySelector('.tag-count').textContent=counts[b.dataset.queue];}
$('tag-undo').disabled=!undo.length;
$('tag-pending-count').textContent=exportable().length;
const pending=$('tag-pending-list');pending.replaceChildren();
for(const id of exportable()){const li=document.createElement('li'),p=byId.get(id),d=state.drafts[id];
li.textContent=(p.name||'Unnamed contact')+': '+(describe(d.base)||'no tags')+' → '+(describe(d.tags)||'no tags')+
(unsaved.has(id)?' (not saved in this browser)':d.exportedAt?' (downloaded; pending in Sheet)':' (local draft)');pending.append(li);}
$('tag-orphans').hidden=!count('orphan');$('tag-orphans').textContent=count('orphan')+' draft(s) name contacts missing from this snapshot and are excluded.';
const order=people.filter(p=>matches(p,true)).map(x=>x.id),at=current===null?-1:order.indexOf(current),pages=Math.max(1,Math.ceil(order.length/PAGE));
if(at>=0)page=Math.floor(at/PAGE);page=Math.min(Math.max(0,page),pages-1);
const all=choices(),list=$('tag-page');list.replaceChildren();
for(const id of order.slice(page*PAGE,page*PAGE+PAGE))list.append(card(id,all));
$('tag-page-label').textContent=order.length?'Page '+(page+1)+' of '+pages+' · contacts '+(page*PAGE+1)+'–'+
Math.min(order.length,page*PAGE+PAGE)+' of '+order.length+' in this view':'No contacts in this view';
$('tag-page-prev').disabled=page===0;$('tag-page-next').disabled=page>=pages-1;
const p=current===null?null:byId.get(current);
$('tag-card').hidden=!p;$('tag-empty').hidden=!!p;$('tag-unskip').hidden=!state.skipped.length;
if(!p){$('tag-empty-text').textContent=queue==='uncategorized'?
'No uncategorized contacts left in this view'+(state.skipped.length?' ('+state.skipped.length+' skipped).':'.'):
queue==='proposals'?'No proposals left to review.':'No contacts in this view.';return;}
$('tag-position').textContent=at<0?'No longer in this view; choose Next or Submit & next to continue':'Contact '+(at+1)+' of '+order.length+' in this view';
$('tag-contact').textContent=p.name||'Unnamed contact';
$('tag-contact-detail').textContent=(p.detail?p.detail+' · ':'')+'Sheet Contact ID: '+p.id;
fill($('tag-applied'),p.tags,data.column?'No tags in the Sheet yet':'No tags in the Sheet yet (the Sheet has no friendship_tags column; the plan adds it)');
const mine=explicit(p.id),inheritedKeys=new Set(inheritedOf(p.id).map(e=>tagKey(e.tag)));
fill($('tag-draft'),mine,'No tags selected',t=>setTags(p.id,mine.filter(x=>x!==t)));
const s=draftState(p.id),d=state.drafts[p.id];
$('tag-state').textContent=s===null?'Matches the Sheet snapshot. Any change is saved as a local draft in this browser only.':
s==='draft'?'Local draft: saved only in this browser, not in the Sheet.':
s==='unsaved'?'Not saved: this browser could not store this draft. Download the changes before closing this page.':
s==='pending-sync'?'Downloaded for the Sheet at '+d.exportedAt+': pending until applied and read back from the Sheet.':
s==='unknown'?'This snapshot has no friendship_tags column, so the Sheet value is unknown. Rebuild from a read that includes the column to continue this draft.':
s==='matches'?'This snapshot already shows your draft, but it may predate it. Download and read back to confirm, or discard the draft.':
'Conflict: the Sheet changed since this draft (Sheet now: '+(p.tags.join(', ')||'no tags')+'). Keep your draft against the new Sheet value, or discard it.';
$('tag-keep').hidden=s!=='conflict';
$('tag-revert').disabled=s===null;
const box=$('tag-choices');box.replaceChildren();const keys=new Set(mine.map(tagKey));
const pr=pendingProposal(p.id);$('tag-proposal').hidden=!pr;
if(pr){fill($('tag-proposed'),pr.proposedTags,'');$('tag-reason').textContent=pr.reason;}
for(const t of all){const b=document.createElement('button');b.type='button';b.className='tag-choice';b.textContent=t;
b.setAttribute('aria-pressed',String(keys.has(tagKey(t))));
// An inherited tag shows as such; choosing it selects it explicitly, so it stays even without the tag it comes from.
if(inheritedKeys.has(tagKey(t))){b.classList.add('inherited');b.title='Inherited; choose to keep it even without the tag it comes from';}
b.dataset.tagKey=tagKey(t);
b.addEventListener('click',()=>{setTags(p.id,keys.has(tagKey(t))?mine.filter(x=>tagKey(x)!==tagKey(t)):[...mine,t]);
const again=[...$('tag-choices').querySelectorAll('button')].find(x=>x.dataset.tagKey===tagKey(t));
(again||$('tag-choices').querySelector('button')||$('tag-new')).focus();});box.append(b);}
if(!box.children.length){const n=document.createElement('span');n.className='muted';n.textContent='No tags yet. Create the first one below.';box.append(n);}}
// Returns false when typed text could not be added, so callers never carry it to another contact.
function addTag(){if(current===null)return true;const input=$('tag-new'),value=input.value.trim().replace(/\\s+/g,' ');
if(!value){input.value='';return true;}
if(!validTag(value)){status('Tags must be 1-'+MAXLEN+' characters without control characters.');return false;}
const mine=explicit(current);if(mine.some(t=>tagKey(t)===tagKey(value))){status('This contact already has that tag.');input.value='';return true;}
if(mine.length>=MAX){status('A contact can have at most '+MAX+' tags.');return false;}
const existing=choices().find(t=>tagKey(t)===tagKey(value));input.value='';setTags(current,[...mine,existing||value]);return true;}
function leave(){$('tag-new').value='';}
const cardOf=id=>[...$('tag-page').children].find(x=>x.dataset.contactId===id)||null;
let held=null;
// Card actions (Submit, Skip, Undo) remember where each shown card sits on screen, so the next render keeps that card put
// instead of focusing the detailed editor below the list and scrolling the page to it.
function hold(id){held={id,tops:new Map([...$('tag-page').children].map(li=>[li.dataset.contactId,li.getBoundingClientRect().top]))};}
function focusContact(){render();const h=held;held=null;
if(!h){($('tag-card').hidden?$('tag-empty-text'):$('tag-contact')).focus();return;}
const anchor=[h.id,current,...h.tops.keys()].find(id=>id!==null&&h.tops.has(id)&&cardOf(id));
if(anchor!==undefined){const dy=cardOf(anchor).getBoundingClientRect().top-h.tops.get(anchor);if(Math.abs(dy)>=1)window.scrollBy(0,dy);}
const li=(current!==null&&cardOf(current))||cardOf(h.id),el=(li&&li.querySelector('button'))||$('tag-page-label');
el.focus({preventScroll:true});
// Only a card no longer on screen (a new page, or one past the edge) is brought into view, by the smallest scroll.
const r=el.getBoundingClientRect();if(r.top<0||r.bottom>window.innerHeight)el.scrollIntoView({block:'nearest'});}
$('tag-add').addEventListener('click',addTag);
$('tag-new').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addTag();}});
$('tag-save').addEventListener('click',()=>{if(!addTag()){$('tag-new').focus();return;}
// A draft this browser still cannot store, or that another dashboard changed meanwhile, keeps the contact on screen.
if(current!==null&&state.drafts[current]&&unsaved.has(current)&&!persistDraft(current)){render();return;}
if(current!==null&&pendingPicks(current).length){submit(current,[],'Submitted as a local draft in this browser; it is not in the Sheet.');return;}
if(current!==null&&state.drafts[current])
status('Saved as a local draft in this browser. It is not in the Sheet until applied and read back.');advance(1);focusContact();});
$('tag-accept').addEventListener('click',()=>{const pr=current===null?null:pendingProposal(current);if(!pr)return;
submit(current,pr.proposedTags,'Accepted the proposal as a local draft in this browser; it is not in the Sheet.');});
function skipContact(id){leave();if(id!==null&&!state.skipped.includes(id)&&persistSkip(id,true)){
state.skipped.push(id);undo.push({kind:'skip',id});}
if(id!==null)current=id;advance(1);focusContact();}
$('tag-skip').addEventListener('click',()=>skipContact(current));
// Undo restores the stored draft (or skip) exactly as it was and reselects that contact. A draft another dashboard changed
// since is never overwritten: persistDraft adopts that version instead.
$('tag-undo').addEventListener('click',()=>{leave();const u=undo.pop();if(!u)return;hold(u.id);
if(u.kind==='skip'){if(persistSkip(u.id,false)){state.skipped=state.skipped.filter(x=>x!==u.id);status('Skip undone.');}else undo.push(u);}
else if(known[u.id]!==u.after||unsaved.has(u.id))status('This contact'+String.fromCharCode(39)+'s draft changed after that action, so it was not undone.');
else{const after=state.drafts[u.id];if(u.before)state.drafts[u.id]=u.before;else delete state.drafts[u.id];
if(persistDraft(u.id))status('Undone; the previous value is restored.');
else if(unsaved.has(u.id)){if(after)state.drafts[u.id]=after;else delete state.drafts[u.id];unsaved.delete(u.id);undo.push(u);}}
current=u.id;focusContact();});
$('tag-prev').addEventListener('click',()=>{leave();advance(-1);focusContact();});
$('tag-next').addEventListener('click',()=>{leave();advance(1);focusContact();});
// Page movement only changes which contacts are shown and selected; it never saves, skips or counts anyone as reviewed.
function turn(step){const order=people.filter(p=>matches(p,true)).map(x=>x.id),pages=Math.max(1,Math.ceil(order.length/PAGE)),
to=Math.min(pages-1,Math.max(0,page+step));if(to===page)return;leave();page=to;current=order[to*PAGE]===undefined?null:order[to*PAGE];
render();($('tag-page').querySelector('button')||$('tag-page-label')).focus();}
$('tag-page-prev').addEventListener('click',()=>turn(-1));
$('tag-page-next').addEventListener('click',()=>turn(1));
$('tag-revert').addEventListener('click',()=>{if(current!==null){delete state.drafts[current];if(persistDraft(current))status('Draft discarded; showing the Sheet value.');else unsaved.add(current);render();}});
$('tag-keep').addEventListener('click',()=>{const d=current!==null&&draftState(current)==='conflict'&&state.drafts[current];if(d){d.base=byId.get(current).tags;d.exportedAt=null;d.editedAt=new Date().toISOString();
if(same(d.base,d.tags))delete state.drafts[current];
if(persistDraft(current))status('Draft kept against the current Sheet value.');render();}});
$('tag-unskip').addEventListener('click',()=>{state.skipped=state.skipped.filter(id=>!persistSkip(id,false));if(current===null)advance(1);focusContact();});
$('tag-search').addEventListener('input',()=>{leave();kept.clear();page=0;current=null;advance(1);render();});
for(const b of $('tag-queues').querySelectorAll('button'))b.addEventListener('click',()=>{leave();kept.clear();page=0;queue=b.dataset.queue;current=null;advance(1);render();});
$('tag-download').addEventListener('click',()=>{
const changed=exportable().filter(id=>{let stored=null;try{stored=localStorage.getItem(keyOf(DRAFT,id));}catch(e){}
return stored!==(known[id]===undefined?null:known[id]);});
if(changed.length){for(const id of changed)unsaved.delete(id);load();render();
status(changed.length+' draft(s) were changed by another open dashboard; review them and download again. Nothing was downloaded.');return;}
const result=changes();
if(!result.changes.length){status('There are no drafts to download.');return;}
const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)+'\\n'],{type:'application/json'}));
const a=document.createElement('a');a.href=url;a.download='friendship-tag-changes.json';document.body.append(a);a.click();a.remove();
setTimeout(()=>URL.revokeObjectURL(url),1000);
const at=new Date().toISOString();for(const c of result.changes)state.drafts[c.contactId].exportedAt=at;
const stored=result.changes.map(c=>persistDraft(c.contactId)).every(Boolean);render();
status('Downloaded '+result.changes.length+' change(s) as friendship-tag-changes.json. The Sheet is unchanged until they are applied and read back.'+
(stored?'':' Some drafts could not be saved in this browser; keep the downloaded file.'));});
// Rebuilt dashboards may not share browser storage (for example, separate file pages), so a downloaded changes file can be
// loaded back. Existing different drafts are kept, never replaced; values this newer snapshot already shows clear as applied.
function loadChanges(text){let v=null;try{v=JSON.parse(text);}catch(e){}
if(!v||v.kind!=='friendship-tag-changes'||v.spreadsheetId!==data.spreadsheetId||v.selectedTab!==data.selectedTab||
!Array.isArray(v.changes)||v.changes.length>5000){status('That file is not a tag changes file for this Sheet and tab. Nothing was loaded.');return;}
const editedAt=typeof v.lastEditedAt==='string'&&Number.isFinite(Date.parse(v.lastEditedAt))?v.lastEditedAt:null;
let loaded=0,kept=0,ignored=0,applied=0;load();
for(const c of v.changes){if(!c||typeof c.contactId!=='string'||!byId.has(c.contactId)||!validTags(c.before)||!validTags(c.after)||
same(c.before,c.after)){ignored++;continue;}
const id=c.contactId,d=state.drafts[id];
if(d){if(!same(d.base,c.before)||!same(d.tags,c.after))kept++;continue;}
const p=byId.get(id);
if(data.column&&same(p.tags,c.after)&&editedAt!==null&&retrieved>Date.parse(editedAt)){applied++;continue;}
state.drafts[id]={base:c.before,tags:c.after,exportedAt:new Date().toISOString(),editedAt};
if(persistDraft(id))loaded++;else unsaved.add(id);}
render();status('Loaded '+loaded+' draft(s) from the file'+(applied?'; '+applied+' already appear in this newer Sheet snapshot':'')+
(kept?'; kept '+kept+' different existing draft(s)':'')+(ignored?'; ignored '+ignored+' unknown or invalid row(s)':'')+'.');}
window.heartbeatLoadFriendshipTagChanges=loadChanges;
$('tag-import').addEventListener('change',()=>{const file=$('tag-import').files[0];if(!file)return;
const reader=new FileReader();reader.onload=()=>{loadChanges(String(reader.result));$('tag-import').value='';};
reader.onerror=()=>status('That file could not be read. Nothing was loaded.');reader.readAsText(file);});
if(proposals.size){$('tag-queue-proposals').hidden=false;if(people.some(p=>pendingProposal(p.id)&&!state.skipped.includes(p.id)))queue='proposals';}
if(data.staleProposals)status(data.staleProposals+' proposal(s) were not offered because those contacts'+String.fromCharCode(39)+' Sheet tags changed since they were prepared.');
advance(1);render();
})();
`;

const FRIENDSHIP_TAGS_STYLE = `
.tag-progress{display:grid;gap:6px;margin:12px 0 16px}.tag-progress progress{width:100%;height:10px;accent-color:#df806a}
.tag-toolbar{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,260px);gap:12px;margin-bottom:16px}.tag-card{border-top:1px solid #ede7dd;padding-top:14px}
.tag-card h3:focus-visible,#tag-empty-text:focus-visible{outline:3px solid #cc624f;outline-offset:3px}
.tag-list{display:flex;flex-wrap:wrap;gap:6px;list-style:none;padding:0;margin:6px 0 14px}
.tag{display:inline-flex;align-items:center;gap:2px;border:1px solid #e3ddd4;border-radius:20px;padding:3px 10px;background:#f4f0e9;font-size:var(--text-small);line-height:var(--leading-small);overflow-wrap:anywhere}
.tag button{border:0;background:transparent;min-width:28px;min-height:28px;border-radius:50%;font-size:var(--text-small)}
.tag.inherited{border-style:dashed;background:#fffdf9}.tag.inherited small{opacity:.75}.tag-choice.inherited{border-style:dashed}
.tag-choices{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 14px}fieldset.tag-fieldset{border:0;padding:0;margin:0;min-width:0}
.tag-choice{border:1px solid #e3ddd4;border-radius:20px;padding:6px 12px;min-height:36px;background:#fffdf9;font-size:var(--text-small);overflow-wrap:anywhere}
.tag-choice[aria-pressed="true"]{background:#e9eee7;border-color:#9bb5a3;font-weight:650}
.tag-row{display:flex;flex-wrap:wrap;gap:8px}.tag-row input{flex:1;min-width:160px;width:auto}
.tag-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.tag-button{border:1px solid #ded8ce;border-radius:9px;padding:9px 14px;min-height:44px;background:#fffdf9;font-size:var(--text-small)}
.tag-button.primary{background:#f0e6dc;border-color:#c9b4a2;font-weight:650}#tag-sync code{overflow-wrap:anywhere}
.tag-queues{display:flex;flex-wrap:wrap;gap:6px;align-items:end}.tag-queue{border:1px solid #ded8ce;border-radius:20px;padding:6px 12px;min-height:36px;background:#fffdf9;font-size:var(--text-small)}
.tag-queue[aria-pressed="true"]{background:#f0e6dc;border-color:#c9b4a2;font-weight:650}.tag-count{opacity:.75}
.tag-proposal{border:1px dashed #c9b4a2;border-radius:9px;padding:10px 12px;margin:0 0 14px;overflow-wrap:anywhere}
.tag-pager{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
.tag-page{list-style:none;padding:0;margin:10px 0 16px;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:10px}
.tag-item{border:1px solid #e3ddd4;border-radius:12px;padding:8px 10px;background:#fffdf9;min-width:0}
.tag-item[aria-current="true"]{border-color:#c9b4a2;box-shadow:0 0 0 2px #f0e6dc}.tag-item .tag-choices{margin:6px 0}.tag-item .tag-actions{margin-top:6px}
.tag-pick{display:block;width:100%;text-align:left;border:0;background:transparent;padding:4px;border-radius:8px;overflow-wrap:anywhere}
.tag-pick:hover{background:#f4f0e9}#tag-page-label:focus-visible{outline:3px solid #cc624f;outline-offset:3px}
@media(max-width:900px){.tag-toolbar{grid-template-columns:1fr}}
`;

function friendshipTagPanel(snapshot: ContactSnapshot, catalogue: string[] | null = null, proposalsFile: unknown = null,
  activity: Map<string, DirectActivity> | null = null, relationships: FriendshipTagRelationship[] | null = null): string {
  if (!snapshot.sheet) return '';
  catalogueGuard(catalogue !== null || !relationships?.length, 'Friendship tag relationships need the catalogue that lists their labels.');
  const proposals = proposalsFile === null ? null : validateFriendshipTagProposals(proposalsFile, snapshot);
  const byName = (a: { name: string | null; id: string }, b: { name: string | null; id: string }) =>
    (a.name ?? '\uffff').localeCompare(b.name ?? '\uffff') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // Most observed direct activity first; unknown follows every known count; ties by name, then stable ID.
  const contacts = snapshot.contacts.map(contact => ({ id: contact.id, name: contact.displayName,
    detail: contact.addresses.slice(0, 3).map(address => address.value).join(' · '),
    search: contact.addresses.map(address => address.value).join(' '), tags: contact.sheet.friendshipTags,
    direct: activity?.get(contact.id) ?? null }))
    .sort((a, b) => (a.direct === null ? 1 : 0) - (b.direct === null ? 1 : 0) || (b.direct?.count ?? 0) - (a.direct?.count ?? 0) || byName(a, b));
  const checked = catalogue === null ? null : parseFriendshipTagCatalogue({ schemaVersion: 1, dataClass: snapshot.dataClass,
    kind: CATALOGUE_KIND, tags: catalogue, ...(relationships?.length ? { relationships } : {}) }, snapshot.dataClass);
  const data = { spreadsheetId: snapshot.sheet.spreadsheetId, selectedTab: snapshot.sheet.selectedTab, dataClass: snapshot.dataClass,
    inputDigest: snapshot.inputDigest, retrievedAt: snapshot.sheet.retrievedAt, column: snapshot.sheet.friendshipTagsColumn, contacts,
    ...(checked === null ? {} : { catalogue: checked.tags }),
    ...(checked?.relationships.length ? { relationships: checked.relationships } : {}),
    ...(proposals === null ? {} : { proposals: proposals.proposals, staleProposals: proposals.stale }) };
  const queueButton = (queue: string, label: string, hidden = false) =>
    `<button type="button" id="tag-queue-${queue}" class="tag-queue" data-queue="${queue}" aria-pressed="false"${hidden ? ' hidden' : ''}>${label} <span class="tag-count"></span></button>`;
  const order = activity === null ? 'No saved Messages observations were provided, so contacts are listed by name.' :
    'Listed by most observed direct texts first: saved Google Messages one-to-one conversations linked to a Sheet Contact ID by ' +
    'exact number or your review. Group chats, shared emails, Gmail and Muse recency never count. Counts cover saved, partial ' +
    'history only, not totals; separately kept captures may overlap, so only the larger one counts ("at least"). Contacts with ' +
    'unknown direct activity follow, by name.';
  return `<section class="panel" id="friendship-tags" aria-labelledby="friendship-tags-title"><div class="label">Categorize contacts</div>
<h2 id="friendship-tags-title">Friendship tags: where you know people from</h2>
<p><a href="dashboard.html">Back to the dashboard</a></p>
<p class="muted">Choose one or more tags for each Sheet contact. Nothing is tagged automatically. <strong>In the Sheet</strong> shows this
snapshot (retrieved ${escape(snapshot.sheet.retrievedAt ?? 'at an unknown time')}); your choices are local drafts in this browser until they are
applied to the Sheet and read back.</p>
<div class="tag-progress"><progress id="tag-progress" max="1" value="0" aria-labelledby="tag-progress-text"></progress><span id="tag-progress-text" class="muted"></span></div>
<div class="tag-toolbar"><div id="tag-queues" class="tag-queues" role="group" aria-label="Show">${queueButton('proposals', 'Proposals', true)}
${queueButton('uncategorized', 'Uncategorized')}${queueButton('drafts', 'Drafts')}${queueButton('skipped', 'Skipped')}${queueButton('all', 'All')}</div>
<label><span class="label">Find a contact</span><input id="tag-search" type="search" placeholder="Name, email, phone or tag…" autocomplete="off"></label></div>
<div class="tag-actions"><button type="button" id="tag-undo" class="tag-button" disabled>Undo</button></div>
<p id="tag-order" class="muted">${escape(order)}</p>
<p class="muted">Tap tags on a contact to select several, then Submit to save them as a local draft and move on. Moving between
contacts or pages never saves anything.</p>${checked?.relationships.length ? `
<p id="tag-inheritance" class="muted">Some tags imply others: ${escape(checked.relationships.map(r => `${r.child} → ${r.parent}`).join('; '))}.
Implied tags are shown as inherited (dashed) and come from your tag catalogue on every rebuild. They are never written to the Sheet or
your drafts; choose an inherited tag to keep it explicitly, even without the tag it comes from.</p>` : ''}
<div class="tag-pager"><button type="button" id="tag-page-prev" class="tag-button">Previous page</button>
<span id="tag-page-label" class="muted" tabindex="-1"></span><button type="button" id="tag-page-next" class="tag-button">Next page</button></div>
<ul id="tag-page" class="tag-page" aria-label="Contacts on this page"></ul>
<div id="tag-card" class="tag-card"><p id="tag-position" class="muted"></p><h3 id="tag-contact" tabindex="-1"></h3><small id="tag-contact-detail" class="source-id"></small>
<div class="label">In the Sheet</div><ul id="tag-applied" class="tag-list" aria-label="Tags in the Sheet snapshot"></ul>
<div id="tag-proposal" class="tag-proposal" hidden><div class="label">Proposed (not saved until you accept)</div>
<ul id="tag-proposed" class="tag-list" aria-label="Proposed tags"></ul><p id="tag-reason" class="muted"></p>
<button type="button" id="tag-accept" class="tag-button primary">Accept proposal &amp; submit</button></div>
<div class="label">Your tags</div><ul id="tag-draft" class="tag-list" aria-label="Your tags for this contact"></ul>
<p id="tag-state" class="notice"></p><button type="button" id="tag-keep" class="tag-button" hidden>Keep my draft</button>
<fieldset class="tag-fieldset"><legend class="label">Edit this contact's tags directly (saved right away; stays on this contact)</legend><div id="tag-choices" class="tag-choices"></div></fieldset>
<label for="tag-new" class="label">New tag</label><div class="tag-row"><input id="tag-new" maxlength="80" autocomplete="off" placeholder="For example: College, Church, Work">
<button type="button" id="tag-add" class="tag-button">Add tag</button></div>
<div class="tag-actions"><button type="button" id="tag-prev" class="tag-button">Previous</button><button type="button" id="tag-next" class="tag-button">Next</button>
<button type="button" id="tag-skip" class="tag-button">Skip</button>
<button type="button" id="tag-revert" class="tag-button">Discard draft</button><button type="button" id="tag-save" class="tag-button primary">Submit &amp; next</button></div></div>
<div id="tag-empty" hidden><p id="tag-empty-text" class="notice" tabindex="-1"></p></div>
<button type="button" id="tag-unskip" class="tag-button" hidden>Show skipped contacts again</button>
<p id="tag-status" class="muted" role="status" aria-live="polite"></p>
<details id="tag-sync"><summary>Apply drafts to the Sheet (<span id="tag-pending-count">0</span> ready)</summary>
<ul id="tag-pending-list"></ul><p id="tag-orphans" class="notice" hidden></p>
<p><button type="button" id="tag-download" class="tag-button">Download tag changes</button></p>
<p><label for="tag-import" class="label">Load saved tag changes (for a rebuilt dashboard)</label><input id="tag-import" type="file" accept=".json,application/json"></p>
<ol class="muted"><li>Plan exact tag-only cell updates (no row numbers or JSON editing):
<code>npm run contacts:friendship-tags -- --changes "&lt;friendship-tag-changes.json&gt;" --sheet "&lt;fresh Sheet snapshot&gt;" --output "&lt;new plan.json&gt;"</code></li>
<li>Apply the plan through your approved Sheet workflow; this dashboard never writes to the Sheet.</li>
<li>Read the Sheet again, confirm with <code>--readback "&lt;plan.json&gt;"</code>, and rebuild this dashboard. Drafts that match the Sheet clear themselves.</li></ol></details>
<script id="friendship-tag-data" type="application/json">${json(data)}</script></section>`;
}

export { friendshipTagPanel, readFriendshipTagCatalogue, validateFriendshipTagCatalogue, parseFriendshipTagCatalogue,
  resolveFriendshipTags, readFriendshipTagProposals,
  validateFriendshipTagProposals, directTextActivity, messageLineage, FRIENDSHIP_TAGS_SCRIPT, FRIENDSHIP_TAGS_STYLE };
export type { DirectActivity, FriendshipTagRelationship, FriendshipTagCatalogue };
