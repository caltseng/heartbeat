import crypto from 'node:crypto';
import type http from 'node:http';

// Browser sign-in for the loopback Sheet helper. A one-time pairing link sets an HttpOnly, SameSite=Lax cookie, so later
// visits to http://127.0.0.1:47613/ need no key in the address. Lax lets ordinary top-level navigation carry the cookie
// while cross-site fetches, frames and form posts never do; the helper also checks Origin and Sec-Fetch-Site on every API call.
export const SESSION_COOKIE = 'heartbeat_helper';
export const PAIR_PATH = '/pair';
export const PAIR_TTL_MS = 15 * 60 * 1000;
const COOKIE_MAX_AGE_S = 400 * 24 * 60 * 60;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

export interface HelperSecrets { token: string; cookieSecret: string }

export const newSecrets = (): HelperSecrets => ({ token: crypto.randomBytes(32).toString('base64url'),
  cookieSecret: crypto.randomBytes(32).toString('base64url') });
export const validSecrets = (value: unknown): value is HelperSecrets => !!value && typeof value === 'object' &&
  SECRET.test((value as HelperSecrets).token) && SECRET.test((value as HelperSecrets).cookieSecret);

const sign = (secret: string, purpose: string, value: string) =>
  crypto.createHmac('sha256', Buffer.from(secret, 'base64url')).update(`${purpose}\n${value}`).digest('base64url');
const same = (a: string, b: string) => {
  const left = Buffer.from(a, 'latin1'), right = Buffer.from(b, 'latin1');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

// A pairing code is minted from the saved secret (by the service command, with no running helper needed) and is spent on
// first use. It expires after PAIR_TTL_MS, and a new secret invalidates every code and paired browser.
export function mintPairingCode(secrets: HelperSecrets, now = Date.now()): string {
  const body = `${now + PAIR_TTL_MS}.${crypto.randomBytes(12).toString('base64url')}`;
  return `${body}.${sign(secrets.cookieSecret, 'pair', body)}`;
}

export function createHelperSession(secrets: HelperSecrets, clock: () => number = Date.now) {
  const spent = new Map<string, number>();
  function redeem(code: unknown): boolean {
    if (typeof code !== 'string' || code.length > 200) return false;
    const match = /^(\d{13})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{43})$/.exec(code);
    if (!match || !same(match[3], sign(secrets.cookieSecret, 'pair', `${match[1]}.${match[2]}`))) return false;
    const expires = Number(match[1]), now = clock();
    for (const [nonce, at] of spent) if (at < now) spent.delete(nonce);
    if (expires < now || expires > now + PAIR_TTL_MS || spent.has(match[2])) return false;
    spent.set(match[2], expires);
    return true;
  }
  function cookie(): string {
    const id = crypto.randomBytes(18).toString('base64url');
    return `${SESSION_COOKIE}=${id}.${sign(secrets.cookieSecret, 'session', id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE_S}`;
  }
  function paired(req: http.IncomingMessage): boolean {
    const header = req.headers.cookie;
    if (typeof header !== 'string' || header.length > 8192) return false;
    return header.split(';').some(part => {
      const [name, value] = part.trim().split('=', 2);
      const match = name === SESSION_COOKIE ? /^([A-Za-z0-9_-]{24})\.([A-Za-z0-9_-]{43})$/.exec(value ?? '') : null;
      return !!match && same(match[2], sign(secrets.cookieSecret, 'session', match[1]));
    });
  }
  return { redeem, cookie, paired, token: secrets.token };
}
export type HelperSession = ReturnType<typeof createHelperSession>;

// Top-level navigation (typed address, bookmark, link or app panel) may come from any site; it carries the cookie only
// because it is Lax and cannot read the response. Everything else must come from this origin or the address bar.
export function isNavigation(req: http.IncomingMessage): boolean {
  return req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' &&
    (req.headers['sec-fetch-dest'] === undefined || req.headers['sec-fetch-dest'] === 'document');
}
