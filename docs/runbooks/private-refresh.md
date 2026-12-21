# Private dashboard refresh

Use owner-operated Windows (Node/npm, Chromium `HEARTBEAT_BROWSER`), official
`gwscli` for approved Sheet reads, and native sign-ins/pairing. Approve source,
window, fields, budget and destinations [per run](../spec/contacts-manual-retrieval.md#per-source-routes).
Preserve originals/hashes in [private storage](../privacy.md#owner-authorized-manual-v0-retrieval),
outside Git, sync/sharing, agent apps, development, CI and review.

### Restore Graphiti without the npm registry

With other dependencies installed, stop builds; move `node_modules\graphiti`
aside, never overlay it. Extract the lockfile archive:
`tar.exe -xf <locked-vendor-tgz> -C <empty-folder>`. Move `<empty-folder>\package`
to `node_modules\graphiti`; rebuild.

## 1. Prepare approved inputs

Before each source import or refresh, state minimum fields/window, cheapest
sufficient source (bulk exports, lists/searches or contacts over per-item reads),
source filters (people-only mail, no promotions/notifications), estimated calls
including pagination versus remaining quota, and how to resume without refetching.
Brute-force pulls need an explicit owner reason.

| Source | Save in a private input folder |
| --- | --- |
| Sheet | Saved workbook (`--sheet`), or the [bounded read request](../spec/contacts-preview.md#explicit-sheet-dashboard-refresh) with an absolute baseline `sheetFile` and `saved: {}` (`sources.sheetRequest`). |
| Gmail | [Import from Takeout](#gmail-from-takeout) or [continue across gwscli folders](#gmail-across-run-folders). Approved names: `--gmail-names`. |
| Google Messages Web | Approved metadata batches (`--observations`); separately approved participant identities and reviewed bindings if available. No bodies. |
| GroupMe | Every numbered original ZIP (`sources.groupMeParts`). |
| Instagram and Messenger | Separate originals: Instagram Accounts Center ZIP and Messenger encrypted storage ZIP. Pin supported profiles in `sources.nativeMetaRequest`; a Facebook Accounts Center ZIP isn't a substitute. Don't unzip or mix histories. |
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

Keep an assertions file outside Git and add `--owner-misses <file>` to
`recipe.args`. Use a name as shown on the chart, optionally a chat as shown there,
and an approximate calendar day (within seven days of the saved activity):

```json
{"schemaVersion":1,"misses":[{"source":"messages","person":"Fictional Example","date":"2026-01-15"}]}
```

Source IDs are `messages`, `messenger`, `instagram`, `whatsapp`, `groupme`, and
`gmail`. When `--review-edits` is configured, the gate uses the build's Review
links replay report. It counts stale, conflicting, and unreadable saved
choices, but not choices already applied or intentionally set aside as businesses.

The Sources page and `coverage-ledger.json` show counts only. An unknown thread
total is not zero. The private build directory retains the attempted ledger;
only a passing build replaces the ledger beside the published pages. Refreshes
reject an increase in any unused-evidence reason against any publish target's
prior ledger. Standalone builds can bind the same check with
`--previous-coverage <prior preview\coverage-ledger.json>`. Without a prior
ledger, the first successful build establishes the baseline.

For GroupMe, compute the [protected request](../spec/contacts-sources.md#protected-native-meta-run)
archive digest once in a fresh private preflight folder:

```powershell
npm run contacts:retrieve-save -- --groupme "<part1.zip>" "<part2.zip>" --output "<empty private preflight>"
(Get-FileHash "<empty private preflight>\groupme-metadata.zip" -Algorithm SHA256).Hash.ToLowerInvariant()
```

Pin the digest and absolute `<runDirectory>\groupme\groupme-metadata.zip` in the
request. Use a separate, empty, approved native `outputRoot`. Refresh rebuilds
and verifies the ZIP before extraction. Keep authority/retention valid; approve
photo access separately.

### Gmail across run folders

Run `npm run contacts:gmail-gwscli` with `--sheet` and `--saved-gmail`
([people-only queries](../spec/contacts-sources.md#official-gwscli-metadata-retrieval));
continue with `--seed-from` into an empty sibling folder. `--gmail` takes their parent.

### Gmail from Takeout

[Export only approved Mail labels](../import-data.md#google-takeout-no-gmail-api-calls).
Save the ZIP unchanged outside Git. Import headers (zero Gmail API calls):

```powershell
npm run contacts:gmail-takeout -- --input "<Takeout.zip>" --account "<Gmail address>" --output "<empty private folder>"
```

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

Pin originals; verify schema/ranges; save Sheet; validate handoffs; slim
GroupMe; bind extraction receipt; build once. Require a passing
critical-field gate and verified manifest (CSV or saved People alone is exempt).
Build and publish verify locked Graphiti. Refresh checks `connections.html`
before Chromium (**797 px**, **320 px**) and publication. `rendererDigest` is
SHA-256 of its LF inline script. Publish prepares recoveries, backs up and removes
obsolete pages, then copies verified photos/pages with Home last. Never publish exports or manifests.

Old chart bookmarks redirect to `connections.html`. The sidebar shows
"Using saved Sheet" until the helper confirms a matching sync. Store group tags
and same-person links require reviewed evidence.

## 3. Failure or rollback

Inspect `private-refresh-receipt.json`, checkpoints and recoveries locally, never
in chat. Resume transient failures with the same config; completed steps and
committed Sheet bundles aren't replayed. Reuse requires the approved Sheet schema
digest. Reconcile uncommitted Sheet/protected runs before fresh approval.
After a crash, remove only confirmed scratch from
the stopped run. Changed inputs or code require a fresh run. Fix gate failures
at the named source and field. Use `--exclude-critical-field source:field` in
`recipe.args` only for explicit owner exclusions, never as a workaround. Remove
only the stale lock after confirming its process and all writers stopped.
Keep recoveries.

For a partial publication, resume or restore the prior view:

```powershell
npm run contacts:refresh -- --rollback --config "<private refresh.json>"
```

Approve restoration only if the prior view is still within retention. Rollback
verifies all journals and current generations before restoring; it refuses
missing backups or a newer generation. It doesn't touch unrelated files. Honor
the earliest retention deadline across staged builds, targets and backups;
purging a protected run alone doesn't remove dashboard copies.
