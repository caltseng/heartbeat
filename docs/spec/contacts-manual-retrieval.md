# Manual metadata retrieval V0

Use the [import guide](../import-data.md) for saved files and
[contacts-retrieve](../../.agents/skills/contacts-retrieve/SKILL.md) in a
**local Heartbeat project session** under the [manual policy](../privacy.md#owner-authorized-manual-v0-retrieval).
Use mocks for development/review; only an approved real trial proves capability.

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

## Exact local handoff boundary

Use the selected route's saved format. The projected-run command below does
not wrap browser observations, Muse reports, native Gmail or WhatsApp
metadata batches, or native downloads in `ManualRun`.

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
them. Names must be nonblank and at most 200 characters. Browser observations
allow at most 100 distinct participants per chat. No direct titles in browser
handoffs; no bodies, snippets, subjects or attachments in either output. This
does not expand `ManualRun`.

Messenger and Instagram's Muse routes exposed content; don't request groups or
membership under metadata-only approval. Their participant/admin helpers write.
[`messages-observations.ts`](../../src/contacts/links/messages-observations.ts)
validates saved shapes; [fixtures](../../src/contacts/preview/contact-csv.test.ts)
prove projection, not provider capability.

Real `ManualRun` handoffs stop before import; see the
[importer gate](../privacy.md#existing-importer-enforcement-synthetic-only).

## Processing and failure semantics

For Google Messages Web, follow the [browser exception](../privacy.md#bounded-processor-access-exception).
Use the configured zone. Ambiguous labels and list activity aren't message
events or "last sent" dates.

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

Canary automatic downloads with a synthetic link before sign-in: verify the
private destination and no agent-app copy. Move only the exact named file,
unchanged; reference it from a separate projection. A native picker needs the
owner to save. Verify file and bundle before reporting success. Use a fresh
capture/output for new bounds (`custom` for 14 days).

Distinguish auth (`ready`, `requires_setup`, `unsupported`) from capability and
prepared/sent/confirmed/durable delivery. Stop an auth-failed source for owner
sign-in; continue other approved sources. Save supported records with specific
gaps. Storage/validation failure exits 1 with sanitized diagnostics and no
bundle; repeat only with fresh approval and output.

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
Both Muse phone sources allow at most 100 participants per chat, excluding the
owner in the query. For a known oversized roster, omit only that group from
the generated `records`, report the limit in `gaps`, and keep the other
supported chats with `partial` coverage. Do not truncate or split the roster
or edit a saved original to make it pass validation. This per-chat limit is
separate from each route's chat budget.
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