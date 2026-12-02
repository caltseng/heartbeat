# Heartbeat engineering history

## Decision log

Rationale for engineering choices. Current [contracts](spec/contacts-work-items.md)
govern implemented behavior; [owner-approved privacy policy](privacy.md) governs
consent. Historical pending-item assumptions are superseded.

Keep this record at most 4,000 words. Update the relevant decision when a tradeoff
changes; do not append rows for each PR or repeat command/schema/test inventories.
Preserve stable CONTACTS headings and privacy constraints when consolidating.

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
bounded private handoff; its storage/retention/Muse rules do not lift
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
Google as the relationship store. One user-invoked read-only refresh is the design,
not delivered native refresh. Source changes cannot erase notes/history. Start
with supplied CSV and saved Messages/Muse snapshots; exact-export IDs are not
provider IDs or automatic cross-export reconciliation. Keep anonymous
conversations and inferred dates. No hosting, backend, source writes or
recurring automation.

Official `gwscli` Personal-mode client setup is normal owner setup, not
permission for credential extraction. Because of its search-only limits,
community `gws` is the owner-approved future full People transport; schemas,
dry runs and authentication remain distinct. No search-union completeness claim.

Muse, not Google Messages, is the selected Messenger/Instagram route; reuse its
canvas and settled scope. Submission, delivery, returned records and private
persistence are separate evidence; reconcile uncertain delivery before retries.
Missing records are not proof of missing access. Phone/email suggestions preserve
shared/stale ambiguity; a contacts import cannot attribute opaque Messages
conversations. Independent review and synthetic validation precede any
separately approved live preview.

### Branding

[Contract](spec/heartbeat-branding.md). Lossless PNG crops preserve the approved
artwork/background without tracing or resampling. Revisit only for an
owner-supplied vector master, transparency or larger output; never redesign
implicitly.

### CONTACTS-010

[Contract](privacy.md). Deny private import at the shared entry with the typed
fatal error/exit 1, before output, handoff reads, locks or snapshot changes,
including unavailable-only requests and user-asserted approval claims.

Generic future private storage uses a rolling 12-calendar-month retention
ceiling (event time for activity, retrieval time for identity-only snapshots);
unknown age cannot persist indefinitely and replay must not renew old events.
Explicit deletion covers inventoried inputs, derived files, provenance/history,
cursors and orphan identifiers, never restoring erased metadata or recursively
deleting checkout/root paths. Ordinary SSD deletion is not secure erase;
verified encryption remains required for this generic path. The manual-only
exception supersedes these rules only within its boundary. Revisit private import
only after independently reviewed source/run authority and enforceable controls,
not assertion flags.

### CONTACTS-011

[Contract](spec/contacts-google-capability.md). Select contact-only read-only
People list with explicit masks and externally reviewed account/self evidence.
Search is not a snapshot. CSV/vCard/Takeout need separate review; other endpoints
and OAuth/network setup are not implicit. Revisit through a reviewed route/scope
decision, never connected-access inference.

### CONTACTS-012

[Contract](spec/contacts-google-capability.md). Inject transport and synthetic
fixtures rather than ship HTTP/OAuth/private setup. Restart interrupted pagination instead of
durable per-page staging. Expire sync at seven days or recover once from
incremental 410. Retain projected
evidence only, with no inferred self matches; gaps stay conservative and partial,
with no destructive replacement of curated data. Revisit staging for measured
size, retry policy for an approved live transport. Synthetic tests are not live
API or completeness proof.

### CONTACTS-013

[Contract](spec/contacts-email.md). Gmail metadata gives IDs, header roles and
paging without body permission; accept partial enumeration instead of widening
to `gmail.readonly`. Other providers, tools and MBOX need their own gates.
Account mismatch is unsupported, never a fallback.

### CONTACTS-014

