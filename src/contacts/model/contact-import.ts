import fs from 'node:fs';
import path from 'node:path';
import type { CanonicalPerson } from '../core/types.ts';
import { projectGoogleCSV } from './contact-data.ts';
import type { ContactSnapshot } from './contact-data.ts';
import { dashboardSources } from './source-coverage.ts';
import { readObservationBatches, readMuseRecency, readMuseRecencyFiles } from '../links/messages-observations.ts';
import { MAX_NATIVE_META_INPUTS, mergeNativeMeta, readNativeMetaInput } from '../links/native-meta-inputs.ts';
import { readWhatsAppBatches } from '../sources/whatsapp-metadata.ts';
import type { ObservationRunBudget } from '../links/messages-observations.ts';
import { readProfilePhotos, readPhotoLinks, readSelfLinks, readPeopleLinks,
  validatePeopleLinks, packReviewRejections, MAX_STABLE_PEOPLE_LINK_BYTES } from '../links/link-files.ts';
import { readMessagesMemberLinks } from '../links/messages-member-links.ts';
import { readParticipantIdentities, correlateParticipantIdentities, directParticipantSlot } from '../links/messages-participant-identities.ts';
import { projectGooglePeople } from './preview-identities.ts';
import { readGmailNames } from '../sources/gmail-metadata.ts';
import { readGooglePhotos } from '../sources/google-photos.ts';
import { mergeGooglePortraitFill, readClosePortraitAssets } from '../sources/close-portrait-assets.ts';
import { gmailCoverageComparison, parseGmailRemoval, readGmailSnapshots, readPreviousGmailCoverage, requireGmailKept, requireNoGmailLoss,
  type GmailRemoval } from '../sources/gmail-snapshots.ts';
import { compareSheetReviews, projectPreviewSheet, projectSheetAliases, sheetContactsBy, sheetMemberBindings, sheetModelContacts,
  validateSheetReviewBinding } from './preview-sheet.ts';
import { CollectionError, hash, hashJSON, requireValue, readPrivateFile, decodeJSON, manualOutputLocation, flagPairs } from '../core/lib.ts';
import { readFriendshipTagCatalogue, readFriendshipTagProposals } from './friendship-tag-data.ts';
import { isTimeZone } from '../core/period.ts';
import { gmailPeople, memberRef, messagesOwnerPhones, reviewContactAllowed } from './connection-identity.ts';
import { mailboxKey, phoneResolver } from '../core/identity.ts';
import { contactSnapshotGraph } from './connection-graph.ts';
import { confirmationConflict, migrateReviewLinks, retainedOwnerPhoneAccounts, reviewSourceGroups, stablePeopleReview,
  type ReviewAttention } from './people-review.ts';
import type { PeopleLinks } from './connection-types.ts';
import { parseCriticalFieldExclusion, type CriticalFieldExclusion } from './field-coverage.ts';

class PeopleReviewEvidenceMismatch extends CollectionError {
  constructor() {
    super('stale_people_review', 'To upgrade this older link file, rebuild once with the saved inputs it was reviewed against.');
  }
}

interface ContactImportOptions {
  input?: string;
  output: string;
  observationsFile?: string | string[];
  whatsappFiles?: string[];
  messagesRunBudget?: ObservationRunBudget;
  museFiles?: string[];
  reviewedMuseFiles?: string[];
  nativeMetaFiles?: string[];
  photosFile?: string | string[];
  timeZone?: string;
  photoLinksFile?: string | string[];
  selfLinksFile?: string;
  // One saved Gmail copy, or several (files or folders of copies) merged so no saved message is lost.
  gmailFile?: string | string[];
  // A previous build's contact-import.json whose Gmail coverage the merge must not fall below.
  gmailPreviousFile?: string;
  gmailAdditionalBaselineFiles?: string[];
  // Owner-given Gmail coverage losses to accept; never inferred.
  gmailRemovals?: GmailRemoval[];
  peopleLinksFile?: string;
  // Already-read people links, used instead of peopleLinksFile when a build merges saved Review links choices.
  peopleLinksValue?: PeopleLinks;
  // The helper's edit store (heartbeat-edits.jsonl) or its exported edits; its saved Review links choices join peopleLinks.
  reviewEditsFile?: string;
  reviewedLinkInputsFiles?: string[];
  reviewedLinkInputs?: ReviewedLinkInputs[];
  googlePhotosFile?: string;
  closePortraitFolders?: string[];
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
  // Owner-given exclusions from the critical-field coverage gate; never inferred.
  criticalFieldExclusions?: CriticalFieldExclusion[];
}

