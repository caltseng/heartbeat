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

After the main content, **About this data** links [Data sources](../import-data.md).
Show each source's latest known save as its single **Last updated** date,
without internal notes. **Technical details** separates individual saves from
coverage; requested periods prove neither retrieval nor completeness.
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

Follow the [Sheet steps](../import-data.md#google-sheet).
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
Hints never assign tags or faith.
Cards add portrait, contacts, group chats, related tags and Sheet status.

## Saved People identity source and per-build review

[`--google-people`](../../src/contacts/model/preview-identities.ts) reads saved
connections, not CSV. Only unique exact emails or international phones name
participants, never Messages IDs or group titles.

**Link people** ranks direct activity, then observed days. GroupMe uses saved IDs.
[Review rules](contacts-identity-review.md#separate-offline-preview-candidate-review)
govern drafts. Revert batches with **Undo all exact matches**. Export privately
and rebuild with `contacts:csv --people-links <file>`. Stale evidence fails;
exports retain earlier decisions without writing Sheets.

`candidate-links.json` proposes unmatched sent-to addresses for review:

```powershell
npm run contacts:people-links -- --candidates "<preview>\candidate-links.json" --approve "1,3" --output "<new-people-links.json>"
```

Approvals pin source bytes. Zero observations differ from absent sources.
`--google-photos` follows [bundle rules](contacts-sources.md#saved-google-photo-display) and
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

One-to-one text requires one captured non-owner whose numbers resolve to one
contact. No name joins or content.

### Connections presentation parity

Baseline: [spec][before-spec], [panel][before-layout], [browser adoption][adoption], [audited main][main].

**Your connections**: one date, **Data sources** link. Wrapping toolbar: search,
source icons with counts, **Filters**, and the number shown. Zoom and fit overlay
the chart. Sidebar: recency or details.
Business counts agree.

Use icon-only buttons with tooltips and accessible names for actions with
standard icons (zoom, fit, close, edit, delete, snooze, more actions, contact
methods). Reserve text for primary actions or when no clear icon exists.

Always show **Tags**, including empty and inherited states. Inline editing
shares Triage's suggestions, shortcuts, household drafts, Undo and save
approval. **Done** finalizes only the selected person. Confirm unlinked
people through **Link to a saved contact** when available.

| ID | Baseline evidence | Required behavior | Status and implementation/test evidence |
| --- | --- | --- | --- |
| CP-01 | [Spec][before-spec], [layout][before-layout], [recency tests][before-rings] | Center owner. Band people and conversations by evidenced civil days before each source snapshot: 0, 1–6, 7–13, 14–29, 30+, unknown. Use applicable zones; no role, volume, ID, clock or membership proxies. | Use the same plain date labels on the map, in the fallback legend and in **People by last activity** ([adapter][adapter]); do not number the rings. **Show older contacts** counts older/undated marks after other filters, defaults off, saves locally across files, hides without rebanding. Search/selection temporarily reveal older entries; group focus ignores member recency. |
| CP-02 | [Marks][before-layout], [fan][before-fan] | Circular portraits or initials; full names on targeting. | [Map tests][map-tests]. Archived group photo or up to four photo/initial tiles, excluding owner and preferring non-household members. |
| CP-03 | [Counts][before-roster], [interaction][before-fan] | Pause over, focus or select a group to preview its member ring and connectors without moving the chart. | [Map tests][map-tests]. Plain resting counts; details and picker distinguish listed, linked, unlinked and unknown. Cap at 40 with accessible overflow; details list all available members. |
| CP-04 | [Glyphs][before-layout] | Accessible source icons for people and fan members, ordered like legend/details. Long pickers are searchable. | [Map tests][map-tests]. Picker labels include names, chat type or source, and activity dates, not IDs. |
| CP-05 | [Filters][before-filters] | Search/source/hide/business choices govern visibility. Preserve exact/reviewed identity, photo bindings and source-qualified evidence. No lines from You at rest; hover, focus or selection shows one faint line to a one-to-one person. Toggling moves nothing. Membership implies no direct correspondence. | [Panel][panel], [filters][filters], [identity][identity]. Chats get no line to You; group focus dims unrelated marks and draws group-to-member connectors. |
| CP-06 | [Pan][before-pan], [filters][before-filters] | Fit on request, including narrow views; filters can refit. Edits and older-contact toggles preserve pan and zoom, even when rings disappear. Removing the selection clears only the inspector. Explicit links reveal their targets. | [Pointer, touch and keyboard][map-tests], [saved filters][filters], [offline/hash-CSP][identity]. |
| CP-07 | [Queue tests][before-cards] | [Visible actions and durable, member-scoped decisions](#reach-out-queue). | **Owner-approved improvement:** [relative ages][ages], [direct controls][controls] (`8753df9df80a4fc68a275e0566f24a2b`), [tests][cards]. |
| CP-08 | [SQLite baseline][before-store] | No renderer cutoff for eligible marks; reach group-only people through groups. | **Eligibility, not regression:** [SQLite's 120-person direct cohort][cohort] predates adoption; Activity lists everyone. |
| CP-09 | [Painted initials][before-layout], [group tests][before-initials] | Without a group portrait, paint title/member initials or `?`, never date-band initials. Keep full accessible labels. | **Implemented:** [adapter initials][initials-adapter], [rendered titled, untitled and unknown marks][initials-test]. Generated titles and member captions exclude the owner. |

**Unspecified:** caption collision thresholds and fan page sizes.

Home, Connections, People and Tag use the same details panel. It is an aside
on wide screens and a sheet on smaller screens. The panel shows a portrait,
name, last contact, eligible contact actions, tags, and chats. Group details
show last group activity and listed members instead of counting group chats as
direct contact. **Tag group** uses the existing group review when eligible.
Home and People keep tag edits as local drafts for review in Tag. The chart
continues to show chats newest first, undated last, with collapsed data notes.
UTC fallback preserves rings; selection cancels stale fills.
**Same person as** searches names, sources, emails, phones. Confirm a local
Sheet link; **Not combined** explains why not. Undo with **Undo** or **Separate again**.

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

All numbers must resolve to one saved contact no other participant matches.
Reviewed bindings pin a Sheet Contact ID to slot evidence; stale or conflicting pins fail.
Guarded full-name joins prefer observed matches over saved-name fallbacks.
Hide owner roster aliases and numbers; retain verified non-owner Details namesakes.
Coverage checks slots. Reach out shows shared dates, not direct activity.

[Binding shape](../../src/contacts/links/messages-member-links.ts).

1. Build with `--sheet` and `--observations` for `messages-member-candidates.json`.
2. Bind slots:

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

Merged people show one portrait: Sheet/Google Contacts, then GroupMe, then
other saved photos. Fallbacks are initials or numbered group badges.

For `--photos`, use an exact Facebook ID or confirm ID-less Muse pairings:

```powershell
npm run contacts:photo-links -- --muse "<muse.private.json>" --photos "<profile-photos.json>" --output "<fresh-existing-external-directory>"
npm run contacts:photo-links -- --candidates "<dir>\photo-link-candidates.json" --approve "1,3" --output "<new photo-links.private.json>"
```

Pairing drift fails; later rounds preserve approvals. `contacts:self-links`
hides approved owner slots or exact owner-name matches.
See [Facebook photo policy](../privacy.md#owner-requested-one-round-facebook-profile-pictures).

## People across chats and sources

[Cross-source checks](contacts-identity-review.md#separate-offline-preview-candidate-review)
join unique full names barring conflicts or exceptions.
`contacts:people-links` suggests same-name slots without IDs and shared contact addresses:

```powershell
npm run contacts:people-links -- --muse "<muse.private.json>" --gmail "<gmail-observations.json>" --contacts "<contacts.csv>" --self-links "<self-links.private.json>" --output "<fresh-existing-external-directory>"
```

Save a rule:

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --hide "<A;B>" --show "<C>" --same-as "<Other=Person;x@example.com=Person>" --not-same "<Other>" --output "<new self-links.private.json>"
```

A name rule or exported **Link people** confirmation joins both names to one Sheet
contact across sources barring email, phone or rejection conflicts.
Chats, dates, photos and sources follow; groups stay
shared. Remove a rule with `--not-same`, or export **Not this person** and rebuild.
Exact links survive. No chaining, owner names or separated names.
See [`link-files.ts`](../../src/contacts/links/link-files.ts) and
[`link-confirmation.ts`](../../src/contacts/links/link-confirmation.ts).

## Businesses

Exclude businesses everywhere using source classifications, business rules and
confirmed choices. Connections' **Show businesses** toggle is an implementation
gap, not an exception. Drafts and skips stay local. **Not a business** in
**Businesses** corrects classification and restores eligibility.

**Probably businesses** explains suggestions. Confirm individually or in bulk;
unconfirmed suggestions never exclude anyone.
Decisions transfer locally by exact identity. CSV choices without unique
addresses are export-specific. Sync rechecks Sheet eligibility without writing
business status. Restoration verifies outstanding writes before retrying.

## Reach-out queue

Up to five: cadence (four direct days over three weeks per snapshot, median
≤30 days, elapsed ≥2× median and ≥14 days), reconnect (older direct chats or
tags), directory (saved method, no direct date within 30 days; ID/week rotation).
Skip self, hidden, business, excluded and paused people. Group activity changes
neither eligibility nor direct counts. Directory-only follows graph refreshes;
decisions preserve position.

Summarize latest direct contact, otherwise latest group activity. Missing history
is unknown. One method row per member; shared methods require everyone.
**Reached out** pauses one month; Snooze offers 1 week, 1 month or 3 months.
Both default to everyone shown. **More** holds member selection (refresh preserves
scope), reversible exclusions, business marking, **Contact dates** (per-member
dates, sources, missing imports) and **Details**. Announce and focus replacements;
Undo restores focus. Respect reduced motion.

Pending decisions reveal **Save reach-outs** in the header. Save outside the
checkout; pass `--reach-out-decisions <file>` to `contacts:csv`. Resave after Undo/Return.
SQLite requires synthetic transfer import and rebuild.

### Reach-out Details and business triage

**Details** lists members, labels, tags and methods with People icons.
**Mark as business** uses [chart precedence](#businesses) and exact Sheet identity
when available. Undo reverses only that choice. Failed saves leave cards intact.
No Sheet writes.

## SQLite dashboard and decisions

Synthetic `contacts:store-dashboard -- publish` uses selected v2 cache, period and
zone. Activity avoids overlap; `--person` adds up to 20 dates. Household pauses
show changed targets without widening scope.

Stage **Browser decision transfer** under store root, run `import-decisions --input
<file>` and republish to acknowledge. Download alone isn't durable.
Legacy transfer requires `--legacy-snapshot`/`--legacy-digest`, `--reviewed-legacy-tab`
for old titles and `--reviewed-graph-tag` for chart choices. Exclude/Restore transfer
apart from pauses by exact reviewed ID. Export pending exclusions from their preview.
`export-decisions --digest <digest> --id <id>` registers recovery.

## Gmail people and header names

`--gmail` shows only sent-to, non-owner recipients. One recipient is direct.
Unnamed addresses take their [Google name](contacts-sources.md#gmail-names) after
Contacts names, for the [guarded full-name rule](contacts-identity-review.md)
only; otherwise pages mark the address **No name yet**. Unnamed role or bulk
senders are `automated` businesses.

The legacy DTO and native v2 [metadata shapes](contacts-data-schema.md#is-message-level-history-saved)
are separate. Native enrichment merges by provider message ID; conflicting
thread/date/direction fails. Unknown direction or non-owner-confirmed accounts
stay in the saved evidence, not graph events. Sender addresses never establish
the owner; missing dates, gaps and exclusions do not prove absent history.