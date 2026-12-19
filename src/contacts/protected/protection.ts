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
export type DriveType = 'fixed' | 'removable' | 'network' | 'other';
// Sync folders found from user-readable sources; `unavailable` names sources that could not be read.
export interface SyncEvidence { roots: readonly string[]; unavailable: readonly string[] }

// Every probe reports evidence directly from the machine; a null result means "could not observe". Only the
// location, Git and positively identified sync/network checks block; everything else is recorded as information.
export interface ProtectionProbes {
  platform: string;
  currentUserSid(): string | null;
  volumeEncryption(volumeRoot: string): EncryptionState;
  driveType(volumeRoot: string): DriveType | null;
  acl(target: string): AclEvidence | null;
  syncRoots(): SyncEvidence | null;
  realpath(target: string): string | null;
  kind(target: string): 'file' | 'directory' | 'other' | null;
  gitMarker(directory: string): boolean;
}

export const PROTECTION_CODES = Object.freeze({
  platform: 'protection_platform_unsupported',
  location: 'protection_location_unverifiable',
  network: 'protection_network_location',
  git: 'protection_git_worktree',
  sync: 'protection_sync_root'
});

// Probe names that may be reported as unavailable; anything else a probe reports is ignored.
export const OPTIONAL_PROBES = Object.freeze(['current-user', 'sync-roots', 'onedrive-accounts', 'sync-root-manager',
  'dropbox-settings', 'drive-type'] as const);
export type OptionalProbe = typeof OPTIONAL_PROBES[number];
// Observed Windows access to one target: only the user, SYSTEM and Administrators; other principals; another owner;
// or not observable. Information only (owner decision 2026-12-19), never a gate.
export type AccessState = 'restricted' | 'broad' | 'other-owner' | 'unknown';
export interface ProtectionObservations {
  diskEncryption: DiskEncryption;
  access: AccessState[];
  unavailable: OptionalProbe[];
}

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

function accessState(acl: AclEvidence | null, user: string | null): AccessState {
  if (!user || !acl || typeof acl.ownerSid !== 'string' || !Array.isArray(acl.allow) ||
    acl.allow.some(rule => typeof rule?.sid !== 'string')) return 'unknown';
  const allowed = new Set([user, SYSTEM, ADMINISTRATORS]);
  if (!allowed.has(acl.ownerSid)) return 'other-owner';
  // CREATOR OWNER on an inherit-only rule grants nothing on this object; only allowed principals can create children.
  return acl.allow.every(rule => allowed.has(rule.sid) || (rule.sid === CREATOR_OWNER && rule.inheritOnly === true)) ?
    'restricted' : 'broad';
}

interface Context {
  user: string | null;
  roots: readonly string[];
  encryption: Record<string, EncryptionState>;
  drives: Record<string, DriveType | null>;
  unavailable: Set<OptionalProbe>;
}

function verifyTarget(target: ProtectedTarget, probes: ProtectionProbes, context: Context): AccessState {
  const file = target?.path;
  if (typeof file !== 'string' || !/^[A-Za-z]:\\/.test(file) || file.includes('/') ||
    path.win32.normalize(file) !== file) fail(PROTECTION_CODES.location);
  const real = probes.realpath(file);
  if (real === null || fold(real) !== fold(file) || probes.kind(file) !== target.kind) fail(PROTECTION_CODES.location);
  const volume = path.win32.parse(file).root.slice(0, 2).toUpperCase();
  if (!Object.hasOwn(context.drives, volume)) {
    const type = probes.driveType(`${volume}\\`);
    context.drives[volume] = ['fixed', 'removable', 'network', 'other'].includes(type as string) ? type : null;
    if (context.drives[volume] === null) context.unavailable.add('drive-type');
  }
  // A mapped network drive is a share, not local storage.
  if (context.drives[volume] === 'network') fail(PROTECTION_CODES.network);
  const start = target.kind === 'file' ? path.win32.dirname(file) : file;
  for (let ancestor = start; ; ancestor = path.win32.dirname(ancestor)) {
    if (probes.gitMarker(ancestor)) fail(PROTECTION_CODES.git);
    if (path.win32.dirname(ancestor) === ancestor) break;
  }
  if (context.roots.some(root => inside(root, file)) ||
    file.split('\\').slice(1).some(part => SYNC_SEGMENT.test(part))) fail(PROTECTION_CODES.sync);
  // Disk encryption is recommended, not required (owner decision 2026-12-19): the state is recorded, never a gate.
  if (!Object.hasOwn(context.encryption, volume)) {
    const state = probes.volumeEncryption(`${volume}\\`);
    context.encryption[volume] = ENCRYPTION_STATES.includes(state) ? state : 'unknown';
  }
  return accessState(probes.acl(file), context.user);
}

