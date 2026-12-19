import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CollectionError } from '../core/lib.ts';

export type EncryptionState = 'on' | 'off' | 'suspended' | 'decrypting' | 'encrypting' | 'unknown';
export interface AclEvidence {
  ownerSid: string;
  allow: readonly { sid: string; inheritOnly: boolean }[];
}
export type ProtectedTarget = Readonly<{ path: string; kind: 'file' | 'directory' }>;

// Every probe reports evidence directly from the machine; a null result means "could not verify".
export interface ProtectionProbes {
  platform: string;
  currentUserSid(): string | null;
  volumeEncryption(volumeRoot: string): EncryptionState;
  acl(target: string): AclEvidence | null;
  syncRoots(): readonly string[] | null;
  realpath(target: string): string | null;
  kind(target: string): 'file' | 'directory' | 'other' | null;
  gitMarker(directory: string): boolean;
}

export const PROTECTION_CODES = Object.freeze({
  platform: 'protection_platform_unsupported',
  location: 'protection_location_unverifiable',
  git: 'protection_git_worktree',
  sync: 'protection_sync_root',
  syncUnverifiable: 'protection_sync_unverifiable',
  aclOwner: 'protection_acl_owner',
  aclBroad: 'protection_acl_broad',
  aclUnverifiable: 'protection_acl_unverifiable'
});

const SYSTEM = 'S-1-5-18';
const ADMINISTRATORS = 'S-1-5-32-544';
const CREATOR_OWNER = 'S-1-3-0';
const SYNC_SEGMENT = /^(?:onedrive(?:\s.*)?|dropbox(?:\s.*)?|google\s?drive|my\s?drive|icloud\s?drive|box(?:\s?sync)?|nextcloud|owncloud)$/i;

function fail(code: string): never {
  throw new CollectionError(code, `Protected location verification failed [${code}].`, 'failed', false, 'protection');
}

const fold = (value: string) => path.win32.normalize(value).replace(/[\\/]+$/, '').toLowerCase();
const inside = (root: string, target: string) => {
  const base = fold(root), candidate = fold(target);
  return base.length > 0 && (candidate === base || candidate.startsWith(`${base}\\`));
};
const ENCRYPTION_STATES: readonly EncryptionState[] = ['on', 'off', 'suspended', 'decrypting', 'encrypting', 'unknown'];
// Drive letter (e.g. `C:`) to the observed state of that volume.
export type DiskEncryption = Readonly<Record<string, EncryptionState>>;

function verifyTarget(target: ProtectedTarget, probes: ProtectionProbes, user: string, roots: readonly string[],
  encryption: Record<string, EncryptionState>): void {
  const file = target?.path;
  if (typeof file !== 'string' || !/^[A-Za-z]:\\/.test(file) || file.includes('/') ||
    path.win32.normalize(file) !== file) fail(PROTECTION_CODES.location);
  const real = probes.realpath(file);
  if (real === null || fold(real) !== fold(file) || probes.kind(file) !== target.kind) fail(PROTECTION_CODES.location);
  const start = target.kind === 'file' ? path.win32.dirname(file) : file;
  for (let ancestor = start; ; ancestor = path.win32.dirname(ancestor)) {
    if (probes.gitMarker(ancestor)) fail(PROTECTION_CODES.git);
    if (path.win32.dirname(ancestor) === ancestor) break;
  }
  if (roots.some(root => inside(root, file)) ||
    file.split('\\').slice(1).some(part => SYNC_SEGMENT.test(part))) fail(PROTECTION_CODES.sync);
  // Disk encryption is recommended, not required (owner decision 2026-12-19): the state is recorded, never a gate.
  const volume = path.win32.parse(file).root.slice(0, 2).toUpperCase();
  if (!Object.hasOwn(encryption, volume)) {
    const state = probes.volumeEncryption(`${volume}\\`);
    encryption[volume] = ENCRYPTION_STATES.includes(state) ? state : 'unknown';
  }
  const acl = probes.acl(file);
  if (!acl || typeof acl.ownerSid !== 'string' || !Array.isArray(acl.allow)) fail(PROTECTION_CODES.aclUnverifiable);
  const allowed = new Set([user, SYSTEM, ADMINISTRATORS]);
  if (!allowed.has(acl.ownerSid)) fail(PROTECTION_CODES.aclOwner);
  for (const rule of acl.allow) {
    if (typeof rule?.sid !== 'string') fail(PROTECTION_CODES.aclUnverifiable);
    // CREATOR OWNER on an inherit-only rule grants nothing on this object; only allowed principals can create children.
    if (!allowed.has(rule.sid) && !(rule.sid === CREATOR_OWNER && rule.inheritOnly === true)) fail(PROTECTION_CODES.aclBroad);
  }
}

