# Contacts offline preview

`contacts:csv`, `contacts:refresh` and saved-file link review follow the
[privacy boundary](../privacy.md) and [approved retrieval routes](contacts-manual-retrieval.md#per-source-routes).
Development and review use synthetic fixtures.

## CSV preview and exits

```powershell
npm run contacts:csv -- --input "<owner-provided-contacts.csv>" --observations "<saved-ui-metadata.json>" [--observations "<later-batch.json>"]... --output "<fresh-existing-external-directory>"
```

Preview a representative saved batch before bulk import; no acquisition or
scheduling authority. Live routes need an approved nonempty canary with the
requested fields and a selected, non-excluded provider-qualified ID. Synthetic,
empty or excluded-only canaries cannot establish a route, absence of history or need for
bulk collection.

The command atomically publishes original bytes, reports and offline pages under
`preview`. `contact-import.json` lists `pageFiles`: `dashboard.html` (Connections),
`people.html`, `activity.html`, `sources.html`, and `triage.html` for a selected
Sheet. Relative navigation makes no requests or storage writes. Malformed or
oversized inputs fail without truncation or overwrite. Exit **2** means partial
preview saved; **1** means nothing published. No source writes, hosting,
scheduling or private bypass. Shared addresses suggest, never merge.

Connections embeds script, CSS and avatars; CSP hashes script and CSS.
Footer: import date, not retrieval. [Map contract](#connections-presentation-parity).

Shape and limits: [`contact-data.ts`](../../src/contacts/model/contact-data.ts),
[`contact-import.ts`](../../src/contacts/model/contact-import.ts),
[`messages-observations.ts`](../../src/contacts/links/messages-observations.ts).

Repeated `--observations` preserve originals and batch lineage. Receipt-bound
legacy batches require one account and zone. Incremental account binding stays
unknown; dedup requires matching run, as-of, observed route and selected scope.
Otherwise keep snapshot-local IDs separate and disclose overlap. Earliest copy
wins; differing copies become gaps. Beyond 50 files (maximum 100), require finite
`--messages-batch-budget`, `--messages-thread-budget` and
`--messages-observation-budget`: one incremental capture with consistent
route/scope, counting raw files/threads/rows before dedup. Per-batch limits
remain; budgets grant no acquisition approval. Projection and/or originals
retain `listActivityLabel`, gaps, `requestedWindowMembership`, nullable `isSelf`
and role evidence. Reject unknown fields. Optional `saveRecovery` allows only
`state` (`prepared`, `sent`, `confirmed`, `durable`), optional SHA-256 `outputDigest`
and optional nonnegative `retryIndex`. Separate `supplementalInboxIndex` permits
only `capturedIds`/`capturedCount`. Unknown self-role creates neither non-owner
links nor sent events. Bodies, snippets, media and verified-coverage claims fail
with a distinct content/credential error. Incremental date/direction labels are
literal, not chronology; recency stays unknown. Legacy and incremental namespaces
stay separate even in combined sources; coverage stays partial/unknown.
Legacy window selection needs one exact copy per validated candidate, unordered,
by conversation/message ID.

Retrieval differs from as-of, coverage, file and build times. CSV export time
defaults unknown; invalid instants fail. Source tiles below Connections show names,
icons, viewer-clock age (or **Retrieval date unknown**), coverage and **Data sources**.
Combined Messages tiles distinguish retrievals. Sources shows exact zoned times,
build/save details and absent families. No freshness threshold; a requested Muse
period does not prove coverage.

**Activity** counts messages inside, on the edge, or that **can't be placed
in the date range** (`requestedWindowMembership: unknown` without a usable
calendar day). These aren't import failures, missing contacts or totals.

## Selected Sheet identity source

`--sheet` alone supplies contacts, without opening `--google-people`/`--input`.
Invalid Sheets fail without fallback. Label offline snapshots, not live sync;
coverage is unknown. Keep unknown columns/values as data, not identity evidence.

Shape and limits: [`preview-sheet.ts`](../../src/contacts/model/preview-sheet.ts).

Keys use Sheet namespace and exact unique Contact ID, never row/name/digest:
renames/reorders survive, namesakes stay distinct. Never join by name. Only exact
unique addresses bind interactions/photos. Retain old name-based edits with a
reconfirmation notice; canonical stores stay unchanged. Households require exact
declared IDs.

`--sheet-aliases` requires a reviewed legacy-anchor crosswalk, not name matches
or source reads; missing, inconsistent or conflicting anchors fail.

### Stable identity-review fingerprints and legacy migration

Fingerprint namespace, tab, Contact IDs, selected fields except `friendship_tags`,
and households. Ignore contact/column/key order, format, timestamps and other
tabs, not array order or identity changes. Stable keys do not approve reviews.
Migrate older reviews only via byte- and fingerprint-matching `--reviewed-sheet`;
preserve originals and approval time. Replace stale approvals through review,
never by editing pins.

## Explicit Sheet dashboard refresh

```powershell
npm run contacts:refresh -- --request "<approved-private-refresh.json>" --output "<fresh-existing-external-directory>"
```

Each manual read/rebuild needs exact owner approval for account, Sheet, cells,
budget and output, with `gwscli` already signed in. No scheduling, setup,
credential reads, writes, retries, fallback, telemetry or printed native
output. Official value read/schema check only: schema/header drift or a
saturated range fails; narrow ranges are partial.

[`refresh-sheet.ts`](../../src/contacts/sheet/refresh-sheet.ts) publishes only a
complete build. Read time is observed; as-of stays null; separate reads aren't
atomic. Exit **2** is partial; **1** publishes nothing and changes no inputs.
Retry in a fresh directory; saved outputs convey no permission.

### Owner-operated Google connection and bounded export

Use the official `gwscli` ([Google route](contacts-manual-retrieval.md#per-source-routes)).
The owner performs consent; agents never inspect credentials or tokens. Auth
setup, logout and reset discard credentials and need explicit owner confirmation.
Authentication is capability, not run permission. Exports need bounded approval
and exclude grid data and comments; any Google write needs direct approval,
read-back and reconciliation before retry. MCP sign-in failures are never worked
around by disabling validation, injecting tokens or proxies.

## Friendship tags

See the [friendship tags contract](contacts-identity-review.md#friendship-tags)
for owner-entered `friendship_tags`, linked (never embedded) `triage.html`,
`--friendship-tag-catalogue` (parent inheritance derived, not written), reviewed
owner `--friendship-tag-proposals`, and `contacts:friendship-tags` plan/readback.

## Saved People identity source and per-build review

`--google-people` uses saved connections, never reading or falling back to CSV.
Naming needs a unique exact email or phone with explicit country code. Messages
IDs and group names don't identify people; ID-only participants stay unknown.

Shape and limits: [`preview-identities.ts`](../../src/contacts/model/preview-identities.ts).

Each build's `candidate-links.json` lists unmatched sent-to addresses. Candidate
header names, local-parts and domains are evidence only, not names or links.

```powershell
npm run contacts:people-links -- --candidates "<preview>\candidate-links.json" --approve "1,3" --output "<new-people-links.json>"
```

Pin approvals to reviewed contact/Gmail bytes; conflicts fail. Empty inputs
show zero **observed** people, absent sources don't. `--google-photos` uses
[saved bundles](contacts-sources.md#saved-google-photo-display) under
[attachment rules](../privacy.md#separate-saved-google-photo-display-boundary).

## Chat recency, groups and the connections map

`--muse` accepts saved partial, unverified Messenger/Instagram reported
recency; reject content or invented corroboration. Group names are display-only.
Multi-recipient emails are shared emails, not group chats. The adapter proves
no metadata-only route: older fetch-and-filter saw snippets/bodies and must not
recur under metadata-only rules. A bounded [direct-owner-approved processor exception](../privacy.md#bounded-processor-access-exception)
is content processing and never allows saved preview content.

Recency and group-thread shape and limits: [`messages-observations.ts`](../../src/contacts/links/messages-observations.ts).

Muse accepts `muse-reported-chat-recency` v1 and `muse-selected-sourceReply-evidence`
v2. V2 keeps operation/account/self-ID evidence, distinct native/reported chat IDs,
snapshot/observation/local capture times, exact requested window, nullable roles,
owner-sent and activity times, cursor/more-before/read counters and remaining
references. Reject extra fields; keep exact `muse-<source>.original.json` and
manifest kind/version. Only explicit owner-sent time feeds recency. Native
participant names/IDs stay private evidence, never automatic bindings/nodes.
Neither a source route nor per-message history is proven.

Undated chats sort last. One-to-one text requires one captured non-owner whose
numbers all resolve exactly to one saved contact. No guessed country codes,
display-name joins or message content.

### Connections presentation parity

The [pre-browser spec][before-spec] and [static panel][before-layout] predate
[browser adoption][adoption], not Graphiti. Status is against [audited main][main].

| ID | Baseline evidence | Required behavior | Status and implementation/test evidence |
| --- | --- | --- | --- |
| CP-01 | [Spec][before-spec], [layout][before-layout], [recency tests][before-rings] | Center the owner. Every eligible person and group/shared/unlinked conversation uses a source-snapshot calendar-day band: Today, 1–6, 7–13, 14–29, 30+, Date unknown. Group-only bands are valid. Use the supported source zone or evidenced civil day, never thread role, volume, ID order, build/device time or membership. | **Pending regression:** [model][model] retains bands; [adapter][adapter] omits thread bands. Heartbeat `19e6b03742a9457fb6134d219058624b` must test actual radii, including thread-only bands, after Graphiti `b1d01d28687a453483dc5066bec80ee9`. |
| CP-02 | [Painted marks][before-layout], [fan tests][before-fan] | Circular cover portraits; initials for missing/broken photos. Readable resting names without a global cutoff; full names on targeting. | **Implemented:** [map tests][map-tests]. Local crowding may abbreviate or elide individual captions. |
| CP-03 | [Counts and fan][before-roster], [interaction test][before-fan] | Resting counts distinguish listed, linked, unlinked and unknown membership. Hover, focus, click, keyboard or member search opens an on-map fan. Every eligible member has an actionable circular portrait; names appear simultaneously for displayed members. | **Pending counts and names:** [fan works][map-tests]; Heartbeat `fc28ada7ec824b22811157e3961e344e` must adopt and test [Graphiti captions][captions] (`d5d4a958ef1648b7aa7a8516e6ea06a0`). |
| CP-04 | [Glyphs][before-layout] | People and fan members show recognizable icons per evidenced source, with accessible names and deterministic order matching legend/details. | **Pending regression:** [scalar badges][adapter]. Heartbeat `fc28ada7ec824b22811157e3961e344e` must adopt and test [Graphiti icons][icons] (`814d7de92e77412e88ea9ea90aa74d3e`). |
| CP-05 | [Filters][before-filters] | Search/source/hide/business choices govern visibility; line toggles don't change nodes. Preserve exact/reviewed identity, photo bindings and source-qualified evidence. Solid direct, dashed unlinked, dotted group; membership implies neither direct correspondence nor member spokes. | **Implemented:** [panel][panel], [filters][filters], [identity][identity]. Retain typed roles, not old placeholder direct edges. |
| CP-06 | [Pan][before-pan], [choices][before-filters] | Fit every eligible mark onscreen, including narrow views. Preserve pointer/touch/keyboard navigation. Keep selection/camera on unchanged layouts; refit only changed geometry or on request. Preserve compatible browser choices. | **Implemented** for [tested inputs][map-tests] and [saved choices][filters]. Retain [offline/hash-CSP][identity]. |
| CP-07 | [Queue tests][before-cards] | [Visible actions and durable, member-scoped decisions](#reach-out-queue). | **Owner-approved improvement:** [relative ages][ages], [direct controls][controls] (`8753df9df80a4fc68a275e0566f24a2b`), [tests][cards]. |
| CP-08 | [SQLite baseline][before-store] | No renderer cutoff for eligible marks; reach group-only people through groups. | **Eligibility, not regression:** [SQLite's 120-person direct cohort][cohort] predates adoption; Activity lists everyone. |
| CP-09 | [Painted initials][before-layout], [group tests][before-initials] | Paint title/member initials or `?`, never date-band initials. Keep full accessible labels. | **Pending regression:** [adapter][adapter] drops modeled initials. Heartbeat `878314f9300d444b984d488397683c5a` must test rendered titled, untitled and unknown marks. |

**Unspecified:** exact caption collision thresholds and fan page sizes.

[before-spec]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/docs/spec/contacts-preview.md#chat-recency-groups-and-the-connections-map
[before-layout]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/src/contacts/preview/connection-panel.ts#L20-L57
[before-roster]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/src/contacts/preview/connection-panel.ts#L259-L273
[before-initials]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/src/contacts/preview/connection-graph.test.ts#L677-L680
[before-rings]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/src/contacts/preview/connection-graph.test.ts#L744-L772
[before-fan]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/src/contacts/preview/connection-graph.test.ts#L496-L563
[before-filters]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/src/contacts/preview/connection-graph.test.ts#L70-L149
[before-pan]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/src/contacts/preview/connection-graph.test.ts#L205-L265
[before-cards]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/src/contacts/preview/reach-out.test.ts#L63-L247
[before-store]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/src/contacts/preview/store-dashboard.ts#L75-L103
[adoption]: https://github.com/caltseng/heartbeat/commit/fde6dc630f117771b8dfcec9d6216305a5e65f3e
[main]: https://github.com/caltseng/heartbeat/tree/16d44a11d24cba39f9033cce536021bd7adaa617
[model]: https://github.com/caltseng/heartbeat/blob/16d44a11d24cba39f9033cce536021bd7adaa617/src/contacts/model/connection-graph.ts#L678-L752
[adapter]: https://github.com/caltseng/heartbeat/blob/16d44a11d24cba39f9033cce536021bd7adaa617/src/contacts/preview/connection-network.ts#L12-L53
[panel]: https://github.com/caltseng/heartbeat/blob/16d44a11d24cba39f9033cce536021bd7adaa617/src/contacts/preview/connection-panel.ts#L185-L247
[map-tests]: https://github.com/caltseng/heartbeat/blob/16d44a11d24cba39f9033cce536021bd7adaa617/src/contacts/preview/connection-graph.test.ts#L231-L537
[filters]: https://github.com/caltseng/heartbeat/blob/16d44a11d24cba39f9033cce536021bd7adaa617/src/contacts/preview/connection-graph.test.ts#L74-L175
[identity]: https://github.com/caltseng/heartbeat/blob/16d44a11d24cba39f9033cce536021bd7adaa617/src/contacts/preview/connection-graph.test.ts#L856-L897
[captions]: https://github.com/caltseng/graphiti/commit/a2058f96e079aa80d481195ea4f04ff3b66ba90d
[icons]: https://github.com/caltseng/graphiti/commit/ba1b6f29ff9350f6c7dcf4177c3438c6bb8d9f98
[ages]: https://github.com/caltseng/heartbeat/commit/e53a7515a5145314ed23d33e2a457f540c8aa148
[controls]: https://github.com/caltseng/heartbeat/commit/16d44a11d24cba39f9033cce536021bd7adaa617
[cards]: https://github.com/caltseng/heartbeat/blob/16d44a11d24cba39f9033cce536021bd7adaa617/src/contacts/preview/reach-out.test.ts#L235-L527
[cohort]: https://github.com/caltseng/heartbeat/blob/16d44a11d24cba39f9033cce536021bd7adaa617/src/contacts/store/dashboard.test.ts#L359-L382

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

Up to five prompts precede the graph; empty queues follow. Cadence needs four
direct days across three weeks in one snapshot, median gap at most 30 days, and
elapsed time at least twice the median (minimum 14 days). Older direct
chats and tags suggest reconnects; tagged unknowns rotate weekly by ID.

Cards show per-person contact age at viewing (days, whole weeks or calendar
years). Collapsed **Why & contact dates** keeps original days or timestamps.
Without a source zone, timestamps stay UTC; local age is unknown. Groups,
shared addresses and unresolved identities don't count; snapshots don't prove
inactivity.

Directly show saved **Email**, **Text** and **Call** intents, **Mark reached out**,
**Snooze** duration/button and individual **Exclude** without a disclosure click.
Label member or shared household ownership; never select, open or send
automatically. Mark records reported, not observed, contact and pauses a month.
Snooze offers week/month/quarter in the saved or device zone, clamped at month
ends. SQLite household Mark/Snooze require member selection.

Undo/Return correct pauses. Undo or **Excluded people → Restore** reverses
indefinite exclusions; other members stay eligible without shared methods.
Failed saves leave cards unchanged. Legacy keys survive compatible rebuilds;
CSV IDs bind one export. Private exclusions stay browser-only.

### Queue replenishment and saving reach-outs

After the cadence and reconnect tiers, use remaining slots for directory
people or explicit households with a saved contact method and no known direct
contact in the past 30 days. Order this tier by stable ID and viewing week;
dismissing one suggestion doesn't reshuffle the others. Self, hidden, business,
excluded and paused people stay out. Shared methods are not contact evidence.
The empty state appears only when no eligible rows remain. An empty queue from
the last in-page decision stays in place until a later refresh, so focus and the
Undo button don't jump below the graph mid-action.

**Mark reached out** is the primary card action. Decisions announce the result
and move focus to the replacement or another visible card. Undo restores focus
to the returned card. The short transition and check burst are local and
skipped when reduced motion is enabled. A mark is an owner report, not a
source event or a claim that a meaningful connection occurred.

**Save reach-outs** is separate from marking a card. For a legacy saved-file
preview, use it to write `heartbeat-decision-recovery-reach-out.json` to a local folder
outside the checkout. If the host doesn't provide a file picker, keep the
completed download there instead; the page cannot verify download completion.
Use the latest copy and pass `--reach-out-decisions <file>` to `contacts:csv`
with the same saved directory and a fresh output path. That rebuild loads the
matching decision record even if browser storage was cleared. Save again
after Undo or Return to persist the correction; browser edits by themselves
do not change the file. The file contains reach-out and Snooze decisions, not
contacts, addresses, graph exclusions or source events.

In a SQLite dashboard, **Save reach-outs** downloads the existing decision
transfer. The page reports browser-only until local `import-decisions` and a
regenerated dashboard acknowledge it. The SQLite import remains synthetic-only.

## SQLite dashboard and decisions

Synthetic `contacts:store-dashboard -- publish` uses the selected v2 cache,
period and zone. Activity avoids overlap; `--person` adds up to 20 dates.
Household pauses show changed targets and preserve member scope.

Stage **Browser decision transfer** under the store root. Run `import-decisions
--input <file>` and republish to acknowledge; download alone isn't durable.
Legacy transfer needs `--legacy-snapshot`/`--legacy-digest`, `--reviewed-legacy-tab`
for old titles, and `--reviewed-graph-tag` for reviewed chart choices. Exclude and
Restore transfer separately from pauses, using exact reviewed IDs. Export
pending preview exclusions from their preview.
`export-decisions --digest <digest> --id <id>` registers recovery.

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