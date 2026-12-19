# Heartbeat hosting plan

**Plan only; not approved for execution.** [Privacy policy](docs/privacy.md),
the [local-only decision](docs/decisions.md#local-contacts-and-dashboard-direction-2026-11-26),
and the [store contract](docs/spec/contacts-store-spec.md) remain in force.
The existing curated Sheet is not approval to publish anything from the local store.

## Goals and boundaries

Let the owner view Heartbeat on a phone and other devices, sync decisions across
browsers, and keep editing the directory in the Sheet. Retrieval while the PC is
off is optional and requires its own source approval. No public or multi-user
product, sending, message bodies, attachments, or raw exports. **Raw exports
are never hosted, even encrypted.**

Start with the [current authority split](docs/architecture.md#synthetic-sqlite-foundation).
See the [saved-data inventory](docs/spec/contacts-data-schema.md) for current
schemas and retention. These are planning estimates, not counts from private data.

| Data | Order of magnitude and writes | Integrity and sensitivity |
| --- | --- | --- |
| Directory, households, contact methods, tags, preferences | Hundreds of people; hundreds to thousands of linked rows; owner edits | Canonical IDs and validated links; direct contact details, group membership and private labels |
| Decisions (reach out, snooze, exclude, business) | Hundreds to thousands over time; append actions and corrections | Unique action IDs, member targets and deterministic conflict handling; private intent and relationship judgments |
| Identity and import lineage | Hundreds to thousands of bindings, threads and revisions; reviewed edits and import batches | Preserve account and source identifiers, unresolved matches and revision history; links between accounts and people are sensitive |
| Evidence and provenance | Tens of thousands of observations per source initially, potentially hundreds of thousands total; burst imports, replay and purge | Deduplication, transactional event/evidence links, coverage and retention by scope; precise message timestamps and relationship graph |
| Rollups and dashboard | Hundreds to thousands of rows per generation; replace derived snapshots | Generation and expiry must match source coverage; even coarse dates and counts reveal relationships |
| Raw exports and originals | Thousands to hundreds of thousands of records per capture; staged, then removed per policy | Local-only; preserve import digests without publishing inputs; may contain full content and identifiers |

Assume account takeover, a lost phone, overbroad OAuth, accidental sharing, an
operator/provider with access, and stale copies in caches, logs, versions and
backups. Limit access to the owner, separate files by access need, require MFA,
minimize published fields, keep secrets and identifiers out of logs, and plan
for revocation and deletion. A static shell may be public only if it contains
no private data; authenticate every data fetch and do not cache private
responses by default. Encryption at rest alone does not hide data from the
service; client-held keys can, but complicate recovery and rule out server-side
queries on encrypted data.

## What Sheets can support

- **Capacity:** Google documents [up to 20 million cells or 100 MB per spreadsheet](https://support.google.com/drive/answer/37603).
  The [REST API](https://developers.google.com/workspace/sheets/api/limits) allows
  300 reads and 300 writes per minute per project, and 60 each per minute per
  user per project. It recommends 2 MB payloads and times out at 180 seconds.
  Batch requests, back off on quota errors and reconcile timeouts before retrying.
- **Integrity:** [A batch is atomic](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate),
  but it is not an isolated read/modify/write transaction: collaborator edits
  can change the result. Sheets does not enforce database primary keys, foreign
  keys or uniqueness. Never use row numbers as IDs; keep human edits separate
  from program-owned ranges and validate schema versions and IDs on read-back.
  [RAW preserves submitted values; USER_ENTERED can coerce strings](https://developers.google.com/workspace/sheets/api/reference/rest/v4/ValueInputOption).
  Reject renamed/duplicate headers, missing IDs and unexpected types rather
  than guessing after a manual edit.
- **Access and recovery:** [Drive roles](https://support.google.com/drive/answer/7166529)
  apply at file level; [OAuth scopes](https://developers.google.com/workspace/sheets/api/scopes)
  cannot isolate tabs. [Protected ranges](https://support.google.com/docs/answer/1218656)
  limit edits, not disclosure. Editors can [restore earlier versions](https://support.google.com/docs/answer/190843),
  but revisions may be grouped; history is neither an immutable audit log nor
  proof of erasure. Verify restore and purge separately.
- **Automation:** [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)
  include six minutes per execution and daily trigger runtime of 90 minutes
  for consumer accounts or six hours for Workspace; over-quota scripts stop.
  Triggers do not make PC-bound sources remotely accessible.

**Verdict:** Sheets is sufficient for the directory, preferences and replaceable
rollups. It can hold a small decision journal if app writes are serialized,
retries reuse stable IDs, and conflicting actions are surfaced and reconciled;
direct cell edits to that journal are not supported. Sheets is not sufficient
as canonical evidence, identity lineage or provenance storage: deduplication,
consistency across records and targeted purge matter before cell growth does.

## Options

| Tradeoff | A: Sheets only | A': Sheet journal + local SQLite | B: Managed relational DB + API | C: Local SQLite + encrypted replication |
| --- | --- | --- | --- | --- |
| Integrity and migrations | Atomic batches, weak cross-record guarantees; version tabs and validate | SQLite constraints for evidence; version and reconcile journal and rollups | Postgres transactions, constraints and versioned migrations; validate one-way directory sync | SQLite transactions; version encrypted snapshots and inbox envelopes |
| Scale and quotas | Evidence imports compete with UI and hit grid/API limits | Only small projections and decisions hit Sheets quotas | Indexed evidence queries; size DB, connections and workers | Local scale; bound upload size, storage and inbox backlog |
| Owner edits, device writes and offline | Direct Sheet edits; offline Sheets edits can conflict on sync | Directory stays editable; browser appends via owner-authenticated writer; SQLite works offline, hosted view needs network | Sheet owns directory; API syncs decisions; offline writes need a queue | Sheet owns directory; local offline; hosted view read-only with separate decision inbox applied on reconnect |
| Exposure and access | Entire graph in Google; broadest exposure per file | Restricted separate files and Google sign-in; only decisions and selected rollups hosted beyond directory | Highest service-side exposure; owner-only auth, least-privilege API and DB roles | Client-key encrypted approved snapshots; separate owner-only view and inbox; rendered rollups still disclose |
| Retention and recovery | Manual cleanup; history/export copies difficult to purge; version restore | SQLite purge plus verified removal of hosted generations/journal copies and restore tests | Scope purge, expiry and backup windows; restore in isolation and replay deletions | Expire generations and inbox; verify key recovery and deletion across replicas; replay purge before restore |
| Cost and operations | Low direct cost, high repair burden | Sheets REST has no additional fee; hosting/auth and sync still cost time or money | Recurring DB/API/backup cost; most monitoring and maintenance | Storage/egress and access gateway; key rotation/recovery and publication lag |
| CI and lock-in | Synthetic adapter tests; Google grid and history semantics are vendor-specific | Synthetic SQLite plus fake Sheet and auth; portable exports, Google-specific journal adapter | Synthetic local Postgres and API; SQL portable, provider auth/backups less so | Synthetic SQLite and fake object store/inbox; portable files, key protocol and gateway dependencies |

Examples only: Sheets and an authenticated static frontend for A'; managed
Postgres such as Cloud SQL or Neon for B; encrypted object storage such as S3
behind an identity-aware gateway for C. No account or service is selected.

## Decision gates and reversible phases

1. **Local first.** Finish native imports and replay/dedup; verify identity
   review, durable decision export/replay, dashboard coverage and scope purge.
   After approved local imports, measure rows/cells by class, monthly growth,
   peak import/write burst, sync lag and snapshot size without publishing
   private counts. Keep SQLite canonical and stop here if local meets the need.
2. **Synthetic pilot, separately authorized.** Prefer A' if a limited journal
   and rollups suffice; prefer C if local authority and client-held keys matter
   more than instant decision sync. Consider B only if measured needs require
   immediate transactional multi-device writes or approved off-PC retrieval.
   Before any real hosted data, require an explicit owner privacy-policy
   revision, accepted threat model and fields/retention, and an owner-set
   monthly cost ceiling covering auth, compute, storage, backups and egress.
   Use fake accounts/data in CI; rehearse retries, conflicts, auth denial,
   restore and purge. Exit by removing synthetic resources; local is untouched.
3. **Cutover only after separate approval.** Pin the authoritative Sheet
   revision and a verified SQLite backup; stage only approved fields with
   hosted reads and writes disabled. Preserve canonical person IDs, action IDs,
   source lineage/digests and purge tombstones. Before switching, pause local
   writes affecting hosted data, including imports, decisions and binding
   edits, and replay changes and purges through a final checkpoint. If a purge
   arrives during handoff, defer cutover and apply it rather than delaying
   deletion. Reconcile counts, references, coverage and decision replay before
   enabling hosted access. The Sheet remains the directory authority; each
   class has one writer of record.
   Roll back by pausing remote writes and retrieval, then replaying all
   post-cutover authoritative changes into verified local SQLite: new actions
   and, for B, evidence, lineage, provenance and purge tombstones. Verify
   references and coverage and apply purges before restoring local service.
   If reconciliation would lose changes or resurrect data, stop. Otherwise
   return to the local dashboard, revoke remote access and verify deletion or
   documented expiry of hosted copies.
