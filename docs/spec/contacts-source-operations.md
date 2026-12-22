# Heartbeat source operations and retention (CONTACTS-032)

## Delivered boundary

`contacts:operate` runs on [synthetic v1 handoffs](contacts-sources.md), never
providers. Follow [shared source rules](contacts-technical-spec.md#source-workflow).
Private requests fail before store resolution; curated files remain untouched.

## Request and local layout

Keep requests **outside** the store and out of Git, with outputs and IDs.
Paths are relative to the request; use Windows separators on Windows.
The synthetic `now` clock cannot go backwards and doesn't verify private retention.
See [`operations.ts`](../../src/contacts/review/operations.ts) and
[`operations.test.ts`](../../src/contacts/review/operations.test.ts).

```text
<store>\
  collection.json             normalized metadata, provenance, history, cursors
  collection.lock             shared with the importer
  cache\                      inputs, native acquisition directories/checkpoints,
                              config/requests, archive bindings and ledgers
  derived\                    generated private report/graph files
  curated\                    opaque curated records; NEVER purge targets
  curated.json                optional opaque legacy curated file; preserved
```

Create the store with `contacts:collect`. Move demo inputs into `cache` and
update request paths before purge: unclassified root entries fail preflight.
No recursive removal, external deletion, backup or trash copy; a store purge
says nothing about external originals.

Keep [CONTACTS-022 mappings](contacts-identity-review.md) under `curated` or a
sibling, never in `cache`/`derived`. Purge stales collection bindings without
rewriting IDs, note references or audits. Private overlays need their own
source-key/audit retention controls.

## Refresh, stale coverage and resync

Add `collectionRequest` containing the existing collection request object to
`refresh`/`resync`; its synthetic output must resolve to the same store. Refresh
uses `resume:true`, preserving the exact period signature and durable page
checkpoint. Resync uses `resume:false`, traversing from the null handoff cursor
without deleting source records or inventing source deletions. Stable source IDs
and explicit revisions preserve replay deduplication and curated independence.
After a managed mutation, direct `contacts:collect` is refused; use operations
refresh/resync to advance and check the retention clock.

An expired/missing handoff cursor returns partial with `recovery: resync`.
Refresh cannot resurrect an expired provider token: rerun the synthetic adapter
per its [recovery rule](contacts-sources.md) and supply its new immutable
handoff. Resync does not bypass archive bindings or revision/overlap gates.

The operations result contains per-source `stale`, `observedOnly`, coverage and
recovery guidance. Default freshness is seven days; partial, failed, unavailable,
missing or future retrieval evidence is always stale, even inside that window.
Previously requested source namespaces omitted from the latest request remain
visible as `not_refreshed`, with null current coverage and separately labeled
`lastKnownCoverage`; an unrelated source refresh cannot hide stale cached history.
Gmail's terminal partial history remains partial. Disconnection is an explicit
`requires_setup` source in the collection request, not deletion of its records
or evidence of zero activity. Reconnect only with separate authorization; no
account/browser/credential route is installed here.

Use [shared exits](contacts-technical-spec.md#local-execution-and-interpretation):
exit 2 includes stale coverage. A purge or recovery doesn't collect sources;
only a fresh bounded import renews evidence, never `status` or an old manifest.

## Retention and explicit deletion

`status` marks `retentionRequired` when stored evidence is expired or unaged.
Refresh/resync refuses such metadata until explicit maintenance. The ceiling is
12 UTC calendar months, clamped at leap-day/month-end, with expiry **at** the
cutoff. Event timestamps anchor activity age; original retrieval evidence anchors
identity/thread/member snapshots. Reimport does not renew old evidence.

For either `retain` or `delete`, the full operation request also carries
`confirm: "purge-cached-metadata"` and an `artifacts` list of store-relative paths.
Inventory
**every exact file** in cache/derived; omitted existing files fail before mutation.
Only contained, regular files are accepted; no directory, traversal, redirected
path, curated file or arbitrary external path can be an approved artifact.
Known exact `collection.json.<pid>.tmp` remnants are inventoried automatically.
Keep the store local and quiescent; the shared lock coordinates these tools, not
uncooperative external processes changing paths concurrently.

Both commands deliberately purge the **whole metadata cache**, including recent
records, all revisions/source payload evidence, reconciliation copies, orphan
identifiers, source statuses/history, overlap reviews, archive bindings and all
checkpoints. They invalidate/remove every inventoried input and derived file.
`retain` always performs the approved purge, even if not due: this also removes
unaged native cache files whose event age cannot be proved from file mtime.
No curated bytes are read, rewritten or deleted. This is conservative cache
eviction, not selective person/source deletion or secure SSD erasure.

Only a non-identifying maintenance clock/cutoff remains. Retention fences reject
old handoffs/events. Explicit `delete` additionally records `deletedThrough`:
subsequent acquisition retrieval **and** event timestamps must be later than
the deletion instant. A fresh retrieval of an old event cannot restore erased
history; prepare an explicitly bounded fresh synthetic handoff. No ID tombstone
cache is retained indefinitely. This deliberately sacrifices automatic historical
refill, rather than maintaining an indefinite deletion-ID list.

## Interrupted operation recovery

Purge atomically saves empty metadata and a pending exact-file inventory, unlinks
those files, then atomically clears the inventory. Pending entries block imports.
After interruption or unlink failure, run `recover` and verify `status` before
claiming deletion. Recovery never restores the old snapshot.

After an interrupted collector, `recover` removes only its exact lock after
verifying that its recorded PID no longer exists. A live, malformed or
unverifiable lock fails closed. PID reuse may conservatively require manual
operator investigation. Recovery otherwise preserves committed pages; use the
same refresh request to resume, or explicitly resync if its cursor expired.
Atomic rename/fsync is local-file recovery, not a power-loss/network filesystem
guarantee. No cron/task/job, recurrent timer, sending or source write is created.

## SQLite store maintenance

`contacts:store-maintenance -- readiness` is read-only, not authorization.
`expiry --data-class synthetic --root <root>` reports expiry (oldest evidenced
clock, 12 UTC months). Replace expired generations.

Close readers. `purge --data-class synthetic --root <root> --confirm` requires
one `--account <id>`, `--import <id>`, `--dashboard <generation>`, or
`--decision-journal <workbook-id>`. Purge invalidates dependent outputs without
replaying old browser operations. Missing published files or copied sidecars
block completion; unwritten pending copies don't. Exit 2 means expiry or
incomplete cleanup. Never unlink live sidecars. No external/browser or forensic cleanup.
