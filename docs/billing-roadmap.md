# Billing, Payments & Accounting Roadmap

**Decided Dec 2026.** Supersedes the Oct 2026 version, which had Stripe collecting
payments. Stripe was never connected and is not being adopted.

**QuickBooks Online collects money and keeps the books. Gusto runs payroll.**
The app is where work, quotes, invoices, plans and pay are created.

## Decisions

| Topic | Decision |
|---|---|
| Collecting payments | **QuickBooks Online.** Invoices pushed by the app allow online card and bank payment (the "Pay now" link on the QuickBooks invoice). When a synced invoice's balance hits $0, the app marks it Paid. No Stripe. |
| Books | **QuickBooks Online** — invoices, customer payments, tech bills, expenses, and Gusto's payroll journal entries. |
| Payroll | **Gusto** — W-2 wages, taxes and filings. Gusto is the source of truth for *what was actually paid*. The app is the source of truth for *what was earned* (see below). |
| Payroll → books | **Gusto's native QuickBooks Online integration** posts payroll journal entries. The app does not post payroll to QuickBooks. |
| App ↔ Gusto | **CSV out, report in, both admin-reviewed.** No direct API until Gusto grants production API access (see Phase 7). |
| Workforce | **Mixed.** W-2 employees → Gusto. 1099 contractors → QuickBooks Vendor + Bill (Bill Pay ACH, 1099-NEC), which the app already creates. Worker type lives on the profile (`accounting.workerType`). |
| Material pricing | **Markup by material category**, set in Service Plans → Pricing. A line can override. |
| Sales tax | **Materials only** (Michigan 6% default, configurable). Labor, travel and plan fees are not taxed. QuickBooks tax codes mirror this. |
| Client identity | **Migrate to `clientId`** on every record. Company-name joins break when a name changes and can't map to a QuickBooks Customer. |
| Service plans | One doc per plan (`servicePlans`), one doc per client subscription (`subscriptions`). Billed by invoice from the app; the invoice syncs to QuickBooks like any other. |

## The three records, and what each one owns

Naming all three "source of truth" is how reconciliation drift becomes
unarguable. Each owns a different thing:

| System | Owns | Does not own |
|---|---|---|
| **Command Center** | What was **earned**: jobs worked, hours, per-job pay, reimbursements, adjustments, holds. | What was paid, or how it's booked. |
| **Gusto** | What was **paid** to W-2 staff, and the taxes withheld on it. | What was earned. A Gusto number that disagrees with an approved log is a discrepancy to investigate, not a correction to accept. |
| **QuickBooks Online** | The **general ledger**: invoices, customer payments, contractor bills, payroll journal entries. | Either of the above. It records them. |

Reconciliation compares the first two. It can only do that if the app's figure
is **frozen** at approval — see `docs/payroll-settlement-snapshot.md`.

## Integration shape

```
Command Center  ──CSV export / report import (admin reviewed)──▶  Gusto
Command Center  ◀────────── QuickBooks API (built) ───────────▶  QuickBooks Online
Gusto           ──native integration, payroll journal entries──▶  QuickBooks Online
```

## What's already built

- **QuickBooks OAuth 2.0** — `lib/server/quickbooks.ts`. Tokens in
  `integrations/quickbooks`, a collection `firestore.rules` has no match for,
  so only the Admin SDK reads it. Env: `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`,
  `QBO_ENV`, `QBO_REDIRECT_URI`. Scope is accounting only.
- **Invoice sync** — `lib/server/qbo-sync.ts`. Sent / overdue / paid invoices
  push as QuickBooks Invoices; labor and materials post to two Service items;
  a plan discount is a discount line; app sales tax is its own line so totals
  match exactly. Customers (by `clientId`) and Vendors (1099 techs) are created
  on demand and linked so nothing is created twice.
- **Payment sync back** — a synced invoice with `TotalAmt > 0` and
  `Balance === 0` is marked `paid` with `paidVia: 'quickbooks'`. Partial
  balances are stored on `invoice.qbo.balance`.
- **Voids** — voided in the app → voided in QuickBooks.
- **Preview before write** — `GET /api/quickbooks/sync` reports what a run
  would do; `POST` runs it. Super / Payroll Admins only (`lib/server/qbo-auth.ts`).
- **CSV import files** — `lib/quickbooks-export.ts` builds one CSV per
  QuickBooks list for the initial load (Settings → Import data).
- **Accounting readiness** — `lib/accounting-readiness.ts` checks a profile
  against what QuickBooks actually requires, separating `required` from `1099`,
  `policy` and `invoicing`.
- **Payroll math** — `lib/payroll.ts` (Field Nation fee and split, holds,
  disputed items excluded), `lib/paystub.ts` (PDF statements),
  `lib/pay-adjustments.ts`, `lib/pay-holds.ts`, `lib/disputes.ts`.
- **Reconciliation precedent** — `lib/fn-reconcile.ts` reconciles Field Nation
  reports against app records. The Gusto reconciler should follow its shape.

