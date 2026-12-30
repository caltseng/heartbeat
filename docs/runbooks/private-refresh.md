# Private dashboard refresh

On owner-operated Windows (Node/npm, Chromium `HEARTBEAT_BROWSER`), use official
`gwscli` for Sheet reads. [Standing-approval](../privacy.md#standing-owner-approval-for-routine-bounded-runs)
runs need no owner prompt; add `--standing-approval`; baseline: an earlier published `sheet/refresh/bundle/sheet-snapshot.json`.
[Preserve originals and digests](../privacy.md).

### Restore Graphiti without the npm registry

With other dependencies installed, stop builds and move `node_modules\graphiti`
aside; don't overlay it. Extract the lockfile archive:
`tar.exe -xf <locked-vendor-tgz> -C <empty-folder>`. Move `<empty-folder>\package`
to `node_modules\graphiti`; rebuild.

## 1. Prepare approved inputs

For new inputs, follow the [import guide](../import-data.md) and
[source cost checklist](../development.md#adding-a-collector).
Before refreshing, check the owner's private pending-gate list (source and PR).
Run `32a3abf9` for each listed source before publishing its next
refresh. Clear entries only after a pass or revert; fix or revert failures.

| Source | Save in a private input folder |
| --- | --- |
| Sheet | Saved workbook (`--sheet`), or the [bounded read request](../spec/contacts-preview.md#explicit-sheet-dashboard-refresh) with an absolute baseline `sheetFile` and `saved: {}` (`sources.sheetRequest`). |
| Gmail | [Import from Takeout](#gmail-from-takeout) or [continue across gwscli folders](#gmail-across-run-folders). Approved names: `--gmail-names`. |
| Messages | Saved `--observations` batches; separately approved identities and reviewed bindings. |
| WhatsApp | [Saved batches](../spec/contacts-sources.md#whatsapp-019020) (repeat `--whatsapp`). |
| GroupMe | Every numbered original ZIP (`sources.groupMeParts`). |
| Instagram and Messenger | Pin the Instagram Accounts Center ZIP and every Facebook Accounts Center Messages ZIP part in `sources.nativeMetaRequest`. Use a separate profile for optional Messenger encrypted storage. Leave originals intact. |
| Muse | [Daily Drive folder](#daily-muse-from-drive) or saved files (repeat `--muse`); keep separate from native exports. |

Sheet reads preserve typed status and original grids, excluding formula diagnostics.
Set `cli.spreadsheetFlag: "spreadsheetId"`, pin SHA-256 of exact
`gwscli sheets get_spreadsheet --schema` stdout as `cli.schemaDigest`,
and drop legacy `cli.valuesPath`. Replay saved workbooks with `christian_status`
strings `TRUE`/`FALSE` via `recipe.args` (`--sheet`), not `sources.sheetRequest`.

`sources.manualRuns` validates and saves handoffs, not batches. Use `recipe.args`
for batches, catalogue, people-links, `--review-edits` (helper `heartbeat-edits.jsonl`, unpinned, always latest) and permitted photo manifests/links
([flags](../spec/contacts-preview.md)). Keep photos beside manifests; never infer links.
Pin [historical review inputs](../spec/contacts-identity-review.md#saved-review-links-decisions) with `--reviewed-link-inputs`.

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
separate, empty `outputRoot`. Refresh verifies the rebuilt ZIP before
extraction. Maintain authority/retention; approve photos separately.

### Gmail across run folders

Run [`contacts:gmail-gwscli`](../spec/contacts-sources.md#official-gwscli-metadata-retrieval)
with `--sheet` and `--saved-gmail`; `--seed-from` into an empty sibling.
Pass their parent to `--gmail`.

### Daily Muse from Drive

Set `sources.museDirectory` to the synced local folder ([Daily Muse exports](../import-data.md#daily-muse-exports)).
Resumed runs reuse the `muse` checkpoint; start a fresh refresh for newer saves.

### Gmail from Takeout

[Export only approved Mail labels](../import-data.md#google-takeout-no-gmail-api-calls)
and import headers locally.

Keep earlier inputs; add `--gmail "<folder>\gmail-takeout-metadata.json"` to
`recipe.args`. Gains: private `contact-import.json`.

## 2. Run or resume

See [schema](private-refresh.schema.json) and [synthetic example](private-refresh.synthetic.example.json).
Paths are config-relative except where requests specify otherwise.
Precreate non-nested run, native output and target directories.
Resume with unchanged inputs, config, directory and revision.

Convert an ordered `contacts:csv` array (bare or `{"args":[...]}`); map other
formats to flag/value pairs. Paths resolve legacy-file-relative. Set
`recipe.args: []`, sources and targets in the private template:

```powershell
npm run contacts:refresh -- --convert-recipe "<legacy.json>" --template "<template.json>" --config "<new private refresh.json>"
npm run contacts:refresh -- --standing-approval --config "<private refresh.json>"
```

Conversion never overwrites. Review `--output`, `--native-meta` and legacy
Sheet directory/baseline replacements first; out-of-scope runs fail
with `refresh_standing_scope`.

Pin originals; verify schema/ranges; save Sheet; validate handoffs; slim GroupMe;
bind extraction receipt; build once. Require a passing critical-field gate and
verified manifest (CSV or saved People alone exempt). Verify locked Graphiti at
build/publication; `rendererDigest` hashes its LF inline script (SHA-256).
Check `connections.html` before Chromium (**797 px**, **320 px**) and publication.
Fresh and resumed builds must keep Gmail coverage from every target and any
`--gmail-previous` baseline. The refresh checks again with all target locks held
before writing. Only losses explicitly allowed by `--gmail-remove` can pass.
Prepare recoveries; back up and remove obsolete pages; copy verified
photos/pages, Home last. Never publish exports/manifests.

Old chart bookmarks redirect to `connections.html`. "Using saved Sheet" stays
until the helper confirms matching sync. Store group tags and same-person links
require reviewed evidence.

## 3. Failure or rollback

Keep `private-refresh-receipt.json`, checkpoints and recoveries local, never in
chat. Resume transient failures with unchanged config and pinned Sheet schema
digest; completed steps and committed Sheet bundles aren't replayed. Reconcile
uncommitted Sheet/protected runs before rerunning. After all writers stop,
remove only confirmed crash scratch and stale locks. Changed inputs/code require
a fresh run. Fix the named source and field; `--exclude-critical-field source:field`
requires an explicit owner exclusion. Keep recoveries.

Follow the [Sheet cutover and rollback runbook](readable-contact-tab.md) for
pauses and conflict recovery. Never overwrite concurrent Sheet edits.

For partial publication, resume or restore:

```powershell
npm run contacts:refresh -- --rollback --config "<private refresh.json>"
```

Restore only within retention. Rollback verifies all journals and generations,
refuses missing backups or newer generations, and leaves unrelated files alone.
Honor earliest retention across builds, targets and backups; purging a protected
run doesn't remove dashboard copies.
