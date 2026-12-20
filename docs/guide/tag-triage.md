# Tag: Quick tag and All tags

Friendship tags record where you know someone from, like "Book club" or
"Maple Street". They live in your Google Sheet. `triage.html` lets you choose
them; your choices stay as **drafts** in this browser until you
[save them to the Sheet](save-to-sheet.md).

Open **Tag** from the sidebar to start in **Quick tag**. Switch to **All tags**
to search, review and tag several people at once. Tag is available when your
contacts come from the Sheet. A `triage.html` bookmark still opens All tags;
`triage.html#quick-tag` opens Quick tag directly.

## All tags

![Triage cards for fictional contacts with drafts and inherited tags](../assets/screenshots/triage-cards.png)

- **Show** buttons switch between **Proposals**, **Tags: not reviewed**,
  **Not marked Christian**, **Drafts**, **Skipped**, **All**, **Businesses**
  and **Done**. **Find a contact** searches names, emails, phones and tags.
- Each card shows the person, their recent activity, their tags in the Sheet
  and your draft tags. Click a tag to add or remove it; type a **New tag** and
  **Add tag** for one that isn't listed.
- Select a person's name to edit their drafts, or use the details icon to
  open their contact information. **Done** finishes a person; you can reopen them later. **Skip** puts them
  aside; **Show skipped contacts again** brings them back. **Undo** reverses
  your last change.
- **Tag several at once** lets you tick several people (Shift-click for a
  range) and **Apply to N** in one step.
- **Christian** and **Business** are optional private markers. Business
  people are left out everywhere ([Businesses](businesses-and-hiding.md)).
- Owner **Proposals** appear with their reason. **Accept proposed tags** copies
  them into your draft.

People with recent direct contact come first, then people from shared chats,
then people with no known activity.

Keyboard: **1**–**9** toggle tags, **A** accepts suggestions and finishes,
**C** Christian, **B** Business, **J**/**K** next and previous, **S** skip,
**D** Done, **H** tag household too.

## Quick tag

![Quick tag showing one fictional contact, activity and tag choices](../assets/screenshots/quick-tag.png)

**Quick tag** shows one person at a time.
Pick a **Round**: **Easiest first**, **Recent people**, **Untagged with lots of
activity**, **Christian status** or **Random 10**. The card shows contact
details, shared group chats and Sheet status.

Pick a tag to move on. Pick another quickly to add it too. **Repeat last (R)**
uses the previous person's tags. Number shortcuts stay put; **Find a tag**
reaches more tags. Review any household offer or Christian default first.

**Done** (Space, Enter or swipe left), **Skip** (S or swipe right) and **Undo
(Z)** also work. The recap shows changes, **Keep going** and **Prepare Sheet changes**.

Quick tag and All tags share the same drafts and Undo. The Sheet status
above the tabs' content matches the sidebar. Open it for setup, approval or
retry instructions. When Sheet saving is on, finishing a card queues its
changes for approval in the helper terminal. **Prepare Sheet changes**
downloads a private file for manual review; it does not write to the Sheet.

## Suggestions

Heartbeat highlights likely tags using linked group chat names, tags of people
you talk with, household tags, exact email domains and area codes. Highlights
never select a tag for you. **A** accepts the strong suggestions and finishes
the person in one undoable step. An area code alone is never enough.

Use **Suggestion keywords** to add extra chat names, email domains and area
codes for each tag. They are saved only in this browser.

## Group and household tagging

- **Groups** lists your group chats. **Tag members** tags everyone in one step,
  after you review exceptions. You, businesses, unidentified members and people
  who already have the tag are skipped. **Tag members** also appears in a
  group's details on [Connections](connections.md).
- After you add a tag, **Tag household too** (**H**) offers it to the rest of
  that person's household. Undo reverses the whole batch.

![Tagging Riverside Choir adds inherited, dashed Choir as a draft](../assets/gifs/triage.gif)

## Parent tags

Your tag list can say one tag belongs to another, such as "Maple Street" inside
"Neighbors". Choosing the child lights up the parent with a dashed border and
shows where it comes from. Inherited tags aren't saved unless you click them
yourself; clicking keeps them even if you later remove the child.

![A contact whose Sheet tag Maple Street implies an inherited Neighbors tag](../assets/screenshots/triage-contact.png)
