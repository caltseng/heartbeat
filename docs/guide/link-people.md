# Review links

Suggested Sheet matches come first, ordered by recent one-to-one activity.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- **Same person** confirms. **None of these** rejects suggestions and visible results; **Undo** restores both.
- **Add to Sheet** opens it; **Find in Sheet** searches saved names.
  **Not someone I track** hides people here and in Reach out. Restore under
  **People you don't track**. Exclusions without a lasting identity don't carry over.
- **Unlink** under **Linked** reverses an approval.
- **Later** (suggestions: **Skip**) defers until reload. Reopen under **For later**.
- **Preview exact matches** offers batch confirmation; **Undo all exact matches** reverses it.
- **Download reviewed links** saves `people-links.json` for `--people-links "<that file>"`.
  Keep it private: it may contain contact details.

Choices don't edit the Sheet. In groups: **Show all people**, then **Undo**.
Restore exclusions before batch undo. The badge counts undecided links and **Saved links to check**.
Downloaded choices survive refreshes. Check exceptions or
[upgrade an older file](../spec/contacts-identity-review.md#saved-review-links-decisions).

## Same person or not

Conflicts and namesakes block matches. Same-surname nicknames and first-name
prefixes (three letters minimum) only suggest. Shared groups alone never suggest.
See [chart choices](connections.md#same-person-choices) and
[other review files](../spec/contacts-preview.md#people-across-chats-and-sources).
