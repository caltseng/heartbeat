# Connection Wrapped

`contacts:wrapped` shares the [offline preview](contacts-preview.md)'s contact
import flags, except the preview-only friendship tag catalogue and proposals.
It writes immutable `wrapped.json`,
`wrapped.md` and `wrapped-summary.json` into a fresh empty private folder.
The summary retains coverage, availability, counts, ranks, ties and months;
see the [privacy boundary](../privacy.md). No account or network access or
source changes.

Use `--year` or twelve calendar months ending on the inclusive `--as-of`
date in `--time-zone`. By default, use the local date just before the exclusive
coverage end (Messages, then Gmail), or the saved Messages as-of date.

Coverage lists requested and observed months, retrieval times, completeness,
record exclusions and identity-only counts.

Each inferred Messages date is evaluated against its original capture window;
combining batches does not make an otherwise unsupported date eligible.
If two captures contain the same message data, a capture that supports its
date can supply the evidence, and the message still counts only once.
Independently verified dates can still count within the requested report window.

Cards rank dated, deduplicated direct observations linked to saved people:
Messages and Gmail separately, busiest months by distinct people, repeat
connections, and current Sheet circles. Never sum overlapping lineages.
Mark ties and explain unavailable cards. Use "Heartbeat Wrapped" only for
complete, gap-free, fully placed coverage. No new-friend, reconnection, gap,
trend, milestone, strength or percentage claims.
