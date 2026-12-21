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

// The compact form travels in every workspace page: [methods as [0 email | 1 phone, value, link target when it differs
// (null when the value can't be used)], postal addresses]. The page builds the Email, Text and Call links from the target.
type PackedMethod = [0 | 1, string] | [0 | 1, string, string | null];
export type PackedContactInfo = [PackedMethod[], string[]];
export function packContactInfo(contact: PreviewContact): PackedContactInfo {
  return [savedMethods(contact.addresses).map((method): PackedMethod => {
    const type = method.type === 'email' ? 0 : 1, href = method.links[0]?.href;
    const target = href === undefined ? null : decodeURIComponent(href.slice(href.indexOf(':') + 1));
    return target === method.value ? [type, method.value] : [type, method.value, target];
  }), savedPostal(contact)];
}

const PATHS = {
  Email: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7.5 8.5 6 8.5-6"/>',
  Text: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z"/>',
  Call: '<path d="M6.6 3.5h2.6l1.4 4-1.9 1.3a11 11 0 0 0 6.5 6.5l1.3-1.9 4 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/>',
  Copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>',
  Copied: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  Address: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  Chevron: '<path d="m9 6 6 6-6 6"/>'
};

export const CONTACT_INFO_STYLE = `.contact-info{display:grid;gap:2px;min-width:0}
.contact-info-row,.contact-info-postal>summary{display:flex;align-items:center;gap:var(--space-2);min-width:0;min-height:32px}
.contact-info-row>svg,.contact-info-postal>summary>svg{color:var(--muted);flex:none}
.contact-info-value{flex:1;min-width:0;color:var(--text-2)}.contact-info-actions{display:flex;gap:2px}
.contact-info .ui-icon-button{width:30px;min-height:30px;border-color:transparent;background:none;color:var(--accent)}
.contact-info .ui-icon-button:hover{background:var(--sunken)}.contact-info .ui-icon{width:16px;height:16px}
.contact-info-postal>summary{display:inline-flex;list-style:none;color:var(--text-2);font-weight:600;border-radius:var(--radius-button)}
.contact-info-postal>summary::-webkit-details-marker{display:none}.contact-info-postal[open] .contact-info-chevron{transform:rotate(90deg)}
.contact-info-empty{margin:0;color:var(--muted)}.contact-info .contact-info-copied{background:var(--accent-soft)}
.contact-info-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.contact-info-toast{font-size:var(--text-caption);font-weight:600;color:var(--accent)}
@media(max-width:899px){.contact-info .ui-icon-button,.contact-info-postal>summary{width:44px;min-height:44px}.contact-info-postal>summary{width:auto}}`;

// Shared by the Quick tag card and every side panel. Each saved value is readable text with icon-only actions and Copy;
// postal addresses stay behind a small Address toggle. Only static icon markup is parsed as HTML, never a saved value.
export const CONTACT_INFO_SCRIPT = `(()=>{
const P=${JSON.stringify(PATHS)},d=document;
function el(t,c,x){const n=d.createElement(t);if(c)n.className=c;if(x)n.textContent=x;return n;}
function icon(k,c){const t=el('template');t.innerHTML='<svg class="ui-icon '+(c||'')+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+P[k]+'</svg>';return t.content.firstChild;}
async function copy(v){
 try{await navigator.clipboard.writeText(v);return true;}catch{}
 const a=el('textarea');a.value=v;a.style.cssText='position:fixed;opacity:0';d.body.append(a);a.select();
 let ok=false;try{ok=d.execCommand('copy');}catch{}a.remove();return ok;}
function button(tag,label,title,k){const b=el(tag,'ui-icon-button');if(tag==='button')b.type='button';
 b.setAttribute('aria-label',label);b.title=title;b.append(icon(k));return b;}
function row(kind,v,links,name,status){
 const r=el('div','contact-info-row'),text=el('span','contact-info-value ui-ellipsis',v),acts=el('span','contact-info-actions');
 r.dataset.contactKind=kind;text.title=v;r.append(icon(kind==='email'?'Email':kind==='phone'?'Call':'Address'),text,acts);
 for(const l of links){const a=button('a',l.label+' '+name+' ('+v+')',l.label,l.label);a.href=l.href;a.dataset.contactAction=l.label;acts.append(a);}
 const b=button('button','Copy '+v,'Copy','Copy');b.dataset.contactCopy=v;acts.append(b);
 let timer,toast;
 const show=ok=>{toast?.remove();b.classList.toggle('contact-info-copied',ok);b.title=ok?'Copied':'Copy';b.replaceChildren(icon(ok?'Copied':'Copy'));};
 b.onclick=async()=>{const ok=await copy(v);clearTimeout(timer);show(ok);
  status.textContent=ok?'Copied':'Copy did not work. Select the text to copy it.';
  if(ok){toast=el('span','contact-info-toast','Copied');toast.ariaHidden='true';b.before(toast);}
  timer=setTimeout(()=>{show(false);if(ok)status.textContent='';},1600);};
 return r;}
function render(info,name,o={}){
 const ms=info?.methods??[],ps=info?.postal??[],box=el('div','contact-info'),status=el('span','contact-info-status');
 if(o.id)box.id=o.id;if(o.label)box.setAttribute('aria-label',o.label);status.setAttribute('role','status');
 for(const m of ms)box.append(row(m.type,m.value,m.links,name,status));
 if(ps.length){const det=el('details','contact-info-postal'),s=el('summary');
  s.append(icon('Address'),ps.length>1?'Addresses ('+ps.length+')':'Address',icon('Chevron','contact-info-chevron'));
  det.append(s,...ps.map(v=>row('postal',v,[],name,status)));box.append(det);}
 if(!ms.length&&!ps.length){if(o.empty===false)return null;box.append(el('p','contact-info-empty',o.empty??'No contact info saved'));}
 box.append(status);return box;}
const links=(type,t)=>t==null?[]:type==='email'?[{label:'Email',href:'mailto:'+encodeURIComponent(t).replace(/%40/g,'@')}]:
 [{label:'Text',href:'sms:'+t},{label:'Call',href:'tel:'+t}];
const method=(type,value,t)=>({type,value,links:links(type,t)});
const unpack=p=>p?{methods:p[0].map(([k,v,t])=>method(k?'phone':'email',v,t===undefined?v:t)),postal:p[1]}:null;
// Lists read back from the Sheet helper; phone targets keep digits and a leading +.
const phone=v=>{const t=(v.trim()[0]==='+'?'+':'')+v.replace(/\\D/g,'');return t.replace('+','').length<3?null:t;};
const fromLists=(l,postal)=>({postal:postal??[],methods:[...l.emails.map(v=>method('email',v,v.trim())),...l.phones.map(v=>method('phone',v,phone(v)))]});
window.heartbeatContactInfo={render,unpack,fromLists,copy};
})();`;