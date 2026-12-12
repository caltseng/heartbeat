# Developing Heartbeat

See [delivery rules](../AGENTS.md) and the [command map](../README.md#command-reference).

## Checks and CI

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
- Layout: `scripts/` holds only repository tooling (test runner, type and
  privacy checks, README screenshot capture). Product code lives in `src/contacts/` by concern: `core`
  (shared helpers, types and `REPO_ROOT`; no sibling imports), `sources`, `review`,
  `reports`, `links` and `sheet`. Shared contact imports and graph logic live in
  `model/`; offline rendering and its CLI entry points live in `preview/` and
  are not imported by other product modules. Synthetic demos, shared test
  fixtures and benchmarks live in `dev/`. Only `core/lib.ts` derives the
  repository root from its own location; import `REPO_ROOT` elsewhere.
- Reuse `src/contacts/core/lib.ts` (parsing, digests, bounded private JSON reads,
  HTML escaping, locks, atomic publication, CLI errors), `identity.ts` (exact
  address/name keys and saved-contact lookup), `converter.ts`,
  `collection-store.ts` and the fixtures helpers before adding new
  infrastructure. Keep shared helpers out of CLI and renderer modules.
- CI runs on Windows only with the preinstalled Edge; see `.github/workflows/ci.yml`
  (`HEARTBEAT_BROWSER` selects the executable). Never disable the browser sandbox.
- Run `npm run bench` alone; CI checks correctness, not timings.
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

`docs/assets/screenshots/` holds real captures of the current preview built from
an invented fixture embedded in `scripts/docs-screenshots.ts` (fictional people,
example-domain addresses). Regenerate them whenever the workspace pages or triage UI
changes, then review every image before committing:

```powershell
node --import tsx scripts/docs-screenshots.ts
```

It runs `contacts:csv` in a temporary folder and captures with a throwaway
headless profile (`HEARTBEAT_BROWSER` selects the browser), so no browser chrome,
owner data or open sessions are involved. Never point it at private inputs.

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
