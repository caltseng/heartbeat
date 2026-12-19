# Heartbeat data schema and saved-data inventory

## Is message-level history saved?

| Source | What is saved today |
| --- | --- |
| Gmail | **Yes, metadata only.** Saved rows can include provider message/thread/history IDs, internal dates, direction, labels and selected headers, with account, retrieval and coverage evidence. Optional display-name records are per address. [Gmail validators](../../src/contacts/sources/gmail-metadata.ts). |
| Google Messages | **Yes, metadata only.** Saved UI observations have message and conversation IDs, nullable direction/transport, captured date/clock labels or inferred days, and gaps. IDs may be capture-local; labels are not exact timestamps or complete history. [Observation validators](../../src/contacts/links/messages-observations.ts). |
| Muse (Instagram/Messenger) | **No.** Saved packets contain one row per reported chat: references, membership, owner-sent recency and sometimes last-activity time, plus capture/account/window/cursor/gap evidence. [Muse validator](../../src/contacts/links/messages-observations.ts). |
| Native Instagram/Messenger and WhatsApp | **No real import.** Native Meta activation is pending; WhatsApp producer compatibility is unverified. Downloaded Meta archives contain content and remain in external private acquisition storage, outside Heartbeat processing. No WhatsApp input is recorded. |

Heartbeat's evidence and preview outputs do not keep message bodies, subjects,
snippets or attachments. Raw archive retention/deletion is separate from store
purge; see the [protected handoff](contacts-sources.md#protected-adoption-handoff)
and [privacy boundary](../privacy.md).

## Saved files and browser state

Paths below are relative to the chosen external private root: `preview/` for
`contacts:csv`, `refresh/bundle/build/preview/` for `contacts:refresh`.
**Manual retention** means owner-selected duration, no automatic expiry or
managed purge: delete originals, generated copies and browser state separately.
The following are private-capable under their existing approvals.

| Class | Keys and granularity | Location; writer → reader |
| --- | --- | --- |
| Directory and households | [Sheet projection](../../src/contacts/model/preview-sheet.ts): workbook/tab, digest, identity fingerprint, exact Contact ID per row, explicit household ID and roster; selected fields/tags, not inferred kinship. | Owner-saved Sheet or `contacts:refresh` → `contacts:csv`/refresh; originals `contacts.original.json` (also saved People) or `contacts.original.csv`; projections `contacts.json`, `people.json`. |
| Contact methods | [PreviewContact](../../src/contacts/model/contact-data.ts): email/phone type and value per contact; Sheet label/value and postal fields remain in saved row data. | Same files/commands as directory; People and reach-out read projections. |
| Gmail, Messages, Muse | Per-message or per-chat as above; participant [sidecars](../../src/contacts/links/messages-participant-identities.ts) pin capture/thread/slot and names, not dated events. | Bounded retrieval/capture → `contacts:csv`/refresh; `gmail[-names].original.json`, `messages[-N].original.json`, `messages-identities-N.original.json`, `muse-<source>.original.json`. |
| Photos | Per profile/connection: source reference, retrieval time, asset path/digest/status. [Facebook](../../src/contacts/links/profile-photos.ts) and [Google](../../src/contacts/sources/google-photos.ts) shapes. | `contacts:photos` writes `photos/` (`profile-photos.json`, original metadata, assets and gallery); separately saved Google bundle → `contacts:csv`/refresh, which copies linked assets only. |
| Identity and display review | [Link files](../../src/contacts/links/link-files.ts), [member bindings](../../src/contacts/links/messages-member-links.ts) and [Sheet aliases](../../src/contacts/model/preview-sheet.ts): per slot/source key or explicit rule; confirmation plus applicable digest/fingerprint. Candidates aren't approvals. | `contacts:photo-links`, `contacts:self-links`, `contacts:people-links`, `contacts:messages-members` or reviewed alias file → `contacts:csv`/refresh; `{photo,self,people,messages-member}-links.original.json` and `sheet-aliases.original.json` beside candidate/migration JSON. |
| Approvals and receipts | [ManualRun](../../src/contacts/review/manual-retrieval.ts): per run/source, approved fields/window, route, response refs, timestamps, coverage, pages/cursors and gaps. [RefreshRequest](../../src/contacts/sheet/refresh-sheet.ts): account/cells/budget, baseline and resulting digests. A receipt does not grant authority. | Owner-approved request/receipt files → `contacts:retrieve-save` (`manual-handoff.json`, not import) or refresh (`refresh/bundle/`: snapshot, original request/baseline/read responses, `sheet-refresh.json`; failure receipt under `refresh/`). |
| Preview builds | [Publisher](../../src/contacts/preview/contact-csv.ts): per build, original-byte copies, contacts/people projections, linked photos, candidates and `contact-import.json` provenance. [Pages](../../src/contacts/preview/contact-dashboard.ts): `connections-data` graph, `reach-out-data` candidates/contact methods, `preview-data` directory/activity/source projections, `friendship-tag-data` triage. Activity embeds selected observation metadata; graph/queue summarize evidence. | `contacts:csv`/refresh → offline `dashboard.html`, `people.html`, `activity.html`, `sources.html`, Sheet-only `triage.html`. HTML itself contains private data. |
| Browser decisions | `heartbeat.reachOut.v1:private:<target>` stores pause dates; `heartbeat.chartEdits.v1` stores hide/show/combine, business/person and line choices; `heartbeat.dismissedNotes.v1` stores dismissed explainers. `heartbeat.friendshipTagDraft.v1:` / `heartbeat.friendshipTagSkip.v1:` append workbook/tab/Contact ID. The [`heartbeat.decisionOps.v2:` journal](../../src/contacts/preview/decision-transfer-panel.ts) appends workbook/preview or epoch scope and operation ID (private preview exclusions; synthetic store operations). [Decision keys](../../src/contacts/model/decision-keys.ts). | Page scripts read/write profile `localStorage`, not files or Sheets. Explicit rule-file/tag-plan export is separate. Clear the relevant browser storage/profile to purge. |

## Synthetic stores

| Class | Schema, commands and deletion |
| --- | --- |
| Native candidates | [Meta ZIP](../../src/contacts/sources/native-meta.ts): account/profile/archive digest, shard/message keys, reviewed members, roles/time; `importNativeMeta` writes SQLite without copying raw archives. [WhatsApp TXT](../../src/contacts/sources/whatsapp.ts): account/archive/thread and reviewed ledger, per-record ordinal, sender/time; `contacts:whatsapp` writes a handoff read by `contacts:collect` and legacy migration. Synthetic fixtures/output only; store purge cannot delete external source files. |
| Collection v1 | `.private/contacts/<run>/collection.json` or selected synthetic root. `contacts:collect` writes [CollectionState/Manifest](../../src/contacts/core/types.ts): source revisions, reconciled record references, provenance, coverage, checkpoints and manifest history. [`readCollection`](../../src/contacts/core/collection-store.ts) expands records for review/reports. `contacts:review` writes separate `identity-review.json` (canonical mappings, collection digest and revision audit); reports read it. [Operations](contacts-source-operations.md) enforce a 12-month ceiling on managed evidence and purge the cache/inventoried derived files, not curated reviews or external originals. |
| SQLite v2 | `<store>/heartbeat.sqlite3`, sidecars and registered files; **no real data**, [guarded](../../src/contacts/core/v2-policy.ts). [DDL](../../src/contacts/store/schema.ts): directory snapshots, households, people, methods/tags; account/import/thread/identity/membership/binding; observations/recipients and events/evidence; legacy inputs/reconciliation and mapping revisions; outreach operations/member targets, crosswalks, edit proposals, skips and graph preferences; summary generations/support, artifact receipts (path/digest/expiry/disposition) and purge scopes. `contacts:rehearse` exercises Sheet-cache, legacy and native writers; `contacts:store-dashboard` publishes `heartbeat-<generation>/` and imports/exports synthetic decisions. [Maintenance](contacts-source-operations.md#sqlite-store-maintenance) uses evidence-based 12-month expiry and scoped purge of rows/registered copies, not external files or profiles. |

## How records connect

Household ← explicit directory person → contact methods. A preview Sheet person
key hashes the workbook namespace plus exact Contact ID; CSV keys depend on
export bytes and row, and People keys use saved provider resource names. Source
accounts own conversations and source identities; exact unique methods or
reviewed bindings connect identities to people. Display aliases do not change
canonical IDs.

Conversations have memberships and observations. Collection keys scope original
IDs by source/account/type; SQLite keys separate account/namespace/native thread
IDs from import/shard/record/revision observations. Evidence edges support events
without erasing provenance. [Lineages](../../src/contacts/store/native-meta-lineages.ts)
choose one supported stream rather than summing uncertain overlaps. Group
membership/shared recipients never imply direct contact. Decisions target
people or households (with member scope in SQLite); derived artifacts pin the
inputs or generation that support them.

## Open gaps

Preview rebuilds duplicate selected original bytes. Disposable verification
browser profiles can accumulate under the preview root too. No coordinated
expiry/purge covers them: which copies and profiles should a future cleanup
inventory own? Private reach-out decisions and chart choices are browser-local;
see [decision recovery](https://github.com/caltseng/heartbeat/pull/196),
[card details](https://github.com/caltseng/heartbeat/pull/194) and the
[hosting plan](https://github.com/caltseng/heartbeat/pull/197).
