# Heartbeat source revisions and overlap reconciliation

CONTACTS-021 implements additive schema-v1 handoff/store fields in the existing
local collector. These are delegated engineering decisions (2026-11-24), **not
owner-approved privacy policy or permission for source/account access**. Only
synthetic fixtures have been exercised. CONTACTS-010 and separate source/run
authorization still gate real data. There is no network acquisition, source
write, sending, scheduling, canonical person merge, numerical reducer or renderer.
Requests, reviews, handoffs, snapshots and generated outputs remain private.
The [owner-approved CONTACTS-010 policy](../privacy.md) remains authoritative:
private collection is disabled before handoff/output access, and synthetic
display/title fields here do not expand the approved real-data metadata set.

## Revisions and immutable evidence

Revision, provenance and reconciliation shapes: `Revision`, `Provenance`,
`StoredRevision` and `Reconciliation` in [`types.ts`](../../scripts/contacts/types.ts);
runnable examples: [`collect.test.ts`](../../scripts/contacts/collect.test.ts).

- Legacy records without a revision are named `$initial`; the first explicit
  revision supersedes null (or `$initial` to revise a legacy observation).
- Revision IDs are scoped to the namespaced record key, not ordered lexically or
  by retrieval time. A predecessor must already exist in the store or earlier in
  the page. Replay is idempotent; reusing an ID with different metadata or
  predecessors fails the page without advancing its checkpoint. Changed legacy
  records still fail rather than silently becoming updates.
- Each revision keeps immutable metadata and version-specific provenance. Event
  provenance pins the observed thread revision/kind, so a later thread rename or
  reclassification is never mistaken for historical evidence. Older snapshots'
  provenance is retained, not retroactively fabricated.

Read the unique current version through `reconciliation`, never the first
stored revision. Two children of the same predecessor, or separate
roots, are unresolved branches, not last-write-wins. They appear in
`reconciliation.collisions` and are excluded from that current view. An explicit
resolution revision may supersede both, keeping both observations and its own
evidence.
`manifest.reconciliationRequired` makes the overall manifest partial (exit 2)
while any revision collision or broken mutation target link remains. Consumers
must honor this flag and must not claim reconciled totals from such a store.
Absent historical targets are informational `pendingTargets`, not broken links,
and do not prevent complete collection of an otherwise covered period/source.

Identity and thread tombstones use `deleted:true` on an explicit revision, with
the normal identity/thread required fields. They never erase source history,
memberships, events, or separately curated records. A later explicit revision may
record `deleted:false`; source deletion is not local secure erasure or retention
policy. Curated records are outside this item's implementation.

## Edits and deletions

Edit/deletion events keep their own event ID and require `targetId`, the original
message ID in the same source/account namespace. Their normal timestamp is the
mutation instant, not a replacement of the original message time. Translation
applies to targets as well as event, thread, sender and recipient references.
Targets may arrive later: targets absent from the store appear in
`reconciliation.pendingTargets` without setting `reconciliationRequired`. An
export may legitimately mutate a historical message outside the imported period;
this must not permanently make unrelated sources/periods partial. Pending links
resolve automatically if their target arrives. Present but conflicting,
non-message, wrong-thread/channel or chronologically impossible targets stay in
`reconciliation.unresolvedTargets` and still require reconciliation.
Legacy untargeted edits/deletions are retained but likewise unresolved.

The current message exposes `editedBy` and `deletedBy` key arrays. It remains one
source message; mutation events are never additional messages. An edit does not
overwrite the original event, guess content, or move its timestamp. Corrections
to allowlisted message metadata require an explicit message revision. The later
reducer must define/disclose deleted-message inclusion and count only unique
message keys, not mutation events or revisions.

## Historical membership and per-thread coverage

Memberships optionally include `validFrom` and `validUntil` (offset ISO instants
or null for an open bound), with half-open validity. Distinct intervals are
separate immutable observations. Event-time direct-thread validation uses those
intervals; joining later does not manufacture an earlier direct interaction.
Group membership never creates pairwise messages. Legacy memberships without
bounds remain accepted for compatibility but cannot establish a historical
roster. Conflicting/overlapping roster claims must not be silently interpreted as
a reviewed historical roster; direct validation still requires exactly two
eligible members including exactly one self identity.

Pages optionally provide `threadCoverage` (`HandoffPage` in
[`types.ts`](../../scripts/contacts/types.ts)). These are append-only evidence records with connector/digest/page
provenance, not message events. Source reports expose the current handoff's
`threadCoverage` and `threadCoverageMode`. Once explicit per-thread evidence
exists for a connector, all its known threads need complete current-handoff
coverage containing the requested period, ending no later than retrieval.
Missing, partial, unknown or contradictory current thread claims keep the source
partial even if source-wide coverage says complete. Old evidence remains stored;
it cannot fill a current handoff's missing thread history. Source-wide unknown
coverage, unfinished pagination and upstream errors still prevent completeness.
Legacy handoffs that never supplied thread evidence explicitly report
`inherited-source-declaration`; this preserves the original source-wide contract,
not independent proof of thread enumeration or upstream completeness.

## Reviewed connector translations

Before importing a connector with different IDs for the same underlying records,
put an explicit `overlapReview` in the private request (`CollectionRequest` in
[`types.ts`](../../scripts/contacts/types.ts); examples in
[`collect.test.ts`](../../scripts/contacts/collect.test.ts)). Supply separate `identity`, `thread` and `event` mappings as necessary.
Mappings stay within one source/account/type and apply only to the named
connector. No name, address similarity, text, timestamp or household inference
creates a mapping. The mapped records must still agree on metadata/revision or
fail visibly. Import canonical target evidence first (or earlier in the same
page); a missing target fails explicitly. Reviewed local/provider ID-kind
differences normalize to the existing canonical target's kind, while both
original kinds remain in source evidence. Both connectors' original IDs and metadata survive in provenance;
membership and target references use the translated keys, avoiding duplicate
messages or duplicated roster members.

`overlapReviews` is an immutable audit log. Saved translations continue to apply
on later requests even when the request omits the review. Review IDs cannot be
rewritten; mappings cannot be retargeted, chained or cycled. If an alias was
already imported as a separate record, the importer refuses retroactive
translation rather than silently collapsing history. Keep that store and replay
authorized handoffs into a fresh private store with the corrected review.
Different unreviewed IDs remain distinct observations, not proof of distinct
messages; see the manifest limitation. No cross-connector total is certified
until the relevant overlap review is complete.

The [synthetic text converter's archive binding](contacts-text-messages.md)
remains an independent gate. A review does not permit a changed/overlapping
archive, ledger replacement, or connector switch on a bound text account.
Pre-existing unbound text event keys still prevent initial archive binding,
including events with explicit revisions. Binding is persisted only after a
valid page commits; rejected pages cannot reserve an archive. This integration
preserves the Google/Gmail adapters, source-specific Messenger/WhatsApp gates,
and synthetic-only acquisition policy; it does not automatically connect their
staged revision/deletion formats to this shared revision contract.

These defaults are available for owner review, not claims of owner-approved
privacy/access policy. Run `npm run ci` through the configured checks environment;
the tests use temporary synthetic files only.
