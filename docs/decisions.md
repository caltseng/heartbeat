# Heartbeat engineering history

## Decision log

Consolidated rationale for the 2026-11-24/25 engineering choices and subsequent
local-preview direction. Current [contracts](spec/contacts-work-items.md) govern
implemented behavior; [owner-approved privacy policy](privacy.md) governs consent.
Historical pending-item assumptions are superseded, not current execution status.
Git history retains the original per-item tables and validation narratives.

Keep this record at most 4,000 words. Update the relevant decision when a tradeoff
changes; do not append rows for each PR or repeat command/schema/test inventories.
Those belong in the owning contract and tests. Preserve stable CONTACTS headings
for inbound links and retain privacy constraints when consolidating.

### Shared boundaries

These apply to every decision below. None approves accounts/devices/browser
sessions, credentials, raw-content processing, private imports, remote AI, sending,
source writes, pairing, implicit installation/setup or schedules. Synthetic
fixtures, ignored folders, consent booleans and green tests cannot verify authority
or OS protection. Private denial must precede dependent source/path/output access;
sanitize fatal diagnostics and preserve nonzero partial/failure exits. Never label
real data synthetic or commit generated operational artifacts, configuration,
metadata, reports/maps or images. No public product means absent/empty public
output, not a sanitizer or public export pipeline.

The separately approved [manual V0](spec/contacts-manual-retrieval.md) ends at a
bounded private handoff; its revised storage/retention/Muse rules do not lift
importer/converter/downstream guards. Private generic workflows still require
exact source/account and EACH-run authority, enforceable local protection and
the applicable content/retention boundary before acquisition. Metadata permission
does not authorize notes, prayer content, wording/preferences or transient native
body processing. No arbitrary account/credential/remote-AI access follows from
local output support. Review any new route/producer/field separately.

Preserve provenance, original source evidence and explicit unknown/partial
coverage. Missing is not zero; EOF, a cursor, requested dates or row counts do
not certify upstream history. Never infer identity by display name, direct
interactions from group membership, interpersonal email from absent bulk headers,
meaningful connections from volume, beliefs or relationship quality. Preview-only
owner-confirmed/rule joins remain separate from canonical identity review.
No automatic actions or source-observed resets of curated connection dates.
Digests pin bytes, not authenticity.

### Local contacts and dashboard direction (2026-11-26)

