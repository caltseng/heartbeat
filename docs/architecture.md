# Heartbeat architecture and local data flow

One local operator; no server, accounts or schedules.

Data flows from normalized handoffs (synthetic demo or source converters) through
`collect.ts` validation into a private `collection.json`, then an explicit
[identity review](spec/contacts-identity-review.md), the
[aggregation reducer](spec/contacts-aggregation.md),
[period summaries](spec/contacts-period-summary.md),
[opportunities](spec/contacts-opportunities.md) and the
[local graph](spec/contacts-local-graph.md). Downstream stages beyond collection
are synthetic-only.

Acquisition is not ingestion. [V0 retrieval](spec/contacts-manual-retrieval.md)
requires per-run approval and changes no [import guard](privacy.md).
[Source operations](spec/contacts-source-operations.md) own managed refresh,
deletion and recovery. Terminal enumeration alone remains partial.

## Current local layout

```text
.private/contacts/<chosen-run>/
  request.synthetic.json          # demo only; real requests are separately prepared
  google-contacts.synthetic.json  # identity handoff
  email.synthetic.json
  text-messages.synthetic.json
  messenger.synthetic.json
  whatsapp.synthetic.json
  collection.json                # durable snapshot
  collection.lock                # only during an active write (or interrupted run)
  review.synthetic.json          # explicit identity-review request, when prepared
  identity-review.json           # separate canonical mapping + revision history
  identity-review.lock           # only during an active identity-review write
  aggregate.synthetic.json       # explicit aggregation request, when prepared
  aggregation-001/aggregates.json # immutable structured output; no renderer
```

All of `.private/` is ignored and is for synthetic runs only. Real requests,
exports and configuration follow the [privacy policy](privacy.md), never tracked
docs or fixtures.
`output` and input paths resolve relative to the
request file. The collector permits output inside this checkout only under
`.private/contacts/`; it checks resolved directories to reject redirects into
tracked paths. External locations still require privacy approval.

`collection.json` shape: `CollectionState`, `CompactCollectionState` and
`CollectionManifest` in [`types.ts`](../src/contacts/core/types.ts), read and
written through [`collection-store.ts`](../src/contacts/core/collection-store.ts).
Records keep immutable revisions with provenance; `reconciliation` references
current revisions, and a missing reference fails visibly. Mixing data classes in
one store fails. `history` keeps prior manifests and is not a claim that old data
is fresh. Use `readCollection` to expand compact references, but review/mapping
digests always bind the exact original file bytes.

Legacy identity review owns mappings without changing collection manifests.
Group membership and contact presence never prove direct interactions.

## Synthetic SQLite foundation

The Sheet owns curated directory facts; local SQLite owns source evidence,
reviewed bindings and decisions. Legacy commands stay unchanged. `store/`
rejects private input before I/O. Stage exact bytes as
`heartbeat-original-<sha256>.json`; never reuse a mutable collector path.
Scoped receipts preserve pins across canonical exports. Only identities active
in the pinned reconciliation become bindings; other assignments remain history.
`BEGIN IMMEDIATE` serializes writes; WAL readers see committed generations.
Back up with `backupInteractionStore`, never by copying an active main file.
Recover into a separate root; verify integrity, scope and generation before
switching. Do not downgrade in place or discard newer decisions. Backups,
recovery files and sidecars share the [retention boundary](privacy.md).

## Local configuration and versioned file handoffs

Configuration remains private and local to each command, not package
scripts/skills/global config. Existing schemaVersion 1/dataClass/input pins
remain required. Unsupported or mismatched version/class/period/revision/digest
or missing inputs fail, never substituting stale or empty evidence. Inspect every
exit: 0 complete declared workflow, 2 saved partial/unsupported/setup, 1 fatal.
Never chain a failed stage as success; cursors/EOF do not prove complete history.

The reducer consumes the collection plus an explicit reviewed revision; summary
uses that reducer; graph consumes only the saved report. Rendering never
re-filters or recalculates its own totals. Standalone `graph.svg` remains
reserved, not emitted.

Suggested separate directories: demo/collection, reviewed, curated,
reports/<fresh-generation>, graphs/<fresh-generation>. Keep `curated.json`,
`curated.lock` and `curated.json.<pid>.tmp` in a curated subdirectory or sibling,
**never the managed-store root or purge inventory**. Original curated records are
not disposable derived cache.

