---
name: contacts-text-activity
description: Prepare SMS/MMS/RCS/iMessage metadata with explicit protocol, archive identity and device-history limits.
---

# Text activity

Required: [shared operating rules and source workflow](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules),
[CONTACTS-015/016 format and converter contract](../../../docs/spec/contacts-sources.md#text-messages-015016).

For an owner-approved [Google Messages Muse run](../../../docs/spec/contacts-manual-retrieval.md#google-messages-via-muse),
give the owner the [copyable query](muse-phone-query.txt) and
save only reported chat recency and participant metadata. For a browser retrieval, follow
[`contacts-retrieve`](../contacts-retrieve/SKILL.md) and its
[group-name rule](../../../docs/spec/contacts-manual-retrieval.md#default-group-name-request-for-supplemental-retrievals),
not this synthetic converter.

1. Select device/account/protocol scope against the contract's certified XML
   profile; RCS/iMessage are unsupported there and SMS/MMS need transport evidence.
2. Run the converter's `contacts:text-xml` command with its explicit manifest and
   transport/SIM/thread ledger; inspect the generated bundle and request.
3. Normalize `source: text-messages` with actual channels. XML row IDs are
   archive-scoped, not provider IDs; keep distinct threads distinct.
4. Disclose device/export range, missing participants and unavailable cloud
   history. Reactions, system events, edits and deletions are not direct messages.
