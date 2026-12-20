# Review links

Open **Review links** (`link-people.html`) to match conversations to Sheet
contacts. Recent one-to-one activity comes first.

- Compare both sides and their evidence, or **Search your Sheet**.
- Choose **Same person**, **Not the same**, or **Skip**. Find skipped rows under
  **Skipped for now** until you reload. **Undo** reverses your last choice.
- **Preview exact matches** shows which links can be confirmed together.
  **Undo all exact matches** reverses the batch.
- **Export reviewed links** downloads `people-links.json`. Save it privately
  and rebuild with `--people-links "<that file>"`.

Drafts stay in this browser and never edit the Sheet. Use **Show all people**
to undo saved decisions. Restore excluded people or contacts before undoing a batch.
Drafts hidden by an exclusion stay in this browser and are left out of the export.

## Same person or not

Full names match unless there's a namesake, saved exception or conflicting
evidence. Nicknames only suggest links; Gmail ignores dots and `+` suffixes.
For chart-only choices, see [Connections](connections.md#same-person-choices).
For other review files, see the [preview spec](../spec/contacts-preview.md#people-across-chats-and-sources).
