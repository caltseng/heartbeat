import { correspondenceHistory, PLATFORMS, RINGS } from '../model/connection-graph.ts';
import type { ConnectionModel, GraphChat, GraphNode, Platform } from '../model/connection-types.ts';
import { escape } from '../core/lib.ts';
import { graphiti, interactiveSvg, unwrap } from '../core/graphiti.ts';

// SVG rendering, styles and the fixed browser program for the dashboard's connections panel.
const BADGES = `<g id="badge-messenger"><circle r="8" fill="#0a7cff" stroke="#fffdf9" stroke-width="2"/><path d="M-4.6 2.3L-1.2-1.9L1 .4L4.6-2.3L1.2 1.9L-1-.4Z" fill="#fff"/></g>
<g id="badge-instagram"><circle r="8" fill="#d62976" stroke="#fffdf9" stroke-width="2"/><rect x="-3.8" y="-3.8" width="7.6" height="7.6" rx="2.2" fill="none" stroke="#fff" stroke-width="1.3"/><circle r="1.7" fill="none" stroke="#fff" stroke-width="1.3"/></g>
<g id="badge-messages"><circle r="8" fill="#1e8e3e" stroke="#fffdf9" stroke-width="2"/><path d="M-4-3.4h8a1 1 0 0 1 1 1v4.1a1 1 0 0 1-1 1h-4.2l-2.6 2.1v-2.1h-1.2a1 1 0 0 1-1-1v-4.1a1 1 0 0 1 1-1z" fill="#fff"/></g>
<g id="badge-gmail"><circle r="8" fill="#c5221f" stroke="#fffdf9" stroke-width="2"/><rect x="-4.4" y="-3.2" width="8.8" height="6.4" rx="1" fill="#fff"/><path d="M-4.2-2.8L0 .6L4.2-2.8" fill="none" stroke="#c5221f" stroke-width="1.2"/></g>`;

function groupOnly(node: GraphNode, chats: Map<string, GraphChat>): boolean {
  return !node.groupChat && node.chats.length > 0 && node.chats.every(id => chats.get(id)?.kind === 'group');
}

const NODE_RADIUS = 28;

// Graphiti places the recency bands, nodes and spokes. Each band caption sits in the band's widest empty arc so
// it never lands on a node.
function connectionLayout(nodes: GraphNode[]) {
  const { layoutNetwork } = graphiti();
  const used = RINGS.filter(ring => nodes.some(node => node.ring === ring.id));
  const layout = unwrap(layoutNetwork({
    observation: { id: 'connections' },
    bands: used.map(({ id, label }) => ({ id, label })),
    nodes: [{ id: 'you', kind: 'person', role: 'center' as const, label: 'You' },
      ...nodes.map(node => ({ id: node.id, kind: node.groupChat ? 'group' : 'person', role: 'peer' as const,
        bandId: node.ring, label: node.label || node.id }))],
    edges: nodes.map(node => ({ id: `spoke/${node.id}`, kind: node.groupChat ? 'group' : node.kind, role: 'direct' as const,
      source: 'you', target: node.id, label: node.groupChat ? 'Group chat' : 'Chat' }))
  }, { nodeRadius: NODE_RADIUS, gap: 40 }));
  const positions = new Map(layout.nodes.filter(({ node }) => node.id !== 'you')
    .map(({ node, x, y }) => [node.id, { x: +x.toFixed(1), y: +y.toFixed(1) }]));
  const captions = layout.bands.map(band => {
    const angles = band.members.map(({ x, y }) => Math.atan2(x, -y)).sort((a, b) => a - b);
    let angle = Math.PI;
    if (angles.length > 1) {
      let widest = -1;
      angles.forEach((a, i) => {
        const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI;
        if (next - a > widest) { widest = next - a; angle = (a + next) / 2; }
      });
    } else if (angles.length) angle = angles[0] + Math.PI;
    return { label: band.label, x: +(band.radius * Math.sin(angle)).toFixed(1), y: +(-band.radius * Math.cos(angle) + 4).toFixed(1) };
  });
  return { layout, positions, captions };
}

