---
name: contacts-text-activity
description: Prepare SMS/MMS/RCS/iMessage metadata with explicit protocol, archive identity and device-history limits.
---

# Text activity

Required: [shared operating rules and source workflow](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules),
[CONTACTS-015/016 format and converter contract](../../../docs/spec/contacts-sources.md#text-messages-015016).

For real texts, point the owner to the [Muse phone query](../../../docs/import-data.md#google-messages-via-muse)
or follow [contacts-retrieve](../contacts-retrieve/SKILL.md) for browser retrieval.
Neither runs this synthetic converter.

1. Verify the synthetic XML profile, transport/SIM/thread ledger and bounds.
2. Run `contacts:text-xml`; inspect its bundle and report format and history gaps.
