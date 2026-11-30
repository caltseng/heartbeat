# Heartbeat source retrieval plan

Public-documentation and credential-free client investigation: 2026-11-26.
This plan distinguishes documented APIs, inspected client schemas, synthetic
checks and separately approved live evidence; none implies the next.
It grants no source setup, account access or private-run approval. The
[privacy policy](../privacy.md), [manual handoff contract](contacts-manual-retrieval.md)
and [retrieval skill](../../.github/skills/contacts-retrieve/SKILL.md) govern runs.
Private importer, converter, aggregation and graph guards remain unchanged.

Keep this plan at most 4,000 words: source feasibility, route decisions,
blockers and trial gates belong here. Put preview flags, schemas and UI behavior
in the [offline preview contract](contacts-preview.md), not another implementation
specification in this plan. Update existing decisions when evidence changes;
do not append a per-PR diary or private operational history.

## Approach and iteration order

Investigate sources independently; one unavailable source must not stop another
supported, approved source. Prefer inspected tools to new backends, bridges or
OAuth implementations. Research and synthetic checks need neither sign-in nor a
private folder. When a route is viable, propose one bounded run with reasonable
defaults rather than repeating settled preference questions.

| Source | Preferred route / remaining limit |
| --- | --- |
| Android texts | Owner-operated Google Messages Web canvas first; native Telephony and libgm are separately reviewed alternatives. |
| Google contacts | Supplied CSV or selected saved People snapshot now; full read-only People API refresh remains future work. |
| Gmail | Inspect official `gwscli` metadata-only support; native Gmail API is the selective candidate. |
| Personal Messenger | Muse conversational metadata route has returned partial JSON, not certified native enumeration. |
| Personal Instagram DMs | Muse is the selected route; the associated response reported not connected. Keep it separate from Messenger. |
| Personal WhatsApp | Investigate metadata-only local export alternatives, not business migration or pairing. |
| GroupMe | Content exclusion, source approval and v1 contract support remain unresolved. |

Keep provider documentation, Muse-reported capabilities, executed schema/dry-run
checks and approved successful acquisition distinct. Public evidence belongs
here; account bindings, approvals, records and operational files stay private.
Keep the active skill and owner walkthrough consistent when routes change.

## Local contacts store and dashboard: selected design

