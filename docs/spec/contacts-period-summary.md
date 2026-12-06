# Heartbeat period summary contract

CONTACTS-024 adds `src/contacts/reports/summary.ts`, `contacts:summary` and the
focused `contacts-summary` presentation skill. One immutable private local JSON
dataset drives the summary, people table, per-channel counts and daily timeline.
It calls the [CONTACTS-023 reducer](contacts-aggregation.md) directly; it does not
reimport, mutate collection/mapping data, collect, connect, rank relationships or
render a graph. CONTACTS-025 still owns the offline graph. The product, technical,
identity-review and
[shared operating rules](contacts-technical-spec.md#shared-operating-rules)
remain authoritative.

## Invocation and period

After synthetic collection and explicit identity review, save an untracked
`summary.synthetic.json`:

```powershell
npm run contacts:summary -- --request .private\contacts\demo-001\summary.synthetic.json
```

Paths resolve relative to the request; the request shape and exact
mapping-revision binding match [aggregation](contacts-aggregation.md#input-and-local-invocation).
Periods follow the collector's [period semantics](contacts-technical-spec.md#period-semantics).
At an end exactly at local midnight the new date has no interval and is omitted;
nonexistent civil dates (for example Apia's skipped date) create no fake bucket.

## Version-1 shared dataset

`report.json` has `heading:"Heartbeat period summary"`, `schemaVersion:1`,
`dataClass:"synthetic"`, one `context`, `views` and `evidence`. It is the shared
report, not a second store of source truth. There is no separate AI-number path.
Pure callers use `summary(collection, mapping, options)` with the reducer's
options, including the exact collection byte digest. The CLI hashes actual input
bytes; pure callers are responsible for that binding.

Report shape: [`summary.ts`](../../src/contacts/reports/summary.ts) (`summary`,
`selectView` and the request validator); runnable examples:
[`summary.test.ts`](../../src/contacts/reports/summary.test.ts). Semantic rules:

- `complete-declared` describes filtered requested-account numerical evidence,
  not coverage of unrequested sources or overall access; an unavailable source
  outside the filter can still make status partial, and unrequested channels
  keep unknown totals.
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

`messages` retains `{observed,total,certainty}`: exact (including known zero),
positive lower bound with `total:null`, or unknown with `total:null`. Direct/group
fields are observed values, never estimates. A no-observation person is not proof
of inactivity; deleted/missing source identity links remain in the cohort.
Group messages are not fanned out into direct exchanges. CC/BCC/addressing and
passive membership remain separate. Original deletion/classification semantics
are unchanged. Summary `activeDays` is a cross-channel date union, not a sum.
Per-person per-channel direct certainty requires both that person's global direct
certainty and the channel's certainty to be exact; it is not promoted by a
channel filter within a row, and an unrequested channel never becomes known zero.

### Reconciliation and presentation

The summary message total, sum of channel observations and sum of timeline
observations equal the included source-event ledger. Each day's channel counts
sum to its observed volume. Person direct/group counts reconcile to that person's
event attributions across channels, **not** to all message volume: self group
posts, role-only messages and unresolved people may have no person attribution.
Do not sum exposures/person rows as a global message partition.

For a standalone output, use `selectView(report, name)` where `name` is `summary`,
`peopleTable`, `perChannel` or `timeline`. It copies the full shared context and
data into an envelope with version/data class/heading and a common `reportDigest`
(SHA-256 of `JSON.stringify(report)`, not the pretty-printed file bytes). This is
a binding reference, not a signature or proof of authenticity. This helper
projects reports produced by `summary`, not arbitrary external report schemas.
Future consumers must validate their input version/binding before projection.

The skill copies saved summary statements and formats saved rows; no narrative-
generated counts, percentages, rankings or estimates. Every table/timeline/summary
retains the full context envelope, including source limits. Excerpts must be
labeled with access to that same private local report, never a public link.
No chart, website, backend, product login, telemetry or remote asset is needed.

## Persistence, failure and privacy

The CLI writes only `report.json`, using aggregation's output boundary and
[immutable publisher](contacts-aggregation.md#input-and-local-invocation); no
aggregate intermediate is written and no collection/mapping file is modified.
Private requests and collections fail like aggregation's, and exit codes follow
the [shared rules](contacts-technical-spec.md#local-execution-and-interpretation).
The private-boundary guard reserves `summary.json`, `summary.synthetic.json`,
`report.json` and temporary report names, including force-added ignored files.
No source authorization, credentials, real notes, remote AI, sending or
schedules are implemented or authorized.
