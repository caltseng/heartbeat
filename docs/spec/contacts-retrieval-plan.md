# Heartbeat source retrieval plan

Public-documentation and credential-free client investigation: 2026-11-26.
This plan distinguishes documented APIs, inspected client schemas, synthetic
checks and separately approved live evidence; none implies the next.
It grants no source setup, account access or private-run approval. The
[privacy policy](../privacy.md), [manual handoff contract](contacts-manual-retrieval.md)
and [retrieval skill](../../.agents/skills/contacts-retrieve/SKILL.md) govern runs.
Private importer, converter, aggregation and graph guards remain unchanged.

Preview behavior belongs in the [offline preview contract](contacts-preview.md).
Update decisions when evidence changes; do not append a per-PR diary or private
operational history.

## Approach and iteration order

Investigate sources independently; one unavailable source must not stop another
supported, approved source. Prefer inspected tools to new backends, bridges or
OAuth implementations. When a route is viable, propose one bounded run with
reasonable defaults.

| Source | Preferred route / remaining limit |
| --- | --- |
| Android texts | Owner-operated Google Messages Web canvas first; native Telephony and libgm are separately reviewed alternatives. |
| Google contacts | Supplied CSV or selected saved People snapshot now; full read-only People API refresh remains future work. |
| Gmail | Inspect official `gwscli` metadata-only support; native Gmail API is the selective candidate. |
| Personal Messenger | Muse conversational metadata route has returned partial JSON, not certified native enumeration. |
| Personal Instagram DMs | Muse is the selected route; the associated response reported not connected. Keep it separate from Messenger. |
| Personal WhatsApp | Investigate metadata-only local export alternatives, not business migration or pairing. |
| GroupMe | Content exclusion, source approval and v1 contract support remain unresolved. |

Account bindings, approvals, records and operational files stay private.

## Local contacts store and dashboard: selected design

