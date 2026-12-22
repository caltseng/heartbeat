---
name: contacts-whatsapp-activity
description: Save WhatsApp dates and participants from Web, reviewed iPhone exports, or owner-run Muse.
---

# WhatsApp activity

Required: [shared operating rules and source workflow](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules)
and [CONTACTS-019/020 format and operation contract](../../../docs/spec/contacts-sources.md#whatsapp-019020).

1. Obtain separate owner approval for accounts, chats, inputs and outputs.
2. For Web, estimate first. The owner links the device and opens only already-read
   chats. Save Chat info and dates privately. No bodies, previews, media or mutations.
3. For iPhone TXT, review message-start lines locally. Keep the original
   unchanged. Use `contacts:whatsapp-days` with the digest-pinned ledger.
4. Add and keep all private `--whatsapp` batches. Legacy `contacts:whatsapp` is synthetic-only.
5. For owner-run Muse, share the [phone query](muse-phone-query.txt). Save only
   metadata outside Git. Import each `--muse` phone file after separate approval.
