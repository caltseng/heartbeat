# Contacts offline preview

`contacts:csv`, `contacts:refresh` and saved-file link review follow the
[privacy boundary](../privacy.md) and [approved retrieval routes](contacts-manual-retrieval.md#per-source-routes).
Development and review use synthetic fixtures.

## CSV preview and exits

```powershell
npm run contacts:csv -- --input "<owner-provided-contacts.csv>" --observations "<saved-ui-metadata.json>" [--observations "<later-batch.json>"]... --output "<fresh-existing-external-directory>"
```

Preview a representative saved batch before a large import. Processing grants
no acquisition or scheduling authority.

Live-route acceptance requires an approved nonempty canary with requested fields
and a selected, non-excluded provider-qualified ID. Synthetic, empty and
excluded-only canaries cannot prove the route, absence of history or need for
bulk collection.

The command atomically publishes original bytes, reports and offline pages under
`preview`. `contact-import.json` lists `pageFiles`: `dashboard.html` (Connections),
`people.html`, `activity.html`, `sources.html`, and `triage.html` for a selected
Sheet. Relative navigation makes no requests or storage writes. Malformed or
oversized inputs fail without truncation or overwrite. Exit **2** means partial
preview saved; **1** means nothing published. No source writes, hosting,
scheduling or private bypass. Shared addresses suggest, never merge.

Connections embeds Graphiti's classic script, stylesheet and avatars; CSP
hashes the script and CSS. Person rings reflect source-snapshot recency;
shared chats and unlinked conversations use the outer thread ring, with recency
in picker/details. Solid lines mean one-to-one, dashed unlinked text, dotted
shared chat. Short map captions yield to crowding; active names appear in full.
Hover, focus, select, or search for a member to open the group's circular
portraits on the map. Select a portrait to inspect that member; membership adds
no direct lines. Pan by drag or arrows, zoom by wheel or pinch, or reset with
Fit map or Home. Filters refit changed layouts without rewriting evidence. SQLite charts
the 120 most recently reviewed direct contacts; Activity lists everyone.
The footer dates the import, not source retrieval.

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

Retrieval time is distinct from as-of, coverage, file and build times. CSV
export time defaults to unknown; invalid instants fail. Source tiles below
Connections show names, icons, viewer-clock age (or **Retrieval date unknown**),
coverage and a **Data sources** link. Sources shows exact zoned times, build/save
details and absent families. Combined Messages tiles distinguish retrievals.
No freshness threshold; a requested Muse period does not prove coverage.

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

The owner is centered; unknown zones leave recency unknown and undated chats
sort last. A one-to-one text needs exactly one captured non-owner whose numbers
all resolve exactly to one saved contact. Never guess country codes or join
by display name. **Members unlinked** replaces unknown counts. No message
content is shown.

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

Cards re-read the viewing date to show each person's last-contact age in days,
whole weeks or calendar years. The collapsed **Why & contact dates** section
keeps the original day or timestamp. Without a source zone, timestamps stay UTC
in the details and don't imply a local age. Households show ages per person.
Groups, shared addresses and unresolved identities don't count; snapshots don't
prove inactivity.

Cards show each saved **Email**, **Text** or **Call** link directly, labeled by
member or as a shared household method where applicable. No method is chosen,
opened or sent automatically. **Mark reached out**, the **Snooze** duration
and button, and individual **Exclude** buttons are also visible on the card.
Mark reports, not observes, contact and pauses for a month. Snooze offers
week/month/quarter in the saved or device zone, clamped at month ends. On
SQLite household cards, select members before marking or snoozing.
Undo/Return correct pauses. An exclusion never expires; Undo or
**Excluded people → Restore** reverses it independently.
Other household members stay eligible without shared methods. Failed saves leave
cards unchanged. Legacy keys survive compatible rebuilds; CSV IDs bind one
export. Private exclusions stay browser-only.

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