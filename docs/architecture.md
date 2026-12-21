# Heartbeat architecture and local data flow

Heartbeat runs locally for one person, with no server, product account,
schedule or background sync. Run commands by hand on saved files.
[V0 retrieval](spec/contacts-manual-retrieval.md) needs separate approval;
[import guards](privacy.md) always apply.

## End-to-end data flow

```mermaid
flowchart LR
  sheet[Google Sheet] -->|gwscli read or saved workbook| inputs
  sources[Google Contacts, Gmail, Google Messages, Muse,<br>Instagram, Messenger, GroupMe, WhatsApp] -->|exports and metadata| inputs
  inputs[Private input folder] --> build[contacts:csv or contacts:refresh]
  links[Reviewed links and decisions] --> build
  build --> gates{Build gates}
  gates -->|pass| pages[Private dashboard folder:<br>dashboard, people, activity,<br>sources, triage, link-people]
  gates -->|fail| stop[Nothing published]
  pages --> helper[Sheet helper: contacts:triage-sync<br>stores edits]
  helper -->|exported files| links
  helper -->|approved writes| sheet
```

1. **Sheet and sources.** The Sheet owns people, households and tags. Other
   sources add dated metadata, never message text ([import guide](import-data.md)).
2. **Private imports.** Keep exports, Sheet files and metadata unchanged in
   private folders. See [commands](#commands) for approved routes.
3. **Build.** `contacts:csv` builds once; `contacts:refresh` validates end to end.
   Both match activity to Sheet contacts by exact address or reviewed links
   and write pages and `contact-import.json`.
4. **Gates.** Before publishing, pass critical-field coverage, latest activity
   and duplicate checks ([build gates](spec/README.md#build-gates)).
   `contacts:refresh` also checks pages in Chromium at 797 and 320 pixels.
5. **Publish.** Refresh copies pages to dashboard folders, `dashboard.html`
   last, with rollback available.
6. **Helper.** `contacts:triage-sync` saves every page edit in private
   `heartbeat-edits.jsonl` (other copies are read-only), writes tags to the
   Sheet through `gwscli` and returns other choices as files
   (`people-links.json`, reach-out decisions) for the next build.

## Module map

Code lives in `src/contacts/`. `core/` imports no sibling folders.

| Folder | Holds |
| --- | --- |
| core/ | Shared types, collection store, identity, lookup and helpers |
| model/ | Contact import model, Sheet tables, field and duplicate coverage gates |
| preview/ | Page rendering, `contacts:csv` and `contacts:refresh` |
| sheet/ | Sheet reads, friendship-tag plans and the Sheet helper |
| links/ | Reviewed people, photo, self and Messages member links |
| sources/ | Source adapters (Gmail, Google, Messenger, text XML, WhatsApp) |
| protected/ | Protected native Meta export runs |
| review/ | Collection, identity review, curated records, operations, manual retrieval |
| reports/ | Aggregation, summaries, Wrapped, graph, reconnection, prayer, audience |
| store/ | Synthetic SQLite store, dashboard and maintenance |
| dev/ | Synthetic demos, rehearsal, fakes and the `gwscli` contract snapshot |

`scripts/` holds the test runner, checks and documentation asset generators.

## Commands

Run `npm run <script> -- <args>`. Builds need a new, empty output folder.
Exit **0** succeeds, **2** is partial, **1** fails without publishing.

| Script | Entry point | What it does |
| --- | --- | --- |
| `contacts:csv` | `preview/contact-csv.ts` | Builds the pages from saved files ([preview](spec/contacts-preview.md)) |
| `contacts:refresh` | `preview/refresh-dashboard.ts` | Validated private refresh, `--rollback`, `--convert-recipe` ([runbook](runbooks/private-refresh.md), [Sheet only](spec/contacts-preview.md#explicit-sheet-dashboard-refresh)) |
| `contacts:retrieve-save` | `review/manual-retrieval.ts` | Saves approved metadata runs ([manual V0](spec/contacts-manual-retrieval.md)) |
| `contacts:sheet` | `sheet/sheet.ts` | Inspects or seeds Sheet snapshots ([directory](spec/contacts-identity-review.md#sheet-backed-canonical-directory)) |
| `contacts:friendship-tags` | `sheet/friendship-tags.ts` | Plans exact tag cell edits and reads them back ([tags](spec/contacts-identity-review.md#friendship-tags)) |
| `contacts:triage-sync` | `sheet/triage-sync.ts` | Sheet helper on `127.0.0.1` ([helper](spec/contacts-identity-review.md#sheet-helper)) |
| `contacts:sheet-helper` | `sheet/helper-service.ts` | Runs it as a background service ([helper](spec/contacts-identity-review.md#sheet-helper)) |
| `contacts:photos` | `links/profile-photos.ts` | Builds the photo gallery ([skill](../.agents/skills/contacts-profile-photos/SKILL.md)) |
| `contacts:portrait-fill` | `preview/close-portraits.ts` | Estimates and optionally fills missing portraits in the closest activity rings |
| `contacts:photo-links` | `links/photo-links.ts` | Confirms photo pairings ([photos](spec/contacts-preview.md#profile-photos-and-owner-links)) |
| `contacts:self-links` | `links/self-links.ts` | Saves your own identities and chart choices ([people](spec/contacts-preview.md#people-across-chats-and-sources)) |
| `contacts:people-links` | `links/people-links.ts` | Confirms cross-source people ([people](spec/contacts-preview.md#people-across-chats-and-sources)) |
| `contacts:messages-members` | `links/messages-members.ts` | Confirms Messages group members ([members](spec/contacts-preview.md#reviewed-messages-group-members)) |
| `contacts:gmail-gwscli` | `sources/gmail-gwscli.ts` | Retrieves Gmail metadata with `gwscli` ([Gmail](spec/contacts-sources.md#official-gwscli-metadata-retrieval)) |
| `contacts:gmail-takeout` | `sources/gmail-takeout.ts` | Imports local Takeout mail headers ([Gmail](import-data.md#google-takeout-no-gmail-api-calls)) |
| `contacts:native-meta-run` | `protected/native-meta-run.ts` | Protected Instagram, Messenger and GroupMe extraction ([run](spec/contacts-sources.md#protected-native-meta-run)) |
| `contacts:email` | `sources/email.ts` | Email metadata pages ([email](spec/contacts-sources.md#email-metadata-013014)) |
| `contacts:google` | `sources/google.ts` | Mock Google People import ([Google](spec/contacts-sources.md#google-identities-011012)) |
| `contacts:messenger` | `sources/messenger.ts` | Messenger shards ([Messenger](spec/contacts-sources.md#messenger-017018)) |
| `contacts:text-xml` | `sources/text-xml.ts` | Text message XML ([texts](spec/contacts-sources.md#text-messages-015016)) |
| `contacts:whatsapp` | `sources/whatsapp.ts` | WhatsApp TXT exports ([WhatsApp](spec/contacts-sources.md#whatsapp-019020)) |
| `contacts:collect` | `review/collect.ts` | Imports metadata into a collection ([technical](spec/contacts-technical-spec.md)) |
| `contacts:review` | `review/identity-review.ts` | Identity review ([review](spec/contacts-identity-review.md)) |
| `contacts:operate` | `review/operations.ts` | Status, refresh, resync, retain, delete, recover ([operations](spec/contacts-source-operations.md)) |
| `contacts:curate` | `review/curated.ts` | Groups, notes and rhythms ([curated](spec/contacts-curated-records.md)) |
| `contacts:aggregate` | `reports/aggregate.ts` | Counts ledger ([aggregation](spec/contacts-aggregation.md)) |
| `contacts:summary` | `reports/summary.ts` | Period reports ([summary](spec/contacts-period-summary.md)) |
| `contacts:wrapped` | `reports/wrapped.ts` | Connection Wrapped ([Wrapped](spec/contacts-wrapped.md)) |
| `contacts:graph` | `reports/graph.ts` | Local maps ([graph](spec/contacts-local-graph.md)) |
| `contacts:demo` | `dev/demo-graph.ts` | Synthetic demo pages and graphs ([graph](spec/contacts-local-graph.md)) |
| `contacts:reconnect` | `reports/reconnection.ts` | Follow-up plans ([reconnection](spec/contacts-reconnection-review.md)) |
| `contacts:opportunities` | `reports/opportunities.ts` | Reconnection signals ([opportunities](spec/contacts-opportunities.md)) |
| `contacts:audience` | `reports/audience.ts` | Life-update recipients ([audience](spec/contacts-life-update-audience.md)) |
| `contacts:prayer` | `reports/prayer.ts` | Prayer plans ([prayer](spec/contacts-prayer-triage.md)) |
| `contacts:store-dashboard` | `store/dashboard-cli.ts` | SQLite dashboard ([store](spec/contacts-preview.md#sqlite-dashboard-and-decisions)) |
| `contacts:store-maintenance` | `store/maintenance-cli.ts` | SQLite maintenance ([maintenance](spec/contacts-source-operations.md#sqlite-store-maintenance)) |
| `contacts:rehearse` | `dev/store-rehearsal.ts` | Synthetic SQLite rollout ([below](#synthetic-sqlite-foundation)) |
| `docs:screenshots` | `scripts/docs-screenshots.ts` | Regenerates README screenshots ([how](development.md#readme-screenshots)) |
| `docs:gifs` | `scripts/docs-gifs.ts` | Re-records README GIFs ([how](development.md#readme-gifs)) |
| `test` | `scripts/test.ts` | All synthetic tests ([checks](development.md#checks-and-ci)) |
| `test:contacts` | `scripts/test.ts` | Contacts tests only |
| `bench` | `dev/lookup-scale.bench.ts` | Lookup benchmark |
| `typecheck` | `tsc --noEmit` | TypeScript |
| `check:types` | `scripts/check-types.ts` | Type ratchet |
| `check:private` | `scripts/check-private-boundary.ts` | Private-file guard ([below](#automated-publication-boundary)) |
| `check` | — | `typecheck`, `check:types` and `check:private` |
| `ci` | — | `check` then `test`; run before publishing |

Run unlisted entry points with `node --import tsx <file>`:
`scripts/gwscli-contract.ts --gwscli <gwscli.exe>` refreshes the
[gwscli contract snapshot](spec/README.md#build-gates);
`scripts/browser-startup.ts` probes local browser startup on timeouts
([development](development.md)). Settings: `HEARTBEAT_BROWSER` (Chromium path),
`HEARTBEAT_FFMPEG` (GIFs), `HEARTBEAT_TEST_SERIAL`.

Removed: `contacts:retrieve-recurring` ([disabled](privacy.md#recurring-metadata-retrieval)).

## Where private files live

Paths only; contents never go in Git, chat, issues or CI.

- **Inputs, configs and outputs:** choose private folders outside Git
  checkouts and synced, shared or agent-app storage: saved Sheet
  workbooks, exports, `refresh.json`, `triage-sync.json`, request files,
  `people-links.json`, reach-out decisions and every build folder.
- **Refresh state:** run directory for `private-refresh-receipt.json` and step
  files; target for published pages.
- **Sheet helper:** `triage-sync-receipts.jsonl` and `heartbeat-edits.jsonl`
  beside its config.
- **Browser storage:** an edit cache, helper key and view preferences.
- **In the repository:** `.private/` and `.tmp/` are ignored;
  `.private/contacts/` holds synthetic data only.

`npm run check:private` blocks commits with known private file names and folders.
The [data schema](spec/contacts-data-schema.md) lists saved fields and files.

## Synthetic SQLite foundation

Sheet owns curated facts; SQLite owns evidence, reviewed bindings and decisions.
Stage pinned `heartbeat-original-<sha256>.json`; only active reconciled identities
bind. `BEGIN IMMEDIATE` serializes writers; WAL readers see committed generations.

`npm run contacts:rehearse` tests cutover, replay, acknowledgement and rollback
(`-- --stress`: one million observations). Dispatch Actions manually or add
`Heartbeat-scale: run` to the rehearsal-changing PR head commit.

Before rollback, verify decision export; stop unless all later decisions,
including unacknowledged browser decisions, can be preserved. Use
`backupInteractionStore`; never copy live SQLite or downgrade in place. Verify
integrity/scope/expiry/generation in a separate root. Reselect the digest-pinned
legacy directory, preserving v2 tabs. Verify the dashboard, disable candidate
imports and invalidate dependents. Never replay stale drafts or restore purged evidence.

Private adoption is disabled; see [adoption gates](spec/contacts-sources.md#protected-adoption-handoff).
Register recovery copies before cutover; require exact write approval
and rich client read-back, not just preflight.

## Local configuration and versioned file handoffs

Keep [pinned handoffs and exit semantics](spec/contacts-technical-spec.md#local-execution-and-interpretation)
private and command-local. Store `curated.json` and its lock/temporaries in
a curated subdirectory or sibling outside the purge inventory. Use fresh report
and graph generations. `graph.svg` is reserved, not emitted.

## Failure and recovery

Follow [atomic collection recovery](spec/contacts-technical-spec.md#storage-atomicity-and-recovery)
and [managed recovery](spec/contacts-source-operations.md#interrupted-operation-recovery).
Unmanaged stores: preserve snapshot/request/handoffs, remove only the exact
verified stale lock, then resume at the matching cursor/period. Never edit
history or use temporary JSON as a snapshot. Uncertain review writes: verify
revision/digest and lock ownership before reinspection/rebind. Rebuild stale
reports from pinned inputs. No recurring retention job.

## Automated publication boundary

`npm run check:private` audits publication roots, redirects and tracked/nonignored
files (including forced adds), not payloads/access. Add destinations via
`-- --output <directory>`; extend guard/tests for new artifacts.

## Summaries and map

Synthetic summaries, [opportunities](spec/contacts-opportunities.md) and
[graphs](spec/contacts-local-graph.md) share one immutable
[aggregate](spec/contacts-aggregation.md) without recounting.
Graphiti owns layout, camera, inputs and typed selection; Heartbeat owns
evidence, identity, filters and decisions. Connections opts into packed rings:
crowded activity bands wrap into lanes without changing their recency order.
Connections hash-pins assets and embeds the MIT notice from the unmodified,
commit/SHA-512-pinned
[Graphiti pack](https://github.com/caltseng/graphiti/actions/runs/50844191078/artifacts/17455638012).
[Decision log](decisions.md).
