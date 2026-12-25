'use client';
import { logDisplayStatus } from '@/lib/weekly-log-core';

import { useState, useEffect, useMemo, useCallback, useRef, type ReactNode } from 'react';
import type { WeeklyLog, Technician, WorkOrder, WeeklyLogItem, FinancialRecord, PayrollDispute, TripLog, MissingAssignmentReport, DisputeKind, DisputeResolution, PayAdjustment } from '@/lib/types';
import { onSiteSessions } from '@/lib/time-on-site';
import { applySiteCorrections } from '@/lib/site-time-corrections';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/status-badge';
import { EmptyState } from '@/components/empty-state';
import { 
    AlertTriangle, 
    CheckCircle2, 
    ShieldAlert, 
    Check, 
    X,
    ExternalLink,
    DollarSign,
    Wrench,
    Clock,
    ClipboardCheck,
    Trash2,
    Undo2,
    MessageSquare,
    AlertCircle,
    Calendar as CalendarIcon,
    ShieldCheck,
    FileCheck,
    Pencil,
    Activity as ActivityIcon,
    ChevronRight,
    MapPin,
    Save,
    RotateCcw,
    Lock,
    Unlock,
    Loader2,
    Receipt,
} from 'lucide-react';
import { cn, formatCityState, sanitize } from '@/lib/utils';
import { FIELD_NATION_FEE_RATE, jobFeeRate, netOfFieldNationFee, computeWeeklyLogPay, effectiveJobPay } from '@/lib/payroll';
import { DEFAULT_HOLD_REASON, heldJobs, holdJobPay, reholdReleasedJob, releaseHeldJob, undoJobHold } from '@/lib/pay-holds';
import { DISPUTE_CARDS, PAYROLL_TICKET_CARDS, disputeKindOf, firstName, isLegacyOtherReason, shortWeek, type CardContext } from '@/lib/disputes';
import { createDocId } from '@/lib/generateId';
import { ID_PREFIXES } from '@/lib/constants';
import { fieldNationUrl, displayWorkOrderNumber, externalWorkOrderId, normalizeExternalId } from '@/lib/work-order-identity';
import { WorkOrderId } from '@/components/work-order-id';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { differenceInMinutes, parseISO, format } from 'date-fns';
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { db, auth } from '@/lib/firebase';
import { NotificationService } from '@/lib/notification-service';
import { LogApprovalHistory } from './log-approval-history';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, arrayUnion, collection, query, where, onSnapshot, runTransaction } from 'firebase/firestore';
import { isLockedLog, assignedTechOf, weekOfForScheduleDate } from '@/lib/weekly-log-core';
import { isSuperAdmin } from '@/lib/permissions';
import { returnJobToPool } from '@/lib/job-moves';
import { auditEvent } from '@/lib/audit';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';
import { JobDetailDialog } from '@/components/job-detail-dialog';
import { PayrollTicketDecision } from '@/components/payroll-ticket-decision';
import { adjustmentForText, updatePayAdjustment } from '@/lib/pay-adjustments';
import { toggleVerified, unverifiedItems } from '@/lib/payroll-verify';
import { heldPaidOnRate, itemsNeedingTotal, needsTotalPay, suggestTotalPay, type SuggestedTotal } from '@/lib/job-total-pay';
import { FN_ROWS } from '@/lib/fn-reports';
import { PAY_KIND_DOT, PAY_KIND_SOFT, PAY_KIND_TEXT } from '@/lib/pay-kinds';
import { PayKindLegend, WeeklyPayBreakdown } from '@/components/pay-kind-legend';
import { StaffPayOnLog, useStaffPayOnLog } from '@/components/staff-pay-on-log';
import { money } from '@/lib/financial-summary';
import { askConfirm, askText } from '@/lib/ask';
import { displayDate } from '@/lib/display-date';
import { formatClock } from '@/lib/time-on-site';
import { cents } from '@/lib/display-money';

type PayrollReviewDialogProps = {
    isOpen: boolean;
    setIsOpen: (open: boolean) => void;
    log: WeeklyLog | null;
    technician: Technician | undefined;
    missions: WorkOrder[];
    allTechnicians?: Technician[];
    // Every tech's weekly logs — used to look up the counterpart's pay on a
    // shared job (lead <-> helper) so the admin can set appropriate pay for
    // whichever side they're currently auditing.
    allWeeklyLogs?: WeeklyLog[];
    staffBankLogId: string | null;
    onStatusChange: (logId: string, status: WeeklyLog['status'], total?: number) => void;
    /** Open on a pay dispute sent after approval. */
    initialTab?: 'post-approval';
};

/**
 * Quicklink tag: on a lead's job row, shows the helper's pay on that same
 * job; on a helper's job row, shows the lead's pay instead. Looks the
 * counterpart's weekly-log item up across every tech's logs by workOrderId,
 * so the admin can see both sides while deciding what's appropriate to pay.
 * Renders nothing if the counterpart hasn't filed that job yet.
 */
function CounterpartPayBadge({
    workOrderId,
    wantHelper,
    allWeeklyLogs,
    allTechnicians,
}: {
    workOrderId: string;
    wantHelper: boolean;
    allWeeklyLogs: WeeklyLog[];
    allTechnicians: Technician[];
}) {
    const counterpart = useMemo(() => {
        for (const log of allWeeklyLogs) {
            const item = (log.items || []).find(i => i.workOrderId === workOrderId && !!i.isHelper === wantHelper);
            if (item) {
                return {
                    techName: allTechnicians.find(t => t.id === log.techId)?.name || log.techId,
                    jobPay: item.jobPay || 0,
                    weekOf: log.weekOf,
                    status: log.status,
                };
            }
        }
        return null;
    }, [allWeeklyLogs, allTechnicians, workOrderId, wantHelper]);

    if (!counterpart) return null;

    return (
        <Popover>
            <PopoverTrigger asChild onClick={e => e.stopPropagation()}>
                <button type="button">
                    <Badge variant="outline" className={cn(
                        "text-[10px] font-semibold uppercase tracking-wide px-1.5 cursor-pointer hover:brightness-110 transition-all",
                        "bg-brand-blue/10 border-brand-blue/30 text-brand-blue"
                    )}>
                        {wantHelper ? 'Helper added' : 'As helper'}
                    </Badge>
                </button>
            </PopoverTrigger>
            <PopoverContent className="w-56 p-3 bg-bg-elevated border-border-main shadow-md text-left" onClick={e => e.stopPropagation()}>
                <p className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">{wantHelper ? 'Helper pay' : 'Lead pay'}</p>
                <p className="text-[13px] font-semibold text-text-primary mt-1">{counterpart.techName}</p>
                <p className="text-lg font-mono font-bold text-text-green mt-0.5">${cents(counterpart.jobPay)}</p>
                <p className="text-[11px] text-text-muted mt-1">Week of {displayDate(counterpart.weekOf)} · {counterpart.status}</p>
            </PopoverContent>
        </Popover>
    );
}

/**
 * A helper's own line on their week: the pay they get, paid exactly as
 * entered (no Field Nation fee or split). Saved onto this log's item only.
 */
function HelperPayBox({ item, logId, locked, onSaved }: {
    item: WeeklyLogItem; logId: string; locked: boolean; onSaved: (items: WeeklyLogItem[]) => void;
}) {
    const { toast } = useToast();
    const [draft, setDraft] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const value = draft ?? String(item.jobPay ?? '');
    const save = async () => {
        const amount = Math.round((Number(draft) || 0) * 100) / 100;
        if (amount < 0) return;
        setSaving(true);
        try {
            const ref = doc(db, 'weeklyLogs', logId);
            const fresh = (await getDoc(ref)).data() as WeeklyLog | undefined;
            if (!fresh) throw new Error('This log no longer exists.');
            if (isLockedLog(fresh as any)) throw new Error('This week is already approved or paid — reopen it to change the pay.');
            const items = (fresh.items || []).map(i => i.id === item.id ? { ...i, jobPay: amount, payoutAmount: amount } : i);
            await updateDoc(ref, { items: sanitize(items) });
            onSaved(items);
            setDraft(null);
            toast({ title: 'Helper pay saved', description: `$${cents(amount)}, paid as entered.` });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not save helper pay', description: e.message });
        } finally {
            setSaving(false);
        }
    };
    return (
        <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-md bg-bg-tertiary/30 border border-border-sub">
            <div className="text-left">
                <p className="text-[11px] text-text-muted">Helper pay</p>
                {locked ? (
                    <p className="text-[13px] font-mono font-semibold text-text-green leading-tight">${cents(item.jobPay || 0)}</p>
                ) : (
                    <div className="flex items-center gap-1.5">
                        <div className="relative">
                            <DollarSign size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted" />
                            <Input type="number" inputMode="decimal" min={0} step="0.01" value={value} placeholder="0"
                                onChange={e => setDraft(e.target.value)} className="h-9 w-28 pl-6 font-mono text-[13px]" aria-label="Helper pay" />
                        </div>
                        <Button size="sm" className="h-9" disabled={saving || draft === null} onClick={save}>
                            {saving ? <Loader2 size={13} className="animate-spin" /> : 'Save'}
                        </Button>
                    </div>
                )}
            </div>
            <p className="text-[11px] text-text-muted max-w-[220px]">Paid to the helper as entered — no FN fee or split. The lead’s pay isn’t affected.</p>
        </div>
    );
}

/**
 * "Helper added" on a lead's job: every helper's entry for this job, with their
 * pay editable right here. Saving writes the pay onto the HELPER's own weekly
 * log, marks it verified and tags it "Approved from lead's log", so payroll
 * doesn't price it again or pay the wrong total. A helper week that's already
 * approved / paid is shown locked.
 */
function HelperPayEditor({ workOrderId, leadLog, allWeeklyLogs, allTechnicians, canEdit }: {
    workOrderId: string;
    leadLog: WeeklyLog;
    allWeeklyLogs: WeeklyLog[];
    allTechnicians: Technician[];
    canEdit: boolean;
}) {
    const { toast } = useToast();
    const helpers = useMemo(() => allWeeklyLogs.flatMap(log => (log.items || [])
        .filter(i => i.workOrderId === workOrderId && i.isHelper && !i.helperRemoved)
        .map(item => ({ log, item, name: allTechnicians.find(t => t.id === log.techId)?.name || log.techId }))),
    [allWeeklyLogs, allTechnicians, workOrderId]);
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const [saving, setSaving] = useState<string | null>(null);

    const save = async (logId: string, itemId: string, name: string) => {
        const amount = Math.round((Number(drafts[itemId]) || 0) * 100) / 100;
        if (amount < 0) return;
        setSaving(itemId);
        try {
            const ref = doc(db, 'weeklyLogs', logId);
            const fresh = (await getDoc(ref)).data() as WeeklyLog | undefined;
            if (!fresh) throw new Error("The helper's log no longer exists.");
            if (isLockedLog(fresh as any)) throw new Error(`${name}'s week is already approved or paid — reopen it to change the pay.`);
            const by = auth.currentUser?.displayName || 'Payroll';
            const items = (fresh.items || []).map(i => i.id === itemId ? {
                ...i, jobPay: amount, payoutAmount: amount, isAdminReviewed: true, confirmationStatus: 'confirmed' as const,
                approvedFromLeadLog: { leadLogId: leadLog.id, leadTechId: leadLog.techId, by, at: new Date().toISOString() },
            } : i);
            await updateDoc(ref, { items: sanitize(items) });
            toast({ title: 'Helper pay saved', description: `$${cents(amount)} on ${name}'s log, marked approved from this log.` });
            setDrafts(prev => { const n = { ...prev }; delete n[itemId]; return n; });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not save helper pay', description: e.message });
        } finally {
            setSaving(null);
        }
    };

    if (!helpers.length) return null;
    return (
        <Popover>
            <PopoverTrigger asChild onClick={e => e.stopPropagation()}>
                <button type="button">
                    <Badge variant="outline" className="text-[10px] font-semibold uppercase tracking-wide px-1.5 cursor-pointer hover:brightness-110 transition-all bg-brand-blue/10 border-brand-blue/30 text-brand-blue">
                        Helper added{helpers.length > 1 ? ` (${helpers.length})` : ''}
                    </Badge>
                </button>
            </PopoverTrigger>
            <PopoverContent className="w-72 max-w-[calc(100vw-2rem)] p-3 bg-bg-elevated border-border-main shadow-md text-left space-y-3" onClick={e => e.stopPropagation()}>
                <div>
                    <p className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">Helper pay</p>
                    <p className="text-[11px] text-text-muted">Paid to the helper as entered — no FN fee or split.</p>
                </div>
                {helpers.map(({ log, item, name }) => {
                    const locked = isLockedLog(log as any);
                    const tagged = !!item.approvedFromLeadLog;
                    const value = drafts[item.id] ?? String(item.jobPay ?? '');
                    return (
                        <div key={item.id} className="space-y-1.5 border-t border-border-sub pt-2 first:border-0 first:pt-0">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-[13px] font-semibold text-text-primary truncate">{name}</p>
                                <span className="text-[11px] text-text-muted shrink-0">Week of {displayDate(log.weekOf)}</span>
                            </div>
                            {canEdit && !locked ? (
                                <div className="flex items-center gap-1.5">
                                    <div className="relative flex-1">
                                        <DollarSign size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted" />
                                        <Input type="number" inputMode="decimal" min={0} step="0.01" value={value} placeholder="0"
                                            onChange={e => setDrafts(prev => ({ ...prev, [item.id]: e.target.value }))}
                                            className="h-9 pl-6 font-mono text-[13px]" aria-label={`${name} helper pay`} />
                                    </div>
                                    <Button size="sm" className="h-9" disabled={saving === item.id || drafts[item.id] === undefined}
                                        onClick={() => save(log.id, item.id, name)}>
                                        {saving === item.id ? <Loader2 size={13} className="animate-spin" /> : 'Save'}
                                    </Button>
                                </div>
                            ) : (
                                <p className="text-lg font-mono font-bold text-text-green">${cents(item.jobPay || 0)}</p>
                            )}
                            <p className="text-[11px] text-text-muted">
                                {locked ? `${logDisplayStatus(log)} — locked` : tagged ? 'Approved from this lead’s log' : 'Not priced yet'}
                            </p>
                        </div>
                    );
                })}
            </PopoverContent>
        </Popover>
    );
}

/**
 * @fileOverview Internal Audit Sub-Component for individual mission settlement.
 * Implements a local buffer protocol to ensure notifications only trigger on finalized save.
 *
 * Financial formulas below are untouched — only layout/sizing changed for
 * legibility, plus a non-destructive auto-fill of the Reimb. field from
 * approved job reimbursements (see approvedReimbTotal effect), and of Pay on
 * hourly / blended jobs that still hold only their rate (lib/job-total-pay).
 */
type PayDrafts = Map<string, () => Partial<WorkOrder> | null>;

