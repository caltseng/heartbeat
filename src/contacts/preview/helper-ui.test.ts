import test from 'node:test';
import assert from 'node:assert/strict';
import { withFaithData } from './helper-ui.ts';

// Synthetic page fragments only.
const faith = { spreadsheetId: 'synthetic-sheet', selectedTab: 'Synthetic', column: true,
  contacts: { 'contact-a': [true, true, false] as [boolean, boolean, boolean] } };
const page = (editor: boolean) => `<body>${editor ? '<section id="connection-tag-editor"></section>' : ''}` +
  '<script id="friendship-tag-data" type="application/json">{}</script></body>';

test('only helper-served pages with the inline tag editor carry private Christian status, before the tag data', () => {
  const html = withFaithData(page(true), faith);
  assert.ok(html.indexOf('id="friendship-tag-faith"') < html.indexOf('id="friendship-tag-data"'));
  assert.deepEqual(JSON.parse(/<script id="friendship-tag-faith" type="application\/json">(.*?)<\/script>/.exec(html)![1]), faith);
  assert.equal(withFaithData(html, faith), html, 'never added twice');
  assert.equal(withFaithData(page(false), faith), page(false));
  assert.equal(withFaithData(page(true), null), page(true));
});
