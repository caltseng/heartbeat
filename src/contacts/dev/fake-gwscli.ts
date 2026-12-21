import fs from 'node:fs';
import path from 'node:path';
import { CollectionError } from '../core/lib.ts';

// The gwscli contract snapshot: `version`, `--help` and `--schema` output of the installed official gwscli for every
// command Heartbeat calls, refreshed with scripts/gwscli-contract.ts. Test fakes take their commands, flags, flag values
// and response shapes from it, so a call the installed CLI rejects (it exits 1) or a response shape it never prints
// fails in CI instead of on the owner's machine.
export const GWSCLI_CONTRACT_DIR = path.join(__dirname, 'gwscli-contract');
export const GWSCLI_CONTRACT_COMMANDS = [['sheets', 'get_spreadsheet'], ['sheets', 'update_values'],
  ['sheets', 'update_spreadsheet'], ['gmail', 'search_threads'], ['gmail', 'get_thread'], ['people', 'search_contacts'],
  ['auth', 'status']] as const;
export const contractFile = (service: string, command: string, kind: 'help' | 'schema') =>
  `${service}.${command}.${kind}.${kind === 'help' ? 'txt' : 'json'}`;

type FlagType = 'string' | 'stringArray' | 'bool' | 'int';
interface Flag { type: FlagType; required: boolean; values?: string[]; max?: number }
interface Command { flags: Record<string, Flag>; help: string; schema?: Buffer }
interface Contract { version: string; commands: Map<string, Command> }
let loaded: Contract | undefined;

const readText = (name: string) => fs.readFileSync(path.join(GWSCLI_CONTRACT_DIR, name), 'utf8').replace(/\r\n/g, '\n');

// Reads the flag table of `--help`: `      --name type   Required. ...`; a flag without a type is a boolean.
function parseHelp(help: string): Record<string, Flag> {
  const flags: Record<string, Flag> = Object.create(null);
  let section = false;
  for (const line of help.split('\n')) {
    if (/^(?:Global )?Flags:$/.test(line)) { section = true; continue; }
    if (!line.startsWith(' ')) { section = false; continue; }
    if (!section) continue;
    // Indented lines that do not start a flag continue the previous flag's description.
    if (!/^\s+(?:-\w, )?--/.test(line)) continue;
    const match = /^\s+(?:-\w, )?--([A-Za-z_-]+)(?: (\w+))?\s{2,}(.*)$/.exec(line);
    if (!match || match[2] && !['string', 'stringArray', 'int'].includes(match[2])) throw new Error(`Unrecognized gwscli help line: ${line}`);
    const [, name, type, description] = match;
    const flag: Flag = { type: (type ?? 'bool') as FlagType, required: description.startsWith('Required.') };
    // A flag documented with an upper-case default takes only the upper-case values its help names.
    if (type === 'string' && /Defaults to '[A-Z][A-Z_]+'/.test(description))
      flag.values = [...new Set([...description.matchAll(/'([A-Z][A-Z_]*[A-Z])'/g)].map(value => value[1]))];
    const max = /maximum allowed value is (\d+)/.exec(description);
    if (type === 'int' && max) flag.max = Number(max[1]);
    flags[name] = flag;
  }
  return flags;
}

export function gwscliContract(): Contract {
  if (loaded) return loaded;
  const commands = new Map<string, Command>();
  for (const [service, command] of GWSCLI_CONTRACT_COMMANDS) {
    const help = readText(contractFile(service, command, 'help'));
    const schemaFile = path.join(GWSCLI_CONTRACT_DIR, contractFile(service, command, 'schema'));
    commands.set(`${service} ${command}`, { flags: parseHelp(help), help,
      ...(fs.existsSync(schemaFile) ? { schema: fs.readFileSync(schemaFile) } : {}) });
  }
  loaded = { version: /^gwscli version (\S+)$/m.exec(readText('version.txt'))[1], commands };
  return loaded;
}

// `--fields` takes hierarchical dot paths, one per flag (for example sheets.properties.sheetId).
const FIELD_PATH = /^[A-Za-z]+(\.[A-Za-z]+)*$/;

export interface GwscliCall { service: string; command: string; flags: Map<string, string[]>; help: boolean }

function reject(message: string): never { throw new CollectionError('gwscli_failed', message); }

