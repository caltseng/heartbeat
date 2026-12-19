// Shared by the loopback triage-sync helper and triage.html. The port is fixed because the page's Content-Security-Policy
// pins connect-src to exactly this loopback origin.
export const TRIAGE_SYNC_PORT = 47613;
export const TRIAGE_SYNC_ORIGIN = `http://127.0.0.1:${TRIAGE_SYNC_PORT}`;
export const TRIAGE_SYNC_TOKEN_HEADER = 'x-heartbeat-sync-token';
// The helper prints triage.html#heartbeat-sync=<token>; the page keeps the token and removes it from the address bar.
export const TRIAGE_SYNC_FRAGMENT = 'heartbeat-sync';
export const TRIAGE_SYNC_MAX_CHANGES = 200;
export const TRIAGE_SYNC_MAX_BODY_BYTES = 1024 * 1024;
export const TRIAGE_SYNC_DEBOUNCE_MS = 3000;
export const TRIAGE_SYNC_COMMAND = 'npm run contacts:triage-sync -- --config "<private triage-sync.json>"';
