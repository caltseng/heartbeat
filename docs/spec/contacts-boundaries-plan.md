# Identity, verified edits and publication

Start with two synthetic cases: a duplicate Gmail observation with complementary facts,
and a household creation whose Sheet write succeeds but whose reply disappears. The first
must count once without upgrading unconfirmed evidence; the second must not create a second
household or acknowledge an unobserved save. They need different owners, not a common datastore.
This plan changes no behavior. Implementation waits for all seven reviewed plan check-ins.

## Boundaries and current behavior

| Owner | Boundary and invariant |
| --- | --- |
| Source adapters (`sources/gmail-metadata.ts`, `sources/gmail-snapshots.ts`) | Decode source-specific fields and retain source IDs, input digests, provenance and coverage. Missing is unknown, distinct from a measured empty result. |
| Evidence rules (`core/`, only the rules justified in HB1) | Merge complementary facts once per scoped observation ID; hold incompatible facts and do not promote unconfirmed roles, direction or identity. Coverage may describe gaps but cannot authorize attribution. |
| Identity (`core/identity.ts` and the existing graph identity pipeline) | Own canonical keys and matching policy, separate from eligibility and Sheet cell layout. Keep reviewed exceptions and unresolved cases; never silently merge Sheet rows. |
| Verified household mutations (`sheet/triage-sync.ts`, `sheet/helper-households.ts`) | Own opening baseline, target and affected contact identities, write intent, conflict and fresh readback. `model/sheet-readable.ts` and `model/sheet-tables.ts` translate layouts, not retry policy. |
| Storage and publication (`core/collection-store.ts`, `sheet/edit-store.ts`, `preview/private-refresh-publish.ts`) | Keep decisions and saved evidence in their existing stores. The helper owns its journal; the refresh publisher owns file-target generations and receipts. Neither owns evidence eligibility or Sheet mutation policy. |
| Presentation (`preview/helper-ui.ts`, `preview/workspace-saving.ts`, reports) | Render outcomes and evidence projections; never invent a write receipt or infer eligibility. |

**Evidence trace.** Saved Gmail copies go through `readGmailMetadata` and
`mergeGmailSources`. Snapshot merge already orders inputs deterministically, rejects mixed
accounts and retains missing facts from older copies. But row precedence in
`gmail-snapshots.ts` and field precedence in `gmail-metadata.ts` make it hard to tell which
copy supports a fact or whether disagreement was suppressed. A fresh offline build from
the same synthetic inputs must read back the same observation identity, supported facts
and coverage before comparing output attribution (including the Gmail projection consumed
by `reports/wrapped.ts`). Do not treat report text or a combined coverage window as evidence.

**Household trace.** `helper-ui.ts` opens a household with a baseline; the helper's
`editHousehold` reads live rows and `planHousehold` checks the desired membership against
the opening state. `writeAndRead` verifies the write and resolves the resulting household by ID
before returning `saved`. The helper form already has a stable ID and rejects a late request
after status checking; the fallback can generate a new ID. Browser tab locking and a local
pending marker guard against blind retry, but the marker is not a receipt for a particular
committed household. A fresh helper request and independent Sheet read keyed by household,
tab and affected contacts must distinguish applied, not written and unconfirmed, including
after losing the reply. Never turn uncertainty into a second write.

## Ordered review slices

