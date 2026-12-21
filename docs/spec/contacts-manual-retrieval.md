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

Before content access, verify fields, stable IDs, cursors and omissions. Sign-in,
schemas, operation names, browser requests and Muse prose/JSON don't prove
enumeration. Require structured records with provenance; otherwise report
unknown/partial coverage or unsupported capability. Never widen fields or switch
routes. Content access requires the [bounded processor exception](../privacy.md#bounded-processor-access-exception),
which approves only disclosed inputs for this run, not saved content, other
sources or schedules.

After approval, follow a selected response through immutable private bytes, versioned
adapter, validated handoff and saved projection. Require a non-excluded row with
provider-qualified ID and observed metadata. Preserve unknown time, direction,
account binding and missing fields. Empty/exclusion-only is inconclusive; stop before bulk.

Bulk requires a passing canary and unchanged bounds/budgets. Keep raw captures
immutable outside Git, projections and receipts separate. Never truncate to fit
legacy DTOs: use the native envelope's adapter. Preserve IDs, timestamps, labels,
selected headers, provenance, exclusions and unknowns. Reject content/credentials.

Seal each source receipt with retrieval time, fields, raw digest, bounds, cursor/page,
overlap/dedup evidence, budgets, exclusions and gaps. Blocked/incomplete isn't empty.
Reconcile delivery/bytes before retry; retain receipts/watermarks. Advance only
after contract-valid complete traversal; partial cursors aid recovery, not completeness.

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

For Google Messages, include group chat display names in the default bounded
field/approval proposal when the selected route actually exposes them. For
Messenger and Instagram via Muse, do not request or imply support for group names or membership under metadata-only
rules until an actual field-selective route is verified; the documented
participants/admin helpers are writes, not membership reads. The historical
Muse recency/group route used snippet/body-bearing payloads and is not an allowed
metadata-only fallback.

Where a verified route supports names, explicitly request them only after
per-run approval, with null when unnamed/unavailable; do not invent them. They
attach only to declared group chats/threads within the per-batch budget and are
optional. Request names that are nonblank and at most 200 characters, with at
most 100 member names per group. Saved shapes (`muse-reported-chat-recency` and
`bounded-ui-metadata-observations`) are validated in
[`messages-observations.ts`](../../src/contacts/links/messages-observations.ts); runnable
examples: [`contact-csv.test.ts`](../../src/contacts/preview/contact-csv.test.ts).
These saved-data shapes establish local projection behavior only; they do not
prove that a provider exposes the fields under metadata-only retrieval.

Exclude one-to-one titles from the browser handoff. Bodies, snippets, email
subjects and attachments are excluded from both routes. These steps do not
expand `ManualRun`. For the saved Muse text input, see [the steps below](#google-messages-via-muse).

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
| Personal WhatsApp | Exact personal input not established; Without Media TXT contains bodies. No Business, Web or bridge acquisition. See [protected adoption](contacts-sources.md#protected-adoption-handoff). |
| Personal GroupMe | Owner-operated [web export](#groupme-export); slim locally; originals remain unless the owner deletes them. |

Unexplored routes (not selected, each needing separate review): unofficial
Google Messages protocol clients, native Android Telephony queries, other
Instagram/WhatsApp APIs and unsupported messaging platforms.

### Google Messages via Muse

1. Approve the date range, fields and private save location for this run. In
   Muse on your device, ask for Google Messages SMS and RCS chat names, whether
   each chat is one-to-one or a group, participant names and phone numbers when
   reported, and each chat's latest date. Stop if the result includes message
   text, snippets or attachments.
2. Save the metadata JSON outside Git. Use schema version `1`, `dataClass:
   private`, `kind: muse-reported-chat-recency`, `source: text-messages`,
   `coverage: partial`, a retrieval timestamp (`retrievedAt`), the
   `requestedPeriod` and explicit `gaps`. Each record has `chatType` (`direct`
   or `group`), `reportedChatId` (or `null`), optional `chatName`, `participants`
   (with `name` and `id` or `phone` when reported; `id` can carry an
   international phone number), `reportedLatestSentAt`
   (the newest message in either direction, as a calendar day, ISO timestamp
   with an offset, or `null`) and
   `nativeEvidenceVerified` (the report's own flag, not independent
   verification). Leave missing names, numbers and dates as `null`.
3. Save each phone's report separately and add one `--muse "<texts.json>"`
   flag per file to `npm run contacts:csv --`. Keep every saved `--observations`
   browser batch. Heartbeat keeps all originals and uses the latest reported
   day for unambiguous matches, including the same kind and complete phone
   roster across Muse files. Existing browser participants and reviewed links
   are kept. Chat names alone do not link to a person. Sources shows each
   file's scan notes and the dated gaps supported by all Muse files. A read
   gap leaves activity unknown; it does not mean no one texted. The report
   does not add message history or direction.

### Google clients

Official `gwscli` contact search lacks phones, provider IDs and paging/sync; it
isn't a snapshot. Community `gws` is a future owner-approved read-only People
route, not verified live access. OAuth setup is a separate owner action. Never
request/extract credentials; use minimum scopes, inspect identity scopes,
disable optional telemetry and don't call search unions complete.

### Native Meta exports

Even without media, these exports contain content. Under the [manual policy](../privacy.md#owner-authorized-manual-v0-retrieval),
obtain bounded owner approval for profile, route, raw acquisition, settings and private
local handling. No remote processing or private import. Reuse the approved signed-in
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

Muse uses external inference/telemetry and needs per-run cloud approval.
Recency/group reads expose snippets and bodies; a metadata-only route is
unverified, not auth-failed. Participant/admin helpers write, not read.
Only the [bounded exception](../privacy.md#bounded-processor-access-exception)
can allow content access. Reconcile unconfirmed delivery before retry.

The [preview contract](contacts-preview.md#chat-recency-groups-and-the-connections-map)
defines accepted recency envelopes. V2 account and role evidence must be null,
text or an object containing only `source`; remaining references only
`nativeChatId`. Partial recency proves neither counts nor complete history.
Project only explicit owner-sent time; never auto-bind identities.

Prefer one private JSON via native Download for already delivered replies,
correlating request/reply IDs, owner and head evidence with fixed bounds and
checkpoints; make no new reads. Verify exact envelopes, IDs and payloads, not
labels. Hash downloaded file and displayed code separately; line endings may
differ. Cached consolidation and projection do not prove fresh collection.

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