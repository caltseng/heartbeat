import fs from 'node:fs';
import path from 'node:path';
import type { CanonicalPerson, Address } from '../core/types.ts';
import { readObservationBatches, readMuseRecency } from '../links/messages-observations.ts';
import type { ObservationRunBudget } from '../links/messages-observations.ts';
import { dashboardSources, renderTriagePage, renderWorkspace } from './contact-dashboard.ts';
import { readProfilePhotos, readPhotoLinks, readSelfLinks, readPeopleLinks } from '../links/link-files.ts';
import { connectionModel } from './connection-graph.ts';
import { readMessagesMemberLinks } from '../links/messages-member-links.ts';
import { readParticipantIdentities, correlateParticipantIdentities } from '../links/messages-participant-identities.ts';
import { messagesMemberCandidates } from '../links/messages-members.ts';
import { projectGooglePeople, identityCandidates, namingCoverage } from './preview-identities.ts';
import { readGmailMetadata, readGmailNames } from '../sources/gmail-metadata.ts';
import { readGooglePhotos } from '../sources/google-photos.ts';
import { projectPreviewSheet, projectSheetAliases, validateSheetReviewBinding } from './preview-sheet.ts';
import { hash, instant, requireValue, publish, publishText, runCLI, flagPairs, errorCode, readPrivateFile, decodeUTF8, decodeJSON, manualOutputLocation } from '../core/lib.ts';
import { normalized } from '../core/identity.ts';
import { readFriendshipTagCatalogue, readFriendshipTagProposals } from './friendship-tag-panel.ts';
import { isTimeZone } from '../core/period.ts';

interface PreviewContact {
  personId: string;
  sourceKey: string;
  id: string;
  idKind: 'local' | 'provider';
  displayName: string | null;
  addresses: Address[];
  // Set when the owner filed the contact under a "Business" label, or saved it with a company and no person's name.
  business?: 'label' | 'company';
  sheet?: { fields: Record<string, unknown>; householdReview: string | null; householdId: string | null;
    householdStatus: 'blank' | 'unrecognized' | 'explicit'; friendshipTags: string[] };
}
interface ContactSnapshot {
  schemaVersion: 1;
  dataClass: 'private' | 'synthetic';
  source: 'google-contacts' | 'google-sheets';
  connector: 'google-contacts-csv-snapshot-v1' | 'google-people-connections-snapshot-v1' | 'google-sheets-contacts-snapshot-v1';
  inputDigest: string;
  namespace: string;
  importedAt: string;
  exportedAt?: string | null;
  contacts: PreviewContact[];
  ignoredRows: number;
  sheet?: { spreadsheetId: string; selectedTab: string; retrievedAt: string | null; asOf: string | null;
    households: Record<string, { label: string; people: string[] }>; identityFingerprint: string; friendshipTagsColumn: boolean };
}
const allowedColumn = (name: string) => /^(Name|Given Name|Additional Name|Family Name|First Name|Middle Name|Last Name|E-mail \d+ - Value|Email \d+ - Value|Phone \d+ - Value|Labels|Group Membership|Organization Name|Organization 1 - Name)$/.test(name);
// Label and company text is read only to decide whether a contact is a business; neither is kept.
const BUSINESS_LABEL = /^(\*\s*)?business(es)?$/i;

