import type { SavedContact } from '../core/identity.ts';
import type { NameMatchReason } from '../core/name-variants.ts';
import type { SocialHandleEvidence } from '../core/social-handle.ts';
import type { GmailSource, GmailNames } from '../sources/gmail-metadata.ts';
import type { GooglePhotoSet } from '../sources/google-photos.ts';
import type { MessagesMemberLinks } from '../links/messages-member-links.ts';
import type { ParticipantIdentities } from '../links/messages-participant-identities.ts';
import type { MuseGroupRoster, MuseReviewSlot } from '../links/messages-observations.ts';
import type { FacebookThreadEvidence, NativeDirectEvent, NativeGroupParticipation, NativeGroupRosterParticipation, NativeMetaInput, NativePeerId } from '../links/native-meta-inputs.ts';

// Shared shapes for the connection graph's inputs, owner-confirmed link files and rendered model.
type Platform = 'messenger' | 'instagram' | 'messages' | 'gmail' | 'whatsapp' | 'groupme';
type Ring = 'today' | 'week' | 'fortnight' | 'month' | 'older' | 'unknown';
type Kind = 'direct' | 'text' | 'group' | 'unknown';
interface Photo { key: string; file: string; bytes: Buffer; digest: string }
interface PhotoSet { inputDigest: string; photos: Photo[] }
interface MuseSource {
  source: 'messenger' | 'instagram' | 'groupme' | 'text-messages';
  nativeProfile?: NativeMetaInput['profile'];
  inputDigest?: string;
  retrievedAt?: string;
  retrievedDay?: string;
  selfIds?: string[];
  // Protected native exports drop owner slots at projection, so a missing owner slot is not an identification gap.
  selfOmitted?: true;
  avatarPhotos?: ReadonlyMap<string, Photo>;
  legacyTrackingKeys?: ReadonlyMap<string, string>;
  records: { chatType: string; reportedChatId?: string | null; groupName?: string | null; chatName?: string | null;
    participants: (SocialHandleEvidence & { name: string | null; id: string | null; phone?: string | null })[];
    reportedLatestSentAt: string | null;
    lastActivityAt?: string | null; latestSnapshotAt?: string; directEvents?: NativeDirectEvent[]; groupPhoto?: Photo;
    groupParticipation?: NativeGroupParticipation; groupParticipationSnapshot?: string;
    unmatchedGroupParticipation?: NativeGroupRosterParticipation;
    activityDays?: string[]; facebook?: FacebookThreadEvidence;
    nativeLocalGroupKey?: string; instagramUsernameKey?: string; instagramNativeThreadIds?: string[]; nativePeerId?: NativePeerId;
    museReviewSlots?: (MuseReviewSlot | null)[]; museGroupRosters?: MuseGroupRoster[] }[];
}
// Owner-confirmed participant approvals are keyed within a source chat by reported ID or exact name.
type PhotoLinks = Map<string, { name: string; key: string }> & { originalBytes?: Buffer; inputDigest?: string; confirmedAt?: string };
// Participants confirmed as the owner are never drawn as other people.
type SelfLinks = Map<string, string> & { originalBytes?: Buffer; inputDigest?: string; confirmedAt?: string; museInputDigest?: string;
  ownerName?: string; ownerAddresses?: string[]; sameNamePeople?: boolean; separateNames?: string[];
  sameAs?: { name: string; as: string; label: string }[]; hiddenNames?: string[]; businessNames?: string[]; personNames?: string[] };
// Owner-confirmed people: each groups entries from any source that the owner said are the same person.
type ChartMember = { source: 'messenger' | 'instagram'; reportedChatId: string | null; snapshotChatIndex?: number; captureDigest?: string;
  participantIndex: number; participantName: string | null } | { source: 'gmail'; address: string } |
  { source: 'groupme'; userId: string } | { source: 'whatsapp'; participantKey: string; phone: string | null };
type PersonMember = ChartMember | { source: 'google-contacts'; sourceKey: string };
interface LinkRejection { person: string; contact: string }
interface ReviewPersonKey { person: string; accounts: string[]; together?: string[][] }
interface SavedLinkRejection extends LinkRejection { accounts?: string[]; together?: string[][]; label?: string }
interface ConfirmedPerson { displayName: string; members: PersonMember[]; carriedLegacy?: true; identity?: Pick<ReviewPersonKey, 'accounts'>;
  // Old files combined independently approved rows for the same contact. Only accounts that were already
  // grouped in the reviewed graph must still be together.
  together?: string[][] }
