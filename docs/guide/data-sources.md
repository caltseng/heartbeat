# Data sources

`sources.html` has one card per source, in the same order as the
[import guide](../import-data.md). Each card shows:

- what the source adds to Heartbeat;
- **Last updated**: the newest save you imported, or **Never imported**;
- **Complete**, **Partial** or **Missing**, and what may be missing;
- the steps to import or refresh it;
- **Technical details**: each save's time and the dates it covers.

![Data sources cards with fictional retrieval times](../assets/screenshots/dashboard-sources.png)

After a Sheet refresh, **What changed in the Sheet** counts added, removed and
edited contacts and lists links that need your attention.

**Technical details: naming coverage** counts named people, raw addresses and
unmatched emails or phones per source. It points to `candidate-links.json`,
which proposes links you can confirm with `contacts:people-links`
([Link people](link-people.md)).

Rebuilding the pages never refreshes a source. "Last updated" is when the data
was saved, not when the page was built or when you last talked to someone.
