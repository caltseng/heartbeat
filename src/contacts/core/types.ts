export interface Revision {
  id: string;
  supersedes: string | string[] | null;
}

export interface Address {
  type: string;
  value: string;
}

export interface SourceRecord {
  type: string;
  idKind?: string;
  isSelf?: boolean;
  deleted?: boolean;
  displayName?: string;
  addresses?: Address[];
  kind?: string;
  title?: string;
  threadKey?: string;
  identityKey?: string;
  validFrom?: string;
  validUntil?: string;
  senderKey?: string;
  timestamp?: string;
  channel?: string;
  eventType?: string;
  recipients?: { identityKey: string; role: string }[];
  classification?: string;
  targetKey?: string;
  start?: string;
  end?: string;
  completeness?: string;
  basis?: string;
}

export interface Provenance {
  connector: string;
  inputDigest: string;
  originalId?: string;
  sourceRecord?: Record<string, unknown>;
  pageCursor?: string;
  retrievedAt?: string;
  overlapReview?: string;
  context?: { threadRevision: string; threadKind: string };
}

export interface RecordEntry {
  record: SourceRecord;
  provenance?: Provenance[];
  revisions?: StoredRevision[];
  revision?: string;
  editedBy?: string[];
  deletedBy?: string[];
}

export interface StoredRevision extends Revision {
  record: SourceRecord;
  provenance: Provenance[];
}

export interface CompactRecordEntry {
  revisions: StoredRevision[];
}

export interface ReconciliationReference {
  revision: string;
  editedBy: string[];
  deletedBy: string[];
}

export interface CanonicalPerson {
  label?: string;
  mergedInto: string | null;
  noteRefs?: string[];
}

export interface Household {
  label: string;
  people: string[];
}

export interface Group {
  label: string;
  households: string[];
  people?: string[];
}

export interface CuratedNote {
  originalText: string;
  capturedAt: string;
  encounteredOn: string | null;
  households: string[];
  people?: string[];
  groupId?: string;
}

export interface Connection {
  occurredOn: string;
  capturedAt: string;
  households: string[];
  people?: string[];
  groupId: string | null;
  noteIds: string[];
  context: string;
}

export interface Rhythm {
  intervalDays: number | null;
  intervalMonths?: number | null;
  reason: string;
}

export interface PrayerRequest {
  text: string;
  noteIds: string[];
  capturedAt: string;
  recordedOn: string;
  updates: {
    id: string;
    text: string;
    noteIds: string[];
    status: string | null;
    statusConfirmed: boolean;
    capturedAt: string;
  }[];
  originalNotes?: Record<string, CuratedNote>;
  status?: string;
  needsStatusReview?: boolean;
}

export interface FollowUp {
  text: string;
  noteIds: string[];
  dueOn: string | null;
  completedOn: string | null;
  householdId: string;
}

export interface Deferral {
  until: string;
  reason: string;
}

export interface Checkpoint {
  periodSignature: string;
  nextCursor: string | null;
  finished: boolean;
}

export interface SourceReport {
  source: string;
  account: string;
  connector: string;
  status: string;
  retrievedAt: string | null;
  observedOnly?: boolean;
  error?: { code: string; message?: string };
  upstreamErrors?: { code: string; retryable: boolean }[];
  reason?: string;
  coverage?: Coverage & { kind?: 'identity-snapshot' | 'activity-interval' };
  lastKnownCoverage?: SourceReport['coverage'];
  lastKnownStatus?: string;
  persistedPages?: number;
  duplicateRecords?: number;
  paginationComplete?: boolean;
  nextCursor?: string | null;
  threadCoverage?: SourceRecord[];
  threadCoverageMode?: string;
  transport?: string;
}

export interface ReviewRequest {
  schemaVersion: number;
  dataClass: string;
  collection: string;
  output: string;
  expectedRevision?: number;
  collectionDigest?: string;
  reason?: string;
  operations?: Record<string, unknown>[];
}

interface SheetProfile {
  displayName: string | null;
  addresses: Address[];
  isSelf: boolean;
  // Present only when the Sheet has the optional friendship_tags column.
  friendshipTags?: string[];
}

export interface SheetDirectory {
  source: 'google-sheets';
  spreadsheetId: string;
  inputDigest: string;
  profiles: Record<string, SheetProfile>;
  monthRhythms: Record<string, number | null>;
}

export interface MappingView {
  people: Record<string, CanonicalPerson>;
  assignments: Record<string, string>;
  households: Record<string, Household>;
  directory?: SheetDirectory;
}