Actual and reserved requests/configs, handoffs/checkpoints/reports, lock/temp
aliases, Google generations, email staging, WhatsApp registry/acquisition bundles,
review histories and generated graphs are private operational artifacts.
Names do not authorize acquisition or change upstream persistence.

## Failure and recovery

An exclusive lock prevents concurrent writes. Valid pages and their checkpoints
are written together to a same-directory temporary file, flushed and atomically
renamed. Invalid pages do not advance cursors; previous committed pages remain.
An interrupted manifest remains incomplete. Source failures do not erase other
sources and result in exit 2; fatal storage failures result in exit 1.

On interruption of an unmanaged/unpurged collection, preserve the coherent
snapshot, request and handoffs; verify the recorded collector PID is no longer
active, remove **only that store's exact stale `collection.lock`**, and set
`resume:true` in the matching private request with the same resolved period/as-of
and the saved next cursor. A missing cursor needs a matching handoff, not
invention; to change periods use `resume:false`. Conflicts or class/version
mismatches stop without overwrite or relabeling. Do not hand-edit records,
checkpoints or history, or delete the store. Temporary JSON is not a snapshot.

For review, inspect the actual revision/digest after an uncertain write, remove
only a verified stale `identity-review.lock`, reinspect and explicitly
refresh/rebind; never reuse stale preconditions. Regenerate derived outputs from
pinned inputs; an older report is not fresh after upstream changes. Source
converters own their exact-replay recovery. A managed pending purge must finish
through operations before import; do not restore erased handoffs/history. No
automatic backup, lock breaking or recurring retention job exists. Local atomic
rename does not certify network-filesystem, power-loss or private OS protection.

## Automated publication boundary

`npm run check:private` (part of `npm run ci`) rejects content, files and
redirects at `public`, `dist`, `build`, `out`, `_site` and `.output`, including
renamed docs/tooling/data/graphs. It inspects Git tracked/nonignored candidates
(including force-added ignored files) for `.private`, environment/key files,
email staging and reserved private operational filenames. Audit additional
destinations with `npm run check:private -- --output <directory>`.

This is an audit, not generation/upload/deletion, payload scanning or access
control. Tracked docs/skills are source, not website output. New artifact/output
names must extend the guard and its tests; synthetic labels cannot be
machine-certified.

## Summaries and map

The reducer reconciles source IDs and explicit reviewed mapping revisions before
counting. Its immutable structured output preserves half-open intervals,
time-zone-aware active-day unions, direct/group distinctions, exclusions,
uncertainty and provenance. Every summary and map must use the same structured
aggregate dataset. Unknown/unavailable coverage cannot become zero or a
reconnection decline. The graph renders the pinned report into offline
interactive HTML/SVG with a hash-pinned script, native fallback, and no remote
assets or telemetry.

Pinned Graphiti (`vendor/graphiti-<commit>.tgz`) draws the graphs. On the offline
Connections page its packaged 2D browser control owns map layout, camera,
gestures and typed selection. Heartbeat supplies the visible records, evidence
roles, recency bands, labels and embedded avatars. The host updates the graph
after filtering and renders selection details; selection alone never changes
directory, outreach or source decisions.

The vendored tarball is an unmodified `npm pack` from merged Graphiti `main`,
named for the source commit and locked by npm's SHA-512 integrity. Its `LICENSE`
and `THIRD_PARTY_NOTICES.md` travel with the package. Standalone Connections
files embed the Graphiti MIT notice alongside the classic script and resolved CSS.
The offline-control pin was packed from the
[Graphiti #156 main merge](https://github.com/caltseng/graphiti/pull/156) by
[Graphiti's Network browser workflow](https://github.com/caltseng/graphiti/actions/runs/50386809335)
(attempt 1, artifact `graphiti-npm-pack`, ID `17267131465`).

Opportunities reduce two adjacent equal-duration windows from the same bound
collection/mapping. Only sufficient, fully covered personal direct history can
produce decline. Separate curated rhythm rows use explicit confirmed connections,
never message activity.

Source-specific access and implementation contracts live together; historical
rationale and revisit conditions live in the single [decision log](decisions.md).
