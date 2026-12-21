# Review links

**Review links** (`link-people.html`) lists suggested Sheet matches first,
ordered by recent one-to-one activity.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- **Same person** confirms. **None of these** rejects suggestions and visible
  search results together; **Undo** restores them.
- Use **Find in Sheet** or **Add to Sheet** when suggestions miss. **Not someone
  I track** also hides reach-out suggestions. Restore from **People you don't
  track**; choices without a lasting identity only apply to this build.
- **Later** or **Skip** defers until reload. Reopen from **For later**.
- **Preview exact matches** shows a batch; **Undo all exact matches** reverses
  it. Restore exclusions first; excluded drafts aren't exported.

Drafts don't edit the Sheet. Undo via **Show all people**. **Export reviewed
links** saves `people-links.json`; rebuild privately with `--people-links "<file>"`.
The Review links count includes suggestions and links awaiting a decision.
Choices survive refreshes. **Saved links to check** explains individual exceptions.
[Upgrade older files](../spec/contacts-identity-review.md#saved-review-links-decisions).

## Same person or not

Namesakes, exceptions and conflicts block matches. Same-surname nicknames and
first-name prefixes (three or more letters) only suggest. Email, phone and photo
rank higher; shared groups alone never suggest. Gmail ignores dots and `+` suffixes.
See [chart choices](connections.md#same-person-choices) and
[other review files](../spec/contacts-preview.md#people-across-chats-and-sources).
