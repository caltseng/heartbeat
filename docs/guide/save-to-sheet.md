# Save changes to your Sheet

Tags, households and notes save to your Google Sheet through the **Sheet
helper**. It runs quietly in the background, starts when you sign in to
Windows and uses your signed-in `gwscli`. No window stays open. It keeps every
page change in `heartbeat-edits.jsonl` beside its config, so all its pages
match; other copies are read-only.

## Set it up once

1. Sign in to the official `gwscli` with the Sheet owner's account. When it
   first asks about Sheet changes, choose **Always allow**.
2. Make a private config file outside the Heartbeat folder; see the
   [Sheet helper spec](../spec/contacts-identity-review.md#sheet-helper).
3. Install the helper:

   ```powershell
   npm run contacts:sheet-helper -- install --config "<private triage-sync.json>"
   ```

4. Open the **Connect Heartbeat** link it shows once in each browser or app
   panel. After that, just open <http://127.0.0.1:47613/>. For a new link, run
   `npm run contacts:sheet-helper -- pair`.

The connection survives restarts. Other websites can't use it.

## Check, stop or remove it

```powershell
npm run contacts:sheet-helper -- status
npm run contacts:sheet-helper -- stop
npm run contacts:sheet-helper -- start
npm run contacts:sheet-helper -- uninstall
```

If it stops unexpectedly, it restarts. Its log is `sheet-helper.log` in
`%LOCALAPPDATA%\Heartbeat\sheet-helper`.

## While you work

- **Done** sends a person's tags; the sidebar shows the last save.
- **Recent saves** (the clock button) lists saves. **Undo** restores earlier
  values unless someone changed those cells since.
- In a person's details, **Edit household** changes the household name,
  members or notes such as children's names. Saving checks the Sheet afterwards.
- If the Sheet changed since you loaded it, the page asks before overwriting.
- Businesses are never written. Don't sort the Sheet while saving.

## Without the helper

**Prepare Sheet changes** downloads saved choices. To apply them by hand, plan
exact cell edits and check them afterwards:

```powershell
npm run contacts:friendship-tags -- --changes "<friendship-tag-changes.json>" --sheet "<fresh Sheet file>" --output "<new plan.json>"
npm run contacts:friendship-tags -- --readback "<plan.json>" --sheet "<fresh Sheet file>" --output "<new readback.json>"
```

Keep the downloaded file private; it can include Christian status.
