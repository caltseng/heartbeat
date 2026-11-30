# Heartbeat identity review: CONTACTS-022

Implemented local synthetic-only overlay and independent
[`contacts-identity-review` skill](../../.github/skills/contacts-identity-review/SKILL.md).
The collector, schema version 1, source keys, skills and observations retain their
existing contracts. There is no live acquisition, note editor, aggregation or
graph renderer in this overlay. [CONTACTS-027](contacts-curated-records.md) separately
adds synthetic note capture and consumes these canonical household/person IDs.
Bootstrap prerequisite was satisfied by owner-merged
PR #1, commit `6b6299475b0d1dbcf2bd005c87d383ee97537e2b`.

## Separate offline preview candidate review

The local-file preview's `candidate-links.json` is **not** this canonical overlay.
Every `contacts:csv` build lists unmatched address identities and labelled contact
proposals based on exact Gmail header names, local-part name tokens or shared
domains. No proposal joins automatically. Use `contacts:people-links --candidates
<file> --approve <numbers> --output <new-file>` to explicitly confirm selected
proposals into the existing owner-confirmed people-links format, then supply that
file to a new preview build. Contact anchors retain exact source keys and reviewed
contact/Gmail input digests; stale bytes, conflicting alternatives and missing
contact labels fail. Several selected email addresses for one contact can form
one explicitly confirmed preview person.

