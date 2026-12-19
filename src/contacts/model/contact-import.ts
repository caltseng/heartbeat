import fs from 'node:fs';
import path from 'node:path';
import type { CanonicalPerson } from '../core/types.ts';
import { projectGoogleCSV } from './contact-data.ts';
import type { ContactSnapshot } from './contact-data.ts';
import { dashboardSources } from './source-coverage.ts';
import { readObservationBatches, readMuseRecency } from '../links/messages-observations.ts';
import { mergeNativeMeta, readNativeMetaInput } from '../links/native-meta-inputs.ts';
import type { ObservationRunBudget } from '../links/messages-observations.ts';
import { readProfilePhotos, readPhotoLinks, readSelfLinks, readPeopleLinks } from '../links/link-files.ts';
import { readMessagesMemberLinks } from '../links/messages-member-links.ts';
import { readParticipantIdentities, correlateParticipantIdentities } from '../links/messages-participant-identities.ts';
import { projectGooglePeople } from './preview-identities.ts';
import { readGmailMetadata, readGmailNames } from '../sources/gmail-metadata.ts';
import { readGooglePhotos } from '../sources/google-photos.ts';
import { projectPreviewSheet, projectSheetAliases, validateSheetReviewBinding } from './preview-sheet.ts';
import { hash, hashJSON, requireValue, readPrivateFile, decodeJSON, manualOutputLocation, flagPairs } from '../core/lib.ts';
import { readFriendshipTagCatalogue, readFriendshipTagProposals } from './friendship-tag-data.ts';
import { isTimeZone } from '../core/period.ts';

interface ContactImportOptions {
  input?: string;
  output: string;
  observationsFile?: string | string[];
  messagesRunBudget?: ObservationRunBudget;
  museFiles?: string[];
  nativeMetaFiles?: string[];
  photosFile?: string | string[];
  timeZone?: string;
  photoLinksFile?: string | string[];
  selfLinksFile?: string;
  gmailFile?: string;
  peopleLinksFile?: string;
  googlePhotosFile?: string;
  contactsExportedAt?: string;
  googlePeopleFile?: string;
  gmailNamesFile?: string;
  sheetFile?: string;
  sheetAliasesFile?: string;
  reviewedSheetFile?: string;
  messagesMemberLinksFile?: string;
  messagesIdentitiesFile?: string | string[];
  friendshipTagCatalogueFile?: string;
  friendshipTagProposalsFile?: string;
}

function contactImportArgs(argv: readonly string[], extraFlags: readonly string[], invalid: string) {
  const { flags, lists } = flagPairs(argv, ['--input', '--output', '--observations', '--muse', '--native-meta', '--photos',
    '--photo-links', '--self-links', '--gmail', '--people-links', '--time-zone', '--google-photos', '--contacts-exported-at',
    '--google-people', '--gmail-names', '--sheet', '--sheet-aliases', '--reviewed-sheet', '--messages-member-links',
    '--messages-identities', '--messages-batch-budget', '--messages-thread-budget', '--messages-observation-budget', ...extraFlags],
  { repeatable: ['--muse', '--native-meta', '--observations', '--messages-identities', '--photos', '--photo-links'],
    pairs: 'Expected input/output argument pairs.', invalid });
  const observationFiles = lists.get('--observations'), identityFiles = lists.get('--messages-identities');
  const budgetFlags = ['--messages-batch-budget', '--messages-thread-budget', '--messages-observation-budget']
    .map(flag => flags.get(flag));
  requireValue(budgetFlags.every(value => value === undefined) || budgetFlags.every(value => value !== undefined),
    'Provide all three explicit Messages run-budget values or none.');
  const parseBudget = (value: string | undefined, label: string) => {
    requireValue(value !== undefined && /^\d+$/.test(value), `${label} must be a positive finite integer.`);
    const parsed = Number(value);
    requireValue(Number.isSafeInteger(parsed) && parsed > 0, `${label} must be a positive finite integer.`);
    return parsed;
  };
  const messagesRunBudget = budgetFlags.every(value => value !== undefined) ? {
    batches: parseBudget(budgetFlags[0], 'Messages batch budget'),
    threads: parseBudget(budgetFlags[1], 'Messages thread budget'),
    observations: parseBudget(budgetFlags[2], 'Messages observation budget')
  } : undefined;
  const options: ContactImportOptions = {
    input: flags.get('--input'), output: flags.get('--output'),
    observationsFile: observationFiles.length ? observationFiles : undefined, messagesRunBudget, museFiles: lists.get('--muse'),
    nativeMetaFiles: lists.get('--native-meta'),
    photosFile: lists.get('--photos'), photoLinksFile: lists.get('--photo-links'), timeZone: flags.get('--time-zone'),
    selfLinksFile: flags.get('--self-links'), gmailFile: flags.get('--gmail'), peopleLinksFile: flags.get('--people-links'),
    googlePhotosFile: flags.get('--google-photos'), contactsExportedAt: flags.get('--contacts-exported-at'),
    googlePeopleFile: flags.get('--google-people'), gmailNamesFile: flags.get('--gmail-names'), sheetFile: flags.get('--sheet'),
    sheetAliasesFile: flags.get('--sheet-aliases'), reviewedSheetFile: flags.get('--reviewed-sheet'),
    messagesMemberLinksFile: flags.get('--messages-member-links'),
    messagesIdentitiesFile: identityFiles.length ? identityFiles : undefined
  };
  return { flags, options };
}

