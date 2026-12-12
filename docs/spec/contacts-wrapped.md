# Connection Wrapped

`contacts:wrapped` reads the saved private files accepted by the
[offline preview](contacts-preview.md) and writes immutable `wrapped.json`,
`wrapped.md` and `wrapped-summary.json` into a fresh empty private folder.
The summary retains coverage, card availability, counts, card-local ranks,
ties and observed months, but not person, household or tag labels, chat IDs,
or free-text coverage notes. See the [privacy boundary](../privacy.md).
The command reads no source, account or network and writes no source, link,
tag or Sheet.

The window is the trailing twelve calendar months ending on the `--as-of` local
date in `--time-zone`, or `--year`; as-of defaults to saved coverage end. The
window never shrinks to the data.

Coverage comes first: requested versus observed months, source retrieval times
and completeness, unplaceable, group, unresolved and overlapping records, Gmail
shared/unlinked/duplicate rows and identity-only contacts or photos.

Cards rank only dated, deduplicated direct observations linked to a saved named
person: Messages and Gmail separately, busiest months by distinct people, people
seen in several months, and circles from current Sheet households or tags.
Overlapping lineages are never summed; ties are marked; unsupported cards say
why. The title is "Heartbeat Wrapped" only for complete, gap-free, fully placed
coverage. No new-friend, reconnection, gap, trend, milestone, strength or
percentage claims.
