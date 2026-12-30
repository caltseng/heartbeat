import type { FreshnessSource } from '../model/source-coverage.ts';

type ImportGuide = {
  id: FreshnessSource['family'] | 'muse';
  name: string;
  contribution: string;
  gap: string;
  steps: readonly string[];
  museSteps?: readonly string[];
};

const protectedCheck = 'Check with `npm run contacts:native-meta-run -- --request "<approved-run.json>" --check`.';
const protectedImport = 'On exit 0, rerun without `--check` and pass the output JSON to preview with `--native-meta`.';

const metaSteps = (profile: string) => [
  `Open Accounts Center > Your information and permissions > Download your information; select your ${profile} profile.`,
  'Choose Messages only, All time, JSON, and Export to Device Once. Choose the lowest media quality if media cannot be disabled.',
  'Start export, then use Available downloads > Download and save the ZIP unchanged in your private import folder.',
  protectedCheck,
  protectedImport
];

export const IMPORT_GUIDE: readonly ImportGuide[] = [
  {
    id: 'google-sheets', name: 'Google Sheet',
    contribution: 'Contact names, emails, phones and households; no message dates or photos.',
    gap: 'Only saved Sheet rows are shown; other tabs and later edits are not included.',
    steps: [
      'In Google Sheets, open the approved workbook and confirm the People tab and rows to read.',
      'Save the approved refresh request in your private import folder.',
      'Refresh with `npm run contacts:refresh -- --request "<approved-refresh.json>" --output "<fresh-private-dir>"`.',
      'Only start the connected Sheet helper when the owner explicitly directs it. Run `npm run contacts:triage-sync -- --config "<private triage-sync.json>"` and open its link to save tags to the Sheet. Other copies do not write to the Sheet.'
    ]
  },
  {
    id: 'email', name: 'Gmail',
    contribution: 'Email names, addresses, dates and direct or multi-recipient activity; no photos.',
    gap: 'Unfetched messages and names missing from saved headers are not included.',
    steps: [
      'Use the approved Gmail account in gwscli; collect headers only for the approved date range, expanding incomplete threads with METADATA_ONLY.',
      'Save the projected Gmail metadata JSON in your private import folder.',
      'Refresh with `npm run contacts:csv -- --sheet "<selected-sheet.json>" --gmail "<gmail-metadata.json>" --output "<fresh-private-dir>"`.'
    ]
  },
  {
    id: 'text-messages', name: 'Google Messages (texts)',
    contribution: 'Dates, names and phone numbers for direct and group texts. Browser saves can also include direction.',
    gap: 'Uncaptured chats, dates, names and numbers are not included.',
    steps: [
      'Open messages.google.com/web in the approved browser panel. If pairing is needed, use Google Messages > account menu > Device pairing on Android.',
      'Capture approved metadata from the inbox, chat history and Details: displayed dates, direction, chat names and phone numbers where available. Skip unread chats unless you approve changing read markers.',
      'Save each metadata JSON batch in your private import folder; keep all batches and omit message bodies and attachments.',
      'Import with `npm run contacts:csv -- --sheet "<selected-sheet.json>" --observations "<batch.json>" --output "<fresh-private-dir>"`; repeat `--observations` for additional batches.'
    ],
    museSteps: [
      'Approve the date range and fields for this run. Ask Muse on your device for Google Messages SMS and RCS chat names, direct or group type, participant names and numbers, and the latest dates. Exclude message text and attachments.',
      'Save the JSON privately as `muse-reported-chat-recency` with source `text-messages`.',
      'Save each phone report separately. Add `--muse "<texts.json>"` for each file. Keep any saved browser batches.'
    ]
  },
  {
    id: 'instagram', name: 'Instagram',
    contribution: 'Names, dates and direct or group chats; photos are not required for chat import.',
    gap: 'Chats or dates omitted from the export are not included.',
    steps: metaSteps('Instagram')
  },
  {
    id: 'messenger', name: 'Messenger',
    contribution: 'Names, dates and direct or group chats; photos are not required for chat import.',
    gap: 'Chats or dates omitted from the export, including some encrypted chats, are not included.',
    steps: [
      'In Facebook Accounts Center, open Download your information and select your Facebook profile.',
      'Choose Messages only, All time, JSON, and low media quality.',
      'Download all ZIP parts and keep them unchanged in your private import folder.',
      'Follow the Messenger steps in the private refresh runbook. List every ZIP part in one import request, check it, then import.',
      'To supplement this export with encrypted chats, open Messenger > Privacy & safety > End-to-end encrypted chats > Message storage > Download message storage data. Choose Messages, not Media, and From account creation (All time).'
    ]
  },
  {
    id: 'groupme', name: 'GroupMe',
    contribution: 'Names, dates, direct and group chats, and available group photos.',
    gap: 'Chats, dates or photos omitted from the saved export are not included.',
    steps: [
      'On GroupMe Web, open Account menu > Settings > Export Data, then select Create Export once and Refresh until Ready.',
      'Download Data pt 1, 2 and 3 (and any additional parts) into your private import folder. Keep all ZIPs unchanged; there is no date or media filter.',
      'Check with `npm run contacts:retrieve-save -- --groupme <all-part-zips> --check`.',
      'On exit 0, replace `--check` with `--output "<fresh-private-dir>"` to prepare the metadata ZIP.',
      protectedCheck,
      protectedImport
    ]
  },
  {
    id: 'whatsapp', name: 'WhatsApp',
    contribution: 'Chat names, people, phone numbers and dates for direct and group chats. No messages or media are imported.',
    gap: 'Only saved chats, people and dates are included. Activity in Muse gaps is unknown.',
    steps: [
      'Open web.whatsapp.com in the approved browser panel. On your phone, use Linked Devices to scan the QR code if needed.',
      'Use the WhatsApp Web helper in the setup guide. Choose already-read chats only and save each batch outside Git.',
      'Refresh Heartbeat with the saved batches. Keep earlier batches when adding new ones.',
      'For Muse, use the WhatsApp phone query in the setup guide. Muse reads conversations to answer. Save only the metadata JSON.',
      'Keep one file per phone outside Git, and add each with its own `--muse` flag. Keep earlier WhatsApp batches.',
      'For the separately approved iPhone option, see the setup guide. The TXT contains messages; keep it private.'
    ]
  },
  {
    id: 'muse', name: 'Muse',
    contribution: 'Saved Instagram and Messenger chat names, latest dates and direct or group labels; no photos.',
    gap: 'Muse reports only selected chats and their latest reported dates.',
    steps: [
      'Use an existing approved Muse JSON file if you are not importing from the daily Drive folder.',
      'Keep the JSON in your private import folder.',
      'Import with `npm run contacts:csv -- --sheet "<selected-sheet.json>" --muse "<saved-recency.json>" --output "<fresh-private-dir>"`.'
    ]
  }
];

export const IMPORT_INTRO = 'Viewing saved data is offline. Standing approval covers only routine imports within the documented limits. Get fresh approval for new access, pairing, changes to the approved scope or exceeding a limit. Keep original exports outside Git in a private import folder. Use an existing empty private folder for each new preview. Some exports contain message text even with media off.';
