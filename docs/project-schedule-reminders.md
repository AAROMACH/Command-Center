# Project schedule windows and reminder activation

A project has one or more inclusive local-date windows. Each window has a stable ID, start/end, and a roster (all current crew or explicitly selected technicians). Date-only arithmetic is calendar based, not UTC timestamps. Existing single dates migrate only on an explicit schedule save; separated days stay separated. The existing legacy daily fields are retained for older clients. No synthetic work orders, time entries or payroll records are written.

Technician assignment tabs display one record per scheduled window in the ordinary assignment list, labeled Project. Active/upcoming and ended windows are distinguished by dates, not by whether the technician actually performed the job. Ended windows appear in History even after a project closes (for current crew); a date ending does not mark it completed or payable. The project calendar still marks each scheduled day. The project card opens the project and links to the existing timesheet/check-in only during the window. Actual attendance, completion, and payroll remain separate.

## Evening reminders (requires activation)

The endpoint `POST /api/projects/schedule-reminders` expects a bearer secret named `PROJECT_SCHEDULE_REMINDER_SECRET` in the App Hosting runtime. The endpoint does nothing without the secret and refuses requests outside the Detroit evening. It polls only active projects for a window beginning the next local day, reads exact current crew and roster at claim time, and sends only to that technician through the existing notification preferences. It writes a deterministic server-only receipt per project/tech/start date in the server-only projectScheduleReminderReceipts collection (no client rules grant access), so scheduler retries do not send duplicates. A failed/ambiguous claim remains held for operator review; there is no automatic retransmission after a possible send. No reminder is sent every day within a continuous window.

Activate after the code has passed CI and been merged:

1. Create a strong separate secret in Secret Manager, granting only the App Hosting runtime its secret-access role. Do not expose it to the browser or commit it.
2. Reference that secret at RUNTIME in App Hosting configuration, only after it exists; deploy. The new route safely returns 503 until configured.
3. The included GitHub Actions workflow runs at the two UTC times corresponding to 7 p.m. Detroit (DST-aware local gate). Set the same secret as the repository's Actions secret `PROJECT_SCHEDULE_REMINDER_SECRET`. The unconfigured workflow skips rather than calling production; it makes no changes until the runtime and repository secret are present. Alternatively use Cloud Scheduler to POST at `0 19 * * *` with time zone `America/Detroit`, the same bearer secret and restricted scheduler ownership. Use one scheduler, not both. No static credential in the repo.
4. Verify a non-production example with two windows and different rosters. Trigger twice and inspect receipts + bell notifications, then verify a removed or postponed tech receives nothing. Verify phone push for opt-in accounts. Do not trigger live from test fixtures.

The route and tests alone do not establish that the managed Cloud Scheduler job, runtime secret or actual push delivery exists. Activation and real delivery must be verified separately before claiming night-before reminders are live.