function ImportedJobAudit({
    wo,
    suggested = null,
    drafts,
    onUpdateWorkOrder,
    approvedReimbTotal = 0,
    isLocked = false,
    commitLabel,
}: {
    wo: WorkOrder;
    /** Total worked out for a job that still holds only its rate. */
    suggested?: SuggestedTotal | null;
    /** Where Verify finds what this calculator shows, to save it in one step. */
    drafts?: PayDrafts;
    onUpdateWorkOrder: (id: string, updates: Partial<WorkOrder>) => void;
    approvedReimbTotal?: number;
    isLocked?: boolean;
    /** Always show the save button with this label (a dispute's "Add it and pay"). */
    commitLabel?: string;
}) {
    // Local Buffer State. Older imported jobs can have pay missing or saved as
    // text — read everything as a number so every field is editable.
    const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    const savedPay = num(wo.pay), savedReimb = num(wo.auditReimbursement), savedOverhead = num(wo.auditOverhead);
    // Hourly / blended with no total saved: `pay` is only the rate, so show the
    // worked-out total, or blank when there's nothing to work it out from.
    const missingTotal = !isLocked && needsTotalPay(wo);
    const [typedPay, setTypedPay] = useState<number | null>(null);
    const basePay = missingTotal ? suggested?.amount ?? 0 : savedPay;
    const localPay = typedPay ?? basePay;
    const canSavePay = !missingTotal || typedPay !== null || !!suggested;
    const [localReimb, setLocalReimb] = useState(savedReimb || approvedReimbTotal || 0);
    const [localOverhead, setLocalOverhead] = useState(savedOverhead);
    const prevApprovedTotal = useRef(approvedReimbTotal);

    // Auto-fill the Reimb. field from newly-approved reimbursements — only
    // when the admin hasn't already edited it away from the last auto-filled
    // value, so an in-progress manual edit is never silently overwritten.
    useEffect(() => {
        if (approvedReimbTotal !== prevApprovedTotal.current) {
            setLocalReimb(current => current === prevApprovedTotal.current ? approvedReimbTotal : current);
            prevApprovedTotal.current = approvedReimbTotal;
        }
    }, [approvedReimbTotal]);

    const isEdited = localPay !== basePay || localReimb !== savedReimb || localOverhead !== savedOverhead;
    const isDirty = isEdited || missingTotal;

    // Dynamic Financial Projections (Local).
    // The Field Nation fee is taken off labor AND reimbursement; the tech nets
    // the remainder of each. Aaromach keeps a clean 50% of net labor (minus
    // overhead) and no longer absorbs the fee on reimbursements — a $100
    // reimbursement pays the tech netOfFieldNationFee($100) = $84.15.
    const fnFeeLabor = localPay * jobFeeRate(wo);
    const fnFeeReimb = localReimb * FIELD_NATION_FEE_RATE;
    const totalFnFee = fnFeeLabor + fnFeeReimb;
    const netLabor = localPay - fnFeeLabor;
    const laborPayout = netLabor * 0.50;                 // tech's labor share (stored as finalPay)
    const reimbPayout = netOfFieldNationFee(localReimb); // tech's reimbursement, net of the FN fee
    const aaromachPay = laborPayout + localOverhead;     // overhead goes back to Aaromach (added)

    const updates = (): Partial<WorkOrder> => ({
        pay: localPay,
        auditReimbursement: localReimb,
        auditOverhead: localOverhead,
        // Store LABOR ONLY. Reimbursement is added once, net of fee, at the
        // log-total level so it is never double-counted.
        finalPay: Math.max(0, laborPayout)
    });
    const handleCommit = () => {
        if (isLocked || !canSavePay) return;
        onUpdateWorkOrder(wo.id, updates());
    };
    useEffect(() => {
        if (!drafts) return;
        drafts.set(wo.id, () => (canSavePay ? updates() : null));
        return () => { drafts.delete(wo.id); };
    });

    const handleReset = () => {
        setTypedPay(null);
        setLocalReimb(savedReimb);
        setLocalOverhead(savedOverhead);
    };

    return (
        <div className={cn(
            "flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-x-4 sm:gap-y-2 p-2 bg-bg-primary border rounded-lg text-left w-full min-w-0 max-w-full transition-all",
            isDirty ? "border-brand-red ring-1 ring-brand-red/20 shadow-sm" : "border-border-sub"
        )} onClick={e => e.stopPropagation()}>
             <div className="grid grid-cols-3 gap-2 w-full sm:flex sm:flex-row sm:flex-wrap sm:items-center sm:w-auto">
                <div className="flex flex-col items-start gap-1 min-w-0 sm:flex-row sm:items-center sm:gap-2 sm:w-auto">
                    <Label className="text-[11px] font-medium text-text-muted whitespace-nowrap">Pay</Label>
                    <div className="relative w-full sm:w-auto">
                        <DollarSign size={10} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-text-muted" />
                        <Input
                            type="number"
                            value={localPay === 0 ? '' : localPay}
                            placeholder="0"
                            disabled={isLocked}
                            onChange={(e) => setTypedPay(e.target.value === '' && missingTotal ? null : parseFloat(e.target.value) || 0)}
                            className="h-7 w-full sm:w-28 text-xs pl-5 bg-bg-secondary font-mono font-bold border border-border-sub shadow-none focus-visible:ring-1 disabled:opacity-50 disabled:cursor-not-allowed"
                        />
                    </div>
                </div>
                <div className="flex flex-col items-start gap-1 min-w-0 sm:flex-row sm:items-center sm:gap-2 sm:w-auto">
                    <Label className="text-[11px] font-medium text-text-muted whitespace-nowrap" title="Reimbursement">Reimb.</Label>
                    <div className="relative w-full sm:w-auto">
                        <DollarSign size={10} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-text-muted" />
                        <Input
                            type="number"
                            value={localReimb === 0 ? '' : localReimb}
                            placeholder="0"
                            disabled={isLocked}
                            onChange={(e) => setLocalReimb(parseFloat(e.target.value) || 0)}
                            className="h-7 w-full sm:w-20 text-xs pl-5 bg-bg-secondary font-mono border border-border-sub shadow-none focus-visible:ring-1 disabled:opacity-50 disabled:cursor-not-allowed"
                        />
                        {localReimb > 0 && (
                            <span className={cn("block sm:absolute sm:left-0 sm:top-full mt-0.5 text-[11px] font-medium whitespace-nowrap", PAY_KIND_TEXT.reimbursement)} title="Reimbursement paid to tech, net of the Field Nation fee">
                                → ${cents(reimbPayout)} to tech
                            </span>
                        )}
                    </div>
                </div>
                <div className="flex flex-col items-start gap-1 min-w-0 sm:flex-row sm:items-center sm:gap-2 sm:w-auto">
                    <Label className="text-[11px] font-medium text-text-muted whitespace-nowrap" title="Overhead">Overhead</Label>
                    <div className="relative w-full sm:w-auto">
                        <DollarSign size={10} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-text-muted" />
                        <Input
                            type="number"
                            value={localOverhead === 0 ? '' : localOverhead}
                            placeholder="0"
                            disabled={isLocked}
                            onChange={(e) => setLocalOverhead(parseFloat(e.target.value) || 0)}
                            className="h-7 w-full sm:w-20 text-xs pl-5 bg-bg-secondary font-mono border border-border-sub shadow-none focus-visible:ring-1 disabled:opacity-50 disabled:cursor-not-allowed"
                        />
                    </div>
                </div>
             </div>

             <div className="grid grid-cols-4 gap-1.5 min-w-0 w-full sm:flex sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3 sm:gap-y-1 sm:w-auto sm:pl-3 sm:border-l border-border-sub/50">
                <div className="flex flex-col items-start gap-0.5 min-w-0 sm:flex-row sm:items-center sm:gap-1 sm:w-auto whitespace-nowrap">
                    <span className="text-[11px] font-medium text-text-muted" title="Field Nation fee (15.85%)">FN fee<span className="hidden sm:inline"> (15.85%)</span></span>
                    <span className="text-[12px] font-mono font-bold text-text-primary">${cents(totalFnFee)}</span>
                </div>
                <div className="flex flex-col items-start gap-0.5 min-w-0 sm:flex-row sm:items-center sm:gap-1 sm:w-auto whitespace-nowrap">
                    <span className="text-[11px] font-medium text-text-muted">Net</span>
                    <span className="text-[12px] font-mono font-bold text-text-primary">${cents(netLabor)}</span>
                </div>
                <div className="flex flex-col items-start gap-0.5 min-w-0 sm:flex-row sm:items-center sm:gap-1 sm:w-auto whitespace-nowrap">
                    <span className="text-[11px] font-medium text-text-green">Tech pay</span>
                    <span className="text-[11px] font-mono font-bold text-text-green" title="Tech labor payout (50% of net labor). Reimbursement is added separately, net of the FN fee.">${cents(laborPayout)}</span>
                </div>
                <div className="flex flex-col items-start gap-0.5 min-w-0 sm:flex-row sm:items-center sm:gap-1 sm:w-auto whitespace-nowrap">
                    <span className="text-[11px] font-medium text-brand-red">Aaromach</span>
                    <span className="text-[11px] font-mono font-bold text-brand-red">${cents(aaromachPay)}</span>
                </div>
             </div>

             {missingTotal && (
                <p className={cn("w-full text-[11px]", suggested ? "text-text-muted" : "text-accent-gold")}>
                    {suggested
                        ? <>Total filled in: {suggested.note}. Check it, then {drafts ? 'Verify or Save' : 'save'}.</>
                        : <>Only the {wo.payType === 'hourly' ? `hourly rate ($${cents(savedPay)}/hr)` : `base pay ($${cents(savedPay)})`} is on this job and no hours were found. Enter the total pay.</>}
                </p>
             )}

             {(isDirty || (commitLabel && !isLocked)) && (
                <div className="flex items-center gap-1.5 ml-auto">
                    {isEdited && (
                        <button
                            onClick={handleReset}
                            className="h-7 px-2.5 rounded-md bg-bg-tertiary flex items-center gap-1 text-text-muted hover:text-text-primary transition-colors text-[12px] font-medium"
                            title="Reset changes"
                        >
                            <RotateCcw size={12}/> Reset
                        </button>
                    )}
                    <button
                        onClick={handleCommit}
                        disabled={!canSavePay}
                        className={cn("disabled:opacity-50 disabled:cursor-not-allowed rounded-md bg-brand-red flex items-center gap-1 text-white hover:bg-brand-red-hover transition-colors shadow-sm font-medium", commitLabel ? "h-9 px-3 text-[13px]" : "h-7 px-2.5 text-[12px]")}
                        title="Save pay changes"
                    >
                        <Save size={12}/> {commitLabel ? `${commitLabel} $${cents(laborPayout + reimbPayout)}` : 'Save'}
                    </button>
                </div>
             )}
             {isLocked && (
                <div className="flex items-center gap-1 ml-auto text-text-muted" title="Log approved — reopen it above to edit">
                    <Lock size={12}/>
                    <span className="text-[12px] font-medium">Locked</span>
                </div>
             )}
        </div>
    );
}

/**
 * A held job from an earlier week, paid on this log. Field Nation jobs get
 * the same pay calculator as this week's jobs; others a plain amount.
 */
function HeldPaidCard({ adj, wo, suggested, open, locked, onSave, onRehold }: {
    adj: PayAdjustment; wo?: WorkOrder; suggested?: SuggestedTotal | null; open: boolean; locked: boolean; onSave: (amount: number) => Promise<void>; onRehold?: () => Promise<void>;
}) {
    const [editing, setEditing] = useState(open);
    useEffect(() => { if (open) setEditing(true); }, [open]);
    const [amount, setAmount] = useState(String(adj.amount));
    useEffect(() => { setAmount(String(adj.amount)); }, [adj.amount]);
    const isImported = wo?.source === 'Imported';
    return (
        <div id={`held-paid-${adj.id}`} className={cn('rounded-xl border border-dashed bg-bg-secondary p-3 space-y-2 scroll-mt-4', open ? 'border-brand-red/60' : 'border-border-main')}>
            <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-text-primary break-words">{wo?.title || adj.jobLabel || (adj.workOrderId || '').toUpperCase()}</p>
                    <p className="text-[11px] text-text-muted">Done the week of {displayDate(adj.sourceWeekOf)} · paid on this week’s log</p>
                </div>
                <Badge variant="outline" className="shrink-0 text-[10px] uppercase tracking-wide">Earlier week</Badge>
                <span className={cn("shrink-0 font-mono text-[13px] font-semibold", PAY_KIND_TEXT.adjustment)}>${cents(adj.amount)}</span>
            </div>
            {!locked && !adj.paidOutAt && (editing ? (
                isImported && wo ? (
                    <ImportedJobAudit wo={wo} suggested={suggested} commitLabel="Save pay"
                        onUpdateWorkOrder={(_id, u) => onSave(Math.max(0, Number(u.finalPay) || 0) + netOfFieldNationFee(Number(u.auditReimbursement) || 0))} />
                ) : (
                    <div className="flex items-center gap-2">
                        <Label className="text-[12px] text-text-muted shrink-0">Pay</Label>
                        <Input type="number" inputMode="decimal" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} className="h-9 w-32" />
                        <Button size="sm" className="h-9" onClick={() => onSave(Number(amount) || 0)}>Save pay</Button>
                    </div>
                )
            ) : (
                <button type="button" className="text-[12px] font-medium text-brand-red hover:underline" onClick={() => setEditing(true)}>Edit pay</button>
            ))}
            {!locked && !adj.paidOutAt && onRehold && (
                <Button size="sm" variant="outline" className="w-full sm:w-auto h-8 sm:h-7 px-2 text-[11px]" onClick={() => onRehold()}
                    title="Leave this job out of this week's pay until you release it (e.g. waiting on the customer to pay)">
                    Hold pay
                </Button>
            )}
        </div>
    );
}