function command(service: string, name: string): Command {
  const { commands } = gwscliContract();
  if (![...commands.keys()].some(key => key.startsWith(`${service} `))) reject(`unknown service: ${service}`);
  return commands.get(`${service} ${name}`) ?? reject(`unknown command: ${name}`);
}

// Parses one argv the way gwscli does, or throws as gwscli's exit 1 would.
export function parseGwscli(args: string[]): GwscliCall {
  const spec = command(args[0], args[1]);
  const flags = new Map<string, string[]>();
  for (let index = 2; index < args.length; index++) {
    const arg = args[index] === '-h' ? '--help' : args[index];
    const match = /^--([A-Za-z_-]+)(?:=([\s\S]*))?$/.exec(arg);
    if (!match) reject(`unexpected argument: ${arg}`);
    const name = match[1];
    let value: string | undefined = match[2];
    const flag = Object.hasOwn(spec.flags, name) ? spec.flags[name] : reject(`unknown flag: --${name}`);
    if (flag.type === 'bool') {
      if (value !== undefined && value !== 'true' && value !== 'false') reject(`invalid boolean for --${name}: ${value}`);
      value ??= 'true';
    } else if (value === undefined) {
      if (index + 1 >= args.length) reject(`flag needs an argument: --${name}`);
      value = args[++index];
    }
    if (flag.type !== 'stringArray' && flags.has(name)) reject(`--${name} given more than once`);
    if (flag.type === 'int' && !/^-?\d+$/.test(value)) reject(`invalid argument "${value}" for "--${name}" flag`);
    if (flag.type === 'int' && (Number(value) < 0 || flag.max !== undefined && Number(value) > flag.max))
      reject(`--${name} must be between 0 and ${flag.max}`);
    if (flag.values && !flag.values.includes(value)) reject(`invalid value for --${name}: ${value}`);
    flags.set(name, [...flags.get(name) ?? [], value]);
  }
  const help = flags.get('help')?.[0] === 'true';
  if (help || flags.get('schema')?.[0] === 'true') return { service: args[0], command: args[1], flags, help };
  for (const [name, flag] of Object.entries(spec.flags)) if (flag.required && !flags.get(name)?.[0]) reject(`required flag "${name}" not set`);
  for (const field of flags.get('fields') ?? []) if (!FIELD_PATH.test(field)) reject(`Invalid field: ${field}`);
  for (const request of flags.get('requests') ?? []) {
    let parsed: unknown;
    try { parsed = JSON.parse(request); } catch { reject('Each --requests value must be one JSON Request object.'); }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== 1)
      reject('Each --requests value must be one JSON Request object.');
  }
  return { service: args[0], command: args[1], flags, help };
}

// What the installed gwscli prints for `<service> <command> --help` and `--schema`, and the flags its help lists.
export const gwscliHelp = (service: string, name: string) => command(service, name).help;
export const gwscliFlags = (service: string, name: string) => command(service, name).flags;
export function gwscliSchema(service: string, name: string): Buffer {
  return command(service, name).schema ?? reject('unknown flag: --schema');
}

type Schema = { type?: string; properties?: Record<string, Schema>; additionalProperties?: Schema | boolean; items?: Schema;
  $ref?: string; enum?: unknown[]; $defs?: Record<string, Schema> };
function conform(schema: Schema, value: unknown, root: Schema, where: string): void {
  const fail: (problem: string) => never = problem => { throw new Error(`gwscli ${GWSCLI_VERSION()} never prints ${where}: ${problem}`); };
  if (schema.$ref) {
    const name = /^#\/\$defs\/(\w+)$/.exec(schema.$ref)?.[1];
    return conform(name && root.$defs?.[name] || fail(`unresolved ${schema.$ref}`), value, root, where);
  }
  if (schema.enum && !schema.enum.includes(value)) fail(`not one of ${schema.enum.join(', ')}`);
  switch (schema.type) {
    case 'object':
      if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('expected an object');
      for (const [key, item] of Object.entries(value)) {
        const property = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key]
          : typeof schema.additionalProperties === 'object' ? schema.additionalProperties : fail(`unknown field ${key}`);
        conform(property, item, root, `${where}.${key}`);
      }
      return;
    case 'array':
      if (!Array.isArray(value)) fail('expected an array');
      if (schema.items) value.forEach((item, index) => conform(schema.items, item, root, `${where}[${index}]`));
      return;
    case 'string': if (typeof value !== 'string') fail('expected a string'); return;
    case 'integer': if (!Number.isInteger(value)) fail('expected an integer'); return;
    case 'number': if (typeof value !== 'number') fail('expected a number'); return;
    case 'boolean': if (typeof value !== 'boolean') fail('expected a boolean'); return;
    case undefined: return;
    default: fail(`unsupported schema type ${schema.type}`);
  }
}

