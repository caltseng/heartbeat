# Import data

Keep original exports in a private import folder outside Git. Approve only new accounts, sources or date ranges; routine imports have standing approval. Use an existing empty private folder for each new preview. Some exports contain message text even with media off.

Building again? Follow the [private refresh runbook](runbooks/private-refresh.md).

## Google Sheet

Contact names, emails, phones and households; no message dates or photos.

1. In Google Sheets, open the approved workbook and confirm the People tab and rows to read.
2. Save the approved refresh request in your private import folder.
3. Refresh with `npm run contacts:refresh -- --request "<approved-refresh.json>" --output "<fresh-private-dir>"`.
4. To save tags, run `npm run contacts:triage-sync -- --config "<private triage-sync.json>"` and open its link. Its pages save your changes; other copies are read-only.

## Gmail

Email names, addresses, dates and direct or multi-recipient activity; no photos.

1. Use the approved Gmail account in gwscli; collect headers only for the approved date range, expanding incomplete threads with METADATA_ONLY.
2. Save the projected Gmail metadata JSON in your private import folder.
3. Refresh with `npm run contacts:csv -- --sheet "<selected-sheet.json>" --gmail "<gmail-metadata.json>" --output "<fresh-private-dir>"`.

## Google Messages (texts)

Dates, names and phone numbers for direct and group texts. Browser saves can also include direction.

1. Open messages.google.com/web in the approved browser panel. If pairing is needed, use Google Messages > account menu > Device pairing on Android.
2. Capture approved metadata from the inbox, chat history and Details: displayed dates, direction, chat names and phone numbers where available. Skip unread chats unless you approve changing read markers.
3. Save each metadata JSON batch in your private import folder; keep all batches and omit message bodies and attachments.
4. Import with `npm run contacts:csv -- --sheet "<selected-sheet.json>" --observations "<batch.json>" --output "<fresh-private-dir>"`; repeat `--observations` for additional batches.

## Instagram

Names, dates and direct or group chats; photos are not required for chat import.

1. Open Accounts Center > Your information and permissions > Download your information; select your Instagram profile.
2. Choose Messages only, All time, JSON, and Export to Device Once. Choose the lowest media quality if media cannot be disabled.
3. Start export, then use Available downloads > Download and save the ZIP unchanged in your private import folder.
4. Check with `npm run contacts:native-meta-run -- --request "<approved-run.json>" --check`.
5. On exit 0, rerun without `--check` and pass the output JSON to preview with `--native-meta`.

## Messenger

Names, dates and direct or group chats; photos are not required for chat import.

1. In Facebook Accounts Center, open Download your information and select your Facebook profile.
2. Choose Messages only, All time, JSON, and low media quality.
3. Download all ZIP parts and keep them unchanged in your private import folder.
4. Follow the Messenger steps in the private refresh runbook. List every ZIP part in one import request, check it, then import.
5. To supplement this export with encrypted chats, open Messenger > Privacy & safety > End-to-end encrypted chats > Message storage > Download message storage data. Choose Messages, not Media, and From account creation (All time).

## GroupMe

Names, dates, direct and group chats, and available group photos.

1. On GroupMe Web, open Account menu > Settings > Export Data, then select Create Export once and Refresh until Ready.
2. Download Data pt 1, 2 and 3 (and any additional parts) into your private import folder. Keep all ZIPs unchanged; there is no date or media filter.
3. Check with `npm run contacts:retrieve-save -- --groupme <all-part-zips> --check`.
4. On exit 0, replace `--check` with `--output "<fresh-private-dir>"` to prepare the metadata ZIP.
5. Check with `npm run contacts:native-meta-run -- --request "<approved-run.json>" --check`.
6. On exit 0, rerun without `--check` and pass the output JSON to preview with `--native-meta`.

## WhatsApp

Chat names, people, phone numbers and dates for direct and group chats. No messages or media are imported.

