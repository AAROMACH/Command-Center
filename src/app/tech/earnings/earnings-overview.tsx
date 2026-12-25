import { useMemo } from 'react';
import { ArrowRightLeft, CheckCircle2, ChevronRight, Clock, Hourglass, Receipt, Wallet, type LucideIcon } from 'lucide-react';
import { format, isValid, parseISO } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { earningsLogGroups, type WaitingAdjustment } from '@/lib/earnings-overview';
import type { HeldJob } from '@/lib/pay-holds';
import { computeWeeklyLogSettlement } from '@/lib/payroll';
import type { WeeklyLog, WorkOrder } from '@/lib/types';
import { cn } from '@/lib/utils';
import { displayDate } from '@/lib/display-date';

type EarningsRow = { id: string; label: string; detail?: string; note?: string; amount: number };
type SummaryCard = {
  title: string;
  description: string;
  empty: string;
  singular: string;
  plural: string;
  icon: LucideIcon;
  color: string;
  rows: EarningsRow[];
  estimated?: boolean;
  state?: 'loading' | 'error' | 'ready';
};
export type AdjustmentFeed = { state: 'loading' | 'error' | 'ready'; rows: WaitingAdjustment[] };
type PendingReimbursement = { id: string; source: string; label?: string; sub?: string; date?: string; amount: number };

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const shortDate = (date?: string | null) => {
  if (!date) return '';
  const parsed = parseISO(date);
  return isValid(parsed) ? format(parsed, 'MMM d, yyyy') : '';
};

export function EarningsOverview({ logs, jobsById, pendingReimbursements, holds, adjustments, onRetryAdjustments }: {
  logs: WeeklyLog[];
  jobsById: Map<string, WorkOrder>;
  pendingReimbursements: PendingReimbursement[];
  holds: HeldJob[];
  adjustments: AdjustmentFeed;
  onRetryAdjustments: () => void;
}) {
  const cards = useMemo<SummaryCard[]>(() => {
    const groups = earningsLogGroups(logs);
    const paidIds = new Set(groups.paid.map(log => log.id));
    const logRows = (group: WeeklyLog[], dateKind?: 'Submitted' | 'Paid') => group.map(log => {
      const date = shortDate(dateKind === 'Submitted' ? log.submittedAt : dateKind === 'Paid' ? log.paidAt : undefined);
      const count = log.items?.length || 0;
      return {
        id: log.id,
        label: `Week of ${displayDate(log.weekOf)}`,
        detail: [date && `${dateKind} ${date}`, `${count} ${count === 1 ? 'job' : 'jobs'} logged`].filter(Boolean).join(' · '),
        amount: computeWeeklyLogSettlement(log, jobsById),
      };
    });

    return [
      {
        title: 'Waiting on approval', icon: Clock, color: 'text-text-gold', singular: 'week', plural: 'weeks',
        estimated: true, rows: logRows(groups.waiting, 'Submitted'),
        description: 'Submitted weekly logs awaiting payroll approval. Amounts are estimates.',
        empty: 'No weekly logs are waiting on approval.',
      },
      {
        title: 'Approved', icon: CheckCircle2, color: 'text-text-green', singular: 'week', plural: 'weeks',
        rows: logRows(groups.approved),
        description: 'Payroll approved these weekly logs. They are waiting to be paid out.',
        empty: 'No approved weeks are waiting for payout.',
      },
      {
        title: 'Paid', icon: Wallet, color: 'text-text-green', singular: 'week', plural: 'weeks',
        rows: logRows(groups.paid, 'Paid'),
        description: 'Weekly logs payroll has marked paid.',
        empty: 'No weekly logs have been marked paid yet.',
      },
      {
        title: 'Reimbursements pending', icon: Receipt, color: 'text-text-gold', singular: 'request', plural: 'requests',
        description: 'Receipts, mileage, and job expenses waiting for review.',
        empty: 'No reimbursements are waiting for review.',
        rows: pendingReimbursements.map(item => ({
          id: `${item.source}-${item.id}`, label: item.label || 'Reimbursement',
          detail: [shortDate(item.date), item.sub && item.sub !== item.label && item.sub].filter(Boolean).join(' · '),
          amount: item.amount,
        })),
      },
      {
        title: 'Jobs on hold', icon: Hourglass, color: 'text-brand-blue', singular: 'job', plural: 'jobs',
        description: 'These jobs are excluded from weekly pay until payroll releases them.',
        empty: 'None of your jobs are on hold.',
        rows: holds.map(({ log, item, hold }) => {
          const job = jobsById.get(item.workOrderId);
          return {
            id: `${log.id}-${item.id}`, label: job?.title || job?.description || item.workOrderId?.toUpperCase() || 'Held job',
            detail: `Week of ${displayDate(log.weekOf)}`, note: hold.reason, amount: hold.amount,
          };
        }),
      },
      {
        title: 'Adjustments waiting', icon: ArrowRightLeft, color: 'text-brand-blue', singular: 'adjustment', plural: 'adjustments',
        state: adjustments.state,
        description: 'Pay corrections and released holds that payroll has yet to mark paid.',
        empty: 'No adjustments are waiting for payout.',
        rows: adjustments.rows.map(adjustment => {
          const week = adjustment.appliedWeekOf;
          const weekPaid = adjustment.appliedLogId ? paidIds.has(adjustment.appliedLogId) : false;
          const status = weekPaid ? 'Week paid · adjustment awaiting confirmation'
            : week ? `Scheduled for week of ${displayDate(week)}` : adjustment.status === 'applied' ? 'Assigned to a weekly log' : 'Waiting for a weekly log';
          return {
            id: adjustment.id, label: adjustment.jobLabel || (adjustment.kind === 'held_job' ? 'Released job' : 'Pay adjustment'),
            detail: [status, adjustment.sourceWeekOf && `from week of ${displayDate(adjustment.sourceWeekOf)}`].filter(Boolean).join(' · '),
            note: adjustment.reason, amount: adjustment.amount,
          };
        }),
      },
    ];
  }, [logs, jobsById, pendingReimbursements, holds, adjustments]);

  return (
    <section aria-label="Earnings overview" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {cards.map(card => <EarningsStatusCard key={card.title} card={card} onRetry={onRetryAdjustments} />)}
    </section>
  );
}

