import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CollectionError, errorCode, REPO_ROOT, requireValue } from './lib.ts';

export const GRAPHITI_SCRIPT_ID = 'graphiti-renderer';
export const RENDERER_MISMATCH = 'renderer_mismatch';
const CLASSIC = 'graphiti/network-browser-classic.js';
const CSS = 'graphiti/network-inline.css';
const entries = {
  browser: [[CLASSIC, 'dist/network-browser.iife.js'], [CSS, 'dist/network-inline.css']],
  static: [['graphiti/network', 'dist/network.cjs'], ['graphiti/static', 'dist/static.cjs']]
} as const;

function vendoredFiles(archive: Buffer) {
  // npm pack writes regular ustar members. Interpret only the already integrity-checked archive.
  const tar = gunzipSync(archive, { maxOutputLength: 16 * 1024 * 1024 });
  const files = new Map<string, Buffer>();
  const field = (header: Buffer, start: number, end: number) =>
    header.toString('ascii', start, end).split('\0', 1)[0];
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0) && tar.subarray(offset).every(byte => byte === 0)) return files;
    const name = field(header, 0, 100), size = field(header, 124, 136).trim();
    const length = /^[0-7]+$/.test(size) ? Number.parseInt(size, 8) : NaN;
    const start = offset + 512;
    offset = start + Math.ceil(length / 512) * 512;
    requireValue(field(header, 257, 263) === 'ustar' && header[156] === 48 && !field(header, 345, 500) &&
      /^package\/(?:[\w.-]+\/)*[\w.-]+$/.test(name) && !name.split('/').some(part => part === '.' || part === '..') &&
      !files.has(name.slice(8)) && offset <= tar.length,
    'The pinned Graphiti archive has an unsupported package layout.', RENDERER_MISMATCH);
    files.set(name.slice(8), tar.subarray(start, start + length));
  }
  throw new CollectionError(RENDERER_MISMATCH, 'The pinned Graphiti archive is incomplete.');
}

function packageVersion(file: string) {
  try {
    const version = JSON.parse(fs.readFileSync(file, 'utf8'))?.version;
    return typeof version === 'string' && /^\d+\.\d+\.\d+[-+.\w]*$/.test(version) ? version : 'unknown';
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return 'not installed';
    if (error instanceof SyntaxError || ['ENOTDIR', 'EISDIR', 'EACCES', 'EPERM'].includes(errorCode(error) ?? '')) return 'unreadable';
    throw error;
  }
}

function matchesPackage(root: string, pinned: ReadonlyMap<string, Buffer>) {
  let checked = 0;
  function visit(folder: string, prefix: string): boolean {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name), name = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        if (!visit(file, `${name}/`)) return false;
        continue;
      }
      const expected = pinned.get(name);
      if (!entry.isFile() || !expected || !fs.readFileSync(file).equals(expected)) return false;
      checked++;
    }
    return true;
  }
  return visit(root, '') && checked === pinned.size;
}

export function verifyGraphiti(loader: NodeJS.Require, use: keyof typeof entries) {
  const lock = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { version: string; resolved: string; integrity: string }>;
  };
  const pin = lock.packages?.['node_modules/graphiti'];
  requireValue(pin?.version && /^file:vendor\/graphiti-[\w.-]+\.tgz$/.test(pin.resolved) && pin.integrity,
    'Graphiti must be pinned to a vendored archive with an integrity hash in package-lock.json.', RENDERER_MISMATCH);
  const archiveName = pin.resolved.slice('file:'.length);
  const installed = loader.resolve.paths('graphiti')?.map(folder => path.join(folder, 'graphiti')).find(folder => fs.existsSync(folder));
  const found = installed ? packageVersion(path.join(installed, 'package.json')) : 'not installed';
  const prefix = `Graphiti renderer: expected ${pin.version} (${path.basename(archiveName)}), found ${found}.`;
  const archivePath = path.join(REPO_ROOT, archiveName);
  requireValue(fs.existsSync(archivePath), `${prefix} The pinned archive is missing.`, RENDERER_MISMATCH);
  const archive = fs.readFileSync(archivePath);
  requireValue(`sha512-${createHash('sha512').update(archive).digest('base64')}` === pin.integrity,
    `${prefix} The vendored archive does not match package-lock.json.`, RENDERER_MISMATCH);
  const pinned = vendoredFiles(archive);
  const root = installed && fs.realpathSync(installed);
  requireValue(root && found === pin.version && matchesPackage(root, pinned),
    `${prefix} The installed files do not match the pinned archive. Reinstall Graphiti from the vendored archive.`, RENDERER_MISMATCH);
  for (const [specifier, file] of entries[use]) {
    requireValue(pinned.has(file) && loader.resolve(specifier) === path.join(root, file),
      `${prefix} ${specifier} does not resolve to the verified package.`, RENDERER_MISMATCH);
  }
  return {
    expectedVersion: pin.version,
    read(file: string) {
      const bytes = pinned.get(file);
      requireValue(bytes, `${prefix} ${file} is missing from the pinned archive.`, RENDERER_MISMATCH);
      return bytes.toString('utf8').replace(/\r\n?/g, '\n');
    }
  };
}