function loadPhotoRounds(photosFile: ContactImportOptions['photosFile'], photoLinksFile: ContactImportOptions['photoLinksFile']) {
  const photoFiles = photosFile === undefined ? [] : typeof photosFile === 'string' ? [photosFile] : photosFile;
  const linkFiles = photoLinksFile === undefined ? [] : typeof photoLinksFile === 'string' ? [photoLinksFile] : photoLinksFile;
  requireValue(linkFiles.length === 0 || linkFiles.length === photoFiles.length,
    'Provide one photo links file per photo round, in the same order, or omit all photo links.');
  const photoRounds = photoFiles.map((file, index) => {
    const photos = readProfilePhotos(file, 'private');
    const links = linkFiles.length ? readPhotoLinks(linkFiles[index], 'private', photos) : null;
    return { photos, links, linksFile: photoFiles.length === 1 ? 'photo-links.original.json' : `photo-links-${index + 1}.original.json` };
  });
  // Validate each digest pair before combining; timestamps, not flag order, choose the newest saved photo.
  const byProfile = new Map<string, ReturnType<typeof readProfilePhotos>['photos'][number]>();
  for (const round of [...photoRounds].sort((a, b) => Date.parse(a.photos.retrievedAt) - Date.parse(b.photos.retrievedAt))) {
    for (const photo of round.photos.photos) byProfile.set(photo.key, photo);
  }
  const photos = photoRounds.length === 0 ? null : {
    inputDigest: photoRounds.length === 1 ? photoRounds[0].photos.inputDigest : hash(JSON.stringify(photoRounds.map(round => round.photos.inputDigest))),
    photos: [...byProfile.values()]
  };
  const photoLinks: ReturnType<typeof readPhotoLinks> | null = linkFiles.length ? new Map() : null;
  for (const round of photoRounds) {
    for (const [slot, link] of round.links ?? []) {
      const previous = photoLinks.get(slot);
      requireValue(previous === undefined || previous.key === link.key && previous.name === link.name,
        'Photo rounds contain conflicting owner-confirmed links for one participant.');
      photoLinks.set(slot, link);
    }
  }
  const photoLinkRecords = photoRounds.filter(round => round.links !== null).map(round => ({
    file: round.linksFile, inputDigest: round.links.inputDigest, confirmedAt: round.links.confirmedAt, links: round.links.size
  }));
  return { photoRounds, photos, photoLinks, photoLinkRecords };
}

