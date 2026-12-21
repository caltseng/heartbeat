import { QUICK_TAG_HASH, TRIAGE_SYNC_KEY, TRIAGE_SYNC_ORIGIN, TRIAGE_SYNC_TOKEN_HEADER, TRIAGE_SYNC_COLUMN_APPROVAL_HEADER,
  TRIAGE_SYNC_FRAGMENT, TRIAGE_SYNC_MAX_CHANGES, TRIAGE_SYNC_MAX_BODY_BYTES,
  TRIAGE_SYNC_DEBOUNCE_MS } from '../model/triage-sync-protocol.ts';

type SyncResult = { contactId: string; state: string; message: string; current?: unknown; requiresReview?: true;
  observedAt?: number; notWritten?: true; businessBlocked?: true; retryOnReconnect?: true; columnApproval?: string };
type SyncPause = 'not-sent' | 'unverified' | 'reconnect' | null;
interface SyncEnvironment {
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body?: string }) =>
    Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  schedule: (task: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  origin: string; header: string; approvalHeader: string; debounce: number; max: number; maxBytes: number;
  token: () => string | null;
  enabled?: () => boolean;
  target: { spreadsheetId: string; selectedTab: string };
  loadPaused: () => SyncPause;
  savePaused: (paused: SyncPause) => void;
  withSheetLock: (task: () => Promise<void>) => Promise<boolean>;
  // The triage page owns drafts: it builds each change set and applies results only to drafts it has not edited since.
  pending: (max: number, verifyOnly?: boolean) =>
    { body: { changes: { contactId: string; verifyOnly?: true }[] }; keys: Record<string, string> } | null;
  begin: (keys: Record<string, string>, readOnlyIds: string[]) => boolean;
  status: (ids: string[], state: string, message: string) => void;
  settle: (results: SyncResult[], keys: Record<string, string>) => void;
  banner: (kind: string, message: string) => void;
}

