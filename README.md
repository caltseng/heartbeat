# Heartbeat

![Heartbeat wordmark](docs/assets/heartbeat-wordmark.png)

Heartbeat shows when you last corresponded with each person, including shared
group chats and group email. It builds offline pages from your Google Sheet
contacts and the history you choose to save. Missing data means "unknown";
contact is not closeness.

![Home with fictional people](docs/assets/screenshots/home.png)

*All screenshots use made-up people.*

## Quick start

Requires Node.js 20.11.0+ and Git.

```powershell
git clone https://github.com/caltseng/heartbeat.git
Set-Location heartbeat
npm ci
npm run contacts:demo -- --output .private\contacts\interactive-001
```

Use a fresh output folder and open its `index.html`.

## Using your own data

Follow the [privacy rules](docs/privacy.md) before saving real data. Start with
the [import guide](docs/import-data.md) and use the
[private refresh runbook](docs/runbooks/private-refresh.md) for repeat builds.

## Development

Follow [AGENTS.md](AGENTS.md) for repository and delivery rules.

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
