# Connection Wrapped

`contacts:wrapped` accepts [preview flags](contacts-preview.md) except tag
catalogues/proposals. Offline and read-only on sources, it writes immutable
`wrapped.json`, `wrapped.md`, `wrapped-summary.json` to an empty
[private folder](../privacy.md).

Use `--year` or twelve months through inclusive `--as-of` in `--time-zone`.
Default: day before coverage ends (Messages, then Gmail), otherwise saved
Messages as-of.

Summary: requested/observed months, retrieval times, completeness, exclusions,
identity-only counts, availability, counts, ranks and ties.

Inferred dates need original capture support; verified dates need only the report window.
Equivalent copies count once.

Audit Gmail exclusions (unconfirmed mailbox, unknown direction, missing date or
sender). Deduplicate by provider message ID, otherwise timestamp, direction and
address headers. Unknown-direction copies preserve established attribution and date.
Shared mail adds no person credit or observed months.

Cards rank saved people by dated unique direct activity per source, months by
distinct people, repeat connections and current Sheet circles. Don't sum
overlapping lineages. Explain ties/unavailable cards. "Heartbeat Wrapped"
requires complete, gap-free, fully placed coverage. No new-friend,
reconnection, gap, trend, milestone, strength or percentage claims.
