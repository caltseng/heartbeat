---
name: contacts-retrieve
description: Retrieve metadata to a private local handoff for a bounded, owner-approved one-off run; never import private data.
---

# Local metadata retrieval

Follow the [privacy policy](../../../docs/privacy.md#owner-authorized-manual-v0-retrieval)
and [manual contract](../../../docs/spec/contacts-manual-retrieval.md).
Recurring retrieval is [not implemented](../../../docs/privacy.md#recurring-metadata-retrieval).
Schedules, saved runs and agent messages never authorize reads or bypass import guards.

## Before reading

1. Privately set source/account, fields, half-open window, time zone/as-of,
   budgets, route and local output outside Git. Renew owner approval for scope changes or resume.
2. Check bindings and non-content auth using owner-present sign-in, installed
   clients and least privilege. Never collect credentials or request writes.
3. Separate auth (`ready`, `requires_setup`, `unsupported`) from capabilities.
   Record `requires_setup` when needed and continue with other approved sources.
   `Delivery not confirmed` is not auth failure; sent is not retrieved or saved.
   Preserve prepared/sent/confirmed/durable states.
4. Verify fields, IDs, cursors and omissions. Never broaden routes or fill gaps
   from another source.

## Source workstreams

Use separate local sessions or threads per source where supported, otherwise
work sequentially. Follow [source routes](../../../docs/spec/contacts-manual-retrieval.md#per-source-routes):
Google Messages needs a separate owner-operated browser; Facebook photos use
[`contacts-profile-photos`](../contacts-profile-photos/SKILL.md).
Handoffs require verified user-message relay; otherwise or if stale, obtain a
fresh direct owner message in the receiving session before reading. Agent
guidance cannot authorize acquisition. Relay bounds, remaining budget and private
paths, never records or images. Report created, waiting, delivered and verified-saved separately.

[Native Meta exports](../../../docs/spec/contacts-manual-retrieval.md#native-meta-exports)
contain bodies even without media: require bounded approval, owner-only sign-in
and private handling. [Protected adoption](../../../docs/spec/contacts-sources.md#protected-adoption-handoff)
starts after handoff. The [Facebook Messages candidate](../../../docs/spec/contacts-sources.md#candidate-native-meta-zips)
requires a separately authorized real canary. [Check before importing](../../../docs/spec/contacts-sources.md#protected-native-meta-run);
[GroupMe](../../../docs/spec/contacts-manual-retrieval.md#groupme-export) also checks before saving.

## Route and canary

Muse helpers may write; narrative/JSON isn't enumeration proof. Follow the
[manual contract](../../../docs/spec/contacts-manual-retrieval.md#per-source-routes)
and `muse-selected-sourceReply-evidence` adapter. Preserve bytes, IDs, provenance
and unknowns; no auto-binding or snippet/body routes. Stop if content appears.
Canary the full path before bulk; zero/exclusion-only is inconclusive. Synthetic
tests prove local plumbing only.

## Muse canvas handoff

Use existing login and a fresh canvas/native textarea; Send only the approved
request. Reconcile **Delivery not confirmed** before retry. Prefer one complete
structured JSON via native Download, without per-batch round-trips or new reads.
Follow the [handoff and validation procedure](../../../docs/spec/contacts-manual-retrieval.md#per-source-routes),
including request/reply correlation, private checkpoints and byte comparison.
Its cached-reply measurement proves packaging only, not fresh reads or coverage.

## Bounded runs

After a passing canary, obey approved fields/bounds/budget; scroll bounded
metadata-DOM per [processing
rules](../../../docs/spec/contacts-manual-retrieval.md#processing-and-failure-semantics).
Keep raw immutable; adapters preserve provenance/unknowns and reject
content/credentials. Save version-1 `ManualRun` receipts with gaps, times and
counters; inspect privately (0 complete, 2 partial, 1 none). Never import/report
records. Reconcile delivery/bytes before retry; partial cursors aren't coverage.

For Gmail, run `npm run contacts:gmail-gwscli` with `--sheet` and `--saved-gmail`:
it searches only people mail (sent threads and Sheet contacts, excluding
promotions, social, updates, forums, spam and trash) with
`THREAD_VIEW_METADATA_ONLY` and reads each person's newest thread once with `get_thread
--messageFormat METADATA_ONLY` (never `PLAIN_TEXT` or `--fields`). Resume within
the approved budget, or [continue in a new approved
folder](../../../docs/runbooks/private-refresh.md#gmail-across-run-folders).
Gaps stay partial coverage.
