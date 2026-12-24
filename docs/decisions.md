# Heartbeat engineering history

## Decision log

Rationale, rejected alternatives and revisit conditions only. Contracts are
indexed in the [spec index](spec/README.md); consent is governed
by the [privacy boundary](privacy.md). Keep this under 700 words: update a
decision when its tradeoff changes and never restate a spec or list PRs.

### Local contacts and dashboard direction (2026-11-26)

[Selected design](spec/contacts-manual-retrieval.md#local-contacts-store-and-dashboard-selected-design),
[preview contract](spec/contacts-preview.md) and
[policy boundary](privacy.md#approved-local-contacts-and-dashboard-design).

Superseded for the canonical directory: the [Sheet owns people, households and tags](architecture.md#end-to-end-data-flow); the synthetic `contacts:curate` overlay still uses local JSON.

One owner-invoked refresh, not continuous sync, keeps collection intentional.

Official `gwscli` Personal-mode search cannot enumerate a complete People
directory. Community `gws` remains the owner-approved future full People
transport, subject to [route verification](spec/contacts-sources.md#google-identities-011012).

The observed Muse Meta route fetched snippets or bodies and then filtered.
Help had neither a field selector nor a membership read with a verified schema,
so it did not prove metadata-only capability or an auth failure. Revisit with
verified runtime field/schema evidence; processor access remains a distinct
[privacy decision](privacy.md#bounded-processor-access-exception).

### Branding

The owner approved the ping-and-reply H artwork on 2026-11-24; the
[wordmark](assets/heartbeat-wordmark.png) and [icon](assets/heartbeat-icon.png)
are lossless PNG crops of it, without tracing or resampling. Revisit only for an
owner-supplied vector master, transparency or larger output; never redesign
implicitly.

### Local data boundary (2026-12-19)

Use local paths. Never commit or upload private data to Git. Sync is optional.

### Contact Sheet writes (2026-12-23)

The Heartbeat dashboard and Sheet helper are the primary way the contact Sheet
changes. The owner said: "You should more or less assume that humans are not
going to edit the sheet. Let's treat that as an edge case, not a primary workflow".
Keep tolerating occasional direct edits without making them a design priority.

### Per-item alternatives and revisit conditions

- 010: assertion flags rejected as private-import authority; revisit only after reviewed source/run authority and enforceable controls.
- 011: search, CSV/vCard/Takeout and other endpoints not selected; revisit through a reviewed route/scope decision.
- 012: durable per-page staging and shipped HTTP/OAuth rejected; revisit staging for measured size, retries for an approved live transport.
- 013: `gmail.readonly` rejected to keep partial metadata-only enumeration; other providers and MBOX need their own gates.
- 014: `q`, `internalDate` substitution and category/content classification rejected; revisit with reviewed fixtures or measurements.
- 015: bridges, pairing and other platforms not selected; each needs separate review.
- 016: time/content hashes rejected because they collapse distinct messages; revisit with reviewed fixtures.
- 017: no verified personal Messenger API exists; a reader needs verified IDs/fields/history.
- 018: heuristic discovery, name merging and time/content dedup rejected; overlap needs reviewed translations.
- 019: content/time/name dedup rejected for archive-local ordinals; revisit compatibility with reviewed evidence.
- 020: partial quarantine repair rejected; revisit quarantine or overlap only through reviewed contracts.
- 021: last-retrieved-wins, fuzzy dedup and destructive merges rejected for an additive revision DAG.
- 022: name/address auto-merge and raw fallback rejected; revisit semantics through product/migration contracts.
- 023: reimport, mutable cache and database rejected for a pure reducer; scale only when measured.
- 024: AI totals and consumer-specific stores rejected; one report feeds every view.
- 025: hosting, frameworks and remote assets rejected; revisit usability with synthetic evidence or measured size.
- 026: population ranks and combined priority scores rejected; revisit thresholds with owner synthetic feedback.
- 027: automatic extraction and inferred dates rejected; revisit corrections only through audited supersession.
- 028: prose extraction and guessed provider URLs rejected for an explicit overlay.
- 029: classifier-certified grounding and time-based status rejected; revisit only with separate content review.
- 030: no campaigns, sending, belief inference, or auto-refinalizing. Owner-configured church-tag defaults explicitly authorize private Sheet triage drafts only.
- 031: a new orchestrator/config source rejected; revisit only when it removes actual duplication.
- 032: recursive removal and recurring cleanup rejected; revisit selective deletion with complete inventories.
