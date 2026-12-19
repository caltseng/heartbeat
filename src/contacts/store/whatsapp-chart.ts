import { hashJSON, versions } from '../core/lib.ts';
import type { ResolvedPeriod } from '../core/period.ts';
import type { RecordEntry } from '../core/types.ts';
import type { StoreTransaction } from './interaction-store.ts';

interface SavedMessage {
  account: string;
  thread: string;
  digest: string;
  archiveRef: string;
  inputScope: string;
  record: string;
  recordKey: string;
  revision: string;
  at: string;
}

export interface WhatsAppChat {
  id: string;
  kind: 'text' | 'group';
  latest: string;
  retrievedAt: string | null;
}

export function whatsappChartChats(tx: StoreTransaction, window: ResolvedPeriod, builtAt: string) {
  // The migration deliberately does not make direct evidence from these records.
  // Read event-time thread context from the retained, archive-pinned provenance.
  const rows = tx.prepare<[string, string, string], SavedMessage>(`WITH pins AS (
    SELECT a.id AS account, t.native_key AS thread, t.id AS threadId, i.id AS importId,
      l.digest AS inputDigest, l.scope_id AS inputScope,
      json_extract(archive.value,'$.sha256') AS digest, json_extract(archive.value,'$.archiveRef') AS archiveRef
      FROM source_accounts a JOIN imports i ON i.account_id=a.id
      JOIN legacy_inputs l ON l.digest=i.archive_digest AND l.kind='collection'
      JOIN json_each(l.metadata_json,'$.whatsappArchives') archive ON json_extract(archive.key,'$[0]')=a.account_ref
      JOIN threads t ON t.scope_id=i.scope_id AND t.native_key=json_extract(archive.key,'$[1]')
      WHERE a.platform='whatsapp' AND i.profile='legacy-collection' AND i.expires_at>?
      AND i.status IN ('partial','complete') AND json_extract(archive.value,'$.profile')='whatsapp-ios-txt-metadata-v1'
      AND json_extract(archive.value,'$.threadId')=t.native_key
    ), unambiguous AS (
      SELECT account, thread FROM pins GROUP BY account, thread HAVING COUNT(DISTINCT digest)=1
    )
    SELECT p.account, p.thread, p.digest, p.archiveRef, p.inputScope,
      r.record_json AS record, o.record_key AS recordKey, o.revision_key AS revision, o.occurred_at AS at
    FROM pins p JOIN unambiguous u USING (account, thread)
    JOIN events e ON e.thread_id=p.threadId JOIN event_evidence ee ON ee.event_id=e.id
    JOIN observations o ON o.id=ee.observation_id AND o.import_id=p.importId
    JOIN legacy_records r ON r.input_digest=p.inputDigest AND r.record_key=o.record_key
    WHERE e.event_type='message'
    AND o.sender_id IS NOT NULL AND o.time_precision='instant' AND o.occurred_at>=? AND o.occurred_at<?
    ORDER BY o.occurred_at DESC, p.importId, o.id`).iterate(builtAt, window.start, window.end);
  const chats = new Map<string, WhatsAppChat>();
  const scopes = new Set<string>();
  for (const row of rows) {
    const id = `wa-${hashJSON([row.account, row.thread, row.digest])}`;
    if (chats.has(id)) continue;
    const entry: RecordEntry = JSON.parse(row.record);
    const revision = versions(entry).find(item => item.id === row.revision);
    const [, , , originalId] = JSON.parse(row.recordKey);
    const evidence = revision?.provenance;
    if (!evidence?.length || !evidence.every(p => p.connector === 'whatsapp-ios-txt-metadata-v1' &&
      p.originalId === originalId && p.originalId?.startsWith(`${row.archiveRef}:record:`) && !p.overlapReview)) continue;
    const kind = evidence[0].context?.threadKind;
    if ((kind !== 'group' && kind !== 'direct') || !evidence.every(p => p.context?.threadKind === kind)) continue;
    const dates = new Set(evidence.map(p => p.retrievedAt));
    const savedAt = dates.size === 1 ? evidence[0].retrievedAt : null;
    const retrievedAt = savedAt && Number.isFinite(Date.parse(savedAt)) && savedAt >= row.at ? savedAt : null;
    chats.set(id, { id, kind: kind === 'group' ? 'group' : 'text', latest: row.at, retrievedAt });
    scopes.add(row.inputScope);
  }
  return { chats: [...chats.values()], scopes };
}
