# Heartbeat local graph (CONTACTS-025)

Synthetic-only `contacts:graph` renders `report.json` to local `graph.html`:
inline SVG maps, thread diagrams, accessible tables and evidence. Open via
`file:`. CSP denies network access and allowlists only the fixed script by
SHA-256; report text stays out of executable code. Static views and native
links work without scripts.

## Owner demo

```powershell
npm run contacts:demo -- --output .private\contacts\interactive-001
Start-Process .private\contacts\interactive-001\index.html
```

Use a fresh ignored directory. Exit **2 is intentional**: WhatsApp history is
partial. The index compares frozen all-channel and email-only reports from
the same synthetic collection and mapping. Covered inactivity in the latter
applies **only to email**; see [coverage interpretation](contacts-aggregation.md#coverage-interpretation).

## CLI and frozen input

After the [period summary](contacts-period-summary.md),
prepare an ignored local `graph.synthetic.json` next to that summary, binding the
exact `reportDigest`. Request shape: [`graph.ts`](../../src/contacts/reports/graph.ts);
runnable examples: [`graph.test.ts`](../../src/contacts/reports/graph.test.ts).

```powershell
(Get-FileHash .private\contacts\reports\summary-001\report.json -Algorithm SHA256).Hash.ToLowerInvariant()
npm run contacts:graph -- --request .private\contacts\reports\summary-001\graph.synthetic.json
```

Require the digest of exact input bytes (not `selectView`'s envelope digest).
Unsupported versions, private inputs and stale digests fail before writes.
Use [shared exits](contacts-technical-spec.md#local-execution-and-interpretation)
and [immutable publication](contacts-aggregation.md#input-and-local-invocation).
All views retain the report's context, coverage and unresolved references.
Change bounds or channels in a new summary, then regenerate; the browser
doesn't recalculate totals.

## Explainable visual rules

The user is at the center. Only observed direct communication creates user
spokes. Person circles use stable report-order labels (P1 etc.); the linked
people table and selection expose exact canonical IDs, not guessed names.
Labels are navigation aids, not an identity authority. Thread diamonds are
distinct from people; solid activity and dashed membership edges have a textual
legend and supporting source-event/membership keys.

The metric is **observed direct active local dates / all local dates intersecting
the selected period**, including partial dates, from the shared report calendar:

| Band, inner to outer | Rule |
| --- | --- |
| Frequent direct | At least 50% of dates |
| Regular direct | At least 20%, under 50% |
| Occasional direct | Positive, under 20% |
| Observed group-only | No observed direct dates, positive observed group posts |
| Unknown | No attributed activity and incomplete/uncertain person coverage |
| Inactive in this period | No attributed activity with declared complete person coverage |

Bands describe observations, **not relationship quality**. The outer three
are not numeric ranks. Coverage follows the [reducer](contacts-aggregation.md#coverage-interpretation);
identity `cohortState` is separate from historical activity.

Node labels show latest attributed activity's UTC month-day (`?` means unknown);
the accessible label includes its full date. Selection gives exact
latest direct and direct/group instants, elapsed days relative to fixed as-of,
sent/received counts, certainty and active dates. This is not the last confirmed
meaningful connection. No historical decline or reconnection signals are inferred.

Thread evidence uses included event attributions only. Membership edges require
a thread with included activity under the same report filters and an interval
overlapping the period; absent validity bounds remain explicitly unspecified.
Unobserved threads are not fabricated or treated as inactive. Membership-only
edges never become participation or peer-to-peer relationships.

Selection by pointer, Tab/Enter or full-cohort picker opens escaped evidence
beside the map (below on narrow screens), focuses the inspector without scrolling,
highlights with `aria-current` and announces via live status. Return/Clear restore
focus. At most six people per band per sheet; the picker switches sheets as needed.
Print and no-script views retain all sheets and native links. Browser Back
applies to native links, not enhanced selection.

Pan by controls, empty-space drag or arrow keys; zoom with controls or +/-;
Home fits. Native pinch zoom remains. Camera changes are instant; honor reduced
motion. Legend wraps independently of zoom; bound table/evidence scrolling.
Main-map labels are 23px; inspector thread labels stay 16px.

Follow [CONTACTS-010](../privacy.md). Private requests fail before path resolution.
