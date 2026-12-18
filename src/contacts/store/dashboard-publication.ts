import fs from 'node:fs';
import path from 'node:path';
import { hash, publishText, requireValue } from '../core/lib.ts';
import type { PeriodRequest } from '../core/period.ts';
import { requireSyntheticV2 } from '../core/v2-policy.ts';
import { renderStoreDashboard } from '../preview/store-dashboard.ts';
import { materializeDashboard, readDashboardProjection } from './dashboard-summary.ts';
import { artifactPath, registerArtifact, validateRetention, writeInteractionStore,
  type Retention, type StoreLocation } from './interaction-store.ts';

const MAX_WORKSPACE_BYTES = 24 * 1024 * 1024;

export function publishStoreDashboard(location: StoreLocation, period: PeriodRequest, retention: Retention, historyPerson?: string) {
  requireSyntheticV2(location?.dataClass);
  validateRetention(retention);
  requireValue(retention.expiresAt > new Date().toISOString(), 'Dashboard retention has expired.', 'invalid_store_retention');
  const generation = materializeDashboard(location, period, historyPerson);
  const projection = readDashboardProjection(location, generation);
  const pages = Object.entries(renderStoreDashboard(location.dataClass, projection));
  requireValue(pages.reduce((total, [, html]) => total + Buffer.byteLength(html), 0) <= MAX_WORKSPACE_BYTES,
    'Static workspace exceeds its byte budget; no page was published.', 'dashboard_budget_exhausted');
  const directory = `heartbeat-${generation}`, entry = `${directory}/dashboard.html`;
  const folder = artifactPath(location, directory, true);
  const registeredAt = writeInteractionStore(location, tx => {
    const staged = tx.prepare(`SELECT 1 FROM summary_generations WHERE id=? AND publication_state='staged' AND input_generation=?`)
      .get(generation, tx.metadata.generation - 1);
    requireValue(staged, 'Store changed before dashboard publication. Regenerate from the current store.', 'store_dashboard_conflict');
    for (const [file, html] of pages) {
      const relativePath = `${directory}/${file}`;
      registerArtifact(tx, { ...retention, id: relativePath, relativePath, scopeId: generation, kind: 'dashboard',
        generation: tx.metadata.generation + 1, digest: hash(html), disposition: 'pending' });
    }
    return tx.metadata.generation + 1;
  });
  const written: string[] = [];
  let created = false;
  try {
    writeInteractionStore(location, tx => {
      requireValue(tx.metadata.generation === registeredAt, 'Store changed before dashboard publication.', 'store_dashboard_conflict');
      fs.mkdirSync(folder, { mode: 0o700 });
      created = true;
      const graphLast = [...pages.filter(([file]) => file !== 'dashboard.html'), pages.find(([file]) => file === 'dashboard.html')];
      for (const [file, html] of graphLast) {
        const target = artifactPath(location, `${directory}/${file}`, true);
        publishText(target, html);
        written.push(target);
      }
      tx.prepare(`UPDATE private_artifacts SET disposition='retained' WHERE scope_id=? AND kind='dashboard'
        AND disposition='pending'`).run(generation);
      tx.prepare(`UPDATE summary_generations SET publication_state='published' WHERE id=? AND publication_state='staged'`)
        .run(generation);
    });
  } catch (error) {
    // Only files created by this invocation are removed; the pending receipts remain inspectable.
    for (const file of written.reverse()) fs.unlinkSync(file);
    if (created) fs.rmdirSync(folder);
    throw error;
  }
  return { generation, decisionGeneration: projection.decisions.generation, entry: path.join(folder, 'dashboard.html'), relativeEntry: entry };
}
