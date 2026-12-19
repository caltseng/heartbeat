import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NetworkBand, NetworkEdge, NetworkNode, NetworkObservation } from 'graphiti/network' with { 'resolution-mode': 'import' };
import type { mountNetwork, NetworkGroupPresentation, NetworkIconBadge, NetworkSnapshot } from 'graphiti/network-browser' with { 'resolution-mode': 'import' };
import type { ConnectionModel, GraphChat, GraphNode, Platform } from '../model/connection-types.ts';
import { PLATFORMS } from '../model/connection-graph.ts';

type ChartNode = NetworkNode & { mapLabel?: string; pickerLabel?: string; initials?: string; badges?: NetworkIconBadge[]; avatar?: string; group?: NetworkGroupPresentation };
type ChartEdge = NetworkEdge & { line: 'direct' | 'text' | 'group'; targetLabel: string };
type LineChoices = Record<ChartEdge['line'], boolean>;
type Snapshot = NetworkSnapshot<ChartNode, ChartEdge, NetworkObservation>;
type GroupRoster = { chat: GraphChat; members: readonly GraphNode[] };
export const sourceIcons = (Object.keys(PLATFORMS) as Platform[]).map(platform => ({
  platform, label: PLATFORMS[platform],
  icon: `data:image/png;base64,${readFileSync(path.join(__dirname, 'source-icons', `${platform}.png`)).toString('base64')}`
}));

export function connectionNetwork(records: readonly GraphNode[], bands: readonly NetworkBand[],
  lines: LineChoices, photos: ReadonlyMap<string, string>, { rosters, icons }: {
    rosters: ReadonlyMap<string, GroupRoster>; icons: typeof sourceIcons
  }): Snapshot {
  const center: ChartNode = { id: 'you', kind: 'person', role: 'center', label: 'You' };
  // Shorthand methods keep this serialized function independent of transform helpers.
  const { badgesFor, avatarFor, shortLabel } = {
    badgesFor(record: GraphNode) { return icons.filter(({ platform }) => record.platforms.includes(platform)); },
    shortLabel(label: string, thread = false) {
      const short = Array.from(thread ? label : label.split(/\s+/)[0]);
      const limit = thread ? 28 : 12;
      return short.length > limit ? short.slice(0, limit - 1).join('') + '…' : short.join('');
    },
    avatarFor(record: GraphNode) { return record.photo ? photos.get(record.photo) : undefined; }
  };
  const nodes: ChartNode[] = [center];
  const edges: ChartEdge[] = [];
  const usedBands = new Set<string>();
  const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  for (const record of records) {
    const line = record.groupChat ? 'group' : record.kind === 'text' ? 'text' : record.kind === 'direct' ? 'direct' : null;
    const thread = line === 'group' || line === 'text';
    const label = record.label || (thread ? 'Unnamed chat' : 'Unnamed person');
    const roster = record.groupChat ? rosters.get(record.groupChat) : undefined;
    let group: NetworkGroupPresentation | undefined;
    if (roster) {
      const { chat, members } = roster;
      const unlinked = chat.unlinkedMembers;
      group = {
        members: members.map(member => ({
          id: member.id, label: member.label, caption: shortLabel(member.label),
          accessibleLabel: [member.label, ...member.platformLabels].join(', '),
          avatar: avatarFor(member), badges: badgesFor(member)
        })),
        countText: chat.membersKnown === false ? 'Members unlinked' : unlinked === undefined ? `${members.length} listed` :
          `${members.length} linked${unlinked === null ? ' · others unlinked' : unlinked ? ` · ${unlinked} unlinked` : ''}`,
        showCountCaption: true, relatedNodeIds: members.map(member => member.id)
      };
    }
    nodes.push({
      id: record.id, kind: thread ? 'conversation' : 'person',
      // Chats keep their thread role but opt into the same recency band as people; omitting it would mean the outer ring.
      ...(thread ? { role: 'thread', bandId: record.ring } : { role: 'peer', bandId: record.ring }),
      label,
      pickerLabel: `${label} — ${[
        line === 'group' ? 'group chat' : line === 'text' ? 'unlinked chat' : record.platformLabels.join(' / '),
        record.lastActivity ? `active ${dateFormat.format(new Date(record.lastActivity))}` : 'activity date unknown'
      ].filter(Boolean).join(', ')}`,
      mapLabel: shortLabel(label, thread),
      ...(thread ? { initials: record.initials } : {}),
      badges: badgesFor(record),
      avatar: thread ? undefined : avatarFor(record),
      group
    });
    usedBands.add(record.ring);
    if (line && lines[line]) edges.push({
      id: `spoke/${record.id}`, kind: line, source: center.id, target: record.id, line, targetLabel: label,
      role: line === 'direct' ? 'direct' : line === 'text' ? 'activity' : 'membership',
      label: line === 'direct' ? 'One-to-one' : line === 'text' ?
        record.platforms.includes('whatsapp') ? 'Unlinked WhatsApp conversation' : 'Unlinked text conversation' : 'Shared group chat'
    });
  }
  return { observation: { id: 'connections' }, bands: bands.filter(band => usedBands.has(band.id)), nodes, edges };
}

