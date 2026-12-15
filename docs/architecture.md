# Heartbeat architecture and local data flow

One local operator, synthetic processing, pinned versioned JSON inputs and
separate immutable report generations; no server, backend, account system,
orchestrator, dashboard, multi-tenancy, deployment or schedules. The
[README](../README.md#command-reference) maps commands to their contracts.

Data flows from normalized handoffs (synthetic demo or source converters) through
`collect.ts` validation into a private `collection.json`, then an explicit
[identity review](spec/contacts-identity-review.md), the
[aggregation reducer](spec/contacts-aggregation.md),
[period summaries](spec/contacts-period-summary.md),
[opportunities](spec/contacts-opportunities.md) and the
[local graph](spec/contacts-local-graph.md). Downstream stages beyond collection
are synthetic-only.

Skills are instructions, not installed provider connectors. Acquisition and
ingestion are separate. The shared importer rejects private requests before
reading handoffs or creating output; [CONTACTS-010](privacy.md) records approved
policy, not source/run consent. No Windows protection verifier ships, so no
private import is enabled. Manual [V0 retrieval](spec/contacts-manual-retrieval.md)
is separately per-run-approved, user-invoked source-API metadata to a verified
private local handoff; it enables no private import/aggregation/rendering.
Native source tokens are never collector cursors; terminal enumeration alone
remains partial. [Source operations](spec/contacts-source-operations.md) own
managed-store refresh, resync, inventoried deletion and interrupted-purge
recovery; managed stores never use direct import.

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

Canonical-person mappings live in the separate identity-review overlay, the
canonical membership authority; curation never maintains a competing
person/household model, and review never mutates the collection manifest. Group
membership does not manufacture direct interactions; Google contact presence
creates none.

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

Pinned Graphiti (`vendor/graphiti-<commit>.tgz`) draws the graphs, places ring captions and labels, and renders report links. Heartbeat adds dashboard avatar controls and report evidence.

Opportunities reduce two adjacent equal-duration windows from the same bound
collection/mapping. Only sufficient, fully covered personal direct history can
produce decline. Separate curated rhythm rows use explicit confirmed connections,
never message activity.

Source-specific access and implementation contracts live together; historical
rationale and revisit conditions live in the single [decision log](decisions.md).