function connectionSVG(model: ConnectionModel): string {
  const chats = new Map(model.chats.map(chat => [chat.id, chat]));
  // Photos are embedded so the offline dashboard never depends on resolving long local file paths.
  const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', webp: 'image/webp' };
  const photoURI = new Map(model.linkedPhotos.map(photo => [photo.file,
    `data:${MIME[photo.file.slice(-4)]};base64,${photo.bytes.toString('base64')}`]));
  const groups = model.groups.filter(node => chats.get(node.groupChat).membersKnown === false ||
    chats.get(node.groupChat).members.length > 0);
  const displayed = [...model.nodes.filter(node => !groupOnly(node, chats)), ...groups];
  const { layout, positions, captions } = connectionLayout(displayed);
  const byId = new Map(displayed.map(node => [node.id, node]));
  const items: string[] = [];
  [...model.nodes, ...model.groups].forEach(node => {
      const { x, y } = positions.get(node.id) ?? { x: 0, y: 0 };
      const short = node.groupChat ? (Array.from(node.label).length > 28 ? Array.from(node.label).slice(0, 27).join('') + '…' : node.label) :
        Array.from(node.label.split(/\s+/)[0] ?? '').slice(0, 12).join('');
      items.push(`<g class="node kind-${node.kind}${node.groupChat ? ' group-chat bubble' : ''}${positions.has(node.id) ? '' : ' filtered'}" data-node="${node.id}"${node.groupChat ? ` data-bubble="${escape(node.groupChat)}"` : ''} transform="translate(${x} ${y})" tabindex="0" role="button" aria-pressed="false"
aria-label="${escape(`${node.label}: ${node.ringLabel}; ${node.platformLabels.join(', ')}`)}"><title>${escape(node.label)}</title>
${node.groupChat ? '<circle class="bubble-hit" r="38"/>' : ''}
<circle class="halo" r="28"/>${node.photo && photoURI.has(node.photo) ? `<circle class="disc" r="22"/><text class="initials" y="5" text-anchor="middle">${escape(node.initials)}</text><image href="${photoURI.get(node.photo)}" data-photo="${escape(node.photo)}" x="-22" y="-22" width="44" height="44" clip-path="url(#avatar-clip)" preserveAspectRatio="xMidYMid slice"/>`
        : `<circle class="disc" r="22"/><text class="initials" y="5" text-anchor="middle">${escape(node.initials)}</text>`}
<circle class="rim" r="22"/>${node.platforms.map((platform, i) => `<use href="#badge-${platform}" x="${16 - i * 15}" y="16"/>`).join('')}
<text class="node-label" y="40" text-anchor="middle">${escape(short)}</text>${node.groupChat ? '<text class="bubble-count" y="53" text-anchor="middle"></text><g class="bubble-members"></g>' : ''}</g>`);
  });
  // Spokes are Graphiti edge marks; Heartbeat tags them by evidence type. Only one-to-one, text and group-bubble
  // spokes are lines; other slots stay undrawn unless a browser combine changes that person's evidence.
  const { renderNetworkSvg, staticMarkKey } = graphiti();
  let svg = renderNetworkSvg(layout, 'Your connections in concentric rings')
    .replace(/<title>[^<]*<\/title><desc>[^<]*<\/desc>/, `<title id="connections-title">Your connections in concentric rings</title>
<desc id="connections-desc">You are at the center. Rings show how recently a shared chat was active relative to its source snapshot${model.asOf ? ` (${escape(model.asOf)})` : ''}, closest first. Solid lines mark one-to-one conversations; dashed lines mark unlinked text conversations. Optional dotted lines connect you to group-chat bubbles, not direct interactions with members. Group-only contacts appear inside group-chat nodes without individual spokes; hover or select a group to inspect its members.</desc>
<defs><clipPath id="avatar-clip"><circle r="22"/></clipPath>${BADGES}</defs>`)
    .replace('<g fill="none" stroke="#78909c">', '<g class="recency-rings" fill="none" stroke="#78909c">')
    .replace(`<g data-graphiti-mark="${escape(staticMarkKey('node', 'you'))}">`, `<g data-graphiti-mark="${escape(staticMarkKey('node', 'you'))}" class="self">`);
  for (const node of displayed) {
    const markup = `<g data-graphiti-mark="${escape(staticMarkKey('edge', `spoke/${node.id}`))}">`;
    const drawn = node.groupChat || node.kind === 'direct' || node.kind === 'text';
    const tagged = `<g data-graphiti-mark="${escape(staticMarkKey('edge', `spoke/${node.id}`))}" class="spoke ${node.groupChat ? 'group line-hidden' : node.kind}"${drawn ? ` data-spoke="${node.id}"` : ''} data-spoke-slot="${node.id}">`;
    if (!svg.includes(markup) || !byId.has(node.id)) throw new Error('Unexpected Graphiti spoke markup.');
    svg = svg.replace(markup, tagged);
  }
  const labels = captions.map(c => `<text class="ring-label" x="${c.x}" y="${c.y}" text-anchor="middle">${escape(c.label)}</text>`).join('');
  return interactiveSvg(svg, 'role="group" aria-labelledby="connections-title connections-desc"',
    `<g class="ring-labels">${labels}</g><text class="self-label" y="6" text-anchor="middle">You</text>${items.join('')}`)
    .replace(/^<svg /, '<svg id="connections-svg" ');
}

