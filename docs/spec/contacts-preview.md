# Contacts offline preview

Contract for `contacts:csv`, `contacts:refresh` and saved-file link review.
Follow the [privacy boundary](../privacy.md) and approved
[retrieval routes](contacts-manual-retrieval.md#per-source-routes); this spec grants
no access or approval. Use synthetic fixtures for development and review.
See linked validators for limits, tests for examples and CLI usage for options.

## CSV preview and exits

```powershell
npm run contacts:csv -- --input "<owner-provided-contacts.csv>" --observations "<saved-ui-metadata.json>" [--observations "<later-batch.json>"]... --output "<fresh-existing-external-directory>"
```

Before importing a large saved run, validate a representative batch through this
reader and preview path. Durable capture alone is not successful projection.
Saved-data processing authorizes neither acquisition nor scheduling.

Source-capability acceptance also requires an approved nonempty canary response
with requested fields and a selected, non-excluded provider-qualified ID.
Synthetic fixtures cannot prove a live route. An empty or excluded-only canary
is inconclusive, not proof of no history or justification for bulk collection.

The command atomically writes a `preview` folder with original input bytes,
reports and offline pages published together: `dashboard.html` (Connections,
the stable entry), `people.html`, `activity.html`, `sources.html` and, with a
selected Sheet, `triage.html`; `contact-import.json` lists them as `pageFiles`.
Pages link relatively, share one navigation and are CSP hash-pinned; opening or
moving between them makes no network request and writes no browser storage. Oversized inputs fail and must be split,
never truncated; malformed inputs fail before publication; existing output is
never overwritten. Exit **2** is a persisted partial preview and **1** means
nothing was published; there is no complete-coverage success. No network, source
writes, hosting, scheduling or private importer bypass occurs. Shared normalized
addresses are suggestions, never merges.

Connections embeds Graphiti's classic script and resolved stylesheet with exact
CSP hashes, and embeds linked avatars as local image data. Person rings show
chat recency relative to each source's snapshot. Shared chats and unlinked
conversations occupy the outer thread ring, with recency in their picker labels
and details. Solid lines show one-to-one evidence, dashed lines show unlinked
text conversations, and optional dotted lines show shared group chats. Use the
picker or the map to inspect a group, then choose a listed member in the details
panel. No member gains a direct line from group activity. Drag or use arrow keys
to pan, scroll or pinch to zoom, and use Fit map or Home to reset the view.
Filtering replaces the visible records without changing saved evidence.
The SQLite dashboard shows at most the 120 people with the most recent reviewed
direct dates; the Activity page still lists all saved people.

The shared page footer explains that the preview is saved locally, does not
connect to the network or change original data, and shows the import date (not
the source retrieval date).

Shape and limits: [`contact-data.ts`](../../src/contacts/model/contact-data.ts),
[`contact-import.ts`](../../src/contacts/model/contact-import.ts),
[`messages-observations.ts`](../../src/contacts/links/messages-observations.ts).

Repeated `--observations` are saved batches merged with every original and
per-batch lineage kept. Receipt-bound legacy batches must share one account and
time zone. Incremental batches keep account binding unknown and are deduplicated
only within a matching run, as-of, observed route and selected scope; otherwise
snapshot-local IDs stay separate and possible overlap is disclosed. The earliest
copy wins; differing later copies become gaps. The default import limit is 50
files. More than 50 (up to 100) requires all three explicit, finite flags:
`--messages-batch-budget`, `--messages-thread-budget` and
`--messages-observation-budget`. They apply to one incremental capture with a
consistent observed route and selected scope and count raw files, conversations
and observation rows before retry/ID deduplication; per-batch limits remain
unchanged. These are local import budgets, not acquisition approval. Conversation
`listActivityLabel` and gaps, row `requestedWindowMembership`, nullable
participant `isSelf` and its evidence are preserved in the validated projection
and/or exact original sidecars. Unknown fields are rejected, not preserved as
provenance. Optional `saveRecovery` accepts only `state` (`prepared`, `sent`,
`confirmed`, or `durable`), an optional SHA-256 `outputDigest`, and an optional
nonnegative `retryIndex`. Optional `supplementalInboxIndex` accepts only
`capturedIds` and `capturedCount`; it stays separate from message observations.
Unknown self-role never creates a non-owner link or sent event. Bodies,
snippets, media and verified-coverage claims fail with a distinct content/
credential error. Incremental UI-metadata batches keep date and direction labels
as literal evidence, never chronology, so their recency stays unknown. A legacy
namespace may be combined with incremental batches as a separate source; nothing
is matched across sources and combined coverage is partial or unknown.
If a legacy batch includes a window selection, it must contain one exact copy of
each validated candidate, in any order, matched by conversation and message ID.

Each source records its pull time separately from as-of and coverage; file or
generation times never substitute. CSV export time is unknown unless supplied;
invalid instants fail. Source-status tiles show local icons, names, retrieval
age or **Retrieval date unknown**, coverage and a **Data sources** link.
Connections places them below the chart in a closed disclosure. Ages use the
viewer clock; pages retrieve nothing. Sources shows exact zoned dates, coverage
and expandable technical, build and save details. Unknown retrievals never
appear current; absent families are listed. Icons and names follow source family
and photo round. Combined Messages tiles show separate retrieval ages, not one
date for all sources. No freshness threshold exists. Coverage stays partial or
unknown without proof; Muse's requested period is not verified coverage.

**Activity** counts messages whose inferred day is inside the range, on its
edge, or that **can't be placed in the date range** (`requestedWindowMembership`
is `unknown`: no usable calendar day, even when partial date labels exist).
None of these are import failures, missing contacts or totals.

