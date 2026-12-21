# Contacts offline preview

For `contacts:csv`, `contacts:refresh` and saved-file link review, follow the
[privacy boundary](../privacy.md) and [approved routes](contacts-manual-retrieval.md#per-source-routes).
Develop and review with synthetic fixtures.

## CSV preview and exits

```powershell
npm run contacts:csv -- --input "<owner-provided-contacts.csv>" --observations "<saved-ui-metadata.json>" [--observations "<later-batch.json>"]... --output "<fresh-existing-external-directory>"
```

Preview one saved batch before scaling; follow the [retrieval canary](contacts-manual-retrieval.md#capability-canary-bulk-retrieval-and-closeout).
[Atomic output and shapes](contacts-data-schema.md#saved-files-and-browser-state).
Exit **2** saves a partial preview; **1** publishes nothing. No truncation,
overwrite, network navigation, source writes or scheduling. Shared addresses
suggest, never merge. CSP hashes embedded script/CSS; footer dates import, not retrieval.

Repeated `--observations` preserve originals and lineage. Receipt-bound legacy
batches require one account/zone. Incremental account binding stays unknown.
Dedup needs matching run, as-of, observed route and scope; otherwise separate
snapshot-local IDs and disclose overlap. Earliest copy wins; conflicts become gaps.
Over 50 files (max 100), require finite `--messages-batch-budget`,
`--messages-thread-budget` and `--messages-observation-budget` for one consistent
incremental route/scope. Count raw files/threads/rows before dedup; keep per-batch
limits. Budgets confer no acquisition approval. Preserve `listActivityLabel`, gaps,
`requestedWindowMembership`, nullable `isSelf` and role evidence in projection
and/or originals. Reject unknown fields. `saveRecovery` permits only `state`
(`prepared`, `sent`, `confirmed`, `durable`), optional SHA-256 `outputDigest`
and optional nonnegative `retryIndex`. `supplementalInboxIndex` allows only
`capturedIds`/`capturedCount`. Unknown self-role yields no non-owner links or
sent events. Bodies, snippets, media and verified-coverage claims fail with a
distinct content/credential error. Incremental date/direction labels aren't
chronology; recency stays unknown. Keep legacy/incremental namespaces separate;
coverage remains partial/unknown. Legacy windows need one unordered exact copy
per validated candidate (conversation/message ID).

Below the main content, **About this data** links [Data sources](../import-data.md).
Each source shows one **Last updated** date (latest known save), without internal
notes. **Technical details** separates saves from coverage. Requested windows
prove neither retrieval nor completeness. CSV export time defaults unknown;
invalid instants fail.

**People** filters by source/tag, sorts by recency/name and omits blank
households. **Activity** groups one-to-one contact separately, by month/source.
Gmail includes known correspondents' replies; SQLite uses selected snapshots and
latest reviewed day. Distinguish inferred Messages dates from Muse timestamps.

## Selected Sheet identity source

`--sheet` overrides `--google-people`/`--input`; invalid snapshots never fall back.
Coverage: unknown. Preserve unknown columns as data, not identity evidence.
Reconfirm name-based edits against [stable IDs](contacts-data-schema.md#how-records-connect).

`--sheet-aliases`: complete, consistent reviewed legacy anchors only; no name
matches or source reads.

### Carrying forward Sheet identity reviews

Compare stable Contact IDs, ignoring tags. `--reviewed-sheet` pins baseline
fingerprint or legacy bytes. Keep supported approvals; drop unsupported links.
Never match names; reject newly duplicated reviewed-alias addresses. Data sources
explains changes; `contact-import.json` records affirmation. Reuse reviews without
empty Messages bindings. Preserve originals.

## Explicit Sheet dashboard refresh

[Sheet steps](../import-data.md#google-sheet): approve account, Sheet, cells,
budget and output. Signed-in `gwscli` reads only pinned `get_spreadsheet` schema
and selected grid values. No setup, writes, autoretry, fallback or printed output.
Drift/saturation fails. Narrow ranges are partial; non-atomic reads leave as-of
null. Exit **2**: partial; **1**: no build. Retry in a fresh directory.
[Bundle and receipts](contacts-data-schema.md#saved-files-and-browser-state).

### Owner-operated Google connection and bounded export

Official `gwscli` requires [bounded approval](contacts-manual-retrieval.md#per-source-routes).
Owner consents; no credential access or sign-in workarounds. Confirm auth
setup/logout/reset. Exports omit grids/comments; writes require direct approval,
read-back and reconciliation.

## Friendship tags

**Quick tag**: [shared drafts and Undo](contacts-identity-review.md#friendship-tags).
Hints never assign tags/faith. Cards show portraits, group chats,
related tags and Sheet status.

**Contact info** (Quick tag, side panel): Sheet emails/phones, postal under
**Address**; helper **Add**, undoable.

## Saved People identity source and per-build review

[`--google-people`](../../src/contacts/model/preview-identities.ts) reads saved
connections, not CSV. Bind only unique exact emails or international phones.
Never bind Messages IDs or group titles.

**Link people** ranks direct activity, then observed days; GroupMe uses saved IDs.
See [draft rules](contacts-identity-review.md#separate-offline-preview-candidate-review)
and [saved choices and the v3 upgrade](contacts-identity-review.md#saved-review-links-decisions).

`candidate-links.json` proposes unmatched sent-to addresses for review:

```powershell
npm run contacts:people-links -- --candidates "<preview>\candidate-links.json" --approve "1,3" --output "<new-people-links.json>"
```

CLI candidate approvals pin source bytes; distinguish zero observations from absent sources.
`--google-photos`: [bundle rules](contacts-sources.md#saved-google-photo-display)
and [privacy boundary](../privacy.md#separate-saved-google-photo-display-boundary).

## Chat recency, groups and the connections map

[`--muse`](../../src/contacts/links/messages-observations.ts) supplies unverified
Messenger/Instagram chat recency and group titles, not per-message history.
Group email counts toward last contact without becoming a group chat on the map.
The [owner exception](../privacy.md#bounded-processor-access-exception)
permits filtering exposed content, never saving it.

Accept `muse-reported-chat-recency` v1 or `muse-selected-sourceReply-evidence` v2.
V2 pins operation/account/self IDs, native/reported chat IDs, snapshot/observation/capture
times, exact window, nullable roles, sent/activity times and cursor/read/remaining evidence.
Reject extras; preserve `muse-<source>.original.json` and manifest kind/version.
Only explicit owner-sent times feed recency. Roster names/IDs aren't automatic bindings or nodes.
One-to-one text requires one observed peer whose numbers resolve to one contact, without name joins.

### Connections presentation parity

Baseline: [spec][before-spec], [panel][before-layout], [browser adoption][adoption], [audited main][main].

**Connections**: one date, **Sources**, search, source counts, **Filters** and shown count.
Camera controls above chart marks. Follow [shared icon button rules](../design/ui-language.md#components).
Show empty/inherited **Tags**, suggestions, shortcuts, household drafts, Undo and save approval.
**Done** finalizes one person; offer **Link to a saved contact** when available.

| ID | Baseline evidence | Required behavior | Status and implementation/test evidence |
| --- | --- | --- | --- |
| CP-01 | [Spec][before-spec], [layout][before-layout], [recency tests][before-rings] | Center owner. Day bands count back from the build day: 0, 1–6, 7–13, 14–29, 30+, unknown. Source freshness stays on Sources. | [Unnumbered ring/key labels][adapter]. **Show older contacts** counts older/undated marks; saved, off by default, no rebanding. Search/selection reveal older entries; group focus ignores member recency. |
| CP-02 | [Marks][before-layout], [fan][before-fan] | Circular portraits/initials; full names on targeting. | [Map tests][map-tests]. Group photo or four tiles at most; exclude owner, prefer non-household members. |
| CP-03 | [Counts][before-roster], [interaction][before-fan] | Hover/focus/select previews members without moving the camera. | [Map tests][map-tests]. Named groups are labeled on the plot or in its attached Group names strip when space is tight, with compact counts (`+` minimum, `?` unknown). Unnamed pills need ≥24 CSS px across, in view, clear of captions/badges. Zoom around group or pan into view. Hover/picker/details include unlinked counts. Details list members; ring fits 40 with accessible overflow. |
| CP-04 | [Glyphs][before-layout] | Accessible source icons for people and fan members, ordered like legend/details. Long pickers are searchable. | [Map tests][map-tests]. Hover and picker labels include names, chat type or source, and “Contacted” dates (or “Contact date unknown”), not IDs. |
| CP-05 | [Filters][before-filters] | Search/source/hide/business change visibility, not positions. Preserve reviewed identities, photos and provenance. | [Panel][panel], [filters][filters], [identity][identity]. Person focus highlights straight links to their groups and, when one-to-one lines are enabled, to You. No lines connect map marks to the label key below the chart. Group focus dims nonmembers and connects members. |
| CP-06 | [Pan][before-pan], [filters][before-filters] | Fit on request at any width; filters can refit. Edits and older-contact toggles preserve pan/zoom even if rings disappear. Deselecting clears only the inspector. Links reveal their targets. | [Pointer, touch and keyboard][map-tests], [saved filters][filters], [offline/hash-CSP][identity]. |
| CP-07 | [Queue tests][before-cards] | [Visible actions and durable, member-scoped decisions](#reach-out-queue). | **Owner-approved improvement:** [relative ages][ages], [direct controls][controls] (`8753df9df80a4fc68a275e0566f24a2b`), [tests][cards]. |
| CP-08 | [SQLite baseline][before-store] | No renderer cutoff for eligible marks; reach group-only people through groups. | **Eligibility, not regression:** [SQLite's 120-person direct cohort][cohort] predates adoption; Activity lists everyone. |
| CP-09 | [Painted initials][before-layout], [group tests][before-initials] | Without a group portrait, paint title/member initials or `?`, never date-band initials. Keep full accessible labels. | **Implemented:** [adapter initials][initials-adapter], [rendered titled, untitled and unknown marks][initials-test]. Generated titles and member captions exclude the owner. |

Names ellipsize; tooltips and picker retain full names and counts. For a person
named “Last, First”, use the given name on the map. Selection clearing is
announced without a visible status. Focus names sit above the plot.
Details name the chat or channel and match the map date. Unknown age doesn't hide dates.

**Last contacted** is the latest saved correspondence with each person across
one-to-one chats, every shared group chat on every platform, and group emails.
Undated chats don't establish a contact date.

Home, People, Connections and Reach out share this date. **Recently in touch**
ranks up to five saved people. Prefer member dates, then the latest chat date.
Rings count back from build day in the configured time zone. Snapshots show
source freshness; contact dates stop at build time. **Activity** remains one-to-one history.

Home, Connections, People and Tag share a wide aside or narrow sheet. People
show portrait, last contact, actions, tags and chats; groups show shared activity,
members and **Tag group**. Tag's inline editor restores focus. Home and People
draft locally for Tag. Chats sort newest first, undated last. Notes collapse,
UTC preserves rings, and selection cancels stale fills. **Same person as**
searches names, sources, email and phone. Confirm locally; **Not combined**
explains refusals. Reverse with **Undo** or **Separate again**.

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
Coverage checks slots. Shared dates count toward last contacted, not as direct activity.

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

Portrait priority: exact Google account, GroupMe member, then Facebook account
or confirmed pairing. Names, households and group photos don't assign portraits.
An obvious identity join retains portraits already tied to a joined source
account, unless the joined accounts have different portraits. The private
`contact-import.json` manifest reports person and portrait counts by activity ring.
A Gmail name match can add mail to an existing person without replacing their
source-backed portrait, including one tied to the same verified contact.
The new mailbox cannot supply a portrait, but can still make a Google photo
match ambiguous. A name rule that adds Gmail does not make unobserved saved
email aliases eligible for a portrait.
The build counts shared files or bytes and uses initials unless one pairing is
confirmed. **Wrong photo** follows the portrait account across rebuilds and
contact links, including the **Linked** section in Review links. **Undo** restores
it through the helper. Originals stay unchanged.
Windows builds add 96 and 192 px JPEG thumbnails.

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
join unique full names or [obvious variants](../../AGENTS.md#owner-rules) unless
blocked; **Joined automatically** offers **Not the same**.
`contacts:people-links` suggests same-name slots without IDs and shared contact addresses:

```powershell
npm run contacts:people-links -- --muse "<muse.private.json>" --gmail "<gmail-observations.json>" --contacts "<contacts.csv>" --self-links "<self-links.private.json>" --output "<fresh-existing-external-directory>"
```

Save a rule:

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --hide "<A;B>" --show "<C>" --same-as "<Other=Person;x@example.com=Person>" --not-same "<Other>" --output "<new self-links.private.json>"
```

Name rules and exported confirmations link across sources unless email, phone
or rejections conflict. Chats and dates follow; groups stay shared.
Confirmed links leave the queue and counts. Under **Linked**, **Unlink** marks a
link pending. Download reviewed links and rebuild to apply it; **Undo unlink** cancels.
Remove rules with `--not-same`.
Exact links survive. No chaining, owner names or separated names.
See [`link-files.ts`](../../src/contacts/links/link-files.ts) and
[`link-confirmation.ts`](../../src/contacts/links/link-confirmation.ts).

## Businesses

Exclude businesses everywhere by source classification, rules and confirmed
choices. Connections' **Show businesses** is an implementation gap, not an
exception. Drafts and skips stay local. **Businesses** → **Not a business**
corrects classification and restores eligibility.

**Probably businesses** explains suggestions; only individual or bulk
confirmations exclude. Choices transfer locally by exact identity; CSV choices
without unique addresses are export-specific. Sync rechecks Sheet eligibility
without writing business status. Restoration verifies writes before retrying.

## Reach-out queue

Home shows three suggestions, starting with someone you usually contact if any
are due, then a long-lost contact when available. **See all** separates people
you usually contact, long-lost contacts, and other suggestions. Connections
shows up to five suggestions before **See all**.

A usual rhythm needs four distinct one-to-one contact days spanning at least
three weeks in a saved conversation, with evidence from the past two years and
a median gap of at most 90 days. The reminder is due at twice that person's
usual gap, with a minimum of 14 days. Long-lost contacts have been out of touch
for about a year or more. One-to-one chats, small groups, and saved tags or
households count much more than a large shared group. People known only from
large groups without a saved tie are a fallback when there are no better
reconnection suggestions. Other suggestions can include contact at least 30
days ago, people with saved tags but no known date, and people with a saved
contact method (rotated by week).
Skip self, hidden, business, excluded and paused people. Group correspondence
counts toward contact recency without changing direct cadence counts. Household
suggestions and actions include only eligible people. Directory-only follows
graph refreshes; decisions preserve position.

A newer group date delays reminders by 14 days (up to
six members), seven (7–12), or zero (13+); this doesn't change snoozes.

Show [last contacted](#chat-recency-groups-and-the-connections-map), not a direct
date that is older than group correspondence. Cards explain a usual rhythm
or show the last saved contact date and conversation, without identity-matching
details. One method row per member;
shared methods require everyone.
**Reached out** pauses one month; Snooze offers 1 week, 1 month or 3 months. Both
default to all shown members. **More** offers member selection (preserved on
refresh), reversible exclusions, business marking, **Contact dates** (member
dates, sources, missing imports) and **Details**. Announce and focus replacements;
Undo restores focus. Respect reduced motion.

The helper autosaves owner choices, including Undo and Return to queue.
Home and Connections share save status; private copies outside the helper are read-only.

Standalone synthetic previews: **Sources → Reach-out backup → Download backup**.
Keep backups outside Git; restore with `contacts:csv --reach-out-decisions <file>`.
Download again after Undo or Return to queue.

### Reach-out Details and business triage

**Details** lists members, labels, tags and methods with People icons.
**Mark as business** follows [chart precedence](#businesses), using exact Sheet
identity when available. Undo reverses only that choice. Save failures preserve
cards. No Sheet writes.

## SQLite dashboard and decisions

Synthetic `contacts:store-dashboard -- publish` uses selected v2 cache, period and
zone. Activity avoids overlap; `--person` adds up to 20 dates. Household pauses
show changed targets without widening scope.

Use **Sources → Backup → Download backup**. Stage the file under store root, run `import-decisions --input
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