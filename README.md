# Heartbeat

![Heartbeat wordmark](docs/assets/heartbeat-wordmark.png)

A single-user local relationship/interaction graph with a private JSON store,
curated households, notes and connections. Activity is not relationship quality;
missing data is unknown, not zero.

## What runs today

`/contacts-retrieve` supports bounded, owner-approved metadata handoffs through
inspected tools and normal sign-in. Approve source/account, fields, period,
budget, processor and external output EACH run. Manual retrieval requires no
encryption/ACL/backup audit or fixed retention; Muse cloud/AI metadata processing
needs specific per-run approval, not just sign-in.
Follow the [walkthrough](docs/spec/contacts-manual-retrieval.md) and
[source plan](docs/spec/contacts-retrieval-plan.md); live-source gaps remain explicit.

The [offline preview](docs/spec/contacts-preview.md) accepts supplied CSV/People
snapshots and optional saved observations. It preserves partial coverage,
inferred dates and unresolved identities, without fetching accounts or syncing.
`contacts:refresh` explicitly refreshes selected Sheet ranges and rebuilds that
preview with selected saved inputs; each real invocation needs bounded approval.
These narrow paths enable no generic private import/aggregation/rendering.
Other commands remain synthetic-only except separately authorized photo capture.
Development/tests access no real accounts/devices/archives.

The synthetic [Sheet directory](docs/spec/contacts-identity-review.md#sheet-backed-canonical-directory)
owns individual names/addresses and explicit households after exact-snapshot
adoption. Contacts/CSV seed once, not as competing authority. Existing curated
records retain stable IDs; month rhythms remain months. No live Sheet
connector, private migration or source mutation is implemented.

Keep metadata, inputs/configuration, photos and generated outputs outside Git,
PRs, CI, Library and public shares. Use ignored `.private/` for synthetic runs,
approved external folders for real handoffs. No sending, hosting or schedules.
The [privacy boundary](docs/privacy.md) remains authoritative.

## Command reference

Run `npm run <script> -- <arguments>`. Contracts define flags, outputs and recovery,
not private-use permission. Keep this index complete and under 650 words.

| Script | Purpose / contract |
| --- | --- |
| `contacts:retrieve-save` | [Save approved metadata](docs/spec/contacts-manual-retrieval.md). |
| `contacts:csv` | [Build offline preview](docs/spec/contacts-preview.md). |
| `contacts:refresh` | [Bounded Sheet dashboard refresh](docs/spec/contacts-preview.md#explicit-sheet-dashboard-refresh). |
| `contacts:sheet` | [Seed/inspect canonical Sheet snapshots](docs/spec/contacts-identity-review.md#sheet-backed-canonical-directory). |
| `contacts:photos` | [Bounded friend-photo gallery](.agents/skills/contacts-profile-photos/SKILL.md). |
| `contacts:photo-links` | [Review photo pairings](docs/spec/contacts-preview.md). |
| `contacts:self-links` | [Review owner slots/rules](docs/spec/contacts-preview.md). |
| `contacts:people-links` | [Review cross-source people](docs/spec/contacts-preview.md#people-across-chats-and-sources). |
| `contacts:messages-members` | Review Messages [members](docs/spec/contacts-preview.md#reviewed-messages-group-members)/[identities](docs/spec/contacts-preview.md#reviewed-messages-direct-identities). |
| `contacts:collect` | [Import normalized metadata](docs/spec/contacts-technical-spec.md). |
| `contacts:email` | [Convert Gmail pages](docs/spec/contacts-email.md). |
| `contacts:google` | [Mock People acquisition](docs/spec/contacts-google-capability.md). |
| `contacts:messenger` | [Convert JSON shards](docs/spec/contacts-messenger.md). |
| `contacts:text-xml` | [Convert selected XML](docs/spec/contacts-text-messages.md). |
| `contacts:operate` | [Refresh/resync/purge recovery](docs/spec/contacts-source-operations.md). |
| `contacts:review` | [Canonical identity review](docs/spec/contacts-identity-review.md). |
| `contacts:whatsapp` | [Convert selected TXT](docs/spec/contacts-whatsapp-format-gate.md#contacts-020-operation). |
| `contacts:curate` | [Notes/connections/household rhythms](docs/spec/contacts-curated-records.md). |
| `contacts:audience` | [Review recipients/wording](docs/spec/contacts-life-update-audience.md). |
| `contacts:prayer` | [Confirmed status/plans](docs/spec/contacts-prayer-triage.md). |
| `contacts:aggregate` | [Counts/evidence ledger](docs/spec/contacts-aggregation.md). |
| `contacts:summary` | [Immutable period reports](docs/spec/contacts-period-summary.md). |
| `contacts:graph` | [Pinned local maps](docs/spec/contacts-local-graph.md). |
| `contacts:demo` | [Interactive synthetic graphs](docs/spec/contacts-local-graph.md). |
| `contacts:reconnect` | [Household follow-up review](docs/spec/contacts-reconnection-review.md). |
| `contacts:opportunities` | [Coverage-matched declines/reminders](docs/spec/contacts-opportunities.md). |
| `test:contacts` | [Contacts tests](docs/development.md#checks-and-ci). |
| `test` | [Synthetic tests](docs/development.md#checks-and-ci). |
| `bench` | [Synthetic lookup benchmark](docs/development.md#checks-and-ci). |
| `check:private` | [Private-artifact/public-output guard](docs/development.md#checks-and-ci). |
| `check:types` | [Implicit-any and wide-export ratchet](docs/development.md#checks-and-ci). |
| `check` | [Types, ratchet, private boundary](docs/development.md#checks-and-ci). |
| `ci` | [Check and full suite](docs/development.md#checks-and-ci). |
| `typecheck` | [TypeScript validation](docs/development.md#checks-and-ci). |

## Install and run

Install Node.js 20.11.0+ and Git; dependencies are lockfile-pinned.

```powershell
git clone https://github.com/caltseng/heartbeat.git
Set-Location heartbeat
npm ci
npm run ci
npm run contacts:collect -- --demo --output .private\contacts\demo-001
npm run contacts:collect -- --request .private\contacts\demo-001\request.synthetic.json
```

Choose fresh output; overwrites fail. Replay deduplicates events; Google adds
identities, not activity. `contacts:demo --output .private\contacts\interactive-001`
creates `index.html`; intentional partial WhatsApp history exits 2.
Prepared requests use `contacts:collect --request <file>`; this neither creates
requests nor authorizes acquisition. Private requests fail before store/manifest
output. Exit 0 means declared-scope collection, 2 persisted partial/unavailable/
failed sources, 1 fatal request/storage/locking failure. Inspect nonzero exits.

## Documentation and delivery

Start with [architecture](docs/architecture.md), [workflow](docs/spec/contacts-local-workflow.md),
[product](docs/spec/contacts-store-spec.md), [contracts](docs/spec/contacts-technical-spec.md),
[decisions](docs/decisions.md), [CONTACTS register](docs/spec/contacts-work-items.md),
[provenance](docs/provenance.md) and [branding](docs/spec/heartbeat-branding.md).

Follow [repository rules](AGENTS.md) and [delivery guidance](docs/development.md#delivery-and-active-execution-adoption):
topic branch, one PR to `main`, independent exact-final-head review and required
`Heartbeat synthetic baseline` CI before authorized merge. Open/green is not
checked in. Ready-only/report/draft ceilings remain; no deployment.
