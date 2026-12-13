---
name: heartbeat-wrapped
description: Look back over a year of saved connection metadata, audit coverage first and present only evidence-backed highlights from a private Wrapped report.
---

# Heartbeat Wrapped

Required: [shared operating rules](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules),
[Wrapped contract](../../../docs/spec/contacts-wrapped.md) and
[privacy boundary](../../../docs/privacy.md).

Invoking this skill authorizes no retrieval, account read, source write, link,
tag or identity change. Use only files already saved locally.

1. Create a fresh empty private folder outside Git, then run with the same saved
   files `contacts:csv` accepts:

   ```powershell
   npm run contacts:wrapped -- --sheet <selected-sheet.json> --time-zone <IANA> --output <fresh-folder> [--as-of <instant>] [--year <YYYY>] [--observations <batch.json>]... [--gmail <gmail.json>]
   ```

   Default is the trailing twelve months ending at `--as-of` (else saved
   coverage end); `--year` asks for a calendar year.
2. Read only `wrapped-summary.json`. Never open or inspect `wrapped.json` or
   `wrapped.md`, even if the summary is missing, and never read or quote person,
   household or tag labels from them. The owner can open the named cards in
   `wrapped.md` locally. Open with the summary title and coverage: requested
   versus observed months, retrieval times, partial or unknown coverage,
   unplaceable, group, unresolved and overlapping records.
3. Present available cards using card-local rank numbers for people and circles
   and the saved month for month highlights. Keep saved counts and tie markers;
   never calculate totals, percentages, ranks, strength, trends, new friends,
   reconnections, gaps or milestones.
4. For unavailable cards, state the saved reason. Do not fill gaps, guess names
   from identifiers or call a partial sample a full year.
5. Treat circles as current Sheet context, not historical membership.
6. Keep the report private: never publish, attach, screenshot, share, schedule
   or contact anyone.

Synthetic-only `contacts:summary` stays unchanged; never use it for private data.
