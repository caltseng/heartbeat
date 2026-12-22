# Import data

Keep original exports in a private import folder outside Git. Approve each account, date range and import separately. Use an existing empty private folder for each new preview. Some exports contain message text even with media off.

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

1. In Messenger, open Settings/help/more > Privacy & safety > End-to-end encrypted chats > Message storage > Download message storage data.
2. Choose Messages, not Media, and From account creation (All time); the archive is JSON. Enter your password or existing PIN only in Messenger if prompted.
3. Wait for all chats to be found, then download the ZIP into your private import folder.
4. Check with `npm run contacts:native-meta-run -- --request "<approved-run.json>" --check`.
5. On exit 0, rerun without `--check` and pass the output JSON to preview with `--native-meta`.
6. For an Accounts Center copy, follow the Instagram export steps with your Facebook profile. Keep that ZIP private: the Accounts Center format cannot be imported from a private archive.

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
4. If Web capture does not work, see the separately approved iPhone fallback in the setup guide. The TXT contains messages; keep it private.

## Muse

Saved Instagram and Messenger chat names, latest dates and direct or group labels; no photos.

1. Use an existing approved Muse JSON download; new Muse capture is not needed for native exports.
2. Keep the JSON in your private import folder.
3. Import with `npm run contacts:csv -- --sheet "<selected-sheet.json>" --muse "<saved-recency.json>" --output "<fresh-private-dir>"`.

<!-- End of dashboard source cards -->

On your phone, [use Muse instead of the browser](spec/contacts-manual-retrieval.md#google-messages-via-muse).

## Daily Muse exports

1. In Google Drive for desktop, make `muse-exports/chat-recency` available
   locally. Keep the dated JSON files so older chats are not lost when the
   latest copies change.
2. Set `sources.museDirectory` in your [private refresh config](runbooks/private-refresh.md#daily-muse-from-drive)
   to that folder. Do not edit the JSON exports or add each daily filename to the recipe.
3. After Drive finishes syncing, use a fresh private run folder and run
   `npm run contacts:refresh -- --config "<private refresh.json>"`. Approve the
   run in your terminal, then open **Sources** to see the newest import per source.

Heartbeat reads only the known chat-recency JSON exports from that folder. It
imports names, participant IDs, chat types and dates, not message content.
Last contact uses the newest reported activity in either direction, or the
reported sent date when no activity date was supplied.

## WhatsApp setup

[Web helper and iPhone export steps](spec/contacts-sources.md#whatsapp-019020).

```powershell
npm run contacts:csv -- --sheet "<selected-sheet.json>" --whatsapp "<batch.json>" --output "<fresh-private-dir>"
```

Repeat `--whatsapp` for each batch.

## Google Takeout (no Gmail API calls)

1. In [Google Takeout](https://takeout.google.com/), **Deselect all**, select **Mail** and choose approved labels. Choose **Next step**, **Export once**, **ZIP**.
2. Save the ZIP unchanged outside Git. Approve local processing of that exact export; it contains bodies and attachments.
3. Use a fresh private output folder per ZIP or `.mbox`:

   ```powershell
   npm run contacts:gmail-takeout -- --input "<Takeout.zip>" --account "<Gmail address>" --output "<empty private folder>"
   ```

4. Exit 2 saves usable but partial metadata. [Add it without replacing earlier Gmail copies](runbooks/private-refresh.md#gmail-from-takeout).
