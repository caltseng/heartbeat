---
name: contacts-messenger-activity
description: Prepare personal Messenger snapshot metadata with explicit shard, producer-version and overlap limits.
---

# Messenger activity

Required: [shared operating rules and source workflow](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules),
[CONTACTS-017/018 access and converter contract](../../../docs/spec/contacts-sources.md#messenger-017018).

For owner-invoked native Meta exports or Muse retrieval, follow [`contacts-retrieve`](../contacts-retrieve/SKILL.md)
and its [group-name rule](../../../docs/spec/contacts-manual-retrieval.md#default-group-name-request-for-supplemental-retrievals),
not this synthetic converter.

1. Run `npm run contacts:messenger -- --synthetic-request <request.json>` with the
   declared manifest. Its handoff/report is always partial or unsupported.
2. Normalize `source: messenger`, `channel: messenger`. Name-only exports need
   reviewed local IDs under the converter contract.
3. Distinguish JSON conversation shards from encrypted backups; disclose
   unverified producer versions and encryption/linked-device/history limits.
4. The importer rejects mixed snapshots/connectors in one account; never rename
   the account to evade that guard.

The separate [candidate ZIP profiles](../../../docs/spec/contacts-sources.md#candidate-native-meta-zips)
are synthetic-only SQLite inputs, not an alternative to an authorized retrieval.
