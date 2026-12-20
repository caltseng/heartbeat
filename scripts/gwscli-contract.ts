import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { GWSCLI_CONTRACT_COMMANDS, GWSCLI_CONTRACT_DIR, contractFile } from '../src/contacts/dev/fake-gwscli.ts';

// Refreshes the checked-in gwscli contract snapshot from an installed gwscli: `version`, then `--help` and `--schema`
// for every command Heartbeat calls. These outputs describe the CLI, not an account; the run refuses to save output
// that looks like account data.
const USAGE = 'Usage: node --import tsx scripts/gwscli-contract.ts --gwscli <absolute path to gwscli.exe>';

// True when CLI output names an account: a non-example address, a sign-in message, or this machine's user or home.
export function accountData(output: string): boolean {
  const user = os.userInfo().username.toLowerCase();
  return [...output.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)].some(match => !/^example\.(?:com|org|net)$/i.test(match[1])) ||
    /refreshing|signed in|logged in/i.test(output) || user.length >= 3 && output.toLowerCase().includes(user) ||
    output.includes(os.homedir());
}

function capture(executable: string, args: string[]): string {
  const result = spawnSync(executable, args, { shell: false, windowsHide: true, encoding: 'utf8', timeout: 60000,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' } });
  if (result.error || result.status !== 0) throw new Error(`gwscli ${args.join(' ')} failed: ${result.error?.message ?? result.stderr}`);
  const output = result.stdout.replace(/\r\n/g, '\n');
  if (accountData(output)) throw new Error(`gwscli ${args.join(' ')} printed what looks like account data; nothing was saved.`);
  return output.endsWith('\n') ? output : output + '\n';
}

export function refreshContract(executable: string, directory = GWSCLI_CONTRACT_DIR) {
  const files = new Map<string, string>([['version.txt', capture(executable, ['version'])]]);
  for (const [service, command] of GWSCLI_CONTRACT_COMMANDS) {
    const help = capture(executable, [service, command, '--help']);
    if (!help.includes(`Usage:\n  gwscli ${service} ${command} [flags]`)) throw new Error(`gwscli has no ${service} ${command}.`);
    files.set(contractFile(service, command, 'help'), help);
    // Commands without an output schema (auth status) do not accept --schema.
    if (/^\s+--schema\s/m.test(help)) {
      const schema = capture(executable, [service, command, '--schema']);
      JSON.parse(schema);
      files.set(contractFile(service, command, 'schema'), schema);
    }
  }
  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { recursive: true });
  for (const [name, text] of files) fs.writeFileSync(path.join(directory, name), text);
  return [...files.keys()];
}

if (require.main === module) {
  const [flag, executable, ...rest] = process.argv.slice(2);
  if (flag !== '--gwscli' || !executable || !path.isAbsolute(executable) || rest.length) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
  } else {
    try {
      const files = refreshContract(executable);
      process.stdout.write(`Saved ${files.length} files to ${path.relative(process.cwd(), GWSCLI_CONTRACT_DIR)}.\n`);
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  }
}
