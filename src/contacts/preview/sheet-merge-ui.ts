import { icon } from './workspace-ui.ts';
import { LEGACY_CHART } from '../model/decision-keys.ts';

const DIALOG = `<dialog class="app-dialog" id="app-sheet-merge" aria-labelledby="app-sheet-merge-title">
<form><div class="app-dialog-heading"><h2 id="app-sheet-merge-title">Merge rows</h2>
<button type="button" class="ui-icon-button" data-close aria-label="Close merge review" title="Close">${icon('x')}</button></div>
<p class="muted" role="status"></p><div class="app-merge-review" hidden>
<p data-rows></p><p>The other row stays in your Sheet and no longer appears as a separate contact.</p>
<label class="app-merge-confirm"><input type="checkbox" name="samePerson" required> These rows are for the same contact.</label>
<fieldset hidden><legend>Which Christian status should this contact keep?</legend><div data-choices></div></fieldset>
<div class="app-household-actions"><button type="submit" class="ui-button ui-primary">Merge rows</button>
<button type="button" class="ui-button" data-close>Cancel</button></div></div></form></dialog>`;

export const SHEET_MERGE_STYLE = `
.app-merge-list{display:grid;gap:var(--space-2)}
.app-merge-row{display:flex;gap:var(--space-2);align-items:center;flex-wrap:wrap;padding:var(--space-2) 0;border-bottom:1px solid var(--line-soft)}
.app-merge-row:last-child{border-bottom:0}.app-merge-row>.ui-row-copy{flex:1 1 12rem;overflow-wrap:anywhere}
.app-merge-actions{display:flex;flex-wrap:wrap;gap:var(--space-2)}
.app-merge-panel h2,.app-merge-panel h3{margin:0 0 var(--space-2)}
.app-selection>.app-merge-panel{border-top:1px solid var(--line-soft);padding-top:var(--space-3)}
.app-selection .app-merge-row>.ui-row-copy{flex-basis:100%}
.app-merge-notice{border-inline-start:3px solid var(--accent);padding-inline-start:var(--space-3)}
.app-merge-review fieldset{border:1px solid var(--line);border-radius:var(--radius-input);margin:0 0 var(--space-3)}
.app-merge-confirm,.app-merge-review fieldset label{display:flex;align-items:center;gap:var(--space-2);min-height:44px}
.app-merge-review label>input{flex:none;width:20px;height:20px;min-height:0;margin:0;accent-color:var(--accent)}
body[data-sheet-merge-stale] main>:not(.app-main-head,.app-merge-panel,.app-merge-notice),
body[data-sheet-merge-stale] :is([data-find],.app-side,#app-search,#app-mobile-details){display:none}`;

