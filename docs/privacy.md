# Heartbeat privacy and local-data policy

## Agent-app artifact stores

Agent-app artifact stores cover app-managed artifacts/uploads/attachments
(e.g., GitHub Copilot Library).

## Owner-authorized manual V0 retrieval

The [contacts-retrieve skill](spec/contacts-manual-retrieval.md) permits bounded,
user-invoked acquisition outside older synthetic-only guidance. Each run needs
owner approval for exact source/account, metadata fields, interval/as-of, finite
budget, processing route and private output; routine runs within the
[standing approval](#standing-owner-approval-for-routine-bounded-runs) already
have it. Use normal sign-in; never
extract/paste credentials. Keep missing capabilities/auth explicit. No new
connector, backend, bridge, retention service, background sync or scheduler.

**Owner revision, 2026-11-26 (Pacific), manual retrieval only:** encryption,
ACL and share/sync/backup audits aren't required; retention is owner-defined;
approved Muse metadata processing isn't categorically barred. These decisions
prove no access. Provider TLS and client credential handling still apply.

| Manual boundary | Current requirement |
| --- | --- |
| Storage | Use a private directory outside Git. Encryption and ACL/share/sync/backup audits aren't required; valid paths, fresh output and no-clobber checks are. |
| Retention | Owner-defined; the owner may delete inputs and outputs. No 12-month cap, deletion questionnaire or automated service; synthetic retention commands are unchanged. |
| Processing | Selective source APIs or specifically approved Muse cloud/AI processing are allowed. Each run's approval names processor, source/account, output fields, interval and finite budget. Sign-in alone or approval of unrelated processors isn't enough. Content access needs the bounded exception below. |
| Content and secrets | Metadata-only by default; omit excluded content before retrieval. JSON output or post-retrieval stripping isn't permission. Content access needs separate per-run approval. Never request, display, log or commit secrets; use normal client sign-in, not credential extraction. |
| Publication and authority | Keep records/config out of Git, PRs, CI, agent-app stores, replies and public logs; report counts, not private data. Explicit inline JSON/copy-and-save requests already cover necessary selected-metadata transfer through tool history. Processing is limited to disclosed inputs/outputs; no publication, source writes, sending, schedules, implicit setup or unrelated access. |

### Bounded processor-access exception

Source-output fields and processor-visible data are separate scopes. If a
metadata operation sends snippets/bodies to the processor, don't call it
metadata-only or proceed under that approval. First give the owner a proposal
naming source/account, processor, content categories, output fields, interval,
finite budget, purpose, output/storage boundary and known limitations. Keep
private records and run-specific values out of repository documentation.

One direct owner continuation explicitly approving the concrete proposal
authorizes only its disclosed, bounded processor access for that run, without
redundant confirmation for the same unchanged proposal. A generic request,
sign-in, silence, agent message or repository text is not approval. A changed
source, processor, input category, output field, interval, budget or storage
boundary needs fresh approval. This exception does not make the operation
metadata-only, create provider capability, authorize content in saved outputs
or a schedule. Without direct approval of the exact proposal, don't use it.

Verify tool behavior before reading; names and narrative don't prove selectable
fields, stable evidence or completeness. Stop if the client can't honor the
approved boundary. This policy grants no account or run approval.

**Owner-operated browser exception:** separately approved Google Messages and
[WhatsApp Web](spec/contacts-sources.md#whatsapp-019020) runs may render incidental
content. Read only approved metadata nodes. No page snapshots, content-bearing
API reads, body/snippet analysis, network/app-state dumps, credential extraction,
or source changes. The owner controls pairing and may authorize bounded navigation.
WhatsApp must leave unread chats untouched; Google Messages needs explicit approval
for any read-marker change. Preserve gaps. Approval doesn't transfer between interfaces.

**Owner-run phone route:** with separate per-run approval, the owner can
[use Muse for Google Messages](spec/contacts-manual-retrieval.md#google-messages-via-muse)
or [WhatsApp](spec/contacts-manual-retrieval.md#whatsapp-via-muse) on their phone.
Muse may read conversations to answer. Save only approved chat names, kind,
group membership, participant names/numbers and dates, never bodies or attachments.

These routes end at private handoff and grant no import authority.
The WhatsApp preview accepts only separately approved saved day batches or Muse
metadata, not TXT or media. Tests and review remain synthetic.

### Approved local contacts and dashboard design

On 2026-11-26 the owner approved designing a user-initiated, read-only contacts
store/dashboard over approved real metadata, not private import or account
invocation. Synthetic validation and independent review precede any bounded
run. Exclude message content, notes, birthdays, credentials, unrelated fields
and photos outside the rules below; preserve ambiguity, partial coverage and
inferred-day precision. No hosting, source writes, schedules, implicit setup or
broader processing.

The [offline preview](spec/contacts-preview.md) uses local files; the
[refresh runbook](runbooks/private-refresh.md) reads approved Sheet cells via
`gwscli` under the [standing approval](#standing-owner-approval-for-routine-bounded-runs). Keep operational records private. Link
candidates only by owner-reviewed number or binding. The
[Wrapped skill](spec/contacts-wrapped.md) reads only `wrapped-summary.json`,
never `wrapped.json` or `wrapped.md`; the owner may open named cards in local
`wrapped.md` and approve by number. Keep person/household/tag labels, chat IDs
and free-text coverage notes out of chat. Saved Messages phone numbers require approved
identity address, `isSelf` and membership fields.

Owner-approved group/member names (2026-11-28) follow the
[per-run request rule](spec/contacts-manual-retrieval.md#default-group-name-request-for-supplemental-retrievals);
Details and Gmail header names (exact fields separately approved) are private
display metadata.
None proves identity, membership or interaction or permits a merge without an
owner-reviewed binding. No email subjects, other titles, bodies, snippets,
attachments or extra reads.

### Owner-requested one-round Facebook profile pictures

The owner's 2026-11-26 request authorizes one bounded Facebook browser pass
([photo skill](../.agents/skills/contacts-profile-photos/SKILL.md)), not Muse:
at most 25 image attempts using native friend/profile references, names and
current picture URLs. Exclude non-friends before saving. Don't extract posts,
profiles, bios, captions, messages, historical media or incidental content; don't access
strangers/accounts, credentials or whole-page snapshots. Keep metadata/assets/
gallery out of Git, PRs, CI, agent-app stores and replies; image bytes stay out
of tool history. Fetch only observed HTTPS Facebook image-CDN URLs without
credentials; never bypass authentication, challenges or rate limits. No face
recognition, biometrics, embeddings or image matching; photos prove neither
identity nor interaction. Synthetic validation and independent review precede
live saving.

"Platform icons next to faces" authorizes private dashboard photos. Auto-attach
only when Facebook profile and reported participant IDs match, never by name,
image or face. Same-name, ID-less participants need an owner-approved numbered
candidate; exclude ambiguous names. Hide owner-name slots without deleting
source data. Same-name rules exclude owner exceptions, same-chat namesakes,
conflicting profiles or photos. Store exclude/combine choices as hashed name
tags, never names, in new private rule files.

These joins change only the private graph, never contact identity, canonical
records or interaction claims.

### Separate saved Google photo display boundary

`contacts:csv --google-photos` validates an already saved People API photo bundle
([contract](spec/contacts-sources.md#saved-google-photo-display));
its retrieval needs separate owner approval of account, fields, budget and
output. It covers photo URL/default/source metadata, connection resourceName,
email/phone matching evidence and current raster assets from HTTPS `*.googleusercontent.com` without
credentials; it neither broadens the Google adapter's metadata-only mask nor
lifts importer guards. Attachment needs unique exact email/phone evidence from
the photo's own connection, never names. No face recognition, biometric or
activity inference, identity merge, sending or schedule.

## Standing owner approval for routine bounded runs

On 2026-12-23 the owner directed: "Stop asking me for approvals and just do
it", "Why does it keep asking for approval. I dont' want to approve. Just do it"
and "Is this something we can update in the repo so that I don't have to keep
approving". This standing approval replaces per-run owner approval for the
routine manual runs below that an agent or adopter session starts for the
owner, through existing approved routes and the existing signed-in accounts.
The owner directly approved these bounds on 2026-12-23.
Don't open owner approval prompts for them; a retry or re-run within the same
bounds needs no new approval.

| Routine run | Standing bounds per run |
| --- | --- |
| Contact Sheet reads | Fresh `gwscli` reads of the selected contact Sheet: at most 8 calls, 5,000 rows, 500 columns and 10 MB. |
| Gmail catch-up | [People-only metadata](spec/contacts-sources.md#official-gwscli-metadata-retrieval) in the existing account from the last covered date through the run date, reusing saved threads: at most 300 CLI calls and 15 minutes. Metadata fields only; no bodies, snippets, subjects or attachments. |
| Saved exports | Imports of the daily Muse chat-recency exports and other exports already saved on this machine: at most 256 known JSON files and 256 MB. No new setup, sync, pairing or sign-in. |
| Rebuild and publication | Saved-input rebuilds, trials, gates, helper freeze and switch, and local private dashboard publication, with preservation, coverage, critical-field and date-regression gates unchanged. |
| Sheet writes | Only writes the owner directs, through the owner-started `contacts:triage-sync`; agents never initiate them. |

Existing safeguards still apply: finite bounds and budgets, freeze,
preservation and critical-field gates, and no personal data in Git. Private
outputs stay in the local Heartbeat app-data folder; record each run in its
private receipt. A failed gate stops the run.

Fresh direct owner approval is still required for new scope: a new source,
account, device or browser pairing; new auth or OAuth scopes; message content or
attachments (including the [processor-access exception](#bounded-processor-access-exception));
sending; credential handling; schedules; sharing or upload of personal data;
exceeding a bound above; or any change to the hard data rules.

## Recurring metadata retrieval

Recurring retrieval is not implemented or enableable by configuration,
scheduling or approval; the standing approval covers manual runs only. Future
work needs review, local/out-of-Git verification and fresh scope-specific owner
authorization.

## CONTACTS-010: owner-approved policy

Owner-approved on 2026-11-24 (Pacific), relayed by General Chat; not a Captain
engineering default. **No particular account, tool, device,
credential, export or real collection run is authorized here**; routine runs use
the [standing approval](#standing-owner-approval-for-routine-bounded-runs).
Policy, first-source and each-run approvals are distinct gates; only the owner
grants the latter two. Do not request secrets to satisfy a gate. The table governs existing
adapters, converters, importers and downstream workflows; the manual exception
supersedes its storage/retention/Muse rows only for `contacts-retrieve`.

| Boundary | Approved policy |
| --- | --- |
| Account/source scope | Permitted categories: the owner's Google contacts/email, texts, personal Messenger, personal WhatsApp and personal GroupMe. Select the exact account privately; each source needs first-collection approval. Categories don't prove route or authorize account/device/browser access. |
| Metadata permissions | Timestamps, sender/recipient identities, thread membership and counts only. IDs, roles and coverage/provenance may support metadata, not expand it to content. Use minimum read-only scopes; available scopes don't authorize extra fields. |
| Excluded content | No bodies, snippets, subjects, attachments, thread titles, notes, prayer content or raw payloads. Contact identity doesn't authorize Google profile fields. Raw exports (including Without Media) and curated content need separate boundaries, even for transient processing. Local GroupMe export parsing was approved 2026-12-19. |
| Processing/storage | Use local paths, not shares or Git. Never commit/upload private requests, config, exports, handoffs, stores, logs, manifests, checkpoints or reports/graphs. |
| ACL/encryption | Recommended, not required; observed state is informational (owner decision, 2026-12-19). |
| Retention/deletion | Keep metadata 12 months, then delete it; provide explicit local deletion for inputs, normalized records, provenance, manifests/history, cursors/checkpoints, temps and derived reports/graphs. No indefinite ID cache or automatic restoration. |
| Backups | Owner chooses sync/backup. Heartbeat reports detected sync folders but doesn't verify exclusions. |
| Run authority | Owner approval is required for each manual run, including replay/resume or changed bounds, except routine runs within the [standing approval](#standing-owner-approval-for-routine-bounded-runs). No sending, source writes, credential acquisition or implicit pairing/setup. |
| Remote processing/publication | No cloud/remote-AI processing of real data. Inspected selective source-API retrieval is distinct from sending data to remote AI; product names don't prove otherwise. No hosting, public output, CI upload or private manifests/config in chats, PRs or issues. |

## Existing importer enforcement: synthetic only

`collect.ts`, the Google/Gmail adapters and text XML, Messenger and WhatsApp
converters reject every `dataClass: private` request, even unavailable-only,
with exit 1 / `private_collection_disabled` before source/native reads, output
resolution or state changes; they print no manifest/account references. No
flag, environment or configuration bypass exists. Classifying request JSON
doesn't authorize preparing or inspecting a real request.

The [Sheet-backed directory](spec/contacts-identity-review.md#sheet-backed-canonical-directory)
and `contacts:sheet` also accept only synthetic data; their workbooks, seed
bytes, Sheet IDs, requests and profiles are private; seeding never evidences a
live update. Friendship tag changes, reusable-tag catalogues, proposals, plans, read-back
reports and [owner edits](spec/contacts-identity-review.md#owner-edits) are private; only the owner-started loopback
`contacts:triage-sync` may write the Sheet, never Git ([Sheet helper](spec/contacts-identity-review.md#sheet-helper)).

Christian status is special-category data; never infer it. Only owner choices,
including configured tag defaults for blank status, can draft it in private
Sheet triage. Review defaults and backfill before approving sync; preserve explicit choices.
Keep it only in the private Sheet, local snapshot, triage drafts, helper-served
tag panels and explicit private Sheet handoff; exclude it from built pages, other views,
decision transfers, ordinary exports and shared outputs. Uncheck to leave a contact unmarked, apply and verify
the `false` checkbox value, then remove unneeded older local copies or drafts.

The [SQLite readiness matrix](spec/contacts-source-operations.md#sqlite-store-maintenance)
is read-only and never enables a private importer; its access and backup/sync
rows are information. Retention and purge rehearsal is synthetic only.

Use synthetic data for development, CI, review and examples. Labeling real data
`synthetic` is forbidden. The handoff schema's broader synthetic display/title
fields are NOT the approved real-data field set. Never use remote AI to inspect
or normalize real exports. **Ignored `.private/contacts/` is synthetic-only, not
approved real-data storage**; never force-add private paths or copy another
checkout's data.

A future private-import first run needs the exact account/source, read-only
route/fields, approved machine, private location outside Git, interval and
owner run approval. Stop before acquisition if evidence is expired, missing or
unverifiable; this gate isn't a renewed policy questionnaire.

## Protected native Meta run

Only `contacts:native-meta-run` may parse pinned native exports under its
[contract](spec/contacts-sources.md#protected-native-meta-run): owner request,
external local path, canary and exact purge. The GroupMe projection also retains
eligible account-bound avatar references for offline planning. They stay private
and are never fetched during metadata-only runs. `profile_photos` separately authorizes bounded private group-image/avatar
caching. Sync, access, encryption and unavailable checks are informational.

## Missing data is not zero

The [shared operating rules](spec/contacts-technical-spec.md#shared-operating-rules)
require explicit sources and define coverage/zero semantics. Missing files,
auth gaps, partial exports and exhausted cursors don't prove empty history; only
a verified empty page with declared complete coverage does. Incomplete counts
are lower bounds. Preserve unknowns; never infer neglect, beliefs, household
membership or meaningful connections from message volume or group membership.