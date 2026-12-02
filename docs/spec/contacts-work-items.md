# Heartbeat: stable CONTACTS work-item register

Migrated from caltseng/churchtree PR #68 with all IDs preserved; see
[provenance](../provenance.md). IDs now belong to `caltseng/heartbeat`.
Preserve each row's explicit dependencies and private-access gates; do not
resume old Churchtree execution.

Scope: [product specification](contacts-store-spec.md) and
[technical approach](contacts-technical-spec.md). Stable IDs are the dispatch
units; dependencies are explicit, not inferred from list order.

**Delivered baseline** means inherited implementation and synthetic tests,
not proof that live access exists.
**Ready** means bounded work can start without reading private accounts.
**Blocked** means a listed selection/decision/prerequisite is needed, not that
someone should request secrets. No source endpoint is connected. Source skills
are delivered instructions plus metadata-handoff collection, not five
implemented live connectors.

Confirmed scope is a **single-user local tool and local JSON store**. Prove the
flow first; defer polished design. Reporting/graph work targets local CLI output
or generated private files, not a hosted website or dashboard, backend,
multi-tenant infrastructure or product account system.

## Smallest end-to-end slices

**Runnable now:** CONTACTS-001 → 002 → 003 → 004.
`npm run contacts:collect -- --demo --output .private\contacts\demo-001` turns
five synthetic source handoffs into one persisted manifest and normalized record
store. Replay deduplicates; missing real endpoints must instead appear as
unavailable. No account authorization is needed for this synthetic slice.

**Manual real-source handoff V0:** [contacts-retrieve](contacts-manual-retrieval.md)
is a user-invoked, per-run-approved route through available authenticated tools.
It saves metadata and precise unavailable/partial evidence locally, not an
imported graph, and does not relabel any CONTACTS adapter as live-capable.

**Owner-approved local-file preview:** [`contacts:csv`](contacts-preview.md)
builds an offline private dashboard without enabling the generic private
collection/aggregation/graph pipeline or changing stable item acceptance.

**First real-data import slice (not delivered):** enforce the approved
CONTACTS-010 policy with verified local protection and retention/deletion
controls, obtain private source/account and each-run approvals, complete gates
011/013, implement adapters 012/014, then run an explicitly authorized
metadata-only collection. Text, Messenger and WhatsApp stay unavailable until
their own gates pass. This does not wait for the graph.

**First summary slice:** collection + CONTACTS-022 → 023 → 024 on synthetic
fixtures first. 025 adds the map; 026 adds baseline signals only after covered
historical data exists.

## Inherited CONTACTS-001 through CONTACTS-004 baseline

| ID / title | Bounded deliverable | Prerequisites | Objectively checkable acceptance |
| --- | --- | --- | --- |
| CONTACTS-001 / Collection contract and technical design | Request, interval, handoff, identity/event and capability contracts plus validator. | None | 7d/30d/custom bounds and time zone resolve; private/synthetic classes are distinct; unknown/body/credential fields are rejected; source families and setup states are explicit. |
| CONTACTS-002 / Atomic local ingestion | `scripts/contacts/collect.ts`: normalized snapshot, source reports, provenance, per-connector cursors, lock and atomic page commits. | CONTACTS-001 | Replay retains one source event; failed pages do not advance checkpoints; resume works; errors survive beside successful sources; website output paths are rejected. |
| CONTACTS-003 / Composable collection skills | `contacts-collect` plus five source skills under `.github/skills/`, each independently requestable through the same importer. | CONTACTS-001, CONTACTS-002 | Skills identify acquisition gates, preserve roles/group evidence and metadata-only boundaries, and report unavailable tools without fictional success. Live adapters are not claimed. |
| CONTACTS-004 / Synthetic runnable slice and checks | Demo generator, `contacts:collect` / `test:contacts` scripts and Node tests in `npm test`. | CONTACTS-002, CONTACTS-003 | Demo imports all five synthetic families without credentials/network; CLI returns 0/2/1 for collected/partial/fatal; tests cover DST, replay, resume, failures, group roles, conflicts and output safety. |

No source-access gate, native parser, identity review, reducer, visualization
or private application is marked delivered by this baseline.

## Access gates and per-source acquisition

Each gate is a distinct investigation/selection task using public documentation
and tool schemas without accessing accounts. A viable design with mocks is not
proof of authorized live access. Only separately approved account/device setup
can lift a real-data execution block.

