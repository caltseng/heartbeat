import { isUtf8 } from 'node:buffer';

const nonAscii = /[\u0080-\u00ff]/;
const nonLatin1 = /[^\u0000-\u00ff]/;
const multibyte = /[\u00c2-\u00df][\u0080-\u00bf]|[\u00e0-\u00ef][\u0080-\u00bf]{2}|[\u00f0-\u00f4][\u0080-\u00bf]{3}/g;
const encodedNbsp = '\u00c2\u00a0';

function isEncodedFragment(fragment: string, offset: number, name: string): boolean {
  if (fragment.length === 2 && !/[\u0080-\u009f]/.test(fragment[1])) {
    // A Latin letter followed by punctuation is weak evidence except for common mojibake leads.
    if (!/^[\u00c2\u00c3\u00d0\u00d1\u00d7-\u00d9]/.test(fragment)) return false;
    if (fragment[1] === '\u00a0' && (fragment[0] !== '\u00c3' ||
      !/[a-z]/.test(name[offset - 1] ?? '') || /[A-Z]/.test(name[offset + 2] ?? ''))) return false;
  }
  const bytes = Buffer.from(fragment, 'latin1');
  return isUtf8(bytes) && !/[\u0080-\u009f\ufeff\ufffd]/.test(bytes.toString('utf8'));
}

export function repairMetaName<T extends string | null | undefined>(name: T): string | T {
  if (typeof name !== 'string' || !nonAscii.test(name) || nonLatin1.test(name)) return name;
  let evidence = false;
  if (nonAscii.test(name.replace(multibyte, (fragment: string, offset: number) => {
    if (fragment === encodedNbsp) return '';
    if (!isEncodedFragment(fragment, offset, name)) return fragment;
    evidence = true;
    return '';
  })) || !evidence) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.trim() ? decoded : name;
}

export function hasNameMojibake(name: string | null | undefined): boolean {
  if (!name) return false;
  // A valid fragment can survive when the whole string cannot safely be decoded.
  if (/[\u0080-\u009f\ufffd]/.test(name)) return true;
  for (const match of name.matchAll(multibyte)) if (isEncodedFragment(match[0], match.index!, name)) return true;
  return false;
}
