# Contacts offline preview

Contract for `contacts:csv`, `contacts:refresh` and the saved-file link review
commands. This is not source access or run approval: the
[privacy boundary](../privacy.md) states the data, approval and storage rules,
and the [retrieval plan](contacts-retrieval-plan.md) covers acquisition. Existing
private importer guards remain unchanged. Development and review use synthetic
fixtures only. Keep preview implementation details here, not in the plan or
decision history.

## CSV preview and exits

```powershell
npm run contacts:csv -- --input "<owner-provided-contacts.csv>" --observations "<saved-ui-metadata.json>" [--observations "<later-batch.json>"]... --output "<fresh-existing-external-directory>"
```

The command writes an atomic `preview` subdirectory with original input bytes,
`contacts.json`, independent `people.json`, `contact-import.json` and an offline
`dashboard.html`. Inputs are bounded to 10 MB; CSV to 5,000 logical data rows;
Messages observations to 1,000 records across 50 conversations per saved batch and 50 batches;
larger retrievals must be split, never truncated. Malformed
inputs fail before publication and existing output is never overwritten. Exit
**2** is a persisted partial preview, **1** means nothing was published; there is
no complete-coverage success claim. No network calls, source writes, hosting,
scheduling, API refresh or private importer/aggregation/graph bypass occurs.
Shared normalized addresses are suggestions, never automatic merges.

Repeat `--observations` for incremental saved batches of one Messages account
and time zone. Batches merge in retrieval order; originals stay as
`messages-N.original.json` (one batch keeps `messages.original.json`) and
`contact-import.json` records each batch's digest, period and record, added,
overlapping and conflicting counts. Messages repeat only by provider
conversation ID plus message UI ID; snapshot-local IDs stay batch-scoped and are
disclosed as possible double counts. The earliest saved copy wins; differing
later copies become gaps. The merged period spans all batches with membership
recomputed from each inferred day. Coverage is complete only when every batch is
complete and contiguous, otherwise partial or unknown. Duplicate bytes, other
accounts, inconsistent conversation kinds or more than 50 batches fail.

`--observations` also accepts `kind: google-messages-incremental-ui-metadata-batch`
(private, `bodyExtraction: false`, normal-inbox spam scope, partial unverified
coverage, snapshot-local conversations with raw `participantMetadata` phones and
observations). Date, clock and outgoing labels stay literal UI evidence: never
parsed into days, years or chronology, so recency and window membership stay
unknown and the dashboard shows no timeline window. Snapshot-local IDs repeat
only within one `runId` plus fixed `asOf`; repeated saves of a run are additive
revisions ordered by `batchIndex`. Conversations not seen in the normal inbox
are excluded and counted; bodies, snippets, media, unknown fields, verified-end
or directory-verified claims fail. Legacy `unreadAttribute` and participant
`displayName` are accepted but never projected or linked.

One receipt-bound legacy observations namespace may be refreshed together with
incremental batches in the same time zone. Each format merges on its own and
stays a separate source: thread IDs gain `@source-N`, originals are renumbered
`messages-N.original.json` with `sourceGroup`, and `contact-import.json`
records `sourceGroups` (format, account binding, namespace digest, period,
coverage). Incremental envelopes record no account, so the shared account is
disclosed as unknown and nothing is matched across sources; the legacy window
remains the period and combined coverage is partial or unknown. Two legacy
accounts or different time zones still fail.

CSV has no embedded export time, so its pull/export time and as-of are unknown
unless `--contacts-exported-at "<offset-bearing-instant>"` records an
owner-supplied time in `contacts.json.exportedAt`; `importedAt` is generation
time, never a fallback. Every source records a per-source offset-bearing
`retrievedAt` separately from as-of and coverage; generation and file
modification time never substitute, and an unavailable source has no pull time.
Gmail accepts optional `retrievedAt`/`asOf`; Google photo bundles accept optional
`retrievedAt` beside required `observedAt`. Omitted/null legacy times stay
unknown; invalid supplied instants fail before publication.

