# Review links

Chats and emails often show a name or number that isn't tied to anyone in your
Sheet. Open **Review links** (`link-people.html`) from the sidebar to say who they
are.

- People with recent one-to-one activity come first.
- Compare the name and sources from your conversations with the person saved
  in your Sheet. A similar name or a shared group chat can suggest someone,
  but never proves it. Use **Search your Sheet** if the right person isn't shown.
- **Same person** saves a link draft. **Not the same** rules the suggestion
  out. **Skip** sets the row aside without saving a decision; find it under
  **Skipped for now** until you reload. The **Undo** button reverses the last choice.
- **Preview exact matches** lists the suggestions eligible for group
  confirmation. **Confirm all exact matches** saves those drafts; **Undo all
  exact matches** reverses that batch.
- **Export reviewed links** downloads `people-links.json`. Save it in your
  private folder and rebuild with `--people-links "<that file>"`.

Choices are drafts in this browser until you export them. Linking never edits
your Sheet.

## Same person or not

Heartbeat treats people with the same full name across sources as the same
person, unless there are two people with that name in one chat, a saved
exception or conflicting evidence. Gmail addresses that differ only by dots or
a `+` suffix count as one mailbox. Nicknames are only suggestions.

To combine or separate people on the chart only, use **Same person as** on
[Connections](connections.md#same-person-choices).

Other review files work the same way: confirm suggestions with
`contacts:people-links`, `contacts:photo-links`, `contacts:self-links` or
`contacts:messages-members`, then rebuild. See the
[preview spec](../spec/contacts-preview.md#people-across-chats-and-sources).
