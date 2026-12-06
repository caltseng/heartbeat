---
name: contacts-aggregate
description: Reduce saved collection and reviewed identity snapshots into deterministic person, thread, channel and daily activity with audit evidence.
---

# Cross-source aggregation

Required: [shared operating rules](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules)
and [aggregation input/output contract](../../../docs/spec/contacts-aggregation.md).

1. Prepare a synthetic request (shape validated in
   [`aggregate.ts`](../../../src/contacts/reports/aggregate.ts)) under the shared
   period/exact-input binding rules.
2. Run:

   ```powershell
   npm run contacts:aggregate -- --request .private\contacts\demo-001\aggregate.synthetic.json
   ```

3. Inspect immutable `aggregates.json`. Every source event has one disposition
   across `events`, `audit` and `exclusions`; person attributions do not
   partition volume.
4. Disclose bulk/automated/unclassified/nonmessage exclusions; unknown
   classification prevents exact interpersonal totals.
5. Direct activity needs event-time direct thread evidence and primary roles;
   CC/BCC and broadcasts are not direct. Active days union local dates, not
   channel-day sums.
6. Hand off the dataset with inactive/unresolved identities and coverage context.
   Rendering is separate.
