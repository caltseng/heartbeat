# Developing Heartbeat

Read [AGENTS.md](../AGENTS.md): topic branches, PRs to `main`, independent
exact-final-head review and authorized retained-writer delivery.

## Checks and CI

Use Node.js 20.11.0+ (matching CI and the `--import tsx` loader) and run `npm ci`
to restore the pinned TypeScript compiler, Node types and `tsx`. Source and tests
are TypeScript run directly by `tsx`; no JavaScript is emitted into the checkout.
No browser, device, private environment or server is required.

```powershell
npm run test:contacts
npm run typecheck
npm run check
npm run ci
```

- `typecheck` compiles every source and test with `noUnusedLocals`, plus
  `tsconfig.core.json` with `noImplicitAny` for `lib.ts`, `types.ts`,
  `collection-store.ts` and shared test infrastructure. Legacy paths keep
  `strict: false`; this is not full strict-mode coverage. Runtime shape/privacy
  validation remains authoritative for parsed input.
- `check:types` (`scripts/check-types.ts`) fails when whole-project
  `noImplicitAny` errors exceed its cap (lower it as the count drops; never raise
  it) or an exported function takes more than five parameters.
- `check` runs the compiler, `check:types` and `check:private`; `ci` runs `check`
  and `test`.
- `test:contacts` discovers every `*.test.ts` under `scripts/contacts`; `npm test`
  discovers tests throughout `scripts`, including private-boundary tests using
  temporary Git repositories. `scripts/test.ts` passes a sorted explicit file
  list to Node's test runner (Node 20 directory discovery ignores `.ts`) with four
  file workers by default (`--test-concurrency` overrides). Extra Node test
  options follow `--`. New modules and tests need no `package.json` edit.
- `scripts/cli-smoke.test.ts` spawns every package CLI once with invalid
  arguments, covering executable/loader wiring and nonzero failures.
- `scripts/docs.test.ts` enforces the docs word budget: all Markdown under `docs/`
  at most 40,000 words, each `docs/spec` file and the decision log at most 4,000,
  README at most 650. It also keeps the README script index complete and
  repository Markdown file/heading links valid. External URLs are not network
  checks. Keep preview details in [contacts-preview.md](spec/contacts-preview.md),
  state each privacy rule once in [privacy.md](privacy.md) and link to it, and
  update existing decisions rather than appending PR history.

All tests use synthetic fixtures in temporary directories, cleaned up afterward;
no live endpoint, account, device or producer export is verified. Each feature's
spec states its contract; its focused `*.test.ts` covers that contract, including
CLI 0/2/1 exits, private-run denial before reads/writes, immutable or atomic
publication, rollback and stale revision/digest rejection.

### Shared infrastructure

- `scripts/contacts/lib.ts`: BOM-aware JSON parsing, exact-byte versus
  serialized-JSON SHA-256, output-path guards, bounded non-redirected private-file
  reads (`readPrivateFile`), exclusive locks, durable atomic replacement,
  no-clobber publication, CLI error handling, shared validators, canonical JSON
  and one `CollectionError` type whose origin domain keeps infrastructure failures
  distinct from adapter failures. Temporary-file collisions must preserve the
  other writer's file.
- `revisionedStore` backs the identity, curated, prayer, audience and
  reconnection stores. Identity history retains only the pre-change mapping
  (`before`). Inspection never creates a directory or lock.
- `converter.ts` owns the JSON converter failure format and bundle publication
  (`handoff.json`, `report.json`, `request.synthetic.json`) for text, Messenger,
  WhatsApp and email; `runCLI` maps failed/unknown to 1 and
  requires-setup/unsupported to 2. Unsupported Messenger results stay report-only,
  never fabricated empty handoffs. Converters declare immutable bindings in
  `handoff.snapshot`, reserved only with a validated page; regenerate old
  synthetic bundles rather than clearing stores to evade bindings. See the
  [revision contract](spec/contacts-source-revisions.md).
- `collection-store.ts` stores compact revision references; use `readCollection`
  to inspect expanded payloads and keep digests bound to exact on-disk bytes.
- `period.ts` owns period resolution; `collect.ts` re-exports it. A collection
  run reconciles once after all requested sources finish.
