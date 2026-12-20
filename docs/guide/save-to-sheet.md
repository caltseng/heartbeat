# Save changes to your Sheet

The **Sheet helper** starts at Windows sign-in. See **Sources → Where changes
are saved** for what goes where.

## Set it up once

1. Sign in to the official `gwscli` as the Sheet owner. Choose **Always allow**
   when prompted about Sheet changes.
2. Create a [private helper config](../spec/contacts-identity-review.md#sheet-helper)
   outside the Heartbeat folder.
3. Install the helper:

   ```powershell
   npm run contacts:sheet-helper -- install --config "<private triage-sync.json>"
   ```

4. Open **Connect Heartbeat** once in each browser or app panel. Then use
   <http://127.0.0.1:47613/>. For a new connection link, run
   `npm run contacts:sheet-helper -- pair`.

## Check, stop or remove it

```powershell
npm run contacts:sheet-helper -- status
npm run contacts:sheet-helper -- stop
npm run contacts:sheet-helper -- start
npm run contacts:sheet-helper -- uninstall
```

It restarts on failure. Find `sheet-helper.log` in
`%LOCALAPPDATA%\Heartbeat\sheet-helper`.

## While you work

- **Done** queues tags and Christian status. If `christian_status` is missing,
  choose **Add Christian column**. Heartbeat rechecks the Sheet and widens the
  grid if needed, within the configured range.
- The sidebar counts unsaved changes. Confirmed non-starts retry on reconnect.
  If a write may have happened, check the Sheet and `triage-sync-receipts.jsonl`
  before choosing **Retry**.
- **Recent saves** lists writes. **Undo** restores unchanged cells.
- **Edit household** saves names, members and notes. If interrupted, use
  **Check status**. Check the Sheet before choosing **Acknowledge**; it
  dismisses the warning without marking the change saved.
- Businesses aren't written. Don't edit or sort while saving.

## Without the helper

Other copies are read-only. **Open in Heartbeat** to edit or **Move to Heartbeat**
to recover drafts. Keep browser data until all drafts have moved.

To apply downloaded **Prepare Sheet changes** by hand:

```powershell
npm run contacts:friendship-tags -- --changes "<friendship-tag-changes.json>" --sheet "<fresh Sheet file>" --output "<new plan.json>"
npm run contacts:friendship-tags -- --readback "<plan.json>" --sheet "<fresh Sheet file>" --output "<new readback.json>"
```

Keep the downloaded file private; it can include Christian status.
