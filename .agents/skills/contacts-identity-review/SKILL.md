---
name: contacts-identity-review
description: Persist explicit canonical-person matches, reversible splits and curated households in an independent local overlay.
---

# Identity review

Required: [shared operating rules](../../../docs/spec/contacts-technical-spec.md#shared-operating-rules)
and [review request, operations and decisions](../../../docs/spec/contacts-identity-review.md).
All operations are synthetic-only; never relabel an owner's CSV.

1. Inspect `view.directory` first. Once present, the
   [Sheet directory](../../../docs/spec/contacts-identity-review.md#sheet-backed-canonical-directory)
   owns profiles and households: use only its `sheet` refresh and `assign`
   operations, preserving existing person/household IDs.
2. Write a request (shape validated in
   [`identity-review.ts`](../../../src/contacts/review/identity-review.ts)), then inspect and copy `revision`/`collectionDigest` before applying:

   ```powershell
   npm run contacts:review -- --inspect .private\contacts\demo-001\review.synthetic.json
   npm run contacts:review -- --request .private\contacts\demo-001\review.synthetic.json
   ```

3. Reinspect before each mutation and use exact returned keys/IDs. `refresh` is
   not match approval.
4. Merge only with reviewed email/phone/provider evidence linking every selected
   person; self/non-self never merge. Split or `household` explicitly; undo only
   the current revision. Never hand-edit `identity-review.json`.
5. Report mapping path/revision/digest, explicit changes and ambiguous note
   attribution.
