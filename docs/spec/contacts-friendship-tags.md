# Contacts friendship tags

Contract for owner-entered friendship/context tags on authoritative Sheet
contacts, the offline dashboard triage view and `contacts:friendship-tags`.
This is not source access or write approval: the [privacy boundary](../privacy.md)
states the data, approval and storage rules, and the Sheet snapshot formats are
in the [offline preview](contacts-preview.md#selected-sheet-identity-source) and
[canonical directory](contacts-identity-review.md#sheet-backed-canonical-directory)
contracts. Development and tests use synthetic fixtures only.

## Column, triage and plans

The selected Sheet tab (and synthetic `Heartbeat people` table) may add optional
`friendship_tags`: a JSON string array (blank is none) of at most 50 distinct
(case-insensitive) trimmed 1-80 character tags. Old Sheets work; malformed
cells fail. Tags are owner categorization, outside the identity fingerprint,
never inferred and never joining people.

A Sheet-built dashboard adds **Friendship tags: where you know people from**:
an uncategorized queue (or drafts, skipped, all), search, the snapshot's **In
the Sheet** tags, editable **Your tags**, reusable choices, new-tag entry
Previous, Skip, Discard draft, Save draft & next and progress. Tags render as text. Edits are browser drafts (one
`heartbeat.friendshipTagDraft.v1:` entry per spreadsheet, tab and contact, with
the starting Sheet value) that survive reload, labeled local, unsaved,
downloaded/pending or conflicting, never as the Sheet. Dashboards never
overwrite drafts another changed. Drafts clear as applied only in later
snapshots with the tag column; changed starting values conflict until kept or
discarded. Conflicts, orphans and tagged-baseline drafts in snapshots lacking
the column are not exported.

**Download tag changes** saves `friendship-tag-changes.json`
(`kind: friendship-tag-changes`, spreadsheet, tab, `idColumn`, drafted
`sheetInputDigest`, `lastEditedAt`, `changes[{contactId, before, after}]`), also
returned by `window.heartbeatFriendshipTagChanges()`. **Load saved tag changes**
restores it where browser storage differs, keeping different existing drafts. The dashboard never writes the Sheet.

```powershell
npm run contacts:friendship-tags -- --changes "<friendship-tag-changes.json>" --sheet "<fresh Sheet snapshot.json>" --output "<new plan.json>"
npm run contacts:friendship-tags -- --readback "<plan.json>" --sheet "<re-read Sheet snapshot.json>" --output "<new readback.json>"
```

Planning reads a `google-sheets-contacts` snapshot (`Contact ID`) or synthetic
managed workbook (`person_id`) and locates rows by stable ID; nobody edits row
numbers or JSON. Spreadsheet, tab, ID column and data class must match (`friendship_tags_stale`) and each `before` must equal
current tags (`friendship_tags_conflict`); duplicate, unknown, invalid or no-op
changes fail. The plan pins `sheetInputDigest`, `sheetRetrievedAt`, `headerRow`,
a `header` cell reading `friendship_tags` (blank adds the column) and tag-only
A1 updates (ID cell `idRange`, `expected` cell, JSON value, other-field digest).

The private workflow writes only once the whole first row (`headerRow`, trailing
blanks ignored), each `idRange` and `expected` cell match, else re-plans.
`--apply` changes synthetic snapshots only (else `private_collection_disabled`),
refusing other snapshots. `--readback` finds rows by ID and marks updates
`applied` (only in a later read with the tag column), `unverified`,
`pending`, `conflict` or `missing`, flags changed unrelated fields and exits
**0** only when all applied cleanly, else **2**. Rebuild from it. Tag files stay private.
