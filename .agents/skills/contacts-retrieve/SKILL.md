---
name: contacts-retrieve
description: Retrieve metadata to a private local handoff for a bounded, owner-approved manual run; never import private data.
---

# Local metadata retrieval

Follow the [privacy policy](../../../docs/privacy.md#owner-authorized-manual-v0-retrieval)
and [manual contract](../../../docs/spec/contacts-manual-retrieval.md).

1. Routine runs within the [standing approval](../../../docs/privacy.md#standing-owner-approval-for-routine-bounded-runs)
   proceed without owner prompts; record each in its private receipt.
   Otherwise verify direct owner approval or its authorized relay for the
   exact run. Relay bounds, budget and paths, not records or images. Renew
   approval on new scope or bounds beyond the standing approval.
2. Choose [one route per source](../../../docs/spec/contacts-manual-retrieval.md#per-source-routes).
   Check auth and capability separately. Continue other approved sources if
   one needs owner sign-in.
3. [Canary the full path](../../../docs/spec/contacts-manual-retrieval.md#capability-canary-bulk-retrieval-and-closeout)
   before bulk. Zero or excluded rows aren't proof. Stop if content appears
   outside the approved boundary.
4. Reconcile **Delivery not confirmed** before retrying. For
   [Muse canvas replies](../../../docs/spec/contacts-manual-retrieval.md#muse),
   check request/reply IDs and private bytes without triggering new reads.
5. Save and verify the selected route's private local output. Report only status,
   counts and gaps; don't import. Sent, delivered and saved are distinct.

| Route | Local handoff |
| --- | --- |
| Projected `ManualRun` | Use [`contacts:retrieve-save`](../../../docs/spec/contacts-manual-retrieval.md#exact-local-handoff-boundary) to validate and save `manual-handoff.json`. This schema doesn't accept chat display names. |
| Google Messages Web | Save approved [metadata observation batches](../../../docs/import-data.md#google-messages-texts) separately from any `ManualRun` thread references. |
| Owner-run Muse phone | Give the owner the [Google Messages query](../../../docs/import-data.md#google-messages-via-muse) or [WhatsApp query](../contacts-whatsapp-activity/muse-phone-query.txt). Save one unchanged `muse-reported-chat-recency` JSON per phone, not a `ManualRun`. |
| Gmail via `gwscli` | Save [`gmail-gwscli-metadata.json`](../../../docs/spec/contacts-sources.md#official-gwscli-metadata-retrieval); follow the [approved resume procedure](../../../docs/runbooks/private-refresh.md#gmail-across-run-folders). |
| Personal WhatsApp Web or reviewed iPhone TXT | Keep [metadata batches](../../../docs/import-data.md#whatsapp-setup) separate; retain the original TXT privately, never use it as the import input. |
| Native Meta or GroupMe downloads | Keep originals unchanged. Use route-specific local validation and [separate adoption gates](../../../docs/spec/contacts-sources.md#protected-adoption-handoff). |
| Other approved routes | Follow the [per-source contract](../../../docs/spec/contacts-manual-retrieval.md#per-source-routes) for the saved format; don't wrap native outputs in `ManualRun` by default. |

For Facebook photos use [contacts-profile-photos](../contacts-profile-photos/SKILL.md).