// Runs in triage.html (stringified into the page) and under Node tests with fake timers and a fake helper.
// Edits are debounced and sent in bounded batches, one request at a time; drafts change only through `settle`.
function createTriageSyncController(env: SyncEnvironment) {
  let timer: unknown = null, inflight = false, again = false, helper = 'unknown', backoff = 0, writes = false, showingPause = false;
  let refreshRequested = false;
  let column: { key: string; message: string; approved: boolean } | null = null;
  // Shorthand methods keep this serialized function independent of transform helpers.
  const { wait, headers, detect, flush, send, refreshStatus, finishFlight, slower, readyBanner, showPause, pause, retry,
    showHelperNotice, coordinationError, releaseUnwritten } = {
    wait(ms: number): void { if (timer !== null) env.cancel(timer); timer = env.schedule(() => { timer = null; void flush(); }, ms); },
    // An empty token means a paired same-origin page: the helper's cookie authenticates it, so no key header is sent.
    headers(): Record<string, string> { const token = env.token(); return token ? { [env.header]: token } : {}; },
    slower(): void { backoff = Math.min(60000, backoff ? backoff * 2 : 5000); wait(backoff); },
    readyBanner(): void {
      if (writes && column && !column.approved) { env.banner('column-approval', column.message); return; }
      env.banner(writes ? 'ready' : 'read-only', writes ? 'Sheet changes save automatically and are read back.' :
        'The helper can check the Sheet but cannot save changes. Drafts are kept in Heartbeat when connected.');
    },
    showPause(): boolean {
      const paused = env.loadPaused();
      if (paused === 'unverified') env.banner('unverified',
        'Sheet sync paused. A write may have applied. Check the Sheet and helper receipt before choosing Retry Sheet sync.');
      else if (paused === 'reconnect') env.banner('reconnect',
        'Sheet sync paused. No write started; Heartbeat will retry automatically.');
      else if (paused) env.banner('not-sent', 'Sheet sync paused. Nothing was written. Check the draft status before choosing Retry.');
      if (paused) showingPause = true;
      return paused !== null;
    },
    pause(reason: Exclude<SyncPause, null>): void {
      env.savePaused(reason);
      if (timer !== null) { env.cancel(timer); timer = null; }
      again = false;
      showPause();
    },
    coordinationError(): void {
      env.banner('absent', 'Could not coordinate Sheet saving across tabs. Nothing new was sent.');
    },
    releaseUnwritten(ids: string[], keys: Record<string, string> | null, message: string): void {
      if (keys) env.settle(ids.map(contactId => ({ contactId, state: 'retry', notWritten: true, message })), keys);
    },
    async retry(): Promise<void> {
      if (inflight) return;
      try {
        // Only an explicit retry holding the Sheet lock may clear a pause left by a different tab.
        await env.withSheetLock(async () => {
          if (env.loadPaused() !== null) env.savePaused(null);
          else if (!showingPause && helper === 'ready' && writes) return;
          helper = 'unknown'; backoff = 0;
          wait(0);
        });
      } catch { coordinationError(); }
    },
    showHelperNotice(token: string | null, kind: string, message: string): string {
      if (token !== env.token()) return helper;
      helper = kind;
      if (!showPause()) env.banner(kind, message);
      return helper;
    },
    async detect(quiet = false): Promise<string> {
      const token = env.token();
      if (token === null) return showHelperNotice(token, 'token',
        'Connect to the Sheet helper to save your drafts to the Sheet.');
      try {
        const response = await env.fetch(env.origin + '/v1/status', { method: 'GET', headers: headers() });
        if (response.status === 401) {
          return showHelperNotice(token, 'token', token ? 'The Sheet helper restarted. Open its new link or paste its key.' :
            'This browser isn\u2019t connected to the Sheet helper yet. Run its pair command and open the link it shows.');
        }
        if (response.status >= 500) throw new Error('Sheet helper unavailable');
        const value = response.ok ? await response.json() as { kind?: string; spreadsheetId?: string; selectedTab?: string; writes?: boolean } : null;
        if (!value || value.kind !== 'heartbeat-triage-sync' || value.spreadsheetId !== env.target.spreadsheetId ||
          value.selectedTab !== env.target.selectedTab) {
          return showHelperNotice(token, 'other',
            'The running Sheet helper is set up for a different Sheet or tab. Nothing was sent.');
        }
        if (token !== env.token()) return helper;
        const alreadyReady = helper === 'ready' && writes === (value.writes === true);
        helper = 'ready';
        writes = value.writes === true;
        if (!showPause() && (!quiet || !alreadyReady)) readyBanner();
      } catch {
        return showHelperNotice(token, 'absent',
          'The Sheet helper is not responding. Heartbeat will check again automatically.');
      }
      return helper;
    },
    finishFlight(): void {
      inflight = false;
      if (again) { again = false; wait(0); }
      if (refreshRequested) { refreshRequested = false; void refreshStatus(); }
    },
    async refreshStatus(start = false): Promise<void> {
      if (inflight) { refreshRequested = true; return; }
      inflight = true;
      try {
        if (showPause()) { if (env.loadPaused() === 'reconnect') wait(0); return; }
        await detect();
        if (start && !showPause()) wait(0);
      } catch {
        coordinationError();
      } finally {
        finishFlight();
      }
    },
    async flush(): Promise<void> {
      if (inflight) { again = true; return; }
      inflight = true;
      try {
        if (showPause() && env.loadPaused() !== 'reconnect') return;
        if (env.enabled?.() === false) return;
        if (!await env.withSheetLock(send)) wait(env.debounce);
      } catch {
        coordinationError();
      } finally {
        finishFlight();
      }
    },
    async send(): Promise<void> {
      let detected = false;
      if (env.loadPaused() === 'reconnect') {
        if (await detect() !== 'ready' || !writes) { slower(); return; }
        if (env.loadPaused() !== 'reconnect') return;
        env.savePaused(null);
        detected = true;
      }
      if (showPause()) return;
      let next = env.pending(env.max);
      if (showingPause) {
        showingPause = false;
        if (helper === 'ready') readyBanner();
        else if (!next) await detect();
      }
      if (!next) {
        if (column) { column = null; if (helper === 'ready') readyBanner(); }
        return;
      }
      if (column && !column.approved) return;
      let ids = next.body.changes.map(change => change.contactId);
      let sentWrite = false;
      let startedKeys: Record<string, string> | null = null;
      try {
        if (!detected) {
          if (await detect(true) !== 'ready') {
            env.status(ids, 'pending', helper === 'absent' ? 'Pending: the Sheet helper is not running' : 'Pending: Sheet saving is not connected');
            // Keep checking quietly so drafts save soon after the helper starts.
            if (helper === 'absent') wait(15000);
            return;
          }
          // Business choices and drafts can change while helper detection is in progress.
          next = env.pending(env.max, !writes);
          if (!next) {
            if (!writes) slower();
            return;
          }
        }
        if (showPause()) return;
        const encoder = new TextEncoder();
        const { changes } = next.body;
        const available = env.maxBytes - encoder.encode(JSON.stringify({ ...next.body, changes: [] })).byteLength;
        let used = 0, more = changes.length >= env.max;
        const batch: typeof changes = [];
        for (const change of changes) {
          const bytes = encoder.encode(JSON.stringify(change)).byteLength;
          if (bytes > available) {
            env.status([change.contactId], 'pending', 'This draft exceeds the Sheet helper request limit.');
            continue;
          }
          const cost = bytes + (batch.length ? 1 : 0);
          if (used + cost > available) { more = true; break; }
          used += cost;
          batch.push(change);
        }
        if (!batch.length) return;
        ids = batch.map(change => change.contactId);
        const keys = Object.fromEntries(ids.map(id => [id, next.keys[id]]));
        const readOnlyIds = batch.filter(change => change.verifyOnly).map(change => change.contactId);
        const mayWrite = writes && readOnlyIds.length < ids.length;
        if (mayWrite) {
          try { env.savePaused('unverified'); }
          catch { coordinationError(); return; }
        }
        if (!env.begin(keys, readOnlyIds)) {
          if (mayWrite) env.savePaused(null);
          return;
        }
        startedKeys = keys;
        sentWrite = mayWrite;
        env.status(ids, mayWrite ? 'waiting-for-approval' : 'saving', mayWrite ? 'Saving' : 'Checking Sheet');
        if (mayWrite) env.banner('waiting-for-approval', 'Saving to your Sheet.');
        const approval = column?.approved && mayWrite ? { [env.approvalHeader]: column.key } : {};
        column = null;
        const response = await env.fetch(env.origin + '/v1/changes', { method: 'POST',
          headers: { 'content-type': 'application/json', ...headers(), ...approval }, body: JSON.stringify({ ...next.body, changes: batch }) });
        if (response.status === 401) {
          env.settle(ids.map(contactId => ({ contactId, state: 'pending', notWritten: true, message: 'Sheet saving is not connected' })), keys);
          if (sentWrite) env.savePaused(null);
          helper = 'unknown'; await detect(); return;
        }
        if (response.status === 413) {
          env.settle(ids.map(contactId => ({ contactId, state: 'pending', notWritten: true,
            message: 'The Sheet helper rejected this batch as too large.' })), keys);
          if (sentWrite) env.savePaused(null);
          readyBanner();
          return;
        }
        const value = response.ok ? await response.json() as { results?: SyncResult[] } : null;
        const results = value && Array.isArray(value.results) ? value.results : null;
        if (!results || results.length !== ids.length || new Set(results.map(result => result?.contactId)).size !== ids.length ||
          results.some(result => !result || !Object.hasOwn(keys, result.contactId) || typeof result.message !== 'string' ||
            !['saved', 'pending', 'conflict', 'retry', 'not-sent', 'next-batch'].includes(result.state))) {
          if (sentWrite) throw new Error('Write response could not be verified');
          releaseUnwritten(ids, startedKeys, 'Could not check the Sheet; retrying.'); slower(); return;
        }
        env.settle(results, keys);
        if (results.some(result => result.requiresReview === true)) { pause('unverified'); return; }
        const notSent = results.filter(result => result.state === 'not-sent');
        if (notSent.length) {
          const offer = notSent[0];
          if (offer.columnApproval && /^[\w-]{43}$/.test(offer.columnApproval) &&
            notSent.every(result => result.notWritten === true && result.columnApproval === offer.columnApproval)) {
            if (sentWrite) env.savePaused(null);
            column = { key: offer.columnApproval, message: offer.message, approved: false };
            readyBanner();
            return;
          }
          const safe = notSent.every(result => result.notWritten === true && result.retryOnReconnect === true);
          pause(safe ? 'reconnect' : 'not-sent');
          if (safe) { helper = 'unknown'; slower(); }
          return;
        }
        if (sentWrite) env.savePaused(null);
        readyBanner();
        if (results.some(result => result.state === 'retry')) slower();
        else if (results.some(result => result.state === 'next-batch') ||
          more && results.some(result => result.state === 'saved' || result.state === 'conflict')) {
          backoff = 0;
          again = true;
        } else if (!writes) slower();
        else backoff = 0;
      } catch {
        helper = 'absent';
        if (sentWrite) {
          env.status(ids, 'unverified', 'Conflict: the write could not be verified; check the Sheet and helper receipt.');
          pause('unverified');
          return;
        }
        releaseUnwritten(ids, startedKeys, 'The helper connection was interrupted while checking the Sheet.');
        env.banner('absent', 'The Sheet helper stopped. Heartbeat will check again automatically.');
        wait(15000);
      }
    }
  };
  return {
    changed() { try { if (!inflight && showPause() && env.loadPaused() !== 'reconnect') return; backoff = 0; wait(env.debounce); } catch { coordinationError(); } },
    reconnect() { helper = 'unknown'; backoff = 0; wait(0); },
    approveColumn() { if (column && !column.approved) { column.approved = true; wait(0); } },
    retry, refreshStatus,
    start() { void refreshStatus(true); },
    flush, state() { return helper; }
  };
}
const TRIAGE_SYNC_SCRIPT = `
(()=>{
const bridge=window.heartbeatTriageSyncBridge;if(!bridge||!document.getElementById('tag-sync-banner'))return;
const store=window.heartbeatEditStore;
if(store&&(store.mode()==='read-only'||document.body.dataset.workspacePage!=='triage'))return;
const KEY=${JSON.stringify(TRIAGE_SYNC_KEY)},FRAGMENT=${JSON.stringify(TRIAGE_SYNC_FRAGMENT)},quick=${JSON.stringify(QUICK_TAG_HASH)};
const create=${createTriageSyncController.toString()};
const $=id=>document.getElementById(id);
const panel=$('tag-sync-banner');
const mode=document.querySelector('[data-tag-sheet-mode]');
const sidebar=mode&&document.querySelector('.app-sheet-status > span');
const summaryLabels={ready:'Sheet saving on','read-only':'Sheet saving off','waiting-for-approval':'Saving to Sheet',
'column-approval':'Column approval needed','not-sent':'Sheet saving paused',unverified:'Sheet saving paused',reconnect:'Sheet saving paused'};
function banner(kind,message){
panel.hidden=false;panel.dataset.state=kind;$('tag-sync-message').textContent=message;
const label=summaryLabels[kind]||'Using saved Sheet';
if(mode&&mode.textContent!==label)mode.textContent=label;
if(sidebar&&!window.heartbeatSaving&&sidebar.textContent!==label)sidebar.textContent=label;
window.heartbeatSaving?.sheetState(kind,null,message);
$('tag-sync-approve').hidden=kind!=='column-approval'||!!window.heartbeatSaving;
const setup=!Object.hasOwn(summaryLabels,kind),retry=$('tag-sync-retry'),focused=document.activeElement;
$('tag-sync-start').hidden=!setup;
retry.hidden=!['not-sent','unverified','reconnect'].includes(kind);
if(!mode)return;
const credentials=$('tag-sync-credentials'),keySummary=$('tag-sync-key-summary'),waiting=kind==='waiting-for-approval';
const mainSummary=panel.closest('details').querySelector('summary');
if(keySummary.hidden!==setup||waiting)credentials.open=setup;
credentials.hidden=waiting;keySummary.hidden=setup;
if(setup&&focused===keySummary)$('tag-sync-key').focus();
else if(retry.hidden&&focused===retry)mainSummary.focus();
else if(credentials.contains(focused)&&!credentials.open)(waiting?mainSummary:retry.hidden?keySummary:retry).focus();
}
const PAUSE=KEY+'.paused.'+JSON.stringify([bridge.target.spreadsheetId,bridge.target.selectedTab]);
let token=null;
if(!store)try{const match=new RegExp('[#&]'+FRAGMENT+'=([A-Za-z0-9_-]{20,})').exec(location.hash);
if(match){token=match[1];
history.replaceState(null,'',location.pathname+location.search+(location.hash.startsWith(quick+'&')?quick:''));
localStorage.setItem(KEY,token);}
else token=localStorage.getItem(KEY);}catch(e){}
const locks=window.navigator?.locks,lockName='heartbeat.triageSync:'+JSON.stringify(bridge.target);
const helperPage=location.origin===${JSON.stringify(TRIAGE_SYNC_ORIGIN)};
const controller=create({fetch:(url,init)=>fetch(url,Object.assign({mode:'cors',credentials:store||helperPage?'same-origin':'omit',cache:'no-store'},init)),
schedule:(task,ms)=>setTimeout(task,ms),cancel:handle=>clearTimeout(handle),origin:store?location.origin:
  location.protocol==='http:'&&location.hostname==='127.0.0.1'?location.origin:${JSON.stringify(TRIAGE_SYNC_ORIGIN)},
header:${JSON.stringify(TRIAGE_SYNC_TOKEN_HEADER)},approvalHeader:${JSON.stringify(TRIAGE_SYNC_COLUMN_APPROVAL_HEADER)},debounce:${TRIAGE_SYNC_DEBOUNCE_MS},
max:${TRIAGE_SYNC_MAX_CHANGES},maxBytes:${TRIAGE_SYNC_MAX_BODY_BYTES},token:()=>store?
  (store.token()??(store.mode()==='connected'?'':null)):token??(helperPage?'':null),
enabled:()=>!store||store.mode()==='connected',
target:bridge.target,loadPaused:()=>{const pause=localStorage.getItem(PAUSE);
return pause==='1'?'not-sent':pause==='unverified'||pause==='reconnect'?pause:null;},
savePaused:paused=>{if(paused)localStorage.setItem(PAUSE,paused==='not-sent'?'1':paused);else localStorage.removeItem(PAUSE);},
pending:(max,verifyOnly)=>bridge.pending(max,verifyOnly),begin:(keys,readOnlyIds)=>bridge.begin(keys,readOnlyIds),status:(ids,state,message)=>bridge.status(ids,state,message),
withSheetLock:task=>locks.request(lockName,{ifAvailable:true},async lock=>{if(!lock)return false;await task();return true;}),
settle:(results,keys)=>bridge.settle(results,keys),banner});
if(!locks){banner('absent','This browser cannot coordinate Sheet saving across tabs. Download drafts for manual review.');return;}
// Store-backed pages pair through the edit store. Elsewhere banner() reveals the key only once the helper needs it.
if(store)$('tag-sync-connect').closest('details').hidden=true;
window.heartbeatSheetSync=()=>controller.retry();
window.heartbeatApproveColumn=()=>controller.approveColumn();
$('tag-sync-approve').addEventListener('click',window.heartbeatApproveColumn);
$('tag-sync-retry').addEventListener('click',()=>{void controller.retry();});
$('tag-sync-connect').addEventListener('click',()=>{const value=$('tag-sync-key').value.trim();
if(!/^[A-Za-z0-9_-]{20,}$/.test(value)){$('tag-sync-message').textContent='That is not a Sheet helper key.';return;}
token=value;$('tag-sync-key').value='';try{localStorage.setItem(KEY,token);}catch(e){}controller.reconnect();});
bridge.subscribe(()=>controller.changed());
window.addEventListener('focus',()=>{if(mode)void controller.refreshStatus();});
window.addEventListener('storage',event=>{
if(event.key===PAUSE)void controller.flush();
if(!store&&event.key===KEY){token=localStorage.getItem(KEY);controller.reconnect();}
});
let storeMode=store?.mode(),storeToken=store?.token();
window.addEventListener('heartbeat-edit-store',()=>{
const next=store?.mode(),key=store?.token();
if(next==='connected'&&(storeMode!==next||storeToken!==key))controller.reconnect();
storeMode=next;storeToken=key;
});
controller.start();
})();
`;

export { createTriageSyncController, TRIAGE_SYNC_SCRIPT };
export type { SyncEnvironment, SyncPause, SyncResult };
