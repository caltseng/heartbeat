# Heartbeat data schema and saved-data inventory

## Is message-level history saved?

| Source | What is saved today |
| --- | --- |
| Gmail | **Metadata only.** Native v2: message/thread IDs, direction, optional history ID/internal date, labels, selected headers or gwscli addresses. Takeout: possible local message ID and missing thread ID. Legacy: timestamp, direction, addresses, no provider IDs. All retain account/retrieval/coverage evidence. [Validators](../../src/contacts/sources/gmail-metadata.ts). |
| Google Messages | **Yes, metadata only.** Per observation: conversation/message IDs (possibly capture-local), nullable direction/transport, date/clock labels or inferred days, and gaps. Not exact timestamps or complete history. [Validators](../../src/contacts/links/messages-observations.ts). |
| Muse (Instagram/Messenger) | **No.** Per chat: references, membership, owner-sent recency, optional last activity, plus capture/account/window/cursor/gap evidence. [Validator](../../src/contacts/links/messages-observations.ts). |
| Muse (Google Messages) | **No.** Per chat: reported date/time in either direction (not direction or counts), names, phones and partial coverage. [Validator](../../src/contacts/links/messages-observations.ts). |
| Instagram/Messenger/GroupMe exports | Protected runs may produce [metadata projections](contacts-sources.md#protected-native-meta-run) for approved profiles. Raw archives are not dashboard inputs. |
| WhatsApp | **No.** Approved [saved batches](contacts-sources.md#whatsapp-019020) contain chat/member/day metadata, not raw TXT or message rows. |

Heartbeat evidence and previews omit bodies, subjects, snippets and attachments.
Raw originals stay outside preview builds and their purge; see the
[protected handoff](contacts-sources.md#protected-adoption-handoff) and [privacy](../privacy.md).

## Saved files and browser state

Private-capable under existing approvals. **Manual retention:** no automatic
expiry or managed purge. External builds: `preview/` (`contacts:csv`) or
`refresh/bundle/build/preview/` (`contacts:refresh`).

| Class | Keys and granularity | Location; writer → reader |
| --- | --- | --- |
| Directory and households | [Sheet projection](../../src/contacts/model/preview-sheet.ts): workbook/tab, digest, identity fingerprint, exact Contact ID, household ID/roster, selected fields/tags per row. | Saved Sheet/People JSON or CSV → `contacts:csv`/refresh; `contacts.original.json` or `contacts.original.csv`, projected `contacts.json` and `people.json`. |
| Contact methods | [PreviewContact](../../src/contacts/model/contact-data.ts): email/phone type/value per person; labels/postal fields in saved Sheet rows. | Directory files above; People and reach-out read projections. |
| Gmail, Messages, Muse | Granularity above. Participant [sidecars](../../src/contacts/links/messages-participant-identities.ts): capture/thread/slot/name, not events. | Bounded saves → `contacts:csv`/refresh; `gmail[-names].original.json`, `messages[-N].original.json`, `messages-identities-N.original.json`, `muse-<source>.original.json`. |
| Photos | Private asset references and digests. One portrait per merged person: Sheet/Google Contacts, then GroupMe, then other saved platform photos. Differing platform pictures intentionally collapse to one. | `contacts:csv`/refresh copies selected photos beside previews and reports coverage in `contact-import.json`. |
| Identity and display review | [Links](../../src/contacts/links/link-files.ts), [member bindings](../../src/contacts/links/messages-member-links.ts), [aliases](../../src/contacts/model/preview-sheet.ts): slot/source key or explicit rule, confirmation, applicable digest/fingerprint. Candidates aren't approvals. | `contacts:photo-links`, `contacts:self-links`, `contacts:people-links`, `contacts:messages-members` or reviewed aliases → `contacts:csv`/refresh; `{photo,self,people,messages-member}-links.original.json`, `sheet-aliases.original.json`, candidate/migration JSON. |
| Approvals and receipts | [ManualRun](../../src/contacts/review/manual-retrieval.ts): per run/source, fields/window, route, response refs, timestamps, coverage/cursors/gaps. [RefreshRequest](../../src/contacts/sheet/refresh-sheet.ts): account/cells/budget; receipt pins baseline/result digests. Receipts don't grant authority. | Approved requests → `contacts:retrieve-save` (`manual-handoff.json`, not import) or `contacts:refresh` (`refresh/bundle/`: snapshot, original request/baseline/read responses, `sheet-refresh.json`; `refresh/sheet-refresh-failure.json` on failure). |
| Preview builds | [Publisher](../../src/contacts/preview/contact-csv.ts): original-byte copies, projections, linked photos, candidates, `contact-import.json` provenance. [Embedded data](../../src/contacts/preview/contact-dashboard.ts): `connections-data` graph, `reach-out-data` candidates/methods, `preview-data` directory/activity/source projections, `friendship-tag-data` triage. Activity retains observations; graph/queue summarize them. | `contacts:csv`/refresh → private offline `dashboard.html`, `people.html`, `activity.html`, `sources.html`, Sheet-only `triage.html`. |
| Browser decisions | `heartbeat.reachOut.v1:private:<target>`: pauses; `heartbeat.chartEdits.v1`: visibility/combine, business/person and line choices; `heartbeat.dismissedNotes.v1`: dismissals. `heartbeat.friendshipTagDraft.v1:` / `heartbeat.friendshipTagSkip.v1:`: workbook/tab/Contact ID. [`heartbeat.decisionOps.v2:`](../../src/contacts/preview/decision-transfer-panel.ts): workbook/preview or epoch scope and operation ID (private exclusions; synthetic store operations). [Keys](../../src/contacts/model/decision-keys.ts). | Private pages: the [Sheet helper](contacts-identity-review.md#owner-edits) stores edits; `localStorage` is a cache. Delete its file and clear profile storage. |
| Tag exports | Per-contact changes keyed by workbook/tab/Contact ID; [plans and readback](../../src/contacts/sheet/friendship-tags.ts) pin snapshot digests, cells and expected/observed values. | Triage downloads `friendship-tag-changes.json`; `contacts:friendship-tags --changes` / `--readback` read changes / plans and write plan / report JSON to chosen private paths. Delete separately from browser state. |

## Synthetic stores

| Class | Schema, commands and deletion |
| --- | --- |
| Native candidates | [Meta ZIP](../../src/contacts/sources/native-meta.ts): account/profile/archive digest, shard/message keys, reviewed members, roles/time. `importNativeMeta` writes SQLite without archive copies. [WhatsApp TXT](../../src/contacts/sources/whatsapp.ts): account/archive/thread, ledger, record ordinal, sender/time. `contacts:whatsapp` writes a handoff at the requested path for `contacts:collect` and legacy migration. Neither purge covers external inputs. |
| Collection v1 | `contacts:collect` writes `.private/contacts/<run>/collection.json` or a selected synthetic path. [Types](../../src/contacts/core/types.ts): source revisions, record references, provenance, coverage, checkpoints, manifest history. [`readCollection`](../../src/contacts/core/collection-store.ts) expands records for review/reports. `contacts:review` writes separate `identity-review.json` for reports (canonical mappings, collection digest, revision audit). [Operations](contacts-source-operations.md) enforce a 12-month evidence ceiling and purge cache/inventoried derivatives, not curated reviews or external originals. |
| Curated overlays | `contacts:curate` reads/writes [`curated.json`](../../src/contacts/review/curated.ts): original notes, groups, connections and rhythms. `contacts:prayer` reads curated notes and reads/writes [`prayer.json`](../../src/contacts/reports/prayer.ts): requests, updates and plans. Both store stable record IDs, revisions and history under separate curated directories, outside source expiry/purge. |
| SQLite v2 | `<store>/heartbeat.sqlite3`, sidecars, registered files. [Private mode denied](../../src/contacts/core/v2-policy.ts). [DDL](../../src/contacts/store/schema.ts): snapshots/households/people/methods/tags; accounts/imports/threads/identities/memberships/bindings; observations/recipients/events/evidence; legacy reconciliation/mapping revisions; outreach/member targets/crosswalks/proposals/skips/graph preferences; summary generations/support, artifact receipts (path/digest/expiry/disposition), purge scopes. `contacts:rehearse` exercises Sheet-cache/legacy/native writers; `contacts:store-dashboard` publishes `heartbeat-<generation>/` and transfers decisions. [Maintenance](contacts-source-operations.md#sqlite-store-maintenance): 12-month evidence expiry, scoped purge of rows/registered files, not external files/profiles. |

## How records connect

Household ← explicit directory person → contact methods. Sheet person keys hash
workbook namespace and exact Contact ID; CSV keys bind bytes and row; People
keys use provider resource names. Source accounts own conversations and
identities. Exact unique methods or reviewed bindings connect identities to
people; aliases don't change canonical IDs.

Conversations have memberships and observations. Collection keys scope native
IDs by source/account/type. SQLite separates account/namespace/thread from
import/shard/record/revision. Evidence edges link observations to events;
[lineages](../../src/contacts/store/native-meta-lineages.ts) select supported
streams without summing uncertain overlaps. Group membership/shared recipients
aren't direct contact. Decisions target people or households (member scope in
SQLite); artifacts pin their inputs or generation.

## Open gaps

Original copies and verification profiles accumulate under the preview root;
which should future cleanup cover? See [private refresh recovery](../runbooks/private-refresh.md)
for the current local procedure.
