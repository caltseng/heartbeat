import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NetworkBand, NetworkEdge, NetworkNode, NetworkObservation } from 'graphiti/network' with { 'resolution-mode': 'import' };
import type { mountNetwork, NetworkGroupPresentation, NetworkIconBadge, NetworkSnapshot } from 'graphiti/network-browser' with { 'resolution-mode': 'import' };
import { hash } from '../core/lib.ts';
import { verifyGraphiti } from '../core/renderer-pin.ts';
import type { ConnectionModel, GraphChat, GraphNode, Platform } from '../model/connection-types.ts';
import { PLATFORMS } from '../model/connection-graph.ts';

type ChartNode = NetworkNode & { mapLabel?: string; pickerLabel?: string; rosterLabel?: string; initials?: string; badges?: NetworkIconBadge[]; avatar?: string; group?: NetworkGroupPresentation };
type Snapshot = NetworkSnapshot<ChartNode, NetworkEdge, NetworkObservation>;
type GroupRoster = { chat: GraphChat; members: readonly GraphNode[]; named: boolean };
export const sourceIcons = (Object.keys(PLATFORMS) as Platform[]).map(platform => ({
  platform, label: PLATFORMS[platform],
  icon: `data:image/png;base64,${readFileSync(path.join(__dirname, 'source-icons', `${platform}.png`)).toString('base64')}`
}));

export function groupMemberCount(chat: GraphChat): { text: string; wording: string } {
  if (chat.memberDatesOnly) {
    const size = chat.groupActivity?.size;
    return size == null ? { text: '?', wording: 'Member count unknown' } :
      { text: String(size), wording: `${size} ${size === 1 ? 'member' : 'members'} in last Web capture` };
  }
  const unlinked = chat.unlinkedMembers;
  const total = chat.members.length + (unlinked ?? 0);
  if (!total && (unlinked === null || (unlinked === undefined && chat.membersKnown === false)))
    return { text: '?', wording: 'Member count unknown' };
  return {
    text: unlinked === null ? `${total}+` : String(total),
    wording: `${unlinked === null ? 'At least ' : ''}${total} ${total === 1 ? 'member' : 'members'}`
  };
}

