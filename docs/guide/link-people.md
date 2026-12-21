# Review links

Suggested Sheet matches come first, with recent one-to-one chats atop each group.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- **Same person** confirms. **None of these** rejects suggestions and visible results; **Undo** restores both.
- **Add to Sheet** opens it; **Find in Sheet** searches saved names.
  **Not someone I track** hides people here and in Reach out. Restore under
  **People you don't track**. Exclusions for snapshot-only identities don't carry over.
- **Later** (suggestions: **Skip**) defers until reload. Reopen under **For later**.
- **Preview exact matches** offers batch confirmation; **Undo all exact matches** reverses it.
- **Download reviewed links** saves `people-links.json` for `--people-links "<that file>"`.
  Keep it private: it may contain contact details.

Drafts don't edit the Sheet. In groups: **Show all people**, then **Undo**.
Exports omit excluded drafts; restore them before batch undo.
Only undecided links count.

## Same person or not

Namesakes, exceptions and conflicts prevent full-name matches. Matching surnames
with nicknames or first-name prefixes (three letters minimum) suggest links.
Email, phone and photo rank higher; shared groups alone aren't enough. Gmail ignores dots and `+` suffixes.
See [chart-only choices](connections.md#same-person-choices) and [other review files](../spec/contacts-preview.md#people-across-chats-and-sources).
