# Save tag changes to your Sheet

Tag choices start as drafts in your browser. The **Sheet helper** writes them to
your Google Sheet as you finish each person. It runs only on your computer,
only while you keep it open, and uses your own signed-in `gwscli`.

## Start the helper

1. Sign in to the official `gwscli` with the account that owns the Sheet.
2. Create a private config file outside the Heartbeat folder, naming your saved
   Sheet file (`sheetFile`), the built `triage.html` (`triageFile`) and the cell
   range. The exact shape is in the
   [Sheet helper spec](../spec/contacts-identity-review.md#sheet-helper).
3. Run:

   ```powershell
   npm run contacts:triage-sync -- --config "<private triage-sync.json>"
   ```

4. Open the `http://127.0.0.1:47613/triage.html#heartbeat-sync=...` link it
   prints. The key in the link lets the page talk to the helper.

Answer any approval prompts in the terminal. Don't edit or sort the Sheet while
the helper is saving.

## While you tag

- **Done** on a person sends their tags. The page shows whether each save
  worked.
- Every page shows **Saved to Sheet**, the number of changes not saved, or
  **Paused** with **Retry**. Heartbeat resumes automatically when it can reach
  the helper and knows no write started. A declined or uncertain write needs
  your attention; it isn't automatically sent again.
- The first Christian mark may need a `christian_status` column. Approve
  adding it in the helper terminal. If the grid has no free column, the helper
  can widen it. Declining keeps the draft and leaves the Sheet unchanged.
- If the Sheet changed since you loaded it, the card offers **Keep my draft** or
  **Use Sheet value**.
- If a save is uncertain, check the Sheet and `triage-sync-receipts.jsonl`
  before **Retry Sheet sync**.
- Businesses are never written.

## Without the helper

A static preview is read-only. Start the helper, open the link from its terminal
once, then use **Open in Heartbeat** to edit. If that preview already has drafts,
choose **Move to Heartbeat** from the same browser and preview address. Allow its
pop-up and answer any prompt in the helper terminal. The original preview keeps
a copy. Conflicting drafts are left there, and copied tags aren't saved to the
Sheet until the helper verifies them. A draft whose earlier write might have
applied needs to be checked before moving.

For a manual backup, **Prepare Sheet changes** downloads drafts and **Load saved
Sheet changes** in Heartbeat brings them back. To apply them by hand, plan exact
cell edits and check them afterwards:

```powershell
npm run contacts:friendship-tags -- --changes "<friendship-tag-changes.json>" --sheet "<fresh Sheet file>" --output "<new plan.json>"
npm run contacts:friendship-tags -- --readback "<plan.json>" --sheet "<fresh Sheet file>" --output "<new readback.json>"
```

Keep the downloaded file private; it can include Christian status.
