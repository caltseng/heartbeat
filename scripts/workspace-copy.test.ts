import assert from 'node:assert/strict';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { openPage, withBrowser, withFictionalPreview, workspacePages } from './docs-screenshots.ts';
import { findBrowser } from './fixtures.ts';

const checkCopy = String.raw`(() => {
  const banned = /\b(?:(?:in|from) this browser|browser storage|rebuild(?:s|ing)?|import(?:s|ed|ing)?|export(?:s|ed|ing)?|decision files?|snapshots?|draft scope|local copy|saved locally|read-back|helper key|choose Done to finalize|marking a reach-out updates)\b/i;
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

test('workspace copy stays plain across pages and after editing actions', async t => {
  if (!findBrowser() && !process.env.CI) { t.skip('No Chromium browser found.'); return; }
  await withFictionalPreview(preview => withBrowser(async browser => {
    const failures: string[] = [];
    for (const [name, file] of Object.entries(workspacePages)) {
      const { sessionId, targetId } = await openPage(browser, pathToFileURL(preview(file)).href, 1440, 900, { offline: true });
      const evaluate = async (expression: string) => {
        const reply = await browser.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
        assert.equal(reply.exceptionDetails, undefined, `${name}: ${JSON.stringify(reply.exceptionDetails)}`);
        return reply.result.value;
      };
      const check = async (state: string) => {
        const problems = await evaluate(checkCopy);
        assert.ok(Array.isArray(problems), `${name} did not return copy results`);
        failures.push(...problems.map(text => `${name} (${state}): ${text}`));
      };
      await check('initial');
      if (name === 'home' || name === 'connections') {
        assert.equal(await evaluate(`(() => {
          const button = document.querySelector('#reach-out-list [data-reach-out-done]');
          button?.click();
          return !!button && !document.getElementById('reach-out-undo').hidden &&
            !document.querySelector('#reach-out-save, #reach-out-save-status, #reach-out-backup');
        })()`), true, `${name}: Reach out should offer Undo, not a separate save action`);
        await check('reached out');
        await evaluate(`document.getElementById('reach-out-undo').click()`);
        await check('undone');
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
      } else if (name === 'review-links') {
        assert.equal(await evaluate(`(() => {
          const button = document.querySelector('[data-confirm]:not(:disabled)');
          button?.click();
          return !!button;
        })()`), true, 'Missing fictional link to review');
        await check('reviewed');
      }
      await browser.send('Target.closeTarget', { targetId });
    }
    assert.deepEqual(failures, [], failures.join('\n'));
  }), true);
});
