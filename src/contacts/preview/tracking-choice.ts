import { hashJSON } from '../core/lib.ts';
import { memberRef } from '../model/connection-identity.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ChartMember } from '../model/connection-types.ts';

export function trackingScope(snapshot: ContactSnapshot): string {
  return 'heartbeat.notTracking.v1:' + hashJSON([snapshot.dataClass, snapshot.sheet?.spreadsheetId ?? snapshot.namespace,
    snapshot.sheet?.selectedTab ?? null]) + ':';
}

export function trackingMemberKeys(members: readonly ChartMember[], captures?: ReadonlyMap<'messenger' | 'instagram', string>,
  accounts?: ReadonlyMap<string, string | null>, includePriorChatSlots = false): string[] {
  return [...new Set(members.flatMap(member => {
    if ('reportedChatId' in member) {
      const ref = memberRef(member), account = accounts?.get(ref);
      if (account === null) return [];
      const verified = account ? [hashJSON(['account', account])] : [];
      if (account && (!includePriorChatSlots || !member.reportedChatId)) return verified;
      if (!member.reportedChatId) {
        // Snapshot positions are meaningful only within the exact source capture.
        const capture = captures?.get(member.source);
        return capture ? [hashJSON([capture, ref])] : [];
      }
      // Match choices made before the account ID was reported, but don't save
      // new choices against a weaker slot when the account is already known.
      return [...verified, hashJSON([ref, member.participantName?.trim().toLowerCase() ?? null])];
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
    const choice: unknown = JSON.parse(raw);
    if (!choice || typeof choice !== 'object' || !('label' in choice) || typeof choice.label !== 'string' ||
      !('members' in choice) || !Array.isArray(choice.members) || !choice.members.length ||
      !choice.members.every((member: unknown): member is string => typeof member === 'string' && /^[a-f0-9]{64}$/.test(member)))
      throw new Error('Invalid tracking choice.');
    return [{ key, label: choice.label, members: choice.members }];
  });
}
