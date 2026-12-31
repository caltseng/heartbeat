import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT as root } from '../src/contacts/core/lib.ts';
import { IMPORT_GUIDE, IMPORT_INTRO } from '../src/contacts/preview/import-guide.ts';

const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');
const wordCount = (file: string): number => read(file).match(/\S+/g)?.length ?? 0;

test('the import guide mirrors the source cards in order', () => {
  const sections = IMPORT_GUIDE.map(({ name, contribution, steps }) =>
    `## ${name}\n\n${contribution}\n\n${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}`);
  const [cards] = read('docs/import-data.md').replace(/\r\n/g, '\n').split('\n\n<!-- End of dashboard source cards -->');
  assert.equal(cards.trimEnd(),
    ['# Import data', IMPORT_INTRO,
      'See the [standing approval limits](privacy.md#standing-owner-approval-for-routine-bounded-runs).',
      'Building again? Follow the [private refresh runbook](runbooks/private-refresh.md).',
      ...sections].join('\n\n'));
});

test('documents stay within their word budgets', () => {
  const docs = markdownFiles(path.join(root, 'docs')).map(file => path.relative(root, file));
  const specs = docs.filter(file => path.dirname(file) === path.join('docs', 'spec'));
  const privateRefresh = path.join('docs', 'runbooks', 'private-refresh.md');
  // These plans have exact-path caps outside the shared docs budget.
  const planBudgets = new Map([
    [path.join('docs', 'spec', 'contacts-hosting-plan.md'), 1500],
    [path.join('docs', 'spec', 'contacts-boundaries-plan.md'), 1350]
  ]);
  assert.ok(specs.length > 0);
  for (const [file, limit] of [
    ['README.md', 650],
    [path.join('docs', 'decisions.md'), 700],
    [privateRefresh, 850],
    ...specs.map(spec => [spec, planBudgets.get(spec) ?? 4000] as const)
  ] as const) {
    const words = wordCount(file);
    assert.ok(words > 0 && words <= limit, `${file}: ${words} words; limit ${limit}`);
  }
  const total = docs.filter(file => file !== privateRefresh && !planBudgets.has(file))
    .reduce((sum, file) => sum + wordCount(file), 0);
  assert.ok(total <= 31950, `docs/: ${total} words; limit 31950`);
});

test('Copilot instructions point to the Owner rules and preserve the critical fields', () => {
  const ownerRules = read('AGENTS.md').split(/^#{1,2}[ \t]+/m).slice(1)
    .find(section => /^Owner rules[ \t]*\r?\n/.test(section));
  assert.ok(ownerRules, 'AGENTS.md: missing Owner rules heading');
  const criticalFields = ownerRules.split(/\r?\n/).find(line => line.startsWith('- **Critical fields:** '));
  assert.ok(criticalFields, 'AGENTS.md: missing Critical fields rule');
  for (const field of ['person names', 'group chat names', 'dates', 'participants', 'direction', 'photos']) {
    assert.match(criticalFields, new RegExp(`\\b${field}\\b`), `AGENTS.md: critical fields missing ${field}`);
  }
  assert.match(read(path.join('.github', 'copilot-instructions.md')), /\]\(\.\.\/AGENTS\.md#owner-rules\)/,
    'Copilot instructions must link to the Owner rules');
});

test('skills stay short checklists that link to their specs', () => {
  const skills = markdownFiles(path.join(root, '.agents', 'skills')).map(file => path.relative(root, file));
  assert.ok(skills.length > 0);
  for (const skill of skills) {
    assert.match(read(skill), /\]\([^)]*docs\/(spec\/[^)]+|privacy\.md[^)]*)\)/, `${skill}: no spec link`);
    assert.doesNotMatch(read(skill), /^\s*```json/m, `${skill}: JSON shapes belong in specs or code`);
  }
  const retrieve = wordCount(path.join('.agents', 'skills', 'contacts-retrieve', 'SKILL.md'));
  assert.ok(retrieve <= 900, `contacts-retrieve: ${retrieve} words; limit 900`);
  const total = skills.reduce((sum, file) => sum + wordCount(file), 0);
  assert.ok(total <= 2500, `.agents/skills: ${total} words; limit 2500`);
});

test('architecture indexes every package script exactly once', () => {
  const scripts = Object.keys(JSON.parse(read('package.json')).scripts).sort();
  const listed = [...read(path.join('docs', 'architecture.md')).matchAll(/^\| `([^`]+)` \|/gm)]
    .map(match => match[1]).sort();
  assert.deepEqual(listed, scripts);
});

function markdownFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? markdownFiles(file) : file.endsWith('.md') ? [file] : [];
  });
}

function withoutFences(text: string): string {
  return text.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '');
}

function headingIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const match of withoutFences(text).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const slug = match[1].toLowerCase().replace(/[`*_~]/g, '')
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-');
    let id = slug;
    for (let suffix = 1; ids.has(id); suffix++) id = `${slug}-${suffix}`;
    ids.add(id);
  }
  return ids;
}

test('repository Markdown links resolve to local files and heading anchors', () => {
  const files = ['README.md', 'AGENTS.md', path.join('.github', 'copilot-instructions.md')].map(file => path.join(root, file))
    .concat(markdownFiles(path.join(root, 'docs')), markdownFiles(path.join(root, '.agents')));
  const broken: string[] = [];
  for (const file of files) {
    for (const match of withoutFences(fs.readFileSync(file, 'utf8'))
      .matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const link = match[1];
      if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(link)) continue;
      const [name, fragment] = link.split('#');
      const target = name ? path.resolve(path.dirname(file), decodeURIComponent(name)) : file;
      const relative = path.relative(root, target);
      assert.ok(!relative.startsWith('..') && !path.isAbsolute(relative),
        `Documentation link leaves repository: ${link}`);
      if (!fs.existsSync(target)) {
        broken.push(`${path.relative(root, file)}: ${link}`);
      } else if (fragment && target.endsWith('.md') &&
        !headingIds(fs.readFileSync(target, 'utf8')).has(decodeURIComponent(fragment))) {
        broken.push(`${path.relative(root, file)}: ${link} (missing heading)`);
      }
    }
  }
  assert.deepEqual(broken, []);
});
