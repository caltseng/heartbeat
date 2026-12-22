# Heartbeat private prayer triage: CONTACTS-029

`contacts:prayer` is a synthetic-only overlay of append-only updates and ordered
plans over [original notes](contacts-curated-records.md). [CONTACTS-010](../privacy.md)
does not authorize real prayer or note content.

## Synthetic local workflow

Use [shared operating rules](contacts-technical-spec.md#shared-operating-rules).
For synthetic fixtures, import and review identities before saving original
notes with `contacts:curate`. Request and operation shapes:
[`prayer.ts`](../../src/contacts/reports/prayer.ts); runnable examples:
[`prayer.test.ts`](../../src/contacts/reports/prayer.test.ts).

```powershell
npm run contacts:prayer -- --inspect .private\contacts\prayer\request.json
npm run contacts:prayer -- --request .private\contacts\prayer\request.json
```

Read-only inspection needs no operations, reason or preconditions. For each
mutation copy `revision` to `expectedRevision` and reuse `curatedDigest` from
fresh inspection. The digest binds curated revision/records and mapping/collection
digests, not later concurrent writes. Reinspect on any evidence change.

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

Keep a separate prayer directory under `curated` or an external sibling, not
the source root, `cache` or `derived`. CONTACTS-032's purge preserves `curated`;
it does not implement prayer retention. The publication guard reserves
`prayer.json`, `prayer.lock` and atomic temporaries.

The CLI returns JSON headed **Heartbeat private prayer triage**, labeled
`audience: private-local-only`. **All stdout, originals, updates, plans, reasons
and status questions are private local content, not outreach-safe output.**
Curation inspection doesn't load the overlay. Any future outreach projection
must be separately specified and allowlisted, excluding prayer/note content
by default.

Source statuses, errors, coverage, reconciliation findings and binding digests
travel with inspection. Exit 0/2 preserves complete/partial identity-inspection
semantics; a successful prayer transaction does not claim complete source access.
Exit 1 is fatal with bounded error codes, not paths/content. Private requests
fail before evidence/path reads or output creation.
