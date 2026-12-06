# Heartbeat contacts: shared technical contracts

[Product](contacts-store-spec.md), [CONTACTS index](contacts-work-items.md),
[architecture/storage/workflow](../architecture.md).
Implementation is not authorization for private source access.

## Shared operating rules

Every contacts-* skill and contract incorporates this section. [AGENTS.md](../../AGENTS.md) governs delivery.

### Privacy and scope

Privacy: [privacy.md](../privacy.md); real retrieval:
[manual-retrieval.md](contacts-manual-retrieval.md). The manual V0 exception ends
at local handoff, **not private import, aggregation or rendering**.

### Source workflow

Establish stable source/account namespace, interval/IANA zone/as-of, self evidence,
output and checkpoint scope. Tool discovery, names, narrative/search estimates,
browser success or business APIs do not prove a callable personal source.
Preserve original IDs/timestamps/roles/membership/provenance; missing IDs need
reviewed labeled local strategy. One message is one event, never group/recipient
fan-out. Unknown thread kind stays unknown; membership/contact presence is not
activity. Never merge names or infer households/beliefs/neglect from volume.

Every requested source is explicit: unavailable `requires_setup` or unsupported
format with reason, never omission/empty success. Failed checkpoints never
advance; file/token exhaustion proves no upstream completeness or live
synchronization.

### Local execution and interpretation

Paths resolve relative to each request unless its source contract specifies
otherwise. Pin exact collection bytes and mapping revision; no latest/stale/empty
fallback. Reports are immutable, fresh-output generations. Keep inputs unchanged.
Confirm the recorded process stopped before removing only exact stale locks/temps,
never store/root deletion.

CLI **0** = complete declared workflow evidence, not live access; **2** = usable
partial result/limits; **1** = fatal failure, not usable empty success.
Exact zero requires `certainty:"exact",total:0`; missing buckets remain unknown,
incomplete positive counts lower bounds. Preserve filters/bounds/zone/as-of,
digest/revision, exclusions, coverage/errors and unresolved/inactive references
in every downstream view. Later retrieval is not historical reconstruction.
Observed activity never resets confirmed meaningful-connection dates or becomes
relationship quality.

## Invocation and capability state

