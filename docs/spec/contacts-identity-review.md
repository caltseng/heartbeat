# Heartbeat identity review: CONTACTS-022

Local synthetic-only canonical identity overlay, operated through the
[`contacts-identity-review` skill](../../.agents/skills/contacts-identity-review/SKILL.md).
There is no live acquisition, note editor,
aggregation or graph renderer here. [CONTACTS-027](contacts-curated-records.md) separately
captures synthetic notes against these IDs.

## Separate offline preview candidate review

[Link people](contacts-preview.md#saved-people-identity-source-and-per-build-review)
never writes Sheet or canonical identities.

Unique Sheet mailboxes bind; shared mailboxes don't. Gmail and Googlemail
compare case-insensitively without local-part dots or plus suffixes. Other
domains and stored values are unchanged. Older links contradicted by mailbox
equivalence stay unbound pending review, including newly identified owner aliases.
Rejection and unrelated exports do not release them.
Refresh rechecks transferred literal addresses within shared mailboxes.

The chart joins normalized full names unique per source and saved directory by default,
including Gmail, identified Messages contacts and named GroupMe users. Distinct
confirmations, household/Sheet IDs, conflicting addresses or profiles, same-chat
namesakes and owner separations block joins. Inferred joins affect only the chart,
not saved-contact activity, Triage collections or Wrapped.
The private manifest's `identityReview` counts joined and kept-apart groups,
suggestion rows and mailbox holds.

In Connections **Details**, **Same person as** prefills search. Confirm or reject
inferred Sheet matches individually. Unique surname-plus-nickname or prefix
(3+ letters), and unique first-name matches, need individual review. Bulk
accepts only remaining safe exact names; stale bulk drafts are rechecked.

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

Owner-entered tags use `Contact ID` in the [preview Sheet](contacts-preview.md#selected-sheet-identity-source)
and `person_id` in synthetic managed workbooks. Schemas: [`friendship-tags.ts`](../../src/contacts/sheet/friendship-tags.ts),
[`friendship-tag-data.ts`](../../src/contacts/model/friendship-tag-data.ts);
[examples](../../src/contacts/sheet/friendship-tags.test.ts) and [privacy rules](../privacy.md).

- Optional `friendship_tags` never drive inference, fingerprints or joins.
  Missing columns work; malformed cells fail.
- **Christian** drafts the optional per-contact `christian_status` boolean.
  Legacy `christian` is checked; `not_christian`, `not_sure` and blank are
  unmarked, not negative assertions. Reads never rewrite cells. Search the
  **Not marked Christian** queue. Catalogues and proposals cannot set status.
  Status never affects identity or households and is omitted from other views,
  ordinary exports and synthetic transfers. Separate storage protects it from older tag editors.
- **Business** is a local preference keyed by exact Sheet contact, shared with
  Connections and reach-out. Done commits it. Businesses are excluded from both
  Sheet columns; **Not a business** restores source-classified exclusions.
- Chips and 1–9 follow catalogue order, then other Sheet tags alphabetically
  ignoring case. New labels append in creation order across same-tab reloads.
  Selection, Undo and inheritance preserve chip order. C toggles Christian; B toggles Business.
- **Tag several at once** enables checkboxes and page-local Shift-click ranges.
  **Apply to N** adds tags and optional Christian or Business changes to
  selected cards only, in one undoable step. **Clear** or leaving mode deselects all.
- **Done** finalizes staged choices and replaces the card in queue order.
  Press D on a triage card or Enter/Space in Quick tag. No tags means reviewed
  without a Sheet change; **Skip** defers. Reopen from **Done**. Undo restores
  the card, not a Sheet write.
- Sort by latest direct day, distinct direct days in 12 months, name, then ID.
  Use Messages, owner-sent Gmail, Muse and native evidence with exact/reviewed
  bindings, snapshot cutoffs and source zones, never device time. Label group
  activity separately. Unknowns follow, named first; unlinked WhatsApp stays unknown.
  Edits preserve order.
- Only `triage.html` embeds the panel, data and script. Done queues tag/status
  changes for the helper or **Prepare Sheet changes**, a private handoff
  with commands. Writes require owner approval. Completion persists by Sheet,
  tab and contact ID across reload/rebuild; handoffs carry `completedContactIds`.
  Import preserves reopens. Completion and Business write no cells.
  Matching newer snapshots clear drafts; legacy status cannot confirm booleans.
  Reload after edits elsewhere. Handoffs omit conflicts and orphans.
- For a selected Sheet, `contacts:csv --friendship-tag-catalogue` or
  `contacts:refresh`'s `friendshipTagCatalogueFile` accepts private JSON (64 KiB limit):
  `{"schemaVersion":1,"dataClass":"private","kind":"friendship-tag-catalogue","tags":[...]}`.
  [Sheet limits](../../src/contacts/model/sheet-tables.ts): nonempty trimmed labels,
  no controls or case/NFKC duplicates. Chips use catalogue spelling. Original:
  `friendship-tag-catalogue.original.json`. Reusable labels create no drafts, tags or identity changes.
- Optional `"relationships":[{"child","parent"}]` (up to 500) use known catalogue
  labels, case/NFKC-insensitive and stored in catalogue spelling. Self-links,
  repeats, extra fields and cycles fail (`invalid_friendship_tag_catalogue`).
  Multiple parents are allowed; derived tags are explicit tags followed by
  deduplicated transitive ancestors. Flat catalogues are unchanged.
- Cells, drafts and `before`/`after` store only explicit tags. Inherited chips
  use selected fill, dashed borders and source descriptions; `aria-pressed`
  means explicit. Click an ancestor to keep it explicitly; removing children
  unlights only unsupported, non-explicit ancestors. Derive inheritance for
  cards, search, progress and limits on load, without writes or migration.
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
  otherwise conflict. Exit **0** if all applied, else **2**. Keep handoffs private.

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

Calls are only `get_spreadsheet` (repeated dot-path `--fields`) and
`update_spreadsheet`, tested against gwscli 1.0.6 help grammar. Read-only
smoke check: `gwscli sheets get_spreadsheet --spreadsheetId=<ID> --ranges="'<tab>'!A1:B2" --includeGridData --fields=sheets.properties.title --fields=sheets.data.rowData.values.formattedValue`
prints `content.sheets`; keep output private.