Saved People connections are the preferred preview identity source when supplied
alongside CSV. Unique exact email/international-phone evidence can name an
address; weak name/domain proposals never become automatic canonical merges.
The dashboard and `contact-import.json` share build-time naming coverage by source,
unmatched counts and pending proposals. Review files, source snapshots and reports
are private-local-only; all development tests use synthetic fixtures.
See the [snapshot and review contract](contacts-retrieval-plan.md#saved-people-identity-source-and-per-build-review).
This separate display workflow does not lift this overlay's synthetic-only guard
or allow name/domain evidence in canonical merge operations below.

## Request and workflow

The legacy source-registration workflow below remains compatible until explicit
Sheet adoption. Once adopted, the [Sheet directory](#sheet-backed-canonical-directory)
owns canonical people/contact details and household membership.

`npm run contacts:review -- --inspect <request.json>` is read-only.
`npm run contacts:review -- --request <request.json>` commits one transaction.
Paths resolve relative to the request file. See the skill for a complete
demo-to-registration invocation. Request fields:

| Field | Contract |
| --- | --- |
| `schemaVersion`, `dataClass` | `1`, `synthetic`; private inputs fail closed, including inspection. |
| `collection`, `output` | Collector snapshot file and mapping directory. Inside this checkout output must be under `.private/contacts/`; the collector's resolved-path guard is reused. |
| `expectedRevision` | Exact integer returned by inspection; `0` for a new mapping. Required on mutation. |
| `collectionDigest` | SHA-256 of the exact snapshot bytes returned by inspection; required on mutation. |
| `reason` | Nonempty explanation of the explicit review, not an inferred identity match. Required on mutation. |
| `operations` | Ordered array below; `[]` registers newly observed identities separately or explicitly reaffirms existing links for a new snapshot digest. Repeated no-change transactions against the same snapshot fail. Required on mutation. |

Unknown request, identity, operation and evidence fields fail. No raw payload,
message body or note field is accepted. An existing complete or partial collection
is required; missing input and malformed JSON fail rather than imply no people.
The collection must expose CONTACTS-021's version-1 `reconciliation` projection.
Legacy synthetic snapshots must be replayed through the current collector; review
never substitutes immutable first observations for current identity metadata.
Private requests fail with `private_collection_disabled` before reading any
collection path, including inspection. Apply the
[shared operating rules](contacts-technical-spec.md#shared-operating-rules).

All keys below are synthetic symbolic placeholders: replace them with exact
inspection values. Person IDs are `person-<full SHA-256 of namespaced key>` at
registration. Source keys remain JSON tuples
`[source, account, "identity", originalId]`. No display name is an identifier.

### Merge

```json
{
  "type": "merge",
  "people": ["person-a", "person-b"],
  "into": "person-a",
  "evidence": [
    { "kind": "email", "identityKeys": ["<source-key-a>", "<source-key-b>"] }
  ]
}
```

`people` contains distinct active people, including the explicit survivor `into`.
Every evidence entry names at least two distinct assigned identity keys belonging
to the selected people. Reviewed evidence must connect all selected people, not
justify only one pair in a larger merge. A merge of self and non-self fails.

Email evidence requires a shared value with whitespace trimmed and only the
domain case-folded. Local-part case, plus tags and dots are not rewritten.
Phone evidence (`kind: "phone"`) removes spaces/parentheses/dots/hyphens, then
requires an explicit international `+` and 7-15 digits. No region is guessed.
Source addresses are never rewritten. Shared household addresses, recycled
numbers and stale profiles still require human judgment; the tool never auto-merges.

Provider evidence uses `kind: "provider"` plus a nonempty `reference` describing
the explicitly reviewed provider profile equivalence. All referenced identities
must have `idKind: provider`. It is a recorded reviewer assertion, not a provider
API lookup or independent verification. Local IDs cannot substitute for provider
proof. Names and group membership are rejected as evidence kinds.

Assignments move to the survivor; all original people remain as direct aliases
via `people[id].mergedInto`. Earlier aliases follow subsequent merges. A
single curated household retains the survivor's membership. Different existing
households block the merge until curation explicitly resolves the conflict.

### Current metadata review

```json
{ "type": "refresh", "identityKeys": ["<source-key-a>"] }
```

Inspection lists `changedIdentityKeys` when a current identity's metadata differs
from its last reviewed fingerprint. Every changed key needs an explicit `refresh`
in the transaction before the new snapshot can be accepted. Refresh acknowledges
the current evidence, not identity equivalence; it leaves assignments and notes
unchanged. Split a mistaken person link explicitly instead of treating a source
profile edit as automatic match approval. Deleted or colliding identities cannot
be refreshed or used as merge evidence.

### Split

```json
{
  "type": "split",
  "from": "person-a",
  "into": "person-b",
  "identityKeys": ["<source-key-b>"]
}
```

Move an explicit nonempty proper subset of the source person's assigned identities
to a new canonical ID or reactivate one of that person's aliases. New IDs must
match `[a-z][a-z0-9-]{0,95}`. Splits cannot target an unrelated active person,
empty the original person, erase evidence, or copy household membership.

Notes are deliberately outside this overlay: it never reads, rewrites, deletes,
copies or repartitions them. A note keeps its original person ID and text.
Consumers resolve an alias for the current unified view but retain the original
reference. Reactivating that alias reconnects its original notes. Notes captured
against the surviving combined person remain there after a partial split;
their ownership is **not known** without explicit future note curation.
CONTACTS-027 must honor this invariant, including notes that refer to inactive
or unassigned canonical IDs. No real sensitive notes are authorized here.

### Household

```json
{
  "type": "household",
  "id": "household-synthetic",
  "label": "Explicit synthetic household",
  "people": ["person-a"]
}
```

This explicitly replaces that household's membership. People must be active;
membership is optional, at most one household per person, and may be empty.
Use `people: []` to clear membership without deleting its identifier. Move people
between households by clearing the old link first in the same transaction.
No surname, observed address, thread, spouse status or chat membership produces
a household. A one-person household is supported.

### Undo

```json
{ "type": "undo", "revision": 3 }
```

Undo must be the sole operation and name the current revision. It restores that
revision's prior assignments/curation in a **new** monotonic revision; undoing the
undo redoes it. Older errors use explicit splits/merges, not history rewriting.
Canonical IDs are never deleted: IDs first created by the undone change remain
unassigned or alias the sole restored destination, and newly created household
IDs remain with empty membership. This preserves any subsequent note references.
Inspection exposes `unassignedPersonIds`; consumers must not silently drop them.

## Sheet-backed canonical directory

Issue #76 adds a **synthetic, offline snapshot contract**, not an authenticated
Google Sheets connector. A Google Sheet becomes the canonical roster through an
explicit exact-byte adoption operation; Google Contacts/People/CSV may seed it
once and subsequently remain source observations only. The separate legacy
`contacts:csv` preview is not this canonical overlay and cannot refresh it.
There is no network transport, source mutation, sign-in or private-data bypass.

### Preservation-first snapshot and seed

The capture envelope is `schemaVersion: 1`, `dataClass: "synthetic"`,
`spreadsheetId` and `tabs: [{title, values: [[cell, ...], ...]}]`.
It is a local capture format, **not** a raw Google API response. Preserve all
captured tabs, rows, unknown columns, formulas (not just computed values) and
metadata. A values-only export cannot certify preservation of unobserved native
formatting, formulas, validations or hidden data. Any eventual authenticated
adapter must inspect and preserve those before writing.

Two explicitly managed tables add unambiguous individual rows without replacing
legacy household display rows:

| Table | Required headers | Meaning |
| --- | --- | --- |
| `Heartbeat people` | `person_id`, `household_id`, `display_name`, `emails`, `phones`, `is_self` | One stable person ID per row; blank household means unresolved/unassigned, never a guessed couple. Emails/phones are JSON arrays of strings (or native array cells in synthetic fixtures); retain all individual values. `is_self` is an explicit boolean. |
| `Heartbeat households` | `household_id`, `label` | Explicit household IDs and labels; multiple people reference the same ID. Empty households remain available for existing references. |

Optional `interval_months` on the household table is a positive calendar-month
integer (1-1200) or blank/unset. It is never converted to an approximate number of
days. End-of-month due dates clamp to the target calendar month's last day.
Managed IDs, addresses, booleans and cadence cells must be literal values;
formulas in unknown columns stay opaque and unchanged.

`npm run contacts:sheet -- --seed <synthetic-request.json>` publishes a new,
no-clobber workbook file. Its request names:

| Field | Contract |
| --- | --- |
| `schemaVersion`, `dataClass` | `1`, `synthetic`; reject private requests before input paths. |
| `workbook`, `workbookDigest` | Existing captured workbook and exact SHA-256; seed only if neither managed table exists. |
| `collection`, `mapping`, `mappingDigest` | Existing reviewed collection, mapping directory and SHA-256 of `{revision, view}` from inspection. |
| `csv` | Optional **synthetic** Google Contacts CSV seed file, not recurring synchronization. |
| `csvLinks` | Optional explicit `{sourceId: "csv-row:2", personId: "<existing-id>"}` links. No matching by names, shared addresses or household display text. Unlinked CSV rows each get a separate person. |
| `output` | Fresh workbook filename, conventionally `sheet-seed.json`; normal private-local output-path guard applies. Paths resolve relative to the request. |

Seeding preserves every existing active canonical person and household ID,
including people without addresses. Every nonblank CSV row is retained as a
distinct person even if only an unrecognized column has content. Known
name/email/phone fields are projected; all original CSV bytes are preserved
losslessly in the output's opaque `heartbeatSeedCSV` base64 attachment with their
SHA-256. This attachment is private source content, not authority to interpret
extra columns or upload raw contact notes. Conflicting source names are left
unset rather than guessed. Original workbook and CSV files are never modified.
The seed adds no `interval_months` column by default, preserving existing local
day-based rhythms until an explicit Sheet preference is added.

Legacy display rows remain intact, **not automatically migrated or counted as
resolved people**. Before any real adoption, inventory every original person,
resolve exact source-row/person-ID links and explicitly confirm household
membership; do not infer couples by splitting names. Existing exclusion flags,
last-contact dates, birthdays, notes/prayer/life-update columns and overdue
formulas remain opaque in their original tabs until a separately reviewed
field migration maps their semantics. This synthetic seed does not certify
that a live legacy sheet has been fully mapped.

### Adoption and refresh

Inspect with `npm run contacts:sheet -- --inspect <synthetic-workbook.json>`,
then submit the normal optimistic `contacts:review` request with this sole
operation, retaining its required collection digest/revision/reason:

```json
{
  "type": "sheet",
  "file": "sheet-workbook.json",
  "inputDigest": "<exact SHA-256 returned by Sheet inspection>"
}
```

The input file is only read. Adopted profiles and Sheet provenance live in
`view.directory` in the existing version-1 identity overlay and history. Refresh
must preserve **every** active canonical person and existing household ID;
missing rows, duplicate IDs, alias reactivation, changed spreadsheet identity
and stale byte digests fail atomically. No implicit deletion or merge is
available. Old merged aliases, source assignments and their provenance remain.

After adoption, inspection's `identities` contains Sheet profiles for audience
selection; `sourceIdentities` separately exposes current source observations.
Google profile edits cannot replace canonical names/addresses or create people.
Unmatched new observations remain unresolved until explicitly linked with
`{"type":"assign","identityKey":"<source-key>","personId":"<sheet-person-id>"}`.
Assignments do not copy source addresses into the Sheet. Existing assignments
cannot silently move to a different person. Source evidence refresh still uses
the existing explicit `refresh` operation, independently of Sheet refresh.
Local household/merge/split/undo operations cannot bypass Sheet authority.

Original notes, explicit meaningful connections, groups, follow-ups, prayer
requests/status/plans and audience selections stay in their existing stores
under unchanged person/household IDs; adoption never rewrites those files.
Audience review becomes stale when the mapping changes and uses only each
individual's Sheet addresses, retaining missing/ambiguous/shared-address checks.
Optional Sheet month rhythms project into reconnection/opportunities; original
day rhythms remain stored, and local rhythm edits cannot override a
Sheet-managed cadence. Blank cadence means explicitly unset, not zero.
Observed activity never resets a confirmed meaningful-connection date.

### Live-access limitation

Development, tests and these commands remain synthetic-only. Never label the
owner's CSV or Sheet capture synthetic. Actual inspection/enrichment of a
selected private Sheet, interpretation of additional contact columns, and
Google Contacts merges require their separately authorized per-run route and
working source access. A rendering toolbar is not write verification. No
live migration/update is claimed by this implementation.

## Persistence and downstream contract

`identity-review.json` (schema version 1) contains `dataClass`, monotonic
`revision`, exact `collectionDigest`, `identityDigests`, `inactiveIdentityKeys`, current `view` and
append-only `history`. `view` comprises:

- `people`: canonical ID to `{mergedInto: null | activePersonId}`.
- `assignments`: namespaced identity key to active canonical person ID.
- `households`: curated ID to `{label, people}`.

Each history entry has its revision, review timestamp, reason, collection digest,
explicit operations/evidence, and full `before`/`after` views. Undo never discards
history. Fingerprints detect changes in current projected identities; changes
require explicit refresh rather than silently accepting first-observed or newer
addresses. Source revision reconciliation remains CONTACTS-021.
New identities can be registered on later reviews without altering prior links.
When only observations/freshness change, an explicit empty-operations review can
pin the unchanged mappings to the new snapshot digest in a new revision.
Tombstoned, colliding and missing identities are excluded from matching and new
registration. Previously reviewed assignments, fingerprints, canonical people,
households and note references survive as explicitly inactive links. This also
supports corrected fresh-store overlap replays without permanently blocking the
mapping. Returning identities reuse their links; changed metadata still needs
refresh. Each saved revision records its inactive keys; downstream consumers must
not present inactive mappings as observed current people or silently discard them.
Inspection additionally exposes `excludedIdentityKeys` for current source
tombstones/collisions, including ones never assigned a canonical person.

An exclusive `identity-review.lock`, revision precondition and same-directory
flush/atomic rename prevent overlapping or partial transactions. One bad operation
rolls back the entire request, including new registrations. The collection is
read as one atomic snapshot and never modified. The overlay binds that read's
digest, even if a collector later publishes a newer snapshot.
Local filesystem/Windows ACL and retention limitations in the privacy policy
still apply; this is not encryption, network-filesystem certification or secure
deletion. After a crash, inspect revision before retrying and verify the recorded
PID has stopped before removing only the exact stale lock.

Downstream CONTACTS-023/024 must load an explicit mapping revision together with
its collection digest, resolve aliases without destroying original note/source
references, show unassigned or unreviewed identities, and carry the revision in
every output. Do not silently use the latest mapping for an old report. The
collector manifest's `identityMappingRevision` intentionally stays null; no
post-collection command mutates collection history, checkpoints or provenance.
No report/graph files are generated by this item.

CLI output has the heading `Heartbeat identity review`. It retains the collection's
per-source statuses, freshness, coverage and errors unchanged. Exit 0 means the
supplied collection was complete, 2 means partial/unavailable source coverage
(the mapping can still commit), and 1 is a fatal review/storage failure.
`reconciliationRequired`, collisions and broken `unresolvedTargets` remain
explicit and produce exit 2 even when individual source statuses are collected.
Absent historical mutation targets remain informational `pendingTargets`,
following the merged CONTACTS-021 contract; they do not alone force exit 2.
Successful identity review is not successful source acquisition.

Engineering rationale, alternatives and revisit conditions: [CONTACTS-022](../decisions.md#contacts-022).
