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
- If the Sheet changed since you loaded it, the card offers **Keep my draft** or
  **Use Sheet value**.
- If a save is uncertain, check the Sheet and `triage-sync-receipts.jsonl`
  before **Retry Sheet sync**.
- Businesses are never written.

## Without the helper

**Prepare Sheet changes** downloads your drafts. After rebuilding, **Load saved
Sheet changes** brings them back. To apply them by hand, plan exact cell edits
and check them afterwards:

```powershell
npm run contacts:friendship-tags -- --changes "<friendship-tag-changes.json>" --sheet "<fresh Sheet file>" --output "<new plan.json>"
npm run contacts:friendship-tags -- --readback "<plan.json>" --sheet "<fresh Sheet file>" --output "<new readback.json>"
```

Keep the downloaded file private; it can include Christian status.