export function connectionNetwork(records: readonly GraphNode[], bands: readonly NetworkBand[],
  showPersonLine: boolean, photos: ReadonlyMap<string, string>, { rosters, icons, memberCount = groupMemberCount }: {
    rosters: ReadonlyMap<string, GroupRoster>; icons: typeof sourceIcons; memberCount?: typeof groupMemberCount
  }): Snapshot {
  const center: ChartNode = { id: 'you', kind: 'person', role: 'center', label: 'You' };
  // Shorthand methods keep this serialized function independent of transform helpers.
  const { badgesFor, avatarFor, shortLabel } = {
    badgesFor(record: GraphNode) { return icons.filter(({ platform }) => record.platforms.includes(platform)); },
    shortLabel(label: string, thread = false) {
      const [surname, given] = label.split(',', 2);
      const afterComma = given?.trim();
      const suffix = /^(?:jr\.?|sr\.?|i{2,3}|iv|v)(?:\s|$)/i;
      const short = Array.from(thread ? label : (afterComma && !suffix.test(afterComma) ? afterComma : surname.trim()).split(/\s+/)[0]);
      const limit = thread ? 28 : 12;
      return short.length > limit ? short.slice(0, limit - 1).join('') + '…' : short.join('');
    },
    avatarFor(record: GraphNode) {
      const uri = photos.get(record.photo);
      return uri?.startsWith('data:') ? uri : undefined;
    }
  };
  const nodes: ChartNode[] = [center];
  const edges: NetworkEdge[] = [];
  const usedBands = new Set<string>();
  const dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  for (const record of records) {
    const line = record.groupChat ? 'group' : record.kind === 'text' ? 'text' : record.kind === 'direct' ? 'direct' : null;
    const thread = line === 'group' || line === 'text';
    const label = record.label || (thread ? 'Unnamed chat' : 'Unnamed person');
    const roster = record.groupChat ? rosters.get(record.groupChat) : undefined;
    let group: NetworkGroupPresentation | undefined;
    let rosterLabel: string | undefined;
    if (roster) {
      const { chat, members } = roster;
      const unlinked = chat.unlinkedMembers;
      const listed = chat.membersKnown === false ? 'Members not linked yet' :
        `${members.length} ${members.length === 1 ? 'member' : 'members'}`;
      const rosterDetail = chat.membersKnown === false ? listed : unlinked === undefined ? `${listed} listed` :
        `${listed} linked, ${unlinked === null ? 'number of unlinked members unknown' : `${unlinked} not linked`}`;
      const { text, wording } = memberCount(chat);
      const countPill = { text, accessibleLabel: `Group chat, ${wording.toLowerCase()}` };
      rosterLabel = listed === wording && unlinked === undefined ? rosterDetail : `${wording} · ${rosterDetail}`;
      group = {
        members: members.map(member => ({
          id: member.id, label: member.label, caption: shortLabel(member.label, !!member.nameMissing),
          accessibleLabel: [member.label, ...member.platformLabels].join(', '),
          avatar: avatarFor(member), badges: badgesFor(member)
        })),
        countText: listed === wording ? wording : rosterLabel,
        countPill, relatedNodeIds: members.map(member => member.id)
      };
    }
    nodes.push({
      id: record.id, kind: thread ? 'conversation' : 'person',
      // Chats keep their thread role but opt into the same recency band as people; omitting it would mean the outer ring.
      ...(thread ? { role: 'thread', bandId: record.ring } : { role: 'peer', bandId: record.ring }),
      label,
      pickerLabel: `${label}${record.nameMissing ? ' (No name yet)' : ''} — ${[
        line === 'group' ? 'group chat' : line === 'text' ? 'unlinked chat' : record.platformLabels.join(' / '),
        record.lastActivity ? `Contacted ${dateFormat.format(new Date(record.lastActivity))}` : 'Contact date unknown',
        rosterLabel
      ].filter(Boolean).join(', ')}`,
      // An address with no name anywhere shows whole, never cut to a local part that reads like a name.
      mapLabel: line === 'group' ? (roster?.named ? label : undefined) : shortLabel(label, thread || !!record.nameMissing),
      ...(thread ? { initials: record.initials } : {}),
      badges: badgesFor(record),
      avatar: thread ? undefined : avatarFor(record),
      group, rosterLabel
    });
    usedBands.add(record.ring);
    // Only one-to-one people get a center route; Graphiti draws it only while that person is focused.
    if (line === 'direct' && showPersonLine) edges.push({
      id: `spoke/${record.id}`, kind: 'direct', source: center.id, target: record.id, role: 'direct', label: 'One-to-one'
    });
  }
  return { observation: { id: 'connections' }, bands: bands.filter(band => usedBands.has(band.id)), nodes, edges };
}

// Shorthand methods keep inferred function names without transform helpers in the serialized source.
export function mountConnections(api: { mountNetwork: typeof mountNetwork }, host: HTMLElement, snapshot: Snapshot,
  handlers: {
    onSelection: (id: string | null, updated: boolean) => void;
    onMember: (groupId: string, memberId: string) => void;
    onViewChange: () => void;
  }) {
  // Keep the approved tints; darker tones of the same hues keep rims visible on every band.
  const recencyPaint = new Map([
    ['today', { tint: '#2f5b4c', rim: '#2f5b4c' }],
    ['week', { tint: '#4f8a73', rim: '#35634f' }],
    ['fortnight', { tint: '#86b39c', rim: '#48685a' }],
    ['month', { tint: '#c9a66b', rim: '#765724' }],
    ['older', { tint: '#cbbfb2', rim: '#6c5f51' }],
    ['unknown', { tint: '#e3ddd4', rim: '#66625b' }]
  ]);
  const view = api.mountNetwork(host, snapshot, {
    name: 'Connections',
    layout: { mode: 'packed-rings', nodeRadius: 28, gap: 40 },
    describeObservation() {
      return 'People and chats with the most recent contact dates are closest to the center.';
    },
    showDetails: false,
    showPicker: false,
    motion: { level: 'off' },
    bandLabels: 'on-ring',
    nodeLabels: 'anchored-priority-groups',
    memberFan: 'focus',
    focusPreview: 'stationary',
    stableCamera: true,
    centerEdges: 'focused',
    personFocusConnectors: 'straight',
    onViewChange: handlers.onViewChange,
    selectionLabel(selection) {
      return selection.kind === 'node' ? selection.record.pickerLabel ?? selection.record.label : undefined;
    },
    nodeShape: 'circle',
    presentNode(node) {
      const paint = node.bandId && recencyPaint.get(node.bandId);
      return { label: node.mapLabel, showLabel: node.group ? node.mapLabel !== undefined : undefined,
        initials: node.initials, avatar: node.avatar, avatarFit: 'cover', badges: node.badges,
        ...(paint && { stroke: paint.rim, strokeWidth: 2.5 }),
        group: node.group && { ...node.group, showCountCaption: false } };
    },
    presentRing(ring) {
      const band = ring.kind === 'band' ? ring.band : undefined;
      const paint = band && recencyPaint.get(band.id);
      return { stroke: '#cbbfb2', strokeWidth: 1.5, label: band?.label,
        ...(paint && { fill: { color: paint.tint, opacity: .35 } }) };
    },
    onSelectionChange({ selection, reason }) {
      const id = selection?.kind === 'node' ? selection.record.id : undefined;
      handlers.onSelection(id && id !== 'you' ? id : null, reason === 'update');
    },
    onMemberActivate({ group, member }) { handlers.onMember(group.id, member.id); }
  });
  if (view.ok === false) throw new Error(`Connections graph could not mount: ${JSON.stringify(view.diagnostics)}`);
  return view.value;
}

