import { jsonForHtml } from '../core/lib.ts';
import { memberRef } from '../model/connection-identity.ts';
import { addressConflict, exactLinkBatch, linkConflict, linkPeopleFile } from './link-people-data.ts';
import type { LinkPeopleData } from './link-people-data.ts';
import { profileBadge } from './profile-badge.ts';

const LINK_PEOPLE_FILE = 'link-people.html';
const LINK_PEOPLE_EXPORT = 'people-links.json';

function linkPeopleNotice(count: number): string {
  return count ? `<p class="notice"><strong>${count} ${count === 1 ? 'person has' : 'people have'} dated activity but no Sheet contact.</strong> <a href="${LINK_PEOPLE_FILE}">Review links</a></p>` : '';
}

function linkPeoplePanel(data: LinkPeopleData) {
  return {
    about: '<p>Suggestions use evidence from your saved snapshots. A similar name or shared group chat can suggest a contact, but neither proves identity.</p>',
    style: `.link-people{max-width:800px;overflow-wrap:anywhere}.link-row{scroll-margin-top:12px}
.link-actions{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.link-people button{min-height:44px;padding:6px 12px;
border:1px solid #ded8ce;border-radius:9px;background:#fffdf9}.link-actions [data-confirm]:not(:disabled){background:#263332;color:#fffdf9}
.link-choices{margin:0;padding-left:22px}.link-choices li+li{margin-top:12px}.link-row details{margin-bottom:0}
.link-row input{display:block;max-width:100%}
.link-row:target,.link-row:focus{outline:2px solid #9c3f2f}.link-warning{color:#824330}`,
    body: `<div class="link-people"><div class="page-title"><h1>Review links</h1>
<p>People with recent one-to-one activity come first, followed by other dated activity. Shared activity is not one-to-one contact.</p>
<p id="link-group-scope" hidden>Showing group members. <a href="${LINK_PEOPLE_FILE}">Show all people</a> to undo link decisions.</p></div>
<section class="panel"><h2>Local link drafts</h2>
<p>Confirm saves a draft in this browser. Export to a private folder and rebuild with the same saved inputs, replacing any previous people-links flag with <code>--people-links "&lt;path to ${LINK_PEOPLE_EXPORT}&gt;"</code>. This never writes the live Sheet.</p>
<p id="link-exact-count"></p>
<details id="link-exact-preview" hidden><summary>Preview exact matches</summary><ul id="link-exact-list"></ul></details>
<div class="link-actions"><button type="button" id="link-confirm-exact" disabled>Confirm all exact matches</button>
<button type="button" id="link-undo-all" disabled>Undo all exact matches</button></div>
<div class="link-actions"><button type="button" id="link-export" disabled>Export reviewed links</button>
<button type="button" id="link-undo" disabled>Undo last decision</button></div>
<p id="link-undo-note" class="muted" hidden>To undo a batch, all its decisions must be available. Restore any people or contacts marked as a business first.</p>
<p id="link-status" role="status">Loading the saved review…</p></section><div id="link-rows"></div></div>`,
    data: `<script id="link-people-data" type="application/json">${jsonForHtml(data)}</script>`,
    scripts: [LINK_PEOPLE_SCRIPT]
  };
}

