# Contacts offline preview

Contract for `contacts:csv` and its saved-file link review commands. This is not
source access or run approval. Follow the [privacy boundary](../privacy.md) and
[retrieval plan](contacts-retrieval-plan.md) for acquisition; existing private
importer guards remain unchanged. Keep preview implementation details here, not
in the plan or decision history.

## Selected Sheet identity source

`contacts:csv --sheet "<selected-sheet.json>" --output "<fresh-existing-external-directory>"`
uses that local snapshot as the sole contact authority. Sheet selection wins over
`--google-people` and `--input` without opening either competing file. An invalid
selected Sheet fails; it never falls back. Existing saved Gmail, observations,
Muse, photo and reviewed-link flags remain supplemental interaction/display inputs,
not competing contact directories. No account reads, source writes or live sync
are added. Development and review use synthetic fixtures only.

The saved JSON envelope is:

```json
{
  "schemaVersion": 1,
  "dataClass": "private",
  "kind": "google-sheets-contacts",
  "spreadsheetId": "synthetic-sheet-namespace",
  "selectedTab": "Selected fixture",
  "retrievedAt": "2026-11-26T12:00:00Z",
  "asOf": "2026-11-25T10:00:00Z",
  "tabs": [{
    "title": "Selected fixture",
    "values": [
      ["Contact ID", "Name", "Name details", "Email addresses", "Phone numbers", "Postal addresses", "Source CSV rows", "Household (review)"],
      ["contact-fixture", "Ada Fixture", "[]", "[{\"label\":\"Home\",\"value\":\"ada@example.invalid\"}]", "[]", "[]", "[2]", ""]
    ]
  }]
}
```

`retrievedAt` and `asOf` are separate saved offset-bearing instants, or explicit
null for unknown; preview generation and file modification time never substitute.
The dashboard/report identify the **Selected Sheet snapshot (offline; not live
sync)** with unknown coverage. Limits are 10 MB, 100 tabs, 5,000 selected contacts,
500 columns and 500 entries per array. Required enriched headers must be distinct.
The five detail/method/postal/source fields accept JSON-array strings or arrays,
not delimited lists or objects. Email/phone methods require string `label` and
nonblank `value`; unknown method properties and other array shapes remain data,
not inferred identity evidence. Unknown selected columns, nulls and unrecognized
household review values are retained; all input bytes, including unknown tabs and
envelope properties, remain in private `contacts.original.json`.

Contact/source/person keys use the stable Sheet namespace and exact Contact ID,
not row position, name or input digest. IDs must be unique and nonblank.
Renaming/reordering preserves keys; selecting a different Sheet changes them.
Namesakes remain distinct. Legacy reviews retain exact input-byte pins; versioned
Sheet reviews use the identity fingerprint below while retaining those original
byte pins for audit. Stale/missing/ambiguous bindings fail before publication. Sheet-bound graph
people never join through name-only rules, and distinct Sheet IDs cannot combine
in the browser. Exact unique address evidence still labels saved interactions and
attaches existing photos; shared addresses remain unresolved. Existing name rules
continue for unbound entries. Sheet browser edits use stable contact keys; old
name-based edits stay saved, with a visible notice to reconfirm rather than guess
their identity binding. Generic canonical/curated notes and relationship stores
are never rewritten by this preview.

Optional `Heartbeat households` tab has `household_id,label` columns. Only exact
`Household (review)` references to declared IDs form memberships. Blank/null links
stay unknown and nonblank undeclared references stay unrecognized in the contact
list and normalized data; neither creates a guessed singleton or couple. People
remain separate regardless of household. Explicit memberships are also saved in
`people.json.households` and the private report.

For already reviewed legacy CSV anchors, optionally supply
`--sheet-aliases "<reviewed-aliases.json>"`:

```json
{
  "schemaVersion": 1,
  "dataClass": "private",
  "kind": "sheet-contact-aliases",
  "sheetInputDigest": "<sha256-of-exact-selected-sheet-bytes>",
  "legacyContactsInputDigest": "<sha256-of-reviewed-legacy-csv-bytes>",
  "bindings": [{"contactId": "contact-fixture", "legacySourceKey": "<exact-legacy-sourceKey>"}]
}
```

This is an explicit, privately verified ID crosswalk, never a name match or new
source read. A legacy source key must be the exact JSON encoding of
`["google-contacts","csv-export:<legacy-digest>","identity","csv-row:<row>"]`.
Every referenced old anchor must map unambiguously to a present Contact ID.
Gmail bytes must still match the old review. The Sheet supplies current names and
methods; the legacy directory is not opened. Missing aliases, inconsistent
digests, conflicting anchors or collapsing distinct Sheet people fail explicitly.
Original aliases and reviewed links are retained byte-for-byte, with both digests
and alias provenance recorded privately. Version 1 remains exact-byte-bound unless
explicitly migrated as below, never silently rebound. Preparing private exports or verifying
an actual crosswalk belongs to the separately authorized owner workflow, not
source development.

### Stable identity-review fingerprints and legacy migration

The normalized snapshot records `sheet.identityFingerprint` under policy
`sheet-identity-v1`. It hashes canonical JSON of the exact Sheet namespace,
selected tab, Contact IDs, all selected contact fields (including unknown fields,
full method objects and detail arrays), all selected household fields (including
unknown review columns), and explicit household labels/memberships.
Contact/column/object-key order and harmless JSON formatting do not change it.
Retrieval/as-of/import times, unselected tabs and envelope metadata do not
participate. Array ordering remains significant. This is deliberately conservative:
names, methods, IDs, detail/unknown selected fields, household changes, additions
and removals invalidate the fingerprint. Stable person/source/browser keys still
survive renaming, but that is not review approval for the changed evidence.

