# Heartbeat architecture and local data flow

One local operator; no server, product accounts or schedules.
[V0 retrieval](spec/contacts-manual-retrieval.md) requires separate approval;
[import guards](privacy.md) still apply.

## Current local layout

[Data schema and inventory](spec/contacts-data-schema.md): stored fields, commands,
paths and purge coverage. Saved Sheet and metadata files feed the
[offline preview](spec/contacts-preview.md) outside Git. Legacy
collector/review/reports and SQLite are separate synthetic paths.
`.private/contacts/` holds synthetic data only.

## Synthetic SQLite foundation

Sheet owns curated facts; SQLite owns evidence, reviewed bindings and decisions.
Stage pinned `heartbeat-original-<sha256>.json`; only active reconciled identities
bind. `BEGIN IMMEDIATE` serializes writers; WAL readers see committed generations.

`npm run contacts:rehearse` tests cutover, replay, acknowledgement and rollback
(`-- --stress`: one million observations). Dispatch Actions manually or add
`Heartbeat-scale: run` to the rehearsal-changing PR head commit.

Before rollback, verify decision export; stop unless all later decisions,
including unacknowledged browser decisions, can be preserved. Use
`backupInteractionStore`; never copy live SQLite or downgrade in place. Verify
integrity/scope/expiry/generation in a separate root. Reselect the digest-pinned
legacy directory, preserving v2 tabs. Verify the dashboard, disable candidate
imports and invalidate dependents. Never replay stale drafts or restore purged evidence.

Private adoption is disabled; see [adoption gates](spec/contacts-sources.md#protected-adoption-handoff).
Register recovery copies before cutover; require exact write approval
and rich client read-back, not just preflight.

## Local configuration and versioned file handoffs

Keep [pinned handoffs and exit semantics](spec/contacts-technical-spec.md#local-execution-and-interpretation)
private and command-local. Store `curated.json` and its lock/temporaries in
a curated subdirectory or sibling outside the purge inventory. Use fresh report
and graph generations. `graph.svg` is reserved, not emitted.

## Failure and recovery

Follow [atomic collection recovery](spec/contacts-technical-spec.md#storage-atomicity-and-recovery)
and [managed recovery](spec/contacts-source-operations.md#interrupted-operation-recovery).
Unmanaged stores: preserve snapshot/request/handoffs, remove only the exact
verified stale lock, then resume at the matching cursor/period. Never edit
history or use temporary JSON as a snapshot. Uncertain review writes: verify
revision/digest and lock ownership before reinspection/rebind. Rebuild stale
reports from pinned inputs. No recurring retention job.

## Automated publication boundary

`npm run check:private` audits publication roots, redirects and tracked/nonignored
files (including forced adds), not payloads/access. Add destinations via
`-- --output <directory>`; extend guard/tests for new artifacts.

## Summaries and map

Synthetic summaries, [opportunities](spec/contacts-opportunities.md) and
[graphs](spec/contacts-local-graph.md) share one immutable
[aggregate](spec/contacts-aggregation.md) without recounting.
Graphiti owns layout, camera, inputs and typed selection; Heartbeat owns
evidence, identity, filters and decisions. Connections embeds the MIT notice from
the unmodified, commit/SHA-512-pinned [Graphiti pack](https://github.com/caltseng/graphiti/actions/runs/50535393965/artifacts/17328477820).
[Decision log](decisions.md).