function contactImportArgs(argv: readonly string[], extraFlags: readonly string[], invalid: string) {
  const { flags, lists } = flagPairs(argv, ['--input', '--output', '--observations', '--whatsapp', '--muse', '--native-meta', '--photos',
    '--photo-links', '--self-links', '--gmail', '--people-links', '--time-zone', '--google-photos', '--contacts-exported-at',
    '--google-people', '--gmail-names', '--sheet', '--sheet-aliases', '--reviewed-sheet', '--messages-member-links',
    '--messages-identities', '--messages-batch-budget', '--messages-thread-budget', '--messages-observation-budget',
    '--exclude-critical-field', '--gmail-previous', '--gmail-remove', '--portrait-fill', '--review-edits', '--reviewed-muse',
    '--reviewed-link-inputs', ...extraFlags],
  { repeatable: ['--muse', '--reviewed-muse', '--reviewed-link-inputs', '--native-meta', '--observations', '--whatsapp', '--messages-identities', '--photos', '--photo-links',
    '--exclude-critical-field', '--gmail', '--gmail-remove', '--portrait-fill'],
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
    whatsappFiles: lists.get('--whatsapp'), reviewedMuseFiles: lists.get('--reviewed-muse'),
    nativeMetaFiles: lists.get('--native-meta'),
    photosFile: lists.get('--photos'), photoLinksFile: lists.get('--photo-links'), timeZone: flags.get('--time-zone'),
    selfLinksFile: flags.get('--self-links'), gmailFile: lists.get('--gmail').length ? lists.get('--gmail') : undefined,
    gmailPreviousFile: flags.get('--gmail-previous'), gmailRemovals: lists.get('--gmail-remove').map(parseGmailRemoval),
    peopleLinksFile: flags.get('--people-links'), reviewEditsFile: flags.get('--review-edits'),
    reviewedLinkInputsFiles: lists.get('--reviewed-link-inputs'),
    googlePhotosFile: flags.get('--google-photos'), contactsExportedAt: flags.get('--contacts-exported-at'),
    closePortraitFolders: lists.get('--portrait-fill'),
    googlePeopleFile: flags.get('--google-people'), gmailNamesFile: flags.get('--gmail-names'), sheetFile: flags.get('--sheet'),
    sheetAliasesFile: flags.get('--sheet-aliases'), reviewedSheetFile: flags.get('--reviewed-sheet'),
    messagesMemberLinksFile: flags.get('--messages-member-links'),
    messagesIdentitiesFile: identityFiles.length ? identityFiles : undefined,
    criticalFieldExclusions: lists.get('--exclude-critical-field').map(parseCriticalFieldExclusion)
  };
  return { flags, options };
}

const historicalLinkLiterals = new Set(['--time-zone', '--messages-batch-budget', '--messages-thread-budget',
  '--messages-observation-budget']);
const historicalLinkExcluded = new Set(['--input', '--google-people', '--contacts-exported-at', '--output',
  '--review-edits', '--reviewed-link-inputs', '--gmail-previous', '--gmail-remove', '--exclude-critical-field', '--portrait-fill',
  '--friendship-tag-catalogue', '--friendship-tag-proposals']);

type ReviewedLinkInputs = {
  options: Omit<ContactImportOptions, 'reviewedLinkInputs' | 'reviewedLinkInputsFiles'>;
  manifest: [file: string, digest: string];
  dependencies: string[];
  historicalJournal?: { file: string; digest: string };
  historicalPage?: { file: string; digest: string };
};

function readReviewedLinkInputs(files: readonly string[] = []): ReviewedLinkInputs[] {
  requireValue(files.length <= 16, 'Choose at most 16 retained Review links input tuples.');
  return files.map(file => {
    const location = path.resolve(file);
    const raw = readPrivateFile(location, 256 * 1024, 'Choose a bounded local Review links input tuple outside Git.');
    const value: unknown = decodeJSON(raw, 'Reviewed link inputs');
    requireValue(Array.isArray(value) && value.length <= 512 && value.length % 2 === 0 &&
      value.every((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0),
      'Reviewed link inputs must be a bounded array of import flag/value pairs.');
    const dependencies: string[] = [];
    let journalFile: string | undefined, journalDigest: string | undefined;
    let pageFile: string | undefined, pageDigest: string | undefined;
    const pairs: string[] = [];
    for (let index = 0; index < value.length; index += 2) {
      const flag = value[index], entry = value[index + 1];
      if (flag === '--historical-review-page-sha256') {
        requireValue(pageDigest === undefined && /^[a-f0-9]{64}$/.test(entry), 'Choose one valid historical page digest.');
        pageDigest = entry;
        continue;
      }
      if (flag === '--historical-review-page') {
        requireValue(pageFile === undefined && !/^[\\/]{2}|[\x00-\x1f]/.test(entry) &&
          (!entry.includes(':') || /^[a-z]:[^:]*$/i.test(entry) && path.isAbsolute(entry)),
        'Choose one local historical review page.');
        pageFile = path.resolve(path.dirname(location), entry);
        dependencies.push(pageFile);
        continue;
      }
      if (flag === '--historical-review-edits-sha256') {
        requireValue(journalDigest === undefined && /^[a-f0-9]{64}$/.test(entry), 'Choose one valid historical journal digest.');
        journalDigest = entry;
        continue;
      }
      if (flag === '--historical-review-edits') {
        requireValue(journalFile === undefined && !/^[\\/]{2}|[\x00-\x1f]/.test(entry) &&
          (!entry.includes(':') || /^[a-z]:[^:]*$/i.test(entry) && path.isAbsolute(entry)),
        'Choose one local historical journal.');
        journalFile = path.resolve(path.dirname(location), entry);
        dependencies.push(journalFile);
        continue;
      }
      pairs.push(flag, entry);
    }
    requireValue((journalFile === undefined) === (journalDigest === undefined),
      'A historical journal and its SHA-256 digest must be supplied together.');
    requireValue([journalFile, journalDigest, pageFile, pageDigest].every(value => value === undefined) ||
      [journalFile, journalDigest, pageFile, pageDigest].every(value => value !== undefined),
    'A historical journal, page and their SHA-256 digests must be supplied together.');
    const args = pairs.map((entry, index) => {
      if (index % 2 === 0) {
        requireValue(!historicalLinkExcluded.has(entry), 'Reviewed link inputs can only specify historical Sheet build inputs.');
        return entry;
      }
      if (historicalLinkLiterals.has(pairs[index - 1])) return entry;
      requireValue(!/^[\\/]{2}|[\x00-\x1f]/.test(entry) &&
        (!entry.includes(':') || /^[a-z]:[^:]*$/i.test(entry) && path.isAbsolute(entry)),
        'Reviewed link inputs must use local filesystem paths.');
      const input = path.resolve(path.dirname(location), entry);
      dependencies.push(input);
      return input;
    });
    const { options } = contactImportArgs(args, [], 'Unsupported or repeated reviewed link input.');
    requireValue(options.sheetFile !== undefined, 'Reviewed link inputs require the historical selected Sheet.');
    for (const gmail of typeof options.gmailFile === 'string' ? [options.gmailFile] : options.gmailFile ?? []) {
      requireValue(fs.lstatSync(gmail).isFile(), 'List each historical Gmail file explicitly, not a directory.');
    }
    return { options, manifest: [location, hash(raw)], dependencies,
      historicalJournal: journalFile && journalDigest ? { file: journalFile, digest: journalDigest } : undefined,
      historicalPage: pageFile && pageDigest ? { file: pageFile, digest: pageDigest } : undefined };
  });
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
      requireValue(previous === undefined || previous.key === link.key,
        'Photo rounds contain conflicting owner-confirmed links for one participant.');
      photoLinks.set(slot, link);
    }
  }
  const photoLinkRecords = photoRounds.filter(round => round.links !== null).map(round => ({
    file: round.linksFile, inputDigest: round.links.inputDigest, confirmedAt: round.links.confirmedAt, links: round.links.size
  }));
  return { photoRounds, photos, photoLinks, photoLinkRecords };
}

