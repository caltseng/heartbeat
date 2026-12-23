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
5. Save and inspect the private `ManualRun` handoff. Report only status,
   counts and gaps; don't import it. Sent, delivered and saved are distinct.

For phone texts give the owner the [Muse query](../../../docs/import-data.md#google-messages-via-muse).
For Gmail use its [metadata-only route](../../../docs/spec/contacts-sources.md#official-gwscli-metadata-retrieval)
and [approved resume procedure](../../../docs/runbooks/private-refresh.md#gmail-across-run-folders).
Native downloads follow [separate adoption gates](../../../docs/spec/contacts-sources.md#protected-adoption-handoff).
For Facebook photos use [contacts-profile-photos](../contacts-profile-photos/SKILL.md).
