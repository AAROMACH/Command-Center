import type { PayAdjustment, WeeklyLog } from './types';
import { logDisplayStatus, weekKeyValue } from './weekly-log-core';

/** Only fields the technician needs to recognize their own adjustment. */
export type WaitingAdjustment = Pick<PayAdjustment,
  'id' | 'amount' | 'reason' | 'jobLabel' | 'sourceWeekOf' | 'appliedLogId' | 'appliedWeekOf' | 'at' | 'kind' | 'status'
>;

export type AssignmentAdjustment = WaitingAdjustment & Pick<PayAdjustment, 'paidOutAt' | 'paidAmount' | 'correctAmount'>;

export function assignmentAdjustmentDetails(adjustment: PayAdjustment): AssignmentAdjustment {
  const { paidOutAt, paidAmount, correctAmount } = adjustment;
  return { ...technicianAdjustmentDetails(adjustment), paidOutAt, paidAmount, correctAmount };
}

export function waitingAdjustmentDetails(adjustment: PayAdjustment): WaitingAdjustment | null {
  if (adjustment.paidOutAt || !['queued', 'applied'].includes(adjustment.status)) return null;
  return technicianAdjustmentDetails(adjustment);
}

function technicianAdjustmentDetails(adjustment: PayAdjustment): WaitingAdjustment {
  const { id, amount, reason, jobLabel, sourceWeekOf, appliedLogId, appliedWeekOf, at, kind, status } = adjustment;
  return { id, amount, reason, jobLabel, sourceWeekOf, appliedLogId, appliedWeekOf, at, kind, status };
}

export function earningsLogGroups(logs: WeeklyLog[]) {
  const groups = {
    waiting: [] as WeeklyLog[],
    approved: [] as WeeklyLog[],
    paid: [] as WeeklyLog[],
  };
  for (const log of [...logs].sort((a, b) => (weekKeyValue(b.weekOf) || 0) - (weekKeyValue(a.weekOf) || 0))) {
    switch (logDisplayStatus(log)) {
      case 'Submitted': groups.waiting.push(log); break;
      case 'Approved': groups.approved.push(log); break;
      case 'Paid': groups.paid.push(log); break;
    }
  }
  return groups;
}
