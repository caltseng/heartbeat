---
name: contacts-text-activity
description: Prepare SMS/MMS/RCS/iMessage metadata with explicit protocol, archive identity and device-history limits.
---

# Text activity

Required: [shared operating rules and source workflow](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules),
[CONTACTS-015/016 format and converter contract](../../../docs/spec/contacts-text-messages.md).

For a separately owner-invoked Google Messages browser-session retrieval, follow
[`contacts-retrieve`](../contacts-retrieve/SKILL.md), not the synthetic XML converter.
Include group chat display names in the default bounded field/approval proposal.
After approval, explicitly request and save
`observedUiMetadata.groupThreads[]` with `threadUiId`, `groupName` (null when
unnamed/unavailable) and optional `memberNames`. Reference only distinct declared
`kind: group` threads within the per-batch conversation budget. Names are nonblank
and at most 200 characters; member lists have at most 100 names. Omission remains
valid for older saved inputs. Names are private display metadata, never identity
matches, merges, verified membership or direct interaction evidence.
Exclude one-to-one titles, bodies, snippets, email subjects and attachments;
the separately approved incidental UI rendering exception permits no content
extraction. Keep Google Messages out of Muse requests. These supplemental
observations do not change converter/importer allowlists or authorize a private run.

1. Select device/account/protocol scope. The XML profile is Android 14 /
   SyncTech SMS Backup & Restore 10.30.009 full XML,
   `synctech-xml-metadata-v1`; RCS/iMessage are unsupported by this profile.
   SMS/MMS need transport evidence because RCS can share XML containers.
2. Follow the converter's `contacts:text-xml` command and explicit manifest,
   transport/SIM/thread ledger. Inspect its generated bundle and collection request.
3. Normalize `source: text-messages` and actual `sms/mms/rcs/imessage` channels.
   XML uses archive-scoped row IDs and reviewed thread ledgers, not provider IDs.
   Preserve distinct threads even when participants match.
4. Disclose device/export range, missing participants and unavailable cloud
   history. Reactions, system events, edits and deletions are not direct messages.
