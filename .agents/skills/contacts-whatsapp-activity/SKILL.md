---
name: contacts-whatsapp-activity
description: Save WhatsApp dates and participants from already-read Web chats or reviewed iPhone exports.
---

# WhatsApp activity

Required: [shared operating rules and source workflow](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules)
and [CONTACTS-019/020 format and operation contract](../../../docs/spec/contacts-sources.md#whatsapp-019020).

1. Obtain separate owner approval for the exact accounts, chats, inputs and outputs.
   The owner links the device and opens only already-read chats.
2. Estimate first. Save approved Chat info and dates with the Web helper. No bodies,
   previews, media, provider mutations or agent artifacts.
3. If using iPhone TXT, review message-start lines locally. Keep the original
   unchanged. Use `contacts:whatsapp-days` with the digest-pinned ledger.
4. Add each private day batch with `--whatsapp`; keep earlier batches. Missing
   dates are unknown. Legacy `contacts:whatsapp` is synthetic-only.
