# Private dashboard refresh

Use an owner-operated Windows terminal with Node/npm and Chromium
(`HEARTBEAT_BROWSER`). Use official `gwscli` for approved Sheet reads and
native clients for other sign-ins and pairing.

Follow the [per-source approvals](../spec/contacts-manual-retrieval.md#per-source-routes)
and [private storage policy](../privacy.md#owner-authorized-manual-v0-retrieval).
Approve each run's source, window, fields, budget and destinations. Keep originals
and hashes unchanged; keep all run files outside Git, sync/sharing, agent-app
storage, development, CI and review.

### Restore Graphiti without the npm registry

With other dependencies installed, stop builds and move `node_modules\graphiti`
aside. Extract the `package-lock.json` archive with
`tar.exe -xf <locked-vendor-tgz> -C <empty-folder>`. Move `<empty-folder>\package`
to `node_modules\graphiti` and rebuild. Never overlay an installation.

## 1. Prepare approved inputs

| Source | Save in a private input folder |
| --- | --- |
| Sheet | Saved workbook (`--sheet`), or the [bounded read request](../spec/contacts-preview.md#explicit-sheet-dashboard-refresh) with an absolute baseline `sheetFile` and `saved: {}` (`sources.sheetRequest`). |
| Gmail | [Continue across folders](#gmail-across-run-folders). Approved names: `--gmail-names`. |
| Google Messages Web | Approved metadata batches (`--observations`); separately approved participant identities and reviewed bindings if available. No bodies. |
| GroupMe | Every numbered original ZIP (`sources.groupMeParts`). |
| Instagram and Messenger | Separate originals: Instagram Accounts Center ZIP and Messenger encrypted storage ZIP. Pin supported profiles in `sources.nativeMetaRequest`; a Facebook Accounts Center ZIP isn't a substitute. Don't unzip or mix histories. |
| Muse | Approved saved recency files (`--muse`); keep source roles distinct from native exports. |

New Sheet reads preserve typed status and original grid responses, excluding
formula diagnostics. Set
`cli.spreadsheetFlag: "spreadsheetId"` and pin the SHA-256 of exact
`gwscli sheets get_spreadsheet --schema` stdout as `cli.schemaDigest`. Remove
`cli.valuesPath` from older requests. To replay a saved workbook with
`christian_status` strings `TRUE` or `FALSE`, use `--sheet` in `recipe.args`
instead of `sources.sheetRequest`; no new read is needed.

`sources.manualRuns` validates and saves handoffs, not batches. List batches,
catalogue, reviewed people-links and permitted photo manifests/links in
`recipe.args` ([flags](../spec/contacts-preview.md)). Keep photos beside their
manifests; don't infer links.

For GroupMe, use a fresh private preflight folder once to calculate the exact
archive digest for the [protected request](../spec/contacts-sources.md#protected-native-meta-run):

```powershell
npm run contacts:retrieve-save -- --groupme "<part1.zip>" "<part2.zip>" --output "<empty private preflight>"
(Get-FileHash "<empty private preflight>\groupme-metadata.zip" -Algorithm SHA256).Hash.ToLowerInvariant()
```

Pin the digest and absolute `<runDirectory>\groupme\groupme-metadata.zip` path
in the request. Use a separate, empty, approved native `outputRoot`. Refresh
rebuilds and verifies the ZIP before extraction. Keep authority and retention
valid; approve photo access separately.

### Gmail across run folders

Run `npm run contacts:gmail-gwscli` for the approved account/window with
`--sheet "<saved Sheet workbook>"` so contacts are searched, and repeatable
`--saved-gmail "<saved Gmail copy or folder>"` so threads already saved are never
read again. It searches only people mail (sent threads and Sheet contacts;
promotions, social, updates, forums, spam and trash are excluded) and reads one
newest thread per person; the [spec](../spec/contacts-sources.md#official-gwscli-metadata-retrieval)
lists the exact queries and the known one-thread-stale limitation. An earlier
date-only run folder can be the `--seed-from`: its saved reads are kept and its
other found threads are not read.

To continue, use the same flags with `--seed-from "<latest stopped folder>"
--output "<empty sibling folder>"`. The closing report shows threads found per
query type, contacts covered, reads saved versus the full people plan and versus
reading every thread, and minimum further runs; exit 2 means searches or newest
threads remain. Keep folders unchanged outside Git; pass their parent as
`--gmail`.

## 2. Run or resume

Use the [schema](private-refresh.schema.json) and [synthetic example](private-refresh.synthetic.example.json).
Config paths are relative to the config; requests keep their own path rules.
Precreate separate non-nested run, native output and target directories.
Resume with the original config, directory and revision; leave inputs unchanged.

Convert an ordered `contacts:csv` array (bare or `{"args":[...]}`); map other
formats to flag/value pairs. Paths resolve relative to the legacy file. Set
`recipe.args: []`, sources and targets in the private template:

```powershell
npm run contacts:refresh -- --convert-recipe "<legacy.json>" --template "<template.json>" --config "<new private refresh.json>"
npm run contacts:refresh -- --config "<private refresh.json>"
```

Conversion never overwrites files. Review replacements for `--output`,
`--native-meta` and old Sheet directory/baseline flags before typing the
displayed approval phrase.

In order: pin originals; verify Sheet schema/ranges and save the snapshot;
validate handoffs; slim GroupMe; run protected extraction and bind its receipt;
build once. Require a passing critical-field gate and verified manifest (CSV
or saved People alone is exempt). Build and publish verify Graphiti against the
locked archive. Refresh verifies `connections.html` before Chromium (**797 px**,
**320 px**) and again before publication. `rendererDigest` records the inline
script's SHA-256 (LF line endings). Publish prepares recoveries, backs up and
removes obsolete optional pages, then copies verified photos and pages with
`dashboard.html` (Home) last. Never publish exports or manifests.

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
