# Payroll settlement snapshot

**Phase 1 of `docs/billing-roadmap.md`.** The change payroll reconciliation
waits on. Additive: no existing code path changes behaviour.

## The defect

From `lib/payroll.ts`, `effectiveJobPay`'s own docstring:

> Always derived from the linked job's **CURRENT** pay, so correcting a job's
> pay through the payroll audit pay-editor is reflected immediately without a
> separate "commit" step re-deriving it.

That is correct for a log payroll is still working on. It is wrong once the log
is approved and the money has gone out:

- A tech's October pay line changes if someone edits that work order in January.
- `jobFeeRate(job)` reads the job's *current* `fieldNationFeeRate`, so a
  corrected fee rate retroactively rewrites historical pay.
- `WeeklyLog.totalPayout` **is** stored at approval, so the total freezes while
  the lines that are supposed to add up to it do not. They drift apart silently.
- `lib/paystub.ts` calls `effectiveJobPay` and `computeWeeklyLogSettlement`, so
  regenerating a paystub for a closed week can produce a different document than
  the one the tech was given.

Nothing here is reconcilable against Gusto, because the app's own figure isn't
stable across two reads.

## Why it can't just be changed in place

Two live behaviours depend on the current derivation. Both must keep working.

1. **The payroll audit pay-editor.** Payroll edits a job's pay and expects the
   log to update with no commit step. That's the whole reason the function reads
   live.
2. **The tech earnings page.** It cannot read every job doc — `firestore.rules`
   don't allow it. That's what `if (!job)` handles: it re-applies the fee and
   50% split to the item's stored `jobPay`, using `item.jobSource` to remember
   the job was a Field Nation import. Remove that branch and techs see wrong
   numbers or none.

So: **do not change `effectiveJobPay`.** Add a snapshot beside it and choose
which to read by log status.

## The shape

On `WeeklyLog` (`src/lib/types.ts`, around line 857), one new optional field:

```ts
/** Frozen at approval: what this log actually settled for. Written once when
 *  status becomes 'Approved', cleared when the log is reopened or merged.
 *  Approved and paid logs are read from here, never recomputed — a later edit
 *  to a work order must not move a week that's already been paid.
 *  Absent on logs approved before this shipped; those fall back to live
 *  derivation (see settlementOf). */
settlement?: LogSettlement | null;
```

```ts
export type LogSettlement = {
  /** Schema version, so a later change to the snapshot shape is detectable. */
  v: 1;
  frozenAt: string;
  frozenBy: string | null;
  frozenByName: string | null;
  /** Mirrors WeeklyLogPay at the moment of approval. */
  jobPay: number;
  reimbursementPay: number;
  adjustmentPay: number;
  total: number;
  /** One line per counted item, in the order countedItems returned them. */
  lines: {
    itemId: string;
    workOrderId: string;
    /** displayWorkOrderNumber at freeze time — the job doc may later be archived. */
    woNumber: string;
    workDate: string | null;
    hoursWorked: number | null;
    isHelper: boolean;
    /** The item's gross as filed. */
    jobPay: number;
    /** 'Imported' = Field Nation fee + 50% split applied. */
    jobSource: string | null;
    /** The rate actually used, not the constant — a job's own rate can differ. */
    feeRate: number | null;
    /** What effectiveJobPay returned. This is the number that was paid. */
    pay: number;
  }[];
  /** From weeklyLogReimbursementLines: gross and net per line. */
  reimbursements: { id: string; description: string; gross: number; net: number; source: 'log' | 'report' }[];
  /** Audited missing-job reports paid on this log. */
  reports: { id: string; description: string; pay: number }[];
  /** From payAdjustments: + owed, − overpaid. */
  adjustments: { id: string; amount: number; reason: string | null }[];
  /** Items excluded from pay and why, so a Gusto variance can be explained. */
  excluded: { itemId: string; woNumber: string; reason: 'disputed' | 'helper_removed' | 'pay_hold'; jobPay: number }[];
};
```

`excluded` is the part that pays for itself in Phase 4. When Gusto's gross
disagrees with the snapshot, the reconciler needs to say *which held or disputed
job accounts for the gap* — not just that there is one.

