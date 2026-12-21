import { isUtf8 } from 'node:buffer';

const nonAscii = /[\u0080-\u00ff]/;
const nonLatin1 = /[^\u0000-\u00ff]/;
const multibyte = /[\u00c2-\u00df][\u0080-\u00bf]|[\u00e0-\u00ef][\u0080-\u00bf]{2}|[\u00f0-\u00f4][\u0080-\u00bf]{3}/g;

export function repairMetaName<T extends string | null | undefined>(name: T): string | T {
  if (typeof name !== 'string' || !nonAscii.test(name) || nonLatin1.test(name)) return name;
  const bytes = Buffer.from(name, 'latin1');
  if (!isUtf8(bytes)) return name;
  const decoded = bytes.toString('utf8');
  return /[\u0080-\u009f\ufeff\ufffd]/.test(decoded) ? name : decoded;
}

export function hasNameMojibake(name: string | null | undefined): boolean {
  if (!name) return false;
  // A valid fragment can survive when the whole string cannot safely be decoded.
  for (const [fragment] of name.matchAll(multibyte)) if (repairMetaName(fragment) !== fragment) return true;
  return false;
}
