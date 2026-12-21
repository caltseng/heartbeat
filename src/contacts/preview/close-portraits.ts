import fs from 'node:fs';
import path from 'node:path';
import { hash, readPrivateJSON, requireValue, runCLI } from '../core/lib.ts';
import { contactImportArgs, loadContactImport } from '../model/contact-import.ts';
import { contactSnapshotGraph, RINGS } from '../model/connection-graph.ts';
import { isGroupMeUserId } from '../model/connection-identity.ts';
import { projectGooglePeople } from '../model/preview-identities.ts';
import { googlePhotoAddressKey } from '../sources/google-photos.ts';
import { CLOSE_GOOGLE_PHOTOS, CLOSE_GROUPME_PHOTOS } from '../sources/close-portrait-assets.ts';
import { groupMePortraitUrl } from '../sources/groupme-export.ts';
import { nativePhotoCache, rasterExtension } from '../sources/native-photo-assets.ts';

type Candidate = { groupme: { id: string; url: string } } | { google: { id: string; addresses: Set<string> } };
const BATCH_SIZE = 20;
const MAX_IMAGE = 512 * 1024;
const CLOSE_RINGS = RINGS.filter(({ maxAge }) => maxAge <= 29).map(({ id }) => id);

export function planPortraitCalls(rings: readonly Candidate[][], cap: number) {
  let left = cap, apiCalls = 0, images = 0, exhausted = false;
  const plan = rings.map(ring => {
    const selected: Candidate[] = [];
    let google = 0;
    for (const candidate of ring) {
      const api = 'google' in candidate && google % BATCH_SIZE === 0 ? 1 : 0;
      if (exhausted || left < 1 + api) { exhausted = true; break; }
      left -= 1 + api;
      apiCalls += api;
      images++;
      if ('google' in candidate) google++;
      selected.push(candidate);
    }
    return selected;
  });
  return { plan, apiCalls, images, estimatedCalls: cap - left };
}

function googleCdnUrl(value: unknown) {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const url = new URL(value);
  const host = url.hostname.endsWith('.googleusercontent.com');
  return url.protocol === 'https:' && host && !url.username && !url.password && !url.port && !url.hash && !url.search
    ? url.href : null;
}

export function groupMeRoster(value: { response?: { image_url?: unknown; members?: unknown } },
  references: Iterable<readonly [string, Iterable<string>]> = []) {
  const members = value?.response?.members;
  requireValue(Array.isArray(members), 'Provide a saved GroupMe group response with response.members.');
  const groupImage = groupMePortraitUrl(value.response?.image_url);
  const roster = members.flatMap(row => {
    const url = groupMePortraitUrl(row?.image_url);
    return isGroupMeUserId(row?.user_id) && url && url !== groupImage ? [[row.user_id, [url]] as const] : [];
  });
  return groupMePortraits([...references, ...roster], groupImage);
}

export function groupMePortraits(references: Iterable<readonly [string, Iterable<string>]>, groupImage: string | null = null) {
  const result = new Map<string, Set<string>>();
  const owners = new Map<string, Set<string>>();
  for (const [id, urls] of references) {
    for (const url of urls) {
      if (url === groupImage) continue;
      const current = result.get(id) ?? new Set<string>();
      current.add(url);
      result.set(id, current);
      const accounts = owners.get(url) ?? new Set<string>();
      accounts.add(id);
      owners.set(url, accounts);
    }
  }
  for (const [id, urls] of result) if ([...urls].some(url => owners.get(url).size > 1)) result.delete(id);
  return result;
}

async function download(url: string, limit: number, headers?: Record<string, string>) {
  let response: Response;
  try { response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000), redirect: 'error' }); }
  catch { throw new Error('A portrait request failed or timed out.'); }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return { status: response.status, bytes: null };
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { status: response.status, bytes: Buffer.concat(chunks) };
      size += value.length;
      if (size > limit) return { status: 413, bytes: null };
      chunks.push(value);
    }
  } catch { throw new Error('A portrait response stopped before it finished.'); }
  finally { await reader.cancel(); }
}

type ApiField = { value: string; metadata?: { source?: { type?: string; id?: string } } };
type ApiPhoto = { url?: string; default?: boolean; metadata?: ApiField['metadata'] };
type ApiPerson = { resourceName?: string; photos?: ApiPhoto[]; emailAddresses?: ApiField[]; phoneNumbers?: ApiField[] };