## Selected Sheet identity source

`--sheet` makes that snapshot the sole contact authority, winning over
`--google-people` and `--input` without opening them; an invalid Sheet fails
without fallback. It is labelled an offline snapshot, not live sync, with unknown
coverage. Unknown columns and values are retained as data, not identity evidence.

Shape and limits: [`preview-sheet.ts`](../../src/contacts/model/preview-sheet.ts).

Keys are the Sheet namespace plus exact unique Contact ID, never row, name or
digest, so renames and reorders keep them and namesakes stay distinct. Sheet
people never join by name. Exact unique addresses label interactions and attach
photos; shared addresses stay unresolved. Old name-based browser edits are kept
with a reconfirm notice; canonical stores are never rewritten. Households form
only from exact references to declared household IDs; nothing is guessed.

`--sheet-aliases` applies an already reviewed legacy-anchor crosswalk; it is
never a name match or source read, and any missing, inconsistent or conflicting
anchor fails.

### Stable identity-review fingerprints and legacy migration

The identity fingerprint covers namespace, tab, Contact IDs, selected fields
(except `friendship_tags`) and households, ignoring contact, column and key order, formatting, timestamps and
unselected tabs. Value-array order and any meaningful identity change invalidate
it; stable keys are not review approval.
Older reviews migrate only with the exact original via `--reviewed-sheet`, whose
bytes and fingerprint must match; originals and approval time are unchanged.
Never edit a stale pin; meaningful changes need a new review.

## Explicit Sheet dashboard refresh

```powershell
npm run contacts:refresh -- --request "<approved-private-refresh.json>" --output "<fresh-existing-external-directory>"
```

One user-invoked read and rebuild, not a schedule or standing permission. The
owner approves the exact account, Sheet, cells, budget and output **each
invocation**, with `gwscli` sign-in already complete. Only the official value read
and schema check run, with telemetry off and native output never printed; no
setup, credential reads, writes, retries or fallback. Schema or header drift
fails; a range filling its boundary fails, and narrower ranges are partial.

Request shape and limits: [`refresh-sheet.ts`](../../src/contacts/sheet/refresh-sheet.ts).

The dashboard publishes only after a complete build. Read time is observed,
as-of stays null and separate reads are not atomic. Success exits **2**
(partial); failure exits **1**, publishes nothing and changes no inputs. Retry
with a new directory; reused saved outputs carry no permission.

### Owner-operated Google connection and bounded export

