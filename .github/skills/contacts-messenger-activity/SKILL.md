---
name: contacts-messenger-activity
description: Prepare personal Messenger snapshot metadata with explicit shard, producer-version and overlap limits.
---

# Messenger activity

Required: [shared operating rules and source workflow](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules),
[CONTACTS-017/018 access and converter contract](../../../docs/spec/contacts-messenger.md).

For a separately owner-invoked Muse retrieval, follow
[`contacts-retrieve`](../contacts-retrieve/SKILL.md), not the synthetic converter.
Include group chat display names in the default bounded field/approval proposal
for Messenger and Instagram. After approval, explicitly request
`records[].groupName` for `chatType: group`, with null when unnamed/unavailable.
Use only source-reported nonblank names of at most 200 characters; omission
remains valid for older saved inputs. Names are private display metadata, never
identity matches, merges or evidence of direct interaction with group members.
Exclude one-to-one titles, bodies, snippets, email subjects and attachments.
Keep Google Messages and photos out of Muse requests. This supplemental
`muse-reported-chat-recency` field does not change converter/importer allowlists
or authorize a private retrieval.

1. Run `npm run contacts:messenger -- --synthetic-request <request.json>` with
   the declared `messenger-json-snapshot-v1` manifest. It writes immutable
   metadata handoff/report files, always partial or unsupported.
2. Normalize `source: messenger`, `channel: messenger`. Name-only exports need
   reviewed local IDs under the converter contract.
3. Distinguish numbered JSON conversation shards from encrypted chat backups.
   Actual producer version and encrypted-backup layout remain unverified;
   disclose encryption/linked-device/history limits.
4. The importer rejects different snapshots/other
   connectors in the same account in either order; never rename the account to
   evade that guard.