// Fails closed with a stable code for the first unverified protection. Request content is never evidence.
// Returns the observed (informational) encryption state of each target volume.
export function verifyProtectedLocations(targets: readonly ProtectedTarget[], probes: ProtectionProbes): DiskEncryption {
  if (probes?.platform !== 'win32') fail(PROTECTION_CODES.platform);
  if (!Array.isArray(targets) || targets.length === 0) fail(PROTECTION_CODES.location);
  const user = probes.currentUserSid();
  if (typeof user !== 'string' || !/^S-1-5-21-[\d-]+$/.test(user)) fail(PROTECTION_CODES.aclUnverifiable);
  const roots = probes.syncRoots();
  if (!Array.isArray(roots) || roots.some(root => typeof root !== 'string')) fail(PROTECTION_CODES.syncUnverifiable);
  const encryption: Record<string, EncryptionState> = {};
  for (const target of targets) verifyTarget(target, probes, user, roots, encryption);
  return encryption;
}

const POWERSHELL_ENCRYPTION = `
$ErrorActionPreference = 'Stop'
$drive = $env:HEARTBEAT_PROTECTED_DRIVE
$shell = $null
try { $shell = (New-Object -ComObject Shell.Application).NameSpace($drive + '\\').Self.ExtendedProperty('System.Volume.BitLockerProtection') } catch { $shell = $null }
$bitlocker = $null
try {
  if ($null -ne (Get-Command Get-BitLockerVolume -ErrorAction SilentlyContinue)) {
    $volume = Get-BitLockerVolume -MountPoint $drive
    $bitlocker = @{ protection = [string]$volume.ProtectionStatus; volume = [string]$volume.VolumeStatus }
  }
} catch { $bitlocker = $null }
@{ shell = $shell; bitlocker = $bitlocker } | ConvertTo-Json -Compress
`;
const POWERSHELL_ACL = `
$ErrorActionPreference = 'Stop'
$acl = Get-Acl -LiteralPath $env:HEARTBEAT_PROTECTED_TARGET
$sid = [System.Security.Principal.SecurityIdentifier]
$rules = @($acl.GetAccessRules($true, $true, $sid) | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object {
  @{ sid = $_.IdentityReference.Value; inheritOnly = (($_.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::InheritOnly) -ne 0) }
})
@{ owner = $acl.GetOwner($sid).Value; allow = $rules } | ConvertTo-Json -Compress -Depth 4
`;
const POWERSHELL_SYNC = `
$ErrorActionPreference = 'Stop'
$roots = New-Object System.Collections.Generic.List[string]
foreach ($name in 'OneDrive', 'OneDriveConsumer', 'OneDriveCommercial') {
  $value = [Environment]::GetEnvironmentVariable($name)
  if ($value) { $roots.Add($value) }
}
$accounts = 'HKCU:\\Software\\Microsoft\\OneDrive\\Accounts'
if (Test-Path -LiteralPath $accounts) {
  foreach ($key in Get-ChildItem -LiteralPath $accounts) {
    $folder = (Get-ItemProperty -LiteralPath $key.PSPath).UserFolder
    if ($folder) { $roots.Add([string]$folder) }
  }
}
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$manager = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\SyncRootManager'
if (Test-Path -LiteralPath $manager) {
  foreach ($key in Get-ChildItem -LiteralPath $manager) {
    $userRoots = Join-Path $key.PSPath 'UserSyncRoots'
    if (Test-Path -LiteralPath $userRoots) {
      foreach ($property in (Get-ItemProperty -LiteralPath $userRoots).PSObject.Properties) {
        if ($property.Name -eq $user -and $property.Value) { $roots.Add([string]$property.Value) }
      }
    }
  }
}
foreach ($base in $env:APPDATA, $env:LOCALAPPDATA) {
  if (-not $base) { continue }
  $info = Join-Path $base 'Dropbox\\info.json'
  if (Test-Path -LiteralPath $info) {
    $dropbox = Get-Content -LiteralPath $info -Raw | ConvertFrom-Json
    foreach ($account in $dropbox.PSObject.Properties) { if ($account.Value.path) { $roots.Add([string]$account.Value.path) } }
  }
}
@{ user = $user; roots = @($roots) } | ConvertTo-Json -Compress
`;

