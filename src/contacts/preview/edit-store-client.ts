import { EDIT_STORE_IMPORT_PATH, EDIT_STORE_IMPORT_VERSION, EDIT_STORE_LOCAL_PREFIXES, EDIT_STORE_PATH, TRIAGE_SYNC_FRAGMENT, TRIAGE_SYNC_KEY, TRIAGE_SYNC_ORIGIN,
  TRIAGE_SYNC_PAGES, TRIAGE_SYNC_TOKEN_HEADER, EDIT_STORE_MAX_IMPORT_BYTES, type EditImport } from '../model/triage-sync-protocol.ts';
import { icon } from './workspace-ui.ts';

type Mode = 'connected' | 'read-only' | 'key' | 'expired' | 'unreachable' | 'migration' | 'upgrade';
type Response = { status: number; body: Record<string, unknown> | null };
interface ImportSummary { added: number; kept: number; skipped: number; from: 'browser' | 'copy' }
interface EditStoreView { mode: Mode; problem: string | null; imported: ImportSummary | null; legacy: number; moved: number | null;
  offer: { source: string; count: number } | null }
interface EditStoreEnvironment {
  // True when the helper served this page; any other address is a read-only copy.
  helperServed: boolean;
  // This page address plus a random ID for this browser profile, recorded by the helper so each browser's older edits are
  // imported once (another browser or panel has its own storage).
  source: string;
  token: () => string | null;
  shared: (key: string) => boolean;
  storage: { get: (key: string) => string | null; set: (key: string, value: string) => void; remove: (key: string) => void;
    keys: () => string[] };
  // Synchronous, so each edit is in the helper store before the page shows it as done. Throws when the helper cannot be reached.
  request: (method: 'GET' | 'POST', path: string, body?: unknown) => Response;
  fetch: (path: string) => Promise<Response>;
  dispatch: (key: string, oldValue: string | null, newValue: string | null) => void;
  render: (view: EditStoreView) => void;
  schedule: (task: () => void, ms: number) => unknown;
  poll: number;
  importVersion: number;
  movedMarker: string;
  paths: { edits: string; import: string };
}

