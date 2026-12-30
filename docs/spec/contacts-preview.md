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
A contact added since the baseline lost no reviewed evidence, so its links and
rejections stay unless another contact owns the address.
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
**Address**. On helper pages, **Add** is available when there is no email or
phone number, even when a postal address is saved. An Add that finds newer Sheet
values shows them in the panel and says whether the requested info is already
there. It does not overwrite a different edit or offer Undo for an unconfirmed
write. Confirmed writes can still be undone. If the helper restarts while the
form is open, refresh the page before retrying.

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

[`--muse`](../../src/contacts/links/messages-observations.ts) adds unverified chat
recency, not message history. Reject extras and preserve original files and
manifest kind/version. Meta accepts `muse-reported-chat-recency` v1 or
`muse-selected-sourceReply-evidence` v2 (operation/account/self/chat IDs, times,
window, roles and paging evidence); roster names/IDs don't bind Meta identities.
Meta's native sent-time field still requires explicit owner-sent evidence.

[Muse texts](contacts-manual-retrieval.md#google-messages-via-muse) use v1.
Exact phone outranks name; short codes stay unlinked and conflicting identities
stay separate. Match complete phone rosters; one number also needs a matching
title. Matched groups corroborate browser members and preserve decisions.
Anonymous slots need browser corroboration for exact counts; show conflicting
reported names. Compare instants, show local dates and retain per-phone gaps on
Sources. Either direction counts on its reported day, without cadence or message
counts. Group email counts without creating a chat.

### Connections presentation parity

History: [pre-Graphiti spec][before-spec] and [browser adoption][adoption].

**Connections**: one date, **Sources**, search, source counts, **Filters** and shown count.
Camera controls above chart marks. Follow [shared icon button rules](../design/ui-language.md#components).
Show empty/inherited **Tags**, suggestions, shortcuts, household drafts, Undo and save approval.
**Done** finalizes one person; offer **Link to a saved contact** when available.

| ID | Required behavior |
| --- | --- |
| CP-01 | Center the owner in unnumbered bands counting back from the build day: 0, 1–6, 7–13, 14–29, 30+, unknown. **Show older contacts** counts older/undated marks, is saved and off by default, and doesn't reband. Search and selection reveal older entries; group focus ignores member recency. Source freshness stays on Sources. |
| CP-02 | Circular portraits/initials; full names on targeting. Group photo or up to four tiles; exclude the owner and prefer non-household members. |
| CP-03 | Hover/focus/select previews members without moving the camera. Named groups use plot labels or the attached Group names strip, with compact counts (`+` minimum, `?` unknown). Unnamed pills must be at least 24 CSS px across, visible and clear of captions/badges. Zoom around the group or pan into view. Hover, picker and details include unlinked counts; details list members. The ring fits 40 with accessible overflow. |
| CP-04 | Accessible source icons for people and fan members match legend/details order. Long pickers are searchable. Hover/picker labels use names, chat type or source, and **Contacted** dates (or **Contact date unknown**), not IDs. |
| CP-05 | Search, source, group-chat, hide and business controls change visibility, not positions. Preserve reviewed identities, photos and provenance. Person focus links to groups and, if enabled, to You with straight lines; never to the label key. Group focus dims nonmembers and connects members. |
| CP-06 | Explicit Fit works at any width; filters can refit. Edits and older-contact toggles preserve camera even when rings disappear. Deselecting clears only the inspector; links reveal targets. Support pointer, touch and keyboard. |
| CP-07 | [Reach out](#reach-out-queue) has visible direct actions, relative ages and durable member-scoped decisions. |
| CP-08 | No renderer cutoff for eligible marks. Group-only people are reachable through groups. SQLite's 120-person direct cohort is an eligibility rule; Activity lists everyone. |
| CP-09 | Without a portrait, paint group title/member initials or `?`, never date-band initials; preserve full accessible labels. Generated titles and member captions exclude the owner. |
| CP-10 | A person whose label is only a phone number stays out of the chart, search, group member lists, Reach out, People and Home's **Recently in touch** until **Show unsaved numbers (N)** is on. N counts them; the choice is saved per browser, off by default and shared by those pages. Group member counts and group marks are unchanged, and a saved name ends the rule. |

Names ellipsize; tooltips and picker retain full names and counts. For a person
named “Last, First”, use the given name on the map. Selection clearing is
announced without a visible status. Focus names sit above the plot.
Details name the chat or channel and match the map date. Unknown age doesn't hide dates.

**Last contacted** uses dated one-to-one chats, shared chats across platforms,
and group email. Prefer member dates, then chat dates, through build time.
Home, People, Connections and Reach out agree. **Recently in touch** ranks five
saved people. Rings use the build day and configured zone. Snapshots show
source freshness. **Activity** remains one-to-one.

Home, Connections, People and Tag share a wide aside or narrow sheet. People
show portrait, last contact, actions, tags and chats; groups show shared activity,
members and **Tag group**. Tag's inline editor restores focus. Home and People
draft locally for Tag. Chats sort newest first, undated last. Notes collapse,
UTC preserves rings, and selection cancels stale fills. **Same person as**
searches names, sources, email and phone. Confirm locally; **Not combined**
explains refusals. Reverse with **Undo** or **Separate again**.

[before-spec]: https://github.com/caltseng/heartbeat/blob/c26ddbead78b081991c6624e2abd814af2c34b91/docs/spec/contacts-preview.md#chat-recency-groups-and-the-connections-map
[adoption]: https://github.com/caltseng/heartbeat/commit/fde6dc630f117771b8dfcec9d6216305a5e65f3e

### Reviewed Messages group members

All captured numbers per slot must match one unclaimed Sheet contact, even
without directory verification or a known self-role. Exclude owner numbers
and aliases. Name-only Details slots need a known non-owner role.
Guarded joins prefer captured names. Unresolved slots have private reasons.
Reviewed pins require matching slot evidence and Sheet IDs; conflicts fail.

Use comma-separated titles only when all labels have phone, Sheet or owner
evidence, no roster or conflicting capture, and any saved count agrees.
Leave namesakes unlinked; partial counts show `N+`. Not the same rejects only
the title name slot in the displayed chat.
Title links prove neither captured-slot coverage nor past membership.
The chat date counts as shared contact.

[Binding shape](../../src/contacts/links/messages-member-links.ts).

1. Build with `--sheet` and `--observations` for `messages-member-candidates.json`.
2. Bind slots:

```powershell
npm run contacts:messages-members -- --candidates "<preview>\messages-member-candidates.json" --bind "2=<Contact ID>;5=<Contact ID>" --output "<new member-links.json>"
```

3. Rebuild with `--messages-member-links`.

### Reviewed Messages direct identities

A private Details-name sidecar (`--messages-identities`) must match the run and
numberless direct slot. Details names never title, date or automatically link
chats. Bind with `contacts:messages-members`. Reject owner slots, groups, changed
evidence or conflicting exact phones; exact numbers take precedence.

Sidecar shape: [`messages-participant-identities.ts`](../../src/contacts/links/messages-participant-identities.ts).

## Profile photos and owner links

Portrait priority: exact Google account, GroupMe member, then Facebook account
or approved pairing. Names, households and group photos don't assign portraits.
Joins preserve account portraits unless they disagree. Gmail name matches add
mail, not portraits or eligibility for unobserved aliases, and can make Google
photo matches ambiguous. Shared files or bytes yield initials unless one pairing
is approved. **Wrong photo** follows the portrait account across rebuilds and
contact links; **Undo** restores it. Originals stay unchanged. Windows builds
add 96 and 192 px JPEG thumbnails. `contact-import.json` counts people and
portraits by activity ring.

For `--photos`, use an exact Facebook ID or confirm ID-less Muse pairings:

```powershell
npm run contacts:photo-links -- --muse "<muse.private.json>" --photos "<profile-photos.json>" --output "<fresh-existing-external-directory>"
npm run contacts:photo-links -- --candidates "<dir>\photo-link-candidates.json" --approve "1,3" --output "<new photo-links.private.json>"
```

Within each source chat, approvals follow reported ID or unique exact name, not
position. An approved portrait can bridge unambiguous account aliases across
chats. Unmatched approvals remain saved; see **Review links**. Conflicts fail
the build. When a unique match gains an ID, reuse the derived
`photo-links*.stable.json` or `self-links.stable.json` on refresh to survive
renames. `contacts:self-links` also supports exact owner-name rules.
See [Facebook photo policy](../privacy.md#owner-requested-one-round-facebook-profile-pictures).

## People across chats and sources

[Every build](contacts-identity-review.md#separate-offline-preview-candidate-review)
compares label-free names, obvious variants, Sheet Name details and normalized
addresses across saved sources. Joined people use Sheet names without changing
explicit chat titles. **Joined automatically** offers **Not the same**;
**Merge rows** lists possible Sheet duplicates by Contact ID. A Sheet row's
primary name, and its curated nicknames, outrank another row's Name details
alias: when exactly one row has the name as its primary name, people join that
row and the alias row is offered under **Merge rows**. A person already matched
to the alias row by exact email or phone stays with it. An alias unique to one
row with no primary-name row joins that row. Two rows with the same primary
name keep people apart; so do rows sharing only an alias, unless the person
matches one row by exact email or phone and the other row's saved email or
phone conflicts with it.

To link a social account, add the username as a `Name` entry in that contact's
**Name details**, for example `{"Name":"@fixture.peer_19"}`. Use one handle per
entry. The `@` and letter case do not matter; punctuation does. This matches
only a saved Instagram, Messenger, or GroupMe account username or handle, never
a display name, part of a name, or an account ID. A handle can add an unlinked
account but cannot move or remove an existing contact link. Accounts without a reviewable
identity or usable activity, and accounts with conflicting saved handles, stay
unlinked. The link appears under
**Joined automatically**, where **Not the same** reverses that match without
removing a separate exact-name match for the same contact. If two rows claim
the same handle, neither claim applies; **Review links → Merge rows** shows
the conflict. Remove the handle from the wrong row if the rows are different people.

Instagram shows an account without a display name by its username. A username
takes the one display name saved for the same account: by account ID in another
thread, by a native one-to-one folder named for that username, or from a group
titled with two names ("A and B Surname", "A Surname and B Surname" or
"A Surname and B") whose only other members are two usernames that each fit
exactly one of the names. A trailing surname belongs to the name it follows; a
given name alone identifies its member without naming it, unless that member's
username carries the other surname. Differing display names leave the username
shown. A username still shown joins exactly one Sheet row automatically, under
**Joined automatically** with **Not the same**, when it
spells that row's name or saved alias (first and last name, a nickname or
3+ letter prefix with the last name, or first initial and last name) or equals
a saved email's local part. A last name alone never matches. Several matching
rows, namesake rows or a guard leave it as a **Review links** choice, as does a
distinctive first name (4+ letters) in the username that no other Sheet row
has. A Review links choice saved for a username before it took its display name
still applies to that username's entries after they join the person's other
entries, once the current build or the
[retained original inputs](contacts-identity-review.md#saved-review-links-decisions)
verify those accounts. A replacement username never inherits the choice.
Builds report counts only for these usernames.

```powershell
npm run contacts:people-links -- --muse "<muse.private.json>" --gmail "<gmail-observations.json>" --contacts "<contacts.csv>" --self-links "<self-links.private.json>" --output "<fresh-existing-external-directory>"
```

Save or remove (`--not-same`) a rule:

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --hide "<A;B>" --show "<C>" --same-as "<Other=Person;x@example.com=Person>" --not-same "<Other>" --output "<new self-links.private.json>"
```

Rules and confirmations preserve exact links and shared groups. Conflicts,
owner names, chaining and separations block links. **Unlink** queues removal;
**Undo unlink** cancels before rebuilding.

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

Home (up to three cards) starts with a due regular, then a long-lost tie.
**See all** opens **Reach out**: up to 18 ranked suggestions across both kinds.
**Show more** appends batches without moving existing cards.

Cadence: four distinct direct days over ≥3 weeks within two years, median ≤90
days. Due: ≥2× median and ≥14 days. Long-lost: ≥365 days. Direct chats, small
groups, tags, and households outrank large-group-only ties, used as fallback.
Other suggestions need ≥30 days since saved contact; a tag or method alone
doesn't qualify. Undated contacts stay in People.
Skip self, hidden, business, excluded and paused people. Show eligible household
members only; shared methods require everyone. Partial legacy households use individual cards.

Cards show cadence and [last contact](#chat-recency-groups-and-the-connections-map)
without match details. Groups count toward recency, not cadence, delaying suggestions
14 days (≤6 members), seven (7–12), zero (13+).
**Reached out** pauses one month; **Snooze** offers one week, one month or three months.
**More** scopes household actions, excludes, marks businesses, and shows details.
Cross-fade replacements in place; focus the first action without scrolling.
Collapse only trailing vacancies. Undo restores slot and focus. Announce changes
and respect reduced motion.

The helper autosaves choices with shared status; other private copies are read-only.
Synthetic backups: **Sources → Reach-out backup → Download backup**; restore via
`contacts:csv --reach-out-decisions <file>`. Keep backups outside Git.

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