function readContactImport(options: ContactImportOptions) {
  const { input, output, observationsFile, whatsappFiles = [], messagesRunBudget, museFiles = [], reviewedMuseFiles = [],
    nativeMetaFiles = [], photosFile, timeZone, photoLinksFile, selfLinksFile,
    gmailFile, peopleLinksFile, googlePhotosFile, contactsExportedAt, googlePeopleFile, gmailNamesFile, sheetFile,
    sheetAliasesFile, reviewedSheetFile, messagesMemberLinksFile, messagesIdentitiesFile, friendshipTagCatalogueFile, friendshipTagProposalsFile,
    criticalFieldExclusions = [], gmailPreviousFile, gmailAdditionalBaselineFiles = [], gmailRemovals = [] } = options;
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
    requireValue(snapshot.sheet !== undefined, 'Sheet review carry-forward requires a selected Sheet.');
    reviewedSheetBytes = readPrivateFile(reviewedSheetFile, 10 * 1024 * 1024, 'Choose bounded non-redirected reviewed Sheet bytes.');
    reviewedSnapshot = projectPreviewSheet(reviewedSheetBytes, 'private');
  }
  const sheetReview = reviewedSnapshot && reviewedSnapshot.inputDigest !== snapshot.inputDigest ?
    compareSheetReviews(reviewedSnapshot, snapshot) : null;
  let sheetAliases: ReturnType<typeof projectSheetAliases> | null = null;
  if (sheetAliasesFile !== undefined) {
    sheetAliases = projectSheetAliases(readPrivateFile(sheetAliasesFile, 10 * 1024 * 1024,
      'Choose bounded non-redirected Sheet aliases.'), snapshot, reviewedSnapshot);
    sheetReview?.receipt.needsAttention.push(...sheetAliases.attention);
    if (sheetReview) sheetReview.receipt.carried += sheetAliases.bindings.size;
  }
  const observationFiles = observationsFile === undefined ? [] : typeof observationsFile === 'string' ? [observationsFile] : observationsFile;
  const observations = observationFiles.length === 0 ? null :
    readObservationBatches(observationFiles.map(file => path.resolve(file)), 'private', messagesRunBudget);
  requireValue(messagesRunBudget === undefined || observations !== null,
    'An explicit Messages run budget requires saved Messages observation batches.');
  const muse = readMuseRecencyFiles(museFiles, 'private');
  requireValue(reviewedMuseFiles.length <= 2, 'Choose at most one reviewed snapshot per Muse source.');
  const reviewedMuse = reviewedMuseFiles.map(file => readMuseRecency(path.resolve(file), 'private'));
  const reviewedSources = new Set(reviewedMuse.map(snapshot => snapshot.source));
  requireValue(reviewedSources.size === reviewedMuse.length &&
    reviewedMuse.every(snapshot => muse.filter(current => current.source === snapshot.source).length === 1),
    'Each reviewed Muse snapshot needs one current snapshot from the same source.');
  const whatsappMuse = muse.filter(snapshot => snapshot.source === 'whatsapp');
  const whatsapp = whatsappFiles.length || whatsappMuse.length ?
    readWhatsAppBatches(whatsappFiles.map(file => path.resolve(file)), whatsappMuse) : null;
  requireValue(nativeMetaFiles.length <= MAX_NATIVE_META_INPUTS, 'Choose at most one protected native export per profile.', 'native_meta_input_duplicate');
  const nativeMeta = nativeMetaFiles.map(file => readNativeMetaInput(path.resolve(file), 'private'));
  const people: Record<string, CanonicalPerson> = Object.fromEntries(snapshot.contacts.map(c => [c.personId, { mergedInto: null }]));
  const { photoRounds, photos, photoLinks, photoLinkRecords } = loadPhotoRounds(photosFile, photoLinksFile);
  const selfLinks = selfLinksFile === undefined ? null : readSelfLinks(selfLinksFile, 'private');
  const gmailFiles = gmailFile === undefined ? [] : typeof gmailFile === 'string' ? [gmailFile] : gmailFile;
  const previousGmail = gmailPreviousFile === undefined ? null : readPreviousGmailCoverage(path.resolve(gmailPreviousFile));
  const gmailRead = gmailFiles.length ? readGmailSnapshots(gmailFiles, 'private') : null;
  const gmail = gmailRead?.gmail ?? null;
  if (!gmailRead) requireGmailKept(previousGmail, gmailRemovals);
  const gmailComparison = gmailRead ? gmailCoverageComparison(gmailRead.gmail, gmailRead.files.length === 1 ? ['gmail.original.json'] :
    gmailRead.files.map((_, index) => `gmail-${index + 1}.original.json`), previousGmail, gmailRemovals) : null;
  requireNoGmailLoss(gmailComparison?.merged ?? null,
    gmailAdditionalBaselineFiles.map(file => readPreviousGmailCoverage(path.resolve(file))), gmailRemovals);
  const gmailNames = gmailNamesFile === undefined ? null : readGmailNames(path.resolve(gmailNamesFile), 'private');
  let peopleLinks = options.peopleLinksValue ?? (peopleLinksFile === undefined ? null : readPeopleLinks(peopleLinksFile, 'private'));
  const originalPeopleLinks = peopleLinks;
  let changedSheetReview = false, translatedLegacy = false;
  requireValue(!(peopleLinks?.stableReview || peopleLinks?.reviewEvidenceDigest) || snapshot.sheet,
    'Dashboard link decisions need a selected Sheet.');
  if (peopleLinks?.contactsInputDigest !== undefined && snapshot.sheet &&
    (peopleLinks.sheetIdentityFingerprint !== undefined || !sheetAliases ||
      peopleLinks.contactsInputDigest !== sheetAliases.legacyContactsInputDigest)) {
    changedSheetReview = validateSheetReviewBinding(peopleLinks.contactsInputDigest, peopleLinks.sheetIdentityFingerprint,
      snapshot, reviewedSnapshot);
    peopleLinks = { ...peopleLinks, contactsInputDigest: snapshot.inputDigest };
  }
  if (sheetAliases && peopleLinks?.contactsInputDigest !== undefined &&
    peopleLinks.contactsInputDigest !== snapshot.inputDigest) {
    requireValue(peopleLinks.contactsInputDigest === sheetAliases.legacyContactsInputDigest &&
      peopleLinks.gmailInputDigest === gmail?.inputDigest, 'Legacy links do not match the reviewed alias/Gmail bytes.');
    translatedLegacy = sheetAliases.droppedKeys.size > 0 || !!sheetAliases.migrated && !!sheetReview &&
      reviewedSnapshot.sheet.identityFingerprint !== snapshot.sheet.identityFingerprint;
    const people = peopleLinks.people.flatMap(person => {
      const anchors = person.members.filter(member => member.source === 'google-contacts');
      if (anchors.some(member => sheetAliases.droppedKeys.has(member.sourceKey))) {
        sheetReview.receipt.needsAttention.push({ kind: 'People link', label: person.displayName });
        return [];
      }
      const resolved = anchors.map(member => sheetAliases.bindings.get(member.sourceKey));
      requireValue(resolved.every(Boolean) && new Set(resolved.map(contact => contact.sourceKey)).size <= 1,
        'Legacy links have missing or conflicting Sheet aliases; no identity was rebound.');
      const contact = resolved[0];
      requireValue(!contact || contact.displayName !== null, 'A reviewed legacy anchor needs a named Sheet contact.');
      const members = person.members.filter(member => !translatedLegacy || member.source !== 'google-contacts' || member === anchors[0])
        .map(member => member.source === 'google-contacts' ? { ...member, sourceKey: contact.sourceKey } : member);
      return members.length >= 2 ? [{ ...person, displayName: contact?.displayName ?? person.displayName, members }] : [];
    });
    peopleLinks = { ...peopleLinks, people, contactsInputDigest: snapshot.inputDigest };
  }
  if ((changedSheetReview || translatedLegacy) && peopleLinks && sheetReview) {
    const { current, priorNames, currentNames, retainsMemberAddress, retainsRejection, receipt } = sheetReview;
    const ownerAddresses = selfLinks?.ownerAddresses ?? [];
    const ownerMail = new Set([...ownerAddresses, ...(gmail ? gmailPeople(gmail, ownerAddresses).owner : [])].map(mailboxKey));
    const ownerPhones = messagesOwnerPhones(observations?.threads);
    const hidden = new Set(selfLinks?.hiddenNames);
    const people = peopleLinks.people.flatMap(person => {
      const anchors = person.members.filter(member => member.source === 'google-contacts');
      if (!anchors.length) return [person];
      requireValue(anchors.every(anchor => priorNames.get(anchor.sourceKey) === person.displayName),
        'A confirmed contact link does not match its reviewed Sheet contact.', 'stale_people_review');
      const members = person.members.filter(member => {
        if (member.source === 'google-contacts') {
          const contact = current.get(member.sourceKey);
          return currentNames.get(member.sourceKey) === person.displayName && contact?.displayName != null &&
            (!peopleLinks.reviewEvidenceDigest || person.carriedLegacy ||
              reviewContactAllowed(contact, selfLinks?.ownerName, hidden, { emails: ownerMail, phones: ownerPhones }));
        }
        const address = member.source === 'gmail' ? member.address :
          (member.source === 'messenger' || member.source === 'instagram') ? member.participantName : null;
        return anchors.every(({ sourceKey }) => retainsMemberAddress(sourceKey, address));
      });
      const anchorCount = members.filter(member => member.source === 'google-contacts').length;
      const keep = anchorCount === anchors.length && members.length > anchorCount;
      for (let i = keep ? members.length : anchors.length; i < person.members.length; i++) {
        receipt.needsAttention.push({ kind: 'People link', label: person.displayName });
      }
      return keep ? [{ ...person, members }] : [];
    });
    peopleLinks = { ...peopleLinks, people,
      rejections: peopleLinks.rejections?.filter(rejection => retainsRejection(rejection.contact)) };
  }
  if (sheetReview) sheetReview.receipt.carried += (peopleLinks?.people ?? []).reduce((count, person) =>
    count + person.members.filter(member => member.source !== 'google-contacts').length, 0);
  if (peopleLinks?.contactsInputDigest !== undefined) {
    requireValue(peopleLinks.contactsInputDigest === snapshot.inputDigest &&
      peopleLinks.gmailInputDigest === (gmail?.inputDigest ?? (peopleLinks.reviewEvidenceDigest ? null : undefined)),
      'Confirmed contact candidates were reviewed against different contact or Gmail input bytes.');
  }
  let googlePhotos = googlePhotosFile === undefined ? null : readGooglePhotos(googlePhotosFile, 'private');
  requireValue(friendshipTagCatalogueFile === undefined || snapshot.sheet !== undefined,
    'A friendship tag catalogue needs a selected Sheet with the friendship tag view.');
  const tagCatalogue = friendshipTagCatalogueFile === undefined ? null : readFriendshipTagCatalogue(friendshipTagCatalogueFile, 'private');
  requireValue(friendshipTagProposalsFile === undefined || snapshot.sheet !== undefined,
    'Friendship tag proposals need a selected Sheet with the friendship tag view.');
  const tagProposals = friendshipTagProposalsFile === undefined ? null : readFriendshipTagProposals(friendshipTagProposalsFile, snapshot);
  const originalMemberLinks = messagesMemberLinksFile === undefined ? null : readMessagesMemberLinks(messagesMemberLinksFile, 'private');
  let memberLinks = originalMemberLinks, migratedMemberLinks: Record<string, unknown> | null = null;
  requireValue(memberLinks === null || snapshot.sheet !== undefined && observations !== null,
    'Reviewed Messages member links need a selected Sheet and the saved Messages observations they name.');
  requireValue(memberLinks === null || memberLinks.sheetNamespace === snapshot.namespace,
    'Messages member links were reviewed against a different selected Sheet.', 'messages_member_link_stale');
  const identityFiles = messagesIdentitiesFile === undefined ? [] :
    typeof messagesIdentitiesFile === 'string' ? [messagesIdentitiesFile] : messagesIdentitiesFile;
  requireValue(identityFiles.length <= 50, 'Choose at most 50 Messages participant identity files.');
  const participantIdentities = identityFiles.length === 0 ? null : correlateParticipantIdentities(
    identityFiles.map(file => readParticipantIdentities(path.resolve(file), 'private')), observations);
  if (memberLinks && sheetReview) {
    const context = { selfLinks, participantIdentities };
    const held = new Set(sheetMemberBindings(snapshot, memberLinks, observations, context).held);
    const priorHeld = new Set(sheetMemberBindings(reviewedSnapshot, memberLinks, observations, context).held);
    const priorPhone = phoneResolver(sheetModelContacts(reviewedSnapshot)), currentPhone = phoneResolver(sheetModelContacts(snapshot));
    const threads = new Map(observations.threads?.map(thread =>
      [JSON.stringify([thread.scope, thread.sourceThreadUiId]), thread] as const));
    const bindings = memberLinks.bindings.filter(binding => {
      const after = sheetReview.current.get(binding.contactSourceKey);
      if (sheetReview.priorNames.get(binding.contactSourceKey) !== binding.contactName) return true;
      if (held.has(binding)) {
        sheetReview.receipt.needsAttention.push({ kind: 'Messages binding', label: binding.contactName });
        return true;
      }
      const thread = threads.get(JSON.stringify([binding.scope, binding.threadUiId]));
      const phones = binding.member.startsWith('details-name:') ? directParticipantSlot(thread, participantIdentities)?.phones :
        thread?.participants?.find(participant => participant.key === binding.member)?.phones;
      const changedPhone = phones?.some(phone => {
        const oldOwner = priorPhone.each(phone)?.sourceKey, newOwner = currentPhone.each(phone)?.sourceKey;
        if (newOwner === undefined && binding.member.startsWith('details-name:') && priorHeld.has(binding)) return false;
        return oldOwner !== newOwner && newOwner !== after?.sourceKey &&
          (thread?.kind !== 'group' || newOwner !== undefined || oldOwner === binding.contactSourceKey);
      });
      const conflictingGroupSlot = thread?.kind === 'group' && !binding.member.startsWith('member-name:') &&
        thread.participants?.some(participant => participant.key !== binding.member &&
          (participant.isSelf === undefined || participant.isSelf === false) &&
          after && currentPhone(participant.phones)?.sourceKey === after.sourceKey);
      if (after?.displayName != null && sheetReview.currentNames.get(binding.contactSourceKey) === binding.contactName &&
        !changedPhone && !conflictingGroupSlot) return true;
      sheetReview.receipt.needsAttention.push({ kind: 'Messages binding', label: binding.contactName });
      return false;
    });
    if (bindings.length !== memberLinks.bindings.length) {
      migratedMemberLinks = bindings.length ? { ...decodeJSON(memberLinks.originalBytes, 'Messages member links'),
        bindings: bindings.map(({ contactSourceKey, ...binding }) => binding) } : null;
      memberLinks = migratedMemberLinks ? { ...memberLinks, bindings,
        inputDigest: hash(JSON.stringify(migratedMemberLinks, null, 2) + '\n') } : null;
    }
    sheetReview.receipt.carried += bindings.length - held.size;
  }
  requireValue(timeZone === undefined || observations === null || observations.period.timeZone === timeZone,
    'The time zone must match the saved observations period.');
  const sourceEvidenceDigest = (fingerprint: string, memberDigest?: string) =>
    hashJSON(['chart-people-review-v1', fingerprint,
      observations?.inputDigest, muse.map(source => source.inputDigest), nativeMeta.map(source => source.inputDigest),
      photoRounds.map(round => [round.photos.inputDigest, round.links?.inputDigest]), selfLinks?.inputDigest,
      gmail?.inputDigest, gmailNames?.inputDigest, googlePhotos?.inputDigest, memberDigest,
      participantIdentities?.files.map(file => file.inputDigest), observations?.period.timeZone ?? timeZone,
      ...(whatsapp ? [whatsapp.batches.map(batch => batch.inputDigest)] : [])]);
  const linkReviewEvidence = snapshot.sheet ? {
    contactsInputDigest: snapshot.inputDigest, gmailInputDigest: gmail?.inputDigest ?? null,
    sheetIdentityFingerprint: snapshot.sheet.identityFingerprint,
    reviewEvidenceDigest: sourceEvidenceDigest(snapshot.sheet.identityFingerprint, memberLinks?.inputDigest)
  } : null;
  if (peopleLinks?.reviewEvidenceDigest && peopleLinks.reviewEvidenceDigest !==
    sourceEvidenceDigest(peopleLinks.sheetIdentityFingerprint, originalMemberLinks?.inputDigest)) {
    throw new PeopleReviewEvidenceMismatch();
  }
  let migratedPeopleLinks: Record<string, unknown> | null = null;
  if (peopleLinks && snapshot.sheet && (changedSheetReview || translatedLegacy ||
    peopleLinks.reviewEvidenceDigest && memberLinks !== originalMemberLinks ||
    originalPeopleLinks.contactsInputDigest !== undefined && !originalPeopleLinks.sheetIdentityFingerprint &&
    originalPeopleLinks.contactsInputDigest !== sheetAliases?.legacyContactsInputDigest && reviewedSnapshot !== undefined)) {
    const value = decodeJSON(peopleLinks.originalBytes, 'People links');
    const workspace = value.schemaVersion === 3;
    const anchored = peopleLinks.people.some(person => person.members.some(member => member.source === 'google-contacts'));
    migratedPeopleLinks = { ...value, schemaVersion: workspace ? 3 : anchored ? 2 : 1, people: peopleLinks.people,
      inputs: workspace ? linkReviewEvidence : anchored ? {
        contactsInputDigest: changedSheetReview || translatedLegacy ? snapshot.inputDigest : originalPeopleLinks.contactsInputDigest,
        gmailInputDigest: peopleLinks.gmailInputDigest, sheetIdentityFingerprint: snapshot.sheet.identityFingerprint
      } : undefined, ...(workspace ? { rejections: peopleLinks.rejections } : {}) };
  }
  const { graph: graphMuse, overlap: nativeOverlap } = mergeNativeMeta(muse, nativeMeta, { photoLinks, selfLinks, peopleLinks });
  for (const folder of options.closePortraitFolders ?? []) {
    const fill = readClosePortraitAssets(folder);
    if (fill.google) googlePhotos = mergeGooglePortraitFill(googlePhotos, fill.google);
    if (fill.groupme.size) {
      const captures = graphMuse.filter(source => source.source === 'groupme');
      const primary = captures.find(source => source.avatarPhotos) ?? captures[0];
      requireValue(primary, 'A GroupMe portrait fill needs a saved GroupMe source.');
      const additions = [...fill.groupme].filter(([id]) => captures.every(source => !source.avatarPhotos?.has(id)));
      primary.avatarPhotos = new Map([...primary.avatarPhotos ?? [], ...additions]);
    }
  }
  const sources = dashboardSources({ snapshot, observations, whatsapp, muse, nativeMeta, photoRounds: photoRounds.map(round => round.photos),
    gmail, googlePhotos });
  return { folder, bytes, snapshot, observations, whatsapp, muse, reviewedMuse, nativeMeta, graphMuse, nativeOverlap, people, photoRounds, photos, photoLinks, photoLinkRecords,
    selfLinks, gmail, gmailComparison, gmailNames, peopleLinks, originalPeopleLinks, googlePhotos, sources, timeZone, googlePeopleFile, sheetFile, sheetAliases,
    reviewedSheetBytes, reviewedSnapshot, sheetReviewReceipt: sheetReview?.receipt, migratedPeopleLinks,
    memberLinks, originalMemberLinks, migratedMemberLinks, participantIdentities, tagCatalogue, tagProposals, linkReviewEvidence,
    changedSheetReview, translatedLegacy, criticalFieldExclusions, retainsMemberAddress: sheetReview?.retainsMemberAddress };
}