Version 2 `sheet-contact-aliases` adds `sheetIdentityFingerprint` and keeps the
original `sheetInputDigest`, `legacyContactsInputDigest` and bindings unchanged.
Only the fingerprint is used for refreshed Sheet equality; the legacy key and
Gmail-byte checks remain strict. New Sheet candidate confirmations similarly
produce version 2 `owner-confirmed-people-links`, with
`inputs.sheetIdentityFingerprint` alongside the original
`contactsInputDigest` and `gmailInputDigest`. Non-Sheet reviews stay version 1.

To migrate supported version 1 files, explicitly select their **exact immutable
reviewed Sheet** using `contacts:csv --reviewed-sheet "<original-reviewed-sheet.json>"`
alongside the current `--sheet` and existing review flags. The old byte pin must
match that original, and its identity fingerprint must match the new Sheet.
No missing original, changed evidence or ambiguous binding is approved.
The preview preserves `reviewed-sheet.original.json`, original reviews and their
digests; `contact-import.json.reviewMigration` records the transition. It emits
`sheet-aliases.json` and/or `people-links.json` version 2 where applicable, without
changing originals or approval time. Existing CSV-bound people links remain
unchanged and continue through the explicitly reviewed legacy aliases. Select
the emitted version 2 files on subsequent runs. Do not edit a stale pin to the
new digest; meaningful changes need a new explicit review/crosswalk.

### Explicit Sheet dashboard refresh

```powershell
npm run contacts:refresh -- --request "<approved-private-refresh.json>" --output "<fresh-existing-external-directory>"
```

This is one user-invoked read/rebuild, not a scheduler or automatic permission to
access accounts. Approve the exact current account, Sheet, cells/fields, finite
budget and external output **each invocation**. Normal owner-managed `gwscli`
sign-in must already be complete. No setup/login/reset, credential reads, Google
writes, retries, unrelated sources, CSV/People fallback or supplemental acquisition
are performed. Only the official `gwscli sheets get_values` is executed, plus its
`--schema` inspection. Telemetry is disabled for these child processes without
changing saved CLI settings; stdin is closed and native output is never printed.

Keep the request private outside Git. Paths resolve from the command's working
directory; absolute paths avoid ambiguity. Example shape (all names are synthetic):

```json
{
  "schemaVersion": 1,
  "dataClass": "private",
  "kind": "sheet-dashboard-refresh",
  "sheetFile": "<selected-saved-sheet.json>",
  "migrateLegacyReviews": false,
  "cli": {
    "schemaDigest": "<sha256-of-exact-inspected-get_values-schema-stdout>",
    "spreadsheetFlag": "spreadsheet_id",
    "valuesPath": ["values"]
  },
  "tables": [{
    "title": "Selected fixture",
    "range": "A1:H5002",
    "fields": ["Contact ID", "Name", "Name details", "Email addresses", "Phone numbers", "Postal addresses", "Source CSV rows", "Household (review)"]
  }],
  "budget": {"maxCalls": 2, "timeoutMs": 30000, "maxBytes": 10485760},
  "saved": {
    "gmailFile": "<selected-saved-gmail.json>",
    "peopleLinksFile": "<selected-reviewed-links.json>",
    "sheetAliasesFile": "<selected-reviewed-aliases.json>",
    "timeZone": "UTC"
  }
}
```

The official CLI has dynamic signatures. Before preparing the request, inspect
the installed `sheets get_values --help` and `--schema` under the bounded owner
workflow. Pin the **exact schema stdout bytes**, choose its documented spreadsheet
flag (`spreadsheet_id` or `spreadsheetId`) and values-array object-key path (1-4
keys; `["values"]` above is illustrative, not an asserted live response shape).
The operation rechecks that schema before any cell read; drift/unsupported
interfaces fail rather than guessing flags, parsing narrative output or switching
tools. `range` must be supported. No live CLI signature is certified by synthetic
tests; inspect locally after CLI updates.

`sheetFile` selects the Sheet namespace/tab and preserves the baseline original,
not a competing directory. Read exactly its selected contact table and, when
present in that snapshot, `Heartbeat households`. Add the latter as a second
table with explicit `household_id,label` fields and its own bounded range;
increase `maxCalls` to 3. Only quoted tab-qualified rectangles beginning at `A1`
are constructed. Approve **every cell/column** in each rectangle; header fields
must match the explicit ordered `fields` list. At most 500 columns, 5,002 rows
(header, 5,000 contacts and one boundary sentinel), two tables, three CLI calls,
120 seconds per call and 10 MiB aggregate stdout are allowed. A response filling
the row boundary fails rather than silently truncating; narrower rectangles
remain explicitly selected-range/unknown directory coverage, never proof that
there are no contacts beyond them. Duplicate IDs/malformed fields fail normally.