// Shorthand methods keep inferred function names without transform helpers in the serialized source.
export function mountConnections(api: { mountNetwork: typeof mountNetwork }, host: HTMLElement, snapshot: Snapshot,
  onSelection: (id: string | null, updated: boolean) => void, onMember: (groupId: string, memberId: string) => void) {
  const view = api.mountNetwork(host, snapshot, {
    name: 'Connections',
    layout: { nodeRadius: 28, gap: 40 },
    describeObservation() {
      return 'Recency rings, most recent first, for people and chats alike.';
    },
    showDetails: false,
    motion: { level: 'off' },
    readableLabels: true,
    memberFan: 'rings',
    selectionLabel(selection) {
      return selection.kind === 'node' ? selection.record.pickerLabel ?? selection.record.label :
        `${selection.record.label}: ${selection.record.targetLabel}`;
    },
    nodeShape: 'circle',
    presentNode(node) {
      return { label: node.mapLabel, initials: node.initials, avatar: node.avatar, avatarFit: 'cover', badges: node.badges, group: node.group };
    },
    presentRing(ring) { return { stroke: '#cbbfb2', strokeWidth: 1.5, label: ring.kind === 'band' ? ring.band.label : undefined }; },
    presentEdge(edge) { return { stroke: edge.line === 'direct' ? '#b54f3e' : '#596f87', strokeWidth: 1.4 }; },
    onSelectionChange({ selection, reason }) {
      const id = selection?.kind === 'node' ? selection.record.id : selection?.record.target;
      onSelection(id && id !== 'you' ? id : null, reason === 'update');
    },
    onMemberActivate({ group, member }) { onMember(group.id, member.id); }
  });
  if (view.ok === false) throw new Error(`Connections graph could not mount: ${JSON.stringify(view.diagnostics)}`);
  return view.value;
}

export function connectionData(model: ConnectionModel, storeBacked = false) {
  const mime: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', webp: 'image/webp' };
  const photos = new Map(model.linkedPhotos.flatMap(({ file, bytes }) => {
    const type = mime[file.slice(-4)];
    return type ? [[file, `data:${type};base64,${bytes.toString('base64')}`] as const] : [];
  }));
  const nodes = new Map(model.nodes.map(node => [node.id, node]));
  const chats = new Map(model.chats.map(chat => [chat.id, chat]));
  const portraits = new Map<string, { files: string[]; uri: string }>();
  const groups = model.groups.map(group => {
    const chat = group.groupChat ? chats.get(group.groupChat) : undefined;
    const members = chat?.membersKnown === false ? [] : (chat?.members ?? []).flatMap(id => {
      const node = nodes.get(id);
      return node?.photo && !node.hidden && photos.has(node.photo) ? [node] : [];
    });
    members.sort((a, b) => (b.lastActivity ?? '').localeCompare(a.lastActivity ?? '') || a.id.localeCompare(b.id, 'en'));
    const files = [...new Set(members.map(node => node.photo))].slice(0, 4);
    if (!files.length) return group;
    const key = files.join('|');
    if (!portraits.has(key)) portraits.set(key, { files, uri: groupPortrait(files.map(file => photos.get(file))) });
    return { ...group, photo: key };
  });
  return { nodes: model.nodes, groups, chats: model.chats, timeZone: model.timeZone, photos: [...photos],
    groupPortraits: [...portraits], storeBacked };
}

function groupPortrait(photos: string[]): string {
  const top = photos.length > 2 ? 32 : 64;
  const images = photos.map((uri, i) => {
    const single = photos.length === 1 || (photos.length === 3 && i === 2);
    return `<image href="${uri}" x="${single ? 0 : i % 2 * 32}" y="${i < 2 ? 0 : 32}" width="${single ? 64 : 32}" height="${i < 2 ? top : 32}" preserveAspectRatio="xMidYMid slice"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="disc"><circle cx="32" cy="32" r="32"/></clipPath></defs><g clip-path="url(#disc)">${images.join('')}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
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
