// Shared by the loopback triage-sync helper and triage.html. The port is fixed because the page's Content-Security-Policy
// pins connect-src to this loopback origin (and its own origin, when the helper serves it).
export const TRIAGE_SYNC_PORT = 47613;
export const TRIAGE_SYNC_ORIGIN = `http://127.0.0.1:${TRIAGE_SYNC_PORT}`;
export const TRIAGE_SYNC_TOKEN_HEADER = 'x-heartbeat-sync-token';
export const TRIAGE_SYNC_KEY = 'heartbeat.triageSync.v1';
// The helper prints triage.html#heartbeat-sync=<token>; the page keeps the token and removes it from the address bar.
export const TRIAGE_SYNC_FRAGMENT = 'heartbeat-sync';
export const QUICK_TAG_HASH = '#quick-tag';
export const TRIAGE_SYNC_MAX_CHANGES = 200;
export const TRIAGE_SYNC_MAX_BODY_BYTES = 1024 * 1024;
export const TRIAGE_SYNC_DEBOUNCE_MS = 3000;
// The only pages the helper serves (with their linked photos), read-only, from the folder holding the configured triage.html. App browser panels block
// page requests to loopback from other origins, so triage opened from the helper's own origin calls the API same-origin.
export const TRIAGE_SYNC_PAGES: readonly string[] = ['dashboard.html', 'connections.html', 'people.html', 'activity.html', 'sources.html', 'triage.html',
  'link-people.html'];
export const TRIAGE_SYNC_COMMAND = 'npm run contacts:triage-sync -- --config "<private triage-sync.json>"';
export const HELPER_WORKSPACE_MARKER = 'heartbeat-helper-workspace';
export const PRIVATE_DECISION_PREFIXES = [
  'heartbeat.chartEdits.v1', 'heartbeat.linkPeople.v1', 'heartbeat.reachOut.v1:private:'
] as const;
export const SHEET_DRAFT_PREFIXES = ['heartbeat.friendshipTagDraft.v1:', 'heartbeat.friendshipStatusDraft.v1:'] as const;
