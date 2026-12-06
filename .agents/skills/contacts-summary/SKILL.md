---
name: contacts-summary
description: Present a saved period dataset as a grounded summary, people table, channel counts and timeline with exact input context.
---

# Period summary

Required: [shared operating rules](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules)
and [reporting contract](../../../docs/spec/contacts-period-summary.md).

1. Save a synthetic request (shape validated in
   [`summary.ts`](../../../src/contacts/reports/summary.ts)) under the shared
   period/binding rules.
2. Run:

   ```powershell
   npm run contacts:summary -- --request .private\contacts\demo-001\summary.synthetic.json
   ```

3. Read saved `report.json` once and present only its `views`. Lead with
   **Heartbeat period summary** and copy `views.summary.statements`; prose may
   explain limitations but never calculate totals, ranks, trends or comparisons.
4. Present `views.peopleTable`, `views.perChannel` and `views.timeline` as saved,
   keeping every cohort row, empty date, unknown channel and `partialDay` marker.
5. Keep full `context` with every view (`selectView` for standalone excerpts);
   never publish context-free rows, screenshots or charts.

This workflow presents reports, not graphs or reconnection rankings.