[Contract](spec/contacts-email.md). Scan accessible pages within
budget and filter sent time locally; metadata scope forbids `q`. A conservative
dependency-free header profile fails unsupported syntax rather than returning
empty success, and never substitutes `internalDate`. Thread kind defaults
unknown; direct evidence requires self/peer and no observed outsiders, since
hidden BCC prevents inference. Interpersonal needs explicit evidence, not
category labels or content classification. Coverage stays partial. Revisit
parser, memory, live transport or native history only with reviewed fixtures,
measurements, privacy gates or race-safe reconciliation.

### CONTACTS-015

[Contract](spec/contacts-text-messages.md). Selected Android/SyncTech local XML
exposes direction/time/MMS roles without hosting/pairing. Version pins are
references, not inspected-device facts. Other platforms or bridges need separate
review; selection grants no run or raw-content processing authority.

### CONTACTS-016

[Contract](spec/contacts-text-messages.md). Reject private manifests before native
XML reads; no transient body handling or approval-flag bypass. A fail-closed
dependency-free parser subset rejects DTD/entities and oversized input rather
than truncate. Bind exact archive bytes and reviewed mappings; time/content
hashes could collapse distinct messages. Unknown thread/history remains unknown.
Revisit compatibility only with reviewed fixtures; real conversion additionally
needs source/run, raw-content and enforceable protection gates.

### CONTACTS-017

[Contract](spec/contacts-messenger.md). Versioned offline JSON separates acquisition
from deterministic synthetic conversion; no verified personal API was found.
A future reader needs verified IDs/fields/history and separate authority.

### CONTACTS-018

[Contract](spec/contacts-messenger.md). Declared files/digests and reviewed
identity slots avoid heuristic discovery or name merging. Snapshot-local IDs are
not provider IDs. Immutable namespaces and overlap rejection prevent
double-counting; time/content dedup loses distinct events. Coverage stays unknown
with explicit evidence and nonzero exits. Revisit compatibility with separate
approved evidence; overlap reconciliation requires explicit reviewed translations.

### CONTACTS-019

[Contract](spec/contacts-whatsapp-format-gate.md). Narrow iOS Without Media TXT v1
is a design subset, not proof of the owner's platform or producer compatibility.
Archive-local ordinals avoid content/time/name
dedup. Source-zone/offset evidence is mandatory; ambiguous time remains
unsupported. Unknown history, no group fan-out. Metadata projection does not
approve raw-content processing or checkout storage. Revisit compatibility with
reviewed evidence and unchanged privacy gates.

### CONTACTS-020

[Contract](spec/contacts-whatsapp-format-gate.md). Fail acquisition for unresolved
sender/time/boundary evidence instead of partial quarantine repair. EOF, row counts,
rosters and caps never prove history or direct recipients. Revisit quarantine,
overlap translation or compatibility only through reviewed contracts.

### CONTACTS-021

[Contract](spec/contacts-source-revisions.md). Additive revision DAG and separate
current projection preserve originals; no last-retrieved-wins. Links/tombstones
retain evidence; mutations are not new messages. Coverage stays scoped, with no
source-wide completeness upgrade. Membership never implies historical interaction.
No fuzzy dedup or retroactive destructive merging. Revisit only with explicit
contracts, not guessed source evidence.

### CONTACTS-022

[Contract](spec/contacts-identity-review.md). Separate versioned overlay with exact
snapshot digest preserves sources/notes. Register identities separately, even with
matching names/addresses; accept explicit connected reviewed evidence with
conservative normalization. Retain canonical IDs/aliases, original references and
history; never reassign notes silently. Households are optional and explicit.
Inactive links and changed metadata need explicit review, not raw fallback.
Do not copy private notes into JSON history. Revisit semantics through specified
product/migration contracts; private use still needs real protection and consent.

### CONTACTS-023

[Contract](spec/contacts-aggregation.md). Pure reducer plus thin immutable CLI,
not reimport, mutable cache or database. Pin explicit review revision and exact
collection bytes, not latest-mapping defaults. Direct primary roles only; no
CC/broadcast fan-out or pairwise group expansion. No invented buckets or
partial-to-complete promotion. Revisit metrics explicitly; scale only when
measured.

### CONTACTS-024