function projectGoogleCSV(bytes: Buffer, dataClass: ContactSnapshot['dataClass'],
  importedAt = new Date().toISOString(), exportedAt: string | null = null,
  options: { preserveRows?: boolean } = {}): ContactSnapshot {
  const exportTime = exportedAt === null ? null : instant(exportedAt, 'contacts export time');
  requireValue(bytes.length <= 10 * 1024 * 1024, 'Contact CSV exceeds the bounded 10 MB import limit.');
  const inputDigest = hash(bytes), namespace = `csv-export:${inputDigest}`;
  const content = decodeUTF8(bytes, 'Contact CSV');
  let headers: string[] = [], selected = new Map<string, string>(), cell = '', column = 0, row = 1;
  let quoted = false, closedQuote = false, started = false, ignoreLF = false, rowStarted = false, ignoredRows = 0;
  const contacts: PreviewContact[] = [];
  const retain = () => row === 1 || allowedColumn(headers[column] ?? '');
  const pushCell = () => {
    if (row === 1) headers.push(cell.trim());
    else if (retain()) selected.set(headers[column], cell.trim());
    column++; cell = ''; closedQuote = false; started = false;
  };
  const pushRow = () => {
    pushCell();
    requireValue(row <= 5001, 'Contact CSV exceeds the bounded 5,000-row import limit.');
    if (row === 1) {
      requireValue(new Set(headers).size === headers.length && headers.some(allowedColumn),
        'CSV needs distinct supported Google Contacts headers.');
    } else if (rowStarted) {
      requireValue(column === headers.length, 'Contact CSV has an inconsistent row width.');
      const personName = selected.get('Name') || [
        selected.get('Given Name') || selected.get('First Name'),
        selected.get('Additional Name') || selected.get('Middle Name'),
        selected.get('Family Name') || selected.get('Last Name')
      ].filter(Boolean).join(' ') || null;
      const company = selected.get('Organization Name') || selected.get('Organization 1 - Name') || null;
      const labelled = (selected.get('Labels') || selected.get('Group Membership') || '').split(/\s+:::\s+/)
        .some(label => BUSINESS_LABEL.test(label.trim()));
      const business = labelled ? 'label' : !personName && company ? 'company' : null;
      const displayName = personName ?? (business ? company : null);
      const addresses: Address[] = [];
      for (const [header, value] of selected) {
        if (!value || !/^(E-mail|Email|Phone) \d+ - Value$/.test(header)) continue;
        for (const address of value.split(/\s+:::\s+/)) {
          if (address.trim()) addresses.push({ type: header.startsWith('Phone') ? 'phone' : 'email', value: address.trim() });
        }
      }
      if (displayName || addresses.length || options.preserveRows) {
        const id = `csv-row:${row}`, sourceKey = JSON.stringify(['google-contacts', namespace, 'identity', id]);
        contacts.push({ id, idKind: 'local', sourceKey, personId: `person-${hash(sourceKey)}`, displayName,
          addresses: [...new Map(addresses.map(a => [JSON.stringify(a), a])).values()], ...(business ? { business } : {}) });
      } else ignoredRows++;
    }
    row++; column = 0; selected = new Map(); rowStarted = false;
  };
  for (let index = 0; index < content.length; index++) {
    const char = content[index];
    if (ignoreLF) { ignoreLF = false; if (char === '\n') continue; }
    if (quoted) {
      if (char === '"') {
        if (content[index + 1] === '"') { if (retain()) cell += '"'; index++; }
        else { quoted = false; closedQuote = true; }
      } else if (retain()) cell += char;
      continue;
    }
    if (char === ',') { pushCell(); rowStarted = true; continue; }
    if (char === '\r' || char === '\n') { pushRow(); ignoreLF = char === '\r'; continue; }
    requireValue(!closedQuote, 'Unexpected characters after a quoted CSV field.');
    if (char === '"') {
      requireValue(!started, 'Unexpected quote in contact CSV.');
      quoted = true;
    } else if (retain()) cell += char;
    started = true; rowStarted = true;
  }
  requireValue(!quoted, 'Unterminated quoted field in contact CSV.');
  if (rowStarted || column > 0 || closedQuote || cell.length) pushRow();
  requireValue(headers.length > 0, 'Contact CSV is empty.');
  return { schemaVersion: 1, dataClass, source: 'google-contacts', connector: 'google-contacts-csv-snapshot-v1',
    inputDigest, namespace, importedAt: instant(importedAt, 'importedAt'), exportedAt: exportTime, contacts, ignoredRows };
}

function contactSuggestions(snapshot: ContactSnapshot): { evidence: string; people: string[] }[] {
  const matches = new Map<string, Set<string>>();
  for (const contact of snapshot.contacts) {
    for (const address of contact.addresses) {
      const value = normalized(address.type, address.value);
      if (!value) continue;
      const key = `${address.type}:${value}`;
      if (!matches.has(key)) matches.set(key, new Set());
      matches.get(key).add(contact.personId);
    }
  }
  return [...matches].filter(([, people]) => people.size > 1)
    .map(([evidence, people]) => ({ evidence, people: [...people].sort() }));
}

