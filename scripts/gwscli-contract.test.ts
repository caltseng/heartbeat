import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../src/contacts/core/lib.ts';
import { GWSCLI_CONTRACT_COMMANDS, GWSCLI_CONTRACT_DIR, GWSCLI_VERSION, checkGwscliResponse, contractFile, gwscliFlags,
  parseGwscli } from '../src/contacts/dev/fake-gwscli.ts';
import { accountData } from './gwscli-contract.ts';

const SERVICES = new Set<string>(GWSCLI_CONTRACT_COMMANDS.map(([service]) => service));

function stringEnd(source: string, start: number): number {
  for (let index = start + 1; index < source.length; index++) {
    if (source[index] === '\\') index++;
    else if (source[index] === source[start]) return index;
  }
  return source.length;
}

// Every array literal that starts with a gwscli service and passes a `--flag` is a gwscli argv; each must name a
// snapshot command literally and pass only literal flag names (and listed values) that command's help accepts.
function gwscliCallProblems(source: string, file: string): string[] {
  const problems: string[] = [];
  for (const start of source.matchAll(/\[\s*(['"])(\w+)\1\s*,/g)) {
    if (!SERVICES.has(start[2])) continue;
    let depth = 0, end = start.index;
    for (; end < source.length; end++) {
      const char = source[end];
      if (char === '\'' || char === '"' || char === '`') end = stringEnd(source, end);
      else if ('[({'.includes(char)) depth++;
      else if (')]}'.includes(char) && --depth === 0) break;
    }
    const literal = source.slice(start.index, end + 1);
    const strings = [...literal.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map(match => ({ quote: match[1], text: match[2] }));
    if (!strings.some(item => item.text.startsWith('--'))) continue;
    const where = `${file}:${source.slice(0, start.index).split('\n').length}`;
    const command = /^\[\s*(['"])\w+\1\s*,\s*(['"])(\w+)\2/.exec(literal)?.[3];
    if (!command || !GWSCLI_CONTRACT_COMMANDS.some(([service, name]) => service === start[2] && name === command)) {
      problems.push(`${where}: gwscli ${start[2]} ${command ?? '<not a literal>'} is not in the contract snapshot`);
      continue;
    }
    const flags = gwscliFlags(start[2], command);
    strings.forEach((item, index) => {
      if (!item.text.startsWith('--')) return;
      const [, name, value] = /^--([A-Za-z_-]*)(?:=(.*))?$/s.exec(item.text) ?? [];
      if (!name) return problems.push(`${where}: gwscli flag names must be literal: ${item.text}`);
      if (!Object.hasOwn(flags, name)) return problems.push(`${where}: gwscli ${start[2]} ${command} has no --${name}`);
      const next = strings[index + 1];
      const given = value ?? (next && !next.text.startsWith('--') ? next.text : undefined);
      if (flags[name].values && given !== undefined && !given.includes('${') && !flags[name].values.includes(given))
        problems.push(`${where}: gwscli ${start[2]} ${command} --${name} takes ${flags[name].values.join(', ')}, not ${given}`);
    });
  }
  return problems;
}

function codeFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : codeFiles(file);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [file] : [];
  });
}

test('the gwscli contract snapshot covers every command Heartbeat calls, from gwscli 1.0.6, with no account data', () => {
  assert.match(GWSCLI_VERSION(), /^1\.0\.6\./);
  const expected = ['version.txt', ...GWSCLI_CONTRACT_COMMANDS.flatMap(([service, command]) => [contractFile(service, command, 'help'),
    ...(service === 'auth' ? [] : [contractFile(service, command, 'schema')])])].sort();
  assert.deepEqual(fs.readdirSync(GWSCLI_CONTRACT_DIR).sort(), expected);
  for (const name of expected) {
    const text = fs.readFileSync(path.join(GWSCLI_CONTRACT_DIR, name), 'utf8');
    assert.ok(!accountData(text), `${name} must hold no account data`);
    if (name.endsWith('.json')) JSON.parse(text);
  }
  assert.equal(accountData('Signed in as someone@gmail.com'), true);
  assert.equal(accountData('for example alice@example.com'), false);
});

test('code calls only gwscli commands, flags and values in the contract snapshot', () => {
  const problems = [path.join(REPO_ROOT, 'src'), path.join(REPO_ROOT, 'scripts')].flatMap(codeFiles)
    .flatMap(file => gwscliCallProblems(fs.readFileSync(file, 'utf8'), path.relative(REPO_ROOT, file)));
  assert.deepEqual(problems, []);
  const seeded = [
    "run(['sheets', 'batch_update_values', `--spreadsheetId=${id}`]);",
    "run(['sheets', 'get_spreadsheet', `--spreadsheet_id=${id}`, '--ranges=A1:B2']);",
    "run(['sheets', 'get_spreadsheet', `--${flag}=${id}`]);",
    "run(['gmail', 'get_thread', '--threadId', id, '--messageFormat', 'METADATA']);",
    "run(['gmail', command, '--help']);"];
  assert.deepEqual(seeded.map(source => gwscliCallProblems(source, 'seeded.ts').length), [1, 1, 1, 1, 1]);
  assert.deepEqual(gwscliCallProblems("run(['gmail', 'get_thread', '--threadId', id, '--messageFormat', 'METADATA_ONLY']);", 'ok.ts'), []);
});

test('fakes accept only snapshot commands, flags and response shapes', () => {
  for (const [args, message] of [
    [['sheets', 'batch_update_values', '--spreadsheetId=s'], /unknown command/],
    [['sheets', 'get_values', '--spreadsheetId=s', '--range=A1:B2'], /unknown command/],
    [['sheets', 'get_spreadsheet', '--spreadsheet_id=s', '--ranges=A1:B2'], /unknown flag/],
    [['people', 'search_contacts', '--maxResults=31'], /between 0 and 30/],
    [['auth', 'status', '--schema'], /unknown flag/],
    [['sheets', 'update_values', '--spreadsheetId=s', '--range=A1'], /required flag "values"/]] as const) {
    assert.throws(() => parseGwscli([...args]), message);
  }
  assert.throws(() => checkGwscliResponse('gmail', 'get_thread', { id: 't', messages: [{ id: 'm', payload: { headers: [] } }] }),
    /unknown field payload/);
  assert.throws(() => checkGwscliResponse('gmail', 'get_thread', { id: 't', messages: [{ id: 'm',
    addressDisplayNames: { emailAddress: 'a@example.invalid', displayName: 'A' } }] }), /expected an array/);
  assert.throws(() => checkGwscliResponse('sheets', 'get_spreadsheet', { values: [['a']] }), /unknown field values/);
  assert.throws(() => checkGwscliResponse('sheets', 'get_spreadsheet', { sheets: [] }), /unknown field sheets/);
  checkGwscliResponse('sheets', 'get_spreadsheet', { content: { sheets: [] } });
  checkGwscliResponse('people', 'search_contacts', { results: [{ name: 'Fixture', email: 'f@example.invalid' }] });
});
