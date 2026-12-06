# Heartbeat cross-source aggregation

CONTACTS-023 implements the pure `aggregate(collection, mapping, options)`
reducer in `src/contacts/reports/aggregate.ts`, a local `contacts:aggregate` CLI,
and the independent `contacts-aggregate` skill. It consumes snapshots; it never
collects, connects, edits source/mapping records, renders UI, sends, or schedules.
The [product](contacts-store-spec.md), [revision](contacts-technical-spec.md#revisions-mutations-and-overlap-review),
[identity-review](contacts-identity-review.md), and
[shared operating rules](contacts-technical-spec.md#shared-operating-rules)
remain authoritative.

## Input and local invocation

First collect synthetic handoffs and save an explicit identity review. Prepare
an untracked request next to those snapshots and run:
```powershell
npm run contacts:aggregate -- --request .private\contacts\demo-001\aggregate.synthetic.json
```

An optional `channels` array selects
distinct values from `email`, `sms`, `mms`, `rcs`, `imessage`, `messenger`,
`whatsapp`; omission selects all. Empty/unknown/duplicate filters fail.
Period resolution reuses the collector's 7d/30d/custom, IANA-zone, half-open
contract, including partial current days and DST. Source instants are filtered
before date grouping. The mapping revision must be explicitly present in saved
review history and bind the SHA-256 of the **exact collection file bytes**.
The selected history entry's `after` view is used, not the latest mapping.
An old revision works only with its bound snapshot. New snapshots need explicit
review/rebinding, even if identities did not change.

Pure callers supply `collectionDigest` in options, along with
`identityMappingRevision`, `period`, and optional `channels`. They are responsible
for hashing the exact input bytes; the reducer itself performs no I/O, clock,
randomness or mutation. Use the CLI for file binding. Source snapshots must come
from the current collector with CONTACTS-021 reconciliation; there is no
first-observation/raw-record fallback.

Output is one structured `aggregates.json`, headed **Heartbeat cross-source
aggregation**, not a rendered summary or graph. It remains untracked under
`.private/contacts/` or an explicitly chosen external local synthetic directory.
The CLI flushes a same-directory temporary file, publishes through an atomic
no-replace hard link, then removes that temporary link. Existing reports,
including symlinks, fail rather than being overwritten; choose a fresh report
directory for another run. A filesystem without same-directory hard links fails
explicitly. Crash-left `aggregates.<uuid>.tmp` files are not input reports;
after verifying that writer stopped, remove only the named temporary artifact.
This is not Windows ACL/encryption verification or real-data storage approval.

Private requests fail before snapshot/output access; private collection
snapshots fail before mapping reads. Exit **0** means complete declared
coverage for the filtered activity with no unresolved identities/references or
unavailable source statuses. **2** means a usable but explicitly partial report
was saved. **1** means fatal validation/input/storage failure; no successful
report is claimed. A failed immutable retry leaves the earlier report unchanged.

## Shared output and reconciliation

Request and output shapes: [`aggregate.ts`](../../src/contacts/reports/aggregate.ts)
(request validator and `aggregate` return value); runnable examples:
[`aggregate.test.ts`](../../src/contacts/reports/aggregate.test.ts). Semantic rules
not visible from the types:

- `messages.total` is exact (including a known zero) only with complete
  evidence; otherwise it is null with `lower_bound` or `unknown` certainty. An
  observed zero never claims an unknown source is inactive.
- `sources` keeps every per-source/account/connector status; retained accounts
  absent from the current manifest are `not_requested` with unknown coverage.
- Known inactive and unassigned people remain in the cohort with original alias
  references and no fabricated activity. Membership links are not events or
  posting evidence.
- Unreviewed identities, broken targets, collisions and unavailable historical
  context remain visible; missing identities are never guessed by name. Raw
  duplicate provenance is disclosed as `repeatedEventEvidence`, not volume.

`audit.uniqueSourceEvents = includedMessages + excludedEvents`; each channel,
thread, date and source/account partitions the same included events. Repeated
imports/provenance, explicit revisions, edit/deletion events and reviewed
connector translations do not multiply messages. Different sources/accounts
remain distinct even when their local IDs match. Group/person attributions and
recipient roles are **not additive message partitions**.

Activity dates are unions of local calendar dates across channels. The two
fall-back instants of the same wall-clock time remain distinct messages on one
date. No fixed 24-hour day arithmetic or sum of per-channel day counts is used.
`daily` and `perThread` emit observed-message buckets only; absent buckets are
not implicit zero. CONTACTS-024 may expand a calendar/cohort using this coverage.

### Direct, group, addressing and message classification

Direct activity requires CONTACTS-021's **event-time** `threadKind: direct`
provenance, reviewed active participants, and a primary (`to`/`recipient`) role
between self and peer. Current thread metadata cannot retrospectively convert
an earlier group message into direct contact or vice versa. Missing/contradictory
event context stays unknown and yields a partial report. CC/BCC-only receipt
never becomes direct activity. Broadcast/multi-To/group addressing remains
role exposure, not separate direct exchanges with every recipient.

Only the actual peer sender contributes `group.observedPosted` and group active
dates. Passive members and recipients do not. `sharedParticipationDates` requires
both self and that peer to post in the **same thread on the same local date**,
then unions those dates across threads. `groupOnly` means observed group posting
without observed direct messages in the selected dataset, not proof no direct
history exists. Group co-participation is not evidence of a direct exchange.
Recipient roles count each canonical peer at most once per event/role, preserving
To/CC/BCC/recipient separately without counting messages again.

Only `message` + `interpersonal` enters volumes. Bulk/automated messages are
excluded and counted; unclassified messages are excluded and disclosed, making
the affected interpersonal totals lower bounds even with complete acquisition.
Reactions, membership/system events, edits and deletions are nonmessage exclusions.
Deleted originals remain **observed historical messages**, flagged and counted
in `deletedMessagesIncluded`; a deletion never adds another message. Snapshot
revisions/classification apply, not a reconstruction of what was known at as-of.
Historical pending targets remain informational, while collisions/broken links
make the affected account's totals uncertain.

### Coverage interpretation

Exact activity totals require all selected account/connector reports to be
`collected`, terminal, error-free, with declared complete interval bounds
covering this requested period and no later than retrieval. In per-thread mode,
every known thread needs covering complete evidence; inherited declarations
retain their original label. A wider/new period cannot reuse narrower coverage
as complete. Partial/failed/unavailable/absent coverage remains unknown or lower
bound, including retained observations from an account not in this run.
This deliberately conservative rule does not upgrade a partial source merely
because a narrower report might have enough evidence.

Google identities never enter activity denominators. Unavailable identity
sources still make the overall report partial and remain disclosed. Per-channel
totals for an entirely unrequested channel are unknown. All source statuses
survive channel filtering; a numerical filtered total can be exact while the
report still exits 2 for an unavailable source outside that filter.
Person direct totals use the global filtered coverage and resolved identity
references conservatively, not an
assumption that a missing channel could not contain that person's interactions.
`activeDates`, `latestObserved` and all direction/role counts are explicitly
observed values, not estimates of complete history or relationship quality.
