import { isUtf8 } from 'node:buffer';

const nonAscii = /[\u0080-\u00ff]/;
const nonLatin1 = /[^\u0000-\u00ff]/;
const multibyte = /[\u00c2-\u00df][\u0080-\u00bf]|[\u00e0-\u00ef][\u0080-\u00bf]{2}|[\u00f0-\u00f4][\u0080-\u00bf]{3}/g;

function decodedFragment(fragment: string): string | null {
  // A Latin letter followed by a nonbreaking space can be perfectly valid text.
  if (fragment.length === 2 && fragment[1] === '\u00a0') return null;
  const bytes = Buffer.from(fragment, 'latin1');
  if (!isUtf8(bytes)) return null;
  const decoded = bytes.toString('utf8');
  return /[\u0080-\u009f\ufeff\ufffd]/.test(decoded) ? null : decoded;
}

export function repairMetaName<T extends string | null | undefined>(name: T): string | T {
  if (typeof name !== 'string' || !nonAscii.test(name) || nonLatin1.test(name)) return name;
  if (nonAscii.test(name.replace(multibyte, fragment => decodedFragment(fragment) === null ? fragment : ''))) return name;
  return Buffer.from(name, 'latin1').toString('utf8');
}

export function hasNameMojibake(name: string | null | undefined): boolean {
  if (!name) return false;
  // A valid fragment can survive when the whole string cannot safely be decoded.
  if (/[\u0080-\u009f\ufffd]/.test(name)) return true;
  for (const [fragment] of name.matchAll(multibyte)) if (decodedFragment(fragment) !== null) return true;
  return false;
}
