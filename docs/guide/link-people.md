# Review links

**Review links** (`link-people.html`) lists suggested Sheet matches first, then
people without suggestions. Recent one-to-one chats come first in each group.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- **Same person** confirms a match. **None of these** rejects suggestions and
  visible search results; **Undo** restores them together.
- No suggestion? **Add to Sheet** opens the Sheet. **Find in Sheet** searches
  for someone saved under another name. **Not someone I track** hides them here
  and from reach-out suggestions. Restore them under **People you don't track**.
  Snapshot-only identities aren't carried to new snapshots.
- **Later** (or **Skip** for suggested matches) defers a person until reload.
  Reopen from **For later**.
- **Preview exact matches** shows which links can be confirmed together.
  **Undo all exact matches** reverses the batch.
- **Export reviewed links** downloads `people-links.json` for a private rebuild:
  `--people-links "<that file>"`.

Drafts don't edit the Sheet. Use **Show all people** to undo drafts. Excluded
drafts aren't exported; restore exclusions before undoing a batch.
The Review links count includes possible matches and links that need a decision.

## Duplicate rows in your Sheet

Open Heartbeat through the Sheet helper. **Possible duplicate rows** appears
in **Review links** and in a matching contact's details. Review shared emails,
phones, names and nickname suggestions before confirming that both rows are
for the same contact. **Keep separate** hides the suggestion; **Show kept
separate** in Review links lets you reopen it.

**Merge rows** keeps the row with more data (the earlier row if tied) and
combines their contact details, tags and households. If the rows disagree on
Christian status, choose which answer to keep. The other row stays in the Sheet
as a reference to the surviving Contact ID. **Recent saves → Undo** restores
both rows if they have not changed since the merge. Refresh your Heartbeat
dashboard after merging or undoing to use the updated People, Connections and
Quick tag views. Reloading the page alone does not rebuild them.

## Same person or not

Namesakes, exceptions and conflicts prevent full-name matches. With the same
surname, nicknames and first-name prefixes of at least three letters suggest
links. Email, phone and photo rank higher; shared groups never suggest links
on their own. Gmail ignores dots and `+` suffixes.
For chart-only choices, see [Connections](connections.md#same-person-choices).
For other review files, see the [preview spec](../spec/contacts-preview.md#people-across-chats-and-sources).
