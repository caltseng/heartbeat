import { CollectionError } from '../core/lib.ts';

// Argument grammar of the official gwscli Sheets and Gmail commands, recorded from `gwscli <service> <command> --help`
// of gwscli 1.0.6.1026726559. Test fakes parse every invocation with it, so a command, flag, value or field-mask form
// the installed CLI rejects (it exits 1) fails in CI instead of on the owner's machine.
export const GWSCLI_VERSION = '1.0.6.1026726559';
type FlagType = 'string' | 'stringArray' | 'bool' | 'int';
interface Command { flags: Record<string, FlagType>; required: string[]; values?: Record<string, string[]> }
const COMMON: Record<string, FlagType> = { schema: 'bool', 'show-scopes': 'bool', help: 'bool', oauth_token: 'string' };
export const GWSCLI_SHEETS: Record<string, Command> = {
  get_spreadsheet: { required: ['spreadsheetId'], flags: { spreadsheetId: 'string', commentsIncluded: 'bool',
    fields: 'stringArray', includeGridData: 'bool', ranges: 'stringArray', ...COMMON } },
  get_values: { required: ['spreadsheetId', 'range'], flags: { range: 'string', spreadsheetId: 'string', ...COMMON } },
  update_spreadsheet: { required: ['spreadsheetId', 'requests'], flags: { requests: 'stringArray', spreadsheetId: 'string',
    writeControl: 'string', ...COMMON } }
};
// Gmail commands take no --fields mask: gwscli rejects it as an unknown flag.
export const GWSCLI_GMAIL: Record<string, Command> = {
  search_threads: { required: [], flags: { includeTrash: 'bool', pageSize: 'int', pageToken: 'string', query: 'string',
    view: 'string', ...COMMON },
  values: { view: ['THREAD_VIEW_MINIMAL', 'THREAD_VIEW_METADATA_ONLY', 'THREAD_VIEW_IDS_ONLY', 'THREAD_VIEW_SUMMARY'] } },
  get_thread: { required: ['threadId'], flags: { messageFormat: 'string', threadId: 'string', ...COMMON },
    values: { messageFormat: ['PLAIN_TEXT', 'FULL_CONTENT', 'MINIMAL', 'METADATA_ONLY'] } }
};
const SERVICES: Record<string, Record<string, Command>> = { sheets: GWSCLI_SHEETS, gmail: GWSCLI_GMAIL };
// `--fields` takes hierarchical dot paths, one per flag (for example sheets.properties.sheetId).
const FIELD_PATH = /^[A-Za-z]+(\.[A-Za-z]+)*$/;

export interface GwscliCall { service: string; command: string; flags: Map<string, string[]>; help: boolean }

function reject(message: string): never { throw new CollectionError('gwscli_failed', message); }

// Parses one argv the way gwscli does, or throws as gwscli's exit 1 would.
export function parseGwscli(args: string[]): GwscliCall {
  const service = SERVICES[args[0]];
  if (!service) reject(`unknown service: ${args[0]}`);
  const command = Object.hasOwn(service, args[1]) ? service[args[1]] : undefined;
  if (!command) reject(`unknown command: ${args[1]}`);
  const flags = new Map<string, string[]>();
  for (let index = 2; index < args.length; index++) {
    const arg = args[index] === '-h' ? '--help' : args[index];
    const match = /^--([A-Za-z_-]+)(?:=([\s\S]*))?$/.exec(arg);
    if (!match) reject(`unexpected argument: ${arg}`);
    const name = match[1];
    let value: string | undefined = match[2];
    const type = command.flags[name];
    if (!type) reject(`unknown flag: --${name}`);
    if (type === 'bool') {
      if (value !== undefined && value !== 'true' && value !== 'false') reject(`invalid boolean for --${name}: ${value}`);
      value ??= 'true';
    } else if (value === undefined) {
      if (index + 1 >= args.length) reject(`flag needs an argument: --${name}`);
      value = args[++index];
    }
    if (type !== 'stringArray' && flags.has(name)) reject(`--${name} given more than once`);
    if (type === 'int' && !/^-?\d+$/.test(value)) reject(`invalid argument "${value}" for "--${name}" flag`);
    const allowed = command.values?.[name];
    if (allowed && !allowed.includes(value)) reject(`invalid value for --${name}: ${value}`);
    flags.set(name, [...flags.get(name) ?? [], value]);
  }
  const help = flags.get('help')?.[0] === 'true';
  if (help || flags.get('schema')?.[0] === 'true') return { service: args[0], command: args[1], flags, help };
  for (const name of command.required) if (!flags.get(name)?.[0]) reject(`required flag "${name}" not set`);
  const pageSize = flags.get('pageSize')?.[0];
  if (pageSize !== undefined && (Number(pageSize) < 0 || Number(pageSize) > 50)) reject('pageSize must be between 1 and 50');
  for (const field of flags.get('fields') ?? []) if (!FIELD_PATH.test(field)) reject(`Invalid field: ${field}`);
  for (const request of flags.get('requests') ?? []) {
    let parsed: unknown;
    try { parsed = JSON.parse(request); } catch { reject('Each --requests value must be one JSON Request object.'); }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== 1)
      reject('Each --requests value must be one JSON Request object.');
  }
  return { service: args[0], command: args[1], flags, help };
}

