# Heartbeat repository instructions

- Before starting a task, check for a matching skill in `.agents/skills/<name>/SKILL.md` and follow it; if your runtime does not discover repo skills automatically, read the matching file directly.
- Work on topic branches, never directly on `main`. Preserve unrelated work.
- Deliver changes through one pull request per task targeting `main`; reuse the
  existing open PR for the branch. Keep changes and dependencies minimal.
- **AUTHORIZED DELIVERY:** for explicitly authorized `checked_in` work, keep the
  same retained writer through review, rework and merge into `main`. That writer
  may enable GitHub auto-merge or execute a normal merge only after a qualified
  independent reviewer approves the exact final HEAD, required CI passes and
  GitHub protections permit it. Self-review is not independent review; no named
  reviewer session or routine service-owner/manual merge hop is required.
  Never bypass rules/checks or use admin overrides. Explicit ready-only, report
  and draft instructions remain ceilings, not authorization to promote or merge.
- **Relevant validation:** As a best effort, run only the checks relevant to what
  the change touches, and never duplicate one. Run `npm run ci` before publication.
  Once a PR exists, its required `Windows full CI` check is the CI evidence.
  Never rerun an already-passing check on the same head without a concrete reason,
  such as a flake investigation recorded in the PR. Report the exact commit, PR,
  check results and limitations; green CI alone is not independent review or
  merge authorization.
- If your host lacks registry access, dispatch the [Phalanx registry fallback](.github/workflows/phalanx-registry-fallback.yml) from `main` on the exact pushed candidate SHA for `npm run ci` before publication and for needed synthetic screenshots; cite the run URLs. Never dispatch its `npm run ci` for a head already covered by required CI.
- Serialize delivery mutations, reuse the branch's open PR and reconcile uncertain
  outcomes before retrying. Integrate actual target-branch changes when PRs
  conflict, then rerun checks and obtain independent review of the new final HEAD.
  Report exact PR/head/check/review evidence and verify the primary PR merged into
  `main` before claiming `checked_in` or lifting a merge prerequisite; an open
  green PR, approval, auto-merge request or another PR's merge is not delivery.
- Under ready-only, report or draft ceilings do not enable auto-merge, and disable
  pending auto-merge if an authorized target change removes merge authority.
  Delivery authorization changes no synthetic-only validation, private-data/
  source/device access, no-sending or scheduler-activation boundary.
- Repository edits do not amend item acceptance or authorize private runs.
  If retained-writer merging conflicts with an item's owner-only merge or named
  reviewer requirement, the Captain must record the conflict and an explicit
  adoption decision through the execution's decision path before merging.
  Never revive ended writer credentials.
- Heartbeat is a single-user local relationship/interaction graph product.
  Preserve existing `contacts-*` skill names, CONTACTS IDs and storage/schema names.
  No hosting, deployment, backend, product accounts, multi-tenancy, sending,
  pairing, implicit private-source authorization or implicit scheduler activation
  belongs here.
  Unapproved future hosting options may be documented in `docs/spec/`; that is not authorization to implement them.
