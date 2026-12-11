# Heartbeat

![Heartbeat wordmark](docs/assets/heartbeat-wordmark.png)

A single-user, local tool for keeping up with people: your Google Sheet of
contacts plus saved message metadata become an offline dashboard. Activity is
not relationship quality; missing data is unknown, not zero. No hosting,
sending or background sync. A separately owner-authorized local recurring
metadata job is distinct from one-off retrieval and is never activated by this
repository.

## What it does today

- **Sheet directory.** A saved Sheet snapshot is the contact authority: one
  row per person, a stable Contact ID and that person's own emails and phones.
  Households only group people by explicit reference, never by guessing
  ([directory](docs/spec/contacts-identity-review.md#sheet-backed-canonical-directory)).
- **Saved evidence.** Saved Google Messages, Gmail and chat-recency metadata
  (no bodies) links to people only by exact address or your review. It covers
  only what was captured; it is never complete history.
- **Offline workspace.** `contacts:csv` (saved files) or `contacts:refresh`
  (one approved Sheet read) writes linked pages: `dashboard.html`
  (Connections graph first), People, Activity and Data sources. Headers show
  each source's last retrieval or unknown. Rebuild to see changes
  ([preview](docs/spec/contacts-preview.md)).

![Connections page: per-source retrieval ages above a map of fictional contacts](docs/assets/screenshots/dashboard-connections.png)

![Data sources page: when each fictional source was retrieved and what it covers](docs/assets/screenshots/dashboard-sources.png)

- **Friendship-tag triage.** A separate `triage.html`, linked from the
  dashboard, orders contacts by observed direct texts. Tag cards from a
  reusable catalogue, where children imply parents (shown dashed), or accept
  owner-prepared proposals. **Submit only saves a local browser draft.**

![Triage cards for fictional contacts with one local draft, one unsaved selection and inherited tags](docs/assets/screenshots/triage-cards.png)

![One contact whose Sheet tag Maple Street implies an inherited, dashed Neighbors tag](docs/assets/screenshots/triage-contact.png)

- **Guarded apply.** Downloaded drafts go to `contacts:friendship-tags`, which
  plans tag-only cells by Contact ID and rejects stale or conflicting values.
  `--apply` edits synthetic snapshots only. A real change needs a separately
  approved write and is confirmed only when `--readback` of a fresh read shows it
  ([tags](docs/spec/contacts-identity-review.md#friendship-tags)).

Owner-approved [manual retrieval](docs/spec/contacts-manual-retrieval.md) saves
metadata, approved each run; preview and tag commands read saved files and
`contacts:refresh` one approved Sheet read. Other commands are synthetic-only
except separately authorized photo capture. Recurring retrieval requires its
own exact-scope private authorization and local receipt gate; a schedule alone
does not authorize reads. Keep private inputs and outputs outside Git under the
[privacy boundary](docs/privacy.md).

## Command reference

Run `npm run <script> -- <arguments>`; contracts define flags and outputs, not
private-use permission. Keep this index complete.

| Script | Contract |
| --- | --- |
| `contacts:retrieve-save` | [Save approved metadata](docs/spec/contacts-manual-retrieval.md) |
| `contacts:retrieve-recurring` | [Recurring authorization and receipts](docs/spec/contacts-manual-retrieval.md#owner-authorized-recurring-retrieval) |
| `contacts:csv` | [Offline preview](docs/spec/contacts-preview.md) |
| `contacts:refresh` | [Sheet refresh](docs/spec/contacts-preview.md#explicit-sheet-dashboard-refresh) |
| `contacts:sheet` | [Sheet snapshots](docs/spec/contacts-identity-review.md#sheet-backed-canonical-directory) |
| `contacts:photos` | [Photo gallery](.agents/skills/contacts-profile-photos/SKILL.md) |
| `contacts:photo-links` | [Photo pairings](docs/spec/contacts-preview.md#profile-photos-and-owner-links) |
| `contacts:self-links` | [Owner slots](docs/spec/contacts-preview.md#people-across-chats-and-sources) |
| `contacts:people-links` | [Cross-source people](docs/spec/contacts-preview.md#people-across-chats-and-sources) |
| `contacts:messages-members` | [Messages members](docs/spec/contacts-preview.md#reviewed-messages-group-members) |
| `contacts:friendship-tags` | [Tag plans](docs/spec/contacts-identity-review.md#friendship-tags) |
| `contacts:collect` | [Import metadata](docs/spec/contacts-technical-spec.md) |
| `contacts:email` | [Gmail pages](docs/spec/contacts-sources.md#email-metadata-013014) |
| `contacts:google` | [Mock People](docs/spec/contacts-sources.md#google-identities-011012) |
| `contacts:messenger` | [Messenger shards](docs/spec/contacts-sources.md#messenger-017018) |
| `contacts:text-xml` | [Text XML](docs/spec/contacts-sources.md#text-messages-015016) |
| `contacts:operate` | [Source recovery](docs/spec/contacts-source-operations.md) |
| `contacts:review` | [Identity review](docs/spec/contacts-identity-review.md) |
| `contacts:whatsapp` | [WhatsApp TXT](docs/spec/contacts-sources.md#whatsapp-019020) |
| `contacts:curate` | [Notes/rhythms](docs/spec/contacts-curated-records.md) |
| `contacts:audience` | [Recipients](docs/spec/contacts-life-update-audience.md) |
| `contacts:prayer` | [Prayer plans](docs/spec/contacts-prayer-triage.md) |
| `contacts:aggregate` | [Counts ledger](docs/spec/contacts-aggregation.md) |
| `contacts:summary` | [Period reports](docs/spec/contacts-period-summary.md) |
| `contacts:graph` | [Local maps](docs/spec/contacts-local-graph.md) |
| `contacts:demo` | [Synthetic graphs](docs/spec/contacts-local-graph.md) |
| `contacts:reconnect` | [Follow-ups](docs/spec/contacts-reconnection-review.md) |
| `contacts:opportunities` | [Opportunities](docs/spec/contacts-opportunities.md) |
| `test:contacts` | [Contacts tests](docs/development.md#checks-and-ci) |
| `test` | [Synthetic tests](docs/development.md#checks-and-ci) |
| `bench` | [Benchmark](docs/development.md#checks-and-ci) |
| `check:private` | [Private guard](docs/development.md#checks-and-ci) |
| `check:types` | [Type ratchet](docs/development.md#checks-and-ci) |
| `check` | [All checks](docs/development.md#checks-and-ci) |
| `ci` | [Checks and tests](docs/development.md#checks-and-ci) |
| `typecheck` | [TypeScript](docs/development.md#checks-and-ci) |

## Install and run

Install Node.js 20.11.0+ and Git; dependencies are lockfile-pinned.

```powershell
git clone https://github.com/caltseng/heartbeat.git
Set-Location heartbeat
npm ci
npm run ci
npm run contacts:demo -- --output .private\contacts\interactive-001
```

Outputs must be fresh directories. Exit 2 means a persisted partial result,
1 a failure with nothing published. The screenshots above come from fictional
data; [regenerate them](docs/development.md#readme-screenshots).

## Documentation and delivery

Start with [architecture](docs/architecture.md), [development](docs/development.md),
[product](docs/spec/contacts-store-spec.md), [contracts](docs/spec/contacts-technical-spec.md),
[decisions](docs/decisions.md) and [CONTACTS index](docs/spec/contacts-work-items.md).
Delivery rules live only in [AGENTS.md](AGENTS.md).
