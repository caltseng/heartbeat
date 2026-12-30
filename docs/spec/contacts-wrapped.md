# Connection Wrapped

`contacts:wrapped` uses [preview import flags](contacts-preview.md) except tag
catalogues and proposals. It writes immutable `wrapped.json`, `wrapped.md` and
`wrapped-summary.json` to a fresh, empty [private folder](../privacy.md),
without account/network access or source changes.

Use `--year` or twelve calendar months through inclusive `--as-of` in `--time-zone`.
Default: local day before coverage ends (Messages, then Gmail), otherwise the
saved Messages as-of date.

Summary: coverage (requested/observed months, retrieval times, completeness,
exclusions, identity-only counts), availability, counts, ranks, ties and months.
Cards rank dated direct activity for saved people by source, months by distinct
people, repeat connections and current Sheet circles.
Never sum overlapping lineages.

Gmail follows graph eligibility (confirmed mailbox, known direction, date,
sender). Audit ineligible rows separately. Deduplicate by provider message ID,
otherwise timestamp, direction and address headers. Shared mail never credits
individual contacts or adds observed months.

Explain unavailable cards. Reserve "Heartbeat Wrapped" for complete, gap-free,
fully placed coverage. No new-friend, reconnection, gap, trend, milestone,
strength or percentage claims.
