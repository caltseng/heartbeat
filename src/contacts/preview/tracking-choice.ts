import { hashJSON } from '../core/lib.ts';
import { memberRef } from '../model/connection-identity.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ChartMember, ConnectionModel } from '../model/connection-types.ts';

export function trackingScope(snapshot: ContactSnapshot): string {
  return 'heartbeat.notTracking.v1:' + hashJSON([snapshot.dataClass, snapshot.sheet?.spreadsheetId ?? snapshot.namespace,
    snapshot.sheet?.selectedTab ?? null]) + ':';
}

export function trackingMemberKeys(members: readonly ChartMember[], captures?: ReadonlyMap<'messenger' | 'instagram', string>,
  accounts?: ReadonlyMap<string, string | null>, rosterRefs?: ReadonlySet<string>,
  legacy?: ReadonlyMap<string, string>): string[] {
  return [...new Set(members.flatMap(member => {
    if ('reportedChatId' in member) {
      const ref = memberRef(member), account = accounts?.get(ref);
      if (account === null) return [];
      if (account) return [hashJSON(['account', account])];
      if (member.captureDigest) return [hashJSON([ref, member.participantName])];
      if (!member.reportedChatId || rosterRefs?.has(ref)) {
        // A roster position cannot identify the same person in another capture.
        const capture = captures?.get(member.source);
        const old = legacy?.get(ref);
        return [...(capture ? [hashJSON([capture, ref])] : []), ...(old ? [old] : [])];
      }
      return [hashJSON([ref, member.participantName?.trim().toLowerCase() ?? null])];
    }
    return [hashJSON(memberRef(member))];
  }))].sort();
}

export function trackingUpgrades(graph: Pick<ConnectionModel, 'linkEvidence' | 'linkRosterRefs'>): Record<string, string> {
  const accounts = new Map<string, string | null>();
  const slots = new Map<string, Set<string>>();
  const verifiedSlots = new Set<string>();
  for (const facts of graph.linkEvidence?.values() ?? []) {
    for (const [ref, account] of facts.trackingAccounts ?? []) {
      accounts.set(ref, !accounts.has(ref) || accounts.get(ref) === account ? account : null);
    }
    for (const member of facts.members) {
      if (!('reportedChatId' in member) || !member.reportedChatId || !member.participantName?.trim()) continue;
      const ref = memberRef(member);
      if (graph.linkRosterRefs?.has(ref)) continue;
      const keys = slots.get(ref) ?? new Set<string>();
      for (const key of trackingMemberKeys([member])) {
        keys.add(key);
        if (facts.trackingAccounts?.get(ref)) verifiedSlots.add(key);
      }
      slots.set(ref, keys);
    }
  }
  return Object.fromEntries([...slots].flatMap(([ref, keys]) => {
    const account = accounts.get(ref);
    const [key] = keys;
    return account && keys.size === 1 && verifiedSlots.has(key) ? [[key, hashJSON(['account', account])] as const] : [];
  }));
}

export function readTrackingChoices(scope?: string, upgrades: Readonly<Record<string, string>> = {},
  store?: Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'>): { key: string; label: string; members: string[] }[] {
  if (!scope) return [];
  const storage = store ?? localStorage;
  return Array.from({ length: storage.length }, (_, i) => storage.key(i)).flatMap(key => {
    if (!key?.startsWith(scope)) return [];
    const raw = storage.getItem(key);
    if (raw === null) return [];
    const choice: unknown = JSON.parse(raw);
    if (!choice || typeof choice !== 'object' || !('label' in choice) || typeof choice.label !== 'string' ||
      !('members' in choice) || !Array.isArray(choice.members) || !choice.members.length ||
      !choice.members.every((member: unknown): member is string => typeof member === 'string' && /^[a-f0-9]{64}$/.test(member)))
      throw new Error('Invalid tracking choice.');
    const prior: string[] = choice.members;
    const members = [...new Set(prior.map(member => upgrades[member] ?? member))];
    if (prior.length !== members.length || prior.some((member, index) => member !== members[index])) {
      const value = JSON.stringify({ label: choice.label, members });
      storage.setItem(key, value);
      if (storage.getItem(key) !== value) throw new Error('Tracking choice could not be updated.');
    }
    return [{ key, label: choice.label, members }];
  });
}