interface PeopleLinks { people: ConfirmedPerson[]; originalBytes?: Buffer; inputDigest?: string;
  confirmedAt?: string; contactsInputDigest?: string; gmailInputDigest?: string | null; sheetIdentityFingerprint?: string;
  stableReview?: true; reviewEvidenceDigest?: string; rejections?: SavedLinkRejection[]; mailboxReviewRefs?: string[] }
interface GroupThreadMetadata { threadUiId: string; groupName?: string | null; memberNames?: string[]; titleInferenceBlocked?: true }
interface TextObservations { period?: { end: string; timeZone: string }; messages: { threadUiId: string; inferredLocalDate: string | null; requestedWindowMembership: string }[];
  groupThreads?: GroupThreadMetadata[];
  threads?: { threadUiId: string; kind: string; incremental?: true; conversationName?: string | null; participants: { key?: string; phones: string[]; displayName?: string | null; isSelf?: boolean | null;
    selfRoleEvidence?: string | null }[] | null; observedThrough?: string;
    scope?: string; sourceThreadUiId?: string; participantsConflicted?: true; displayedActivityDay?: string;
    detailsParticipantCount?: number | null }[] }
interface GraphNode {
  id: string; label: string; initials: string; ring: Ring; ringLabel: string; kind: Kind; lastActivity: string | null;
  lastNote: string; platforms: Platform[]; platformLabels: string[]; chats: string[]; photo: string | null; identityNote: string;
  hidden?: boolean; reportedOn?: Platform[]; confirmed?: boolean;
  naming?: 'named' | 'raw-address' | 'unknown';
  // No name exists anywhere for this email-only person; the label is the address and pages mark it "No name yet".
  nameMissing?: true;
  editLabel?: string;
  editKey?: string;
  businessTag?: string;
  sheetContactKey?: string;
  inferredSheetLink?: true;
  // Why Connections joined this person to the Sheet contact by name; set only with `inferredSheetLink`.
  autoJoinReason?: NameMatchReason;
  // For an obvious name-variant join: the chat name that was joined, and the member refs that Not the same separates.
  autoJoinVariants?: { label: string; reason: NameMatchReason; refs: string[] }[];
  reviewableSheetLink?: 'rule' | 'review';
  observedNameTags?: string[];
  // Digests of observed email/phone keys, and of the linked Sheet contact's saved ones, for browser combine guards.
  addressKeys?: string[];
  sheetAddressKeys?: string[];
  // Sheet contacts the owner said this person is not.
  rejectedSheetLinks?: string[];
  sharedName?: true;
  keepSeparate?: true;
  nameMatchedChats?: string[];
  exactNameMatchedChats?: string[];
  identityLabel?: string;
  identityNames?: string[];
  unmatchedAddresses?: { source: 'gmail' | 'messenger' | 'instagram'; type: 'email' | 'phone'; value: string }[];
  groupChat?: string;
  business?: 'contacts' | 'rule' | 'automated' | 'name-guess';
  personRule?: true;
  photoSource?: 'contacts' | 'groupme' | 'facebook';
  portraitKey?: string;
  legacyPhotoPairing?: string;
  isOwner?: true;
  ownerHousehold?: true;
}
interface MessagesTitleNameJoin {
  account: string; chatId: string; contactKey: string; label: string; reason: NameMatchReason;
}
interface GroupActivity { size: number | null; snapshot: string | null; members: [key: string, at: string][] }
interface SharedActivity { at: string | null; snapshot: string | null; members: string[]; sourceLocalDay?: true }
// Multi-recipient emails are 'shared-email': recipient sets are not persistent group-chat identities.
// Messages groups record observed current membership only (`memberDatesUnknown`); their latest date still counts as contact
// with each current member. `unlinkedMembers` counts observed members not represented by person nodes (null when the count was not captured).
interface GraphChat { id: string; platform: Platform; kind: 'one-to-one' | 'group' | 'unknown' | 'text' | 'shared-email'; label: string; latest: string | null; asOf: string | null; members: string[];
  groupReviewKey?: string;
  otherGroupNames?: string[];
  groupActivity?: GroupActivity;
  sharedGroupActivity?: SharedActivity & { prior?: SharedActivity; archived?: SharedActivity[] };
  memberDatesOnly?: true;
  // Set when a Messages conversation's latest day comes from its conversation-list label rather than a dated observation.
  latestFromList?: true;
  // The list day can still appear in Activity when Muse supplies a newer day.
  browserListDay?: string;
  latestFromMuse?: true;
  // The original instant validates the source-local day in latest against a build cutoff.
  latestMuseAt?: string;
  groupMemberMuseAt?: Record<string, string>;
  includesMuseTexts?: true;
  // Muse evidence remains dated even when the browser supplies the thread's latest day.
  museTextDate?: string;
  reportedTextNames?: [memberId: string, name: string][];
  membersKnown?: false; initials?: string; unresolved?: true; unattributed?: true;
  memberDatesUnknown?: true; unlinkedMembers?: number | null; groupPhoto?: string }
