import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { findBrowser } from '../../../scripts/fixtures.ts';
import { tempFolder } from '../dev/fixtures.ts';
import { TRIAGE_SYNC_KEY, TRIAGE_SYNC_PAGES } from '../model/triage-sync-protocol.ts';
import { projectPreviewSheet } from '../model/preview-sheet.ts';
import { renderTriagePage, renderWorkspace } from '../preview/contact-dashboard.ts';
import { openEditStore } from './edit-store.ts';
import { createHelperSession, mintPairingCode } from './helper-auth.ts';
import { fakeSheet, ID, NOW, SECRETS, STATUS, TAB } from './triage-sync-fixture.ts';

test('paired Sources shows pauses, resumes saving and offers to add a missing Christian column', {
  skip: process.env.HEARTBEAT_RUN_QUARANTINED !== '1' &&
    'quarantined: Phalanx item a520eac4576347ec9ce931774ba1ee21--quarantine-and-fix-flaky-test-paired-sou'
}, async t => {
  assert.ok(findBrowser(), 'Chromium is required for quarantine evidence');
  const folder = fs.realpathSync.native(tempFolder(t, 'heartbeat-triage-sources-synthetic-'));
  for (const page of TRIAGE_SYNC_PAGES) fs.writeFileSync(path.join(folder, page), `<!doctype html><title>${page}</title>`);
  const triageFile = path.join(folder, 'triage.html');
  const edits = openEditStore(path.join(folder, 'synthetic-edits.jsonl'));
  const { helper, values, writes } = fakeSheet({ triageFile, edits, missingStatusColumn: true,
    session: createHelperSession(SECRETS, () => Date.parse(NOW)) });
  const port = await helper.listen();
  try {
    const origin = `http://127.0.0.1:${port}`;
    const snapshot = projectPreviewSheet(Buffer.from(JSON.stringify({ schemaVersion: 1, dataClass: 'private', kind: 'google-sheets-contacts',
      spreadsheetId: ID, selectedTab: TAB, retrievedAt: NOW, asOf: null, tabs: [{ title: TAB, values }] })), 'private', NOW);
    fs.writeFileSync(triageFile, renderTriagePage({ snapshot, observations: null }));
    fs.writeFileSync(path.join(folder, 'sources.html'), renderWorkspace({ snapshot, observations: null, suggestions: [] }).sources);
    await withBrowser(async browser => {
      await openPage(browser, `${origin}/pair?code=${mintPairingCode(SECRETS, Date.parse(NOW))}`, 900, 800);
      const page = await openPage(browser, `${origin}/sources.html`, 900, 800);
      const run = async (expression: string) => {
        const reply = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, page.sessionId);
        assert.equal(reply.exceptionDetails, undefined, JSON.stringify(reply.exceptionDetails));
        return reply.result?.value;
      };
      const pauseKey = JSON.stringify(TRIAGE_SYNC_KEY + '.paused.' + JSON.stringify([ID, TAB]));
      const save = (id: string, base: string[], tags: string[], retry = false) => run(`(async()=>{
        const key=${JSON.stringify('heartbeat.friendshipTagDraft.v1:' + JSON.stringify([ID, TAB, id]))};
        const label=document.getElementById('workspace-save-label');
        const retry=document.getElementById('workspace-save-retry');
        localStorage.setItem(key,JSON.stringify({base:${JSON.stringify(base)},tags:${JSON.stringify(tags)},editedAt:new Date().toISOString()}));
        const pending=label.textContent;
        const end=Date.now()+9000;
        if(${retry}){
          while(retry.hidden&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,25));
          const warning=document.getElementById('workspace-save-warning');
          if(retry.hidden||label.textContent!=='1 change not saved'||warning.hidden||
            !warning.textContent.includes('Changes may already be in the Sheet')||localStorage.getItem(key)===null)
            throw new Error('Sources did not expose the paused draft: '+label.textContent);
          retry.click();
        }
        while(Date.now()<end){
          if(localStorage.getItem(key)===null&&label.textContent==='All changes saved')
            return {pending,savedOn:location.pathname};
          await new Promise(resolve=>setTimeout(resolve,25));
        }
        throw new Error('Sheet did not confirm the change: '+label.textContent);
      })()`);
      assert.equal(await run("document.getElementById('workspace-save-label').textContent"), 'All changes saved');
      await run(`localStorage.setItem(${pauseKey},'unverified')`);
      const confirmed = { pending: '1 change not saved', savedOn: '/sources.html' };
      assert.deepEqual(await save('contact-a', [], ['Work'], true), confirmed);
      await run(`localStorage.setItem(${pauseKey},'reconnect')`);
      assert.deepEqual(await save('contact-b', ['Choir'], ['Garden']), confirmed);
      assert.deepEqual(writes.map(batch => batch.map(cell => cell.values[0][0])), [['["Work"]'], ['["Garden"]']]);
      const faithKey = JSON.stringify('heartbeat.friendshipStatusDraft.v1:' + JSON.stringify([ID, TAB, 'contact-a']));
      assert.equal(await run(`(async()=>{
        localStorage.setItem(${faithKey},JSON.stringify({faith:{before:false,after:true},editedAt:new Date().toISOString()}));
        const control=document.getElementById('workspace-save-approve'),end=Date.now()+9000;
        while(control.hidden&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,25));
        if(control.hidden)throw Error('Missing column approval on Sources');
        return document.getElementById('workspace-save-label').textContent;
      })()`), '1 change not saved');
      assert.equal(values[0][STATUS], undefined, 'merely showing the approval does not write a column');
      await run(`(async()=>{
        document.getElementById('workspace-save-approve').click();
        const end=Date.now()+9000;
        const label=document.getElementById('workspace-save-label');
        // Sources can repaint after the iframe clears the shared draft.
        while(Date.now()<end){
          if(localStorage.getItem(${faithKey})===null&&label.textContent==='All changes saved')return;
          await new Promise(resolve=>setTimeout(resolve,25));
        }
        throw new Error('Sources did not confirm the Christian status save: '+label.textContent);
      })()`);
      assert.deepEqual([values[0][STATUS], values[1][STATUS]], ['christian_status', true]);
    });
  } finally { await helper.close(); }
});
