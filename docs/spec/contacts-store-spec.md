# Heartbeat: relationship and contacts store

Product contract. [Technical contracts](contacts-technical-spec.md),
[spec index](README.md). This document describes the product,
not live access.

## Purpose and scope

Heartbeat is one user's local household-centered relationship companion:
observed cross-source communication, intentional reconnection, unchanged notes,
prayer triage, follow-through and life-update audiences. Personal/community/
professional relationships belong in the model. Donation records/payments/tax
receipts remain elsewhere; do not treat every contact as a fundraising prospect.

Prove local collection-to-summary/map before polished design. The
[privacy policy](../privacy.md) defines permitted work; metadata approval is
not consent to process real notes or message content.

## Relationship model

| Record | Required meaning |
| --- | --- |
| Household/person | The curated household is the primary relationship unit, possibly one person. Never infer one from surnames/chats. People retain their own identities and context. |
| Group/thread | Curated groups and source conversations are distinct. Many threads and households can associate; titles and current members don't define thread identity. |
| Note/connection | [Curated records](contacts-curated-records.md) preserve originals and confirmed meaningful dates separately from activity. Dictation is future scope. |
| Prayer/follow-up | [Prayer](contacts-prayer-triage.md) and [reconnection](contacts-reconnection-review.md) ground plans in saved context and owner decisions. |
| Audience | [Life-update audience](contacts-life-update-audience.md) uses explicit preferences and reviewed recipients, never inferred beliefs or automatic sending. |

A couple-to-couple group preserves all four people and the other couple's
household association; it creates neither a four-person household nor three
direct exchanges per message. Incorrect reviewed identity links can split/undo
without losing source observations, original canonical references or notes.
Assistant suggestions stay distinguishable and source-traceable.

## Gradual population and curated workflows

Seed households through the current life-update audience: user selects known
households, resolves contact/thread evidence where authorized, reviews uncertain
matches/membership, then gradually adds context, notes and rhythms. Uncurated
source correspondents can appear in the map before household review; contact
presence or message volume does not make someone important.

Reconnection list size/order are inspectable tuning, not household-worth or
guilt scores. Explicit commitments, chosen rhythms, known events and update
intent may contribute. Keep prayer cadence-independent. Explicit audience
wording preferences are not the private Sheet triage status; that status is
not stored here. Draft wording is secondary to choosing an audience.

## Source integration

Distinguish thread links, activity metadata and access to content history.
Manual links help even without automated history; name unavailable links instead
of inventing URLs. Unavailable integrations must not hide independently saved
records. See [source contracts](contacts-sources.md) for evidence and availability.

## Communication map acceptance

Views share a reproducible dataset and period/channel/direction/thread filters;
see [period semantics](contacts-technical-spec.md#period-semantics) and the
[aggregation ledger](contacts-aggregation.md). Structured counts, not assistant
narratives, drive the people table, per-channel frequencies, daily timeline,
hub-and-spoke and person-to-thread views. The [synthetic frequency map](contacts-local-graph.md)
and [offline Connections preview](contacts-preview.md#chat-recency-groups-and-the-connections-map)
use different banding; neither implies closeness. [Opportunity signals](contacts-opportunities.md)
separate measured decline from a curated due rhythm. Source limitations stay
visible throughout.
