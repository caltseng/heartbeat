import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDigest, REPO_ROOT } from '../src/contacts/core/lib.ts';

const OUTPUT_ROOTS = ['public', 'dist', 'build', 'out', '_site', '.output'];
const PRIVATE_FILE = /^(?:(?:collection|identity-review|curated|prayer|audience|reconnection|google-acquisition)\.(?:json(?:\.\d+\.tmp)?|lock)|identity-review\.json\.(?:lock|tmp)|google-handoff-.+\.json(?:\.\d+\.tmp)?|(?:request|operation|aggregate|summary|audience|graph|reconnection|opportunities)(?:\.synthetic)?\.json|(?:aggregates|report)\.[a-f0-9-]+\.tmp|config\.local\.json|(?:handoff|checkpoint|aggregates|report)\.json|recurring(?:-run-[0-9a-f-]{36}|-state|-config)?\.json(?:\.(?:\d+|[a-f0-9-]{36})\.tmp)?|recurring\.lock|graph\.(?:html(?:\.[a-f0-9-]+\.tmp)?|svg))$/i;
const WHATSAPP_FILE = /^(?:(?:whatsapp-registry\.synthetic|whatsapp\.synthetic|request\.synthetic)\.json(?:\.[a-f0-9-]+\.tmp)?|whatsapp-conversion\.lock|whatsapp-\d+\.original\.json|whatsapp-days-[a-f0-9-]+\.private(?:\.json|\.[a-f0-9-]+\.tmp)|whatsapp-iphone-days-ledger\.json)$/i;
const MANUAL_FILE = /^(?:manual-handoff|projected-run)(?:\.synthetic)?(?:\.json|\.[a-f0-9-]+\.tmp)$/i;
const MUSE_FILE = /^(?:muse-(?:messenger|instagram|text-messages|whatsapp)(?:(?:-\d+)?\.original|-[a-f0-9]{64}\.private)|muse-capture\.private|(?:chat-recency|messenger|instagram-[a-z0-9._]{1,30}|whatsapp)-(?:\d{4}-\d{2}-\d{2}|latest))\.json$/i;
const PREVIEW_FILE = /^(?:contacts(?:\.original)?\.(?:csv|json)|people\.json|contact-import\.json|candidate-links\.json|people-link-candidates\.json|people-links(?:\.original|\.reviewed)?\.json|review-edits\.json|messages-member-(?:candidates|links(?:\.original)?)\.json|messages-identities-\d+\.original\.json|friendship-tag-(?:changes|plan|readback)(?:[ -]?\(\d+\))?\.json|friendship-tag-(?:catalogue|proposals)(?:\.original)?\.json|triage-sync(?:\.json|-receipts\.jsonl)|heartbeat-edits\.jsonl(?:\.\d+\.tmp)?|gmail-names(?:\.original)?\.json|gmail-gwscli-metadata\.json|gmail-gwscli\.lock|wrapped\.(?:json|md)(?:\.[a-f0-9-]+\.tmp)?|messages(?:-\d+)?\.original\.json|muse-(?:messenger|instagram|text-messages(?:-\d+)?)\.original\.json|(?:dashboard|connections|people|activity|sources|triage|link-people)\.html(?:\.[a-f0-9-]+\.tmp)?|.+\.private\.(?:json|csv))$/i;
const PHOTO_FILE = /^(?:profile-photos\.json|(?:profile|google|native)-photo-[a-f0-9]{64}(?:\.(?:96|192))?\.(?:jpg|png|webp)|google-photos\.json|gallery\.html)$/i;
const SHEET_FILE = /^(?:sheet-(?:workbook|seed|request|snapshot|aliases(?:\.original)?|refresh(?:-failure)?)|(?:baseline-sheet|reviewed-sheet|refresh-request|get-(?:values|spreadsheet)-(?:schema|[12]))\.original)(?:\.synthetic)?(?:\.json|\.[a-f0-9-]+\.tmp)$/i;
const STORE_FILE = /\.(?:db|sqlite3?|zip|mbox)(?:-(?:wal|shm|journal))?$/i;
const TAKEOUT_FILE = /^gmail-takeout-metadata(?:\.json|\.[a-f0-9-]+\.tmp)$/i;
const STORE_EXPORT = /^heartbeat-(?:original|export|decision-recovery|store-generation|dashboard)-.+\.(?:json|html|[a-f0-9-]+\.tmp)$/i;
const PROTECTED_RUN_FILE = /^(?:native-meta-(?:instagram|messenger|facebook-accounts-center)|run-(?:receipt|failure|request))(?:\.json|\.[a-f0-9-]+\.tmp)$/i;
const REFRESH_FILE = /^(?:private-refresh(?:-(?:receipt|step|browser|native|generation|recovery))?(?:\.json(?:\.\d+\.tmp)?|\.[a-f0-9-]+\.tmp)|(?:duplicate-coverage\.failed|owner-misses|coverage-ledger)(?:\.json|\.[a-f0-9-]+\.tmp)|\.heartbeat-refresh(?:\.lock|-[a-f0-9-]+\.tmp))$/i;

function checkBoundary(root = REPO_ROOT, extraOutputs: string[] = []) {
  for (const output of [...OUTPUT_ROOTS.map(name => path.join(root, name)), ...extraOutputs]) {
    let stat;
    try { stat = fs.lstatSync(output); }
    catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.readdirSync(output).length !== 0) {
      throw new Error('Public output must be absent or an empty directory; Heartbeat has no public publication pipeline.');
    }
  }
  // Include force-added ignored files and untracked, non-ignored delivery candidates.
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const file of files) {
    const parts = file.split('/');
    const name = parts[parts.length - 1];
    if (parts.some(part => part.toLowerCase() === '.private' || /^\.email-staging-/i.test(part) ||
        /^acquisition-/i.test(part) && isDigest(part.slice(12).toLowerCase()) || part === '.photo-staging') || PRIVATE_FILE.test(name) || WHATSAPP_FILE.test(name) || MANUAL_FILE.test(name) || PREVIEW_FILE.test(name) || PHOTO_FILE.test(name) ||
        SHEET_FILE.test(name) || STORE_FILE.test(name) || TAKEOUT_FILE.test(name) || STORE_EXPORT.test(name) || PROTECTED_RUN_FILE.test(name) || REFRESH_FILE.test(name) || MUSE_FILE.test(name) ||
        name.toLowerCase() === 'latest.json' && parts.includes('chat-recency') ||
        parts.some(part => /^\.refresh-stage-|^recovery-\d+(?:-staging-.+)?$/i.test(part)) ||
        /^\.env(?:\.|$)/i.test(name) || /\.(?:pem|key|pfx|p12)$/i.test(name)) {
      throw new Error('Private operational artifact is a Git delivery candidate; move it outside tracked paths.');
    }
  }
}

export function main() {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 0 && !(args.length === 2 && args[0] === '--output' && args[1].trim())) {
      throw new Error('Usage: npm run check:private -- [--output <additional-public-directory>]');
    }
    checkBoundary(REPO_ROOT, args.length ? [path.resolve(args[1])] : []);
    process.stdout.write('Private boundary: no public output or private Git delivery artifacts.\n');
  } catch (error) {
    process.stderr.write(`Private boundary check failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
if (require.main === module) main();

export { checkBoundary, OUTPUT_ROOTS };