## Where it's written

One site: `src/app/admin/financials/components/payroll-review-dialog.tsx`,
`handleStatusChange`, the `updateDoc` that already writes
`{ status, totalPayout: finalTotal, ...approval }`. Add `settlement` to that
same write so approval and snapshot are one atomic update. Status moving away
from `Approved` writes `settlement: null` alongside the existing
`approvedAt: null` clear.

Builder goes in `lib/payroll.ts` next to `computeWeeklyLogPay`, reusing
`countedItems`, `weeklyLogReimbursementLines` and `effectiveJobPay` so the
snapshot can never disagree with the live figure at the moment it's taken:

```ts
export function freezeSettlement(
  log: WeeklyLog,
  jobsById: Map<string, WorkOrder>,
  by: { uid: string | null; name: string | null },
): LogSettlement
```

### Other sites that must clear it

- **Reopen to Submitted** (`handleReopenToSubmitted`, same file) — already
  blocked while `paid` is set. Clear `settlement` with the status change.
- **Undo paid** (`setPaid(false)`) — leave the snapshot. The log is still
  Approved; only the payment was undone.
- **Duplicate merge** (`src/app/admin/payroll/audit/page.tsx`, ~line 385) —
  already demotes an Approved log to Submitted with
  `mergeReviewRequired: true`. Add `settlement: null` to that `tx.update`.
  Same semantics as a reopen.

## Where it's read

Add one resolver and route every historical read through it:

```ts
/** What a log settled for. Approved and paid logs read the frozen snapshot;
 *  drafts and submitted logs are derived live (payroll is still editing them).
 *  A log approved before snapshots shipped has none — fall back to live. */
export function settlementOf(log: WeeklyLog, jobsById?: Map<string, WorkOrder>): WeeklyLogPay
```

Then:

- `lib/paystub.ts` — build from the snapshot's `lines` and `reimbursements` for
  approved/paid logs. This is the one with a real correctness payoff: a
  reissued paystub becomes byte-identical to the original.
- Payroll Audit totals (`payroll/audit/page.tsx:245,297`) — the approved and
  paid roll-ups.
- The tech earnings page — snapshot for closed weeks. Bonus: it stops needing
  the `!job` fallback for those weeks, since the snapshot holds the answer.

Draft and Submitted logs keep calling `computeWeeklyLogPay` exactly as now. The
pay-editor's live feedback is untouched.

## Backfill

Don't. Logs approved before this ships have no snapshot and keep deriving live —
that's what the `v: 1` field and the `settlementOf` fallback are for. A
backfill would stamp today's job data as a historical fact, which is the exact
error being fixed. Phase 2 batches only include logs approved after this lands;
weeks before that reconcile by hand if anyone needs them to.

## Tests

`src/lib/__tests__` already exists. Worth covering:

1. `freezeSettlement` total equals `computeWeeklyLogPay(...).total` for the same
   inputs — the snapshot never disagrees with live at freeze time.
2. Freeze a log, mutate the linked `WorkOrder.pay`, re-read via
   `settlementOf` — total unchanged. **This is the regression test for the bug.**
3. Same mutation against a Draft log — total *does* change (the pay-editor still
   works).
4. A log with no `settlement` derives live and matches today's behaviour.
5. Fee-rate drift: freeze with `fieldNationFeeRate: 0.1635`, then change the
   job's rate — the snapshot keeps the rate it used.
6. `excluded` catches one of each: disputed, `helperRemoved`, `payHold`.

## Known limitation

This write is client-side, under `firestore.rules`. A payroll admin could
hand-write a `settlement` that doesn't match the lines — but they can already
hand-write `totalPayout`, so this adds no privilege. If payroll writes move to a
server route later, `freezeSettlement` goes with them; it's a pure function of
the log and jobs, so it moves unchanged.

**No `firestore.rules` change is needed.** `match /weeklyLogs/{id}` allows
`create, update: if isAdmin()` with no field-level validation, and techs are
already blocked from writing logs entirely — every tech change goes through
`/api/weekly-log` on the Admin SDK, for exactly this reason. `settlement` is
covered by the existing rule.