The owner selected a local JSON store, stable Heartbeat person IDs and an offline
dashboard, not Google as the canonical relationship store; see the
[design boundary](../privacy.md#approved-local-contacts-and-dashboard-design).
Provider IDs and snapshots stay separate from curated notes, connections and
canonical decisions; source revisions/deletions cannot erase them. No database
server or hosting.

Build first with the supplied Google CSV and saved Google Messages/Muse metadata;
future API setup must not delay that proof. Do not display, analyze or normalize
excluded columns. Keep originals and generated files private, outside Git,
Library and logs. CSV IDs bind exact export bytes, not stable provider identity;
changed exports need explicit reconciliation, not automatic name/shared-address
merging.

Live People sync, native deletion reconciliation and dashboard refresh remain
future work. Commit checkpoints only after all approved pages validate and
persist; preserve last-good data on failure. Contact presence is not activity.
Ambiguous/shared/stale identities stay unresolved. Opaque Messages conversation
IDs do not acquire participant identity merely by importing contacts. Display
joins in the [preview contract](contacts-preview.md) do not change canonical
identity review.

Source mapping is settled: **Muse retrieves personal Messenger and Instagram;
Google Messages uses its own canvas; contacts use supplied local snapshots.**
Do not duplicate Messages retrieval through Muse or relabel Instagram as
Messenger to fit an enum. Gmail is a separate metadata workstream.

Give each source one browser/output owner. Handoffs carry verified direct owner
requests, private file references, gaps and remaining budgets, not private
records/images. Missing relay provenance is not account-access failure or
replaceable by agent permission.

Track canvas access, request submission, confirmed delivery, returned records and
verified persistence separately; reconcile uncertain submissions before retries
(see [Muse](#muse-in-a-canvas-or-on-a-device)). Until saved records are
verified, say **Muse data not yet retrieved**, not zero messages. Get a small
approved JSON result, inspect provenance, then expand within the same cumulative
scope.

Both one-to-one and group chats are required for Messenger/Instagram. After
approval request `records[].groupName` for groups, null when unavailable. Names
are private display metadata, not identity, membership or direct-interaction
evidence. Exclude one-to-one titles, subjects, bodies, snippets and attachments.
Instagram's missing connection does not block Messenger.

Inline JSON with agent-managed local transfer, when explicitly requested, covers
necessary selected metadata in tool history, not broader disclosure. Latest sent
chat times establish recency, not counts or direct interaction with every member.

### Current profile pictures

The separately requested one-round Facebook pass uses browser control, not Muse,
and follows the [photo skill](../../.agents/skills/contacts-profile-photos/SKILL.md):
verified friendship, no non-friends; name search only discovers candidates;
budget 25 image attempts. `contacts:photos` saves only observed Facebook-CDN
raster assets to a fresh external private gallery. Missing/failure/partial
evidence stays explicit. No image/display-name matching, face analysis,
historical media, profile content, source writes or recurring refresh.

## V0 collection runbook

Every owner-invoked run approves source/account, fields, period, zone, finite
budget, processing route and fresh external output first. Report counts, not
private names/IDs/records, in ordinary chats, PRs or Library. No sign-in or
prior policy approval replaces per-run approval.

| Source | Bounded operation / evidence limit |
| --- | --- |
| Contacts | Supply Google CSV or selected saved People connections to `contacts:csv`; identity only. |
| Google Messages | Selected DOM metadata, approved group names/null and optional member names, inferred-day labels; at most three declared conversations. |
| Messenger | Muse metadata-only JSON for approved period/fields; `contacts:csv --muse` validates partial unverified recency. |
| Instagram | Same Muse route once owner-connected; no records inferred from unavailable access. |
| Gmail | Verify official metadata-only operation and owner client setup. A prior Gemini-in-Gmail fallback was partial, not native API proof. |
| Facebook photos | Dedicated photo skill/saver; saved-photo links require separate private review. |

Then follow the [preview build and link-review commands](contacts-preview.md).
Exit 2 is a persisted partial preview. Do not claim complete history from a
successful save.

## Google client and authentication evidence

| Client | Verified offline evidence / remaining work |
| --- | --- |
| Official Google `gwscli` | Windows `1.0.6.1026726559` contact search returns names/emails, maximum 30, without phones, provider IDs or paging/sync; it cannot supply a full snapshot. |
| Community `gws` (`googleworkspace/cli`) | 0.22.5 dry runs serialize selective People/Gmail GETs. Login preflight exits 2, `No OAuth client configured`. No live API/account access was proved. |

Normal OAuth client creation/download/registration is acceptable; it is not
client-file-free login. Registration, API enablement and sign-in remain separate
owner actions. Never request pasted tokens/credentials or extract them as a
workaround. Use minimum service scopes, not all-service authorization.

The owner approved community `gws` as the future full read-only People transport.
Do not silently substitute clients, sweep search queries and call their union
complete, or treat synthetic adapter support as live proof. Official service
availability is not a Heartbeat field/processing approval. Disable optional
official-client telemetry with `GWSCLI_TELEMETRY_ENABLED=0`. Community `gws`
adds identity scopes even with custom scopes; inspect before approving login.

Sources: [pinned community README](https://github.com/googleworkspace/cli/blob/v0.22.5/README.md),
[auth implementation](https://github.com/googleworkspace/cli/blob/v0.22.5/crates/google-workspace-cli/src/auth_commands.rs),
[official guide](https://developers.google.com/workspace/guides/workspace-cli),
[official user guide](https://dl.google.com/workspace-cli/README.md).

## Android texts: SMS/MMS first

### Google Messages Web: current canvas path

A separately bounded approval may allow incidental client rendering, never
extraction/analysis of bodies/snippets, whole-page snapshots or raw network/app
state. The owner controls sign-in/pairing and may delegate bounded navigation.
Explicit acceptance of read-marker effects removes that particular blocker, not
sending/deletion or other source/API mutation prohibitions. No cookie/token
extraction.

After approval, `observedUiMetadata.groupThreads[]` references distinct declared
groups within the per-batch conversation budget, with `threadUiId`, optional
`groupName`/null and optional `memberNames`. These display-only fields do not
verify members, identity or direct interaction; exclude one-to-one titles,
subjects, bodies, snippets and attachments. No generic `ManualRun`
permission/field change.

Selected DOM markers do not prove stable provider IDs, successful sends, direct
recipients, exact timestamps or complete history. Inspect selected metadata nodes
only. Use the configured browser IANA zone; retain partial/off-screen/unknown
evidence and snapshot-local IDs, never cross-run sync keys.

Scroll the real message-list container for older messages, deduplicate
snapshot-local IDs, stop on budget/date boundary/verified no-progress, and keep
remaining history unknown; no-progress does not certify complete history.

Preserve original divider/clock labels per conversation. Do not reconstruct
labels from inferred dates, guess missing dividers or fabricate midnight events.
Owner-approved calendar-day inference uses a fixed browser-zone as-of and
reverse traversal; record assumptions, year-verification status, precision and
`[local midnight,next local midnight)`. Classify interval membership as
inside/disjoint/boundary overlap/unknown; overlap is not verified in-period
activity. Outgoing flags alone do not prove successful direct sending or
per-person "Last messaged".

A fourteen-calendar-day request uses `custom` with fresh capture/output, not a
relabeled thirty-day snapshot. Undated observations remain unresolved. Process
only the named download into approved fresh external storage, preserve bytes and
validate with `contacts:retrieve-save`. Never pass records through tool
responses/Library absent the explicit inline/copy-and-save exception. Verify
files before claiming persistence.

### Unofficial protocol: aspirational libgm path

`mautrix/gmessages` (`pkg/libgm`) is a lead, not a verified local trial. Its
documented login extracts cookies, which the manual skill forbids. Do not
install the bridge, deploy Matrix or disable credential protections. Its list
responses contain content with no metadata mask; the canvas exception does not
authorize these RPC reads. A future reviewed local client must avoid
sending/read/typing/update paths. No backend or hosted service is selected.

Sources: [project](https://github.com/mautrix/gmessages),
[authentication](https://docs.mau.fi/bridges/go/gmessages/authentication.html),
[requests](https://github.com/mautrix/gmessages/blob/main/pkg/libgm/gmproto/client.proto),
[records](https://github.com/mautrix/gmessages/blob/main/pkg/libgm/gmproto/conversations.proto),
[RPC actions](https://github.com/mautrix/gmessages/blob/main/pkg/libgm/gmproto/rpc.proto).

### Selective native Android API alternative

Phone-local `ContentResolver.query` can project SMS metadata without body; MMS
requires selected columns and address roles, never subject/parts. Omitting
content only after reading it is insufficient. Synthetic proof must cover
projection, `[start,end)`, bounded traversal, direction, timestamp units, ID
stability and recipient roles. Ambiguous transport remains unknown/unsupported.

The [SyncTech XML converter](contacts-text-messages.md) is synthetic-only; real
XML may contain content. No new app, ADB/root/database probing, bridge, pairing,
default-app switch or phone private staging is authorized. Deleted/previous-
device/restricted/RCS history remain gaps.

Sources: [SMS](https://developer.android.com/reference/android/provider/Telephony.TextBasedSmsColumns),
[MMS](https://developer.android.com/reference/android/provider/Telephony.Mms),
[queries](https://developer.android.com/guide/topics/providers/content-provider-basics),
[permission policy](https://support.google.com/googleplay/android-developer/answer/10208820),
[SyncTech fields](https://www.synctech.com.au/sms-backup-restore/fields-in-xml-backup-files/).

## Google contacts

Native candidate: `people.connections.list`, `contacts.readonly`,
`READ_SOURCE_TYPE_CONTACT`, selective metadata/email/phone plus continuation.
The generic adapter mask does not authorize real names, notes, photos or
unrelated fields. The proposed first API trial is at most ten contacts/one page;
expansion needs approved bounds. An identity snapshot is not historical activity
evidence, and pagination does not prove history. Missing selective tooling
requires separately scoped setup, not in-skill OAuth or implicit
CSV/vCard/Takeout content/ID approval.

Sources: [People API](https://developers.google.com/people/api/rest/v1/people.connections/list),
[Google contract](contacts-google-capability.md).

## Gmail

Use list then get `format=METADATA`, `gmail.metadata`, selected IDs/thread/time
and approved headers. Exclude subject/snippet/body/MIME/attachments. Generic
metadata retrieval parses addresses locally without retaining names; the
preview's saved-header display-name input needs its separate field approval.
Follow the [email parser/time contract](contacts-email.md).

`q` is forbidden with metadata scope. Enumerate within budget and filter locally;
do not broaden OAuth or stop at old-looking pages. Concurrent changes, missing
headers and budget/history gaps remain partial. Muse Gmail is a different
processor; MBOX is content-bearing, never an implicit fallback.

Sources: [list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list),
[get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get),
[partial responses](https://developers.google.com/workspace/gmail/api/guides/performance#partial-response).

## Personal Messenger

The public [Conversations API](https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations.md/)
requires Page/Professional access, not personal history. Muse's reported
`messenger_read` connector has content-bearing output and no demonstrated mask.
Require verified schemas, IDs/times, pre-read fields, bounds/paging/errors/history
before claiming a native collector; JSON/counts alone are not provider evidence.
The [JSON converter](contacts-messenger.md) remains synthetic-only.

## Personal WhatsApp

The [Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform.md/)
is Business, not personal history. Without Media TXT still contains text and
needs separate raw-content/producer review. No business registration/migration,
linked-device pairing or session extraction. The
[synthetic iOS profile](contacts-whatsapp-format-gate.md) certifies no real
producer. Muse reports only the owner's chat with Muse.

## Personal Instagram DMs

The [public API](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api/)
is Business/Creator scoped. Muse reports `instagram_messages`, but personal
eligibility, selective fields, schema and history need verification without
source reads. Approved Muse processing removes a cloud-policy conflict, not
evidence/content gaps. No Instagram enum/saver extension or Messenger relabeling
is authorized here.

## GroupMe

[Official docs](https://dev.groupme.com/docs/v3) cover groups/chats/messages with
IDs, epoch times and `before_id`/`after_id` paging. Responses are content-bearing
with no inspected general mask; post-read stripping is insufficient.
[Community DM docs](https://groupme-js.github.io/GroupMeCommunityDocs/api/dms/)
need separate verification. GroupMe is outside approved categories/v1 enums:
source approval and reviewed support are required; never fabricate a receipt or
relabel it Messenger/SMS.

## Muse in a canvas or on a device

Mac read-only local-app access does not prove Android SMS/MMS/RCS. Muse runs in a
cloud VM with external inference/telemetry; canvas/local client/read-only/JSON/
training opt-out does not mean on-device-only. Bounded owner-approved Muse
metadata processing is permitted, not blanket source/content/history approval or
private import.

Capability inquiries use public docs/schemas and synthetic examples only, no
connected accounts/devices/private history. Optimistic send/pending bubbles
(e.g. **Delivery not confirmed**) or reload loss are not source calls or saved
data. Reconcile before retrying.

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
proposals, not current approval or implemented saver controls. Stop at the first
approved ceiling and retain partials.

Manual output is fresh private external local storage, no clobber. Do not enable
or require encryption, ACL/share/sync/backup audits or fixed retention/deletion
dates for this manual exception. Preserve TLS and built-in credentials. Exact
account/device/approval/header evidence stays only in approved private
processing/output, not this plan, Git, Library, ordinary chat or logs. Muse needs
specific approval; no setup, sending, source mutation or schedule is implied.
Supported v1 metadata goes through `contacts:retrieve-save`.
Unavailable is unknown, not zero. Completion means a verified selective route or
precise alternative/decision per source, not connected accounts. Live retrieval
ends at the immutable handoff, not permission for private
converters/importers/aggregation/rendering.
