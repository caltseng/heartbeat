import { parseArgs } from 'node:util';
import { CollectionError, errorCode, requireValue } from '../core/lib.ts';
import { RENDERER_MISMATCH } from '../core/renderer-pin.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { publishStoreDashboard } from './dashboard-publication.ts';
import { importDecisionTransfer, saveDecisionTransfer } from './decision-transfer.ts';

export function runDashboardCommand(args: string[]) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    root: { type: 'string' }, 'data-class': { type: 'string' }, 'expires-at': { type: 'string' },
    'retention-basis': { type: 'string' }, input: { type: 'string' }, 'legacy-snapshot': { type: 'string' },
    'legacy-digest': { type: 'string' }, 'reviewed-legacy-tab': { type: 'string' },
    'reviewed-graph-tag': { type: 'string', multiple: true },
    digest: { type: 'string' }, id: { type: 'string' }, 'time-zone': { type: 'string' },
    'as-of': { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, person: { type: 'string' }
  } });
  const dataClass = values['data-class'];
  requireSyntheticV2(dataClass);
  const [command] = positionals;
  requireValue(positionals.length === 1 && (command === 'publish' || command === 'import-decisions' || command === 'export-decisions'),
    'Choose publish, import-decisions, or export-decisions.');
  const { root } = values, expiresAt = values['expires-at'], retentionBasis = values['retention-basis'];
  requireValue(root && expiresAt && retentionBasis, 'Supply the synthetic store root, retention basis and expiry.');
  const location = { dataClass, root }, retention = { expiresAt, retentionBasis };
  const only = (...options: string[]) => requireValue(Object.keys(values).every(key =>
    ['root', 'data-class', 'expires-at', 'retention-basis', ...options].includes(key)), 'Unexpected option for the selected command.');
  if (command === 'import-decisions') {
    only('input', 'legacy-snapshot', 'legacy-digest', 'reviewed-legacy-tab', 'reviewed-graph-tag');
    const file = values['legacy-snapshot'], digest = values['legacy-digest'], reviewedHistoricalTab = values['reviewed-legacy-tab'];
    requireValue(values.input && Boolean(file) === Boolean(digest) &&
      (!(reviewedHistoricalTab !== undefined || values['reviewed-graph-tag']) || file),
      'Supply --input and, for legacy matching, both --legacy-snapshot and --legacy-digest.');
    return importDecisionTransfer({ ...location, ...retention, input: values.input,
      legacy: file ? { file, digest, reviewedHistoricalTab } : undefined, reviewedGraph: values['reviewed-graph-tag'] });
  }
  if (command === 'export-decisions') {
    only('digest', 'id');
    requireValue(values.digest && values.id, 'Supply the imported digest and a fresh export ID.');
    return { file: saveDecisionTransfer(location, values.digest, values.id, retention) };
  }
  only('start', 'end', 'time-zone', 'as-of', 'person');
  const { start, end } = values, timeZone = values['time-zone'], asOf = values['as-of'];
  requireValue(start && end && timeZone && asOf, 'Supply the explicit start, end, as-of time and IANA time zone.');
  return publishStoreDashboard(location, { preset: 'custom', timeZone, asOf, start, end }, retention, values.person);
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(runDashboardCommand(process.argv.slice(2))));
  } catch (error) {
    const code = errorCode(error) ?? 'store_dashboard_failed';
    console.error(JSON.stringify({ status: 'failed', code,
      ...(code === RENDERER_MISMATCH && error instanceof CollectionError && { message: error.message }) }));
    process.exitCode = 1;
  }
}
