# Heartbeat source adapters (CONTACTS-011–020)

One section per source, holding only source-specific invariants; shapes, scopes,
limits and constants live in adapter `.ts` files with `.test.ts` examples.
Commands are in the [architecture](../architecture.md#commands).

## Shared rules

Adapters follow [shared operating rules](contacts-technical-spec.md#shared-operating-rules),
[handoff/storage/recovery](contacts-technical-spec.md#storage-atomicity-and-recovery)
and the [privacy importer gate](../privacy.md#existing-importer-enforcement-synthetic-only), plus:

- **Synthetic only:** no HTTP/OAuth, credentials, accounts/devices/browser,
  pairing, bridges, source writes, sending or schedules. Private requests fail
  before native reads, locks or output resolution. Manual V0 lifts no guards.
- Native payloads, content, display names, tokens and paths stay out of handoffs,
  IDs, logs and CLI output; diagnostics use sanitized codes/ordinals.
- Publish fresh immutable bundles together via exclusive same-parent staging; never commit
  `.converter-staging-*`. `.private\contacts` and external synthetic output
  aren't real storage. Import only matching emitted handoffs through
  `contacts:collect`, never native checkpoints.
- See [coverage semantics](contacts-technical-spec.md#shared-operating-rules);
  valid bundles, even empty, exit **2**.
- Native page/sync/list tokens are not importer cursors. Failed pages do not
  advance checkpoints; retries repeat the page and deduplicate IDs.
- Follow [overlap review](contacts-technical-spec.md#revisions-mutations-and-overlap-review):
  names, addresses, times, bodies and households imply no equivalence; native
  bindings are hard gates. Never rename accounts or reset stores to evade them.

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
  generation and orphan handoffs. A checkpoint is
  staged evidence, not an imported revision.
- Only a complete validated traversal may report a current contact-only identity
  snapshot (null temporal bounds; no activity, deleted contacts or other accounts)
  and exit **0**.

### Saved Google photo display

`contacts:csv --google-photos` reads a saved People API photo bundle offline.
Owner-run retrieval needs separate account, address/photo fields, budget and
external-output approval and doesn't enable 012.

- Validate sibling `google-photo-<sha256>` rasters for containment, digest,
  size and signature, not authenticity. Ignore defaults and address-book
  `CONTACT` photos; only a single account `PROFILE` photo is eligible.
- A saver may use only observed HTTPS `*.googleusercontent.com` URLs without
  cookies/credentials, with bounded time/size and allowlisted redirects. Each
  new retrieval saves `retrievedAt`; omitted values stay unknown.
- Match unique exact email/phone only when both fields preserve Google's
  `metadata.source` as matching `sourceType: PROFILE` and `sourceId`.
  Legacy bundles lack proof. No name, image, country-code or alias inference;
  conflicting targets stay unattached and photos never merge people.
- Manifests, metadata and images stay private, outside Git, PRs, CI and
  [agent-app artifact stores](../privacy.md#agent-app-artifact-stores).

### Adopter-only close portrait fill

Run `npm run contacts:portrait-fill --` with saved dashboard inputs and an empty
`--output` outside Git. Use GroupMe `--native-meta` for avatar references or
`--groupme-list` for a saved response (`response.members` with `user_id` and
`image_url`). Legacy native metadata can accompany the roster for identity
evidence. Either works with `--people-index` (saved `google-people-connections`
metadata). Blank, default, unsupported,
group and shared references are not person portrait candidates. Only a unique
native GroupMe ID with one eligible URL or an exact Sheet email/phone
match to a unique People resource is eligible. The command prefers a usable
GroupMe reference and does not list groups or fetch People metadata afresh.

The default is a dry run: it prints counts and the maximum request cost for
the four closest rings (Today through Last 30 days). Review the estimate
against quota and obtain separate source and budget approval before adding
`--execute yes`. The request cap defaults to 24 and is at most 60; it includes
People batches (up to 20 contacts per request) and image downloads. Supply the
approved read-only People token via `HEARTBEAT_PEOPLE_ACCESS_TOKEN` only for the
authorized execution. No credentials go to image hosts. Images are bounded,
with no redirects or retries. GroupMe and People run closest-ring first.

Then rebuild with the original inputs plus `--portrait-fill "<output>"`.
The overlay adds assets without replacing existing saved accounts, files, or
identity review inputs. Pass successive overlays in their original order and
use a fresh output for each run. Only source-owned non-default Google profiles
with exact profile-address evidence are attached. No result is not a reason to
try a name. Exit 2 means some selected candidates yielded no usable photo;
inspect the printed counts. Only share `photoCoverage.byRing` from the resulting
`contact-import.json`, not the private manifest or assets.

## Email metadata (013/014)

[`email.ts`](../../src/contacts/sources/email.ts): Gmail only, `gmail.metadata`
scope, `gmail-metadata-v1` connector. This route authorizes no MBOX, content,
broader scopes or browser reuse.

- No `messages.list` query: filter sent time locally without stopping at older
  dates. Exclude drafts; include spam/trash.
- Unexpected fields, content/MIME, malformed senders or unsupported dates reject
  the page; fix input or review parser changes before retrying.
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

[Owner-operated Messages Web](contacts-manual-retrieval.md) is primary. Import
saved batches offline in the capture zone. Dates may include times; weekdays
must agree. Year-less dates and weekdays take the latest match through
`observedAt`; times alone use that day. List labels (`N min`, time, weekday,
`Mon D[, YYYY]`) resolve against conversation `observedAt`. A newer list day
sets chat activity, never a message or direction. Outgoing flags set direction.
Unique Sheet phones (E.164; assume `+1` for ten digits) precede opt-in,
conflict-free names. See [group linkage](contacts-preview.md#reviewed-messages-group-members).
Private handoff counts dated, list-dated, phone/name-matched and unmatched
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
No extraction, media reads, raw paths, titles, keys or content.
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
Compatibility requires separately authorized real canaries;
private Instagram/Messenger archives open only via the
[protected native Meta run](#protected-native-meta-run).

## WhatsApp (019/020)

Approve each run's account, chats, fields, dates and private destination. No bridges or unattended readers.

1. Link by QR in the approved WhatsApp Web panel. Save outside Git and agent
   artifacts. Open Chat info only for already-read chats.
2. Load [`whatsapp-web.cjs`](../../src/contacts/sources/whatsapp-web.cjs) in the
   panel. Run `whatsappWeb({mode:'estimate'})` first. Reuse local UUIDs for each
   account and chat, not titles.
3. Call `whatsappWeb({mode:'save', account, chatId, alreadyRead:true, privateDownloadVerified:true})`.
   If capture refuses, supply `reviewed: {name, kind, participants}` with
   `kind` `direct` or `group` and each participant's `{name, phone, self}`.
   Use `null` for unavailable names/numbers. Set `explicitDay: 'YYYY-MM-DD'`
   only for known dates. Don't save incomplete rosters. Live layout checks need separate approval.

**Separately approved iPhone fallback:** Export Chat > Without Media still contains messages.
Keep the TXT unchanged. Review actual message-start line numbers locally,
skipping system lines and continuations even when they look like headers.
Make a private JSON ledger: `schema: "whatsapp-iphone-days-ledger-v1"`, `account`
UUID, `timeZone` (export's IANA zone), `dateOrder` (`DMY` or `MDY`), lowercase
`sha256` of the TXT, `chat: {id, name, kind, participants}` and sorted 1-based
`messageStarts`. Each participant also supplies the exact `sender` label. Include
one self; direct exports also require the peer. Use full international phone
numbers or `null`. The reviewed format is bracketed date/time with seconds.

```powershell
npm run contacts:whatsapp-days -- --txt "<chat.txt>" --ledger "<private.json>" --output "<existing private folder>"
```

Exit 2 saves partial metadata. Pass each batch with `--whatsapp`, never the TXT
or ledger. Web dates and reminder sizes use each member's observed roster; TXT
group dates cover only observed senders and don't establish size. Details show
the newest Web count. Name-only rejections hold across plausible repeats in
the same room. Freshness uses each chat's newest save. Legacy `contacts:whatsapp`
stays synthetic-only.

**Owner-run Muse:** use the [WhatsApp phone query](../../.agents/skills/contacts-whatsapp-activity/muse-phone-query.txt)
on each approved phone. Muse may read conversations; check that the reply is
metadata only. Save each original JSON privately and pass each with `--muse`
alongside earlier `--whatsapp` batches. Match complete phone rosters across
phones; match a single-peer group only with the same title. An unambiguous
phone match supported by the roster can also join a Web or iPhone batch.
Each roster dates only its own observed members. Muse group dates are shared
contact, not direct messages or Web member counts. Sources counts merged chats
under WhatsApp, with separate retrieval times and gaps. Gaps mean unknown activity.

### Protected adoption handoff

The [saved-file preview](contacts-preview.md) (`contacts:csv`, `contacts:refresh`)
reads native ZIP projections only from [protected runs](#protected-native-meta-run).
Muse reports and WhatsApp day batches use separate input flags. `contacts:retrieve-save` saves
ManualRun metadata, not native conversions. Never relabel native bytes.

| State | Required evidence |
| --- | --- |
| Downloaded | Exact local archive bytes. |
| Validated | Format and digest, not compatibility or activity. |
| Candidate profile | Synthetic fixtures only; unknown is not unsupported or empty. |
| Approved canary | Fresh owner approval for pinned inputs and a verified pass. |
| Imported | Committed private receipt matching account, profile, input and canary. |
| Displayed | Recorded evidence reaches the chart and Sources, not just a label. |

Triage without opening input: `npm run contacts:store-maintenance -- adoption-readiness
--source whatsapp --input-state not-provided`; use `provided` (optionally `--profile <identifier>`)
for a reported input. The legacy private store path remains **disabled** (exit 2).
`--machine`/`--root` assess the destination, not archives or approvals. Keep
input decisions local; don't start another export.

**Store gate:** owner authorization under [CONTACTS-010](../privacy.md#contacts-010-owner-approved-policy).
`private_v2_workflow_disabled` and `private_collection_disabled` still protect the store.
Future runs must pin thread, window, ledgers and last-good generation, enforce
ceilings and never restore purged evidence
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
"profile":"instagram-accounts-center-v1|facebook-accounts-center-v1|messenger-secure-storage-v1|groupme-export-v1",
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
Facebook: extra ZIP parts use `additionalArchives` (same keys, ≤64).
Other profiles/relabels fail `private_v2_workflow_disabled`.

Run `npm run contacts:native-meta-run -- --request <run-request.json> --check` first:
it reads pinned archives within limits, without writes or photo fetches, reporting
source/field/rule counts. Exit 0 permits repair, 2 blocks, 1 is a request/access failure;
omit `--check` to import. Noncanonical, network and Git paths fail; sync/access/encryption
notes are informational. Failed canaries write `run-failure.json`; purge recorded `.staging-*` residue.

`<outputRoot>\run`: `native-meta-<platform>.json`, `run-receipt.json`.
Instagram/Messenger DMs need two distinct participants including the owner (ID or
exact name) and no group signal; Instagram checks titles, Messenger compares approved
names after NFC/trim. Three participants or a group marker means shared-only, else
unknown. GroupMe DMs need owner/peer IDs. Direct evidence keeps only verified
times/direction. IDs are native or hashed; coverage is partial. Group projections add
optional dates per authored roster slot, never sender logs; display
only [mutual participation](contacts-preview.md#connections-presentation-parity).
Facebook keeps titles, type, participants and daily timestamps;
no photos, bodies or media.
Display repair collapses whitespace, strips C0/DEL controls, caps names at 256 (ellipsis)
and nulls unusable names; attribution is unchanged; receipts count changed fields
once. Saved Meta/Muse inputs re-decode Latin-1-escaped UTF-8 names offline;
coverage counts leftover garble anonymously.

Repeat `--native-meta` on `contacts:csv` or `contacts:people-links`; expired inputs fail.
Muse merges require compatible chat/participant IDs; Facebook also
merges unique non-conflicting rosters. Group photos require an exact chat ID.
`contacts:native-meta-run -- purge --run <outputRoot>\run` deletes receipt-listed files only.

Owner-approved `allowedFields: profile_photos` caches same-thread images and bounded
GroupMe CDN photos (no credentials, redirects or message media); originals stay unchanged.
Receipts count saved/missing and `photoAttempts`; previews list missing portraits.
Instagram `thread_path` isn't a partner-photo route; Messenger secure storage may omit
group images and lacks member photos. [Facebook friends photos](../privacy.md#owner-requested-one-round-facebook-profile-pictures)
need separate approval; no scraping or bypass.

## GroupMe (candidate)

Validate-only checks conversation, message and owner-profile JSON; duplicates block.
`skippedEntries` counts unselected entries by category.
[`groupme-export-v1`](../../src/contacts/sources/groupme-export.ts) keeps IDs, times,
roles, mutes, account/latest nickname/sender names and member and group avatar URLs.
Unsafe image URLs count as drops; only `i.groupme.com` HTTP upgrades. The protected
GroupMe projection keeps eligible roster avatar URLs with their participant IDs
for offline portrait planning; this does not authorize downloading photos.
Group names label nodes; opt-in photos outrank composites. No descriptions, text or
attachments. Prepare fresh export parts if older metadata omitted avatar URLs.
Groups over 256 omit members. People-links `{"source":"groupme","userId":"<id>"}` binds reviewed IDs, never names.