`saved` accepts only the existing supplemental options: `observationsFile`,
`museFiles`, `photosFile`, `photoLinksFile`, `selfLinksFile`, `gmailFile`,
`peopleLinksFile`, `googlePhotosFile`, `gmailNamesFile`, `sheetAliasesFile` and
`timeZone`. Use arrays for `museFiles`; photo/link rounds accept one path or a
bounded list under the existing pairing rules. The same loaders, original-byte
preservation and ambiguity/stale-link checks apply; saved retrieval times are
not refreshed. Select all inputs you want retained; nothing is auto-discovered.
For explicit version 1 migration set `migrateLegacyReviews: true` and select the
exact reviewed snapshot as `sheetFile`; timestamp-only changes can migrate,
meaningful identity changes cannot.

The output is reserved exclusively, then published as
`refresh/bundle/build/preview/dashboard.html` only after a complete build and
audit write. `refresh/bundle` contains baseline/request originals, bounded raw
CLI receipts and their hashes/times, the new `sheet-snapshot.json`, and
`sheet-refresh.json`. The report records both exact byte digests, both identity
fingerprints and their comparison, schema/ranges/budget, read intervals and
verification/completion times. Fresh retrieval means observed CLI read time;
source `asOf` stays null. Separate table reads are not an atomic source snapshot.
Unknown tabs/envelope fields are retained from the baseline with explicit
per-tab `refresh.retainedTabsRetrievedAt` provenance, not relabelled as freshly
fetched. Repeated refreshes preserve the original timestamp (including unknown
null) for every untouched tab rather than inheriting the last selected-table read.

Successful builds deliberately return **2 / partial**, not complete-directory
success. Failures return **1**, leave existing inputs/outputs unchanged, publish no
refreshed dashboard and remove only this run's staging. Failures after output
reservation retain a sanitized `refresh/sheet-refresh-failure.json`; earlier
validation failures may leave no output. Choose a new empty directory to retry.
For the next explicit refresh select the saved `sheet-snapshot.json`, the desired
unchanged supplemental paths and any emitted version 2 review files. No permission
or schedule is carried forward by that selection.

### Owner-operated Google connection and bounded export

