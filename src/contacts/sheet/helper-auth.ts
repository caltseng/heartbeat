import crypto from 'node:crypto';
import type http from 'node:http';

// Request checks for the loopback Sheet helper. Pages opened from the helper need no sign-in: any browser on this PC may use
// them. Other websites stay out because every request must name this exact host and every API call must come from the
// helper's own origin, which browsers report and pages cannot forge. Other origins need the key, kept in the service file.
const KEY = /^[A-Za-z0-9_-]{43}$/;
export const newKey = () => crypto.randomBytes(32).toString('base64url');
export const validKey = (value: unknown): value is string => typeof value === 'string' && KEY.test(value);

// Top-level navigation (typed address, bookmark, link or app panel) may come from any site, which cannot read the response.
// Everything else must come from this origin or the address bar.
export function isNavigation(req: http.IncomingMessage): boolean {
  return req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' &&
    (req.headers['sec-fetch-dest'] === undefined || req.headers['sec-fetch-dest'] === 'document');
}

// Browsers send Origin on every POST and cross-origin read, and Sec-Fetch-Site on every request. A request with neither
// (or with a contradicting Sec-Fetch-Site) is refused. `null`, sent by file pages and sandboxed frames, never matches.
export function isSameOrigin(req: http.IncomingMessage, port: number): boolean {
  const { host, origin } = req.headers, site = req.headers['sec-fetch-site'];
  return host === `127.0.0.1:${port}` && (origin === undefined ? site === 'same-origin' :
    origin === `http://127.0.0.1:${port}` && (site === undefined || site === 'same-origin'));
}
