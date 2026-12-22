import path from 'node:path';
import { array, object, text, instant, requireValue, hash, readPrivateFile, readPrivateJSON, isDigest, PNG_SIGNATURE } from '../core/lib.ts';
import { isGroupMeUserId, memberGroupKey, memberRef, profileKey } from '../model/connection-identity.ts';
import type { Photo, PhotoSet, PhotoLinks, SelfLinks, PersonMember, PeopleLinks, LinkRejection, SavedLinkRejection } from '../model/connection-types.ts';
import { comparableName, emailKey } from '../core/identity.ts';
import { participantApprovalKey } from '../model/participant-approvals.ts';

const MAX_LEGACY_PEOPLE_LINK_BYTES = 1024 * 1024;
const MAX_STABLE_PEOPLE_LINK_BYTES = 16 * 1024 * 1024;

// Readers for the saved owner-confirmed link files and profile photo manifests that feed the connection graph.
function readProfilePhotos(file: string, dataClass: string): PhotoSet & { retrievedAt: string; observedAt: string | null } {
  const manifest = path.resolve(file), folder = path.dirname(manifest);
  const { value, inputDigest } = readPrivateJSON(manifest, dataClass, 'Photo manifest', 1024 * 1024,
    'Choose a bounded, non-redirected profile photo manifest.');
  object(value, ['schemaVersion', 'dataClass', 'kind', 'inputDigest', 'observedAt', 'retrievedAt', 'coverage',
    'attempts', 'profiles', 'gaps', 'limitations'], 'profile photo manifest');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass && value.kind === 'facebook-profile-photo-assets' &&
    value.coverage === 'partial', 'Invalid saved profile photo manifest.');
  const rows = array(value.profiles, 'saved profile photos');
  requireValue(rows.length <= 100, 'Profile photo manifest exceeds its bounded round.');
  const photos: Photo[] = [], keys = new Set<string>();
  for (const row of rows) {
    object(row, ['profileReference', 'displayName', 'friendshipEvidence', 'pictureReference', 'status', 'file', 'digest',
      'httpStatus', 'gap'], 'saved profile photo');
    if (row.status !== 'saved') continue;
    requireValue(['friends-list', 'profile-friends-control'].includes(row.friendshipEvidence as string),
      'Only natively confirmed Facebook friends may have photos shown.', 'photo_friendship_unverified');
    const key = profileKey(text(row.profileReference, 'profile reference'));
    requireValue(key !== null && !keys.has(key), 'Each saved photo needs one distinct observed profile reference.');
    keys.add(key);
    requireValue(typeof row.file === 'string' && /^profile-photo-[0-9a-f]{64}\.(jpg|png|webp)$/.test(row.file) &&
      isDigest(row.digest), 'Invalid saved photo reference.');
    const target = path.join(folder, row.file);
    const image = readPrivateFile(target, 5 * 1024 * 1024, 'Choose bounded, non-redirected saved photos.', dataClass);
    requireValue(hash(image) === row.digest, 'Saved photo does not match its digest.', 'photo_digest_mismatch');
    const extension = row.file.slice(-4);
    requireValue(extension === '.png' ? image.subarray(0, 8).equals(PNG_SIGNATURE) :
      extension === '.jpg' ? image[0] === 255 && image[1] === 216 && image[2] === 255 :
        image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP',
    'Saved photo signature does not match its type.', 'photo_image_invalid');
    photos.push({ key, file: row.file, bytes: image, digest: row.digest });
  }
  return { inputDigest, photos, retrievedAt: instant(value.retrievedAt, 'photo retrieval time'),
    observedAt: value.observedAt == null ? null : instant(value.observedAt, 'photo observation time') };
}

