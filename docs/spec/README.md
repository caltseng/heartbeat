# Heartbeat spec index

Every Heartbeat feature, the spec that defines it and its status. Specs hold
the rules; the [user guide](../guide/README.md) explains how to use the pages
and the [architecture](../architecture.md) explains how the parts fit.

**Status** means:

- **In use**: runs on the owner's private saved files under the
  [privacy boundary](../privacy.md).
- **Synthetic only**: implemented and tested with made-up data; private use
  needs separate owner approval.
- **Reference**: shared contracts and models used by the features above.

Implementation never authorizes private source access.

## Features

| Feature | Spec | Status |
| --- | --- | --- |
| Pages: Connections, Reach out, People, Activity, Data sources | [Offline preview](contacts-preview.md) | In use |
| Tag triage, Quick tag and Sheet helper | [Friendship tags](contacts-identity-review.md#friendship-tags), [preview](contacts-preview.md#friendship-tags) | In use |
| Link people and same-person rules | [People across chats](contacts-preview.md#people-across-chats-and-sources), [identity review](contacts-identity-review.md) | In use |
| Google Sheet as source of truth | [Sheet directory](contacts-identity-review.md#sheet-backed-canonical-directory), [Sheet source](contacts-preview.md#selected-sheet-identity-source) | In use |
| Private refresh | [Sheet refresh](contacts-preview.md#explicit-sheet-dashboard-refresh), [runbook](../runbooks/private-refresh.md) | In use |
| Source imports and gates | [Source adapters](contacts-sources.md), [manual retrieval](contacts-manual-retrieval.md) | In use |
| Saved data inventory | [Data schema](contacts-data-schema.md) | Reference |
| Product and relationship model | [Store spec](contacts-store-spec.md) | Reference |
| Shared request, handoff and storage contracts | [Technical spec](contacts-technical-spec.md) | Reference |
| Connection Wrapped | [Wrapped](contacts-wrapped.md) | In use |
| Aggregation reducer | [Aggregation](contacts-aggregation.md) | Synthetic only |
| Period summary | [Period summary](contacts-period-summary.md) | Synthetic only |
| Local graph | [Local graph](contacts-local-graph.md) | Synthetic only |
| Opportunities | [Opportunities](contacts-opportunities.md) | Synthetic only |
| Curated records | [Curated records](contacts-curated-records.md) | Synthetic only |
| Reconnection review | [Reconnection review](contacts-reconnection-review.md) | Synthetic only |
| Prayer triage | [Prayer triage](contacts-prayer-triage.md) | Synthetic only |
| Life-update audience | [Life-update audience](contacts-life-update-audience.md) | Synthetic only |
| Source operations and retention | [Source operations](contacts-source-operations.md) | Synthetic only |

## Owner rules

The owner rules in [AGENTS.md](../../AGENTS.md#owner-rules) apply to every
feature: personal data never goes in Git, original exports stay unchanged,
critical fields are never stripped, same name means same person unless proven
otherwise, one picture per person, businesses are excluded everywhere, copy is
plain with at most one `Last updated`, and the chart never moves on its own.
Product decisions are in [decisions](../decisions.md).

## Build gates

A build or refresh publishes nothing when a gate fails:

| Gate | Fails when | Spec |
| --- | --- | --- |
| Critical-field coverage (`32a3abf9`) | Person names, group names, dates or participants are lost beyond 0.5% between saved records and the pages (`critical_field_dropped`); photos are counted too | [Coverage gate](contacts-sources.md#critical-field-coverage-gate) |
| Latest activity | A chat or person shows an older date than their newest saved record (`latest_activity_stale`) | [Coverage gate](contacts-sources.md#critical-field-coverage-gate) |
| Duplicate coverage | The same person appears twice without an explanation (`duplicate-coverage.failed.json`) | [Candidate review](contacts-identity-review.md#separate-offline-preview-candidate-review) |

`npm run check` also runs `check:private`, which blocks private file names and folders
([privacy](../privacy.md)).

`--exclude-critical-field source:field` waives one field only when the owner
approves it for that run.

The **gwscli contract snapshot** in `src/contacts/dev/gwscli-contract/` records
the help and schemas of the owner's `gwscli`. Test fakes refuse any command,
flag or shape not in it, so code can't rely on behavior `gwscli` lacks. Refresh
it after `gwscli` updates:
`node --import tsx scripts/gwscli-contract.ts --gwscli <gwscli.exe>`.

## CONTACTS IDs

Stable IDs, migrated from `caltseng/churchtree`; keep them in code, skills and
storage names.

| IDs | Contract |
| --- | --- |
| CONTACTS-001–004 | [Shared technical contracts](contacts-technical-spec.md) and `contacts-collect` |
| CONTACTS-010 | [Privacy boundary](../privacy.md) |
| CONTACTS-011, 012 | [Google identities](contacts-sources.md#google-identities-011012) |
| CONTACTS-013, 014 | [Email metadata](contacts-sources.md#email-metadata-013014) |
| CONTACTS-015, 016 | [Text messages](contacts-sources.md#text-messages-015016) |
| CONTACTS-017, 018 | [Messenger](contacts-sources.md#messenger-017018) |
| CONTACTS-019, 020 | [WhatsApp](contacts-sources.md#whatsapp-019020) |
| CONTACTS-021 | [Source revisions](contacts-technical-spec.md#revisions-mutations-and-overlap-review) |
| CONTACTS-022 | [Identity review](contacts-identity-review.md) |
| CONTACTS-023 | [Aggregation](contacts-aggregation.md) |
| CONTACTS-024 | [Period summary](contacts-period-summary.md) |
| CONTACTS-025 | [Local graph](contacts-local-graph.md) |
| CONTACTS-026 | [Opportunities](contacts-opportunities.md) |
| CONTACTS-027 | [Curated records](contacts-curated-records.md) |
| CONTACTS-028 | [Reconnection review](contacts-reconnection-review.md) |
| CONTACTS-029 | [Prayer triage](contacts-prayer-triage.md) |
| CONTACTS-030 | [Life-update audience](contacts-life-update-audience.md) |
| CONTACTS-031 | [Local workflow](../architecture.md#local-configuration-and-versioned-file-handoffs) |
| CONTACTS-032 | [Source operations](contacts-source-operations.md) |

Future hosting options are in the [hosting plan](../../contacts-hosting-plan.md);
it does not authorize execution.
