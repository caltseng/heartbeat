# Heartbeat source adapters (CONTACTS-011–020)

One section per source; only source-specific invariants live here. Request,
config, manifest and native shapes, scopes, field masks, page sizes, limits and
retry constants are in each adapter's `.ts` file, with runnable examples in its
`.test.ts`. Commands are in the [README](../../README.md#command-reference).

## Shared rules

The [shared operating rules](contacts-technical-spec.md#shared-operating-rules),
handoff contract, CLI exits and
[storage/recovery](contacts-technical-spec.md#storage-atomicity-and-recovery)
apply to every adapter. In addition:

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

## Google identities (011/012)

People `people.connections.list`, connector `google-people-connections-v1`,
[`google.ts`](../../src/contacts/sources/google.ts). Read-only contacts scope with
contact sources only; no profile/directory/Other Contacts/search expansion.
The [owner-provided CSV preview](contacts-preview.md) does not enable it;
vCard/Takeout are unsupported and search is not a snapshot.

- `resourceName` is the provider identity ID, not a canonical person; the
  account is externally reviewed, never derived from a name or token.
- Multiple names without a primary stay unknown; emails/phones keep exact
  evidence with no country, self or name inference; self IDs default empty.
  Notes, photos, birthdays, addresses, groups, relationships and organizations
  are never requested. Hitting a per-field value cap forces partial coverage.
- Contact presence, updates and tombstones never generate events; handoff
  threads/memberships/events stay empty.
- State binds account/class/connector/parameters/selfIds; mismatch needs a fresh
  output. Persist `nextSyncToken` only after every page validates and publishes;
  restart from the last **complete** generation. Seven-day sync age or 410
  `EXPIRED_SYNC_TOKEN` requires a full sync; 401/403 is `requires_setup`.
- Changed profiles, links, tombstones and complete-snapshot absences go to a
  private pending ledger, **not automatically applied to CONTACTS-021**; later
  omission never clears it. Each cycle writes an immutable handoff, then
  atomically replaces `google-acquisition.json`; failures keep the last-good
  generation, and orphan handoffs are not deleted automatically. A checkpoint is
  staged evidence, not an imported revision.
- A complete validated traversal may report a complete current contact-only
  identity snapshot with null temporal bounds — not activity, deleted contacts
  or other accounts. Exit **0** only then.

### Saved Google photo display

`contacts:csv --google-photos` reads a saved People API photo bundle offline.
Owner-run retrieval needs separate account, address/photo fields, budget and
external-output approval; it does not enable 012.

- Validate sibling `google-photo-<sha256>` rasters for containment, digest,
  size and signature, not authenticity. Ignore defaults. Ambiguous preferred
  photos don't fall back within Google.
- A saver may use only observed HTTPS `*.googleusercontent.com` URLs without
  cookies/credentials, with bounded time/size and allowlisted redirects. Every
  new retrieval saves `retrievedAt`; omitted values stay unknown, never inferred.
- Unique exact email/phone from the same connection only; CONTACT beats PROFILE.
  No name, image, face, country-code or Gmail alias inference. Shared/conflicting
  targets and anonymous text threads stay unattached; photos never merge people.
- Manifests, metadata and images stay private, outside Git, PRs, CI and
  [agent-app artifact stores](../privacy.md#agent-app-artifact-stores).

## Email metadata (013/014)

Gmail API `gmail.metadata`, connector `gmail-metadata-v1`,
[`email.ts`](../../src/contacts/sources/email.ts). A non-Gmail account is
unsupported, not license to pick another provider. Metadata policy does not
authorize MBOX/content, broader scopes or browser reuse.

- `messages.list` cannot take `q` under this scope: filter sent time locally and
  never stop at old dates. Drafts are excluded; spam/trash are listed.
- Unexpected fields, subjects/snippets/bodies/MIME, malformed senders or
  unsupported Date forms fail the **entire page**, which stays pending until
  input repair or a reviewed parser extension.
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

The separately authorized `contacts-retrieve` route uses the already installed,
normally authenticated `gwscli`; it does not change this synthetic adapter or
its private-collection guard. `search_threads` is metadata-only but returns no
more than five related messages per thread. When those are insufficient, use
the supported `get_thread` operation with explicit
`--messageFormat METADATA_ONLY`; its `PLAIN_TEXT` default is not allowed.
Request only the approved metadata headers and stable provider IDs. A search
entry may omit requested metadata such as its date even when the thread has one
message; expand the full thread whenever any requested field is missing, not
only when the count exceeds five. Merge the expanded result by exact provider
ID so the search entry is replaced rather than counted twice. Do not assign a
date to an undated search candidate from the query window or another message;
if the full-thread read still lacks a requested field, record the gap and keep
the candidate out of dated delta events.

Use the documented `YYYY/MM/DD` date syntax: epoch-form date searches can
produce false-empty results. A calendar/day partition can return 50 items with
no continuation cursor while other partitions still contain more IDs. Treat a
full page without an explicit terminal cursor as capped and partial; split only
within the approved action/time budget, preserve each partition's cursor and
coverage, and never infer an empty interval from that response. Do not retry
provider-security omissions through MBOX, Muse, a broader API or another
account. A source receipt remains partial when any partition, thread expansion
or provider omission is unresolved. `prepared`, `sent`, `confirmed` and
`durable` are distinct operational states; an unconfirmed delivery is neither
an auth failure nor evidence that a read completed.

## Text messages (015/016)

### Google Messages Web metadata

The [owner-operated Messages Web workflow](contacts-manual-retrieval.md)
is the primary route. The offline preview reuses saved incremental metadata
batches without opening the account. Complete displayed dates (including the
year and consistent weekday) are calendar-day activity in the capture zone;
an available message clock is kept as local minute evidence, not a native
timestamp. The explicit `true`/`false` outgoing attribute records sent/received.
Blank, relative, yearless, or conflicting dates stay unknown when no complete
date is visible in the message's accessibility label. Inbox activity labels
are not message dates.

Direct conversations match a unique saved number first, including formatted
North American numbers corroborated by an exact `+1` Sheet address. The
owner-enabled same-name rule may then bind a unique captured `conversationName`
or participant display name to a unique Sheet contact. Conflicting names disable
name matching without discarding consistent phone evidence. Conflicting phone
evidence, excluded names and duplicate names do not bind. Unmatched participants
remain conversation-local; no number or name is synthesized for missing slots.
An approved future capture can save the optional direct `conversationName`
from the visible contact title and participant phones from Details. Group
names and displayed members are current chat metadata, not one-to-one activity.

The private build manifest counts dated conversations, phone and name matches,
unmatched conversations, and missing participants. Older batches continue to
import; the handoff reports gaps that need a fresh approved capture to fill.

### Optional Android archive

SyncTech SMS Backup & Restore uncompressed UTF-8 XML, profile
`synctech-xml-metadata-v1`, [`text-xml.ts`](../../src/contacts/sources/text-xml.ts),
which pins the accepted producer comment. Owner confirmation of Android/XML
selects the format only; no device, SIM or export was read. ADB/root/database,
restore, cloud/carrier fetch, RCS (even serialized as SMS/MMS), iMessage,
split/ZIP/encrypted/CSV/HTML need separate profiles. Real backups contain
bodies; metadata projection does not authorize reading them.

- Both XML types use epoch **milliseconds**; `date_sent` is validated but never
  substituted. Direction needs agreeing type/msg_box evidence; unknown or
  contradictory direction fails. Drafts/outbox/failed/notifications are counted
  exclusions.
- Self comes only from an explicit SIM mapping; tilde addresses and contact
  names are hints, never identities or roster keys. RCS/restricted markers are
  unsupported even when false; marker absence does not prove SMS/MMS.
- The fail-closed parser accepts predefined/numeric references only, no
  DTDs/entities/namespaces, and rejects rather than truncates.
- Event IDs are `<archive-ref>:record:<ordinal>` before exclusions; same-looking
  rows stay distinct; m_id/tr_id/backup_set are not provider IDs. Missing thread
  evidence yields isolated unknown threads, never direct. A four-member MMS is
  one message, not three direct interactions.
- The archive binding pins profile, archive ref, original and ledger digests in
  `collection.json.textArchives` at first valid page commit. Changed bytes,
  aliases, ledgers or connectors fail `snapshot_conflict`; pre-existing unbound
  events block initial binding.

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
The ZIP reader checks data descriptors flagged by either header against the
central directory and verifies selected entries' CRC-32 after decompression.
No extraction or media reads; no raw paths, titles, keys or content.
Invalid shards fail atomically; coverage is unknown.

Direct evidence requires `Regular`, two reviewed members, account-bound self
and a historical interval. Accounts Center and GroupMe also require native
thread/member IDs and explicit sender/recipient IDs. Facebook requests, filtered and cutover
folders, groups, unknown roles and conflicting revisions are uncounted.
Facebook keeps thread observations in their folders even when native IDs recur.
Matching cutover copies do not override reviewed inbox metadata.
Name matches only propose review; name-only slots and message deduplication
stay import-local.
[`persistNativeMetaLineages`](../../src/contacts/store/native-meta-lineages.ts)
ranks one lineage per person/platform/account by direct days, observation time
and lexical ID. Both Facebook profiles project to Messenger without union;
counts are lower bounds; alternatives disclose unresolved overlap.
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

The actual [saved-file preview](contacts-preview.md) (`contacts:csv`, also used by
`contacts:refresh`) reads native exports only as [protected native Meta run](#protected-native-meta-run)
outputs. Instagram via Muse is a different source route.
`contacts:retrieve-save` saves a projected ManualRun, not a ZIP/TXT converter or
store bridge. Never disguise native bytes as Muse, Messenger or synthetic.

| State | Required evidence |
| --- | --- |
| Downloaded | Exact preserved local bytes. Instagram reached this [handoff](contacts-manual-retrieval.md#native-meta-exports); no WhatsApp input is recorded. |
| Validated | Instagram copy digest matched and JSON parsed; not format compatibility, field coverage or activity. |
| Candidate profile | Source-specific grammar above works on fixtures only. WhatsApp device/producer is unknown, not unsupported or empty by default. |
| Approved canary | Reviewed protected activation (native Meta only) **and** fresh owner authority for the pinned run; no owner run has passed. |
| Imported | Committed private receipt matching source/account/profile, input and canary. Neither source has this evidence. |
| Displayed | In the owner's selected dashboard generation, trace a non-excluded record through provenance to its actual chart/filter and Sources entry. A label, empty chart or rehearsal doesn't count. |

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

Owner-approved for these profiles only ([policy](../privacy.md#protected-native-meta-run)).
[`native-meta-run.ts`](../../src/contacts/protected/native-meta-run.ts) writes files, never the
store, with the only grant [`v2-policy.ts`](../../src/contacts/core/v2-policy.ts) mints after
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

`npm run contacts:native-meta-run -- --request <run-request.json>` rejects noncanonical/UNC paths
(`protection_location_unverifiable`), mapped drives (`protection_network_location`), and Git
locations (`protection_git_worktree`). Sync, access, encryption and unavailable checks
are informational. Unparsed shards fail `native_meta_canary_failed` with `run-failure.json`.
On `protected_staging_residue`, purge the named `.staging-*` directory.

`<outputRoot>\run`: `native-meta-<platform>.json`, `run-receipt.json`.
Instagram/Messenger direct chats require two distinct participants, one owner (request ID
or exact name), no group signal. Instagram checks titles; Messenger ignores them and
matches approved participant/sender names exactly after NFC normalization and trimming.
Three distinct participants or an explicit group marker: shared-only. Otherwise unknown.
GroupMe DMs require owner/peer IDs. Direct evidence retains verified timestamps/direction,
not content, sender identities or titles. Native or hashed IDs; partial coverage.
Reproject older imports.

Repeat `--native-meta` on `contacts:csv` or `contacts:people-links`; expired inputs fail.
Muse merges require compatible chat/participant IDs. Name-only overlap doesn't transfer
activity; group photos require an exact chat ID. `contacts:native-meta-run -- purge --run <outputRoot>\run` deletes receipt-listed files only.

Owner-approved `allowedFields: profile_photos` caches same-thread archive images (not
message media) and bounded GroupMe CDN photos without credentials or redirects. Originals
stay unchanged. Receipts count saved/missing by source; private previews list missing
portraits. Instagram DM `thread_path` usernames aren't photos; no supported partner-photo
route. Messenger secure-storage may lack group images and has no member photos.
Owners can separately request [Facebook friends photos](../privacy.md#owner-requested-one-round-facebook-profile-pictures);
no scraping or bypass.

## GroupMe (candidate)

`groupme-export-v1` ([`groupme-export.ts`](../../src/contacts/sources/groupme-export.ts))
keeps IDs, times, roles, mute state and names (account name, latest nickname, latest sender name).
Member, DM, message and group image URLs require safe HTTPS; only `i.groupme.com` HTTP
upgrades. Rejected fields become null; slim reports and receipts count rejections, not blanks.
Group names label nodes, not evidence; missing/invalid names fall back to members.
Opt-in CDN group photos use remaining download capacity and outrank member composites.
No group descriptions, text or attachments. Original ZIPs stay local. Only the
[protected run](#protected-native-meta-run) imports; ID-only projections need fresh retrieval.
Groups over 256 omit members. People-links `{"source":"groupme","userId":"<id>"}` binds reviewed IDs, never names.
