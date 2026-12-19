# Heartbeat engineering history

## Decision log

Rationale, rejected alternatives and revisit conditions only. Contracts are
indexed in the [CONTACTS index](spec/contacts-work-items.md); consent is governed
by the [privacy boundary](privacy.md). Keep this under 700 words: update a
decision when its tradeoff changes and never restate a spec or list PRs.

### Local contacts and dashboard direction (2026-11-26)

[Selected design](spec/contacts-manual-retrieval.md#local-contacts-store-and-dashboard-selected-design),
[preview contract](spec/contacts-preview.md) and
[policy boundary](privacy.md#approved-local-contacts-and-dashboard-design).

Use local JSON with stable canonical IDs and independent curated records, not
Google as the relationship store. One user-invoked read-only refresh is the design,
not delivered native refresh. Source changes cannot erase notes/history. Start
with supplied CSV and saved Messages/Muse snapshots; exact-export IDs are not
provider IDs or automatic cross-export reconciliation. Keep anonymous
conversations and inferred dates. No hosting, backend, source writes or
recurring automation.

Official `gwscli` Personal-mode client setup is normal owner setup, not
permission for credential extraction. Because of its search-only limits,
community `gws` is the owner-approved future full People transport; schemas,
dry runs and authentication remain distinct. No search-union completeness claim.

The reported Muse Messenger/Instagram recency/group route used snippet/body
fetch-and-filter, not verified metadata-only access. Root/thread/message help
has no field selector; participant/admin helpers expose writes, not membership
reads. Help lacks runtime schemas: current capability is unverified, not an
authentication failure; hypothetical alternatives are not ruled out. This
decision and code grant no content-processing exception. Bounded processor
access requires direct owner approval ([privacy policy](privacy.md#bounded-processor-access-exception))
and remains distinct from metadata-only capability. The versioned saved-
sourceReply reader supports projection only, not acquisition; native
participant IDs remain unlinked. Submission, delivery,
returned records and private persistence remain separate evidence; reconcile
uncertain delivery before retries. Missing records are not proof of missing
access. Phone/email suggestions preserve shared/stale ambiguity; a contacts
import cannot attribute opaque Messages conversations. Independent review and
synthetic validation precede any separately approved live preview.

### Branding

The owner approved the ping-and-reply H artwork on 2026-11-24; the
[wordmark](assets/heartbeat-wordmark.png) and [icon](assets/heartbeat-icon.png)
are lossless PNG crops of it, without tracing or resampling. Revisit only for an
owner-supplied vector master, transparency or larger output; never redesign
implicitly.

### Local data boundary (2026-12-19)

Use local paths; never commit or upload private data to Git. The owner chooses
whether to use synced folders, backups, encryption or ACL restrictions. Detected
sync folders, access, encryption and unavailable probes are informational.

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
- 030: campaigns, sending and inferred belief labels rejected; never re-finalize automatically. Explicit Christian status is private Sheet triage only.
- 031: a new orchestrator/config source rejected; revisit only when it removes actual duplication.
- 032: recursive removal and recurring cleanup rejected; revisit selective deletion with complete inventories.
