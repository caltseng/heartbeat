# Review links

Sheet suggestions lead, newest direct activity first.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- **Same person** confirms; **None of these** rejects visible suggestions and
  results. **Undo** restores them.
- **Find in Sheet** or **Add to Sheet**. **Not someone I track** hides reach-outs;
  restore under **People you don't track**. Unidentified choices are build-only.
- **Linked → Unlink** reverses approval. **Later** or **Skip** defers until reload;
  reopen via **For later**.
- **Preview exact matches**; reverse with **Undo all exact matches**.
  Restore exclusions before export.

Drafts don't edit the Sheet; undo via **Show all people**. **Export reviewed links**
saves `people-links.json` for `--people-links "<file>"`. **Saved links to check**
explains exceptions. [Upgrade v3](../spec/contacts-identity-review.md#saved-review-links-decisions).

## Duplicate rows in your Sheet

With the helper, review duplicates here or in contact details. **Keep separate**
hides; **Show kept separate** restores. **Merge rows** keeps the fuller row
(earlier on ties). Choose between conflicting Christian statuses.
**Recent saves → Undo** works after restart. Rebuild.

## Same person or not

Conflicts and namesakes block matches. Same-surname nicknames and first-name
prefixes (3+ letters) only suggest; shared groups alone don't.
See [chart choices](connections.md#same-person-choices) and
[other review files](../spec/contacts-preview.md#people-across-chats-and-sources).