// The owner's explicit per-participant decision is the identity evidence; nothing here matches names automatically.
function readPhotoLinks(file: string, dataClass: string, photos: PhotoSet): PhotoLinks {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, dataClass, 'Photo links', 1024 * 1024,
    'Choose a bounded, non-redirected photo links file.');
  object(value, ['schemaVersion', 'dataClass', 'kind', 'photosInputDigest', 'confirmedAt', 'links'], 'photo links');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass && value.kind === 'owner-confirmed-photo-links' &&
    !Number.isNaN(Date.parse(text(value.confirmedAt, 'confirmation time'))), 'Invalid owner-confirmed photo links.');
  requireValue(value.photosInputDigest === photos.inputDigest, 'Photo links were confirmed against a different photo manifest.');
  const rows = array(value.links, 'photo links'), keys = new Set(photos.photos.map(photo => photo.key)), links: PhotoLinks = new Map();
  requireValue(rows.length <= 200, 'Photo links exceed their bounded review.');
  for (const row of rows) {
    object(row, ['source', 'reportedChatId', 'participantIndex', 'participantName', 'profileReference', 'participantId'], 'photo link');
    const name = text(row.participantName, 'participant name');
    const key = profileKey(text(row.profileReference, 'profile reference'));
    requireValue(row.source === 'messenger' && Number.isInteger(row.participantIndex) && row.participantIndex >= 0 &&
      key !== null && keys.has(key), 'Each photo link needs one distinct participant and a saved photo.');
    const at = participantApprovalKey(row.source, text(row.reportedChatId, 'reported chat ID'), name, row.participantIndex,
      row.participantId === undefined ? undefined : text(row.participantId, 'reported participant ID'));
    requireValue(!links.has(at), 'Each photo link needs one distinct participant and a saved photo.');
    links.set(at, { name, key });
  }
  return Object.assign(links, { originalBytes, inputDigest, confirmedAt: value.confirmedAt as string });
}

// The owner's explicit "this name is that person" decisions. A name may be a chat display name or an email address you wrote to.
// Aliases never chain, never name the owner and never override a name the owner listed as separate people.
function nameEdits(value: Record<string, unknown>, ownerName: string, separateNames: string[]) {
  if (value.sameAs === undefined) return [];
  const rows = array(value.sameAs, 'same-as names').map(row => {
    object(row, ['name', 'as'], 'same-as name');
    return { name: comparableName(text(row.name, 'alias name')), as: comparableName(text(row.as, 'person name')),
      label: (row.as as string).normalize('NFKC').trim().replace(/\s+/g, ' ') };
  });
  const names = rows.map(row => row.name), targets = new Set(rows.map(row => row.as));
  requireValue(rows.length <= 500 && rows.every(row => row.name !== null && row.as !== null && row.name !== row.as) &&
    new Set(names).size === names.length && names.every(name => !targets.has(name)) &&
    rows.every(row => ![row.name, row.as].some(name => name === ownerName || separateNames.includes(name))),
    'Each same-as name joins one distinct name to a different person, without chains, your own name or names kept separate.');
  return rows;
}

