import { emailKey, fullNameKey, mailboxKey } from './identity.ts';
import { NICKNAMES } from './name-variants.ts';

// How an Instagram username names a Sheet contact. Nothing matches on a last name alone.
type HandleMatch = 'full-name' | 'nickname' | 'initial' | 'email';

// Instagram shows an account without a display name by its username: lowercase letters, digits, periods and underscores.
const HANDLE = /^[a-z0-9._]{2,30}$/;
function instagramHandle(name: string | null | undefined): string | null {
  if (typeof name !== 'string') return null;
  const value = name.trim();
  return HANDLE.test(value) && /[a-z]/.test(value) ? value : null;
}

const formals = (given: string) => new Set([given, ...NICKNAMES.get(given) ?? []]);
// Two given names stand for the same name: a curated nickname, a shared formal name or a 3+ letter prefix.
function sameGiven(short: string, given: string) {
  if (short === given) return true;
  const a = formals(short), b = formals(given);
  if ([...a].some(name => b.has(name))) return true;
  return short.length >= 3 && given.startsWith(short);
}

// The letters of a handle without leading or trailing digits and separators, e.g. `sam_tseng_14` -> `samtseng`.
function handleLetters(handle: string): string | null {
  const core = handle.replace(/^[\d._]+|[\d._]+$/g, '').replace(/[._]+/g, '');
  return /^[a-z]+$/.test(core) ? core : null;
}

// `names` are `fullNameKey` values (primary name and saved aliases); `emails` are the contact's saved addresses.
function instagramHandleMatch(handle: string, names: Iterable<string>, emails: Iterable<string> = []): HandleMatch | null {
  const compact = handle.replace(/[._]+/g, '');
  for (const email of emails) {
    const key = mailboxKey(email) ?? emailKey(email);
    const local = key?.split('@')[0].split('+')[0].replace(/[._-]+/g, '');
    if (local && local.length >= 4 && /[a-z]/.test(local) && local === compact) return 'email';
  }
  const letters = handleLetters(handle);
  if (!letters) return null;
  let best: HandleMatch | null = null;
  for (const name of names) {
    const parts = name.split(' ');
    if (parts.length < 2) continue;
    const first = parts[0], last = parts.at(-1);
    if (!/^[a-z]{2,}$/.test(first) || !/^[a-z]{2,}$/.test(last)) continue;
    const given = [letters.endsWith(last) ? letters.slice(0, -last.length) : null,
      letters.startsWith(last) ? letters.slice(last.length) : null];
    for (const [index, short] of given.entries()) {
      if (!short) continue;
      if (short === first) return 'full-name';
      if (short.length >= 2 && sameGiven(short, first)) best = 'nickname';
      else if (index === 0 && short.length === 1 && short === first[0] && last.length >= 3 && !best) best = 'initial';
    }
  }
  return best;
}

// A group titled "A and B Surname" (or "A Surname and B Surname") whose only other members are two usernames names
// them when each username matches exactly one of the two names and they match different names.
function instagramPairNames(title: string | null | undefined, handles: readonly string[]): Map<string, string> | null {
  if (typeof title !== 'string' || handles.length !== 2 || handles[0] === handles[1]) return null;
  const parts = title.trim().split(/\s+(?:and|&|\+)\s+/i);
  if (parts.length !== 2) return null;
  const words = parts.map(part => part.split(/\s+/));
  if (words.some(list => !list.every(word => /^\p{L}[\p{L}'-]*$/u.test(word)))) return null;
  if (words[0].length === 1 && words[1].length >= 2) words[0].push(words[1].at(-1));
  if (words.some(list => list.length < 2)) return null;
  const names = words.map(list => list.join(' '));
  const keys = names.map(fullNameKey);
  if (keys.some(key => !key) || keys[0] === keys[1]) return null;
  const fits = handles.map(handle => keys.flatMap((key, index) => instagramHandleMatch(handle, [key]) ? [index] : []));
  if (fits.some(list => list.length !== 1) || fits[0][0] === fits[1][0]) return null;
  return new Map(handles.map((handle, index) => [handle, names[fits[index][0]]]));
}

// A weaker hint for Review links only: a distinctive first name (4+ letters) as a whole part of the username.
function instagramHandleGivenName(handle: string, given: string): boolean {
  if (!/^[a-z]{4,}$/.test(given)) return false;
  const segments = handle.split(/[\d._]+/).filter(Boolean);
  return segments.includes(given) || (handleLetters(handle) ?? '').startsWith(given);
}

function instagramHandleText(match: HandleMatch): string {
  switch (match) {
    case 'full-name': return 'Instagram username has the same first and last name';
    case 'nickname': return 'Instagram username has a nickname and the same last name';
    case 'initial': return 'Instagram username has the first initial and the same last name';
    case 'email': return 'Instagram username matches a saved email address';
  }
}

export type { HandleMatch };
export { instagramHandle, instagramHandleGivenName, instagramHandleMatch, instagramHandleText, instagramPairNames };