**HB1 — Narrow: prove a Gmail evidence gap first.** Extend
`sources/gmail-snapshots.test.ts` with a supported cross-copy duplicate, permuted input and
one conflicting or unconfirmed fact. Keep existing behavior if an independent
offline rebuild and report readback already satisfy the cases. Otherwise fix precedence
locally first; move only genuinely shared pure merge or eligibility policy into `core/`
if needed by both ingestion and report projection. Preserve parsed formats, IDs and
reviewed choices; adapt only the consumers proven to disagree, delete only replaced
branches after parity, and revert the code change without rewriting inputs.
*Disposition:* [#429](https://github.com/caltseng/heartbeat/pull/429),
[#430](https://github.com/caltseng/heartbeat/pull/430) and
[#431](https://github.com/caltseng/heartbeat/pull/431) cover it; `core/gmail-evidence.ts`
now owns message identity Wrapped took from an adapter.

**HB2 — Narrow: reconcile one lost household reply.** Independently reviewable after
the plan gate; no dependency on HB1's evidence rules. In `sheet/helper-households.ts`,
`sheet/triage-sync.ts` and the `preview/helper-ui.ts` / `workspace-saving.ts` callers,
retain the opening baseline and retry identity for the affected household route. First
check whether the current guarded status flow is sufficient; if not, reuse the existing
form identity and exact readback for the fallback before considering a shared mutation
interface. Extend `sheet/helper-households.test.ts` with lost-reply, intervening
edit, sorted rows, and inconclusive readback cases in legacy and readable layouts.
Use a fresh fake-Sheet reader, not the write response or browser cache: one applied
creation, zero unintended writes, and no false success. Migrate only those two household
callers; retire superseded retry logic once parity holds. Preserve existing pending-state
interpretation, and roll back code without replaying an unresolved write.
*Disposition:* [#424](https://github.com/caltseng/heartbeat/pull/424) and
[#427](https://github.com/caltseng/heartbeat/pull/427) cover this; a readable
intervening-edit test closes the gap.

**HB3 — Keep journal ownership; defer publication changes.** Review after HB1/HB2
dispositions are known; no need to import their contracts. Prioritize the helper journal:
`triage-sync.ts` opens `sheet/edit-store.ts` before it binds the port. Startup replays
and replaces the journal before a competing helper can be refused by the listener;
a port guard alone neither owns a journal nor prevents stale compaction. The smallest
fix, if a synthetic competing-start fixture confirms the gap, is exclusive ownership
of that journal before replay/compaction through final append, with explicit refusal
and safe recovery. In `sheet/edit-store.test.ts`, use two independent helpers against
one temporary journal; check contention, interrupted append, restart and monotonic
revisions with a fresh read-only replay. No journal format migration; remove the
unguarded writer entry only when callers have moved; stop both writers before
rolling back, preserve the journal, and never discard an ambiguous edit.

Multi-target publication is separate: `preview/private-refresh-publish.ts` already
locks targets, checks generation and recovery journals, and verifies published files.
Leave it alone unless a temporary-root rehearsal shows a fresh or resumed publish can
succeed while any target is stale or partial. If proven, fix that target's missing
receipt check locally; independently reread every target and stop on mismatch.
Use the existing [refresh recovery procedure](../runbooks/private-refresh.md#3-failure-or-rollback).
Do not sweep Undo, contact-info, tagging or other mutations into HB3.

**HB4 — Defer pending a measurement, after HB1 establishes stable identity inputs.**
`preview/reach-out.ts` filters the full `contactsByChat` map once per contact;
`reports/reconnection.ts` already groups its evidence with `core/lookup.ts`. Leave
reports alone. On baseline `35ebc8c9`, use small and dense synthetic graphs and count
map entries visited plus median elapsed time for matched builds (same fixture, Node,
machine and warm-up); no baseline timings have been collected. If repeated visits
are material, group by the existing contact key once per build and replace only that
scan. Count index construction too and require fewer visits on the dense case without
changing ordering, duplicates, unknowns or the next build after refresh. Otherwise
keep the scan. Revert locally; no persistent cache or schema change.

## Overlap, limits and prevention

Baseline `35ebc8c9`: [#415](https://github.com/caltseng/heartbeat/pull/415) already
reuses the tag preflight plan; [#412](https://github.com/caltseng/heartbeat/pull/412)
returns verified Undo values. Leave both intact. At planning time
[#417](https://github.com/caltseng/heartbeat/pull/417) owns original Add target binding,
[#418](https://github.com/caltseng/heartbeat/pull/418) owns Undo row/column readback,
and [#419](https://github.com/caltseng/heartbeat/pull/419) owns Add retry readback.
Recheck their merged behavior before touching shared helper code; do not duplicate
them. Audit references `2a478307`, `0f826610`, `ddfc0a18`, `b21cdd86`, `3e6596a8`,
`3fc4f742`, `98d64d98` were not resolvable in the available checkout or session
index; no unverified finding becomes a work package.

Keep the Sheet authoritative for people and households, both layouts interoperable,
and offline builds independent of accounts. Current saved files and the edit journal
avoid cutover and support existing replay and rollback. The
[synthetic SQLite store](contacts-store-spec.md) can transact local rows, but cannot
make a Sheet write or several file targets atomic. Adopting it would add migration,
retention and rollback costs without resolving either starting case. No storage
migration, new data platform, live accounts, real exports, or external data writes.
Stop after each focused case passes from a fresh observer; do not refactor adjacent
paths in anticipation of a future case.

**Prevention (HB2, Sheet helper owner).** Presentation calls the helper; the helper
depends on the planner and layout adapters, never on browser cache or render state
for success. A plausible regression is treating a lost reply as `saved` because the
form is closed or because a write call returned OK. Review against the
[Sheet helper contract](contacts-identity-review.md#sheet-helper) and extend the
existing interrupted-creation test in `sheet/helper-households.test.ts` to assert
the keyed fresh read rather than the reply. No standing rule or new lint gate is needed.