export function connectionPhotoURLs(model: ConnectionModel, local = false) {
  const mime: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', webp: 'image/webp' };
  // Pages show the 96 px thumbnail when the build made one; the original photo stays beside it.
  return new Map(model.linkedPhotos.flatMap(photo => {
    const { file, bytes } = model.photoThumbnails?.get(photo.file)?.small ?? photo;
    const type = mime[file.slice(-4)];
    return type ? [[photo.file, local ? `photos/${encodeURIComponent(file)}` : `data:${type};base64,${bytes.toString('base64')}`] as const] : [];
  }));
}

export function contactPhotoFor(model: ConnectionModel, local = false) {
  const urls = connectionPhotoURLs(model, local);
  return (sourceKey: string) => urls.get(model.contactPhotos?.get(sourceKey));
}

export function detachedGroupDates(model: ConnectionModel) {
  type GroupDate = [chatId: string, at: string, snapshot: string | null];
  const byContact = new Map<string, GroupDate[]>(), byNode = new Map<string, GroupDate[]>();
  const add = (index: Map<string, GroupDate[]>, key: string, date: GroupDate) => {
    const dates = index.get(key) ?? [];
    dates.push(date);
    index.set(key, dates);
  };
  for (const chat of model.chats) {
    if (chat.unresolved || (chat.kind !== 'group' && chat.kind !== 'shared-email')) continue;
    const evidence = model.exactGroupActivityByChat?.get(chat.id);
    const saved = evidence ?? (chat.memberDatesOnly ? chat.groupActivity : undefined);
    if (saved) for (const [key, at] of saved.members)
      add(evidence ? byContact : byNode, key, [chat.id, at, saved.snapshot]);
  }
  if (!byContact.size && !byNode.size) return [];
  return model.nodes.flatMap(node => {
    if (node.isOwner) return [];
    const key = node.sheetContactKey ?? model.groupContactKeys?.get(node.id);
    const dates = [...byNode.get(node.id) ?? [], ...(key ? byContact.get(key) ?? [] : [])];
    return dates.length ? [[node.id, dates] as const] : [];
  });
}

export function connectionData(model: ConnectionModel, storeBacked = false, localPhotos = false, buildAt = model.buildAt) {
  const photos = connectionPhotoURLs(model, localPhotos);
  const groupDates = detachedGroupDates(model);
  return { nodes: model.nodes, groups: model.groups, chats: model.chats, namedGroupChats: [...(model.namedGroupChats ?? [])],
    timeZone: model.timeZone, photos: [...photos], storeBacked,
    ...(model.creationMethods?.size ? { creationMethods: [...model.creationMethods] } : {}),
    ...(model.ringDay && { ringDay: model.ringDay }),
    ...(buildAt && { buildAt }),
    ...(model.contactFallbackDays?.size && { contactFallbackDays: [...model.contactFallbackDays] }),
    ...(groupDates.length ? { groupDates } : {}),
    ...(model.rejectedSheetLinks?.length ? { rejectedSheetLinks: model.rejectedSheetLinks } : {}) };
}

