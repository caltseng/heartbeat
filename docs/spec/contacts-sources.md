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
  size and signature, not authenticity. Ignore defaults and address-book
  `CONTACT` photos; only a single account `PROFILE` photo is eligible.
- A saver may use only observed HTTPS `*.googleusercontent.com` URLs without
  cookies/credentials, with bounded time/size and allowlisted redirects. Each
  new retrieval saves `retrievedAt`; omitted values stay unknown, never inferred.
- Match unique exact email/phone only when both fields preserve Google's
  `metadata.source` as matching `sourceType: PROFILE` and `sourceId`.
  Legacy bundles lack proof. No name, image, country-code or alias inference;
  conflicting targets stay unattached and photos never merge people.
- Manifests, metadata and images stay private, outside Git, PRs, CI and
  [agent-app artifact stores](../privacy.md#agent-app-artifact-stores).

## Email metadata (013/014)

[`email.ts`](../../src/contacts/sources/email.ts): Gmail only, `gmail.metadata`
scope, `gmail-metadata-v1` connector. This route authorizes no MBOX, content,
broader scopes or browser reuse.

- No `messages.list` query: filter sent time locally without stopping at older
  dates. Exclude drafts; include spam/trash.
- Reject the whole page on unexpected fields, content/MIME, malformed senders
  or unsupported dates; repair input or review parser changes before retry.
- Key events by account/message ID and keep recipient roles. Thread IDs aren't
  rosters; RFC IDs aren't cross-account keys. No `internalDate` or import-time
  fallback. Explicit self addresses; absent headers and hidden BCC stay unknown.
- Thread kind defaults unknown. Direct requires reviewed complete rosters.
  List/precedence means bulk; Auto-Submitted means automated. Interpersonal
  classification requires `interpersonalIds`, not labels.
- Resume binds policy/period/self/review/page size; only `maxPages` changes.
  `resyncRequired`: drop `previous` and rescan; 401/403 before observations
  means `requires_setup`.
- Partial only (exit 2 or 1). History sync, deletion and label reconciliation
  need CONTACTS-021/032 review; label changes aren't messages.

### Official `gwscli` metadata retrieval

Approve [`contacts:gmail-gwscli`](../../src/contacts/sources/gmail-gwscli.ts) separately.
No `payload.headers` or `--fields` in 1.0.6. People mail only, via
`gmail search_threads --pageSize 50 --view THREAD_VIEW_METADATA_ONLY`:

- Sent: `{in:sent from:me} after:YYYY/MM/DD before:YYYY/MM/DD -category:promotions -category:social -category:updates -category:forums -in:spam -in:trash`
- `--sheet` addresses (no businesses or owner), batched within 1000 characters: `{from:a to:a from:b to:b} <same window and exclusions>`

Newest first, only the first thread showing each address gets `gmail get_thread
--messageFormat METADATA_ONLY`: one read per person. Long threads (summaries
show five messages) hiding a matched address are read. Run-chain threads are
never reread; `--saved-gmail` ones only when search shows a newer message.
Ordering by latest activity can leave a date one thread stale.

Content stops the run unsaved; responses save verbatim with digests in
`gmail-gwscli-metadata.json`. Retry search twice; stop after two consecutive
failures. The report gives threads per query type, contacts covered, reads saved
versus the full people and old plans, and runs left. Approve `--seed-from`
separately: empty sibling folder, unchanged predecessors verified by digest.
Exit 2 lists unfinished work. Never retry `omittedContent`, including via Takeout.

Repeat `--gmail` with ledgers or their parent folder. Merge by message ID,
keeping older evidence. Losing threads, names or latest date against saved
inputs, `--gmail-previous` or `gmail-coverage.json` fails unless `--gmail-remove`.
Use `date`, not `internalDate`; keep labels and sender/To/Cc/Bcc. SENT or the
account as sender means sent; other senders mean received. Exclude drafts and
out-of-window messages; reject content.

### Local Gmail Takeout import

[Separately approved offline import](../import-data.md#google-takeout-no-gmail-api-calls):
From/To/Cc display names, Date, labels and IDs only; drafts excluded, coverage
partial. Decimal `X-GM-MSGID`/`X-GM-THRID` map to Gmail hex IDs. Otherwise RFC
Message-ID matches only Takeout copies; mbox digest/position matches exact
replay. Never join by thread, date or participants alone. Conflicting thread
IDs stop the merge.

### Gmail names

Native v2 saves From/To/Cc names in `headerNames`. gwscli reads
`addressDisplayNames` with its original provenance; count and drop names for
addresses absent from the message. Latest human name wins unless
`--gmail-names` supplies a Google Contacts name. For a signed-out Contacts
scope use `gwscli auth login people search_contacts`.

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
Group projections add optional dates per authored roster slot, not sender logs or
new Messenger/Instagram group titles. Display only [mutual participation](contacts-preview.md#connections-presentation-parity).
Display repair collapses whitespace, strips other C0/DEL controls and truncates
to 256 with an ellipsis. Attribution is unchanged. Unusable names become null;
slim reports and receipts count changed fields once.

Meta display names encoded as UTF-8 bytes in Latin-1 are repaired only when the
complete value decodes cleanly. Existing native dashboard inputs and Muse
recency snapshots (including group names) can be reopened without fetching
anything again. The critical-field gate reports remaining garbled name counts
without including the names in diagnostics.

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
