# Heartbeat identity review: CONTACTS-022

Local synthetic-only canonical identity overlay, operated through the
[`contacts-identity-review` skill](../../.agents/skills/contacts-identity-review/SKILL.md).
There is no live acquisition, note editor,
aggregation or graph renderer here. [CONTACTS-027](contacts-curated-records.md) separately
captures synthetic notes against these IDs.

## Separate offline preview candidate review

The local-file preview's `candidate-links.json` and owner-confirmed people links
are **not** this canonical overlay; see the
[snapshot and review contract](contacts-preview.md#saved-people-identity-source-and-per-build-review).
Its proposals never join or become canonical merges automatically. It does not lift this
overlay's synthetic-only guard or allow name/domain merge evidence.

## Request and workflow

The source-registration workflow below applies until explicit Sheet adoption;
then the [Sheet directory](#sheet-backed-canonical-directory) owns canonical people/contact details and household membership.

`npm run contacts:review -- --inspect <request.json>` is read-only.
`npm run contacts:review -- --request <request.json>` commits one transaction.
Paths resolve relative to the request file.

| Field | Contract |
| --- | --- |
| `schemaVersion`, `dataClass` | `1`, `synthetic`. |
| `collection`, `output` | Snapshot file and mapping directory; inside this checkout output must be under `.private/contacts/` (collector path guard reused). |
| `expectedRevision` | Mutation: exact revision from inspection; `0` for a new mapping. |
| `collectionDigest` | Mutation: SHA-256 of the exact snapshot bytes from inspection. |
| `reason` | Mutation: nonempty explanation of the explicit review, not an inferred match. |
| `operations` | Mutation: ordered array below; `[]` registers new identities or reaffirms links for a new snapshot digest. Repeated no-change transactions against one snapshot fail. |

Unknown fields fail. No raw payload, message body or note field is accepted.
An existing complete or partial collection exposing CONTACTS-021's version-1
`reconciliation` projection is required; missing input and malformed JSON fail
rather than imply no people. Legacy synthetic snapshots must be replayed through
the current collector. Private requests, including inspection, fail closed with
`private_collection_disabled` before reading any collection path. Apply the
[shared operating rules](contacts-technical-spec.md#shared-operating-rules).

Person IDs are
`person-<full SHA-256 of namespaced key>` at registration. Source keys are JSON
tuples `[source, account, "identity", originalId]`. No display name is an identifier.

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

`people` lists distinct active people including survivor `into`. Each evidence
entry names at least two distinct assigned identity keys of selected people;
evidence must connect all of them. Merging self with non-self fails.

Email evidence requires a shared value with whitespace trimmed and only the
domain case-folded. Phone evidence (`kind: "phone"`) removes
spaces/parentheses/dots/hyphens, then requires an explicit international `+` and
7-15 digits; no region is guessed. Source addresses are never rewritten. Shared
household addresses, recycled numbers and stale profiles still require human
judgment; the tool never auto-merges.

Provider evidence (`kind: "provider"`) needs a nonempty `reference` describing the
reviewed profile equivalence, and all referenced identities must have
`idKind: provider`. It is a recorded reviewer assertion, not a provider lookup.
Local IDs cannot substitute for provider proof. Names and group membership are
rejected as evidence kinds.

Assignments move to the survivor; original people remain as aliases via
`people[id].mergedInto`, following later merges. A single curated household
retains the survivor's membership; different existing households block the
merge until curation explicitly resolves the conflict.

### Current metadata review

```json
{ "type": "refresh", "identityKeys": ["<source-key-a>"] }
```

Inspection lists `changedIdentityKeys` whose metadata differs from its last
reviewed fingerprint. Each needs an explicit `refresh` before the new snapshot is
accepted. Refresh acknowledges current evidence, not identity equivalence, and
leaves assignments and notes unchanged; split a mistaken link explicitly.
Deleted or colliding identities cannot be refreshed or used as merge evidence.

### Split

```json
{
  "type": "split",
  "from": "person-a",
  "into": "person-b",
  "identityKeys": ["<source-key-b>"]
}
```

Move an explicit nonempty proper subset of the person's assigned identities to a
new canonical ID (matching `[a-z][a-z0-9-]{0,95}`) or reactivate one of that
person's aliases. Splits cannot target an unrelated active person, empty the
original person, erase evidence, or copy household membership.

Notes are deliberately outside this overlay: it never reads, rewrites, deletes,
copies or repartitions them. A note keeps its original person ID and text;
consumers resolve aliases but retain the original reference. After a partial
split, ownership of notes on the combined person is **not known** without
explicit future note curation. CONTACTS-027 must honor this invariant, including
notes that refer to inactive or unassigned canonical IDs. No real sensitive notes
are authorized here.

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
each belongs to at most one household. `people: []` clears membership without
deleting the identifier; move people by clearing the old link first in the same
transaction. No surname, observed address, thread, spouse status or chat
membership produces a household.

### Undo

```json
{ "type": "undo", "revision": 3 }
```

Undo must be the sole operation and name the current revision. It restores the
prior assignments/curation in a **new** revision; undoing the undo redoes it.
Older errors use explicit splits/merges, not history rewriting. Canonical IDs are
never deleted: IDs created by the undone change remain unassigned or alias the
restored destination, and new household IDs remain empty, preserving note
references. Inspection exposes `unassignedPersonIds`; consumers must not silently
drop them.

## Sheet-backed canonical directory

A **synthetic, offline snapshot contract**, not an authenticated connector. A
Sheet becomes the canonical roster through explicit exact-byte adoption;
Google Contacts/People/CSV may seed it once and then remain source observations
only. The legacy `contacts:csv` preview cannot refresh it.
There is no network transport, source mutation, sign-in or private-data bypass.

### Preservation-first snapshot and seed

The local capture envelope (`schemaVersion: 1`, `dataClass: "synthetic"`,
`spreadsheetId`, `tabs: [{title, values: [[cell, ...], ...]}]`) is **not** a raw
Google API response. Preserve all captured tabs, rows,
unknown columns, formulas and metadata. A values-only export cannot certify
preservation of native formatting, formulas, validations or hidden data; any
eventual authenticated adapter must inspect and preserve those before writing.

Managed tables add individual rows beside legacy household display rows:

| Table | Required headers | Meaning |
| --- | --- | --- |
| `Heartbeat people` | `person_id`, `household_id`, `display_name`, `emails`, `phones`, `is_self` | One stable person ID per row; blank household means unassigned, never a guessed couple. Emails/phones are JSON string arrays (or native array cells in synthetic fixtures) retaining every value. `is_self` is an explicit boolean. |
| `Heartbeat households` | `household_id`, `label` | Explicit IDs and labels shared by members. Empty households remain available for existing references. |

Optional people `friendship_tags` holds owner-entered context tags as a JSON string
array (blank means none; at most 50 distinct trimmed tags of 1-80 characters,
compared case-insensitively). Sheets without it keep working; see
[friendship tags](contacts-preview.md#friendship-tags).

Optional household `interval_months` is a positive calendar-month integer
(1-1200) or blank, never converted to days; end-of-month due dates clamp to the
target month's last day. Managed IDs, addresses, booleans and cadence cells must
be literal values; formulas in unknown columns stay opaque and unchanged.

`npm run contacts:sheet -- --seed <synthetic-request.json>` publishes a new,
no-clobber workbook file. Its request names:

| Field | Contract |
| --- | --- |
| `schemaVersion`, `dataClass` | `1`, `synthetic`; reject private requests before input paths. |
| `workbook`, `workbookDigest` | Captured workbook and exact SHA-256; seed only if neither managed table exists. |
| `collection`, `mapping`, `mappingDigest` | Reviewed collection, mapping directory and SHA-256 of `{revision, view}` from inspection. |
| `csv` | Optional **synthetic** Google Contacts CSV seed, not recurring synchronization. |
| `csvLinks` | Optional explicit `{sourceId: "csv-row:2", personId: "<existing-id>"}` links. No matching by names, shared addresses or household display text. |
| `output` | Fresh workbook filename under the normal output-path guard. Paths resolve relative to the request. |

Seeding preserves every active canonical person and household ID and keeps every
nonblank CSV row as a distinct person. Known name/email/phone fields are
projected; original CSV bytes are preserved in the opaque `heartbeatSeedCSV` base64 attachment with their SHA-256. This
attachment is private source content, not authority to interpret extra columns
or upload raw contact notes. Conflicting source names stay unset. Original
workbook and CSV files are never modified.

Legacy display rows remain intact, **not automatically migrated or counted as
resolved people**. Before any real adoption, inventory every original person,
resolve exact source-row/person-ID links and explicitly confirm household
membership; do not infer couples by splitting names. Other legacy columns and
formulas remain opaque until a separately reviewed field migration maps them. This synthetic
seed does not certify that a live legacy sheet has been fully mapped.

### Adoption and refresh

Inspect with `npm run contacts:sheet -- --inspect <synthetic-workbook.json>`,
then submit a normal `contacts:review` request whose sole operation is:

```json
{
  "type": "sheet",
  "file": "sheet-workbook.json",
  "inputDigest": "<exact SHA-256 returned by Sheet inspection>"
}
```

Adoption only reads the input, storing profiles and provenance in
`view.directory`. Refresh must preserve **every** active
canonical person and existing household ID; missing rows, duplicate IDs, alias
reactivation, changed spreadsheet identity and stale digests fail atomically.
No implicit deletion or merge exists; old aliases and assignments remain.

After adoption, inspection's `identities` are Sheet profiles; `sourceIdentities`
are source observations. Google profile edits cannot
replace canonical names/addresses or create people. New observations remain
unresolved until explicitly linked with
`{"type":"assign","identityKey":"<source-key>","personId":"<sheet-person-id>"}`.
Assignments do not copy addresses into the Sheet, and existing assignments cannot
silently move. Local
household/merge/split/undo operations cannot bypass Sheet authority.

Curated records stay in their stores under unchanged IDs; adoption never rewrites those files.
Audience review goes stale on mapping changes and uses only Sheet addresses,
with its existing address checks. Local rhythm edits
cannot override a Sheet-managed cadence; blank cadence means unset, not zero.
Observed activity never resets a confirmed meaningful-connection date.

### Live-access limitation

Development, tests and these commands remain synthetic-only. Never label the
owner's CSV or Sheet capture synthetic. Inspecting or enriching a private Sheet,
interpreting additional contact columns, and Google Contacts merges require
their separately authorized per-run route and working source access. A rendering
toolbar is not write verification. No live migration/update is claimed.

## Persistence and downstream contract

`identity-review.json` (schema version 1) contains `dataClass`, monotonic
`revision`, exact `collectionDigest`, `identityDigests`, `inactiveIdentityKeys`,
current `view` and append-only `history`. `view` holds `people` (ID to `{mergedInto: null | activePersonId}`), `assignments` (identity
key to active person ID) and `households` (ID to `{label, people}`).

History entries record revision, timestamp, reason, collection digest,
operations/evidence and full `before`/`after` views; undo never discards history.
Tombstoned, colliding and missing identities are excluded from matching and
registration; their links and references survive as inactive and are reused if
the identities return. Downstream consumers must not
present inactive mappings as observed current people or silently discard them.
Inspection also exposes `excludedIdentityKeys` for current tombstones/collisions.

An exclusive `identity-review.lock`, revision precondition and atomic rename
prevent overlapping or partial transactions; one bad operation rolls back the
whole request. The collection is read as one snapshot, never modified, and bound
by digest. [Privacy policy](../privacy.md) storage limitations still apply; this
is not encryption, network-filesystem certification or secure deletion. After a
crash, inspect the revision before retrying; remove only the exact stale lock
after verifying its recorded PID stopped.

Downstream CONTACTS-023/024 must load an explicit mapping revision with its
collection digest, resolve aliases without destroying original note/source
references, show unassigned or unreviewed identities, and carry the revision in
every output. Do not silently use the latest mapping for an old report. The
collector manifest's `identityMappingRevision` stays null; no post-collection
command mutates collection history, checkpoints or provenance.

CLI output retains the collection's per-source statuses, freshness, coverage and errors. Exit 0 means a complete collection;
2 partial/unavailable coverage (the mapping can still commit),
`reconciliationRequired`, collisions or broken `unresolvedTargets`; 1 a fatal
review/storage failure. Absent historical targets stay informational
`pendingTargets`. Successful identity review is not successful
source acquisition.

Rationale and revisit conditions: [CONTACTS-022](../decisions.md#contacts-022).
