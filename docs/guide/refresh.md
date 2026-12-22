# Refresh your data

Save new files using the [import guide](../import-data.md) and
[privacy rules](../privacy.md), then rebuild into a fresh private folder.

## Rebuild

For a repeatable refresh with validation and rollback, follow the
[private refresh runbook](../runbooks/private-refresh.md).

For a quick build from saved files, call the builder directly:

```powershell
npm run contacts:csv -- --sheet "<saved Sheet file>" --observations "<messages metadata>" --gmail "<gmail metadata>" --output "<new empty private folder>"
```

Add the files that keep your earlier choices: `--people-links`, `--review-edits` (the helper's `heartbeat-edits.jsonl`),
`--reach-out-decisions`, `--self-links`, `--photos` with `--photo-links` and the tag list
(`--friendship-tag-catalogue`). The [Sheet helper](save-to-sheet.md) keeps tags and other page changes.

## Results

- Exit code **0**: everything built.
- Exit code **2**: pages were built, but some data is partial; check
  [Data sources](data-sources.md).
- Exit code **1**: nothing published; fix the named problem and use a new
  folder.

For a refused build, see [build gates](../spec/README.md#build-gates).
