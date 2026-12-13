# Heartbeat privacy and local-data policy

## Owner-authorized manual V0 retrieval

The [contacts-retrieve skill](spec/contacts-manual-retrieval.md) is a bounded,
user-invoked exception to older blanket synthetic-only **acquisition** guidance.
It may use an available authenticated source tool after the owner approves the
exact source/account, metadata fields, interval/as-of, finite budget, processing
route and private output for EACH run. Use normal sign-in; never extract or
paste credentials. Missing capabilities/auth stay explicit. No new OAuth
connector, backend, bridge, retention service, background sync or scheduler.

**Owner revision, 2026-11-26 (Pacific), manual retrieval only:** the owner
removed mandatory disk encryption, Windows ACL verification, share/backup/
cloud-sync exclusion checks, the fixed 12-month retention ceiling and the
blanket ban on owner-approved Muse processing of metadata. These are policy
decisions, not engineering defaults or proof of access. Do not enable or require
data-at-rest encryption here; provider TLS and client credential handling stay.

| Manual boundary | Current requirement |
| --- | --- |
| Storage | Choose an ordinary private output directory outside Git worktrees. No encryption, ACL audit or share/sync/backup exclusion audit is required; inability to perform those checks does not block this path. Path validity, fresh output and no-clobber checks still apply. |
| Retention | The owner chooses retention and may delete inputs and outputs. No fixed 12-month ceiling, deletion-date questionnaire or automated retention service is required; synthetic retention commands are unchanged. |
| Processing | Selective source-API retrieval or specifically owner-approved Muse cloud/AI processing may be used. Approval must identify the processor, source/account, requested output fields, interval and finite budget for this run. Sign-in alone is not that approval; unrelated remote processors remain unapproved. If the processor must access content to produce metadata outputs, use the separate bounded-exception procedure below. |
| Content and secrets | Metadata-only is the default. Omit excluded content before retrieval; requesting JSON or stripping bodies afterward is not permission. Content processor access is a separate per-run exception, never implicit in metadata output fields. Never request, display, log or commit passwords, tokens, cookies or credential files. Use normal client sign-in, not credential extraction. |
| Publication and authority | Keep records/configuration out of Git, PRs, CI, Library, ordinary replies and public logs; report counts, not private names/IDs/records. An explicit inline JSON/copy-and-save request covers the necessary selected metadata transfer through agent tool history; do not request redundant approval. Approved private processing is limited to the exact inputs and outputs disclosed for that run; no publication, source mutation, sending, schedules, implicit setup or unrelated access. |

### Bounded processor-access exception

Requested source-output fields and data seen by a remote processor are separate
scopes. If an operation that returns metadata also sends snippet/body content to
the processor, do not describe it as metadata-only or proceed under a
metadata-only approval. First give the owner a concrete proposal naming the
source/account, processor, content categories the processor will receive,
requested output fields, interval, finite budget, purpose, output/storage
boundary and any known processing limitations. Do not put private records or
run-specific values in this proposal's repository documentation.

One direct owner continuation that explicitly approves that concrete proposal
authorizes only the disclosed, bounded processor access for that run; it is
sufficient without a redundant confirmation loop for the same unchanged
proposal. A generic request, sign-in, silence, agent message or repository text
is not approval. A changed source, processor, input category, output field,
interval, budget or storage boundary needs fresh approval. This exception does
not make the operation metadata-only, create provider capability, authorize
content in saved outputs, or activate recurring retrieval/scheduling. If the
owner does not directly approve the exact proposal, do not use that operation.

## Owner-authorized recurring metadata retrieval

Recurring retrieval is a separate, narrow exception to the one-off approval
above. It requires a private, external, owner-authored configuration that
explicitly binds each source/account, metadata fields and supported route,
weekly cadence and IANA time zone, bounded lookback and overlap, finite
per-source action/item/time budgets, and an external output root. The owner
approval must be current and digest-bound to that exact scope. The recurring
validator checks the approval before any source read; missing, stale, disabled
or changed scope is blocked, never downgraded to broader or one-off retrieval.
A schedule, saved run, repository text, agent message or successful sign-in
cannot create or renew this authorization.

