import { TRIAGE_SYNC_ORIGIN, TRIAGE_SYNC_TOKEN_HEADER, TRIAGE_SYNC_FRAGMENT, TRIAGE_SYNC_MAX_CHANGES,
  TRIAGE_SYNC_DEBOUNCE_MS } from '../model/triage-sync-protocol.ts';

type SyncResult = { contactId: string; state: string; message: string; current?: unknown; requiresReview?: true };
type SyncPause = 'not-sent' | 'unverified' | null;
interface SyncEnvironment {
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body?: string }) =>
    Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  schedule: (task: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  origin: string; header: string; debounce: number; max: number;
  token: () => string | null;
  target: { spreadsheetId: string; selectedTab: string };
  loadPaused: () => SyncPause;
  savePaused: (paused: SyncPause) => void;
  // The triage page owns drafts: it builds each change set and applies results only to drafts it has not edited since.
  pending: (max: number) => { body: { changes: { contactId: string }[] }; keys: Record<string, string> } | null;
  status: (ids: string[], state: string, message: string) => void;
  settle: (results: SyncResult[], keys: Record<string, string>) => void;
  banner: (kind: string, message: string) => void;
}

// Runs in triage.html (stringified into the page) and under Node tests with fake timers and a fake helper.
// Edits are debounced and sent in bounded batches, one request at a time; drafts change only through `settle`.
function createTriageSyncController(env: SyncEnvironment) {
  let timer: unknown = null, inflight = false, again = false, helper = 'unknown', backoff = 0, writes = false, paused = env.loadPaused();
  // Shorthand methods keep this serialized function independent of transform helpers.
  const { wait, headers, detect, flush, slower, readyBanner, pauseBanner, pause } = {
    wait(ms: number): void { if (timer !== null) env.cancel(timer); timer = env.schedule(() => { timer = null; void flush(); }, ms); },
    headers(): Record<string, string> { return { [env.header]: env.token() ?? '' }; },
    slower(): void { backoff = Math.min(60000, backoff ? backoff * 2 : 5000); wait(backoff); },
    readyBanner(): void {
      env.banner(writes ? 'ready' : 'read-only', writes ? 'Sheet changes are batched for approval in the helper terminal.' :
        'The Sheet helper checks each change, but Sheet writes are turned off. Drafts stay in this browser.');
    },
    pauseBanner(): void {
      if (paused === 'unverified') env.banner('unverified',
        'Sheet sync paused. A write may have applied. Check the Sheet and helper receipt before choosing Retry Sheet sync.');
      else env.banner('not-sent', 'Sheet sync paused. Drafts stay here; choose Retry Sheet sync to try again.');
    },
    pause(reason: Exclude<SyncPause, null>): void {
      paused = reason;
      env.savePaused(reason);
      pauseBanner();
    },
    async detect(): Promise<string> {
      if (!env.token()) {
        helper = 'token';
        env.banner('token', 'Sheet saving is not connected. Start the Sheet helper and open triage from the link it prints.');
        return helper;
      }
      try {
        const response = await env.fetch(env.origin + '/v1/status', { method: 'GET', headers: headers() });
        if (response.status === 401) {
          helper = 'token';
          env.banner('token', 'The Sheet helper restarted. Open triage from the new link it printed, or paste its key.');
          return helper;
        }
        const value = response.ok ? await response.json() as { kind?: string; spreadsheetId?: string; selectedTab?: string; writes?: boolean } : null;
        if (!value || value.kind !== 'heartbeat-triage-sync' || value.spreadsheetId !== env.target.spreadsheetId ||
          value.selectedTab !== env.target.selectedTab) {
          helper = 'other';
          env.banner('other', 'The running Sheet helper is set up for a different Sheet or tab. Drafts stay in this browser.');
          return helper;
        }
        helper = 'ready';
        writes = value.writes === true;
        readyBanner();
      } catch {
        helper = 'absent';
        env.banner('absent', 'The Sheet helper is not running. Your drafts are safe in this browser and save once it starts.');
      }
      return helper;
    },
    async flush(): Promise<void> {
      if (paused) return;
      if (inflight) { again = true; return; }
      let next = env.pending(env.max);
      if (!next) return;
      inflight = true;
      let ids = next.body.changes.map(change => change.contactId);
      let sentWrite = false;
      try {
        if (helper !== 'ready') {
          if (await detect() !== 'ready') {
            env.status(ids, 'pending', helper === 'absent' ? 'Pending: the Sheet helper is not running' : 'Pending: Sheet saving is not connected');
            // Keep checking quietly so drafts save soon after the helper starts.
            if (helper === 'absent') wait(15000);
            return;
          }
          next = env.pending(env.max);
          if (!next) return;
          ids = next.body.changes.map(change => change.contactId);
        }
        env.status(ids, writes ? 'waiting-for-approval' : 'saving', writes ? 'Waiting for approval' : 'Checking Sheet');
        if (writes) {
          env.banner('waiting-for-approval', 'Waiting for approval. If prompted, answer in the Sheet helper terminal.');
          env.savePaused('unverified');
          sentWrite = true;
        }
        const response = await env.fetch(env.origin + '/v1/changes', { method: 'POST',
          headers: { 'content-type': 'application/json', ...headers() }, body: JSON.stringify(next.body) });
        if (response.status === 401) {
          if (sentWrite) env.savePaused(null);
          sentWrite = false;
          helper = 'unknown'; await detect(); env.status(ids, 'pending', 'Pending: Sheet saving is not connected'); return;
        }
        const value = response.ok ? await response.json() as { results?: SyncResult[] } : null;
        const results = value && Array.isArray(value.results) ? value.results : null;
        if (!results) {
          if (sentWrite) throw new Error('Write response could not be verified');
          readyBanner(); env.status(ids, 'retry', 'Saving: retrying after a helper error'); slower(); return;
        }
        env.settle(results, next.keys);
        if (results.some(result => result.requiresReview === true)) { pause('unverified'); return; }
        if (results.some(result => result.state === 'not-sent')) {
          pause('not-sent');
          return;
        }
        if (sentWrite) env.savePaused(null);
        readyBanner();
        if (results.some(result => result.state === 'retry')) slower();
        else { backoff = 0; if (ids.length >= env.max || results.some(result => result.state === 'next-batch')) again = true; }
      } catch {
        helper = 'absent';
        if (sentWrite) {
          env.status(ids, 'unverified', 'Conflict: the write could not be verified; check the Sheet and helper receipt.');
          pause('unverified');
          return;
        }
        env.banner('absent', 'The Sheet helper stopped. Your drafts are safe in this browser and save once it starts again.');
        env.status(ids, 'pending', 'Pending: the Sheet helper is not running');
        wait(15000);
      } finally {
        inflight = false;
        if (again) { again = false; if (!paused) wait(0); }
      }
    }
  };
  return {
    changed() { if (!paused) { backoff = 0; wait(env.debounce); } },
    reconnect() { helper = 'unknown'; backoff = 0; if (paused) pauseBanner(); else wait(0); },
    retry() { paused = null; env.savePaused(null); helper = 'unknown'; backoff = 0; wait(0); },
    start() { if (paused) pauseBanner(); else void detect().then(() => wait(0)); },
    flush, state() { return helper; }
  };
}
const TRIAGE_SYNC_SCRIPT = `
(()=>{
const bridge=window.heartbeatTriageSyncBridge;if(!bridge||!document.getElementById('tag-sync-banner'))return;
const KEY='heartbeat.triageSync.v1',FRAGMENT=${JSON.stringify(TRIAGE_SYNC_FRAGMENT)};
const create=${createTriageSyncController.toString()};
const $=id=>document.getElementById(id);
const PAUSE=KEY+'.paused.'+JSON.stringify([bridge.target.spreadsheetId,bridge.target.selectedTab]);
let token=null;
try{const match=new RegExp('[#&]'+FRAGMENT+'=([A-Za-z0-9_-]{20,})').exec(location.hash);
if(match){token=match[1];localStorage.setItem(KEY,token);history.replaceState(null,'',location.pathname+location.search);}
else token=localStorage.getItem(KEY);}catch(e){}
const controller=create({fetch:(url,init)=>fetch(url,Object.assign({mode:'cors',credentials:'omit',cache:'no-store'},init)),
schedule:(task,ms)=>setTimeout(task,ms),cancel:handle=>clearTimeout(handle),origin:${JSON.stringify(TRIAGE_SYNC_ORIGIN)},
header:${JSON.stringify(TRIAGE_SYNC_TOKEN_HEADER)},debounce:${TRIAGE_SYNC_DEBOUNCE_MS},max:${TRIAGE_SYNC_MAX_CHANGES},token:()=>token,
target:bridge.target,loadPaused:()=>{try{const pause=localStorage.getItem(PAUSE);
return pause==='1'?'not-sent':pause==='unverified'?pause:null;}catch{return null;}},
savePaused:paused=>{try{if(paused)localStorage.setItem(PAUSE,paused==='not-sent'?'1':paused);else localStorage.removeItem(PAUSE);}catch{}},
pending:max=>bridge.pending(max),status:(ids,state,message)=>bridge.status(ids,state,message),
settle:(results,keys)=>bridge.settle(results,keys),
banner:(kind,message)=>{$('tag-sync-banner').hidden=false;$('tag-sync-banner').dataset.state=kind;$('tag-sync-message').textContent=message;
$('tag-sync-start').hidden=['ready','read-only','waiting-for-approval','not-sent','unverified'].includes(kind);
$('tag-sync-retry').hidden=kind!=='not-sent'&&kind!=='unverified';}});
$('tag-sync-retry').addEventListener('click',()=>controller.retry());
$('tag-sync-connect').addEventListener('click',()=>{const value=$('tag-sync-key').value.trim();
if(!/^[A-Za-z0-9_-]{20,}$/.test(value)){$('tag-sync-message').textContent='That is not a Sheet helper key.';return;}
token=value;$('tag-sync-key').value='';try{localStorage.setItem(KEY,token);}catch(e){}controller.reconnect();});
bridge.subscribe(()=>controller.changed());
controller.start();
})();
`;

export { createTriageSyncController, TRIAGE_SYNC_SCRIPT };
export type { SyncEnvironment, SyncPause, SyncResult };
