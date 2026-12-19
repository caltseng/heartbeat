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

The Sheet owns curated facts; SQLite owns evidence, reviewed bindings and
decisions. Legacy commands remain unchanged. Stage pinned bytes as
`heartbeat-original-<sha256>.json`; only active reconciled identities bind.
`BEGIN IMMEDIATE` serializes writes; WAL readers see committed generations.

Run `npm run contacts:rehearse` for synthetic cutover, replay, bounded history,
acknowledgement and rollback; add `-- --stress` for one million observations.
Actions opt-in: dispatch manually or add `Heartbeat-scale: run` to the PR head
commit touching the rehearsal. Logs report query plans, RSS, timing and sizes.

For rollback, export and verify decisions first; stop if later decisions cannot
be preserved. Use `backupInteractionStore`, never copy live SQLite or downgrade
in place. Verify integrity, scope, expiry and generation in a separate root.
Recheck the preserved legacy digest, reselect it without deleting v2 tabs and
verify the compatible dashboard; don't replay stale browser drafts. Disable
candidate imports and invalidate dependent summaries through scoped maintenance.
Never restore purged evidence or treat an expired report as current.

**Private adoption is not enabled.** Require a separate owner-authorized
policy/guard change and bounded run. Verify machine, root, controls, retention
and exact source/fields/window; explicitly approve transient raw JSON access.
Register originals, prior generations and recovery copies before cutover.
Require rich client read-back and exact write approval; preflight isn't atomic.
Encrypted Messenger, Facebook Accounts Center and Instagram Accounts Center
are [synthetic-only candidate profiles](spec/contacts-sources.md#candidate-native-meta-zips).
Both Facebook exports project to Messenger but rank as separate import
lineages, without combining possibly overlapping direct days.
Unverifiable controls or missing canaries block adoption, not synthetic rehearsal.

## Local configuration and versioned file handoffs

Keep configuration private and command-local. Require matching version, class,
period, revision and input pins; never substitute stale or empty evidence.
Exits: 0 complete, 2 saved partial/unsupported/setup, 1 fatal. EOF isn't coverage.

The reducer uses the reviewed revision; renderers consume the saved report
without recalculating. `graph.svg` is reserved, not emitted.

Suggested separate directories: demo/collection, reviewed, curated,
reports/<fresh-generation>, graphs/<fresh-generation>. Keep `curated.json`,
`curated.lock` and `curated.json.<pid>.tmp` in a curated subdirectory or sibling,
**never the managed-store root or purge inventory**. Original curated records are
not disposable derived cache.

Requests, handoffs, reports, lock/temp copies, generations, staging, registries,
review histories and graphs are private. Filenames don't authorize acquisition.

## Failure and recovery

An exclusive lock serializes writes. Flush and atomically rename each page and
checkpoint together. Invalid pages neither advance cursors nor erase prior
commits. Interrupted manifests stay incomplete. Source failures preserve other
sources (exit 2); fatal storage errors exit 1.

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

This audits filenames and output roots, not payloads or access. Extend the guard
and tests for new artifacts; synthetic labels cannot be certified.

## Summaries and map

One immutable aggregate reconciles source IDs and reviewed mappings for every
summary and map. It preserves half-open intervals, zoned active-day unions,
evidence roles, exclusions, uncertainty and provenance. Unknown coverage is not
zero or decline. Opportunities compare adjacent equal windows from the same
collection/mapping; only sufficient, fully covered personal direct history
supports decline. Curated rhythm uses explicit confirmed connections, not messages.

Offline graphs use hash-pinned HTML/SVG with native fallback and no telemetry.
Graphiti owns Connections layout, camera, inputs and typed selection; Heartbeat
filters records, renders details and owns evidence, identity and decisions.

The [Graphiti #158 main merge](https://github.com/caltseng/graphiti/pull/158)
[unmodified npm pack](https://github.com/caltseng/graphiti/actions/runs/50444257305/artifacts/17292385520)
is pinned by commit and SHA-512. The package retains its MIT license and
notices; Connections embeds the MIT notice.

Source-specific access and implementation contracts live together; historical
rationale and revisit conditions live in the single [decision log](decisions.md).
