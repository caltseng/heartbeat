# Heartbeat identity review: CONTACTS-022

Synthetic canonical overlays: [skill](../../.agents/skills/contacts-identity-review/SKILL.md)
and [notes](contacts-curated-records.md). No live acquisition, aggregation,
rendering or note editing.

## Separate offline preview candidate review

[Review links](contacts-preview.md#saved-people-identity-source-and-per-build-review)
doesn't edit Sheet or canonical identities. Unique mailboxes bind; only
Gmail/Googlemail fold case, dots and plus suffixes. Refresh rechecks shared
mailboxes, contradictions and owner aliases.

Full names fold case, accents, punctuation and parentheticals, even without IDs
or across Muse/native copies. Distinct profiles, shared chats, competing Sheet
IDs, address/household conflicts, rejections and owner exceptions block joins.
An address conflict keeps only that mailbox, number or name variant apart,
citing the conflict; the rest still joins and joined accounts or chats never detach.
Sender names that shorten or vary a saved mailbox's name don't conflict with it.
Overlapping chats retain IDs; Instagram folder usernames are hashed.

**Unlink** and rebuild to reverse an approval without undoing exact
address matches. Exact-name joins keep attribution without a display hedge.
Bulk confirmation rechecks each draft. Gmail Triage uses owner-sent
dates; Wrapped and tags are unchanged.

The private gate checks joins, separations, Reach out gaps (including Messages
rosters) and nicknames. Missing eligible name activity fails.
`identityReview.gainedActivity` counts newly dated Sheet contacts.

### Saved Review links decisions

V4 pairs accounts or chat/participant evidence (not names) with Sheet Contact
IDs across refreshes and renames. **Saved links to check** lists missing, split,
unverified or conflicting pairs. Joint confirmations stay together; independent
decisions still apply.

To upgrade v3, rebuild against original inputs with `--people-links "<old-file>"`.
Heartbeat verifies, preserves the original and writes reusable
`preview\people-links.json`. Unplaceable choices stay inactive. Keep both files
private and out of Git. CLI approvals pin inputs. V4 shares rejection evidence
(16 MiB; older files 1 MiB).

`--review-edits <heartbeat-edits.jsonl>` replays choices over `--people-links`.
When replacing a Muse export, pass the old file as `--reviewed-muse` to recover
older slot choices; each reviewed Messenger or Instagram source needs exactly
one current snapshot. If other inputs changed too, such as the Sheet, Gmail or
text-message captures, pass `--reviewed-link-inputs <historical-inputs.json>`
for each retained build tuple (up to 16). Each file is a JSON array of the
original import flag/value pairs: include `--sheet`, every source used by that
build in its original order, and the original `--people-links` if the draft
used one. For example:

```json
["--sheet", "old-sheet.json", "--gmail", "old-gmail.json",
 "--muse", "old-messenger.json", "--muse", "old-text.json", "--time-zone", "UTC"]
```

Paths inside the tuple are relative to that file. List each saved Gmail file
explicitly, not a directory. Omit output, journal, refresh-gate and portrait-fill
arguments, except for the historical proof below. Keep tuples and inputs outside Git.

If that page was built after replaying a nonempty edit journal, include the
page's resulting `people-links.reviewed.json` as `--people-links` when present,
and append `--historical-review-edits`, the path to an immutable copy of that
build's journal export, `--historical-review-edits-sha256`, and the lowercase
SHA-256 of that copy's exact bytes. Also provide `--historical-review-page` with
the archived `link-people.html`, and `--historical-review-page-sha256` with the
lowercase SHA-256 of its bytes. All four flags belong inside the tuple, not the
current build recipe. The copy must not be the current journal. The page's
recorded scope must match exactly one of the two historical scope formats.
A missing, changed, or mismatched proof stops the build. Its contents determine
the historical scope and the original page's unique row-to-account identities;
its choices are not replayed into the current build. Missing, ambiguous or
unreadable row identities are not inferred from a rebuilt historical roster.

Keep using `--reviewed-muse` in
the current build where an old Messenger or Instagram slot needs to be matched
to its current account; the tuple only verifies the journal's original scope.
The current build still decides whether each verified identity resolves and
uses only its own evidence, dates and coverage. No journal entries are changed.
An older choice with no verified identity counts as kept by the supplied links
when they reach this build holding that decision under the same legacy key and
contact; it is never replayed, and the saved link reports its own state.
A copy saved in another draft scope is a duplicate when its legacy key, contact
and kind match a copy that resolves to exactly one verified identity; the
verified copy keeps its place in the journal.
Review uses reported accounts or unique exact names in the same chat.
**Saved links to check** lists unverifiable choices, including unpinned chat slots.
A merged choice counts as applied only when the build carries it out; one the
build holds is listed with its reason.

### Merging duplicate Sheet rows

The helper unions details, sources, tags and households, preserves business
classification, and verifies writes. Prior name rules, reviewed links and name,
email and phone matches follow the surviving row without changing saved
decisions or source accounts. Undo restores each row's links. Hidden activity
stays hidden, and people in distinct slots of the same chat roster stay
separate. Previously shared phones or a row that gains an owner address can
suspend a Messages approval without deleting it. Helper merges record which
mailboxes were copied, distinguishing them from mailboxes already on the
survivor. They widen the grid within the configured range if needed and
write nothing if the range cannot hold that history. In a chain of merges,
a known copy does not count as another original owner of a mailbox or phone.
Existing review pins for Sheets without recorded mailbox history remain valid.

## Request and workflow

After adoption, the [Sheet directory](#sheet-backed-canonical-directory)
owns canonical people, contact details and households.

`npm run contacts:review -- --inspect <request.json>` inspects;
`npm run contacts:review -- --request <request.json>` commits one transaction.

See [shapes](../../src/contacts/review/identity-review.ts) and
[examples](../../src/contacts/review/identity-review.test.ts).
Mutations require inspected `expectedRevision` (`0` for new), exact
`collectionDigest`, and `reason` citing review. Output: `.private/contacts/`.
Empty `operations` registers identities or reaffirms changed digests.

Unknown fields, payloads, bodies, notes, missing inputs and bad JSON fail.
Collections require CONTACTS-021's version-1 `reconciliation`; replay legacy
synthetic snapshots. Private requests fail before reading inputs
(`private_collection_disabled`). Follow
[shared operating rules](contacts-technical-spec.md#shared-operating-rules).

Registration IDs are `person-<full SHA-256 of namespaced key>`. Source keys:
`[source, account, "identity", originalId]`. Display names aren't identifiers.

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

Keys: [Sheet](contacts-preview.md#selected-sheet-identity-source) `Contact ID`, synthetic `person_id`.
[Sheet schema](../../src/contacts/sheet/friendship-tags.ts),
[tag data](../../src/contacts/model/friendship-tag-data.ts),
[examples](../../src/contacts/sheet/friendship-tags.test.ts), [privacy](../privacy.md), [Tag guide](../guide/tag-triage.md).

- Tags never affect joins/fingerprints. Missing columns work; malformed cells fail.
- **Christian** (C) drafts `christian_status` separately from older editors. Legacy `christian` is checked;
  otherwise **Not marked Christian**. Identity, households, catalogues and proposals are independent.
- **Business** (B): Done shares contact drafts with Connections and reach-out.
  [Businesses](contacts-preview.md#businesses) need **Not a business** to sync tags or status.
- Chips and number keys follow catalogue order, alphabetized Sheet tags, then new labels.
  Suggestions highlight without reordering; **Find a tag** searches.
- The [tag guide](../guide/tag-triage.md) covers Quick tag/All tags controls,
  shortcuts, batches, Undo, suggestions and group/household workflows.
  [Preview](contacts-preview.md#friendship-tags) covers tag hints in the dashboard.
- Suggestions explain chats, peers' tags, households, exact email domains and North American area codes.
  Highlights never select. All tags' **A** accepts ≥75/100, finishing unless a Christian default needs review.
  Area codes alone cannot qualify; parents stay implicit; dismissals persist by tab/contact.
  **Easiest first** sorts by suggestions, then recency. Rounds group by household, chat or likely tags,
  excluding businesses and contacts without a name or usable address.
- **Suggestion keywords** adds catalogue aliases, domains and area codes
  ([schema](tag-suggestion-keywords.schema.json), [example](tag-suggestion-keywords.synthetic.example.json)).
  Save per browser and Sheet tab, never Git.
- Triage sorts exact/reviewed activity by saved direct date, distinct direct days in 12 months,
  name and ID; then shared and unknown, named first.
- Group editors skip self, businesses, unidentified members, effective tags and unfinished reviews.
  Connections tags Sheet-linked members with one Undo; resolve gaps in **Link people**.
  Triage handles chart-only tags, Christian defaults and newcomer reviews.
- Done queues drafts for approved helper writes or **Prepare Sheet changes**. Done and Business never write cells.
  Handoffs retain `completedContactIds` and reopens, excluding conflicts/orphans.
  `groupTagging` keeps chart drafts and absent group rules. New matching reads clear drafts;
  legacy status cannot confirm booleans.
- Private catalogue JSON (64 KiB; `contacts:csv --friendship-tag-catalogue` or refresh's `friendshipTagCatalogueFile`):
  `{"schemaVersion":1,"dataClass":"private","kind":"friendship-tag-catalogue","tags":[...]}`.
  [Sheet limits](../../src/contacts/model/sheet-tables.ts) apply. No drafts or identity changes.
  Original: `friendship-tag-catalogue.original.json`.
- Optional `"relationships":[{"child","parent"}]` (max 500) match known labels ignoring case/NFKC,
  retaining catalogue spelling. Self-links, duplicates, extra fields and cycles fail (`invalid_friendship_tag_catalogue`).
- Cells, drafts and `before`/`after` store explicit tags only. Inherited chips show fill, dashes and sources;
  `aria-pressed` means explicit. Click to keep a parent; removing children clears unsupported ancestors.
  Cards, search, progress and limits derive unique transitive tags without writes.
  `inheritedAfter` informs only: disjoint from `after`, never in `value`.
- Optional private proposals (`contacts:csv --friendship-tag-proposals` or `friendshipTagProposalsFile`)
  prompt review, not classification (1 MiB):
  `{"schemaVersion":1,"dataClass","kind":"friendship-tag-proposals",
  "spreadsheetId","selectedTab","idColumn":"Contact ID","sheetIdentityFingerprint",
  "proposals":[{"contactId","currentTags","proposedTags","reason"}]}`.
  Reject Sheet/fingerprint mismatch (`friendship_tag_proposals_stale`); omit stale `currentTags`.
  Allow up to 5000 unique known IDs and require a new valid label within limits.
  Labels and trimmed 1–280-character reasons forbid controls,
  zero-width and bidi characters (`invalid_friendship_tag_proposals`).
  Original: `friendship-tag-proposals.original.json`. Drafts hide proposals.
  Accept stages tags; Done or Skip leaves Proposals.
- `contacts:friendship-tags` plans by stable Contact ID. Validate Sheet, tab, ID column and data class
  (`friendship_tags_stale`), then edited baselines (`friendship_tags_conflict`). Pin digest, headers, exact cells.
  Private v3 pins status header, cells and booleans in `christianStatus`; tags-only uses v1; reads v2.
  Skip legacy unmarked-to-unmarked writes.
- Verify approved headers, IDs and exact cells before writing; re-plan on mismatch.
  `--readback` compares tag arrays by Contact ID: `after` applied, `before` pending, otherwise conflict.
  Status needs a strictly newer dated snapshot: planned cells applied, expected cells pending, otherwise conflict.
  Exit **0** if all applied, else **2**.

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

Drafts exclude businesses. Dashboard saves through the helper are the normal
write path; direct Sheet edits or sorts are edge cases. Before **Retry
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