async function googleRows(batch: { id: string; addresses: Set<string> }[], token: string) {
  const endpoint = new URL('https://people.googleapis.com/v1/people:batchGet');
  endpoint.searchParams.set('personFields', 'photos,emailAddresses,phoneNumbers');
  for (const { id } of batch) endpoint.searchParams.append('resourceNames', id);
  const { status, bytes } = await download(endpoint.href, 2 * 1024 * 1024, { Authorization: `Bearer ${token}` });
  requireValue(bytes, `People API photo lookup failed (HTTP ${status}).`);
  let value: { responses?: { requestedResourceName?: string; person?: ApiPerson; httpStatusCode?: number }[] };
  try { value = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error('People API returned invalid photo lookup JSON.'); }
  requireValue(Array.isArray(value?.responses), 'People API returned no batch result.');
  return batch.map(candidate => {
    const matches = value.responses.filter(row => row?.requestedResourceName === candidate.id);
    const row = matches.length === 1 ? matches[0] : null;
    const person = row?.person;
    if (!person || person.resourceName !== candidate.id) return null;
    const photos = person.photos?.filter(photo => photo && (photo.default === false || photo.default === undefined) &&
      photo.metadata?.source?.type === 'PROFILE') ?? [];
    if (photos.length !== 1) return null;
    const sourceId = photos[0].metadata?.source?.id, url = googleCdnUrl(photos[0].url);
    if (typeof sourceId !== 'string' || !sourceId || !url) return null;
    const project = (fields: ApiField[] = []) => fields.filter(field => typeof field?.value === 'string')
      .map(({ value, metadata }) => ({ value, ...(metadata?.source?.type === 'PROFILE' && metadata.source.id &&
        { sourceType: 'PROFILE', sourceId: metadata.source.id }) }));
    const emailAddresses = project(person.emailAddresses), phoneNumbers = project(person.phoneNumbers);
    if (emailAddresses.length > 100 || phoneNumbers.length > 100) return null;
    return ([['email', emailAddresses], ['phone', phoneNumbers]] as const).some(([type, addresses]) =>
      addresses.some(address => address.sourceId === sourceId &&
        candidate.addresses.has(googlePhotoAddressKey({ type, value: address.value }))))
      ? { resourceName: candidate.id, url, sourceId, emailAddresses, phoneNumbers } : null;
  });
}