function readSelfLinks(file: string, dataClass: string): SelfLinks {
  const { value, originalBytes, inputDigest } = readPrivateJSON(file, dataClass, 'Self links', 1024 * 1024,
    'Choose a bounded, non-redirected self links file.');
  if (value?.kind === 'owner-name-rule') {
    // The owner's standing rule: every participant with exactly the owner's normalized name is the owner, in any snapshot.
    object(value, ['schemaVersion', 'dataClass', 'kind', 'ownerName', 'confirmedAt', 'ownerAddresses', 'sameNamePeople', 'separateNames',
      'sameAs', 'hiddenNames', 'businessNames', 'personNames'], 'owner name rule');
    const ownerName = comparableName(text(value.ownerName, 'owner name'));
    const ownerAddresses = value.ownerAddresses === undefined ? [] :
      array(value.ownerAddresses, 'owner addresses').map(address => emailKey(text(address, 'owner address')));
    const separateNames = value.separateNames === undefined ? [] :
      array(value.separateNames, 'separate names').map(name => comparableName(text(name, 'separate name')));
    requireValue(value.schemaVersion === 1 && value.dataClass === dataClass && ownerName !== null &&
      ownerAddresses.every(address => address !== null) && (value.ownerAddresses === undefined || ownerAddresses.length > 0) &&
      (value.sameNamePeople === undefined || value.sameNamePeople === true && value.separateNames !== undefined) &&
      separateNames.every(name => name !== null) && new Set(separateNames).size === separateNames.length &&
      !Number.isNaN(Date.parse(text(value.confirmedAt, 'confirmation time'))), 'Invalid owner name rule.');
    const sameAs = nameEdits(value, ownerName, separateNames);
    const hiddenNames = value.hiddenNames === undefined ? [] :
      array(value.hiddenNames, 'hidden names').map(name => comparableName(text(name, 'hidden name')));
    requireValue(hiddenNames.every(name => name !== null) && new Set(hiddenNames).size === hiddenNames.length,
      'Hidden names must be distinct names.');
    const category = (key: 'businessNames' | 'personNames', what: string) => value[key] === undefined ? [] :
      array(value[key], `${what} names`).map(name => comparableName(text(name, `${what} name`)));
    const businessNames = category('businessNames', 'business'), personNames = category('personNames', 'person');
    requireValue([businessNames, personNames].every(list => list.every(name => name !== null) && new Set(list).size === list.length) &&
      businessNames.every(name => !personNames.includes(name)), 'Business and person names must be distinct, and no name can be both.');
    return Object.assign(new Map<string, string>(), { originalBytes, inputDigest,
      confirmedAt: value.confirmedAt as string, ownerName, ownerAddresses, sameNamePeople: value.sameNamePeople === true, separateNames,
      sameAs, hiddenNames, businessNames, personNames });
  }
  object(value, ['schemaVersion', 'dataClass', 'kind', 'museInputDigest', 'confirmedAt', 'slots'], 'self links');
  requireValue(value.schemaVersion === 1 && value.dataClass === dataClass && value.kind === 'owner-confirmed-self-slots' &&
    isDigest(value.museInputDigest) &&
    !Number.isNaN(Date.parse(text(value.confirmedAt, 'confirmation time'))), 'Invalid owner-confirmed self links.');
  const rows = array(value.slots, 'self slots'), links: SelfLinks = new Map();
  requireValue(rows.length <= 500, 'Self links exceed their bounded review.');
  for (const row of rows) {
    object(row, ['source', 'reportedChatId', 'participantIndex', 'participantName', 'participantId'], 'self slot');
    requireValue((row.source === 'messenger' || row.source === 'instagram') &&
      Number.isInteger(row.participantIndex) && row.participantIndex >= 0, 'Each self link needs one distinct chat participant.');
    const name = text(row.participantName, 'participant name');
    const at = participantApprovalKey(row.source, text(row.reportedChatId, 'reported chat ID'), name, row.participantIndex,
      row.participantId === undefined ? undefined : text(row.participantId, 'reported participant ID'));
    requireValue(!links.has(at), 'Each self link needs one distinct chat participant.');
    links.set(at, name);
  }
  return Object.assign(links, { originalBytes, inputDigest, confirmedAt: value.confirmedAt as string,
    museInputDigest: value.museInputDigest as string });
}

// Each person is one explicit owner decision; nothing here joins entries by name, address or contact match.
function readPeopleLinks(file: string, dataClass: string): PeopleLinks {
  const message = 'Choose a bounded, non-redirected people links file.';
  const { value, ...input } = readPrivateJSON(file, dataClass, 'People links', MAX_STABLE_PEOPLE_LINK_BYTES, message);
  requireValue(value?.schemaVersion === 4 || input.originalBytes.length <= MAX_LEGACY_PEOPLE_LINK_BYTES, message);
  return { ...validatePeopleLinks(value, dataClass), ...input };
}

function reviewAccounts(value: unknown): string[] {
  const accounts = array(value, 'reviewed source accounts');
  requireValue(accounts.length > 0 && accounts.length <= 10000 && accounts.every(isDigest) &&
    new Set(accounts).size === accounts.length, 'A reviewed person needs distinct source account keys.');
  return accounts;
}

