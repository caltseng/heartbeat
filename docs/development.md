# Developing Heartbeat

See [delivery rules](../AGENTS.md) and the [command map](architecture.md#commands).

## Checks and CI

Use Node.js 20.11.0+ and `npm ci`. Browser tests skip without Chromium.

```powershell
npm run test:contacts
npm run typecheck
npm run check
npm run ci
```

- `check:types` (`scripts/check-types.ts`) caps implicit-any errors and wide
  exported signatures project-wide. Lower caps as counts drop; never raise them.
  Keep `STRICT_FILES` implicit-any-free and update it on moves. Validate parsed
  input shape and privacy at runtime.
- `scripts/test.ts` discovers `*.test.ts`, runs browser tests first and accepts
  `--test-name-pattern` and `--shard`. Windows full CI requires all shards;
  local CI is unsharded. Keep helpers outside test patterns.
- `scripts/docs.test.ts` checks Owner rules, word budgets, script index and links.
  Link to [privacy.md](privacy.md) rather than duplicating rules; update existing decisions.
- Use temporary synthetic fixtures, not live endpoints, accounts, devices or
  exports. Colocate tests with source and follow feature specs.
- [gwscli contract](../src/contacts/dev/gwscli-contract) fakes reject unknown commands, flags or shapes.
  After gwscli updates: `node --import tsx scripts/gwscli-contract.ts --gwscli <gwscli.exe>`.
- See the [module map](architecture.md#module-map). `model/` loads shared contacts
  and graphs; it never imports `sheet/`. Product modules outside `preview/`
  never import it. Benchmarks live in `dev/`. Import `REPO_ROOT` from `core/lib.ts`.
- Reuse `core/lib.ts` (parsing, digests, private reads, escaping, locks, publication,
  CLI errors), `identity.ts` (exact address/name keys and saved-contact lookup), `converter.ts`,
  `collection-store.ts` and fixture helpers. Keep shared helpers out of CLIs and renderers.
- Windows CI uses preinstalled Edge (`.github/workflows/ci.yml`).
  `HEARTBEAT_BROWSER` selects the executable; never disable its sandbox.
  Use `runBrowserChecks(t)` for named boolean checks and `finishBrowserCheck(checks)` to finish.
- Run `npm run bench` alone (Google-photo graph: 3,000 contacts/3,000 nodes in under 1s).
- Extend the [publication guard](architecture.md#automated-publication-boundary)
  (`npm run check:private`) and tests for new output locations or artifact names.

Inspect `contacts:demo` at 320/375/797/812px and desktop: evidenced source icons matching the legend,
simultaneous member names, resting counts, no overflow, 44px controls, keyboard navigation,
focus return, no motion and script-disabled fallback.

If Edge times out, let overlapping checks finish, then probe installed Chrome
in the worktree (using the provisioned check wrapper if specified):

```powershell
$env:HEARTBEAT_BROWSER = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node --import tsx scripts\browser-startup.ts
```

If Chrome starts, retry with it. On busy hosts, set `$env:HEARTBEAT_TEST_SERIAL = '1'`
to run `npm run ci` serially without skips. Distinguish launch/capture from
teardown failures; keep privacy and CI gates.

See the [Windows quarantine registry](../.github/quarantine.json).

## README screenshots

Follow the [UI language](design/ui-language.md) and [polish checklist](design/polish-checklist.md).
After preview changes, regenerate and review the 2x README set in `docs/assets/screenshots/`:

```powershell
npm run docs:screenshots
```

Capture Home, Connections and Tag at 1440x900 and 390x844, including mobile
person sheet, keyboard focus, Quick tag Undo, simulated Sheet results, and dense
Connections rings at Fit and both zoom extremes.
Tag captures block network and never use a real Sheet:

```powershell
npm run docs:screenshots -- --connections-polish --output "<review-directory>"
```

For Sources, Review links and Home attention, use
`npm run docs:screenshots -- --sources-review-polish --output "<review-directory>"`.
On registry fallback, pass only `--output "<review-directory>"` to capture
these states with the standard screenshots.

Use fictional `contacts:csv` data and a disposable headless profile.
Override via `HEARTBEAT_BROWSER` or `-- --output <directory>`. Disconnects and
10-second timeouts name the failing step. Windows stops owned browser processes
and keeps the profile if shutdown is unconfirmed.

### README GIFs

Re-record and review `docs/assets/gifs/` after Tag or Connections changes:

```powershell
npm run docs:gifs
```

Using the same fixture and headless setup, this clicks the real preview, captures
timed frames and encodes with ffmpeg (`PATH` or `HEARTBEAT_FFMPEG`). Each loop must
be 3–8 seconds, at most 960 px wide and 5 MB, with at most 15 MB total.

## Adding a collector

For user-invoked retrieval, use [manual V0](spec/contacts-manual-retrieval.md)
instead of another connector. Implementation authorizes no real account access.

1. Read the [spec index](spec/README.md) and
   [technical contract](spec/contacts-technical-spec.md). Preserve stable IDs.
2. Clear the source-specific route/format gate; distinguish proposed adapters
   from callable authorized tools. Separate private-run approval from synthetic
   implementation; never access accounts for fixtures.
3. Separate acquisition/conversion from the shared importer. Reuse its versioned
   envelope, namespaced IDs, explicit self identities, roles, timestamps, cursors,
   coverage and provenance. Avoid unneeded dependencies.
4. Mirror real export shapes in synthetic fixtures; list only shapes in importer
   PRs. Cover pagination, expiry, failures, unknown coverage, replay and ambiguous
   formats. Import fixes require an authorized real-data pass of gate `32a3abf9`.
5. Update the source skill, capability matrix and affected docs. A skill alone
   isn't a live connector; mark unavailable routes. Follow [AGENTS.md](../AGENTS.md).

Preserve `contacts-*` skill names, `src/contacts/` layout, schema version and store
names absent a separate compatibility change.
