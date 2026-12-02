# Heartbeat contacts: shared technical contracts

[Product](contacts-store-spec.md), [stable register](contacts-work-items.md),
[architecture/storage](../architecture.md), [local workflow](contacts-local-workflow.md),
[provenance](../provenance.md). Implementation is not authorization for private source access.

## Shared operating rules

Every contacts-* skill and contract incorporates this section. [AGENTS.md](../../AGENTS.md) governs delivery; [CONTACTS-010](../privacy.md)
governs privacy.

### Privacy and scope

Owner-approved metadata categories do not approve exact source/account or EACH
real run (including replay/resume/changed bounds). Except for the manual V0
exception below, real artifacts require the verified storage, backup exclusion
and 12-month deletion controls in [CONTACTS-010](../privacy.md#contacts-010-owner-approved-policy).
Ignored `.private\contacts` permits synthetic artifacts, not verified real storage.
No importer/converter/downstream approval flag bypasses private guards.
Never relabel real input synthetic or publish private manifests/configuration/
logs/IDs/exports/notes/maps in Git, ordinary chat, PRs or CI. Remote-AI processing
remains prohibited outside the specifically approved manual Muse exception.

No implicit account/device/backup/private-browser/other-person access,
credential/cookie/password acquisition, bridges, pairing, sending/source writes
or schedules. Raw exports/Without Media still contain content; transient
projection and private notes/prayer/wording need separately approved boundaries.
Keep development, examples, checks and review synthetic/account-free.
No hosting/backend/multi-tenancy/product-account or deployment stack.

**Manual V0 exception:** [contacts-retrieve](contacts-manual-retrieval.md) follows
the [manual V0 policy](../privacy.md#owner-authorized-manual-v0-retrieval),
including its Google Messages canvas boundary. It ends at local handoff,
**not private import, aggregation or rendering**. Muse/tool name alone proves
neither selectable fields nor provider-record evidence or permission.

### Source workflow

Establish stable source/account namespace, interval/IANA zone/as-of, self evidence,
output and checkpoint scope. Tool discovery, names, narrative/search estimates,
browser success or business APIs do not prove a callable personal source.
Preserve original IDs/timestamps/roles/membership/provenance; missing IDs need
reviewed labeled local strategy. One message is one event, never group/recipient
fan-out. Unknown thread kind stays unknown; membership/contact presence is not
activity. Never merge names or infer households/beliefs/neglect from volume.

Every requested source is explicit: unavailable `requires_setup` or unsupported
format with reason, never omission/empty success. Failed checkpoints never
advance; file/token exhaustion proves no upstream completeness or live
synchronization.

### Local execution and interpretation

Paths resolve relative to each request unless its source contract specifies
otherwise. Pin exact collection bytes and mapping revision; no latest/stale/empty
fallback. Reports are immutable, fresh-output generations. Keep inputs unchanged.
Confirm the recorded process stopped before removing only exact stale locks/temps,
never store/root deletion.

CLI **0** = complete declared workflow evidence, not live access; **2** = usable
partial result/limits; **1** = fatal failure, not usable empty success.
Exact zero requires `certainty:"exact",total:0`; missing buckets remain unknown,
incomplete positive counts lower bounds. Preserve filters/bounds/zone/as-of,
digest/revision, exclusions, coverage/errors and unresolved/inactive references
in every downstream view. Later retrieval is not historical reconstruction.
Observed activity never resets confirmed meaningful-connection dates or becomes
relationship quality.

## Invocation and capability state

[Development](../development.md) defines checks. Synthetic demo/replay:

```powershell
npm run contacts:collect -- --demo --output .private\contacts\demo-001
npm run contacts:collect -- --request .private\contacts\demo-001\request.synthetic.json
```

| Source skill | Source contract |
| --- | --- |
| contacts-google-identities | [011/012 Google](contacts-google-capability.md) |
| contacts-email-activity | [013/014 email](contacts-email.md) |
| contacts-text-activity | [015/016 texts](contacts-text-messages.md) |
| contacts-messenger-activity | [017/018 Messenger](contacts-messenger.md) |
| contacts-whatsapp-activity | [019/020 WhatsApp](contacts-whatsapp-format-gate.md) |

All five support synthetic normalized import only; no existing CLI supplies live
transport. Manual V0 availability is separately inspected each run.

## Request contract

Strict schemaVersion 1: dataClass synthetic/private (private disabled), period,
output, sources, optional resume/maxPages/overlapReview. Mixing store classes or
unknown/body/credential/approval fields fails. Sources:
google-contacts/email/text-messages/messenger/whatsapp; account is the upstream
namespace, connector the acquisition route. Modes metadata-import (input path) or
unavailable (requires_setup/unsupported + reason).

```json
{
  "schemaVersion": 1,
  "dataClass": "synthetic",
  "period": {"preset": "7d", "timeZone": "America/Los_Angeles", "asOf": "2026-11-24T20:00:00Z"},
  "output": ".",
  "resume": false,
  "maxPages": 10,
  "sources": [
    {"source": "email", "account": "fixture-account", "connector": "synthetic-handoff", "mode": "metadata-import", "input": "email.synthetic.json"},
    {"source": "messenger", "account": "fixture-messenger", "connector": "none", "mode": "unavailable", "status": "requires_setup", "reason": "No verified authorized personal reader."}
  ]
}
```

Private denial precedes handoff/output access, even for unavailable-only requests. Failed/partial sources remain in the manifest; collected describes
declared snapshot coverage, not upstream audit. maxPages is a positive
per-source budget. Resume requires same source/account/connector/resolved
period/as-of and saved cursor; changed period needs resume:false. Finished-source
replay deduplicates, not fresh fetch. CONTACTS-032 stores use refresh/resync.

### Period semantics

7d/30d = current selected-zone calendar day plus preceding 6/29, ending at
required asOf, current day partial; calendar boundaries, not N*24 hours across
DST. custom requires offset-bearing start/end, timeZone/asOf; nonempty
start-inclusive/end-exclusive, end <= asOf. Reject nonexistent start dates, never
shift them. Persist resolved UTC bounds/zone/preset/as-of.

## Adapter/handoff contract

Envelope: schemaVersion, dataClass, source/account/connector, coverage,
optional sanitized errors `[{code,retryable}]`, pages. Each page has cursor/
nextCursor (null at boundaries), retrievedAt and all four arrays, even empty:

| Record | Fields / invariants |
| --- | --- |
| Identity | id, idKind provider/local, explicit isSelf; optional displayName/addresses `{type:email/phone,value}`. No inferred self/canonical match. |
| Thread | id/idKind, kind direct/group/broadcast/unknown; optional synthetic title, not permission for real content. Direct requires exactly self and peer at event time. |
| Membership | threadId/identityId resolve already or in page; optional half-open validFrom/validUntil. Unbounded legacy membership is not historical roster certification. |
| Event | id/idKind, eventType message/reaction/membership/edit/deletion, threadId, senderId (nullable only non-message), timestamp <= retrieval, channel, recipients, classification. Messages need known sender; edits/deletions need targetId. |
| Recipient/class | Identity + to/cc/bcc/recipient; interpersonal/bulk/automated/unclassified retained. |
| Coverage | Nullable start/end, completeness complete/partial/unknown, explicit basis. Activity completeness needs requested interval and included-thread evidence. |

Channels email/sms/mms/rcs/imessage/messenger/whatsapp. Strict normalized allowlist rejects vendor/content/credential
fields. Verified complete empty terminal handoff differs from missing file.
Upstream errors retain partial status even with terminal cursor.

### Identity, overlap, and mutation

Keys JSON tuples `[source,account,recordType,originalId]`; membership keys include
thread/identity. Provider IDs remain original. Same-ID replay deduplicates and
accumulates provenance. Different connectors for one source need reviewed
namespace/ID translations, not text/time/name heuristics; cross-channel messages
stay separate.

[CONTACTS-021](contacts-source-revisions.md) owns revisions, tombstones, mutation
targets, historical membership and overlapReview. Revisions/mutations are not
extra messages and never overwrite curated files. Text/Messenger/WhatsApp native
bindings remain independent hard gates even with shared translations.

Use `readCollection` from collection-store.ts; read the current reconciliation
projection, not first raw observation. Digests bind exact disk bytes.
IdentityMappingRevision remains null in collection; the separate
[022 overlay](contacts-identity-review.md) handles identity review.

## Storage, atomicity, and recovery

collection.json is replaced atomically under an exclusive collection.lock; page
and cursor commit together. Failed pages retain checkpoints; committed pages
survive. Interrupted manifest is in_progress, processed source partial,
unprocessed sources pending.

Output inside the checkout is allowed only under ignored .private/contacts after
link resolution. External synthetic output is not real protection certification.
No native raw-data copy or force-add. Local rename/POSIX modes certify neither
network filesystems, power-loss durability nor Windows controls.

[032 operations](contacts-source-operations.md) owns purge and retention fences.
Pending purge blocks import; no schedule/private enabling.

## Manifest and downstream handoff

Manifest preserves data class/period, every requested source's status/coverage/
cursor/errors, counts, unresolved identities and limitations; CLI manifest/paths
are private too. Terminal pagination alone is not collected history.
[Workflow](contacts-local-workflow.md) maps downstream commands; renderers use the
saved shared report, never independent narrative counts.