# Developing Heartbeat

[AGENTS.md](../AGENTS.md) is the single home for branch, review and delivery
rules; the [README](../README.md#command-reference) is the single command map.

## Checks and CI

Use Node.js 20.11.0+ and `npm ci`. Source and tests are TypeScript run directly
by `tsx`; no device, private environment or server is required, and browser
regressions skip when no Chromium is found. Script definitions live in `package.json`.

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
- `scripts/test.ts` discovers every `*.test.ts`; new modules and tests need no
  `package.json` edit. Keep helper filenames outside Node's test patterns. It
  starts browser-driving files first and forwards only `--test-name-pattern`.
- `scripts/docs.test.ts` enforces documentation word budgets, the complete README
  script index and local link/anchor validity. State each privacy rule once in
  [privacy.md](privacy.md) and link to it; update existing decisions rather than
  appending PR history.
- All tests use synthetic fixtures in temporary directories; no live endpoint,
  account, device or producer export is verified. Each feature spec states its
  contract; its focused `*.test.ts` sits beside the source in `src/contacts/`.
- `contacts:retrieve-recurring` validates a fresh private owner authorization,
  computes bounded per-source windows and verifies local receipts; it never
  authenticates, fetches, imports or activates a scheduler. Keep recurring tests
  synthetic and separate directory snapshots from interaction deltas.
- Layout: `scripts/` holds only repository tooling (test runner, type and
  privacy checks, README screenshot capture). Product code lives in `src/contacts/` by concern: `core`
  (shared helpers, types, `REPO_ROOT`, synthetic demo), `sources`, `review`,
  `reports`, `preview`, `links` and `sheet`. Only `core/lib.ts` derives the
  repository root from its own location; import `REPO_ROOT` elsewhere.
- Reuse `src/contacts/core/lib.ts` (parsing, digests, bounded private JSON reads,
  HTML escaping, locks, atomic publication, CLI errors), `identity.ts` (exact
  address/name keys and saved-contact lookup), `converter.ts`,
  `collection-store.ts` and the fixtures helpers before adding new
  infrastructure. Keep shared helpers out of CLI and renderer modules.
- Browser tests and image provenance: see `.github/workflows/ci.yml`
  (`HEARTBEAT_BROWSER` selects the executable). The pinned `ubuntu-22.04` image
  retires April 17, 2027: migrate to a validated sandbox-capable image before the
  March/April brownouts; never disable the sandbox.
- Performance: run `npm run bench` alone, not under parallel CI load; CI asserts
  correctness, not machine-dependent timings.
- `npm run check:private` enforces the
  [publication boundary](architecture.md#automated-publication-boundary); new
  output locations or artifact names must extend the guard and its tests.

For graph interaction changes, generate `contacts:demo` and inspect the HTML at
320px/375px portrait, 812px landscape and desktop: no overflow, 44px controls,
keyboard navigation, focus return, no motion and the script-disabled fallback.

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