const CONNECTIONS_SCRIPT = `(()=>{
const svg=document.getElementById('connections-svg');if(!svg)return;
const model=JSON.parse(document.getElementById('connections-data').textContent);
const byId=new Map([...model.nodes,...model.groups].map(n=>[n.id,n])),chats=new Map(model.chats.map(c=>[c.id,c]));
const groupOnly=${groupOnly.toString()};
const correspondenceHistory=${correspondenceHistory.toString()};
const nodes=[...svg.querySelectorAll('[data-node]')],els=new Map(nodes.map(el=>[el.dataset.node,el])),NS='http://www.w3.org/2000/svg';
const detail=document.getElementById('connection-detail'),empty=document.getElementById('connection-empty');
let selected=null,hovered=null,moved=false;
// Dismissed chart notes persist in this browser; the notes stay in the page and "Show chart notes" restores them.
const NOTES_KEY='heartbeat.dismissedNotes.v1',explainers=[...document.querySelectorAll('[data-explainer]')],restoreNotes=document.getElementById('explainers-restore');
let dismissed=[];try{const v=JSON.parse(localStorage.getItem(NOTES_KEY)||'[]');if(Array.isArray(v))dismissed=v.filter(x=>typeof x==='string');}catch(e){}
function showNotes(){for(const el of explainers)el.hidden=dismissed.includes(el.dataset.explainer);restoreNotes.hidden=!explainers.some(el=>el.hidden);}
function saveNotes(){try{localStorage.setItem(NOTES_KEY,JSON.stringify(dismissed));}catch(e){}}
for(const button of document.querySelectorAll('[data-dismiss]'))button.addEventListener('click',()=>{
dismissed=[...new Set([...dismissed,button.dataset.dismiss])];saveNotes();showNotes();restoreNotes.focus();});
restoreNotes.addEventListener('click',()=>{const first=explainers.find(el=>el.hidden);dismissed=[];saveNotes();showNotes();
if(first)first.querySelector('[data-dismiss]').focus();});
showNotes();
// Hide/combine choices persist in this browser as one-way name tags, never names.
const KEY='heartbeat.chartEdits.v1';
const canon=s=>String(s).normalize('NFKC').trim().replace(/\\s+/g,' ').toLocaleLowerCase('en-US');
function tag(s,exact=false){let a=0xdeadbeef,b=0x41c6ce57;for(const ch of exact?String(s):canon(s)){const c=ch.codePointAt(0);a=Math.imul(a^c,2654435761);b=Math.imul(b^c,1597334677);}
a=Math.imul(a^(a>>>16),2246822507)^Math.imul(b^(b>>>13),3266489909);b=Math.imul(b^(b>>>16),2246822507)^Math.imul(a^(a>>>13),3266489909);
return (b>>>0).toString(36)+'-'+(a>>>0).toString(36);}
// Gmail header labels are presentation only; saved edits and name-rule exports keep the original mailbox key.
const editTag=n=>n.editKey?'sheet:'+tag(n.editKey,true):tag(n.editLabel??n.label);
const lineDefaults={direct:true,text:true,group:false};
let edits={hide:[],show:[],combine:[],business:[],person:[],lines:{...lineDefaults}};
try{const v=JSON.parse(localStorage.getItem(KEY)||'null');if(v&&[v.hide,v.show,v.combine].every(Array.isArray))
edits={hide:v.hide,show:v.show,combine:v.combine,business:Array.isArray(v.business)?v.business:[],person:Array.isArray(v.person)?v.person:[],
lines:Object.fromEntries(Object.entries(lineDefaults).map(([type,on])=>[type,typeof v.lines?.[type]==='boolean'?v.lines[type]:on]))};}catch(e){}
const note=document.getElementById('edits-note');
if(model.nodes.some(n=>n.sheetContactKey))note.textContent+=' Sheet contact edits use stable Contact IDs. Earlier name-based browser edits remain saved but must be reconfirmed for Sheet contacts; they are never guessed from names.';
function save(){try{localStorage.setItem(KEY,JSON.stringify(edits));}catch(e){note.textContent='This browser could not save your changes; they last until you close this page.';}}
const without=(list,t)=>list.filter(x=>x!==t);
const labelOf=new Map(model.nodes.map(n=>[editTag(n),n.editLabel??n.label]));
const platformLabel=new Map([...model.nodes,...model.groups].flatMap(n=>n.platforms.map((p,i)=>[p,n.platformLabels[i]])));
const order=['today','week','fortnight','month','older','unknown'];
const newer=(a,b)=>{const x=order.indexOf(a.ring),y=order.indexOf(b.ring);return x<y||(x===y&&(a.lastActivity||'')>(b.lastActivity||''));};
const absorbed=new Map();
const live=()=>[...byId.values()].filter(x=>!x.groupChat&&!absorbed.has(x.id)),named=t=>live().filter(x=>editTag(x)===t);
// Mirrors the model's guards: evidence of two different people is never overridden by a browser combine.
function differ(n,T){if(n.photo&&T.photo&&n.photo!==T.photo)return 'they have different photos';
if(n.sheetContactKey&&T.sheetContactKey&&n.sheetContactKey!==T.sheetContactKey)return 'they have distinct Sheet Contact IDs';
if(n.chats.some(c=>T.chats.includes(c)))return 'they are both in one chat';
const r=new Set(n.reportedOn||[]);if((T.reportedOn||[]).some(p=>r.has(p)))return 'they have different profiles on one platform';
if(n.confirmed&&T.confirmed)return 'each is a different person you confirmed';return '';}
let blocked=0;
function redraw(id,n,from){const el=els.get(id);el.querySelector('title').textContent=n.label;
el.querySelector('.node-label').textContent=Array.from(n.label.split(/\\s+/)[0]||'').slice(0,12).join('');
el.setAttribute('aria-label',n.label+': '+n.ringLabel+'; '+n.platformLabels.join(', '));
const img=from.querySelector('image');
if(n.photo&&!el.querySelector('image')&&img)el.insertBefore(img.cloneNode(),el.querySelector('.rim'));
const initials=el.querySelector('.initials');if(initials)initials.textContent=n.initials;
for(const u of el.querySelectorAll('use'))u.remove();
n.platforms.forEach((p,i)=>{const u=document.createElementNS(NS,'use');u.setAttribute('href','#badge-'+p);u.setAttribute('x',String(16-i*15));u.setAttribute('y','16');el.insertBefore(u,el.querySelector('.node-label'));});
el.setAttribute('class',el.getAttribute('class').replace(/kind-\\w+/,'kind-'+n.kind));
const slot=svg.querySelector('[data-spoke-slot="'+id+'"]');if(slot){slot.setAttribute('class','spoke '+n.kind);
if(n.kind==='direct'||n.kind==='text')slot.dataset.spoke=id;else slot.removeAttribute('data-spoke');}}
// Graphiti placed only the people drawn on the server. A combined person keeps its own place; a group-only entry
// combined into a drawn person takes that person's place and spoke slot.
const unplaced=new Set(nodes.filter(el=>el.classList.contains('filtered')).map(el=>el.dataset.node));
function adopt(keep,other){if(!unplaced.has(keep)||unplaced.has(other))return;
els.get(keep).setAttribute('transform',els.get(other).getAttribute('transform'));unplaced.delete(keep);
const slot=svg.querySelector('[data-spoke-slot="'+other+'"]');if(slot){slot.dataset.spokeSlot=keep;slot.removeAttribute('data-spoke');}}
// A combined person takes the slot of whichever entry was active more recently. Combines are keyed by name, so a
// name shared by more than one current person never combines.
for(const [a,t] of edits.combine){const ns=named(a),ts=named(t);
if(ns.length!==1||ts.length!==1){if(ns.length&&ts.length)blocked++;continue;}
const n=ns[0],T=ts[0];if(T.id===n.id)continue;if(differ(n,T)){blocked++;continue;}
{const keep=newer(n,T)?n:T,other=keep===n?T:n,platforms=[...new Set([...T.platforms,...n.platforms])];
const kind=[keep.kind,other.kind].includes('direct')?'direct':[keep.kind,other.kind].includes('text')?'text':keep.kind;
const merged={...keep,label:T.label,editLabel:T.editLabel,editKey:T.editKey??n.editKey,sheetContactKey:T.sheetContactKey??n.sheetContactKey,initials:T.initials,photo:T.photo||n.photo,kind,chats:[...new Set([...keep.chats,...other.chats])],
reportedOn:[...new Set([...(n.reportedOn||[]),...(T.reportedOn||[])])],confirmed:!!(n.confirmed||T.confirmed),
platforms,platformLabels:platforms.map(p=>platformLabel.get(p)),combined:[...(T.combined||[]),...(n.combined||[]),[a,t]],
identityNote:'You combined '+n.label+' into '+T.label+' in this browser. '+T.identityNote};
byId.set(keep.id,merged);absorbed.set(other.id,keep.id);
for(const c of chats.values())c.members=[...new Set(c.members.map(m=>m===other.id?keep.id:m))];
adopt(keep.id,other.id);redraw(keep.id,merged,els.get(other.id));}}
const hiddenNow=n=>{const t=editTag(n);return edits.hide.includes(t)||(!!n.hidden&&!edits.show.includes(t));};
// Google Contacts labels cannot be overridden here; browser marks override the name rule and automatic guesses.
const bizNow=n=>{if(n.business==='contacts')return true;const t=editTag(n);return edits.business.includes(t)||(!!n.business&&!edits.person.includes(t));};
const BASIS={contacts:'Business: from your Google Contacts (a "Business" label, or saved as a company). Change it there.',
rule:'Business: saved in your name rule.',guess:'Business (guess): every address looks automated, like noreply, orders or a bulk-mail domain. Mark as not a business if wrong.'};
function setBiz(n,on){const t=editTag(n);edits.business=without(edits.business,t);edits.person=without(edits.person,t);
if(on&&!n.business)edits.business.push(t);if(!on&&n.business)edits.person.push(t);save();filter();paint();}
function related(id){const set=new Set([id]);for(const c of byId.get(id).chats){for(const m of chats.get(c).members)set.add(m);
for(const g of model.groups)if(g.groupChat===c)set.add(g.id);}return set;}
const same=document.getElementById('connection-same'),combine=document.getElementById('connection-combine'),combineNote=document.getElementById('combine-note');
function paint(){const active=hovered||selected,rel=active?related(active):null;
for(const el of nodes){const id=el.dataset.node;el.classList.toggle('selected',id===selected);
el.classList.toggle('related',!!rel&&id!==selected&&rel.has(id));el.classList.toggle('dimmed',!!rel&&!rel.has(id));
el.setAttribute('aria-pressed',String(id===selected));}
for(const g of model.groups){const el=els.get(g.id),open=hovered===g.id||selected===g.id||
(selected&&groupOnly(byId.get(selected),chats)&&homeOf(byId.get(selected))===g.id)||el.classList.contains('search-open');
el.classList.toggle('open',!!open);el.querySelector('.bubble-hit').setAttribute('r',open?90:Number(el.dataset.radius)+8);}
for(const s of svg.querySelectorAll('[data-spoke]'))s.classList.toggle('dimmed',!!rel&&!rel.has(s.dataset.spoke));
if(!active){detail.hidden=true;empty.hidden=false;return;}
const n=byId.get(active);document.getElementById('connection-name').textContent=n.label;
const history=correspondenceHistory(n.chats.map(id=>{const c=chats.get(id);return c.memberDatesUnknown&&!n.groupChat?{...c,latest:null}:c;}),model.timeZone),latest=history[0];
document.getElementById('correspondence-heading').textContent=latest?.chat.kind==='one-to-one'?'Last corresponded (latest known)':
latest?.chat.kind==='text'?'Latest unlinked conversation activity':latest?.chat.kind==='shared-email'?'Latest email with several recipients':'Latest shared-chat activity';
document.getElementById('correspondence-date').textContent=latest?latest.date+' · '+latest.relative:'Date and age unknown';
const where=document.getElementById('correspondence-where');where.replaceChildren();
if(latest){const icon=document.createElementNS(NS,'svg'),use=document.createElementNS(NS,'use');
icon.setAttribute('class','source-icon');icon.setAttribute('width','18');icon.setAttribute('height','18');
icon.setAttribute('viewBox','-10 -10 20 20');icon.setAttribute('aria-hidden','true');use.setAttribute('href','#badge-'+latest.chat.platform);
icon.append(use);where.append(icon,' '+platformLabel.get(latest.chat.platform)+' · '+latest.chat.label);}
document.getElementById('correspondence-note').textContent=(latest?latest.note+' ':'')+
'Saved partial metadata only; not complete history.'+(history.some(row=>row.day===null)?' Undated chats may be newer.':'')+
(latest&&!latest.dayOnly&&history.some(row=>row.dayOnly&&row.day===latest.day)?' Day-only observations on this date may be newer.':'');
document.getElementById('connection-ring').textContent=n.ringLabel+' · '+n.lastNote;
document.getElementById('connection-platforms').textContent=n.platformLabels.join(' · ');
document.getElementById('connection-identity').textContent=n.identityNote;
const list=document.getElementById('connection-chats');list.replaceChildren();
for(const row of history.slice(1)){const c=row.chat,item=document.createElement('li');
item.textContent=platformLabel.get(c.platform)+' · '+c.label+' · '+row.date+' · '+row.relative+' · '+row.note;list.append(item);}
document.getElementById('other-chats-heading').hidden=history.length<2;
const members=document.getElementById('connection-members');members.replaceChildren();members.hidden=!n.groupChat;
if(n.groupChat){for(const id of chats.get(n.groupChat).members){const member=byId.get(id);if(!eligible(member))continue;
const item=document.createElement('li'),button=document.createElement('button');button.type='button';button.className='chip';button.textContent=member.label;
button.addEventListener('click',()=>{hovered=null;selected=id;paint();});item.append(button,' · listed member, not a direct interaction');members.append(item);}
const gc=chats.get(n.groupChat);if(gc.unlinkedMembers!==undefined&&gc.unlinkedMembers!==0){const item=document.createElement('li');
item.textContent=(gc.unlinkedMembers===null?'Other observed members':gc.unlinkedMembers+' observed member(s)')+' not linked to a saved contact';members.append(item);}}
document.getElementById('connection-person-tools').hidden=!!n.groupChat;
if(n.groupChat){document.getElementById('connection-category').hidden=true;combineNote.hidden=true;detail.hidden=false;empty.hidden=true;return;}
const first=new Option('Choose someone…','');same.replaceChildren(first,...live().filter(x=>x.id!==selected&&!hiddenNow(x)&&named(editTag(x)).length===1)
.sort((x,y)=>x.label.localeCompare(y.label)).map(x=>new Option(x.editLabel?x.label+' ('+x.editLabel+')':x.label,x.id)));combine.disabled=true;
const many=named(editTag(n)).length;same.disabled=many>1;combineNote.hidden=many<2;
combineNote.textContent=many>1?many+' people have this name, so combining by name is unavailable for them.':'';
document.getElementById('connection-hide').textContent=many>1?'Hide everyone with this name ('+many+')':'Hide from chart';
document.getElementById('connection-separate').hidden=!n.combined;
const biz=bizNow(n),cat=document.getElementById('connection-category'),mark=document.getElementById('connection-business');
cat.hidden=!biz;cat.textContent=!biz?'':n.business&&!edits.business.includes(editTag(n))?BASIS[n.business]:'Business: marked in this browser.';
mark.textContent=biz?'Not a business':'Mark as business';mark.disabled=n.business==='contacts';
detail.hidden=false;empty.hidden=true;}
function select(id){hovered=null;selected=selected===id?null:id;paint();}
for(const el of nodes){el.addEventListener('click',e=>{e.stopPropagation();select(el.dataset.node);});
el.addEventListener('pointerenter',()=>{if(byId.get(el.dataset.node).groupChat){hovered=el.dataset.node;paint();}});
el.addEventListener('pointerleave',()=>{if(hovered===el.dataset.node){hovered=null;paint();}});
el.addEventListener('focus',()=>{if(byId.get(el.dataset.node).groupChat){hovered=el.dataset.node;paint();}});
el.addEventListener('blur',()=>{hovered=null;paint();});
el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(el.dataset.node);}});}
const checks=[...document.querySelectorAll('[data-platform-filter]')],search=document.getElementById('connection-search'),showBiz=document.getElementById('business-filter');
const lineChecks=[...document.querySelectorAll('[data-line-filter]')];
function filterLines(){for(const s of svg.querySelectorAll('[data-spoke]')){
const n=byId.get(s.dataset.spoke),type=n.groupChat?'group':n.kind;
s.classList.toggle('line-hidden',!edits.lines[type]);
s.classList.toggle('filtered',els.get(n.id).classList.contains('filtered'));}}
for(const c of lineChecks){c.checked=edits.lines[c.value];c.addEventListener('change',()=>{
edits.lines[c.value]=c.checked;save();filterLines();});}
function lists(){const hidden=live().filter(hiddenNow).sort((x,y)=>x.label.localeCompare(y.label));
document.getElementById('hidden-count').textContent=String(hidden.length);
document.getElementById('hidden-list').replaceChildren(...hidden.map(n=>{const item=document.createElement('li'),b=document.createElement('button');
b.type='button';b.className='chip';b.textContent='Show';b.addEventListener('click',()=>{const t=editTag(n);edits.hide=without(edits.hide,t);
if(n.hidden&&!edits.show.includes(t))edits.show.push(t);save();filter();});item.append(n.label+' ',b);return item;}));
const combos=edits.combine.filter(([a,t])=>labelOf.has(a)&&labelOf.has(t));
document.getElementById('combined-heading').hidden=!combos.length;
document.getElementById('combined-list').replaceChildren(...combos.map(([a,t])=>{const item=document.createElement('li'),b=document.createElement('button');
b.type='button';b.className='chip';b.textContent='Separate again';b.addEventListener('click',()=>{edits.combine=edits.combine.filter(x=>x[0]!==a);save();location.reload();});
item.append(labelOf.get(a)+' → '+labelOf.get(t)+' ',b);return item;}));
const stuck=document.getElementById('combine-blocked');stuck.hidden=!blocked;
stuck.textContent=blocked+' saved combine(s) were not applied because more than one person now has that name or the entries show different people.';
const firms=live().filter(bizNow).sort((x,y)=>x.label.localeCompare(y.label));
document.getElementById('business-list-count').textContent=String(firms.length);
document.getElementById('business-list').replaceChildren(...firms.map(n=>{const item=document.createElement('li');
item.append(n.label+(n.business==='guess'&&!edits.business.includes(editTag(n))?' (guess) ':' '));
if(n.business==='contacts'){item.append('(Google Contacts)');return item;}
const b=document.createElement('button');b.type='button';b.className='chip';b.textContent='Not a business';b.addEventListener('click',()=>setBiz(n,false));
item.append(b);return item;}));}
const eligible=n=>!absorbed.has(n.id)&&!hiddenNow(n)&&(showBiz.checked||!bizNow(n));
const homes=new Map();
for(const n of live()){if(!groupOnly(n,chats))continue;let best=null;
for(const id of n.chats){const g=byId.get('group-'+id);if(g&&(!best||(g.lastActivity||'')>(best.lastActivity||'')))best=g;}
if(best)homes.set(n.id,best.id);}
const homeOf=n=>homes.get(n.id);
function bubbleMembers(group,members,term){const el=els.get(group.id),radius=Math.min(40,24+3*Math.sqrt(members.length));
el.dataset.radius=String(radius);
el.querySelector('.disc').setAttribute('r',radius);el.querySelector('.rim').setAttribute('r',radius);el.querySelector('.halo').setAttribute('r',radius+6);
el.querySelector('.node-label').setAttribute('y',radius+17);const count=el.querySelector('.bubble-count');
count.setAttribute('y',radius+30);const gc=chats.get(group.groupChat);count.textContent=gc.membersKnown===false?'Members unlinked':
members.length+(gc.unlinkedMembers===undefined?' listed':' linked'+(gc.unlinkedMembers===null?' · others unlinked':gc.unlinkedMembers?' · '+gc.unlinkedMembers+' unlinked':''));
const home=members.filter(n=>groupOnly(n,chats)&&homeOf(n)===group.id);
el.classList.toggle('search-open',!!term&&home.some(n=>n.label.toLocaleLowerCase().includes(term)));
const container=el.querySelector('.bubble-members');container.replaceChildren(...members.map((n,i)=>{
const member=els.get(n.id).cloneNode(true),angle=-Math.PI/2+i*2*Math.PI/members.length;
member.removeAttribute('data-node');member.setAttribute('class','member-preview');member.dataset.member=n.id;
member.setAttribute('transform','translate('+((radius+28)*Math.cos(angle))+' '+((radius+28)*Math.sin(angle))+') scale(.6)');
member.addEventListener('click',e=>{e.stopPropagation();hovered=null;selected=n.id;paint();});
member.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();hovered=null;selected=n.id;paint();}});
return member;}));}
function filter(){const on=new Set(checks.filter(c=>c.checked).map(c=>c.value));const term=search.value.trim().toLocaleLowerCase();let shown=0,total=0,hid=0,firms=0;
for(const el of nodes){const id=el.dataset.node,n=byId.get(id),gone=absorbed.has(id),off=!gone&&hiddenNow(n),firm=!gone&&!off&&bizNow(n);
const members=n.groupChat?chats.get(n.groupChat).members.map(id=>byId.get(id)).filter(eligible):[];
if(n.groupChat)bubbleMembers(n,members,term);
const drawable=n.groupChat?chats.get(n.groupChat).membersKnown===false||members.length>0:!gone&&!groupOnly(n,chats);
const matches=!term||n.label.toLocaleLowerCase().includes(term)||(n.groupChat&&members.some(m=>m.label.toLocaleLowerCase().includes(term)));
const ok=drawable&&(n.groupChat||eligible(n))&&n.platforms.some(p=>on.has(p))&&matches;
el.classList.toggle('filtered',!ok);if(ok)shown++;if(drawable)total++;if(!n.groupChat&&off)hid++;if(!n.groupChat&&firm)firms++;}
filterLines();
document.getElementById('business-count').textContent=String(firms);
document.getElementById('connection-count').textContent=shown+' of '+total+' shown'+(hid?' · '+hid+' hidden':'')+(firms&&!showBiz.checked?' · '+firms+' businesses left out':'');
if(selected&&(byId.get(selected).groupChat?els.get(selected).classList.contains('filtered'):!eligible(byId.get(selected))))selected=null;
hovered=null;paint();lists();}
for(const c of [...checks,showBiz])c.addEventListener('change',filter);search.addEventListener('input',filter);
document.getElementById('connection-business').addEventListener('click',()=>{const n=byId.get(selected);setBiz(n,!bizNow(n));});
document.getElementById('connection-hide').addEventListener('click',()=>{const t=editTag(byId.get(selected));
if(!edits.hide.includes(t))edits.hide.push(t);edits.show=without(edits.show,t);save();filter();});
same.addEventListener('change',()=>{combine.disabled=!same.value;});
combine.addEventListener('click',()=>{const n=byId.get(selected),T=byId.get(same.value),a=editTag(n),pick=editTag(T);
const why=named(a).length>1||named(pick).length>1?'more than one person has that name':differ(n,T);
if(why){combineNote.textContent='Not combined: '+why+'.';combineNote.hidden=false;return;}
const t=(edits.combine.find(x=>x[0]===pick)||[pick,pick])[1];if(a===t)return;
edits.combine=[...edits.combine.filter(x=>x[0]!==a).map(x=>x[1]===a?[x[0],t]:x),[a,t]];save();location.reload();});
document.getElementById('connection-separate').addEventListener('click',()=>{const mine=new Set(byId.get(selected).combined.map(x=>x[0]));
edits.combine=edits.combine.filter(x=>!mine.has(x[0]));save();location.reload();});
// Lets the owner's agent copy these browser choices into the saved name rule.
window.heartbeatChartEdits=()=>({hide:edits.hide.map(t=>labelOf.get(t)).filter(Boolean),show:edits.show.map(t=>labelOf.get(t)).filter(Boolean),
business:edits.business.map(t=>labelOf.get(t)).filter(Boolean),person:edits.person.map(t=>labelOf.get(t)).filter(Boolean),
combine:edits.combine.filter(([a,t])=>labelOf.has(a)&&labelOf.has(t)).map(([a,t])=>({name:labelOf.get(a),as:labelOf.get(t)}))});
const base=svg.getAttribute('viewBox').split(' ').map(Number);let box=base.slice(),drag=null;
function view(){svg.setAttribute('viewBox',box.join(' '));}
// Screen-to-graph mapping uses the rendered transform, so letterboxing and every zoom level pan and zoom consistently.
function toGraph(x,y){const m=svg.getScreenCTM();if(!m){const r=svg.getBoundingClientRect();
return {x:box[0]+(x-r.left)/r.width*box[2],y:box[1]+(y-r.top)/r.height*box[3]};}
const p=new DOMPoint(x,y).matrixTransform(m.inverse());return {x:p.x,y:p.y};}
function zoom(f,cx,cy){const size=Math.max(base[2]*0.2,Math.min(base[2]*1.6,box[2]*f));
if(cx===undefined){cx=box[0]+box[2]/2;cy=box[1]+box[3]/2;}
box=[cx-(cx-box[0])*size/box[2],cy-(cy-box[1])*size/box[3],size,size];view();}
for(const b of document.querySelectorAll('[data-zoom]'))b.addEventListener('click',()=>{const a=b.dataset.zoom;
if(a==='in')zoom(0.8);if(a==='out')zoom(1.25);if(a==='fit'){box=base.slice();view();}});
svg.addEventListener('wheel',e=>{e.preventDefault();const p=toGraph(e.clientX,e.clientY);zoom(e.deltaY<0?0.9:1.1,p.x,p.y);},{passive:false});
// A drag may start anywhere, including on a node: zoomed in, nodes fill the view. The point grabbed stays under the
// pointer; capture starts only past the threshold so a plain click still reaches its node.
svg.addEventListener('pointerdown',e=>{if(!e.isPrimary||e.button!==0)return;
drag={id:e.pointerId,x:e.clientX,y:e.clientY,grab:toGraph(e.clientX,e.clientY)};moved=false;});
svg.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;
if(!moved){if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)return;moved=true;svg.classList.add('dragging');
try{svg.setPointerCapture(e.pointerId);}catch(error){}}
const p=toGraph(e.clientX,e.clientY);box[0]+=drag.grab.x-p.x;box[1]+=drag.grab.y-p.y;view();});
const end=e=>{if(drag&&drag.id===e.pointerId){drag=null;svg.classList.remove('dragging');}};
for(const t of ['pointerup','pointercancel','lostpointercapture'])svg.addEventListener(t,end);
// The click ending a pan never selects or clears anything.
svg.addEventListener('click',e=>{if(moved){moved=false;e.stopImmediatePropagation();e.preventDefault();}},true);
svg.addEventListener('click',()=>{if(selected){selected=null;paint();}});
// Embedded photos keep their initials underneath; only an image that genuinely fails to decode reveals them.
for(const image of svg.querySelectorAll('image[data-photo]')){const probe=new Image();
probe.addEventListener('error',()=>{for(const same of svg.querySelectorAll('image[data-photo="'+image.dataset.photo+'"]'))same.classList.add('broken');});
probe.src=image.getAttribute('href');}
document.getElementById('connection-clear').addEventListener('click',()=>{selected=null;paint();});
filter();paint();})();`;

