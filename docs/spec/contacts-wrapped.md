# Connection Wrapped

`contacts:wrapped` reads the saved private files accepted by the
[offline preview](contacts-preview.md) and writes immutable `wrapped.json`,
`wrapped.md` and `wrapped-summary.json` into a fresh empty private folder.
The summary retains coverage, availability, counts, ranks, ties and months;
see the [privacy boundary](../privacy.md). No account or network access or
source changes.

The window is `--year` or twelve calendar months ending on the inclusive
local date of `--as-of` in `--time-zone`. When `--as-of` is omitted, Wrapped
uses the local date just before the exclusive saved coverage end (Messages
first, then Gmail). If neither records a coverage end, it uses the saved
Messages as-of date if available. It never uses the last observed activity.

Coverage lists requested and observed months, retrieval times, completeness,
record exclusions and identity-only counts.

Cards rank dated, deduplicated direct observations linked to saved people:
Messages and Gmail separately, busiest months by distinct people, repeat
connections, and current Sheet circles. Never sum overlapping lineages.
Mark ties and explain unavailable cards. Use "Heartbeat Wrapped" only for
complete, gap-free, fully placed coverage. No new-friend, reconnection, gap,
trend, milestone, strength or percentage claims.
