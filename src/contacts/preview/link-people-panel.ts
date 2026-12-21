import { escape, jsonForHtml } from '../core/lib.ts';
import { memberRef } from '../model/connection-identity.ts';
import { MAX_STABLE_PEOPLE_LINK_BYTES, packReviewRejections } from '../links/link-files.ts';
import { addressConflict, exactLinkBatch, linkConflict, linkPeopleFile, linkPeopleQueueRows, packLinkPeopleData,
  rejectionMatches, unpackLinkPeopleData } from './link-people-data.ts';
import type { LinkPeopleData } from './link-people-data.ts';
import { profileBadge } from './profile-badge.ts';
import { avatarTone, icon } from './workspace-ui.ts';
import { readTrackingChoices } from './tracking-choice.ts';

const LINK_PEOPLE_FILE = 'link-people.html';
const LINK_PEOPLE_EXPORT = 'people-links.json';

function linkPeopleNotice(count: number): string {
  return count ? `<p class="notice"><strong>${count} ${count === 1 ? 'link needs' : 'links need'} a look.</strong> <a class="review-links-action" href="${LINK_PEOPLE_FILE}">Review links</a></p>` : '';
}

function linkPeoplePanel(data: LinkPeopleData, spreadsheetId: string, trackingScope: string, owner = false) {
  const sheetUrl = /^[a-zA-Z0-9_-]+$/.test(spreadsheetId) ?
    `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit` : null;
  const reasons = {
    'missing-contact': 'The Sheet contact is no longer available.',
    'missing-person': 'A source account is no longer available.',
    'unverified-person': 'This older link does not identify the account you reviewed.',
    'split-person': 'The source accounts now appear as separate people.',
    conflict: 'The current information conflicts with the saved link.'
  };
  return {
    about: `<p>People with recent one-to-one activity come first. Shared group chats can add context, but they never suggest a match on their own.</p>
<p>Export reviewed links to a private folder and use <code>--people-links "&lt;path to ${LINK_PEOPLE_EXPORT}&gt;"</code> on later builds. Your choices carry over, and any saved link that needs another look is shown here. The live Sheet is never changed by this page.</p>`,
    style: LINK_PEOPLE_STYLE,
    body: `<div class="link-people">
${data.reviewAttention.length ? `<section class="panel" aria-labelledby="saved-link-attention">
<h2 id="saved-link-attention">Saved links to check</h2>
<p>These choices are still saved. Heartbeat did not use them this time.</p>
<ul>${data.reviewAttention.map(item =>
    `<li>${item.kind} for <strong>${escape(item.label)}</strong>: ${reasons[item.reason]}</li>`).join('')}</ul></section>` : ''}
<section class="panel link-tools" aria-labelledby="link-tools-title">
<div class="link-toolbar"><div><h2 id="link-tools-title" tabindex="-1">${icon('link')}Review drafts</h2><p class="muted">${owner ?
    'Choices are saved in Heartbeat, not in the Sheet.' : 'Export your choices to keep a copy.'}</p></div>
<div class="link-actions"><button class="ui-icon-button" type="button" id="link-undo" aria-label="Undo" title="Undo" disabled>${icon('undo')}</button>
<button class="ui-button" type="button" id="link-export" disabled>Export reviewed links</button></div></div>
<p id="link-group-scope" class="muted" hidden>Showing group members. <a href="${LINK_PEOPLE_FILE}">Show all people</a> to undo saved decisions.</p>
<p id="link-status" class="muted" role="status">Loading saved review…</p>
<p id="link-hidden-drafts" class="muted" hidden></p>
<details class="link-disclosure" id="link-exact-preview" hidden><summary>Preview exact matches</summary>
<p id="link-exact-count"></p><ul id="link-exact-list"></ul>
<div class="link-actions"><button class="ui-button ui-primary" type="button" id="link-confirm-exact" disabled>Confirm all exact matches</button>
<button class="ui-button" type="button" id="link-undo-all" disabled>Undo all exact matches</button></div></details>
<p id="link-undo-note" class="muted" hidden>To undo a batch, restore any people or contacts marked as a business first.</p></section>
<details class="panel link-disclosure" id="link-skipped" hidden><summary>For later</summary><ul id="link-skipped-list"></ul></details>
<details class="panel link-disclosure" id="link-linked" hidden><summary id="link-linked-summary">Linked</summary>
<ul id="link-linked-list" class="link-linked-list"></ul></details>
<div id="link-rows" class="link-rows" aria-busy="true"><div class="panel link-loading" aria-hidden="true"><span></span><span></span></div></div>
<details class="panel link-disclosure" id="link-auto" hidden><summary>Joined automatically</summary>
<p class="muted">These names obviously match one Sheet contact, so Connections joined them. Nothing was written to the Sheet.</p>
<ul id="link-auto-list"></ul></details>
<details class="panel link-disclosure" id="link-not-tracking" hidden><summary>People you don't track</summary><ul id="link-not-tracking-list"></ul></details>
<template id="link-empty"><p class="ui-empty">${icon('link')}No saved people need link review.</p></template>
</div>`,
    data: `<script id="link-people-data" type="application/json">${jsonForHtml(packLinkPeopleData({ ...data, sheetUrl, trackingScope }))}</script>`,
    scripts: [LINK_PEOPLE_SCRIPT]
  };
}