The dashboard's **Data sources** section and `contact-import.json.sources` use the
same records (`source`, `label`, `retrievedAt`, `asOf`, `coverage`) for every
supplied input, rendering nulls as **Unknown**. Coverage stays partial/unknown
unless a receipt establishes otherwise; Muse's requested period is labeled as
requested, not verified coverage.

## Selected Sheet identity source

`contacts:csv --sheet "<selected-sheet.json>"` uses that local snapshot as the
sole contact authority. It wins over `--google-people` and `--input` without
opening them; an invalid Sheet fails, never falling back. Saved Gmail,
observations, Muse, photo and reviewed-link flags stay supplemental. The envelope
has `schemaVersion: 1`, `dataClass: "private"`, `kind: "google-sheets-contacts"`,
`spreadsheetId`, `selectedTab`, `retrievedAt`, `asOf` and
`tabs[{title, values}]`, whose selected tab header includes `Contact ID`, `Name`,
`Name details`, `Email addresses`, `Phone numbers`, `Postal addresses`,
`Source CSV rows` and `Household (review)`.

`retrievedAt` and `asOf` are separate offset-bearing instants or explicit null.
The dashboard labels it **Selected Sheet snapshot (offline; not live sync)** with
unknown coverage. Limits: 10 MB, 100 tabs, 5,000 contacts, 500 columns and 500
entries per array; required headers must be distinct. The five
detail/method/postal/source fields accept JSON arrays or JSON-array strings.
Email/phone methods require string `label` and nonblank `value`; other shapes
remain data, not identity evidence. Unknown columns, nulls and unrecognized
household values are retained, and all input bytes stay in private
`contacts.original.json`.

Contact/source/person keys use the Sheet namespace and exact, unique, nonblank
Contact ID, not row position, name or digest, so renaming/reordering preserves
them and namesakes stay distinct. Sheet-bound people never join through
name-only rules, and distinct Sheet IDs cannot combine in the browser. Exact
unique addresses still label interactions and attach photos; shared addresses
remain unresolved. Browser edits use stable contact keys; old name-based edits
stay saved with a notice to reconfirm. Canonical/curated stores are never
rewritten.

An optional `Heartbeat households` tab has `household_id,label`. Only exact
`Household (review)` references to declared IDs form memberships; blank links
stay unknown and undeclared references stay unrecognized, never guessed
singletons or couples. People remain separate; memberships are saved in
`people.json.households` and the private report.

For already reviewed legacy CSV anchors, `--sheet-aliases` accepts
`kind: "sheet-contact-aliases"` with `sheetInputDigest`,
`legacyContactsInputDigest` and `bindings[{contactId, legacySourceKey}]`. The
legacy key is the exact JSON of
`["google-contacts","csv-export:<legacy-digest>","identity","csv-row:<row>"]`.
This privately verified crosswalk is never a name match or source read: every
anchor must map unambiguously, Gmail bytes must match the old review, and the
legacy directory is not opened. Missing aliases, inconsistent digests,
conflicting anchors or collapsed Sheet people fail. Originals and both digests
are retained privately. Preparing or verifying a real crosswalk is the owner's
separately authorized workflow.

### Stable identity-review fingerprints and legacy migration

`sheet.identityFingerprint` (policy `sheet-identity-v1`) hashes canonical JSON of
the Sheet namespace, selected tab, Contact IDs, all selected contact and
household fields (including unknown ones, except `friendship_tags`) and household labels/memberships.
Contact, column and key order and JSON formatting do not change it; retrieval,
as-of and import times, unselected tabs and envelope metadata do not participate.
Array order and any change to names, methods, IDs, fields, households, additions
or removals invalidate it. Stable keys surviving a rename are not review approval.

Version 2 `sheet-contact-aliases` adds `sheetIdentityFingerprint` and version 2
`owner-confirmed-people-links` add `inputs.sheetIdentityFingerprint`; both keep
their original digests, which stay strict for legacy keys and Gmail bytes.
Non-Sheet reviews stay version 1. To migrate version 1 files, pass the exact
immutable original with `--reviewed-sheet` alongside `--sheet`: its byte pin
must match the original and its fingerprint the new Sheet. The preview preserves
`reviewed-sheet.original.json`, records `contact-import.json.reviewMigration` and
emits version 2 files without changing originals or approval time. Never edit a
stale pin; meaningful changes need a new review.

