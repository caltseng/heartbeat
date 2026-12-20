export type SourceAttention = {
  id: string;
  label: string;
  failing: boolean;
  oldest: string | null;
  undated: boolean;
  saves: number;
};

// This also runs in standalone HTML; keep it independent of imported helpers.
export function sourceCardState(source: SourceAttention, now: number) {
  if (!source.saves) return { kind: 'missing', label: 'Never imported' } as const;
  if (source.failing) return { kind: 'failing', label: 'Needs attention', title: `${source.label} needs attention`,
    next: 'Check the import steps before trying again.' } as const;
  const age = source.oldest === null ? NaN : Math.floor((now - Date.parse(source.oldest)) / 86400000);
  if (age >= 14) return { kind: 'stale', label: 'Needs refresh',
    title: `${source.label}${source.saves > 1 ? ' has a save ' : ' is '}${age} days old`,
    next: 'Refresh this source to bring its dates and names up to date.' } as const;
  if (source.undated || !Number.isFinite(age)) return { kind: 'unknown', label: 'Save date unknown' } as const;
  if (age < 0) return { kind: 'unknown', label: 'Check save date' } as const;
  return { kind: 'recent', label: 'Recently saved' } as const;
}
