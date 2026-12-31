---
name: contacts-collect
description: Coordinate focused contacts source workflows and import metadata into a resumable cross-source snapshot with explicit coverage.
---

# Contacts collection

For an owner-requested real metadata retrieval, use
[contacts-retrieve](../contacts-retrieve/SKILL.md) instead. It stops at a private
local handoff; this importer still rejects private input. The workflow below
is for synthetic collection, not a prerequisite to manual retrieval.

Required: [shared operating rules](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules),
[request and handoff contract](../../../docs/spec/contacts-technical-spec.md) and
[product scope](../../../docs/spec/contacts-store-spec.md).

1. Establish synthetic source/account references, period, zone/as-of, output and
   checkpoint/resume choice. Use fixtures for the requested source shapes.
   For WhatsApp, use the demo or prepared synthetic WhatsApp pages, not
   Web captures, iPhone exports or Muse replies. Those private routes belong
   to [contacts-retrieve](../contacts-retrieve/SKILL.md) and
   [contacts-whatsapp-activity](../contacts-whatsapp-activity/SKILL.md).
2. For a fresh account-free demo:

```powershell
npm run contacts:collect -- --demo --output .private\contacts\demo-001
```

For a prepared synthetic request:

```powershell
npm run contacts:collect -- --request .private\contacts\demo-001\request.synthetic.json
```

3. Inspect the atomically saved `collection.json`: manifest, records, provenance
   and checkpoints. Use [reconciled current records](../../../docs/spec/contacts-technical-spec.md#revisions-mutations-and-overlap-review),
   not immutable first observations, for current totals. Inspect collisions and
   unresolved targets; informational `pendingTargets` resolve when originals
   arrive without alone making otherwise covered periods partial.
4. Verify replay idempotency without resume, or resume the exact resolved interval
   using the saved next page. Changed bounds require fresh traversal. Never
   hand-edit records/checkpoints.
5. Report output path, requested/resolved interval, per-source freshness/status/
   coverage, unresolved identities and missing access/format capabilities.

For managed stores, use `npm run contacts:operate -- --request <operation.synthetic.json>`
instead of direct collection. Follow [operations](../../../docs/spec/contacts-source-operations.md)
for refresh/resync, stale coverage, inventoried retention/deletion and recovery:
preserve opaque curated files, finish interrupted purges before import and never
restore erased history from old inputs.

For SQLite rollout, follow the [synthetic rehearsal](../../../docs/architecture.md#synthetic-sqlite-foundation).
Do not substitute it for legacy collection or private-run authority.