## Explicit Sheet dashboard refresh

```powershell
npm run contacts:refresh -- --request "<approved-private-refresh.json>" --output "<fresh-existing-external-directory>"
```

One user-invoked read and rebuild, not a schedule or standing permission. The
owner approves the exact account, Sheet, cells/fields, finite budget and output
**each invocation**, with normal `gwscli` sign-in already complete. Only the
official `gwscli sheets get_values` and its `--schema` run, with telemetry off,
stdin closed and native output never printed. No setup/login/reset, credential
reads, writes, retries, CSV/People fallback or other acquisition occurs.

The private `kind: "sheet-dashboard-refresh"` request names `sheetFile` (the
saved baseline, defining namespace/tab), `migrateLegacyReviews`, `cli`
(`schemaDigest` of the exact inspected schema stdout, the documented
`spreadsheetFlag` and a 1-4 key `valuesPath`), `tables[{title, range, fields}]`,
`budget{maxCalls, timeoutMs, maxBytes}` and `saved` supplemental inputs. The
schema is rechecked before any read; drift fails rather than guessing.

Tables are the selected contact tab and, if present in the baseline,
`Heartbeat households` (then `maxCalls` 3). Ranges are quoted tab-qualified
rectangles from `A1`; every cell is approved and headers must equal `fields`.
Limits: 500 columns, 5,002 rows, two tables, three calls, 120 seconds per call and
10 MiB stdout. Filling the row boundary fails; narrower ranges are explicit
partial coverage. `saved` accepts only the existing supplemental options, with
the same loaders and checks; nothing is auto-discovered.

Output publishes `refresh/bundle/build/preview/dashboard.html` only after a
complete build. `refresh/bundle` holds originals, bounded CLI receipts, the new
`sheet-snapshot.json` and `sheet-refresh.json` (digests, fingerprints,
ranges, budget and read times). Retrieval is observed read time; `asOf` stays
null; separate reads are not an atomic snapshot. Untouched tabs keep their
original timestamp in `refresh.retainedTabsRetrievedAt`. Success exits **2**
(partial); failure exits **1**, publishes nothing, changes no inputs and may
leave a sanitized `refresh/sheet-refresh-failure.json`. Retry with a new
directory; selecting saved outputs carries forward no permission.

### Owner-operated Google connection and bounded export

