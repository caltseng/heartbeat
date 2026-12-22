# Heartbeat period summary contract

`contacts:summary` (CONTACTS-024) calls the [reducer](contacts-aggregation.md)
directly. One immutable report drives every view and the
[offline graph](contacts-local-graph.md); no reimport or source/mapping mutation.

## Invocation and period

After synthetic collection and explicit identity review, save an untracked
`summary.synthetic.json`:

```powershell
npm run contacts:summary -- --request .private\contacts\demo-001\summary.synthetic.json
```

Reuse [aggregation's request and revision binding](contacts-aggregation.md#input-and-local-invocation)
and [shared period rules](contacts-technical-spec.md#period-semantics).
Omit the terminal date at an exact local midnight and any nonexistent civil date.

## Version-1 shared dataset

`report.json` has `heading:"Heartbeat period summary"`, `schemaVersion:1`,
`dataClass:"synthetic"`, `context`, `views` and `evidence`. The CLI hashes input
bytes; pure callers of `summary(collection, mapping, options)` supply the exact
collection byte digest.

Report shape: [`summary.ts`](../../src/contacts/reports/summary.ts) (`summary`,
`selectView` and the request validator); runnable examples:
[`summary.test.ts`](../../src/contacts/reports/summary.test.ts). Semantic rules:

- `complete-declared` describes filtered, requested-account evidence, not
  access or coverage outside that scope.
- Source freshness labels retrieval relative to as-of (`before`, `at`, `after`,
  `unknown`) with no arbitrary stale threshold. Identity-only sources never add
  activity.
- Summary statements interpolate computed metrics only. Direct, group-only and
  no-observation people partition the reviewed peer cohort, not relationship
  importance.
- `peopleTable` keeps every reducer person, including inactive, unassigned and
  zero-observation peers; no names are guessed or copied from raw payloads.
- Timeline rows cover every existing local date intersecting the period. Absent
  observations become exact zero only when the corresponding coverage is exact,
  otherwise unknown; completeness is period-wide, never promoted for a day.
- `evidence` is sufficient to trace included/excluded messages without source
  reads.

Keep the reducer's [event rules](contacts-aggregation.md#direct-group-addressing-and-message-classification)
and [certainty](contacts-aggregation.md#coverage-interpretation). `messages`
retains `{observed,total,certainty}`; `activeDays` is the cross-channel date
union. Person/channel direct certainty is exact only when both the person's
global direct certainty and the channel's certainty are exact.

### Reconciliation and presentation

Channel and timeline observations reconcile to the included ledger; each day's
channels sum to that day's volume. Person rows reconcile to person attributions,
not global volume: self group posts, role-only messages and unresolved people
may have no person attribution.

For a standalone output, use `selectView(report, name)` where `name` is `summary`,
`peopleTable`, `perChannel` or `timeline`. It copies the full shared context and
data into an envelope with version/data class/heading and a common `reportDigest`
(SHA-256 of `JSON.stringify(report)`, not the pretty-printed file bytes). This is
a binding reference, not a signature or proof of authenticity. This helper
projects reports produced by `summary`, not arbitrary external report schemas.
Future consumers must validate their input version/binding before projection.

Format only saved statements and rows, retaining the context and source limits.
Label excerpts with the same private local report, never a public link.

## Persistence, failure and privacy

Publish only `report.json` via [aggregation's local boundary](contacts-aggregation.md#input-and-local-invocation)
and [shared exits](contacts-technical-spec.md#local-execution-and-interpretation).
The guard reserves `summary.json`, `summary.synthetic.json`, `report.json` and
temporary report names.
