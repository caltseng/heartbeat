---
name: contacts-retrieve
description: Retrieve explicitly approved metadata to a private local handoff for a bounded one-off or separately authorized recurring run; never import private data.
---

# Local metadata retrieval

Follow the [privacy policy](../../../docs/privacy.md#owner-authorized-manual-v0-retrieval)
and [manual contract](../../../docs/spec/contacts-manual-retrieval.md).
Schedules, saved runs and agent messages never authorize access or bypass
importer guards.

## Before any source read

1. Privately scope each run: exact source/account, metadata fields, half-open
   interval, time zone, as-of, finite budgets, processing route and fresh
   private output outside Git. Obtain direct owner approval before reads;
   changed bounds, sources or resume need new approval.
2. Inventory selected bindings and check supported non-content auth. Sign in
   or pair with the owner present; use installed clients and least privilege.
   Never collect credentials, reset working auth or request writes for
   read-only access.
3. Keep auth (`ready`, `requires_setup`, `unsupported`) separate from route and
   field capability. During unattended work, do not repeat auth prompts;
   record `requires_setup` and continue other approved sources.
   `Delivery not confirmed` is not auth failure. Sent is not retrieved or saved;
   preserve prepared/sent/confirmed/durable states.
4. Verify actual returned fields, IDs, pagination/cursors and omissions—not
   just tool descriptions. Never use a broader route or another source to fill
   missing fields.

## Capability and end-to-end canary

Muse root/thread/message help has no field selector; participant/admin helpers
are add/remove writes, not membership reads. Help publishes no runtime schema
and does not prove alternatives impossible. Narrative or JSON-looking replies
do not prove provider enumeration. Capability is unverified, not an auth failure.

Use the versioned `muse-selected-sourceReply-evidence` reader in the [manual
contract](../../../docs/spec/contacts-manual-retrieval.md#per-source-routes).
Preserve original bytes, distinct IDs, account/self evidence, nullable roles,
window, timestamps, cursors/counters/references and unknowns. Never auto-bind
IDs/names or use the historical snippet/body-bearing route.

Requested fields and processor inputs differ. If processing sees content, stop
under metadata-only approval. Any exception needs a concrete per-run proposal
and direct owner approval; it covers only disclosed inputs, not saved content or
scheduling. One direct continuation suffices for that proposal; no repeat
confirmation loop. This documentation grants no approval.

Before bulk, canary the approved route through immutable capture, adapter,
validated handoff and projection. Require a non-excluded row with provider ID
and observed metadata. Missing fields stay unknown; zero/exclusion-only is
inconclusive, not empty history. Synthetic tests prove local plumbing only.

## Muse canvas handoff

For approved scope, use login and fresh canvas/native textarea. Send
exact request; correlate IDs. Reconcile **Delivery not confirmed** before retry;
keep prepared/sent/confirmed/durable distinct.

**Preferred:** one complete structured JSON + native Download, not coordinator
round-trips per batch. Prompt: “For [scope/budget], consolidate delivered
replies only; include request IDs, coverage/unknowns, counts/checkpoints;
validate [expected records]. Return JSON + native Download; no new reads.”

Keep scope/limits fixed; use bounded checkpoints, newest-head/owner-ID evidence
and delivered results first. Validate stable IDs, envelope and payloads; retain
partial checkpoints privately. Hash downloaded bytes separately from displayed
code (line endings/final LF differ); use smaller private exports if needed. A
measured five-reply cached consolidation (~10.6 KB, offline-exact payload match)
proves packaging only—not fresh reads, complete history, independent metering
or a server API. Fresh-source capability is unverified.

## Bounded one-off run

1. After the canary, retrieve only approved fields, bounds and remaining budget.
   For browser sources, inspect approved metadata DOM with bounded scrolling;
   follow the [processing rules](../../../docs/spec/contacts-manual-retrieval.md#processing-and-failure-semantics).
2. Keep raw captures immutable. Use a versioned adapter for native envelopes;
   preserve IDs, timestamps, labels, selected headers, provenance, exclusions
   and unknowns. Reject content/credentials; never widen an allowlist.
3. Save a version-1 `ManualRun` with one receipt per source, gaps, retrieval
   times and counters. Inspect the private handoff locally. Exit 0 is complete,
   2 partial, 1 nothing published. Never import or report private records.
4. Reconcile uncertain delivery and saved bytes before retry. Failures, caps,
   ambiguous empties and exhausted budgets are partial, not empty. Preserve
   receipts/watermarks; advance only after complete traversal. Partial cursors
   aid recovery, not coverage.

Use one local child chat per source as the [plan](../../../docs/spec/contacts-manual-retrieval.md#local-contacts-store-and-dashboard-selected-design)
directs. Relay only the verified request, scope/budget and private path; never
records.

## Recurring run

Use only a fresh owner-authored, enabled, unexpired private config whose digest
binds sources/accounts, fields, route, cadence/time zone, lookback/overlap,
budgets and output root. Authorization and scheduler activation are separate;
this code change does neither. Plan with `npm run contacts:retrieve-recurring
-- --plan <private-config.json>` and honor its bounds/budgets. Deduplicate exact
source/account-qualified IDs; keep unknown timestamps/IDs explicit. Directory
snapshots are not deltas. Preserve receipts; failures do not advance watermarks.

For Gmail, use `YYYY/MM/DD` and explicit `get_thread --messageFormat
METADATA_ONLY`, never `PLAIN_TEXT`. Search may cap related messages at five
and omit dates even for one-message threads. Fetch the full thread if any
requested metadata is missing; merge/replace by provider ID, never
double-count. An undated candidate is not a dated delta. If expansion still
omits fields, preserve the gap and partial coverage. See the [Gmail route](../../../docs/spec/contacts-manual-retrieval.md#per-source-routes).