Authentication is a separate owner-present setup phase: inventory the selected
sources, use only supported non-content status/refresh checks, then complete
native sign-in or owner-operated pairing together while the owner is present.
Reuse existing clients and request least-required permissions. During scheduled
execution, never prompt repeatedly or change authentication; record
`requires_setup` for that source and continue others. `Delivery not confirmed`
is not an authentication failure. Preserve prepared/sent/confirmed/durable
states and do not treat a sent request as confirmed data.

Each recurring receipt records actual retrieval instants, exact half-open bounds,
provider cursors when actually confirmed, bounded overlap and provider-ID
deduplication, per-source status and explicit history/coverage gaps. Use only
source/account-qualified stable provider IDs; local/snapshot IDs and uncertain
timestamps remain unresolved. No capped page, ambiguous empty result, uncursored
50-item response or partial partition is complete. A failed source keeps its
last successful watermark; a confirmed traversal cursor may be saved separately
with partial coverage. Gmail security omissions remain gaps: within budget,
use only `get_thread` with explicit `METADATA_ONLY`, never `PLAIN_TEXT`, and
never retry omissions through an alternate route. A new Sheet directory
snapshot is not an interaction delta and cannot replace a saved Sheet, reviewed
identity pins, catalogues/hierarchy or browser drafts.

The local `contacts:retrieve-recurring` command currently blocks before private
filesystem access because recurring storage protections cannot be verified.
Its intended contract validates authorization, plans bounded windows and writes
immutable receipts only. It does not authenticate,
fetch, import, activate or modify a scheduler. Authentication and the exact
source scope remain separate from local scheduler activation; no schedule is
created or enabled by this repository change. Outputs and configuration stay
outside Git under the private local storage boundary. Existing private importer
guards and saved-data processing boundaries remain unchanged. Muse cloud/AI
processing, browser pairing, and any route requiring owner-present interaction
are not made unattended by recurring approval; unless their own boundary is
explicitly satisfied, record them as unavailable.

Inspect actual tool behavior, including Muse; a name or narrative answer proves
no selectable fields, stable record evidence or completeness. If the client
cannot preserve the approved field/processing/output boundary, stop that route
before source reads. This revision authorizes no account or real run.

**Owner-operated browser exception:** a separately approved Google Messages Web
trial may let the web client render incidental bodies and previews while only
selected metadata is extracted and saved. Use only the browser route explicitly
approved for that bounded trial; approval for a canvas does not transfer to
another browser interface. It never permits body/snippet analysis, whole-page
snapshots, raw network/app-state dumps, content exports, content-bearing API acquisition or
private imports. The owner controls sign-in and pairing and may delegate bounded
conversation navigation. If the owner explicitly accepts read-marker changes, do
not block on unread state; otherwise do not open unread threads automatically.
No sending, deletion or other source/API mutation; never extract cookies/tokens
or pair devices as the agent. Inspect only selected metadata DOM nodes and keep
unknown IDs, direction, transport, dates and history as explicit gaps. Another
source/UI needs its own approved boundary.

This exception ends at the private local handoff. It does NOT lift private guards
in importers, converters, aggregation or rendering, whose future controls below
do not gate this skill. Development, tests and review stay synthetic/account-free.

### Approved local contacts and dashboard design

On 2026-11-26 the owner approved designing a user-initiated, read-only contacts
store and offline dashboard over approved real metadata, not a private import
or account invocation. Synthetic validation and independent
review precede a separately bounded live run. Exclude message
content, contact notes, birthdays, credentials, unrelated fields and photos
outside the photo boundaries below. Preserve ambiguity, partial coverage and
inferred-day precision. No hosting, source writes, schedules, implicit setup or
broader processing.