Use the **official `gwscli`** ([guide](https://developers.google.com/workspace/guides/workspace-cli),
[CLI README](https://dl.google.com/workspace-cli/README.md)), not the community
`gws`. Schemas are dynamic: the owner inspects the installed version's help and
schema before each bounded run. No account command or live connection was
verified by this repository. The owner enables only the needed APIs, uses a
private Desktop OAuth client marked for AI agents and performs consent in their
own terminal; agents never inspect credential or token contents.

`gwscli auth setup` discards prior tokens and `auth logout`/`auth reset` revoke or
remove credentials: none is routine troubleshooting, and each needs explicit owner
confirmation. `gwscli auth login "sheets get_spreadsheet" "sheets get_values"`
adds scopes incrementally through interactive same-machine consent, never in
headless automation. Authentication is capability, not permission for a run.

Real exports need bounded owner approval of the account, tab/ranges, fields,
times, budget, route and private output. Metadata discovery requests
`includeGridData=false`, `commentsIncluded=false` and only needed fields, or the
route stops. Never dump unrestricted spreadsheets or comments. Any Google write
needs direct approval of that exact request or bounded plan; pass only approved
per-request CLI choices, read back affected cells, and reconcile uncertain
results before retrying.

A native HTTP MCP sign-in failure (for example
[copilot-cli#4606](https://github.com/github/copilot-cli/issues/4606)) is not
fixed by disabling issuer validation, injecting tokens or adding a proxy. Use the
app's **Sign in** action for that server or report the limitation; CLI login does
not authenticate the MCP server.

## Friendship tags

The selected Sheet tab (and synthetic `Heartbeat people` table) may add optional
`friendship_tags`: a JSON string array (blank is none) of at most 50 distinct
(case-insensitive) trimmed 1-80 character tags. Old Sheets work; malformed
cells fail. Tags are owner categorization, outside the identity fingerprint,
never inferred and never joining people.

A Sheet-built dashboard adds **Friendship tags: where you know people from**:
an uncategorized queue (or drafts, skipped, all), search, the snapshot's **In
the Sheet** tags, editable **Your tags**, reusable choices, new-tag entry
Previous, Skip, Discard draft, Save draft & next and progress. Tags render as text. Edits are browser drafts (one
`heartbeat.friendshipTagDraft.v1:` entry per spreadsheet, tab and contact, with
the starting Sheet value) that survive reload, labeled local, unsaved,
downloaded/pending or conflicting, never as the Sheet. Dashboards never
overwrite drafts another changed. Drafts clear as applied only in later
snapshots with the tag column; changed starting values conflict until kept or
discarded. Conflicts, orphans and tagged-baseline drafts in snapshots lacking
the column are not exported.

**Download tag changes** saves `friendship-tag-changes.json`
(`kind: friendship-tag-changes`, spreadsheet, tab, `idColumn`, drafted
`sheetInputDigest`, `lastEditedAt`, `changes[{contactId, before, after}]`), also
returned by `window.heartbeatFriendshipTagChanges()`. **Load saved tag changes**
restores it where browser storage differs, keeping different existing drafts. The dashboard never writes the Sheet.

```powershell
npm run contacts:friendship-tags -- --changes "<friendship-tag-changes.json>" --sheet "<fresh Sheet snapshot.json>" --output "<new plan.json>"
npm run contacts:friendship-tags -- --readback "<plan.json>" --sheet "<re-read Sheet snapshot.json>" --output "<new readback.json>"
```

Planning reads a `google-sheets-contacts` snapshot (`Contact ID`) or synthetic
managed workbook (`person_id`) and locates rows by stable ID; nobody edits row
numbers or JSON. Spreadsheet, tab, ID column and data class must match (`friendship_tags_stale`) and each `before` must equal
current tags (`friendship_tags_conflict`); duplicate, unknown, invalid or no-op
changes fail. The plan pins `sheetInputDigest`, `sheetRetrievedAt`, `headerRow`,
a `header` cell reading `friendship_tags` (blank adds the column) and tag-only
A1 updates (ID cell `idRange`, `expected` cell, JSON value, other-field digest).

The private workflow writes only once the whole first row (`headerRow`, trailing
blanks ignored), each `idRange` and `expected` cell match, else re-plans.
`--apply` changes synthetic snapshots only (else `private_collection_disabled`),
refusing other snapshots. `--readback` finds rows by ID and marks updates
`applied` (only in a later read with the tag column), `unverified`,
`pending`, `conflict` or `missing`, flags changed unrelated fields and exits
**0** only when all applied cleanly, else **2**. Rebuild from it. Tag files stay private.

## Saved People identity source and per-build review

`contacts:csv --google-people "<saved-connections.json>"` accepts a saved
metadata-only `kind: "google-people-connections"` snapshot (`retrievedAt`,
`coverage`, `connections[{resourceName, names, emailAddresses, phoneNumbers}]`)
instead of CSV; CSV is then neither read nor a fallback. Unknown fields,
conflicting names, duplicate resource names, invalid addresses or times fail;
limits are 10 MB and 5,000 connections. Naming requires a unique exact
email/phone contact. Emails use the preview's case folding without removing dots
or plus tags; phones need explicit `+` and never guess a region. Opaque Messages
IDs and group names never establish phone identity. Unlinked conversations and
ID-only participants count as unknown, never as named people.

Each build writes `candidate-links.json` for every unmatched email/phone, using
only addresses the owner wrote to. Evidence labels are `exact-gmail-header-name`,
`local-part-name-tokens` (two or more tokens) and `same-domain`. Optional Gmail
`observations[].headerNames` holds up to 100 `{address, name}` per row (names at
most 200 characters, address in that row). Header names are never graph names;
similar phones produce no guesses; weak proposals never apply automatically.

```powershell
npm run contacts:people-links -- --candidates "<preview>\candidate-links.json" --approve "1,3" --output "<new-people-links.json>"
```

Approvals (`none`, numbers or explicit `all`) become `owner-confirmed-people-links`
pinned to the contact and Gmail digests; conflicting alternatives fail. Limits are
10,000 proposals and 500 confirmed people. `contact-import.json.namingCoverage`
and the dashboard count named, raw-address and unknown people, unmatched methods
and pending candidates per source. Empty supplied sources show zero **observed**
people; absent sources get no zeros.

`--google-photos` accepts the
[validated saved Google photo bundle](contacts-google-capability.md#separate-saved-google-photo-display-contract).
A photo reaches a person only through unique exact email/phone from its own
connection (a CSV phone only via that contact's unique exact email), never by name
or image. Defaults are skipped, CONTACT precedes PROFILE and Facebook photos win.
Only attached, hash-validated assets are copied to `preview\photos` and embedded
as data URIs, so long export paths cannot break them.

## Chat recency, groups and the connections map

`--muse "<saved-recency.private.json>"` (repeatable, one per source) accepts
`kind: muse-reported-chat-recency` for `messenger` or `instagram`: up to 100
reported chats with type, participants, latest sent time,
`nativeEvidenceVerified: false`, partial coverage and gaps. Duplicate snapshots
or chat IDs, content fields or invented corroboration fail. Group records may carry
optional `groupName` (nonblank, at most 200 characters, or null). Google Messages
observations may add `observedUiMetadata.groupThreads[]` (`threadUiId`, optional
`groupName`, optional up to 100 `memberNames`), each referencing a declared group
thread within the batch conversation budget. Group names are display-only, never
participant IDs; unnamed groups show two members and `and N others`. Messages
groups appear only when a member resolves to a saved contact (untitled ones then
list only resolved members) and stay hidden otherwise; see
[reviewed Messages group members](#reviewed-messages-group-members). Multi-recipient emails are shared emails, never group chats; their
recipients stay individual people, labelled by contact names or addresses. Optional `selfIds` lists
the owner's reported IDs; otherwise the dashboard warns the owner may appear.

**Your connections** draws the owner at the center with recency rings (today,
this week, two weeks, 30 days, older, date unknown) by calendar-day age against
each chat's own snapshot day, never the render clock. Calendar days need the
observations' zone or `--time-zone <IANA zone>` (which must match); otherwise
timestamps stay unknown. Line toggles: **One-to-one** (solid), **Text
conversations** (dashed) and **Group chats** (dotted, off by
default); toggles change only lines. A one-to-one Messages conversation is drawn
only when its receipt's explicitly captured memberships name exactly one
non-owner participant (every member states isSelf) and each of that
participant's phone numbers resolves exactly to the same single named saved
contact (a national-format number only to the same saved national digits; no
country code is guessed); that contact's exact Gmail addresses join the same person. Others stay
data only, never matched by display name or conversation label. People with only
group chats appear in one bubble per group, marked by title or member initials
(their latest dated group is home); hovering reveals
every eligible member. Group observations without linked members appear as
**Members unlinked**, never a fabricated member count. Group membership and
activity never imply a direct interaction, and unknown chat types are not
assumed. Nodes carry platform badges.

Selecting a person shows the latest known correspondence (date, age, platform,
chat) first, or **Latest shared-chat activity** without attribution when it is a
group/unknown chat. Unlinked text shows **inferred day only**; exact times include
their zone; undated chats sort last and may be newer. No message content is
shown. Search, filters, zoom and pan are local; dragging pans from anywhere,
keeping the grabbed point under the pointer, and never selects; the script is CSP hash-pinned.
The chart guide is one short line with optional **How to read this chart** help
(snapshot day, Date unknown ring, line meanings). The guide and the Muse
provenance notice each have a close button; dismissals are saved in browser
local storage (`heartbeat.dismissedNotes.v1`) and **Show chart notes** restores
them. Closing never hides graph, source, inspector, hidden or business controls.
Dashboard text uses one role scale: 32/18/15px headings, 15px body, 13px
secondary copy and controls, 12px uppercase captions; graph labels keep their
own 10–15px hierarchy.
People join across chats only by exact reported profile ID or owner-confirmed
links; ID-less participants are never merged by name automatically.

### Reviewed Messages group members

Observed group members join the graph as the saved person, the same node as that
contact's one-to-one texts and email, never a new conversation person. A captured
participant links automatically only when every number resolves exactly (the
one-to-one rule) to one named saved contact that no other participant of that
group resolves to; ambiguous participants stay unlinked. Everything else links
only through an owner-reviewed binding to a selected Sheet Contact ID.

Bindings name a snapshot-scoped slot: `scope` (incremental `["capture", runId,
asOf]`, legacy provider account digest, or one legacy batch's digest), the
original `threadUiId` (never merged `@capture-N`/`@source-N` IDs) and `member`:
`participant:<index>`/`identity:<receipt id>` pinned by `evidenceDigest` of its
captured numbers, or `member-name:<position>` pinned by the exact displayed
`memberName` (an owner-confirmed alias). Equal opaque IDs from another run never
match. A build fails when a binding's slot, evidence, Sheet namespace or contact
name changed or is missing (stale), contradicts exact number evidence, or puts
one contact on two participants or two displayed names of one group
(ambiguous). Distinct Sheet IDs never collapse; duplicate people need a separate
reviewed operation. Names are never matched automatically and group titles are
never membership.

Linked membership is current as of the snapshot: group activity never dates a
member, sets their ring or adds direct lines; their panel shows the group as
undated shared activity. Bubbles show **N linked · M unlinked**, counted only
from captured participants (else **others unlinked**), and the inspector lists
the unlinked count; raw
numbers stay hidden. `contact-import.json.observations.groupMembers` reports the
counts.

Offline review path:

1. Build with `--sheet` and `--observations`; the preview writes
   `messages-member-candidates.json` listing every retained group slot (numbers,
   displayed names, existing exact links). No contact is proposed.
2. Bind chosen slots to Contact IDs:

```powershell
npm run contacts:messages-members -- --candidates "<preview>\messages-member-candidates.json" --bind "2=<Contact ID>;5=<Contact ID>" --output "<new member-links.json>"
```

3. Rebuild with `--messages-member-links "<member-links.json>"` (also accepted in
   refresh `saved.messagesMemberLinksFile`). The preview keeps
   `messages-member-links.original.json` and reports
   `ownerConfirmedMessagesMembers`.

## Profile photos and owner links

`--photos "<profile-photos.json>"` shows saved `contacts:photos` friend photos.
Each row needs native friendship evidence, a digest- and signature-checked
`profile-photo-<sha256>` file and a distinct Facebook reference; it attaches only
by exact equality with a reported Messenger profile ID (normalizing
`profile.php?id=`, `/people/…/<id>` and vanity paths). Only attached photos are
copied and embedded (CSP `img-src 'self' data:`); others, or undecodable ones,
show initials.

Muse returns names without IDs, so the owner confirms pairings once:

```powershell
npm run contacts:photo-links -- --muse "<muse.private.json>" --photos "<profile-photos.json>" --output "<fresh-existing-external-directory>"
npm run contacts:photo-links -- --candidates "<dir>\photo-link-candidates.json" --approve "1,3" --output "<new photo-links.private.json>"
```

Candidates pair a saved friend with ID-less participants whose NFKC, trimmed,
whitespace-collapsed, case-folded name matches; names matching several friends
are excluded. `owner-confirmed-photo-links` bind the manifest digest and each
exact chat slot and name; every original digest binding must still match (a
combined digest never substitutes), repeated decisions for a slot must agree, and
drift fails. Repeat `--photos`/`--photo-links` per
round (one links file per round, or none). Rounds combine by exact profile
reference; the newest `retrievedAt` wins (later argument on ties), and missing
photos never erase older ones. Originals are copied as
`photo-links[-N].original.json`.

`contacts:self-links` proposes ID-less slots matching the owner's name; approved
slots (`owner-confirmed-self-slots`, bound to the Muse digest) are omitted. The
owner directed "just assume that anyone with my exact name is me", so
`contacts:self-links --owner-name "<name>"` saves an `owner-name-rule` omitting
every exact normalized match in any snapshot; a photo-linked match fails.
`ownerConfirmedSelf` records either form.

## People across chats and sources

The owner directed that nodes be people, not chats. `contacts:people-links`
proposes ID-less non-owner Muse slots with the same normalized name in different
chats, and Gmail addresses saved on exactly one CSV contact whose unique name
equals a slot. A name twice in one chat is two people and is never proposed;
shared contact names are never used as a bridge.

```powershell
npm run contacts:people-links -- --muse "<muse.private.json>" --gmail "<gmail-observations.json>" --contacts "<contacts.csv>" --self-links "<self-links.private.json>" --output "<fresh-existing-external-directory>"
```

Approved people list exact members; a stale member, owner entry, member in two
people or two different photos fails. Joined nodes merge chats, so recency is the
latest across sources.

The owner then set "Just assume that same name = same person. Unless explicitly
stated otherwise": `--same-name-people on --separate-names "<A;B>"` joins matching
Messenger/Instagram names in any snapshot unless separated, twice in one chat,
two profiles on one platform, two confirmed people or two photos. Approved links
apply first. Gmail joins only through links or same-as rows.

Each person's panel offers **Hide from chart**, **Same person as …** → **Combine**,
**Show** and **Separate again**, stored in browser local storage under the same
guards (an ambiguous name cannot combine; refusals are counted).
`window.heartbeatChartEdits()` lists them; save them with:

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --hide "<A;B>" --show "<C>" --same-as "<Other=Person;x@example.com=Person>" --not-same "<Other>" --output "<new self-links.private.json>"
```

`hiddenNames` start hidden. `sameAs` rows join a chat name or Gmail address to a
person even with the same-name rule off; rows cannot chain, name the owner or use
a separated name. Each update writes a new file.

## Businesses

Business status is decided in order:

1. **Google Contacts:** a `Business`/`Businesses` label, or a company without a
   person's name, when every contact carrying the name/address agrees. Not
   overridable in the chart.
2. **Owner choices:** **Mark as business** / **Not a business**, saved with
   `--business "<Name;address>"` and `--person "<Name>"` (mutually exclusive).
3. **Guess:** a Gmail-only, unnamed correspondent whose every address is a role
   mailbox or a bulk-mail subdomain of an organization.

Businesses start filtered out; **Show businesses** restores them and the
**Businesses** list states each basis.

## Gmail people and header names

`contacts:csv --gmail` shows to/cc recipients of messages the owner sent, minus
the owner's addresses (including `--owner-emails` saved with
`contacts:self-links --owner-name`). Received-only addresses are counted, not
shown. Messages group by their exact non-owner address set; only exactly one
address is one-to-one. A CSV address under exactly one contact name takes that
name (gmail.com ignoring dots and `+tags`); an address under two names stays
unnamed, and one under the owner's name is hidden. The preview copies
`gmail.original.json` and `people-links.original.json`.

Optional `--gmail-names` accepts `kind: gmail-display-names`
(`connector: gemini-app-gmail-extension`,
`entries[{address, displayNames, emailsChecked}]`, at most 1,000 entries and
1,000 names of at most 200 characters). One consistent nonblank name labels an
otherwise unnamed address; Contacts names win, conflicting or empty names keep
the address, and repeated rows combine first. Header names never join people,
recognize the owner or infer businesses, and addresses stay distinct. Other
fields are preserved only in `gmail-names.original.json`, uninterpreted.
`contact-import.json.gmailNames` reports `applied`, `conflicting` and `empty`.
Browser edits stay keyed to the mailbox.