| ID / title / state | Bounded scope and deliverable | Explicit prerequisites | Acceptance |
| --- | --- | --- | --- |
| CONTACTS-010 / Private data boundary / Policy documented; synthetic-only guard implemented | [Owner-approved policy](../privacy.md). No credential acquisition or real-run authorization. | CONTACTS-001 | Shared importer fails closed on every private request before handoff reads/output writes; synthetic tests prove exit 1 without manifest disclosure. Content/notes remain outside this policy. Local protection verification and operational retention/deletion must exist before enabling real data; other items are not gated by 010 unless listed. |
| CONTACTS-011 / Google identity access gate / Capability documented; no live access | [Capability record](contacts-google-capability.md) selects read-only `people.connections.list`. | CONTACTS-001, CONTACTS-003 | Routes, field limits, approval gaps and synthetic page shapes are documented. The 012 synthetic adapter grants no connected access. |
| CONTACTS-012 / Google identity acquisition adapter / Synthetic implementation; live access gated | `contacts:google` implements 011's route with mock transport. [Operation](contacts-google-capability.md#contacts-012-operation). | CONTACTS-002, CONTACTS-011; CONTACTS-010 additionally for real runs | Mocked pagination, resync, duplicates, failures and deletions are tested without erasing curated records. No network/credential loader ships; private acquisition fails closed before output access. |
| CONTACTS-013 / Email access gate / Documented, synthetic only | [Capability map](contacts-email.md) selects proposed Gmail API v1 `gmail.metadata`; no connected account is claimed. | CONTACTS-001, CONTACTS-003 | IDs, header allowlist, BCC limits, unavailable `q`, pagination and failures are documented. Exact source/account and each-run approval plus verified local controls remain required under CONTACTS-010. |
| CONTACTS-014 / Email acquisition adapter / Implemented: synthetic transport only | [Gmail metadata adapter](contacts-email.md): synthetic-only CLI, no HTTP/OAuth/account access. | CONTACTS-002, CONTACTS-013; CONTACTS-010 additionally for real runs | Synthetic recipient/bulk cases keep one event per message; pagination, rollback, auth failure, expired cursors and replay are tested. Terminal/empty enumeration stays partial; history sync is not implemented. |
| CONTACTS-015 / Text device and format gate / Selected; 016 implemented synthetically | [Selected profile](contacts-text-messages.md): Android/SyncTech XML `synctech-xml-metadata-v1`; no actual device/version verified. | CONTACTS-001, CONTACTS-003 | Protocol evidence, synthetic fields, timestamps, IDs and unknown cloud/RCS/group coverage are explicit. Real acquisition remains unauthorized. |
| CONTACTS-016 / First text metadata converter / Synthetic implementation | [Converter contract](contacts-text-messages.md) for 015's profile only. Real conversion remains rejected pending separate approval/design. | CONTACTS-002, CONTACTS-015; CONTACTS-010 additionally for real runs | Synthetic group, direct, time-zone and reimport fixtures preserve roles and timestamps; ambiguous formats fail visibly; no message-body storage. |
| CONTACTS-017 / Personal Messenger access gate / Capability documented; no live access | [Capability decision](contacts-messenger.md) selects proposed local `messenger-json-snapshot-v1` conversion. | CONTACTS-001, CONTACTS-003 | Import versus conversion, producer version, history/identity/overlap limits and setup approvals are explicit. No personal acquisition is claimed; browser success cannot close structured access. |
| CONTACTS-018 / First Messenger acquisition route / Implemented: synthetic converter only | [JSON snapshot converter](contacts-messenger.md); private conversion disabled, no personal API or acquisition. | CONTACTS-002, CONTACTS-017; CONTACTS-010 additionally for real runs | Synthetic direct/group, shards, IDs, overlap rejection, retry and unsupported history are tested. No private browser reuse; producer validation and real-run approvals remain open. |
| CONTACTS-019 / Personal WhatsApp access gate / Specified: synthetic profile | [Selected profile](contacts-whatsapp-format-gate.md): iOS Without Media TXT, `whatsapp-ios-txt-metadata-v1`. No real producer certified or personal tool connected. | CONTACTS-001, CONTACTS-003 | Routes, IDs, overlap gate, offsets and history limits are explicit. Approved metadata policy does not permit real raw exports; private imports remain disabled. |
| CONTACTS-020 / First WhatsApp acquisition route / Synthetic implementation | `contacts:whatsapp` implements 019's profile. [Operation](contacts-whatsapp-format-gate.md#contacts-020-operation); snapshot only, no live acquisition. | CONTACTS-002, CONTACTS-019; CONTACTS-010 additionally for real runs | Synthetic replay, overlap rejection, groups, ambiguous times/senders and history limits are tested. Private runs denied before native input/registry/output access. A real export needs a separately approved content boundary, exact source/account and each-run authorization plus verified local controls; no pairing or sending is automated. |

## Shared model, summaries and product views

