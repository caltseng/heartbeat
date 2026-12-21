import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { TRIAGE_SYNC_KEY, TRIAGE_SYNC_ORIGIN } from '../src/contacts/model/triage-sync-protocol.ts';
import { BUSINESS_CONFLICT_MESSAGE } from '../src/contacts/sheet/triage-sync.ts';
import { fictionalReachOutClock, fictionalReviewVariant, openPage, withBrowser, withFictionalPreview, workspacePages } from './docs-screenshots.ts';
import { findBrowser } from './fixtures.ts';

const checkCopy = String.raw`(() => {
  const banned = /\b(?:(?:in|from) this browser|browser storage|rebuild(?:s|ing)?|import(?:s|ed|ing)?|export(?:s|ed|ing)?|decision files?|snapshots?|draft scope|local copy|saved locally|read-back|helper key|choose Done to finalize|marking a reach-out updates|observation updated|not in the new observation)\b/i;
  const problems = new Set();
  if (document.body.dataset.workspacePage === 'sources') return [];
  function check(value) {
    const text = value?.replace(/\s+/g, ' ').trim();
    if (text && banned.test(text)) problems.add(text);
  }
  function walk(root) {
    for (const child of root.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) check(child.textContent);
      if (child.nodeType !== Node.ELEMENT_NODE || child.matches('script, style')) continue;
      for (const attr of ['aria-label', 'aria-description', 'aria-valuetext', 'alt', 'title', 'placeholder'])
        check(child.getAttribute(attr));
      if (child.matches('input[type=button], input[type=submit]')) check(child.value);
      if (child.matches('p, h1, h2, h3, h4, summary, button, label, small') && !child.querySelector('script, style'))
        check(child.textContent);
      walk(child instanceof HTMLTemplateElement ? child.content : child);
    }
  }
  check(document.title);
  walk(document.body);
  return [...problems];
})()`;

const checkControls = `(() => {
  const controls = 'button, a[href], input:not([type=hidden]), select, textarea, summary,' +
    ' [role=button], [role=option], [role=checkbox], [role=switch], [role=tab], [role=combobox], [role=slider]';
  const shared = '.ui-button, .ui-icon-button, .ui-chip, .ui-toggle, .ui-row,' +
    ' .ui-input, .ui-select, .ui-check, .ui-file, .ui-disclosure, .ui-link';
  // Graphiti owns these camera-relative controls and its optional observation/date pickers.
  // Heartbeat's map toolbar and filters are not exempt.
  const vendor = '#connections-map :is(button.gn-group-focus, button.gn-member, button.gn-member-page,' +
    ' .gn-chooser > select, .gn-time > input[type=range])';
  function missing(root) {
    return [...root.querySelectorAll(controls)].filter(node => !node.matches(shared + ', ' + vendor))
      .map(node => node.outerHTML.split('>')[0])
      .concat(...[...root.querySelectorAll('template')].map(node => missing(node.content)));
  }
  return missing(document);
})()`;

// Data-driven geometry and colors pass through CSS custom properties; Graphiti positions its own chart marks.
const checkInlineStyles = `[...document.querySelectorAll('[style]')]
  .filter(node => !node.closest('#connections-map') &&
    [...node.style].some(property => !property.startsWith('--')))
  .map(node => node.outerHTML.split('>')[0])`;

const fictionalSheetConflict = `
  localStorage.setItem(${JSON.stringify(TRIAGE_SYNC_KEY)}, 'fictional-copy-test-key');
  window.fetch = async (url, options) => {
    const { target } = window.heartbeatTriageSyncBridge;
    if (url === ${JSON.stringify(TRIAGE_SYNC_ORIGIN + '/v1/status')})
      return Response.json({ kind: 'heartbeat-triage-sync', ...target, writes: true });
    if (url === ${JSON.stringify(TRIAGE_SYNC_ORIGIN + '/v1/changes')} && options.method === 'POST')
      return Response.json({ results: JSON.parse(options.body).changes.map(({ contactId }) =>
        ({ contactId, state: 'conflict', businessBlocked: true, message: ${JSON.stringify(BUSINESS_CONFLICT_MESSAGE)} })) });
    throw new Error('Unexpected request in the fictional Sheet helper.');
  };
`;

