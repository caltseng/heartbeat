import { isDigest, isText, requireValue } from '../core/lib.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { addScope, validateRetention, writeInteractionStore,
  type Retention, type StoreLocation, type StoreTransaction } from './interaction-store.ts';

type ImportStatus = 'complete' | 'partial' | 'failed' | 'unsupported';
interface ShardReceipt {
  key: string;
  outcome: 'accepted' | 'rejected';
  code?: string;
}

export interface ImportReceipt extends Retention {
  id: string;
  accountId: string;
  scopeId: string;
  adapter: string;
  profile: string;
  adapterVersion: string;
  archiveDigest: string;
  retrievedAt?: string;
  exportedAt?: string;
  observedAt?: string;
  status: ImportStatus;
  counts: Readonly<Record<string, number>>;
  errors: readonly string[];
  coverage: Readonly<{ status: string; start: string | null; end: string | null; limitations: readonly string[] }>;
  shards?: readonly ShardReceipt[];
}

interface ImportResult {
  id: string;
  status: ImportStatus;
  generation: number;
  replay: boolean;
}

export function publishInteractionImport(location: StoreLocation, receipt: ImportReceipt,
  stage: (tx: StoreTransaction) => void): ImportResult {
  requireSyntheticV2(location?.dataClass);
  validateRetention(receipt);
  requireValue(receipt.expiresAt > new Date().toISOString(), 'Import retention has expired.', 'store_expired_import');
  requireValue(isDigest(receipt.archiveDigest) && [receipt.id, receipt.accountId, receipt.scopeId, receipt.adapter,
    receipt.profile, receipt.adapterVersion].every(isText) &&
    Object.values(receipt.counts).every(count => Number.isSafeInteger(count) && count >= 0),
  'Invalid import receipt.', 'invalid_store_import');
  const shards = receipt.shards ?? [];
  requireValue(new Set(shards.map(shard => shard.key)).size === shards.length && shards.every(shard =>
    isText(shard.key) && (shard.outcome === 'accepted' || shard.outcome === 'rejected' && isText(shard.code))) &&
    (receipt.status !== 'partial' || shards.some(shard => shard.outcome === 'accepted') && shards.some(shard => shard.outcome === 'rejected')) &&
    (receipt.status !== 'complete' || shards.every(shard => shard.outcome === 'accepted')),
  'Partial imports must explicitly enumerate accepted and rejected shards.', 'invalid_store_import');

  return writeInteractionStore(location, tx => {
    const saved = tx.prepare<[string, string, string], Omit<ImportResult, 'replay'> & { expires_at: string }>(
      `SELECT id,status,imported_generation AS generation,expires_at FROM imports
       WHERE account_id=? AND profile=? AND archive_digest=?`).get(receipt.accountId, receipt.profile, receipt.archiveDigest);
    if (saved) {
      requireValue(saved.expires_at > new Date().toISOString(), 'Original import receipt expired.', 'store_expired_import');
      return { id: saved.id, status: saved.status, generation: saved.generation, replay: true };
    }
    const account = tx.prepare<[string], { scope_id: string }>('SELECT scope_id FROM source_accounts WHERE id=?').get(receipt.accountId);
    requireValue(account, 'An explicit source account binding is required.', 'store_account_missing');
    addScope(tx, receipt.scopeId, 'import', [account.scope_id]);
    const generation = tx.metadata.generation + 1;
    tx.prepare(`INSERT INTO imports(id,scope_id,account_id,adapter,profile,adapter_version,archive_digest,
      retrieved_at,exported_at,observed_at,status,counts_json,errors_json,coverage_json,retention_basis,expires_at,imported_generation)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(receipt.id, receipt.scopeId, receipt.accountId, receipt.adapter,
      receipt.profile, receipt.adapterVersion, receipt.archiveDigest, receipt.retrievedAt ?? null, receipt.exportedAt ?? null,
      receipt.observedAt ?? null, receipt.status, JSON.stringify(receipt.counts), JSON.stringify(receipt.errors),
      JSON.stringify({ ...receipt.coverage, shards }), receipt.retentionBasis, receipt.expiresAt, generation);
    if (receipt.status === 'complete' || receipt.status === 'partial') {
      const result: unknown = stage(tx);
      requireValue(result === undefined, 'Import staging must finish synchronously without a return value.', 'invalid_store_transaction');
    }
    return { id: receipt.id, status: receipt.status, generation, replay: false };
  });
}
