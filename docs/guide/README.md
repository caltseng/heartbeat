# Heartbeat user guide

Heartbeat turns your contact list and saved message dates into a small set of
offline pages on your own computer. It never sends messages, never runs on a
schedule and never uploads anything. A missing date means "not in the saved
data", not "no contact".

Every page shares one menu: **Connections**, **People**, **Activity** and
**Data sources**, plus **Tag triage** and **Quick tag** when your contacts come
from the Google Sheet. **Link people** opens from a notice on Connections,
People or Tag triage when chat people still need a saved contact.

## Pages

| Page | File | What it's for |
| --- | --- | --- |
| [Connections](connections.md) | `dashboard.html` | See who you've been in touch with, plus **Reach out** suggestions |
| [People](people.md) | `people.html` | Search and sort everyone in your contacts |
| [Activity](activity.md) | `activity.html` | Saved one-to-one contact by month and source |
| [Data sources](data-sources.md) | `sources.html` | When each source was last updated and how to import it |
| [Tag triage](tag-triage.md) | `triage.html` | Choose where you know each person from |
| [Quick tag](tag-triage.md#quick-tag) | `triage.html#quick-tag` | Tag one person at a time, as a game |
| [Link people](link-people.md) | `link-people.html` | Match chat people to saved contacts |

## Common tasks

- [Reach out to someone](connections.md#reach-out)
- [Tag people](tag-triage.md), including [suggestions](tag-triage.md#suggestions),
  [groups and households](tag-triage.md#group-and-household-tagging) and
  [parent tags](tag-triage.md#parent-tags)
- [Link people and choose who is the same person](link-people.md)
- [Save tag changes to your Sheet](save-to-sheet.md)
- [Refresh your data](refresh.md)
- [Mark businesses and hide people](businesses-and-hiding.md)

New words are explained in the [glossary](glossary.md). Feature rules live in
the [spec index](../spec/README.md).
