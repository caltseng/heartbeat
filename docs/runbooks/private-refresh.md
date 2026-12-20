# Private dashboard refresh

Use an owner-operated Windows terminal in a prepared Heartbeat checkout, with
Node/npm and Chromium (`HEARTBEAT_BROWSER` if not discoverable). Sign in to
official `gwscli` for approved live Sheet reads; handle other sign-ins,
pairing and reauthentication in native clients.

Follow the [per-source approvals](../spec/contacts-manual-retrieval.md#per-source-routes)
and [private storage policy](../privacy.md#owner-authorized-manual-v0-retrieval).
Approve each run's source, window, fields, read budget and destinations. Keep
unchanged originals and hashes, requests, reviews, state and targets outside
Git, sync/sharing, agent-app storage, development, CI and review.

### Restore Graphiti without the npm registry

With other dependencies installed, stop builds and move `node_modules\graphiti`
aside. Run `tar.exe -xf <locked-vendor-tgz> -C <empty-folder>` using the Graphiti
archive named in `package-lock.json`. On success, move `<empty-folder>\package`
to `node_modules\graphiti` and start a new build. Do not overlay an installation.

## 1. Prepare approved inputs

| Source | Save in a private input folder |
| --- | --- |
| Sheet | Saved workbook (`--sheet`), or the [bounded read request](../spec/contacts-preview.md#explicit-sheet-dashboard-refresh) with an absolute baseline `sheetFile` and `saved: {}` (`sources.sheetRequest`). |
| Gmail | Run `npm run contacts:gmail-gwscli` (approved account, window, call/time budget; newest first; exit 2 lists complete/partial/missing months; rerun resumes), one subfolder per run, all kept. Pass the parent folder as `--gmail` to [merge all runs](../spec/contacts-sources.md#official-gwscli-metadata-retrieval); refresh stops if saved Gmail would shrink. Approved names: `--gmail-names`. |
| Google Messages Web | Approved metadata batches (`--observations`); separately approved participant identities and reviewed bindings if available. No bodies. |
| GroupMe | Every numbered original ZIP (`sources.groupMeParts`). |
| Instagram and Messenger | Separate originals: Instagram Accounts Center ZIP and Messenger encrypted storage ZIP. Pin supported profiles in `sources.nativeMetaRequest`; a Facebook Accounts Center ZIP isn't a substitute. Don't unzip or mix histories. |
| Muse | Approved saved recency files (`--muse`); keep source roles distinct from native exports. |

Use `sources.manualRuns` to validate and save handoffs, not replace importer-ready
batches. List batches, catalogue, reviewed people-links and permitted photo
manifests/links in `recipe.args` ([flags](../spec/contacts-preview.md)). Keep
photos beside their manifests; don't infer identity links.

For GroupMe, use a fresh private preflight folder once to calculate the exact
archive digest for the [protected request](../spec/contacts-sources.md#protected-native-meta-run):

```powershell
npm run contacts:retrieve-save -- --groupme "<part1.zip>" "<part2.zip>" --output "<empty private preflight>"
(Get-FileHash "<empty private preflight>\groupme-metadata.zip" -Algorithm SHA256).Hash.ToLowerInvariant()
```

Pin that digest and the absolute `<runDirectory>\groupme\groupme-metadata.zip`
path in the request. Use a separate, empty, approved native `outputRoot`. The
refresh rebuilds the same metadata ZIP and verifies its digest before extraction.
Keep the request's authority and retention valid; separately approve photo access.

## 2. Run or resume

Use the [schema](private-refresh.schema.json) and [synthetic example](private-refresh.synthetic.example.json).
Config paths are relative to the config; requests keep their own path rules.
Precreate separate non-nested run, native output and target directories.
Resume with the original config, directory and revision. Don't edit inputs
during verification.

For migration, use an ordered `contacts:csv` array (bare or `{"args":[...]}`).
Map other formats to flag/value pairs. Old paths resolve relative to the old
file. Set `recipe.args: []`, sources and targets in the private template:

```powershell
npm run contacts:refresh -- --convert-recipe "<legacy.json>" --template "<template.json>" --config "<new private refresh.json>"
npm run contacts:refresh -- --config "<private refresh.json>"
```

Conversion never overwrites files. Review replacements for `--output`,
`--native-meta` and old Sheet directory/baseline flags before typing the
displayed approval phrase.

In order: pin original bytes; verify Sheet schema/ranges and save the selected
snapshot; validate handoffs; slim GroupMe; run protected extraction and bind its
receipt; build once. The critical-field gate must pass and its manifest must
verify. CSV or saved People alone is outside this gate.
Build and publish verify installed Graphiti against the lockfile's archive.
Refresh checks the staged renderer in `connections.html` before Chromium
(**797 px** and **320 px**) and again before publish. The receipt records the
pinned inline script's SHA-256 (LF line endings) as `rendererDigest`.
Publish prepares every recovery, backs up and removes obsolete optional pages,
and copies verified photos and pages with `dashboard.html` (Home) last. No
exports or manifests are published.

Old connection bookmarks redirect to `connections.html`. The sidebar says
"Using saved Sheet" until the matching helper confirms a sync. The store view
needs reviewed evidence for group tags and same-person links.

## 3. Failure or rollback

Inspect `private-refresh-receipt.json`, checkpoints and recoveries locally;
don't paste them into chat. Resume transient failures with the same config:
completed steps and committed Sheet bundles aren't replayed. Reconcile an
uncommitted Sheet or protected run before fresh approval. After a crash,
remove only confirmed scratch belonging to the stopped run.
Changed inputs or code need a fresh run. On a gate failure, fix the
projection for the named source and field. Use `--exclude-critical-field
source:field` in `recipe.args` only for an explicit owner exclusion, never to
work around a failure. For stale locks, first confirm the recorded process and
all participating writers stopped; remove only the stale lock. Keep recoveries.

For a partial publication, resume or restore the prior view:

```powershell
npm run contacts:refresh -- --rollback --config "<private refresh.json>"
```

Approve restoration only if the prior view is still within retention. Rollback
verifies all journals and current generations before restoring; it refuses
missing backups or a newer generation. It doesn't touch unrelated files. Honor
the earliest retention deadline across staged builds, targets and backups;
purging a protected run alone doesn't remove dashboard copies.