| ID / title / state | Bounded scope and deliverable | Explicit prerequisites | Acceptance |
| --- | --- | --- | --- |
| CONTACTS-021 / Source revisions and overlap reconciliation / Synthetic implementation | [Revision/overlap contract](contacts-source-revisions.md); immutable source evidence and review audit. | CONTACTS-002 | Synthetic edits, deletions, coverage differences and connector-ID translation cause no duplicates or destructive replacement; broken links keep the manifest partial. No real access or reducer is delivered. |
| CONTACTS-022 / Identity review skill / Implemented: synthetic only | `contacts:review` persists a [versioned overlay](contacts-identity-review.md) to canonical people with reversible splits and optional households. | CONTACTS-001, CONTACTS-002 | Same-name identities stay distinct; only reviewed matches combine; household membership is never inferred; exact collection digest and mapping revision are required. No private-run authorization. |
| CONTACTS-023 / Cross-source aggregation skill and reducer / Implemented: synthetic only | [Reducer, CLI and skill](contacts-aggregation.md) producing per-person/thread/channel/day aggregates. No UI or source access. | CONTACTS-021, CONTACTS-022 | Synthetic fixtures prove boundaries, DST, one event per source ID, direct versus group-only, unknown versus zero and lower-bound totals reconciling to the source-event ledger. |
| CONTACTS-024 / Period summary contract and presentation skill / Implemented: synthetic only | [7d/30d/custom report contract](contacts-period-summary.md) and `contacts:summary`. | CONTACTS-023 | Totals reconcile across views; period, zone, mapping, exclusions and coverage travel with every view; statements use computed metrics; inactive people remain. No graph or private run is enabled. |
| CONTACTS-025 / Local user-centered graph / Implemented: synthetic only | [Local graph](contacts-local-graph.md), `contacts:graph`: private standalone HTML, not Muse or hosting. | CONTACTS-024, CONTACTS-031 | Synthetic hub-and-spoke maps show frequency bands, recency, coverage and inactive band with keyboard and mobile access; files work locally and do not imply emotional closeness. |
| CONTACTS-026 / Reconnection opportunity and outlier signals / Synthetic implementation | [Opportunities report](contacts-opportunities.md): own-baseline comparisons and due curated rhythms, not frequency ranking. | CONTACTS-024, CONTACTS-027 | Insufficient coverage cannot become decline; no importance score, guilt ranking, auto-send or meaningful-date reset. Not proof of real-source access. |
| CONTACTS-027 / Curated relationship records and note capture / Implemented: synthetic only | [Curated store](contacts-curated-records.md) via `contacts:curate`: households, groups, original notes, meaningful connections and rhythms. | CONTACTS-022 | Observed activity never resets confirmed connection dates; source changes cannot overwrite curated notes. Private content remains disabled; no source/run authorization is delivered. |
| CONTACTS-028 / Weekly reconnection review / Implemented: synthetic only | [Local review](contacts-reconnection-review.md), `contacts:reconnect`: explainable household recommendations and follow-ups. | CONTACTS-024, CONTACTS-027 | Recommendations show evidence, last confirmed connection or unknown and thread links or a visible limitation; deferral does not alter rhythm; no automatic sending or schedule creation. Private content remains disabled. |
| CONTACTS-029 / Prayer triage / Implemented: synthetic only; private content gated | [Prayer overlay](contacts-prayer-triage.md), `contacts:prayer`: ordered plans, note-grounded requests, confirmed status updates. | CONTACTS-027, CONTACTS-010 | Original text is preserved; ambiguous status is asked, never inferred from elapsed time. All output is private-local-only; no outreach export, real content, account access, sending or schedules. |
| CONTACTS-030 / Life-update audience review / Implemented: synthetic only | [Audience CLI](contacts-life-update-audience.md): editable selection with reasons and exact-input finalization. | CONTACTS-027, CONTACTS-010 | Address problems remain visible; beliefs are not inferred; only a reviewed recipient list is exposed. Private content remains disabled; no sending, campaigns, schedules or donation records. |
| CONTACTS-031 / Local workflow integration / Implemented synthetic command map and guard | [Local workflow contract](contacts-local-workflow.md) composes existing commands; [central history](../decisions.md#contacts-031) records rationale. | CONTACTS-001, CONTACTS-004 | CI prohibits public output and private operational Git candidates. No host/server/backend/product accounts or public-output pipeline. Real source data still requires CONTACTS-010 and source authorization. |
| CONTACTS-032 / Source operations and retention / Synthetic shared-route implementation; private operations disabled | [Operations CLI](contacts-source-operations.md): refresh/resync, stale reporting, retention/deletion and recovery. No live route or schedule is added. | CONTACTS-010, CONTACTS-021, and each adapter among 012/014/016/018/020 that it operates; unavailable converters stay unavailable | Synthetic interruption, disconnection and deletion preserve curated files, expose stale coverage and recover without duplicates; no recurring job is created. |

## Dispatch boundary

Deliver under the [serialized delivery and active-execution adoption
rules](../development.md#delivery-and-active-execution-adoption): the retained
writer may merge after a qualified independent reviewer approves the exact final
HEAD and required CI passes; self-review is insufficient and rules/checks cannot
be bypassed. Explicit ready-only, report and draft ceilings remain binding. The
stable check is `Heartbeat synthetic baseline`; the owner must configure
Heartbeat Phalanx `ready_checks` before merging. This register does not amend
active executions. An open green PR does not establish check-in or private-run
authority.

Dispatch remaining IDs with the dependencies and blocked conditions above; do
not redispatch CONTACTS-001 through 004 as unimplemented connectors.
Access-gate investigations and synthetic implementation do not grant account
access. Captain should retain blocked items explicitly rather than treating
missing credentials/devices or nonexistent APIs as completed work.