function loadContactImport(options: ContactImportOptions) {
  const { input, output, observationsFile, messagesRunBudget, museFiles = [], nativeMetaFiles = [], photosFile, timeZone, photoLinksFile, selfLinksFile,
    gmailFile, peopleLinksFile, googlePhotosFile, contactsExportedAt, googlePeopleFile, gmailNamesFile, sheetFile,
    sheetAliasesFile, reviewedSheetFile, messagesMemberLinksFile, messagesIdentitiesFile, friendshipTagCatalogueFile, friendshipTagProposalsFile } = options;
  if (timeZone !== undefined) requireValue(isTimeZone(timeZone), 'Choose a valid IANA time zone.');
  const folder = manualOutputLocation(path.resolve(output), 'private');
  requireValue(fs.readdirSync(folder).length === 0, 'Choose a fresh empty preview output directory.', 'existing_output');
  requireValue(input !== undefined || googlePeopleFile !== undefined || sheetFile !== undefined,
    'Provide a selected Sheet, CSV or saved People snapshot.');
  const bytes = readPrivateFile(sheetFile ?? googlePeopleFile ?? input, 10 * 1024 * 1024,
    'Choose a bounded, non-redirected CSV input.');
  const snapshot = sheetFile !== undefined ? projectPreviewSheet(bytes, 'private') :
    googlePeopleFile === undefined ? projectGoogleCSV(bytes, 'private', new Date().toISOString(), contactsExportedAt ?? null) :
      projectGooglePeople(bytes, 'private');
  let reviewedSheetBytes: Buffer, reviewedSnapshot: ContactSnapshot;
  if (reviewedSheetFile !== undefined) {
    requireValue(snapshot.sheet !== undefined, 'Legacy Sheet review migration requires a selected Sheet.');
    reviewedSheetBytes = readPrivateFile(reviewedSheetFile, 10 * 1024 * 1024, 'Choose bounded non-redirected reviewed Sheet bytes.');
    reviewedSnapshot = projectPreviewSheet(reviewedSheetBytes, 'private');
  }
  let sheetAliases: ReturnType<typeof projectSheetAliases> | null = null;
  if (sheetAliasesFile !== undefined) {
    sheetAliases = projectSheetAliases(readPrivateFile(sheetAliasesFile, 10 * 1024 * 1024,
      'Choose bounded non-redirected Sheet aliases.'), snapshot, reviewedSnapshot);
  }
  const observationFiles = observationsFile === undefined ? [] : typeof observationsFile === 'string' ? [observationsFile] : observationsFile;
  const observations = observationFiles.length === 0 ? null :
    readObservationBatches(observationFiles.map(file => path.resolve(file)), 'private', messagesRunBudget);
  requireValue(messagesRunBudget === undefined || observations !== null,
    'An explicit Messages run budget requires saved Messages observation batches.');
  requireValue(museFiles.length <= 2, 'Choose at most one snapshot per Muse source.');
  const muse = museFiles.map(file => readMuseRecency(path.resolve(file), 'private'));
  requireValue(new Set(muse.map(snapshot => snapshot.source)).size === muse.length, 'Duplicate Muse source snapshot.');
  requireValue(nativeMetaFiles.length <= 2, 'Choose at most one protected native export per platform.', 'native_meta_input_duplicate');
  const nativeMeta = nativeMetaFiles.map(file => readNativeMetaInput(path.resolve(file), 'private'));
  const { graph: graphMuse, overlap: nativeOverlap } = mergeNativeMeta(muse, nativeMeta);
  const people: Record<string, CanonicalPerson> = Object.fromEntries(snapshot.contacts.map(c => [c.personId, { mergedInto: null }]));
  const { photoRounds, photos, photoLinks, photoLinkRecords } = loadPhotoRounds(photosFile, photoLinksFile);
  const selfLinks = selfLinksFile === undefined ? null : readSelfLinks(selfLinksFile, 'private');
  requireValue(selfLinks === null || selfLinks.ownerName !== undefined || muse.some(source => source.inputDigest === selfLinks.museInputDigest),
    'Self links were confirmed against a different Muse snapshot.');
  const gmail = gmailFile === undefined ? null : readGmailMetadata(path.resolve(gmailFile), 'private');
  const gmailNames = gmailNamesFile === undefined ? null : readGmailNames(path.resolve(gmailNamesFile), 'private');
  let peopleLinks = peopleLinksFile === undefined ? null : readPeopleLinks(peopleLinksFile, 'private');
  let migratedPeopleLinks: object | null = null;
  requireValue(!peopleLinks?.reviewEvidenceDigest || snapshot.sheet, 'Dashboard link decisions need their selected Sheet.');
  if (peopleLinks?.contactsInputDigest !== undefined && snapshot.sheet &&
    (peopleLinks.sheetIdentityFingerprint !== undefined || !sheetAliases ||
      peopleLinks.contactsInputDigest !== sheetAliases.legacyContactsInputDigest)) {
    validateSheetReviewBinding(peopleLinks.contactsInputDigest, peopleLinks.sheetIdentityFingerprint, snapshot, reviewedSnapshot);
    if (peopleLinks.sheetIdentityFingerprint === undefined && reviewedSnapshot !== undefined) {
      migratedPeopleLinks = { ...decodeJSON(peopleLinks.originalBytes, 'People links'), schemaVersion: 2,
        inputs: { contactsInputDigest: peopleLinks.contactsInputDigest, gmailInputDigest: peopleLinks.gmailInputDigest,
          sheetIdentityFingerprint: snapshot.sheet.identityFingerprint } };
    }
    peopleLinks = { ...peopleLinks, contactsInputDigest: snapshot.inputDigest };
  }
  if (sheetAliases && peopleLinks?.contactsInputDigest !== undefined &&
    peopleLinks.contactsInputDigest !== snapshot.inputDigest) {
    requireValue(peopleLinks.contactsInputDigest === sheetAliases.legacyContactsInputDigest &&
      peopleLinks.gmailInputDigest === gmail?.inputDigest, 'Legacy links do not match the reviewed alias/Gmail bytes.');
    const people = peopleLinks.people.map(person => {
      const anchors = person.members.filter(member => member.source === 'google-contacts');
      const resolved = anchors.map(member => sheetAliases.bindings.get(member.sourceKey));
      requireValue(resolved.every(Boolean) && new Set(resolved.map(contact => contact.sourceKey)).size <= 1,
        'Legacy links have missing or conflicting Sheet aliases; no identity was rebound.');
      const contact = resolved[0];
      requireValue(!contact || contact.displayName !== null, 'A reviewed legacy anchor needs a named Sheet contact.');
      return { displayName: contact?.displayName ?? person.displayName,
        members: person.members.map(member => member.source === 'google-contacts' ?
          { ...member, sourceKey: contact.sourceKey } : member) };
    });
    peopleLinks = { ...peopleLinks, people, contactsInputDigest: snapshot.inputDigest };
  }
  if (peopleLinks?.contactsInputDigest !== undefined) {
    requireValue(peopleLinks.contactsInputDigest === snapshot.inputDigest &&
      peopleLinks.gmailInputDigest === (gmail?.inputDigest ?? (peopleLinks.reviewEvidenceDigest ? null : undefined)),
      'Confirmed contact candidates were reviewed against different contact or Gmail input bytes.');
  }
  const googlePhotos = googlePhotosFile === undefined ? null : readGooglePhotos(googlePhotosFile, 'private');
  requireValue(friendshipTagCatalogueFile === undefined || snapshot.sheet !== undefined,
    'A friendship tag catalogue needs a selected Sheet with the friendship tag view.');
  const tagCatalogue = friendshipTagCatalogueFile === undefined ? null : readFriendshipTagCatalogue(friendshipTagCatalogueFile, 'private');
  requireValue(friendshipTagProposalsFile === undefined || snapshot.sheet !== undefined,
    'Friendship tag proposals need a selected Sheet with the friendship tag view.');
  const tagProposals = friendshipTagProposalsFile === undefined ? null : readFriendshipTagProposals(friendshipTagProposalsFile, snapshot);
  const memberLinks = messagesMemberLinksFile === undefined ? null : readMessagesMemberLinks(messagesMemberLinksFile, 'private');
  requireValue(memberLinks === null || snapshot.sheet !== undefined && observations !== null,
    'Reviewed Messages member links need a selected Sheet and the saved Messages observations they name.');
  requireValue(memberLinks === null || memberLinks.sheetNamespace === snapshot.namespace,
    'Messages member links were reviewed against a different selected Sheet.', 'messages_member_link_stale');
  const identityFiles = messagesIdentitiesFile === undefined ? [] :
    typeof messagesIdentitiesFile === 'string' ? [messagesIdentitiesFile] : messagesIdentitiesFile;
  requireValue(identityFiles.length <= 50, 'Choose at most 50 Messages participant identity files.');
  const participantIdentities = identityFiles.length === 0 ? null : correlateParticipantIdentities(
    identityFiles.map(file => readParticipantIdentities(path.resolve(file), 'private')), observations);
  requireValue(timeZone === undefined || observations === null || observations.period.timeZone === timeZone,
    'The time zone must match the saved observations period.');
  const linkReviewEvidence = snapshot.sheet ? {
    contactsInputDigest: snapshot.inputDigest, gmailInputDigest: gmail?.inputDigest ?? null,
    sheetIdentityFingerprint: snapshot.sheet.identityFingerprint,
    reviewEvidenceDigest: hashJSON(['chart-people-review-v1', snapshot.sheet.identityFingerprint,
      observations?.inputDigest, muse.map(source => source.inputDigest), nativeMeta.map(source => source.inputDigest),
      photoRounds.map(round => [round.photos.inputDigest, round.links?.inputDigest]), selfLinks?.inputDigest,
      gmail?.inputDigest, gmailNames?.inputDigest, googlePhotos?.inputDigest, memberLinks?.inputDigest,
      participantIdentities?.files.map(file => file.inputDigest), observations?.period.timeZone ?? timeZone])
  } : null;
  requireValue(!peopleLinks?.reviewEvidenceDigest || peopleLinks.reviewEvidenceDigest === linkReviewEvidence?.reviewEvidenceDigest,
    'Saved source evidence changed; rebuild without the dashboard link file and review the links again.', 'stale_people_review');
  const sources = dashboardSources({ snapshot, observations, muse, nativeMeta, photoRounds: photoRounds.map(round => round.photos),
    gmail, googlePhotos });
  return { folder, bytes, snapshot, observations, muse, nativeMeta, graphMuse, nativeOverlap, people, photoRounds, photos, photoLinks, photoLinkRecords,
    selfLinks, gmail, gmailNames, peopleLinks, googlePhotos, sources, timeZone, googlePeopleFile, sheetFile, sheetAliases,
    reviewedSheetBytes, reviewedSnapshot, migratedPeopleLinks, memberLinks, participantIdentities, tagCatalogue, tagProposals, linkReviewEvidence };
}
type LoadedContactImport = ReturnType<typeof loadContactImport>;

export { contactImportArgs, loadContactImport };
export type { ContactImportOptions, LoadedContactImport };