const LINK_PEOPLE_SCRIPT = `(()=>{
const linkConflict=${linkConflict.toString()},linkPeopleFile=${linkPeopleFile.toString()};
const addressConflict=${addressConflict.toString()},exactLinkBatch=${exactLinkBatch.toString()};
const memberRef=${memberRef.toString()};
const profileBadge=${profileBadge.toString()};
const data=JSON.parse(document.getElementById('link-people-data').textContent);
const rows=document.getElementById('link-rows'),status=document.getElementById('link-status');
const undo=document.getElementById('link-undo'),download=document.getElementById('link-export');
const bulk=document.getElementById('link-confirm-exact'),undoBulk=document.getElementById('link-undo-all');
const storage='heartbeat.linkPeople.v1:'+data.draftScope;
const same=(decision,row,contact)=>decision.person===row.key&&decision.contact===contact.key;
const rowByKey=new Map(data.rows.map(row=>[row.key,row])),contactByKey=new Map(data.contacts.map((c,i)=>[c.key,i]));
const baseline=data.rejections;
let saved=null,stored=[],decisions=[],canSave=true,loadedChoices;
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
const eligible=(edits,d)=>!business(edits,rowByKey.get(d.person))&&!business(edits,data.contacts[contactByKey.get(d.contact)]);
const workingRows=edits=>data.rows.filter(row=>!business(edits,row));
const exactBatch=(edits,pending=stored)=>exactLinkBatch(data,pending,linkConflict,addressConflict,
  (row,target)=>!business(edits,row)&&!business(edits,data.contacts[target]));
const shownBatch=edits=>exactBatch(edits).filter(d=>inScope(rowByKey.get(d.person)));
function el(tag,text){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;}
function button(text,action){const node=el('button',text);node.type='button';node.onclick=action;return node;}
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
    if(!row||i===undefined||!['confirmed','rejected'].includes(d.kind)||
      (row.inferredTarget!==undefined&&row.inferredTarget!==i)||
      (d.batch!==undefined&&(d.kind!=='confirmed'||!Number.isSafeInteger(d.batch)||d.batch<1))||
      baseline.some(r=>same(r,row,data.contacts[i]))||pending.some(r=>r.person===d.person&&
        (r.kind==='confirmed'||r.contact===d.contact))||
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
    status.textContent=decisions.length+' saved draft decisions. Nothing is linked by this page.'+
      (current.length===next.length?'':' Some old bulk drafts are no longer eligible and were not loaded.');
  }catch(error){canSave=false;status.textContent='This browser could not read local drafts. No decisions were changed.';}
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
  render();status.textContent=message;document.getElementById(focus)?.focus();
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
  const name=el('div');name.className='avatar-heading';
  if(!row.confirmedMatch)name.append(profileBadge(contact.initials,contact.photo));
  name.append(el('strong',contact.name));
  item.append(name,el('small','Contact '+contact.id+(contact.addresses.length?' · '+contact.addresses.join(' · '):'')));
  if(!row.confirmedMatch)item.append(el('small',choice.evidence.join(' · ')||'Manual choice — no matching evidence.'));
  if(choice.warnings.length){const warning=el('small',choice.warnings.join(' '));warning.className='link-warning';item.append(warning);}
  const actions=el('div');actions.className='link-actions';
  const confirm=button('Confirm',()=>append([{person:row.key,contact:contact.key,kind:'confirmed'}],
    'Draft saved: '+row.label+' → '+contact.name+'.',row.id));
  confirm.dataset.confirm=contact.id;confirm.disabled=!canSave||choice.blocked;
  confirm.setAttribute('aria-label','Confirm '+contact.name+' ('+contact.id+') for '+row.label);
  const reject=button('Not this person',()=>append([{person:row.key,contact:contact.key,kind:'rejected'}],
    row.confirmedMatch?'Separation draft saved. Export and rebuild to apply.':'Rejected '+contact.name+' for '+row.label+'.',row.id));
  reject.dataset.reject=contact.id;reject.disabled=!canSave;
  reject.setAttribute('aria-label',row.confirmedMatch?'Not this person: separate the names linked to '+contact.name:
    'Reject '+contact.name+' ('+contact.id+') for '+row.label);
  if(!row.confirmedMatch)actions.append(confirm);
  actions.append(reject);item.append(actions);return item;
}
function render(edits=readChoices()){
  const restoreFocus=activeSearch?.input===document.activeElement;
  const previousSearch=activeSearch;
  activeSearch=null;
  const working=workingRows(edits).filter(inScope);
  const rejected=[...baseline,...decisions.filter(d=>d.kind==='rejected')];
  const confirmed=new Map(decisions.filter(d=>d.kind==='confirmed'&&eligible(edits,d)).map(d=>[d.person,d.contact]));
  const last=stored.at(-1),latest=latestBatch(stored);
  const bulkReady=latest!==undefined&&canUndoBatch(latest,edits);
  const lastReady=last&&(last.batch===undefined?decisions.includes(last)&&eligible(edits,last):bulkReady);
  undo.disabled=!canUndo()||!lastReady;
  undoBulk.disabled=!canUndo()||!bulkReady;
  document.getElementById('link-undo-note').hidden=!canUndo()||latest===undefined||bulkReady;
  download.disabled=!canSave||!decisions.some(d=>eligible(edits,d));
  const batch=shownBatch(edits);
  document.getElementById('link-exact-count').textContent=batch.length+' exact '+(batch.length===1?'match':'matches')+' ready to confirm.';
  document.getElementById('link-exact-preview').hidden=!batch.length;
  document.getElementById('link-exact-list').replaceChildren(...batch.map(d=>
    el('li',rowByKey.get(d.person).label+' → '+data.contacts[contactByKey.get(d.contact)].name)));
  bulk.disabled=!canSave||!batch.length;
  rows.replaceChildren();
  if(!working.length)rows.append(el('p',edits?(groupMembers.size?'No members in this group can be linked from the saved data.':
    'No eligible unlinked chart people with dated activity in this snapshot.'):
    'Saved business choices could not be read. Link review is unavailable.'));
  for(const row of working){
    const card=el('section'),name=el('h2',row.label),current=confirmed.get(row.key);
    name.className='avatar-heading';name.prepend(profileBadge(row.initials,row.photo));
    if(row.nameMissing){const mark=el('small','No name yet');mark.className='muted no-name';name.append(' ',mark);}
    card.className='panel link-row';card.id=row.id;card.tabIndex=-1;
    card.append(name,el('p',row.day+' · '+row.activity+' · '+row.samples+' observed '+(row.samples===1?'day':'days')+' · '+row.sources.join(', ')));
    const connection=el('a','View in Connections');connection.href='connections.html#connection='+encodeURIComponent(row.id);card.append(connection);
    if(current){card.append(el('p','Confirmed draft: '+data.contacts[contactByKey.get(current)].name+'. Export and rebuild to apply.'));rows.append(card);continue;}
    const available=i=>(row.inferredTarget===undefined||row.inferredTarget===i)&&
      !business(edits,data.contacts[i])&&!rejected.some(d=>same(d,row,data.contacts[i]));
    if(row.confirmedMatch){
      if(available(row.inferredTarget)){
        for(const text of row.warnings)card.append(el('p',text));
        const list=el('ul');list.className='link-choices';list.append(option(row,row.inferredTarget));
        card.append(el('h3','Linked Sheet contact'),list);
      }else{
        const target=data.contacts[row.inferredTarget];
        if(decisions.some(d=>d.kind==='rejected'&&same(d,row,target)))
          card.append(el('p','Separation draft saved. Export and rebuild to apply.'));
        else card.append(el('p','This contact is no longer eligible for review.'));
      }
      rows.append(card);continue;
    }
    for(const text of row.warnings){const warning=el('p',text);warning.className='link-warning';card.append(warning);}
    const suggestions=row.choices.filter(choice=>available(choice.contact)).slice(0,3);
    const list=el('ol');list.className='link-choices';
    card.append(el('h3','Suggested Sheet contacts'),list);
    if(suggestions.length)list.append(...suggestions.map(choice=>option(row,choice.contact)));
    else card.append(el('p','No remaining suggestions. Search for a Sheet contact below.'));
    const more=el('details'),summary=el('summary','Search for a different Sheet contact'),label=el('label','Search by name, contact ID, email or phone');
    const input=el('input');input.type='search';input.autocomplete='off';label.append(input);
    const matches=el('ol'),matchStatus=el('p');matches.className='link-choices';matchStatus.setAttribute('role','status');
    input.oninput=()=>{
      const query=input.value.trim().toLocaleLowerCase(),found=query?data.contacts.flatMap((c,i)=>
        available(i)&&[c.name,c.id,...c.addresses].some(value=>value.toLocaleLowerCase().includes(query))?[i]:[]):[];
      matchStatus.textContent=!query?'':found.length?found.length+' matching contacts'+(found.length>10?'; refine search to see others.':'.'):'No matching contacts.';
      matches.replaceChildren(...found.slice(0,10).map(i=>option(row,i)));
    };
    more.append(summary,label,matchStatus,matches);card.append(more);rows.append(card);
    if(prefill&&row.id===activeId){
      activeSearch={input,more};
      more.open=previousSearch?.more.open??true;
      input.value=previousSearch?.input.value??row.label;
      input.oninput();
      if(restoreFocus)input.focus({preventScroll:true});
    }
  }
}
bulk.onclick=()=>{
  const edits=readChoices(),batch=shownBatch(edits);
  if(!batch.length)return;
  const group=(latestBatch(stored)??0)+1,added=batch.map(d=>({...d,batch:group}));
  try{linkPeopleFile(data,[...decisions,...added],new Date().toISOString(),memberRef);}
  catch(error){status.textContent='Could not confirm exact matches: '+error.message;return;}
  append(added,batch.length+' exact matches saved as drafts.',undoBulk.id);
};
function undoBatch(batch){
  if(!canUndoBatch(batch,readChoices())){render();return;}
  save(decisions.filter(d=>d.batch!==batch),stored.filter(d=>d?.batch!==batch),'Exact-match batch undone.',bulk.id);
}
undoBulk.onclick=()=>{const batch=latestBatch(stored);if(canUndo()&&batch!==undefined)undoBatch(batch);};
undo.onclick=()=>{
  if(!canUndo())return;
  const last=stored.at(-1);
  if(last?.batch!==undefined)undoBatch(last.batch);
  else if(last&&decisions.includes(last)&&eligible(readChoices(),last))
    save(decisions.slice(0,-1),stored.filter(d=>d!==last),'Last decision undone.',rowByKey.get(last.person).id);
  else render();
};
download.onclick=()=>{
  const edits=readChoices(),working=decisions.filter(d=>eligible(edits,d));
  if(!canSave||!working.length){render();return;}
  try{
    const file=linkPeopleFile(data,working,new Date().toISOString(),memberRef);
    const url=URL.createObjectURL(new Blob([JSON.stringify(file)],{type:'application/json'}));
    const a=el('a');a.href=url;a.download='${LINK_PEOPLE_EXPORT}';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    status.textContent='Export prepared. Use the downloaded file with --people-links on rebuild.';
  }catch(error){status.textContent='Could not export links: '+error.message;}
};
function refresh(){
  const edits=readChoices();
  load(edits);render(edits);
}
refresh();
if(activeId)window.addEventListener('load',()=>{
  const active=document.getElementById(activeId);
  if(active?.classList.contains('link-row')){
    active.scrollIntoView();
    (activeSearch?.input??active).focus({preventScroll:true});
  }
},{once:true});
window.addEventListener('storage',refresh);window.addEventListener('focus',refresh);
window.addEventListener('hashchange',()=>{readScope();render();});
document.addEventListener('heartbeat-chart-identities',refresh);
})();`;

export { LINK_PEOPLE_FILE, linkPeopleNotice, linkPeoplePanel };
