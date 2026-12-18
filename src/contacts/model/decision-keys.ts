import { hash } from '../core/lib.ts';
import { comparableName } from '../core/identity.ts';

export const LEGACY_REACH = 'heartbeat.reachOut.v1:synthetic:';
export const LEGACY_DRAFT = 'heartbeat.friendshipTagDraft.v1:';
export const LEGACY_SKIP = 'heartbeat.friendshipTagSkip.v1:';
export const LEGACY_CHART = 'heartbeat.chartEdits.v1';
export const TRANSFER_BYTES = 4 * 1024 * 1024;
export const TRANSFER_ROWS = 10000;

export function legacyReachId(namespace: string, tab: string | null, kind: 'household' | 'person', key: string): string {
  return hash(JSON.stringify([namespace, tab, kind, key]));
}

export function chartTag(label: string, editKey?: string): string {
  const value = editKey ?? (comparableName(label) ?? '');
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of value) {
    const c = ch.codePointAt(0);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (editKey ? 'sheet:' : '') + (b >>> 0).toString(36) + '-' + (a >>> 0).toString(36);
}

export function dashboardChartKey(personId: string): string {
  return JSON.stringify(['heartbeat-dashboard-person-v2', personId]);
}

export type DecisionTarget =
  ['person', string] | ['household', string, string[], string[]] |
  ['draft' | 'skip', string] | ['chart'];
export type DecisionAction = 'snooze' | 'reached_out' | 'return' | 'undo' | 'draft' | 'skip' | 'chart';

export interface DecisionOperation {
  id: string;
  previous: string | null;
  target: DecisionTarget;
  action: DecisionAction;
  value: string | null;
  on: string | null;
  zone: string | null;
}

export interface DecisionTransfer {
  schemaVersion: 2;
  dataClass: 'synthetic';
  workbookId: string;
  entries: Record<string, string>;
  operations: DecisionOperation[];
}

export interface DecisionAcknowledgements {
  generation: number;
  workbookId: string;
  entries: Record<string, string[]>;
  operations: DecisionOperation[];
  heads: DecisionOperation[];
  legacyHeads: DecisionOperation[];
  legacyTab: string | null;
  priorTargets: number;
  orphans: number;
}