// Throws unless `response` has the shape `<service> <name> --schema` documents, wrapper included.
export function checkGwscliResponse(service: string, name: string, response: unknown) {
  const root = JSON.parse(gwscliSchema(service, name).toString()) as Schema;
  conform(root, response, root, `${service} ${name} output`);
}

// The bytes a fake prints for one response, after checking it against the snapshot.
export function gwscliOutput(service: string, name: string, response: unknown): Buffer {
  checkGwscliResponse(service, name, response);
  return Buffer.from(JSON.stringify(response, null, 2) + '\n');
}

export const GWSCLI_VERSION = () => gwscliContract().version;

export function fakeSheetGrid(title: string, values: (string | number | boolean | null)[][]): Buffer {
  const rowData = values.map(row => ({ values: row.map(value => {
    if (value === null || value === '') return {};
    const effectiveValue = typeof value === 'boolean' ? { boolValue: value } :
      typeof value === 'number' ? { numberValue: value } : { stringValue: value };
    return { effectiveValue, formattedValue: typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value) };
  }) }));
  return gwscliOutput('sheets', 'get_spreadsheet', { content: { sheets: [{ properties: { title }, data: [{ rowData }] }] } });
}

// A synthetic mailbox served in the shapes the snapshot's `--schema` documents. Each fixture message carries content
// fields so a request for any format other than METADATA_ONLY (or a thread view other than THREAD_VIEW_IDS_ONLY or
// THREAD_VIEW_METADATA_ONLY)
// visibly returns subject, snippet or body.
export interface FakeGmailMessage {
  id: string; date?: string; historyId?: string; internalDate?: string; labelIds?: string[]; sender?: string;
  toRecipients?: string[]; ccRecipients?: string[]; bccRecipients?: string[];
  addressDisplayNames?: { emailAddress: string; displayName: string }[];
  subject?: string; snippet?: string; plaintextBody?: string;
}
// The Gmail query subset the Gmail producer sends: whitespace-separated terms that must all hold, `{...}` OR groups, and
// `after:`/`before:` dates, `in:sent`, `from:me`, `from:`/`to:` addresses and negated `category:`/`in:spam`/`in:trash`.
// Any other term fails loudly, so a producer query the fake cannot evaluate is never silently matched. Spam and trash are
// excluded unless asked for, as in Gmail.
export function gmailQuery(query: string): (item: FakeGmailMessage) => boolean {
  const term = (raw: string): (item: FakeGmailMessage) => boolean => {
    const labels = (item: FakeGmailMessage) => item.labelIds ?? [];
    const negated = raw.startsWith('-'), body = negated ? raw.slice(1) : raw;
    const [operator, value] = [body.slice(0, body.indexOf(':')), body.slice(body.indexOf(':') + 1)];
    let test: (item: FakeGmailMessage) => boolean;
    const date = /^(\d{4})\/(\d\d)\/(\d\d)$/.exec(value), day = date ? `${date[1]}-${date[2]}-${date[3]}` : '';
    if (!negated && operator === 'after' && date) test = item => item.date !== undefined && item.date.slice(0, 10) >= day;
    else if (!negated && operator === 'before' && date) test = item => item.date !== undefined && item.date.slice(0, 10) < day;
    else if (!negated && body === 'in:sent' || body === 'from:me' && !negated) test = item => labels(item).includes('SENT');
    else if (!negated && (operator === 'from' || operator === 'to') && /^[^\s{}:]+@[^\s{}:]+$/.test(value))
      test = item => operator === 'from' ? item.sender?.toLowerCase() === value :
        (item.toRecipients ?? []).some(address => address.toLowerCase() === value);
    else if (negated && operator === 'category' && /^[a-z]+$/.test(value))
      test = item => !labels(item).includes(`CATEGORY_${value.toUpperCase()}`);
    else if (negated && (body === 'in:spam' || body === 'in:trash'))
      test = item => !labels(item).includes(body === 'in:spam' ? 'SPAM' : 'TRASH');
    else reject(`the fake Gmail search cannot evaluate: ${raw}`);
    return test;
  };
  const parts = query.match(/\{[^{}]*\}|\S+/g) ?? [];
  const clauses = parts.map(part => {
    if (!part.startsWith('{')) return term(part);
    const options = part.slice(1, -1).split(/\s+/).filter(Boolean).map(term);
    if (!options.length) reject('empty OR group');
    return (item: FakeGmailMessage) => options.some(option => option(item));
  });
  return item => !(item.labelIds ?? []).some(label => label === 'SPAM' || label === 'TRASH') && clauses.every(clause => clause(item));
}
const CONTENT_FIELDS = ['subject', 'snippet', 'plaintextBody'];
export function fakeGmail(threads: { id: string; messages: FakeGmailMessage[] }[]) {
  const calls: GwscliCall[] = [], printed: Buffer[] = [];
  const print = (call: GwscliCall, response: unknown) => {
    const bytes = gwscliOutput(call.service, call.command, response);
    printed.push(bytes);
    return bytes;
  };
  const message = (threadId: string, item: FakeGmailMessage, format: string) => {
    const shown = Object.fromEntries(Object.entries(item).filter(([key]) => format !== 'METADATA_ONLY' || !CONTENT_FIELDS.includes(key)));
    return { ...shown, threadId, sizeEstimate: 1234, viewUrl: `https://mail.google.com/mail/#all/${item.id}` };
  };
  const execute = (args: string[]): Buffer => {
    const call = parseGwscli(args);
    calls.push(call);
    if (call.service !== 'gmail') reject('the fake mailbox serves gmail only');
    if (call.help) return Buffer.from(gwscliHelp(call.service, call.command));
    if (call.flags.get('schema')?.[0] === 'true') return gwscliSchema(call.service, call.command);
    if (call.command === 'get_thread') {
      const thread = threads.find(item => item.id === call.flags.get('threadId')[0]);
      if (!thread) reject('Requested entity was not found.');
      const format = call.flags.get('messageFormat')?.[0] ?? 'PLAIN_TEXT';
      return print(call, { id: thread.id, messageCount: thread.messages.length, viewUrl: `https://mail.google.com/mail/#all/${thread.id}`,
        messages: thread.messages.map(item => message(thread.id, item, format)) });
    }
    const matches = gmailQuery(call.flags.get('query')?.[0] ?? '');
    // Gmail matches a thread when any of its messages matches, and orders threads by their latest activity.
    const latest = (thread: { messages: FakeGmailMessage[] }) => thread.messages.reduce((max, item) => item.date > max ? item.date : max, '');
    const matching = threads.filter(thread => thread.messages.some(matches)).sort((a, b) => latest(b).localeCompare(latest(a)));
    const size = Number(call.flags.get('pageSize')?.[0] ?? 0) || 20, offset = Number(call.flags.get('pageToken')?.[0]?.slice(5) ?? 0);
    const page = matching.slice(offset, offset + size), view = call.flags.get('view')?.[0] ?? 'THREAD_VIEW_MINIMAL';
    if (!page.length && offset + size >= matching.length) return print(call, {});
    // Summaries show only the five newest messages (in chronological order), so an older matching message can be hidden.
    const newest = (thread: { messages: FakeGmailMessage[] }) =>
      thread.messages.slice().sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')).slice(-5);
    return print(call, { threads: page.map(thread => view === 'THREAD_VIEW_IDS_ONLY' ? { id: thread.id } :
      view === 'THREAD_VIEW_METADATA_ONLY' ? { id: thread.id, messageCount: thread.messages.length,
        viewUrl: `https://mail.google.com/mail/#all/${thread.id}`,
        messages: newest(thread).map(item => message(thread.id, item, 'METADATA_ONLY')) } :
        { id: thread.id, messages: thread.messages.slice(0, 5).map(item => message(thread.id, item, 'MINIMAL')) }),
    ...(offset + size < matching.length ? { nextPageToken: `page-${offset + size}` } : {}),
    resultCountEstimate: String(matching.length) });
  };
  return { execute, calls, printed };
}