// Runs in each private page (stringified) and under Node tests with an in-process helper store.
// Browser storage is only a cache: start-up reconciles it from the helper, every edit goes to the helper first and
// edits from other windows arrive by polling, raised as storage events so pages refresh as they do for other tabs.
function createEditStoreClient(env: EditStoreEnvironment) {
  const view: EditStoreView = { mode: env.helperServed ? 'key' : 'read-only', problem: null, imported: null, legacy: 0, moved: null, offer: null };
  const written = new Map<string, number>();
  let known = -1, connectedToken: string | null = null, failedToken: string | null = null, polling = false;
  let offered: { source: string; entries: Record<string, string> } | null = null;
  // Shorthand methods keep this serialized function independent of transform helpers.
  const { localEntries, digest, movedKeys, legacyEntries, apply, reconcile, refuse, connect, write, poll, importEntries, loop } = {
    localEntries(): Record<string, string> {
      const entries: Record<string, string> = {};
      for (const key of env.storage.keys()) if (env.shared(key)) { const value = env.storage.get(key); if (value !== null) entries[key] = value; }
      return entries;
    },
    digest(entries: Record<string, string>): string {
      let a = 0x811c9dc5;
      const text = JSON.stringify(Object.keys(entries).sort().map(key => [key, entries[key]]));
      for (let i = 0; i < text.length; i++) a = Math.imul(a ^ text.charCodeAt(i), 16777619) >>> 0;
      return text.length + ':' + a.toString(36);
    },
    movedKeys(marker: string | null): Record<string, string> {
      if (!marker?.startsWith('{')) return {};
      try { return JSON.parse(marker) ?? {}; } catch { return {}; }
    },
    legacyEntries(): Record<string, string> {
      const entries = localEntries(), marker = env.storage.get(env.movedMarker);
      if (marker === digest(entries)) return {};
      const moved = movedKeys(marker);
      return Object.fromEntries(Object.entries(entries).filter(([key, value]) => moved[key] !== digest({ [key]: value })));
    },
    apply(key: string, value: string | null, notify: boolean): void {
      const before = env.storage.get(key);
      if (before === value) return;
      if (value === null) env.storage.remove(key); else env.storage.set(key, value);
      if (notify) env.dispatch(key, before, value);
    },
    reconcile(entries: Record<string, string>, notify: boolean): void {
      for (const key of env.storage.keys()) if (env.shared(key) && !Object.hasOwn(entries, key)) apply(key, null, notify);
      for (const key of Object.keys(entries)) apply(key, entries[key], notify);
    },
    refuse(message: string): never {
      view.problem = message;
      env.render(view);
      throw new Error(message);
    },
    connect(notify: boolean): boolean {
      const token = env.token();
      let response: Response;
      try { response = env.request('GET', env.paths.edits); }
      catch { view.mode = 'unreachable'; return false; }
      if (response.status === 401) { view.mode = token ? 'expired' : 'key'; failedToken = token; return false; }
      let body = response.body;
      if (response.status >= 500) { view.mode = 'unreachable'; return false; }
      // Another local server (such as a preview server) is not Heartbeat, so its copy is read-only.
      if (response.status !== 200 || body?.kind !== 'heartbeat-edits') { view.mode = 'read-only'; return false; }
      if (body.importVersion !== env.importVersion) { view.mode = 'upgrade'; return false; }
      // Edits this page address kept in browser storage before the helper stored them are imported once.
      if (!(body.imported as string[]).includes(env.source)) {
        // The helper's origin is also its cache. Leave it untouched until every legacy entry can be resolved.
        const entries = localEntries(), result = importEntries(env.source, entries, true);
        if (!result) { view.mode = 'unreachable'; return false; }
        if (result.skipped) { view.legacy = Object.keys(entries).length; view.mode = 'migration'; return false; }
        if (result.added || result.kept) view.imported = { added: result.added, kept: result.kept, skipped: 0, from: 'browser' };
        try { body = env.request('GET', env.paths.edits).body; }
        catch { view.mode = 'unreachable'; return false; }
        if (body?.kind !== 'heartbeat-edits' || body.importVersion !== env.importVersion) { view.mode = 'unreachable'; return false; }
      }
      reconcile(body.entries as Record<string, string>, notify);
      known = body.revision as number;
      written.clear();
      connectedToken = token;
      view.legacy = 0;
      view.mode = 'connected';
      return true;
    },
    write(key: string, value: string | null): void {
      if (view.mode === 'read-only') refuse('This copy is read-only. Open it in Heartbeat to make changes.');
      if (view.mode !== 'connected') refuse('Changes can’t be saved until Heartbeat is connected.');
      const expected = env.storage.get(key);
      if (expected === value) return;
      let response: Response;
      try { response = env.request('POST', env.paths.edits, { key, value, expected }); }
      catch { view.mode = 'unreachable'; refuse('Heartbeat isn’t responding, so your last change wasn’t saved.'); }
      if (response.status === 401) { view.mode = 'expired'; failedToken = env.token(); refuse('Heartbeat restarted, so your last change wasn’t saved.'); }
      if (response.status === 409) {
        const current = response.body?.current;
        // The page sees the other window's value through a storage event after this write is reported as failed.
        env.schedule(() => apply(key, typeof current === 'string' ? current : null, true), 0);
        refuse('This was changed in another window, so your last change wasn’t saved. Try again.');
      }
      if (response.status !== 200) refuse('Heartbeat couldn’t save your last change.');
      written.set(key, response.body?.revision as number);
      if (value === null) env.storage.remove(key); else env.storage.set(key, value);
      if (view.problem) { view.problem = null; env.render(view); }
    },
    importEntries(source: string, entries: Record<string, string>, requireComplete = false): EditImport | null {
      try {
        const response = env.request('POST', env.paths.import, { source, entries, requireComplete });
        if (response.status === 401) { view.mode = 'expired'; failedToken = env.token(); return null; }
        const result = response.body;
        if (response.status !== 200 || !result) return null;
        const { revision, already, added, kept, unchanged, skipped, skippedKeys } = result;
        return typeof revision === 'number' && typeof already === 'boolean' && typeof added === 'number' &&
          typeof kept === 'number' && typeof unchanged === 'number' && Array.isArray(skippedKeys) &&
          typeof skipped === 'number' && skipped === skippedKeys.length &&
          skippedKeys.every((key: unknown) => typeof key === 'string' && Object.hasOwn(entries, key)) ?
          { revision, already, added, kept, unchanged, skipped, skippedKeys } : null;
      } catch { return null; }
    },
    async poll(): Promise<void> {
      if (polling || view.mode === 'read-only' || view.mode === 'migration') return;
      polling = true;
      try {
        const token = env.token();
        if (view.mode === 'key' || view.mode === 'expired') {
          if (token && token !== failedToken) { connect(true); env.render(view); }
          return;
        }
        if (view.mode === 'unreachable' || view.mode === 'upgrade' || token !== connectedToken) {
          const before = view.mode;
          if (connect(true) || view.mode !== before) env.render(view);
          return;
        }
        const response = await env.fetch(env.paths.edits + '?since=' + known);
        if (token !== env.token()) return;
        if (response.status === 401) { view.mode = 'expired'; failedToken = token; env.render(view); return; }
        const body = response.body;
        if (response.status >= 500) { view.mode = 'unreachable'; env.render(view); return; }
        if (response.status !== 200 || body?.kind !== 'heartbeat-edits') return;
        if (body.importVersion !== env.importVersion) { view.mode = 'upgrade'; env.render(view); return; }
        const revision = body.revision as number;
        if (body.reset) reconcile(body.entries as Record<string, string>, true);
        else for (const [key, value] of Object.entries(body.changes as Record<string, string | null>)) {
          // A write this page made after the helper answered is newer than the polled value.
          if ((written.get(key) ?? -1) > revision) continue;
          apply(key, value, true);
        }
        known = revision;
        for (const [key, rev] of written) if (rev <= revision) written.delete(key);
      } catch {
        if (view.mode === 'connected') { view.mode = 'unreachable'; env.render(view); }
      } finally { polling = false; }
    },
    loop(): void { env.schedule(() => { void poll().finally(loop); }, env.poll); }
  };
  return {
    view,
    start(): void {
      if (env.helperServed) connect(false);
      if (view.mode === 'read-only') view.legacy = Object.keys(legacyEntries()).length;
      env.render(view);
      if (view.mode !== 'read-only') loop();
    },
    write, poll, legacyEntries,
    retryImport(): void { if (view.mode === 'migration') { connect(true); env.render(view); } },
    markMoved(entries: Record<string, string>, added: number, skippedKeys: string[]): void {
      const skipped = new Set(skippedKeys), moved = movedKeys(env.storage.get(env.movedMarker));
      for (const [key, value] of Object.entries(entries)) if (!skipped.has(key)) moved[key] = digest({ [key]: value });
      try {
        env.storage.set(env.movedMarker, JSON.stringify(moved));
        view.legacy = Object.keys(legacyEntries()).length;
        view.problem = null;
      } catch {
        view.problem = 'This browser could not remember which changes moved. Your original changes are still here.';
      }
      view.moved = added;
      env.render(view);
    },
    // `label` names the copy's address for the owner; `source` is that copy's own import source (address and browser ID).
    receiveOffer(label: string, source: string, entries: Record<string, string>): void {
      offered = { source, entries };
      view.offer = { source: label, count: Object.keys(entries).filter(env.shared).length };
      env.render(view);
    },
    declineOffer(): void { offered = null; view.offer = null; env.render(view); },
    acceptOffer(): EditImport | null {
      if (!view.offer || !offered || view.mode !== 'connected') return null;
      const result = importEntries(offered.source, offered.entries);
      if (!result) { view.problem = 'Heartbeat couldn’t add those changes. Try again.'; env.render(view); return null; }
      view.offer = null; offered = null; view.problem = null;
      view.imported = { added: result.added, kept: result.kept, skipped: result.skipped, from: 'copy' };
      env.render(view);
      void poll();
      return result;
    },
    dismiss(): void { view.imported = null; view.problem = null; view.moved = null; env.render(view); }
  };
}

