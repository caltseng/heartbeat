# Glossary

**Build** — running `contacts:csv` or `contacts:refresh` to turn saved files
into the offline pages.

**Business** — a company or automated sender. Businesses are left out of every
page.

**Contact ID** — the permanent ID of a row in your Google Sheet. Links and tags
attach to it, not to a name.

**Direct contact** — a one-to-one chat, text or email between you and one
other person. Group chats are **shared activity** instead.

**Draft** — a saved choice, such as a tag, not yet written to the Sheet.

**Exit code** — the number a command finishes with: **0** done, **2** built but
partial, **1** failed. A private refresh failure before publication leaves
dashboard targets unchanged. An interruption during publication can update
some targets but not others. See the [refresh recovery procedure](../runbooks/private-refresh.md#3-failure-or-rollback)
for the receipt, resume and rollback.

**Household** — people your Sheet groups together on purpose, never by a shared
surname or address.

**Import** — saving a source's export or metadata file in your private folder
so the next build can use it.

**Last updated** — when the newest data was saved, not when the page was built.

**Metadata** — who, when and which chat. Never message text or attachments.

**Parent tag** — a broader tag implied by a more specific one, such as
"Neighbors" for "Maple Street".

**Partial** — some data may be missing. Missing data means "unknown", never
"none".

**Private folder** — a local folder outside Git checkouts. Follow the
[privacy rules](../privacy.md) for where private files may go.

**Sheet** — your Google Sheet of contacts, the source of truth for names,
addresses, households and tags.

**Sheet helper** — the `contacts:triage-sync` program that saves tag drafts to
your Sheet while it runs.

**Source** — where data comes from: Google Sheet, Google Contacts, Gmail,
Google Messages, Instagram, Messenger, GroupMe, WhatsApp or Muse.

**Synthetic** — made-up test data. All screenshots and tests use it.
