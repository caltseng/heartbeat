import fs from 'node:fs';
import path from 'node:path';
import { manualOutputLocation, publish, requireValue } from '../core/lib.ts';
import { readMuseRecency } from '../links/messages-observations.ts';

const date = String.raw`\d{4}-\d{2}-\d{2}`;
const names = {
  'text-messages': new RegExp(`^(?:latest|chat-recency-${date})\\.json$`),
  messenger: new RegExp(`^messenger-(?:latest|${date})\\.json$`),
  instagram: new RegExp(`^instagram-[a-zA-Z0-9._]{1,30}-(?:latest|${date})\\.json$`),
  // Expected WhatsApp names; no daily WhatsApp export has been seen yet.
  whatsapp: new RegExp(`^whatsapp-(?:latest|${date})\\.json$`)
} as const;
const savedName = /^muse-(?:text-messages|messenger|instagram|whatsapp)-[a-f0-9]{64}\.private\.json$/;

export function captureMuseExports(sourceFolder: string, checkpoint: string): void {
  const folder = manualOutputLocation(sourceFolder, 'private');
  const manifest = [];
  const seen = new Set<string>();
  for (const name of fs.readdirSync(folder).sort()) {
    const expected = Object.entries(names).find(([, pattern]) => pattern.test(name))?.[0];
    if (!expected) continue;
    const { source, retrievedAt, retrievedDay, inputDigest, originalBytes, nativeEvidence } =
      readMuseRecency(path.join(folder, name), 'private');
    requireValue(source === expected && !nativeEvidence && retrievedDay !== undefined,
      'A daily Muse export does not match its saved source.', 'muse_export_source_mismatch');
    if (seen.has(inputDigest)) continue;
    seen.add(inputDigest);
    const file = `muse-${source}-${inputDigest}.private.json`;
    fs.writeFileSync(path.join(checkpoint, file), originalBytes, { flag: 'wx', mode: 0o600 });
    manifest.push({ source, file, retrievedAt, retrievedDay, inputDigest });
  }
  requireValue(manifest.length > 0, 'No daily Muse exports are available. Sync muse-exports/chat-recency from Drive before refreshing.',
    'muse_exports_missing');
  publish(path.join(checkpoint, 'muse-capture.private.json'), { schemaVersion: 1, dataClass: 'private', exports: manifest });
}

export function capturedMuseFiles(checkpoint: string): string[] {
  return fs.readdirSync(checkpoint).sort().filter(file => savedName.test(file)).map(file => path.join(checkpoint, file));
}
