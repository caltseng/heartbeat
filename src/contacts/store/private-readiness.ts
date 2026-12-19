import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { requireValue } from '../core/lib.ts';
import { INSTAGRAM_PROFILE } from '../sources/native-meta-profiles.ts';
import { WHATSAPP_PROFILE } from '../sources/whatsapp.ts';

type Status = 'verified read-only' | 'not verifiable' | 'unsupported' | 'not applicable under identified policy';
type Control = Readonly<{ control: string; status: Status; reason: string }>;

const POLICY = 'CONTACTS-010 importer policy (not the manual retrieval exception)';
const ENCRYPTION_OPTIONAL = 'Disk encryption is recommended, not required (owner decision 2026-12-19); informational only.';
const WINDOWS_VOLUME = `
$ErrorActionPreference = 'Stop'
$drive = $env:HEARTBEAT_READINESS_DRIVE
$volume = Get-CimInstance Win32_LogicalDisk -Filter ("DeviceID='" + $drive + "'")
$result = @{ fixed = ($volume.DriveType -eq 3); encryption = 'unknown' }
if ($result.fixed -and $null -ne (Get-Command Get-BitLockerVolume -ErrorAction SilentlyContinue)) {
  try {
    $bitlocker = Get-BitLockerVolume -MountPoint $drive
    if ($bitlocker.ProtectionStatus -eq 'On' -and $bitlocker.VolumeStatus -eq 'FullyEncrypted') {
      $result.encryption = 'protected'
    } elseif ($bitlocker.ProtectionStatus -eq 'Off' -or $bitlocker.VolumeStatus -eq 'FullyDecrypted') {
      $result.encryption = 'not protected'
    }
  } catch { $result.encryption = 'unknown' }
}
$result | ConvertTo-Json -Compress
`;

