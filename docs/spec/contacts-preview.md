# Contacts offline preview

`contacts:csv`, `contacts:refresh` and saved-file link review follow the
[privacy boundary](../privacy.md) and [approved retrieval routes](contacts-manual-retrieval.md#per-source-routes).
Development and review use synthetic fixtures.

## CSV preview and exits

```powershell
npm run contacts:csv -- --input "<owner-provided-contacts.csv>" --observations "<saved-ui-metadata.json>" [--observations "<later-batch.json>"]... --output "<fresh-existing-external-directory>"
```

Preview one saved batch before building at scale; follow the separate
[retrieval canary](contacts-manual-retrieval.md#capability-canary-bulk-retrieval-and-closeout).
Atomic output and shapes: [data inventory](contacts-data-schema.md#saved-files-and-browser-state).
Exit **2** means partial preview saved; **1** publishes nothing. No truncation,
overwrite, network navigation, source writes or scheduling. Shared addresses
suggest, never merge. CSP hashes embedded script/CSS; footer dates import, not retrieval.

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

**About this data** follows the main content, alongside the oldest dated
save, **Data sources** link and **Last updated** date. Source cards show
separate zoned retrievals and coverage; requested periods prove neither.
CSV export time defaults unknown; invalid instants fail.

**People** filters by source and tag, sorts by recency or name and omits
blank households. **Activity** groups one-to-one contact by month and
source, separately from other chats. Gmail includes known correspondents'
replies; SQLite uses selected snapshots and the latest reviewed day.
Details distinguish inferred Messages dates from Muse-reported timestamps.

## Selected Sheet identity source

`--sheet` overrides `--google-people`/`--input`; invalid snapshots never fall back.
Coverage is unknown. Keep unknown columns as data, not identity evidence. [Stable IDs](contacts-data-schema.md#how-records-connect)
require reconfirming name-based edits.

`--sheet-aliases` requires complete, consistent reviewed legacy anchors, never
name matches or source reads.

### Carrying forward Sheet identity reviews

Refresh compares stable Contact IDs; `--reviewed-sheet` pins the baseline by
fingerprint or legacy bytes. Ignore tags. Keep supported approvals; drop unsupported
links, never match names, and stop on newly duplicated reviewed-alias addresses.
Data sources explains changes; `contact-import.json` records affirmation. Reuse
generated reviews, omitting empty Messages bindings. Originals stay intact.

## Explicit Sheet dashboard refresh

```powershell
npm run contacts:refresh -- --request "<approved-private-refresh.json>" --output "<fresh-existing-external-directory>"
```

Approval covers account, Sheet, cells, budget and output. `gwscli` must already
be signed in. Read schema/values only: no setup, writes, automatic retries,
fallback or printed native output. Drift or saturation fails; narrow ranges
are partial. Reads aren't atomic; as-of stays null. Exit **2** is partial;
**1** publishes no build. Retry in a fresh directory. See the
[refresh bundle and receipts](contacts-data-schema.md#saved-files-and-browser-state).

### Owner-operated Google connection and bounded export

Use official `gwscli` with [bounded Google approval](contacts-manual-retrieval.md#per-source-routes).
The owner handles consent; no credential access or sign-in workarounds.
Auth setup/logout/reset need explicit confirmation. Approved exports exclude
grid data and comments; writes need direct approval, read-back and reconciliation.

## Friendship tags

**Quick tag** shares [triage drafts and Undo](contacts-identity-review.md#friendship-tags).
Hints never assign tags or faith. Approve Sheet batches in the helper terminal.

## Saved People identity source and per-build review

[`--google-people`](../../src/contacts/model/preview-identities.ts) reads saved
connections, not CSV. Naming needs a unique exact email or international phone,
never Messages IDs or group names. ID-only participants stay unknown.

With a Sheet snapshot, **Link people** is available in triage, People and Connections.
Direct activity ranks first; observed days break ties. GroupMe binds saved IDs.

**Confirm all exact matches** previews links and count: unique normalized Sheet full name,
no source namesake, address conflict or rejection. **Undo all exact matches** reverts the batch.
Individual confirm, reject, Sheet search and undo still work. **Export reviewed links** preserves
earlier decisions. Keep exports private; rebuild via `contacts:csv --people-links <file>`.
Changed evidence fails closed. Updated views neither write Sheets nor promote shared activity.

`candidate-links.json` lists unmatched sent-to addresses. Headers, local parts
and domains suggest candidates, not names or links.

```powershell
npm run contacts:people-links -- --candidates "<preview>\candidate-links.json" --approve "1,3" --output "<new-people-links.json>"
```

Approvals pin contact/Gmail bytes; conflicts fail. Empty inputs show zero
**observed** people; absent sources don't. `--google-photos` follows the
[saved-bundle rules](contacts-sources.md#saved-google-photo-display) and
[privacy boundary](../privacy.md#separate-saved-google-photo-display-boundary).

## Chat recency, groups and the connections map

[`--muse`](../../src/contacts/links/messages-observations.ts) accepts saved partial,
unverified Messenger/Instagram recency, not content or corroboration. Group titles
are display-only; multi-recipient emails aren’t groups. Fetch-and-filter exposed
snippets/bodies: no metadata-only route is proven. The
[owner-approved exception](../privacy.md#bounded-processor-access-exception)
never permits saving preview content.

Accept `muse-reported-chat-recency` v1 or `muse-selected-sourceReply-evidence` v2.
V2 preserves operation/account/self-ID evidence, native/reported chat IDs,
snapshot/observation/capture times, exact window, nullable roles, sent/activity
times, cursor/more-before/read counts and remaining references. Reject extras;
save exact `muse-<source>.original.json` and manifest kind/version. Only explicit
owner-sent time feeds recency; native participant names/IDs are private evidence,
not automatic bindings/nodes. No per-message history is proven.

Undated chats sort last. One-to-one text requires one captured non-owner with
all numbers resolving to one contact. No guessed country codes, name joins or content.

### Connections presentation parity

The [pre-browser spec][before-spec] and [static panel][before-layout] predate
[browser adoption][adoption], not Graphiti. Status is against [audited main][main].

| ID | Baseline evidence | Required behavior | Status and implementation/test evidence |
| --- | --- | --- | --- |
| CP-01 | [Spec][before-spec], [layout][before-layout], [recency tests][before-rings] | Center owner. Band people and all conversations by civil days before each source snapshot: snapshot day, 1–6, 7–13, 14–29, 30+, or unknown. Require evidenced dates and zone where applicable; no role, volume, ID, clock or membership proxies. | [Banded threads][adapter]; occupied bands use gutter labels or a numbered fallback legend. **Show older contacts** counts the older and undated marks allowed by the source, business and hidden filters and saves its setting in this browser. Off by default, it hides those bands without reassigning them. Search and selection can temporarily show older entries without changing the setting. Group focus still shows members regardless of recency. **Data as of** shows snapshot dates and ages. Viewer time affects only the notice. |
| CP-02 | [Marks][before-layout], [fan][before-fan] | Circular portraits or initials; full names on targeting. | [Map tests][map-tests]. Archived group photo or up to four photo/initial tiles, excluding owner and preferring non-household members. |
| CP-03 | [Counts][before-roster], [interaction][before-fan] | Hover, focus, tap, keyboard or search fits the member ring and draws group-to-member connectors. | [Map tests][map-tests]. Plain resting counts; details and picker distinguish listed, linked, unlinked and unknown. Cap at 40 with accessible overflow; details list all available members. |
| CP-04 | [Glyphs][before-layout] | Accessible source icons for people and fan members, ordered like legend/details. | [Map tests][map-tests]. Picker labels include names, chat type or source, and activity dates, not IDs. |
| CP-05 | [Filters][before-filters] | Search/source/hide/business choices govern visibility; line toggles don't change nodes. Preserve exact/reviewed identity, photo bindings and source-qualified evidence. Solid direct, dashed unlinked, dotted group; membership implies no direct correspondence. | [Panel][panel], [filters][filters], [identity][identity]. Group focus dims unrelated marks, hides unrelated spokes, and mutes direct strokes to members without emphasizing their arrows. |
| CP-06 | [Pan][before-pan], [choices][before-filters] | Fit every eligible mark onscreen, including narrow views. Preserve pointer/touch/keyboard navigation. Keep selection/camera on unchanged layouts; refit only changed geometry or on request. Preserve compatible browser choices. | **Implemented** for [tested inputs][map-tests] and [saved choices][filters]. Retain [offline/hash-CSP][identity]. |
| CP-07 | [Queue tests][before-cards] | [Visible actions and durable, member-scoped decisions](#reach-out-queue). | **Owner-approved improvement:** [relative ages][ages], [direct controls][controls] (`8753df9df80a4fc68a275e0566f24a2b`), [tests][cards]. |
| CP-08 | [SQLite baseline][before-store] | No renderer cutoff for eligible marks; reach group-only people through groups. | **Eligibility, not regression:** [SQLite's 120-person direct cohort][cohort] predates adoption; Activity lists everyone. |
| CP-09 | [Painted initials][before-layout], [group tests][before-initials] | Without a group portrait, paint title/member initials or `?`, never date-band initials. Keep full accessible labels. | **Implemented:** [adapter initials][initials-adapter], [rendered titled, untitled and unknown marks][initials-test]. Generated titles and member captions exclude the owner. |

**Unspecified:** exact caption collision thresholds and fan page sizes.

Person details show one portrait, source badges, saved friendship tags and the
latest dated direct contact, or shared-chat activity if no dated direct contact
exists. Chats show relative dates, newest first, with undated chats at the end.
Group membership without member-date evidence does not date a person's chat.
Group members get **Back to group** only when opened from a group. Without a
saved time zone, known timestamps still show their UTC calendar day in details,
without changing recency rings. Date limitations are in the collapsed
**About this data** disclosure.
Contact methods and reach-out actions use exact saved identities. The header
appears before the chat list; selecting again cancels the previous detail fill.
Both pickers match parts of names, sources, emails and phone numbers, ignoring
case and accents. Phone searches ignore number formatting. **Same person as**
keeps the existing combine safeguards and **Separate again**.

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
[initials-adapter]: https://github.com/caltseng/heartbeat/blob/4ebce3200ec70d04073f04cead612bd269861342/src/contacts/preview/connection-network.ts#L56-L91
[initials-test]: https://github.com/caltseng/heartbeat/blob/4ebce3200ec70d04073f04cead612bd269861342/src/contacts/preview/connection-graph.test.ts#L868-L900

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

Chart, cards, Details, People and Link people use one portrait per merged person:
Sheet/Google Contacts first, then GroupMe, then other saved platform photos.
Different platform pictures intentionally collapse to one. Missing photos use
initials. Group fallbacks are numbered, even without a roster.

For `--photos`, use an exact Facebook ID or confirm ID-less Muse pairings:

```powershell
npm run contacts:photo-links -- --muse "<muse.private.json>" --photos "<profile-photos.json>" --output "<fresh-existing-external-directory>"
npm run contacts:photo-links -- --candidates "<dir>\photo-link-candidates.json" --approve "1,3" --output "<new photo-links.private.json>"
```

Pairing drift fails. Later rounds preserve earlier saves. `contacts:self-links`
hides approved owner slots or exact owner-name matches.
See [Facebook photo policy](../privacy.md#owner-requested-one-round-facebook-profile-pictures).

## People across chats and sources

Nodes are people, not chats. `contacts:people-links` proposes same-name ID-less
slots across chats and Gmail addresses bridged by one uniquely named contact; a
name twice in one chat is two people.

```powershell
npm run contacts:people-links -- --muse "<muse.private.json>" --gmail "<gmail-observations.json>" --contacts "<contacts.csv>" --self-links "<self-links.private.json>" --output "<fresh-existing-external-directory>"
```

`--same-name-people on` respects distinct names, same-chat participants, profiles,
confirmed people and conflicting reviewed photo pairings.
Chart hide/combine choices stay local until saved to a new rule file:

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --hide "<A;B>" --show "<C>" --same-as "<Other=Person;x@example.com=Person>" --not-same "<Other>" --output "<new self-links.private.json>"
```

Same-as rows join a chat name or Gmail address to a person even with the
same-name rule off; rows cannot chain, name the owner or use a separated name.
People-link and rule-file shapes: [`link-files.ts`](../../src/contacts/links/link-files.ts),
[`link-confirmation.ts`](../../src/contacts/links/link-confirmation.ts).

## Businesses

Source classifications, business rules, and confirmed choices
exclude businesses by default from triage, reach-out, Link people, People,
Activity person summaries, and Sheet-sync drafts. Drafts and skips are kept
locally. **Not a business** in **Businesses** restores eligibility.

**Probably businesses** explains suggestions. Confirm individually or in bulk;
unconfirmed suggestions never exclude anyone.
Decisions transfer locally by exact identity. CSV choices without unique
addresses are export-specific. Sync rechecks Sheet eligibility without writing
business status. Restoration verifies outstanding writes before retrying.

## Reach-out queue

Up to five: cadence (four direct days over three weeks per snapshot, median
≤30 days, elapsed ≥2× median and ≥14 days), reconnect (older direct chats or
tags), directory (saved method, no direct date within 30 days; ID/week rotation).
Exclude self, hidden, business, excluded and paused people. Shared activity
doesn't affect eligibility or direct counts. Directory-only follows the graph
on refresh; decisions preserve position.

Show per-member direct contact or labeled shared activity; **Contact dates**
lists source/date and known unavailable imports. Missing data doesn't imply no
contact. Show owned/shared methods (omit shared when narrowed). **Mark reached
out** pauses one month; Snooze week/month/quarter. SQLite requires member selection.
Aligned cards emphasize **Mark reached out**. Method icons match in Details and
People. Exclude sits beside Snooze; extra household Exclude buttons stack below.
Business, **Contact dates** and **Details** stay visible. Hover for full status.
Exclusions are reversible. Decisions announce and focus replacements; Undo
focuses restored cards. Reduced motion skips animation.

Save decisions outside the checkout and pass `--reach-out-decisions <file>` to
`contacts:csv`; save again after Undo/Return. SQLite requires synthetic transfer
import and rebuilt acknowledgement.

### Reach-out Details and business triage

**Details** keeps actions visible; lists members, methods, labels and tags.
**Mark as business** follows [chart precedence](#businesses) with exact Sheet
identity when available. Undo reverses only that choice. Failed saves leave
cards unchanged. No Sheet writes.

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

The legacy DTO and native v2 [metadata shapes](contacts-data-schema.md#is-message-level-history-saved)
are separate. Native enrichment merges by provider message ID; conflicting
thread/date/direction fails. Unknown direction or non-owner-confirmed accounts
stay in the saved evidence, not graph events. Sender addresses never establish
the owner; missing dates, gaps and exclusions do not prove absent history.