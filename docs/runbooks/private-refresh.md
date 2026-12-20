# Private dashboard refresh

Run from a prepared Heartbeat checkout in an owner-operated Windows terminal.
You'll need Node/npm and Chromium (set `HEARTBEAT_BROWSER` to the executable if
not discoverable). For a live Sheet read, sign in to official `gwscli` using
the approved account and scope. Complete other sign-ins, pairing and export
reauthentication in the native clients. This command never handles those.

Follow the [per-source approvals](../spec/contacts-manual-retrieval.md#per-source-routes)
and [private storage policy](../privacy.md#owner-authorized-manual-v0-retrieval).
Approve the exact source, window, fields, read budget and local destinations.
Keep unchanged originals and hashes, requests, reviews, run state and all
targets outside Git, sync/sharing and agent-app storage. No private files in
development, CI or review. One config doesn't authorize another run.

## 1. Prepare approved inputs

| Source | Save in a private input folder |
| --- | --- |
| Sheet | Saved workbook (`--sheet`), or the [bounded read request](../spec/contacts-preview.md#explicit-sheet-dashboard-refresh) with an absolute baseline `sheetFile` and `saved: {}` (`sources.sheetRequest`). |
| Gmail | Run `npm run contacts:gmail-gwscli` for the approved account, window and total call/time budget (rerun to resume); pass its `gmail-gwscli-metadata.json` as `--gmail`. Separately approved display names go in `--gmail-names`. |
| Google Messages Web | Approved metadata batches (`--observations`); separately approved participant identities and reviewed bindings if available. No bodies. |
| GroupMe | Every numbered original ZIP (`sources.groupMeParts`). |
| Instagram and Messenger | Separate originals: Instagram Accounts Center ZIP and Messenger encrypted storage ZIP. Pin supported profiles in `sources.nativeMetaRequest`; a Facebook Accounts Center ZIP isn't a substitute. Don't unzip or mix histories. |
| Muse | Approved saved recency files (`--muse`); keep source roles distinct from native exports. |

Put projected retrieval handoffs in `sources.manualRuns` for validation and
private saving; they do not replace importer-ready batches. List saved batches,
catalogue, people-links and permitted photo manifests/links in `recipe.args`
using the [preview flags](../spec/contacts-preview.md). Keep photo assets beside
their manifests. Review exact identity bindings; don't infer links.

For Gmail, keep the manifest and its `responses` directory together. The
producer reads the newest month first and saves its thread metadata before
searching older months. Exit 2 means the saved input is usable but incomplete:
check the complete, partial and missing month counts locally. Rerun against
the same directory and window to resume from saved pages and threads, subject
to owner approval and the remaining total budget. Don't treat missing months
as evidence of no activity.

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
Config paths are relative to the config; requests retain their own path rules.
Precreate separate non-nested run, native-output and target directories. Use an
empty run directory or resume with the original config, directory and checkout
revision. Don't edit inputs during verification.

To migrate a private recipe, use its ordered `contacts:csv` argument array
(bare array or `{"args":[...]}`); for other formats first map each field to a
flag/value pair. Paths in the old array resolve from its file's directory.
Create a private template with `recipe.args: []`, selected sources and targets:

```powershell
npm run contacts:refresh -- --convert-recipe "<legacy.json>" --template "<template.json>" --config "<new private refresh.json>"
npm run contacts:refresh -- --config "<private refresh.json>"
```

Conversion never overwrites a file. It replaces `--output`, `--native-meta`
and, if using a Sheet request, old directory/baseline flags. Review those
replacements before approving. Type the displayed approval phrase each time.

In order: pin original bytes; verify Sheet schema/ranges and save the selected
snapshot; validate handoffs; slim GroupMe; run protected extraction and bind its
receipt; build once. The critical-field gate must pass and its manifest must
verify. CSV or saved People alone has no fields covered by this gate. Chromium
checks the offline workspace at **797 px** and **320 px**.
Only then are recoveries prepared for every target; verified photos and pages
are copied locally with `dashboard.html` last in each target. Obsolete optional
pages are backed up and removed. Original exports and manifests aren't copied
to targets. Coverage can still be partial.

## 3. Failure or rollback

Read `private-refresh-receipt.json`, per-step checkpoints and target recoveries
locally; don't paste them into chat. Retry transient local failures with the
same config: completed steps and committed Sheet bundles are verified, not
replayed. An uncommitted Sheet or protected run needs reconciliation before a
fresh approval and run. Check the private run/preflight parent for scratch
extractions after a crash; remove only the stopped run's confirmed scratch.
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
