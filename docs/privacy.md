# Heartbeat privacy and local-data policy

## Agent-app artifact stores

Agent-app artifact stores include any app-managed storage for artifacts, uploads
or attachments, such as the GitHub Copilot app Library.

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
| Publication and authority | Keep records/configuration out of Git, PRs, CI, agent-app artifact stores, ordinary replies and public logs; report counts, not private names/IDs/records. An explicit inline JSON/copy-and-save request covers the necessary selected metadata transfer through agent tool history; do not request redundant approval. Approved private processing is limited to the exact inputs and outputs disclosed for that run; no publication, source mutation, sending, schedules, implicit setup or unrelated access. |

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
content in saved outputs, or authorize a schedule. If the owner does not
directly approve the exact proposal, do not use that operation.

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
PRs, CI and agent-app artifact stores; image bytes stay out of tool history and
replies. Fetch only observed HTTPS Facebook image-CDN URLs without credentials;
never bypass authentication, challenges or rate limits. No face recognition,
biometric inference, embeddings or image matching; photos never establish
interaction or contact identity. Synthetic validation and independent review
precede live asset saving.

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

## Recurring metadata retrieval

Recurring retrieval is not implemented and cannot be enabled by configuration,
scheduling or approval today. A future implementation requires a separately
reviewed change that verifies Windows access restrictions and
backup/cloud-sync exclusion, plus fresh owner authorization for the exact scope.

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
| Account/source scope | The owner's own Google contacts/email, texts, personal Messenger, personal WhatsApp and personal GroupMe (added 2026-12-19) are permitted categories. Select the exact account privately; each source needs separate owner approval before its first collection. Categories establish no callable route or permission to inspect an account/device/browser. |
| Metadata permissions | Timestamps, sender/recipient identities, thread membership and counts only. Stable source/account/record IDs, roles and coverage/provenance may support that metadata, not expand it into content. Use minimum read-only provider permissions for a reviewed route; broad scope availability is not permission to read more fields. |
| Excluded content | No message bodies, snippets, subjects, attachments, thread titles, notes, prayer content or raw vendor payloads. Google contact identities are not permission to read notes or other profile fields. Raw exports (including Without Media) and curated notes/content workflows need separately approved content boundaries, even for transient processing. Transient local GroupMe export parsing: owner-approved 2026-12-19. |
| Processing/storage | On this computer only, outside Git worktrees and cloud-synced folders, restricted to the Windows user. All requests, configuration, exports/handoffs, metadata stores, logs, manifests, cursors/checkpoints, summaries and generated Heartbeat report/graph files share this boundary. |
| ACL/encryption | Verify effective Windows access restrictions before storing real data; fail closed if unverified. POSIX modes, `.gitignore`, a path name or a request's assertion are not verification. Disk encryption is recommended, not required (owner decision 2026-12-19); its state is only recorded. |
| Retention/deletion | Retain metadata for 12 months, then delete it; explicit local deletion must also be available. Apply deletion to inputs, normalized records, provenance, manifests/history, checkpoints/cursors, temporary files and derived report/graph files, not only visible events. No indefinite identifier cache or automatic restoration. |
| Backups | No automatic backups, cloud sync or remote copies. Do not assume backup exclusions from `.gitignore`; verify the chosen location is excluded from backup/sync software before use. |
| Run authority | Manual retrieval needs explicit owner approval for EACH run, including replay/resume or changed bounds. No sending, source writes, credential acquisition or implicit pairing/installation/setup. |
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

Selected-Sheet triage's optional owner-entered Christian status is special-category
personal data. Never infer, suggest or default it, including with AI. Only the
owner can apply the checkbox, including to people they explicitly select.
Keep it only in the private Sheet, local snapshot, triage drafts and explicit
private Sheet handoff; exclude it from other views, decision transfers, ordinary
exports and shared outputs. Uncheck to leave a contact unmarked, apply and verify
the `false` checkbox value, then remove older local copies or drafts no longer needed.

The [SQLite readiness matrix](spec/contacts-source-operations.md#sqlite-store-maintenance)
is read-only and never enables a private importer. Effective ACLs and backup/sync
exclusions remain unverified. Retention and
purge rehearsal is synthetic only; approval never makes unverified protection acceptable.

Use synthetic data for development, CI, review and examples. Labeling real data
`synthetic` is forbidden. The handoff schema's broader synthetic display/title
fields are NOT the approved real-data field set. Never use remote AI to inspect
or normalize real exports. **Ignored `.private/contacts/` is synthetic-only, not
approved real-data storage**; never force-add private paths or copy another
checkout's data.

A future private-import first run must name the exact account/source, read-only
route/fields, approved machine/location, ACL and backup verification
evidence, interval and owner run approval, kept only in approved private storage.
If any evidence is expired, missing or unverifiable, stop before acquisition.
This is a run gate, not a renewed policy questionnaire.

## Protected native Meta run

The owner approved transient parsing of native Instagram and Messenger exports and GroupMe
metadata by
`contacts:native-meta-run` only, under its [contract](spec/contacts-sources.md#protected-native-meta-run):
live-verified Windows ACL and Git/sync exclusion before any read,
pinned archives, six metadata fields, 12-month expiry and exact purge; disk encryption is only recorded. Every other private
entry point still stops.

## Missing data is not zero

Every desired source is explicit, including unavailable ones with
`requires_setup` or `unsupported` and a reason. Missing files, auth gaps,
partial exports and exhausted cursors are not evidence of empty history; only a
verified empty page with declared complete coverage is. Observed counts are
lower bounds under incomplete coverage; never infer neglect, beliefs, household
membership or meaningful connections from message volume or group membership.