# Review links

Suggested Sheet matches come first, ordered by recent one-to-one activity.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- **Same person** confirms. **None of these** rejects suggestions and visible
  search results together; **Undo** restores them.
- Try **Find in Sheet** or **Add to Sheet**. **Not someone I track** also hides
  reach-out suggestions. Restore under **People you don't track**.
  Choices without a lasting identity apply only to this build.
- Expand **Linked** and use **Unlink** to reverse an approval.
- **Later** or **Skip** defers until reload. Reopen from **For later**.
- **Preview exact matches** shows a batch; **Undo all exact matches** reverses
  it. Restore exclusions first; excluded drafts aren't exported.

Drafts don't edit the Sheet. Undo via **Show all people**. **Export reviewed
links** saves `people-links.json`; rebuild privately with `--people-links "<file>"`.
Choices survive refreshes; **Saved links
to check** explains exceptions. [Upgrade v3](../spec/contacts-identity-review.md#saved-review-links-decisions).

## Duplicate rows in your Sheet

With the helper, review duplicates here or in contact details.
**Keep separate** hides pairs; **Show kept separate** reopens them. **Merge rows**
keeps the fuller row (earlier on ties). Resolve conflicting Christian statuses.
**Recent saves → Undo** restores merged cells after restart. Rebuild afterward.

## Same person or not

Conflicts and namesakes block matches. Same-surname nicknames and first-name
prefixes (three letters minimum) only suggest. Shared groups alone never suggest.
See [chart choices](connections.md#same-person-choices) and
[other review files](../spec/contacts-preview.md#people-across-chats-and-sources).