const LINK_PEOPLE_STYLE = `
.link-people{overflow-wrap:anywhere}.link-tools{margin-bottom:var(--space-grid)}
.link-toolbar,.link-actions{display:flex;align-items:center;gap:var(--space-2);flex-wrap:wrap}
.link-toolbar{justify-content:space-between;gap:var(--space-3)}
.link-toolbar h2{display:flex;align-items:center;gap:var(--space-2);font-size:var(--text-heading);margin:0}
.link-toolbar h2 .ui-icon{color:var(--muted)}.link-toolbar p,#link-status,#link-hidden-drafts{margin:var(--space-1) 0 0}
#link-group-scope,#link-undo-note{margin:var(--space-2) 0 0}
#link-group-scope a{display:inline-flex;align-items:center;min-height:var(--control)}
.link-disclosure{margin:0}.link-disclosure>summary{color:var(--accent);min-height:var(--control);align-content:center}
#link-exact-preview{margin-top:var(--space-2)}
.link-disclosure>summary:hover,.link-disclosure>summary:active{background:var(--sunken)}
.link-rows,.link-unmatched{display:grid;gap:var(--space-grid)}.link-rows .panel.link-row{margin:0}
.link-section-title{font-size:var(--text-heading);margin:0}
.link-unmatched-actions{margin-top:var(--space-3)}
.link-row:target,.link-row:focus{outline:2px solid var(--accent);outline-offset:2px}
.link-question{font-size:var(--text-heading);margin:0}
.link-context{margin:var(--space-1) 0 var(--space-3)}
.link-comparison,.link-loading{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-grid);align-items:start}
.link-side,.link-loading>span{background:var(--sunken);border-radius:var(--radius-input);padding:var(--space-3);min-width:0}
.link-side .ui-label{display:block;font-weight:700;margin-bottom:var(--space-2)}
.link-name{display:flex;align-items:center;gap:var(--space-3);min-width:0}
.link-name>div{min-width:0}.link-name strong{font-size:var(--text-heading)}
.link-name .ui-avatar{--avatar-size:40px}
.link-meta,.link-evidence,.link-warning,.link-result{margin:var(--space-2) 0 0;font-size:var(--text-small)}
.link-side small{margin-top:var(--space-2)}.link-evidence{color:var(--text-2)}
.link-warning{background:var(--warm-soft);color:#78431b;border-radius:var(--radius-input);padding:var(--space-2) var(--space-3)}
.link-side+.link-side{margin-top:var(--space-2)}.link-choices{list-style:none;padding:0;margin:0;min-width:0}
.link-side .link-actions{margin-top:var(--space-3)}.link-other{margin-top:var(--space-grid);border-top:1px solid var(--line-soft)}
.link-row footer{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);flex-wrap:wrap;
margin-top:var(--space-3);border-top:1px solid var(--line-soft)}
.link-row footer>a{display:inline-flex;align-items:center;min-height:var(--control);padding:0 var(--space-2)}
.link-row footer>a:hover,.link-row footer>a:active{background:var(--sunken)}
.link-row .link-other input{display:block;margin-top:var(--space-2)}
.link-loading>span{display:block;min-height:146px}
#link-skipped{margin-bottom:var(--space-grid)}#link-not-tracking,#link-auto{margin-top:var(--space-grid)}
#link-skipped ul,#link-not-tracking ul,#link-auto ul{list-style:none;margin:0;padding:0}
#link-skipped li,#link-not-tracking li,#link-auto li{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);padding:var(--space-2) 0}
#link-skipped li+li,#link-not-tracking li+li,#link-auto li+li{border-top:1px solid var(--line-soft)}
#link-auto p{margin:var(--space-1) 0 var(--space-2)}#link-auto li small{display:block}
#link-linked{margin-bottom:var(--space-grid)}
.link-linked-list{list-style:none;padding:0;margin:0}
.link-linked-list>li+li{border-top:1px solid var(--line-soft)}
.link-linked-row{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr) auto;align-items:center;
gap:var(--space-3);padding:var(--space-3) 0}
.link-linked-person{min-width:0}
.link-linked-person .link-meta{display:block;color:var(--text-2)}
.link-linked-arrow{color:var(--muted)}
.link-linked-actions{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2)}
.link-status-chip{display:inline-flex;align-items:center;gap:var(--space-1);border-radius:999px;background:var(--accent-soft);
color:var(--accent);font-size:var(--text-small);font-weight:600;padding:var(--space-1) var(--space-2);white-space:nowrap}
.link-status-chip:before{content:"";width:6px;height:6px;border-radius:50%;background:var(--accent)}
.link-linked-row .link-result{grid-column:1/-1;margin:0}
.ui-button.link-unlink{background:transparent;border-color:transparent;color:var(--accent)}
.ui-button.link-unlink:not(:disabled):hover,.ui-button.link-unlink:not(:disabled):active{background:var(--sunken);color:var(--text)}
@media(max-width:899px){.link-comparison,.link-loading{grid-template-columns:minmax(0,1fr);gap:var(--space-2)}}
@media(max-width:899px){.link-linked-row{grid-template-columns:minmax(0,1fr)}.link-linked-arrow{display:none}}
`;

