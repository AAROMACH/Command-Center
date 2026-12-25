# Admin site-time corrections
## Workflow
Admin > Jobs > assignment > Timeline > Site time > Edit (or Add time for a completed assignment with no recorded check-in). Dispatch's Admin Review time-on-site section links to the same editor. Admins with assignment-management or payroll pay-change rights can edit each completed technician's visit dates/times separately. Enter a reason, review the recalculated duration and save. Separate visits remain separate (unpaid breaks are not counted). Active visits must be closed first; a technician actually still working must not be marked finished by this action.

## Data and financial boundaries
The authenticated server transaction reads the current profile, assignment and matching technician; rejects removed or active techs, malformed/future/overlapping visits and stale forms. It writes the per-tech correction, a chronological annotation, and a private before/after audit record with actor/time/reason. It does not alter GPS, raw trip records, the assignment workflow status, actual pay, existing invoice amounts or existing weekly-log approvals/settlements. The corrected sessions replace only that tech's recorded site-time reference in the admin timeline, draft client invoice/hour calculations, and payroll checked-in-time reference; paid/approved amounts are not recalculated. An existing saved invoice requires an explicit separate correction if needed. Changing the raw start/end after reopening makes the old correction inactive (audit retained). Clients never receive the private correction map; helpers get only their own correction.

## Release gate
Deploy matching Firestore rules before the web app (deny direct edits to the correction field and direct fabrication of correction audit records). Run the isolated proof:
```
firebase emulators:exec --project demo-cc-site-time --config firebase.emulator.site-time.json --only auth,firestore "node --conditions=react-server --import tsx scripts/assignment-site-time-emulator.ts"
```
Then use a synthetic completed lead + helper assignment on the exact build: edit each independently, reopen the details, verify durations/unchanged original history, check future invoice estimate and pay history, test stale saves, then try the route as a technician. Inspect mobile date picker and keyboard focus. Do not alter live time records merely to test. Roll back the app before reverting rules; retain existing correction and audit records.
