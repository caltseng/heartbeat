import { parseArgs } from 'node:util';
import { errorCode, requireValue } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { inspectStoreRetention } from './interaction-store.ts';
import { verifyPrivateReadiness } from './private-readiness.ts';
import { purgeStoreScope } from './scope-purge.ts';

function run(args: string[]) {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true, options: {
      root: { type: 'string' }, 'data-class': { type: 'string' }, machine: { type: 'string' },
      route: { type: 'string' }, account: { type: 'string' }, import: { type: 'string' },
      dashboard: { type: 'string' }, 'decision-journal': { type: 'string' }, confirm: { type: 'boolean' }
    }
  });
  const [command] = positionals;
  requireValue(positionals.length === 1 && (command === 'readiness' || command === 'expiry' || command === 'purge'),
    'Choose readiness, expiry, or purge.');
  if (command === 'readiness') {
    const { route } = values;
    const assessmentRoute = route === 'archive-json' || route === 'selective-metadata-api' ? route : undefined;
    requireValue(Object.keys(values).every(key => ['root', 'machine', 'route'].includes(key)) &&
      (route === undefined || assessmentRoute !== undefined),
    'Readiness only accepts a machine, root, and supported assessment route.');
    return { exitCode: 0, output: verifyPrivateReadiness({ expectedMachine: values.machine, root: values.root, route: assessmentRoute }) };
  }
  const dataClass = values['data-class'];
  requireSyntheticV2(dataClass);
  requireValue(values.root, 'Supply an absolute synthetic store root.');
  const location = { dataClass, root: values.root };
  const common = ['root', 'data-class'];
  if (command === 'expiry') {
    requireValue(Object.keys(values).every(key => common.includes(key)), 'Expiry only accepts a data class and root.');
    const output = inspectStoreRetention(location);
    return { exitCode: output.usable && output.cleanupRequired === 0 ? 0 : 2, output };
  }
  const kinds = ['account', 'import', 'dashboard', 'decision-journal'] as const;
  const selected = kinds.filter(kind => values[kind] !== undefined);
  requireValue(Object.keys(values).every(key => [...common, ...kinds, 'confirm'].includes(key)) &&
    values.confirm && selected.length === 1 && values[selected[0]],
    'Purge requires --confirm and exactly one --account, --import, --dashboard or --decision-journal.');
  const [kind] = selected;
  const output = purgeStoreScope(location, { kind, id: values[kind] });
  return { exitCode: output.status === 'complete' ? 0 : 2, output };
}

if (require.main === module) {
  try {
    const { output, exitCode } = run(process.argv.slice(2));
    console.log(JSON.stringify(output));
    process.exitCode = exitCode;
  } catch (error) {
    console.error(JSON.stringify({ status: 'failed', code: errorCode(error) ?? 'store_maintenance_failed' }));
    process.exitCode = 1;
  }
}
