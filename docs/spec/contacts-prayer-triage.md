# Heartbeat private prayer triage: CONTACTS-029

Implemented: user-invoked, synthetic-only local JSON requests, append-only updates
and editable ordered plans through `contacts:prayer`. This is a separate overlay
over [original curated notes](contacts-curated-records.md), not a collector,
outreach exporter, hosted interface or recurring job.

**No real notes or prayer content are authorized.** CONTACTS-010's approved
[metadata policy](../privacy.md) excludes this content. A separate owner-approved
content boundary, exact source/run authorization and enforceable local protection
and retention/deletion controls are still required. Engineering decisions below
do not grant privacy consent. Do not prepare real requests or relabel real data
as synthetic; validation cannot establish text provenance.

## Synthetic local workflow

Collect synthetic inputs, register canonical people/households with
`contacts:review`, then capture the original synthetic notes with
`contacts:curate`. No source/account/device/browser access is needed or implied.

Keep a **synthetic** request in ignored `.private\contacts\` or an external
synthetic temporary directory. Request and operation shapes:
[`prayer.ts`](../../src/contacts/reports/prayer.ts); runnable examples:
[`prayer.test.ts`](../../src/contacts/reports/prayer.test.ts).

```powershell
npm run contacts:prayer -- --inspect .private\contacts\prayer\request.json
npm run contacts:prayer -- --request .private\contacts\prayer\request.json
```

Inspection is read-only, needs no
operations/reason/preconditions and creates no store. Before each mutation copy
`revision` to `expectedRevision` and `curatedDigest` from fresh inspection. The
digest binds the exact in-memory curated revision/records, canonical mapping digest
and collection digest. It prevents editing against evidence that changed before
the read; it is not a cross-file transaction or protection against later changes.
Reinspect after source/identity/curation changes. Missing evidence/references,
malformed JSON, unknown fields, stale preconditions and lock/storage failures
fail explicitly, never as an empty successful result.

## Operations, evidence and status

IDs match `[a-z][a-z0-9-]{0,95}`. Reference arrays must be duplicate-free.

- `request`: immutable, cites at least one existing original note, and starts
  with unknown status. No text extraction or invented circumstance; an unknown
  `recordedOn` stays null.
- `update`: append-only, cites at least one note and preserves prior updates and
  the original request. A correction is another update.
- `plan`: explicitly creates/replaces an ordered list of existing requests.
  Removing a request from a plan does not delete or resolve it.

Statuses are `unknown`, `active`, `paused`, `answered`, `resolved`. Only an update
with an explicit status **and** `statusConfirmed: true` changes status. The
caller must have the user's explicit statement/confirmation; it is not permission
for an assistant to confirm its own inference. Ambiguity is recorded with
`status: null, statusConfirmed: false`, never a guessed status. Missing confirmation,
unsupported statuses and a claimed status with false confirmation are errors.

Inspection returns the last explicitly confirmed status (unknown initially).
`needsStatusReview` and a brief `statusQuestion` ask for explicit confirmation
when no status is confirmed, the confirmed status is unknown, or the latest
update is ambiguous. A later ambiguous update preserves the last confirmed status
but asks again; a later confirmed update clears that question. Neither request age,
past appointment dates, elapsed time, source activity nor plan edits answer or
resolve a request. Capture instants are separate from recorded calendar dates;
an unknown original date remains null rather than today.

Each derived request includes its referenced `originalNotes`, with unchanged
text, capture/encounter dates and original canonical household/person references.
Updates can reference additional notes. Interpretation remains separately
identifiable as request/update text; a note reference proves traceability, not
that a paraphrase is semantically correct. The user must review that grounding.
No person/household association, belief or priority is inferred. Alias/split
resolution uses the returned canonical view without rewriting original references.
Plans select/order existing requests only; cadence and priority are user choices.

## Persistence, private output and recovery

`prayer.json` keeps a monotonic revision and append-only transaction history
(input digest/revision, reason, operations). Original curated/collection/mapping
files are never modified. An exclusive `prayer.lock` and exact revision
precondition protect one transaction; failures leave the previous snapshot
unchanged. After uncertain completion inspect before retrying; stale locks
follow the [shared recovery rule](contacts-technical-spec.md#local-execution-and-interpretation).
No automatic recovery replays an update.

Use a separate prayer directory under `curated` (for example
`<managed-store>\curated\prayer`) or an external sibling; never put it in a managed
source root, `cache` or `derived`. CONTACTS-032 preserves the opaque curated
directory, not unclassified root prayer artifacts. Its source-metadata purge
does not implement prayer-content retention/deletion. No real store is enabled.

Output uses the shared resolved-path boundary (inside this checkout only ignored
`.private\contacts\`; external synthetic folders allowed). Reserved
`prayer.json`, `prayer.lock` and atomic temporary filenames are rejected as Git
delivery candidates. These guards are not ACL/encryption or payload scanning.

The CLI returns JSON headed **Heartbeat private prayer triage**, labeled
`audience: private-local-only`. **All stdout, originals, updates, plans, reasons
and status questions are private local content, not outreach-safe output.**
Do not paste them into PRs, public files, messages or audience drafts. This module
offers no outreach/send/export operation or audience/recipient fields. Curation
inspection does not load the prayer overlay; downstream outreach must likewise
not load it or reuse these fields. A future separately specified outreach workflow
must use an allowlisted projection excluding all prayer/note content by default;
this item grants no sharing consent.

Source statuses, errors, coverage, reconciliation findings and binding digests
travel with inspection. Exit 0/2 preserves complete/partial identity-inspection
semantics; a successful prayer transaction does not claim complete source access.
Exit 1 is fatal; stderr exposes only bounded error codes, not paths/content.
Private requests fail before evidence/path reads or output creation. There is no
approval flag, account access, network transport, sending or schedule creation.
