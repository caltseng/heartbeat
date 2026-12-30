# Heartbeat user guide

View contacts and saved dates offline. Only the owner can authorize writes via
the [connected Sheet helper](save-to-sheet.md). See [import limits](../privacy.md#standing-owner-approval-for-routine-bounded-runs).
No sending or scheduled retrieval. Missing dates mean "unknown", not "no contact".

![Home with fictional people](../assets/screenshots/home.png)

<img src="../assets/screenshots/home-narrow.png" alt="Home on a phone" width="260">

Find **Activity** and **Sources** under **Data** (in the top bar menu on phones).
**Find anyone** (`Ctrl+K`) opens saved details and reach-out actions from any page.
Tagging needs Sheet contacts. Home and the sidebar count only saved tags.

## Pages

| Page | File | What it's for |
| --- | --- | --- |
| Home | `dashboard.html` | Reach out, tagging progress, **Recently in touch** and what needs a look |
| [Reach out](connections.md#reach-out) | `reach-out.html` | Browse suggestions and manage snoozes and exclusions |
| [Connections](connections.md) | `connections.html` | See who you've been in touch with |
| [People](people.md) | `people.html` | Search and sort everyone in your contacts |
| [Tag](tag-triage.md) | `triage.html` | Choose where you know each person from |
| [Review links](link-people.md) | `link-people.html` | Match chat people to saved contacts |
| [Activity](activity.md) | `activity.html` | Saved one-to-one contact by month and source |
| [Sources](data-sources.md) | `sources.html` | When each source was last updated and how to import it |

**Recently in touch** shows up to five saved people, newest first, using the
[same dates as Reach out](connections.md#reach-out). People known only by a phone
number appear only while **Show unsaved numbers** is on.

## Common tasks

- [Reach out to someone](connections.md#reach-out)
- [Tag people](tag-triage.md), pick or repeat tags in short rounds with
  [Quick tag](tag-triage.md#quick-tag), and see [suggestions](tag-triage.md#suggestions),
  [groups and households](tag-triage.md#group-and-household-tagging) and
  [parent tags](tag-triage.md#parent-tags)
- [Link people and choose who is the same person](link-people.md)
- [Save tag changes to your Sheet](save-to-sheet.md)
- [Refresh your data](refresh.md)
- [Mark businesses and hide people](businesses-and-hiding.md)

See the [glossary](glossary.md) and [spec index](../spec/README.md).
