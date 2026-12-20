# Heartbeat

![Heartbeat wordmark](docs/assets/heartbeat-wordmark.png)

Single-user dashboard for Google Sheet contacts and saved message metadata.
Activity isn't relationship quality; missing data is unknown, not zero. No
hosting, sending, background sync or scheduler activation.

## What it does today

- **Sheet directory.** A saved Sheet snapshot is the contact authority: one
  row per person, a stable Contact ID and that person's own emails and phones.
  Households only group people by explicit reference, never by guessing
  ([directory](docs/spec/contacts-identity-review.md#sheet-backed-canonical-directory)).
- **Saved evidence.** Saved Google Messages, Gmail and chat-recency metadata
  (no bodies) links to people only by exact address or your review. It covers
  only what was captured; it is never complete history.
- **Offline workspace.** `contacts:csv` or `contacts:refresh` writes linked pages: `dashboard.html`,
  People, Activity and Data sources. See the [import guide](docs/import-data.md)
  for each source's refresh steps.

![Reach out cards and Connections graph with fictional contacts](docs/assets/screenshots/dashboard-connections.png)

![Selecting Maya, then Priya, highlights their connections](docs/assets/gifs/connections.gif)

*Select someone to inspect chats.*

![Fictional-source retrieval times and coverage](docs/assets/screenshots/dashboard-sources.png)

- **Friendship-tag triage.** Tag from a catalogue or review proposals. **Quick tag** lets you pick or
  repeat tags and move straight to the next person, with keyboard and swipe controls. Drafts can sync through the Sheet helper.

![Quick tag showing one fictional contact, activity, catalogue choices and round progress](docs/assets/screenshots/quick-tag.png)

![Triage cards for fictional contacts with drafts and inherited tags](docs/assets/screenshots/triage-cards.png)

![One contact whose Sheet tag Maple Street implies an inherited, dashed Neighbors tag](docs/assets/screenshots/triage-contact.png)

![Tagging Riverside Choir adds inherited, dashed Choir as a local draft](docs/assets/gifs/triage.gif)

- **Guarded tag edits.** `contacts:triage-sync` saves drafts through a loopback helper;
  `contacts:friendship-tags` plans edits and `--readback` reports their state ([tags](docs/spec/contacts-identity-review.md#friendship-tags)).

Owner-approved [manual retrieval](docs/spec/contacts-manual-retrieval.md) saves
per-run metadata; preview, tag, Wrapped and protected-run commands use saved files;
`contacts:refresh` can read approved Sheet cells. Other commands are synthetic-only
except approved photo capture. Keep private files outside Git per the
[privacy boundary](docs/privacy.md).

## Command reference

`npm run <script> -- <args>`

| Script | Contract |
| --- | --- |
| `contacts:retrieve-save` | [Save approved metadata](docs/spec/contacts-manual-retrieval.md) |
| `contacts:csv` | [Offline preview](docs/spec/contacts-preview.md) |
| `contacts:refresh` | [Private refresh](docs/runbooks/private-refresh.md) or [Sheet only](docs/spec/contacts-preview.md#explicit-sheet-dashboard-refresh) |
| `contacts:sheet` | [Sheet snapshots](docs/spec/contacts-identity-review.md#sheet-backed-canonical-directory) |
| `contacts:photos` | [Photo gallery](.agents/skills/contacts-profile-photos/SKILL.md) |
| `contacts:photo-links` | [Photo pairings](docs/spec/contacts-preview.md#profile-photos-and-owner-links) |
| `contacts:self-links` | [Owner slots](docs/spec/contacts-preview.md#people-across-chats-and-sources) |
| `contacts:people-links` | [Cross-source people](docs/spec/contacts-preview.md#people-across-chats-and-sources) |
| `contacts:messages-members` | [Messages members](docs/spec/contacts-preview.md#reviewed-messages-group-members) |
| `contacts:friendship-tags` | [Tag plans](docs/spec/contacts-identity-review.md#friendship-tags) |
| `contacts:triage-sync` | [Sheet helper](docs/spec/contacts-identity-review.md#sheet-helper) |
| `contacts:collect` | [Import metadata](docs/spec/contacts-technical-spec.md) |
| `contacts:email` | [Gmail pages](docs/spec/contacts-sources.md#email-metadata-013014) |
| `contacts:gmail-gwscli` | [gwscli Gmail](docs/spec/contacts-sources.md#official-gwscli-metadata-retrieval) |
| `contacts:google` | [Mock People](docs/spec/contacts-sources.md#google-identities-011012) |
| `contacts:messenger` | [Messenger shards](docs/spec/contacts-sources.md#messenger-017018) |
| `contacts:native-meta-run` | [Protected Meta export run](docs/spec/contacts-sources.md#protected-native-meta-run) |
| `contacts:text-xml` | [Text XML](docs/spec/contacts-sources.md#text-messages-015016) |
| `contacts:operate` | [Source recovery](docs/spec/contacts-source-operations.md) |
| `contacts:store-maintenance` | [SQLite maintenance](docs/spec/contacts-source-operations.md#sqlite-store-maintenance) |
| `contacts:store-dashboard` | [SQLite dashboard](docs/spec/contacts-preview.md#sqlite-dashboard-and-decisions) |
| `contacts:rehearse` | [Synthetic rollout](docs/architecture.md#synthetic-sqlite-foundation) |
| `contacts:review` | [Identity review](docs/spec/contacts-identity-review.md) |
| `contacts:whatsapp` | [WhatsApp TXT](docs/spec/contacts-sources.md#whatsapp-019020) |
| `contacts:curate` | [Notes/rhythms](docs/spec/contacts-curated-records.md) |
| `contacts:audience` | [Recipients](docs/spec/contacts-life-update-audience.md) |
| `contacts:prayer` | [Prayer plans](docs/spec/contacts-prayer-triage.md) |
| `contacts:aggregate` | [Counts ledger](docs/spec/contacts-aggregation.md) |
| `contacts:summary` | [Period reports](docs/spec/contacts-period-summary.md) |
| `contacts:wrapped` | [Saved-sample Wrapped](docs/spec/contacts-wrapped.md) |
| `contacts:graph` | [Local maps](docs/spec/contacts-local-graph.md) |
| `contacts:demo` | [Synthetic graphs](docs/spec/contacts-local-graph.md) |
| `contacts:reconnect` | [Follow-ups](docs/spec/contacts-reconnection-review.md) |
| `contacts:opportunities` | [Opportunities](docs/spec/contacts-opportunities.md) |
| `docs:screenshots` | [Regenerate README screenshots](docs/development.md#readme-screenshots) |
| `docs:gifs` | [Re-record README GIFs](docs/development.md#readme-gifs) |
| `test:contacts` | [Contacts tests](docs/development.md#checks-and-ci) |
| `test` | [Synthetic tests](docs/development.md#checks-and-ci) |
| `bench` | [Benchmark](docs/development.md#checks-and-ci) |
| `check:private` | [Private guard](docs/development.md#checks-and-ci) |
| `check:types` | [Type ratchet](docs/development.md#checks-and-ci) |
| `check` | [All checks](docs/development.md#checks-and-ci) |
| `ci` | [Checks and tests](docs/development.md#checks-and-ci) |
| `typecheck` | [TypeScript](docs/development.md#checks-and-ci) |
| Removed: `contacts:retrieve-recurring` | [Disabled; not implemented](docs/privacy.md#recurring-metadata-retrieval). |

## Install and run

Requires Node.js 20.11.0+ and Git.

```powershell
git clone https://github.com/caltseng/heartbeat.git
Set-Location heartbeat
npm ci
npm run ci
npm run contacts:demo -- --output .private\contacts\interactive-001
```

Use fresh output directories. Exit 2 means a partial result,
1 a failure. Screenshots and GIFs use fictional data
([regenerate](docs/development.md#readme-screenshots)).

## Documentation and delivery

Start with [architecture](docs/architecture.md), [development](docs/development.md),
[product](docs/spec/contacts-store-spec.md), [contracts](docs/spec/contacts-technical-spec.md),
[decisions](docs/decisions.md) and [CONTACTS index](docs/spec/contacts-work-items.md).
Delivery rules live only in [AGENTS.md](AGENTS.md).
