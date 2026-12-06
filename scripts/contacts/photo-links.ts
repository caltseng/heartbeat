import fs from 'node:fs';
import path from 'node:path';
import { manualOutputLocation } from './manual-retrieval.ts';
import { readMuseRecency } from './messages-observations.ts';
import { readProfilePhotos } from './link-files.ts';
import { profileKey } from './connection-identity.ts';
import { requireValue, publish, publishText, readJSONValue } from './lib.ts';
import { escape } from './preview.ts';
import { photoLinksCLI } from './links-cli.ts';
import { confirmPhotoLinks } from './link-confirmation.ts';

// Name equality only proposes a pairing for the owner to review; links take effect only after explicit approval.
const comparable = (name: string | null) =>
  name === null ? null : name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US') || null;

function photoLinkCandidates(museFile: string, photosFile: string, output: string, dataClass = 'private') {
  const folder = manualOutputLocation(path.resolve(output), dataClass);
  requireValue(fs.readdirSync(folder).length === 0, 'Choose a fresh empty review directory.', 'existing_output');
  const muse = readMuseRecency(path.resolve(museFile), dataClass), photos = readProfilePhotos(photosFile, dataClass);
  requireValue(muse.source === 'messenger', 'Photo links apply to Messenger participants only.');
  const manifest = readJSONValue(path.resolve(photosFile));
  const saved = new Map(photos.photos.map(photo => [photo.key, photo]));
  const friends = new Map<string, { key: string; profileReference: string; displayName: string }[]>();
  for (const row of manifest.profiles) {
    const key = profileKey(row.profileReference), name = comparable(typeof row.displayName === 'string' ? row.displayName : null);
    if (row.status !== 'saved' || !key || !saved.has(key) || name === null) continue;
    friends.set(name, [...friends.get(name) ?? [], { key, profileReference: row.profileReference, displayName: row.displayName }]);
  }
  const candidates = new Map<string, { profileReference: string; displayName: string; photoFile: string; slots: unknown[] }>();
  let ambiguous = 0;
  muse.records.forEach(record => record.participants.forEach((participant, participantIndex) => {
    const matches = participant.id === null ? friends.get(comparable(participant.name)) ?? [] : [];
    if (matches.length > 1) ambiguous++;
    if (matches.length !== 1 || record.reportedChatId === null) return;
    const [friend] = matches;
    const entry = candidates.get(friend.key) ?? { profileReference: friend.profileReference, displayName: friend.displayName,
      photoFile: saved.get(friend.key).file, slots: [] };
    entry.slots.push({ source: 'messenger', reportedChatId: record.reportedChatId, participantIndex, participantName: participant.name });
    candidates.set(friend.key, entry);
  }));
  const numbered = [...candidates.values()].map((candidate, index) => ({ number: index + 1, ...candidate }));
  publish(path.join(folder, 'photo-link-candidates.json'), { schemaVersion: 1, dataClass, kind: 'photo-link-candidates',
    photosInputDigest: photos.inputDigest, museInputDigest: muse.inputDigest, candidates: numbered, ambiguousParticipants: ambiguous });
  fs.mkdirSync(path.join(folder, 'photos'));
  for (const candidate of numbered) {
    fs.writeFileSync(path.join(folder, 'photos', candidate.photoFile), saved.get(profileKey(candidate.profileReference)).bytes, { flag: 'wx', mode: 0o600 });
  }
  publishText(path.join(folder, 'review.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'">
<title>Confirm photo matches</title><style>body{font:14px system-ui;margin:24px;background:#fffdf9}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:16px}
figure{margin:0;padding:12px;border:1px solid #ddd;border-radius:12px;background:#fff}img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:50%}b{font-size:20px}</style></head>
<body><h1>Confirm photo matches</h1><p>Each card pairs a saved friend photo with Messenger participants that have exactly the same name. Approve only the numbers that are really this person. ${ambiguous} participant(s) matched more than one friend and are not offered.</p>
<main>${numbered.map(c => `<figure><b>#${c.number}</b><img src="photos/${escape(c.photoFile)}" alt=""><figcaption>${escape(c.displayName)}<br>${c.slots.length} chat participant(s) with this name</figcaption></figure>`).join('')}</main></body></html>\n`);
  return { candidates: numbered.length, participants: numbered.reduce((sum, c) => sum + c.slots.length, 0), ambiguous };
}

export function main() {
  return photoLinksCLI({ photoLinkCandidates, confirmPhotoLinks });
}
if (require.main === module) main();

export { photoLinkCandidates, confirmPhotoLinks };
