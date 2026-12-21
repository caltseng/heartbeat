import type { PreviewContact } from '../model/contact-data.ts';
import { contactMethods } from './reach-out.ts';

// Saved emails and phones with the Email, Text and Call actions each one supports; unusable values stay visible without actions.
export function savedMethods(addresses: PreviewContact['addresses']) {
  const seen = new Set<string>();
  return addresses.flatMap(address => {
    const type = address.type === 'email' ? 'email' : 'phone', key = type + '\n' + address.value;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ type, value: address.value, links: contactMethods([address]).map(({ label, href }) => ({ label, href })) }];
  });
}

// Postal addresses exactly as the Sheet saved them. Entries whose shape is unknown are left out rather than guessed at.
export function savedPostal(contact: PreviewContact): string[] {
  const field = contact.sheet?.fields['Postal addresses'];
  if (!Array.isArray(field)) return [];
  const seen = new Set<string>();
  return field.flatMap(entry => {
    const text = typeof entry === 'string' ? entry : entry !== null && typeof entry === 'object' && !Array.isArray(entry) ?
      ['formattedValue', 'formatted', 'formattedAddress', 'value'].map(key => (entry as Record<string, unknown>)[key])
        .find(value => typeof value === 'string') : undefined;
    const value = typeof text === 'string' ? text.replace(/\s*\n\s*/g, ', ').trim() : '';
    if (!value || value.length > 500 || seen.has(value)) return [];
    seen.add(value);
    return [value];
  });
}

// The compact form travels in every workspace page: [methods as [type, value, [[label, href]...]], postal addresses].
export type PackedContactInfo = [[string, string, [string, string][]][], string[]];
export function packContactInfo(contact: PreviewContact): PackedContactInfo {
  return [savedMethods(contact.addresses).map(method => [method.type, method.value,
    method.links.map(link => [link.label, link.href] as [string, string])]), savedPostal(contact)];
}

const PATHS = {
  Email: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7.5 8.5 6 8.5-6"/>',
  Text: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z"/>',
  Call: '<path d="M6.6 3.5h2.6l1.4 4-1.9 1.3a11 11 0 0 0 6.5 6.5l1.3-1.9 4 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/>',
  Phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.8 18.3h2.4"/>',
  Copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/>',
  Copied: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  Address: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  Chevron: '<path d="m9 6 6 6-6 6"/>'
};
const ICONS = Object.fromEntries(Object.entries(PATHS).map(([name, paths]) => [name,
  `<svg class="ui-icon contact-info-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`]));

export const CONTACT_INFO_STYLE = `.contact-info{display:grid;gap:2px;min-width:0}
.contact-info-row{display:flex;align-items:center;gap:var(--space-2);min-width:0;min-height:32px}
.contact-info-row>.contact-info-icon{color:var(--muted)}
.contact-info-value{flex:1 1 auto;min-width:0;color:var(--text-2)}
.contact-info-actions{display:flex;align-items:center;gap:2px;flex:none}
.contact-info .ui-icon-button{width:30px;min-height:30px;border-color:transparent;background:none;color:var(--accent)}
.contact-info .ui-icon-button:hover{background:var(--sunken)}.contact-info .ui-icon-button .ui-icon{width:16px;height:16px}
.contact-info-postal{margin:0}.contact-info-postal>summary{display:inline-flex;align-items:center;gap:var(--space-1);min-height:32px;
list-style:none;color:var(--text-2);font-weight:600;border-radius:var(--radius-button);padding-inline-end:var(--space-1)}
.contact-info-postal>summary::-webkit-details-marker{display:none}.contact-info-postal>summary:hover{background:var(--sunken)}
.contact-info-postal>summary .contact-info-icon{color:var(--muted)}
.contact-info-postal[open]>summary>.contact-info-chevron{transform:rotate(90deg)}
.contact-info-empty{margin:0;color:var(--muted)}
.contact-info-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.contact-info .ui-icon-button.contact-info-copied{color:var(--accent);background:var(--accent-soft)}
.contact-info-toast{font-size:var(--text-caption);font-weight:600;color:var(--accent)}
@media(max-width:899px){.contact-info .ui-icon-button{width:44px;min-height:44px}.contact-info-postal>summary{min-height:44px}}`;

