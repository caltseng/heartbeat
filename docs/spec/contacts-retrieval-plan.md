# Heartbeat source retrieval plan

Public-documentation and credential-free client investigation: 2026-11-26. This is a plan for
`contacts-retrieve`, not connected access, source setup, private-run approval or
an amendment to the [privacy policy](../privacy.md). Separately authorized canvas
trials have saved partial UI metadata, not verified message-history coverage or
successful live source-API retrieval. The [manual handoff
contract](contacts-manual-retrieval.md) remains authoritative.

## Approach and iteration order

Investigate each source independently; one unavailable source must not stop
another supported, approved source. Distinguish a documented API, an available
client, verified operation/field support and an authorized real run. None implies
the next. Research and synthetic validation need no private folder or sign-in;
ask for those only when a concrete route is ready for acquisition.

| Source | Public evidence | First investigation / fallback |
| --- | --- | --- |
| Android texts | Local SMS/MMS Telephony API; unofficial Google Messages Web protocol includes RCS | Owner-operated canvas trial first; retain native API and libgm as separately reviewed alternatives. |
| Google contacts | Selective People API | First cloud-source API candidate; an identity snapshot, not 30-day activity. |
| Gmail | Metadata-only Gmail API | First email candidate; bounded enumeration may be partial. |
| Personal Messenger | Public Conversations API is Page/professional-account scoped | Investigate Muse capabilities without private reads; otherwise local export alternatives. |
| Personal WhatsApp | Documented Cloud API is the Business Platform | Investigate metadata-only local export alternatives, not business migration or pairing. |
| GroupMe | Public group-history API | Resolve content exclusion and source-contract support before reads. |
| Personal Instagram DMs | Public messaging API is Business/Creator scoped | Investigate the Muse-reported connector; personal access and selective metadata remain unproved. |

Start with Android route feasibility while Google tool availability can be
investigated independently. Prefer existing inspected tools, not a new backend,
bridge or OAuth implementation. Choose reasonable engineering defaults and
present one bounded approval proposal when a route is viable; do not turn
ordinary missing preferences into repeated questionnaires.

Update this plan whenever new evidence changes a source's feasibility, preferred
route or blocker. Distinguish provider documentation, Muse-reported capabilities,
executed schema/dry-run checks and separately approved successful live retrieval;
never promote one evidence level to another. Keep the active skill and owner
walkthrough consistent with approach changes. Cite public evidence here, but keep
account bindings, approvals, records and operational files private. A feasibility
finding does not itself amend privacy policy or approve a run.

## Local contacts store and dashboard: selected design

