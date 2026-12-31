# Review links

Sheet suggestions lead, newest direct activity first.

![Review links matching a fictional conversation](../assets/screenshots/review-links.png)

- **Same person** confirms; **None of these** rejects visible matches. **Undo** restores them.
- **Add to Sheet** opens it; **Find in Sheet** searches saved names.
- **Not someone I track** hides reach-outs; restore under **People you don't track**.
  Unidentified choices don't carry over.
- **Linked → Unlink** reverses approval. **For later** reopens deferred matches.
- **Preview exact matches**; restore exclusions before **Undo all exact matches**.

Link choices don't edit the Sheet. In groups: **Show all people**, then **Undo**.
**Download reviewed links** (`people-links.json`) is optional with `--review-edits`.
See **Saved links to check** or [upgrade older choices](../spec/contacts-identity-review.md#saved-review-links-decisions).

## Duplicate rows in your Sheet

Review duplicates here or in contact details. **Keep separate** hides;
**Show kept separate** restores. **Merge rows** keeps the fuller row (earlier on
ties), counting aliases and other details equally in both formats.
Resolve Christian conflicts. **Recent saves → Undo** also restores held
Messages links. Merged rows disappear immediately. Merging, keeping rows
separate, and confirming matches update the **Review links** count.

## Same person or not

Obvious chat matches join; undo under **Joined automatically**. Others suggest;
conflicts and namesakes block. Shared groups alone never suggest.
See [chart choices](connections.md#same-person-choices) and
[other review files](../spec/contacts-preview.md#people-across-chats-and-sources).
