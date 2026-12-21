# Review links

**Review links** (`link-people.html`) shows recent one-to-one conversations first.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- Compare suggestions or **Search your Sheet**. Choose **Same person** to link.
  **None of these** rejects displayed suggestions and search results together,
  or records no match if none are shown. **Undo** reverses the choice.
- **Add to Sheet as new contact** opens the Sheet for manual editing.
  **Skip** moves the question to **Skipped for now** until reload.
- **Preview exact matches** previews batch confirmation; **Undo all exact matches**
  reverses it.
- **Export reviewed links** downloads `people-links.json`. Keep it private
  and rebuild with `--people-links "<that file>"`.

Drafts never edit the Sheet. **Show all people** lets you undo saved decisions.
Restore exclusions before undoing a batch; excluded drafts aren't exported.
The count includes possible matches and links awaiting a decision.

Saved choices carry over when you refresh your sources. If one needs another
look, **Saved links to check** explains why without holding up the other choices.
For an older export, follow the [one-time upgrade](../spec/contacts-identity-review.md#saved-review-links-decisions).

## Same person or not

Full names match unless namesakes, saved exceptions or conflicting evidence
prevent it. With the same surname, known nicknames and first-name prefixes of
at least three letters suggest links but require confirmation. Matching email,
phone or photo ranks higher; shared groups alone never suggest links. Gmail
ignores dots and `+` suffixes.
See [chart-only choices](connections.md#same-person-choices) and
[other review files](../spec/contacts-preview.md#people-across-chats-and-sources).
