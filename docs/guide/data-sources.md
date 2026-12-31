# Data sources

**Sources** shows counts and refresh dates. Failures and saves at least 14 days
old light the Sources dot and appear under Home's **Needs a look**. Unknown
dates aren't stale. Unusable imports appear in details only.

![Sources with fictional dates](../assets/screenshots/sources.png)

**How to refresh** gives steps; **Technical details** shows times and coverage.
**Sources you can add** links to [import steps](../import-data.md).
Rebuilding doesn't refresh a source.

**What changed in the Sheet** lists contact changes and links to review.
**Naming coverage** counts names, unmatched addresses and [candidates](link-people.md).

**Where changes are saved:** Tags, Christian status and households go to Sheets.
Drafts, link and reach-out choices, and business marks survive rebuilds and
browser storage loss in private `heartbeat-edits.jsonl`, which only the listening
helper writes or compacts.