const CONNECTIONS_STYLE = `.graph-panel{margin-bottom:22px}.graph-layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:22px}
.graph-heading{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}.graph-heading h2{margin:0}
.explainer{display:flex;align-items:flex-start;gap:8px}.explainer-body{flex:1;min-width:0}.explainer-body>p{margin:0}#graph-guide{margin:6px 0 0}
.explainer-help{margin:4px 0 0}.explainer-help p{margin:6px 0 0}
.dismiss{flex:none;display:grid;place-items:center;width:32px;height:32px;margin:-6px -8px 0 0;padding:0;border:0;border-radius:8px;background:transparent;color:var(--muted);font-size:20px;line-height:1}
.dismiss:hover{background:#efe8dc;color:var(--fg)}
.graph-tools{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:12px 0;font-size:var(--text-small);line-height:var(--leading-small)}.graph-tools input[type=search]{width:220px;max-width:100%}
.chip{display:inline-flex;align-items:center;gap:6px;border:1px solid #e3ddd4;border-radius:20px;padding:5px 10px;font-size:var(--text-small);line-height:var(--leading-small);background:#fffdf9}.chip input{width:auto;min-height:0}
.zoom button{border:1px solid #ded8ce;background:#fffdf9;border-radius:8px;min-width:34px;min-height:34px}
#connections-svg{width:100%;height:auto;max-height:760px;aspect-ratio:1;background:radial-gradient(circle,#fff6ef 0,#faf7f2 70%);border-radius:14px;touch-action:none;cursor:grab;user-select:none}
#connections-svg.dragging{cursor:grabbing}#connections-svg{font-family:inherit}.recency-rings>circle{stroke:#e6ddd1;stroke-width:1.5;stroke-dasharray:3 6}.ring-label{font-size:12px;fill:#958b7e;letter-spacing:.5px}
.spoke{stroke:#e9a08f;stroke-width:1.4;opacity:.7}.spoke.text{stroke-dasharray:5 5}.spoke.group{stroke:#7b8fa6;stroke-dasharray:1 6;stroke-linecap:round}
.spoke>path:nth-of-type(2),[data-spoke-slot]:not([data-spoke]){display:none}
#connections-svg [data-graphiti-mark^='["node"']{display:none}#connections-svg .self{display:inline;fill:#df6958;stroke:#fffdf9}
.self-label{fill:#fff;font-weight:700;font-size:15px;pointer-events:none}
.node{cursor:pointer;transition:opacity .15s}.node .halo{fill:transparent;stroke:transparent;stroke-width:3}.node .disc{fill:#f0e6dc}.kind-direct .disc{fill:#f6d8cf}.kind-text .disc{fill:#dcebdc}
.node .rim{fill:none;stroke:#fffdf9;stroke-width:2.5}.initials{font-size:13px;font-weight:700;fill:#735746}.node-label{font-size:11px;fill:#4d5752}
image.broken{display:none}:is(.node,.member-preview):has(>image:not(.broken))>.initials{display:none}
.node:hover .halo,.node:focus-visible .halo{stroke:#cc624f}.node:focus{outline:none}.node.selected .halo{stroke:#df6958;fill:#fde7e1}.node.related .halo{stroke:#e9a08f;stroke-dasharray:3 3}
.node.dimmed,.spoke.dimmed{opacity:.22}.node.filtered,.spoke.filtered,.spoke.line-hidden{display:none}
.bubble-hit{fill:transparent;pointer-events:all}.bubble-count{font-size:10px;fill:#6c7570}
.bubble-members{display:none}.bubble:hover>.bubble-members,.bubble.open>.bubble-members,.bubble:focus-within>.bubble-members{display:inline}
.member-preview{cursor:pointer}.member-preview:focus{outline:none}.member-preview:focus .halo{stroke:#cc624f}
.source-icon{flex:none;vertical-align:-4px}
.legend{display:flex;flex-wrap:wrap;gap:14px;font-size:var(--text-small);line-height:var(--leading-small);color:var(--muted);margin-top:10px}
#connection-chats{padding-left:18px;font-size:var(--text-small)}
#connection-chats li{margin:10px 0}#connection-latest{border-left:3px solid #cc624f;padding:8px 12px;margin:12px 0;overflow-wrap:anywhere}
#connection-latest h3{margin:0 0 8px}#correspondence-date{font-weight:600}#connection-latest p{margin:8px 0}
[hidden]{display:none!important}.edit-tools{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.edit-tools select{max-width:170px}
#hidden-people summary,#business-people summary{cursor:pointer;font-weight:600}#hidden-list,#combined-list,#business-list{padding-left:18px;font-size:var(--text-small)}#hidden-list li,#combined-list li,#business-list li{margin:4px 0}
@media(max-width:900px){.graph-layout{grid-template-columns:1fr}}`;