test('workspace copy stays plain across pages and after editing actions', async t => {
  if (!findBrowser() && !process.env.CI) { t.skip('No Chromium browser found.'); return; }
  await withFictionalPreview(preview => withBrowser(async browser => {
    const failures: string[] = [];
    const linkedFile = 'copy-test-linked.html';
    const linked = fictionalReviewVariant(fs.readFileSync(preview(workspacePages['review-links']), 'utf8'), 'linked');
    fs.writeFileSync(preview(linkedFile), linked.html);
    for (const [name, file] of Object.entries({ ...workspacePages, linked: linkedFile, held: 'review-saved-links.html' })) {
      const hasReachOut = name === 'home' || name === 'reach-out';
      const { sessionId, targetId } = await openPage(browser, pathToFileURL(preview(file)).href, 1440, 900,
        { offline: true, init: name === 'tag' ? fictionalSheetConflict : hasReachOut ? fictionalReachOutClock : undefined });
      const evaluate = async (expression: string) => {
        const reply = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
        assert.equal(reply.exceptionDetails, undefined, `${name}: ${JSON.stringify(reply.exceptionDetails)}`);
        return reply.result.value;
      };
      const check = async (state: string) => {
        const problems = await evaluate(checkCopy);
        assert.ok(Array.isArray(problems), `${name} did not return copy results`);
        failures.push(...problems.map(text => `${name} (${state}): ${text}`));
        const controls = await evaluate(checkControls);
        assert.ok(Array.isArray(controls), `${name} did not return control results`);
        failures.push(...new Set(controls.map(control => `${name} (${state}) needs a shared control: ${control}`)));
        const styled = await evaluate(checkInlineStyles);
        assert.ok(Array.isArray(styled), `${name} did not return inline style results`);
        failures.push(...new Set(styled.map(node => `${name} (${state}) needs a shared class or custom property: ${node}`)));
      };
      await check('initial');
      if (hasReachOut) {
        assert.equal(await evaluate(`(() => {
          const button = document.querySelector('#reach-out-list [data-reach-out-done]');
          button?.click();
          return !!button && !document.getElementById('reach-out-undo').hidden &&
            !document.querySelector('#reach-out-save, #reach-out-save-status, #reach-out-backup');
        })()`), true, `${name}: Reach out should offer Undo, not a separate save action`);
        await check('reached out');
        await evaluate(`document.getElementById('reach-out-undo').click()`);
        await check('undone');
        if (name === 'home') {
          const results = await evaluate(`(() => {
            const data = JSON.parse(document.getElementById('reach-out-data').textContent);
            const person = data.candidates.flatMap(({ members }) => members).find(member =>
              window.heartbeatOpenWorkspacePerson(member.id) &&
              document.querySelector('.app-person-actions button[aria-label^="Mark reached out"]:not([hidden])') &&
              document.querySelector('.app-person-actions button[aria-label^="Exclude "]:not([hidden])'));
            if (!person) throw new Error('Missing fictional reach-out inspector');
            const actions = document.querySelector('.app-person-actions'), status = document.querySelector('.app-action-status');
            const mark = actions.querySelector('button[aria-label^="Mark reached out"]');
            const snooze = actions.querySelector('button[aria-label^="Snooze "]');
            const exclude = actions.querySelector('button[aria-label^="Exclude "]');
            const saved = () => Object.entries(localStorage).filter(([key]) =>
              key.startsWith(data.namespace) || window.heartbeatReachExclusions.ownsStorageKey(key));
            const before = JSON.stringify(saved());
            const get = Storage.prototype.getItem;
            Storage.prototype.getItem = function (key) {
              if (key.startsWith(data.namespace)) throw new Error('Fictional unreadable choice');
              return get.call(this, key);
            };
            mark.click(); const unreadableChoice = status.textContent;
            Storage.prototype.getItem = get;
            const bridge = window.heartbeatReachExclusions, all = bridge.all;
            bridge.all = () => { throw new Error('Fictional unreadable exclusion'); };
            snooze.click(); const unreadableSnooze = status.textContent;
            exclude.click(); const unreadableExclusion = status.textContent;
            bridge.all = all;
            const unchanged = before === JSON.stringify(saved());
            exclude.click();
            mark.click();
            return { unreadableChoice, unreadableSnooze, unreadableExclusion, unchanged, ineligible: status.textContent };
          })()`);
          const failure = 'Could not check reach-out choices. Nothing changed. Try again.';
          assert.deepEqual(results, { unreadableChoice: failure, unreadableSnooze: failure, unreadableExclusion: failure,
            unchanged: true, ineligible: 'This person is no longer eligible.' });
          await check('inspector reach-out feedback');
        }
      } else if (name === 'connections') {
        assert.equal(await evaluate(`(() => {
          const count = document.getElementById('connection-count');
          const before = count.textContent;
          const filter = document.querySelector('[data-platform-filter]:checked');
          filter?.click();
          return !!filter && !filter.checked && count.textContent !== before;
        })()`), true, 'Changing the source filter should redraw the chart');
        await check('source filter changed');
        assert.equal(await evaluate(`document.querySelector('#connections-map .gn-status').textContent`), '',
          'An ordinary chart redraw should not announce a data update');
      } else if (name === 'tag') {
        assert.equal(await evaluate(`(async () => {
          const tab = document.getElementById('tag-quick-link');
          const changed = new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
          tab.click();
          await changed;
          return !document.getElementById('quick-tag').hidden;
        })()`), true, 'Quick tag did not open');
        await check('quick tag');
        assert.equal(await evaluate(`(() => {
          const chip = () => document.querySelector('#quick-chips [data-quick-tag="climbing gym"]');
          chip()?.click();
          return chip()?.getAttribute('aria-pressed') === 'true';
        })()`), true, 'Quick tag did not keep the fictional tag choice');
        await check('quick tag choice');
        assert.equal(await evaluate(`(async () => {
          const $ = id => document.getElementById(id);
          const waitFor = async predicate => {
            for (let i = 0; i < 100; i++) {
              if (predicate()) return;
              await new Promise(resolve => setTimeout(resolve, 50));
            }
            throw new Error('Missing fictional Sheet response');
          };
          await waitFor(() => $('tag-sync-banner').dataset.state === 'ready');
          $('quick-done').click();
          $('quick-stop').click();
          const queue = $('quick-save');
          const cue = $(queue.getAttribute('aria-describedby'));
          if (queue.disabled || queue.textContent !== 'Queue Sheet changes' || !cue?.checkVisibility()) return false;
          queue.click();
          await waitFor(() => $('quick-message').textContent.includes(${JSON.stringify(BUSINESS_CONFLICT_MESSAGE)}));
          return !$('quick-notice').hidden;
        })()`), true, 'Quick tag did not show the fictional Sheet conflict');
        await check('live Sheet conflict');
      } else if (name === 'review-links') {
        assert.equal(await evaluate(`(() => {
          const button = document.querySelector('[data-confirm]:not(:disabled)');
          button?.click();
          const download = document.getElementById('link-export');
          const cue = document.getElementById(download.getAttribute('aria-describedby'));
          return !!button && !download.disabled && !!cue?.checkVisibility();
        })()`), true, 'Missing fictional reviewed link or its visible download warning');
        await check('reviewed');
        assert.equal(await evaluate(`(() => {
          const encode = TextEncoder.prototype.encode;
          TextEncoder.prototype.encode = () => ({ length: Number.MAX_SAFE_INTEGER });
          try {
            document.getElementById('link-export').click();
            return document.getElementById('link-status').textContent;
          } finally {
            TextEncoder.prototype.encode = encode;
          }
        })()`), 'Too many links to download at once.');
        await check('reviewed links download limit');
      } else if (name === 'linked') {
        assert.equal(await evaluate(`(() => {
          const panel = document.getElementById('link-linked');
          panel.open = true;
          const item = () => document.getElementById(${JSON.stringify(linked.rowId)});
          const action = () => item().querySelector('.link-unlink');
          action().click();
          return !panel.hidden && action().textContent === 'Undo unlink' &&
            !item().querySelector('.link-result').hidden;
        })()`), true, 'Missing pending unlink or its undo action');
        await check('unlink pending');
        assert.equal(await evaluate(`(() => {
          const item = () => document.getElementById(${JSON.stringify(linked.rowId)});
          item().querySelector('.link-unlink').click();
          return item().querySelector('.link-unlink').textContent === 'Unlink' &&
            item().querySelector('.link-result').hidden;
        })()`), true, 'Undo unlink should restore the linked state');
        await check('unlink undone');
      } else if (name === 'held') {
        assert.equal(await evaluate(`document.querySelector('section[aria-labelledby="saved-link-attention"] li') !== null &&
          document.getElementById('link-status').textContent === 'No new choices yet.'`),
          true, 'Saved links needing attention must not be confused with new choices');
      }
      await browser.send('Target.closeTarget', { targetId });
    }
    assert.deepEqual(failures, [], failures.join('\n'));
  }), true);
});
