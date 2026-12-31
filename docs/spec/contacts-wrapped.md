# Connection Wrapped

`contacts:wrapped` uses [preview flags](contacts-preview.md) except tag
catalogues/proposals. Reads sources offline, writes immutable `wrapped.json`,
`wrapped.md`, `wrapped-summary.json` to an empty [private folder](../privacy.md).

Use `--year` or twelve months ending at `--as-of` (inclusive, `--time-zone`).
Default: last covered day (Messages, then Gmail), else saved Messages as-of.

Summary: requested/observed months, retrieval times, completeness, exclusions,
identity-only counts, availability, counts, ranks and ties.

Inferred dates need capture evidence; verified dates just need to be in-window.
Count equivalent copies once.

Audit Gmail exclusions: unconfirmed mailbox, unknown direction, missing date
or sender. Deduplicate by provider message ID, else timestamp/direction/address
headers. Preserve established attribution and dates over unknown-direction
copies. Shared mail adds neither person credit nor observed months.

Cards rank saved people by unique dated direct activity per source and months
by distinct people; show repeat connections and current Sheet circles. Don't
sum overlapping lineages. Explain ties/unavailable cards. "Heartbeat Wrapped"
requires complete, gap-free, fully placed coverage. No new-friend, reconnection,
gap, trend, milestone, strength or percentage claims.
