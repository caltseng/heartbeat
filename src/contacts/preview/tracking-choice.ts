import { hashJSON } from '../core/lib.ts';
import { memberRef } from '../model/connection-identity.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ChartMember } from '../model/connection-types.ts';

export function trackingScope(snapshot: ContactSnapshot): string {
  return 'heartbeat.notTracking.v1:' + hashJSON([snapshot.dataClass, snapshot.sheet?.spreadsheetId ?? snapshot.namespace,
    snapshot.sheet?.selectedTab ?? null]) + ':';
}

export function trackingMemberKeys(members: readonly ChartMember[], captures?: ReadonlyMap<'messenger' | 'instagram', string>): string[] {
  return [...new Set(members.flatMap(member => {
    if ('reportedChatId' in member) {
      if (!member.reportedChatId) {
        // Snapshot positions are meaningful only within the exact source capture.
        const capture = captures?.get(member.source);
        return capture ? [hashJSON([capture, memberRef(member)])] : [];
      }
      return [hashJSON([memberRef(member), member.participantName?.trim().toLowerCase() ?? null])];
    }
    return [hashJSON(memberRef(member))];
  }))].sort();
}

export function readTrackingChoices(scope?: string): { key: string; label: string; members: string[] }[] {
  if (!scope) return [];
  return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).flatMap(key => {
    if (!key?.startsWith(scope)) return [];
    const raw = localStorage.getItem(key);
    if (raw === null) return [];
    const choice = JSON.parse(raw);
    if (typeof choice?.label !== 'string' || !Array.isArray(choice.members) || !choice.members.length ||
      !choice.members.every((member: unknown) => typeof member === 'string' && /^[a-f0-9]{64}$/.test(member)))
      throw new Error('Invalid tracking choice.');
    return [{ key, label: choice.label, members: choice.members }];
  });
}
