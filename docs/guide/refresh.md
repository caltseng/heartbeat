# Refresh your data

Heartbeat never fetches anything by itself. To update the pages you save new
exports or metadata files, then rebuild into a new, empty private folder.

## What to save

Follow the [import guide](../import-data.md) for each source: the Google Sheet,
Google Contacts, Gmail, Google Messages, Instagram, Messenger, GroupMe,
WhatsApp and Muse. Each source needs your approval for the account, dates and
fields before anything is collected. Keep every file outside the Heartbeat
folder and out of Git.

## Rebuild

For a repeatable refresh of every source, use the
[private refresh runbook](../runbooks/private-refresh.md):

```powershell
npm run contacts:refresh -- --config "<private refresh.json>"
```

It checks your files, reads the approved Sheet cells, builds once, tests the
pages in a browser and only then copies them to your dashboard folders. If
something goes wrong, `--rollback` restores the previous pages.

For a quick build from files you already saved, call the builder directly:

```powershell
npm run contacts:csv -- --sheet "<saved Sheet file>" --observations "<messages metadata>" --gmail "<gmail metadata>" --output "<new empty private folder>"
```

Add the files that keep your earlier choices: `--people-links`,
`--reach-out-decisions`, `--self-links`, `--photos` with `--photo-links` and the tag list
(`--friendship-tag-catalogue`). Browser drafts such as tags come back with
**Load saved Sheet changes** on [Tag triage](tag-triage.md).

## Results

- Exit code **0**: everything built.
- Exit code **2**: pages were built, but some data is partial; check
  [Data sources](data-sources.md).
- Exit code **1**: nothing was published. Fix the named problem and use a new
  folder.

Builds stop if important details went missing on the way to the pages, such as
names, dates, chat members or photos, if a chat shows an older date than its
saved file, or if the same person appears twice without an explanation. See
[build gates](../spec/README.md#build-gates).