function reviewedMuseOptions(options: ContactImportOptions, inputs: Pick<ReturnType<typeof readContactImport>, 'reviewedMuse' | 'muse'>): ContactImportOptions {
  const prior = new Map(inputs.reviewedMuse.map((source, i) => [source.source, options.reviewedMuseFiles[i]]));
  // Current files can repeat a snapshot, so each file is matched to its own source rather than to a deduplicated position.
  const sourceOf = (file: string) => inputs.muse.length === (options.museFiles ?? []).length ?
    inputs.muse[(options.museFiles ?? []).indexOf(file)].source : readMuseRecency(path.resolve(file), 'private').source;
  return { ...options, museFiles: (options.museFiles ?? []).map(file => prior.get(sourceOf(file)) ?? file),
    reviewedMuseFiles: undefined };
}

function packedPeopleReview(people: ReturnType<typeof migrateReviewLinks>) {
  const packed = { ...people, rejections: packReviewRejections(people.rejections) };
  const originalBytes = Buffer.from(JSON.stringify(packed, null, 2) + '\n');
  requireValue(originalBytes.length <= MAX_STABLE_PEOPLE_LINK_BYTES, 'The upgraded link file exceeds the local people-links limit.');
  return { packed, value: { ...validatePeopleLinks(packed, 'private'), originalBytes, inputDigest: hash(originalBytes) } };
}

