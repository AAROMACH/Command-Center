import type { PayAdjustment, WeeklyLog, WeeklyLogItem, WorkOrder } from './types';
import { countedItems, effectiveJobPay } from './payroll';

// Total labor pay for Field Nation jobs paid by the hour.
//
// Payroll pays a Field Nation job from `job.pay` as its full labor. But an
// hourly job is imported with `pay` = the rate, and a blended one with `pay` =
// the base, so paying before the total is entered pays the tech for one hour.
// Saving the pay calculator sets `finalPay`, and nothing else does: until
// then `pay` is still only the rate.

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const usd = (n: number) => `$${n.toFixed(2)}`;

/** A job's pay terms worked out over some hours. Null for fixed-price jobs. */
export function payFromTerms(job: WorkOrder, hours: number): { amount: number; math: string } | null {
  const pay = cents(Number(job.pay) || 0);
  if (job.payType === 'hourly') {
    return { amount: cents(pay * hours), math: `${usd(pay)}/hr × ${hours.toFixed(2)} h` };
  }
  if (job.payType === 'blended') {
    const base = Number(job.blendedFixedPay) || pay;
    const rate = Number(job.blendedHourlyRate) || 0;
    const extra = Math.max(0, hours - (Number(job.blendedIncludedHours) || 0));
    return { amount: cents(base + extra * rate), math: `${usd(base)} + ${usd(rate)}/hr × ${extra.toFixed(2)} h` };
  }
  return null;
}

/** Still holding only a rate or base: payroll hasn't saved a total yet. */
export const needsTotalPay = (job: WorkOrder | undefined): job is WorkOrder =>
  !!job && job.source === 'Imported' && (job.payType === 'hourly' || job.payType === 'blended') && job.finalPay == null;

export type TotalPaySources = {
  /** Labor on the uploaded Field Nation report: what FN actually paid. */
  fnLabor?: number | null;
  /** Hours the tech entered on their weekly log. */
  techHours?: number | null;
  /** Hours from check-in to check-out. */
  siteHours?: number | null;
};
export type SuggestedTotal = { amount: number; note: string };

/** The total to fill in for payroll to check, from the best source there is. */
export function suggestTotalPay(job: WorkOrder | undefined, src: TotalPaySources): SuggestedTotal | null {
  if (!needsTotalPay(job)) return null;
  if (src.fnLabor && src.fnLabor > 0) return { amount: cents(src.fnLabor), note: 'Labor from the Field Nation report' };
  const byTech = !!src.techHours && src.techHours > 0;
  const hours = byTech ? src.techHours! : src.siteHours || 0;
  if (hours <= 0) return null;
  const worked = payFromTerms(job, hours);
  if (!worked || worked.amount <= 0) return null;
  return { amount: worked.amount, note: `${worked.math} (${byTech ? 'hours the tech entered' : 'time on site'})` };
}

/** Lines this log would pay from a job that still has only its rate. */
export const itemsNeedingTotal = (log: Pick<WeeklyLog, 'items'>, findJob: (id: string) => WorkOrder | undefined): WeeklyLogItem[] =>
  countedItems(log).filter(i => !i.isHelper && needsTotalPay(findJob(i.workOrderId)));

/** A held job being paid at the bare rate when its total is known to differ. */
export function heldPaidOnRate(adj: Pick<PayAdjustment, 'amount'>, job: WorkOrder | undefined, total: SuggestedTotal | null): boolean {
  if (!needsTotalPay(job) || !total || total.amount === cents(Number(job.pay) || 0)) return false;
  const atRate = effectiveJobPay({ id: '', workOrderId: job.id, jobPay: 0, isComplete: true, isAdminReviewed: false }, job);
  return Math.abs(adj.amount - atRate) < 0.005;
}
