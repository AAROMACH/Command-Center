import type { WeeklyLogItem } from './types';

/**
 * Payroll's "Verify" tick on a job in a weekly log.
 *
 * Two different facts were being stored in one field. `confirmationStatus`
 * is the TECH's word — they confirmed they did the job, or they disputed it.
 * `isAdminReviewed` is PAYROLL's word — someone checked the pay and agrees.
 * The toggle used to flip both, so verifying a job the tech had confirmed
 * cleared their confirmation and left the job unverified: the first click
 * appeared to do nothing, and only a second click turned it green.
 *
 * Verifying now says only what payroll means by it, and never edits what the
 * tech said. A disputed job cannot be verified from here at all — a dispute
 * is settled by acknowledging it or by an explicit override, not by a tick.
 */
export function toggleVerified(item: WeeklyLogItem): WeeklyLogItem | null {
  if (item.confirmationStatus === 'disputed') return null;
  return {
    ...item,
    isAdminReviewed: !item.isAdminReviewed,
    // An item with no status sits in the confirmed list already; verifying it
    // records the confirmation rather than leaving the field blank.
    confirmationStatus: item.confirmationStatus || 'confirmed',
  };
}

/** Whether payroll has signed off on this line. */
export const isVerified = (item: Pick<WeeklyLogItem, 'isAdminReviewed'>): boolean => !!item.isAdminReviewed;

/**
 * Lines still needing payroll's attention before the log can be approved.
 * A held job is parked on purpose, and a disputed one is handled elsewhere.
 */
export function unverifiedItems(items: WeeklyLogItem[] = []): WeeklyLogItem[] {
  return items.filter(i =>
    !i.isAdminReviewed
    && i.confirmationStatus !== 'disputed'
    && !i.payHold);
}