function volumeEvidence(drive: string): { fixed: boolean; encryption: unknown } | undefined {
  const windows = process.env.SystemRoot;
  if (!windows || !path.win32.isAbsolute(windows)) return;
  const executable = path.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_VOLUME], {
    env: { ...process.env, HEARTBEAT_READINESS_DRIVE: drive }, encoding: 'utf8',
    timeout: 5000, maxBuffer: 16 * 1024, windowsHide: true
  });
  if (result.error || result.status !== 0) return;
  try {
    const value = JSON.parse(result.stdout.trim());
    if (typeof value?.fixed === 'boolean') return value;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

function localRoot(root: string | undefined): string | undefined {
  if (!root || !/^[A-Za-z]:[\\/]/.test(root)) return;
  const folder = path.resolve(root);
  const driveRoot = path.parse(folder).root;
  if (folder === driveRoot || fs.realpathSync.native(folder) !== folder) return;
  const info = fs.statSync(folder);
  if (!info.isDirectory() || fs.statSync(driveRoot).dev !== info.dev) return;
  for (let ancestor = folder; ; ancestor = path.dirname(ancestor)) {
    if (fs.lstatSync(path.join(ancestor, '.git'), { throwIfNoEntry: false })) return;
    if (ancestor === path.dirname(ancestor)) return path.parse(folder).root.slice(0, 2);
  }
}

export function verifyPrivateReadiness(target: {
  expectedMachine?: string;
  root?: string;
  route?: 'archive-json' | 'archive-txt' | 'selective-metadata-api';
}): { policy: string; privateOperation: 'disabled'; controls: Control[] } {
  const controls: Control[] = [];
  const add = (control: string, status: Status, reason: string) => controls.push({ control, status, reason });
  const unknown = (control: string, reason: string) => add(control, 'not verifiable', reason);
  if (target.expectedMachine && hostname().toLowerCase() === target.expectedMachine.toLowerCase()) {
    add('machine', 'verified read-only', 'Local hostname matches the assessment target; this is not owner approval.');
  } else unknown('machine', 'Expected machine is missing or does not match the local hostname.');

  if (process.platform !== 'win32') {
    for (const control of ['location', 'windows-access']) {
      add(control, 'unsupported', 'This verifier has no supported non-Windows protection probe.');
    }
    add('disk-encryption', 'not applicable under identified policy', `${ENCRYPTION_OPTIONAL} Not observed on this platform.`);
  } else {
    let drive: string | undefined;
    try { drive = localRoot(target.root); }
    catch (error) {
      if (!(error instanceof Error && 'code' in error)) throw error;
    }
    const volume = drive ? volumeEvidence(drive) : undefined;
    if (volume?.fixed) add('location', 'verified read-only', 'Existing non-redirected directory outside Git on a local fixed drive.');
    else unknown('location', 'Could not establish an existing non-redirected directory outside Git on a local fixed drive.');
    unknown('windows-access', 'Effective owner-only access is not established by POSIX modes or an ACL listing.');
    add('disk-encryption', 'not applicable under identified policy', `${ENCRYPTION_OPTIONAL} Observed: ${
      volume?.encryption === 'protected' ? 'BitLocker fully encrypted with protection on' :
        volume?.encryption === 'not protected' ? 'BitLocker does not report active protection' : 'state unavailable or inconclusive'}.`);
  }
  unknown('machine-location-approval', 'Local observations do not establish owner approval of this machine and location.');
  unknown('backup-exclusion', 'No authoritative effective exclusion from backup or remote copies was established.');
  unknown('sync-share-exclusion', 'No authoritative effective exclusion from sync or sharing was established.');
  for (const bound of ['source', 'account', 'fields', 'window', 'route', 'run']) {
    unknown(`${bound}-authority`, 'No trusted first-source or exact per-run approval is available to this verifier.');
  }
  if (target.route === 'selective-metadata-api') {
    add('transient-raw-export-content', 'not applicable under identified policy',
      'The selected review concerns an API route, not export parsing; route and field authority remain unverified.');
  } else unknown('transient-raw-export-content', 'Transient parsing of content-bearing exports requires separate bounded approval.');
  add('retention-policy', 'verified read-only', 'Importer policy requires 12-month retention and explicit local deletion.');
  unknown('retention-clock', 'No evidenced clock for this input and all copies; the manual retrieval exception does not apply.');
  unknown('deletion-readiness', 'No verified complete copy inventory, deletion authority, or external cleanup evidence.');
  return { policy: POLICY, privateOperation: 'disabled', controls };
}

export function assessNativeAdoption(target: {
  source?: string; inputState?: string; profile?: string; expectedMachine?: string; root?: string;
}) {
  const { source, inputState, profile } = target;
  requireValue(source === 'instagram' || source === 'whatsapp', 'Choose one native adoption source.');
  requireValue(inputState === 'provided' || inputState === 'not-provided', 'Declare whether an input has been provided.');
  requireValue(profile === undefined || inputState === 'provided' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(profile),
    'Only a supplied input can have a reported profile identifier.');
  const candidateProfile = source === 'instagram' ? INSTAGRAM_PROFILE : WHATSAPP_PROFILE;
  const inputAssessment = inputState === 'not-provided' ? 'input-not-provided' :
    profile === undefined ? 'profile-unidentified' : profile === candidateProfile ? 'candidate-unverified' : 'unsupported-profile';
  const matrix = verifyPrivateReadiness({ expectedMachine: target.expectedMachine, root: target.root,
    route: source === 'instagram' ? 'archive-json' : 'archive-txt' });
  return { ...matrix, source, candidateProfile, reportedInput: inputState, inputAssessment,
    controls: [...matrix.controls, {
      control: 'native-input-binding', status: 'not verifiable',
      reason: 'No archive, digest, account, producer or identity/time ledger was inspected.'
    }, {
      control: 'protected-import-activation', status: 'unsupported',
      reason: source === 'instagram' ? 'Only contacts:native-meta-run can read a private Instagram export, after live protection checks of an owner run request; private store import and publication stay disabled.' :
        'Personal WhatsApp is a policy category, not approval. Private conversion, collection, migration and publication are disabled.'
    }] };
}