// Shared by the Quick tag card and every side panel. It builds each value as readable text with icon-only actions and a Copy
// button; postal addresses stay behind a small Address toggle. It only adds static icon markup, never saved values, as HTML.
export const CONTACT_INFO_SCRIPT = `(()=>{
const icons=${JSON.stringify(ICONS)};
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text)node.textContent=text;return node;}
function icon(name,cls){const t=document.createElement('template');t.innerHTML=icons[name];const svg=t.content.firstElementChild;
 if(cls)svg.classList.add(cls);return svg;}
async function copyText(value){
 try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);return true;}}catch{}
 const area=el('textarea');area.value=value;area.setAttribute('readonly','');area.style.cssText='position:fixed;opacity:0;top:0;left:0';
 document.body.append(area);area.select();let copied=false;try{copied=document.execCommand('copy');}catch{}area.remove();return copied;
}
function action(kind,label,title){const node=el(kind==='button'?'button':'a','ui-icon-button');if(kind==='button')node.type='button';
 node.setAttribute('aria-label',label);node.title=title;return node;}
function copyButton(value,name,status){
 const button=action('button','Copy '+value,'Copy');button.dataset.contactCopy=value;button.append(icon('Copy'));
 let timer=0,toast=null;
 button.onclick=async()=>{
  const copied=await copyText(value);
  clearTimeout(timer);toast?.remove();toast=null;
  status.textContent=copied?'Copied':'Copy did not work. Select the text to copy it.';
  button.replaceChildren(icon(copied?'Copied':'Copy'));button.classList.toggle('contact-info-copied',copied);
  button.title=copied?'Copied':'Copy';
  if(copied){toast=el('span','contact-info-toast','Copied');toast.setAttribute('aria-hidden','true');button.before(toast);}
  timer=setTimeout(()=>{button.replaceChildren(icon('Copy'));button.classList.remove('contact-info-copied');button.title='Copy';
   toast?.remove();toast=null;if(status.textContent==='Copied')status.textContent='';},1600);
 };
 return button;
}
function valueRow(kind,value,links,name,status){
 const row=el('div','contact-info-row'),text=el('span','contact-info-value ui-ellipsis',value),actions=el('span','contact-info-actions');
 row.dataset.contactKind=kind;text.title=value;
 row.append(icon(kind==='email'?'Email':kind==='phone'?'Phone':'Address'),text,actions);
 for(const link of links){const a=action('a',link.label+' '+name+' ('+value+')',link.label);a.href=link.href;
  a.dataset.contactAction=link.label;a.append(icon(link.label));actions.append(a);}
 actions.append(copyButton(value,name,status));
 return row;
}
function render(info,name,options={}){
 const methods=(info?.methods??[]).filter(method=>method.value),postal=(info?.postal??[]).filter(Boolean);
 const box=el('div','contact-info'+(options.compact?' contact-info-compact':''));
 if(options.id)box.id=options.id;
 if(options.label)box.setAttribute('aria-label',options.label);
 const status=el('span','contact-info-status');status.setAttribute('role','status');
 for(const method of methods)box.append(valueRow(method.type,method.value,method.links??[],name,status));
 if(postal.length){
  const details=el('details','contact-info-postal'),summary=el('summary');
  summary.append(icon('Address'),postal.length===1?'Address':'Addresses ('+postal.length+')',icon('Chevron','contact-info-chevron'));
  details.append(summary,...postal.map(value=>valueRow('postal',value,[],name,status)));box.append(details);
 }
 if(!methods.length&&!postal.length){if(options.empty===false)return null;box.append(el('p','contact-info-empty',options.empty??'No contact info saved'));}
 box.append(status);
 return box;
}
const unpack=packed=>packed?{methods:packed[0].map(([type,value,links])=>({type,value,links:links.map(([label,href])=>({label,href}))})),
 postal:packed[1]}:null;
// Saved lists read back from the Sheet helper, with the same actions the page build gives each value.
const phoneHref=value=>(value.trim().startsWith('+')?'+':'')+value.replace(/\\D/g,'');
const fromLists=(lists,postal)=>({postal:postal??[],methods:[
 ...lists.emails.map(value=>({type:'email',value,links:[{label:'Email',href:'mailto:'+encodeURIComponent(value.trim()).replace(/%40/g,'@')}]})),
 ...lists.phones.map(value=>({type:'phone',value,links:phoneHref(value).replace('+','').length>=3?
  [{label:'Text',href:'sms:'+phoneHref(value)},{label:'Call',href:'tel:'+phoneHref(value)}]:[]}))]});
window.heartbeatContactInfo={render,unpack,fromLists,copy:copyText};
})();`;
