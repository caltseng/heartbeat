# Heartbeat source adapters (CONTACTS-011–020)

One section per source, holding only source-specific invariants; shapes, scopes,
limits and constants live in adapter `.ts` files with `.test.ts` examples.
Commands are in the [architecture](../architecture.md#commands).

## Shared rules

The [shared operating rules](contacts-technical-spec.md#shared-operating-rules),
handoff contract, CLI exits and
[storage/recovery](contacts-technical-spec.md#storage-atomicity-and-recovery)
apply to every adapter, plus:

- Every adapter is **synthetic only**: no HTTP/OAuth/credential loader, account,
  device, browser, pairing, bridge, source write, sending or scheduler. Private
  requests fail `private_collection_disabled`/exit 1 before native reads, locks
  or output resolution. Real processing needs the
  [importer gate](../privacy.md#existing-importer-enforcement-synthetic-only), a
  separately reviewed transport/content boundary and per-run approval.
  [Manual V0](contacts-manual-retrieval.md) lifts none of these guards.
- Native payloads, content, display names, tokens and paths never enter
  handoffs, IDs, logs or CLI output; diagnostics are sanitized codes/ordinals.
- Bundle outputs are fresh and immutable, published together from exclusive
  same-parent staging (`.converter-staging-*` is never committed acquisition).
  Ignored `.private\contacts` or external synthetic output is not approved real
  storage. Import only the emitted handoff through `contacts:collect` with a
  matching source/account/connector, never native checkpoints.
- Coverage is partial or unknown unless stated below; file/cursor exhaustion,
  min/max times, export dates and counts never prove complete history or zero
  activity. Valid converter bundles, even empty, exit **2**.
- Native page/sync/list tokens are never importer cursors. Failed pages never
  advance checkpoints; retries repeat the failed page and deduplicate IDs.
- No name, address, time, body or household heuristic creates identity, thread
  or event equivalence. Archive/snapshot bindings below are native hard gates
  that [overlap review](contacts-technical-spec.md#revisions-mutations-and-overlap-review)
  does not lift; never rename accounts or reset stores to evade them.

## Critical-field coverage gate

`contact-import.json` compares raw and charted names, dates, participants and photos.
Non-photo losses beyond floor(0.5%) fail `critical_field_dropped` unless excluded
with `--exclude-critical-field <source>:<field>`. Chats or people shown older than
their newest raw date fail `latest_activity_stale`. Unexplained
[duplicate people](contacts-identity-review.md#separate-offline-preview-candidate-review)
always fail; details stay local in `duplicate-coverage.failed.json`.

## Google identities (011/012)

People `people.connections.list`, connector `google-people-connections-v1`,
[`google.ts`](../../src/contacts/sources/google.ts). Read-only contacts scope with
contact sources only; no profile/directory/Other Contacts/search expansion.
The [owner-provided CSV preview](contacts-preview.md) does not enable it;
vCard/Takeout are unsupported; search is no snapshot.

- `resourceName` is the provider identity ID, not a canonical person; the
  account is externally reviewed, never derived from a name or token.
- Multiple names without a primary stay unknown; emails/phones keep exact
  evidence with no country, self or name inference; self IDs default empty.
  Notes, photos, birthdays, addresses, groups, relationships and organizations
  are never requested. A per-field value cap forces partial coverage.
- Contact presence, updates and tombstones never generate events; handoff
  threads/memberships/events stay empty.
- State binds account/class/connector/parameters/selfIds; mismatch needs a fresh
  output. Persist `nextSyncToken` only after every page validates and publishes;
  restart from the last **complete** generation. Seven-day sync age or 410
  `EXPIRED_SYNC_TOKEN` requires a full sync; 401/403 is `requires_setup`.
- Changed profiles, links, tombstones and complete-snapshot absences go to a
  private pending ledger, **not auto-applied to CONTACTS-021**; later
  omission never clears it. Each cycle writes an immutable handoff, then
  atomically replaces `google-acquisition.json`; failures keep the last-good
  generation; orphan handoffs stay. A checkpoint is
  staged evidence, not an imported revision.
- A complete validated traversal may report a complete current contact-only
  identity snapshot with null temporal bounds, not activity, deleted contacts
  or other accounts. Exit **0** only then.

### Saved Google photo display

`contacts:csv --google-photos` reads a saved People API photo bundle offline.
Owner-run retrieval needs separate account, address/photo fields, budget and
external-output approval and doesn't enable 012.

- Validate sibling `google-photo-<sha256>` rasters for containment, digest,
  size and signature, not authenticity. Ignore defaults. Ambiguous preferred
  photos don't fall back within Google.
- A saver may use only observed HTTPS `*.googleusercontent.com` URLs without
  cookies/credentials, with bounded time/size and allowlisted redirects. Each
  new retrieval saves `retrievedAt`; omitted values stay unknown, never inferred.
- Unique exact email/phone from the same connection only; CONTACT beats PROFILE.
  No name, image, face, country-code or Gmail alias inference. Shared/conflicting
  targets and anonymous text threads stay unattached; photos never merge people.
- Manifests, metadata and images stay private, outside Git, PRs, CI and
  [agent-app artifact stores](../privacy.md#agent-app-artifact-stores).

## Email metadata (013/014)

Gmail API `gmail.metadata`, connector `gmail-metadata-v1`,
[`email.ts`](../../src/contacts/sources/email.ts). Non-Gmail accounts are
unsupported; pick no other provider. Metadata policy authorizes
no MBOX/content, broader scopes or browser reuse.

- `messages.list` cannot take `q` under this scope: filter sent time locally;
  never stop at old dates. Drafts are excluded; spam/trash are listed.
- Unexpected fields, subjects/snippets/bodies/MIME, malformed senders or
  unsupported Date forms fail the **entire page**, which stays pending until
  input repair or reviewed parser extension.
- One account/message ID is one event with all recipient roles. Thread IDs are
  not rosters; RFC Message-ID is not a cross-account key; never substitute
  `internalDate` or import time for sent time.
- Self addresses are explicit; hidden BCC and absent headers stay unknown.
  Thread kind defaults to unknown; direct needs reviewed complete-roster
  evidence. List/precedence headers mean bulk, Auto-Submitted means automated;
  interpersonal needs explicit `interpersonalIds`, never labels.
- Resume binds policy/period/self/review/page size; only `maxPages` may change.
  Invalid continuation sets `resyncRequired`: rescan without `previous`.
  401/403 before observations is `requires_setup`.
- Always **partial**, exit 2 or 1, never 0. History sync, deletion and label
  reconciliation need separate review with CONTACTS-021/032; label changes are
  never messages.

### Official `gwscli` metadata retrieval

Separately authorized:
[`contacts:gmail-gwscli`](../../src/contacts/sources/gmail-gwscli.ts). gwscli
1.0.6 has no `payload.headers` and rejects `--fields`. It searches people mail
only, with `gmail search_threads --query "<query>" --pageSize 50 --view
THREAD_VIEW_METADATA_ONLY` (participants and dates of up to five messages per
thread; the default view adds subjects/snippets), following cursors. Every query
spans the approved window and ends with the exclusions:

- Sent: `{in:sent from:me} after:YYYY/MM/DD before:YYYY/MM/DD -category:promotions -category:social -category:updates -category:forums -in:spam -in:trash`
- Contacts (from `--sheet`, businesses and the owner excluded): `{from:a to:a from:b to:b …} after:… before:… <same exclusions>`,
  addresses batched so each query stays within 1000 characters. Contacts
  added later get new batches; finished searches are never repeated.

Contact searches run first, then the sent search. Results come newest first, so
the first thread showing an address is that person's newest: only those threads
get `gmail get_thread --messageFormat METADATA_ONLY` (never `PLAIN_TEXT`), one
read per person. Contact searches resolve their own addresses and stop once all
are seen; the sent search resolves everyone not on the Sheet and pages to the
end. A summary of a longer thread can hide the address it matched for, so such a
thread is read unless visible people already justify it, and its full
participants are resolved from the read. Threads already read in the run chain
or held by a `--saved-gmail` copy are not read again unless search shows a newer
in-window, non-draft message; saved participants stand in for a read. Earlier date-only month ledgers keep their saved reads but
are never searched again; their threads are read only if a people search plans
them. Other found threads are skipped by design, not gaps.

Known limitation: search orders threads by latest activity, so when a person's
message in the first listed thread is older than their message in a later thread
(the first thread has newer activity from others), the older thread is read and
the later one is not; that person's latest date can be up to one thread stale.

Subjects, snippets or bodies stop the run unsaved; other responses save verbatim.
`gmail-gwscli-metadata.json` records account, window, searches, cursors, threads
and digests; provenance describes contact queries without copying addresses.
Retry failed searches twice; stop after two consecutive failed searches. Reruns
share their folder's call/time budget. The closing report gives threads found
per query type (contacts, sent, earlier date-only), contacts covered and not
found out of Sheet addresses, the full people plan (one read per people thread
found) against newest threads read or already saved, reads saved versus that
plan and versus reading every thread found, and minimum further runs.

With separate approval, `--seed-from` continues a stopped run in an empty sibling
folder for the same account/window. Keep earlier folders unchanged: continuations
verify saved search/thread responses, link ledgers by digest and save only new
discoveries and expansion changes. Merges reject missing or changed predecessors.
Exit 2 lists unfinished searches and unread newest threads. Unreadable threads
remain gaps; after two failures, continuations retry them after other planned
reads and pending searches. A cursorless full page is capped; never retry
`omittedContent`, including via MBOX, Muse, broader APIs or other accounts.

Pass those files, or their parent folder, as repeatable `--gmail`: digests are
verified; IDs, `date` (never `internalDate`), labels, sender and To/Cc/Bcc are
read. Runs merge by message ID, keeping older messages; losing threads, names or
latest date versus any run, `--gmail-previous` build or published
`gmail-coverage.json` (refresh reads it) fails unless `--gmail-remove`. `SENT` or the account as sender means sent;
other senders, received. Drafts and out-of-window messages are exclusions;
subject, snippet or body fields fail the import.

### Gmail names

Native v2 reads keep each From/To/Cc `"Name" <address>` as `headerNames`; gwscli
runs read `addressDisplayNames` (object or list) with provenance `gwscli parsed
RFC 5322 header names`, never rebuilding headers; entries for addresses not on
the message are dropped and counted. The latest human name wins. Google
Contacts names (`gwscli people search_contacts`)
in a private `--gmail-names` file (`gmail-address-names`) win. A
signed-out Contacts scope is a gap: run
`gwscli auth login people search_contacts` once.

## Text messages (015/016)

### Google Messages Web metadata

[Owner-operated Messages Web](contacts-manual-retrieval.md) is primary. Saved
batches import offline in the capture zone. A date label gives the day and
optional clock; a shown weekday must agree. Year-less `Mon D` or weekday is
the latest match on or before the observation; a time alone is that day. A list
label (`N min`, time, weekday, `Mon D[, YYYY]`) resolves likewise against its
conversation's `observedAt`; a newer list day is the chat's latest activity,
direction unknown, never a message. Outgoing flags give direction. Phones
compare as E.164 (10 digits assume `+1`); a unique Sheet match precedes opt-in,
conflict-free name matches. Group rosters are not direct activity. The private
handoff counts dated, list-dated, phone-matched, name-matched and unmatched
conversations, flagging missing participants.

### Optional Android archive

[`synctech-xml-metadata-v1`](../../src/contacts/sources/text-xml.ts) pins the
producer comment and accepts only uncompressed UTF-8 SyncTech SMS/MMS XML.
Format selection authorizes no device, SIM, backup or body access; other
formats need separate profiles.
Epoch milliseconds and agreeing type/msg_box give date and direction;
`date_sent` never substitutes. Only explicit SIM mapping identifies self.
DTDs, namespaces, unsupported entities and contradictory evidence fail closed.
Drafts, outbox records, failures and notifications are counted exclusions. Pre-exclusion
ordinals distinguish records; unsupported thread IDs never imply direct chat.
Each group MMS is one message. First valid commit pins profile, archive ref
and digests in `collection.json.textArchives`; changes fail
`snapshot_conflict`; pre-existing unbound events block binding.

## Messenger (017/018)

The [legacy inbox adapter](../../src/contacts/sources/messenger.ts) requires
digest-pinned shards and reviewed slots; mixed snapshots/connectors fail
`snapshot_conflict`. Failed shards yield no records.

### Candidate native Meta ZIPs

[`importNativeMeta`](../../src/contacts/sources/native-meta.ts) requires synthetic
stores, platform-bound accounts and digest-pinned ZIPs. Encrypted Messenger uses
camelCase and root `<thread>_N.json`. Instagram uses snake_case and
`messages/inbox/<thread>/message_N.json` (optional `your_instagram_activity/`).
`facebook-accounts-center-v1` shares Instagram's parser and models
`your_facebook_activity/messages/<folder>/<thread>/message_N.json`: `inbox`,
`archived_threads`, `message_requests`, `filtered_threads`, `e2ee_cutover`.
The ZIP reader checks either-header-flagged data descriptors against the
central directory and selected entries' decompressed CRC-32.
No extraction or media reads; no raw paths, titles, keys or content.
Invalid shards fail atomically; coverage unknown.

Direct evidence requires `Regular`, two reviewed members, account-bound self
and a historical interval. Accounts Center and GroupMe also require native
thread/member and explicit sender/recipient IDs. Facebook requests, filtered and cutover
folders, groups, unknown roles and conflicting revisions are uncounted.
Facebook thread observations stay in their folders when native IDs recur.
Matching cutover copies never override reviewed inbox metadata.
Name matches only propose review; name-only slots and deduplication
stay import-local.
[`persistNativeMetaLineages`](../../src/contacts/store/native-meta-lineages.ts)
ranks one lineage per person/platform/account by direct days, observation time
and lexical ID. Both Facebook profiles project to Messenger without union;
counts are lower bounds; alternatives disclose overlap.
Compatibility requires separately authorized real canaries.
Private Instagram and Messenger archives open only through the
[protected native Meta run](#protected-native-meta-run).

## WhatsApp (019/020)

Personal iOS Export Chat Without Media TXT, Heartbeat grammar
`whatsapp-ios-txt-metadata-v1`, [`whatsapp.ts`](../../src/contacts/sources/whatsapp.ts);
no app version or owner platform is certified. Business APIs do not supply
personal history; Web/companion/bridges are not selected. Without Media still
contains content; exports must respect disabled export/privacy settings.

- Exact day-first 24-hour header grammar, validated across the whole file.
  Reviewed contiguous line spans cover every record; senders match the full
  reviewed label with no colon or name heuristics. Only message kind emits
  activity.
- TXT has no offset: each export or row needs IANA zone evidence; current phone
  zone or file time is not historical evidence. DST folds need an explicit
  offset; gaps, ambiguity or unverified clocks fail the whole acquisition.
- Event IDs are `<archive-ref>:record:<ordinal>` before exclusions. Exactly one
  self; direct is exactly self and peer; group events keep empty recipients.
- The registry reserves original bytes plus account/archive/scope before
  publication; replay exact inputs to finish an interrupted run, never clear the
  reservation. The handoff snapshot pins profile/thread/archive and digests;
  changed bytes, line endings, ledgers or connectors fail `snapshot_conflict`.
- Primary-phone exports are not linked-device or server history; reported
  export caps are unverified. Coverage is always unknown/null-bounded.

### Saved exports in Connections

Instagram or GroupMe ZIP → `importNativeMeta` → account-bound SQLite observations/bindings.
WhatsApp TXT + ledger → `contacts:whatsapp` → `contacts:collect` →
[`migrateLegacy`](../../src/contacts/store/legacy-migration.ts) on digest-pinned `collection.json`
→ [thread activity](../../src/contacts/store/whatsapp-chart.ts), never direct correspondence;
conflicting archive pins are omitted. Both feed `contacts:store-dashboard publish` with
a selected Sheet v2 directory. [PR 188](https://github.com/caltseng/heartbeat/pull/188)
demonstrates synthetic filters, not owner imports.

### Protected adoption handoff

The [saved-file preview](contacts-preview.md) (`contacts:csv`, `contacts:refresh`)
reads only [protected run](#protected-native-meta-run) outputs for native imports.
Muse is separate. `contacts:retrieve-save` saves a projected ManualRun, not a
ZIP/TXT conversion or store import. Never relabel native bytes.

| State | Required evidence |
| --- | --- |
| Downloaded | Exact local bytes: [Instagram](contacts-manual-retrieval.md#native-meta-exports), not WhatsApp. |
| Validated | Instagram digest and JSON only, not compatibility, coverage or activity. |
| Candidate profile | Fixtures only. WhatsApp device/producer unknown, not unsupported or empty. |
| Approved canary | Reviewed activation (native Meta only) and fresh owner approval for pinned inputs; no owner pass. |
| Imported | Committed private receipt matching source/account/profile, input and canary; absent for both. |
| Displayed | Trace eligible provenance to an actual chart/filter and Sources entry in the selected dashboard. Labels, empty charts and rehearsals don't count. |

Triage without opening input: `npm run contacts:store-maintenance -- adoption-readiness
--source whatsapp --input-state not-provided` (one line). For a reported input use
`provided`, optionally `--profile <identifier>`; missing, unidentified, unsupported and
candidate are distinct from the **disabled** private operation (exit 2). Optional
`--machine`/`--root` assess the destination only. No path to an archive or approval
is accepted. Hold exact-source/input decisions in a local operational child, not
the Captain; never start another export.

**Next gate (WhatsApp and store routes):** owner authorization under
[CONTACTS-010](../privacy.md#contacts-010-owner-approved-policy); personal WhatsApp also
needs first-source approval and reviewed producer support. Until then
`private_v2_workflow_disabled` and `private_collection_disabled` stop every route except the
[protected native Meta run](#protected-native-meta-run), whose pre-access checks are the
pattern. Store runs must also pin thread, window, ledgers and last-good generation, enforce
ceilings, follow the evidence rules above and never restore purged evidence
([recovery](../architecture.md#synthetic-sqlite-foundation),
[purge limits](contacts-source-operations.md#sqlite-store-maintenance)).

### Protected native Meta run

Only the listed profiles are [owner-approved](../privacy.md#protected-native-meta-run).
[`native-meta-run.ts`](../../src/contacts/protected/native-meta-run.ts) writes files, not SQLite.
[`v2-policy.ts`](../../src/contacts/core/v2-policy.ts) grants access after
[live verification](../../src/contacts/protected/protection.ts).

Run request: private UTF-8 `.json` (≤ 64 KiB, exact keys); canonical
`YYYY-MM-DDTHH:MM:SS.mmmZ` instants; absolute exact-case Windows paths, no trailing `\`:

```json
{
"schemaVersion":1,
"kind":"heartbeat-protected-native-meta-run-request",
"dataClass":"private",
"authorityExpiresAt":"<future,≤30days>",
"outputRoot":"<existing-empty-directory>",
"retention":{"basis":"<1-500chars>","expiresAt":"<future,≤each-retrievedAt+12months>"},
"allowedFields":["thread_identity","participants","sender","timestamp","message_kind","provenance"],
"inputs":[{
"profile":"instagram-accounts-center-v1|messenger-secure-storage-v1|groupme-export-v1",
"accountId":"<[A-Za-z0-9._:-]{1,128}>",
"archive":"<.zip-outside-outputRoot>",
"archiveSha256":"<64-lowercase-hex>",
"retrievedAt":"<not-future>",
"self":{"nativeIds":["<≤32-owner-IDs>"],"names":["<≤32-exact-owner-names>"]}
}]
}
```

Use distinct profiles. GroupMe needs the [`--groupme`](contacts-manual-retrieval.md#groupme-export)
ZIP, report digest and `self: {"nativeIds":["<owner user_id>"],"names":[]}`.
Other profiles/relabels fail `private_v2_workflow_disabled`.

Run `npm run contacts:native-meta-run -- --request <run-request.json> --check` first.
It scans all readable rows in pinned archives without writes or photo fetches,
reporting source/field/rule counts only. Exits: 0 permits repairs, 2 blocks,
1 means request/access failure. Archive limits apply. Omit `--check` to import.
Noncanonical, network and Git paths fail; sync/access/encryption observations are
informational. Failed canaries write `run-failure.json`; purge recorded `.staging-*` residue.

`<outputRoot>\run`: `native-meta-<platform>.json`, `run-receipt.json`.
Instagram/Messenger DMs require two distinct participants, one owner (ID or
exact name) and no group signal. Instagram checks titles; Messenger ignores them
and compares approved participant/sender names after NFC and trimming. Three
distinct participants or a group marker means shared-only; otherwise unknown.
GroupMe DMs require owner/peer IDs. Direct evidence keeps verified times/direction,
not content, sender identities or titles. IDs are native or hashed; coverage is partial.
Display repair collapses whitespace, strips other C0/DEL controls and truncates
to 256 with an ellipsis. Attribution is unchanged. Unusable names become null;
slim reports and receipts count changed fields once.

Repeat `--native-meta` on `contacts:csv` or `contacts:people-links`; expired inputs fail.
Muse merges require compatible chat/participant IDs. Name-only overlap doesn't transfer
activity; group photos require an exact chat ID. `contacts:native-meta-run -- purge --run <outputRoot>\run` deletes receipt-listed files only.

Owner-approved `allowedFields: profile_photos` caches same-thread images, not message
media, plus bounded GroupMe CDN photos without credentials or redirects. Originals
stay unchanged. Receipts count saved/missing and `photoAttempts` outcomes; previews list missing
portraits. Instagram DM `thread_path` isn't a partner-photo route. Messenger secure
storage may omit group images and has no member photos. [Facebook friends photos](../privacy.md#owner-requested-one-round-facebook-profile-pictures)
need separate approval; no scraping or bypass.

## GroupMe (candidate)

Validate-only checks conversation, message and owner-profile JSON; duplicates block.
`skippedEntries` counts unselected entries by category.
[`groupme-export-v1`](../../src/contacts/sources/groupme-export.ts) keeps IDs, times,
roles, mutes and account/latest nickname/sender names. Unsafe image URLs count as
drops; only `i.groupme.com` HTTP upgrades. Group names label nodes; opt-in photos
outrank composites. No descriptions, text or attachments. Refresh ID-only exports.
Groups over 256 omit members. People-links `{"source":"groupme","userId":"<id>"}` binds reviewed IDs, never names.
