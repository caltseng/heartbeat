import fs from 'node:fs';
import path from 'node:path';
import { contactSuggestions, withoutChristianStatus } from '../model/contact-data.ts';
import { contactImportArgs } from '../model/contact-import.ts';
import type { ContactImportOptions, LoadedContactImport } from '../model/contact-import.ts';
import { renderLinkPeoplePage, renderTriagePage, renderWorkspace, workspaceActivity } from './contact-dashboard.ts';
import { autoJoinSummary, linkPeopleQueueRows, linkReviewItems, pendingLinkSuggestions, prepareLinkPeople } from './link-people-data.ts';
import { trackingScope } from './tracking-choice.ts';
import { LINK_PEOPLE_FILE } from './link-people-panel.ts';
import { contactPhotoFor } from './connection-network.ts';
import { photoThumbnails } from './photo-thumbnails.ts';
import { museSourceNames, museTextCoverage, sourceProvenance } from '../model/source-coverage.ts';
import { contactSnapshotGraph } from '../model/connection-graph.ts';
import { promoteParticipantApprovals } from '../model/participant-approvals.ts';
import { RENDERER_MISMATCH } from '../core/renderer-pin.ts';
import { messagesMemberCandidates } from '../links/messages-members.ts';
import { identityCandidates, namingCoverage } from '../model/preview-identities.ts';
import { hash, requireValue, publish, publishText, readPrivateJSON, runCLI, errorCode } from '../core/lib.ts';
import { LEGACY_CHART, TRANSFER_BYTES } from '../model/decision-keys.ts';
import { sourceFamily } from './preview-helpers.ts';
import { sheetBusinessChoices, sheetBusinessData } from './chart-preferences.ts';
import { fieldCoverage, requireFieldCoverage } from '../model/field-coverage.ts';
import { auditCoverage, buildCoverageLedger, COVERAGE_LEDGER, type CoverageInputs } from './coverage-ledger.ts';
import { reachOutActivity, visibleReachOutMembers } from './reach-out.ts';
import { localDate } from '../core/period.ts';
import { GMAIL_COVERAGE_FILE, gmailCoverageFile } from '../sources/gmail-snapshots.ts';
import { loadWithReviewEdits, REVIEW_EDITS_FILE } from './review-edits.ts';

type ReviewEditsResult = NonNullable<ReturnType<typeof loadWithReviewEdits>['reviewEdits']>;
const REVIEWED_PEOPLE_LINKS_FILE = 'people-links.reviewed.json';

const identitiesFile = (index: number) => `messages-identities-${index + 1}.original.json`;
const museOriginalNames = (sources: ContactPreview['muse']) => museSourceNames(sources).map(source => `${source}.original.json`);
// Each saved Gmail copy keeps its exact bytes; the comparison names them in merge order.
const gmailFiles = (preview: { gmailComparison: { snapshots: { file: string }[] } | null }) =>
  preview.gmailComparison?.snapshots.map(snapshot => snapshot.file) ?? [];
const gmailOriginals = (preview: ContactPreview): [string, Buffer][] => {
  const { gmail } = preview;
  if (!gmail) return [];
  const sources = 'snapshots' in gmail ? (gmail.snapshots as typeof gmail[]) : [gmail];
  return gmailFiles(preview).map((file, index) => [file, sources[index].originalBytes]);
};