The [README](../../README.md#command-reference) maps commands and the synthetic
demo/replay; [development](../development.md) defines checks.

The five source skills follow the [source adapter contracts](contacts-sources.md).
All support synthetic normalized import only; no existing CLI supplies live
transport. Manual V0 availability is separately inspected each run.

## Request contract

Strict schemaVersion 1: dataClass synthetic/private (private disabled), period,
output, sources, optional resume/maxPages/overlapReview. Mixing store classes or
unknown/body/credential/approval fields fails. Sources:
google-contacts/email/text-messages/messenger/whatsapp; account is the upstream
namespace, connector the acquisition route. Modes metadata-import (input path) or
unavailable (requires_setup/unsupported + reason).

Private denial precedes handoff/output access, even for unavailable-only requests. Failed/partial sources remain in the manifest; collected describes
declared snapshot coverage, not upstream audit. maxPages is a positive
per-source budget. Resume requires same source/account/connector/resolved
period/as-of and saved cursor; changed period needs resume:false. Finished-source
replay deduplicates, not fresh fetch. CONTACTS-032 stores use refresh/resync.

### Period semantics

7d/30d = current selected-zone calendar day plus preceding 6/29, ending at
required asOf, current day partial; calendar boundaries, not N*24 hours across
DST. custom requires offset-bearing start/end, timeZone/asOf; nonempty
start-inclusive/end-exclusive, end <= asOf. Reject nonexistent start dates, never
shift them. Persist resolved UTC bounds/zone/preset/as-of.

## Adapter/handoff contract

Handoff shape: `Handoff`, `HandoffPage`, `HandoffRecord` and `Coverage` in
[`types.ts`](../../src/contacts/core/types.ts), validated by `validateSnapshot` in
[`collect.ts`](../../src/contacts/review/collect.ts); runnable examples:
[`collect.test.ts`](../../src/contacts/review/collect.test.ts). Invariants:

- Every page carries all four record arrays, even empty; cursors are null at
  boundaries.
- `isSelf` is explicit; no inferred self or canonical match. A direct thread
  has exactly self and peer at event time; titles are synthetic only.
- Unbounded legacy membership is not historical roster certification.
- Messages need a known sender; edits/deletions need `targetId`; timestamps are
  no later than retrieval. All classifications, including unclassified, are
  retained.
- Activity completeness needs the requested interval and included-thread
  evidence.

Channels email/sms/mms/rcs/imessage/messenger/whatsapp. Strict normalized allowlist rejects vendor/content/credential
fields. Verified complete empty terminal handoff differs from missing file.
Upstream errors retain partial status even with terminal cursor.

### Identity, overlap, and mutation

Keys JSON tuples `[source,account,recordType,originalId]`; membership keys include
thread/identity. Provider IDs remain original. Same-ID replay deduplicates and
accumulates provenance. Different connectors for one source need reviewed
namespace/ID translations, not text/time/name heuristics; cross-channel messages
stay separate.

Use `readCollection` from collection-store.ts; read the current reconciliation
projection, not first raw observation. Digests bind exact disk bytes.
IdentityMappingRevision remains null in collection; the separate
[022 overlay](contacts-identity-review.md) handles identity review.

### Revisions, mutations, and overlap review

CONTACTS-021 adds an additive revision DAG to schema v1 (`Revision`,
`StoredRevision`, `Reconciliation` and `overlapReview` in
[`types.ts`](../../src/contacts/core/types.ts); examples in
[`collect.test.ts`](../../src/contacts/review/collect.test.ts)). Only synthetic
fixtures have exercised it.

- Legacy records are `$initial`. Revision IDs are scoped to the record key and
  never ordered lexically or by retrieval time; predecessors must already exist.
  Reusing an ID with different metadata fails the page. Event provenance pins
  the observed thread revision, so later renames are not historical evidence.
- Sibling or separate-root revisions are unresolved `collisions`, never
  last-write-wins; an explicit resolution revision may supersede both.
  `reconciliationRequired` keeps the manifest partial (exit 2) while collisions
  or broken mutation links remain; consumers must not claim reconciled totals.
- Tombstones are explicit `deleted:true` revisions; they never erase history,
  memberships, events or curated records, and are not secure erasure.
- Edits/deletions are their own events with a same-namespace `targetId`; their
  timestamp is the mutation instant. Absent targets are informational
  `pendingTargets`; conflicting, wrong-thread or impossible targets are
  `unresolvedTargets` and require reconciliation. The message exposes
  `editedBy`/`deletedBy`; reducers count unique message keys, never mutations.
- Membership `validFrom`/`validUntil` are half-open; joining later never makes
  an earlier direct interaction. Unbounded legacy membership is not a historical
  roster.
- Once a connector supplies `threadCoverage`, every known thread needs complete
  current-handoff coverage of the period, or the source stays partial; old
  evidence cannot fill current gaps. Legacy handoffs report
  `inherited-source-declaration`.
- `overlapReview` maps a second connector's identity/thread/event IDs onto
  already-imported canonical targets within one source/account/type. Reviews
  are an immutable audit log that keeps applying; mappings cannot be rewritten,
  chained or applied retroactively to an alias already stored separately
  (replay into a fresh store instead). Unreviewed different IDs stay distinct,
  and no cross-connector total is certified without review.

Source-specific archive and snapshot bindings in the
[adapter contracts](contacts-sources.md) remain independent hard gates.

## Storage, atomicity, and recovery

collection.json is replaced atomically under an exclusive collection.lock; page
and cursor commit together. Failed pages retain checkpoints; committed pages
survive. Interrupted manifest is in_progress, processed source partial,
unprocessed sources pending.

Output inside the checkout is allowed only under ignored .private/contacts after
link resolution. External synthetic output is not real protection certification.
No native raw-data copy or force-add. Local rename/POSIX modes certify neither
network filesystems, power-loss durability nor Windows controls.

[032 operations](contacts-source-operations.md) owns purge and retention fences.
Pending purge blocks import; no schedule/private enabling.

## Manifest and downstream handoff

Manifest preserves data class/period, every requested source's status/coverage/
cursor/errors, counts, unresolved identities and limitations; CLI manifest/paths
are private too. Terminal pagination alone is not collected history.
[Architecture](../architecture.md) maps the downstream flow; renderers use the
saved shared report, never independent narrative counts.