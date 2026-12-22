import fs from 'node:fs';
import path from 'node:path';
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
const discovered = directories.flatMap(tests);
if (discovered.length === 0) throw new Error(`No TypeScript tests found under ${directories.join(', ')}.`);
let shard: { index: number; total: number } | undefined;
if (shardSetting !== undefined) {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shardSetting);
  if (!match || Number(match[1]) > Number(match[2]) || Number(match[2]) > discovered.length) {
    throw new Error(`Invalid --shard: ${shardSetting}. Expected index/total for ${discovered.length} test files.`);
  }
  shard = { index: Number(match[1]), total: Number(match[2]) };
}
// Browser regressions run serially within their files and dominate the run. node --test always sorts its
// files, which left the longest browser file as a serial tail; run() keeps this browser-first order.
const browser = discovered.filter(file => /\b(?:browserFixture|browserResult|runBrowserChecks)\(/.test(fs.readFileSync(file, 'utf8')));
if (shard?.total === 3) {
  const contacts = path.resolve(__dirname, '..', 'src', 'contacts');
  // Node shards by index modulo shard count. Start each shard with a different long-running file.
  const first = [
    path.join(contacts, 'preview', 'link-people.test.ts'),
    path.join(contacts, 'preview', 'connection-graph.test.ts'),
    path.join(contacts, 'sheet', 'friendship-tags.test.ts'),
  ];
  const order = new Map(first.map((file, index) => [file, index]));
  browser.sort((a, b) => (order.get(a) ?? first.length) - (order.get(b) ?? first.length));
}
const browserFiles = new Set(browser);
const files = [...browser, ...discovered.filter(file => !browserFiles.has(file))];
delete process.env.NODE_TEST_CONTEXT;
let failed = false;
// Test files inherit this process's execArgv, including --import tsx.
run({ files, shard, concurrency: process.env.HEARTBEAT_TEST_SERIAL === '1' ? 1 : 4,
  ...(testNamePatterns.length ? { testNamePatterns } : {}) })
  .on('test:fail', () => { failed = true; })
  .compose(process.stdout.isTTY ? new spec() : tap)
  .on('end', () => { process.exitCode = failed ? 1 : 0; })
  .pipe(process.stdout);