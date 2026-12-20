import { CollectionError } from '../core/lib.ts';

// Argument grammar of the official gwscli Sheets commands, recorded from `gwscli sheets <command> --help` of
// gwscli 1.0.6.1026726559. Test fakes parse every invocation with it, so a command, flag or field-mask form
// the installed CLI rejects (it exits 1) fails in CI instead of on the owner's machine.
export const GWSCLI_VERSION = '1.0.6.1026726559';
type FlagType = 'string' | 'stringArray' | 'bool';
interface Command { flags: Record<string, FlagType>; required: string[] }
const COMMON: Record<string, FlagType> = { schema: 'bool', 'show-scopes': 'bool', help: 'bool', oauth_token: 'string' };
export const GWSCLI_SHEETS: Record<string, Command> = {
  get_spreadsheet: { required: ['spreadsheetId'], flags: { spreadsheetId: 'string', commentsIncluded: 'bool',
    fields: 'stringArray', includeGridData: 'bool', ranges: 'stringArray', ...COMMON } },
  get_values: { required: ['spreadsheetId', 'range'], flags: { range: 'string', spreadsheetId: 'string', ...COMMON } },
  update_spreadsheet: { required: ['spreadsheetId', 'requests'], flags: { requests: 'stringArray', spreadsheetId: 'string',
    writeControl: 'string', ...COMMON } }
};
// `--fields` takes hierarchical dot paths, one per flag (for example sheets.properties.sheetId).
const FIELD_PATH = /^[A-Za-z]+(\.[A-Za-z]+)*$/;

export interface GwscliCall { command: string; flags: Map<string, string[]>; help: boolean }

function reject(message: string): never { throw new CollectionError('gwscli_failed', message); }

// Parses one argv the way gwscli does, or throws as gwscli's exit 1 would.
export function parseGwscli(args: string[]): GwscliCall {
  if (args[0] !== 'sheets') reject(`unknown service: ${args[0]}`);
  const command = GWSCLI_SHEETS[args[1]];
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
    flags.set(name, [...flags.get(name) ?? [], value]);
  }
  const help = flags.get('help')?.[0] === 'true';
  if (help || flags.get('schema')?.[0] === 'true') return { command: args[1], flags, help };
  for (const name of command.required) if (!flags.get(name)?.[0]) reject(`required flag "${name}" not set`);
  for (const field of flags.get('fields') ?? []) if (!FIELD_PATH.test(field)) reject(`Invalid field: ${field}`);
  for (const request of flags.get('requests') ?? []) {
    let parsed: unknown;
    try { parsed = JSON.parse(request); } catch { reject('Each --requests value must be one JSON Request object.'); }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== 1)
      reject('Each --requests value must be one JSON Request object.');
  }
  return { command: args[1], flags, help };
}

// The flag lines of the recorded help, in the layout `gwscli sheets <command> --help` prints.
export function gwscliHelp(name: string): string {
  const command = GWSCLI_SHEETS[name];
  const lines = Object.entries(command.flags).filter(([flag]) => !(flag in COMMON))
    .map(([flag, type]) => `      --${flag}${type === 'bool' ? '' : ` ${type}`}   ${command.required.includes(flag) ? 'Required.' : 'Optional.'}`);
  return `Usage:\n  gwscli sheets ${name} [flags]\n\nFlags:\n${lines.join('\n')}\n` +
    (name === 'update_spreadsheet' ? '\n- `updateCells`: Updates many cells at once.\n' : '');
}
