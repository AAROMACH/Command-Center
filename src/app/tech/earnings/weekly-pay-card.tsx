import { useId, type ReactNode } from 'react';
import { ChevronRight, Download } from 'lucide-react';
import { WeeklyPayBreakdown } from '@/components/pay-kind-legend';
import { StatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { adjustmentForText } from '@/lib/pay-adjustments';
import { PAY_KIND_SOFT, PAY_KIND_TEXT, type PayKind } from '@/lib/pay-kinds';
import { computeWeeklyLogPay, countedItems, effectiveJobPay, weeklyLogReimbursementLines } from '@/lib/payroll';
import type { WeeklyLog, WorkOrder } from '@/lib/types';
import { cn } from '@/lib/utils';
import { logDisplayStatus } from '@/lib/weekly-log-core';
import { displayWorkOrderNumber } from '@/lib/work-order-identity';
import { displayDate } from '@/lib/display-date';
import { formatClock } from '@/lib/time-on-site';
import { cents } from '@/lib/display-money';

export function WeeklyPayCard({ log, jobsById, hasOpenDispute, expanded, onToggle, onDownload }: {
  log: WeeklyLog;
  jobsById: Map<string, WorkOrder>;
  hasOpenDispute: boolean;
  expanded: boolean;
  onToggle: () => void;
  onDownload: () => void;
}) {
  const detailsId = useId();
  const pay = computeWeeklyLogPay(log, jobsById);
  const approved = log.status === 'Approved';
  const total = `${approved ? '' : '≈ '}$${cents(pay.total)}`;

  return (
    <article aria-label={`Week of ${displayDate(log.weekOf)}`} className={cn('rounded-xl border bg-bg-primary', expanded ? 'border-brand-blue/60' : 'border-border-sub')}>
      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-t-xl px-3 py-3 sm:px-4', expanded && 'bg-brand-blue/5')}>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={onToggle}
          className="flex min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-blue"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <ChevronRight size={16} aria-hidden="true" className={cn('shrink-0 text-brand-blue transition-transform', expanded && 'rotate-90')} />
            <span className="text-[13px] font-semibold text-text-primary">Week of {displayDate(log.weekOf)}</span>
            <StatusBadge as="span" kind="log" value={logDisplayStatus(log)} className="shrink-0" />
          </span>
          <WeeklyPayBreakdown pay={pay} className="order-last basis-full gap-y-1 pl-[22px] md:order-none md:flex-1 md:basis-32 md:pl-0" />
          <span className="ml-auto flex shrink-0 items-baseline gap-1.5 text-right" title={approved ? undefined : 'Estimated until payroll approves'}>
            <span className="text-[10px] font-medium text-text-muted">{approved ? 'Total' : 'Estimate'}</span>
            <span className="whitespace-nowrap font-mono text-sm font-semibold text-text-primary">{total}</span>
          </span>
        </button>
        {approved && (
          <Button type="button" variant="outline" size="sm" className="ml-auto shrink-0 gap-1.5 px-2" onClick={onDownload}>
            <Download size={12} aria-hidden="true" /> Pay stub
          </Button>
        )}
        {hasOpenDispute && (
          <div className="basis-full pl-[22px]">
            <Badge variant="destructive" className="text-[10px]">Dispute under review</Badge>
          </div>
        )}
      </div>
      <div id={detailsId} hidden={!expanded}>
        {expanded && <WeeklyPayDetails log={log} jobsById={jobsById} approved={approved} total={total} />}
      </div>
    </article>
  );
}

function WeeklyPayDetails({ log, jobsById, approved, total }: {
  log: WeeklyLog;
  jobsById: Map<string, WorkOrder>;
  approved: boolean;
  total: string;
}) {
  const jobs = countedItems(log);
  const heldJobs = (log.items || []).flatMap(item => item.payHold ? [{ item, hold: item.payHold }] : []);
  const reportedJobs = (log.missingAssignmentReports || [])
    .filter(report => report.isAudited)
    .map(report => ({ report, pay: (report.jobType === 'Imported' ? report.finalPay : report.pay) || 0 }))
    .filter(({ pay }) => pay !== 0);
  const reimbursements = weeklyLogReimbursementLines(log);
  const pendingReimbursements = (log.reimbursements || []).filter(reimbursement => reimbursement.status === 'pending');
  const adjustments = log.payAdjustments || [];

  return (
    <div className="space-y-3 border-t border-brand-blue/30 px-3 py-3 sm:px-4">
      <PayGroup kind="job" title="Work pay">
        {jobs.length === 0 && reportedJobs.length === 0 && (
          <p className="px-3 pb-3 pt-1 text-[12px] text-text-muted">No payable jobs this week.</p>
        )}
        {jobs.map(item => {
          const job = jobsById.get(item.workOrderId);
          return (
            <PayLine key={item.id} label={job?.title || job?.description || 'Untitled job'}
              note={[
                item.workOrderId && `ASMT ${item.workOrderId.toUpperCase()}`,
                job && `WO# ${displayWorkOrderNumber(job)}`, job?.scheduleDate && displayDate(job.scheduleDate), job?.scheduleTime && formatClock(job.scheduleTime),
              ].filter(Boolean).join(' · ')}
              amount={`${approved ? '' : '≈ '}$${cents(effectiveJobPay(item, job))}`}
            />
          );
        })}
        {reportedJobs.map(({ report, pay }) => (
          <PayLine key={report.id} label={report.summary || report.clientName || 'Reported job'}
            note={['Job you reported', report.date, report.externalWorkOrderId && `WO# ${report.externalWorkOrderId}`].filter(Boolean).join(' · ')}
            amount={`$${cents(pay)}`}
          />
        ))}
      </PayGroup>
      {(reimbursements.length > 0 || pendingReimbursements.length > 0) && (
        <PayGroup kind="reimbursement" title="Reimbursements">
          {reimbursements.map(reimbursement => (
            <PayLine key={reimbursement.id} label={reimbursement.description} amount={`$${cents(reimbursement.net)}`} />
          ))}
          {pendingReimbursements.map(reimbursement => (
            <PayLine key={reimbursement.id} label={reimbursement.description || 'Reimbursement'}
              note="Pending review · excluded from this week’s total"
              amount={`$${cents(Number(reimbursement.amount || 0))}`}
            />
          ))}
        </PayGroup>
      )}
      {adjustments.length > 0 && (
        <PayGroup kind="adjustment" title="Adjustments">
          {adjustments.map(adjustment => {
            const amount = Number(adjustment.amount) || 0;
            return (
              <PayLine key={adjustment.id}
                label={adjustment.kind === 'held_job' ? `Held job paid · ${adjustment.jobLabel || adjustment.workOrderId?.toUpperCase() || 'Job'}` : 'Pay adjustment'}
                note={adjustment.kind === 'held_job' ? `From the week of ${displayDate(adjustment.sourceWeekOf)}` : [adjustmentForText(adjustment), adjustment.reason].filter(Boolean).join(' · ')}
                amount={`${amount < 0 ? '−' : '+'}$${cents(Math.abs(amount))}`}
              />
            );
          })}
        </PayGroup>
      )}
      {heldJobs.length > 0 && (
        <PayGroup kind="adjustment" title="On hold" note="Excluded from this week’s pay">
          {heldJobs.map(({ item, hold }) => {
            const job = jobsById.get(item.workOrderId);
            return (
              <PayLine key={item.id} label={job?.title || job?.description || 'Held job'}
                note={[job && `WO# ${displayWorkOrderNumber(job)}`, hold.status === 'released' ? 'Released to a later week' : hold.reason].filter(Boolean).join(' · ')}
                amount={`$${cents(hold.amount)}`}
              />
            );
          })}
        </PayGroup>
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-brand-blue/30 bg-brand-blue/5 px-3 py-2.5">
        <p className="text-[13px] font-semibold text-text-primary">{approved ? 'Total for this week' : 'Estimated total for this week'}</p>
        <p className="font-mono text-sm font-bold text-brand-blue">{total}</p>
      </div>
    </div>
  );
}

function PayGroup({ kind, title, note, children }: { kind: PayKind; title: string; note?: string; children: ReactNode }) {
  const textColor = kind === 'reimbursement' ? 'text-text-gold' : PAY_KIND_TEXT[kind];
  return (
    <section className={cn('rounded-lg border', PAY_KIND_SOFT[kind], textColor)}>
      <div className="flex flex-wrap items-baseline gap-x-2 px-3 pt-2.5">
        <h3 className={cn('text-[13px] font-semibold', textColor)}>{title}</h3>
        {note && <p className="text-[11px] font-medium text-text-secondary">{note}</p>}
      </div>
      <div className="divide-y divide-border-sub">{children}</div>
    </section>
  );
}

function PayLine({ label, note, amount }: { label: string; note?: string; amount: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-3 py-2">
      <div className="min-w-0">
        <p className="break-words text-[12px] font-medium text-text-primary">{label}</p>
        {note && <p className="mt-0.5 break-words text-[11px] text-text-muted">{note}</p>}
      </div>
      <p className="shrink-0 whitespace-nowrap font-mono text-[12px] font-semibold">{amount}</p>
    </div>
  );
}
