# Heartbeat local workflow (CONTACTS-031)

Current command map, not another schema or source-access grant.
[Shared operating rules](contacts-technical-spec.md#shared-operating-rules),
[privacy](../privacy.md), [development/checks](../development.md) and
[CONTACTS index](contacts-work-items.md) govern. One local operator, synthetic
processing, pinned versioned JSON inputs and separate immutable report
generations; no server/backend/account system/orchestrator/schedules.

Manual real-source [V0 retrieval](contacts-manual-retrieval.md) is separately
per-run-approved, user-invoked source-API metadata to verified private local
handoff. It needs no future automation/privacy platform and enables **no private
import or aggregation**. Ignored checkout output is only for synthetic examples.

## Commands that exist today

```powershell
npm run ci
npm run contacts:collect -- --demo --output .private\contacts\demo-031
npm run contacts:collect -- --request .private\contacts\demo-031\request.synthetic.json
npm run check:private
```

Demo creates five handoffs and four distinct message events; Google identities
create none. Replay deduplicates, not upstream refresh. Inspect every exit:
0 complete declared workflow, 2 saved partial/unsupported/setup, 1 fatal. Never
chain a failed stage as success; cursors/EOF do not prove complete history.

Commands and their owning contracts (request shapes live there):

- [`contacts:collect`](contacts-technical-spec.md#request-contract): handoffs to
  atomic `collection.json`; unavailable sources remain entries.
- [`contacts:review`](contacts-identity-review.md): canonical identity overlay;
  changed metadata requires refresh, no automatic match.
- [`contacts:aggregate`](contacts-aggregation.md) and
  [`contacts:summary`](contacts-period-summary.md): reducer and shared
  `report.json`, pinned to an exact reviewed revision and collection bytes.
- [`contacts:graph`](contacts-local-graph.md) and `contacts:demo`: offline HTML
  from exact report bytes; no remote assets or telemetry. The demo's email-only
  view shows channel-covered inactivity, not global silence.
- Source adapters: [Google](contacts-google-capability.md#contacts-012-operation),
  [email](contacts-email.md), [texts](contacts-text-messages.md),
  [Messenger](contacts-messenger.md) and
  [WhatsApp](contacts-whatsapp-format-gate.md#contacts-020-operation). Native
  tokens are never collector cursors.
- Overlays: [curation](contacts-curated-records.md),
  [prayer](contacts-prayer-triage.md) (no outreach export),
  [audience](contacts-life-update-audience.md) (no sending),
  [reconnection](contacts-reconnection-review.md) (no meaningful-date reset) and
  [opportunities](contacts-opportunities.md).
- [`contacts:operate`](contacts-source-operations.md): managed-store refresh,
  resync, inventoried deletion and recovery; managed stores never use direct
  import.

Configuration remains private and local to each command, not package
scripts/skills/global config. Existing schemaVersion 1/dataClass/input pins
remain required. Unsupported/mismatched version/class/period/revision/digest or
missing inputs fail, never substitute stale/empty evidence.

## Local configuration and versioned file handoffs

Collection stores source records/checkpoints/manifest/history as one generation.
Use `readCollection` to expand compact revision references, but bind review to
exact original bytes. Review overlay is the canonical membership authority;
curation never maintains a competing person/household model. Reducer consumes
collection+explicit reviewed revision; summary uses that reducer; graph consumes
only the saved report. Rendering never re-filters/recalculates its own totals.
Standalone graph.svg remains reserved, not emitted.

Suggested separate directories: demo/collection, reviewed, curated,
reports/<fresh-generation>, graphs/<fresh-generation>. Keep curated.json,
curated.lock and curated.json.<pid>.tmp in a curated subdirectory or sibling,
**never managed-store root/purge inventory**. Original curated records are not
disposable derived cache.

Actual and reserved requests/configs, handoffs/checkpoints/reports, lock/temp
aliases, Google generations, email staging, WhatsApp registry/acquisition bundles,
review histories and generated graphs are private operational artifacts.
Names do not authorize acquisition or change upstream persistence.

## Recovery without losing source evidence

For unmanaged/unpurged collection preserve coherent original snapshot/request/
handoffs; inspect checkpoint/PID, verify dead writer, remove only exact stale
collection.lock and resume:true with unchanged period/as-of and saved cursor.
Missing cursor needs matching handoff, not invention; changed period uses
resume:false. Conflicts/class/version mismatch stop without overwrite/relabeling.
Temporary JSON is not a snapshot/overlay.

For review, inspect actual revision/digest after uncertain write; remove only
verified stale identity-review.lock, reinspect and explicitly refresh/rebind.
Never hand-edit history or reuse stale preconditions. Regenerate new derived
outputs from pinned inputs; an older report is not fresh after upstream changes.
Source converters own their exact-replay recovery. Managed pending purge must
finish through operations before import; do not restore erased handoffs/history.
No automatic backup, lock breaking or recurring retention job. Local atomic
rename does not certify network/power-loss safety or private OS protection.

## Automated publication boundary

check:private in npm run ci rejects content/files/redirects at public, dist,
build, out, _site and .output, including renamed docs/tooling/data/graphs.
It inspects Git tracked/nonignored candidates (including force-added ignored
files) for .private, environment/key files, email staging and reserved private
operational filenames. Additional destinations:

```powershell
npm run check:private -- --output <repo-relative-or-absolute-directory>
```

This is audit, not generation/upload/deletion or payload scanning/access control.
Tracked docs/skills are source, not website output. New artifact/output names
must extend guard/tests; synthetic labels cannot be machine-certified.