## Phases

### Phase 0 — Correct the spec ✅ (this doc)
Stripe removed from the plan. Gusto named as payroll. Ownership of each figure
stated so reconciliation has a defined baseline.

Cleanup that follows, none of it behavioural:
- `plans/page.tsx` and `plans/components/subscription-dialog.tsx` tell admins
  subscriptions are billed by invoice "until Stripe is connected". Reword:
  they're billed by invoice, and the invoice syncs to QuickBooks.
- `lib/billing.ts` comments map plans onto Stripe Products/Prices. Reword to
  QuickBooks Items.
- `Subscription.collection` is `'manual' | 'stripe'` and `ServicePlan.stripe`
  exists. **Leave the stored shape alone** until a Firestore check confirms no
  document holds `'stripe'` or a `stripe` block. Narrowing a persisted union is
  the kind of change that breaks reads of live data. Mark unused, remove later.

### Phase 1 — Frozen settlement snapshot 🔴 Critical
The defect everything else waits on. `effectiveJobPay` derives pay from the
linked job's **current** pay — deliberately, so the payroll audit pay-editor
takes effect without a commit step. Correct for a draft log, wrong for an
approved one: editing a work order in January silently changes a technician's
October pay, while `totalPayout` and the money that left the bank do not move.

Fix is **additive**: write an immutable `settlement` snapshot when a log is
approved; read it for approved and paid logs; keep live derivation for Draft and
Submitted. Full scope in `docs/payroll-settlement-snapshot.md`.

### Phase 2 — Payroll batches 🔴 Critical
A `payrollBatches` collection grouping approved logs into one Gusto pay period:
period start/end, included log ids, per-tech totals from the snapshots, batch
total, status (`open` → `exported` → `reconciled` → `closed`), who exported and
when. A log can belong to at most one open batch. No such entity exists today —
`weeklyLogs` are approved and paid one at a time.

### Phase 3 — Gusto CSV export 🔴 Critical
One CSV per batch in Gusto's import shape, built from the snapshots, not from
live job data. Follow `lib/quickbooks-export.ts`: builders in a pure lib,
`downloadCsvs` for the files, a dialog that shows what's included before
download. Exporting stamps the batch `exported`.

### Phase 4 — Gusto report import and reconciliation 🔴 Critical
Import the Gusto payroll register for a period, match to the batch, and report
per-technician variance: snapshot total vs. Gusto gross, with an explicit
reason for each mismatch (unapproved log, held item, adjustment applied to a
different week, tax/deduction difference). Follow `lib/fn-reconcile.ts`. Nothing
auto-corrects; an admin decides. A clean reconcile stamps the batch `reconciled`.

### Phase 5 — Pay statements read the snapshot 🟡 High
`lib/paystub.ts` already generates statements, but recomputes from live jobs.
Point it at the snapshot for approved and paid logs, and show the batch and pay
date on the statement. Re-scope, not a rebuild.

### Phase 6 — Gusto → QuickBooks native link 🟡 High, configuration only
Connect Gusto's QuickBooks Online integration, map its wage, tax and liability
accounts with the accountant, and confirm the first period's journal entries.
No app code. Verify it doesn't double-post against anything the app writes.

### Phase 7 — Scheduled QuickBooks sync 🟢 Medium
`runSync` is manual today — an admin clicks it. There's no scheduler in
`apphosting.yaml` or `firebase.json`. Add a scheduled run plus a sync-health
panel reading the `lastSync` record already written to
`integrations/quickbooks`.

### Phase 8 — Financial and profitability dashboard 🟢 Medium
Built on `lib/financial-summary.ts` and `lib/project-economics.ts`. Blocked on a
decision first: `Invoice` has no partial-payment state. `status` is binary and
`qbo.balance` is stored but not recorded as app-side truth, so a cash-position
figure drawn from paid/unpaid will misstate mid-month. Decide whether to add
`amountPaid` / `payments[]` before building on it.

### Phase 9 — Direct Gusto API ⚪ Conditional
Gusto has a public API; the gate is Gusto's production/partner approval, which
is commercial and compliance, not technical. Worth noting that QuickBooks
Payroll has **no** public payroll-run API — if direct integration matters, Gusto
is the better side to hold payroll. Until approval lands, Phases 3–4 are the
path and they work without it.

## Open items
- Deploy `firestore.rules` for `payrollBatches` when Phase 2 lands.
- Confirm Michigan tax treatment of plan fees and travel with the accountant.
- Map Gusto's wage/tax/liability accounts to the chart of accounts (Phase 6).
- **Open question:** are W-2 technicians paid through the Field Nation
  50%-after-15.85%-fee math, or is that only the 1099 population? Decides
  whether the Gusto CSV carries per-job detail or just period hours and gross.
- **Open question:** does Gusto replace QuickBooks Payroll entirely, or run
  alongside it? Two payroll systems posting to one ledger will double-count.
