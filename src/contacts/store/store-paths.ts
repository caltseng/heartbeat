import fs from 'node:fs';
import path from 'node:path';
import { outputLocation, requireValue, within } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';

export interface StoreLocation {
  dataClass: unknown;
  root: string;
}

export function localRoot(location: StoreLocation): string {
  requireSyntheticV2(location?.dataClass);
  const root = location.root;
  requireValue(typeof root === 'string' && path.isAbsolute(root) && !/^[\\/]{2}/.test(root),
    'Choose an existing absolute local synthetic store root.', 'unsafe_store_path');
  const resolved = outputLocation(root);
  requireValue(fs.realpathSync(resolved) === resolved && fs.statSync(resolved).isDirectory(),
    'Choose an existing, non-redirected synthetic store root.', 'unsafe_store_path');
  return resolved;
}

export function checkRegularFile(file: string, allowAbsent: boolean): void {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  requireValue(info ? info.isFile() && info.nlink === 1 && fs.realpathSync(file) === file : allowAbsent,
    'Store files must be ordinary files at their declared locations.', 'unsafe_store_path');
}

export function artifactParts(relativePath: string): string[] {
  requireValue(typeof relativePath === 'string' && relativePath.length > 0 &&
    relativePath.split('/').every(part => /^[A-Za-z0-9._-]+$/.test(part) && !part.endsWith('.') &&
      !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)),
  'Artifact references must use portable, relative path components.', 'unsafe_store_path');
  return relativePath.split('/');
}

export function artifactPath(location: StoreLocation, relativePath: string, allowAbsent = false): string {
  const root = localRoot(location);
  const file = path.join(root, ...artifactParts(relativePath));
  const parent = path.dirname(file);
  requireValue(file !== root && within(root, file) && fs.realpathSync(parent) === parent && fs.statSync(parent).isDirectory(),
    'Artifact escapes the synthetic root or uses a redirected directory.', 'unsafe_store_path');
  checkRegularFile(file, allowAbsent);
  return file;
}
