# Manual metadata retrieval V0

Owner-authorized scope: a user invokes each bounded retrieval in a **local
Heartbeat project session**, using an already available source tool and its
normal client authentication. No new OAuth connector, backend, bridge, background
sync, scheduler or future privacy-control platform is required. Development and
review use mocks only. Policy: [manual V0 retrieval](../privacy.md#owner-authorized-manual-v0-retrieval).

Per-source feasibility is in the [retrieval plan](contacts-retrieval-plan.md),
not live-access proof; the gates below apply before actual acquisition/storage.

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
3. Choose a fresh private local output directory outside Git worktrees. Per the
   owner's policy revision, do not enable encryption or block on ACL/share/sync/
   backup checks or a retention ceiling. For Muse, explicitly approve
   its cloud/AI processing of the selected metadata for this run. Unapproved
   processing or inability to exclude content still stops the route before reads.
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

## Exact local handoff boundary

`npm run contacts:retrieve-save -- --input <projected-run.json> --output <existing-directory>`
validates a locally projected `ManualRun` and atomically publishes
`manual-handoff.json` without clobbering. It does not authenticate, fetch,
inspect a tool, grant consent, certify provider completeness, purge data or
import anything. Its input is already private: projection and safe placement precede this
command; keep it under the same retention/deletion boundary as the output.

`ManualRun` (exported by `scripts/contacts/manual-retrieval.ts`) has:

| Field | Contract |
| --- | --- |
| `schemaVersion`, `dataClass` | `1`, and `private` for actual retrieval or `synthetic` for fixtures only. |
| `period` | Existing `PeriodRequest`; saved as resolved `[start,end)` bounds. |
| `sources` | Every requested source, including unavailable ones, with `source`, stable `account`, `connector` and the receipt fields below. |
| `fields` | Explicit requested record paths, e.g. `identities.id`, `threads.kind`, `events.senderId`, `events.timestamp`. Only the saver allowlist is accepted; unrequested record fields fail. |
| `status`, `gaps` | `collected`, `partial`, `requires_setup`, `unsupported` or `failed`; gaps are explicit non-secret descriptions. Complete status requires complete declared coverage, no gaps and exhausted pagination; exhaustion alone does not establish complete provider history. |
| `operation`, `responseRefs` | Actual read-only operation and response locators, not payloads, secrets, queries or fabricated citations; null/empty only without a retrieved handoff. |
| `retrievedAt` | Actual offset-bearing retrieval instant, or null when unavailable; not an event or last-contact time. |
| `handoff` | Existing schema-v1 `Handoff` matching the receipt source/account/connector and data class; null without retrieval. Retains actual cursors, IDs and source timestamps. |

Supported metadata projection: identity IDs/self flags/email or phone addresses;
thread IDs/kinds; memberships; event IDs, channel/type, thread/sender, timestamp,
recipients/roles, classification and mutation target IDs. No display names/titles,
arbitrary provider fields, subjects, snippets, bodies, notes or credentials. All
requested paths must also be approved for that source/run. The helper is an
envelope/field check, **not** importer reconciliation. Do not invent missing
fields; a count-only tool cannot populate record-level events. Google identity
snapshots do not establish past membership or activity.

### Default group-name request for supplemental retrievals

Include group chat display names in the default bounded field/approval proposal
for Muse (Messenger/Instagram) and Google Messages. After per-run approval,
explicitly request names, with null when unnamed/unavailable; do not invent them.
For Muse, save `records[].groupName` only on `chatType: group` in
`muse-reported-chat-recency`. For Google Messages, save
`observedUiMetadata.groupThreads[]` in `bounded-ui-metadata-observations`, with
`threadUiId`, `groupName` and optional `memberNames`, each referencing one
distinct declared `kind: group` thread within the per-batch conversation budget.
Names are nonblank, at most 200 characters; at most 100 member names. Group
metadata is optional.

These are private display metadata, not identity, membership or interaction
evidence. Exclude one-to-one titles, bodies, snippets, email subjects
and attachments. Google Messages stays on its separate canvas route, not Muse.
See the [privacy policy](../privacy.md#approved-local-contacts-and-dashboard-design)
and [preview contract](contacts-preview.md); this does not expand `ManualRun` or
importer allowlists or approve any real run.

Real handoffs are **not currently importable**: `collect.ts` and private
adapters/reducers still fail closed with `private_collection_disabled` or their
existing private denial. No flag changes that and real input must never be
relabeled synthetic. This V0 stops before identity reconciliation, aggregation,
reports or UI; future private import must separately satisfy its own controls.

## Processing and failure semantics

Source-API reads and owner-approved Muse processing of allowed metadata are the
permitted routes. Inspect processing, field exclusion and output behavior
before a read; a route that cannot preserve those boundaries is unsupported. A
remote-AI prompt, prose count or JSON-looking answer alone is not stable
provider-record evidence. Muse approval does not authorize broad content reads
followed by stripping. Normal client sign-in grants tool access, not broader
field/content or per-run consent.

For the separately approved Google Messages canvas trial, follow the
[canvas exception](../privacy.md#owner-authorized-manual-v0-retrieval): metadata
DOM nodes only; accepted read-marker effects need no unread-state gate; no
cookies, raw app/network state or whole-page snapshots; other source mutations
remain unauthorized. Use the browser's configured zone without another time-zone
question. Ambiguous labels and list activity cannot become message events or "last sent"
dates. Saves stay outside Git/Library/logs.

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
output after approval when retrieval must be repeated. No source writes,
sending, device access, source setup installation or schedules are part of V0.

Synthetic tests use mocked tool responses. No real account data belongs in tests,
CI, review evidence or examples.