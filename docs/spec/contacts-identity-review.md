# Heartbeat identity review: CONTACTS-022

Local synthetic-only canonical identity overlay, operated through the
[`contacts-identity-review` skill](../../.agents/skills/contacts-identity-review/SKILL.md).
There is no live acquisition, note editor,
aggregation or graph renderer here. [CONTACTS-027](contacts-curated-records.md) separately
captures synthetic notes against these IDs.

## Separate offline preview candidate review

[Link people and `candidate-links.json`](contacts-preview.md#saved-people-identity-source-and-per-build-review)
review preview identities only. They never merge canonical people, write the
Sheet, or change this overlay's synthetic-only guard.

## Request and workflow

The source-registration workflow below applies until explicit Sheet adoption;
then the [Sheet directory](#sheet-backed-canonical-directory) owns canonical people/contact details and household membership.

`npm run contacts:review -- --inspect <request.json>` is read-only.
`npm run contacts:review -- --request <request.json>` commits one transaction.

Request and operation shapes: [`identity-review.ts`](../../src/contacts/review/identity-review.ts)
(`object(...)` validators); runnable examples:
[`identity-review.test.ts`](../../src/contacts/review/identity-review.test.ts).
Mutations need the inspected `expectedRevision` (`0` for a new mapping), the
exact snapshot `collectionDigest` and a nonempty `reason` describing an explicit
review, not an inferred match. Output inside this checkout must be under
`.private/contacts/`. Empty `operations` registers new identities or reaffirms
links for a new snapshot digest; repeated no-change transactions fail.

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

### Operation rules

- **`merge`**: names distinct active people including the survivor; evidence
  entries must connect all of them through at least two distinct assigned
  identity keys each. Merging self with non-self fails. Email evidence trims
  whitespace and case-folds only the domain. Phone evidence strips
  spaces/parentheses/dots/hyphens and requires an explicit international `+`
  and 7-15 digits; no region is guessed. Provider evidence needs a nonempty
  reviewer `reference` and only `idKind: provider` identities; it is a recorded
  assertion, not a lookup. Names and group membership are never evidence.
  Source addresses are never rewritten; shared household addresses, recycled
  numbers and stale profiles still require human judgment. Assignments move to
  the survivor; merged people remain aliases via `mergedInto`. Different
  existing households block the merge until curation resolves them.
- **`refresh`**: inspection lists `changedIdentityKeys` whose metadata differs
  from the last reviewed fingerprint; each needs an explicit refresh before the
  new snapshot is accepted. Refresh acknowledges evidence, not equivalence, and
  leaves assignments and notes unchanged. Deleted or colliding identities cannot
  be refreshed or used as merge evidence.
- **`split`**: moves a nonempty proper subset of a person's identities to a new
  canonical ID or reactivates one of that person's aliases. It cannot target an
  unrelated active person, empty the original, erase evidence or copy household
  membership.
- **`household`**: explicitly replaces that household's membership. People must
  be active and belong to at most one household; an empty list clears membership
  without deleting the ID. No surname, address, thread, spouse status or chat
  membership produces a household.
- **`undo`**: must be the sole operation and name the current revision. It
  restores the prior view in a **new** revision; older errors use explicit
  splits/merges, not history rewriting. Canonical IDs are never deleted;
  inspection exposes `unassignedPersonIds` and consumers must not drop them.

Notes are outside this overlay: it never reads, rewrites or repartitions them.
A note keeps its original person ID; consumers resolve aliases but retain the
original reference. After a partial split, note ownership on the combined person
is **not known** without explicit note curation. CONTACTS-027 must honor this,
including notes on inactive or unassigned IDs.

## Sheet-backed canonical directory

The synthetic legacy directory requires exact-byte adoption. Google Contacts/People/CSV
can seed it once; afterward they are observations only. `contacts:csv` cannot refresh it.

[Sheet v2](../../src/contacts/sheet/v2-sync.ts) previews both legacy contracts.
Previews retain incompatible text. Seed validates canonical rows before writing. Cutover verifies digest-approved read-back.
Rollback restores the prior cache, rejects orphaned targets, and invalidates view approvals.
Generated Connections and Activity preserve adjacent annotations. No live adapter or atomic CAS.

### Preservation-first snapshot and seed

The local capture envelope is not a raw Google API response. Preserve tabs, rows,
unknown columns and metadata. A values-only export cannot certify preservation
of formatting, formulas, validations or hidden data.

Workbook, managed-table headers and seed request shapes:
[`sheet-directory.ts`](../../src/contacts/sheet/sheet-directory.ts) (`validateWorkbook`,
`PEOPLE_TAB`, `HOUSEHOLDS_TAB`, `seedSheet`) and
[`sheet.ts`](../../src/contacts/sheet/sheet.ts); runnable examples:
[`sheet.test.ts`](../../src/contacts/sheet/sheet.test.ts). Managed rows hold one
stable person ID each; a blank household means unassigned, never a guessed
couple, and `is_self` is explicit. Empty households remain available for
existing references. Optional household `interval_months` is a calendar-month
integer or blank, never converted to days; end-of-month due dates clamp. Managed
cells must be literal values; formulas in unknown columns stay opaque.

Optional people `friendship_tags` holds owner-entered context tags as a JSON string
array (blank means none); see [friendship tags](#friendship-tags).

`npm run contacts:sheet -- --seed <synthetic-request.json>` publishes a new,
no-clobber workbook only if neither managed table exists, bound to the exact
workbook and mapping digests. Private requests fail before reading input paths.
An optional **synthetic** Google Contacts CSV seed is not recurring
synchronization; CSV rows link to people only through explicit `csvLinks`, never
by names, shared addresses or household display text.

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
then submit a normal `contacts:review` request whose sole `sheet` operation
carries the exact `inputDigest` returned by that inspection.
Adoption only reads the input, storing profiles and provenance in
`view.directory`. Refresh must preserve **every** active
canonical person and existing household ID; missing rows, duplicate IDs, alias
reactivation, changed spreadsheet identity and stale digests fail atomically.
No implicit deletion or merge exists; old aliases and assignments remain.

After adoption, inspection's `identities` are Sheet profiles; `sourceIdentities`
are source observations. Google profile edits cannot
replace canonical names/addresses or create people. New observations remain
unresolved until explicitly linked with an `assign` operation.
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

Stored shape: `IdentityReviewState` and `MappingView` in
[`types.ts`](../../src/contacts/core/types.ts). `revision` is monotonic and
`history` append-only, with full `before`/`after` views; undo never discards
history.
Tombstoned, colliding and missing identities are excluded from matching and
registration; their links and references survive as inactive and are reused if
the identities return. Downstream consumers must not
present inactive mappings as observed current people or silently discard them.
Inspection also exposes `excludedIdentityKeys` for current tombstones/collisions.

An exclusive `identity-review.lock` and revision precondition prevent
overlapping or partial transactions; one bad operation rolls back the whole
request. The collection is read as one snapshot, never modified, and bound by
digest. Crash recovery follows the
[shared rule](contacts-technical-spec.md#local-execution-and-interpretation):
inspect the revision before retrying.

Downstream consumers must load an explicit mapping revision with its collection
digest, resolve aliases without destroying original references, show unassigned
or unreviewed identities and carry the revision in every output; never the latest
mapping for an old report. The collector manifest's `identityMappingRevision`
stays null.

Exit 2 covers partial/unavailable coverage (the mapping can still commit),
`reconciliationRequired`, collisions or broken `unresolvedTargets`; historical
`pendingTargets` stay informational. Successful identity review is not
successful source acquisition.

## Friendship tags

Owner-entered friendship/context tags on authoritative Sheet contacts, the
standalone `triage.html` view and `contacts:friendship-tags`. Cell format, draft/change
file shapes and plan fields: [`friendship-tags.ts`](../../src/contacts/sheet/friendship-tags.ts)
and [`friendship-tag-data.ts`](../../src/contacts/model/friendship-tag-data.ts);
examples in [`friendship-tags.test.ts`](../../src/contacts/sheet/friendship-tags.test.ts).
Data, approval and storage rules are in the [privacy boundary](../privacy.md).
Tags apply to both the [preview Sheet](contacts-preview.md#selected-sheet-identity-source)
snapshot (`Contact ID`) and the synthetic managed workbook above (`person_id`);
the two Sheet schemas stay separate.

- The optional `friendship_tags` column is owner categorization: outside the
  identity fingerprint, never inferred and never joining people. Old Sheets
  without it still work; malformed cells fail.
- On selected Sheets, `christian_status` is a separate optional per-contact
  boolean cell. The **Christian** checkbox saves a local draft immediately:
  checked is Christian; unchecked is not marked, not a negative assertion.
  Legacy `christian` is checked; `not_christian`, `not_sure` and blank are
  unchecked. Reading these values does not rewrite them.
  Combine the **Not marked Christian** queue with contact search. Neither the catalogue
  nor proposals can set it. It never affects identity or households and is
  excluded from other pages, ordinary exports and synthetic store transfer.
  Browser storage separates status from tags so older triage pages cannot
  replace a saved status draft.
- The **Business** checkbox shares the browser choice with Connections and
  reach-out, keyed to the exact Sheet contact. A Google Contacts business is
  checked and locked with the reason. Business choices are not Sheet drafts.
- Cards come before secondary navigation. Use inline chips or add a tag to reuse it across cards; recent tags
  come first. Changes save locally without advancing. Select cards (Shift for
  a range) to apply a tag or either checkbox from one selected card; Undo remains
  per person. No household expansion. Use C to toggle Christian and B to toggle Business.
- Order by latest known direct day, then distinct direct days in the last 12
  months, name and ID. Count linked one-to-one Google Messages, owner-sent Gmail
  and Muse recency, and linked native evidence. Follow source zones and snapshot
  cutoffs; never use device or build time. Shared-chat activity follows, labelled
  as group activity, then unknowns (named first). Unlinked WhatsApp stays unknown.
  Exact or reviewed bindings only; no joins by name. Edits keep card order stable.
- Only standalone `triage.html` contains this panel, data and script; other
  workspace pages link to it. Prepare Sheet changes downloads the private handoff
  and shows plan and readback commands; owner approval still gates writes. A later snapshot
  with matching values clears an applied draft; a legacy value does not confirm
  a boolean write. Changed baselines conflict
  until kept or discarded; conflicts and orphans are excluded from handoffs.
- An optional private reusable-tag catalogue (`contacts:csv
  --friendship-tag-catalogue`, or `friendshipTagCatalogueFile` in a
  `contacts:refresh` request) offers saved labels as reusable choices before any
  contact uses them. It is exactly `{"schemaVersion":1,"dataClass":"private",
  "kind":"friendship-tag-catalogue","tags":[...]}` (64 KiB max). Label count and
  length use the [Sheet tag limits](../../src/contacts/model/sheet-tables.ts).
  Labels must be nonempty, trimmed, and free of control characters,
  with no case/NFKC duplicates; anything else fails
  (`invalid_friendship_tag_catalogue`). It needs a selected Sheet, is embedded
  separately as `catalogue` and its bytes are kept as
  `friendship-tag-catalogue.original.json`. Labels never tag a contact, create
  drafts or enter identity fingerprints; a spelling already used on a contact or
  draft wins. Without it the view is unchanged.
- The catalogue may add optional `"relationships":[{"child","parent"}]` (at most
  500), for example `Community A -> Region A` and `Community B -> Region B`.
  Both labels must be catalogue tags (matched case/NFKC-insensitively, stored in
  catalogue spelling); self-links, repeated pairs, unknown labels, extra fields
  and cycles fail (`invalid_friendship_tag_catalogue`). A child may have several
  parents. Effective tags are a contact's explicit tags followed by every
  ancestor, transitively, deduplicated by the canonical comparison; an explicit
  parent stays explicit. Flat catalogues and contacts are unchanged.
- Provenance contract: the Sheet `friendship_tags` cell, browser drafts and
  each change's `before`/`after` hold explicit selections only. Inherited tags
  are derived from the current catalogue on every build and load, shown dashed
  with their sources in triage, used for cards, search, uncategorized counts and
  progress, and never stored, drafted or written. Changes files and plans may
  carry an informational `inheritedAfter` (disjoint from `after`, never in
  `value`), so read-back restores explicit tags and inferred ones are never
  mistaken for fresh selections. Removing a child drops a parent only when no
  other explicit tag implies it and it was not chosen explicitly; choosing an
  inherited tag makes it explicit. Existing Sheet tags and pre-hierarchy drafts
  need no migration, and loading writes nothing. The shared tag limit counts
  effective tags for additions.
- Optional private proposals (`contacts:csv --friendship-tag-proposals`, or
  `friendshipTagProposalsFile`) are owner-prepared review prompts, not a
  classifier: `{"schemaVersion":1,"dataClass","kind":"friendship-tag-proposals",
  "spreadsheetId","selectedTab","idColumn":"Contact ID","sheetIdentityFingerprint",
  "proposals":[{"contactId","currentTags","proposedTags","reason"}]}` (1 MiB
  max). Target fields must match the selected Sheet and its identity
  fingerprint (`friendship_tag_proposals_stale`). At most 5000 proposals, one
  per known Contact ID; `currentTags` is the starting value; `proposedTags`
  adds at least one new valid label without exceeding the shared Sheet tag
  limit in total; labels and `reason` are plain
  text without control, zero-width or bidirectional characters; `reason` is
  trimmed, 1-280 characters. Anything else fails (`invalid_friendship_tag_proposals`).
  A proposal whose contact's Sheet tags no longer equal `currentTags` is
  counted stale and not offered. Proposals are embedded apart from tags,
  drafts and the catalogue, kept as `friendship-tag-proposals.original.json`,
  create no draft until accepted and are hidden for contacts with drafts.
- Planning locates rows by stable contact ID, never row numbers. Spreadsheet,
  tab, ID column and data class must match (`friendship_tags_stale`) and each
  edited field's `before` must match the Sheet (`friendship_tags_conflict`).
  The plan pins the Sheet digest, header row and exact cell updates. Only the
  explicit private Sheet download includes status (`schemaVersion: 3`).
  The plan's `christianStatus` block lists its separate header and updates,
  including the exact existing cell and the boolean to write. Tag-only files
  remain v1; old v2 status files and plans are still readable. Legacy changes
  between two unmarked values produce no status write.
- In the approved Sheet workflow, write only when the header, ID and expected
  cells still match, otherwise re-plan. Check every planned cell before any
  write; apply the approved updates together. `--readback` compares by Contact ID:
  `after` is applied, `before` is pending, and other values or missing contacts
  are conflicts; it exits **0** if all updates are applied, otherwise **2**.
  Status readback stays pending without a strictly newer dated snapshot and
  confirms the exact written cell value, not a legacy equivalent.
  Handoff files stay private.
