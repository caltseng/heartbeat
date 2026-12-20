# Data sources

**Sources** (`sources.html`) shows counts and last refresh dates. Failed imports
and saves at least 14 days old light the Sources dot and appear under **Needs a
look** on Home. Unknown dates aren't flagged as stale. Unusable imports are listed
in the details, not counted as usable saves.

![Sources with fictional dates](../assets/screenshots/sources.png)

Open **How to refresh** for steps or **Technical details** for save times and
coverage. **Sources you can add** links to the [import steps](../import-data.md).
Rebuilding doesn't refresh a source.

**What changed in the Sheet** lists contact changes and links needing review.
**Technical details: naming coverage** counts names and unmatched addresses and
links to [review candidates](link-people.md).

**Where changes are saved** explains the split: approved tags and Christian
status go to Google Sheets. Drafts, Review links and reach-out choices, and
business marks stay in `heartbeat-edits.jsonl` beside the helper config and
survive rebuilds or cleared browser storage. Keep that file private.
