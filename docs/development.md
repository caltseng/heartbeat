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

- `scripts/check-types.ts` caps implicit-any and wide exported signatures project-wide.
  Lower caps as counts drop; never raise them. Keep `STRICT_FILES` current and
  implicit-any-free. Validate parsed input shape and privacy at runtime.
- `scripts/test.ts` discovers `*.test.ts`, runs browser tests first and accepts
  `--test-name-pattern` and `--shard`. Windows full CI needs all shards; local CI
  is unsharded. The three-shard run starts Link people, Connections, and
  Friendship tags on separate shards to spread the longest browser work.
  Use hosted timings before changing that order. Keep helpers outside test patterns.
- `scripts/docs.test.ts` checks Owner rules, budgets, script index and links.
  Link [privacy.md](privacy.md) instead of duplicating rules; update existing decisions.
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
  For settled layout in dump-DOM fixtures, finish decorative animations explicitly:
  the virtual time budget does not guarantee iframe animation frames.
- CI runs four test files at once, then `*.latency.test.ts` files alone. Their browser
  latency budgets may re-measure a missed sample on a fresh page (at most five). Keep
  budgets; log samples.
- Use trusted DevTools input throughout cumulative layout-shift checks. DOM clicks
  and synthetic key events do not renew Chromium's recent-input window.
- Run `npm run bench` alone (Google-photo graph: 3,000 contacts/3,000 nodes in under 1s).
- Extend the [publication guard](architecture.md#automated-publication-boundary)
  (`npm run check:private`) and tests for new output locations or artifact names.

Inspect `contacts:demo` at 320/375/797/812px and desktop: evidenced source icons matching the legend,
simultaneous member names, resting counts, no overflow, 44px controls, keyboard navigation,
focus return, no motion and script-disabled fallback.

For Edge timeouts, finish overlapping checks before probing Chrome from the
worktree with any provisioned wrapper:

```powershell
$env:HEARTBEAT_BROWSER = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node --import tsx scripts\browser-startup.ts
```

If Chrome starts, retry with it. On busy hosts, set `$env:HEARTBEAT_TEST_SERIAL = '1'`
for serial CI without skips. Distinguish launch/capture from teardown; retain
privacy and CI gates.

The [quarantine registry](../.github/quarantine.json) uses `quarantined` entries with a
`test` path (for example, `src/contacts/example.test.ts`, relative to the repository root,
with forward slashes) and the Phalanx `item` ID. Quarantine applies to whole test files,
not individual cases. The runner reports each selected quarantined file and its item ID
without loading it, for local runs and CI on any platform. An empty list leaves test
selection and reporting unchanged.

## README screenshots

Follow the [UI language](design/ui-language.md) and [polish checklist](design/polish-checklist.md).
Regenerate and review the 2x documentation set (`docs/assets/screenshots/`)
when its pages change; otherwise use a polish mode below:

```powershell
npm run docs:screenshots
```

Capture Connections at 1440x900 and 390x844: mobile details, person focus, and
dense rings at Fit and both zoom extremes.

```powershell
npm run docs:screenshots -- --connections-polish --output "<review-directory>"
```

Use `--workspace-polish` locally to add Home, People, and Tag (keyboard focus,
Quick tag Undo, simulated Sheet results). Tag runs offline without a real Sheet.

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

Use [manual V0](spec/contacts-manual-retrieval.md) for user-invoked retrieval;
implementation grants no account access.

Before each import or refresh source run, state:

- Minimum feature fields and window.
- Cheapest sufficient source: bulk exports, list/search responses or contact lists over per-item reads.
- Source filters (people-only mail; no promotions or notifications).
- Estimated calls (including pagination) versus remaining quota.
- Resume plan: reuse saved items; never refetch.

Brute-force pulls require an explicit owner reason.

1. Read [specs](spec/README.md) and [contract](spec/contacts-technical-spec.md); preserve stable IDs.
2. Clear route/format gates; distinguish proposals from authorized tools.
   Separate private-run approval; fixtures stay synthetic.
3. Keep acquisition/conversion separate; reuse the importer's versioned envelope,
   namespaced IDs, explicit self identities, roles, timestamps, cursors, coverage
   and provenance. Minimize dependencies.
4. Mirror export shapes synthetically; PRs list shapes only. Cover pagination,
   expiry, failures, unknown coverage, replay and ambiguous formats. If a saved
   real export exists, the authorized adopter must pass critical-field coverage
   gate `32a3abf9` before merge in a separately approved run. A new-source
   importer with no saved real export may merge after synthetic tests, required
   CI and independent review pass. At merge, record the source and PR on the
   owner's [private refresh checklist](runbooks/private-refresh.md#1-prepare-approved-inputs).
   Run the gate at the owner's next separately authorized refresh of that source;
   fix or revert the importer if the gate fails.
5. Update skills, capability matrix and docs. Mark unavailable routes.

Preserve `contacts-*` skill names, `src/contacts/` layout, schema version and store
names absent a separate compatibility change.