- `preview.ts` shares HTML escaping; `links-cli.ts` and `link-confirmation.ts`
  share link-command parsing, output guards and approval selection. Preview APIs
  take named options objects, and one run builds one graph reused for candidates,
  naming coverage and rendering.
- `scripts/fixtures.ts` provides temporary directories with Windows cleanup
  retries and the Chromium headless launcher; `scripts/contacts/fixtures.ts`
  re-exports them with identity-mapping helpers. Keep helper filenames outside
  Node's test patterns (including `test-*`). The async `cli()` helper runs a
  command's `main()` in-process and restores process globals, so keep those cases
  sequential within a file.

### Browser regressions

Browser tests exercise real generated pages and fail on incomplete results;
`HEARTBEAT_BROWSER` selects the executable. Each launch uses a fresh synthetic
profile, a 45-second timeout and file-backed output; Windows cleanup stops only
verified descendant processes of that profile within 15 seconds, otherwise the
test fails. Captured output is checked against 2 MiB per stream. Native failures
remain failures even with exit status zero.

Linux CI selects the regular Chromium ELF on reviewed image `20261122.372.1` and
fails closed if it changes; re-establish the no-upload prerequisite before
approving new provenance. The pinned `ubuntu-22.04` image retires April 17, 2027:
migrate to a validated, sandbox-capable image before the March/April brownouts;
never disable the sandbox. One `windows-2022` job runs full CI with Edge.

For graph interaction checks, generate `contacts:demo` and inspect the HTML at
320px/375px portrait, 812px landscape and desktop: no document overflow, 44px
camera controls, keyboard navigation, focus return, no motion and the
script-disabled fallback.

### Performance

Indexes are run-local and preserve evidence ordering and count bounds. Run timing
checks alone, not under parallel CI load:

```powershell
node --import tsx --test --test-name-pattern="single-page synthetic imports" scripts\contacts\email.test.ts
npm run bench
```

The import target is under 2 seconds at 2,000 events, scaling roughly linearly to
4,000. `bench` measures 1,000/2,000 people and 2,000/4,000 events through
aggregation, summary, graph and reconnection; targets are about 3 seconds for
2,000-person reconnection and summary at most 1.5 times aggregation. CI asserts
correctness, not machine-dependent times; `bench` is not discovered by `npm test`.

### Private boundary and CI workflow

The [local workflow](spec/contacts-local-workflow.md) defines commands and
recovery. `npm run check:private` rejects nonempty public output roots and
private operational Git candidates, including force-added ignored files. Audit
any additional public export path with
`npm run check:private -- --output <directory>`; new output locations or artifact
names must extend the guard. It is not payload scanning or access control.

GitHub Actions runs `.github/workflows/ci.yml` for PRs targeting `main` and pushes
to `main` on Node 20.11.0 with `contents: read`, no secrets and `npm ci`. Its
stable check name is **`Heartbeat synthetic baseline`**. Repository
required-check/ruleset configuration is owner-controlled and must not be
bypassed. Green checks are not independent review or permission to merge.

## Delivery and active-execution adoption

For explicitly authorized `checked_in` work, the same retained writer owns delivery
through independent review, required CI, rework and verified primary-PR merge into
`main`. Any qualified reviewer independent of the writer may review; no particular
named session is required. Self-review does not satisfy this gate. Record the
reviewer's identity, exact final commit and approval evidence alongside the PR
and check results. Only after that review and required CI pass may the writer
enable GitHub auto-merge or execute a normal permitted merge. Repository GitHub
reviews, checks and protections still apply; never waive them, use admin overrides
or require a routine service-owner/manual merge hop instead of authorized delivery.

Keep mutation ownership serialized with the retained writer. Reuse the branch's
one open PR, inspect live state before changing it and reconcile uncertain
push/merge outcomes before retrying so delivery remains idempotent. Conflicting
PRs require integrating actual current `main` changes, not merely retrying merges
or discarding another item's work. Any new head, including integration or review
fixes, requires fresh checks and independent exact-final-head review before merge.
Observe GitHub's primary PR merge and target base before reporting `checked_in`;
an open green PR, approval, auto-merge request or another PR's merge is not delivery.