function EarningsStatusCard({ card, onRetry }: { card: SummaryCard; onRetry: () => void }) {
  const total = card.rows.reduce((sum, row) => sum + Math.round((Number(row.amount) || 0) * 100), 0) / 100;
  const formattedTotal = `${card.estimated && card.rows.length ? '≈ ' : ''}${usd.format(total)}`;
  const count = card.rows.length;
  const subtitle = card.state === 'loading' ? 'Loading…'
    : card.state === 'error' ? 'Unavailable'
      : `${count} ${count === 1 ? card.singular : card.plural}`;
  const Icon = card.icon;

  return (
    <Sheet>
      <SheetTrigger asChild>
        <button type="button" className="flex min-w-0 flex-col items-start gap-2 rounded-xl border border-border-main bg-bg-secondary p-3 text-left transition-colors hover:border-brand-blue/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue sm:p-4">
          <span className="flex w-full items-center justify-between text-text-muted">
            <Icon size={17} className={card.color} aria-hidden="true" />
            <ChevronRight size={15} aria-hidden="true" />
          </span>
          <span className="flex-1 text-[13px] font-medium text-text-secondary">{card.title}</span>
          <span className={cn('w-full break-words text-xl font-bold tabular-nums leading-tight', card.color)}>
            {card.state === 'loading' || card.state === 'error' ? '—' : formattedTotal}
          </span>
          <span className="text-[12px] text-text-muted">{subtitle}</span>
        </button>
      </SheetTrigger>
      <SheetContent side="right" className="flex w-full flex-col gap-0 border-border-main bg-bg-elevated p-0 sm:max-w-md">
        <SheetHeader className="shrink-0 border-b border-border-sub px-5 pb-4 pt-6 pr-11 text-left">
          <SheetTitle>{card.title}</SheetTitle>
          <SheetDescription>{card.description}</SheetDescription>
          {card.state !== 'loading' && card.state !== 'error' && (
            <p className={cn('text-2xl font-bold tabular-nums', card.color)}>{formattedTotal}</p>
          )}
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          {card.state === 'loading' ? (
            <p className="text-sm text-text-muted" role="status">Loading adjustments…</p>
          ) : card.state === 'error' ? (
            <div className="space-y-3">
              <p className="text-sm text-text-muted">Adjustments couldn’t be loaded.</p>
              <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>
            </div>
          ) : count === 0 ? (
            <p className="rounded-lg border border-dashed border-border-sub p-4 text-sm text-text-muted">{card.empty}</p>
          ) : (
            <ul className="divide-y divide-border-sub rounded-lg border border-border-sub bg-bg-secondary">
              {card.rows.map(row => (
                <li key={row.id} className="flex items-start justify-between gap-3 p-3">
                  <div className="min-w-0 space-y-1">
                    <p className="break-words text-[13px] font-semibold text-text-primary">{row.label}</p>
                    {row.detail && <p className="break-words text-[12px] text-text-muted">{row.detail}</p>}
                    {row.note && <p className="break-words text-[12px] text-text-secondary">{row.note}</p>}
                  </div>
                  <p className={cn('shrink-0 whitespace-nowrap font-mono text-[13px] font-semibold', card.color)}>
                    {usd.format(Number(row.amount) || 0)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
