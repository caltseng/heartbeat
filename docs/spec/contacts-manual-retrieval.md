# Manual metadata retrieval V0

Use the [import guide](../import-data.md) for saved files. For each bounded retrieval, use an existing client in a **local Heartbeat
project session** under the [manual policy](../privacy.md#owner-authorized-manual-v0-retrieval).
Use mocks for development/review; a listed route doesn't prove access.

## Owner walkthrough

Follow the [contacts-retrieve skill](../../.agents/skills/contacts-retrieve/SKILL.md)
for approval, sign-in, capability gaps and closeout. Inspect `manual-handoff.json`
locally, never in [agent-app artifacts](../privacy.md#agent-app-artifact-stores).
Exit 2 is usable partial output; only an approved real trial proves a handoff.

## Capability canary, bulk retrieval and closeout

Verify fields, stable IDs, cursors and omissions before access. Only structured
records with provenance prove enumeration; otherwise report unknown/partial
coverage or unsupported capability. Don't widen fields or switch routes.
Content access requires the [bounded processor exception](../privacy.md#bounded-processor-access-exception).

Canary one non-excluded, provider-qualified row from immutable private bytes
through adapter, validated handoff and projection. Empty/exclusion-only is
inconclusive. Bulk requires a passing canary and unchanged bounds/budgets.
Preserve IDs, dates, labels, selected headers, unknowns and provenance; use
native adapters instead of truncating. Separate originals, projections and
receipts; reject content and credentials.

Record retrieval time, fields, digest, bounds, cursors/pages, overlap/dedup,
budgets, exclusions and gaps. Reconcile delivery/bytes before retry. Retain
receipts/watermarks; advance only after valid complete traversal. Partial
cursors aid recovery, not completeness.

## Recurring retrieval

Not implemented; see the [future privacy requirements](../privacy.md#recurring-metadata-retrieval).

## Exact local handoff boundary

`npm run contacts:retrieve-save -- --input <projected-run.json> --output <existing-directory>`
validates a projected `ManualRun` and atomically creates `manual-handoff.json`
without clobbering. No auth, fetching, tool inspection, consent, completeness
certification, purge or import. Protect projected input before invoking; input
and output share retention/deletion scope.

See [`validateManualRun`/`validateHandoff`](../../src/contacts/review/manual-retrieval.ts)
and [examples](../../src/contacts/review/manual-retrieval.test.ts). List every requested source,
even unavailable ones. Use `private` for actual retrieval, `synthetic` for fixtures.
Complete requires declared complete coverage, no gaps and exhausted pages; exhaustion
alone doesn't establish completeness. `operation`/`responseRefs` are real read-only locators, never
payloads, secrets, queries or invented citations. `retrievedAt` isn't an event time or last contact.

Allow only approved identity, thread, membership and event fields: no display names/titles,
extra provider fields, subjects, snippets, bodies, notes or credentials. Validation isn't
reconciliation. Counts don't supply events; Google identity snapshots don't establish
historical membership or activity.

### Default group-name request for supplemental retrievals

Request available group names and membership for Google Messages through the
approved browser or [owner-run Muse phone route](#google-messages-via-muse).
Per-run approval is required. Use null for missing group names; never invent
them. Names must be nonblank, at most 200 characters, with at most 100 members
per group. No direct titles in browser handoffs; no bodies, snippets, subjects
or attachments in either output. This does not expand `ManualRun`.

Messenger and Instagram's Muse routes exposed content; don't request groups or
membership under metadata-only approval. Their participant/admin helpers write.
[`messages-observations.ts`](../../src/contacts/links/messages-observations.ts)
validates saved shapes; [fixtures](../../src/contacts/preview/contact-csv.test.ts)
prove projection, not provider capability.

General-purpose real `ManualRun` handoffs are **not currently importable**; see the
[synthetic-only importer gate](../privacy.md#existing-importer-enforcement-synthetic-only).
Never relabel real input synthetic. V0 stops before identity reconciliation,
aggregation, reports or UI; future private import needs separate controls.

## Processing and failure semantics

Follow the [manual policy](../privacy.md#owner-authorized-manual-v0-retrieval).
Prompts, prose counts and JSON-looking answers aren't stable record evidence;
stop if a route can't preserve the approved boundary.

For the approved Google Messages Web trial, follow the
[browser exception](../privacy.md#owner-authorized-manual-v0-retrieval).
Use its configured zone; ambiguous labels/list activity aren't message events
or "last sent" dates.

The initially rendered messages are not a history limit; scroll within the
approved budget, deduplicate snapshot-local IDs and disclose a budget/no-progress
stop. Incomplete scrolling or date parsing is a limitation, not proof the period
is unavailable.

Without exact timestamp/identity evidence, publish a partial thread-reference
handoff with snapshot-local IDs, unknown coverage and empty events (not zero
interaction). UI ID/direction/transport/date-label
observations may go in a separate metadata-only input file; never treat uncertain
labels as canonical timestamps or copy a divider's clock onto every message.

With explicit owner approval, save inferred calendar-day metadata as a separate
observation subset with original labels, row provenance, browser zone, inference
basis, missing-year assumptions and day precision. Reject impossible dates and
weekday mismatches; handle year rollover chronologically. Window membership is
inside/outside/boundary-overlap (a candidate only)/unknown. Neither year
heuristics nor an outgoing UI flag verifies native time, sending or activity.

Use automatic browser downloads only after a synthetic probe confirms that
downloads land in the approved local destination without also being captured by
an agent-app artifact store. Move only the exact named private download, bytes
unchanged, into the fresh external input folder and reference it from a separate
canonical projection. A native file picker is a fallback requiring an owner save.
Never paste JSON records into tools. Never report publication until the file and
bundle are verified. New bounds require a fresh capture/output; use the `custom`
period for a fourteen-day window.

On auth failure stop that source and request normal client sign-in; never extract
credentials or use another account. Save supported data as partial with specific
gaps when budget, paging, field or history limits apply; never turn failure into
zero history. Storage/validation failure exits 1 with a sanitized diagnostic and
no bundle. Fix locally; if retrieval must repeat, get approval and use fresh
output. One-off V0 excludes source writes, sending, device access, setup and
scheduling.

Synthetic tests use mocked tool responses.

## Per-source routes

Investigate sources independently; one unavailable source must not stop another
approved source. Prefer inspected tools to new backends, bridges or OAuth
implementations, and propose one bounded run once a route is viable. Account
bindings, approvals, records and operational files stay private.

| Source | Selected route / remaining limit |
| --- | --- |
| Android texts | Owner-operated Google Messages Web browser session or [owner-approved Muse text recency](#google-messages-via-muse); the [XML converter](contacts-sources.md#text-messages-015016) stays synthetic-only. |
| Google contacts | Supplied CSV or saved People snapshot now; full read-only People refresh is future work, first trial at most ten contacts/one page. |
| Gmail | Official `gwscli` metadata-only support; follow the [thread expansion and pagination limits](contacts-sources.md#official-gwscli-metadata-retrieval) and native [email contract](contacts-sources.md#email-metadata-013014). MBOX and Muse Gmail are never implicit fallbacks. |
| Personal Messenger / Instagram | Separately approved [native Meta exports](#native-meta-exports) contain content, not metadata alone. Muse recency/group fetch-and-filter also accesses snippets/bodies; field-selective capability remains unverified, not auth-failed. Saved-evidence projection proves no source capability. Keep Instagram separate; never relabel it Messenger. |
| Personal WhatsApp | [Already-read Web chats, reviewed iPhone TXT, or owner-run Muse](contacts-sources.md#whatsapp-019020); save only names, numbers and dates. No Business or bridge access. |
| Personal GroupMe | Owner-operated [web export](#groupme-export); slim locally; originals remain unless the owner deletes them. |

Unexplored routes (not selected, each needing separate review): unofficial
Google Messages protocol clients, native Android Telephony queries, other
Instagram/WhatsApp APIs and unsupported messaging platforms.

### Google Messages via Muse

1. Approve the window, fields, budget and private destination. On your phone,
   ask Muse for SMS/RCS chat names and kind, participants' names and numbers,
   and the latest date in either direction. Stop if the output contains message
   text, snippets or attachments.
2. Save private v1 `muse-reported-chat-recency`, source `text-messages`, with
   `retrievedAt`, `requestedPeriod`, `coverage: partial` and `gaps`.
   Include `chatType`, nullable `reportedChatId` and `groupName`, `participants`,
   `reportedLatestSentAt` and `nativeEvidenceVerified` (the report's own flag).
   Use `null` for missing values. Keep timestamp offsets; participant `id` can be
   an international phone number.
3. Keep JSON outside Git. Repeat `--muse "<texts.json>"` in `npm run contacts:csv --`;
   retain `--observations` and decisions. Match complete phone rosters; one number
   needs matching titles. Anonymous slots need browser corroboration for exact
   counts. Compare instants; display local dates.
   Sources: per-phone notes and shared gaps (unknown activity).
   Show conflicting names; leave short codes unlinked.

### WhatsApp via Muse

Approve the account, window, fields, chat budget and private destination
separately for each run. Use the [WhatsApp phone query](../../.agents/skills/contacts-whatsapp-activity/muse-phone-query.txt).
Save one metadata-only `muse-reported-chat-recency` file (`source: "whatsapp"`)
per phone. Stop if a reply includes messages or attachments. With separate
import approval, pass each unchanged file with `--muse`. Keep earlier Web and
iPhone batches; a missing or unread chat is not evidence of no contact.

### Google clients

Official `gwscli` contact search lacks phones, provider IDs and paging/sync; it
isn't a snapshot. Community `gws` is a future owner-approved read-only People
route, not verified live access. OAuth setup is a separate owner action. Never
request/extract credentials; use minimum scopes, inspect identity scopes,
disable optional telemetry and don't call search unions complete.

### Native Meta exports

Even without media, these exports contain content. Under the [manual policy](../privacy.md#owner-authorized-manual-v0-retrieval),
obtain bounded owner approval for profile, route, raw acquisition, settings and private
local handling. No remote processing; import only via a
[protected run](contacts-sources.md#protected-native-meta-run). Reuse the approved signed-in
tab; a new canvas may be signed out. No iMazing, extension, pairing or bridge.

#### Accounts Center: Facebook or Instagram

Follow the [import guide](../import-data.md) for both profiles. Select
categories sequentially and verify settings after restarting the form. Reconcile
uncertain requests in **Current activity** before retrying; ready archives expire
after four days. Approval must cover any included attachments; don't open them.

#### Messenger encrypted message storage

1. Open **Settings/help/more > Privacy & safety > End-to-end encrypted chats >
   Message storage > Download message storage data** or the [native download page](https://www.facebook.com/secure_storage/dyi).
   Choose **Messages**, not **Media**, **From account creation** (**All time**); output is JSON.
2. Facebook sign-in isn't export reauthentication. Leave the native password prompt
   for the owner to enter and **Continue**; never recreate it or collect credentials.
3. **Download file** may stay disabled for minutes before **Some messages are
   missing / Enter your PIN to restore your chat history**. Only the owner enters
   their existing PIN; never choose **Forgot PIN** or reset storage. Check state
   before retry: prompt disappearance isn't recovery. **Download file** can trigger
   another owner-only password challenge.
4. At **You can start downloading your message storage data now**, choose **Download**
   once. Keep the tab open through **Finding your encrypted chats**, **Still looking
   for older chats** and **Requesting file**. Never shortcut discovery with
   **Download chats found so far**.
5. Verify **Export complete** separately from the local file: browser Downloads
   may contain `messages.zip` with JSON inside.

Download and full JSON parsing succeeded; **All time** doesn't prove complete encrypted
history. Differences between native chat and archive collection totals remain gaps.

#### Private preservation and validation

Follow the [download destination boundary](#processing-and-failure-semantics). Preserve a
no-clobber original outside Git and agent-app storage; compare SHA-256 with the download.
Never upload or disclose archives, records or private paths. With separate local authority,
bound integrity/JSON checks, print no content, keep unknowns private. Parsing doesn't
validate clocks, roles or compatibility. Check each schema separately; don't concatenate
overlapping histories. Keep projections separate from originals. The [Messenger converter](contacts-sources.md#messenger-017018)
accepts only `--synthetic-request`; private fails `private_conversion_disabled`.
Neither route authorizes import. Never relabel Instagram or replace the
[Sheet directory](contacts-identity-review.md#sheet-backed-canonical-directory) with export identities.

### GroupMe export

Follow the [import guide](../import-data.md#groupme). Per run, approve transient
parsing and attachment acquisition; never open attachments. Probe Downloads with
a synthetic link before sign-in. Hide chat content outside the dialog, use native
clicks, and reopen between parts if needed. Never expose signed links. Verify
SHA-256 across moves and against the report. Slimming rejects duplicate parts and
removes temporary extracts.

Check before slimming and [again before protected import](contacts-sources.md#protected-native-meta-run).
`--check` writes nothing; report source/field/rule counts only. Exit 0 permits
repairs; exit 2 blocks. Keep originals local.

Groups keep member names/nicknames, avatars and mute state (`muted_until`: future
sentinel). DM conversation data keeps only `other_user` name/avatar.
Count and exclude owner-muted groups; deleted stubs aren't activity.

### Muse

Approve inference/telemetry per run. Meta recency can expose bodies;
only the [bounded exception](../privacy.md#bounded-processor-access-exception)
allows that access. Text recency follows the [phone route](#google-messages-via-muse)
and counts either direction; native Meta sent-time evidence remains owner-sent.
Partial recency proves neither counts nor complete history.

V2 role/account evidence allows null, text or `{source}`; remaining references
only `nativeChatId`. Prefer one private native JSON Download for delivered
replies; verify request/reply IDs, scope and exact payloads without new reads.
Hash file and displayed code separately; line endings may differ. Reconcile
unconfirmed delivery before retrying. Cached packaging doesn't prove fresh reads.

### Current profile pictures

The separately requested one-round Facebook pass uses browser control, not Muse,
and follows the [photo skill](../../.agents/skills/contacts-profile-photos/SKILL.md):
verified friendship only; name search only discovers candidates; budget 25 image
attempts. `contacts:photos` saves only observed Facebook-CDN rasters to a fresh
external private gallery. No image/name matching, face analysis, historical
media, profile content, source writes or recurring refresh.

## Local contacts store and dashboard: selected design

The local JSON store, stable Heartbeat person IDs and offline dashboard keep
interaction evidence separate from the explicitly adopted
[Sheet-backed canonical directory](contacts-identity-review.md#sheet-backed-canonical-directory);
see the
[design boundary](../privacy.md#approved-local-contacts-and-dashboard-design).
Provider IDs and snapshots stay separate from curated notes, connections and
canonical decisions; source revisions/deletions cannot erase them. Build first
with the supplied Google CSV and saved Google Messages/Muse metadata. CSV IDs
bind exact export bytes, not stable provider identity; changed exports need
explicit reconciliation, never name/shared-address merging. Contact presence is
not activity, and opaque Messages conversations gain no participant identity by
importing contacts. Give each source one browser/output owner.

"Last messaged" requires a successfully sent direct message with recipient
evidence, not received/group/broadcast/draft/failed activity; activity never
resets curated connection dates. Proposed future defaults (`30d`, explicit IANA
zone, fixed as-of, 50 pages, 5,000 records, 6,000 calls per source) are not
current approval. Completion means a verified selective route or a precise
alternative/decision per source, not connected accounts.