const LINK_PEOPLE_SCRIPT = `(()=>{
const linkConflict=${linkConflict.toString()},linkPeopleFile=${linkPeopleFile.toString()};
const addressConflict=${addressConflict.toString()},exactLinkBatch=${exactLinkBatch.toString()};
const rejectionMatches=${rejectionMatches.toString()};
const linkPeopleQueueRows=${linkPeopleQueueRows.toString()};
const memberRef=${memberRef.toString()};
const exportOptions={ref:memberRef,pack:${packReviewRejections.toString()},maxBytes:${MAX_STABLE_PEOPLE_LINK_BYTES}};
const profileBadge=${profileBadge.toString()};
const avatarTone=${avatarTone.toString()};
const readTrackingChoices=${readTrackingChoices.toString()};
const data=(${unpackLinkPeopleData.toString()})(JSON.parse(document.getElementById('link-people-data').textContent));
const rows=document.getElementById('link-rows'),status=document.getElementById('link-status');
const linkedPanel=document.getElementById('link-linked'),linkedSummary=document.getElementById('link-linked-summary');
const linkedList=document.getElementById('link-linked-list');
const hiddenDrafts=document.getElementById('link-hidden-drafts');
const undo=document.getElementById('link-undo'),download=document.getElementById('link-export');
const bulk=document.getElementById('link-confirm-exact'),undoBulk=document.getElementById('link-undo-all');
const skippedPanel=document.getElementById('link-skipped'),skippedList=document.getElementById('link-skipped-list');
const trackingPanel=document.getElementById('link-not-tracking'),trackingList=document.getElementById('link-not-tracking-list');
const storage='heartbeat.linkPeople.v1:'+data.draftScope;
const suggestionLimit=3,searchLimit=10;
const same=(decision,row,contact)=>rejectionMatches(decision,row)&&decision.contact===contact.key;
const rowByKey=new Map(data.rows.map(row=>[row.key,row])),contactByKey=new Map(data.contacts.map((c,i)=>[c.key,i]));
const nameKey=name=>name.toLocaleLowerCase(),nameCounts=new Map();
for(const contact of data.contacts){
  const key=nameKey(contact.name);nameCounts.set(key,(nameCounts.get(key)??0)+1);
}
const baseline=data.activeRejections;
let saved=null,stored=[],decisions=[],canSave=true,loadedChoices;
const skipped=new Map();
let activeId,groupMembers;
const inScope=row=>!groupMembers.size||groupMembers.has(row.id);
function readScope(){
  activeId=location.hash.slice(1);
  groupMembers=new Set(new URLSearchParams(activeId).getAll('member'));
  document.getElementById('link-group-scope').hidden=!groupMembers.size;
}
readScope();
const prefill=new URLSearchParams(location.search).get('search')==='1';
let activeSearch=null;
const preferences=window.heartbeatChartPreferences;
const business=(edits,item)=>!edits||preferences.businessState(edits,item.businessTag,null).active;
function readChoices(){try{return preferences.read();}catch{return null;}}
const dismissal=d=>d?.kind==='none';
const linkDrafts=entries=>entries.filter(d=>!dismissal(d));
const eligible=(edits,d)=>!business(edits,rowByKey.get(d.person))&&
  (dismissal(d)||!business(edits,data.contacts[contactByKey.get(d.contact)]));
const exportable=edits=>decisions.filter(d=>!dismissal(d)&&eligible(edits,d));
const workingRows=edits=>data.rows.filter(row=>!row.autoJoin&&!business(edits,row));
const autoPanel=document.getElementById('link-auto'),autoList=document.getElementById('link-auto-list');
const choicesForTracking=()=>readTrackingChoices(data.trackingScope,data.trackingUpgrades);
const membersIn=choices=>new Set(choices.flatMap(choice=>choice.members));
const isHidden=(row,members)=>row.trackingKeys?.some(key=>members.has(key));
function changeTracking(choice,exclude,row){
  try{
    if(exclude){
      const base=choice.key;
      for(let suffix=1;localStorage.getItem(choice.key)!==null;suffix++)choice.key=base+'-'+suffix;
    }
    const value=exclude?JSON.stringify({label:choice.label,members:choice.members}):null;
    if(exclude)localStorage.setItem(choice.key,value);else localStorage.removeItem(choice.key);
    if(localStorage.getItem(choice.key)!==value)throw new Error('Tracking choice did not change.');
  }catch(error){status.textContent='Could not save your choice. No tracking choice changed.';return;}
  render();status.textContent=exclude?choice.label+' was hidden from Review links and reach-out suggestions.':
    'Undid hiding '+choice.label+'.';
  if(exclude){
    trackingPanel.open=true;
    document.getElementById('undo-tracking-'+choice.key)?.focus();
  }else if(row&&document.getElementById(row.id))focusRow(row.id);
  else (trackingPanel.hidden?document.getElementById('link-tools-title'):trackingPanel.querySelector('summary')).focus();
}
function hidePerson(row){
  changeTracking({key:data.trackingScope+row.trackingKeys[0],label:row.label,members:row.trackingKeys},true,row);
}
const exactBatch=(edits,pending=stored)=>exactLinkBatch(data,pending,linkConflict,addressConflict,
  (row,target)=>!business(edits,row)&&!business(edits,data.contacts[target]));
const shownBatch=(edits,hidden)=>exactBatch(edits).filter(d=>{
  const row=rowByKey.get(d.person);
  return inScope(row)&&!skipped.has(d.person)&&!isHidden(row,hidden);
});
function el(tag,text){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;}
function button(text,action,primary=false){
 const node=el('button',text);node.type='button';node.className=primary?'ui-button ui-primary':'ui-button';node.onclick=action;return node;
}
function focusRow(id){document.getElementById(id)?.focus();}
function personHeading(name,kind,initials,photo,key){
 const heading=el('div'),label=el('span',kind),person=el('div'),badge=profileBadge(initials,photo),copy=el('div'),title=el('strong',name);
 label.className='ui-label';person.className='link-name';title.className='ui-ellipsis';title.title=name;
 badge.className='ui-avatar ui-tone-'+avatarTone(name);if(photo)window.heartbeatPortrait?.mark(badge,key);copy.append(title);person.append(badge,copy);heading.append(label,person);
 return heading;
}
function evidenceCopy(reason){
 if(reason==='Same normalized name')return 'The names match, ignoring case and punctuation.';
 if(reason==='Email local-part words match')return 'The email address contains the same name.';
 return reason;
}
function detailsFor(row,i,pending){
  const contact=data.contacts[i],option=row.choices.find(choice=>choice.contact===i);
  const warnings=[...(option?.warnings??[])];
  let hard=row.exactTargets.some(targets=>!targets.includes(i))?'Exact email or phone points to a different contact.':
    linkConflict(row.facts)??data.boundFacts[i].map(facts=>facts.id===row.id?null:linkConflict(row.facts,facts)).find(Boolean);
  if(!hard)hard=pending.filter(d=>d.kind==='confirmed'&&d.contact===contact.key).map(d=>
    linkConflict(row.facts,rowByKey.get(d.person).facts)).find(Boolean);
  if(hard&&!warnings.includes(hard))warnings.push(hard);
  if(!option&&!hard&&row.observed.some(key=>!contact.normalized.includes(key)&&
    contact.normalized.some(other=>other.split(':')[0]===key.split(':')[0])))
    warnings.push('Observed and saved email or phone differ; verify before linking.');
  return {warnings,blocked:!!hard,evidence:option?.evidence??[]};
}
function valid(next){
  if(!Array.isArray(next)||next.length>10500)return false;
  const pending=[];
  for(const d of next){
    const row=d&&rowByKey.get(d.person),i=d&&contactByKey.get(d.contact);
    if(dismissal(d)){
      if(!row||row.confirmedMatch||!Number.isInteger(d.count)||d.count<0||d.count>suggestionLimit+searchLimit||
        d.count>pending.length||pending.slice(pending.length-d.count).some(r=>r.person!==d.person||r.kind!=='rejected')||
        pending.some(r=>r.person===d.person&&(dismissal(r)||r.kind==='confirmed')))return false;
      pending.push(d);continue;
    }
    if(!row||i===undefined||!['confirmed','rejected'].includes(d.kind)||
      (row.inferredTarget!==undefined&&row.inferredTarget!==i)||
      (d.batch!==undefined&&(d.kind!=='confirmed'||!Number.isSafeInteger(d.batch)||d.batch<1))||
      baseline.some(r=>same(r,row,data.contacts[i]))||pending.some(r=>r.person===d.person&&
        (dismissal(r)||r.kind==='confirmed'||r.contact===d.contact))||
      (d.kind==='confirmed'&&(row.confirmedMatch||detailsFor(row,i,pending).blocked)))return false;
    pending.push(d);
  }
  return true;
}
function load(edits){
  try{
    const value=localStorage.getItem(storage),choices=edits?JSON.stringify([edits.business,edits.person]):null;
    if(canSave&&value===saved&&choices===loadedChoices)return;
    const next=JSON.parse(value??'[]');
    if(!Array.isArray(next)||next.length>10500)throw new Error('Invalid review drafts.');
    const current=[];
    let batchId,allowed;
    for(const d of next){
      if(d?.kind!=='confirmed'||!Number.isSafeInteger(d.batch)||d.batch<1){current.push(d);batchId=undefined;continue;}
      if(d.batch!==batchId){
        batchId=d.batch;
        allowed=new Map(exactBatch(edits,current).map(match=>[match.person,match.contact]));
      }
      if(allowed.has(d.person)&&allowed.get(d.person)===d.contact)current.push(d);
    }
    if(!valid(current))throw new Error('Invalid review drafts.');
    saved=value;stored=next;decisions=current;canSave=true;loadedChoices=choices;
    const count=stored.reduce((total,d)=>total+(dismissal(d)?1-d.count:1),0);
    status.textContent=count ? count+' saved '+(count===1?'decision.':'decisions.') : 'No review drafts yet.';
  }catch(error){canSave=false;status.textContent='This browser could not read your drafts. No decisions were changed.';}
}
function save(next,persisted,message,focus){
  if(!canSave||!valid(next)){status.textContent='That decision conflicts with this review. No draft changed.';return;}
  if(persisted.length>10500){status.textContent='Too many saved decisions. No draft changed.';return;}
  const edits=readChoices();
  if(next.some(d=>!decisions.includes(d)&&!eligible(edits,d))){
    render();status.textContent='That person or contact is excluded from this review. No draft changed.';return;}
  try{
    if(localStorage.getItem(storage)!==saved){
      load(edits);render(edits);
      if(canSave)status.textContent='Drafts changed in another tab. Review the refreshed choices.';
      return;
    }
    const value=JSON.stringify(persisted);localStorage.setItem(storage,value);
    saved=value;stored=persisted;decisions=next;
  }catch(error){status.textContent='This browser could not save the decision. The previous drafts are unchanged.';return;}
  render();status.textContent=message;focusRow(focus);
}
function append(added,message,focus){
  // Keep filtered drafts in order; they may become eligible again.
  const active=new Set(decisions),filtered=stored.filter(d=>!active.has(d)&&rowByKey.has(d?.person));
  if(added.some(d=>filtered.some(prior=>prior.person===d.person)||
    d.kind==='confirmed'&&detailsFor(rowByKey.get(d.person),contactByKey.get(d.contact),filtered).blocked)){
    status.textContent='This choice conflicts with a saved draft. Show all people to review it.';return;
  }
  save([...decisions,...added],[...stored,...added],message,focus);
}
const canUndo=()=>canSave&&!groupMembers.size;
const latestBatch=entries=>entries.findLast(d=>d?.kind==='confirmed'&&Number.isSafeInteger(d.batch)&&d.batch>0)?.batch;
function canUndoBatch(batch,edits){
  const active=new Set(decisions);
  return stored.every(d=>d?.batch!==batch||active.has(d)&&eligible(edits,d));
}
function option(row,i){
  const contact=data.contacts[i],choice=detailsFor(row,i,decisions),item=el('li');
  item.className='link-side';
  item.append(personHeading(contact.name,'Saved in Google Sheets',contact.initials,contact.photo,contact.key));
  item.append(el('small',contact.addresses.length?contact.addresses.join(' · '):'No saved email or phone'));
  if(nameCounts.get(nameKey(contact.name))>1)item.append(el('small','Contact ID: '+contact.id));
  const evidence=el('p',choice.evidence.map(evidenceCopy).join(' · ')||'No saved evidence for this match.');
  evidence.className='link-evidence';item.append(evidence);
  if(choice.warnings.length){const warning=el('p',choice.warnings.join(' '));warning.className='link-warning';item.append(warning);}
  const actions=el('div');actions.className='link-actions';
  const confirm=button('Same person',()=>append([{person:row.key,contact:contact.key,kind:'confirmed'}],
    'Link draft saved for '+row.label+'.',row.id),true);
  confirm.dataset.confirm=contact.id;confirm.disabled=!canSave||choice.blocked;
  confirm.setAttribute('aria-label','Same person: '+row.label+' and '+contact.name+' ('+contact.id+')');
  actions.append(confirm);item.append(actions);return item;
}
function linkedItem(row){
 const contact=data.contacts[row.inferredTarget],item=el('li');
 const contactId=nameCounts.get(nameKey(contact.name))>1?'Contact ID: '+contact.id:'';
 const contactLabel=contact.name+(contactId?' ('+contactId+')':'');
 item.className='link-linked-row';item.id=row.id;item.tabIndex=-1;
 item.setAttribute('aria-label','Linked '+row.label+' to '+contactLabel);
 const conversation=personHeading(row.label,'From conversations',row.initials,row.photo,row.portraitKey);
 conversation.className='link-linked-person';
 const arrow=el('span','to');arrow.className='link-linked-arrow';
 const target=personHeading(contact.name,'Saved in Google Sheets',contact.initials,contact.photo,contact.key);
 target.className='link-linked-person';
 for(const detail of [contact.addresses.join(' · '),contactId].filter(Boolean)){
   const meta=el('small',detail);meta.className='link-meta';target.append(meta);
 }
 const chip=el('span','Linked');chip.className='link-status-chip';
 chip.setAttribute('aria-label','Status: Linked');
 const unlink=decisions.find(d=>d.kind==='rejected'&&same(d,row,contact));
 const note=el('p','Unlink draft saved. Export and rebuild to apply.');
 note.className='link-result';note.hidden=!unlink;
 const action=button(unlink?'Undo unlink':'Unlink',()=>{
   if(unlink){
     save(decisions.filter(d=>d!==unlink),stored.filter(d=>d!==unlink),'Unlink draft undone.',row.id);
     return;
   }
   append([{person:row.key,contact:contact.key,kind:'rejected'}],
     'Unlink draft saved. Export and rebuild to apply.',row.id);
 });
 action.className='ui-button link-unlink';action.disabled=!canSave;
 action.setAttribute('aria-label',(unlink?'Undo unlink for ':'Unlink ')+row.label+' from '+contactLabel);
 const actions=el('div');actions.className='link-linked-actions';actions.append(chip,action);
 item.append(conversation,arrow,target,actions,note);
 return item;
}
function lastDecisionKey(){
  const last=stored.at(-1);
  return last?JSON.stringify([stored.length,last.person,last.contact,last.kind,last.batch]):'';
}
function lastSkipped(edits){
  const current=lastDecisionKey();
  return [...skipped].findLast(([key,after])=>{
    const row=rowByKey.get(key);
    return after===current&&inScope(row)&&!business(edits,row);
  });
}
function skipRow(row,working,unmatched){
  skipped.set(row.key,lastDecisionKey());
  const next=working.slice(working.indexOf(row)+1).find(item=>!skipped.has(item.key));
  render();status.textContent=unmatched?'Left '+row.label+' for later.':'Skipped '+row.label+' for now.';
  if(next)focusRow(next.id);else skippedPanel.querySelector('summary').focus();
}
function render(edits=readChoices()){
  const restoreFocus=activeSearch?.input===document.activeElement;
  const previousSearch=activeSearch;
  activeSearch=null;
  const scoped=workingRows(edits).filter(inScope);
  let untracked;
  try{untracked=choicesForTracking();}
  catch(error){
    rows.setAttribute('aria-busy','false');
    const note=el('p','Saved tracking choices could not be read. Reload to try again.');
    note.className='panel';rows.replaceChildren(note);trackingPanel.hidden=true;linkedPanel.hidden=true;return;
  }
  const hiddenMembers=membersIn(untracked),availableRows=scoped.filter(row=>!isHidden(row,hiddenMembers));
  trackingPanel.hidden=!untracked.length;
  trackingPanel.querySelector('summary').textContent="People you don't track ("+untracked.length+")";
  trackingList.replaceChildren(...untracked.map(choice=>{
    const members=new Set(choice.members),row=scoped.find(item=>isHidden(item,members));
    const entry=el('li'),restore=button('Undo',()=>changeTracking(choice,false,row));
    restore.id='undo-tracking-'+choice.key;restore.setAttribute('aria-label','Undo hiding '+choice.label);
    entry.append(el('span',choice.label),restore);return entry;
  }));
  const queue=linkPeopleQueueRows(availableRows);
  const linked=availableRows.filter(row=>row.confirmedMatch);
  const rejected=[...baseline,...decisions.filter(d=>d.kind==='rejected')];
  const autoRows=data.rows.filter(row=>row.autoJoin&&!business(edits,row)&&inScope(row)&&
    !business(edits,data.contacts[row.inferredTarget]));
  autoPanel.hidden=!autoRows.length;
  autoPanel.querySelector('summary').textContent='Joined automatically ('+autoRows.length+')';
  autoList.replaceChildren(...autoRows.map(row=>{
    const contact=data.contacts[row.inferredTarget],entry=el('li'),copy=el('div');
    copy.append(el('span',row.autoJoin.name+' \u2192 '+contact.name),el('small',row.autoJoin.text));
    copy.lastChild.className='muted';entry.append(copy);
    if(rejected.some(d=>same(d,row,contact))){entry.append(el('small','Separation draft saved. Export and rebuild to apply.'));return entry;}
    const reject=button('Not the same',()=>append([{person:row.key,contact:contact.key,kind:'rejected'}],
      'Separation draft saved for '+row.autoJoin.name+'. Export and rebuild to apply.'));
    reject.dataset.reject=contact.id;reject.disabled=!canSave;
    reject.setAttribute('aria-label','Not the same: '+row.autoJoin.name+' and '+contact.name);
    entry.append(reject);return entry;
  }));
  const dismissed=new Set(decisions.filter(dismissal).map(d=>d.person));
  const confirmed=new Map(decisions.filter(d=>d.kind==='confirmed'&&eligible(edits,d)).map(d=>[d.person,d.contact]));
  const available=(row,i)=>(row.inferredTarget===undefined||row.inferredTarget===i)&&
    !business(edits,data.contacts[i])&&!rejected.some(d=>same(d,row,data.contacts[i]));
  const suggested=row=>row.choices.filter(choice=>available(row,choice.contact)).slice(0,suggestionLimit);
  const isUnmatched=row=>row.inferredTarget===undefined&&!row.confirmedMatch&&!confirmed.has(row.key)&&
    !dismissed.has(row.key)&&!suggested(row).length;
  const withSuggestions=queue.filter(row=>!isUnmatched(row)),withoutSuggestions=queue.filter(isUnmatched);
  const working=[...withSuggestions,...withoutSuggestions];
  const last=stored.at(-1),latest=latestBatch(stored);
  const bulkReady=latest!==undefined&&canUndoBatch(latest,edits);
  const lastReady=last&&(last.batch===undefined?decisions.includes(last)&&eligible(edits,last):bulkReady);
  undo.disabled=!lastSkipped(edits)&&(!lastReady||(!canUndo()&&!(dismissal(last)&&inScope(rowByKey.get(last.person)))));
  undoBulk.disabled=!canUndo()||!bulkReady;
  document.getElementById('link-undo-note').hidden=!canUndo()||latest===undefined||bulkReady;
  const availableCount=exportable(edits).length,hiddenCount=linkDrafts(stored).length-availableCount;
  download.disabled=!canSave||!availableCount;
  hiddenDrafts.hidden=!canSave||!edits||!hiddenCount;
  hiddenDrafts.textContent=hiddenDrafts.hidden?'':hiddenCount+' '+(hiddenCount===1?'draft is':'drafts are')+
    ' hidden and won’t be exported. Restore excluded people or contacts to review them again.';
  const batch=shownBatch(edits,hiddenMembers);
  document.getElementById('link-exact-count').textContent=batch.length+' exact '+(batch.length===1?'match':'matches')+' ready to confirm.';
  document.getElementById('link-exact-preview').hidden=!batch.length&&latest===undefined;
  document.getElementById('link-exact-list').replaceChildren(...batch.map(d=>
    el('li',rowByKey.get(d.person).label+' → '+data.contacts[contactByKey.get(d.contact)].name)));
  bulk.disabled=!canSave||!batch.length;
  rows.setAttribute('aria-busy','false');
  rows.replaceChildren();
  const deferred=queue.filter(row=>skipped.has(row.key));
  skippedPanel.hidden=!deferred.length;
  skippedPanel.querySelector('summary').textContent='For later ('+deferred.length+')';
  skippedList.replaceChildren(...deferred.map(row=>{
    const item=el('li'),name=el('span',row.label),resume=button('Review now',()=>{
      skipped.delete(row.key);render();status.textContent='Back to reviewing '+row.label+'.';focusRow(row.id);
    });
    resume.setAttribute('aria-label','Review now: '+row.label);item.append(name,resume);return item;
  }));
  linkedPanel.hidden=!linked.length;
  linkedSummary.textContent='Linked ('+linked.length+')';
  linkedList.replaceChildren(...linked.map(linkedItem));
  if(!canSave||!edits){
    const error=el('div'),message=el('p',!canSave?'Your review drafts could not be opened.':'Your saved choices could not be opened.');
    error.className='panel link-error';message.id='link-error';message.tabIndex=-1;
    error.append(message,button('Try again',()=>{refresh();focusRow('link-error');if(!rows.querySelector('.link-error'))focusRow('link-tools-title');}));
    rows.append(error);
    if(!edits)return;
  }
  if(queue.length===deferred.length&&canSave){
    const panel=el('div'),empty=document.getElementById('link-empty').content.firstElementChild.cloneNode(true);
    if(deferred.length)empty.lastChild.textContent='All remaining people were left for later.';
    else if(groupMembers.size)empty.lastChild.textContent='No members in this group can be linked from the saved data.';
    panel.className='panel';panel.append(empty);rows.append(panel);
  }
  const unmatchedSection=el('section'),unmatchedTitle=el('h2','No suggested matches ('+
    withoutSuggestions.filter(row=>!skipped.has(row.key)).length+')');
  unmatchedSection.className='link-unmatched';unmatchedTitle.className='link-section-title';
  unmatchedTitle.id='link-unmatched-title';unmatchedSection.setAttribute('aria-labelledby',unmatchedTitle.id);
  unmatchedSection.append(unmatchedTitle);
  for(const row of working.filter(row=>!skipped.has(row.key))){
    const unmatched=isUnmatched(row);
    const card=el('section'),current=confirmed.get(row.key),comparison=el('div'),list=el('ul');
    card.className='panel link-row';card.id=row.id;card.tabIndex=-1;
    card.setAttribute('aria-label','Review '+row.label);
    const question=el('h2',unmatched?'No Sheet match suggested for '+row.label+'.':current?'Link draft for '+row.label:
      row.inferredTarget!==undefined?'Check the name match for '+row.label:'Who is '+row.label+'?');
    const context=el('p',current?'You chose a contact for this conversation.':
      row.inferredTarget!==undefined?'Connections matched this conversation by name. This match is not confirmed.':
      (row.platform?'This '+row.platform+' chat':'This conversation')+' is not linked to anyone in your Sheet.');
    question.className='link-question';context.className='link-context muted';card.append(question);
    if(!unmatched)card.append(context);
    list.className='link-choices';
    if(!unmatched){
      const observed=el('div');comparison.className='link-comparison';observed.className='link-side';
      observed.append(personHeading(row.label,'From conversations',row.initials,row.photo,row.portraitKey),el('small',row.sources.join(', ')));
      if(row.nameMissing)observed.append(el('small','No name yet'));
      const activity=el('p',row.day+' · '+row.activity+' · '+row.samples+' saved '+(row.samples===1?'day':'days'));
      activity.className='link-meta muted';observed.append(activity);
      for(const text of row.warnings){const warning=el('p',text);warning.className='link-warning';observed.append(warning);}
      comparison.append(observed,list);card.append(comparison);rows.append(card);
    }
    const footer=el('footer'),connection=el('a','View in Connections');
    connection.href='connections.html#connection='+encodeURIComponent(row.id);footer.append(connection);
    const inferred=data.contacts[row.inferredTarget];
    const separated=inferred&&!business(edits,inferred)&&decisions.some(d=>d.kind==='rejected'&&same(d,row,inferred));
    if(dismissed.has(row.key)){
      const note=el('p','No match chosen.');note.className='link-result';
      card.replaceChildren(question,note,footer);continue;
    }
    if(!current&&!separated&&!dismissed.has(row.key)){
      const skip=button(unmatched?'Later':'Skip',()=>skipRow(row,working,unmatched));
      skip.dataset.skip='';skip.setAttribute('aria-label',(unmatched?'Later: ':'Skip ')+row.label);
      if(unmatched)skip.classList.add('ui-ghost');
      footer.append(skip);
    }
    if(current||separated){
      const target=current?data.contacts[contactByKey.get(current)]:inferred,item=el('li');
      const note=el('p',current?'Confirmed draft: export and rebuild to apply.':'Separation draft saved. Export and rebuild to apply.');
      item.className='link-side';note.className='link-result';
      item.append(personHeading(target.name,'Saved in Google Sheets',target.initials,target.photo,target.key),note);list.append(item);card.append(footer);continue;
    }
    const fixed=row.inferredTarget!==undefined;
    const suggestions=suggested(row);
    if(suggestions.length)list.append(...suggestions.map(choice=>option(row,choice.contact)));
    else if(fixed){const note=el('li','This contact is no longer eligible for review.');
      note.className='link-side muted';list.append(note);}
    let shownSearchMatches=()=>[];
    const none=button('None of these',()=>{
      const shown=new Set([...suggestions.map(({contact})=>contact),...shownSearchMatches()]);
      const rejected=[...shown].map(contact=>({person:row.key,contact:data.contacts[contact].key,kind:'rejected'}));
      append([...rejected,{person:row.key,kind:'none',count:rejected.length}],
        'No match chosen for '+row.label+'.',row.id);
    });
    none.dataset.none='';none.disabled=!canSave;
    if(suggestions.length)footer.prepend(none);
    if(!fixed&&!unmatched&&data.sheetUrl){
      const add=el('a','Add to Sheet as new contact');
      add.href=data.sheetUrl;add.target='_blank';add.rel='noopener noreferrer';
      add.title='Open your Sheet to add a row if you have edit access';footer.append(add);
    }
    if(fixed){card.append(footer);continue;}
    const more=el(unmatched?'div':'details'),label=el('label','Search by name, contact ID, email or phone');
    more.className='link-disclosure link-other';
    const input=el('input');input.type='search';input.autocomplete='off';label.append(input);
    const matches=el('ol'),matchStatus=el('p');matches.className='link-choices';matchStatus.setAttribute('role','status');
    let searchMatches=[];
    shownSearchMatches=()=>more.open?searchMatches:[];
    input.oninput=()=>{
      const query=input.value.trim().toLocaleLowerCase(),found=query?data.contacts.flatMap((c,i)=>
        available(row,i)&&[c.name,c.id,...c.addresses].some(value=>value.toLocaleLowerCase().includes(query))?[i]:[]):[];
      matchStatus.textContent=!query?'':found.length?found.length+' matching '+(found.length===1?'contact':'contacts')+
        (found.length>searchLimit?'; refine search to see others.':'.'):'No matching contacts.';
      searchMatches=found.slice(0,searchLimit);
      matches.replaceChildren(...searchMatches.map(i=>option(row,i)));
    };
    more.append(label,matchStatus,matches);
    if(unmatched){
      const actions=el('div');
      actions.className='link-actions link-unmatched-actions';
      card.classList.add('link-unmatched-card');
      if(row.warnings.length||row.nameMissing){
        const detail=el('p',[...row.sources,row.day,row.activity].join(' \u00b7 '));
        detail.className='link-meta muted';card.append(detail);
      }
      const find=button('Find in Sheet',()=>{
        more.hidden=!more.hidden;find.setAttribute('aria-expanded',String(!more.hidden));
        if(!more.hidden){activeSearch={id:row.id,input,more};input.focus();}
      });
      more.id='link-search-'+row.id;more.hidden=true;
      find.setAttribute('aria-controls',more.id);find.setAttribute('aria-expanded','false');
      if(data.sheetUrl){
        const add=el('a','Add to Sheet');add.className='ui-button ui-primary';
        add.href=data.sheetUrl;add.target='_blank';add.rel='noopener noreferrer';actions.append(add);
      }
      actions.append(find);
      const hide=button('Not someone I track',()=>hidePerson(row));
      hide.disabled=!row.trackingKeys?.length;
      actions.append(hide);
      actions.append(footer.querySelector('[data-skip]'));
      for(const text of row.warnings){
        const warning=el('p',text);warning.className='link-warning';card.append(warning);
      }
      card.append(actions,more);
      if(row.warnings.length||row.nameMissing){
        footer.replaceChildren(connection);card.append(footer);
      }
      unmatchedSection.append(card);
      if(previousSearch?.id===row.id&&(previousSearch.more.open??!previousSearch.more.hidden)||
        prefill&&row.id===activeId&&!previousSearch){
        more.hidden=false;find.setAttribute('aria-expanded','true');
      }
    }else{
      more.prepend(el('summary','Search your Sheet'));card.append(more,footer);
    }
    if(previousSearch?.id===row.id||prefill&&row.id===activeId&&!previousSearch){
      activeSearch={id:row.id,input,more};
      if(!unmatched)more.open=previousSearch?.more.open??true;
      input.value=previousSearch?.input.value??row.label;
      input.oninput();
      if(restoreFocus)input.focus({preventScroll:true});
    }
  }
  if(unmatchedSection.children.length>1)rows.append(unmatchedSection);
}
bulk.onclick=()=>{
  const edits=readChoices();
  let batch;
  try{batch=shownBatch(edits,membersIn(choicesForTracking()));}
  catch(error){render(edits);return;}
  if(!batch.length)return;
  const group=(latestBatch(stored)??0)+1,added=batch.map(d=>({...d,batch:group}));
  try{linkPeopleFile(data,[...linkDrafts(decisions),...added],new Date().toISOString(),exportOptions);}
  catch(error){status.textContent='Could not confirm exact matches: '+error.message;return;}
  append(added,batch.length+(batch.length===1?' exact match saved as a draft.':' exact matches saved as drafts.'),undoBulk.id);
};
function undoBatch(batch){
  if(!canUndoBatch(batch,readChoices())){render();return;}
  save(decisions.filter(d=>d.batch!==batch),stored.filter(d=>d?.batch!==batch),'Exact-match batch undone.',bulk.id);
}
undoBulk.onclick=()=>{const batch=latestBatch(stored);if(canUndo()&&batch!==undefined)undoBatch(batch);};
undo.onclick=()=>{
  const edits=readChoices(),undone=lastSkipped(edits);
  if(undone){
    const row=rowByKey.get(undone[0]);skipped.delete(row.key);render();
    status.textContent='Skip undone for '+row.label+'.';focusRow(row.id);
    return;
  }
  const last=stored.at(-1);
  if(canSave&&dismissal(last)&&inScope(rowByKey.get(last.person))&&decisions.includes(last)&&eligible(edits,last)){
    const remaining=stored.slice(0,-1-last.count),removed=new Set(stored.slice(remaining.length));
    save(decisions.filter(d=>!removed.has(d)),remaining,'No-match decision undone.',rowByKey.get(last.person).id);
    return;
  }
  if(!canUndo())return;
  if(last?.batch!==undefined)undoBatch(last.batch);
  else if(last&&decisions.includes(last)&&eligible(edits,last))
    save(decisions.slice(0,-1),stored.filter(d=>d!==last),'Last decision undone.',rowByKey.get(last.person).id);
  else render();
};
download.onclick=()=>{
  const edits=readChoices(),working=exportable(edits);
  if(!canSave||!working.length){render();return;}
  try{
    const file=linkPeopleFile(data,working,new Date().toISOString(),exportOptions);
    const url=URL.createObjectURL(new Blob([JSON.stringify(file)],{type:'application/json'}));
    const a=el('a');a.href=url;a.download='${LINK_PEOPLE_EXPORT}';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    const omitted=linkDrafts(stored).length-working.length;
    status.textContent='Links exported. Rebuild with the downloaded file to apply them.'+
      (omitted?' '+omitted+' '+(omitted===1?'hidden draft was':'hidden drafts were')+' left out.':'');
  }catch(error){status.textContent='Could not export links: '+error.message;}
};
function refresh(){
  const edits=readChoices();
  load(edits);render(edits);
}
refresh();
if(activeId)window.addEventListener('load',()=>{
  const active=document.getElementById(activeId);
  if(active?.classList.contains('link-linked-row'))document.getElementById('link-linked').open=true;
  if(active?.classList.contains('link-row')||active?.classList.contains('link-linked-row')){
    active.scrollIntoView();
    (activeSearch?.input??active).focus({preventScroll:true});
  }
},{once:true});
window.addEventListener('storage',refresh);window.addEventListener('focus',refresh);
window.addEventListener('hashchange',()=>{readScope();render();});
document.addEventListener('heartbeat-chart-identities',refresh);
})();`;

export { LINK_PEOPLE_FILE, linkPeopleNotice, linkPeoplePanel };
