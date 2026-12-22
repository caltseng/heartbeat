# Heartbeat spec index

Contracts and status; see the [user guide](../guide/README.md) for using pages
and [architecture](../architecture.md) for modules. **In use** covers approved
routes, not blanket private access ([privacy](../privacy.md)).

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

The [owner rules](../../AGENTS.md#owner-rules) apply to every feature.
Product decisions are in [decisions](../decisions.md).

## Build gates

See the [coverage and latest-activity gates](contacts-sources.md#critical-field-coverage-gate),
[duplicate review](contacts-identity-review.md#separate-offline-preview-candidate-review)
and [publication guard](../architecture.md#automated-publication-boundary).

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