// The flag lines of the recorded help, in the layout `gwscli sheets <command> --help` prints.
export function gwscliHelp(name: string): string {
  const command = GWSCLI_SHEETS[name];
  const lines = Object.entries(command.flags).filter(([flag]) => !(flag in COMMON))
    .map(([flag, type]) => `      --${flag}${type === 'bool' ? '' : ` ${type}`}   ${command.required.includes(flag) ? 'Required.' : 'Optional.'}`);
  return `Usage:\n  gwscli sheets ${name} [flags]\n\nFlags:\n${lines.join('\n')}\n` +
    (name === 'update_spreadsheet' ? '\n- `updateCells`: Updates many cells at once.\n' : '');
}

// A synthetic mailbox served in the shapes gwscli 1.0.6 prints (`{"content": ...}`; recorded from `--schema`). Each
// fixture message carries content fields so a request for any format other than METADATA_ONLY (or a thread view other
// than THREAD_VIEW_IDS_ONLY) visibly returns subject, snippet or body.
export interface FakeGmailMessage {
  id: string; date?: string; historyId?: string; internalDate?: string; labelIds?: string[]; sender?: string;
  toRecipients?: string[]; ccRecipients?: string[]; bccRecipients?: string[];
  addressDisplayNames?: { emailAddress: string; displayName: string } | { emailAddress: string; displayName: string }[];
  subject?: string; snippet?: string; plaintextBody?: string;
}
const CONTENT_FIELDS = ['subject', 'snippet', 'plaintextBody'];
export function fakeGmail(threads: { id: string; messages: FakeGmailMessage[] }[]) {
  const calls: GwscliCall[] = [], printed: Buffer[] = [];
  const print = (content: unknown) => {
    const bytes = Buffer.from(JSON.stringify({ content }, null, 2) + '\n');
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
    if (call.command === 'get_thread') {
      const thread = threads.find(item => item.id === call.flags.get('threadId')[0]);
      if (!thread) reject('Requested entity was not found.');
      const format = call.flags.get('messageFormat')?.[0] ?? 'PLAIN_TEXT';
      return print({ id: thread.id, messageCount: thread.messages.length, viewUrl: `https://mail.google.com/mail/#all/${thread.id}`,
        messages: thread.messages.map(item => message(thread.id, item, format)) });
    }
    const query = call.flags.get('query')?.[0] ?? '';
    const after = /after:(\d{4})\/(\d\d)\/(\d\d)/.exec(query), before = /before:(\d{4})\/(\d\d)\/(\d\d)/.exec(query);
    const day = (match: RegExpExecArray | null) => match ? `${match[1]}-${match[2]}-${match[3]}` : null;
    const matching = threads.filter(thread => thread.messages.some(item => item.date !== undefined &&
      (day(after) === null || item.date.slice(0, 10) >= day(after)) && (day(before) === null || item.date.slice(0, 10) < day(before))));
    const size = Number(call.flags.get('pageSize')?.[0] ?? 0) || 20, offset = Number(call.flags.get('pageToken')?.[0]?.slice(5) ?? 0);
    const page = matching.slice(offset, offset + size), view = call.flags.get('view')?.[0] ?? 'THREAD_VIEW_MINIMAL';
    if (!page.length && offset + size >= matching.length) return print({});
    return print({ threads: page.map(thread => view === 'THREAD_VIEW_IDS_ONLY' ? { id: thread.id } :
      { id: thread.id, messages: thread.messages.slice(0, 5).map(item => message(thread.id, item, 'MINIMAL')) }),
    ...(offset + size < matching.length ? { nextPageToken: `page-${offset + size}` } : {}),
    resultCountEstimate: String(matching.length) });
  };
  return { execute, calls, printed };
}