[Selected design](spec/contacts-retrieval-plan.md#local-contacts-store-and-dashboard-selected-design),
[preview contract](spec/contacts-preview.md) and
[policy boundary](privacy.md#approved-local-contacts-and-dashboard-design).

Use local JSON with stable canonical IDs and independent curated records, not
Google as the relationship store. One user-invoked read-only refresh is the design;
native full/incremental refresh is not delivered merely by design approval.
Source changes cannot erase notes/history. Start with supplied CSV and saved
Messages/Muse snapshots; exact-export IDs are not provider IDs or automatic
cross-export reconciliation. Keep anonymous conversations and inferred dates.
No hosting, backend, source writes or recurring automation.

Official `gwscli` Personal-mode client creation/download/registration is acceptable
normal owner setup, not an application-publication requirement or permission for
credential extraction. After its search-only limitations were verified, community
`gws` became the owner-approved future full People transport; the clients' schemas,
dry runs and authentication remain distinct. No search-union completeness claim.

Muse is the selected Messenger/Instagram route, not Google Messages; reuse its
canvas and settled scope. Submission, delivery, returned records and private
persistence are separate evidence. Reconcile uncertain delivery before retries;
missing records are not proof of missing access. Instagram remains distinct.
Phone/email suggestions preserve shared/stale ambiguity; a contacts import cannot
attribute opaque Messages conversations. Independent implementation review and
synthetic validation precede any separately approved live preview.

### Branding

[Contract](spec/heartbeat-branding.md). Lossless PNG crops preserve the approved
artwork/background without tracing or resampling. Original checks compared crop
pixels and links. Revisit only for an owner-supplied vector master, transparency
or larger output; never redesign implicitly.

### CONTACTS-010

[Contract](privacy.md). Deny private import at the shared entry with the typed
fatal error/exit 1, before output, handoff reads, locks or snapshot changes.
Unavailable-only private requests and user-asserted approval claims are denied
too; schema-v1 synthetic behavior remains intact.

For generic future private storage, retention is a rolling 12-calendar-month
ceiling at time of use: event time for activity, retrieval time for identity-only
snapshots; unknown age cannot persist indefinitely. Replay/retrieval must not
renew old events. Explicit local deletion covers inventoried inputs, derived
files, provenance/history, cursors and orphan identifiers; do not restore erased
metadata or recursively delete checkout/root paths. Ordinary SSD deletion is not
secure erase; verified encryption remains required for this generic path.
CONTACTS-032 exercises synthetic retention/purge, not real protection/consent.
The owner's later manual-only exception supersedes these storage/retention rules
only within that boundary. Revisit private import only after independently
reviewed source/run authority and enforceable controls, not assertion flags.

### CONTACTS-011

[Contract](spec/contacts-google-capability.md). Select contact-only read-only
People list with explicit masks and externally reviewed account/self evidence.
Search is not a snapshot. CSV/vCard/Takeout need separate format/content/stable-ID
review; profile/directory/lookup endpoints and OAuth/network setup are not implicit.
Revisit through a reviewed route/scope decision, never connected-access inference.

### CONTACTS-012

[Contract](spec/contacts-google-capability.md). Inject transport and synthetic
CLI fixtures rather than ship HTTP/OAuth/private setup artifacts. Complete atomic
generations persist immutable handoff before checkpoint; restart interrupted
pagination rather than add durable per-page staging. Preserve original full-sync
age, expire at seven days or recover once from incremental 410; bounded mock
retries are not production quota policy.

Retain projected evidence only, primary-only disambiguation, no inferred self
matches; limits/revisions/deletions/aliases/full-resync absence stay conservative
and partial. No destructive replacement of curated data. Revisit staging for
measured snapshot size, retry policy for an approved live transport, and revision
reconciliation through its explicit contract. Paging/expiry/replay/rollback tests
are synthetic, not live API or completeness proof.

### CONTACTS-013

[Contract](spec/contacts-email.md). Gmail metadata gives IDs, header roles and
paging without body permission. Accept partial enumeration instead of widening
to `gmail.readonly` for search. Microsoft Graph needs its own gate; generic tools
need verified fields/paging/coverage and MBOX needs a content boundary.
Account mismatch is unsupported, never a fallback. Selection proves no real account.

### CONTACTS-014

[Contract](spec/contacts-email.md). Synthetic injected native transport exercises
list/get/conversion without credentials/network. Scan accessible pages within
budget, include spam/trash, exclude drafts, filter sent time locally; metadata
scope forbids `q` and old-looking pages do not justify stopping.

A conservative dependency-free mailbox/date profile rejects unsupported syntax,
ambiguous senders, invalid/future dates and unknown `-0000`; never substitute
`internalDate`. Unsupported syntax fails the page, not an empty success.
Thread kind defaults unknown; reviewed direct evidence requires self/peer and
no observed outsiders, since hidden BCC prevents inference from visible pairs.
Keep bulk/automated/unclassified separate; interpersonal needs explicit evidence,
not category labels or content classification.

Immutable handoff/checkpoint publication binds policy/period and retained events;
coverage stays partial. Revisit a parser extension with reviewed syntax fixtures,
large-scan memory with measured workload, live transport with privacy gates, and
native history with explicit race-safe reconciliation. Mock failures/resume and
CLI tests do not establish production support.

### CONTACTS-015

[Contract](spec/contacts-text-messages.md). Selected Android/SyncTech local XML
exposes direction/time/MMS roles without hosting/pairing. Android 14 and 10.30.009
are reference pins, not inspected-device facts. Other platforms, live bridges
or formats need separate access/schema review; selection grants no run or
raw-content processing authority.

### CONTACTS-016

[Contract](spec/contacts-text-messages.md). Reject private manifests before native
XML reads; no transient body handling or approval-flag bypass. A fail-closed
dependency-free subset requires the producer/acquisition pins and rejects
DTD/entities/unsupported layouts. Bound input to 32 MiB, 100,000 elements, depth
16; reject rather than truncate.

Bind exact archive bytes and reviewed mappings in the existing transaction;
time/content hashes could collapse distinct messages. Preserve good metadata
with ordinal-only setup errors where supported, otherwise fail before publication.
Unknown thread/history remains unknown. Revisit parser/size/producer compatibility
only with reviewed fixtures and explicit bounds; real conversion additionally
needs source/run, raw-content and enforceable protection gates.

### CONTACTS-017

[Contract](spec/contacts-messenger.md). Versioned offline JSON separates acquisition
from deterministic synthetic conversion; no verified personal API was found.
A future reader needs verified IDs/roles/fields/paging/history and separate
authority. Producer layout/encrypted backup compatibility remain unverified.

### CONTACTS-018

[Contract](spec/contacts-messenger.md). Standard-library synthetic profile,
declared files/digests and reviewed identity slots avoid heuristic discovery or
name merging. Reject root/descendant redirection, not legitimate OS aliases
above the export root. Snapshot-local IDs are not provider IDs.

Immutable namespaces and bidirectional overlap rejection prevent additive changed
exports from double-counting; time/content dedup loses distinct events. Coverage
stays unknown with explicit unsupported/truncated/encrypted/missing evidence and
nonzero exits. Revisit native profile/identity compatibility with separate approved
evidence; overlap reconciliation requires explicit reviewed translations, not
account aliases or presumed shared revision support.

### CONTACTS-019

[Contract](spec/contacts-whatsapp-format-gate.md). Narrow iOS Without Media TXT v1
is a design subset, not proof the owner uses iOS or a producer is compatible.
Archive-local ordinals plus reviewed ledger/registry avoid content/time/name
dedup. Source-zone/offset evidence is mandatory; ambiguous time/travel and other
grammars remain unsupported. Unknown history, no group fan-out.

Without Media, supplied files and metadata projection do not approve raw-content
processing or checkout storage. Revisit platform/precision/producer compatibility
with reviewed evidence and unchanged privacy gates; same-thread re-exports need
explicit native-overlap reconciliation or genuine provider IDs.

### CONTACTS-020

[Contract](spec/contacts-whatsapp-format-gate.md). Fail acquisition for unresolved
sender/time/boundary evidence instead of introducing partial quarantine repair.
Registry plus importer binding reserves before publication and recovers by exact
replay; metadata handoffs are separate from synthetic audit evidence.
Bounds/non-profile rejection avoid compatibility guessing. EOF, min/max rows,
rosters and numeric caps never prove history or direct recipients.
Revisit quarantine, overlap translation or compatibility only through reviewed
contracts; shared revision support alone does not authorize them. Synthetic
pre-native-read denial covers native/registry/output paths.

### CONTACTS-021

[Contract](spec/contacts-source-revisions.md). Additive schema-v1 revision DAG
and separate current projection preserve originals; no last-retrieved-wins.
Target links/tombstones retain evidence: absent historical targets are pending,
broken present links block reconciliation, mutations are not new messages.
Thread coverage remains scoped, legacy coverage inherited; no source-wide
completeness upgrade. Membership observations never imply historical interaction.
Private immutable connector-specific reviewed translations apply before import;
no fuzzy dedup or retroactive destructive merging. Revisit ancestry, interval
unions, membership corrections or already-imported alias migration with explicit
contracts, not guessed source evidence.

### CONTACTS-022

[Contract](spec/contacts-identity-review.md). Separate versioned overlay with exact
snapshot digest preserves sources/notes. Register identities separately, including
matching names/addresses; accept explicit connected reviewed evidence with
conservative normalization, no region/alias guesses. Retain canonical IDs/aliases,
original references and split/latest-undo history; never reassign notes silently.
Households are optional/explicit, at most one per person; conflicts block merges
and splits do not inherit membership. Use current reconciled source projection;
tombstone/missing/collision links stay inactive and changed metadata needs explicit
refresh, not raw fallback. Do not copy private notes into JSON history.
Revisit canonical/household/normalization semantics through specified product/
migration contracts; private use still needs real protection and consent.

### CONTACTS-023

[Contract](spec/contacts-aggregation.md). Pure reducer plus thin immutable CLI,
not reimport, mutable report cache or database. Pin explicit review revision and
exact collection bytes; use reconciled/event-time provenance, not latest-mapping
defaults or historical reconstruction claims. Count observed deleted originals,
exclude mutations/system and separate bulk/automated/unclassified.

Direct primary roles only; no CC/broadcast fan-out or pairwise group expansion.
Group sender/shared-thread-date evidence and passive membership stay distinct.
Dates union across channels; no invented empty buckets, summed active days or
partial-to-complete promotion. Revisit metrics/deletion/cohorts explicitly,
scale only when measured; future real retention still applies.

### CONTACTS-024

[Contract](spec/contacts-period-summary.md). Compose the existing reducer into one
immutable report shared by every view, not AI totals or a competing store.
Expand civil dates with exact clipped bounds, not fixed 24-hour steps. Known-zero
requires reducer-certified complete coverage; retain entire peer cohort without
importance ranking or message-partition claims per person. Every standalone view
keeps digest/context/exclusions/freshness relative to as-of, not arbitrary freshness
thresholds. Share atomic no-replace persistence. Revisit calendar/coverage/cohort
changes through specified reducer/source contracts, not consumer-specific totals.

### CONTACTS-025

[Contract](spec/contacts-local-graph.md). Render exact SHA-256-pinned report bytes,
not raw collection or recalculated totals. Direct-date proportions use 50%/20%
display defaults, not relationship tiers; group/unknown/inactive stay categorical.
Progressive offline SVG, one fixed CSP-hash-pinned script and native fallback
supersede the old no-script-only contract. No hosting, fetches, remote assets,
framework or executable data interpolation; never clip away cohorts.
Canonical IDs/report-order labels avoid rereading names or merging them.
Atomic no-replace output extends existing artifact guards. Revisit display
thresholds/usability with synthetic evidence or measured size, never private access.

### CONTACTS-026

[Contract](spec/contacts-opportunities.md). Compare adjacent equal elapsed windows
from one exact snapshot/mapping, not population ranks or relationship scores.
Defaults: 28 days, eight baseline direct messages on four dates, ratio at most
0.5; these are explainable proposals, not universal significance.
Complete global evidence and represented selected channels are required in both
windows; suppress uncertain/asymmetric declines instead of treating absent as zero.
Curated rhythms use separate civil dates and occurred/captured bounds, never
message resets or a combined priority score. One immutable private report reuses
validated curated inspection. Revisit thresholds with owner synthetic feedback,
normalization or per-person coverage only with explicitly defined evidence.

### CONTACTS-027

[Contract](spec/contacts-curated-records.md). Canonical reviewed households are the
sole membership authority; curation references stable IDs separately. Preserve
append-only exact original notes and explicit connections, separating capture
instants from user encounter dates. No automatic extraction, inferred dates or
rewriting originals. Groups/positive-day rhythms are explicit preferences, not
chat rosters, global tiers or schedules.
Atomic JSON pins canonical digest/curation revision; no network-filesystem,
cross-file-lock, encryption or historical reconstruction claims.
Private note content needs separate consent, not metadata policy. Keep curation
in its own directory outside purge inventory; do not whitelist root locks/temp
files as cache exceptions. Revisit corrections/retractions/retention only through
audited supersession and coordinated persistence contracts.

### CONTACTS-028

[Contract](spec/contacts-reconnection-review.md). Reuse summary/curation directly;
follow-ups/deferrals/links use a separate locked atomic overlay, not prose
extraction or duplicated aggregation. Five-row evidence-category order with ID
ties and visible overflow is a display default, not owner ranking policy.
Civil-day due/deferral logic never resets rhythms. Explicit household-note evidence
grounds commitments; no inferred meaningful connections, events or answered prayer.
Use attributed thread IDs and explicitly saved HTTPS links, not guessed provider
URLs or live-link verification. Immutable private reports and sanitized exits;
no public export/approval bypass. Revisit size/order, source links or richer
content only with specified evidence and separate applicable content authority.

### CONTACTS-029

[Contract](spec/contacts-prayer-triage.md). Separate overlay returns exact original
notes beside explicit caller interpretation. No classifier certifies grounding.
Status starts unknown; only confirmed updates set it, ambiguity retains the last
confirmation. Time never implies answered/resolved. Ordered request-ID plans are
editable/emptyable, with append-only updates, no cadence/priority job.
Reuse digest/revision guards and dedicated atomic persistence, without cross-file
or network safety claims. Prayer is private-local-only, absent from independent
curation/outreach outputs. Metadata consent cannot authorize notes; no exporter,
redaction heuristic or approval flag substitutes for content/sharing policy.
Revisit extraction/retraction only with separate review and enforceable controls.

### CONTACTS-030

[Contract](spec/contacts-life-update-audience.md). One local JSON audience with
whole-document edits and separate finalization, not campaigns/sending. Explicit
household selection and individual reasons/wording, no frequency/group/belief
scores or inferred religious labels; null is unknown and notes stay unexposed.
Require explicit current address choice; lowercase mailbox only, no plus/dot
folding or external validation. Duplicate/ambiguous addresses block finalization.
Bind mutations/review to exact inputs/revision; partial unrelated sources stay
explicit without inventing history. Real wording/preferences require separate
content/source/run authorization and verified controls. Revisit identity/conflict
semantics only through reviewed policy, never automatic re-finalization.

### CONTACTS-031

[Contract](spec/contacts-local-workflow.md). Reuse collection request v1, not a new
orchestrator/config source. Keep reviewed/derived versioned files separate with
exact pins; preserve landed producers/reconciliation/entry points and reserved
aggregate names. Artifact guards cover actual producer/staging/lock aliases,
including force-added ignored files; no blanket private-store approval.
Manual replay/resume/regeneration, no automatic lock breaking, backup, schedule
or retention jobs. Revisit orchestration only when it removes actual duplication;
new artifacts/output paths need explicit guard coverage, never public sanitization.

### CONTACTS-032

[Contract](spec/contacts-source-operations.md). Operate synthetic handoffs using
existing IDs/revisions/locks, not credentials/live integrations. Seven-day
freshness is configurable display evidence; incomplete stays stale. Retention uses
UTC calendar months, not report zone or 365 days; original age never renews.
Evict all inventoried cache/provenance/derived identifiers while preserving opaque
curated files, not selective graph surgery or indefinite tombstones.
External files are outside managed inventory. Retain only time fences; no
restoring erased snapshots or newly fetched old events. Durable pending purge
and explicit dead-PID lock recovery avoid rollback restoration, recursive
directory removal and recurring cleanup. No hostile concurrent-path guarantee.
Revisit selective deletion only with complete reference/age inventories and
owner-reviewed semantics; verify real Windows protection/backups before any
private route is enabled.
