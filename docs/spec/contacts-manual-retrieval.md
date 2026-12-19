# Manual metadata retrieval V0

Owner-authorized scope: a user invokes each bounded one-off retrieval in a
**local Heartbeat project session**, using an already available source tool and
its normal client authentication. No new OAuth connector, backend, bridge,
background sync or future privacy-control platform is required. Development and
review use mocks only. Policy: [manual V0 retrieval](../privacy.md#owner-authorized-manual-v0-retrieval).

[Per-source routes](#per-source-routes) are not live-access proof; the gates
below apply before actual acquisition/storage.

## Owner walkthrough

1. Open a local agent session in this checkout. Invoke the `contacts-retrieve`
   skill using your client's skill command, or ask the agent to read and follow
   [`.agents/skills/contacts-retrieve/SKILL.md`](../../.agents/skills/contacts-retrieve/SKILL.md)
   for a manual metadata retrieval. The skill is not a shell command or a hosted
   automation.
2. Privately specify the exact source/account, allowed metadata fields,
   start/end/time-zone/as-of, finite page/record budget and fresh output location.
   Approve this run after the skill inspects actual tool schemas. Auth in the
   source tool's client Sign in UI, never by pasting secrets into the session.
   Missing auth produces `requires_setup`; no structured metadata operation,
   selective-field access, stable IDs or safe processing route produces
   `unsupported` with the missing capability named. Other approved sources may
   proceed; neither outcome is an empty source.
3. Choose a fresh private local output directory under the
   [manual storage policy](../privacy.md#owner-authorized-manual-v0-retrieval).
   For Muse, cloud/AI processing approval is an additional gate, not evidence
   of field-selective capability. Use only an actually verified metadata-only
   operation unless the owner separately approves a bounded processor-access
   exception under the [privacy policy](../privacy.md#bounded-processor-access-exception).
   That exception is not metadata-only and cannot be inferred from metadata
   output fields.
4. Inspect the saved `manual-handoff.json` **locally**, including each account's
   tool provenance, actual record IDs/timestamps, requested bounds, coverage,
   unknowns and unfinished cursors. Do not upload it, add it to an
   [agent-app artifact store](../privacy.md#agent-app-artifact-stores), put it
   under Git or paste it into chat. Exit 2 is a usable partial bundle, not success
   for unavailable sources. To resume, approve a new bounded invocation and use a
   new directory; the saver never fetches, resumes or overwrites automatically.

**Owner live trial still required:** discover skills, sign in, verify
operation/fields and processing/output boundary, then approve one bounded real
handoff. Synthetic tests or Muse prose cannot prove this.

## Capability canary, bulk retrieval and closeout

Authentication proves only that the selected client is signed in. Before a
content read, verify the approved metadata-only operation against actual fields,
stable IDs, cursors and omissions. A schema, operation name or browser request
does not prove provider-side support. Muse prose or JSON-looking output is not
enumeration evidence; require structured records and preserve provenance.
Otherwise classify capability/coverage as unknown or partial, or the route as
unsupported. Never broaden fields or switch routes to fill omissions.

If processing accesses content to produce metadata, the route is not
metadata-only. Stop and use the concrete per-run proposal and direct-owner
continuation in the [bounded processor-access exception](../privacy.md#bounded-processor-access-exception).
That approval covers only disclosed inputs and this run; it proves no field
selector, does not make content access metadata-only, and authorizes no saved
content, other source or schedule.

After scope approval, canary the exact path: selected response, immutable
private bytes, versioned adapter, validated handoff and saved-data projection.
Require a selected, non-excluded row to survive with provider-qualified ID and
observed metadata; retain unknown timestamps, direction, account binding,
exclusions and missing fields. Zero rows or exclusions-only are inconclusive,
not evidence of no history; stop before bulk. Synthetic fixtures prove local
plumbing only.

Only after a passing canary may bulk proceed, within the approved bindings,
fields, bounds and finite budgets. Keep raw captures immutable outside Git;
store versioned projections and receipts separately. Never truncate raw input
to fit a legacy DTO. Use a distinct adapter for a different native envelope;
preserve supported IDs, timestamps, labels, selected headers, provenance,
exclusions and unknowns. Reject content/credential fields; never widen the
allowlist.

Close out sources separately. Before sealing each immutable receipt, verify
retrieval time, fields, raw digest, bounds, cursor/page and overlap/dedup
evidence, budgets, exclusions and gaps. Missing, failed, auth-blocked or
incomplete is not empty. Reconcile delivery and saved bytes before retry;
preserve receipts/watermarks. Advance only after contract-valid complete
traversal. A confirmed partial cursor aids recovery, never completeness.

## Recurring retrieval

Recurring retrieval is not implemented. See the [privacy requirements for any
future implementation](../privacy.md#recurring-metadata-retrieval).

## Exact local handoff boundary

`npm run contacts:retrieve-save -- --input <projected-run.json> --output <existing-directory>`
validates a locally projected `ManualRun` and atomically publishes
`manual-handoff.json` without clobbering. It does not authenticate, fetch,
inspect a tool, grant consent, certify provider completeness, purge data or
import anything. Its input is already private: projection and safe placement precede this
command; keep it under the same retention/deletion boundary as the output.

`ManualRun` shape and saver field allowlist:
[`manual-retrieval.ts`](../../src/contacts/review/manual-retrieval.ts)
(`validateManualRun`, `validateHandoff`); runnable examples:
[`manual-retrieval.test.ts`](../../src/contacts/review/manual-retrieval.test.ts).
Every requested source is listed, including unavailable ones. `private` is for
actual retrieval only; `synthetic` is for fixtures. Complete status requires
complete declared coverage, no gaps and exhausted pagination; exhaustion alone
does not establish complete provider history. `operation` and `responseRefs`
are actual read-only locators, never payloads, secrets, queries or fabricated
citations. `retrievedAt` is not an event or last-contact time.

The saver's field allowlist (above) covers identity, thread, membership and
event metadata only: no display names/titles, arbitrary provider fields,
subjects, snippets, bodies, notes or credentials. Requested paths must also be
approved for that source/run. The helper is an envelope/field check, **not**
importer reconciliation. Do not invent missing fields; a count-only tool cannot
populate record-level events. Google identity snapshots do not establish past
membership or activity.

### Default group-name request for supplemental retrievals

For Google Messages, include group chat display names in the default bounded
field/approval proposal when the selected route actually exposes them. For Muse,
do not request or imply support for group names or membership under metadata-only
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

Exclude one-to-one titles, bodies, snippets, email subjects and attachments.
Google Messages stays in its separate owner-operated browser session, not Muse.
Their privacy status is in the [privacy policy](../privacy.md#approved-local-contacts-and-dashboard-design)
and display in the [preview contract](contacts-preview.md); this does not expand
`ManualRun` or importer allowlists.

Real handoffs are **not currently importable**: `collect.ts` and private
adapters/reducers still fail closed with `private_collection_disabled` or their
existing private denial. No flag changes that and real input must never be
relabeled synthetic. This V0 stops before identity reconciliation, aggregation,
reports or UI; future private import must separately satisfy its own controls.

## Processing and failure semantics

Permitted routes and limits are in the
[manual policy](../privacy.md#owner-authorized-manual-v0-retrieval). A remote-AI
prompt, prose count or JSON-looking answer alone is not stable provider-record
evidence; a route that cannot preserve the approved boundary is unsupported.

For the separately approved Google Messages Web trial, follow the
[owner-operated browser exception](../privacy.md#owner-authorized-manual-v0-retrieval).
Use the browser's configured zone without another time-zone question. Ambiguous labels
and list activity cannot become message events or "last sent" dates.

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

On auth failure stop that source and request its normal client sign-in; never
extract credentials or use another account. On a budget, paging, field or history
limit save observed supported metadata as partial with specific gaps. Never
convert failure to zero history. Storage/validation failure exits 1 with a
sanitized diagnostic and no published bundle; fix locally and choose a fresh
output after approval when retrieval must be repeated. No source writes, sending, device access, source setup installation or
scheduler activation are part of one-off V0.

Synthetic tests use mocked tool responses.

## Per-source routes

Investigate sources independently; one unavailable source must not stop another
approved source. Prefer inspected tools to new backends, bridges or OAuth
implementations, and propose one bounded run once a route is viable. Account
bindings, approvals, records and operational files stay private.

| Source | Selected route / remaining limit |
| --- | --- |
| Android texts | Owner-operated Google Messages Web browser session; the [XML converter](contacts-sources.md#text-messages-015016) stays synthetic-only. |
| Google contacts | Supplied CSV or saved People snapshot now; full read-only People refresh is future work, first trial at most ten contacts/one page. |
| Gmail | Official `gwscli` metadata-only support; follow the [thread expansion and pagination limits](contacts-sources.md#official-gwscli-metadata-retrieval) and native [email contract](contacts-sources.md#email-metadata-013014). MBOX and Muse Gmail are never implicit fallbacks. |
| Personal Messenger / Instagram | Separately approved [native Meta exports](#native-meta-exports) contain content, not metadata alone. Muse recency/group fetch-and-filter also accesses snippets/bodies; field-selective capability remains unverified, not auth-failed. Saved-evidence projection proves no source capability. Keep Instagram separate; never relabel it Messenger. |
| Personal WhatsApp | Metadata-only local export alternatives, not Business migration or pairing. |
| Personal GroupMe | Owner-operated [web export](#groupme-export) in the app browser panel; the full-content archive is slimmed locally to metadata, then deleted. |

Unexplored routes (not selected, each needing separate review): unofficial
Google Messages protocol clients, native Android Telephony queries, other
Instagram/WhatsApp APIs and unsupported messaging platforms.

### Google clients

Official `gwscli` contact search is search-only (no phones, provider IDs or
paging/sync) and cannot supply a full snapshot. The owner approved community
`gws` as the future full read-only People transport; no live access is proved.
OAuth client registration, API enablement and sign-in are separate owner
actions; never request pasted tokens or extract credentials. Use minimum
service scopes, inspect any extra identity scopes before login, disable
optional `gwscli` telemetry and never call a union of searches complete.

### Native Meta exports

These are content-bearing exports, even with media excluded. Require separate
bounded owner approval for the exact profile, route, raw-content acquisition,
settings and private local handling under the [privacy policy](../privacy.md#owner-authorized-manual-v0-retrieval).
These instructions authorize no acquisition, remote processing or private import.
Reuse the approved authenticated browser profile/tab; a new canvas may be signed
out. No iMazing, third-party extension, phone pairing or local bridge is needed
for these native routes.

#### Accounts Center: Facebook or Instagram

1. Open [Download your information](https://accountscenter.facebook.com/info_and_permissions/dyi).
   Select only the approved Facebook profile and **Messages** category; uncheck
   every other category. Choose **All time**, **JSON**, **Lower-quality media**
   and **Export to Device Once**. An Instagram export is a separate request for
   one explicitly selected Instagram profile; leave other profiles/products untouched.
   **Lower-quality media** is not a no-media option: Messages-only exports can
   contain attachments. Approval must cover accompanying media; do not open or
   process it during JSON validation.
2. Select categories sequentially: batched clicks can lose selection state.
   Read back the final profile, sole category, date range, format and media
   settings before submitting. Recreating the wizard resets defaults to all
   categories, **Last year**, **HTML**, **Medium**; never assume settings survived.
3. Submit **Start export** once. If the outcome is uncertain, inspect **Current
   activity** before retrying. **Requested** / being prepared confirms acceptance,
   not a downloaded archive. Native ready archives expire after four days.
4. Once **Current activity** shows **Available downloads**, choose **Download**,
   then **Download** in the native **Download your files** dialog. A single-file
   export shows **File 1 of 1**. Confirm the actual local ZIP before retrying.

Instagram's route has succeeded through download, preserved-copy digest
verification and JSON parsing. Facebook's route is accepted/preparing only,
without a verified download. Heartbeat importer compatibility remains unverified
for both.

#### Messenger encrypted message storage

1. In Messenger, open **Settings/help/more > Privacy & safety > End-to-end
   encrypted chats > Message storage > Download message storage data**, or the
   native [secure-storage download page](https://www.facebook.com/secure_storage/dyi).
   Choose **Messages** only, leave **Media** unchecked and select **From account
   creation** (shown as **All time**). JSON is the fixed native output.
2. Authentication is owner-only, directly in Meta. Normal Facebook login does
   not satisfy export-specific reauthentication. Preserve the exact native
   password prompt for owner entry and **Continue**; do not navigate away or
   recreate the wizard. Never collect/log passwords or PINs.
3. **Download file** may remain disabled for minutes before **Some messages are
   missing / Enter your PIN to restore your chat history** appears. Let the
   owner restore with their existing Messenger PIN. Never choose **Forgot PIN**,
   reset storage or infer restored history merely because the prompt disappears.
   Inspect native state before retrying. After restore, enabled **Download file**
   can require a separate Facebook password challenge, also completed by the owner.
4. When **You can start downloading your message storage data now** appears,
   click its single enabled **Download** once. **Finding your encrypted chats**,
   **Still looking for older chats** and **Requesting file** mean preparation is
   continuing: keep this tab open. Do not shortcut discovery with **Download
   chats found so far**; it produces partial history. Wait for native completion.
5. Confirm **Export complete** and the actual local download separately.
   `messages.zip` can arrive in normal browser Downloads: it is a ZIP containing
   JSON, not necessarily a standalone `.json` file.

Native encrypted download and full archive JSON parsing have succeeded.
**All time** can still yield bounded stored history. Native chat totals need
not equal archive collection totals; an unexplained difference remains a gap,
not reconciliation evidence. Neither provider completion, parse success nor a
disappeared PIN prompt proves complete account history or a complete encrypted backup.

#### Private preservation and validation

Follow the [download destination boundary](#processing-and-failure-semantics).
Preserve the exact downloaded ZIP as a no-clobber original in an approved
external private folder, outside Git and agent-app artifact stores, including
Library. Calculate SHA-256 and verify the preserved copy matches the download.
Do not upload the archive or copy bodies, identities or owner-specific paths
into source, replies or public artifacts.

Under separately approved local handling, bound ZIP/JSON structure inspection;
check archive integrity and JSON parsing without printing content. Record
unknowns privately. Parse success does not validate timestamps, sender/direction
evidence or Heartbeat compatibility. Secure-storage and Accounts Center schemas
must be checked separately; do not assume interchangeability or concatenate
their overlapping histories.

Keep any approved metadata-only projection separate from the immutable raw
archive. The [Messenger converter](contacts-sources.md#messenger-017018) is
**synthetic-only**: its CLI accepts only `--synthetic-request` and rejects
`dataClass: private` with `private_conversion_disabled`. Never bypass this guard
or relabel Instagram as Messenger. Neither native download procedure authorizes
a real import; compatibility and successful import remain unproven. Meta exports
are interaction evidence,
not a replacement for the [Sheet-backed directory](contacts-identity-review.md#sheet-backed-canonical-directory).

### GroupMe export

The owner [approved](../privacy.md#contacts-010-owner-approved-policy) GroupMe and
transient local export parsing on 2026-12-19. **Export Data** has no data-set or
conversation filter: it always includes profile, devices, usage data, every group
and DM, messages and attachments. Each run's approval must cover that media,
which is never opened. The owner signs in; the agent drives the app browser panel.

1. Probe downloads with a synthetic `data:` link: files must land only in the
   Windows `Downloads` folder, with no copy in an agent-app artifact store.
2. Open `https://web.groupme.com/signin` for owner sign-in, then **Account menu >
   Settings > Export Data**. Before every page read, hide all elements outside
   the dialog so chat names and previews stay out of tool output.
3. Click **Create Export** once with the panel's native click; scripted clicks
   are ignored and repeats register extra attempts. Use **Refresh** until
   **Ready** lists **Data pt N** buttons (about five minutes). Never press
   **Create Export** again: it replaces the ready export.
4. The panel allows one automatic download per page. For each part, navigate to
   `https://web.groupme.com/chats` again, reopen **Export Data** and click the
   next **Data pt** once; parts arrive as `0000N.zip`. Never put the signed
   download link in tool calls or output.
5. Move each part unchanged into a fresh private folder and record its SHA-256
   before and after the move.
6. Run `contacts:retrieve-save --groupme <every 0000N.zip> --output <new empty
   private folder>`. It lists every part, refuses files present in two parts,
   extracts only `<id>/conversation.json`, `<id>/message.json` and
   `profile/profile.json` to a temporary folder it always deletes, writes
   allow-listed copies plus `groupme-slim-report.json`, and checks them with the
   importer's projection (exit 0 passed, 2 failed).
7. Confirm the report's part digests match step 5, then delete the raw parts if
   the owner chooses. Report counts only.

In the first real export, messages were in the first two parts and the last held
only media. Group `conversation.json` gives each member's `muted` flag and the
owner's `muted_until`; indefinite mutes use a sentinel past year 9999. DM
`conversation.json` is a `chat` summary with last-message text and is never read;
DM mute is not exported. Owner-muted groups are excluded at import and counted,
and `deleted_at` stubs are unsent, not activity. Private import stays disabled.

### Muse

Muse runs in a cloud VM with external inference/telemetry; canvas, read-only,
JSON and training opt-out are not on-device-only. Each run needs approval under
the [manual policy](../privacy.md#owner-authorized-manual-v0-retrieval). Track
access, submission, confirmed delivery, returned records and persistence
separately. **Delivery not confirmed** is not a source call. Reconcile before
retry; until records are saved say **Muse data not yet retrieved**, not zero.

Root/thread/message help has no field selector; participant/admin helpers are
add/remove writes, not roster reads. No runtime schema is published. Documented
methods do not establish metadata-only support, but do not prove alternatives
impossible. Keep this request's capability unverified, not auth-failed.

The reported recency/group route fetches snippet/body-bearing payloads;
filtering afterward is not content-free. Do not use it under metadata-only
rules. No processor exception is granted here; any exception needs direct
approval for one concrete run. Saved recency snapshots are partial/unverified:
sent times are not counts, complete history or member activity, and the adapter
does not establish source capability. These limits do not block independently
authorized Gmail or Google Messages work.

The reader accepts `muse-reported-chat-recency` v1 and
`muse-selected-sourceReply-evidence` v2. V2 retains operation, account/self,
window, distinct IDs, nullable roles, timestamps, cursors, counters, references,
unknowns and original bytes. Unrecognized fields are rejected; account and role
evidence must be null, text or an object containing only `source`, and remaining
references must contain only `nativeChatId`. Inputs outside that schema are not
silently rewritten or accepted. Projection uses explicit owner-sent times only;
identities never auto-bind. V2 is partial/unverified, not source-capability
proof or per-message history.

**Preferred:** one complete structured JSON report via native Download; keep
scope/limits fixed, with bounded checkpoints, counts and coverage/unknown
validation. Correlate exact request/reply IDs and newest-head/owner-ID evidence;
reuse delivered replies only. Prompt: “Consolidate delivered replies for
[scope/budget] only; include request IDs, coverage/unknowns and checkpoints;
validate [expected records]. Return one JSON for native Download; make no new
reads.” Fall back to smaller private exports; never invent artifact links or
claim fresh-source capability.

Measured packaging-only continuation reconciled an unconfirmed request,
then consolidated five already-delivered replies into one ~10.6 KB JSON file via
native Download. Offline comparison found exact equality for all five payloads,
including unknowns/evidence. This verifies cached consolidation and one
download—not fresh collection, full-source coverage, independent call metering
or a server artifact API. Validate stable IDs, exact envelope and payloads—not
regenerated labels. Keep bytes unchanged; hash file/displayed code separately
(line endings/final LF differ). Preserve private partial checkpoints; unresolved delivery and
unsupported fresh-source capability remain unknown, not complete. Acquisition
and local projection are separate canaries.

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