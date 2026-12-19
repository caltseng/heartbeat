import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NetworkBand, NetworkEdge, NetworkNode, NetworkObservation } from 'graphiti/network' with { 'resolution-mode': 'import' };
import type { mountNetwork, NetworkSnapshot } from 'graphiti/network-browser' with { 'resolution-mode': 'import' };
import type { ConnectionModel, GraphNode } from '../model/connection-types.ts';

type ChartNode = NetworkNode & { mapLabel?: string; badge?: string; avatar?: string };
type ChartEdge = NetworkEdge & { line: 'direct' | 'text' | 'group' };
type LineChoices = Record<ChartEdge['line'], boolean>;
type Snapshot = NetworkSnapshot<ChartNode, ChartEdge, NetworkObservation>;

export function connectionNetwork(records: readonly GraphNode[], bands: readonly NetworkBand[],
  lines: LineChoices, photos: ReadonlyMap<string, string>): Snapshot {
  const center: ChartNode = { id: 'you', kind: 'person', role: 'center', label: 'You' };
  const platformBadge = { messenger: 'M', instagram: 'IG', messages: 'Msg', gmail: 'G', whatsapp: 'WA' };
  const nodes: ChartNode[] = [center];
  const edges: ChartEdge[] = [];
  const usedBands = new Set<string>();
  for (const record of records) {
    const line = record.groupChat ? 'group' : record.kind === 'text' ? 'text' : record.kind === 'direct' ? 'direct' : null;
    const thread = line === 'group' || line === 'text';
    const short = Array.from(thread ? record.label : record.label.split(/\s+/)[0]);
    const limit = thread ? 28 : 12;
    const avatar = record.photo ? photos.get(record.photo) : undefined;
    nodes.push({
      id: record.id, kind: thread ? 'conversation' : 'person',
      ...(thread ? { role: 'thread' } : { role: 'peer', bandId: record.ring }),
      label: thread ? `${record.label || record.id} · ${record.ringLabel}` : record.label || record.id,
      mapLabel: records.length <= 40 ? short.length > limit ? short.slice(0, limit - 1).join('') + '…' : short.join('') : undefined,
      badge: [...(avatar ? [] : [record.initials]), ...record.platforms.map(p => platformBadge[p])]
        .filter(Boolean).join(' · '),
      avatar
    });
    if (!thread) usedBands.add(record.ring);
    if (line && lines[line]) edges.push({
      id: `spoke/${record.id}`, kind: line, source: center.id, target: record.id, line,
      role: line === 'direct' ? 'direct' : line === 'text' ? 'activity' : 'membership',
      label: line === 'direct' ? 'One-to-one' : line === 'text' ?
        record.platforms.includes('whatsapp') ? 'Unlinked WhatsApp conversation' : 'Unlinked text conversation' : 'Shared group chat'
    });
  }
  return { observation: { id: 'connections' }, bands: bands.filter(band => usedBands.has(band.id)), nodes, edges };
}

// Shorthand methods keep inferred function names without transform helpers in the serialized source.
export function mountConnections(api: { mountNetwork: typeof mountNetwork }, host: HTMLElement, snapshot: Snapshot,
  onSelection: (id: string | null, updated: boolean) => void) {
  const view = api.mountNetwork(host, snapshot, {
    name: 'Connections',
    layout: { nodeRadius: 28, gap: 40 },
    describeObservation() {
      return 'Person rings: most recent first. Shared chats and unlinked conversations: outer thread ring.';
    },
    showDetails: false,
    motion: { level: 'off' },
    presentNode(node) { return { label: node.mapLabel, avatar: node.avatar, badge: node.badge }; },
    presentRing() { return { stroke: '#cbbfb2', strokeWidth: 1.5 }; },
    presentEdge(edge) { return { stroke: edge.line === 'direct' ? '#b54f3e' : '#596f87', strokeWidth: 1.4 }; },
    onSelectionChange({ selection, reason }) {
      const id = selection?.kind === 'node' ? selection.record.id : selection?.record.target;
      onSelection(id && id !== 'you' ? id : null, reason === 'update');
    }
  });
  if (view.ok === false) throw new Error(`Connections graph could not mount: ${JSON.stringify(view.diagnostics)}`);
  return view.value;
}

export function connectionData(model: ConnectionModel, storeBacked = false) {
  const mime: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', webp: 'image/webp' };
  const photos = model.linkedPhotos.flatMap(({ file, bytes }) => {
    const type = mime[file.slice(-4)];
    return type ? [[file, `data:${type};base64,${bytes.toString('base64')}`]] : [];
  });
  return { nodes: model.nodes, groups: model.groups, chats: model.chats, timeZone: model.timeZone, photos, storeBacked };
}

let assets: { script: string; style: string; notice: string } | undefined;
export function connectionAssets() {
  if (assets) return assets;
  const bundle = require.resolve('graphiti/network-browser-classic.js');
  const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
  const script = read(bundle), style = read(require.resolve('graphiti/network-inline.css'));
  const license = read(path.resolve(path.dirname(bundle), '..', 'LICENSE'));
  if (/<\/script/i.test(script) || /<\/style|@import|url\(/i.test(style) || /--/.test(license)) {
    throw new Error('The vendored Graphiti assets cannot be embedded as standalone file HTML.');
  }
  return assets = { script, style, notice: `<!-- Graphiti network browser control\n${license.trimEnd()}\n-->` };
}
