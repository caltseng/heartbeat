import { hash, hashJSON } from '../core/lib.ts';
import { comparableName } from '../core/identity.ts';

export const LEGACY_REACH = 'heartbeat.reachOut.v1:synthetic:';
export const LEGACY_REACH_RETURNED = 'heartbeat:reach-out-returned';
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

export function decisionJournalId(workbookId: string): string {
  return hashJSON(['heartbeat-decision-journal-v2', workbookId]);
}

export type DecisionTarget =
  ['person', string] | ['household', string, string[], string[]] |
  ['draft' | 'skip' | 'tag-review' | 'reach-exclusion', string] | ['chart'];
export type DecisionAction = 'snooze' | 'reached_out' | 'return' | 'undo' | 'draft' | 'skip' | 'tag-review' | 'chart' | 'exclude' | 'restore';

export interface DecisionOperation {
  id: string;
  previous: string | null;
  target: DecisionTarget;
  action: DecisionAction;
  value: string | null;
  on: string | null;
  zone: string | null;
  legacyTab?: string;
}

export interface DecisionTransfer {
  schemaVersion: 2;
  dataClass: 'synthetic';
  workbookId: string;
  entries: Record<string, string>;
  operations: DecisionOperation[];
}

export interface ChartChoices {
  hide: string[];
  show: string[];
  business: string[];
  person: string[];
  combine: string[][];
  lines: Record<'direct' | 'text' | 'group', boolean>;
}

function applyChartListEdit<T>(current: T[], from: T[], to: T[]): T[] {
  const previously = new Set(from.map(item => JSON.stringify(item)));
  const next = new Set(to.map(item => JSON.stringify(item)));
  const result = new Map(current.filter(item => !previously.has(JSON.stringify(item)) || next.has(JSON.stringify(item)))
    .map(item => [JSON.stringify(item), item]));
  for (const item of to) if (!previously.has(JSON.stringify(item))) result.set(JSON.stringify(item), item);
  return [...result.values()];
}

function combineRowsBySource(rows: string[][]): Map<string, string[][]> {
  const groups = new Map<string, string[][]>();
  for (const row of rows) {
    const group = groups.get(row[0]);
    if (group) group.push(row);
    else groups.set(row[0], [row]);
  }
  return groups;
}

function applyCombineEdit(current: string[][], from: string[][], to: string[][]): string[][] {
  if (JSON.stringify(current) === JSON.stringify(from)) return to;
  const previous = combineRowsBySource(from);
  const next = combineRowsBySource(to);
  const live = combineRowsBySource(current);
  const ordered = new Set<string>(), conflicted = new Set<string>();
  for (const source of new Set([...previous.keys(), ...next.keys()])) {
    const before = JSON.stringify(previous.get(source));
    if (before === JSON.stringify(next.get(source))) continue;
    (before === JSON.stringify(live.get(source)) ? ordered : conflicted).add(source);
  }
  const updated = applyChartListEdit(current.filter(row => conflicted.has(row[0])),
    from.filter(row => conflicted.has(row[0])), to.filter(row => conflicted.has(row[0])));
  const retained = new Set(updated.map(row => JSON.stringify(row)));
  const untouched = current.filter(row => !ordered.has(row[0]) &&
    (!conflicted.has(row[0]) || retained.delete(JSON.stringify(row))));
  untouched.push(...updated.filter(row => retained.has(JSON.stringify(row))));
  // Replay is order-sensitive across sources, so place restored rows against
  // surviving rows instead of appending them behind concurrent changes.
  const anchors = new Map<string, number[]>();
  untouched.forEach((row, index) => {
    const key = JSON.stringify(row);
    const positions = anchors.get(key);
    if (positions) positions.push(index);
    else anchors.set(key, [index]);
  });
  const inserts = new Map<number, string[][]>();
  let at = untouched.length;
  for (let i = to.length - 1; i >= 0; i--) {
    const row = to[i];
    if (!ordered.has(row[0])) {
      at = anchors.get(JSON.stringify(row))?.pop() ?? at;
      continue;
    }
    const rows = inserts.get(at);
    if (rows) rows.push(row);
    else inserts.set(at, [row]);
  }
  return untouched.flatMap((row, index) => [...(inserts.get(index) ?? []).reverse(), row])
    .concat((inserts.get(untouched.length) ?? []).reverse());
}

export function applyChartEdit(base: ChartChoices, before: ChartChoices, after: ChartChoices): ChartChoices {
  return {
    hide: applyChartListEdit(base.hide, before.hide, after.hide),
    show: applyChartListEdit(base.show, before.show, after.show),
    business: applyChartListEdit(base.business, before.business, after.business),
    person: applyChartListEdit(base.person, before.person, after.person),
    combine: applyCombineEdit(base.combine, before.combine, after.combine),
    lines: {
      direct: before.lines.direct === after.lines.direct ? base.lines.direct : after.lines.direct,
      text: before.lines.text === after.lines.text ? base.lines.text : after.lines.text,
      group: before.lines.group === after.lines.group ? base.lines.group : after.lines.group,
    }
  };
}

export const CHART_EDIT_SOURCE = `const applyChartListEdit=${applyChartListEdit.toString()};
const combineRowsBySource=${combineRowsBySource.toString()};
const applyCombineEdit=${applyCombineEdit.toString()};
const applyChartEdit=${applyChartEdit.toString()};`;

export interface DecisionAcknowledgements {
  generation: number;
  epoch: number;
  workbookId: string;
  entries: Record<string, string[]>;
  operations: DecisionOperation[];
  heads: DecisionOperation[];
  legacyHeads: DecisionOperation[];
  chart: ChartChoices;
  priorTargets: number;
  orphans: number;
}
