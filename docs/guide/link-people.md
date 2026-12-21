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
- **Download reviewed links** saves `people-links.json` for a private rebuild:
  `--people-links "<that file>"`. The download may contain private contact details.

Drafts don't edit the Sheet. Use **Show all people** to undo drafts. Excluded
drafts aren't exported; restore exclusions before undoing a batch.
The Review links count includes possible matches and links that need a decision.

## Same person or not

Namesakes, exceptions and conflicts prevent full-name matches. With the same
surname, nicknames and first-name prefixes of at least three letters suggest
links. Email, phone and photo rank higher; shared groups never suggest links
on their own. Gmail ignores dots and `+` suffixes.
For chart-only choices, see [Connections](connections.md#same-person-choices).
For other review files, see the [preview spec](../spec/contacts-preview.md#people-across-chats-and-sources).
