---
name: contacts-profile-photos
description: Capture one bounded round of current full-size Facebook profile pictures through owner-selected browser control, for natively confirmed friends only.
---

# One-round Facebook profile photos

Use only on a direct owner request for one round; that request covers the browser
work and local metadata transfer. Binding rules:
[profile-picture policy](../../../docs/privacy.md#owner-requested-one-round-facebook-profile-pictures).

1. Use the owner's signed-in browser at **facebook.com**, not Muse. Leave any
   sign-in to the owner; never extract credentials or install a bridge.
   If the runtime cannot control the owner's signed-in browser, mark the route
   `unsupported` and stop.
2. Start with one profile. Confirm native friendship (All friends or the profile's
   **Friends** control) before saving; **never save a non-friend's photo**.
   Name search only locates candidates.
3. Open the profile picture in the native full-screen viewer and take its
   displayed full-size URL, never a thumbnail or guessed URL. Extract nothing else.
4. Save the selected metadata to a private JSON file outside Git; its shape is
   validated by [`profile-photos.ts`](../../../src/contacts/links/profile-photos.ts).
   Missing photos and gaps stay explicit.
5. Run the saver into a fresh external directory (limits are in code):

   ```powershell
   npm run contacts:photos -- --input "<selected-photo-metadata.private.json>" --output "<fresh-existing-external-directory>"
   ```

   Exit 2 is a saved partial round; 1 publishes nothing.
6. Open `gallery.html` locally and verify images load by load counts, not
   screenshots or image analysis.
7. Report non-sensitive counts and gaps only. To use saved rounds in a preview,
   follow [profile photos and owner links](../../../docs/spec/contacts-preview.md#profile-photos-and-owner-links).