Use the **official `gwscli`**, not the separate community-maintained `gws`
project. The [official guide](https://developers.google.com/workspace/guides/workspace-cli)
and [published CLI user guide](https://dl.google.com/workspace-cli/README.md)
were checked on 2026-11-30 for the workflow below. Service schemas are dynamic;
the owner must inspect the installed version and current help/schema before a
bounded run. Help for service commands can query Google's backend; it is not
proof that account reads or writes are authorized. This source change did not
execute account commands or verify a live connection.

The owner installs/verifies the official binary using Google's installation
instructions, enables only the needed project APIs (`sheets.googleapis.com` and
`sheetsmcp.googleapis.com` for Sheets), and uses a Desktop OAuth client with
**Use this client for an AI-powered agent** selected. Keep the downloaded client
file private, outside Git and agent history. The owner performs initial credential
registration and browser consent in their own local terminal/Chrome session;
never inspect, print, copy, upload or export credential/token contents.

`gwscli auth setup --oauth_client_file="<owner-selected-client.json>"` is
**destructive**: it discards prior login tokens before registering the client.
Do not run it as a routine repair or to add scopes. The owner must explicitly
confirm that reset before using it. Likewise, `auth logout` revokes cached
tokens, and `auth reset` also removes the registered client: neither is an
automatic troubleshooting step. Existing configured credentials need no new
setup for incremental consent.

After confirming the intended source/account and exact read scope, the owner can
inspect help and authorize only the required commands:

```powershell
gwscli version
gwscli --help
gwscli sheets get_spreadsheet --help
gwscli sheets get_values --help
gwscli sheets get_values --schema
gwscli auth login "sheets get_spreadsheet" "sheets get_values"
```

`auth login` adds scopes incrementally and requires normal interactive browser
consent on the same machine as its local OAuth listener. It must not be launched
in background/headless automation. If a separately approved fixed write plan needs
`sheets update_values` or `sheets update_spreadsheet`, inspect those commands'
current help and grant only those additional command scopes. Read-only bundle
names alone do not prove the exact needed scopes. Authentication/consent is
capability, not permission to execute a particular export, write or broader run.

Before any real run, obtain the owner's bounded approval for the source/account,
selected tab/ranges, metadata fields, retrieval/as-of, finite budget, processing
route and private external output. For metadata discovery request
`includeGridData=false`, `commentsIncluded=false`, only needed metadata fields and
bounded ranges, using the current command schema; if those exclusions cannot be
enforced, stop that route. Read selected cell values separately with `get_values`.
Construct the envelope above from approved values, retaining stable IDs and saved
retrieval/as-of evidence; do not dump unrestricted spreadsheets or comments.
Legacy crosswalk verification likewise stays in the owner's private workflow.
Run the reviewed offline adapter against the saved files with a fresh external
output, inspect its partial/unknown provenance, and keep originals, aliases,
reports, photos and any CLI output out of Git, CI, Library and ordinary replies.

Any Google write requires direct explicit approval for that exact request or
fixed bounded plan, including target/range and intended changes. A sign-in,
green configuration status or reusable tool approval is not that approval.
When the CLI prompts, pass only the owner's approved per-request choice; no
blanket auto-yes or permanent allow. Some writes have no CLI prompt, so enforce
the same owner approval boundary regardless. Read back the selected affected
cells/metadata afterward. If the response is uncertain, reconcile actual remote
state before retrying instead of duplicating a write.

Native HTTP MCP sign-in can fail before browser consent, including the Google
issuer-root trailing-slash mismatch reported in
[copilot-cli#4606](https://github.com/github/copilot-cli/issues/4606).
A configured/green server entry is not authenticated source access; preserve the
actual server/error and check current client behavior rather than claiming the
public report is a live diagnosis. Do not disable issuer validation, normalize
metadata locally, inject tokens or install a proxy/bridge as a workaround.
In the Copilot app use the affected server's **Sign in** action under
**Customize > Installed** for a global server, or **Settings > project >
Repository customizations > MCP servers** for a repository server. If no action
exists or sign-in fails, report that limitation. The owner may separately choose
the official CLI's normal OAuth flow; its login does not authenticate the MCP
server or transfer private-source permission to a coding session.


## Saved People identity source and per-build review

`contacts:csv --google-people "<saved-connections.json>" --output "<fresh-existing-external-directory>"`
accepts a selected saved People API connections snapshot instead of CSV.
`--input` is optional in that mode; when both are supplied, People wins and
CSV is not read/copied or used as fallback. No API, credentials, live sync or
automatic retrieval is added. A separately authorized retrieval may save the
following metadata-only shape (all values here are synthetic):

```json
{
  "schemaVersion": 1,
  "dataClass": "private",
  "kind": "google-people-connections",
  "retrievedAt": "2026-11-28T12:00:00Z",
  "coverage": "partial",
  "connections": [{
    "resourceName": "people/fixture",
    "names": [{"displayName": "Ada Fixture"}],
    "emailAddresses": [{"value": "ada@example.invalid"}],
    "phoneNumbers": [{"value": "+12025550100"}]
  }]
}
```

Names/email/phone arrays may be omitted. Unknown fields, conflicting names,
duplicate resource names, invalid addresses and invalid times fail the build;
the snapshot is bounded to 10 MB and 5,000 connections. Save selected fields,
not an unrestricted provider response. `contacts.original.json` preserves the
selected input bytes privately. `contacts.json` retains resource names as
provider IDs, with source keys bound to the exact snapshot digest.
Naming requires a unique exact email/phone contact, including unnamed contacts
when checking ambiguity. Email comparison follows the preview's case folding,
but does not remove dots or plus tags for this People source; phones require
explicit international `+` and never guess a region. Already saved
address-only Muse participant labels can use this exact evidence, but opaque
Google Messages conversation IDs and group display/member names do not establish
phone identities or activity attribution.

Each build writes `candidate-links.json`, including unmatched email/phone
identities, even those with no candidates. Gmail candidates concern only
addresses the owner wrote to, not received-only addresses or the owner.
Evidence labels are `exact-gmail-header-name` (normalized exact saved header
display name), `local-part-name-tokens` (at least two local-part tokens present
in the contact name), and `same-domain` (a contact email on the same domain).
Optional Gmail `observations[].headerNames` is an array of `{address, name}`,
at most 100 per row with names at most 200 characters; each address must occur
in that row's from/to/cc. Header names are never directly used as graph names.
Phones lacking exact contacts stay unmatched: similar numbers do not generate
guesses. These weak proposals never apply automatically, including with the
owner's existing same-name rule.

```powershell
npm run contacts:people-links -- --candidates "<preview>\candidate-links.json" --approve "1,3" --output "<new-people-links.json>"
npm run contacts:csv -- --google-people "<same-saved-connections.json>" --gmail "<same-gmail.json>" --people-links "<new-people-links.json>" --output "<fresh-existing-external-directory>"
```

Confirm only actual matches. Several approved addresses for one contact form
one confirmed person; conflicting alternatives for one address fail before
writing links. `none` confirms nothing; `all` is an explicit bulk confirmation,
not a build default. Confirmed links use existing `owner-confirmed-people-links`
with Gmail members and a `google-contacts` member holding its exact `sourceKey`.
Rebuilding checks the contact and Gmail input digests and the contact label;
changed input bytes require a new review. Candidate output is bounded to 10,000
proposals; confirmation is bounded to 500 people and existing file-size limits.

`contact-import.json.namingCoverage` and the dashboard show the same per-source
named/raw-address/unknown people counts, unmatched email/phone counts and pending
candidate counts. Contacts count separately from visible graph people; a
cross-source person counts once in each source. Unlinked conversations and
ID-only participants count as unknown, never as named people. Supplied empty
sources show zero **observed** people, not a complete empty history; absent sources
are not assigned zeros. The summary is build-time evidence, before browser-local
hide/combine edits. Review files, originals and counts stay private.

Every retrieval saves a per-source `retrievedAt` instant with a UTC offset:
manual source receipts/pages, Muse recency JSON, Gmail metadata, each Facebook
photo manifest and Google photo bundles. Preserve coverage bounds and as-of
separately; retrieval time is neither the latest event nor local generation or
file modification time. An unavailable source has no pull time; do not invent
one. This bookkeeping adds no account access or retrieval authorization.

`dashboard.html` has a visible **Data sources** section for every supplied input:
contacts CSV, Google Messages, Messenger/Instagram via Muse, Gmail, each Facebook
photo round and Google photos. `contact-import.json.sources` and the dashboard's
embedded `sources` use the same records (`source`, `label`, `retrievedAt`, `asOf`,
`coverage`), with null timestamps/bounds rendered as **Unknown**. Coverage remains
partial/unknown unless the source receipt establishes otherwise. Muse's requested
period is labeled as requested, not verified native coverage.

CSV has no embedded export timestamp. Its last pull/export time and as-of are
explicitly unknown by default, even if filesystem modification time is known.
Optionally pass `--contacts-exported-at "<offset-bearing-instant>"` to `contacts:csv`
to record the owner-supplied export time in `contacts.json.exportedAt` and the report.
`importedAt` remains preview generation time, never an export-time fallback.
Gmail accepts optional `retrievedAt` and `asOf`; Google photo bundles accept
optional `retrievedAt` separately from required `observedAt`. Omitted/null legacy
retrieval times stay unknown; invalid supplied instants fail before publication.
Existing Muse and Facebook retrieval timestamp requirements remain unchanged.

The optional `--google-photos "<google-photos.json>"` accepts the
[validated saved Google connections photo bundle](contacts-google-capability.md#separate-saved-google-photo-display-contract),
not a raw account export. This is offline validation/display only; it performs
no source or image retrieval. Any owner-run acquisition remains a separately
bounded approval, not part of this coding assignment.

Each photo belongs only to its connection resourceName. It reaches a graph
person only through unique exact normalized email/phone from that same
connection, never by display name or image. A saved CSV contact's phone may
reach an existing Gmail graph person only through that contact's unique exact
email. Shared addresses (including unshown contacts), multiple matching
connections or people remain unresolved. Default photos are skipped; CONTACT
precedes PROFILE; an already attached Facebook photo wins. This adds no person
nodes, activity claims or canonical merges. Only attached, hash-validated assets
are copied into `preview\photos`, with CSP unchanged. `contact-import.json`
records Google counts, input digest and copied asset sha256 values. A bundle with
no usable match still produces a partial preview without a photo directory.

After synthetic validation and independent review, the owner-approved local
operation accepts the supplied Google CSV and optional saved UI observation file:

```powershell
npm run contacts:csv -- --input "<owner-provided-contacts.csv>" --observations "<saved-ui-metadata.json>" --output "<fresh-existing-external-directory>"
```

It writes an atomic `preview` subdirectory with original input bytes,
`contacts.json`, independent `people.json`, `contact-import.json` and
`dashboard.html`. Inputs are bounded to 10 MB; CSV is limited to 5,000 logical
data rows, and Messages observations to 200 records across three conversations.
Original Messages bytes and their digest remain bound to the validated projection.
Malformed inputs fail before publication. Existing output is never overwritten.
Exit **2** means a persisted partial preview, not a failed save; exit **1** means
no preview was published. There is no complete-coverage success claim.

Open `preview\dashboard.html` locally. Search/select contacts independently of
anonymous conversations; inspect inferred-day activity and explicit uncertainty.
Shared normalized addresses are suggestions, never automatic merges. The source
cards do not claim Muse records are in this bundle until they are integrated.
No network calls, source writes, hosting, scheduling, API refresh or existing
private importer/aggregation/graph bypass occurs.

Add `--muse "<saved-recency.private.json>"` for an approved local Muse projection;
repeat it for a second source. Each file uses `kind: muse-reported-chat-recency`,
`dataClass: private`, source `messenger` or `instagram`, reported chat IDs/types,
participants, latest sent timestamps, `nativeEvidenceVerified: false`, partial
coverage and explicit gaps. Limit each source to 100 chat records and reject
duplicate source snapshots, duplicate reported chat IDs, unsupported/content
fields or invented native corroboration. Original bytes and digests are preserved.
Group records may carry optional `groupName` (a nonblank source-reported string
of at most 200 characters or null), approved as a selected field for the bounded run. Other chat types
cannot carry it; email subjects and other titles remain excluded. Older records
without it still load. Group bubbles, details and chat lists show this saved name,
or the first two listed member names and an `and N others` suffix when absent/null;
unknown names stay explicit. Group
emails use saved contact names where available, otherwise recipient addresses,
never subjects or numbered group labels.

Google Messages' `bounded-ui-metadata-observations` may additionally carry
`observedUiMetadata.groupThreads[]`. Each row has `threadUiId`, optional
`groupName` (the same bounded string/null policy) and optional `memberNames`
(up to 100 nonblank names, each at most 200 characters). Every row must reference
one distinct `kind: group` thread in its existing manual source receipt; the
combined observed/group thread budget remains three. Unsupported fields and
one-to-one titles stay rejected. Names are display-only, not participant IDs,
membership attribution or links to contacts. Group observations appear as
spoke-free bubbles with **Members unlinked**, never a fabricated member count;
their names also appear in the activity selector and inspector. Names-only
groups retain unknown activity dates. Absent group metadata preserves the old
unlinked text-conversation rendering. No generic handoff field/guard changes.
The preview presents one-to-one and group recency separately from observed
message-frequency metrics; it does not link participants by name or force
Instagram into the Messenger enum. Missing files/results remain unknown.
An optional top-level `selfIds` array names the owner's own reported participant
IDs so they are excluded from the graph; unless every supplied source has one that
resolves to a profile key and matches a participant, the
owner may appear as a participant and the dashboard says so (with the count of
entries hidden by owner-confirmed self links or the owner name rule, below).

The dashboard's **Your connections** panel draws an interactive concentric map
with you at the center. Each ring is a recency band (today, this week, last two
weeks, last 30 days, older, date unknown). It is based on the local calendar-day
age of the latest activity in any chat shared with that node, measured against
that chat's own source snapshot day (Muse `retrievedAt`, observations period end),
never the render clock or another source's later snapshot. Calendar days need a
time zone: the saved observations period supplies it, or pass
`--time-zone <IANA zone>` (which must match the observations if both exist);
without one, timestamped activity stays in the unknown ring. Line controls show evidence type:
**One-to-one** (solid, default on), **Text conversations** (dashed, default on) for
Google Messages conversations whose participants are unlinked, and **Group chats**
(dotted, default off) from the center to each drawn **GC** bubble. Group lines are
not direct interactions with members. Choices persist in this browser with other
chart edits; toggling changes only lines, not nodes, rings, layout or filters.
Lines to filtered-out nodes remain hidden. People whose shared chats are exclusively groups are not drawn separately:
each such group chat has one **GC** node, on that chat's own recency
ring. Each bubble shows its eligible listed-member count. Hover, focus or click a
group to reveal every eligible listed member except the identified owner, including
people with individual nodes or a different home bubble. These selectable previews
refer to the existing person nodes, not duplicate top-level nodes. Groups containing
only individually drawn people still have a bubble. Group-only people retain their home bubble
(their latest dated group, first group on ties). Selection and matching member
searches open that home bubble too. Clicking pins the
inspector, where selecting a member exposes the existing hide, business and guarded
combine controls. People with any one-to-one or text chat remain individual nodes,
and still appear in their groups' member lists. Unknown chat types are not assumed
to be groups or direct interactions. Group membership and group activity never
imply a direct interaction with any member. A missing date stays in the unknown ring
rather than being treated as old.
Each node carries a platform badge (Messenger, Instagram,
Google Messages, Gmail). The platform filter chips and legend use the same source
icons at a fixed size alongside their text labels. Selecting a person puts the latest
known correspondence at the top of the detail panel: a friendly date, calendar-day
age relative to that source's saved snapshot, source icon/platform and chat label.
If the newest dated chat is a group or has unknown type, the summary instead says
**Latest shared-chat activity** and explicitly does not attribute correspondence
to that member. Unlinked text observations remain unlinked and show **inferred day
only**, never an invented time. Exact timestamps include the time zone (UTC when
no local zone was supplied); without a local zone their calendar-day age remains
unknown. Other chats follow newest dated first, with same-day precise timestamps
ordered by instant, and undated chats last. Day-only observations follow precise
timestamps on the same day as a display grouping, with within-day ordering explicitly
unknown; they may be newer than that day's latest precise timestamp.
Undated chats may be newer; all results remain partial
saved metadata, not complete history. No message content is displayed. The summary
is recomputed from all retained chats after a guarded browser combine and preserves
the existing hide/show and business controls.
Selecting a node also highlights people who share
those chats; search, platform filters, zoom and pan are local. Searching a listed
member finds their group node; hidden people and excluded businesses do not make a
group match and are omitted from its inspector. A group disappears when no eligible
group-only member remains. Browser combines preserve group membership and reproject
the graph without converting membership into a direct-interaction spoke. People are joined
across chats only by an exact reported profile ID or an owner-confirmed photo link
(below); other ID-less participants stay local to one chat and are never merged
automatically by name. The interaction script is fixed
and hash-pinned in the CSP.

Add `--photos "<saved profile-photos.json>"` to show saved friend photos from a
`contacts:photos` round on graph nodes. Each saved row must carry native
friendship evidence, a contained `profile-photo-<sha256>` file whose digest and
image signature match, and a distinct Facebook profile reference. A photo attaches
only when that reference exactly equals a Messenger participant's reported profile
ID after normalizing `profile.php?id=`, `/people/…/<id>` and vanity paths; never by
display name, image or face. Only attached photos are copied into
`preview\photos\` (CSP `img-src 'self'`); `contact-import.json` records the manifest
digest and saved/linked counts. Unlinked people show initials.

Muse's Messenger connector returns participant display names only (no profile
IDs), so ID equality attaches no photos. For that case the owner chose to confirm
name pairings once. `contacts:photo-links` proposes, and the owner decides:

```powershell
npm run contacts:photo-links -- --muse "<muse.private.json>" --photos "<profile-photos.json>" --output "<fresh-existing-external-directory>"
npm run contacts:photo-links -- --candidates "<dir>\photo-link-candidates.json" --approve "1,3" --output "<new photo-links.private.json>"
npm run contacts:csv -- ... --muse "<muse.private.json>" --photos "<profile-photos.json>" --photo-links "<photo-links.private.json>"
```

The first command writes numbered candidates and a private offline `review.html`
(copied photos, CSP-pinned, no scripts). A candidate is one saved friend photo
plus every ID-less Messenger participant whose name equals that friend's saved
name after NFKC, trim, whitespace collapse and case folding. Names matching more
than one saved friend are excluded and only counted. Nothing links until the
owner approves candidate numbers (`none` is allowed). The links file
(`kind: owner-confirmed-photo-links`) is bound to the photo manifest's input digest
and to each exact chat/participant slot and name; any drift fails the preview
rather than silently relinking. Approved slots join one person across chats and
show the photo; the inspector says the owner confirmed it. Unapproved same-name
participants stay separate. The preview copies the links file as
`photo-links.original.json`, and `contact-import.json` records its digest, link
count and the owner-confirmed link rule.

To combine saved Facebook rounds, repeat `--photos` and `--photo-links`:

```powershell
npm run contacts:csv -- ... --photos "<round-a>\profile-photos.json" --photo-links "<round-a-links.json>" --photos "<round-b>\profile-photos.json" --photo-links "<round-b-links.json>"
```

The first links file is checked only against the first photo manifest, the
second against the second, and so on. Supply one links file for every round
(an approved empty links file is valid), or omit all links files for exact-ID-only
attachment. Each original digest binding must still match; a combined digest
never substitutes for these checks. Repeated decisions for a chat slot must
agree on its name and profile. Photos are combined by exact Facebook profile
reference; the saved photo from the newest `retrievedAt` round wins, regardless
of argument order (the later argument wins a timestamp tie). Missing or failed
photos in a newer round do not erase an older saved photo. No new name matching
or URL fetching happens. `contact-import.json` retains each round's manifest
digest, retrieval time, saved count and link-file provenance; multiple rounds
copy their links as `photo-links-1.original.json`, `photo-links-2.original.json`,
etc. Only attached, winning images are copied beside the offline dashboard.
Existing single-round invocations and `photo-links.original.json` stay supported.
Combining already saved files grants no authorization to acquire another round.

Without profile IDs, the owner's own Messenger participant slots also appear in
chats. `contacts:self-links` proposes every ID-less slot whose normalized name
equals the owner's supplied name on a private review page (chat label plus the
other participants), and only approved numbers (`all` and `none` allowed) are
treated as the owner:

```powershell
npm run contacts:self-links -- --muse "<muse.private.json>" --name "<your display name>" --output "<fresh-existing-external-directory>"
npm run contacts:self-links -- --candidates "<dir>\self-link-candidates.json" --approve all --output "<new self-links.private.json>"
npm run contacts:csv -- ... --muse "<muse.private.json>" --self-links "<self-links.private.json>"
```

The file (`kind: owner-confirmed-self-slots`) is bound to the Muse snapshot digest
and each exact slot and name; drift, a slot that is also photo-linked, or a
different snapshot fails the preview. Approved slots are omitted from the graph;
unapproved same-name participants stay. The preview copies it as
`self-links.original.json` and records it under `ownerConfirmedSelf` in
`contact-import.json`.

The owner later directed: "just assume that anyone with my exact name is me". For
that standing rule, save the name once instead of reviewing slots:

```powershell
npm run contacts:self-links -- --owner-name "<your exact display name>" --output "<new self-links.private.json>"
```

The file (`kind: owner-name-rule`) is not bound to one snapshot: every
participant whose NFKC, whitespace- and case-normalized name equals it is omitted,
in any snapshot, including reported profiles. Near matches stay, and an exact
match that is also photo-linked fails the preview. `ownerConfirmedSelf` records
the rule with `slots` and `museInputDigest` as null.

## People across chats and sources

The owner directed that nodes be people, not chats: "We shouoldn't have duplicaed
nodes even though we contact in different places." Without native IDs, the graph
never joins by name unless the owner saves the same-name rule below.
`contacts:people-links` proposes candidates on a private review page:

- ID-less, non-owner Muse slots with the same normalized name in different chats.
  A name that appears twice in one chat is visibly two people and is never
  proposed; a people file joining two entries of one chat fails.
- A Gmail correspondent whose address is saved on exactly one CSV contact whose
  name is unique in the CSV and equals that slot name. Shared contact names are
  never used as a bridge.

```powershell
npm run contacts:people-links -- --muse "<muse.private.json>" --gmail "<gmail-observations.json>" --contacts "<contacts.csv>" --self-links "<self-links.private.json>" --output "<fresh-existing-external-directory>"
npm run contacts:people-links -- --candidates "<dir>\people-link-candidates.json" --approve all --output "<new people-links.private.json>"
npm run contacts:csv -- ... --gmail "<gmail-observations.json>" --people-links "<people-links.private.json>"
```

Only approved numbers (`all` and `none` allowed) join. Each person
(`kind: owner-confirmed-people-links`) lists exact members: a Messenger/Instagram
chat slot with its name, or a Gmail address. A member that no longer matches, is
one of the owner's own entries, appears in two people, or a person with two
different photos fails the preview. Joined nodes take the confirmed name and every
member's chats, so recency is the latest across sources.

The owner then directed a standing rule: "Just assume that same name = same
person. Unless explicitly stated otherwise". Save it in the owner name rule file,
listing any names that are really different people:

```powershell
npm run contacts:self-links -- --owner-name "<your exact display name>" --same-name-people on --separate-names "<Name A;Name B>" --output "<new self-links.private.json>"
```

With `sameNamePeople`, every build joins Messenger/Instagram entries whose
normalized names match, in any snapshot, without a review page. A name stays
separate when it is listed in `separateNames`, appears twice in one chat, carries
two different reported profiles on one platform, spans two confirmed people, or
would combine two different photos. Approved people links still apply first, and
the joined node notes the rule. Gmail entries have addresses, not names, so they
join only through approved people links or a same-as name below.

The owner then asked for "a way to exclude people easily" and "a way to combine
entries", e.g. a handle that is really a named person. Google Contacts has no
nicknames or social links to bridge such handles, so these are owner decisions.
Each person's panel in the chart has **Hide from chart** and **Same person as …**
→ **Combine**; the **Hidden from chart** list offers **Show** and **Separate
again**. Those choices are kept in this browser's local storage as hashed name
tags (no names) and apply to every dashboard opened in the same browser. To keep
them across browsers and rebuilds, save them to a new owner name rule file. The
page applies the same guards as the model: a name that more than one person in
the chart has cannot be combined (hiding it hides all of them), and entries with
different photos, a shared chat, profiles on one platform or two confirmed people
are refused and counted rather than combined.
`window.heartbeatChartEdits()` in the page console lists the current choices:

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --hide "<Name A;Name B>" --show "<Name>" --same-as "<Other name=Person name;other@example.com=Person name>" --not-same "<Other name>" --output "<new self-links.private.json>"
```

`hiddenNames` people stay in the data but start hidden. Each `sameAs` row joins
one chat name or Gmail address to the named person's entries, even with the
same-name rule off. When the named person has no other entry, the alias still
shows under that person's name. Rows cannot chain, name the owner or use a `separateNames`
name. The same guards apply, so a same-as that would combine namesakes in one
chat, different reported profiles or photos, or two confirmed people stays apart
and the chart counts it. Each update writes a new file and leaves the old one.

## Businesses

The owner asked to "exclude businesses", "or at least be able to categorize and
filter them", with Google Contacts as "more of a source of truth" and a local
copy as well. The chart marks a person as a business, in this order:

1. **Google Contacts.** A contact filed under a label named `Business` (or
   `Businesses`), or saved with a company and no person's name, is a business.
   This cannot be overridden in the chart; change it in Google Contacts and
   export again. A name or address counts only when every contact carrying it is
   a business. A person saved with their employer stays a person.
2. **Owner choices.** **Mark as business** / **Not a business** in a person's
   panel are kept in this browser like hide and combine. Save them to the name
   rule with `--business "<Name;address>"` and `--person "<Name>"`; choosing one
   removes the name from the other list, and a name cannot be in both.
3. **Guess.** A Gmail-only correspondent with no saved contact name, whose every
   address is a role mailbox (`noreply`, `orders`, `info` …) or comes from a bulk
   mail subdomain of an organization (`mail.shop.example`, `e.brand.example` …,
   not a provider such as `mail.com` or a school), is shown as a guess.

Businesses start filtered out of the chart; **Show businesses** brings them back,
and the **Businesses** list names each one with its basis.

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --business "<Name;shop@example.com>" --person "<Name>" --output "<new self-links.private.json>"
```

`contacts:csv --gmail` reads the saved Gmail observations. People are the to/cc
addresses of messages the owner sent, minus the account, the owner's sending
addresses and any extra own addresses saved with
`contacts:self-links --owner-name "<name>" --owner-emails "<a@x,b@y>"`.
Addresses that only wrote to the owner are counted but not shown, so newsletters
do not become people. Messages are grouped by their exact set of non-owner
addresses, hidden ones included; only a message with exactly one is one-to-one, so
newsletters or lists that include a person stay group email. The as-of is the end
of coverage. An address saved in the contacts CSV under exactly one contact name
takes that name, matched exactly or, for gmail.com, ignoring dots and `+tags` as
Gmail does. Named addresses listed on one saved contact always show as one person,
so one email to several of them is not mistaken for namesakes. With the same-name
rule on, a contact name also joins same-name chat entries, under the usual guards.
A same-as row may name an address, which then joins that address. An address saved under
two different names stays unnamed, and one saved under the owner's name is the
owner's and is hidden. The preview copies `gmail.original.json`
and `people-links.original.json` and records `gmail` and `ownerConfirmedPeople`
in `contact-import.json`.

Optionally add `--gmail-names "<saved-header-names.json>"` beside `--gmail`
to label email-only people from already saved Gmail header metadata. This
dedicated input has `schemaVersion: 1`, `kind: gmail-display-names`,
`connector: gemini-app-gmail-extension`, `window`, `retrievedAt`, `completeness`,
`gaps`, and `entries[{address, displayNames, emailsChecked}]`; it is not the
Gmail observations format or a generic manual handoff.
One consistent nonblank display name labels an otherwise unnamed correspondent
on nodes, group-email labels and chat member lists. Contacts names take
precedence, including ambiguous Contacts evidence; conflicting or empty Gmail
names keep the address. Header names never participate in same-name merging,
owner recognition or business inference. Details retain the address and note
Gmail-header provenance; explicit owner-confirmed identity links still apply.
The preview copies exact bytes to `gmail-names.original.json`.
`contact-import.json.gmailNames` preserves the digest and original-file reference and
reports `applied` (distinct displayed addresses labeled), `conflicting` and
`empty` (distinct input addresses with multiple or no nonblank names).
Repeated address rows are combined before assessing consistency, never
last-write-wins. With no flag, labeling and identity behavior stay unchanged.
This is a private local-file input, not permission to retrieve additional fields
or accounts; all existing importer guards remain unchanged.
The discriminator fields and entries are validated: addresses are plain emails,
`displayNames` is an array of strings (blank strings are allowed, names are at
most 200 characters), and `emailsChecked` is a nonnegative safe integer.
At most 1,000 entries and 1,000 names per entry fit the existing 10 MB UTF-8 input
bound. Optional `window`, `retrievedAt`, `completeness`, `gaps` and `dataClass`
values have no specified shape: they are preserved only in byte-identical private
original input, not shape-validated, displayed or interpreted as timestamps,
coverage, identity or trust evidence, and are not projected into reports.
Name consistency uses the existing NFKC, whitespace and case normalization,
but addresses remain distinct; Gmail dot/plus aliases are not merged by this input.
Browser-persisted hide, business and combine choices for header-labeled people
remain keyed to the original mailbox, including exports to the owner name rule.
Changing a saved Gmail display name cannot inherit another person's edits.