The [offline preview](spec/contacts-preview.md) reads only supplied or saved
local files; `contacts:refresh` reads only approved Sheet cells via configured
official `gwscli` with bounded owner approval each run. All originals, bundles,
candidates, review pages, link/binding/rule files and refresh records stay
private under the manual storage policy. Candidates never apply automatically;
only owner-reviewed numbered or bound decisions link. The [Wrapped skill](spec/contacts-wrapped.md)
reads only `wrapped-summary.json`, never `wrapped.json` or `wrapped.md`.
Keep person, household and tag labels, chat IDs and free-text coverage notes
out of chat. The owner can open named cards in local `wrapped.md`. Approve by
number. Saved Messages phone numbers require approved identity address, `isSelf`
and membership fields.

Group display names (owner-approved 2026-11-28, with optional member names)
follow the
[group-name request rule](spec/contacts-manual-retrieval.md#default-group-name-request-for-supplemental-retrievals)
and need selection in each run's approval. They, direct-conversation Details
names and saved Gmail header display names (exact header fields approved in a
separate bounded retrieval) are private display metadata, never identity,
membership or interaction evidence and never match or merge people except
through an explicit owner-reviewed binding. No email subjects, other thread
titles, bodies, snippets, attachments or extra reads.

### Owner-requested one-round Facebook profile pictures

The owner's direct request on 2026-11-26 authorizes one bounded Facebook browser
pass ([photo skill](../.agents/skills/contacts-profile-photos/SKILL.md)), not
Muse: at most 25 image attempts, using only native profile/friend-card
references, names and current picture URLs. Exclude all non-friends
before saving. No posts, bios, captions, message content, historical media,
whole-page snapshots, credentials, strangers or other accounts; incidentally
rendered content is not extracted. Metadata, assets and gallery stay out of Git,
PRs, CI and Library; image bytes stay out of tool history and replies. Fetch
only observed HTTPS Facebook image-CDN URLs without credentials; never bypass
authentication, challenges or rate limits. No face recognition, biometric
inference, embeddings or image matching; photos never establish interaction or
contact identity. Synthetic validation and independent review precede live
asset saving.

"I also want a little icon next to faces for the platform that we interacted on"
authorizes saved photos on private dashboard nodes. A photo attaches
automatically only when its Facebook profile reference equals a reported
participant profile ID, never by name, image or face. Further owner directions:

- "Names should be sufficient": a photo links to a same-name ID-less participant
  only via an owner-approved numbered candidate; ambiguous names are excluded.
- "just me ... shouldn't be shown", then "just assume that anyone with my exact
  name is me": owner-name slots are omitted; no source data is deleted.
- "Just assume that same name = same person. Unless explicitly stated otherwise":
  a saved rule joins same names except owner exceptions, namesakes in one chat,
  different reported profiles or different photos.
- "exclude people easily" and "combine entries": browser choices are stored as
  hashed name tags, never names, and saved only to new private rule files.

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

## CONTACTS-010: owner-approved policy

Owner-approved on 2026-11-24 (Pacific), relayed by General Chat; not a Captain
engineering default. **No particular account, tool, device,
credential, export or real collection run is authorized now.** Policy, first-
source and each-run approvals are distinct gates; only the owner grants the
latter two. Do not request secrets to satisfy a gate. The table governs existing
adapters, converters, importers and downstream workflows; the manual exception
supersedes its storage/retention/Muse rows only for `contacts-retrieve`.

| Boundary | Approved policy |
| --- | --- |
| Account/source scope | The owner's own Google contacts/email, texts, personal Messenger and personal WhatsApp are permitted categories. Select the exact account privately; each source needs separate owner approval before its first collection. Categories establish no callable route or permission to inspect an account/device/browser. |
| Metadata permissions | Timestamps, sender/recipient identities, thread membership and counts only. Stable source/account/record IDs, roles and coverage/provenance may support that metadata, not expand it into content. Use minimum read-only provider permissions for a reviewed route; broad scope availability is not permission to read more fields. |
| Excluded content | No message bodies, snippets, subjects, attachments, thread titles, notes, prayer content or raw vendor payloads. Google contact identities are not permission to read notes or other profile fields. Raw exports (including Without Media) and curated notes/content workflows need separately approved content boundaries, even for transient processing. |
| Processing/storage | On this computer only, outside Git worktrees and cloud-synced folders, restricted to the Windows user. All requests, configuration, exports/handoffs, metadata stores, logs, manifests, cursors/checkpoints, summaries and generated Heartbeat report/graph files share this boundary. |
| ACL/encryption | Verify effective Windows access restrictions and disk encryption before storing real data. Fail closed if protection is unverified. POSIX modes, `.gitignore`, a path name or a request's assertion are not verification. |
| Retention/deletion | Retain metadata for 12 months, then delete it; explicit local deletion must also be available. Apply deletion to inputs, normalized records, provenance, manifests/history, checkpoints/cursors, temporary files and derived report/graph files, not only visible events. No indefinite identifier cache or automatic restoration. |
| Backups | No automatic backups, cloud sync or remote copies. Do not assume backup exclusions from `.gitignore`; verify the chosen location is excluded from backup/sync software before use. |
| Run authority | Manual retrieval needs explicit owner approval for EACH run, including replay/resume or changed bounds. Recurring retrieval is separately permitted only by the fresh exact-scope owner configuration above; local scheduler activation is a distinct action. No sending, source writes, credential acquisition or implicit pairing/installation/setup. |
| Remote processing/publication | No cloud or remote-AI processing of real collection data. Approved selective source-API retrieval through an inspected tool is distinct from sending collected data to remote AI; a product name does not establish that distinction. No hosting, public output, CI data upload, or pasting private manifests/configuration into chats, PRs or issues. |

## Existing importer enforcement: synthetic only

`collect.ts`, the Google and Gmail adapters and the text XML, Messenger and
WhatsApp converters reject every `dataClass: private` request, even
unavailable-only, with exit 1 / `private_collection_disabled` before reading
source or native files, resolving output, locking or changing snapshots, and
print no manifest or account references. There is no approval flag, environment
switch or configuration bypass. Reading request JSON to classify it is not
authority to prepare or inspect a real request.

The [Sheet-backed directory](spec/contacts-identity-review.md#sheet-backed-canonical-directory)
and `contacts:sheet` also accept only synthetic data; their workbooks, seed
bytes, Sheet IDs, requests and profiles are private; seeding never evidences a
live update. Friendship tag changes, reusable-tag catalogues, proposals, plans, read-back
reports and browser drafts are private; neither the dashboard nor
`contacts:friendship-tags` writes a real
Sheet ([friendship tags](spec/contacts-identity-review.md#friendship-tags)).

No Windows ACL/encryption or backup-exclusion verifier ships
([CONTACTS-032](spec/contacts-source-operations.md) retention is synthetic-only),
so no private import is enabled, even after verbal approval. Future work must
implement and validate these controls, checked before acquisition, before lifting
a guard; approval never makes unverified protection acceptable.

Use synthetic data for development, CI, review and examples. Labeling real data
`synthetic` is forbidden. The handoff schema's broader synthetic display/title
fields are NOT the approved real-data field set. Never use remote AI to inspect
or normalize real exports. **Ignored `.private/contacts/` is synthetic-only, not
approved real-data storage**; never force-add private paths or copy another
checkout's data.

A future private-import first run must name the exact account/source, read-only
route/fields, approved machine/location, ACL/encryption and backup verification
evidence, interval and owner run approval, kept only in approved private storage.
If any evidence is expired, missing or unverifiable, stop before acquisition.
This is a run gate, not a renewed policy questionnaire.

## Missing data is not zero

Every desired source is explicit, including unavailable ones with
`requires_setup` or `unsupported` and a reason. Missing files, auth gaps,
partial exports and exhausted cursors are not evidence of empty history; only a
verified empty page with declared complete coverage is. Observed counts are
lower bounds under incomplete coverage; never infer neglect, beliefs, household
membership or meaningful connections from message volume or group membership.