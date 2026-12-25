'use client';

import type { WeeklyLogPay } from '@/lib/payroll';
import { cn } from '@/lib/utils';
import {
  PAY_KIND_DOT, PAY_KIND_HINT, PAY_KIND_LABEL, PAY_KIND_TEXT,
  presentKinds, type PayBreakdown, type PayKind,
} from '@/lib/pay-kinds';
import { cents } from '@/lib/display-money';

export function WeeklyPayBreakdown({
  pay, stacked = false, staffPaid = 0, className,
}: { pay: WeeklyLogPay; stacked?: boolean; staffPaid?: number; className?: string }) {
  return (
    <span className={cn('flex text-[10px] font-mono tabular-nums leading-tight', stacked ? 'flex-col' : 'flex-wrap gap-x-2', className)}
      title="Work pay, reimbursements (net of the Field Nation fee), and adjustments">
      <span className={PAY_KIND_TEXT.job}>Work ${cents(pay.jobPay)}</span>
      <span className={PAY_KIND_TEXT.reimbursement}>Reimb. ${cents(pay.reimbursementPay)}</span>
      {pay.adjustmentPay !== 0 && (
        <span className={PAY_KIND_TEXT.adjustment}>Adj. {pay.adjustmentPay > 0 ? '+' : '−'}${cents(Math.abs(pay.adjustmentPay))}</span>
      )}
      {staffPaid !== 0 && <span className={PAY_KIND_TEXT.staff}>Staff bank paid ${cents(staffPaid)}</span>}
    </span>
  );
}

/**
 * What the colours on this page mean.
 *
 * Colour only helps if it is explained once where it is used. Only the kinds
 * actually present are listed, so a log with no reimbursements does not
 * teach the reader a colour they will not see.
 *
 * Wraps on a phone rather than scrolling sideways: a legend you have to drag
 * is not a legend.
 */
export function PayKindLegend({
  breakdown, kinds, className, showAmounts = false,
}: {
  /** Amounts by kind. Pass this to list only what is present. */
  breakdown?: PayBreakdown;
  /** Or name the kinds outright. */
  kinds?: PayKind[];
  className?: string;
  showAmounts?: boolean;
}) {
  const shown = kinds ?? (breakdown ? presentKinds(breakdown) : []);
  if (shown.length === 0) return null;

  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5', className)}>
      {shown.map(k => (
        <span key={k} className="flex items-center gap-1.5" title={PAY_KIND_HINT[k]}>
          <span className={cn('h-2 w-2 shrink-0 rounded-full', PAY_KIND_DOT[k])} />
          <span className="text-[11px] font-medium text-text-muted">{PAY_KIND_LABEL[k]}</span>
          {showAmounts && breakdown && (
            <span className={cn('font-mono text-[11px] font-semibold tabular-nums', PAY_KIND_TEXT[k])}>
              ${cents(breakdown[k] || 0)}
            </span>
          )}
        </span>
      ))}
    </div>
  );
}