export function PayrollReviewDialog({ isOpen, setIsOpen, log: initialLog, technician, missions, allTechnicians = [], allWeeklyLogs = [], staffBankLogId, onStatusChange, initialTab }: PayrollReviewDialogProps) {
    const [localLog, setLocalLog] = useState<WeeklyLog | null>(null);
    // Approving pays money out. The last step is a deliberate one.
    const [confirmApprove, setConfirmApprove] = useState(false);
    const [selectedJobForDetail, setSelectedJobForDetail] = useState<WorkOrder | null>(null);
    const [isJobDetailOpen, setIsJobDetailOpen] = useState(false);
    const { toast } = useToast();
    const { hasPermission, user: authUser } = useAuth();
    const superAdmin = isSuperAdmin(authUser);
    const [toolsOpen, setToolsOpen] = useState(false);
    const [toolBusy, setToolBusy] = useState<string | null>(null);
    // Weekly-log review authority (subrole-driven). Approve settles a submitted
    // log; return sends it back to the tech (Deny / Authorize Unsubmit).
    const canApproveLog = hasPermission('admin.logs.approve');
    const canReturnLog = hasPermission('admin.logs.return');
    // Overriding a tech's dispute (sending the job back to Dispatch, or
    // archiving it outright) is a step beyond acknowledging the dispute —
    // gate it the same as reopening a closed assignment.
    const canOverrideDispute = hasPermission('admin.logs.reopen');

    // An Approved log's pay figures are locked. "Reopen to Edit" (same
    // authority as overriding a dispute) moves it back to Submitted — every
    // item, pay figure, reimbursement and totalPayout is left exactly as
    // entered — so payroll can correct it and approve it again through the
    // normal flow. The confirm is inline in the banner rather than a stacked
    // AlertDialog: Radix treats a click in a second modal as an outside click
    // on this Dialog, which closed it and silently discarded the reopen.
    const [reopenConfirming, setReopenConfirming] = useState(false);
    const [reopening, setReopening] = useState(false);

    useEffect(() => {
        if (isOpen && initialLog) {
            setLocalLog(JSON.parse(JSON.stringify(initialLog)));
            setReopenConfirming(false);
        }
    }, [isOpen, initialLog]);

    const isLogApproved = localLog?.status === 'Approved' || (localLog as any)?.status === 'Paid';
    const isLogLockedForEdit = isLogApproved;

    // Post-approval disputes a tech filed against this log after it left
    // Draft — a separate ticket collection, since the log itself is locked
    // from direct tech edits by then.
    const [payrollDisputes, setPayrollDisputes] = useState<PayrollDispute[]>([]);
    useEffect(() => {
        if (!isOpen || !initialLog?.id) { setPayrollDisputes([]); return; }
        const unsub = onSnapshot(
            query(collection(db, 'payrollDisputes'), where('weeklyLogId', '==', initialLog.id)),
            (snap) => setPayrollDisputes(snap.docs.map(d => ({ ...d.data(), id: d.id } as PayrollDispute))),
            () => setPayrollDisputes([]),
        );
        return () => unsub();
    }, [isOpen, initialLog?.id]);

    // Jobs on this log that aren't in the live lists — usually finished jobs
    // since archived to History. Fetched by id so older weeks still show the
    // job's title and the full pay calculator (they used to fall back to a
    // bare "Loading job details…" row with no calculator).
    const [extraJobs, setExtraJobs] = useState<WorkOrder[]>([]);
    const [extraLoading, setExtraLoading] = useState(false);
    const allJobs = useMemo(() => [...missions, ...extraJobs], [missions, extraJobs]);
    useEffect(() => {
        if (!isOpen || !initialLog) return;
        const ids = Array.from(new Set((initialLog.items || []).map(i => i.workOrderId).filter(Boolean)));
        const missing = ids.filter(id => !missions.some(m => m.id === id || m.workOrderId === id));
        if (!missing.length) { setExtraJobs([]); return; }
        let cancelled = false;
        setExtraLoading(true);
        (async () => {
            const found: WorkOrder[] = [];
            for (const id of missing) {
                for (const col of ['assignments', 'activityArchive', 'workOrders']) {
                    try {
                        const snap = await getDoc(doc(db, col, id));
                        if (snap.exists()) { found.push({ ...(snap.data() as WorkOrder), id: snap.id }); break; }
                    } catch { /* not readable here; try the next place */ }
                }
            }
            if (!cancelled) { setExtraJobs(found); setExtraLoading(false); }
        })();
        return () => { cancelled = true; };
    }, [isOpen, initialLog, missions]);

    const findWorkOrder = useCallback((id: string): WorkOrder | undefined => {
        return allJobs.find(wo => wo.id === id) || allJobs.find(wo => wo.workOrderId === id);
    }, [allJobs]);

    const jobsById = useMemo(() => new Map(allJobs.map(m => [m.id, m])), [allJobs]);

    // Jobs held on this tech's EARLIER weeks — they roll forward here each
    // week until payroll pays them (Pay on this week) on an open week.
    const carriedHolds = useMemo(() => (localLog ? heldJobs(allWeeklyLogs, localLog.techId).filter(h => h.log.id !== localLog.id) : []), [allWeeklyLogs, localLog]);
    const canPayHoldsHere = !!localLog && !localLog.paid && (localLog.status === 'Draft' || localLog.status === 'Submitted');
    // The held-jobs box starts collapsed so it doesn't push this week's jobs down.
    const [holdsOpen, setHoldsOpen] = useState(false);
    // Held jobs from earlier weeks paid on THIS log — listed at the bottom of
    // the jobs, apart from this week's own work.
    const paidHeldHere = (localLog?.payAdjustments || []).filter(a => a.kind === 'held_job');
    // The one just added: scrolled to, with its pay calculator open.
    const [justPaidId, setJustPaidId] = useState<string | null>(null);
    useEffect(() => {
        if (!justPaidId) return;
        const t = window.setTimeout(() => document.getElementById(`held-paid-${justPaidId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
        return () => window.clearTimeout(t);
    }, [justPaidId, paidHeldHere.length]);
    // Change a held job's pay on this log (adjustment amount only; the job's
    // original week and record are untouched).
    const saveHeldPay = async (adj: PayAdjustment, amount: number) => {
        if (!localLog) return;
        try {
            const saved = await updatePayAdjustment(adj, { amount, reason: adj.reason }, localLog.id, auth.currentUser?.displayName || 'Payroll', jobsById);
            setLocalLog(prev => prev ? { ...prev, payAdjustments: (prev.payAdjustments || []).map(a => a.id === saved.id ? saved : a) } : prev);
            toast({ title: 'Pay updated', description: `$${cents(saved.amount)} paid on the week of ${displayDate(localLog.weekOf)}.` });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not save', description: e.message });
        }
    };
    // Undo "Pay on this week": the job goes back on hold on its original week.
    const reholdHere = async (adj: PayAdjustment) => {
        if (!localLog) return;
        try {
            await reholdReleasedJob(adj.id, auth.currentUser?.displayName || 'Payroll', jobsById);
            setLocalLog(prev => prev ? { ...prev, payAdjustments: (prev.payAdjustments || []).filter(a => a.id !== adj.id) } : prev);
            toast({ title: 'Job pay on hold', description: `Removed from this week; it waits on the week of ${displayDate(adj.sourceWeekOf, '') || 'its original week'} again.` });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not put it back on hold', description: e.message });
        }
    };
    const payHoldHere = async (logId: string, itemId: string) => {
        if (!localLog) return;
        try {
            const adj = await releaseHeldJob(logId, itemId, localLog.id, auth.currentUser?.displayName || 'Payroll', jobsById);
            setLocalLog(prev => prev ? { ...prev, payAdjustments: [...(prev.payAdjustments || []).filter(a => a.id !== adj.id), adj] } : prev);
            setJustPaidId(adj.id);
            toast({ title: 'Added to the bottom of this week', description: `$${cents(adj.amount)} — check the pay there.` });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not add it', description: e.message });
        }
    };

    // Hold a job's pay out of this week (waiting on the customer), or undo it.
    const toggleHold = async (item: WeeklyLogItem, hold: boolean) => {
        if (!localLog) return;
        let reason = DEFAULT_HOLD_REASON;
        if (hold && !item.isHelper && needsTotalPay(findWorkOrder(item.workOrderId))) {
            // The hold remembers the amount, so it has to be the real one.
            toast({ variant: 'destructive', title: 'Save the total pay first', description: 'This job still has only its rate. Save its pay, then hold it.' });
            return;
        }
        if (hold) {
            const r = await askText('Hold this job’s pay?', { label: 'Reason (the technician sees this)', value: DEFAULT_HOLD_REASON, confirmLabel: 'Hold pay' });
            if (r === null) return;
            reason = r.trim() || DEFAULT_HOLD_REASON;
        }
        try {
            const items = hold
                ? await holdJobPay(localLog.id, item.id, reason, auth.currentUser?.displayName || 'Payroll', jobsById)
                : await undoJobHold(localLog.id, item.id, jobsById);
            setLocalLog({ ...localLog, items });
            toast({ title: hold ? 'Job pay on hold' : 'Hold removed', description: hold ? 'Left out of this week’s total until it’s released.' : 'Paid on this week again.' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not update', description: e.message });
        }
    };

    const getHelperNames = useCallback((wo: WorkOrder | undefined): string[] => {
        if (!wo?.additionalTechnicianIds?.length) return [];
        return wo.additionalTechnicianIds.map(id => allTechnicians.find(t => t.id === id)?.name || id);
    }, [allTechnicians]);

    // Reimbursements attach to a specific job via workOrderId (set when the
    // tech files them from job verification) — this is the join key used to
    // lock a job's approval and to inline its reimbursement review here.
    const getJobReimbursements = useCallback((woId: string | undefined): FinancialRecord[] => {
        if (!woId) return [];
        return (localLog?.reimbursements || []).filter(r => r.workOrderId === woId);
    }, [localLog]);

    // Hours on site from the tech's real trip records (check-in → check-out);
    // this used to read the demo time logs in lib/data. Multiple visits to the
    // same job add up.
    const [techSessions, setTechSessions] = useState<ReturnType<typeof onSiteSessions>>([]);
    useEffect(() => {
        if (!isOpen || !technician?.id) { setTechSessions([]); return; }
        return onSnapshot(
            query(collection(db, 'tripLogs'), where('technicianId', '==', technician.id)),
            snap => setTechSessions(onSiteSessions(snap.docs.map(d => ({ ...d.data(), id: d.id } as TripLog)))),
            () => setTechSessions([]),
        );
    }, [isOpen, technician?.id]);
    const siteHoursOf = useCallback((woId: string): number | null => {
        const sessions = applySiteCorrections(techSessions, allJobs, technician?.id).filter(s => s.workOrderId === woId);
        if (!sessions.length || sessions.some(s => !s.checkOutTime)) return null;
        return Math.round(sessions.reduce((sum, s) => sum + (s.minutesWorked || 0), 0) / 60 * 100) / 100;
    }, [techSessions, allJobs, technician?.id]);

    // Field Nation's own labor figure for jobs still missing a total, when
    // their report has been uploaded (Insights → Performance).
    const [fnLabor, setFnLabor] = useState<Record<string, number>>({});
    const fnLookup = useMemo(() => {
        const ids = [...(localLog?.items || []).map(i => i.workOrderId), ...(localLog?.payAdjustments || []).map(a => a.workOrderId || '')];
        const nums = ids.map(id => (id ? findWorkOrder(id) : undefined)).filter(needsTotalPay).map(j => normalizeExternalId(externalWorkOrderId(j)));
        return [...new Set(nums.filter(Boolean))].sort().join(',');
    }, [localLog, findWorkOrder]);
    useEffect(() => {
        if (!isOpen || !fnLookup) return;
        let live = true;
        Promise.all(fnLookup.split(',').map(async n => {
            const snap = await getDoc(doc(db, FN_ROWS, n)).catch(() => null);
            return [n, Number(snap?.data()?.labor) || 0] as const;
        })).then(found => { if (live) setFnLabor(Object.fromEntries(found)); });
        return () => { live = false; };
    }, [isOpen, fnLookup]);

    /** The total to fill in on a job that still holds only its rate. */
    const suggestedTotal = (wo: WorkOrder | undefined, techHours?: number | null) => suggestTotalPay(wo, {
        fnLabor: wo ? fnLabor[normalizeExternalId(externalWorkOrderId(wo))] : null,
        techHours,
        siteHours: wo ? siteHoursOf(wo.id) : null,
    });
    const heldTotal = (a: PayAdjustment) => suggestedTotal(a.workOrderId ? findWorkOrder(a.workOrderId) : undefined,
        allWeeklyLogs.find(l => l.id === a.heldLogId)?.items?.find(i => i.id === a.heldItemId)?.hoursWorked);
    const heldOnRate = (a: PayAdjustment) => heldPaidOnRate(a, a.workOrderId ? findWorkOrder(a.workOrderId) : undefined, heldTotal(a));
    const payDrafts = useRef<PayDrafts>(new Map());
    // Approving now would pay these for one hour (or the base) only.
    const missingTotalCount = (localLog ? itemsNeedingTotal(localLog, findWorkOrder).length : 0) + paidHeldHere.filter(heldOnRate).length;

    const getHoursOnsite = useCallback((woId: string) => {
        const sessions = applySiteCorrections(techSessions, allJobs, technician?.id).filter(s => s.workOrderId === woId);
        if (sessions.length === 0) return 'TBD';
        if (sessions.some(s => !s.checkOutTime)) return 'ACTIVE';
        const mins = sessions.reduce((sum, s) => sum + (s.minutesWorked || 0), 0);
        return (mins / 60).toFixed(1) + 'h';
    }, [techSessions, allJobs, technician?.id]);

    // Shared with the Payroll Audit Weekly tab, CSV export, and
    // Paystub History via computeWeeklyLogSettlement() so this dialog's "Net
    // Tech Settlement" can never drift from what those screens show.
    const logPay = useMemo(
        () => computeWeeklyLogPay(localLog || {}, jobsById),
        [localLog, jobsById],
    );
    const calculatedTotalPayout = logPay.total;
    const showStaffBank = isOpen && !!localLog && localLog.id === staffBankLogId;
    const staffPay = useStaffPayOnLog(showStaffBank ? localLog.techId : '', showStaffBank ? localLog.weekOf : '');
    const totalPayForReview = calculatedTotalPayout + staffPay.totals.paid;
    
    const reviewReimbursement = async (reimbId: string, decision: 'approved' | 'rejected') => {
        if (!localLog) return;
        const updated = (localLog.reimbursements || []).map(r =>
            r.id === reimbId
                ? { ...r, status: decision, reviewedBy: auth.currentUser?.uid || null, reviewedAt: new Date().toISOString() } as any
                : r
        );
        setLocalLog({ ...localLog, reimbursements: updated } as WeeklyLog);
        try {
            await updateDoc(doc(db, 'weeklyLogs', localLog.id), { reimbursements: updated });
            const r = (localLog.reimbursements || []).find(x => x.id === reimbId);
            if (r && localLog.techId) NotificationService.notify(localLog.techId,
                decision === 'approved' ? 'Reimbursement approved' : 'Reimbursement rejected',
                `Your $${cents(Number(r.amount) || 0)} reimbursement (${r.description || 'expense'}) on your log for ${localLog.weekOf} was ${decision === 'approved' ? 'approved' : 'not approved'}.`,
                { id: localLog.id, type: 'weeklyLog' }, { portal: 'tech', inAppOnly: decision === 'approved' }).catch(() => {});
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Update failed', description: e.message });
        }
    };

    // Approve / Return in progress — the button shows it and can't be pressed twice.
    const [statusBusy, setStatusBusy] = useState<WeeklyLog['status'] | null>(null);
    const handleStatusChange = async (status: WeeklyLog['status']) => {
        // Approving a log needs admin.logs.approve; sending it back
        // (Rejected/Draft) needs admin.logs.return.
        const needed = status === 'Approved' ? canApproveLog : canReturnLog;
        if (!needed) {
            toast({ variant: 'destructive', title: 'Not permitted', description: `You do not have permission to ${status === 'Approved' ? 'approve' : 'return'} weekly logs.` });
            return;
        }
        if (status === 'Approved' && undecidedCount > 0) {
            toast({ variant: 'destructive', title: 'Decide the flagged jobs first', description: `${undecidedCount} flagged job${undecidedCount === 1 ? '' : 's'} still need a yes or no.` });
            return;
        }
        if (status === 'Approved' && missingTotalCount > 0) {
            toast({ variant: 'destructive', title: 'Enter the total pay first', description: `${missingTotalCount} job${missingTotalCount === 1 ? ' has' : 's have'} only a rate saved. Save the pay on each, then approve.` });
            return;
        }
        if (localLog && !statusBusy) {
            const finalTotal = calculatedTotalPayout;
            setStatusBusy(status);
            try {
                const logRef = doc(db, 'weeklyLogs', localLog.id);
                // Record when (and by whom) a log was approved — Payroll Audit shows
                // the approval time in place of the submitted time, and App
                // Activity logs it. Returning/rejecting clears it.
                const approval = status === 'Approved'
                    ? { approvedAt: new Date().toISOString(), approvedBy: auth.currentUser?.uid || null, approvedByName: authUser?.name || auth.currentUser?.displayName || 'Admin', mergeReviewRequired: false }
                    : { approvedAt: null, approvedBy: null, approvedByName: null };
                await updateDoc(logRef, { status, totalPayout: finalTotal, ...approval });
                // Show the result right away (the review flips to Approved/Returned).
                setLocalLog(prev => prev ? { ...prev, status, totalPayout: finalTotal, ...approval } as WeeklyLog : prev);
                onStatusChange(localLog.id, status, finalTotal);
                toast({
                    title: status === 'Approved' ? 'Log approved' : status === 'Rejected' ? 'Returned to tech' : 'Log updated',
                    description: status === 'Approved' ? `${technician?.name ?? 'Tech'} · week of ${displayDate(localLog.weekOf)} · $${cents(calculatedTotalPayout)}` : undefined,
                });
                if (localLog.techId && status !== localLog.status) {
                    const msg = status === 'Approved'
                        ? { title: 'Weekly log approved', body: `Your log for ${localLog.weekOf} was approved — $${cents(calculatedTotalPayout)}.` }
                        : status === 'Rejected'
                            ? { title: 'Weekly log rejected', body: `Your log for ${localLog.weekOf} was rejected. Check it under Logs and talk to payroll.` }
                            : { title: 'Weekly log returned', body: `Your log for ${localLog.weekOf} was sent back to Draft for corrections. Fix it and submit again.` };
                    NotificationService.notify(localLog.techId, msg.title, msg.body, { id: localLog.id, type: 'weeklyLog' }, { portal: 'tech' }).catch(() => {});
                }
                const adminId = auth.currentUser?.uid ?? '';
                const adminName = auth.currentUser?.displayName ?? 'Admin';
                // The audit record shouldn't hold up the screen.
                auditEvent(
                    'weeklyLogs',
                    localLog.id,
                    adminId,
                    adminName,
                    `payroll_${status.toLowerCase()}`,
                    `Log for week of ${localLog.weekOf} (tech: ${technician?.name ?? localLog.techId}) ${status.toLowerCase()} by ${adminName}. Total payout: $${cents(calculatedTotalPayout)}`
                ).catch(() => {});
            } catch (e: any) {
                toast({ variant: 'destructive', title: 'Could not save', description: e.message });
            } finally {
                setStatusBusy(null);
            }
        }
    };

    // Approved → Paid: payroll has paid this week out. Undo is allowed (a
    // payment that bounced, or marked by mistake); reopening a paid log
    // requires undoing Paid first.
    const [paying, setPaying] = useState(false);
    const setPaid = async (paid: boolean) => {
        if (!localLog || paying || localLog.status !== 'Approved') return;
        setPaying(true);
        try {
            const by = authUser?.name || auth.currentUser?.displayName || 'Admin';
            const patch = paid ? { paid: true, paidAt: new Date().toISOString(), paidByName: by } : { paid: false, paidAt: null, paidByName: null };
            await updateDoc(doc(db, 'weeklyLogs', localLog.id), patch);
            setLocalLog({ ...localLog, ...patch } as WeeklyLog);
            await auditEvent('weeklyLogs', localLog.id, auth.currentUser?.uid ?? '', by, paid ? 'payroll_paid' : 'payroll_unpaid',
                `${by} marked ${technician?.name ?? localLog.techId}'s week of ${localLog.weekOf} as ${paid ? 'PAID' : 'not paid'}.`).catch(() => {});
            if (paid && localLog.techId) NotificationService.notify(localLog.techId, 'Weekly log paid',
                `Your week of ${shortWeek(localLog.weekOf)} has been paid.`, { id: localLog.id, type: 'weeklyLog' }, { portal: 'tech' }).catch(() => {});
            toast({ title: paid ? 'Paid out' : 'Pay out undone' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not update', description: e.message });
        } finally {
            setPaying(false);
        }
    };

    const handleReopenToSubmitted = async () => {
        if (!localLog || reopening) return;
        if ((localLog as any).paid) {
            toast({ variant: 'destructive', title: 'This log is paid out', description: 'Undo the pay out first, then unapprove it.' });
            return;
        }
        if (!canOverrideDispute) {
            toast({ variant: 'destructive', title: 'Not permitted', description: 'You do not have permission to reopen approved weekly logs.' });
            return;
        }
        setReopening(true);
        const previousStatus = localLog.status;
        try {
            // Status only — items, reimbursements and totalPayout stay as-is.
            await updateDoc(doc(db, 'weeklyLogs', localLog.id), { status: 'Submitted' });
            setLocalLog({ ...localLog, status: 'Submitted' });
            onStatusChange(localLog.id, 'Submitted', localLog.totalPayout ?? calculatedTotalPayout);
            setReopenConfirming(false);
            const adminId = auth.currentUser?.uid ?? '';
            const adminName = auth.currentUser?.displayName ?? 'Admin';
            await auditEvent(
                'weeklyLogs',
                localLog.id,
                adminId,
                adminName,
                'payroll_reopened',
                `${adminName} reopened ${technician?.name ?? localLog.techId}'s weekly log for week of ${localLog.weekOf} (${previousStatus} → Submitted) for editing. Entered figures unchanged.`
            ).catch(() => {});
            toast({ title: 'Log reopened', description: 'Moved back to Submitted with all entered figures kept. Re-approve when corrections are done.' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not reopen', description: e.message });
        } finally {
            setReopening(false);
        }
    };

    const handleApproveUnsubmit = async () => {
        if (!localLog) return;
        if (!canReturnLog) {
            toast({ variant: 'destructive', title: 'Not permitted', description: 'You do not have permission to return weekly logs.' });
            return;
        }
        try {
            const logRef = doc(db, 'weeklyLogs', localLog.id);
            const previousStatus = localLog.status;
            await updateDoc(logRef, {
                status: 'Draft',
                unsubmitRequested: false,
                unsubmitReason: null,
                unsubmitRequestedAt: null
            });
            if (localLog.techId) NotificationService.notify(localLog.techId, 'Weekly log reopened',
                `Your request was approved — your log for ${localLog.weekOf} is a Draft again. Make your changes and submit it.`,
                { id: localLog.id, type: 'weeklyLog' }, { portal: 'tech' }).catch(() => {});
            const adminId = auth.currentUser?.uid ?? '';
            const adminName = auth.currentUser?.displayName ?? 'Admin';
            await auditEvent(
                'weeklyLogs',
                localLog.id,
                adminId,
                adminName,
                'unsubmit_approved',
                `Unsubmit approved by ${adminName} for week of ${localLog.weekOf} (tech: ${technician?.name ?? localLog.techId}). Log reverted from ${previousStatus} to Draft. Reason: ${localLog.unsubmitReason ?? '—'}`
            );
            toast({
                title: "Unsubmit approved",
                description: `Weekly log for ${localLog.weekOf} has been reverted to Draft.`,
            });
            setIsOpen(false);
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Not allowed', description: e.message });
        }
    };

    // A pay edit that lands on an already-Approved log means the log was
    // reopened — record it distinctly from the normal approve/return audit
    // trail so a settled paycheck that got changed afterward is traceable.
    const logReopenedPayEdit = useCallback((logId: string, weekOf: string) => {
        const adminId = auth.currentUser?.uid ?? '';
        const adminName = auth.currentUser?.displayName ?? 'Admin';
        auditEvent(
            'weeklyLogs',
            logId,
            adminId,
            adminName,
            'payroll_reopened_edit',
            `${adminName} reopened and made changes to ${technician?.name ?? 'tech'}'s weekly log settlement date ${weekOf}.`
        ).catch(() => {});
    }, [technician]);

    const updateJobDoc = async (woId: string, updates: Partial<WorkOrder>) => {
        await updateDoc(doc(db, 'assignments', woId), updates).catch(async () => {
            await updateDoc(doc(db, 'workOrders', woId), updates).catch(async () => {
                // Finished jobs archived to History.
                await updateDoc(doc(db, 'activityArchive', woId), updates);
            });
        });
    };

    const handleUpdateWorkOrder = useCallback(async (woId: string, updates: Partial<WorkOrder>) => {
        // The log may file the job under its original work-order id.
        const job = allJobs.find(j => j.id === woId);
        const onThisJob = (id: string) => id === woId || (!!job?.workOrderId && id === job.workOrderId);
        // Archived jobs aren't live-updated: patch the local copy so the
        // calculator's fields keep what was typed.
        if (extraJobs.some(j => j.id === woId)) setExtraJobs(prev => prev.map(j => j.id === woId ? { ...j, ...updates } : j));
        if (updates.finalPay !== undefined && localLog) {
            const updatedItems = (localLog.items || []).map(item =>
                onThisJob(item.workOrderId) ? { ...item, jobPay: updates.finalPay! } : item
            );

            try {
                const logRef = doc(db, 'weeklyLogs', localLog.id);
                await updateDoc(logRef, { items: updatedItems });
                setLocalLog({ ...localLog, items: updatedItems });
                if (isLogApproved) logReopenedPayEdit(localLog.id, localLog.weekOf);
                // NOTIFICATION DISPATCHED ONLY ON FORMAL COMMIT
                toast({ title: "Pay updated", description: "The new amount is on this weekly log." });
            } catch (e: any) {
                toast({ variant: 'destructive', title: 'Could not save', description: e.message });
            }
        }

        try {
            await updateJobDoc(woId, updates);
        } catch (e: any) {
            console.error("Weekly log update error", e);
        }
    }, [localLog, toast, isLogApproved, logReopenedPayEdit, allJobs, extraJobs]);

    // A manually-added missing job has no assignment/workOrder doc, so the pay
    // calc writes its results straight back onto the report inside the log.
    const auditMissingReport = useCallback(async (reportId: string, updates: Partial<WorkOrder>) => {
        if (!localLog) return;
        const updatedReports = (localLog.missingAssignmentReports || []).map(r =>
            r.id === reportId ? {
                ...r,
                pay: updates.pay ?? r.pay ?? 0,
                auditReimbursement: updates.auditReimbursement ?? r.auditReimbursement ?? 0,
                auditOverhead: updates.auditOverhead ?? r.auditOverhead ?? 0,
                finalPay: updates.finalPay ?? r.finalPay ?? 0,
                isAudited: true,
                auditedAt: new Date().toISOString(),
                auditedBy: auth.currentUser?.displayName || 'Admin',
            } : r
        );
        try {
            await updateDoc(doc(db, 'weeklyLogs', localLog.id), { missingAssignmentReports: updatedReports });
            setLocalLog({ ...localLog, missingAssignmentReports: updatedReports });
            if (isLogApproved) logReopenedPayEdit(localLog.id, localLog.weekOf);
            toast({ title: 'Pay updated', description: 'Pay for the added job is saved to the log.' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not save', description: e.message });
        }
    }, [localLog, toast, isLogApproved, logReopenedPayEdit]);

    // Toggles a CONFIRMED item's payroll-verified state. Never touches a
    // disputed item — a dispute is only cleared via acknowledgment or one of
    // the explicit overrides below, never by this "Verify" toggle.
    const toggleAuditItem = async (itemId: string, workOrderId: string) => {
        if (!localLog) return;

        const item = (localLog.items || []).find(i => i.id === itemId);
        if (!item) return;
        let toggled = toggleVerified(item);
        if (!toggled) return; // disputed: settled elsewhere, never by this tick

        // Verifying a job that still holds only its rate saves the total its
        // calculator shows, so what was checked is what gets paid.
        const wo = findWorkOrder(item.workOrderId);
        let payUpdates: Partial<WorkOrder> | null = null;
        if (toggled.isAdminReviewed && !item.isHelper && needsTotalPay(wo)) {
            payUpdates = payDrafts.current.get(wo.id)?.() ?? null;
            if (!payUpdates) {
                toast({ variant: 'destructive', title: 'Enter the total pay first', description: 'This job still has only its rate, and no hours were found to work out the total.' });
                return;
            }
            toggled = { ...toggled, jobPay: payUpdates.finalPay ?? 0 };
        }

        const nextStatus = toggled.isAdminReviewed;
        const verified = toggled;
        const updatedItems = (localLog.items || []).map(i => i.id === itemId ? verified : i);

        // Flip it on screen right away; save behind it and undo if the save fails.
        const before = localLog;
        setLocalLog({ ...localLog, items: updatedItems });
        try {
            const logRef = doc(db, 'weeklyLogs', localLog.id);
            await updateDoc(logRef, { items: updatedItems });
            if (wo && payUpdates) {
                const saved = payUpdates;
                try {
                    await updateJobDoc(wo.id, saved);
                    setExtraJobs(prev => prev.map(j => j.id === wo.id ? { ...j, ...saved } : j));
                    toast({ title: 'Pay saved and verified', description: `Total labor $${cents(saved.pay || 0)}.` });
                } catch (e: any) {
                    // The job keeps its rate, so approval stays blocked until it's saved.
                    toast({ variant: 'destructive', title: 'Verified, but the pay was not saved', description: `Press Save on this job's pay. ${e.message}` });
                }
            }

            // The job's own audit flag — doesn't hold up the screen.
            const auditUpdates = {
                isAudited: !!nextStatus,
                auditedAt: nextStatus ? new Date().toISOString() : null,
                auditedBy: nextStatus ? (authUser?.name || auth.currentUser?.displayName || 'Admin') : null,
            };
            updateDoc(doc(db, 'assignments', workOrderId), auditUpdates)
                .catch(() => updateDoc(doc(db, 'workOrders', workOrderId), auditUpdates))
                .catch(() => {});
        } catch (e: any) {
            setLocalLog(before);
            toast({ variant: 'destructive', title: 'Could not save', description: e.message });
        }
    };

    // ── Log tools: move a job to another of this tech's logs, remove it, or
    // delete an emptied log. Admin-only, never on locked (approved/paid) logs.
    const otherOpenLogs = useMemo(() => {
        if (!localLog) return [] as WeeklyLog[];
        return allWeeklyLogs
            .filter(l => l.techId === localLog.techId && l.id !== localLog.id && !isLockedLog(l as any))
            .sort((a, b) => (b.weekOf || '').localeCompare(a.weekOf || ''));
    }, [allWeeklyLogs, localLog?.id, localLog?.techId]);

    const adminName = () => auth.currentUser?.displayName || authUser?.name || 'Admin';

    const handleMoveItem = async (item: WeeklyLogItem, toLogId: string) => {
        if (!localLog) return;
        setToolBusy(item.id);
        try {
            const fromRef = doc(db, 'weeklyLogs', localLog.id);
            const toRef = doc(db, 'weeklyLogs', toLogId);
            let toWeek = '';
            await runTransaction(db, async tx => {
                const [a, b] = await Promise.all([tx.get(fromRef), tx.get(toRef)]);
                if (!a.exists() || !b.exists()) throw new Error('Weekly log not found.');
                const from = a.data() as WeeklyLog & { history?: unknown[] };
                const to = b.data() as WeeklyLog & { history?: unknown[] };
                if (isLockedLog(from as any) || isLockedLog(to as any)) throw new Error('Approved or paid logs can\'t be changed.');
                const moving = (from.items || []).find(i => i.id === item.id);
                if (!moving) throw new Error('That job is no longer on this log.');
                if ((to.items || []).some(i => i.workOrderId === moving.workOrderId)) throw new Error('That job is already on the destination log.');
                const reimbs = (from.reimbursements || []).filter(r => r.workOrderId === moving.workOrderId);
                toWeek = to.weekOf;
                const stamp = { type: 'item_moved', workOrderId: moving.workOrderId, fromWeek: from.weekOf, toWeek: to.weekOf, by: adminName(), at: new Date().toISOString() };
                tx.update(fromRef, {
                    items: (from.items || []).filter(i => i.id !== item.id),
                    reimbursements: (from.reimbursements || []).filter(r => r.workOrderId !== moving.workOrderId),
                    history: [...(from.history || []), stamp],
                });
                tx.update(toRef, {
                    items: [...(to.items || []), moving],
                    reimbursements: [...(to.reimbursements || []), ...reimbs],
                    history: [...(to.history || []), stamp],
                });
            });
            setLocalLog(prev => prev ? { ...prev, items: (prev.items || []).filter(i => i.id !== item.id), reimbursements: (prev.reimbursements || []).filter(r => r.workOrderId !== item.workOrderId) } : prev);
            await auditEvent('weeklyLogs', localLog.id, auth.currentUser?.uid || '', adminName(), 'item_moved',
                `Moved ${item.workOrderId} from week of ${localLog.weekOf} to ${toLogId} (week of ${toWeek}).`).catch(() => {});
            toast({ title: 'Job moved', description: `Now on the week of ${displayDate(toWeek)}.` });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Move failed', description: e.message });
        } finally {
            setToolBusy(null);
        }
    };

    const handleRemoveItemTool = async (item: WeeklyLogItem) => {
        if (!localLog || !(await askConfirm(`Remove ${item.workOrderId} from this log? The job itself is not deleted.`))) return;
        setToolBusy(item.id);
        try {
            await removeLogItem(item.id);
            await auditEvent('weeklyLogs', localLog.id, auth.currentUser?.uid || '', adminName(), 'item_removed',
                `Removed ${item.workOrderId} from week of ${localLog.weekOf}.`).catch(() => {});
            toast({ title: 'Removed from log' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Remove failed', description: e.message });
        } finally {
            setToolBusy(null);
        }
    };

    const handleDeleteEmptyLog = async () => {
        if (!localLog || (localLog.items || []).length > 0 || (localLog.reimbursements || []).length > 0) return;
        if (!(await askConfirm(`Delete the empty log for the week of ${displayDate(localLog.weekOf)}?`))) return;
        setToolBusy('log');
        try {
            await deleteDoc(doc(db, 'weeklyLogs', localLog.id));
            await auditEvent('weeklyLogs', localLog.id, auth.currentUser?.uid || '', adminName(), 'deleted_empty',
                `Deleted empty log ${localLog.id} for week of ${localLog.weekOf}.`).catch(() => {});
            toast({ title: 'Log deleted' });
            setIsOpen(false);
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Delete failed', description: e.message });
        } finally {
            setToolBusy(null);
        }
    };

    const removeLogItem = async (itemId: string) => {
        if (!localLog) return;
        const updatedItems = (localLog.items || []).filter(i => i.id !== itemId);
        await updateDoc(doc(db, 'weeklyLogs', localLog.id), { items: updatedItems });
        setLocalLog({ ...localLog, items: updatedItems });
    };

    // "I didn't do this job" → Yes: the job goes back to the Dispatch Hub for
    // reassignment (reset to unassigned) and is dropped from this log, so it's
    // never paid out here. Throws so the decision isn't recorded on failure.
    const returnJobToDispatch = async (item: WeeklyLogItem, payroll: { log: WeeklyLog; items: WeeklyLogItem[]; removedItemId: string; stamp: Record<string, unknown> }) => {
        if (!canOverrideDispute) throw new Error('You do not have permission to send jobs back to Dispatch.');
        const adminName = auth.currentUser?.displayName || 'Admin';
        const wo = findWorkOrder(item.workOrderId);
        if (!wo) throw new Error('The job record could not be found.');
        // Every unassigned job lives in the `workOrders` pool, not
        // `assignments` (see lib/jobs.ts) — migrate the doc back so it
        // actually surfaces in the Dispatch Hub's Unassigned tab.
        await returnJobToPool(wo, {}, [{
            type: 'status_change',
            date: new Date().toISOString(),
            details: `Sent back to Dispatch Hub by ${adminName} — ${technician?.name || 'the tech'} said they didn't do this job.`,
            user: adminName,
        }], payroll);
    };

    // ── Flagged jobs: one yes/no decision each (lib/disputes.ts) ──────────
    // Nothing is paid or removed until payroll clicks through the inline
    // confirm on the card. The confirm is inline rather than a stacked
    // AlertDialog for the same reason as the reopen banner above.
    const [decisionDraft, setDecisionDraft] = useState<{ id: string; decision: 'yes' | 'no'; note: string; moveTo: string; pay: string } | null>(null);
    const [decisionBusy, setDecisionBusy] = useState(false);
    const canDecide = canApproveLog && !isLogLockedForEdit;
    const techFirst = firstName(technician?.name);
    const weekShort = shortWeek(localLog?.weekOf);
    const logHistory = ((localLog as (WeeklyLog & { history?: any[] }) | null)?.history || []) as any[];

    const woLabelFor = useCallback((workOrderId: string) => {
        const wo = findWorkOrder(workOrderId);
        return `WO ${wo ? displayWorkOrderNumber(wo) : workOrderId.toUpperCase()}`;
    }, [findWorkOrder]);

    const makeResolution = (decision: 'yes' | 'no', note: string): DisputeResolution =>
        sanitize({ decision, note: note.trim() || undefined, by: adminName(), at: new Date().toISOString() });

    // Audit trail + an in-app notice to the tech for every decision.
    const announceDecision = (kind: DisputeKind, woLabel: string, resolution: DisputeResolution | null) => {
        if (!localLog) return;
        const text = (resolution ? DISPUTE_CARDS[kind].outcome(resolution.decision, resolution.note) : 'Payroll is taking another look').replace(/[.!?\s]+$/, '');
        auditEvent('weeklyLogs', localLog.id, auth.currentUser?.uid || '', adminName(),
            resolution ? 'dispute_decision' : 'dispute_decision_cleared',
            `${adminName()} ${resolution ? `answered ${resolution.decision.toUpperCase()}` : 'cleared the decision'} on ${woLabel} (${DISPUTE_CARDS[kind].title}) for ${technician?.name ?? localLog.techId}'s week of ${displayDate(localLog.weekOf)}. ${text}.`
        ).catch(() => {});
        if (resolution && localLog.techId) NotificationService.notify(localLog.techId, 'Payroll decided a flagged job',
            `${woLabel} on your week of ${shortWeek(localLog.weekOf)}: ${text}.`,
            { id: localLog.id, type: 'weeklyLog' }, { portal: 'tech', inAppOnly: true }).catch(() => {});
    };

    const decideItem = async (item: WeeklyLogItem, decision: 'yes' | 'no', note: string, moveTo?: string, baseItems?: WeeklyLogItem[]) => {
        if (!localLog || !canDecide || decisionBusy) return;
        const kind = disputeKindOf(item);
        const woLabel = woLabelFor(item.workOrderId);
        const resolution = makeResolution(decision, note);
        setDecisionBusy(true);
        try {
            const removes = (decision === 'yes' && (kind === 'duplicate' || kind === 'not_mine'))
                // Removed helper who didn't work it: the entry leaves the log.
                || (decision === 'no' && kind === 'removed_helper');
            if (removes) {
                // Only THIS line leaves the log. For a duplicate the job record
                // is never touched — the other copy stays and is paid.
                const stamp = sanitize({ type: 'dispute_removed', itemId: item.id, workOrderId: item.workOrderId, kind, resolution, item, by: resolution.by, at: resolution.at });
                const items = (baseItems || localLog.items || []).filter(i => i.id !== item.id);
                if (kind === 'not_mine') await returnJobToDispatch(item, { log: localLog, items, removedItemId: item.id, stamp });
                else await updateDoc(doc(db, 'weeklyLogs', localLog.id), { items: sanitize(items), history: arrayUnion(stamp) });
                setLocalLog({ ...localLog, items, history: [...logHistory, stamp] } as WeeklyLog);
            } else {
                // Keep it and pay (tech was wrong), or fixed (tech was right):
                // either way the job is confirmed and counts toward pay.
                const items = (baseItems || localLog.items || []).map(i => i.id === item.id
                    // helperRemoved clears too: a removed helper payroll says worked it is paid.
                    ? { ...i, confirmationStatus: 'confirmed' as const, isAdminReviewed: true, resolution, helperRemoved: null }
                    : i);
                await updateDoc(doc(db, 'weeklyLogs', localLog.id), { items: sanitize(items) });
                setLocalLog({ ...localLog, items });
                if (moveTo) await handleMoveItem(items.find(i => i.id === item.id)!, moveTo);
            }
            announceDecision(kind, woLabel, resolution);
            setDecisionDraft(null);
            toast({ title: 'Decision saved', description: DISPUTE_CARDS[kind].outcome(decision, note) });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not save decision', description: e.message });
        } finally {
            setDecisionBusy(false);
        }
    };

    const decideReport = async (report: MissingAssignmentReport, decision: 'yes' | 'no', note: string, pay?: Partial<WorkOrder>) => {
        if (!localLog || !canDecide || decisionBusy) return;
        const woLabel = report.externalWorkOrderId ? `WO ${report.externalWorkOrderId}` : `the missing job on ${report.date}`;
        const resolution = makeResolution(decision, note);
        setDecisionBusy(true);
        try {
            // Saying Yes promotes it to a real assignment: auto-generate its
            // assignment number the first time (the tech never enters one).
            const assignmentId = decision === 'yes' && !report.assignmentId ? await createDocId(ID_PREFIXES.ASSIGNMENT) : report.assignmentId;
            const reports = (localLog.missingAssignmentReports || []).map(r => r.id !== report.id ? r : sanitize({
                ...r,
                ...(decision === 'yes' ? {
                    pay: pay?.pay ?? r.pay ?? 0,
                    auditReimbursement: pay?.auditReimbursement ?? r.auditReimbursement ?? 0,
                    auditOverhead: pay?.auditOverhead ?? r.auditOverhead ?? 0,
                    finalPay: pay?.finalPay ?? r.finalPay ?? 0,
                    assignmentId,
                    auditedAt: resolution.at,
                    auditedBy: resolution.by,
                } : {}),
                isAudited: decision === 'yes',
                resolution,
            }));
            await updateDoc(doc(db, 'weeklyLogs', localLog.id), { missingAssignmentReports: reports });
            setLocalLog({ ...localLog, missingAssignmentReports: reports });
            announceDecision('missing', woLabel, resolution);
            setDecisionDraft(null);
            toast({ title: 'Decision saved', description: DISPUTE_CARDS.missing.outcome(decision, note) });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not save decision', description: e.message });
        } finally {
            setDecisionBusy(false);
        }
    };

    // "Change decision": puts the card back to undecided (until the log is
    // approved). A removed duplicate copy is put back on the log; pay figures
    // payroll entered are left as they are.
    const reopenDecision = async (target: { item?: WeeklyLogItem; report?: MissingAssignmentReport; removed?: any }) => {
        if (!localLog || !canDecide || decisionBusy) return;
        setDecisionBusy(true);
        try {
            if (target.report) {
                const reports = (localLog.missingAssignmentReports || []).map(r => r.id === target.report!.id ? { ...r, isAudited: false, resolution: null } : r);
                await updateDoc(doc(db, 'weeklyLogs', localLog.id), { missingAssignmentReports: sanitize(reports) });
                setLocalLog({ ...localLog, missingAssignmentReports: reports });
                announceDecision('missing', target.report.externalWorkOrderId ? `WO ${target.report.externalWorkOrderId}` : `the missing job on ${target.report.date}`, null);
            } else if (target.item) {
                const items = (localLog.items || []).map(i => i.id === target.item!.id ? { ...i, confirmationStatus: 'disputed' as const, isAdminReviewed: false, resolution: null } : i);
                await updateDoc(doc(db, 'weeklyLogs', localLog.id), { items: sanitize(items) });
                setLocalLog({ ...localLog, items });
                announceDecision(disputeKindOf(target.item), woLabelFor(target.item.workOrderId), null);
            } else if (target.removed?.item) {
                const restored = { ...target.removed.item, confirmationStatus: 'disputed', isAdminReviewed: false, resolution: null } as WeeklyLogItem;
                if ((localLog.items || []).some(i => i.id === restored.id)) return;
                const items = [...(localLog.items || []), restored];
                const stamp = { type: 'dispute_restored', itemId: restored.id, workOrderId: restored.workOrderId, by: adminName(), at: new Date().toISOString() };
                await updateDoc(doc(db, 'weeklyLogs', localLog.id), { items: sanitize(items), history: arrayUnion(stamp) });
                setLocalLog({ ...localLog, items, history: [...logHistory, stamp] } as WeeklyLog);
                announceDecision(target.removed.kind, woLabelFor(restored.workOrderId), null);
            }
            setDecisionDraft(null);
            toast({ title: 'Decision cleared', description: 'The card is back under Needs a decision.' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not change decision', description: e.message });
        } finally {
            setDecisionBusy(false);
        }
    };

    // A plain (non-Imported) job's pay is the log line's own amount.
    const handleSetItemPay = async (item: WeeklyLogItem, amount: number) => {
        if (!localLog || isLogLockedForEdit) return;
        const items = (localLog.items || []).map(i => i.id === item.id ? { ...i, jobPay: Math.max(0, Math.round(amount * 100) / 100) } : i);
        try {
            await updateDoc(doc(db, 'weeklyLogs', localLog.id), { items: sanitize(items) });
            setLocalLog({ ...localLog, items });
            toast({ title: 'Pay updated', description: 'The new amount is on this weekly log.' });
        } catch (e: any) {
            toast({ variant: 'destructive', title: 'Could not save', description: e.message });
        }
    };

    // Every way a job is identified (record id, original pool id, FN number),
    // so a duplicate or a "missing" job is found however it was filed.
    const jobKeysOf = useCallback((workOrderId: string): string[] => {
        const wo = findWorkOrder(workOrderId);
        const ext = wo ? externalWorkOrderId(wo) : '';
        return [workOrderId, wo?.workOrderId, ext && `ext:${ext}`].filter(Boolean).map(k => String(k).toLowerCase());
    }, [findWorkOrder]);

    /** Other lines for the same job on this tech's logs (this log first). */
    const findCopies = useCallback((keys: string[], excludeItemId?: string) => {
        if (!localLog) return [] as { item: WeeklyLogItem; weekOf: string; logStatus: string; sameLog: boolean }[];
        const want = new Set(keys.map(k => k.toLowerCase()));
        const logs = [localLog, ...allWeeklyLogs.filter(l => l.techId === localLog.techId && l.id !== localLog.id)];
        return logs.flatMap(l => (l.items || [])
            .filter(i => i.id !== excludeItemId && jobKeysOf(i.workOrderId).some(k => want.has(k)))
            .map(i => ({ item: i, weekOf: l.weekOf, logStatus: l.status, sameLog: l.id === localLog.id })));
    }, [localLog, allWeeklyLogs, jobKeysOf]);

    const handleOpenJobDetail = (wo: WorkOrder) => {
        setSelectedJobForDetail(wo);
        setIsJobDetailOpen(true);
    };

    const confirmedItems = useMemo(() => localLog?.items?.filter(item => item.confirmationStatus === 'confirmed' || !item.confirmationStatus) || [], [localLog]);
    // Flagged jobs: undecided ones block approval. A decided item stays on
    // its card (with "Change decision") until the log is approved.
    const flaggedItems = useMemo(() => (localLog?.items || []).filter(i => i.confirmationStatus === 'disputed' || !!i.resolution), [localLog]);
    const removedFlagged = useMemo(() => logHistory
        .filter(h => h?.type === 'dispute_removed' && h.item && !(localLog?.items || []).some(i => i.id === h.itemId))
        .filter((h, idx, all) => all.findIndex(x => x.itemId === h.itemId) === idx), [logHistory, localLog]);
    const isReportDecided = (r: MissingAssignmentReport) => !!r.isAudited || r.resolution?.decision === 'no';
    const undecidedCount = (localLog?.items || []).filter(i => i.confirmationStatus === 'disputed' && !i.resolution).length
        + (localLog?.missingAssignmentReports || []).filter(r => !isReportDecided(r)).length;
    const flaggedCount = flaggedItems.length + removedFlagged.length + (localLog?.missingAssignmentReports?.length || 0);

    const totalJobsCount = (localLog?.items?.length || 0) + (localLog?.missingAssignmentReports?.length || 0);
    // A job on hold counts as handled: it's out of this week's total, so it
    // never blocks approving or paying out the rest of the week.
    const auditCompleteCount = (localLog?.items || []).filter(i => (i.isAdminReviewed && i.confirmationStatus !== 'disputed') || !!i.payHold).length + (localLog?.missingAssignmentReports || []).filter(isReportDecided).length;
    const isManifestFullyAudited = auditCompleteCount === totalJobsCount && totalJobsCount > 0;
    const canApproveNow = isManifestFullyAudited && undecidedCount === 0 && missingTotalCount === 0;


    // ── Flagged-job cards ─────────────────────────────────────────────────
    const plainLabel = (label: string) => { const t = label.replace(/^(Yes|No): /, ''); return t.charAt(0).toUpperCase() + t.slice(1); };

    type Check = { warn: boolean; text: string };
    const itemCheck = (item: WeeklyLogItem, kind: DisputeKind, wo: WorkOrder | undefined, copies: ReturnType<typeof findCopies>): Check => {
        if (kind === 'duplicate') {
            if (!copies.length) return { warn: true, text: `No other copy found. Removing it means ${techFirst} won't be paid for this job.` };
            return { warn: true, text: copies[0].sameLog ? 'This job is on this week twice.' : `This job is already on ${techFirst}'s week of ${shortWeek(copies[0].weekOf)}.` };
        }
        if (!wo) return { warn: true, text: 'No matching job record found.' };
        if (kind === 'not_mine') {
            if (item.isHelper) return { warn: false, text: `${techFirst} is listed as a helper on this job.` };
            const assigned = assignedTechOf(wo);
            if (assigned === localLog?.techId) return { warn: true, text: `The job record says ${techFirst} was the assigned tech.` };
            const who = allTechnicians.find(t => t.id === assigned)?.name;
            return { warn: true, text: assigned ? `The job record shows it's assigned to ${who || 'another tech'}.` : 'The job record has no tech assigned.' };
        }
        const sched = wo.scheduleDate || item.workDate;
        const facts = `Time on site: ${getHoursOnsite(wo.id)} · Pay: $${cents(effectiveJobPay(item, wo))}`;
        const schedWeek = sched ? weekOfForScheduleDate(sched) : '';
        if (schedWeek && schedWeek !== localLog?.weekOf) return { warn: true, text: `Scheduled ${sched}, which is the week of ${shortWeek(schedWeek)}, not this week. ${facts}` };
        return { warn: false, text: `Scheduled ${sched || '(no date)'}, in this week. ${facts}` };
    };

    const reportCheck = (report: MissingAssignmentReport): Check => {
        const ext = (report.externalWorkOrderId || '').trim().replace(/^wo-/i, '');
        if (!ext) return { warn: true, text: 'No WO number given. Check the details with the tech.' };
        const copies = findCopies([`ext:${ext}`, ext]);
        if (copies.length) return { warn: true, text: copies[0].sameLog ? 'This job is already on this week.' : `This job is already on ${techFirst}'s week of ${shortWeek(copies[0].weekOf)}.` };
        const job = missions.find(m => externalWorkOrderId(m).toLowerCase() === ext.toLowerCase());
        if (job) {
            const who = allTechnicians.find(t => t.id === assignedTechOf(job))?.name;
            return { warn: false, text: `Found "${job.title || 'this job'}" in the system${who ? `, assigned to ${who}` : ''}.` };
        }
        return { warn: true, text: 'No matching job found in the system.' };
    };

    const renderCheck = (c: Check) => (
        <p className={cn("text-[12px] leading-snug flex items-start gap-1.5 text-left", c.warn ? "text-accent-gold" : "text-text-muted")}>
            {c.warn ? <AlertTriangle size={13} className="shrink-0 mt-px" /> : <CheckCircle2 size={13} className="shrink-0 mt-px" />}
            <span className="min-w-0 break-words">{c.text}</span>
        </p>
    );

    const renderCardHead = (p: { kind: DisputeKind; woLabel: string; claim: string; note?: string; jobLine?: ReactNode; decided: boolean }) => (
        <div className="space-y-1 text-left min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
                <p className="text-[13px] font-semibold text-text-primary break-words min-w-0">{technician?.name} · {p.woLabel} · Week of {weekShort}</p>
                <Badge variant={p.decided ? 'approved' : 'disputed'} className="text-[10px] font-semibold uppercase tracking-wide px-1.5">{p.decided ? 'Decided' : DISPUTE_CARDS[p.kind].title}</Badge>
            </div>
            <p className="text-[13px] text-text-secondary break-words">{techFirst} says: <span className="font-semibold text-text-primary">&ldquo;{p.claim}&rdquo;</span></p>
            {p.note && <p className="text-[12px] italic text-text-secondary break-words">Their note: &ldquo;{p.note}&rdquo;</p>}
            {p.jobLine}
        </div>
    );

    const renderDecision = (p: {
        id: string;
        kind: DisputeKind;
        ctx: CardContext;
        resolution?: DisputeResolution | null;
        decidedExtra?: ReactNode;
        onChange?: () => void;
        changeBlockedText?: string;
        blockedReason?: string;
        yesConfirm: string;
        noConfirm: string;
        yesBody?: ReactNode;
        /** null: the yes body has its own commit button (pay box). */
        yesCommit: { label: string; disabled?: boolean } | null;
        yesNote?: boolean;
        onYes: () => void;
        onNo: (note: string) => void;
    }) => {
        const card = DISPUTE_CARDS[p.kind];
        if (p.resolution) {
            return (
                <div className={cn("rounded-lg border p-3 space-y-2 text-left", p.resolution.decision === 'yes' ? "border-green-border/40 bg-green-dim/20" : "border-border-sub bg-bg-tertiary/40")}>
                    <p className="text-[13px] font-semibold text-text-primary break-words">{card.outcome(p.resolution.decision, p.resolution.note)}</p>
                    <p className="text-[11px] text-text-muted">Decided by {p.resolution.by}{p.resolution.at ? ` · ${format(parseISO(p.resolution.at), 'MMM d, h:mm a')}` : ''}</p>
                    {p.decidedExtra}
                    {canDecide && (p.onChange ? (
                        <button type="button" disabled={decisionBusy} onClick={p.onChange} className="text-[12px] font-medium text-brand-blue hover:underline disabled:opacity-50">
                            Change decision
                        </button>
                    ) : p.changeBlockedText ? (
                        <p className="text-[12px] text-text-muted">{p.changeBlockedText}</p>
                    ) : null)}
                </div>
            );
        }
        const draft = decisionDraft?.id === p.id ? decisionDraft : null;
        if (!draft) {
            return (
                <div className="space-y-2 text-left">
                    <p className="text-[15px] font-semibold text-text-primary">{card.question(p.ctx)}</p>
                    {p.blockedReason && <p className="text-[12px] text-accent-gold">{p.blockedReason}</p>}
                    {!canApproveLog && <p className="text-[12px] text-text-muted">View only — you can’t decide flagged jobs.</p>}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:max-w-xl">
                        <Button
                            className="h-11 sm:h-10 whitespace-normal bg-text-green hover:bg-text-green/90 text-on-positive"
                            disabled={!canDecide || !!p.blockedReason || decisionBusy}
                            onClick={() => setDecisionDraft({ id: p.id, decision: 'yes', note: '', moveTo: '', pay: '' })}
                        >
                            <Check size={14} className="mr-1.5 shrink-0" /> {card.yesLabel}
                        </Button>
                        <Button
                            variant="outline"
                            className="h-11 sm:h-10 whitespace-normal border-brand-red/50 text-text-red hover:bg-brand-red-dim"
                            disabled={!canDecide || !!p.blockedReason || decisionBusy}
                            onClick={() => setDecisionDraft({ id: p.id, decision: 'no', note: '', moveTo: '', pay: '' })}
                        >
                            <X size={14} className="mr-1.5 shrink-0" /> {card.noLabel}
                        </Button>
                    </div>
                </div>
            );
        }
        const isYes = draft.decision === 'yes';
        return (
            <div className="rounded-lg border-2 border-accent-gold/50 bg-accent-gold/5 p-3 space-y-3 text-left">
                <p className="text-[13px] font-semibold text-text-primary break-words">{isYes ? p.yesConfirm : p.noConfirm}</p>
                {isYes && p.yesBody}
                {(!isYes || p.yesNote) && (
                    <div className="space-y-1">
                        <Label className="text-[12px] font-medium text-text-muted">{isYes ? 'What did you change? (optional — the tech will see this)' : 'Why? (required — the tech will see this)'}</Label>
                        <Textarea
                            value={draft.note}
                            onChange={e => setDecisionDraft({ ...draft, note: e.target.value })}
                            placeholder={isYes ? 'e.g. Pay corrected to $150' : 'e.g. Dispatch shows Bob did this job'}
                            className="min-h-[64px] text-[13px] bg-bg-primary"
                        />
                    </div>
                )}
                <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2">
                    <Button variant="outline" className="h-10" disabled={decisionBusy} onClick={() => setDecisionDraft(null)}>Cancel</Button>
                    {!isYes ? (
                        <Button className="h-10 whitespace-normal" disabled={decisionBusy || !draft.note.trim()} onClick={() => p.onNo(draft.note)}>
                            {decisionBusy ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <X size={13} className="mr-1.5" />} {plainLabel(card.noLabel)}
                        </Button>
                    ) : p.yesCommit && (
                        <Button className="h-10 whitespace-normal" disabled={decisionBusy || p.yesCommit.disabled} onClick={p.onYes}>
                            {decisionBusy ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Check size={13} className="mr-1.5" />} {p.yesCommit.label}
                        </Button>
                    )}
                </div>
            </div>
        );
    };

    const renderReimbursements = (rs: FinancialRecord[]) => rs.length > 0 && (
        <div className="flex flex-col gap-1.5" onClick={e => e.stopPropagation()}>
            {rs.map(r => (
                <div key={r.id} className={cn(
                    "flex flex-wrap items-center justify-between gap-2 p-2 rounded-md border text-left",
                    r.status === 'pending' ? "bg-accent-gold/5 border-accent-gold/30" : r.status === 'approved' ? "bg-text-green/5 border-text-green/20" : "bg-brand-red/5 border-brand-red/20"
                )}>
                    <div className="min-w-0 flex items-center gap-2">
                        <Receipt size={11} className="shrink-0 text-text-muted" />
                        <p className="text-[12px] font-medium text-text-primary truncate">{r.description}</p>
                        <span className={cn("text-[12px] font-mono font-semibold shrink-0", PAY_KIND_TEXT.reimbursement)}>${cents(r.amount)}</span>
                    </div>
                    {r.status === 'pending' ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                            <Button size="sm" variant="outline" className="h-7 px-2 text-text-green border-text-green/30 hover:bg-text-green/10" onClick={() => reviewReimbursement(r.id, 'approved')}>Approve</Button>
                            <Button size="sm" variant="outline" className="h-7 px-2 text-text-red border-brand-red/30 hover:bg-brand-red/10" onClick={() => reviewReimbursement(r.id, 'rejected')}>Reject</Button>
                        </div>
                    ) : (
                        <StatusBadge kind="log" value={r.status || 'approved'} className="shrink-0" />
                    )}
                </div>
            ))}
        </div>
    );

    const renderCopy = (label: string, item: WeeklyLogItem, extra: string) => {
        const wo = findWorkOrder(item.workOrderId);
        return (
            <div className="rounded-md border border-border-sub bg-bg-primary p-2.5 text-left min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">{label}</p>
                <p className="text-[13px] font-semibold text-text-primary break-words mt-0.5">{wo?.title || woLabelFor(item.workOrderId)}</p>
                <p className="text-[12px] text-text-muted break-words">{woLabelFor(item.workOrderId)} · {wo?.scheduleDate || item.workDate || 'No date'}</p>
                <p className="text-[12px] text-text-muted">Pay <span className="font-mono font-semibold text-text-green">${cents(effectiveJobPay(item, wo))}</span> · {extra}</p>
            </div>
        );
    };

    const itemStateLabel = (i: WeeklyLogItem) => i.confirmationStatus === 'disputed' ? 'flagged' : i.confirmationStatus === 'confirmed' ? 'confirmed' : 'not confirmed yet';

    const renderItemCard = (item: WeeklyLogItem) => {
        const kind = disputeKindOf(item);
        const card = DISPUTE_CARDS[kind];
        const wo = findWorkOrder(item.workOrderId);
        const woLabel = woLabelFor(item.workOrderId);
        const ctx: CardContext = { tech: techFirst, wo: woLabel, week: weekShort };
        const reimbs = getJobReimbursements(item.workOrderId);
        const hasPendingReimb = reimbs.some(r => r.status === 'pending');
        const approvedReimbTotal = reimbs.filter(r => r.status === 'approved').reduce((acc, r) => acc + money(r.amount), 0);
        const copies = kind === 'duplicate' ? findCopies(jobKeysOf(item.workOrderId), item.id) : [];
        const decided = !!item.resolution;
        const draft = decisionDraft?.id === item.id ? decisionDraft : null;
        const assigned = wo ? assignedTechOf(wo) : undefined;
        const assignedElsewhere = !!assigned && assigned !== localLog?.techId ? (allTechnicians.find(t => t.id === assigned)?.name || 'another tech') : '';
        const moveLog = draft?.moveTo ? otherOpenLogs.find(l => l.id === draft.moveTo) : undefined;
        const isImported = wo?.source === 'Imported';

        let yesConfirm = card.yesConfirm(ctx);
        if (kind === 'duplicate' && !copies.length) yesConfirm = `Remove ${woLabel} from ${techFirst}'s week of ${weekShort}? No other copy was found, so ${techFirst} won't be paid for this job.`;
        if (kind === 'not_mine' && assignedElsewhere) yesConfirm += ` It is assigned to ${assignedElsewhere}, so this also takes it off ${assignedElsewhere}'s schedule.`;

        const payOrDateBody = kind === 'pay_or_date' && (
            <div className="space-y-3">
                <div className="space-y-1">
                    <p className="text-[12px] font-medium text-text-muted">Pay</p>
                    {isImported && wo ? (
                        <>
                            <ImportedJobAudit wo={wo} suggested={suggestedTotal(wo, item.hoursWorked)} onUpdateWorkOrder={handleUpdateWorkOrder} approvedReimbTotal={approvedReimbTotal} isLocked={isLogLockedForEdit} />
                            <p className="text-[11px] text-text-muted">Changed the pay? Press Save in the pay box first.</p>
                        </>
                    ) : (
                        <div className="flex items-center gap-2">
                            <div className="relative">
                                <DollarSign size={10} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-text-muted" />
                                <Input
                                    type="number"
                                    value={draft?.pay ?? ''}
                                    placeholder={(item.jobPay || 0).toFixed(2)}
                                    onChange={e => draft && setDecisionDraft({ ...draft, pay: e.target.value })}
                                    className="h-9 w-32 text-[13px] pl-5 bg-bg-primary font-mono"
                                />
                            </div>
                            <span className="text-[12px] text-text-muted">now ${cents(item.jobPay || 0)}</span>
                        </div>
                    )}
                </div>
                <div className="space-y-1">
                    <p className="text-[12px] font-medium text-text-muted">Week</p>
                    <select
                        className="h-9 w-full sm:w-auto max-w-full rounded-md border border-border-main bg-bg-primary text-[13px] px-2"
                        value={draft?.moveTo || ''}
                        disabled={otherOpenLogs.length === 0}
                        onChange={e => draft && setDecisionDraft({ ...draft, moveTo: e.target.value })}
                    >
                        <option value="">Keep on the week of {weekShort}</option>
                        {otherOpenLogs.map(l => <option key={l.id} value={l.id}>Move to the week of {shortWeek(l.weekOf)} · {l.status}</option>)}
                    </select>
                    {otherOpenLogs.length === 0 && <p className="text-[11px] text-text-muted">{techFirst} has no other open week to move it to.</p>}
                </div>
            </div>
        );

        const onYes = async () => {
            if (kind === 'pay_or_date' && draft) {
                if (moveLog && (moveLog.items || []).some(i => i.workOrderId === item.workOrderId)) {
                    toast({ variant: 'destructive', title: 'Already on that week', description: `${woLabel} is already on the week of ${shortWeek(moveLog.weekOf)}.` });
                    return;
                }
                const newPay = draft.pay.trim() === '' ? null : parseFloat(draft.pay);
                if (!isImported && newPay !== null) {
                    if (!Number.isFinite(newPay) || newPay < 0) { toast({ variant: 'destructive', title: 'Enter a valid pay amount' }); return; }
                    // New pay and the decision go in one write.
                    const items = (localLog!.items || []).map(i => i.id === item.id ? { ...i, jobPay: Math.round(newPay * 100) / 100 } : i);
                    return decideItem(items.find(i => i.id === item.id)!, 'yes', draft.note, draft.moveTo || undefined, items);
                }
                return decideItem(item, 'yes', draft.note, draft.moveTo || undefined);
            }
            return decideItem(item, 'yes', '');
        };

        return (
            <div key={item.id} className={cn(
                "p-3 sm:p-4 rounded-xl border border-l-4 shadow-sm flex flex-col gap-3 text-left min-w-0",
                decided ? "bg-bg-primary border-green-border/40 border-l-[color:var(--text-green)]" : "bg-bg-secondary border-brand-red/30 border-l-[color:var(--brand-red)]"
            )}>
                {renderCardHead({
                    kind, woLabel, decided,
                    claim: isLegacyOtherReason(item) ? (item.disputeReason || card.claim) : card.claim,
                    note: item.disputeNotes || undefined,
                    jobLine: (
                        <button type="button" className="text-[12px] text-text-muted hover:text-text-primary text-left break-words" onClick={() => wo && handleOpenJobDetail(wo)}>
                            {wo?.title || 'Job details not found'}{wo?.location ? ` · ${formatCityState(wo.location)}` : ''}{wo?.scheduleDate ? ` · ${wo.scheduleDate}` : ''}
                            {wo && <ExternalLink size={10} className="inline ml-1" />}
                        </button>
                    ),
                })}
                {renderCheck(itemCheck(item, kind, wo, copies))}
                {kind === 'duplicate' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {renderCopy('This copy (flagged)', item, `week of ${weekShort}`)}
                        {copies.map(c => (
                            <div key={`${c.weekOf}-${c.item.id}`}>
                                {renderCopy(c.sameLog ? 'Other copy · this week' : `Other copy · week of ${shortWeek(c.weekOf)}`, c.item, `${itemStateLabel(c.item)} · log ${c.logStatus}`)}
                            </div>
                        ))}
                    </div>
                )}
                {renderDecision({
                    id: item.id, kind, ctx,
                    resolution: item.resolution,
                    onChange: () => reopenDecision({ item }),
                    blockedReason: hasPendingReimb ? 'Approve or reject the reimbursement below first.' : undefined,
                    yesConfirm,
                    noConfirm: card.noConfirm(ctx),
                    yesBody: payOrDateBody || undefined,
                    yesNote: kind === 'pay_or_date',
                    yesCommit: kind === 'not_mine' && !canOverrideDispute
                        ? { label: 'You can’t send jobs back to Dispatch', disabled: true }
                        : { label: kind === 'pay_or_date' ? (moveLog ? `Move to the week of ${shortWeek(moveLog.weekOf)} and mark fixed` : 'Mark as fixed') : plainLabel(card.yesLabel) },
                    onYes,
                    onNo: note => decideItem(item, 'no', note),
                })}
                {renderReimbursements(reimbs)}
            </div>
        );
    };

    const renderRemovedCard = (h: any) => {
        const item = h.item as WeeklyLogItem;
        const kind = (h.kind || disputeKindOf(item)) as DisputeKind;
        const woLabel = woLabelFor(item.workOrderId);
        return (
            <div key={`removed-${h.itemId}`} className="p-3 sm:p-4 rounded-xl border border-l-4 shadow-sm flex flex-col gap-3 text-left min-w-0 bg-bg-primary border-green-border/40 border-l-[color:var(--text-green)]">
                {renderCardHead({ kind, woLabel, decided: true, claim: DISPUTE_CARDS[kind].claim, note: item.disputeNotes || undefined })}
                {renderDecision({
                    id: `removed-${h.itemId}`, kind, ctx: { tech: techFirst, wo: woLabel, week: weekShort },
                    resolution: h.resolution,
                    onChange: kind === 'duplicate' ? () => reopenDecision({ removed: h }) : undefined,
                    changeBlockedText: kind === 'not_mine' ? 'Sent back to Dispatch. If that was a mistake, reassign it from Dispatch.' : undefined,
                    yesConfirm: '', noConfirm: '', yesCommit: null, onYes: () => {}, onNo: () => {},
                })}
            </div>
        );
    };

    const renderReportCard = (report: MissingAssignmentReport) => {
        const woLabel = report.externalWorkOrderId ? `WO ${report.externalWorkOrderId}` : `the missing job on ${report.date}`;
        const ctx: CardContext = { tech: techFirst, wo: woLabel, week: weekShort };
        const isImportedReport = report.jobType === 'Imported';
        const draft = decisionDraft?.id === report.id ? decisionDraft : null;
        // Synthetic work order so the imported pay calc + FN link work
        // without an assignment/workOrder doc (there is none).
        const reportWo = {
            id: report.id,
            source: 'Imported',
            externalWorkOrderId: report.externalWorkOrderId,
            pay: report.pay || 0,
            payType: 'fixed',
            auditReimbursement: report.auditReimbursement || 0,
            auditOverhead: report.auditOverhead || 0,
            clientName: report.clientName,
            title: report.summary,
            location: report.location,
            scheduleDate: report.date,
        } as WorkOrder;
        // Older reports approved before decisions existed count as a Yes.
        const resolution: DisputeResolution | null = report.resolution
            || (report.isAudited ? { decision: 'yes', by: report.auditedBy || 'Payroll', at: report.auditedAt || '' } : null);
        const manualPay = draft?.pay.trim() ? parseFloat(draft.pay) : (report.pay || 0);
        const payBox = (onCommit: (u: Partial<WorkOrder>) => void, commitLabel?: string) => isImportedReport ? (
            <ImportedJobAudit wo={reportWo} onUpdateWorkOrder={(_id, u) => onCommit(u)} approvedReimbTotal={0} isLocked={isLogLockedForEdit} commitLabel={commitLabel} />
        ) : null;

        return (
            <div key={report.id} className={cn(
                "p-3 sm:p-4 rounded-xl border border-l-4 shadow-sm flex flex-col gap-3 text-left min-w-0",
                resolution ? "bg-bg-primary border-green-border/40 border-l-[color:var(--text-green)]" : "bg-bg-secondary border-accent-gold/40 border-l-[color:var(--accent-gold)]"
            )}>
                {renderCardHead({
                    kind: 'missing', woLabel, decided: !!resolution,
                    claim: DISPUTE_CARDS.missing.claim,
                    note: report.summary,
                    jobLine: (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-text-muted">
                            <Badge variant="outline" className="text-[10px] font-semibold uppercase tracking-wide px-1.5">{report.jobType || 'Manual'}</Badge>
                            {report.clientName && <span>{report.clientName}</span>}
                            {isImportedReport && report.externalWorkOrderId && (
                                <a href={fieldNationUrl(reportWo)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-brand-red hover:underline">
                                    Open in Field Nation <ExternalLink size={11} />
                                </a>
                            )}
                            {report.assignmentId && <span className="font-mono text-brand-red">Assignment #{report.assignmentId.toUpperCase()}</span>}
                            <span className="break-words">{report.date}{report.time ? ` · ${report.time}` : ''} · {formatCityState(report.location)}</span>
                            {report.pay != null && <span>Tech says pay: <span className="font-mono text-text-green">${cents(report.pay)}</span></span>}
                        </div>
                    ),
                })}
                {renderCheck(reportCheck(report))}
                {renderDecision({
                    id: report.id, kind: 'missing', ctx, resolution,
                    onChange: () => reopenDecision({ report }),
                    decidedExtra: resolution?.decision === 'yes' && (
                        <div className="space-y-1">
                            <p className="text-[12px] font-medium text-text-muted">Pay for this job</p>
                            {isImportedReport ? payBox(u => auditMissingReport(report.id, u)) : (
                                <div className="flex items-center gap-2">
                                    <div className="relative">
                                        <DollarSign size={10} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-text-muted" />
                                        <Input
                                            type="number"
                                            defaultValue={report.pay || 0}
                                            disabled={isLogLockedForEdit}
                                            onBlur={(e) => { const v = parseFloat(e.target.value) || 0; if (v !== (report.pay || 0)) auditMissingReport(report.id, { pay: v, finalPay: v }); }}
                                            className="h-8 w-28 text-[13px] pl-5 bg-bg-secondary font-mono border border-border-sub disabled:opacity-50 disabled:cursor-not-allowed"
                                        />
                                    </div>
                                    <span className="text-[12px] text-text-muted">to the tech</span>
                                </div>
                            )}
                        </div>
                    ),
                    yesConfirm: DISPUTE_CARDS.missing.yesConfirm(ctx),
                    noConfirm: DISPUTE_CARDS.missing.noConfirm(ctx),
                    yesBody: isImportedReport ? payBox(u => decideReport(report, 'yes', '', u), 'Add it and pay') : (
                        <div className="flex items-center gap-2">
                            <div className="relative">
                                <DollarSign size={10} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-text-muted" />
                                <Input
                                    type="number"
                                    value={draft?.pay ?? ''}
                                    placeholder={(report.pay || 0).toFixed(2)}
                                    onChange={e => draft && setDecisionDraft({ ...draft, pay: e.target.value })}
                                    className="h-9 w-32 text-[13px] pl-5 bg-bg-primary font-mono"
                                />
                            </div>
                            <span className="text-[12px] text-text-muted">to the tech</span>
                        </div>
                    ),
                    yesCommit: isImportedReport ? null : {
                        label: `Add it and pay $${cents(Number.isFinite(manualPay) ? manualPay : 0)}`,
                        disabled: !Number.isFinite(manualPay) || manualPay < 0,
                    },
                    onYes: () => decideReport(report, 'yes', '', { pay: manualPay, finalPay: manualPay }),
                    onNo: note => decideReport(report, 'no', note),
                })}
            </div>
        );
    };

    if (!localLog || !technician) return null;

    return (
        <>
            <Dialog open={isOpen} onOpenChange={setIsOpen}>
                <DialogContent className="left-0 top-0 flex h-[100dvh] w-full max-w-full translate-x-0 translate-y-0 flex-col gap-0 overflow-y-auto rounded-none border-0 bg-bg-elevated p-0 text-left shadow-xl data-[state=open]:animate-none data-[state=closed]:animate-none sm:overflow-hidden">
                    <DialogHeader className="px-4 sm:px-8 pt-4 sm:pt-6 pb-4 border-b border-border-sub bg-bg-secondary text-left shrink-0 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
                            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                                <Avatar className="h-11 w-11 sm:h-12 sm:w-12 border-2 border-border-main shrink-0">
                                    <AvatarImage src={technician.avatarUrl} />
                                    <AvatarFallback className="font-bold">{technician.name.charAt(0)}</AvatarFallback>
                                </Avatar>
                                <div className="text-left min-w-0">
                                    <p className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">Weekly log review</p>
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <DialogTitle className="text-lg sm:text-xl font-semibold text-text-primary text-left leading-tight">{technician.name}</DialogTitle>
                                        {localLog.unsubmitRequested && (
                                            <Badge variant="disputed" className="text-[10px] font-semibold uppercase tracking-wide">Unsubmit requested</Badge>
                                        )}
                                    </div>
                                    <DialogDescription className="text-[12px] text-text-muted text-left">
                                        Week of <span className="font-semibold text-text-primary">{(() => { try { const [m, d, y] = (localLog.weekOf || '').split('-'); return format(new Date(+y, +m - 1, +d), 'MMMM d, yyyy'); } catch { return localLog.weekOf; } })()}</span>
                                        {' · '}{totalJobsCount} {totalJobsCount === 1 ? 'job' : 'jobs'}
                                        {' · '}<span className="font-mono" title="Weekly log id — the record to look for in the database">{localLog.id.toUpperCase()}</span>
                                        {localLog.submittedAt && <> · Submitted {format(parseISO(localLog.submittedAt), 'MMM d, h:mm a')}</>}
                                    </DialogDescription>
                                </div>
                            </div>
                            <StatusBadge kind="log" value={logDisplayStatus(localLog)} className="h-7 px-3 shrink-0 self-start sm:self-center" />
                        </div>
                        {/* Summary strip */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
                            <div className="rounded-xl border border-border-main bg-bg-primary px-3 py-2.5">
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">Verified</p>
                                <p className={cn("text-lg font-bold tabular-nums leading-tight", isManifestFullyAudited ? "text-text-green" : "text-accent-gold")}>{auditCompleteCount} <span className="text-[11px] text-text-muted font-semibold">of {totalJobsCount}</span></p>
                                <div className="mt-1.5 h-1.5 rounded-full bg-bg-tertiary overflow-hidden">
                                    <div className={cn("h-full rounded-full transition-all", isManifestFullyAudited ? "bg-text-green" : "bg-accent-gold")} style={{ width: `${totalJobsCount ? Math.round((auditCompleteCount / totalJobsCount) * 100) : 0}%` }} />
                                </div>
                            </div>
                            <div className="rounded-xl border border-border-main bg-bg-primary px-3 py-2.5">
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">Needs a decision</p>
                                <p className={cn("text-lg font-bold tabular-nums leading-tight", undecidedCount ? "text-brand-red" : "text-text-primary")}>{undecidedCount}</p>
                            </div>
                            <div className="rounded-xl border border-border-main bg-bg-primary px-3 py-2.5">
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">Reimb. waiting</p>
                                {(() => { const n = (localLog.reimbursements || []).filter(x => x.status === 'pending').length; return (
                                    <p className={cn("text-lg font-bold tabular-nums leading-tight", n ? "text-accent-gold" : "text-text-primary")}>{n}</p>
                                ); })()}
                            </div>
                            <div className="rounded-xl border border-green-border/40 bg-green-dim/40 px-3 py-2.5">
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-text-green">Total pay</p>
                                <p className="text-lg font-bold font-mono tabular-nums text-text-green leading-tight">${cents(totalPayForReview)}</p>
                                <WeeklyPayBreakdown pay={logPay} staffPaid={staffPay.totals.paid} />
                            </div>
                        </div>
                        {(localLog.payAdjustments || []).some(a => a.kind !== 'held_job') && (
                            <div className={cn('rounded-xl border px-3 py-2 space-y-1.5 text-left', PAY_KIND_SOFT.adjustment)}>
                                {/* Work from another week, paid on this one. The job
                                    stays on its own week; this is where the money moved. */}
                                <p className={cn('flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider', PAY_KIND_TEXT.adjustment)}>
                                    <span className={cn('h-2 w-2 rounded-full', PAY_KIND_DOT.adjustment)} />
                                    Paid on this log, worked another week
                                </p>
                                {(localLog.payAdjustments || []).filter(a => a.kind !== 'held_job').map(a => (
                                    <div key={a.id} className="flex items-start justify-between gap-3 text-[12px]">
                                        <div className="min-w-0">
                                            <p className="font-semibold text-text-primary break-words">{adjustmentForText(a)}</p>
                                            <p className="text-text-muted break-words">
                                                {a.paidAmount != null && a.correctAmount != null ? `Paid $${cents(a.paidAmount)} → should be $${cents(a.correctAmount)}. ` : ''}{a.reason}
                                            </p>
                                        </div>
                                        {/* Gold says what this money is — a correction —
                                            and the sign says which way it goes. */}
                                        <span className={cn('font-mono font-bold shrink-0', PAY_KIND_TEXT.adjustment)}>{a.amount >= 0 ? '+' : '−'}${cents(Math.abs(a.amount))}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                        <LogApprovalHistory key={localLog.id} logId={localLog.id} submittedAt={localLog.submittedAt} />
                    </DialogHeader>

                    {showStaffBank && (
                        <StaffPayOnLog
                            key={localLog.id}
                            staffPay={staffPay}
                            personName={technician.name}
                            weekOf={localLog.weekOf}
                            by={auth.currentUser?.displayName || 'Payroll'}
                            canEdit={canOverrideDispute && !isLockedLog(localLog)}
                            className="mx-4 my-3 shrink-0 sm:mx-8"
                        />
                    )}

                    {!isLogApproved && !isLockedLog(localLog as any) && canOverrideDispute && (
                        <div className="px-3 sm:px-4 py-2 border-b border-border-sub shrink-0 bg-bg-tertiary/30">
                            <button onClick={() => setToolsOpen(o => !o)} className="text-[12px] font-medium text-text-muted hover:text-text-primary flex items-center gap-1.5">
                                <Wrench size={13} /> Log tools {toolsOpen ? '▾' : '▸'}
                            </button>
                            {toolsOpen && (
                                <div className="mt-2 space-y-1.5">
                                    {(localLog.items || []).length === 0 && (
                                        <p className="text-[12px] text-text-muted">No jobs on this log.</p>
                                    )}
                                    {(localLog.items || []).map(item => {
                                        const m = findWorkOrder(item.workOrderId);
                                        return (
                                            <div key={item.id} className="flex flex-wrap items-center gap-2 text-[12px]">
                                                <span className="font-mono font-bold text-text-primary">{item.workOrderId.toUpperCase()}</span>
                                                <span className="text-text-muted truncate max-w-[220px]">{m?.title || ''}</span>
                                                <select
                                                    className="ml-auto h-8 rounded-md border border-border-main bg-bg-primary text-[12px] px-2"
                                                    value=""
                                                    disabled={!!toolBusy || otherOpenLogs.length === 0}
                                                    onChange={e => e.target.value && handleMoveItem(item, e.target.value)}
                                                >
                                                    <option value="">{otherOpenLogs.length ? 'Move to…' : 'No other open logs'}</option>
                                                    {otherOpenLogs.map(l => (
                                                        <option key={l.id} value={l.id}>Week of {displayDate(l.weekOf)} · {l.status}</option>
                                                    ))}
                                                </select>
                                                <Button size="sm" variant="ghost" className="h-8 px-2 text-text-muted hover:text-text-red"
                                                    disabled={!!toolBusy} onClick={() => handleRemoveItemTool(item)}>
                                                    {toolBusy === item.id ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />} Remove
                                                </Button>
                                            </div>
                                        );
                                    })}
                                    {(localLog.items || []).length === 0 && (localLog.reimbursements || []).length === 0 && (
                                        superAdmin ? (
                                            <Button size="sm" variant="destructive"
                                                disabled={!!toolBusy} onClick={handleDeleteEmptyLog}>
                                                {toolBusy === 'log' ? <Loader2 size={11} className="mr-1.5 animate-spin" /> : <Trash2 size={11} className="mr-1.5" />} Delete empty log
                                            </Button>
                                        ) : (
                                            <p className="text-[12px] text-text-muted">A super admin can delete this empty log.</p>
                                        )
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    {isLogApproved && (
                        <div className="flex flex-wrap items-center justify-between gap-3 px-3 sm:px-4 py-2 border-b border-border-sub shrink-0 text-[12px] bg-bg-tertiary/50 text-text-muted">
                            <span className="flex items-center gap-1.5">
                                <Lock size={12} />
                                {reopenConfirming
                                    ? "Move this log back to Submitted? Entered figures are kept; re-approve after editing."
                                    : "This log is approved and locked from editing."}
                            </span>
                            {canOverrideDispute && (reopenConfirming ? (
                                <div className="flex items-center gap-2 shrink-0">
                                    <Button variant="outline" size="sm" className="h-8" disabled={reopening} onClick={() => setReopenConfirming(false)}>
                                        Cancel
                                    </Button>
                                    <Button size="sm" className="h-8" disabled={reopening} onClick={handleReopenToSubmitted}>
                                        {reopening ? <Loader2 size={11} className="mr-1.5 animate-spin" /> : <Unlock size={11} className="mr-1.5" />} Confirm reopen
                                    </Button>
                                </div>
                            ) : (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-8 shrink-0"
                                    onClick={() => setReopenConfirming(true)}
                                >
                                    <Unlock size={11} className="mr-1.5" /> Reopen to edit
                                </Button>
                            ))}
                        </div>
                    )}

                    <Tabs defaultValue={initialTab ?? (undecidedCount > 0 ? 'discrepancy' : 'verified')} className="flex flex-col sm:flex-1 sm:min-h-0 sm:overflow-hidden">
                        <div className="px-4 sm:px-8 border-b border-border-sub bg-bg-secondary flex flex-col sm:flex-row sm:justify-between sm:items-center shrink-0">
                            <TabsList className="h-auto min-h-11 sm:h-12 bg-transparent p-0 gap-x-5 sm:gap-8 justify-start w-full sm:w-auto">
                                <TabsTrigger value="verified" className="tab-trigger-payroll flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0">
                                    <CheckCircle2 size={14} />
                                    <span>Jobs</span>
                                    <span className="ml-1 opacity-50">({confirmedItems.length})</span>
                                </TabsTrigger>
                                <TabsTrigger value="discrepancy" className="tab-trigger-payroll flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0">
                                    <ShieldAlert size={14} />
                                    <span>Needs a decision</span>
                                    <span className={cn("ml-1", undecidedCount ? "text-brand-red font-semibold" : "opacity-50")}>({undecidedCount})</span>
                                </TabsTrigger>
                                {payrollDisputes.length > 0 && (
                                    <TabsTrigger value="post-approval" className="tab-trigger-payroll flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0">
                                        <AlertTriangle size={14} />
                                        <span>After approval</span>
                                        <span className="ml-1 opacity-50">({payrollDisputes.filter(d => d.status === 'open').length})</span>
                                    </TabsTrigger>
                                )}
                            </TabsList>
                        </div>

                        <div className="relative sm:flex-1 sm:min-h-0 sm:overflow-hidden">
                            <TabsContent value="verified" className="m-0 h-full text-left">
                                <div className="p-3 sm:h-full sm:overflow-y-auto sm:p-6">
                                    <div className="space-y-3 max-w-6xl mx-auto">
                                        {localLog.unsubmitRequested && (
                                            <div className="p-3 rounded-xl border border-border-alert bg-brand-red-dim/40 flex items-start gap-3 mb-2">
                                                <AlertCircle size={18} className="text-text-red shrink-0 mt-0.5" />
                                                <div className="space-y-1 text-left flex-1">
                                                    <div className="flex items-center justify-between">
                                                        <p className="text-[13px] font-semibold text-text-red">Tech asked to unsubmit this log</p>
                                                        <span className="text-[11px] text-text-muted">{localLog.unsubmitRequestedAt ? format(parseISO(localLog.unsubmitRequestedAt), 'MMM d, h:mm a') : ''}</span>
                                                    </div>
                                                    <p className="text-[13px] text-text-secondary leading-relaxed text-left">Reason: {localLog.unsubmitReason || 'None given'}</p>
                                                    <div className="pt-1.5">
                                                        {canReturnLog ? (
                                                            <Button
                                                                size="sm"
                                                                className="h-8 px-3"
                                                                onClick={handleApproveUnsubmit}
                                                            >
                                                                <Undo2 size={12} className="mr-1.5"/> Approve unsubmit
                                                            </Button>
                                                        ) : (
                                                            <p className="text-[12px] text-text-muted">You need permission to return weekly logs to approve this.</p>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        {canApproveLog && carriedHolds.length > 0 && (
                                            <div className="rounded-xl border border-brand-blue/40 bg-brand-blue/5">
                                                <button type="button" onClick={() => setHoldsOpen(o => !o)} aria-expanded={holdsOpen}
                                                    className="w-full flex items-center gap-2 px-3 py-2.5 text-left">
                                                    <ChevronRight size={14} className={cn('shrink-0 text-text-muted transition-transform', holdsOpen && 'rotate-90')} />
                                                    <span className="flex-1 min-w-0 text-[13px] font-semibold text-text-primary">Jobs on hold from earlier weeks ({carriedHolds.length})</span>
                                                    <span className={cn("shrink-0 font-mono text-[12px] font-semibold", PAY_KIND_TEXT.adjustment)}>${cents(carriedHolds.reduce((t, h) => t + h.hold.amount, 0))} owed</span>
                                                </button>
                                                {holdsOpen && (
                                                <div className="px-3 pb-3 space-y-2">
                                                <p className="text-[11px] text-text-muted">Still owed to {technician?.name || 'this tech'}. Pay one on this week once the money is there; otherwise it rolls on to the next week.</p>
                                                {carriedHolds.map(h => {
                                                    const wo = findWorkOrder(h.item.workOrderId);
                                                    return (
                                                        <div key={`${h.log.id}-${h.item.id}`} className="flex flex-wrap items-center gap-2 rounded-lg border border-border-sub bg-bg-primary px-3 py-2">
                                                            <div className="min-w-0 flex-1">
                                                                <p className="text-[13px] font-semibold text-text-primary truncate">{wo?.title || wo?.description || (h.item.workOrderId || '').toUpperCase()}</p>
                                                                <p className="text-[11px] text-text-muted">Week of {displayDate(h.log.weekOf)} · {h.hold.reason}</p>
                                                            </div>
                                                            <span className={cn("font-mono text-[13px] font-semibold", PAY_KIND_TEXT.adjustment)}>${cents(h.hold.amount)}</span>
                                                            {canPayHoldsHere ? (
                                                                <Button size="sm" className="h-8" onClick={() => payHoldHere(h.log.id, h.item.id)}>Pay on this week</Button>
                                                            ) : (
                                                                <span className="text-[11px] text-text-muted">Pay it on an open week</span>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                                </div>
                                                )}
                                            </div>
                                        )}

                                        {confirmedItems.length > 0 ? confirmedItems.map(item => {
                                            const wo = findWorkOrder(item.workOrderId);
                                            const isImported = wo?.source === 'Imported';
                                            const isAudited = item.isAdminReviewed;
                                            const displayTitle = wo?.title || wo?.description || (extraLoading ? 'Loading job details…' : 'Job record not found — pay shown from the log');
                                            const helperNames = getHelperNames(wo);
                                            const jobReimbursements = getJobReimbursements(wo?.id);
                                            const hasPendingReimb = jobReimbursements.some(r => r.status === 'pending');
                                            const approvedReimbTotal = jobReimbursements.filter(r => r.status === 'approved').reduce((acc, r) => acc + money(r.amount), 0);

                                            return (
                                                <div key={item.id} className={cn(
                                                    "p-3 sm:p-4 rounded-xl border border-l-4 transition-all flex flex-col gap-3 group shadow-sm min-w-0 max-w-full overflow-hidden",
                                                    isAudited ? "bg-bg-primary border-green-border/40 border-l-[color:var(--text-green)]" : "bg-bg-secondary border-border-sub border-l-[color:var(--accent-gold)] hover:border-text-muted"
                                                )}>
                                                <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 sm:min-h-[3rem] sm:items-center cursor-pointer" onClick={() => wo && handleOpenJobDetail(wo)}>
                                                    <div className="order-2 sm:order-1 shrink-0 flex flex-col items-stretch gap-1.5 sm:pr-2 sm:border-r border-border-sub/30" onClick={e => e.stopPropagation()}>
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            disabled={hasPendingReimb}
                                                            title={hasPendingReimb ? 'Locked: pending reimbursement must be approved first' : undefined}
                                                            className={cn(
                                                                "w-full sm:w-auto h-9 sm:h-8 px-3 transition-all",
                                                                isAudited ? "bg-text-green text-on-positive border-text-green" : "border-border-sub text-text-muted hover:border-text-green",
                                                                hasPendingReimb && "opacity-40 cursor-not-allowed hover:border-border-sub"
                                                            )}
                                                            onClick={() => !hasPendingReimb && toggleAuditItem(item.id, item.workOrderId)}
                                                        >
                                                            {hasPendingReimb ? <Lock size={12} className="mr-1"/> : isAudited ? <Check size={12} className="mr-1"/> : <ClipboardCheck size={12} className="mr-1"/>}
                                                            {hasPendingReimb ? 'Locked' : isAudited ? 'Verified' : 'Verify'}
                                                        </Button>
                                                        {/* Pay hold sits under Verify so it doesn't take a row of its own (lib/pay-holds). */}
                                                        {canApproveLog && (item.payHold?.status === 'held' ? (
                                                            <div className="flex items-center gap-1">
                                                                <Badge variant="outline" className="border-brand-blue/50 bg-brand-blue/10 text-brand-blue text-[10px] uppercase tracking-wide whitespace-nowrap"
                                                                    title={`${item.payHold.reason} · not in this week's total. Release it from Payroll Audit → Holds.`}>
                                                                    On hold · ${cents(item.payHold.amount)}
                                                                </Badge>
                                                                {!localLog?.paid && (
                                                                    <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px] text-text-muted" onClick={() => toggleHold(item, false)}>Undo</Button>
                                                                )}
                                                            </div>
                                                        ) : item.payHold?.status === 'released' ? (
                                                            <Badge variant="outline" className="border-text-green/40 bg-text-green/10 text-text-green text-[10px] uppercase tracking-wide whitespace-nowrap">Released · ${cents(item.payHold.amount)}</Badge>
                                                        ) : !localLog?.paid && (
                                                            <Button size="sm" variant="outline" className="w-full sm:w-auto h-8 sm:h-7 px-2 text-[11px]" onClick={() => toggleHold(item, true)}
                                                                title="Leave this job out of this week's pay until you release it (e.g. waiting on the customer to pay)">
                                                                Hold pay
                                                            </Button>
                                                        ))}
                                                    </div>

                                                    <div className={cn("order-1 sm:order-2 flex-1 flex flex-col gap-2", !isImported && "sm:flex-row sm:items-center sm:justify-between")}>
                                                        <div className="min-w-0 text-left">
                                                            <div className="flex items-center gap-2 text-left flex-wrap">
                                                                <p className="text-[13px] font-semibold text-text-primary break-words text-left">{displayTitle}</p>
                                                                {isImported && <Badge variant="info" className="text-[10px] font-semibold uppercase tracking-wide px-1.5">Imported</Badge>}
                                                                {item.isHelper && (
                                                                    <CounterpartPayBadge workOrderId={item.workOrderId} wantHelper={false} allWeeklyLogs={allWeeklyLogs} allTechnicians={allTechnicians} />
                                                                )}
                                                                {item.isHelper && item.approvedFromLeadLog && (
                                                                    <Badge variant="outline" className="text-[10px] font-semibold uppercase tracking-wide px-1.5 bg-text-green/10 border-text-green/30 text-text-green"
                                                                        title={`Priced by ${item.approvedFromLeadLog.by} from the lead's log`}>
                                                                        Approved from lead’s log
                                                                    </Badge>
                                                                )}
                                                                {helperNames.length > 0 && (
                                                                    <HelperPayEditor workOrderId={item.workOrderId} leadLog={localLog!} allWeeklyLogs={allWeeklyLogs} allTechnicians={allTechnicians} canEdit={canApproveLog} />
                                                                )}
                                                                {hasPendingReimb && (
                                                                    <Badge variant="pending" className="text-[10px] font-semibold uppercase tracking-wide px-1.5">
                                                                        Reimb. pending
                                                                    </Badge>
                                                                )}
                                                            </div>
                                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[12px] text-text-muted text-left">
                                                                {wo ? (
                                                                    <WorkOrderId wo={wo} className="!text-[11px]" />
                                                                ) : (
                                                                    <span className="text-brand-red font-mono font-bold">{(item.workOrderId || '').toUpperCase()}</span>
                                                                )}
                                                                <span>•</span>
                                                                <span>{wo?.location ? formatCityState(wo.location) : 'No location'}</span>
                                                                <span>•</span>
                                                                <span>{displayDate(wo?.scheduleDate, 'No date')} · {wo?.scheduleTime ? formatClock(wo.scheduleTime) : 'No time'}</span>
                                                            </div>
                                                            {helperNames.length > 0 && (
                                                                <p className="text-[12px] text-brand-blue mt-0.5 text-left">
                                                                    Helper added during the job — {helperNames.join(', ')}
                                                                </p>
                                                            )}
                                                        </div>

                                                        <div className={cn("w-full min-w-0", !isImported && "sm:w-auto")} onClick={e => e.stopPropagation()}>
                                                            {item.isHelper ? (
                                                                // A helper is paid exactly what payroll enters — never the
                                                                // lead's job calculator (that edits the LEAD's labor pay).
                                                                <HelperPayBox item={item} logId={localLog!.id} locked={isLogLockedForEdit}
                                                                    onSaved={items => setLocalLog(prev => prev ? { ...prev, items } : prev)} />
                                                            ) : isImported && wo ? (
                                                                <div className="border-t border-border-sub/40 pt-2">
                                                                    <ImportedJobAudit wo={wo} suggested={suggestedTotal(wo, item.hoursWorked)} drafts={payDrafts.current} onUpdateWorkOrder={handleUpdateWorkOrder} approvedReimbTotal={approvedReimbTotal} isLocked={isLogLockedForEdit} />
                                                                </div>
                                                            ) : (
                                                                <div className="flex items-center gap-6 px-3 py-2 rounded-md bg-bg-tertiary/30 border border-border-sub">
                                                                    <div className="text-left">
                                                                        <p className="text-[11px] text-text-muted">Time on site</p>
                                                                        <p className="text-[13px] font-mono font-semibold text-accent-gold leading-tight text-left">
                                                                            {wo ? getHoursOnsite(wo.id) : 'TBD'}
                                                                        </p>
                                                                    </div>
                                                                    <div className="text-left" title={item.hoursWorkedAt ? `Entered ${new Date(item.hoursWorkedAt).toLocaleString()}` : undefined}>
                                                                        <p className="text-[11px] text-text-muted">Tech says</p>
                                                                        <p className="text-[13px] font-mono font-semibold text-text-primary leading-tight text-left">
                                                                            {item.hoursWorked != null ? `${item.hoursWorked}h` : '—'}
                                                                        </p>
                                                                    </div>
                                                                    <div className="text-left">
                                                                        <p className="text-[11px] text-text-muted">Pay</p>
                                                                        <p className="text-[13px] font-mono font-semibold text-text-green leading-tight text-left">
                                                                            ${cents(item.jobPay || 0)}
                                                                        </p>
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>

                                                {jobReimbursements.length > 0 && (
                                                    <div className="flex flex-col gap-1.5 pl-2 sm:pl-[52px] min-w-0" onClick={e => e.stopPropagation()}>
                                                        {jobReimbursements.map(r => (
                                                            <div key={r.id} className={cn(
                                                                "flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 p-2 rounded-md border text-left min-w-0",
                                                                r.status === 'pending' ? "bg-accent-gold/5 border-accent-gold/30" : r.status === 'approved' ? "bg-text-green/5 border-text-green/20" : "bg-brand-red/5 border-brand-red/20"
                                                            )}>
                                                                <div className="min-w-0 flex-1 flex items-start gap-2">
                                                                    <Receipt size={11} className="shrink-0 text-text-muted mt-0.5" />
                                                                    {/* Wraps instead of one long line — long descriptions used to push the card off screen on phones. */}
                                                                    <p className="min-w-0 text-[12px] font-medium text-text-primary break-words [overflow-wrap:anywhere]">{r.description}</p>
                                                                    <span className={cn("text-[12px] font-mono font-semibold shrink-0", PAY_KIND_TEXT.reimbursement)}>${cents(r.amount)}</span>
                                                                </div>
                                                                {r.status === 'pending' ? (
                                                                    <div className="flex items-center gap-1.5 shrink-0">
                                                                        <Button size="sm" variant="outline" className="h-7 px-2 text-text-green border-text-green/30 hover:bg-text-green/10" onClick={() => reviewReimbursement(r.id, 'approved')}>Approve</Button>
                                                                        <Button size="sm" variant="outline" className="h-7 px-2 text-text-red border-brand-red/30 hover:bg-brand-red/10" onClick={() => reviewReimbursement(r.id, 'rejected')}>Reject</Button>
                                                                    </div>
                                                                ) : (
                                                                    <StatusBadge kind="log" value={r.status || 'approved'} className="shrink-0" />
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                                </div>
                                            );
                                        }) : (
                                            <EmptyState icon={CheckCircle2} title="No confirmed jobs on this log" description="Jobs the tech confirmed show up here for you to verify." />
                                        )}

                                        {paidHeldHere.length > 0 && (
                                            <div className="space-y-2 pt-2">
                                                <div className="flex items-baseline justify-between gap-2 border-t border-border-sub pt-3">
                                                    <p className="text-[13px] font-semibold text-text-primary">Paid on this log — work from earlier weeks ({paidHeldHere.length})</p>
                                                    <span className={cn("font-mono text-[12px] font-semibold", PAY_KIND_TEXT.adjustment)}>+${cents(paidHeldHere.reduce((t, a) => t + a.amount, 0))}</span>
                                                </div>
                                                <p className="text-[12px] text-text-muted">Not done this week. Each was held from an earlier week and is paid out on this week’s log.</p>
                                                {paidHeldHere.map(a => (
                                                    <HeldPaidCard key={a.id} adj={a} wo={a.workOrderId ? findWorkOrder(a.workOrderId) : undefined}
                                                        suggested={heldTotal(a)} open={justPaidId === a.id || heldOnRate(a)} locked={isLogLockedForEdit} onSave={amount => saveHeldPay(a, amount)} onRehold={() => reholdHere(a)} />
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </TabsContent>

                            <TabsContent value="discrepancy" className="m-0 h-full text-left">
                                <div className="p-3 text-left sm:h-full sm:overflow-y-auto sm:p-6">
                                    <div className="space-y-3 text-left max-w-6xl mx-auto">
                                        {flaggedCount > 0 && (
                                            <p className="text-[13px] text-text-secondary">
                                                {undecidedCount > 0
                                                    ? <>Answer one question per job. <span className="font-semibold text-text-primary">Nothing is paid or removed until you confirm.</span></>
                                                    : 'Every flagged job has a decision. You can change one until the log is approved.'}
                                            </p>
                                        )}
                                        {[...flaggedItems].sort((a, b) => Number(!!a.resolution) - Number(!!b.resolution)).map(renderItemCard)}
                                        {[...(localLog?.missingAssignmentReports || [])].sort((a, b) => Number(isReportDecided(a)) - Number(isReportDecided(b))).map(renderReportCard)}
                                        {removedFlagged.map(renderRemovedCard)}

                                        {flaggedCount === 0 && (
                                            <EmptyState icon={CheckCircle2} title="Nothing needs a decision" description="Jobs the tech flags (missing, duplicate, not theirs, or wrong pay or date) show up here." />
                                        )}
                                    </div>
                                </div>
                            </TabsContent>

                            {payrollDisputes.length > 0 && (
                                <TabsContent value="post-approval" className="m-0 h-full text-left">
                                    <div className="p-3 text-left sm:h-full sm:overflow-y-auto sm:p-6">
                                        <div className="space-y-3 text-left max-w-6xl mx-auto">
                                            {[...payrollDisputes].sort((a, b) => (a.status === b.status ? 0 : a.status === 'open' ? -1 : 1)).map(dispute => {
                                                const reasonLabel = PAYROLL_TICKET_CARDS[dispute.reason]?.title || 'Pay is wrong';
                                                const relatedWo = dispute.workOrderId ? findWorkOrder(dispute.workOrderId) : undefined;
                                                const isOpenDispute = dispute.status === 'open';
                                                return (
                                                    <div key={dispute.id} className={cn(
                                                        "p-3 sm:p-4 rounded-xl border border-l-4 shadow-sm flex flex-col sm:flex-row sm:items-center gap-3 text-left",
                                                        isOpenDispute ? "border-l-[color:var(--brand-red)] " + "bg-bg-secondary border-brand-red/30" : "bg-bg-primary border-border-sub/40 opacity-70"
                                                    )}>
                                                        <div className="flex-1 min-w-0 text-left">
                                                            <div className="flex items-center gap-2 flex-wrap">
                                                                <Badge variant={isOpenDispute ? "disputed" : "approved"} className="text-[10px] font-semibold uppercase tracking-wide px-1.5">
                                                                    {reasonLabel}
                                                                </Badge>
                                                                <span className="text-[13px] font-semibold text-text-primary">{dispute.techName}</span>
                                                                {relatedWo && <WorkOrderId wo={relatedWo} className="!text-[11px]" />}
                                                            </div>
                                                            <p className="text-[12px] text-text-secondary leading-relaxed mt-1 text-left">{dispute.notes}</p>
                                                            <p className="text-[11px] text-text-muted mt-1">
                                                                {new Date(dispute.createdAt).toLocaleString()}
                                                            </p>
                                                            <div className="mt-2">
                                                                <PayrollTicketDecision dispute={dispute} canDecide={canApproveLog} fallbackName={authUser?.name} sourceLog={localLog as WeeklyLog} jobsById={jobsById} />
                                                            </div>
                                                        </div>
                                                        {!isOpenDispute && (
                                                            <Badge variant="approved" className="shrink-0 text-[10px] font-semibold uppercase tracking-wide">Resolved</Badge>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </TabsContent>
                            )}
                        </div>
                    </Tabs>

                    <DialogFooter className="px-4 sm:px-8 py-3 sm:py-4 border-t border-border-sub bg-bg-secondary flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 shrink-0">
                        {localLog && (localLog.status === 'Approved' || (localLog as any).status === 'Paid') ? (
                            // Approved = math checked, pay final. Pay out = money has gone out.
                            <div className="w-full flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                                <p className="text-[12px] text-text-muted flex-1">
                                    {localLog.paid
                                        ? <>Paid out{localLog.paidAt ? ` ${format(new Date(localLog.paidAt), 'MMM d, yyyy')}` : ''}{localLog.paidByName ? ` by ${localLog.paidByName}` : ''}.</>
                                        : (localLog.items || []).some(i => i.payHold?.status === 'held')
                                            ? `Approved — pay it out once the money has gone out. ${(localLog.items || []).filter(i => i.payHold?.status === 'held').length} held job(s) aren’t in this payout; they stay on hold and show up on the next week to pay.`
                                            : 'Approved — pay it out once the money has gone out.'}
                                </p>
                                <Button variant="outline" className="h-10 px-6 order-last sm:order-none" onClick={() => setIsOpen(false)}>Close</Button>
                                {localLog.paid ? (
                                    canApproveLog && <Button variant="ghost" className="h-10 px-4 text-text-muted" disabled={paying} onClick={() => setPaid(false)}>Undo pay out</Button>
                                ) : (
                                    <>
                                        {canOverrideDispute && (
                                            <Button variant="outline" className="h-10 px-6" disabled={reopening} onClick={async () => { if (await askConfirm('Unapprove this log? It goes back to Submitted so the pay can be edited. Entered figures are kept.', { confirmLabel: 'Unapprove' })) handleReopenToSubmitted(); }}>
                                                {reopening ? <Loader2 size={16} className="mr-2 animate-spin" /> : <X size={16} className="mr-2" />} Unapprove
                                            </Button>
                                        )}
                                        {canApproveLog && (
                                            <Button className="h-10 px-6 sm:px-8 bg-text-green hover:bg-text-green/90 text-on-positive" disabled={paying} onClick={() => setPaid(true)}>
                                                {paying ? <Loader2 size={16} className="mr-2 animate-spin" /> : <DollarSign size={16} className="mr-2" />} Pay out
                                            </Button>
                                        )}
                                    </>
                                )}
                            </div>
                        ) : (canApproveLog || canReturnLog) ? (
                            <>
                                {canReturnLog && localLog?.status === 'Submitted' && (
                                    <Button variant="destructive-outline" className="w-full sm:w-auto order-3 sm:order-1 h-10 px-6" disabled={!!statusBusy} onClick={() => handleStatusChange('Rejected')}>
                                        {statusBusy === 'Rejected' ? <Loader2 size={16} className="mr-2 animate-spin"/> : <X size={16} className="mr-2"/>}
                                        {statusBusy === 'Rejected' ? 'Returning…' : 'Return to tech'}
                                    </Button>
                                )}
                                <div className="hidden sm:block flex-1 order-2" />
                                <Button variant="outline" className="w-full sm:w-auto order-2 sm:order-3 h-10 px-6" onClick={() => setIsOpen(false)}>Close</Button>
                                {canApproveLog && (
                                    <Button
                                        disabled={!canApproveNow || !!statusBusy}
                                        title={canApproveNow ? undefined : undecidedCount ? 'Answer every flagged job under Needs a decision first' : isManifestFullyAudited ? 'Some jobs have only a rate saved. Save their total pay first' : 'Verify every job before approving'}
                                        className={cn(
                                            "w-full sm:w-auto order-1 sm:order-4 h-10 px-6 sm:px-8 shadow-sm transition-all",
                                            canApproveNow ? "bg-brand-red hover:bg-brand-red-hover" : "bg-bg-tertiary text-text-muted cursor-not-allowed border border-border-sub"
                                        )}
                                        onClick={() => setConfirmApprove(true)}
                                    >
                                        {statusBusy === 'Approved' ? <Loader2 size={16} className="mr-2 animate-spin"/> : <Check size={16} className="mr-2"/>}
                                        {statusBusy === 'Approved' ? 'Approving…' : undecidedCount > 0
                                            ? `Decide the ${undecidedCount} flagged job${undecidedCount === 1 ? '' : 's'} first`
                                            : isManifestFullyAudited && missingTotalCount > 0 ? `Save total pay on ${missingTotalCount} job${missingTotalCount === 1 ? '' : 's'} first`
                                            : isManifestFullyAudited ? 'Approve log' : `Verify ${totalJobsCount - auditCompleteCount} more to approve`}
                                    </Button>
                                )}
                                {canApproveLog && (
                                    // Turns green once the log is approved.
                                    <Button disabled title="Approve the log first" className="w-full sm:w-auto order-1 sm:order-5 h-10 px-6 bg-bg-tertiary text-text-muted border border-border-sub cursor-not-allowed">
                                        <DollarSign size={16} className="mr-2"/> Pay out
                                    </Button>
                                )}
                            </>
                        ) : (
                            <div className="w-full flex items-center justify-between gap-3">
                                <p className="text-[12px] text-text-muted">View only — you can’t approve or return weekly logs.</p>
                                <Button variant="outline" className="h-10 px-6 shrink-0" onClick={() => setIsOpen(false)}>Close</Button>
                            </div>
                        )}
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Approving releases money and locks the log. One deliberate
                step before that, with the figures restated so the check is
                against the numbers rather than from memory. */}
            <Dialog open={confirmApprove} onOpenChange={setConfirmApprove}>
                <DialogContent className="max-w-md bg-bg-elevated border-border-main">
                    <DialogHeader>
                        <DialogTitle className="text-[15px] flex items-center gap-2">
                            <ShieldCheck size={15} className="text-text-green" />
                            Approve this log?
                        </DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 py-1 text-[12px]">
                        <p className="text-text-secondary">
                            Check the figures are right before approving — this releases the pay
                            and locks the log.
                        </p>
                        <div className="rounded-lg border border-border-sub bg-bg-primary p-3 space-y-1.5">
                            <div className="flex justify-between gap-3">
                                <span className="text-text-muted">Tech</span>
                                <span className="font-semibold text-text-primary">{technician?.name || 'Unknown'}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                                <span className="text-text-muted">Week of</span>
                                <span className="font-semibold text-text-primary">{localLog?.weekOf}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                                <span className="text-text-muted">Jobs verified</span>
                                <span className="font-semibold text-text-primary">{auditCompleteCount} of {totalJobsCount}</span>
                            </div>
                            <div className="flex justify-between gap-3 border-t border-border-sub pt-1.5">
                                <span className="text-text-muted">Weekly log payout</span>
                                <span className="font-mono text-sm font-bold text-text-green">${cents(calculatedTotalPayout)}</span>
                            </div>
                        </div>
                        <p className="text-[11px] text-text-muted">
                            Reopening an approved log needs a Super Admin, and a paid one cannot be reopened at all.
                        </p>
                    </div>
                    <DialogFooter className="gap-2">
                        <Button variant="outline" size="sm" onClick={() => setConfirmApprove(false)}>Go back and check</Button>
                        <Button
                            size="sm"
                            className="bg-text-green text-on-positive hover:bg-text-green/90"
                            disabled={!!statusBusy}
                            onClick={() => { setConfirmApprove(false); handleStatusChange('Approved'); }}
                        >
                            {statusBusy === 'Approved' ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <Check size={14} className="mr-1.5" />}
                            Yes, approve ${cents(calculatedTotalPayout)}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <JobDetailDialog
                isOpen={isJobDetailOpen}
                setIsOpen={setIsJobDetailOpen}
                mission={selectedJobForDetail}
            />

        </>
    );
}