interface ContactImportOptions {
  input?: string;
  output: string;
  observationsFile?: string | string[];
  messagesRunBudget?: ObservationRunBudget;
  museFiles?: string[];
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

function parseBudget(value: string | undefined, label: string) {
  requireValue(value !== undefined && /^\d+$/.test(value), `${label} must be a positive finite integer.`);
  const parsed = Number(value);
  requireValue(Number.isSafeInteger(parsed) && parsed > 0, `${label} must be a positive finite integer.`);
  return parsed;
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
  const { input, output, observationsFile, messagesRunBudget, museFiles = [], photosFile, timeZone, photoLinksFile, selfLinksFile,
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
  const people: Record<string, CanonicalPerson> = Object.fromEntries(snapshot.contacts.map(c => [c.personId, { mergedInto: null }]));
  const { photoRounds, photos, photoLinks, photoLinkRecords } = loadPhotoRounds(photosFile, photoLinksFile);
  const selfLinks = selfLinksFile === undefined ? null : readSelfLinks(selfLinksFile, 'private');
  requireValue(selfLinks === null || selfLinks.ownerName !== undefined || muse.some(source => source.inputDigest === selfLinks.museInputDigest),
    'Self links were confirmed against a different Muse snapshot.');
  const gmail = gmailFile === undefined ? null : readGmailMetadata(path.resolve(gmailFile), 'private');
  const gmailNames = gmailNamesFile === undefined ? null : readGmailNames(path.resolve(gmailNamesFile), 'private');
  let peopleLinks = peopleLinksFile === undefined ? null : readPeopleLinks(peopleLinksFile, 'private');
  let migratedPeopleLinks: object | null = null;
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
    requireValue(peopleLinks.contactsInputDigest === snapshot.inputDigest && peopleLinks.gmailInputDigest === gmail?.inputDigest,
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
  const sources = dashboardSources({ snapshot, observations, muse, photoRounds: photoRounds.map(round => round.photos),
    gmail, googlePhotos });
  return { folder, bytes, snapshot, observations, muse, people, photoRounds, photos, photoLinks, photoLinkRecords,
    selfLinks, gmail, gmailNames, peopleLinks, googlePhotos, sources, timeZone, googlePeopleFile, sheetFile, sheetAliases,
    reviewedSheetBytes, reviewedSnapshot, migratedPeopleLinks, memberLinks, participantIdentities, tagCatalogue, tagProposals };
}
type LoadedContactImport = ReturnType<typeof loadContactImport>;
const identitiesFile = (index: number) => `messages-identities-${index + 1}.original.json`;

function prepareContactPreview(imported: LoadedContactImport) {
  const { snapshot, observations, muse, photos, timeZone, photoLinks, selfLinks, gmail, peopleLinks,
    googlePhotos, sources, gmailNames, memberLinks, participantIdentities, tagCatalogue, tagProposals } = imported;
  const graph = connectionModel({ observations, muse, photos, timeZone: timeZone ?? null, photoLinks, selfLinks, gmail,
    peopleLinks, contacts: snapshot.contacts, googlePhotos, gmailNames, memberLinks, participantIdentities });
  const memberCandidates = observations ? messagesMemberCandidates(snapshot, observations, participantIdentities) : null;
  const candidateLinks = identityCandidates(snapshot, gmail, peopleLinks, selfLinks?.ownerAddresses, graph);
  const coverage = namingCoverage(snapshot, graph, candidateLinks,
    sources.map(source => source.source === 'email' ? 'gmail' : source.source === 'text-messages' ? 'messages' : source.source));
  const pages = renderWorkspace({ snapshot, observations, suggestions: contactSuggestions(snapshot), muse, photos,
    timeZone: timeZone ?? null, photoLinks, selfLinks, gmail, peopleLinks, googlePhotos, sources, coverage, gmailNames,
    graph });
  const html = pages.dashboard;
  const triageHtml = renderTriagePage({ snapshot, observations, graph, sources, timeZone: timeZone ?? null,
    friendshipTagCatalogue: tagCatalogue?.tags ?? null,
      friendshipTagRelationships: tagCatalogue?.relationships ?? null,
    friendshipTagProposals: tagProposals?.value ?? null });
  // Every workspace page is published together; triage.html exists only with a selected Sheet.
  const pageFiles: [string, string][] = [['dashboard.html', html], ['people.html', pages.people],
    ['activity.html', pages.activity], ['sources.html', pages.sources], ...(triageHtml ? [['triage.html', triageHtml] as [string, string]] : [])];
  const byFile = new Map<string, NonNullable<typeof photos>['photos'][number]>();
  for (const photo of photos?.photos ?? []) {
    if (!html.includes(`data-photo="${photo.file}"`)) continue;
    requireValue(!byFile.has(photo.file) || byFile.get(photo.file).digest === photo.digest,
      'Photo rounds contain different images with the same saved filename.');
    byFile.set(photo.file, photo);
  }
  const linkedFacebookPhotos = [...byFile.values()];
  const linkedGooglePhotos = [...new Map((googlePhotos?.connections ?? []).flatMap(connection =>
    connection.photo && html.includes(`"photo":"${connection.photo.file}"`) ? [[connection.photo.file, connection.photo] as const] : [])).values()];
  const linkedPhotos = [...linkedFacebookPhotos, ...linkedGooglePhotos];
  return { ...imported, graph, candidateLinks, memberCandidates, coverage, html, triageHtml, pageFiles, linkedFacebookPhotos, linkedGooglePhotos, linkedPhotos };
}
type ContactPreview = ReturnType<typeof prepareContactPreview>;

function contactImportManifest(preview: ContactPreview) {
  const { snapshot, observations, muse, photos, photoLinks, photoLinkRecords, photoRounds, selfLinks, gmail,
    gmailNames, graph, peopleLinks, googlePhotos, sources, coverage, linkedFacebookPhotos, linkedGooglePhotos } = preview;
  return { schemaVersion: 1, dataClass: 'private',
      source: snapshot.source, connector: snapshot.connector, inputDigest: snapshot.inputDigest, importedAt: snapshot.importedAt,
      exportedAt: snapshot.exportedAt, sources, namingCoverage: coverage,
      ...(snapshot.sheet ? { sheet: snapshot.sheet } : {}),
      ...(preview.tagCatalogue ? { friendshipTagCatalogue: { file: 'friendship-tag-catalogue.original.json',
        inputDigest: preview.tagCatalogue.inputDigest, labels: preview.tagCatalogue.tags.length,
        relationships: preview.tagCatalogue.relationships.length,
        rule: 'owner-saved labels are offered as reusable choices only; they never tag a contact, create a draft or enter identity evidence; ' +
          'relationships only derive inherited parent tags on each build and are never written' } } : {}),
      ...(preview.tagProposals ? { friendshipTagProposals: { file: 'friendship-tag-proposals.original.json',
        inputDigest: preview.tagProposals.inputDigest, offered: preview.tagProposals.proposals.length, stale: preview.tagProposals.stale,
        rule: 'owner-prepared proposals are review prompts only; nothing is drafted or written until the owner accepts one in the dashboard' } } : {}),
      ...(preview.sheetAliases ? { sheetAliases: { file: 'sheet-aliases.original.json',
        inputDigest: preview.sheetAliases.inputDigest, legacyContactsInputDigest: preview.sheetAliases.legacyContactsInputDigest,
        sheetInputDigest: snapshot.inputDigest, reviewedInputDigest: preview.sheetAliases.reviewedInputDigest,
        sheetIdentityFingerprint: snapshot.sheet.identityFingerprint,
        migratedFile: preview.sheetAliases.migrated ? 'sheet-aliases.json' : null,
        bindings: preview.sheetAliases.bindings.size } } : {}),
      ...(preview.reviewedSnapshot ? { reviewMigration: { file: 'reviewed-sheet.original.json',
        inputDigest: preview.reviewedSnapshot.inputDigest, identityFingerprint: preview.reviewedSnapshot.sheet.identityFingerprint,
        peopleLinksFile: preview.migratedPeopleLinks ? 'people-links.json' : null } } : {}),
      contactsFile: 'contacts.json', peopleFile: 'people.json', dashboardFile: 'dashboard.html',
      triageFile: preview.triageHtml ? 'triage.html' : null, pageFiles: preview.pageFiles.map(([file]) => file),
      observations: observations ? { file: observations.batches.length === 1 ? observations.batches[0].file : null,
        inputDigest: observations.inputDigest, retrievedAt: observations.retrievedAt, period: observations.period,
        records: observations.messages.length, coverage: 'partial', sourceCoverage: observations.coverage ?? null,
        batches: observations.batches.map(({ originalBytes, ...batch }) => batch),
        ...(observations.runBudget ? { runBudget: observations.runBudget } : {}),
        ...(observations.sourceProvenance ? { sourceProvenance: observations.sourceProvenance } : {}),
        ...(observations.sourceGroups ? { sourceGroups: observations.sourceGroups } : {}),
        directTexts: { linked: graph.chats.filter(chat => chat.platform === 'messages' && chat.kind === 'one-to-one').length,
          unlinked: graph.chats.filter(chat => chat.platform === 'messages' && chat.kind === 'text').length,
          rule: 'a one-to-one conversation links only when its one captured non-owner participant number resolves exactly to one named saved contact; others stay hidden' },
        groupMembers: graph.messagesGroupMembers ? { ...graph.messagesGroupMembers,
          candidatesFile: preview.memberCandidates ? 'messages-member-candidates.json' : null,
          rule: 'an observed group participant links only when its numbers resolve exactly to one named saved contact that no other participant of that group resolves to, or through an owner-reviewed snapshot-scoped binding to a Sheet Contact ID; membership is current as of the snapshot and never implies direct interaction, historical membership or dated activity' } : null } : null,
      ownerConfirmedMessagesMembers: preview.memberLinks ? { file: 'messages-member-links.original.json',
        inputDigest: preview.memberLinks.inputDigest, confirmedAt: preview.memberLinks.confirmedAt,
        bindings: preview.memberLinks.bindings.length } : null,
      messagesParticipantIdentities: preview.participantIdentities ? {
        files: preview.participantIdentities.files.map((file, index) => ({ file: identitiesFile(index), inputDigest: file.inputDigest,
          runId: file.runId, asOf: file.asOf, retrievedAt: file.retrievedAt, entries: file.entries.length })),
        correlated: preview.participantIdentities.entries.length,
        directLinkedByReview: graph.messagesDirectIdentities?.linkedByReview ?? 0,
        rule: 'a correlated Details name is identity evidence for one participant slot of a retained conversation in its run; it never titles a chat, dates a message or links on its own: only an owner-reviewed details-name binding of a direct conversation with one non-owner participant links it to a Sheet contact, after exact numbers' } : null,
      museSources: muse.map(source => ({ source: source.source, file: `muse-${source.source}.original.json`,
        inputDigest: source.inputDigest, retrievedAt: source.retrievedAt, records: source.records.length, coverage: 'partial',
        evidenceKind: source.nativeEvidence?.kind ?? 'muse-reported-chat-recency', schemaVersion: source.nativeEvidence?.schemaVersion ?? 1 })),
      profilePhotos: photos ? { inputDigest: photos.inputDigest, saved: photos.photos.length, linked: linkedFacebookPhotos.length,
        directory: linkedFacebookPhotos.length ? 'photos' : null,
        linkRule: photoLinks ? 'exact Facebook profile reference, or owner-confirmed name pairing for listed participant slots'
          : 'exact Facebook profile reference only',
        ownerConfirmedLinks: photoLinks ? { file: photoLinkRecords.length === 1 ? photoLinkRecords[0].file : null,
          inputDigest: photoLinkRecords.length === 1 ? photoLinkRecords[0].inputDigest : hash(JSON.stringify(photoLinkRecords.map(record => record.inputDigest))),
          confirmedAt: photoLinkRecords.map(record => record.confirmedAt).sort().at(-1), links: photoLinks.size } : null,
        rounds: photoRounds.map(round => ({ inputDigest: round.photos.inputDigest, retrievedAt: round.photos.retrievedAt,
          observedAt: round.photos.observedAt,
          saved: round.photos.photos.length, ownerConfirmedLinks: photoLinkRecords.find(record => record.file === round.linksFile) ?? null })) } : null,
      googlePhotos: googlePhotos ? { inputDigest: googlePhotos.inputDigest, observedAt: googlePhotos.observedAt,
        retrievedAt: googlePhotos.retrievedAt,
        connections: googlePhotos.connections.length, saved: googlePhotos.saved, skippedDefault: googlePhotos.skippedDefault,
        eligibleConnections: googlePhotos.connections.filter(connection => connection.photo !== null).length,
        linked: linkedGooglePhotos.length, directory: linkedGooglePhotos.length ? 'photos' : null,
        assets: linkedGooglePhotos.map(photo => ({ file: photo.file, sha256: photo.digest })),
        linkRule: 'unique exact normalized email/phone from the same connection only; CONTACT before PROFILE; no default photos; Facebook wins; ambiguous evidence stays unattached',
        coverage: 'partial' } : null,
      ownerConfirmedSelf: selfLinks ? { file: 'self-links.original.json', inputDigest: selfLinks.inputDigest,
        museInputDigest: selfLinks.museInputDigest ?? null, confirmedAt: selfLinks.confirmedAt,
        slots: selfLinks.ownerName === undefined ? selfLinks.size : null,
        rule: selfLinks.ownerName === undefined ? 'listed participant slots are the owner and are omitted from the graph'
          : 'every participant with exactly the owner\'s normalized name is the owner and is omitted from the graph',
        sameNamePeople: selfLinks.sameNamePeople ? { separateNames: selfLinks.separateNames.length,
          rule: 'chat entries with exactly the same normalized name are one person unless listed as separate; namesakes in one chat stay separate' } : null,
        sameAs: selfLinks.sameAs?.length ? { names: selfLinks.sameAs.length,
          rule: 'each listed name is the named person, joined only where entries show no different profiles, photos or shared chat' } : null,
        hiddenNames: selfLinks.hiddenNames?.length ? { names: selfLinks.hiddenNames.length,
          rule: 'people with these names stay in the data but start hidden from the chart' } : null,
        categories: selfLinks.businessNames?.length || selfLinks.personNames?.length ? { businessNames: selfLinks.businessNames?.length ?? 0,
          personNames: selfLinks.personNames?.length ?? 0,
          rule: 'listed names or addresses are businesses or people; a Google Contacts business label still decides first' } : null } : null,
      businessContacts: { label: snapshot.contacts.filter(c => c.business === 'label').length,
        companyOnly: snapshot.contacts.filter(c => c.business === 'company').length,
        rule: 'a contact under a "Business" label, or saved with a company and no person\'s name, is a business; label and company text are not kept, except a company-only contact is named by its company' },
      gmail: gmail ? { file: 'gmail.original.json', inputDigest: gmail.inputDigest, records: gmail.observations.length,
        retrievedAt: gmail.retrievedAt, asOf: gmail.asOf,
        ...(gmail.nativeProvenance ? { nativeEvidence: { ...gmail.nativeProvenance,
          selectedProviderMessageIds: gmail.observations.map(row => row.providerMessageId).filter((id): id is string => id !== undefined) } } : {}),
        coverage: gmail.coverage.completeness,
        rule: 'only addresses in owner-confirmed sent messages are shown; received-only addresses are counted, not shown; an address saved under exactly one contact name takes that name, and an address saved under the owner\'s name is the owner' } : null,
      gmailNames: gmailNames ? { file: 'gmail-names.original.json', inputDigest: gmailNames.inputDigest,
        ...graph.gmailNames,
        rule: 'one consistent nonblank Gmail header name labels an otherwise unnamed correspondent; Contacts names win, conflicts and empty names retain addresses; never merge by Gmail display name' } : null,
      ownerConfirmedPeople: peopleLinks ? { file: 'people-links.original.json', inputDigest: peopleLinks.inputDigest,
        confirmedAt: peopleLinks.confirmedAt, people: peopleLinks.people.length,
        rule: 'listed entries are joined into one person only as the owner confirmed' } : null,
      coverage: 'partial', ignoredRows: snapshot.ignoredRows,
      limitations: ['Provided export snapshot only; export scope/time are not independently verified.',
        snapshot.sheet ? 'Selected Sheet Contact IDs are stable within this Sheet; this is an offline snapshot, not live synchronization.' :
        snapshot.connector === 'google-contacts-csv-snapshot-v1' ?
          'CSV lacks provider IDs; row IDs are bound to these exact bytes, not cross-export sync keys.' :
          'Saved People resource names are retained; snapshot coverage is partial, not live sync.',
        'Contacts do not establish activity; matching evidence remains unresolved.',
        'Muse sources are supplemental recency snapshots, not native enumeration or canonical interaction events.',
        'Existing private importer and graph guards unchanged.'] };
}

function publishContactPreview(preview: ContactPreview) {
  const { folder, bytes, snapshot, observations, muse, people, photoRounds, selfLinks, gmail, gmailNames, peopleLinks,
    googlePeopleFile, sheetFile, sheetAliases, candidateLinks, linkedPhotos } = preview;
  const staging = path.join(folder, '.staging');
  fs.mkdirSync(staging);
  let published = false;
  try {
    fs.writeFileSync(path.join(staging, sheetFile === undefined && googlePeopleFile === undefined ? 'contacts.original.csv' : 'contacts.original.json'),
      bytes, { flag: 'wx', mode: 0o600 });
    for (const batch of observations?.batches ?? []) fs.writeFileSync(path.join(staging, batch.file), batch.originalBytes, { flag: 'wx', mode: 0o600 });
    for (const source of muse) fs.writeFileSync(path.join(staging, `muse-${source.source}.original.json`), source.originalBytes, { flag: 'wx', mode: 0o600 });
    for (const round of photoRounds) {
      if (round.links) fs.writeFileSync(path.join(staging, round.linksFile), round.links.originalBytes, { flag: 'wx', mode: 0o600 });
    }
    if (selfLinks) fs.writeFileSync(path.join(staging, 'self-links.original.json'), selfLinks.originalBytes, { flag: 'wx', mode: 0o600 });
    if (gmail) fs.writeFileSync(path.join(staging, 'gmail.original.json'), gmail.originalBytes, { flag: 'wx', mode: 0o600 });
    if (gmailNames) fs.writeFileSync(path.join(staging, 'gmail-names.original.json'), gmailNames.originalBytes, { flag: 'wx', mode: 0o600 });
    if (peopleLinks) fs.writeFileSync(path.join(staging, 'people-links.original.json'), peopleLinks.originalBytes, { flag: 'wx', mode: 0o600 });
    if (sheetAliases) fs.writeFileSync(path.join(staging, 'sheet-aliases.original.json'), sheetAliases.originalBytes, { flag: 'wx', mode: 0o600 });
    if (preview.memberLinks) fs.writeFileSync(path.join(staging, 'messages-member-links.original.json'),
      preview.memberLinks.originalBytes, { flag: 'wx', mode: 0o600 });
    for (const [index, file] of (preview.participantIdentities?.files ?? []).entries()) {
      fs.writeFileSync(path.join(staging, identitiesFile(index)), file.originalBytes, { flag: 'wx', mode: 0o600 });
    }
    if (sheetAliases?.migrated) publish(path.join(staging, 'sheet-aliases.json'), sheetAliases.migrated);
    if (preview.migratedPeopleLinks) publish(path.join(staging, 'people-links.json'), preview.migratedPeopleLinks);
    if (preview.tagCatalogue) fs.writeFileSync(path.join(staging, 'friendship-tag-catalogue.original.json'),
      preview.tagCatalogue.originalBytes, { flag: 'wx', mode: 0o600 });
    if (preview.tagProposals) fs.writeFileSync(path.join(staging, 'friendship-tag-proposals.original.json'),
      preview.tagProposals.originalBytes, { flag: 'wx', mode: 0o600 });
    if (preview.reviewedSheetBytes) fs.writeFileSync(path.join(staging, 'reviewed-sheet.original.json'),
      preview.reviewedSheetBytes, { flag: 'wx', mode: 0o600 });
    if (linkedPhotos.length) {
      fs.mkdirSync(path.join(staging, 'photos'));
      for (const photo of linkedPhotos) fs.writeFileSync(path.join(staging, 'photos', photo.file), photo.bytes, { flag: 'wx', mode: 0o600 });
    }
    publish(path.join(staging, 'contacts.json'), snapshot);
    publish(path.join(staging, 'people.json'), { schemaVersion: 1, dataClass: 'private', people,
      ...(snapshot.sheet ? { households: snapshot.sheet.households } : {}) });
    for (const [file, page] of preview.pageFiles) publishText(path.join(staging, file), page);
    publish(path.join(staging, 'candidate-links.json'), candidateLinks);
    if (preview.memberCandidates) publish(path.join(staging, 'messages-member-candidates.json'), preview.memberCandidates);
    publish(path.join(staging, 'contact-import.json'), contactImportManifest(preview));
    fs.renameSync(staging, path.join(folder, 'preview'));
    published = true;
    return { file: path.join(folder, 'preview', 'dashboard.html'), contacts: snapshot.contacts.length, exitCode: 2 };
  } finally {
    if (!published && fs.existsSync(staging)) {
      const photoDir = path.join(staging, 'photos');
      if (fs.existsSync(photoDir)) {
        for (const photo of linkedPhotos) {
          const file = path.join(photoDir, photo.file);
          if (fs.existsSync(file)) fs.unlinkSync(file);
        }
        fs.rmdirSync(photoDir);
      }
      for (const name of ['contacts.original.csv', ...(observations?.batches ?? []).map(batch => batch.file), 'muse-messenger.original.json', 'muse-instagram.original.json',
              ...photoRounds.filter(round => round.links !== null).map(round => round.linksFile),
              'self-links.original.json', 'gmail.original.json', 'gmail-names.original.json', 'people-links.original.json',
              'contacts.original.json', 'sheet-aliases.original.json', 'sheet-aliases.json', 'people-links.json',
              'reviewed-sheet.original.json', 'messages-member-links.original.json', 'friendship-tag-catalogue.original.json', 'friendship-tag-proposals.original.json', 'messages-member-candidates.json',
              ...(preview.participantIdentities?.files ?? []).map((_, index) => identitiesFile(index)),
              'candidate-links.json', 'contacts.json', 'people.json', ...preview.pageFiles.map(([file]) => file), 'contact-import.json']) {
        const file = path.join(staging, name);
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }
      fs.rmdirSync(staging);
    }
  }
}

function importContactCSV(options: ContactImportOptions) {
  return publishContactPreview(prepareContactPreview(loadContactImport(options)));
}

export function main() {
  return runCLI(() => {
    const { flags, lists } = flagPairs(process.argv.slice(2), ['--input', '--output', '--observations', '--muse', '--photos', '--photo-links', '--self-links', '--gmail', '--people-links',
      '--time-zone', '--google-photos', '--contacts-exported-at', '--google-people', '--gmail-names', '--sheet',
      '--sheet-aliases', '--reviewed-sheet', '--messages-member-links', '--messages-identities', '--friendship-tag-catalogue',
      '--friendship-tag-proposals', '--messages-batch-budget', '--messages-thread-budget', '--messages-observation-budget'],
    { repeatable: ['--muse', '--observations', '--messages-identities', '--photos', '--photo-links'],
      pairs: 'Expected input/output argument pairs.', invalid: 'Invalid preview arguments.' });
    const museFiles = lists.get('--muse'), observationFiles = lists.get('--observations'), photoFiles = lists.get('--photos'),
      linkFiles = lists.get('--photo-links'), identityFiles = lists.get('--messages-identities');
    const budgetFlags = ['--messages-batch-budget', '--messages-thread-budget', '--messages-observation-budget']
      .map(flag => flags.get(flag));
    requireValue(budgetFlags.every(value => value === undefined) || budgetFlags.every(value => value !== undefined),
      'Provide all three explicit Messages run-budget values or none.');
    const messagesRunBudget = budgetFlags.every(value => value !== undefined) ? {
      batches: parseBudget(budgetFlags[0], 'Messages batch budget'),
      threads: parseBudget(budgetFlags[1], 'Messages thread budget'),
      observations: parseBudget(budgetFlags[2], 'Messages observation budget')
    } : undefined;
    requireValue((flags.has('--input') || flags.has('--google-people') || flags.has('--sheet')) && flags.has('--output'),
      'Usage: contacts:csv (--sheet <selected-sheet.json> | --input <owner-provided.csv> | --google-people <saved-connections.json>) --output <fresh-local-directory> [--contacts-exported-at <instant>] [--observations <saved-metadata-batch.json>]... [--messages-batch-budget <n> --messages-thread-budget <n> --messages-observation-budget <n>] [--muse <saved-recency.json>] [--photos <profile-photos.json> --photo-links <owner-confirmed-links.json>]... [--google-photos <google-photos.json>] [--self-links <owner-confirmed-self.json>] [--gmail <saved-gmail-metadata.json>] [--gmail-names <saved-header-names.json>] [--people-links <owner-confirmed-people.json>] [--messages-member-links <owner-confirmed-member-links.json>] [--messages-identities <saved-participant-identities.json>]... [--friendship-tag-catalogue <reusable-tag-labels.json>] [--friendship-tag-proposals <owner-prepared-proposals.json>] [--time-zone <IANA zone>]');
    const result = importContactCSV({ input: flags.get('--input'), output: flags.get('--output'),
      observationsFile: observationFiles.length ? observationFiles : undefined, messagesRunBudget, museFiles, photosFile: photoFiles,
      timeZone: flags.get('--time-zone'), photoLinksFile: linkFiles, selfLinksFile: flags.get('--self-links'),
      gmailFile: flags.get('--gmail'), peopleLinksFile: flags.get('--people-links'),
      googlePhotosFile: flags.get('--google-photos'), contactsExportedAt: flags.get('--contacts-exported-at'),
      googlePeopleFile: flags.get('--google-people'), gmailNamesFile: flags.get('--gmail-names'), sheetFile: flags.get('--sheet'),
      sheetAliasesFile: flags.get('--sheet-aliases'), reviewedSheetFile: flags.get('--reviewed-sheet'),
      messagesMemberLinksFile: flags.get('--messages-member-links'),
      messagesIdentitiesFile: identityFiles.length ? identityFiles : undefined,
      friendshipTagCatalogueFile: flags.get('--friendship-tag-catalogue'), friendshipTagProposalsFile: flags.get('--friendship-tag-proposals') });
    process.stdout.write('Private contact snapshot and offline dashboard saved locally; source coverage remains partial.\n');
    return result.exitCode;
  }, error => {
    process.stderr.write(`Contact preview not saved (${errorCode(error) ?? 'contact_preview_failed'}); inspect local inputs/output. No contact details printed.\n`);
    return 1;
  });
}
if (require.main === module) main();

export { projectGoogleCSV, contactSuggestions, importContactCSV, loadContactImport };
export type { ContactSnapshot, PreviewContact, ContactImportOptions };