[Contract](spec/contacts-period-summary.md). Compose the existing reducer into one
immutable report shared by every view, not AI totals or a competing store.
Known-zero requires certified complete coverage; retain the whole peer cohort
without importance ranking.
Revisit through specified reducer/source contracts, not consumer-specific totals.

### CONTACTS-025

[Contract](spec/contacts-local-graph.md). Render exact pinned report bytes, not raw
collection or recalculated totals. Display thresholds are defaults, not
relationship tiers. Progressive offline SVG with one CSP-hash-pinned script; no
hosting, fetches, remote assets, framework or executable data interpolation;
never clip away cohorts or merge names. Revisit usability with synthetic evidence
or measured size, never private access.

### CONTACTS-026

[Contract](spec/contacts-opportunities.md). Compare adjacent equal windows from one
exact snapshot/mapping, not population ranks or relationship scores. Default
thresholds are explainable proposals, not universal significance. Suppress
uncertain/asymmetric declines instead of treating absent as zero. Curated
rhythms never use message resets or a combined priority score. Revisit thresholds
with owner synthetic feedback or explicitly defined evidence.

### CONTACTS-027

[Contract](spec/contacts-curated-records.md). Canonical reviewed households are the
sole membership authority; curation references stable IDs separately. Preserve
append-only exact original notes and explicit connections. No automatic
extraction, inferred dates or rewriting originals. Groups/rhythms are explicit
preferences, not chat rosters, tiers or schedules. No network-filesystem,
cross-file-lock, encryption or historical reconstruction claims. Private note
content needs separate consent, not metadata policy. Keep curation outside purge
inventory. Revisit corrections/retention only through audited supersession.

### CONTACTS-028

[Contract](spec/contacts-reconnection-review.md). Reuse summary/curation directly;
follow-ups/deferrals/links use a separate atomic overlay, not prose extraction or
duplicated aggregation.
Due/deferral logic never resets rhythms. No inferred meaningful connections,
events or answered prayer. Use attributed thread IDs and explicitly saved links,
not guessed provider URLs. No public export/approval bypass. Revisit only with
specified evidence and separate applicable content authority.

### CONTACTS-029

[Contract](spec/contacts-prayer-triage.md). Separate overlay returns exact original
notes beside explicit caller interpretation; no classifier certifies grounding.
Status starts unknown; only confirmed updates set it. Time never implies
answered/resolved. Plans are editable, updates append-only, with no
cadence/priority job. Prayer is private-local-only, absent from curation/outreach
outputs. Metadata consent cannot authorize notes; no exporter, redaction heuristic
or approval flag substitutes for content/sharing policy. Revisit only with
separate review and enforceable controls.

### CONTACTS-030

[Contract](spec/contacts-life-update-audience.md). One local JSON audience with
separate finalization, not campaigns/sending. Explicit household selection and
individual reasons/wording; no frequency/group/belief scores or inferred religious
labels; null is unknown and notes stay unexposed. Require explicit current address
choice; ambiguous addresses block finalization. Real wording/preferences require
separate content/source/run authorization and verified controls. Revisit only
through reviewed policy, never automatic re-finalization.

### CONTACTS-031

[Contract](spec/contacts-local-workflow.md). Reuse collection request v1, not a new
orchestrator/config source. Keep reviewed/derived files separate with exact pins.
Artifact guards cover actual producer/staging/lock aliases; no blanket
private-store approval. Manual replay/resume; no automatic lock breaking, backup,
schedule or retention jobs. Revisit orchestration only when it removes actual
duplication; new output paths need explicit guard coverage, never public
sanitization.

### CONTACTS-032

[Contract](spec/contacts-source-operations.md). Operate synthetic handoffs using
existing IDs/revisions/locks, not credentials/live integrations. Freshness is
configurable display evidence; incomplete stays stale. Retention uses UTC
calendar months; original age never renews. Evict all inventoried cache/derived
identifiers while preserving opaque curated files; no restoring erased snapshots.
No recursive directory removal, recurring cleanup or hostile concurrent-path
guarantee. Revisit selective deletion only with complete inventories and
owner-reviewed semantics; verify real Windows protection/backups before any
private route is enabled.
