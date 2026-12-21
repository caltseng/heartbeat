# Review links

Open **Review links** (`link-people.html`) to match conversations to Sheet
contacts. Recent one-to-one activity comes first.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- Read the question, compare the suggested contacts, or **Search your Sheet**.
  Shared group chats can explain a suggestion but never create one.
- Choose **Same person** or **None of these**. The latter rejects the shown
  suggestions and visible Sheet search results together; **Undo** restores them
  together. With no displayed contacts,
  it records a no-match choice only.
- Use **Add to Sheet as new contact** to open the Sheet and add a row yourself
  if you have edit access. **Skip** defers the question until you reload; find
  skipped rows under **Skipped for now**.
- **Preview exact matches** shows which links can be confirmed together.
  **Undo all exact matches** reverses the batch.
- **Export reviewed links** downloads `people-links.json`. Save it privately
  and rebuild with `--people-links "<that file>"`.

Drafts never edit the Sheet. Use **Show all people**
to undo saved decisions. Restore excluded people or contacts before undoing a batch.
Drafts hidden by an exclusion are left out of the export.
Saved choices carry over when you refresh your sources. If one needs another
look, **Saved links to check** explains why without holding up the other choices.
For an older export, follow the [one-time upgrade](../spec/contacts-identity-review.md#saved-review-links-decisions).
The Review links count includes only possible matches or links that need a decision,
not every conversation you can search for.

## Same person or not

Full names match unless there's a namesake, saved exception or conflicting
evidence. Nicknames only suggest links; Gmail ignores dots and `+` suffixes.
For chart-only choices, see [Connections](connections.md#same-person-choices).
For other review files, see the [preview spec](../spec/contacts-preview.md#people-across-chats-and-sources).
