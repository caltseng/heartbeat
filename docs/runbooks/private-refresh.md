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
| Muse | [Daily Drive folder](#daily-muse-from-drive) (`sources.museDirectory`) or individual approved recency files (repeat `--muse`); keep these separate from native exports. |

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

### Daily Muse from Drive

1. In Google Drive for desktop, make the approved `muse-exports/chat-recency`
   folder available offline. Set `sources.museDirectory` to its physical local
   folder path, not a Drive URL or a shortcut.
   Keep the refresh run and dashboard outputs in separate, non-synced folders
   outside Git. No additional Drive permissions are needed.
2. Wait for Drive to finish syncing. Keep the dated copies alongside `latest.json`
   and the per-source `-latest.json` copies. Keep other saved sources in the recipe.
3. Set `runDirectory` to a new empty directory for a new refresh. Run
   `npm run contacts:refresh -- --config "<private refresh.json>"` and approve it.
   The refresh reads matching files only; it never changes the Drive folder.

The private run's `muse` checkpoint saves the validated original bytes and
`muse-capture.private.json` with source dates and digests. Identical copies are
saved once. When resuming the same run, the build reuses that checkpoint instead
of reading a newer Drive save. If capture stopped before the checkpoint was
verified, reconcile the interrupted run locally and start a fresh approved
refresh rather than reading new saves into that run. **Sources** shows the newest
Muse export per platform and warns when it is more than two days old, regardless
of how many older saves are retained. Start a new refresh to bring in a later save.
Keep or remove the private run copies according to your approved retention.

### Gmail from Takeout

[Export only approved Mail labels](../import-data.md#google-takeout-no-gmail-api-calls).
Follow the linked steps to import headers locally.

Keep earlier inputs; add `--gmail "<folder>\gmail-takeout-metadata.json"` to
`recipe.args`. Gains: private `contact-import.json`.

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
