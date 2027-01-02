import { importContactCSV } from './contact-csv.ts';
import { runRefreshSheetCLI } from '../sheet/refresh-sheet.ts';
import { CollectionError, errorCode, requireValue, runCLI } from '../core/lib.ts';
import { HELPER_OPEN_COMMAND, TRIAGE_SYNC_ORIGIN } from '../model/triage-sync-protocol.ts';
import { runPrivateRefresh } from './private-refresh.ts';
import { convertRefreshRecipe } from './private-refresh-config.ts';

export function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--request') return runRefreshSheetCLI(importContactCSV);
  return runCLI(async () => {
    if (args.length === 6 && args[0] === '--convert-recipe' && args[2] === '--template' && args[4] === '--config') {
      convertRefreshRecipe(args[1], args[3], args[5]);
      process.stdout.write('Private config created. Review its sources, replaced paths and publish targets before use.\n');
      return 0;
    }
    const rollback = args[0] === '--rollback', standing = args[rollback ? 1 : 0] === '--standing-approval';
    const index = Number(rollback) + Number(standing);
    requireValue(args.length === index + 2 && args[index] === '--config',
      'Usage: contacts:refresh -- [--rollback] [--standing-approval] --config <private refresh.json>');
    await runPrivateRefresh(args[index + 1], rollback ? 'rollback' : 'refresh', {}, standing ? 'standing' : 'owner');
    process.stdout.write(rollback ? 'Private dashboard recovery verified.\n' :
      `Private dashboard refresh and every target verified. Open ${TRIAGE_SYNC_ORIGIN}/ (or run ${HELPER_OPEN_COMMAND}).\n`);
    return 0;
  }, error => {
    process.stderr.write(error instanceof CollectionError ? `${error.message}\n` :
      `Private refresh stopped (${errorCode(error) ?? 'refresh_failed'}). Inspect local paths and the runbook.\n`);
    return 1;
  });
}
if (require.main === module) main();
