# Readable contact tab

The authorized adopter uses separate clean checkouts at the approved PR head
and baseline SHAs with locked dependencies. Use only the approved spreadsheet,
saved inputs and a new private directory outside Git. Never share rows,
receipts or input paths in PRs or chat.

Create a request with `schemaVersion: 1`, `kind: "heartbeat-readable-sheet"`,
`spreadsheetId`, `activeTab` (the current selected title), an unused `trialTab`
and an unused `backupTab` ending in `YYYY-MM-DD`. Pin the full `candidate`
(PR head) and `baseline` (the last `main` commit merged into it) SHAs for
strict migration parity. Qualify live helper runtime differences separately
before trial; never widen the pair. Use absolute local `gwscli`,
`snapshotFile`, `helperConfig` and `refreshConfig` paths. The snapshot must
select the workbook and title; pin both consumers' actual configs. Bound the
helper's `A1` range to cover new headers, two spare columns and future rows.
Tag applies checkbox validation only to explicit status saves, leaving other
blank statuses and spare rows alone.

Use the same saved `snapshotFile` in the helper and as `--sheet` in the
refresh's `recipe.args` for the switch. If refresh normally uses
`sources.sheetRequest`, prepare a saved-input refresh config without that
request and with the same other sources. Keep the old live read request; it
cannot read the reordered columns until its selected-table range and exact
field list are repinned. Resume live reads only with the updated bounded
request, a fresh local refresh directory and the readable baseline. Rollback
requires the saved-input config through the switch, too.

1. Start with a new trial tab and directory. `trial` reads the tab and its
   household table, creates only the trial and verifies every row, including
   merged rows. It refuses to flatten formulas or formatted values. Budget
   four reads and at most 60 writes per trial; the tool refuses oversized grids
   or batches before creation. Keep the two private input copies and receipt.
2. Run the pair with the request's `refreshConfig`, the actual saved-input
   config used for the cutover rebuild. The pair substitutes only its two
   Sheet copies, the private output directories and a common clock. It pins
   saved inputs, including `--review-edits`, the published coverage baselines,
   any saved `--previous-coverage` floor,
   every published Gmail coverage floor, any saved `--gmail-previous` floor,
   and the daily Muse exports in a configured synced folder. Both builds must
   meet every published Gmail floor, subject to explicit `--gmail-remove`
   choices. Stop if a checkout cannot report comparable Gmail coverage.
   If a legacy review pins old Sheet bytes,
   keep a separate immutable copy of the exact `--reviewed-sheet` input; do
   not point it at the shared snapshot that cutover replaces. The pair never
   runs protected collection. For saved native metadata, list the requests
   whose committed runs produced those files in `sources.nativeMetaRuns`;
   conversion matches each old `--native-meta` file's bytes to one receipted
   output and records that selection, in recipe order, as
   `sources.nativeMetaOutputs`. Other outputs of those runs stay unselected.
   Retention (not collection authority) must be unexpired. Otherwise stop
   rather than omit those sources. Require a passing critical-field check
   (`32a3abf9`). Report only counts and revision IDs. Do not publish either
   offline build.
3. Before cutover, pause the Sheet helper and stop scheduled or manual refreshes.
   The writer pause does not require the owner to stop editing or sorting the
   Sheet. Separately, pause Drive sync of the Muse export folder to keep the
   verified inputs stable. Generate a fresh trial and rerun the pair while
   writers are paused so intervening edits are included. `cutover` rereads both tabs
   and the households, refuses any change since verification, checks the
   approved baseline and candidate, recomputes the saved-input digest, checks
   both consumer configs, and swaps the titles by stable Sheet ID in one
   request. It keeps the legacy tab as the dated backup.
   The unchanged active title keeps contact and review bindings stable. The
   shared snapshot is replaced separately, after verified Sheet readback.
   `sheet_input_changed` can occur before or after the title swap. Keep
   writers paused and check the private intent and the current titles by stable
   Sheet ID; the error alone does not tell you whether the swap happened.
   Only start a fresh trial and pair after confirming no swap was attempted.
   If the swap landed and readback failed, or its outcome is uncertain,
   preserve both tabs and reconcile locally. Don't overwrite a concurrent
   edit or replay an uncertain write.
4. Keep consumers paused until both titles and the shared snapshot are
   confirmed and the rebuild succeeds with the same config and inputs. Run
   the rebuild and the reopened helper from the approved candidate checkout;
   an older helper requires the legacy headers and stops on the readable tab.
   Existing
   Sheet references bound to the legacy tab's ID still refer to the backup;
   verify any such references locally rather than editing them automatically.

```powershell
npm run contacts:readable-sheet -- trial "<request.json>" "<empty trial directory>"
npm run contacts:readable-pair -- "<baseline checkout>" "<baseline SHA>" "<PR head SHA>" "<same refreshConfig.json>" "<trial directory>"
npm run contacts:readable-sheet -- cutover "<request.json>" "<trial directory>" --writers-paused
```

To restore the legacy tab, pause the helper and refresh writers again and run:

```powershell
npm run contacts:readable-sheet -- rollback "<request.json>" "<trial directory>" --writers-paused
```

Rollback keeps the readable tab and later edits under the trial title, checks
that the legacy backup is unchanged, and restores the shared snapshot from the
legacy grid. If rollback detects a changed backup, stop and reconcile locally
without overwriting it. Rebuild before restarting the helper; review any later
readable-tab changes still needed in the active tab and reapply them through
Heartbeat where supported. `pre-cutover.json`
retains the original local snapshot. No command deletes either tab.

On an interrupted write, keep writers paused and inspect the private intent
and stable IDs before doing anything else. If both title changes already
landed, rerun the same cutover or rollback command to finish local publication
without sending another rename. Otherwise stop and reconcile locally; never
replay an uncertain write. An interrupted or stale trial needs a new title and
directory, not an overwrite.
