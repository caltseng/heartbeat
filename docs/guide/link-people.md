# Link people

Chats and emails often show a name or number that isn't tied to anyone in your
Sheet. `link-people.html` lets you say who they are. A notice on Connections,
People and Tag triage opens it when someone with dated activity has no saved contact.

- People with recent one-to-one activity come first.
- Each row suggests saved contacts with the evidence behind them. A similar
  name or a shared group chat can suggest someone, but never proves it.
- **Confirm** links the person to that contact; **Not this person** rules the
  suggestion out. **Undo last decision** reverses one choice.
- **Confirm all exact matches** links everyone whose email or phone matches
  exactly. **Preview exact matches** lists them first, and **Undo all exact
  matches** reverses the batch.
- **Export reviewed links** downloads `people-links.json`. Save it in your
  private folder and rebuild with `--people-links "<that file>"`.

Choices are drafts in this browser until you export them. Linking never edits
your Sheet. **Show all people** lets you undo a batch that includes nonmembers.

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