export function groupPortrait(members: readonly GraphNode[], photos: ReadonlyMap<string, string>, group: GraphNode, key: string) {
  // Method shorthand keeps the serialized function independent of tsx transform helpers.
  const { svg } = {
    svg(tag: string, attrs: Record<string, string | number>) {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      return node;
    }
  };
  const root = svg('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true', 'pointer-events': 'none', 'data-group-portrait': '' });
  const clip = svg('clipPath', { id: key });
  clip.append(svg('circle', { cx: 32, cy: 32, r: 31 }));
  const layer = svg('g', { 'clip-path': `url(#${key})` });
  root.append(clip, layer);
  const archived = group.photo && photos.get(group.photo);
  const fallback = svg('g', archived ? { display: 'none' } : {});
  layer.append(fallback);
  const tiles = members.filter(member => !member.isOwner).sort((a, b) => Number(!!a.ownerHousehold) - Number(!!b.ownerHousehold) ||
    Number(!!photos.get(b.photo ?? '')) - Number(!!photos.get(a.photo ?? '')) ||
    (b.lastActivity ?? '').localeCompare(a.lastActivity ?? '') || a.id.localeCompare(b.id, 'en')).slice(0, 4);
  if (tiles.length === 1) tiles.push(null);
  const initials = svg('text', { x: 32, y: 29, 'text-anchor': 'middle', 'dominant-baseline': 'central',
    'font-size': Math.min(32, 60 / Math.max(1, Array.from(group.initials).length)),
    'font-weight': 700, fill: '#fff', 'data-group-initials': '', ...(tiles.length ? { display: 'none' } : {}) });
  initials.textContent = group.initials;
  fallback.append(svg('rect', { width: 64, height: 64, fill: '#605477' }), initials);
  const mosaic = svg('g', { 'data-group-mosaic': '' });
  if (tiles.length) fallback.append(mosaic);
  const top = tiles.length > 2 ? 32 : 64;
  tiles.forEach((member, i) => {
    const wide = tiles.length === 3 && i === 2;
    const x = wide ? 0 : i % 2 * 32, y = i < 2 ? 0 : 32, width = wide ? 64 : 32, height = i < 2 ? top : 32;
    const tile = svg('svg', { x, y, width, height, 'data-portrait-tile': '' });
    tile.append(svg('rect', { width, height, fill: i % 2 ? '#46617b' : '#605477' }));
    const value = member?.initials ?? group.initials;
    // Keep the letters away from the circle's corners and the source badge at the upper right.
    const size = height === 64 ? 12 : wide ? 11 : 10;
    const text = svg('text', { x: wide ? 32 : i % 2 === 0 ? 18.5 : 13.5,
      y: height === 64 ? 32 : wide ? 11 : i < 2 ? 23 : 9, 'text-anchor': 'middle',
      'dominant-baseline': 'central', 'font-size': Math.min(size, 2 * size / Math.max(1, Array.from(value).length)), fill: '#fff' });
    text.textContent = value;
    tile.append(text);
    const uri = member?.photo && photos.get(member.photo);
    if (uri) {
      const image = svg('image', { width, height, href: uri, preserveAspectRatio: 'xMidYMid slice' });
      image.addEventListener('error', () => image.remove(), { once: true });
      tile.append(image);
    }
    mosaic.append(tile);
  });
  // Different groups can have identical visible tiles (including initials); keep a unique badge even then.
  const number = group.groupChat?.slice(1) ?? '';
  const badge = svg('text', { x: 32, y: 60, 'text-anchor': 'middle', 'font-size': 8,
    'paint-order': 'stroke', stroke: '#263332', 'stroke-width': 3, 'stroke-linejoin': 'round', fill: '#fff' });
  badge.textContent = number;
  fallback.append(badge);
  if (archived) {
    const frame = svg('g', {});
    frame.append(svg('rect', { width: 64, height: 64, fill: '#605477' }));
    const image = svg('image', { width: 64, height: 64, href: archived, preserveAspectRatio: 'xMidYMid slice',
      'data-archived-group-photo': '' });
    image.addEventListener('error', () => {
      frame.remove();
      fallback.removeAttribute('display');
    }, { once: true });
    frame.append(image);
    layer.append(frame);
  }
  return root;
}

export function connectionAssets() {
  const { read, expectedVersion } = verifyGraphiti(require, 'browser');
  const script = read('dist/network-browser.iife.js'), style = read('dist/network-inline.css'), license = read('LICENSE');
  if (/<\/script/i.test(script) || /<\/style|@import|url\(/i.test(style) || /--/.test(license)) {
    throw new Error('The vendored Graphiti assets cannot be embedded as standalone file HTML.');
  }
  return { script, style, digest: hash(script), expectedVersion,
    notice: `<!-- Graphiti network browser control\n${license.trimEnd()}\n-->` };
}
