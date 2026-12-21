import { participantKey } from './connection-identity.ts';
import type { MuseSource, Platform } from './connection-types.ts';

type ApprovalKey = [Platform, string, 'id' | 'name', string, number?];
type Participants = MuseSource['records'][number]['participants'];

const reportedIdentity = (source: Platform, id: string) => participantKey(source, id) ?? `raw:${id}`;

export function participantApprovalKey(source: Platform, chat: string, name: string, position: number, id?: string): string {
  const key: ApprovalKey = id === undefined ? [source, chat, 'name', name, position] :
    [source, chat, 'id', reportedIdentity(source, id)];
  return JSON.stringify(key);
}

export function participantApprovals<T>(approvals: Map<string, T> | null, source: Platform) {
  const byChat = new Map<string, [string, ApprovalKey, T][]>();
  for (const [key, value] of approvals ?? []) {
    const identity: ApprovalKey = JSON.parse(key);
    if (identity[0] !== source) continue;
    const chat = identity[1];
    const matches = byChat.get(chat) ?? [];
    matches.push([key, identity, value]);
    byChat.set(chat, matches);
  }

  // Keep the signed-off originals untouched; refreshes can replay a derived copy with ID anchors.
  export function promoteParticipantApprovals(original: Buffer, field: 'links' | 'slots', promoted: ReadonlyMap<string, string | null>) {
    if (!promoted.size) return null;
    const saved = JSON.parse(original.toString('utf8').replace(/^\uFEFF/, ''));
    const rows: { source: Platform; reportedChatId: string; participantName: string; participantIndex: number; participantId?: string }[] = saved[field];
    if (!rows) return null;
    const keys = new Map<string, number>();
    const updated = rows.map(row => {
      const key = participantApprovalKey(row.source, row.reportedChatId, row.participantName, row.participantIndex, row.participantId);
      const id = row.participantId ?? promoted.get(key);
      if (!id) return { row, id, key };
      const stable = participantApprovalKey(row.source, row.reportedChatId, row.participantName, row.participantIndex, id);
      keys.set(stable, (keys.get(stable) ?? 0) + 1);
      return { row, id, key: stable };
    });
    let changed = false;
    const migrated = updated.map(({ row, id, key }) => {
      if (!id || row.participantId !== undefined || keys.get(key) !== 1) return row;
      changed = true;
      return { ...row, participantId: id };
    });
    return changed ? { ...saved, [field]: migrated } : null;
  }
  return (chat: string | null | undefined, participants: Participants) => {
    const result = new Map<number, { key: string; value: T; promotedId?: string }[]>();
    for (const [key, [, , kind, identity], value] of byChat.get(chat ?? '') ?? []) {
      const positions = participants.flatMap(({ id, name }, position) =>
        (kind === 'id' ? id !== null && reportedIdentity(source, id) === identity : name === identity) ? [position] : []);
      // An old position cannot distinguish namesakes after a refresh.
      if (positions.length !== 1) continue;
      const [position] = positions;
      const matches = result.get(position) ?? [];
      const promotedId = kind === 'name' ? participants[position].id ?? undefined : undefined;
      matches.push({ key, value, promotedId });
      result.set(position, matches);
    }
    return result;
  };
}
