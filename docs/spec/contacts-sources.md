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

`contacts:csv --google-photos` validates an **already saved** projected People
photo round ([`google-photos.ts`](../../src/contacts/sources/google-photos.ts)); it
performs zero HTTP requests, retrieves nothing and does not enable 012. A
separate owner-run retrieval needs its own account, fields, budget and external
output approval, requesting only connection addresses and photos.

- Each non-default photo is a sibling `google-photo-<sha256>` raster checked for
  containment, digest, size and signature; not proof of provider authenticity.
  Defaults never attach. Multiple non-default preferred photos are ambiguous;
  never fall back to another source.
- A saver may use only observed HTTPS `*.googleusercontent.com` URLs without
  cookies/credentials, with bounded time/size and allowlisted redirects. Every
  new retrieval saves `retrievedAt`; omitted values stay unknown, never inferred.
- Display attachment requires unique exact email/phone evidence from the
  **same** connection; no name, image, face, country-code or Gmail alias
  inference. CONTACT beats PROFILE; Facebook beats Google. Shared, conflicting
  or ambiguous targets stay unattached; anonymous text threads never receive
  photos. Links neither merge identities nor establish activity.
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

The [legacy inbox adapter](../../src/contacts/sources/messenger.ts) still uses
digest-pinned numbered JSON, reviewed slots and single-snapshot imports. Failed
shards yield no records; mixing snapshots or connectors fails `snapshot_conflict`.

### Candidate native Meta ZIPs

[`importNativeMeta`](../../src/contacts/sources/native-meta.ts) accepts synthetic
store roots, existing platform-bound accounts and SHA-256-pinned ZIPs only.
Messenger secure storage uses root `<thread>_N.json` and camelCase; Instagram
Accounts Center uses `messages/inbox/<thread>/message_N.json` (optionally under
`your_instagram_activity/`) and snake_case. Facebook Accounts Center is unsupported.
No extraction, keys, media opens or content projection. Invalid archives fail
atomically; accepted shards do not prove coverage, even with no visible gaps.

Only Messenger's candidate `Regular` marker plus a two-member review, one
account-bound self and a reviewed historical interval can supply direct evidence.
Name-only slots never cross imports. Unknown direction, groups and conflicting
revisions are retained, not counted. Native ID deduplication is import-local.
Name matches are proposals only; they never create bindings.
[`persistNativeMetaLineages`](../../src/contacts/store/native-meta-lineages.ts)
ranks one lineage per person/platform/account by distinct direct days, observed
time, then lexical ID. Counts are lower bounds; alternatives remain excluded.
Both profiles require separately authorized canaries; no private guard changed.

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

For synthetic validation, import the WhatsApp metadata handoff through
`contacts:collect`, then migrate the digest-pinned collection through the
existing SQLite legacy importer. The store-backed dashboard can show dated,
archive-pinned WhatsApp activity as unlinked conversations or group chats.
The export has no historical recipient evidence: neither thread membership nor
the sender ledger contributes to a person's direct days or reach-out evidence.
Exact replays do not add chart threads. Threads with conflicting archive
digests across retained collections are omitted rather than counted twice.
Unsupported, empty and out-of-window evidence does not produce chart activity.

Native Instagram ZIPs use `instagram-accounts-center-v1` and the existing
candidate native Meta import. A direct activity row requires the supported
historical-recipient review, source-account self and reviewed peer binding.
An unreviewed roster, name match, or imported but unsupported row does not
produce a person connection. The chart uses separate WhatsApp, Instagram and
Messenger filters; a filter does not change stored identity or chart decisions.

Neither export path is connected or live, and neither certifies producer
versions or coverage. For real metadata, use only an independently approved,
owner-invoked [local handoff](contacts-manual-retrieval.md#per-source-routes)
for the exact source, account, fields and destination if such a route exists.
That approval does not authorize these synthetic converters or the private
SQLite import/dashboard. Do not relabel a real export as synthetic; real
export charting through these routes remains blocked by the
[private-data policy](../privacy.md#existing-importer-enforcement-synthetic-only).