Explicit `ready_for_check_in`/ready-only targets stop without merge; report-only
work stays a report and explicit draft publication stays draft. Do not enable
auto-merge under those ceilings, and disable pending auto-merge if an authorized
target change removes merge authority. Do not infer promotion from green checks.
Delivery authorization changes no synthetic-only validation, private-data/source/
device access, no-sending or no-scheduling/privacy boundary.

Executions whose immutable acceptance still requires owner-only/manual merge or a
named reviewer are not rewritten by this policy. Captain must record each such
conflict and an explicit adoption decision through the execution's supported
owner/Captain decision path before retained-writer merging; surface the conflict
rather than silently overriding it. Never revive ended writer credentials.

## Adding a collector

For the focused user-invoked retrieval path, follow
[manual V0](spec/contacts-manual-retrieval.md) instead of building another
connector. Its `contacts:retrieve-save` helper publishes projected metadata only.
No real account access is authorized during implementation.

1. Read the [stable register](spec/contacts-work-items.md) and
   [technical contract](spec/contacts-technical-spec.md). Preserve stable IDs.
2. Complete the source-specific route/format gate and distinguish a proposed
   adapter from a callable authorized tool. Keep private-run approval separate
   from synthetic implementation. Do not access accounts to build a fixture.
3. Keep acquisition/conversion separate from the shared importer. Reuse its
   versioned envelope, namespaced source/account IDs, explicit self identities,
   sender/recipient roles, timestamps, cursors, coverage and provenance. Do not
   duplicate collection/storage logic or add unneeded dependencies.
4. Add focused synthetic cases to `scripts/contacts/collect.test.ts` or an
   adapter-specific `*.test.ts`. Exercise pagination/expiry/failure, unknown
   coverage, replay and format ambiguity. Never commit native real-account
   exports or copy another checkout's data.
5. Update the relevant source skill, capability matrix and affected docs. Adding
   a skill alone does not deliver a live connector; unavailable routes must
   remain visibly unavailable. Run `npm run ci`, self-review, commit and publish
   the exact head for independent review and delivery under the item's authorized
   target and publication ceiling.

Preserve `contacts-*` skill names, `scripts/contacts/`, schema version and store
names unless a separately specified compatibility change requires otherwise.
Heartbeat names the product, not a bulk schema rename.

Feature contracts and their focused tests:

| Spec | Command / test |
| --- | --- |
| [Email](spec/contacts-email.md) | `email.test.ts` |
| [Messenger](spec/contacts-messenger.md) | `messenger.test.ts` |
| [Text messages](spec/contacts-text-messages.md) | `text-xml.test.ts` |
| [WhatsApp](spec/contacts-whatsapp-format-gate.md#contacts-020-operation) | `whatsapp.test.ts` |
| [Source operations](spec/contacts-source-operations.md) | `operations.test.ts` |
| [Identity review](spec/contacts-identity-review.md) | `identity-review.test.ts` |
| [Sheet directory](spec/contacts-identity-review.md#sheet-backed-canonical-directory) | `contacts:sheet`, `sheet.test.ts` |
| [Curated records](spec/contacts-curated-records.md) | `contacts:curate`, `curated.test.ts` |
| [Aggregation](spec/contacts-aggregation.md) | `aggregate.test.ts` |
| [Period summary](spec/contacts-period-summary.md) | `contacts:summary`, `summary.test.ts` |
| [Local graph](spec/contacts-local-graph.md) | `contacts:graph`, `graph.test.ts` |
| [Opportunities](spec/contacts-opportunities.md) | `contacts:opportunities`, `opportunities.test.ts` |
| [Reconnection](spec/contacts-reconnection-review.md) | `contacts:reconnect`, `reconnection.test.ts` |
| [Prayer triage](spec/contacts-prayer-triage.md) | `prayer.test.ts` |
| [Life-update audience](spec/contacts-life-update-audience.md) | `audience.test.ts` |
| [Preview refresh](spec/contacts-preview.md#explicit-sheet-dashboard-refresh) | `contacts:refresh`, `refresh-sheet.test.ts` |
| [Manual retrieval](spec/contacts-manual-retrieval.md) | `manual-retrieval.test.ts` |