type MessagesGroupLinkGap = 'phone-not-in-directory' | 'ambiguous-phone' | 'namesake' | 'name-kept-separate' | 'duplicate-participant';
interface MessagesGroupMembers { groups: number; linkedByPhone: number; linkedByReview: number; unlinked: number; uncounted: number;
  ambiguous: number; reviewedBindings: number; linkedByTitleName?: number;
  unlinkedReasons?: { chatId: string; slot: string; reason: MessagesGroupLinkGap }[] }
// Direct Messages conversations whose one participant had no exact saved number but a correlated Details name the owner bound.
interface MessagesDirectIdentities { identities: number; linkedByReview: number }
interface MessagesProjection { dated: number; datedByListLabel: number; boundByPhone: number; boundByName: number; unmatched: number; missingParticipants: number }
interface GroupReviewMember { nodeId: string; contactKey?: string; rosterKeys: string[]; chartKey: string }
type NameSeparation = 'namesake' | 'conflicting-email' | 'conflicting-phone' | 'household-conflict' | 'owner-separate';
interface SheetNameDuplicate { contactKeys: [string, string]; reason: NameMatchReason | 'same-phone' | 'same-email' | 'shared-handle'; obvious: boolean }
interface NameGuard {
  reason: NameSeparation; nodeIds: ReadonlySet<string>; contactKeys: ReadonlySet<string>;
  scope: 'bucket' | 'contact' | 'pair' | 'root';
  evidence: { nodeIds: string[]; contactKeys: string[] };
}
interface ConnectionModel { nodes: GraphNode[]; groups: GraphNode[]; chats: GraphChat[]; linkedPhotos: Photo[]; selfIdentified: boolean; selfHidden: number;
  participantApprovals?: { photoUsed: number; photoUnused: number; selfUsed: number; selfUnused: number;
    promoted: { photo: Map<string, string | null>; self: Map<string, string | null> } };
  creationMethods?: ReadonlyMap<string, { email?: string; phone?: string }>;
  asOf: string | null; timeZone?: string | null; gmailHidden?: number | null; sameAsUnjoined?: number;
  // The build day rings count back from; absent, each chat ages against its own source snapshot day.
  ringDay?: string;
  buildAt?: string;
  contactFallbackDays?: ReadonlyMap<string, string>;
  nameMatches?: { autoJoined: number; keptApart: ReadonlySet<string>; guards?: ReadonlyMap<string, readonly NameGuard[]>;
    // Name joins to a Sheet contact by reason, and Sheet rows whose names obviously belong to one person.
    byReason?: Partial<Record<NameMatchReason, number>>; sheetDuplicates?: readonly SheetNameDuplicate[] };
  // Counts only. Distinct Instagram usernames shown without a display name, those named from the same account's saved
  // display name, joins to Sheet contacts by username evidence, Review links suggestions and people still shown by username.
  instagramHandles?: { shown: number; named: number; joined: number; suggested: number; unresolved: number };
  gmailNames?: { applied: number; conflicting: number; empty: number };
  // Not rendered: the Google name (Contacts, latest Gmail header, Other contacts) for each email address that has one.
  addressNames?: Map<string, string>;
  // Not rendered: Messages conversation UI ID to graph chat ID, and group member linkage counts for the private report.
  textThreadChats?: Map<string, string>;
  gmailDirect?: { owner: Set<string>; correspondents: Set<string>; chats: Map<string, string>; mailboxConflicts: ReadonlySet<string> };
  messagesRoster?: ReadonlyMap<string, { nodeId: string; chatId: string }>;
  activityDatesByChat?: Map<string, Set<string>>;
  nativeUtcDaysByChat?: Map<string, Set<string>>;
  exactContactKeysByChat?: Map<string, string>;
  whatsappContactKeysByNode?: ReadonlyMap<string, string>;
  whatsappGroupSizes?: ReadonlyMap<string, ReadonlyMap<string, number | null>>;
  ownerContactKeys?: ReadonlySet<string>;
  // Contacts from rejections whose recorded person no longer exists as one node; browser combines keep honoring them.
  rejectedSheetLinks?: string[];
  groupReviewMembers?: ReadonlyMap<string, readonly GroupReviewMember[]>;
  contactPhotos?: ReadonlyMap<string, string>;
  contactPortraitKeys?: ReadonlyMap<string, string>;
  // Small avatar thumbnails by saved photo file; photos without one are shown from the original.
  photoThumbnails?: ReadonlyMap<string, { small: { file: string; bytes: Buffer }; large: { file: string; bytes: Buffer } }>;
  photoCoverage?: { contacts: number; groupme: number; facebook: number; duplicatePortraitFiles: number;
    missing: { name: string; id: string }[]; groups: { instagram: number; messenger: number };
    byRing: { id: Ring; label: string; people: number; withPhoto: number }[] };
  latestSnapshotDays?: Map<string, string>;
  namedGroupChats?: ReadonlySet<string>;
  groupContactKeys?: ReadonlyMap<string, string>;
  // Native authors identified by saved contact key, not by a Muse roster slot or chart node.
  exactGroupActivityByChat?: ReadonlyMap<string, GroupActivity>;
  // Not rendered: Muse/native slot (`muse|source|record|position`) or Gmail `gmail|address` slot to node ID, owner slots,
  // and source record to chat ID; read only by the critical-field coverage gate.
  // `savedNamed`: Gmail addresses that saved contacts name, so the chart never gives them a Google name.
  fieldTrace?: { nodes: ReadonlyMap<string, string>; self: ReadonlySet<string>; chats: ReadonlyMap<string, string>;
    savedNamed: ReadonlySet<string> };
  messagesGroupMembers?: MessagesGroupMembers; messagesDirectIdentities?: MessagesDirectIdentities; messagesProjection?: MessagesProjection;
  // Private model evidence used to build the separate link review, never embedded in the chart.
  messagesTitleNameJoins?: MessagesTitleNameJoin[];
  linkEvidence?: Map<string, { members: ChartMember[]; accounts: Map<ChartMember, string>; profiles: string[]; legacyPhotoDigest?: string;
    trackingAccounts?: Map<string, string | null> }>;
  linkCaptureKeys?: ReadonlyMap<'messenger' | 'instagram', string>;
  reviewNameAccounts?: ReadonlyMap<string, string | null>;
  reviewNativeSlots?: ReadonlyMap<string, string | null>;
  reviewCaptureAccounts?: ReadonlyMap<string, string | null>;
  reviewRejectionAliases?: ReadonlyMap<string, string | null>;
  legacyTrackingKeys?: ReadonlyMap<string, string>;
  linkRosterRefs?: ReadonlySet<string> }