Use the official `gwscli` ([Google route](contacts-manual-retrieval.md#per-source-routes)).
The owner performs consent; agents never inspect credentials or tokens. Auth
setup, logout and reset discard credentials and need explicit owner confirmation.
Authentication is capability, not run permission. Exports need bounded approval
and exclude grid data and comments; any Google write needs direct approval,
read-back and reconciliation before retry. MCP sign-in failures are never worked
around by disabling validation, injecting tokens or proxies.

## Friendship tags

Optional owner-entered `friendship_tags`, the standalone `triage.html` page
(linked from, never embedded in, the dashboard), its optional
`--friendship-tag-catalogue` of reusable labels (with optional parent-child
relationships whose inherited tags are derived, never written), optional owner-prepared
`--friendship-tag-proposals` for review and the
`contacts:friendship-tags` plan/readback workflow follow the
[friendship tags contract](contacts-identity-review.md#friendship-tags).

## Saved People identity source and per-build review

`--google-people` replaces CSV with a saved connections snapshot; CSV is then
neither read nor a fallback. Naming needs a unique exact email/phone; phones need
a country code and no region is guessed. Messages IDs and group names never
establish identity; ID-only participants count as unknown.

Shape and limits: [`preview-identities.ts`](../../src/contacts/model/preview-identities.ts).

Each build writes `candidate-links.json` for unmatched addresses the owner wrote
to. Header names, local-part tokens and domains are evidence labels only, never
graph names or automatic links.

```powershell
npm run contacts:people-links -- --candidates "<preview>\candidate-links.json" --approve "1,3" --output "<new-people-links.json>"
```

Approvals are pinned to the reviewed contact and Gmail bytes; conflicts fail.
Empty supplied sources show zero **observed** people; absent sources get no
zeros. `--google-photos` accepts the
[saved Google photo bundle](contacts-sources.md#saved-google-photo-display)
under the [privacy attachment rules](../privacy.md#separate-saved-google-photo-display-boundary).

## Chat recency, groups and the connections map

`--muse` accepts saved Messenger or Instagram reported recency with partial,
unverified coverage; content fields or invented corroboration fail. Group names
are display-only. Multi-recipient emails are shared emails, not group chats.
This local adapter does not prove a Muse source route is metadata-only. The
previously reported recency/group route used fetch-and-filter over
snippet/body-bearing payloads and must not be repeated under metadata-only rules.
A separate direct-owner-approved processor-access exception may cover a
concrete bounded run under the [privacy policy](../privacy.md#bounded-processor-access-exception);
it remains content processing, not metadata-only, and does not permit content
in the saved preview.

Recency and group-thread shape and limits: [`messages-observations.ts`](../../src/contacts/links/messages-observations.ts).

The Muse reader accepts legacy `muse-reported-chat-recency` version 1 and
versioned `muse-selected-sourceReply-evidence` version 2. Version 2 preserves
the operation/account/self-ID evidence, distinct native and reported chat IDs,
source snapshot/observation/local capture times, exact requested window,
nullable participant-role evidence, owner-sent versus last-activity times,
cursor/more-before/read counters and remaining references. Unrecognized fields
are rejected. The exact original input is retained as `muse-<source>.original.json`;
the import manifest identifies its evidence kind and schema version. Only an
explicit owner-sent time feeds the existing recency projection; last activity
is never substituted. Native participant names and IDs remain in the private
source evidence and do not enter automatic person binding or graph nodes.
Partial/unverified semantics remain unchanged, and the adapter does not prove a
source route or per-message history.

**Your connections** places the owner at the center with recency rings measured
against each chat's own snapshot day, never the render clock; without a known
time zone dates stay unknown. A one-to-one text is drawn only when captured
membership names exactly one non-owner whose every number resolves exactly to
the same saved contact (no country code guessed). Nothing joins by display name.
Group membership never implies direct interaction; unlinked groups show
**Members unlinked**, never a fabricated count. No message content is shown,
undated chats sort last, and the dashboard script is CSP hash-pinned.

### Reviewed Messages group members

A captured group participant links automatically only when every number
resolves exactly to one saved contact no other participant matches. Otherwise it
links only through an owner-reviewed binding to a Sheet Contact ID, pinned to
that snapshot slot's evidence or displayed name. Stale, contradictory or
ambiguous bindings fail the build. Linked membership never dates a member or
adds direct lines; raw numbers stay hidden.

Binding shape: [`messages-member-links.ts`](../../src/contacts/links/messages-member-links.ts).

1. Build with `--sheet` and `--observations` to get
   `messages-member-candidates.json`; no contact is proposed.
2. Bind chosen slots:

```powershell
npm run contacts:messages-members -- --candidates "<preview>\messages-member-candidates.json" --bind "2=<Contact ID>;5=<Contact ID>" --output "<new member-links.json>"
```

3. Rebuild with `--messages-member-links`.

### Reviewed Messages direct identities

A private Details-name sidecar (`--messages-identities`) may name a direct
participant shown without a number. It must match the supplied runs and captured
slots. A Details name never titles, dates or links anything automatically; only a
genuinely direct conversation yields a candidate, bound with
`contacts:messages-members`. Owner slots, groups, changed evidence or a
contradicting exact number fail; exact numbers still link first.

Sidecar shape: [`messages-participant-identities.ts`](../../src/contacts/links/messages-participant-identities.ts).

## Profile photos and owner links

`--photos` attaches saved friend photos only by exact Facebook profile ID; others
show initials. For ID-less Muse names the owner confirms pairings once:

```powershell
npm run contacts:photo-links -- --muse "<muse.private.json>" --photos "<profile-photos.json>" --output "<fresh-existing-external-directory>"
npm run contacts:photo-links -- --candidates "<dir>\photo-link-candidates.json" --approve "1,3" --output "<new photo-links.private.json>"
```

Only unambiguous normalized-name matches are proposed; drift fails. Later rounds
add photos without erasing older ones. `contacts:self-links` hides approved owner
slots or every exact owner-name match. Policy: [privacy boundary](../privacy.md#owner-requested-one-round-facebook-profile-pictures).
Shapes: [`profile-photos.ts`](../../src/contacts/links/profile-photos.ts),
[`link-files.ts`](../../src/contacts/links/link-files.ts).

## People across chats and sources

Nodes are people, not chats. `contacts:people-links` proposes same-name ID-less
slots across chats and Gmail addresses bridged by one uniquely named contact; a
name twice in one chat is two people.

```powershell
npm run contacts:people-links -- --muse "<muse.private.json>" --gmail "<gmail-observations.json>" --contacts "<contacts.csv>" --self-links "<self-links.private.json>" --output "<fresh-existing-external-directory>"
```

`--same-name-people on` applies the owner's same-name rule except separated
names, repeats in one chat, distinct profiles or confirmed people, or two photos.
Chart hide/combine choices stay local until saved to a new rule file:

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --hide "<A;B>" --show "<C>" --same-as "<Other=Person;x@example.com=Person>" --not-same "<Other>" --output "<new self-links.private.json>"
```

Same-as rows join a chat name or Gmail address to a person even with the
same-name rule off; rows cannot chain, name the owner or use a separated name.
People-link and rule-file shapes: [`link-files.ts`](../../src/contacts/links/link-files.ts),
[`link-confirmation.ts`](../../src/contacts/links/link-confirmation.ts).

## Businesses

Business status comes first from Google Contacts labels or name-less companies,
then owner choices, then a guess for unnamed Gmail-only role or bulk-mail
addresses. Businesses start hidden and the list states each basis.

## Reach-out queue

Up to five prompts precede the graph; the empty queue follows it. Direct
cadence needs four dated days across three weeks in one snapshot, a median gap
of at most 30 days, and elapsed time of at least twice that median or 14 days,
whichever is longer. Older direct chats and saved tags suggest reconnects;
undated tagged contacts rotate weekly by ID. This is partial evidence, not
inactivity. Groups, shared addresses and unresolved identities never count.
Explicit households group, not merge, people. Self, hidden and business
entries stay excluded; names never link identities.

Opening a saved phone/email intent sends nothing. Marking reached out is an
owner report, not a source event; it pauses for a calendar month. Snooze
offers a week, month or quarter. Undo and Return correct decisions. Expiry
uses the saved or device zone and clamps month ends. Failed persistence never
hides a card. Legacy `heartbeat.reachOut.v1` keys survive compatible rebuilds
in the same class, workbook, tab and browser storage; CSV keys bind one export.

## SQLite dashboard and decisions

Synthetic-only `contacts:store-dashboard publish` builds fresh offline pages
from the selected v2 cache. Activity shows reviewed direct days per source,
not summed overlaps; `--person` adds at most 20 recent dates. Household
actions pause selected members only; changed membership shows a prior target.

Download via **Browser decision transfer**. Stage under the store root; run
`import-decisions --input <file>`, then republish. Each tab needs
`--legacy-snapshot`, `--legacy-digest` and, for old titles, `--reviewed-legacy-tab <title>`.
Conflicts stay unresolved.
Use `--reviewed-graph-tag` for graph mappings.
`export-decisions --digest <digest> --id <id>` registers recovery.
Snooze keeps its zone. Isolated storage can hide drafts. Downloads neither
acknowledge decisions nor change storage or the Sheet.

## Gmail people and header names

`--gmail` shows recipients of messages the owner sent, minus owner addresses;
received-only addresses are counted, not shown. One non-owner address is
one-to-one. Addresses take a contact name only when unique. `--gmail-names`
labels an otherwise unnamed address with one consistent header name; Contacts
names win and header names never join people or infer businesses.

The legacy normalized DTO remains strict. Native Gmail `METADATA_ONLY` saves use
the separate version-2 `gmail-native-metadata-evidence` contract: only selected
message/thread/history IDs, labels, `internalDate`, selected headers, explicit
direction/account evidence, retrieval provenance, coverage gaps and excluded
candidate IDs are accepted. Original bytes are retained; enrichment rows with
the same provider message ID merge into one projection, while conflicting
thread/date/direction evidence fails. Provider-reported or unknown account
evidence and unknown direction remain visible in the private manifest but never
create graph events; owner identity is never inferred from sender addresses.
Partial or unknown coverage and exclusions do not establish that no history
exists. Bodies, snippets, subjects and credentials remain rejected.

Synthetic example: a selected fixture row with a stable provider message ID,
unknown direction and no `internalDate` remains preserved in the versioned
evidence and original bytes; it does not become a dated graph event. This
example proves only that the local adapter preserves unknowns, not that any
account was read or that its history is empty.

Shape and limits: [`gmail-metadata.ts`](../../src/contacts/sources/gmail-metadata.ts).