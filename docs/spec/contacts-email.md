# Heartbeat email: access and adapter (CONTACTS-013/014)

## Capability and authorization

013 selects Gmail API v1 `gmail.metadata`; 014 implements
`scripts/contacts/email.ts`, connector `gmail-metadata-v1`, through injected
synthetic `list/get/now` transport. The CLI is fixture-only: no HTTP, OAuth,
credentials, profile lookup, history sync, sending or scheduler. A non-Gmail
account is unsupported, not permission to select another provider silently.
No connected account or personal email tool was verified by this gate.

The [shared operating rules](contacts-technical-spec.md#shared-operating-rules)
and [CONTACTS-010 policy](../privacy.md) apply. Private requests are denied with
exit 1 / `private_collection_disabled` before fixture/checkpoint reads or output
resolution, after reading the request manifest; direct adapter and fixture
transport calls also deny them. Future real access needs exact source/account
and EACH-run approval, verified Windows protection, backup exclusions,
retention/deletion and separately reviewed transport. Metadata policy does not
authorize MBOX/content processing, broader scopes or browser reuse. Manual
[V0 retrieval](contacts-manual-retrieval.md) is a separate handoff-only route.

## Native request and normalization

Request, config, native projection and parser: [`email.ts`](../../scripts/contacts/email.ts)
(`validateConfig` and the native `object(...)` checks); runnable native shapes:
[`email.test.ts`](../../scripts/contacts/email.test.ts). Rules not visible from
the code shape:

- Only the restricted `gmail.metadata` scope; no body-capable, modify, send,
  settings or full-mail scope. OAuth setup remains separately approved.
- `messages.list` cannot take `q` under this scope, so sent-time bounds are
  filtered locally and enumeration never stops at old dates (list order is not
  sent-time order). Drafts are excluded; spam/trash are listed.
- Unexpected native fields, subjects/snippets/bodies/MIME/attachments,
  malformed sender syntax or unsupported Date forms fail the **entire page**;
  native payloads are never logged. Display names are discarded, never keys.
- One account/message ID is one event with all recipient roles. Thread IDs are
  not complete rosters; RFC Message-ID is not a cross-account key. Never
  substitute `internalDate`, receipt or import time for sent time.
- Self addresses are explicit; no alias, country or name guesses. Hidden BCC
  and absent headers stay unknown. Thread kind defaults to `unknown`; direct
  requires reviewed complete-roster evidence, not two visible addresses.
- List/precedence headers give bulk and Auto-Submitted gives automated;
  interpersonal requires explicit `interpersonalIds`. Labels never prove
  interpersonal activity; conflicting evidence stays unclassified.

Only normalized addresses, IDs, roles, event instants and classifications enter
the v1 handoff. Timestamp/classification diagnostics, native tokens and header
evidence remain private acquisition state, not extra envelope fields.

## Local invocation and files

```powershell
npm run contacts:email -- --synthetic-request .private\contacts\email-request.json
```

Synthetic inputs/outputs
may use ignored `.private\contacts` or an external local directory, not tracked
or public paths. This is not approved real-data storage.

[email-gate.synthetic.json](../../scripts/contacts/fixtures/email-gate.synthetic.json)
is a normalized five-event/two-page fixture, not a Gmail response.

Fresh immutable output contains the shared `handoff.json`, `report.json` and
`request.synthetic.json`, plus `checkpoint.json` (native list token and normalized
accumulator). The generated request preserves the configured period and matching
email/account/connector; collection output stays in the bundle. Exclusive,
fsynced same-parent staging followed by directory rename publishes them together.
Never reuse output or treat `.converter-staging-*` (or older `.email-staging-*`)
as committed acquisition. After
verifying its process stopped, remove only the exact stale staging directory.

Resume with `"previous":"email-acquisition-001\\checkpoint.json"` and a fresh
output. Policy/period/self/review/page-size bindings must match; only `maxPages`
may change. Successful pages accumulate; retries repeat the failed page and
deduplicate IDs. Import the handoff with matching email/account/connector through
`contacts:collect`, never the native checkpoint.

## Cursors, coverage and failures

`nativeCursor.domain` is `gmail.messages.list`; its nextPageToken is neither
`gmail.history.list` nor an importer cursor. Each emitted handoff is one terminal
null-cursor page of the acquired subset. Commit a native page only after every
detail validates; cycles/conflicting duplicates fail. One unsupported header
keeps the whole page pending until input repair or a reviewed parser extension;
do not silently skip it.

All adapter coverage is **partial**, even empty/terminal enumeration. Hidden
recipients, aliases, deleted mail and concurrent changes prevent complete history.
Estimates, budgets and cursor exhaustion are not counts or zero history.
401/403 before observations is `requires_setup`, afterwards partial plus setup
error. Invalid/400 continuation sets `resyncRequired`; start a fresh scan without
`previous`, retaining importer deduplication. Detail 404, 429, 5xx, malformed
metadata and budget exhaustion retain valid pages with sanitized retryability.
No failed-page checkpoint advancement or success-shaped empty result.

Future history sync is distinct: history IDs have gaps and may expire within
hours despite typical week-long retention; history 404 requires explicit
approved-scope full resync. Durable watermark/revision/deletion reconciliation
needs a separately reviewed integration with CONTACTS-021/032. Never count label
changes as messages or erase curated records.

CLI exit **2** persists partial/unavailable outcomes; **1** is fatal input,
private denial or storage failure. This adapter never reports complete/exit 0.
An independently verified empty accessible snapshot could describe only its
reviewed scope, not all-time mailbox history.

## Public evidence

Consulted 2026-11-25, not account-access evidence:
[scopes](https://developers.google.com/workspace/gmail/api/auth/scopes),
[list/search limits](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list),
[get/metadataHeaders](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get),
[formats](https://developers.google.com/workspace/gmail/api/reference/rest/v1/Format),
[message fields](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages),
[profile](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile),
[history](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list),
[sync limits](https://developers.google.com/workspace/gmail/api/guides/sync).