function powershell(script: string, env: Record<string, string>): unknown {
  const windows = process.env.SystemRoot;
  if (!windows || !path.win32.isAbsolute(windows)) return null;
  const executable = path.win32.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, ...env }, encoding: 'utf8', timeout: 15000, maxBuffer: 256 * 1024, windowsHide: true
  });
  if (result.error || result.status !== 0) return null;
  try { return JSON.parse(result.stdout.trim()); }
  catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

const SHELL_STATES: Record<number, EncryptionState> = { 1: 'on', 2: 'off', 3: 'encrypting', 4: 'decrypting', 5: 'suspended' };

// Shell System.Volume.BitLockerProtection: 1 on, 2 off, 3 encrypting, 4 decrypting, 5 suspended; anything else is
// unverifiable. When the elevated cmdlet also answers, both must agree.
export function encryptionFromEvidence(evidence: unknown): EncryptionState {
  if (!evidence || typeof evidence !== 'object') return 'unknown';
  const { shell, bitlocker } = evidence as { shell?: unknown; bitlocker?: { protection?: unknown; volume?: unknown } | null };
  const fromShell: EncryptionState | null = typeof shell === 'number' ? SHELL_STATES[shell] ?? 'unknown' : null;
  let fromCmdlet: EncryptionState | null = null;
  if (bitlocker && typeof bitlocker === 'object') {
    const { protection, volume } = bitlocker;
    fromCmdlet = volume === 'DecryptionInProgress' ? 'decrypting' : volume === 'EncryptionInProgress' ? 'encrypting' :
      volume === 'FullyDecrypted' ? 'off' : volume === 'FullyEncrypted' ?
        protection === 'On' ? 'on' : protection === 'Off' ? 'suspended' : 'unknown' : 'unknown';
  }
  if (fromShell === null && fromCmdlet === null) return 'unknown';
  if (fromShell !== null && fromCmdlet !== null && fromShell !== fromCmdlet) return 'unknown';
  return fromShell ?? fromCmdlet;
}

export function liveProtectionProbes(): ProtectionProbes {
  let sync: { user: string | null; roots: string[] | null } | undefined;
  const syncEvidence = () => {
    if (!sync) {
      const value = powershell(POWERSHELL_SYNC, {}) as { user?: unknown; roots?: unknown } | null;
      const roots = value?.roots;
      sync = { user: typeof value?.user === 'string' ? value.user : null,
        roots: Array.isArray(roots) && roots.every((root: unknown) => typeof root === 'string') ? roots as string[] : null };
    }
    return sync;
  };
  return {
    platform: process.platform,
    currentUserSid: () => syncEvidence().user,
    syncRoots: () => syncEvidence().roots,
    volumeEncryption: root => /^[A-Za-z]:\\$/.test(root) ?
      encryptionFromEvidence(powershell(POWERSHELL_ENCRYPTION, { HEARTBEAT_PROTECTED_DRIVE: root.slice(0, 2) })) : 'unknown',
    acl: target => {
      const value = powershell(POWERSHELL_ACL, { HEARTBEAT_PROTECTED_TARGET: target }) as { owner?: unknown; allow?: unknown } | null;
      if (typeof value?.owner !== 'string') return null;
      const rules: unknown[] = value.allow === null || value.allow === undefined ? [] :
        Array.isArray(value.allow) ? value.allow : [value.allow];
      if (!rules.every((rule: unknown) => typeof (rule as { sid?: unknown })?.sid === 'string' &&
        typeof (rule as { inheritOnly?: unknown }).inheritOnly === 'boolean')) return null;
      return { ownerSid: value.owner, allow: rules as AclEvidence['allow'] };
    },
    realpath: target => {
      try { return fs.realpathSync.native(target); }
      catch (error) {
        if (error instanceof Error && 'code' in error) return null;
        throw error;
      }
    },
    kind: target => {
      const info = fs.lstatSync(target, { throwIfNoEntry: false });
      return !info ? null : info.isFile() && info.nlink === 1 ? 'file' : info.isDirectory() ? 'directory' : 'other';
    },
    gitMarker: directory => fs.lstatSync(path.win32.join(directory, '.git'), { throwIfNoEntry: false }) !== undefined
  };
}
