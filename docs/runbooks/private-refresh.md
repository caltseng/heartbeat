# Private dashboard refresh

Use owner-operated Windows (Node/npm, Chromium `HEARTBEAT_BROWSER`) and
official `gwscli` for approved Sheet reads. Follow [private handling](../privacy.md)
and preserve original files and digests.

### Restore Graphiti without the npm registry

With other dependencies installed, stop builds; move `node_modules\graphiti`
aside, never overlay it. Extract the lockfile archive:
`tar.exe -xf <locked-vendor-tgz> -C <empty-folder>`. Move `<empty-folder>\package`
to `node_modules\graphiti`; rebuild.

## 1. Prepare approved inputs

Before acquiring new inputs, use the [import guide](../import-data.md) and
[source cost checklist](../development.md#adding-a-collector).
Check the owner's private pending-gate list (source and PR) before refreshing. Run
`32a3abf9` on each listed source at its next authorized refresh, before
publication. Fix or revert failures; clear entries only after a pass or revert.

| Source | Save in a private input folder |
| --- | --- |
| Sheet | Saved workbook (`--sheet`), or the [bounded read request](../spec/contacts-preview.md#explicit-sheet-dashboard-refresh) with an absolute baseline `sheetFile` and `saved: {}` (`sources.sheetRequest`). |
| Gmail | [Import from Takeout](#gmail-from-takeout) or [continue across gwscli folders](#gmail-across-run-folders). Approved names: `--gmail-names`. |
| Messages | Approved `--observations` batches; separately approved identities and reviewed bindings. |
| WhatsApp | [Approved batches](../spec/contacts-sources.md#whatsapp-019020) (repeat `--whatsapp`). |
| GroupMe | Every numbered original ZIP (`sources.groupMeParts`). |
| Instagram and Messenger | Pin the Instagram Accounts Center ZIP and every Facebook Accounts Center Messages ZIP part in `sources.nativeMetaRequest`. Use a separate profile for optional Messenger encrypted storage. Leave originals intact. |
| Muse | Approved saved recency files (`--muse`); keep source roles distinct from native exports. |

Sheet reads preserve typed status and original grids, excluding formula diagnostics.
Set `cli.spreadsheetFlag: "spreadsheetId"`, pin SHA-256 of exact
`gwscli sheets get_spreadsheet --schema` stdout as `cli.schemaDigest`,
and drop legacy `cli.valuesPath`. Replay saved workbooks with `christian_status`
strings `TRUE`/`FALSE` via `recipe.args` (`--sheet`), not `sources.sheetRequest`.

`sources.manualRuns` validates and saves handoffs, not batches. Use `recipe.args`
for batches, catalogue, people-links, `--review-edits` (helper `heartbeat-edits.jsonl`, unpinned, always latest) and permitted photo manifests/links
([flags](../spec/contacts-preview.md)). Keep photos beside manifests; never infer links.

### Check reported gaps

Add `--owner-misses <owner-misses.json>` to `recipe.args`, outside Git. Use chart names,
an optional `chat`, and a date within seven days of the contact:

```json
{"schemaVersion":1,"misses":[{"source":"messages","person":"Fictional Example","date":"2026-01-15"}]}
```

Use `messages`, `messenger`, `instagram`, `whatsapp`, `groupme`, or `gmail`.
The counts-only `coverage-ledger.json` rejects increases against each target's
prior ledger (`--previous-coverage` for standalone builds). Review replay counts
stale, conflicting and unreadable choices, excluding businesses.

For GroupMe, compute the [protected request](../spec/contacts-sources.md#protected-native-meta-run)
digest in a fresh private preflight:

```powershell
npm run contacts:retrieve-save -- --groupme "<part1.zip>" "<part2.zip>" --output "<empty private preflight>"
(Get-FileHash "<empty private preflight>\groupme-metadata.zip" -Algorithm SHA256).Hash.ToLowerInvariant()
```

Pin the digest and absolute `<runDirectory>\groupme\groupme-metadata.zip`. Use a
separate, empty, approved `outputRoot`. Refresh verifies the rebuilt ZIP before
extraction. Maintain authority/retention; approve photos separately.

### Gmail across run folders

Run `npm run contacts:gmail-gwscli` with `--sheet` and `--saved-gmail`
([people-only queries](../spec/contacts-sources.md#official-gwscli-metadata-retrieval));
continue with `--seed-from` into an empty sibling folder. `--gmail` takes their parent.

### Gmail from Takeout

[Export only approved Mail labels](../import-data.md#google-takeout-no-gmail-api-calls).
Follow the linked steps to import headers locally.

Keep earlier inputs; add `--gmail "<folder>\gmail-takeout-metadata.json"` to
`recipe.args`. Gains: private `contact-import.json`.

### Readable contact tab

The authorized adopter runs this once on a clean checkout at the approved PR
head. Keep the baseline in a separate clean checkout at its approved SHA, with
each checkout's locked dependencies available. Use only the approved
spreadsheet, saved inputs and a new private directory outside Git. Do not copy
Sheet rows, receipts, or input paths into a PR or chat.

Create a request with `schemaVersion: 1`, `kind: "heartbeat-readable-sheet"`,
`spreadsheetId`, `activeTab` (the current selected title), an unused `trialTab`
and an unused `backupTab` ending in `YYYY-MM-DD`. Set `gwscli`, `snapshotFile`,
`helperConfig` and `refreshConfig` to absolute local paths. `snapshotFile`
must already select that workbook and title. Pin the config actually used by
the helper and the refresh. Give the helper a bounded `A1` range that covers
the new headers plus two spare columns and leaves space for new rows.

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
2. Create a private `{"args":[...]}` recipe with the same saved build inputs,
   links, review edits, dates, native inputs and photo bundles used for the
   dashboard. Use saved artifacts, not commands that collect new data. Omit
   the Sheet/input/output flags; the pair supplies the two Sheet copies and a
   common clock. If a legacy review pins old Sheet bytes, pass its exact
   `--reviewed-sheet` file, not a reconstructed or repinned substitute. Run the
   pair and require a passing critical-field check (`32a3abf9`). Report only
   counts and revision IDs. Do not publish either offline build.
3. Before cutover, pause the helper, scheduled or manual refresh, and **all**
   manual edits or sorts. Generate a fresh trial and rerun the pair while
   paused so every intervening edit is included. `cutover` rereads both tabs
   and the households, refuses any change since verification, checks the
   candidate revision and both consumer configs, and swaps the titles by
   stable Sheet ID in one request. It keeps the legacy tab as the dated backup.
   The unchanged active title keeps contact and review bindings stable. The
   shared snapshot is replaced separately, after verified Sheet readback.
4. Keep consumers paused until both titles and the shared snapshot are
   confirmed, then rebuild from that snapshot and reopen the helper. Existing
   Sheet references bound to the legacy tab's ID still refer to the backup;
   verify any such references locally rather than editing them automatically.

```powershell
npm run contacts:readable-sheet -- trial "<request.json>" "<empty trial directory>"
npm run contacts:readable-pair -- "<baseline checkout>" "<baseline SHA>" "<PR head SHA>" "<paired recipe.json>" "<trial directory>"
npm run contacts:readable-sheet -- cutover "<request.json>" "<trial directory>" --writers-paused
```

To restore the legacy tab, pause writers again and run:

```powershell
npm run contacts:readable-sheet -- rollback "<request.json>" "<trial directory>" --writers-paused
```

Rollback keeps the readable tab and later edits under the trial title, checks
that the legacy backup is unchanged, and restores the shared snapshot from the
legacy grid. Rebuild before restarting the helper; reconcile later readable
edits by hand if they are still needed in the active tab. `pre-cutover.json`
retains the original local snapshot. No command deletes either tab.

On an interrupted write, keep writers paused and inspect the private intent
and stable IDs before doing anything else. If both title changes already
landed, rerun the same cutover or rollback command to finish local publication
without sending another rename. Otherwise stop and reconcile locally; never
replay an uncertain write. An interrupted or stale trial needs a new title and
directory, not an overwrite.

## 2. Run or resume

See [schema](private-refresh.schema.json) and [synthetic example](private-refresh.synthetic.example.json).
Paths are config-relative; requests retain their path rules.
Precreate separate, non-nested run, native output and target directories.
Resume with unchanged inputs, config, directory and revision.

Convert an ordered `contacts:csv` array (bare or `{"args":[...]}`); map other
formats to flag/value pairs. Paths resolve relative to the legacy file. Set
`recipe.args: []`, sources and targets in the private template:

```powershell
npm run contacts:refresh -- --convert-recipe "<legacy.json>" --template "<template.json>" --config "<new private refresh.json>"
npm run contacts:refresh -- --config "<private refresh.json>"
```

Conversion never overwrites. Review `--output`, `--native-meta` and legacy
Sheet directory/baseline replacements before typing the displayed approval phrase.

Pin originals; verify schema/ranges; save Sheet; validate handoffs; slim GroupMe;
bind extraction receipt; build once. Require a passing critical-field gate and
verified manifest (CSV or saved People alone exempt). Verify locked Graphiti at
build/publication; `rendererDigest` hashes its LF inline script (SHA-256).
Check `connections.html` before Chromium (**797 px**, **320 px**) and publication.
Prepare recoveries; back up and remove obsolete pages; copy verified
photos/pages, Home last. Never publish exports/manifests.

Old chart bookmarks redirect to `connections.html`. The sidebar shows
"Using saved Sheet" until the helper confirms a matching sync. Store group tags
and same-person links require reviewed evidence.

## 3. Failure or rollback

Inspect `private-refresh-receipt.json`, checkpoints and recoveries locally, never
in chat. Resume transient failures with unchanged config and approved Sheet schema
digest; completed steps and committed Sheet bundles aren't replayed. Reconcile
uncommitted Sheet/protected runs before fresh approval. Remove only confirmed crash
scratch and stale locks after all writers stop. Changed inputs/code require a fresh
run. Fix the named source and field; use `--exclude-critical-field source:field`
only for explicit owner exclusions, never as a workaround. Keep recoveries.

For a partial publication, resume or restore the prior view:

```powershell
npm run contacts:refresh -- --rollback --config "<private refresh.json>"
```

Restore only within retention. Rollback verifies all journals and generations,
refuses missing backups or newer generations, and leaves unrelated files alone.
Honor earliest retention across builds, targets and backups; purging a protected
run doesn't remove dashboard copies.