The owner selected a local JSON store, stable Heartbeat person IDs and an offline
dashboard, not Google as the canonical relationship store. Preserve provider IDs
and snapshots separately from curated notes, connections and canonical decisions;
source revisions/deletions cannot erase them. No database server or hosting.
See the [design boundary](../privacy.md#approved-local-contacts-and-dashboard-design).

Build first with the supplied Google CSV and saved Google Messages/Muse metadata.
Future API setup must not delay that proof. Project only selected contact
name/email/phone fields; business labels/company have only the narrow use in
the privacy policy. Do not display, analyze or normalize excluded columns.
Keep originals and generated files private, outside Git, Library and logs.
CSV IDs bind exact export bytes, not stable provider identity; changed exports
need explicit reconciliation, not automatic name/shared-address merging.

One user-initiated read-only pipeline may validate saved inputs and produce the
dashboard. Live People pagination/sync, native deletion reconciliation and a
dashboard refresh action remain future integration. Commit checkpoints only
after all approved pages validate and persist; preserve last-good data on
failure. Contact presence is not activity. Phone/email evidence can suggest
matches, but ambiguous/shared/stale identities stay unresolved. Opaque Messages
conversation IDs do not acquire participant identity merely by importing contacts.
The [preview contract](contacts-preview.md) documents separately owner-selected
display joins and their guards; these do not change canonical identity review.

Source mapping is settled: **Muse retrieves personal Messenger and Instagram;
Google Messages uses its own canvas; contacts use supplied local snapshots.**
Do not duplicate Messages retrieval through Muse or relabel Instagram as
Messenger to fit an enum. Gmail is a separate metadata workstream, not a request
to refresh contacts or repeat Messages capture.

Reuse dedicated local retrieval chats and saved inputs. Give each source one
browser/output owner; coordinate integration separately. Handoffs carry verified
direct owner requests, private file references, gaps and remaining cumulative
budgets, not private records/images. Idle chats are not retrieval; missing relay
provenance is not account-access failure or replaceable by agent permission.

Track canvas access, request submission, confirmed delivery, returned records and
verified persistence separately. A Muse request showed **Delivery not confirmed**
and disappeared after reload; reconcile uncertain submissions before retries.
Do not infer authentication failure or unsupported source access. Until saved
records are verified, say **Muse data not yet retrieved**, not zero messages.
Use source-specific incremental prompts: get a small approved result, request
JSON, inspect provenance, then expand within the same cumulative scope. Do not
resend unchanged requests merely to clean up wording or demand a full collector
contract before the first small result.

Both one-to-one and group chats are required for Messenger/Instagram. Include
group display names in the bounded field proposal; after approval request
`records[].groupName` for groups, null when unavailable. Names are private display
metadata, not identity, membership or direct-interaction evidence. Exclude
one-to-one titles, subjects, bodies, snippets and attachments. A small Messenger
batch verified conversational JSON with both chat kinds, participants, reported
IDs and times, not native corroboration/completeness. Instagram's missing
connection does not block Messenger.

Prefer inline JSON followed by agent-managed local transfer when explicitly
requested; that instruction covers necessary selected metadata in tool history,
not broader disclosure. Use approved local writes and already-downloaded files;
verify persistence instead of requiring repeated Download clicks. Latest sent
chat times establish recency, not counts or direct interaction with every member.

### Current profile pictures

The separately requested one-round Facebook pass uses browser control, not Muse.
Follow the [photo skill](../../.github/skills/contacts-profile-photos/SKILL.md):
native profile/friend-card references, verified friendship, no non-friends.
Name search only discovers candidates. Expand the current picture in its native
viewer and retain the observed photo reference/full-size URL; budget 25 image
attempts. `contacts:photos` saves only observed Facebook-CDN raster assets to a
fresh external private gallery. Missing/failure/partial/unresolved evidence stays
explicit. No image/display-name matching, face analysis, historical media,
profile content, source writes or recurring refresh. Saved-file display/linking
rules are in the [preview contract](contacts-preview.md).

## V0 collection runbook

Every owner-invoked run approves source/account, fields, period, zone, finite
budget, processing route and fresh external output first. Separate source chats
keep signed-in canvases isolated. Report counts, not private names/IDs/records,
in ordinary chats, PRs or Library. No sign-in or prior policy approval replaces
per-run approval.

| Source | Bounded operation / evidence limit |
| --- | --- |
| Contacts | Supply Google CSV or selected saved People connections to `contacts:csv`; identity only. |
| Google Messages | Selected DOM metadata, approved group names/null and optional member names, real history scroller, inferred-day labels; at most three declared conversations for the existing observation profile. |
| Messenger | Muse metadata-only JSON for approved period/fields; exclude saved chats, reconcile pending requests; `contacts:csv --muse` validates partial unverified recency. |
| Instagram | Same selected Muse route once owner-connected; no records inferred from unavailable access. |
| Gmail | Verify official metadata-only operation and normal owner client setup. Prior Gemini-in-Gmail fallback produced partial rows without provider IDs or complete period coverage, not native API proof. |
| Facebook photos | Dedicated bounded photo skill/saver; saved-photo links require their separate private review. |

Then follow the [preview build and link-review commands](contacts-preview.md).
Exit 2 is a persisted partial preview, not failed persistence. Inspect counts,
source coverage, unknown dates, unlinked people and attached-photo evidence
locally. Do not claim complete history from a successful save.

## Google client and authentication evidence

| Client | Verified offline evidence / remaining work |
| --- | --- |
| Official Google `gwscli` | Windows `1.0.6.1026726559` exposes profile, contact search and directory search. Contact search returns names/emails, maximum 30, without phones, provider IDs or paging/sync. It cannot supply the proposed full snapshot. |
| Community `gws` (`googleworkspace/cli`) | Installed 0.22.5 dry runs serialize selective People/Gmail GETs. Login preflight exits 2, `No OAuth client configured`, before browser sign-in. No live API/account access was proved. |

The owner initially selected official Personal mode and clarified that normal
OAuth client creation/download/registration is acceptable: local retrieval need
not build/publish an application. It is not client-file-free login. Documentation
requires **Create Client**, private JSON download and `gwscli auth setup`.
Registration, API enablement and sign-in remain separate owner actions.
Never request pasted tokens/credentials or extract them as a workaround.
Use minimum service scopes, not all-service authorization.

After official search limitations were verified, the owner approved community
`gws` as the future full read-only People transport. Do not silently substitute
clients, sweep search queries and call their union complete, or treat synthetic
adapter support as live proof. Official People is Developer Preview requiring
an enrolled Cloud project; its commands differ from community masks. Official
Gmail/Calendar/Drive availability is not a Heartbeat field/processing approval.
Disable optional official-client telemetry with `GWSCLI_TELEMETRY_ENABLED=0`.

Community dry runs proved People `pageSize=10` plus selective connections and
`nextPageToken`, Gmail list IDs/thread IDs/continuation, and get `format=metadata`
with `From,To,Cc,Bcc,Date` and selected fields. GET/no-body/`dry_run:true` is
forwarding evidence only. The client resolves OAuth configuration before login
and adds identity scopes even with custom scopes; inspect before approving login.

Sources: [pinned community README](https://github.com/googleworkspace/cli/blob/v0.22.5/README.md),
[auth implementation](https://github.com/googleworkspace/cli/blob/v0.22.5/crates/google-workspace-cli/src/auth_commands.rs),
[official guide](https://developers.google.com/workspace/guides/workspace-cli),
[official user guide](https://dl.google.com/workspace-cli/README.md).

## Android texts: SMS/MMS first

### Google Messages Web: current canvas path

The owner selected first-party Messages Web before building a bridge. A separately
bounded approval may allow incidental client rendering, never extraction/analysis
of bodies/snippets, whole-page snapshots or raw network/app state. The owner
controls sign-in/pairing and may delegate bounded navigation. Explicit acceptance
of read-marker effects removes that particular blocker, not sending/deletion or
other source/API mutation prohibitions. No cookie/token extraction.

Select group metadata only after approval: `observedUiMetadata.groupThreads[]`
references distinct declared groups within the three-thread budget, with
`threadUiId`, optional bounded `groupName`/null and optional `memberNames`.
These display-only fields do not verify members, identity or direct interaction;
exclude one-to-one titles, subjects, bodies, snippets and attachments.
Older files remain valid; no generic `ManualRun` permission/field change.

Structural probes found conversation links, display-time markup, `msg-id`/
`data-e2e-message-id`, outgoing and RCS markers. This proves selected DOM
capability, not stable provider IDs, successful sends, direct recipients, exact
timestamps or complete history. Inspect selected metadata nodes only.
Use the configured browser IANA zone; retain partial/off-screen/unknown evidence
and snapshot-local IDs, never cross-run sync keys.

Scrolling the actual message-list container loaded older messages and restored
the viewport anchor: the first rendered set is not a history limit. Locate the
real overflow container, retain it while connected and rediscover replacements.
Cache metadata before/after bounded scrolls, deduplicate snapshot-local IDs,
stop on budget/date boundary/verified no-progress, and keep remaining history
unknown. No-progress alone does not certify complete history.

Preserve original divider/clock labels per conversation and their observed
viewport. Do not reconstruct labels from inferred dates, guess missing dividers
or fabricate midnight events. Owner-approved calendar-day inference uses a fixed
browser-zone as-of and reverse traversal: yearless dates select the latest past
year compatible with date/weekday and the next newer divider. Explicit years,
impossible dates and weekday mismatches constrain inference; record assumptions,
year-verification status, precision and `[local midnight,next local midnight)`.
Today/yesterday/weekday labels use that same fixed date, never a later rebase.
Classify interval membership as inside/disjoint/boundary overlap/unknown;
overlap is not verified in-period activity. Outgoing flags alone do not prove
successful direct sending or per-person "Last messaged".

A fourteen-calendar-day request uses `custom`: browser-zone midnight thirteen
days before today to fixed as-of, fresh capture/output, not a relabeled thirty-day
snapshot. Undated observations remain unresolved. Synthetic routing probes proved
automatic Downloads transfer without Library on this client; verify synthetically
on another client. Process only the named download into approved fresh external
storage, preserve bytes and validate with `contacts:retrieve-save`. Native picker
is a fallback. Never pass records through tool responses/Library absent the
explicit inline/copy-and-save exception. Verify files before claiming persistence.

### Unofficial protocol: aspirational libgm path

`mautrix/gmessages` is a Matrix bridge; `pkg/libgm` implements the underlying
Web protocol, including RCS. This is a lead, not a verified local trial.
Current documented Google-account login extracts cookies and pairs via phone;
that is forbidden by the manual skill. Do not install the bridge, deploy Matrix
or disable credential protections. QR login is reported broken.
Inspected list schemas have cursors/counts but no metadata mask; responses contain
content/media/subjects/previews. The canvas exception does not authorize these
RPC reads. A future reviewed local client must avoid sending/read/typing/update
paths, verify uncertain time/type/sent/role/protocol fields and disclose phone
connectivity/history limits. No backend or hosted service is selected.

Sources: [project](https://github.com/mautrix/gmessages),
[authentication](https://docs.mau.fi/bridges/go/gmessages/authentication.html),
[requests](https://github.com/mautrix/gmessages/blob/main/pkg/libgm/gmproto/client.proto),
[records](https://github.com/mautrix/gmessages/blob/main/pkg/libgm/gmproto/conversations.proto),
[RPC actions](https://github.com/mautrix/gmessages/blob/main/pkg/libgm/gmproto/rpc.proto).

### Selective native Android API alternative

Phone-local `ContentResolver.query` can project SMS IDs/thread/address/date/
date_sent/type/approved SIM fields without body; MMS requires selected columns
and address roles, never subject/parts. Inspect existing exporters for pre-read
selection, bounds, permissions and transfer. Omitting content only after reading
it is insufficient. Verify actual Android/producer versions separately.
Synthetic proof must cover projection, `[start,end)`, bounded traversal, direction,
SMS milliseconds versus MMS seconds, device ID stability, self/SIM and recipient
roles. Ambiguous transport remains unknown/unsupported.

The [SyncTech XML converter](contacts-text-messages.md) is synthetic-only; real
XML may contain content and lacks generally stable IDs. Prefer metadata-only
export; otherwise separately review raw-content handling and device transfer.
No new app, ADB/root/database probing, bridge, pairing, default-app switch or
phone private staging is authorized. Deleted/previous-device/restricted/RCS
history remain gaps; no general supported personal RCS-history API was found.

Sources: [SMS](https://developer.android.com/reference/android/provider/Telephony.TextBasedSmsColumns),
[MMS](https://developer.android.com/reference/android/provider/Telephony.Mms),
[queries](https://developer.android.com/guide/topics/providers/content-provider-basics),
[permission policy](https://support.google.com/googleplay/android-developer/answer/10208820),
[SyncTech fields](https://www.synctech.com.au/sms-backup-restore/fields-in-xml-backup-files/).

## Google contacts

Native candidate: `people.connections.list`, `contacts.readonly`,
`READ_SOURCE_TYPE_CONTACT`, selective metadata/email/phone plus continuation.
Names require the separately approved local-design field scope; the generic
adapter mask does not authorize real names, notes, photos or unrelated fields.
The proposed first API trial is at most ten contacts/one page; expansion needs
approved bounds. Retain provider IDs, continuation and reviewed account/self.
An identity snapshot/revision time is not historical contact/activity evidence.
Test projection, quota/auth/budget failures and paging synthetically; pagination
does not prove history. Missing selective tooling requires separately scoped
setup, not in-skill OAuth or implicit CSV/vCard/Takeout content/ID approval.

Sources: [People API](https://developers.google.com/people/api/rest/v1/people.connections/list),
[Google contract](contacts-google-capability.md).

## Gmail

Use list then get `format=METADATA`, `gmail.metadata`, selected IDs/thread/time
and approved headers (`From,To,Cc,Bcc,Date`; classification headers separately).
Exclude subject/snippet/body/MIME/attachments. Role headers may contain names:
generic metadata retrieval parses addresses locally without retaining names;
the preview's saved-header display-name input needs its separate field approval.
Follow the [email parser/time contract](contacts-email.md), disclose drafts/
spam/trash/aliases/hidden BCC, preserve one event per message ID.

`q` is forbidden with metadata scope. Enumerate within budget and filter locally;
do not broaden OAuth or stop at old-looking pages (sent-time order is unproved).
Concurrent changes, missing headers and budget/history gaps remain partial.
Test exact masks/tokens/half-open filtering/nonzero partial exits. Muse Gmail is
a different processor; MBOX is content-bearing, never an implicit fallback.

Sources: [list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list),
[get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get),
[partial responses](https://developers.google.com/workspace/gmail/api/guides/performance#partial-response).

## Personal Messenger

Public [Conversations API](https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations.md/)
requires Page/Professional access, not personal history. Muse reported a
`messenger_read` connector, but fixed content-bearing output/no demonstrated
mask remains a capability gap distinct from approved conversational recency JSON.
Require verified schemas, IDs/times, pre-read fields, bounds/paging/errors/history
before claiming a native collector. JSON/counts alone are not provider evidence.
If selective access is unavailable, separately review export content, producer
identity/overlap and processing. The [JSON converter](contacts-messenger.md)
remains synthetic-only.

## Personal WhatsApp

The [Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform.md/)
is Business, not personal history. Investigate metadata-only exports; Without
Media TXT still contains text and needs separate raw-content/producer review.
No business registration/migration, linked-device pairing or session extraction.
The [synthetic iOS profile](contacts-whatsapp-format-gate.md) certifies no real
producer/platform. Require time/sender/archive/overlap evidence and missing/
deleted/linked-device gaps. Muse reports only the owner's chat with Muse,
not other personal chats/groups.

## Personal Instagram DMs

The [public API](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api/)
is Business/Creator scoped. Muse reports `instagram_messages` with search/cursors,
but personal eligibility, selective fields, schema, bulk limits and history need
verification without source reads. Approved Muse processing removes a cloud-policy
conflict, not evidence/content gaps. Require IDs/times/bounds/paging/errors;
otherwise separately review exports/content. No Instagram enum/saver extension
or Messenger relabeling is authorized here.

## GroupMe

[Official docs](https://dev.groupme.com/docs/v3) cover groups/chats/group messages,
IDs/epoch times, backward `before_id` (100/page); forward `after_id` avoids
`since_id` skipping. Responses are content-bearing with no inspected general
mask; `omit=memberships` does not exclude previews. Post-read stripping is
insufficient. [Community DM docs](https://groupme-js.github.io/GroupMeCommunityDocs/api/dms/)
need separate verification. First establish selective retrieval; otherwise seek
provider support or separate content-processing approval. GroupMe is outside
approved categories/v1 enums: source approval and reviewed support are required;
never fabricate a receipt or relabel it Messenger/SMS.

## Muse in a canvas or on a device

Official architecture describes connectors/Gmail; Mac read-only local-app access
does not prove Android SMS/MMS/RCS. Third-party Android reports remain leads.
Muse runs in a cloud VM with external inference/telemetry and an email classifier;
canvas/local client/read-only/JSON/training opt-out does not mean on-device-only.
No such mode was verified. Bounded owner-approved Muse metadata processing is
permitted, not blanket source/content/history approval or private import.

Capability inquiries use public docs/schemas and synthetic examples only, no
connected accounts/devices/private history. Ask about operations, fields, IDs,
bounds/paging/history and processing/storage. Verify exact inquiry submission,
delivery and associated response; optimistic send/pending bubbles or reload loss
are not source calls or saved data. Reconcile before retrying.

Sources: [architecture](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse),
[privacy](https://muse.ai/privacy),
[Mac access](https://www.meta.com/help/superintelligence/1126304576638594/),
[connector guidelines](https://platform.muse.ai/docs).

## Bounded trial and completion criteria

"Last messaged" requires a successfully sent direct message and recipient
evidence, not received/group/broadcast/draft/failed/scheduled activity. Unknown
classification/identity/history stays visible. Activity is not relationship
quality or a meaningful connection; never reset curated connection dates.

Future proposal defaults: `30d`, explicit IANA zone, fixed as-of and `[start,end)`;
50 enumeration pages, 5,000 scanned records, 6,000 calls per source. These are
proposals, not current approval or implemented saver controls. Count outside-window
scans, detail calls and retries; stop at the first approved ceiling, retain partials.

Manual output is fresh private external local storage, no clobber. Do not enable
or require encryption, ACL/share/sync/backup audits or fixed retention/deletion
dates for this manual exception. Preserve TLS and built-in credentials. Exact
account/device/approval/header evidence stays only in approved private processing/
output, not this plan, Git, Library, ordinary chat or logs. Muse needs specific
approval; no setup, sending, source mutation or schedule is implied.
Test synthetically before separately approved acquisition. Supported v1 metadata
goes through `contacts:retrieve-save` with actual operation/response evidence,
roles, IDs, times, coverage/gaps/cursors and exits 0/2/1. Unavailable is unknown,
not zero. Completion means a verified selective route or precise alternative/
decision per source, not connected accounts. Live retrieval ends at the immutable
handoff, not permission for private converters/importers/aggregation/rendering.