export interface IdentityReviewState {
  schemaVersion: number;
  dataClass: string;
  revision: number;
  collectionDigest: string | null;
  identityDigests: Record<string, string>;
  inactiveIdentityKeys: string[];
  view: MappingView;
  history: { revision: number; before: MappingView; [field: string]: unknown }[];
}

export interface ReviewResult {
  heading: string;
  file?: string;
  revision: number;
  collectionDigest: string;
  view?: MappingView;
  identities?: (SourceRecord & { key: string; personId: string; suggestedPersonId: string })[];
  sourceIdentities?: (SourceRecord & { key: string; personId: string; suggestedPersonId: string })[];
  changedIdentityKeys?: string[];
  unassignedPersonIds?: string[];
  inactiveIdentityKeys: string[];
  sources: SourceReport[];
  reconciliationRequired: boolean;
  excludedIdentityKeys: string[];
  collisions: { key: string; revisions?: string[] }[];
  unresolvedTargets: string[];
  pendingTargets: string[];
  exitCode: number;
}

export interface HandoffRecord {
  id?: string;
  idKind?: string;
  revision?: Revision;
  isSelf?: boolean;
  deleted?: boolean;
  displayName?: string;
  addresses?: Address[];
  kind?: string;
  title?: string;
  threadId?: string;
  identityId?: string;
  validFrom?: string;
  validUntil?: string;
  senderId?: string;
  timestamp?: string;
  channel?: string;
  eventType?: string;
  recipients?: { identityId: string; role: string }[];
  classification?: string;
  targetId?: string;
}

export interface Coverage {
  start: string | null;
  end: string | null;
  completeness: string;
  basis: string;
}

export interface HandoffPage {
  cursor: string | null;
  nextCursor: string | null;
  retrievedAt: string;
  identities: HandoffRecord[];
  threads: HandoffRecord[];
  memberships: HandoffRecord[];
  events: HandoffRecord[];
  threadCoverage?: (Coverage & { threadId: string })[];
}

export interface Snapshot {
  profile: string;
  archiveRef: string;
  sha256: string;
  ledgerDigest: string | null;
  threadId?: string;
  metadataDigest?: string;
}

export interface Handoff {
  schemaVersion: number;
  dataClass: string;
  source: string;
  account: string;
  connector: string;
  coverage: Coverage;
  pages: HandoffPage[];
  errors?: { code: string; retryable: boolean }[];
  snapshot?: Snapshot;
}

export interface RequestedSource {
  source: string;
  account: string;
  connector: string;
  mode: string;
  input?: string;
  status?: string;
  reason?: string;
}

export interface CollectionRequest {
  schemaVersion: number;
  dataClass: string;
  period: import('./period.ts').PeriodRequest;
  output: string;
  sources: RequestedSource[];
  resume?: boolean;
  maxPages?: number;
  overlapReview?: {
    revision: string;
    reviewedAt: string;
    basis: string;
    mappings: { source: string; account: string; connector: string; type: string; id: string; targetId: string }[];
  };
}

export interface ReconciledRecord extends ReconciliationReference {
  record: SourceRecord;
}

export interface Reconciliation<T = ReconciledRecord> {
  schemaVersion: number;
  records: Record<string, T>;
  collisions: { key: string; revisions: string[] }[];
  unresolvedTargets: string[];
  pendingTargets: string[];
}

export interface CollectionManifest {
  schemaVersion: number;
  dataClass: string;
  collectedAt: string;
  period: import('./period.ts').ResolvedPeriod | null;
  status: string;
  sources: SourceReport[];
  identityMappingRevision?: number | null;
  unresolvedIdentityKeys: string[];
  reconciliationRequired?: boolean;
  limitations: string[];
}

export interface CollectionState {
  schemaVersion: number;
  dataClass: string;
  recordStorage?: never;
  records: Record<string, RecordEntry>;
  reconciliation?: Reconciliation;
  checkpoints: Record<string, Checkpoint>;
  manifest?: CollectionManifest;
  history: {
    collectedAt?: string;
    period?: CollectionManifest['period'];
    status?: string;
    sources: SourceReport[];
  }[];
  overlapReviews?: NonNullable<CollectionRequest['overlapReview']>[];
  textArchives?: Record<string, Snapshot>;
  whatsappArchives?: Record<string, Snapshot>;
  operations?: {
    schemaVersion: number;
    asOf: string;
    cutoff: string;
    deletedThrough?: string | null;
    pendingArtifacts?: string[];
  };
}

export interface CompactCollectionState extends Omit<CollectionState, 'recordStorage' | 'records' | 'reconciliation'> {
  recordStorage: string;
  records: Record<string, CompactRecordEntry>;
  reconciliation?: Reconciliation<ReconciliationReference>;
}