interface ConnectionOptions {
  collectCreationMethods?: boolean;
  observations: TextObservations | null;
  whatsapp?: import('../sources/whatsapp-metadata.ts').WhatsAppInput | null;
  buildAt?: string;
  muse?: MuseSource[];
  photos?: PhotoSet | null;
  timeZone?: string | null;
  photoLinks?: PhotoLinks | null;
  selfLinks?: SelfLinks | null;
  gmail?: GmailSource | null;
  peopleLinks?: PeopleLinks | null;
  contacts?: readonly SavedContact[] | null;
  googlePhotos?: GooglePhotoSet | null;
  gmailNames?: GmailNames | null;
  memberLinks?: MessagesMemberLinks | null;
  separateRosterSlots?: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>;
  participantIdentities?: ParticipantIdentities | null;
  collectLinkEvidence?: boolean;
  mailboxReviewRefs?: ReadonlySet<string>;
  exactIdentitiesOnly?: boolean;
}

export type { Platform, Ring, Kind, Photo, PhotoSet, MuseSource, PhotoLinks, SelfLinks, ChartMember, PersonMember, PeopleLinks, LinkRejection,
  ConfirmedPerson, ReviewPersonKey, SavedLinkRejection,
  GroupThreadMetadata, TextObservations, GraphNode, GraphChat, GroupReviewMember, MessagesGroupMembers, MessagesGroupLinkGap, MessagesDirectIdentities,
  NameSeparation, NameGuard, SheetNameDuplicate, MessagesTitleNameJoin, ConnectionModel, ConnectionOptions };