function loadContactImport(options: ContactImportOptions): ReturnType<typeof loadReviewedContactImport> {
  if (!options.sheetFile) return loadReviewedContactImport(options);
  const supplied = options.peopleLinksValue ?? (options.peopleLinksFile && readPeopleLinks(options.peopleLinksFile, 'private'));
  if (!supplied || supplied.stableReview ||
    (supplied.reviewEvidenceDigest ? !options.reviewedMuseFiles?.length :
      !supplied.people.some(person => person.members.some(member => 'reportedChatId' in member)))) {
    return loadReviewedContactImport(options);
  }
  if (!supplied.reviewEvidenceDigest) {
    const validated = readContactImport({ ...options, peopleLinksValue: supplied });
    const { packed, value } = packedPeopleReview({
      schemaVersion: 4, dataClass: 'private', kind: 'owner-confirmed-people-links',
      confirmedAt: supplied.confirmedAt, people: validated.peopleLinks.people.map(person => ({ ...person, carriedLegacy: true })),
      rejections: validated.peopleLinks.rejections ?? []
    });
    const imported = loadReviewedContactImport({ ...options, peopleLinksValue: value });
    return { ...imported, originalPeopleLinks: supplied, migratedPeopleLinks: imported.migratedPeopleLinks ?? packed };
  }
  try {
    return loadReviewedContactImport({ ...options, peopleLinksValue: supplied });
  } catch (error) {
    if (!(error instanceof PeopleReviewEvidenceMismatch)) throw error;
  }
  // A pin that does not match the current inputs must match the retained roster exactly.
  const readMuse = (file: string) => readMuseRecency(path.resolve(file), 'private');
  const baseline = loadReviewedContactImport(reviewedMuseOptions({ ...options, peopleLinksValue: supplied },
    { muse: readMuseRecencyFiles(options.museFiles ?? [], 'private'), reviewedMuse: options.reviewedMuseFiles.map(readMuse) }));
  const evidence = { ...baseline, muse: baseline.graphMuse, collectLinkEvidence: true };
  const before = contactSnapshotGraph({ ...evidence, peopleLinks: null });
  const after = contactSnapshotGraph(evidence);
  const links = { ...supplied, people: [...baseline.peopleLinks.people, ...baseline.heldOwnerPhonePeople] };
  const legacyRejectionKeys = new Map<string, string[]>();
  const { packed, value } = packedPeopleReview(migrateReviewLinks(links, before, after, baseline.mailboxReviewRefs,
    { activeRejections: baseline.peopleLinks.rejections, legacyRejectionKeys }));
  const imported = loadReviewedContactImport({ ...options, peopleLinksValue: value });
  return { ...imported, originalPeopleLinks: supplied, migratedPeopleLinks: imported.migratedPeopleLinks ?? packed,
    legacyRejectionKeys: new Map([...legacyRejectionKeys, ...imported.legacyRejectionKeys]) };
}

