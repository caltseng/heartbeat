export type SourceAttention = {
  id: string;
  label: string;
  failing: boolean;
  oldest: string | null;
  undated: boolean;
  saves: number;
  daily?: { label: string; retrievedAt: number; expiresAt: number }[];
  covered?: true;
};

// This also runs in standalone HTML; keep it independent of imported helpers.
export function sourceCardState(source: SourceAttention, now: number) {
  if (source.failing) return { kind: 'failing', label: 'Needs attention', title: `${source.label} needs attention`,
    next: 'Check Sources before trying again.' } as const;
  if (!source.saves) return { kind: 'missing', label: 'Never imported' } as const;
  const staleExport = source.daily?.find(row => now > row.expiresAt);
  if (staleExport) return { kind: 'stale', label: 'Needs refresh', title: `${staleExport.label} Muse export is stale`,
    next: 'Sync the Muse folder from Drive, then run your private refresh.' } as const;
  if (source.covered && !source.daily?.length && source.oldest === null && !source.undated)
    return { kind: 'covered', label: 'Covered by Muse' } as const;
  const age = source.oldest === null ? NaN : Math.floor((now - Date.parse(source.oldest)) / 86400000);
  if (age >= 14) return { kind: 'stale', label: 'Needs refresh',
    title: `${source.label}${source.saves > 1 ? ' has a save ' : ' is '}${age} days old`,
    next: 'Refresh source' } as const;
  if (source.undated || !Number.isFinite(age) && !source.daily?.length) return { kind: 'unknown', label: 'Save date unknown' } as const;
  if (age < 0 || source.daily?.some(row => now < row.retrievedAt)) return { kind: 'unknown', label: 'Check save date' } as const;
  return { kind: 'recent', label: 'Recently saved' } as const;
}
