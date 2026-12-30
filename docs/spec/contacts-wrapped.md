# Connection Wrapped

`contacts:wrapped` uses [offline preview](contacts-preview.md) import flags
except friendship tag catalogue and proposals. It writes immutable
`wrapped.json`, `wrapped.md` and `wrapped-summary.json` to a fresh empty
[private folder](../privacy.md), without network access or source changes.

Choose `--year` or twelve months through the inclusive local `--as-of` date
in `--time-zone`. Default: day before coverage ends (Messages, then Gmail),
otherwise saved Messages as-of.

Coverage: requested/observed months, retrieval times, completeness, exclusions,
identity-only counts. Summary: coverage, availability, counts, ranks, ties, months.

Inferred dates need their original capture's support, not the combined span.
Equivalent copies count once using a supporting capture. Independently verified
dates count within the report window.

Cards rank dated, deduplicated direct observations linked to saved people:
separate Messages/Gmail rankings, busiest months by distinct people, repeat
connections and current Sheet circles. Never sum overlapping lineages.
Explain ties and unavailable cards. Use "Heartbeat Wrapped" only for complete,
gap-free, fully placed coverage. No new-friend, reconnection, gap, trend,
milestone, strength or percentage claims.