function* loadLegacyJournalBaselines(options: ContactImportOptions, current: LoadedContactImport) {
  for (const { options: historical, historicalJournal, historicalPage } of options.reviewedLinkInputs ?? readReviewedLinkInputs(options.reviewedLinkInputsFiles)) {
    yield { baseline: loadContactImport({ ...historical, output: options.output }), historicalJournal, historicalPage };
  }
  const hasLinks = Boolean(options.peopleLinksFile || options.peopleLinksValue);
  const withoutLinks: Pick<ContactImportOptions, 'peopleLinksFile' | 'peopleLinksValue'> = {
    peopleLinksFile: undefined, peopleLinksValue: undefined
  };
  if (hasLinks) yield { baseline: loadContactImport({ ...options, ...withoutLinks }) };
  if (!current.reviewedMuse.length) return;

  const baseline = reviewedMuseOptions(options, current);
  try {
    yield { baseline: loadContactImport(baseline) };
  } catch (error) {
    if (!(error instanceof PeopleReviewEvidenceMismatch)) throw error;
  }
  if (hasLinks) yield { baseline: loadContactImport({ ...baseline, ...withoutLinks }) };
}

function loadReviewedContactImport(options: ContactImportOptions) {
  const imported = readContactImport(options);
  const { sheetReviewReceipt: receipt, peopleLinks, migratedPeopleLinks } = imported;
  const originalPeopleLinks = imported.originalPeopleLinks;
  const migratingPeople = imported.changedSheetReview || imported.translatedLegacy;
  const retainedPhoneAccounts = peopleLinks && imported.reviewedMuse.length ?
    retainedOwnerPhoneAccounts(imported.reviewedMuse, messagesOwnerPhones(imported.observations?.threads)) : undefined;
  const pinnedPhoneAccounts = peopleLinks?.reviewEvidenceDigest ? retainedPhoneAccounts : undefined;
  const reviewAttention: ReviewAttention[] = [];
  const heldOwnerPhonePeople: PeopleLinks['people'] = [];
  let savedPeople: PeopleLinks['people'] | undefined;
  let savedRejections: PeopleLinks['rejections'];
  const legacyRejectionKeys = new Map<string, string[]>();
  let baseline: typeof imported | undefined;
  if (receipt && (migratingPeople || receipt.needsAttention.some(item => item.kind !== 'Legacy alias'))) {
    baseline = readContactImport({ ...options, sheetFile: options.reviewedSheetFile, reviewedSheetFile: undefined,
      peopleLinksFile: migratingPeople ? options.peopleLinksFile : undefined,
      peopleLinksValue: migratingPeople ? options.peopleLinksValue : undefined,
      sheetAliasesFile: imported.translatedLegacy ? options.sheetAliasesFile : undefined,
      friendshipTagCatalogueFile: undefined, friendshipTagProposalsFile: undefined });
    // The original persisted review may already predate Gmail mailbox equivalence.
    contactSnapshotGraph({ ...baseline, muse: baseline.graphMuse,
      mailboxReviewRefs: new Set(baseline.peopleLinks?.mailboxReviewRefs) },
      { retainedPhoneAccounts: pinnedPhoneAccounts, onMailboxConflict: () => {}, onOwnerPhoneConflict: () => {} });
  }
  const mailboxReviewRefs = new Set(peopleLinks?.mailboxReviewRefs ?? []);
  const withoutReview = peopleLinks && contactSnapshotGraph({ ...imported, muse: imported.graphMuse, peopleLinks: null,
    collectLinkEvidence: true, mailboxReviewRefs });
  if (peopleLinks) {
    let resolved = peopleLinks;
    if (peopleLinks.stableReview) {
      const retainsAddress = imported.retainsMemberAddress;
      const { people, rejections, attention, savedPeople: saved, savedRejections: rejected } = stablePeopleReview(peopleLinks, withoutReview,
        sheetContactsBy(imported.snapshot, 'sourceKey'), {
          retainsAddress: retainsAddress && ((key, address) => retainsAddress(key, address, false)),
          reviewedMuse: imported.reviewedMuse, retainedPhoneAccounts
        });
      savedPeople = saved;
      savedRejections = rejected;
      if (imported.reviewedMuse.length && (JSON.stringify(saved) !== JSON.stringify(peopleLinks.people) ||
        JSON.stringify(rejected) !== JSON.stringify(peopleLinks.rejections ?? []))) {
        imported.migratedPeopleLinks = packedPeopleReview({
          schemaVersion: 4, dataClass: 'private', kind: 'owner-confirmed-people-links',
          confirmedAt: peopleLinks.confirmedAt, people: saved, rejections: rejected,
          ...(mailboxReviewRefs.size ? { mailboxReviewRefs: [...mailboxReviewRefs] } : {})
        }).packed;
      }
      reviewAttention.push(...attention);
      resolved = { ...peopleLinks, people, rejections };
      imported.peopleLinks = resolved;
      if (receipt) {
        receipt.carried += people.reduce((count, person) =>
          count + person.members.filter(member => member.source !== 'google-contacts').length, 0) -
          peopleLinks.people.reduce((count, person) =>
            count + person.members.filter(member => member.source !== 'google-contacts').length, 0);
        for (const item of attention) if (item.kind === 'Confirmation') receipt.needsAttention.push({ kind: 'People link', label: item.label });
      }
    }
    const dropped = new Set<typeof peopleLinks.people[number]>();
    const needsAttention = (person: typeof peopleLinks.people[number], showInReview = peopleLinks.stableReview) => {
      if (dropped.has(person)) return;
      dropped.add(person);
      if (showInReview) reviewAttention.push(confirmationConflict(person));
      for (const member of person.members) if (receipt && member.source !== 'google-contacts') {
        receipt.needsAttention.push({ kind: 'People link', label: person.displayName });
        receipt.carried--;
      }
    };
    contactSnapshotGraph({ ...imported, muse: imported.graphMuse, mailboxReviewRefs: new Set(mailboxReviewRefs) }, {
      retainedPhoneAccounts: pinnedPhoneAccounts,
      onSheetConflict: peopleLinks.stableReview || receipt && migratingPeople && migratedPeopleLinks ? needsAttention : undefined,
      onOwnerPhoneConflict: person => {
        heldOwnerPhonePeople.push(person);
        needsAttention(person, true);
      },
      onMailboxConflict: person => {
        needsAttention(person);
        for (const member of person.members) if (member.source !== 'google-contacts') mailboxReviewRefs.add(memberRef(member));
      }
    });
    if (dropped.size) {
      const people = resolved.people.filter(person => !dropped.has(person));
      imported.peopleLinks = { ...resolved, people };
      const anchored = people.some(person => person.members.some(member => member.source === 'google-contacts'));
      if (migratedPeopleLinks) imported.migratedPeopleLinks = { ...migratedPeopleLinks, people,
        ...(migratedPeopleLinks.schemaVersion === 3 && mailboxReviewRefs.size ? { mailboxReviewRefs: [...mailboxReviewRefs] } : {}),
        ...(migratedPeopleLinks.schemaVersion === 2 && !anchored ? { schemaVersion: 1, inputs: undefined } : {}) };
    }
    if (peopleLinks.reviewEvidenceDigest) {
      const old = migratingPeople ? baseline : imported;
      const options = { ...old, muse: old.graphMuse, collectLinkEvidence: true,
        peopleLinks: originalPeopleLinks, mailboxReviewRefs: new Set(originalPeopleLinks.mailboxReviewRefs) };
      const before = contactSnapshotGraph({ ...options, peopleLinks: null });
      const after = contactSnapshotGraph(options,
        { retainedPhoneAccounts: pinnedPhoneAccounts, onMailboxConflict: () => {}, onOwnerPhoneConflict: () => {} });
      const migrated = migrateReviewLinks(originalPeopleLinks, before, after, mailboxReviewRefs,
        { activeRejections: peopleLinks.rejections, legacyRejectionKeys });
      imported.migratedPeopleLinks = packedPeopleReview(migrated).packed;
      savedPeople = migrated.people;
      savedRejections = migrated.rejections;
    }
  }
  return { ...imported, mailboxReviewRefs, savedPeople, savedRejections, reviewAttention, legacyRejectionKeys, heldOwnerPhonePeople,
    sourceGroups: withoutReview ? reviewSourceGroups(withoutReview) : undefined };
}
type LoadedContactImport = ReturnType<typeof loadContactImport>;

export { contactImportArgs, loadContactImport, loadLegacyJournalBaselines, readReviewedLinkInputs };
export type { ContactImportOptions, LoadedContactImport };
