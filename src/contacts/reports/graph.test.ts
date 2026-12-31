import { cli as invokeCLI } from '../dev/fixtures.ts';
import { browserResult, tempFolder } from '../dev/fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { collect } from '../review/collect.ts';
import { handoff } from '../dev/demo.ts';
import { review } from '../review/identity-review.ts';
import { summary } from './summary.ts';
import { graphModel, render, run } from './graph.ts';
import { GRAPH_SCRIPT } from './graph-interaction.ts';
import { demoGraph } from '../dev/demo-graph.ts';
import { REPO_ROOT } from '../core/lib.ts';


const period: import('../review/collect.ts').PeriodRequest = { preset: 'custom', timeZone: 'UTC', start: '2026-11-01T00:00:00Z',
  end: '2026-11-11T00:00:00Z', asOf: '2026-11-11T00:00:00Z' };
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
function fixture(t, { partial = false, extraPeers = 0, threadCounts = [] as number[] } = {}) {
  const folder = tempFolder(t, 'heartbeat-graph-synthetic-');
  const input = handoff('email', 'email');
  input.coverage = { start: period.start, end: period.end, completeness: partial ? 'partial' : 'complete',
    basis: 'Synthetic graph interval only.' };
  const page = input.pages[0];
  page.retrievedAt = period.asOf;
  const peers = ['frequent', 'regular', 'occasional', 'group', 'idle', 'member',
    ...threadCounts.map(count => `threads-${count}`),
    ...Array.from({ length: extraPeers }, (_, i) => `idle-${i}`)];
  page.identities = ['self', ...peers].map(id =>
    ({ id, idKind: 'provider', isSelf: id === 'self', displayName: 'Synthetic same name' }));
  page.threads = ['frequent', 'regular', 'occasional'].map(id => ({ id, idKind: 'local', kind: 'direct' }))
    .concat({ id: 'group', idKind: 'local', kind: 'group' });
  page.memberships = ['frequent', 'regular', 'occasional'].flatMap(threadId =>
    ['self', threadId].map(identityId => ({ threadId, identityId })))
    .concat(['self', 'group', 'member'].map(identityId => ({ threadId: 'group', identityId })));
  page.events = ['frequent', 'regular', 'occasional', 'group'].flatMap((peer, i) =>
    Array.from({ length: [5, 2, 1, 1][i] }, (_, day) => ({
      id: `${peer}-${day}`, idKind: 'local', threadId: peer, senderId: peer, eventType: 'message',
      timestamp: `2026-11-0${day + 1}T12:00:00Z`, channel: 'email', classification: 'interpersonal',
      recipients: [{ identityId: 'self', role: 'to' }]
    })));
  for (const count of threadCounts) {
    const senderId = `threads-${count}`;
    for (let i = 1; i <= count; i++) {
      const threadId = `${senderId}-${i}`;
      page.threads.push({ id: threadId, idKind: 'local', kind: 'group' });
      if (i % 2 === 0) page.memberships.push({ threadId, identityId: senderId });
      for (let event = 0; event < i; event++) {
        page.events.push({ ...page.events[0], id: `${threadId}-${event}`, threadId, senderId,
          timestamp: `2026-11-01T12:0${event}:00Z` });
      }
    }
  }
  fs.writeFileSync(path.join(folder, 'email.json'), JSON.stringify(input));
  const request: import('../core/types.ts').CollectionRequest = { schemaVersion: 1, dataClass: 'synthetic', period, output: 'store',
    sources: [{ source: 'email', account: input.account, connector: input.connector,
      mode: 'metadata-import', input: 'email.json' }] };
  if (partial) request.sources.push({ source: 'messenger', account: 'fixture-unavailable', connector: 'none',
    mode: 'unavailable', status: 'requires_setup', reason: 'Synthetic auth-limited source; not empty history.' });
  const collected = collect(request, folder);
  const reviewRequest: import('../core/types.ts').ReviewRequest = { schemaVersion: 1, dataClass: 'synthetic', collection: collected.file,
    output: 'mapping', expectedRevision: 0, reason: 'Separate synthetic peers.', operations: [] };
  const inspection = review(reviewRequest, folder, true);
  reviewRequest.collectionDigest = inspection.collectionDigest;
  const reviewed = review(reviewRequest, folder);
  const collection = JSON.parse(fs.readFileSync(collected.file, 'utf8'));
  const mapping = JSON.parse(fs.readFileSync(reviewed.file, 'utf8'));
  const options = { period, channels: partial ? ['email', 'messenger'] : ['email'],
    collectionDigest: inspection.collectionDigest, identityMappingRevision: 1 };
  const report = summary(collection, mapping, options);
  const reportFile = path.join(folder, 'report.json');
  fs.writeFileSync(reportFile, JSON.stringify(report));
  const reportDigest = digest(fs.readFileSync(reportFile));
  const graphRequest = { schemaVersion: 1, dataClass: 'synthetic', report: 'report.json',
    reportDigest, output: 'graph' };
  const forPeer = (model, id) => model.people.find(person =>
    person.identityKeys.some(key => JSON.parse(key)[3] === id));
  return { folder, report, options, collection, mapping, graphRequest, forPeer, reportFile };
}
test('real synthetic collector/report pipeline drives intentional exact threshold radii and recency', t => {
  const f = fixture(t);
  const before = JSON.stringify(f.report);
  const model = graphModel(f.report);
  for (const [peer, band, days] of [['frequent', 'frequent', 5], ['regular', 'regular', 2],
    ['occasional', 'occasional', 1], ['group', 'group', 0], ['idle', 'inactive', 0], ['member', 'inactive', 0]]) {
    const person = f.forPeer(model, peer);
    assert.equal(person.band, band);
    assert.equal(person.directDays, days);
    assert.equal(person.periodDays, 10);
  }
  const html = render(f.report, f.graphRequest.reportDigest);
  assert.match(html, /class="map-node self"/);
  assert.match(html, />You<\/text>/);
  assert.equal((html.match(/<circle r="[\d.]+"><title>/g) || []).length, 6, 'one Graphiti ring per band');
  assert.equal((html.match(/class="direct-spoke"[^>]*><title>[^<]+<\/title><path [^>]+\/><\/a>/g) || []).length, 3);
  assert.match(html, /2026-11-05/);
  assert.match(html, /Elapsed days since latest attributed activity: 5/);
  assert.match(html, /frequency is not emotional closeness/);
  assert.equal(JSON.stringify(f.report), before);
  assert.equal(render(f.report, f.graphRequest.reportDigest), html);
});
test('group membership is dashed evidence, never a direct spoke; historical membership respects selected interval', t => {
  const f = fixture(t);
  let model = graphModel(f.report);
  const member = f.forPeer(model, 'member');
  assert.equal(member.observedDirectMessages.observed, 0);
  assert.equal(member.group.observedPosted, 0);
  assert.equal(member.threads.length, 1);
  assert.equal(member.threads[0].activities.length, 0);
  assert.equal(member.threads[0].memberships.length, 1);
  const group = f.forPeer(model, 'group');
  assert.equal(group.threads[0].activities[0].kind, 'group-posted');
  const link = f.report.evidence.membershipLinks.find(row => row.personId === member.personId);
  link.validUntil = period.start;
  assert.equal(f.forPeer(graphModel(f.report), 'member').threads.length, 0);
  link.validUntil = null;
  link.validFrom = period.end;
  assert.equal(f.forPeer(graphModel(f.report), 'member').threads.length, 0);
  link.validFrom = null;
  model = graphModel(f.report);
  assert.equal(f.forPeer(model, 'member').threads.length, 1);
  assert.match(render(f.report, f.graphRequest.reportDigest), /class="thread-membership"><title>[^<]+<\/title><path [^>]+\/><\/g>/);
});
test('partial observations have unknown and group-only categories, retain auth limits and lower bounds', t => {
  const f = fixture(t, { partial: true });
  const model = graphModel(f.report);
  assert.equal(f.forPeer(model, 'idle').band, 'unknown');
  assert.equal(f.forPeer(model, 'group').band, 'group');
  assert.equal(f.forPeer(model, 'frequent').observedDirectMessages.certainty, 'lower_bound');
  const result = run(f.graphRequest, f.folder);
  assert.equal(result.exitCode, 2);
  const html = fs.readFileSync(result.file, 'utf8');
  assert.match(html, /auth-limited source/);
  assert.match(html, /requires_setup/);
  assert.match(html, /0 observed; unknown; total unknown/);
  assert.match(html, /Positive counts under incomplete coverage are lower bounds/);
});
test('7d/30d/custom and channels use only their shared saved report across all views and evidence', t => {
  const f = fixture(t);
  for (const preset of ['7d', '30d']) {
    const report = summary(f.collection, f.mapping, { ...f.options, period: {
      preset, timeZone: 'UTC', asOf: '2026-11-11T12:00:00Z' } });
    const model = graphModel(report);
    assert.ok(model.people.every(person => person.periodDays === (preset === '7d' ? 7 : 30)));
    const html = render(report, f.graphRequest.reportDigest);
    assert.match(html, new RegExp(`all ${model.people[0].periodDays} local dates`));
    assert.match(html, /Current date partial: true/);
  }
  const report = summary(f.collection, f.mapping, { ...f.options, channels: ['sms'] });
  const model = graphModel(report);
  assert.ok(model.people.every(person => person.directDays === 0 && person.threads.length === 0));
  assert.ok(model.people.every(person => person.band === 'unknown'));
  const html = render(report, f.graphRequest.reportDigest);
  assert.match(html, /Channels: sms/);
  assert.doesNotMatch(html, /class="(?:direct-spoke|thread-activity)"/);
  assert.equal((html.match(/<caption>Channels in this same filtered report/g) || []).length, 1);
});
test('large cohorts paginate without omissions, with native keyboard links and responsive scroll alternatives', t => {
  const f = fixture(t, { extraPeers: 43 });
  const model = graphModel(f.report);
  assert.equal(model.sheets, 8);
  const html = render(f.report, f.graphRequest.reportDigest);
  assert.equal((html.match(/class="map-node self"[^>]*><title>center: You/g) || []).length, 8);
  assert.equal((html.match(/<a [^>]+tabindex="0"/g) || []).length, model.people.length);
  for (const person of model.people) {
    assert.equal((html.match(new RegExp(`id="${person.anchor}"`, 'g')) || []).length, 1);
    assert.match(html, new RegExp(`<a [^>]*class="map-node band-${person.band}" data-person="${person.anchor}"[^>]*href="#${person.anchor}" tabindex="0" aria-label="${person.label}: ${person.band}; latest observed `));
  }
  assert.match(html, /width=device-width, initial-scale=1/);
  assert.match(html, /@media\(max-width:600px\)/);
  assert.match(html, /Skip map to accessible people table/);
  assert.match(html, /role="region" aria-label="Scrollable map sheet/);
  assert.match(html, /:focus-visible/);
  assert.doesNotMatch(html, /<iframe|<img|<link|\bon\w+=|(?:href|src)="(?:https?:|javascript:)/i);
});
test('HTML escapes report strings and permits only the fixed hash-pinned offline program', t => {
  const f = fixture(t);
  f.report.context.sources[0].reason = '<script>alert("synthetic")</script>';
  const html = render(f.report, f.graphRequest.reportDigest);
  assert.equal((html.match(/<script>/g) || []).length, 1);
  assert.ok(html.includes(`<script>${GRAPH_SCRIPT}</script>`));
  assert.ok(html.includes(`script-src 'sha256-${crypto.createHash('sha256').update(GRAPH_SCRIPT).digest('base64')}'`));
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /<iframe|<img|<link|\bon\w+=|(?:href|src)="(?:https?:|javascript:)/i);
  assert.doesNotMatch(GRAPH_SCRIPT, /innerHTML|eval\(|fetch\(|XMLHttpRequest|localStorage|https?:|setTimeout/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /default-src 'none'/);
  f.report.views.peopleTable[0].group.observedPosted = '<svg onload=alert(1)>';
  assert.throws(() => render(f.report, f.graphRequest.reportDigest), /Invalid graph person/);
  assert.throws(() => render({ ...f.report, schemaVersion: 2 }, f.graphRequest.reportDigest), /Invalid/);
});
test('owner demo composes actual collector, reviewed mapping, bound reports and interactive graphs', async t => {
  const folder = tempFolder(t, 'heartbeat-owner-demo-');
  const result = demoGraph(path.join(folder, 'demo'));
  assert.equal(result.exitCode, 2);
  const root = path.dirname(result.file);
  const all = JSON.parse(fs.readFileSync(path.join(root, 'all-channels-report', 'report.json'), 'utf8'));
  const email = JSON.parse(fs.readFileSync(path.join(root, 'covered-email-report', 'report.json'), 'utf8'));
  assert.equal(all.views.peopleTable.length, 37);
  assert.equal(all.views.summary.metrics.messages.observed, 48);
  assert.equal(email.views.summary.metrics.messages.observed, 12);
  assert.equal(all.context.collectionDigest, email.context.collectionDigest);
  assert.equal(all.context.identityMappingRevision, email.context.identityMappingRevision);
  assert.equal(all.context.coverage, 'incomplete-or-uncertain');
  assert.equal(email.context.coverage, 'complete-declared');
  assert.deepEqual([...new Set(graphModel(all).people.map(p => p.band))].sort(),
    ['frequent', 'group', 'occasional', 'regular', 'unknown']);
  assert.ok(graphModel(email).people.some(p => p.band === 'inactive'));
  assert.ok(graphModel(all).sheets > 1);
  for (const [report, file] of [[all, result.graphs[0]], [email, result.graphs[1]]]) {
    const html = fs.readFileSync(file, 'utf8');
    assert.ok(html.includes(`Report SHA-256: <code>${digest(fs.readFileSync(path.join(root,
      file === result.graphs[0] ? 'all-channels-report' : 'covered-email-report', 'report.json')))}</code>`));
    assert.match(html, /id="inspector" tabindex="-1"/);
    assert.match(html, /prefers-reduced-motion:reduce/);
    assert.equal((html.match(/<option value="person-/g) || []).length, 37);
    assert.equal(graphModel(report).people.length, 37);
  }
  assert.throws(() => demoGraph(root), /empty output directory/);
  const cli = path.join(__dirname, '..', 'dev', 'demo-graph.ts');
  const args = ['--output', path.join(folder, 'cli')];
  const invoked = (await invokeCLI(cli, args));
  assert.equal(invoked.status, 2, invoked.stderr);
  assert.equal(JSON.parse(invoked.stdout).exitCode, 2);
  assert.equal(fs.existsSync(JSON.parse(invoked.stdout).file), true);
  const replay = (await invokeCLI(cli, args));
  assert.equal(replay.status, 1);
  assert.match(replay.stderr, /empty output directory/);
});
test('browser keeps map captions and thread charts readable in fallback and interactive layouts', t => {
  const readResult = browserResult(t);
  if (!readResult) return;
  const threadCounts = [1, 3, 4, 6, 9];
  const f = fixture(t, { extraPeers: 13, threadCounts });
  const graph = run(f.graphRequest, f.folder);
  const model = graphModel(f.report);
  const charts = threadCounts.map(count => {
    const { anchor, label } = f.forPeer(model, `threads-${count}`);
    return { count, anchor, label };
  });
  const harness = path.join(f.folder, 'browser.html');
  // The separate harness reads the real generated file without changing its CSP or program.
  const rows = JSON.parse(readResult(harness, `
const rect = node => node.getBoundingClientRect();
const inside = (box, view) => box.width > 0 && box.height > 0 &&
  box.left >= view.left && box.right <= view.right && box.top >= view.top && box.bottom <= view.bottom;
const intersects = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
function check(ok, message) {
  if (!ok) throw new Error(message);
}
function checkLabels(labels, viewport, context, obstacles = []) {
  const boxes = labels.map(rect);
  boxes.forEach((box, i) => {
    const name = context + ': ' + labels[i].textContent;
    check(inside(box, viewport), name + ' is clipped or hidden');
    check(!boxes.slice(0, i).concat(obstacles).some(other => intersects(box, other)), name + ' overlaps another mark');
  });
}
function checkMap(doc) {
  const sheets = [...doc.querySelectorAll('.map svg')];
  check(sheets.length > 1, 'Expected multiple fallback map sheets');
  sheets.forEach((svg, i) => {
    const captions = [...svg.querySelectorAll('[data-graphiti-ring-caption="band"]')];
    const marks = [...svg.querySelectorAll('.map-node text, .map-node > g > :is(circle, rect)')];
    check(captions.length === 6 && marks.length > 0, 'Missing captions or person marks on sheet ' + (i + 1));
    checkLabels(captions, rect(svg), 'Map sheet ' + (i + 1), marks.map(rect));
  });
}
const charts = ${JSON.stringify(charts)};
function checkThreadChart(section, { count, label }, layout) {
  const context = layout + ' ' + count + '-thread chart';
  const svg = section.querySelector('.threads svg'), legend = section.querySelector('.thread-legend');
  check(svg && legend, context + ' missing chart or legend');
  const view = rect(svg);
  const labels = [...svg.querySelectorAll('[data-graphiti-node-text="label"]')];
  const names = Array.from({ length: count }, (_, i) => 'T' + (i + 1));
  check(labels.map(node => node.textContent).sort().join(' ') === [label, ...names].sort().join(' '), context + ' labels');
  checkLabels(labels, view, context);
  const items = [...legend.querySelectorAll('li')];
  check(items.length === count, context + ' legend count');
  items.forEach((item, i) => {
    const expected = names[i] + ': ' + (i + 1) + ' attributed events ' +
      (i % 2 ? 'Membership evidence (not activity)' : 'No membership claim');
    check(item.textContent.replace(/\\s+/g, ' ').trim() === expected, context + ' legend text: ' + names[i]);
    const range = section.ownerDocument.createRange();
    range.selectNodeContents(item);
    const box = range.getBoundingClientRect();
    check(inside(box, rect(item)) && inside(box, rect(legend)) && box.top >= view.bottom &&
      (i === 0 || box.top >= rect(items[i - 1]).bottom), context + ' legend is clipped or overlaps: ' + names[i]);
  });
}
const results = [];
const widths = [320, 375, 812, 1280];
function complete(row) {
  results.push(row);
  if (results.length === widths.length + 1) finishBrowserCheck(results);
}
for (const [width, fallback] of [[375, true], ...widths.map(width => [width, false])]) {
  const frame = document.createElement('iframe');
  if (fallback) frame.sandbox = 'allow-same-origin';
  frame.style.cssText = 'border:0;height:900px;width:' + width + 'px';
  frame.onload = () => {
    try {
      const doc = frame.contentDocument, win = frame.contentWindow;
      if (fallback) {
        checkMap(doc);
        for (const chart of charts) checkThreadChart(doc.getElementById(chart.anchor), chart, 'Fallback');
        complete({ fallback });
        return;
      }
      const link = doc.querySelector('.map a[data-person]');
      link.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
      const inspector = doc.querySelector('#inspector');
      const labels = [...inspector.querySelectorAll('.threads text')];
      const svg = inspector.querySelector('.threads svg');
      const scroll = svg.parentElement;
      scroll.scrollLeft = scroll.scrollWidth;
      const box = doc.querySelector('.inspector').getBoundingClientRect();
      const map = doc.querySelector('.map svg');
      const originalView = map.getAttribute('viewBox');
      map.dispatchEvent(new win.KeyboardEvent('keydown', { key: '+', bubbles: true }));
      const zoomedView = map.getAttribute('viewBox');
      const [, , w, h] = originalView.split(' ').map(Number);
      const [, , zw, zh] = zoomedView.split(' ').map(Number);
      const zoomed = zw < w && Math.abs(zw / zh - w / h) < 0.001;
      map.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      const result = {
        width, viewport: win.innerWidth,
        mainFont: win.getComputedStyle(link.querySelector('text')).fontSize,
        inspectorFonts: labels.map(label => win.getComputedStyle(label).fontSize),
        labelsFit: labels.length === 2 && labels.every(label => inside(rect(label), rect(svg))),
        legendVisible: inspector.querySelector('.thread-legend').getBoundingClientRect().height > 0,
        noDocumentOverflow: doc.documentElement.scrollWidth <= win.innerWidth,
        inspectorContained: box.left >= 0 && box.right <= win.innerWidth,
        inspectorBelowMap: width > 900 || box.top >= map.getBoundingClientRect().bottom,
        internalScroll: width > 375 || (scroll.scrollWidth > scroll.clientWidth && scroll.scrollLeft > 0),
        focused: doc.activeElement === inspector,
        selected: link.getAttribute('aria-current') === 'true',
        zoomed, fitted: map.getAttribute('viewBox') === originalView
      };
      doc.querySelector('#clear-selection').click();
      result.cleared = !inspector.children.length &&
        doc.activeElement === doc.querySelector('#person-picker');
      if (width === 375) {
        const picker = doc.querySelector('#person-picker');
        for (const chart of charts) {
          picker.value = chart.anchor;
          picker.dispatchEvent(new win.Event('change', { bubbles: true }));
          checkThreadChart(inspector.querySelector('.selection'), chart, 'Inspector');
        }
      }
      complete(result);
    } catch (error) {
      failBrowserCheck(width + 'px: ' + error);
    }
  };
  frame.src = ${JSON.stringify(pathToFileURL(graph.file).href)};
  document.body.append(frame);
}
`));
  assert.equal(rows.length, 5);
  assert.ok(rows.some(row => row.fallback));
  for (const row of rows.filter(row => !row.fallback)) {
    assert.equal(row.viewport, row.width);
    assert.equal(row.mainFont, '23px');
    assert.deepEqual(row.inspectorFonts, ['16px', '16px']);
    for (const key of ['labelsFit', 'legendVisible', 'noDocumentOverflow', 'inspectorContained',
      'inspectorBelowMap', 'internalScroll', 'focused', 'selected', 'zoomed', 'fitted', 'cleared']) {
      assert.equal(row[key], true, `${row.width}px ${key}: ${JSON.stringify(row)}`);
    }
  }
});
test('browser reveals focused People table evidence only when offscreen without changing the map', t => {
  const readResult = browserResult(t);
  if (!readResult) return;
  const f = fixture(t, { extraPeers: 13 });
  const graph = run(f.graphRequest, f.folder);
  const rows = JSON.parse(readResult(path.join(f.folder, 'people-browser.html'), `
const results = [];
for (const width of [390, 1440]) {
  const frame = document.createElement('iframe');
  const height = width === 390 ? 844 : 900;
  frame.style.cssText = 'border:0;width:' + width + 'px;height:' + height + 'px';
  frame.onload = () => {
    try {
      const doc = frame.contentDocument, win = frame.contentWindow;
      const inspector = doc.querySelector('#inspector');
      const sheet = doc.querySelector('#sheet-picker');
      const firstSheet = doc.querySelector('.map-sheet');
      const mark = firstSheet.querySelector('.map a[data-person]');
      const link = doc.querySelector('#people a[data-person="' + mark.dataset.person + '"]');
      const expected = doc.getElementById(link.dataset.person).querySelector('h3').textContent;
      firstSheet.querySelector('[data-camera="in"]').click();
      firstSheet.querySelector('[data-camera="right"]').click();
      doc.querySelector('#next-sheet').click();
      const camera = () => JSON.stringify([sheet.value, ...[...doc.querySelectorAll('.map svg')]
        .map(svg => svg.getAttribute('viewBox'))]);
      const originalCamera = camera();
      if (width === 390) doc.querySelector('#people').scrollIntoView();
      else win.scrollBy(0, inspector.getBoundingClientRect().top - 16);
      const previousY = win.scrollY;
      const start = inspector.getBoundingClientRect().top;
      link.click();
      const heading = inspector.querySelector('h3');
      const { top, bottom } = heading.getBoundingClientRect();
      const result = {
        width,
        startedAsExpected: width === 390 ? start < 0 : start >= 0 && start < height,
        visible: top >= 0 && bottom <= height,
        focused: doc.activeElement === inspector,
        selected: heading.textContent === expected && link.getAttribute('aria-current') === 'true',
        cameraPreserved: sheet.value === '1' && camera() === originalCamera,
        scrolledAsExpected: width === 390 ? win.scrollY < previousY : win.scrollY === previousY
      };
      doc.querySelector('#return-person').click();
      const returned = link.getBoundingClientRect();
      results.push({
        ...result,
        returnedToVisibleLink: doc.activeElement === link && returned.top >= 0 && returned.bottom <= height,
        returnPreservedCamera: camera() === originalCamera
      });
      if (results.length === 2) finishBrowserCheck(results);
    } catch (error) {
      failBrowserCheck(width + 'px: ' + error);
    }
  };
  frame.src = ${JSON.stringify(pathToFileURL(graph.file).href)};
  document.body.append(frame);
}
`));
  assert.equal(rows.length, 2);
  for (const { width, ...checks } of rows) {
    for (const [name, passed] of Object.entries(checks)) assert.equal(passed, true, `${width}px ${name}`);
  }
});
test('CLI is immutable, pins exact input bytes, denies private input before reads and rejects unsafe output', async t => {
  const f = fixture(t);
  const requestFile = path.join(f.folder, 'request.json');
  const cli = path.join(__dirname, 'graph.ts');
  async function invoke(request) {
    fs.writeFileSync(requestFile, JSON.stringify(request));
    return (await invokeCLI(cli, ['--request', requestFile]));
  }
  const snapshot = fs.readFileSync(f.reportFile);
  const result = (await invoke(f.graphRequest));
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  const html = fs.readFileSync(output.file);
  assert.equal(output.reportDigest, digest(snapshot));
  assert.equal((await invoke(f.graphRequest)).status, 1);
  assert.deepEqual(fs.readFileSync(output.file), html);
  assert.deepEqual(fs.readdirSync(path.dirname(output.file)), ['graph.html']);
  assert.deepEqual(fs.readFileSync(f.reportFile), snapshot);
  const bad = (await invoke({ ...f.graphRequest, reportDigest: 'a'.repeat(64), output: 'stale' }));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /report_conflict/);
  assert.equal(fs.existsSync(path.join(f.folder, 'stale')), false);
  const privateResult = (await invoke({ ...f.graphRequest, dataClass: 'private', report: 'does-not-exist', output: 'denied' }));
  assert.equal(privateResult.status, 1);
  assert.match(privateResult.stderr, /private_collection_disabled/);
  assert.doesNotMatch(privateResult.stderr, /does-not-exist/);
  assert.equal(fs.existsSync(path.join(f.folder, 'denied')), false);
  fs.writeFileSync(f.reportFile, JSON.stringify({ ...f.report, dataClass: 'private' }));
  assert.match((await invoke({ ...f.graphRequest, output: 'denied' })).stderr, /private_collection_disabled/);
  fs.writeFileSync(f.reportFile, snapshot);
  const unsafe = (await invoke({ ...f.graphRequest, output: path.resolve(REPO_ROOT, 'public') }));
  assert.equal(unsafe.status, 1);
  assert.match(unsafe.stderr, /unsafe_output/);
  const partial = fixture(t, { partial: true });
  assert.equal((await invoke({ ...partial.graphRequest, report: partial.reportFile, output: path.join(partial.folder, 'cli') })).status, 2);
});