1. Open web.whatsapp.com in the approved browser panel. On your phone, use Linked Devices to scan the QR code if needed.
2. Use the WhatsApp Web helper in the setup guide. Choose already-read chats only and save each batch outside Git.
3. Refresh Heartbeat with the saved batches. Keep earlier batches when adding new ones.
4. For Muse, use the WhatsApp phone query in the setup guide. Muse reads conversations to answer. Save only the metadata JSON.
5. Keep one file per phone outside Git, and add each with its own `--muse` flag. Keep earlier WhatsApp batches.
6. For the separately approved iPhone option, see the setup guide. The TXT contains messages; keep it private.

## Muse

Saved Instagram and Messenger chat names, latest dates and direct or group labels; no photos.

1. Use an existing approved Muse JSON file if you are not importing from the daily Drive folder.
2. Keep the JSON in your private import folder.
3. Import with `npm run contacts:csv -- --sheet "<selected-sheet.json>" --muse "<saved-recency.json>" --output "<fresh-private-dir>"`.

<!-- End of dashboard source cards -->

## Native Meta export details

Before downloading, approve the exact profile, settings and private handling
([policy](privacy.md#owner-authorized-manual-v0-retrieval)). Exports can contain
message text even without media.

- **Accounts Center:** select categories one at a time. After restarting the form,
  check the settings and **Current activity** before retrying. Ready archives
  expire after four days. Don't open attachments.
- **Messenger encrypted storage:** if **Download file** is disabled, wait for
  history discovery. Export can ask for the password again, even when signed
  in. Enter credentials only in Messenger; don't use **Forgot PIN** or reset
  message storage. A vanished PIN prompt isn't recovery; check status before
  retrying. Choose **Download** once, keep the tab open through discovery and
  don't choose **Download chats found so far**. Verify both **Export complete**
  and the downloaded ZIP; **All time** doesn't prove complete history.

## Google Messages via Muse

Use this phone-only option without browser pairing. Muse reads conversations to
answer; this is not a metadata-only read. Approve each phone/account, date range,
fields, budget, processor access and private destination before starting
([privacy rules](privacy.md#bounded-processor-access-exception)).

1. Replace `<start date>`; replace `<name>` with one approved older conversation
   or remove that sentence. Copy the query below into Muse on your phone.
2. Stop if the reply contains anything beyond approved metadata. Save each
   phone's JSON unchanged in a fresh private folder outside Git; don't paste it
   into agent chat. Different phones may return different chats and dates.
3. Repeat `--muse "<texts.json>"` once per phone in your `contacts:csv` command.
   The [standing approval](privacy.md#standing-owner-approval-for-routine-bounded-runs) covers importing it.
   Keep existing `--observations` and decision inputs. Gaps mean unknown activity.

```text
Look through my Google Messages conversations, newest first, from <start date> to now, up to 100 conversations. Also include my conversation with <name> even if it's older. Skip short-code, bot and business senders.

Reply with JSON only, no other text, in exactly this shape:
{"schemaVersion":1,"dataClass":"private","kind":"muse-reported-chat-recency","source":"text-messages","retrievedAt":"<now, like 2026-12-21T10:31:00-08:00>","requestedPeriod":"<start date> to now","coverage":"partial","request":"Owner-run Muse phone query","gaps":["<anything you couldn't read or skipped; always at least one entry>"],"records":[{"chatType":"direct or group","reportedChatId":"<the conversation's stable ID, or null>","groupName":"<the group's name, or null; always null for direct chats>","participants":[{"name":"<contact name or null>","id":"<phone number in international form like +15551234567, or null>"}],"reportedLatestSentAt":"<time of the newest message in that chat in either direction, like 2026-12-21T10:31:00-08:00, or null>","nativeEvidenceVerified":false}]}

Rules: write every time exactly like 2026-12-21T10:31:00-08:00, with seconds and a colon in the offset. Write every phone number exactly like +15551234567: a plus sign and digits only, no spaces, dashes or brackets; use null if you can't. Leave me out of participants. For each group with at most 100 other members, list every available member and note any missing roster information in gaps. If a group is known to have 101 or more other members, omit only that group from records and note in gaps that its roster exceeded the 100-participant limit. Do not truncate or split its roster. Keep the other supported chats and leave coverage partial. Use null for anything you can't see; don't guess. Never include message text, previews, links, photos or attachments.
```

## Daily Muse exports

1. In Google Drive for desktop, make `muse-exports/chat-recency` available
   offline. Keep the dated JSON files so older chats are not lost when the
   latest copies change.
2. Set `sources.museDirectory` in your [private refresh config](runbooks/private-refresh.md#daily-muse-from-drive)
   to that folder's physical local path, not a Drive URL or shortcut. Do not edit
   the JSON exports or add each daily filename to the recipe. Keep run and
   dashboard outputs in non-synced folders outside Git.
3. After Drive finishes syncing, set `runDirectory` to a new empty folder and run
   `npm run contacts:refresh -- --standing-approval --config "<private refresh.json>"`
   ([standing approval](privacy.md#standing-owner-approval-for-routine-bounded-runs)), then open **Sources** to see the newest import per source.

Heartbeat reads only the known chat-recency JSON exports from that folder and
never changes it. It imports names, participant IDs, chat types and dates, not
message content. The run's `muse` checkpoint saves each validated original once
with its date and digest; resuming that run reuses the checkpoint instead of a
newer Drive save. If capture stopped before the checkpoint was verified, start a
fresh refresh. **Sources** warns when a platform's newest export is more
than two days old; older saves of that platform no longer age it. Keep or remove
private run copies per your approved retention.
Last contact uses the newest reported activity in either direction, or the
reported sent date when no activity date was supplied.
When a later export lists fewer people in a group, earlier members keep the
last date supported by a report that listed them.
The refresh also reads `whatsapp-<date>.json` and `whatsapp-latest.json` if
Muse starts writing them. When a WhatsApp file reports the newest activity,
Last contact uses that date instead of your last sent message.

## WhatsApp setup

Approve the account, already-read chats, fields, dates and private destination
for this run ([privacy](privacy.md#bounded-processor-access-exception)).

1. After linking in the approved Web panel, open Chat info only for
   already-read chats. Load the [Web helper](../src/contacts/sources/whatsapp-web.cjs)
   there and run `whatsappWeb({mode:'estimate'})` first.
2. Save with `whatsappWeb({mode:'save', account, chatId, alreadyRead:true, privateDownloadVerified:true})`.
   Reuse local UUIDs for `account` and `chatId`, not titles. Approve live layout
   checks separately. If save refuses, use only the
   [reviewed fallback fields](spec/contacts-sources.md#whatsapp-019020).
3. For the separately approved iPhone fallback, choose **Export Chat** >
   **Without Media**. Keep the TXT unchanged; it still contains messages.
   Inspect the actual message-start lines locally, then prepare the
   [digest-pinned ledger](spec/contacts-sources.md#whatsapp-019020) and run:

   ```powershell
   npm run contacts:whatsapp-days -- --txt "<chat.txt>" --ledger "<private.json>" --output "<existing private folder>"
   ```

```powershell
npm run contacts:csv -- --sheet "<selected-sheet.json>" --whatsapp "<batch.json>" --output "<fresh-private-dir>"
```

Repeat `--whatsapp` for all saved batches, never the TXT or ledger.

[WhatsApp phone query](../.agents/skills/contacts-whatsapp-activity/muse-phone-query.txt):
add `--muse "<phone-report.json>"` once for each approved file.

## Google Takeout (no Gmail API calls)

1. In [Google Takeout](https://takeout.google.com/), **Deselect all**, select **Mail** and choose approved labels. Choose **Next step**, **Export once**, **ZIP**.
2. Save the ZIP unchanged outside Git. Approve local processing of that exact export; it contains bodies and attachments.
3. Use a fresh private output folder per ZIP or `.mbox`:

   ```powershell
   npm run contacts:gmail-takeout -- --input "<Takeout.zip>" --account "<Gmail address>" --output "<empty private folder>"
   ```

4. Exit 2 saves usable but partial metadata. [Add it without replacing earlier Gmail copies](runbooks/private-refresh.md#gmail-from-takeout).