function prepareContactPreview(imported: LoadedContactImport & { reviewEditsDigest?: string; reviewEdits?: ReviewEditsResult },
  reachOutRecordFile?: string, buildAt = new Date().toISOString(), coverageInputs?: CoverageInputs) {
  const { snapshot, observations, muse, graphMuse, photos, timeZone, selfLinks, gmail, peopleLinks,
    googlePhotos, sources, participantIdentities, tagCatalogue, tagProposals } = imported;
  // Muse snapshots plus the protected native exports that are not the same chat as a Muse-reported one.
  const graph = contactSnapshotGraph({ ...imported, buildAt, muse: graphMuse, collectLinkEvidence: !!snapshot.sheet,
    collectCreationMethods: !!snapshot.sheet });
  graph.photoThumbnails = photoThumbnails(graph.linkedPhotos);
  const memberCandidates = observations ? messagesMemberCandidates(snapshot, observations, participantIdentities) : null;
  const candidateLinks = identityCandidates(snapshot, gmail, peopleLinks, selfLinks?.ownerAddresses, graph);
  const coverage = namingCoverage(snapshot, graph, candidateLinks,
    sources.map(sourceFamily));
  const linkReview = prepareLinkPeople(imported, graph, true);
  const reviewReport = imported.reviewEdits?.report;
  const coverageLedger = coverageInputs ? auditCoverage(imported, graph, buildAt, coverageInputs, reviewReport) :
    buildCoverageLedger(imported, graph, buildAt, [], reviewReport);
  const autoJoins = autoJoinSummary(linkReview, graph, snapshot.contacts);
  const { suggested, nicknameSuggestions } = pendingLinkSuggestions(linkReview);
  const exactGraph = () => ({ ...contactSnapshotGraph({ ...imported, buildAt, muse: graphMuse, exactIdentitiesOnly: true }),
    photoThumbnails: graph.photoThumbnails });
  const activityGraph = !snapshot.sheet && (graph.nameMatches?.autoJoined || selfLinks?.sameAs?.length) ? exactGraph() : graph;
  const workspace = { ...imported, buildAt, graph, activityGraph, localPhotos: true, coverage,
    suggestions: contactSuggestions(snapshot), linkPeopleIds: linkReview ? linkPeopleQueueRows(linkReview.rows).map(row => row.id) : undefined,
    linkPeopleCount: suggested + imported.reviewAttention.length, autoJoins,
    linkPeopleItems: linkReviewItems(linkReview, trackingScope(snapshot), imported.reviewAttention.length),
    friendshipTagCatalogue: tagCatalogue?.tags,
    friendshipTagRules: tagCatalogue ? { christianDefaultTags: tagCatalogue.christianDefaultTags, retiredTags: tagCatalogue.retiredTags } : undefined,
    friendshipTagRelationships: tagCatalogue?.relationships,
    friendshipTagProposals: tagProposals?.value,
    reachOutRecord: reachOutRecordFile ? readPrivateJSON(reachOutRecordFile, snapshot.dataClass,
      'Reach-out record', TRANSFER_BYTES, 'Choose a bounded local Heartbeat reach-out record.') : undefined };
  const activity = workspaceActivity(workspace);
  const zone = activity.reachOut.timeZone;
  const today = localDate(buildAt, zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const utcToday = zone ? undefined : localDate(buildAt, 'UTC');
  const activityFor = (projection: typeof activity) => projection.reachOut.candidates.flatMap(candidate =>
    visibleReachOutMembers(candidate, {}).map(member => {
      const { latest, shared } = reachOutActivity(member, projection.reachOutDisplay, today, utcToday, Date.parse(buildAt));
      return [member.id, latest || shared] as const;
    }));
  const contactActivity = snapshot.sheet ? activityFor(activity) : [];
  const noActivityContactKeys = new Set(contactActivity.flatMap(([key, row]) => row ? [] : [key]));
  const matchedActivities = contactActivity.filter(([, row]) => row?.nameMatched);
  let gainedActivity = 0;
  if (matchedActivities.length) {
    const exact = exactGraph();
    const exactActivity = new Map(activityFor(workspaceActivity({ ...workspace, graph: exact, activityGraph: exact })));
    gainedActivity = matchedActivities.filter(([key]) => !exactActivity.get(key)).length;
  }
  const fieldCoverageReport = fieldCoverage({ ...imported, museCount: muse.filter(source => source.source !== 'whatsapp').length,
    noActivityContactKeys, nicknameSuggestions },
    graph, imported.criticalFieldExclusions);
  if (fieldCoverageReport.duplicates.unexplainedPairs || fieldCoverageReport.duplicates.unexplainedNoMessages)
    publish(path.join(imported.folder, 'duplicate-coverage.failed.json'),
      { schemaVersion: 1, dataClass: 'private', status: 'failed', ...fieldCoverageReport.duplicates });
  requireFieldCoverage(fieldCoverageReport);
  const coveredSources = sources.map(source => {
    const rows = fieldCoverageReport.sources.filter(row => row.card === source.source);
    return rows.length ? { ...source, fieldCoverage: rows } : source;
  });
  const { activityByContact: triageActivityByContact } = activity;
  const pages = renderWorkspace({ ...workspace, sources: coveredSources, coverageLedger,
    remainingIdentityPairs: fieldCoverageReport.duplicates.remainingIdentityPairs }, activity);
  const html = pages.dashboard;
  const triageHtml = renderTriagePage({ snapshot, observations, graph: activityGraph, groupGraph: graph, selfLinks, gmail, sources: coveredSources,
    timeZone: timeZone ?? null, chrome: activity.chrome, reachActions: activity.reachOut,
    linkPeopleCount: suggested + imported.reviewAttention.length, triageActivityByContact, photoFor: contactPhotoFor(graph, true),
    friendshipTagCatalogue: tagCatalogue?.tags ?? null,
    friendshipTagRelationships: tagCatalogue?.relationships ?? null,
    friendshipTagRules: tagCatalogue ? { christianDefaultTags: tagCatalogue.christianDefaultTags, retiredTags: tagCatalogue.retiredTags } : undefined,
    friendshipTagProposals: tagProposals?.value ?? null });
  // Every workspace page is published together; triage.html exists only with a selected Sheet.
  const pageFiles: [string, string][] = [['dashboard.html', html], ['reach-out.html', pages.reachOut], ['connections.html', pages.connections], ['people.html', pages.people],
    ['activity.html', pages.activity], ['sources.html', pages.sources], ...(triageHtml ? [['triage.html', triageHtml] as [string, string]] : [])];
  pageFiles.push([LINK_PEOPLE_FILE, renderLinkPeoplePage({ snapshot, sources: coveredSources, data: linkReview,
    sheetDuplicates: autoJoins.duplicates,
    businessData: sheetBusinessData(sheetBusinessChoices(snapshot, graph, selfLinks), graph), chrome: activity.chrome,
    reachActions: activity.reachOut })]);
  const attachedFiles = new Set(graph.linkedPhotos.map(photo => photo.file));
  const byFile = new Map<string, NonNullable<typeof photos>['photos'][number]>();
  for (const photo of photos?.photos ?? []) {
    if (!attachedFiles.has(photo.file)) continue;
    requireValue(!byFile.has(photo.file) || byFile.get(photo.file).digest === photo.digest,
      'Photo rounds contain different images with the same saved filename.');
    byFile.set(photo.file, photo);
  }
  const linkedFacebookPhotos = [...byFile.values()];
  const linkedGooglePhotos = [...new Map((googlePhotos?.connections ?? []).flatMap(connection =>
    connection.photo && attachedFiles.has(connection.photo.file) ? [[connection.photo.file, connection.photo] as const] : [])).values()];
  const linkedPhotos = graph.linkedPhotos;
  return { ...imported, graph, fieldCoverage: fieldCoverageReport, coverageLedger, candidateLinks, memberCandidates, coverage, html, triageHtml, pageFiles, linkedFacebookPhotos, linkedGooglePhotos,
    linkedPhotos, suggested, gainedActivity };
}
type ContactPreview = ReturnType<typeof prepareContactPreview>;

// Each saved photo with any avatar thumbnails made for it.
const photoAssets = ({ linkedPhotos, graph }: ContactPreview) => linkedPhotos.flatMap(photo => {
  const thumbnails = graph.photoThumbnails?.get(photo.file);
  return thumbnails ? [photo, thumbnails.small, thumbnails.large] : [photo];
});

function contactImportManifest(preview: ContactPreview) {
  const { snapshot, observations, muse, photos, photoLinks, photoLinkRecords, photoRounds, selfLinks, gmail,
    gmailNames, graph, peopleLinks, googlePhotos, sources, coverage, linkedFacebookPhotos, linkedGooglePhotos } = preview;
  const originals = museOriginalNames(muse);
  const texts = museTextCoverage(muse);
  const textCoverage = new Map(texts.files.map(file => [file.index, file]));
  return { schemaVersion: 1, dataClass: 'private',
      source: snapshot.source, connector: snapshot.connector, inputDigest: snapshot.inputDigest, importedAt: snapshot.importedAt,
      exportedAt: snapshot.exportedAt, sources: sources.map(sourceProvenance), namingCoverage: coverage,
      fieldCoverage: preview.fieldCoverage,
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
      ...(preview.sheetReviewReceipt ? { automaticSheetReview: preview.sheetReviewReceipt } : {}),
      ...(snapshot.sheet ? { identityReview: { autoJoined: graph.nameMatches?.autoJoined ?? 0, suggested: preview.suggested,
        autoJoinedByReason: graph.nameMatches?.byReason ?? {}, sheetDuplicates: graph.nameMatches?.sheetDuplicates?.length ?? 0,
        keptApart: graph.nameMatches?.keptApart.size ?? 0, gainedActivity: preview.gainedActivity,
        mailboxMembersForReview: preview.mailboxReviewRefs.size,
        ...(graph.instagramHandles && { instagramHandles: graph.instagramHandles }) } } : {}),
      contactsFile: 'contacts.json', peopleFile: 'people.json', dashboardFile: 'dashboard.html',
      triageFile: preview.triageHtml ? 'triage.html' : null, pageFiles: preview.pageFiles.map(([file]) => file),
      photoCoverage: graph.photoCoverage,
      ...(preview.whatsapp && { whatsapp: { coverage: 'partial', chats: preview.whatsapp.chats.size,
        batches: preview.whatsapp.batches.map(({ file, inputDigest, batch }) => ({ file, inputDigest,
          retrievedAt: batch.retrievedAt, method: batch.method, chats: batch.chats.length })) } }),
      observations: observations ? { file: observations.batches.length === 1 ? observations.batches[0].file : null,
        inputDigest: observations.inputDigest, retrievedAt: observations.retrievedAt, period: observations.period,
        records: observations.messages.length, coverage: 'partial', sourceCoverage: observations.coverage ?? null,
        batches: observations.batches.map(({ originalBytes, ...batch }) => batch),
        ...(observations.runBudget ? { runBudget: observations.runBudget } : {}),
        ...(observations.sourceProvenance ? { sourceProvenance: observations.sourceProvenance } : {}),
        ...(observations.sourceGroups ? { sourceGroups: observations.sourceGroups } : {}),
        projection: graph.messagesProjection ?? null,
        gaps: observations.gaps,
        ...(graph.messagesProjection && (!graph.messagesProjection.dated || graph.messagesProjection.missingParticipants) ?
          { captureLimitation: 'Some dates or rosters were not captured. Participant-list titles can supply member links, but a fresh approved capture is needed to verify missing evidence.' } : {}),
        directTexts: { linked: (graph.messagesProjection?.boundByPhone ?? 0) + (graph.messagesProjection?.boundByName ?? 0) +
            (graph.messagesDirectIdentities?.linkedByReview ?? 0),
          unlinked: graph.messagesProjection?.unmatched ?? 0,
          rule: snapshot.sheet ? 'one-to-one conversations use exact phones, reviewed identities or guarded full-name matches' :
            'one-to-one conversations use exact phones or reviewed identities; guarded full-name matches group the chart only' },
        groupMembers: graph.messagesGroupMembers ? { ...graph.messagesGroupMembers,
          candidatesFile: preview.memberCandidates ? 'messages-member-candidates.json' : null,
          rule: 'groups link by unique exact participant phones or reviewed capture-scoped bindings. Without a captured roster, a participant-list title can link by exact phone or an unambiguous Sheet name. The latest chat date counts as shared contact, not as direct or member-specific activity.' } : null } : null,
      ownerConfirmedMessagesMembers: preview.originalMemberLinks ? { file: 'messages-member-links.original.json',
        inputDigest: preview.originalMemberLinks.inputDigest, confirmedAt: preview.originalMemberLinks.confirmedAt,
        migratedFile: preview.migratedMemberLinks ? 'messages-member-links.json' : null,
        bindings: preview.memberLinks?.bindings.length ?? 0 } : null,
      messagesParticipantIdentities: preview.participantIdentities ? {
        files: preview.participantIdentities.files.map((file, index) => ({ file: identitiesFile(index), inputDigest: file.inputDigest,
          runId: file.runId, asOf: file.asOf, retrievedAt: file.retrievedAt, entries: file.entries.length })),
        correlated: preview.participantIdentities.entries.length,
        directLinkedByReview: graph.messagesDirectIdentities?.linkedByReview ?? 0,
        rule: 'a correlated Details name is identity evidence for one participant slot of a retained conversation in its run; it never titles a chat, dates a message or links on its own: only an owner-reviewed details-name binding of a direct conversation with one non-owner participant links it to a Sheet contact, after exact numbers' } : null,
      museSources: muse.map((source, index) => ({ source: source.source, file: originals[index],
        inputDigest: source.inputDigest, retrievedAt: source.retrievedAt, records: source.records.length, coverage: 'partial',
        ...(source.retrievedDay && { retrievedDay: source.retrievedDay }),
        droppedDirectGroupNames: source.droppedDirectGroupNames ?? 0,
        ...(source.source === 'whatsapp' && { gaps: source.gaps }),
        ...(source.source === 'text-messages' && { gaps: source.gaps,
          scanned: textCoverage.get(index)?.scanned ?? null, readGaps: textCoverage.get(index)?.readGaps ?? [],
          directWithoutParticipants: source.records.filter(row => row.chatType !== 'group' && !row.participants.length).length,
          directWithoutParticipantPhones: source.records.filter(row => row.chatType !== 'group' &&
            !row.participants.some(participant => participant.phone)).length }),
        evidenceKind: source.nativeEvidence?.kind ?? 'muse-reported-chat-recency', schemaVersion: source.nativeEvidence?.schemaVersion ?? 1 })),
      ...(texts.files.length && { museTextSharedReadGaps: texts.sharedReadGaps }),
      nativeMetaSources: preview.nativeMeta.map(source => ({ source: source.source, profile: source.profile,
        profileStatus: source.profileStatus, inputDigest: source.inputDigest, runId: source.runId, accountId: source.accountId,
        archiveSha256: source.archiveSha256, retrievedAt: source.retrievedAt, expiresAt: source.expiresAt,
        retentionBasis: source.retentionBasis, records: source.records.length, overlap: preview.nativeOverlap.get(source.profile),
        limitations: source.limitations, coverage: 'partial',
        rule: 'protected metadata and optional local photos; chat overlap uses exact chat or participant IDs. Facebook Accounts Center also merges days into an unambiguous matching roster without replacing linked slots. Other name-only duplicates are hidden only if they add no distinct events or group photo. Names never establish photo identity; the native input stays in the protected run' })),
      profilePhotos: photos ? { inputDigest: photos.inputDigest, saved: photos.photos.length, linked: linkedFacebookPhotos.length,
        directory: linkedFacebookPhotos.length ? 'photos' : null,
        linkRule: photoLinks ? 'exact Facebook profile reference, or owner-confirmed participant ID or exact name in the same chat'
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
        linkRule: 'account PROFILE photos with unique exact normalized email/phone only; no default photos; Google before GroupMe before Facebook; ambiguous evidence stays unattached',
        coverage: 'partial' } : null,
      ownerConfirmedSelf: selfLinks ? { file: 'self-links.original.json', inputDigest: selfLinks.inputDigest,
        museInputDigest: selfLinks.museInputDigest ?? null, confirmedAt: selfLinks.confirmedAt,
        slots: selfLinks.ownerName === undefined ? selfLinks.size : null,
        rule: selfLinks.ownerName === undefined ? 'listed participant slots are the owner and are omitted from the graph'
          : 'every participant with exactly the owner\'s normalized name is the owner and is omitted from the graph',
        sameNamePeople: { separateNames: selfLinks.separateNames?.length ?? 0,
          rule: 'group unique exact full names across sources only when evidence agrees; namesakes and separate names stay apart' },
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
      gmail: gmail ? { file: gmailFiles(preview)[0] ?? null, files: gmailFiles(preview), inputDigest: gmail.inputDigest,
        records: gmail.observations.length,
        retrievedAt: gmail.retrievedAt, asOf: gmail.asOf,
        ...(gmail.nativeProvenance ? { nativeEvidence: { ...gmail.nativeProvenance,
          selectedProviderMessageIds: gmail.observations.map(row => row.providerMessageId).filter((id): id is string => id !== undefined) } } : {}),
        coverage: gmail.coverage.completeness, coverageComparison: preview.gmailComparison,
        rule: 'only addresses in owner-confirmed sent messages are shown; received-only addresses are counted, not shown; an address saved under exactly one contact name takes that name, and an address saved under the owner\'s name is the owner; several saved copies merge by message, newer copies updating older ones and keeping messages a partial newer copy lacks' } : null,
      gmailNames: gmailNames ? { file: 'gmail-names.original.json', inputDigest: gmailNames.inputDigest,
        ...graph.gmailNames,
        rule: 'one consistent nonblank Gmail header name labels an otherwise unnamed correspondent; Contacts names win, conflicts and empty names retain addresses; the optional Sheet full-name rule checks exact evidence before joining' } : null,
      ownerConfirmedPeople: peopleLinks ? { file: preview.reviewEdits?.merged ? REVIEWED_PEOPLE_LINKS_FILE : 'people-links.original.json',
        ...(preview.reviewEdits?.merged ? { providedFile: preview.reviewEdits.inputPeopleLinks ? 'people-links.original.json' : null } : {}),
        inputDigest: peopleLinks.inputDigest,
        ...(preview.migratedPeopleLinks ? { migratedFile: 'people-links.json' } : {}),
        confirmedAt: peopleLinks.confirmedAt, people: peopleLinks.people.length,
        rule: 'listed entries are joined into one person only as the owner confirmed' } : null,
      ...(preview.reviewEdits ? { reviewEdits: preview.reviewEdits.report } : {}),
      coverage: 'partial', ignoredRows: snapshot.ignoredRows,
      limitations: ['Provided export snapshot only; export scope/time are not independently verified.',
        snapshot.sheet ? 'Selected Sheet Contact IDs are stable within this Sheet; this is an offline snapshot, not live synchronization.' :
        snapshot.connector === 'google-contacts-csv-snapshot-v1' ?
          'CSV lacks provider IDs; row IDs are bound to these exact bytes, not cross-export sync keys.' :
          'Saved People resource names are retained; snapshot coverage is partial, not live sync.',
        'Contacts do not establish activity; matching evidence remains unresolved.',
        'Muse sources are supplemental recency snapshots, not native enumeration or canonical interaction events.',
        ...(preview.nativeMeta.length ? ['Native export sources expire with their protected run retention; rebuild without them or delete this preview by the earliest expiresAt.'] : []),
        'Existing private importer and graph guards unchanged.'] };
}

function publishContactPreview(preview: ContactPreview) {
  const { folder, bytes, snapshot, observations, whatsapp, muse, people, photoRounds, selfLinks, gmailNames,
    googlePeopleFile, sheetFile, sheetAliases, candidateLinks, linkedPhotos } = preview;
  const museOriginals = museOriginalNames(muse);
  const staging = path.join(folder, '.staging');
  const approvals = preview.graph.participantApprovals;
  const migrations = new Map<string, object>();
  const migrate = (file: string, original: Buffer, field: 'links' | 'slots', ids: ReadonlyMap<string, string | null>) => {
    const updated = promoteParticipantApprovals(original, field, ids);
    if (updated) migrations.set(file.replace('.original.json', '.stable.json'), updated);
  };
  if (approvals) {
    for (const round of photoRounds) if (round.links)
      migrate(round.linksFile, round.links.originalBytes, 'links', approvals.promoted.photo);
    if (selfLinks) migrate('self-links.original.json', selfLinks.originalBytes, 'slots', approvals.promoted.self);
  }
  fs.mkdirSync(staging);
  let published = false;
  try {
    fs.writeFileSync(path.join(staging, sheetFile === undefined && googlePeopleFile === undefined ? 'contacts.original.csv' : 'contacts.original.json'),
      bytes, { flag: 'wx', mode: 0o600 });
    for (const batch of observations?.batches ?? []) fs.writeFileSync(path.join(staging, batch.file), batch.originalBytes, { flag: 'wx', mode: 0o600 });
    for (const batch of whatsapp?.batches ?? []) fs.writeFileSync(path.join(staging, batch.file), batch.originalBytes, { flag: 'wx', mode: 0o600 });
    for (const [index, source] of muse.entries())
      fs.writeFileSync(path.join(staging, museOriginals[index]), source.originalBytes, { flag: 'wx', mode: 0o600 });
    for (const round of photoRounds) {
      if (round.links) fs.writeFileSync(path.join(staging, round.linksFile), round.links.originalBytes, { flag: 'wx', mode: 0o600 });
    }
    if (selfLinks) fs.writeFileSync(path.join(staging, 'self-links.original.json'), selfLinks.originalBytes, { flag: 'wx', mode: 0o600 });
    for (const [file, migrated] of migrations) publish(path.join(staging, file), migrated);
    for (const [file, bytes] of gmailOriginals(preview)) fs.writeFileSync(path.join(staging, file), bytes, { flag: 'wx', mode: 0o600 });
    if (gmailNames) fs.writeFileSync(path.join(staging, 'gmail-names.original.json'), gmailNames.originalBytes, { flag: 'wx', mode: 0o600 });
    const providedLinks = preview.reviewEdits?.merged ? preview.reviewEdits.inputPeopleLinks : preview.originalPeopleLinks;
    if (providedLinks) fs.writeFileSync(path.join(staging, 'people-links.original.json'), providedLinks.originalBytes, { flag: 'wx', mode: 0o600 });
    if (preview.reviewEdits?.merged) fs.writeFileSync(path.join(staging, REVIEWED_PEOPLE_LINKS_FILE),
      preview.reviewEdits.merged.originalBytes, { flag: 'wx', mode: 0o600 });
    if (preview.reviewEdits) publish(path.join(staging, REVIEW_EDITS_FILE),
      { kind: 'heartbeat-edits', entries: Object.fromEntries([...preview.reviewEdits.entries,
        ...(preview.reviewEdits.chart === undefined ? [] : [[LEGACY_CHART, preview.reviewEdits.chart]])]) });
    if (sheetAliases) fs.writeFileSync(path.join(staging, 'sheet-aliases.original.json'), sheetAliases.originalBytes, { flag: 'wx', mode: 0o600 });
    if (preview.originalMemberLinks) fs.writeFileSync(path.join(staging, 'messages-member-links.original.json'),
      preview.originalMemberLinks.originalBytes, { flag: 'wx', mode: 0o600 });
    if (preview.migratedMemberLinks) publish(path.join(staging, 'messages-member-links.json'), preview.migratedMemberLinks);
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
      for (const photo of photoAssets(preview)) fs.writeFileSync(path.join(staging, 'photos', photo.file), photo.bytes, { flag: 'wx', mode: 0o600 });
    }
    const contactsFile = path.join(staging, 'contacts.json');
    if (snapshot.sheet) {
      const { christianStatusColumn, ...sheet } = snapshot.sheet;
      publish(contactsFile, { ...snapshot, sheet, contacts: withoutChristianStatus(snapshot.contacts) });
    } else publish(contactsFile, snapshot);
    publish(path.join(staging, 'people.json'), { schemaVersion: 1, dataClass: 'private', people,
      ...(snapshot.sheet ? { households: snapshot.sheet.households } : {}) });
    for (const [file, page] of preview.pageFiles) publishText(path.join(staging, file), page);
    publish(path.join(staging, 'candidate-links.json'), candidateLinks);
    if (preview.memberCandidates) publish(path.join(staging, 'messages-member-candidates.json'), preview.memberCandidates);
    if (preview.gmailComparison) publish(path.join(staging, GMAIL_COVERAGE_FILE), gmailCoverageFile(preview.gmailComparison.merged));
    publish(path.join(staging, COVERAGE_LEDGER), preview.coverageLedger);
    const approvalCounts = approvals && { photoUsed: approvals.photoUsed, photoUnused: approvals.photoUnused,
      selfUsed: approvals.selfUsed, selfUnused: approvals.selfUnused };
    publish(path.join(staging, 'contact-import.json'), { ...contactImportManifest(preview),
      ...(approvalCounts && { participantApprovals: approvalCounts, stableApprovalFiles: [...migrations.keys()] }) });
    fs.renameSync(staging, path.join(folder, 'preview'));
    published = true;
    return { file: path.join(folder, 'preview', 'dashboard.html'), contacts: snapshot.contacts.length, exitCode: 2,
      duplicatePortraitFiles: preview.graph.photoCoverage?.duplicatePortraitFiles ?? 0, approvalCounts,
    datedByListLabel: preview.fieldCoverage.latestActivity.datedByListLabel,
    autoJoinedByReason: snapshot.sheet ? preview.graph.nameMatches?.byReason ?? {} : null,
    sheetDuplicates: preview.graph.nameMatches?.sheetDuplicates?.length ?? 0,
    instagramHandles: preview.graph.instagramHandles ?? null };
  } finally {
    if (!published && fs.existsSync(staging)) {
      const photoDir = path.join(staging, 'photos');
      if (fs.existsSync(photoDir)) {
        for (const photo of photoAssets(preview)) {
          const file = path.join(photoDir, photo.file);
          if (fs.existsSync(file)) fs.unlinkSync(file);
        }
        fs.rmdirSync(photoDir);
      }
      for (const name of ['contacts.original.csv', ...(observations?.batches ?? []).map(batch => batch.file),
              ...(whatsapp?.batches ?? []).map(batch => batch.file), ...museOriginals,
              ...photoRounds.filter(round => round.links !== null).map(round => round.linksFile),
              ...migrations.keys(),
              'self-links.original.json', ...gmailFiles(preview), 'gmail-names.original.json', 'people-links.original.json',
              REVIEWED_PEOPLE_LINKS_FILE, REVIEW_EDITS_FILE,
              'contacts.original.json', 'sheet-aliases.original.json', 'sheet-aliases.json', 'people-links.json',
              'reviewed-sheet.original.json', 'messages-member-links.original.json', 'messages-member-links.json', 'friendship-tag-catalogue.original.json', 'friendship-tag-proposals.original.json', 'messages-member-candidates.json',
              ...(preview.participantIdentities?.files ?? []).map((_, index) => identitiesFile(index)),
              'candidate-links.json', 'contacts.json', 'people.json', ...preview.pageFiles.map(([file]) => file), GMAIL_COVERAGE_FILE,
              COVERAGE_LEDGER, 'contact-import.json']) {
        const file = path.join(staging, name);
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }
      fs.rmdirSync(staging);
    }
  }
}

function importContactCSV({ reachOutRecordFile, ownerMissesFile, previousCoverageFiles, ...options }:
  ContactImportOptions & CoverageInputs & { reachOutRecordFile?: string }) {
  const buildAt = new Date().toISOString();
  const { imported, reviewEdits } = loadWithReviewEdits(options, buildAt);
  let result: ReturnType<typeof publishContactPreview>;
  try {
    result = publishContactPreview(prepareContactPreview({ ...imported, reviewEdits }, reachOutRecordFile, buildAt,
      { ownerMissesFile, previousCoverageFiles }));
  } catch (error) {
    // Counts only: a failed guard otherwise hides which saved choices were not applied.
    if (reviewEdits && errorCode(error) === 'unused_evidence_increased') {
      const { applied, alreadyApplied, inSavedLinks, stale, ambiguous, unreadable } = reviewEdits.report;
      const reasons = new Map<string, number>();
      for (const choice of stale) reasons.set(choice.reason ?? 'unknown', (reasons.get(choice.reason ?? 'unknown') ?? 0) + 1);
      process.stderr.write(`Saved Review links choices: ${applied} applied, ${alreadyApplied} already in effect, ` +
        `${inSavedLinks} kept by the saved people links, ${stale.length} stale` +
        `${reasons.size ? ` (${[...reasons].sort().map(([reason, count]) => `${reason} ${count}`).join(', ')})` : ''}, ` +
        `${ambiguous.length} replaced by a newer choice, ${unreadable} unreadable.\n`);
    }
    throw error;
  }
  return { ...result, unresolvedPeopleLinks: imported.reviewAttention.length,
    reviewEdits: reviewEdits && { applied: reviewEdits.report.applied, alreadyApplied: reviewEdits.report.alreadyApplied,
    inSavedLinks: reviewEdits.report.inSavedLinks,
    stale: reviewEdits.report.stale.length, ambiguous: reviewEdits.report.ambiguous.length, unreadable: reviewEdits.report.unreadable } };
}

export function main() {
  return runCLI(async () => {
    const { flags, options } = contactImportArgs(process.argv.slice(2),
      ['--friendship-tag-catalogue', '--friendship-tag-proposals', '--reach-out-decisions', '--owner-misses',
        '--previous-coverage'], 'Invalid preview arguments.');
    requireValue((flags.has('--input') || flags.has('--google-people') || flags.has('--sheet')) && flags.has('--output'),
      'Usage: contacts:csv (--sheet <selected-sheet.json> | --input <owner-provided.csv> | --google-people <saved-connections.json>) --output <fresh-local-directory> [--contacts-exported-at <instant>] [--observations <saved-metadata-batch.json>]... [--whatsapp <saved-chat-days.json>]... [--messages-batch-budget <n> --messages-thread-budget <n> --messages-observation-budget <n>] [--muse <saved-recency.json>]... [--reviewed-muse <previously-reviewed-recency.json>]... [--native-meta <protected-run native-meta-<platform>.json>]... [--photos <profile-photos.json> --photo-links <owner-confirmed-links.json>]... [--google-photos <google-photos.json>] [--self-links <owner-confirmed-self.json>] [--gmail <saved-gmail-metadata.json or folder of saved copies>]... [--gmail-previous <previous build contact-import.json>] [--gmail-remove threads|names|latest-date]... [--gmail-names <saved-header-names.json>] [--people-links <owner-confirmed-people.json>] [--review-edits <heartbeat-edits.jsonl or exported edits>] [--messages-member-links <owner-confirmed-member-links.json>] [--messages-identities <saved-participant-identities.json>]... [--friendship-tag-catalogue <reusable-tag-labels.json>] [--friendship-tag-proposals <owner-prepared-proposals.json>] [--time-zone <IANA zone>] [--exclude-critical-field <source>:<field>]...');
    const result = importContactCSV({ ...options, reachOutRecordFile: flags.get('--reach-out-decisions'),
      ownerMissesFile: flags.get('--owner-misses'),
      previousCoverageFiles: flags.has('--previous-coverage') ? [flags.get('--previous-coverage')!] : [],
      friendshipTagCatalogueFile: flags.get('--friendship-tag-catalogue'), friendshipTagProposalsFile: flags.get('--friendship-tag-proposals') });
    process.stdout.write('Private contact snapshot and offline dashboard saved locally; source coverage remains partial.\n');
    process.stdout.write(`Portrait files with conflicting person assignments: ${result.duplicatePortraitFiles}.\n`);
    if (result.approvalCounts) {
      const { photoUsed, photoUnused, selfUsed, selfUnused } = result.approvalCounts;
      if (photoUsed || photoUnused || selfUsed || selfUnused)
        process.stdout.write(`Approved links: ${photoUsed} photo and ${selfUsed} self applied; ` +
          `${photoUnused + selfUnused} could not be matched.${photoUnused || selfUnused ? ' Review links.' : ''}\n`);
    }
    if (result.datedByListLabel)
      process.stdout.write(`${result.datedByListLabel} Messages chats took their latest date from the conversation list.\n`);
    if (result.reviewEdits) {
      const { applied, alreadyApplied, inSavedLinks, stale, ambiguous, unreadable } = result.reviewEdits;
      process.stdout.write(`Saved Review links choices: ${applied} applied, ${alreadyApplied} already in effect, ` +
        `${inSavedLinks} kept by the saved people links, ${stale} stale, ` +
        `${ambiguous} replaced by a newer choice, ${unreadable} unreadable.${stale || unreadable ? ' Review links.' : ''}\n`);
    }
    if (result.unresolvedPeopleLinks)
      process.stdout.write(`Saved people-links decisions needing attention: ${result.unresolvedPeopleLinks}. Review links.\n`);
    // Counts only; names stay in the private output.
    if (result.autoJoinedByReason) {
      const counts = Object.entries(result.autoJoinedByReason).filter(([, count]) => count).map(([reason, count]) => `${reason} ${count}`);
      process.stdout.write(`Joined automatically by name: ${counts.length ? counts.join(', ') : 'none'}; possible Sheet duplicates: ${result.sheetDuplicates}.\n`);
    }
    if (result.instagramHandles) {
      const { shown, named, joined, suggested, unresolved } = result.instagramHandles;
      process.stdout.write(`Instagram usernames without a display name: ${shown}; named from the same account: ${named}; ` +
        `joined by username: ${joined}; suggested on Review links: ${suggested}; still shown by username: ${unresolved}.\n`);
    }
    return result.exitCode;
  }, error => {
    // These diagnostics name gates and package versions without printing private inputs.
    if (['critical_field_dropped', 'latest_activity_stale', 'unexplained_duplicate_people', 'gmail_coverage_dropped',
      'unused_evidence_increased', RENDERER_MISMATCH].includes(errorCode(error)))
      process.stderr.write(`Contact preview not saved: ${(error as Error).message}\n`);
    process.stderr.write(`Contact preview not saved (${errorCode(error) ?? 'contact_preview_failed'}); inspect local inputs/output. No contact details printed.\n`);
    return 1;
  });
}
if (require.main === module) main();

export { importContactCSV, prepareContactPreview };