// Fails closed with a stable code when a path is not local, sits in a Git worktree or repository, or is inside a
// positively identified sync folder. Request content is never evidence. Probes that fail or are unavailable never
// block: they are returned with the observed encryption and access state as information.
export function verifyProtectedLocations(targets: readonly ProtectedTarget[], probes: ProtectionProbes): ProtectionObservations {
  if (probes?.platform !== 'win32') fail(PROTECTION_CODES.platform);
  if (!Array.isArray(targets) || targets.length === 0) fail(PROTECTION_CODES.location);
  const unavailable = new Set<OptionalProbe>();
  const sid = probes.currentUserSid();
  const user = typeof sid === 'string' && /^S-1-5-21-[\d-]+$/.test(sid) ? sid : null;
  if (!user) unavailable.add('current-user');
  const sync = probes.syncRoots();
  const listed = sync !== null && typeof sync === 'object' && Array.isArray(sync.roots);
  const roots = listed ? sync.roots.filter(root => typeof root === 'string' && root.length > 0) : [];
  if (!listed) unavailable.add('sync-roots');
  for (const name of listed && Array.isArray(sync.unavailable) ? sync.unavailable : []) {
    if ((OPTIONAL_PROBES as readonly string[]).includes(name)) unavailable.add(name as OptionalProbe);
  }
  const context: Context = { user, roots, encryption: {}, drives: {}, unavailable };
  const access = targets.map(target => verifyTarget(target, probes, context));
  return { diskEncryption: context.encryption, access,
    unavailable: OPTIONAL_PROBES.filter(name => unavailable.has(name)) };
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
const POWERSHELL_USER = `
$ErrorActionPreference = 'Stop'
@{ user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value } | ConvertTo-Json -Compress
`;
const POWERSHELL_DRIVE = `
$ErrorActionPreference = 'Stop'
@{ type = [string](New-Object System.IO.DriveInfo -ArgumentList $env:HEARTBEAT_PROTECTED_DRIVE).DriveType } | ConvertTo-Json -Compress
`;
// Each source is read without elevation and independently: one unreadable source (e.g. the machine-wide
// SyncRootManager key under MDM policy) is reported as unavailable and never hides the others.
export const POWERSHELL_SYNC = `
$ErrorActionPreference = 'Stop'
$roots = New-Object System.Collections.Generic.List[string]
$unavailable = New-Object System.Collections.Generic.List[string]
foreach ($name in 'OneDrive', 'OneDriveConsumer', 'OneDriveCommercial') {
  $value = [Environment]::GetEnvironmentVariable($name)
  if ($value) { $roots.Add($value) }
}
try {
  $accounts = 'HKCU:\\Software\\Microsoft\\OneDrive\\Accounts'
  if (Test-Path -LiteralPath $accounts) {
    foreach ($key in Get-ChildItem -LiteralPath $accounts) {
      $folder = (Get-ItemProperty -LiteralPath $key.PSPath).UserFolder
      if ($folder) { $roots.Add([string]$folder) }
    }
  }
} catch { $unavailable.Add('onedrive-accounts') }
try {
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
} catch { $unavailable.Add('sync-root-manager') }
try {
  foreach ($base in $env:APPDATA, $env:LOCALAPPDATA) {
    if (-not $base) { continue }
    $info = Join-Path $base 'Dropbox\\info.json'
    if (Test-Path -LiteralPath $info) {
      $dropbox = Get-Content -LiteralPath $info -Raw | ConvertFrom-Json
      foreach ($account in $dropbox.PSObject.Properties) { if ($account.Value.path) { $roots.Add([string]$account.Value.path) } }
    }
  }
} catch { $unavailable.Add('dropbox-settings') }
@{ roots = @($roots); unavailable = @($unavailable) } | ConvertTo-Json -Compress
`;

export type PowerShell = (script: string, env: Record<string, string>) => unknown;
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

const DRIVE_TYPES: Record<string, DriveType> = { Fixed: 'fixed', Removable: 'removable', Network: 'network',
  CDRom: 'other', Ram: 'other' };

// Each probe runs its own query, so one failing source (e.g. a denied registry read) cannot blank unrelated evidence.
export function liveProtectionProbes(shell: PowerShell = powershell): ProtectionProbes {
  let sync: SyncEvidence | null | undefined;
  let user: string | null | undefined;
  return {
    platform: process.platform,
    currentUserSid: () => {
      if (user === undefined) {
        const value = shell(POWERSHELL_USER, {}) as { user?: unknown } | null;
        user = typeof value?.user === 'string' ? value.user : null;
      }
      return user;
    },
    syncRoots: () => {
      if (sync === undefined) {
        const value = shell(POWERSHELL_SYNC, {}) as { roots?: unknown; unavailable?: unknown } | null;
        const list = (items: unknown): unknown[] => items === null || items === undefined ? [] : Array.isArray(items) ? items : [items];
        const roots = list(value?.roots), unavailable = list(value?.unavailable);
        sync = value && typeof value === 'object' && roots.every(root => typeof root === 'string') &&
          unavailable.every(name => typeof name === 'string') ? { roots: roots as string[], unavailable: unavailable as string[] } : null;
      }
      return sync;
    },
    volumeEncryption: root => /^[A-Za-z]:\\$/.test(root) ?
      encryptionFromEvidence(shell(POWERSHELL_ENCRYPTION, { HEARTBEAT_PROTECTED_DRIVE: root.slice(0, 2) })) : 'unknown',
    driveType: root => {
      if (!/^[A-Za-z]:\\$/.test(root)) return null;
      const value = shell(POWERSHELL_DRIVE, { HEARTBEAT_PROTECTED_DRIVE: root.slice(0, 2) }) as { type?: unknown } | null;
      return typeof value?.type !== 'string' ? null : Object.hasOwn(DRIVE_TYPES, value.type) ? DRIVE_TYPES[value.type] :
        value.type === 'Unknown' || value.type === 'NoRootDirectory' ? null : 'other';
    },
    acl: target => {
      const value = shell(POWERSHELL_ACL, { HEARTBEAT_PROTECTED_TARGET: target }) as { owner?: unknown; allow?: unknown } | null;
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
    gitMarker: directory => {
      const entry = (name: string) => fs.lstatSync(path.win32.join(directory, name), { throwIfNoEntry: false });
      // A worktree has `.git`; a bare repository is itself a directory holding HEAD, objects and refs.
      return entry('.git') !== undefined ||
        entry('HEAD')?.isFile() === true && entry('objects')?.isDirectory() === true && entry('refs')?.isDirectory() === true;
    }
  };
}

export { powershell as runPowerShell };
