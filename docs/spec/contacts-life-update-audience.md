# Heartbeat life-update audience review (CONTACTS-030)

Synthetic-only local review of selected canonical households and individual
email candidates; no sending or scheduling. Follow [CONTACTS-010](../privacy.md).
Real wording/content needs its own approved boundary. Private requests fail
before resolving inputs or output.

## Local workflow and request

Use the synthetic collection and [reviewed households](contacts-identity-review.md),
never household guesses from names or threads. The [curated store](contacts-curated-records.md)
is read-only: use mapping, revision and limits, not notes, groups, rhythms or
connection context. Keep requests, stdout and `audience.json` private; choose
a separate output directory per update, outside cache, mapping and curation.

Prepare a synthetic request such as `.private\contacts\audience.synthetic.json`.
Request and audience shapes: [`audience.ts`](../../src/contacts/reports/audience.ts)
(`validateAudience` and the request validator); runnable examples:
[`audience.test.ts`](../../src/contacts/reports/audience.test.ts).

```powershell
npm run contacts:audience -- --inspect .private\contacts\audience.synthetic.json
```

Inspection never creates output. Copy the returned `revision` to
`expectedRevision` and its `inputsDigest` unchanged into the request. Add a
nonempty `reason` and an `audience` value using only inspected **synthetic**
canonical IDs/addresses:

```powershell
npm run contacts:audience -- --request .private\contacts\audience.synthetic.json
npm run contacts:audience -- --inspect .private\contacts\audience.synthetic.json
```

`--request` replaces the **whole audience**. Every inclusion/exclusion needs a
reason. Current members inherit the household's choice/reason unless overridden,
including explicit inclusion in an excluded household. Empty households stay
visible; new candidates get no automatic mailbox.

`wording` is either `null` (unset/inherit) or exact user-recorded `{text, reason}`.
A non-null individual preference overrides the household preference. Included
recipients need an explicit effective preference, even if it is simply neutral.
Christian/non-Christian variants may be requested explicitly. The audience does
not use triage's owner-entered Christian status or infer religious beliefs.
No automatic classification, content inference or generated draft.
Preferences and reasons retain their original text.

`address` is `null` or one exact current source-email option, compared
case-insensitively. Even a sole address requires explicit selection. Multiple
options remain visible after choosing one; invalid source addresses are visible
but are never options. Missing addresses require exclusion or a separately
reviewed synthetic source/mapping correction, not an invented mailbox. Each
option retains the namespaced identity keys from which it came.

Review saved candidates, issues, reasons, preferences and source limits. Resolve
missing/ambiguous/stale addresses and missing preferences for included people.
Only duplicate **selected** mailboxes block; shared unselected options remain
visible even for exclusions (`duplicate_address_option`). Choose distinct
current addresses or exclude explicitly; no merges, plus/dot rewriting or
mailbox ownership claims.

For final review, **remove `audience` from the request**, refresh
`expectedRevision` and `inputsDigest` from the saved inspection, and provide a
reason recording the explicit review:

```powershell
npm run contacts:audience -- --finalize .private\contacts\audience.synthetic.json
```

Only this separate action exposes `finalRecipients`; no simultaneous edits.
The snapshot preserves the audience, revision history, review time/reason and
input digest. `--inspect` reproduces the list while inputs stay unchanged.

## Binding, issues and recovery

The input digest pins collection bytes, canonical mapping digest/revision and
curated-store revision. Every mutation requires that digest and the current
audience revision. Any edit clears the review; any input change withholds the
old final list (`reviewStale: true`) until another explicit final review.
Changed or inactive identities, removed/merged household members, missing
households and reconciliation gaps cannot be finalized. Old selections remain
visible instead of being silently retargeted to a merged person or new mailbox.
Edit stale overrides explicitly after canonical identity review.

Report source statuses, coverage/errors and collision/unresolved/pending links.
Partial sources allow review of known recipients at exit 2; reconciliation
gaps block it. No deliverability claim.

Exit **0** means an explicitly reviewed list with no reported source limitation;
**2** means draft/unreviewed/stale or partial sources (possibly a reviewed list,
so inspect both `reviewed` and `sources`); **1** means fatal validation, unresolved
finalization, private denial, stale precondition, lock or storage error.
Failed finalization/edits preserve the prior snapshot. Atomic writes reuse the
shared JSON persistence helper and a separate `audience.lock`; after interruption,
verify the writer stopped before removing only that exact lock/temp file.
Never put this curated audience directory in an operations purge inventory;
managed-cache deletion will invalidate its collection binding, not authorize
deleting original audience choices.