Owner-selected direction, 2026-11-26. This is an approved design, not a delivered
refresh command, connected Google account or permission for an unlimited run.
The [policy record](../privacy.md#approved-local-contacts-and-dashboard-design)
records the narrow local-only extension; existing private importer, adapter,
identity-review and graph guards remain unchanged.

| Decision | Intended mechanism / current limit |
| --- | --- |
| Local contacts store, not Google as the canonical store | Reuse local JSON and Heartbeat's stable person IDs. Keep Google provider IDs and source snapshots separate from curated records. Google changes/deletions must not overwrite notes, relationship history or canonical-person decisions. No database server or hosting. |
| One user-initiated refresh pipeline | The initial CSV command saves locally and generates an offline dashboard in one invocation. Full People API refresh, native pagination/sync and a dashboard refresh action remain future integration. No recurring schedule or source writes. |
| Official Google `gwscli` Personal mode | The owner selected this client first. Its installed Windows contact-search schema does not support the requested full contacts store. After that limitation was verified, the owner explicitly approved community `gws` as the future full read-only People API transport. Do not conflate the clients or treat either offline discovery as live retrieval. CSV is the current input; no contact API has been authenticated or called. |
| Normal Personal mode setup is acceptable | The owner clarified that creating/downloading/registering the official OAuth client is fine; the goal is local data retrieval without building or publishing an application. An earlier interpretation that the client-file step was a blocker was incorrect. Use normal owner-operated client setup/sign-in, keep credentials private and outside Git, and save retrieved metadata automatically rather than requiring repeated browser downloads. |
| Contact fields and source coverage | Proposed fields are Google contact IDs, names, phone numbers, email addresses and minimal revision/deletion evidence. No notes, photos, birthdays, content or unrelated Google services. Verify an actual complete-list operation and pre-read selection; contact search is not a complete snapshot. Contact presence is not communication activity. |
| Initial full snapshot, then incremental refresh where supported | Advance the native sync token/checkpoint only after all approved pages validate and persist. Preserve last-good data on failures. Native sync/deletion support in the selected official client must be inspected before implementing this promise; the existing synthetic adapter is not live proof. |
| Conservative identity linking | Use phone/email evidence to suggest matches; keep ambiguous/shared/stale identities unresolved and never merge by display name. The current Messages capture has opaque conversation IDs, not verified participant-number evidence, so importing contacts alone cannot attribute those messages. No extra participant read is implicitly authorized. |
| Offline dashboard using approved saved metadata | Clearly distinguish inferred calendar days, boundary candidates, unknown dates and incomplete source coverage. Do not relabel observations as canonical events, claim successfully sent direct messages, infer relationship quality or reset confirmed meaningful connections. Keep generated files outside Git, Library and tool logs. |

Build and validate with synthetic fixtures, then obtain independent review of
the exact implementation before any separately approved bounded live invocation.
Design approval and source sign-in are not permission to run private imports,
read more source fields, install/connect another route or enable a schedule.

### Build with available captures first

The owner supplied a Google Contacts CSV and selected it as the initial contacts
input. Build the local dashboard with that export and the saved Google Messages
metadata now; future source integration and API refresh must not delay the
first proof of the flow. Retain selected contact name/email/phone columns only.
Other export columns may contain excluded information: do not display, analyze
or put their values in normalized output. Keep the owner-provided original and
all generated files private and outside Git.

CSV does not establish stable Google provider IDs or incremental sync. Bind
local row IDs to the exact export bytes and retain provenance; repeated imports
of identical bytes may reuse those IDs, but another export needs explicit
reconciliation. Never merge people by names or shared addresses automatically.
The first preview must preserve anonymous/unlinked conversations, inferred-day
precision and incomplete coverage rather than inventing person attribution.

Muse is already accessible through the owner-selected browser canvas, and
requests have been posted there. Calling Muse unavailable because its dataset
has not yet been retrieved was an incorrect description of access. Reuse the
existing canvas and settled source scope; do not restart integration discovery.
The owner clarified the exact source mapping: **Muse retrieves personal
Facebook Messenger and Instagram DMs; Google Messages uses its separate canvas
capture; contacts currently use the owner-provided Google CSV.** A duplicate
Google Messages request through Muse was incorrect and was stopped.
The owner selected dedicated local chats for independent retrieval workstreams:
Facebook friend profile pictures through browser control, Messenger/Instagram
metadata through Muse, and Gmail metadata separately. Gmail is not a request to
refresh Google Contacts or repeat Google Messages capture. Reuse children and
saved inputs, give each source one browser/output owner, and keep integration in
the coordinating conversation. Handoffs carry the verified direct owner request,
private file references, existing evidence gaps and remaining cumulative budget,
not private records or images. Creating an idle chat is not starting retrieval;
missing/stale relay provenance is not an account-access failure and cannot be
replaced with agent-authored permission.
Do not reinterpret Muse as another Android/Google Messages route or ask the owner
to repeat this already-settled selection. Future OAuth/API refresh is separate
from building with the available snapshots now. Instagram remains a distinct
supplemental source; do not relabel its records as Messenger to fit an existing
source enum or bypass private importer contracts.
Track canvas access, request submission, delivery confirmation, a returned
dataset and verified private persistence as separate states.
The inspected request showed **Delivery not confirmed** and disappeared on a
normal reload. That is client-delivery evidence, not an authentication failure,
an absent canvas or proof that native source access is unsupported.
Reconcile the existing request before any bounded retry. Until source records
are verified, the dashboard must say **Muse data not yet retrieved**, not imply
zero messages or that the service itself is unavailable.
The corrected Messenger/Instagram metadata request has been posted in the
existing canvas. Submission is not evidence of returned source records or
verified private persistence.
Keep the Muse query source-specific: Facebook Messenger and Instagram, requested
period, metadata fields, bounded retrieval and structured output. Unrelated
Google Messages status and agent correction history are local coordination
notes, not necessary query content. Do not resend unchanged requests just to
clean up wording.

The owner demonstrated that a short Muse request for latest sent-message times
and group participants returns useful information. Use that incremental approach
instead of demanding a complete collector contract in the first prompt: obtain a
small result, request JSON, inspect its fields and provenance, then expand within
the approved scope. Both one-to-one and group chats are required for Facebook
Messenger and Instagram; the successful group example is not a group-only limit.
Include group chat display names in the default bounded field/approval proposal.
After approval, explicitly ask Muse for `records[].groupName` on
`chatType: group` records, with null when unnamed/unavailable. Preserve
source-reported names as private display metadata only, never identity
matches/merges or direct interaction evidence. Exclude one-to-one titles,
bodies, snippets, email subjects and attachments. The existing optional schema
and older-input compatibility remain unchanged; see the preview contract below.
The owner prefers inline JSON followed by agent-managed local transfer, not
manual Download clicks per batch. Automate that transfer using an approved local
write capability without copying record values into ordinary replies. The
owner's explicit inline JSON/copy-and-save instruction covers necessary selected
metadata transfer through agent tool history; do not add a redundant approval.
Normal client permissions are distinct from per-batch download work. Confirm
actual local persistence, and use an already downloaded file rather than making
the owner retrieve the same result again.
Latest sent-message timestamps establish chat-level recency, not total message
counts or individual interaction with every group member. A small Messenger JSON
example returned structured metadata, and a subsequent small Messenger batch
returned both one-to-one and group chat kinds, participant lists, reported chat
IDs and timestamp values. This verifies the conversational JSON route, not native
enumeration completeness or independent ID/timestamp corroboration. Instagram
reported not connected in its associated response. No Instagram records were
saved; this does not block Messenger. Private output preserves those limits.

### Current profile pictures

The owner separately requested a one-round profile-picture pass, explicitly
using Facebook browser control rather than Muse. The
[dedicated skill](../../.github/skills/contacts-profile-photos/SKILL.md) selects
native profile/friend-card references, verifies native friendship and excludes
non-friends. Name search is candidate discovery only. Expand the current profile
picture in its native full-screen viewer and retain its photo reference and
displayed full-size image URL, with a 25-image attempt budget.
`contacts:photos` saves only observed Facebook-CDN
raster assets to a fresh private external bundle and offline gallery. Missing
photos, source failures, partial enumeration and unresolved canonical contact
links remain explicit. No image-based or display-name identity matching,
historical media, profile content, source writes or recurring refresh.

### CSV preview operation

#### Saved People identity source and per-build review

`contacts:csv --google-people "<saved-connections.json>" --output "<fresh-existing-external-directory>"`
accepts a selected saved People API connections snapshot instead of CSV.
`--input` is optional in that mode; when both are supplied, People wins and
CSV is not read/copied or used as fallback. No API, credentials, live sync or
automatic retrieval is added. A separately authorized retrieval may save the
following metadata-only shape (all values here are synthetic):

```json
{
  "schemaVersion": 1,
  "dataClass": "private",
  "kind": "google-people-connections",
  "retrievedAt": "2026-11-28T12:00:00Z",
  "coverage": "partial",
  "connections": [{
    "resourceName": "people/fixture",
    "names": [{"displayName": "Ada Fixture"}],
    "emailAddresses": [{"value": "ada@example.invalid"}],
    "phoneNumbers": [{"value": "+12025550100"}]
  }]
}
```

Names/email/phone arrays may be omitted. Unknown fields, conflicting names,
duplicate resource names, invalid addresses and invalid times fail the build;
the snapshot is bounded to 10 MB and 5,000 connections. Save selected fields,
not an unrestricted provider response. `contacts.original.json` preserves the
selected input bytes privately. `contacts.json` retains resource names as
provider IDs, with source keys bound to the exact snapshot digest.
Naming requires a unique exact email/phone contact, including unnamed contacts
when checking ambiguity. Email comparison follows the preview's case folding,
but does not remove dots or plus tags for this People source; phones require
explicit international `+` and never guess a region. Already saved
address-only Muse participant labels can use this exact evidence, but opaque
Google Messages conversation IDs and group display/member names do not establish
phone identities or activity attribution.

Each build writes `candidate-links.json`, including unmatched email/phone
identities, even those with no candidates. Gmail candidates concern only
addresses the owner wrote to, not received-only addresses or the owner.
Evidence labels are `exact-gmail-header-name` (normalized exact saved header
display name), `local-part-name-tokens` (at least two local-part tokens present
in the contact name), and `same-domain` (a contact email on the same domain).
Optional Gmail `observations[].headerNames` is an array of `{address, name}`,
at most 100 per row with names at most 200 characters; each address must occur
in that row's from/to/cc. Header names are never directly used as graph names.
Phones lacking exact contacts stay unmatched: similar numbers do not generate
guesses. These weak proposals never apply automatically, including with the
owner's existing same-name rule.

```powershell
npm run contacts:people-links -- --candidates "<preview>\candidate-links.json" --approve "1,3" --output "<new-people-links.json>"
npm run contacts:csv -- --google-people "<same-saved-connections.json>" --gmail "<same-gmail.json>" --people-links "<new-people-links.json>" --output "<fresh-existing-external-directory>"
```

Confirm only actual matches. Several approved addresses for one contact form
one confirmed person; conflicting alternatives for one address fail before
writing links. `none` confirms nothing; `all` is an explicit bulk confirmation,
not a build default. Confirmed links use existing `owner-confirmed-people-links`
with Gmail members and a `google-contacts` member holding its exact `sourceKey`.
Rebuilding checks the contact and Gmail input digests and the contact label;
changed input bytes require a new review. Candidate output is bounded to 10,000
proposals; confirmation is bounded to 500 people and existing file-size limits.

`contact-import.json.namingCoverage` and the dashboard show the same per-source
named/raw-address/unknown people counts, unmatched email/phone counts and pending
candidate counts. Contacts count separately from visible graph people; a
cross-source person counts once in each source. Unlinked conversations and
ID-only participants count as unknown, never as named people. Supplied empty
sources show zero **observed** people, not a complete empty history; absent sources
are not assigned zeros. The summary is build-time evidence, before browser-local
hide/combine edits. Review files, originals and counts stay private.

Every retrieval saves a per-source `retrievedAt` instant with a UTC offset:
manual source receipts/pages, Muse recency JSON, Gmail metadata, each Facebook
photo manifest and Google photo bundles. Preserve coverage bounds and as-of
separately; retrieval time is neither the latest event nor local generation or
file modification time. An unavailable source has no pull time; do not invent
one. This bookkeeping adds no account access or retrieval authorization.

`dashboard.html` has a visible **Data sources** section for every supplied input:
contacts CSV, Google Messages, Messenger/Instagram via Muse, Gmail, each Facebook
photo round and Google photos. `contact-import.json.sources` and the dashboard's
embedded `sources` use the same records (`source`, `label`, `retrievedAt`, `asOf`,
`coverage`), with null timestamps/bounds rendered as **Unknown**. Coverage remains
partial/unknown unless the source receipt establishes otherwise. Muse's requested
period is labeled as requested, not verified native coverage.

CSV has no embedded export timestamp. Its last pull/export time and as-of are
explicitly unknown by default, even if filesystem modification time is known.
Optionally pass `--contacts-exported-at "<offset-bearing-instant>"` to `contacts:csv`
to record the owner-supplied export time in `contacts.json.exportedAt` and the report.
`importedAt` remains preview generation time, never an export-time fallback.
Gmail accepts optional `retrievedAt` and `asOf`; Google photo bundles accept
optional `retrievedAt` separately from required `observedAt`. Omitted/null legacy
retrieval times stay unknown; invalid supplied instants fail before publication.
Existing Muse and Facebook retrieval timestamp requirements remain unchanged.

The optional `--google-photos "<google-photos.json>"` accepts the
[validated saved Google connections photo bundle](contacts-google-capability.md#separate-saved-google-photo-display-contract),
not a raw account export. This is offline validation/display only; it performs
no source or image retrieval. Any owner-run acquisition remains a separately
bounded approval, not part of this coding assignment.

Each photo belongs only to its connection resourceName. It reaches a graph
person only through unique exact normalized email/phone from that same
connection, never by display name or image. A saved CSV contact's phone may
reach an existing Gmail graph person only through that contact's unique exact
email. Shared addresses (including unshown contacts), multiple matching
connections or people remain unresolved. Default photos are skipped; CONTACT
precedes PROFILE; an already attached Facebook photo wins. This adds no person
nodes, activity claims or canonical merges. Only attached, hash-validated assets
are copied into `preview\photos`, with CSP unchanged. `contact-import.json`
records Google counts, input digest and copied asset sha256 values. A bundle with
no usable match still produces a partial preview without a photo directory.

After synthetic validation and independent review, the owner-approved local
operation accepts the supplied Google CSV and optional saved UI observation file:

```powershell
npm run contacts:csv -- --input "<owner-provided-contacts.csv>" --observations "<saved-ui-metadata.json>" --output "<fresh-existing-external-directory>"
```

It writes an atomic `preview` subdirectory with original input bytes,
`contacts.json`, independent `people.json`, `contact-import.json` and
`dashboard.html`. Inputs are bounded to 10 MB; CSV is limited to 5,000 logical
data rows, and Messages observations to 200 records across three conversations.
Original Messages bytes and their digest remain bound to the validated projection.
Malformed inputs fail before publication. Existing output is never overwritten.
Exit **2** means a persisted partial preview, not a failed save; exit **1** means
no preview was published. There is no complete-coverage success claim.

Open `preview\dashboard.html` locally. Search/select contacts independently of
anonymous conversations; inspect inferred-day activity and explicit uncertainty.
Shared normalized addresses are suggestions, never automatic merges. The source
cards do not claim Muse records are in this bundle until they are integrated.
No network calls, source writes, hosting, scheduling, API refresh or existing
private importer/aggregation/graph bypass occurs.

Add `--muse "<saved-recency.private.json>"` for an approved local Muse projection;
repeat it for a second source. Each file uses `kind: muse-reported-chat-recency`,
`dataClass: private`, source `messenger` or `instagram`, reported chat IDs/types,
participants, latest sent timestamps, `nativeEvidenceVerified: false`, partial
coverage and explicit gaps. Limit each source to 100 chat records and reject
duplicate source snapshots, duplicate reported chat IDs, unsupported/content
fields or invented native corroboration. Original bytes and digests are preserved.
Group records may carry optional `groupName` (a nonblank source-reported string
of at most 200 characters or null), approved as a selected field for the bounded run. Other chat types
cannot carry it; email subjects and other titles remain excluded. Older records
without it still load. Group bubbles, details and chat lists show this saved name,
or the first two listed member names and an `and N others` suffix when absent/null;
unknown names stay explicit. Group
emails use saved contact names where available, otherwise recipient addresses,
never subjects or numbered group labels.

Google Messages' `bounded-ui-metadata-observations` may additionally carry
`observedUiMetadata.groupThreads[]`. Each row has `threadUiId`, optional
`groupName` (the same bounded string/null policy) and optional `memberNames`
(up to 100 nonblank names, each at most 200 characters). Every row must reference
one distinct `kind: group` thread in its existing manual source receipt; the
combined observed/group thread budget remains three. Unsupported fields and
one-to-one titles stay rejected. Names are display-only, not participant IDs,
membership attribution or links to contacts. Group observations appear as
spoke-free bubbles with **Members unlinked**, never a fabricated member count;
their names also appear in the activity selector and inspector. Names-only
groups retain unknown activity dates. Absent group metadata preserves the old
unlinked text-conversation rendering. No generic handoff field/guard changes.
The preview presents one-to-one and group recency separately from observed
message-frequency metrics; it does not link participants by name or force
Instagram into the Messenger enum. Missing files/results remain unknown.
An optional top-level `selfIds` array names the owner's own reported participant
IDs so they are excluded from the graph; unless every supplied source has one that
resolves to a profile key and matches a participant, the
owner may appear as a participant and the dashboard says so (with the count of
entries hidden by owner-confirmed self links or the owner name rule, below).

The dashboard's **Your connections** panel draws an interactive concentric map
with you at the center. Each ring is a recency band (today, this week, last two
weeks, last 30 days, older, date unknown). It is based on the local calendar-day
age of the latest activity in any chat shared with that node, measured against
that chat's own source snapshot day (Muse `retrievedAt`, observations period end),
never the render clock or another source's later snapshot. Calendar days need a
time zone: the saved observations period supplies it, or pass
`--time-zone <IANA zone>` (which must match the observations if both exist);
without one, timestamped activity stays in the unknown ring. Line controls show evidence type:
**One-to-one** (solid, default on), **Text conversations** (dashed, default on) for
Google Messages conversations whose participants are unlinked, and **Group chats**
(dotted, default off) from the center to each drawn **GC** bubble. Group lines are
not direct interactions with members. Choices persist in this browser with other
chart edits; toggling changes only lines, not nodes, rings, layout or filters.
Lines to filtered-out nodes remain hidden. People whose shared chats are exclusively groups are not drawn separately:
each such group chat has one **GC** node, on that chat's own recency
ring. Each bubble shows its eligible listed-member count. Hover, focus or click a
group to reveal every eligible listed member except the identified owner, including
people with individual nodes or a different home bubble. These selectable previews
refer to the existing person nodes, not duplicate top-level nodes. Groups containing
only individually drawn people still have a bubble. Group-only people retain their home bubble
(their latest dated group, first group on ties). Selection and matching member
searches open that home bubble too. Clicking pins the
inspector, where selecting a member exposes the existing hide, business and guarded
combine controls. People with any one-to-one or text chat remain individual nodes,
and still appear in their groups' member lists. Unknown chat types are not assumed
to be groups or direct interactions. Group membership and group activity never
imply a direct interaction with any member. A missing date stays in the unknown ring
rather than being treated as old.
Each node carries a platform badge (Messenger, Instagram,
Google Messages, Gmail). The platform filter chips and legend use the same source
icons at a fixed size alongside their text labels. Selecting a person puts the latest
known correspondence at the top of the detail panel: a friendly date, calendar-day
age relative to that source's saved snapshot, source icon/platform and chat label.
If the newest dated chat is a group or has unknown type, the summary instead says
**Latest shared-chat activity** and explicitly does not attribute correspondence
to that member. Unlinked text observations remain unlinked and show **inferred day
only**, never an invented time. Exact timestamps include the time zone (UTC when
no local zone was supplied); without a local zone their calendar-day age remains
unknown. Other chats follow newest dated first, with same-day precise timestamps
ordered by instant, and undated chats last. Day-only observations follow precise
timestamps on the same day as a display grouping, with within-day ordering explicitly
unknown; they may be newer than that day's latest precise timestamp.
Undated chats may be newer; all results remain partial
saved metadata, not complete history. No message content is displayed. The summary
is recomputed from all retained chats after a guarded browser combine and preserves
the existing hide/show and business controls.
Selecting a node also highlights people who share
those chats; search, platform filters, zoom and pan are local. Searching a listed
member finds their group node; hidden people and excluded businesses do not make a
group match and are omitted from its inspector. A group disappears when no eligible
group-only member remains. Browser combines preserve group membership and reproject
the graph without converting membership into a direct-interaction spoke. People are joined
across chats only by an exact reported profile ID or an owner-confirmed photo link
(below); other ID-less participants stay local to one chat and are never merged
automatically by name. The interaction script is fixed
and hash-pinned in the CSP.

Add `--photos "<saved profile-photos.json>"` to show saved friend photos from a
`contacts:photos` round on graph nodes. Each saved row must carry native
friendship evidence, a contained `profile-photo-<sha256>` file whose digest and
image signature match, and a distinct Facebook profile reference. A photo attaches
only when that reference exactly equals a Messenger participant's reported profile
ID after normalizing `profile.php?id=`, `/people/…/<id>` and vanity paths; never by
display name, image or face. Only attached photos are copied into
`preview\photos\` (CSP `img-src 'self'`); `contact-import.json` records the manifest
digest and saved/linked counts. Unlinked people show initials.

Muse's Messenger connector returns participant display names only (no profile
IDs), so ID equality attaches no photos. For that case the owner chose to confirm
name pairings once. `contacts:photo-links` proposes, and the owner decides:

```powershell
npm run contacts:photo-links -- --muse "<muse.private.json>" --photos "<profile-photos.json>" --output "<fresh-existing-external-directory>"
npm run contacts:photo-links -- --candidates "<dir>\photo-link-candidates.json" --approve "1,3" --output "<new photo-links.private.json>"
npm run contacts:csv -- ... --muse "<muse.private.json>" --photos "<profile-photos.json>" --photo-links "<photo-links.private.json>"
```

The first command writes numbered candidates and a private offline `review.html`
(copied photos, CSP-pinned, no scripts). A candidate is one saved friend photo
plus every ID-less Messenger participant whose name equals that friend's saved
name after NFKC, trim, whitespace collapse and case folding. Names matching more
than one saved friend are excluded and only counted. Nothing links until the
owner approves candidate numbers (`none` is allowed). The links file
(`kind: owner-confirmed-photo-links`) is bound to the photo manifest's input digest
and to each exact chat/participant slot and name; any drift fails the preview
rather than silently relinking. Approved slots join one person across chats and
show the photo; the inspector says the owner confirmed it. Unapproved same-name
participants stay separate. The preview copies the links file as
`photo-links.original.json`, and `contact-import.json` records its digest, link
count and the owner-confirmed link rule.

To combine saved Facebook rounds, repeat `--photos` and `--photo-links`:

```powershell
npm run contacts:csv -- ... --photos "<round-a>\profile-photos.json" --photo-links "<round-a-links.json>" --photos "<round-b>\profile-photos.json" --photo-links "<round-b-links.json>"
```

The first links file is checked only against the first photo manifest, the
second against the second, and so on. Supply one links file for every round
(an approved empty links file is valid), or omit all links files for exact-ID-only
attachment. Each original digest binding must still match; a combined digest
never substitutes for these checks. Repeated decisions for a chat slot must
agree on its name and profile. Photos are combined by exact Facebook profile
reference; the saved photo from the newest `retrievedAt` round wins, regardless
of argument order (the later argument wins a timestamp tie). Missing or failed
photos in a newer round do not erase an older saved photo. No new name matching
or URL fetching happens. `contact-import.json` retains each round's manifest
digest, retrieval time, saved count and link-file provenance; multiple rounds
copy their links as `photo-links-1.original.json`, `photo-links-2.original.json`,
etc. Only attached, winning images are copied beside the offline dashboard.
Existing single-round invocations and `photo-links.original.json` stay supported.
Combining already saved files grants no authorization to acquire another round.

Without profile IDs, the owner's own Messenger participant slots also appear in
chats. `contacts:self-links` proposes every ID-less slot whose normalized name
equals the owner's supplied name on a private review page (chat label plus the
other participants), and only approved numbers (`all` and `none` allowed) are
treated as the owner:

```powershell
npm run contacts:self-links -- --muse "<muse.private.json>" --name "<your display name>" --output "<fresh-existing-external-directory>"
npm run contacts:self-links -- --candidates "<dir>\self-link-candidates.json" --approve all --output "<new self-links.private.json>"
npm run contacts:csv -- ... --muse "<muse.private.json>" --self-links "<self-links.private.json>"
```

The file (`kind: owner-confirmed-self-slots`) is bound to the Muse snapshot digest
and each exact slot and name; drift, a slot that is also photo-linked, or a
different snapshot fails the preview. Approved slots are omitted from the graph;
unapproved same-name participants stay. The preview copies it as
`self-links.original.json` and records it under `ownerConfirmedSelf` in
`contact-import.json`.

The owner later directed: "just assume that anyone with my exact name is me". For
that standing rule, save the name once instead of reviewing slots:

```powershell
npm run contacts:self-links -- --owner-name "<your exact display name>" --output "<new self-links.private.json>"
```

The file (`kind: owner-name-rule`) is not bound to one snapshot: every
participant whose NFKC, whitespace- and case-normalized name equals it is omitted,
in any snapshot, including reported profiles. Near matches stay, and an exact
match that is also photo-linked fails the preview. `ownerConfirmedSelf` records
the rule with `slots` and `museInputDigest` as null.

### People across chats and sources

The owner directed that nodes be people, not chats: "We shouoldn't have duplicaed
nodes even though we contact in different places." Without native IDs, the graph
never joins by name unless the owner saves the same-name rule below.
`contacts:people-links` proposes candidates on a private review page:

- ID-less, non-owner Muse slots with the same normalized name in different chats.
  A name that appears twice in one chat is visibly two people and is never
  proposed; a people file joining two entries of one chat fails.
- A Gmail correspondent whose address is saved on exactly one CSV contact whose
  name is unique in the CSV and equals that slot name. Shared contact names are
  never used as a bridge.

```powershell
npm run contacts:people-links -- --muse "<muse.private.json>" --gmail "<gmail-observations.json>" --contacts "<contacts.csv>" --self-links "<self-links.private.json>" --output "<fresh-existing-external-directory>"
npm run contacts:people-links -- --candidates "<dir>\people-link-candidates.json" --approve all --output "<new people-links.private.json>"
npm run contacts:csv -- ... --gmail "<gmail-observations.json>" --people-links "<people-links.private.json>"
```

Only approved numbers (`all` and `none` allowed) join. Each person
(`kind: owner-confirmed-people-links`) lists exact members: a Messenger/Instagram
chat slot with its name, or a Gmail address. A member that no longer matches, is
one of the owner's own entries, appears in two people, or a person with two
different photos fails the preview. Joined nodes take the confirmed name and every
member's chats, so recency is the latest across sources.

The owner then directed a standing rule: "Just assume that same name = same
person. Unless explicitly stated otherwise". Save it in the owner name rule file,
listing any names that are really different people:

```powershell
npm run contacts:self-links -- --owner-name "<your exact display name>" --same-name-people on --separate-names "<Name A;Name B>" --output "<new self-links.private.json>"
```

With `sameNamePeople`, every build joins Messenger/Instagram entries whose
normalized names match, in any snapshot, without a review page. A name stays
separate when it is listed in `separateNames`, appears twice in one chat, carries
two different reported profiles on one platform, spans two confirmed people, or
would combine two different photos. Approved people links still apply first, and
the joined node notes the rule. Gmail entries have addresses, not names, so they
join only through approved people links or a same-as name below.

The owner then asked for "a way to exclude people easily" and "a way to combine
entries", e.g. a handle that is really a named person. Google Contacts has no
nicknames or social links to bridge such handles, so these are owner decisions.
Each person's panel in the chart has **Hide from chart** and **Same person as …**
→ **Combine**; the **Hidden from chart** list offers **Show** and **Separate
again**. Those choices are kept in this browser's local storage as hashed name
tags (no names) and apply to every dashboard opened in the same browser. To keep
them across browsers and rebuilds, save them to a new owner name rule file. The
page applies the same guards as the model: a name that more than one person in
the chart has cannot be combined (hiding it hides all of them), and entries with
different photos, a shared chat, profiles on one platform or two confirmed people
are refused and counted rather than combined.
`window.heartbeatChartEdits()` in the page console lists the current choices:

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --hide "<Name A;Name B>" --show "<Name>" --same-as "<Other name=Person name;other@example.com=Person name>" --not-same "<Other name>" --output "<new self-links.private.json>"
```

`hiddenNames` people stay in the data but start hidden. Each `sameAs` row joins
one chat name or Gmail address to the named person's entries, even with the
same-name rule off. When the named person has no other entry, the alias still
shows under that person's name. Rows cannot chain, name the owner or use a `separateNames`
name. The same guards apply, so a same-as that would combine namesakes in one
chat, different reported profiles or photos, or two confirmed people stays apart
and the chart counts it. Each update writes a new file and leaves the old one.

### Businesses

The owner asked to "exclude businesses", "or at least be able to categorize and
filter them", with Google Contacts as "more of a source of truth" and a local
copy as well. The chart marks a person as a business, in this order:

1. **Google Contacts.** A contact filed under a label named `Business` (or
   `Businesses`), or saved with a company and no person's name, is a business.
   This cannot be overridden in the chart; change it in Google Contacts and
   export again. A name or address counts only when every contact carrying it is
   a business. A person saved with their employer stays a person.
2. **Owner choices.** **Mark as business** / **Not a business** in a person's
   panel are kept in this browser like hide and combine. Save them to the name
   rule with `--business "<Name;address>"` and `--person "<Name>"`; choosing one
   removes the name from the other list, and a name cannot be in both.
3. **Guess.** A Gmail-only correspondent with no saved contact name, whose every
   address is a role mailbox (`noreply`, `orders`, `info` …) or comes from a bulk
   mail subdomain of an organization (`mail.shop.example`, `e.brand.example` …,
   not a provider such as `mail.com` or a school), is shown as a guess.

Businesses start filtered out of the chart; **Show businesses** brings them back,
and the **Businesses** list names each one with its basis.

```powershell
npm run contacts:self-links -- --update "<owner name rule.json>" --business "<Name;shop@example.com>" --person "<Name>" --output "<new self-links.private.json>"
```

`contacts:csv --gmail` reads the saved Gmail observations. People are the to/cc
addresses of messages the owner sent, minus the account, the owner's sending
addresses and any extra own addresses saved with
`contacts:self-links --owner-name "<name>" --owner-emails "<a@x,b@y>"`.
Addresses that only wrote to the owner are counted but not shown, so newsletters
do not become people. Messages are grouped by their exact set of non-owner
addresses, hidden ones included; only a message with exactly one is one-to-one, so
newsletters or lists that include a person stay group email. The as-of is the end
of coverage. An address saved in the contacts CSV under exactly one contact name
takes that name, matched exactly or, for gmail.com, ignoring dots and `+tags` as
Gmail does. Named addresses listed on one saved contact always show as one person,
so one email to several of them is not mistaken for namesakes. With the same-name
rule on, a contact name also joins same-name chat entries, under the usual guards.
A same-as row may name an address, which then joins that address. An address saved under
two different names stays unnamed, and one saved under the owner's name is the
owner's and is hidden. The preview copies `gmail.original.json`
and `people-links.original.json` and records `gmail` and `ownerConfirmedPeople`
in `contact-import.json`.

Optionally add `--gmail-names "<saved-header-names.json>"` beside `--gmail`
to label email-only people from already saved Gmail header metadata. This
dedicated input has `schemaVersion: 1`, `kind: gmail-display-names`,
`connector: gemini-app-gmail-extension`, `window`, `retrievedAt`, `completeness`,
`gaps`, and `entries[{address, displayNames, emailsChecked}]`; it is not the
Gmail observations format or a generic manual handoff.
One consistent nonblank display name labels an otherwise unnamed correspondent
on nodes, group-email labels and chat member lists. Contacts names take
precedence, including ambiguous Contacts evidence; conflicting or empty Gmail
names keep the address. Header names never participate in same-name merging,
owner recognition or business inference. Details retain the address and note
Gmail-header provenance; explicit owner-confirmed identity links still apply.
The preview copies exact bytes to `gmail-names.original.json`.
`contact-import.json.gmailNames` preserves the digest and original-file reference and
reports `applied` (distinct displayed addresses labeled), `conflicting` and
`empty` (distinct input addresses with multiple or no nonblank names).
Repeated address rows are combined before assessing consistency, never
last-write-wins. With no flag, labeling and identity behavior stay unchanged.
This is a private local-file input, not permission to retrieve additional fields
or accounts; all existing importer guards remain unchanged.
The discriminator fields and entries are validated: addresses are plain emails,
`displayNames` is an array of strings (blank strings are allowed, names are at
most 200 characters), and `emailsChecked` is a nonnegative safe integer.
At most 1,000 entries and 1,000 names per entry fit the existing 10 MB UTF-8 input
bound. Optional `window`, `retrievedAt`, `completeness`, `gaps` and `dataClass`
values have no specified shape: they are preserved only in byte-identical private
original input, not shape-validated, displayed or interpreted as timestamps,
coverage, identity or trust evidence, and are not projected into reports.
Name consistency uses the existing NFKC, whitespace and case normalization,
but addresses remain distinct; Gmail dot/plus aliases are not merged by this input.
Browser-persisted hide, business and combine choices for header-labeled people
remain keyed to the original mailbox, including exports to the owner name rule.
Changing a saved Gmail display name cannot inherit another person's edits.

## V0 collection runbook

Repeat a collection with this sequence. Every run is owner-invoked and bounded:
approve the source, account, fields, period, time zone, record budget and output
folder first, per [`contacts-retrieve`](../../.github/skills/contacts-retrieve/SKILL.md)
and the [privacy boundary](../privacy.md). Run each source in its own child chat so
its signed-in browser canvas stays separate. Outputs go to a fresh folder outside
Git, for example `%LOCALAPPDATA%\Heartbeat\<area>\<run>`. Report results only as
counts; never paste names, IDs or records into chats, PRs or Library.

| Source | Route | What to do | Result of the 2026-11-26 run |
|---|---|---|---|
| Google Contacts | Owner export | Export contacts as Google CSV and pass it to `contacts:csv --input`. | Imported; identity snapshot only, no activity. |
| Google Messages | Owner-signed-in Messages for web canvas | Follow [Google Messages Web](#google-messages-web-current-canvas-path): read only metadata DOM nodes, including approved group display names/null when unnamed in `observedUiMetadata.groupThreads[]`; scroll the real history scroller and label inferred dates. Save `*.private.json` observations. | 14-day metadata for up to three approved conversations; participants unlinked; no-progress scrolling is not proof of full history. |
| Messenger (Muse) | Owner-signed-in Muse canvas | Ask Muse for metadata-only JSON (chat type, reported chat ID, participant names/IDs, latest sent time, group `records[].groupName`/null when unnamed) for the approved period/fields, excluding chats already saved; reconcile pending requests before resending. Save as `muse-reported-chat-recency` and validate with `contacts:csv --muse`. | 9 chats (7 group, 2 one-to-one), Muse-reported and unverified; names only, no profile IDs. Archived chats, message requests and communities unchecked. |
| Instagram (Muse) | Muse | Same request once Instagram is connected in Muse. | Not connected; owner must connect it in Muse. |
| Gmail | Preferred: official `gwscli` `METADATA_ONLY` | See [Gmail](#gmail). Needs the Desktop OAuth client JSON downloaded from the owner's Cloud project, then `gwscli auth setup` and sign-in. | Setup incomplete. Fallback used Gemini in Gmail with explicit `after:`/`before:` ranges: 100 metadata rows (timestamp, direction, addresses), no provider IDs, completeness unknown, older part of the period not covered. Saved with `contacts:retrieve-save` (exit 2, partial). |
| Facebook photos | Owner-signed-in Facebook canvas | Follow [Current profile pictures](#current-profile-pictures); save with `contacts:photos`. | 19 friend photos saved with native friendship evidence. |

Then build the private preview into a fresh folder:

```powershell
npm run contacts:csv -- --input "<contacts.csv>" --observations "<messages.private.json>" --muse "<muse.private.json>" --photos "<profile-photos.json>" --photo-links "<photo-links.private.json>" --self-links "<self-links.private.json>" --gmail "<gmail-observations.json>" --people-links "<people-links.private.json>" --time-zone America/Los_Angeles --output "<fresh-existing-external-directory>"
```

Before that, generate and approve [people links](#people-across-chats-and-sources)
so one person appears once across chats and Gmail.

Exit 2 is the expected partial result. Check it by counts in
`preview\dashboard.html` (nodes per ring and kind, attached photos), then open it
locally. Known owner actions that would improve the next run: download the Gmail
OAuth client JSON, connect Instagram in Muse, and review photo-link candidates.

## Google client and authentication evidence

Keep these two clients distinct:

| Client | Verified evidence | Remaining work |
| --- | --- | --- |
| Community `gws` (`googleworkspace/cli`), locally installed 0.22.5 | Public schemas and offline GET serialization support People/Gmail field masks. A credential-free login preflight stops with `No OAuth client configured`, exit 2, before browser sign-in. | Owner-approved future full People API transport after official search limitations were verified. Refresh is deferred; no live API acceptance or account read has been proved. |
| Official Google `gwscli` | Installed Windows client reports `1.0.6.1026726559`. Offline help and contact-search output schema were inspected. Personal mode client registration/sign-in is acceptable normal setup; no application needs to be built or published. | Actual People commands provide profile, contact search and directory search, not a full contact list/sync operation. Contact search exposes names/emails only, capped at 30 results, without provider IDs, phone numbers or pagination/sync evidence. Authentication and live retrieval remain unverified. |

The official [Personal mode setup](https://developers.google.com/workspace/guides/workspace-cli#personal-mode)
is a simpler authentication candidate than manually configuring a consent screen.
It still registers an OAuth client; it is not a bundled-client, setup-free login.
The documentation rechecked on 2026-11-26 explicitly says to click **Create
Client**, download the client secret JSON and register it with `gwscli auth
setup`. The official user guide likewise describes bring-your-own-client or
bring-your-own-token authentication; it does not establish an automatic
client-file-free login. Do not request pasted credentials/tokens as a workaround.
Any viable route must use normal client setup/sign-in and minimum service scopes, not
all-service authorization. Registration, API enablement and sign-in are separate
owner actions, not authorized by this research.
People commands are documented as Developer Preview requiring an enrolled Cloud
project. A complete contact snapshot with native pagination/sync has not been
verified merely from documented contact search. Official `gwscli` uses
Google's Workspace MCP-backed commands (People uses the People API directly);
do not assume its commands accept community `gws` masks or have identical
processing/output behavior. Gmail, Calendar and Drive access for a general
coding agent is not evidence of a metadata-only Heartbeat operation or permission
to retrieve additional services.

**Executed offline proof for community `gws`:** `people.people.connections.list`
serialized a contact-only request with `pageSize=10` and
`fields=connections(resourceName,emailAddresses(value),phoneNumbers(value)),nextPageToken`.
Gmail list serialized IDs/thread IDs plus continuation; a synthetic-ID get
serialized `format=metadata`, headers `From,To,Cc,Bcc,Date` and
`fields=id,threadId,labelIds,internalDate,payload(headers)`.
All three returned `dry_run:true`, GET, no body, exit 0. This proves request
forwarding, not live retrieval or completeness. The installed release resolves
OAuth client credentials before login and also adds identity scopes even with
custom source scopes; inspect that behavior before approving sign-in.
No credential or actual account binding belongs in this plan.

**Executed offline proof for official `gwscli`:** `version`, `people --help`,
`people search_contacts --help` and `people search_contacts --schema` ran without
source reads. Available People commands are `get_user_profile`,
`search_contacts` and `search_directory_people`. `search_contacts` accepts a
query and `maxResults` (default 10, maximum 30); its response is
`results:[{name,email}]`. No phone number, stable provider contact ID, page
continuation or sync token is exposed, and no field-mask flag is listed.
This verified command cannot supply the proposed complete phone-linked contacts
snapshot. Do not sweep search queries and call the union a complete sync.
Native People `people.connections.list` remains the full-snapshot API candidate;
using another client/transport requires an explicit route decision, not silent
substitution or token extraction. No contact, profile or directory query ran.
Subsequent inspection commands disable optional usage telemetry with
`GWSCLI_TELEMETRY_ENABLED=0`.

Sources: [pinned community README](https://github.com/googleworkspace/cli/blob/v0.22.5/README.md),
[pinned auth implementation](https://github.com/googleworkspace/cli/blob/v0.22.5/crates/google-workspace-cli/src/auth_commands.rs),
[official CLI guide](https://developers.google.com/workspace/guides/workspace-cli),
[official CLI user guide](https://dl.google.com/workspace-cli/README.md).

## Android texts: SMS/MMS first

### Google Messages Web: current canvas path

The owner selected the first-party Google Messages Web canvas as the near-term
trial, ahead of building a bridge. A separately bounded UI approval may allow
incidental client rendering of bodies/previews while saving metadata only; see
the [manual policy exception](../privacy.md#owner-authorized-manual-v0-retrieval).
The owner controls sign-in/pairing and may delegate bounded conversation
navigation. The owner explicitly accepted incidental read-marker effects for
the trial; do not treat unread state as a blocker after that approval. This does
not permit sending, deletion or other source/API mutations. Do not extract
cookies or inspect raw app/network state.

Include group chat display names in the default bounded field/approval proposal.
After approval, explicitly extract and save `observedUiMetadata.groupThreads[]`
with `threadUiId`, `groupName` (null when unnamed/unavailable) and optional
`memberNames`, under the existing preview contract. Reference only distinct
declared group threads within the three-thread budget. Group/member names are
private display metadata, never identity matches/merges, verified membership or
direct interaction evidence. Exclude one-to-one titles, bodies, snippets, email
subjects and attachments; incidental rendering does not permit their extraction.
Omitted metadata remains valid for older files. This adds no `ManualRun` fields,
converter/importer permissions or real-run approval, and Google Messages is not
retrieved through Muse.

An owner-authorized structural probe reached the conversation-list DOM.
`mws-conversation-list-item` exposes conversation links and test attributes;
`mws-relative-timestamp` exposes display-time markup. An opened thread also
exposes `msg-id` matching `data-e2e-message-id`, `is-outgoing` and
`data-e2e-message-rcs` markers. These are verified DOM metadata capabilities,
not a complete provider schema or certified cross-session native ID mapping.
This demonstrates a usable authenticated UI, not a saved message-level handoff. The current list does not
itself establish exact message timestamps, outgoing direction, sender IDs,
SMS/MMS/RCS transport or complete history. Do not treat its latest activity as
the owner's last sent message. Inspect only selected metadata nodes, never
snippets/bodies or a whole-page snapshot.

Use the browser's configured IANA zone without asking a preference question.
Partial dates/times, virtualized/off-screen records and absent native IDs remain
gaps. A browser-local save must use owner-selected storage outside Git and must
not pass records through chat, tool logs or Library. UI-local IDs need a reviewed
immutable snapshot namespace; they are not provider IDs or cross-run sync keys.
The bounded extractor can prepare a private v1 partial thread-reference
projection in page memory. Exact dated message timestamps and sender/direct-
recipient evidence remain unverified, so no message events or "Last messaged"
date are fabricated. The observed bubble timestamp markup supplies a clock
label without a full date; attempts to expose metadata controls did not establish
a reliable details operation. Keep this as a concrete UI gap, not an assumed
impossibility or a successful message-history retrieval.

**Executed scrolling finding:** moving the actual message-list scroll container
to its upper boundary loaded older messages. The client enlarged the scrollable
history and restored the viewport anchor afterward. The initially rendered set
was not a provider history limit; stopping there before testing pagination was
an incomplete retrieval attempt, not evidence of a fourteen-day restriction.
Find the actual scroll container among the list's ancestors and descendants by
its layout/overflow metrics rather than assuming the document scrolls. Retain
that element while connected and rediscover it if the client replaces it.
Cache selected metadata before and after each bounded
scroll and deduplicate by snapshot-scoped UI IDs. Stop at the approved budget,
a supported date boundary, or a verified no-progress result; record remaining
history as unknown rather than silently claiming completion.

Date-divider labels may omit the year; display clocks and divider text are
separate evidence. Preserve their original metadata labels locally rather than
silently inventing a year, exact instant or a shared timestamp for every message
in a group. A bounded metadata-only observation file can retain UI message IDs,
outgoing/RCS flags and selected date nodes beside the canonical projection.
Mark unresolved window membership explicitly; those observations are not
validated in-period events.

**Owner-approved date inference:** calendar-day assessments are useful even when
native exact timestamps are unavailable. A browser-local trial inferred days
from selected date dividers, the fixed browser-zone as-of and reverse
chronological traversal. Preserve raw labels per conversation and bind them to
snapshot-local rows; a truncated viewport before its first usable divider stays
unknown. Labels captured after navigation only support their observed viewport,
not unavailable earlier dividers. Never reconstruct original labels from inferred
dates.

For yearless month/day labels, choose the latest past year compatible with the
displayed calendar date/weekday and the next newer divider. Record that heuristic
as an assumption, not independent year verification. Respect explicit years and
reject impossible dates or weekday mismatches. Today/yesterday and weekday-only
labels use the same fixed date context; do not silently rebase an immutable run
to a later capture day. Synthetic checks exercised current-year labels, year
rollover, explicit years, weekday mismatches and impossible calendar dates.
These are parser checks, not native timestamp or complete-history proof.

Retain inferred local date, basis, temporal precision, year-verification status
and the day's `[local midnight,next local midnight)` instant range. Compare that
range with the requested window: wholly inside, disjoint, overlapping a boundary
or unknown. Boundary overlap is not proof that the message itself is in-period.
Preserve these labels in a separate metadata subset; do not fabricate midnight
events or promote inferred records to complete coverage. Outgoing UI flags still
do not establish successful sending, direct recipients or a verified
per-person "Last messaged" date.

A fourteen-calendar-day request uses the existing `custom` period: browser-zone
midnight thirteen days before today through the fixed as-of. Use a fresh capture
and output; never relabel an earlier thirty-day snapshot. Declaring this window
does not establish that undated UI observations belong inside it.

A synthetic download-routing probe reached Downloads without adding a Library
file. Subsequent owner-local file verification established an automatic download
and publication path in this client; a file-picker hop is not inherently required.
Verify routing with synthetic data before private exports on another client.
Process only the exact named download into the fresh external private input
folder, preserve original bytes, and reference that saved evidence from the
separate canonical projection. A native picker remains a fallback, not another
privacy questionnaire. Never route records through tool responses or Library.
Validate/publish with `contacts:retrieve-save` and verify the local file/bundle
before claiming persistence. A partial handoff proves selective metadata
retrieval, not complete interactions, per-person attribution or the last
successfully sent direct message.

### Unofficial protocol: aspirational libgm path

`mautrix/gmessages` is a Matrix puppeting bridge; `pkg/libgm` implements the
underlying Google Messages Web protocol. Its roadmap includes SMS/message
content and RCS replies/reactions/read receipts. This is stronger evidence of a
personal/RCS route than a Business messaging API, but not a verified local trial.
No root or new Google Cloud OAuth client is part of the documented bridge login.

Important current qualifications:

- The project's authentication documentation says QR login appears to have been
  killed. Its current Google-account path extracts browser cookies and pairs by
  phone emoji confirmation; that credential-extraction route is not permitted
  by this manual skill. Do not install the Matrix bridge or disable browser
  credential protections as a workaround.
- `ListMessagesRequest` accepts a conversation ID, count and cursor; list
  conversations accepts count/folder/cursor. No metadata field mask is present
  in the inspected request schema. Responses contain message content, media,
  subjects and conversation previews. The canvas rendering exception does not
  authorize these content-bearing RPC reads.
- The protocol separates list operations from sending, message-read, typing and
  update operations. A future local client must avoid mutation/presence paths,
  not assume the full bridge is read-only. Phone connectivity is required;
  returned cursors/counts do not establish complete device/history coverage.
- Several reverse-engineered timestamp/type fields are explicitly uncertain.
  Verify actual units, successful-sent status, sender/recipient IDs, protocol
  mapping and historical behavior before deriving activity.

Keep this as a separately reviewed local-client possibility, not a hosted
service, Matrix deployment or TypeScript backend. Normal first-party canvas
sign-in is currently preferable to copying account cookies into a bridge.

Sources: [project](https://github.com/mautrix/gmessages),
[current authentication](https://docs.mau.fi/bridges/go/gmessages/authentication.html),
[request schemas](https://github.com/mautrix/gmessages/blob/main/pkg/libgm/gmproto/client.proto),
[record schemas](https://github.com/mautrix/gmessages/blob/main/pkg/libgm/gmproto/conversations.proto),
[separate RPC actions](https://github.com/mautrix/gmessages/blob/main/pkg/libgm/gmproto/rpc.proto).

### Selective native Android API alternative

**API route:** an owner-operated Android tool can call `ContentResolver.query`
against `Telephony.Sms` and `Telephony.Mms`. This is a phone-local API, not a
Windows or cloud message-history endpoint. SMS projection can select `_id`,
`thread_id`, `address`, `date`, `date_sent`, `type` and approved SIM evidence
without selecting `body`. MMS needs selected message columns and address-role
rows, never subject or message parts.

**Next investigation:** inspect public documentation/source for existing
export tools, including SMS Backup & Restore, for pre-read field selection,
date/conversation bounds, permissions and local transfer behavior. An export
toggle that merely omits content from the output is not proof the tool avoided
reading content. Verify the actual producer/Android version separately; do not
assume the repository's reference version matches a real installation.

**Proof before a trial:** synthetic query fixtures must show explicit column
projection, `[start,end)` selection, deterministic bounded traversal, sent/
received filtering and no body/subject/part reads. Verify SMS milliseconds
versus native MMS seconds, device-scoped message/thread ID stability, self/SIM
mapping and MMS recipient roles. Ambiguous transport stays unknown/unsupported.

**Fallback:** the selected [SyncTech XML converter](contacts-text-messages.md)
is synthetic-only. Real XML can contain bodies/subjects/media and lacks a
generally stable exported message/thread identity. Prefer a verified
metadata-only exporter; otherwise separately review a raw-content processing
boundary and implementation. A new phone app, ADB/root/database probing, bridge,
pairing, default-app switch or phone-side private staging is not authorized by
this plan. Device acquisition/transfer needs its own reviewed boundary before
the Windows handoff. Deleted, previous-device, restricted and RCS history remain
explicit gaps. No supported general personal RCS-history API was found.

Sources: [SMS columns](https://developer.android.com/reference/android/provider/Telephony.TextBasedSmsColumns),
[MMS](https://developer.android.com/reference/android/provider/Telephony.Mms),
[provider queries](https://developer.android.com/guide/topics/providers/content-provider-basics),
[SMS permission policy](https://support.google.com/googleplay/android-developer/answer/10208820),
[SyncTech fields](https://www.synctech.com.au/sms-backup-restore/fields-in-xml-backup-files/).

## Google contacts

**API route:** `people.connections.list`,
`GET https://people.googleapis.com/v1/people/me/connections`, with
`contacts.readonly`, `sources=READ_SOURCE_TYPE_CONTACT` and
`personFields=metadata,emailAddresses,phoneNumbers`. Restrict the nested response
to needed resource/source IDs, addresses and pagination; exclude names, notes,
photos and unrelated profile fields. The broader synthetic adapter mask is not
permission to retrieve real names.

**Plan:** inspect an existing local client's schema and processing route; use
normal client sign-in only after approval. The first proposed live trial is one
page with at most 10 contacts; further enumeration needs separately approved
bounds. Preserve `nextPageToken`, provider resource names and reviewed account/
self evidence. This is a current identity snapshot as of retrieval: update times
do not establish contact or membership during the last 30 days.

**Proof/fallback:** synthetic requests must exclude unapproved fields and retain
page continuation, budget stops and auth/quota failures. Snapshot pagination
does not prove historical completeness. If no selective client exists, record
the precise setup gap; separately scope client setup rather than building OAuth
inside this skill. CSV/vCard/Takeout needs its own format/content/ID review.

Sources: [People API](https://developers.google.com/people/api/rest/v1/people.connections/list),
[existing Google contract](contacts-google-capability.md).

## Gmail

**API route:** `users.messages.list`, then
`users.messages.get(format=METADATA, metadataHeaders=...)`, using
`gmail.metadata`. Use `fields` to request only IDs, thread IDs, timestamp
evidence and approved headers. Minimum role/time headers are `From,To,Cc,Bcc,Date`;
classification headers are optional, separately approved fields. Exclude
subject, snippet, body, MIME parts and attachments. Address headers can contain
display-name text; parse address/role evidence locally without retaining names.

**Plan:** enumerate IDs, retrieve selective metadata and filter the approved
interval locally. Follow the [existing email timestamp/parser
contract](contacts-email.md), disclose draft/spam/trash treatment, unknown aliases
and hidden BCC, and preserve one event per Gmail message ID.

**Important limitation:** `q` is forbidden with `gmail.metadata`, so finding the
last 30 days may require scanning older messages. Do not broaden OAuth scope
for convenience or stop at an old-looking page: ordering by sent-time `Date`
is not guaranteed. Concurrent changes, missing headers, budget stops and
unavailable history leave coverage partial.

**Proof/fallback:** synthetic list/get requests must demonstrate the exact
header/response allowlist, page tokens, half-open filtering and nonzero partial
outcomes. Without a suitable client, scope separate setup. Muse Gmail access
is a different processing route, evaluated below; MBOX is content-bearing,
not an implicitly authorized fallback.

Sources: [list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list),
[get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get),
[partial responses](https://developers.google.com/workspace/gmail/api/guides/performance#partial-response).

## Personal Messenger

**Finding:** Meta's public Conversations API requires Facebook Page or Instagram
Professional-account access; it does not establish personal Messenger inbox
access. No supported public personal-history API was found. This does not prove
that a first-party Muse connector lacks personal access.

**Plan:** investigate Muse's actual connector descriptions/schema without account
reads. Require stable message/thread/sender IDs, timestamps, pre-read field
selection, date bounds, pagination, historical limits and explicit errors. A
structured-looking JSON answer or count is not provider record evidence.
In a capability-only inquiry, Muse reported a first-party `messenger_read`
connector with bounded reads and retained snapshots, but fixed outputs containing
bodies/attachments and no demonstrated field mask. This is a documentation lead,
not executed schema or source-record proof. Content exclusion is still unresolved.

**Fallback:** investigate an owner-created export that excludes content before
acquisition. If none exists, identify the separate raw-content processing
decision and producer/identity/overlap review needed for a local route. The
[existing Messenger converter](contacts-messenger.md) remains synthetic-only.

Source: [Meta Conversations API](https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations.md/).

## Personal WhatsApp

**Finding:** the documented Cloud API is the WhatsApp Business Platform, not an
established route to a personal account's history. No supported public
personal-history API was found; business history/analytics is not a substitute.

**Plan/fallback:** investigate metadata-only local export tooling first. Native
Without Media chat exports still contain message text. If selective acquisition
is unavailable, separately review local raw-content processing and an actual
producer/parser contract; do not use business registration, account migration,
linked-device pairing or unofficial session extraction. The [synthetic TXT
profile](contacts-whatsapp-format-gate.md) does not certify a real producer or
another platform. Require timestamp/sender evidence, stable archive bindings,
overlap tests and explicit missing/deleted/linked-device history limits.

Source: [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform.md/).

Muse reported that its WhatsApp connection covers the owner's conversation with
Muse, not the owner's other chats/groups. That is not personal-history coverage.

## Personal Instagram DMs

**Finding:** the public Instagram messaging API is Business/Creator scoped,
not a demonstrated personal-account DM-history route. Muse reported a separate
`instagram_messages` connector with inbox/thread/date searches and cursors.
Personal-account eligibility, a complete structured record schema, metadata-only
field selection and historical coverage have not been verified. Its reported
bulk-export restriction also needs precise operation-level limits.

**Plan/fallback:** inspect the real read-operation schema without source reads;
require stable message/thread/sender IDs, timestamps, selected fields, bounded
pagination and explicit gaps. Owner-approved Muse metadata processing removes the
former cloud-policy incompatibility, not the content-selection/evidence gaps.
If selective personal retrieval is unavailable, investigate export alternatives
and separately review any raw-content processing boundary. The existing v1
source/channel enums do not include Instagram; do not relabel its records as
Messenger or fabricate saver receipts. This plan does not extend those enums.

Source: [Instagram messaging API](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api/).

## GroupMe

**API route:** official documentation covers `GET /groups`, `GET /chats` and
`GET /groups/:group_id/messages`. Group messages expose provider IDs and epoch
timestamps; use `before_id` to page backward, up to 100 messages per page.
For forward traversal, `after_id` avoids `since_id`'s documented skipping of
intervening messages.

**Plan:** first verify whether a supported endpoint/client excludes names,
descriptions, previews, text and attachments before fetching. The inspected
reference documents content-bearing responses and no general field mask;
`omit=memberships` does not remove previews. Post-read stripping is insufficient.
Community documentation describes direct-message retrieval, but that endpoint
was absent from the current official reference inspected; verify it separately.

**Proof/fallback:** if selective retrieval is supported, test bounded traversal,
actual IDs/times, direct/group distinctions and unknown historical membership.
Otherwise request provider support or identify a separate local content-processing
decision. GroupMe is outside the approved source-category list and current v1
source/channel enums: source approval and reviewed contract support are separate
prerequisites. Keep a plan-level unsupported entry, not a fabricated v1 receipt
or a Messenger/SMS relabel. This change does not add GroupMe to the saver.

Sources: [official API](https://dev.groupme.com/docs/v3),
[community direct-message documentation](https://groupme-js.github.io/GroupMeCommunityDocs/api/dms/).

## Muse in a canvas or on a device

Muse deserves capability investigation: first-party connectors may expose
access unavailable through public APIs. Official architecture documentation
describes connectors and Gmail read access. Official Mac documentation confirms
read-only local-app access, including Messages; it does not establish Android
SMS/MMS/RCS support. Third-party reports of an Android SMS connector are leads,
not verified operation/field/history evidence.

**Processing finding:** Muse's documented core runs in a cloud VM. Its privacy
policy includes connected-device data in interactions, and its architecture
describes inference/telemetry outside the VM and an email classifier model.
A local app, browser canvas, read-only permission, JSON output or training
opt-out does not establish local-only processing. No supported on-device-only
mode was verified. The owner's revised manual policy permits specifically
approved Muse cloud/AI processing of metadata for a bounded run. Cloud processing
is therefore not itself an unsupported capability for that approved route.
This does not establish metadata-only access, stable records or complete history.
Muse-reported capabilities are leads, distinct from executed client schemas.

**Safe next inquiry:** use only public documentation or connector schemas:

> Do not access connected accounts, devices, personal records or existing
> private conversations. Describe documented Messenger, Gmail and Android text
> read operations, field selection, IDs, date filters, pagination, history
> limits and processing/storage locations. Include only synthetic example data
> and identify unverified capabilities.

Actual schemas, deterministic source evidence and processing support must pass
before a live trial. Asking Muse to retrieve real records is not authorized by
this inquiry or the policy change alone. Approve the exact processor, source,
fields and finite bounds separately; authentication alone is insufficient.
The content-exclusion rule and private-import guards are unchanged.
An open Muse page, a filled composer or a clicked send button is not retrieval
evidence. Verify submission, delivery/failure status and the response associated
with the exact new inquiry without reading unrelated private history. A schema
question is still only investigation; distinguish it from a source call and a
verified private export.
The client displayed an optimistic sending state for a schema inquiry that was
not present after refresh. This is a concrete delivery problem, not evidence
that an Android connector exists or lacks metadata projection. Reconcile an
uncertain submission before retrying; never report Muse data collected from a
pending bubble, an interface check or an unpersisted request.

Sources: [Muse architecture](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse),
[privacy](https://muse.ai/privacy),
[Mac device access](https://www.meta.com/help/superintelligence/1126304576638594/),
[connector guidelines](https://platform.muse.ai/docs).

## Bounded trial and completion criteria

**V0 recency proposal:** derive "Last messaged" from the last observed
successfully sent direct message, not a received-only update, group/broadcast
activity, draft, failed send or scheduled-but-unsent message. Message text is
not needed. Require outgoing/sent and direct-recipient evidence; unknown
classification/identity/history remains visible. This is activity recency, not
an inferred meaningful interaction or relationship-quality score. Keep the
manually confirmed meaningful-connection date separate; retrieval does not
automatically reset it. This proposal does not change reducers or their policy.

For a later approval proposal, use the existing `PeriodRequest` preset `30d`,
an explicit IANA zone and as-of fixed at run start; retain its resolved
`[start,end)` semantics. Suggested per-source ceilings: 50 enumeration pages,
5,000 scanned records and 6,000 API calls. These are proposals, not implemented
saver controls or current approval. The acquisition route must enforce every
approved ceiling, counting scans outside the requested interval, detail calls
and retries. Stop on the first exhausted ceiling and preserve partial evidence.

Choose fresh private external local output outside Git. Do not enable or require
data-at-rest encryption, ACL/share/sync/backup audits or a fixed retention/deletion
date for manual retrieval. Preserve provider TLS and built-in credential handling.
Keep exact account/device references, approvals, address/header evidence and
operational files only in the approved private output/processing route. Never put
them in this plan, Git, Library, ordinary chat or logs. Muse processing must be
specifically approved; no source setup, sending or scheduling is implied.

For supported v1 sources, publish projected `ManualRun` metadata through
`contacts:retrieve-save`, with actual operation/response references, IDs,
timestamps, roles, coverage, gaps and cursors. Test the route synthetically
before separately approving real acquisition. Preserve saver exits 0/2/1;
an unavailable source is unknown, not zero. The plan is complete when each source
has a verified selective route or a precise alternative/decision, not when all
accounts are connected. Live retrieval ends at the immutable local handoff;
private converters, imports, aggregation and rendering remain disabled.
