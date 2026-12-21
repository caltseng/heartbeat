# Heartbeat cross-source aggregation

CONTACTS-023 provides `aggregate(collection, mapping, options)` and the local
`contacts:aggregate` CLI. They consume frozen snapshots without importing or
mutating them; see the [shared rules](contacts-technical-spec.md#shared-operating-rules).

## Input and local invocation

First collect synthetic handoffs and save an explicit identity review. Prepare
an untracked request next to those snapshots and run:
```powershell
npm run contacts:aggregate -- --request .private\contacts\demo-001\aggregate.synthetic.json
```

An optional `channels` array selects
distinct values from `email`, `sms`, `mms`, `rcs`, `imessage`, `messenger`,
`whatsapp`; omission selects all. Empty/unknown/duplicate filters fail.
Filter instants before grouping by [local period](contacts-technical-spec.md#period-semantics).
Use the saved revision's `after` view, not the latest mapping. It must bind the
SHA-256 of the **exact collection bytes**; new snapshots require explicit rebinding
even if identities did not change.

Pure callers supply `collectionDigest`, `identityMappingRevision`, `period` and
optional `channels`; the CLI handles byte hashing. Use the current collector's
[reconciliation projection](contacts-technical-spec.md#identity-overlap-and-mutation),
never raw records.

Output: one untracked **Heartbeat cross-source aggregation** `aggregates.json`
under `.private/contacts/` or an external synthetic directory. Publish by flushing
a sibling temp file, hard-linking it atomically without replace, then unlinking
the temp. Existing paths (including symlinks) or missing hard-link support fail.
Use fresh directories; remove only the exact crash-left `aggregates.<uuid>.tmp`
after confirming its writer stopped. Temp files aren't input reports.

Private requests fail before snapshot/output access; private snapshots fail
before mapping reads. Use [shared exits](contacts-technical-spec.md#local-execution-and-interpretation):
unresolved identities/references or unavailable sources prevent exit 0.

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

Union local dates across channels, not day counts. Two different fall-back
instants remain separate events on one date. `daily` and `perThread` emit only
observed buckets; missing is not zero. CONTACTS-024 may expand the calendar/cohort.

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

Exact totals require all selected accounts/connectors to be `collected`,
terminal and error-free, with declared complete bounds covering the period
and ending by retrieval. Per-thread mode requires complete coverage for every
known thread; retain inherited-declaration labels. Never promote partial
sources for a narrower report or narrower coverage for a wider report.
Prior observations from absent accounts remain unknown or lower-bound evidence.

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
