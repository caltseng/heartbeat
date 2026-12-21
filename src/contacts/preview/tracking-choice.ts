import { hashJSON } from '../core/lib.ts';
import { memberGroupKey, memberRef } from '../model/connection-identity.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ChartMember } from '../model/connection-types.ts';

export function trackingScope(snapshot: ContactSnapshot): string {
  return 'heartbeat.notTracking.v1:' + hashJSON([snapshot.dataClass, snapshot.sheet?.spreadsheetId ?? snapshot.namespace,
    snapshot.sheet?.selectedTab ?? null]) + ':';
}

export function trackingPersonKey(members: readonly ChartMember[]): string | undefined {
  const refs = members.filter(member => member.source !== 'google-contacts').map(memberRef);
  return refs.length ? memberGroupKey(refs) : undefined;
}

export function notTracking(key: string): boolean {
  const value = localStorage.getItem(key);
  if (value !== null && value !== '1') throw new Error('Invalid tracking choice.');
  return value === '1';
}
