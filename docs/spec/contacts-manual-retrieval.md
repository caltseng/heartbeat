# Manual metadata retrieval V0

Owner-authorized scope: a user invokes each bounded one-off retrieval in a
**local Heartbeat project session**, using an already available source tool and
its normal client authentication. No new OAuth connector, backend, bridge,
background sync or future privacy-control platform is required. Development and
review use mocks only. Policy: [manual V0 retrieval](../privacy.md#owner-authorized-manual-v0-retrieval).

[Per-source routes](#per-source-routes) are not live-access proof; the gates
below apply before actual acquisition/storage.

## Implementation status

Landed local behavior includes recurring-authorization validation, read-only
planning, bounded result validation, immutable private receipts, and checkpoint
and retry-state handling. The recurring plan/save commands do not authenticate,
read provider data or activate a scheduler. The versioned saved-evidence
adapters and synthetic tests prove local projection behavior only. Live
authentication, actual selected-field support and a nonempty end-to-end canary
remain unverified until separately authorized. Weekly scheduler activation is
a distinct owner action, not an outcome of this code change.

## Owner walkthrough

1. Open a local agent session in this checkout. Invoke the `contacts-retrieve`
   skill (`.agents/skills/contacts-retrieve/SKILL.md`), for example
   `/contacts-retrieve` in GitHub Copilot or `$contacts-retrieve` in Codex.
   If the client has not refreshed repository skills, reopen the session;
   the equivalent explicit instruction is: "Use the contacts-retrieve skill in
   this Heartbeat checkout for a manual metadata retrieval." The skill is not a
   shell command or a hosted automation.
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
   unknowns and unfinished cursors. Do not upload it, add it to Library, put it
   under Git or paste it into chat. Exit 2 is a usable partial bundle, not success
   for unavailable sources. To resume, approve a new bounded invocation and use a
   new directory; the saver never fetches, resumes or overwrites automatically.

**Owner live trial still required:** client skill discovery, source sign-in,
inspected tool operation/field support, the approved processing/output boundary
and one owner-approved bounded real handoff. Synthetic tests cannot establish
these. A Muse name or narrative query is not structured metadata evidence.

## Capability canary, bulk retrieval and closeout

Authentication proves only that the selected client is signed in. Before a
content read, verify the approved operation is metadata-only and compare the
requested fields with the actual response shape, stable IDs, pagination/cursors
and per-record omissions. A tool schema, operation name or natural-language
browser request alone does not establish provider-side field support. For Muse,
prose or JSON-looking model output is not proof of provider enumeration; require
structured returned records and preserve their provenance, otherwise classify
the capability or coverage as unknown/partial or the route as unsupported.
Never use a broader field set or alternate route to fill omissions.

If a selected operation makes the processor access content in order to produce
metadata output, it is not a metadata-only route. Do not proceed under the
metadata-only approval; use the concrete, per-run proposal and direct-owner
continuation described in the [bounded processor-access exception](../privacy.md#bounded-processor-access-exception).
That approval applies only to the disclosed inputs and run. It does not prove a
field selector exists, turn content-bearing access into metadata-only, or
authorize content in saved outputs, another source, or a schedule.

After scope approval, use a small bounded canary through the exact end-to-end
path: selected source response, immutable private raw bytes, the versioned
source-evidence adapter, validated save/handoff, and the existing saved-data
projection. The canary must include at least one selected, non-excluded row
that survives projection with its provider-qualified ID and observed metadata.
Verify that unknown timestamps, direction, account binding, excluded candidates
and missing fields remain explicit. A zero-row or exclusions-only canary does
not demonstrate per-row acceptance and is not evidence that the source has no
history; stop without bulk and report that the canary is inconclusive. A
synthetic-only fixture verifies local plumbing, not live-source capability.

Only after that canary passes may the approved bulk run proceed, using exactly
the approved source bindings, fields, bounds and finite budgets. Keep raw source
captures immutable and outside Git; write parsed projections and receipts as
separate versioned artifacts. Do not truncate or rewrite raw input to fit a
legacy DTO. Use a distinct adapter version when the native envelope differs;
preserve supported provider IDs, timestamps, labels, selected headers,
retrieval provenance, exclusions and unknown evidence. Reject unsupported
content or credential fields rather than widening the legacy allowlist.

Close out each source separately. Verify its actual retrieval time, selected
fields, raw-file digest, bounds, cursor/page evidence, overlap/dedup evidence,
budget counters, exclusions and coverage gaps before sealing its immutable
receipt. A missing, failed, auth-blocked or incomplete source is not an empty
source. On interrupted or unconfirmed work, reconcile delivery and saved bytes
before retrying; retries of a source request are not made blindly. Preserve
prior receipts and watermarks. Advance a successful watermark only for the
validated complete traversal allowed by the contract; a confirmed partial
provider cursor may aid recovery but never makes coverage complete.

## Owner-authorized recurring retrieval

This is a distinct local path, not a change to the manual V0 approval model or
the importer. It uses only an owner-authored private configuration stored
outside Git. The owner specifies exact source/account bindings, supported
metadata fields and route, weekly cadence and IANA time zone, initial lookback,
overlap/dedup policy, finite action/item/time budgets and an existing external
output root. A required approval timestamp/expiry and SHA-256 scope digest bind
that approval to the complete configuration. To review a proposed scope, use
the command's `--scope-digest` operation only as documentation aid; it does not
write or authorize a configuration. The owner creates and approves the file
themselves. The runtime validates it before reads and explicitly blocks
missing, stale, disabled or changed authorization.

Create no configuration, retrieve no source data and activate no scheduler as
part of this code change. A local scheduler must be separately activated by the
owner after reviewing the exact contract; a schedule or prompt is never
authorization. `contacts:retrieve-recurring --plan <private-config.json>` is a
read-only preflight: it prints a run ID, approved bounds, per-source budgets,
history-gap flags and checkpoint kinds, but performs no authentication or
source request. The source/account values and any checkpoint values stay in the
private configuration/receipt, not output or logs.

The run projection passed to `--save <private-config.json> --input
<private-run.json>` contains a unique UUID, the preflight time and digest, a
receipt for **every** configured source, requested bounds, exact fields,
operation and response references, actual retrieval time, status, gaps,
action/item/time counters, observed and overlapped provider-qualified IDs, an
optional confirmed provider cursor, and the validated metadata handoff. The
writer checks the digest and expiry, recomputes the plan, rejects scope/bounds
expansion, enforces finite budgets, verifies overlap claims against the prior
checkpoint, and saves each receipt immutably. It stores provider-ID digests,
not raw IDs, in the state index. The index is updated atomically under a lock;
same-run retries are idempotent and a conflicting reuse fails. Failures do not
replace older receipts or successful watermarks. If interrupted after the
receipt is published but before the state update, retry the same input to finish
the state commit; the existing immutable receipt must match exactly. A remaining
`recurring.lock` contains the writer PID and start time. Do not remove it until
you have verified no save process is active; stale locks are not reclaimed
automatically.

For interaction deltas, the first run uses the bounded lookback and records
older history as unknown. Later runs begin at the last successful coverage
watermark minus the configured overlap, capped by the lookback. Deduplicate
only exact source/account-qualified provider IDs. A failed source never advances
its watermark. Partial sources may advance a provider cursor only when the
provider confirms traversal completion; that cursor does not turn partial
coverage into complete coverage. Gmail always retains its documented provider
omissions as partial. Its `search_threads` results include at most five related
messages per thread; fetch needed thread metadata, within budget, through the
supported `get_thread` route with explicit `METADATA_ONLY`, never its
`PLAIN_TEXT` default. Search entries may omit requested fields such as dates even
when a thread contains only one message, so expand the full thread whenever any
requested metadata is absent, not only when the count exceeds five. Replace or
merge by exact provider ID to avoid double-counting. Do not infer a date for an
undated search candidate from the query window or another message, and do not
include it as a dated delta event. If expansion still lacks the requested field,
record the gap and preserve partial coverage. Use documented `YYYY/MM/DD` dates.
Capped/uncursored calendar partitions or ambiguous empty searches remain gaps,
not evidence of no activity; never route omissions through another provider or
format.

The directory snapshot source is a separate mode from interaction-event
deltas. Preserve existing source bytes, reviewed identity pins, catalogues and
hierarchy, Sheet snapshots, and owner browser drafts. The command writes only
private immutable retrieval receipts and checkpoint state; it does not update
the Sheet, import data, rebuild previews or enable a private importer. Exit 0
means every configured source satisfied the bounded run; exit 2 preserves a
partial/missing-source receipt; exit 1 means no new receipt was saved. No
account access or live collection is needed to validate the synthetic tests.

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
Google Messages stays on its separate canvas route, not Muse. Their privacy
status is in the [privacy policy](../privacy.md#approved-local-contacts-and-dashboard-design)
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

For the separately approved Google Messages canvas trial, follow the
[canvas exception](../privacy.md#owner-authorized-manual-v0-retrieval). Use the
browser's configured zone without another time-zone question. Ambiguous labels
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

Use automatic browser downloads only after a synthetic probe confirms the
approved local destination without Library capture. Move only the exact
named private download, bytes unchanged, into the fresh external input folder and
reference it from a separate canonical projection. A native file picker is a
fallback requiring an owner save. Never paste JSON records into tools. Never report publication until the file and bundle are verified. New
bounds require a fresh capture/output; use the `custom` period for a fourteen-day
window.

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
| Android texts | Owner-operated Google Messages Web canvas; the [XML converter](contacts-sources.md#text-messages-015016) stays synthetic-only. |
| Google contacts | Supplied CSV or saved People snapshot now; full read-only People refresh is future work, first trial at most ten contacts/one page. |
| Gmail | Official `gwscli` metadata-only support; follow the [thread expansion and pagination limits](contacts-sources.md#official-gwscli-metadata-retrieval) and native [email contract](contacts-sources.md#email-metadata-013014). MBOX and Muse Gmail are never implicit fallbacks. |
| Personal Messenger / Instagram | The previously reported Muse recency/group route used fetch-and-filter over snippet/body-bearing payloads and is not metadata-only. Help does not establish a field-selective or read-only membership route; current capability is unverified for this request, not an authentication failure. The versioned saved-evidence adapter supports projection only and does not establish source capability. Keep Instagram separate and never relabel it Messenger. |
| Personal WhatsApp | Metadata-only local export alternatives, not Business migration or pairing. |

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

### Muse

Muse runs in a cloud VM with external inference/telemetry: canvas, read-only,
JSON or training opt-out does not mean on-device-only, and its processing needs
the per-run approval in the [manual policy](../privacy.md#owner-authorized-manual-v0-retrieval).
Track canvas access, request submission, confirmed delivery, returned records
and verified persistence separately; optimistic or **Delivery not confirmed**
bubbles are not source calls. Reconcile before retrying; until records are
saved say **Muse data not yet retrieved**, not zero messages.

Muse help for root/thread/message retrieval has no field selector. Its
participants/admin helpers expose add/remove writes, not membership reads; do
not use them as a roster source. The help does not publish runtime schemas. This
means the documented methods do not establish metadata-only field support or
membership reads; it does not prove that every hypothetical alternative is
impossible. Until a real, approved response proves a field-selective route,
keep the current route unverified for this metadata-only request, not as an
authentication failure or a global statement that no alternative exists.

The previously reported recency/group behavior came from Muse's reported
fetch-and-filter of snippet/body-bearing payloads. Do not repeat that route under
metadata-only rules: removing content after retrieval is not a content-free
read. This code/documentation change grants no processor-access exception; any
such exception requires the direct owner approval above and is bounded to that
proposal and run. Saved Muse recency snapshots remain partial, unverified local
inputs; latest reported sent times are not message counts, proof of complete
history, or direct interaction with every group member. The local preview
adapter does not establish source-side capability. These Muse limits do not
block independently authorized Gmail or Google Messages work.

The reader accepts legacy `muse-reported-chat-recency` v1 and
`muse-selected-sourceReply-evidence` v2. V2 retains operation, account/self
evidence, exact window, distinct IDs, nullable roles, timestamps, cursors,
counters, references, unknowns and original bytes. Projection uses explicit
owner-sent times only; identities never auto-bind. V2 is partial/unverified,
not per-message history or proof of source capability.

**Preferred:** one complete structured JSON report plus native Download; fixed
scope/limits, bounded checkpoints, expected-record and coverage validation.
Reuse delivered replies; no one-turn freshness claim. Fall back to smaller
private exports on size/delivery failure; never invent artifact links.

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

The owner selected a local JSON store, stable Heartbeat person IDs and an offline
dashboard, not Google, as the canonical relationship store; see the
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