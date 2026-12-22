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

// A group titled with two names ("A and B Surname", "A Surname and B Surname" or "A Surname and B") whose only other
// members are two usernames names them when each username fits exactly one name and they fit different names. A
// given name alone belongs to its member only by assignment: a trailing surname is B's, and names A only when A's own
// username carries it. Usernames that fit both names, or neither, stay unnamed.
function instagramPairNames(title: string | null | undefined, handles: readonly string[]): Map<string, string> | null {
  if (typeof title !== 'string' || handles.length !== 2 || handles[0] === handles[1]) return null;
  const parts = title.trim().split(/\s+(?:and|&|\+)\s+/i);
  if (parts.length !== 2) return null;
  const words = parts.map(part => part.split(/\s+/));
  if (words.some(list => !list.every(word => /^\p{L}[\p{L}'-]*$/u.test(word)))) return null;
  const fit = (handle: string, index: number): { name: string | null } | null => {
    const own = words[index], other = words[1 - index];
    if (own.length >= 2) {
      const name = own.join(' ');
      return instagramHandleMatch(handle, [fullNameKey(name)].filter(Boolean)) ? { name } : null;
    }
    const borrowed = other.length >= 2 ? `${own[0]} ${other.at(-1)}` : null;
    if (borrowed && instagramHandleMatch(handle, [fullNameKey(borrowed)].filter(Boolean))) return { name: borrowed };
    const given = own[0].normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    return handleHasGiven(handle, given, 3) ? { name: null } : null;
  };
  const fits = handles.map(handle => [0, 1].flatMap(index => {
    const result = fit(handle, index);
    return result ? [{ index, name: result.name }] : [];
  }));
  if (fits.some(list => list.length !== 1) || fits[0][0].index === fits[1][0].index) return null;
  const named = new Map(handles.flatMap((handle, index) => fits[index][0].name ? [[handle, fits[index][0].name] as const] : []));
  if (new Set([...named.values()].map(fullNameKey)).size !== named.size) return null;
  return named.size ? named : null;
}

function handleHasGiven(handle: string, given: string, minimum: number) {
  if (given.length < minimum || !/^[a-z]+$/.test(given)) return false;
  const segments = handle.split(/[\d._]+/).filter(Boolean);
  return segments.includes(given) || (handleLetters(handle) ?? '').startsWith(given);
}

// A weaker hint for Review links only: a distinctive first name (4+ letters) as a whole part of the username.
function instagramHandleGivenName(handle: string, given: string): boolean {
  return handleHasGiven(handle, given, 4);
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
