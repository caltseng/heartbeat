# Save tag changes to your Sheet

The **Sheet helper** uses your signed-in `gwscli` and runs only on your computer.
See **Sources → Where changes are saved** for what goes to the Sheet and what
stays in Heartbeat.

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

## While you tag

- **Done** queues a person's tags and Christian status. Answer terminal prompts;
  don't edit or sort the Sheet during a save.
- If `christian_status` is missing, approve adding it in the terminal. The helper
  widens the grid within the configured range if needed.
- The sidebar counts people with unsaved Sheet changes. Saving resumes when the
  helper reconnects if no write started. After an uncertain write, check the Sheet
  and `triage-sync-receipts.jsonl` before **Retry**.
- For changed Sheet values, use **Keep my draft** or **Use Sheet value**. Businesses
  aren't written.

## Without the helper

Other copies are read-only. Choose **Open in Heartbeat** to edit or **Move them
to Heartbeat** to recover older drafts without downloading them.

To apply downloaded **Prepare Sheet changes** by hand:

```powershell
npm run contacts:friendship-tags -- --changes "<friendship-tag-changes.json>" --sheet "<fresh Sheet file>" --output "<new plan.json>"
npm run contacts:friendship-tags -- --readback "<plan.json>" --sheet "<fresh Sheet file>" --output "<new readback.json>"
```

Keep the downloaded file private; it can include Christian status.
