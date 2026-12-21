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

### Google Takeout (no Gmail API calls)

1. In [Google Takeout](https://takeout.google.com/), choose **Deselect all**, then select **Mail** only. Under **All Mail data included**, keep all mail or choose approved labels. Approve local reading of the whole export: it contains message text and attachments even though the import does not save them.
2. Select **Next step**, **Export once**, and **ZIP**. Create the export, then save the download unchanged in a private local folder outside Git. A separately saved `.mbox` also works; you do not need to unzip the download.
3. Make a separate empty private folder. Import once per ZIP (or `.mbox`), using a new folder for each part:

   ```powershell
   npm run contacts:gmail-takeout -- --input "<Takeout.zip>" --account "<approved Gmail address>" --output "<empty private folder>"
   ```

4. Add `gmail-takeout-metadata.json` to your next build with `--gmail`, alongside your earlier `--gmail` files or gwscli run folders. Keep the originals and prior files. Exit 2 means the file is usable but does not prove complete Gmail history. See [the refresh runbook](runbooks/private-refresh.md#gmail-from-takeout) for the coverage report.

### gwscli

1. Use the approved Gmail account in gwscli; collect headers only for the approved date range, expanding incomplete threads with METADATA_ONLY.
2. Save the projected Gmail metadata JSON in your private import folder.
3. Refresh with `npm run contacts:csv -- --sheet "<selected-sheet.json>" --gmail "<gmail-metadata.json>" --output "<fresh-private-dir>"`.

## Google Messages (texts)

Captured dates, directions, names and phone numbers for direct and group texts; no message photos.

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

Chat names, dates and direct or group labels; no photos in the text export.

1. On the primary iPhone, open each chat > tap its name > Export Chat > Without Media.
2. Save each TXT in your private import folder. The export still contains message text.
3. For synthetic files only, prepare the import with `npm run contacts:whatsapp -- --txt "<chat.txt>" --manifest "<reviewed-ledger.json>" --output "<handoff.json>"`; private import is not enabled.

## Muse

Saved Instagram and Messenger chat names, latest dates and direct or group labels; no photos.

1. Use an existing approved Muse JSON download; new Muse capture is not needed for native exports.
2. Keep the JSON in your private import folder.
3. Import with `npm run contacts:csv -- --sheet "<selected-sheet.json>" --muse "<saved-recency.json>" --output "<fresh-private-dir>"`.