- Never access accounts/devices/browser sessions or install bridges implicitly.
  Use synthetic tests only unless the owner separately authorizes a bounded run.
  The owner-authorized manual V0 path is `contacts-retrieve`; follow its
  source/field/output approval and local handoff boundary. Routine bounded runs
  use the [standing approval](docs/privacy.md#standing-owner-approval-for-routine-bounded-runs)
  without owner prompts; new scope needs fresh approval. Recurring
  retrieval is [not implemented](docs/privacy.md#recurring-metadata-retrieval).
- Use the [private refresh runbook](docs/runbooks/private-refresh.md) for local
  dashboard refreshes and publication; routine ones run under the standing
  approval (the operating agent reviews the config and runs it with
  `--standing-approval`), and the runbook grants no new source authority.
- Design, test and prioritize contact Sheet changes made through the Heartbeat
  dashboard and Sheet helper. Occasional human Sheet edits are an edge case:
  the importer and helper must tolerate them without breaking or silently
  dropping them. Don't add features, prompts or complexity primarily for hand
  editing. Keep both contact Sheet formats readable by the importer and writable
  by the helper. Keep the readable tab readable: use semicolon-separated aliases,
  one method or address per line, comma-separated tags, a Christian checkbox
  and household names.
  Keep stable IDs, provenance, merges and retained details in collapsed columns.
  Follow the [trial, cutover and rollback runbook](docs/runbooks/readable-contact-tab.md)
  before replacing a live tab.
- Never commit private requests, configuration, credentials or generated
  reports/maps. Keep private metadata, CLI manifests, photos and galleries out
  of PRs, CI and [agent-app artifact stores](docs/privacy.md#agent-app-artifact-stores).
- Preserve source IDs, provenance, explicit coverage, unresolved identities and
  nonzero failure exits. Missing data is unknown, not zero. Do not infer direct
  interactions from group membership or rewrite canonical identities by display name.
- **Coverage:** Show freshness and completeness for every source, never silently
  drop captured evidence, and turn owner-reported misses into build checks.
- Read [development guidance](docs/development.md), the
  [privacy boundary](docs/privacy.md), and the [spec index](docs/spec/README.md)
  before changing collectors or their contracts. Update directly related docs.

## Owner rules

- **Personal data:** Use local paths. The only hard data-storage rule is never put personal data in Git (use paths outside Git worktrees); encryption, ACLs and sync-folder checks are not gates ([privacy policy](docs/privacy.md#contacts-010-owner-approved-policy)).
- **Original exports:** Keep original exports unchanged by default ([retrieval contract](docs/spec/contacts-manual-retrieval.md#capability-canary-bulk-retrieval-and-closeout)).
- **Critical fields:** Never strip authorized person names, group chat names, dates, participants, direction or photos for minimization; exclude message bodies and attachments from imported data ([privacy policy](docs/privacy.md#contacts-010-owner-approved-policy)).
- **Source cost:** For every import or refresh, start with the minimum data the feature needs. Use the cheapest sufficient source: prefer bulk exports, list/search responses or contact lists over per-item reads. Filter noise at the source (people-only mail, no promotions or notifications) and never fetch saved items again. State estimated calls and quota fit before running; brute-force pulls require an explicit owner reason ([collector guidance](docs/development.md#adding-a-collector)).
- **Source evidence:** Before declaring a field absent, inspect raw saved records with format-tolerant checks; projections, manifests and summary flags can drop fields ([retrieval contract](docs/spec/contacts-manual-retrieval.md#capability-canary-bulk-retrieval-and-closeout)).
- **Optional fields:** Drop and count invalid optional or cosmetic fields (such as an invalid avatar URL); never abort the import for them ([GroupMe contract](docs/spec/contacts-sources.md#groupme-candidate)).
- **Importer fixtures:** Mirror real export shapes with synthetic fixtures; importer PRs list those shapes, never real values ([collector guidance](docs/development.md#adding-a-collector)).
- **Import fixes:** If a saved real export exists, the authorized adopter must pass critical-field coverage gate `32a3abf9` on it in a [standing-approval](docs/privacy.md#standing-owner-approval-for-routine-bounded-runs) run before merge. A new-source importer with no saved real export may merge after synthetic tests, required CI and independent review pass. Run the gate at the next refresh of that source; fix or revert the importer if it fails ([collector guidance](docs/development.md#adding-a-collector)).
- **Identity:** Across all sources, same name means same person unless there is a namesake, an explicit exception or conflicting evidence. Obvious name matches to one Sheet contact join automatically, listed under Joined automatically with Not the same; only unclear matches go to Review links ([cross-source identity spec](docs/spec/contacts-preview.md#people-across-chats-and-sources)).
- After imports, every dashboard build runs the same identity pass across the Sheet and all saved sources. Compare label-free names, Sheet Name details and normalized contact methods, then surface unresolved duplicates without merging Sheet rows automatically.
- **Aliases:** Treat `gmail.com` dot and plus-suffix variants as the same mailbox; a curated nickname or 3+ letter first-name prefix with the same last name, an extra middle name or initial, or a previous surname is an obvious match ([cross-source identity spec](docs/spec/contacts-preview.md#people-across-chats-and-sources)).
- **Last contact:** Show when the owner last corresponded with each person in any medium, including every shared group chat and group emails, so the owner can see whom they've lost touch with. Group contact counts because for most people that's the only contact.
- **Portraits:** Show one picture per person ([photo spec](docs/spec/contacts-preview.md#profile-photos-and-owner-links)).
- **Businesses:** Exclude businesses everywhere ([business spec](docs/spec/contacts-preview.md#businesses)).
- **Copy:** Use plain user-facing language, at most one `Last updated` date and no internal notes or jargon such as `snapshot`, `Ring N` or `end exclusive` ([preview spec](docs/spec/contacts-preview.md#csv-preview-and-exits)).
- **Buttons:** Use icon-only buttons with a tooltip and an accessible name for common actions with a clear standard icon (zoom, fit, close, edit, delete, snooze, more actions and contact methods). Keep text only for primary actions or when no clear icon exists ([Connections spec](docs/spec/contacts-preview.md#connections-presentation-parity)).
- **UI controls:** Use shared `ui-` controls and design tokens; add to the kit instead of writing one-off control styles.
- **Desktop first:** Optimize Heartbeat for desktop, because there is currently no mobile component. Design and review UI at 1440x900 and 1920x1080; don't add phone layouts or touch sizing, but keep existing narrow-width checks passing ([UI language](docs/design/ui-language.md#desktop-first)).
- **UI polish:** Every UI change (rendered markup, styles, client scripts or visible copy) follows the [UI language](docs/design/ui-language.md), attaches synthetic screenshots of the changed pages and states at 1440x900 and 1920x1080, records a pass of the [polish checklist](docs/design/polish-checklist.md) in the PR, and gets an independent visual review against the [reference](docs/design/reference/a-calm-home.png) that actually views the screenshots. Re-review after every fix until no polish issue remains; tests passing is not enough. Model, importer and docs-only changes need no screenshots or visual review.
- **Chart camera:** Never auto-zoom or pan on hover or edits ([Connections spec](docs/spec/contacts-preview.md#connections-presentation-parity)).
- **Pickers:** Make long pickers searchable ([Connections spec](docs/spec/contacts-preview.md#connections-presentation-parity)).
- **Flaky tests:** Quarantine flaky tests immediately and fix them separately ([CI guidance](docs/development.md#checks-and-ci)).
