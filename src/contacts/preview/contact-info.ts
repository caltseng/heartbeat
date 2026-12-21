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

// Icon outlines as single paths so the page carries only path data.
const PATHS = {
  Email: 'M5.5 5h13A2.5 2.5 0 0 1 21 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5v-9A2.5 2.5 0 0 1 5.5 5zM3.5 7.5l8.5 6 8.5-6',
  Text: 'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z',
  Call: 'M6.6 3.5h2.6l1.4 4-1.9 1.3a11 11 0 0 0 6.5 6.5l1.3-1.9 4 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z',
  Copy: 'M11 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3',
  Address: 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11zM12 7.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 1 0 0-4.6z',
  Chevron: 'm9 6 6 6-6 6'
};

export const CONTACT_INFO_STYLE = `.ci{position:relative;display:grid;gap:2px;min-width:0}
.ci-row,.ci-postal>summary{display:flex;align-items:center;gap:var(--space-2);min-width:0;min-height:32px}
.ci svg{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.ci-row>svg,.ci-postal>summary>svg{color:var(--muted)}.ci-value{flex:1;min-width:0;color:var(--text-2)}.ci-actions{display:flex;align-items:center;gap:2px}
.ci .ui-icon-button{width:30px;min-height:30px;border-color:transparent;background:none;color:var(--accent)}
.ci .ui-icon-button:hover,.ci .ci-copied{background:var(--sunken)}
.ci-postal>summary{display:inline-flex;list-style:none;color:var(--text-2);font-weight:600}
.ci-postal>summary::-webkit-details-marker{display:none}.ci-postal[open] .ci-chev{transform:rotate(90deg)}
.ci-empty{margin:0;color:var(--muted)}.ci-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.ci-toast{font-size:var(--text-caption);font-weight:600;color:var(--accent)}
@media(max-width:899px){.ci .ui-icon-button{width:44px;min-height:44px}.ci-postal>summary{min-height:44px}}`;

// Shared by the Quick tag card and every side panel. Each saved value is readable text with icon-only actions and Copy;
// postal addresses stay behind a small Address toggle. Only static icon markup is parsed as HTML, never a saved value.
export const CONTACT_INFO_SCRIPT = `(()=>{
const P=${JSON.stringify(PATHS)},d=document;
const el=(t,c,x)=>{const n=d.createElement(t);if(c)n.className=c;if(x)n.textContent=x;return n};
const ic=(k,c='')=>{const t=el('template');t.innerHTML='<svg class="ui-icon '+c+'" viewBox="0 0 24 24" aria-hidden="true"><path d="'+P[k]+'"/></svg>';return t.content.firstChild};
const btn=(t,l,k,h)=>{const b=el(t,'ui-icon-button');b.ariaLabel=l;b.title=h;b.append(ic(k));return b};
const copy=async v=>{try{await navigator.clipboard.writeText(v);return true}catch{return false}};
function row(k,v,ls,name,st){
 const r=el('div','ci-row'),t=el('span','ci-value ui-ellipsis',v),a=el('span','ci-actions'),b=btn('button','Copy '+v,'Copy','Copy');
 r.dataset.contactKind=k;t.title=v;b.type='button';b.dataset.contactCopy=v;r.append(ic(k=='email'?'Email':k=='phone'?'Call':'Address'),t,a);
 for(const l of ls){const x=btn('a',l.label+' '+name+' ('+v+')',l.label,l.label);x.href=l.href;x.dataset.contactAction=l.label;a.append(x)}
 a.append(b);let tm,toast;
 const set=ok=>{toast?.remove();b.classList.toggle('ci-copied',ok);b.title=ok?'Copied':'Copy'};
 b.onclick=async()=>{const ok=await copy(v);clearTimeout(tm);set(ok);st.textContent=ok?'Copied':'Copy did not work. Select the text to copy it.';
  if(ok){toast=el('span','ci-toast','Copied');toast.ariaHidden='true';b.before(toast)}
  tm=setTimeout(()=>{set(false);if(ok)st.textContent=''},1600)};
 return r}
function render(info,name,o={}){
 const ms=info?.methods??[],ps=info?.postal??[],box=el('div','ci'),st=el('span','ci-status');
 if(o.label)box.ariaLabel=o.label;st.role='status';
 for(const m of ms)box.append(row(m.type,m.value,m.links,name,st));
 if(ps.length){const det=el('details','ci-postal'),s=el('summary','ui-disclosure');
  s.append(ic('Address'),ps.length>1?'Addresses ('+ps.length+')':'Address',ic('Chevron','ci-chev'));
  det.append(s,...ps.map(v=>row('postal',v,[],name,st)));box.append(det)}
 if(!ms.length&&!ps.length){if(o.empty===false)return null;box.append(el('p','ci-empty','No contact info saved'))}
 box.append(st);return box}
const lk=(y,t)=>t==null?[]:y=='email'?[{label:'Email',href:'mailto:'+encodeURIComponent(t).replace(/%40/g,'@')}]:
 [{label:'Text',href:'sms:'+t},{label:'Call',href:'tel:'+t}];
const me=(type,value,t)=>({type,value,links:lk(type,t)});
window.heartbeatContactInfo={render,unpack:p=>p?{methods:p[0].map(([k,v,t])=>me(k?'phone':'email',v,t===undefined?v:t)),postal:p[1]}:null};
})();`;