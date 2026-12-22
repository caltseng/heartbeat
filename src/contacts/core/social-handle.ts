export type SocialHandleEvidence = { username?: string; handle?: string; socialHandles?: readonly string[] };

export function isStableInstagramThreadId(id: string | null | undefined): id is string {
  return typeof id === 'string' && /^(?:\d+|local-[a-f0-9]{32})$/.test(id);
}

export function socialHandle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const token = value.trim().replace(/^@/, '');
  return /^(?=.*[a-z0-9])[a-z0-9._-]+$/i.test(token) ? token.toLowerCase() : null;
}

export function observedSocialHandles(member: SocialHandleEvidence): Set<string> {
  return new Set([member.username, member.handle, ...member.socialHandles ?? []].map(socialHandle).filter(Boolean));
}

export function retainSocialHandles<T extends SocialHandleEvidence & { id: string | null }>(
  participants: T[], ...rosters: readonly (readonly (SocialHandleEvidence & { id: string | null })[])[]
): T[] {
  const handlesById = new Map<string, Set<string>>();
  const counts = (roster: readonly { id: string | null }[]) => {
    const ids = new Map<string, number>();
    for (const { id } of roster) if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
    return ids;
  };
  for (const roster of rosters) {
    const ids = counts(roster);
    for (const member of roster) {
      if (!member.id || ids.get(member.id) !== 1) continue;
      const observed = observedSocialHandles(member);
      if (!observed.size) continue;
      const handles = handlesById.get(member.id) ?? new Set<string>();
      for (const handle of observed) handles.add(handle);
      handlesById.set(member.id, handles);
    }
  }
  if (!handlesById.size) return participants;
  const ids = counts(participants);
  return participants.map(member => {
    const retained = member.id && ids.get(member.id) === 1 && handlesById.get(member.id);
    if (!retained) return member;
    const own = observedSocialHandles(member);
    const combined = new Set([...own, ...retained]);
    return combined.size === own.size ? member : { ...member, socialHandles: [...combined].sort() };
  });
}
