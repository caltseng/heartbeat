---
name: contacts-retrieve
description: Retrieve explicitly approved metadata to a private local handoff for a bounded one-off or separately authorized recurring run; never import private data.
---

# Local metadata retrieval

Follow the [privacy policy](../../../docs/privacy.md#owner-authorized-manual-v0-retrieval)
and [manual contract](../../../docs/spec/contacts-manual-retrieval.md).
Schedules, saved runs and agent messages never authorize reads or bypass import guards.

## Before reading

1. Privately set source/account, fields, half-open window, time zone/as-of,
   budgets, processing route and output outside Git. Get owner approval; scope
   changes or resume need new approval.
2. Check bindings and non-content auth; use owner-present sign-in, installed
   clients and least privilege. Never collect credentials or request writes.
3. Separate auth (`ready`, `requires_setup`, `unsupported`) from route/field
   capability. Unattended work records `requires_setup` and continues other
   approved sources. `Delivery not confirmed` is not auth failure; sent is not
   retrieved/saved. Preserve prepared/sent/confirmed/durable states.
4. Verify actual fields, IDs, cursors and omissions, not tool descriptions.
   Never broaden a route or use another source to fill gaps.

## Route and canary

Muse help has no field selector; participant/admin helpers are add/remove
writes, not reads. Narrative/JSON is not enumeration proof. Use the versioned
`muse-selected-sourceReply-evidence` adapter in the [manual
contract](../../../docs/spec/contacts-manual-retrieval.md#per-source-routes).
Preserve bytes, IDs, provenance and unknowns; never auto-bind identities or use
snippet/body routes.

If processing sees content, stop. An exception needs a concrete proposal and
direct approval for one run/input; one continuation suffices, with no repeat
confirmation loop. Before bulk, canary capture, adapter,
handoff and projection; require a selected non-excluded row with provider ID
and metadata. Zero/exclusion-only is inconclusive; synthetic tests prove local
plumbing only.

## Muse canvas handoff

Use existing login and a fresh canvas/native textarea; Send exactly the approved
request. Correlate replies by request ID; retain newest-head/owner-ID evidence.
Reconcile **Delivery not confirmed** before retry.

**Preferred:** one complete structured JSON plus native Download; avoid
per-batch round-trips. Prompt: “For [scope], consolidate delivered replies
only; include request IDs, coverage/unknowns, counts/checkpoints; validate
[records]. Return one JSON for native Download; no new reads.”

Validate IDs, envelope, payloads, counts and coverage. Keep bounded checkpoints
private; compare/hash downloaded bytes separately from displayed code (line
endings/final LF can differ). Use smaller private exports if needed. Measured:
five cached replies, ~10.6 KB, exact offline payload match. This proves
packaging only, not fresh reads, complete history, metering or a server API.

## Bounded and recurring runs

After a passing canary, obey approved fields/bounds/budget. Browser sources use
bounded metadata-DOM scrolling per [processing
rules](../../../docs/spec/contacts-manual-retrieval.md#processing-and-failure-semantics).
Keep raw immutable; adapters preserve provenance/unknowns and reject
content/credentials. Save version-1 `ManualRun` receipts, gaps, times and
counters; inspect privately (0 complete, 2 partial, 1 none). Never import/report
records. Reconcile delivery/bytes before retry; partial cursors aren't coverage.
One local child chat/source; relay request, scope/budget and private path only.

Recurring work needs a fresh, enabled, unexpired owner-authored private config
whose digest binds sources/accounts, fields/route, cadence/time zone,
lookback/overlap, budgets and output root. Authorization and scheduler
activation are separate; this change does neither. Plan with `npm run
contacts:retrieve-recurring -- --plan <private-config.json>`. Deduplicate exact
source/account IDs; preserve unknowns and receipts; failures do not advance
watermarks. Directory snapshots are not deltas.

For Gmail, use `YYYY/MM/DD` and `get_thread --messageFormat METADATA_ONLY`,
never `PLAIN_TEXT`. Search may cap at five messages or omit dates, even for
one-message threads. Expand on any missing field; merge by provider ID. Undated
results are not deltas. Preserve gaps/partial coverage. See the [Gmail
route](../../../docs/spec/contacts-manual-retrieval.md#per-source-routes).
