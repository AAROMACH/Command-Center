# Manual work-order photos

Tech Portal → assignment details / job detail sheet → **Photos**. Assigned leads and helpers select images or use the phone's camera picker, upload multiple files, retry individually on failure, and preview saved originals. Office users see the same gallery in **Admin review** on the full detail and the shared sheet. Imported and client-request jobs do not get this new upload path.

The server checks the Firebase identity and live account/job membership on every request. It uses the original work order ID (or the direct manual job's own document ID), so photos stay with the job after returning to the pool, reassignment or restoring an archived record. A removed technician cannot use the previous assignment route to read photos. Clients and unrelated techs cannot list or fetch the photo bytes. Image data is stored in the server-only `assignmentPhotos/<workOrderId>/<uploadUUID>` Storage namespace. No public bearer/download URLs are produced. Firestore rules prevent technicians changing the work order linkage; Storage rules expressly deny direct client access. Existing photos use append-only UUIDs, with immutable production generation preconditions and receipt checks for retries. Office review is read-only. No existing payroll or job state is changed.

Supported inputs are JPEG, PNG, WebP and GIF, up to 10 MiB per image. MIME and byte signatures are checked; browser preview may still reject malformed images. An unsupported phone format (such as HEIC) must be converted to a supported image first. No deletion is provided; office evidence retention is intentionally preserved. The server-side upload and image fetch depend on Firebase Admin Storage access.

## Release gate

1. Publish the scoped Firestore rules (prevent untrusted workOrderId/id mutations) and Storage rules first, and verify the exact deployed rules. Do not deploy the photo route while the prior writable linkage rule is active.
2. Verify the App Hosting compute service account already has read/list/create access to the configured Firebase Storage bucket; do not broaden IAM without authorization. Confirm the bucket is private and the runtime's public Firebase configuration names the intended bucket.
3. Deploy the tested app commit; smoke-test a non-sensitive synthetic manual assignment using authorized lead/helper and office accounts, mobile camera/gallery, unsupported/oversize error, and unrelated-tech rejection. Reopen the gallery and check bytes. No real customer photos in tests.
4. If rollback is necessary, revert the app commit while preserving the narrowed rules and saved objects. Review retained photos via the authorized server if the feature is restored.

## Test command

`GCLOUD_PROJECT=demo-cc-assignment-photos npx firebase-tools@14.27.0 emulators:exec --project demo-cc-assignment-photos --config firebase.emulator.assignment-photos.json --only auth,firestore,storage 'node --import tsx scripts/assignment-photos-emulator.ts'`

This requires Java 21 and the Firebase emulators; every test uses a demo project. The Firebase Storage emulator can ignore generation preconditions; it exercises the explicit receipt/collision check, while native Cloud Storage concurrent-create behavior remains a deployment check. Unit tests cover access, format and identity. Neither local compilation nor emulator testing proves production IAM or camera permission.