const PAGE_LINK = (pages: readonly string[]) => `(()=>{const name=location.pathname.split('/').pop();return ${JSON.stringify(pages)}.includes(name)?name:'dashboard.html';})()`;

// The first script on every private page. It must run before page scripts read browser storage.
const EDIT_STORE_SCRIPT = `(()=>{
const create=${createEditStoreClient.toString()};
const KEY=${JSON.stringify(TRIAGE_SYNC_KEY)},FRAGMENT=${JSON.stringify(TRIAGE_SYNC_FRAGMENT)},HELPER=${JSON.stringify(TRIAGE_SYNC_ORIGIN)};
const LOCAL=${JSON.stringify(EDIT_STORE_LOCAL_PREFIXES)},IMPORT='heartbeat-import',BROWSER='heartbeat.editStore.browser.v1',MAX_OFFER=${EDIT_STORE_MAX_IMPORT_BYTES};
const shared=key=>typeof key==='string'&&key.length<=1024&&key.startsWith('heartbeat.')&&!LOCAL.some(prefix=>key.startsWith(prefix));
const helperServed=location.protocol==='http:'&&location.hostname==='127.0.0.1';
const proto=Storage.prototype,getItem=proto.getItem,setItem=proto.setItem,removeItem=proto.removeItem,keyAt=proto.key;
let store=null,token=null,wantsOffer=false,reply=null;
try{const parts=location.hash.slice(1).split('&'),keyPart=parts.find(part=>part.startsWith(FRAGMENT+'='));
wantsOffer=helperServed&&parts.includes(IMPORT);
if(keyPart&&/^[A-Za-z0-9_-]{20,}$/.test(keyPart.slice(FRAGMENT.length+1))){token=keyPart.slice(FRAGMENT.length+1);
const rest=parts.filter(part=>part!==keyPart).join('&');history.replaceState(null,'',location.pathname+location.search+(rest?'#'+rest:''));
setItem.call(localStorage,KEY,token);token=null;}}catch(e){}
// Each browser profile has its own storage, so each one's older edits are imported once under its own ID.
const here=location.origin==='null'?'file:':location.origin;let browserId='unknown';
try{browserId=getItem.call(localStorage,BROWSER)||'';if(!/^[0-9a-f]{24}$/.test(browserId)){browserId=Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,'0')).join('');setItem.call(localStorage,BROWSER,browserId);}}catch(e){}
const raw={get:key=>getItem.call(localStorage,key),set:(key,value)=>setItem.call(localStorage,key,value),
remove:key=>removeItem.call(localStorage,key),keys:()=>{const keys=[];for(let i=0;i<localStorage.length;i++){const key=keyAt.call(localStorage,i);if(key!==null)keys.push(key);}return keys;}};
const currentToken=()=>{try{return getItem.call(localStorage,KEY)||token;}catch{return token;}};
const headers=()=>({${JSON.stringify(TRIAGE_SYNC_TOKEN_HEADER)}:currentToken()||''});
function request(method,path,body){const x=new XMLHttpRequest();x.open(method,path,false);
for(const [name,value] of Object.entries(headers()))x.setRequestHeader(name,value);
if(body!==undefined)x.setRequestHeader('content-type','application/json');
x.send(body===undefined?null:JSON.stringify(body));if(x.status===0)throw new Error('Heartbeat is not reachable');
let parsed=null;try{parsed=JSON.parse(x.responseText);}catch(e){}return {status:x.status,body:parsed};}
const fetchJSON=path=>fetch(path,{headers:headers(),cache:'no-store',credentials:'same-origin'}).then(r=>r.json().catch(()=>null).then(body=>({status:r.status,body})));
let banner=null;
const page=${PAGE_LINK(TRIAGE_SYNC_PAGES)},plural=(n,one,many)=>n+' '+(n===1?one:many);
const notMoved=n=>plural(n,'change that isn’t in Heartbeat yet.','changes that aren’t in Heartbeat yet.');
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!=null)node.textContent=text;return node;}
function button(text,primary,run){const b=el('button','ui-button'+(primary?' ui-primary':''),text);b.type='button';b.addEventListener('click',run);return b;}
function closeButton(){const b=el('button','ui-icon-button edit-store-close');b.type='button';b.title='Close';b.setAttribute('aria-label','Close');
b.innerHTML=${JSON.stringify(icon('x'))};b.addEventListener('click',()=>store.dismiss());return b;}
function render(view){
window.dispatchEvent(new Event('heartbeat-edit-store'));
if(view.mode==='connected')requestOffer();
if(!banner){banner=el('section','edit-store-banner');banner.setAttribute('role','status');banner.setAttribute('aria-live','polite');
const main=document.querySelector('main'),head=main&&main.querySelector('.app-main-head');
if(head)head.after(banner);else if(main)main.prepend(banner);else document.body.prepend(banner);}
banner.replaceChildren();const text=el('p'),actions=el('div','edit-store-actions');let tone='warn';
if(view.mode==='read-only'){
if(view.problem)text.textContent=view.problem;
else if(view.moved!==null){text.textContent=(view.moved?'Moved '+plural(view.moved,'change','changes')+' to Heartbeat. ':'')+
(view.legacy?'Still only in this browser: '+plural(view.legacy,'change.','changes.'):'This copy stays read-only.');tone=view.legacy?'warn':'info';}
else text.textContent=view.legacy?'This copy is read-only. It has '+notMoved(view.legacy):
'This copy is read-only. Changes are saved only in Heartbeat.';
if(view.legacy)actions.append(button('Move to Heartbeat',true,offer));
const open=el('a','ui-button'+(view.legacy?'':' ui-primary'),'Open in Heartbeat');open.href=HELPER+'/'+page;open.target='_blank';open.rel='noopener';actions.append(open);}
else if(view.mode==='key'||view.mode==='expired'){
text.textContent=view.mode==='key'?'Connect to Heartbeat to make changes. Open its Connect Heartbeat link, or paste its key.':
'Heartbeat restarted. Open a new Connect Heartbeat link, or paste its key, to keep making changes.';
const input=el('input');input.type='password';input.autocomplete='off';input.placeholder='Helper key';input.setAttribute('aria-label','Helper key');
actions.append(input,button('Connect',true,()=>{const value=input.value.trim();
if(!/^[A-Za-z0-9_-]{20,}$/.test(value)){text.textContent='That is not a Heartbeat helper key.';return;}
token=value;try{setItem.call(localStorage,KEY,value);}catch(e){}location.reload();}));}
else if(view.mode==='migration'){text.textContent='Could not move '+plural(view.legacy,'older change','older changes')+
'. Keep this browser’s data and retry before editing.';actions.append(button('Retry moving changes',true,()=>store.retryImport()));}
else if(view.mode==='upgrade')text.textContent='Restart the Heartbeat helper to save changes. Keep this browser’s data.';
else if(view.mode==='unreachable')text.textContent='Heartbeat isn’t responding. Start the helper again to keep making changes; nothing here is lost.';
else if(view.offer){tone='info';text.textContent=(view.offer.source==='file:'?'A copy opened from a file':'A copy opened from '+view.offer.source)+
' has '+notMoved(view.offer.count);
actions.append(button('Add changes',true,acceptOffer),button('Not now',false,()=>store.declineOffer()));}
else if(view.problem)text.textContent=view.problem;
else if(view.imported){const {added,kept,skipped,from}=view.imported;tone=skipped?'warn':'info';
text.textContent=[added?'Added '+plural(added,'change','changes')+(from==='browser'?' from this browser':'')+' to Heartbeat.':'',
kept?'Kept Heartbeat’s version of '+plural(kept,'change.','changes.'):'',
skipped?plural(skipped,'change remains','changes remain')+' in the other copy. Keep its browser data and try Move to Heartbeat again.':''
].filter(Boolean).join(' ')||'These changes are already in Heartbeat.';}
else{banner.hidden=true;return;}
if(view.mode==='connected'||view.moved!==null)actions.append(closeButton());
banner.dataset.tone=tone;banner.hidden=false;banner.append(text);if(actions.childElementCount)banner.append(actions);}
store=create({helperServed,source:here+' '+browserId,token:currentToken,shared,storage:raw,request,fetch:fetchJSON,
dispatch:(key,oldValue,newValue)=>{try{window.dispatchEvent(new StorageEvent('storage',{key,oldValue,newValue,url:location.href,storageArea:localStorage}));}catch(e){}},
render,schedule:(task,ms)=>setTimeout(task,ms),poll:2000,importVersion:${EDIT_STORE_IMPORT_VERSION},movedMarker:'heartbeat.editStore.moved.v1',
paths:{edits:${JSON.stringify(EDIT_STORE_PATH)},import:${JSON.stringify(EDIT_STORE_IMPORT_PATH)}}});
store.start();
const notify=()=>window.dispatchEvent(new Event('heartbeat-edit-store'));
window.heartbeatEditStore={mode:()=>store.view.mode,problem:()=>store.view.problem,token:currentToken,poll:store.poll};
proto.setItem=function(key,value){if(this!==localStorage||!shared(String(key)))return setItem.call(this,key,value);store.write(String(key),String(value));notify();};
proto.removeItem=function(key){if(this!==localStorage||!shared(String(key)))return removeItem.call(this,key);store.write(String(key),null);notify();};
window.addEventListener('storage',event=>{if(event.key===KEY||event.key===null)void store.poll();});
window.addEventListener('focus',()=>{void store.poll();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void store.poll();});
// A read-only copy hands its earlier changes to the helper's page in a new window; the owner confirms them there.
function offer(){const entries=store.legacyEntries(),target=window.open(HELPER+'/'+page+'#'+IMPORT,'_blank');
if(!target){const note=banner&&banner.querySelector('p');if(note)note.textContent='Allow pop-ups for this page, then try again.';return;}
const listen=event=>{if(event.origin!==HELPER||event.source!==target||!event.data)return;
if(event.data.kind==='heartbeat-edits-ready')target.postMessage({kind:'heartbeat-edits-offer',entries,source:here+' '+browserId},HELPER);
if(['heartbeat-edits-imported','heartbeat-edits-import-partial'].includes(event.data.kind)&&Array.isArray(event.data.skippedKeys)){
window.removeEventListener('message',listen);store.markMoved(entries,Number(event.data.added)||0,event.data.skippedKeys);}};
window.addEventListener('message',listen);}
function acceptOffer(){const result=store.acceptOffer();if(result&&reply){reply.source.postMessage({
kind:result.skipped?'heartbeat-edits-import-partial':'heartbeat-edits-imported',
added:result.added,skippedKeys:result.skippedKeys},reply.origin==='null'?'*':reply.origin);reply=null;}}
function requestOffer(){if(!wantsOffer||!window.opener)return;
wantsOffer=false;
history.replaceState(null,'',location.pathname+location.search+location.hash.replace(/[#&]heartbeat-import(?=&|$)/,'').replace(/^&/,'#'));
window.addEventListener('message',event=>{const data=event.data;
if(event.source!==window.opener||!data||data.kind!=='heartbeat-edits-offer'||!data.entries||typeof data.entries!=='object'||Array.isArray(data.entries))return;
const entries={};for(const [key,value] of Object.entries(data.entries))if(shared(key)&&typeof value==='string')entries[key]=value;
if(new TextEncoder().encode(JSON.stringify(entries)).length>MAX_OFFER)return;
const label=event.origin==='null'?'file:':event.origin;
if(typeof data.source!=='string'||data.source.length>512||!data.source.startsWith(label+' '))return;
reply={source:event.source,origin:event.origin};store.receiveOffer(label,data.source,entries);});
window.opener.postMessage({kind:'heartbeat-edits-ready'},'*');}
if(store.view.mode==='read-only'){
  const edits=['[data-workspace-edit]','#tag-batch :is(button,select)','#tag-batch-toggle','#tag-household button',
    '#tag-page [data-role]:is(button,input):not([data-role="look"])','#tag-card :is(button,input,select):not(#tag-prev,#tag-next)',
    '#tag-undo','#tag-toast-undo','#tag-unskip','#tag-keywords-input','#tag-keywords-save','#tag-draft-retirements','#tag-faith-backfill',
    '#tag-import','#connection-tag-editor :is(button,input,select)','#quick-tag :is(button,input,select):not(#quick-restart,#quick-stop)',
    '#link-undo','#link-confirm-exact','#link-undo-all','#link-linked .link-unlink','#link-rows :is([data-confirm],[data-reject],[data-skip],[data-none])',
    '[data-reach-out-done],[data-reach-out-snooze],[data-reach-out-exclude],[data-reach-out-business], [data-reach-out-restore],#reach-out-undo',
    '#connection-business,#connection-hide,#connection-same input,#connection-separate,#connection-undo,#hidden-list button,#combined-list button',
    '#tag-group-dialog :is(button,input,select):not(#tag-group-cancel),#confirm-probable-businesses,#import-business-choices'].join(',');
  const disable=()=>{for(const control of document.querySelectorAll(edits))if(!control.disabled)control.disabled=true;};
  new MutationObserver(disable).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
  const block=event=>{if(event.target.closest(edits)){event.stopImmediatePropagation();event.preventDefault();}};
  document.addEventListener('click',block,true);document.addEventListener('change',block,true);
  disable();
}
})();`;

const EDIT_STORE_STYLE = `.edit-store-banner{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2) var(--space-3);margin:0 0 var(--space-card);
padding:var(--space-3) var(--space-card);background:var(--warm-soft);border:1px solid #efd5b0;border-radius:var(--radius-panel);color:var(--text)}
.edit-store-banner[data-tone="info"]{background:var(--accent-soft);border-color:var(--accent-line)}
.edit-store-banner[hidden]{display:none}.edit-store-banner p{flex:1 1 260px;margin:0}
.edit-store-actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2)}
.edit-store-actions input{width:auto;flex:1 1 180px;min-width:0}
@media (max-width:899px){.edit-store-actions{width:100%}.edit-store-actions .ui-button{flex:1 1 auto;justify-content:center}}`;

export { createEditStoreClient, EDIT_STORE_SCRIPT, EDIT_STORE_STYLE };
export type { EditStoreEnvironment, EditStoreView };
