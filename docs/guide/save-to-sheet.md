# Save tag changes to your Sheet

## Start the helper

Sign in to `gwscli` as the Sheet owner. Keep the
[helper config](../spec/contacts-identity-review.md#sheet-helper) outside Git.

```powershell
npm run contacts:triage-sync -- --config "<private triage-sync.json>"
```

Open the printed link, keep the terminal open, and answer its approval prompts.
Don't edit or sort the Sheet during saves.

## Where edits are saved

| Edit | Saved in |
| --- | --- |
| Friendship tags and Christian marks | Google Sheet after **Done** and verification; businesses are excluded. |
| Review links, reach-out choices and business marks | Private file beside the helper config. Keep that folder across rebuilds. Export reviewed links to apply them. |
| Unsaved drafts and graph display preferences | This browser only. |

## While you tag

The sidebar shows **Saved to Sheet**, an unsaved count, or **Paused** with
**Retry**. Only writes known not to have started resume automatically. Check
uncertain writes in the Sheet and `triage-sync-receipts.jsonl` before retrying.
Conflicts offer **Keep my draft** or **Use Sheet value**.

Approve the first `christian_status` column in the terminal; the helper widens
the grid if needed. Declining keeps the draft.

## Without the helper

A static preview is read-only. Use **Open in Heartbeat** after opening the
helper's printed link once. In the original preview, choose **Move to Heartbeat**
to copy old drafts. Allow the pop-up and approve in the terminal if prompted.
The preview keeps its copies, including conflicts. Check uncertain writes first.

**Prepare Sheet changes** backs up drafts; **Load saved Sheet changes** restores
them in Heartbeat. For manual writes, plan exact cells before editing and verify afterwards:

```powershell
npm run contacts:friendship-tags -- --changes "<friendship-tag-changes.json>" --sheet "<fresh Sheet file>" --output "<new plan.json>"
npm run contacts:friendship-tags -- --readback "<plan.json>" --sheet "<fresh Sheet file>" --output "<new readback.json>"
```

Keep the downloaded file private; it can include Christian status.
