# Heartbeat identity review: CONTACTS-022

Synthetic-only canonical overlays use the
[`contacts-identity-review` skill](../../.agents/skills/contacts-identity-review/SKILL.md).
No live acquisition, aggregation, rendering or note editing.
[CONTACTS-027](contacts-curated-records.md) captures notes against these IDs.

## Separate offline preview candidate review

[Link people](contacts-preview.md#saved-people-identity-source-and-per-build-review)
never writes Sheet or canonical identities.

Unique Sheet mailboxes bind. Gmail/Googlemail ignore local-part case, dots and
plus suffixes. Other domains and stored addresses stay unchanged. Refresh checks
shared-mailbox transfers; contradicted approvals and owner aliases stay unbound.

Full names fold case, accents, punctuation and parentheticals, even for ID-less
entries and Muse/native copies. Distinct profiles, shared chats, competing Sheet
IDs, address or household conflicts, and owner exceptions block joins. Exact
chat overlaps retain IDs; Instagram folder usernames are hashed.

Confirmed other names join one Sheet contact across sources unless email,
phone or rejection conflicts.
Group rosters stay shared. **Not the same** and rebuilding reverse
name links; exact links survive. Inferred links say “matched by name.” Gmail
Triage prefers owner-sent dates, not thread recency. Wrapped and tags are unchanged.

The private gate checks pairs, separations, Reach out gaps (including Messages
rosters), joins and nicknames. Missing eligible name activity fails;
`identityReview.gainedActivity` counts newly dated Sheet contacts.

**Same person as** prefills search. Nicknames, first names and short prefixes
only suggest until confirmed. Bulk confirmation rechecks safe exact drafts.

### Saved Review links decisions

Review links exports version 4. A confirmation or rejection pairs the saved
source accounts for a conversation person with a Sheet Contact ID. It does not
pin Gmail, name rules or other source files. Entries with no provider account ID
use the saved chat and participant evidence instead; a display name alone is
not an account ID. If a contact or source account is gone, the accounts split
into different people, or new evidence conflicts with a confirmation, **Saved
links to check** explains that choice. Other saved decisions still apply.

To upgrade a version 3 Review links file, rebuild once with the saved inputs it
was reviewed against and the usual `--people-links "<old-file>"` option.
Heartbeat verifies the old input binding, keeps the original unchanged, and
writes `preview\people-links.json`. Use this replacement on future builds; no
new confirmation is needed. If the old file already contained an unplaceable
rejection, its original record is retained and shown for review, not applied
to every person at that contact. Keep both files private and out of Git.
The separate CLI approval of `candidate-links.json` still pins exact inputs.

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

Tag keys: [Sheet](contacts-preview.md#selected-sheet-identity-source) `Contact ID`, synthetic `person_id`.
Schemas: [`friendship-tags.ts`](../../src/contacts/sheet/friendship-tags.ts),
[`friendship-tag-data.ts`](../../src/contacts/model/friendship-tag-data.ts);
[examples](../../src/contacts/sheet/friendship-tags.test.ts) and [privacy rules](../privacy.md).

- Tags never affect joins or fingerprints. Missing columns work; malformed cells fail.
- **Christian** (C) drafts `christian_status` separately from older editors. Legacy `christian` maps to checked;
  otherwise **Not marked Christian**. Identity, households, catalogues and proposals stay independent.
- **Business** (B) drafts by contact; Done shares with Connections and reach-out.
  [Businesses](contacts-preview.md#businesses) cannot sync tags or status without **Not a business**.
- Chips and number keys follow catalogue order, alphabetized Sheet tags, then new labels.
  Suggestions highlight without reordering; **Find a tag** searches the catalogue.
- **Tag several at once**: checkboxes or page-local Shift-click. **Apply to N** adds tags
  and optional Christian or Business with one Undo. **Clear** or leaving deselects.
- **Tag household too** (H) offers tags to named members, listing anyone tagged or Done.
  Undo reverts the batch. Quick tag waits for your choice.
- Both group editors skip you, businesses, unidentified members, existing effective tags and unfinished reviews.
  **Tag group** in Connections applies to Sheet-linked members with one Undo; review missing links in **Link people**.
  **Tag members in Triage** also handles chart-only tags, Christian defaults and explicit newcomer reviews.
- **Done** (D in All tags, Enter or Space in Quick tag) finalizes until reopened. **Skip** defers.
  Undo restores the card, not Sheet cells.
- Quick tag advances only on **Done** or **Skip**. **Repeat last (R)** adds the previous
  completed person's tags without advancing. Christian defaults require review before Done.
  Rounds group by household, chat or likely tags. Recap shows changes and Sheet actions.
- Suggestions explain chats, tagged peers, households, exact email domains and North American area codes.
  Highlights never select. **A** accepts confidence ≥75/100 in one undoable step without advancing
  in Quick tag; in All tags it also finishes the review. Area codes alone
  cannot qualify; parents stay implicit. Dismissals persist by tab/contact. **Easiest first** prioritizes suggestions,
  then recency. Rounds exclude businesses and contacts without a name or usable address.
- **Suggestion keywords** adds catalogue aliases, domains and area codes
  ([schema](tag-suggestion-keywords.schema.json), [synthetic example](tag-suggestion-keywords.synthetic.example.json)).
  Save scoped to browser and Sheet tab, never Git.
- Triage sorts exact/reviewed activity by saved direct date, distinct direct days in 12 months,
  name and ID; then shared and unknown, named first.
- Done queues drafts for approved helper writes or **Prepare Sheet changes**;
  Done and Business write no cells. Handoffs retain `completedContactIds` and reopens, excluding conflicts and orphans.
  `groupTagging` preserves chart drafts and absent group rules. New matching reads clear drafts;
  legacy status cannot confirm booleans.
- `contacts:csv --friendship-tag-catalogue` or refresh's
  `friendshipTagCatalogueFile` accepts private JSON (64 KiB):
  `{"schemaVersion":1,"dataClass":"private","kind":"friendship-tag-catalogue","tags":[...]}`.
  [Sheet limits](../../src/contacts/model/sheet-tables.ts) apply. Labels create no
  drafts or identity changes. Original: `friendship-tag-catalogue.original.json`.
- Optional `"relationships":[{"child","parent"}]` (500 max) use known labels,
  case/NFKC-insensitive with catalogue spelling. Self-links, repeats, extra fields
  and cycles fail (`invalid_friendship_tag_catalogue`).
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

`npm run contacts:sheet-helper -- install --config "<private triage-sync.json>"`
registers a hidden per-user Task Scheduler task (sign-in start, restart on
failure, single instance) running a supervisor that restarts the helper with
backoff and logs to `sheet-helper.log` (1 MB rotation) in
`%LOCALAPPDATA%\Heartbeat\sheet-helper`. `start`, `stop`, `status` (exit **0**
running, **3** not), `uninstall` and `pair` manage it; `service.json` there
keeps the key and pairing secret across restarts.

At `127.0.0.1:47613`, the helper serves exact page and photo names beside
`triageFile`. `/pair` redeems a 15-minute single-use code for an HttpOnly
`SameSite=Lax` cookie. Top-level navigation works; other cross-site requests
get 403. Allowed API origins (`null` or exact `allowedOrigins`) need the key.

`gwscli` runs hidden with input closed, relying on the saved
[Always allow this tool](https://developers.google.com/workspace/guides/mcp-elicitation#approval-choices)
choice; a write that would prompt fails visibly. Pages it serves gain Recent
saves (`GET /v1/saves`; `POST /v1/saves/undo` restores cells still as written)
and household editing (`GET|POST /v1/households`: name, notes and members on
the households tab, added if missing, and Household (review), then read back).
If `christian_status` is missing, adding it needs separate browser approval
for the fresh grid and batch. Writes log prior values to
`triage-sync-receipts.jsonl`.

Drafts exclude businesses. Don't sort during sync. Before **Retry
Sheet sync**, check unverified writes against receipts.
Conflicts offer **Keep my draft** or **Use Sheet value**.
Private config:
`{"schemaVersion":1,"dataClass":"private","kind":"triage-sync-config","sheetFile","triageFile","range":"A1:AZ5002"}`.
Off PATH? Set an absolute `cli.executable`.

#### Owner edits

Private pages save each `heartbeat.` storage edit (except helper keys and view
preferences) to the helper's `heartbeat-edits.jsonl` before showing it
([store](../../src/contacts/sheet/edit-store.ts),
[pages](../../src/contacts/preview/edit-store-client.ts)); storage is a cache.
Other copies are read-only.
Calls are only `get_spreadsheet` and `update_spreadsheet`. Read-only
check: `gwscli sheets get_spreadsheet --spreadsheetId=<ID> --ranges="'<tab>'!A1:B2" --includeGridData --fields=sheets.properties.title --fields=sheets.data.rowData.values.formattedValue`
prints `content.sheets`; keep output private.