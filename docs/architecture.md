# Heartbeat architecture and local data flow

One local operator; no server, product accounts or schedules.
[V0 retrieval](spec/contacts-manual-retrieval.md) is separately approved;
acquisition does not lift [import guards](privacy.md).

## Current local layout

The [data schema and inventory](spec/contacts-data-schema.md) lists stored
fields, commands, paths and purge coverage. Saved Sheet and metadata files feed
the [offline preview](spec/contacts-preview.md) outside Git. The legacy
collector/review/reports and the SQLite store are separate synthetic paths;
`.private/contacts/` is synthetic-only, not private-data storage.

## Synthetic SQLite foundation

Sheet owns curated facts; SQLite owns evidence, reviewed bindings and decisions.
Stage pinned `heartbeat-original-<sha256>.json`; only active reconciled identities
bind. `BEGIN IMMEDIATE` serializes writers; WAL readers see committed generations.

`npm run contacts:rehearse` exercises cutover, replay, acknowledgement and rollback;
`-- --stress` scales to one million observations. Dispatch Actions manually or
add `Heartbeat-scale: run` to the PR head commit touching the rehearsal.

Before rollback, verify decision export; stop if later decisions, including
unacknowledged browser decisions, cannot be preserved. Use `backupInteractionStore`,
never copy live SQLite or downgrade in place. Verify integrity/scope/expiry/generation
in a separate root. Reselect the digest-pinned legacy directory without deleting
v2 tabs; verify the dashboard, disable candidate imports, invalidate dependents
and never replay stale drafts or restore purged evidence.

Private adoption is disabled. See [protected adoption](spec/contacts-sources.md#protected-adoption-handoff)
for the gates. Register recovery copies before cutover; require exact write
approval and rich client read-back, not just preflight.

## Local configuration and versioned file handoffs

Keep [pinned handoffs and exit semantics](spec/contacts-technical-spec.md#local-execution-and-interpretation)
private and command-local. Put `curated.json` and its lock/temporaries in a
curated subdirectory or sibling, outside the purge inventory; keep reports and
graphs in fresh generations. `graph.svg` is reserved, not emitted.

## Failure and recovery

Follow [atomic collection recovery](spec/contacts-technical-spec.md#storage-atomicity-and-recovery)
and [managed recovery](spec/contacts-source-operations.md#interrupted-operation-recovery).
For unmanaged stores preserve the snapshot/request/handoffs, remove only the
exact verified stale lock, then resume at the matching cursor/period. Never
edit history or treat temporary JSON as a snapshot. After an uncertain review
write verify revision/digest and lock ownership before reinspection/rebind.
Rebuild stale reports from pinned inputs. No recurring retention job.

## Automated publication boundary

`npm run check:private` audits publication roots, redirects and tracked/nonignored
files (including forced adds), not payloads or access. Add destinations with
`-- --output <directory>`; extend guard/tests for new artifacts.

## Summaries and map

Synthetic summaries, [opportunities](spec/contacts-opportunities.md) and
[graphs](spec/contacts-local-graph.md) read the same immutable
[aggregate](spec/contacts-aggregation.md), not recalculated counts.
Graphiti owns layout, camera, inputs and typed selection; Heartbeat owns
evidence, identity, filters and decisions. The unmodified [Graphiti pack](https://github.com/caltseng/graphiti/actions/runs/50497261433/artifacts/17313024331)
is commit/SHA-512 pinned; Connections embeds its MIT notice.
[Decision log](decisions.md).
