import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { run } from 'node:test';
import { spec, tap } from 'node:test/reporters';

function tests(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(entry => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? tests(file) : entry.name.endsWith('.test.ts') ? [path.resolve(file)] : [];
    });
}

const root = path.resolve(__dirname, '..');
const registryPath = path.join(root, '.github', 'quarantine.json');
const registry: { quarantined?: unknown } | null = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
if (!Array.isArray(registry?.quarantined)) throw new Error(`Expected a quarantined array in ${registryPath}.`);
const quarantine = new Map<string, string>();
for (const entry of registry.quarantined as unknown[]) {
  if (!entry || typeof entry !== 'object' || !('test' in entry) || typeof entry.test !== 'string' ||
      !entry.test.endsWith('.test.ts') || !('item' in entry) || typeof entry.item !== 'string' || !entry.item.trim()) {
    throw new Error(`Expected test file paths and Phalanx item IDs in ${registryPath}.`);
  }
  const file = path.resolve(root, entry.test);
  if (!/^(?:scripts|src)\//.test(entry.test) ||
      path.relative(root, file).split(path.sep).join('/') !== entry.test ||
      !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Invalid quarantined test path in ${registryPath}: ${entry.test}`);
  }
  const canonical = fs.realpathSync.native(file);
  if (path.relative(fs.realpathSync.native(root), canonical).split(path.sep).join('/') !== entry.test) {
    throw new Error(`Use the canonical quarantined test path in ${registryPath}: ${entry.test}`);
  }
  quarantine.set(canonical, `quarantined: ${entry.test} (Phalanx item ${entry.item})`);
}

const args = process.argv.slice(2);
const split = args.findIndex(arg => arg.startsWith('-'));
const directories = split === -1 ? args : args.slice(0, split);
const options = split === -1 ? [] : args.slice(split);
const testNamePatterns: string[] = [];
let shardSetting: string | undefined;
for (let index = 0; index < options.length; index++) {
  const option = options[index];
  if (option.startsWith('--test-name-pattern=')) testNamePatterns.push(option.slice('--test-name-pattern='.length));
  else if (option === '--test-name-pattern' && index + 1 < options.length) testNamePatterns.push(options[++index]);
  else if (option.startsWith('--shard=') && shardSetting === undefined) shardSetting = option.slice('--shard='.length);
  else throw new Error(`Unsupported or repeated test runner option: ${option}. Use --test-name-pattern=<pattern> or --shard=<index>/<total>.`);
}
if (directories.length === 0) directories.push('scripts', 'src');
const selected = directories.flatMap(tests);
if (selected.length === 0) throw new Error(`No TypeScript tests found under ${directories.join(', ')}.`);
const quarantinedMessages = new Set<string>();
const discovered = quarantine.size ? selected.filter(file => {
  const message = quarantine.get(fs.realpathSync.native(file));
  if (message) quarantinedMessages.add(message);
  return !message;
}) : selected;
let shard: { index: number; total: number } | undefined;
if (shardSetting !== undefined) {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shardSetting);
  if (!match || Number(match[1]) > Number(match[2]) || Number(match[2]) > selected.length) {
    throw new Error(`Invalid --shard: ${shardSetting}. Expected index/total for ${selected.length} test files.`);
  }
  shard = { index: Number(match[1]), total: Number(match[2]) };
}
// Browser regressions run serially within their files and dominate the run. node --test always sorts its
// files, which left the longest browser file as a serial tail; run() keeps this browser-first order.
const browser = discovered.filter(file => /\b(?:browserFixture|browserResult|runBrowserChecks)\(/.test(fs.readFileSync(file, 'utf8')));
if (shard?.total === 3) {
  const contacts = path.join(root, 'src', 'contacts');
  // Node shards by index modulo shard count. Start each shard with a different long-running file.
  const first = [
    path.join(contacts, 'preview', 'link-people.test.ts'),
    path.join(contacts, 'preview', 'connection-graph.test.ts'),
    path.join(contacts, 'sheet', 'friendship-tags.test.ts'),
  ];
  const order = new Map(first.map((file, index) => [file, index]));
  browser.sort((a, b) => (order.get(a) ?? first.length) - (order.get(b) ?? first.length));
}
// Latency budgets measure wall-clock time, which three other concurrent test files can more than double, so
// *.latency.test.ts files run one at a time after the concurrent phase.
const latency = (file: string) => file.endsWith('.latency.test.ts');
const browserFiles = new Set(browser);
const files = [...browser, ...discovered.filter(file => !browserFiles.has(file))].filter(file => !latency(file));
const latencyFiles = discovered.filter(latency).filter((_, index) => !shard || index % shard.total === shard.index - 1);
delete process.env.NODE_TEST_CONTEXT;
let failed = false;
const SUMMARY = new Set(['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo', 'duration_ms']);
// One reporter covers both phases: root plans and summary counts are added up and top-level tests numbered on.
async function* phases() {
  const totals = new Map<string, number>();
  let planned = 0, numbered = 0;
  for (const message of quarantinedMessages) {
    yield { type: 'test:diagnostic', data: { nesting: 0, message } };
  }
  for (const phase of [{ files, shard, concurrency: process.env.HEARTBEAT_TEST_SERIAL === '1' ? 1 : 4 },
    { files: latencyFiles, concurrency: 1 }]) {
    if (!phase.files.length) continue;
    let last = 0;
    // Test files inherit this process's execArgv, including --import tsx.
    for await (const event of run({ ...phase, ...(testNamePatterns.length ? { testNamePatterns } : {}) })) {
      if (event.type === 'test:fail') failed = true;
      if (event.data.nesting === 0) {
        if (event.type === 'test:plan') { planned += event.data.count; continue; }
        const summary = event.type === 'test:diagnostic' && /^(\w+) (\d+(?:\.\d+)?)$/.exec(event.data.message);
        if (summary && SUMMARY.has(summary[1])) {
          totals.set(summary[1], (totals.get(summary[1]) ?? 0) + Number(summary[2]));
          continue;
        }
        if (event.type === 'test:pass' || event.type === 'test:fail') {
          last = Math.max(last, event.data.testNumber);
          event.data.testNumber += numbered;
        }
      }
      yield event;
    }
    numbered += last;
  }
  yield { type: 'test:plan', data: { nesting: 0, count: planned } };
  for (const name of SUMMARY) {
    yield { type: 'test:diagnostic', data: { nesting: 0, message: `${name} ${totals.get(name) ?? 0}` } };
  }
}
Readable.from(phases())
  .compose(process.stdout.isTTY ? new spec() : tap)
  .on('end', () => { process.exitCode = failed ? 1 : 0; })
  .pipe(process.stdout);