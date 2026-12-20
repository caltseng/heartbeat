# Heartbeat identity review: CONTACTS-022

Synthetic-only canonical overlays use the
[`contacts-identity-review` skill](../../.agents/skills/contacts-identity-review/SKILL.md).
No live acquisition, aggregation, rendering or note editing.
[CONTACTS-027](contacts-curated-records.md) captures notes against these IDs.

## Separate offline preview candidate review

[Link people](contacts-preview.md#saved-people-identity-source-and-per-build-review)
never writes Sheet or canonical identities.

Unique Sheet mailboxes bind. Gmail and Googlemail ignore case, dots and plus
suffixes in the local part; other domains and stored values are unchanged.
Refresh rechecks shared-mailbox transfers. Contradicted approvals, including
owner aliases, stay unbound pending review.

Full-name joins fold case, accents, punctuation and parentheticals. ID-less
entries can join within and across platforms, including Muse/native copies.
Distinct platform IDs or usernames, chat co-occurrence, competing Sheet IDs,
address or household conflicts, and owner exceptions block attribution.
Exact chat overlaps retain IDs; Instagram folder usernames are hashed.

Unique, conflict-free Sheet matches show saved activity as “matched by name.”
Groups, including current rosters, show shared activity, not personal dates. Gmail
Triage prefers owner-sent dates; thread recency alone adds no interaction day.
**Not this person** or separation reverses inference, not exact links. Wrapped
and tag collections are unchanged.

The private gate audits surviving pairs, separations, Reach out gaps (including
Messages rosters), joins and nickname suggestions. Missing eligible name
activity fails; `identityReview.gainedActivity` counts newly dated Sheet contacts.

**Same person as** prefills search. Review inferred links individually; nicknames,
3+ letter prefixes and first names only suggest. Bulk rechecks safe exact drafts.

## Request and workflow

After explicit adoption, the [Sheet directory](#sheet-backed-canonical-directory)
owns canonical people, contact details and households.

`npm run contacts:review -- --inspect <request.json>` inspects;
`npm run contacts:review -- --request <request.json>` commits one transaction.

Shapes: [`identity-review.ts`](../../src/contacts/review/identity-review.ts).
Examples: [`identity-review.test.ts`](../../src/contacts/review/identity-review.test.ts).
Mutations need inspected `expectedRevision` (`0` for new), exact
`collectionDigest` and a nonempty `reason` citing explicit review. Checkout
output belongs under `.private/contacts/`. Empty `operations` registers new
identities or reaffirms a new snapshot digest; no-change repeats fail.

Unknown fields, payloads, bodies, notes, missing inputs and malformed JSON fail.
Complete or partial collections must expose CONTACTS-021's version-1
`reconciliation`; replay legacy synthetic snapshots through the current collector.
Private requests fail with `private_collection_disabled` before reading
collection paths, even on inspection. Apply the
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
  new snapshot is accepted. Refresh acknowledges evidence, not equivalence;
  assignments and notes stay unchanged. Deleted or colliding identities cannot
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

The overlay never reads, rewrites or repartitions notes. Consumers resolve
aliases without changing original IDs. After partial splits, CONTACTS-027
requires explicit note curation, including for inactive or unassigned IDs.

## Sheet-backed canonical directory

The synthetic legacy directory requires exact-byte adoption. Google Contacts/People/CSV
can seed it once; afterward they are observations only. `contacts:csv` cannot refresh it.

[Sheet v2](../../src/contacts/sheet/v2-sync.ts) previews both legacy contracts.
Previews retain incompatible text. Seed validates canonical rows before writing. Cutover verifies digest-approved read-back.
Rollback restores the prior cache, rejects orphaned targets, and invalidates view approvals.
Generated Connections and Activity preserve adjacent annotations. No live adapter or atomic CAS.

### Preservation-first snapshot and seed

The local capture envelope is not a raw Google API response. Preserve tabs, rows,
unknown columns and metadata. A values-only export cannot certify formatting,
formulas, validations or hidden data.

Workbook, managed-table headers and seed request shapes:
[`sheet-directory.ts`](../../src/contacts/sheet/sheet-directory.ts) and
[`sheet.ts`](../../src/contacts/sheet/sheet.ts); runnable examples:
[`sheet.test.ts`](../../src/contacts/sheet/sheet.test.ts). Managed rows hold one
stable person ID each; a blank household means unassigned, never a guessed
couple, and `is_self` is explicit. Empty households remain available for
existing references. Optional household `interval_months` is a calendar-month
integer or blank, never converted to days; end-of-month due dates clamp. Managed
cells must be literal values; formulas in unknown columns stay opaque.

Optional people `friendship_tags` holds a JSON string array of
[friendship tags](#friendship-tags) (blank means none).

`npm run contacts:sheet -- --seed <synthetic-request.json>` publishes a new,
no-clobber workbook only if neither managed table exists, bound to the exact
workbook and mapping digests. Private requests fail before reading input paths.
An optional **synthetic** Google Contacts CSV seed is not recurring
synchronization; CSV rows link to people only through explicit `csvLinks`, never
by names, shared addresses or household display text.

Seeding preserves every active canonical person and household ID; each
nonblank CSV row stays a distinct person. Known name/email/phone fields are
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
then submit a `contacts:review` request whose sole `sheet` operation
carries that inspection's exact `inputDigest`.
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

Curated records stay in their stores under unchanged IDs; adoption never rewrites them.
Audience review goes stale on mapping changes and uses only Sheet addresses.
Local rhythm edits
cannot override a Sheet-managed cadence; blank cadence means unset, not zero.
Observed activity never resets a confirmed meaningful-connection date.

### Live-access limitation

Development, tests and these commands remain synthetic-only; never label
owner captures synthetic. Inspecting or enriching a private Sheet,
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
the identities return. Consumers must neither present inactive mappings as
current people nor discard them.
Inspection also exposes `excludedIdentityKeys` for current tombstones/collisions.

An exclusive `identity-review.lock` and revision precondition prevent
overlapping or partial transactions; one bad operation rolls back the whole
request. The collection is read as one snapshot, never modified, and bound by
digest. Crash recovery follows the
[shared rule](contacts-technical-spec.md#local-execution-and-interpretation):
inspect the revision before retrying.

Consumers must load an explicit mapping revision with its collection
digest, resolve aliases without destroying original references, show unassigned
or unreviewed identities and carry the revision in every output; never the latest
mapping for an old report. The collector manifest's `identityMappingRevision`
stays null.

Exit 2 covers partial/unavailable coverage (the mapping can still commit),
`reconciliationRequired`, collisions or broken `unresolvedTargets`; historical
`pendingTargets` stay informational. Identity review success is not source acquisition.

## Friendship tags

Tags use `Contact ID` in the [preview Sheet](contacts-preview.md#selected-sheet-identity-source)
and `person_id` in synthetic workbooks. Schemas: [`friendship-tags.ts`](../../src/contacts/sheet/friendship-tags.ts),
[`friendship-tag-data.ts`](../../src/contacts/model/friendship-tag-data.ts);
[examples](../../src/contacts/sheet/friendship-tags.test.ts) and [privacy rules](../privacy.md).

- Tags never drive identity joins or fingerprints. Missing columns work; malformed cells fail.
- **Christian** (C) drafts `christian_status`. Legacy `christian` is checked;
  others are unmarked, not negative. Use **Not marked Christian**. Separate storage protects
  status from older editors. Identity, households, catalogues and proposals are independent.
- **Business** (B) drafts an exact-contact choice; Done shares with Connections
  and reach-out. [Businesses](contacts-preview.md#businesses) cannot sync tags or status.
  **Not a business** restores eligibility.
- Chips follow catalogue order, alphabetized Sheet tags, then new labels.
  Quick tag ranks related tags first; **1** toggles the first.
- **Tag several at once** uses checkboxes or page-local Shift-click.
  **Apply to N** adds tags and optional Christian or Business with one Undo.
  **Clear** or leaving deselects.
- **Tag household too** (H) offers an added tag to named members, listing those
  skipped because they are tagged or Done. Undo reverts the batch.
- **Groups** shows platform, observed count and activity. **Tag members** here
  or in Connections reviews exceptions before one undoable apply, excluding you,
  businesses, existing tags, unidentified members and unfinished reviews.
  Stable groups offer each newcomer tag separately, never automatically. Save or undo exceptions.
- **Done** (D or Quick tag Enter/Space) finalizes choices and allows reopening.
  **Skip** defers. Undo restores the card, not Sheet cells.
- Suggestions explain linked chat names, tagged peers, household tags, exact email
  domains and North American area codes. Highlights never select. Number keys toggle;
  **A** accepts scores ≥75/100 and completes one undoable review. Area codes alone
  cannot qualify; parents stay implicit. Dismissals persist by tab/contact.
  **Easiest first** defaults to suggestion, then recency. Rounds exclude businesses
  and contacts lacking a name or usable address.
- **Suggestion keywords** adds aliases, domains and area codes to catalogue names
  ([schema](tag-suggestion-keywords.schema.json), [synthetic example](tag-suggestion-keywords.synthetic.example.json)).
  Save scoped to browser and Sheet tab, never Git.
- Triage sorts exact/reviewed activity by latest direct day, distinct direct
  days in 12 months, name, ID. Then shared and unknown, named first. Use saved dates.
- Only `triage.html` embeds data. Done queues drafts for approved helper writes
  or **Prepare Sheet changes**. Completion and Business write no cells. Private handoffs
  preserve `completedContactIds` and reopens, excluding conflicts and orphans.
  `groupTagging` preserves chart drafts and absent group rules without Sheet writes.
  New matching reads clear drafts; legacy status cannot confirm booleans.
- `contacts:csv --friendship-tag-catalogue` or refresh's
  `friendshipTagCatalogueFile` accepts private JSON (64 KiB):
  `{"schemaVersion":1,"dataClass":"private","kind":"friendship-tag-catalogue","tags":[...]}`.
  [Sheet limits](../../src/contacts/model/sheet-tables.ts) apply. Loading the catalogue
  does not create Sheet drafts or identity changes. Original: `friendship-tag-catalogue.original.json`.
- Optional `"relationships":[{"child","parent"}]` (500 max) use known labels,
  case/NFKC-insensitive with catalogue spelling. Self-links, repeats, extra fields
  and cycles fail (`invalid_friendship_tag_catalogue`).
- Optional `christianDefaultTags` lists distinct active catalogue labels. When
  the owner adds one of these tags, directly or through a child tag, a blank
  Christian checkbox is drafted as checked. Tags and the checkbox share Undo.
  Uncheck it before choosing **Done** to finalize only the tag edit.
  **Draft Christian status for existing tags** prepares a one-time backfill
  per list and Sheet tab in this browser. It checks for blank status, not
  unchecked or legacy choices, and never replaces a status draft. An explicit
  Clear is remembered in this browser and follows Undo. At sync, the status
  must still be blank and the Sheet tags must match the draft's baseline.
- Optional `retiredTags` lists entries with `tag` and, for a merge, `mergeInto`,
  both catalogue labels. A merge target must be active. Retired labels are no
  longer choices, and relationships to or from them are removed. Retired
  suggestion keywords are dropped or shown on the merge target; **Save
  suggestion keywords** saves that map in the browser. Merged lists over 25
  entries keep all keywords for suggestions until you choose which to save.
  **Draft retired tag
  changes** prepares per-contact removals or replacements, preserving other
  tags and removing duplicates in order. Review these drafts and choose **Done**.
  Both maintenance actions use the same approved Sheet batch and read-back
  as manual drafts.
- Cells, drafts and `before`/`after` store explicit tags. Inherited chips show
  fill, dashed borders and sources; `aria-pressed` means explicit. Click to
  keep an ancestor; removing children unlights unsupported implicit ancestors.
  Derive unique transitive tags for cards, search, progress and limits without writes.
  `inheritedAfter` is informational, disjoint from `after`, never in `value`.
- Owner proposals (`contacts:csv --friendship-tag-proposals` or `friendshipTagProposalsFile`)
  are optional private prompts, not classification (1 MiB limit):
  `{"schemaVersion":1,"dataClass","kind":"friendship-tag-proposals",
  "spreadsheetId","selectedTab","idColumn":"Contact ID","sheetIdentityFingerprint",
  "proposals":[{"contactId","currentTags","proposedTags","reason"}]}`.
  Sheet/fingerprint mismatch fails (`friendship_tag_proposals_stale`); omit
  stale `currentTags`. Require up to 5000 unique known IDs and a new valid label
  within limits. Labels and trimmed 1–280-character reasons forbid controls,
  zero-width and bidi characters (`invalid_friendship_tag_proposals`).
  Original: `friendship-tag-proposals.original.json`. Proposals are separate
  and hidden over drafts; accepting stages tags without leaving Proposals until Done or Skip.
- `contacts:friendship-tags` plans by stable Contact ID. Validate Sheet, tab,
  ID column and data class (`friendship_tags_stale`), then edited baselines
  (`friendship_tags_conflict`). Pin digest, headers and exact cells. Private
  status handoffs (v3) pin status header, cells and booleans in `christianStatus`.
  Tags alone use v1; v2 remains readable. Legacy unmarked-to-unmarked is not written.
- Check approved headers, IDs and exact expected cells before writing; re-plan
  on mismatch. `--readback` compares parsed tag arrays by Contact ID: `after`
  is applied, `before` pending, otherwise conflict. Status needs a strictly newer
  dated snapshot, then planned exact cells mean applied, expected cells pending,
  otherwise conflict. Exit **0** if all applied, else **2**.

### Sheet helper

`npm run contacts:triage-sync -- --config "<private triage-sync.json>"` binds
`127.0.0.1:47613`, serves the published pages and photos beside `triageFile`
read-only by exact name and prints `http://127.0.0.1:47613/triage.html#heartbeat-sync=<key>`;
open that, as app panels block cross-origin loopback. Other origins need
`Origin: null` or exact `allowedOrigins`; all calls need the key. Carry drafts
over with **Prepare Sheet changes**, then **Load saved Sheet changes**.
Drafts exclude businesses. Answer batch prompts in the terminal. If offered,
[Always allow this tool](https://developers.google.com/workspace/guides/mcp-elicitation#approval-choices)
remembers consent. Don't edit or sort during sync: writes aren't conditional.
Before **Retry Sheet sync**, check unverified writes against the Sheet and
`triage-sync-receipts.jsonl`. Conflicts offer
**Keep my draft** or **Use Sheet value**. Private config:
`{"schemaVersion":1,"dataClass":"private","kind":"triage-sync-config","sheetFile","triageFile","range":"A1:AZ5002"}`.
Off PATH? Set an absolute `cli.executable`.

Calls are only `get_spreadsheet` and `update_spreadsheet`. Read-only
check: `gwscli sheets get_spreadsheet --spreadsheetId=<ID> --ranges="'<tab>'!A1:B2" --includeGridData --fields=sheets.properties.title --fields=sheets.data.rowData.values.formattedValue`
prints `content.sheets`; keep output private.