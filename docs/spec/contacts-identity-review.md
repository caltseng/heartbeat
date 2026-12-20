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

Owner-entered tags use separate schemas: [preview Sheet](contacts-preview.md#selected-sheet-identity-source)
(`Contact ID`) and synthetic managed workbook (`person_id`).
Formats: [`friendship-tags.ts`](../../src/contacts/sheet/friendship-tags.ts),
[`friendship-tag-data.ts`](../../src/contacts/model/friendship-tag-data.ts);
[examples](../../src/contacts/sheet/friendship-tags.test.ts) and [privacy rules](../privacy.md).

- Optional `friendship_tags` are never inferred, fingerprinted or used to join
  people. Missing columns work; malformed cells fail.
- The **Christian** checkbox keeps a private draft for the optional per-contact
  `christian_status` boolean. Legacy `christian` is checked; `not_christian`,
  `not_sure` and blank are unmarked, not negative assertions. Reading never rewrites
  cells. Use the **Not marked Christian** queue with search. Catalogues and proposals
  cannot set status. It affects neither identity nor households, is excluded from
  other views, ordinary exports and synthetic transfers, and is stored separately
  from tags so older pages cannot replace it.
- **Business** shares a browser preference with Connections and reach-out by exact
  Sheet contact, not a Sheet draft. **Done** commits a card's Business choice
  and excludes the business from both Sheet columns. Source-classified businesses
  are excluded by default and can be restored with **Not a business**.
- Chips and shortcuts 1–9 follow catalogue order, then other Sheet labels
  alphabetically (ignoring case). New labels append in creation order through
  reloads in the same tab. Selection, Undo and inheritance never move chips.
  Card edits stay local until **Done**. **Tag several at once** shows a checkbox
  per card; Shift-click selects a range on the current page. Choose tags to add
  and optional Christian or Business changes, then **Apply to N**. The batch
  updates the selected cards in one undoable step without completing them or
  changing anyone else. **Clear** or leaving the mode clears the selection.
  C toggles Christian; B toggles Business.
- **Done** in triage and Quick tag finalizes the current choices, replaces the
  person in queue order, and offers Undo. In triage, Enter on a contact's name
  does the same; in Quick tag, Enter or Space completes the card. Done with no
  tags records a completed review without inventing a Sheet change. **Skip**
  defers review. Use the **Done** filter to reopen a contact. Undoing Done
  restores the card, not an already written Sheet value.
- Sort by latest direct day, distinct direct days in 12 months, name and ID.
  Use Messages, owner-sent Gmail, Muse and native evidence with exact or reviewed
  bindings, snapshot cutoffs and source zones, never device time. Label shared-chat activity separately;
  unknowns follow (named first). Unlinked WhatsApp stays unknown. Edits preserve order.
- Only `triage.html` contains the panel, data and script. **Prepare Sheet changes**
  downloads a private handoff and shows commands; writes need owner approval.
  After Done, actual tag or Christian changes queue for the connected helper or
  the handoff. Completion is stored separately by Sheet, tab and contact ID,
  survives reloads and rebuilds, and is included as `completedContactIds` in
  the handoff. Loading the file can restore completions without overwriting a
  local reopen. The Sheet planner does not write completion or Business fields.
  A newer matching snapshot clears drafts, but legacy values cannot confirm boolean
  writes. Changed baselines conflict until kept or discarded; handoffs omit
  conflicts and orphans.
- With a selected Sheet, `contacts:csv --friendship-tag-catalogue` or
  `contacts:refresh`'s `friendshipTagCatalogueFile` accepts private JSON (64 KiB):
  `{"schemaVersion":1,"dataClass":"private","kind":"friendship-tag-catalogue","tags":[...]}`.
  Use [Sheet tag limits](../../src/contacts/model/sheet-tables.ts): nonempty,
  trimmed labels, no control characters or case/NFKC duplicates. Chips use
  catalogue spelling. Original bytes: `friendship-tag-catalogue.original.json`.
  Labels are reusable without creating drafts, assigning tags or affecting identity.
- The catalogue may add up to 500 `"relationships":[{"child","parent"}]`, for
  example `Community A -> Region A`. Both must be catalogue tags (case/NFKC-insensitive,
  stored in catalogue spelling); self-links, repeats, unknown labels, extra fields
  and cycles fail (`invalid_friendship_tag_catalogue`). A child may have several
  parents. Effective tags are explicit tags then every transitive ancestor,
  deduplicated; an explicit parent stays explicit. Flat catalogues are unchanged.
- Provenance: the `friendship_tags` cell, drafts and each change's
  `before`/`after` hold explicit tags only. Inherited tags are derived from the
  catalogue on every load, shown dashed with sources, counted for cards, search
  and progress, and never stored, drafted or written; changes and plans may carry
  informational `inheritedAfter` (disjoint from `after`, never in `value`).
  Removing a child drops a parent only if no other explicit tag implies it and it
  was not chosen; choosing an inherited tag makes it explicit. Loading writes
  nothing and needs no migration. The tag limit counts effective tags.
- Optional private proposals (`contacts:csv --friendship-tag-proposals`, or
  `friendshipTagProposalsFile`) are owner-prepared prompts, not a
  classifier: `{"schemaVersion":1,"dataClass","kind":"friendship-tag-proposals",
  "spreadsheetId","selectedTab","idColumn":"Contact ID","sheetIdentityFingerprint",
  "proposals":[{"contactId","currentTags","proposedTags","reason"}]}` (1 MiB).
  Targets must match the selected Sheet and fingerprint
  (`friendship_tag_proposals_stale`). At most 5000, one per known Contact ID;
  `proposedTags` adds at least one valid label to `currentTags` within the tag
  limit; labels and `reason` (trimmed, 1-280 characters) are plain text without
  control, zero-width or bidirectional characters. Anything else fails
  (`invalid_friendship_tag_proposals`). Proposals whose `currentTags` no longer
  match are stale and not offered. They are embedded apart from tags and drafts,
  kept as `friendship-tag-proposals.original.json`, create no draft until
  accepted and are hidden for contacts with drafts.
- `contacts:friendship-tags` plans by stable Contact ID. It checks spreadsheet,
  tab, ID column and data class (`friendship_tags_stale`) and edited baselines
  (`friendship_tags_conflict`). Plans pin digest, header and exact cells. Only
  the private Sheet download includes status (v3); `christianStatus` pins its
  header, expected cells and booleans. Tags alone stay v1; v2 remains readable;
  legacy unmarked-to-unmarked changes produce no status write.
- Check every approved header, ID and exact expected cell before writing
  together; re-plan on mismatch. `--readback` compares parsed tag arrays by
  Contact ID: `after` is applied, `before` is pending, otherwise conflict.
  Status stays pending until a strictly newer dated snapshot, then compares
  exact cells: planned value is applied, expected cell is pending, otherwise
  conflict. Exit **0** only if all updates are applied, else **2**. Keep
  handoffs private.

### Sheet helper

`npm run contacts:triage-sync -- --config "<private triage-sync.json>"` binds
`127.0.0.1:47613`; use its per-run key and `Origin: null` or exact `allowedOrigins`,
e.g. `["http://browser-preview-local.localhost"]`. Drafts exclude businesses.
Answer batch prompts in the terminal. If offered, [Always allow this tool](https://developers.google.com/workspace/guides/mcp-elicitation#approval-choices)
remembers consent. Don't edit or sort during sync: writes aren't conditional.
Before **Retry Sheet sync**, check unverified writes against the Sheet and
`triage-sync-receipts.jsonl`. Conflicts offer
**Keep my draft** or **Use Sheet value**. Private config:
`{"schemaVersion":1,"dataClass":"private","kind":"triage-sync-config","sheetFile","triageFile","range":"A1:AZ5002"}`.
Off PATH? Set `cli.executable` to the absolute executable path.