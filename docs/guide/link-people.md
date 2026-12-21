# Review links

Open **Review links** (`link-people.html`) to match conversations to Sheet
contacts. Review suggested matches first. People without suggestions are grouped
below; recent one-to-one activity comes first within each group.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- Read the question, compare the suggested contacts, or **Search your Sheet**.
  Shared group chats can explain a suggestion but never create one.
- Choose **Same person** or **None of these**. The latter rejects the shown
  suggestions and visible Sheet search results together; **Undo** restores them
  together.
- With no suggestion, use **Add to Sheet** to open the Sheet and add a row
  yourself, or **Find in Sheet** to search for someone saved under another name.
  **Not someone I track** hides that person from Review links and reach-out
  suggestions. Use **Undo** under **People you don't track** even if they're no
  longer in the review queue. If Heartbeat can identify a person only within
  one chat snapshot, it won't apply the choice to a new snapshot.
- **Later** (or **Skip** on a suggested match) defers the question until you
  reload. Find deferred people under **For later**.
- **Preview exact matches** shows which links can be confirmed together.
  **Undo all exact matches** reverses the batch.
- **Export reviewed links** downloads `people-links.json`. Save it privately
  and rebuild with `--people-links "<that file>"`.

Drafts never edit the Sheet. Use **Show all people**
to undo saved decisions. Restore excluded people or contacts before undoing a batch.
Drafts hidden by an exclusion are left out of the export.
The Review links count includes only possible matches or links that need a decision,
not every conversation you can search for.

## Same person or not

Full names match unless there's a namesake, saved exception or conflicting
evidence. Nicknames only suggest links; Gmail ignores dots and `+` suffixes.
For chart-only choices, see [Connections](connections.md#same-person-choices).
For other review files, see the [preview spec](../spec/contacts-preview.md#people-across-chats-and-sources).
