# Developing Heartbeat

See [delivery rules](../AGENTS.md) and the [command map](../README.md#command-reference).

## Checks and CI

The offline Connections map embeds `preview/source-icons` PNGs rasterized from the
legend glyphs in `connection-panel.ts`. Keep the two in sync. Project only
evidenced, enabled platforms through Graphiti's `badges` API; member `caption`
and group `showCountCaption` paint names and counts without selecting a mark.

Use Node.js 20.11.0+ and `npm ci`. Tests run with `tsx`; browser regressions
skip if no Chromium is found.

```powershell
npm run test:contacts
npm run typecheck
npm run check
npm run ci
```

- `check:types` (`scripts/check-types.ts`) caps whole-project implicit-any
  errors and wide exported signatures: lower the cap as counts drop, never raise it.
  Its `STRICT_FILES` must stay free of implicit-any errors; update it when files move.
  Runtime shape/privacy validation stays authoritative for parsed input.
- `scripts/test.ts` discovers `*.test.ts`, starts browser tests first and
  accepts only `--test-name-pattern`. Keep helpers outside Node's test patterns.
- `scripts/docs.test.ts` checks word budgets, the README script index and links.
  Link to [privacy.md](privacy.md) rather than duplicating rules; update existing decisions.
- Tests use temporary synthetic fixtures, never live endpoints, accounts,
  devices or exports. Feature specs define contracts; tests sit beside the source.
- `scripts/` is repo tooling. Under `src/contacts/`, `core/` imports no siblings;
  shared contact loading and graphs live in `model/`, rendering and its CLI
  entry points in `preview/`, and demos, fixtures and benchmarks in `dev/`.
  Product modules outside `preview/` never import it, and `model/` never imports `sheet/`.
  Import `REPO_ROOT` from `core/lib.ts`.
- Reuse `src/contacts/core/lib.ts` (parsing, digests, bounded private JSON reads,
  HTML escaping, locks, atomic publication, CLI errors), `identity.ts` (exact
  address/name keys and saved-contact lookup), `converter.ts`,
  `collection-store.ts` and the fixtures helpers before adding new
  infrastructure. Keep shared helpers out of CLI and renderer modules.
- CI runs on Windows only with the preinstalled Edge; see `.github/workflows/ci.yml`
  (`HEARTBEAT_BROWSER` selects the executable). Never disable the browser sandbox.
  Use `runBrowserChecks(t)` for named boolean checks and call
  `finishBrowserCheck(checks)` in the harness once they are complete.
- Run `npm run bench` alone (Google-photo graph: 3,000 contacts/3,000 nodes in under 1s).
- `npm run check:private` enforces the
  [publication boundary](architecture.md#automated-publication-boundary); new
  output locations or artifact names must extend the guard and its tests.

For graph interaction changes, generate `contacts:demo` and inspect the HTML at
320px/375px portrait, 812px landscape and desktop: no overflow, 44px controls,
keyboard navigation, focus return, no motion and the script-disabled fallback.

If local Edge times out, let overlapping local checks finish and probe installed
Chrome from the worktree (use its provisioned check wrapper if specified):

```powershell
$env:HEARTBEAT_BROWSER = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node --import tsx scripts\browser-startup.ts
```

If it passes, retry with Chrome. On a busy host, `$env:HEARTBEAT_TEST_SERIAL = '1'`
runs `npm run ci` without parallel test files or skipped checks. Report
launch/capture versus teardown failures; preserve privacy and CI gates.

## README screenshots

Regenerate and review `docs/assets/screenshots/` after preview changes:

```powershell
npm run docs:screenshots
```

Captures use fictional `contacts:csv` data and a throwaway headless profile.
Set `HEARTBEAT_BROWSER` to override discovery or pass `-- --output <directory>`
to capture elsewhere. Disconnects and 10-second step timeouts fail by name.
Never use private inputs.

### README GIFs

Re-record and review `docs/assets/gifs/` after triage or Connections changes:

```powershell
npm run docs:gifs
```

It reuses the fictional fixture and throwaway headless browser above, clicks
the real preview, captures timed frames and encodes each loop with ffmpeg (on
`PATH`, or set `HEARTBEAT_FFMPEG`). It fails unless each loop is 3–8 seconds,
at most 960 px wide and 5 MB, and all GIFs total at most 15 MB.

## Adding a collector

For the user-invoked retrieval path, follow
[manual V0](spec/contacts-manual-retrieval.md) instead of building another
connector. No real account access is authorized during implementation.

1. Read the [CONTACTS index](spec/contacts-work-items.md) and
   [technical contract](spec/contacts-technical-spec.md). Preserve stable IDs.
2. Complete the source-specific route/format gate and distinguish a proposed
   adapter from a callable authorized tool. Keep private-run approval separate
   from synthetic implementation. Do not access accounts to build a fixture.
3. Keep acquisition/conversion separate from the shared importer and reuse its
   versioned envelope, namespaced IDs, explicit self identities, roles,
   timestamps, cursors, coverage and provenance. Add no unneeded dependencies.
4. Add focused synthetic cases covering pagination/expiry/failure, unknown
   coverage, replay and format ambiguity. Never commit real-account exports.
5. Update the relevant source skill, capability matrix and affected docs. A skill
   alone does not deliver a live connector; unavailable routes stay visibly
   unavailable. Deliver under [AGENTS.md](../AGENTS.md).

Preserve `contacts-*` skill names, the `src/contacts/` layout, schema version and store
names unless a separately specified compatibility change requires otherwise.