function reviewAccountGroups(value: unknown, accounts: string[]) {
  if (value === undefined) return undefined;
  requireValue(accounts, 'Reviewed account groups need source accounts.');
  const groups = array(value, 'reviewed account groups').map(reviewAccounts);
  const grouped = new Set(groups.flat());
  requireValue(groups.reduce((total, group) => total + group.length, 0) === accounts.length &&
    grouped.size === accounts.length && accounts.every(account => grouped.has(account)),
  'Reviewed account groups must partition the source accounts.');
  return groups;
}

function packReviewRejections(rows: SavedLinkRejection[]): (SavedLinkRejection | (LinkRejection & { identityFrom: number }))[] {
  const first = new Map<string, number>();
  return rows.map((row, index) => {
    if (!row.accounts) return row;
    const key = JSON.stringify([row.person, row.accounts, row.together, row.label]);
    const identityFrom = first.get(key);
    if (identityFrom !== undefined) return { person: row.person, contact: row.contact, identityFrom };
    first.set(key, index);
    return row;
  });
}

function validatePeopleLinks(value: Record<string, unknown>, dataClass: string): PeopleLinks {
  const stable = value?.schemaVersion === 4;
  const workspace = stable || value?.schemaVersion === 3;
  object(value, ['schemaVersion', 'dataClass', 'kind', 'confirmedAt', 'inputs', 'people',
    ...(workspace ? ['rejections', 'mailboxReviewRefs'] : [])], 'people links');
  requireValue([1, 2, 3, 4].includes(value.schemaVersion as number) && value.dataClass === dataClass && value.kind === 'owner-confirmed-people-links' &&
    !Number.isNaN(Date.parse(text(value.confirmedAt, 'confirmation time'))), 'Invalid owner-confirmed people links.');
  const rows = array(value.people, 'confirmed people'), seen = new Set<string>();
  requireValue(rows.length <= 500, 'People links exceed their bounded review.');
  const people = rows.map(row => {
    object(row, ['displayName', 'members', ...(workspace ? ['carriedLegacy'] : []),
      ...(stable ? ['identity', 'together'] : [])], 'confirmed person');
    requireValue(row.carriedLegacy === undefined || row.carriedLegacy === true, 'Invalid legacy approval marker.');
    const carriedLegacy = !workspace || row.carriedLegacy === true;
    const members = array(row.members, 'person members').map(member => {
      object(member, ['source', 'reportedChatId', 'participantIndex', 'participantName', 'address', 'sourceKey', 'userId',
        ...(carriedLegacy ? [] : ['snapshotChatIndex', 'participantKey', 'phone']),
        ...(workspace && !carriedLegacy ? ['captureDigest'] : [])], 'person member');
      let parsed: PersonMember;
      if (member.source === 'gmail') {
        requireValue(Object.keys(member).length === 2, 'Gmail members hold only an address.');
        const address = emailKey(text(member.address, 'member address'));
        requireValue(address !== null, 'Gmail members need an email address.');
        parsed = { source: 'gmail', address };
      } else if (member.source === 'google-contacts') {
        requireValue(Object.keys(member).length === 2, 'Contact members hold only a source key.');
        parsed = { source: 'google-contacts', sourceKey: text(member.sourceKey, 'contact source key') };
      } else if (member.source === 'groupme') {
        // The exact native user_id the owner reviewed; display names never identify a GroupMe member.
        requireValue(Object.keys(member).length === 2 && isGroupMeUserId(member.userId),
          'GroupMe members hold only an exact user ID.');
        parsed = { source: 'groupme', userId: member.userId };
      } else if (member.source === 'whatsapp') {
        requireValue(stable && Object.keys(member).length === 3 && typeof member.participantKey === 'string' &&
          /^[a-f0-9]{64}$/.test(member.participantKey) &&
          (member.phone === null || typeof member.phone === 'string' && /^\+[1-9]\d{6,14}$/.test(member.phone)),
        'Invalid WhatsApp review participant.');
        parsed = { source: 'whatsapp', participantKey: member.participantKey, phone: member.phone };
      } else {
        requireValue(['messenger', 'instagram'].includes(member.source as string) && member.address === undefined &&
          !Object.hasOwn(member, 'userId') && !Object.hasOwn(member, 'participantKey') && !Object.hasOwn(member, 'phone') &&
          Number.isInteger(member.participantIndex) && (member.participantIndex as number) >= 0,
        'Invalid chat participant member.');
        const scoped = member.captureDigest !== undefined;
        requireValue(!scoped || workspace && isDigest(member.captureDigest), 'Invalid chat capture digest.');
        const indexed = scoped || !carriedLegacy && member.reportedChatId === null;
        requireValue(indexed ? typeof member.snapshotChatIndex === 'number' && Number.isSafeInteger(member.snapshotChatIndex) &&
          member.snapshotChatIndex >= 0 : member.snapshotChatIndex === undefined, 'Invalid snapshot-scoped chat slot.');
        parsed = { source: member.source as 'messenger' | 'instagram',
          reportedChatId: indexed && member.reportedChatId === null ? null : text(member.reportedChatId, 'reported chat ID'),
          ...(scoped ? { captureDigest: member.captureDigest as string } : {}),
          ...(indexed ? { snapshotChatIndex: member.snapshotChatIndex as number } : {}),
          participantIndex: member.participantIndex as number,
          participantName: !carriedLegacy && member.participantName === null ? null : text(member.participantName, 'participant name') };
      }
      return parsed;
    });
    const refs = members.map(memberRef);
    requireValue(new Set(refs).size === refs.length && (stable || refs.every(ref => !seen.has(ref))),
      'Each entry belongs to at most one confirmed person.');
    refs.forEach(ref => seen.add(ref));
    requireValue(members.length >= 2, 'A confirmed person joins at least two entries.');
    const anchors = members.filter(member => member.source === 'google-contacts').length;
    requireValue((carriedLegacy || anchors === 1) && (!stable || anchors <= 1),
      'A dashboard link needs one Sheet contact anchor.');
    const chats = members.filter(m => 'reportedChatId' in m).map(m => m.reportedChatId && !m.reportedChatId.startsWith('local-') ?
      JSON.stringify([m.source, m.reportedChatId]) : JSON.stringify([m.source, m.reportedChatId, m.captureDigest, m.snapshotChatIndex]));
    requireValue(new Set(chats).size === chats.length, 'Two entries in one chat are different people and never join.');
    const legacy = row.carriedLegacy === true;
    let identity: PeopleLinks['people'][number]['identity'], together: string[][] | undefined;
    if (stable && (row.identity !== undefined || !legacy)) {
      object(row.identity, ['accounts'], 'confirmed chart person');
      const accounts = reviewAccounts(row.identity.accounts);
      identity = { accounts };
      together = reviewAccountGroups(row.together, accounts);
    } else requireValue(row.together === undefined, 'Reviewed account groups need source accounts.');
    return { displayName: text(row.displayName, 'person display name'), members,
      ...(legacy ? { carriedLegacy: true as const } : {}), ...(identity ? { identity } : {}), ...(together ? { together } : {}) };
  });
  if (workspace) {
    const rows = array(value.rejections, 'rejected people links');
    requireValue(rows.length <= 10000, 'Rejected links exceed their bounded review.');
    const rejections: SavedLinkRejection[] = [];
    for (const row of rows) {
      object(row, ['person', 'contact', ...(stable ? ['accounts', 'together', 'label', 'identityFrom'] : [])], 'rejected people link');
      requireValue(isDigest(row.person), 'Rejected links need a reviewed chart-person key.');
      const contact = text(row.contact, 'contact source key');
      if (row.identityFrom !== undefined) {
        requireValue(typeof row.identityFrom === 'number' && Number.isSafeInteger(row.identityFrom) && row.identityFrom >= 0 &&
          row.identityFrom < rejections.length && Object.keys(row).length === 3,
        'A shared rejection identity must reference an earlier rejection.');
        const earlier = rejections[row.identityFrom];
        requireValue(earlier.person === row.person && earlier.accounts,
          'The shared rejection identity does not match its source accounts.');
        rejections.push({ ...earlier, contact });
        continue;
      }
      const accounts = row.accounts === undefined ? undefined : reviewAccounts(row.accounts);
      requireValue(!accounts || row.person === memberGroupKey(accounts), 'The rejected person key does not match its source accounts.');
      const together = reviewAccountGroups(row.together, accounts);
      rejections.push({ person: row.person, contact,
        ...(accounts ? { accounts } : {}), ...(together ? { together } : {}),
        ...(row.label === undefined ? {} : { label: text(row.label, 'reviewed person name') }) });
    }
    requireValue(new Set(rejections.map(row => JSON.stringify([row.person, row.contact]))).size === rejections.length,
      'Rejected links must be distinct.');
    const mailboxReviewRefs = value.mailboxReviewRefs === undefined ? [] :
      array(value.mailboxReviewRefs, 'members awaiting Gmail mailbox review').map(ref => text(ref, 'review member key'));
    requireValue(mailboxReviewRefs.length <= 10000 && new Set(mailboxReviewRefs).size === mailboxReviewRefs.length &&
      (stable || mailboxReviewRefs.every(ref => !seen.has(ref))), 'Mailbox review members must be distinct and not already confirmed.');
    const common = { people, confirmedAt: value.confirmedAt as string,
      rejections, ...(mailboxReviewRefs.length ? { mailboxReviewRefs } : {}) };
    if (stable) {
      requireValue(value.inputs === undefined, 'Stable dashboard links do not pin input files.');
      const keys = people.filter(row => row.identity).map(row => JSON.stringify([memberGroupKey(row.identity.accounts),
        row.members.filter(member => member.source === 'google-contacts').map(member => member.sourceKey)]));
      requireValue(new Set(keys).size === keys.length, 'Confirmed links must be distinct.');
      return { ...common, stableReview: true };
    }
    object(value.inputs, ['contactsInputDigest', 'gmailInputDigest', 'sheetIdentityFingerprint', 'reviewEvidenceDigest'], 'identity review inputs');
    const { contactsInputDigest, gmailInputDigest, sheetIdentityFingerprint, reviewEvidenceDigest } = value.inputs;
    requireValue(isDigest(contactsInputDigest) && (gmailInputDigest === null || isDigest(gmailInputDigest)) &&
      isDigest(sheetIdentityFingerprint) && isDigest(reviewEvidenceDigest), 'Dashboard link decisions need pinned Sheet and source evidence.');
    return { ...common,
      contactsInputDigest, gmailInputDigest: isDigest(gmailInputDigest) ? gmailInputDigest : null,
      sheetIdentityFingerprint, reviewEvidenceDigest };
  }
  const anchored = people.some(person => person.members.some(member => member.source === 'google-contacts'));
  let contactsInputDigest: string, gmailInputDigest: string, sheetIdentityFingerprint: string;
  if (anchored) {
    object(value.inputs, ['contactsInputDigest', 'gmailInputDigest', 'sheetIdentityFingerprint'], 'identity review inputs');
    requireValue(isDigest(value.inputs.contactsInputDigest) &&
      isDigest(value.inputs.gmailInputDigest),
      'Contact candidate confirmations need exact input digests.');
    contactsInputDigest = value.inputs.contactsInputDigest;
    gmailInputDigest = value.inputs.gmailInputDigest;
    requireValue(value.schemaVersion === 1 ? value.inputs.sheetIdentityFingerprint === undefined :
      isDigest(value.inputs.sheetIdentityFingerprint),
    'Versioned Sheet reviews need an identity fingerprint.');
    sheetIdentityFingerprint = value.inputs.sheetIdentityFingerprint as string;
  } else {
    requireValue(value.schemaVersion === 1, 'Sheet review version 2 needs a contact anchor.');
  }
  return { people, confirmedAt: value.confirmedAt as string,
    ...(anchored ? { contactsInputDigest, gmailInputDigest, ...(sheetIdentityFingerprint ? { sheetIdentityFingerprint } : {}) } : {}) };
}

export { readProfilePhotos, readPhotoLinks, readSelfLinks, readPeopleLinks, validatePeopleLinks, packReviewRejections,
  MAX_STABLE_PEOPLE_LINK_BYTES };