function connectionsPanel(model: ConnectionModel): string {
  if (!model.nodes.length && !model.groups.length) return '';
  const platforms = (['messenger', 'instagram', 'messages', 'gmail'] as Platform[]).filter(p =>
    [...model.nodes, ...model.groups].some(n => n.platforms.includes(p)));
  const badge = (p: Platform) => `<svg class="source-icon" width="18" height="18" viewBox="-10 -10 20 20" aria-hidden="true"><use href="#badge-${p}"/></svg>`;
  const close = (id: string, label: string) => `<button type="button" class="dismiss" data-dismiss="${id}" aria-label="${label}" title="${label}">×</button>`;
  return `<section class="panel graph-panel" aria-labelledby="graph-heading"><div class="graph-heading"><h2 id="graph-heading">Your connections</h2>
<button type="button" id="explainers-restore" class="chip" hidden>Show chart notes</button></div>
<div class="explainer" id="graph-guide" data-explainer="graph-guide"><div class="explainer-body"><p class="muted">Recent chats near the center. Drag to pan; scroll to zoom.</p>
<details class="explainer-help"><summary>How to read this chart</summary><p class="muted">Rings show how recently a chat you share was active, measured from each source's snapshot day${model.asOf ? ` (${escape(model.asOf)})` : ' (unknown: no time zone or dates)'}: most recent at the center, older further out. Chats without a known date sit on the outer Date unknown ring; not every text-message timestamp is known. Solid lines are one-to-one chats, dashed lines unlinked text conversations, and optional dotted lines go from you to each group bubble. Group lines are not direct interactions with members, and group activity is not a direct interaction. Group-only contacts appear in group-chat nodes: hover or click a group to reveal its members, then select a member to inspect or edit them.</p></details></div>
${close('graph-guide', 'Close chart guide')}</div>
<div class="graph-tools"><input id="connection-search" type="search" placeholder="Find in graph…" autocomplete="off" aria-label="Find in graph">
${platforms.map(p => `<label class="chip"><input type="checkbox" data-platform-filter value="${p}" checked>${badge(p)}${PLATFORMS[p]}</label>`).join('')}
<label class="chip" title="Businesses are left out unless this is on"><input type="checkbox" id="business-filter">Show businesses (<span id="business-count">0</span>)</label>
<span class="zoom"><button type="button" data-zoom="in" aria-label="Zoom in">+</button> <button type="button" data-zoom="out" aria-label="Zoom out">−</button> <button type="button" data-zoom="fit">Fit</button></span>
<small id="connection-count">${model.nodes.length} of ${model.nodes.length} shown</small></div>
<div class="graph-tools" role="group" aria-label="Line types"><span>Lines:</span>
<label class="chip"><input type="checkbox" data-line-filter value="direct" checked>One-to-one (solid)</label>
<label class="chip"><input type="checkbox" data-line-filter value="text" checked>Text conversations (dashed)</label>
<label class="chip"><input type="checkbox" data-line-filter value="group">Group chats (dotted)</label></div>
<div class="graph-layout"><div>${connectionSVG(model)}
<div class="legend">${platforms.map(p => `<span>${badge(p)} ${PLATFORMS[p]}</span>`).join('')}<span>Solid: one-to-one · dashed: unlinked text conversation · dotted: group chat, not direct interactions with members</span></div></div>
<aside><div id="connection-empty" class="notice">Select someone in the graph to inspect their chats.</div>
<div id="connection-detail" hidden><div class="label">Selected</div><h2 id="connection-name"></h2>
<section id="connection-latest" aria-labelledby="correspondence-heading"><h3 id="correspondence-heading"></h3>
<p id="correspondence-date"></p><p id="correspondence-where"></p><p id="correspondence-note" class="muted"></p></section>
<h3 id="other-chats-heading">Other chats (newest dated first)</h3><ul id="connection-chats"></ul>
<p id="connection-ring" class="muted"></p><p id="connection-platforms"></p><ul id="connection-members" aria-label="Listed group members" hidden></ul><p id="connection-identity" class="notice"></p>
<p id="connection-category" class="muted" hidden></p>
<div class="edit-tools" id="connection-person-tools"><button type="button" id="connection-hide" class="chip">Hide from chart</button>
<button type="button" id="connection-business" class="chip">Mark as business</button>
<label class="chip">Same person as <select id="connection-same" aria-label="Same person as"></select></label>
<button type="button" id="connection-combine" class="chip" disabled>Combine</button>
<button type="button" id="connection-separate" class="chip" hidden>Separate again</button></div>
<p id="combine-note" class="muted" hidden></p>
<button type="button" id="connection-clear" class="chip">Clear selection</button></div>
<details id="hidden-people" class="notice"><summary>Hidden from chart (<span id="hidden-count">0</span>)</summary><ul id="hidden-list"></ul>
<p id="combined-heading" hidden>Combined in this browser</p><ul id="combined-list"></ul><p id="combine-blocked" class="muted" hidden></p>
<p id="edits-note" class="muted">Line choices are saved in this browser. Hide, show, combine and business choices are also saved here and apply to every rebuilt dashboard opened here. To keep person edits everywhere, save them to your name rule.</p></details>
<details id="business-people" class="notice"><summary>Businesses (<span id="business-list-count">0</span>)</summary><ul id="business-list"></ul>
<p class="muted">Add a "Business" label to a contact in Google Contacts to mark it everywhere. Guesses come only from automated-looking addresses with no saved contact name.</p></details>
${model.sameAsUnjoined ? `<div class="notice">${model.sameAsUnjoined} of your "same person" names could not be combined because the entries show different people (different profiles, photos, or both in one chat).</div>` : ''}
<div class="notice explainer" id="graph-provenance" data-explainer="graph-provenance"><div class="explainer-body">Muse-reported, unverified and partial. Facebook photos attach only by exact profile ID or a pairing you confirmed; Google photos require unique exact connection email/phone evidence. All photos attach by those rules, never by automatic name or face matching. Entries from different chats or sources become one person only where you confirmed it.
${typeof model.gmailHidden === 'number' ? `Gmail shows only addresses you wrote to; ${model.gmailHidden} address(es) that only wrote to you are not shown.` : ''}
${model.selfIdentified ? '' : model.selfHidden
    ? `${model.selfHidden} of your own participant entries were hidden by your confirmation; your account was not identified by ID, so other entries for you may still appear.`
    : 'Your own account was not identified in this snapshot, so you may appear as a participant.'}</div>
${close('graph-provenance', 'Close data notes')}</div></aside></div></section>`;
}

export { connectionSVG, connectionsPanel, CONNECTIONS_SCRIPT, CONNECTIONS_STYLE };
