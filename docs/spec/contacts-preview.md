# Contacts offline preview

Behavior contract for `contacts:csv`, `contacts:refresh` and the saved-file
link-review commands. It grants no source access or run approval: data, approval,
storage and owner-direction rules live in the [privacy boundary](../privacy.md);
acquisition routes are in [manual retrieval](contacts-manual-retrieval.md#per-source-routes). Private
importer guards are unchanged. Development and review use synthetic fixtures.

Envelope shapes, fields and size/count limits live in the validators linked in
each section, with examples in the adjacent `*.test.ts` files; options are in
each command's usage.

## CSV preview and exits

```powershell
npm run contacts:csv -- --input "<owner-provided-contacts.csv>" --observations "<saved-ui-metadata.json>" [--observations "<later-batch.json>"]... --output "<fresh-existing-external-directory>"
```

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

Shape and limits: [`contact-csv.ts`](../../src/contacts/preview/contact-csv.ts),
[`messages-observations.ts`](../../src/contacts/links/messages-observations.ts).

Repeated `--observations` are saved batches of one Messages account and time
zone, merged in order with every original and per-batch provenance kept. Messages
repeat only by provider conversation and message IDs; snapshot-local IDs stay
batch-scoped and are disclosed as possible double counts. The earliest copy wins;
differing later copies become gaps. Coverage is complete only when every batch is
complete and contiguous. Incremental UI-metadata batches keep date and direction
labels as literal evidence, never chronology, so their recency stays unknown;
bodies, snippets, media or verified-coverage claims fail. A legacy namespace may
be combined with incremental batches as a separate source; nothing is matched
across sources and combined coverage is partial or unknown.

Every source records its own pull time separately from as-of and coverage;
generation or file times never substitute, CSV export time is unknown unless the
owner supplies it, and invalid instants fail. Each workspace page has a
source-status tile grid with a local icon, readable name, retrieval age
or **Retrieval date unknown**, evidence-based coverage status and a link to
**Data sources**. Connections puts the grid below the chart in a closed
**Source status** disclosure with the source count. Open it for the same
tiles and per-source links, or go straight to **Data sources** from the
navigation. Other pages keep the grid in the header. Ages use the viewer's
device clock; opening a page never retrieves data. The Sources page shows exact
dates with time zones and plain-language coverage; technical values, build-time
context and constituent save inventories are available in expandable details. Missing retrieval
evidence is never styled as current; absent source families remain listed as
not included. Merged or combined Messages tiles show separate retrieval ages
without treating the newest as the date of the whole source. No freshness
threshold exists. Coverage stays partial/unknown unless a receipt proves
otherwise, and Muse's requested period is not verified coverage.

**Activity** counts messages whose inferred day is inside the range, on its
edge, or that **can't be placed in the date range** (`requestedWindowMembership`
is `unknown`: no usable calendar day, even when partial date labels exist).
None of these are import failures, missing contacts or totals.

## Selected Sheet identity source

`--sheet` makes that snapshot the sole contact authority, winning over
`--google-people` and `--input` without opening them; an invalid Sheet fails
without fallback. It is labelled an offline snapshot, not live sync, with unknown
coverage. Unknown columns and values are retained as data, not identity evidence.

Shape and limits: [`preview-sheet.ts`](../../src/contacts/preview/preview-sheet.ts).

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

Shape and limits: [`preview-identities.ts`](../../src/contacts/preview/preview-identities.ts).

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

Recency and group-thread shape and limits: [`messages-observations.ts`](../../src/contacts/links/messages-observations.ts).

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

## Gmail people and header names

`--gmail` shows recipients of messages the owner sent, minus owner addresses;
received-only addresses are counted, not shown. One non-owner address is
one-to-one. Addresses take a contact name only when unique. `--gmail-names`
labels an otherwise unnamed address with one consistent header name; Contacts
names win and header names never join people or infer businesses.

Shape and limits: [`gmail-metadata.ts`](../../src/contacts/sources/gmail-metadata.ts).