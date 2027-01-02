// Shared by the loopback triage-sync helper and triage.html. The port is fixed because the page's Content-Security-Policy
// pins connect-src to this loopback origin (and its own origin, when the helper serves it).
export const TRIAGE_SYNC_PORT = 47613;
export const TRIAGE_SYNC_ORIGIN = `http://127.0.0.1:${TRIAGE_SYNC_PORT}`;
export const TRIAGE_SYNC_TOKEN_HEADER = 'x-heartbeat-sync-token';
export const TRIAGE_SYNC_COLUMN_APPROVAL_HEADER = 'x-heartbeat-column-approval';
// Prefix for each browser's own Sheet-saving state (pauses and unconfirmed household saves).
export const TRIAGE_SYNC_KEY = 'heartbeat.triageSync.v1';
export const QUICK_TAG_HASH = '#quick-tag';
export const TRIAGE_SYNC_MAX_CHANGES = 200;
export const TRIAGE_SYNC_MAX_BODY_BYTES = 1024 * 1024;
export const TRIAGE_SYNC_DEBOUNCE_MS = 3000;
// The only pages the helper serves (with their linked photos), read-only, from the folder holding the configured triage.html. App browser panels block
// page requests to loopback from other origins, so triage opened from the helper's own origin calls the API same-origin.
export const TRIAGE_SYNC_PAGES: readonly string[] = ['dashboard.html', 'reach-out.html', 'connections.html', 'people.html', 'activity.html', 'sources.html', 'triage.html',
  'link-people.html'];
// Starts the helper if needed and opens the live app.
export const HELPER_OPEN_COMMAND = 'npm run contacts:sheet-helper -- open';
export const TRIAGE_SYNC_COMMAND = 'npm run contacts:triage-sync -- --config "<private triage-sync.json>"';

// Owner edits live in the helper's private edit store; pages keep browser storage only as a cache of it.
// Every `heartbeat.` key is an owner edit except this browser's own Sheet-sync pause, edit-store markers and
// view preferences (dismissed chart notes, showing older contacts or unsaved numbers), which stay per browser and work
// in read-only copies.
export const EDIT_STORE_PATH = '/v1/edits';
export const EDIT_STORE_IMPORT_PATH = '/v1/edits/import';
export const EDIT_STORE_IMPORT_VERSION = 2;
export const EDIT_STORE_LOCAL_PREFIXES: readonly string[] = ['heartbeat.triageSync.', 'heartbeat.editStore.',
  'heartbeat.dismissedNotes.', 'heartbeat.showOlderContacts.', 'heartbeat.showUnsavedNumbers.'];
export const EDIT_STORE_MAX_VALUE_BYTES = 1024 * 1024;
export const EDIT_STORE_MAX_BYTES = 32 * 1024 * 1024;
export const EDIT_STORE_MAX_KEYS = 50000;
export const EDIT_STORE_MAX_IMPORT_BYTES = 16 * 1024 * 1024;
export interface EditImport {
  revision: number;
  already: boolean;
  added: number;
  kept: number;
  unchanged: number;
  skipped: number;
  skippedKeys: string[];
}
export function isSharedEditKey(key: unknown): key is string {
  return typeof key === 'string' && key.length <= 1024 && key.startsWith('heartbeat.') &&
    !EDIT_STORE_LOCAL_PREFIXES.some(prefix => key.startsWith(prefix));
}
