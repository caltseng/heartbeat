# Save changes to your Sheet

Make contact changes in the Heartbeat dashboard. The **Sheet helper** saves
them to the Sheet and starts at Windows sign-in. See **Sources → Where changes
are saved**.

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
  choose **Add Christian column**. Heartbeat rechecks and widens the grid
  within the configured range.
- The sidebar counts unsaved changes. Confirmed non-starts retry on reconnect.
  If Heartbeat warns that rows moved during a write or that a write may have
  happened, check the Sheet and `triage-sync-receipts.jsonl` before choosing
  **Retry**. A moved row can leave a change on the wrong contact.
- **Recent saves** lists writes. **Undo** restores unchanged cells. After undoing
  a tag or Christian status save, reload the page to see the change. If rows or
  columns move while undoing, the save shows **Undo not confirmed**: check the
  Sheet and `triage-sync-receipts.jsonl`, since another contact's cell may have
  been overwritten. Heartbeat doesn't retry that Undo.
- After interrupted household saves, **Check status** and review the Sheet.
  **Acknowledge** only dismisses the warning. Review existing households before
  choosing **Apply draft**.
- Businesses aren't written. If Heartbeat offers **Keep my draft** and
  **Use Sheet value** for a draft conflict, review both before choosing.

## If you need to edit the Sheet directly

Direct edits are supported as an exception. On the readable tab, type the
person's name in **Name** and separate nicknames
or previous names in **Also known as** with `;`. Use `\;` for a literal semicolon.
Put one phone, email or postal address per line. A phone or email can end with
a label in parentheses, such as ` (Mobile)`. Separate tags with commas; use
`\,` for a comma inside a tag and `\\` for a literal backslash. Leave a field
empty to clear it.

Use the **christian_status** checkbox. Blank and unchecked are distinct; a
legacy "not sure" displays blank until you choose a value. In **Household**,
type an existing household's exact name or clear the cell. Use the helper to
create a household or change its name.

Leave the grouped columns on the right alone. They hold contact IDs, merge
history and original details. When two entries look the same, suffixes such as
`[2]` keep their original details distinct; keep the suffix on the entry you
want to retain. The helper also supports the old JSON layout on the backup tab.

## Without the helper

Other copies are read-only. **Open in Heartbeat** to edit or **Move to Heartbeat**
to recover drafts. Keep browser data until drafts move.

To apply downloaded **Prepare Sheet changes** by hand:

```powershell
npm run contacts:friendship-tags -- --changes "<friendship-tag-changes.json>" --sheet "<fresh Sheet file>" --output "<new plan.json>"
npm run contacts:friendship-tags -- --readback "<plan.json>" --sheet "<fresh Sheet file>" --output "<new readback.json>"
```

Keep the downloaded file private; it can include Christian status.
