# Review links

Suggested Sheet matches come first. Each group starts with recent one-to-one chats.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- **Same person** confirms a match. **None of these** rejects suggestions and
  visible search results; **Undo** restores them together.
- **Add to Sheet** opens the Sheet. **Find in Sheet** finds other saved names.
  **Not someone I track** hides people here and from reach-out suggestions.
  Restore under **People you don't track**. Snapshot-only identities don't carry over.
- **Later** (or **Skip** for suggestions) defers until reload. Reopen under **For later**.
- **Preview exact matches** shows links you can confirm together. **Undo all exact matches** reverses the batch.
- **Download reviewed links** saves `people-links.json` for `--people-links "<that file>"`.
  Keep it private: it may contain contact details.

Drafts don't edit the Sheet. Use **Show all people** to undo drafts.
Excluded drafts aren't exported; restore exclusions before undoing a batch.
The count includes links needing a decision.

## Same person or not

Namesakes, exceptions and conflicts prevent full-name matches. With the same
surname, nicknames and first-name prefixes of at least three letters suggest
links. Email, phone and photo rank higher; shared groups never suggest links
on their own. Gmail ignores dots and `+` suffixes.
For chart-only choices, see [Connections](connections.md#same-person-choices).
For other review files, see the [preview spec](../spec/contacts-preview.md#people-across-chats-and-sources).
