import { requireValue } from './lib.ts';
import { liveProtectionProbes } from '../protected/protection.ts';
import { loadVerifiedRunRequest, runArchives, type RunRequest, type VerifiedRunRequest } from '../protected/run-request.ts';

export function requireSyntheticV2(dataClass: unknown): asserts dataClass is 'synthetic' {
  requireValue(dataClass !== 'private', 'Private v2 workflows are disabled.', 'private_v2_workflow_disabled');
  requireValue(dataClass === 'synthetic', 'An explicit synthetic data class is required.', 'invalid_data_class');
}

// The only private v2 activation: an opaque grant minted after live machine verification of one owner-prepared run
// request. Grants live in module memory only, so no flag, environment variable, relabel or caller-built object enables
// private access, and each grant is bound to the exact pinned archives it names.
const grants = new WeakMap<object, RunRequest>();
export type ProtectedGrant = Readonly<{ kind: 'protected-native-meta-grant' }>;
export type ArchiveAccess = { dataClass: 'synthetic' } | { dataClass: 'private'; grant: ProtectedGrant };

export function activateProtectedNativeMeta(requestFile: string, now = new Date()): { request: VerifiedRunRequest; grant: ProtectedGrant } {
  const request = loadVerifiedRunRequest(requestFile, liveProtectionProbes(), 'private', now);
  const grant: ProtectedGrant = Object.freeze({ kind: 'protected-native-meta-grant' });
  grants.set(grant, request);
  return { request, grant };
}

export function requireArchiveAccess(access: ArchiveAccess,
  archive: { profile: string | null; file: string; digest: string; profilePhotos?: boolean }, now = new Date()): void {
  if (access?.dataClass !== 'private') {
    requireSyntheticV2(access?.dataClass);
    return;
  }
  const request = grants.get(access.grant);
  const fold = (value: string) => value.toLowerCase();
  requireValue(request !== undefined && request.authorityExpiresAt > now.toISOString() &&
    (!archive.profilePhotos || request.profilePhotos) &&
    request.inputs.some(input => input.profile === archive.profile && runArchives(input).some(part =>
      part.archiveSha256 === archive.digest && fold(part.archive) === fold(archive.file))),
  'Private v2 workflows are disabled.', 'private_v2_workflow_disabled');
}