// This script is injected only on pages served by the authenticated helper.
export const SHEET_MERGE_SCRIPT = `
function setupSheetMerges(){
 const page=document.body.dataset.workspacePage,main=$('main'),candidates=data.duplicatePairs||[];
 const businessById=new Map(people.map(person=>[person.id,person.business]));
 const notice=el('div','','app-merge-notice');notice.setAttribute('role','status');notice.hidden=true;
 notice.tabIndex=-1;
 main.querySelector('.app-main-head').after(notice);
 const makePanel=(title,side)=>{
  const section=el('section','',side?'app-merge-panel':'panel app-merge-panel'),list=el('div','','app-merge-list');
  const heading=el(side?'h3':'h2',title),feedback=el('p','','app-household-status');
  heading.tabIndex=-1;feedback.setAttribute('role','status');section.hidden=true;section.append(heading,list,feedback);
  return {section,heading,list,feedback};
 };
 const review=page==='link-people'?makePanel('Possible duplicate rows',false):null;
 if(review)notice.after(review.section);
 const side=makePanel('Possible duplicate rows',true);
 detail.querySelector('.app-platforms').before(side.section);
 document.body.insertAdjacentHTML('beforeend',${JSON.stringify(DIALOG)});
 const dialog=$('#app-sheet-merge'),form=dialog.querySelector('form'),status=dialog.querySelector('[role=status]');
 const reviewBody=dialog.querySelector('.app-merge-review'),field=dialog.querySelector('fieldset'),choices=dialog.querySelector('[data-choices]');
 const submit=dialog.querySelector('[type=submit]'),storageKey=pair=>'heartbeat.sheetMerge.separate.'+pair.key;
 const button=(label,action,primary=false)=>{
  const node=el('button',label,'ui-button'+(primary?' ui-primary':''));node.type='button';node.onclick=action;return node;
 };
 const reasons={confirmed:'Confirmed match',email:'Same email address',phone:'Same phone number',
  name:'Same name',nickname:'Possible nickname'};
 let live=null,request=null,reviewed=null,busy=false,returnFocus=null,showSeparate=false,selected=ws.selection();
 const render=()=>{
  const usable=live&&helperReady;
  const unavailable=new Set(live?.mergedIds||[]);
  let available=[],unreadable=false;
  const pref=window.heartbeatChartPreferences;
  if(usable&&pref)try{
   const edits=pref.read(),kinds=new Map();
   const kind=id=>{
    if(!kinds.has(id))kinds.set(id,pref.businessState(edits,businessById.get(id),null).active);
    return kinds.get(id);
   };
   available=candidates.filter(({ids:[a,b]})=>!unavailable.has(a)&&!unavailable.has(b)&&kind(a)===kind(b));
  }catch(error){unreadable=true;}
  const stale=!!(live?.aliasRevision&&data.sheet.aliasRevision!==live.aliasRevision);
  const dismissMobile=stale&&!document.body.hasAttribute('data-sheet-merge-stale')&&$('#app-mobile-details')?.open;
  document.body.toggleAttribute('data-sheet-merge-stale',stale);
  for(const container of main.children)
   if(!container.matches('.app-main-head,.app-merge-panel,.app-merge-notice'))container.inert=stale;
  if(stale){
   notice.replaceChildren(el('p','The Sheet has changed. Refresh your Heartbeat dashboard to see the current contacts.'),
     ...(review?[]:[Object.assign(el('a','Review duplicate rows'),{href:'link-people.html'})]));
  }else notice.textContent=unreadable?'Saved business choices could not be read.':'';
  notice.hidden=!stale&&!unreadable;
  const kept=pair=>localStorage.getItem(storageKey(pair))==='yes';
  function decide(panel,pair,separate){
   try{
    if(separate)localStorage.setItem(storageKey(pair),'yes');
    else localStorage.removeItem(storageKey(pair));
   }catch(error){panel.feedback.textContent=error.message||'Heartbeat could not save this choice.';return;}
   panel.feedback.textContent='';render();
   const next=panel.section.hidden ? detail.querySelector('#selected-contact') : panel.heading;
   next?.focus();
  }
  function fill(panel,pairs,showKept){
   const items=pairs.filter(pair=>showKept||!kept(pair));
   panel.list.replaceChildren(...items.map(pair=>{
    const row=el('div','','app-merge-row'),copy=el('span','','ui-row-copy'),actions=el('div','','app-merge-actions');
    copy.append(el('strong',pair.names.map(name=>name||'Unnamed contact').join(' / ')),el('small',reasons[pair.reason]));
    row.append(copy,actions);
    if(kept(pair))actions.append(button('Review again',()=>decide(panel,pair,false)));
    else {
     const merge=button(pair.reason==='nickname'?'Review match':'Merge rows',()=>void open(pair,merge),true);
     actions.append(merge,button('Keep separate',()=>decide(panel,pair,true)));
    }
    return row;
   }));
   if(panel===review&&pairs.some(kept))panel.list.append(button(showKept?'Hide kept separate':'Show kept separate',()=>{
    showSeparate=!showSeparate;render();
   }));
   panel.section.hidden=!panel.list.childElementCount;
  }
  if(review)fill(review,available,showSeparate);
  fill(side,stale||!selected||selected.members?[]:available.filter(pair=>pair.ids.includes(selected.id)),false);
  if(dismissMobile){
   window.heartbeatCloseWorkspacePerson?.();
   if(!dialog.open)notice.focus();
  }
 };
 async function open(pair,from){
  request={spreadsheetId:data.sheet.id,selectedTab:data.sheet.tab,ids:pair.ids};const opening=request;
  returnFocus=from;reviewed=null;form.reset();reviewBody.hidden=true;submit.disabled=true;field.hidden=true;
  status.textContent='Checking both rows in your Sheet…';dialog.showModal();
  try{
   const plan=await helperCall('/v1/sheet-merges/review',request);
   if(!dialog.open||request!==opening)return;
   if(plan.state!=='ready')throw Error(plan.message);
   reviewed=plan.reviewed;
   const [keep,alias]=plan.names.map((name,i)=>name+' (row '+plan.rows[i]+')');
   dialog.querySelector('[data-rows]').textContent='Keep '+keep+' and combine the details from '+alias+'.';
   choices.replaceChildren(...(plan.statuses||[]).map((value,i)=>{
    const label=el('label'),input=el('input');input.type='radio';input.name='christian';input.value=String(value);input.required=true;
    label.append(input,document.createTextNode('Row '+plan.rows[i]+': '+(value?'Christian':'Not Christian')));
    return label;
   }));
   field.hidden=!plan.statuses;reviewBody.hidden=false;submit.disabled=!plan.writable;
   status.textContent=plan.writable?'':'The Sheet helper is not saving changes.';
  }catch(error){if(dialog.open&&request===opening)status.textContent=error.message;}
 }
 form.onsubmit=async event=>{
  event.preventDefault();if(!reviewed||busy)return;
  busy=true;submit.disabled=true;status.textContent='Merging rows…';
  const selectedStatus=form.querySelector('input[name=christian]:checked');
  try{
   const result=await helperCall('/v1/sheet-merges/commit',{...request,reviewed,samePerson:form.elements.samePerson.checked,
    ...(selectedStatus?{christianStatus:selectedStatus.value==='true'}:{})});
   status.textContent=result.message+(result.state==='saved'?' You can undo this in Recent saves.':'');
   if(result.aliasRevision)showSheetMerges(result);
   if(result.state==='saved')reviewBody.hidden=true;
  }catch(error){status.textContent=error.message+' Check your Sheet before trying again.';}
  finally{busy=false;void sheetStatus();}
 };
 for(const close of dialog.querySelectorAll('[data-close]'))close.onclick=()=>{if(!busy)dialog.close();};
 dialog.oncancel=event=>{if(busy)event.preventDefault();};
 dialog.onclose=()=>{
  request=null;
  if(!notice.hidden&&document.body.hasAttribute('data-sheet-merge-stale'))notice.focus();
  else if(returnFocus?.isConnected)returnFocus.focus();
  else if(!notice.hidden)notice.focus();
  else if(review&&!review.section.hidden)review.heading.focus();
  else if(!side.section.hidden)side.heading.focus();
  returnFocus=null;
 };
 document.addEventListener('heartbeat-selection',event=>{selected=event.detail;render();});
 document.addEventListener('heartbeat-chart-identities',render);
 window.addEventListener('storage',event=>{
  if(event.key===${JSON.stringify(LEGACY_CHART)}||event.key?.startsWith('heartbeat.sheetMerge.separate.'))render();
 });
 return state=>{if(state?.aliasRevision)live=state;render();};
}
const showSheetMerges=setupSheetMerges();`;
