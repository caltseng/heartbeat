# Heartbeat source operations and retention (CONTACTS-032)

## Delivered boundary

`contacts:operate` runs `status`, `refresh`, `resync`, `retain`, `delete` and
`recover` on [synthetic v1 handoffs](contacts-sources.md), never providers.
Declare unavailable sources; don't substitute empty successes. Private requests
fail before resolving the store. Curated files stay opaque and untouched.

## Request and local layout

Keep the operation request **outside** the store, in ignored synthetic storage or
a synthetic temporary directory. Never commit generated requests, IDs or outputs.
Request shape: [`operations.ts`](../../src/contacts/review/operations.ts); runnable
examples: [`operations.test.ts`](../../src/contacts/review/operations.test.ts).

Paths resolve relative to the operation request's directory; the example store
is relative to that directory, not implicitly the checkout. Use Windows path
separators when invoking commands. `now` is an explicit synthetic clock, not a
trusted private retention verifier. A managed store's clock cannot move backwards.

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

Create the initial synthetic store using `contacts:collect`. For managed purges,
place every cached input/config/export/adapter artifact inside `cache`, and
derived outputs inside `derived`. Existing demo inputs at the store root must be
relocated and their synthetic request paths updated before a purge; unclassified
root entries fail preflight. There is no recursive removal, arbitrary external
path deletion, automatic backup or trash copy. External original inputs are
**not** erased or certified by this command; do not describe a managed-store
purge as machine-wide deletion.

The landed CONTACTS-022 mapping is a separate curated overlay. Keep its output
under `curated` or in a separate sibling directory, not `cache`/`derived`. Purge
does not rewrite its canonical IDs, note references or review audit; current
collection digests naturally become stale. Source-key/audit retention in curated
overlays still needs its own real-data policy enforcement before private use.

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

Exit 0 means the requested local operation completed (or sources are current
within their declared scope), 2 stale/partial/failed source coverage, 1 fatal
failure. A successful purge or recovery does **not** mean sources are collected;
status stays stale until an explicit fresh bounded import. `status` never renews
retrieval age or creates work, and a bare old manifest is not a current
freshness certificate.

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

Purge first atomically commits the empty metadata snapshot plus a pending
exact-file inventory, then deletes those files, then atomically clears the
inventory. Import/refresh is blocked while pending. A hard interruption can leave
old artifacts awaiting removal; **do not claim deletion complete**. Run `recover`
to idempotently finish, then inspect `status`. A failed unlink remains visible and
retryable, never success-shaped. No pre-purge snapshot is restored.

After an interrupted collector, `recover` removes only its exact lock after
verifying that its recorded PID no longer exists. A live, malformed or
unverifiable lock fails closed. PID reuse may conservatively require manual
operator investigation. Recovery otherwise preserves committed pages; use the
same refresh request to resume, or explicitly resync if its cursor expired.
Atomic rename/fsync is local-file recovery, not a power-loss/network filesystem
guarantee. No cron/task/job, recurrent timer, sending or source write is created.

## SQLite store maintenance

`contacts:store-maintenance -- readiness` reports controls without granting authority.
`expiry --data-class synthetic --root <root>` reports recorded expiry.
Use the oldest evidenced clock (12 UTC months). Expired generations need replacement.

Close readers. `purge --data-class synthetic --root <root> --confirm` requires
one `--account <id>`, `--import <id>`, `--dashboard <generation>`, or
`--decision-journal <workbook-id>`. Journal purge removes decision receipts,
operations and dependent dashboards. Rebuilt pages don't replay old browser
operations. Missing published files or copied SQLite sidecars block completion;
unwritten pending copies don't. Exit 2 means expiry or incomplete cleanup.
Never unlink live sidecars. No external/browser cleanup or forensic erasure.
