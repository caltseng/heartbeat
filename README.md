# Heartbeat

![Heartbeat wordmark](docs/assets/heartbeat-wordmark.png)

Heartbeat helps you see when you last corresponded with each person and who
you've lost touch with. The goal is to count the latest correspondence in any
medium: one-to-one chats, every shared group chat on every platform, and group
emails. For most people, group chats are the only contact. Heartbeat uses your
Google Sheet contact list and the history you choose to save, and shows it all
as offline pages in your browser.

It counts contact, not closeness. A quiet month doesn't mean a weak friendship,
and missing data means "unknown", never "none".

![Home with fictional people](docs/assets/screenshots/home.png)

*All screenshots use made-up people.*

## A tour of the pages

[Home](docs/guide/README.md) (`dashboard.html`) shows who to reach out to,
tagging progress, recent activity and what needs a look.

[Connections](docs/guide/connections.md) (`connections.html`) charts everyone by
how recently you talked; select someone for details in the side panel.

![Connections with a fictional person selected](docs/assets/screenshots/connections.png)

[People](docs/guide/people.md) is a searchable directory of each person's sources, chats and tags.

![People with a fictional person selected](docs/assets/screenshots/people.png)

[Tag](docs/guide/tag-triage.md) opens Quick tag: one person at a time.

![Quick tag with fictional tag choices](docs/assets/screenshots/quick-tag.png)

[Review links](docs/guide/link-people.md) asks who an unknown name or number in your chats is.

![Review links matching a fictional conversation](docs/assets/screenshots/review-links.png)

[Sources](docs/guide/data-sources.md) shows when each source was last saved and what may be missing.

![Sources with fictional dates](docs/assets/screenshots/sources.png)

[Activity](docs/guide/activity.md) shows contact by month and source. Every page works on a phone:

<img src="docs/assets/screenshots/home-narrow.png" alt="Home on a phone" width="260">

Tag changes reach your Sheet through the [Sheet helper](docs/guide/save-to-sheet.md).
The full [user guide](docs/guide/README.md) covers every page and task.

## Supported sources

- **Google Sheet**: the source of truth for people, households and tags.
- **Google Contacts**, **Gmail** and **Google Messages**.
- **Muse**, **Instagram**, **Messenger** and **GroupMe** (WhatsApp exports are
  supported too).

The [import guide](docs/import-data.md) shows how to save each one.

## Your privacy

- Everything stays on your computer. Heartbeat has no server and no account,
  and never sends messages or runs in the background.
- It saves who, when and which chat, never what was said.
- Your contacts and history never go into Git. Keep exports and built pages
  in a private folder outside this repository.
- Nothing is collected until you approve the account, dates and fields.

Read the full [privacy boundary](docs/privacy.md).

## Quick start

Requires Node.js 20.11.0+ and Git.

```powershell
git clone https://github.com/caltseng/heartbeat.git
Set-Location heartbeat
npm ci
npm run ci
npm run contacts:demo -- --output .private\contacts\interactive-001
```

The demo builds example connection maps from made-up people. Open the
`index.html` it writes.
Use a new, empty output folder.

## Using your own data

1. Save your Sheet and sources as the [import guide](docs/import-data.md)
   shows.
2. Build with `contacts:csv` or refresh everything with `contacts:refresh`;
   see [Refresh your data](docs/guide/refresh.md).
3. For a full, repeatable refresh, follow the
   [private refresh runbook](docs/runbooks/private-refresh.md).

## Development

| Command | Does |
| --- | --- |
| `npm run ci` | Every check and test; run before publishing |
| `npm run check` | Type checks and the private-file guard |
| `npm test` | All tests, synthetic data only |
| `npm run docs:screenshots` | Regenerate screenshots from made-up data |

Every command and entry point is listed in
[architecture](docs/architecture.md#commands). Delivery rules live only in
[AGENTS.md](AGENTS.md).

## Documentation map

| Read | For |
| --- | --- |
| [User guide](docs/guide/README.md) | Using each page and common tasks |
| [Glossary](docs/guide/glossary.md) | Plain meanings of Heartbeat terms |
| [Import guide](docs/import-data.md) | Saving each source |
| [Privacy](docs/privacy.md) | What may be collected and stored |
| [Architecture](docs/architecture.md) | Data flow, modules, commands and file locations |
| [Spec index](docs/spec/README.md) | Every feature's rules, status and build gates |
| [Development](docs/development.md) | Checks, CI, screenshots and testing |
| [UI language](docs/design/ui-language.md) | How pages should look, with the [polish checklist](docs/design/polish-checklist.md) |
| [Decisions](docs/decisions.md) | Why things are the way they are |
| [Private refresh](docs/runbooks/private-refresh.md) | Step-by-step owner refresh |
