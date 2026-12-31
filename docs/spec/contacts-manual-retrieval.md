# Manual metadata retrieval V0

Use the [import guide](../import-data.md) for saved files and
[contacts-retrieve](../../.agents/skills/contacts-retrieve/SKILL.md) in a
**local Heartbeat project session** under the [manual policy](../privacy.md#owner-authorized-manual-v0-retrieval).
Use mocks for development/review; only an approved real trial proves capability.

## Capability canary, bulk retrieval and closeout

Before access, verify fields, stable IDs, cursors and omissions. Only structured,
provenanced records prove enumeration; otherwise report unknown/partial coverage
or unsupported capability. Don't widen fields or switch routes. Content requires
the [bounded processor exception](../privacy.md#bounded-processor-access-exception).

Bulk requires a passing canary: one eligible provider-qualified row from immutable private
bytes through adapter, handoff validation and projection. Empty/excluded rows
are inconclusive; keep bounds/budgets unchanged. Native adapters preserve IDs,
dates, labels, selected headers, unknowns and provenance without truncation.
Separate originals, projections and receipts; reject content and credentials.

Record retrieval time, fields, digest, bounds, cursors/pages, overlap/dedup,
budgets, exclusions and gaps. Reconcile delivery/bytes before retry. Retain
receipts and watermarks; advance only after valid complete traversal. Partial
cursors support recovery only.

## Exact local handoff boundary

`npm run contacts:retrieve-save -- --input <projected-run.json> --output <existing-directory>`
validates projected `ManualRun` only, atomically saving `manual-handoff.json`
without overwriting. Browser observations, Muse reports, native Gmail/WhatsApp
metadata batches and downloads keep their own formats. No auth, fetching, tool
inspection, consent, completeness certification, purge or import. Protect input
first; input/output share retention and deletion scope.

See [`validateManualRun`/`validateHandoff`](../../src/contacts/review/manual-retrieval.ts)
and [examples](../../src/contacts/review/manual-retrieval.test.ts). List all requested sources,
including unavailable ones. Classify actual retrieval as `private`, fixtures as `synthetic`.
Completeness requires declared complete coverage, no gaps and exhausted pages.
`operation`/`responseRefs` are real read-only locators, not payloads, secrets,
queries or invented citations. `retrievedAt` isn't event or contact time.

Allow only approved identity, thread, membership and event fields. Exclude display names/titles,
extra provider fields, subjects, snippets, bodies, notes and credentials. Validation isn't
reconciliation. Counts aren't events; Google identity snapshots don't prove historical membership or activity.

### Default group-name request for supplemental retrievals

With per-run approval, request Google Messages group names and membership via
browser or [owner-run Muse](#google-messages-via-muse). Names must be nonblank,
at most 200 characters, or null if unavailable. Browser: at most 100 distinct
participants per chat; no direct titles. Neither route includes bodies, snippets,
subjects or attachments, or expands `ManualRun`.

Messenger and Instagram Muse exposed content; metadata-only approval excludes
group/membership requests. Participant/admin helpers write.
[`messages-observations.ts`](../../src/contacts/links/messages-observations.ts)
validates saved shapes; [fixtures](../../src/contacts/preview/contact-csv.test.ts)
prove projection, not provider capability.

Real `ManualRun` handoffs stop before import; see the
[importer gate](../privacy.md#existing-importer-enforcement-synthetic-only).

## Processing and failure semantics

Google Messages Web follows the [browser exception](../privacy.md#bounded-processor-access-exception)
and configured zone. Ambiguous labels and list activity aren't events or last-sent dates.

Scroll beyond initially rendered messages within budget. Deduplicate snapshot-local
IDs and disclose budget/no-progress stops. Incomplete scrolling/parsing doesn't
prove unavailability.

Without exact timestamps/identities, save partial thread references with
snapshot-local IDs, unknown coverage and empty events (not zero interaction).
Separate metadata-only UI observations may contain ID, direction, transport and
date labels. Never canonize uncertain labels or reuse a divider's clock across messages.

With explicit owner approval, save inferred days separately with original labels,
row provenance, browser zone, inference basis, missing-year assumptions and day
precision. Reject impossible dates/weekday mismatches; handle year rollover
chronologically. Window membership: inside/outside/boundary-overlap (candidate
only)/unknown. Neither year heuristics nor outgoing flags verify native time, sending or activity.

Before sign-in, canary a synthetic download to verify private destination and
no agent-app copy. Move only the exact named file, unchanged; reference it from
a separate projection. Owner saves via native picker. Verify file and bundle.
New bounds need fresh capture/output (`custom` for 14 days).

Separate auth (`ready`, `requires_setup`, `unsupported`), capability and
prepared/sent/confirmed/durable delivery. Pause auth-failed sources for owner
sign-in; continue other approved sources. Save supported records with specific
gaps. Storage/validation failure: exit 1, sanitized diagnostics, no bundle.
Repeat only with fresh approval and output.

## Per-source routes

Prefer inspected clients; propose one bounded run once a route is viable.

| Source | Selected route / remaining limit |
| --- | --- |
| Android texts | Owner-operated Google Messages Web browser session or [owner-approved Muse text recency](#google-messages-via-muse); the [XML converter](contacts-sources.md#text-messages-015016) stays synthetic-only. |
| Google contacts | Supplied CSV or saved People snapshot now; full read-only People refresh is future work, first trial at most ten contacts/one page. |
| Gmail | Official `gwscli` metadata-only support; follow the [thread expansion and pagination limits](contacts-sources.md#official-gwscli-metadata-retrieval) and native [email contract](contacts-sources.md#email-metadata-013014). MBOX and Muse Gmail are never implicit fallbacks. |
| Personal Messenger / Instagram | [Native Meta exports](#native-meta-exports) or [bounded Muse reports](#muse); neither proves metadata-only access. |
| Personal WhatsApp | [Already-read Web chats or reviewed iPhone TXT](contacts-sources.md#whatsapp-019020), or [owner-run Muse](#whatsapp-via-muse); save only approved metadata. No Business or bridge access. |
| Personal GroupMe | Owner-operated [web export](#groupme-export); slim locally; originals remain unless the owner deletes them. |

Unexplored routes (not selected, each needing separate review): unofficial
Google Messages protocol clients, native Android Telephony queries, other
Instagram/WhatsApp APIs and unsupported messaging platforms.

Saved `muse-reported-chat-recency` v1 reports for Instagram store the username
in `participants[].name` and the numeric Instagram user ID in
`participants[].id`. Unknown values are null. Native Instagram exports can
put a display name in the same field and do not supply username evidence there.

### Google Messages via Muse

Use the [owner's phone query](../import-data.md#google-messages-via-muse) under
the [processor exception](../privacy.md#bounded-processor-access-exception).
[`readMuseRecency`](../../src/contacts/links/messages-observations.ts) validates
private v1 `muse-reported-chat-recency`, source `text-messages`, partial coverage
with nonempty `gaps`, nullable unknowns and offset timestamps or calendar-day
recency. A reported `nativeEvidenceVerified` flag never verifies native evidence.
Both Muse phone queries exclude the owner and cap rosters at 100, separate from
chat budgets. Omit only known oversized groups from `records`, report them in
`gaps`, and retain other supported chats with `partial` coverage. Never truncate
or split rosters or edit saved originals to pass validation.
See the [preview contract](contacts-preview.md#chat-recency-groups-and-the-connections-map)
for merging and display.

### WhatsApp via Muse

Approve the account, window, fields, chat budget and private destination
separately for each run. Use the [WhatsApp phone query](../../.agents/skills/contacts-whatsapp-activity/muse-phone-query.txt).
Save one metadata-only `muse-reported-chat-recency` file (`source: "whatsapp"`)
per phone. Stop if a reply includes messages or attachments. With separate
import approval, pass each unchanged file with `--muse`. Keep earlier Web and
iPhone batches; a missing or unread chat is not evidence of no contact.

### Google clients

Official `gwscli` search lacks phones, provider IDs and paging/sync; search
unions aren't snapshots. [Community `gws`](../decisions.md#local-contacts-and-dashboard-direction-2026-11-26)
is an unverified future People route. Owner OAuth setup is separate; inspect
minimal scopes and disable optional telemetry.

### Native Meta exports

Get [bounded approval](../privacy.md#owner-authorized-manual-v0-retrieval) for
profile, route, settings, raw acquisition (including attachments) and local handling.
Reuse the approved signed-in tab; new canvases may be signed out. No remote
processing, iMazing, extensions, pairing or bridges. Import only via a
[protected run](contacts-sources.md#protected-native-meta-run). Follow the
[owner steps](../import-data.md#native-meta-export-details) for Accounts Center
and encrypted Messenger. Native/archive count differences remain gaps even
after successful download and parsing.

#### Private preservation and validation

Follow the [download boundary](#processing-and-failure-semantics); verify the
original's SHA-256 against the download. With separate local authority, bound
integrity/JSON checks and print no content. Validate clocks, roles and schemas
separately; don't concatenate overlapping histories. The [Messenger converter](contacts-sources.md#messenger-017018)
accepts only `--synthetic-request`; private fails `private_conversion_disabled`.
Neither acquisition route authorizes import. Never relabel Instagram or replace the
[Sheet directory](contacts-identity-review.md#sheet-backed-canonical-directory) with export identities.

### GroupMe export

Follow [GroupMe import steps](../import-data.md#groupme). Approve transient parsing
and attachment acquisition; don't open attachments or expose signed links.
Use native clicks with chat content hidden outside the dialog; reopen the
dialog between parts if needed. Follow the [download boundary](#processing-and-failure-semantics)
and verify SHA-256 across moves and against the report. Slimming rejects
duplicate parts and removes temporary extracts.

Check before slimming and [again before protected import](contacts-sources.md#protected-native-meta-run).
`--check` writes nothing; report source/field/rule counts only. Exit 0 permits
repairs; exit 2 blocks. Keep originals local.

Groups keep member names/nicknames, avatars and mute state (`muted_until`: future
sentinel). DM conversation data keeps only `other_user` name/avatar.
Count and exclude owner-muted groups; deleted stubs aren't activity.

### Muse

Approve inference/telemetry under the
[processor exception](../privacy.md#bounded-processor-access-exception).
Meta field-selective capability is unverified, not auth-failed. Projection
proves no source access or coverage.

V2 role/account evidence allows null, text or `{source}`; remaining references
only `nativeChatId`. Use the existing login and a fresh canvas/native textarea;
send only the approved request. Prefer one private native JSON download without
per-batch round-trips or new reads; verify request/reply IDs, scope and exact
payloads. Hash file and displayed code separately (line endings may differ).
Reconcile unconfirmed delivery before retrying. Cached packaging proves no reads.

### Current profile pictures

See the [one-round privacy boundary](../privacy.md#owner-requested-one-round-facebook-profile-pictures)
and [photo checklist](../../.agents/skills/contacts-profile-photos/SKILL.md).
[`contacts:photos`](../../src/contacts/links/profile-photos.ts) saves observed
Facebook-CDN rasters to a fresh external gallery (exit 2 partial, 1 no output).

## Local contacts store and dashboard: selected design

Evidence does not own [canonical identities](contacts-identity-review.md#sheet-backed-canonical-directory)
or [curated records](contacts-curated-records.md). CSV IDs bind exact export
bytes; changes need explicit reconciliation. Importing contacts cannot identify
opaque Messages chats. Give each source one browser/output owner.

"Last messaged" requires successfully sent direct evidence with a recipient;
it is not dashboard last contact or a confirmed meaningful connection. Proposed
defaults (`30d`, IANA zone, fixed as-of, 50 pages, 5,000 records, 6,000 calls per
source) are not approval. Verify a selective route or record a concrete
alternative/decision per source.