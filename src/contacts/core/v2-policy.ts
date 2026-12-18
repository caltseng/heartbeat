import { requireValue } from './lib.ts';

export function requireSyntheticV2(dataClass: unknown): asserts dataClass is 'synthetic' {
  requireValue(dataClass !== 'private', 'Private v2 workflows are disabled.', 'private_v2_workflow_disabled');
  requireValue(dataClass === 'synthetic', 'An explicit synthetic data class is required.', 'invalid_data_class');
}