async function main() {
  const { flags, options } = contactImportArgs(process.argv.slice(2),
    ['--people-index', '--groupme-list', '--call-cap', '--execute'],
    'Use contacts:portrait-fill with --sheet, --output and a GroupMe --native-meta input, --groupme-list or --people-index.');
  const limit = flags.get('--call-cap') ?? '24', execute = flags.get('--execute') ?? 'no';
  requireValue(/^[1-9]\d?$/.test(limit) && Number(limit) <= 60 && ['yes', 'no'].includes(execute),
    'Use a call cap from 1 to 60 and --execute yes or no.');
  requireValue(options.sheetFile && options.output, 'Provide a selected Sheet and a fresh output directory.');
  const imported = loadContactImport(options);
  const nativeGroupMe = imported.nativeMeta.find(source => source.source === 'groupme');
  const groupFile = flags.get('--groupme-list');
  requireValue(nativeGroupMe || groupFile || flags.has('--people-index'), 'Provide at least one saved portrait source.');
  const graph = contactSnapshotGraph({ ...imported, muse: imported.graphMuse, collectLinkEvidence: true });
  const contacts = new Map(imported.snapshot.contacts.map(contact => [contact.sourceKey, contact]));
  const knownPhotos = new Set(imported.googlePhotos?.connections.map(({ resourceName }) => resourceName));
  const knownGroups = new Set(imported.graphMuse.flatMap(source => [...source.avatarPhotos?.keys() ?? []]));
  const references = nativeGroupMe?.avatarUrls ?? [];
  const groupList = groupFile ? groupMeRoster(readPrivateJSON(groupFile, 'private', 'Saved GroupMe roster').value, references)
    : groupMePortraits(references);
  const google = new Map<string, Set<string>>();
  const index = flags.get('--people-index');
  if (index) {
    const { originalBytes } = readPrivateJSON(index, 'private', 'Saved Google People index');
    for (const person of projectGooglePeople(originalBytes, 'private').contacts) for (const address of person.addresses) {
      const key = googlePhotoAddressKey(address);
      const ids = google.get(key) ?? new Set<string>();
      ids.add(person.id);
      google.set(key, ids);
    }
  }
  const chosenGoogle = new Set<string>(), chosenGroupMe = new Set<string>();
  const rings = CLOSE_RINGS.map(ring => graph.nodes.filter(node => node.ring === ring &&
    !node.isOwner && !node.business && !node.photo && !node.legacyPhotoPairing)
    .sort((a, b) => (b.lastActivity ?? '').localeCompare(a.lastActivity ?? ''))
    .flatMap((node): Candidate[] => {
      const groupIds = new Set(graph.linkEvidence.get(node.id)?.members.flatMap(member =>
        member.source === 'groupme' ? [member.userId] : []));
      if (groupIds.size === 1) {
        const [id] = groupIds, urls = groupList.get(id);
        if (knownGroups.has(id)) return [];
        if (!chosenGroupMe.has(id) && urls?.size === 1) {
          chosenGroupMe.add(id);
          return [{ groupme: { id, url: [...urls][0] } }];
        }
      }
      const contact = contacts.get(node.sheetContactKey);
      if (!contact || node.inferredSheetLink || node.reviewableSheetLink === 'rule') return [];
      const addresses = new Set(contact.addresses.map(googlePhotoAddressKey).filter(Boolean));
      const ids = new Set([...addresses].flatMap(key => [...google.get(key) ?? []]));
      if (ids.size !== 1) return [];
      const [id] = ids;
      if (knownPhotos.has(id) || chosenGoogle.has(id)) return [];
      chosenGoogle.add(id);
      return [{ google: { id, addresses } }];
    }));
  const { plan, apiCalls, images, estimatedCalls } = planPortraitCalls(rings, Number(limit));
  console.log(JSON.stringify({ photoCoverageByRing: graph.photoCoverage.byRing, estimatedCalls, callCap: Number(limit),
    peopleApiCalls: apiCalls, imageCallsAtMost: images, eligibleByRing: rings.map(ring => ring.length),
    selectedByRing: plan.map(ring => ring.length) }));
  if (execute !== 'yes') return 0;
  const token = process.env.HEARTBEAT_PEOPLE_ACCESS_TOKEN;
  requireValue(apiCalls === 0 || !!token, 'Set HEARTBEAT_PEOPLE_ACCESS_TOKEN for the approved read-only account.');
  const cache = nativePhotoCache(imported.folder);
  const groupme: [string, string][] = [], connections: unknown[] = [];
  const saved = new Set<string>();
  let unavailable = 0, calls = 0;
  for (const ring of plan) {
    const groups = ring.flatMap(candidate => 'groupme' in candidate ? [candidate.groupme] : []);
    for (const { id, url } of groups) {
      calls++;
      const { bytes } = await download(url, MAX_IMAGE);
      const file = bytes && cache.save(bytes);
      if (file) groupme.push([id, file]); else unavailable++;
    }
    const people = ring.flatMap(candidate => 'google' in candidate ? [candidate.google] : []);
    for (let offset = 0; offset < people.length; offset += BATCH_SIZE) {
      calls++;
      for (const row of await googleRows(people.slice(offset, offset + BATCH_SIZE), token)) {
        if (!row) { unavailable++; continue; }
        calls++;
        const { bytes } = await download(row.url, MAX_IMAGE);
        const ext = bytes && rasterExtension(bytes);
        if (!ext) { unavailable++; continue; }
        const digest = hash(bytes), file = `google-photo-${digest}.${ext}`;
        if (!saved.has(file)) {
          fs.writeFileSync(path.join(imported.folder, file), bytes, { flag: 'wx', mode: 0o600 });
          saved.add(file);
        }
        const { url, sourceId, ...connection } = row;
        connections.push({ ...connection, photos: [{ url, default: false, sourceType: 'PROFILE', sourceId,
          redirectUrls: [], file, sha256: digest }] });
      }
    }
  }
  const write = (file: string, value: object) =>
    fs.writeFileSync(path.join(imported.folder, file), JSON.stringify({ schemaVersion: 1, dataClass: 'private', ...value }),
      { flag: 'wx', mode: 0o600 });
  const instant = new Date().toISOString();
  if (connections.length) write(CLOSE_GOOGLE_PHOTOS, { kind: 'google-connections-photo-assets', observedAt: instant,
    retrievedAt: instant, coverage: 'partial', connections });
  if (groupme.length) write(CLOSE_GROUPME_PHOTOS, { avatars: groupme });
  console.log(JSON.stringify({ calls, savedGoogle: connections.length, savedGroupMe: groupme.length, unavailable }));
  return unavailable ? 2 : 0;
}

if (require.main === module) void runCLI(main, error => { console.error(error.message); });
